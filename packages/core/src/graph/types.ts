// グラフ・パレット・評価・描画で共有する型定義。
// any は使わない。

import type { CompiledTypographyStyle } from "./dialogue-types";
import type { CompiledHarmonyConfig } from "./harmony-types";
import type { CompiledRedlinesConfig } from "./redline-types";
import type {
  CompiledClipPose,
  CompiledContactDef,
  CompiledDrawingVariant,
  CompiledResolveGrammar,
  CompiledSurfaceConfig,
  CompiledTransitionsConfig,
} from "./surface-types";

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
  [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];

export type Severity = "error" | "warning";

export interface Issue {
  severity: Severity;
  code: string;
  path: string;
  message: string;
  hint?: string;
}

/** 0..255 整数の RGBA 色（ストレートアルファ）。 */
export type Rgba = readonly [r: number, g: number, b: number, a: number];
export type Vec2 = readonly [x: number, y: number];

export type ParamType = "int" | "number" | "bool" | "vec2" | "color";

export interface CompiledParamDef {
  name: string;
  type: ParamType;
  value: number | boolean | Vec2 | Rgba;
  rawValue: JsonValue;
  min?: number;
  max?: number;
  label?: string;
}

export type CanvasEdge = "top" | "bottom" | "left" | "right";
export const VALID_CANVAS_EDGES: readonly CanvasEdge[] = ["top", "bottom", "left", "right"] as const;

export interface CompiledCanvas {
  width: number;
  height: number;
  frames: number;
  fps: number;
  /** Phase 34: フレームごとの再生時間（ms、長さ === frames）。省略時は 1000 / fps 均等。 */
  frameDurations?: readonly number[];
  loop: boolean;
  tile: boolean;
  anchor: Vec2;
  allowSemiAlpha: boolean;
  /** Phase 39: W_CLIPPED を意図的に許容する辺（例: ["bottom"] で歩行キャラの足元接地を許可）。 */
  allowEdges?: readonly CanvasEdge[];
}

export interface CompiledRamp {
  /** 1 始まりのランプ ID（0 はランプなし）。 */
  id: number;
  /** パレット名または無名ランプ用の内部キー。 */
  name: string;
  /** 暗い色 -> 明るい色 の昇順。 */
  colors: readonly Rgba[];
}

export interface CompiledPalette {
  /** 単色エントリ（名前 -> RGBA）。 */
  colors: ReadonlyMap<string, Rgba>;
  /** ランプエントリ（名前 -> CompiledRamp）。 */
  ramps: ReadonlyMap<string, CompiledRamp>;
  /** ID 順のランプ一覧（index 0 はダミー、index 1..N が rampId 1..N に対応）。 */
  rampsById: readonly CompiledRamp[];
}

export interface DecodedImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export type ImageLoader = (relPath: string) => DecodedImage | { error: string };

/** Phase 14: 4 方向 RPG キャラクター向け向き識別子。 */
export type Direction4 = "down" | "right" | "up" | "left";

export const VALID_DIRECTIONS: readonly Direction4[] = ["down", "right", "up", "left"] as const;

export function isDirection4(v: unknown): v is Direction4 {
  return typeof v === "string" && (VALID_DIRECTIONS as readonly string[]).includes(v);
}

/** 評価時に解決される値表現。 */
export interface EvalContext {
  t: number;
  frame: number;
  frames: number;
  w: number;
  h: number;
  /** Phase 14: アクティブ向き（未指定は "down"）。 */
  direction?: Direction4;
  params: ReadonlyMap<string, number | boolean | Vec2 | Rgba>;
  vars: ReadonlyMap<string, number>;
  palette: CompiledPalette;
}

export type ValueResolver<T> = (ctx: EvalContext) => T;

export const LAYER_BLEND_MODES = [
  "normal",
  "subtract",
  "mask",
  "replace",
  "behind",
  "heightAdd",
  "maxHeight",
  "multiply",
  "screen",
  "add",
  "overlay",
  "softLight",
  "clip",
] as const;

export type LayerBlendMode = (typeof LAYER_BLEND_MODES)[number];

export type LayerDitherMode =
  | "none"
  | "bayer2"
  | "bayer4"
  | "checker"
  | "blueNoise"
  | "hatch45"
  | "hatch135"
  | "crosshatch"
  | "halftone"
  | "scanline";

