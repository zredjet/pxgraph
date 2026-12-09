import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { DITHER_MODES, ditherThreshold, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const BEAM_STYLES = ["plasma", "laser", "arcane", "lightning"] as const;
export type BeamStyle = (typeof BEAM_STYLES)[number];

const DEFAULT_BEAM_RAMP: readonly Rgba[] = [
  [36, 86, 208, 255],
  [54, 186, 255, 255],
  [164, 246, 255, 255],
  [255, 255, 246, 255],
];

const TAU = Math.PI * 2;

export default defineNode({
  type: "vfx.beam",
  summary:
    "白熱コア＋外縁プラズマうねり（plasma）・鋭利レーザー（laser）・二重螺旋（arcane）・高圧雷撃（lightning）と発射元オーブフレア＆着弾スパークを描く極太エネルギービーム VFX ノード（完全ループ・半透明ゼロ・HD-2D emissive 発光）。",
  inputs: {
    in: { optional: true, doc: "任意の下地（省略時は透明キャンバスへビームのみ描く）" },
  },
  params: {
    style: p.enum({
      default: "plasma",
      options: BEAM_STYLES,
      doc: "ビーム表現（plasma=波打つ魔力砲 / laser=鋭利な直進レーザー / arcane=二重螺旋巻き付き光線 / lightning=ジグザグ高圧雷撃ビーム）。",
    }),
    from: p.vec2({ default: [10, 32], doc: "発射元座標 [x, y]（px）。" }),
    to: p.vec2({ default: [56, 32], doc: "着弾点座標 [x, y]（px）。" }),
    width: p.number({
      default: 10,
      min: 2,
      max: 48,
      hardMin: 1,
      hardMax: 96,
      doc: "ビーム全体の太さ（px）。",
    }),
    coreRatio: p.number({
      default: 0.42,
      min: 0.15,
      max: 0.85,
      hardMin: 0.1,
      hardMax: 0.95,
      doc: "白熱インナーコアの太さ比率（0..1）。",
    }),
    waveAmp: p.number({
      default: 1.8,
      min: 0,
      max: 10,
      hardMin: 0,
      hardMax: 24,
      doc: "外縁プラズマ波・螺旋・稲妻折れの振幅（px）。",
    }),
    speed: p.number({
      default: 2,
      min: 0,
      max: 8,
      hardMin: 0,
      hardMax: 16,
      doc: "1 ループ（t=0..1）あたりのエネルギー進行波周期数（整数値で完全シームレスループ）。",
    }),
    flareRadius: p.number({
      default: 7,
      min: 0,
      max: 28,
      hardMin: 0,
      hardMax: 64,
      doc: "発射元（from）の収束オーブ＆4 芒フレア半径（px。0 でなし）。",
    }),
    impactRadius: p.number({
      default: 8,
      min: 0,
      max: 28,
      hardMin: 0,
      hardMax: 64,
      doc: "着弾点（to）の衝撃バースト半径（px。0 でなし）。",
    }),
    dither: p.enum({
      default: "blueNoise",
      options: DITHER_MODES,
      doc: "外縁オーラ減衰のドット絵ディザ方式。",
    }),
    ramp: p.ramp({ default: "", doc: "外縁暗色→主ビーム→高輝度→白熱コアの 4 段ランプ（省略時は既定の蒼白ビーム）。" }),
    emissive: p.int({ default: 250, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "HD-2D 自発光強度。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "稲妻折れ・スパーク配置の決定論シード。" }),
  },
  example: {
    style: "arcane",
    from: [12, 34],
    to: [56, 20],
    width: 10,
    flareRadius: 7,
    impactRadius: 8,
    ramp: "@beam",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const style = ctx.enumVal("style") as BeamStyle;
    const pFrom = ctx.vec2("from");
    const pTo = ctx.vec2("to");
    const width = Math.max(1, ctx.number("width"));
    const coreRatio = Math.max(0.1, Math.min(0.95, ctx.number("coreRatio")));
    const waveAmp = Math.max(0, ctx.number("waveAmp"));
    const speed = Math.max(0, ctx.number("speed"));
    const flareR = Math.max(0, ctx.number("flareRadius"));
    const impactR = Math.max(0, ctx.number("impactRadius"));
    const ditherMode = ctx.enumVal("dither") as DitherMode;
    const rampRes = ctx.ramp("ramp");
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const seed = ctx.int("seed");

    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : DEFAULT_BEAM_RAMP;

    const dx0 = pTo[0] - pFrom[0];
    const dy0 = pTo[1] - pFrom[1];
    const beamLen = Math.max(1, Math.hypot(dx0, dy0));
    const ux = dx0 / beamLen;
    const uy = dy0 / beamLen;
    const nx = -uy;
    const ny = ux;

    const halfW = width * 0.5;
    const phaseT = ctx.evalCtx.t * TAU * Math.max(1, Math.round(speed || 1));
    const animOn = speed > 0.001;
    const ph = animOn ? phaseT : 0;
    const pulse = 0.88 + 0.12 * Math.sin(ph);

    // エネルギー強度場 [0..1] を全画素で合算（ビーム本体 + 螺旋 + 発射元フレア + 着弾バースト）
    const energy = new Float32Array(w * h);

    // 1. ビーム本体
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const rx = px + 0.5 - pFrom[0];
        const ry = py + 0.5 - pFrom[1];
        const along = rx * ux + ry * uy;
        const perp = rx * nx + ry * ny;

        let eVal = 0;

        if (along >= -2 && along <= beamLen + 2) {
          const endFade = along < 0 ? 1 + along / 2 : along > beamLen ? 1 - (along - beamLen) / 2 : 1;
          const uAlong = Math.max(0, Math.min(1, along / beamLen));

          let centerShift = 0;
          let effHalfW = halfW * pulse;

          if (style === "plasma") {
            const w1 = Math.sin(along * 0.28 - ph) * waveAmp * 0.55;
            const w2 = Math.cos(along * 0.52 - ph * 2 + seed) * waveAmp * 0.35;
            effHalfW = halfW * (0.86 + 0.2 * Math.sin(along * 0.34 - ph)) + Math.abs(w2);
            centerShift = w1;
          } else if (style === "laser") {
            effHalfW = halfW * (0.94 + 0.08 * Math.sin(along * 0.6 - ph));
          } else if (style === "arcane") {
            effHalfW = halfW * 0.85 * pulse;
          } else {
            // lightning: 離散セグメントの鋭いジグザグ折れ
            const seg = Math.floor(along / 4.5);
            const segF = along / 4.5 - seg;
            const animFrame = Math.floor(ctx.evalCtx.t * 6);
            const j0 = (hash01(seg, seed, animFrame + 11) - 0.5) * 2;
            const j1 = (hash01(seg + 1, seed, animFrame + 11) - 0.5) * 2;
            const env = Math.sin(uAlong * Math.PI);
            centerShift = (j0 + (j1 - j0) * segF) * Math.max(1.5, waveAmp * 1.4) * env;
            effHalfW = halfW * (0.68 + 0.25 * Math.abs(j0));
          }

          const dist = Math.abs(perp - centerShift);
          if (dist <= effHalfW + 1.2) {
            const normD = dist / Math.max(0.8, effHalfW);
            let bEnergy: number;
            if (normD <= coreRatio) {
              bEnergy = 0.88 + 0.12 * (1 - normD / Math.max(0.05, coreRatio));
            } else {
              const outerU = Math.max(0, 1 - (normD - coreRatio) / Math.max(0.1, 1 - coreRatio));
              bEnergy = outerU * 0.85;
            }
            eVal = Math.max(eVal, bEnergy * endFade);
          }

          // arcane スタイルの二重螺旋エネルギー帯
          if (style === "arcane" && along >= 0 && along <= beamLen) {
            const hAmp = halfW * 1.05 + waveAmp * 0.5;
            const h1 = Math.sin(along * 0.28 - ph) * hAmp;
            const h2 = -h1;
            const dH = Math.min(Math.abs(perp - h1), Math.abs(perp - h2));
            if (dH <= 1.55) {
              const hEnergy = (1 - dH / 1.65) * 0.92 * Math.min(1, Math.sin(uAlong * Math.PI) * 2.5 + 0.35);
              eVal = Math.max(eVal, hEnergy);
            }
          }
        }

        // 2. 発射元（from）の収束オーブ＆4 芒スターフレア
        if (flareR > 0.5) {
          const df = Math.hypot(rx, ry);
          if (df <= flareR * 1.6) {
            const orbE = Math.max(0, 1 - df / (flareR * pulse));
            // 4 芒光芒（ビーム軸＆直交軸）
            const starAlong = Math.abs(along);
            const starPerp = Math.abs(perp);
            const ray1 = starPerp <= 1.1 ? Math.max(0, 1 - starAlong / (flareR * 1.55)) * 0.95 : 0;
            const ray2 = starAlong <= 1.1 ? Math.max(0, 1 - starPerp / (flareR * 1.45)) * 0.95 : 0;
            eVal = Math.max(eVal, orbE * 1.08, ray1, ray2);
          }
        }

        // 3. 着弾点（to）の衝撃バースト＆飛散エネルギー舌
        if (impactR > 0.5) {
          const irx = px + 0.5 - pTo[0];
          const iry = py + 0.5 - pTo[1];
          const di = Math.hypot(irx, iry);
          if (di <= impactR * 1.55) {
            const ang = Math.atan2(iry, irx);
            const spike = 0.72 + 0.34 * Math.abs(Math.cos(ang * 3 + ph * 0.5 + seed));
            const impE = Math.max(0, 1 - di / (impactR * spike * pulse));
            eVal = Math.max(eVal, impE * 1.05);
          }
        }

        if (eVal > 0) energy[py * w + px] = Math.min(1, eVal);
      }
    }

    // 4. ディザ量子化して半透明ゼロ・孤立ノイズ最小で書き出す
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const idx = py * w + px;
        const e = energy[idx]!;
        if (e <= 0.04) continue;

        const d = ditherThreshold(ditherMode, px, py);
        // 外周の希薄帯はディザゲートで滑らかにカット（半透明ゼロ）
        if (e < 0.24 && e + d * 0.22 < 0.14) continue;

        const tone = Math.max(0, Math.min(1, e + d * (0.45 / Math.max(2, ramp.length))));
        const rIdx = Math.max(0, Math.min(ramp.length - 1, Math.round(tone * (ramp.length - 1))));
        const col = ramp[rIdx]!;
        out.setPixel(px, py, [col[0], col[1], col[2], 255], 0, Math.min(252, 180 + Math.round(e * 70)), 3);
        if (emissiveVal > 0) {
          const em = Math.max(0, Math.min(255, Math.round(emissiveVal * (0.52 + 0.48 * e))));
          out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, em);
        }
      }
    }

    return out;
  },
});
