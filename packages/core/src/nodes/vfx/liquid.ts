// Phase 14: `vfx.liquid` — 決定的・完全ループ 2D 流体（魔法薬・溶岩・水面・スライム液）。
// 任意の入力 `mask` の内側へぴったり収まる容器クリップに対応し、
// 周期調和波・液面メニスカス泡・上昇気泡・溶岩亀裂（Emissive 対応）・跳ね粒を整数グリッドで描く。

import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { bayerThreshold, PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

const TAU = Math.PI * 2;

export default defineNode({
  type: "vfx.liquid",
  summary: "完全ループ 2D 流体・液面（ポーション魔法薬・脈打つ溶岩・波打つ水面・スライム液。mask 容器クリップ対応）。",
  inputs: {
    mask: { optional: true, doc: "任意の容器マスク。指定時はマスクの不透明領域の内側だけに液体を描画する。" },
  },
  params: {
    x: p.int({ default: 0, doc: "液体領域の左上 X（mask 未指定時、または手動範囲）。" }),
    y: p.int({ default: 0, doc: "液体領域の左上 Y。" }),
    w: p.int({ default: 0, min: 0, max: 512, doc: "液体領域の幅（0 で mask の BBox またはキャンバス全幅を自動使用）。" }),
    h: p.int({ default: 0, min: 0, max: 512, doc: "液体領域の高さ（0 で mask の BBox またはキャンバス全高を自動使用）。" }),
    level: p.number({ default: 0.65, min: 0.05, max: 0.98, doc: "下端からの液面充填率（0.05〜0.98）。" }),
    style: p.enum({ default: "potion", options: ["potion", "lava", "water", "slime"] as const, doc: "流体スタイル（potion: 魔法薬＆気泡、lava: 溶岩亀裂＆発光、water: 清涼水面、slime: 粘性液）。" }),
    waveAmp: p.number({ default: 1.4, min: 0, max: 6, doc: "液面波の振幅（px）。" }),
    waveFreq: p.number({ default: 1.5, min: 0.3, max: 6, doc: "液面波の空間波数。" }),
    cycles: p.int({ default: 1, min: 1, max: 4, hardMin: 1, hardMax: 8, animatable: false, doc: "1 ループあたりの波周期数。" }),
    bubbles: p.int({ default: 6, min: 0, max: 24, hardMin: 0, hardMax: 48, animatable: false, doc: "ループ上昇する気泡／溶岩粒の数。" }),
    splash: p.number({ default: 0.25, min: 0, max: 1, doc: "液面上の跳ね飛沫粒の出現率。" }),
    ramp: p.ramp({ default: "", doc: "液体のパレットランプ（暗=底面〜明=液面・ハイライト）。" }),
    color: p.color({ default: "#38b764", optional: true, doc: "ランプ未指定時の単色。" }),
    foamColor: p.color({ default: "", optional: true, doc: "液面メニスカス／気泡のハイライト色（省略時はランプ最明色）。" }),
    emissive: p.int({ default: 0, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "HD-2D 自発光強度（溶岩や発光ポーション向け）。" }),
    dither: p.enum({ default: "bayer2", options: ["none", "bayer2", "bayer4"] as const, doc: "深さグラデーションの秩序ディザ方式。" }),
    height: p.int({ default: 190, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "液体表面の高さ値。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, doc: "気泡・亀裂パターンのシード。" }),
  },
  example: {
    mask: "flaskInner",
    level: 0.68,
    style: "potion",
    waveAmp: 1.5,
    bubbles: 6,
    ramp: "@potion",
    emissive: 140,
  },
  execute(ctx) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const out = new PixelBuffer(cw, ch);
    const mask = ctx.input("mask");

    let rx = ctx.int("x");
    let ry = ctx.int("y");
    let rw = ctx.int("w");
    let rh = ctx.int("h");

    if ((rw <= 0 || rh <= 0) && mask) {
      let minX = cw, minY = ch, maxX = -1, maxY = -1;
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          if (mask.rgba[(y * cw + x) * 4 + 3]! > 0) {
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < minX || maxY < minY) return out;
      rx = minX;
      ry = minY;
      rw = maxX - minX + 1;
      rh = maxY - minY + 1;
    } else {
      if (rw <= 0) rw = cw - rx;
      if (rh <= 0) rh = ch - ry;
    }

    const level = Math.max(0.05, Math.min(0.98, ctx.number("level")));
    const style = ctx.enumVal("style") as "potion" | "lava" | "water" | "slime";
    const waveAmp = Math.max(0, ctx.number("waveAmp"));
    const waveFreq = Math.max(0.1, ctx.number("waveFreq"));
    const cycles = Math.max(1, ctx.int("cycles"));
    const bubbles = Math.max(0, ctx.int("bubbles"));
    const splash = Math.max(0, Math.min(1, ctx.number("splash")));
    const rampInfo = ctx.ramp("ramp");
    const ramp = rampInfo.ramp;
    const fallbackCol = ctx.color("color") ?? ([56, 183, 100, 255] as const);
    const foamColor: Rgba =
      ctx.color("foamColor") ??
      (ramp && ramp.colors.length > 0 ? ramp.colors[ramp.colors.length - 1]! : ([235, 250, 255, 255] as const));
    const emissive = ctx.int("emissive");
    const ditherMode = ctx.enumVal("dither") as "none" | "bayer2" | "bayer4";
    const baseHeight = ctx.int("height");
    const seed = ctx.int("seed");

    const t = ctx.evalCtx.t;
    const th = t * TAU * cycles;
    const baseSurfaceY = ry + rh * (1 - level);
    const phaseSeed = hash01(seed, 11, 7) * TAU;

    const surfaceAt = (x: number): number => {
      const u = (x - rx) / Math.max(1, rw);
      const w1 = Math.sin(u * TAU * waveFreq + th + phaseSeed);
      const w2 = Math.sin(u * TAU * waveFreq * 2.0 - th * (style === "lava" ? 1 : 2) + phaseSeed * 1.7) * 0.4;
      return baseSurfaceY + (w1 + w2) * waveAmp;
    };

    const pickRampColor = (val01: number, px: number, py: number): Rgba => {
      if (!ramp || ramp.colors.length === 0) return fallbackCol;
      const d = bayerThreshold(ditherMode, px, py) * (1 / Math.max(2, ramp.colors.length));
      const idx = Math.max(0, Math.min(ramp.colors.length - 1, Math.round((val01 + d) * (ramp.colors.length - 1))));
      return ramp.colors[idx]!;
    };

    const insideMask = (x: number, y: number): boolean => {
      if (x < 0 || x >= cw || y < 0 || y >= ch) return false;
      if (!mask) return true;
      return mask.rgba[(y * cw + x) * 4 + 3]! > 0;
    };

    // 1. 液体本体＋メニスカス泡帯
    for (let x = rx; x < rx + rw; x++) {
      if (x < 0 || x >= cw) continue;
      const surfY = surfaceAt(x);
      const surfYi = Math.round(surfY);
      const depthSpan = Math.max(1, ry + rh - surfY);
      for (let y = surfYi; y < ry + rh; y++) {
        if (!insideMask(x, y)) continue;
        const depth = (y - surfY) / depthSpan; // 0 = 液面, 1 = 底面
        const isMeniscus = y <= surfYi;
        const isSubFoam = y === surfYi + 1 && style !== "lava" && (x + Math.round(t * 8)) % 3 !== 0;

        let col: Rgba;
        let emVal = emissive;
        let hv = Math.max(48, Math.min(252, Math.round(baseHeight + (1 - depth) * 28 - 10)));

        if (style === "lava") {
          // 溶岩: 脈動する白熱亀裂と冷えた黒曜表皮
          const nx = (x - rx) * 0.32;
          const ny = (y - ry) * 0.32;
          const ridge =
            Math.abs(Math.sin(nx + Math.cos(ny * 1.1 + th)) + Math.cos(ny - Math.sin(nx * 0.9 - th))) * 0.5;
          const hot = isMeniscus ? 0.95 : Math.max(0, Math.min(1, 1 - ridge * 0.85 - depth * 0.25));
          col = pickRampColor(hot, x, y);
          emVal = Math.max(emissive, Math.round(hot * 255));
          hv = Math.max(48, Math.min(252, Math.round(baseHeight + hot * 32)));
        } else if (isMeniscus) {
          col = foamColor;
          emVal = Math.min(255, Math.round(emissive * 1.2));
          hv = Math.min(255, baseHeight + 28);
        } else if (isSubFoam) {
          col = pickRampColor(0.84, x, y);
        } else {
          // 深さ＋横方向の曲面陰影（ガラス瓶中央をやや明るく）
          const u = (x - rx) / Math.max(1, rw);
          const bottleCurve = Math.sin(u * Math.PI) * 0.18;
          const shimmer = style === "water" ? Math.sin(u * TAU * 3 + y * 0.5 - th) * 0.08 : 0;
          const lit = Math.max(0.05, Math.min(0.95, 0.72 - depth * 0.58 + bottleCurve + shimmer));
          col = pickRampColor(lit, x, y);
          if (style === "potion") {
            emVal = Math.round(emissive * (0.65 + (1 - depth) * 0.35));
          }
        }

        out.setPixel(x, y, col, 0, hv);
        const idx = y * cw + x;
        if (emVal > 0) out.emissiveMap[idx] = Math.min(255, emVal);
        if (style === "water" || style === "potion") {
          out.specularMap[idx] = isMeniscus ? 190 : 90;
        }
      }
    }

    // 2. ループ上昇気泡（potion / water / slime）
    for (let i = 0; i < bubbles; i++) {
      const bxNorm = 0.14 + hash01(seed, i, 1) * 0.72;
      const startPhase = hash01(seed, i, 2);
      const speedMult = hash01(seed, i, 3) > 0.5 ? 2 : 1;
      const prog = (startPhase + t * speedMult * cycles) % 1;
      const bx = Math.round(rx + bxNorm * (rw - 1) + Math.sin(prog * TAU + i) * 0.8);
      const surfY = surfaceAt(bx);
      const bottomY = ry + rh - 2;
      if (bottomY <= surfY + 2) continue;
      const by = Math.round(bottomY - prog * (bottomY - (surfY + 1)));
      if (!insideMask(bx, by)) continue;
      out.setPixel(bx, by, foamColor, 0, Math.min(255, baseHeight + 36));
      const idx = by * cw + bx;
      if (emissive > 0) out.emissiveMap[idx] = Math.min(255, Math.round(emissive * 1.25));
      out.specularMap[idx] = 220;
    }

    // 3. 液面の跳ね飛沫粒（splash > 0）
    const splashCount = Math.round(splash * 4);
    for (let i = 0; i < splashCount; i++) {
      const phase = (hash01(seed, i, 31) + t * cycles) % 1;
      if (phase > 0.55) continue;
      const arc = Math.sin((phase / 0.55) * Math.PI);
      const sx = Math.round(rx + (0.2 + hash01(seed, i, 32) * 0.6) * (rw - 1));
      const surfY = surfaceAt(sx);
      const sy = Math.round(surfY - 1 - arc * (1.2 + waveAmp));
      if (!insideMask(sx, sy)) continue;
      out.setPixel(sx, sy, foamColor, 0, Math.min(255, baseHeight + 32));
      const idx = sy * cw + sx;
      if (emissive > 0) out.emissiveMap[idx] = Math.min(255, emissive);
    }

    return out;
  },
});
