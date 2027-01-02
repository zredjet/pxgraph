// Phase 29: `pxgraph ingest <png|dir...>`（別名 `pixelize`）
// Nano Banana 3 等の高解像度 AI 生成画像・スプライトシート・分解レイヤー群を、
// 自動グリッド検出（ミクセル除去）・スマート背景浄化・足元アンカー安定化・OKLCH パレットロック・
// HD-2D 法線/自発光自動生成（pixel.autoNormal）付きの決定的 `*.px.json` へコンパイルする。

import {
  DITHER_MODES,
  PALETTE_PRESETS,
  PIXELIZE_BG_MODES,
  PIXELIZE_FIT_MODES,
  PIXELIZE_SAMPLE_MODES,
  PIXELIZE_STABILIZE_MODES,
  PixelBuffer,
  buildIngestedGraph,
  buildIngestedLayersGraph,
  compileGraphText,
  extractCharaGraphPalette,
  parseHexColor,
  parseJson,
  pixelizeImage,
  renderGraph,
  scoreRender,
  type DecodedImage,
  type DitherMode,
  type ExtractedCharaPalette,
  type IngestedLayerInput,
  type JsonObject,
  type PixelizeBgMode,
  type PixelizeFitMode,
  type PixelizeResult,
  type PixelizeSampleMode,
  type PixelizeStabilizeMode,
  type Rgba,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { SheetCanvas, THEMES } from "./contact";
import { decodePng, encodePng } from "./png";

const EMERALD: Rgba = [72, 214, 148, 255];
const CYAN: Rgba = [72, 232, 255, 255];
const AMBER: Rgba = [245, 190, 72, 255];

function stripPngExt(filePath: string): string {
  const b = basename(filePath);
  if (b.endsWith(".sheet.png")) return b.slice(0, -".sheet.png".length);
  if (b.endsWith(".png")) return b.slice(0, -".png".length);
  return b;
}

/** 共有スタイルファイル（pxgraph.style.json）から厳密 HEX パレットを抽出する。 */
export function extractStylePaletteHexes(stylePath: string): string[] {
  const abs = resolve(stylePath);
  if (!existsSync(abs)) {
    throw new Error(`スタイルファイル "${stylePath}" が見つかりません。`);
  }
  const parsed = parseJson(readFileSync(abs, "utf8"));
  if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    throw new Error(`スタイルファイル "${stylePath}" を JSON オブジェクトとして読めません。`);
  }
  const root = parsed.value as JsonObject;
  const pal = root.palette;
  const hexes = new Set<string>();
  const addColor = (s: string) => {
    const c = parseHexColor(s);
    if (c && c[3] > 0) {
      const hex = `#${c[0].toString(16).padStart(2, "0")}${c[1].toString(16).padStart(2, "0")}${c[2].toString(16).padStart(2, "0")}`;
      hexes.add(hex);
    }
  };
  if (pal && typeof pal === "object" && !Array.isArray(pal)) {
    for (const v of Object.values(pal)) {
      if (typeof v === "string") addColor(v);
      else if (Array.isArray(v)) {
        for (const item of v) {
          if (typeof item === "string") addColor(item);
        }
      }
    }
  }
  return [...hexes];
}

/** 姉妹ツール `charagraph`（*.chara.json）から OKLCH AnimeRamp 統一パレットを抽出する。 */
export function extractCharaPaletteFromFile(charaPath: string): ExtractedCharaPalette {
  const abs = resolve(charaPath);
  if (!existsSync(abs)) {
    throw new Error(`charagraph ファイル "${charaPath}" が見つかりません。`);
  }
  return extractCharaGraphPalette(readFileSync(abs, "utf8"));
}

function fitRawToBuffer(img: DecodedImage, maxW: number, maxH: number): PixelBuffer {
  const scale = Math.min(maxW / Math.max(1, img.width), maxH / Math.max(1, img.height));
  const dw = Math.max(1, Math.round(img.width * scale));
  const dh = Math.max(1, Math.round(img.height * scale));
  const buf = new PixelBuffer(dw, dh);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(img.height - 1, Math.floor((y / dh) * img.height));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(img.width - 1, Math.floor((x / dw) * img.width));
      const sp = (sy * img.width + sx) * 4;
      buf.setPixel(x, y, [img.rgba[sp]!, img.rgba[sp + 1]!, img.rgba[sp + 2]!, img.rgba[sp + 3]!], 0, 128, 1, false);
    }
  }
  return buf;
}

/**
 * 1. RAW AI INPUT / 2. SNAPPED & STABILIZED / 3. HD-2D NORMAL の 3 面比較シートを生成する。
 */
