// Phase 19: draw.sdf — 2D ブーリアン＆滑らか融合 SDF 有機造形ノード。
// 8 種の 2D プリミティブ（circle/box/roundedBox/capsule/polygon/ring/star/crescent）を
// union/smoothUnion/subtract/smoothSubtract/intersect＋onion中空殻＋境界ノイズ変位で合成し、
// 段差ゼロの連続 heightMap と厳密解析法線（normalOverride）を同時出力する。

import { hash01 } from "../../graph/hash";
import type { Point2D, Rgba, SdfOp, SdfPrimitiveKind } from "../../graph/types";
import { PixelBuffer, pickRampTone, pointInPolygon } from "../../render/buffer";
import { defineNode, p, type ResolvedSdfShape } from "../define";

export const SDF_PRIMITIVE_KINDS: readonly SdfPrimitiveKind[] = [
  "circle",
  "box",
  "roundedBox",
  "capsule",
  "polygon",
  "ring",
  "star",
  "crescent",
] as const;

export const SDF_OPS: readonly SdfOp[] = [
  "union",
  "smoothUnion",
  "subtract",
  "smoothSubtract",
  "intersect",
] as const;

const DEG2RAD = Math.PI / 180;

function smoothNoise2D(seed: number, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const v00 = hash01(seed, x0, y0);
  const v10 = hash01(seed, x0 + 1, y0);
  const v01 = hash01(seed, x0, y0 + 1);
  const v11 = hash01(seed, x0 + 1, y0 + 1);
  const a = v00 + (v10 - v00) * sx;
  const b = v01 + (v11 - v01) * sx;
  return (a + (b - a) * sy) * 2 - 1;
}

function sdBox(px: number, py: number, hx: number, hy: number): number {
  const dx = Math.abs(px) - hx;
  const dy = Math.abs(py) - hy;
  const outD = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inD = Math.min(Math.max(dx, dy), 0);
  return outD + inD;
}

function sdCapsuleTaper(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  r1: number,
  r2: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const len2 = vx * vx + vy * vy;
  const t = len2 > 1e-6 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2)) : 0;
  const cx = ax + vx * t;
  const cy = ay + vy * t;
  const rad = r1 + (r2 - r1) * t;
  return Math.hypot(px - cx, py - cy) - rad;
}

function sdPolygon(px: number, py: number, pts: readonly Point2D[]): number {
  if (pts.length < 3) return 1e6;
  let minDist2 = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const ax = pts[j]!.x;
    const ay = pts[j]!.y;
    const bx = pts[i]!.x;
    const by = pts[i]!.y;
    const vx = bx - ax;
    const vy = by - ay;
    const wx = px - ax;
    const wy = py - ay;
    const len2 = vx * vx + vy * vy;
    const t = len2 > 1e-6 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2)) : 0;
    const dx = px - (ax + vx * t);
    const dy = py - (ay + vy * t);
    const d2 = dx * dx + dy * dy;
    if (d2 < minDist2) minDist2 = d2;
  }
  const dist = Math.sqrt(minDist2);
  return pointInPolygon(px, py, pts) ? -dist : dist;
}

function sdStar(px: number, py: number, outerR: number, innerR: number, spikes: number): number {
  const n = Math.max(3, spikes);
  const pts: Point2D[] = [];
  const step = Math.PI / n;
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI * 0.5 + i * step;
    const rad = i % 2 === 0 ? outerR : innerR;
    pts.push({ x: Math.cos(a) * rad, y: Math.sin(a) * rad });
  }
  return sdPolygon(px, py, pts);
}

