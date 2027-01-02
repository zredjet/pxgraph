// `pxgraph editor` のローカルサーバー（SPEC 14.1）。
//
// 役目は 3 つ: グラフファイルを読んで渡す、書き戻す、外部で変わったら SSE で通知する。
// 127.0.0.1 でだけ待ち受け、Host / Origin と厳格な CSP で外部サイトからのアクセスを遮断する。

import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
  type FSWatcher,
} from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  EDITOR_ENGINE_FORMATS,
  PixelBuffer,
  compileGraphText,
  compileSceneText,
  composeScene,
  exportRomBinary,
  formatHexColor,
  isDirection4,
  isLookPreset,
  isRpgMakerTileSize,
  isSceneLightingPreset,
  packSheet,
  parseJson,
  renderGraph,
  scoreRender,
  setSceneEntityPos,
  setSceneLightPos,
  setSceneTileCell,
  type ChangeEvent,
  type Direction4,
  type EditorEngineFormat,
  type EncodedImage,
  type EngineExportRequest,
  type EngineExportResponse,
  type EvaluatedEvent,
  type ExportFileRequest,
  type GraphResponse,
  type ImageEntry,
  type IngestSaveRequest,
  type IngestSaveResponse,
  type LineupAssetItem,
  type LookPreset,
  type RomTarget,
  type SceneAssetLoader,
  type SceneEntitySummary,
  type SceneFileEntry,
  type SceneLightSummary,
  type SceneLightingPreset,
  type SceneMoveEntityRequest,
  type SceneMoveLightRequest,
  type ScenePaintTileRequest,
  type SceneRenderRequest,
  type SceneRenderResponse,
  type SceneTilemapSummary,
} from "@pxgraph/core";
import { collectTransitiveFileDeps, normalizePathKey, writeFileAtomic } from "../build-cache";
import { detectPixelMetadata, writeEngineExport, type ExportAssetSheet, type ExportClipSpec, type ExportFormat } from "../export";
import { encodeGif } from "../gif";
import { isAssetGraphFile, makeGraphLoader, makeStyleLoader } from "../loaders";
import { decodePng, encodePng } from "../png";
import { renderRpgMaker4DirFrames } from "../features/rpgmaker/tiles";
import { runRpgMakerSvActorJob, runRpgMakerWindowJob } from "../features/rpgmaker/tier3";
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
        return json(response, 404, { error: "フォントファイルがありません。`pnpm build` を実行してください。" });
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

    // 編集可能なシーンファイルか検証（親ディレクトリの symlink 脱出・リーフ symlink・非通常ファイルを遮断）
    const assertEditableScenePath = (absScene: string): { ok: true } | { ok: false; status: number; error: string } => {
      const realWs = realpathSync(dir);
      const approvedRoots = new Set<string>([normalizePathKey(realWs)]);
      const addIfRealDir = (candidate: string) => {
        try {
          const lst = lstatSync(candidate);
          if (!lst.isSymbolicLink() && lst.isDirectory()) {
            approvedRoots.add(normalizePathKey(realpathSync(candidate)));
          }
        } catch {
          // 存在しないディレクトリは無視
        }
      };
      addIfRealDir(join(realWs, "scenes"));
      const parentScenes = join(dirname(realWs), "scenes");
      if (parentScenes !== join(realWs, "scenes")) addIfRealDir(parentScenes);

      const parentDir = dirname(absScene);
      try {
        const parentLst = lstatSync(parentDir);
        if (parentLst.isSymbolicLink() || !parentLst.isDirectory()) {
          return { ok: false, status: 403, error: "シンボリックリンク経由のシーンディレクトリは編集できません。" };
        }
        const realParent = realpathSync(parentDir);
        if (!approvedRoots.has(normalizePathKey(realParent))) {
          return { ok: false, status: 403, error: "許可されたシーンディレクトリ外のファイルは編集できません。" };
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") {
          return { ok: false, status: 404, error: "シーンディレクトリが見つかりません。" };
        }
        return { ok: false, status: 403, error: "シーンディレクトリの検証に失敗しました。" };
      }

      try {
        const leafLst = lstatSync(absScene);
        if (leafLst.isSymbolicLink() || !leafLst.isFile()) {
          return { ok: false, status: 403, error: "シンボリックリンクのシーンファイルは編集できません。" };
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") {
          return { ok: false, status: 404, error: "シーンファイルが見つかりません。" };
        }
        return { ok: false, status: 403, error: "シーンファイルの検証に失敗しました。" };
      }
      return { ok: true };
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
        ...(presetOpt ? { lightingPresetOverride: presetOpt } : {}),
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
        ...(e.x.kind !== "const" ? { animatedX: true } : {}),
        ...(e.y.kind !== "const" ? { animatedY: true } : {}),
        ...(e.clip ? { clip: e.clip } : {}),
      }));
      const tilemaps: SceneTilemapSummary[] = compiledScene.scene.tilemaps.map((tm) => ({
        index: tm.sourceIndex,
        name: tm.name,
        offsetX: tm.offsetX,
        offsetY: tm.offsetY,
        z: tm.z,
        legend: Object.fromEntries(tm.legend.entries()),
        rows: [...tm.rows],
      }));
      const lights: SceneLightSummary[] = (compiledScene.scene.lighting?.lights ?? []).map((lt, idx) => ({
        index: idx,
        id: lt.id,
        x: Math.round(trackVal0(lt.x)),
        y: Math.round(trackVal0(lt.y)),
        ...(lt.x.kind !== "const" ? { animatedX: true } : {}),
        ...(lt.y.kind !== "const" ? { animatedY: true } : {}),
        radius: lt.radius,
        color: formatHexColor(lt.color),
        intensity: lt.intensity,
      }));
      return {
        file: relKey,
        ...(compiledScene.scene.description ? { description: compiledScene.scene.description } : {}),
        width: compiledScene.scene.canvas.width,
        height: compiledScene.scene.canvas.height,
        tileSize: compiledScene.scene.canvas.tileSize,
        fps: compiledScene.scene.canvas.fps,
        preset: presetOpt ?? compiledScene.scene.lighting?.preset ?? "day",
        look: lookOpt ?? "none",
        frames,
        ...(composed.cameraOffsets ? { camera: composed.cameraOffsets.map(([cx, cy]) => [cx, cy] as [number, number]) } : {}),
        entities,
        tilemaps,
        lights,
        lightsCount: lights.length,
        tilemapsCount: tilemaps.length,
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
      const mediaType = request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
      if (mediaType !== "application/json") {
        return json(response, 415, { error: "Content-Type は application/json にしてください。" });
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
      const editCheck = assertEditableScenePath(absScene);
      if (!editCheck.ok) return json(response, editCheck.status, { error: editCheck.error });
      if (
        typeof payload?.entityIndex !== "number" ||
        !Number.isInteger(payload.entityIndex) ||
        typeof payload?.x !== "number" ||
        !Number.isFinite(payload.x) ||
        typeof payload?.y !== "number" ||
        !Number.isFinite(payload.y)
      ) {
        return json(response, 400, { error: "entityIndex, x, y を有限数値で指定してください。" });
      }
      try {
        const beforeText = readFileSync(absScene, "utf8");
        const nextText = setSceneEntityPos(beforeText, payload.entityIndex, payload.x, payload.y);
        const check = compileSceneText(nextText);
        if (!check.scene) {
          return json(response, 422, { error: check.issues.map((i) => i.message).join("; ") || "シーン検証に失敗しました。" });
        }
        writeFileAtomic(absScene, nextText);
      } catch (err) {
        return json(response, 422, { error: err instanceof Error ? err.message : String(err) });
      }
      const preset = typeof payload?.preset === "string" && isSceneLightingPreset(payload.preset) ? payload.preset : undefined;
      const look = typeof payload?.look === "string" && isLookPreset(payload.look) ? payload.look : undefined;
      const out = composeSceneResponse(targetKey, absScene, preset, look);
      if ("error" in out) return json(response, 422, out);
      return json(response, 200, out);
    }

    // Phase 36: シーンのオートタイル直接ペイント（複数セル一括 CST 書き戻し）
    if (method === "PUT" && url.pathname === "/api/scene/tile") {
      const origin = request.headers.origin;
      if (origin !== undefined && !origins.includes(origin)) {
        return json(response, 403, { error: "このページからは編集できません。" });
      }
      const mediaType = request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
      if (mediaType !== "application/json") {
        return json(response, 415, { error: "Content-Type は application/json にしてください。" });
      }
      const body = await readBody(request, 65536);
      let payload: Partial<ScenePaintTileRequest> | null = null;
      try {
        payload = body === null ? null : (JSON.parse(body) as Partial<ScenePaintTileRequest>);
      } catch {
        payload = null;
      }
      const map = discoverSceneFiles();
      const targetKey = typeof payload?.file === "string" ? payload.file : "";
      const absScene = map.get(targetKey);
      if (!absScene) return json(response, 404, { error: `シーン "${targetKey}" が見つかりません。` });
      const editCheck = assertEditableScenePath(absScene);
      if (!editCheck.ok) return json(response, editCheck.status, { error: editCheck.error });
      if (
        typeof payload?.tilemapIndex !== "number" ||
        !Number.isInteger(payload.tilemapIndex) ||
        payload.tilemapIndex < 0 ||
        !Array.isArray(payload?.edits) ||
        payload.edits.length === 0 ||
        payload.edits.length > 256
      ) {
        return json(response, 400, { error: "tilemapIndex と 1〜256 件の edits を指定してください。" });
      }
      for (const ed of payload.edits) {
        if (
          !ed ||
          typeof ed !== "object" ||
          typeof ed.tx !== "number" ||
          !Number.isInteger(ed.tx) ||
          typeof ed.ty !== "number" ||
          !Number.isInteger(ed.ty) ||
          typeof ed.ch !== "string" ||
          ed.ch.length !== 1
        ) {
          return json(response, 400, { error: "edits の各要素には整数 tx, ty と 1 文字の ch を指定してください。" });
        }
      }
      try {
        let nextText = readFileSync(absScene, "utf8");
        for (const ed of payload.edits) {
          nextText = setSceneTileCell(nextText, payload.tilemapIndex, ed.tx, ed.ty, ed.ch);
        }
        const check = compileSceneText(nextText);
        if (!check.scene) {
          return json(response, 422, { error: check.issues.map((i) => i.message).join("; ") || "シーン検証に失敗しました。" });
        }
        writeFileAtomic(absScene, nextText);
      } catch (err) {
        return json(response, 422, { error: err instanceof Error ? err.message : String(err) });
      }
      const preset = typeof payload?.preset === "string" && isSceneLightingPreset(payload.preset) ? payload.preset : undefined;
      const look = typeof payload?.look === "string" && isLookPreset(payload.look) ? payload.look : undefined;
      const out = composeSceneResponse(targetKey, absScene, preset, look);
      if ("error" in out) return json(response, 422, out);
      return json(response, 200, out);
    }

    // Phase 36: シーンの点光源座標移動（CST 最小差分書き戻し）
    if (method === "PUT" && url.pathname === "/api/scene/light") {
      const origin = request.headers.origin;
      if (origin !== undefined && !origins.includes(origin)) {
        return json(response, 403, { error: "このページからは編集できません。" });
      }
      const mediaType = request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
      if (mediaType !== "application/json") {
        return json(response, 415, { error: "Content-Type は application/json にしてください。" });
      }
      const body = await readBody(request, 16384);
      let payload: Partial<SceneMoveLightRequest> | null = null;
      try {
        payload = body === null ? null : (JSON.parse(body) as Partial<SceneMoveLightRequest>);
      } catch {
        payload = null;
      }
      const map = discoverSceneFiles();
      const targetKey = typeof payload?.file === "string" ? payload.file : "";
      const absScene = map.get(targetKey);
      if (!absScene) return json(response, 404, { error: `シーン "${targetKey}" が見つかりません。` });
      const editCheck = assertEditableScenePath(absScene);
      if (!editCheck.ok) return json(response, editCheck.status, { error: editCheck.error });
      if (
        typeof payload?.lightIndex !== "number" ||
        !Number.isInteger(payload.lightIndex) ||
        payload.lightIndex < 0 ||
        typeof payload?.x !== "number" ||
        !Number.isFinite(payload.x) ||
        typeof payload?.y !== "number" ||
        !Number.isFinite(payload.y)
      ) {
        return json(response, 400, { error: "lightIndex, x, y を有限数値で指定してください。" });
      }
      try {
        const beforeText = readFileSync(absScene, "utf8");
        const nextText = setSceneLightPos(beforeText, payload.lightIndex, payload.x, payload.y);
        const check = compileSceneText(nextText);
        if (!check.scene) {
          return json(response, 422, { error: check.issues.map((i) => i.message).join("; ") || "シーン検証に失敗しました。" });
        }
        writeFileAtomic(absScene, nextText);
      } catch (err) {
        return json(response, 422, { error: err instanceof Error ? err.message : String(err) });
      }
      const preset = typeof payload?.preset === "string" && isSceneLightingPreset(payload.preset) ? payload.preset : undefined;
      const look = typeof payload?.look === "string" && isLookPreset(payload.look) ? payload.look : undefined;
      const out = composeSceneResponse(targetKey, absScene, preset, look);
      if ("error" in out) return json(response, 422, out);
      return json(response, 200, out);
    }

    // Phase 36: GUI Ingest Studio 保存エンドポイント（新規 *.px.json / assets/<name>.png 原子的保存）
    if (method === "POST" && url.pathname === "/api/ingest/save") {
      const origin = request.headers.origin;
      if (origin !== undefined && !origins.includes(origin)) {
        return json(response, 403, { error: "このページからは保存できません。" });
      }
      const mediaType = request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
      if (mediaType !== "application/json") {
        return json(response, 415, { error: "Content-Type は application/json にしてください。" });
      }
      // 最大 4MB（512×512 RGBA base64 ≈ 1.4MB + グラフ JSON）
      const body = await readBody(request, 4 * 1024 * 1024);
      if (body === null) return json(response, 413, { error: "保存データが大きすぎます（上限 4MB）。" });
      let payload: Partial<IngestSaveRequest> | null = null;
      try {
        payload = JSON.parse(body) as Partial<IngestSaveRequest>;
      } catch {
        payload = null;
      }
      const rawName = typeof payload?.name === "string" ? payload.name.trim() : "";
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(rawName)) {
        return json(response, 400, {
          error: "アセット名は英数字で始まり、英数字・ハイフン・アンダースコアのみ（最大64文字）にしてください。",
        });
      }
      const saveMode = payload?.mode;
      if (saveMode !== "embed" && saveMode !== "link" && saveMode !== "asset-only") {
        return json(response, 400, { error: 'mode は "embed" / "link" / "asset-only" のいずれかを指定してください。' });
      }
      const overwrite = payload?.overwrite === true;
      const realWorkspace = realpathSync(dir);
      const graphFileName = `${rawName}.px.json`;
      const graphDest = join(realWorkspace, graphFileName);
      const assetsDir = join(realWorkspace, "assets");
      const imageRel = `assets/${rawName}.png`;
      const imageDest = join(assetsDir, `${rawName}.png`);

      const assertNoSymlink = (p: string): boolean => {
        try {
          return !lstatSync(p).isSymbolicLink();
        } catch (err) {
          return (err as NodeJS.ErrnoException).code === "ENOENT";
        }
      };

      const needsImage = saveMode === "link" || saveMode === "asset-only";
      const needsGraph = saveMode === "embed" || saveMode === "link";

      if (needsImage) {
        if (!assertNoSymlink(assetsDir) || !assertNoSymlink(imageDest)) {
          return json(response, 403, { error: `保存先 "${imageRel}" にシンボリックリンクが存在するため拒否しました。` });
        }
        if (existsSync(assetsDir) && !statSync(assetsDir).isDirectory()) {
          return json(response, 400, { error: "assets がディレクトリではないため画像を保存できません。" });
        }
        if (existsSync(imageDest) && lstatSync(imageDest).isDirectory()) {
          return json(response, 400, { error: `"${imageRel}" に同名ディレクトリが存在するため保存できません。` });
        }
        if (!overwrite && existsSync(imageDest)) {
          return json(response, 409, { error: `"${imageRel}" は既に存在します。別名にするか上書きを許可してください。` });
        }
      }
      if (needsGraph) {
        if (!assertNoSymlink(graphDest)) {
          return json(response, 403, { error: `保存先 "${graphFileName}" にシンボリックリンクが存在するため拒否しました。` });
        }
        if (existsSync(graphDest) && lstatSync(graphDest).isDirectory()) {
          return json(response, 400, { error: `"${graphFileName}" に同名ディレクトリが存在するため保存できません。` });
        }
        if (!overwrite && existsSync(graphDest)) {
          return json(response, 409, { error: `"${graphFileName}" は既に存在します。別名にするか上書きを許可してください。` });
        }
      }

      let pngBytes: Uint8Array | null = null;
      let decodedUploaded: { width: number; height: number; rgba: Uint8Array } | null = null;
      if (needsImage) {
        const img = payload?.image;
        if (
          !img ||
          typeof img.width !== "number" ||
          !Number.isInteger(img.width) ||
          img.width < 1 ||
          img.width > 512 ||
          typeof img.height !== "number" ||
          !Number.isInteger(img.height) ||
          img.height < 1 ||
          img.height > 512 ||
          typeof img.rgbaBase64 !== "string"
        ) {
          return json(response, 400, { error: "画像サイズ（1〜512px）と RGBA データが不正です。" });
        }
        const rawBytes = new Uint8Array(Buffer.from(img.rgbaBase64, "base64"));
        if (rawBytes.length !== img.width * img.height * 4) {
          return json(response, 400, { error: "画像データのバイト数が width × height × 4 と一致しません。" });
        }
        decodedUploaded = { width: img.width, height: img.height, rgba: rawBytes };
        pngBytes = encodePng(img.width, img.height, rawBytes);
      }

      let graphTextToSave: string | null = null;
      if (needsGraph) {
        if (typeof payload?.graphText !== "string" || payload.graphText.length === 0 || payload.graphText.length > MAX_GRAPH_BYTES) {
          return json(response, 400, { error: "graphText が空またはサイズ上限を超えています。" });
        }
        const parsed = parseJson(payload.graphText);
        if (parsed.value === undefined) {
          return json(response, 422, { error: "保存しようとしたグラフ JSON に構文エラーがあります。" });
        }
        // Ingest 保存グラフは外部ファイル参照・ワークスペース外読み込みを許可しない（link モードのみアップロード画像に限定）
        const compiled = compileGraphText(payload.graphText, {
          loadImage: (relPath) => {
            const norm = relPath.replace(/^(\.\/)+/, "");
            if (saveMode === "link" && decodedUploaded && norm === imageRel) {
              return decodedUploaded;
            }
            return {
              error: `取込保存グラフでは外部画像パス "${relPath}" を参照できません（link モードでは "./${imageRel}" のみ許可されます）。`,
            };
          },
          loadStyle: (relPath) => ({ error: `取込保存グラフでは外部スタイル "${relPath}" を参照できません。` }),
          loadGraph: (relPath) => ({ error: `取込保存グラフでは外部親グラフ "${relPath}" を参照できません。` }),
          basePath: graphDest,
        });
        if (!compiled.graph) {
          const first = compiled.issues.find((i) => i.severity === "error");
          return json(response, 422, {
            error: first ? `${first.code}: ${first.message}` : "取り込みグラフの検証に失敗しました。",
          });
        }
        graphTextToSave = payload.graphText.endsWith("\n") ? payload.graphText : `${payload.graphText}\n`;
      }

      // 書込み直前の再検証（TOCTOU 対策）＆ link モード部分失敗時のロールバック保護
      if (needsImage && (!assertNoSymlink(assetsDir) || !assertNoSymlink(imageDest))) {
        return json(response, 403, { error: `保存先 "${imageRel}" にシンボリックリンクが検出されたため中止しました。` });
      }
      if (needsGraph && !assertNoSymlink(graphDest)) {
        return json(response, 403, { error: `保存先 "${graphFileName}" にシンボリックリンクが検出されたため中止しました。` });
      }
      const prevImageBytes = needsImage && existsSync(imageDest) && lstatSync(imageDest).isFile() ? readFileSync(imageDest) : null;
      let wroteImage = false;
      try {
        if (needsImage && pngBytes) {
          mkdirSync(assetsDir, { recursive: true });
          if (lstatSync(assetsDir).isSymbolicLink() || !lstatSync(assetsDir).isDirectory()) {
            return json(response, 403, { error: "assets ディレクトリの状態が不正なため中止しました。" });
          }
          writeFileAtomic(imageDest, pngBytes);
          wroteImage = true;
        }
        if (needsGraph && graphTextToSave) {
          writeFileAtomic(graphDest, graphTextToSave);
        }
        // 兄弟ファイル一覧や画像スナップショットを最新化
        refresh();
      } catch (err) {
        if (wroteImage) {
          try {
            if (prevImageBytes !== null) writeFileAtomic(imageDest, prevImageBytes);
            else rmSync(imageDest, { force: true });
          } catch {
            // best-effort rollback
          }
        }
        return json(response, 422, { error: err instanceof Error ? err.message : String(err) });
      }

      const outBody: IngestSaveResponse = {
        ok: true,
        ...(needsGraph ? { file: graphFileName } : {}),
        ...(needsImage ? { imagePath: imageRel } : {}),
        files: siblingFiles(),
      };
      return json(response, 200, outBody);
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
        const scaledW = width * scale;
        const scaledH = height * scale;
        const totalScaledPixels = scaledW * scaledH * buffers.length;
        if (scaledW > 2048 || scaledH > 2048 || totalScaledPixels > 32_000_000) {
          return json(response, 422, {
            error: `GIF の出力画素数が上限を超えています（${scaledW}×${scaledH} × ${buffers.length}F）。倍率を下げてください。`,
          });
        }
        let validDurs: number[] | undefined;
        if (Array.isArray(payload?.frameDurations) && payload.frameDurations.length === buffers.length) {
          if (payload.frameDurations.every((d) => typeof d === "number" && Number.isFinite(d) && d >= 10 && d <= 60000)) {
            validDurs = payload.frameDurations.map((d) => Math.round(d));
          }
        }
        const binary = encodeGif(buffers, fps, scale, null, loop, validDurs);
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

    // Phase 35: GUI エンジン別一括書き出し（厳格なワークスペース境界・シンボリックリンク非追従・ステージング原子公開）
    if (method === "POST" && url.pathname === "/api/export-engine") {
      const origin = request.headers.origin;
      if (origin !== undefined && !origins.includes(origin)) {
        return json(response, 403, { error: "このページからは書き出せません。" });
      }
      const mediaType = request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
      if (mediaType !== "application/json") {
        return json(response, 415, { error: "Content-Type は application/json にしてください。" });
      }
      const body = await readBody(request, 65536);
      let payload: Partial<EngineExportRequest> | null = null;
      try {
        payload = body === null ? null : (JSON.parse(body) as Partial<EngineExportRequest>);
      } catch {
        payload = null;
      }
      const fmt = payload?.format;
      if (typeof fmt !== "string" || !(EDITOR_ENGINE_FORMATS as readonly string[]).includes(fmt)) {
        return json(response, 400, { error: `書き出し形式 "${String(fmt)}" が無効です。` });
      }
      if (!existsSync(file) || !statSync(file).isFile()) {
        return json(response, 404, { error: `${basename(file)} が見つかりません。` });
      }
      // 期待ファイル名・リビジョン検証（未保存編集・別タブ切替での古い書き出しを防止）
      if (typeof payload?.expectedFile === "string" && payload.expectedFile !== basename(file)) {
        return json(response, 409, {
          error: `開いているファイルが "${basename(file)}" へ切り替わりました。最新状態で再度書き出してください。`,
        });
      }
      if (typeof payload?.expectedRevision === "string") {
        const latestDisk = readFileSync(file, "utf8");
        if (hash(latestDisk) !== payload.expectedRevision) {
          return json(response, 409, {
            error: "ファイルが変更または保存中のため書き出しを中止しました。同期完了後に再度お試しください。",
          });
        }
      }

      const realWorkspace = realpathSync(dir);
      const realFile = realpathSync(file);
      const stem = basename(realFile).replace(/\.px\.json$/, "").replace(/\.json$/, "") || "sprite";
      const rawOutRel = typeof payload?.outDir === "string" && payload.outDir.trim() ? payload.outDir.trim() : join("out", stem);
      if (isAbsolute(rawOutRel) || rawOutRel.includes("\0")) {
        return json(response, 400, { error: "出力先は現在のワークスペース内の相対パスで指定してください。" });
      }

      const isStrictlyInside = (root: string, target: string): boolean => {
        const rel = relative(root, target);
        if (rel === "" || rel === "." || rel === "..") return false;
        if (rel.startsWith("../") || rel.startsWith("..\\")) return false;
        return !isAbsolute(rel);
      };

      const resolveSafeOutDir = ():
        | { ok: true; canonicalOut: string; relFromWorkspace: string }
        | { ok: false; status: number; error: string } => {
        const candidate = resolve(realWorkspace, rawOutRel);
        if (!isStrictlyInside(realWorkspace, candidate)) {
          return {
            ok: false,
            status: 403,
            error: "ワークスペース外のパス、または作業フォルダ直下への直接書き出しは拒否されました。例: out/hero",
          };
        }
        const segments = relative(realWorkspace, candidate).split(/[\\/]+/).filter(Boolean);
        let cur = realWorkspace;
        for (const seg of segments) {
          cur = join(cur, seg);
          let lst: ReturnType<typeof lstatSync> | null = null;
          try {
            lst = lstatSync(cur);
          } catch (err) {
            const code = (err as NodeJS.ErrnoException).code;
            if (code === "ENOENT") {
              lst = null;
            } else {
              return { ok: false, status: 403, error: `出力先 "${rawOutRel}" の検証に失敗しました。` };
            }
          }
          if (lst) {
            if (lst.isSymbolicLink()) {
              // dangling symlink またはワークスペース外 symlink は即座に 403 拒否
              let targetReal: string;
              try {
                targetReal = realpathSync(cur);
              } catch {
                return { ok: false, status: 403, error: `壊れたシンボリックリンク "${rawOutRel}" への書き出しは拒否されました。` };
              }
              if (!isStrictlyInside(realWorkspace, targetReal)) {
                return { ok: false, status: 403, error: "ワークスペース外を指すシンボリックリンクへの書き出しは拒否されました。" };
              }
              if (!statSync(targetReal).isDirectory()) {
                return { ok: false, status: 400, error: `出力先 "${rawOutRel}" はディレクトリではありません。` };
              }
              cur = targetReal;
            } else if (!lst.isDirectory()) {
              return { ok: false, status: 400, error: `出力先 "${rawOutRel}" に同名ファイルが存在するため書き出せません。` };
            }
          }
        }
        const relOut = relative(realWorkspace, cur);
        if (!isStrictlyInside(realWorkspace, cur)) {
          return {
            ok: false,
            status: 403,
            error: "ワークスペース外のパス、または作業フォルダ直下への直接書き出しは拒否されました。例: out/hero",
          };
        }
        return { ok: true, canonicalOut: cur, relFromWorkspace: relOut };
      };

      const initialOut = resolveSafeOutDir();
      if (!initialOut.ok) {
        return json(response, initialOut.status, { error: initialOut.error });
      }

      const clipOpt = typeof payload?.clip === "string" && payload.clip.trim() ? payload.clip.trim() : undefined;
      const variantOpt = typeof payload?.variant === "string" && payload.variant.trim() ? payload.variant.trim() : undefined;
      const dirOpt: Direction4 | undefined =
        typeof payload?.direction === "string" && isDirection4(payload.direction) ? payload.direction : undefined;
      const lookOpt: LookPreset | undefined =
        typeof payload?.look === "string" && isLookPreset(payload.look) ? payload.look : undefined;
      const effectiveLook: LookPreset | undefined = lookOpt && lookOpt !== "none" ? lookOpt : undefined;
      const allClipsOpt = payload?.allClips === true;
      const MULTI_CLIP_FORMATS = new Set<EditorEngineFormat>(["sheet", "unity", "godot", "aseprite", "aseprite-bin", "texturepacker"]);
      if (allClipsOpt && !MULTI_CLIP_FORMATS.has(fmt as EditorEngineFormat)) {
        return json(response, 400, { error: `フォーマット "${fmt}" は allClips 統合書き出しに対応していません。` });
      }
      const scaleOpt =
        typeof payload?.scale === "number" && Number.isInteger(payload.scale) && payload.scale >= 1 && payload.scale <= 16
          ? payload.scale
          : undefined;
      const rpgTileSize =
        typeof payload?.rpgTileSize === "number" && isRpgMakerTileSize(payload.rpgTileSize) ? payload.rpgTileSize : undefined;
      const rpgObject = payload?.rpgObject === true;
      const rpgObjectAnimation =
        payload?.rpgObjectAnimation === "loop" || payload?.rpgObjectAnimation === "step4"
          ? payload.rpgObjectAnimation
          : undefined;

      // ワークスペース内の全 *.px.json とその推移的依存リソース（image.load / extends / style）を上書きから保護
      const allWorkspaceGraphs = siblingFiles().map((name) => join(realWorkspace, name));
      if (!allWorkspaceGraphs.some((p) => normalizePathKey(p) === normalizePathKey(realFile))) {
        allWorkspaceGraphs.push(realFile);
      }
      const transitiveDeps = collectTransitiveFileDeps(allWorkspaceGraphs);
      const protectedKeys = new Set(transitiveDeps.map((p) => normalizePathKey(p)));
      const checkOutDirDeps = (canonicalDir: string): string | null => {
        const outDirKey = normalizePathKey(canonicalDir).replace(/\\/g, "/");
        const outDirPrefix = outDirKey.endsWith("/") ? outDirKey : `${outDirKey}/`;
        for (const dep of transitiveDeps) {
          const dk = normalizePathKey(dep).replace(/\\/g, "/");
          if (dk === outDirKey || dk.startsWith(outDirPrefix)) {
            return basename(dep);
          }
        }
        return null;
      };
      const depHitInitial = checkOutDirDeps(initialOut.canonicalOut);
      if (depHitInitial) {
        return json(response, 403, {
          error: `出力先フォルダ "${rawOutRel}" 内に入力ファイルまたは依存リソース（${depHitInitial}）が存在するため書き出しを拒否しました。別の出力先を指定してください。`,
        });
      }

      const collectStagedFiles = (rootDir: string, relBase = ""): string[] => {
        const list: string[] = [];
        for (const ent of readdirSync(rootDir, { withFileTypes: true })) {
          const relPath = relBase ? join(relBase, ent.name) : ent.name;
          const full = join(rootDir, ent.name);
          if (ent.isDirectory()) {
            list.push(...collectStagedFiles(full, relPath));
          } else if (ent.isFile()) {
            list.push(relPath);
          }
        }
        return list.sort();
      };

      const stageDir = mkdtempSync(join(tmpdir(), "pxgraph-export-stage-"));
      try {
        const srcText = readFileSync(realFile, "utf8");
        const rawJson = parseJson(srcText).value;
        const imgLoader = (relPath: string) => {
          const full = isAbsolute(relPath) ? relPath : resolve(dirname(realFile), relPath);
          if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
          try {
            return decodePng(readFileSync(full));
          } catch (err) {
            return { error: err instanceof Error ? err.message : String(err) };
          }
        };
        const baseCompileOpts = {
          loadImage: imgLoader,
          loadStyle: makeStyleLoader(realFile),
          loadGraph: makeGraphLoader(realFile),
          basePath: realFile,
          ...(variantOpt ? { variant: variantOpt } : {}),
          ...(dirOpt ? { direction: dirOpt } : {}),
          ...(effectiveLook ? { lookOverride: effectiveLook } : {}),
        };

        const emitted: string[] = [];
        const warnings: string[] = [];

        if (fmt === "rpgmaker-window") {
          const pixelScale = scaleOpt === 1 || scaleOpt === 2 || scaleOpt === 3 ? scaleOpt : undefined;
          const res = runRpgMakerWindowJob({
            name: stem,
            outDir: stageDir,
            baseDir: realWorkspace,
            frameFile: realFile,
            ...(pixelScale ? { pixelScale } : {}),
            ...(variantOpt ? { variant: variantOpt } : {}),
            ...(effectiveLook ? { lookOverride: effectiveLook } : {}),
          });
          emitted.push(basename(res.pngPath), basename(res.jsonPath));
          if (res.contactDarkPath) emitted.push(basename(res.contactDarkPath));
          if (res.contactLightPath) emitted.push(basename(res.contactLightPath));
          warnings.push(...res.warnings);
        } else if (fmt === "rpgmaker-sv-actor") {
          const res = runRpgMakerSvActorJob({
            name: stem,
            outDir: stageDir,
            baseDir: realWorkspace,
            file: realFile,
            ...(scaleOpt ? { scale: scaleOpt } : {}),
            ...(dirOpt ? { direction: dirOpt } : {}),
            ...(variantOpt ? { variant: variantOpt } : {}),
            ...(effectiveLook ? { lookOverride: effectiveLook } : {}),
          });
          for (const sh of res.sheets) {
            emitted.push(basename(sh.pngPath), basename(sh.jsonPath));
            if (sh.contactDarkPath) emitted.push(basename(sh.contactDarkPath));
            if (sh.contactLightPath) emitted.push(basename(sh.contactLightPath));
          }
          warnings.push(...res.warnings);
        } else {
          const compiled = compileGraphText(srcText, {
            ...baseCompileOpts,
            ...(clipOpt && !allClipsOpt ? { clip: clipOpt } : {}),
          });
          if (!compiled.graph) {
            const first = compiled.issues.find((i) => i.severity === "error");
            return json(response, 422, { error: first ? `${first.code}: ${first.message}` : "グラフの検証に失敗しました。" });
          }
          const g = compiled.graph;

          if (fmt === "gif") {
            const gifScale = scaleOpt ?? 4;
            const scaledW = g.canvas.width * gifScale;
            const scaledH = g.canvas.height * gifScale;
            const totalScaledPixels = scaledW * scaledH * g.canvas.frames;
            if (scaledW > 2048 || scaledH > 2048 || totalScaledPixels > 32_000_000) {
              return json(response, 422, {
                error: `GIF の出力画素数が上限を超えています（${scaledW}×${scaledH} × ${g.canvas.frames}F）。倍率を下げてください。`,
              });
            }
            const rendered = renderGraph(g);
            const gifName = `${stem}.gif`;
            writeFileAtomic(
              join(stageDir, gifName),
              encodeGif(rendered.frames, g.canvas.fps, gifScale, null, g.canvas.loop, g.canvas.frameDurations),
            );
            emitted.push(gifName);
          } else if (fmt.startsWith("rom-")) {
            const rendered = renderGraph(g);
            const romTarget = fmt.slice("rom-".length) as RomTarget;
            const romRes = exportRomBinary(rendered.frames[0]!, { target: romTarget, name: stem });
            for (const f of romRes.files) {
              const fileName = `${romRes.name}${f.suffix}`;
              writeFileAtomic(join(stageDir, fileName), typeof f.data === "string" ? Buffer.from(f.data, "utf8") : f.data);
              emitted.push(fileName);
            }
          } else {
            const rendered = renderGraph(g);
            const engineFmt = fmt as ExportFormat;
            const meta = detectPixelMetadata(g, rawJson);
            const dir4Result =
              engineFmt === "rpgmaker" && !meta.autotile && !meta.nineSlice && !g.canvas.tile
                ? renderRpgMaker4DirFrames(srcText, realFile, g, {
                    ...(variantOpt ? { variant: variantOpt } : {}),
                    ...(clipOpt && !allClipsOpt ? { clip: clipOpt } : {}),
                    ...(effectiveLook ? { lookOverride: effectiveLook } : {}),
                  })
                : null;
            if (dir4Result) warnings.push(...dir4Result.warnings);

            let sheet: ExportAssetSheet;
            if (allClipsOpt && g.clips.size > 0) {
              // 全クリップ統合時の総フレーム数・画素数予算を事前検証
              let plannedFrames = 0;
              for (const [, cDef] of g.clips) plannedFrames += cDef.frames ?? g.canvas.frames;
              const sheetScale = rendered.sheet.scale;
              const sheetPad = rendered.sheet.paddingPx;
              const estPixels = (g.canvas.width * sheetScale + sheetPad) * (g.canvas.height * sheetScale + sheetPad) * plannedFrames;
              if (plannedFrames > 512 || estPixels > 32_000_000) {
                return json(response, 422, {
                  error: `全クリップ統合書き出しの規模が上限を超えています（計 ${plannedFrames}F）。クリップ単位で書き出してください。`,
                });
              }

              const allFrames: PixelBuffer[] = [];
              const allNormals: (PixelBuffer | null)[] = [];
              const allEmissives: (PixelBuffer | null)[] = [];
              const allSpeculars: (PixelBuffer | null)[] = [];
              const allEvents: EvaluatedEvent[] = [];
              const clipSpecs: ExportClipSpec[] = [];
              const slotMap = new Map<string, { z: number; frames: PixelBuffer[] }>();
              let hasNormal = false;
              let hasEmissive = false;
              let hasSpecular = false;
              let missingNormal = false;
              let missingEmissive = false;
              let missingSpecular = false;
              for (const [cName, cDef] of g.clips) {
                const cc = compileGraphText(srcText, { ...baseCompileOpts, clip: cName });
                if (!cc.graph) throw new Error(`クリップ "${cName}" の検証に失敗しました。`);
                const rr = renderGraph(cc.graph);
                const from = allFrames.length;
                allFrames.push(...rr.frames);
                if (rr.normalFrames) {
                  hasNormal = true;
                  allNormals.push(...rr.normalFrames);
                } else {
                  missingNormal = true;
                  for (let i = 0; i < rr.frames.length; i++) allNormals.push(null);
                }
                if (rr.emissiveFrames) {
                  hasEmissive = true;
                  allEmissives.push(...rr.emissiveFrames);
                } else {
                  missingEmissive = true;
                  for (let i = 0; i < rr.frames.length; i++) allEmissives.push(null);
                }
                if (rr.specularFrames) {
                  hasSpecular = true;
                  allSpeculars.push(...rr.specularFrames);
                } else {
                  missingSpecular = true;
                  for (let i = 0; i < rr.frames.length; i++) allSpeculars.push(null);
                }
                for (const ev of rr.events ?? []) {
                  allEvents.push({ ...ev, frame: from + ev.frame });
                }
                for (const sl of rr.slots ?? []) {
                  let entry = slotMap.get(sl.name);
                  if (!entry) {
                    entry = { z: sl.z, frames: [] };
                    slotMap.set(sl.name, entry);
                  }
                  entry.frames.push(...sl.frames);
                }
                clipSpecs.push({
                  name: cName,
                  from,
                  to: allFrames.length - 1,
                  fps: cDef.fps,
                  loop: cDef.loop,
                  ...(cc.graph.canvas.frameDurations ? { frameDurations: cc.graph.canvas.frameDurations } : {}),
                });
              }
              const anyDur = clipSpecs.some((cl) => cl.frameDurations !== undefined);
              const flatDurs = anyDur
                ? clipSpecs.flatMap((cl) => {
                    const cnt = cl.to - cl.from + 1;
                    const fb = Math.max(10, Math.round(1000 / Math.max(1, cl.fps)));
                    return Array.from({ length: cnt }, (_, idx) => cl.frameDurations?.[idx] ?? fb);
                  })
                : undefined;
              const packed = packSheet(allFrames, 0, sheetPad, sheetScale);
              const fillAux = (list: (PixelBuffer | null)[], has: boolean, hadMissing: boolean, label: string) => {
                if (!has) return undefined;
                if (hadMissing) warnings.push(`一部クリップに ${label} が無いため透明フレームで補完しました。`);
                const filled = list.map((b) => b ?? new PixelBuffer(g.canvas.width, g.canvas.height));
                const p = packSheet(filled, 0, sheetPad, sheetScale);
                return encodePng(p.buffer.width, p.buffer.height, p.buffer.rgba);
              };
              const normalPng = fillAux(allNormals, hasNormal, missingNormal, "normal");
              const emissivePng = fillAux(allEmissives, hasEmissive, missingEmissive, "emissive");
              const specularPng = fillAux(allSpeculars, hasSpecular, missingSpecular, "specular");
              sheet = {
                name: stem,
                source: basename(realFile),
                png: encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba),
                ...(normalPng ? { normalPng } : {}),
                ...(emissivePng ? { emissivePng } : {}),
                ...(specularPng ? { specularPng } : {}),
                width: packed.buffer.width,
                height: packed.buffer.height,
                frameWidth: g.canvas.width * sheetScale,
                frameHeight: g.canvas.height * sheetScale,
                scale: sheetScale,
                fps: g.canvas.fps,
                ...(flatDurs && flatDurs.length === packed.rects.length ? { frameDurations: flatDurs } : {}),
                loop: g.canvas.loop,
                tile: g.canvas.tile,
                anchorPx: [g.canvas.anchor[0] * sheetScale, g.canvas.anchor[1] * sheetScale],
                rects: packed.rects,
                clips: clipSpecs,
                rawFrames: allFrames,
                ...meta,
                ...(allEvents.length > 0 ? { events: allEvents } : {}),
                ...(rpgTileSize ? { rpgTileSize } : {}),
                ...(scaleOpt ? { rpgScale: scaleOpt } : {}),
                ...(rpgObject ? { rpgObject: true } : {}),
                ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
                ...(slotMap.size > 0
                  ? { asepriteLayers: [...slotMap.entries()].sort(([, a], [, b]) => a.z - b.z).map(([sn, e]) => ({ name: sn, frames: e.frames })) }
                  : {}),
              };
            } else {
              const effectiveEvents = dir4Result ? dir4Result.events : rendered.events;
              sheet = {
                name: stem,
                source: basename(realFile),
                png: encodePng(rendered.sheet.buffer.width, rendered.sheet.buffer.height, rendered.sheet.buffer.rgba),
                ...(rendered.sheet.normal && rendered.sheet.normalBuffer
                  ? { normalPng: encodePng(rendered.sheet.normalBuffer.width, rendered.sheet.normalBuffer.height, rendered.sheet.normalBuffer.rgba) }
                  : {}),
                ...(rendered.sheet.emissive && rendered.sheet.emissiveBuffer
                  ? { emissivePng: encodePng(rendered.sheet.emissiveBuffer.width, rendered.sheet.emissiveBuffer.height, rendered.sheet.emissiveBuffer.rgba) }
                  : {}),
                ...(rendered.sheet.specular && rendered.sheet.specularBuffer
                  ? { specularPng: encodePng(rendered.sheet.specularBuffer.width, rendered.sheet.specularBuffer.height, rendered.sheet.specularBuffer.rgba) }
                  : {}),
                width: rendered.sheet.buffer.width,
                height: rendered.sheet.buffer.height,
                frameWidth: g.canvas.width * rendered.sheet.scale,
                frameHeight: g.canvas.height * rendered.sheet.scale,
                scale: rendered.sheet.scale,
                fps: g.canvas.fps,
                ...(g.canvas.frameDurations ? { frameDurations: g.canvas.frameDurations } : {}),
                loop: g.canvas.loop,
                tile: g.canvas.tile,
                anchorPx: [g.canvas.anchor[0] * rendered.sheet.scale, g.canvas.anchor[1] * rendered.sheet.scale],
                rects: rendered.sheet.rects,
                rawFrames: rendered.frames,
                ...meta,
                ...(effectiveEvents && effectiveEvents.length > 0 ? { events: effectiveEvents } : {}),
                ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
                ...(rpgTileSize ? { rpgTileSize } : {}),
                ...(scaleOpt ? { rpgScale: scaleOpt } : {}),
                ...(rpgObject ? { rpgObject: true } : {}),
                ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
                ...(rendered.slots && rendered.slots.length > 0
                  ? { asepriteLayers: [...rendered.slots].sort((a, b) => a.z - b.z).map((s) => ({ name: s.name, frames: s.frames })) }
                  : {}),
              };
            }
            const exported = writeEngineExport(sheet, stageDir, engineFmt);
            emitted.push(...exported.files);
            if (exported.warnings) warnings.push(...exported.warnings);
          }
        }

        // 公開直前に出力先ディレクトリ・全ステージング出力先のシンボリックリンクおよび保護対象衝突を全件再検証（TOCTOU & symlink 遮断）
        const finalOut = resolveSafeOutDir();
        if (!finalOut.ok) {
          return json(response, finalOut.status, { error: finalOut.error });
        }
        const depHitFinal = checkOutDirDeps(finalOut.canonicalOut);
        if (depHitFinal) {
          return json(response, 403, {
            error: `出力先フォルダ "${rawOutRel}" 内に入力ファイルまたは依存リソース（${depHitFinal}）が存在するため書き出しを拒否しました。`,
          });
        }
        const stagedRelFiles = collectStagedFiles(stageDir);
        const plannedCopies: Array<{ src: string; dest: string; rel: string }> = [];
        for (const relFile of stagedRelFiles) {
          const dest = resolve(finalOut.canonicalOut, relFile);
          if (!isStrictlyInside(finalOut.canonicalOut, dest)) {
            return json(response, 403, { error: `出力ファイル "${relFile}" が出力フォルダ外を指すため書き出しを拒否しました。` });
          }
          if (protectedKeys.has(normalizePathKey(dest))) {
            return json(response, 403, { error: `出力ファイル "${relFile}" が入力ファイルまたは依存リソースと衝突するため書き出しを拒否しました。` });
          }
          // 出力先までの各中間要素および最終ファイルがシンボリックリンクやディレクトリでないか lstat 検証
          const subParts = relFile.split(sep).filter(Boolean);
          let walkCur = finalOut.canonicalOut;
          for (let i = 0; i < subParts.length; i++) {
            walkCur = join(walkCur, subParts[i]!);
            try {
              const lst = lstatSync(walkCur);
              if (lst.isSymbolicLink()) {
                return json(response, 403, {
                  error: `出力先 "${relFile}" にシンボリックリンクが存在するため上書きを拒否しました。`,
                });
              }
              if (i < subParts.length - 1 && !lst.isDirectory()) {
                return json(response, 400, { error: `出力先 "${relFile}" の親パスがディレクトリではありません。` });
              }
              if (i === subParts.length - 1 && lst.isDirectory()) {
                return json(response, 400, { error: `出力先 "${relFile}" に同名ディレクトリが存在するため書き込めません。` });
              }
            } catch (err) {
              if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
                return json(response, 403, { error: `出力先 "${relFile}" の状態を確認できませんでした。` });
              }
            }
          }
          plannedCopies.push({ src: join(stageDir, relFile), dest, rel: relFile.replace(/\\/g, "/") });
        }

        mkdirSync(finalOut.canonicalOut, { recursive: true });
        const outStat = lstatSync(finalOut.canonicalOut);
        if (outStat.isSymbolicLink() || !outStat.isDirectory()) {
          return json(response, 403, { error: `出力先 "${rawOutRel}" の状態が不正なため書き出しを中止しました。` });
        }
        for (const item of plannedCopies) {
          writeFileAtomic(item.dest, readFileSync(item.src));
        }

        const finalFiles = emitted.length > 0 ? emitted : plannedCopies.map((c) => c.rel);
        const outBody: EngineExportResponse = {
          ok: true,
          format: fmt as EditorEngineFormat,
          outDir: finalOut.relFromWorkspace.replace(/\\/g, "/"),
          files: finalFiles,
          warnings,
        };
        return json(response, 200, outBody);
      } catch (err) {
        return json(response, 422, { error: err instanceof Error ? err.message : String(err) });
      } finally {
        rmSync(stageDir, { recursive: true, force: true });
      }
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
      let payload: { text?: unknown; baseRevision?: unknown; file?: unknown } | null = null;
      try {
        payload = body === null ? null : (JSON.parse(body) as { text?: unknown; baseRevision?: unknown; file?: unknown });
      } catch {
        payload = null;
      }
      if (
        payload === null ||
        typeof payload.text !== "string" ||
        !(typeof payload.baseRevision === "string" || payload.baseRevision === null) ||
        (payload.file !== undefined && typeof payload.file !== "string")
      ) {
        return json(response, 400, { error: "本文は { text, baseRevision } の形にしてください。" });
      }
      if (Buffer.byteLength(payload.text) > MAX_GRAPH_BYTES) return json(response, 413, { error: "グラフファイルが大きすぎます。" });
      if (parseJson(payload.text).value === undefined) return json(response, 422, { error: "JSON として読めない内容は書き込めません。" });

      refresh();
      if ((payload.file !== undefined && payload.file !== basename(file)) || (snapshot?.revision ?? null) !== payload.baseRevision) {
        return json(response, 409, snapshot ? graphResponse(snapshot) : { error: `${basename(file)} がありません。`, path: file });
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
