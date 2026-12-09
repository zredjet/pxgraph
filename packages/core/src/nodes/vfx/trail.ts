// Phase 28: vfx.trail（105 番目ノード）— 先端白熱→尾ディザ消散の滑らかエネルギーリボン＆軌跡ジェネレータ。
// 4 スタイル（ribbon / comet / spark / ribbonArc）× zHalf 前後 Z 分割 × ループ／ワンショット両対応 × 半透明ゼロ × emissiveMap。

import { hash01 } from "../../graph/hash";
import type { Point2D, Rgba } from "../../graph/types";
import { DITHER_MODES, ditherThreshold, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const TRAIL_STYLES = ["ribbon", "comet", "spark", "ribbonArc"] as const;
export type TrailStyle = (typeof TRAIL_STYLES)[number];

export const TRAIL_Z_HALVES = ["all", "front", "back"] as const;
export type TrailZHalf = (typeof TRAIL_Z_HALVES)[number];

const TAU = Math.PI * 2;
const DEG2RAD = Math.PI / 180;

const DEFAULT_TRAIL_RAMPS: Record<TrailStyle, readonly Rgba[]> = {
  ribbon: [
    [32, 92, 198, 255],
    [54, 188, 246, 255],
    [156, 242, 255, 255],
    [248, 254, 255, 255],
  ],
  comet: [
    [172, 62, 32, 255],
    [244, 146, 48, 255],
    [255, 224, 108, 255],
    [255, 254, 232, 255],
  ],
  spark: [
    [116, 42, 188, 255],
    [214, 78, 248, 255],
    [255, 174, 255, 255],
    [255, 248, 255, 255],
  ],
  ribbonArc: [
    [168, 108, 32, 255],
    [242, 192, 74, 255],
    [255, 240, 152, 255],
    [255, 254, 236, 255],
  ],
};

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

interface TrailSample {
  x: number;
  y: number;
  z: number; // +1=手前, -1=背後（ribbonArc で 3D 周回分離に使う）
}

export default defineNode({
  type: "vfx.trail",
  summary:
    "軌道曲線・制御点または 2.5D 周回楕円に沿って先端白熱→尾ディザ消散する滑らかエネルギーリボン軌跡（ribbon / comet / spark / ribbonArc）。zHalf（all/front/back）によるキャラ前後ラップ・完全ループ＆ワンショット両対応・半透明ゼロ・emissiveMap 完備。",
  inputs: {
    in: { optional: true, doc: "任意の下地画像（省略時は透明キャンバスへ軌跡のみ描く）" },
  },
  params: {
    style: p.enum({
      default: "ribbon",
      options: TRAIL_STYLES,
      doc: "軌跡スタイル（ribbon=滑らか光リボン / comet=彗星ヘッド＆星塵尾 / spark=帯電スパーク軌跡 / ribbonArc=2.5D 傾斜周回オーラ帯）。",
    }),
    points: p.points({
      default: [],
      minPoints: 0,
      doc: "軌道制御点 [[x0,y0], [x1,y1], ...]（省略時はスタイル最適の S 字／斜め彗星／周回楕円を自動生成）。",
    }),
    cx: p.int({ default: -1, min: -1, max: 512, hardMin: -64, hardMax: 1024, doc: "自動軌道（ribbonArc 等）の中心 X（負値でキャンバス中央）。" }),
    cy: p.int({ default: -1, min: -1, max: 512, hardMin: -64, hardMax: 1024, doc: "自動軌道の中心 Y（負値でキャンバス中央）。" }),
    radius: p.number({ default: 20, min: 4, max: 200, hardMin: 2, hardMax: 512, doc: "ribbonArc 自動周回軌道の横半径（px）。" }),
    squashY: p.number({ default: 0.44, min: 0.15, max: 1.0, hardMin: 0.1, hardMax: 1.0, doc: "ribbonArc の 2.5D 縦つぶれ率（0.35〜0.55 で立体周回感）。" }),
    angle: p.number({ default: -18, min: -180, max: 180, doc: "ribbonArc の傾き角（度）。" }),
    zHalf: p.enum({
      default: "all",
      options: TRAIL_Z_HALVES,
      doc: "ribbonArc 時の Z 分割描画（all=全周 / back=背後半分のみ / front=手前半分のみ。キャラを挟む 2 段合成に最適）。",
    }),
    width: p.number({ default: 4.2, min: 1.2, max: 20, hardMin: 0.8, hardMax: 48, doc: "先端付近の最大リボン幅（px）。" }),
    tailLength: p.number({ default: 0.72, min: 0.15, max: 1.0, hardMin: 0.05, hardMax: 1.0, doc: "軌道全体に対する可視テール長比率（0.15..1.0）。" }),
    progress: p.number({
      default: -1,
      min: -1,
      max: 1,
      hardMin: -1,
      hardMax: 1,
      doc: "先端の進行位置（0..1。負値でアニメ時刻 t に自動連動）。",
    }),
    loop: p.bool({ default: true, doc: "true のとき軌道終端と始端を繋いで完全シームレスループにする。" }),
    ramp: p.ramp({ default: "", doc: "軌跡の 4 段階カラーランプ（尾暗→中明→白熱芯）。省略時はスタイル既定。" }),
    headGlow: p.bool({ default: true, doc: "先端へ白熱コアと 4 芒スター閃光を添える。" }),
    dither: p.enum({ default: "bayer4", options: DITHER_MODES, doc: "テール消散部の秩序ディザ方式（半透明ゼロ）。" }),
    emissive: p.int({ default: 240, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "軌跡の HD-2D 自発光強度。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "スパーク揺らぎ・星塵の決定論シード。" }),
  },
  example: {
    style: "ribbonArc",
    radius: 20,
    squashY: 0.44,
    angle: -18,
    width: 4.2,
    headGlow: true,
  },
  execute(ctx) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const src = ctx.input("in");
    const out = src ? src.clone() : new PixelBuffer(cw, ch);

    const style = ctx.enumVal("style") as TrailStyle;
    const pts = ctx.points("points");
    const rawCx = ctx.int("cx");
    const rawCy = ctx.int("cy");
    const cx = rawCx >= 0 ? rawCx : Math.round(cw * 0.5);
    const cy = rawCy >= 0 ? rawCy : Math.round(ch * 0.5);
    const radius = Math.max(3, ctx.number("radius"));
    const squashY = Math.max(0.1, Math.min(1, ctx.number("squashY")));
    const angleRad = ctx.number("angle") * DEG2RAD;
    const zHalf = ctx.enumVal("zHalf") as TrailZHalf;
    const maxW = Math.max(1, ctx.number("width"));
    const tailLen = Math.max(0.08, Math.min(1, ctx.number("tailLength")));
    const rawProg = ctx.number("progress");
    const prog = rawProg >= 0 ? rawProg : ctx.evalCtx.t;
    const loop = ctx.bool("loop");

    const rampRes = ctx.ramp("ramp");
    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : DEFAULT_TRAIL_RAMPS[style];
    const headGlow = ctx.bool("headGlow");
    const dither = ctx.enumVal("dither") as DitherMode;
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const seed = ctx.int("seed");

    const pick = (v: number): Rgba => {
      const idx = Math.max(0, Math.min(ramp.length - 1, Math.round(Math.max(0, Math.min(1, v)) * (ramp.length - 1))));
      return ramp[idx]!;
    };

    // 軌道サンプラー（u in 0..1 -> {x, y, z}）
    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);
    const defaultPts: readonly Point2D[] =
      style === "comet"
        ? [
            { x: Math.round(cw * 0.14), y: Math.round(ch * 0.78) },
            { x: Math.round(cw * 0.42), y: Math.round(ch * 0.54) },
            { x: Math.round(cw * 0.68), y: Math.round(ch * 0.34) },
            { x: Math.round(cw * 0.86), y: Math.round(ch * 0.18) },
          ]
        : [
            { x: Math.round(cw * 0.14), y: Math.round(ch * 0.72) },
            { x: Math.round(cw * 0.36), y: Math.round(ch * 0.22) },
            { x: Math.round(cw * 0.64), y: Math.round(ch * 0.76) },
            { x: Math.round(cw * 0.86), y: Math.round(ch * 0.24) },
          ];

    const useOrbit = style === "ribbonArc" && pts.length < 2;
    const ctrlPts: readonly Point2D[] = pts.length >= 2 ? pts : defaultPts;

    const samplePath = (uRaw: number): TrailSample => {
      const u = loop ? ((uRaw % 1) + 1) % 1 : Math.max(0, Math.min(1, uRaw));
      if (useOrbit) {
        const th = u * TAU;
        const lx = Math.cos(th) * radius;
        const ly = Math.sin(th) * radius * squashY;
        return {
          x: cx + lx * cosA - ly * sinA,
          y: cy + lx * sinA + ly * cosA,
          z: Math.sin(th), // >= 0: 手前, < 0: 背後
        };
      }
      const n = ctrlPts.length;
      const segs = loop ? n : n - 1;
      const f = u * segs;
      const i1 = Math.floor(f) % n;
      const lt = f - Math.floor(f);
      const getP = (idx: number): Point2D => {
        if (loop) return ctrlPts[((idx % n) + n) % n]!;
        return ctrlPts[Math.max(0, Math.min(n - 1, idx))]!;
      };
      const p0 = getP(i1 - 1);
      const p1 = getP(i1);
      const p2 = getP(i1 + 1);
      const p3 = getP(i1 + 2);
      return {
        x: catmullRom(p0.x, p1.x, p2.x, p3.x, lt),
        y: catmullRom(p0.y, p1.y, p2.y, p3.y, lt),
        z: 1,
      };
    };

    const plotTrail = (px: number, py: number, tone: number, emScale: number, priority: number, prioBuf: Float32Array): void => {
      if (px < 0 || px >= cw || py < 0 || py >= ch) return;
      const idx = py * cw + px;
      if (priority < prioBuf[idx]!) return;
      prioBuf[idx] = priority;
      const col = pick(tone);
      out.setPixel(px, py, [col[0], col[1], col[2], 255], 0, 232, 7);
      if (emissiveVal > 0 && emScale > 0) {
        out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, Math.min(255, Math.round(emissiveVal * emScale)));
      }
    };

    const prioBuf = new Float32Array(cw * ch).fill(-1);
    const steps = 84;
    const headU = loop ? prog : 0.12 + prog * 0.88;

    for (let s = 0; s <= steps; s++) {
      // frac: 0 = 尾端, 1 = 先端ヘッド
      const frac = s / steps;
      const u = headU - (1 - frac) * tailLen;
      if (!loop && u < 0) continue;
      const pt = samplePath(u);
      if (zHalf === "front" && pt.z < 0) continue;
      if (zHalf === "back" && pt.z >= 0) continue;

      let pxC = pt.x;
      let pyC = pt.y;
      if (style === "spark") {
        const jag = (hash01(s, Math.floor(prog * 8), seed, 37) - 0.5) * 3.2 * (1 - frac * 0.45);
        pxC += jag;
        pyC += (hash01(s, Math.floor(prog * 8), seed, 53) - 0.5) * 2.8 * (1 - frac * 0.45);
      }

      // 先端へ向かって膨らみ、尾端へ細くなる優美なテーパー
      const taper = Math.pow(frac, 0.72) * (1 - Math.max(0, frac - 0.88) * 1.4);
      const rad = Math.max(0.75, maxW * 0.5 * taper);
      const minX = Math.max(0, Math.floor(pxC - rad - 0.5));
      const maxX = Math.min(cw - 1, Math.ceil(pxC + rad + 0.5));
      const minY = Math.max(0, Math.floor(pyC - rad - 0.5));
      const maxY = Math.min(ch - 1, Math.ceil(pyC + rad + 0.5));

      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const d = Math.hypot(px - pxC, py - pyC);
          if (d > rad + 0.15) continue;
          const radialCore = 1 - d / Math.max(0.75, rad);
          // 尾端 35% は秩序ディザで滑らかに消散（半透明ゼロ）
          if (frac < 0.35) {
            const thr = dither === "none" ? 0.5 : ditherThreshold(dither, px, py);
            const fade = (frac / 0.35) * (0.45 + 0.55 * radialCore);
            if (fade < thr * 0.85) continue;
          }
          const tone = Math.min(1, frac * 0.65 + radialCore * 0.48);
          const emScale = Math.min(1, 0.35 + frac * 0.55 + radialCore * 0.25);
          plotTrail(px, py, tone, emScale, frac + radialCore * 0.2, prioBuf);
        }
      }

      // comet / spark の後流に 2×2 の星塵・火花塊を散らす（孤立 1px ゼロ）
      if ((style === "comet" || style === "spark") && s % 10 === 4 && frac > 0.18 && frac < 0.86) {
        const offX = (hash01(s, seed, 71) - 0.5) * maxW * 2.1;
        const offY = (hash01(s, seed, 79) - 0.5) * maxW * 2.1;
        const sx = Math.round(pxC + offX);
        const sy = Math.round(pyC + offY);
        const st = style === "comet" ? 0.85 : 0.92;
        plotTrail(sx, sy, st, 0.88, frac + 0.3, prioBuf);
        plotTrail(sx + 1, sy, st * 0.72, 0.68, frac + 0.25, prioBuf);
      }
    }

    // 先端ヘッド白熱コア＆4 芒スターグレア
    if (headGlow) {
      const hp = samplePath(headU);
      const vis = zHalf === "all" || (zHalf === "front" && hp.z >= 0) || (zHalf === "back" && hp.z < 0);
      if (vis) {
        const hx = Math.round(hp.x);
        const hy = Math.round(hp.y);
        const coreR = Math.max(1.5, maxW * (style === "comet" ? 0.68 : 0.48));
        const starL = Math.max(3, Math.round(maxW * (style === "comet" ? 1.5 : 1.05)));
        for (let dy = -starL; dy <= starL; dy++) {
          for (let dx = -starL; dx <= starL; dx++) {
            const d = Math.hypot(dx, dy);
            if (d <= coreR) {
              plotTrail(hx + dx, hy + dy, 1.0, 1.0, 3.0, prioBuf);
            } else if ((dx === 0 && Math.abs(dy) <= starL) || (dy === 0 && Math.abs(dx) <= starL)) {
              const sf = 1 - Math.max(Math.abs(dx), Math.abs(dy)) / Math.max(1, starL);
              if (sf > 0.15) {
                plotTrail(hx + dx, hy + dy, sf > 0.48 ? 0.96 : 0.62, 0.92, 2.5, prioBuf);
              }
            }
          }
        }
      }
    }

    return out;
  },
});
