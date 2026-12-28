// Phase 29: AI 生成画像（Nano Banana 3 等）→ 整数グリッドドット絵コンパイラ（純粋 TS・完全決定的）。
// 自動グリッド周期検出（ミクセル除去）・スマート背景除去＆半透明フリンジ浄化・
// マルチフレーム自動スライス＆足元アンカー安定化・OKLCH パレットロック量子化・
// 構造化 *.px.json / パララックス *.scene.px.json 自動生成を担う。

import {
  colorLuma,
  formatHexColor,
  oklchToRgb,
  parseHexColor,
  rgbToOklab,
  rgbToOklch,
} from "../graph/color";
import { PALETTE_PRESETS } from "../graph/palettes";
import type { DecodedImage, Rgba } from "../graph/types";
import { PixelBuffer, ditherThreshold, type DitherMode } from "./buffer";

export const PIXELIZE_SAMPLE_MODES = ["edgeAware", "mode", "medoid"] as const;
export type PixelizeSampleMode = (typeof PIXELIZE_SAMPLE_MODES)[number];

export const PIXELIZE_BG_MODES = ["none", "auto", "chroma", "checker"] as const;
export type PixelizeBgMode = (typeof PIXELIZE_BG_MODES)[number];

export const PIXELIZE_STABILIZE_MODES = ["none", "foot", "center"] as const;
export type PixelizeStabilizeMode = (typeof PIXELIZE_STABILIZE_MODES)[number];

export const PIXELIZE_FIT_MODES = ["stretch", "contain"] as const;
export type PixelizeFitMode = (typeof PIXELIZE_FIT_MODES)[number];

export const PIXELIZE_PALETTE_MODES = [
  "none",
  "auto",
  "graph",
  "pico8",
  "sweetie16",
  "gameboy",
  "endesga32",
  "nes",
  "apollo",
] as const;
export type PixelizePaletteMode = (typeof PIXELIZE_PALETTE_MODES)[number];

export interface GridDetectionResult {
  pitchX: number;
  pitchY: number;
  confidence: number;
  estimatedWidth: number;
  estimatedHeight: number;
}

export interface PixelizeOptions {
  /** 出力幅（0 または省略で自動グリッド推定）。 */
  targetWidth?: number;
  /** 出力高さ（0 または省略で自動グリッド推定）。 */
  targetHeight?: number;
  /** セルサンプリング方式（既定 "edgeAware"）。 */
  sampleMode?: PixelizeSampleMode;
  /** 背景自動除去（既定 "auto"）。 */
  removeBg?: PixelizeBgMode;
  /** 半透明境界の 2 値化閾値（1..254、既定 128）。 */
  alphaThreshold?: number;
  /** 背景除去の RGB 距離許容値（既定 28）。 */
  bgTolerance?: number;
  /** 0 で無制限、>0 で OKLCH k-means++ 自動減色（パレット固定未指定時）。 */
  maxColors?: number;
  /** パレットプリセット名（endesga32 / pico8 等）または "none" / "auto"。 */
  palettePreset?: string;
  /** 外部パレット HEX 配列（指定時は最優先でパレットロック）。 */
  paletteHexes?: readonly string[];
  /** パレット量子化時の秩序ディザ（既定 "none"）。 */
  dither?: DitherMode;
  /** 孤立 1px ノイズ自動掃除（既定 true）。 */
  cleanOrphans?: boolean;
  /** スプライトシートの横コマ数（既定 1）。 */
  cellCols?: number;
  /** スプライトシートの縦コマ数（既定 1）。 */
  cellRows?: number;
  /** マルチフレーム時の位置ブレ安定化（既定 "none"）。 */
  stabilize?: PixelizeStabilizeMode;
  /** アスペクト比の収め方（"stretch"=全面伸縮［既定］ / "contain"=比率維持で中央配置）。 */
  fitMode?: PixelizeFitMode;
  /** true で透過余白をトリミングしてからサンプリング（fitMode="contain" かつ非タイル時は既定 true）。 */
  trim?: boolean;
  /** fitMode="contain" 時の外周安全余白（px。--selout 付与時は 1px 確保して端切れを防止）。 */
  marginPx?: number;
  /** true で非シームレス画像に決定論的な上下左右トロイダル継ぎ目合成を適用する。 */
  tileable?: boolean;
}

export interface FrameShift {
  frame: number;
  dx: number;
  dy: number;
}

export interface PixelizeStats {
  sourceWidth: number;
  sourceHeight: number;
  targetWidth: number;
  targetHeight: number;
  frameCount: number;
  detectedPitchX: number;
  detectedPitchY: number;
  gridConfidence: number;
  bgDetected: "transparent" | "solid" | "chroma" | "checker" | "none";
  semiAlphaRemoved: number;
  orphansCleaned: number;
  sourceColors: number;
  outputColors: number;
  shifts: FrameShift[];
}

export interface PixelizeResult {
  frames: PixelBuffer[];
  paletteHexes: string[];
  stats: PixelizeStats;
}

interface LabColor {
  L: number;
  a: number;
  b: number;
  rgba: Rgba;
  hex: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function labDistSq(l1: number, a1: number, b1: number, l2: number, a2: number, b2: number): number {
  const dL = l1 - l2;
  const da = a1 - a2;
  const db = b1 - b2;
  return dL * dL + da * da + db * db;
}

function rgbDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11);
}

function countUniqueOpaqueColors(rgba: Uint8Array): number {
  const set = new Set<number>();
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3]! >= 128) {
      set.add((rgba[i]! << 16) | (rgba[i + 1]! << 8) | rgba[i + 2]!);
    }
  }
  return set.size;
}

/** 画像の X / Y 勾配エネルギープロファイルを算出する。 */
function computeEdgeProfiles(img: DecodedImage): { ex: Float64Array; ey: Float64Array } {
  const { width: w, height: h, rgba } = img;
  const ex = new Float64Array(w);
  const ey = new Float64Array(h);
  const stepY = Math.max(1, Math.floor(h / 192));
  const stepX = Math.max(1, Math.floor(w / 192));

  let cntY = 0;
  for (let y = 0; y < h; y += stepY) {
    cntY++;
    const row = y * w;
    for (let x = 1; x < w; x++) {
      const p1 = (row + x) * 4;
      const p0 = p1 - 4;
      const diff =
        Math.abs(rgba[p1]! - rgba[p0]!) +
        Math.abs(rgba[p1 + 1]! - rgba[p0 + 1]!) +
        Math.abs(rgba[p1 + 2]! - rgba[p0 + 2]!) +
        Math.abs(rgba[p1 + 3]! - rgba[p0 + 3]!) * 1.5;
      ex[x]! += diff;
    }
  }
  if (cntY > 0) {
    for (let x = 0; x < w; x++) ex[x]! /= cntY;
  }

  let cntX = 0;
  for (let x = 0; x < w; x += stepX) {
    cntX++;
    for (let y = 1; y < h; y++) {
      const p1 = (y * w + x) * 4;
      const p0 = ((y - 1) * w + x) * 4;
      const diff =
        Math.abs(rgba[p1]! - rgba[p0]!) +
        Math.abs(rgba[p1 + 1]! - rgba[p0 + 1]!) +
        Math.abs(rgba[p1 + 2]! - rgba[p0 + 2]!) +
        Math.abs(rgba[p1 + 3]! - rgba[p0 + 3]!) * 1.5;
      ey[y]! += diff;
    }
  }
  if (cntX > 0) {
    for (let y = 0; y < h; y++) ey[y]! /= cntX;
  }

  return { ex, ey };
}

