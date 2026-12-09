// Phase 15: 構造化リバースエンジニアリング（`pxgraph decompose`）。
// 既存ドット絵 PNG を単なる draw.grid ベタ書きではなく、
// 「輪郭分離（pixel.outline）＋接地影分離（pixel.dropShadow）＋OKLCH ランプクラスタリング（oklchRamp($colorN, ...)）
//  ＋幾何プリミティブ当てはめ（draw.ellipse / draw.rect）＋有機部 draw.grid（@rampN[i] 参照）」の
// 編集可能・リカラー可能な構造化 *.px.json へ逆コンパイルする。純粋 CPU・完全決定的。

import { compileGraphText } from "../graph/compile";
import {
  formatHexColor,
  generateOklchRamp,
  oklabDeltaE,
  rgbToOklch,
  shortestAngleDelta,
} from "../graph/color";
import type { DecodedImage, Rgba } from "../graph/types";
import { renderGraph } from "./engine";

export interface DecomposeOptions {
  name?: string;
  /** 抽出する最大 OKLCH ランプ数（既定 4、範囲 1..6）。 */
  maxRamps?: number;
  /** 外周 1px 暗輪郭を pixel.outline へ分離するか（既定 true）。 */
  detectOutline?: boolean;
  /** 半透明の落ち影を pixel.dropShadow へ分離するか（既定 true）。 */
  detectDropShadow?: boolean;
  /** 楕円・矩形に高精度一致する部位を draw.ellipse / draw.rect へ構造化するか（既定 true）。 */
  fitPrimitives?: boolean;
  /** タイル画像として処理するか（既定 false）。 */
  tile?: boolean;
}

export interface DecomposeStats {
  width: number;
  height: number;
  originalColors: number;
  extractedRamps: number;
  primitiveNodes: number;
  gridNodes: number;
  hasOutline: boolean;
  hasDropShadow: boolean;
  outlineHex?: string;
  pixelAccuracy: number;
  silhouetteIou: number;
  meanDeltaE: number;
}

export interface DecomposeResult {
  graphText: string;
  stats: DecomposeStats;
  paramNames: string[];
  rampNames: string[];
}

interface ColorSample {
  hex: string;
  rgba: Rgba;
  count: number;
  L: number;
  C: number;
  H: number;
}

interface RampCluster {
  name: string;
  paramName: string;
  label: string;
  baseRgba: Rgba;
  baseHex: string;
  count: number;
  shadowHue: number;
  lightHue: number;
  darkL: number;
  lightL: number;
  expr: string;
  colors: Rgba[];
  totalPixels: number;
}

interface PrimitiveFit {
  kind: "ellipse" | "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  radius?: number;
  taperTop?: number;
  flatBottom?: number;
  iou: number;
}

const LEGEND_SYMBOLS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789@#%&*+=";

