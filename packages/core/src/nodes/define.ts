// ノード定義の仕組み（SPEC 7 章）。
// 検証、`pxgraph nodes`、`docs/NODES.md`、将来の GUI インスペクタはすべてこの定義から生成する。

import type { CompiledDialogueBeat, CompiledTypographyStyle } from "../graph/dialogue-types";
import type {
  CompiledResolveGrammar,
  CompiledSurfaceConfig,
} from "../graph/surface-types";
import type {
  CompiledCanvas,
  CompiledColorMapEntry,
  CompiledLayerSpec,
  CompiledLegendEntry,
  CompiledPalette,
  CompiledPixelPatchItem,
  CompiledRamp,
  DecodedImage,
  EvalContext,
  JsonValue,
  Point2D,
  Rgba,
  SdfOp,
  SdfPrimitiveKind,
  Vec2,
  Vec3,
  VoxelPatternKind,
  VoxelPrimitiveKind,
} from "../graph/types";
import type { PixelBuffer } from "../render/buffer";

export interface NumericOptions {
  min?: number;
  max?: number;
  hardMin?: number;
  hardMax?: number;
  unit?: string;
}

export interface IntParam extends NumericOptions {
  kind: "int";
  default: number;
  animatable: boolean;
  doc: string;
}

export interface NumberParam extends NumericOptions {
  kind: "number";
  default: number;
  animatable: boolean;
  doc: string;
}

export interface BoolParam {
  kind: "bool";
  default: boolean;
  animatable: boolean;
  doc: string;
}

export interface Vec2Param {
  kind: "vec2";
  default: Vec2;
  animatable: boolean;
  doc: string;
}

export interface ColorParam {
  kind: "color";
  /** 既定値（`#rrggbb` / `transparent` / 空文字は未指定扱い）。 */
  default: string;
  optional?: boolean;
  animatable: boolean;
  doc: string;
}

export interface RampParam {
  kind: "ramp";
  /** 既定値（空文字はランプなし）。 */
  default: string;
  doc: string;
}

export interface EnumParam<T extends string | number = string | number> {
  kind: "enum";
  default: T;
  options: readonly T[];
  doc: string;
}

export interface PointsParam {
  kind: "points";
  default: readonly Vec2[];
  minPoints?: number;
  doc: string;
}

export interface GridRowsParam {
  kind: "gridRows";
  default: readonly string[];
  doc: string;
}

export interface LegendParam {
  kind: "legend";
  default: Record<string, string>;
  doc: string;
}

export interface PixelsParam {
  kind: "pixels";
  default: readonly JsonValue[];
  doc: string;
}

export interface PerFramePixelsParam {
  kind: "perFramePixels";
  default: Record<string, readonly JsonValue[]>;
  doc: string;
}

export interface LayersParam {
  kind: "layers";
  default: readonly JsonValue[];
  doc: string;
}

export interface FileParam {
  kind: "file";
  default: "";
  doc: string;
}

export interface ColorMapParam {
  kind: "colorMap";
  default: Record<string, string>;
  doc: string;
}

export interface StringParam {
  kind: "string";
  default: string;
  doc: string;
}

export interface VoxelShapesParam {
  kind: "voxelShapes";
  default: readonly JsonValue[];
  doc: string;
}

export interface SdfShapesParam {
  kind: "sdfShapes";
  default: readonly JsonValue[];
  doc: string;
}

export interface RampEnumMapParam<T extends string = string> {
  kind: "rampEnumMap";
  default: Record<string, T>;
  options: readonly T[];
  doc: string;
}

export interface DialogueBeatsParam {
  kind: "dialogueBeats";
  default: readonly JsonValue[];
  doc: string;
}

export type ParamDef =
  | IntParam
  | NumberParam
  | BoolParam
  | Vec2Param
  | ColorParam
  | RampParam
  | EnumParam
  | PointsParam
  | GridRowsParam
  | LegendParam
  | PixelsParam
  | PerFramePixelsParam
  | LayersParam
  | FileParam
  | ColorMapParam
  | StringParam
  | VoxelShapesParam
  | SdfShapesParam
  | RampEnumMapParam
  | DialogueBeatsParam;

