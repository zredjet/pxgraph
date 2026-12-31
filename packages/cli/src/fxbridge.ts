// 姉妹ツール `fxgraph` 連携ブリッジ & 共通カラートークン同期（Phase 10）。
// 1. `pxgraph import-fx <file.fx.json|sheet.png>`:
//    fxgraph の *.fx.json / 書き出しスプライトシートを整数グリッド・半透明ゼロ・秩序ディザ・
//    パレットスナップ済みの編集可能な *.px.json（HD-2D Emissive 付き）へ決定的に変換する。
// 2. `pxgraph sync-tokens <pxgraph.style.json>`:
//    pxgraph.style.json と fxgraph (*.fx.json) 間でカラートークンを CST 最小差分で双方向同期・JSON 書き出しする。

import {
  BAYER_2X2,
  BAYER_4X4,
  PALETTE_PRESETS,
  colorDistSq,
  colorLuma,
  compileGraphText,
  formatHexColor,
  nearestPaletteHex,
  parseHexColor,
  parseJson,
  parseStyleText,
  patchJsonPath,
  suggest,
  type JsonObject,
  type JsonValue,
  type Rgba,
} from "@pxgraph/core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { formatIssues } from "./format";
import { decodePng } from "./png";

const LEGEND_CHARS =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@#$%&*+=-:/?!~^<>()[]{}";

type DitherMode = "bayer4" | "bayer2" | "none";

interface FxSheetSpec {
  frameWidth: number;
  frameHeight: number;
  frames: number;
  fps: number;
  loop: boolean;
  description: string;
  columns: number;
  paddingPx: number;
  marginPx: number;
  extrudePx: number;
  scale: number;
  colorParams: Map<string, string>;
  rampHexes: string[];
}

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

/** `pxgraph.style.json` をコンパイルして、すべての単色・ランプ・フラットパレットを解決する。 */
export interface ResolvedStyleTokens {
  styleName: string;
  colors: Record<string, string>;
  ramps: Record<string, string[]>;
  flatPalette: string[];
}

export function resolveStyleTokens(stylePath: string): ResolvedStyleTokens {
  const abs = resolve(stylePath);
  if (!existsSync(abs)) {
    throw new Error(`スタイルファイル "${stylePath}" が見つかりません。`);
  }
  const styleText = readFileSync(abs, "utf8");
  const parsed = parseStyleText(styleText);
  if (parsed.error || !parsed.style) {
    throw new Error(parsed.error ?? "スタイル JSON を解釈できません。");
  }

  // @pxgraph/core のコンパイラを通して ramp(...) や darken/lighten 式を完全解決する
  const probeGraph = JSON.stringify({
    version: 1,
    style: abs,
    canvas: { size: [8, 8], frames: 1, fps: 8 },
    nodes: {
      px: { type: "draw.rect", x: 0, y: 0, w: 8, h: 8, color: "#ffffff" },
      out: { type: "output.sheet", in: "px" },
    },
  });
  const compiled = compileGraphText(probeGraph, {
    loadStyle: (p) => {
      if (!existsSync(p)) return { error: `見つかりません: ${p}` };
      return readFileSync(p, "utf8");
    },
  });
  if (!compiled.graph) {
    throw new Error(`スタイルパレット解決に失敗しました:\n${formatIssues(compiled.issues)}`);
  }

  const colors: Record<string, string> = {};
  const ramps: Record<string, string[]> = {};
  const flatSet = new Set<string>();

  for (const [k, rgba] of compiled.graph.palette.colors) {
    const hex = formatHexColor([rgba[0], rgba[1], rgba[2], 255]);
    colors[k] = hex;
    flatSet.add(hex);
  }
  for (const [k, r] of compiled.graph.palette.ramps) {
    const stops = r.colors.map((c) => formatHexColor([c[0], c[1], c[2], 255]));
    ramps[k] = stops;
    for (const s of stops) flatSet.add(s);
  }

  const flatPalette = [...flatSet].sort((a, b) => {
    const ca = parseHexColor(a) ?? ([0, 0, 0, 255] as Rgba);
    const cb = parseHexColor(b) ?? ([0, 0, 0, 255] as Rgba);
    return colorLuma(ca) - colorLuma(cb) || (a < b ? -1 : 1);
  });

  return {
    styleName: parsed.style.name ?? basename(abs, ".json"),
    colors,
    ramps,
    flatPalette,
  };
}

