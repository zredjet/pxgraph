// `pxgraph editor` のローカルサーバー（SPEC 14.1）。
//
// 役目は 3 つ: グラフファイルを読んで渡す、書き戻す、外部で変わったら SSE で知らせる。
// 127.0.0.1 でだけ待ち受け、Host / Origin と厳格な CSP で外部サイトからのアクセスを遮断する。

import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
  type FSWatcher,
} from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PixelBuffer,
  compileGraphText,
  compileSceneText,
  composeScene,
  isLookPreset,
  isSceneLightingPreset,
  packSheet,
  parseJson,
  renderGraph,
  scoreRender,
  setSceneEntityPos,
  type ChangeEvent,
  type EncodedImage,
  type ExportFileRequest,
  type GraphResponse,
  type ImageEntry,
  type LineupAssetItem,
  type LookPreset,
  type SceneAssetLoader,
  type SceneEntitySummary,
  type SceneFileEntry,
  type SceneLightingPreset,
  type SceneMoveEntityRequest,
  type SceneRenderRequest,
  type SceneRenderResponse,
} from "@pxgraph/core";
import { encodeGif } from "../gif";
import { isAssetGraphFile, makeGraphLoader, makeStyleLoader } from "../loaders";
import { decodePng, encodePng } from "../png";
import { EDITOR_HTML } from "./page";

const MAX_GRAPH_BYTES = 4 * 1024 * 1024;
const POLL_MS = 500;
const DEBOUNCE_MS = 40;

export type { ChangeEvent, GraphResponse, ImageEntry };

interface Snapshot {
  text: string;
  revision: string;
  images: Record<string, ImageEntry>;
  styles: Record<string, string>;
  extendsGraphs: Record<string, string>;
  imagesRevision: string;
  imageData: Map<string, EncodedImage>;
  watched: Map<string, number>;
}

export interface EditorServerOptions {
  /** 開くグラフファイル（*.px.json）。 */
  file: string;
  /** 待ち受けるポート。0 なら空いているポート。 */
  port: number;
  /** 画面バンドル（editor.js / editor.css）のフォルダ。省略時は CLI バンドルの隣を探す。 */
  bundleDir?: string;
}

export interface EditorServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

function hash(...parts: string[]): string {
  const h = createHash("sha256");
  for (const part of parts) h.update(part).update("\0");
  return h.digest("hex").slice(0, 16);
}

