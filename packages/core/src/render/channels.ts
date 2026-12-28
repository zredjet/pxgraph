// Phase 9: HD-2D マルチチャンネル抽出（Emissive マップ / Specular マップ）。
// 外部依存ゼロ・完全決定的。Godot 4 CanvasTexture / Unity URP 2D / カスタムシェーダ向け。

import { FLAG_SHADOW, PixelBuffer } from "./buffer";
import { generateNormalMap, type NormalMapOptions } from "./normal";

export interface Hd2dChannelBuffers {
  readonly normal: PixelBuffer;
  readonly emissive: PixelBuffer;
  readonly specular: PixelBuffer;
}

/**
 * 1x 論理解像度の PixelBuffer に対し、未設定画素へタンジェント空間法線を事前焼き込み（normalOverride）する。
 * 整数拡大（scalePixelBufferNearest）やシート結合の前に呼ぶことで、拡大後の 1px ソベル滲みや
 * 左右反転時の法線破綻を防ぎ、くっきりしたドット絵法線を保持する。
 */
export function bakeNormalOverrideIfNeeded(
  src: PixelBuffer,
  options: NormalMapOptions = {},
): PixelBuffer {
  const out = src.clone();
  const generated = generateNormalMap(src, options);
  const dstNorm = out.ensureNormalOverride();
  const total = src.width * src.height;
  for (let idx = 0; idx < total; idx++) {
    const p4 = idx * 4;
    if (dstNorm[p4 + 3]! > 0) continue;
    const ga = generated.rgba[p4 + 3]!;
    if (ga === 0) continue;
    dstNorm[p4] = generated.rgba[p4]!;
    dstNorm[p4 + 1] = generated.rgba[p4 + 1]!;
    dstNorm[p4 + 2] = generated.rgba[p4 + 2]!;
    dstNorm[p4 + 3] = ga;
  }
  return out;
}

export interface EmissiveMapOptions {
  /**
   * true の場合、非発光の不透明画素を透明ではなく「不透明な黒 [0, 0, 0, a]」で出力し、
   * 発光画素のアルファも元画素の被覆率 a を保持する（RGB のみ em/255 で 1 回だけスケール）。
   * Deferred / G-Buffer 合成で前景キャラが背後のクリスタル発光を正しく遮蔽し、二重減衰も防ぐ。
   */
  opaqueOccluder?: boolean;
}

/**
 * 1 画素ぶんの HD-2D メタデータ（height / flags / emissive / specular / normalOverride）を転送する。
 * `flipNormalX: true` のときはタンジェント法線の X 成分（R チャンネル）を `255 - r` へ反転する。
 * `preserveSurfaceIfTranslucent: true` かつ転送先が不透明・転送元が半透明（sa < 128）の場合は、
 * 下地の法線・光沢を壊さず発光のみ最大値合成する。
 */
export function copyPixelMeta(
  src: PixelBuffer,
  si: number,
  dst: PixelBuffer,
  di: number,
  flipNormalX = false,
  srcAlpha = 255,
  prevDstAlpha = 0,
): void {
  if (prevDstAlpha > 0 && srcAlpha < 128) {
    const weightedEm = Math.round((src.emissiveMap[si]! * srcAlpha) / 255);
    if (weightedEm > dst.emissiveMap[di]!) {
      dst.emissiveMap[di] = weightedEm;
    }
    return;
  }
  dst.rampId[di] = src.rampId[si]!;
  dst.heightMap[di] = src.heightMap[si]!;
  dst.layerId[di] = src.layerId[si]!;
  dst.flags[di] = src.flags[si]!;
  dst.emissiveMap[di] = src.emissiveMap[si]!;
  dst.specularMap[di] = src.specularMap[si]!;
  const sp = si * 4;
  if (src.normalOverride !== null && src.normalOverride[sp + 3]! > 0) {
    const dstNorm = dst.ensureNormalOverride();
    const dp = di * 4;
    const nr = src.normalOverride[sp]!;
    dstNorm[dp] = flipNormalX ? 255 - nr : nr;
    dstNorm[dp + 1] = src.normalOverride[sp + 1]!;
    dstNorm[dp + 2] = src.normalOverride[sp + 2]!;
    dstNorm[dp + 3] = src.normalOverride[sp + 3]!;
  } else if (dst.normalOverride !== null) {
    const dp = di * 4;
    dst.normalOverride[dp] = 0;
    dst.normalOverride[dp + 1] = 0;
    dst.normalOverride[dp + 2] = 0;
    dst.normalOverride[dp + 3] = 0;
  }
}

