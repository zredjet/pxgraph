import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const IMPACT_MODES = ["burst", "ring", "star", "hitstop"] as const;
export type ImpactMode = (typeof IMPACT_MODES)[number];

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

const DEFAULT_IMPACT_RAMP: readonly Rgba[] = [
  [112, 42, 74, 255],
  [234, 108, 46, 255],
  [255, 214, 96, 255],
  [255, 255, 240, 255],
];

function drawEmissivePx(out: PixelBuffer, x: number, y: number, col: Rgba, em: number): void {
  if (x < 0 || x >= out.width || y < 0 || y >= out.height) return;
  const idx = y * out.width + x;
  out.setPixel(x, y, [col[0], col[1], col[2], 255], 0, 220, 0);
  out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, em);
  out.specularMap[idx] = 225;
}

export default defineNode({
  type: "vfx.impact",
  summary:
    "ヒットスパーク十字星・同心衝撃波リング・放射集中線バーストを描く打撃＆爆発インパクト VFX ノード（楕円接地リング squashY・HD-2D 自発光対応）。",
  inputs: {
    in: { optional: true, doc: "任意の下地画像（省略時は透明キャンバスへインパクトのみ描く）" },
  },
  params: {
    mode: p.enum({
      default: "burst",
      options: IMPACT_MODES,
      doc: "演出モード（burst=十字星＋衝撃波リング＋放射針 / ring=同心衝撃波リング / star=鋭利ヒットスパーク星 / hitstop=フラッシュ集中線）。",
    }),
    cx: p.number({ default: -1, min: -1, max: 256, hardMin: -1, hardMax: 1024, doc: "衝撃中心 X（負値でキャンバス中央）。" }),
    cy: p.number({ default: -1, min: -1, max: 256, hardMin: -1, hardMax: 1024, doc: "衝撃中心 Y（負値でキャンバス中央）。" }),
    radius: p.number({ default: 16, min: 3, max: 128, hardMin: 2, hardMax: 512, doc: "最大展開半径（px）。" }),
    progress: p.number({
      default: 0.42,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "展開進行度（0=閃光発生、0.35〜0.55=最大インパクト、1=拡散消滅）。",
    }),
    rays: p.int({ default: 8, min: 4, max: 24, hardMin: 2, hardMax: 48, doc: "放射スパーク・集中線本数。" }),
    ringThickness: p.number({ default: 2.2, min: 1, max: 10, hardMin: 0.8, hardMax: 24, doc: "衝撃波リングの最大太さ（px）。" }),
    squashY: p.number({ default: 1.0, min: 0.25, max: 1.5, hardMin: 0.2, hardMax: 2.0, doc: "縦潰し比（0.45〜0.6 で地面平行の衝撃波に）。" }),
    rotation: p.number({ default: 0, min: -360, max: 360, doc: "スパーク全体の回転角（度）。" }),
    ramp: p.ramp({ default: "", doc: "衝撃波＆スパークのカラーランプ。" }),
    coreColor: p.color({ default: "#ffffff", optional: true, doc: "中心フラッシュ芯色。" }),
    emissive: p.int({ default: 250, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "HD-2D 自発光強度。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "放射線の長さ・切れ目の決定論シード。" }),
  },
  example: {
    mode: "burst",
    cx: 24,
    cy: 24,
    radius: 18,
    progress: "t",
    rays: 8,
    ramp: "@fire",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const mode = ctx.enumVal("mode") as ImpactMode;
    const cxP = ctx.number("cx");
    const cyP = ctx.number("cy");
    const cx = cxP < 0 ? w * 0.5 : cxP;
    const cy = cyP < 0 ? h * 0.5 : cyP;
    const radius = Math.max(2, ctx.number("radius"));
    const progress = Math.max(0, Math.min(1, ctx.number("progress")));
    const rays = Math.max(2, ctx.int("rays"));
    const ringThick = Math.max(0.8, ctx.number("ringThickness"));
    const squashY = Math.max(0.2, ctx.number("squashY"));
    const rotRad = ctx.number("rotation") * DEG;
    const rampRes = ctx.ramp("ramp");
    const coreParam = ctx.color("coreColor");
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const seed = ctx.int("seed");

    if (progress <= 0.01 || progress >= 0.995) return out;

    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : DEFAULT_IMPACT_RAMP;
    const coreCol: Rgba = coreParam && coreParam[3] > 0 ? coreParam : ramp[ramp.length - 1]!;
    const midCol: Rgba = ramp[Math.max(1, ramp.length - 2)]!;
    const darkCol: Rgba = ramp[Math.max(0, Math.min(1, ramp.length - 3))]!;

    const easeOut = 1 - (1 - progress) * (1 - progress);
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);

    // 1. 衝撃波リング（burst / ring）
    if (mode === "burst" || mode === "ring") {
      const ringR = Math.max(1.5, radius * (0.2 + 0.82 * easeOut));
      const curThick = ringThick * Math.max(0.25, 1 - progress * 0.72);
      const breakThreshold = progress > 0.6 ? (progress - 0.6) / 0.4 : 0;

      const minY = Math.max(0, Math.floor(cy - (ringR + curThick + 2) * squashY));
      const maxY = Math.min(h - 1, Math.ceil(cy + (ringR + curThick + 2) * squashY));
      const minX = Math.max(0, Math.floor(cx - (ringR + curThick + 2)));
      const maxX = Math.min(w - 1, Math.ceil(cx + (ringR + curThick + 2)));

      for (let py = minY; py <= maxY; py++) {
        const dy = (py + 0.5 - cy) / squashY;
        for (let px = minX; px <= maxX; px++) {
          const dx = px + 0.5 - cx;
          const dist = Math.hypot(dx, dy);
          const diff = Math.abs(dist - ringR);
          if (diff > curThick * 0.55) continue;

          if (breakThreshold > 0) {
            const ang = Math.atan2(dy, dx);
            const seg = Math.sin(ang * 7 + seed * 2.1) * 0.5 + 0.5;
            if (seg < breakThreshold * 0.85) continue;
          }

          const col =
            diff < curThick * 0.24 && progress < 0.55
              ? coreCol
              : progress < 0.65
                ? midCol
                : darkCol;
          drawEmissivePx(out, px, py, col, Math.round(emissiveVal * (1 - progress * 0.35)));
        }
      }
      // ring モードは内側にもう 1 本細い余韻リングを描く
      if (mode === "ring" && progress > 0.22 && progress < 0.82) {
        const innerR = ringR * 0.58;
        const steps = Math.max(16, Math.ceil(innerR * TAU * 1.4));
        for (let i = 0; i < steps; i++) {
          const a = (i / steps) * TAU;
          if ((i & 3) === 0 && progress > 0.5) continue;
          const px = Math.round(cx + Math.cos(a) * innerR);
          const py = Math.round(cy + Math.sin(a) * innerR * squashY);
          drawEmissivePx(out, px, py, darkCol, Math.round(emissiveVal * 0.65));
        }
      }
    }

    // 2. 放射集中線＆針スパーク（burst / hitstop）
    if (mode === "burst" || mode === "hitstop") {
      const rayCount = mode === "hitstop" ? Math.max(8, rays) : rays;
      const startDist = radius * (mode === "hitstop" ? 0.12 + progress * 0.38 : 0.28 + progress * 0.36);
      const endDist = radius * (mode === "hitstop" ? 0.65 + easeOut * 0.55 : 0.58 + easeOut * 0.55);

      for (let i = 0; i < rayCount; i++) {
        const baseA = (i / rayCount) * TAU + rotRad;
        const jitter = (hash01(i, seed, 21) - 0.5) * (TAU / rayCount) * 0.34;
        const a = baseA + jitter;
        const lenScale = 0.68 + hash01(i, seed, 29) * 0.52;
        const r0 = startDist * (0.75 + hash01(i, seed, 31) * 0.4);
        const r1 = Math.max(r0 + 1.5, endDist * lenScale);
        if (progress > 0.85 && (i & 1) === 1) continue;

        const steps = Math.max(2, Math.ceil((r1 - r0) * 1.6));
        const dx = Math.cos(a);
        const dy = Math.sin(a) * squashY;
        for (let s = 0; s <= steps; s++) {
          const u = s / steps;
          const rr = r0 + (r1 - r0) * u;
          const px = Math.round(cx + dx * rr);
          const py = Math.round(cy + dy * rr);
          const col = u < 0.35 && progress < 0.6 ? coreCol : u < 0.78 ? midCol : darkCol;
          drawEmissivePx(out, px, py, col, Math.round(emissiveVal * (1 - u * 0.35)));
        }
      }
    }

    // 3. 鋭利ヒットスパーク十字星（burst / star / hitstop 前半）
    if (mode === "star" || (mode === "burst" && progress < 0.72) || (mode === "hitstop" && progress < 0.55)) {
      const starLife = mode === "star" ? Math.sin(progress * Math.PI) : Math.max(0, 1 - progress / 0.72);
      const starR = Math.max(2.5, radius * (mode === "star" ? 0.92 : 0.62) * (0.35 + 0.65 * starLife));
      const minY = Math.max(0, Math.floor(cy - starR * squashY - 1));
      const maxY = Math.min(h - 1, Math.ceil(cy + starR * squashY + 1));
      const minX = Math.max(0, Math.floor(cx - starR - 1));
      const maxX = Math.min(w - 1, Math.ceil(cx + starR + 1));

      for (let py = minY; py <= maxY; py++) {
        const dy0 = (py + 0.5 - cy) / squashY;
        for (let px = minX; px <= maxX; px++) {
          const dx0 = px + 0.5 - cx;
          // 回転ローカル座標で 4 芒アストロイド（|x|^0.55 + |y|^0.55 <= R^0.55）を描く
          const rx = Math.abs(dx0 * cosR + dy0 * sinR);
          const ry = Math.abs(-dx0 * sinR + dy0 * cosR);
          const metric = Math.pow(rx / starR, 0.58) + Math.pow(ry / starR, 0.58);
          if (metric > 1.0) continue;
          const col = metric < 0.52 ? coreCol : metric < 0.82 ? midCol : darkCol;
          drawEmissivePx(out, px, py, col, emissiveVal);
        }
      }
    }

    return out;
  },
});
