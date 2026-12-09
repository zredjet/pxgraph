// Phase 11: draw.progressBar — RPG HP/MP/EXP/ボスゲージ UI ノード（区切り目盛り・ベベル・斜めシマー光沢対応）。

import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "draw.progressBar",
  summary:
    "RPG 用の HP / MP / EXP / ボスゲージバーを描く。ベベル枠・背景溝・ランプ塗り・均等目盛り（segments）・斜めに走る光沢シマー（shimmer）を 1 ノードで生成する",
  inputs: {},
  params: {
    x: p.int({ default: 4, doc: "左端 X 座標（px）" }),
    y: p.int({ default: 4, doc: "上端 Y 座標（px）" }),
    w: p.int({ default: 44, min: 8, max: 256, hardMin: 6, hardMax: 512, doc: "バー全体の幅（px）" }),
    h: p.int({ default: 8, min: 4, max: 32, hardMin: 4, hardMax: 64, doc: "バー全体の高さ（px）" }),
    value: p.number({ default: 0.78, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "ゲージの充填率（0.0〜1.0、キーフレームアニメ可）" }),
    segments: p.int({ default: 0, min: 0, max: 16, hardMin: 0, hardMax: 32, doc: "目盛り区切り数（0 で区切りなし、4〜10 で分割ゲージ）" }),
    style: p.enum({
      default: "bevel",
      options: ["classic", "bevel", "crystal"] as const,
      doc: "classic=簡潔な 1px 枠 / bevel=立体金属枠＋ハイライト / crystal=宝石調丸角ゲージ",
    }),
    fillRamp: p.ramp({ doc: '充填バーのランプ（例: "@hp" / "@mp"）。省略時は fillColor 単色' }),
    fillColor: p.color({ default: "#e43b44", doc: "fillRamp 未指定時の充填色" }),
    bgColor: p.color({ default: "#201a30", doc: "ゲージ背景（空き溝）の色" }),
    frameColor: p.color({ default: "#c8d4e8", doc: "外枠のハイライト色" }),
    outlineColor: p.color({ default: "#181425", doc: "最外周 1px 輪郭色" }),
    shimmer: p.bool({ default: true, doc: "true にするとフレーム時間 t に合わせて斜めの光沢帯が走る" }),
  },
  example: {
    x: 6,
    y: 8,
    w: 44,
    h: 8,
    value: 0.78,
    segments: 5,
    style: "bevel",
    fillRamp: "@hp",
    shimmer: true,
  },
  execute(ctx) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const out = new PixelBuffer(cw, ch);

    const x0 = ctx.int("x");
    const y0 = ctx.int("y");
    const bw = ctx.int("w");
    const bh = ctx.int("h");
    const value = Math.max(0, Math.min(1, ctx.number("value")));
    const segments = ctx.int("segments");
    const style = ctx.enumVal("style") as "classic" | "bevel" | "crystal";
    const fillRamp = ctx.ramp("fillRamp");
    const fillCol = ctx.color("fillColor") ?? ([228, 59, 68, 255] as const);
    const bgCol = ctx.color("bgColor") ?? ([32, 26, 48, 255] as const);
    const frameCol = ctx.color("frameColor") ?? ([200, 212, 232, 255] as const);
    const outlineCol = ctx.color("outlineColor") ?? ([24, 20, 37, 255] as const);
    const shimmer = ctx.bool("shimmer");
    const t = ctx.evalCtx.t;

    const border = style === "classic" ? 1 : 2;
    const iw = Math.max(1, bw - border * 2);
    const ih = Math.max(1, bh - border * 2);
    const fillW = Math.round(iw * value);
    const rampCols = fillRamp.ramp?.colors;
    const frameDark: readonly [number, number, number, number] = [
      Math.round(frameCol[0] * 0.55),
      Math.round(frameCol[1] * 0.58),
      Math.round(frameCol[2] * 0.68),
      255,
    ];
    const shimmerPos = -4 + t * (iw + 12);

    for (let ly = 0; ly < bh; ly++) {
      for (let lx = 0; lx < bw; lx++) {
        const px = x0 + lx;
        const py = y0 + ly;
        if (px < 0 || px >= cw || py < 0 || py >= ch) continue;

        // crystal / bevel の角丸カット
        const isCorner = (lx === 0 || lx === bw - 1) && (ly === 0 || ly === bh - 1);
        if (isCorner && style !== "classic") continue;

        const isOuter = lx === 0 || lx === bw - 1 || ly === 0 || ly === bh - 1;
        const isInnerFrame =
          border === 2 &&
          (lx === 1 || lx === bw - 2 || ly === 1 || ly === bh - 2 || (style !== "classic" && ((lx === 1 && ly === 1) || (lx === bw - 2 && ly === 1))));

        if (isOuter) {
          out.setPixel(px, py, outlineCol, 0, 120, 1, false);
          continue;
        }
        if (isInnerFrame) {
          const topLeft = ly === 1 || lx === 1;
          out.setPixel(px, py, topLeft ? frameCol : frameDark, 0, topLeft ? 195 : 145, 2, false);
          out.specularMap[py * cw + px] = topLeft ? 180 : 60;
          continue;
        }

        // 内側溝
        const fx = lx - border;
        const fy = ly - border;
        if (fx >= fillW) {
          const grooveDark: readonly [number, number, number, number] =
            fy === 0 ? [Math.round(bgCol[0] * 0.72), Math.round(bgCol[1] * 0.72), Math.round(bgCol[2] * 0.78), 255] : bgCol;
          out.setPixel(px, py, grooveDark, 0, 95, 1, false);
          continue;
        }

        // 目盛り線
        if (segments >= 2 && fx > 0 && fx < iw - 1) {
          let isNotch = false;
          for (let s = 1; s < segments; s++) {
            if (fx === Math.round((s * iw) / segments)) {
              isNotch = true;
              break;
            }
          }
          if (isNotch) {
            out.setPixel(px, py, outlineCol, 0, 130, 2, false);
            continue;
          }
        }

        // 充填バー本体（上ハイライト -> 中ベース -> 下影 + 斜めシマー）
        const vNorm = ih <= 1 ? 0.5 : fy / (ih - 1);
        let tone = style === "crystal" ? (vNorm < 0.35 ? 0.92 : vNorm > 0.75 ? 0.28 : 0.62) : vNorm < 0.28 ? 0.9 : vNorm > 0.78 ? 0.25 : 0.58;
        let isShimmer = false;
        if (shimmer) {
          const distShim = Math.abs(fx - (shimmerPos - fy * 1.1));
          if (distShim < 1.15) {
            tone = 1.0;
            isShimmer = true;
          }
        }

        const col =
          rampCols && rampCols.length >= 2
            ? pickRampTone(rampCols, tone)
            : isShimmer
              ? ([Math.min(255, fillCol[0] + 65), Math.min(255, fillCol[1] + 65), Math.min(255, fillCol[2] + 65), 255] as const)
              : fillCol;
        const idx = py * cw + px;
        out.setPixel(px, py, col, 0, isShimmer ? 235 : Math.round(165 + (1 - vNorm) * 45), 3, false);
        out.specularMap[idx] = isShimmer ? 250 : vNorm < 0.3 ? 160 : 50;
        if (isShimmer || style === "crystal") {
          out.emissiveMap[idx] = isShimmer ? 175 : 70;
        }
      }
    }

    return out;
  },
});
