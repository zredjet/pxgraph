import {
  collectPaletteOpaqueColors,
  nearestColor,
  oklchToRgb,
  parseHexColor,
  rgbToOklch,
  shortestAngleDelta,
} from "../../graph/color";
import { PALETTE_PRESETS } from "../../graph/palettes";
import type { CompiledPalette, Rgba } from "../../graph/types";
import { DITHER_MODES, ditherThreshold, FLAG_SHADOW, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const GRADE_PRESETS = [
  "custom",
  "goldenHour",
  "moonlight",
  "underwater",
  "inferno",
  "toxic",
  "sepia",
  "cyberpunk",
  "dreamy",
] as const;
export type GradePreset = (typeof GRADE_PRESETS)[number];

export const GRADE_SNAP_PALETTES = [
  "none",
  "graph",
  "pico8",
  "sweetie16",
  "endesga32",
  "apollo",
  "gameboy",
  "nes",
] as const;
export type GradeSnapPalette = (typeof GRADE_SNAP_PALETTES)[number];

interface GradeMoodSpec {
  shadowTint: Rgba;
  midTint?: Rgba;
  highlightTint: Rgba;
  tintStrength: number;
  saturation: number;
  contrast: number;
  brightness: number;
  hueShift: number;
}

const MOOD_PRESETS: Readonly<Record<Exclude<GradePreset, "custom">, GradeMoodSpec>> = {
  goldenHour: {
    shadowTint: [58, 28, 72, 255],
    midTint: [216, 128, 72, 255],
    highlightTint: [255, 218, 124, 255],
    tintStrength: 0.64,
    saturation: 1.14,
    contrast: 1.08,
    brightness: 0.02,
    hueShift: 4,
  },
  moonlight: {
    shadowTint: [14, 22, 58, 255],
    midTint: [56, 86, 152, 255],
    highlightTint: [182, 222, 255, 255],
    tintStrength: 0.72,
    saturation: 0.72,
    contrast: 1.12,
    brightness: -0.07,
    hueShift: 0,
  },
  underwater: {
    shadowTint: [8, 36, 62, 255],
    midTint: [24, 136, 152, 255],
    highlightTint: [122, 246, 228, 255],
    tintStrength: 0.76,
    saturation: 0.96,
    contrast: 1.06,
    brightness: -0.02,
    hueShift: 0,
  },
  inferno: {
    shadowTint: [48, 10, 20, 255],
    midTint: [198, 56, 24, 255],
    highlightTint: [255, 198, 74, 255],
    tintStrength: 0.82,
    saturation: 1.24,
    contrast: 1.16,
    brightness: -0.02,
    hueShift: 0,
  },
  toxic: {
    shadowTint: [26, 14, 48, 255],
    midTint: [72, 168, 52, 255],
    highlightTint: [184, 255, 76, 255],
    tintStrength: 0.76,
    saturation: 1.18,
    contrast: 1.12,
    brightness: 0.01,
    hueShift: 0,
  },
  sepia: {
    shadowTint: [42, 26, 18, 255],
    midTint: [152, 118, 82, 255],
    highlightTint: [244, 222, 178, 255],
    tintStrength: 0.82,
    saturation: 0.24,
    contrast: 1.06,
    brightness: 0.01,
    hueShift: 0,
  },
  cyberpunk: {
    shadowTint: [38, 12, 86, 255],
    midTint: [186, 44, 168, 255],
    highlightTint: [82, 246, 255, 255],
    tintStrength: 0.72,
    saturation: 1.28,
    contrast: 1.16,
    brightness: 0.0,
    hueShift: 8,
  },
  dreamy: {
    shadowTint: [76, 52, 114, 255],
    midTint: [198, 142, 188, 255],
    highlightTint: [255, 224, 238, 255],
    tintStrength: 0.68,
    saturation: 0.88,
    contrast: 0.9,
    brightness: 0.06,
    hueShift: 0,
  },
};

const parsedPresetCache = new Map<string, Rgba[]>();

function getSnapPool(snap: GradeSnapPalette, graphPalette?: CompiledPalette): readonly Rgba[] {
  if (snap === "none") return [];
  if (snap === "graph") {
    return graphPalette ? collectPaletteOpaqueColors(graphPalette) : [];
  }
  const cached = parsedPresetCache.get(snap);
  if (cached) return cached;
  const hexes = PALETTE_PRESETS[snap] ?? [];
  const list: Rgba[] = [];
  for (const h of hexes) {
    const c = parseHexColor(h);
    if (c) list.push(c);
  }
  parsedPresetCache.set(snap, list);
  return list;
}

export interface GradeOptions {
  preset?: GradePreset;
  shadowTint?: Rgba | null;
  highlightTint?: Rgba | null;
  tintStrength?: number;
  saturation?: number;
  contrast?: number;
  brightness?: number;
  hueShift?: number;
  strength?: number;
  snapPalette?: GradeSnapPalette;
  dither?: DitherMode;
  preserveEmissive?: boolean;
  palette?: CompiledPalette;
}

/**
 * OKLCH 知覚色空間ベースのスプリットトーン＆ムード・カラーグレーディング。
 * 純粋 CPU・完全決定的・半透明ゼロ維持。
 */
export function applyGradeToBuffer(src: PixelBuffer, opts: GradeOptions): PixelBuffer {
  const out = src.clone();
  const strength = Math.max(0, Math.min(1, opts.strength ?? 1));
  if (strength <= 0.0001) return out;

  const preset = opts.preset ?? "custom";
  const spec: GradeMoodSpec =
    preset === "custom"
      ? {
          shadowTint: opts.shadowTint ?? [28, 36, 72, 255],
          highlightTint: opts.highlightTint ?? [255, 230, 180, 255],
          tintStrength: Math.max(0, Math.min(1, opts.tintStrength ?? 0.45)),
          saturation: Math.max(0, opts.saturation ?? 1.0),
          contrast: Math.max(0.2, opts.contrast ?? 1.0),
          brightness: opts.brightness ?? 0,
          hueShift: opts.hueShift ?? 0,
        }
      : {
          ...MOOD_PRESETS[preset],
          // プリセット時でもユーザーの saturation / contrast / brightness / hueShift の相対調整を乗算・加算できる
          saturation: MOOD_PRESETS[preset].saturation * Math.max(0, opts.saturation ?? 1.0),
          contrast: MOOD_PRESETS[preset].contrast * Math.max(0.2, opts.contrast ?? 1.0),
          brightness: MOOD_PRESETS[preset].brightness + (opts.brightness ?? 0),
          hueShift: MOOD_PRESETS[preset].hueShift + (opts.hueShift ?? 0),
        };

  const [, shC, shH] = rgbToOklch(spec.shadowTint[0], spec.shadowTint[1], spec.shadowTint[2]);
  const midInfo = spec.midTint ? rgbToOklch(spec.midTint[0], spec.midTint[1], spec.midTint[2]) : null;
  const [, hiC, hiH] = rgbToOklch(spec.highlightTint[0], spec.highlightTint[1], spec.highlightTint[2]);

  const snapMode = opts.snapPalette ?? "none";
  const snapPool = getSnapPool(snapMode, opts.palette);
  const ditherMode = opts.dither ?? "none";
  const preserveEmissive = opts.preserveEmissive ?? true;

  const w = src.width;
  const h = src.height;
  // ディザなし時は座標非依存の純粋写像なので (r,g,b,isEm) -> packedRgb をフレーム内キャッシュする（0 バイト等価）
  const useDither = ditherMode !== "none" && snapPool.length > 0;
  const colorCache = useDither ? null : new Map<number, number>();

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p4 = idx * 4;
      const a = src.rgba[p4 + 3]!;
      if (a === 0 || (src.flags[idx]! & FLAG_SHADOW) !== 0) continue;

      const sr = src.rgba[p4]!;
      const sg = src.rgba[p4 + 1]!;
      const sb = src.rgba[p4 + 2]!;
      const isEm = preserveEmissive && src.emissiveMap[idx]! > 0;
      const cacheKey = colorCache ? (sr << 17) | (sg << 9) | (sb << 1) | (isEm ? 1 : 0) : 0;
      if (colorCache) {
        const hit = colorCache.get(cacheKey);
        if (hit !== undefined) {
          out.rgba[p4] = (hit >>> 16) & 255;
          out.rgba[p4 + 1] = (hit >>> 8) & 255;
          out.rgba[p4 + 2] = hit & 255;
          out.rampId[idx] = 0;
          if (out.rampStep) out.rampStep[idx] = 0;
          continue;
        }
      }
      const localStrength = isEm ? strength * 0.35 : strength;

      const [L0, C0, H0] = rgbToOklch(sr, sg, sb);
      let L = Math.max(0.03, Math.min(0.98, (L0 - 0.5) * spec.contrast + 0.5 + spec.brightness));
      let C = Math.max(0, Math.min(0.36, C0 * spec.saturation));
      let H = (H0 + spec.hueShift + 360) % 360;

      // 3 帯域（シャドウ／中間調／ハイライト）連続 OKLCH カラールックアップ
      if (spec.tintStrength > 0.001) {
        const shW = Math.pow(Math.max(0, 1 - L0), 1.45) * spec.tintStrength;
        const hiW = Math.pow(Math.max(0, L0), 1.45) * spec.tintStrength;
        const midW = midInfo ? 4 * L0 * (1 - L0) * spec.tintStrength * 0.72 : 0;

        if (midInfo && midW > 0.001 && midInfo[1] >= 0.01) {
          if (C < 0.02) {
            H = midInfo[2];
            C = C + midInfo[1] * midW * 0.6;
          } else {
            H = H + shortestAngleDelta(H, midInfo[2]) * midW * 0.88;
            C = C * (1 - midW * 0.25) + midInfo[1] * midW * 0.45;
          }
        }
        if (shW > 0.001 && shC >= 0.01) {
          if (C < 0.02) {
            H = shH;
            C = C + shC * shW * 0.65;
          } else {
            H = H + shortestAngleDelta(H, shH) * shW * 0.82;
            C = C * (1 - shW * 0.25) + shC * shW * 0.44;
          }
        }
        if (hiW > 0.001 && hiC >= 0.01) {
          if (C < 0.02) {
            H = hiH;
            C = C + hiC * hiW * 0.55;
          } else {
            H = H + shortestAngleDelta(H, hiH) * hiW * 0.82;
            C = C * (1 - hiW * 0.28) + hiC * hiW * 0.4;
          }
        }
      }

      if (useDither) {
        L = Math.max(0.02, Math.min(0.99, L + ditherThreshold(ditherMode, x, y) * 0.075));
      }

      const [gr, gg, gb] = oklchToRgb(L, C, H);
      let rr = localStrength >= 0.999 ? gr : Math.round(sr + (gr - sr) * localStrength);
      let rg = localStrength >= 0.999 ? gg : Math.round(sg + (gg - sg) * localStrength);
      let rb = localStrength >= 0.999 ? gb : Math.round(sb + (gb - sb) * localStrength);

      if (snapPool.length > 0) {
        const snapped = nearestColor([rr, rg, rb, 255], snapPool);
        rr = snapped[0];
        rg = snapped[1];
        rb = snapped[2];
      }

      if (colorCache) {
        colorCache.set(cacheKey, (rr << 16) | (rg << 8) | rb);
      }

      out.rgba[p4] = rr;
      out.rgba[p4 + 1] = rg;
      out.rgba[p4 + 2] = rb;
      out.rgba[p4 + 3] = a;
      out.rampId[idx] = 0;
      if (out.rampStep) out.rampStep[idx] = 0;
    }
  }

  return out;
}

