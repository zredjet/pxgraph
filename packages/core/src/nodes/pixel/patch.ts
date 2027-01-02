import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "pixel.patch",
  summary: "指定した座標 [x, y] の画素を 1px 単位で上書きまたは消去する。確認シートの座標グリッドを見て細部を仕上げるときや、GUI の軽量 1px 補正に使う",
  inputs: {
    in: { doc: "ベース画像（省略すると透明キャンバスから開始）", optional: true },
  },
  params: {
    pixels: p.pixels({
      doc: '全フレーム共通の 1px 補正リスト。[[x, y, "#ffffff"], [7, 4, "@gem[3]"], [3, 2, null]]（null または "transparent" で消去）',
    }),
    perFrame: p.perFramePixels({
      doc: 'フレーム番号ごとの 1px 補正辞書（例: { "2": [[10, 8, "#ffffff"]] }）。アニメーションの特定コマだけ直したいときに使う',
    }),
    wrap: p.bool({ default: false, doc: "true にすると範囲外座標を折り返す" }),
  },
  example: { in: "lined", pixels: [[6, 5, "#ffffff"], [7, 4, "@gem[3]"]] },
  execute(ctx) {
    const src = ctx.input("in");
    const out = src ? src.clone() : new PixelBuffer(ctx.canvas.width, ctx.canvas.height);
    const wrap = ctx.bool("wrap");

    for (const item of ctx.pixels("pixels")) {
      if (item.color === null || item.color[3] === 0) {
        out.clearPixel(item.x, item.y, wrap);
      } else {
        out.setPixel(item.x, item.y, item.color, item.rampId, 200, 1, wrap);
        if (out.rampStep && item.x >= 0 && item.x < out.width && item.y >= 0 && item.y < out.height) {
          out.rampStep[item.y * out.width + item.x] = 0;
        }
      }
    }

    const perFrame = ctx.perFramePixels("perFrame");
    const frameItems = perFrame.get(ctx.evalCtx.frame);
    if (frameItems) {
      for (const spec of frameItems) {
        const x = Math.round(spec.x(ctx.evalCtx));
        const y = Math.round(spec.y(ctx.evalCtx));
        const col = spec.color(ctx.evalCtx);
        if (col === null || col[3] === 0) {
          out.clearPixel(x, y, wrap);
        } else {
          out.setPixel(x, y, col, spec.rampId, 200, 1, wrap);
          if (out.rampStep && x >= 0 && x < out.width && y >= 0 && y < out.height) {
            out.rampStep[y * out.width + x] = 0;
          }
        }
      }
    }

    return out;
  },
});
