// Phase 14: `vfx.cloth` — 決定的・完全ループ Verlet 物理による布・旗・マント・鎖・ロープ。
// 2 周分の周期ウォームアップ後に最終周をサンプリングするため、`canvas.loop: true` で
// フレーム 0 と最終フレームが滑らかに繋がる物理シミュレーションを純粋 CPU・0 バイト決定性で実現する。

import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

const TAU = Math.PI * 2;

interface VerletNode {
  x: number;
  y: number;
  ox: number;
  oy: number;
  pinned: boolean;
}

function solveVerletChain(
  pinX: number,
  pinY: number,
  segments: number,
  segLen: number,
  windX: number,
  windY: number,
  gust: number,
  gravity: number,
  stiffness: number,
  cycles: number,
  targetT: number,
  seed: number,
  rowPhaseOffset: number,
): Array<{ x: number; y: number }> {
  const n = segments + 1;
  const nodes: VerletNode[] = [];
  const initAngle = Math.atan2(gravity + windY * 0.4, windX);
  for (let i = 0; i < n; i++) {
    const x = pinX + Math.cos(initAngle) * segLen * i;
    const y = pinY + Math.sin(initAngle) * segLen * i;
    nodes.push({ x, y, ox: x, oy: y, pinned: i === 0 });
  }

  // 1 ループあたり 48 ステップ、2 周ウォームアップ + 現在時刻 targetT まで進める
  const stepsPerLoop = 48;
  const totalSteps = stepsPerLoop * 2 + Math.round(targetT * stepsPerLoop);
  const damp = 0.88;
  const iters = Math.max(2, Math.min(10, Math.round(2 + stiffness * 7)));
  const phaseSeed = hash01(seed, 17, 3) * TAU;

  for (let step = 0; step <= totalSteps; step++) {
    const u = (step % stepsPerLoop) / stepsPerLoop;
    const th = u * TAU * cycles + phaseSeed + rowPhaseOffset;
    const gx = windX + Math.sin(th) * gust + Math.cos(th * 2 + 0.7) * gust * 0.35;
    const gy = gravity + windY + Math.cos(th * 1.0 - 0.5) * gust * 0.3;

    for (let i = 1; i < n; i++) {
      const nd = nodes[i]!;
      const vx = (nd.x - nd.ox) * damp;
      const vy = (nd.y - nd.oy) * damp;
      nd.ox = nd.x;
      nd.oy = nd.y;
      // 末端ほど風を受けやすい進行波を乗せる
      const tipWeight = 0.45 + 0.55 * (i / segments);
      const wave = Math.sin(th - i * 0.65) * gust * 0.42 * tipWeight;
      nd.x += vx + (gx * 0.14 + wave * 0.08);
      nd.y += vy + (gy * 0.14 + Math.cos(th - i * 0.65) * gust * 0.06 * tipWeight);
    }

    for (let it = 0; it < iters; it++) {
      nodes[0]!.x = pinX;
      nodes[0]!.y = pinY;
      for (let i = 0; i < segments; i++) {
        const a = nodes[i]!;
        const b = nodes[i + 1]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.0001;
        const diff = (dist - segLen) / dist;
        if (a.pinned) {
          b.x -= dx * diff;
          b.y -= dy * diff;
        } else {
          a.x += dx * diff * 0.5;
          a.y += dy * diff * 0.5;
          b.x -= dx * diff * 0.5;
          b.y -= dy * diff * 0.5;
        }
      }
    }
  }

  return nodes.map((nd) => ({ x: nd.x, y: nd.y }));
}

function drawSolidDisk(
  out: PixelBuffer,
  cx: number,
  cy: number,
  radius: number,
  color: Rgba,
  rampId: number,
  heightVal: number,
): void {
  const r = Math.max(0.45, radius);
  const x0 = Math.floor(cx - r);
  const x1 = Math.ceil(cx + r);
  const y0 = Math.floor(cy - r);
  const y1 = Math.ceil(cy + r);
  const r2 = r * r;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r2) {
        out.setPixel(x, y, color, rampId, heightVal);
      }
    }
  }
}