export function buildIngestComparisonSheet(
  rawSource: DecodedImage,
  ingested: PixelizeResult,
  graphText: string,
  title: string,
  sourceBasePath?: string,
): { width: number; height: number; rgba: Uint8Array; score: number; grade: string } {
  const theme = THEMES.dark;
  const tw = ingested.stats.targetWidth;
  const th = ingested.stats.targetHeight;

  const compiled = compileGraphText(graphText, {
    ...(sourceBasePath
      ? {
          loadImage: (relPath: string) => {
            const full = resolve(dirname(sourceBasePath), relPath);
            if (!existsSync(full)) return { error: `missing ${relPath}` };
            return decodePng(readFileSync(full));
          },
        }
      : {}),
  });
  const rendered = compiled.graph ? renderGraph(compiled.graph) : null;
  const scoreRes = compiled.graph && rendered ? scoreRender(compiled.graph, rendered, compiled.issues) : null;
  const finalBuf = rendered?.frames[0] ?? ingested.frames[0]!;
  const normalBuf = rendered?.normalFrames?.[0] ?? finalBuf;

  const zoom = Math.max(2, Math.min(6, Math.floor(144 / Math.max(tw, th))));
  const cellW = Math.max(112, tw * zoom);
  const cellH = Math.max(92, th * zoom);
  const pad = 14;
  const gap = 14;
  const headerH = 36;
  const labelH = 14;
  const stripH = ingested.frames.length > 1 ? Math.max(44, th * Math.max(1, Math.min(3, Math.floor(40 / th))) + 18) : 0;
  const swatchRowH = 26;

  const totalW = Math.max(pad * 2 + cellW * 3 + gap * 2, 480);
  const totalH = pad * 2 + headerH + labelH + cellH + gap + (stripH > 0 ? stripH + gap : 0) + swatchRowH;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  const st = ingested.stats;

  // Header
  sc.drawText(pad, pad, `${title.toUpperCase()}  INGEST`, theme.text, 2);
  const scoreVal = scoreRes?.total ?? 100;
  const gradeStr = scoreRes?.grade ?? "S";
  const badgeCol = scoreVal >= 90 ? EMERALD : scoreVal >= 75 ? CYAN : AMBER;
  const badge = `SCORE:${scoreVal}(${gradeStr})  SEMI:0`;
  const badgeW = badge.length * 4 + 10;
  sc.fillRect(totalW - pad - badgeW, pad, badgeW, 12, theme.panelBg);
  sc.strokeRect(totalW - pad - badgeW, pad, badgeW, 12, badgeCol);
  sc.drawText(totalW - pad - badgeW + 5, pad + 3, badge, badgeCol, 1);

  sc.drawText(
    pad,
    pad + 19,
    `RAW:${st.sourceWidth}X${st.sourceHeight}(${st.sourceColors}C) -> ${st.targetWidth}X${st.targetHeight} ${st.frameCount}F(${st.outputColors}C)  GRID:${st.detectedPitchX}X${st.detectedPitchY}  BG:${st.bgDetected.toUpperCase()}`,
    theme.subText,
    1,
  );

  // Panel 1: Raw AI input
  const rowY = pad + headerH;
  const boxY = rowY + labelH;
  const rawPreview = fitRawToBuffer(rawSource, cellW - 4, cellH - 4);
  const p1x = pad;
  sc.drawText(p1x, rowY + 2, "1. RAW AI INPUT", theme.subText, 1);
  sc.fillChecker(p1x, boxY, cellW, cellH, 8, theme.checkerA, theme.checkerB);
  sc.blitScaled(rawPreview, p1x + Math.floor((cellW - rawPreview.width) / 2), boxY + Math.floor((cellH - rawPreview.height) / 2), 1);
  sc.strokeRect(p1x, boxY, cellW, cellH, theme.border);

  // Panel 2: Snapped & Finished pixel art
  const p2x = pad + cellW + gap;
  sc.drawText(p2x, rowY + 2, "2. SNAPPED PIXEL ART", EMERALD, 1);
  sc.fillChecker(p2x, boxY, cellW, cellH, Math.max(4, zoom * 2), theme.checkerA, theme.checkerB);
  sc.blitScaled(finalBuf, p2x + Math.floor((cellW - tw * zoom) / 2), boxY + Math.floor((cellH - th * zoom) / 2), zoom);
  sc.strokeRect(p2x, boxY, cellW, cellH, EMERALD);

  // Panel 3: HD-2D Auto Normal Map
  const p3x = pad + (cellW + gap) * 2;
  sc.drawText(p3x, rowY + 2, "3. HD-2D AUTO NORMAL", CYAN, 1);
  sc.fillChecker(p3x, boxY, cellW, cellH, Math.max(4, zoom * 2), theme.checkerA, theme.checkerB);
  sc.blitScaled(normalBuf, p3x + Math.floor((cellW - tw * zoom) / 2), boxY + Math.floor((cellH - th * zoom) / 2), zoom);
  sc.strokeRect(p3x, boxY, cellW, cellH, CYAN);

  // Optional Multi-frame stabilized strip
  let curY = boxY + cellH + gap;
  if (stripH > 0) {
    sc.fillRect(pad, curY, totalW - pad * 2, stripH, theme.panelBg);
    sc.strokeRect(pad, curY, totalW - pad * 2, stripH, theme.border);
    sc.drawText(pad + 6, curY + 4, `FRAMES (${ingested.frames.length}F STABILIZED):`, theme.subText, 1);
    const sz = Math.max(1, Math.min(3, Math.floor((stripH - 18) / Math.max(1, th))));
    let fx = pad + 8;
    const fy = curY + 14;
    for (let i = 0; i < ingested.frames.length; i++) {
      if (fx + tw * sz > totalW - pad - 6) break;
      sc.fillChecker(fx, fy, tw * sz, th * sz, Math.max(4, sz * 2), theme.checkerA, theme.checkerB);
      sc.blitScaled(rendered?.frames[i] ?? ingested.frames[i]!, fx, fy, sz);
      sc.strokeRect(fx, fy, tw * sz, th * sz, theme.border);
      fx += tw * sz + 6;
    }
    curY += stripH + gap;
  }

  // Bottom Palette Swatches Bar
  sc.fillRect(pad, curY, totalW - pad * 2, swatchRowH, theme.panelBg);
  sc.strokeRect(pad, curY, totalW - pad * 2, swatchRowH, theme.border);
  let sx = pad + 8;
  sc.drawText(sx, curY + 10, `PALETTE (${ingested.paletteHexes.length}):`, theme.subText, 1);
  sx += 68;
  for (const hex of ingested.paletteHexes) {
    if (sx + 12 > totalW - pad - 6) break;
    const c = parseHexColor(hex);
    if (!c) continue;
    sc.fillRect(sx, curY + 8, 10, 10, c);
    sc.strokeRect(sx, curY + 8, 10, 10, theme.border);
    sx += 12;
  }

  return { width: totalW, height: totalH, rgba: sc.rgba, score: scoreVal, grade: gradeStr };
}

