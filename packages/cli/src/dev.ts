// Phase 16: `pxgraph dev` — Live HMR 開発サーバー（127.0.0.1 限定・SSE `/__px_hmr`・@pxgraph/runtime PxHotReload 連携）。
// *.px.json の保存を検知してメモリ上で即座に再描画し、接続中ブラウザのゲーム画面／ダッシュボードへ
// リロードなしでテクスチャ更新を配信する。

import { compileGraphText, renderGraph, scoreRender, type ImageLoader } from "@pxgraph/core";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, watch, type FSWatcher } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isAssetGraphFile, makeGraphLoader, makeStyleLoader } from "./loaders";
import { decodePng, encodePng } from "./png";

export interface DevServerOptions {
  /** 監視対象の *.px.json ファイルまたはディレクトリ。 */
  target: string;
  /** 待ち受けポート（0 で空きポート自動割り当て、既定 4174）。 */
  port: number;
}

export interface DevServerHandle {
  url: string;
  port: number;
  assets(): DevAssetSummary[];
  close(): Promise<void>;
}

export interface DevAssetSummary {
  name: string;
  file: string;
  hash: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  score: number;
  grade: string;
  sheetUrl: string;
  normalUrl?: string;
  emissiveUrl?: string;
  specularUrl?: string;
  error?: string;
}

interface CachedAsset {
  summary: DevAssetSummary;
  mtimeMs: number;
  sheetPng: Uint8Array;
  normalPng?: Uint8Array;
  emissivePng?: Uint8Array;
  specularPng?: Uint8Array;
  metaJson: string;
}

function stripPxExt(file: string): string {
  const b = basename(file);
  if (b.endsWith(".px.json")) return b.slice(0, -".px.json".length);
  return b.replace(/\.json$/i, "");
}

