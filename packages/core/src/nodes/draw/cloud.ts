import { hash01, posMod } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { DITHER_MODES, ditherThreshold, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const CLOUD_STYLES = ["cumulus", "stratus", "storm"] as const;
export type CloudStyle = (typeof CLOUD_STYLES)[number];

const DEFAULT_CUMULUS_RAMP: readonly Rgba[] = [
  [84, 104, 146, 255],
  [148, 172, 206, 255],
  [218, 232, 246, 255],
  [255, 252, 236, 255],
];

const DEFAULT_STORM_RAMP: readonly Rgba[] = [
  [34, 40, 62, 255],
  [66, 76, 104, 255],
  [114, 126, 152, 255],
  [184, 194, 208, 255],
];

interface CloudPuff {
  x: number;
  y: number;
  rx: number;
  ry: number;
  z: number;
}

export default defineNode({
  type: "draw.cloud",
  summary:
    "ボリューメトリック積乱雲（cumulus）・たなびく層雲（stratus）・嵐雲（storm）を描くプロシージャル雲ノード。球塊 3D 法線による上面暖ハイライト・丸いモコモコ陰影・平らな寒色底面・横スクロール完全ループ・芸術ディザ対応。",
  inputs: {
    in: { optional: true, doc: "任意の下地（空グラデーション等。省略時は透明キャンバスへ雲のみ描く）" },
  },
  params: {
    style: p.enum({
      default: "cumulus",
      options: CLOUD_STYLES,
      doc: "雲の造形スタイル（cumulus=入道雲・積乱雲 / stratus=たなびく層雲 / storm=重厚な嵐雲）。",
    }),
    cx: p.number({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "雲の中心 X（負値でキャンバス中央）。" }),
    cy: p.number({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "雲の中心 Y（負値でキャンバス中央）。" }),
    width: p.int({ default: 48, min: 8, max: 512, hardMin: 6, hardMax: 1024, doc: "雲の横幅（px）。" }),
    height: p.int({ default: 22, min: 6, max: 256, hardMin: 4, hardMax: 512, doc: "雲の高さ（px）。" }),
    puffs: p.int({ default: 8, min: 3, max: 24, hardMin: 2, hardMax: 48, doc: "モコモコ球塊（パフ）の個数。" }),
    flatBottom: p.number({
      default: 0.78,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "底面の平らさ（0=全周丸い、0.7〜0.9=積乱雲らしい平らな底面）。",
    }),
    light: p.vec2({ default: [-0.55, -0.85], doc: "太陽光方向 [lx, ly]（左上が既定）。" }),
    dither: p.enum({
      default: "blueNoise",
      options: DITHER_MODES,
      doc: "雲の階調境界ディザ方式（blueNoise で格子感ゼロの柔らかな雲肌）。",
    }),
    scroll: p.number({
      default: 0,
      min: -4,
      max: 4,
      hardMin: -16,
      hardMax: 16,
      doc: "1 ループ（t=0..1）あたりの横スクロール周期数（整数値でキャンバス幅を完全シームレスループ）。",
    }),
    ramp: p.ramp({ default: "", doc: "雲の明暗ランプ（寒色底影→白中調→暖ハイライト頂。省略時はスタイル既定）。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "球塊配置の決定論シード。" }),
  },
  example: {
    style: "cumulus",
    cx: 48,
    cy: 26,
    width: 56,
    height: 26,
    puffs: 9,
    dither: "blueNoise",
    ramp: "@cloud",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const style = ctx.enumVal("style") as CloudStyle;
    const cxP = ctx.number("cx");
    const cyP = ctx.number("cy");
    const cx0 = cxP < 0 ? w * 0.5 : cxP;
    const cy = cyP < 0 ? h * 0.5 : cyP;
    const cw = Math.max(6, ctx.int("width"));
    const ch = Math.max(4, ctx.int("height"));
    const puffCount = Math.max(2, ctx.int("puffs"));
    const flatBottom = Math.max(0, Math.min(1, ctx.number("flatBottom")));
    const lVec = ctx.vec2("light");
    const ditherMode = ctx.enumVal("dither") as DitherMode;
    const scroll = ctx.number("scroll");
    const rampRes = ctx.ramp("ramp");
    const seed = ctx.int("seed");

    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2
        ? rampRes.ramp.colors
        : style === "storm"
          ? DEFAULT_STORM_RAMP
          : DEFAULT_CUMULUS_RAMP;
    const rampId = rampRes.rampId;

    const lLen = Math.hypot(lVec[0], lVec[1], 0.55) || 1;
    const lx = lVec[0] / lLen;
    const ly = lVec[1] / lLen;
    const lz = 0.55 / lLen;

    const halfW = cw * 0.5;
    const halfH = ch * 0.5;
    const baseY = cy + halfH * (0.45 + 0.35 * flatBottom);

    // 1. スタイルに応じた球塊（パフ）群を決定論的に構築
    const puffs: CloudPuff[] = [];

    if (style === "stratus") {
      // 横長のたなびく層雲：低い楕円パフを横方向へ連ねる
      for (let i = 0; i < puffCount; i++) {
        const u = puffCount <= 1 ? 0.5 : i / (puffCount - 1);
        const spanX = (u - 0.5) * cw * 0.84;
        const arch = Math.sin(u * Math.PI);
        const rx = cw * (0.16 + 0.14 * arch + hash01(i, seed, 3) * 0.08);
        const ry = ch * (0.26 + 0.32 * arch + hash01(i, seed, 7) * 0.12);
        const py = cy + halfH * 0.18 - arch * ch * 0.22 + (hash01(i, seed, 11) - 0.5) * ch * 0.14;
        const pz = 0.3 + arch * 0.5 + hash01(i, seed, 13) * 0.2;
        puffs.push({ x: spanX, y: py - cy, rx, ry, z: pz });
      }
    } else {
      // cumulus / storm: 中心の大きな主峰＋左右の肩パフ＋底面を支える横パフ
      const crownScale = style === "storm" ? 1.15 : 1.0;
      // 主峰パフ（上部中央）
      puffs.push({
        x: (hash01(0, seed, 17) - 0.5) * halfW * 0.24,
        y: -halfH * 0.26 * crownScale,
        rx: halfW * (0.38 + hash01(0, seed, 19) * 0.08),
        ry: halfH * (0.58 + hash01(0, seed, 23) * 0.1),
        z: 1.0,
      });

      for (let i = 1; i < puffCount; i++) {
        const u = i / Math.max(1, puffCount - 1);
        const side = i % 2 === 1 ? -1 : 1;
        const ring = Math.ceil(i / 2) / Math.max(1, Math.ceil((puffCount - 1) / 2));
        const px = side * halfW * (0.22 + ring * 0.56) + (hash01(i, seed, 29) - 0.5) * halfW * 0.18;
        const envY = -halfH * (0.42 * (1 - ring * 0.78)) + halfH * 0.24;
        const py = envY + (hash01(i, seed, 31) - 0.5) * halfH * 0.24;
        const rBase = 0.24 + (1 - ring * 0.45) * 0.22 + hash01(i, seed, 37) * 0.09;
        const rx = halfW * rBase;
        const ry = halfH * (rBase * (style === "storm" ? 1.08 : 1.16));
        const pz = 0.4 + (1 - u) * 0.5 + hash01(i, seed, 41) * 0.25;
        puffs.push({ x: px, y: py, rx, ry, z: pz });
      }
    }

    const scrollShift = scroll !== 0 ? Math.round(ctx.evalCtx.t * scroll * w) : 0;
    const wrapX = scroll !== 0;

    // 2. 各画素で球塊群の最高表面 Z と合成 3D 法線を評価
    for (let py = 0; py < h; py++) {
      // 平底カット（わずかなうねり波を持たせて機械的直線を回避）
      const rawDy = py + 0.5 - cy;
      if (rawDy < -halfH * 1.45 || rawDy > halfH * 1.35) continue;

      for (let px = 0; px < w; px++) {
        const srcX = wrapX ? posMod(px - scrollShift, w) : px;
        let dx = srcX + 0.5 - cx0;
        if (wrapX) {
          if (dx > w * 0.5) dx -= w;
          else if (dx < -w * 0.5) dx += w;
        }
        if (Math.abs(dx) > halfW * 1.45) continue;

        // 平底ライン（flatBottom > 0 のとき底面を柔らかくクリップ）
        const bottomWave = Math.sin(dx * 0.22 + seed * 1.3) * (1.2 * (1 - flatBottom * 0.6));
        const clipY = baseY + bottomWave;
        if (flatBottom > 0.05 && py + 0.5 > clipY) continue;

        let bestDepth = -1;
        let pnx = 0;
        let pny = 0;
        let pnz = 1;

        for (let i = 0; i < puffs.length; i++) {
          const pf = puffs[i]!;
          const lxP = (dx - pf.x) / pf.rx;
          const lyP = (rawDy - pf.y) / pf.ry;
          const d2 = lxP * lxP + lyP * lyP;
          if (d2 >= 1) continue;
          const domeZ = Math.sqrt(1 - d2);
          const surfaceDepth = pf.z * 0.55 + domeZ * ((pf.rx + pf.ry) * 0.5) / Math.max(1, halfH);
          if (surfaceDepth > bestDepth) {
            bestDepth = surfaceDepth;
            pnx = lxP;
            pny = lyP;
            pnz = Math.max(0.15, domeZ);
          }
        }
        if (bestDepth < 0) continue;

        // 個別パフ法線と雲全体のマクロドーム法線をブレンドして一体感とモコモコ感を両立
        const mnx = Math.max(-1, Math.min(1, dx / Math.max(1, halfW)));
        const mny = Math.max(-1, Math.min(1, rawDy / Math.max(1, halfH)));
        const nx0 = pnx * 0.62 + mnx * 0.38;
        const ny0 = pny * 0.62 + mny * 0.38;
        const nz0 = pnz * 0.75 + 0.35;
        const nLen = Math.hypot(nx0, ny0, nz0) || 1;
        const nx = nx0 / nLen;
        const ny = ny0 / nLen;
        const nz = nz0 / nLen;

        // 光源内積 + 平底の寒色アンビエント影 + 上縁キャッチライト
        const ndotl = nx * lx + ny * ly + nz * lz;
        const yNorm = Math.max(0, Math.min(1, (py + 0.5 - (cy - halfH)) / Math.max(1, clipY - (cy - halfH))));
        const bottomShadow = Math.pow(yNorm, style === "storm" ? 1.35 : 1.75) * (style === "storm" ? 0.52 : 0.38);
        const topRim = ny < -0.45 && ndotl > 0.15 ? 0.16 : 0;
        const ambient = style === "storm" ? 0.24 : 0.34;
        const lit = Math.max(0, Math.min(1, ambient + Math.max(0, ndotl) * (1 - ambient) + topRim - bottomShadow));

        const d = ditherThreshold(ditherMode, px, py) * (0.9 / Math.max(2, ramp.length));
        const rIdx = Math.max(0, Math.min(ramp.length - 1, Math.round((lit + d) * (ramp.length - 1))));
        const col = ramp[rIdx]!;

        const hVal = Math.max(60, Math.min(248, Math.round(96 + Math.min(1, bestDepth * 0.65) * 144)));
        out.setPixel(px, py, [col[0], col[1], col[2], 255], rampId, hVal, 0);
        // 実 3D 法線マップ（+Y 上向き規約へ反転して保存）
        out.setNormalOverride(px, py, nx, -ny, nz);
      }
    }

    return out;
  },
});
