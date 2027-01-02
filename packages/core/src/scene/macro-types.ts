// E3: 形成履歴を持つ広域大筆背景（Macro Brush）＆到達時刻ウェーブ（Arrival Waves）の共有リーフ型。

import type { Rgba } from "../graph/types";
import type { PixelBuffer } from "../render/buffer";

export const MACRO_GUIDE_KINDS = [
  "strata",
  "rainDrain",
  "footTraffic",
  "windFlow",
  "ornamentBand",
] as const;
export type MacroGuideKind = (typeof MACRO_GUIDE_KINDS)[number];

export const MACRO_HISTORY_KINDS = [
  "strata",
  "rainDrain",
  "footTraffic",
  "overgrowth",
  "ornamentBand",
] as const;
export type MacroHistoryKind = (typeof MACRO_HISTORY_KINDS)[number];

export const MACRO_DENSITY_MODES = ["focal", "corridor", "rest", "boundary"] as const;
export type MacroDensityMode = (typeof MACRO_DENSITY_MODES)[number];

export const ARRIVAL_WAVE_KINDS = ["telegraph", "ambient"] as const;
export type ArrivalWaveKind = (typeof ARRIVAL_WAVE_KINDS)[number];

export interface CompiledMacroGuide {
  readonly id: string;
  readonly kind: MacroGuideKind;
  readonly points: readonly (readonly [number, number])[];
  readonly widthPx: number;
  readonly strength: number;
  readonly color?: Rgba;
}

export interface CompiledMacroHistoryStep {
  readonly id: string;
  readonly index: number;
  readonly kind: MacroHistoryKind;
  readonly guideId?: string;
  readonly tilemaps?: readonly string[];
  readonly strength: number;
  readonly tiltDeg: number;
  readonly color?: Rgba;
  readonly darkColor?: Rgba;
}

export interface CompiledMacroDensityZone {
  readonly id: string;
  readonly rect: readonly [number, number, number, number];
  readonly mode: MacroDensityMode;
}

export interface CompiledMacroBrush {
  readonly seed: number;
  /** 数学的 0 バイト局所影響保証の上限タイル半径 R_max（既定 3、最大 6）。 */
  readonly maxRadiusTiles: number;
  readonly chunkSizeTiles: number;
  /** キーは "<tilemapName>:<cx>,<cy>"。R_max ハロー込みのトポロジ＋設定ハッシュによるドリフト検知。 */
  readonly frozenChunks: ReadonlyMap<string, string>;
  readonly guides: readonly CompiledMacroGuide[];
  readonly history: readonly CompiledMacroHistoryStep[];
  readonly densityZones: readonly CompiledMacroDensityZone[];
  readonly sparseOutput: boolean;
}

export interface CompiledArrivalWave {
  readonly id: string;
  readonly kind: ArrivalWaveKind;
  readonly guideId?: string;
  readonly origin?: readonly [number, number];
  readonly target: readonly [number, number];
  readonly arriveFrame: number;
  readonly speedPxPerFrame: number;
  readonly pulseFrames: number;
  readonly restFrame: number;
  readonly entityIds: readonly string[];
  readonly bandColor?: Rgba;
  readonly bandWidthPx: number;
  readonly stopBeforeTargetPx: number;
}

export interface MacroDirtyChunk {
  readonly key: string;
  readonly expectedHash: string;
  readonly actualHash: string;
}

export interface ArrivalWaveEntitySchedule {
  readonly waveId: string;
  readonly entityId: string;
  readonly distancePx: number;
  readonly startFrame: number;
  readonly pulseFrames: number;
}

export interface MacroAuditResult {
  readonly maxRadiusPx: number;
  readonly sparseChangedPixels: number;
  readonly sparseChangedCells: number;
  readonly chunkHashes: Readonly<Record<string, string>>;
  readonly dirtyChunks: readonly MacroDirtyChunk[];
  readonly waveSchedules: readonly ArrivalWaveEntitySchedule[];
  readonly sparseOverlay: PixelBuffer;
  readonly causeMapVisual: PixelBuffer;
  readonly isochroneVisual?: PixelBuffer;
}
