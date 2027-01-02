import { collectPaletteOpaqueColors, colorLuma, nearestColor } from "../../graph/color";
import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { FLAG_SHADOW, PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const DISSOLVE_MODES = ["burn", "shatter", "teleport", "freeze", "petrify", "glitch"] as const;
export type DissolveMode = (typeof DISSOLVE_MODES)[number];

export const DISSOLVE_DIRECTIONS = ["bottomUp", "topDown", "centerOut", "edgeIn", "noise"] as const;
export type DissolveDirection = (typeof DISSOLVE_DIRECTIONS)[number];

const DEFAULT_BURN_RAMP: readonly Rgba[] = [
  [36, 16, 22, 255],
  [180, 44, 24, 255],
  [248, 134, 34, 255],
  [255, 244, 168, 255],
];

const DEFAULT_TELEPORT_RAMP: readonly Rgba[] = [
  [24, 72, 138, 255],
  [54, 184, 240, 255],
  [164, 246, 255, 255],
  [244, 252, 255, 255],
];

const DEFAULT_FREEZE_RAMP: readonly Rgba[] = [
  [28, 62, 114, 255],
  [74, 148, 206, 255],
  [158, 226, 250, 255],
  [238, 252, 255, 255],
];

const DEFAULT_PETRIFY_RAMP: readonly Rgba[] = [
  [44, 44, 52, 255],
  [92, 92, 102, 255],
  [146, 146, 154, 255],
  [198, 198, 204, 255],
];

const DEFAULT_GLITCH_RAMP: readonly Rgba[] = [
  [44, 16, 78, 255],
  [246, 46, 132, 255],
  [48, 238, 246, 255],
  [250, 252, 255, 255],
];

function valueNoise2D(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const n00 = hash01(xi, yi, seed, 11);
  const n10 = hash01(xi + 1, yi, seed, 11);
  const n01 = hash01(xi, yi + 1, seed, 11);
  const n11 = hash01(xi + 1, yi + 1, seed, 11);
  const a = n00 + (n10 - n00) * ux;
  const b = n01 + (n11 - n01) * ux;
  return a + (b - a) * uy;
}

function fbm2D(x: number, y: number, scale: number, seed: number): number {
  const inv = 1 / Math.max(0.5, scale);
  const n1 = valueNoise2D(x * inv, y * inv, seed);
  const n2 = valueNoise2D(x * inv * 2.1 + 17.3, y * inv * 2.1 + 9.7, seed + 53);
  return n1 * 0.68 + n2 * 0.32;
}

function defaultRampFor(mode: DissolveMode): readonly Rgba[] {
  switch (mode) {
    case "burn":
      return DEFAULT_BURN_RAMP;
    case "teleport":
      return DEFAULT_TELEPORT_RAMP;
    case "freeze":
      return DEFAULT_FREEZE_RAMP;
    case "petrify":
      return DEFAULT_PETRIFY_RAMP;
    case "glitch":
      return DEFAULT_GLITCH_RAMP;
    case "shatter":
      return DEFAULT_BURN_RAMP;
  }
}

function copyPixelMeta(src: PixelBuffer, dst: PixelBuffer, sIdx: number, dIdx: number): void {
  const sp = sIdx * 4;
  const dp = dIdx * 4;
  dst.rgba[dp] = src.rgba[sp]!;
  dst.rgba[dp + 1] = src.rgba[sp + 1]!;
  dst.rgba[dp + 2] = src.rgba[sp + 2]!;
  dst.rgba[dp + 3] = src.rgba[sp + 3]!;
  dst.rampId[dIdx] = src.rampId[sIdx]!;
  dst.heightMap[dIdx] = src.heightMap[sIdx]!;
  dst.layerId[dIdx] = src.layerId[sIdx]!;
  dst.flags[dIdx] = src.flags[sIdx]!;
  dst.emissiveMap[dIdx] = src.emissiveMap[sIdx]!;
  dst.specularMap[dIdx] = src.specularMap[sIdx]!;
  dst.copySurfaceMetaFrom(src, sIdx, dIdx);
  if (src.normalOverride && src.normalOverride[sp + 3]! > 0) {
    const nOut = dst.ensureNormalOverride();
    nOut[dp] = src.normalOverride[sp]!;
    nOut[dp + 1] = src.normalOverride[sp + 1]!;
    nOut[dp + 2] = src.normalOverride[sp + 2]!;
    nOut[dp + 3] = src.normalOverride[sp + 3]!;
  }
}

export default defineNode({
  type: "vfx.dissolve",
  summary:
    "進行度 progress (0..1) に応じて入力画像を燃焼消滅（burn）・ドット片飛散（shatter）・走査線転送（teleport）・氷結（freeze）・石化（petrify）・グリッチ崩壊（glitch）させるアクション＆状態変化 VFX ノード。",
  inputs: {
    in: { doc: "状態変化・消滅させる入力画像" },
  },
  params: {
    mode: p.enum({
      default: "burn",
      options: DISSOLVE_MODES,
      doc: "演出モード（burn=発光エンバー燃焼 / shatter=ドット破片飛散 / teleport=走査線転送 / freeze=氷結侵食 / petrify=石化侵食 / glitch=走査線グリッチ）。",
    }),
    progress: p.number({
      default: 0.45,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "演出進行度（0=原画のまま、1=完全に消滅／侵食完了）。アニメ式 \"t\" で連続変化。",
    }),
    direction: p.enum({
      default: "bottomUp",
      options: DISSOLVE_DIRECTIONS,
      doc: "侵食・崩壊の進行方向（bottomUp / topDown / centerOut / edgeIn / noise）。",
    }),
    edgeWidth: p.number({
      default: 0.14,
      min: 0.02,
      max: 0.4,
      hardMin: 0.01,
      hardMax: 0.6,
      doc: "燃焼・氷結・転送の境界発光エッジ幅（0..0.6）。",
    }),
    noiseScale: p.number({
      default: 3.5,
      min: 1,
      max: 12,
      hardMin: 0.5,
      hardMax: 32,
      doc: "境界ノイズの粗さ（px。shatter では破片サイズに影響）。",
    }),
    scatterDist: p.number({
      default: 10,
      min: 0,
      max: 32,
      hardMin: 0,
      hardMax: 64,
      doc: "burn の立ち昇る火の粉、shatter の破片飛散、glitch のズレ幅（px）。",
    }),
    ramp: p.ramp({
      default: "",
      doc: "炎縁・氷・石・転送エネルギーに使うランプ（省略時はモード既定の調和ランプを自動使用）。",
    }),
    edgeColor: p.color({
      default: "",
      optional: true,
      doc: "侵食境界の最も明るいハイライト芯色（省略時は各モードの ramp 最明色を自動使用）。",
    }),
    emissive: p.int({
      default: 240,
      min: 0,
      max: 255,
      hardMin: 0,
      hardMax: 255,
      doc: "burn / teleport / glitch 発光縁の HD-2D 自発光強度（0..255）。",
    }),
    seed: p.int({
      default: 1,
      min: 0,
      max: 9999,
      hardMin: 0,
      hardMax: 999999,
      doc: "決定論的ノイズ・破片シード。",
    }),
    snapToPalette: p.bool({
      default: false,
      doc: "true にすると生成色を既存グラフパレット内の最近傍色へスナップする。",
    }),
  },
  example: {
    in: "hero",
    mode: "burn",
    progress: "t",
    direction: "bottomUp",
    edgeWidth: 0.16,
    ramp: "@fire",
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const mode = ctx.enumVal("mode") as DissolveMode;
    const progress = Math.max(0, Math.min(1, ctx.number("progress")));
    const direction = ctx.enumVal("direction") as DissolveDirection;
    const edgeWidth = Math.max(0.01, ctx.number("edgeWidth"));
    const noiseScale = Math.max(0.5, ctx.number("noiseScale"));
    const scatterDist = Math.max(0, ctx.number("scatterDist"));
    const rampRes = ctx.ramp("ramp");
    const edgeColParam = ctx.color("edgeColor");
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const seed = ctx.int("seed");
    const snapToPalette = ctx.bool("snapToPalette");

    if (progress <= 0.0001) return src.clone();

    const activeRamp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : defaultRampFor(mode);
    const snapPool = snapToPalette ? collectPaletteOpaqueColors(ctx.palette) : [];
    const resolveCol = (c: Rgba): Rgba => (snapToPalette && snapPool.length > 0 ? nearestColor(c, snapPool) : c);
    const hotEdgeCol = resolveCol(edgeColParam && edgeColParam[3] > 0 ? edgeColParam : activeRamp[activeRamp.length - 1]!);

    // 入力スプライトの有効バウンディングボックスを算出
    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (src.rgba[idx * 4 + 3]! > 0 && (src.flags[idx]! & FLAG_SHADOW) === 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX) return new PixelBuffer(w, h);

    const bw = Math.max(1, maxX - minX);
    const bh = Math.max(1, maxY - minY);
    const bcx = (minX + maxX) * 0.5;
    const bcy = (minY + maxY) * 0.5;
    const maxR = Math.max(1, Math.hypot(bw * 0.5, bh * 0.5));

    const evalThreshold = (x: number, y: number): number => {
      const n = fbm2D(x, y, noiseScale, seed);
      if (direction === "noise") return n;
      let dirVal: number;
      if (direction === "bottomUp") {
        dirVal = (maxY - y) / bh;
      } else if (direction === "topDown") {
        dirVal = (y - minY) / bh;
      } else if (direction === "centerOut") {
        dirVal = Math.min(1, Math.hypot(x - bcx, y - bcy) / maxR);
      } else {
        // edgeIn
        dirVal = 1 - Math.min(1, Math.hypot(x - bcx, y - bcy) / maxR);
      }
      return Math.max(0, Math.min(1, dirVal * 0.72 + n * 0.28));
    };

    const out = new PixelBuffer(w, h);

    // 進行度が 0..1 で完全に始点から終点まで綺麗に抜けきるようにスケーリング
    const pScaled = progress * (1 + edgeWidth * 1.15);

    if (mode === "burn") {
      // 立ち昇るエンバー火の粉を先に集めて最後に最前面へ描画
      const embers: Array<{ x: number; y: number; col: Rgba; em: number }> = [];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          const sp = idx * 4;
          const a = src.rgba[sp + 3]!;
          if (a === 0) continue;

          // 接地影は進行度に応じてディザ消去
          if ((src.flags[idx]! & FLAG_SHADOW) !== 0) {
            if (hash01(x, y, seed, 99) > progress * 1.1) {
              copyPixelMeta(src, out, idx, idx);
            }
            continue;
          }

          const th = evalThreshold(x, y);
          if (th < pScaled - edgeWidth) {
            // 消滅済み領域の直後から火の粉を飛ばす（2px ペアで孤立点化も抑制）
            const behind = pScaled - edgeWidth - th;
            if (behind < edgeWidth * 1.6 && scatterDist > 0 && hash01(x, y, seed, 31) < 0.26) {
              const rise = Math.round((behind / (edgeWidth * 1.6)) * scatterDist * (0.6 + hash01(x, y, seed, 37) * 0.7));
              const drift = Math.round((hash01(x, y, seed, 41) - 0.5) * 4);
              const ex = x + drift;
              const ey = y - rise;
              const col = behind < edgeWidth * 0.75 ? hotEdgeCol : resolveCol(activeRamp[Math.max(1, activeRamp.length - 2)]!);
              if (ex >= 0 && ex < w && ey >= 0 && ey < h) {
                embers.push({ x: ex, y: ey, col, em: emissiveVal });
              }
            }
            continue;
          }

          if (th < pScaled) {
            // 燃焼フロンティア（内側=黒焦げ → 中間=橙赤炎 → 最外縁=白熱エンバー）
            const u = (pScaled - th) / edgeWidth; // 0 (まだ無事側) .. 1 (まさに燃え尽きる端)
            let col: Rgba;
            let em = 0;
            if (u < 0.28) {
              col = resolveCol(activeRamp[0]!);
              em = Math.round(emissiveVal * 0.25);
            } else if (u < 0.72) {
              const rIdx = Math.min(activeRamp.length - 1, Math.max(1, Math.floor(u * activeRamp.length)));
              col = resolveCol(activeRamp[rIdx]!);
              em = Math.round(emissiveVal * 0.85);
            } else {
              col = hotEdgeCol;
              em = emissiveVal;
            }
            out.setPixel(x, y, [col[0], col[1], col[2], 255], 0, src.heightMap[idx]!, src.layerId[idx]!);
            out.emissiveMap[idx] = em;
            out.specularMap[idx] = src.specularMap[idx]!;
          } else {
            copyPixelMeta(src, out, idx, idx);
          }
        }
      }
      for (const e of embers) {
        const dIdx = e.y * w + e.x;
        if (out.rgba[dIdx * 4 + 3]! === 0) {
          out.setPixel(e.x, e.y, [e.col[0], e.col[1], e.col[2], 255], 0, 128, 0);
          out.emissiveMap[dIdx] = e.em;
          // 1px 孤立点を避けつつ立ち昇る火の粉の尾を 1px 添える
          if (e.y + 1 < h) {
            const tIdx = (e.y + 1) * w + e.x;
            if (out.rgba[tIdx * 4 + 3]! === 0) {
              const tailCol = resolveCol(activeRamp[Math.max(0, Math.min(1, activeRamp.length - 3))]!);
              out.setPixel(e.x, e.y + 1, [tailCol[0], tailCol[1], tailCol[2], 255], 0, 120, 0);
              out.emissiveMap[tIdx] = Math.round(e.em * 0.65);
            }
          }
        }
      }
      return out;
    }

    if (mode === "shatter") {
      const cellSize = Math.max(2, Math.min(6, Math.round(noiseScale)));
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (src.rgba[idx * 4 + 3]! === 0) continue;
          if ((src.flags[idx]! & FLAG_SHADOW) !== 0) {
            if (progress < 0.65) copyPixelMeta(src, out, idx, idx);
            continue;
          }
          const gx = Math.floor(x / cellSize);
          const gy = Math.floor(y / cellSize);
          const cellCx = gx * cellSize + cellSize * 0.5;
          const cellCy = gy * cellSize + cellSize * 0.5;
          const th = evalThreshold(cellCx, cellCy);
          if (th >= pScaled) {
            copyPixelMeta(src, out, idx, idx);
            continue;
          }
          const localP = Math.min(1, (pScaled - th) / Math.max(0.12, 1 - th + edgeWidth));
          if (localP > 0.86) continue;

          const ang = Math.atan2(cellCy - bcy, cellCx - bcx) + (hash01(gx, gy, seed, 61) - 0.5) * 1.2;
          const spd = 0.65 + hash01(gx, gy, seed, 67) * 0.95;
          const dist = scatterDist * spd * Math.pow(localP, 0.72) * 1.45;
          const grav = localP * localP * scatterDist * 0.55;
          const nx = Math.round(x + Math.cos(ang) * dist);
          const ny = Math.round(y + Math.sin(ang) * dist - localP * 3 + grav);
          if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
            const dIdx = ny * w + nx;
            copyPixelMeta(src, out, idx, dIdx);
            // 飛び始めの破片縁に一瞬の衝撃ハイライトを乗せる
            if (localP < 0.14 && edgeColParam && edgeColParam[3] > 0) {
              out.emissiveMap[dIdx] = Math.round(emissiveVal * 0.5);
            }
          }
        }
      }
      return out;
    }

    if (mode === "teleport") {
      for (let y = 0; y < h; y++) {
        // 走査線ジッターでデジタル転送感を作る
        const lineJitter = (hash01(y, seed, 71) - 0.5) * 0.08;
        const beamCol = resolveCol(activeRamp[Math.max(1, activeRamp.length - 2)]!);
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (src.rgba[idx * 4 + 3]! === 0) continue;
          if ((src.flags[idx]! & FLAG_SHADOW) !== 0) {
            if (progress < 0.7) copyPixelMeta(src, out, idx, idx);
            continue;
          }
          const dirVal =
            direction === "topDown"
              ? (y - minY) / bh
              : direction === "centerOut"
                ? Math.min(1, Math.hypot(x - bcx, y - bcy) / maxR)
                : direction === "edgeIn"
                  ? 1 - Math.min(1, Math.hypot(x - bcx, y - bcy) / maxR)
                  : (maxY - y) / bh;
          const th = Math.max(0, Math.min(1, dirVal + lineJitter));
          if (th < pScaled - edgeWidth) {
            // 垂直転送ビーム筋を一定間隔で残す
            const behind = pScaled - edgeWidth - th;
            if (behind < edgeWidth * 1.4 && (x & 3) === 0 && (y & 1) === 0) {
              out.setPixel(x, y, [beamCol[0], beamCol[1], beamCol[2], 255], 0, 128, 0);
              out.emissiveMap[idx] = Math.round(emissiveVal * 0.8);
            }
            continue;
          }
          if (th < pScaled) {
            const u = (pScaled - th) / edgeWidth;
            const col = (y & 1) === 0 || u > 0.55 ? hotEdgeCol : beamCol;
            out.setPixel(x, y, [col[0], col[1], col[2], 255], 0, src.heightMap[idx]!, src.layerId[idx]!);
            out.emissiveMap[idx] = emissiveVal;
          } else {
            copyPixelMeta(src, out, idx, idx);
          }
        }
      }
      return out;
    }

    if (mode === "freeze" || mode === "petrify") {
      // 陰影輝度を維持したまま氷結／石化侵食する（シルエットは壊さない）
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          const sp = idx * 4;
          if (src.rgba[sp + 3]! === 0) continue;
          if ((src.flags[idx]! & FLAG_SHADOW) !== 0) {
            copyPixelMeta(src, out, idx, idx);
            continue;
          }
          const th = evalThreshold(x, y);
          if (th >= pScaled) {
            copyPixelMeta(src, out, idx, idx);
            continue;
          }
          const lum = colorLuma([src.rgba[sp]!, src.rgba[sp + 1]!, src.rgba[sp + 2]!, 255]);
          const rimBand = pScaled - th < edgeWidth * 0.55;
          let col: Rgba;
          if (rimBand && mode === "freeze") {
            col = hotEdgeCol;
          } else {
            const grain = mode === "petrify" ? (hash01(x, y, seed, 83) - 0.5) * 0.14 : 0;
            const normL = Math.max(0, Math.min(1, lum * 1.05 + grain));
            const rIdx = Math.max(0, Math.min(activeRamp.length - 1, Math.round(normL * (activeRamp.length - 1))));
            col = resolveCol(activeRamp[rIdx]!);
          }
          out.setPixel(x, y, [col[0], col[1], col[2], 255], 0, src.heightMap[idx]!, src.layerId[idx]!);
          out.specularMap[idx] = mode === "freeze" ? 235 : 42;
          out.emissiveMap[idx] = mode === "freeze" && rimBand ? Math.round(emissiveVal * 0.45) : 0;
          if (src.normalOverride && src.normalOverride[sp + 3]! > 0) {
            const nOut = out.ensureNormalOverride();
            nOut[sp] = src.normalOverride[sp]!;
            nOut[sp + 1] = src.normalOverride[sp + 1]!;
            nOut[sp + 2] = src.normalOverride[sp + 2]!;
            nOut[sp + 3] = src.normalOverride[sp + 3]!;
          }
        }
      }
      return out;
    }

    // mode === "glitch": 水平スライス変位＋走査線ドロップアウト＋RGB 収差アクセント
    const bandH = Math.max(1, Math.min(4, Math.round(noiseScale * 0.6)));
    const phase = Math.floor(progress * 16);
    const accentCyan = resolveCol(activeRamp[Math.min(2, activeRamp.length - 1)]!);
    const accentMag = resolveCol(activeRamp[Math.min(1, activeRamp.length - 1)]!);

    for (let y = 0; y < h; y++) {
      const band = Math.floor(y / bandH);
      const rBand = hash01(band, phase, seed, 101);
      const isGlitched = rBand < progress * 0.85;
      const dropLine = rBand < progress * 0.25 && (y & 1) === 1;
      const shiftX = isGlitched ? Math.round((hash01(band, phase, seed, 107) - 0.5) * 2 * scatterDist * progress) : 0;

      for (let x = 0; x < w; x++) {
        if (dropLine) continue;
        const sx = x - shiftX;
        if (sx < 0 || sx >= w) continue;
        const sIdx = y * w + sx;
        const dIdx = y * w + x;
        if (src.rgba[sIdx * 4 + 3]! === 0) continue;

        copyPixelMeta(src, out, sIdx, dIdx);

        if (isGlitched && Math.abs(shiftX) >= 2) {
          // 端の 1〜2px にグリッチ色収差帯を乗せる（半透明ゼロ）
          const prevX = sx - Math.sign(shiftX);
          const isEdge = prevX < 0 || prevX >= w || src.rgba[(y * w + prevX) * 4 + 3]! === 0;
          if (isEdge) {
            const c = shiftX > 0 ? accentCyan : accentMag;
            out.setPixel(x, y, [c[0], c[1], c[2], 255], 0, src.heightMap[sIdx]!, src.layerId[sIdx]!);
            out.emissiveMap[dIdx] = emissiveVal;
          }
        }
      }
    }

    return out;
  },
});