/** 指定画素の HD-2D メタデータを含む全チャンネルを初期化する（セル上書きクリア用）。 */
export function clearPixelMeta(buf: PixelBuffer, idx: number): void {
  buf.rampId[idx] = 0;
  buf.heightMap[idx] = 0;
  buf.layerId[idx] = 0;
  buf.flags[idx] = 0;
  buf.emissiveMap[idx] = 0;
  buf.specularMap[idx] = 0;
  if (buf.normalOverride !== null) {
    const p4 = idx * 4;
    buf.normalOverride[p4] = 0;
    buf.normalOverride[p4 + 1] = 0;
    buf.normalOverride[p4 + 2] = 0;
    buf.normalOverride[p4 + 3] = 0;
  }
}

/** 結合済み PixelBuffer から HD-2D 同期 3 チャンネル（normal / emissive / specular）を一括抽出する。 */
export function extractHd2dChannels(
  src: PixelBuffer,
  normalOptions: NormalMapOptions = {},
): Hd2dChannelBuffers {
  return {
    normal: generateNormalMap(src, normalOptions),
    emissive: extractEmissiveMap(src, { opaqueOccluder: true }),
    specular: extractSpecularMap(src),
  };
}

/**
 * PixelBuffer の `emissiveMap` からフルカラー自発光ブルームマスク（*.emissive.png）を生成する。
 * 既定では発光していない画素を完全透明 [0, 0, 0, 0] にする。
 * `options.opaqueOccluder: true` 時は非発光の不透明画素を [0, 0, 0, a] とし、発光画素も alpha=a で出力する。
 */
export function extractEmissiveMap(src: PixelBuffer, options: EmissiveMapOptions = {}): PixelBuffer {
  const w = src.width;
  const h = src.height;
  const out = new PixelBuffer(w, h);
  const total = w * h;
  const occlude = options.opaqueOccluder === true;

  for (let idx = 0; idx < total; idx++) {
    const p4 = idx * 4;
    const a = src.rgba[p4 + 3]!;
    if (a === 0 || (src.flags[idx]! & FLAG_SHADOW) !== 0) continue;
    const em = src.emissiveMap[idx]!;
    if (em === 0) {
      if (occlude) {
        out.rgba[p4] = 0;
        out.rgba[p4 + 1] = 0;
        out.rgba[p4 + 2] = 0;
        out.rgba[p4 + 3] = a;
      }
      continue;
    }
    const scale = em / 255;
    out.rgba[p4] = Math.round(src.rgba[p4]! * scale);
    out.rgba[p4 + 1] = Math.round(src.rgba[p4 + 1]! * scale);
    out.rgba[p4 + 2] = Math.round(src.rgba[p4 + 2]! * scale);
    out.rgba[p4 + 3] = occlude ? a : Math.max(1, Math.round(a * scale));
  }
  return out;
}

/**
 * PixelBuffer の `specularMap` からグレースケール光沢/スペキュラマップ（*.specular.png）を生成する。
 * specularMap が未設定（0）の不透明画素は最低限のマット基底値（28）を出力し、金属/宝石/水面とのコントラストを保つ。
 */
export function extractSpecularMap(src: PixelBuffer): PixelBuffer {
  const w = src.width;
  const h = src.height;
  const out = new PixelBuffer(w, h);
  const total = w * h;

  for (let idx = 0; idx < total; idx++) {
    const p4 = idx * 4;
    const a = src.rgba[p4 + 3]!;
    if (a === 0 || (src.flags[idx]! & FLAG_SHADOW) !== 0) continue;
    const rawSpec = src.specularMap[idx]!;
    const v = rawSpec > 0 ? rawSpec : 28;
    out.rgba[p4] = v;
    out.rgba[p4 + 1] = v;
    out.rgba[p4 + 2] = v;
    out.rgba[p4 + 3] = a;
  }
  return out;
}
