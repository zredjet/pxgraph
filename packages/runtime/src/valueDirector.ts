// E2 ゼロ依存ランタイム: 離散パレット行輪郭（1=core, 2=body, 3=crowd）の CPU/Canvas2D 適用器。
// Core の valueDirector.ts と 1px 完全一致する出力を外部依存ゼロで実現する。

export type PxOutlineZoneMode = "normal" | "lost" | "silhouette";
export type PxLostBodyBehavior = "hide" | "darken" | "normal";

export interface PxOutlineResolveOptions {
  zoneMode: PxOutlineZoneMode;
  bodyInLostZone: PxLostBodyBehavior;
  crowded: boolean;
}

/**
 * Core が出力した静的 `outlineClass`（R: 0=非輪郭, 1=core, 2=body, 3=crowd）と基底 RGBA から
 * 離散輪郭ルールを適用した RGBA 配列を生成する（背景 1px 照合なし・完全決定論・動的切替対応）。
 */
export function applyPxDiscreteOutlineRgba(
  baseRgba: Uint8ClampedArray | Uint8Array,
  outlineClassRgba: Uint8ClampedArray | Uint8Array,
  opts: PxOutlineResolveOptions,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(baseRgba.length);
  out.set(baseRgba);
  const total = Math.min(baseRgba.length, outlineClassRgba.length);
  for (let p4 = 0; p4 < total; p4 += 4) {
    if (out[p4 + 3]! === 0 || outlineClassRgba[p4 + 3]! === 0) continue;
    const cls = outlineClassRgba[p4]!;
    if (cls === 1) continue; // core は常時保護
    if (cls !== 2 && cls !== 3) continue;
    if (opts.crowded) {
      out[p4 + 3] = 0;
      continue;
    }
    if (opts.zoneMode === "lost") {
      if (opts.bodyInLostZone === "hide") {
        out[p4 + 3] = 0;
      } else if (opts.bodyInLostZone === "darken") {
        out[p4] = Math.round(out[p4]! * 0.65);
        out[p4 + 1] = Math.round(out[p4 + 1]! * 0.65);
        out[p4 + 2] = Math.round(out[p4 + 2]! * 0.65);
      }
    } else if (opts.zoneMode === "silhouette") {
      // silhouette ゾーンでは外周輪郭を暗締めに強調して視認シルエットを際立たせる
      out[p4] = Math.round(out[p4]! * 0.5);
      out[p4 + 1] = Math.round(out[p4 + 1]! * 0.5);
      out[p4 + 2] = Math.round(out[p4 + 2]! * 0.5);
    }
  }
  return out;
}