/** 姉妹ツール `*.fx.json` からキャンバス・シート配置・色パラメータ・色ランプを読み取る。 */
export function parseFxGraphSpec(fxText: string): FxSheetSpec {
  const parsed = parseJson(fxText);
  if (parsed.issues.length > 0 || !isObj(parsed.value)) {
    throw new Error(`fxgraph JSON の構文エラー: ${parsed.issues[0]?.message ?? "ルートはオブジェクトが必要です"}`);
  }
  const root = parsed.value;
  const description = typeof root.description === "string" ? root.description : "fxgraph VFX";

  let frameWidth = 128;
  let frameHeight = 128;
  let frames = 8;
  let fps = 12;
  let loop = false;

  if (isObj(root.canvas)) {
    const sz = root.canvas.size;
    if (Array.isArray(sz) && sz.length >= 2 && typeof sz[0] === "number" && typeof sz[1] === "number") {
      frameWidth = Math.max(1, Math.round(sz[0]));
      frameHeight = Math.max(1, Math.round(sz[1]));
    }
    if (typeof root.canvas.frames === "number") frames = Math.max(1, Math.round(root.canvas.frames));
    if (typeof root.canvas.fps === "number") fps = Math.max(1, Math.round(root.canvas.fps));
    if (typeof root.canvas.loop === "boolean") loop = root.canvas.loop;
  }

  const colorParams = new Map<string, string>();
  if (isObj(root.params)) {
    for (const [k, v] of Object.entries(root.params)) {
      if (isObj(v) && v.type === "color" && typeof v.value === "string") {
        const c = parseHexColor(v.value);
        if (c && c[3] > 0) colorParams.set(k, formatHexColor([c[0], c[1], c[2], 255]));
      }
    }
  }

  let columns = 0;
  let paddingPx = 0;
  let marginPx = 0;
  let extrudePx = 0;
  let scale = 1;
  const rampHexSet = new Set<string>();

  if (isObj(root.nodes)) {
    for (const node of Object.values(root.nodes)) {
      if (!isObj(node)) continue;
      if (node.type === "output.spritesheet") {
        if (typeof node.columns === "number") columns = Math.max(0, Math.round(node.columns));
        if (typeof node.paddingPx === "number") paddingPx = Math.max(0, Math.round(node.paddingPx));
        if (typeof node.marginPx === "number") marginPx = Math.max(0, Math.round(node.marginPx));
        if (typeof node.extrudePx === "number") extrudePx = Math.max(0, Math.round(node.extrudePx));
        if (typeof node.scale === "number") scale = Math.max(1, Math.round(node.scale));
      }
      // color.ramp / color.quantize に直書きされた色も収集
      if (Array.isArray(node.palette)) {
        for (const entry of node.palette) {
          if (typeof entry === "string") {
            const c = parseHexColor(entry);
            if (c && c[3] > 0) rampHexSet.add(formatHexColor([c[0], c[1], c[2], 255]));
          }
        }
      }
      if (Array.isArray(node.stops)) {
        for (const stop of node.stops) {
          const rawHex = typeof stop === "string" ? stop : Array.isArray(stop) && typeof stop[1] === "string" ? stop[1] : null;
          if (rawHex && rawHex.startsWith("#")) {
            const c = parseHexColor(rawHex);
            if (c && c[3] > 0) rampHexSet.add(formatHexColor([c[0], c[1], c[2], 255]));
          }
        }
      }
    }
  }

  return {
    frameWidth,
    frameHeight,
    frames,
    fps,
    loop,
    description,
    columns,
    paddingPx,
    marginPx,
    extrudePx,
    scale,
    colorParams,
    rampHexes: [...rampHexSet],
  };
}

/** `*.fx.json` に対応する既存の書き出しシート PNG を自動探索する。 */
function findSiblingFxSheet(fxPath: string): string | null {
  const abs = resolve(fxPath);
  const dir = dirname(abs);
  const name = basename(abs).replace(/\.fx\.json$/i, "").replace(/\.json$/i, "");
  const candidates = [
    join(dir, `${name}.sheet.png`),
    join(dir, "expected", `${name}.sheet.png`),
    join(dir, "..", "out", name, `${name}.sheet.png`),
    join(dir, "out", name, `${name}.sheet.png`),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

/** 姉妹リポジトリの `fxgraph` CLI を探してライブ描画する（`--render-fx` 指定時）。 */
function renderWithFxgraphCli(fxPath: string, tempOutDir: string): string | null {
  const abs = resolve(fxPath);
  const name = basename(abs).replace(/\.fx\.json$/i, "").replace(/\.json$/i, "");
  const cliCandidates = [
    resolve(dirname(abs), "../packages/cli/dist/fxgraph.js"),
    resolve(dirname(abs), "../../fxgraph/packages/cli/dist/fxgraph.js"),
    resolve(process.cwd(), "../fxgraph/packages/cli/dist/fxgraph.js"),
  ];
  const fxCli = cliCandidates.find((p) => existsSync(p));
  if (!fxCli) return null;
  try {
    execFileSync(process.execPath, [fxCli, "render", abs, "--out", tempOutDir], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30000,
    });
    const outPng = join(tempOutDir, `${name}.sheet.png`);
    if (existsSync(outPng)) return outPng;
  } catch {
    return null;
  }
  return null;
}

/**
 * 乗算済みアルファ対応のエリア平均ダウンサンプリング。
 * 半透明グローを含む高解像度 VFX を 32x32 等のドット絵格子へ縮小しても黒縁が出ない。
 */
function downsampleFramePremultiplied(
  srcRgba: Uint8Array,
  srcStrideW: number,
  cellX: number,
  cellY: number,
  cellW: number,
  cellH: number,
  dstW: number,
  dstH: number,
  alphaThreshold: number,
): Uint8Array {
  const out = new Uint8Array(dstW * dstH * 4);
  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = Math.floor((dy * cellH) / dstH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * cellH) / dstH));
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = Math.floor((dx * cellW) / dstW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * cellW) / dstW));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let peakA = 0;
      let count = 0;

      for (let sy = sy0; sy < sy1; sy++) {
        const py = cellY + sy;
        for (let sx = sx0; sx < sx1; sx++) {
          const px = cellX + sx;
          const idx = (py * srcStrideW + px) * 4;
          const a = srcRgba[idx + 3] ?? 0;
          if (a > peakA) peakA = a;
          if (a > 0) {
            const af = a / 255;
            sumR += (srcRgba[idx] ?? 0) * af;
            sumG += (srcRgba[idx + 1] ?? 0) * af;
            sumB += (srcRgba[idx + 2] ?? 0) * af;
            sumA += af;
          }
          count++;
        }
      }

      const avgAlphaByte = count > 0 ? (sumA / count) * 255 : 0;
      // 細い斬撃の穂先が消えないよう平均とピークを適度にブレンドして2値化
      const effectiveA = avgAlphaByte * 0.65 + peakA * 0.35;
      if (effectiveA < alphaThreshold || sumA <= 0) continue;

      const dp = (dy * dstW + dx) * 4;
      out[dp] = clampByte(sumR / sumA);
      out[dp + 1] = clampByte(sumG / sumA);
      out[dp + 2] = clampByte(sumB / sumA);
      out[dp + 3] = 255;
    }
  }
  return out;
}

