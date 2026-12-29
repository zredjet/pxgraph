// ピクセルアート専用のフレーム統計と診断警告（SPEC 11.3）。

import { formatHexColor } from "../graph/color";
import type { CanvasEdge, CompiledCanvas, Issue } from "../graph/types";
import { FLAG_SHADOW } from "./buffer";
import type { PixelBuffer } from "./buffer";

export interface FrameStats {
  frame: number;
  opaque: number;
  coverage: number;
  colors: number;
  paletteHex: string[];
  bbox: [x0: number, y0: number, x1: number, y1: number] | null;
  edge: boolean;
  semiAlpha: number;
  orphans: [number, number][];
  doubleOutlines: [number, number][];
  /** 外周曲線の段差不整（ジャギー）候補数（Phase 5）。 */
  jaggies: number;
  /** 不透明画素の知覚明度レンジ（0..1、Phase 5 Value Grouping 指標）。 */
  valueContrast: number;
  /** 輪郭全周に均等段差が張り付くピローシェーディング傾向（0..1、Phase 5）。 */
  bandingRatio: number;
}

export interface TileSeamStats {
  horizontalSeamDiff: number;
  verticalSeamDiff: number;
  interiorDiff: number;
}

export interface LoopSeamStats {
  seamDiff: number;
  avgStepDiff: number;
}

export interface RenderDiagnostics {
  frames: FrameStats[];
  totalColors: number;
  allColorsHex: string[];
  tileSeam?: TileSeamStats;
  loopSeam?: LoopSeamStats;
  warnings: Issue[];
}

function rgbDiff(a: Uint8Array, pa: number, b: Uint8Array, pb: number): number {
  const aa = a[pa + 3]!;
  const ab = b[pb + 3]!;
  if (aa === 0 && ab === 0) return 0;
  if (aa === 0 || ab === 0) return 255;
  return (
    (Math.abs(a[pa]! - b[pb]!) + Math.abs(a[pa + 1]! - b[pb + 1]!) + Math.abs(a[pa + 2]! - b[pb + 2]!)) / 3
  );
}

function frameDiff(a: PixelBuffer, b: PixelBuffer): number {
  const total = a.width * a.height;
  if (total === 0) return 0;
  let sum = 0;
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    sum += rgbDiff(a.rgba, p, b.rgba, p);
  }
  return sum / total;
}

function formatCoords(coords: readonly [number, number][], limit = 6): string {
  const head = coords.slice(0, limit).map(([x, y]) => `(${x},${y})`).join(", ");
  return coords.length > limit ? `${head} ほか ${coords.length - limit} 件` : head;
}

