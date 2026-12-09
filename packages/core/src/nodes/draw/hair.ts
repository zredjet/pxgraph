// Phase 25: draw.hair — 流れる束感と連続タンジェント 3D 法線を持つレイヤー髪造形ジェネレータ。
// 6 スタイル（bangs / ponytail / twinTails / flowing / spiky / braid）× テーパー毛束 × 風揺れ完全ループ × normalOverride。

import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const HAIR_STYLES = ["bangs", "ponytail", "twinTails", "flowing", "spiky", "braid"] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

const DEFAULT_HAIR_RAMP: readonly Rgba[] = [
  [84, 52, 42, 255],
  [162, 108, 54, 255],
  [226, 174, 88, 255],
  [255, 232, 166, 255],
];

const TAU = Math.PI * 2;

function encodeNormalByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
}

export default defineNode({
  type: "draw.hair",
  summary:
    "分け目付き前髪（bangs）・ポニーテール（ponytail）・ツインテール（twinTails）・ロング流し髪（flowing）・英雄ツンツン髪（spiky）・編み込み三つ編み（braid）を、テーパー毛束・接線 3D 法線（normalOverride）・完全ループ風揺れ付きで造形する。",
  inputs: {
    in: { optional: true, doc: "任意の下地（顔や頭部の上／背後へ合成する）" },
  },
  params: {
    style: p.enum({
      default: "bangs",
      options: HAIR_STYLES,
      doc: "髪型スタイル（bangs / ponytail / twinTails / flowing / spiky / braid）。",
    }),
    cx: p.number({ default: 28, min: 0, max: 512, hardMin: -128, hardMax: 1024, doc: "頭頂／結び目の中心 X（px）。" }),
    cy: p.number({ default: 14, min: 0, max: 512, hardMin: -128, hardMax: 1024, doc: "頭頂／結び目の基準 Y（px）。" }),
    width: p.number({ default: 20, min: 4, max: 128, hardMin: 2, hardMax: 512, doc: "全体の横広がり幅（px）。" }),
    length: p.number({ default: 18, min: 4, max: 128, hardMin: 2, hardMax: 512, doc: "毛束のドロップ長さ／伸び（px）。" }),
    strands: p.int({ default: 5, min: 2, max: 12, hardMin: 2, hardMax: 24, doc: "造形する毛束・房の本数。" }),
    parting: p.number({ default: 0.12, min: -0.6, max: 0.6, hardMin: -0.9, hardMax: 0.9, doc: "前髪分け目の偏り（0=中央、正=右寄り、負=左寄り）。" }),
    curl: p.number({ default: 0.28, min: -1.0, max: 1.0, hardMin: -2.0, hardMax: 2.0, doc: "毛束のうねり・反り具合（正で外巻き、負で内巻き）。" }),
    swayAmp: p.number({ default: 1.2, min: 0, max: 8, hardMin: 0, hardMax: 24, doc: "風による毛先のシームレス揺れ振幅（px）。" }),
    swayCycles: p.int({ default: 1, min: 0, max: 4, hardMin: 0, hardMax: 12, doc: "1 ループ（t=0..1）あたりの揺れ周期数。" }),
    ramp: p.ramp({ default: "", doc: "髪のパレットランプ（pixel.shade・pixel.stylize 異方性光沢と連動）。" }),
    height: p.int({ default: 230, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "高さマップ基準値。" }),
    writeNormal: p.bool({ default: true, doc: "毛束の接線円筒 3D 法線を normalOverride へ書き出す。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "毛束長・房配置の決定論シード。" }),
  },
  example: {
    style: "bangs",
    cx: 28,
    cy: 14,
    width: 20,
    length: 16,
    strands: 5,
    swayAmp: 1.2,
    ramp: "@hair",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const style = ctx.enumVal("style") as HairStyle;
    const cx = ctx.number("cx");
    const cy = ctx.number("cy");
    const spanW = Math.max(2, ctx.number("width"));
    const len = Math.max(2, ctx.number("length"));
    const strands = Math.max(2, ctx.int("strands"));
    const parting = ctx.number("parting");
    const curl = ctx.number("curl");
    const swayAmp = Math.max(0, ctx.number("swayAmp"));
    const swayCycles = Math.max(0, ctx.int("swayCycles"));
    const rampRes = ctx.ramp("ramp");
    const baseH = Math.max(1, Math.min(255, ctx.int("height")));
    const writeNormal = ctx.bool("writeNormal");
    const seed = ctx.int("seed");

    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : DEFAULT_HAIR_RAMP;
    const rId = rampRes.rampId;
    const t = ctx.evalCtx.t;
    const swayPhase = swayCycles > 0 ? t * TAU * swayCycles : 0;

    // 同一ノード内の毛束重なりを高さ Z で自然解決するローカル深度バッファ
    const localZ = new Float32Array(w * h);
    const dstNorm = writeNormal ? out.ensureNormalOverride() : null;

    const plotHairPixel = (
      px: number,
      py: number,
      zVal: number,
      nx: number,
      ny: number,
      nz: number,
      tone01: number,
    ): void => {
      if (px < 0 || px >= w || py < 0 || py >= h) return;
      const idx = py * w + px;
      if (zVal < localZ[idx]!) return;
      localZ[idx] = zVal;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const unx = nx / nLen;
      const uny = ny / nLen;
      const unz = Math.max(0.1, nz / nLen);

      const cIdx = Math.max(0, Math.min(ramp.length - 1, Math.round(Math.max(0, Math.min(1, tone01)) * (ramp.length - 1))));
      const col = ramp[cIdx]!;
      const hByte = Math.max(1, Math.min(255, Math.round(zVal)));
      out.setPixel(px, py, [col[0], col[1], col[2], 255], rId, hByte, 5);
      if (dstNorm) {
        const dp = idx * 4;
        dstNorm[dp] = encodeNormalByte(unx);
        dstNorm[dp + 1] = encodeNormalByte(uny);
        dstNorm[dp + 2] = encodeNormalByte(unz);
        dstNorm[dp + 3] = 255;
      }
    };

    // 2 次ベジェ曲線に沿うテーパー毛束を立体円筒法線付きでスカルプトする（根元→中腹ふくらみ→鋭い毛先）
    const drawLock = (
      x0: number,
      y0: number,
      ctrlX: number,
      ctrlY: number,
      x1: number,
      y1: number,
      rStart: number,
      rMid: number,
      rEnd: number,
      zOffset: number,
      swayScale: number,
      phaseOff: number,
    ): void => {
      const sway = swayAmp * swayScale * Math.sin(swayPhase - phaseOff);
      const ex1 = x1 + sway;
      const ecx = ctrlX + sway * 0.42;
      const ey1 = y1 - Math.min(1.5, (sway * sway) / Math.max(8, len * 2));

      const rMax = Math.max(rStart, rMid, rEnd) + 2;
      const minX = Math.max(0, Math.floor(Math.min(x0, ecx, ex1) - rMax));
      const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, ecx, ex1) + rMax));
      const minY = Math.max(0, Math.floor(Math.min(y0, ctrlY, ey1) - rMax));
      const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, ctrlY, ey1) + rMax));

      const steps = Math.max(16, Math.ceil(Math.hypot(ex1 - x0, ey1 - y0) * 1.7));
      const ptsX = new Float32Array(steps + 1);
      const ptsY = new Float32Array(steps + 1);
      const tanX = new Float32Array(steps + 1);
      const tanY = new Float32Array(steps + 1);
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const inv = 1 - u;
        ptsX[i] = inv * inv * x0 + 2 * inv * u * ecx + u * u * ex1;
        ptsY[i] = inv * inv * y0 + 2 * inv * u * ctrlY + u * u * ey1;
        const dux = 2 * inv * (ecx - x0) + 2 * u * (ex1 - ecx);
        const duy = 2 * inv * (ctrlY - y0) + 2 * u * (ey1 - ctrlY);
        const dl = Math.hypot(dux, duy) || 1;
        tanX[i] = dux / dl;
        tanY[i] = duy / dl;
      }

      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          let bestDistSq = Infinity;
          let bestI = 0;
          for (let i = 0; i <= steps; i++) {
            const dx = px + 0.5 - ptsX[i]!;
            const dy = py + 0.5 - ptsY[i]!;
            const d2 = dx * dx + dy * dy;
            if (d2 < bestDistSq) {
              bestDistSq = d2;
              bestI = i;
            }
          }
          const u = bestI / steps;
          const rAt =
            u < 0.42
              ? rStart + (rMid - rStart) * (u / 0.42)
              : rMid + (rEnd - rMid) * Math.pow((u - 0.42) / 0.58, 1.15);
          const dist = Math.sqrt(bestDistSq);
          if (dist > rAt) continue;

          const dx = px + 0.5 - ptsX[bestI]!;
          const dy = py + 0.5 - ptsY[bestI]!;
          const perpX = -tanY[bestI]!;
          const perpY = tanX[bestI]!;
          const signedPerp = (dx * perpX + dy * perpY) / Math.max(0.6, rAt);
          const sClamp = Math.max(-1, Math.min(1, signedPerp));
          const roundProfile = Math.sqrt(Math.max(0.05, 1 - sClamp * sClamp));

          const nx = perpX * sClamp * 0.72;
          const ny = perpY * sClamp * 0.72 - (1 - u) * 0.34;
          const nz = roundProfile * 0.88 + 0.14;

          const zVal = baseH + zOffset + roundProfile * 15 - u * 4;
          const ndl = Math.max(0, nx * -0.55 + ny * -0.7 + nz * 0.45);
          const tone = 0.24 + ndl * 0.66 + (1 - u) * 0.08;
          plotHairPixel(px, py, zVal, nx, ny, nz, tone);
        }
      }
    };

    // 頭頂ドーム（bangs / flowing / spiky 共通の自然な頭部キャップ）
    const drawCrownCap = (capRx: number, capRy: number, yShift = 0, zOff = -4): void => {
      const minX = Math.max(0, Math.floor(cx - capRx - 1));
      const maxX = Math.min(w - 1, Math.ceil(cx + capRx + 1));
      const minY = Math.max(0, Math.floor(cy + yShift - capRy - 1));
      const maxY = Math.min(h - 1, Math.ceil(cy + yShift + capRy * 0.72));
      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const nx = (px + 0.5 - cx) / Math.max(1, capRx);
          const ny = (py + 0.5 - (cy + yShift)) / Math.max(1, capRy);
          const d2 = nx * nx + ny * ny;
          if (d2 > 1.0) continue;
          const nz = Math.sqrt(Math.max(0.08, 1 - d2));
          const zVal = baseH + zOff + nz * 14;
          const ndl = Math.max(0, nx * -0.55 + ny * -0.7 + nz * 0.45);
          plotHairPixel(px, py, zVal, nx * 0.75, ny * 0.75, nz, 0.26 + ndl * 0.68);
        }
      }
    };

    if (style === "bangs") {
      const halfW = spanW * 0.5;
      drawCrownCap(halfW * 0.96, Math.max(4.5, len * 0.46), 0, -2);
      const partX = cx + parting * halfW * 0.55;
      // 前髪毛束（広く重なり合いながら毛先だけ上品に分かれる塊造形）
      for (let i = 0; i < strands; i++) {
        const frac = strands <= 1 ? 0.5 : i / (strands - 1);
        const sideDir = frac * 2 - 1;
        const sx = partX + sideDir * halfW * 0.74;
        const sy = cy - len * 0.1 + Math.abs(sideDir) * len * 0.08;
        const jitter = (hash01(i, seed, 3) - 0.5) * 0.16;
        const lockLen = len * (0.56 + 0.28 * Math.abs(sideDir) + jitter);
        const ex = sx + sideDir * (halfW * 0.14 + curl * 2.4);
        const ey = sy + lockLen;
        const ctrlX = (sx + ex) * 0.5 + sideDir * (1.4 + curl * 1.8);
        const ctrlY = sy + lockLen * 0.45;
        const rBase = Math.max(2.3, (spanW / strands) * 0.88);
        drawLock(sx, sy, ctrlX, ctrlY, ex, ey, rBase, rBase * 0.78, 0.75, (1 - Math.abs(sideDir)) * 4, 0.35 + 0.5 * Math.abs(sideDir), i * 0.4);
      }
      // 顔輪郭を優雅に包む左右サイド房
      for (const sgn of [-1, 1] as const) {
        const sx = cx + sgn * halfW * 0.88;
        const sy = cy + len * 0.04;
        const rSide = Math.max(2.4, spanW * 0.17);
        drawLock(
          sx,
          sy,
          sx + sgn * (1.2 + curl * 1.8),
          sy + len * 0.52,
          sx + sgn * (-0.3 + curl * 2.2),
          sy + len * 1.05,
          rSide,
          rSide * 0.82,
          0.8,
          3,
          1.0,
          sgn > 0 ? 0.6 : 0.2,
        );
      }
    } else if (style === "ponytail") {
      // 結び目はきゅっと細く、中腹で豊かに膨らみ、優美な S 字カールで複数毛先へ収束
      const dir = curl >= 0 ? 1 : -1;
      const tailR = Math.max(3.2, spanW * 0.34);
      // 主軸の大毛束（結び目細→中腹豊か→尖った毛先）
      drawLock(
        cx,
        cy,
        cx + dir * (spanW * 0.55 + Math.abs(curl) * 4.5),
        cy + len * 0.24,
        cx + dir * (spanW * 0.26 + Math.abs(curl) * 3.5),
        cy + len,
        tailR * 0.52,
        tailR * 1.08,
        0.95,
        6,
        1.0,
        0,
      );
      // 躍動する脇毛束（外跳ね＆内カール）
      const sideLocks = Math.max(2, Math.min(4, strands - 1));
      for (let i = 0; i < sideLocks; i++) {
        const f = i / Math.max(1, sideLocks - 1) - 0.5;
        const lockLen = len * (0.76 + 0.26 * hash01(i, seed, 11));
        const ctrlX = cx + dir * (spanW * 0.62 + Math.abs(curl) * 5.0) + f * spanW * 0.45;
        const ctrlY = cy + lockLen * 0.34;
        const x1 = cx + dir * (spanW * 0.36 + Math.abs(curl) * 5.2) + f * spanW * 0.62;
        const y1 = cy + lockLen;
        drawLock(
          cx + f * 1.4,
          cy + 0.8,
          ctrlX,
          ctrlY,
          x1,
          y1,
          tailR * 0.44,
          tailR * 0.72,
          0.75,
          2 + i,
          1.15 + Math.abs(f) * 0.3,
          0.35 + i * 0.3,
        );
      }
    } else if (style === "twinTails") {
      // 結び目から優雅に膨らみ、毛先でくるんと跳ねる左右ツインテール
      const halfW = spanW * 0.5;
      const tailR = Math.max(2.6, halfW * 0.32);
      for (const sgn of [-1, 1] as const) {
        const rx = cx + sgn * halfW * 0.56;
        const ry = cy;
        drawLock(
          rx,
          ry,
          rx + sgn * (halfW * 0.56 + Math.abs(curl) * 3.5),
          ry + len * 0.34,
          rx + sgn * (halfW * 0.28 + curl * 3.2),
          ry + len,
          tailR * 0.48,
          tailR * 1.05,
          0.85,
          6,
          1.0,
          sgn > 0 ? 0.45 : 0,
        );
        // 添え毛束 2 本で自然な房割れを演出
        drawLock(
          rx + sgn * 0.8,
          ry + 1.0,
          rx + sgn * (halfW * 0.72 + Math.abs(curl) * 4.0),
          ry + len * 0.44,
          rx + sgn * (halfW * 0.62 + curl * 4.2),
          ry + len * 0.82,
          tailR * 0.38,
          tailR * 0.68,
          0.75,
          3,
          1.25,
          sgn > 0 ? 0.7 : 0.25,
        );
      }
    } else if (style === "flowing") {
      // 一体感のある豊かなロングヘア面（上部〜中腹は密に重なり、裾 30% のみ緩やかに尖る）
      const halfW = spanW * 0.5;
      drawCrownCap(halfW * 0.94, Math.max(5, len * 0.32), 0, -5);
      // 背面ベースボリューム（隙間割れを完全に防ぐ一体シルエット層）
      drawLock(cx, cy + 2, cx + curl * 3.0, cy + len * 0.48, cx + curl * 4.2, cy + len * 0.86, halfW * 0.88, halfW * 0.96, halfW * 0.65, -2, 0.55, 0.2);
      for (let i = 0; i < strands; i++) {
        const frac = strands <= 1 ? 0.5 : i / (strands - 1);
        const side = frac * 2 - 1;
        const sx = cx + side * halfW * 0.78;
        const sy = cy + 1 + Math.abs(side) * 1.5;
        const lockLen = len * (0.9 + 0.18 * (1 - Math.abs(side) * 0.5) + (hash01(i, seed, 17) - 0.5) * 0.12);
        const waveBias = curl * 4.5 + side * halfW * 0.22;
        const ctrlX = sx + waveBias * 0.68;
        const ctrlY = sy + lockLen * 0.5;
        const ex = sx + waveBias;
        const ey = sy + lockLen;
        const rBase = Math.max(2.6, (spanW / strands) * 1.15);
        drawLock(
          sx,
          sy,
          ctrlX,
          ctrlY,
          ex,
          ey,
          rBase,
          rBase * 0.88,
          1.05,
          (1 - Math.abs(side)) * 4,
          0.85 + Math.abs(side) * 0.3,
          frac * 0.75,
        );
      }
    } else if (style === "spiky") {
      // RPG 主人公らしい躍動感ある太めの弧状スパイク束（頭頂ドームから力強く一方向へ流す）
      const halfW = spanW * 0.5;
      drawCrownCap(halfW * 0.86, Math.max(4.5, len * 0.44), 1, -2);
      for (let i = 0; i < strands; i++) {
        const frac = strands <= 1 ? 0.5 : i / (strands - 1);
        const ang = -Math.PI * 0.88 + frac * Math.PI * 0.76 + curl * 0.35;
        const spikeLen = len * (0.58 + 0.34 * Math.sin(frac * Math.PI) + (hash01(i, seed, 23) - 0.5) * 0.16);
        const sx = cx + Math.cos(ang) * halfW * 0.42;
        const sy = cy + 1 + Math.sin(ang) * len * 0.16;
        const ex = sx + Math.cos(ang) * spikeLen;
        const ey = sy + Math.sin(ang) * spikeLen;
        const sweepX = curl >= 0 ? 1 : -1;
        const ctrlX = (sx + ex) * 0.5 + sweepX * 2.8;
        const ctrlY = (sy + ey) * 0.5 - 1.8;
        const rBase = Math.max(2.6, (spanW / strands) * 1.05);
        drawLock(
          sx,
          sy,
          ctrlX,
          ctrlY,
          ex,
          ey,
          rBase,
          rBase * 0.65,
          0.7,
          Math.sin(frac * Math.PI) * 5,
          0.4,
          i * 0.4,
        );
      }
    } else {
      // braid: 交互に編み込んだ三つ編みセグメント＋毛先ふさタッセル
      const segs = Math.max(4, Math.min(12, strands + 2));
      const braidR = Math.max(2.2, spanW * 0.24);
      const stepY = (len * 0.82) / segs;
      for (let s = 0; s < segs; s++) {
        const u0 = s / segs;
        const u1 = (s + 1) / segs;
        const sgn = s % 2 === 0 ? -1 : 1;
        const sway0 = swayAmp * Math.pow(u0, 1.4) * Math.sin(swayPhase - u0 * 1.2) + curl * u0 * 4;
        const sway1 = swayAmp * Math.pow(u1, 1.4) * Math.sin(swayPhase - u1 * 1.2) + curl * u1 * 4;
        const rCur = braidR * (1 - u0 * 0.3);
        const ax = cx + sway0 + sgn * rCur * 0.72;
        const ay = cy + s * stepY;
        const bx = cx + sway1 - sgn * rCur * 0.42;
        const by = cy + (s + 1.15) * stepY;
        drawLock(ax, ay, (ax + bx) * 0.5 + sgn * rCur * 0.5, (ay + by) * 0.5, bx, by, rCur * 0.86, rCur * 0.84, rCur * 0.7, (s % 2) * 3, 0, 0);
      }
      const endSway = swayAmp * Math.sin(swayPhase - 1.2) + curl * 4;
      drawLock(
        cx + endSway,
        cy + len * 0.78,
        cx + endSway + curl * 1.4,
        cy + len * 0.92,
        cx + endSway + curl * 2.0,
        cy + len * 1.08,
        braidR * 0.62,
        braidR * 0.88,
        0.75,
        4,
        0.35,
        1.4,
      );
    }

    return out;
  },
});
