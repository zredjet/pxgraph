import { hash01 } from "../../graph/hash";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "draw.metaball",
  summary:
    "複数の球（メタボール）を滑らかな距離場で融合し、有機的なシルエットと自然な 3D 表面高さマップを一括生成する。炎・雲・樹冠・モンスター体幹・スライム・煙に最適",
  inputs: {},
  params: {
    points: p.points({
      default: [
        [12, 18],
        [18, 16],
        [15, 11],
      ],
      doc: "メタボール中心座標 [x, y] の配列（各座標に式を書ける）",
    }),
    radius: p.number({
      default: 6,
      min: 1.5,
      max: 32,
      hardMin: 1,
      hardMax: 64,
      doc: "始点（または共通）のメタボール半径（px）",
    }),
    radiusEnd: p.number({
      default: 0,
      min: 0,
      max: 32,
      hardMin: 0,
      hardMax: 64,
      doc: "終点側の半径（px。0 ならすべて radius と同じ。炎・尻尾・首から胴体などへ自動テーパー可能）",
    }),
    radiusJitter: p.number({
      default: 0,
      min: 0,
      max: 0.6,
      hardMin: 0,
      hardMax: 0.8,
      doc: "各球の半径の決定的ランダム揺らぎ（0〜0.6。雲や樹冠を自然に見せる）",
    }),
    threshold: p.number({
      default: 1.0,
      min: 0.4,
      max: 2.5,
      hardMin: 0.1,
      hardMax: 5.0,
      doc: "融合しきい値（下げると太く強くくっつき、上げると細く締まる）",
    }),
    smoothness: p.number({
      default: 2.0,
      min: 1.2,
      max: 3.5,
      hardMin: 1.0,
      hardMax: 5.0,
      doc: "距離場の減衰指数（2.0 が標準的な柔らかい融合、大きいほど球が独立しやすい）",
    }),
    color: p.color({ default: "#ffffff", doc: "塗り色（ramp 未指定時に使用）" }),
    ramp: p.ramp({ doc: 'パレットランプ参照（例: "@leaf"）。指定すると有機的な高さに沿って pixel.shade が掛かる' }),
    tone: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "ramp 指定時の初期明度位置" }),
    profile: p.enum({
      default: "dome",
      options: ["dome", "ridge", "flat"],
      doc: "高さ形状。dome は距離場から連続 3D 球面高さを算出する",
    }),
    height: p.int({ default: 210, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "頂点の高さ（1〜255）" }),
    seed: p.int({ default: 1, min: 0, max: 9999, animatable: false, doc: "radiusJitter 用シード" }),
    wrap: p.bool({ default: false, doc: "true にするとキャンバス端を折り返す" }),
  },
  example: {
    points: [
      [16, 22],
      [12, 17],
      [20, 17],
      [16, 12],
    ],
    radius: 6,
    threshold: 1.0,
    ramp: "@leaf",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const buf = new PixelBuffer(w, h);
    const pts = ctx.points("points");
    if (pts.length === 0) return buf;

    const rampVal = ctx.ramp("ramp");
    const tone = ctx.number("tone");
    const fillColor = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : (ctx.color("color") ?? [255, 255, 255, 255]);
    if (fillColor[3] === 0) return buf;

    const rStart = ctx.number("radius");
    const rEndParam = ctx.number("radiusEnd");
    const rEnd = rEndParam > 0 ? rEndParam : rStart;
    const jitter = ctx.number("radiusJitter");
    const threshold = ctx.number("threshold");
    const smoothness = ctx.number("smoothness");
    const profile = ctx.enumVal("profile") as "dome" | "ridge" | "flat";
    const baseHeight = ctx.int("height");
    const seed = ctx.int("seed");
    const wrap = ctx.bool("wrap");

    const balls = pts.map((pt, i) => {
      const u = pts.length === 1 ? 0 : i / (pts.length - 1);
      let r = rStart + (rEnd - rStart) * u;
      if (jitter > 0) {
        r *= 1 + (hash01(i * 19 + 3, seed * 7 + 11, seed) - 0.5) * 2 * jitter;
      }
      return { x: pt.x, y: pt.y, r: Math.max(0.8, r) };
    });

    const halfExp = smoothness * 0.5;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let field = 0;
        for (const b of balls) {
          let dx = x - b.x;
          let dy = y - b.y;
          if (wrap) {
            if (dx > w / 2) dx -= w;
            else if (dx < -w / 2) dx += w;
            if (dy > h / 2) dy -= h;
            else if (dy < -h / 2) dy += h;
          }
          const d2 = dx * dx + dy * dy + 0.25;
          field += Math.pow((b.r * b.r) / d2, halfExp);
        }
        if (field < threshold) continue;

        let hv: number;
        if (profile === "flat") {
          hv = baseHeight;
        } else {
          // 距離場の超過量から滑らかな連続 3D 表面高さを算出
          const ratio = Math.max(0, Math.min(1, 1 - threshold / field));
          const shape = profile === "dome" ? Math.sqrt(ratio) : ratio;
          hv = Math.round(baseHeight * (0.24 + 0.76 * shape));
        }
        buf.setPixel(x, y, fillColor, rampVal.rampId, Math.max(1, Math.min(255, hv)), 1, wrap);
      }
    }
    return buf;
  },
});
