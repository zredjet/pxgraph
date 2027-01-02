// Phase 12: 宣言的 2D シーン／マップ合成（`*.scene.px.json`）の型定義。
// 純粋 TS（Node fs 非依存）。アセットグラフの読み込みは SceneAssetLoader コールバックで注入する。

import type { EasingName } from "../graph/easing";
import type { CompiledHarmonyConfig } from "../graph/harmony-types";
import type { Issue, LookPreset, Rgba } from "../graph/types";
import type { GradePreset } from "../nodes/pixel/grade";
import type { DitherMode, PixelBuffer } from "../render/buffer";
import type { RenderResult } from "../render/engine";
import type { CompiledArrivalWave, CompiledMacroBrush, MacroAuditResult } from "./macro-types";
import type { CompiledValueDirector, ValueDirectorAuditResult } from "./value-types";

export type SceneLightingPreset = "day" | "sunset" | "twilight" | "midnight";
export type SceneLightingMode = "rgb" | "lut";
export type SceneAnchor = "bottom-center" | "top-left" | "center";
export type SceneTilesetMode = "autotile47" | "autotile16" | "single";
export const SCENE_WEATHER_MODES = ["rain", "snow", "fireflies", "petals", "embers", "dustMotes"] as const;
export type SceneWeatherMode = (typeof SCENE_WEATHER_MODES)[number];

export interface SceneNumberTrack {
  kind: "const" | "tween" | "keys";
  constVal?: number;
  from?: number;
  to?: number;
  ease?: EasingName;
  keys?: readonly { at: number; value: number; ease?: EasingName }[];
}

export interface CompiledSceneCanvas {
  width: number;
  height: number;
  frames: number;
  fps: number;
  loop: boolean;
  tileSize: number;
}

export interface CompiledSceneParallax {
  graph: string;
  variant?: string;
  y: number;
  scrollSpeed: number;
  repeatX: boolean;
}

/** Phase 28: カメラ振動（決定論的マイクロシェイク）。 */
export interface CompiledSceneCameraShake {
  ampX: number;
  ampY: number;
  freq: number;
  seed: number;
  decay: boolean;
}

/** Phase 28: 前景パララックス・フレーミング層（エンティティ＆照明より手前を高速スクロールする 3 層シネマティック奥行き）。 */
export interface CompiledSceneForeground {
  id: string;
  graph: string;
  x: number;
  y: number;
  scrollSpeed: number;
  repeatX: boolean;
  clip?: string;
  variant?: string;
  set?: Readonly<Record<string, string>>;
  silhouetteColor?: Rgba;
  silhouetteStrength: number;
  flipX: boolean;
  frameOffset: number;
  visible: boolean;
}

/** Phase 28: シーン横断ボリューメトリック・ゴッドレイ。 */
export interface CompiledSceneGodrays {
  strength: number;
  count: number;
  angle: number;
  width: number;
  color?: Rgba;
  speed: number;
  seed: number;
}

/** Phase 28: 嵐シーン用・決定論的雷鳴フラッシュ＆天空稲妻。 */
export interface CompiledSceneLightning {
  frames: readonly number[];
  boltX: number;
  color: Rgba;
  flashStrength: number;
  seed: number;
}

/** Phase 28: シーン全体への微細光学色収差ポスト FX。 */
export interface CompiledSceneChromatic {
  mode: "aberration" | "radial";
  amount: number;
  strength: number;
}

export interface CompiledSceneTileset {
  name: string;
  graph: string;
  mode: SceneTilesetMode;
  tileIndex: number;
  clip?: string;
  variant?: string;
  set?: Readonly<Record<string, string>>;
  solid: boolean;
}

export interface CompiledSceneTilemap {
  /** 元 JSON の `tilemaps[]` 配列における宣言インデックス（z ソート前）。 */
  sourceIndex: number;
  name: string;
  offsetX: number;
  offsetY: number;
  z: number;
  legend: ReadonlyMap<string, string | null>;
  rows: readonly string[];
}

export interface CompiledSceneEntity {
  id: string;
  graph: string;
  x: SceneNumberTrack;
  y: SceneNumberTrack;
  anchor: SceneAnchor;
  clip?: string;
  variant?: string;
  set?: Readonly<Record<string, string>>;
  flipX: boolean;
  frameOffset: number;
  z: number;
  ySort: boolean;
  visible: boolean;
  /** Phase 20: lighting.castShadows 有効時にこのエンティティが地面影を落とすか（既定 true）。 */
  castShadow?: boolean;
  /** Phase 20: waterReflection 水面より手前へ描く前景エンティティか（既定 false）。 */
  overWater?: boolean;
}

export interface CompiledSceneHud {
  id: string;
  graph: string;
  x: number;
  y: number;
  clip?: string;
  variant?: string;
  set?: Readonly<Record<string, string>>;
  frameOffset: number;
  visible: boolean;
}

