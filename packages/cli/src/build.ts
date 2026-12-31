// `pxgraph build [pxgraph.config.json]` — プロジェクト設定による一括アセットビルド（Phase 4）。
// 複数の export / pack ターゲットを一括実行し、--watch でファイル変更を検知して自動再ビルドする。

import {
  GENERIC_IMAGE_MAX_DIM,
  LOOK_PRESETS,
  RPGMAKER_ICON_SIZES,
  RPGMAKER_SHEET_KINDS,
  RPGMAKER_TILE_SIZES,
  VALID_DIRECTIONS,
  VALID_GENERIC_IMAGE_FITS,
  VALID_LIGHTING_PRESETS,
  compileGraphText,
  isLookPreset,
  isRpgMakerIconSize,
  isRpgMakerSheetKind,
  isRpgMakerTileSize,
  isSceneLightingPreset,
  packSheet,
  parseJson,
  parseRpgMakerHexColor,
  renderGraph,
  resolveRpgMakerChar8FileName,
  resolveVariantNameTemplate,
  validateRpgMakerFileStem,
  type Direction4,
  type GenericImageFit,
  type ImageLoader,
  type JsonObject,
  type JsonValue,
  type LookPreset,
  type PixelBuffer,
  type RpgMakerBattlebackFit,
  type RpgMakerBattlebackLayer,
  type RpgMakerCellAlign,
  type RpgMakerEnemyView,
  type RpgMakerIconSize,
  type RpgMakerObjectAnimation,
  type RpgMakerSheetKind,
  type RpgMakerSvMotionName,
  type RpgMakerTileSize,
  type SceneLightingPreset,
} from "@pxgraph/core";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  BUILD_CACHE_FILENAME,
  clearBuildCache,
  collectTransitiveFileDeps,
  computeTargetInputHash,
  isTargetCacheValid,
  loadBuildCache,
  nearestExistingDir,
  normalizePathKey,
  saveBuildCache,
  sha256File,
  writeFileAtomic,
  type BuildCacheHd2dAsset,
} from "./build-cache";
import {
  CODEGEN_TARGETS,
  defaultCodegenFileName,
  generateCatalogCode,
  type CodegenTarget,
} from "./codegen";
import {
  EXPORT_FORMATS,
  buildManifestJson,
  detectPixelMetadata,
  findGodotProject,
  writeEngineExport,
  type ExportAssetSheet,
  type ExportClipSpec,
  type ExportFormat,
  type ExportManifestEntry,
} from "./export";
import { formatIssues } from "./format";
import {
  collectImageInputPaths,
  parseImageEntries,
  predictImageOutputPaths,
  runImageJob,
  type ImageEntryConfig,
} from "./image-target";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { expandGraphPaths, runPack } from "./pack";
import { decodePng, encodePng } from "./png";
import {
  collectRpgMakerTilesetInputPaths,
  parseRpgMakerSheetEntries,
  renderRpgMaker4DirFrames,
  runRpgMakerTilesetJob,
  type RpgMakerTilesetConfigEntry,
} from "./rpgmaker";
import {
  collectRpgMakerCharInputPaths,
  collectRpgMakerFaceInputPaths,
  collectRpgMakerIconInputPaths,
  parseRpgMakerCharEntries,
  parseRpgMakerFaceEntries,
  parseRpgMakerIconEntries,
  runRpgMakerCharsJob,
  runRpgMakerFacesJob,
  runRpgMakerIconsJob,
  type RpgMakerCharEntryConfig,
  type RpgMakerFaceEntryConfig,
  type RpgMakerIconEntryConfig,
} from "./rpgmaker-sheets";
import {
  collectRpgMakerSvActorInputPaths,
  collectRpgMakerWindowInputPaths,
  parseRpgMakerSvActorMotionsObj,
  parseRpgMakerSvCellSizeJson,
  parseRpgMakerWindowConfigObj,
  runRpgMakerSvActorJob,
  runRpgMakerWindowJob,
  type RpgMakerSvActorJobConfig,
  type RpgMakerSvMotionOverrideConfig,
  type RpgMakerWindowJobConfig,
} from "./rpgmaker-tier3";
import {
  collectBattlebackInputPaths,
  collectRpgMakerEnemyInputPaths,
  collectRpgMakerRowAnimInputPaths,
  collectRpgMakerWeaponInputPaths,
  parseRpgMakerEnemyEntries,
  parseRpgMakerRowAnimEntries,
  parseRpgMakerWeaponEntries,
  predictRpgMakerEnemyOutputPaths,
  predictRpgMakerWeaponOutputPaths,
  runRpgMakerBattlebackJob,
  runRpgMakerEnemiesJob,
  runRpgMakerRowAnimJob,
  runRpgMakerWeaponsJob,
  type RpgMakerBattlebackJobConfig,
  type RpgMakerEnemyEntryConfig,
  type RpgMakerRowAnimEntryConfig,
  type RpgMakerWeaponEntryConfig,
} from "./rpgmaker-tier4";

