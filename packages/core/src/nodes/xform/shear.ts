import { posMod } from "../../graph/hash";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "xform.shear",
  summary:
    "入力画像を整数グリッド上で水平・垂直にせん断（傾き変形）する。ダッシュの前傾・強風でのたなびき・斜め床への投影・アニメーションの予備動作に使う（半透明・にじみゼロ）",
  inputs: {
    in: { doc: "傾ける入力画像" },
  },
  params: {
    shearX: p.number({
      default: 0,
      min: -1.5,
      max: 1.5,
      hardMin: -4,
      hardMax: 4,
      doc: "水平せん断率（縦 1px ごとに横へずらす量。正の値で上が右へ傾く［anchor=bottom 時］）",
    }),
    shearY: p.number({
      default: 0,
      min: -1.5,
      max: 1.5,
      hardMin: -4,
      hardMax: 4,
      doc: "垂直せん断率（横 1px ごとに縦へずらす量）",
    }),
    anchor: p.enum({
      default: "bottom",
      options: ["bottom", "top", "center", "left", "right"],
      doc: "動かさずに固定する基準位置（ダッシュ前傾は bottom、吊り下げ物は top）",
    }),
    anchorPos: p.int({
      default: -1,
      min: -1,
      max: 256,
      hardMin: -1,
      hardMax: 512,
      doc: "固定軸の明示座標（px。-1 で不透明領域の端・中央から自動算出）",
    }),
    wrap: p.bool({
      default: false,
      doc: "true にすると端からはみ出た画素を反対側へ折り返す",
    }),
  },
  example: { in: "knight", shearX: 0.25, anchor: "bottom" },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const shearX = ctx.number("shearX");
    const shearY = ctx.number("shearY");
    const anchor = ctx.enumVal("anchor") as "bottom" | "top" | "center" | "left" | "right";
    const anchorPos = ctx.int("anchorPos");
    const wrap = ctx.bool("wrap");

    if (Math.abs(shearX) < 1e-4 && Math.abs(shearY) < 1e-4) {
      return src.clone();
    }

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
    if (maxX < minX) return new PixelBuffer(w, h);

    const refY =
      anchor === "bottom"
        ? anchorPos >= 0
          ? anchorPos
          : maxY
        : anchor === "top"
          ? anchorPos >= 0
            ? anchorPos
            : minY
          : (minY + maxY) * 0.5;
    const refX =
      anchor === "left"
        ? anchorPos >= 0
          ? anchorPos
          : minX
        : anchor === "right"
          ? anchorPos >= 0
            ? anchorPos
            : maxX
          : (minX + maxX) * 0.5;

    const out = new PixelBuffer(w, h);
    out.cellSize = src.cellSize;

    for (let y = 0; y < h; y++) {
      const dxRow = Math.round((refY - y) * shearX);
      for (let x = 0; x < w; x++) {
        const dyCol = Math.round((x - refX) * shearY);
        let sx = x - dxRow;
        let sy = y - dyCol;
        if (wrap) {
          sx = posMod(sx, w);
          sy = posMod(sy, h);
        } else if (sx < 0 || sx >= w || sy < 0 || sy >= h) {
          continue;
        }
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