function mtime(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function findBundleDir(): string | null {
  for (const relative of ["./", "../dist/", "../../dist/"]) {
    const dir = fileURLToPath(new URL(relative, import.meta.url));
    if (existsSync(join(dir, "editor.js"))) return dir;
  }
  return null;
}

const BUNDLE_FILES: Record<string, string> = {
  "/editor.js": "text/javascript",
  "/editor.css": "text/css",
  "/IBMPlex-LICENSE.txt": "text/plain",
};
const FONT_FILE = /^\/IBMPlex[A-Za-z]+-[A-Za-z]+\.woff2$/;

function load(file: string): Snapshot | null {
  let text: string;
  try {
    if (statSync(file).size > MAX_GRAPH_BYTES) return null;
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const watched = new Map([[file, mtime(file)]]);
  const images: Record<string, ImageEntry> = {};
  const styles: Record<string, string> = {};
  const extendsGraphs: Record<string, string> = {};
  const imageData = new Map<string, EncodedImage>();
  const baseDir = dirname(file);

  // image.load が参照している PNG パスと style が参照している共有スタイル JSON を解決してキャッシュ・監視対象へ登録
  const parsed = parseJson(text);
  if (parsed.value !== undefined) {
    const paths = new Set<string>();
    compileGraphText(text, {
      loadImage: (relPath) => {
        paths.add(relPath);
        const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
        watched.set(full, mtime(full));
        if (!existsSync(full)) {
          images[relPath] = { error: `画像 "${relPath}" が見つかりません。` };
          return { error: `ファイルが見つかりません（${full}）` };
        }
        try {
          const decoded = decodePng(readFileSync(full));
          const b64 = Buffer.from(decoded.rgba).toString("base64");
          const key = hash(String(decoded.width), String(decoded.height), b64);
          images[relPath] = { key, width: decoded.width, height: decoded.height };
          imageData.set(key, { width: decoded.width, height: decoded.height, data: b64 });
          return decoded;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          images[relPath] = { error: msg };
          return { error: msg };
        }
      },
      loadStyle: (relPath) => {
        const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
        watched.set(full, mtime(full));
        if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
        try {
          const styleText = readFileSync(full, "utf8");
          styles[relPath] = styleText;
          return styleText;
        } catch (err) {
          return { error: err instanceof Error ? err.message : String(err) };
        }
      },
      loadGraph: (relPath, fromPath) => {
        const dir = fromPath ? dirname(resolve(fromPath)) : baseDir;
        const full = isAbsolute(relPath) ? relPath : resolve(dir, relPath);
        watched.set(full, mtime(full));
        if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
        try {
          const parentText = readFileSync(full, "utf8");
          extendsGraphs[relPath] = parentText;
          return { text: parentText, resolvedPath: full };
        } catch (err) {
          return { error: err instanceof Error ? err.message : String(err) };
        }
      },
      basePath: resolve(file),
    });
  }

  const imagesRevision = hash(
    ...Object.entries(images)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([path, entry]) => `${path}=${"key" in entry ? entry.key : entry.error}`),
    ...Object.entries(styles)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([path, styleText]) => `style:${path}=${hash(styleText)}`),
    ...Object.entries(extendsGraphs)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([path, parentText]) => `ext:${path}=${hash(parentText)}`),
  );
  return { text, revision: hash(text), images, styles, extendsGraphs, imagesRevision, imageData, watched };
}

function writeAtomic(file: string, text: string): void {
  const temporary = join(dirname(file), `.${basename(file)}.${randomBytes(4).toString("hex")}.tmp`);
  let mode: number | undefined;
  try {
    mode = statSync(file).mode;
  } catch {
    mode = undefined;
  }
  try {
    writeFileSync(temporary, text, mode === undefined ? {} : { mode });
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

function readBody(request: IncomingMessage, limit: number): Promise<string | null> {
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) over = true;
      else chunks.push(chunk);
    });
    request.on("end", () => done(over ? null : Buffer.concat(chunks).toString("utf8")));
    request.on("error", () => done(null));
  });
}

