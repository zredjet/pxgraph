import { lightenColor, mixColor } from "../../graph/color";
import type { Rgba } from "../../graph/types";
import { defineNode, p } from "../define";

export default defineNode({
  type: "pixel.inline",
  summary: "シルエットの内側エッジのうち光源側（既定は左上）に 1px のハイライトリム（インライン）を入れる。金属・宝石・ガラス・鎧の縁の輝きに使う",
  inputs: {
    in: { doc: "内側ハイライトを入れる入力画像（pixel.outline の前に置くと輪郭の内側へ綺麗に入る）" },
  },
  params: {
    light: p.vec2({ default: [-1, -1], doc: "ハイライトを入れる光源方向 [lx, ly]" }),
    mode: p.enum({
      default: "rampStep",
      options: ["rampStep", "lighten", "solid"],
      doc: "rampStep は元のランプ内で 1 段明るい色へ上げる、lighten は元色を明るくする、solid は指定 color で塗る",
    }),
    color: p.color({ default: "#ffffff", doc: "mode=solid 時の色、または mode=lighten のブレンド先" }),
    amount: p.number({ default: 0.45, min: 0.05, max: 1, hardMin: 0, hardMax: 1, doc: "mode=lighten 時の明るさ上げ量" }),
  },
  example: { in: "shaded", light: [-1, -1], mode: "rampStep" },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const out = src.clone();
    const w = src.width;
    const h = src.height;
    const [lx, ly] = ctx.vec2("light");
    const mode = ctx.enumVal("mode");
    const solidCol = ctx.color("color") ?? [255, 255, 255, 255];
    const amount = ctx.number("amount");

    const stepX = Math.sign(lx);
    const stepY = Math.sign(ly);
    const isTrans = (x: number, y: number): boolean =>
      x < 0 || x >= w || y < 0 || y >= h || src.rgba[(y * w + x) * 4 + 3]! === 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        const a = src.rgba[p4 + 3]!;
        if (a === 0) continue;

        const litEdge =
          (stepX !== 0 && isTrans(x + stepX, y)) ||
          (stepY !== 0 && isTrans(x, y + stepY));
        if (!litEdge) continue;

        const orig: Rgba = [src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!, a];
        let nextCol: Rgba = orig;
        if (mode === "solid") {
          nextCol = [solidCol[0], solidCol[1], solidCol[2], a];
        } else if (mode === "lighten") {
          nextCol = mixColor(lightenColor(orig, amount), [solidCol[0], solidCol[1], solidCol[2], a], amount * 0.35);
        } else {
          // rampStep
          const rId = src.rampId[idx]!;
          const ramp = rId > 0 ? ctx.palette.rampsById[rId] : undefined;
          if (ramp && ramp.colors.length >= 2) {
            let bestIdx = 0;
            let bestD = Infinity;
            for (let i = 0; i < ramp.colors.length; i++) {
              const rc = ramp.colors[i]!;
              const d = Math.abs(rc[0] - orig[0]) + Math.abs(rc[1] - orig[1]) + Math.abs(rc[2] - orig[2]);
              if (d < bestD) {
                bestD = d;
                bestIdx = i;
              }
            }
            const up = ramp.colors[Math.min(ramp.colors.length - 1, bestIdx + 1)]!;
            nextCol = [up[0], up[1], up[2], a];
          } else {
            nextCol = lightenColor(orig, amount);
          }
        }
        out.rgba[p4] = nextCol[0];
        out.rgba[p4 + 1] = nextCol[1];
        out.rgba[p4 + 2] = nextCol[2];
      }
    }
    return out;
  },
});
