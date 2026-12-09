// Phase 11: vfx.lightning — 整数グリッド分岐稲妻・電撃アーク VFX（完全決定的・HD-2D Emissive 対応）。

import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

function signedNoise(key: number, seed: number): number {
  return hash01(key, seed) * 2 - 1;
}

function subdivideBolt(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  steps: number,
  jitter: number,
  seed: number,
): Array<[number, number]> {
  let pts: Array<[number, number]> = [
    [x0, y0],
    [x1, y1],
  ];
  let amp = jitter;
  for (let s = 0; s < steps; s++) {
    const next: Array<[number, number]> = [pts[0]!];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const mx = (a[0] + b[0]) * 0.5;
      const my = (a[1] + b[1]) * 0.5;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const disp = signedNoise(s * 997 + i * 31 + 7, seed) * amp;
      next.push([mx + nx * disp, my + ny * disp]);
      next.push(b);
    }
    pts = next;
    amp *= 0.55;
  }
  return pts;
}

function rasterizeSegment(
  mask: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  level: number,
  radius: number,
): void {
  let ix0 = Math.round(x0);
  let iy0 = Math.round(y0);
  const ix1 = Math.round(x1);
  const iy1 = Math.round(y1);
  const dx = Math.abs(ix1 - ix0);
  const dy = Math.abs(iy1 - iy0);
  const sx = ix0 < ix1 ? 1 : -1;
  const sy = iy0 < iy1 ? 1 : -1;
  let err = dx - dy;

  for (;;) {
    for (let oy = -radius; oy <= radius; oy++) {
      for (let ox = -radius; ox <= radius; ox++) {
        if (radius > 0 && ox * ox + oy * oy > radius * radius + 0.35) continue;
        const px = ix0 + ox;
        const py = iy0 + oy;
        if (px < 0 || px >= w || py < 0 || py >= h) continue;
        const idx = py * w + px;
        if (level > mask[idx]!) mask[idx] = level;
      }
    }
    if (ix0 === ix1 && iy0 === iy1) break;
    const e2 = err * 2;
    if (e2 > -dy) {
      err -= dy;
      ix0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      iy0 += sy;
    }
  }
}