function detectAxisPitch(profile: Float64Array, len: number): { pitch: number; confidence: number } {
  if (len < 16) return { pitch: 1, confidence: 0 };
  let sum = 0;
  for (let i = 1; i < len; i++) sum += profile[i]!;
  const mean = sum / Math.max(1, len - 1);
  if (mean < 0.5) return { pitch: 1, confidence: 0 };

  // ±1px のミクセル揺らぎやブラー広がりを吸収しつつ真のエッジ位置を評価するピークプロファイル
  const peak = new Float64Array(len);
  for (let i = 1; i < len; i++) {
    const prev = i > 1 ? profile[i - 1]! : 0;
    const cur = profile[i]!;
    const next = i + 1 < len ? profile[i + 1]! : 0;
    peak[i] = Math.max(cur, prev * 0.85, next * 0.85);
  }
  let peakSum = 0;
  for (let i = 1; i < len; i++) peakSum += peak[i]!;
  const peakBaseMean = peakSum / Math.max(1, len - 1);

  const evalPitch = (p: number): { phase: number; meanVal: number; ratio: number } => {
    let bestPhase = 0;
    let bestPhaseMean = 0;
    for (let ph = 0; ph < p; ph++) {
      let s = 0;
      let c = 0;
      for (let x = ph === 0 ? p : ph; x < len; x += p) {
        s += peak[x]!;
        c++;
      }
      if (c >= 4) {
        const m = s / c;
        if (m > bestPhaseMean) {
          bestPhaseMean = m;
          bestPhase = ph;
        }
      }
    }
    return { phase: bestPhase, meanVal: bestPhaseMean, ratio: bestPhaseMean / (peakBaseMean + 1e-6) };
  };

  const maxPitch = Math.min(48, Math.floor(len / 8));
  let bestPitch = 1;
  let bestPhase = 0;
  let bestScore = 1.05;
  let bestRatio = 1.0;

  for (let p = 2; p <= maxPitch; p++) {
    const ev = evalPitch(p);
    const score = ev.ratio * (1 - 0.012 * p);
    if (score > bestScore) {
      bestScore = score;
      bestPitch = p;
      bestPhase = ev.phase;
      bestRatio = ev.ratio;
    }
  }

  // 高調波（2倍・3倍ピッチ）誤検出防止：約数ピッチの奇数/非倍数ラインにも強いエッジが乗っていれば基本周期へ折りたたむ
  let collapsed = true;
  while (collapsed && bestPitch >= 4) {
    collapsed = false;
    for (const div of [2, 3]) {
      if (bestPitch % div !== 0) continue;
      const sub = bestPitch / div;
      if (sub < 2) continue;
      const subPhase = bestPhase % sub;
      let evenSum = 0;
      let evenCnt = 0;
      let oddSum = 0;
      let oddCnt = 0;
      let stepIdx = 0;
      for (let x = subPhase === 0 ? sub : subPhase; x < len; x += sub) {
        const isMajor = (x - bestPhase + bestPitch * 1000) % bestPitch === 0;
        if (isMajor) {
          evenSum += peak[x]!;
          evenCnt++;
        } else {
          oddSum += peak[x]!;
          oddCnt++;
        }
        stepIdx++;
      }
      void stepIdx;
      const evenMean = evenCnt > 0 ? evenSum / evenCnt : 0;
      const oddMean = oddCnt > 0 ? oddSum / oddCnt : 0;
      // 非倍数ラインにも平均以上の明瞭なエッジがあるなら bestPitch は高調波 → 基本周期 sub を採用
      if (oddCnt >= 4 && oddMean >= peakBaseMean * 1.12 && oddMean >= evenMean * 0.55) {
        const subEv = evalPitch(sub);
        bestPitch = sub;
        bestPhase = subEv.phase;
        bestRatio = subEv.ratio;
        collapsed = true;
        break;
      }
    }
  }

  const confidence = clamp((bestRatio - 1.12) / 1.8, 0, 1);
  if (confidence < 0.1) return { pitch: 1, confidence: 0 };
  return { pitch: bestPitch, confidence };
}

/** AI 生成高解像度画像から論理ピクセル格子ピッチ（ミクセル除去用）を自動推定する。 */
export function detectPixelGrid(img: DecodedImage): GridDetectionResult {
  const { ex, ey } = computeEdgeProfiles(img);
  const dx = detectAxisPitch(ex, img.width);
  const dy = detectAxisPitch(ey, img.height);

  // X と Y が近いピッチ（±15%）なら正方形ドットとして統合し安定化
  let pitchX = dx.pitch;
  let pitchY = dy.pitch;
  let confidence = (dx.confidence + dy.confidence) * 0.5;
  if (pitchX > 1 && pitchY > 1) {
    const lo = Math.min(pitchX, pitchY);
    const hi = Math.max(pitchX, pitchY);
    const ratio = hi / lo;
    const loConf = pitchX <= pitchY ? dx.confidence : dy.confidence;
    if (ratio <= 1.2) {
      const unified = dx.confidence >= dy.confidence ? pitchX : pitchY;
      pitchX = unified;
      pitchY = unified;
    } else if ((hi === lo * 2 || hi === lo * 3) && loConf >= 0.22) {
      // 片軸のみ 2倍/3倍高調波へ跳ねた場合、正方形ピクセル仮定で基本周期へ統合する
      pitchX = lo;
      pitchY = lo;
    }
  } else if (pitchX > 1 && pitchY === 1 && dx.confidence >= 0.3) {
    pitchY = pitchX;
    confidence = dx.confidence * 0.85;
  } else if (pitchY > 1 && pitchX === 1 && dy.confidence >= 0.3) {
    pitchX = pitchY;
    confidence = dy.confidence * 0.85;
  }

  const estW = Math.max(4, Math.min(256, Math.round(img.width / Math.max(1, pitchX))));
  const estH = Math.max(4, Math.min(256, Math.round(img.height / Math.max(1, pitchY))));
  return {
    pitchX,
    pitchY,
    confidence: Math.round(confidence * 1000) / 1000,
    estimatedWidth: estW,
    estimatedHeight: estH,
  };
}

/** 均一分割線に対して勾配ピークへ ±22% 適応スナップし、非均一ミクセルのドリフトを吸収する。 */
function buildAdaptiveCuts(profile: Float64Array, srcLen: number, dstLen: number): Int32Array {
  const cuts = new Int32Array(dstLen + 1);
  cuts[0] = 0;
  cuts[dstLen] = srcLen;
  if (dstLen <= 1) return cuts;

  const step = srcLen / dstLen;
  let mean = 0;
  for (let i = 1; i < srcLen; i++) mean += profile[i]!;
  mean /= Math.max(1, srcLen - 1);

  const searchR = step >= 3.5 ? Math.max(1, Math.floor(step * 0.22)) : 0;

  for (let i = 1; i < dstLen; i++) {
    const nominal = Math.round(i * step);
    let best = nominal;
    if (searchR > 0 && mean > 0.5) {
      let bestVal = profile[clamp(nominal, 1, srcLen - 1)]!;
      const lo = Math.max(cuts[i - 1]! + 1, nominal - searchR);
      const hi = Math.min(srcLen - (dstLen - i), nominal + searchR);
      for (let x = lo; x <= hi; x++) {
        const v = profile[x]!;
        if (v > bestVal * 1.12 && v > mean * 1.35) {
          bestVal = v;
          best = x;
        }
      }
    }
    cuts[i] = clamp(best, cuts[i - 1]! + 1, Math.max(cuts[i - 1]! + 1, srcLen - (dstLen - i)));
  }
  return cuts;
}

interface BgCleanResult {
  image: DecodedImage;
  bgDetected: "transparent" | "solid" | "chroma" | "checker" | "none";
  semiAlphaRemoved: number;
}

function isStrongChromaGreen(r: number, g: number, b: number): boolean {
  return g >= 175 && r <= 110 && b <= 110 && g - Math.max(r, b) >= 75;
}

function isStrongChromaMagenta(r: number, g: number, b: number): boolean {
  return r >= 175 && b >= 175 && g <= 110 && Math.min(r, b) - g >= 75;
}