export interface CompiledLayerSpec {
  in: string;
  /** R1/R3: 部位名（省略時は in ノード ID をフォールバック名として使用）。 */
  part?: string;
  mode: LayerBlendMode;
  offset: ValueResolver<Vec2>;
  visible: ValueResolver<boolean>;
  /** Phase 9: ボーン回転継承時の回転角（度）。0 なら回転しない。 */
  angle?: ValueResolver<number>;
  /** Phase 9: ボーン回転の中心座標（省略時はボーン pivot またはキャンバス中央）。 */
  pivot?: ValueResolver<Vec2>;
  /** Phase 21: レイヤー不透明度（0..1、アニメ式対応。既定 1）。 */
  opacity?: ValueResolver<number>;
  /** Phase 21: 部分不透明度／ブレンド時のドット絵ディザ方式（既定 "none"）。 */
  dither?: LayerDitherMode;
  /** Phase 21: ブレンド後の色を既存パレット内へスナップするか（既定 false）。 */
  snapToPalette?: boolean;
}

export interface CompiledPixelPatchItem {
  x: ValueResolver<number>;
  y: ValueResolver<number>;
  color: ValueResolver<Rgba | null>;
  rampId: number;
}

export interface CompiledLegendEntry {
  color: Rgba;
  rampId: number;
}

export interface CompiledColorMapEntry {
  from: Rgba;
  to: Rgba;
}

export interface CompiledNode {
  id: string;
  type: string;
  comment?: string;
  /** Phase 34: true なら非破壊バイパス（入力素通し／ソースノードは透明フレーム）。 */
  disabled?: boolean;
  /** Phase 34: disabled 部品インスタンス出口ノード用の明示バイパス先（ノード ID または null=透明）。 */
  bypassTo?: string | null;
  /** 単一入力ポート（入力名 -> 接続元ノード ID）。 */
  inputs: ReadonlyMap<string, string>;
  /** `composite.layers` 用の可変長レイヤー接続。 */
  layers?: readonly CompiledLayerSpec[];
  /** パラメータ名 -> フレームごとに評価するリゾルバ。 */
  params: ReadonlyMap<string, ValueResolver<unknown>>;
  /** ノードまたはスタイル既定値で明示指定されたパラメータ名の集合（省略時のフォールバック判定用）。 */
  explicitParams?: ReadonlySet<string>;
}

/** Phase 34: トップレベル `groups`（ノード群の視覚グルーピング・折りたたみ・Mermaid subgraph）。 */
export interface CompiledGroupDef {
  id: string;
  label: string;
  color?: string;
  nodes: readonly string[];
  collapsed?: boolean;
}

export interface CompiledVarDef {
  name: string;
  eval: ValueResolver<number>;
  usesTime: boolean;
}

export interface CompiledPartDef {
  name: string;
  label?: string;
  comment?: string;
  inputs: readonly string[];
  params: ReadonlyMap<string, CompiledParamDef>;
  out: string;
}

export interface CompiledPartInstance {
  id: string;
  part: string;
  outNodeId: string;
  innerNodeIds: readonly string[];
}

export type VoxelPrimitiveKind = "box" | "sphere" | "cylinder" | "cone" | "pyramid";
export type VoxelPatternKind = "none" | "panel" | "rivets" | "stripes" | "checker" | "brick" | "vent";

export type Vec3 = readonly [x: number, y: number, z: number];

export interface CompiledVoxelShape {
  kind: VoxelPrimitiveKind;
  pos: ValueResolver<Vec3>;
  size: ValueResolver<Vec3>;
  rot: ValueResolver<Vec3>;
  rampId: number;
  ramp: CompiledRamp | null;
  color: ValueResolver<Rgba | null>;
  emissive: number;
  specular: number;
  subtract: boolean;
  pattern: VoxelPatternKind;
  patternScale: number;
}

export type SdfPrimitiveKind =
  | "circle"
  | "box"
  | "roundedBox"
  | "capsule"
  | "polygon"
  | "ring"
  | "star"
  | "crescent";

export type SdfOp = "union" | "smoothUnion" | "subtract" | "smoothSubtract" | "intersect";

export interface CompiledSdfShape {
  kind: SdfPrimitiveKind;
  op: SdfOp;
  smoothK: ValueResolver<number>;
  pos: ValueResolver<Vec2>;
  to: ValueResolver<Vec2>;
  size: ValueResolver<Vec2>;
  r: ValueResolver<number>;
  r2: ValueResolver<number>;
  angle: ValueResolver<number>;
  points?: readonly ValueResolver<Point2D>[];
  spikes: number;
  cutOffset: ValueResolver<Vec2>;
  onion: ValueResolver<number>;
  ramp: CompiledRamp | null;
}

export interface CompiledEventDef {
  frame: number;
  name: string;
  socket?: string;
  params?: Readonly<Record<string, JsonPrimitive>>;
}

