// Phase 16: `pxgraph playground <files...|dir> --out <file.html>`
// 外部通信ゼロ・バックエンド不要の単一 HTML 静的プレイグラウンドを生成する。
// ブラウザ内蔵 CPU レンダラ（playground-core.js）をインライン同梱し、
// params スライダ/カラー編集・時代ルック切替・JSON 直接編集・職人批評 v3・PNG 保存が完全オフラインで動く。

import { compileGraphText, type JsonObject } from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isAssetGraphFile } from "./loaders";

export interface PlaygroundAssetPayload {
  name: string;
  fileName: string;
  text: string;
  styles: Record<string, string>;
  extendsGraphs: Record<string, string>;
}

function findPlaygroundCoreBundle(): string | null {
  for (const rel of ["./playground-core.js", "../dist/playground-core.js", "../../dist/playground-core.js"]) {
    const p = fileURLToPath(new URL(rel, import.meta.url));
    if (existsSync(p)) return p;
  }
  const cwdPath = resolve("packages/cli/dist/playground-core.js");
  return existsSync(cwdPath) ? cwdPath : null;
}

function collectInputFiles(inputs: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const inp of inputs) {
    const abs = resolve(inp);
    if (!existsSync(abs)) continue;
    const st = statSync(abs);
    if (st.isDirectory()) {
      for (const f of readdirSync(abs).filter((n) => isAssetGraphFile(n)).sort()) {
        const full = join(abs, f);
        if (!seen.has(full)) {
          seen.add(full);
          out.push(full);
        }
      }
    } else if (st.isFile() && isAssetGraphFile(basename(abs))) {
      if (!seen.has(abs)) {
        seen.add(abs);
        out.push(abs);
      }
    }
  }
  return out;
}

function loadAssetWithDeps(filePath: string): PlaygroundAssetPayload {
  const abs = resolve(filePath);
  const baseDir = dirname(abs);
  const text = readFileSync(abs, "utf8");
  const styles: Record<string, string> = {};
  const extendsGraphs: Record<string, string> = {};

  // style と extends の参照ファイルを再帰収集してオフライン動作を保証する
  compileGraphText(text, {
    basePath: abs,
    loadStyle: (relPath) => {
      const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
      if (!existsSync(full)) return { error: `missing ${relPath}` };
      const st = readFileSync(full, "utf8");
      styles[relPath] = st;
      return st;
    },
    loadGraph: (relPath, fromPath) => {
      const dir = fromPath ? dirname(resolve(fromPath)) : baseDir;
      const full = isAbsolute(relPath) ? relPath : resolve(dir, relPath);
      if (!existsSync(full)) return { error: `missing ${relPath}` };
      const gt = readFileSync(full, "utf8");
      extendsGraphs[relPath] = gt;
      return { text: gt, resolvedPath: full };
    },
  });

  const fileName = basename(abs);
  const name = fileName.endsWith(".px.json") ? fileName.slice(0, -".px.json".length) : fileName.replace(/\.json$/i, "");
  return { name, fileName, text, styles, extendsGraphs };
}

