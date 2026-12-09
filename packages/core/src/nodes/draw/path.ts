import type { HeightProfile, Point2D } from "../../graph/types";
import { PixelBuffer, computeProfileHeight, distToSegment, pickRampTone, pointInPolygon } from "../../render/buffer";
import { defineNode, p } from "../define";

const PROFILES: readonly HeightProfile[] = ["dome", "ridge", "bevel", "flat", "cylinderH", "cylinderV"];

function catmullRomSample(
  pts: readonly Point2D[],
  closed: boolean,
  tension: number,
  stepsPerSeg: number,
): Point2D[] {
  const n = pts.length;
  if (n < 2) return [...pts];
  if (tension <= 0.001 || n < 3) {
    return closed ? [...pts] : [...pts];
  }
  const out: Point2D[] = [];
  const segCount = closed ? n : n - 1;
  const s = tension;
  for (let i = 0; i < segCount; i++) {
    const p0 = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)]!;
    const p1 = pts[i]!;
    const p2 = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]!;
    const p3 = pts[closed ? (i + 2) % n : Math.min(n - 1, i + 2)]!;
    const steps = Math.max(2, stepsPerSeg);
    const limit = !closed && i === segCount - 1 ? steps : steps - 1;
    for (let k = 0; k <= limit; k++) {
      const t = k / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        p1.x +
        (-s * p0.x + s * p2.x) * t +
        (2 * s * p0.x + (s - 3) * p1.x + (3 - 2 * s) * p2.x - s * p3.x) * t2 +
        (-s * p0.x + (2 - s) * p1.x + (s - 2) * p2.x + s * p3.x) * t3;
      const y =
        p1.y +
        (-s * p0.y + s * p2.y) * t +
        (2 * s * p0.y + (s - 3) * p1.y + (3 - 2 * s) * p2.y - s * p3.y) * t2 +
        (-s * p0.y + (2 - s) * p1.y + (s - 2) * p2.y + s * p3.y) * t3;
      out.push({ x, y });
    }
  }
  return out;
}