export interface CompiledClipDef {
  name: string;
  description?: string;
  frames: number;
  fps: number;
  /** Phase 34: クリップ固有のフレーム別再生時間（ms、長さ === frames）。 */
  frameDurations?: readonly number[];
  loop: boolean;
  anchor?: Vec2;
  params: ReadonlyMap<string, JsonValue>;
  /** Phase 12: クリップ固有の共通モーションプリセット。 */
  motion?: CompiledMotionSpec;
  /** Phase 14: クリップ固有のアニメーションフレームイベント。 */
  events?: readonly CompiledEventDef[];
  /** R3: タイムシートポーズ定義（差し替え作画・接触作画・異周期コマ打ち・インパクトフレーム）。 */
  poses?: readonly CompiledClipPose[];
}

export type MotionPresetName =
  | "idle_breathe"
  | "walk_rpg4"
  | "run_dash"
  | "slash_combo3"
  | "cast_spell"
  | "hurt"
  | "death"
  | "walk_4dir"
  | "attack_4dir";

export type MotionFacing = "down" | "side" | "up" | "left";

export interface CompiledMotionSpec {
  preset: MotionPresetName;
  intensity: number;
  facing: MotionFacing;
  phase: number;
}

export type GraphLoader = (
  relPath: string,
  fromPath?: string,
) => { text: string; resolvedPath: string } | { error: string };

export interface CompiledRigIk {
  target: ValueResolver<Vec2>;
  len1: ValueResolver<number>;
  len2: ValueResolver<number>;
  bend: ValueResolver<number>;
}

export interface CompiledRigSpring {
  stiffness: number;
  damping: number;
}

export interface CompiledRigBone {
  name: string;
  parent?: string;
  /** ローカルオフセット（親ボーン空間）。 */
  offset: ValueResolver<Vec2>;
  /** Phase 9: ローカル回転角（度、時計回り）。既定 0。 */
  angle: ValueResolver<number>;
  /** Phase 9: 回転中心（任意）。 */
  pivot?: ValueResolver<Vec2>;
  /** Phase 9: 2 ボーン解析 IK 設定（任意）。 */
  ik?: CompiledRigIk;
  /** Phase 9: 決定的バネ遅延追従設定（任意）。 */
  spring?: CompiledRigSpring;
}

export interface CompiledSlotDef {
  name: string;
  node: string;
  z: number;
}

export interface CompiledSocketDef {
  name: string;
  bone?: string;
  pos: ValueResolver<Vec2>;
  angle: ValueResolver<number>;
}

export type HitboxKind = "hitbox" | "hurtbox" | "collider";

export interface CompiledHitboxDef {
  name: string;
  kind: HitboxKind;
  node?: string;
  pad: number;
  rect?: readonly [ValueResolver<number>, ValueResolver<number>, ValueResolver<number>, ValueResolver<number>];
  visible: ValueResolver<boolean>;
}

export type LookPreset = "none" | "fc" | "gb" | "snes" | "hd2d" | "pico8" | "sweetie16";

export type StyleLoader = (relPath: string) => string | { error: string };

export interface CompiledParallaxLayer {
  node: string;
  name: string;
  speed: number;
}

export interface CompiledVariantDef {
  name: string;
  params: ReadonlyMap<string, JsonValue>;
}