/** 固定パレットまたはフレーム群の最頻代表色から決定的パレットを決定する。 */
function chooseTargetPalette(
  frames: readonly Uint8Array[],
  maxColors: number,
  fixedPalette: readonly string[] | null,
  seedHexes: readonly string[],
): string[] {
  if (fixedPalette && fixedPalette.length > 0) {
    // 使用頻度順に集計し、maxColors 以内に厳選してパレット肥大化を防ぐ
    const counts = new Map<string, number>();
    for (const rgba of frames) {
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i + 3]! < 128) continue;
        const hex = nearestPaletteHex([rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, 255], fixedPalette);
        counts.set(hex, (counts.get(hex) ?? 0) + 1);
      }
    }
    const rankedFixed = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, maxColors)
      .map(([hex]) => hex);
    const list = rankedFixed.length > 0 ? rankedFixed : fixedPalette.slice(0, maxColors);
    list.sort((a, b) => {
      const ca = parseHexColor(a) ?? ([0, 0, 0, 255] as Rgba);
      const cb = parseHexColor(b) ?? ([0, 0, 0, 255] as Rgba);
      return colorLuma(ca) - colorLuma(cb) || (a < b ? -1 : 1);
    });
    return list;
  }

  // 出現頻度集計（量子化バケット 16 刻みで代表色抽出 → 多様性を保ちつつ決定的）
  const buckets = new Map<string, { rSum: number; gSum: number; bSum: number; count: number }>();
  for (const rgba of frames) {
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3]! < 128) continue;
      const r = rgba[i]!;
      const g = rgba[i + 1]!;
      const b = rgba[i + 2]!;
      const key = `${r >> 4},${g >> 4},${b >> 4}`;
      const cur = buckets.get(key);
      if (cur) {
        cur.rSum += r;
        cur.gSum += g;
        cur.bSum += b;
        cur.count++;
      } else {
        buckets.set(key, { rSum: r, gSum: g, bSum: b, count: 1 });
      }
    }
  }

  const ranked = [...buckets.values()]
    .map((b) => ({
      col: [clampByte(b.rSum / b.count), clampByte(b.gSum / b.count), clampByte(b.bSum / b.count), 255] as Rgba,
      count: b.count,
    }))
    .sort((a, b) => b.count - a.count || colorLuma(a.col) - colorLuma(b.col));

  // fx.json の色パラメータを優先しつつ、距離の離れた代表色を貪欲選択
  const chosen: Rgba[] = [];
  const addIfDistinct = (col: Rgba, minDistSq: number) => {
    if (chosen.length >= maxColors) return;
    for (const c of chosen) {
      if (colorDistSq(c, col) < minDistSq) return;
    }
    chosen.push(col);
  };

  for (const hex of seedHexes) {
    const c = parseHexColor(hex);
    if (c && c[3] > 0) addIfDistinct([c[0], c[1], c[2], 255], 900);
  }
  for (const r of ranked) addIfDistinct(r.col, 1600);
  for (const r of ranked) addIfDistinct(r.col, 400);
  for (const r of ranked) addIfDistinct(r.col, 1);

  if (chosen.length === 0) chosen.push([255, 255, 255, 255]);

  const hexes = [...new Set(chosen.map((c) => formatHexColor(c)))];
  hexes.sort((a, b) => {
    const ca = parseHexColor(a) ?? ([0, 0, 0, 255] as Rgba);
    const cb = parseHexColor(b) ?? ([0, 0, 0, 255] as Rgba);
    return colorLuma(ca) - colorLuma(cb) || (a < b ? -1 : 1);
  });
  return hexes;
}

/** 秩序ディザ（Bayer4 / Bayer2 / None）を掛けて固定パレットへスナップし、draw.grid 表現へ変換する。 */
function ditherAndGridFrames(
  frames: readonly Uint8Array[],
  width: number,
  height: number,
  paletteHexes: readonly string[],
  dither: DitherMode,
): { palette: Record<string, string>; grids: Array<{ rows: string[]; legend: Record<string, string> }> } {
  const palette: Record<string, string> = {};
  const hexToPalName = new Map<string, string>();
  const hexToChar = new Map<string, string>();
  const palRgba: Array<{ hex: string; rgba: Rgba }> = [];

  paletteHexes.slice(0, LEGEND_CHARS.length).forEach((hex, idx) => {
    const pName = `fx${idx}`;
    palette[pName] = hex;
    hexToPalName.set(hex, `@${pName}`);
    hexToChar.set(hex, LEGEND_CHARS[idx]!);
    const parsed = parseHexColor(hex) ?? ([255, 255, 255, 255] as Rgba);
    palRgba.push({ hex, rgba: parsed });
  });

  const spread = dither === "none" ? 0 : dither === "bayer2" ? 20 : 26;

  const grids = frames.map((rgba) => {
    const rows: string[] = [];
    const usedChars = new Set<string>();
    for (let y = 0; y < height; y++) {
      let row = "";
      for (let x = 0; x < width; x++) {
        const p = (y * width + x) * 4;
        if (rgba[p + 3]! < 128) {
          row += ".";
          continue;
        }
        let bias = 0;
        if (dither === "bayer4") {
          const b = BAYER_4X4[(y & 3) * 4 + (x & 3)]!;
          bias = (b / 16 - 0.5) * spread;
        } else if (dither === "bayer2") {
          const b = BAYER_2X2[(y & 1) * 2 + (x & 1)]!;
          bias = (b / 4 - 0.5) * spread;
        }
        const target: Rgba = [
          clampByte(rgba[p]! + bias),
          clampByte(rgba[p + 1]! + bias),
          clampByte(rgba[p + 2]! + bias),
          255,
        ];
        let bestHex = palRgba[0]!.hex;
        let bestD = Infinity;
        for (const cand of palRgba) {
          const d = colorDistSq(target, cand.rgba);
          if (d < bestD) {
            bestD = d;
            bestHex = cand.hex;
          }
        }
        const ch = hexToChar.get(bestHex) ?? "a";
        row += ch;
        usedChars.add(ch);
      }
      rows.push(row);
    }
    const legend: Record<string, string> = {};
    for (const [hex, ch] of hexToChar) {
      if (usedChars.has(ch)) legend[ch] = hexToPalName.get(hex)!;
    }
    return { rows, legend };
  });

  // 全フレーム通して一度も使われなかったパレット色を除去（W_UNUSED_PALETTE ゼロ保証）
  const usedPalRefs = new Set<string>();
  for (const g of grids) {
    for (const ref of Object.values(g.legend)) usedPalRefs.add(ref);
  }
  const prunedPalette: Record<string, string> = {};
  for (const [k, hex] of Object.entries(palette)) {
    if (usedPalRefs.has(`@${k}`)) prunedPalette[k] = hex;
  }
  if (Object.keys(prunedPalette).length === 0 && Object.keys(palette).length > 0) {
    const firstKey = Object.keys(palette)[0]!;
    prunedPalette[firstKey] = palette[firstKey]!;
  }

  return { palette: prunedPalette, grids };
}

