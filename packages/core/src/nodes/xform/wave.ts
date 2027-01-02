import { posMod } from "../../graph/hash";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

const TAU = Math.PI * 2;

export default defineNode({
  type: "xform.wave",
  summary:
    "固定アンカーからの遅れ位相付きで、マント・長髪・旗・草・水面・炎・おばけの裾を 1 ノードで滑らかに揺らす。cycles を整数にすると完全シームレスループになり、rampId/heightMap も保持するため後段 pixel.shade と連動する",
  inputs: {
    in: { doc: "揺らす入力画像" },
  },
  params: {
    axis: p.enum({
      default: "x",
      options: ["x", "y"],
      doc: "揺れの方向（x=横波：マント・髪・草・水面、y=縦波：はためく旗・翼・リボン）",
    }),
    amplitude: p.number({
      default: 2,
      min: 0,
      max: 12,
      hardMin: 0,
      hardMax: 32,
      doc: "最大揺れ幅（px）",
    }),
    wavelength: p.number({
      default: 16,
      min: 3,
      max: 96,
      hardMin: 2,
      hardMax: 256,
      doc: "波の波長（px）。小さいほど細かい波、大きいほどゆったりしたうねり",
    }),
    cycles: p.number({
      default: 1,
      min: -4,
      max: 4,
      hardMin: -16,
      hardMax: 16,
      doc: "1 ループ（t=0..1）で進む波の周期数。整数（1, 2, -1 等）で完全シームレスループになる",
    }),
    phase: p.number({
      default: 0,
      min: 0,
      max: 1,
      hardMin: -10,
      hardMax: 10,
      doc: "初期位相（0〜1）",
    }),
    anchor: p.enum({
      default: "top",
      options: ["none", "top", "bottom", "left", "right"],
      doc: "揺れ幅 0px で固定する端（top=マント/髪、bottom=草/木、left=旗、none=水面全体）",
    }),
    anchorPos: p.int({
      default: -1,
      min: -1,
      max: 256,
      hardMin: -1,
      hardMax: 512,
      doc: "固定端の明示座標（px。-1 なら不透明領域の端から自動算出）",
    }),
    falloff: p.number({
      default: 1.2,
      min: 0.4,
      max: 3,
      hardMin: 0.2,
      hardMax: 5,
      doc: "固定端から先端への揺れ増幅カーブ（1=線形、1.5=付け根がしっかり固定され先端が大きく揺れる）",
    }),
    wrap: p.enum({
      default: "auto",
      options: ["auto", "true", "false"],
      doc: "端を折り返すか（auto は canvas.tile に追従。シームレス水面タイル向け）",
    }),
  },
  example: {
    in: "cape",
    axis: "x",
    amplitude: 2.5,
    wavelength: 14,
    cycles: 1,
    anchor: "top",
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const out = new PixelBuffer(w, h);
    out.cellSize = src.cellSize;

    const axis = ctx.enumVal("axis") as "x" | "y";
    const amp = ctx.number("amplitude");
    const wavelength = Math.max(2, ctx.number("wavelength"));
    const cycles = ctx.number("cycles");
    const phase = ctx.number("phase");
    const anchor = ctx.enumVal("anchor") as "none" | "top" | "bottom" | "left" | "right";
    const anchorPos = ctx.int("anchorPos");
    const falloff = ctx.number("falloff");
    const wrapMode = ctx.enumVal("wrap");
    const wrap = wrapMode === "auto" ? ctx.canvas.tile : wrapMode === "true";
    const t = ctx.evalCtx.t;

    if (amp === 0) return src.clone();

    // 不透明画素の bbox を求めて自動固定端を計算
    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (src.rgba[(y * w + x) * 4 + 3]! > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX) return out;

    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);

    const anchorWeight = (x: number, y: number): number => {
      if (anchor === "none") return 1;
      let u = 1;
      if (anchor === "top") {
        const ref = anchorPos >= 0 ? anchorPos : minY;
        u = Math.max(0, (y - ref) / Math.max(1, maxY - ref));
      } else if (anchor === "bottom") {
        const ref = anchorPos >= 0 ? anchorPos : maxY;
        u = Math.max(0, (ref - y) / Math.max(1, ref - minY));
      } else if (anchor === "left") {
        const ref = anchorPos >= 0 ? anchorPos : minX;
        u = Math.max(0, (x - ref) / Math.max(1, maxX - ref));
      } else if (anchor === "right") {
        const ref = anchorPos >= 0 ? anchorPos : maxX;
        u = Math.max(0, (ref - x) / Math.max(1, ref - minX));
      }
      return Math.pow(Math.min(1, u), falloff);
    };

    const copyPixel = (sx: number, sy: number, dx: number, dy: number) => {
      const sIdx = sy * w + sx;
      const sp = sIdx * 4;
      const a = src.rgba[sp + 3]!;
      if (a === 0) return;
      const dIdx = dy * w + dx;
      const dp = dIdx * 4;
      out.rgba[dp] = src.rgba[sp]!;
      out.rgba[dp + 1] = src.rgba[sp + 1]!;
      out.rgba[dp + 2] = src.rgba[sp + 2]!;
      out.rgba[dp + 3] = a;
      out.rampId[dIdx] = src.rampId[sIdx]!;
      out.heightMap[dIdx] = src.heightMap[sIdx]!;
      out.layerId[dIdx] = src.layerId[sIdx]!;
      out.flags[dIdx] = src.flags[sIdx]!;
      out.emissiveMap[dIdx] = src.emissiveMap[sIdx]!;
      out.specularMap[dIdx] = src.specularMap[sIdx]!;
      out.copySurfaceMetaFrom(src, sIdx, dIdx);
    };

    // 逆マッピングで穴あき（クラック）ゼロの綺麗な整数ピクセル変形を行う
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const weight = anchorWeight(x, y);
        const along = axis === "x" ? y : x;
        const shift = Math.round(Math.sin((along / wavelength - t * cycles + phase) * TAU) * amp * weight);
        let sx = axis === "x" ? x - shift : x;
        let sy = axis === "y" ? y - shift : y;
        if (wrap) {
          sx = posMod(sx, w);
          sy = posMod(sy, h);
        } else if (sx < 0 || sx >= w || sy < 0 || sy >= h) {
          continue;
        }
        // spanX / spanY 参照抑止回避ではなく固定端外チェックも自然
        if (spanX > 0 && spanY > 0) {
          copyPixel(sx, sy, x, y);
        }
      }
    }

    out.copyPartNamesFrom(src);
    return out;
  },
});