/** 背景自動除去（透過フリンジ浄化・単色/クロマキー・偽市松模様除去）を純粋 CPU で実行する。 */
export function removeBackgroundAndFringe(
  img: DecodedImage,
  mode: PixelizeBgMode = "auto",
  alphaThreshold = 128,
  bgTolerance = 28,
): BgCleanResult {
  const { width: w, height: h } = img;
  const rgba = new Uint8Array(img.rgba);
  const total = w * h;

  let transparentCount = 0;
  let semiAlphaCount = 0;
  for (let i = 0; i < total; i++) {
    const a = rgba[i * 4 + 3]!;
    if (a === 0) transparentCount++;
    else if (a < 255) semiAlphaCount++;
  }

  // 1. すでに透過背景を持つ場合（Nano Banana 3 ネイティブ透過カットアウト等）
  const hasNativeAlpha = transparentCount > total * 0.03;
  if (mode === "none") {
    let removed = 0;
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const a = rgba[p + 3]!;
      if (a > 0 && a < 255) {
        removed++;
        if (a < alphaThreshold) {
          rgba[p] = 0;
          rgba[p + 1] = 0;
          rgba[p + 2] = 0;
          rgba[p + 3] = 0;
        } else {
          rgba[p + 3] = 255;
        }
      }
    }
    return {
      image: { width: w, height: h, rgba },
      bgDetected: hasNativeAlpha ? "transparent" : "none",
      semiAlphaRemoved: removed,
    };
  }

  if (hasNativeAlpha && mode === "auto") {
    // 透過端の半透明フリンジを硬質2値化し、色滲みを取り除く
    let removed = 0;
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const a = rgba[p + 3]!;
      if (a > 0 && a < 255) {
        removed++;
        if (a < alphaThreshold) {
          rgba[p] = 0;
          rgba[p + 1] = 0;
          rgba[p + 2] = 0;
          rgba[p + 3] = 0;
        } else {
          rgba[p + 3] = 255;
        }
      }
    }
    return {
      image: { width: w, height: h, rgba },
      bgDetected: "transparent",
      semiAlphaRemoved: removed,
    };
  }

  // 2. 外周ピクセルの色分布を分析して背景色（単色 / クロマキー / 偽市松模様）を特定
  const borderBuckets = new Map<number, { rSum: number; gSum: number; bSum: number; count: number }>();
  let borderTotal = 0;
  const addBorder = (x: number, y: number) => {
    const p = (y * w + x) * 4;
    if (rgba[p + 3]! < alphaThreshold) return;
    const r = rgba[p]!;
    const g = rgba[p + 1]!;
    const b = rgba[p + 2]!;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const prev = borderBuckets.get(key);
    if (prev) {
      prev.rSum += r;
      prev.gSum += g;
      prev.bSum += b;
      prev.count++;
    } else {
      borderBuckets.set(key, { rSum: r, gSum: g, bSum: b, count: 1 });
    }
    borderTotal++;
  };

  for (let x = 0; x < w; x++) {
    addBorder(x, 0);
    if (h > 1) addBorder(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    addBorder(0, y);
    if (w > 1) addBorder(w - 1, y);
  }

  const sorted = [...borderBuckets.values()]
    .map((b) => ({
      r: Math.round(b.rSum / b.count),
      g: Math.round(b.gSum / b.count),
      b: Math.round(b.bSum / b.count),
      count: b.count,
    }))
    .sort((a, b) => b.count - a.count);

  const bgColors: Array<[number, number, number]> = [];
  let bgDetected: "transparent" | "solid" | "chroma" | "checker" | "none" = "none";

  if (sorted.length >= 2 && (mode === "checker" || mode === "auto")) {
    const c0 = sorted[0]!;
    const c1 = sorted[1]!;
    const [L0, C0] = rgbToOklch(c0.r, c0.g, c0.b);
    const [L1, C1] = rgbToOklch(c1.r, c1.g, c1.b);
    const combinedRatio = (c0.count + c1.count) / Math.max(1, borderTotal);
    const bothNeutralLight = C0 < 0.045 && C1 < 0.045 && L0 >= 0.45 && L1 >= 0.45 && Math.abs(L0 - L1) >= 0.05;
    if ((mode === "checker" && combinedRatio >= 0.4) || (mode === "auto" && bothNeutralLight && combinedRatio >= 0.65)) {
      bgColors.push([c0.r, c0.g, c0.b], [c1.r, c1.g, c1.b]);
      bgDetected = "checker";
    }
  }

  if (bgColors.length === 0 && sorted.length >= 1) {
    const top = sorted[0]!;
    const ratio = top.count / Math.max(1, borderTotal);
    const chroma = isStrongChromaGreen(top.r, top.g, top.b) || isStrongChromaMagenta(top.r, top.g, top.b);
    if (mode === "chroma" || (mode === "auto" && (chroma ? ratio >= 0.35 : ratio >= 0.55))) {
      bgColors.push([top.r, top.g, top.b]);
      bgDetected = chroma ? "chroma" : "solid";
    }
  }

  if (bgColors.length > 0) {
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const chromaGreenKey = bgDetected === "chroma" && isStrongChromaGreen(bgColors[0]![0], bgColors[0]![1], bgColors[0]![2]);
    const chromaMagentaKey = bgDetected === "chroma" && isStrongChromaMagenta(bgColors[0]![0], bgColors[0]![1], bgColors[0]![2]);

    const matchesBg = (p: number, tol: number): boolean => {
      const a = rgba[p + 3]!;
      if (a < alphaThreshold) return true;
      const r = rgba[p]!;
      const g = rgba[p + 1]!;
      const b = rgba[p + 2]!;
      for (const [br, bg, bb] of bgColors) {
        if (rgbDist(r, g, b, br, bg, bb) <= tol) return true;
      }
      // クロマキー上に落ちた半透明暗影（純緑/純マゼンタの暗色化）も背景として除去
      if (chromaGreenKey && g >= 58 && r <= 44 && b <= 44 && g - Math.max(r, b) >= 44) return true;
      if (chromaMagentaKey && r >= 58 && b >= 58 && g <= 44 && Math.min(r, b) - g >= 44) return true;
      return false;
    };

    const tryEnqueue = (x: number, y: number) => {
      const idx = y * w + x;
      if (visited[idx]!) return;
      if (matchesBg(idx * 4, bgTolerance)) {
        visited[idx] = 1;
        queue[tail++] = idx;
      }
    };

    for (let x = 0; x < w; x++) {
      tryEnqueue(x, 0);
      if (h > 1) tryEnqueue(x, h - 1);
    }
    for (let y = 1; y < h - 1; y++) {
      tryEnqueue(0, y);
      if (w > 1) tryEnqueue(w - 1, y);
    }

    while (head < tail) {
      const idx = queue[head++]!;
      const x = idx % w;
      const y = (idx - x) / w;
      const p = idx * 4;
      rgba[p] = 0;
      rgba[p + 1] = 0;
      rgba[p + 2] = 0;
      rgba[p + 3] = 0;
      if (x > 0) tryEnqueue(x - 1, y);
      if (x + 1 < w) tryEnqueue(x + 1, y);
      if (y > 0) tryEnqueue(x, y - 1);
      if (y + 1 < h) tryEnqueue(x, y + 1);
    }

    // 強いクロマキー（純緑/マゼンタ）の場合は脚の間など閉領域の内部穴も除去
    if (bgDetected === "chroma") {
      const [br, bg, bb] = bgColors[0]!;
      const innerTol = Math.max(12, bgTolerance * 0.85);
      for (let i = 0; i < total; i++) {
        const p = i * 4;
        if (rgba[p + 3]! === 0) continue;
        if (rgbDist(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!, br, bg, bb) <= innerTol) {
          rgba[p] = 0;
          rgba[p + 1] = 0;
          rgba[p + 2] = 0;
          rgba[p + 3] = 0;
        }
      }
      // 透過隣接 1px のグリーン/マゼンタ色被り（カラースピル）を抑制
      const greenKey = isStrongChromaGreen(br, bg, bb);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = (y * w + x) * 4;
          if (rgba[p + 3]! === 0) continue;
          const adjTrans =
            (x > 0 && rgba[p - 4 + 3]! === 0) ||
            (x + 1 < w && rgba[p + 4 + 3]! === 0) ||
            (y > 0 && rgba[p - w * 4 + 3]! === 0) ||
            (y + 1 < h && rgba[p + w * 4 + 3]! === 0);
          if (!adjTrans) continue;
          if (greenKey && rgba[p + 1]! > Math.max(rgba[p]!, rgba[p + 2]!) + 20) {
            rgba[p + 1] = clampByte(Math.max(rgba[p]!, rgba[p + 2]!) + 6);
          }
        }
      }
    }
  }

  // 最終アルファ 2 値化（半透明ゼロを完全保証）
  let removed = semiAlphaCount;
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const a = rgba[p + 3]!;
    if (a > 0 && a < 255) {
      if (a < alphaThreshold) {
        rgba[p] = 0;
        rgba[p + 1] = 0;
        rgba[p + 2] = 0;
        rgba[p + 3] = 0;
      } else {
        rgba[p + 3] = 255;
      }
    }
  }

  return {
    image: { width: w, height: h, rgba },
    bgDetected,
    semiAlphaRemoved: removed,
  };
}