export interface CompiledSceneLight {
  id: string;
  x: SceneNumberTrack;
  y: SceneNumberTrack;
  z: number;
  radius: number;
  color: Rgba;
  intensity: number;
  flicker: number;
  phase: number;
  /** Phase 24: 指向性スポットライト照射角（度。0=右、90=下、アニメトラック対応）。 */
  angle?: SceneNumberTrack;
  /** Phase 24: スポットライトのコーン開き角（度。省略または 360 で全方向点光源）。 */
  cone?: number;
  /** Phase 24: コーン外縁のフェザー柔らかさ（0.05..1、既定 0.35）。 */
  softness?: number;
  /** Phase 24: 大気中の可視コーン光条ボリューム強度（0..1、既定 0）。 */
  volumetric?: number;
  /** R2: パレット LUT 照明時の光源ファミリ名（例: "torch" / "moon" / "arcane"）。 */
  family?: string;
}

export interface CompiledSceneLutFamily {
  name: string;
  tint?: Rgba;
  shadowColor?: Rgba;
  highlightColor?: Rgba;
  terminatorTint?: Rgba;
  maxShift: number;
  /** 明示整数 LUT テーブル（[paletteIdx][bandIdx] -> outPaletteIdx）。省略時は OKLCH から決定論生成。 */
  table?: readonly (readonly number[])[];
}

export interface CompiledSceneBounceProbe {
  enabled: boolean;
  cellSize: number;
  strength: number;
  maxStepShift: number;
  excludeParts: readonly string[];
}

export interface CompiledSceneLutConfig {
  /** 共有マスターパレット（プリセット名 / #rrggbb[] 2..255 色 / "auto"）。 */
  palette: string | readonly string[];
  bands: readonly number[];
  wholeShiftMax: number;
  familyHysteresis: number;
  normalSplit: boolean;
  skyFamily?: string;
  presetFamilies?: Readonly<Record<string, string>>;
  families: readonly CompiledSceneLutFamily[];
  bounceProbe?: CompiledSceneBounceProbe;
  /** true（既定）のとき後段ポスト FX 後にマスターパレット内へ再スナップし色数増を防ぐ。 */
  lockFinal: boolean;
}

export interface ComposedSceneLutData {
  palette: readonly Rgba[];
  paletteHex: readonly string[];
  families: readonly string[];
  bands: readonly number[];
  /** 幅=palette.length、高さ=families.length * bands.length の RGBA8888 LUT テクスチャ。 */
  lutTexture: PixelBuffer;
  /** フレームごとの索引画像（R=basePaletteIdx, G=resolvedFamilyIdx, B=resolvedBandIdx, A=255/0）。 */
  indexedFrames: PixelBuffer[];
}

// D3: シーン接点作画＆相互干渉（couplings[]）
export interface CompiledImmersionCoupling {
  type: "immersion";
  id: string;
  entity: string;
  surfaceY: SceneNumberTrack;
  depth: number;
  meniscusColor: Rgba;
  submergeTint: Rgba;
  refractAmp: number;
  refractFreq: number;
  rippleWidth: number;
  seed: number;
}

export interface CompiledYieldingCoupling {
  type: "yielding";
  id: string;
  actor: string;
  prop: string;
  splitYOffset: number;
  pushPx: number;
  stiffness: number;
  frontTint?: Rgba;
}

export interface CompiledInterleaveCoupling {
  type: "interleave";
  id: string;
  actorA: string;
  actorB: string;
  /** 部位指定列（例: ["boss.palm", "hero.torso", "boss.fingers", "hero.cape"]）。 */
  order: readonly string[];
  indentPx: number;
  creaseShadow: boolean;
  shadowColor: Rgba;
}

export type ScarCouplingStyle = "cut" | "scorch" | "wet" | "footprint";

export interface CompiledScarCoupling {
  type: "scar";
  id: string;
  source: string;
  /** 対象エンティティ ID または "tilemap"。 */
  target: string;
  style: ScarCouplingStyle;
  depth: number;
  radius: number;
  frames?: readonly [number, number];
  socket?: string;
  emissive?: Rgba;
  seed: number;
}

export type CompiledSceneCoupling =
  | CompiledImmersionCoupling
  | CompiledYieldingCoupling
  | CompiledInterleaveCoupling
  | CompiledScarCoupling;

export interface SceneCouplingAuditEntry {
  id: string;
  type: CompiledSceneCoupling["type"];
  frame: number;
  bbox: readonly [x: number, y: number, w: number, h: number];
  affectedPixels: number;
  beforeCrop: PixelBuffer;
  afterCrop: PixelBuffer;
  seamMaskCrop: PixelBuffer;
}

