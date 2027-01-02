// E2: 空間バリュー予算＆構造省略ディレクター（Spatial Value Budget & Detail-LOD Director）の共有リーフ型。

import type { PixelBuffer } from "../render/buffer";

export const VALUE_DIRECTOR_ROLES = [
  "hero",
  "threat",
  "objective",
  "walkable",
  "wall",
  "far-bg",
  "foreground",
] as const;
export type ValueDirectorRole = (typeof VALUE_DIRECTOR_ROLES)[number];

export const VALUE_TEMPERATURES = ["cool", "neutral", "warm"] as const;
export type ValueTemperature = (typeof VALUE_TEMPERATURES)[number];

export const VALUE_OUTLINE_ZONES = ["normal", "lost", "silhouette"] as const;
export type ValueOutlineZone = (typeof VALUE_OUTLINE_ZONES)[number];

export const VALUE_TARGET_LAYERS = ["parallax", "tilemap", "foreground"] as const;
export type ValueTargetLayer = (typeof VALUE_TARGET_LAYERS)[number];

/** 4 階調ノタン (V1=最暗..V4=最明) の目標 OKLCH 明度中心値。 */
export const VALUE_BAND_TARGET_L: readonly [number, number, number, number] = [0.22, 0.44, 0.66, 0.86];

export interface CompiledValueZone {
  readonly id: string;
  readonly zoneIndex: number;
  readonly rect?: readonly [number, number, number, number];
  readonly tileRows?: readonly [number, number];
  readonly targetLayer?: ValueTargetLayer;
  readonly role: ValueDirectorRole;
  readonly valueBand: 1 | 2 | 3 | 4;
  readonly temperature: ValueTemperature;
  readonly lutFamily?: string;
  readonly detailLod: 0 | 1 | 2 | 3;
  readonly outlineZone: ValueOutlineZone;
}

export interface CompiledValueHierarchyRule {
  readonly subject: ValueDirectorRole;
  readonly against: ValueDirectorRole;
  readonly minDeltaL: number;
  readonly allowTempContrast: boolean;
  readonly maxAgainstContrast?: number;
}

export interface CompiledValueOutlinePolicy {
  readonly coreParts: readonly string[];
  readonly bodyInLostZone: "hide" | "darken" | "normal";
  readonly crowdRadiusPx: number;
  readonly crowdMode: "merge" | "normal";
  readonly leaderIds: readonly string[];
}

export interface CompiledWalkShimmerAuditConfig {
  readonly entityId?: string;
  readonly steps: number;
  readonly dxPerStep: number;
}

export interface CompiledValueDirector {
  readonly enabled: boolean;
  readonly zones: readonly CompiledValueZone[];
  readonly hierarchy: readonly CompiledValueHierarchyRule[];
  readonly roleAssignments: ReadonlyMap<string, ValueDirectorRole>;
  readonly outlinePolicy?: CompiledValueOutlinePolicy;
  readonly walkShimmerAudit?: CompiledWalkShimmerAuditConfig;
}

export interface ValueHierarchyViolation {
  readonly subject: ValueDirectorRole;
  readonly against: ValueDirectorRole;
  readonly actualDeltaL: number;
  readonly requiredDeltaL: number;
  readonly satisfied: boolean;
  readonly prescription?: string;
}

export interface ValueWalkShimmerResult {
  readonly entityId: string;
  readonly steps: number;
  readonly staticPostLodDiffPixels: number;
  readonly litCompositeOutsidePixels: number;
  readonly passed: boolean;
}

export interface ValueDirectorAuditResult {
  readonly zoneMeanL: Readonly<Record<string, number>>;
  readonly roleMeanL: Readonly<Record<string, number>>;
  readonly violations: readonly ValueHierarchyViolation[];
  readonly lodModifiedPixels: number;
  readonly walkShimmer?: ValueWalkShimmerResult;
  readonly notanFrames: readonly PixelBuffer[];
  readonly violationHeatmap: PixelBuffer;
  readonly zoneMapVisual: PixelBuffer;
  readonly outlineClassFrames?: readonly PixelBuffer[];
}