export async function startEditorServer(options: EditorServerOptions): Promise<EditorServer> {
  let file = resolve(options.file);
  const dir = dirname(file);
  const bundleDir = options.bundleDir ?? findBundleDir();
  let snapshot = load(file);
  const clients = new Set<ServerResponse>();
  let port = options.port;

  const siblingFiles = (): string[] => {
    try {
      return readdirSync(dir)
        .filter((entry) => isAssetGraphFile(entry) && statSync(join(dir, entry)).isFile())
        .sort();
    } catch {
      return [basename(file)];
    }
  };

  const changeEvent = (): ChangeEvent => ({
    revision: snapshot?.revision ?? null,
    imagesRevision: snapshot?.imagesRevision ?? "",
    file: basename(file),
  });

  const send = (client: ServerResponse): void => {
    client.write(`event: change\ndata: ${JSON.stringify(changeEvent())}\n\n`);
  };

  const refresh = (forceNotify = false): void => {
    const before = changeEvent();
    snapshot = load(file);
    const after = changeEvent();
    if (
      forceNotify ||
      before.revision !== after.revision ||
      before.imagesRevision !== after.imagesRevision ||
      before.file !== after.file
    ) {
      for (const client of clients) send(client);
    }
  };

  let debounce: NodeJS.Timeout | undefined;
  const schedule = (): void => {
    clearTimeout(debounce);
    debounce = setTimeout(() => refresh(), DEBOUNCE_MS);
  };

  let watcher: FSWatcher | undefined;
  try {
    watcher = watch(dir, (_event, name) => {
      if (name === null || name === basename(file)) schedule();
    });
    watcher.on("error", () => undefined);
  } catch {
    watcher = undefined;
  }

  const poll = setInterval(() => {
    const watched = snapshot?.watched ?? new Map([[file, 0]]);
    for (const [path, time] of watched) {
      if (mtime(path) !== time) {
        schedule();
        return;
      }
    }
  }, POLL_MS);

  const json = (response: ServerResponse, status: number, body: unknown): void => {
    response.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(JSON.stringify(body));
  };

  const textRes = (response: ServerResponse, status: number, type: string, body: string): void => {
    response.writeHead(status, {
      "Content-Type": `${type}; charset=utf-8`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    });
    response.end(body);
  };

  const graphResponse = (current: Snapshot): GraphResponse => ({
    name: basename(file),
    path: file,
    text: current.text,
    revision: current.revision,
    images: current.images,
    styles: current.styles,
    extendsGraphs: current.extendsGraphs,
    files: siblingFiles(),
  });

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const origins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
    if (!origins.some((origin) => origin === `http://${request.headers.host}`)) {
      return json(response, 403, { error: "このサーバーは 127.0.0.1 か localhost の名前でだけ使えます。" });
    }
    const url = new URL(request.url ?? "/", origins[0]);
    const method = request.method ?? "GET";

    if (method === "GET" && url.pathname === "/") return textRes(response, 200, "text/html", EDITOR_HTML);

    const bundleType = method === "GET" ? BUNDLE_FILES[url.pathname] : undefined;
    if (bundleType !== undefined) {
      const targetPath = bundleDir === null ? null : join(bundleDir, url.pathname.slice(1));
      if (targetPath === null || !existsSync(targetPath)) {
        return json(response, 404, { error: "画面のバンドルがありません。`pnpm build` を実行してください。" });
      }
      return textRes(response, 200, bundleType, readFileSync(targetPath, "utf8"));
    }

    if (method === "GET" && FONT_FILE.test(url.pathname)) {
      const targetPath = bundleDir === null ? null : join(bundleDir, url.pathname.slice(1));
      if (targetPath === null || !existsSync(targetPath)) {
        return json(response, 404, { error: "書体ファイルがありません。`pnpm build` を実行してください。" });
      }
      response.writeHead(200, {
        "Content-Type": "font/woff2",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      response.end(readFileSync(targetPath));
      return;
    }

    if (method === "GET" && url.pathname === "/api/graph") {
      if (!snapshot) return json(response, 404, { error: `${basename(file)} がありません。`, path: file });
      return json(response, 200, graphResponse(snapshot));
    }

    if (method === "GET" && url.pathname === "/api/lineup") {
      const names = siblingFiles().slice(0, 48);
      const items: LineupAssetItem[] = [];
      for (const fName of names) {
        const full = join(dir, fName);
        try {
          const srcText = readFileSync(full, "utf8");
          const c = compileGraphText(srcText, {
            loadImage: (rel) => {
              const p = isAbsolute(rel) ? rel : resolve(dir, rel);
              if (!existsSync(p)) return { error: `missing ${p}` };
              return decodePng(readFileSync(p));
            },
            loadStyle: makeStyleLoader(full),
            loadGraph: makeGraphLoader(full),
            basePath: full,
          });
          if (!c.graph) continue;
          const r = renderGraph(c.graph);
          const f0 = r.frames[0];
          if (!f0) continue;
          const sc = scoreRender(c.graph, r, c.issues);
          items.push({
            file: fName,
            width: f0.width,
            height: f0.height,
            anchor: c.graph.canvas.anchor,
            frames: c.graph.canvas.frames,
            colors: r.diagnostics.totalColors,
            score: sc.total,
            grade: sc.grade,
            rgba: Buffer.from(f0.rgba).toString("base64"),
          });
        } catch {
          // 壊れたグラフはスキップ
        }
      }
      return json(response, 200, { items });
    }

    // Phase 16: GUI v3 ライブ 2D シーンエディタ用 API
    const discoverSceneFiles = (): Map<string, string> => {
      const map = new Map<string, string>();
      const scanDir = (d: string, prefix: string) => {
        if (!existsSync(d) || !statSync(d).isDirectory()) return;
        for (const entry of readdirSync(d).sort()) {
          if (entry.endsWith(".scene.px.json")) {
            const rel = prefix ? `${prefix}/${entry}` : entry;
            map.set(rel, join(d, entry));
          }
        }
      };
      scanDir(dir, "");
      scanDir(join(dir, "scenes"), "scenes");
      const parentScenes = join(dirname(dir), "scenes");
      if (parentScenes !== join(dir, "scenes") && existsSync(parentScenes)) {
        scanDir(parentScenes, "../scenes");
      }
      return map;
    };

    const composeSceneResponse = (
      relKey: string,
      absScenePath: string,
      presetOpt?: SceneLightingPreset,
      lookOpt?: LookPreset,
    ): SceneRenderResponse | { error: string } => {
      const t0 = Date.now();
      const rawText = readFileSync(absScenePath, "utf8");
      const compiledScene = compileSceneText(rawText);
      if (!compiledScene.scene) {
        const msg = compiledScene.issues.map((i) => `${i.code}: ${i.message}`).join("; ");
        return { error: msg || "シーンのコンパイルに失敗しました。" };
      }
      const sceneBaseDir = dirname(absScenePath);
      const loader: SceneAssetLoader = (req) => {
        const full = isAbsolute(req.graph) ? req.graph : resolve(sceneBaseDir, req.graph);
        if (!existsSync(full)) return { error: `アセットが見つかりません（${full}）` };
        const txt = readFileSync(full, "utf8");
        const overrides = req.set ? new Map(Object.entries(req.set)) : undefined;
        const styleOverride = req.style ? (isAbsolute(req.style) ? req.style : resolve(sceneBaseDir, req.style)) : undefined;
        const c = compileGraphText(txt, {
          loadImage: (imgRel) => {
            const p = isAbsolute(imgRel) ? imgRel : resolve(dirname(full), imgRel);
            if (!existsSync(p)) return { error: `missing ${p}` };
            return decodePng(readFileSync(p));
          },
          loadStyle: makeStyleLoader(full),
          loadGraph: makeGraphLoader(full),
          basePath: full,
          ...(req.clip ? { clip: req.clip } : {}),
          ...(req.variant ? { variant: req.variant } : {}),
          ...(overrides && overrides.size > 0 ? { overrides } : {}),
          ...(styleOverride ? { styleOverride } : {}),
        });
        if (!c.graph) return { error: c.issues.map((i) => i.message).join("; ") };
        const r = renderGraph(c.graph);
        return {
          graphPath: full,
          width: c.graph.canvas.width,
          height: c.graph.canvas.height,
          frames: c.graph.canvas.frames,
          fps: c.graph.canvas.fps,
          loop: c.graph.canvas.loop,
          anchor: c.graph.canvas.anchor,
          render: r,
        };
      };
      const composed = composeScene(compiledScene.scene, loader, {
        ...(presetOpt ? { lightingPreset: presetOpt } : {}),
        ...(lookOpt && lookOpt !== "none" ? { lookOverride: lookOpt } : {}),
      });
      if (composed.issues.some((i) => i.severity === "error") && composed.frames.length === 0) {
        return { error: composed.issues.map((i) => i.message).join("; ") };
      }
      const frames = composed.frames.map(
        (buf) => `data:image/png;base64,${Buffer.from(encodePng(buf.width, buf.height, buf.rgba)).toString("base64")}`,
      );
      const trackVal0 = (tr: { kind: string; constVal?: number; from?: number; keys?: readonly { value: number }[] }) =>
        tr.kind === "const" ? (tr.constVal ?? 0) : tr.kind === "tween" ? (tr.from ?? 0) : (tr.keys?.[0]?.value ?? 0);
      const entities: SceneEntitySummary[] = compiledScene.scene.entities.map((e, idx) => ({
        index: idx,
        id: e.id,
        graph: e.graph,
        x: Math.round(trackVal0(e.x)),
        y: Math.round(trackVal0(e.y)),
        ...(e.clip ? { clip: e.clip } : {}),
      }));
      return {
        file: relKey,
        ...(compiledScene.scene.description ? { description: compiledScene.scene.description } : {}),
        width: compiledScene.scene.canvas.width,
        height: compiledScene.scene.canvas.height,
        fps: compiledScene.scene.canvas.fps,
        preset: presetOpt ?? compiledScene.scene.lighting?.preset ?? "day",
        look: lookOpt ?? "none",
        frames,
        entities,
        lightsCount: compiledScene.scene.lighting?.lights.length ?? 0,
        tilemapsCount: compiledScene.scene.tilemaps.length,
        renderMs: Date.now() - t0,
      };
    };

    if (method === "GET" && url.pathname === "/api/scenes") {
      const map = discoverSceneFiles();
      const scenes: SceneFileEntry[] = [...map.keys()].map((k) => ({
        file: k,
        name: basename(k, ".scene.px.json"),
      }));
      return json(response, 200, { scenes });
    }

    if (method === "POST" && url.pathname === "/api/scene/render") {
      const origin = request.headers.origin;
      if (origin !== undefined && !origins.includes(origin)) {
        return json(response, 403, { error: "このページからは描画できません。" });
      }
      const body = await readBody(request, 16384);
      let payload: Partial<SceneRenderRequest> | null = null;
      try {
        payload = body === null ? null : (JSON.parse(body) as Partial<SceneRenderRequest>);
      } catch {
        payload = null;
      }
      const map = discoverSceneFiles();
      const targetKey = typeof payload?.file === "string" ? payload.file : "";
      const absScene = map.get(targetKey);
      if (!absScene) return json(response, 404, { error: `シーン "${targetKey}" が見つかりません。` });
      const preset = typeof payload?.preset === "string" && isSceneLightingPreset(payload.preset) ? payload.preset : undefined;
      const look = typeof payload?.look === "string" && isLookPreset(payload.look) ? payload.look : undefined;
      const out = composeSceneResponse(targetKey, absScene, preset, look);
      if ("error" in out) return json(response, 422, out);
      return json(response, 200, out);
    }

    if (method === "PUT" && url.pathname === "/api/scene/entity") {
      const origin = request.headers.origin;
      if (origin !== undefined && !origins.includes(origin)) {
        return json(response, 403, { error: "このページからは編集できません。" });
      }
      const body = await readBody(request, 16384);
      let payload: Partial<SceneMoveEntityRequest> | null = null;
      try {
        payload = body === null ? null : (JSON.parse(body) as Partial<SceneMoveEntityRequest>);
      } catch {
        payload = null;
      }
      const map = discoverSceneFiles();
      const targetKey = typeof payload?.file === "string" ? payload.file : "";
      const absScene = map.get(targetKey);
      if (!absScene) return json(response, 404, { error: `シーン "${targetKey}" が見つかりません。` });
      if (
        typeof payload?.entityIndex !== "number" ||
        !Number.isInteger(payload.entityIndex) ||
        typeof payload?.x !== "number" ||
        typeof payload?.y !== "number"
      ) {
        return json(response, 400, { error: "entityIndex, x, y を数値で指定してください。" });
      }
      try {
        const beforeText = readFileSync(absScene, "utf8");
        const nextText = setSceneEntityPos(beforeText, payload.entityIndex, payload.x, payload.y);
        writeAtomic(absScene, nextText);
      } catch (err) {
        return json(response, 422, { error: err instanceof Error ? err.message : String(err) });
      }
      const preset = typeof payload?.preset === "string" && isSceneLightingPreset(payload.preset) ? payload.preset : undefined;
      const look = typeof payload?.look === "string" && isLookPreset(payload.look) ? payload.look : undefined;
      const out = composeSceneResponse(targetKey, absScene, preset, look);
      if ("error" in out) return json(response, 422, out);
      return json(response, 200, out);
    }

    if (method === "GET" && url.pathname.startsWith("/api/image/")) {
      const image = snapshot?.imageData.get(url.pathname.slice("/api/image/".length));
      return image ? json(response, 200, image) : json(response, 404, { error: "その画像は現在のグラフでは使われていません。" });
    }

    if (method === "GET" && url.pathname === "/api/events") {
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      clients.add(response);
      send(response);
      request.on("close", () => clients.delete(response));
      return;
    }

    if (method === "POST" && url.pathname === "/api/switch") {
      const origin = request.headers.origin;
      if (origin !== undefined && !origins.includes(origin)) {
        return json(response, 403, { error: "このページからは切り替えられません。" });
      }
      if (!(request.headers["content-type"] ?? "").startsWith("application/json")) {
        return json(response, 415, { error: "Content-Type は application/json にしてください。" });
      }
      const body = await readBody(request, 4096);
      let payload: { file?: unknown } | null = null;
      try {
        payload = body === null ? null : (JSON.parse(body) as { file?: unknown });
      } catch {
        payload = null;
      }
      const nextName = payload?.file;
      if (
        typeof nextName !== "string" ||
        !nextName.endsWith(".px.json") ||
        nextName.includes("/") ||
        nextName.includes("\\") ||
        basename(nextName) !== nextName
      ) {
        return json(response, 400, { error: "同じフォルダの .px.json ファイル名を指定してください。" });
      }
      const nextPath = join(dir, nextName);
      if (!existsSync(nextPath) || !statSync(nextPath).isFile()) {
        return json(response, 404, { error: `${nextName} が見つかりません。` });
      }
      file = nextPath;
      refresh(true);
      if (!snapshot) return json(response, 404, { error: `${nextName} を読めませんでした。` });
      return json(response, 200, graphResponse(snapshot));
    }

    if (method === "POST" && url.pathname === "/api/export") {
      const origin = request.headers.origin;
      if (origin !== undefined && !origins.includes(origin)) {
        return json(response, 403, { error: "このページからは書き出せません。" });
      }
      if (!(request.headers["content-type"] ?? "").startsWith("application/json")) {
        return json(response, 415, { error: "Content-Type は application/json にしてください。" });
      }
      const body = await readBody(request, 32 * 1024 * 1024);
      let payload: Partial<ExportFileRequest> | null = null;
      try {
        payload = body === null ? null : (JSON.parse(body) as Partial<ExportFileRequest>);
      } catch {
        payload = null;
      }
      const kind = payload?.kind;
      const width =
        typeof payload?.width === "number" && Number.isInteger(payload.width) && payload.width >= 1 && payload.width <= 512
          ? payload.width
          : 0;
      const height =
        typeof payload?.height === "number" && Number.isInteger(payload.height) && payload.height >= 1 && payload.height <= 512
          ? payload.height
          : 0;
      const fps = typeof payload?.fps === "number" && Number.isFinite(payload.fps) && payload.fps >= 1 && payload.fps <= 60 ? payload.fps : 8;
      const loop = payload?.loop !== false;
      const scale =
        typeof payload?.scale === "number" && Number.isInteger(payload.scale) && payload.scale >= 1 && payload.scale <= 16
          ? payload.scale
          : 1;
      const rawFrames: unknown[] = Array.isArray(payload?.frames) ? payload.frames : [];
      if (
        (kind !== "sheet" && kind !== "gif") ||
        width === 0 ||
        height === 0 ||
        rawFrames.length === 0 ||
        !rawFrames.every((f): f is string => typeof f === "string")
      ) {
        return json(response, 400, { error: "書き出しパラメータが不正です。" });
      }
      const expectedLen = width * height * 4;
      const buffers: PixelBuffer[] = [];
      for (const b64 of rawFrames) {
        const bytes = new Uint8Array(Buffer.from(b64, "base64"));
        if (bytes.length !== expectedLen) return json(response, 400, { error: "フレームデータの大きさが一致しません。" });
        const pb = new PixelBuffer(width, height);
        pb.rgba.set(bytes);
        buffers.push(pb);
      }
      if (kind === "gif") {
        const binary = encodeGif(buffers, fps, scale, null, loop);
        response.writeHead(200, { "Content-Type": "image/gif", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        response.end(binary);
        return;
      }
      const packed = packSheet(buffers, 0, 0, scale);
      const binary = encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba);
      response.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      response.end(binary);
      return;
    }

    if (method === "PUT" && url.pathname === "/api/graph") {
      const origin = request.headers.origin;
      if (origin !== undefined && !origins.includes(origin)) {
        return json(response, 403, { error: "このページからは書き込めません。" });
      }
      if (!(request.headers["content-type"] ?? "").startsWith("application/json")) {
        return json(response, 415, { error: "Content-Type は application/json にしてください。" });
      }
      const body = await readBody(request, MAX_GRAPH_BYTES * 2);
      let payload: { text?: unknown; baseRevision?: unknown } | null = null;
      try {
        payload = body === null ? null : (JSON.parse(body) as { text?: unknown; baseRevision?: unknown });
      } catch {
        payload = null;
      }
      if (
        payload === null ||
        typeof payload.text !== "string" ||
        !(typeof payload.baseRevision === "string" || payload.baseRevision === null)
      ) {
        return json(response, 400, { error: "本文は { text, baseRevision } の形にしてください。" });
      }
      if (Buffer.byteLength(payload.text) > MAX_GRAPH_BYTES) {
        return json(response, 413, { error: "グラフファイルが大きすぎます。" });
      }
      if (parseJson(payload.text).value === undefined) {
        return json(response, 422, { error: "JSON として読めない中身は書き込めません。" });
      }

      refresh();
      if ((snapshot?.revision ?? null) !== payload.baseRevision) {
        return json(
          response,
          409,
          snapshot ? graphResponse(snapshot) : { error: `${basename(file)} がありません。`, path: file },
        );
      }
      try {
        writeAtomic(file, payload.text);
      } catch (error) {
        return json(response, 500, {
          error: `書き込めませんでした。${error instanceof Error ? error.message : String(error)}`,
        });
      }
      refresh();
      return json(response, 200, { revision: snapshot?.revision ?? null });
    }

    return json(response, 404, { error: "その場所には何もありません。" });
  };

  const server: Server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (!response.headersSent) json(response, 500, { error: error instanceof Error ? error.message : String(error) });
      else response.end();
    });
  });

  const stopWatching = (): void => {
    clearInterval(poll);
    clearTimeout(debounce);
    watcher?.close();
  };

  try {
    await new Promise<void>((done, fail) => {
      server.once("error", fail);
      server.listen(options.port, "127.0.0.1", () => {
        server.off("error", fail);
        done();
      });
    });
  } catch (error) {
    stopWatching();
    throw error;
  }

  const address = server.address();
  port = typeof address === "object" && address !== null ? address.port : options.port;

  return {
    url: `http://127.0.0.1:${port}/`,
    port,
    close: () =>
      new Promise<void>((done) => {
        stopWatching();
        for (const client of clients) client.end();
        clients.clear();
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
