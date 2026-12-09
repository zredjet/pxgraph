import { defineNode, p } from "../define";

export default defineNode({
  type: "pixel.cleanup",
  summary: "周囲 8 近傍から孤立した 1px ノイズドットや、外周輪郭の L 字二重角（doubles）を自動で綺麗に整理する",
  inputs: {
    in: { doc: "整理する入力画像" },
  },
  params: {
    removeOrphans: p.bool({ default: true, doc: "true にすると周囲 8 近傍すべてが透明な孤立 1px ドットを消去する" }),
    cleanDoubles: p.bool({ default: true, doc: "true にすると外周輪郭の不要な L 字二重角を削る" }),
  },
  example: { in: "rotated", removeOrphans: true, cleanDoubles: true },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const out = src.clone();
    const w = out.width;
    const h = out.height;
    const removeOrphans = ctx.bool("removeOrphans");
    const cleanDoubles = ctx.bool("cleanDoubles");

    const isOpaque = (buf: Uint8Array, x: number, y: number): boolean =>
      x >= 0 && x < w && y >= 0 && y < h && buf[(y * w + x) * 4 + 3]! > 0;

    if (removeOrphans) {
      const snap = new Uint8Array(out.rgba);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (!isOpaque(snap, x, y)) continue;
          let n8 = 0;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              if (ox === 0 && oy === 0) continue;
              if (isOpaque(snap, x + ox, y + oy)) n8++;
            }
          }
          if (n8 === 0) out.clearPixel(x, y);
        }
      }
    }

    if (cleanDoubles) {
      const snap = new Uint8Array(out.rgba);
      const border = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (!isOpaque(snap, x, y)) continue;
          if (!isOpaque(snap, x - 1, y) || !isOpaque(snap, x + 1, y) || !isOpaque(snap, x, y - 1) || !isOpaque(snap, x, y + 1)) {
            border[y * w + x] = 1;
          }
        }
      }
      const isInterior = (x: number, y: number): boolean =>
        x >= 0 && x < w && y >= 0 && y < h && isOpaque(snap, x, y) && border[y * w + x] === 0;
      const isBorder = (x: number, y: number): boolean =>
        x >= 0 && x < w && y >= 0 && y < h && border[y * w + x] === 1;

      const pairs: readonly [[number, number], [number, number], [number, number]][] = [
        [[1, 0], [0, 1], [1, 1]],
        [[-1, 0], [0, 1], [-1, 1]],
        [[1, 0], [0, -1], [1, -1]],
        [[-1, 0], [0, -1], [-1, -1]],
      ];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (border[y * w + x] !== 1) continue;
          if (isInterior(x - 1, y) || isInterior(x + 1, y) || isInterior(x, y - 1) || isInterior(x, y + 1)) continue;
          for (const [[ax, ay], [bx, by], [cx, cy]] of pairs) {
            if (isBorder(x + ax, y + ay) && isBorder(x + bx, y + by) && isInterior(x + cx, y + cy)) {
              out.clearPixel(x, y);
              break;
            }
          }
        }
      }
    }

    return out;
  },
});
