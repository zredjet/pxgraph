// `pxgraph build [pxgraph.config.json]` — プロジェクト設定による一括アセットビルド（Phase 4）。
// 複数の export / pack ターゲットを一括実行し、--watch でファイル変更を検知して自動再ビルドする。

import {
  RPGMAKER_ICON_SIZES,
  RPGMAKER_SHEET_KINDS,
  RPGMAKER_TILE_SIZES,
  VALID_DIRECTIONS,
  compileGraphText,
  isLookPreset,
  isRpgMakerIconSize,
  isRpgMakerSheetKind,
  isRpgMakerTileSize,
  packSheet,
  parseJson,
  parseRpgMakerHexColor,
  renderGraph,
  resolveRpgMakerChar8FileName,
  validateRpgMakerFileStem,
  type Direction4,
  type ImageLoader,
  type JsonObject,
  type JsonValue,
  type LookPreset,
  type PixelBuffer,
  type RpgMakerCellAlign,
  type RpgMakerIconSize,
  type RpgMakerObjectAnimation,
  type RpgMakerSheetKind,
  type RpgMakerSvMotionName,
  type RpgMakerTileSize,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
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

interface BuildTarget {
  name: string;
  kind:
    | "export"
    | "pack"
    | "rpgmaker-tileset"
    | "rpgmaker-characters"
    | "rpgmaker-icons"
    | "rpgmaker-faces"
    | "rpgmaker-window"
    | "rpgmaker-sv-actor";
  inputs: string[];
  out: string;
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
}

interface BuildConfig {
  configPath: string;
  baseDir: string;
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
  const abs = resolve(p);
  return process.platform === "darwin" || process.platform === "win32" ? abs.toLowerCase() : abs;
}

function collectTargetInputs(t: BuildTarget): string[] {
  if (t.kind === "rpgmaker-tileset" && t.sheets) return collectRpgMakerTilesetInputPaths(t.sheets);
  if (t.kind === "rpgmaker-characters" && t.charEntries) return collectRpgMakerCharInputPaths(t.charEntries);
  if (t.kind === "rpgmaker-icons" && t.iconEntries) {
    return collectRpgMakerIconInputPaths({ entries: t.iconEntries, ...(t.basePngPath ? { basePngPath: t.basePngPath } : {}) });
  }
  if (t.kind === "rpgmaker-faces" && t.faceEntries) return collectRpgMakerFaceInputPaths(t.faceEntries);
  if (t.kind === "rpgmaker-window" && t.windowConfig) return collectRpgMakerWindowInputPaths(t.windowConfig);
  if (t.kind === "rpgmaker-sv-actor" && t.svConfig) return collectRpgMakerSvActorInputPaths(t.svConfig);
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
  const targets: BuildTarget[] = root.targets.map((raw, idx) => {
    if (!isObj(raw)) throw new Error(`targets[${idx}] はオブジェクトで書きます。`);
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : `target-${idx + 1}`;
    let kind: BuildTarget["kind"] = "export";
    if (raw.kind !== undefined) {
      if (
        raw.kind !== "pack" &&
        raw.kind !== "export" &&
        raw.kind !== "rpgmaker-tileset" &&
        raw.kind !== "rpgmaker-characters" &&
        raw.kind !== "rpgmaker-icons" &&
        raw.kind !== "rpgmaker-faces" &&
        raw.kind !== "rpgmaker-window" &&
        raw.kind !== "rpgmaker-sv-actor"
      ) {
        throw new Error(
          `targets[${idx}].kind "${String(raw.kind)}" は無効です（export / pack / rpgmaker-tileset / rpgmaker-characters / rpgmaker-icons / rpgmaker-faces / rpgmaker-window / rpgmaker-sv-actor のいずれかを指定してください）。`,
        );
      }
      kind = raw.kind;
    }
    if (typeof raw.out !== "string" || !raw.out.trim()) {
      throw new Error(`targets[${idx}].out に出力フォルダを書いてください。`);
    }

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
        sheets[up] = parseRpgMakerSheetEntries(sv, baseDir, `targets[${idx}].sheets.${sk}`, up);
      }
      if (Object.keys(sheets).length === 0) {
        throw new Error(`targets[${idx}].sheets に 1 つ以上のシート定義を書いてください。`);
      }
      tileSize = tileSize ?? 48;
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
        allVariants: allVariantsFlag,
        ...(lookVal ? { lookOverride: lookVal } : {}),
      };
    } else {
      if (!Array.isArray(raw.inputs) || raw.inputs.length === 0 || !raw.inputs.every((x): x is string => typeof x === "string")) {
        throw new Error(`targets[${idx}].inputs にはパスの配列を書いてください。`);
      }
      inputs = raw.inputs.map((p) => resolve(baseDir, p));
    }

    const isRpgKind =
      kind === "rpgmaker-tileset" ||
      kind === "rpgmaker-characters" ||
      kind === "rpgmaker-icons" ||
      kind === "rpgmaker-faces" ||
      kind === "rpgmaker-window" ||
      kind === "rpgmaker-sv-actor";
    const fmt = typeof raw.format === "string" && (EXPORT_FORMATS as readonly string[]).includes(raw.format)
      ? (raw.format as ExportFormat)
      : kind === "pack"
        ? "texturepacker"
        : isRpgKind
          ? "rpgmaker"
          : "sheet";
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
    const defaultAtlas = kind === "rpgmaker-icons" ? "IconSet" : kind === "rpgmaker-window" ? "Window" : name;
    return {
      name,
      kind,
      inputs,
      out: resolve(baseDir, raw.out),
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
    };
  });

  return { configPath: abs, baseDir, targets };
}

