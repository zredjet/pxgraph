// Phase 9: HD-2D マルチチャンネル抽出（Emissive マップ / Specular マップ）。
// 外部依存ゼロ・完全決定的。Godot 4 CanvasTexture / Unity URP 2D / カスタムシェーダ向け。

import { FLAG_SHADOW, PixelBuffer } from "./buffer";

/**
 * PixelBuffer の `emissiveMap` からフルカラー自発光ブルームマスク（*.emissive.png）を生成する。
 * 発光していない画素は完全透明 [0, 0, 0, 0] にする。
 */
export function extractEmissiveMap(src: PixelBuffer): PixelBuffer {
  const w = src.width;
  const h = src.height;
  const out = new PixelBuffer(w, h);
  const total = w * h;

  for (let idx = 0; idx < total; idx++) {
    const p4 = idx * 4;
    const a = src.rgba[p4 + 3]!;
    if (a === 0 || (src.flags[idx]! & FLAG_SHADOW) !== 0) continue;
    const em = src.emissiveMap[idx]!;
    if (em === 0) continue;
    const scale = em / 255;
    out.rgba[p4] = Math.round(src.rgba[p4]! * scale);
    out.rgba[p4 + 1] = Math.round(src.rgba[p4 + 1]! * scale);
    out.rgba[p4 + 2] = Math.round(src.rgba[p4 + 2]! * scale);
    out.rgba[p4 + 3] = Math.max(1, Math.round(a * scale));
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
