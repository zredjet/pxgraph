import { colorLuma, parseHexColor, rgbToHsl, hslToRgb } from "../../graph/color";
import { PALETTE_PRESETS } from "../../graph/palettes";
import { VALID_LOOK_PRESETS } from "../../graph/style";
import type { LookPreset, Rgba } from "../../graph/types";
import { BAYER_2X2, FLAG_SHADOW, PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const LOOK_PRESETS = VALID_LOOK_PRESETS;

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function parsePaletteList(hexes: readonly string[]): Rgba[] {
  const out: Rgba[] = [];
  for (const h of hexes) {
    const c = parseHexColor(h);
    if (c) out.push(c);
  }
  return out;
}

const paletteCache = new Map<string, Rgba[]>();

function getPresetPalette(key: "nes" | "gameboy" | "pico8" | "sweetie16"): readonly Rgba[] {
  const cached = paletteCache.get(key);
  if (cached) return cached;
  const parsed = parsePaletteList(PALETTE_PRESETS[key]!);
  paletteCache.set(key, parsed);
  return parsed;
}

function nearestInList(r: number, g: number, b: number, list: readonly Rgba[]): Rgba {
  let best = list[0]!;
  let bestDist = Infinity;
  for (const c of list) {
    const dr = r - c[0];
    const dg = g - c[1];
    const db = b - c[2];
    const dist = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
    if (dist < bestDist) {
      bestDist = dist;
      best = c;
    }
  }
  return best;
}

export interface LookTransformOptions {
  dither?: number;
  contrast?: number;
  warmth?: number;
  strength?: number;
}

/**
 * 時代別・ハード別アートディレクションルック変換（純粋 TS・完全決定的・半透明ゼロ維持）。
 * `pixel.look` ノードと CLI `--look` / `pxgraph.style.json` の両方から共通利用する。
 */
export function applyLookToBuffer(
  src: PixelBuffer,
  preset: LookPreset,
  opts: LookTransformOptions = {},
): PixelBuffer {
  const out = src.clone();
  const strength = Math.max(0, Math.min(1, opts.strength ?? 1));
  if (preset === "none" || strength <= 0) return out;

  const ditherAmt = Math.max(0, Math.min(1, opts.dither ?? (preset === "gb" ? 0.28 : preset === "fc" ? 0.16 : 0.22)));
  const contrast = Math.max(0.5, Math.min(1.8, opts.contrast ?? 1.0));
  const warmth = Math.max(-1, Math.min(1, opts.warmth ?? 0));
  const w = src.width;
  const h = src.height;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p4 = idx * 4;
      const a = src.rgba[p4 + 3]!;
      if (a === 0 || (src.flags[idx]! & FLAG_SHADOW) !== 0) continue;

      const sr = src.rgba[p4]!;
      const sg = src.rgba[p4 + 1]!;
      const sb = src.rgba[p4 + 2]!;

      // 前処理: コントラスト＋色温度
      const bayer = BAYER_2X2[((y & 1) << 1) | (x & 1)]! - 0.375;
      let r = (sr - 128) * contrast + 128 + warmth * 18;
      let g = (sg - 128) * contrast + 128 + warmth * 6;
      let b = (sb - 128) * contrast + 128 - warmth * 16;

      let tr: number;
      let tg: number;
      let tb: number;

      if (preset === "gb") {
        // ゲームボーイ DMG 4 階調オリーブグリーン（知覚輝度＋秩序ディザ）
        const palGb = getPresetPalette("gameboy");
        const lum = colorLuma([clampByte(r), clampByte(g), clampByte(b), 255]);
        const dithered = Math.max(0, Math.min(1, (lum - 0.08) / 0.84 + bayer * ditherAmt * 0.45));
        const slot = Math.max(0, Math.min(3, Math.floor(dithered * 3.999)));
        const col = palGb[slot]!;
        tr = col[0];
        tg = col[1];
        tb = col[2];
      } else if (preset === "fc" || preset === "pico8" || preset === "sweetie16") {
        const pal = getPresetPalette(preset === "fc" ? "nes" : preset);
        // 8-bit FC は少し明快なコントラストへ寄せる
        const cBoost = preset === "fc" ? 1.12 : 1.04;
        const spread = ditherAmt * (preset === "fc" ? 26 : 22);
        const qr = clampByte((r - 128) * cBoost + 128 + bayer * spread);
        const qg = clampByte((g - 128) * cBoost + 128 + bayer * spread);
        const qb = clampByte((b - 128) * cBoost + 128 + bayer * spread);
        const col = nearestInList(qr, qg, qb, pal);
        tr = col[0];
        tg = col[1];
        tb = col[2];
      } else if (preset === "snes") {
        // 16-bit SFC 風: 15-bit RGB555 量子化＋豊かな彩度＋暖ハイライト/寒シャドウ色相シフト
        const [hue, sat, lig] = rgbToHsl(clampByte(r), clampByte(g), clampByte(b));
        const satBoost = Math.min(1, sat * 1.12);
        const ligAdj = Math.max(0.05, Math.min(0.96, (lig - 0.5) * 1.08 + 0.5));
        const hueShift = ligAdj > 0.62 ? (ligAdj - 0.62) * 14 : ligAdj < 0.35 ? -(0.35 - ligAdj) * 18 : 0;
        const [hr, hg, hb] = hslToRgb(hue + hueShift, satBoost, ligAdj);
        // 5bit 量子化（0..31 * 8.225）
        tr = clampByte(Math.round(hr / 8) * 8);
        tg = clampByte(Math.round(hg / 8) * 8);
        tb = clampByte(Math.round(hb / 8) * 8);
      } else {
        // hd2d: モダン HD-2D 風（深い冷色影＋高コントラスト＋黄金ハイライト＋引き締まった空気感）
        const lum = colorLuma([clampByte(r), clampByte(g), clampByte(b), 255]);
        const cR = (r - 122) * 1.18 + 122;
        const cG = (g - 122) * 1.18 + 122;
        const cB = (b - 122) * 1.18 + 122;
        // 暗部は冷たい藍紫、明部は温かい琥珀・黄金寄りへフィルム調グレーディング
        const shadowW = Math.max(0, (0.42 - lum) / 0.42);
        const highW = Math.max(0, (lum - 0.62) / 0.38);
        const gr = cR * (1 - shadowW * 0.22) + shadowW * 16 + highW * 24;
        const gg = cG * (1 - shadowW * 0.16) + shadowW * 20 + highW * 18;
        const gb = cB * (1 - shadowW * 0.05) + shadowW * 42 + highW * 4;
        // 上位 2% のハイライトを際立たせて 2.5D 光学感を演出
        const gleam = highW > 0.65 && bayer > -0.15 ? 12 : 0;
        tr = clampByte(gr + gleam);
        tg = clampByte(gg + gleam * 0.9);
        tb = clampByte(gb + gleam * 0.6);
      }

      if (strength < 1) {
        tr = clampByte(sr * (1 - strength) + tr * strength);
        tg = clampByte(sg * (1 - strength) + tg * strength);
        tb = clampByte(sb * (1 - strength) + tb * strength);
      }

      out.rgba[p4] = tr;
      out.rgba[p4 + 1] = tg;
      out.rgba[p4 + 2] = tb;
      out.rgba[p4 + 3] = a;
      out.rampId[idx] = 0;
    }
  }

  return out;
}