function runExportTarget(target: BuildTarget, baseDir: string, strict: boolean): { count: number; warnings: number } {
  const files = expandGraphPaths(target.inputs);
  const entries: ExportManifestEntry[] = [];
  const emittedFiles = new Set<string>();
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
          clips.push({ name: cName, from, to: allFrames.length - 1, fps: cDef.fps, loop: cDef.loop });
        }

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
        };
        const res = writeEngineExport(sheet, target.out, target.format);
        for (const f of res.files) {
          if (emittedFiles.has(f)) {
            throw new Error(`ターゲット "${target.name}" で出力ファイル "${f}" が別素材と衝突しました（入力名やプレフィックスを確認してください）。`);
          }
          emittedFiles.add(f);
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
        };
        const res = writeEngineExport(sheet, target.out, target.format);
        for (const f of res.files) {
          if (emittedFiles.has(f)) {
            throw new Error(`ターゲット "${target.name}" で出力ファイル "${f}" が別素材と衝突しました（入力名やプレフィックスを確認してください）。`);
          }
          emittedFiles.add(f);
        }
        if (res.warnings) warnings += res.warnings.length;
        entries.push(res.entry);

        // Phase 10: モジュラースロット分割書き出し（pxgraph.config.json の splitSlots: true）
        if (target.splitSlots && r.slots && r.slots.length > 0) {
          const slotsDir = join(target.out, "slots");
          mkdirSync(slotsDir, { recursive: true });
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
            writeFileSync(join(slotsDir, sFile), encodePng(packedS.buffer.width, packedS.buffer.height, packedS.buffer.rgba));
            const item: (typeof slotList)[number] = { name: sl.name, z: sl.z, sheet: `slots/${sFile}` };
            if (sl.normalFrames) {
              const pn = packSheet(sl.normalFrames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
              const nFile = `${assetName}_${sl.name}.normal.png`;
              writeFileSync(join(slotsDir, nFile), encodePng(pn.buffer.width, pn.buffer.height, pn.buffer.rgba));
              item.normal = `slots/${nFile}`;
            }
            if (sl.emissiveFrames) {
              const pe = packSheet(sl.emissiveFrames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
              const eFile = `${assetName}_${sl.name}.emissive.png`;
              writeFileSync(join(slotsDir, eFile), encodePng(pe.buffer.width, pe.buffer.height, pe.buffer.rgba));
              item.emissive = `slots/${eFile}`;
            }
            if (sl.specularFrames) {
              const ps = packSheet(sl.specularFrames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
              const spFile = `${assetName}_${sl.name}.specular.png`;
              writeFileSync(join(slotsDir, spFile), encodePng(ps.buffer.width, ps.buffer.height, ps.buffer.rgba));
              item.specular = `slots/${spFile}`;
            }
            slotList.push(item);
          }
          writeFileSync(
            join(target.out, `${assetName}.slots.json`),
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
        }

        // Phase 10: パララックス多層レイヤー書き出し（pxgraph.config.json の exportParallax: true）
        if (target.exportParallax && r.parallaxLayers && r.parallaxLayers.length > 0) {
          const layersDir = join(target.out, "layers");
          mkdirSync(layersDir, { recursive: true });
          const manifestLayers: Array<{ index: number; name: string; speed: number; file: string }> = [];
          for (let li = 0; li < r.parallaxLayers.length; li++) {
            const pl = r.parallaxLayers[li]!;
            const packedL = packSheet(pl.frames, 0, 0, r.sheet.scale);
            const fName = `${assetName}_${String(li).padStart(2, "0")}_${pl.name}.png`;
            writeFileSync(join(layersDir, fName), encodePng(packedL.buffer.width, packedL.buffer.height, packedL.buffer.rgba));
            manifestLayers.push({ index: li, name: pl.name, speed: pl.speed, file: `layers/${fName}` });
          }
          writeFileSync(
            join(target.out, `${assetName}.parallax.json`),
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
        }
      }
    }
  }

  if (target.manifest) {
    const mPath = resolve(target.out, target.manifest);
    mkdirSync(dirname(mPath), { recursive: true });
    writeFileSync(mPath, buildManifestJson(entries, target.format), "utf8");
  }
  if (target.codegen) {
    const gd = findGodotProject(target.out);
    const code = generateCatalogCode(target.codegen, entries, { format: target.format, resDir: gd?.resDir ?? null });
    const outPath = target.codegenOut
      ? resolve(target.out, target.codegenOut)
      : join(target.out, defaultCodegenFileName(target.codegen));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, code, "utf8");
  }
  if (strict && warnings > 0) {
    throw new Error(`ターゲット "${target.name}" で警告 ${warnings} 件が発生しました（--strict）。`);
  }
  return { count: entries.length, warnings };
}