export interface ImportFxOptions {
  outFile?: string;
  sheetPath?: string;
  renderFx?: boolean;
  size?: [number, number];
  frames?: number;
  fps?: number;
  stylePath?: string;
  palettePreset?: string;
  maxColors?: number;
  dither?: DitherMode;
  alphaThreshold?: number;
  outlineColor?: string;
  emissive?: boolean;
}

export interface ImportFxResult {
  graphText: string;
  width: number;
  height: number;
  frames: number;
  colors: number;
  mode: "sheet" | "metadata";
  sheetUsed?: string;
}

/**
 * `fxgraph` の `*.fx.json` またはシート PNG を、pxgraph 用の完全決定的・編集可能 `*.px.json` へ変換する。
 */
export function convertFxToPxGraph(inputPath: string, opts: ImportFxOptions = {}): ImportFxResult {
  const absInput = resolve(inputPath);
  const isPngInput = /\.png$/i.test(absInput);
  const baseName = basename(absInput)
    .replace(/\.fx\.json$/i, "")
    .replace(/\.sheet\.png$/i, "")
    .replace(/\.(png|json)$/i, "");

  let fxSpec: FxSheetSpec | null = null;
  if (!isPngInput) {
    fxSpec = parseFxGraphSpec(readFileSync(absInput, "utf8"));
  }

  let fixedPalette: string[] | null = null;
  let styleRelPath: string | undefined;
  if (opts.stylePath) {
    const tokens = resolveStyleTokens(opts.stylePath);
    fixedPalette = tokens.flatPalette;
    if (opts.outFile) {
      styleRelPath = relative(dirname(resolve(opts.outFile)), resolve(opts.stylePath)).replace(/\\/g, "/");
      if (!styleRelPath.startsWith(".")) styleRelPath = `./${styleRelPath}`;
    }
  } else if (opts.palettePreset) {
    const preset = PALETTE_PRESETS[opts.palettePreset.toLowerCase()];
    if (!preset) {
      const cand = suggest(opts.palettePreset, Object.keys(PALETTE_PRESETS));
      throw new Error(
        `未知のパレット "${opts.palettePreset}" です。${cand ? `"${cand}" ですか？` : `利用可能: ${Object.keys(PALETTE_PRESETS).join(", ")}`}`,
      );
    }
    fixedPalette = [...preset];
  }

  // シート PNG の解決（明示指定 -> PNG直指定 -> 兄弟 expected/out 探索 -> --render-fx ライブ描画）
  let resolvedSheet: string | null = opts.sheetPath ? resolve(opts.sheetPath) : isPngInput ? absInput : findSiblingFxSheet(absInput);
  let tempDir: string | null = null;
  if (!resolvedSheet && !isPngInput && opts.renderFx) {
    tempDir = mkdtempSync(join(tmpdir(), "pxgraph-fxbridge-"));
    resolvedSheet = renderWithFxgraphCli(absInput, tempDir);
  }

  const maxColors = Math.max(2, Math.min(32, opts.maxColors ?? 8));
  const dither: DitherMode = opts.dither ?? "bayer4";
  const alphaThreshold = Math.max(16, Math.min(240, opts.alphaThreshold ?? 96));
  const emissive = opts.emissive !== false;

  try {
    if (resolvedSheet && existsSync(resolvedSheet)) {
      const decoded = decodePng(readFileSync(resolvedSheet));
      const srcFrames = fxSpec?.frames ?? Math.max(1, opts.frames ?? 1);
      const scale = fxSpec?.scale ?? 1;
      const margin = fxSpec?.marginPx ?? 0;
      const padding = fxSpec?.paddingPx ?? 0;
      const extrude = fxSpec?.extrudePx ?? 0;

      // 列数・セルサイズを fxgraph の sheetLayout 仕様に完全準拠して算出
      let cols: number;
      let cellW: number;
      let cellH: number;
      if (fxSpec) {
        cols = fxSpec.columns <= 0 ? Math.ceil(Math.sqrt(srcFrames)) : Math.min(fxSpec.columns, srcFrames);
        cellW = fxSpec.frameWidth * scale;
        cellH = fxSpec.frameHeight * scale;
      } else {
        cols = srcFrames;
        cellW = Math.floor(decoded.width / cols);
        cellH = decoded.height;
      }

      // ターゲットピクセルアート解像度（未指定時は長辺 32px に丸めつつアスペクト維持）
      let targetW: number;
      let targetH: number;
      if (opts.size) {
        [targetW, targetH] = opts.size;
      } else {
        const maxDim = Math.max(cellW, cellH);
        if (maxDim <= 48) {
          targetW = cellW;
          targetH = cellH;
        } else {
          const ratio = 32 / maxDim;
          targetW = Math.max(8, Math.round(cellW * ratio));
          targetH = Math.max(8, Math.round(cellH * ratio));
        }
      }

      // ソース全フレームをダウンサンプリング
      const slotW = cellW + extrude * 2;
      const slotH = cellH + extrude * 2;
      const rawDownsampled: Uint8Array[] = [];
      for (let idx = 0; idx < srcFrames; idx++) {
        const cx = margin + (idx % cols) * (slotW + padding) + extrude;
        const cy = margin + Math.floor(idx / cols) * (slotH + padding) + extrude;
        if (cx + cellW > decoded.width || cy + cellH > decoded.height) break;
        rawDownsampled.push(
          downsampleFramePremultiplied(decoded.rgba, decoded.width, cx, cy, cellW, cellH, targetW, targetH, alphaThreshold),
        );
      }

      if (rawDownsampled.length === 0) {
        throw new Error(`シート PNG (${decoded.width}x${decoded.height}) からフレームを切り出せませんでした。`);
      }

      // フェードアウト末尾の完全透明フレームを自動トリミングして全フレームに有効な動きを残す
      const countOpaque = (buf: Uint8Array): number => {
        let n = 0;
        for (let i = 3; i < buf.length; i += 4) if (buf[i]! >= 128) n++;
        return n;
      };
      let activeEnd = rawDownsampled.length;
      while (activeEnd > 1 && countOpaque(rawDownsampled[activeEnd - 1]!) < 4) {
        activeEnd--;
      }
      const activeFrames = rawDownsampled.slice(0, activeEnd);

      // 出力フレーム数へ均等リサンプリング（未指定時は最大 8F に抑制して読みやすい JSON に）
      const outFrameCount = opts.frames
        ? Math.max(1, Math.min(activeFrames.length, opts.frames))
        : Math.min(activeFrames.length, 8);
      const selectedFrames: Uint8Array[] = [];
      for (let i = 0; i < outFrameCount; i++) {
        const srcIdx =
          outFrameCount === 1
            ? 0
            : Math.min(activeFrames.length - 1, Math.round((i * (activeFrames.length - 1)) / (outFrameCount - 1)));
        selectedFrames.push(activeFrames[srcIdx]!);
      }

      const seedHexes = [...(fxSpec?.colorParams.values() ?? []), ...(fxSpec?.rampHexes ?? [])];
      const targetPalette = chooseTargetPalette(selectedFrames, maxColors, fixedPalette, seedHexes);
      const { palette, grids } = ditherAndGridFrames(selectedFrames, targetW, targetH, targetPalette, dither);

      const outFps =
        opts.fps ??
        Math.max(
          4,
          Math.min(24, Math.round(((fxSpec?.fps ?? 12) * outFrameCount) / Math.max(1, rawDownsampled.length))),
        );

      // パレットランプ構築（自発光グロー用）
      const palNames = Object.keys(palette);
      const glowRamp = palNames.slice(-Math.min(4, palNames.length)).map((k) => palette[k]!);
      if (glowRamp.length === 1) glowRamp.push(glowRamp[0]!);
      const fullPalette: Record<string, JsonValue> = { ...palette, fxGlow: glowRamp };
      if (opts.outlineColor && !styleRelPath) {
        fullPalette.ink = opts.outlineColor;
      }

      const nodes: Record<string, unknown> = {};
      let lastNode: string;
      if (outFrameCount === 1) {
        nodes.fx0 = {
          type: "draw.grid",
          x: 0,
          y: 0,
          rows: grids[0]!.rows,
          legend: grids[0]!.legend,
          height: 220,
        };
        lastNode = "fx0";
      } else {
        const layers: Array<{ in: string; visible: string }> = [];
        for (let i = 0; i < outFrameCount; i++) {
          const id = `frame${i}`;
          nodes[id] = {
            type: "draw.grid",
            x: 0,
            y: 0,
            rows: grids[i]!.rows,
            legend: grids[i]!.legend,
            height: 220,
          };
          layers.push({ in: id, visible: `eq(frame, ${i})` });
        }
        nodes.fxFrames = { type: "composite.layers", layers };
        lastNode = "fxFrames";
      }

      if (opts.outlineColor) {
        nodes.lined = {
          type: "pixel.outline",
          in: lastNode,
          mode: "selective",
          connectivity: 4,
          color: opts.outlineColor.startsWith("@") ? opts.outlineColor : styleRelPath ? "@ink" : opts.outlineColor,
          snapToPalette: true,
        };
        lastNode = "lined";
      }

      if (emissive) {
        nodes.glowed = {
          type: "pixel.glow",
          in: lastNode,
          ramp: "@fxGlow",
          radius: 1,
          intensity: 0.34,
          mode: "dither",
          minLuminance: 0.56,
          innerBoost: 0,
          surfaceTint: 0.12,
          snapToPalette: true,
          cleanOrphans: true,
        };
        lastNode = "glowed";
      }

      nodes.cleaned = {
        type: "pixel.cleanup",
        in: lastNode,
        removeOrphans: true,
        cleanDoubles: true,
      };
      nodes.out = {
        type: "output.sheet",
        in: "cleaned",
        ...(emissive ? { emissive: true } : {}),
      };
      if (outFrameCount > 1) {
        nodes.gif = { type: "output.gif", in: "cleaned", scale: 4 };
      }

      const doc: Record<string, unknown> = {
        version: 1,
        description: `${baseName} (${targetW}x${targetH} ${outFrameCount}F) — fxgraph ブリッジ取込${fxSpec ? ` (${fxSpec.description})` : ""}`,
        ...(styleRelPath ? { style: styleRelPath } : {}),
        canvas: {
          size: [targetW, targetH],
          frames: outFrameCount,
          fps: outFps,
          loop: fxSpec?.loop ?? outFrameCount > 1,
          tile: false,
          anchor: [Math.floor(targetW / 2), Math.floor(targetH / 2)],
        },
        palette: fullPalette,
        nodes,
      };

      const text = JSON.stringify(doc, null, 2) + "\n";
      return {
        graphText: text,
        width: targetW,
        height: targetH,
        frames: outFrameCount,
        colors: palNames.length,
        mode: "sheet",
        sheetUsed: resolvedSheet,
      };
    }

    // シート PNG が無い場合は fx.json のメタデータ＆カラートークンから pxgraph ネイティブ VFX テンプレートを生成
    const spec = fxSpec!;
    const [targetW, targetH] = opts.size ?? [32, 32];
    const outFrames = opts.frames ?? Math.min(spec.frames, 8);
    const outFps = opts.fps ?? Math.max(6, Math.min(18, spec.fps));

    const paramEntries: Record<string, unknown> = {};
    const rampStops: string[] = [];
    let colorIdx = 0;
    for (const [k, hex] of spec.colorParams) {
      const snapped = fixedPalette ? nearestPaletteHex(parseHexColor(hex) ?? [255, 255, 255, 255], fixedPalette) : hex;
      paramEntries[k] = { type: "color", value: snapped, label: `fxgraph ${k}` };
      rampStops.push(`$${k}`);
      colorIdx++;
    }
    if (colorIdx === 0) {
      const fallbackHex = fixedPalette?.[fixedPalette.length - 1] ?? "#ff9e3d";
      paramEntries.mainColor = { type: "color", value: fallbackHex, label: "VFX 基本色" };
      rampStops.push("darken($mainColor, 0.45)", "$mainColor", "lighten($mainColor, 0.35)");
    } else if (rampStops.length === 1) {
      const first = rampStops[0]!;
      rampStops.unshift(`darken(${first}, 0.42)`);
      rampStops.push(`lighten(${first}, 0.35)`);
    }

    const doc: Record<string, unknown> = {
      version: 1,
      description: `${baseName} (${targetW}x${targetH} ${outFrames}F) — fxgraph メタデータ変換 (${spec.description})`,
      ...(styleRelPath ? { style: styleRelPath } : {}),
      canvas: {
        size: [targetW, targetH],
        frames: outFrames,
        fps: outFps,
        loop: spec.loop,
        tile: false,
        anchor: [Math.floor(targetW / 2), Math.floor(targetH / 2)],
      },
      palette: {
        fxRamp: rampStops,
      },
      params: paramEntries,
      nodes: {
        fx: {
          type: "vfx.particles",
          preset: "burst",
          origin: [Math.floor(targetW / 2), Math.floor(targetH / 2)],
          spread: [Math.floor(targetW * 0.35), Math.floor(targetH * 0.35)],
          count: 14,
          size: 2,
          shape: "diamond",
          loop: spec.loop ? "true" : "false",
          ramp: "@fxRamp",
          seed: 7,
        },
        glowed: {
          type: "pixel.glow",
          in: "fx",
          ramp: "@fxRamp",
          radius: 1,
          intensity: 0.6,
          mode: "dither",
          snapToPalette: true,
          cleanOrphans: true,
        },
        out: { type: "output.sheet", in: "glowed", emissive: true },
        gif: { type: "output.gif", in: "glowed", scale: 4 },
      },
    };
    const text = JSON.stringify(doc, null, 2) + "\n";
    return {
      graphText: text,
      width: targetW,
      height: targetH,
      frames: outFrames,
      colors: rampStops.length,
      mode: "metadata",
    };
  } finally {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
}

// ============================================================
// `pxgraph sync-tokens` — pxgraph.style.json ⇔ fxgraph (*.fx.json) 双方向トークン同期
// ============================================================

export interface TokenSyncChange {
  param: string;
  from: string;
  to: string;
  sourceToken: string;
}

function lookupStyleToken(tokens: ResolvedStyleTokens, expr: string): string | null {
  const m = expr.match(/^([a-zA-Z0-9_-]+)\[(\d+)\]$/);
  if (m) {
    const ramp = tokens.ramps[m[1]!];
    const idx = Number(m[2]);
    return ramp?.[idx] ?? null;
  }
  if (tokens.colors[expr]) return tokens.colors[expr]!;
  const ramp = tokens.ramps[expr];
  if (ramp && ramp.length > 0) return ramp[Math.floor(ramp.length / 2)]!;
  return null;
}

/** `pxgraph.style.json` の色を `fx.json` の color params へ CST 最小差分で同期する。 */
export function syncStyleTokensToFx(
  stylePath: string,
  fxText: string,
  explicitMap: ReadonlyMap<string, string> = new Map(),
): { text: string; changes: TokenSyncChange[]; style: ResolvedStyleTokens } {
  const tokens = resolveStyleTokens(stylePath);
  const parsed = parseJson(fxText);
  if (parsed.issues.length > 0 || !isObj(parsed.value)) {
    throw new Error(`fx.json の構文エラー: ${parsed.issues[0]?.message ?? "オブジェクトが必要です"}`);
  }
  const root = parsed.value;
  if (!isObj(root.params)) {
    return { text: fxText, changes: [], style: tokens };
  }

  let updated = fxText;
  const changes: TokenSyncChange[] = [];

  for (const [paramName, rawDef] of Object.entries(root.params)) {
    if (!isObj(rawDef) || rawDef.type !== "color" || typeof rawDef.value !== "string") continue;
    const oldHex = rawDef.value;
    const oldRgba = parseHexColor(oldHex);
    if (!oldRgba) continue;

    let targetHex: string | null = null;
    let sourceToken = "nearest";

    const mappedExpr = explicitMap.get(paramName);
    if (mappedExpr) {
      targetHex = lookupStyleToken(tokens, mappedExpr);
      if (!targetHex) {
        throw new Error(`--map で指定されたスタイルトークン "${mappedExpr}" が見つかりません。`);
      }
      sourceToken = `@${mappedExpr}`;
    } else {
      // パラメータ名とスタイルキーの意味的マッチング（完全一致 -> 接頭辞一致 -> 最近傍スナップ）
      const stripped = paramName.replace(/Color$/i, "").toLowerCase();
      if (tokens.colors[paramName]) {
        targetHex = tokens.colors[paramName]!;
        sourceToken = `@${paramName}`;
      } else if (tokens.colors[stripped]) {
        targetHex = tokens.colors[stripped]!;
        sourceToken = `@${stripped}`;
      } else if (tokens.ramps[stripped]) {
        const r = tokens.ramps[stripped]!;
        targetHex = r[Math.min(r.length - 1, Math.floor(r.length * 0.6))]!;
        sourceToken = `@${stripped}`;
      } else {
        targetHex = nearestPaletteHex([oldRgba[0], oldRgba[1], oldRgba[2], 255], tokens.flatPalette);
        sourceToken = "nearest-master";
      }
    }

    if (targetHex && targetHex.toLowerCase() !== oldHex.toLowerCase()) {
      updated = patchJsonPath(updated, ["params", paramName, "value"], targetHex);
      changes.push({ param: paramName, from: oldHex, to: targetHex, sourceToken });
    }
  }

  return { text: updated, changes, style: tokens };
}

/** `fx.json` の color params を `pxgraph.style.json` の既存一致キーへ CST 最小差分で取り込む。 */
export function syncFxTokensToStyle(
  styleText: string,
  fxText: string,
): { text: string; changes: TokenSyncChange[] } {
  const sParsed = parseJson(styleText);
  const fParsed = parseJson(fxText);
  if (!isObj(sParsed.value) || !isObj(fParsed.value)) {
    throw new Error("スタイルまたは fx.json が JSON オブジェクトではありません。");
  }
  const sPalette = isObj(sParsed.value.palette) ? sParsed.value.palette : null;
  const fParams = isObj(fParsed.value.params) ? fParsed.value.params : null;
  if (!sPalette || !fParams) return { text: styleText, changes: [] };

  let updated = styleText;
  const changes: TokenSyncChange[] = [];

  for (const [paramName, rawDef] of Object.entries(fParams)) {
    if (!isObj(rawDef) || rawDef.type !== "color" || typeof rawDef.value !== "string") continue;
    const fxHex = rawDef.value;
    const stripped = paramName.replace(/Color$/i, "");
    const targetKey =
      typeof sPalette[paramName] === "string" && sPalette[paramName]!.startsWith("#")
        ? paramName
        : typeof sPalette[stripped] === "string" && sPalette[stripped]!.startsWith("#")
          ? stripped
          : null;
    if (!targetKey) continue;
    const prevHex = sPalette[targetKey] as string;
    if (prevHex.toLowerCase() !== fxHex.toLowerCase()) {
      updated = patchJsonPath(updated, ["palette", targetKey], fxHex);
      changes.push({ param: targetKey, from: prevHex, to: fxHex, sourceToken: `fx:$${paramName}` });
    }
  }

  return { text: updated, changes };
}

// ============================================================
// CLI サブコマンド: `import-fx` / `sync-tokens`
// ============================================================

export function cmdImportFx(args: string[]): number {
  let input: string | undefined;
  let outFile: string | undefined;
  let sheetPath: string | undefined;
  let renderFx = false;
  let size: [number, number] | undefined;
  let frames: number | undefined;
  let fps: number | undefined;
  let stylePath: string | undefined;
  let palettePreset: string | undefined;
  let maxColors = 8;
  let dither: DitherMode = "bayer4";
  let alphaThreshold = 96;
  let outlineColor: string | undefined;
  let emissive = true;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") outFile = args[++i];
    else if (a === "--sheet") sheetPath = args[++i];
    else if (a === "--render-fx") renderFx = true;
    else if (a === "--size") {
      const raw = args[++i] ?? "";
      const m = raw.match(/^(\d+)x(\d+)$/i);
      if (!m) {
        process.stderr.write("ERROR [E_CLI] --size: WxH 形式で指定してください。\n  修正方法: --size 32x32\n");
        return 1;
      }
      size = [Math.max(4, Number(m[1])), Math.max(4, Number(m[2]))];
    } else if (a === "--frames") frames = Math.max(1, Number(args[++i]) || 1);
    else if (a === "--fps") fps = Math.max(1, Number(args[++i]) || 10);
    else if (a === "--style") stylePath = args[++i];
    else if (a === "--palette") palettePreset = args[++i];
    else if (a === "--max-colors") maxColors = Math.max(2, Math.min(32, Number(args[++i]) || 8));
    else if (a === "--dither") {
      const d = args[++i];
      if (d !== "bayer4" && d !== "bayer2" && d !== "none") {
        process.stderr.write("ERROR [E_CLI] --dither: bayer4 / bayer2 / none のいずれかを指定してください。\n  修正方法: --dither bayer4\n");
        return 1;
      }
      dither = d;
    } else if (a === "--alpha-threshold") alphaThreshold = Math.max(16, Math.min(240, Number(args[++i]) || 96));
    else if (a === "--outline") outlineColor = args[++i];
    else if (a === "--no-emissive") emissive = false;
    else if (a === "--emissive") emissive = true;
    else if (!a.startsWith("-") && !input) input = a;
    else {
      process.stderr.write(`ERROR [E_CLI] import-fx: 不明な引数 "${a}" です。\n  修正方法: pxgraph import-fx <file.fx.json> --out out/vfx.px.json\n`);
      return 1;
    }
  }

  if (!input) {
    process.stderr.write(
      "ERROR [E_CLI] import-fx: fxgraph の *.fx.json またはシート PNG を指定してください。\n  修正方法: pxgraph import-fx ../fxgraph/examples/slash.fx.json --size 32x32 --out out/slash.px.json\n",
    );
    return 1;
  }
  if (!existsSync(input)) {
    process.stderr.write(`ERROR [E_IO] import-fx: 入力ファイル "${input}" が見つかりません。\n  修正方法: パスを確認する。\n`);
    return 1;
  }

  const base = basename(input).replace(/\.fx\.json$/i, "").replace(/\.sheet\.png$/i, "").replace(/\.(png|json)$/i, "");
  const dest = resolve(outFile ?? `out/${base}-fx.px.json`);

  try {
    const res = convertFxToPxGraph(input, {
      outFile: dest,
      sheetPath,
      renderFx,
      size,
      frames,
      fps,
      stylePath,
      palettePreset,
      maxColors,
      dither,
      alphaThreshold,
      outlineColor,
      emissive,
    });
    const styleBase = dirname(dest);
    const check = compileGraphText(res.graphText, {
      loadStyle: (rel) => {
        const full = resolve(styleBase, rel);
        if (!existsSync(full)) return { error: `見つかりません: ${full}` };
        return readFileSync(full, "utf8");
      },
    });
    if (!check.graph) {
      process.stderr.write(formatIssues(check.issues) + "\n");
      return 1;
    }
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, res.graphText, "utf8");
    process.stdout.write(
      `fxgraph をピクセル化取込しました (${res.mode}): ${dest} (${res.width}x${res.height}, ${res.frames}F, ${res.colors} 色${res.sheetUsed ? `, シート: ${basename(res.sheetUsed)}` : ""})\n`,
    );
    return 0;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_FXBRIDGE] import-fx: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 有効な *.fx.json または PNG シートを指定する。\n`,
    );
    return 1;
  }
}

export function cmdSyncTokens(args: string[]): number {
  let styleFile: string | undefined;
  let exportOut: string | undefined;
  let toFx: string | undefined;
  let fromFx: string | undefined;
  let write = false;
  const explicitMap = new Map<string, string>();

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--export") exportOut = args[++i];
    else if (a === "--to-fx") toFx = args[++i];
    else if (a === "--from-fx") fromFx = args[++i];
    else if (a === "--write") write = true;
    else if (a === "--map") {
      const raw = args[++i] ?? "";
      for (const pair of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
        const eq = pair.indexOf("=");
        if (eq <= 0) {
          process.stderr.write(`ERROR [E_CLI] --map: param=token 形式で指定してください（"${pair}"）。\n  修正方法: --map fireColor=glow[1],coreColor=glow[2]\n`);
          return 1;
        }
        explicitMap.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    } else if (!a.startsWith("-") && !styleFile) styleFile = a;
    else {
      process.stderr.write(`ERROR [E_CLI] sync-tokens: 不明な引数 "${a}" です。\n  修正方法: pxgraph sync-tokens examples/pxgraph.style.json --export out/tokens.json\n`);
      return 1;
    }
  }

  if (!styleFile) {
    process.stderr.write(
      "ERROR [E_CLI] sync-tokens: pxgraph.style.json を指定してください。\n  修正方法: pxgraph sync-tokens examples/pxgraph.style.json --to-fx target.fx.json --write\n",
    );
    return 1;
  }
  if (!existsSync(styleFile)) {
    process.stderr.write(`ERROR [E_IO] sync-tokens: スタイルファイル "${styleFile}" が見つかりません。\n  修正方法: パスを確認する。\n`);
    return 1;
  }
  if (!exportOut && !toFx && !fromFx) {
    process.stderr.write(
      "ERROR [E_CLI] sync-tokens: --export / --to-fx / --from-fx のいずれかを指定してください。\n  修正方法: --export out/color-tokens.json または --to-fx effect.fx.json\n",
    );
    return 1;
  }

  try {
    if (exportOut) {
      const tokens = resolveStyleTokens(styleFile);
      const dest = resolve(exportOut);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(
        dest,
        JSON.stringify(
          {
            version: 1,
            generator: "pxgraph",
            style: tokens.styleName,
            colors: tokens.colors,
            ramps: tokens.ramps,
            flatPalette: tokens.flatPalette,
          },
          null,
          2,
        ) + "\n",
        "utf8",
      );
      process.stdout.write(
        `カラートークンを書き出しました: ${dest} (${Object.keys(tokens.colors).length} 単色, ${Object.keys(tokens.ramps).length} ランプ, 計 ${tokens.flatPalette.length} 色)\n`,
      );
    }

    if (toFx) {
      if (!existsSync(toFx)) {
        process.stderr.write(`ERROR [E_IO] sync-tokens: 同期先 "${toFx}" が見つかりません。\n  修正方法: 有効な *.fx.json パスを指定する。\n`);
        return 1;
      }
      const res = syncStyleTokensToFx(styleFile, readFileSync(toFx, "utf8"), explicitMap);
      for (const ch of res.changes) {
        process.stdout.write(`  ${ch.param}: ${ch.from} -> ${ch.to} (${ch.sourceToken})\n`);
      }
      if (write && res.changes.length > 0) {
        writeFileSync(toFx, res.text, "utf8");
        process.stdout.write(`fxgraph トークン同期を書き込みました（CST 最小差分）: ${toFx} (${res.changes.length} 件)\n`);
      } else {
        process.stdout.write(
          res.changes.length > 0
            ? `同期候補 ${res.changes.length} 件（--write で ${toFx} へ適用）\n`
            : `同期済み（変更なし）: ${toFx}\n`,
        );
      }
    }

    if (fromFx) {
      if (!existsSync(fromFx)) {
        process.stderr.write(`ERROR [E_IO] sync-tokens: 同期元 "${fromFx}" が見つかりません。\n  修正方法: 有効な *.fx.json パスを指定する。\n`);
        return 1;
      }
      const res = syncFxTokensToStyle(readFileSync(styleFile, "utf8"), readFileSync(fromFx, "utf8"));
      for (const ch of res.changes) {
        process.stdout.write(`  palette.${ch.param}: ${ch.from} -> ${ch.to} (${ch.sourceToken})\n`);
      }
      if (write && res.changes.length > 0) {
        writeFileSync(styleFile, res.text, "utf8");
        process.stdout.write(`スタイルへ逆同期しました（CST 最小差分）: ${styleFile} (${res.changes.length} 件)\n`);
      } else {
        process.stdout.write(
          res.changes.length > 0
            ? `逆同期候補 ${res.changes.length} 件（--write で ${styleFile} へ適用）\n`
            : `同期済み（変更なし）: ${styleFile}\n`,
        );
      }
    }

    return 0;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_FXBRIDGE] sync-tokens: ${err instanceof Error ? err.message : String(err)}\n  修正方法: スタイル JSON と fx.json の内容を確認する。\n`,
    );
    return 1;
  }
}
