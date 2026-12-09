import { hash01, posMod } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const VFX_WEATHER_MODES = ["rain", "snow", "fireflies", "petals"] as const;
export type VfxWeatherMode = (typeof VFX_WEATHER_MODES)[number];

const TAU = Math.PI * 2;

const DEFAULT_RAIN_RAMP: readonly Rgba[] = [
  [92, 134, 184, 255],
  [164, 212, 246, 255],
  [230, 248, 255, 255],
];

const DEFAULT_SNOW_RAMP: readonly Rgba[] = [
  [158, 188, 224, 255],
  [222, 238, 252, 255],
  [252, 254, 255, 255],
];

const DEFAULT_FIREFLY_RAMP: readonly Rgba[] = [
  [136, 198, 72, 255],
  [226, 246, 108, 255],
  [255, 254, 210, 255],
];

const DEFAULT_PETAL_RAMP: readonly Rgba[] = [
  [196, 86, 128, 255],
  [244, 152, 184, 255],
  [255, 224, 236, 255],
];

function defaultWeatherRamp(mode: VfxWeatherMode): readonly Rgba[] {
  switch (mode) {
    case "rain":
      return DEFAULT_RAIN_RAMP;
    case "snow":
      return DEFAULT_SNOW_RAMP;
    case "fireflies":
      return DEFAULT_FIREFLY_RAMP;
    case "petals":
      return DEFAULT_PETAL_RAMP;
  }
}

function plot(out: PixelBuffer, x: number, y: number, col: Rgba, em: number): void {
  if (x < 0 || x >= out.width || y < 0 || y >= out.height) return;
  const idx = y * out.width + x;
  out.setPixel(x, y, [col[0], col[1], col[2], 255], 0, 200, 0);
  if (em > 0) out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, em);
}

