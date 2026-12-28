// Phase 38/40: HD-2D 4ch サイドカー（Albedo / Normal / Emissive / Specular）の定量品質監査・
// 簡易点光源ライティング合成プレビュー・バリアント命名テンプレート解決（純粋 TS）。

import type { Issue } from "../graph/types";
import { applySceneLighting } from "../scene/lighting";
import type { CompiledSceneLighting } from "../scene/types";
import { PixelBuffer } from "./buffer";

export interface Hd2dChannelAudit {
  readonly width: number;
  readonly height: number;
  readonly albedoOpaquePixels: number;
  readonly surfacePixels: number;
  readonly emissivePixels: number;
  readonly emissiveRatio: number;
  readonly emissiveAlphaLeakPixels: number;
  readonly variedNormalPixels: number;
  readonly normalVarianceRatio: number;
  readonly specularBoostedPixels: number;
  readonly specularBoostedRatio: number;
  readonly warnings: readonly Issue[];
}

export interface Hd2dAuditOptions {
  /** Emissive 全面発光警告のしきい値（不透明画素に対する割合 0..1、既定 0.65）。 */
  readonly emissiveFloodThreshold?: number;
  /** 法線フラット検出の最小変化率しきい値（既定 0.02）。 */
  readonly flatNormalThreshold?: number;
  /** 抑止する警告コード一覧（グラフ単位 lintIgnore 伝播用）。 */
  readonly lintIgnore?: ReadonlySet<string> | readonly string[];
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function assertMatchingHd2dDimensions(
  albedo: PixelBuffer,
  normal: PixelBuffer,
  emissive: PixelBuffer,
  specular: PixelBuffer,
  caller: string,
): void {
  const w = albedo.width;
  const h = albedo.height;
  for (const [label, buf] of [
    ["normal", normal],
    ["emissive", emissive],
    ["specular", specular],
  ] as const) {
    if (buf.width !== w || buf.height !== h) {
      throw new Error(
        `${caller}: 4ch バッファの寸法が一致しません（albedo=${w}x${h}, ${label}=${buf.width}x${buf.height}）。`,
      );
    }
  }
}

/**
 * 同期 4ch（Albedo / Normal / Emissive / Specular）の品質指標と異常警告を算出する。
 * - Emissive 全面発光漏れ（W_HD2D_EMISSIVE_FLOOD）
 * - 透明領域への Emissive 漏れ（W_HD2D_EMISSIVE_LEAK）
 * - 法線マップがほぼフラット（flatNormalThreshold により critique 側で任意警告化）
 */
export function analyzeHd2dChannels(
  albedo: PixelBuffer,
  normal: PixelBuffer,
  emissive: PixelBuffer,
  specular: PixelBuffer,
  options: Hd2dAuditOptions = {},
): Hd2dChannelAudit {
  assertMatchingHd2dDimensions(albedo, normal, emissive, specular, "analyzeHd2dChannels");
  const w = albedo.width;
  const h = albedo.height;
  const total = w * h;
  const floodThresh = options.emissiveFloodThreshold ?? 0.65;
  const ignoreSet =
    options.lintIgnore instanceof Set
      ? options.lintIgnore
      : Array.isArray(options.lintIgnore) && options.lintIgnore.length > 0
        ? new Set(options.lintIgnore)
        : undefined;

  let albedoOpaquePixels = 0;
  let surfacePixels = 0;
  let emissivePixels = 0;
  let emissiveAlphaLeakPixels = 0;
  let variedNormalPixels = 0;
  let specularBoostedPixels = 0;

  for (let i = 0; i < total; i++) {
    const p4 = i * 4;
    const aa = albedo.rgba[p4 + 3]!;
    if (aa > 0) albedoOpaquePixels++;

    const na = normal.rgba[p4 + 3]!;
    if (na > 0) {
      surfacePixels++;
      const nr = normal.rgba[p4]!;
      const ng = normal.rgba[p4 + 1]!;
      if (Math.abs(nr - 128) > 4 || Math.abs(ng - 128) > 4) {
        variedNormalPixels++;
      }
    }

    const ea = emissive.rgba[p4 + 3]!;
    const hasGlow = ea > 0 && (emissive.rgba[p4]! > 0 || emissive.rgba[p4 + 1]! > 0 || emissive.rgba[p4 + 2]! > 0);
    if (hasGlow) {
      if (aa === 0) {
        emissiveAlphaLeakPixels++;
      } else {
        emissivePixels++;
      }
    }

    const sa = specular.rgba[p4 + 3]!;
    if (aa > 0 && sa > 0 && specular.rgba[p4]! > 32) {
      specularBoostedPixels++;
    }
  }

  // 分子・分母を同一母集団に揃え、100% 超過や丸め誤差による誤警告を防ぐ
  const rawEmissiveRatio = albedoOpaquePixels > 0 ? emissivePixels / albedoOpaquePixels : 0;
  const rawNormalVarianceRatio = surfacePixels > 0 ? variedNormalPixels / surfacePixels : 0;
  const rawSpecularRatio = albedoOpaquePixels > 0 ? specularBoostedPixels / albedoOpaquePixels : 0;

  const emissiveRatio = round4(rawEmissiveRatio);
  const normalVarianceRatio = round4(rawNormalVarianceRatio);
  const specularBoostedRatio = round4(rawSpecularRatio);

  const warnings: Issue[] = [];
  if (albedoOpaquePixels >= 32 && rawEmissiveRatio >= floodThresh && !ignoreSet?.has("W_HD2D_EMISSIVE_FLOOD")) {
    const pct = Math.round(rawEmissiveRatio * 100);
    warnings.push({
      severity: "warning",
      code: "W_HD2D_EMISSIVE_FLOOD",
      path: "hd2d.emissive",
      message: `Emissive（自発光）が不透明表面の ${pct}%（${emissivePixels}/${albedoOpaquePixels}px）を占めています。意図しない全面発光漏れの恐れがあります。`,
      hint: "発光させたい部位（目・宝石・炎等）だけに emissive を付与し、全体が発光する意図なら lintIgnore: [\"W_HD2D_EMISSIVE_FLOOD\"] を指定してください。",
    });
  }
  if (emissiveAlphaLeakPixels > 0 && !ignoreSet?.has("W_HD2D_EMISSIVE_LEAK")) {
    warnings.push({
      severity: "warning",
      code: "W_HD2D_EMISSIVE_LEAK",
      path: "hd2d.emissive",
      message: `透明画素上に非ゼロの Emissive 値が ${emissiveAlphaLeakPixels} px 漏れています。`,
      hint: "extractHd2dChannels / pixel.glow のマスク境界を確認し、透明背景へ自発光がはみ出さないようにしてください。",
    });
  }

  return {
    width: w,
    height: h,
    albedoOpaquePixels,
    surfacePixels,
    emissivePixels,
    emissiveRatio,
    emissiveAlphaLeakPixels,
    variedNormalPixels,
    normalVarianceRatio,
    specularBoostedPixels,
    specularBoostedRatio,
    warnings,
  };
}

/**
 * 4ch バッファに対し、簡易 2D 点光源＋リムライト＋ブルームの HD-2D ライティング確認プレビューを CPU 決定的に合成する。
 */
export function renderHd2dLitPreview(
  albedo: PixelBuffer,
  normal: PixelBuffer,
  emissive: PixelBuffer,
  specular: PixelBuffer,
): PixelBuffer {
  assertMatchingHd2dDimensions(albedo, normal, emissive, specular, "renderHd2dLitPreview");
  const w = albedo.width;
  const h = albedo.height;
  // opaqueOccluder（[0,0,0,255]）が不要なブルーム計算・emissiveMap=255 汚染を起こさないよう非発光黒画素のアルファを 0 化する
  const cleanEmissive = new PixelBuffer(w, h);
  for (let i = 0; i < w * h * 4; i += 4) {
    const er = emissive.rgba[i]!;
    const eg = emissive.rgba[i + 1]!;
    const eb = emissive.rgba[i + 2]!;
    const ea = emissive.rgba[i + 3]!;
    if (ea > 0 && (er > 0 || eg > 0 || eb > 0)) {
      cleanEmissive.rgba[i] = er;
      cleanEmissive.rgba[i + 1] = eg;
      cleanEmissive.rgba[i + 2] = eb;
      cleanEmissive.rgba[i + 3] = ea;
    }
  }
  const diag = Math.max(24, Math.hypot(w, h));
  const lighting: CompiledSceneLighting = {
    enabled: true,
    preset: "twilight",
    ambient: [0.34, 0.36, 0.48],
    sunDir: [-0.55, -0.62, 0.56],
    sunColor: [1.0, 0.94, 0.84],
    sunIntensity: 0.42,
    bloom: 0.72,
    bloomRadius: Math.max(2, Math.min(5, Math.round(diag / 72))),
    lights: [
      {
        id: "preview_key",
        x: { kind: "const", constVal: w * 0.24 },
        y: { kind: "const", constVal: h * 0.22 },
        z: Math.max(18, Math.min(84, Math.round(diag * 0.28))),
        radius: Math.max(48, Math.round(diag * 0.92)),
        color: [255, 218, 162, 255],
        intensity: 1.25,
        flicker: 0,
        phase: 0,
      },
      {
        id: "preview_rim",
        x: { kind: "const", constVal: w * 0.84 },
        y: { kind: "const", constVal: h * 0.78 },
        z: Math.max(16, Math.min(72, Math.round(diag * 0.24))),
        radius: Math.max(44, Math.round(diag * 0.75)),
        color: [118, 178, 255, 255],
        intensity: 0.65,
        flicker: 0,
        phase: 0,
      },
    ],
  };

  return applySceneLighting(albedo, normal, cleanEmissive, specular, lighting, {
    t: 0,
    cameraX: 0,
    cameraY: 0,
  });
}

const VALID_TEMPLATE_VARS = new Set(["atlas", "name", "variant", "index", "index1"]);

/**
 * バリアント出力名テンプレート（例: `"{variant}"`, `"HD2D_Actor{index1}"`, `"{atlas}_{variant}"`）を解決する。
 * テンプレート未指定時は従来の互換命名（複数バリアント時のみ `${baseName}_${variant}`）を返す。
 */
export function resolveVariantNameTemplate(
  template: string | undefined,
  vars: {
    readonly atlas: string;
    readonly name?: string;
    readonly variant?: string;
    readonly index: number;
    readonly total: number;
  },
): string {
  const baseName = vars.name ?? vars.atlas;
  if (template === undefined) {
    return vars.variant && vars.total > 1 ? `${baseName}_${vars.variant}` : baseName;
  }
  const trimmed = template.trim();
  if (!trimmed) {
    throw new Error("nameTemplate には空でない文字列を指定してください（例: \"{variant}\" または \"HD2D_{variant}\"）。");
  }
  const matches = trimmed.match(/\{[^}]*\}/g);
  if (matches) {
    for (const m of matches) {
      const key = m.slice(1, -1);
      if (!VALID_TEMPLATE_VARS.has(key)) {
        throw new Error(
          `nameTemplate "${trimmed}" に未知のプレースホルダ "${m}" があります（使用可能: {atlas}, {name}, {variant}, {index}, {index1}）。`,
        );
      }
      if (key === "variant" && (!vars.variant || !vars.variant.trim())) {
        throw new Error(
          `nameTemplate "${trimmed}" は {variant} を参照していますが、対象エントリにバリアントが指定されていません。`,
        );
      }
    }
  }
  if (/[{}]/.test(trimmed.replace(/\{(?:atlas|name|variant|index|index1)\}/g, ""))) {
    throw new Error(`nameTemplate "${trimmed}" に閉じていない波括弧があります。`);
  }
  // 1 パス・コールバック置換により $& / $$ 誤解釈とプレースホルダの二重展開を防ぐ
  const values: Readonly<Record<string, string>> = {
    atlas: vars.atlas,
    name: baseName,
    variant: vars.variant ?? "",
    index: String(vars.index),
    index1: String(vars.index + 1),
  };
  const resolved = trimmed.replace(/\{(atlas|name|variant|index|index1)\}/g, (_, k: string) => values[k] ?? "");
  if (!resolved || resolved === "." || resolved === ".." || /[\\/]|\.\./.test(resolved)) {
    throw new Error(`nameTemplate "${trimmed}" の解決結果 "${resolved}" はファイル名として不正です。`);
  }
  return resolved;
}