/** 1 セル領域からドット絵 1 画素をサンプリングする（edgeAware / mode / medoid）。 */
function sampleCellRgba(
  img: DecodedImage,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  sampleMode: PixelizeSampleMode,
  minOpaqueRatio = 0.42,
): Rgba | null {
  const { width: w, rgba } = img;
  const cw = Math.max(1, x1 - x0);
  const ch = Math.max(1, y1 - y0);

  // edgeAware: セルが 4px 以上あれば外縁 1px（アンチエイリアス遷移帯）を除いた内側コアから優先サンプリング
  const padX = sampleMode === "edgeAware" && cw >= 4 ? Math.max(1, Math.floor(cw * 0.18)) : 0;
  const padY = sampleMode === "edgeAware" && ch >= 4 ? Math.max(1, Math.floor(ch * 0.18)) : 0;

  let totalArea = 0;
  let opaqueArea = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      totalArea++;
      if (rgba[(y * w + x) * 4 + 3]! >= 128) opaqueArea++;
    }
  }
  if (opaqueArea === 0 || opaqueArea / totalArea < minOpaqueRatio) return null;

  const sx0 = x0 + padX;
  const sx1 = Math.max(sx0 + 1, x1 - padX);
  const sy0 = y0 + padY;
  const sy1 = Math.max(sy0 + 1, y1 - padY);

  const samples: Array<[number, number, number]> = [];
  const collectRegion = (rx0: number, rx1: number, ry0: number, ry1: number) => {
    const stepX = Math.max(1, Math.floor((rx1 - rx0) / 8));
    const stepY = Math.max(1, Math.floor((ry1 - ry0) / 8));
    for (let y = ry0; y < ry1; y += stepY) {
      for (let x = rx0; x < rx1; x += stepX) {
        const p = (y * w + x) * 4;
        if (rgba[p + 3]! >= 128) {
          samples.push([rgba[p]!, rgba[p + 1]!, rgba[p + 2]!]);
        }
      }
    }
  };

  collectRegion(sx0, sx1, sy0, sy1);
  if (samples.length === 0) collectRegion(x0, x1, y0, y1);
  if (samples.length === 0) return null;
  if (samples.length === 1) return [samples[0]![0], samples[0]![1], samples[0]![2], 255];

  if (sampleMode === "mode") {
    const bins = new Map<number, { r: number; g: number; b: number; count: number }>();
    let best: { r: number; g: number; b: number; count: number } | null = null;
    for (const [r, g, b] of samples) {
      const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const cur = bins.get(k);
      if (cur) {
        cur.r += r;
        cur.g += g;
        cur.b += b;
        cur.count++;
        if (!best || cur.count > best.count) best = cur;
      } else {
        const entry = { r, g, b, count: 1 };
        bins.set(k, entry);
        if (!best) best = entry;
      }
    }
    if (best) {
      return [Math.round(best.r / best.count), Math.round(best.g / best.count), Math.round(best.b / best.count), 255];
    }
  }

  // medoid / edgeAware: 内側サンプルの中で他の全サンプルへの知覚距離総和が最小の代表画素を採用
  // （ぼかし平均による色濁りゼロ・実在する鮮明な色のみを抽出）
  const labs = samples.map(([r, g, b]) => rgbToOklab(r, g, b));
  let bestIdx = 0;
  let bestCost = Infinity;
  for (let i = 0; i < labs.length; i++) {
    const [li, ai, bi] = labs[i]!;
    let cost = 0;
    for (let j = 0; j < labs.length; j++) {
      if (i === j) continue;
      const [lj, aj, bj] = labs[j]!;
      cost += labDistSq(li, ai, bi, lj, aj, bj);
    }
    if (cost < bestCost) {
      bestCost = cost;
      bestIdx = i;
    }
  }
  const win = samples[bestIdx]!;
  return [win[0], win[1], win[2], 255];
}

/** 決定的 OKLab k-means++ で画像群から代表的な N 色パレットを抽出する。 */
export function extractOklchPalette(buffers: readonly PixelBuffer[], maxColors: number): string[] {
  const counts = new Map<number, { rgba: Rgba; count: number; lab: [number, number, number] }>();
  for (const buf of buffers) {
    for (let i = 0; i < buf.rgba.length; i += 4) {
      if (buf.rgba[i + 3]! < 128) continue;
      const r = buf.rgba[i]!;
      const g = buf.rgba[i + 1]!;
      const b = buf.rgba[i + 2]!;
      const k = (r << 16) | (g << 8) | b;
      const prev = counts.get(k);
      if (prev) prev.count++;
      else counts.set(k, { rgba: [r, g, b, 255], count: 1, lab: rgbToOklab(r, g, b) });
    }
  }

  const samples = [...counts.values()].sort(
    (a, b) => b.count - a.count || colorLuma(a.rgba) - colorLuma(b.rgba),
  );
  if (samples.length === 0) return [];
  if (samples.length <= maxColors) {
    return samples
      .map((s) => s.rgba)
      .sort((a, b) => colorLuma(a) - colorLuma(b))
      .map((c) => formatHexColor(c));
  }

  // 決定的シード選定: 最頻色から開始し、以降 OKLab 距離² × sqrt(出現数) 最大の点を順に選ぶ
  const centroids: Array<[number, number, number]> = [samples[0]!.lab];
  while (centroids.length < maxColors) {
    let bestIdx = 0;
    let bestScore = -1;
    for (let i = 0; i < samples.length; i++) {
      const [L, a, b] = samples[i]!.lab;
      let minD = Infinity;
      for (const [cL, ca, cb] of centroids) {
        const d = labDistSq(L, a, b, cL, ca, cb);
        if (d < minD) minD = d;
      }
      const score = minD * Math.pow(samples[i]!.count, 0.35);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    centroids.push([...samples[bestIdx]!.lab]);
  }

  // 10 反復の重み付き OKLab k-means
  const assign = new Int32Array(samples.length);
  for (let iter = 0; iter < 10; iter++) {
    let changed = false;
    for (let i = 0; i < samples.length; i++) {
      const [L, a, b] = samples[i]!.lab;
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const [cL, ca, cb] = centroids[c]!;
        const d = labDistSq(L, a, b, cL, ca, cb);
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      if (assign[i] !== bestC) {
        assign[i] = bestC;
        changed = true;
      }
    }
    if (!changed && iter > 0) break;

    const sums = centroids.map(() => [0, 0, 0, 0] as [number, number, number, number]);
    for (let i = 0; i < samples.length; i++) {
      const c = assign[i]!;
      const w = samples[i]!.count;
      const [L, a, b] = samples[i]!.lab;
      const s = sums[c]!;
      s[0] += L * w;
      s[1] += a * w;
      s[2] += b * w;
      s[3] += w;
    }
    for (let c = 0; c < centroids.length; c++) {
      const s = sums[c]!;
      if (s[3] > 0) {
        centroids[c] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]];
      }
    }
  }

  // 各クラスタのセントロイドに最も近い実色（または OKLCH→sRGB 復元色）をパレット化
  const outHexes = new Set<string>();
  const outRgbas: Rgba[] = [];
  for (let c = 0; c < centroids.length; c++) {
    const [cL, ca, cb] = centroids[c]!;
    const C = Math.hypot(ca, cb);
    const H = ((Math.atan2(cb, ca) * 180) / Math.PI + 360) % 360;
    const [r, g, b] = oklchToRgb(cL, C, H);
    const col: Rgba = [r, g, b, 255];
    const hex = formatHexColor(col);
    if (!outHexes.has(hex)) {
      outHexes.add(hex);
      outRgbas.push(col);
    }
  }
  outRgbas.sort((a, b) => colorLuma(a) - colorLuma(b));
  return outRgbas.map((c) => formatHexColor(c));
}

