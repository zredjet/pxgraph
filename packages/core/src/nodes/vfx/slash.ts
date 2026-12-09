import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

const DEFAULT_SLASH_RAMP: readonly Rgba[] = [
  [124, 34, 48, 255],
  [224, 82, 36, 255],
  [254, 184, 58, 255],
  [255, 252, 224, 255],
];

function wrapAngleRad(a: number): number {
  let r = a % TAU;
  if (r < 0) r += TAU;
  return r;
}

export default defineNode({
  type: "vfx.slash",
  summary:
    "武器画像なしでも単体で描ける三日月斬撃エネルギー波 VFX。先端ハイライト芯・弧の太さカーブ・内側千切れ高速線・飛散火花・HD-2D 自発光（emissiveMap）を整数グリッドで決定的に描画する。",
  inputs: {
    in: { optional: true, doc: "任意の下地画像（省略時は透明キャンバスへ斬撃波のみ描く）" },
  },
  params: {
    cx: p.number({ default: -1, min: -1, max: 256, hardMin: -1, hardMax: 1024, doc: "斬撃中心 X（負値でキャンバス中央）。" }),
    cy: p.number({ default: -1, min: -1, max: 256, hardMin: -1, hardMax: 1024, doc: "斬撃中心 Y（負値でキャンバス中央）。" }),
    rx: p.number({ default: 16, min: 3, max: 128, hardMin: 2, hardMax: 512, doc: "斬撃楕円の横半径（px）。" }),
    ry: p.number({ default: 14, min: 3, max: 128, hardMin: 2, hardMax: 512, doc: "斬撃楕円の縦半径（px。rx より小さくすると斜め俯瞰の横薙ぎに）。" }),
    startAngle: p.number({ default: -140, min: -360, max: 360, doc: "斬撃開始角（度。0=右、-90=上、180=左）。" }),
    sweep: p.number({ default: 200, min: -360, max: 360, doc: "斬撃の掃引角（度。正=時計回り、負=反時計回り）。" }),
    progress: p.number({
      default: 0.55,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "斬撃進行度（0=発生、0.45〜0.6=最大フル三日月、1=尾が千切れて消滅）。",
    }),
    thickness: p.number({ default: 6, min: 1, max: 28, hardMin: 1, hardMax: 64, doc: "三日月弧の最大太さ（px）。" }),
    taper: p.number({ default: 0.78, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "先端・尾の鋭い絞り込み度（0..1）。" }),
    streaks: p.int({ default: 3, min: 0, max: 8, hardMin: 0, hardMax: 16, doc: "内側に千切れて走る高速エネルギー線本数。" }),
    sparks: p.int({ default: 6, min: 0, max: 24, hardMin: 0, hardMax: 64, doc: "斬撃軌跡に沿って飛び散る火花ドット数。" }),
    ramp: p.ramp({ default: "", doc: "斬撃エネルギーのカラーランプ（暗尾→主色→白熱芯）。" }),
    coreColor: p.color({ default: "#fffbe6", optional: true, doc: "刃先外縁ハイライト芯の色。" }),
    emissive: p.int({ default: 245, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "斬撃の HD-2D 自発光強度。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "千切れ・火花配置の決定的シード。" }),
  },
  example: {
    cx: 24,
    cy: 24,
    rx: 18,
    ry: 15,
    startAngle: -145,
    sweep: 215,
    progress: "t",
    thickness: 7,
    ramp: "@fire",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const cxP = ctx.number("cx");
    const cyP = ctx.number("cy");
    const cx = cxP < 0 ? w * 0.5 : cxP;
    const cy = cyP < 0 ? h * 0.5 : cyP;
    const rx = Math.max(2, ctx.number("rx"));
    const ry = Math.max(2, ctx.number("ry"));
    const startRad = ctx.number("startAngle") * DEG;
    const sweepDeg = ctx.number("sweep");
    const sweepRad = sweepDeg * DEG;
    const progress = Math.max(0, Math.min(1, ctx.number("progress")));
    const thickness = Math.max(1, ctx.number("thickness"));
    const taper = Math.max(0, Math.min(1, ctx.number("taper")));
    const streaks = Math.max(0, ctx.int("streaks"));
    const sparks = Math.max(0, ctx.int("sparks"));
    const rampRes = ctx.ramp("ramp");
    const coreParam = ctx.color("coreColor");
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const seed = ctx.int("seed");

    if (Math.abs(sweepRad) < 1e-4 || progress <= 0.01 || progress >= 0.995) return out;

    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : DEFAULT_SLASH_RAMP;
    const coreCol: Rgba = coreParam && coreParam[3] > 0 ? coreParam : ramp[ramp.length - 1]!;

    // 先端 (head) は素早く伸び、尾 (tail) が追いかけて消滅する
    const head = Math.min(1, Math.pow(progress, 0.65) * 1.28);
    const tail = Math.max(0, (progress - 0.24) / 0.76);
    const span = head - tail;
    if (span <= 0.015) return out;

    const absSweep = Math.abs(sweepRad);
    const dir = sweepRad >= 0 ? 1 : -1;
    const avgR = (rx + ry) * 0.5;
    const fadeOut = progress > 0.72 ? Math.max(0.15, 1 - (progress - 0.72) / 0.28) : 1;

    // 1. メイン三日月斬撃ブレード（楕円座標で解析評価・半透明ゼロ）
    for (let py = 0; py < h; py++) {
      const dy = py + 0.5 - cy;
      for (let px = 0; px < w; px++) {
        const dx = px + 0.5 - cx;
        const ex = dx / rx;
        const ey = dy / ry;
        const rNorm = Math.hypot(ex, ey);
        if (rNorm < 0.2 || rNorm > 1.25) continue;

        const ang = Math.atan2(ey, ex);
        const rel = dir > 0 ? wrapAngleRad(ang - startRad) : wrapAngleRad(startRad - ang);
        if (rel > absSweep) continue;

        const u = rel / absSweep; // 0 (始端) .. 1 (終端)
        if (u < tail || u > head) continue;

        const s = (u - tail) / span; // 0 (尾端) .. 1 (刃先ヘッド)
        // 外縁は rNorm = 1.0 の鋭い円弧、内縁は三日月状にえぐる
        const headProfile = Math.pow(1 - Math.max(0, (s - 0.78) / 0.22), 0.55);
        const tailProfile = Math.pow(s, 0.35 + taper * 0.95);
        const localThickPx = thickness * headProfile * tailProfile * fadeOut;
        if (localThickPx < 0.55) continue;

        const distFromOuterPx = (1.0 - rNorm) * avgR;
        if (distFromOuterPx < -0.45 || distFromOuterPx > localThickPx) continue;

        // 尾に近い内側にはスピード感のある千切れスリットを入れる
        const radialU = Math.max(0, Math.min(1, (distFromOuterPx + 0.45) / (localThickPx + 0.45))); // 0=外刃先 .. 1=内縁
        if (s < 0.42 && radialU > 0.45) {
          const tear = Math.sin(u * 38 + radialU * 11 + seed * 1.7);
          if (tear < (0.42 - s) * 2.1 - 0.2) continue;
        }

        // 外刃先ほど白熱ハイライト芯、内側・尾側ほどランプ暗色へ
        let col: Rgba;
        let em = emissiveVal;
        if (radialU < 0.24 && s > 0.35) {
          col = coreCol;
        } else {
          const energy = Math.max(0, Math.min(1, (1 - radialU * 0.78) * (0.35 + 0.65 * s)));
          const rIdx = Math.max(0, Math.min(ramp.length - 1, Math.round(energy * (ramp.length - 1))));
          col = ramp[rIdx]!;
          em = Math.round(emissiveVal * (0.45 + 0.55 * energy));
        }

        const pIdx = py * w + px;
        out.setPixel(px, py, [col[0], col[1], col[2], 255], 0, 210, 0);
        out.emissiveMap[pIdx] = Math.max(out.emissiveMap[pIdx]!, em);
        out.specularMap[pIdx] = 220;
      }
    }

    // 2. 内側を走る千切れ高速線（streaks）
    for (let st = 0; st < streaks; st++) {
      const rScale = 0.62 + (st / Math.max(1, streaks)) * 0.24;
      const stStart = tail + hash01(st, seed, 13) * span * 0.35;
      const stLen = span * (0.22 + hash01(st, seed, 19) * 0.34);
      const stEnd = Math.min(head - 0.04, stStart + stLen);
      if (stEnd <= stStart) continue;
      const steps = Math.max(8, Math.ceil(avgR * absSweep * (stEnd - stStart) * 1.6));
      const col = ramp[Math.min(ramp.length - 1, Math.max(1, ramp.length - 2))]!;
      for (let i = 0; i <= steps; i++) {
        const fu = stStart + (stEnd - stStart) * (i / steps);
        const a = startRad + dir * fu * absSweep;
        const px = Math.round(cx + Math.cos(a) * rx * rScale);
        const py = Math.round(cy + Math.sin(a) * ry * rScale);
        if (px < 0 || px >= w || py < 0 || py >= h) continue;
        const pIdx = py * w + px;
        if (out.rgba[pIdx * 4 + 3]! === 0) {
          out.setPixel(px, py, [col[0], col[1], col[2], 255], 0, 190, 0);
          out.emissiveMap[pIdx] = Math.round(emissiveVal * 0.82);
        }
      }
    }

    // 3. 斬撃軌跡から散る火花（2px 連なりで孤立点ゼロ＆動きの勢いを出す）
    for (let sp = 0; sp < sparks; sp++) {
      const su = tail + (0.15 + hash01(sp, seed, 43) * 0.82) * span;
      const a = startRad + dir * su * absSweep;
      const radialOff = 1.0 + (hash01(sp, seed, 47) - 0.32) * (0.26 + progress * 0.18);
      const bx = Math.round(cx + Math.cos(a) * rx * radialOff);
      const by = Math.round(cy + Math.sin(a) * ry * radialOff);
      // 接線方向へ 2px の微小ストリークにする
      const tx = -Math.sin(a) * dir;
      const ty = Math.cos(a) * dir;
      const col = sp % 2 === 0 ? coreCol : ramp[Math.max(1, ramp.length - 2)]!;
      for (let k = 0; k < 2; k++) {
        const px = Math.round(bx - tx * k);
        const py = Math.round(by - ty * k);
        if (px < 0 || px >= w || py < 0 || py >= h) continue;
        const pIdx = py * w + px;
        out.setPixel(px, py, [col[0], col[1], col[2], 255], 0, 220, 0);
        out.emissiveMap[pIdx] = emissiveVal;
      }
    }

    return out;
  },
});