export default defineNode({
  type: "draw.path",
  summary:
    "Catmull-Rom スプライン曲線による有機シルエット塗りつぶし（closed=true）または太さテーパー付きの有機ストローク（closed=false）を描く。マント・ドラゴンの翼・角・尻尾・髪・枝・大型キャラ造形に使う",
  inputs: {},
  params: {
    points: p.points({
      default: [
        [16, 4],
        [26, 12],
        [23, 25],
        [10, 26],
        [6, 14],
      ],
      doc: "制御点 [x, y] の配列（3 点以上推奨。各座標に式を書ける）",
    }),
    closed: p.bool({
      default: true,
      doc: "true で閉じた有機シルエットを塗りつぶし、false で開いたテーパー曲線ストロークを描く",
    }),
    tension: p.number({
      default: 0.5,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "曲線の丸み（0=直線ポリゴン、0.5=自然な Catmull-Rom 曲線、0.8〜1.0=大きく丸い曲線）",
    }),
    width: p.number({
      default: 3,
      min: 1,
      max: 24,
      hardMin: 1,
      hardMax: 48,
      doc: "closed=false 時の始点太さ（px）",
    }),
    widthMid: p.number({
      default: 0,
      min: 0,
      max: 24,
      hardMin: 0,
      hardMax: 48,
      doc: "closed=false 時の中央太さ（px。0 なら始点→終点の線形補間、>0 で葉や翼のように中央が膨らむ）",
    }),
    widthEnd: p.number({
      default: 0,
      min: 0,
      max: 24,
      hardMin: 0,
      hardMax: 48,
      doc: "closed=false 時の終点太さ（px。0 なら width と同じ、1 で尻尾や角のように先細り）",
    }),
    color: p.color({ default: "#ffffff", doc: "塗り色（ramp 未指定時に使用）" }),
    ramp: p.ramp({ doc: 'パレットランプ参照（例: "@cloak"）。指定すると pixel.shade で立体陰影が付く' }),
    tone: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "ramp 指定時の初期明度位置" }),
    profile: p.enum({
      default: "dome",
      options: PROFILES,
      doc: "高さ形状。closed=true の dome/ridge は実際の有機輪郭からの内側距離場で自然な立体感を作る",
    }),
    bevelPx: p.int({ default: 3, min: 1, max: 16, hardMin: 1, doc: "profile=bevel 時の斜面幅（px）" }),
    height: p.int({ default: 195, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "基準の高さ（1〜255）" }),
    wrap: p.bool({ default: false, doc: "true にするとキャンバス端を折り返す" }),
  },
  example: {
    points: [
      [8, 28],
      [14, 14],
      [24, 8],
      [30, 14],
      [22, 24],
    ],
    closed: true,
    tension: 0.5,
    ramp: "@cloak",
    profile: "dome",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const buf = new PixelBuffer(w, h);
    const rawPts = ctx.points("points");
    const closed = ctx.bool("closed");
    if (rawPts.length < (closed ? 3 : 2)) return buf;

    const rampVal = ctx.ramp("ramp");
    const tone = ctx.number("tone");
    const fillColor = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : (ctx.color("color") ?? [255, 255, 255, 255]);
    if (fillColor[3] === 0) return buf;

    const tension = ctx.number("tension");
    const widthStart = ctx.number("width");
    const widthMid = ctx.number("widthMid");
    const widthEndParam = ctx.number("widthEnd");
    const widthEnd = widthEndParam > 0 ? widthEndParam : widthStart;
    const profile = ctx.enumVal("profile") as HeightProfile;
    const bevelPx = ctx.int("bevelPx");
    const baseHeight = ctx.int("height");
    const wrap = ctx.bool("wrap");

    const sampled = catmullRomSample(rawPts, closed, tension, 8);
    if (sampled.length < 2) return buf;

    if (!closed) {
      // 開いた有機ストローク（累積長ベースで始点→中央→終点の太さを滑らかに補間）
      const cumLen: number[] = [0];
      let totalLen = 0;
      for (let i = 1; i < sampled.length; i++) {
        totalLen += Math.hypot(sampled[i]!.x - sampled[i - 1]!.x, sampled[i]!.y - sampled[i - 1]!.y);
        cumLen.push(totalLen);
      }
      const invLen = totalLen > 0 ? 1 / totalLen : 0;

      const widthAt = (u: number): number => {
        if (widthMid > 0) {
          // 2 次ベジェ的な滑らか太さカーブ（0→widthStart, 0.5→widthMid, 1→widthEnd）
          const inv = 1 - u;
          return inv * inv * widthStart + 2 * inv * u * widthMid + u * u * widthEnd;
        }
        return widthStart + (widthEnd - widthStart) * u;
      };

      const maxR = Math.ceil(Math.max(widthStart, widthMid, widthEnd) / 2) + 1;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const pt of sampled) {
        minX = Math.min(minX, Math.floor(pt.x) - maxR);
        maxX = Math.max(maxX, Math.ceil(pt.x) + maxR);
        minY = Math.min(minY, Math.floor(pt.y) - maxR);
        maxY = Math.max(maxY, Math.ceil(pt.y) + maxR);
      }
      if (!wrap) {
        minX = Math.max(0, minX);
        maxX = Math.min(w - 1, maxX);
        minY = Math.max(0, minY);
        maxY = Math.min(h - 1, maxY);
      }

      // 1px ストロークはブレゼンハムで欠けゼロ
      if (maxR <= 1 && widthStart <= 1.2 && widthEnd <= 1.2 && widthMid <= 1.2) {
        for (let i = 1; i < sampled.length; i++) {
          const a = sampled[i - 1]!;
          const b = sampled[i]!;
          buf.drawBresenhamLine(a.x, a.y, b.x, b.y, (px, py) => {
            buf.setPixel(px, py, fillColor, rampVal.rampId, baseHeight, 1, wrap);
          });
        }
        return buf;
      }

      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          let bestNorm = Infinity;
          let bestEdgeDist = 0;
          for (let i = 1; i < sampled.length; i++) {
            const a = sampled[i - 1]!;
            const b = sampled[i]!;
            const res = distToSegment(px, py, a.x, a.y, b.x, b.y);
            const u = (cumLen[i - 1]! + (cumLen[i]! - cumLen[i - 1]!) * res.t) * invLen;
            const r = Math.max(0.5, widthAt(u) * 0.5);
            const norm = res.dist / r;
            if (norm < bestNorm) {
              bestNorm = norm;
              bestEdgeDist = Math.max(0, r - res.dist);
            }
          }
          if (bestNorm <= 1.0) {
            let hv: number;
            if (profile === "flat") {
              hv = baseHeight;
            } else if (profile === "bevel") {
              hv = computeProfileHeight("bevel", 0, 0, bestEdgeDist, bevelPx, baseHeight);
            } else if (profile === "ridge") {
              hv = Math.round(baseHeight * (0.24 + 0.76 * Math.max(0, 1 - bestNorm)));
            } else {
              hv = Math.round(baseHeight * (0.22 + 0.78 * Math.sqrt(Math.max(0, 1 - bestNorm * bestNorm))));
            }
            buf.setPixel(px, py, fillColor, rampVal.rampId, Math.max(1, Math.min(255, hv)), 1, wrap);
          }
        }
      }
      return buf;
    }

    // closed === true: 閉じた有機シルエット塗りつぶし＋内側距離場による立体高さ
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of sampled) {
      minX = Math.min(minX, Math.floor(pt.x));
      maxX = Math.max(maxX, Math.ceil(pt.x));
      minY = Math.min(minY, Math.floor(pt.y));
      maxY = Math.max(maxY, Math.ceil(pt.y));
    }
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw <= 0 || bh <= 0) return buf;

    const mask = new Uint8Array(bw * bh);
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        if (pointInPolygon(px + 0.01, py + 0.01, sampled)) {
          mask[(py - minY) * bw + (px - minX)] = 1;
        }
      }
    }
    for (let i = 0; i < sampled.length; i++) {
      const a = sampled[i]!;
      const b = sampled[(i + 1) % sampled.length]!;
      buf.drawBresenhamLine(a.x, a.y, b.x, b.y, (px, py) => {
        if (px >= minX && px <= maxX && py >= minY && py <= maxY) {
          mask[(py - minY) * bw + (px - minX)] = 1;
        }
      });
    }

    // 2-pass 距離変換で凹形状でも正確な外縁からの距離（px）を高速算出
    const dist = new Float32Array(bw * bh);
    const INF = 1e6;
    for (let ly = 0; ly < bh; ly++) {
      for (let lx = 0; lx < bw; lx++) {
        const idx = ly * bw + lx;
        if (mask[idx] === 0) {
          dist[idx] = 0;
          continue;
        }
        const onBorder =
          lx === 0 ||
          lx === bw - 1 ||
          ly === 0 ||
          ly === bh - 1 ||
          mask[idx - 1] === 0 ||
          mask[idx + 1] === 0 ||
          mask[idx - bw] === 0 ||
          mask[idx + bw] === 0;
        dist[idx] = onBorder ? 1 : INF;
      }
    }
    for (let ly = 0; ly < bh; ly++) {
      for (let lx = 0; lx < bw; lx++) {
        const idx = ly * bw + lx;
        let d = dist[idx]!;
        if (d <= 1) continue;
        if (lx > 0) d = Math.min(d, dist[idx - 1]! + 1);
        if (ly > 0) d = Math.min(d, dist[idx - bw]! + 1);
        if (lx > 0 && ly > 0) d = Math.min(d, dist[idx - bw - 1]! + 1.414);
        if (lx < bw - 1 && ly > 0) d = Math.min(d, dist[idx - bw + 1]! + 1.414);
        dist[idx] = d;
      }
    }
    let maxDist = 1;
    for (let ly = bh - 1; ly >= 0; ly--) {
      for (let lx = bw - 1; lx >= 0; lx--) {
        const idx = ly * bw + lx;
        let d = dist[idx]!;
        if (d <= 1) continue;
        if (lx < bw - 1) d = Math.min(d, dist[idx + 1]! + 1);
        if (ly < bh - 1) d = Math.min(d, dist[idx + bw]! + 1);
        if (lx < bw - 1 && ly < bh - 1) d = Math.min(d, dist[idx + bw + 1]! + 1.414);
        if (lx > 0 && ly < bh - 1) d = Math.min(d, dist[idx + bw - 1]! + 1.414);
        dist[idx] = d;
        if (d > maxDist) maxDist = d;
      }
    }

    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const rx = Math.max(0.5, bw / 2);
    const ry = Math.max(0.5, bh / 2);

    for (let ly = 0; ly < bh; ly++) {
      for (let lx = 0; lx < bw; lx++) {
        const idx = ly * bw + lx;
        if (mask[idx] !== 1) continue;
        const px = minX + lx;
        const py = minY + ly;
        const edgeDist = Math.max(0, dist[idx]! - 1);
        const normIn = Math.min(1, dist[idx]! / maxDist);

        let hv: number;
        if (profile === "dome") {
          // 凹形状でも滑らかに中央へ盛り上がる有機ドーム
          const domeF = Math.sqrt(Math.max(0, 1 - (1 - normIn) * (1 - normIn)));
          hv = Math.round(baseHeight * (0.22 + 0.78 * domeF));
        } else if (profile === "ridge") {
          hv = Math.round(baseHeight * (0.2 + 0.8 * normIn));
        } else {
          hv = computeProfileHeight(profile, (px - cx) / rx, (py - cy) / ry, edgeDist, bevelPx, baseHeight);
        }
        buf.setPixel(px, py, fillColor, rampVal.rampId, Math.max(1, Math.min(255, hv)), 1, wrap);
      }
    }
    return buf;
  },
});