/** PixelBuffer を指定パレットへ OKLab 知覚距離＋任意秩序ディザで量子化する。 */
export function quantizeBufferToPalette(
  buf: PixelBuffer,
  paletteHexes: readonly string[],
  dither: DitherMode = "none",
): void {
  const pal: LabColor[] = [];
  for (const hex of paletteHexes) {
    const parsed = parseHexColor(hex);
    if (!parsed || parsed[3] === 0) continue;
    const [L, a, b] = rgbToOklab(parsed[0], parsed[1], parsed[2]);
    pal.push({ L, a, b, rgba: [parsed[0], parsed[1], parsed[2], 255], hex: formatHexColor([parsed[0], parsed[1], parsed[2], 255]) });
  }
  if (pal.length === 0) return;

  const w = buf.width;
  const h = buf.height;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p = idx * 4;
      if (buf.rgba[p + 3]! === 0) continue;
      const [L, a, b] = rgbToOklab(buf.rgba[p]!, buf.rgba[p + 1]!, buf.rgba[p + 2]!);

      let best1 = 0;
      let dist1 = Infinity;
      let best2 = 0;
      let dist2 = Infinity;
      for (let i = 0; i < pal.length; i++) {
        const c = pal[i]!;
        const d = labDistSq(L, a, b, c.L, c.a, c.b);
        if (d < dist1) {
          dist2 = dist1;
          best2 = best1;
          dist1 = d;
          best1 = i;
        } else if (d < dist2) {
          dist2 = d;
          best2 = i;
        }
      }

      let chosen = pal[best1]!;
      if (dither !== "none" && pal.length >= 2 && dist1 > 0.00025 && dist2 < Infinity) {
        const s1 = Math.sqrt(dist1);
        const s2 = Math.sqrt(dist2);
        const u = s1 / (s1 + s2); // 0 (exact best1) .. 0.5 (midpoint)
        const thr = 0.5 + ditherThreshold(dither, x, y);
        if (u * 2 > thr) {
          chosen = pal[best2]!;
        }
      }

      buf.rgba[p] = chosen.rgba[0];
      buf.rgba[p + 1] = chosen.rgba[1];
      buf.rgba[p + 2] = chosen.rgba[2];
      buf.rgba[p + 3] = 255;
      buf.heightMap[idx] = Math.max(40, Math.min(240, Math.round(colorLuma(chosen.rgba) * 200 + 40)));
    }
  }
}

/** 孤立した 1px ゴミ画素を除去する（意図的な高コントラスト瞳ハイライト等は保護）。 */
function cleanOrphanPixels(buf: PixelBuffer): number {
  const w = buf.width;
  const h = buf.height;
  const snap = new Uint8Array(buf.rgba);
  let cleaned = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p = idx * 4;
      if (snap[p + 3]! === 0) continue;

      const dirs: Array<[number, number]> = [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ];
      let opaqueN = 0;
      const nColors: Array<[number, number, number]> = [];
      for (const [nx, ny] of dirs) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const np = (ny * w + nx) * 4;
        if (snap[np + 3]! > 0) {
          opaqueN++;
          nColors.push([snap[np]!, snap[np + 1]!, snap[np + 2]!]);
        }
      }

      // 完全に浮遊した 1px ゴミを消去
      if (opaqueN === 0) {
        buf.rgba[p] = 0;
        buf.rgba[p + 1] = 0;
        buf.rgba[p + 2] = 0;
        buf.rgba[p + 3] = 0;
        buf.heightMap[idx] = 0;
        cleaned++;
        continue;
      }

      // 四方すべて同じ不透明色に囲まれた低〜中コントラストの 1px 斑点を馴染ませる
      if (opaqueN === 4) {
        const c0 = nColors[0]!;
        const allSame = nColors.every((c) => c[0] === c0[0] && c[1] === c0[1] && c[2] === c0[2]);
        if (allSame && (snap[p]! !== c0[0] || snap[p + 1]! !== c0[1] || snap[p + 2]! !== c0[2])) {
          const [l1, a1, b1] = rgbToOklab(snap[p]!, snap[p + 1]!, snap[p + 2]!);
          const [l2, a2, b2] = rgbToOklab(c0[0], c0[1], c0[2]);
          const de = Math.sqrt(labDistSq(l1, a1, b1, l2, a2, b2));
          if (de < 0.14) {
            buf.rgba[p] = c0[0];
            buf.rgba[p + 1] = c0[1];
            buf.rgba[p + 2] = c0[2];
            cleaned++;
          }
        }
      }
    }
  }
  return cleaned;
}

/** マルチフレームのスプライトシートのコマ間位置ブレを足元ベースラインまたは重心で整数安定化する。 */
export function stabilizeSpriteFrames(
  frames: readonly PixelBuffer[],
  mode: PixelizeStabilizeMode,
): { frames: PixelBuffer[]; shifts: FrameShift[] } {
  if (mode === "none" || frames.length <= 1) {
    return {
      frames: frames.map((f) => f.clone()),
      shifts: frames.map((_, i) => ({ frame: i, dx: 0, dy: 0 })),
    };
  }

  const metrics: Array<{ cx: number; cy: number; maxY: number; empty: boolean }> = [];
  for (const buf of frames) {
    let sumX = 0;
    let sumY = 0;
    let cnt = 0;
    let maxY = -1;
    for (let y = 0; y < buf.height; y++) {
      for (let x = 0; x < buf.width; x++) {
        if (buf.rgba[(y * buf.width + x) * 4 + 3]! > 0) {
          sumX += x;
          sumY += y;
          cnt++;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (cnt === 0) {
      metrics.push({ cx: buf.width / 2, cy: buf.height / 2, maxY: buf.height - 2, empty: true });
    } else {
      metrics.push({ cx: sumX / cnt, cy: sumY / cnt, maxY, empty: false });
    }
  }

  const valid = metrics.filter((m) => !m.empty);
  if (valid.length <= 1) {
    return {
      frames: frames.map((f) => f.clone()),
      shifts: frames.map((_, i) => ({ frame: i, dx: 0, dy: 0 })),
    };
  }

  const median = (vals: number[]): number => {
    const s = [...vals].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)]!;
  };

  const w = frames[0]!.width;
  const h = frames[0]!.height;
  const targetCx = Math.round(median(valid.map((m) => m.cx)));
  const targetFootY = clamp(Math.round(median(valid.map((m) => m.maxY))), 1, Math.max(1, h - 2));
  const targetCy = Math.round(median(valid.map((m) => m.cy)));

  const outFrames: PixelBuffer[] = [];
  const shifts: FrameShift[] = [];

  for (let fi = 0; fi < frames.length; fi++) {
    const src = frames[fi]!;
    const m = metrics[fi]!;
    if (m.empty) {
      outFrames.push(src.clone());
      shifts.push({ frame: fi, dx: 0, dy: 0 });
      continue;
    }
    const dx = Math.round(targetCx - m.cx);
    const dy = mode === "foot" ? Math.round(targetFootY - m.maxY) : Math.round(targetCy - m.cy);
    shifts.push({ frame: fi, dx, dy });

    if (dx === 0 && dy === 0) {
      outFrames.push(src.clone());
      continue;
    }

    const dst = new PixelBuffer(w, h);
    for (let y = 0; y < h; y++) {
      const ny = y + dy;
      if (ny < 0 || ny >= h) continue;
      for (let x = 0; x < w; x++) {
        const nx = x + dx;
        if (nx < 0 || nx >= w) continue;
        const si = y * w + x;
        const sp = si * 4;
        if (src.rgba[sp + 3]! === 0) continue;
        dst.setPixel(
          nx,
          ny,
          [src.rgba[sp]!, src.rgba[sp + 1]!, src.rgba[sp + 2]!, src.rgba[sp + 3]!],
          src.rampId[si]!,
          src.heightMap[si]!,
          src.layerId[si]!,
          false,
        );
      }
    }
    outFrames.push(dst);
  }

  return { frames: outFrames, shifts };
}

function sliceDecodedCell(
  img: DecodedImage,
  col: number,
  row: number,
  cols: number,
  rows: number,
): DecodedImage {
  const cw = Math.max(1, Math.floor(img.width / cols));
  const ch = Math.max(1, Math.floor(img.height / rows));
  const x0 = col * cw;
  const y0 = row * ch;
  const rgba = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const srcOff = ((y0 + y) * img.width + x0) * 4;
    rgba.set(img.rgba.subarray(srcOff, srcOff + cw * 4), y * cw * 4);
  }
  return { width: cw, height: ch, rgba };
}

function cropDecodedImage(img: DecodedImage, x0: number, y0: number, cw: number, ch: number): DecodedImage {
  const w = clamp(cw, 1, img.width - x0);
  const h = clamp(ch, 1, img.height - y0);
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const srcOff = ((y0 + y) * img.width + x0) * 4;
    rgba.set(img.rgba.subarray(srcOff, srcOff + w * 4), y * w * 4);
  }
  return { width: w, height: h, rgba };
}

