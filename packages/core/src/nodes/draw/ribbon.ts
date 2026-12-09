import type { Rgba } from "../../graph/types";
import { PixelBuffer, distToSegment } from "../../render/buffer";
import { defineNode, p } from "../define";

const TAU = Math.PI * 2;

export default defineNode({
  type: "draw.ribbon",
  summary:
    "2 点間をなびくリボン・マフラー・マント・旗帯・尻尾・鎖を 1 ノードで描く。幅のテーパー・重力たるみ・完全ループの波動とドーム高さマップを持ち、後段 pixel.shade で布のヒダ陰影が自然に出る",
  inputs: {},
  params: {
    from: p.vec2({ default: [10, 12], doc: "固定端の座標 [x, y]（px。付け根なので揺れ幅 0）" }),
    to: p.vec2({ default: [28, 16], doc: "先端の目標座標 [x, y]（px）" }),
    widthStart: p.number({ default: 4, min: 1, max: 32, hardMin: 1, hardMax: 64, doc: "付け根側の太さ（px）" }),
    widthEnd: p.number({ default: 2, min: 0.5, max: 32, hardMin: 0.5, hardMax: 64, doc: "先端側の太さ（px）" }),
    waveAmp: p.number({ default: 2.4, min: 0, max: 16, hardMin: 0, hardMax: 32, doc: "波動の揺れ幅（px）" }),
    waveFreq: p.number({ default: 1.5, min: 0.2, max: 6, hardMin: 0.1, hardMax: 16, doc: "帯の全長に含まれる波の数" }),
    cycles: p.int({ default: 1, min: 0, max: 4, hardMin: -8, hardMax: 8, animatable: false, doc: "1 ループ（t=0..1）あたりの進行波サイクル数（整数で完全ループ）" }),
    phase: p.number({ default: 0, min: 0, max: 1, doc: "初期位相（0..1）" }),
    sag: p.number({ default: 2.0, min: -16, max: 16, hardMin: -64, hardMax: 64, doc: "重力による中央のたるみ量（px。負で上向きアーチ）" }),
    style: p.enum({
      default: "cloth",
      options: ["cloth", "banner", "chain", "tail"],
      doc: "cloth=滑らかな布帯 / banner=先端 V 字ツバメ尾カット / chain=鎖リンク連続 / tail=先細り尻尾",
    }),
    color: p.color({ default: "#d95763", doc: "基本色（ramp 未指定時に使用）" }),
    ramp: p.ramp({ doc: 'パレットランプ（例: "@cape"）。指定すると pixel.shade でヒダと立体感が自動陰影される' }),
    edgeColor: p.color({ default: "", optional: true, doc: "省略可。帯の上下縁に 1px の装飾トリム（金縁など）を入れる色" }),
    height: p.int({ default: 185, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "基準表面高さ（1..255）" }),
  },
  example: {
    from: [10, 12],
    to: [28, 15],
    widthStart: 5,
    widthEnd: 3,
    waveAmp: 2.2,
    cycles: 1,
    style: "banner",
    ramp: "@cape",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const [x0, y0] = ctx.vec2("from");
    const [x1, y1] = ctx.vec2("to");
    const widthStart = ctx.number("widthStart");
    const widthEnd = ctx.number("widthEnd");
    const waveAmp = ctx.number("waveAmp");
    const waveFreq = ctx.number("waveFreq");
    const cycles = ctx.int("cycles");
    const phase = ctx.number("phase");
    const sag = ctx.number("sag");
    const style = ctx.enumVal("style") as "cloth" | "banner" | "chain" | "tail";
    const colParam = ctx.color("color");
    const rampVal = ctx.ramp("ramp");
    const edgeColor = ctx.color("edgeColor");
    const baseHeight = ctx.int("height");

    const baseCol: Rgba =
      rampVal.ramp && rampVal.ramp.colors.length > 0
        ? rampVal.ramp.colors[Math.floor(rampVal.ramp.colors.length / 2)]!
        : (colParam ?? [217, 87, 99, 255]);

    const t = ctx.evalCtx.t;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const length = Math.max(1, Math.hypot(dx, dy));
    // 進行方向に対する法線ベクトル（波の揺れ方向）
    const nx = -dy / length;
    const ny = dx / length;

    const segs = Math.max(12, Math.min(48, Math.ceil(length * 1.5)));
    const spine: Array<{ x: number; y: number; u: number; halfW: number; waveVal: number }> = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const swayWeight = Math.pow(u, 1.15);
      const waveVal = Math.sin((u * waveFreq - t * cycles + phase) * TAU);
      const sway = waveVal * waveAmp * swayWeight;
      const gravityDrop = 4 * u * (1 - u) * sag;
      const px = x0 + dx * u + nx * sway;
      const py = y0 + dy * u + ny * sway + gravityDrop;
      const effEnd = style === "tail" ? Math.max(0.45, widthEnd * 0.5) : widthEnd;
      const wAt =
        style === "tail"
          ? widthStart * Math.pow(1 - u, 0.72) + effEnd * Math.pow(u, 0.72)
          : widthStart + (effEnd - widthStart) * u;
      spine.push({ x: px, y: py, u, halfW: Math.max(0.45, wAt * 0.5), waveVal });
    }

    // 描画バウンディングボックスを狭めて高速化
    const pad = Math.ceil(Math.max(widthStart, widthEnd) + Math.abs(waveAmp) + Math.abs(sag) + 4);
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - pad));
    const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + pad));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - pad));
    const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + pad));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        let bestDist = Infinity;
        let bestU = 0;
        let bestHalfW = 1;
        let bestWave = 0;

        for (let i = 0; i < segs; i++) {
          const a = spine[i]!;
          const b = spine[i + 1]!;
          const hit = distToSegment(x + 0.5, y + 0.5, a.x, a.y, b.x, b.y);
          if (hit.dist < bestDist) {
            bestDist = hit.dist;
            bestU = a.u + (b.u - a.u) * hit.t;
            bestHalfW = a.halfW + (b.halfW - a.halfW) * hit.t;
            bestWave = a.waveVal + (b.waveVal - a.waveVal) * hit.t;
          }
        }

        if (bestDist > bestHalfW) continue;

        // banner スタイル: 先端中央を V 字（ツバメ尾）にカット
        if (style === "banner" && bestU > 0.78) {
          const normEdge = bestDist / Math.max(0.5, bestHalfW);
          const notchDepth = (bestU - 0.78) / 0.22; // 0..1
          if (normEdge < notchDepth * 0.75) continue;
        }

        // chain スタイル: 周期的な鎖リング穴を空ける
        if (style === "chain") {
          const linkPos = (bestU * length) % 4;
          const isHole = linkPos >= 1.2 && linkPos <= 2.6 && bestDist < bestHalfW * 0.42;
          if (isHole) continue;
        }

        const crossNorm = Math.min(1, bestDist / Math.max(0.5, bestHalfW));
        const dome = Math.sqrt(Math.max(0, 1 - crossNorm * crossNorm));
        // 波の峰を高く、谷を低くして pixel.shade で布の立体ヒダを出す
        const foldH = bestWave * 28;
        const hv = Math.max(36, Math.min(252, Math.round(baseHeight * (0.42 + 0.58 * dome) + foldH)));

        const isEdgeTrim = edgeColor && edgeColor[3] > 0 && bestHalfW >= 1.8 && bestDist >= bestHalfW - 0.95;
        if (isEdgeTrim) {
          out.setPixel(x, y, edgeColor, 0, Math.min(255, hv + 16), 2, false);
        } else {
          out.setPixel(x, y, baseCol, rampVal.rampId, hv, 1, false);
        }
      }
    }

    return out;
  },
});