export default defineNode({
  type: "pixel.look",
  summary:
    "時代別・ハード別のアートディレクションルック変換（8-bit FC / GB 4階調 / 16-bit SNES / モダン HD-2D / PICO-8 / Sweetie16）を適用する。同じグラフから複数世代のルックへ自在に展開できる",
  inputs: {
    in: { doc: "ルック変換を適用する入力画像" },
  },
  params: {
    preset: p.enum({
      default: "snes",
      options: VALID_LOOK_PRESETS,
      doc: "時代別ルック（none=変換なし / fc=8-bit NES / gb=GB 4階調 / snes=16-bit RGB555 / hd2d=モダンHD-2D / pico8 / sweetie16）",
    }),
    dither: p.number({
      default: 0.22,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "パレット量子化・4階調時の Bayer 2×2 ディザ強度（0 でベタ量子化）",
    }),
    contrast: p.number({
      default: 1.0,
      min: 0.6,
      max: 1.5,
      hardMin: 0.5,
      hardMax: 1.8,
      doc: "変換前のコントラスト倍率",
    }),
    warmth: p.number({
      default: 0,
      min: -0.6,
      max: 0.6,
      hardMin: -1,
      hardMax: 1,
      doc: "色温度シフト（負で寒色・夜、正で暖色・夕焼け）",
    }),
    strength: p.number({
      default: 1.0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "ルック適用強度（0 で原画のまま、1 で 100% 適用）",
    }),
  },
  example: {
    in: "outlined",
    preset: "hd2d",
    dither: 0.2,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const preset = ctx.enumVal("preset") as LookPreset;
    return applyLookToBuffer(src, preset, {
      dither: ctx.number("dither"),
      contrast: ctx.number("contrast"),
      warmth: ctx.number("warmth"),
      strength: ctx.number("strength"),
    });
  },
});