function evalPrimitiveSdf(px: number, py: number, sh: ResolvedSdfShape): number {
  let d: number;
  if (sh.kind === "capsule") {
    const rStart = Math.max(0.4, sh.r);
    const rEnd = sh.r2 > 0 ? sh.r2 : rStart;
    d = sdCapsuleTaper(px, py, sh.pos[0], sh.pos[1], sh.to[0], sh.to[1], rStart, rEnd);
  } else if (sh.kind === "polygon" && sh.points && sh.points.length >= 3) {
    // 任意回転があるときは重心周りで逆回転
    if (Math.abs(sh.angle) > 1e-4) {
      let cx = 0;
      let cy = 0;
      for (const pt of sh.points) {
        cx += pt.x;
        cy += pt.y;
      }
      cx /= sh.points.length;
      cy /= sh.points.length;
      const rad = -sh.angle * DEG2RAD;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const rx = (px - cx) * c - (py - cy) * s + cx;
      const ry = (px - cx) * s + (py - cy) * c + cy;
      d = sdPolygon(rx, ry, sh.points);
    } else {
      d = sdPolygon(px, py, sh.points);
    }
  } else {
    // pos 中心のローカル座標（angle 逆回転付き）
    let lx = px - sh.pos[0];
    let ly = py - sh.pos[1];
    if (Math.abs(sh.angle) > 1e-4) {
      const rad = -sh.angle * DEG2RAD;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const rx = lx * c - ly * s;
      const ry = lx * s + ly * c;
      lx = rx;
      ly = ry;
    }

    if (sh.kind === "circle") {
      d = Math.hypot(lx, ly) - Math.max(0.4, sh.r);
    } else if (sh.kind === "box") {
      d = sdBox(lx, ly, Math.max(0.4, sh.size[0] * 0.5), Math.max(0.4, sh.size[1] * 0.5));
    } else if (sh.kind === "roundedBox") {
      const hx = Math.max(0.4, sh.size[0] * 0.5);
      const hy = Math.max(0.4, sh.size[1] * 0.5);
      const cr = Math.max(0, Math.min(Math.min(hx, hy) - 0.1, sh.r2));
      d = sdBox(lx, ly, hx - cr, hy - cr) - cr;
    } else if (sh.kind === "ring") {
      const halfThick = Math.max(0.4, sh.r2 * 0.5);
      d = Math.abs(Math.hypot(lx, ly) - Math.max(0.5, sh.r)) - halfThick;
    } else if (sh.kind === "star") {
      const outerR = Math.max(1, sh.r);
      const innerR = Math.max(0.4, Math.min(outerR * 0.95, sh.r2 > 0 ? sh.r2 : outerR * 0.45));
      d = sdStar(lx, ly, outerR, innerR, sh.spikes);
    } else if (sh.kind === "crescent") {
      const outerR = Math.max(1, sh.r);
      const cutR = Math.max(0.5, sh.r2 > 0 ? sh.r2 : outerR * 0.85);
      const dOuter = Math.hypot(lx, ly) - outerR;
      const dCut = Math.hypot(lx - sh.cutOffset[0], ly - sh.cutOffset[1]) - cutR;
      d = Math.max(dOuter, -dCut);
    } else {
      d = 1e6;
    }
  }

  if (sh.onion > 0) {
    d = Math.abs(d) - sh.onion * 0.5;
  }
  return d;
}

function smin(a: number, b: number, k: number): { d: number; h: number } {
  if (k <= 1e-4) return a <= b ? { d: a, h: 1 } : { d: b, h: 0 };
  const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / k));
  return { d: b * (1 - h) + a * h - k * h * (1 - h), h };
}

function smax(a: number, b: number, k: number): number {
  if (k <= 1e-4) return Math.max(a, b);
  const h = Math.max(0, Math.min(1, 0.5 - (0.5 * (b - a)) / k));
  return b * (1 - h) + a * h + k * h * (1 - h);
}