export default defineNode({
  type: "vfx.lightning",
  summary:
    "中点変位フラクタルで分岐する整数ピクセル稲妻・雷撃アークを描く。フレームごとの決定的フリッカー・コア発光＆外周プラズマ・HD-2D Emissive 自動出力に対応",
  inputs: {},
  params: {
    from: p.vec2({ default: [24, 2], doc: "稲妻の始点 [x, y]（px）" }),
    to: p.vec2({ default: [24, 44], doc: "稲妻の終点 [x, y]（px）" }),
    jitter: p.number({ default: 6.5, min: 0, max: 20, hardMin: 0, hardMax: 48, doc: "ジグザグの振れ幅（px）" }),
    subdivisions: p.int({ default: 3, min: 1, max: 5, hardMin: 1, hardMax: 6, doc: "分割段数（3=8 セグメントの鋭い折れ線）" }),
    branches: p.int({ default: 3, min: 0, max: 8, hardMin: 0, hardMax: 16, doc: "幹から分岐する副稲妻の本数" }),
    thickness: p.int({ default: 1, min: 1, max: 3, hardMin: 1, hardMax: 5, doc: "主幹の太さ（1=鋭い 1px コア＋プラズマ縁、2=太い大雷撃）" }),
    flickerStep: p.int({ default: 1, min: 1, max: 8, hardMin: 1, hardMax: 32, doc: "何フレームごとに稲妻形状を切り替えるか" }),
    ramp: p.ramp({ doc: '電撃カラーランプ（暗い外周プラズマ -> 明るい白コア。例: "@electric"）' }),
    color: p.color({ default: "#80f0ff", doc: "ramp 未指定時の稲妻色" }),
    outlineColor: p.color({ default: "", optional: true, doc: "省略可。稲妻外周 1px の縁取り色" }),
    seed: p.int({ default: 7, min: 0, max: 9999, doc: "シード値" }),
  },
  example: {
    from: [24, 3],
    to: [24, 42],
    jitter: 6,
    branches: 3,
    thickness: 1,
    ramp: "@electric",
    seed: 7,
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const [x0, y0] = ctx.vec2("from");
    const [x1, y1] = ctx.vec2("to");
    const jitter = ctx.number("jitter");
    const subdivisions = ctx.int("subdivisions");
    const branches = ctx.int("branches");
    const thickness = ctx.int("thickness");
    const flickerStep = ctx.int("flickerStep");
    const rampVal = ctx.ramp("ramp");
    const colParam = ctx.color("color") ?? ([128, 240, 255, 255] as const);
    const outlineColor = ctx.color("outlineColor");
    const seed = ctx.int("seed");

    const bucket = Math.floor(ctx.evalCtx.frame / flickerStep);
    const frameSeed = seed * 131 + bucket * 9973 + 17;

    // level: 0=空, 1=外周プラズマ/細い分岐先端, 2=分岐本体/幹縁, 3=主幹白熱コア
    const mask = new Uint8Array(w * h);

    const mainPts = subdivideBolt(x0, y0, x1, y1, subdivisions, jitter, frameSeed);
    const outerR = thickness >= 2 ? thickness : 1;
    const coreR = Math.max(0, thickness - 1);

    // 主幹の外周プラズマ＆白熱コア
    for (let i = 0; i < mainPts.length - 1; i++) {
      const a = mainPts[i]!;
      const b = mainPts[i + 1]!;
      rasterizeSegment(mask, w, h, a[0], a[1], b[0], b[1], 1, outerR);
      rasterizeSegment(mask, w, h, a[0], a[1], b[0], b[1], 3, coreR);
    }

    // 分岐稲妻
    const mainDx = x1 - x0;
    const mainDy = y1 - y0;
    const mainLen = Math.hypot(mainDx, mainDy) || 1;
    for (let bi = 0; bi < branches; bi++) {
      if (mainPts.length < 3) break;
      const pickIdx = 1 + (Math.floor(hash01(frameSeed, bi, 73) * (mainPts.length - 2)) % (mainPts.length - 2));
      const start = mainPts[pickIdx]!;
      const baseAngle = Math.atan2(mainDy, mainDx);
      const side = bi % 2 === 0 ? 1 : -1;
      const spreadAngle = baseAngle + side * (0.45 + hash01(frameSeed, bi, 191) * 0.55);
      const bLen = mainLen * (0.24 + hash01(frameSeed, bi, 313) * 0.24);
      const bx1 = start[0] + Math.cos(spreadAngle) * bLen;
      const by1 = start[1] + Math.sin(spreadAngle) * bLen;
      const bPts = subdivideBolt(start[0], start[1], bx1, by1, Math.max(1, subdivisions - 1), jitter * 0.55, frameSeed + bi * 521);
      for (let i = 0; i < bPts.length - 1; i++) {
        const a = bPts[i]!;
        const b = bPts[i + 1]!;
        const lv = i < bPts.length - 2 ? 2 : 1;
        rasterizeSegment(mask, w, h, a[0], a[1], b[0], b[1], lv, 0);
      }
    }

    // 任意の 4 近傍 1px 縁取り
    if (outlineColor && outlineColor[3] > 0) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (mask[idx]! > 0) continue;
          const touches =
            (x > 0 && mask[idx - 1]! > 0) ||
            (x + 1 < w && mask[idx + 1]! > 0) ||
            (y > 0 && mask[idx - w]! > 0) ||
            (y + 1 < h && mask[idx + w]! > 0);
          if (touches) {
            out.setPixel(x, y, outlineColor, 0, 120, 1, false);
          }
        }
      }
    }

    const rampColors = rampVal.ramp?.colors;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const lv = mask[idx]!;
        if (lv === 0) continue;
        let col: Rgba;
        if (rampColors && rampColors.length >= 2) {
          const tone = lv === 3 ? 1.0 : lv === 2 ? 0.65 : 0.28;
          col = pickRampTone(rampColors, tone);
        } else {
          col = lv === 3 ? [255, 255, 255, 255] : lv === 2 ? colParam : [Math.round(colParam[0] * 0.65), Math.round(colParam[1] * 0.72), Math.round(colParam[2] * 0.9), 255];
        }
        const hv = lv === 3 ? 245 : lv === 2 ? 200 : 165;
        out.setPixel(x, y, col, 0, hv, 2, false);
        out.emissiveMap[idx] = lv === 3 ? 255 : lv === 2 ? 200 : 140;
        out.specularMap[idx] = lv === 3 ? 240 : 120;
      }
    }

    return out;
  },
});
