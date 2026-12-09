import type { HeightProfile } from "../../graph/types";
import { PixelBuffer, computeProfileHeight, distToSegment, pickRampTone, pointInPolygon } from "../../render/buffer";
import { defineNode, p } from "../define";

const PROFILES: readonly HeightProfile[] = ["bevel", "flat", "dome", "ridge", "cylinderH", "cylinderV"];

export default defineNode({
  type: "draw.polygon",
  summary: "3 点以上の頂点 [x, y] で囲まれた多角形を整数グリッドで塗りつぶす。宝石・剣先・屋根・マント・岩・盾・結晶に使う",
  inputs: {},
  params: {
    points: p.points({
      default: [
        [8, 2],
        [13, 6],
        [11, 13],
        [5, 13],
        [3, 6],
      ],
      doc: "頂点 [x, y] の配列（3 点以上。各座標に式を書ける）",
    }),
    color: p.color({ default: "#ffffff", doc: "塗り色（ramp 未指定時に使用）" }),
    ramp: p.ramp({ doc: "パレットランプ参照（例: \"@gem\"）。指定すると pixel.shade で陰影が付く" }),
    tone: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "ramp 指定時の初期明度位置" }),
    profile: p.enum({ default: "bevel", options: PROFILES, doc: "高さ形状。bevel は多面体/結晶向け、dome は丸み、ridge は中央稜線" }),
    bevelPx: p.int({ default: 2, min: 1, max: 16, hardMin: 1, doc: "profile=bevel 時の斜面の幅（px）" }),
    height: p.int({ default: 190, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "基準の高さ（1〜255）" }),
    wrap: p.bool({ default: false, doc: "true にするとキャンバス端を折り返す" }),
  },
  example: {
    points: [
      [8, 2],
      [13, 6],
      [11, 13],
      [5, 13],
      [3, 6],
    ],
    ramp: "@gem",
    profile: "bevel",
  },
  execute(ctx) {
    const buf = new PixelBuffer(ctx.canvas.width, ctx.canvas.height);
    const pts = ctx.points("points");
    if (pts.length < 3) return buf;

    const rampVal = ctx.ramp("ramp");
    const tone = ctx.number("tone");
    const fillColor = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : (ctx.color("color") ?? [255, 255, 255, 255]);
    if (fillColor[3] === 0) return buf;

    const profile = ctx.enumVal("profile") as HeightProfile;
    const bevelPx = ctx.int("bevelPx");
    const baseHeight = ctx.int("height");
    const wrap = ctx.bool("wrap");

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of pts) {
      minX = Math.min(minX, Math.floor(pt.x));
      maxX = Math.max(maxX, Math.ceil(pt.x));
      minY = Math.min(minY, Math.floor(pt.y));
      maxY = Math.max(maxY, Math.ceil(pt.y));
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const rx = Math.max(0.5, (maxX - minX + 1) / 2);
    const ry = Math.max(0.5, (maxY - minY + 1) / 2);

    // 内包集合をマークし、さらに外周ブレゼンハム線を含めて細い先端の欠けを防ぐ
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw <= 0 || bh <= 0) return buf;
    const mask = new Uint8Array(bw * bh);

    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        if (pointInPolygon(px + 0.01, py + 0.01, pts)) {
          mask[(py - minY) * bw + (px - minX)] = 1;
        }
      }
    }
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      buf.drawBresenhamLine(a.x, a.y, b.x, b.y, (px, py) => {
        if (px >= minX && px <= maxX && py >= minY && py <= maxY) {
          mask[(py - minY) * bw + (px - minX)] = 1;
        }
      });
    }

    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        if (mask[(py - minY) * bw + (px - minX)] !== 1) continue;
        let minEdgeDist = Infinity;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i]!;
          const b = pts[(i + 1) % pts.length]!;
          const d = distToSegment(px, py, a.x, a.y, b.x, b.y).dist;
          if (d < minEdgeDist) minEdgeDist = d;
        }
        const nx = (px - cx) / rx;
        const ny = (py - cy) / ry;
        const hv = computeProfileHeight(profile, nx, ny, minEdgeDist, bevelPx, baseHeight);
        buf.setPixel(px, py, fillColor, rampVal.rampId, hv, 1, wrap);
      }
    }
    return buf;
  },
});
