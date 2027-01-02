// E4: 時間再構成・特別作画つき「ハーモニー静止融解」決め絵エンジンの共有リーフ型。
// graph / render / scene から循環依存ゼロで参照できる。

import type { Rgba } from "./types";

export const HARMONY_STYLES = ["woodblock", "inkPoster", "celFlash", "crimsonSplit"] as const;
export type HarmonyStyle = (typeof HARMONY_STYLES)[number];

export const HARMONY_DABRASHI_MODES = ["none", "scanline", "dither"] as const;
export type HarmonyDabrashiMode = (typeof HARMONY_DABRASHI_MODES)[number];

export const HARMONY_TIERS = [
  "fullHarmony",
  "localHarmony",
  "silhouette",
  "abstractImpact",
  "normalImpact",
] as const;
export type HarmonyTier = (typeof HARMONY_TIERS)[number];

export const HARMONY_LOCK_KINDS = ["socket", "contact", "partBbox"] as const;
export type HarmonyLockKind = (typeof HARMONY_LOCK_KINDS)[number];

export interface CompiledHarmonyExposure {
  readonly part: string;
  readonly offset?: number;
  readonly range?: readonly [number, number];
  readonly priority: number;
}

export interface CompiledHarmonyLock {
  readonly part: string;
  readonly kind: HarmonyLockKind;
  readonly name: string;
  readonly maxDriftPx: number;
}

export type CompiledHarmonySpecialDrawing =
  | {
      readonly kind: "drawing";
      readonly part: string;
      readonly variant: string;
      readonly nodeId: string;
      readonly pivotDelta?: readonly [number, number];
    }
  | { readonly kind: "node"; readonly nodeId: string };

export interface CompiledHarmonyThresholds {
  readonly minHeroAreaPx: number;
  readonly minHeroVisibility: number;
  readonly maxEdgeClipRatio: number;
  readonly maxOverlapRatio: number;
  readonly minCriticalPartVisibility: number;
}

export const DEFAULT_HARMONY_THRESHOLDS: CompiledHarmonyThresholds = {
  minHeroAreaPx: 16,
  minHeroVisibility: 0.4,
  maxEdgeClipRatio: 0.35,
  maxOverlapRatio: 0.45,
  minCriticalPartVisibility: 0.35,
};

export interface CompiledHarmonyScarTarget {
  readonly tilemap?: string;
  readonly entityId?: string;
}

export interface CompiledHarmonyPreset {
  readonly id: string;
  readonly anchor: "impact" | number;
  readonly heroEntity?: string;
  readonly threatEntities?: readonly string[];
  readonly criticalParts?: readonly string[];
  readonly exposures: readonly CompiledHarmonyExposure[];
  readonly locks: readonly CompiledHarmonyLock[];
  readonly specialDrawings: ReadonlyMap<string, CompiledHarmonySpecialDrawing>;
  readonly style: HarmonyStyle;
  readonly palette?: readonly Rgba[];
  readonly paletteSpecs?: readonly string[];
  readonly strokeAngleDeg: number | "auto";
  readonly enterFrames: number;
  readonly holdFrames: number;
  readonly exitFrames: number;
  readonly dabrashi: HarmonyDabrashiMode;
  readonly exitDeconstruct: boolean;
  readonly seed: number;
  readonly thresholds: CompiledHarmonyThresholds;
  readonly scarTarget?: CompiledHarmonyScarTarget;
}

export interface CompiledHarmonyConfig {
  readonly presets: ReadonlyMap<string, CompiledHarmonyPreset>;
}

export interface HarmonyReadabilityMetrics {
  readonly heroAreaPx: number;
  readonly preclipAreaPx: number;
  readonly heroVisibility: number;
  readonly criticalPartVisibility: number;
  readonly edgeClipRatio: number;
  readonly overlapRatio: number;
  readonly contactDriftPx: number;
}

/** Core と @pxgraph/runtime で完全一致する決定論的 5 段階ティア決定表。 */
export function selectHarmonyTierFromMetrics(
  metrics: HarmonyReadabilityMetrics,
  thresholds: CompiledHarmonyThresholds = DEFAULT_HARMONY_THRESHOLDS,
): HarmonyTier {
  if (
    !Number.isFinite(metrics.heroAreaPx) ||
    !Number.isFinite(metrics.heroVisibility) ||
    !Number.isFinite(metrics.edgeClipRatio) ||
    !Number.isFinite(metrics.overlapRatio) ||
    !Number.isFinite(metrics.criticalPartVisibility)
  ) {
    return "normalImpact";
  }
  if (metrics.heroAreaPx < thresholds.minHeroAreaPx || metrics.heroVisibility < 0.15) {
    return "normalImpact";
  }
  if (metrics.edgeClipRatio > thresholds.maxEdgeClipRatio || metrics.heroVisibility < thresholds.minHeroVisibility) {
    return "abstractImpact";
  }
  if (
    metrics.overlapRatio > thresholds.maxOverlapRatio &&
    metrics.criticalPartVisibility < thresholds.minCriticalPartVisibility
  ) {
    return "silhouette";
  }
  if (
    metrics.overlapRatio > Math.min(0.25, thresholds.maxOverlapRatio) ||
    metrics.criticalPartVisibility < Math.max(0.65, thresholds.minCriticalPartVisibility)
  ) {
    return "localHarmony";
  }
  return "fullHarmony";
}
