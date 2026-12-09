// Phase 11: pixel.caustics — 水底・泉・プール用のシームレスボロノイ・コースティクス光網。
// 単体タイル生成にも、既存水面/水底画像（in）へのマスク重ね描きにも使える。HD-2D specular / emissive 対応。

import { hash01, posMod } from "../../graph/hash";
import { BAYER_4X4, PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "pixel.caustics",
  summary:
    "水底や泉に揺らぐボロノイ光網（コースティクス）をシームレス＆完全ループで生成する。in 入力へ重ねれば水面下の揺らめく光帯を半透明ゼロで描き、specularMap / emissiveMap へも自動反映する",
  inputs: {
    in: { optional: true, doc: "省略可。指定すると入力画像の不透明領域の上へコースティクス光網を重ねる" },
    mask: { optional: true, doc: "省略可。指定すると mask の不透明画素内だけにコースティクスを描く" },
  },
  params: {
    cellsX: p.int({ default: 3, min: 1, max: 10, hardMin: 1, hardMax: 24, doc: "横方向のボロノイセル数（tile 時に整数周期）" }),
    cellsY: p.int({ default: 3, min: 1, max: 10, hardMin: 1, hardMax: 24, doc: "縦方向のボロノイセル数" }),
    thickness: p.number({ default: 0.22, min: 0.06, max: 0.5, hardMin: 0.02, hardMax: 0.8, doc: "光網の太さ（ボロノイ境界幅）" }),
    intensity: p.number({ default: 0.85, min: 0.1, max: 1.5, hardMin: 0, hardMax: 2, doc: "コースティクスの明るさ・出現率" }),
    cycles: p.int({ default: 1, min: 0, max: 4, hardMin: 0, hardMax: 8, doc: "ループ内の揺らぎ周期回数（0 で静止）" }),
    dither: p.bool({ default: true, doc: "true にすると光網の縁を Bayer4 秩序ディザで滑らかに抜く（半透明ゼロ）" }),
    ramp: p.ramp({ doc: 'コースティクス色のパレットランプ（例: "@water"）。上位 2 段を使用' }),
    color: p.color({ default: "#c8f6ff", doc: "ramp 未指定時のコースティクス光色" }),
    bgColor: p.color({ default: "", optional: true, doc: "in 未指定時の背景色（省略時は透明）" }),
    seed: p.int({ default: 11, min: 0, max: 9999, doc: "シード値" }),
  },
  example: {
    in: "waterBase",
    cellsX: 3,
    cellsY: 2,
    thickness: 0.22,
    cycles: 1,
    ramp: "@water",
    seed: 11,
  },
  execute(ctx) {
    const base = ctx.input("in");
    const mask = ctx.input("mask");
    const w = base ? base.width : ctx.canvas.width;
    const h = base ? base.height : ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const cellsX = ctx.int("cellsX");
    const cellsY = ctx.int("cellsY");
    const thickness = ctx.number("thickness");
    const intensity = ctx.number("intensity");
    const cycles = ctx.int("cycles");
    const dither = ctx.bool("dither");
    const rampVal = ctx.ramp("ramp");
    const colParam = ctx.color("color") ?? ([200, 246, 255, 255] as const);
    const bgCol = ctx.color("bgColor");
    const seed = ctx.int("seed");
    const phase = ctx.evalCtx.t * Math.PI * 2 * cycles;

    if (!base && bgCol && bgCol[3] > 0) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          out.setPixel(x, y, bgCol, 0, 110, 0, false);
        }
      }
    }

    // シームレス周期セル特徴点（円運動で完全ループ）
    const ptsX = new Float32Array(cellsX * cellsY);
    const ptsY = new Float32Array(cellsX * cellsY);
    for (let cy = 0; cy < cellsY; cy++) {
      for (let cx = 0; cx < cellsX; cx++) {
        const i = cy * cellsX + cx;
        const bx = 0.2 + hash01(cx, cy, seed + 17) * 0.6;
        const by = 0.2 + hash01(cx, cy, seed + 53) * 0.6;
        const ang0 = hash01(cx, cy, seed + 97) * Math.PI * 2;
        const orbitR = 0.14 + hash01(cx, cy, seed + 131) * 0.12;
        const dir = (cx + cy) % 2 === 0 ? 1 : -1;
        ptsX[i] = cx + bx + Math.cos(ang0 + phase * dir) * orbitR;
        ptsY[i] = cy + by + Math.sin(ang0 + phase * dir) * orbitR;
      }
    }

    const rampColors = rampVal.ramp?.colors;

    for (let y = 0; y < h; y++) {
      const fy = (y / h) * cellsY;
      const gcy = Math.floor(fy);
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (mask && mask.rgba[idx * 4 + 3]! < 128) continue;
        if (base && base.rgba[idx * 4 + 3]! < 128) continue;

        const fx = (x / w) * cellsX;
        const gcx = Math.floor(fx);

        let d1 = 1e9;
        let d2 = 1e9;
        for (let oy = -1; oy <= 1; oy++) {
          const ny = gcy + oy;
          const wy = posMod(ny, cellsY);
          const wrapY = ny - wy;
          for (let ox = -1; ox <= 1; ox++) {
            const nx = gcx + ox;
            const wx = posMod(nx, cellsX);
            const wrapX = nx - wx;
            const ci = wy * cellsX + wx;
            const px = ptsX[ci]! + wrapX;
            const py = ptsY[ci]! + wrapY;
            const dist = Math.hypot(fx - px, fy - py);
            if (dist < d1) {
              d2 = d1;
              d1 = dist;
            } else if (dist < d2) {
              d2 = dist;
            }
          }
        }

        // ボロノイ境界からの距離 edge = d2 - d1 が小さいほど明るい光網
        const edge = d2 - d1;
        if (edge >= thickness) continue;
        const strength = (1 - edge / thickness) * intensity;
        if (dither) {
          const thr = BAYER_4X4[(y & 3) * 4 + (x & 3)]! + 0.03125;
          if (strength < thr * 0.85) continue;
        } else if (strength < 0.35) {
          continue;
        }

        const isCore = strength >= 0.72;
        const col =
          rampColors && rampColors.length >= 2
            ? pickRampTone(rampColors, isCore ? 1.0 : 0.74)
            : colParam;
        const prevH = out.heightMap[idx]!;
        out.setPixel(x, y, col, 0, Math.max(prevH, isCore ? 195 : 165), out.layerId[idx]!, false);
        out.specularMap[idx] = Math.max(out.specularMap[idx]!, isCore ? 235 : 165);
        out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, isCore ? 130 : 65);
      }
    }

    return out;
  },
});
