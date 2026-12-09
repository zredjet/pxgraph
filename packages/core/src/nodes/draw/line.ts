import type { HeightProfile } from "../../graph/types";
import { PixelBuffer, distToSegment, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const PROFILES: readonly HeightProfile[] = ["ridge", "cylinderH", "flat", "bevel", "dome", "cylinderV"];

export default defineNode({
  type: "draw.line",
  summary: "ブレゼンハム 1px 線分または太さ付きカプセル線を描く。剣の刃・柄・手足・杖・斜めパーツに使う。width>=2 で profile=ridge にすると刃の中央に稜線が付く",
  inputs: {},
  params: {
    from: p.vec2({ default: [2, 13], doc: "始点 [x, y]（整数 px）" }),
    to: p.vec2({ default: [13, 2], doc: "終点 [x, y]（整数 px）" }),
    width: p.int({ default: 1, min: 1, max: 16, hardMin: 1, doc: "太さ（px）。1 はブレゼンハム 1px 線、2 以上は丸端または角端の太線" }),
    widthEnd: p.int({ default: 0, min: 0, max: 16, hardMin: 0, doc: "終点側の太さ（px）。0 は始点と同じ太さ。1 以上を指定すると先細り・広がりになる" }),
    cap: p.enum({ default: "round", options: ["round", "flat"], doc: "width>=2 の端点形状。round は丸端、flat は切り落とし" }),
    color: p.color({ default: "#ffffff", doc: "塗り色（ramp 未指定時に使用）" }),
    ramp: p.ramp({ doc: "パレットランプ参照（例: \"@steel\"）。指定すると pixel.shade で陰影が付く" }),
    tone: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "ramp 指定時の初期明度位置" }),
    profile: p.enum({ default: "ridge", options: PROFILES, doc: "高さ形状。ridge は中心軸が最も高い稜線（剣の刃向け）、dome/cylinder は丸み、flat は均一" }),
    height: p.int({ default: 190, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "基準の高さ（1〜255）" }),
    wrap: p.bool({ default: false, doc: "true にするとキャンバス端を折り返す" }),
  },
  example: { from: [4, 11], to: [12, 3], width: 3, ramp: "@steel", profile: "ridge" },
  execute(ctx) {
    const buf = new PixelBuffer(ctx.canvas.width, ctx.canvas.height);
    const [fx, fy] = ctx.vec2("from");
    const [tx, ty] = ctx.vec2("to");
    const width = ctx.int("width");
    const widthEndRaw = ctx.int("widthEnd");
    const widthEnd = widthEndRaw > 0 ? widthEndRaw : width;
    const cap = ctx.enumVal("cap");
    const rampVal = ctx.ramp("ramp");
    const tone = ctx.number("tone");
    const fillColor = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : (ctx.color("color") ?? [255, 255, 255, 255]);
    if (fillColor[3] === 0) return buf;

    const profile = ctx.enumVal("profile") as HeightProfile;
    const baseHeight = ctx.int("height");
    const wrap = ctx.bool("wrap");

    const x0 = Math.round(fx);
    const y0 = Math.round(fy);
    const x1 = Math.round(tx);
    const y1 = Math.round(ty);

    if (width <= 1 && widthEnd <= 1) {
      buf.drawBresenhamLine(x0, y0, x1, y1, (px, py) => {
        buf.setPixel(px, py, fillColor, rampVal.rampId, baseHeight, 1, wrap);
      });
      return buf;
    }

    const maxRadius = Math.max(width, widthEnd) / 2;
    const minX = Math.floor(Math.min(x0, x1) - maxRadius - 1);
    const maxX = Math.ceil(Math.max(x0, x1) + maxRadius + 1);
    const minY = Math.floor(Math.min(y0, y1) - maxRadius - 1);
    const maxY = Math.ceil(Math.max(y0, y1) + maxRadius + 1);
    const vx = x1 - x0;
    const vy = y1 - y0;
    const segLen = Math.hypot(vx, vy);

    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        let dist: number;
        let segT = 0;
        if (cap === "flat" && segLen > 0) {
          const proj = ((px - x0) * vx + (py - y0) * vy) / (segLen * segLen);
          if (proj < 0 || proj > 1) continue;
          segT = proj;
          const cx = x0 + vx * proj;
          const cy = y0 + vy * proj;
          dist = Math.hypot(px - cx, py - cy);
        } else {
          const res = distToSegment(px, py, x0, y0, x1, y1);
          dist = res.dist;
          segT = res.t;
        }
        const localRadius = (width + (widthEnd - width) * segT) / 2;
        if (dist > localRadius - 0.15) continue;
        const normD = Math.min(1, dist / Math.max(0.5, localRadius));
        let hv = baseHeight;
        if (profile === "ridge") {
          hv = Math.round(baseHeight * (0.18 + 0.82 * (1 - normD)));
        } else if (profile === "dome" || profile === "cylinderH" || profile === "cylinderV") {
          hv = Math.round(baseHeight * (0.2 + 0.8 * Math.sqrt(Math.max(0, 1 - normD * normD))));
        } else if (profile === "bevel") {
          hv = Math.round(baseHeight * (0.3 + 0.7 * Math.min(1, (1 - normD) * 2)));
        }
        buf.setPixel(px, py, fillColor, rampVal.rampId, hv, 1, wrap);
      }
    }
    return buf;
  },
});
