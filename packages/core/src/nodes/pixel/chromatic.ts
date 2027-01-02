// Phase 26: pixel.chromatic — ピクセル規律 光学色収差・レンズフリンジ・ホログラム走査線・グリッチずれ FX。
// 4 モード（aberration / radial / hologram / glitch）× 半透明ゼロ × snapToPalette ＆ディザ対応 × emissiveMap 連動。

import { collectPaletteOpaqueColors, nearestColor } from "../../graph/color";
import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { DITHER_MODES, ditherThreshold, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const CHROMATIC_MODES = ["aberration", "radial", "hologram", "glitch"] as const;
export type ChromaticMode = (typeof CHROMATIC_MODES)[number];

const DEG2RAD = Math.PI / 180;
const TAU = Math.PI * 2;

function clamp255(n: number): number {
  return n <= 0 ? 0 : n >= 255 ? 255 : Math.round(n);
}

export default defineNode({
  type: "pixel.chromatic",
  summary:
    "方向 RGB 色収差（aberration）・外周強調レンズ収差（radial）・SF ホログラム走査線＆明滅（hologram）・水平ブロックずれグリッチ（glitch）を半透明ゼロ・任意パレットスナップ付きで適用する光学ポスト FX ノード。",
  inputs: {
    in: { doc: "光学色収差・ホログラム・グリッチを適用する入力画像" },
  },
  params: {
    mode: p.enum({
      default: "aberration",
      options: CHROMATIC_MODES,
      doc: "光学 FX モード（aberration / radial / hologram / glitch）。",
    }),
    amount: p.number({
      default: 1.5,
      min: 0,
      max: 8,
      hardMin: 0,
      hardMax: 24,
      doc: "RGB チャンネル分離量またはグリッチ最大ずれ幅（px）。",
    }),
    angle: p.number({
      default: 0,
      min: -180,
      max: 180,
      doc: "aberration モード時の色収差分離方向（度。0=左右分離、90=上下分離）。",
    }),
    strength: p.number({
      default: 0.78,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "原画に対する色収差・ホログラムの合成強度（0..1）。",
    }),
    scanlines: p.number({
      default: 0.42,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "hologram / glitch モード時の水平走査線コントラスト強度（0..1）。",
    }),
    tint: p.color({
      default: "#5ce8ff",
      doc: "hologram モード時の発光リン光色（既定サイバーシアン）。",
    }),
    glitchBands: p.int({
      default: 6,
      min: 1,
      max: 24,
      hardMin: 1,
      hardMax: 64,
      doc: "glitch / hologram モード時の水平スキャン帯分割数。",
    }),
    speed: p.int({
      default: 1,
      min: 0,
      max: 8,
      hardMin: 0,
      hardMax: 16,
      doc: "1 ループ（t=0..1）あたりの走査線・グリッチ遷移周期数。",
    }),
    preserveAlpha: p.bool({
      default: true,
      doc: "true にすると元の不透明シルエット内部のみへ色収差を収め、外周輪郭シルエットを崩さない。",
    }),
    snapToPalette: p.bool({
      default: false,
      doc: "true にするとグラフパレット内の近似色へディザ付きでスナップし色数膨張を抑える。",
    }),
    dither: p.enum({
      default: "blueNoise",
      options: DITHER_MODES,
      doc: "snapToPalette 有効時のドット絵ディザ方式。",
    }),
    emissive: p.int({
      default: 0,
      min: 0,
      max: 255,
      hardMin: 0,
      hardMax: 255,
      doc: "hologram や強い色収差エッジへ書き込む HD-2D 自発光強度。",
    }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "グリッチ帯位置の決定論シード。" }),
  },
  example: {
    in: "shaded",
    mode: "hologram",
    amount: 1.5,
    strength: 0.85,
    scanlines: 0.45,
    tint: "#5ce8ff",
    snapToPalette: true,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;

    const mode = ctx.enumVal("mode") as ChromaticMode;
    const amount = Math.max(0, ctx.number("amount"));
    const angleRad = ctx.number("angle") * DEG2RAD;
    const strength = Math.max(0, Math.min(1, ctx.number("strength")));
    const scanlines = Math.max(0, Math.min(1, ctx.number("scanlines")));
    const tintCol: Rgba = ctx.color("tint") ?? [92, 232, 255, 255];
    const glitchBands = Math.max(1, ctx.int("glitchBands"));
    const speed = Math.max(0, ctx.int("speed"));
    const preserveAlpha = ctx.bool("preserveAlpha");
    const snapToPalette = ctx.bool("snapToPalette");
    const ditherMode = ctx.enumVal("dither") as DitherMode;
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const seed = ctx.int("seed");

    if (strength <= 1e-4 && mode !== "hologram") return src.clone();

    const paletteColors: readonly Rgba[] = snapToPalette ? collectPaletteOpaqueColors(ctx.palette) : [];
    const out = new PixelBuffer(w, h);
    out.cellSize = src.cellSize;
    const srcNorm = src.normalOverride;

    const t = ctx.evalCtx.t;
    const animStep = speed > 0 ? Math.floor(t * Math.max(1, ctx.evalCtx.frames) * speed) : 0;
    const scanScroll = speed > 0 ? Math.round(t * h * speed) : 0;
    const holoPulse = 0.88 + 0.12 * Math.sin(t * TAU * Math.max(1, speed));

    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);
    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.max(1, Math.hypot(cx, cy));

    // 行単位のグリッチ横ずれを事前決定論計算
    const rowShift = new Int16Array(h);
    if (mode === "glitch" || mode === "hologram") {
      const bandH = Math.max(1, Math.ceil(h / glitchBands));
      for (let b = 0; b < glitchBands; b++) {
        const trigger = hash01(b, seed, animStep + 7);
        const thresh = mode === "glitch" ? 0.52 : 0.78;
        if (trigger > thresh) {
          const dir = hash01(b, seed, animStep + 23) > 0.5 ? 1 : -1;
          const mag = Math.round((0.5 + 0.5 * hash01(b, seed, animStep + 41)) * Math.max(1, amount * (mode === "glitch" ? 1.8 : 0.9)));
          const shift = dir * mag;
          const yStart = b * bandH;
          const yEnd = Math.min(h, yStart + bandH);
          for (let y = yStart; y < yEnd; y++) rowShift[y] = shift;
        }
      }
    }

    const sampleAt = (sx: number, sy: number): readonly [number, number, number, number] => {
      const ix = Math.round(sx);
      const iy = Math.round(sy);
      if (ix < 0 || ix >= w || iy < 0 || iy >= h) return [0, 0, 0, 0];
      const p4 = (iy * w + ix) * 4;
      return [src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!, src.rgba[p4 + 3]!];
    };

    for (let y = 0; y < h; y++) {
      const gShift = rowShift[y]!;
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        const baseA = src.rgba[p4 + 3]!;
        const sxBase = x - gShift;

        let offX = 0;
        let offY = 0;
        if (mode === "aberration") {
          offX = cosA * amount;
          offY = sinA * amount;
        } else if (mode === "radial") {
          const vx = x + 0.5 - cx;
          const vy = y + 0.5 - cy;
          const d = Math.hypot(vx, vy);
          const u = d / maxR;
          if (d > 0.5) {
            offX = (vx / d) * amount * u * 1.45;
            offY = (vy / d) * amount * u * 1.45;
          }
        } else if (mode === "glitch") {
          offX = amount * (gShift !== 0 ? 1.5 : 0.7);
          offY = 0;
        } else {
          // hologram
          offX = amount * 0.75;
          offY = 0;
        }

        const cCenter = sampleAt(sxBase, y);
        const cRed = sampleAt(sxBase - offX, y - offY);
        const cBlue = sampleAt(sxBase + offX, y + offY);

        const anyHit = cCenter[3] > 0 || (!preserveAlpha && (cRed[3] > 0 || cBlue[3] > 0));
        if (preserveAlpha && baseA === 0) continue;
        if (!anyHit) continue;

        let r: number;
        let g: number;
        let b: number;

        if (cCenter[3] > 0) {
          const splitR = cRed[3] > 0 ? cRed[0] : cCenter[0];
          const splitG = cCenter[1];
          const splitB = cBlue[3] > 0 ? cBlue[2] : cCenter[2];
          r = cCenter[0] * (1 - strength) + splitR * strength;
          g = cCenter[1] * (1 - strength) + splitG * strength;
          b = cCenter[2] * (1 - strength) + splitB * strength;
        } else {
          // preserveAlpha=false の外周 1〜2px RGB フリンジ（半透明ゼロでクッキリ発光エッジ）
          r = cRed[3] > 0 ? cRed[0] * strength : 0;
          g = 0;
          b = cBlue[3] > 0 ? cBlue[2] * strength : 0;
          if (r + b < 45) continue;
        }

        // ホログラム走査線＆シアンリン光トーンマッピング
        if (mode === "hologram") {
          const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          const scan = ((y + scanScroll) & 1) === 0 ? 1.0 + scanlines * 0.18 : 1.0 - scanlines * 0.42;
          const bright = Math.min(1.25, (0.28 + luma * 0.92) * scan * holoPulse);
          const holoR = tintCol[0] * bright + (r - g) * 0.35;
          const holoG = tintCol[1] * bright;
          const holoB = tintCol[2] * bright + (b - g) * 0.35;
          r = r * (1 - strength) + holoR * strength;
          g = g * (1 - strength) + holoG * strength;
          b = b * (1 - strength) + holoB * strength;
        } else if (mode === "glitch" && scanlines > 0.01) {
          const scan = ((y + scanScroll) & 1) === 0 ? 1.0 : 1.0 - scanlines * 0.25;
          r *= scan;
          g *= scan;
          b *= scan;
        }

        let fr = clamp255(r);
        let fg = clamp255(g);
        let fb = clamp255(b);

        if (snapToPalette && paletteColors.length > 0) {
          const dth = ditherThreshold(ditherMode, x, y) * 18;
          const snapped = nearestColor([clamp255(fr + dth), clamp255(fg + dth), clamp255(fb + dth), 255], paletteColors);
          fr = snapped[0];
          fg = snapped[1];
          fb = snapped[2];
        }

        const srcIdx =
          sxBase >= 0 && sxBase < w && src.rgba[(y * w + Math.round(sxBase)) * 4 + 3]! > 0
            ? y * w + Math.round(sxBase)
            : idx;

        out.rgba[p4] = fr;
        out.rgba[p4 + 1] = fg;
        out.rgba[p4 + 2] = fb;
        out.rgba[p4 + 3] = 255;
        out.rampId[idx] = src.rampId[srcIdx]!;
        out.heightMap[idx] = src.heightMap[srcIdx]!;
        out.layerId[idx] = src.layerId[srcIdx]!;
        out.flags[idx] = src.flags[srcIdx]!;
        out.specularMap[idx] = src.specularMap[srcIdx]!;

        const effEm =
          emissiveVal > 0
            ? Math.max(src.emissiveMap[srcIdx]!, mode === "hologram" ? Math.round(emissiveVal * (0.65 + 0.35 * ((y + scanScroll) & 1))) : emissiveVal)
            : src.emissiveMap[srcIdx]!;
        out.emissiveMap[idx] = effEm;
        out.copySurfaceMetaFrom(src, srcIdx, idx);

        if (srcNorm && srcNorm[srcIdx * 4 + 3]! > 0) {
          const dstNorm = out.ensureNormalOverride();
          const sp = srcIdx * 4;
          dstNorm[p4] = srcNorm[sp]!;
          dstNorm[p4 + 1] = srcNorm[sp + 1]!;
          dstNorm[p4 + 2] = srcNorm[sp + 2]!;
          dstNorm[p4 + 3] = srcNorm[sp + 3]!;
        }
      }
    }

    out.copyPartNamesFrom(src);
    return out;
  },
});