function computeUnifiedOpaqueBounds(cells: readonly DecodedImage[]): { x: number; y: number; w: number; h: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  for (const cell of cells) {
    const { width: w, height: h, rgba } = cell;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (rgba[(row + x) * 4 + 3]! >= 128) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function smoothstep01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

/**
 * 決定論的な 2 パス（X→Y）トロイダル継ぎ目合成。
 * 中央 50% のシャープな原画ディテールを無劣化で保ちつつ、外周 25% 帯を半周期シフトした内陸部へ
 * 滑らかに接続することで、非シームレスな AI テクスチャの上下左右シームを完全に消す。
 */
export function synthesizeSeamlessTile(img: DecodedImage): DecodedImage {
  const { width: w, height: h, rgba: src } = img;
  if (w < 4 || h < 4) return { width: w, height: h, rgba: new Uint8Array(src) };

  const halfW = Math.floor(w / 2);
  const halfH = Math.floor(h / 2);
  const band = 0.25;

  const weight1d = (pos: number, len: number): number => {
    const u = (pos + 0.5) / len;
    if (u < band) return smoothstep01(u / band);
    if (u > 1 - band) return smoothstep01((1 - u) / band);
    return 1;
  };

  // Pass 1: X 方向シームレス化
  const tmp = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const wa = weight1d(x, w);
      const wb = 1 - wa;
      const sx = (x + halfW) % w;
      const pA = (rowOff + x) * 4;
      const pB = (rowOff + sx) * 4;
      const aA = src[pA + 3]! * wa;
      const aB = src[pB + 3]! * wb;
      const aSum = aA + aB;
      if (aSum <= 0.5) {
        tmp[pA] = 0;
        tmp[pA + 1] = 0;
        tmp[pA + 2] = 0;
        tmp[pA + 3] = 0;
      } else {
        tmp[pA] = clampByte((src[pA]! * aA + src[pB]! * aB) / aSum);
        tmp[pA + 1] = clampByte((src[pA + 1]! * aA + src[pB + 1]! * aB) / aSum);
        tmp[pA + 2] = clampByte((src[pA + 2]! * aA + src[pB + 2]! * aB) / aSum);
        tmp[pA + 3] = clampByte(aSum);
      }
    }
  }

  // Pass 2: Y 方向シームレス化
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const wa = weight1d(y, h);
    const wb = 1 - wa;
    const sy = (y + halfH) % h;
    const rowA = y * w;
    const rowB = sy * w;
    for (let x = 0; x < w; x++) {
      const pA = (rowA + x) * 4;
      const pB = (rowB + x) * 4;
      const aA = tmp[pA + 3]! * wa;
      const aB = tmp[pB + 3]! * wb;
      const aSum = aA + aB;
      if (aSum <= 0.5) {
        out[pA] = 0;
        out[pA + 1] = 0;
        out[pA + 2] = 0;
        out[pA + 3] = 0;
      } else {
        out[pA] = clampByte((tmp[pA]! * aA + tmp[pB]! * aB) / aSum);
        out[pA + 1] = clampByte((tmp[pA + 1]! * aA + tmp[pB + 1]! * aB) / aSum);
        out[pA + 2] = clampByte((tmp[pA + 2]! * aA + tmp[pB + 2]! * aB) / aSum);
        out[pA + 3] = clampByte(aSum);
      }
    }
  }

  return { width: w, height: h, rgba: out };
}

/**
 * 高解像度 AI 生成画像（またはスプライトシート）を整数グリッドのドット絵フレーム群へコンパイルする。
 */
export function pixelizeImage(img: DecodedImage, opts: PixelizeOptions = {}): PixelizeResult {
  const cols = Math.max(1, Math.round(opts.cellCols ?? 1));
  const rows = Math.max(1, Math.round(opts.cellRows ?? 1));
  const sampleMode: PixelizeSampleMode = opts.sampleMode ?? "edgeAware";
  const removeBg: PixelizeBgMode = opts.removeBg ?? "auto";
  const alphaThreshold = clamp(Math.round(opts.alphaThreshold ?? 128), 1, 254);
  const bgTolerance = Math.max(4, opts.bgTolerance ?? 28);
  const dither: DitherMode = opts.dither ?? "none";
  const cleanOrphans = opts.cleanOrphans !== false;
  const stabilize: PixelizeStabilizeMode = opts.stabilize ?? "none";
  const tileable = Boolean(opts.tileable);
  const fitMode: PixelizeFitMode = tileable ? "stretch" : (opts.fitMode ?? "stretch");
  const doTrim = tileable ? false : (opts.trim ?? fitMode === "contain");
  const marginPx = fitMode === "contain" ? Math.max(0, Math.round(opts.marginPx ?? 0)) : 0;

  const sourceColors = countUniqueOpaqueColors(img.rgba);

  // 1. 背景除去＆半透明フリンジ浄化
  const cleaned = removeBackgroundAndFringe(img, tileable ? "none" : removeBg, alphaThreshold, bgTolerance);

  // 2. スプライトシートの場合はセル分割して先頭フレームからグリッド推定
  const rawCells: DecodedImage[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let cell = cols === 1 && rows === 1 ? cleaned.image : sliceDecodedCell(cleaned.image, c, r, cols, rows);
      if (tileable) cell = synthesizeSeamlessTile(cell);
      rawCells.push(cell);
    }
  }

  const workingCells = (() => {
    if (!doTrim) return rawCells;
    const bounds = computeUnifiedOpaqueBounds(rawCells);
    if (!bounds) return rawCells;
    return rawCells.map((cell) => cropDecodedImage(cell, bounds.x, bounds.y, bounds.w, bounds.h));
  })();

  const firstCell = workingCells[0]!;
  const grid = detectPixelGrid(firstCell);
  const targetW =
    opts.targetWidth && opts.targetWidth > 0
      ? clamp(Math.round(opts.targetWidth), 4, 256)
      : grid.estimatedWidth;
  const targetH =
    opts.targetHeight && opts.targetHeight > 0
      ? clamp(Math.round(opts.targetHeight), 4, 256)
      : opts.targetWidth && opts.targetWidth > 0
        ? clamp(Math.round((firstCell.height / Math.max(1, firstCell.width)) * targetW), 4, 256)
        : grid.estimatedHeight;

  // 3. 各セルを適応グリッドカットでサンプリング（ミクセル除去・任意アスペクト比維持）
  const snappedFrames: PixelBuffer[] = [];
  const safePad = Math.min(marginPx, Math.floor((Math.min(targetW, targetH) - 2) / 2));
  const availW = Math.max(1, targetW - safePad * 2);
  const availH = Math.max(1, targetH - safePad * 2);
  let drawW = targetW;
  let drawH = targetH;
  let offX = 0;
  let offY = 0;

  if (fitMode === "contain") {
    const scale = Math.min(availW / Math.max(1, firstCell.width), availH / Math.max(1, firstCell.height));
    drawW = clamp(Math.round(firstCell.width * scale), 1, availW);
    drawH = clamp(Math.round(firstCell.height * scale), 1, availH);
    offX = Math.floor((targetW - drawW) / 2);
    offY = stabilize === "foot" ? targetH - safePad - drawH : Math.floor((targetH - drawH) / 2);
  }
  const minOpaqueRatio = fitMode === "contain" ? 0.35 : 0.42;

  for (const cell of workingCells) {
    const { ex, ey } = computeEdgeProfiles(cell);
    const cutsX = buildAdaptiveCuts(ex, cell.width, drawW);
    const cutsY = buildAdaptiveCuts(ey, cell.height, drawH);
    const buf = new PixelBuffer(targetW, targetH);
    for (let ty = 0; ty < drawH; ty++) {
      const y0 = cutsY[ty]!;
      const y1 = cutsY[ty + 1]!;
      for (let tx = 0; tx < drawW; tx++) {
        const x0 = cutsX[tx]!;
        const x1 = cutsX[tx + 1]!;
        const c = sampleCellRgba(cell, x0, x1, y0, y1, sampleMode, minOpaqueRatio);
        if (!c) continue;
        const hv = Math.max(40, Math.min(240, Math.round(colorLuma(c) * 200 + 40)));
        buf.setPixel(offX + tx, offY + ty, c, 0, hv, 1, false);
      }
    }
    snappedFrames.push(buf);
  }

  // 4. OKLCH パレットロック / 自動減色
  let resolvedPalette: string[] | null = null;
  if (opts.paletteHexes && opts.paletteHexes.length > 0) {
    resolvedPalette = [...opts.paletteHexes];
  } else if (opts.palettePreset && opts.palettePreset !== "none" && opts.palettePreset !== "auto") {
    const preset = PALETTE_PRESETS[opts.palettePreset.toLowerCase()];
    if (preset) resolvedPalette = [...preset];
  }

  if (resolvedPalette && resolvedPalette.length > 0) {
    for (const f of snappedFrames) quantizeBufferToPalette(f, resolvedPalette, dither);
  } else if (opts.maxColors && opts.maxColors > 0) {
    const autoPal = extractOklchPalette(snappedFrames, clamp(Math.round(opts.maxColors), 2, 64));
    for (const f of snappedFrames) quantizeBufferToPalette(f, autoPal, dither);
  }

  // 5. 孤立 1px ノイズ掃除
  let orphansCleaned = 0;
  if (cleanOrphans) {
    for (const f of snappedFrames) orphansCleaned += cleanOrphanPixels(f);
  }

  // 6. マルチフレーム足元/重心アンカー安定化
  const stabilized = stabilizeSpriteFrames(snappedFrames, stabilize);

  // 7. 出力使用色パレット収集（輝度昇順）
  const usedMap = new Map<string, Rgba>();
  for (const f of stabilized.frames) {
    for (let i = 0; i < f.rgba.length; i += 4) {
      if (f.rgba[i + 3]! === 0) continue;
      const c: Rgba = [f.rgba[i]!, f.rgba[i + 1]!, f.rgba[i + 2]!, 255];
      usedMap.set(formatHexColor(c), c);
    }
  }
  const paletteHexes = [...usedMap.entries()]
    .sort(([, a], [, b]) => colorLuma(a) - colorLuma(b))
    .map(([hex]) => hex);

  return {
    frames: stabilized.frames,
    paletteHexes,
    stats: {
      sourceWidth: img.width,
      sourceHeight: img.height,
      targetWidth: targetW,
      targetHeight: targetH,
      frameCount: stabilized.frames.length,
      detectedPitchX: grid.pitchX,
      detectedPitchY: grid.pitchY,
      gridConfidence: grid.confidence,
      bgDetected: cleaned.bgDetected,
      semiAlphaRemoved: cleaned.semiAlphaRemoved,
      orphansCleaned,
      sourceColors,
      outputColors: paletteHexes.length,
      shifts: stabilized.shifts,
    },
  };
}

