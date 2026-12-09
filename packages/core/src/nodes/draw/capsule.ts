import type { HeightProfile } from "../../graph/types";
import { PixelBuffer, distToSegment, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const PROFILES: readonly HeightProfile[] = ["dome", "ridge", "bevel", "flat", "cylinderH", "cylinderV"];

export default defineNode({
  type: "draw.capsule",
  summary: "始点半径 rStart と終点半径 rEnd を持つ丸端テーパーカプセルを描く。手足・棍棒・幹・尻尾・首・触手に使う",
  inputs: {},
  params: {
    from: p.vec2({ default: [6, 12], doc: "始点 [x, y]（px）" }),
    to: p.vec2({ default: [10, 4], doc: "終点 [x, y]（px）" }),
    rStart: p.number({ default: 2.5, min: 0.5, max: 16, hardMin: 0.4, doc: "始点側の半径（px）" }),
    rEnd: p.number({ default: 1.5, min: 0.5, max: 16, hardMin: 0.4, doc: "終点側の半径（px）" }),
    color: p.color({ default: "#ffffff", doc: "塗り色（ramp 未指定時に使用）" }),
    ramp: p.ramp({ doc: "パレットランプ参照。指定すると pixel.shade の対象になる" }),
    tone: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "ramp 指定時の初期明度位置" }),
    profile: p.enum({ default: "dome", options: PROFILES, doc: "高さ形状。dome で丸い手足・幹、ridge で鋭い角や刃" }),
    height: p.int({ default: 190, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "基準の高さ（1〜255）" }),
    wrap: p.bool({ default: false, doc: "true にするとキャンバス端を折り返す" }),
  },
  example: { from: [8, 13], to: [8, 4], rStart: 2.5, rEnd: 1.5, ramp: "@wood", profile: "dome" },
  execute(ctx) {
    const buf = new PixelBuffer(ctx.canvas.width, ctx.canvas.height);
    const [x0, y0] = ctx.vec2("from");
    const [x1, y1] = ctx.vec2("to");
    const r0 = ctx.number("rStart");
    const r1 = ctx.number("rEnd");
    const rampVal = ctx.ramp("ramp");
    const tone = ctx.number("tone");
    const fillColor = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : (ctx.color("color") ?? [255, 255, 255, 255]);
    if (fillColor[3] === 0) return buf;
    const profile = ctx.enumVal("profile") as HeightProfile;
    const baseHeight = ctx.int("height");
    const wrap = ctx.bool("wrap");

    const maxR = Math.max(r0, r1);
    const minX = Math.floor(Math.min(x0, x1) - maxR - 1);
    const maxX = Math.ceil(Math.max(x0, x1) + maxR + 1);
    const minY = Math.floor(Math.min(y0, y1) - maxR - 1);
    const maxY = Math.ceil(Math.max(y0, y1) + maxR + 1);

    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const res = distToSegment(px, py, x0, y0, x1, y1);
        const r = r0 + (r1 - r0) * res.t;
        if (res.dist > r - 0.1) continue;
        const normD = Math.min(1, res.dist / Math.max(0.5, r));
        let hv = baseHeight;
        if (profile === "dome" || profile === "cylinderH" || profile === "cylinderV") {
          hv = Math.round(baseHeight * (0.2 + 0.8 * Math.sqrt(Math.max(0, 1 - normD * normD))));
        } else if (profile === "ridge") {
          hv = Math.round(baseHeight * (0.18 + 0.82 * (1 - normD)));
        } else if (profile === "bevel") {
          hv = Math.round(baseHeight * (0.3 + 0.7 * Math.min(1, (1 - normD) * 2)));
        }
        buf.setPixel(px, py, fillColor, rampVal.rampId, hv, 1, wrap);
      }
    }
    return buf;
  },
});
