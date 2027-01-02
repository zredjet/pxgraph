import { addNode, setGraphParamValue, type ChangeEvent, type GraphResponse } from "@pxgraph/core";
import { describe, expect, it } from "vitest";
import { DocumentStore } from "../src/sync/document";
import type { PutResult, Transport } from "../src/sync/transport";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function sampleGraph(size = 4, color = "#ff0000"): string {
  return JSON.stringify(
    {
      version: 1,
      canvas: { size: [16, 16] },
      params: {
        radius: { type: "int", value: size, min: 1, max: 8 },
        tint: { type: "color", value: color },
      },
      nodes: {
        body: { type: "draw.rect", x: 2, y: 2, w: "$radius", h: 4, color: "$tint" },
        out: { type: "output.sheet", in: "body" },
      },
    },
    null,
    2,
  );
}

function makeResponse(overrides: Partial<GraphResponse> = {}): GraphResponse {
  return {
    name: "a.px.json",
    path: "/tmp/a.px.json",
    revision: "rev-1",
    text: sampleGraph(4, "#ff0000"),
    images: {},
    files: ["a.px.json", "b.px.json"],
    ...overrides,
  };
}

function createMockTransport(overrides: Partial<Transport> = {}) {
  const subs: Array<{
    onChange: (event: ChangeEvent) => void;
    onConnection: (connected: boolean) => void;
    closed: boolean;
  }> = [];

  const transport: Transport = {
    get: async () => makeResponse(),
    put: async (_text, _base, _expectedFile) => ({ kind: "ok", revision: "rev-2" }),
    image: async () => ({ width: 1, height: 1, data: "AAAA" }),
    switchFile: async (name) => makeResponse({ name, path: `/tmp/${name}`, revision: `rev-${name}` }),
    subscribe: (onChange, onConnection) => {
      const entry = { onChange, onConnection, closed: false };
      subs.push(entry);
      return () => {
        entry.closed = true;
      };
    },
    ...overrides,
  };

  return { transport, subs };
}