interface BuildTarget {
  name: string;
  kind:
    | "export"
    | "pack"
    | "image"
    | "rpgmaker-tileset"
    | "rpgmaker-characters"
    | "rpgmaker-icons"
    | "rpgmaker-faces"
    | "rpgmaker-window"
    | "rpgmaker-sv-actor"
    | "rpgmaker-weapons"
    | "rpgmaker-states"
    | "rpgmaker-balloon"
    | "rpgmaker-enemies"
    | "rpgmaker-battleback";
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

interface Hd2dManifestConfig {
  readonly out: string;
  readonly baseDir: string;
  readonly keyFormat: "path" | "stem";
}

interface BuildConfig {
  configPath: string;
  baseDir: string;
  reportDir?: string;
  noContact?: boolean;
  screenWidth?: number;
  screenHeight?: number;
  hd2dManifest?: Hd2dManifestConfig;
  targets: BuildTarget[];
}

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function makeImageLoader(graphPath: string): ImageLoader {
  const baseDir = dirname(resolve(graphPath));
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
    try {
      return decodePng(readFileSync(full));
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
}

function normalizeBuildPathKey(p: string): string {
  return normalizePathKey(p);
}

function collectTargetInputs(t: BuildTarget): string[] {
  if (t.kind === "image" && t.imageEntries) return collectImageInputPaths(t.imageEntries);
  if (t.kind === "rpgmaker-tileset" && t.sheets) return collectRpgMakerTilesetInputPaths(t.sheets);
  if (t.kind === "rpgmaker-characters" && t.charEntries) return collectRpgMakerCharInputPaths(t.charEntries);
  if (t.kind === "rpgmaker-icons" && t.iconEntries) {
    return collectRpgMakerIconInputPaths({ entries: t.iconEntries, ...(t.basePngPath ? { basePngPath: t.basePngPath } : {}) });
  }
  if (t.kind === "rpgmaker-faces" && t.faceEntries) return collectRpgMakerFaceInputPaths(t.faceEntries);
  if (t.kind === "rpgmaker-window" && t.windowConfig) return collectRpgMakerWindowInputPaths(t.windowConfig);
  if (t.kind === "rpgmaker-sv-actor" && t.svConfig) return collectRpgMakerSvActorInputPaths(t.svConfig);
  if (t.kind === "rpgmaker-weapons" && t.weaponEntries) return collectRpgMakerWeaponInputPaths(t.weaponEntries);
  if ((t.kind === "rpgmaker-states" || t.kind === "rpgmaker-balloon") && t.rowAnimEntries) {
    return collectRpgMakerRowAnimInputPaths(t.rowAnimEntries, t.basePngPath);
  }
  if (t.kind === "rpgmaker-enemies" && t.enemyEntries) return collectRpgMakerEnemyInputPaths(t.enemyEntries);
  if (t.kind === "rpgmaker-battleback" && t.battlebackConfig) return collectBattlebackInputPaths(t.battlebackConfig.file);
  return t.inputs;
}

function stripExt(filePath: string): string {
  const base = basename(filePath);
  if (base.endsWith(".px.json")) return base.slice(0, -".px.json".length);
  if (base.endsWith(".json")) return base.slice(0, -".json".length);
  return base;
}

function parseBuildConfig(configPath: string): BuildConfig {
  const abs = resolve(configPath);
  if (!existsSync(abs)) {
    throw new Error(`設定ファイル "${configPath}" が見つかりません。pxgraph.config.json を作成してください。`);
  }
  const parsed = parseJson(readFileSync(abs, "utf8"));
  if (!parsed.value || !isObj(parsed.value)) {
    throw new Error(`${configPath}: JSON オブジェクトで書いてください。`);
  }
  const root = parsed.value;
  if (root.version !== 1) {
    throw new Error(`${configPath}: "version": 1 が必要です。`);
  }
  if (!Array.isArray(root.targets) || root.targets.length === 0) {
    throw new Error(`${configPath}: targets に 1 つ以上のビルドターゲットを書いてください。`);
  }
  const baseDir = dirname(abs);

  let topReportDir: string | undefined;
  if (root.reportDir !== undefined) {
    if (typeof root.reportDir !== "string" || !root.reportDir.trim()) {
      throw new Error(`${configPath}: reportDir は空でないディレクトリパスで指定してください。`);
    }
    topReportDir = resolve(baseDir, root.reportDir.trim());
  }
  let topNoContact: boolean | undefined;
  if (root.noContact !== undefined) {
    if (typeof root.noContact !== "boolean") throw new Error(`${configPath}: noContact は true / false で指定してください。`);
    topNoContact = root.noContact;
  } else if (root.contact !== undefined) {
    if (typeof root.contact !== "boolean") throw new Error(`${configPath}: contact は true / false で指定してください。`);
    topNoContact = !root.contact;
  }

  let topScreenWidth: number | undefined;
  let topScreenHeight: number | undefined;
  const parseScreenDim = (val: JsonValue | undefined, label: string): number | undefined => {
    if (val === undefined) return undefined;
    if (typeof val !== "number" || !Number.isInteger(val) || val < 64 || val > 4096) {
      throw new Error(`${label} は 64〜4096 の整数で指定してください。`);
    }
    return val;
  };
  if (isObj(root.rpgmaker)) {
    topScreenWidth = parseScreenDim(root.rpgmaker.screenWidth, `${configPath}.rpgmaker.screenWidth`);
    topScreenHeight = parseScreenDim(root.rpgmaker.screenHeight, `${configPath}.rpgmaker.screenHeight`);
  }
  if (root.screenWidth !== undefined) topScreenWidth = parseScreenDim(root.screenWidth, `${configPath}.screenWidth`);
  if (root.screenHeight !== undefined) topScreenHeight = parseScreenDim(root.screenHeight, `${configPath}.screenHeight`);

  let hd2dManifest: Hd2dManifestConfig | undefined;
  if (root.hd2dManifest !== undefined && root.hd2dManifest !== false) {
    if (typeof root.hd2dManifest === "string") {
      if (!root.hd2dManifest.trim()) throw new Error(`${configPath}.hd2dManifest には空でない出力パスを指定してください。`);
      hd2dManifest = {
        out: resolve(baseDir, root.hd2dManifest.trim()),
        baseDir,
        keyFormat: "path",
      };
    } else if (isObj(root.hd2dManifest)) {
      if (typeof root.hd2dManifest.out !== "string" || !root.hd2dManifest.out.trim()) {
        throw new Error(`${configPath}.hd2dManifest.out には出力ファイルパスを指定してください。`);
      }
      const mBase =
        root.hd2dManifest.baseDir !== undefined
          ? (() => {
              if (typeof root.hd2dManifest.baseDir !== "string" || !root.hd2dManifest.baseDir.trim()) {
                throw new Error(`${configPath}.hd2dManifest.baseDir は空でないディレクトリパスで指定してください。`);
              }
              return resolve(baseDir, root.hd2dManifest.baseDir.trim());
            })()
          : baseDir;
      let keyFormat: "path" | "stem" = "path";
      if (root.hd2dManifest.keyFormat !== undefined) {
        if (root.hd2dManifest.keyFormat !== "path" && root.hd2dManifest.keyFormat !== "stem") {
          throw new Error(`${configPath}.hd2dManifest.keyFormat は "path" または "stem" で指定してください。`);
        }
        keyFormat = root.hd2dManifest.keyFormat;
      }
      hd2dManifest = {
        out: resolve(baseDir, root.hd2dManifest.out.trim()),
        baseDir: mBase,
        keyFormat,
      };
    } else {
      throw new Error(`${configPath}.hd2dManifest はパス文字列または { out, baseDir?, keyFormat? } で指定してください。`);
    }
  }

  const targets: BuildTarget[] = root.targets.map((raw, idx) => {
    if (!isObj(raw)) throw new Error(`targets[${idx}] はオブジェクトで書きます。`);
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : `target-${idx + 1}`;
    let kind: BuildTarget["kind"] = "export";
    if (raw.kind !== undefined) {
      if (
        raw.kind !== "pack" &&
        raw.kind !== "export" &&
        raw.kind !== "image" &&
        raw.kind !== "rpgmaker-tileset" &&
        raw.kind !== "rpgmaker-characters" &&
        raw.kind !== "rpgmaker-icons" &&
        raw.kind !== "rpgmaker-faces" &&
        raw.kind !== "rpgmaker-window" &&
        raw.kind !== "rpgmaker-sv-actor" &&
        raw.kind !== "rpgmaker-weapons" &&
        raw.kind !== "rpgmaker-states" &&
        raw.kind !== "rpgmaker-balloon" &&
        raw.kind !== "rpgmaker-enemies" &&
        raw.kind !== "rpgmaker-battleback"
      ) {
        throw new Error(
          `targets[${idx}].kind "${String(raw.kind)}" は無効です（export / pack / image / rpgmaker-tileset / rpgmaker-characters / rpgmaker-icons / rpgmaker-faces / rpgmaker-window / rpgmaker-sv-actor / rpgmaker-weapons / rpgmaker-states / rpgmaker-balloon / rpgmaker-enemies / rpgmaker-battleback のいずれかを指定してください）。`,
        );
      }
      kind = raw.kind;
    }
    if (typeof raw.out !== "string" || !raw.out.trim()) {
      throw new Error(`targets[${idx}].out に出力フォルダを書いてください。`);
    }

    let targetReportDir: string | undefined;
    if (raw.reportDir !== undefined) {
      if (typeof raw.reportDir !== "string" || !raw.reportDir.trim()) {
        throw new Error(`targets[${idx}].reportDir は空でないディレクトリパスで指定してください。`);
      }
      targetReportDir = resolve(baseDir, raw.reportDir.trim());
    }
    let targetNoContact: boolean | undefined;
    if (raw.noContact !== undefined) {
      if (typeof raw.noContact !== "boolean") throw new Error(`targets[${idx}].noContact は true / false で指定してください。`);
      targetNoContact = raw.noContact;
    } else if (raw.contact !== undefined) {
      if (typeof raw.contact !== "boolean") throw new Error(`targets[${idx}].contact は true / false で指定してください。`);
      targetNoContact = !raw.contact;
    }
    const targetScreenWidth = parseScreenDim(raw.screenWidth, `targets[${idx}].screenWidth`);
    const targetScreenHeight = parseScreenDim(raw.screenHeight, `targets[${idx}].screenHeight`);

    let tileSize: RpgMakerTileSize | undefined;
    if (raw.tileSize !== undefined) {
      if (typeof raw.tileSize !== "number" || !isRpgMakerTileSize(raw.tileSize)) {
        throw new Error(
          `targets[${idx}].tileSize (${String(raw.tileSize)}) は ${RPGMAKER_TILE_SIZES.join(" / ")} のいずれかを指定してください。`,
        );
      }
      tileSize = raw.tileSize;
    }
    let scale: number | undefined;
    if (raw.scale !== undefined) {
      if (typeof raw.scale !== "number" || !Number.isInteger(raw.scale) || raw.scale < 1 || raw.scale > 16) {
        throw new Error(`targets[${idx}].scale (${String(raw.scale)}) は 1〜16 の整数で指定してください。`);
      }
      scale = raw.scale;
    }
    const rpgClip = typeof raw.rpgClip === "string" && raw.rpgClip.trim()
      ? raw.rpgClip.trim()
      : typeof raw.clip === "string" && raw.clip.trim()
        ? raw.clip.trim()
        : undefined;
    const rawRpgObj = raw.rpgObject !== undefined ? raw.rpgObject : raw.object;
    if (rawRpgObj !== undefined && typeof rawRpgObj !== "boolean") {
      throw new Error(`targets[${idx}].object / rpgObject は true / false で指定してください。`);
    }
    let rpgObjectAnimation: RpgMakerObjectAnimation | undefined;
    const rawObjAnim = raw.rpgObjectAnimation ?? raw.objectAnimation;
    if (rawObjAnim !== undefined) {
      if (rawObjAnim !== "loop" && rawObjAnim !== "step4") {
        throw new Error(`targets[${idx}].objectAnimation "${String(rawObjAnim)}" は無効です（loop / step4 を指定してください）。`);
      }
      rpgObjectAnimation = rawObjAnim;
    }
    if (rpgObjectAnimation !== undefined && rawRpgObj === false) {
      throw new Error(`targets[${idx}]: object/rpgObject: false と objectAnimation: "${rpgObjectAnimation}" は同時に指定できません。`);
    }
    if (raw.allVariants !== undefined && typeof raw.allVariants !== "boolean") {
      throw new Error(`targets[${idx}].allVariants は true / false で指定してください。`);
    }
    const allVariantsFlag = raw.allVariants === true;
    const rpgObject = rawRpgObj === true || rpgObjectAnimation !== undefined;
    if (raw.rpgWindow !== undefined && typeof raw.rpgWindow !== "boolean") {
      throw new Error(`targets[${idx}].rpgWindow は true / false で指定してください。`);
    }
    const rpgWindow = raw.rpgWindow === true;
    let align: RpgMakerCellAlign | undefined;
    if (raw.align !== undefined) {
      if (raw.align !== "center" && raw.align !== "bottom-center" && raw.align !== "top-left") {
        throw new Error(`targets[${idx}].align "${String(raw.align)}" は無効です（center / bottom-center / top-left）。`);
      }
      align = raw.align;
    }

    let sheets: Partial<Record<RpgMakerSheetKind, readonly RpgMakerTilesetConfigEntry[]>> | undefined;
    let charEntries: RpgMakerCharEntryConfig[] | undefined;
    let iconEntries: RpgMakerIconEntryConfig[] | undefined;
    let iconSize: RpgMakerIconSize | undefined;
    let basePngPath: string | undefined;
    let allowOverwriteBase: boolean | undefined;
    let reserveZero: boolean | undefined;
    let startIndex: number | undefined;
    let faceEntries: RpgMakerFaceEntryConfig[] | undefined;
    let faceSize: number | undefined;
    let bgColor: string | undefined;
    let frame: number | undefined;
    let windowConfig: Omit<RpgMakerWindowJobConfig, "name" | "outDir" | "baseDir"> | undefined;
    let svConfig: Omit<RpgMakerSvActorJobConfig, "name" | "outDir" | "baseDir"> | undefined;
    let tilesetJson: boolean | undefined;
    let tilesetId: number | undefined;
    let tilesetMode: 0 | 1 | undefined;
    let tilesetNote: string | undefined;
    let patchMzProject: string | undefined;
    let initMzDb: boolean | undefined;
    let weaponEntries: RpgMakerWeaponEntryConfig[] | undefined;
    let weaponCellW: number | undefined;
    let weaponCellH: number | undefined;
    let flipX: boolean | undefined;
    let rowAnimEntries: RpgMakerRowAnimEntryConfig[] | undefined;
    let rowAnimCellSize: number | undefined;
    let minRows: number | undefined;
    let enemyEntries: RpgMakerEnemyEntryConfig[] | undefined;
    let enemyView: RpgMakerEnemyView | undefined;
    let targetHeight: number | undefined;
    let trim: boolean | undefined;
    let padPx: number | undefined;
    let shadow: boolean | undefined;
    let battlebackConfig: Omit<RpgMakerBattlebackJobConfig, "name" | "outDir" | "baseDir"> | undefined;
    let imageEntries: ImageEntryConfig[] | undefined;
    let imageWidth: number | undefined;
    let imageHeight: number | undefined;
    let imageFit: GenericImageFit | undefined;
    let imageScenePreset: SceneLightingPreset | undefined;
    let imageLook: LookPreset | undefined;
    let imageVariants: string[] | undefined;
    let imageNameTemplate: string | undefined;
    let inputs: string[] = [];

    if (kind === "rpgmaker-tileset") {
      if (!isObj(raw.sheets)) {
        throw new Error(`targets[${idx}] (kind="rpgmaker-tileset") には "sheets": { "A2": [...], ... } を指定してください。`);
      }
      sheets = {};
      for (const [sk, sv] of Object.entries(raw.sheets)) {
        const up = sk.toUpperCase();
        if (!isRpgMakerSheetKind(up)) {
          throw new Error(
            `targets[${idx}].sheets: 未知のシート種別 "${sk}" です（使用可能: ${RPGMAKER_SHEET_KINDS.join(", ")}）。`,
          );
        }
        if (sheets[up] !== undefined) {
          throw new Error(`targets[${idx}].sheets: シート種別 "${up}" が大文字・小文字違いで重複定義されています。`);
        }
        sheets[up] = parseRpgMakerSheetEntries(sv, baseDir, `targets[${idx}].sheets.${sk}`, up);
      }
      if (Object.keys(sheets).length === 0) {
        throw new Error(`targets[${idx}].sheets に 1 つ以上のシート定義を書いてください。`);
      }
      tileSize = tileSize ?? 48;
      if (raw.tilesetJson !== undefined) {
        if (typeof raw.tilesetJson !== "boolean") throw new Error(`targets[${idx}].tilesetJson は true / false で指定してください。`);
        tilesetJson = raw.tilesetJson;
      }
      if (raw.tilesetId !== undefined) {
        if (typeof raw.tilesetId !== "number" || !Number.isInteger(raw.tilesetId) || raw.tilesetId < 1 || raw.tilesetId > 9999) {
          throw new Error(`targets[${idx}].tilesetId は 1〜9999 の整数で指定してください。`);
        }
        tilesetId = raw.tilesetId;
      }
      if (raw.tilesetMode !== undefined) {
        if (raw.tilesetMode !== 0 && raw.tilesetMode !== 1) {
          throw new Error(`targets[${idx}].tilesetMode は 0（フィールド）または 1（エリア）で指定してください。`);
        }
        tilesetMode = raw.tilesetMode;
      }
      if (raw.tilesetNote !== undefined) {
        if (typeof raw.tilesetNote !== "string") throw new Error(`targets[${idx}].tilesetNote は文字列で指定してください。`);
        tilesetNote = raw.tilesetNote;
      }
      if (raw.patchMzProject !== undefined) {
        if (typeof raw.patchMzProject !== "string" || !raw.patchMzProject.trim()) {
          throw new Error(`targets[${idx}].patchMzProject は空でないプロジェクトパスを指定してください。`);
        }
        patchMzProject = resolve(baseDir, raw.patchMzProject.trim());
      }
      if (raw.initMzDb !== undefined) {
        if (typeof raw.initMzDb !== "boolean") throw new Error(`targets[${idx}].initMzDb は true / false で指定してください。`);
        initMzDb = raw.initMzDb;
      }
    } else if (kind === "rpgmaker-characters") {
      charEntries = parseRpgMakerCharEntries(raw.entries ?? raw.inputs, baseDir, `targets[${idx}].entries`);
      if (charEntries.length === 0) {
        throw new Error(`targets[${idx}] (kind="rpgmaker-characters") に 1 つ以上のエントリを指定してください。`);
      }
    } else if (kind === "rpgmaker-icons") {
      iconEntries = parseRpgMakerIconEntries(raw.entries ?? raw.inputs ?? [], baseDir, `targets[${idx}].entries`);
      if (raw.iconSize !== undefined) {
        if (typeof raw.iconSize !== "number" || !isRpgMakerIconSize(raw.iconSize)) {
          throw new Error(`targets[${idx}].iconSize (${String(raw.iconSize)}) は ${RPGMAKER_ICON_SIZES.join(" / ")} のいずれかを指定してください。`);
        }
        iconSize = raw.iconSize;
      }
      if (raw.base !== undefined) {
        if (typeof raw.base !== "string" || !raw.base.trim()) {
          throw new Error(`targets[${idx}].base は空でない PNG ファイルパスを指定してください。`);
        }
        basePngPath = resolve(baseDir, raw.base.trim());
      }
      if (iconEntries.length === 0 && !basePngPath) {
        throw new Error(`targets[${idx}] (kind="rpgmaker-icons") に entries または base を指定してください。`);
      }
      if (raw.allowOverwriteBase !== undefined) {
        if (typeof raw.allowOverwriteBase !== "boolean") {
          throw new Error(`targets[${idx}].allowOverwriteBase は true / false で指定してください。`);
        }
        allowOverwriteBase = raw.allowOverwriteBase;
      }
      if (raw.reserveZero !== undefined) {
        if (typeof raw.reserveZero !== "boolean") {
          throw new Error(`targets[${idx}].reserveZero は true / false で指定してください。`);
        }
        reserveZero = raw.reserveZero;
      }
      if (raw.startIndex !== undefined) {
        if (typeof raw.startIndex !== "number" || !Number.isInteger(raw.startIndex) || raw.startIndex < 0 || raw.startIndex > 4095) {
          throw new Error(`targets[${idx}].startIndex は 0〜4095 の整数で指定してください。`);
        }
        startIndex = raw.startIndex;
      }
    } else if (kind === "rpgmaker-faces") {
      faceEntries = parseRpgMakerFaceEntries(raw.entries ?? raw.inputs, baseDir, `targets[${idx}].entries`);
      if (faceEntries.length === 0) {
        throw new Error(`targets[${idx}] (kind="rpgmaker-faces") に 1 つ以上のエントリを指定してください。`);
      }
      if (raw.faceSize !== undefined) {
        if (typeof raw.faceSize !== "number" || !Number.isInteger(raw.faceSize) || raw.faceSize < 16 || raw.faceSize > 512) {
          throw new Error(`targets[${idx}].faceSize は 16〜512 の整数で指定してください（MZ 標準 144）。`);
        }
        faceSize = raw.faceSize;
      }
      if (raw.bgColor !== undefined) {
        if (typeof raw.bgColor !== "string" || !parseRpgMakerHexColor(raw.bgColor)) {
          throw new Error(`targets[${idx}].bgColor "${String(raw.bgColor)}" は #RRGGBB 形式で指定してください。`);
        }
        bgColor = raw.bgColor;
      }
      if (raw.frame !== undefined) {
        if (typeof raw.frame !== "number" || !Number.isInteger(raw.frame) || raw.frame < 0) {
          throw new Error(`targets[${idx}].frame は 0 以上の整数で指定してください。`);
        }
        frame = raw.frame;
      }
    } else if (kind === "rpgmaker-window") {
      const parsedWin = parseRpgMakerWindowConfigObj(raw, baseDir, `targets[${idx}]`, true);
      const { name: _n, outDir: _o, ...restWin } = parsedWin;
      windowConfig = restWin;
    } else if (kind === "rpgmaker-sv-actor") {
      const fileRaw = typeof raw.file === "string" && raw.file.trim() ? raw.file.trim() : undefined;
      if (raw.file !== undefined && !fileRaw) {
        throw new Error(`targets[${idx}].file は空でないパスを指定してください。`);
      }
      const cellSizeVal = parseRpgMakerSvCellSizeJson(raw.cellSize, `targets[${idx}].cellSize`);
      let dirVal: Direction4 | undefined;
      if (raw.direction !== undefined) {
        if (typeof raw.direction !== "string" || !(VALID_DIRECTIONS as readonly string[]).includes(raw.direction)) {
          throw new Error(`targets[${idx}].direction "${String(raw.direction)}" は無効です（down / left / right / up）。`);
        }
        dirVal = raw.direction as Direction4;
      }
      if (raw.flipX !== undefined && typeof raw.flipX !== "boolean") {
        throw new Error(`targets[${idx}].flipX は true / false で指定してください。`);
      }
      if (raw.flipEscapeFallback !== undefined && typeof raw.flipEscapeFallback !== "boolean") {
        throw new Error(`targets[${idx}].flipEscapeFallback は true / false で指定してください。`);
      }
      let lookVal: LookPreset | undefined;
      if (raw.look !== undefined) {
        if (typeof raw.look !== "string" || !isLookPreset(raw.look)) {
          throw new Error(`targets[${idx}].look "${String(raw.look)}" は無効です。`);
        }
        lookVal = raw.look;
      }
      let motionsObj: Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionOverrideConfig>> | undefined;
      if (raw.motions !== undefined) {
        if (!isObj(raw.motions)) throw new Error(`targets[${idx}].motions はオブジェクトで指定してください。`);
        motionsObj = parseRpgMakerSvActorMotionsObj(raw.motions, baseDir, `targets[${idx}].motions`);
      }
      if (!fileRaw && (!motionsObj || Object.keys(motionsObj).length === 0)) {
        throw new Error(`targets[${idx}] (kind="rpgmaker-sv-actor") には file または motions を指定してください。`);
      }
      const variantStr = typeof raw.variant === "string" && raw.variant.trim() ? raw.variant.trim() : undefined;
      if (raw.variant !== undefined && !variantStr) {
        throw new Error(`targets[${idx}].variant は空でない文字列で指定してください。`);
      }
      let variantsList: string[] | undefined;
      if (raw.variants !== undefined) {
        if (!Array.isArray(raw.variants) || raw.variants.length === 0 || !raw.variants.every((x) => typeof x === "string" && x.trim().length > 0)) {
          throw new Error(`targets[${idx}].variants は 1 件以上の非空文字列配列で指定してください。`);
        }
        variantsList = (raw.variants as string[]).map((s) => s.trim());
        const seenSvV = new Set<string>();
        for (const v of variantsList) {
          if (seenSvV.has(v)) {
            throw new Error(`targets[${idx}].variants: バリアント "${v}" が重複指定されています。`);
          }
          seenSvV.add(v);
        }
      }
      if (variantStr && variantsList) {
        throw new Error(`targets[${idx}]: variant と variants は同時に指定できません。`);
      }
      const nameTemplateStr = typeof raw.nameTemplate === "string" && raw.nameTemplate.trim() ? raw.nameTemplate.trim() : undefined;
      if (raw.nameTemplate !== undefined && !nameTemplateStr) {
        throw new Error(`targets[${idx}].nameTemplate は空でない文字列で指定してください。`);
      }
      svConfig = {
        ...(fileRaw ? { file: resolve(baseDir, fileRaw) } : {}),
        ...(motionsObj ? { motions: motionsObj } : {}),
        ...(cellSizeVal !== undefined ? { cellSize: cellSizeVal } : {}),
        ...(scale !== undefined ? { scale } : {}),
        ...(dirVal ? { direction: dirVal } : {}),
        ...(raw.flipX !== undefined ? { flipX: raw.flipX as boolean } : {}),
        ...(raw.flipEscapeFallback !== undefined ? { flipEscapeFallback: raw.flipEscapeFallback as boolean } : {}),
        ...(align ? { align } : {}),
        ...(variantStr ? { variant: variantStr } : {}),
        ...(variantsList ? { variants: variantsList } : {}),
        allVariants: allVariantsFlag,
        ...(nameTemplateStr ? { nameTemplate: nameTemplateStr } : {}),
        ...(lookVal ? { lookOverride: lookVal } : {}),
      };
    } else if (kind === "rpgmaker-weapons") {
      weaponEntries = parseRpgMakerWeaponEntries(raw.entries ?? raw.inputs, baseDir, `targets[${idx}].entries`);
      if (raw.cellW !== undefined) {
        if (typeof raw.cellW !== "number" || !Number.isInteger(raw.cellW) || raw.cellW < 16 || raw.cellW > 512) {
          throw new Error(`targets[${idx}].cellW は 16〜512 の整数で指定してください。`);
        }
        weaponCellW = raw.cellW;
      }
      if (raw.cellH !== undefined) {
        if (typeof raw.cellH !== "number" || !Number.isInteger(raw.cellH) || raw.cellH < 16 || raw.cellH > 512) {
          throw new Error(`targets[${idx}].cellH は 16〜512 の整数で指定してください。`);
        }
        weaponCellH = raw.cellH;
      }
      if (raw.flipX !== undefined) {
        if (typeof raw.flipX !== "boolean") throw new Error(`targets[${idx}].flipX は true / false で指定してください。`);
        flipX = raw.flipX;
      }
    } else if (kind === "rpgmaker-states" || kind === "rpgmaker-balloon") {
      rowAnimEntries = parseRpgMakerRowAnimEntries(raw.entries ?? raw.inputs, baseDir, `targets[${idx}].entries`);
      if (raw.cellSize !== undefined) {
        if (typeof raw.cellSize !== "number" || !Number.isInteger(raw.cellSize) || raw.cellSize < 16 || raw.cellSize > 256) {
          throw new Error(`targets[${idx}].cellSize は 16〜256 の整数で指定してください。`);
        }
        rowAnimCellSize = raw.cellSize;
      }
      if (raw.minRows !== undefined) {
        if (typeof raw.minRows !== "number" || !Number.isInteger(raw.minRows) || raw.minRows < 1 || raw.minRows > 256) {
          throw new Error(`targets[${idx}].minRows は 1〜256 の整数で指定してください。`);
        }
        minRows = raw.minRows;
      }
      if (raw.base !== undefined) {
        if (typeof raw.base !== "string" || !raw.base.trim()) {
          throw new Error(`targets[${idx}].base は空でない PNG パスを指定してください。`);
        }
        basePngPath = resolve(baseDir, raw.base.trim());
      }
      if (raw.allowOverwriteBase !== undefined) {
        if (typeof raw.allowOverwriteBase !== "boolean") {
          throw new Error(`targets[${idx}].allowOverwriteBase は true / false で指定してください。`);
        }
        allowOverwriteBase = raw.allowOverwriteBase;
      }
    } else if (kind === "rpgmaker-enemies") {
      enemyEntries = parseRpgMakerEnemyEntries(raw.entries ?? raw.inputs, baseDir, `targets[${idx}].entries`);
      if (raw.view !== undefined) {
        if (raw.view !== "front" && raw.view !== "sv") {
          throw new Error(`targets[${idx}].view "${String(raw.view)}" は front / sv のいずれかを指定してください。`);
        }
        enemyView = raw.view;
      } else {
        enemyView = "front";
      }
      if (raw.targetHeight !== undefined) {
        if (typeof raw.targetHeight !== "number" || !Number.isInteger(raw.targetHeight) || raw.targetHeight < 16 || raw.targetHeight > 1024) {
          throw new Error(`targets[${idx}].targetHeight は 16〜1024 の整数で指定してください。`);
        }
        targetHeight = raw.targetHeight;
      }
      if (raw.trim !== undefined) {
        if (typeof raw.trim !== "boolean") throw new Error(`targets[${idx}].trim は true / false で指定してください。`);
        trim = raw.trim;
      }
      if (raw.padPx !== undefined) {
        if (typeof raw.padPx !== "number" || !Number.isInteger(raw.padPx) || raw.padPx < 0 || raw.padPx > 64) {
          throw new Error(`targets[${idx}].padPx は 0〜64 の整数で指定してください。`);
        }
        padPx = raw.padPx;
      }
      if (raw.flipX !== undefined) {
        if (typeof raw.flipX !== "boolean") throw new Error(`targets[${idx}].flipX は true / false で指定してください。`);
        flipX = raw.flipX;
      }
      if (raw.shadow !== undefined) {
        if (typeof raw.shadow !== "boolean") throw new Error(`targets[${idx}].shadow は true / false で指定してください。`);
        shadow = raw.shadow;
      }
    } else if (kind === "rpgmaker-battleback") {
      if (typeof raw.file !== "string" || !raw.file.trim()) {
        throw new Error(`targets[${idx}] (kind="rpgmaker-battleback") には "file" を指定してください。`);
      }
      let layer: RpgMakerBattlebackLayer = 1;
      if (raw.layer !== undefined) {
        if (raw.layer !== 1 && raw.layer !== 2) throw new Error(`targets[${idx}].layer は 1 または 2 で指定してください。`);
        layer = raw.layer;
      }
      let bbW: number | undefined;
      let bbH: number | undefined;
      if (raw.width !== undefined) {
        if (typeof raw.width !== "number" || !Number.isInteger(raw.width) || raw.width < 64 || raw.width > 2048) {
          throw new Error(`targets[${idx}].width は 64〜2048 の整数で指定してください。`);
        }
        bbW = raw.width;
      }
      if (raw.height !== undefined) {
        if (typeof raw.height !== "number" || !Number.isInteger(raw.height) || raw.height < 64 || raw.height > 2048) {
          throw new Error(`targets[${idx}].height は 64〜2048 の整数で指定してください。`);
        }
        bbH = raw.height;
      }
      let fitVal: RpgMakerBattlebackFit | undefined;
      if (raw.fit !== undefined) {
        if (raw.fit !== "cover" && raw.fit !== "contain" && raw.fit !== "tile") {
          throw new Error(`targets[${idx}].fit は cover / contain / tile のいずれかを指定してください。`);
        }
        fitVal = raw.fit;
      }
      let presetVal: SceneLightingPreset | undefined;
      if (raw.scenePreset !== undefined) {
        if (typeof raw.scenePreset !== "string" || !isSceneLightingPreset(raw.scenePreset)) {
          throw new Error(`targets[${idx}].scenePreset "${String(raw.scenePreset)}" は無効です。`);
        }
        presetVal = raw.scenePreset;
      }
      if (raw.bgColor !== undefined) {
        if (typeof raw.bgColor !== "string" || !parseRpgMakerHexColor(raw.bgColor)) {
          throw new Error(`targets[${idx}].bgColor "${String(raw.bgColor)}" は #RRGGBB 形式で指定してください。`);
        }
        bgColor = raw.bgColor;
      }
      if (raw.frame !== undefined) {
        if (typeof raw.frame !== "number" || !Number.isInteger(raw.frame) || raw.frame < 0) {
          throw new Error(`targets[${idx}].frame は 0 以上の整数で指定してください。`);
        }
        frame = raw.frame;
      }
      battlebackConfig = {
        file: resolve(baseDir, raw.file.trim()),
        layer,
        ...(bbW !== undefined ? { width: bbW } : {}),
        ...(bbH !== undefined ? { height: bbH } : {}),
        ...(scale !== undefined ? { scale } : {}),
        ...(fitVal ? { fit: fitVal } : {}),
        ...(bgColor ? { bgColor } : {}),
        ...(typeof raw.clip === "string" ? { clip: raw.clip } : {}),
        ...(typeof raw.variant === "string" ? { variant: raw.variant } : {}),
        ...(frame !== undefined ? { frame } : {}),
        ...(presetVal ? { scenePreset: presetVal } : {}),
      };
    } else if (kind === "image") {
      if (raw.width !== undefined) {
        if (typeof raw.width !== "number" || !Number.isInteger(raw.width) || raw.width < 1 || raw.width > GENERIC_IMAGE_MAX_DIM) {
          throw new Error(`targets[${idx}].width は 1〜${GENERIC_IMAGE_MAX_DIM} の整数で指定してください。`);
        }
        imageWidth = raw.width;
      }
      if (raw.height !== undefined) {
        if (typeof raw.height !== "number" || !Number.isInteger(raw.height) || raw.height < 1 || raw.height > GENERIC_IMAGE_MAX_DIM) {
          throw new Error(`targets[${idx}].height は 1〜${GENERIC_IMAGE_MAX_DIM} の整数で指定してください。`);
        }
        imageHeight = raw.height;
      }
      if (raw.fit !== undefined) {
        if (typeof raw.fit !== "string" || !(VALID_GENERIC_IMAGE_FITS as readonly string[]).includes(raw.fit)) {
          throw new Error(`targets[${idx}].fit は ${VALID_GENERIC_IMAGE_FITS.join(" / ")} のいずれかを指定してください。`);
        }
        imageFit = raw.fit as GenericImageFit;
      }
      if (raw.bgColor !== undefined) {
        if (typeof raw.bgColor !== "string" || !parseRpgMakerHexColor(raw.bgColor)) {
          throw new Error(`targets[${idx}].bgColor "${String(raw.bgColor)}" は #RRGGBB または #RRGGBBAA 形式で指定してください。`);
        }
        bgColor = raw.bgColor;
      }
      if (raw.trim !== undefined) {
        if (typeof raw.trim !== "boolean") throw new Error(`targets[${idx}].trim は true / false で指定してください。`);
        trim = raw.trim;
      }
      if (raw.padPx !== undefined) {
        if (typeof raw.padPx !== "number" || !Number.isInteger(raw.padPx) || raw.padPx < 0 || raw.padPx > 256) {
          throw new Error(`targets[${idx}].padPx は 0〜256 の整数で指定してください。`);
        }
        padPx = raw.padPx;
      }
      if (raw.flipX !== undefined) {
        if (typeof raw.flipX !== "boolean") throw new Error(`targets[${idx}].flipX は true / false で指定してください。`);
        flipX = raw.flipX;
      }
      if (raw.scenePreset !== undefined) {
        if (typeof raw.scenePreset !== "string" || !isSceneLightingPreset(raw.scenePreset)) {
          throw new Error(`targets[${idx}].scenePreset "${String(raw.scenePreset)}" は無効です（${VALID_LIGHTING_PRESETS.join(" / ")}）。`);
        }
        imageScenePreset = raw.scenePreset;
      }
      if (raw.look !== undefined) {
        if (typeof raw.look !== "string" || !isLookPreset(raw.look)) {
          throw new Error(`targets[${idx}].look "${String(raw.look)}" は無効です（${LOOK_PRESETS.join(" / ")}）。`);
        }
        imageLook = raw.look;
      }
      if (raw.variants !== undefined) {
        if (!Array.isArray(raw.variants) || raw.variants.length === 0 || !raw.variants.every((x) => typeof x === "string" && x.trim().length > 0)) {
          throw new Error(`targets[${idx}].variants は 1 件以上の非空文字列配列で指定してください。`);
        }
        imageVariants = (raw.variants as string[]).map((s) => s.trim());
        const seenImgV = new Set<string>();
        for (const v of imageVariants) {
          if (seenImgV.has(v)) {
            throw new Error(`targets[${idx}].variants: バリアント "${v}" が重複指定されています。`);
          }
          seenImgV.add(v);
        }
      }
      if (typeof raw.variant === "string" && raw.variant.trim() && imageVariants) {
        throw new Error(`targets[${idx}]: variant と variants は同時に指定できません。`);
      }
      if (raw.nameTemplate !== undefined) {
        if (typeof raw.nameTemplate !== "string" || !raw.nameTemplate.trim()) {
          throw new Error(`targets[${idx}].nameTemplate は空でない文字列で指定してください。`);
        }
        imageNameTemplate = raw.nameTemplate.trim();
      }
      if (raw.entries !== undefined || raw.inputs !== undefined) {
        imageEntries = parseImageEntries((raw.entries ?? raw.inputs)!, baseDir, `targets[${idx}].entries`);
      } else if (typeof raw.file === "string" && raw.file.trim()) {
        const entryName =
          typeof raw.atlas === "string" && raw.atlas.trim()
            ? raw.atlas.trim()
            : typeof raw.outputName === "string" && raw.outputName.trim()
              ? raw.outputName.trim()
              : undefined;
        let singleFrame: number | undefined;
        if (raw.frame !== undefined) {
          if (typeof raw.frame !== "number" || !Number.isInteger(raw.frame) || raw.frame < 0) {
            throw new Error(`targets[${idx}].frame は 0 以上の整数で指定してください。`);
          }
          singleFrame = raw.frame;
        }
        imageEntries = [
          {
            file: resolve(baseDir, raw.file.trim()),
            ...(entryName ? { name: entryName } : {}),
            ...(typeof raw.clip === "string" && raw.clip.trim() ? { clip: raw.clip.trim() } : {}),
            ...(typeof raw.variant === "string" && raw.variant.trim() ? { variant: raw.variant.trim() } : {}),
            ...(singleFrame !== undefined ? { frame: singleFrame } : {}),
          },
        ];
      } else {
        throw new Error(`targets[${idx}] (kind="image") には "entries" / "inputs" または "file" を指定してください。`);
      }
    } else {
      if (!Array.isArray(raw.inputs) || raw.inputs.length === 0 || !raw.inputs.every((x): x is string => typeof x === "string")) {
        throw new Error(`targets[${idx}].inputs にはパスの配列を書いてください。`);
      }
      inputs = raw.inputs.map((p) => resolve(baseDir, p));
    }

    if (raw.hd2dChannels !== undefined && typeof raw.hd2dChannels !== "boolean") {
      throw new Error(`targets[${idx}].hd2dChannels は true / false で指定してください。`);
    }
    const hd2dChannels = raw.hd2dChannels === true;
    const HD2D_CHANNEL_KINDS = new Set([
      "image",
      "rpgmaker-tileset",
      "rpgmaker-characters",
      "rpgmaker-sv-actor",
      "rpgmaker-weapons",
      "rpgmaker-enemies",
      "rpgmaker-battleback",
    ]);
    const isRpgKind =
      kind === "rpgmaker-tileset" ||
      kind === "rpgmaker-characters" ||
      kind === "rpgmaker-icons" ||
      kind === "rpgmaker-faces" ||
      kind === "rpgmaker-window" ||
      kind === "rpgmaker-sv-actor" ||
      kind === "rpgmaker-weapons" ||
      kind === "rpgmaker-states" ||
      kind === "rpgmaker-balloon" ||
      kind === "rpgmaker-enemies" ||
      kind === "rpgmaker-battleback";
    const fmt = typeof raw.format === "string" && (EXPORT_FORMATS as readonly string[]).includes(raw.format)
      ? (raw.format as ExportFormat)
      : kind === "pack"
        ? "texturepacker"
        : isRpgKind
          ? "rpgmaker"
          : "sheet";
    if (hd2dChannels && !HD2D_CHANNEL_KINDS.has(kind) && !(kind === "export" && fmt === "rpgmaker")) {
      throw new Error(
        `targets[${idx}]: hd2dChannels: true は kind="${kind}" (format="${fmt}") では使用できません（対応: ${[...HD2D_CHANNEL_KINDS].join(", ")}, export+rpgmaker）。`,
      );
    }
    if (hd2dChannels && kind === "export" && raw.rpgWindow === true) {
      throw new Error(`targets[${idx}]: hd2dChannels: true は rpgWindow: true と併用できません。`);
    }
    if (rpgWindow && fmt !== "rpgmaker") {
      throw new Error(`targets[${idx}]: rpgWindow: true は format: "rpgmaker" と併用してください。`);
    }
    if (rpgWindow && scale !== undefined && scale > 8) {
      throw new Error(`targets[${idx}]: rpgWindow: true 時の scale (${scale}) は 1〜8 の整数を指定してください。`);
    }
    const cg =
      typeof raw.codegen === "string" && (CODEGEN_TARGETS as readonly string[]).includes(raw.codegen)
        ? (raw.codegen as CodegenTarget)
        : null;
    const defaultAtlas =
      kind === "rpgmaker-icons"
        ? "IconSet"
        : kind === "rpgmaker-window"
          ? "Window"
          : kind === "rpgmaker-weapons"
            ? "Weapons"
            : kind === "rpgmaker-states"
              ? "States"
              : kind === "rpgmaker-balloon"
                ? "Balloon"
                : name;
    return {
      name,
      kind,
      inputs,
      out: resolve(baseDir, raw.out),
      ...(targetReportDir ? { reportDir: targetReportDir } : {}),
      ...(targetNoContact !== undefined ? { noContact: targetNoContact } : {}),
      ...(targetScreenWidth !== undefined ? { screenWidth: targetScreenWidth } : {}),
      ...(targetScreenHeight !== undefined ? { screenHeight: targetScreenHeight } : {}),
      format: fmt,
      atlas: typeof raw.atlas === "string" && raw.atlas.trim() ? raw.atlas.trim() : defaultAtlas,
      dedupe: raw.dedupe === true,
      padding: typeof raw.padding === "number" ? Math.max(0, Math.round(raw.padding)) : 1,
      powerOfTwo: raw.powerOfTwo === true,
      maxSize: typeof raw.maxSize === "number" ? Math.max(64, Math.min(4096, Math.round(raw.maxSize))) : 2048,
      allClips: raw.allClips === true,
      allVariants: allVariantsFlag,
      splitSlots: raw.splitSlots === true,
      exportParallax: raw.exportParallax === true,
      manifest: typeof raw.manifest === "string" ? raw.manifest : undefined,
      codegen: cg,
      codegenOut: typeof raw.codegenOut === "string" ? raw.codegenOut : undefined,
      ...(tileSize !== undefined ? { tileSize } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(rpgClip ? { rpgClip } : {}),
      ...(rpgObject ? { rpgObject: true } : {}),
      ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
      ...(rpgWindow ? { rpgWindow: true } : {}),
      ...(hd2dChannels ? { hd2dChannels: true } : {}),
      ...(sheets ? { sheets } : {}),
      ...(charEntries ? { charEntries } : {}),
      ...(iconEntries ? { iconEntries } : {}),
      ...(iconSize !== undefined ? { iconSize } : {}),
      ...(basePngPath ? { basePngPath } : {}),
      ...(allowOverwriteBase ? { allowOverwriteBase: true } : {}),
      ...(reserveZero !== undefined ? { reserveZero } : {}),
      ...(startIndex !== undefined ? { startIndex } : {}),
      ...(align ? { align } : {}),
      ...(faceEntries ? { faceEntries } : {}),
      ...(faceSize !== undefined ? { faceSize } : {}),
      ...(bgColor ? { bgColor } : {}),
      ...(frame !== undefined ? { frame } : {}),
      ...(windowConfig ? { windowConfig } : {}),
      ...(svConfig ? { svConfig } : {}),
      ...(tilesetJson ? { tilesetJson: true } : {}),
      ...(tilesetId !== undefined ? { tilesetId } : {}),
      ...(tilesetMode !== undefined ? { tilesetMode } : {}),
      ...(tilesetNote !== undefined ? { tilesetNote } : {}),
      ...(patchMzProject ? { patchMzProject } : {}),
      ...(initMzDb ? { initMzDb: true } : {}),
      ...(weaponEntries ? { weaponEntries } : {}),
      ...(weaponCellW !== undefined ? { weaponCellW } : {}),
      ...(weaponCellH !== undefined ? { weaponCellH } : {}),
      ...(flipX !== undefined ? { flipX } : {}),
      ...(rowAnimEntries ? { rowAnimEntries } : {}),
      ...(rowAnimCellSize !== undefined ? { rowAnimCellSize } : {}),
      ...(minRows !== undefined ? { minRows } : {}),
      ...(enemyEntries ? { enemyEntries } : {}),
      ...(enemyView ? { enemyView } : {}),
      ...(targetHeight !== undefined ? { targetHeight } : {}),
      ...(trim !== undefined ? { trim } : {}),
      ...(padPx !== undefined ? { padPx } : {}),
      ...(shadow !== undefined ? { shadow } : {}),
      ...(battlebackConfig ? { battlebackConfig } : {}),
      ...(imageEntries ? { imageEntries } : {}),
      ...(imageWidth !== undefined ? { imageWidth } : {}),
      ...(imageHeight !== undefined ? { imageHeight } : {}),
      ...(imageFit ? { imageFit } : {}),
      ...(imageScenePreset ? { imageScenePreset } : {}),
      ...(imageLook ? { imageLook } : {}),
      ...(imageVariants ? { imageVariants } : {}),
      ...(imageNameTemplate ? { imageNameTemplate } : {}),
    };
  });

  const seenTargetNames = new Set<string>();
  for (const t of targets) {
    if (seenTargetNames.has(t.name)) {
      throw new Error(`${configPath}: ターゲット名 "${t.name}" が重複しています。各ターゲットに一意な name を付けてください。`);
    }
    seenTargetNames.add(t.name);
  }
  return {
    configPath: abs,
    baseDir,
    ...(topReportDir ? { reportDir: topReportDir } : {}),
    ...(topNoContact !== undefined ? { noContact: topNoContact } : {}),
    ...(topScreenWidth !== undefined ? { screenWidth: topScreenWidth } : {}),
    ...(topScreenHeight !== undefined ? { screenHeight: topScreenHeight } : {}),
    ...(hd2dManifest ? { hd2dManifest } : {}),
    targets,
  };
}

function runExportTarget(
  target: BuildTarget,
  baseDir: string,
  strict: boolean,
  onPlannedFiles?: (absPaths: readonly string[]) => void,
  reportOpts?: { readonly reportDir?: string; readonly noContact?: boolean },
): { count: number; warnings: number; writtenFiles: string[]; hd2dAssets: BuildCacheHd2dAsset[] } {
  const files = expandGraphPaths(target.inputs);
  const entries: ExportManifestEntry[] = [];
  const emittedFiles = new Set<string>();
  const writtenFiles: string[] = [];
  const hd2dAssets: BuildCacheHd2dAsset[] = [];
  let warnings = 0;

  for (const filePath of files) {
    const text = readFileSync(filePath, "utf8");
    const rawJson = parseJson(text).value;
    const loader = makeImageLoader(filePath);
    const styleLoader = makeStyleLoader(filePath);
    const graphLoader = makeGraphLoader(filePath);
    const absPath = resolve(filePath);
    const baseName = stripExt(filePath);
    const relSource = relative(baseDir, filePath).replace(/\\/g, "/");

    const probe = compileGraphText(text, { loadImage: loader, loadStyle: styleLoader, loadGraph: graphLoader, basePath: absPath });
    if (!probe.graph) throw new Error(`${filePath} の検証失敗:\n${formatIssues(probe.issues)}`);

    const variantList: Array<string | undefined> =
      target.allVariants && probe.graph.variants.size > 0 ? [...probe.graph.variants.keys()] : [undefined];

    for (const vName of variantList) {
      const assetName = vName ? `${baseName}_${vName}` : baseName;
      // バリアント別に再コンパイルしたグラフからメタデータ（tileSize / layout 等）を解決する
      const vCompile = vName
        ? compileGraphText(text, { loadImage: loader, loadStyle: styleLoader, loadGraph: graphLoader, basePath: absPath, variant: vName })
        : probe;
      if (!vCompile.graph) throw new Error(`${filePath} (${vName ?? "default"}) の検証失敗:\n${formatIssues(vCompile.issues)}`);
      const vGraph = vCompile.graph;
      const meta = detectPixelMetadata(vGraph, rawJson);

      // Phase 30: format="rpgmaker" かつ directions 定義ありのキャラは build でも実 4 方向歩行シートを生成する（rpgWindow 時はスキップ）
      const dir4Result =
        target.format === "rpgmaker" && !target.rpgWindow && !meta.autotile && !meta.nineSlice && !vGraph.canvas.tile
          ? renderRpgMaker4DirFrames(text, absPath, vGraph, {
              ...(vName ? { variant: vName } : {}),
              ...(target.rpgClip ? { clip: target.rpgClip } : {}),
            })
          : null;
      if (dir4Result) {
        warnings += dir4Result.warnings.length;
      }

      if (target.allClips && vGraph.clips.size > 0) {
        const allFrames: PixelBuffer[] = [];
        const allNormals: PixelBuffer[] = [];
        const allEmissives: PixelBuffer[] = [];
        const allSpeculars: PixelBuffer[] = [];
        const clips: ExportClipSpec[] = [];
        let hasNormal = false;
        let hasEmissive = false;
        let hasSpecular = false;
        let scale = 1;
        let padPx = 0;

        for (const [cName, cDef] of vGraph.clips) {
          const c = compileGraphText(text, {
            loadImage: loader,
            loadStyle: styleLoader,
            loadGraph: graphLoader,
            basePath: absPath,
            clip: cName,
            ...(vName ? { variant: vName } : {}),
          });
          if (!c.graph) throw new Error(`${filePath} (${cName}) の検証失敗`);
          const r = renderGraph(c.graph);
          warnings += c.issues.filter((i) => i.severity === "warning").length + r.diagnostics.warnings.length;
          scale = r.sheet.scale;
          padPx = r.sheet.paddingPx;
          const from = allFrames.length;
          allFrames.push(...r.frames);
          if (r.normalFrames) {
            hasNormal = true;
            allNormals.push(...r.normalFrames);
          }
          if (r.emissiveFrames) {
            hasEmissive = true;
            allEmissives.push(...r.emissiveFrames);
          }
          if (r.specularFrames) {
            hasSpecular = true;
            allSpeculars.push(...r.specularFrames);
          }
          clips.push({
            name: cName,
            from,
            to: allFrames.length - 1,
            fps: cDef.fps,
            loop: cDef.loop,
            ...(c.graph.canvas.frameDurations ? { frameDurations: c.graph.canvas.frameDurations } : {}),
          });
        }

        const anyClipDur = clips.some((cl) => cl.frameDurations !== undefined);
        const flatDurations = anyClipDur
          ? clips.flatMap((cl) => {
              const count = cl.to - cl.from + 1;
              const fallbackMs = Math.max(10, Math.round(1000 / Math.max(1, cl.fps)));
              return Array.from({ length: count }, (_, idx) => cl.frameDurations?.[idx] ?? fallbackMs);
            })
          : undefined;

        const packed = packSheet(allFrames, 0, padPx, scale);
        const png = encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba);
        const normalPng =
          hasNormal && allNormals.length === allFrames.length
            ? (() => {
                const pn = packSheet(allNormals, 0, padPx, scale);
                return encodePng(pn.buffer.width, pn.buffer.height, pn.buffer.rgba);
              })()
            : undefined;
        const emissivePng =
          hasEmissive && allEmissives.length === allFrames.length
            ? (() => {
                const pe = packSheet(allEmissives, 0, padPx, scale);
                return encodePng(pe.buffer.width, pe.buffer.height, pe.buffer.rgba);
              })()
            : undefined;
        const specularPng =
          hasSpecular && allSpeculars.length === allFrames.length
            ? (() => {
                const ps = packSheet(allSpeculars, 0, padPx, scale);
                return encodePng(ps.buffer.width, ps.buffer.height, ps.buffer.rgba);
              })()
            : undefined;

        const sheet: ExportAssetSheet = {
          name: assetName,
          source: relSource,
          png,
          ...(normalPng ? { normalPng } : {}),
          ...(emissivePng ? { emissivePng } : {}),
          ...(specularPng ? { specularPng } : {}),
          width: packed.buffer.width,
          height: packed.buffer.height,
          frameWidth: vGraph.canvas.width * scale,
          frameHeight: vGraph.canvas.height * scale,
          scale,
          fps: vGraph.canvas.fps,
          ...(flatDurations && flatDurations.length === packed.rects.length ? { frameDurations: flatDurations } : {}),
          loop: vGraph.canvas.loop,
          tile: vGraph.canvas.tile,
          anchorPx: [vGraph.canvas.anchor[0] * scale, vGraph.canvas.anchor[1] * scale],
          rects: packed.rects,
          clips,
          rawFrames: allFrames,
          ...meta,
          ...(dir4Result && dir4Result.events.length > 0 ? { events: dir4Result.events } : {}),
          ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
          ...(target.tileSize ? { rpgTileSize: target.tileSize } : {}),
          ...(target.scale !== undefined ? { rpgScale: target.scale } : {}),
          ...(target.rpgObject ? { rpgObject: true } : {}),
          ...(target.rpgObjectAnimation ? { rpgObjectAnimation: target.rpgObjectAnimation } : {}),
          ...(target.rpgWindow ? { rpgWindow: true } : {}),
          ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
          ...(vGraph.lintIgnore ? { lintIgnore: vGraph.lintIgnore } : {}),
        };
        const res = writeEngineExport(sheet, target.out, target.format, onPlannedFiles, reportOpts);
        for (const absPath of res.writtenPaths) {
          const k = normalizeBuildPathKey(absPath);
          if (emittedFiles.has(k)) {
            throw new Error(`ターゲット "${target.name}" で出力ファイル "${absPath}" が別素材と衝突しました（入力名やプレフィックスを確認してください）。`);
          }
          emittedFiles.add(k);
          writtenFiles.push(absPath);
        }
        if (res.entry.normalImage || res.entry.emissiveImage || res.entry.specularImage) {
          hd2dAssets.push({
            albedo: resolve(target.out, res.entry.image),
            ...(res.entry.normalImage ? { normal: resolve(target.out, res.entry.normalImage) } : {}),
            ...(res.entry.emissiveImage ? { emissive: resolve(target.out, res.entry.emissiveImage) } : {}),
            ...(res.entry.specularImage ? { specular: resolve(target.out, res.entry.specularImage) } : {}),
            ...(res.hasEmissivePixels !== undefined ? { hasEmissivePixels: res.hasEmissivePixels } : {}),
            width: res.entry.size[0],
            height: res.entry.size[1],
            kind: target.kind,
            target: target.name,
          });
        }
        if (res.warnings) warnings += res.warnings.length;
        entries.push(res.entry);
      } else {
        // 1 方向キャラや !$ オブジェクトで rpgClip / clip が明示されている場合は対象クリップを再コンパイルして描画する
        const clipCompile =
          !dir4Result && target.rpgClip && vGraph.clips.has(target.rpgClip)
            ? compileGraphText(text, {
                loadImage: loader,
                loadStyle: styleLoader,
                loadGraph: graphLoader,
                basePath: absPath,
                ...(vName ? { variant: vName } : {}),
                clip: target.rpgClip,
              })
            : vCompile;
        if (!clipCompile.graph) {
          throw new Error(`${filePath} (${target.rpgClip ?? vName ?? "default"}) の検証失敗:\n${formatIssues(clipCompile.issues)}`);
        }
        const activeGraph = clipCompile.graph;
        const r = renderGraph(activeGraph);
        warnings += clipCompile.issues.filter((i) => i.severity === "warning").length + r.diagnostics.warnings.length;
        const png = encodePng(r.sheet.buffer.width, r.sheet.buffer.height, r.sheet.buffer.rgba);
        const normalPng =
          r.sheet.normal && r.sheet.normalBuffer
            ? encodePng(r.sheet.normalBuffer.width, r.sheet.normalBuffer.height, r.sheet.normalBuffer.rgba)
            : undefined;
        const emissivePng =
          r.sheet.emissive && r.sheet.emissiveBuffer
            ? encodePng(r.sheet.emissiveBuffer.width, r.sheet.emissiveBuffer.height, r.sheet.emissiveBuffer.rgba)
            : undefined;
        const specularPng =
          r.sheet.specular && r.sheet.specularBuffer
            ? encodePng(r.sheet.specularBuffer.width, r.sheet.specularBuffer.height, r.sheet.specularBuffer.rgba)
            : undefined;
        const effectiveEvents = dir4Result ? dir4Result.events : r.events;
        const sheet: ExportAssetSheet = {
          name: assetName,
          source: relSource,
          png,
          ...(normalPng ? { normalPng } : {}),
          ...(emissivePng ? { emissivePng } : {}),
          ...(specularPng ? { specularPng } : {}),
          width: r.sheet.buffer.width,
          height: r.sheet.buffer.height,
          frameWidth: activeGraph.canvas.width * r.sheet.scale,
          frameHeight: activeGraph.canvas.height * r.sheet.scale,
          scale: r.sheet.scale,
          fps: activeGraph.canvas.fps,
          ...(activeGraph.canvas.frameDurations ? { frameDurations: activeGraph.canvas.frameDurations } : {}),
          loop: activeGraph.canvas.loop,
          tile: activeGraph.canvas.tile,
          anchorPx: [activeGraph.canvas.anchor[0] * r.sheet.scale, activeGraph.canvas.anchor[1] * r.sheet.scale],
          rects: r.sheet.rects,
          rawFrames: r.frames,
          ...meta,
          ...(effectiveEvents && effectiveEvents.length > 0 ? { events: effectiveEvents } : {}),
          ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
          ...(target.rpgClip && !dir4Result ? { rpgClipUsed: target.rpgClip } : {}),
          ...(target.tileSize ? { rpgTileSize: target.tileSize } : {}),
          ...(target.scale !== undefined ? { rpgScale: target.scale } : {}),
          ...(target.rpgObject ? { rpgObject: true } : {}),
          ...(target.rpgObjectAnimation ? { rpgObjectAnimation: target.rpgObjectAnimation } : {}),
          ...(target.rpgWindow ? { rpgWindow: true } : {}),
          ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
          ...(activeGraph.lintIgnore ? { lintIgnore: activeGraph.lintIgnore } : {}),
        };
        const res = writeEngineExport(sheet, target.out, target.format, onPlannedFiles, reportOpts);
        for (const absPath of res.writtenPaths) {
          const k = normalizeBuildPathKey(absPath);
          if (emittedFiles.has(k)) {
            throw new Error(`ターゲット "${target.name}" で出力ファイル "${absPath}" が別素材と衝突しました（入力名やプレフィックスを確認してください）。`);
          }
          emittedFiles.add(k);
          writtenFiles.push(absPath);
        }
        if (res.entry.normalImage || res.entry.emissiveImage || res.entry.specularImage) {
          hd2dAssets.push({
            albedo: resolve(target.out, res.entry.image),
            ...(res.entry.normalImage ? { normal: resolve(target.out, res.entry.normalImage) } : {}),
            ...(res.entry.emissiveImage ? { emissive: resolve(target.out, res.entry.emissiveImage) } : {}),
            ...(res.entry.specularImage ? { specular: resolve(target.out, res.entry.specularImage) } : {}),
            ...(res.hasEmissivePixels !== undefined ? { hasEmissivePixels: res.hasEmissivePixels } : {}),
            width: res.entry.size[0],
            height: res.entry.size[1],
            kind: target.kind,
            target: target.name,
          });
        }
        if (res.warnings) warnings += res.warnings.length;
        entries.push(res.entry);

        const extraMetaDir = reportOpts?.reportDir ? resolve(reportOpts.reportDir) : resolve(target.out);

        // Phase 10: モジュラースロット分割書き出し（pxgraph.config.json の splitSlots: true）
        if (target.splitSlots && r.slots && r.slots.length > 0) {
          const slotsDir = join(target.out, "slots");
          const slotsJsonPath = join(extraMetaDir, `${assetName}.slots.json`);
          if (onPlannedFiles) {
            const plannedSlots: string[] = [slotsJsonPath];
            for (const sl of r.slots) {
              plannedSlots.push(join(slotsDir, `${assetName}_${sl.name}.sheet.png`));
              if (sl.normalFrames) plannedSlots.push(join(slotsDir, `${assetName}_${sl.name}.normal.png`));
              if (sl.emissiveFrames) plannedSlots.push(join(slotsDir, `${assetName}_${sl.name}.emissive.png`));
              if (sl.specularFrames) plannedSlots.push(join(slotsDir, `${assetName}_${sl.name}.specular.png`));
            }
            onPlannedFiles(plannedSlots);
          }
          mkdirSync(slotsDir, { recursive: true });
          mkdirSync(extraMetaDir, { recursive: true });
          const slotList: Array<{
            name: string;
            z: number;
            sheet: string;
            normal?: string;
            emissive?: string;
            specular?: string;
          }> = [];
          for (const sl of r.slots) {
            const packedS = packSheet(sl.frames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
            const sFile = `${assetName}_${sl.name}.sheet.png`;
            const sPath = join(slotsDir, sFile);
            writeFileSync(sPath, encodePng(packedS.buffer.width, packedS.buffer.height, packedS.buffer.rgba));
            writtenFiles.push(resolve(sPath));
            const item: (typeof slotList)[number] = {
              name: sl.name,
              z: sl.z,
              sheet: relative(extraMetaDir, sPath).replace(/\\/g, "/"),
            };
            if (sl.normalFrames) {
              const pn = packSheet(sl.normalFrames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
              const nFile = `${assetName}_${sl.name}.normal.png`;
              const nPath = join(slotsDir, nFile);
              writeFileSync(nPath, encodePng(pn.buffer.width, pn.buffer.height, pn.buffer.rgba));
              writtenFiles.push(resolve(nPath));
              item.normal = relative(extraMetaDir, nPath).replace(/\\/g, "/");
            }
            if (sl.emissiveFrames) {
              const pe = packSheet(sl.emissiveFrames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
              const eFile = `${assetName}_${sl.name}.emissive.png`;
              const ePath = join(slotsDir, eFile);
              writeFileSync(ePath, encodePng(pe.buffer.width, pe.buffer.height, pe.buffer.rgba));
              writtenFiles.push(resolve(ePath));
              item.emissive = relative(extraMetaDir, ePath).replace(/\\/g, "/");
            }
            if (sl.specularFrames) {
              const ps = packSheet(sl.specularFrames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
              const spFile = `${assetName}_${sl.name}.specular.png`;
              const spPath = join(slotsDir, spFile);
              writeFileSync(spPath, encodePng(ps.buffer.width, ps.buffer.height, ps.buffer.rgba));
              writtenFiles.push(resolve(spPath));
              item.specular = relative(extraMetaDir, spPath).replace(/\\/g, "/");
            }
            slotList.push(item);
          }
          writeFileSync(
            slotsJsonPath,
            JSON.stringify(
              {
                name: assetName,
                size: [vGraph.canvas.width, vGraph.canvas.height],
                frames: vGraph.canvas.frames,
                fps: vGraph.canvas.fps,
                anchor: vGraph.canvas.anchor,
                slots: slotList,
              },
              null,
              2,
            ) + "\n",
            "utf8",
          );
          writtenFiles.push(resolve(slotsJsonPath));
        }

        // Phase 10: パララックス多層レイヤー書き出し（pxgraph.config.json の exportParallax: true）
        if (target.exportParallax && r.parallaxLayers && r.parallaxLayers.length > 0) {
          const layersDir = join(target.out, "layers");
          const parallaxJsonPath = join(extraMetaDir, `${assetName}.parallax.json`);
          if (onPlannedFiles) {
            const plannedLayers: string[] = [parallaxJsonPath];
            for (let li = 0; li < r.parallaxLayers.length; li++) {
              const pl = r.parallaxLayers[li]!;
              plannedLayers.push(join(layersDir, `${assetName}_${String(li).padStart(2, "0")}_${pl.name}.png`));
            }
            onPlannedFiles(plannedLayers);
          }
          mkdirSync(layersDir, { recursive: true });
          mkdirSync(extraMetaDir, { recursive: true });
          const manifestLayers: Array<{ index: number; name: string; speed: number; file: string }> = [];
          for (let li = 0; li < r.parallaxLayers.length; li++) {
            const pl = r.parallaxLayers[li]!;
            const packedL = packSheet(pl.frames, 0, 0, r.sheet.scale);
            const fName = `${assetName}_${String(li).padStart(2, "0")}_${pl.name}.png`;
            const lPath = join(layersDir, fName);
            writeFileSync(lPath, encodePng(packedL.buffer.width, packedL.buffer.height, packedL.buffer.rgba));
            writtenFiles.push(resolve(lPath));
            manifestLayers.push({
              index: li,
              name: pl.name,
              speed: pl.speed,
              file: relative(extraMetaDir, lPath).replace(/\\/g, "/"),
            });
          }
          const parallaxJsonPath2 = parallaxJsonPath;
          writeFileSync(
            parallaxJsonPath2,
            JSON.stringify(
              {
                name: assetName,
                size: [vGraph.canvas.width, vGraph.canvas.height],
                frames: vGraph.canvas.frames,
                fps: vGraph.canvas.fps,
                layers: manifestLayers,
              },
              null,
              2,
            ) + "\n",
            "utf8",
          );
          writtenFiles.push(resolve(parallaxJsonPath));
        }
      }
    }
  }

  if (target.manifest) {
    const mPath = resolve(target.out, target.manifest);
    mkdirSync(dirname(mPath), { recursive: true });
    writeFileSync(mPath, buildManifestJson(entries, target.format), "utf8");
    writtenFiles.push(mPath);
  }
  if (target.codegen) {
    const gd = findGodotProject(target.out);
    const code = generateCatalogCode(target.codegen, entries, { format: target.format, resDir: gd?.resDir ?? null });
    const outPath = target.codegenOut
      ? resolve(target.out, target.codegenOut)
      : join(target.out, defaultCodegenFileName(target.codegen));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, code, "utf8");
    writtenFiles.push(resolve(outPath));
  }
  if (strict && warnings > 0) {
    throw new Error(`ターゲット "${target.name}" で警告 ${warnings} 件が発生しました（--strict）。`);
  }
  return { count: entries.length, warnings, writtenFiles, hd2dAssets };
}

interface ExecuteBuildOptions {
  readonly strict?: boolean;
  readonly noCache?: boolean;
  readonly cleanCache?: boolean;
  readonly reportDir?: string;
  readonly noContact?: boolean;
}

function buildReportSubdirMap(targets: readonly BuildTarget[]): Map<string, string> {
  const baseByTarget = new Map<string, { cleaned: string; needsHash: boolean }>();
  const foldedCounts = new Map<string, number>();
  for (const t of targets) {
    const cleaned = t.name.replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "");
    const base = cleaned || "target";
    const needsHash = base !== t.name;
    baseByTarget.set(t.name, { cleaned: base, needsHash });
    const fk = base.toLowerCase();
    foldedCounts.set(fk, (foldedCounts.get(fk) ?? 0) + 1);
  }
  const out = new Map<string, string>();
  for (const t of targets) {
    const info = baseByTarget.get(t.name)!;
    const collides = (foldedCounts.get(info.cleaned.toLowerCase()) ?? 0) > 1;
    if (info.needsHash || collides) {
      const hash = createHash("sha256").update(t.name).digest("hex").slice(0, 8);
      out.set(t.name, `${info.cleaned}_${hash}`);
    } else {
      out.set(t.name, info.cleaned);
    }
  }
  return out;
}

function resolveTargetReportSettings(
  target: BuildTarget,
  config: BuildConfig,
  opts: ExecuteBuildOptions,
  subdirMap: ReadonlyMap<string, string>,
): { readonly reportDir?: string; readonly noContact: boolean } {
  const subdir = subdirMap.get(target.name) ?? "target";
  const reportDir = opts.reportDir
    ? join(resolve(opts.reportDir), subdir)
    : target.reportDir ?? (config.reportDir ? join(config.reportDir, subdir) : undefined);
  const noContact = opts.noContact === true ? true : (target.noContact ?? config.noContact ?? false);
  return { ...(reportDir ? { reportDir } : {}), noContact };
}

interface Hd2dManifestAssetDoc {
  readonly albedo: string;
  readonly normal?: string;
  readonly emissive?: string;
  readonly specular?: string;
  readonly hasEmissive: boolean;
  readonly size?: readonly [number, number];
  readonly kind?: string;
  readonly target?: string;
}

function toPosixRel(baseDir: string, absPath: string, allowOutsideBase = false): string {
  const rel = relative(resolve(baseDir), resolve(absPath)).replace(/\\/g, "/");
  if (isAbsolute(rel) || /^[a-zA-Z]:\//.test(rel)) {
    throw new Error(
      `hd2dManifest: "${resolve(absPath)}" は baseDir "${resolve(baseDir)}" と別ドライブ／絶対パスになるため相対化できません。baseDir を見直してください。`,
    );
  }
  if (!allowOutsideBase && (rel === ".." || rel.startsWith("../"))) {
    throw new Error(
      `hd2dManifest: 出力 "${resolve(absPath)}" が baseDir "${resolve(baseDir)}" の外側にあります（"${rel}"）。hd2dManifest.baseDir を共通親ディレクトリへ設定してください。`,
    );
  }
  return rel;
}

function formatManifestDataRel(targetOut: string, jsonPath: string): string {
  return relative(resolve(targetOut), resolve(jsonPath)).replace(/\\/g, "/");
}

function buildAndWriteHd2dManifest(
  manifestCfg: Hd2dManifestConfig,
  assetsByTarget: ReadonlyMap<string, readonly BuildCacheHd2dAsset[]>,
  activeTargetNames: ReadonlySet<string>,
  allConfigTargetNames: ReadonlySet<string>,
  isPartialBuild: boolean,
  cache: ReturnType<typeof loadBuildCache> | null,
): { count: number; changed: boolean } {
  const entries = new Map<string, Hd2dManifestAssetDoc>();
  const addAssetList = (list: readonly BuildCacheHd2dAsset[]): void => {
    for (const a of list) {
      if (!a.normal && !a.emissive && !a.specular) continue;
      const relAlbedo = toPosixRel(manifestCfg.baseDir, a.albedo);
      const key =
        manifestCfg.keyFormat === "stem"
          ? basename(a.albedo).replace(/\.png$/i, "")
          : relAlbedo.replace(/\.png$/i, "");
      if (entries.has(key)) {
        const prev = entries.get(key)!;
        if (prev.albedo !== relAlbedo) {
          throw new Error(
            `hd2dManifest: キー "${key}" が "${prev.albedo}" と "${relAlbedo}" で衝突しました。keyFormat: "path" を使用するかファイル名を分けてください。`,
          );
        }
      }
      entries.set(key, {
        albedo: relAlbedo,
        ...(a.normal ? { normal: toPosixRel(manifestCfg.baseDir, a.normal) } : {}),
        ...(a.emissive ? { emissive: toPosixRel(manifestCfg.baseDir, a.emissive) } : {}),
        ...(a.specular ? { specular: toPosixRel(manifestCfg.baseDir, a.specular) } : {}),
        hasEmissive: a.hasEmissivePixels === true,
        ...(a.width !== undefined && a.height !== undefined ? { size: [a.width, a.height] as const } : {}),
        ...(a.kind ? { kind: a.kind } : {}),
        ...(a.target ? { target: a.target } : {}),
      });
    }
  };

  // 部分ビルド（--target）時: 未実行の構成済みターゲットはキャッシュから現行 baseDir/keyFormat で再構築を優先し、
  // キャッシュに無いターゲットのみ既存マニフェストから厳格検証付きで引き継ぐ（削除・改名ターゲットは自動除外）
  if (isPartialBuild) {
    const reconstructedTargets = new Set<string>();
    if (cache) {
      for (const tName of allConfigTargetNames) {
        if (activeTargetNames.has(tName)) continue;
        const cached = cache.targets[tName];
        if (cached && Array.isArray(cached.hd2dAssets)) {
          addAssetList(cached.hd2dAssets);
          reconstructedTargets.add(tName);
        }
      }
    }
    const missingInactiveTargets = [...allConfigTargetNames].filter(
      (tName) => !activeTargetNames.has(tName) && !reconstructedTargets.has(tName),
    );
    if (missingInactiveTargets.length > 0 && existsSync(manifestCfg.out)) {
      let parsed: JsonValue | undefined;
      try {
        parsed = parseJson(readFileSync(manifestCfg.out, "utf8")).value;
      } catch {
        throw new Error(
          `hd2dManifest: 既存マニフェスト "${manifestCfg.out}" が破損しているため --target 部分マージできません。--target なしでフルビルドしてください。`,
        );
      }
      if (!isObj(parsed) || !isObj(parsed.assets)) {
        throw new Error(
          `hd2dManifest: 既存マニフェスト "${manifestCfg.out}" の形式が不正なため --target 部分マージできません。--target なしでフルビルドしてください。`,
        );
      }
      if (parsed.keyFormat !== manifestCfg.keyFormat) {
        throw new Error(
          `hd2dManifest: 既存マニフェストの keyFormat ("${String(parsed.keyFormat)}") が現行設定 ("${manifestCfg.keyFormat}") と異なるため --target 部分マージできません。--target なしでフルビルドしてください。`,
        );
      }
      const prevBaseRel = typeof parsed.baseDir === "string" ? parsed.baseDir : undefined;
      const curBaseRel = relative(dirname(manifestCfg.out), manifestCfg.baseDir).replace(/\\/g, "/") || ".";
      if (prevBaseRel !== undefined && prevBaseRel !== curBaseRel) {
        throw new Error(
          `hd2dManifest: 既存マニフェストの baseDir ("${prevBaseRel}") が現行設定 ("${curBaseRel}") と異なるため --target 部分マージできません。--target なしでフルビルドしてください。`,
        );
      }
      for (const [k, rawVal] of Object.entries(parsed.assets)) {
        if (!isObj(rawVal) || typeof rawVal.albedo !== "string") continue;
        const prevTarget = typeof rawVal.target === "string" ? rawVal.target : undefined;
        // 削除・改名済みターゲットや、今回再構築済みのターゲットは引き継がない
        if (!prevTarget || !allConfigTargetNames.has(prevTarget)) continue;
        if (activeTargetNames.has(prevTarget) || reconstructedTargets.has(prevTarget)) continue;
        entries.set(k, {
          albedo: rawVal.albedo,
          ...(typeof rawVal.normal === "string" ? { normal: rawVal.normal } : {}),
          ...(typeof rawVal.emissive === "string" ? { emissive: rawVal.emissive } : {}),
          ...(typeof rawVal.specular === "string" ? { specular: rawVal.specular } : {}),
          hasEmissive: rawVal.hasEmissive === true,
          ...(Array.isArray(rawVal.size) && rawVal.size.length === 2 && typeof rawVal.size[0] === "number" && typeof rawVal.size[1] === "number"
            ? { size: [rawVal.size[0], rawVal.size[1]] as const }
            : {}),
          ...(typeof rawVal.kind === "string" ? { kind: rawVal.kind } : {}),
          target: prevTarget,
        });
      }
    }
  }

  for (const [, list] of assetsByTarget) {
    addAssetList(list);
  }

  const sortedKeys = [...entries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const sortedAssets = Object.create(null) as Record<string, Hd2dManifestAssetDoc>;
  for (const k of sortedKeys) {
    Object.defineProperty(sortedAssets, k, {
      value: entries.get(k)!,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }

  const baseDirRel = relative(dirname(manifestCfg.out), manifestCfg.baseDir).replace(/\\/g, "/") || ".";
  const doc = {
    version: 1,
    generator: "pxgraph",
    keyFormat: manifestCfg.keyFormat,
    baseDir: baseDirRel,
    count: sortedKeys.length,
    assets: sortedAssets,
  };
  const jsonText = JSON.stringify(doc, null, 2) + "\n";
  const prevText = existsSync(manifestCfg.out) ? readFileSync(manifestCfg.out, "utf8") : null;
  const changed = prevText !== jsonText;
  if (changed) {
    writeFileAtomic(manifestCfg.out, jsonText);
  }
  return { count: sortedKeys.length, changed };
}

function expandTargetInputFilesForCache(target: BuildTarget): string[] {
  const raw = collectTargetInputs(target);
  const files: string[] = [];
  for (const p of raw) {
    if (existsSync(p) && statSync(p).isDirectory()) {
      files.push(...expandGraphPaths([p]));
    } else {
      files.push(p);
    }
  }
  return files;
}

function executeBuild(
  config: BuildConfig,
  targetFilters: ReadonlySet<string>,
  strict: boolean,
  opts: ExecuteBuildOptions = {},
): void {
  const t0 = Date.now();
  const useCache = opts.noCache !== true;
  const cachePath = resolve(join(config.baseDir, BUILD_CACHE_FILENAME));
  const cacheKey = normalizeBuildPathKey(cachePath);
  const reportSubdirMap = buildReportSubdirMap(config.targets);

  const active =
    targetFilters.size > 0 ? config.targets.filter((t) => targetFilters.has(t.name)) : config.targets;
  if (active.length === 0) {
    throw new Error(`指定されたターゲット（${[...targetFilters].join(", ")}）が見つかりません。`);
  }

  // 全設定ターゲットの展開済み入力・推移的依存（image.load / style / extends / scene サブグラフ）を
  // 書き込み前に横断保護し、他ターゲットの入力や元 PNG のサイレント上書きを完全防止する
  const protectedInputKeys = new Set<string>([normalizeBuildPathKey(config.configPath)]);
  for (const t of config.targets) {
    const rawInputs = collectTargetInputs(t);
    for (const inp of rawInputs) {
      protectedInputKeys.add(normalizeBuildPathKey(inp));
    }
    const expanded = expandTargetInputFilesForCache(t);
    for (const f of expanded) {
      protectedInputKeys.add(normalizeBuildPathKey(f));
    }
    for (const dep of collectTransitiveFileDeps(expanded)) {
      protectedInputKeys.add(normalizeBuildPathKey(dep));
    }
  }
  if ((useCache || opts.cleanCache) && protectedInputKeys.has(cacheKey)) {
    throw new Error(
      `キャッシュファイル "${cachePath}" が設定ファイルまたは入力ファイルと衝突しています。設定ファイル名を変えるか --no-cache を指定してください。`,
    );
  }
  const reservedOutputs = new Map<string, string>();
  const reservedByTarget = new Map<string, string[]>();
  const reservedParentKeys = new Map<string, string>();
  const reserveOutput = (absPath: string, owner: string, baseOwner = owner): void => {
    const abs = resolve(absPath);
    const key = normalizeBuildPathKey(abs);
    if (protectedInputKeys.has(key)) {
      throw new Error(
        `ターゲット "${owner}": 出力ファイル "${abs}" が設定ファイルまたは入力ファイル（依存画像・スタイル等を含む）と同一パスになるため上書きを拒否しました。`,
      );
    }
    // --no-cache 時も既存キャッシュファイルの無言破壊を防ぐため常に予約保護する
    if (key === cacheKey) {
      throw new Error(
        `ターゲット "${owner}": 出力ファイル "${abs}" がビルドキャッシュ（${BUILD_CACHE_FILENAME}）と衝突しています。出力先またはファイル名を変更してください。`,
      );
    }
    if (existsSync(abs) && statSync(abs).isDirectory()) {
      throw new Error(
        `ターゲット "${owner}": 出力先 "${abs}" に同名のディレクトリが存在するため書き込めません。ファイルパスまたは出力先を見直してください。`,
      );
    }
    const prev = reservedOutputs.get(key);
    if (prev) {
      throw new Error(
        `出力ファイル "${abs}" が複数ターゲット（"${prev}" と "${owner}"）または manifest/codegen/reportDir 間で衝突しています。atlas 名・out・reportDir を分けてください。`,
      );
    }
    const parentConflictOwner = reservedParentKeys.get(key);
    if (parentConflictOwner) {
      throw new Error(
        `出力ファイル "${abs}"（"${owner}"）が別出力（"${parentConflictOwner}"）の親ディレクトリと衝突しています。out / reportDir を見直してください。`,
      );
    }
    let anc = dirname(abs);
    for (;;) {
      const aKey = normalizeBuildPathKey(anc);
      const ancFileOwner = reservedOutputs.get(aKey);
      if (ancFileOwner) {
        throw new Error(
          `出力先 "${abs}"（"${owner}"）の親ディレクトリが別出力ファイル（"${ancFileOwner}"）と衝突しています。out / reportDir を見直してください。`,
        );
      }
      if (existsSync(anc)) {
        try {
          if (!statSync(anc).isDirectory()) {
            throw new Error(
              `ターゲット "${owner}": 出力先 "${abs}" の親パス "${anc}" が通常ファイルのためディレクトリを作成できません。`,
            );
          }
        } catch (err) {
          if (err instanceof Error && err.message.includes("親パス")) throw err;
        }
        break;
      }
      if (!reservedParentKeys.has(aKey)) reservedParentKeys.set(aKey, owner);
      const next = dirname(anc);
      if (next === anc) break;
      anc = next;
    }
    reservedOutputs.set(key, owner);
    const list = reservedByTarget.get(baseOwner) ?? [];
    list.push(abs);
    reservedByTarget.set(baseOwner, list);
  };

  // 全設定ターゲット基準で共有 MZ DB を数える（--target で部分実行しても共有先を見落とさない）
  const mzDbShareCount = new Map<string, number>();
  for (const t of config.targets) {
    if (t.patchMzProject) {
      const dbKey = normalizeBuildPathKey(join(resolve(t.patchMzProject), "data", "Tilesets.json"));
      mzDbShareCount.set(dbKey, (mzDbShareCount.get(dbKey) ?? 0) + 1);
    }
  }

  const patchedMzDbPaths = new Set<string>();
  const patchedMzSheetSlots = new Set<string>();

  if (config.hd2dManifest) {
    reserveOutput(config.hd2dManifest.out, "hd2dManifest", "__hd2dManifest__");
  }

  for (const t of active) {
    const { reportDir: effReportDir, noContact: effNoContact } = resolveTargetReportSettings(t, config, opts, reportSubdirMap);
    const metaDir = effReportDir ?? t.out;
    const writeContact = !effNoContact;

    if (t.manifest) {
      reserveOutput(resolve(t.out, t.manifest), `${t.name}:manifest`, t.name);
    }
    if (t.codegen) {
      const cgPath = t.codegenOut
        ? resolve(t.out, t.codegenOut)
        : join(t.out, defaultCodegenFileName(t.codegen, t.kind === "export" ? undefined : t.atlas));
      reserveOutput(cgPath, `${t.name}:codegen`, t.name);
    }
    if (t.kind === "image") {
      for (const p of predictImageOutputPaths(t.atlas || t.name, t.out, t.imageEntries ?? [], {
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        ...(t.imageVariants ? { variants: t.imageVariants } : {}),
        allVariants: t.allVariants,
        ...(t.imageNameTemplate ? { nameTemplate: t.imageNameTemplate } : {}),
        hd2dChannels: Boolean(t.hd2dChannels),
      })) {
        reserveOutput(p, t.name);
      }
    } else if (t.kind === "rpgmaker-tileset") {
      const stem = validateRpgMakerFileStem(t.atlas || t.name, `targets[${t.name}].atlas`);
      const declaredKinds = RPGMAKER_SHEET_KINDS.filter((k) => {
        const list = t.sheets?.[k];
        return Array.isArray(list) && list.length > 0;
      });
      for (const k of declaredKinds) {
        reserveOutput(join(t.out, `${stem}_${k}.png`), t.name);
        if (t.hd2dChannels) {
          reserveOutput(join(t.out, `${stem}_${k}.normal.png`), t.name);
          reserveOutput(join(t.out, `${stem}_${k}.emissive.png`), t.name);
          reserveOutput(join(t.out, `${stem}_${k}.specular.png`), t.name);
          if (writeContact) reserveOutput(join(metaDir, `${stem}_${k}.hd2d.contact.png`), t.name);
        }
        reserveOutput(join(metaDir, `${stem}_${k}.rpgmaker.json`), t.name);
        if (writeContact) {
          reserveOutput(join(metaDir, `${stem}_${k}.sim.contact.png`), t.name);
          reserveOutput(join(metaDir, `${stem}_${k}.sim.contact.light.png`), t.name);
        }
      }
      if (t.tilesetJson || t.patchMzProject) {
        reserveOutput(join(metaDir, `${stem}.tileset.json`), t.name);
      }
      if (t.patchMzProject) {
        const dbPath = join(resolve(t.patchMzProject), "data", "Tilesets.json");
        const dbKey = normalizeBuildPathKey(dbPath);
        if (protectedInputKeys.has(dbKey)) {
          throw new Error(`ターゲット "${t.name}": パッチ対象 "${dbPath}" が設定ファイルまたは入力ファイルと衝突しています。`);
        }
        const existingOwner = reservedOutputs.get(dbKey);
        if (existingOwner) {
          throw new Error(
            `ターゲット "${t.name}": MZ データベース "${dbPath}" が別出力（"${existingOwner}"）と衝突しています。manifest / codegen 出力先を変更してください。`,
          );
        }
        patchedMzDbPaths.add(dbKey);
        const idTag = t.tilesetId !== undefined ? `id:${t.tilesetId}` : `name:${stem}`;
        for (const k of declaredKinds) {
          const slotKey = `${dbKey}|${idTag}|${k}`;
          if (patchedMzSheetSlots.has(slotKey)) {
            throw new Error(
              `ターゲット "${t.name}": 同一 MZ データベース（${dbPath}）の同一タイルセット（${idTag}）・シート ${k} に対するパッチが複数ターゲット間で衝突しています。`,
            );
          }
          patchedMzSheetSlots.add(slotKey);
        }
      }
    } else if (t.kind === "rpgmaker-window") {
      const stem = validateRpgMakerFileStem(t.atlas || "Window", `targets[${t.name}].atlas`);
      reserveOutput(join(t.out, `${stem}.png`), t.name);
      reserveOutput(join(metaDir, `${stem}.window.json`), t.name);
      if (writeContact) {
        reserveOutput(join(metaDir, `${stem}.contact.png`), t.name);
        reserveOutput(join(metaDir, `${stem}.contact.light.png`), t.name);
      }
    } else if (t.kind === "rpgmaker-icons") {
      const stem = validateRpgMakerFileStem(t.atlas || "IconSet", `targets[${t.name}].atlas`);
      reserveOutput(join(t.out, `${stem}.png`), t.name);
      reserveOutput(join(metaDir, `${stem}.iconset.json`), t.name);
      if (writeContact) {
        reserveOutput(join(metaDir, `${stem}.contact.png`), t.name);
        reserveOutput(join(metaDir, `${stem}.contact.light.png`), t.name);
      }
    } else if (t.kind === "rpgmaker-faces") {
      const stem = validateRpgMakerFileStem(t.atlas || "Faces", `targets[${t.name}].atlas`);
      reserveOutput(join(t.out, `${stem}.png`), t.name);
      reserveOutput(join(metaDir, `${stem}.faces.json`), t.name);
      if (writeContact) {
        reserveOutput(join(metaDir, `${stem}.contact.png`), t.name);
        reserveOutput(join(metaDir, `${stem}.contact.light.png`), t.name);
      }
    } else if (t.kind === "rpgmaker-characters") {
      const pngName = resolveRpgMakerChar8FileName(t.atlas || "Actors", Boolean(t.rpgObject || t.rpgObjectAnimation));
      const baseStem = pngName.replace(/^!/, "").replace(/\.png$/i, "");
      const chStem = pngName.replace(/\.png$/i, "");
      reserveOutput(join(t.out, pngName), t.name);
      if (t.hd2dChannels) {
        reserveOutput(join(t.out, `${chStem}.normal.png`), t.name);
        reserveOutput(join(t.out, `${chStem}.emissive.png`), t.name);
        reserveOutput(join(t.out, `${chStem}.specular.png`), t.name);
        if (writeContact) reserveOutput(join(metaDir, `${baseStem}.hd2d.contact.png`), t.name);
      }
      reserveOutput(join(metaDir, `${baseStem}.rpgmaker.json`), t.name);
      if (writeContact) {
        reserveOutput(join(metaDir, `${baseStem}.sim.contact.png`), t.name);
        reserveOutput(join(metaDir, `${baseStem}.sim.contact.light.png`), t.name);
      }
    } else if (t.kind === "rpgmaker-sv-actor") {
      const baseStem = validateRpgMakerFileStem(
        t.atlas || (t.svConfig?.file ? stripExt(t.svConfig.file) : "Actor1_1"),
        `targets[${t.name}].atlas`,
      );
      let vList: Array<string | undefined> | null = null;
      if (t.svConfig?.variants && t.svConfig.variants.length > 0) {
        vList = [...t.svConfig.variants];
      } else if (t.svConfig?.allVariants && t.svConfig.file && existsSync(t.svConfig.file)) {
        // allVariants: true も書き込み前の事前予約フェーズで展開して先行ターゲットの破壊を防ぐ
        try {
          const probe = compileGraphText(readFileSync(t.svConfig.file, "utf8"), {
            loadImage: makeImageLoader(t.svConfig.file),
            loadStyle: makeStyleLoader(t.svConfig.file),
            loadGraph: makeGraphLoader(t.svConfig.file),
            basePath: resolve(t.svConfig.file),
          });
          if (probe.graph && probe.graph.variants.size > 0) {
            vList = [...probe.graph.variants.keys()];
          }
        } catch {
          vList = null;
        }
      } else if (!t.svConfig?.allVariants) {
        vList = [t.svConfig?.variant];
      }
      if (vList) {
        vList.forEach((vName, vIdx) => {
          const stem = validateRpgMakerFileStem(
            resolveVariantNameTemplate(t.svConfig?.nameTemplate, {
              atlas: baseStem,
              name: baseStem,
              ...(vName ? { variant: vName } : {}),
              index: vIdx,
              total: vList!.length,
            }),
            `targets[${t.name}].nameTemplate`,
          );
          reserveOutput(join(t.out, `${stem}.png`), t.name);
          reserveOutput(join(metaDir, `${stem}.sv_actor.json`), t.name);
          if (writeContact) {
            reserveOutput(join(metaDir, `${stem}.contact.png`), t.name);
            reserveOutput(join(metaDir, `${stem}.contact.light.png`), t.name);
          }
          if (t.hd2dChannels) {
            reserveOutput(join(t.out, `${stem}.normal.png`), t.name);
            reserveOutput(join(t.out, `${stem}.emissive.png`), t.name);
            reserveOutput(join(t.out, `${stem}.specular.png`), t.name);
            if (writeContact) reserveOutput(join(metaDir, `${stem}.hd2d.contact.png`), t.name);
          }
        });
      }
    } else if (t.kind === "rpgmaker-states" || t.kind === "rpgmaker-balloon") {
      const defStem = t.kind === "rpgmaker-states" ? "States" : "Balloon";
      const ext = t.kind === "rpgmaker-states" ? "states" : "balloon";
      const stem = validateRpgMakerFileStem(t.atlas || defStem, `targets[${t.name}].atlas`);
      reserveOutput(join(t.out, `${stem}.png`), t.name);
      reserveOutput(join(metaDir, `${stem}.${ext}.json`), t.name);
      if (writeContact) {
        reserveOutput(join(metaDir, `${stem}.contact.png`), t.name);
        reserveOutput(join(metaDir, `${stem}.contact.light.png`), t.name);
      }
    } else if (t.kind === "rpgmaker-battleback" && t.battlebackConfig) {
      const stem = validateRpgMakerFileStem(t.atlas || stripExt(t.battlebackConfig.file), `targets[${t.name}].atlas`);
      reserveOutput(join(t.out, `${stem}.png`), t.name);
      reserveOutput(join(metaDir, `${stem}.battleback.json`), t.name);
      if (writeContact) {
        reserveOutput(join(metaDir, `${stem}.contact.png`), t.name);
        reserveOutput(join(metaDir, `${stem}.contact.light.png`), t.name);
      }
      if (t.hd2dChannels) {
        reserveOutput(join(t.out, `${stem}.normal.png`), t.name);
        reserveOutput(join(t.out, `${stem}.emissive.png`), t.name);
        reserveOutput(join(t.out, `${stem}.specular.png`), t.name);
        if (writeContact) reserveOutput(join(metaDir, `${stem}.hd2d.contact.png`), t.name);
      }
    } else if (t.kind === "rpgmaker-weapons") {
      for (const p of predictRpgMakerWeaponOutputPaths(
        t.atlas || "Weapons",
        t.out,
        t.weaponEntries ?? [],
        t.allVariants,
        Boolean(t.hd2dChannels),
        { ...(effReportDir ? { reportDir: effReportDir } : {}), noContact: effNoContact },
      )) {
        reserveOutput(p, t.name);
      }
    } else if (t.kind === "rpgmaker-enemies") {
      for (const p of predictRpgMakerEnemyOutputPaths(
        t.atlas,
        t.enemyView ?? "front",
        t.out,
        t.enemyEntries ?? [],
        t.allVariants,
        Boolean(t.hd2dChannels),
        { ...(effReportDir ? { reportDir: effReportDir } : {}), noContact: effNoContact },
      )) {
        reserveOutput(p, t.name);
      }
    }
  }
  // 後続ターゲットの manifest/codegen が先行ターゲットの patchMzProject DB パスを潰すケースも検出する
  for (const dbKey of patchedMzDbPaths) {
    const owner = reservedOutputs.get(dbKey);
    if (owner) {
      throw new Error(
        `MZ データベースパスが別出力（"${owner}"）と衝突しています。manifest / codegen または出力先を分けてください。`,
      );
    }
  }

  // 全出力予約検証が通ってからキャッシュ初期化・読み込みを行う
  if (opts.cleanCache) {
    clearBuildCache(cachePath);
  }
  const cache = useCache ? loadBuildCache(cachePath) : null;
  let cacheDirty = false;
  let cachedCount = 0;
  const hd2dAssetsByTarget = new Map<string, BuildCacheHd2dAsset[]>();

  try {
  for (const target of active) {
    const { reportDir: effReportDir, noContact: effNoContact } = resolveTargetReportSettings(target, config, opts, reportSubdirMap);
    const effScreenWidth = target.screenWidth ?? config.screenWidth;
    const effScreenHeight = target.screenHeight ?? config.screenHeight;
    const mzDbPath = target.patchMzProject ? join(resolve(target.patchMzProject), "data", "Tilesets.json") : undefined;
    const isSharedMzDb = mzDbPath !== undefined && (mzDbShareCount.get(normalizeBuildPathKey(mzDbPath)) ?? 0) > 1;
    const targetCacheEnabled = cache !== null && !isSharedMzDb;
    const godotProject = findGodotProject(target.out);
    const targetSig = {
      target,
      effectiveReportDir: effReportDir ?? null,
      effectiveNoContact: effNoContact,
      effectiveScreenWidth: effScreenWidth ?? null,
      effectiveScreenHeight: effScreenHeight ?? null,
      godotProject: godotProject ? { root: godotProject.root, resDir: godotProject.resDir } : null,
    };
    const inputHash = targetCacheEnabled
      ? computeTargetInputHash(targetSig, expandTargetInputFilesForCache(target), strict)
      : "";
    const cachedEntry = targetCacheEnabled ? cache.targets[target.name] : undefined;
    const cacheMetaOk = !config.hd2dManifest || Array.isArray(cachedEntry?.hd2dAssets);
    if (targetCacheEnabled && cacheMetaOk && isTargetCacheValid(cache, target.name, inputHash)) {
      const cachedOutputs = cachedEntry?.outputs;
      if (cachedOutputs) {
        const ownReserved = new Set((reservedByTarget.get(target.name) ?? []).map(normalizeBuildPathKey));
        const mzDbKey = mzDbPath ? normalizeBuildPathKey(mzDbPath) : "";
        for (const absOut of Object.keys(cachedOutputs)) {
          const k = normalizeBuildPathKey(absOut);
          if (ownReserved.has(k) || (mzDbKey && k === mzDbKey)) continue;
          reserveOutput(absOut, target.name);
        }
      }
      if (cachedEntry?.hd2dAssets && cachedEntry.hd2dAssets.length > 0) {
        hd2dAssetsByTarget.set(target.name, [...cachedEntry.hd2dAssets]);
      }
      cachedCount++;
      process.stdout.write(`[cached:${target.name}] 入力ハッシュ一致のためスキップ (${target.out})\n`);
      continue;
    }

    const targetWrittenFiles: string[] = [];
    const targetHd2dAssets: BuildCacheHd2dAsset[] = [];
    const recordWritten = (p: string | undefined): void => {
      if (p) targetWrittenFiles.push(resolve(p));
    };

    if (target.kind === "image") {
      const res = runImageJob({
        name: target.atlas || target.name,
        outDir: target.out,
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        baseDir: config.baseDir,
        configFilePath: config.configPath,
        entries: target.imageEntries ?? [],
        ...(target.scale !== undefined ? { scale: target.scale } : {}),
        ...(target.imageWidth !== undefined ? { width: target.imageWidth } : {}),
        ...(target.imageHeight !== undefined ? { height: target.imageHeight } : {}),
        ...(target.imageFit ? { fit: target.imageFit } : {}),
        ...(target.align ? { align: target.align } : {}),
        ...(target.bgColor ? { bgColor: target.bgColor } : {}),
        ...(target.trim !== undefined ? { trim: target.trim } : {}),
        ...(target.padPx !== undefined ? { padPx: target.padPx } : {}),
        ...(target.flipX !== undefined ? { flipX: target.flipX } : {}),
        ...(target.imageScenePreset ? { scenePreset: target.imageScenePreset } : {}),
        ...(target.imageLook ? { lookOverride: target.imageLook } : {}),
        ...(target.imageVariants ? { variants: target.imageVariants } : {}),
        allVariants: target.allVariants,
        ...(target.imageNameTemplate ? { nameTemplate: target.imageNameTemplate } : {}),
        ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
        strict,
      });
      for (const im of res.images) {
        recordWritten(im.pngPath);
        recordWritten(im.normalPngPath);
        recordWritten(im.emissivePngPath);
        recordWritten(im.specularPngPath);
        recordWritten(im.hd2dContactPath);
        if (im.normalPngPath) {
          targetHd2dAssets.push({
            albedo: im.pngPath,
            normal: im.normalPngPath,
            ...(im.emissivePngPath ? { emissive: im.emissivePngPath } : {}),
            ...(im.specularPngPath ? { specular: im.specularPngPath } : {}),
            ...(im.hasEmissivePixels !== undefined ? { hasEmissivePixels: im.hasEmissivePixels } : {}),
            width: im.width,
            height: im.height,
            kind: target.kind,
            target: target.name,
          });
        }
        process.stdout.write(
          `[image:${target.name}] ${basename(im.pngPath)} (${im.width}x${im.height}, ${im.scale}x, fit=${im.fit})\n`,
        );
      }
      recordWritten(res.jsonPath);
      recordWritten(res.contactDarkPath);
      recordWritten(res.contactLightPath);
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const imgEntries: ExportManifestEntry[] = res.images.map((im) => ({
          name: im.name,
          source: im.source,
          image: basename(im.pngPath),
          ...(im.normalPngPath ? { normalImage: basename(im.normalPngPath) } : {}),
          ...(im.emissivePngPath ? { emissiveImage: basename(im.emissivePngPath) } : {}),
          ...(im.specularPngPath ? { specularImage: basename(im.specularPngPath) } : {}),
          data: formatManifestDataRel(target.out, res.jsonPath),
          size: [im.width, im.height],
          frameSize: [im.width, im.height],
          frames: 1,
          fps: 1,
          loop: false,
          tile: im.fit === "tile",
          anchor: [Math.floor(im.width / 2), Math.floor(im.height / 2)],
        }));
        if (target.manifest) {
          const mPath = resolve(target.out, target.manifest);
          mkdirSync(dirname(mPath), { recursive: true });
          writeFileSync(mPath, buildManifestJson(imgEntries, target.format, target.atlas), "utf8");
          recordWritten(mPath);
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, imgEntries, { format: target.format, atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
          recordWritten(outCode);
        }
      }
    } else if (target.kind === "rpgmaker-tileset") {
      const res = runRpgMakerTilesetJob({
        name: target.atlas,
        outDir: target.out,
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        tileSize: target.tileSize ?? 48,
        ...(target.scale !== undefined ? { defaultScale: target.scale } : {}),
        defaultAllVariants: target.allVariants,
        baseDir: config.baseDir,
        configFilePath: config.configPath,
        strict,
        sheets: target.sheets ?? {},
        ...(target.tilesetJson ? { tilesetJson: true } : {}),
        ...(target.tilesetId !== undefined ? { tilesetId: target.tilesetId } : {}),
        ...(target.tilesetMode !== undefined ? { tilesetMode: target.tilesetMode } : {}),
        ...(target.tilesetNote !== undefined ? { tilesetNote: target.tilesetNote } : {}),
        ...(target.patchMzProject ? { patchMzProject: target.patchMzProject } : {}),
        ...(target.initMzDb ? { initMzDb: true } : {}),
        ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
      });
      for (const s of res.sheets) {
        recordWritten(s.png);
        recordWritten(s.normalPng);
        recordWritten(s.emissivePng);
        recordWritten(s.specularPng);
        recordWritten(s.json);
        recordWritten(s.simDark);
        recordWritten(s.simLight);
        recordWritten(s.hd2dContact);
        if (s.normalPng) {
          targetHd2dAssets.push({
            albedo: s.png,
            normal: s.normalPng,
            ...(s.emissivePng ? { emissive: s.emissivePng } : {}),
            ...(s.specularPng ? { specular: s.specularPng } : {}),
            ...(s.hasEmissivePixels !== undefined ? { hasEmissivePixels: s.hasEmissivePixels } : {}),
            width: s.width,
            height: s.height,
            kind: target.kind,
            target: target.name,
          });
        }
        process.stdout.write(
          `[rpgmaker-tileset:${target.name}] ${s.sheet} -> ${basename(s.png)} (${s.width}x${s.height}, ${res.tileSize}px, ${s.slots} スロット, seam=${s.seamIssues})\n`,
        );
        for (const w of s.warnings) {
          process.stdout.write(`  WARN: ${w}\n`);
        }
      }
      recordWritten(res.tilesetJsonPath);
      recordWritten(res.patchedTilesetsJsonPath);
      if (res.patchedTilesetsJsonPath) {
        process.stdout.write(
          `[rpgmaker-tileset:${target.name}] MZ DB 更新 -> ${res.patchedTilesetsJsonPath} (id=${res.patchedTilesetId}, flags=${res.updatedTileFlagCount})\n`,
        );
      }
      if (target.manifest || target.codegen) {
        const tsEntries: ExportManifestEntry[] = res.sheets.map((s) => ({
          name: `${target.atlas}_${s.sheet}`,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(s.png),
          ...(s.normalPng ? { normalImage: basename(s.normalPng) } : {}),
          ...(s.emissivePng ? { emissiveImage: basename(s.emissivePng) } : {}),
          ...(s.specularPng ? { specularImage: basename(s.specularPng) } : {}),
          data: formatManifestDataRel(target.out, s.json),
          size: [s.width, s.height],
          frameSize: [res.tileSize, res.tileSize],
          frames: s.slots,
          fps: 1,
          loop: false,
          tile: true,
          anchor: [Math.floor(res.tileSize / 2), Math.floor(res.tileSize / 2)],
        }));
        if (target.manifest) {
          const mPath = resolve(target.out, target.manifest);
          mkdirSync(dirname(mPath), { recursive: true });
          writeFileSync(mPath, buildManifestJson(tsEntries, "rpgmaker", target.atlas), "utf8");
          recordWritten(mPath);
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, tsEntries, {
            format: "rpgmaker",
            atlas: target.atlas,
            resDir: gd?.resDir ?? null,
          });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
          recordWritten(outCode);
        }
      }
      if (strict && (res.totalWarnings > 0 || res.totalSeamIssues > 0)) {
        throw new Error(
          `ターゲット "${target.name}" で警告 ${res.totalWarnings} 件 / 継ぎ目エラー ${res.totalSeamIssues} 件が発生しました（--strict）。`,
        );
      }
    } else if (target.kind === "rpgmaker-characters") {
      const res = runRpgMakerCharsJob({
        name: target.atlas,
        outDir: target.out,
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        baseDir: config.baseDir,
        configFilePath: config.configPath,
        entries: target.charEntries ?? [],
        ...(target.rpgObject ? { object: true } : {}),
        ...(target.rpgObjectAnimation ? { objectAnimation: target.rpgObjectAnimation } : {}),
        ...(target.tileSize !== undefined ? { tileSize: target.tileSize } : {}),
        ...(target.scale !== undefined ? { scale: target.scale } : {}),
        ...(target.rpgClip ? { clip: target.rpgClip } : {}),
        allVariants: target.allVariants,
        ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
        strict,
      });
      recordWritten(res.pngPath);
      recordWritten(res.normalPngPath);
      recordWritten(res.emissivePngPath);
      recordWritten(res.specularPngPath);
      recordWritten(res.jsonPath);
      recordWritten(res.contactDarkPath);
      recordWritten(res.contactLightPath);
      recordWritten(res.hd2dContactPath);
      if (res.normalPngPath) {
        targetHd2dAssets.push({
          albedo: res.pngPath,
          normal: res.normalPngPath,
          ...(res.emissivePngPath ? { emissive: res.emissivePngPath } : {}),
          ...(res.specularPngPath ? { specular: res.specularPngPath } : {}),
          ...(res.hasEmissivePixels !== undefined ? { hasEmissivePixels: res.hasEmissivePixels } : {}),
          width: res.width,
          height: res.height,
          kind: target.kind,
          target: target.name,
        });
      }
      process.stdout.write(
        `[rpgmaker-characters:${target.name}] ${res.slotCount}/8 体 -> ${basename(res.pngPath)} (${res.width}x${res.height}, cell=${res.cellSize[0]}x${res.cellSize[1]})\n`,
      );
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const entry: ExportManifestEntry = {
          name: target.atlas,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(res.pngPath),
          ...(res.normalPngPath ? { normalImage: basename(res.normalPngPath) } : {}),
          ...(res.emissivePngPath ? { emissiveImage: basename(res.emissivePngPath) } : {}),
          ...(res.specularPngPath ? { specularImage: basename(res.specularPngPath) } : {}),
          data: formatManifestDataRel(target.out, res.jsonPath),
          size: [res.width, res.height],
          frameSize: res.cellSize,
          frames: 96,
          fps: 8,
          loop: true,
          tile: false,
          anchor: [Math.floor(res.cellSize[0] / 2), res.cellSize[1]],
        };
        if (target.manifest) {
          const mPath = resolve(target.out, target.manifest);
          mkdirSync(dirname(mPath), { recursive: true });
          writeFileSync(mPath, buildManifestJson([entry], "rpgmaker", target.atlas), "utf8");
          recordWritten(mPath);
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, [entry], { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
          recordWritten(outCode);
        }
      }
      if (strict && res.warnings.length > 0) {
        throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
      }
    } else if (target.kind === "rpgmaker-icons") {
      const res = runRpgMakerIconsJob({
        name: target.atlas,
        outDir: target.out,
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        baseDir: config.baseDir,
        configFilePath: config.configPath,
        entries: target.iconEntries ?? [],
        ...(target.iconSize !== undefined ? { iconSize: target.iconSize } : {}),
        ...(target.basePngPath ? { basePngPath: target.basePngPath } : {}),
        ...(target.allowOverwriteBase ? { allowOverwriteBase: true } : {}),
        ...(target.reserveZero !== undefined ? { reserveZero: target.reserveZero } : {}),
        ...(target.startIndex !== undefined ? { startIndex: target.startIndex } : {}),
        ...(target.scale !== undefined ? { scale: target.scale } : {}),
        ...(target.align ? { align: target.align } : {}),
        ...(target.rpgClip ? { clip: target.rpgClip } : {}),
        allVariants: target.allVariants,
      });
      recordWritten(res.pngPath);
      recordWritten(res.jsonPath);
      recordWritten(res.contactDarkPath);
      recordWritten(res.contactLightPath);
      process.stdout.write(
        `[rpgmaker-icons:${target.name}] ${res.iconCount} アイコン -> ${basename(res.pngPath)} (${res.width}x${res.height}, icon=${res.iconSize}px)\n`,
      );
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const entry: ExportManifestEntry = {
          name: target.atlas,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(res.pngPath),
          data: formatManifestDataRel(target.out, res.jsonPath),
          size: [res.width, res.height],
          frameSize: [res.iconSize, res.iconSize],
          frames: res.rows * 16,
          fps: 1,
          loop: false,
          tile: false,
          anchor: [Math.floor(res.iconSize / 2), Math.floor(res.iconSize / 2)],
        };
        if (target.manifest) {
          const mPath = resolve(target.out, target.manifest);
          mkdirSync(dirname(mPath), { recursive: true });
          writeFileSync(mPath, buildManifestJson([entry], "rpgmaker", target.atlas), "utf8");
          recordWritten(mPath);
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, [entry], { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
          recordWritten(outCode);
        }
      }
      if (strict && res.warnings.length > 0) {
        throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
      }
    } else if (target.kind === "rpgmaker-faces") {
      const res = runRpgMakerFacesJob({
        name: target.atlas,
        outDir: target.out,
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        baseDir: config.baseDir,
        configFilePath: config.configPath,
        entries: target.faceEntries ?? [],
        ...(target.faceSize !== undefined ? { faceSize: target.faceSize } : {}),
        ...(target.scale !== undefined ? { scale: target.scale } : {}),
        ...(target.align ? { align: target.align } : {}),
        ...(target.bgColor ? { bgColor: target.bgColor } : {}),
        ...(target.rpgClip ? { clip: target.rpgClip } : {}),
        allClips: target.allClips,
        allVariants: target.allVariants,
        ...(target.frame !== undefined ? { frame: target.frame } : {}),
      });
      recordWritten(res.pngPath);
      recordWritten(res.jsonPath);
      recordWritten(res.contactDarkPath);
      recordWritten(res.contactLightPath);
      process.stdout.write(
        `[rpgmaker-faces:${target.name}] ${res.slotCount}/8 枠 -> ${basename(res.pngPath)} (${res.width}x${res.height}, face=${res.faceSize}px)\n`,
      );
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const entry: ExportManifestEntry = {
          name: target.atlas,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(res.pngPath),
          data: formatManifestDataRel(target.out, res.jsonPath),
          size: [res.width, res.height],
          frameSize: [res.faceSize, res.faceSize],
          frames: 8,
          fps: 1,
          loop: false,
          tile: false,
          anchor: [Math.floor(res.faceSize / 2), res.faceSize],
        };
        if (target.manifest) {
          const mPath = resolve(target.out, target.manifest);
          mkdirSync(dirname(mPath), { recursive: true });
          writeFileSync(mPath, buildManifestJson([entry], "rpgmaker", target.atlas), "utf8");
          recordWritten(mPath);
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, [entry], { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
          recordWritten(outCode);
        }
      }
      if (strict && res.warnings.length > 0) {
        throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
      }
    } else if (target.kind === "rpgmaker-window") {
      const res = runRpgMakerWindowJob({
        ...(target.windowConfig ?? {}),
        name: target.atlas,
        outDir: target.out,
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        baseDir: config.baseDir,
        configFilePath: config.configPath,
      });
      recordWritten(res.pngPath);
      recordWritten(res.jsonPath);
      recordWritten(res.contactDarkPath);
      recordWritten(res.contactLightPath);
      process.stdout.write(
        `[rpgmaker-window:${target.name}] ${basename(res.pngPath)} (${res.width}x${res.height}, theme=${res.theme}, contrast=${res.normalTextContrast}:1)\n`,
      );
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const entry: ExportManifestEntry = {
          name: target.atlas,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(res.pngPath),
          data: formatManifestDataRel(target.out, res.jsonPath),
          size: [res.width, res.height],
          frameSize: [res.width, res.height],
          frames: 1,
          fps: 1,
          loop: false,
          tile: false,
          anchor: [0, 0],
        };
        if (target.manifest) {
          const mPath = resolve(target.out, target.manifest);
          mkdirSync(dirname(mPath), { recursive: true });
          writeFileSync(mPath, buildManifestJson([entry], "rpgmaker", target.atlas), "utf8");
          recordWritten(mPath);
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, [entry], { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
          recordWritten(outCode);
        }
      }
      if (strict && res.warnings.length > 0) {
        throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
      }
    } else if (target.kind === "rpgmaker-sv-actor") {
      const svAlreadyReserved = Boolean(reservedByTarget.get(target.name)?.some((p) => p.endsWith(".png")));
      const res = runRpgMakerSvActorJob({
        ...(target.svConfig ?? {}),
        name: target.atlas,
        outDir: target.out,
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        baseDir: config.baseDir,
        configFilePath: config.configPath,
        ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
        strict,
        ...(target.svConfig?.allVariants && !svAlreadyReserved
          ? {
              onPlannedOutputs: (planned: readonly string[]) => {
                for (const p of planned) reserveOutput(p, target.name);
              },
            }
          : {}),
      });
      for (const sh of res.sheets) {
        recordWritten(sh.pngPath);
        recordWritten(sh.normalPngPath);
        recordWritten(sh.emissivePngPath);
        recordWritten(sh.specularPngPath);
        recordWritten(sh.jsonPath);
        recordWritten(sh.contactDarkPath);
        recordWritten(sh.contactLightPath);
        recordWritten(sh.hd2dContactPath);
        if (sh.normalPngPath) {
          targetHd2dAssets.push({
            albedo: sh.pngPath,
            normal: sh.normalPngPath,
            ...(sh.emissivePngPath ? { emissive: sh.emissivePngPath } : {}),
            ...(sh.specularPngPath ? { specular: sh.specularPngPath } : {}),
            ...(sh.hasEmissivePixels !== undefined ? { hasEmissivePixels: sh.hasEmissivePixels } : {}),
            width: sh.width,
            height: sh.height,
            kind: target.kind,
            target: target.name,
          });
        }
        process.stdout.write(
          `[rpgmaker-sv-actor:${target.name}] ${basename(sh.pngPath)} (${sh.width}x${sh.height}, cell=${sh.cellSize[0]}x${sh.cellSize[1]}, explicit=${sh.explicitCount}/18)\n`,
        );
      }
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const svEntries: ExportManifestEntry[] = res.sheets.map((sh) => ({
          name: sh.name,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(sh.pngPath),
          ...(sh.normalPngPath ? { normalImage: basename(sh.normalPngPath) } : {}),
          ...(sh.emissivePngPath ? { emissiveImage: basename(sh.emissivePngPath) } : {}),
          ...(sh.specularPngPath ? { specularImage: basename(sh.specularPngPath) } : {}),
          data: formatManifestDataRel(target.out, sh.jsonPath),
          size: [sh.width, sh.height],
          frameSize: sh.cellSize,
          frames: 54,
          fps: 6,
          loop: true,
          tile: false,
          anchor: [Math.floor(sh.cellSize[0] / 2), sh.cellSize[1]],
        }));
        if (target.manifest) {
          const mPath = resolve(target.out, target.manifest);
          mkdirSync(dirname(mPath), { recursive: true });
          writeFileSync(mPath, buildManifestJson(svEntries, "rpgmaker", target.atlas), "utf8");
          recordWritten(mPath);
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, svEntries, { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
          recordWritten(outCode);
        }
      }
      if (strict && res.warnings.length > 0) {
        throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
      }
    } else if (target.kind === "rpgmaker-weapons") {
      const res = runRpgMakerWeaponsJob({
        name: target.atlas,
        outDir: target.out,
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        baseDir: config.baseDir,
        configFilePath: config.configPath,
        entries: target.weaponEntries ?? [],
        ...(target.weaponCellW !== undefined ? { cellW: target.weaponCellW } : {}),
        ...(target.weaponCellH !== undefined ? { cellH: target.weaponCellH } : {}),
        ...(target.scale !== undefined ? { scale: target.scale } : {}),
        ...(target.align ? { align: target.align } : {}),
        ...(target.flipX !== undefined ? { flipX: target.flipX } : {}),
        allVariants: target.allVariants,
        ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
        strict,
      });
      for (const p of res.pages) {
        recordWritten(p.pngPath);
        recordWritten(p.normalPngPath);
        recordWritten(p.emissivePngPath);
        recordWritten(p.specularPngPath);
        recordWritten(p.contactDarkPath);
        recordWritten(p.contactLightPath);
        recordWritten(p.hd2dContactPath);
        if (p.normalPngPath) {
          targetHd2dAssets.push({
            albedo: p.pngPath,
            normal: p.normalPngPath,
            ...(p.emissivePngPath ? { emissive: p.emissivePngPath } : {}),
            ...(p.specularPngPath ? { specular: p.specularPngPath } : {}),
            ...(p.hasEmissivePixels !== undefined ? { hasEmissivePixels: p.hasEmissivePixels } : {}),
            width: p.width,
            height: p.height,
            kind: target.kind,
            target: target.name,
          });
        }
        process.stdout.write(
          `[rpgmaker-weapons:${target.name}] ${basename(p.pngPath)} (${p.width}x${p.height}, ${p.count} 武器)\n`,
        );
      }
      recordWritten(res.jsonPath);
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const wEntries: ExportManifestEntry[] = res.pages.map((p) => ({
          name: basename(p.pngPath, ".png"),
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(p.pngPath),
          ...(p.normalPngPath ? { normalImage: basename(p.normalPngPath) } : {}),
          ...(p.emissivePngPath ? { emissiveImage: basename(p.emissivePngPath) } : {}),
          ...(p.specularPngPath ? { specularImage: basename(p.specularPngPath) } : {}),
          data: formatManifestDataRel(target.out, res.jsonPath),
          size: [p.width, p.height],
          frameSize: res.cellSize,
          frames: 36,
          fps: 8,
          loop: false,
          tile: false,
          anchor: [Math.floor(res.cellSize[0] / 2), Math.floor(res.cellSize[1] / 2)],
        }));
        if (target.manifest) {
          const mPath = resolve(target.out, target.manifest);
          mkdirSync(dirname(mPath), { recursive: true });
          writeFileSync(mPath, buildManifestJson(wEntries, "rpgmaker", target.atlas), "utf8");
          recordWritten(mPath);
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, wEntries, { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
          recordWritten(outCode);
        }
      }
    } else if (target.kind === "rpgmaker-states" || target.kind === "rpgmaker-balloon") {
      const rowKind = target.kind === "rpgmaker-states" ? "states" : "balloon";
      const res = runRpgMakerRowAnimJob({
        kind: rowKind,
        name: target.atlas,
        outDir: target.out,
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        baseDir: config.baseDir,
        configFilePath: config.configPath,
        entries: target.rowAnimEntries ?? [],
        ...(target.rowAnimCellSize !== undefined ? { cellSize: target.rowAnimCellSize } : {}),
        ...(target.minRows !== undefined ? { minRows: target.minRows } : {}),
        ...(target.scale !== undefined ? { scale: target.scale } : {}),
        ...(target.align ? { align: target.align } : {}),
        ...(target.basePngPath ? { basePngPath: target.basePngPath } : {}),
        ...(target.allowOverwriteBase ? { allowOverwriteBase: true } : {}),
        allVariants: target.allVariants,
        strict,
      });
      recordWritten(res.pngPath);
      recordWritten(res.jsonPath);
      recordWritten(res.contactDarkPath);
      recordWritten(res.contactLightPath);
      process.stdout.write(
        `[${target.kind}:${target.name}] ${basename(res.pngPath)} (${res.width}x${res.height}, cell=${res.cellSize}px, ${res.count}/${res.rows} 行)\n`,
      );
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const rowEntry: ExportManifestEntry = {
          name: res.name,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(res.pngPath),
          data: formatManifestDataRel(target.out, res.jsonPath),
          size: [res.width, res.height],
          frameSize: [res.cellSize, res.cellSize],
          frames: res.rows * 8,
          fps: 8,
          loop: true,
          tile: false,
          anchor: [Math.floor(res.cellSize / 2), Math.floor(res.cellSize / 2)],
        };
        if (target.manifest) {
          const mPath = resolve(target.out, target.manifest);
          mkdirSync(dirname(mPath), { recursive: true });
          writeFileSync(mPath, buildManifestJson([rowEntry], "rpgmaker", target.atlas), "utf8");
          recordWritten(mPath);
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, [rowEntry], { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
          recordWritten(outCode);
        }
      }
    } else if (target.kind === "rpgmaker-enemies") {
      const res = runRpgMakerEnemiesJob({
        name: target.atlas,
        outDir: target.out,
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        ...(effScreenWidth !== undefined ? { screenWidth: effScreenWidth } : {}),
        ...(effScreenHeight !== undefined ? { screenHeight: effScreenHeight } : {}),
        baseDir: config.baseDir,
        configFilePath: config.configPath,
        view: target.enemyView ?? "front",
        entries: target.enemyEntries ?? [],
        ...(target.scale !== undefined ? { scale: target.scale } : {}),
        ...(target.targetHeight !== undefined ? { targetHeight: target.targetHeight } : {}),
        ...(target.trim !== undefined ? { trim: target.trim } : {}),
        ...(target.padPx !== undefined ? { padPx: target.padPx } : {}),
        ...(target.flipX !== undefined ? { flipX: target.flipX } : {}),
        ...(target.shadow !== undefined ? { shadow: target.shadow } : {}),
        allVariants: target.allVariants,
        ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
        strict,
      });
      for (const e of res.enemies) {
        recordWritten(e.pngPath);
        recordWritten(e.normalPngPath);
        recordWritten(e.emissivePngPath);
        recordWritten(e.specularPngPath);
        recordWritten(e.hd2dContactPath);
        if (e.normalPngPath) {
          targetHd2dAssets.push({
            albedo: e.pngPath,
            normal: e.normalPngPath,
            ...(e.emissivePngPath ? { emissive: e.emissivePngPath } : {}),
            ...(e.specularPngPath ? { specular: e.specularPngPath } : {}),
            ...(e.hasEmissivePixels !== undefined ? { hasEmissivePixels: e.hasEmissivePixels } : {}),
            width: e.width,
            height: e.height,
            kind: target.kind,
            target: target.name,
          });
        }
      }
      recordWritten(res.jsonPath);
      recordWritten(res.contactDarkPath);
      recordWritten(res.contactLightPath);
      process.stdout.write(
        `[rpgmaker-enemies:${target.name}] ${res.enemies.length} 体 -> ${target.out} (${res.folder})\n`,
      );
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const eEntries: ExportManifestEntry[] = res.enemies.map((e) => ({
          name: e.name,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(e.pngPath),
          ...(e.normalPngPath ? { normalImage: basename(e.normalPngPath) } : {}),
          ...(e.emissivePngPath ? { emissiveImage: basename(e.emissivePngPath) } : {}),
          ...(e.specularPngPath ? { specularImage: basename(e.specularPngPath) } : {}),
          data: formatManifestDataRel(target.out, res.jsonPath),
          size: [e.width, e.height],
          frameSize: [e.width, e.height],
          frames: 1,
          fps: 1,
          loop: false,
          tile: false,
          anchor: [Math.floor(e.width / 2), e.height],
        }));
        if (target.manifest) {
          const mPath = resolve(target.out, target.manifest);
          mkdirSync(dirname(mPath), { recursive: true });
          writeFileSync(mPath, buildManifestJson(eEntries, "rpgmaker", target.atlas), "utf8");
          recordWritten(mPath);
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, eEntries, { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
          recordWritten(outCode);
        }
      }
    } else if (target.kind === "rpgmaker-battleback" && target.battlebackConfig) {
      const res = runRpgMakerBattlebackJob({
        ...target.battlebackConfig,
        name: target.atlas,
        outDir: target.out,
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        ...(effScreenWidth !== undefined ? { screenWidth: effScreenWidth } : {}),
        ...(effScreenHeight !== undefined ? { screenHeight: effScreenHeight } : {}),
        baseDir: config.baseDir,
        configFilePath: config.configPath,
        ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
        strict,
      });
      recordWritten(res.pngPath);
      recordWritten(res.normalPngPath);
      recordWritten(res.emissivePngPath);
      recordWritten(res.specularPngPath);
      recordWritten(res.jsonPath);
      recordWritten(res.contactDarkPath);
      recordWritten(res.contactLightPath);
      recordWritten(res.hd2dContactPath);
      if (res.normalPngPath) {
        targetHd2dAssets.push({
          albedo: res.pngPath,
          normal: res.normalPngPath,
          ...(res.emissivePngPath ? { emissive: res.emissivePngPath } : {}),
          ...(res.specularPngPath ? { specular: res.specularPngPath } : {}),
          ...(res.hasEmissivePixels !== undefined ? { hasEmissivePixels: res.hasEmissivePixels } : {}),
          width: res.width,
          height: res.height,
          kind: target.kind,
          target: target.name,
        });
      }
      process.stdout.write(
        `[rpgmaker-battleback:${target.name}] ${basename(res.pngPath)} (${res.width}x${res.height}, ${res.scale}x, fit=${res.fit}, ${res.folder})\n`,
      );
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const bbEntry: ExportManifestEntry = {
          name: res.name,
          source: relative(config.baseDir, target.battlebackConfig.file).replace(/\\/g, "/"),
          image: basename(res.pngPath),
          ...(res.normalPngPath ? { normalImage: basename(res.normalPngPath) } : {}),
          ...(res.emissivePngPath ? { emissiveImage: basename(res.emissivePngPath) } : {}),
          ...(res.specularPngPath ? { specularImage: basename(res.specularPngPath) } : {}),
          data: formatManifestDataRel(target.out, res.jsonPath),
          size: [res.width, res.height],
          frameSize: [res.width, res.height],
          frames: 1,
          fps: 1,
          loop: false,
          tile: res.fit === "tile",
          anchor: [Math.floor(res.width / 2), Math.floor(res.height / 2)],
        };
        if (target.manifest) {
          const mPath = resolve(target.out, target.manifest);
          mkdirSync(dirname(mPath), { recursive: true });
          writeFileSync(mPath, buildManifestJson([bbEntry], "rpgmaker", target.atlas), "utf8");
          recordWritten(mPath);
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, [bbEntry], { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
          recordWritten(outCode);
        }
      }
    } else if (target.kind === "pack") {
      const res = runPack({
        inputs: target.inputs,
        outDir: target.out,
        atlasName: target.atlas,
        format: target.format,
        dedupe: target.dedupe,
        padding: target.padding,
        powerOfTwo: target.powerOfTwo,
        maxSize: target.maxSize,
        allClips: target.allClips,
        allVariants: target.allVariants,
        manifest: target.manifest,
        codegen: target.codegen,
        codegenOut: target.codegenOut,
        baseDir: config.baseDir,
        ...(target.tileSize ? { rpgTileSize: target.tileSize } : {}),
        ...(target.scale !== undefined ? { rpgScale: target.scale } : {}),
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        onPlannedFiles: (planned) => {
          for (const p of planned) reserveOutput(p, target.name);
        },
      });
      for (const wf of res.writtenFiles) recordWritten(wf);
      if (res.normalPng || res.emissivePng || res.specularPng) {
        targetHd2dAssets.push({
          albedo: res.atlasPng,
          ...(res.normalPng ? { normal: res.normalPng } : {}),
          ...(res.emissivePng ? { emissive: res.emissivePng } : {}),
          ...(res.specularPng ? { specular: res.specularPng } : {}),
          ...(res.hasEmissivePixels !== undefined ? { hasEmissivePixels: res.hasEmissivePixels } : {}),
          width: res.width,
          height: res.height,
          kind: target.kind,
          target: target.name,
        });
      }
      process.stdout.write(
        `[pack:${target.name}] ${res.assetCount} 素材 -> ${basename(res.atlasPng)} (${res.width}x${res.height}, ${res.uniqueFrames}/${res.totalFrames}F)\n`,
      );
    } else {
      const res = runExportTarget(
        target,
        config.baseDir,
        strict,
        (planned) => {
          for (const p of planned) reserveOutput(p, target.name);
        },
        { ...(effReportDir ? { reportDir: effReportDir } : {}), noContact: effNoContact },
      );
      for (const wf of res.writtenFiles) recordWritten(wf);
      targetHd2dAssets.push(...res.hd2dAssets);
      process.stdout.write(`[export:${target.name}] ${res.count} 素材 -> ${target.out} (${target.format})\n`);
    }

    if (targetHd2dAssets.length > 0) {
      hd2dAssetsByTarget.set(target.name, targetHd2dAssets);
    }

    if (targetCacheEnabled && cache) {
      const outputSet = new Set<string>([...(reservedByTarget.get(target.name) ?? []), ...targetWrittenFiles]);
      if (mzDbPath && existsSync(mzDbPath)) outputSet.add(resolve(mzDbPath));
      const hashedOutputs: Record<string, string> = {};
      let allHashed = true;
      for (const absOut of [...outputSet].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
        if (normalizeBuildPathKey(absOut) === cacheKey) continue;
        const h = sha256File(absOut);
        if (!h) {
          allHashed = false;
          break;
        }
        hashedOutputs[absOut] = h;
      }
      if (allHashed && Object.keys(hashedOutputs).length > 0) {
        cache.targets[target.name] = {
          inputHash,
          outputs: hashedOutputs,
          hd2dAssets: targetHd2dAssets,
        };
        cacheDirty = true;
      }
    }
  }

  if (config.hd2dManifest) {
    const activeNames = new Set(active.map((t) => t.name));
    const allConfigTargetNames = new Set(config.targets.map((t) => t.name));
    const manifestRes = buildAndWriteHd2dManifest(
      config.hd2dManifest,
      hd2dAssetsByTarget,
      activeNames,
      allConfigTargetNames,
      targetFilters.size > 0,
      cache,
    );
    process.stdout.write(
      `[hd2dManifest] ${config.hd2dManifest.out} (${manifestRes.count} 素材${manifestRes.changed ? "" : "・変更なし"})\n`,
    );
  }
  } finally {
    if (cache && (cacheDirty || opts.cleanCache)) {
      saveBuildCache(cachePath, cache);
    }
  }
  process.stdout.write(
    `ビルド完了 (${Date.now() - t0}ms${cachedCount > 0 ? `、キャッシュヒット ${cachedCount}/${active.length}` : ""})\n`,
  );
}

export async function cmdBuild(args: string[]): Promise<number> {
  let configPath = "pxgraph.config.json";
  const targetFilters = new Set<string>();
  let strict = false;
  let watchMode = false;
  let noCache = false;
  let cleanCache = false;
  let cliReportDir: string | undefined;
  let cliNoContact = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--target") {
      const t = args[++i];
      if (!t || t.startsWith("-")) {
        process.stderr.write("ERROR [E_CLI] --target: ターゲット名を指定してください。\n  修正方法: --target sprites\n");
        return 1;
      }
      targetFilters.add(t);
    } else if (a === "--report-dir") {
      const r = args[++i];
      if (!r || r.startsWith("-")) {
        process.stderr.write("ERROR [E_CLI] --report-dir: 確認シート・メタ JSON の分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir assets/pxgraph/reports\n");
        return 1;
      }
      cliReportDir = r;
    } else if (a === "--no-contact") cliNoContact = true;
    else if (a === "--strict") strict = true;
    else if (a === "--watch") watchMode = true;
    else if (a === "--no-cache") noCache = true;
    else if (a === "--clean-cache") cleanCache = true;
    else if (a.startsWith("-")) {
      process.stderr.write(
        `ERROR [E_CLI] build: 未知のオプション "${a}" です。\n  修正方法: pxgraph build [pxgraph.config.json] [--target <name>] [--report-dir <dir>] [--no-contact] [--strict] [--watch] [--no-cache] [--clean-cache]\n`,
      );
      return 1;
    } else {
      configPath = a;
    }
  }

  let config: BuildConfig;
  const buildOpts: ExecuteBuildOptions = {
    noCache,
    cleanCache,
    ...(cliReportDir ? { reportDir: cliReportDir } : {}),
    ...(cliNoContact ? { noContact: true } : {}),
  };
  try {
    config = parseBuildConfig(configPath);
    executeBuild(config, targetFilters, strict, buildOpts);
  } catch (err) {
    process.stderr.write(`ERROR [E_BUILD] build: ${err instanceof Error ? err.message : String(err)}\n  修正方法: pxgraph.config.json の内容と入力パスを確認する。\n`);
    return 1;
  }

  if (!watchMode) return 0;

  process.stdout.write("監視モード開始（Ctrl+C で終了）...\n");
  const collectSubDirs = (rootDir: string, out: Set<string>): void => {
    out.add(rootDir);
    try {
      for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules") {
          collectSubDirs(join(rootDir, entry.name), out);
        }
      }
    } catch {
      // ignore unreadable dirs
    }
  };

  let watchedDirs = new Set<string>();
  let explicitInputFiles = new Set<string>();
  let outputDirs = new Set<string>();
  let generatedFiles = new Set<string>();
  const watcherMap = new Map<string, FSWatcher>();

  const computeWatchState = (cfg: BuildConfig) => {
    const dirs = new Set<string>([dirname(cfg.configPath)]);
      const inputs = new Set<string>([normalizeBuildPathKey(cfg.configPath)]);
    const outDirs = new Set<string>();
    const genFiles = new Set<string>();
    if (cfg.reportDir) outDirs.add(resolve(cfg.reportDir));
    if (cliReportDir) outDirs.add(resolve(cliReportDir));
    if (cfg.hd2dManifest) genFiles.add(normalizeBuildPathKey(cfg.hd2dManifest.out));
    for (const t of cfg.targets) {
      outDirs.add(resolve(t.out));
      if (t.reportDir) outDirs.add(resolve(t.reportDir));
      if (t.manifest) genFiles.add(normalizeBuildPathKey(resolve(t.out, t.manifest)));
      if (t.codegen) {
        const cgPath = t.codegenOut
          ? resolve(t.out, t.codegenOut)
          : join(t.out, defaultCodegenFileName(t.codegen, t.kind === "export" ? undefined : t.atlas));
        genFiles.add(normalizeBuildPathKey(cgPath));
      }
      if (t.patchMzProject) {
        genFiles.add(normalizeBuildPathKey(join(resolve(t.patchMzProject), "data", "Tilesets.json")));
      }
      const paths = collectTargetInputs(t);
      const entryFiles: string[] = [];
      for (const inp of paths) {
        const absInp = resolve(inp);
        if (existsSync(absInp)) {
          if (statSync(absInp).isDirectory()) {
            collectSubDirs(absInp, dirs);
            try {
              entryFiles.push(...expandGraphPaths([absInp]));
            } catch {
              // ignore unreadable dir
            }
          } else {
            inputs.add(normalizeBuildPathKey(absInp));
            dirs.add(dirname(absInp));
            entryFiles.push(absInp);
          }
        } else {
          const parent = nearestExistingDir(absInp);
          if (parent) dirs.add(parent);
        }
      }
      // extends / style / image.load / scene サブグラフ等の推移的依存もすべて監視対象へ登録する
      for (const dep of collectTransitiveFileDeps(entryFiles)) {
        inputs.add(normalizeBuildPathKey(dep));
        const watchDir = nearestExistingDir(dep);
        if (watchDir) dirs.add(watchDir);
      }
    }
    watchedDirs = dirs;
    explicitInputFiles = inputs;
    outputDirs = outDirs;
    generatedFiles = genFiles;
  };

  const isGeneratedOutputEvent = (dir: string, fileName: string): boolean => {
    const full = resolve(dir, fileName);
    const fullKey = normalizeBuildPathKey(full);
    if (generatedFiles.has(fullKey)) return true;
    if (explicitInputFiles.has(fullKey)) return false;
    const lower = fileName.toLowerCase();
    if (
      lower.endsWith(".rpgmaker.json") ||
      lower.endsWith(".iconset.json") ||
      lower.endsWith(".faces.json") ||
      lower.endsWith(".window.json") ||
      lower.endsWith(".sv_actor.json") ||
      lower.endsWith(".tileset.json") ||
      lower.endsWith(".weapons.json") ||
      lower.endsWith(".states.json") ||
      lower.endsWith(".balloon.json") ||
      lower.endsWith(".enemies.json") ||
      lower.endsWith(".battleback.json") ||
      lower.endsWith(".image.json") ||
      lower === BUILD_CACHE_FILENAME ||
      lower.includes(".pxtmp.") ||
      lower.includes(".sim.contact") ||
      lower.endsWith(".hd2d.contact.png") ||
      lower.endsWith(".contact.png") ||
      lower.endsWith(".contact.light.png") ||
      lower.endsWith(".manifest.json")
    ) {
      return true;
    }
    if (!lower.endsWith(".px.json")) {
      for (const od of outputDirs) {
        if (full === od || full.startsWith(`${od}/`) || full.startsWith(`${od}\\`)) {
          return true;
        }
      }
    }
    return false;
  };

  let timer: NodeJS.Timeout | undefined;
  let building = false;
  let pendingRebuild = false;

  const syncWatchers = () => {
    for (const [d, w] of watcherMap) {
      if (!watchedDirs.has(d)) {
        w.close();
        watcherMap.delete(d);
      }
    }
    for (const d of watchedDirs) {
      if (watcherMap.has(d)) continue;
      try {
        const w = watch(d, (_ev, name) => {
          if (!name) return;
          if (isGeneratedOutputEvent(d, name)) return;
          const lower = name.toLowerCase();
          if (
            explicitInputFiles.has(normalizeBuildPathKey(resolve(d, name))) ||
            lower.endsWith(".px.json") ||
            lower.endsWith(".json") ||
            lower.endsWith(".png")
          ) {
            trigger();
          }
        });
        watcherMap.set(d, w);
      } catch {
        // ignore
      }
    }
  };

  const runQueuedBuild = () => {
    if (building) {
      pendingRebuild = true;
      return;
    }
    building = true;
    pendingRebuild = false;
    try {
      config = parseBuildConfig(configPath);
      computeWatchState(config);
      syncWatchers();
      executeBuild(config, targetFilters, strict, {
        noCache,
        ...(cliReportDir ? { reportDir: cliReportDir } : {}),
        ...(cliNoContact ? { noContact: true } : {}),
      });
    } catch (err) {
      process.stderr.write(
        `ERROR [E_BUILD] build (--watch): ${err instanceof Error ? err.message : String(err)}\n  修正方法: pxgraph.config.json と変更したグラフファイルを確認する。\n`,
      );
    } finally {
      building = false;
      if (pendingRebuild) {
        pendingRebuild = false;
        timer = setTimeout(runQueuedBuild, 80);
      }
    }
  };

  const trigger = () => {
    if (building) {
      pendingRebuild = true;
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(runQueuedBuild, 80);
  };

  computeWatchState(config);
  syncWatchers();

  await new Promise<void>((done) => {
    const stop = () => {
      clearTimeout(timer);
      for (const w of watcherMap.values()) w.close();
      watcherMap.clear();
      done();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return 0;
}
