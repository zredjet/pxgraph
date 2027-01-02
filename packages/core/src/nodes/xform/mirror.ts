import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "xform.mirror",
  summary: "片側だけ描いた絵を左右・上下に対称コピーする。正面キャラ・鎧・盾・宝石・剣など左右対称のドット絵を半分の手間で正確に作れる",
  inputs: {
    in: { doc: "対称コピーする入力画像" },
  },
  params: {
    axis: p.enum({
      default: "x",
      options: ["x", "y", "both", "diag1", "diag2"],
      doc: "対称軸。x は左右、y は上下、both は 4 象限、diag1 は左上-右下対角（y=x）、diag2 は右上-左下対角（斜め剣・槍向け）",
    }),
    source: p.enum({
      default: "leftTop",
      options: ["leftTop", "rightBottom"],
      doc: "どちら側を反対側へコピーするか。leftTop は左->右 / 上->下（diag は上側）、rightBottom は逆側",
    }),
    center: p.vec2({
      default: [-1, -1],
      doc: "対称軸の中心 [cx, cy]（px）。[-1, -1] はキャンバス中央。diag1 は (x-cx, y-cy) <-> (y-cy, x-cx)、diag2 は (x, y) -> (cx+cy-y, cx+cy-x) で反転する",
    }),
  },
  example: { in: "halfShield", axis: "x", source: "leftTop" },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const axis = ctx.enumVal("axis");
    const source = ctx.enumVal("source");
    const [cxRaw, cyRaw] = ctx.vec2("center");
    const cx = cxRaw < 0 ? (w - 1) / 2 : cxRaw;
    const cy = cyRaw < 0 ? (h - 1) / 2 : cyRaw;

    const copyPixel = (from: PixelBuffer, out: PixelBuffer, sx: number, sy: number, dx: number, dy: number) => {
      if (dx < 0 || dx >= w || dy < 0 || dy >= h) return;
      const sIdx = sy * w + sx;
      const dIdx = dy * w + dx;
      const sp = sIdx * 4;
      const dp = dIdx * 4;
      out.rgba[dp] = from.rgba[sp]!;
      out.rgba[dp + 1] = from.rgba[sp + 1]!;
      out.rgba[dp + 2] = from.rgba[sp + 2]!;
      out.rgba[dp + 3] = from.rgba[sp + 3]!;
      out.rampId[dIdx] = from.rampId[sIdx]!;
      out.heightMap[dIdx] = from.heightMap[sIdx]!;
      out.layerId[dIdx] = from.layerId[sIdx]!;
      out.flags[dIdx] = from.flags[sIdx]!;
      out.emissiveMap[dIdx] = from.emissiveMap[sIdx]!;
      out.specularMap[dIdx] = from.specularMap[sIdx]!;
      out.copySurfaceMetaFrom(from, sIdx, dIdx);
    };

    if (axis === "diag1" || axis === "diag2") {
      const out = src.clone();
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const lx = x - cx;
          const ly = y - cy;
          const isSrc =
            axis === "diag1"
              ? source === "leftTop"
                ? ly <= lx
                : ly >= lx
              : source === "leftTop"
                ? lx + ly <= 0
                : lx + ly >= 0;
          if (!isSrc) continue;
          const mx = axis === "diag1" ? Math.round(cx + ly) : Math.round(cx - ly);
          const my = axis === "diag1" ? Math.round(cy + lx) : Math.round(cy - lx);
          copyPixel(src, out, x, y, mx, my);
        }
      }
      return out;
    }

    const copyBuffer = (from: PixelBuffer, mirrorAxis: "x" | "y"): PixelBuffer => {
      const out = from.clone();
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const isSrcSide =
            mirrorAxis === "x"
              ? source === "leftTop"
                ? x <= cx
                : x >= cx
              : source === "leftTop"
                ? y <= cy
                : y >= cy;
          if (!isSrcSide) continue;
          const mx = mirrorAxis === "x" ? Math.round(2 * cx - x) : x;
          const my = mirrorAxis === "y" ? Math.round(2 * cy - y) : y;
          copyPixel(from, out, x, y, mx, my);
        }
      }
      return out;
    };

    let cur = src;
    if (axis === "x" || axis === "both") cur = copyBuffer(cur, "x");
    if (axis === "y" || axis === "both") cur = copyBuffer(cur, "y");
    return cur;
  },
});