export default defineNode({
  type: "draw.sdf",
  summary:
    "2D 距離場（SDF）で複数プリミティブ（circle/box/roundedBox/capsule/polygon/ring/star/crescent）を滑らか融合（smoothUnion）・彫り込み減算（subtract/smoothSubtract）・積（intersect）・中空殻（onion）・境界ノイズ変位で合成し、段差ゼロの連続高さマップと厳密解析法線（normalOverride）を同時出力する",
  inputs: {},
  params: {
    shapes: p.sdfShapes({
      default: [
        { kind: "circle", pos: [16, 16], r: 8 },
        { kind: "circle", op: "smoothUnion", smoothK: 3, pos: [23, 16], r: 6 },
      ],
      doc: '2D SDF 形状配列（kind: circle|box|roundedBox|capsule|polygon|ring|star|crescent, op: union|smoothUnion|subtract|smoothSubtract|intersect, smoothK, pos, to, size, r, r2, angle, points, spikes, cutOffset, onion, ramp）',
    }),
    onion: p.number({
      default: 0,
      min: 0,
      max: 12,
      hardMin: 0,
      hardMax: 32,
      doc: "合成後の最終形状を中空殻（枠）にする厚み（px。0 で塗りつぶし）",
    }),
    noiseAmp: p.number({
      default: 0,
      min: 0,
      max: 6,
      hardMin: 0,
      hardMax: 16,
      doc: "輪郭の有機ノイズ変位量（px。0.6〜2.0 で岩肌・溶岩・雲・苔の自然な揺らぎが出る）",
    }),
    noiseFreq: p.number({
      default: 0.25,
      min: 0.05,
      max: 1.5,
      hardMin: 0.01,
      hardMax: 4,
      doc: "境界ノイズの空間周波数",
    }),
    seed: p.int({ default: 1, min: 0, max: 9999, animatable: false, doc: "境界ノイズ用シード" }),
    color: p.color({ default: "#ffffff", doc: "塗り色（ramp 未指定時に使用）" }),
    ramp: p.ramp({ doc: '既定のパレットランプ参照（例: "@armor"）。各 shape の ramp で部位別に上書き可能' }),
    tone: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "ramp 指定時の初期明度位置" }),
    profile: p.enum({
      default: "dome",
      options: ["dome", "bevel", "ridge", "flat"] as const,
      doc: "解析的距離場からの 3D 高さ＆法線形状（dome=滑らかな球面肉付け / bevel=彫刻ベベル / ridge=稜線 / flat=平坦）",
    }),
    bevelPx: p.number({
      default: 5,
      min: 0.5,
      max: 24,
      hardMin: 0.5,
      hardMax: 64,
      doc: "外周から頂点高さへ立ち上がる丸み・斜面の幅（px）",
    }),
    height: p.int({ default: 215, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "頂点の基準高さ（1〜255）" }),
    writeNormal: p.bool({
      default: true,
      animatable: false,
      doc: "true（既定）にすると連続 SDF 勾配から厳密解析法線（normalOverride）を書き込み、後段 pixel.shade v2 で段差・バンディングゼロの立体陰影になる",
    }),
  },
  example: {
    shapes: [
      { kind: "roundedBox", pos: [24, 24], size: [26, 30], r2: 6 },
      { kind: "circle", op: "smoothUnion", smoothK: 4, pos: [24, 37], r: 7 },
      { kind: "star", op: "smoothSubtract", smoothK: 1.2, pos: [24, 22], r: 7, r2: 3, spikes: 5 },
    ],
    ramp: "@armor",
    profile: "dome",
    bevelPx: 6,
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const buf = new PixelBuffer(w, h);
    const shapes = ctx.sdfShapes("shapes");
    if (shapes.length === 0) return buf;

    const globalOnion = ctx.number("onion");
    const noiseAmp = ctx.number("noiseAmp");
    const noiseFreq = ctx.number("noiseFreq");
    const seed = ctx.int("seed");
    const defaultRamp = ctx.ramp("ramp");
    const defaultColor: Rgba = ctx.color("color") ?? [255, 255, 255, 255];
    const tone = ctx.number("tone");
    const profile = ctx.enumVal("profile") as "dome" | "bevel" | "ridge" | "flat";
    const bevelPx = Math.max(0.5, ctx.number("bevelPx"));
    const baseHeight = ctx.int("height");
    const writeNormal = ctx.bool("writeNormal");

    const evalField = (px: number, py: number): { d: number; ownerIdx: number } => {
      let d = evalPrimitiveSdf(px, py, shapes[0]!);
      let ownerIdx = 0;

      for (let i = 1; i < shapes.length; i++) {
        const sh = shapes[i]!;
        const ds = evalPrimitiveSdf(px, py, sh);
        if (sh.op === "union") {
          if (ds < d) {
            d = ds;
            ownerIdx = i;
          }
        } else if (sh.op === "smoothUnion") {
          const res = smin(d, ds, sh.smoothK);
          if (ds < d) ownerIdx = i;
          d = res.d;
        } else if (sh.op === "subtract") {
          d = Math.max(d, -ds);
        } else if (sh.op === "smoothSubtract") {
          d = smax(d, -ds, sh.smoothK);
        } else {
          // intersect
          if (ds > d) {
            d = ds;
            if (sh.ramp) ownerIdx = i;
          }
        }
      }

      if (globalOnion > 0) {
        d = Math.abs(d) - globalOnion * 0.5;
      }
      if (noiseAmp > 0) {
        const n = smoothNoise2D(seed + 17, px * noiseFreq, py * noiseFreq);
        d += n * noiseAmp;
      }
      return { d, ownerIdx };
    };

    const eps = 0.4;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const sample = evalField(px, py);
        if (sample.d > 0) continue;

        const owner = shapes[sample.ownerIdx]!;
        const ramp = owner.ramp ?? defaultRamp.ramp;
        const rampId = owner.ramp ? owner.rampId : defaultRamp.rampId;
        const col = ramp && ramp.colors.length > 0 ? pickRampTone(ramp.colors, tone) : defaultColor;

        // 内側距離 depth >= 0 から滑らかな高さ & 解析法線を算出
        const depth = -sample.d;
        const u = Math.max(0, Math.min(1, depth / bevelPx));

        let hv: number;
        if (profile === "flat") {
          hv = baseHeight;
        } else if (profile === "dome") {
          const dom = Math.sqrt(Math.max(0, 1 - (1 - u) * (1 - u)));
          hv = Math.round(baseHeight * (0.2 + 0.8 * dom));
        } else if (profile === "bevel") {
          hv = Math.round(baseHeight * (0.25 + 0.75 * u));
        } else {
          // ridge
          hv = Math.round(baseHeight * (0.18 + 0.82 * Math.pow(u, 0.75)));
        }

        buf.setPixel(x, y, col, rampId, hv, sample.ownerIdx + 1);

        if (writeNormal && profile !== "flat") {
          // 連続 SDF 勾配（外向きベクトル）から段差ゼロの 3D タンジェント法線を計算
          const dx = (evalField(px + eps, py).d - evalField(px - eps, py).d) / (2 * eps);
          const dy = (evalField(px, py + eps).d - evalField(px, py - eps).d) / (2 * eps);
          const gLen = Math.hypot(dx, dy);
          if (gLen > 1e-5) {
            const gx = dx / gLen;
            const gy = dy / gLen;
            let slopeFactor: number;
            if (profile === "dome") {
              // 球面断面の傾斜: 端 u=0 で急、中央 u=1 で水平
              slopeFactor = (1 - u) * 0.92;
            } else if (profile === "bevel") {
              slopeFactor = u < 0.96 ? 0.65 : 0;
            } else {
              slopeFactor = u < 0.98 ? 0.78 * Math.pow(1 - u * 0.45, 0.5) : 0;
            }
            const nz = Math.sqrt(Math.max(0.18, 1 - slopeFactor * slopeFactor * 0.82));
            buf.setNormalOverride(x, y, gx * slopeFactor, gy * slopeFactor, nz);
          } else {
            buf.setNormalOverride(x, y, 0, 0, 1);
          }
        }
      }
    }

    return buf;
  },
});