export interface CompiledGraph {
  description?: string;
  /** Phase 12: `extends` で継承した親グラフパスのチェーン。 */
  extendsChain?: readonly string[];
  stylePath?: string;
  styleName?: string;
  look?: LookPreset;
  /** Phase 12: アクティブな共通モーションプリセット（クリップ指定またはトップレベル指定）。 */
  motion?: CompiledMotionSpec;
  /** Phase 14: グラフがサポートする向き一覧（例: ["down", "right", "up", "left"]）。 */
  directions?: readonly Direction4[];
  /** Phase 14: 現在のコンパイル対象向き。 */
  activeDirection?: Direction4;
  /** Phase 14: アクティブなアニメーションフレームイベント一覧。 */
  events: readonly CompiledEventDef[];
  /** Phase 15: 多言語 UI 向けロケール辞書（言語コード -> キー -> 文字列）。 */
  locales?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** Phase 15: 現在のコンパイル対象ロケール（例: "ja" / "en"）。 */
  activeLocale?: string;
  parallax: readonly CompiledParallaxLayer[];
  canvas: CompiledCanvas;
  params: ReadonlyMap<string, CompiledParamDef>;
  vars: ReadonlyMap<string, CompiledVarDef>;
  varOrder: readonly string[];
  rig: ReadonlyMap<string, CompiledRigBone>;
  rigOrder: readonly string[];
  slots: readonly CompiledSlotDef[];
  sockets: readonly CompiledSocketDef[];
  hitboxes: readonly CompiledHitboxDef[];
  palette: CompiledPalette;
  images: ReadonlyMap<string, DecodedImage>;
  parts: ReadonlyMap<string, CompiledPartDef>;
  partInstances: ReadonlyMap<string, CompiledPartInstance>;
  clips: ReadonlyMap<string, CompiledClipDef>;
  activeClip?: string;
  variants: ReadonlyMap<string, CompiledVariantDef>;
  activeVariant?: string;
  /** Phase 34: トップレベル `groups` 定義（空なら未定義またはサイズ 0）。 */
  groups?: ReadonlyMap<string, CompiledGroupDef>;
  /** Phase 39: グラフ単位で意図的に抑制する警告・リントコード一覧（W_* / L_* / C_* のみ対象）。 */
  lintIgnore?: readonly string[];
  /** R1: 共有スタイル由来のクラスタ解決文法（pxgraph.style.json の resolveGrammar）。 */
  styleResolveGrammar?: CompiledResolveGrammar;
  /** E5: 共有スタイル由来のタイポグラフィ設定（pxgraph.style.json の typography）。 */
  styleTypography?: CompiledTypographyStyle;
  /** R1: トップレベル部位ローカル表面解決設定（オプトイン）。 */
  surface?: CompiledSurfaceConfig;
  /** E1: 出自逆追跡・多層赤入れ規則設定（オプトイン）。 */
  redlines?: CompiledRedlinesConfig;
  /** E4: 時間再構成・特別作画つきハーモニー静止融解設定（オプトイン）。 */
  harmony?: CompiledHarmonyConfig;
  /** E1: 任意のアセット識別子（match.asset / goldenPins.asset 照合用）。 */
  assetId?: string;
  /** R1: 遅延表面チャンネルを記録する必要があるか（surface / pixel.resolve / redlines / harmony / draw.dialogue 存在時に true）。 */
  recordSurface?: boolean;
  /** R1: コンパイル時に決定論的採番されたグラフ内安定部位 ID テーブル（partName -> 1..N）。 */
  partIdTable?: ReadonlyMap<string, number>;
  /** R3: 部位別差し替え作画テーブル（partName -> variantName -> def）。 */
  drawings?: ReadonlyMap<string, ReadonlyMap<string, CompiledDrawingVariant>>;
  /** R3: 複数部位をまたぐ接触作画テーブル（contactId -> def）。 */
  contacts?: ReadonlyMap<string, CompiledContactDef>;
  /** R3: 操作中断遷移テーブル（hubs + rules）。 */
  transitions?: CompiledTransitionsConfig;
  nodes: ReadonlyMap<string, CompiledNode>;
  /** トポロジカルソート済みの評価順（出力ノードを含む）。 */
  order: readonly string[];
  /** 出力ノード ID の一覧。 */
  outputs: readonly string[];
}

export interface CompileOptions {
  /** CLI `--set` による params の一時上書き（文字列で渡す）。 */
  overrides?: ReadonlyMap<string, string>;
  /** `image.load` のファイル読み込み関数（CLI やテストから注入する）。 */
  loadImage?: ImageLoader;
  /** `--image` による `image.load` パス差し替え。 */
  imageOverride?: string;
  /** Phase 3: `--clip <name>` で選択するクリップ名。 */
  clip?: string;
  /** Phase 3: `--variant <name>` で選択するバリアント名。 */
  variant?: string;
  /** Phase 7: `style` ファイル読み込み関数（CLI やテストから注入する）。 */
  loadStyle?: StyleLoader;
  /** Phase 7: `--style <file>` による共有スタイル差し替え。 */
  styleOverride?: string;
  /** Phase 7: `--look <preset>` による時代別ルック変換。 */
  lookOverride?: LookPreset;
  /** Phase 12: `extends` で親グラフを読み込むローダー（CLI やテストから注入する）。 */
  loadGraph?: GraphLoader;
  /** Phase 12: 現在のグラフの基準パス（循環検出および相対 `extends` 解決用）。 */
  basePath?: string;
  /** Phase 14: `--direction <down|right|up|left>` で指定するキャラクター向き。 */
  direction?: Direction4;
  /** Phase 15: `--locale <lang>` で選択する多言語ロケール名（例: "ja" / "en"）。 */
  locale?: string;
  /** Phase 15: `--locale-file` 等で外部注入するロケール文字列辞書の上書きマップ。 */
  localeStrings?: Readonly<Record<string, string>>;
  /** E1: アセット識別子（`redlines.match.asset` / `goldenPins.asset` 照合用）。 */
  assetId?: string;
}

export interface CompileResult {
  graph?: CompiledGraph;
  issues: Issue[];
}

/** `pixel.shade` や `draw.*` で使う高さプロファイル。 */
export type HeightProfile = "flat" | "dome" | "bevel" | "ridge" | "cylinderH" | "cylinderV";

export interface Point2D {
  x: number;
  y: number;
}