export const p = {
  int: (options: NumericOptions & { default: number; animatable?: boolean; doc: string }): IntParam => ({
    kind: "int",
    animatable: true,
    ...options,
  }),
  number: (options: NumericOptions & { default: number; animatable?: boolean; doc: string }): NumberParam => ({
    kind: "number",
    animatable: true,
    ...options,
  }),
  bool: (options: { default: boolean; animatable?: boolean; doc: string }): BoolParam => ({
    kind: "bool",
    animatable: true,
    ...options,
  }),
  vec2: (options: { default: Vec2; animatable?: boolean; doc: string }): Vec2Param => ({
    kind: "vec2",
    animatable: true,
    ...options,
  }),
  color: (options: { default: string; optional?: boolean; animatable?: boolean; doc: string }): ColorParam => ({
    kind: "color",
    animatable: true,
    ...options,
  }),
  ramp: (options: { default?: string; doc: string }): RampParam => ({
    kind: "ramp",
    default: options.default ?? "",
    doc: options.doc,
  }),
  enum: <const T extends string | number>(options: { default: T; options: readonly T[]; doc: string }): EnumParam<T> => ({
    kind: "enum",
    ...options,
  }),
  points: (options: { default?: readonly Vec2[]; minPoints?: number; doc: string }): PointsParam => ({
    kind: "points",
    default: options.default ?? [],
    ...(options.minPoints !== undefined ? { minPoints: options.minPoints } : {}),
    doc: options.doc,
  }),
  gridRows: (options: { default?: readonly string[]; doc: string }): GridRowsParam => ({
    kind: "gridRows",
    default: options.default ?? [],
    doc: options.doc,
  }),
  legend: (options: { default?: Record<string, string>; doc: string }): LegendParam => ({
    kind: "legend",
    default: options.default ?? {},
    doc: options.doc,
  }),
  pixels: (options: { default?: readonly JsonValue[]; doc: string }): PixelsParam => ({
    kind: "pixels",
    default: options.default ?? [],
    doc: options.doc,
  }),
  perFramePixels: (options: { default?: Record<string, readonly JsonValue[]>; doc: string }): PerFramePixelsParam => ({
    kind: "perFramePixels",
    default: options.default ?? {},
    doc: options.doc,
  }),
  layers: (options: { doc: string }): LayersParam => ({
    kind: "layers",
    default: [],
    doc: options.doc,
  }),
  file: (options: { doc: string }): FileParam => ({
    kind: "file",
    default: "",
    doc: options.doc,
  }),
  colorMap: (options: { doc: string }): ColorMapParam => ({
    kind: "colorMap",
    default: {},
    doc: options.doc,
  }),
  string: (options: { default?: string; doc: string }): StringParam => ({
    kind: "string",
    default: options.default ?? "",
    doc: options.doc,
  }),
  voxelShapes: (options: { default?: readonly JsonValue[]; doc: string }): VoxelShapesParam => ({
    kind: "voxelShapes",
    default: options.default ?? [],
    doc: options.doc,
  }),
  sdfShapes: (options: { default?: readonly JsonValue[]; doc: string }): SdfShapesParam => ({
    kind: "sdfShapes",
    default: options.default ?? [],
    doc: options.doc,
  }),
  rampEnumMap: <const T extends string>(options: {
    options: readonly T[];
    default?: Record<string, T>;
    doc: string;
  }): RampEnumMapParam<T> => ({
    kind: "rampEnumMap",
    default: options.default ?? {},
    options: options.options,
    doc: options.doc,
  }),
  dialogueBeats: (options: { default?: readonly JsonValue[]; doc: string }): DialogueBeatsParam => ({
    kind: "dialogueBeats",
    default: options.default ?? [],
    doc: options.doc,
  }),
};

export interface InputDef {
  doc: string;
  optional?: boolean;
}

export interface ResolvedRampValue {
  rampId: number;
  ramp: CompiledRamp | null;
}

export interface ResolvedLayerEntry {
  sourceId: string;
  layerTag?: number;
  part?: string;
  partId?: number;
  buffer: PixelBuffer;
  mode: CompiledLayerSpec["mode"];
  offset: Vec2;
  visible: boolean;
  angle?: number;
  pivot?: Vec2;
  opacity?: number;
  dither?: CompiledLayerSpec["dither"];
  snapToPalette?: boolean;
}

export interface ResolvedPixelPatch {
  x: number;
  y: number;
  color: Rgba | null;
  rampId: number;
}

