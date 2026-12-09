// ブラウザ <canvas> への整数グリッド描画ユーティリティ。

import { parseHexColor, type PixelBuffer } from "@pxgraph/core";

export type PreviewBg = "dark" | "light" | "checker";

export interface StrokePreviewPixel {
  x: number;
  y: number;
  hex: string | null;
}

export type DiffOverlayMode = "none" | "highlight" | "before";

/** PixelBuffer をそのまま <canvas>（実ピクセルサイズ）へ書き込む。拡大は CSS `image-rendering: pixelated` で行う。 */
export function blitBufferToCanvas(
  canvas: HTMLCanvasElement,
  buffer: PixelBuffer,
  options?: {
    silhouette?: boolean;
    silhouetteColor?: readonly [number, number, number, number];
    onionPrev?: PixelBuffer;
    onionNext?: PixelBuffer;
    strokeOverlay?: readonly StrokePreviewPixel[];
    diffCompare?: PixelBuffer | null;
    diffMode?: DiffOverlayMode;
  },
): void {
  const effectiveBuf =
    options?.diffMode === "before" &&
    options.diffCompare &&
    options.diffCompare.width === buffer.width &&
    options.diffCompare.height === buffer.height
      ? options.diffCompare
      : buffer;
  const w = effectiveBuf.width;
  const h = effectiveBuf.height;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const img = ctx.createImageData(w, h);
  const dst = img.data;
  const src = effectiveBuf.rgba;

  if (options?.silhouette) {
    const [sr, sg, sb, sa] = options.silhouetteColor ?? [232, 236, 244, 255];
    for (let i = 0; i < src.length; i += 4) {
      if (src[i + 3]! > 0) {
        dst[i] = sr;
        dst[i + 1] = sg;
        dst[i + 2] = sb;
        dst[i + 3] = sa;
      }
    }
  } else {
    if (options?.onionPrev && options.onionPrev.width === w && options.onionPrev.height === h) {
      const prev = options.onionPrev.rgba;
      for (let i = 0; i < prev.length; i += 4) {
        if (prev[i + 3]! > 0) {
          dst[i] = Math.round(prev[i]! * 0.55 + 72 * 0.45);
          dst[i + 1] = Math.round(prev[i + 1]! * 0.55 + 172 * 0.45);
          dst[i + 2] = Math.round(prev[i + 2]! * 0.55 + 255 * 0.45);
          dst[i + 3] = Math.round(prev[i + 3]! * 0.28);
        }
      }
    }
    if (options?.onionNext && options.onionNext.width === w && options.onionNext.height === h) {
      const next = options.onionNext.rgba;
      for (let i = 0; i < next.length; i += 4) {
        if (next[i + 3]! > 0) {
          const na = Math.round(next[i + 3]! * 0.24);
          const nr = Math.round(next[i]! * 0.55 + 255 * 0.45);
          const ng = Math.round(next[i + 1]! * 0.55 + 96 * 0.45);
          const nb = Math.round(next[i + 2]! * 0.55 + 148 * 0.45);
          if (dst[i + 3] === 0) {
            dst[i] = nr;
            dst[i + 1] = ng;
            dst[i + 2] = nb;
            dst[i + 3] = na;
          } else {
            dst[i] = Math.round((dst[i]! + nr) * 0.5);
            dst[i + 1] = Math.round((dst[i + 1]! + ng) * 0.5);
            dst[i + 2] = Math.round((dst[i + 2]! + nb) * 0.5);
            dst[i + 3] = Math.min(255, dst[i + 3]! + Math.round(na * 0.6));
          }
        }
      }
    }
    // 現行フレームを上からアルファ合成
    for (let i = 0; i < src.length; i += 4) {
      const sa = src[i + 3]!;
      if (sa === 0) continue;
      if (sa === 255 || dst[i + 3] === 0) {
        dst[i] = src[i]!;
        dst[i + 1] = src[i + 1]!;
        dst[i + 2] = src[i + 2]!;
        dst[i + 3] = sa;
      } else {
        const af = sa / 255;
        const da = dst[i + 3]! / 255;
        const outA = af + da * (1 - af);
        dst[i] = Math.round((src[i]! * af + dst[i]! * da * (1 - af)) / outA);
        dst[i + 1] = Math.round((src[i + 1]! * af + dst[i + 1]! * da * (1 - af)) / outA);
        dst[i + 2] = Math.round((src[i + 2]! * af + dst[i + 2]! * da * (1 - af)) / outA);
        dst[i + 3] = Math.round(outA * 255);
      }
    }
  }

  // AI 外部変更の差分ハイライト表示
  if (
    options?.diffMode === "highlight" &&
    options.diffCompare &&
    options.diffCompare.width === w &&
    options.diffCompare.height === h
  ) {
    const prev = options.diffCompare.rgba;
    for (let i = 0; i < src.length; i += 4) {
      const changed =
        src[i] !== prev[i] ||
        src[i + 1] !== prev[i + 1] ||
        src[i + 2] !== prev[i + 2] ||
        src[i + 3] !== prev[i + 3];
      if (!changed) continue;
      if (src[i + 3]! === 0) {
        // 消えた画素は琥珀色でマーキング
        dst[i] = 255;
        dst[i + 1] = 186;
        dst[i + 2] = 66;
        dst[i + 3] = 175;
      } else {
        // 変化・追加された画素はマゼンタハイライトを合成
        dst[i] = Math.round(dst[i]! * 0.45 + 255 * 0.55);
        dst[i + 1] = Math.round(dst[i + 1]! * 0.45 + 64 * 0.55);
        dst[i + 2] = Math.round(dst[i + 2]! * 0.45 + 168 * 0.55);
        dst[i + 3] = 255;
      }
    }
  }

  // ドラッグ中の 1px タッチアッププレビューを即座に合成
  if (options?.strokeOverlay && !options.silhouette) {
    for (const px of options.strokeOverlay) {
      if (px.x < 0 || px.y < 0 || px.x >= w || px.y >= h) continue;
      const idx = (px.y * w + px.x) * 4;
      if (px.hex === null) {
        dst[idx] = 0;
        dst[idx + 1] = 0;
        dst[idx + 2] = 0;
        dst[idx + 3] = 0;
      } else {
        const rgba = parseHexColor(px.hex);
        if (rgba) {
          dst[idx] = rgba[0];
          dst[idx + 1] = rgba[1];
          dst[idx + 2] = rgba[2];
          dst[idx + 3] = rgba[3];
        }
      }
    }
  }

  ctx.putImageData(img, 0, 0);
}

