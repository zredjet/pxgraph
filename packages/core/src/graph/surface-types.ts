// 表現力強化（R1 表面解決・R3 アクション作画リグ・画風文法）の共有リーフ型定義。
// graph 層の他ファイルおよび render / nodes 層から循環依存ゼロで参照できる。

import type { JsonValue, Rgba, Vec2 } from "./types";

export const SHADE_MATERIALS = [
  "matte",
  "metal",
  "gem",
  "cloth",
  "skin",
  "chrome",
  "velvet",
  "iridescent",
] as const;

export type ShadeMaterial = (typeof SHADE_MATERIALS)[number];

export const SHADE_MATERIAL_TO_ID: Readonly<Record<ShadeMaterial, number>> = {
  matte: 1,
  metal: 2,
  gem: 3,
  cloth: 4,
  skin: 5,
  chrome: 6,
  velvet: 7,
  iridescent: 8,
};

export const ID_TO_SHADE_MATERIAL: readonly (ShadeMaterial | undefined)[] = [
  undefined,
  "matte",
  "metal",
  "gem",
  "cloth",
  "skin",
  "chrome",
  "velvet",
  "iridescent",
];

/** 表面解決パスにおけるピクセル決定由来コード（Provenance マップ用）。 */
export const PROVENANCE_CODE = {
  BASE: 0,
  FEATURE_LOCK: 1,
  USER_LOCK: 2,
  CLUSTER_MERGED: 3,
  JAGGY_FIXED: 4,
  SELOUT: 5,
  INNER_LINE: 6,
  GAP_PRESERVED: 7,
  ACCEPTABLE_SHAPE: 8,
  TEMPORAL_HOLD: 9,
  STYLE_BREAKUP: 10,
} as const;

export type ProvenanceCode = (typeof PROVENANCE_CODE)[keyof typeof PROVENANCE_CODE];

export const PROVENANCE_LABELS: readonly string[] = [
  "base",
  "featureLock",
  "userLock",
  "clusterMerged",
  "jaggyFixed",
  "selout",
  "innerLine",
  "gapPreserved",
  "acceptableShape",
  "temporalHold",
  "styleBreakup",
];

export type ResolveContourMode = "selout" | "noOutline" | "occlusionInkOnly" | "uniform";
export type ResolveEdgeStyle = "hardCluster" | "tangentDither" | "organicBreakup" | "inkReserve";
export type ResolveInnerLineMode = "none" | "depthGap" | "partBoundary";

export interface CompiledMaterialGrammar {
  edge?: ResolveEdgeStyle;
  minCluster?: number;
  maxJagged?: number;
  darkReserveRatio?: number;
  dynamicTemporal?: boolean;
}

export interface CompiledResolveGrammar {
  contour?: ResolveContourMode;
  defaultEdge?: ResolveEdgeStyle;
  materials: ReadonlyMap<string, CompiledMaterialGrammar>;
}

export interface CompiledSurfaceFeature {
  id: string;
  part: string;
  minSize: readonly [number, number];
  keepContinuous: boolean;
  priority: number;
}

export type SurfaceShapeRuleKind = "openGap" | "sharpPoint";
export type TipDirection = "top" | "bottom" | "left" | "right" | "auto";

export interface CompiledSurfaceShapeRule {
  id: string;
  preserve: SurfaceShapeRuleKind;
  /** openGap 用: 隙間を死守する 2 部位名 */
  between?: readonly [string, string];
  minWidth?: number;
  /** openGap 用: 隙間を削る際に優先して保護する部位名（省略時は between[0] を保護） */
  protectPart?: string;
  /** sharpPoint 用: 対象部位名 */
  part?: string;
  tipDir?: TipDirection;
  maxTipWidth?: number;
  /** 対象クリップ名リスト（省略時は常時有効） */
  when?: readonly string[];
}

export interface CompiledAcceptableCandidate {
  intent: string;
  minLight: number;
  maxLight: number;
  rows: readonly string[];
}

export interface CompiledAcceptableShape {
  id: string;
  part: string;
  /** 部位 BBox 左上からの相対座標 [dx, dy] */
  anchor: Vec2;
  /** true のときキャンバス絶対座標として扱う（既定 false=部位相対） */
  absolute?: boolean;
  candidates: readonly CompiledAcceptableCandidate[];
}