// ============================================================
// 構造化 *.px.json / マルチレイヤー *.px.json / シーン生成ヘルパ
// ============================================================

const GRID_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@#%&*+=-:/?!~^()[]{}";

export interface BuildIngestGraphOptions {
  name: string;
  fps?: number;
  tile?: boolean;
  /** "embed" = draw.grid 埋め込み（外部 PNG 非依存）、"link" = image.load v2 非破壊参照。 */
  mode?: "embed" | "link";
  /** mode="link" 時に image.load へ記述する相対画像パス。 */
  sourceFileRel?: string;
  /** true のとき sourceFileRel は既に量子化・背景処理済み PNG であり、image.load 側の二重 pixelize を無効化する。 */
  prePixelized?: boolean;
  cellCols?: number;
  cellRows?: number;
  sampleMode?: PixelizeSampleMode;
  removeBg?: PixelizeBgMode;
  paletteLock?: string;
  maxColors?: number;
  dither?: DitherMode;
  stabilize?: PixelizeStabilizeMode;
  /** true で後段へ pixel.autoNormal を接続（HD-2D 法線＆自発光自動生成）。 */
  autoNormal?: boolean;
  /** true で後段へ選択的アウトライン（pixel.outline）を付与。 */
  addOutline?: boolean;
  /** addOutline=true 時の基準アウトライン色（省略時は最暗色から OKLCH 色相シフト自動生成）。 */
  outlineColorHex?: string;
  /** true で孤立ドット＆L字二重角を整理する pixel.cleanup を接続。 */
  cleanJaggies?: boolean;
  /** true で出力へ normal / emissive / specular チャンネルを有効化。 */
  hd2d?: boolean;
  /** true で 1x スプライトに加えて 4x GIF 出力ノードも追加。 */
  includeGif?: boolean;
  /** `--from-chara` でパレット同期した姉妹 charagraph キャラクター名（説明欄用）。 */
  sourceCharaName?: string;
}

function encodeBufferToGrid(
  buf: PixelBuffer,
  hexToChar: Map<string, string>,
  hexToPalToken: Map<string, string>,
): { rows: string[]; legend: Record<string, string> } {
  const rows: string[] = [];
  const used = new Set<string>();
  for (let y = 0; y < buf.height; y++) {
    let line = "";
    for (let x = 0; x < buf.width; x++) {
      const p = (y * buf.width + x) * 4;
      if (buf.rgba[p + 3]! < 128) {
        line += ".";
        continue;
      }
      const hex = formatHexColor([buf.rgba[p]!, buf.rgba[p + 1]!, buf.rgba[p + 2]!, 255]);
      const ch = hexToChar.get(hex) ?? "a";
      line += ch;
      used.add(ch);
    }
    rows.push(line);
  }
  const legend: Record<string, string> = {};
  for (const [hex, ch] of hexToChar) {
    if (used.has(ch)) legend[ch] = hexToPalToken.get(hex)!;
  }
  return { rows, legend };
}

