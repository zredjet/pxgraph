// Phase 28: vfx.aura（103 番目ノード）— 入力スプライトのシルエット輪郭へ自動密着するパワーアップオーラ＆結界ジェネレータ。
// 5 スタイル（kiFlame / barrier / sacred / shadow / electric）× 前後 Z 分離周回オーブ × 半透明ゼロ × HD-2D emissiveMap 完備。

import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { DITHER_MODES, ditherThreshold, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const AURA_STYLES = ["kiFlame", "barrier", "sacred", "shadow", "electric"] as const;
export type AuraStyle = (typeof AURA_STYLES)[number];

const TAU = Math.PI * 2;

const DEFAULT_AURA_RAMPS: Record<AuraStyle, readonly Rgba[]> = {
  kiFlame: [
    [168, 66, 20, 255],
    [242, 148, 34, 255],
    [255, 224, 96, 255],
    [255, 252, 224, 255],
  ],
  barrier: [
    [24, 86, 168, 255],
    [48, 178, 238, 255],
    [138, 238, 255, 255],
    [238, 254, 255, 255],
  ],
  sacred: [
    [156, 108, 38, 255],
    [232, 186, 78, 255],
    [255, 236, 152, 255],
    [255, 254, 236, 255],
  ],
  shadow: [
    [28, 14, 48, 255],
    [76, 30, 128, 255],
    [158, 66, 218, 255],
    [236, 174, 255, 255],
  ],
  electric: [
    [32, 82, 188, 255],
    [68, 184, 255, 255],
    [176, 240, 255, 255],
    [248, 254, 255, 255],
  ],
};

function valueNoise2D(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const n00 = hash01(xi, yi, seed, 23);
  const n10 = hash01(xi + 1, yi, seed, 23);
  const n01 = hash01(xi, yi + 1, seed, 23);
  const n11 = hash01(xi + 1, yi + 1, seed, 23);
  const a = n00 + (n10 - n00) * ux;
  const b = n01 + (n11 - n01) * ux;
  return a + (b - a) * uy;
}

function hexEdgeDist(px: number, py: number, scale: number): number {
  const s = Math.max(3, scale);
  const qx = px / s;
  const qy = py / s;
  const rx = Math.abs(((qx % 1) + 1) % 1 - 0.5);
  const ry = Math.abs((((qy + 0.5 * Math.floor(qx)) % 1) + 1) % 1 - 0.5);
  const d = Math.max(rx * 1.1547, rx * 0.57735 + ry);
  return Math.abs(0.5 - d) * s;
}

export default defineNode({
  type: "vfx.aura",
  summary:
    "入力スプライトのシルエット輪郭へ自動密着して包み込むパワーアップオーラ＆結界（kiFlame=上昇気炎 / barrier=六角エネルギー結界 / sacred=後光＆聖光輪 / shadow=闇波動 / electric=帯電スパーク）。前後 Z 分離周回オーブ・半透明ゼロ・HD-2D 自発光（emissiveMap）対応。",
  inputs: {
    in: { doc: "オーラ・結界で包み込む対象スプライト画像" },
  },
  params: {
    style: p.enum({
      default: "kiFlame",
      options: AURA_STYLES,
      doc: "オーラ種別（kiFlame / barrier / sacred / shadow / electric）。",
    }),
    ramp: p.ramp({ default: "", doc: "オーラ・結界の 4 段階エネルギーランプ（外縁暗→鮮明→白熱芯）。省略時はスタイル既定。" }),
    thickness: p.int({ default: 6, min: 2, max: 18, hardMin: 1, hardMax: 32, doc: "シルエット外周へのオーラ広がり厚み（px）。" }),
    intensity: p.number({ default: 0.9, min: 0.1, max: 1.5, hardMin: 0, hardMax: 2.0, doc: "オーラの勢い・炎の立ち上がり強度。" }),
    speed: p.int({ default: 1, min: 0, max: 4, hardMin: 0, hardMax: 8, doc: "1 ループあたりの揺らぎ・周回整数周期数。" }),
    orbitOrbs: p.int({ default: 3, min: 0, max: 8, hardMin: 0, hardMax: 16, doc: "キャラの背後と手前を Z 分離して周回するエネルギー光球数（2×2 以上の塊で孤立点ゼロ）。" }),
    frontOverlay: p.number({ default: 0.36, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "キャラ手前を横切る結界格子・気炎・帯電の重なり強度（0..1）。" }),
    dither: p.enum({ default: "bayer4", options: DITHER_MODES, doc: "オーラ外縁の秩序ディザ方式（半透明ゼロ規律）。" }),
    emissive: p.int({ default: 235, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "オーラ＆周回光球の HD-2D 自発光強度。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "気炎・稲妻・光球位相の決定論シード。" }),
  },
  example: {
    in: "hero",
    style: "kiFlame",
    thickness: 6,
    orbitOrbs: 3,
    emissive: 235,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const style = ctx.enumVal("style") as AuraStyle;
    const rampRes = ctx.ramp("ramp");
    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : DEFAULT_AURA_RAMPS[style];
    const thick = Math.max(1, ctx.int("thickness"));
    const intensity = Math.max(0, ctx.number("intensity"));
    const speed = Math.max(0, ctx.int("speed"));
    const orbitOrbs = Math.max(0, ctx.int("orbitOrbs"));
    const frontOverlay = Math.max(0, Math.min(1, ctx.number("frontOverlay")));
    const dither = ctx.enumVal("dither") as DitherMode;
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const seed = ctx.int("seed");

    const ph = ctx.evalCtx.t * speed * TAU;
    const out = new PixelBuffer(w, h);
    out.cellSize = src.cellSize;

    // 1. 入力スプライトの不透明領域 bbox と厳密ユークリッド距離場を算出
    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;
    const opaque = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (src.rgba[idx * 4 + 3]! > 0) {
          opaque[idx] = 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX) return src.clone();

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const halfW = Math.max(4, (maxX - minX) * 0.5);
    const halfH = Math.max(4, (maxY - minY) * 0.5);

    const maxSearch = Math.min(24, thick + 6);
    const dist = new Float32Array(w * h).fill(999);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (opaque[idx] === 1) {
          dist[idx] = 0;
          continue;
        }
        if (x < minX - maxSearch || x > maxX + maxSearch || y < minY - maxSearch - 4 || y > maxY + maxSearch) continue;
        let bestD2 = (maxSearch + 1) * (maxSearch + 1);
        const yLo = Math.max(minY, y - maxSearch);
        const yHi = Math.min(maxY, y + maxSearch);
        const xLo = Math.max(minX, x - maxSearch);
        const xHi = Math.min(maxX, x + maxSearch);
        for (let sy = yLo; sy <= yHi; sy++) {
          const dy = sy - y;
          const dy2 = dy * dy;
          if (dy2 >= bestD2) continue;
          const rowOff = sy * w;
          for (let sx = xLo; sx <= xHi; sx++) {
            if (opaque[rowOff + sx] === 1) {
              const dx = sx - x;
              const d2 = dx * dx + dy2;
              if (d2 < bestD2) bestD2 = d2;
            }
          }
        }
        if (bestD2 <= maxSearch * maxSearch) {
          dist[idx] = Math.sqrt(bestD2);
        }
      }
    }

    const pickCol = (tone: number): Rgba => {
      const cIdx = Math.max(0, Math.min(ramp.length - 1, Math.round(Math.max(0, Math.min(1, tone)) * (ramp.length - 1))));
      return ramp[cIdx]!;
    };

    const plotAura = (px: number, py: number, tone: number, emScale: number, layerId = 2): void => {
      if (px < 0 || px >= w || py < 0 || py >= h) return;
      const col = pickCol(tone);
      const idx = py * w + px;
      out.setPixel(px, py, [col[0], col[1], col[2], 255], 0, 210, layerId);
      if (emissiveVal > 0 && emScale > 0) {
        out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, Math.min(255, Math.round(emissiveVal * emScale)));
      }
    };

    // 2×2+ 塊オーブ描画（孤立 1px ゼロ）
    const drawOrb = (ox: number, oy: number, bright: boolean): void => {
      const ix = Math.round(ox);
      const iy = Math.round(oy);
      const outerT = bright ? 0.58 : 0.35;
      const coreT = bright ? 0.98 : 0.78;
      // 2×2 コア＋上下左右ソフト縁（常に 4px 以上の連結塊）
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const md = Math.abs(dx) + Math.abs(dy);
          if (md > 1) continue;
          plotAura(ix + dx, iy + dy, md === 0 ? coreT : outerT, md === 0 ? 1.0 : 0.65, 8);
        }
      }
    };

    // 2. 背面オーラ層（スプライトの背後）
    const rxBarrier = halfW + thick;
    const ryBarrier = halfH + thick;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const d = dist[idx]!;
        const thr = dither === "none" ? 0.5 : ditherThreshold(dither, x, y);

        if (style === "kiFlame" || style === "shadow") {
          // 鋭く立ち上がり先端が細く尖るアニメ気炎／闇波動（天井への柱伸びを防ぎ尖った炎舌を造形）
          const aboveHead = Math.max(0, minY - y);
          const upTaper = Math.max(0.08, 1 - aboveHead / Math.max(4, thick * 1.65));
          const upBoost = Math.max(0, (cy - y) / Math.max(6, halfH));
          const spike1 = Math.pow(0.5 + 0.5 * Math.sin((x - cx) * 0.62 + y * 0.16 + ph + seed), 1.6);
          const spike2 = Math.pow(0.5 + 0.5 * Math.cos((x - cx) * 1.15 - y * 0.24 + ph * 2 + seed * 1.3), 1.4);
          const tongue = (0.35 + 0.95 * Math.max(spike1, spike2 * 0.85)) * upTaper;
          const yPull = Math.min(h - 1, y + Math.round((1.0 + upBoost * 1.8) * upTaper * intensity));
          const dFlame = Math.min(d, dist[yPull * w + x]!);
          const maxReach = thick * intensity * (0.42 + 0.72 * tongue);
          if (dFlame <= maxReach && dFlame > 0) {
            const norm = 1 - dFlame / Math.max(1, maxReach);
            if (norm > 0.34 || norm * 1.25 > thr) {
              const coreBoost = d <= 1.6 ? 0.96 : Math.min(0.92, norm * 0.92);
              const tone = style === "shadow" ? (d <= 1.5 ? 0.9 : norm * 0.52) : coreBoost;
              const emS = style === "shadow" ? (d <= 2.0 ? 0.85 : norm * 0.5) : Math.min(1, 0.38 + coreBoost * 0.65);
              plotAura(x, y, tone, emS, 2);
            }
          }
        } else if (style === "barrier") {
          // 六角エネルギー結界ドーム（スリムな発光外殻リング＋繊細ハニカム格子）
          const ux = (x - cx) / Math.max(2, rxBarrier);
          const uy = (y - cy) / Math.max(2, ryBarrier);
          const rNorm = Math.hypot(ux, uy);
          if (rNorm <= 1.02) {
            const shell = Math.abs(rNorm - 0.95);
            const hexD = hexEdgeDist(x, y - ph * 1.6, 6);
            const scanBand = Math.exp(-Math.pow((uy + Math.sin(ph) * 0.65) * 4.2, 2));
            if (shell < 0.055) {
              const rimT = 0.72 + (ux * -0.4 + uy * -0.5) * 0.25;
              plotAura(x, y, Math.min(1, rimT), 0.95, 2);
            } else if (rNorm < 0.95) {
              const isHexLine = hexD < 0.72;
              const edgeFade = Math.pow(rNorm, 2.4);
              const val = (isHexLine ? 0.56 : 0.14) * (0.4 + 0.6 * edgeFade + scanBand * 0.35) * intensity;
              if (val > 0.28 && (isHexLine || val > thr)) {
                plotAura(x, y, isHexLine ? 0.44 + scanBand * 0.35 : 0.14, isHexLine ? 0.62 : 0.26, 2);
              }
            }
          }
        } else if (style === "sacred") {
          // 聖なる後光リング＋回転 8 芒星光芒＋シルエット密着光輪
          const dx = x - cx;
          const dy = y - (cy - halfH * 0.16);
          const r = Math.hypot(dx, dy);
          const ang = Math.atan2(dy, dx);
          const haloR = Math.max(halfW, halfH) + thick * 0.38;
          const ringD = Math.abs(r - haloR);
          const rays = Math.pow(0.5 + 0.5 * Math.cos(ang * 8 + ph), 3.5);
          const rayReach = haloR + thick * 0.95 * intensity * (0.25 + 0.85 * rays);
          if (d > 0 && d <= thick * 0.58 * intensity) {
            const norm = 1 - d / Math.max(1, thick * 0.58 * intensity);
            if (norm > 0.34 || norm * 1.2 > thr) {
              plotAura(x, y, 0.35 + norm * 0.65, 0.55 + norm * 0.45, 2);
            }
          } else if (ringD <= 1.05) {
            plotAura(x, y, 0.86, 0.92, 2);
          } else if (r < rayReach && r > haloR * 0.72) {
            const falloff = 1 - (r - haloR * 0.72) / Math.max(1, rayReach - haloR * 0.72);
            if (rays * falloff * intensity > 0.32) {
              plotAura(x, y, 0.4 + rays * 0.55, 0.7, 2);
            }
          }
        } else {
          // electric: シルエット周囲に走る鋭い帯電スパーク輪＆分岐放電アーク
          if (d > 0 && d <= thick * 1.15 * intensity) {
            const ang = Math.atan2(y - cy, x - cx);
            const jitter = (valueNoise2D(ang * 3.2 + Math.floor(ctx.evalCtx.t * 6) * 2.7, d * 0.4, seed) - 0.5) * 4.2;
            const ringTarget = 2.0 + thick * 0.38 + jitter;
            const arcD = Math.abs(d - ringTarget);
            const boltMask = Math.sin(ang * 5 + ph * 2 + seed) > -0.25;
            if (d <= 1.5) {
              plotAura(x, y, 0.65, 0.75, 2);
            } else if (boltMask && arcD < 0.95) {
              plotAura(x, y, arcD < 0.48 ? 0.96 : 0.52, arcD < 0.48 ? 1.0 : 0.7, 2);
            }
          }
        }
      }
    }

    // 3. 背面周回オーブ（sin(a) < 0）
    const orbRx = halfW + thick * 0.85;
    const orbRy = Math.max(4, halfH * 0.36);
    for (let i = 0; i < orbitOrbs; i++) {
      const a = ph + (i / Math.max(1, orbitOrbs)) * TAU + seed * 0.7;
      if (Math.sin(a) < 0) {
        const ox = cx + Math.cos(a) * orbRx;
        const oy = cy + Math.sin(a) * orbRy + Math.cos(a * 2) * 2.5;
        drawOrb(ox, oy, false);
      }
    }

    // 4. 元スプライトを完全な全チャンネル＆normalOverride 保持で重ねる
    const srcNorm = src.normalOverride;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (opaque[idx] !== 1) continue;
        const p4 = idx * 4;
        out.rgba[p4] = src.rgba[p4]!;
        out.rgba[p4 + 1] = src.rgba[p4 + 1]!;
        out.rgba[p4 + 2] = src.rgba[p4 + 2]!;
        out.rgba[p4 + 3] = 255;
        out.rampId[idx] = src.rampId[idx]!;
        out.heightMap[idx] = src.heightMap[idx]!;
        out.layerId[idx] = src.layerId[idx]!;
        out.flags[idx] = src.flags[idx]!;
        out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, src.emissiveMap[idx]!);
        out.specularMap[idx] = src.specularMap[idx]!;
        if (srcNorm && srcNorm[p4 + 3]! > 0) {
          const dstNorm = out.ensureNormalOverride();
          dstNorm[p4] = srcNorm[p4]!;
          dstNorm[p4 + 1] = srcNorm[p4 + 1]!;
          dstNorm[p4 + 2] = srcNorm[p4 + 2]!;
          dstNorm[p4 + 3] = srcNorm[p4 + 3]!;
        }
      }
    }

    // 5. 前面オーバーレイ（スプライトを本当に「包み込む」前面結界・前面気炎・前面アーク）
    if (frontOverlay > 0.05) {
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const idx = y * w + x;
          if (opaque[idx] !== 1) continue;
          if (style === "barrier") {
            const hexD = hexEdgeDist(x, y - ph * 1.6, 6);
            const diagSpec = Math.abs((x - cx) * 0.7 + (y - cy) * 0.7 - Math.sin(ph) * halfW * 0.6);
            if ((hexD < 0.55 && (x + y) % 3 === 0 && frontOverlay > 0.3) || (diagSpec < 0.7 && frontOverlay > 0.35)) {
              plotAura(x, y, diagSpec < 0.7 ? 0.92 : 0.6, 0.7, 9);
            }
          } else if (style === "electric") {
            const waveY = cy + Math.sin(x * 0.45 + ph * 2 + seed) * halfH * 0.45 + (hash01(x, Math.floor(ctx.evalCtx.t * 6), seed, 41) - 0.5) * 2.2;
            if (Math.abs(y - waveY) < 0.85 * frontOverlay + 0.35 && Math.abs(x - cx) < halfW * 0.85) {
              plotAura(x, y, 0.96, 1.0, 9);
            }
          } else if (style === "kiFlame" || style === "sacred" || style === "shadow") {
            // 下半身を斜めに横切る上昇エネルギーリング／気炎スジ
            const bandY = cy + halfH * 0.28 + Math.sin((x - cx) * 0.22 + ph) * 3.5;
            if (Math.abs(y - bandY) < 0.95 * frontOverlay + 0.2 && Math.abs(x - cx) < halfW * 0.78) {
              if ((x + Math.floor(ctx.evalCtx.t * 6)) % 2 === 0 || frontOverlay > 0.65) {
                plotAura(x, y, style === "shadow" ? 0.72 : 0.88, 0.85, 9);
              }
            }
          }
        }
      }
    }

    // 6. 前面周回オーブ（sin(a) >= 0）
    for (let i = 0; i < orbitOrbs; i++) {
      const a = ph + (i / Math.max(1, orbitOrbs)) * TAU + seed * 0.7;
      if (Math.sin(a) >= 0) {
        const ox = cx + Math.cos(a) * orbRx;
        const oy = cy + Math.sin(a) * orbRy + Math.cos(a * 2) * 2.5;
        drawOrb(ox, oy, true);
      }
    }

    return out;
  },
});
