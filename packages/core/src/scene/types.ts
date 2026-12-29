// Phase 12: 宣言的 2D シーン／マップ合成（`*.scene.px.json`）の型定義。
// 純粋 TS（Node fs 非依存）。アセットグラフの読み込みは SceneAssetLoader コールバックで注入する。

import type { EasingName } from "../graph/easing";
import type { Issue, LookPreset, Rgba } from "../graph/types";
import type { GradePreset } from "../nodes/pixel/grade";
import type { DitherMode, PixelBuffer } from "../render/buffer";
import type { RenderResult } from "../render/engine";

export type SceneLightingPreset = "day" | "sunset" | "twilight" | "midnight";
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
}

export interface CompiledSceneLighting {
  enabled: boolean;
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
}

export interface ComposedSceneResult {
  width: number;
  height: number;
  frames: PixelBuffer[];
  unlitFrames: PixelBuffer[];
  normalFrames: PixelBuffer[];
  emissiveFrames: PixelBuffer[];
  specularFrames: PixelBuffer[];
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