export interface ResolvedVoxelShape {
  kind: VoxelPrimitiveKind;
  pos: Vec3;
  size: Vec3;
  rot: Vec3;
  rampId: number;
  ramp: CompiledRamp | null;
  color: Rgba | null;
  emissive: number;
  specular: number;
  subtract: boolean;
  pattern: VoxelPatternKind;
  patternScale: number;
}

export interface ResolvedSdfShape {
  kind: SdfPrimitiveKind;
  op: SdfOp;
  smoothK: number;
  pos: Vec2;
  to: Vec2;
  size: Vec2;
  r: number;
  r2: number;
  angle: number;
  points?: readonly Point2D[];
  spikes: number;
  cutOffset: Vec2;
  onion: number;
  rampId: number;
  ramp: CompiledRamp | null;
}

export interface NodeExecContext {
  readonly nodeId: string;
  readonly canvas: CompiledCanvas;
  readonly evalCtx: EvalContext;
  readonly palette: CompiledPalette;
  /** R1: true のとき composite.layers / pixel.shade が遅延表面チャンネルを記録する。 */
  readonly recordSurface: boolean;
  /** R1: 共有スタイルの解決文法（任意）。 */
  readonly styleResolveGrammar?: CompiledResolveGrammar;
  /** E5: 共有スタイルのタイポグラフィ設定（任意）。 */
  readonly styleTypography?: CompiledTypographyStyle;
  /** R1: グラフ内安定部位 ID テーブル（任意）。 */
  readonly partIdTable?: ReadonlyMap<string, number>;
  /** R1: トップレベル surface 設定（任意）。 */
  readonly graphSurface?: CompiledSurfaceConfig;
  /** 現在のアクティブクリップ名（任意）。 */
  readonly activeClip?: string;
  /** D1/D2/E5 診断キャプチャ用コールバック（オプトイン、通常描画時は undefined）。 */
  readonly onAudit?: (kind: "proxy" | "fracture" | "dialogue", data: unknown) => void;
  /** 実行時警告発行コールバック（W_DIALOGUE_MISSING_GLYPH 等）。 */
  readonly onWarning?: (issue: import("../graph/types").Issue) => void;
  input(name: string): PixelBuffer | undefined;
  /** 指定した相対フレーム差（例: -1 = 1 フレーム前）の入力バッファを返す（vfx.afterimage 用）。 */
  inputAtFrame(name: string, frameOffset: number, wrapLoop?: boolean): PixelBuffer | undefined;
  requireInput(name: string): PixelBuffer;
  layers(): readonly ResolvedLayerEntry[];
  image(name: string): DecodedImage | undefined;
  /** 当該パラメータがノード（またはスタイル既定）で明示指定されているか。 */
  hasParam(name: string): boolean;
  int(name: string): number;
  number(name: string): number;
  bool(name: string): boolean;
  vec2(name: string): Vec2;
  color(name: string): Rgba | null;
  ramp(name: string): ResolvedRampValue;
  enumVal(name: string): string | number;
  points(name: string): readonly Point2D[];
  gridRows(name: string): readonly string[];
  legend(name: string): ReadonlyMap<string, CompiledLegendEntry>;
  pixels(name: string): readonly ResolvedPixelPatch[];
  perFramePixels(name: string): ReadonlyMap<number, readonly CompiledPixelPatchItem[]>;
  colorMap(name: string): readonly CompiledColorMapEntry[];
  string(name: string): string;
  voxelShapes(name: string): readonly ResolvedVoxelShape[];
  sdfShapes(name: string): readonly ResolvedSdfShape[];
  rampEnumMap(name: string): ReadonlyMap<number, string>;
  dialogueBeats(name: string): readonly CompiledDialogueBeat[];
}

export interface NodeDef {
  type: string;
  summary: string;
  inputs: Record<string, InputDef>;
  params: Record<string, ParamDef>;
  example: Record<string, JsonValue>;
  /** 時間軸（複数フレーム）履歴やフレーム 0 基準アンカーに依存するノードは true。 */
  temporal?: boolean;
  execute: (ctx: NodeExecContext) => PixelBuffer;
  /** 任意: 全フレームを一括評価するシーケンス実行（履歴ヒステリシス・ループ収束・フレーム間キャッシュ向け）。 */
  executeSequence?: (ctxs: readonly NodeExecContext[]) => PixelBuffer[];
}

export function defineNode(def: NodeDef): NodeDef {
  return def;
}
