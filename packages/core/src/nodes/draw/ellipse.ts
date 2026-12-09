import type { HeightProfile } from "../../graph/types";
import { PixelBuffer, computeProfileHeight, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const PROFILES: readonly HeightProfile[] = ["dome", "flat", "bevel", "ridge", "cylinderH", "cylinderV"];

export default defineNode({
  type: "draw.ellipse",
  summary: "バウンディングボックス [x, y, w, h] で対称なドット絵の円・楕円を描く。偶数幅でも中央ズレしない。スライムの体・頭・ポーション瓶・盾・宝石に使う",
  inputs: {},
  params: {
    x: p.int({ default: 2, doc: "外接矩形の左上 X 座標（px）" }),
    y: p.int({ default: 2, doc: "外接矩形の左上 Y 座標（px）" }),
    w: p.int({ default: 12, hardMin: 0, doc: "横幅（px）。偶数・奇数どちらも左右対称に描かれる" }),
    h: p.int({ default: 12, hardMin: 0, doc: "縦幅（px）。偶数・奇数どちらも上下対称に描かれる" }),
    taperTop: p.number({ default: 0, min: -0.8, max: 0.8, hardMin: -0.9, hardMax: 0.9, doc: "上側の先細り率（0=標準楕円、0.3〜0.6=スライム・しずく・炎、負値=逆しずく）" }),
    flatBottom: p.number({ default: 0, min: 0, max: 0.5, hardMin: 0, hardMax: 0.8, doc: "底面の平らさ（0=丸底、0.2〜0.35=接地したスライムやドーム底）" }),
    hollow: p.bool({ default: false, doc: "true にすると 1px の中抜きリング（輪郭線のみ）になる" }),
    color: p.color({ default: "#ffffff", doc: "塗り色（ramp 未指定時に使用。pixel.shade の対象外）" }),
    ramp: p.ramp({ doc: "パレットランプ参照（例: \"@slime\"）。指定すると pixel.shade で立体陰影が付く" }),
    tone: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "ramp 指定時の初期明度位置（0=最暗、1=最明）" }),
    profile: p.enum({ default: "dome", options: PROFILES, doc: "pixel.shade 用の高さ形状。既定の dome で自然な球体・しずくの丸みになる" }),
    bevelPx: p.int({ default: 2, min: 1, max: 16, hardMin: 1, doc: "profile=bevel 時の斜面の幅（px）" }),
    height: p.int({ default: 200, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "基準の高さ（1〜255）" }),
    wrap: p.bool({ default: false, doc: "true にするとキャンバス端を反対側へ折り返す" }),
  },
  example: { x: 4, y: 8, w: 16, h: 12, ramp: "@slime", profile: "dome" },
  execute(ctx) {
    const buf = new PixelBuffer(ctx.canvas.width, ctx.canvas.height);
    const x0 = ctx.int("x");
    const y0 = ctx.int("y");
    const w = ctx.int("w");
    const h = ctx.int("h");
    if (w <= 0 || h <= 0) return buf;

    const hollow = ctx.bool("hollow");
    const taperTop = ctx.number("taperTop");
    const flatBottom = ctx.number("flatBottom");
    const rampVal = ctx.ramp("ramp");
    const tone = ctx.number("tone");
    const fillColor = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : (ctx.color("color") ?? [255, 255, 255, 255]);
    if (fillColor[3] === 0) return buf;

    const profile = ctx.enumVal("profile") as HeightProfile;
    const bevelPx = ctx.int("bevelPx");
    const baseHeight = ctx.int("height");
    const wrap = ctx.bool("wrap");

    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    const rx = w / 2;
    const ry = h / 2;

    const inEllipse = (lx: number, ly: number): boolean => {
      if (lx < 0 || lx >= w || ly < 0 || ly >= h) return false;
      const ny = (ly - cy) / ry;
      // taperTop > 0 で上部(ny < 0)を細め、下部を少しふっくらさせる
      const taperScale = taperTop === 0 ? 1 : Math.max(0.12, 1 + taperTop * ny * 0.75);
      // flatBottom > 0 で底付近の横幅の丸まりを緩やかにして接地底にする
      const effNy = flatBottom > 0 && ny > 1 - flatBottom * 2 ? (ny - (1 - flatBottom * 2)) * 0.45 + (1 - flatBottom * 2) * 0.55 : ny;
      const dx = (lx - cx) / (rx * taperScale);
      const dy = effNy;
      return dx * dx + dy * dy <= 1.0;
    };

    for (let ly = 0; ly < h; ly++) {
      for (let lx = 0; lx < w; lx++) {
        if (!inEllipse(lx, ly)) continue;
        if (hollow) {
          const isEdge =
            !inEllipse(lx - 1, ly) ||
            !inEllipse(lx + 1, ly) ||
            !inEllipse(lx, ly - 1) ||
            !inEllipse(lx, ly + 1);
          if (!isEdge) continue;
        }
        const nx = (lx - cx) / rx;
        const ny = (ly - cy) / ry;
        const r = Math.hypot(nx, ny);
        const edgeDistPx = Math.max(0, (1 - r) * Math.min(rx, ry));
        const hv = computeProfileHeight(profile, nx, ny, edgeDistPx, bevelPx, baseHeight);
        buf.setPixel(x0 + lx, y0 + ly, fillColor, rampVal.rampId, hv, 1, wrap);
      }
    }
    return buf;
  },
});