function makeImageLoader(graphPath: string): ImageLoader {
  const baseDir = dirname(resolve(graphPath));
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
    try {
      return decodePng(readFileSync(full));
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
}

function findRuntimeEsmPath(): string | null {
  for (const rel of [
    "../../../packages/runtime/dist/index.js",
    "../../runtime/dist/index.js",
    "../../../../packages/runtime/dist/index.js",
  ]) {
    const candidate = fileURLToPath(new URL(rel, import.meta.url));
    if (existsSync(candidate)) return candidate;
  }
  const cwdPath = resolve("packages/runtime/dist/index.js");
  return existsSync(cwdPath) ? cwdPath : null;
}

function renderOneAsset(filePath: string): CachedAsset {
  const abs = resolve(filePath);
  const name = stripPxExt(abs);
  const mtimeMs = existsSync(abs) ? statSync(abs).mtimeMs : 0;
  try {
    const text = readFileSync(abs, "utf8");
    const compiled = compileGraphText(text, {
      loadImage: makeImageLoader(abs),
      loadStyle: makeStyleLoader(abs),
      loadGraph: makeGraphLoader(abs),
      basePath: abs,
    });
    if (!compiled.graph) {
      const msg = compiled.issues.map((i) => `${i.code}: ${i.message}`).join("; ");
      return {
        summary: {
          name,
          file: abs,
          hash: createHash("sha256").update(msg).digest("hex").slice(0, 12),
          width: 1,
          height: 1,
          frames: 1,
          fps: 1,
          score: 0,
          grade: "D",
          sheetUrl: `/assets/${name}.sheet.png`,
          error: msg,
        },
        mtimeMs,
        sheetPng: encodePng(1, 1, new Uint8Array(4)),
        metaJson: JSON.stringify({ error: msg }),
      };
    }
    const res = renderGraph(compiled.graph);
    const sc = scoreRender(compiled.graph, res, compiled.issues);
    const sheetPng = encodePng(res.sheet.buffer.width, res.sheet.buffer.height, res.sheet.buffer.rgba);
    const normalPng = res.sheet.normalBuffer
      ? encodePng(res.sheet.normalBuffer.width, res.sheet.normalBuffer.height, res.sheet.normalBuffer.rgba)
      : undefined;
    const emissivePng = res.sheet.emissiveBuffer
      ? encodePng(res.sheet.emissiveBuffer.width, res.sheet.emissiveBuffer.height, res.sheet.emissiveBuffer.rgba)
      : undefined;
    const specularPng = res.sheet.specularBuffer
      ? encodePng(res.sheet.specularBuffer.width, res.sheet.specularBuffer.height, res.sheet.specularBuffer.rgba)
      : undefined;

    const hash = createHash("sha256").update(sheetPng).digest("hex").slice(0, 12);
    const summary: DevAssetSummary = {
      name,
      file: abs,
      hash,
      width: compiled.graph.canvas.width,
      height: compiled.graph.canvas.height,
      frames: compiled.graph.canvas.frames,
      fps: compiled.graph.canvas.fps,
      score: sc.total,
      grade: sc.grade,
      sheetUrl: `/assets/${name}.sheet.png`,
      ...(normalPng ? { normalUrl: `/assets/${name}.normal.png` } : {}),
      ...(emissivePng ? { emissiveUrl: `/assets/${name}.emissive.png` } : {}),
      ...(specularPng ? { specularUrl: `/assets/${name}.specular.png` } : {}),
    };
    const metaJson = JSON.stringify(
      {
        ...summary,
        sheetWidth: res.sheet.buffer.width,
        sheetHeight: res.sheet.buffer.height,
        rects: res.sheet.rects,
      },
      null,
      2,
    );
    return {
      summary,
      mtimeMs,
      sheetPng,
      ...(normalPng ? { normalPng } : {}),
      ...(emissivePng ? { emissivePng } : {}),
      ...(specularPng ? { specularPng } : {}),
      metaJson,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      summary: {
        name,
        file: abs,
        hash: createHash("sha256").update(msg).digest("hex").slice(0, 12),
        width: 1,
        height: 1,
        frames: 1,
        fps: 1,
        score: 0,
        grade: "D",
        sheetUrl: `/assets/${name}.sheet.png`,
        error: msg,
      },
      mtimeMs,
      sheetPng: encodePng(1, 1, new Uint8Array(4)),
      metaJson: JSON.stringify({ error: msg }),
    };
  }
}

function buildDashboardHtml(targetLabel: string): string {
  const safe = targetLabel.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>pxgraph dev — Live HMR Studio</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; background: #10131d; color: #e6ebf5; }
  header { display: flex; align-items: center; gap: 12px; padding: 12px 18px; border-bottom: 1px solid #262e45; background: #151926; flex-wrap: nowrap; }
  header strong, header span { white-space: nowrap; }
  .pill { padding: 3px 9px; border-radius: 999px; font-size: 12px; border: 1px solid #2e8560; background: #143025; color: #7ae8b8; white-space: nowrap; }
  .pill.off { border-color: #7c3844; background: #2c171c; color: #ff8e9c; }
  main { padding: 18px; max-width: 1280px; margin: 0 auto; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 14px; }
  .card { background: #171c2b; border: 1px solid #2a334d; border-radius: 8px; padding: 10px; transition: border-color .2s; }
  .card.flash { border-color: #5fcde4; box-shadow: 0 0 0 2px rgba(95,205,228,0.28); }
  .stage { height: 112px; display: flex; align-items: center; justify-content: center; border-radius: 6px; overflow: hidden;
    background-image: linear-gradient(45deg,#1d2233 25%,transparent 25%),linear-gradient(-45deg,#1d2233 25%,transparent 25%),
      linear-gradient(45deg,transparent 75%,#1d2233 75%),linear-gradient(-45deg,transparent 75%,#1d2233 75%);
    background-size: 16px 16px; background-position: 0 0,0 8px,8px -8px,-8px 0; background-color: #242b3f; }
  .stage img { image-rendering: pixelated; max-width: 100%; max-height: 100%; object-fit: contain; transform: scale(2); }
  .meta { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; font-size: 12px; }
  .sub { color: #8c9ab8; font-size: 11px; margin-top: 4px; }
  .log { margin-top: 18px; padding: 10px 12px; background: #141824; border: 1px solid #262e45; border-radius: 6px; font-size: 12px; color: #9db0d4; max-height: 140px; overflow: auto; }
  pre { background: #141824; border: 1px solid #262e45; padding: 10px 12px; border-radius: 6px; font-size: 12px; color: #9fe8cf; overflow-x: auto; }
</style>
</head>
<body>
<header>
  <strong>pxgraph dev</strong>
  <span style="color:#8c9ab8;font-size:12px;overflow:hidden;text-overflow:ellipsis;max-width:460px">${safe}</span>
  <span id="status" class="pill off">接続中...</span>
  <span id="count" style="margin-left:auto;font-size:12px;color:#8c9ab8">HMR 更新: 0 回</span>
</header>
<main>
  <div id="grid" class="grid"></div>
  <div id="log" class="log">HMR イベント待機中...</div>
  <pre>import { PxHotReload } from "/runtime/index.js";
const hmr = new PxHotReload().connect();
hmr.onUpdate("*", (ev, ch) =&gt; { /* ch.sheet / ch.normal をゲームへ即時反映 */ });</pre>
</main>
<script type="module">
  import { PxHotReload } from "/runtime/index.js";
  const grid = document.getElementById("grid");
  const statusEl = document.getElementById("status");
  const countEl = document.getElementById("count");
  const logEl = document.getElementById("log");
  const cards = new Map();
  let updates = 0;

  function addLog(msg) {
    const line = document.createElement("div");
    line.textContent = "[" + new Date().toLocaleTimeString() + "] " + msg;
    logEl.prepend(line);
  }

  function upsertCard(a, flash) {
    let el = cards.get(a.name);
    if (!el) {
      el = document.createElement("div");
      el.className = "card";
      el.dataset.asset = a.name;
      el.innerHTML = '<div class="stage"><img alt=""></div><div class="meta"><strong class="nm"></strong><span class="sc"></span></div><div class="sub"></div>';
      grid.appendChild(el);
      cards.set(a.name, el);
    }
    const img = el.querySelector("img");
    img.src = a.sheetUrl + "?v=" + encodeURIComponent(a.hash);
    el.querySelector(".nm").textContent = a.name;
    el.querySelector(".sc").textContent = a.error ? "ERR" : (a.score + a.grade);
    el.querySelector(".sub").textContent = a.error ? a.error : (a.width + "x" + a.height + " • " + a.frames + "F • #" + a.hash.slice(0, 6));
    if (flash) {
      el.classList.add("flash");
      setTimeout(() => el.classList.remove("flash"), 600);
    }
  }

  const init = await fetch("/api/assets").then(r => r.json());
  for (const a of init.assets) upsertCard(a, false);
  addLog("初期読み込み完了 (" + init.assets.length + " アセット)");

  const hmr = new PxHotReload().connect();
  const checkTimer = setInterval(() => {
    if (hmr.connected) {
      statusEl.textContent = "LIVE HMR 接続中";
      statusEl.classList.remove("off");
    } else {
      statusEl.textContent = "再接続中...";
      statusEl.classList.add("off");
    }
  }, 200);

  hmr.onUpdate("*", (ev) => {
    updates++;
    countEl.textContent = "HMR 更新: " + updates + " 回";
    upsertCard({ ...ev, score: 100, grade: "S" }, true);
    addLog("HOT RELOAD: " + ev.name + " (" + ev.width + "x" + ev.height + ", hash=" + ev.hash.slice(0, 6) + ")");
    window.__PX_HMR_LAST__ = ev;
    window.__PX_HMR_COUNT__ = updates;
  });

  window.addEventListener("beforeunload", () => { clearInterval(checkTimer); hmr.close(); });
</script>
</body>
</html>`;
}

export async function startDevServer(options: DevServerOptions): Promise<DevServerHandle> {
  const absTarget = resolve(options.target);
  if (!existsSync(absTarget)) {
    throw new Error(`監視対象が見つかりません（${absTarget}）`);
  }

  const isSingleFile = statSync(absTarget).isFile();
  const watchDir = isSingleFile ? dirname(absTarget) : absTarget;
  const runtimePath = findRuntimeEsmPath();

  const discoverFiles = (): string[] => {
    if (isSingleFile) return [absTarget];
    return readdirSync(watchDir)
      .filter((f) => isAssetGraphFile(f))
      .sort()
      .map((f) => join(watchDir, f));
  };

  const cache = new Map<string, CachedAsset>();
  for (const f of discoverFiles()) {
    const rendered = renderOneAsset(f);
    cache.set(rendered.summary.name, rendered);
  }

  const clients = new Set<ServerResponse>();
  const broadcast = (event: string, data: unknown): void => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) {
      try {
        res.write(payload);
      } catch {
        clients.delete(res);
      }
    }
  };

  const scanAndReload = (): void => {
    const files = discoverFiles();
    for (const f of files) {
      const name = stripPxExt(f);
      const curMtime = existsSync(f) ? statSync(f).mtimeMs : 0;
      const prev = cache.get(name);
      if (!prev || prev.mtimeMs !== curMtime) {
        const next = renderOneAsset(f);
        cache.set(name, next);
        if (!prev || prev.summary.hash !== next.summary.hash) {
          broadcast("asset-updated", {
            name: next.summary.name,
            hash: next.summary.hash,
            width: next.summary.width,
            height: next.summary.height,
            frames: next.summary.frames,
            fps: next.summary.fps,
            sheetUrl: next.summary.sheetUrl,
            ...(next.summary.normalUrl ? { normalUrl: next.summary.normalUrl } : {}),
            ...(next.summary.emissiveUrl ? { emissiveUrl: next.summary.emissiveUrl } : {}),
            ...(next.summary.specularUrl ? { specularUrl: next.summary.specularUrl } : {}),
          });
        }
      }
    }
  };

  let debounce: NodeJS.Timeout | undefined;
  const scheduleScan = () => {
    clearTimeout(debounce);
    debounce = setTimeout(scanAndReload, 40);
  };

  let watcher: FSWatcher | undefined;
  try {
    watcher = watch(watchDir, () => scheduleScan());
  } catch {
    // ポーリングフォールバックあり
  }
  const poll = setInterval(scanAndReload, 350);

  const dashboardHtml = buildDashboardHtml(absTarget);

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;

    // CORS for local game dev servers (127.0.0.1 / localhost)
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "no-store");

    if (pathname === "/" || pathname === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(dashboardHtml);
      return;
    }

    if (pathname === "/__px_hmr") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`event: ready\ndata: ${JSON.stringify({ count: cache.size })}\n\n`);
      clients.add(res);
      req.on("close", () => {
        clients.delete(res);
      });
      return;
    }

    if (pathname === "/api/assets") {
      const list = [...cache.values()].map((c) => c.summary);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ assets: list }, null, 2));
      return;
    }

    if (pathname === "/runtime/index.js" && runtimePath && existsSync(runtimePath)) {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
      res.end(readFileSync(runtimePath));
      return;
    }

    if (pathname.startsWith("/assets/")) {
      const filePart = decodeURIComponent(pathname.slice("/assets/".length));
      const m = filePart.match(/^(.+)\.(sheet|normal|emissive|specular)\.(png|json)$/);
      if (m) {
        const assetName = m[1]!;
        const kind = m[2]!;
        const ext = m[3]!;
        const cached = cache.get(assetName);
        if (cached) {
          if (ext === "json" && kind === "sheet") {
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
            res.end(cached.metaJson);
            return;
          }
          const bin =
            kind === "sheet"
              ? cached.sheetPng
              : kind === "normal"
                ? cached.normalPng
                : kind === "emissive"
                  ? cached.emissivePng
                  : cached.specularPng;
          if (bin) {
            res.writeHead(200, { "Content-Type": "image/png" });
            res.end(bin);
            return;
          }
        }
      }
    }

    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(options.port, "127.0.0.1", () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : options.port;
  const url = `http://127.0.0.1:${actualPort}/`;

  return {
    url,
    port: actualPort,
    assets: () => [...cache.values()].map((c) => c.summary),
    close: () =>
      new Promise<void>((done) => {
        clearTimeout(debounce);
        clearInterval(poll);
        watcher?.close();
        for (const c of clients) c.end();
        clients.clear();
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}

export async function cmdDev(args: string[]): Promise<number> {
  let target = ".";
  let port = 4174;
  let targetSpecified = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--port") {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 0 || n > 65535) {
        process.stderr.write("ERROR [E_CLI] --port: 0〜65535 のポート番号を指定してください。\n  修正方法: --port 4174\n");
        return 1;
      }
      port = n;
    } else if (!a.startsWith("-") && !targetSpecified) {
      target = a;
      targetSpecified = true;
    } else {
      process.stderr.write(
        `ERROR [E_CLI] dev: 不明なオプション "${a}" です。\n  修正方法: pxgraph dev <dir|file.px.json> [--port 4174]\n`,
      );
      return 1;
    }
  }

  let handle: DevServerHandle;
  try {
    handle = await startDevServer({ target, port });
  } catch (err) {
    process.stderr.write(
      `ERROR [E_DEV] dev サーバーを起動できません: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 対象パスやポート番号を確認する。\n`,
    );
    return 1;
  }

  process.stdout.write(`pxgraph dev Live HMR サーバーを起動しました: ${handle.url}\n`);
  process.stdout.write(`  監視対象: ${resolve(target)} (${handle.assets().length} アセット)\n`);
  process.stdout.write(`  SSE エンドポイント: ${handle.url}__px_hmr\n`);
  process.stdout.write("  終了するには Ctrl+C を押してください。\n");

  await new Promise<void>((done) => {
    const stop = () => {
      void handle.close().then(done);
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return 0;
}