export interface RunIngestParams {
  inputs: string[];
  outFile?: string;
  previewDir?: string;
  size?: [number, number];
  grid?: [number, number];
  fps?: number;
  sampleMode?: PixelizeSampleMode;
  removeBg?: PixelizeBgMode;
  alphaThreshold?: number;
  palettePreset?: string;
  styleFile?: string;
  fromChara?: string;
  maxColors?: number;
  dither?: DitherMode;
  stabilize?: PixelizeStabilizeMode;
  fitMode?: PixelizeFitMode;
  trim?: boolean;
  marginPx?: number;
  mode?: "embed" | "link";
  layersMode?: boolean;
  emitScene?: boolean;
  autoNormal?: boolean;
  hd2d?: boolean;
  addOutline?: boolean;
  cleanJaggies?: boolean;
  cleanOrphans?: boolean;
  tile?: boolean;
  tileable?: boolean;
  includeGif?: boolean;
}

export interface RunIngestOutput {
  outFile: string;
  sceneFile?: string;
  previewPath?: string;
  firstInputPngPath: string;
  graphText: string;
  stats: PixelizeResult["stats"];
  paletteHexes: string[];
  sourceCharaName?: string;
  score: number;
  grade: string;
  layerCount: number;
}

/** 複数 PNG やディレクトリを展開する。 */
function expandPngInputs(rawInputs: readonly string[]): string[] {
  const out: string[] = [];
  for (const inp of rawInputs) {
    const abs = resolve(inp);
    if (!existsSync(abs)) {
      throw new Error(`入力ファイル "${inp}" が見つかりません。`);
    }
    const st = statSync(abs);
    if (st.isDirectory()) {
      const files = readdirSync(abs)
        .filter((f) => f.toLowerCase().endsWith(".png"))
        .sort();
      for (const f of files) out.push(join(abs, f));
    } else {
      out.push(abs);
    }
  }
  return out;
}

