// Phase 26: xform.displace — ピクセル規律 2D 空間屈折・陽炎・衝撃波レンズ・水中屈折・次元渦巻き・マップ屈折。
// 3×3 多数決スーパーサンプリングで半透明ゼロ・新色ゼロ・全メタデータ（rampId/heightMap/emissiveMap/specularMap/normalOverride）を保持する。

import { hash01 } from "../../graph/hash";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const DISPLACE_MODES = ["heatHaze", "shockwave", "waterRefract", "vortex", "noiseWarp", "map"] as const;
export type DisplaceMode = (typeof DISPLACE_MODES)[number];

const TAU = Math.PI * 2;
const SUB_OFFSETS: readonly number[] = [-0.3, 0, 0.3];

function valueNoise2D(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const n00 = hash01(xi, yi, seed, 31);
  const n10 = hash01(xi + 1, yi, seed, 31);
  const n01 = hash01(xi, yi + 1, seed, 31);
  const n11 = hash01(xi + 1, yi + 1, seed, 31);
  const a = n00 + (n10 - n00) * ux;
  const b = n01 + (n11 - n01) * ux;
  return (a + (b - a) * uy) * 2 - 1;
}

export default defineNode({
  type: "xform.displace",
  summary:
    "陽炎（heatHaze）・同心円衝撃波レンズ（shockwave）・水中コースティクス屈折（waterRefract）・次元ポータル渦巻き（vortex）・有機空間歪み（noiseWarp）・任意マップ勾配屈折（map）を 3×3 多数決スーパーサンプリングで半透明ゼロ・パレット厳守のまま適用する。",
  inputs: {
    in: { doc: "2D 空間屈折・歪みを適用する入力画像" },
    map: { optional: true, doc: "mode=map 時に屈折勾配ソースとして参照する高さ／輝度マップ画像" },
  },
  params: {
    mode: p.enum({
      default: "shockwave",
      options: DISPLACE_MODES,
      doc: "屈折・歪みモード（heatHaze / shockwave / waterRefract / vortex / noiseWarp / map）。",
    }),
    cx: p.number({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "shockwave / vortex の中心 X（負値でキャンバス中央）。" }),
    cy: p.number({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "shockwave / vortex の中心 Y（負値でキャンバス中央）。" }),
    strength: p.number({
      default: 3.2,
      min: -16,
      max: 16,
      hardMin: -48,
      hardMax: 48,
      doc: "最大屈折・変位量（px。vortex では回転強度）。",
    }),
    radius: p.number({
      default: 22,
      min: 3,
      max: 256,
      hardMin: 2,
      hardMax: 512,
      doc: "shockwave の最大到達半径・vortex の渦影響半径（px）。",
    }),
    ringWidth: p.number({
      default: 6,
      min: 1.5,
      max: 32,
      hardMin: 1,
      hardMax: 128,
      doc: "shockwave レンズ波輪の厚み（px）。",
    }),
    progress: p.number({
      default: 0.55,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "shockwave の広がり進行度（0..1。\"t\" 式と連動して拡散衝撃波アニメになる）。",
    }),
    scale: p.number({
      default: 10,
      min: 3,
      max: 64,
      hardMin: 2,
      hardMax: 128,
      doc: "heatHaze / waterRefract / noiseWarp の空間波長（px）。",
    }),
    speed: p.number({
      default: 1,
      min: 0,
      max: 6,
      hardMin: 0,
      hardMax: 16,
      doc: "1 ループ（t=0..1）あたりの波位相周期数（整数値で完全シームレスループ）。",
    }),
    preserveAlpha: p.bool({
      default: false,
      doc: "true にすると元の不透明シルエット内部だけを屈折させ、外周輪郭を崩さない。",
    }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "noiseWarp の決定論シード。" }),
  },
  example: {
    in: "portal",
    mode: "vortex",
    strength: 3.5,
    radius: 24,
    speed: 1,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const dispMap = ctx.input("map");
    const w = src.width;
    const h = src.height;

    const mode = ctx.enumVal("mode") as DisplaceMode;
    const cxP = ctx.number("cx");
    const cyP = ctx.number("cy");
    const cx = cxP < 0 ? w * 0.5 : cxP;
    const cy = cyP < 0 ? h * 0.5 : cyP;
    const strength = ctx.number("strength");
    const radius = Math.max(2, ctx.number("radius"));
    const ringW = Math.max(1, ctx.number("ringWidth"));
    const progress = Math.max(0, Math.min(1, ctx.number("progress")));
    const scale = Math.max(2, ctx.number("scale"));
    const speed = Math.max(0, ctx.number("speed"));
    const preserveAlpha = ctx.bool("preserveAlpha");
    const seed = ctx.int("seed");

    if (Math.abs(strength) < 1e-4) return src.clone();

    const ph = speed > 0 ? ctx.evalCtx.t * TAU * Math.max(1, Math.round(speed)) : 0;
    const waveR = Math.max(1.5, radius * progress);

    const sampleMapScalar = (mx: number, my: number): number => {
      if (!dispMap) return 0;
      const ix = Math.max(0, Math.min(dispMap.width - 1, Math.floor(mx)));
      const iy = Math.max(0, Math.min(dispMap.height - 1, Math.floor(my)));
      const idx = iy * dispMap.width + ix;
      if (dispMap.rgba[idx * 4 + 3]! === 0) return 0;
      const hm = dispMap.heightMap[idx]!;
      if (hm > 0) return hm / 255;
      const p4 = idx * 4;
      return (0.299 * dispMap.rgba[p4]! + 0.587 * dispMap.rgba[p4 + 1]! + 0.114 * dispMap.rgba[p4 + 2]!) / 255;
    };

    // 逆写像：(px, py) -> 元ソース座標 (sx, sy)
    const mapCoord = (px: number, py: number): readonly [number, number] => {
      if (mode === "heatHaze") {
        // 下から上へ昇る熱気ゆらぎ（上部ほど揺らぎが大きい）
        const riseAtt = Math.max(0.2, 1 - py / Math.max(1, h));
        const dx = Math.sin((py / scale) * TAU + ph) * strength * (0.45 + 0.55 * riseAtt);
        const dy = Math.cos((px / (scale * 1.4)) * TAU - ph) * strength * 0.32 * riseAtt;
        return [px - dx, py - dy];
      }
      if (mode === "waterRefract") {
        const dx = (Math.sin((py / scale) * TAU - ph) + 0.5 * Math.cos(((px + py) / (scale * 1.3)) * TAU + ph)) * strength * 0.65;
        const dy = (Math.cos((px / scale) * TAU - ph) + 0.5 * Math.sin(((px - py) / (scale * 1.3)) * TAU - ph)) * strength * 0.55;
        return [px - dx, py - dy];
      }
      if (mode === "shockwave") {
        const vx = px - cx;
        const vy = py - cy;
        const d = Math.hypot(vx, vy);
        const band = Math.abs(d - waveR);
        if (d < 0.5 || band >= ringW) return [px, py];
        const env = Math.cos((band / ringW) * Math.PI * 0.5);
        const lens = Math.sin(((d - waveR) / ringW) * Math.PI) * env * env * strength * (1 - progress * 0.25);
        return [px - (vx / d) * lens, py - (vy / d) * lens];
      }
      if (mode === "vortex") {
        const vx = px - cx;
        const vy = py - cy;
        const d = Math.hypot(vx, vy);
        if (d >= radius || d < 0.2) return [px, py];
        const u = 1 - d / radius;
        const twist = u * u * (strength * 0.32) * (0.75 + 0.25 * Math.sin(ph));
        const cosA = Math.cos(twist);
        const sinA = Math.sin(twist);
        return [cx + vx * cosA - vy * sinA, cy + vx * sinA + vy * cosA];
      }
      if (mode === "noiseWarp") {
        // 円周上のノイズ移動により t=0..1 で完全シームレスループ
        const loopR = speed > 0 ? 0.85 : 0;
        const ox = Math.cos(ph) * loopR;
        const oy = Math.sin(ph) * loopR;
        const nx = valueNoise2D(px / scale + ox, py / scale + oy, seed);
        const ny = valueNoise2D(px / scale - oy + 13.7, py / scale + ox + 7.3, seed + 17);
        return [px - nx * strength, py - ny * strength];
      }
      // mode === "map": 入力マップの高さ/輝度勾配に沿って屈折
      if (!dispMap) return [px, py];
      const gx = sampleMapScalar(px + 1, py) - sampleMapScalar(px - 1, py);
      const gy = sampleMapScalar(px, py + 1) - sampleMapScalar(px, py - 1);
      return [px - gx * strength * 2.2, py - gy * strength * 2.2];
    };

    const out = new PixelBuffer(w, h);
    out.cellSize = src.cellSize;
    const srcNorm = src.normalOverride;

    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const dIdx = dy * w + dx;
        if (preserveAlpha && src.rgba[dIdx * 4 + 3]! === 0) continue;

        let hitCount = 0;
        const hits: number[] = [];

        for (let syi = 0; syi < 3; syi++) {
          const py = dy + 0.5 + SUB_OFFSETS[syi]!;
          for (let sxi = 0; sxi < 3; sxi++) {
            const px = dx + 0.5 + SUB_OFFSETS[sxi]!;
            const [sx, sy] = mapCoord(px, py);
            const ix = Math.floor(sx);
            const iy = Math.floor(sy);
            if (ix < 0 || ix >= w || iy < 0 || iy >= h) continue;
            const sIdx = iy * w + ix;
            if (src.rgba[sIdx * 4 + 3]! > 0) {
              hitCount++;
              hits.push(sIdx);
            }
          }
        }

        // preserveAlpha=true でサンプリング外れなら元画素をフォールバック保持
        let bestIdx = -1;
        if (hitCount >= 5) {
          bestIdx = hits[0]!;
          let bestVotes = 0;
          for (let i = 0; i < hits.length; i++) {
            const cand = hits[i]!;
            const cp = cand * 4;
            const cr = src.rgba[cp]!;
            const cg = src.rgba[cp + 1]!;
            const cb = src.rgba[cp + 2]!;
            let votes = 0;
            for (let j = 0; j < hits.length; j++) {
              const op = hits[j]! * 4;
              if (src.rgba[op] === cr && src.rgba[op + 1] === cg && src.rgba[op + 2] === cb) votes++;
            }
            if (votes > bestVotes) {
              bestVotes = votes;
              bestIdx = cand;
            }
          }
        } else if (preserveAlpha) {
          bestIdx = dIdx;
        } else {
          continue;
        }

        const sp = bestIdx * 4;
        const dp = dIdx * 4;
        out.rgba[dp] = src.rgba[sp]!;
        out.rgba[dp + 1] = src.rgba[sp + 1]!;
        out.rgba[dp + 2] = src.rgba[sp + 2]!;
        out.rgba[dp + 3] = 255;
        out.rampId[dIdx] = src.rampId[bestIdx]!;
        out.heightMap[dIdx] = src.heightMap[bestIdx]!;
        out.layerId[dIdx] = src.layerId[bestIdx]!;
        out.flags[dIdx] = src.flags[bestIdx]!;
        out.emissiveMap[dIdx] = src.emissiveMap[bestIdx]!;
        out.specularMap[dIdx] = src.specularMap[bestIdx]!;
        out.copySurfaceMetaFrom(src, bestIdx, dIdx);
        if (srcNorm && srcNorm[sp + 3]! > 0) {
          const dstNorm = out.ensureNormalOverride();
          dstNorm[dp] = srcNorm[sp]!;
          dstNorm[dp + 1] = srcNorm[sp + 1]!;
          dstNorm[dp + 2] = srcNorm[sp + 2]!;
          dstNorm[dp + 3] = srcNorm[sp + 3]!;
        }
      }
    }

    out.copyPartNamesFrom(src);
    return out;
  },
});
