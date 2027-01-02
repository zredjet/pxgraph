// `pxgraph build` の共有型定義（リーフモジュール・ランタイム循環防止）。

import type {
  GenericImageFit,
  LookPreset,
  RpgMakerCellAlign,
  RpgMakerEnemyView,
  RpgMakerIconSize,
  RpgMakerObjectAnimation,
  RpgMakerSheetKind,
  RpgMakerTileSize,
  SceneLightingPreset,
} from "@pxgraph/core";
import type { CodegenTarget } from "./codegen";
import type { ExportFormat } from "./export";
import type { RpgMakerCharEntryConfig, RpgMakerFaceEntryConfig, RpgMakerIconEntryConfig } from "./features/rpgmaker/sheets";
import type { RpgMakerSvActorJobConfig, RpgMakerWindowJobConfig } from "./features/rpgmaker/tier3";
import type {
  RpgMakerBattlebackJobConfig,
  RpgMakerEnemyEntryConfig,
  RpgMakerRowAnimEntryConfig,
  RpgMakerWeaponEntryConfig,
} from "./features/rpgmaker/tier4";
import type { RpgMakerTilesetConfigEntry } from "./features/rpgmaker/tiles";
import type { ImageEntryConfig } from "./image-target";

export const RPGMAKER_BUILD_KINDS = [
  "rpgmaker-tileset",
  "rpgmaker-characters",
  "rpgmaker-icons",
  "rpgmaker-faces",
  "rpgmaker-window",
  "rpgmaker-sv-actor",
  "rpgmaker-weapons",
  "rpgmaker-states",
  "rpgmaker-balloon",
  "rpgmaker-enemies",
  "rpgmaker-battleback",
] as const;

export type RpgMakerBuildTargetKind = (typeof RPGMAKER_BUILD_KINDS)[number];
export type BuildTargetKind = "export" | "pack" | "image" | RpgMakerBuildTargetKind;

export function isRpgMakerBuildKind(kind: string): kind is RpgMakerBuildTargetKind {
  return (RPGMAKER_BUILD_KINDS as readonly string[]).includes(kind);
}