export function runIngest(params: RunIngestParams): RunIngestOutput {
  const pngPaths = expandPngInputs(params.inputs);
  if (pngPaths.length === 0) {
    throw new Error("取り込む PNG ファイルが見つかりません。");
  }

  const charaPal = params.fromChara ? extractCharaPaletteFromFile(params.fromChara) : undefined;
  const paletteHexes = charaPal
    ? [...charaPal.paletteHexes]
    : params.styleFile
      ? extractStylePaletteHexes(params.styleFile)
      : undefined;
  const outlineColorHex = charaPal?.paletteHexes[0];
  const tileable = Boolean(params.tileable);
  const isTile = Boolean(params.tile) || tileable;
  const hd2d = params.hd2d !== false;
  const autoNormal = hd2d && params.autoNormal !== false;
  const fitMode: PixelizeFitMode = tileable ? "stretch" : (params.fitMode ?? "stretch");
  const marginPx =
    params.marginPx ?? (fitMode === "contain" ? (params.addOutline ? 2 : 1) : 0);
  const isLayers = Boolean(params.layersMode) || pngPaths.length > 1;
  const firstPath = pngPaths[0]!;
  const stem = isLayers && pngPaths.length > 1 ? basename(dirname(firstPath)) + "-layers" : stripPngExt(firstPath);
  const targetOut = params.outFile ? resolve(params.outFile) : resolve(dirname(firstPath), `${stem}.px.json`);

  if (isLayers) {
    const decodedLayers: Array<{ name: string; decoded: DecodedImage }> = pngPaths.map((p) => ({
      name: stripPngExt(p),
      decoded: decodePng(readFileSync(p)),
    }));
    const first = decodedLayers[0]!;
    const layerResults: Array<{ name: string; result: PixelizeResult }> = [];

    // 1 枚目で決定したサイズを全レイヤーへ統一適用
    let unifiedW = params.size?.[0] ?? 0;
    let unifiedH = params.size?.[1] ?? 0;
    for (const dl of decodedLayers) {
      const res = pixelizeImage(dl.decoded, {
        ...(unifiedW > 0 ? { targetWidth: unifiedW } : {}),
        ...(unifiedH > 0 ? { targetHeight: unifiedH } : {}),
        sampleMode: params.sampleMode ?? "edgeAware",
        removeBg: params.removeBg ?? "auto",
        alphaThreshold: params.alphaThreshold ?? 128,
        ...(paletteHexes ? { paletteHexes } : params.palettePreset ? { palettePreset: params.palettePreset } : {}),
        ...(params.maxColors ? { maxColors: params.maxColors } : {}),
        dither: params.dither ?? "none",
        cleanOrphans: params.cleanOrphans !== false,
        fitMode,
        ...(params.trim !== undefined ? { trim: params.trim } : {}),
        marginPx,
        tileable,
      });
      if (unifiedW === 0) unifiedW = res.stats.targetWidth;
      if (unifiedH === 0) unifiedH = res.stats.targetHeight;
      layerResults.push({ name: dl.name, result: res });
    }

    const ingestedLayers: IngestedLayerInput[] = layerResults.map((lr) => ({
      name: lr.name,
      buffer: lr.result.frames[0]!,
    }));

    const graphText = buildIngestedLayersGraph(ingestedLayers, {
      name: stem,
      fps: params.fps ?? 8,
      tile: isTile,
      autoNormal,
      addOutline: Boolean(params.addOutline),
      ...(outlineColorHex ? { outlineColorHex } : {}),
      cleanJaggies: Boolean(params.cleanJaggies),
      hd2d,
      ...(charaPal ? { sourceCharaName: charaPal.name } : {}),
    });

    mkdirSync(dirname(targetOut), { recursive: true });
    writeFileSync(targetOut, graphText, "utf8");

    let sceneFile: string | undefined;
    if (params.emitScene) {
      const layerGraphFiles: Array<{ name: string; rel: string; speed: number }> = [];
      const baseDir = dirname(targetOut);
      layerResults.forEach((lr, idx) => {
        const lgName = `${stem}-${lr.name}.px.json`;
        const lgPath = join(baseDir, lgName);
        const lgText = buildIngestedGraph(lr.result, {
          name: lr.name,
          tile: idx === 0 || isTile,
          autoNormal,
          hd2d,
          ...(charaPal ? { sourceCharaName: charaPal.name } : {}),
        });
        writeFileSync(lgPath, lgText, "utf8");
        const frac = layerResults.length <= 1 ? 0.5 : idx / (layerResults.length - 1);
        layerGraphFiles.push({
          name: lr.name,
          rel: `./${lgName}`,
          speed: Math.round((0.1 + frac * 1.15) * 100) / 100,
        });
      });

      const bgLayer = layerGraphFiles[0]!;
      const midLayers = layerGraphFiles.length >= 3 ? layerGraphFiles.slice(1, -1) : layerGraphFiles.slice(1);
      const fgLayers = layerGraphFiles.length >= 3 ? [layerGraphFiles[layerGraphFiles.length - 1]!] : [];

      const sceneDoc = {
        version: 1,
        description: `${stem} — Nano Banana 3 分解レイヤーから自動生成したパララックス 2D シーン`,
        canvas: { size: [unifiedW, unifiedH], frames: 1, fps: 8, loop: false },
        parallax: { graph: bgLayer.rel, y: 0, scrollSpeed: 0.25, repeatX: true },
        entities: midLayers.map((l, idx) => ({
          id: l.name.replace(/[^a-zA-Z0-9_-]/g, "_") || `layer_${idx + 1}`,
          graph: l.rel,
          x: Math.floor(unifiedW / 2),
          y: unifiedH - 1,
        })),
        ...(fgLayers.length > 0
          ? {
              foreground: fgLayers.map((l, idx) => ({
                id: l.name.replace(/[^a-zA-Z0-9_-]/g, "_") || `fg_${idx + 1}`,
                graph: l.rel,
                x: 0,
                y: 0,
                scrollSpeed: 1.3,
              })),
            }
          : {}),
        lighting: { preset: "day", contactShadows: false, lights: [] },
      };
      sceneFile = targetOut.replace(/\.px\.json$/, ".scene.px.json");
      writeFileSync(sceneFile, JSON.stringify(sceneDoc, null, 2) + "\n", "utf8");
    }

    const topRes = layerResults[layerResults.length - 1]!.result;
    const sheet = buildIngestComparisonSheet(first.decoded, topRes, graphText, stem, targetOut);
    let previewPath: string | undefined;
    if (params.previewDir) {
      mkdirSync(params.previewDir, { recursive: true });
      previewPath = join(params.previewDir, `${stem}.ingest.contact.png`);
      writeFileSync(previewPath, encodePng(sheet.width, sheet.height, sheet.rgba));
    }

    return {
      outFile: targetOut,
      ...(sceneFile ? { sceneFile } : {}),
      ...(previewPath ? { previewPath } : {}),
      firstInputPngPath: firstPath,
      graphText,
      stats: topRes.stats,
      paletteHexes: topRes.paletteHexes,
      ...(charaPal ? { sourceCharaName: charaPal.name } : {}),
      score: sheet.score, grade: sheet.grade, layerCount: layerResults.length,
    };
  }

  // 単体 PNG またはマルチフレームスプライトシート
  const decoded = decodePng(readFileSync(firstPath));
  const cols = params.grid?.[0] ?? 1;
  const rows = params.grid?.[1] ?? 1;
  const res = pixelizeImage(decoded, {
    ...(params.size ? { targetWidth: params.size[0], targetHeight: params.size[1] } : {}),
    cellCols: cols,
    cellRows: rows,
    sampleMode: params.sampleMode ?? "edgeAware",
    removeBg: params.removeBg ?? "auto",
    alphaThreshold: params.alphaThreshold ?? 128,
    ...(paletteHexes ? { paletteHexes } : params.palettePreset ? { palettePreset: params.palettePreset } : {}),
    ...(params.maxColors ? { maxColors: params.maxColors } : {}),
    dither: params.dither ?? "none",
    cleanOrphans: params.cleanOrphans !== false,
    stabilize: params.stabilize ?? (cols * rows > 1 ? "foot" : "none"),
    fitMode,
    ...(params.trim !== undefined ? { trim: params.trim } : {}),
    marginPx,
    tileable,
  });

  const relSource = relative(dirname(targetOut), firstPath).replace(/\\/g, "/");
  const graphText = buildIngestedGraph(res, {
    name: stem,
    fps: params.fps ?? 8,
    tile: isTile,
    mode: params.mode ?? "embed",
    sourceFileRel: relSource,
    cellCols: cols,
    cellRows: rows,
    sampleMode: params.sampleMode ?? "edgeAware",
    removeBg: params.removeBg ?? "auto",
    ...(params.palettePreset ? { paletteLock: params.palettePreset } : {}),
    ...(params.maxColors ? { maxColors: params.maxColors } : {}),
    dither: params.dither ?? "none",
    stabilize: params.stabilize ?? (cols * rows > 1 ? "foot" : "none"),
    autoNormal,
    addOutline: Boolean(params.addOutline),
    ...(outlineColorHex ? { outlineColorHex } : {}),
    cleanJaggies: Boolean(params.cleanJaggies),
    hd2d,
    includeGif: Boolean(params.includeGif),
    ...(charaPal ? { sourceCharaName: charaPal.name } : {}),
  });

  mkdirSync(dirname(targetOut), { recursive: true });
  writeFileSync(targetOut, graphText, "utf8");

  const sheet = buildIngestComparisonSheet(decoded, res, graphText, stem, targetOut);
  let previewPath: string | undefined;
  if (params.previewDir) {
    mkdirSync(params.previewDir, { recursive: true });
    previewPath = join(params.previewDir, `${stem}.ingest.contact.png`);
    writeFileSync(previewPath, encodePng(sheet.width, sheet.height, sheet.rgba));
  }

  return {
    outFile: targetOut,
    ...(previewPath ? { previewPath } : {}),
    firstInputPngPath: firstPath,
    graphText,
    stats: res.stats,
    paletteHexes: res.paletteHexes,
    ...(charaPal ? { sourceCharaName: charaPal.name } : {}),
    score: sheet.score, grade: sheet.grade, layerCount: 1,
  };
}

