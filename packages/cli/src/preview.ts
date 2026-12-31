// `pxgraph preview` — 自己完結・完全オフライン HTML ギャラリー＆タイル確認＋2D 法線ライト＆パララックス実演（Phase 4 / Phase 7）。
// 外部通信ゼロ（strict CSP）で全アセットを data URI 埋め込みし、一覧再生・法線表示・2D リアルタイム光源・オートタイル試し塗り・視差スクロール実演を提供する。

import {
  AUTOTILE_16_MASKS,
  AUTOTILE_47_MASKS,
  compileGraphText,
  packSheet,
  parseJson,
  renderGraph,
  scoreRender,
  type ImageLoader,
  type PixelBuffer,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { detectPixelMetadata, type ExportClipSpec } from "./export";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { expandGraphPaths } from "./pack";
import { decodePng, encodePng } from "./png";

interface PreviewParallaxLayer {
  name: string;
  speed: number;
  dataUri: string;
}

interface PreviewItem {
  name: string;
  description: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  frameDurations?: readonly number[];
  loop: boolean;
  tile: boolean;
  colors: number;
  score: number;
  grade: string;
  sheetDataUri: string;
  normalDataUri?: string;
  clips?: ExportClipSpec[];
  autotile?: { layout: "bitmask16" | "blob47" | "wall16"; tileSize: number; columns: number; rows: number; masks: readonly number[] };
  parallaxLayers?: PreviewParallaxLayer[];
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function safeJsonScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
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

function stripExt(filePath: string): string {
  const base = basename(filePath);
  if (base.endsWith(".px.json")) return base.slice(0, -".px.json".length);
  if (base.endsWith(".json")) return base.slice(0, -".json".length);
  return base;
}

function buildPreviewHtml(title: string, items: readonly PreviewItem[]): string {
  const safeTitle = escapeHtml(title);
  const tileItems = items.filter((it) => it.tile || it.autotile);
  const parallaxItems = items.filter((it) => it.parallaxLayers && it.parallaxLayers.length > 0);
  const hasAnyNormal = items.some((it) => Boolean(it.normalDataUri));

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:;">
<title>${safeTitle}</title>
<style>
  :root {
    --bg: #0f131d; --surface: #161c2a; --subtle: #1d2538; --border: #2c3750;
    --text: #e6ecf6; --muted: #95a3bd; --primary: #5b8ef5; --primary-soft: rgba(91,142,245,0.18);
    --ok: #46c982; --warn: #f5b942; --warm: #ffb85c;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif; }
  header { position: sticky; top: 0; z-index: 10; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 16px; background: var(--surface); border-bottom: 1px solid var(--border); }
  header h1 { margin: 0; font-size: 15px; font-weight: 600; }
  .grow { flex: 1; }
  button, input[type="search"], select { font: inherit; color: var(--text); background: var(--subtle); border: 1px solid var(--border); border-radius: 6px; padding: 4px 10px; }
  button { cursor: pointer; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button[aria-pressed="true"] { background: var(--primary-soft); border-color: var(--primary); color: #b5ceff; font-weight: 600; }
  #btn-light[aria-pressed="true"] { background: rgba(255,184,92,0.18); border-color: var(--warm); color: #ffdca8; }
  main { display: grid; grid-template-columns: repeat(auto-fill, minmax(276px, 1fr)); gap: 14px; padding: 16px; }
  main[hidden], section[hidden] { display: none; }
  .card { display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
  .card[hidden] { display: none; }
  .card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--border); }
  .card-name { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .badge { font-size: 11px; padding: 1px 7px; border-radius: 99px; font-weight: 600; background: rgba(70,201,130,0.16); color: var(--ok); }
  .stage { position: relative; display: flex; align-items: center; justify-content: center; height: 204px; padding: 12px; background: #101219; }
  body[data-bg="light"] .stage { background: #eef1f7; }
  body[data-bg="checker"] .stage { background: repeating-conic-gradient(#2d3240 0% 25%, #3c4254 0% 50%) 50% / 16px 16px; }
  .stage canvas { max-width: 100%; max-height: 100%; image-rendering: pixelated; image-rendering: crisp-edges; }
  .light-dot { position: absolute; width: 12px; height: 12px; border-radius: 99px; background: radial-gradient(circle, #fff8d6 0%, #ffa940 55%, transparent 100%); pointer-events: none; transform: translate(-50%, -50%); display: none; }
  .clips { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px 10px; border-top: 1px solid var(--border); background: var(--subtle); }
  .clips button { font-size: 11px; padding: 2px 7px; }
  .meta { padding: 8px 12px 10px; display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
  .desc { color: var(--text); }
  .tile-page, .parallax-page { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
  .tile-bar, .parallax-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 14px; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; }
  .tile-stage, .parallax-stage { display: flex; justify-content: center; padding: 16px; background: #0c0f17; border: 1px solid var(--border); border-radius: 10px; overflow: auto; }
  .tile-stage canvas { image-rendering: pixelated; image-rendering: crisp-edges; cursor: crosshair; border: 1px solid var(--border); }
  .parallax-stage canvas { image-rendering: pixelated; image-rendering: crisp-edges; cursor: grab; border: 1px solid var(--border); }
  .parallax-stage canvas:active { cursor: grabbing; }
  .layer-checks { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .layer-checks label { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--text); }
</style>
</head>
<body data-bg="dark">
<header>
  <h1>${safeTitle}</h1>
  <button type="button" id="tab-gallery" aria-pressed="true">一覧 (${items.length})</button>
  <button type="button" id="tab-tiles" aria-pressed="false"${tileItems.length === 0 ? " disabled" : ""}>タイル確認 (${tileItems.length})</button>
  <button type="button" id="tab-parallax" aria-pressed="false"${parallaxItems.length === 0 ? " disabled" : ""}>パララックス (${parallaxItems.length})</button>
  <input type="search" id="search" placeholder="素材名で絞り込み…">
  <div class="grow"></div>
  <button type="button" id="bg-dark" aria-pressed="true">暗</button>
  <button type="button" id="bg-light" aria-pressed="false">明</button>
  <button type="button" id="bg-checker" aria-pressed="false">市松</button>
  <button type="button" id="btn-normal" aria-pressed="false"${hasAnyNormal ? "" : " disabled"}>法線表示</button>
  <button type="button" id="btn-light" aria-pressed="false"${hasAnyNormal ? "" : " disabled"}>2Dライト</button>
  <button type="button" id="btn-play" aria-pressed="true">再生中</button>
</header>

<main id="gallery"></main>

<section id="tile-section" class="tile-page" hidden>
  <div class="tile-bar">
    <label>タイル素材: <select id="tile-select"></select></label>
    <button type="button" id="tile-fill">全塗り</button>
    <button type="button" id="tile-island">島サンプル</button>
    <button type="button" id="tile-clear">消去</button>
    <span style="color:var(--muted)">左ドラッグで配置・右ドラッグで消去（オートタイルは近傍ビットマスク自動連結）</span>
  </div>
  <div class="tile-stage">
    <canvas id="tile-canvas" width="576" height="384"></canvas>
  </div>
</section>

<section id="parallax-section" class="parallax-page" hidden>
  <div class="parallax-bar">
    <label>背景シーン: <select id="parallax-select"></select></label>
    <button type="button" id="parallax-toggle" aria-pressed="true">スクロール中</button>
    <label>速度: <input type="range" id="parallax-speed" min="0.2" max="3" step="0.1" value="1"> <span id="parallax-speed-val">1.0x</span></label>
    <div id="parallax-layers" class="layer-checks"></div>
    <span style="color:var(--muted)">左右ドラッグでカメラ移動</span>
  </div>
  <div class="parallax-stage">
    <canvas id="parallax-canvas" width="768" height="384"></canvas>
  </div>
</section>

<script>
const ITEMS = ${safeJsonScript(items)};
const TILE_ITEMS = ITEMS.filter(i => i.tile || i.autotile).sort((a, b) => (b.autotile ? (b.autotile.layout === "blob47" ? 2 : 1) : 0) - (a.autotile ? (a.autotile.layout === "blob47" ? 2 : 1) : 0));
const PARALLAX_ITEMS = ITEMS.filter(i => i.parallaxLayers && i.parallaxLayers.length > 0);
let playing = true;
let showNormal = false;
let lightMode = false;

const images = new Map();
const imagePixels = new Map();

function loadImg(uri) {
  if (!uri) return Promise.resolve(null);
  if (images.has(uri)) return images.get(uri);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = uri;
  });
  images.set(uri, p);
  return p;
}

function getPixels(uri, img) {
  if (imagePixels.has(uri)) return imagePixels.get(uri);
  const off = document.createElement("canvas");
  off.width = img.width;
  off.height = img.height;
  const c = off.getContext("2d");
  c.drawImage(img, 0, 0);
  const data = c.getImageData(0, 0, img.width, img.height);
  imagePixels.set(uri, data);
  return data;
}

const gallery = document.getElementById("gallery");
const cards = [];

for (const item of ITEMS) {
  const card = document.createElement("article");
  card.className = "card";
  card.dataset.name = (item.name + " " + item.description).toLowerCase();
  card.innerHTML =
    '<div class="card-head"><span class="card-name">' + item.name + '</span><span class="badge">' + item.score + ' (' + item.grade + ')</span></div>' +
    '<div class="stage"><canvas></canvas><div class="light-dot"></div></div>' +
    (item.clips && item.clips.length > 0 ? '<div class="clips"></div>' : '') +
    '<div class="meta"><div class="desc">' + (item.description || item.name) + '</div><div>' +
      item.width + 'x' + item.height + ' · ' + item.frames + 'F · ' + item.colors + '色' +
      (item.autotile ? ' · ' + item.autotile.layout : item.tile ? ' · 3x3 タイル' : '') +
      (item.normalDataUri ? ' · 法線あり' : '') +
      (item.parallaxLayers ? ' · ' + item.parallaxLayers.length + '層パララックス' : '') +
    '</div></div>';
  const stage = card.querySelector(".stage");
  const canvas = card.querySelector("canvas");
  const dot = card.querySelector(".light-dot");
  const litOff = document.createElement("canvas");
  const state = {
    item, card, stage, canvas, dot, litOff,
    clipIdx: 0, frame: 0, acc: 0,
    hoverLight: null,
  };
  stage.addEventListener("pointermove", (e) => {
    if (!lightMode || !item.normalDataUri) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const lx = (e.clientX - rect.left) / rect.width;
    const ly = (e.clientY - rect.top) / rect.height;
    state.hoverLight = { x: lx, y: ly };
  });
  stage.addEventListener("pointerleave", () => {
    state.hoverLight = null;
  });
  if (item.clips && item.clips.length > 0) {
    const bar = card.querySelector(".clips");
    item.clips.forEach((c, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = c.name;
      btn.setAttribute("aria-pressed", idx === 0 ? "true" : "false");
      btn.onclick = () => {
        state.clipIdx = idx;
        state.frame = c.from;
        state.acc = 0;
        bar.querySelectorAll("button").forEach((b, j) => b.setAttribute("aria-pressed", j === idx ? "true" : "false"));
      };
      bar.appendChild(btn);
    });
  }
  gallery.appendChild(card);
  cards.push(state);
}

const loadedAssets = new Map();
const preloadUris = ITEMS.flatMap(it => [
  it.sheetDataUri,
  it.normalDataUri,
  ...(it.parallaxLayers ? it.parallaxLayers.map(l => l.dataUri) : []),
]).filter(Boolean);

Promise.all(preloadUris.map(u => loadImg(u).then(img => { if (img) loadedAssets.set(u, img); }))).then(() => {
  let last = performance.now();

  function drawLitFrame(st, now) {
    const it = st.item;
    const albedoImg = loadedAssets.get(it.sheetDataUri);
    const normalImg = loadedAssets.get(it.normalDataUri);
    if (!albedoImg || !normalImg) return;
    const aData = getPixels(it.sheetDataUri, albedoImg);
    const nData = getPixels(it.normalDataUri, normalImg);

    const fw = it.width, fh = it.height;
    const sx = st.frame * fw;
    if (st.litOff.width !== fw) st.litOff.width = fw;
    if (st.litOff.height !== fh) st.litOff.height = fh;
    const lctx = st.litOff.getContext("2d");
    const outImg = lctx.createImageData(fw, fh);
    const out = outImg.data;
    const aBuf = aData.data;
    const nBuf = nData.data;
    const sheetW = aData.width;

    // マウス未ホバー時はトーチ光源が滑らかに旋回して法線凹凸を見せる
    const ang = now * 0.0016;
    const normLx = st.hoverLight ? st.hoverLight.x : 0.5 + Math.cos(ang) * 0.36;
    const normLy = st.hoverLight ? st.hoverLight.y : 0.42 + Math.sin(ang) * 0.28;
    const lightPxX = normLx * fw;
    const lightPxY = normLy * fh;
    const lightZ = Math.max(10, Math.max(fw, fh) * 0.42);
    const radius = Math.max(24, Math.max(fw, fh) * 1.45);

    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        const sIdx = (y * sheetW + (sx + x)) * 4;
        const dIdx = (y * fw + x) * 4;
        const alpha = aBuf[sIdx + 3];
        if (alpha === 0) {
          out[dIdx + 3] = 0;
          continue;
        }
        const nx = (nBuf[sIdx] / 255) * 2 - 1;
        const ny = (nBuf[sIdx + 1] / 255) * 2 - 1;
        const nz = (nBuf[sIdx + 2] / 255) * 2 - 1;

        const dx = lightPxX - x;
        const dy = y - lightPxY; // +Y UP タンジェント法線空間へ一致
        const dist = Math.hypot(dx, dy, lightZ);
        const lx = dx / dist, ly = dy / dist, lz = lightZ / dist;
        const ndl = Math.max(0, nx * lx + ny * ly + nz * lz);
        const atten = Math.max(0, 1 - Math.hypot(dx, dy) / radius);
        const diff = ndl * (0.45 + 0.95 * atten);
        // Blinn-Phong ハーフベクトル鏡面ハイライト
        const hx = lx, hy = ly, hz = lz + 1;
        const hLen = Math.hypot(hx, hy, hz) || 1;
        const spec = Math.pow(Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen), 14) * 0.45 * atten;

        const ar = aBuf[sIdx], ag = aBuf[sIdx + 1], ab = aBuf[sIdx + 2];
        // 冷たい夜気アンビエント + 暖かいトーチ直接光
        const r = Math.min(255, Math.round(ar * (0.28 + diff * 1.15) + spec * 255));
        const g = Math.min(255, Math.round(ag * (0.31 + diff * 1.02) + spec * 230));
        const b = Math.min(255, Math.round(ab * (0.42 + diff * 0.82) + spec * 180));
        out[dIdx] = r;
        out[dIdx + 1] = g;
        out[dIdx + 2] = b;
        out[dIdx + 3] = alpha;
      }
    }
    lctx.putImageData(outImg, 0, 0);

    const scale = Math.max(1, Math.min(8, Math.floor(180 / Math.max(fw, fh))));
    const dw = fw * scale, dh = fh * scale;
    if (st.canvas.width !== dw) st.canvas.width = dw;
    if (st.canvas.height !== dh) st.canvas.height = dh;
    const ctx = st.canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, dw, dh);
    ctx.drawImage(st.litOff, 0, 0, fw, fh, 0, 0, dw, dh);

    // 光源インジケータ表示
    const cRect = st.canvas.getBoundingClientRect();
    const sRect = st.stage.getBoundingClientRect();
    if (cRect.width > 0 && sRect.width > 0) {
      st.dot.style.display = "block";
      st.dot.style.left = (cRect.left - sRect.left + normLx * cRect.width) + "px";
      st.dot.style.top = (cRect.top - sRect.top + normLy * cRect.height) + "px";
    }
  }

  function drawCard(st, now) {
    const it = st.item;
    if (lightMode && it.normalDataUri && !showNormal) {
      drawLitFrame(st, now);
      return;
    }
    st.dot.style.display = "none";
    const uri = showNormal && it.normalDataUri ? it.normalDataUri : it.sheetDataUri;
    const img = loadedAssets.get(uri);
    if (!img) return;
    const scale = it.tile && !it.autotile
      ? Math.max(2, Math.floor(176 / (Math.max(it.width, it.height) * 3)))
      : Math.max(1, Math.min(8, Math.floor(180 / Math.max(it.width, it.height))));
    const dw = (it.tile && !it.autotile ? it.width * 3 : it.width) * scale;
    const dh = (it.tile && !it.autotile ? it.height * 3 : it.height) * scale;
    if (st.canvas.width !== dw) st.canvas.width = dw;
    if (st.canvas.height !== dh) st.canvas.height = dh;
    const ctx = st.canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, dw, dh);
    const sx = st.frame * it.width;
    if (it.tile && !it.autotile) {
      for (let ty = 0; ty < 3; ty++) {
        for (let tx = 0; tx < 3; tx++) {
          ctx.drawImage(img, sx, 0, it.width, it.height, tx * it.width * scale, ty * it.height * scale, it.width * scale, it.height * scale);
        }
      }
    } else {
      ctx.drawImage(img, sx, 0, it.width, it.height, 0, 0, dw, dh);
    }
  }

  function tick(now) {
    const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
    last = now;
    if (!gallery.hidden) {
      for (const st of cards) {
        const it = st.item;
        const clip = it.clips && it.clips[st.clipIdx];
        const from = clip ? clip.from : 0;
        const to = clip ? clip.to : Math.max(0, it.frames - 1);
        const fps = clip ? clip.fps : it.fps;
        if (playing && to > from) {
          const getDurMs = (f) =>
            (clip && clip.frameDurations && clip.frameDurations[f - from]) ||
            (it.frameDurations && it.frameDurations[f]) ||
            (1000 / Math.max(1, fps));
          st.acc += dt * 1000;
          let steps = 0;
          while (steps < 8) {
            const curDurMs = Math.max(10, getDurMs(st.frame));
            if (st.acc < curDurMs) break;
            st.acc -= curDurMs;
            st.frame = from + ((st.frame - from + 1) % (to - from + 1));
            steps++;
          }
          if (steps >= 8) st.acc = 0;
        }
        drawCard(st, now);
      }
    }
    if (!parallaxSection.hidden && PARALLAX_ITEMS.length > 0) {
      renderParallaxStage(dt);
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
});

// UI controls
document.getElementById("search").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  for (const st of cards) st.card.hidden = q !== "" && !st.card.dataset.name.includes(q);
});
for (const bg of ["dark", "light", "checker"]) {
  document.getElementById("bg-" + bg).addEventListener("click", () => {
    document.body.dataset.bg = bg;
    for (const b of ["dark", "light", "checker"]) {
      document.getElementById("bg-" + b).setAttribute("aria-pressed", b === bg ? "true" : "false");
    }
  });
}
const btnNormal = document.getElementById("btn-normal");
const btnLight = document.getElementById("btn-light");
btnNormal.addEventListener("click", () => {
  showNormal = !showNormal;
  if (showNormal) {
    lightMode = false;
    btnLight.setAttribute("aria-pressed", "false");
  }
  btnNormal.setAttribute("aria-pressed", showNormal ? "true" : "false");
  if (!tileSection.hidden) renderTileMap();
});
btnLight.addEventListener("click", () => {
  lightMode = !lightMode;
  if (lightMode) {
    showNormal = false;
    btnNormal.setAttribute("aria-pressed", "false");
  }
  btnLight.setAttribute("aria-pressed", lightMode ? "true" : "false");
});
document.getElementById("btn-play").addEventListener("click", (e) => {
  playing = !playing;
  e.target.textContent = playing ? "再生中" : "停止中";
  e.target.setAttribute("aria-pressed", playing ? "true" : "false");
});

const tabGallery = document.getElementById("tab-gallery");
const tabTiles = document.getElementById("tab-tiles");
const tabParallax = document.getElementById("tab-parallax");
const tileSection = document.getElementById("tile-section");
const parallaxSection = document.getElementById("parallax-section");

function setActiveTab(tab) {
  gallery.hidden = tab !== "gallery";
  tileSection.hidden = tab !== "tiles";
  parallaxSection.hidden = tab !== "parallax";
  tabGallery.setAttribute("aria-pressed", tab === "gallery" ? "true" : "false");
  tabTiles.setAttribute("aria-pressed", tab === "tiles" ? "true" : "false");
  tabParallax.setAttribute("aria-pressed", tab === "parallax" ? "true" : "false");
  if (tab === "tiles") renderTileMap();
  if (tab === "parallax") syncParallaxLayerChecks();
}
tabGallery.onclick = () => setActiveTab("gallery");
tabTiles.onclick = () => setActiveTab("tiles");
tabParallax.onclick = () => setActiveTab("parallax");

// インタラクティブタイル確認マップ（12x8）
const MAP_W = 12, MAP_H = 8, CELL = 48;
const grid = Array.from({ length: MAP_H }, (_, y) =>
  Array.from({ length: MAP_W }, (_, x) => (x >= 2 && x <= 9 && y >= 1 && y <= 6 && !(x === 5 && y === 3) ? 1 : 0))
);
const tileSelect = document.getElementById("tile-select");
TILE_ITEMS.forEach((it, idx) => {
  const opt = document.createElement("option");
  opt.value = String(idx);
  opt.textContent = it.name + (it.autotile ? " (" + it.autotile.layout + ")" : " (seamless)");
  tileSelect.appendChild(opt);
});
const tileCanvas = document.getElementById("tile-canvas");
const tileCtx = tileCanvas.getContext("2d");

function renderTileMap() {
  if (TILE_ITEMS.length === 0) return;
  const it = TILE_ITEMS[Number(tileSelect.value) || 0];
  const uri = showNormal && it.normalDataUri ? it.normalDataUri : it.sheetDataUri;
  loadImg(uri).then((img) => {
    if (!img) return;
    tileCtx.imageSmoothingEnabled = false;
    tileCtx.fillStyle = "#182032";
    tileCtx.fillRect(0, 0, MAP_W * CELL, MAP_H * CELL);
    const has = (x, y) => x >= 0 && y >= 0 && x < MAP_W && y < MAP_H && grid[y][x] === 1;
    const maskMap = new Map();
    if (it.autotile) it.autotile.masks.forEach((m, i) => maskMap.set(m, i));

    for (let y = 0; y < MAP_H; y++) {
      for (let x = 0; x < MAP_W; x++) {
        if (!grid[y][x]) continue;
        if (it.autotile) {
          const n = has(x, y - 1), e = has(x + 1, y), s = has(x, y + 1), w = has(x - 1, y);
          let m = (n ? 1 : 0) | (e ? 4 : 0) | (s ? 16 : 0) | (w ? 64 : 0);
          if (it.autotile.layout === "blob47") {
            if (n && e && has(x + 1, y - 1)) m |= 2;
            if (s && e && has(x + 1, y + 1)) m |= 8;
            if (s && w && has(x - 1, y + 1)) m |= 32;
            if (n && w && has(x - 1, y - 1)) m |= 128;
          } else {
            if (n && e) m |= 2;
            if (s && e) m |= 8;
            if (s && w) m |= 32;
            if (n && w) m |= 128;
          }
          const idx = maskMap.get(m) ?? 0;
          const col = idx % it.autotile.columns;
          const row = Math.floor(idx / it.autotile.columns);
          const ts = it.autotile.tileSize;
          tileCtx.drawImage(img, col * ts, row * ts, ts, ts, x * CELL, y * CELL, CELL, CELL);
        } else {
          tileCtx.drawImage(img, 0, 0, it.width, it.height, x * CELL, y * CELL, CELL, CELL);
        }
      }
    }
  });
}

let paintVal = null;
function paintEvent(e) {
  const rect = tileCanvas.getBoundingClientRect();
  const x = Math.floor(((e.clientX - rect.left) / rect.width) * MAP_W);
  const y = Math.floor(((e.clientY - rect.top) / rect.height) * MAP_H);
  if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H) {
    grid[y][x] = paintVal;
    renderTileMap();
  }
}
tileCanvas.addEventListener("contextmenu", (e) => e.preventDefault());
tileCanvas.addEventListener("pointerdown", (e) => { paintVal = e.button === 2 ? 0 : 1; paintEvent(e); });
tileCanvas.addEventListener("pointermove", (e) => { if (paintVal !== null) paintEvent(e); });
window.addEventListener("pointerup", () => { paintVal = null; });
tileSelect.addEventListener("change", renderTileMap);
document.getElementById("tile-fill").onclick = () => { for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) grid[y][x] = 1; renderTileMap(); };
document.getElementById("tile-clear").onclick = () => { for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) grid[y][x] = 0; renderTileMap(); };
document.getElementById("tile-island").onclick = () => {
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) grid[y][x] = (x >= 2 && x <= 9 && y >= 1 && y <= 6 && !(x === 5 && y === 3)) ? 1 : 0;
  renderTileMap();
};

// Phase 7: インタラクティブ パララックス背景実演ステージ
const parallaxSelect = document.getElementById("parallax-select");
const parallaxToggle = document.getElementById("parallax-toggle");
const parallaxSpeed = document.getElementById("parallax-speed");
const parallaxSpeedVal = document.getElementById("parallax-speed-val");
const parallaxLayersDiv = document.getElementById("parallax-layers");
const parallaxCanvas = document.getElementById("parallax-canvas");
const parallaxCtx = parallaxCanvas.getContext("2d");

let pScrollPlaying = true;
let pCameraX = 0;
let pFrameAcc = 0;
let pFrameIdx = 0;
let pDragX = null;
let pVisibleLayers = [];

PARALLAX_ITEMS.forEach((it, idx) => {
  const opt = document.createElement("option");
  opt.value = String(idx);
  opt.textContent = it.name + " (" + it.parallaxLayers.length + "層)";
  parallaxSelect.appendChild(opt);
});

function syncParallaxLayerChecks() {
  if (PARALLAX_ITEMS.length === 0) return;
  pFrameAcc = 0;
  pFrameIdx = 0;
  const it = PARALLAX_ITEMS[Number(parallaxSelect.value) || 0];
  pVisibleLayers = it.parallaxLayers.map(() => true);
  parallaxLayersDiv.innerHTML = "";
  it.parallaxLayers.forEach((l, idx) => {
    const lbl = document.createElement("label");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = true;
    cb.onchange = () => { pVisibleLayers[idx] = cb.checked; };
    lbl.appendChild(cb);
    lbl.appendChild(document.createTextNode(l.name + " (x" + l.speed + ")"));
    parallaxLayersDiv.appendChild(lbl);
  });
}
parallaxSelect.addEventListener("change", syncParallaxLayerChecks);
parallaxToggle.onclick = () => {
  pScrollPlaying = !pScrollPlaying;
  parallaxToggle.textContent = pScrollPlaying ? "スクロール中" : "停止中";
  parallaxToggle.setAttribute("aria-pressed", pScrollPlaying ? "true" : "false");
};
parallaxSpeed.addEventListener("input", () => {
  parallaxSpeedVal.textContent = Number(parallaxSpeed.value).toFixed(1) + "x";
});
parallaxCanvas.addEventListener("pointerdown", (e) => { pDragX = e.clientX; });
window.addEventListener("pointermove", (e) => {
  if (pDragX === null) return;
  const dx = e.clientX - pDragX;
  pDragX = e.clientX;
  pCameraX -= dx * 0.25;
});
window.addEventListener("pointerup", () => { pDragX = null; });

function renderParallaxStage(dt) {
  const it = PARALLAX_ITEMS[Number(parallaxSelect.value) || 0];
  if (!it || !it.parallaxLayers) return;
  const speedMul = Number(parallaxSpeed.value) || 1;
  if (pScrollPlaying && pDragX === null) {
    pCameraX += dt * 36 * speedMul;
  }
  if (playing && it.frames > 1) {
    pFrameAcc += dt * 1000;
    let steps = 0;
    while (steps < 8) {
      const curDurMs = Math.max(
        10,
        (it.frameDurations && it.frameDurations[pFrameIdx]) || (1000 / Math.max(1, it.fps)),
      );
      if (pFrameAcc < curDurMs) break;
      pFrameAcc -= curDurMs;
      pFrameIdx = (pFrameIdx + 1) % it.frames;
      steps++;
    }
    if (steps >= 8) pFrameAcc = 0;
  } else {
    pFrameIdx = 0;
    pFrameAcc = 0;
  }

  const scale = Math.max(2, Math.min(8, Math.floor(384 / Math.max(1, it.height))));
  const viewW = Math.max(it.width * scale * 2, 640);
  const viewH = it.height * scale;
  if (parallaxCanvas.width !== viewW) parallaxCanvas.width = viewW;
  if (parallaxCanvas.height !== viewH) parallaxCanvas.height = viewH;

  parallaxCtx.imageSmoothingEnabled = false;
  parallaxCtx.fillStyle = "#0e1220";
  parallaxCtx.fillRect(0, 0, viewW, viewH);

  const layerW = it.width * scale;
  const sx = pFrameIdx * it.width;
  it.parallaxLayers.forEach((layer, idx) => {
    if (pVisibleLayers[idx] === false) return;
    const img = loadedAssets.get(layer.dataUri);
    if (!img) return;
    const rawOff = Math.round(pCameraX * layer.speed) * scale;
    const offset = ((rawOff % layerW) + layerW) % layerW;
    for (let x = -offset; x < viewW; x += layerW) {
      parallaxCtx.drawImage(img, sx, 0, it.width, it.height, x, 0, layerW, viewH);
    }
  });
}
</script>
</body>
</html>
`;
}

export function cmdPreview(args: string[]): number {
  const inputs: string[] = [];
  let outFile = "out/preview.html";
  let title = "pxgraph ギャラリー＆タイル・2Dライト・パララックス確認";

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") outFile = args[++i] ?? outFile;
    else if (a === "--title") title = args[++i] ?? title;
    else if (!a.startsWith("-")) inputs.push(a);
  }

  if (inputs.length === 0) {
    process.stderr.write(
      "ERROR [E_CLI] preview: グラフファイルまたはフォルダを 1 つ以上指定してください。\n  修正方法: pxgraph preview samples/ --out out/gallery.html\n",
    );
    return 1;
  }

  const files = expandGraphPaths(inputs);
  const items: PreviewItem[] = [];

  for (const filePath of files) {
    const text = readFileSync(filePath, "utf8");
    const rawJson = parseJson(text).value;
    const loader = makeImageLoader(filePath);
    const styleLoader = makeStyleLoader(filePath);
    const graphLoader = makeGraphLoader(filePath);
    const absPath = resolve(filePath);
    const probe = compileGraphText(text, { loadImage: loader, loadStyle: styleLoader, loadGraph: graphLoader, basePath: absPath });
    if (!probe.graph) continue;
    const g = probe.graph;
    const meta = detectPixelMetadata(g, rawJson);

    let frames: PixelBuffer[] = [];
    let normalFrames: PixelBuffer[] | undefined;
    let clips: ExportClipSpec[] | undefined;

    if (g.clips.size > 0) {
      clips = [];
      const normAccum: PixelBuffer[] = [];
      let hasNorm = false;
      for (const [cName, cDef] of g.clips) {
        const c = compileGraphText(text, { loadImage: loader, loadStyle: styleLoader, loadGraph: graphLoader, basePath: absPath, clip: cName });
        if (!c.graph) continue;
        const r = renderGraph(c.graph);
        const from = frames.length;
        frames.push(...r.frames);
        if (r.normalFrames) {
          hasNorm = true;
          normAccum.push(...r.normalFrames);
        }
        clips.push({
          name: cName,
          from,
          to: frames.length - 1,
          fps: cDef.fps,
          loop: cDef.loop,
          ...(c.graph.canvas.frameDurations ? { frameDurations: c.graph.canvas.frameDurations } : {}),
        });
      }
      if (hasNorm && normAccum.length === frames.length) normalFrames = normAccum;
    } else {
      const r = renderGraph(g);
      frames = r.frames;
      normalFrames = r.normalFrames;
    }

    const baseRender = renderGraph(g);
    const sc = scoreRender(g, baseRender, probe.issues);
    const packed = packSheet(frames, 0, 0, 1);
    const sheetB64 = Buffer.from(encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba)).toString("base64");
    let normalUri: string | undefined;
    if (normalFrames && normalFrames.length === frames.length) {
      const pn = packSheet(normalFrames, 0, 0, 1);
      normalUri = `data:image/png;base64,${Buffer.from(encodePng(pn.buffer.width, pn.buffer.height, pn.buffer.rgba)).toString("base64")}`;
    }

    let parallaxLayers: PreviewParallaxLayer[] | undefined;
    if (baseRender.parallaxLayers && baseRender.parallaxLayers.length > 0) {
      parallaxLayers = baseRender.parallaxLayers.map((pl) => {
        const packedL = packSheet(pl.frames, 0, 0, 1);
        const b64 = Buffer.from(encodePng(packedL.buffer.width, packedL.buffer.height, packedL.buffer.rgba)).toString("base64");
        return { name: pl.name, speed: pl.speed, dataUri: `data:image/png;base64,${b64}` };
      });
    }

    items.push({
      name: stripExt(filePath),
      description: g.description ?? "",
      width: g.canvas.width,
      height: g.canvas.height,
      frames: frames.length,
      fps: g.canvas.fps,
      ...(g.canvas.frameDurations && !clips ? { frameDurations: g.canvas.frameDurations } : {}),
      loop: g.canvas.loop,
      tile: g.canvas.tile,
      colors: baseRender.diagnostics.totalColors,
      score: sc.total,
      grade: sc.grade,
      sheetDataUri: `data:image/png;base64,${sheetB64}`,
      ...(normalUri ? { normalDataUri: normalUri } : {}),
      ...(clips ? { clips } : {}),
      ...(meta.autotile
        ? {
            autotile: {
              ...meta.autotile,
              masks: meta.autotile.layout === "blob47" ? AUTOTILE_47_MASKS : AUTOTILE_16_MASKS,
            },
          }
        : {}),
      ...(parallaxLayers ? { parallaxLayers } : {}),
    });
  }

  const resolvedOut = resolve(outFile);
  mkdirSync(dirname(resolvedOut), { recursive: true });
  writeFileSync(resolvedOut, buildPreviewHtml(title, items), "utf8");
  process.stdout.write(`自己完結プレビュー HTML を生成しました: ${resolvedOut} (${items.length} 素材)\n`);
  return 0;
}
