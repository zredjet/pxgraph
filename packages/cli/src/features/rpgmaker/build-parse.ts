// `pxgraph build` の RPG ツクール MZ 11 ターゲット種別の設定パース＆入力収集。

import {
  RPGMAKER_ICON_SIZES,
  RPGMAKER_SHEET_KINDS,
  VALID_DIRECTIONS,
  isLookPreset,
  isRpgMakerIconSize,
  isRpgMakerSheetKind,
  isSceneLightingPreset,
  parseRpgMakerHexColor,
  type Direction4,
  type JsonObject,
  type JsonValue,
  type LookPreset,
  type RpgMakerBattlebackFit,
  type RpgMakerBattlebackLayer,
  type RpgMakerCellAlign,
  type RpgMakerEnemyView,
  type RpgMakerIconSize,
  type RpgMakerSheetKind,
  type RpgMakerSvMotionName,
  type RpgMakerTileSize,
  type SceneLightingPreset,
} from "@pxgraph/core";
import { resolve } from "node:path";
import type { BuildTarget, RpgMakerBuildTargetKind } from "../../build-types";
import {
  collectRpgMakerCharInputPaths,
  collectRpgMakerFaceInputPaths,
  collectRpgMakerIconInputPaths,
  parseRpgMakerCharEntries,
  parseRpgMakerFaceEntries,
  parseRpgMakerIconEntries,
} from "./sheets";
import {
  collectRpgMakerSvActorInputPaths,
  collectRpgMakerWindowInputPaths,
  parseRpgMakerSvActorMotionsObj,
  parseRpgMakerSvCellSizeJson,
  parseRpgMakerWindowConfigObj,
  type RpgMakerSvMotionOverrideConfig,
} from "./tier3";
import {
  collectBattlebackInputPaths,
  collectRpgMakerEnemyInputPaths,
  collectRpgMakerRowAnimInputPaths,
  collectRpgMakerWeaponInputPaths,
  parseRpgMakerEnemyEntries,
  parseRpgMakerRowAnimEntries,
  parseRpgMakerWeaponEntries,
} from "./tier4";
import { collectRpgMakerTilesetInputPaths, parseRpgMakerSheetEntries, type RpgMakerTilesetConfigEntry } from "./tiles";

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export interface ParsedRpgMakerTargetFields {
  tileSize?: RpgMakerTileSize;
  sheets?: Partial<Record<RpgMakerSheetKind, readonly RpgMakerTilesetConfigEntry[]>>;
  charEntries?: BuildTarget["charEntries"];
  iconEntries?: BuildTarget["iconEntries"];
  iconSize?: RpgMakerIconSize;
  basePngPath?: string;
  allowOverwriteBase?: boolean;
  reserveZero?: boolean;
  startIndex?: number;
  faceEntries?: BuildTarget["faceEntries"];
  faceSize?: number;
  bgColor?: string;
  frame?: number;
  windowConfig?: BuildTarget["windowConfig"];
  svConfig?: BuildTarget["svConfig"];
  tilesetJson?: boolean;
  tilesetId?: number;
  tilesetMode?: 0 | 1;
  tilesetNote?: string;
  patchMzProject?: string;
  initMzDb?: boolean;
  weaponEntries?: BuildTarget["weaponEntries"];
  weaponCellW?: number;
  weaponCellH?: number;
  flipX?: boolean;
  rowAnimEntries?: BuildTarget["rowAnimEntries"];
  rowAnimCellSize?: number;
  minRows?: number;
  enemyEntries?: BuildTarget["enemyEntries"];
  enemyView?: RpgMakerEnemyView;
  targetHeight?: number;
  trim?: boolean;
  padPx?: number;
  shadow?: boolean;
  battlebackConfig?: BuildTarget["battlebackConfig"];
}