function rgbaKey(r: number, g: number, b: number, a: number): string {
  return `${r},${g},${b},${a}`;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function inEllipseLocal(lx: number, ly: number, w: number, h: number, taperTop: number, flatBottom: number): boolean {
  if (lx < 0 || lx >= w || ly < 0 || ly >= h) return false;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const rx = w / 2;
  const ry = h / 2;
  const ny = (ly - cy) / ry;
  const taperScale = taperTop === 0 ? 1 : Math.max(0.12, 1 + taperTop * ny * 0.75);
  const effNy =
    flatBottom > 0 && ny > 1 - flatBottom * 2
      ? (ny - (1 - flatBottom * 2)) * 0.45 + (1 - flatBottom * 2) * 0.55
      : ny;
  const dx = (lx - cx) / (rx * taperScale);
  const dy = effNy;
  return dx * dx + dy * dy <= 1.0;
}

function inRectLocal(lx: number, ly: number, w: number, h: number, r: number): boolean {
  if (lx < 0 || lx >= w || ly < 0 || ly >= h) return false;
  if (r <= 0) return true;
  if (r === 1) {
    if ((lx === 0 || lx === w - 1) && (ly === 0 || ly === h - 1)) return false;
    return true;
  }
  const dx = lx < r ? r - 0.5 - lx : lx >= w - r ? lx - (w - r - 0.5) : 0;
  const dy = ly < r ? r - 0.5 - ly : ly >= h - r ? ly - (h - r - 0.5) : 0;
  if (dx > 0 && dy > 0) return dx * dx + dy * dy <= r * r;
  return true;
}

/** 成分マスク（任意の内包パーツを埋めた形）に対して draw.ellipse / draw.rect を最適当てはめする。 */
function fitBestPrimitive(
  mask: Uint8Array,
  canvasW: number,
  minX: number,
  minY: number,
  bw: number,
  bh: number,
): PrimitiveFit | null {
  if (bw < 3 || bh < 3) return null;

  let best: PrimitiveFit | null = null;

  const evalCandidate = (test: (lx: number, ly: number) => boolean): number => {
    let inter = 0;
    let union = 0;
    for (let ly = 0; ly < bh; ly++) {
      for (let lx = 0; lx < bw; lx++) {
        const m = mask[(minY + ly) * canvasW + (minX + lx)] === 1;
        const p = test(lx, ly);
        if (m && p) inter++;
        if (m || p) union++;
      }
    }
    return union > 0 ? inter / union : 0;
  };

  // 1. 矩形（radius 0, 1, 2）
  const maxR = Math.min(2, Math.floor(Math.min(bw, bh) / 2));
  for (let r = 0; r <= maxR; r++) {
    const iou = evalCandidate((lx, ly) => inRectLocal(lx, ly, bw, bh, r));
    if (!best || iou > best.iou) {
      best = { kind: "rect", x: minX, y: minY, w: bw, h: bh, radius: r, iou };
    }
  }

  // 2. 楕円（標準・しずく・スライム底）
  const ellipsePresets: readonly [number, number][] = [
    [0, 0],
    [0.25, 0],
    [0.35, 0.25],
    [0, 0.25],
  ];
  for (const [taperTop, flatBottom] of ellipsePresets) {
    const iou = evalCandidate((lx, ly) => inEllipseLocal(lx, ly, bw, bh, taperTop, flatBottom));
    if (!best || iou > best.iou + 0.005) {
      best = {
        kind: "ellipse",
        x: minX,
        y: minY,
        w: bw,
        h: bh,
        taperTop,
        flatBottom,
        iou,
      };
    }
  }

  return best && best.iou >= 0.87 ? best : null;
}

/** 複数色を OKLCH 知覚空間で最大 maxRamps 個の色相ファミリーに決定的クラスタリングする。 */
function clusterColorsIntoRamps(samples: ColorSample[], maxRamps: number): RampCluster[] {
  if (samples.length === 0) return [];

  // 彩度の低い無彩色群と有彩色群を分ける
  const neutrals = samples.filter((s) => s.C < 0.032);
  const chromatics = samples.filter((s) => s.C >= 0.032);

  interface RawGroup {
    members: ColorSample[];
    weight: number;
    meanSin: number;
    meanCos: number;
    isNeutral: boolean;
  }

  const groups: RawGroup[] = [];
  if (neutrals.length > 0) {
    const weight = neutrals.reduce((s, c) => s + c.count, 0);
    groups.push({ members: [...neutrals], weight, meanSin: 0, meanCos: 1, isNeutral: true });
  }

  // 有彩色は初期クラスタを作り、色相差 36° 以内の近い組から決定的に凝集する
  const chromGroups: RawGroup[] = chromatics
    .slice()
    .sort((a, b) => b.count - a.count || a.H - b.H)
    .map((c) => {
      const rad = (c.H * Math.PI) / 180;
      return {
        members: [c],
        weight: c.count,
        meanSin: Math.sin(rad) * c.count,
        meanCos: Math.cos(rad) * c.count,
        isNeutral: false,
      };
    });

  const groupHue = (g: RawGroup): number => {
    let h = (Math.atan2(g.meanSin, g.meanCos) * 180) / Math.PI;
    if (h < 0) h += 360;
    return h;
  };

  const mergeTwo = (arr: RawGroup[], i: number, j: number): void => {
    const a = arr[i]!;
    const b = arr[j]!;
    a.members.push(...b.members);
    a.weight += b.weight;
    a.meanSin += b.meanSin;
    a.meanCos += b.meanCos;
    arr.splice(j, 1);
  };

  // Phase A: 同系統色相（<= 25° かつ彩度差 <= 0.085）を統合（鮮赤と茶木など別素材を混ぜない）
  const groupMeanC = (g: RawGroup): number =>
    g.members.reduce((s, m) => s + m.C * m.count, 0) / Math.max(1, g.weight);

  while (chromGroups.length > 1) {
    let bestI = -1;
    let bestJ = -1;
    let bestDist = Infinity;
    for (let i = 0; i < chromGroups.length; i++) {
      const hi = groupHue(chromGroups[i]!);
      const ci = groupMeanC(chromGroups[i]!);
      for (let j = i + 1; j < chromGroups.length; j++) {
        const hj = groupHue(chromGroups[j]!);
        const cj = groupMeanC(chromGroups[j]!);
        const d = Math.abs(shortestAngleDelta(hi, hj));
        if (Math.abs(ci - cj) > 0.085) continue;
        if (d < bestDist) {
          bestDist = d;
          bestI = i;
          bestJ = j;
        }
      }
    }
    if (bestDist <= 25 && bestI >= 0 && bestJ >= 0) {
      mergeTwo(chromGroups, bestI, bestJ);
    } else {
      break;
    }
  }

  const targetChromMax = Math.max(1, maxRamps - (groups.length > 0 ? 1 : 0));
  // Phase B: 上限を超える場合は近い色相かつ小面積のクラスタから統合
  while (chromGroups.length > targetChromMax) {
    let bestI = 0;
    let bestJ = 1;
    let bestCost = Infinity;
    for (let i = 0; i < chromGroups.length; i++) {
      const hi = groupHue(chromGroups[i]!);
      for (let j = i + 1; j < chromGroups.length; j++) {
        const hj = groupHue(chromGroups[j]!);
        const d = Math.abs(shortestAngleDelta(hi, hj));
        const minorWeight = Math.min(chromGroups[i]!.weight, chromGroups[j]!.weight);
        const cost = d * (1 + Math.log1p(minorWeight) * 0.15);
        if (cost < bestCost) {
          bestCost = cost;
          bestI = i;
          bestJ = j;
        }
      }
    }
    mergeTwo(chromGroups, bestI, bestJ);
  }

  groups.push(...chromGroups);
  // 面積の大きい順にソートして ramp0 = メイン色 にする
  groups.sort((a, b) => b.weight - a.weight || (a.isNeutral ? 1 : 0) - (b.isNeutral ? 1 : 0));
  if (groups.length > maxRamps) {
    // 超過した最小グループを最近接グループへ統合
    while (groups.length > maxRamps) {
      const tail = groups.pop()!;
      const tailMain = tail.members[0]!;
      let bestIdx = 0;
      let bestDe = Infinity;
      for (let i = 0; i < groups.length; i++) {
        const ref = groups[i]!.members[0]!;
        const de = oklabDeltaE(tailMain.rgba, ref.rgba);
        if (de < bestDe) {
          bestDe = de;
          bestIdx = i;
        }
      }
      groups[bestIdx]!.members.push(...tail.members);
      groups[bestIdx]!.weight += tail.weight;
    }
  }

  const labels = ["メイン色", "サブ色", "アクセント色", "補助色", "装飾色", "細部色"];

  return groups.map((g, idx) => {
    const sorted = g.members.slice().sort((a, b) => a.L - b.L || a.hex.localeCompare(b.hex));
    const uniqueL = sorted.length;
    const count = clamp(uniqueL <= 1 ? 3 : uniqueL, 2, 5);

    // 面積加重で最も支配的な中明度〜主色を基準色 $colorN に選ぶ（小面積の別色や極端なハイライトに引っ張られない）
    let baseSample = sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * 0.6)))]!;
    if (sorted.length >= 2) {
      let bestScore = -1;
      for (let si = 0; si < sorted.length; si++) {
        const s = sorted[si]!;
        const midBias = 1 - Math.abs(si / Math.max(1, sorted.length - 1) - 0.58) * 0.45;
        const sc = s.count * midBias;
        if (sc > bestScore) {
          bestScore = sc;
          baseSample = s;
        }
      }
    }
    const darkSample = sorted[0]!;
    const lightSample = sorted[sorted.length - 1]!;

    const darkL = round2(clamp(uniqueL >= 2 ? darkSample.L : Math.max(0.2, baseSample.L * 0.5), 0.12, 0.92));
    const lightL = round2(
      clamp(
        uniqueL >= 2 ? Math.max(lightSample.L, darkL + 0.08) : Math.min(0.96, baseSample.L + 0.2),
        Math.min(0.98, darkL + 0.05),
        0.98,
      ),
    );

    const shadowHue =
      g.isNeutral || uniqueL < 2
        ? 0
        : Math.round(clamp(shortestAngleDelta(baseSample.H, darkSample.H), -45, 45));
    const lightHue =
      g.isNeutral || uniqueL < 2
        ? 0
        : Math.round(clamp(shortestAngleDelta(baseSample.H, lightSample.H), -45, 45));

    const name = `ramp${idx}`;
    const paramName = `color${idx}`;
    const label = labels[idx] ?? `色${idx + 1}`;
    const baseHex = formatHexColor(baseSample.rgba);
    const expr = `oklchRamp($${paramName}, ${count}, ${shadowHue}, ${lightHue}, ${darkL}, ${lightL})`;
    const colors = generateOklchRamp(baseSample.rgba, count, shadowHue, lightHue, darkL, lightL);

    return {
      name,
      paramName,
      label,
      baseRgba: baseSample.rgba,
      baseHex,
      count,
      shadowHue,
      lightHue,
      darkL,
      lightL,
      expr,
      colors,
      totalPixels: g.weight,
    };
  });
}