/** 2D タンジェント空間法線マップを用いたリアルタイム松明ライトプレビューを描画する。 */
export function blitNormalLitToCanvas(
  canvas: HTMLCanvasElement,
  albedo: PixelBuffer,
  normalBuf: PixelBuffer,
  lightNormX: number,
  lightNormY: number,
  strokeOverlay?: readonly StrokePreviewPixel[],
): void {
  const w = albedo.width;
  const h = albedo.height;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const img = ctx.createImageData(w, h);
  const dst = img.data;
  const src = albedo.rgba;
  const nrm = normalBuf.rgba;
  const lightZ = 0.52;

  for (let y = 0; y < h; y++) {
    const py = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = src[i + 3]!;
      if (a === 0) continue;

      const px = (x + 0.5) / w;
      const dx = lightNormX - px;
      const dy = -(lightNormY - py); // タンジェント法線空間 +Y 上向きに揃える
      const dist = Math.hypot(dx, dy, lightZ);
      const lx = dx / dist;
      const ly = dy / dist;
      const lz = lightZ / dist;

      const na = nrm[i + 3]!;
      let nx = 0;
      let ny = 0;
      let nz = 1;
      if (na > 0) {
        nx = (nrm[i]! / 255) * 2 - 1;
        ny = (nrm[i + 1]! / 255) * 2 - 1;
        nz = (nrm[i + 2]! / 255) * 2 - 1;
      }

      const ndotl = Math.max(0, nx * lx + ny * ly + nz * lz);
      const atten = 1 / (1 + 1.35 * (dx * dx + dy * dy));
      const diffuse = ndotl * atten;

      // Blinn-Phong ハーフベクトルによる控えめなスペキュラ
      const hx = lx;
      const hy = ly;
      const hz = lz + 1;
      const hLen = Math.hypot(hx, hy, hz) || 1;
      const ndoth = Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen);
      const pIdx = y * w + x;
      const specFactor = albedo.specularMap[pIdx]! > 0 ? albedo.specularMap[pIdx]! / 255 : 0.35;
      const spec = Math.pow(ndoth, 14) * (0.18 + specFactor * 0.42) * atten;
      const em = albedo.emissiveMap[pIdx]! / 255;

      const ambR = 0.32;
      const ambG = 0.35;
      const ambB = 0.46;
      const lightR = Math.max(em * 1.15, ambR + diffuse * 1.18 + spec * 1.15);
      const lightG = Math.max(em * 1.15, ambG + diffuse * 1.06 + spec * 1.05);
      const lightB = Math.max(em * 1.15, ambB + diffuse * 0.88 + spec * 0.92);

      dst[i] = Math.max(0, Math.min(255, Math.round(src[i]! * lightR)));
      dst[i + 1] = Math.max(0, Math.min(255, Math.round(src[i + 1]! * lightG)));
      dst[i + 2] = Math.max(0, Math.min(255, Math.round(src[i + 2]! * lightB)));
      dst[i + 3] = a;
    }
  }

  if (strokeOverlay) {
    for (const px of strokeOverlay) {
      if (px.x < 0 || px.y < 0 || px.x >= w || px.y >= h) continue;
      const idx = (px.y * w + px.x) * 4;
      if (px.hex === null) {
        dst[idx] = 0;
        dst[idx + 1] = 0;
        dst[idx + 2] = 0;
        dst[idx + 3] = 0;
      } else {
        const rgba = parseHexColor(px.hex);
        if (rgba) {
          dst[idx] = rgba[0];
          dst[idx + 1] = rgba[1];
          dst[idx + 2] = rgba[2];
          dst[idx + 3] = rgba[3];
        }
      }
    }
  }

  ctx.putImageData(img, 0, 0);
}

