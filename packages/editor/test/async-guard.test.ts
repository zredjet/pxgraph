import { describe, expect, it } from "vitest";
import { AsyncRequestGate } from "../src/model/async-guard";

describe("AsyncRequestGate", () => {
  it("古い世代の非同期応答を破棄し最新世代のみ受理する", () => {
    const gate = new AsyncRequestGate();
    const first = gate.begin();
    expect(gate.isCurrent(first)).toBe(true);

    const second = gate.begin();
    expect(gate.isCurrent(first)).toBe(false);
    expect(gate.isCurrent(second)).toBe(true);
    expect(gate.currentToken).toBe(second);
  });

  it("invalidate 後は進行中の要求をすべて無効化する（finally ガード用）", () => {
    const gate = new AsyncRequestGate();
    const tok = gate.begin();
    expect(gate.isCurrent(tok)).toBe(true);

    gate.invalidate();
    expect(gate.isCurrent(tok)).toBe(false);
  });

  it("逆順解決（新しい要求が先に終わり古い要求が後から返る）・失敗・invalidate のすべてで最新状態を保護する", async () => {
    const gate = new AsyncRequestGate();
    let loading = false;
    let items: string[] = [];

    const run = async (p: Promise<string[]>) => {
      const tok = gate.begin();
      loading = true;
      try {
        const res = await p;
        if (!gate.isCurrent(tok)) return;
        items = res;
      } catch {
        // ignore
      } finally {
        if (gate.isCurrent(tok)) loading = false;
      }
    };

    let resOld!: (v: string[]) => void;
    let resNew!: (v: string[]) => void;
    const pOld = new Promise<string[]>((r) => {
      resOld = r;
    });
    const pNew = new Promise<string[]>((r) => {
      resNew = r;
    });

    const f1 = run(pOld);
    const f2 = run(pNew);

    // 新しい要求が先に完了 → items=["new"], loading=false
    resNew(["new"]);
    await f2;
    expect(items).toEqual(["new"]);
    expect(loading).toBe(false);

    // 古い要求が後から完了しても ["old"] で上書きされない
    resOld(["old"]);
    await f1;
    expect(items).toEqual(["new"]);
    expect(loading).toBe(false);

    // 失敗した古い要求が新しい要求の loading を壊さない
    let rejSlow!: (e: unknown) => void;
    let resFast!: (v: string[]) => void;
    const f3 = run(
      new Promise<string[]>((_, rej) => {
        rejSlow = rej;
      }),
    );
    const f4 = run(
      new Promise<string[]>((r) => {
        resFast = r;
      }),
    );
    rejSlow(new Error("boom"));
    await f3;
    expect(loading).toBe(true);
    gate.invalidate();
    resFast(["after-unmount"]);
    await f4;
    expect(items).toEqual(["new"]);
  });
});
