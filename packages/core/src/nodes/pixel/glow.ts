import type { Rgba } from "../../graph/types";
import { BAYER_2X2, BAYER_4X4, PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

function luminance(r: number, g: number, b: number): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

export default defineNode({
  type: "pixel.glow",
  summary:
    "ピクセル規律を守ったドット発光・魔法オーラ・ブルームを生成する。mask 入力でルーンや目・刃だけを発光でき、dither / banded モードなら半透明ゼロで美しい発光ハローを描ける",
  inputs: {
    in: { doc: "発光を乗せるベース画像（mask 未指定時はこの画像自体が発光元）" },
    mask: { optional: true, doc: "省略可。指定すると mask の不透明画素だけを発光元にし、in の上へ発光ハローと照り返しを重ねる" },
  },
  params: {
    color: p.color({
      default: "#73eff7",
      optional: true,
      doc: "発光色（ramp 未指定時に使用。空文字にすると発光元画素の色を引き継ぐ）",
    }),
    ramp: p.ramp({
      doc: '発光ハローの色を割り当てるパレットランプ（例: "@magic"）。指定するとパレット内の色だけで発光を描く',
    }),
    radius: p.int({
      default: 3,
      min: 1,
      max: 12,
      hardMin: 1,
      hardMax: 24,
      doc: "発光の広がり半径（px）",
    }),
    intensity: p.number({
      default: 0.9,
      min: 0.1,
      max: 2,
      hardMin: 0,
      hardMax: 4,
      doc: "発光の強さ・ハローの密度",
    }),
    mode: p.enum({
      default: "dither",
      options: ["dither", "banded", "soft"],
      doc: "dither=完全不透明の秩序ディザ発光（推奨・半透明ゼロ）/ banded=不透明の段差オーラ / soft=半透明ブルーム（allowSemiAlpha向け）",
    }),
    ditherMatrix: p.enum({
      default: "bayer4",
      options: ["bayer4", "bayer2", "checker"],
      doc: "mode=dither 時に使うディザ行列",
    }),
    minLuminance: p.number({
      default: 0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "mask 未指定時、この輝度（0〜1）以上の画素だけを発光対象にする（0 で全不透明画素、0.75 でハイライトだけ自動ブルーム）",
    }),
    innerBoost: p.number({
      default: 0.35,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "発光コア画素自体を白/最明段へ持ち上げる強さ（0 で元のまま）",
    }),
    surfaceTint: p.number({
      default: 0.35,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "発光元以外の既存不透明画素（鎧・柄など）へ乗せる光の照り返し強さ",
    }),
    haloOnly: p.bool({
      default: false,
      doc: "true にすると元の絵を除き発光ハローだけを出力する",
    }),
    cleanOrphans: p.bool({
      default: true,
      doc: "true にすると mode=dither 最外周の孤立 1px ドットを自動整理して清潔に保つ",
    }),
    snapToPalette: p.bool({
      default: true,
      doc: "true にすると surfaceTint の照り返し色を既存パレット内の近い色へスナップし、パレット色数の膨張を防ぐ",
    }),
  },
  example: {
    in: "shaded",
    mask: "magicRunes",
    ramp: "@magic",
    radius: 3,
    mode: "dither",
    intensity: 0.9,
  },
  execute(ctx) {
    const base = ctx.requireInput("in");
    const maskBuf = ctx.input("mask");
    const w = base.width;
    const h = base.height;
    const total = w * h;

    const glowColorParam = ctx.color("color");
    const rampVal = ctx.ramp("ramp");
    const radius = ctx.int("radius");
    const intensity = ctx.number("intensity");
    const mode = ctx.enumVal("mode") as "dither" | "banded" | "soft";
    const ditherMatrix = ctx.enumVal("ditherMatrix") as "bayer4" | "bayer2" | "checker";
    const minLum = ctx.number("minLuminance");
    const innerBoost = ctx.number("innerBoost");
    const surfaceTint = ctx.number("surfaceTint");
    const haloOnly = ctx.bool("haloOnly");
    const cleanOrphans = ctx.bool("cleanOrphans");
    const snapToPalette = ctx.bool("snapToPalette");

    const snapCandidates: Array<readonly [number, number, number]> = [];
    if (snapToPalette) {
      for (const c of ctx.palette.colors.values()) {
        if (c[3] > 0) snapCandidates.push([c[0], c[1], c[2]]);
      }
      for (const rm of ctx.palette.ramps.values()) {
        for (const c of rm.colors) {
          if (c[3] > 0) snapCandidates.push([c[0], c[1], c[2]]);
        }
      }
      if (glowColorParam && glowColorParam[3] > 0) {
        snapCandidates.push([glowColorParam[0], glowColorParam[1], glowColorParam[2]]);
      }
    }
    const snapRgb = (r: number, g: number, b: number): readonly [number, number, number] => {
      if (!snapToPalette || snapCandidates.length === 0) return [r, g, b];
      let bestDist = Infinity;
      let best = snapCandidates[0]!;
      for (const c of snapCandidates) {
        const dr = c[0] - r;
        const dg = c[1] - g;
        const db = c[2] - b;
        const d = dr * dr + dg * dg + db * db;
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      return best;
    };

    const out = haloOnly ? new PixelBuffer(w, h) : base.clone();
    if (intensity <= 0) return out;

    // 1. 発光元画素の抽出
    const emitter = new Uint8Array(total);
    const emitters: Array<{ x: number; y: number; r: number; g: number; b: number }> = [];
    const srcForEmit = maskBuf ?? base;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        const a = srcForEmit.rgba[p4 + 3]!;
        if (a === 0) continue;
        const r = srcForEmit.rgba[p4]!;
        const g = srcForEmit.rgba[p4 + 1]!;
        const b = srcForEmit.rgba[p4 + 2]!;
        if (!maskBuf && minLum > 0 && luminance(r, g, b) < minLum) continue;
        emitter[idx] = 1;
        emitters.push({ x, y, r, g, b });
      }
    }
    if (emitters.length === 0) return out;

    // 2. 半径内の最近接発光元と距離を算出
    const distMap = new Float32Array(total);
    distMap.fill(Infinity);
    const nearR = new Uint8Array(total);
    const nearG = new Uint8Array(total);
    const nearB = new Uint8Array(total);

    for (const em of emitters) {
      const x0 = Math.max(0, em.x - radius);
      const x1 = Math.min(w - 1, em.x + radius);
      const y0 = Math.max(0, em.y - radius);
      const y1 = Math.min(h - 1, em.y + radius);
      for (let y = y0; y <= y1; y++) {
        const dy = y - em.y;
        for (let x = x0; x <= x1; x++) {
          const dx = x - em.x;
          const d = Math.hypot(dx, dy);
          if (d > radius + 0.35) continue;
          const idx = y * w + x;
          if (d < distMap[idx]!) {
            distMap[idx] = d;
            nearR[idx] = em.r;
            nearG[idx] = em.g;
            nearB[idx] = em.b;
          }
        }
      }
    }

    const pickGlowRgba = (idx: number, falloff: number): Rgba => {
      if (rampVal.ramp && rampVal.ramp.colors.length > 0) {
        return pickRampTone(rampVal.ramp.colors, Math.max(0, Math.min(1, falloff)));
      }
      const cr = glowColorParam ? glowColorParam[0] : nearR[idx]!;
      const cg = glowColorParam ? glowColorParam[1] : nearG[idx]!;
      const cb = glowColorParam ? glowColorParam[2] : nearB[idx]!;
      if (mode === "banded") {
        // 距離に応じた2〜3段の明度ステップ
        const step = falloff > 0.65 ? 1.0 : falloff > 0.35 ? 0.72 : 0.45;
        return [Math.round(cr * step), Math.round(cg * step), Math.round(cb * step), 255];
      }
      return [cr, cg, cb, 255];
    };

    const haloAdded = new Uint8Array(total);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const d = distMap[idx]!;
        if (!Number.isFinite(d)) continue;
        const p4 = idx * 4;

        // 発光コア本体
        if (d === 0) {
          if (haloOnly) continue;
          out.emissiveMap[idx] = 255;
          if (innerBoost > 0) {
            const coreCol = rampVal.ramp
              ? rampVal.ramp.colors[rampVal.ramp.colors.length - 1]!
              : glowColorParam
                ? ([
                    Math.min(255, Math.round(glowColorParam[0] + (255 - glowColorParam[0]) * innerBoost)),
                    Math.min(255, Math.round(glowColorParam[1] + (255 - glowColorParam[1]) * innerBoost)),
                    Math.min(255, Math.round(glowColorParam[2] + (255 - glowColorParam[2]) * innerBoost)),
                    255,
                  ] as const)
                : ([
                    Math.min(255, Math.round(out.rgba[p4]! + (255 - out.rgba[p4]!) * innerBoost)),
                    Math.min(255, Math.round(out.rgba[p4 + 1]! + (255 - out.rgba[p4 + 1]!) * innerBoost)),
                    Math.min(255, Math.round(out.rgba[p4 + 2]! + (255 - out.rgba[p4 + 2]!) * innerBoost)),
                    255,
                  ] as const);
            out.rgba[p4] = coreCol[0];
            out.rgba[p4 + 1] = coreCol[1];
            out.rgba[p4 + 2] = coreCol[2];
            out.rgba[p4 + 3] = 255;
            out.rampId[idx] = 0;
          }
          continue;
        }

        const rawFalloff = Math.max(0, 1 - d / (radius + 0.55));
        const falloff = Math.min(1, rawFalloff * intensity);
        if (falloff <= 0.04) continue;

        const existingA = haloOnly ? 0 : base.rgba[p4 + 3]!;
        const glowCol = pickGlowRgba(idx, falloff);

        if (existingA > 0) {
          // 既存の不透明面（鎧や壁など）への色の照り返し
          if (surfaceTint > 0) {
            const t = Math.min(0.85, falloff * surfaceTint);
            // 色数が際限なく増えないよう 2 段階へ丸める（ピクセル規律）
            const qt = t >= 0.35 ? 0.45 : t >= 0.14 ? 0.22 : 0;
            if (qt > 0) {
              const tr = Math.min(255, Math.round(out.rgba[p4]! * (1 - qt) + glowCol[0] * qt));
              const tg = Math.min(255, Math.round(out.rgba[p4 + 1]! * (1 - qt) + glowCol[1] * qt));
              const tb = Math.min(255, Math.round(out.rgba[p4 + 2]! * (1 - qt) + glowCol[2] * qt));
              const [sr, sg, sb] = snapRgb(tr, tg, tb);
              out.rgba[p4] = sr;
              out.rgba[p4 + 1] = sg;
              out.rgba[p4 + 2] = sb;
            }
          }
          continue;
        }

        // 透明空間へのハロー描画
        const haloEm = Math.max(32, Math.min(240, Math.round(falloff * 225)));
        if (mode === "soft") {
          const alpha = Math.max(1, Math.min(240, Math.round(falloff * falloff * 215)));
          out.rgba[p4] = glowCol[0];
          out.rgba[p4 + 1] = glowCol[1];
          out.rgba[p4 + 2] = glowCol[2];
          out.rgba[p4 + 3] = alpha;
          out.rampId[idx] = 0;
          out.heightMap[idx] = Math.max(16, Math.round(falloff * 96));
          out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, haloEm);
        } else if (mode === "banded") {
          if (falloff >= 0.2) {
            out.rgba[p4] = glowCol[0];
            out.rgba[p4 + 1] = glowCol[1];
            out.rgba[p4 + 2] = glowCol[2];
            out.rgba[p4 + 3] = 255;
            out.rampId[idx] = 0;
            out.heightMap[idx] = Math.max(16, Math.round(falloff * 96));
            out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, haloEm);
            haloAdded[idx] = 1;
          }
        } else {
          // mode === "dither": 100% 不透明秩序ディザ発光
          let thresh: number;
          if (ditherMatrix === "checker") {
            thresh = ((x + y) & 1) === 0 ? 0.32 : 0.72;
          } else if (ditherMatrix === "bayer2") {
            thresh = BAYER_2X2[((y & 1) << 1) | (x & 1)]! + 0.12;
          } else {
            thresh = BAYER_4X4[((y & 3) << 2) | (x & 3)]! + 0.06;
          }
          if (falloff > thresh) {
            out.rgba[p4] = glowCol[0];
            out.rgba[p4 + 1] = glowCol[1];
            out.rgba[p4 + 2] = glowCol[2];
            out.rgba[p4 + 3] = 255;
            out.rampId[idx] = 0;
            out.heightMap[idx] = Math.max(16, Math.round(falloff * 96));
            out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, haloEm);
            haloAdded[idx] = 1;
          }
        }
      }
    }

    // ディザ最外周で 8 近傍が完全に孤立した 1px を除去（W_ORPHAN_PIXEL ゼロを保証）
    if (cleanOrphans && mode === "dither") {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (haloAdded[idx] !== 1) continue;
          let neighbors = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = x + dx;
              const ny = y + dy;
              if (nx >= 0 && nx < w && ny >= 0 && ny < h && out.rgba[(ny * w + nx) * 4 + 3]! > 0) {
                neighbors++;
              }
            }
          }
          if (neighbors === 0) out.clearPixel(x, y);
        }
      }
    }

    return out;
  },
});