describe("DocumentStore", () => {
  it("start() 中の stop() で古い GET 応答を破棄し SSE を重複購読しない", async () => {
    const firstGet = deferred<GraphResponse | null>();
    const secondGet = deferred<GraphResponse | null>();
    let getCalls = 0;

    const { transport, subs } = createMockTransport({
      get: () => {
        getCalls++;
        return getCalls === 1 ? firstGet.promise : secondGet.promise;
      },
    });

    const store = new DocumentStore(transport);
    const p1 = store.start();
    store.stop();

    firstGet.resolve(makeResponse({ name: "stale.px.json", revision: "rev-stale" }));
    await p1;
    expect(subs.length).toBe(0);
    expect(store.getState().phase).toBe("loading");

    const p2 = store.start();
    secondGet.resolve(makeResponse({ name: "fresh.px.json", revision: "rev-fresh" }));
    await p2;
    expect(subs.length).toBe(1);
    expect(subs[0]!.closed).toBe(false);
    expect(store.getState().name).toBe("fresh.px.json");
    expect(store.getState().revision).toBe("rev-fresh");

    store.stop();
    expect(subs[0]!.closed).toBe(true);
  });

  it("連続 switchFile は直列化され最新指定先が優先され、A -> B -> A も正しく A へ戻る", async () => {
    const swB = deferred<GraphResponse>();
    const swC = deferred<GraphResponse>();
    const swA = deferred<GraphResponse>();
    const calls: string[] = [];

    const { transport, subs } = createMockTransport({
      switchFile: (name) => {
        calls.push(name);
        if (name === "b.px.json") return swB.promise;
        if (name === "c.px.json") return swC.promise;
        return swA.promise;
      },
    });

    const store = new DocumentStore(transport);
    await store.start();

    const pB = store.switchFile("b.px.json");
    // 切替中は編集がブロックされる
    expect(store.getState().editable).toBe(false);
    store.edit({ label: "blocked", apply: (s) => setGraphParamValue(s, "radius", 8) });

    // B 応答前に C を要求（サーバーへは B 完了後に直列送信される）
    const pC = store.switchFile("c.px.json");
    expect(calls).toEqual(["b.px.json"]);

    // B が完了して SSE で b を通知しても、キュー上の C へそのまま進む
    swB.resolve(makeResponse({ name: "b.px.json", path: "/tmp/b.px.json", revision: "rev-b" }));
    subs[0]!.onChange({ revision: "rev-b", imagesRevision: "", file: "b.px.json" });
    expect(await pB).toBe(false);
    expect(calls).toEqual(["b.px.json", "c.px.json"]);

    swC.resolve(makeResponse({ name: "c.px.json", path: "/tmp/c.px.json", revision: "rev-c" }));
    expect(await pC).toBe(true);
    expect(store.getState().name).toBe("c.px.json");
    expect(store.getState().editable).toBe(true);

    // 切替先ファイル自体の新しい SSE (rev-c2) が switchFile(c) 応答(rev-c1)前に届いても最新 rev-c2 へ追随する
    const swD = deferred<GraphResponse>();
    const { transport: t3, subs: subs3 } = createMockTransport({
      get: async () => makeResponse({ name: "d.px.json", path: "/tmp/d.px.json", revision: "rev-d2", text: sampleGraph(7) }),
      switchFile: () => swD.promise,
    });
    const s3 = new DocumentStore(t3);
    await s3.start();
    const pD = s3.switchFile("d.px.json");
    subs3[0]!.onChange({ revision: "rev-d2", imagesRevision: "", file: "d.px.json" });
    swD.resolve(makeResponse({ name: "d.px.json", path: "/tmp/d.px.json", revision: "rev-d1", text: sampleGraph(4) }));
    expect(await pD).toBe(true);
    await s3.settled();
    expect(s3.getState().revision).toBe("rev-d2");
    expect(JSON.parse(s3.getState().text).params.radius.value).toBe(7);
    s3.stop();

    // C -> B -> C の急速な往復でも元の C へ戻る（切替中の同一名ショートサーキットで B に置き去りにならない）
    const swB2 = deferred<GraphResponse>();
    const swC2 = deferred<GraphResponse>();
    let secondB = false;
    const calls2: string[] = [];
    const { transport: t2 } = createMockTransport({
      switchFile: (name) => {
        calls2.push(name);
        if (name === "b.px.json" && !secondB) {
          secondB = true;
          return swB2.promise;
        }
        return swC2.promise;
      },
    });
    const s2 = new DocumentStore(t2);
    await s2.start();
    const rB = s2.switchFile("b.px.json");
    const rA = s2.switchFile("a.px.json");
    swB2.resolve(makeResponse({ name: "b.px.json", path: "/tmp/b.px.json", revision: "rev-b2" }));
    expect(await rB).toBe(false);
    swC2.resolve(makeResponse({ name: "a.px.json", path: "/tmp/a.px.json", revision: "rev-a2" }));
    expect(await rA).toBe(true);
    expect(calls2).toEqual(["b.px.json", "a.px.json"]);
    expect(s2.getState().name).toBe("a.px.json");

    store.stop();
    s2.stop();
  });

  it("保存中の stop() でも後続編集を落とし切らず送信し、再起動しても addNode が二重適用されない", async () => {
    const put1 = deferred<PutResult>();
    const put2 = deferred<PutResult>();
    const sentTexts: string[] = [];
    let serverText = sampleGraph(4, "#ff0000");
    let serverRev = "rev-1";

    const { transport } = createMockTransport({
      get: async () => makeResponse({ text: serverText, revision: serverRev }),
      put: async (text, _base, expectedFile) => {
        expect(expectedFile).toBe("a.px.json");
        sentTexts.push(text);
        const call = sentTexts.length;
        const res = await (call === 1 ? put1.promise : put2.promise);
        if (res.kind === "ok") {
          serverText = text;
          serverRev = res.revision;
        }
        return res;
      },
    });

    const store = new DocumentStore(transport);
    await store.start();

    store.edit({ label: "rect 追加", apply: (src) => addNode(src, "draw.rect", { id: "rect" }).text });
    store.edit({ label: "radius 変更", apply: (src) => setGraphParamValue(src, "radius", 7) });
    // PUT #1 の応答前に stop() されても、積まれた編集は最後まで送信・ACK 反映される
    store.stop();

    put1.resolve({ kind: "ok", revision: "rev-2" });
    put2.resolve({ kind: "ok", revision: "rev-3" });
    await store.settled();

    expect(sentTexts.length).toBe(2);
    expect(JSON.parse(serverText).params.radius.value).toBe(7);
    expect(Object.keys(JSON.parse(serverText).nodes)).toEqual(["body", "rect", "out"]);

    // 再起動しても rect が二重追加（rect2）されない
    await store.start();
    await store.settled();
    expect(Object.keys(JSON.parse(store.getState().text).nodes)).toEqual(["body", "rect", "out"]);
    store.stop();
  });

  it("オフライン保留中に stop() -> start() で再起動するとリビジョン不変でも再送を再開する", async () => {
    let serverText = sampleGraph(4, "#ff0000");
    let attempts = 0;
    const saved = deferred<void>();

    const { transport } = createMockTransport({
      get: async () => makeResponse({ text: serverText, revision: "rev-1" }),
      put: async (text) => {
        attempts++;
        if (attempts === 1) return { kind: "offline", message: "down" };
        serverText = text;
        saved.resolve();
        return { kind: "ok", revision: "rev-2" };
      },
    });

    const store = new DocumentStore(transport, { retryMs: 5000 });
    await store.start();
    store.edit({ label: "radius=6", apply: (s) => setGraphParamValue(s, "radius", 6) });
    await store.settled();
    expect(store.getState().sync).toBe("offline");

    // リトライ前に stop -> start
    store.stop();
    await store.start();
    await saved.promise;
    await store.settled();

    expect(attempts).toBe(2);
    expect(store.getState().sync).toBe("synced");
    expect(JSON.parse(serverText).params.radius.value).toBe(6);
    store.stop();
  });

  it("オフライン未保存編集があるときは switchFile を拒否して通知を出し、編集を破棄しない", async () => {
    let switchCalled = false;
    const { transport } = createMockTransport({
      put: async () => ({ kind: "offline", message: "disk full" }),
      switchFile: async (name) => {
        switchCalled = true;
        return makeResponse({ name, path: `/tmp/${name}`, revision: "rev-b" });
      },
    });

    const store = new DocumentStore(transport, { retryMs: 5000 });
    await store.start();
    store.edit({ label: "radius=8", apply: (s) => setGraphParamValue(s, "radius", 8) });
    await store.settled();

    const switched = await store.switchFile("b.px.json");
    expect(switched).toBe(false);
    expect(switchCalled).toBe(false);
    expect(store.getState().name).toBe("a.px.json");
    expect(JSON.parse(store.getState().text).params.radius.value).toBe(8);
    expect(store.getState().notices.some((n) => n.kind === "error")).toBe(true);
    store.stop();
  });

  it("古い SSE reload が新購読のイベントを握りつぶさず、put() の例外も offline リトライへ回復する", async () => {
    const staleGet = deferred<GraphResponse | null>();
    let getCount = 0;
    let putCount = 0;
    const retryOk = deferred<void>();

    const { transport, subs } = createMockTransport({
      get: () => {
        getCount++;
        if (getCount === 1) return Promise.resolve(makeResponse({ revision: "rev-1", text: sampleGraph(4) }));
        if (getCount === 2) return staleGet.promise;
        if (getCount === 3) return Promise.resolve(makeResponse({ revision: "rev-2", text: sampleGraph(5) }));
        return Promise.resolve(makeResponse({ revision: "rev-3", text: sampleGraph(6) }));
      },
      put: async () => {
        putCount++;
        if (putCount === 1) throw new Error("truncated JSON");
        retryOk.resolve();
        return { kind: "ok", revision: "rev-4" };
      },
    });

    const store = new DocumentStore(transport, { retryMs: 10 });
    await store.start();
    // 旧購読で遅い SSE reload を開始
    subs[0]!.onChange({ revision: "rev-2", imagesRevision: "", file: "a.px.json" });
    // 再起動して rev-2 をロード
    store.stop();
    await store.start();
    expect(store.getState().revision).toBe("rev-2");
    // 旧 reload が終わる前に新購読へ rev-3 が届く
    subs[1]!.onChange({ revision: "rev-3", imagesRevision: "", file: "a.px.json" });
    staleGet.resolve(makeResponse({ revision: "rev-2", text: sampleGraph(5) }));
    await store.settled();
    expect(store.getState().revision).toBe("rev-3");
    expect(JSON.parse(store.getState().text).params.radius.value).toBe(6);

    // put() が例外を投げても saving で固まらず offline -> リトライで同期完了する
    store.edit({ label: "radius=7", apply: (s) => setGraphParamValue(s, "radius", 7) });
    await retryOk.promise;
    await store.settled();
    expect(store.getState().sync).toBe("synced");
    expect(store.getState().revision).toBe("rev-4");
    store.stop();
  });

  it("900ms 以内の同一 mergeKey 編集を 1 回の Undo へまとめ、Undo/Redo が動作する", async () => {
    let clock = 1000;
    let rev = 1;
    let lastSaved = "";
    const { transport } = createMockTransport({
      put: async (text) => {
        lastSaved = text;
        return { kind: "ok", revision: `rev-${++rev}` };
      },
    });

    const store = new DocumentStore(transport, { now: () => clock });
    await store.start();

    store.edit({ label: "radius 変更", mergeKey: "param:radius", apply: (src) => setGraphParamValue(src, "radius", 5) });
    clock += 300;
    store.edit({ label: "radius 変更", mergeKey: "param:radius", apply: (src) => setGraphParamValue(src, "radius", 6) });
    clock += 1000;
    store.edit({ label: "radius 変更", mergeKey: "param:radius", apply: (src) => setGraphParamValue(src, "radius", 7) });

    await store.settled();
    expect(JSON.parse(lastSaved).params.radius.value).toBe(7);

    store.undo();
    await store.settled();
    expect(JSON.parse(lastSaved).params.radius.value).toBe(6);
    expect(store.getState().canRedo).toBe(true);

    store.undo();
    await store.settled();
    expect(JSON.parse(lastSaved).params.radius.value).toBe(4);
    expect(store.getState().canUndo).toBe(false);

    store.redo();
    await store.settled();
    expect(JSON.parse(lastSaved).params.radius.value).toBe(6);
    store.stop();
  });

  it("409 競合時に両立するローカル編集を外部変更へ自動リベースして実際に保存する", async () => {
    const externalText = sampleGraph(4, "#00ff00");
    let putCalls = 0;
    const savedTexts: string[] = [];

    const { transport } = createMockTransport({
      put: async (text, base): Promise<PutResult> => {
        putCalls++;
        if (putCalls === 1) {
          return { kind: "conflict", file: makeResponse({ revision: "rev-ext", text: externalText }) };
        }
        expect(base).toBe("rev-ext");
        savedTexts.push(text);
        return { kind: "ok", revision: "rev-merged" };
      },
    });

    const store = new DocumentStore(transport);
    await store.start();
    store.edit({ label: "radius を 7 に変更", apply: (src) => setGraphParamValue(src, "radius", 7) });

    await store.settled();
    expect(putCalls).toBe(2);
    expect(savedTexts.length).toBe(1);
    // 楽観状態だけでなく実際に PUT 送信された本文を検証する
    const persisted = JSON.parse(savedTexts[0]!);
    expect(persisted.params.tint.value).toBe("#00ff00");
    expect(persisted.params.radius.value).toBe(7);
    expect(store.getState().revision).toBe("rev-merged");
    store.stop();
  });

  it("SSE 外部変更で externalBeforeText を記録し revertExternal() でワンクリック復元できる", async () => {
    let serverText = sampleGraph(4, "#ff0000");
    let serverRev = "rev-1";

    const { transport, subs } = createMockTransport({
      get: async () => makeResponse({ text: serverText, revision: serverRev }),
      put: async (text) => {
        serverText = text;
        serverRev = "rev-reverted";
        return { kind: "ok", revision: serverRev };
      },
    });

    const store = new DocumentStore(transport);
    await store.start();
    const original = store.getState().text;

    serverText = sampleGraph(6, "#0000ff");
    serverRev = "rev-ext-2";
    subs[0]!.onChange({ revision: serverRev, imagesRevision: "", file: "a.px.json" });
    await store.settled();

    expect(store.getState().externalBeforeText).toBe(original);
    expect(store.getState().notices.some((n) => n.kind === "external")).toBe(true);
    expect(JSON.parse(store.getState().text).params.radius.value).toBe(6);

    store.revertExternal();
    await store.settled();
    expect(store.getState().externalBeforeText).toBeNull();
    expect(store.getState().notices.some((n) => n.kind === "external")).toBe(false);
    expect(serverText).toBe(original);
    store.stop();
  });

  it("オフライン時の保存をキュー保持しリトライで自動同期する（決定論的シグナル待機）", async () => {
    let attempts = 0;
    const secondPutDone = deferred<void>();
    let savedText = "";
    const { transport } = createMockTransport({
      put: async (text) => {
        attempts++;
        if (attempts === 1) return { kind: "offline", message: "network down" };
        savedText = text;
        secondPutDone.resolve();
        return { kind: "ok", revision: "rev-retry-ok" };
      },
    });

    const store = new DocumentStore(transport, { retryMs: 15 });
    await store.start();

    store.edit({ label: "radius 変更", apply: (src) => setGraphParamValue(src, "radius", 8) });
    await store.settled();
    expect(store.getState().sync).toBe("offline");

    await secondPutDone.promise;
    await store.settled();
    expect(attempts).toBe(2);
    expect(store.getState().sync).toBe("synced");
    expect(store.getState().revision).toBe("rev-retry-ok");
    expect(JSON.parse(savedText).params.radius.value).toBe(8);
    store.stop();
  });

  it("壊れた外部 JSON で editable=false に落とし、修復後に編集復帰＆syncBeforeExport できる", async () => {
    let serverText = sampleGraph(4, "#ff0000");
    let serverRev = "rev-1";
    const { transport, subs } = createMockTransport({
      get: async () => makeResponse({ text: serverText, revision: serverRev }),
      put: async (text) => {
        serverText = text;
        serverRev = "rev-saved";
        return { kind: "ok", revision: serverRev };
      },
    });

    const store = new DocumentStore(transport);
    await store.start();

    serverText = "{ broken json";
    serverRev = "rev-broken";
    subs[0]!.onChange({ revision: serverRev, imagesRevision: "", file: "a.px.json" });
    await store.settled();

    expect(store.getState().broken).not.toBeNull();
    expect(store.getState().editable).toBe(false);

    serverText = sampleGraph(5, "#112233");
    serverRev = "rev-fixed";
    subs[0]!.onChange({ revision: serverRev, imagesRevision: "", file: "a.px.json" });
    await store.settled();

    expect(store.getState().broken).toBeNull();
    expect(store.getState().editable).toBe(true);

    store.edit({ label: "radius 変更", apply: (src) => setGraphParamValue(src, "radius", 3) });
    const synced = await store.syncBeforeExport();
    expect(synced).toEqual({ name: "a.px.json", revision: "rev-saved" });
    expect(JSON.parse(serverText).params.radius.value).toBe(3);
    store.stop();
  });
});