export default defineNode({
  type: "vfx.cloth",
  summary: "決定的・完全ループ Verlet 物理シミュレーションによる旗・マント・鎖・ロープの風揺れ描画。",
  inputs: {},
  params: {
    pinA: p.vec2({ default: [10, 8], doc: "固定端 A の座標 [x, y]（旗の上端・マント首元・鎖の吊り点）。" }),
    pinB: p.vec2({ default: [10, 22], doc: "固定端 B の座標 [x, y]（banner/cape の下側固定端。chain/rope では未使用）。" }),
    style: p.enum({ default: "banner", options: ["banner", "cape", "chain", "rope"] as const, doc: "布旗（banner）・裾広がりマント（cape）・交互リング鎖（chain）・ロープ（rope）。" }),
    length: p.number({ default: 18, min: 4, max: 64, hardMin: 2, hardMax: 128, doc: "布の伸び長さ・鎖の全長（px）。" }),
    width: p.number({ default: 2.2, min: 0.8, max: 16, hardMin: 0.5, hardMax: 32, doc: "chain/rope 時の太さ（px）、または banner 時の先端テーパー係数。" }),
    segments: p.int({ default: 9, min: 4, max: 20, hardMin: 3, hardMax: 32, animatable: false, doc: "物理シミュレーションの分割節数。" }),
    wind: p.vec2({ default: [1.8, -0.15], doc: "定常風ベクトル [wx, wy]。" }),
    gust: p.number({ default: 1.0, min: 0, max: 4.0, doc: "周期的な突風の揺れ振幅。" }),
    gravity: p.number({ default: 0.55, min: 0, max: 3.0, doc: "下向き重力加速度。" }),
    stiffness: p.number({ default: 0.7, min: 0.1, max: 1.0, doc: "繊維の張り・制約剛性。" }),
    cycles: p.int({ default: 1, min: 1, max: 4, hardMin: 1, hardMax: 8, animatable: false, doc: "1 ループあたりの風波周期数。" }),
    swallowtail: p.number({ default: 0, min: 0, max: 0.5, doc: "banner 先端の燕尾（V 字切り込み）深さ比率。" }),
    ramp: p.ramp({ default: "", doc: "布・鎖のパレットランプ（pixel.shade 連動）。" }),
    color: p.color({ default: "#c9384a", optional: true, doc: "ランプ未指定時の単色。" }),
    trimColor: p.color({ default: "", optional: true, doc: "banner/cape の上下縁取り飾り色（任意）。" }),
    height: p.int({ default: 185, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "基準高さ（波のうねりで自動変調）。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, doc: "風の初期位相シード。" }),
  },
  example: {
    pinA: [10, 8],
    pinB: [10, 22],
    style: "banner",
    length: 20,
    wind: [2.0, -0.1],
    gust: 1.1,
    ramp: "@banner",
    trimColor: "@gold[2]",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const pinA = ctx.vec2("pinA");
    const pinB = ctx.vec2("pinB");
    const style = ctx.enumVal("style") as "banner" | "cape" | "chain" | "rope";
    const length = Math.max(2, ctx.number("length"));
    const width = Math.max(0.5, ctx.number("width"));
    const segments = Math.max(3, ctx.int("segments"));
    const wind = ctx.vec2("wind");
    const gust = Math.max(0, ctx.number("gust"));
    const gravity = Math.max(0, ctx.number("gravity"));
    const stiffness = Math.max(0.1, Math.min(1, ctx.number("stiffness")));
    const cycles = Math.max(1, ctx.int("cycles"));
    const swallowtail = Math.max(0, Math.min(0.5, ctx.number("swallowtail")));
    const rampInfo = ctx.ramp("ramp");
    const baseColor = rampInfo.ramp
      ? rampInfo.ramp.colors[Math.floor(rampInfo.ramp.colors.length / 2)]!
      : (ctx.color("color") ?? ([201, 56, 74, 255] as const));
    const trimColor = ctx.color("trimColor");
    const baseHeight = ctx.int("height");
    const seed = ctx.int("seed");

    const segLen = length / segments;
    const t = ctx.evalCtx.t;

    if (style === "chain" || style === "rope") {
      const chain = solveVerletChain(
        pinA[0],
        pinA[1],
        segments,
        segLen,
        wind[0],
        wind[1],
        gust,
        gravity,
        stiffness,
        cycles,
        t,
        seed,
        0,
      );
      if (style === "rope") {
        for (let i = 0; i < chain.length - 1; i++) {
          const a = chain[i]!;
          const b = chain[i + 1]!;
          const steps = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2));
          for (let s = 0; s <= steps; s++) {
            const u = s / steps;
            const px = a.x + (b.x - a.x) * u;
            const py = a.y + (b.y - a.y) * u;
            const hv = Math.max(16, Math.min(255, Math.round(baseHeight - (i / segments) * 18)));
            drawSolidDisk(out, px, py, width * 0.5, baseColor, rampInfo.rampId, hv);
          }
        }
        return out;
      }

      // style === "chain": 交互リング（正面リングと側面縦リンク）
      const lightCol = rampInfo.ramp
        ? rampInfo.ramp.colors[Math.min(rampInfo.ramp.colors.length - 1, Math.floor(rampInfo.ramp.colors.length * 0.75))]!
        : baseColor;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i]!;
        const b = chain[i + 1]!;
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 1;
        const nx = -dy / dist;
        const ny = dx / dist;
        const isRing = i % 2 === 0;
        if (isRing) {
          // 楕円リング（中央に穴を空ける）
          const rx = Math.max(1.2, width * 0.65);
          const steps = 12;
          for (let s = 0; s < steps; s++) {
            const ang = (s / steps) * TAU;
            const lx = Math.cos(ang) * dist * 0.52;
            const ly = Math.sin(ang) * rx;
            const px = Math.round(mx + (dx / dist) * lx + nx * ly);
            const py = Math.round(my + (dy / dist) * lx + ny * ly);
            const col = Math.sin(ang) < 0 ? lightCol : baseColor;
            out.setPixel(px, py, col, rampInfo.rampId, Math.min(255, baseHeight + (Math.sin(ang) < 0 ? 18 : -8)));
          }
        } else {
          // 側面リンク（やや細めの棒）
          const steps = Math.max(2, Math.ceil(dist * 2));
          for (let s = 0; s <= steps; s++) {
            const u = s / steps;
            const px = Math.round(a.x + dx * u);
            const py = Math.round(a.y + dy * u);
            out.setPixel(px, py, baseColor, rampInfo.rampId, Math.max(16, baseHeight - 12));
          }
        }
      }
      return out;
    }

    // style === "banner" | "cape": 上端・下端（または複数ストランド）を Verlet で解き、布面を密塗り
    const topChain = solveVerletChain(
      pinA[0],
      pinA[1],
      segments,
      segLen,
      wind[0],
      wind[1],
      gust,
      gravity,
      stiffness,
      cycles,
      t,
      seed,
      0,
    );
    const botChain = solveVerletChain(
      pinB[0],
      pinB[1],
      segments,
      segLen * (style === "cape" ? 1.12 : 1.0),
      wind[0] * (style === "cape" ? 1.15 : 0.96),
      wind[1] + (style === "cape" ? 0.15 : 0),
      gust * 1.05,
      gravity * (style === "cape" ? 1.1 : 1.0),
      stiffness,
      cycles,
      t,
      seed + 3,
      0.55,
    );

    const uSteps = segments * 4;
    const vSteps = Math.max(6, Math.ceil(Math.hypot(pinB[0] - pinA[0], pinB[1] - pinA[1]) * 1.8));

    const sampleChain = (ch: readonly { x: number; y: number }[], u: number): { x: number; y: number; slope: number } => {
      const f = Math.max(0, Math.min(segments, u * segments));
      const i0 = Math.min(segments - 1, Math.floor(f));
      const frac = f - i0;
      const a = ch[i0]!;
      const b = ch[i0 + 1]!;
      return {
        x: a.x + (b.x - a.x) * frac,
        y: a.y + (b.y - a.y) * frac,
        slope: b.y - a.y,
      };
    };

    for (let ui = 0; ui <= uSteps; ui++) {
      const u = ui / uSteps;
      const top = sampleChain(topChain, u);
      const bot = sampleChain(botChain, u);
      for (let vi = 0; vi <= vSteps; vi++) {
        const v = vi / vSteps;
        // 燕尾（swallowtail）切り込み判定
        if (swallowtail > 0) {
          const centerDist = Math.abs(v - 0.5) * 2; // 0 = 中央, 1 = 端
          const maxU = 1 - swallowtail * (1 - centerDist);
          if (u > maxU) continue;
        }
        const px = Math.round(top.x + (bot.x - top.x) * v);
        const py = Math.round(top.y + (bot.y - top.y) * v);
        // 波の傾きと縦方向のひだで高さマップを変調（pixel.shade が自然な布シワ陰影を描く！）
        const slopeAvg = top.slope * (1 - v) + bot.slope * v;
        const fold = Math.sin(u * Math.PI * 3 - t * TAU * cycles + v * 1.4) * 22;
        const hv = Math.max(32, Math.min(248, Math.round(baseHeight + fold - slopeAvg * 14)));
        const isTrim = trimColor !== null && (vi <= 1 || vi >= vSteps - 1);
        if (isTrim) {
          out.setPixel(px, py, trimColor, 0, Math.min(255, hv + 12));
        } else {
          out.setPixel(px, py, baseColor, rampInfo.rampId, hv);
        }
      }
    }

    return out;
  },
});