export function analyzeFrames(
  frames: readonly PixelBuffer[],
  canvas: CompiledCanvas,
  isNodePreview = false,
  lintIgnore?: readonly string[],
): RenderDiagnostics {
  const frameStats: FrameStats[] = [];
  const allColorNums = new Set<number>();
  const warnings: Issue[] = [];
  const allowedEdges = new Set<CanvasEdge>(canvas.allowEdges ?? []);
  const ignoredCodes = new Set<string>(lintIgnore ?? []);

  for (let f = 0; f < frames.length; f++) {
    const buf = frames[f]!;
    const w = buf.width;
    const h = buf.height;
    const total = w * h;
    const colorNumSet = new Set<number>();
    let opaque = 0;
    let semiAlpha = 0;
    const semiCoords: [number, number][] = [];
    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    let touchTop = false;
    let touchBottom = false;
    let touchLeft = false;
    let touchRight = false;
    const orphans: [number, number][] = [];
    const doubleOutlines: [number, number][] = [];

    const isOpaque = (x: number, y: number): boolean =>
      x >= 0 && x < w && y >= 0 && y < h && buf.rgba[(y * w + x) * 4 + 3]! > 0;
    const isSolidBody = (x: number, y: number): boolean =>
      x >= 0 && x < w && y >= 0 && y < h && buf.rgba[(y * w + x) * 4 + 3]! > 0 && (buf.flags[y * w + x]! & FLAG_SHADOW) === 0;

    // 外周輪郭画素マスク（透明に 4 近傍で接する不透明画素）
    const borderMask = new Uint8Array(total);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p = idx * 4;
        const a = buf.rgba[p + 3]!;
        if (a === 0) continue;
        opaque++;
        if (a < 255 && !canvas.allowSemiAlpha && (buf.flags[idx]! & FLAG_SHADOW) === 0) {
          semiAlpha++;
          if (semiCoords.length < 8) semiCoords.push([x, y]);
        }
        const packed = (((buf.rgba[p]! << 24) | (buf.rgba[p + 1]! << 16) | (buf.rgba[p + 2]! << 8) | a) >>> 0);
        colorNumSet.add(packed);
        allColorNums.add(packed);
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (y === 0) touchTop = true;
        if (y === h - 1) touchBottom = true;
        if (x === 0) touchLeft = true;
        if (x === w - 1) touchRight = true;

        // 8 近傍すべて透明なら孤立 1px ドット
        let n8 = 0;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            if (isOpaque(x + ox, y + oy)) n8++;
          }
        }
        if (n8 === 0) orphans.push([x, y]);

        if ((buf.flags[idx]! & FLAG_SHADOW) === 0) {
          const touchesTrans =
            !isSolidBody(x - 1, y) || !isSolidBody(x + 1, y) || !isSolidBody(x, y - 1) || !isSolidBody(x, y + 1);
          if (touchesTrans) borderMask[idx] = 1;
        }
      }
    }

    // 外側輪郭の 2x2 L 字二重角検出（接地影 FLAG_SHADOW は除外）
    if (!canvas.tile) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (borderMask[idx] !== 1) continue;
          const isInterior = (nx: number, ny: number): boolean =>
            nx >= 0 && nx < w && ny >= 0 && ny < h && isSolidBody(nx, ny) && borderMask[ny * w + nx] === 0;
          const isBorder = (nx: number, ny: number): boolean =>
            nx >= 0 && nx < w && ny >= 0 && ny < h && borderMask[ny * w + nx] === 1;
          if (isInterior(x - 1, y) || isInterior(x + 1, y) || isInterior(x, y - 1) || isInterior(x, y + 1)) {
            continue;
          }
          // 対角に内部画素があり、その両隣が輪郭画素なら典型的な 8 近傍二重角（L 字だぶつき）
          const pairs: readonly [[number, number], [number, number], [number, number]][] = [
            [[1, 0], [0, 1], [1, 1]],
            [[-1, 0], [0, 1], [-1, 1]],
            [[1, 0], [0, -1], [1, -1]],
            [[-1, 0], [0, -1], [-1, -1]],
          ];
          for (const [[ax, ay], [bx, by], [cx, cy]] of pairs) {
            if (isBorder(x + ax, y + ay) && isBorder(x + bx, y + by) && isInterior(x + cx, y + cy)) {
              doubleOutlines.push([x, y]);
              break;
            }
          }
        }
      }
    }

    // Phase 5: 明度レンジ（Value Grouping）、ジャギー、ピローシェーディング（バンディング）指標
    let minLum = 1;
    let maxLum = 0;
    const lumMap = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      if (buf.rgba[p + 3]! === 0 || (buf.flags[i]! & FLAG_SHADOW) !== 0) continue;
      const lum = (0.299 * buf.rgba[p]! + 0.587 * buf.rgba[p + 1]! + 0.114 * buf.rgba[p + 2]!) / 255;
      lumMap[i] = lum;
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
    }
    const valueContrast = opaque > 0 && maxLum >= minLum ? Number((maxLum - minLum).toFixed(2)) : 0;

    let jaggies = 0;
    let bandingRatio = 0;
    if (!canvas.tile && opaque > 16) {
      // 水平・垂直走査で輪郭エッジ画素の連長が 1-N-1 または短-長-短 で急変するジャギー候補を数える
      for (let y = 1; y < h - 1; y++) {
        const runs: number[] = [];
        let run = 0;
        for (let x = 0; x < w; x++) {
          const isTopEdge = borderMask[y * w + x] === 1 && !isSolidBody(x, y - 1);
          if (isTopEdge) run++;
          else if (run > 0) {
            runs.push(run);
            run = 0;
          }
        }
        if (run > 0) runs.push(run);
        for (let i = 1; i + 1 < runs.length; i++) {
          const a = runs[i - 1]!;
          const b = runs[i]!;
          const c = runs[i + 1]!;
          if ((b === 1 && a >= 3 && c >= 3) || (b >= 4 && a === 1 && c === 1)) jaggies++;
        }
      }

      // ピローシェーディング検出: 輪郭 1px 内側の画素が全方向でほぼ均等に暗く、かつ左上/右下の明度差が極小か
      let tlSum = 0;
      let tlCount = 0;
      let brSum = 0;
      let brCount = 0;
      let rimDarkCount = 0;
      let rimTotal = 0;
      const midX = (minX + maxX) * 0.5;
      const midY = (minY + maxY) * 0.5;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          if (!isSolidBody(x, y) || borderMask[idx] === 1) continue;
          const adjBorder =
            borderMask[idx - 1] === 1 ||
            borderMask[idx + 1] === 1 ||
            borderMask[idx - w] === 1 ||
            borderMask[idx + w] === 1;
          if (!adjBorder) continue;
          const l = lumMap[idx]!;
          rimTotal++;
          if (l < minLum + (maxLum - minLum) * 0.45) rimDarkCount++;
          if (x < midX && y < midY) {
            tlSum += l;
            tlCount++;
          } else if (x > midX && y > midY) {
            brSum += l;
            brCount++;
          }
        }
      }
      if (rimTotal >= 12 && tlCount >= 3 && brCount >= 3 && valueContrast >= 0.2) {
        const symDark = rimDarkCount / rimTotal;
        const dirDiff = Math.abs(tlSum / tlCount - brSum / brCount) / Math.max(0.15, valueContrast);
        bandingRatio = Number(Math.max(0, Math.min(1, symDark * (1 - Math.min(1, dirDiff * 1.6)))).toFixed(2));
      }
    }

    const clippedEdges: CanvasEdge[] = [];
    if (touchTop && !allowedEdges.has("top")) clippedEdges.push("top");
    if (touchBottom && !allowedEdges.has("bottom")) clippedEdges.push("bottom");
    if (touchLeft && !allowedEdges.has("left")) clippedEdges.push("left");
    if (touchRight && !allowedEdges.has("right")) clippedEdges.push("right");
    const edge = clippedEdges.length > 0;

    const bbox: [number, number, number, number] | null =
      opaque > 0 ? [minX, minY, maxX + 1, maxY + 1] : null;
    const sortedPalette: string[] = [];
    for (const packed of colorNumSet) {
      sortedPalette.push(
        formatHexColor([(packed >>> 24) & 255, (packed >>> 16) & 255, (packed >>> 8) & 255, packed & 255]),
      );
    }
    sortedPalette.sort();

    frameStats.push({
      frame: f,
      opaque,
      coverage: total > 0 ? Number((opaque / total).toFixed(4)) : 0,
      colors: sortedPalette.length,
      paletteHex: sortedPalette,
      bbox,
      edge,
      semiAlpha,
      orphans,
      doubleOutlines,
      jaggies,
      valueContrast,
      bandingRatio,
    });

    const fPrefix = frames.length > 1 ? `frame[${f}]` : "frame[0]";
    if (opaque === 0) {
      warnings.push({
        severity: "warning",
        code: "W_EMPTY",
        path: fPrefix,
        message: `フレーム ${f} に不透明画素が 1 つもありません。`,
        hint: "座標がキャンバス外に出ていないか、color/ramp が透明になっていないか確認する。",
      });
    }
    if (!canvas.tile && !isNodePreview && edge) {
      warnings.push({
        severity: "warning",
        code: "W_CLIPPED",
        path: fPrefix,
        message: `フレーム ${f} の絵がキャンバス最外周 1px（${clippedEdges.join("/")}）に触れています（bbox=${bbox?.join(",")}）。端切れの恐れがあります。`,
        hint: "余白を 1px 残すか pixel.outline の placement を \"inside\" にする。意図した接地・振りかぶりの場合は canvas.allowEdges（例: [\"bottom\"]）または lintIgnore: [\"W_CLIPPED\"] を指定してください。",
      });
    }
    if (semiAlpha > 0) {
      warnings.push({
        severity: "warning",
        code: "W_SEMI_ALPHA",
        path: fPrefix,
        message: `フレーム ${f} に半透明画素（1<=a<=254）が ${semiAlpha} 個あります: ${formatCoords(semiCoords)}。`,
        hint: "ドット絵の意図的な影でなければ、不透明色（#rrggbb）か透明（#00000000）を使う。",
      });
    }
    if (orphans.length > 0) {
      warnings.push({
        severity: "warning",
        code: "W_ORPHAN_PIXEL",
        path: fPrefix,
        message: `フレーム ${f} に周囲 8 近傍から孤立した 1px ドットが ${orphans.length} 個あります: ${formatCoords(orphans)}。`,
        hint: "意図したきらめき等でなければ pixel.patch で消すか、元図形の位置・太さを見直す。",
      });
    }
    if (doubleOutlines.length >= 2) {
      warnings.push({
        severity: "warning",
        code: "W_DOUBLE_OUTLINE",
        path: fPrefix,
        message: `フレーム ${f} の外周輪郭に L 字二重角候補が ${doubleOutlines.length} 箇所あります: ${formatCoords(doubleOutlines)}。`,
        hint: "pixel.outline の connectivity を 4 にするか、cleanDoubles: true を検討する。",
      });
    }
  }

  // タイル境界継ぎ目診断
  let tileSeam: TileSeamStats | undefined;
  if (canvas.tile && frames.length > 0) {
    const buf = frames[0]!;
    const w = buf.width;
    const h = buf.height;
    let hSeamSum = 0;
    for (let y = 0; y < h; y++) {
      hSeamSum += rgbDiff(buf.rgba, (y * w + (w - 1)) * 4, buf.rgba, (y * w + 0) * 4);
    }
    let vSeamSum = 0;
    for (let x = 0; x < w; x++) {
      vSeamSum += rgbDiff(buf.rgba, ((h - 1) * w + x) * 4, buf.rgba, (0 * w + x) * 4);
    }
    let intSum = 0;
    let intCount = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x + 1 < w) {
          intSum += rgbDiff(buf.rgba, (y * w + x) * 4, buf.rgba, (y * w + x + 1) * 4);
          intCount++;
        }
        if (y + 1 < h) {
          intSum += rgbDiff(buf.rgba, (y * w + x) * 4, buf.rgba, ((y + 1) * w + x) * 4);
          intCount++;
        }
      }
    }
    const horizontalSeamDiff = Number((hSeamSum / Math.max(1, h)).toFixed(2));
    const verticalSeamDiff = Number((vSeamSum / Math.max(1, w)).toFixed(2));
    const interiorDiff = Number((intSum / Math.max(1, intCount)).toFixed(2));
    tileSeam = { horizontalSeamDiff, verticalSeamDiff, interiorDiff };

    const threshold = Math.max(38, interiorDiff * 2.3);
    if (horizontalSeamDiff > threshold || verticalSeamDiff > threshold) {
      warnings.push({
        severity: "warning",
        code: "W_TILE_SEAM",
        path: "tile",
        message: `タイル境界の色差が内部より大きく継ぎ目が目立つ恐れがあります（左右=${horizontalSeamDiff}, 上下=${verticalSeamDiff}, 内部平均=${interiorDiff}）。`,
        hint: "3x3 確認シートで継ぎ目を見て、brickW/brickH をキャンバス幅の約数にするか wrap: true / tile: true を確認する。目地と明部ベベルが境界に重なっている場合は offset を 1〜2px ずらすと解消しやすい。",
      });
    }
  }

  // ループ継ぎ目診断
  let loopSeam: LoopSeamStats | undefined;
  if (canvas.loop && frames.length > 2) {
    let stepSum = 0;
    for (let i = 0; i < frames.length - 1; i++) {
      stepSum += frameDiff(frames[i]!, frames[i + 1]!);
    }
    const avgStepDiff = Number((stepSum / (frames.length - 1)).toFixed(2));
    const seamDiff = Number(frameDiff(frames[frames.length - 1]!, frames[0]!).toFixed(2));
    loopSeam = { seamDiff, avgStepDiff };
    if (seamDiff > Math.max(14, avgStepDiff * 2.2)) {
      warnings.push({
        severity: "warning",
        code: "W_LOOP_SEAM",
        path: "loop",
        message: `ループの継ぎ目（最終→先頭）の変化量（${seamDiff}）が隣接フレーム平均（${avgStepDiff}）より大きく跳んでいます。`,
        hint: "sin(t * TAU) 等の周期式や、先頭と末尾がつながる keys に調整する。",
      });
    }
  }

  const filteredWarnings =
    ignoredCodes.size > 0 ? warnings.filter((w) => !ignoredCodes.has(w.code)) : warnings;
  const allColorsHex: string[] = [];
  for (const packed of allColorNums) {
    allColorsHex.push(
      formatHexColor([(packed >>> 24) & 255, (packed >>> 16) & 255, (packed >>> 8) & 255, packed & 255]),
    );
  }
  allColorsHex.sort();
  return {
    frames: frameStats,
    totalColors: allColorsHex.length,
    allColorsHex,
    tileSeam,
    loopSeam,
    warnings: filteredWarnings,
  };
}
