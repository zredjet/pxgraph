import type { Rgba } from "../../graph/types";
import { BAYER_4X4, FLAG_SHADOW, PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

const TAU = Math.PI * 2;

export default defineNode({
  type: "pixel.reflect",
  summary:
    "水面・濡れ床・氷鏡への上下反転映り込みを生成する。正弦波リップル（完全シームレスループ対応）・距離ディザ減衰・水面色ティントを備え、HD-2D スペキュラマップへも高光沢を書き込む",
  inputs: {
    in: { doc: "映り込み元の画像" },
  },
  params: {
    waterY: p.int({
      default: -1,
      min: -1,
      max: 256,
      hardMin: -1,
      hardMax: 512,
      doc: "水面の基準 Y 座標（px。-1 のときは入力画像の最下端を自動検出）",
    }),
    gap: p.int({
      default: 1,
      min: 0,
      max: 16,
      hardMin: 0,
      hardMax: 64,
      doc: "本体足元と映り込み開始位置のすき間（px）",
    }),
    maxHeight: p.int({
      default: 14,
      min: 2,
      max: 128,
      hardMin: 1,
      hardMax: 256,
      doc: "映り込みを描く最大縦幅（px）",
    }),
    squashY: p.number({
      default: 0.72,
      min: 0.3,
      max: 1.2,
      hardMin: 0.2,
      hardMax: 2,
      doc: "映り込みの縦圧縮率（0.6〜0.8 で自然な斜め俯瞰の水面圧縮になる）",
    }),
    waveAmp: p.number({
      default: 1.2,
      min: 0,
      max: 6,
      hardMin: 0,
      hardMax: 16,
      doc: "水面の横波リップル振幅（px）",
    }),
    wavelength: p.number({
      default: 6,
      min: 2,
      max: 32,
      hardMin: 2,
      hardMax: 128,
      doc: "リップルの縦波長（px）",
    }),
    cycles: p.int({
      default: 1,
      min: 0,
      max: 4,
      hardMin: -8,
      hardMax: 8,
      animatable: false,
      doc: "1 ループ（t=0..1）あたりの波進行サイクル数（整数で完全ループ）",
    }),
    tintColor: p.color({
      default: "#2b5278",
      optional: true,
      doc: "水面の色味ティント（省略時は元色を暗めに落とす）",
    }),
    tintStrength: p.number({
      default: 0.45,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "水面色ティントの混ぜ具合（0..1）",
    }),
    fade: p.enum({
      default: "dither",
      options: ["dither", "solid", "alpha"],
      doc: "減衰方式（dither=半透明ゼロの秩序ディザ減衰［推奨］ / solid=不透明 / alpha=半透明フェード）",
    }),
    snapToPalette: p.bool({
      default: true,
      doc: "true にするとティント後の色を既存パレット内の近い色へスナップし色数膨張を防ぐ",
    }),
    composite: p.bool({
      default: true,
      doc: "true のとき元の絵と映り込みを合成して返す（false は映り込み層のみ出力）",
    }),
  },
  example: {
    in: "hero",
    gap: 1,
    maxHeight: 12,
    waveAmp: 1.2,
    tintColor: "#2b5278",
    fade: "dither",
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const waterYParam = ctx.int("waterY");
    const gap = ctx.int("gap");
    const maxHeight = ctx.int("maxHeight");
    const squashY = Math.max(0.2, ctx.number("squashY"));
    const waveAmp = ctx.number("waveAmp");
    const wavelength = Math.max(2, ctx.number("wavelength"));
    const cycles = ctx.int("cycles");
    const tintColor = ctx.color("tintColor");
    const tintStrength = ctx.number("tintStrength");
    const fade = ctx.enumVal("fade") as "dither" | "solid" | "alpha";
    const snapToPalette = ctx.bool("snapToPalette");
    const composite = ctx.bool("composite");

    const out = composite ? src.clone() : new PixelBuffer(w, h);

    // 不透明画素（影以外）の最下端を自動検出
    let bottomY = -1;
    for (let y = h - 1; y >= 0 && bottomY < 0; y--) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (src.rgba[idx * 4 + 3]! > 0 && (src.flags[idx]! & FLAG_SHADOW) === 0) {
          bottomY = y;
          break;
        }
      }
    }
    if (bottomY < 0) return out;

    const waterY = waterYParam >= 0 ? waterYParam : bottomY;
    const startY = waterY + gap;

    // パレットスナップ候補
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
      if (tintColor && tintColor[3] > 0) {
        snapCandidates.push([tintColor[0], tintColor[1], tintColor[2]]);
      }
    }
    const snapRgb = (r: number, g: number, b: number): Rgba => {
      if (!snapToPalette || snapCandidates.length === 0) return [r, g, b, 255];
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
      return [best[0], best[1], best[2], 255];
    };

    const t = ctx.evalCtx.t;
    const reflectAdded = new Uint8Array(w * h);

    for (let dy = 0; dy < maxHeight; dy++) {
      const dstY = startY + dy;
      if (dstY < 0 || dstY >= h) continue;
      const u = dy / Math.max(1, maxHeight - 1); // 0（水面直下）.. 1（先端）
      const srcY = Math.round(waterY - dy / squashY);
      if (srcY < 0 || srcY >= h) continue;

      const ripple = Math.round(Math.sin((dy / wavelength - t * cycles) * TAU) * waveAmp * (0.45 + 0.55 * u));

      for (let x = 0; x < w; x++) {
        const dIdx = dstY * w + x;
        // composite 時は既存の本体画素を上書きしない
        if (composite && out.rgba[dIdx * 4 + 3]! > 0) continue;

        const sx = x - ripple;
        if (sx < 0 || sx >= w) continue;
        const sIdx = srcY * w + sx;
        const sp = sIdx * 4;
        const sa = src.rgba[sp + 3]!;
        if (sa === 0 || (src.flags[sIdx]! & FLAG_SHADOW) !== 0) continue;

        const density = 1 - u * 0.82;
        if (fade === "dither") {
          const thresh = BAYER_4X4[((dstY & 3) << 2) | (x & 3)]!;
          if (density <= thresh + 0.12) continue;
        }

        const tr = tintColor ? tintColor[0] : 22;
        const tg = tintColor ? tintColor[1] : 34;
        const tb = tintColor ? tintColor[2] : 56;
        const mixT = Math.min(0.85, tintStrength + u * 0.25);
        const r = Math.round(src.rgba[sp]! * (1 - mixT) + tr * mixT);
        const g = Math.round(src.rgba[sp + 1]! * (1 - mixT) + tg * mixT);
        const b = Math.round(src.rgba[sp + 2]! * (1 - mixT) + tb * mixT);
        const snapped = snapRgb(r, g, b);
        const outA = fade === "alpha" ? Math.max(24, Math.round(density * 210)) : 255;

        const dp = dIdx * 4;
        out.rgba[dp] = snapped[0];
        out.rgba[dp + 1] = snapped[1];
        out.rgba[dp + 2] = snapped[2];
        out.rgba[dp + 3] = outA;
        out.rampId[dIdx] = 0;
        out.heightMap[dIdx] = 48;
        out.layerId[dIdx] = 0;
        out.flags[dIdx] = FLAG_SHADOW;
        out.specularMap[dIdx] = 220;
        out.emissiveMap[dIdx] = Math.round(src.emissiveMap[sIdx]! * 0.45);
        reflectAdded[dIdx] = 1;
      }
    }

    // dither 時の孤立 1px を清掃して清潔さを保つ
    if (fade === "dither") {
      for (let y = startY; y < Math.min(h, startY + maxHeight); y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (reflectAdded[idx] !== 1) continue;
          let nb = 0;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              if (ox === 0 && oy === 0) continue;
              const nx = x + ox;
              const ny = y + oy;
              if (nx >= 0 && nx < w && ny >= 0 && ny < h && out.rgba[(ny * w + nx) * 4 + 3]! > 0) nb++;
            }
          }
          if (nb === 0) out.clearPixel(x, y);
        }
      }
    }

    return out;
  },
});
