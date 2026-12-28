// Phase 38: 汎用静止画・単発 UI / タイトル / ピクチャ / パララックス出力アセンブラ（純粋 TS）。
// ミクセルゼロの厳密整数拡大、任意トリミング・余白・水平反転（法線 X 反転対応）・
// 固定サイズ canvas（cover / contain / tile / none）・同期 HD-2D 4ch チャンネル変換をサポートする。

import type { Rgba } from "../graph/types";
import { PixelBuffer } from "./buffer";
import { bakeNormalOverrideIfNeeded, copyPixelMeta } from "./channels";
import { parseRpgMakerHexColor, type RpgMakerCellAlign } from "./rpgmakerTier2";

export type GenericImageFit = "none" | "cover" | "contain" | "tile";

export const VALID_GENERIC_IMAGE_FITS: readonly GenericImageFit[] = ["none", "cover", "contain", "tile"] as const;

export const GENERIC_IMAGE_MAX_DIM = 4096;

export interface GenericImageOptions {
  readonly name: string;
  readonly source: string;
  /** 厳密整数拡大倍率（1〜16）。省略時は width/height と fit に応じて自動算出、未指定時は 1。 */
  readonly scale?: number;
  /** 出力幅（px）。height と併用または単独指定でキャンバス寸法を固定する。 */
  readonly width?: number;
  /** 出力高さ（px）。 */
  readonly height?: number;
  /** width / height 指定時のフィット方式（既定: width/height 指定時は "cover"、未指定時は "none"）。 */
  readonly fit?: GenericImageFit;
  /** contain / none 時の配置揃え（既定: "center"）。 */
  readonly align?: RpgMakerCellAlign;
  /** 透過余白の背景塗りつぶし色（#RRGGBB / #RRGGBBAA、省略時は透明）。 */
  readonly bgColor?: string;
  /** 透明余白を自動トリミングするか（既定 false）。 */
  readonly trim?: boolean;
  /** 周囲余白（px、既定 0）。 */
  readonly padPx?: number;
  /** 水平反転（法線マップ X 成分も同期反転）。 */
  readonly flipX?: boolean;
  /** HD-2D 4ch 出力用に事前法線焼き込みを行うか。 */
  readonly hd2dChannels?: boolean;
}

export interface GenericImageResult {
  readonly name: string;
  readonly source: string;
  readonly buffer: PixelBuffer;
  readonly scale: number;
  readonly fit: GenericImageFit;
  readonly trimmedRect: readonly [number, number, number, number];
  readonly placementOffset: readonly [number, number];
  readonly warnings: readonly string[];
}

function blendPixelOver(
  dstRgba: Uint8Array,
  dp: number,
  sr: number,
  sg: number,
  sb: number,
  sa: number,
): void {
  if (sa === 0) return;
  const da = dstRgba[dp + 3]!;
  if (sa === 255 || da === 0) {
    dstRgba[dp] = sr;
    dstRgba[dp + 1] = sg;
    dstRgba[dp + 2] = sb;
    dstRgba[dp + 3] = sa;
    return;
  }
  const inv = (255 - sa) / 255;
  const outAF = sa + da * inv;
  if (outAF <= 0) return;
  dstRgba[dp] = Math.max(0, Math.min(255, Math.round((sr * sa + dstRgba[dp]! * da * inv) / outAF)));
  dstRgba[dp + 1] = Math.max(0, Math.min(255, Math.round((sg * sa + dstRgba[dp + 1]! * da * inv) / outAF)));
  dstRgba[dp + 2] = Math.max(0, Math.min(255, Math.round((sb * sa + dstRgba[dp + 2]! * da * inv) / outAF)));
  dstRgba[dp + 3] = Math.max(0, Math.min(255, Math.round(outAF)));
}

function fillBg(buf: PixelBuffer, color: Rgba, initFlatNormal = false): void {
  const norm = initFlatNormal && color[3] > 0 ? buf.ensureNormalOverride() : null;
  for (let i = 0; i < buf.rgba.length; i += 4) {
    buf.rgba[i] = color[0];
    buf.rgba[i + 1] = color[1];
    buf.rgba[i + 2] = color[2];
    buf.rgba[i + 3] = color[3];
    if (norm) {
      norm[i] = 128;
      norm[i + 1] = 128;
      norm[i + 2] = 255;
      norm[i + 3] = color[3];
    }
  }
}