function parseWxH(raw: string): [number, number] | null {
  const m = raw.trim().match(/^(\d+)x(\d+)$/i);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1) return null;
  return [a, b];
}

interface IngestCliPreset {
  readonly cmdName: "ingest" | "import-ref";
  readonly defaultSize?: [number, number];
  readonly defaultFitMode?: PixelizeFitMode;
  readonly defaultTrim?: boolean;
  readonly defaultMaxColors?: number;
}

function runIngestCli(args: string[], preset: IngestCliPreset): number {
  const inputs: string[] = [];
  let outFile: string | undefined;
  let previewDir: string | undefined;
  let size: [number, number] | undefined = preset.defaultSize;
  let sizeAuto = false;
  let grid: [number, number] | undefined;
  let fps = 8;
  let sampleMode: PixelizeSampleMode = "edgeAware";
  let removeBg: PixelizeBgMode = "auto";
  let alphaThreshold = 128;
  let palettePreset: string | undefined;
  let styleFile: string | undefined;
  let fromChara: string | undefined;
  let maxColors = 0;
  let explicitMaxColors = false;
  let dither: DitherMode = "none";
  let stabilize: PixelizeStabilizeMode | undefined;
  let fitMode: PixelizeFitMode | undefined = preset.defaultFitMode;
  let trim: boolean | undefined = preset.defaultTrim;
  let mode: "embed" | "link" = "embed";
  let layersMode = false;
  let emitScene = false;
  let autoNormal = true;
  let hd2d = true;
  let addOutline = false;
  let cleanJaggies = false;
  let cleanOrphans = true;
  let tile = false;
  let tileable = false;
  let includeGif = false;
  let jsonOut = false;

  const cmd = preset.cmdName;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out" || a === "-o") outFile = args[++i];
    else if (a === "--preview") previewDir = args[++i];
    else if (a === "--size") {
      const raw = (args[++i] ?? "").trim();
      if (raw.toLowerCase() === "auto") {
        size = undefined;
        sizeAuto = true;
      } else {
        const p = parseWxH(raw);
        if (!p) {
          process.stderr.write(
            `ERROR [E_CLI] ${cmd} --size: "${raw}" は不正なサイズ指定です。\n  修正方法: WxH 形式（例: --size 32x32）または --size auto を指定する。\n`,
          );
          return 1;
        }
        size = p;
        sizeAuto = false;
      }
    } else if (a === "--grid") {
      const raw = args[++i] ?? "";
      const p = parseWxH(raw);
      if (!p) {
        process.stderr.write(
          `ERROR [E_CLI] ${cmd} --grid: "${raw}" は不正なグリッド指定です。\n  修正方法: CxR 形式で指定する（例: --grid 4x1）。\n`,
        );
        return 1;
      }
      grid = p;
    } else if (a === "--fps") {
      fps = Math.max(1, Math.min(60, Math.round(Number(args[++i] ?? 8))));
    } else if (a === "--sample") {
      const v = args[++i] ?? "";
      if (!(PIXELIZE_SAMPLE_MODES as readonly string[]).includes(v)) {
        process.stderr.write(
          `ERROR [E_CLI] ${cmd} --sample: 不正な値 "${v}" です。\n  修正方法: ${PIXELIZE_SAMPLE_MODES.join(" | ")} のいずれかを指定する。\n`,
        );
        return 1;
      }
      sampleMode = v as PixelizeSampleMode;
    } else if (a === "--remove-bg") {
      const v = args[++i] ?? "";
      if (!(PIXELIZE_BG_MODES as readonly string[]).includes(v)) {
        process.stderr.write(
          `ERROR [E_CLI] ${cmd} --remove-bg: 不正な値 "${v}" です。\n  修正方法: ${PIXELIZE_BG_MODES.join(" | ")} のいずれかを指定する。\n`,
        );
        return 1;
      }
      removeBg = v as PixelizeBgMode;
    } else if (a === "--alpha-threshold") {
      alphaThreshold = Math.max(1, Math.min(254, Math.round(Number(args[++i] ?? 128))));
    } else if (a === "--palette") {
      const v = (args[++i] ?? "").toLowerCase();
      if (!PALETTE_PRESETS[v]) {
        process.stderr.write(
          `ERROR [E_CLI] ${cmd} --palette: 未知のパレット "${v}" です。\n  修正方法: ${Object.keys(PALETTE_PRESETS).join(", ")} から選ぶ。\n`,
        );
        return 1;
      }
      palettePreset = v;
    } else if (a === "--style") {
      styleFile = args[++i];
    } else if (a === "--from-chara") {
      fromChara = args[++i];
      if (!fromChara || fromChara.startsWith("-")) {
        process.stderr.write(
          `ERROR [E_CLI] ${cmd} --from-chara: charagraph JSON パスを指定してください。\n  修正方法: --from-chara hero.chara.json\n`,
        );
        return 1;
      }
    } else if (a === "--max-colors" || a === "--colors") {
      const n = Number(args[++i]);
      if (!Number.isFinite(n) || n < 2 || n > 64) {
        process.stderr.write(
          `ERROR [E_CLI] ${cmd} ${a}: 色数は 2〜64 の整数で指定してください。\n  修正方法: ${a} 16\n`,
        );
        return 1;
      }
      maxColors = Math.round(n);
      explicitMaxColors = true;
    } else if (a === "--dither") {
      const v = args[++i] ?? "";
      if (!(DITHER_MODES as readonly string[]).includes(v)) {
        process.stderr.write(
          `ERROR [E_CLI] ${cmd} --dither: 不正な値 "${v}" です。\n  修正方法: ${DITHER_MODES.join(" | ")} のいずれかを指定する。\n`,
        );
        return 1;
      }
      dither = v as DitherMode;
    } else if (a === "--stabilize") {
      const v = args[++i] ?? "";
      if (!(PIXELIZE_STABILIZE_MODES as readonly string[]).includes(v)) {
        process.stderr.write(
          `ERROR [E_CLI] ${cmd} --stabilize: 不正な値 "${v}" です。\n  修正方法: ${PIXELIZE_STABILIZE_MODES.join(" | ")} のいずれかを指定する。\n`,
        );
        return 1;
      }
      stabilize = v as PixelizeStabilizeMode;
    } else if (a === "--fit") {
      const v = args[++i] ?? "";
      if (!(PIXELIZE_FIT_MODES as readonly string[]).includes(v)) {
        process.stderr.write(
          `ERROR [E_CLI] ${cmd} --fit: 不正な値 "${v}" です。\n  修正方法: ${PIXELIZE_FIT_MODES.join(" | ")} のいずれかを指定する。\n`,
        );
        return 1;
      }
      fitMode = v as PixelizeFitMode;
    } else if (a === "--trim") trim = true;
    else if (a === "--no-trim") trim = false;
    else if (a === "--mode") {
      const v = args[++i] ?? "";
      if (v !== "embed" && v !== "link") {
        process.stderr.write(
          `ERROR [E_CLI] ${cmd} --mode: 不正な値 "${v}" です。\n  修正方法: embed | link のいずれかを指定する。\n`,
        );
        return 1;
      }
      mode = v;
    } else if (a === "--link") mode = "link";
    else if (a === "--embed") mode = "embed";
    else if (a === "--layers") layersMode = true;
    else if (a === "--scene") {
      layersMode = true;
      emitScene = true;
    } else if (a === "--auto-normal") {
      autoNormal = true;
      hd2d = true;
    } else if (a === "--no-auto-normal") {
      autoNormal = false;
    } else if (a === "--hd2d") {
      hd2d = true;
      autoNormal = true;
    } else if (a === "--no-hd2d") {
      hd2d = false;
      autoNormal = false;
    } else if (a === "--outline" || a === "--selout") {
      addOutline = true;
    } else if (a === "--clean-jaggies") {
      cleanJaggies = true;
    } else if (a === "--no-clean-orphans") {
      cleanOrphans = false;
    } else if (a === "--tile") {
      tile = true;
    } else if (a === "--tileable") {
      tileable = true;
      tile = true;
    } else if (a === "--gif") includeGif = true;
    else if (a === "--json") jsonOut = true;
    else if (!a.startsWith("-")) inputs.push(a);
    else {
      process.stderr.write(
        `ERROR [E_CLI] ${cmd}: 不明なオプション "${a}" です。\n  修正方法: pxgraph ${cmd} <image.png> [--size 32x32] [--colors 16] [--selout] [--clean-jaggies] [--tileable] [--from-chara hero.chara.json] [-o out.px.json]\n`,
      );
      return 1;
    }
  }

  if (inputs.length === 0) {
    process.stderr.write(
      `ERROR [E_CLI] ${cmd}: 入力 PNG ファイルまたはディレクトリを指定してください。\n  修正方法: pxgraph ${cmd} concept.png --size 32x32 --selout --clean-jaggies --from-chara hero.chara.json -o item.px.json\n`,
    );
    return 1;
  }

  const effectiveMaxColors =
    explicitMaxColors
      ? maxColors
      : !fromChara && !palettePreset && !styleFile && preset.defaultMaxColors
        ? preset.defaultMaxColors
        : 0;

  try {
    const res = runIngest({
      inputs,
      ...(outFile ? { outFile } : {}),
      ...(previewDir ? { previewDir } : {}),
      ...(!sizeAuto && size ? { size } : {}),
      ...(grid ? { grid } : {}),
      fps,
      sampleMode,
      removeBg,
      alphaThreshold,
      ...(palettePreset ? { palettePreset } : {}),
      ...(styleFile ? { styleFile } : {}),
      ...(fromChara ? { fromChara } : {}),
      ...(effectiveMaxColors > 0 ? { maxColors: effectiveMaxColors } : {}),
      dither,
      ...(stabilize ? { stabilize } : {}),
      ...(fitMode ? { fitMode } : {}),
      ...(trim !== undefined ? { trim } : {}),
      mode,
      layersMode,
      emitScene,
      autoNormal,
      hd2d,
      addOutline,
      cleanJaggies,
      cleanOrphans,
      tile,
      tileable,
      includeGif,
    });

    if (jsonOut) {
      process.stdout.write(
        JSON.stringify(
          {
            outFile: res.outFile,
            ...(res.sceneFile ? { sceneFile: res.sceneFile } : {}),
            ...(res.previewPath ? { previewPath: res.previewPath } : {}),
            ...(res.sourceCharaName ? { sourceCharaName: res.sourceCharaName } : {}),
            score: res.score,
            grade: res.grade,
            layerCount: res.layerCount,
            paletteHexes: res.paletteHexes,
            stats: res.stats,
          },
          null,
          2,
        ) + "\n",
      );
    } else {
      const st = res.stats;
      process.stdout.write(`AI 画像インジェスト完了 (${cmd}): ${res.outFile}\n`);
      process.stdout.write(
        `  変換: ${st.sourceWidth}x${st.sourceHeight} (${st.sourceColors}色) → ${st.targetWidth}x${st.targetHeight} ${st.frameCount}F (${st.outputColors}色) / 検出グリッド: ${st.detectedPitchX}x${st.detectedPitchY} (信頼度 ${Math.round(st.gridConfidence * 100)}%)\n`,
      );
      process.stdout.write(
        `  浄化: 背景=${st.bgDetected} / 半透明除去=${st.semiAlphaRemoved}px / 孤立掃除=${st.orphansCleaned}px / 品質スコア=${res.score}/100 (${res.grade})\n`,
      );
      if (res.sourceCharaName) {
        process.stdout.write(`  charagraph パレット統一: ${res.sourceCharaName} (${res.paletteHexes.length}色)\n`);
      }
      if (res.sceneFile) process.stdout.write(`  パララックスシーン: ${res.sceneFile}\n`);
      if (res.previewPath) process.stdout.write(`  3面比較確認シート: ${res.previewPath}\n`);
    }
    return 0;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_INGEST] ${cmd}: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 入力 PNG や --from-chara / --style のパスと JSON 形式を確認する。\n`,
    );
    return 1;
  }
}

export function cmdIngest(args: string[]): number {
  return runIngestCli(args, { cmdName: "ingest" });
}

/** Nano Banana 3 コンセプト/プロップ/タイル PNG をピクセル規律準拠の編集可能 `*.px.json` へ変換する。 */
export function cmdImportRef(args: string[]): number {
  return runIngestCli(args, {
    cmdName: "import-ref",
    defaultSize: [32, 32],
    defaultFitMode: "contain",
    defaultTrim: true,
    defaultMaxColors: 16,
  });
}