export default defineNode({
  type: "vfx.weather",
  summary:
    "完全シームレスループの天候パーティクル VFX（rain=斜め雨筋＋地面水ハネ / snow=遠近2層ゆらぎ雪 / fireflies=発光蛍＋emissiveMap / petals=舞い散る花びら・落ち葉）。",
  inputs: {
    in: { optional: true, doc: "任意の下地画像（省略時は透明キャンバスへ天候粒子のみ描く）" },
  },
  params: {
    mode: p.enum({
      default: "rain",
      options: VFX_WEATHER_MODES,
      doc: "天候種別（rain / snow / fireflies / petals）。",
    }),
    count: p.int({ default: 20, min: 2, max: 160, hardMin: 1, hardMax: 400, doc: "天候粒子の個数。" }),
    wind: p.number({ default: 0.35, min: -2, max: 2, hardMin: -4, hardMax: 4, doc: "横風（正で右流し、負で左流し）。" }),
    speed: p.number({
      default: 1.0,
      min: 0.25,
      max: 4.0,
      hardMin: 0.25,
      hardMax: 8.0,
      doc: "1 ループあたりの落下・移動サイクル倍率（内部で整数周期化して完全シームレスループ保証）。",
    }),
    length: p.int({ default: 6, min: 2, max: 24, hardMin: 1, hardMax: 48, doc: "rain 時の雨筋長さ（px）。" }),
    groundY: p.int({
      default: -1,
      min: -1,
      max: 512,
      hardMin: -1,
      hardMax: 1024,
      doc: "rain 時の地面水ハネ発生 Y（負値でキャンバス下端付近を自動設定）。",
    }),
    ramp: p.ramp({ default: "", doc: "粒子の遠近・明滅カラーランプ（省略時はモード既定色）。" }),
    color: p.color({ default: "", optional: true, doc: "単色で統一したい場合の指定色。" }),
    emissive: p.int({ default: 235, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "fireflies の HD-2D 自発光強度。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "粒子配置の決定論シード。" }),
  },
  example: {
    in: "bg",
    mode: "petals",
    count: 18,
    wind: 0.5,
    ramp: "@petal",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const mode = ctx.enumVal("mode") as VfxWeatherMode;
    const count = Math.max(1, ctx.int("count"));
    const wind = ctx.number("wind");
    const speed = Math.max(0.25, ctx.number("speed"));
    const length = Math.max(1, ctx.int("length"));
    const groundYParam = ctx.int("groundY");
    const rampRes = ctx.ramp("ramp");
    const colorParam = ctx.color("color");
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const seed = ctx.int("seed");

    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : defaultWeatherRamp(mode);
    const farCol: Rgba = colorParam && colorParam[3] > 0 ? colorParam : ramp[0]!;
    const midCol: Rgba = colorParam && colorParam[3] > 0 ? colorParam : ramp[Math.floor((ramp.length - 1) * 0.5)]!;
    const nearCol: Rgba = colorParam && colorParam[3] > 0 ? colorParam : ramp[ramp.length - 1]!;

    const t = ctx.evalCtx.t;
    const groundY = groundYParam >= 0 ? Math.min(h - 1, groundYParam) : Math.max(4, h - 3);
    const baseCycY = Math.max(1, Math.round(speed));

    if (mode === "rain") {
      const slopeX = Math.max(-1.2, Math.min(1.2, wind * 0.55));
      for (let i = 0; i < count; i++) {
        const isNear = i % 3 !== 0;
        const cycY = isNear ? baseCycY + 1 : baseCycY;
        const cycX = Math.round(wind * cycY);
        const x0 = hash01(i, seed, 3) * w;
        const y0 = hash01(i, seed, 7) * h;

        const curX = posMod(Math.round(x0 + t * cycX * w), w);
        const curY = posMod(Math.round(y0 + t * cycY * h), h);
        const dropLen = isNear ? length : Math.max(2, Math.round(length * 0.6));
        const col = isNear ? nearCol : farCol;
        const tipCol = isNear ? midCol : farCol;

        // 地面到達付近では水ハネ王冠を描く
        if (curY >= groundY - 1 && curY <= groundY + 2) {
          const sx = curX;
          const sy = groundY;
          plot(out, sx - 1, sy, col, 0);
          plot(out, sx + 1, sy, col, 0);
          plot(out, sx - 2, sy - 1, tipCol, 0);
          plot(out, sx + 2, sy - 1, tipCol, 0);
          continue;
        }
        if (curY > groundY + 2) continue;

        for (let k = 0; k < dropLen; k++) {
          const px = posMod(Math.round(curX - slopeX * k), w);
          const py = curY - k;
          if (py < 0 || py > groundY) continue;
          plot(out, px, py, k === 0 ? col : tipCol, 0);
        }
      }
      return out;
    }

    if (mode === "snow") {
      for (let i = 0; i < count; i++) {
        const isNear = i % 3 === 0;
        const cycY = isNear ? Math.max(1, baseCycY) : 1;
        const cycX = Math.round(wind * cycY);
        const phase = hash01(i, seed, 13) * TAU;
        const swayAmp = isNear ? 3.0 : 1.6;
        const x0 = hash01(i, seed, 17) * w;
        const y0 = hash01(i, seed, 19) * h;

        const px = posMod(Math.round(x0 + t * cycX * w + Math.sin(t * TAU * cycY + phase) * swayAmp), w);
        const py = posMod(Math.round(y0 + t * cycY * h), h);

        if (isNear) {
          // 2×2 の柔らかな雪片（孤立 1px を避けて存在感を出す）
          plot(out, px, py, nearCol, 0);
          plot(out, posMod(px + 1, w), py, midCol, 0);
          plot(out, px, posMod(py + 1, h), midCol, 0);
        } else {
          // 遠景 1px 雪粒（縦 2px の微小塊または 1px）
          plot(out, px, py, farCol, 0);
        }
      }
      return out;
    }

    if (mode === "fireflies") {
      for (let i = 0; i < count; i++) {
        const cx0 = hash01(i, seed, 23) * w;
        const cy0 = (0.18 + hash01(i, seed, 29) * 0.72) * h;
        const phX = hash01(i, seed, 31) * TAU;
        const phY = hash01(i, seed, 37) * TAU;
        const phGlow = hash01(i, seed, 41) * TAU;
        const rx = 3 + hash01(i, seed, 43) * Math.min(12, w * 0.14);
        const ry = 2 + hash01(i, seed, 47) * Math.min(8, h * 0.14);

        // Lissajous 軌道で 0..1 完全シームレスループ
        const driftX = Math.round(wind * baseCycY) * t * w * 0.12;
        const px = posMod(Math.round(cx0 + driftX + Math.sin(t * TAU + phX) * rx), w);
        const py = Math.max(1, Math.min(h - 2, Math.round(cy0 + Math.cos(t * TAU * 2 + phY) * ry)));

        const pulse = 0.5 + 0.5 * Math.sin(t * TAU + phGlow);
        if (pulse > 0.55) {
          // 明滅ピーク：明るい白金芯＋十字 1px 光暈（半透明ゼロ・高 emissiveMap）
          plot(out, px, py, nearCol, emissiveVal);
          plot(out, px - 1, py, midCol, Math.round(emissiveVal * 0.7));
          plot(out, px + 1, py, midCol, Math.round(emissiveVal * 0.7));
          plot(out, px, py - 1, farCol, Math.round(emissiveVal * 0.5));
          plot(out, px, py + 1, farCol, Math.round(emissiveVal * 0.5));
        } else if (pulse > 0.22) {
          plot(out, px, py, midCol, Math.round(emissiveVal * 0.75));
          plot(out, px + 1, py, farCol, Math.round(emissiveVal * 0.45));
        } else {
          plot(out, px, py, farCol, Math.round(emissiveVal * 0.35));
        }
      }
      return out;
    }

    // mode === "petals": 舞い散る桜花びら／落ち葉（2×2〜3×2 の反転フラッター形状・完全ループ）
    for (let i = 0; i < count; i++) {
      const isNear = i % 2 === 0;
      const cycY = Math.max(1, baseCycY);
      const cycX = wind >= 0 ? Math.max(1, Math.round(Math.abs(wind) * cycY)) : -Math.max(1, Math.round(Math.abs(wind) * cycY));
      const x0 = hash01(i, seed, 53) * w;
      const y0 = hash01(i, seed, 59) * h;
      const phase = hash01(i, seed, 61) * TAU;
      const flutter = Math.sin(t * TAU * 2 + phase);

      const px = posMod(Math.round(x0 + t * cycX * w + Math.cos(t * TAU + phase) * (isNear ? 4.5 : 2.5)), w);
      const py = posMod(Math.round(y0 + t * cycY * h + Math.sin(t * TAU * 2 + phase) * 2.2), h);

      if (isNear) {
        if (flutter >= 0) {
          // 右下がり 3px 花びら
          plot(out, px, py, nearCol, 0);
          plot(out, posMod(px + 1, w), py, midCol, 0);
          plot(out, posMod(px + 1, w), posMod(py + 1, h), farCol, 0);
        } else {
          // 翻った横 2px 花びら
          plot(out, px, py, midCol, 0);
          plot(out, posMod(px + 1, w), posMod(py - 1, h), nearCol, 0);
          plot(out, px, posMod(py + 1, h), farCol, 0);
        }
      } else {
        // 遠景の小さな 2px 花びら
        plot(out, px, py, midCol, 0);
        plot(out, posMod(px + 1, w), py, farCol, 0);
      }
    }

    return out;
  },
});