function computeOpaqueBounds(buf: PixelBuffer): { x: number; y: number; w: number; h: number } | null {
  let minX = buf.width;
  let minY = buf.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < buf.height; y++) {
    for (let x = 0; x < buf.width; x++) {
      if (buf.rgba[(y * buf.width + x) * 4 + 3]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function cropBufferWithMeta(src: PixelBuffer, rx: number, ry: number, rw: number, rh: number): PixelBuffer {
  const out = new PixelBuffer(rw, rh);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const si = (ry + y) * src.width + (rx + x);
      const di = y * rw + x;
      const sp = si * 4;
      const dp = di * 4;
      out.rgba[dp] = src.rgba[sp]!;
      out.rgba[dp + 1] = src.rgba[sp + 1]!;
      out.rgba[dp + 2] = src.rgba[sp + 2]!;
      out.rgba[dp + 3] = src.rgba[sp + 3]!;
      copyPixelMeta(src, si, out, di, false);
    }
  }
  return out;
}

function computePlacementOffset(
  outW: number,
  outH: number,
  scaledW: number,
  scaledH: number,
  align: RpgMakerCellAlign,
  padPx: number,
): readonly [number, number] {
  const innerW = Math.max(0, outW - padPx * 2);
  const innerH = Math.max(0, outH - padPx * 2);
  if (align === "top-left") return [padPx, padPx];
  const ox = padPx + Math.floor((innerW - scaledW) / 2);
  const oy = align === "bottom-center" ? padPx + (innerH - scaledH) : padPx + Math.floor((innerH - scaledH) / 2);
  return [ox, oy];
}

/** 1 フレームの PixelBuffer から汎用単体 PNG バッファを厳密整数拡大で構築する。 */
export function assembleGenericImage(src: PixelBuffer, options: GenericImageOptions): GenericImageResult {
  const padPx = options.padPx ?? 0;
  if (!Number.isInteger(padPx) || padPx < 0 || padPx > 256) {
    throw new Error(`画像 "${options.name}": padPx (${padPx}) は 0〜256 の整数で指定してください。`);
  }
  const useTrim = options.trim === true;
  const flipX = options.flipX === true;
  const align: RpgMakerCellAlign = options.align ?? "center";
  const hasTargetSize = options.width !== undefined || options.height !== undefined;
  const fit: GenericImageFit = options.fit ?? (hasTargetSize ? "cover" : "none");
  const warnings: string[] = [];

  if (
    options.width !== undefined &&
    (!Number.isInteger(options.width) || options.width < 1 || options.width > GENERIC_IMAGE_MAX_DIM)
  ) {
    throw new Error(`画像 "${options.name}": width (${options.width}) は 1〜${GENERIC_IMAGE_MAX_DIM} の整数で指定してください。`);
  }
  if (
    options.height !== undefined &&
    (!Number.isInteger(options.height) || options.height < 1 || options.height > GENERIC_IMAGE_MAX_DIM)
  ) {
    throw new Error(`画像 "${options.name}": height (${options.height}) は 1〜${GENERIC_IMAGE_MAX_DIM} の整数で指定してください。`);
  }
  if (
    options.scale !== undefined &&
    (!Number.isInteger(options.scale) || options.scale < 1 || options.scale > 16)
  ) {
    throw new Error(`画像 "${options.name}": scale (${options.scale}) は 1〜16 の整数で指定してください。`);
  }

  let parsedBg: Rgba | undefined;
  if (options.bgColor) {
    const c = parseRpgMakerHexColor(options.bgColor);
    if (!c) {
      throw new Error(`画像 "${options.name}": bgColor "${options.bgColor}" は #RRGGBB または #RRGGBBAA 形式で指定してください。`);
    }
    parsedBg = c;
  }

  const bakedSrc = options.hd2dChannels ? bakeNormalOverrideIfNeeded(src, { tile: fit === "tile" }) : src;
  let work = bakedSrc;
  let trimmedRect: readonly [number, number, number, number] = [0, 0, src.width, src.height];
  if (useTrim) {
    const bounds = computeOpaqueBounds(bakedSrc);
    if (!bounds) {
      warnings.push(`画像 "${options.name}": 描画フレームが完全に透明のためトリミングをスキップしました。`);
    } else {
      work = cropBufferWithMeta(bakedSrc, bounds.x, bounds.y, bounds.w, bounds.h);
      trimmedRect = [bounds.x, bounds.y, bounds.w, bounds.h];
    }
  }

  // 整数倍率の決定（単軸 width/height 指定時は指定軸のみから倍率を算出する）
  if (
    (options.width !== undefined && padPx * 2 >= options.width) ||
    (options.height !== undefined && padPx * 2 >= options.height)
  ) {
    throw new Error(
      `画像 "${options.name}": padPx (${padPx}px × 2) が出力サイズ（${options.width ?? "auto"}x${options.height ?? "auto"}）以上になり描画領域が残りません。`,
    );
  }

  let scale: number;
  if (options.scale !== undefined) {
    scale = options.scale;
  } else if (hasTargetSize) {
    const ratios: number[] = [];
    if (options.width !== undefined) ratios.push(Math.max(1, options.width - padPx * 2) / work.width);
    if (options.height !== undefined) ratios.push(Math.max(1, options.height - padPx * 2) / work.height);
    if (fit === "cover") {
      scale = Math.max(1, Math.min(16, Math.ceil(Math.max(...ratios))));
    } else if (fit === "contain") {
      scale = Math.max(1, Math.min(16, Math.floor(Math.min(...ratios))));
    } else {
      scale = 1;
    }
  } else {
    scale = 1;
  }

  const scaledW = work.width * scale;
  const scaledH = work.height * scale;
  const outW = options.width ?? scaledW + padPx * 2;
  const outH = options.height ?? scaledH + padPx * 2;

  if (outW > GENERIC_IMAGE_MAX_DIM || outH > GENERIC_IMAGE_MAX_DIM) {
    throw new Error(
      `画像 "${options.name}": 出力サイズ（${outW}x${outH}）が上限 ${GENERIC_IMAGE_MAX_DIM}px を超えています。scale または width/height を見直してください。`,
    );
  }

  const out = new PixelBuffer(outW, outH);
  if (parsedBg) fillBg(out, parsedBg, Boolean(options.hd2dChannels));

  const clipX0 = padPx;
  const clipY0 = padPx;
  const clipX1 = Math.max(padPx, outW - padPx);
  const clipY1 = Math.max(padPx, outH - padPx);

  if (fit === "tile") {
    for (let y = clipY0; y < clipY1; y++) {
      const sy = Math.floor(((y - clipY0) % scaledH) / scale);
      for (let x = clipX0; x < clipX1; x++) {
        const rawSx = Math.floor(((x - clipX0) % scaledW) / scale);
        const sx = flipX ? work.width - 1 - rawSx : rawSx;
        const si = sy * work.width + sx;
        const di = y * outW + x;
        const sp = si * 4;
        const dp = di * 4;
        const sa = work.rgba[sp + 3]!;
        const prevDa = out.rgba[dp + 3]!;
        blendPixelOver(out.rgba, dp, work.rgba[sp]!, work.rgba[sp + 1]!, work.rgba[sp + 2]!, sa);
        if (sa > 0) copyPixelMeta(work, si, out, di, flipX, sa, prevDa);
      }
    }
    return {
      name: options.name,
      source: options.source,
      buffer: out,
      scale,
      fit,
      trimmedRect,
      placementOffset: [clipX0, clipY0],
      warnings,
    };
  }

  const [ox, oy] = computePlacementOffset(outW, outH, scaledW, scaledH, align, padPx);
  const x0 = Math.max(clipX0, ox);
  const y0 = Math.max(clipY0, oy);
  const x1 = Math.min(clipX1, ox + scaledW);
  const y1 = Math.min(clipY1, oy + scaledH);
  for (let y = y0; y < y1; y++) {
    const sy = Math.floor((y - oy) / scale);
    for (let x = x0; x < x1; x++) {
      const rawSx = Math.floor((x - ox) / scale);
      const sx = flipX ? work.width - 1 - rawSx : rawSx;
      const si = sy * work.width + sx;
      const di = y * outW + x;
      const sp = si * 4;
      const dp = di * 4;
      const sa = work.rgba[sp + 3]!;
      const prevDa = out.rgba[dp + 3]!;
      blendPixelOver(out.rgba, dp, work.rgba[sp]!, work.rgba[sp + 1]!, work.rgba[sp + 2]!, sa);
      if (sa > 0) copyPixelMeta(work, si, out, di, flipX, sa, prevDa);
    }
  }

  const innerW = Math.max(0, outW - padPx * 2);
  const innerH = Math.max(0, outH - padPx * 2);
  if (hasTargetSize && fit === "cover" && (scaledW < innerW || scaledH < innerH)) {
    warnings.push(
      `画像 "${options.name}": scale=${scale}x の拡大後サイズ（${scaledW}x${scaledH}）が目標サイズ（${outW}x${outH}）未満のため余白が生じます。`,
    );
  }
  if (hasTargetSize && (fit === "contain" || fit === "none") && (scaledW > innerW || scaledH > innerH)) {
    warnings.push(
      `画像 "${options.name}": scale=${scale}x の拡大後サイズ（${scaledW}x${scaledH}）が目標サイズ（${outW}x${outH}）を超えるため端が切り取られます。`,
    );
  }

  return {
    name: options.name,
    source: options.source,
    buffer: out,
    scale,
    fit,
    trimmedRect,
    placementOffset: [ox, oy],
    warnings,
  };
}

/** シーン事前抽出チャンネル（normal/emissive/specular）を assembleGenericImage と同一座標で整数サンプリングする。 */
export function scaleGenericImageChannel(
  src: PixelBuffer,
  outW: number,
  outH: number,
  scale: number,
  fit: GenericImageFit,
  trimmedRect: readonly [number, number, number, number],
  placementOffset: readonly [number, number],
  flipX: boolean,
  isNormal: boolean,
  bgFill?: Rgba,
  padPx = 0,
): PixelBuffer {
  const [tx, ty, tw, th] = trimmedRect;
  const work =
    tx === 0 && ty === 0 && tw === src.width && th === src.height
      ? src
      : cropBufferWithMeta(src, tx, ty, tw, th);
  const out = new PixelBuffer(outW, outH);
  if (bgFill && bgFill[3] > 0) fillBg(out, bgFill);
  const scaledW = work.width * scale;
  const scaledH = work.height * scale;
  const safePad = Math.max(0, Math.floor(padPx));
  const clipX0 = safePad;
  const clipY0 = safePad;
  const clipX1 = Math.max(safePad, outW - safePad);
  const clipY1 = Math.max(safePad, outH - safePad);

  const writeSample = (sx: number, sy: number, dx: number, dy: number): void => {
    const sp = (sy * work.width + sx) * 4;
    const sa = work.rgba[sp + 3]!;
    if (sa === 0) return;
    const dp = (dy * outW + dx) * 4;
    const sr = isNormal && flipX ? 255 - work.rgba[sp]! : work.rgba[sp]!;
    const sg = work.rgba[sp + 1]!;
    const sb = work.rgba[sp + 2]!;
    const da = out.rgba[dp + 3]!;
    if (da === 0 || sa === 255) {
      out.rgba[dp] = sr;
      out.rgba[dp + 1] = sg;
      out.rgba[dp + 2] = sb;
      out.rgba[dp + 3] = sa;
      return;
    }
    // 背景色とアルベド合成アルファを一致させる（半透明画素が背景の法線/光沢を穴あけしないようにする）
    const outA = Math.max(0, Math.min(255, Math.round(sa + (da * (255 - sa)) / 255)));
    if (isNormal) {
      if (sa >= 128) {
        out.rgba[dp] = sr;
        out.rgba[dp + 1] = sg;
        out.rgba[dp + 2] = sb;
      }
      out.rgba[dp + 3] = outA;
    } else {
      blendPixelOver(out.rgba, dp, sr, sg, sb, sa);
      out.rgba[dp + 3] = outA;
    }
  };

  if (fit === "tile") {
    for (let y = clipY0; y < clipY1; y++) {
      const sy = Math.floor(((y - clipY0) % scaledH) / scale);
      for (let x = clipX0; x < clipX1; x++) {
        const rawSx = Math.floor(((x - clipX0) % scaledW) / scale);
        const sx = flipX ? work.width - 1 - rawSx : rawSx;
        writeSample(sx, sy, x, y);
      }
    }
    return out;
  }

  const [ox, oy] = placementOffset;
  const x0 = Math.max(clipX0, ox);
  const y0 = Math.max(clipY0, oy);
  const x1 = Math.min(clipX1, ox + scaledW);
  const y1 = Math.min(clipY1, oy + scaledH);
  for (let y = y0; y < y1; y++) {
    const sy = Math.floor((y - oy) / scale);
    for (let x = x0; x < x1; x++) {
      const rawSx = Math.floor((x - ox) / scale);
      const sx = flipX ? work.width - 1 - rawSx : rawSx;
      writeSample(sx, sy, x, y);
    }
  }
  return out;
}