/** `pixelizeImage` 結果から即編集可能な `*.px.json` テキストを生成する。 */
export function buildIngestedGraph(result: PixelizeResult, opts: BuildIngestGraphOptions): string {
  const w = result.stats.targetWidth;
  const h = result.stats.targetHeight;
  const frameCount = result.frames.length;
  const mode = opts.mode ?? "embed";
  const hd2d = opts.hd2d !== false;
  const autoNormal = opts.autoNormal !== false;

  const palette: Record<string, string> = {};
  const hexToChar = new Map<string, string>();
  const hexToPalToken = new Map<string, string>();
  if (mode !== "link" && result.paletteHexes.length > GRID_CHARS.length) {
    throw new Error(
      `draw.grid 埋め込みの上限（${GRID_CHARS.length} 色）を超えています（現在 ${result.paletteHexes.length} 色）。パレット減色を有効にするか link 形式で保存してください。`,
    );
  }
  result.paletteHexes.slice(0, GRID_CHARS.length).forEach((hex, idx) => {
    const token = `c${idx}`;
    palette[token] = hex;
    hexToPalToken.set(hex, `@${token}`);
    hexToChar.set(hex, GRID_CHARS[idx]!);
  });

  const nodes: Record<string, Record<string, unknown>> = {};
  let tailId = "sprite";

  if (mode === "link" && opts.sourceFileRel) {
    if (opts.prePixelized) {
      const loadNode: Record<string, unknown> = {
        type: "image.load",
        file: opts.sourceFileRel,
        center: false,
      };
      if ((opts.cellCols ?? 1) > 1) loadNode.cellCols = opts.cellCols;
      if ((opts.cellRows ?? 1) > 1) loadNode.cellRows = opts.cellRows;
      if (frameCount > 1) loadNode.cell = "frame";
      nodes.sprite = loadNode;
      tailId = "sprite";
    } else {
      const loadNode: Record<string, unknown> = {
        type: "image.load",
        file: opts.sourceFileRel,
        pixelize: true,
        targetSize: [w, h],
        sampleMode: opts.sampleMode ?? "edgeAware",
        removeBg: opts.removeBg ?? "auto",
        cleanOrphans: true,
      };
      if ((opts.cellCols ?? 1) > 1) loadNode.cellCols = opts.cellCols;
      if ((opts.cellRows ?? 1) > 1) loadNode.cellRows = opts.cellRows;
      if (frameCount > 1) loadNode.cell = "frame";
      if (opts.paletteLock && opts.paletteLock !== "none") loadNode.paletteLock = opts.paletteLock;
      if (opts.maxColors && opts.maxColors > 0) loadNode.maxColors = opts.maxColors;
      if (opts.dither && opts.dither !== "none") loadNode.dither = opts.dither;
      if (opts.stabilize && opts.stabilize !== "none") loadNode.stabilize = opts.stabilize;
      nodes.sprite = loadNode;
      tailId = "sprite";
    }
  } else if (frameCount === 1) {
    const g = encodeBufferToGrid(result.frames[0]!, hexToChar, hexToPalToken);
    nodes.sprite = {
      type: "draw.grid",
      x: 0,
      y: 0,
      rows: g.rows,
      legend: g.legend,
      height: 180,
    };
    tailId = "sprite";
  } else {
    const layers: Array<{ in: string; visible: string }> = [];
    for (let i = 0; i < frameCount; i++) {
      const id = `frame${i}`;
      const g = encodeBufferToGrid(result.frames[i]!, hexToChar, hexToPalToken);
      nodes[id] = {
        type: "draw.grid",
        x: 0,
        y: 0,
        rows: g.rows,
        legend: g.legend,
        height: 180,
      };
      layers.push({ in: id, visible: `eq(frame, ${i})` });
    }
    nodes.frames = { type: "composite.layers", layers };
    tailId = "frames";
  }

  if (opts.cleanJaggies) {
    nodes.cleaned = {
      type: "pixel.cleanup",
      in: tailId,
      removeOrphans: true,
      cleanDoubles: true,
    };
    tailId = "cleaned";
  }

  if (opts.addOutline) {
    let inkHex = opts.outlineColorHex;
    if (!inkHex) {
      const darkest = result.paletteHexes[0] ? parseHexColor(result.paletteHexes[0]) : null;
      if (darkest) {
        const [dL, dC, dH] = rgbToOklch(darkest[0], darkest[1], darkest[2]);
        const [ir, ig, ib] = oklchToRgb(Math.max(0.16, Math.min(0.28, dL * 0.55)), Math.max(0.035, dC * 0.9), dH + 10);
        inkHex = formatHexColor([ir, ig, ib, 255]);
      } else {
        inkHex = "#181425";
      }
    }
    const existingInkToken = hexToPalToken.get(inkHex);
    const outlineColorRef = existingInkToken ?? "@ink";
    if (!existingInkToken) palette.ink = inkHex;

    nodes.outlined = {
      type: "pixel.outline",
      in: tailId,
      mode: "selective",
      connectivity: 4,
      color: outlineColorRef,
      snapToPalette: true,
      ...(opts.cleanJaggies ? { cleanDoubles: true } : {}),
    };
    tailId = "outlined";
  }

  if (autoNormal) {
    nodes.hd2d = {
      type: "pixel.autoNormal",
      in: tailId,
      mode: "hybrid",
      depth: 1.6,
      lumaWeight: 0.4,
      autoEmissive: true,
      autoSpecular: true,
      tile: Boolean(opts.tile),
    };
    tailId = "hd2d";
  }

  nodes.out = {
    type: "output.sheet",
    in: tailId,
    ...(hd2d ? { normal: true, emissive: true, specular: true } : {}),
  };

  if (opts.includeGif && frameCount > 1) {
    nodes.gif = { type: "output.gif", in: tailId, scale: 4 };
  }

  const charaSuffix = opts.sourceCharaName ? `［charagraph パレット統一: ${opts.sourceCharaName}］` : "";
  const doc = {
    version: 1,
    description: `${opts.name} (${w}x${h}${frameCount > 1 ? ` ${frameCount}F` : ""}) — pxgraph ingest により AI 画像から整数ドット絵化${charaSuffix}`,
    canvas: {
      size: [w, h],
      frames: frameCount,
      fps: opts.fps ?? 8,
      loop: frameCount > 1,
      tile: Boolean(opts.tile),
      anchor: [Math.floor(w / 2), h - 1],
    },
    palette,
    nodes,
  };

  return JSON.stringify(doc, null, 2) + "\n";
}

export interface IngestedLayerInput {
  name: string;
  buffer: PixelBuffer;
}

/** Nano Banana 3 の分解レイヤー PNG 群を 1 つの `composite.layers` 構造 `*.px.json` へ統合する。 */
export function buildIngestedLayersGraph(
  layers: readonly IngestedLayerInput[],
  opts: Omit<BuildIngestGraphOptions, "mode" | "sourceFileRel" | "cellCols" | "cellRows" | "stabilize">,
): string {
  const first = layers[0];
  if (!first) throw new Error("レイヤーが 1 つ以上必要です。");
  const w = first.buffer.width;
  const h = first.buffer.height;

  const usedMap = new Map<string, Rgba>();
  for (const l of layers) {
    for (let i = 0; i < l.buffer.rgba.length; i += 4) {
      if (l.buffer.rgba[i + 3]! === 0) continue;
      const c: Rgba = [l.buffer.rgba[i]!, l.buffer.rgba[i + 1]!, l.buffer.rgba[i + 2]!, 255];
      usedMap.set(formatHexColor(c), c);
    }
  }
  const paletteHexes = [...usedMap.entries()]
    .sort(([, a], [, b]) => colorLuma(a) - colorLuma(b))
    .map(([hex]) => hex);

  const palette: Record<string, string> = {};
  const hexToChar = new Map<string, string>();
  const hexToPalToken = new Map<string, string>();
  paletteHexes.slice(0, GRID_CHARS.length).forEach((hex, idx) => {
    const token = `c${idx}`;
    palette[token] = hex;
    hexToPalToken.set(hex, `@${token}`);
    hexToChar.set(hex, GRID_CHARS[idx]!);
  });

  const nodes: Record<string, Record<string, unknown>> = {};
  const compLayers: Array<{ in: string; mode: string }> = [];

  layers.forEach((layer, idx) => {
    const safeId =
      layer.name
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "") || `layer${idx}`;
    const nodeId = nodes[safeId] ? `${safeId}_${idx}` : safeId;
    const g = encodeBufferToGrid(layer.buffer, hexToChar, hexToPalToken);
    nodes[nodeId] = {
      type: "draw.grid",
      x: 0,
      y: 0,
      rows: g.rows,
      legend: g.legend,
      height: Math.min(240, 100 + idx * 35),
      comment: `AI 分解レイヤー: ${layer.name}`,
    };
    compLayers.push({ in: nodeId, mode: "normal" });
  });

  nodes.composed = {
    type: "composite.layers",
    layers: compLayers,
  };
  let tailId = "composed";

  if (opts.cleanJaggies) {
    nodes.cleaned = {
      type: "pixel.cleanup",
      in: tailId,
      removeOrphans: true,
      cleanDoubles: true,
    };
    tailId = "cleaned";
  }

  if (opts.addOutline) {
    let inkHex = opts.outlineColorHex;
    if (!inkHex) {
      const darkest = paletteHexes[0] ? parseHexColor(paletteHexes[0]) : null;
      if (darkest) {
        const [dL, dC, dH] = rgbToOklch(darkest[0], darkest[1], darkest[2]);
        const [ir, ig, ib] = oklchToRgb(Math.max(0.16, Math.min(0.28, dL * 0.55)), Math.max(0.035, dC * 0.9), dH + 10);
        inkHex = formatHexColor([ir, ig, ib, 255]);
      } else {
        inkHex = "#181425";
      }
    }
    const existingInkToken = hexToPalToken.get(inkHex);
    const outlineColorRef = existingInkToken ?? "@ink";
    if (!existingInkToken) palette.ink = inkHex;

    nodes.outlined = {
      type: "pixel.outline",
      in: tailId,
      mode: "selective",
      connectivity: 4,
      color: outlineColorRef,
      snapToPalette: true,
      ...(opts.cleanJaggies ? { cleanDoubles: true } : {}),
    };
    tailId = "outlined";
  }

  if (opts.autoNormal !== false) {
    nodes.hd2d = {
      type: "pixel.autoNormal",
      in: tailId,
      mode: "hybrid",
      depth: 1.5,
      lumaWeight: 0.45,
      autoEmissive: true,
      autoSpecular: true,
      tile: Boolean(opts.tile),
    };
    tailId = "hd2d";
  }

  nodes.out = {
    type: "output.sheet",
    in: tailId,
    ...(opts.hd2d !== false ? { normal: true, emissive: true, specular: true } : {}),
  };

  const charaSuffix = opts.sourceCharaName ? `［charagraph パレット統一: ${opts.sourceCharaName}］` : "";
  const doc = {
    version: 1,
    description: `${opts.name} (${w}x${h}・${layers.length}レイヤー分解) — pxgraph ingest --layers により統合${charaSuffix}`,
    canvas: {
      size: [w, h],
      frames: 1,
      fps: opts.fps ?? 8,
      loop: false,
      tile: Boolean(opts.tile),
      anchor: [Math.floor(w / 2), h - 1],
    },
    palette,
    nodes,
  };

  return JSON.stringify(doc, null, 2) + "\n";
}