export interface CompiledSceneLighting {
  enabled: boolean;
  mode?: SceneLightingMode;
  lut?: CompiledSceneLutConfig;
  preset: SceneLightingPreset;
  ambient?: readonly [number, number, number];
  sunDir?: readonly [number, number, number];
  sunColor?: readonly [number, number, number];
  sunIntensity?: number;
  bloom: number;
  bloomRadius: number;
  lights: readonly CompiledSceneLight[];
  /** Phase 20: 太陽／月方向（sunDir）に連動したエンティティ地面投影影。 */
  castShadows?: boolean;
  shadowOpacity?: number;
  shadowLength?: number;
  shadowColor?: Rgba;
  /** Phase 20: HD-2D 照明＋ブルーム後に指定パレットへディザ量子化ロックする。 */
  paletteLock?: string | readonly string[];
  paletteLockDither?: DitherMode;
  /** Phase 28: エンティティ足元の接地コンタクト AO 楕円影。 */
  contactShadows?: boolean;
  contactShadowOpacity?: number;
  contactShadowColor?: Rgba;
}

/** Phase 20: シーン全体の水面自動反転映り込みプレーン設定。 */
export interface CompiledSceneWaterReflection {
  y: number;
  height: number;
  squashY: number;
  waveAmp: number;
  wavelength: number;
  cycles: number;
  tint: Rgba;
  strength: number;
  fade: number;
  shimmer: number;
}

/** Phase 20/24: 大気遠近法フォグ＆シームレス雲影ゴボ＆パララックス深度別フォグ設定。 */
export interface CompiledSceneAtmosphere {
  fogColor: Rgba;
  fogAmount: number;
  fogStartY: number;
  fogEndY: number;
  cloudShadow: number;
  cloudScale: number;
  cloudSpeedX: number;
  cloudSpeedY: number;
  /** Phase 24: パララックス各層の移動速度（深度）に応じた遠景フォグ溶け込み強度（0..0.9）。 */
  parallaxFog?: number;
  /** Phase 28: シーン横断ボリューメトリック・ゴッドレイ光条柱。 */
  godrays?: CompiledSceneGodrays;
}

/** Phase 24/28: シーン内蔵シームレス天候エフェクト（雨＋水面自動波紋／雪／蛍／花びら／火の粉／塵光＋雷鳴フラッシュ）。 */
export interface CompiledSceneWeather {
  mode: SceneWeatherMode;
  count: number;
  wind: number;
  speed: number;
  color?: Rgba;
  opacity: number;
  waterRipples: boolean;
  /** E5: true にすると雨・雪パーティクルが世界内フキダシ上辺へ跳ね返る。 */
  interactWithDialogue?: boolean;
  seed: number;
  /** Phase 28: 決定論的雷鳴フラッシュ＆天空稲妻。 */
  lightning?: CompiledSceneLightning;
}

/** Phase 24: シーン全体の OKLCH ムードカラーグレーディング。 */
export interface CompiledSceneGrade {
  preset: GradePreset;
  strength: number;
  saturation: number;
  contrast: number;
  brightness: number;
  hueShift: number;
  shadowTint?: Rgba;
  highlightTint?: Rgba;
  tintStrength: number;
}

/** Phase 24: シネマティック四隅ビネット。 */
export interface CompiledSceneVignette {
  strength: number;
  radius: number;
  color: Rgba;
}

export interface CompiledScene {
  description?: string;
  canvas: CompiledSceneCanvas;
  style?: string;
  look?: LookPreset;
  background: Rgba;
  camera: {
    x: SceneNumberTrack;
    y: SceneNumberTrack;
    shake?: CompiledSceneCameraShake;
  };
  parallax?: CompiledSceneParallax;
  foreground?: readonly CompiledSceneForeground[];
  tilesets: ReadonlyMap<string, CompiledSceneTileset>;
  tilemaps: readonly CompiledSceneTilemap[];
  entities: readonly CompiledSceneEntity[];
  hud: readonly CompiledSceneHud[];
  lighting: CompiledSceneLighting;
  waterReflection?: CompiledSceneWaterReflection;
  atmosphere?: CompiledSceneAtmosphere;
  weather?: CompiledSceneWeather;
  grade?: CompiledSceneGrade;
  vignette?: CompiledSceneVignette;
  chromatic?: CompiledSceneChromatic;
  /** D3: 複数アセット間の物理接点作画（immersion / yielding / interleave / scar）。 */
  couplings?: readonly CompiledSceneCoupling[];
  /** E2: 空間バリュー予算＆構造省略ディレクター（オプトイン）。 */
  valueDirector?: CompiledValueDirector;
  /** E3: 形成履歴を持つ広域大筆背景（オプトイン）。 */
  macroBrush?: CompiledMacroBrush;
  /** E3: 地形流れ距離から逆算する到達時刻ウェーブ（オプトイン）。 */
  arrivalWaves?: readonly CompiledArrivalWave[];
  /** E4: シーン版ハーモニー静止融解プリセット（オプトイン）。 */
  harmony?: CompiledHarmonyConfig;
}

