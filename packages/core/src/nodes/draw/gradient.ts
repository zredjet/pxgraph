import type { Rgba } from "../../graph/types";
import { BAYER_2X2, BAYER_4X4, PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "draw.gradient",
  summary:
    "パレットランプと秩序ディザ（Bayer / 市松）によるドット絵グラデーションを描く。空・夕焼け・オーラ・水面深さ・背景パネルのベースに使う",
  inputs: {},
  params: {
    mode: p.enum({
      default: "linear",
      options: ["linear", "radial", "diamond"],
      doc: "グラデーション形状（linear=直線 / radial=円形放射 / diamond=ひし形放射）",
    }),
    from: p.vec2({ default: [0, 0], doc: "開始座標 [x, y]（radial/diamond では中心座標）" }),
    to: p.vec2({ default: [0, 32], doc: "終了座標 [x, y]（radial/diamond では外縁座標）" }),
    ramp: p.ramp({ doc: 'パレットランプ参照（例: "@sky"）。指定するとランプの各色をディザで滑らかに繋ぐ' }),
    colorA: p.color({ default: "#262b44", doc: "ramp 未指定時の開始色" }),
    colorB: p.color({ default: "#feae34", doc: "ramp 未指定時の終了色" }),
    steps: p.int({
      default: 4,
      min: 2,
      max: 16,
      hardMin: 2,
      hardMax: 32,
      doc: "ramp 未指定時の色段階数",
    }),
    dither: p.enum({
      default: "bayer4",
      options: ["none", "checker", "bayer2", "bayer4"],
      doc: "色境界に掛けるドット絵ディザ（bayer4 は滑らか、checker はレトロ 16-bit 風）",
    }),
    ditherSpread: p.number({
      default: 0.7,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "ディザ帯の幅（0〜1）",
    }),
    height: p.int({ default: 128, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "高さ値（1〜255）" }),
    reverse: p.bool({ default: false, doc: "true にするとグラデーション方向を反転する" }),
  },
  example: {
    mode: "linear",
    from: [0, 0],
    to: [0, 32],
    ramp: "@sky",
    dither: "bayer4",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const mode = ctx.enumVal("mode") as "linear" | "radial" | "diamond";
    const [fx, fy] = ctx.vec2("from");
    const [tx, ty] = ctx.vec2("to");
    const rampVal = ctx.ramp("ramp");
    const colA = ctx.color("colorA") ?? ([38, 43, 68, 255] as const);
    const colB = ctx.color("colorB") ?? ([254, 174, 52, 255] as const);
    const steps = ctx.int("steps");
    const dither = ctx.enumVal("dither") as "none" | "checker" | "bayer2" | "bayer4";
    const spread = ctx.number("ditherSpread");
    const baseHeight = ctx.int("height");
    const reverse = ctx.bool("reverse");

    const colors: readonly Rgba[] =
      rampVal.ramp && rampVal.ramp.colors.length > 0
        ? rampVal.ramp.colors
        : Array.from({ length: steps }, (_, i): Rgba => {
            const u = steps === 1 ? 0 : i / (steps - 1);
            return [
              Math.round(colA[0] + (colB[0] - colA[0]) * u),
              Math.round(colA[1] + (colB[1] - colA[1]) * u),
              Math.round(colA[2] + (colB[2] - colA[2]) * u),
              Math.round(colA[3] + (colB[3] - colA[3]) * u),
            ];
          });

    const dx = tx - fx;
    const dy = ty - fy;
    const lenSq = dx * dx + dy * dy;
    const rad = Math.max(1, Math.hypot(dx, dy));
    const maxIdx = Math.max(1, colors.length - 1);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let u: number;
        if (mode === "linear") {
          u = lenSq > 0 ? ((x - fx) * dx + (y - fy) * dy) / lenSq : 0;
        } else if (mode === "radial") {
          u = Math.hypot(x - fx, y - fy) / rad;
        } else {
          u = (Math.abs(x - fx) + Math.abs(y - fy)) / rad;
        }
        u = Math.max(0, Math.min(1, u));
        if (reverse) u = 1 - u;

        let dv = 0;
        if (dither === "checker") {
          dv = (((x + y) & 1) - 0.5) * spread;
        } else if (dither === "bayer2") {
          dv = (BAYER_2X2[((y & 1) << 1) | (x & 1)]! - 0.375) * spread;
        } else if (dither === "bayer4") {
          dv = (BAYER_4X4[((y & 3) << 2) | (x & 3)]! - 0.46875) * spread;
        }

        const scaled = Math.max(0, Math.min(maxIdx, u * maxIdx + dv));
        const ci = Math.min(colors.length - 1, Math.max(0, Math.round(scaled)));
        const col = colors[ci]!;
        if (col[3] === 0) continue;
        // グラデーション自体は確定色なので rampId=0（pixel.shade で潰されない）
        out.setPixel(x, y, col, 0, baseHeight, 1, false);
      }
    }

    return out;
  },
});
