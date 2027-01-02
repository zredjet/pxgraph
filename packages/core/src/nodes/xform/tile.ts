import { posMod } from "../../graph/hash";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "xform.tile",
  summary: "入力画像の左上 [0..stepX-1, 0..stepY-1] を stepX × stepY 間隔でキャンバス全面へ繰り返し並べる（ramp ID と高さマップも保持するため後段 pixel.shade をそのまま通せる）。瓦・鱗・波紋・装飾帯のシームレスタイルに使う",
  inputs: {
    in: { doc: "繰り返す元画像" },
  },
  params: {
    stepX: p.int({ default: 8, min: 1, max: 128, hardMin: 1, doc: "横方向の繰り返し周期（px）" }),
    stepY: p.int({ default: 8, min: 1, max: 128, hardMin: 1, doc: "縦方向の繰り返し周期（px）" }),
    staggerX: p.int({ default: 0, min: -64, max: 64, doc: "奇数段ごとの横ずらし（px）。レンガや鱗・波紋の互い違い配置に使う" }),
    offset: p.vec2({ default: [0, 0], doc: "全体の位置ずらし [dx, dy]（px。アニメで水面やベルトを流せる）" }),
  },
  example: { in: "waveStamp", stepX: 8, stepY: 4, staggerX: 4, offset: ["round(t * 8)", 0] },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);
    const stepX = Math.max(1, ctx.int("stepX"));
    const stepY = Math.max(1, ctx.int("stepY"));
    const staggerX = ctx.int("staggerX");
    const [oxRaw, oyRaw] = ctx.vec2("offset");
    const ox = Math.round(oxRaw);
    const oy = Math.round(oyRaw);

    for (let y = 0; y < h; y++) {
      const yy = y - oy;
      const rowIdx = Math.floor(yy / stepY);
      const sy = posMod(yy, stepY);
      if (sy >= src.height) continue;
      const shiftX = (rowIdx & 1) !== 0 ? staggerX : 0;
      for (let x = 0; x < w; x++) {
        const sx = posMod(x - ox - shiftX, stepX);
        if (sx >= src.width) continue;
        const sIdx = sy * src.width + sx;
        const sp = sIdx * 4;
        const a = src.rgba[sp + 3]!;
        if (a === 0) continue;
        const dIdx = y * w + x;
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
      }
    }
    out.copyPartNamesFrom(src);
    return out;
  },
});