export default defineNode({
  type: "pixel.grade",
  summary:
    "OKLCH 知覚色空間でシャドウ／ハイライトのスプリットトーン・彩度・コントラスト・色相シフトおよび 8 種のシネマティックムードプリセット（goldenHour / moonlight / underwater / inferno / toxic / sepia / cyberpunk / dreamy）を適用するカラーグレーディングノード。snapPalette＋ディザでパレット規律を厳守。",
  inputs: {
    in: { doc: "カラーグレーディングを適用する入力画像" },
  },
  params: {
    preset: p.enum({
      default: "custom",
      options: GRADE_PRESETS,
      doc: "ムードプリセット（custom / goldenHour / moonlight / underwater / inferno / toxic / sepia / cyberpunk / dreamy）。",
    }),
    shadowTint: p.color({
      default: "#1c2448",
      optional: true,
      doc: "preset=\"custom\" 時に暗部へ寄せるスプリットトーン色。",
    }),
    highlightTint: p.color({
      default: "#ffe6b4",
      optional: true,
      doc: "preset=\"custom\" 時に明部へ寄せるスプリットトーン色。",
    }),
    tintStrength: p.number({
      default: 0.45,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "preset=\"custom\" 時のスプリットトーン強度（0..1）。",
    }),
    saturation: p.number({
      default: 1.0,
      min: 0,
      max: 2.0,
      hardMin: 0,
      hardMax: 3.0,
      doc: "OKLCH 彩度倍率（0=モノクロ、1=原画、>1=鮮やか）。",
    }),
    contrast: p.number({
      default: 1.0,
      min: 0.5,
      max: 1.8,
      hardMin: 0.2,
      hardMax: 2.5,
      doc: "OKLCH 明度コントラスト倍率。",
    }),
    brightness: p.number({
      default: 0,
      min: -0.35,
      max: 0.35,
      hardMin: -0.8,
      hardMax: 0.8,
      doc: "OKLCH 明度オフセット。",
    }),
    hueShift: p.number({
      default: 0,
      min: -180,
      max: 180,
      doc: "全体の色相回転角（度）。",
    }),
    strength: p.number({
      default: 1.0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "グレーディング全体の適用率（0=原画、1=100%）。",
    }),
    snapPalette: p.enum({
      default: "none",
      options: GRADE_SNAP_PALETTES,
      doc: "グレード後のパレットスナップ先（none / graph=グラフ既存パレット / pico8 / sweetie16 / endesga32 / apollo / gameboy / nes）。",
    }),
    dither: p.enum({
      default: "none",
      options: DITHER_MODES,
      doc: "snapPalette 有効時のディザ量子化方式（blueNoise / bayer4 等全 10 種対応）。",
    }),
    preserveEmissive: p.bool({
      default: true,
      doc: "true にすると自発光画素（emissiveMap > 0）への暗色化・過度な色変調を緩和する。",
    }),
  },
  example: {
    in: "scene",
    preset: "goldenHour",
    strength: 0.85,
    snapPalette: "none",
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    return applyGradeToBuffer(src, {
      preset: ctx.enumVal("preset") as GradePreset,
      shadowTint: ctx.color("shadowTint"),
      highlightTint: ctx.color("highlightTint"),
      tintStrength: ctx.number("tintStrength"),
      saturation: ctx.number("saturation"),
      contrast: ctx.number("contrast"),
      brightness: ctx.number("brightness"),
      hueShift: ctx.number("hueShift"),
      strength: ctx.number("strength"),
      snapPalette: ctx.enumVal("snapPalette") as GradeSnapPalette,
      dither: ctx.enumVal("dither") as DitherMode,
      preserveEmissive: ctx.bool("preserveEmissive"),
      palette: ctx.palette,
    });
  },
});