export function parseRpgMakerTargetFields(
  kind: RpgMakerBuildTargetKind,
  raw: JsonObject,
  idx: number,
  baseDir: string,
  common: {
    readonly tileSize?: RpgMakerTileSize;
    readonly scale?: number;
    readonly align?: RpgMakerCellAlign;
    readonly allVariantsFlag: boolean;
  },
): ParsedRpgMakerTargetFields {
  const out: ParsedRpgMakerTargetFields = {};

  if (kind === "rpgmaker-tileset") {
    if (!isObj(raw.sheets)) {
      throw new Error(`targets[${idx}] (kind="rpgmaker-tileset") には "sheets": { "A2": [...], ... } を指定してください。`);
    }
    const sheets: Partial<Record<RpgMakerSheetKind, readonly RpgMakerTilesetConfigEntry[]>> = {};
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
    out.sheets = sheets;
    out.tileSize = common.tileSize ?? 48;
    if (raw.tilesetJson !== undefined) {
      if (typeof raw.tilesetJson !== "boolean") throw new Error(`targets[${idx}].tilesetJson は true / false で指定してください。`);
      out.tilesetJson = raw.tilesetJson;
    }
    if (raw.tilesetId !== undefined) {
      if (typeof raw.tilesetId !== "number" || !Number.isInteger(raw.tilesetId) || raw.tilesetId < 1 || raw.tilesetId > 9999) {
        throw new Error(`targets[${idx}].tilesetId は 1〜9999 の整数で指定してください。`);
      }
      out.tilesetId = raw.tilesetId;
    }
    if (raw.tilesetMode !== undefined) {
      if (raw.tilesetMode !== 0 && raw.tilesetMode !== 1) {
        throw new Error(`targets[${idx}].tilesetMode は 0（フィールド）または 1（エリア）で指定してください。`);
      }
      out.tilesetMode = raw.tilesetMode;
    }
    if (raw.tilesetNote !== undefined) {
      if (typeof raw.tilesetNote !== "string") throw new Error(`targets[${idx}].tilesetNote は文字列で指定してください。`);
      out.tilesetNote = raw.tilesetNote;
    }
    if (raw.patchMzProject !== undefined) {
      if (typeof raw.patchMzProject !== "string" || !raw.patchMzProject.trim()) {
        throw new Error(`targets[${idx}].patchMzProject は空でないプロジェクトパスを指定してください。`);
      }
      out.patchMzProject = resolve(baseDir, raw.patchMzProject.trim());
    }
    if (raw.initMzDb !== undefined) {
      if (typeof raw.initMzDb !== "boolean") throw new Error(`targets[${idx}].initMzDb は true / false で指定してください。`);
      out.initMzDb = raw.initMzDb;
    }
    return out;
  }

  if (kind === "rpgmaker-characters") {
    const charEntries = parseRpgMakerCharEntries(raw.entries ?? raw.inputs, baseDir, `targets[${idx}].entries`);
    if (charEntries.length === 0) {
      throw new Error(`targets[${idx}] (kind="rpgmaker-characters") に 1 つ以上のエントリを指定してください。`);
    }
    out.charEntries = charEntries;
    return out;
  }

  if (kind === "rpgmaker-icons") {
    const iconEntries = parseRpgMakerIconEntries(raw.entries ?? raw.inputs ?? [], baseDir, `targets[${idx}].entries`);
    out.iconEntries = iconEntries;
    if (raw.iconSize !== undefined) {
      if (typeof raw.iconSize !== "number" || !isRpgMakerIconSize(raw.iconSize)) {
        throw new Error(`targets[${idx}].iconSize (${String(raw.iconSize)}) は ${RPGMAKER_ICON_SIZES.join(" / ")} のいずれかを指定してください。`);
      }
      out.iconSize = raw.iconSize;
    }
    if (raw.base !== undefined) {
      if (typeof raw.base !== "string" || !raw.base.trim()) {
        throw new Error(`targets[${idx}].base は空でない PNG ファイルパスを指定してください。`);
      }
      out.basePngPath = resolve(baseDir, raw.base.trim());
    }
    if (iconEntries.length === 0 && !out.basePngPath) {
      throw new Error(`targets[${idx}] (kind="rpgmaker-icons") に entries または base を指定してください。`);
    }
    if (raw.allowOverwriteBase !== undefined) {
      if (typeof raw.allowOverwriteBase !== "boolean") {
        throw new Error(`targets[${idx}].allowOverwriteBase は true / false で指定してください。`);
      }
      out.allowOverwriteBase = raw.allowOverwriteBase;
    }
    if (raw.reserveZero !== undefined) {
      if (typeof raw.reserveZero !== "boolean") {
        throw new Error(`targets[${idx}].reserveZero は true / false で指定してください。`);
      }
      out.reserveZero = raw.reserveZero;
    }
    if (raw.startIndex !== undefined) {
      if (typeof raw.startIndex !== "number" || !Number.isInteger(raw.startIndex) || raw.startIndex < 0 || raw.startIndex > 4095) {
        throw new Error(`targets[${idx}].startIndex は 0〜4095 の整数で指定してください。`);
      }
      out.startIndex = raw.startIndex;
    }
    return out;
  }

  if (kind === "rpgmaker-faces") {
    const faceEntries = parseRpgMakerFaceEntries(raw.entries ?? raw.inputs, baseDir, `targets[${idx}].entries`);
    if (faceEntries.length === 0) {
      throw new Error(`targets[${idx}] (kind="rpgmaker-faces") に 1 つ以上のエントリを指定してください。`);
    }
    out.faceEntries = faceEntries;
    if (raw.faceSize !== undefined) {
      if (typeof raw.faceSize !== "number" || !Number.isInteger(raw.faceSize) || raw.faceSize < 16 || raw.faceSize > 512) {
        throw new Error(`targets[${idx}].faceSize は 16〜512 の整数で指定してください（MZ 標準 144）。`);
      }
      out.faceSize = raw.faceSize;
    }
    if (raw.bgColor !== undefined) {
      if (typeof raw.bgColor !== "string" || !parseRpgMakerHexColor(raw.bgColor)) {
        throw new Error(`targets[${idx}].bgColor "${String(raw.bgColor)}" は #RRGGBB 形式で指定してください。`);
      }
      out.bgColor = raw.bgColor;
    }
    if (raw.frame !== undefined) {
      if (typeof raw.frame !== "number" || !Number.isInteger(raw.frame) || raw.frame < 0) {
        throw new Error(`targets[${idx}].frame は 0 以上の整数で指定してください。`);
      }
      out.frame = raw.frame;
    }
    return out;
  }

  if (kind === "rpgmaker-window") {
    const parsedWin = parseRpgMakerWindowConfigObj(raw, baseDir, `targets[${idx}]`, true);
    const { name: _n, outDir: _o, ...restWin } = parsedWin;
    out.windowConfig = restWin;
    return out;
  }

  if (kind === "rpgmaker-sv-actor") {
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
    out.svConfig = {
      ...(fileRaw ? { file: resolve(baseDir, fileRaw) } : {}),
      ...(motionsObj ? { motions: motionsObj } : {}),
      ...(cellSizeVal !== undefined ? { cellSize: cellSizeVal } : {}),
      ...(common.scale !== undefined ? { scale: common.scale } : {}),
      ...(dirVal ? { direction: dirVal } : {}),
      ...(raw.flipX !== undefined ? { flipX: raw.flipX as boolean } : {}),
      ...(raw.flipEscapeFallback !== undefined ? { flipEscapeFallback: raw.flipEscapeFallback as boolean } : {}),
      ...(common.align ? { align: common.align } : {}),
      ...(variantStr ? { variant: variantStr } : {}),
      ...(variantsList ? { variants: variantsList } : {}),
      allVariants: common.allVariantsFlag,
      ...(nameTemplateStr ? { nameTemplate: nameTemplateStr } : {}),
      ...(lookVal ? { lookOverride: lookVal } : {}),
    };
    return out;
  }

  if (kind === "rpgmaker-weapons") {
    out.weaponEntries = parseRpgMakerWeaponEntries(raw.entries ?? raw.inputs, baseDir, `targets[${idx}].entries`);
    if (raw.cellW !== undefined) {
      if (typeof raw.cellW !== "number" || !Number.isInteger(raw.cellW) || raw.cellW < 16 || raw.cellW > 512) {
        throw new Error(`targets[${idx}].cellW は 16〜512 の整数で指定してください。`);
      }
      out.weaponCellW = raw.cellW;
    }
    if (raw.cellH !== undefined) {
      if (typeof raw.cellH !== "number" || !Number.isInteger(raw.cellH) || raw.cellH < 16 || raw.cellH > 512) {
        throw new Error(`targets[${idx}].cellH は 16〜512 の整数で指定してください。`);
      }
      out.weaponCellH = raw.cellH;
    }
    if (raw.flipX !== undefined) {
      if (typeof raw.flipX !== "boolean") throw new Error(`targets[${idx}].flipX は true / false で指定してください。`);
      out.flipX = raw.flipX;
    }
    return out;
  }

  if (kind === "rpgmaker-states" || kind === "rpgmaker-balloon") {
    out.rowAnimEntries = parseRpgMakerRowAnimEntries(raw.entries ?? raw.inputs, baseDir, `targets[${idx}].entries`);
    if (raw.cellSize !== undefined) {
      if (typeof raw.cellSize !== "number" || !Number.isInteger(raw.cellSize) || raw.cellSize < 16 || raw.cellSize > 256) {
        throw new Error(`targets[${idx}].cellSize は 16〜256 の整数で指定してください。`);
      }
      out.rowAnimCellSize = raw.cellSize;
    }
    if (raw.minRows !== undefined) {
      if (typeof raw.minRows !== "number" || !Number.isInteger(raw.minRows) || raw.minRows < 1 || raw.minRows > 256) {
        throw new Error(`targets[${idx}].minRows は 1〜256 の整数で指定してください。`);
      }
      out.minRows = raw.minRows;
    }
    if (raw.base !== undefined) {
      if (typeof raw.base !== "string" || !raw.base.trim()) {
        throw new Error(`targets[${idx}].base は空でない PNG パスを指定してください。`);
      }
      out.basePngPath = resolve(baseDir, raw.base.trim());
    }
    if (raw.allowOverwriteBase !== undefined) {
      if (typeof raw.allowOverwriteBase !== "boolean") {
        throw new Error(`targets[${idx}].allowOverwriteBase は true / false で指定してください。`);
      }
      out.allowOverwriteBase = raw.allowOverwriteBase;
    }
    return out;
  }

  if (kind === "rpgmaker-enemies") {
    out.enemyEntries = parseRpgMakerEnemyEntries(raw.entries ?? raw.inputs, baseDir, `targets[${idx}].entries`);
    if (raw.view !== undefined) {
      if (raw.view !== "front" && raw.view !== "sv") {
        throw new Error(`targets[${idx}].view "${String(raw.view)}" は front / sv のいずれかを指定してください。`);
      }
      out.enemyView = raw.view;
    } else {
      out.enemyView = "front";
    }
    if (raw.targetHeight !== undefined) {
      if (typeof raw.targetHeight !== "number" || !Number.isInteger(raw.targetHeight) || raw.targetHeight < 16 || raw.targetHeight > 1024) {
        throw new Error(`targets[${idx}].targetHeight は 16〜1024 の整数で指定してください。`);
      }
      out.targetHeight = raw.targetHeight;
    }
    if (raw.trim !== undefined) {
      if (typeof raw.trim !== "boolean") throw new Error(`targets[${idx}].trim は true / false で指定してください。`);
      out.trim = raw.trim;
    }
    if (raw.padPx !== undefined) {
      if (typeof raw.padPx !== "number" || !Number.isInteger(raw.padPx) || raw.padPx < 0 || raw.padPx > 64) {
        throw new Error(`targets[${idx}].padPx は 0〜64 の整数で指定してください。`);
      }
      out.padPx = raw.padPx;
    }
    if (raw.flipX !== undefined) {
      if (typeof raw.flipX !== "boolean") throw new Error(`targets[${idx}].flipX は true / false で指定してください。`);
      out.flipX = raw.flipX;
    }
    if (raw.shadow !== undefined) {
      if (typeof raw.shadow !== "boolean") throw new Error(`targets[${idx}].shadow は true / false で指定してください。`);
      out.shadow = raw.shadow;
    }
    return out;
  }

  // kind === "rpgmaker-battleback"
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
    out.bgColor = raw.bgColor;
  }
  if (raw.frame !== undefined) {
    if (typeof raw.frame !== "number" || !Number.isInteger(raw.frame) || raw.frame < 0) {
      throw new Error(`targets[${idx}].frame は 0 以上の整数で指定してください。`);
    }
    out.frame = raw.frame;
  }
  out.battlebackConfig = {
    file: resolve(baseDir, raw.file.trim()),
    layer,
    ...(bbW !== undefined ? { width: bbW } : {}),
    ...(bbH !== undefined ? { height: bbH } : {}),
    ...(common.scale !== undefined ? { scale: common.scale } : {}),
    ...(fitVal ? { fit: fitVal } : {}),
    ...(out.bgColor ? { bgColor: out.bgColor } : {}),
    ...(typeof raw.clip === "string" ? { clip: raw.clip } : {}),
    ...(typeof raw.variant === "string" ? { variant: raw.variant } : {}),
    ...(out.frame !== undefined ? { frame: out.frame } : {}),
    ...(presetVal ? { scenePreset: presetVal } : {}),
  };
  return out;
}

export function collectRpgMakerTargetInputs(t: BuildTarget): string[] | null {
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
  return null;
}
