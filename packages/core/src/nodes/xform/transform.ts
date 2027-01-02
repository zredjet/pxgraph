import { posMod } from "../../graph/hash";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "xform.transform",
  summary: "入力画像を整数グリッド上で移動（offset）・反転・90 度回転・ニアレスト拡大縮小（スクワッシュ＆ストレッチ）する。wrap=true でタイルスクロールも可能",
  inputs: {
    in: { doc: "変換する入力画像" },
  },
  params: {
    offset: p.vec2({ default: [0, 0], doc: "移動量 [dx, dy]（px。四捨五入して整数スナップ）" }),
    flipX: p.bool({ default: false, doc: "左右反転" }),
    flipY: p.bool({ default: false, doc: "上下反転" }),
    rotate90: p.enum({ default: 0, options: [0, 90, 180, 270], doc: "時計回りの 90 度単位回転（0 / 90 / 180 / 270。ミクセルが一切出ない）" }),
    scaleX: p.number({ default: 1, min: 0.25, max: 4, hardMin: 0.1, hardMax: 8, doc: "横倍率（ニアレストネイバー）" }),
    scaleY: p.number({ default: 1, min: 0.25, max: 4, hardMin: 0.1, hardMax: 8, doc: "縦倍率（ニアレストネイバー）" }),
    pivot: p.vec2({ default: [-1, -1], doc: "反転・回転・拡大縮小の基準点 [px, py]。[-1, -1] のときはキャンバス中央" }),
    wrap: p.bool({ default: false, doc: "true にすると端からはみ出た画素を反対側へ折り返す（シームレスタイル移動向け）" }),
  },
  example: { in: "body", offset: [0, -2], scaleX: 0.9, scaleY: 1.15, pivot: [12, 20] },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const [dxRaw, dyRaw] = ctx.vec2("offset");
    const dx = Math.round(dxRaw);
    const dy = Math.round(dyRaw);
    const flipX = ctx.bool("flipX");
    const flipY = ctx.bool("flipY");
    const rot = Number(ctx.enumVal("rotate90"));
    const scaleX = ctx.number("scaleX");
    const scaleY = ctx.number("scaleY");
    const [pivXRaw, pivYRaw] = ctx.vec2("pivot");
    const pivX = pivXRaw < 0 ? (w - 1) / 2 : pivXRaw;
    const pivY = pivYRaw < 0 ? (h - 1) / 2 : pivYRaw;
    const wrap = ctx.bool("wrap");

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // 逆変換（出力座標 -> 入力座標）
        let lx = x - dx - pivX;
        let ly = y - dy - pivY;

        // 逆回転
        if (rot === 90) {
          const nx = ly;
          const ny = -lx;
          lx = nx;
          ly = ny;
        } else if (rot === 180) {
          lx = -lx;
          ly = -ly;
        } else if (rot === 270) {
          const nx = -ly;
          const ny = lx;
          lx = nx;
          ly = ny;
        }

        // 逆スケール
        lx = lx / scaleX;
        ly = ly / scaleY;

        // 反転
        if (flipX) lx = -lx;
        if (flipY) ly = -ly;

        let sx = Math.round(lx + pivX);
        let sy = Math.round(ly + pivY);
        if (wrap) {
          sx = posMod(sx, src.width);
          sy = posMod(sy, src.height);
        } else if (sx < 0 || sx >= src.width || sy < 0 || sy >= src.height) {
          continue;
        }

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
