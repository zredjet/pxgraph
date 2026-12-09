import { collectPaletteOpaqueColors, colorLuma, nearestColor } from "../../graph/color";
import { DITHER_MODES, ditherThreshold, FLAG_SHADOW, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const BLOOM_SOURCES = ["emissive", "luma", "both"] as const;
export type BloomSource = (typeof BLOOM_SOURCES)[number];

const DEG = Math.PI / 180;

function clampByte(n: number): number {
  return n <= 0 ? 0 : n >= 255 ? 255 : Math.round(n);
}

export default defineNode({
  type: "pixel.bloom",
  summary:
    "単体グラフ内で emissiveMap（または高輝度閾値）から光学ブルームハロー＆4 芒スターグレア（十字光芒）を放射する。blueNoise 等 10 種ディザ＋snapToPalette により半透明ゼロ・パレット規律厳守のまま鮮烈な発光演出を実現する。",
  inputs: {
    in: { doc: "光学ブルームを適用する入力画像" },
  },
  params: {
    source: p.enum({
      default: "emissive",
      options: BLOOM_SOURCES,
      doc: "発光ソース（emissive=emissiveMap 画素のみ / luma=明度閾値以上の画素 / both=両方）。",
    }),
    threshold: p.number({
      default: 0.78,
      min: 0.2,
      max: 0.98,
      hardMin: 0.05,
      hardMax: 1.0,
      doc: "source が luma / both のとき発光とみなす輝度閾値（0..1）。",
    }),
    radius: p.int({
      default: 5,
      min: 1,
      max: 16,
      hardMin: 1,
      hardMax: 32,
      doc: "ブルームハローの広がり半径（px）。",
    }),
    intensity: p.number({
      default: 0.85,
      min: 0.05,
      max: 2.0,
      hardMin: 0,
      hardMax: 4.0,
      doc: "ブルーム発光強度（不透明面への回り込み光と外周ハロー密度）。",
    }),
    starLength: p.int({
      default: 0,
      min: 0,
      max: 20,
      hardMin: 0,
      hardMax: 48,
      doc: "4 芒スターグレア（十字光芒）の最大長さ（px。0 でオフ、5〜12 で宝石・刃先・ランタンの鋭い光芒）。",
    }),
    starAngle: p.number({
      default: 0,
      min: -180,
      max: 180,
      doc: "4 芒スターグレアの回転角（度。0=十字、45=X 字）。",
    }),
    tint: p.color({
      default: "",
      optional: true,
      doc: "ブルーム色味の上書き（省略時は各発光画素の元色をそのまま放射）。",
    }),
    insideOnly: p.bool({
      default: false,
      doc: "true にすると既存不透明画素の内部だけへ光を回り込ませ、透明領域へシルエットを広げない。",
    }),
    dither: p.enum({
      default: "blueNoise",
      options: DITHER_MODES,
      doc: "外周ハロー境界およびスナップ時のドット絵ディザ方式（半透明ゼロで美しい光減衰）。",
    }),
    snapToPalette: p.bool({
      default: true,
      doc: "true にするとブルーム後の色を既存グラフパレット内の最近傍色へスナップし色数膨張を防ぐ。",
    }),
    cleanOrphans: p.bool({
      default: true,
      doc: "true にすると透明領域へ追加した外周ディザ端の孤立 1px ドットを自動掃除する。",
    }),
  },
  example: {
    in: "blade",
    source: "emissive",
    radius: 5,
    intensity: 0.9,
    starLength: 7,
    dither: "blueNoise",
    snapToPalette: true,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const source = ctx.enumVal("source") as BloomSource;
    const threshold = ctx.number("threshold");
    const radius = Math.max(1, ctx.int("radius"));
    const intensity = Math.max(0, ctx.number("intensity"));
    const starLength = Math.max(0, ctx.int("starLength"));
    const starRad = ctx.number("starAngle") * DEG;
    const tintCol = ctx.color("tint");
    const insideOnly = ctx.bool("insideOnly");
    const ditherMode = ctx.enumVal("dither") as DitherMode;
    const snapToPalette = ctx.bool("snapToPalette");
    const cleanOrphans = ctx.bool("cleanOrphans");

    const out = src.clone();
    if (intensity <= 0.001) return out;

    const total = w * h;
    const emitStrength = new Float32Array(total);
    const emitR = new Float32Array(total);
    const emitG = new Float32Array(total);
    const emitB = new Float32Array(total);
    let maxEmit = 0;

    for (let i = 0; i < total; i++) {
      const p4 = i * 4;
      if (src.rgba[p4 + 3]! === 0 || (src.flags[i]! & FLAG_SHADOW) !== 0) continue;
      const r = src.rgba[p4]!;
      const g = src.rgba[p4 + 1]!;
      const b = src.rgba[p4 + 2]!;
      let s = 0;
      if (source === "emissive" || source === "both") {
        const em = src.emissiveMap[i]! / 255;
        if (em >= 0.12) s = Math.max(s, em);
      }
      if (source === "luma" || source === "both") {
        const lum = colorLuma([r, g, b, 255]);
        if (lum >= threshold) {
          const lu = Math.min(1, (lum - threshold) / Math.max(0.05, 1 - threshold));
          s = Math.max(s, 0.45 + 0.55 * lu);
        }
      }
      if (s <= 0) continue;
      emitStrength[i] = s;
      emitR[i] = tintCol && tintCol[3] > 0 ? tintCol[0] : r;
      emitG[i] = tintCol && tintCol[3] > 0 ? tintCol[1] : g;
      emitB[i] = tintCol && tintCol[3] > 0 ? tintCol[2] : b;
      if (s > maxEmit) maxEmit = s;
    }

    if (maxEmit <= 0) return out;

    const accE = new Float32Array(total);
    const accR = new Float32Array(total);
    const accG = new Float32Array(total);
    const accB = new Float32Array(total);

    // 1. 円形ガウシアン風ブルームエネルギーを集計
    const sigma = Math.max(1.0, radius * 0.48);
    const invTwoSig2 = 1 / (2 * sigma * sigma);
    const r2Max = (radius + 0.5) * (radius + 0.5);

    for (let sy = 0; sy < h; sy++) {
      for (let sx = 0; sx < w; sx++) {
        const sIdx = sy * w + sx;
        const sVal = emitStrength[sIdx]!;
        if (sVal <= 0) continue;
        const sr = emitR[sIdx]!;
        const sg = emitG[sIdx]!;
        const sb = emitB[sIdx]!;

        const y0 = Math.max(0, sy - radius);
        const y1 = Math.min(h - 1, sy + radius);
        const x0 = Math.max(0, sx - radius);
        const x1 = Math.min(w - 1, sx + radius);

        for (let dy = y0; dy <= y1; dy++) {
          const oy = dy - sy;
          for (let dx = x0; dx <= x1; dx++) {
            const ox = dx - sx;
            const d2 = ox * ox + oy * oy;
            if (d2 === 0 || d2 > r2Max) continue;
            const fall = Math.exp(-d2 * invTwoSig2) * (1 - Math.sqrt(d2) / (radius + 1));
            const wgt = sVal * fall * 0.22;
            const dIdx = dy * w + dx;
            accE[dIdx] = accE[dIdx]! + wgt;
            accR[dIdx] = accR[dIdx]! + sr * wgt;
            accG[dIdx] = accG[dIdx]! + sg * wgt;
            accB[dIdx] = accB[dIdx]! + sb * wgt;
          }
        }
      }
    }

    // 2. 4 芒スターグレア（最も明るい局所ピークから 4 方向へ鋭利な光芒を放射）
    const starMask = new Float32Array(total);
    if (starLength > 0) {
      const peaks: Array<{ x: number; y: number; s: number; r: number; g: number; b: number }> = [];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          const s = emitStrength[idx]!;
          if (s < maxEmit * 0.8) continue;
          // 近傍 5×5 で局所最大（同値タイブレークあり）のみ選出
          let isPeak = true;
          for (let oy = -2; oy <= 2 && isPeak; oy++) {
            const ny = y + oy;
            if (ny < 0 || ny >= h) continue;
            for (let ox = -2; ox <= 2; ox++) {
              if (ox === 0 && oy === 0) continue;
              const nx = x + ox;
              if (nx < 0 || nx >= w) continue;
              const ns = emitStrength[ny * w + nx]!;
              if (ns > s + 1e-4 || (Math.abs(ns - s) <= 1e-4 && (ny < y || (ny === y && nx < x)))) {
                isPeak = false;
                break;
              }
            }
          }
          if (isPeak) {
            peaks.push({ x, y, s, r: emitR[idx]!, g: emitG[idx]!, b: emitB[idx]! });
          }
        }
      }
      // 近すぎるピークを間引いて綺麗な星芒に保つ（最大 6 点）
      const chosen: typeof peaks = [];
      for (const pk of peaks) {
        if (chosen.some((c) => Math.hypot(c.x - pk.x, c.y - pk.y) < 5)) continue;
        chosen.push(pk);
        if (chosen.length >= 6) break;
      }

      const dirs = [starRad, starRad + Math.PI * 0.5, starRad + Math.PI, starRad + Math.PI * 1.5];
      for (const pk of chosen) {
        for (const a of dirs) {
          const ddx = Math.cos(a);
          const ddy = Math.sin(a);
          for (let step = 1; step <= starLength; step++) {
            const tx = Math.round(pk.x + ddx * step);
            const ty = Math.round(pk.y + ddy * step);
            if (tx < 0 || tx >= w || ty < 0 || ty >= h) break;
            const fall = Math.pow(1 - step / (starLength + 1), 1.35) * pk.s;
            const dIdx = ty * w + tx;
            const wgt = fall * 1.15;
            if (wgt > starMask[dIdx]!) starMask[dIdx] = wgt;
            accE[dIdx] = accE[dIdx]! + wgt;
            accR[dIdx] = accR[dIdx]! + pk.r * wgt;
            accG[dIdx] = accG[dIdx]! + pk.g * wgt;
            accB[dIdx] = accB[dIdx]! + pk.b * wgt;
          }
        }
      }
    }

    const snapPool = snapToPalette ? collectPaletteOpaqueColors(ctx.palette) : [];
    const addedHalo = new Uint8Array(total);

    // 3. ブルームを不透明面（加算回り込み）と透明域（ディザ不透明ハロー）へ反映
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const eRaw = accE[idx]!;
        if (eRaw <= 0.01) continue;

        const avgR = accR[idx]! / eRaw;
        const avgG = accG[idx]! / eRaw;
        const avgB = accB[idx]! / eRaw;
        const p4 = idx * 4;
        const sa = src.rgba[p4 + 3]!;
        const normE = Math.min(1, 1 - Math.exp(-eRaw * intensity * 1.15));

        if (sa > 0) {
          // 既に発光している中心コアは白潰しせず維持し、周囲の不透明面へ色光を回り込ませる
          if ((src.flags[idx]! & FLAG_SHADOW) !== 0) continue;
          const wrap = normE * (emitStrength[idx]! > 0.45 ? 0.16 : 0.54);
          if (wrap <= 0.04) continue;
          const dShift = ditherMode !== "none" ? ditherThreshold(ditherMode, x, y) * 14 : 0;
          let nr = clampByte(src.rgba[p4]! + avgR * wrap + dShift);
          let ng = clampByte(src.rgba[p4 + 1]! + avgG * wrap + dShift);
          let nb = clampByte(src.rgba[p4 + 2]! + avgB * wrap + dShift);
          if (snapToPalette && snapPool.length > 0) {
            const sn = nearestColor([nr, ng, nb, 255], snapPool);
            nr = sn[0];
            ng = sn[1];
            nb = sn[2];
          }
          out.rgba[p4] = nr;
          out.rgba[p4 + 1] = ng;
          out.rgba[p4 + 2] = nb;
          out.rampId[idx] = 0;
          out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, Math.round(normE * 180));
        } else if (!insideOnly) {
          // 透明領域: スターグレア芯は連続、外周ハローはディザゲートで半透明ゼロの美しい減衰
          const isStarBeam = starMask[idx]! > 0.24;
          const thresh = ditherMode === "none" ? 0.36 : ditherThreshold(ditherMode, x, y) + 0.5;
          if (!isStarBeam && (normE < 0.16 || normE * 1.08 <= thresh)) continue;

          const toneScale = isStarBeam ? 0.75 + 0.25 * Math.min(1, starMask[idx]!) : 0.45 + 0.55 * normE;
          let nr = clampByte(avgR * toneScale);
          let ng = clampByte(avgG * toneScale);
          let nb = clampByte(avgB * toneScale);
          if (snapToPalette && snapPool.length > 0) {
            const sn = nearestColor([nr, ng, nb, 255], snapPool);
            nr = sn[0];
            ng = sn[1];
            nb = sn[2];
          }
          out.setPixel(x, y, [nr, ng, nb, 255], 0, 128, 0);
          out.emissiveMap[idx] = Math.max(60, Math.round(normE * 220));
          addedHalo[idx] = 1;
        }
      }
    }

    // 4. 外周ディザ端に発生した孤立 1px ドットだけを自動掃除して清潔さを維持
    if (cleanOrphans && !insideOnly) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (addedHalo[idx] !== 1) continue;
          let n8 = 0;
          for (let oy = -1; oy <= 1; oy++) {
            const ny = y + oy;
            if (ny < 0 || ny >= h) continue;
            for (let ox = -1; ox <= 1; ox++) {
              if (ox === 0 && oy === 0) continue;
              const nx = x + ox;
              if (nx >= 0 && nx < w && out.rgba[(ny * w + nx) * 4 + 3]! > 0) n8++;
            }
          }
          if (n8 === 0) out.clearPixel(x, y);
        }
      }
    }

    return out;
  },
});