export interface SceneCompileResult {
  scene?: CompiledScene;
  issues: Issue[];
}

export interface LoadedSceneAsset {
  graphPath: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  loop: boolean;
  anchor: readonly [number, number];
  render: RenderResult;
}

export interface SceneAssetRequest {
  graph: string;
  clip?: string;
  variant?: string;
  set?: Readonly<Record<string, string>>;
  style?: string;
}

export type SceneAssetLoader = (req: SceneAssetRequest) => LoadedSceneAsset | { error: string };

export interface ResolvedTileCell {
  col: number;
  row: number;
  tileset: string;
  tileIndex: number;
  mask: number;
}

export interface ResolvedTilemapLayer {
  name: string;
  cols: number;
  rows: number;
  offsetX: number;
  offsetY: number;
  z: number;
  cells: readonly ResolvedTileCell[];
}

export interface ResolvedEntityPlacement {
  id: string;
  graph: string;
  x: number;
  y: number;
  anchor: SceneAnchor;
  clip?: string;
  variant?: string;
  flipX: boolean;
  width: number;
  height: number;
}

/** 不変アセット前提の単一描画セッション（`--time-of-day` 等）で 4ch 派生チャンネルを再利用するための不透明キャッシュ。 */
export interface SceneChannelCache {
  readonly __brand: "SceneChannelCache";
}

export interface ComposeSceneOptions {
  /** 時間帯プリセットを一時差し替えする（--preset / --time-of-day 用）。 */
  lightingPresetOverride?: SceneLightingPreset;
  /** 時代別ルックを一時差し替えする（--look 用）。 */
  lookOverride?: LookPreset;
  /** ライティングを強制 ON/OFF する。 */
  lightingEnabledOverride?: boolean;
  /** Phase 20: パレットロック先を一時差し替えする（--palette-lock 用）。 */
  paletteLockOverride?: string;
  /** 単一の不変レンダリングセッション内で派生法線/発光/光沢チャンネルを再利用するオプトインキャッシュ。 */
  channelCache?: SceneChannelCache;
  /** D3: true にすると接点監査用クロップ（couplingAudits）を記録する（既定 false）。 */
  captureCouplingAudits?: boolean;
  /** E2: true にすると 4 階調ノタン・歩行 0px ちらつき監査を含む valueAudit を記録する（既定 false）。 */
  captureValueAudit?: boolean;
  /** E3: true にすると形成履歴カラーマップ・スパース差分・到達時刻等高線を含む macroAudit を記録する（既定 false）。 */
  captureMacroAudit?: boolean;
  /** 内部専用: walkShimmerAudit の各ステップ再帰実行時に無限再帰を防ぐフラグ。 */
  _skipWalkShimmerAudit?: boolean;
  /** 内部専用: walkShimmerAudit 用のフレーム 0 静的ポスト LOD 背景取得フック。 */
  _onStaticBgFrame0?: (buf: PixelBuffer) => void;
}

export interface ComposedSceneResult {
  width: number;
  height: number;
  frames: PixelBuffer[];
  unlitFrames: PixelBuffer[];
  normalFrames: PixelBuffer[];
  emissiveFrames: PixelBuffer[];
  specularFrames: PixelBuffer[];
  /** R2: lighting.mode === "lut" 時のパレット LUT テクスチャ＆索引フレーム列。 */
  lutData?: ComposedSceneLutData;
  /** D3: captureCouplingAudits 有効時の 4x 接点監査クロップ一覧。 */
  couplingAudits?: readonly SceneCouplingAuditEntry[];
  /** E2: captureValueAudit 有効時の空間バリュー予算・ノタン・歩行ちらつき監査結果。 */
  valueAudit?: ValueDirectorAuditResult;
  /** E3: captureMacroAudit 有効時の広域大筆・チャンクドリフト・到達時刻ウェーブ監査結果。 */
  macroAudit?: MacroAuditResult;
  resolvedTilemaps: ResolvedTilemapLayer[];
  resolvedEntities: ResolvedEntityPlacement[];
  /** 各フレームの評価済みカメラ座標 `[camX, camY]`（シェイク込み）。 */
  cameraOffsets?: ReadonlyArray<readonly [number, number]>;
  loadedAssets: ReadonlyMap<string, LoadedSceneAsset>;
  stats: {
    width: number;
    height: number;
    frames: number;
    fps: number;
    tileCount: number;
    entityCount: number;
    hudCount: number;
    lightCount: number;
    uniqueAssets: number;
    uniqueColors: number;
  };
  issues: Issue[];
}
