// R2: パレット LUT テーブル構築・所有権バッファ・マスターパレットスナップ。
import { oklchToRgb, parseHexColor, rgbToOklch, shortestAngleDelta } from "../graph/color";
import { PALETTE_PRESETS } from "../graph/palettes";
import type { Rgba } from "../graph/types";
import { PixelBuffer } from "../render/buffer";
import type { CompiledSceneLutConfig, CompiledSceneLutFamily, SceneLightingPreset } from "./types";

/** LUT モード / couplings 有効時のみ確保するシーン所有権メタバッファ（既存シーンは null で 0 バイト互換）。 */
export interface SceneOwnershipBuffer {
  readonly width: number;
  readonly height: number;
  /** 0=背景/空, 1..1023=タイルマップ層, 1024..=エンティティインスタンス固有 ID。 */
  readonly ownerId: Uint16Array;
  /** アセット内安定部位 ID（partId 優先、未設定時は layerId）。 */
  readonly scenePartId: Uint16Array;
  /** 1=エンティティ画素（bounceProbe 受光対象）, 0=背景・タイル。 */
  readonly isEntityMask: Uint8Array;
  /** 1=bounceProbe 受光除外部位（face/eyes 等）。 */
  readonly excludeBounceMask: Uint8Array;
  /** 1=castShadows / contactShadows による影マスク（LUT モードでは段を 1 段下げる）。 */
  readonly shadowMask: Uint8Array;
}

export function createSceneOwnershipBuffer(width: number, height: number): SceneOwnershipBuffer {
  const n = width * height;
  return {
    width,
    height,
    ownerId: new Uint16Array(n),
    scenePartId: new Uint16Array(n),
    isEntityMask: new Uint8Array(n),
    excludeBounceMask: new Uint8Array(n),
    shadowMask: new Uint8Array(n),
  };
}

export interface CompiledLutRuntimeTable {
  readonly palette: readonly Rgba[];
  readonly paletteHex: readonly string[];
  readonly familyNames: readonly string[];
  readonly familyIndexMap: ReadonlyMap<string, number>;
  readonly bands: readonly number[];
  /** flat table: [(familyIdx * paletteSize + baseIdx) * bandCount + bandIdx] -> outPaletteIdx */
  readonly table: Uint8Array;
  readonly lutTexture: PixelBuffer;
}

function rgbToHex(c: Rgba): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}