function executeBuild(config: BuildConfig, targetFilters: ReadonlySet<string>, strict: boolean): void {
  const t0 = Date.now();
  const active =
    targetFilters.size > 0 ? config.targets.filter((t) => targetFilters.has(t.name)) : config.targets;
  if (active.length === 0) {
    throw new Error(`指定されたターゲット（${[...targetFilters].join(", ")}）が見つかりません。`);
  }

  // 全アクティブターゲットの入力・設定・予約出力パスを書き込み前に横断検査し、設定上書きやターゲット間衝突を防止
  const protectedInputKeys = new Set<string>([normalizeBuildPathKey(config.configPath)]);
  for (const t of active) {
    for (const inp of collectTargetInputs(t)) {
      protectedInputKeys.add(normalizeBuildPathKey(inp));
    }
  }
  const reservedOutputs = new Map<string, string>();
  const reserveOutput = (absPath: string, owner: string): void => {
    const key = normalizeBuildPathKey(absPath);
    if (protectedInputKeys.has(key)) {
      throw new Error(
        `ターゲット "${owner}": 出力ファイル "${resolve(absPath)}" が設定ファイルまたは入力ファイルと同一パスになるため上書きを拒否しました。`,
      );
    }
    const prev = reservedOutputs.get(key);
    if (prev) {
      throw new Error(
        `出力ファイル "${resolve(absPath)}" が複数ターゲット（"${prev}" と "${owner}"）または manifest/codegen 間で衝突しています。atlas 名または out フォルダを分けてください。`,
      );
    }
    reservedOutputs.set(key, owner);
  };

  for (const t of active) {
    if (t.manifest) {
      reserveOutput(resolve(t.out, t.manifest), `${t.name}:manifest`);
    }
    if (t.codegen) {
      const cgPath = t.codegenOut
        ? resolve(t.out, t.codegenOut)
        : join(t.out, defaultCodegenFileName(t.codegen, t.kind === "export" ? undefined : t.atlas));
      reserveOutput(cgPath, `${t.name}:codegen`);
    }
    if (t.kind === "rpgmaker-window") {
      const stem = validateRpgMakerFileStem(t.atlas || "Window", `targets[${t.name}].atlas`);
      for (const f of [`${stem}.png`, `${stem}.window.json`, `${stem}.contact.png`, `${stem}.contact.light.png`]) {
        reserveOutput(join(t.out, f), t.name);
      }
    } else if (t.kind === "rpgmaker-icons") {
      const stem = validateRpgMakerFileStem(t.atlas || "IconSet", `targets[${t.name}].atlas`);
      for (const f of [`${stem}.png`, `${stem}.iconset.json`, `${stem}.contact.png`, `${stem}.contact.light.png`]) {
        reserveOutput(join(t.out, f), t.name);
      }
    } else if (t.kind === "rpgmaker-faces") {
      const stem = validateRpgMakerFileStem(t.atlas || "Faces", `targets[${t.name}].atlas`);
      for (const f of [`${stem}.png`, `${stem}.faces.json`, `${stem}.contact.png`, `${stem}.contact.light.png`]) {
        reserveOutput(join(t.out, f), t.name);
      }
    } else if (t.kind === "rpgmaker-characters") {
      const pngName = resolveRpgMakerChar8FileName(t.atlas || "Actors", Boolean(t.rpgObject));
      const baseStem = pngName.replace(/^!/, "").replace(/\.png$/i, "");
      for (const f of [pngName, `${baseStem}.rpgmaker.json`, `${baseStem}.sim.contact.png`, `${baseStem}.sim.contact.light.png`]) {
        reserveOutput(join(t.out, f), t.name);
      }
    } else if (t.kind === "rpgmaker-sv-actor") {
      const stem = validateRpgMakerFileStem(
        t.atlas || (t.svConfig?.file ? stripExt(t.svConfig.file) : "Actor1_1"),
        `targets[${t.name}].atlas`,
      );
      if (!t.svConfig?.allVariants) {
        for (const f of [`${stem}.png`, `${stem}.sv_actor.json`, `${stem}.contact.png`, `${stem}.contact.light.png`]) {
          reserveOutput(join(t.out, f), t.name);
        }
      }
    }
  }

  for (const target of active) {
    if (target.kind === "rpgmaker-tileset") {
      const res = runRpgMakerTilesetJob({
        name: target.atlas,
        outDir: target.out,
        tileSize: target.tileSize ?? 48,
        ...(target.scale !== undefined ? { defaultScale: target.scale } : {}),
        defaultAllVariants: target.allVariants,
        baseDir: config.baseDir,
        sheets: target.sheets ?? {},
      });
      for (const s of res.sheets) {
        process.stdout.write(
          `[rpgmaker-tileset:${target.name}] ${s.sheet} -> ${basename(s.png)} (${s.width}x${s.height}, ${res.tileSize}px, ${s.slots} スロット, seam=${s.seamIssues})\n`,
        );
        for (const w of s.warnings) {
          process.stdout.write(`  WARN: ${w}\n`);
        }
      }
      if (target.manifest || target.codegen) {
        const tsEntries: ExportManifestEntry[] = res.sheets.map((s) => ({
          name: `${target.atlas}_${s.sheet}`,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(s.png),
          data: basename(s.json),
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
        baseDir: config.baseDir,
        configFilePath: config.configPath,
        entries: target.charEntries ?? [],
        ...(target.rpgObject ? { object: true } : {}),
        ...(target.rpgObjectAnimation ? { objectAnimation: target.rpgObjectAnimation } : {}),
        ...(target.tileSize !== undefined ? { tileSize: target.tileSize } : {}),
        ...(target.scale !== undefined ? { scale: target.scale } : {}),
        ...(target.rpgClip ? { clip: target.rpgClip } : {}),
        allVariants: target.allVariants,
      });
      process.stdout.write(
        `[rpgmaker-characters:${target.name}] ${res.slotCount}/8 体 -> ${basename(res.pngPath)} (${res.width}x${res.height}, cell=${res.cellSize[0]}x${res.cellSize[1]})\n`,
      );
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const entry: ExportManifestEntry = {
          name: target.atlas,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(res.pngPath),
          data: basename(res.jsonPath),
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
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, [entry], { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
        }
      }
      if (strict && res.warnings.length > 0) {
        throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
      }
    } else if (target.kind === "rpgmaker-icons") {
      const res = runRpgMakerIconsJob({
        name: target.atlas,
        outDir: target.out,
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
      process.stdout.write(
        `[rpgmaker-icons:${target.name}] ${res.iconCount} アイコン -> ${basename(res.pngPath)} (${res.width}x${res.height}, icon=${res.iconSize}px)\n`,
      );
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const entry: ExportManifestEntry = {
          name: target.atlas,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(res.pngPath),
          data: basename(res.jsonPath),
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
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, [entry], { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
        }
      }
      if (strict && res.warnings.length > 0) {
        throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
      }
    } else if (target.kind === "rpgmaker-faces") {
      const res = runRpgMakerFacesJob({
        name: target.atlas,
        outDir: target.out,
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
      process.stdout.write(
        `[rpgmaker-faces:${target.name}] ${res.slotCount}/8 枠 -> ${basename(res.pngPath)} (${res.width}x${res.height}, face=${res.faceSize}px)\n`,
      );
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const entry: ExportManifestEntry = {
          name: target.atlas,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(res.pngPath),
          data: basename(res.jsonPath),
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
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, [entry], { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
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
        baseDir: config.baseDir,
        configFilePath: config.configPath,
      });
      process.stdout.write(
        `[rpgmaker-window:${target.name}] ${basename(res.pngPath)} (${res.width}x${res.height}, theme=${res.theme}, contrast=${res.normalTextContrast}:1)\n`,
      );
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
      if (target.manifest || target.codegen) {
        const entry: ExportManifestEntry = {
          name: target.atlas,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(res.pngPath),
          data: basename(res.jsonPath),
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
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, [entry], { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
        }
      }
      if (strict && res.warnings.length > 0) {
        throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
      }
    } else if (target.kind === "rpgmaker-sv-actor") {
      const res = runRpgMakerSvActorJob({
        ...(target.svConfig ?? {}),
        name: target.atlas,
        outDir: target.out,
        baseDir: config.baseDir,
        configFilePath: config.configPath,
      });
      if (target.svConfig?.allVariants) {
        for (const sh of res.sheets) {
          for (const p of [sh.pngPath, sh.jsonPath, sh.contactDarkPath, sh.contactLightPath]) {
            reserveOutput(p, target.name);
          }
        }
      }
      for (const sh of res.sheets) {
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
          data: basename(sh.jsonPath),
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
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, svEntries, { format: "rpgmaker", atlas: target.atlas, resDir: gd?.resDir ?? null });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
        }
      }
      if (strict && res.warnings.length > 0) {
        throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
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
      });
      process.stdout.write(
        `[pack:${target.name}] ${res.assetCount} 素材 -> ${basename(res.atlasPng)} (${res.width}x${res.height}, ${res.uniqueFrames}/${res.totalFrames}F)\n`,
      );
    } else {
      const res = runExportTarget(target, config.baseDir, strict);
      process.stdout.write(`[export:${target.name}] ${res.count} 素材 -> ${target.out} (${target.format})\n`);
    }
  }
  process.stdout.write(`ビルド完了 (${Date.now() - t0}ms)\n`);
}

export async function cmdBuild(args: string[]): Promise<number> {
  let configPath = "pxgraph.config.json";
  const targetFilters = new Set<string>();
  let strict = false;
  let watchMode = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--target") {
      const t = args[++i];
      if (t) targetFilters.add(t);
    } else if (a === "--strict") strict = true;
    else if (a === "--watch") watchMode = true;
    else if (!a.startsWith("-")) configPath = a;
  }

  let config: BuildConfig;
  try {
    config = parseBuildConfig(configPath);
    executeBuild(config, targetFilters, strict);
  } catch (err) {
    process.stderr.write(`ERROR [E_BUILD] build: ${err instanceof Error ? err.message : String(err)}\n  直し方: pxgraph.config.json の内容と入力パスを確認する。\n`);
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
    for (const t of cfg.targets) {
      outDirs.add(resolve(t.out));
      if (t.manifest) genFiles.add(normalizeBuildPathKey(resolve(t.out, t.manifest)));
      if (t.codegen) {
        const cgPath = t.codegenOut
          ? resolve(t.out, t.codegenOut)
          : join(t.out, defaultCodegenFileName(t.codegen, t.kind === "export" ? undefined : t.atlas));
        genFiles.add(normalizeBuildPathKey(cgPath));
      }
      const paths = collectTargetInputs(t);
      for (const inp of paths) {
        if (existsSync(inp)) {
          const absInp = resolve(inp);
          if (statSync(absInp).isDirectory()) {
            collectSubDirs(absInp, dirs);
          } else {
            inputs.add(normalizeBuildPathKey(absInp));
            dirs.add(dirname(absInp));
          }
        }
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
      lower.includes(".sim.contact") ||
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
      executeBuild(config, targetFilters, strict);
    } catch (err) {
      process.stderr.write(
        `ERROR [E_BUILD] build (--watch): ${err instanceof Error ? err.message : String(err)}\n  直し方: pxgraph.config.json と変更したグラフファイルを確認する。\n`,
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
