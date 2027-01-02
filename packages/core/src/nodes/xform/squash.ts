import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "xform.squash",
  summary: "体積を保ったまま足元（anchor）基準で縦横に潰す・伸ばす（スクワッシュ＆ストレッチ）。1 ノードでスライム・キャラの弾み・着地・呼吸アニメを作れる",
  inputs: {
    in: { doc: "変形する入力画像" },
  },
  params: {
    amount: p.number({
      default: 0,
      min: -0.5,
      max: 0.6,
      hardMin: -0.8,
      hardMax: 0.85,
      doc: "正値で縦に潰れて横へ広がり（着地・溜め）、負値で縦に伸びて横が細くなる（ジャンプ上昇）",
    }),
    anchor: p.vec2({ default: [-1, -1], doc: "変形の固定点 [ax, ay]（px）。[-1, -1] のときは canvas.anchor（既定は足元中央）" }),
    offset: p.vec2({ default: [0, 0], doc: "変形後の追加移動 [dx, dy]（px。ジャンプ浮上など）" }),
    preserveVolume: p.bool({ default: true, doc: "true のとき縦倍率に合わせて横倍率を反比例させ体積を保つ" }),
  },
  example: { in: "slime", amount: { keys: [[0, 0], [0.25, 0.28], [0.55, -0.25], [1, 0]] }, offset: [0, "round(-4 * sin(t * PI))"] },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const out = new PixelBuffer(w, h);

    const amount = ctx.number("amount");
    const [axRaw, ayRaw] = ctx.vec2("anchor");
    const ax = axRaw < 0 ? ctx.canvas.anchor[0] : axRaw;
    const ay = ayRaw < 0 ? ctx.canvas.anchor[1] : ayRaw;
    const [dxRaw, dyRaw] = ctx.vec2("offset");
    const dx = Math.round(dxRaw);
    const dy = Math.round(dyRaw);
    const preserve = ctx.bool("preserveVolume");

    const scaleY = Math.max(0.2, 1 - amount);
    const scaleX = preserve ? 1 / Math.sqrt(scaleY) : 1 + amount;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sx = Math.round((x - dx - ax) / scaleX + ax);
        const sy = Math.round((y - dy - ay) / scaleY + ay);
        if (sx < 0 || sx >= w || sy < 0 || sy >= h) continue;
        const sIdx = sy * w + sx;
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
