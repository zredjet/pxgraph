import { colorDistSq, colorLuma, darkenColor, lightenColor, saturateColor, shiftHueColor } from "../../graph/color";
import type { Rgba } from "../../graph/types";
import { defineNode, p } from "../define";

export default defineNode({
  type: "pixel.paletteSwap",
  summary: "既存ドット絵や合成結果の色を、厳密な色置換マップ（map）・輝度ランプ割り当て（toRamp）・色相/彩度/明度調整（被弾白フラッシュ含む）で差し替える",
  inputs: {
    in: { doc: "色替えする入力画像" },
  },
  params: {
    map: p.colorMap({
      doc: '色の対応表（例: { "#e43b44": "#38b764", "#b2123b": "#257179" }）。tolerance 以内の一致色を置換する',
    }),
    tolerance: p.int({ default: 6, min: 0, max: 64, hardMin: 0, doc: "map の色一致許容差（チャンネル差）" }),
    toRamp: p.ramp({ doc: "指定すると全不透明画素を輝度順でこのランプへ塗り替える（単色化・石化・凍結・モノクロ化に便利）" }),
    hueShift: p.number({ default: 0, min: -180, max: 180, doc: "色相回転（度）。色違い敵や装備の量産に使う" }),
    saturation: p.number({ default: 1, min: 0, max: 3, hardMin: 0, doc: "彩度倍率（0 でグレースケール）" }),
    flash: p.number({ default: 0, min: -1, max: 1, hardMin: -1, hardMax: 1, doc: "正値で白フラッシュ（被弾演出 0->1）、負値で暗転" }),
    flashColor: p.color({ default: "#ffffff", doc: "flash > 0 時に寄せる色（既定は白、毒なら緑・回復なら水色など）" }),
  },
  example: { in: "sprite", hueShift: 120, flash: { keys: [[0, 0], [0.5, 0.85], [1, 0]] } },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const out = src.clone();
    const w = src.width;
    const h = src.height;
    const entries = ctx.colorMap("map");
    const tol = ctx.int("tolerance");
    const tolSq = tol * tol * 9;
    const toRamp = ctx.ramp("toRamp");
    const hueShift = ctx.number("hueShift");
    const saturation = ctx.number("saturation");
    const flash = ctx.number("flash");
    const flashColor = ctx.color("flashColor") ?? [255, 255, 255, 255];

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        const a = src.rgba[p4 + 3]!;
        if (a === 0) continue;

        let col: Rgba = [src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!, a];

        // 1. 色マップ置換
        if (entries.length > 0) {
          for (const e of entries) {
            if (colorDistSq(col, e.from) <= tolSq) {
              col = [e.to[0], e.to[1], e.to[2], e.to[3] === 255 ? a : e.to[3]];
              break;
            }
          }
        }

        // 2. ランプ塗り替え
        if (toRamp.ramp && toRamp.ramp.colors.length >= 2) {
          const luma = colorLuma(col);
          const ci = Math.min(toRamp.ramp.colors.length - 1, Math.max(0, Math.round(luma * (toRamp.ramp.colors.length - 1))));
          const rc = toRamp.ramp.colors[ci]!;
          col = [rc[0], rc[1], rc[2], a];
          out.rampId[idx] = toRamp.rampId;
        }

        // 3. 色相・彩度
        if (Math.abs(hueShift) > 1e-3) col = shiftHueColor(col, hueShift);
        if (Math.abs(saturation - 1) > 1e-3) col = saturateColor(col, saturation);

        // 4. フラッシュ / 暗転
        if (flash > 1e-3) {
          if (flashColor[0] === 255 && flashColor[1] === 255 && flashColor[2] === 255) {
            col = lightenColor(col, flash);
          } else {
            const k = Math.min(1, flash);
            col = [
              Math.round(col[0] + (flashColor[0] - col[0]) * k),
              Math.round(col[1] + (flashColor[1] - col[1]) * k),
              Math.round(col[2] + (flashColor[2] - col[2]) * k),
              a,
            ];
          }
        } else if (flash < -1e-3) {
          col = darkenColor(col, -flash);
        }

        out.rgba[p4] = col[0];
        out.rgba[p4 + 1] = col[1];
        out.rgba[p4 + 2] = col[2];
        out.rgba[p4 + 3] = col[3];
      }
    }
    return out;
  },
});
