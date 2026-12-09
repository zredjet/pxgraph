import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const RUNE_STYLES = ["arcane", "celestial", "hex", "seal"] as const;
export type RuneStyle = (typeof RUNE_STYLES)[number];

const DEFAULT_RUNE_RAMP: readonly Rgba[] = [
  [38, 72, 168, 255],
  [58, 168, 248, 255],
  [146, 236, 255, 255],
  [244, 252, 255, 255],
];

const TAU = Math.PI * 2;

export default defineNode({
  type: "vfx.rune",
  summary:
    "回転する幾何学魔方陣・古代ルーン円環（同心円・星型多角形・逆回転内環・古代ルーン刻み・頂点オーブ・地面パース squashY・HD-2D emissive 発光）を半透明ゼロ・完全シームレスループで描く神秘魔法 VFX ノード。",
  inputs: {
    in: { optional: true, doc: "任意の下地（省略時は透明キャンバスへ魔方陣のみ描く）" },
  },
  params: {
    style: p.enum({
      default: "arcane",
      options: RUNE_STYLES,
      doc: "魔方陣スタイル（arcane=二重ルーン環＋星型多角形 / celestial=日月軌道＋放射羅針盤 / hex=錬金術六芒星＋頂点オーブ / seal=重厚な古代封印円陣）。",
    }),
    cx: p.number({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "中心 X（負値でキャンバス中央）。" }),
    cy: p.number({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "中心 Y（負値でキャンバス中央）。" }),
    radius: p.number({ default: 22, min: 6, max: 256, hardMin: 4, hardMax: 512, doc: "外周円環の半径（px）。" }),
    points: p.int({
      default: 6,
      min: 3,
      max: 12,
      hardMin: 3,
      hardMax: 16,
      doc: "内接星型・多角形の頂点数（5=五芒星、6=六芒星、8=八芒星）。",
    }),
    spin: p.number({
      default: 1,
      min: -4,
      max: 4,
      hardMin: -12,
      hardMax: 12,
      doc: "1 ループ（t=0..1）あたりの外環回転数（整数値で完全シームレスループ）。",
    }),
    innerSpin: p.number({
      default: -1,
      min: -4,
      max: 4,
      hardMin: -12,
      hardMax: 12,
      doc: "1 ループ（t=0..1）あたりの内環・星型逆回転数（整数値で完全シームレスループ）。",
    }),
    squashY: p.number({
      default: 1.0,
      min: 0.2,
      max: 1.0,
      hardMin: 0.15,
      hardMax: 1.0,
      doc: "縦の遠近圧縮率（1.0=真上正円、0.35〜0.55=キャラ足元へ 2.5D 接地した楕円パース魔方陣）。",
    }),
    pulse: p.number({
      default: 0.35,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "魔力の脈動強度（0=一定、0.3〜0.7=光輝が周期的に脈打つ）。",
    }),
    ramp: p.ramp({ default: "", doc: "魔法陣の発光色ランプ（省略時は既定の 4 段蒼白アルカナランプ）。" }),
    emissive: p.int({ default: 235, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "HD-2D 自発光強度（pixel.bloom と連動）。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "ルーン刻み模様の決定論シード。" }),
  },
  example: {
    style: "arcane",
    radius: 24,
    points: 6,
    spin: 1,
    innerSpin: -1,
    squashY: 0.45,
    ramp: "@magic",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const style = ctx.enumVal("style") as RuneStyle;
    const cxP = ctx.number("cx");
    const cyP = ctx.number("cy");
    const cx = cxP < 0 ? w * 0.5 : cxP;
    const cy = cyP < 0 ? h * 0.5 : cyP;
    const R = Math.max(4, ctx.number("radius"));
    const pts = Math.max(3, ctx.int("points"));
    const spin = ctx.number("spin");
    const innerSpin = ctx.number("innerSpin");
    const squashY = Math.max(0.15, Math.min(1, ctx.number("squashY")));
    const pulse = Math.max(0, Math.min(1, ctx.number("pulse")));
    const rampRes = ctx.ramp("ramp");
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const seed = ctx.int("seed");

    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : DEFAULT_RUNE_RAMP;
    const t = ctx.evalCtx.t;
    const outerRot = t * TAU * spin;
    const innerRot = t * TAU * innerSpin;
    const pulseLift = Math.sin(t * TAU) * 0.5 + 0.5; // 0..1

    const pickCol = (level: number): Rgba => {
      const boosted = Math.max(0, Math.min(1, level + (pulseLift - 0.5) * 0.25 * pulse));
      const idx = Math.max(0, Math.min(ramp.length - 1, Math.round(boosted * (ramp.length - 1))));
      return ramp[idx]!;
    };

    const plot = (x: number, y: number, level: number, emScale = 1): void => {
      const px = Math.round(x);
      const py = Math.round(y);
      if (px < 0 || px >= w || py < 0 || py >= h) return;
      const col = pickCol(level);
      const idx = py * w + px;
      const prevEm = out.emissiveMap[idx]!;
      const nextEm = Math.max(0, Math.min(255, Math.round(emissiveVal * emScale * (0.78 + 0.22 * pulseLift * pulse))));
      // より明るい魔法線を手前に優先描画
      if (out.rgba[idx * 4 + 3]! === 0 || nextEm >= prevEm - 10) {
        out.setPixel(px, py, [col[0], col[1], col[2], 255], 0, Math.min(250, 175 + Math.round(level * 65)), 2);
        if (emissiveVal > 0) out.emissiveMap[idx] = Math.max(prevEm, nextEm);
      }
    };

    const drawRing = (rad: number, level: number, emScale = 0.9, dashCount = 0, rot = 0): void => {
      const steps = Math.max(36, Math.ceil(rad * TAU * 1.8));
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * TAU + rot;
        if (dashCount > 0) {
          const dPhase = (((a - rot) / TAU) * dashCount) % 1;
          const pos = dPhase < 0 ? dPhase + 1 : dPhase;
          if (pos > 0.62) continue;
        }
        plot(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad * squashY, level, emScale);
      }
    };

    const drawChord = (
      ax: number,
      ay: number,
      bx: number,
      by: number,
      level: number,
      emScale = 0.92,
    ): void => {
      const steps = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) * 1.4));
      for (let s = 0; s <= steps; s++) {
        const f = s / steps;
        plot(ax + (bx - ax) * f, ay + (by - ay) * f, level, emScale);
      }
    };

    const drawOrb = (ox: number, oy: number, rOrb: number, level: number): void => {
      const ix = Math.round(ox);
      const iy = Math.round(oy);
      const rInt = Math.max(1, Math.round(rOrb));
      for (let dy = -rInt; dy <= rInt; dy++) {
        for (let dx = -rInt; dx <= rInt; dx++) {
          const d = Math.hypot(dx, dy / Math.max(0.45, squashY));
          if (d > rOrb + 0.15) continue;
          const core = d < rOrb * 0.45 ? 1.0 : level;
          plot(ix + dx, iy + dy, core, d < rOrb * 0.45 ? 1.0 : 0.85);
        }
      }
    };

    const ptAt = (rad: number, ang: number): readonly [number, number] => [
      cx + Math.cos(ang) * rad,
      cy + Math.sin(ang) * rad * squashY,
    ];

    // 1. 外周の二重同心円リング
    const rOuter = R;
    const rBand = Math.max(3, R * 0.82);
    const rInner = Math.max(2.5, R * 0.46);
    drawRing(rOuter, 0.85, 0.95);
    drawRing(rBand, 0.55, 0.78);

    // 2. 外環と帯の間の古代ルーン刻み（決定論的 2〜3px ルーン記号）
    const glyphCount = Math.max(8, Math.min(24, Math.round(R * 0.75)));
    const rGlyphMid = (rOuter + rBand) * 0.5;
    for (let g = 0; g < glyphCount; g++) {
      const ang = (g / glyphCount) * TAU + outerRot;
      const gKind = Math.floor(hash01(g, seed, 19) * 3);
      const [gx, gy] = ptAt(rGlyphMid, ang);
      const tx = -Math.sin(ang);
      const ty = Math.cos(ang) * squashY;
      const rx = Math.cos(ang);
      const ry = Math.sin(ang) * squashY;
      // 孤立 1px にならない 2〜3px の連結ルーン刻み
      plot(gx, gy, 0.75, 0.85);
      if (gKind === 0) {
        plot(gx + rx * 1.1, gy + ry * 1.1, 0.65, 0.75);
        plot(gx - rx * 1.1, gy - ry * 1.1, 0.65, 0.75);
      } else if (gKind === 1) {
        plot(gx + tx * 1.1, gy + ty * 1.1, 0.7, 0.8);
        plot(gx + rx * 1.0, gy + ry * 1.0, 0.55, 0.7);
      } else {
        plot(gx + tx * 1.0, gy + ty * 1.0, 0.65, 0.78);
        plot(gx - tx * 1.0, gy - ty * 1.0, 0.65, 0.78);
      }
    }

    // 3. スタイル別の幾何学魔方陣構造
    if (style === "arcane") {
      // 星型多角形（偶数は 2 つの重なり多角形、奇数は星型スキップ接続）
      const step = pts >= 5 ? (pts % 2 === 0 ? 2 : Math.floor(pts / 2)) : 1;
      for (let i = 0; i < pts; i++) {
        const a0 = (i / pts) * TAU + innerRot;
        const a1 = (((i + step) % pts) / pts) * TAU + innerRot;
        const [x0, y0] = ptAt(rBand, a0);
        const [x1, y1] = ptAt(rBand, a1);
        drawChord(x0, y0, x1, y1, 0.78, 0.92);
      }
      drawRing(rInner, 0.92, 0.96);
      drawOrb(cx, cy, Math.max(1.5, R * 0.1), 0.95);
      // 頂点ノード輝点
      for (let i = 0; i < pts; i++) {
        const a = (i / pts) * TAU + innerRot;
        const [vx, vy] = ptAt(rBand, a);
        drawOrb(vx, vy, Math.max(1.2, R * 0.065), 0.95);
      }
    } else if (style === "celestial") {
      // 日月軌道＋4 方位羅針盤スパイク＋回転する衛星オーブ
      drawRing(rBand * 0.74, 0.45, 0.72, 12, outerRot);
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * TAU + innerRot;
        const [ix0, iy0] = ptAt(rInner * 0.4, a);
        const [ox0, oy0] = ptAt(rOuter * 1.04, a);
        drawChord(ix0, iy0, ox0, oy0, 0.92, 0.98);
      }
      // 中央ダイヤモンド＋衛星 2 球
      for (let k = 0; k < 4; k++) {
        const a0 = (k / 4) * TAU + outerRot;
        const a1 = ((k + 1) / 4) * TAU + outerRot;
        const [x0, y0] = ptAt(rInner, a0);
        const [x1, y1] = ptAt(rInner, a1);
        drawChord(x0, y0, x1, y1, 0.72, 0.88);
      }
      const [m1x, m1y] = ptAt(rBand * 0.74, outerRot);
      const [m2x, m2y] = ptAt(rBand * 0.74, outerRot + Math.PI);
      drawOrb(m1x, m1y, Math.max(1.8, R * 0.11), 1.0);
      drawOrb(m2x, m2y, Math.max(1.4, R * 0.08), 0.88);
      drawOrb(cx, cy, Math.max(1.8, R * 0.12), 1.0);
    } else if (style === "hex") {
      // 二重錬金術六芒星（逆回転する 2 つの正三角形＋内接六角形）
      for (let tri = 0; tri < 2; tri++) {
        const rot = tri === 0 ? innerRot : -innerRot + Math.PI / 3;
        for (let i = 0; i < 3; i++) {
          const a0 = (i / 3) * TAU + rot;
          const a1 = (((i + 1) % 3) / 3) * TAU + rot;
          const [x0, y0] = ptAt(rBand, a0);
          const [x1, y1] = ptAt(rBand, a1);
          drawChord(x0, y0, x1, y1, tri === 0 ? 0.88 : 0.68, 0.94);
        }
      }
      drawRing(rInner * 0.92, 0.85, 0.92);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + outerRot;
        const [vx, vy] = ptAt(rBand, a);
        drawOrb(vx, vy, Math.max(1.4, R * 0.08), 0.95);
      }
      drawOrb(cx, cy, Math.max(1.6, R * 0.1), 1.0);
    } else {
      // seal: 重厚な三重同心封印陣＋放射軸＋破線リング
      drawRing(rBand * 0.66, 0.72, 0.86, pts * 2, innerRot);
      drawRing(rInner * 0.75, 0.92, 0.96);
      for (let i = 0; i < pts; i++) {
        const a = (i / pts) * TAU + outerRot;
        const [ax, ay] = ptAt(rInner * 0.75, a);
        const [bx, by] = ptAt(rBand, a);
        drawChord(ax, ay, bx, by, 0.64, 0.82);
        const [mx, my] = ptAt(rBand * 0.66, a + Math.PI / pts);
        drawOrb(mx, my, Math.max(1.2, R * 0.07), 0.9);
      }
      drawOrb(cx, cy, Math.max(2.0, R * 0.13), 1.0);
    }

    return out;
  },
});
