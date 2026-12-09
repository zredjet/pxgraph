import { hash01, posMod } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const TAU = Math.PI * 2;
const DEFAULT_WATER: readonly Rgba[] = [
  [36, 78, 138, 255],
  [54, 126, 194, 255],
  [104, 192, 232, 255],
  [216, 246, 255, 255],
];

export default defineNode({
  type: "vfx.waterfall",
  summary:
    "完全シームレスループするピクセル滝・水流・白波・しぶきを生成する。縦筋スクロール・落ち口の白波・滝つぼの泡と跳ねる飛沫を 1 ノードで描き、高さマップ＋高光沢スペキュラマップも書き出す",
  inputs: {},
  params: {
    x: p.int({ default: 8, doc: "滝の左端 X 座標（px）" }),
    y: p.int({ default: 4, doc: "滝の落ち口 Y 座標（px）" }),
    w: p.int({ default: 16, min: 4, max: 128, hardMin: 3, hardMax: 256, doc: "滝の幅（px）" }),
    h: p.int({ default: 28, min: 6, max: 128, hardMin: 4, hardMax: 256, doc: "滝の高さ（px）" }),
    ramp: p.ramp({ doc: '水流のパレットランプ（濃青 → 青 → 水色 → 白波。例: "@water"）。省略時は既定の 4 色水ランプ' }),
    foamColor: p.color({ default: "#eefaff", optional: true, doc: "滝つぼの白波・飛沫の最明色" }),
    streams: p.int({ default: 4, min: 1, max: 16, hardMin: 1, hardMax: 32, animatable: false, doc: "水流の縦筋の本数" }),
    cycles: p.int({ default: 1, min: 1, max: 4, hardMin: 1, hardMax: 8, animatable: false, doc: "1 ループ（t=0..1）あたりのスクロール周期数（整数で完全ループ）" }),
    splashHeight: p.int({ default: 5, min: 0, max: 16, hardMin: 0, hardMax: 32, doc: "滝つぼの白波・しぶきの高さ（px。0 でなし）" }),
    edgeFoam: p.bool({ default: true, doc: "true のとき滝の左右端と落ち口へ白い水流ラインを入れる" }),
    seed: p.int({ default: 7, min: 0, max: 9999, animatable: false, doc: "水流パターンの決定的シード" }),
  },
  example: {
    x: 8,
    y: 4,
    w: 16,
    h: 28,
    ramp: "@water",
    streams: 4,
    cycles: 1,
    splashHeight: 5,
  },
  execute(ctx) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const out = new PixelBuffer(cw, ch);

    const x0 = ctx.int("x");
    const y0 = ctx.int("y");
    const ww = ctx.int("w");
    const hh = ctx.int("h");
    const rampVal = ctx.ramp("ramp");
    const foamColor = ctx.color("foamColor");
    const streams = ctx.int("streams");
    const cycles = ctx.int("cycles");
    const splashH = ctx.int("splashHeight");
    const edgeFoam = ctx.bool("edgeFoam");
    const seed = ctx.int("seed");

    const colors: readonly Rgba[] =
      rampVal.ramp && rampVal.ramp.colors.length >= 2 ? rampVal.ramp.colors : DEFAULT_WATER;
    const white: Rgba = foamColor && foamColor[3] > 0 ? foamColor : colors[colors.length - 1]!;
    const t = ctx.evalCtx.t;
    const periodH = Math.max(8, Math.min(24, hh));
    const scrollPx = Math.round(t * cycles * periodH);

    // 縦筋の列位置と位相を決める
    const streamCols = Array.from({ length: streams }, (_, i) => {
      const frac = (i + 0.5) / streams;
      const jitter = (hash01(i * 17 + 3, seed, seed) - 0.5) * 0.45 / streams;
      const cx = Math.max(1, Math.min(ww - 2, Math.round((frac + jitter) * (ww - 1))));
      const phase = Math.floor(hash01(i * 31 + 7, seed * 3, seed) * periodH);
      const segLen = 3 + Math.floor(hash01(i * 13 + 11, seed * 5, seed) * 4);
      return { cx, phase, segLen };
    });

    const bodyBottom = y0 + hh - Math.max(0, Math.floor(splashH * 0.5));

    // 1. 滝本体（縦筋スクロール＋丸みある側面陰影）
    for (let ly = 0; ly < hh; ly++) {
      const py = y0 + ly;
      if (py < 0 || py >= ch) continue;
      if (py > bodyBottom) continue;

      const u = ly / Math.max(1, hh - 1);
      // 落ち口はわずかに丸く入り、下へ向かってわずかに広がる
      const inset = ly === 0 ? 1 : 0;

      for (let lx = inset; lx < ww - inset; lx++) {
        const px = x0 + lx;
        if (px < 0 || px >= cw) continue;

        const nx = (lx + 0.5) / ww * 2 - 1; // -1..1
        // ベース色調: 中央が明るく左右端が深い青（滝つぼ近くでわずかに白みが増す）
        let tone = 0.44 - Math.abs(nx) * 0.34 + u * 0.08;

        // 落ち口（上 2px）は白く泡立つカーブ
        const crestWave = Math.round(Math.sin((lx / Math.max(2, ww) * 2 + t * cycles) * TAU) * 0.6);
        if (ly <= 1 + Math.max(0, crestWave)) {
          tone = Math.max(tone, ly === 0 ? 0.92 : 0.72);
        }

        // 縦スクロール筋（完全周期）
        const sy = posMod(ly - scrollPx, periodH);
        const colNoise = hash01(lx + seed * 7, Math.floor(sy / 3) + seed * 11, seed);
        if (colNoise > 0.72) tone += 0.22;
        else if (colNoise < 0.22) tone -= 0.14;

        for (const st of streamCols) {
          if (Math.abs(lx - st.cx) <= 0) {
            const localSy = posMod(ly - scrollPx + st.phase, periodH);
            if (localSy < st.segLen) {
              tone = Math.max(tone, 0.88);
            } else if (localSy === st.segLen || localSy === periodH - 1) {
              tone = Math.max(tone, 0.64);
            }
          }
        }

        // 左右エッジの白い縁筋
        if (edgeFoam && (lx === inset || lx === ww - 1 - inset)) {
          const edgePhase = posMod(ly - scrollPx + (lx === inset ? 0 : 4), 6);
          if (edgePhase < 4) tone = Math.max(tone, 0.68);
        }

        const clamped = Math.max(0, Math.min(1, tone));
        const col = clamped >= 0.92 ? white : pickRampTone(colors, clamped);
        const hv = Math.round(115 + (1 - nx * nx) * 85 + clamped * 35);
        out.setPixel(px, py, col, rampVal.rampId, Math.min(252, hv), 1, false);
        const idx = py * cw + px;
        out.specularMap[idx] = Math.min(255, Math.round(170 + clamped * 80));
      }
    }

    // 2. 滝つぼの沸き立つ白波クラスター＆跳ねる 2px 飛沫
    if (splashH > 0) {
      const basePoolY = y0 + hh - 1;
      const puffCount = Math.max(3, Math.ceil(ww / 3));
      for (let i = 0; i < puffCount; i++) {
        const pf = puffCount === 1 ? 0.5 : i / (puffCount - 1);
        const ph = hash01(i * 29 + 5, seed * 13, seed) * TAU;
        const bob = Math.sin(t * cycles * TAU + ph);
        const pcx = x0 + Math.round(pf * (ww - 1) + Math.sin(t * cycles * TAU + ph * 1.5) * 0.8);
        const pcy = basePoolY - Math.round((0.35 + 0.35 * (bob * 0.5 + 0.5)) * splashH);
        const radX = Math.max(2, Math.round(1.6 + (bob * 0.5 + 0.5) * 1.2));
        const radY = Math.max(1, Math.round(1.2 + (bob * 0.5 + 0.5) * (splashH * 0.32)));

        for (let dy = -radY; dy <= radY; dy++) {
          for (let dx = -radX; dx <= radX; dx++) {
            const dist = (dx * dx) / (radX * radX + 0.2) + (dy * dy) / (radY * radY + 0.2);
            if (dist > 1) continue;
            const px = pcx + dx;
            const py = pcy + dy;
            if (px < 0 || px >= cw || py < 0 || py >= ch) continue;
            const isTop = dy <= 0 && dist < 0.72;
            const col = isTop ? white : pickRampTone(colors, 0.72);
            out.setPixel(px, py, col, 0, isTop ? 235 : 190, 2, false);
            out.specularMap[py * cw + px] = 240;
          }
        }
      }

      // 滝つぼ底の横帯フォーム
      for (let lx = -1; lx <= ww; lx++) {
        const px = x0 + lx;
        const py = basePoolY;
        if (px < 0 || px >= cw || py < 0 || py >= ch) continue;
        const wv = Math.sin((lx * 0.7 - t * cycles * TAU) + seed);
        if (lx < 0 || lx >= ww) {
          if (wv < 0.2) continue;
        }
        const col = wv > 0 ? white : pickRampTone(colors, 0.74);
        out.setPixel(px, py, col, 0, 220, 2, false);
        out.specularMap[py * cw + px] = 235;
      }

      // 跳ね上がる 2px 飛沫（孤立 1px を防ぐため 2px ペアで描く）
      const dropCount = Math.max(2, Math.min(6, Math.floor(ww / 4)));
      for (let i = 0; i < dropCount; i++) {
        const ph = hash01(i * 43 + 11, seed * 19, seed);
        const age = posMod(t * cycles + ph, 1);
        if (age < 0.12 || age > 0.88) continue;
        const side = i % 2 === 0 ? -1 : 1;
        const startX = x0 + (hash01(i * 19, seed, seed) * ww);
        const arc = Math.sin(((age - 0.12) / 0.76) * Math.PI);
        const dx = Math.round(startX + side * age * 3.5);
        const dy = Math.round(basePoolY - splashH * 0.6 - arc * (splashH + 2));
        if (dx >= 1 && dx < cw - 1 && dy >= 1 && dy < ch - 2) {
          out.setPixel(dx, dy, white, 0, 240, 3, false);
          out.setPixel(dx, dy + 1, pickRampTone(colors, 0.75), 0, 210, 3, false);
          out.specularMap[dy * cw + dx] = 250;
          out.specularMap[(dy + 1) * cw + dx] = 230;
        }
      }
    }

    return out;
  },
});