/** 2 つのバッファ間の差分画素数を返す。サイズ不一致時は新バッファ総画素数を返す。 */
export function countDiffPixels(before: PixelBuffer | null, after: PixelBuffer | null): number {
  if (!before || !after) return 0;
  if (before.width !== after.width || before.height !== after.height) {
    return after.width * after.height;
  }
  let diff = 0;
  const a = before.rgba;
  const b = after.rgba;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) {
      diff++;
    }
  }
  return diff;
}

/** 3×3 タイルプレビューを <canvas> へ描画する。 */
export function blitTile3x3ToCanvas(
  canvas: HTMLCanvasElement,
  buffer: PixelBuffer,
  strokeOverlay?: readonly StrokePreviewPixel[],
): void {
  const w = buffer.width;
  const h = buffer.height;
  const tw = w * 3;
  const th = h * 3;
  if (canvas.width !== tw) canvas.width = tw;
  if (canvas.height !== th) canvas.height = th;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const single = new Uint8ClampedArray(buffer.rgba);
  if (strokeOverlay) {
    for (const px of strokeOverlay) {
      if (px.x < 0 || px.y < 0 || px.x >= w || px.y >= h) continue;
      const idx = (px.y * w + px.x) * 4;
      if (px.hex === null) {
        single[idx] = 0;
        single[idx + 1] = 0;
        single[idx + 2] = 0;
        single[idx + 3] = 0;
      } else {
        const rgba = parseHexColor(px.hex);
        if (rgba) {
          single[idx] = rgba[0];
          single[idx + 1] = rgba[1];
          single[idx + 2] = rgba[2];
          single[idx + 3] = rgba[3];
        }
      }
    }
  }

  const img = ctx.createImageData(tw, th);
  const dst = img.data;
  for (let ty = 0; ty < 3; ty++) {
    for (let tx = 0; tx < 3; tx++) {
      for (let y = 0; y < h; y++) {
        const srcRow = y * w * 4;
        const dstRow = ((ty * h + y) * tw + tx * w) * 4;
        dst.set(single.subarray(srcRow, srcRow + w * 4), dstRow);
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** バッファの (x, y) 画素の色を #rrggbb として読む。透明なら null。 */
export function samplePixelHex(buffer: PixelBuffer, x: number, y: number): string | null {
  if (x < 0 || y < 0 || x >= buffer.width || y >= buffer.height) return null;
  const i = (y * buffer.width + x) * 4;
  const a = buffer.rgba[i + 3]!;
  if (a === 0) return null;
  const r = buffer.rgba[i]!.toString(16).padStart(2, "0");
  const g = buffer.rgba[i + 1]!.toString(16).padStart(2, "0");
  const b = buffer.rgba[i + 2]!.toString(16).padStart(2, "0");
  return `#${r}${g}${b}`;
}