export interface BuildTarget {
  name: string;
  kind: BuildTargetKind;
  inputs: string[];
  out: string;
  /** Phase 38: ターゲット個別の確認シート・メタ JSON 分離出力先ディレクトリ。 */
  reportDir?: string;
  /** Phase 38: ターゲット個別の確認シート抑制指定（undefined 時はトップレベル設定を継承）。 */
  noContact?: boolean;
  /** Phase 38: ターゲット個別の基準ゲーム画面解像度（battleback / enemies の警告・安全枠基準）。 */
  screenWidth?: number;
  screenHeight?: number;
  format: ExportFormat;
  atlas: string;
  dedupe: boolean;
  padding: number;
  powerOfTwo: boolean;
  maxSize: number;
  allClips: boolean;
  allVariants: boolean;
  splitSlots: boolean;
  exportParallax: boolean;
  manifest?: string;
  codegen: CodegenTarget | null;
  codegenOut?: string;
  /** Phase 30: RPG ツクール MZ 目標タイルサイズ（16/24/32/48、rpgmaker-tileset 時は既定 48）。 */
  tileSize?: RpgMakerTileSize;
  /** Phase 30: RPG ツクール B〜E プロップ等の既定整数拡大倍率。 */
  scale?: number;
  /** Phase 30: RPG ツクール 4 方向歩行書き出し時に優先使用するクリップ名（省略時は walk 系を自動選択）。 */
  rpgClip?: string;
  /** Phase 31: `!` / `!$` オブジェクトキャラ指定（export / rpgmaker-characters）。 */
  rpgObject?: boolean;
  /** Phase 31: オブジェクト単一方向アニメ方式（loop / step4）。 */
  rpgObjectAnimation?: RpgMakerObjectAnimation;
  /** Phase 32: export 時に draw.nineSlice 等から 192x192 Window.png を直接生成するか。 */
  rpgWindow?: boolean;
  /** Phase 30: kind="rpgmaker-tileset" 時のシート別エントリ定義（A1〜A5, B〜E）。 */
  sheets?: Partial<Record<RpgMakerSheetKind, readonly RpgMakerTilesetConfigEntry[]>>;
  /** Phase 31: kind="rpgmaker-characters" 時のエントリ定義。 */
  charEntries?: readonly RpgMakerCharEntryConfig[];
  /** Phase 31: kind="rpgmaker-icons" 時の設定・エントリ定義。 */
  iconEntries?: readonly RpgMakerIconEntryConfig[];
  iconSize?: RpgMakerIconSize;
  basePngPath?: string;
  allowOverwriteBase?: boolean;
  reserveZero?: boolean;
  startIndex?: number;
  align?: RpgMakerCellAlign;
  /** Phase 31: kind="rpgmaker-faces" 時の設定・エントリ定義。 */
  faceEntries?: readonly RpgMakerFaceEntryConfig[];
  faceSize?: number;
  bgColor?: string;
  frame?: number;
  /** Phase 32: kind="rpgmaker-window" 時の設定。 */
  windowConfig?: Omit<RpgMakerWindowJobConfig, "name" | "outDir" | "baseDir">;
  /** Phase 32: kind="rpgmaker-sv-actor" 時の設定。 */
  svConfig?: Omit<RpgMakerSvActorJobConfig, "name" | "outDir" | "baseDir">;
  /** Phase 33: kind="rpgmaker-tileset" 時の data/Tilesets.json 出力・MZ プロジェクト非破壊パッチ設定。 */
  tilesetJson?: boolean;
  tilesetId?: number;
  tilesetMode?: 0 | 1;
  tilesetNote?: string;
  patchMzProject?: string;
  initMzDb?: boolean;
  /** Phase 33: kind="rpgmaker-weapons" 時の設定。 */
  weaponEntries?: readonly RpgMakerWeaponEntryConfig[];
  weaponCellW?: number;
  weaponCellH?: number;
  flipX?: boolean;
  /** Phase 33: kind="rpgmaker-states" / "rpgmaker-balloon" 時の設定。 */
  rowAnimEntries?: readonly RpgMakerRowAnimEntryConfig[];
  rowAnimCellSize?: number;
  minRows?: number;
  /** Phase 33: kind="rpgmaker-enemies" 時の設定。 */
  enemyEntries?: readonly RpgMakerEnemyEntryConfig[];
  enemyView?: RpgMakerEnemyView;
  targetHeight?: number;
  trim?: boolean;
  padPx?: number;
  shadow?: boolean;
  /** Phase 33: kind="rpgmaker-battleback" 時の設定。 */
  battlebackConfig?: Omit<RpgMakerBattlebackJobConfig, "name" | "outDir" | "baseDir">;
  /** Phase 38: kind="image" 時の設定。 */
  imageEntries?: readonly ImageEntryConfig[];
  imageWidth?: number;
  imageHeight?: number;
  imageFit?: GenericImageFit;
  imageScenePreset?: SceneLightingPreset;
  imageLook?: LookPreset;
  imageVariants?: readonly string[];
  imageNameTemplate?: string;
  /** Phase 37: RPG ツクール MZ / image ターゲットで同期 4ch HD-2D サイドカー（.normal/.emissive/.specular.png）を出力するか。 */
  hd2dChannels?: boolean;
}

export interface Hd2dManifestConfig {
  readonly out: string;
  readonly baseDir: string;
  readonly keyFormat: "path" | "stem";
}

export interface BuildConfig {
  configPath: string;
  baseDir: string;
  reportDir?: string;
  noContact?: boolean;
  screenWidth?: number;
  screenHeight?: number;
  hd2dManifest?: Hd2dManifestConfig;
  targets: BuildTarget[];
}

export interface ExecuteBuildOptions {
  readonly strict?: boolean;
  readonly noCache?: boolean;
  readonly cleanCache?: boolean;
  readonly reportDir?: string;
  readonly noContact?: boolean;
}
