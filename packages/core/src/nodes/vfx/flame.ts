import { hash01, posMod } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const TAU = Math.PI * 2;
const DEFAULT_FIRE: readonly Rgba[] = [
  [162, 38, 51, 255],
  [228, 92, 36, 255],
  [254, 174, 52, 255],
  [255, 245, 200, 255],
];

export default defineNode({
  type: "vfx.flame",
  summary:
    "完全シームレスループするドット絵の炎・松明・焚き火・魔法火柱を生成する。周期三角関数のみで上昇うねり・炎の舌・火の粉を計算するため F0 と最終フレームが滑らかにつながる",
  inputs: {},
  params: {
    cx: p.number({ default: 16, doc: "炎の底中心 X 座標（px）" }),
    baseY: p.number({ default: 26, doc: "炎の底辺 Y 座標（px）" }),
    width: p.number({ default: 14, min: 4, max: 64, hardMin: 3, hardMax: 128, doc: "炎の底幅（px）" }),
    height: p.number({ default: 20, min: 4, max: 96, hardMin: 3, hardMax: 128, doc: "炎の高さ（px）" }),
    tongues: p.int({
      default: 3,
      min: 1,
      max: 7,
      hardMin: 1,
      hardMax: 12,
      animatable: false,
      doc: "揺らめく炎の舌の本数",
    }),
    turbulence: p.number({
      default: 0.55,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1.5,
      doc: "上昇うねり・揺らぎの強さ",
    }),
    cycles: p.int({
      default: 1,
      min: 1,
      max: 4,
      hardMin: 1,
      hardMax: 8,
      animatable: false,
      doc: "1 ループ（t=0..1）あたりの上昇サイクル数（整数なので完全ループ）",
    }),
    sparks: p.int({
      default: 3,
      min: 0,
      max: 12,
      hardMin: 0,
      hardMax: 24,
      animatable: false,
      doc: "炎の上へ舞い上がる 2px 火の粉の本数（0 で火の粉なし）",
    }),
    ramp: p.ramp({
      doc: '炎の温度ランプ（暗い外炎 → 橙 → 黄 → 白熱芯、4〜5 色。例: "@fire"）。省略時は標準の 4 色炎',
    }),
    outlineColor: p.color({ default: "", optional: true, doc: "省略可。炎外周の 1px 輪郭色" }),
    seed: p.int({ default: 1, min: 0, max: 9999, animatable: false, doc: "揺らぎ位相の決定的シード" }),
  },
  example: {
    cx: 16,
    baseY: 26,
    width: 14,
    height: 19,
    tongues: 3,
    sparks: 3,
    ramp: "@fire",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const cx = ctx.number("cx");
    const baseY = ctx.number("baseY");
    const fw = Math.max(3, ctx.number("width"));
    const fh = Math.max(3, ctx.number("height"));
    const tongues = ctx.int("tongues");
    const turb = ctx.number("turbulence");
    const cycles = ctx.int("cycles");
    const sparks = ctx.int("sparks");
    const rampVal = ctx.ramp("ramp");
    const outlineColor = ctx.color("outlineColor");
    const seed = ctx.int("seed");

    const colors: readonly Rgba[] =
      rampVal.ramp && rampVal.ramp.colors.length >= 2 ? rampVal.ramp.colors : DEFAULT_FIRE;
    const t = ctx.evalCtx.t;
    const phaseT = t * cycles * TAU;

    const halfW = fw * 0.5;
    const topY = baseY - fh;
    const minX = Math.max(0, Math.floor(cx - halfW - 4));
    const maxX = Math.min(w - 1, Math.ceil(cx + halfW + 4));
    const minY = Math.max(0, Math.floor(topY - 4));
    const maxY = Math.min(h - 1, Math.ceil(baseY + 2));

    // 炎の舌ごとの位相オフセットを事前計算
    const tongueSpecs = Array.from({ length: tongues }, (_, i) => {
      const spread = tongues === 1 ? 0 : (i / (tongues - 1) - 0.5) * 1.15;
      const ph = hash01(i * 19 + 5, seed * 7 + 3, seed) * TAU;
      const hScale = 0.76 + (1 - Math.abs(spread) * 0.5) * 0.26 + (hash01(i * 31, seed, seed) - 0.5) * 0.14;
      return { spread, ph, hScale };
    });

    const mask = new Uint8Array(w * h);

    for (let y = minY; y <= maxY; y++) {
      // u = 0（底）.. 1（先端）
      const u = (baseY - y) / fh;
      if (u < -0.18 || u > 1.08) continue;

      // 高さに応じて上へ走る横揺れ（周期完全一致）
      const mainSway =
        Math.sin(u * 4.2 - phaseT + seed * 0.7) * halfW * 0.28 * turb * Math.max(0, u) +
        Math.sin(u * 7.5 - phaseT * 2 + seed * 1.3) * halfW * 0.12 * turb * Math.max(0, u);

      for (let x = minX; x <= maxX; x++) {
        // 1. 基本の丸底しずくポテンシャル
        const dxMain = (x - (cx + mainSway)) / Math.max(1, halfW);
        // 底は丸く膨らみ、上に向かってすぼまる輪郭幅
        const baseRound = u < 0 ? Math.sqrt(Math.max(0, 1 - (u / 0.18) ** 2)) : 1;
        const taper = Math.pow(Math.max(0, 1 - Math.max(0, u)), 0.72) * baseRound;
        const coreDist = Math.abs(dxMain) / Math.max(0.08, taper);
        let temp = Math.max(0, 1 - coreDist * coreDist);

        // 2. 立ち上る炎の舌を加算融合
        for (const tg of tongueSpecs) {
          const tu = u / tg.hScale;
          if (tu < 0 || tu > 1) continue;
          const tgSway = Math.sin(tu * 5.0 - phaseT + tg.ph) * halfW * 0.34 * turb * tu;
          const tgCx = cx + tg.spread * halfW * (1 - tu * 0.55) + tgSway;
          const tgHalfW = halfW * 0.42 * Math.pow(1 - tu, 0.85);
          const d = Math.abs(x - tgCx) / Math.max(0.6, tgHalfW);
          if (d < 1.2) {
            const val = Math.max(0, 1 - d * d) * (1 - tu * 0.42) * 0.78;
            if (val > temp) temp = val;
          }
        }

        // 先端の揺らぎチリつき
        const flicker = Math.sin(u * 9.0 - phaseT * 2 + (x - cx) * 0.6 + seed) * 0.08 * turb;
        const effTemp = temp + flicker * Math.max(0, u);
        if (effTemp < 0.22) continue;

        // 炎の芯は底近くの中央ほど高温（白熱コアが底に収まり、上へ行くほど黄→橙→深紅へ自然に抜ける）
        const coreBoost =
          Math.max(0, 1 - Math.hypot((x - (cx + mainSway * 0.3)) / (halfW * 0.46), (u - 0.2) / 0.34)) * 0.46;
        const heat = Math.max(0, Math.min(1, ((effTemp - 0.22) / 0.78) * 0.68 + coreBoost));
        const col = pickRampTone(colors, heat);
        const hv = Math.max(80, Math.min(252, Math.round(90 + heat * 160)));
        out.setPixel(x, y, col, 0, hv, 1, false);
        out.emissiveMap[y * w + x] = Math.max(140, Math.min(255, Math.round(140 + heat * 115)));
        mask[y * w + x] = 1;
      }
    }

    // 3. 任意の 1px 外周輪郭（炎本体）
    if (outlineColor && outlineColor[3] > 0) {
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          if (mask[y * w + x] === 1) continue;
          const touches =
            (x > 0 && mask[y * w + x - 1] === 1) ||
            (x + 1 < w && mask[y * w + x + 1] === 1) ||
            (y > 0 && mask[(y - 1) * w + x] === 1) ||
            (y + 1 < h && mask[(y + 1) * w + x] === 1);
          if (touches) {
            out.setPixel(x, y, outlineColor, 0, 56, 1, false);
          }
        }
      }
    }

    // 4. 完全ループで舞い上がる火の粉（2px 縦すじで孤立ドット警告も出ない）
    for (let i = 0; i < sparks; i++) {
      const ph = hash01(i * 23 + 7, seed * 13 + 5, seed);
      const age = posMod(t * cycles + ph, 1); // 0..1 連続ループ
      if (age < 0.08 || age > 0.92) continue;
      const startOff = (hash01(i * 41 + 3, seed * 17, seed) - 0.5) * fw * 0.65;
      const sx = Math.round(cx + startOff + Math.sin(age * TAU + ph * TAU) * (halfW * 0.35));
      const sy = Math.round(baseY - fh * (0.55 + age * 0.68));
      const sparkHeat = Math.max(0.2, 1 - age * 0.85);
      const col = pickRampTone(colors, sparkHeat);
      if (sx >= 1 && sx < w - 1 && sy >= 1 && sy < h - 2) {
        out.setPixel(sx, sy, col, 0, 220, 2, false);
        out.emissiveMap[sy * w + sx] = 240;
        // 2px の縦火の粉にして勢いと清潔さを両立
        const tailCol = pickRampTone(colors, Math.max(0, sparkHeat - 0.35));
        out.setPixel(sx, sy + 1, tailCol, 0, 180, 2, false);
        out.emissiveMap[(sy + 1) * w + sx] = 185;
      }
    }

    return out;
  },
});
