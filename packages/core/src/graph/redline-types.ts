// E1: 出自逆追跡・多層赤入れコンパイラ（Provenance-Traced Multi-Layer Redline Compiler）の共有リーフ型。
// graph / render / edit の各層から循環依存ゼロで参照できる。

import type { ProvenanceCode, ShadeMaterial } from "./surface-types";
import type { Direction4, Issue, Rgba } from "./types";

export const REDLINE_SCOPES = ["frame-pin", "asset-part", "material-class", "style-global"] as const;
export type RedlineScope = (typeof REDLINE_SCOPES)[number];

export const REDLINE_SCOPE_RANK: Readonly<Record<RedlineScope, number>> = {
  "style-global": 1,
  "material-class": 2,
  "asset-part": 3,
  "frame-pin": 4,
};

export const REDLINE_NORMAL_DIRS = ["top", "bottom", "left", "right", "front", "any"] as const;
export type RedlineNormalDir = (typeof REDLINE_NORMAL_DIRS)[number];

export const REDLINE_CURVATURES = ["convex", "concave", "edge", "interior", "any"] as const;
export type RedlineCurvature = (typeof REDLINE_CURVATURES)[number];

export type RedlineBlameLayer = "tone" | "silhouette" | "surfaceGrammar";

export interface RedlineExcludeSpec {
  readonly asset?: string;
  readonly clip?: string;
  readonly frame?: number;
  readonly part?: string;
  readonly relPos?: readonly [number, number];
}

export interface RedlineMatchSpec {
  readonly asset?: string;
  readonly clip?: string;
  readonly frame?: number;
  readonly part?: string;
  readonly material?: ShadeMaterial;
  readonly provenanceIn?: readonly ProvenanceCode[];
  readonly rampStep?: number | readonly [number, number];
  readonly normalDir?: RedlineNormalDir;
  readonly curvature?: RedlineCurvature;
  readonly adjacentPart?: string;
  readonly relPos?: readonly [number, number];
  readonly exclude?: readonly RedlineExcludeSpec[];
}

export type RawRedlineActionSpec =
  | { readonly kind: "rampShift"; readonly delta: number }
  | { readonly kind: "setColor"; readonly color: string }
  | { readonly kind: "fill"; readonly color: string }
  | { readonly kind: "erase" }
  | { readonly kind: "lock" };

export type CompiledRedlineAction =
  | { readonly kind: "rampShift"; readonly delta: number }
  | { readonly kind: "setColor"; readonly color: Rgba; readonly rampId: number; readonly rampStep: number; readonly colorSpec: string }
  | { readonly kind: "fill"; readonly color: Rgba; readonly rampId: number; readonly rampStep: number; readonly colorSpec: string }
  | { readonly kind: "erase" }
  | { readonly kind: "lock" };

export interface RawRedlineGoldenPin {
  readonly asset?: string;
  readonly clip?: string;
  readonly direction?: Direction4;
  readonly variant?: string;
  readonly locale?: string;
  readonly frame: number;
  readonly x: number;
  readonly y: number;
  readonly expected: string;
}

export interface CompiledRedlineGoldenPin {
  readonly asset?: string;
  readonly clip?: string;
  readonly direction?: Direction4;
  readonly variant?: string;
  readonly locale?: string;
  readonly frame: number;
  readonly x: number;
  readonly y: number;
  readonly expected: Rgba | null;
  readonly expectedSpec: string;
}

export interface RawRedlineCorrectionSpec {
  readonly id: string;
  readonly scope: RedlineScope;
  readonly disabled?: boolean;
  readonly source?: "style" | "parent" | "graph";
  readonly match: RedlineMatchSpec;
  readonly action: RawRedlineActionSpec;
  readonly goldenPins?: readonly RawRedlineGoldenPin[];
}

export interface CompiledRedlineCorrection {
  readonly id: string;
  readonly scope: RedlineScope;
  readonly source: "style" | "parent" | "graph";
  readonly match: RedlineMatchSpec;
  readonly action: CompiledRedlineAction;
  readonly goldenPins: readonly CompiledRedlineGoldenPin[];
}

export interface CompiledRedlinesConfig {
  readonly maxRules: number;
  readonly corrections: readonly CompiledRedlineCorrection[];
}

export interface RedlineConflictHit {
  readonly frame: number;
  readonly x: number;
  readonly y: number;
  readonly scope: RedlineScope;
  readonly ruleA: string;
  readonly ruleB: string;
}

export interface RedlinePinFailure {
  readonly ruleId: string;
  readonly frame: number;
  readonly x: number;
  readonly y: number;
  readonly expected: string;
  readonly actual: string;
}

export interface RedlineApplyReport {
  readonly appliedPixels: number;
  readonly ruleHits: Readonly<Record<string, number>>;
  readonly unusedRuleIds: readonly string[];
  readonly conflicts: readonly RedlineConflictHit[];
  readonly pinFailures: readonly RedlinePinFailure[];
  readonly errors: readonly Issue[];
  readonly warnings: readonly Issue[];
}

export interface RedlineBoundarySample {
  readonly index: number;
  readonly sampleId: string;
  readonly frame: number;
  readonly x: number;
  readonly y: number;
  readonly relPos: readonly [number, number];
  readonly part: string;
  readonly material: string;
  readonly normalDir: RedlineNormalDir;
  readonly curvature: RedlineCurvature;
  readonly reason: string;
  readonly beforeRgba: Rgba;
  readonly afterRgba: Rgba;
}

export interface RedlineProposal {
  readonly id: string;
  readonly fingerprint: string;
  readonly layer: RedlineBlameLayer;
  readonly priority: number;
  readonly targetKind: "param" | "resolveGrammar" | "shapeRule" | "correction";
  readonly summary: string;
  readonly affectedPixels: number;
  readonly coveredPixels?: readonly (readonly [number, number, number])[];
  readonly suggestedRule?: RawRedlineCorrectionSpec;
  readonly suggestedGrammar?: Readonly<Record<string, string | number | boolean>>;
  readonly boundarySamples: readonly RedlineBoundarySample[];
}