function escapeScriptClose(src: string): string {
  return src.replace(/<\/script/gi, "<\\/script");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function buildPlaygroundHtml(
  assets: readonly PlaygroundAssetPayload[],
  coreBundleCode: string,
  title = "pxgraph Interactive Playground",
): string {
  const payloadJson = escapeScriptClose(JSON.stringify(assets));
  const safeCore = escapeScriptClose(coreBundleCode);
  const safeTitle = escapeHtml(title);

  // 未使用型警告回避用のコメント参照
  const _doc: JsonObject | null = null;
  void _doc;

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${safeTitle}</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f121b; color: #e7ecf7; height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
  header { height: 46px; padding: 0 14px; display: flex; align-items: center; gap: 10px; background: #151927; border-bottom: 1px solid #262f47; flex-shrink: 0; }
  header strong { font-size: 14px; letter-spacing: 0.02em; }
  .badge { font-family: ui-monospace, monospace; font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid #2d7a5e; background: #142f26; color: #78e5b6; }
  .badge.warn { border-color: #886522; background: #332711; color: #f6c963; }
  .badge.err { border-color: #8f3240; background: #35151a; color: #ff8c9b; }
  .layout { flex: 1; display: grid; grid-template-columns: 204px 1fr 308px; min-height: 0; }
  .rail { background: #131724; border-right: 1px solid #242c42; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 6px; }
  .rail-item { width: 100%; text-align: left; background: #191e2f; border: 1px solid #29324a; color: #dce4f5; padding: 7px 9px; border-radius: 6px; cursor: pointer; font-size: 12px; font-family: ui-monospace, monospace; display: flex; justify-content: space-between; align-items: center; }
  .rail-item.active { border-color: #5fcde4; background: #1c2c3d; color: #ffffff; }
  .center { display: flex; flex-direction: column; min-width: 0; background: #0d1018; }
  .toolbar { padding: 8px 12px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; border-bottom: 1px solid #21283c; background: #141825; font-size: 12px; }
  .btn { background: #1e2538; color: #e4ebf8; border: 1px solid #323d5b; border-radius: 5px; padding: 4px 9px; font-size: 12px; cursor: pointer; }
  .btn.active { background: #214a5c; border-color: #5fcde4; color: #ffffff; }
  .btn.primary { background: #26604d; border-color: #46b68d; color: #eafff6; }
  select { background: #1c2234; color: #e4ebf8; border: 1px solid #323d5b; border-radius: 5px; padding: 4px 7px; font-size: 12px; }
  .stage-wrap { flex: 1; position: relative; display: flex; align-items: center; justify-content: center; overflow: hidden; padding: 16px; }
  .stage-wrap.dark { background-image: linear-gradient(45deg,#181c29 25%,transparent 25%),linear-gradient(-45deg,#181c29 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#181c29 75%),linear-gradient(-45deg,transparent 75%,#181c29 75%); background-size: 16px 16px; background-position: 0 0,0 8px,8px -8px,-8px 0; background-color: #202638; }
  .stage-wrap.light { background-image: linear-gradient(45deg,#d8dde8 25%,transparent 25%),linear-gradient(-45deg,#d8dde8 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#d8dde8 75%),linear-gradient(-45deg,transparent 75%,#d8dde8 75%); background-size: 16px 16px; background-position: 0 0,0 8px,8px -8px,-8px 0; background-color: #eceff5; }
  canvas.pixel { image-rendering: pixelated; border: 1px solid #3c4868; }
  .actual-card { position: absolute; right: 14px; bottom: 14px; background: rgba(16,19,29,0.92); border: 1px solid #303b57; border-radius: 6px; padding: 6px 8px; display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: 11px; font-family: ui-monospace, monospace; color: #9db0d4; }
  .side { background: #131724; border-left: 1px solid #242c42; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 12px; }
  .sec-title { font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #8c9ab8; margin: 0 0 6px; }
  .field { margin-bottom: 9px; }
  .field-head { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 3px; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  input[type="range"] { width: 100%; accent-color: #5fcde4; }
  .color-row { display: flex; gap: 8px; align-items: center; }
  .color-row input[type="color"] { width: 32px; height: 26px; border: 1px solid #3c4868; background: transparent; padding: 0; border-radius: 4px; cursor: pointer; }
  .color-row input[type="text"] { flex: 1; background: #191f30; border: 1px solid #2e3854; color: #e4ebf8; padding: 4px 6px; border-radius: 4px; font-family: ui-monospace, monospace; font-size: 12px; }
  textarea.json-ed { width: 100%; height: 180px; background: #0d1018; color: #c7e7ff; border: 1px solid #2d3854; border-radius: 6px; padding: 8px; font-family: ui-monospace, monospace; font-size: 11px; resize: vertical; }
  .crit-box { background: #171c2b; border: 1px solid #28324c; border-radius: 6px; padding: 8px; font-size: 11px; font-family: ui-monospace, monospace; color: #b7c5e3; line-height: 1.55; }
  .footer-bar { padding: 6px 12px; border-top: 1px solid #21283c; background: #141825; font-size: 11px; font-family: ui-monospace, monospace; color: #8e9ebd; display: flex; justify-content: space-between; align-items: center; }
</style>
</head>
<body>
<header>
  <strong>${safeTitle}</strong>
  <span style="font-size:11px;color:#8e9ebd">OFFLINE CPU RENDERER • ZERO NETWORK</span>
  <span id="scoreBadge" class="badge">--</span>
  <span id="craftBadge" class="badge">--</span>
  <div style="margin-left:auto;display:flex;gap:8px;align-items:center">
    <button id="btnDownload" class="btn primary" type="button">PNG 保存</button>
  </div>
</header>

<div class="layout">
  <aside class="rail" id="assetList"></aside>
  <section class="center">
    <div class="toolbar">
      <button id="btnPlay" class="btn active" type="button">再生</button>
      <span id="frameLabel" class="mono" style="color:#9db0d4">1/1</span>
      <select id="selLook" aria-label="Era Look">
        <option value="none">原画 (Original)</option>
        <option value="fc">FC / NES</option>
        <option value="gb">Game Boy</option>
        <option value="snes">SNES 16bit</option>
        <option value="hd2d">HD-2D</option>
        <option value="pico8">PICO-8</option>
        <option value="sweetie16">Sweetie16</option>
      </select>
      <button id="btnBg" class="btn" type="button">背景: 暗</button>
      <button id="btnSil" class="btn" type="button">シルエット</button>
      <button id="btnVal" class="btn" type="button">明度</button>
      <button id="btnTile" class="btn" type="button">3x3 タイル</button>
      <button id="btnReset" class="btn" type="button" style="margin-left:auto">元に戻す</button>
    </div>
    <div id="stageWrap" class="stage-wrap dark">
      <canvas id="mainCanvas" class="pixel"></canvas>
      <div class="actual-card">
        <canvas id="actualCanvas" class="pixel"></canvas>
        <span id="actualLabel">1x</span>
      </div>
    </div>
    <div class="footer-bar">
      <span id="diagText">準備中...</span>
      <span id="errText" style="color:#ff8c9b"></span>
    </div>
  </section>

  <aside class="side">
    <div>
      <h4 class="sec-title">パラメータ編集 (params)</h4>
      <div id="paramsBox"></div>
    </div>
    <div>
      <h4 class="sec-title">AI 職人批評 v3</h4>
      <div id="critBox" class="crit-box">計算中...</div>
    </div>
    <div>
      <h4 class="sec-title">ライブ JSON ソース</h4>
      <textarea id="jsonEditor" class="json-ed" spellcheck="false"></textarea>
    </div>
  </aside>
</div>

<script>${safeCore}</script>
<script>
(() => {
  const CORE = window.PxPlaygroundCore;
  const ASSETS = ${payloadJson};
  let activeIdx = 0;
  let currentText = ASSETS[0] ? ASSETS[0].text : "{}";
  let currentLook = "none";
  let bgMode = "dark";
  let showSil = false;
  let showVal = false;
  let showTile = false;
  let playing = true;
  let frame = 0;
  let compiled = null;
  let rendered = null;
  let lastTick = 0;

  const assetListEl = document.getElementById("assetList");
  const mainCanvas = document.getElementById("mainCanvas");
  const actualCanvas = document.getElementById("actualCanvas");
  const actualLabel = document.getElementById("actualLabel");
  const stageWrap = document.getElementById("stageWrap");
  const paramsBox = document.getElementById("paramsBox");
  const critBox = document.getElementById("critBox");
  const jsonEditor = document.getElementById("jsonEditor");
  const scoreBadge = document.getElementById("scoreBadge");
  const craftBadge = document.getElementById("craftBadge");
  const frameLabel = document.getElementById("frameLabel");
  const diagText = document.getElementById("diagText");
  const errText = document.getElementById("errText");

  function renderSidebar() {
    assetListEl.innerHTML = "";
    ASSETS.forEach((a, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rail-item" + (idx === activeIdx ? " active" : "");
      btn.dataset.asset = a.name;
      btn.textContent = a.name;
      btn.onclick = () => selectAsset(idx);
      assetListEl.appendChild(btn);
    });
  }

  function compileAndRender(rebuildParams) {
    const asset = ASSETS[activeIdx];
    if (!asset) return;
    const t0 = performance.now();
    const res = CORE.compileGraphText(currentText, {
      lookOverride: currentLook,
      loadStyle: (p) => asset.styles[p] ? asset.styles[p] : { error: "style not embedded: " + p },
      loadGraph: (p) => asset.extendsGraphs[p] ? { text: asset.extendsGraphs[p], resolvedPath: p } : { error: "parent not embedded: " + p },
    });
    if (!res.graph) {
      const firstErr = res.issues.find(i => i.severity === "error");
      errText.textContent = firstErr ? (firstErr.code + ": " + firstErr.message) : "コンパイルエラー";
      scoreBadge.textContent = "ERROR";
      scoreBadge.className = "badge err";
      return;
    }
    errText.textContent = "";
    compiled = res.graph;
    rendered = CORE.renderGraph(compiled);
    const dt = Math.round(performance.now() - t0);
    if (frame >= rendered.frames.length) frame = 0;

    const sc = CORE.scoreRender(compiled, rendered, res.issues);
    const cr = CORE.critiqueRender(compiled, rendered, res.issues);
    scoreBadge.textContent = "SCORE " + sc.total + " (" + sc.grade + ")";
    scoreBadge.className = "badge" + (sc.total >= 92 ? "" : sc.total >= 75 ? " warn" : " err");
    craftBadge.textContent = "CRAFT " + cr.craftScore + " (" + cr.grade + ")";
    craftBadge.className = "badge" + (cr.craftScore >= 92 ? "" : cr.craftScore >= 75 ? " warn" : " err");
    diagText.textContent =
      compiled.canvas.width + "x" + compiled.canvas.height + " • " +
      rendered.frames.length + "F • " +
      rendered.diagnostics.totalColors + "色 • " + dt + "ms";

    critBox.innerHTML =
      "時間軸安定: " + cr.temporal.score + "/100 (crawl " + cr.temporal.crawlCount + ")<br>" +
      "体積・弧: " + cr.volume.score + "/100 (変動 " + cr.volume.maxDeltaPercent + "%)<br>" +
      "1x視認性: " + cr.legibility.score + "/100 / OKLCH: " + cr.paletteHarmony.score + "/100<br>" +
      (cr.findings.length === 0 ? "指摘なし（職人品質）" : cr.findings.slice(0, 2).map(f => "• " + f.message).join("<br>"));

    if (rebuildParams) renderParams();
    drawFrame();
    window.__PX_PLAYGROUND_STATE__ = {
      asset: asset.name,
      score: sc.total,
      craftScore: cr.craftScore,
      width: compiled.canvas.width,
      height: compiled.canvas.height,
      frames: rendered.frames.length,
      look: currentLook,
    };
  }

  function renderParams() {
    paramsBox.innerHTML = "";
    if (!compiled || compiled.params.size === 0) {
      paramsBox.innerHTML = '<div style="font-size:12px;color:#8c9ab8">params なし</div>';
      return;
    }
    for (const [k, def] of compiled.params.entries()) {
      const field = document.createElement("div");
      field.className = "field";
      const label = def.label || k;
      if (def.type === "color") {
        const hex = CORE.formatHexColor(def.value).slice(0, 7);
        field.innerHTML = '<div class="field-head"><span>' + label + '</span><span class="mono" style="color:#8c9ab8">$' + k + '</span></div>';
        const row = document.createElement("div");
        row.className = "color-row";
        const cp = document.createElement("input");
        cp.type = "color";
        cp.value = hex;
        cp.dataset.param = k;
        const tx = document.createElement("input");
        tx.type = "text";
        tx.value = hex;
        const applyCol = (val) => {
          currentText = CORE.setGraphParamValue(currentText, k, val);
          jsonEditor.value = currentText;
          tx.value = val;
          cp.value = val.slice(0, 7);
          compileAndRender(false);
        };
        cp.oninput = () => applyCol(cp.value);
        tx.onchange = () => { if (/^#[0-9a-fA-F]{6}$/.test(tx.value.trim())) applyCol(tx.value.trim()); };
        row.appendChild(cp);
        row.appendChild(tx);
        field.appendChild(row);
      } else if (def.type === "int" || def.type === "number") {
        const val = Number(def.value);
        const min = def.min ?? 0;
        const max = def.max ?? Math.max(16, val * 2 || 10);
        const step = def.type === "int" ? 1 : 0.05;
        const valSpan = document.createElement("span");
        valSpan.className = "mono";
        valSpan.textContent = String(val);
        const head = document.createElement("div");
        head.className = "field-head";
        head.innerHTML = '<span>' + label + '</span>';
        head.appendChild(valSpan);
        const rng = document.createElement("input");
        rng.type = "range";
        rng.min = String(min);
        rng.max = String(max);
        rng.step = String(step);
        rng.value = String(val);
        rng.dataset.param = k;
        rng.oninput = () => {
          const next = def.type === "int" ? Math.round(Number(rng.value)) : Number(rng.value);
          valSpan.textContent = String(next);
          currentText = CORE.setGraphParamValue(currentText, k, next);
          jsonEditor.value = currentText;
          compileAndRender(false);
        };
        field.appendChild(head);
        field.appendChild(rng);
      } else if (def.type === "bool") {
        const lbl = document.createElement("label");
        lbl.style.cssText = "display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = def.value === true;
        cb.onchange = () => {
          currentText = CORE.setGraphParamValue(currentText, k, cb.checked);
          jsonEditor.value = currentText;
          compileAndRender(false);
        };
        lbl.appendChild(cb);
        lbl.appendChild(document.createTextNode(label + " ($" + k + ")"));
        field.appendChild(lbl);
      }
      paramsBox.appendChild(field);
    }
  }

  function blitToCanvas(canvas, buf, zoom, tileMode) {
    const reps = tileMode ? 3 : 1;
    const w = buf.width * reps;
    const h = buf.height * reps;
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = (w * zoom) + "px";
    canvas.style.height = (h * zoom) + "px";
    const ctx = canvas.getContext("2d");
    const imgData = ctx.createImageData(w, h);
    for (let ty = 0; ty < reps; ty++) {
      for (let tx = 0; tx < reps; tx++) {
        for (let y = 0; y < buf.height; y++) {
          for (let x = 0; x < buf.width; x++) {
            const sp = (y * buf.width + x) * 4;
            const dp = ((ty * buf.height + y) * w + (tx * buf.width + x)) * 4;
            const a = buf.rgba[sp + 3];
            if (a === 0) continue;
            if (showSil) {
              const c = bgMode === "dark" ? 242 : 26;
              imgData.data[dp] = c; imgData.data[dp + 1] = c; imgData.data[dp + 2] = c; imgData.data[dp + 3] = a;
            } else if (showVal) {
              const lum = Math.round(0.299 * buf.rgba[sp] + 0.587 * buf.rgba[sp + 1] + 0.114 * buf.rgba[sp + 2]);
              imgData.data[dp] = lum; imgData.data[dp + 1] = lum; imgData.data[dp + 2] = lum; imgData.data[dp + 3] = a;
            } else {
              imgData.data[dp] = buf.rgba[sp];
              imgData.data[dp + 1] = buf.rgba[sp + 1];
              imgData.data[dp + 2] = buf.rgba[sp + 2];
              imgData.data[dp + 3] = a;
            }
          }
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  function drawFrame() {
    if (!rendered || !compiled) return;
    const buf = rendered.frames[frame % rendered.frames.length];
    const reps = showTile ? 3 : 1;
    const maxDim = Math.max(buf.width * reps, buf.height * reps);
    const zoom = Math.max(1, Math.min(12, Math.floor(320 / maxDim)));
    blitToCanvas(mainCanvas, buf, zoom, showTile);
    blitToCanvas(actualCanvas, buf, 1, false);
    actualLabel.textContent = "1x (" + buf.width + "x" + buf.height + ")";
    frameLabel.textContent = (frame + 1) + "/" + rendered.frames.length;
  }

  function selectAsset(idx) {
    activeIdx = idx;
    currentText = ASSETS[idx].text;
    jsonEditor.value = currentText;
    frame = 0;
    renderSidebar();
    compileAndRender(true);
  }

  document.getElementById("btnPlay").onclick = (e) => {
    playing = !playing;
    e.target.classList.toggle("active", playing);
    e.target.textContent = playing ? "再生" : "停止";
  };
  document.getElementById("selLook").onchange = (e) => {
    currentLook = e.target.value;
    compileAndRender(false);
  };
  document.getElementById("btnBg").onclick = (e) => {
    bgMode = bgMode === "dark" ? "light" : "dark";
    stageWrap.className = "stage-wrap " + bgMode;
    e.target.textContent = "背景: " + (bgMode === "dark" ? "暗" : "明");
    drawFrame();
  };
  document.getElementById("btnSil").onclick = (e) => {
    showSil = !showSil;
    if (showSil) { showVal = false; document.getElementById("btnVal").classList.remove("active"); }
    e.target.classList.toggle("active", showSil);
    drawFrame();
  };
  document.getElementById("btnVal").onclick = (e) => {
    showVal = !showVal;
    if (showVal) { showSil = false; document.getElementById("btnSil").classList.remove("active"); }
    e.target.classList.toggle("active", showVal);
    drawFrame();
  };
  document.getElementById("btnTile").onclick = (e) => {
    showTile = !showTile;
    e.target.classList.toggle("active", showTile);
    drawFrame();
  };
  document.getElementById("btnReset").onclick = () => selectAsset(activeIdx);
  jsonEditor.oninput = () => {
    currentText = jsonEditor.value;
    compileAndRender(true);
  };
  document.getElementById("btnDownload").onclick = () => {
    if (!rendered || !compiled) return;
    const packed = CORE.packSheet(rendered.frames, 0, 0, 1);
    const c = document.createElement("canvas");
    c.width = packed.buffer.width;
    c.height = packed.buffer.height;
    const ctx = c.getContext("2d");
    const id = ctx.createImageData(c.width, c.height);
    id.data.set(packed.buffer.rgba);
    ctx.putImageData(id, 0, 0);
    const a = document.createElement("a");
    a.download = ASSETS[activeIdx].name + ".sheet.png";
    a.href = c.toDataURL("image/png");
    a.click();
  };

  function tick(ts) {
    if (playing && rendered && compiled && rendered.frames.length > 1) {
      const interval = 1000 / Math.max(1, compiled.canvas.fps || 8);
      if (ts - lastTick >= interval) {
        lastTick = ts;
        frame = (frame + 1) % rendered.frames.length;
        drawFrame();
      }
    }
    requestAnimationFrame(tick);
  }

  if (ASSETS.length > 0) selectAsset(0);
  requestAnimationFrame(tick);
})();
</script>
</body>
</html>
`;
}

export function cmdPlayground(args: string[]): number {
  const inputs: string[] = [];
  let outFile = "out/pxgraph-playground.html";
  let title = "pxgraph Interactive Playground";

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") outFile = args[++i] ?? outFile;
    else if (a === "--title") title = args[++i] ?? title;
    else if (a.startsWith("-")) {
      process.stderr.write(
        `ERROR [E_CLI] playground: 不明なオプション "${a}" です。\n  修正方法: pxgraph playground examples/hero-base.px.json examples/voxel-tank.px.json --out out/playground.html\n`,
      );
      return 1;
    } else {
      inputs.push(a);
    }
  }

  if (inputs.length === 0) {
    process.stderr.write(
      "ERROR [E_CLI] playground: 1 つ以上の *.px.json ファイルまたはディレクトリを指定してください。\n  修正方法: pxgraph playground examples/sword.px.json examples/voxel-tank.px.json --out out/playground.html\n",
    );
    return 1;
  }

  const files = collectInputFiles(inputs);
  if (files.length === 0) {
    process.stderr.write(
      "ERROR [E_IO] playground: 対象の *.px.json ファイルが見つかりませんでした。\n  修正方法: 実在する *.px.json パスまたはフォルダを指定する。\n",
    );
    return 1;
  }

  const coreBundlePath = findPlaygroundCoreBundle();
  if (!coreBundlePath) {
    process.stderr.write(
      "ERROR [E_BUILD] playground-core.js バンドルが見つかりません。\n  修正方法: pnpm build を実行してから再試行する。\n",
    );
    return 1;
  }

  const coreCode = readFileSync(coreBundlePath, "utf8");
  const payloads = files.map((f) => loadAssetWithDeps(f));
  const html = buildPlaygroundHtml(payloads, coreCode, title);

  const absOut = resolve(outFile);
  mkdirSync(dirname(absOut), { recursive: true });
  writeFileSync(absOut, html, "utf8");
  process.stdout.write(`静的インタラクティブプレイグラウンドを生成しました: ${absOut}\n`);
  process.stdout.write(`  同梱アセット: ${payloads.length} 件 (${payloads.map((p) => p.name).join(", ")})\n`);
  process.stdout.write(`  サイズ: ${Math.round(Buffer.byteLength(html, "utf8") / 1024)} KB（外部通信ゼロ・オフライン動作）\n`);
  return 0;
}
