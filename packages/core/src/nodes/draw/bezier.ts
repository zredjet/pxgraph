import type { HeightProfile } from "../../graph/types";
import { PixelBuffer, distToSegment, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const PROFILES: readonly HeightProfile[] = ["ridge", "dome", "flat", "bevel", "cylinderH", "cylinderV"];

export default defineNode({
  type: "draw.bezier",
  summary: "2 次ベジェ曲線（p0-p1-p2）をピクセルパーフェクト 1px または太さ・先細り付きで描く。尻尾・角・鎌の刃・つる草・マント・髪の毛束に使う",
  inputs: {},
  params: {
    p0: p.vec2({ default: [2, 13], doc: "始点 [x, y]（px）" }),
    p1: p.vec2({ default: [6, 2], doc: "制御点 [x, y]（px）" }),
    p2: p.vec2({ default: [13, 5], doc: "終点 [x, y]（px）" }),
    width: p.int({ default: 1, min: 1, max: 12, hardMin: 1, doc: "始点の太さ（px）" }),
    widthEnd: p.int({ default: 0, min: 0, max: 12, hardMin: 0, doc: "終点の太さ（px）。0 のときは width と同じ" }),
    color: p.color({ default: "#ffffff", doc: "塗り色（ramp 未指定時に使用）" }),
    ramp: p.ramp({ doc: "パレットランプ参照。指定すると pixel.shade の対象になる" }),
    tone: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "ramp 指定時の初期明度位置" }),
    profile: p.enum({ default: "ridge", options: PROFILES, doc: "高さ形状" }),
    height: p.int({ default: 190, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "基準の高さ（1〜255）" }),
    wrap: p.bool({ default: false, doc: "true にするとキャンバス端を折り返す" }),
  },
  example: { p0: [3, 13], p1: [5, 3], p2: [13, 4], width: 3, widthEnd: 1, ramp: "@steel", profile: "ridge" },
  execute(ctx) {
    const buf = new PixelBuffer(ctx.canvas.width, ctx.canvas.height);
    const [x0, y0] = ctx.vec2("p0");
    const [x1, y1] = ctx.vec2("p1");
    const [x2, y2] = ctx.vec2("p2");
    const width = ctx.int("width");
    const wEndRaw = ctx.int("widthEnd");
    const widthEnd = wEndRaw > 0 ? wEndRaw : width;
    const rampVal = ctx.ramp("ramp");
    const tone = ctx.number("tone");
    const fillColor = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : (ctx.color("color") ?? [255, 255, 255, 255]);
    if (fillColor[3] === 0) return buf;
    const profile = ctx.enumVal("profile") as HeightProfile;
    const baseHeight = ctx.int("height");
    const wrap = ctx.bool("wrap");

    const estLen = Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(8, Math.min(256, Math.ceil(estLen * 2)));
    const pts: Array<[number, number, number]> = [];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const inv = 1 - u;
      const px = inv * inv * x0 + 2 * inv * u * x1 + u * u * x2;
      const py = inv * inv * y0 + 2 * inv * u * y1 + u * u * y2;
      pts.push([px, py, u]);
    }

    if (width <= 1 && widthEnd <= 1) {
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, ay] = pts[i]!;
        const [bx, by] = pts[i + 1]!;
        buf.drawBresenhamLine(ax, ay, bx, by, (px, py) => {
          buf.setPixel(px, py, fillColor, rampVal.rampId, baseHeight, 1, wrap);
        });
      }
      return buf;
    }

    const maxR = Math.max(width, widthEnd) / 2;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [px, py] of pts) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const ix0 = Math.floor(minX - maxR - 1);
    const ix1 = Math.ceil(maxX + maxR + 1);
    const iy0 = Math.floor(minY - maxR - 1);
    const iy1 = Math.ceil(maxY + maxR + 1);

    for (let py = iy0; py <= iy1; py++) {
      for (let px = ix0; px <= ix1; px++) {
        let bestDist = Infinity;
        let bestU = 0;
        for (let i = 0; i < pts.length - 1; i++) {
          const [ax, ay, ua] = pts[i]!;
          const [bx, by, ub] = pts[i + 1]!;
          const res = distToSegment(px, py, ax, ay, bx, by);
          if (res.dist < bestDist) {
            bestDist = res.dist;
            bestU = ua + (ub - ua) * res.t;
          }
        }
        const localR = (width + (widthEnd - width) * bestU) / 2;
        if (bestDist > localR - 0.15) continue;
        const normD = Math.min(1, bestDist / Math.max(0.5, localR));
        let hv = baseHeight;
        if (profile === "ridge") hv = Math.round(baseHeight * (0.18 + 0.82 * (1 - normD)));
        else if (profile === "dome" || profile === "cylinderH" || profile === "cylinderV") {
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
