import type { HeightProfile } from "../../graph/types";
import { PixelBuffer, computeProfileHeight, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const PROFILES: readonly HeightProfile[] = ["flat", "bevel", "dome", "ridge", "cylinderH", "cylinderV"];

export default defineNode({
  type: "draw.rect",
  summary: "整数ピクセルの矩形を描く。角丸（radius）・枠線（stroke）・高さプロファイル（profile）に対応。箱・剣の鍔・体・ブロック・UI 枠に使う",
  inputs: {},
  params: {
    x: p.int({ default: 2, doc: "左上の X 座標（px）" }),
    y: p.int({ default: 2, doc: "左上の Y 座標（px）" }),
    w: p.int({ default: 8, hardMin: 0, doc: "幅（px）。0 のときは何も描かない" }),
    h: p.int({ default: 8, hardMin: 0, doc: "高さ（px）。0 のときは何も描かない" }),
    radius: p.int({ default: 0, min: 0, max: 16, hardMin: 0, doc: "角丸の切り落とし半径（px）。1 で 4 隅の 1px を落とす" }),
    color: p.color({ default: "#ffffff", doc: "塗り色（ramp 未指定時に使用。pixel.shade の対象外）" }),
    ramp: p.ramp({ doc: "パレットランプ参照（例: \"@steel\"）。指定すると pixel.shade でこのランプの陰影が付く" }),
    tone: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "ramp 指定時の初期明度位置（0=最暗、1=最明）" }),
    stroke: p.color({ default: "", optional: true, doc: "枠線の色（省略すると枠線なし。明示色として塗られる）" }),
    strokeWidth: p.int({ default: 1, min: 1, max: 4, hardMin: 1, doc: "枠線の太さ（px）" }),
    profile: p.enum({ default: "bevel", options: PROFILES, doc: "pixel.shade 用の高さ形状。bevel は角落とし、dome は丸み、flat は均一" }),
    bevelPx: p.int({ default: 2, min: 1, max: 16, hardMin: 1, doc: "profile=bevel 時の斜面の幅（px）" }),
    height: p.int({ default: 180, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "基準の高さ（1〜255）。高いパーツが上に乗る" }),
    wrap: p.bool({ default: false, doc: "true にするとキャンバス端からはみ出た部分を反対側へ折り返す（タイル向け）" }),
  },
  example: { x: 3, y: 4, w: 10, h: 6, radius: 1, ramp: "@gold", profile: "bevel" },
  execute(ctx) {
    const buf = new PixelBuffer(ctx.canvas.width, ctx.canvas.height);
    const x0 = ctx.int("x");
    const y0 = ctx.int("y");
    const w = ctx.int("w");
    const h = ctx.int("h");
    if (w <= 0 || h <= 0) return buf;

    const r = Math.min(ctx.int("radius"), Math.floor(Math.min(w, h) / 2));
    const rampVal = ctx.ramp("ramp");
    const tone = ctx.number("tone");
    const fillColor = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : (ctx.color("color") ?? [255, 255, 255, 255]);
    const strokeColor = ctx.color("stroke");
    const strokeW = ctx.int("strokeWidth");
    const profile = ctx.enumVal("profile") as HeightProfile;
    const bevelPx = ctx.int("bevelPx");
    const baseHeight = ctx.int("height");
    const wrap = ctx.bool("wrap");

    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    const rx = Math.max(0.5, w / 2);
    const ry = Math.max(0.5, h / 2);

    const inside = (lx: number, ly: number): boolean => {
      if (lx < 0 || lx >= w || ly < 0 || ly >= h) return false;
      if (r <= 0) return true;
      // 4 隅の角丸判定（r=1 ならちょうど四隅の 1px を欠く）
      if (r === 1) {
        if ((lx === 0 || lx === w - 1) && (ly === 0 || ly === h - 1)) return false;
        return true;
      }
      const dx = lx < r ? r - 0.5 - lx : lx >= w - r ? lx - (w - r - 0.5) : 0;
      const dy = ly < r ? r - 0.5 - ly : ly >= h - r ? ly - (h - r - 0.5) : 0;
      if (dx > 0 && dy > 0) {
        return dx * dx + dy * dy <= r * r;
      }
      return true;
    };

    for (let ly = 0; ly < h; ly++) {
      for (let lx = 0; lx < w; lx++) {
        if (!inside(lx, ly)) continue;
        const distEdge = Math.min(lx, w - 1 - lx, ly, h - 1 - ly);
        let isStroke = false;
        if (strokeColor && strokeColor[3] > 0) {
          if (distEdge < strokeW) {
            isStroke = true;
          } else if (r > 0) {
            // 角丸の内縁も枠線として検出
            for (let oy = -strokeW; oy <= strokeW && !isStroke; oy++) {
              for (let ox = -strokeW; ox <= strokeW && !isStroke; ox++) {
                if (Math.abs(ox) + Math.abs(oy) <= strokeW && !inside(lx + ox, ly + oy)) {
                  isStroke = true;
                }
              }
            }
          }
        }
        const nx = (lx - cx) / rx;
        const ny = (ly - cy) / ry;
        const hv = computeProfileHeight(profile, nx, ny, distEdge, bevelPx, baseHeight);
        if (isStroke && strokeColor) {
          buf.setPixel(x0 + lx, y0 + ly, strokeColor, 0, hv, 1, wrap);
        } else if (fillColor[3] > 0) {
          buf.setPixel(x0 + lx, y0 + ly, fillColor, rampVal.rampId, hv, 1, wrap);
        }
      }
    }
    return buf;
  },
});