/**
 * 既存ドット絵 PNG を構造化・パラメトリック編集可能な *.px.json へ逆コンパイルする。
 */
export function decomposeImageToGraph(image: DecodedImage, options: DecomposeOptions = {}): DecomposeResult {
  const w = image.width;
  const h = image.height;
  const maxRamps = clamp(Math.round(options.maxRamps ?? 4), 1, 6);
  const detectOutline = options.detectOutline ?? true;
  const detectDropShadow = options.detectDropShadow ?? true;
  const fitPrimitives = options.fitPrimitives ?? true;
  const tile = options.tile ?? false;
  const titleName = options.name ?? "decomposed";

  // 画素の分類: 0=透明, 1=本体候補, 2=ドロップ影, 3=外周アウトライン
  const pixRole = new Uint8Array(w * h);
  const origUnique = new Set<string>();
  let shadowPixels = 0;
  let shadowR = 0;
  let shadowG = 0;
  let shadowB = 0;
  let shadowA = 0;
  let shadowMaxY = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p = idx * 4;
      const r = image.rgba[p]!;
      const g = image.rgba[p + 1]!;
      const b = image.rgba[p + 2]!;
      const a = image.rgba[p + 3]!;
      if (a === 0) continue;
      origUnique.add(rgbaKey(r, g, b, a));

      if (!tile && detectDropShadow && a < 235) {
        pixRole[idx] = 2;
        shadowPixels++;
        shadowR += r;
        shadowG += g;
        shadowB += b;
        shadowA += a;
        if (y > shadowMaxY) shadowMaxY = y;
      } else {
        pixRole[idx] = 1;
      }
    }
  }

  const hasDropShadow = shadowPixels >= 4;
  const shadowColor: Rgba | null = hasDropShadow
    ? [
        Math.round(shadowR / shadowPixels),
        Math.round(shadowG / shadowPixels),
        Math.round(shadowB / shadowPixels),
        Math.round(shadowA / shadowPixels),
      ]
    : null;

  // Step 2: 外周 1px 暗輪郭（pixel.outline）の検出と分離
  let hasOutline = false;
  let outlineRgba: Rgba | null = null;
  let outlineConnectivity: 4 | 8 = 4;

  if (!tile && detectOutline) {
    const borderCounts = new Map<string, { rgba: Rgba; count: number; L: number }>();
    let totalBorder = 0;
    const isBody = (x: number, y: number): boolean =>
      x >= 0 && x < w && y >= 0 && y < h && pixRole[y * w + x] === 1;

    const borderIdxList: number[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (pixRole[idx] !== 1) continue;
        const touchesOut = !isBody(x - 1, y) || !isBody(x + 1, y) || !isBody(x, y - 1) || !isBody(x, y + 1);
        if (!touchesOut) continue;
        totalBorder++;
        borderIdxList.push(idx);
        const p = idx * 4;
        const rgba: Rgba = [image.rgba[p]!, image.rgba[p + 1]!, image.rgba[p + 2]!, 255];
        const key = rgbaKey(rgba[0], rgba[1], rgba[2], 255);
        const existing = borderCounts.get(key);
        if (existing) {
          existing.count++;
        } else {
          const [L] = rgbToOklch(rgba[0], rgba[1], rgba[2]);
          borderCounts.set(key, { rgba, count: 1, L });
        }
      }
    }

    // 暗色（L <= 0.36）で外周の 60% 以上を占める均一な単色輪郭を検出する（部位別色輪郭の誤分離を防止）
    let bestOutline: { rgba: Rgba; count: number; L: number } | null = null;
    for (const entry of borderCounts.values()) {
      if (entry.L <= 0.36 && entry.count >= 8 && entry.count / Math.max(1, totalBorder) >= 0.6) {
        if (!bestOutline || entry.count > bestOutline.count) {
          bestOutline = entry;
        }
      }
    }

    if (bestOutline) {
      // 剥がした後に本体内部が十分残る場合のみ分離する
      const [or, og, ob] = bestOutline.rgba;
      let stripped = 0;
      let remaining = 0;
      const stripSet = new Set<number>();
      for (const idx of borderIdxList) {
        const p = idx * 4;
        if (image.rgba[p] === or && image.rgba[p + 1] === og && image.rgba[p + 2] === ob) {
          stripSet.add(idx);
          stripped++;
        }
      }
      for (let i = 0; i < w * h; i++) {
        if (pixRole[i] === 1 && !stripSet.has(i)) remaining++;
      }

      if (stripped >= 8 && remaining >= 12) {
        // 輪郭色と完全に同じ色が剥がし後に外周 4 近傍に接しているなら、そこだけ剥がして本体を保つ
        let diagOnlyCount = 0;
        for (const idx of stripSet) {
          pixRole[idx] = 3;
        }
        // pixel.outline 4近傍 vs 8近傍の判定：剥がした画素のうち、残り本体に斜めだけ接している割合
        for (const idx of stripSet) {
          const x = idx % w;
          const y = Math.floor(idx / w);
          const touch4 = isBody(x - 1, y) || isBody(x + 1, y) || isBody(x, y - 1) || isBody(x, y + 1);
          const touchDiag =
            isBody(x - 1, y - 1) || isBody(x + 1, y - 1) || isBody(x - 1, y + 1) || isBody(x + 1, y + 1);
          if (!touch4 && touchDiag) diagOnlyCount++;
        }
        outlineConnectivity = diagOnlyCount >= Math.max(3, Math.floor(stripped * 0.14)) ? 8 : 4;
        hasOutline = true;
        outlineRgba = bestOutline.rgba;
      }
    }
  }

  // Step 3: 内部本体色の収集と OKLCH ランプクラスタリング
  const colorMap = new Map<string, ColorSample>();
  let totalInterior = 0;
  let bodyMinY = h;
  let bodyMaxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (pixRole[idx] !== 1) continue;
      totalInterior++;
      if (y < bodyMinY) bodyMinY = y;
      if (y > bodyMaxY) bodyMaxY = y;
      const p = idx * 4;
      const rgba: Rgba = [image.rgba[p]!, image.rgba[p + 1]!, image.rgba[p + 2]!, 255];
      const key = rgbaKey(rgba[0], rgba[1], rgba[2], 255);
      const ex = colorMap.get(key);
      if (ex) {
        ex.count++;
      } else {
        const [L, C, H] = rgbToOklch(rgba[0], rgba[1], rgba[2]);
        colorMap.set(key, { hex: formatHexColor(rgba), rgba, count: 1, L, C, H });
      }
    }
  }

  // 万一空画像だった場合の安全な最小グラフ
  if (totalInterior === 0) {
    const emptyGraph = {
      version: 1,
      description: `Decomposed from ${titleName} (${w}x${h})`,
      canvas: { size: [Math.max(1, w), Math.max(1, h)], frames: 1, fps: 1, loop: false, tile },
      params: { color0: { type: "color", value: "#8899aa", label: "メイン色" } },
      palette: { ramp0: "oklchRamp($color0, 3)" },
      nodes: {
        base: { type: "draw.rect", x: 0, y: 0, w: 0, h: 0, ramp: "@ramp0" },
        out: { type: "output.sheet", in: "base" },
      },
    };
    return {
      graphText: JSON.stringify(emptyGraph, null, 2) + "\n",
      stats: {
        width: w,
        height: h,
        originalColors: origUnique.size,
        extractedRamps: 1,
        primitiveNodes: 1,
        gridNodes: 0,
        hasOutline: false,
        hasDropShadow: false,
        pixelAccuracy: 1,
        silhouetteIou: 1,
        meanDeltaE: 0,
      },
      paramNames: ["color0"],
      rampNames: ["ramp0"],
    };
  }

  const clusters = clusterColorsIntoRamps([...colorMap.values()], maxRamps);

  // 各本体画素を最も近い (rampIdx, toneIdx) へマッピング + 簡易光源方向推定
  const pixRamp = new Int16Array(w * h).fill(-1);
  const pixTone = new Int16Array(w * h).fill(-1);
  let brightX = 0;
  let brightY = 0;
  let brightW = 0;
  let darkX = 0;
  let darkY = 0;
  let darkW = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (pixRole[idx] !== 1) continue;
      const p = idx * 4;
      const c: Rgba = [image.rgba[p]!, image.rgba[p + 1]!, image.rgba[p + 2]!, 255];

      let bestR = 0;
      let bestT = 0;
      let bestDe = Infinity;
      for (let ri = 0; ri < clusters.length; ri++) {
        const cols = clusters[ri]!.colors;
        for (let ti = 0; ti < cols.length; ti++) {
          const de = oklabDeltaE(c, cols[ti]!);
          if (de < bestDe) {
            bestDe = de;
            bestR = ri;
            bestT = ti;
          }
        }
      }
      pixRamp[idx] = bestR;
      pixTone[idx] = bestT;

      const [L] = rgbToOklch(c[0], c[1], c[2]);
      if (L >= 0.62) {
        brightX += x * L;
        brightY += y * L;
        brightW += L;
      } else if (L <= 0.48) {
        const wD = 1 - L;
        darkX += x * wD;
        darkY += y * wD;
        darkW += wD;
      }
    }
  }

  // 光源ベクトル推定（左上既定 [-0.7, -0.7]）
  let lightVec: [number, number] = [-0.7, -0.7];
  if (brightW > 0 && darkW > 0) {
    const vx = brightX / brightW - darkX / darkW;
    const vy = brightY / brightW - darkY / darkW;
    const len = Math.hypot(vx, vy);
    if (len >= 0.6) {
      lightVec = [round2(vx / len), round2(vy / len)];
    }
  }

  // Step 4: ランプごとの連結成分抽出とプリミティブ当てはめ / draw.grid 構造化
  interface Component {
    rampIdx: number;
    pixels: number[];
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    distinctTones: Set<number>;
    dominantTone: number;
  }

  const visited = new Uint8Array(w * h);
  const components: Component[] = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (pixRole[start] !== 1 || visited[start] === 1) continue;
      const ri = pixRamp[start]!;
      const queue = [start];
      visited[start] = 1;
      const pixels: number[] = [];
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      const toneCounts = new Map<number, number>();

      while (queue.length > 0) {
        const cur = queue.pop()!;
        pixels.push(cur);
        const cx = cur % w;
        const cy = Math.floor(cur / w);
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        const t = pixTone[cur]!;
        toneCounts.set(t, (toneCounts.get(t) ?? 0) + 1);

        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= w) continue;
            const nIdx = ny * w + nx;
            if (visited[nIdx] === 0 && pixRole[nIdx] === 1 && pixRamp[nIdx] === ri) {
              visited[nIdx] = 1;
              queue.push(nIdx);
            }
          }
        }
      }

      let domTone = 0;
      let domCount = -1;
      for (const [t, cnt] of toneCounts) {
        if (cnt > domCount) {
          domCount = cnt;
          domTone = t;
        }
      }

      components.push({
        rampIdx: ri,
        pixels,
        minX,
        minY,
        maxX,
        maxY,
        distinctTones: new Set(toneCounts.keys()),
        dominantTone: domTone,
      });
    }
  }

  // 大面積パーツから下層、小面積パーツを上層へ並べる
  components.sort((a, b) => b.pixels.length - a.pixels.length || a.minY - b.minY || a.minX - b.minX);

  const nodes: Record<string, Record<string, unknown>> = {};
  const layerIds: string[] = [];
  const accentPixels: number[] = [];
  const usedRamps = new Set<number>();
  let primitiveNodes = 0;
  let gridNodes = 0;
  let usesShade = false;

  const isSmallAccentThreshold = totalInterior > 40 ? 4 : 2;
  const maxSeparateNodes = 8;

  for (let ci = 0; ci < components.length; ci++) {
    const comp = components[ci]!;
    if (comp.pixels.length <= isSmallAccentThreshold || layerIds.length >= maxSeparateNodes) {
      accentPixels.push(...comp.pixels);
      continue;
    }

    const bw = comp.maxX - comp.minX + 1;
    const bh = comp.maxY - comp.minY + 1;
    const mask = new Uint8Array(w * h);
    for (const idx of comp.pixels) mask[idx] = 1;

    // この成分のバウンディング内に他ランプの小島（目・ハイライト等）が埋まっていて
    // 上層で上書きされる場合、内包穴を一時的に埋めてプリミティブ当てはめを評価する
    const filledMask = new Uint8Array(mask);
    for (let ly = comp.minY + 1; ly < comp.maxY; ly++) {
      for (let lx = comp.minX + 1; lx < comp.maxX; lx++) {
        const idx = ly * w + lx;
        if (filledMask[idx] === 1 || pixRole[idx] !== 1) continue;
        // 上下左右にこの成分が挟んでいれば内包小パーツ
        const hasL = mask[ly * w + (lx - 1)] === 1 || (lx > comp.minX + 1 && mask[ly * w + (lx - 2)] === 1);
        const hasR = mask[ly * w + (lx + 1)] === 1 || (lx < comp.maxX - 1 && mask[ly * w + (lx + 2)] === 1);
        const hasU = mask[(ly - 1) * w + lx] === 1 || (ly > comp.minY + 1 && mask[(ly - 2) * w + lx] === 1);
        const hasD = mask[(ly + 1) * w + lx] === 1 || (ly < comp.maxY - 1 && mask[(ly + 2) * w + lx] === 1);
        if (hasL && hasR && hasU && hasD) {
          filledMask[idx] = 1;
        }
      }
    }

    const fit = fitPrimitives && comp.pixels.length >= 10 ? fitBestPrimitive(filledMask, w, comp.minX, comp.minY, bw, bh) : null;
    const rampName = clusters[comp.rampIdx]!.name;
    usedRamps.add(comp.rampIdx);

    if (fit) {
      const nodeId = `part_${primitiveNodes + 1}`;
      primitiveNodes++;
      const multiTone = comp.distinctTones.size >= 2;
      if (fit.kind === "ellipse") {
        const nodeObj: Record<string, unknown> = {
          type: "draw.ellipse",
          x: fit.x,
          y: fit.y,
          w: fit.w,
          h: fit.h,
        };
        if (fit.taperTop && fit.taperTop !== 0) nodeObj.taperTop = fit.taperTop;
        if (fit.flatBottom && fit.flatBottom !== 0) nodeObj.flatBottom = fit.flatBottom;
        if (multiTone) {
          nodeObj.ramp = `@${rampName}`;
          nodeObj.profile = "dome";
          usesShade = true;
        } else {
          nodeObj.color = `@${rampName}[${comp.dominantTone}]`;
        }
        nodes[nodeId] = nodeObj;
      } else {
        const nodeObj: Record<string, unknown> = {
          type: "draw.rect",
          x: fit.x,
          y: fit.y,
          w: fit.w,
          h: fit.h,
        };
        if (fit.radius && fit.radius > 0) nodeObj.radius = fit.radius;
        if (multiTone) {
          nodeObj.ramp = `@${rampName}`;
          nodeObj.profile = "bevel";
          usesShade = true;
        } else {
          nodeObj.color = `@${rampName}[${comp.dominantTone}]`;
        }
        nodes[nodeId] = nodeObj;
      }
      layerIds.push(nodeId);
    } else {
      // 有機形状はクロップした draw.grid で高精度再現しつつ @rampN[i] 参照で完全リカラー可能にする
      const nodeId = `region_${gridNodes + 1}`;
      gridNodes++;
      const symMap = new Map<string, string>();
      const legend: Record<string, string> = {};
      let symCursor = 0;

      const rows: string[] = [];
      for (let y = comp.minY; y <= comp.maxY; y++) {
        let row = "";
        for (let x = comp.minX; x <= comp.maxX; x++) {
          const idx = y * w + x;
          if (mask[idx] !== 1) {
            row += ".";
            continue;
          }
          const t = pixTone[idx]!;
          const expr = `@${rampName}[${t}]`;
          let sym = symMap.get(expr);
          if (!sym) {
            sym = LEGEND_SYMBOLS[symCursor++] ?? "z";
            symMap.set(expr, sym);
            legend[sym] = expr;
          }
          row += sym;
        }
        rows.push(row);
      }

      nodes[nodeId] = {
        type: "draw.grid",
        x: comp.minX,
        y: comp.minY,
        rows,
        legend,
      };
      layerIds.push(nodeId);
    }
  }

  // 微細アクセント（目・ハイライト・残り細部）を最上層の accents draw.grid にまとめる
  if (accentPixels.length > 0) {
    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    const accentMask = new Uint8Array(w * h);
    for (const idx of accentPixels) {
      accentMask[idx] = 1;
      const ax = idx % w;
      const ay = Math.floor(idx / w);
      if (ax < minX) minX = ax;
      if (ax > maxX) maxX = ax;
      if (ay < minY) minY = ay;
      if (ay > maxY) maxY = ay;
    }

    const symMap = new Map<string, string>();
    const legend: Record<string, string> = {};
    let symCursor = 0;
    const rows: string[] = [];
    for (let y = minY; y <= maxY; y++) {
      let row = "";
      for (let x = minX; x <= maxX; x++) {
        const idx = y * w + x;
        if (accentMask[idx] !== 1) {
          row += ".";
          continue;
        }
        const ri = pixRamp[idx]!;
        const t = pixTone[idx]!;
        usedRamps.add(ri);
        const expr = `@${clusters[ri]!.name}[${t}]`;
        let sym = symMap.get(expr);
        if (!sym) {
          sym = LEGEND_SYMBOLS[symCursor++] ?? "z";
          symMap.set(expr, sym);
          legend[sym] = expr;
        }
        row += sym;
      }
      rows.push(row);
    }

    gridNodes++;
    nodes["accents"] = {
      type: "draw.grid",
      x: minX,
      y: minY,
      rows,
      legend,
    };
    layerIds.push("accents");
  }

  // Step 5: 合成・陰影・輪郭・ドロップ影パイプライン組み立て
  let currentId = layerIds[0]!;
  if (layerIds.length > 1) {
    nodes["composed"] = {
      type: "composite.layers",
      layers: layerIds.map((id) => ({ in: id, mode: "normal" })),
    };
    currentId = "composed";
  }

  if (usesShade) {
    nodes["shaded"] = {
      type: "pixel.shade",
      in: currentId,
      light: lightVec,
      ao: 0.2,
    };
    currentId = "shaded";
  }

  if (hasOutline && outlineRgba) {
    nodes["outlined"] = {
      type: "pixel.outline",
      in: currentId,
      mode: "solid",
      color: "@ink",
      connectivity: outlineConnectivity,
    };
    currentId = "outlined";
  }

  if (hasDropShadow && shadowColor) {
    nodes["shadowed"] = {
      type: "pixel.dropShadow",
      in: currentId,
      mode: "ground",
      color: formatHexColor(shadowColor),
      groundY: Math.min(h - 1, Math.max(bodyMaxY + 1, shadowMaxY)),
      widthScale: 0.72,
      heightPx: Math.max(2, Math.min(4, shadowMaxY - bodyMaxY + 1)),
    };
    currentId = "shadowed";
  }

  nodes["out"] = {
    type: "output.sheet",
    in: currentId,
  };

  // 未使用パラメータ / パレットを一切出さないよう実際に参照されたランプのみを出力
  const paramsObj: Record<string, unknown> = {};
  const paletteObj: Record<string, string> = {};
  const paramNames: string[] = [];
  const rampNames: string[] = [];

  if (hasOutline && outlineRgba) {
    paramsObj.inkColor = { type: "color", value: formatHexColor(outlineRgba), label: "輪郭色" };
    paletteObj.ink = "$inkColor";
    paramNames.push("inkColor");
  }

  for (let ri = 0; ri < clusters.length; ri++) {
    if (!usedRamps.has(ri)) continue;
    const cl = clusters[ri]!;
    paramsObj[cl.paramName] = { type: "color", value: cl.baseHex, label: cl.label };
    paletteObj[cl.name] = cl.expr;
    paramNames.push(cl.paramName);
    rampNames.push(cl.name);
  }

  const graphObj = {
    version: 1,
    description: `Structured reverse-engineered graph from ${titleName} (${w}x${h})`,
    canvas: {
      size: [w, h],
      frames: 1,
      fps: 1,
      loop: false,
      tile,
      anchor: [Math.floor(w / 2), Math.min(h - 1, bodyMaxY + (hasOutline ? 1 : 0))],
    },
    params: paramsObj,
    palette: paletteObj,
    nodes,
  };

  const graphText = JSON.stringify(graphObj, null, 2) + "\n";

  // 自己再描画して忠実度（IoU / 色精度 / 平均 OKLab ΔE）を計測する
  let pixelAccuracy = 0;
  let silhouetteIou = 0;
  let meanDeltaE = 0;
  const compiled = compileGraphText(graphText);
  if (compiled.graph) {
    const rendered = renderGraph(compiled.graph);
    const buf = rendered.frames[0]!;
    let inter = 0;
    let union = 0;
    let deSum = 0;
    let matchPx = 0;

    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      const o: Rgba = [image.rgba[p]!, image.rgba[p + 1]!, image.rgba[p + 2]!, image.rgba[p + 3]!];
      const r: Rgba = [buf.rgba[p]!, buf.rgba[p + 1]!, buf.rgba[p + 2]!, buf.rgba[p + 3]!];
      const oSolid = o[3] > 0;
      const rSolid = r[3] > 0;
      if (oSolid && rSolid) {
        inter++;
        union++;
        const de = oklabDeltaE(o, r);
        deSum += de;
        if (de <= 0.12) matchPx++;
      } else if (oSolid || rSolid) {
        union++;
      } else {
        matchPx++;
      }
    }
    silhouetteIou = union > 0 ? Math.round((inter / union) * 1000) / 1000 : 1;
    pixelAccuracy = Math.round((matchPx / Math.max(1, w * h)) * 1000) / 1000;
    meanDeltaE = inter > 0 ? Math.round((deSum / inter) * 1000) / 1000 : 0;
  }

  return {
    graphText,
    stats: {
      width: w,
      height: h,
      originalColors: origUnique.size,
      extractedRamps: rampNames.length,
      primitiveNodes,
      gridNodes,
      hasOutline,
      hasDropShadow,
      ...(outlineRgba ? { outlineHex: formatHexColor(outlineRgba) } : {}),
      pixelAccuracy,
      silhouetteIou,
      meanDeltaE,
    },
    paramNames,
    rampNames,
  };
}