function findNearestOklchIdx(
  target: readonly [number, number, number],
  paletteOklch: readonly (readonly [number, number, number])[],
): number {
  let best = 0;
  let bestD = Infinity;
  const [tl, tc, th] = target;
  for (let i = 0; i < paletteOklch.length; i++) {
    const [pl, pc, ph] = paletteOklch[i]!;
    const dl = (pl - tl) * 1.4;
    const dc = pc - tc;
    const dhRad = (shortestAngleDelta(ph, th) * Math.PI) / 180;
    const avgC = (pc + tc) * 0.5;
    const dh = 2 * avgC * Math.sin(dhRad * 0.5);
    const d = dl * dl + dc * dc + dh * dh;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export function findNearestRgbIdx(r: number, g: number, b: number, palette: readonly Rgba[]): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const c = palette[i]!;
    const dr = c[0] - r;
    const dg = c[1] - g;
    const db = c[2] - b;
    const d = dr * dr * 3 + dg * dg * 4 + db * db * 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** 共有マスターパレットを解決する（プリセット名 / #rrggbb[] / "auto"）。上限 255 色。 */
export function resolveMasterLutPalette(
  spec: string | readonly string[],
  unlitFrames: readonly PixelBuffer[],
): Rgba[] {
  if (Array.isArray(spec)) {
    const out: Rgba[] = [];
    for (const hex of spec) {
      const parsed = parseHexColor(hex);
      if (parsed && out.length < 255) out.push([parsed[0], parsed[1], parsed[2], 255]);
    }
    if (out.length >= 2) return out;
  }
  if (typeof spec === "string" && spec.toLowerCase() !== "auto") {
    const key = spec.trim().toLowerCase();
    const preset = PALETTE_PRESETS[key];
    if (preset && preset.length >= 2) {
      return preset.slice(0, 255).map((hex) => {
        const c = parseHexColor(hex) ?? ([0, 0, 0, 255] as const);
        return [c[0], c[1], c[2], 255] as Rgba;
      });
    }
  }
  const counts = new Map<number, number>();
  for (const frame of unlitFrames) {
    for (let i = 0; i < frame.rgba.length; i += 4) {
      if (frame.rgba[i + 3]! === 0) continue;
      const key = (frame.rgba[i]! << 16) | (frame.rgba[i + 1]! << 8) | frame.rgba[i + 2]!;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const sorted = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, 64)
    .map(([k]): Rgba => [(k >>> 16) & 255, (k >>> 8) & 255, k & 255, 255]);
  if (sorted.length < 2) {
    return [
      [18, 16, 32, 255],
      [240, 240, 248, 255],
    ];
  }
  return sorted;
}

export const DEFAULT_SCENE_LUT_FAMILIES: readonly CompiledSceneLutFamily[] = [
  { name: "day", tint: [255, 246, 229, 255], shadowColor: [32, 36, 64, 255], highlightColor: [255, 248, 214, 255], maxShift: 2 },
  { name: "torch", tint: [255, 164, 72, 255], shadowColor: [36, 24, 44, 255], highlightColor: [255, 242, 184, 255], terminatorTint: [217, 87, 99, 255], maxShift: 3 },
  { name: "moon", tint: [115, 148, 255, 255], shadowColor: [20, 24, 46, 255], highlightColor: [192, 203, 220, 255], maxShift: 2 },
];

export function resolveEffectiveLutFamilies(lutCfg: CompiledSceneLutConfig): readonly CompiledSceneLutFamily[] {
  return lutCfg.families.length > 0 ? lutCfg.families : DEFAULT_SCENE_LUT_FAMILIES;
}

/** 共有マスターパレットとファミリ定義から完全整数 LUT と RGBA8888 LUT テクスチャを構築する。 */
export function buildCompiledLutTable(
  lutCfg: CompiledSceneLutConfig,
  unlitFrames: readonly PixelBuffer[],
): CompiledLutRuntimeTable {
  const palette = resolveMasterLutPalette(lutCfg.palette, unlitFrames);
  const paletteHex = palette.map(rgbToHex);
  const paletteOklch = palette.map((c) => rgbToOklch(c[0], c[1], c[2]));

  const families = resolveEffectiveLutFamilies(lutCfg);
  const familyNames = families.map((f) => f.name);
  const familyIndexMap = new Map<string, number>();
  familyNames.forEach((n, idx) => familyIndexMap.set(n, idx));

  const bands = lutCfg.bands;
  const bandCount = Math.max(2, bands.length);
  const pSize = palette.length;
  const table = new Uint8Array(families.length * pSize * bandCount);
  // 最下行 (y = families.length * bandCount) を自発光アイデンティティ行として確保し、
  // コア出力と @pxgraph/runtime (CPU/WebGL2) の 1px 完全一致を保証する
  const lutTexture = new PixelBuffer(pSize, families.length * bandCount + 1);
  const idRowY = families.length * bandCount;
  for (let bi = 0; bi < pSize; bi++) {
    const c = palette[bi]!;
    const p4 = (idRowY * pSize + bi) * 4;
    lutTexture.rgba[p4] = c[0];
    lutTexture.rgba[p4 + 1] = c[1];
    lutTexture.rgba[p4 + 2] = c[2];
    lutTexture.rgba[p4 + 3] = 255;
  }

  for (let fi = 0; fi < families.length; fi++) {
    const fam = families[fi]!;
    const tintOklch = fam.tint ? rgbToOklch(fam.tint[0], fam.tint[1], fam.tint[2]) : null;
    const shOklch = fam.shadowColor ? rgbToOklch(fam.shadowColor[0], fam.shadowColor[1], fam.shadowColor[2]) : null;
    const hiOklch = fam.highlightColor ? rgbToOklch(fam.highlightColor[0], fam.highlightColor[1], fam.highlightColor[2]) : null;
    const termOklch = fam.terminatorTint ? rgbToOklch(fam.terminatorTint[0], fam.terminatorTint[1], fam.terminatorTint[2]) : null;
    const midBand = (bandCount - 1) * 0.5;

    for (let bi = 0; bi < pSize; bi++) {
      const [baseL, baseC, baseH] = paletteOklch[bi]!;
      for (let step = 0; step < bandCount; step++) {
        let outIdx: number;
        if (fam.table && fam.table[bi] && fam.table[bi]![step] !== undefined) {
          outIdx = Math.max(0, Math.min(pSize - 1, Math.round(fam.table[bi]![step]!)));
        } else {
          const normStep = midBand > 0 ? (step - midBand) / midBand : 0;
          const shiftScale = Math.max(1, fam.maxShift) * 0.13;
          let L = Math.max(0.06, Math.min(0.97, baseL + normStep * shiftScale));
          let C = baseC;
          let H = baseH;

          if (normStep < -0.05 && shOklch) {
            const wSh = Math.min(0.75, Math.abs(normStep) * 0.65);
            H = (H + shortestAngleDelta(H, shOklch[2]) * wSh + 360) % 360;
            C = C * (1 - wSh * 0.35) + shOklch[1] * wSh * 0.45;
            L = L * (1 - wSh * 0.3) + shOklch[0] * wSh * 0.3;
          } else if (normStep > 0.05 && hiOklch) {
            const wHi = Math.min(0.72, normStep * 0.55);
            H = (H + shortestAngleDelta(H, hiOklch[2]) * wHi + 360) % 360;
            C = C * (1 - wHi * 0.3) + hiOklch[1] * wHi * 0.35;
            L = L * (1 - wHi * 0.25) + hiOklch[0] * wHi * 0.25;
          }
          if (tintOklch) {
            const wTint = 0.22 + Math.max(0, normStep) * 0.25;
            H = (H + shortestAngleDelta(H, tintOklch[2]) * wTint + 360) % 360;
            C = Math.min(0.32, C * (1 - wTint * 0.15) + tintOklch[1] * wTint * 0.22);
          }
          if (termOklch && Math.abs(normStep + 0.25) < 0.35 && baseC > 0.03) {
            H = (H + shortestAngleDelta(H, termOklch[2]) * 0.35 + 360) % 360;
            C = Math.min(0.32, C * 1.15);
          }
          const rgbCheck = oklchToRgb(L, C, H);
          const okTarget = rgbToOklch(rgbCheck[0], rgbCheck[1], rgbCheck[2]);
          outIdx = findNearestOklchIdx(okTarget, paletteOklch);
        }

        const flatPos = (fi * pSize + bi) * bandCount + step;
        table[flatPos] = outIdx;

        const outCol = palette[outIdx]!;
        const ty = fi * bandCount + step;
        const p4 = (ty * pSize + bi) * 4;
        lutTexture.rgba[p4] = outCol[0];
        lutTexture.rgba[p4 + 1] = outCol[1];
        lutTexture.rgba[p4 + 2] = outCol[2];
        lutTexture.rgba[p4 + 3] = 255;
      }
    }
  }

  return { palette, paletteHex, familyNames, familyIndexMap, bands, table, lutTexture };
}

export function resolveDefaultFamilyForPreset(
  preset: SceneLightingPreset,
  lutCfg: CompiledSceneLutConfig,
  lutTable: CompiledLutRuntimeTable,
): number {
  const mapped = lutCfg.presetFamilies?.[preset];
  if (mapped && lutTable.familyIndexMap.has(mapped)) return lutTable.familyIndexMap.get(mapped)!;
  if (lutTable.familyIndexMap.has(preset)) return lutTable.familyIndexMap.get(preset)!;
  if ((preset === "midnight" || preset === "twilight") && lutTable.familyIndexMap.has("moon")) {
    return lutTable.familyIndexMap.get("moon")!;
  }
  if (preset === "sunset" && lutTable.familyIndexMap.has("torch")) {
    return lutTable.familyIndexMap.get("torch")!;
  }
  if (lutTable.familyIndexMap.has("day")) return lutTable.familyIndexMap.get("day")!;
  return 0;
}

/** 昇順バンド中心配列に対して最近傍バンド番号を返す（同距離時は上位段を採用、bands[0] も有効）。 */
export function quantizeBand(energy: number, bands: readonly number[]): number {
  if (bands.length === 0) return 0;
  let best = 0;
  let bestD = Math.abs(energy - bands[0]!);
  for (let i = 1; i < bands.length; i++) {
    const d = Math.abs(energy - bands[i]!);
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** LUT モードの post-FX 後最終マスターパレット再スナップ（クラスタを割らない最近傍スナップ）。 */
export function snapBufferToMasterPalette(buf: PixelBuffer, palette: readonly Rgba[]): PixelBuffer {
  if (palette.length === 0) return buf;
  const out = buf.clone();
  for (let i = 0; i < out.rgba.length; i += 4) {
    if (out.rgba[i + 3]! === 0) continue;
    const idx = findNearestRgbIdx(out.rgba[i]!, out.rgba[i + 1]!, out.rgba[i + 2]!, palette);
    const c = palette[idx]!;
    out.rgba[i] = c[0];
    out.rgba[i + 1] = c[1];
    out.rgba[i + 2] = c[2];
    out.rgba[i + 3] = 255;
  }
  return out;
}