export interface CompiledSurfaceLock {
  x: number;
  y: number;
  /** 指定時は該当部位の BBox 左上からの相対座標 */
  part?: string;
}

export interface CompiledSurfaceConfig {
  enabled: boolean;
  minClusterDefault: number;
  minClusterByPart: ReadonlyMap<string, number>;
  contourMode: ResolveContourMode;
  innerLine: ResolveInnerLineMode;
  depthGap: number;
  light: Vec2;
  outlineColor?: Rgba;
  features: readonly CompiledSurfaceFeature[];
  shapeRules: readonly CompiledSurfaceShapeRule[];
  acceptableShapes: readonly CompiledAcceptableShape[];
  locks: readonly CompiledSurfaceLock[];
  restAreas: readonly string[];
  restFactor: number;
  grammar?: CompiledResolveGrammar;
  temporal: {
    enabled: boolean;
    hysteresis: number;
    loop: boolean;
    dynamicParts: readonly string[];
  };
}

// ============================================================================
// R3: アクション作画リグ（drawings / contacts / clips.poses / transitions）
// ============================================================================

export interface CompiledDrawingVariant {
  name: string;
  /** 解決済みノード ID（part.* は展開後の出力ノード ID へ解決済み） */
  node: string;
  /** 差し替え作画のピボット（任意） */
  pivot?: Vec2;
  /** 基準作画のピボット（pivot との差分で位置合わせする任意指定） */
  basePivot?: Vec2;
}

export interface CompiledContactDef {
  id: string;
  /** 対象 composite.layers ノード ID（省略時は最初に members を含む composite） */
  composite?: string;
  /** 置換対象となる部位名（layers[].part）またはノード ID */
  members: readonly string[];
  /** 接触専用作画ノード ID（解決済み） */
  node: string;
  /** 挿入 Z 基準となるメンバー名（省略時は members 中の最前面） */
  zAnchor?: string;
  replaceMode: "override" | "mask";
  anchors: {
    primary: Vec2;
    secondary?: Vec2;
    targetBone?: string;
    targetSocket?: string;
  };
  maxDrift: number;
}

export type ClipPoseImpactMode = "none" | "invert" | "bw" | "flash";

export interface CompiledClipPose {
  id: string;
  /** 開始フレーム（0 始まり、前ポーズの累積から自動計算） */
  startFrame: number;
  /** このポーズが占めるフレーム数（>= 1） */
  frames: number;
  /** 部位名 -> drawings 内のバリアント名 */
  use: ReadonlyMap<string, string>;
  /** アクティブな contact ID リスト */
  contacts: readonly string[];
  /** 部位名 -> 更新コマ周期（1=毎コマ, 2=2コマ打ち, 3=3コマ打ち） */
  cadence: ReadonlyMap<string, number>;
  /** 1 コマ演出（invert / bw / flash） */
  impact: ClipPoseImpactMode;
  /** 任意の中割りスペーシング曲線値（0..1） */
  spacing?: readonly number[];
}

export interface CompiledTransitionHub {
  name: string;
  /** クリップ参照型ハブ */
  clip?: string;
  frame?: number;
  /** ノード参照型ハブ（解決済みノード ID） */
  node?: string;
  params?: ReadonlyMap<string, JsonValue>;
}

export type TransitionCarryMode = "matchVelocity" | "continue";

export interface CompiledTransitionRule {
  fromClip: string;
  /** 対象フレーム範囲（inclusive。未指定・"*" は全フレーム） */
  fromFrameStart?: number;
  fromFrameEnd?: number;
  toClip: string;
  /** ハブ名 / "smearOnly" / "direct" */
  via: string;
  frames: number;
  logic: "immediate" | "wait";
  preserve: readonly string[];
  /** slot 名 -> 引き継ぎモード */
  carry: ReadonlyMap<string, TransitionCarryMode>;
}

export interface CompiledTransitionsConfig {
  hubs: ReadonlyMap<string, CompiledTransitionHub>;
  rules: readonly CompiledTransitionRule[];
}
