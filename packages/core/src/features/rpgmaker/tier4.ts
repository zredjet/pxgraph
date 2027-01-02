// Phase 33: RPG ツクール MZ Tier 4 アセンブラ ＆ data/Tilesets.json 通行フラグ生成・非破壊パッチ（純粋 TS）。
// - data/Tilesets.json: rmmz_core.js / rmmz_objects.js 準拠の 8192 長 flags 配列・ビットマスク生成＆非破壊マージ
// - img/system/Weapons1~3.png: 576x384（96x64 セル、2 武器列 × 6 行 × 3 コマ = 12 武器/ページ、実配置ページのみ出力）
// - img/system/States.png: 8 コマ × N 行（既定 96x96 = 幅 768px）、既存画像への非破壊追記対応
// - img/system/Balloon.png: 8 コマ × N 行（既定 48x48 = 幅 384px、標準 15 行 = 720px）、既存画像への非破壊追記対応
// - img/enemies/・img/sv_enemies/: 可変サイズ敵キャラ（余白トリム・厳密整数拡大・1x 整数グリッド接地影・SV 右向き反転）
// - img/battlebacks1/・battlebacks2/: 戦闘背景（既定 1000x740、直接境界サンプリング厳密整数拡大、Front/SV 視点別安全領域）

import { FLAG_SHADOW, PixelBuffer } from "../../render/buffer";
import { bakeNormalOverrideIfNeeded, clearPixelMeta, copyPixelMeta } from "../../render/channels";
import { parseRpgMakerHexColor, type RpgMakerCellAlign } from "../../render/imageUtils";
import type { Rgba } from "../../graph/types";
import {
  scalePixelBufferNearest,
  type RpgMakerSheetKind,
  type RpgMakerSheetResult,
  type RpgMakerSlotPlacement,
} from "./tiles";
import { validateRpgMakerFileStem } from "./sheets";
import { pickRpgMakerSvThreeFrames } from "./tier3";

// ============================================================
// 1. data/Tilesets.json 通行フラグ・タイル ID 規格（rmmz_core.js / rmmz_objects.js）
// ============================================================

export const RPGMAKER_TILE_ID_B = 0;
export const RPGMAKER_TILE_ID_C = 256;
export const RPGMAKER_TILE_ID_D = 512;
export const RPGMAKER_TILE_ID_E = 768;
export const RPGMAKER_TILE_ID_A5 = 1536;
export const RPGMAKER_TILE_ID_A1 = 2048;
export const RPGMAKER_TILE_ID_A2 = 2816;
export const RPGMAKER_TILE_ID_A3 = 4352;
export const RPGMAKER_TILE_ID_A4 = 5888;
export const RPGMAKER_TILE_ID_MAX = 8192;
export const RPGMAKER_MAX_PNG_DIMENSION = 4096;

export const RPGMAKER_TILESET_SHEET_INDEX: Readonly<Record<RpgMakerSheetKind, number>> = {
  A1: 0,
  A2: 1,
  A3: 2,
  A4: 3,
  A5: 4,
  B: 5,
  C: 6,
  D: 7,
  E: 8,
};

export const RPGMAKER_SHEET_TILE_ID_RANGES: Readonly<Record<RpgMakerSheetKind, readonly [number, number]>> = {
  B: [RPGMAKER_TILE_ID_B, RPGMAKER_TILE_ID_B + 256],
  C: [RPGMAKER_TILE_ID_C, RPGMAKER_TILE_ID_C + 256],
  D: [RPGMAKER_TILE_ID_D, RPGMAKER_TILE_ID_D + 256],
  E: [RPGMAKER_TILE_ID_E, RPGMAKER_TILE_ID_E + 256],
  A5: [RPGMAKER_TILE_ID_A5, RPGMAKER_TILE_ID_A5 + 128],
  A1: [RPGMAKER_TILE_ID_A1, RPGMAKER_TILE_ID_A2],
  A2: [RPGMAKER_TILE_ID_A2, RPGMAKER_TILE_ID_A3],
  A3: [RPGMAKER_TILE_ID_A3, RPGMAKER_TILE_ID_A4],
  A4: [RPGMAKER_TILE_ID_A4, RPGMAKER_TILE_ID_MAX],
};

export const RPGMAKER_FLAG_BITS = {
  IMPASSABLE_DOWN: 0x0001,
  IMPASSABLE_LEFT: 0x0002,
  IMPASSABLE_RIGHT: 0x0004,
  IMPASSABLE_UP: 0x0008,
  IMPASSABLE_ALL: 0x000f,
  STAR: 0x0010,
  LADDER: 0x0020,
  BUSH: 0x0040,
  COUNTER: 0x0080,
  DAMAGE: 0x0100,
  BOAT_IMPASSABLE: 0x0200,
  SHIP_IMPASSABLE: 0x0400,
  AIRSHIP_NO_LAND: 0x0800,
  TERRAIN_TAG_SHIFT: 12,
  TERRAIN_TAG_MASK: 0x7000,
} as const;

export interface RpgMakerTilePassDirs {
  readonly down?: boolean;
  readonly left?: boolean;
  readonly right?: boolean;
  readonly up?: boolean;
}

export interface RpgMakerTileFlagRule {
  /** 通行可能（true = ○、false = ×）。省略時はシート役割ごとの MZ 標準既定値。 */
  readonly passable?: boolean;
  /** 4 方向個別の通行可否（false でその方向を通行不可ビットにする）。 */
  readonly passDirs?: RpgMakerTilePassDirs;
  /** ★（上層・キャラ頭上表示）。true 時は passable 未指定なら通行可能扱い。 */
  readonly star?: boolean;
  /** はしご属性（0x0020）。 */
  readonly ladder?: boolean;
  /** 茂み属性（0x0040）。 */
  readonly bush?: boolean;
  /** カウンター属性（0x0080）。 */
  readonly counter?: boolean;
  /** ダメージ床属性（0x0100）。 */
  readonly damage?: boolean;
  /** 小型船通行可能（false で 0x0200 を立てる）。 */
  readonly boatPassable?: boolean;
  /** 大型船通行可能（false で 0x0400 を立てる）。 */
  readonly shipPassable?: boolean;
  /** 飛行船着陸可能（false で 0x0800 を立てる）。 */
  readonly airshipLandOk?: boolean;
  /** 地形タグ（0..7 の整数）。 */
  readonly terrainTag?: number;
  /** 複数行プロップ（B〜E, tileH > 1）で上段行（0..tileH-2）を自動 ★ 上層にするショートカット。 */
  readonly topRowsStar?: boolean;
  /** 複数マスプロップ（B〜E）のセル別上書き（キー: "dx,dy"）。 */
  readonly cellOverrides?: Readonly<Record<string, RpgMakerTileFlagRule>>;
}

export interface RpgMakerPlacementTileCell {
  readonly dx: number;
  readonly dy: number;
  readonly tileIds: readonly number[];
}

export interface RpgMakerTilesetEntryJson {
  readonly id: number;
  readonly flags: number[];
  readonly mode: 0 | 1;
  readonly name: string;
  readonly note: string;
  readonly tilesetNames: string[];
}

export interface RpgMakerTilesetFlagRecord {
  readonly sheet: RpgMakerSheetKind;
  readonly name: string;
  readonly role: RpgMakerSlotPlacement["role"];
  readonly slotIndex: number;
  readonly tileIdStart: number;
  readonly tileIdCount: number;
  readonly flag: number;
  readonly cellFlags?: readonly { dx: number; dy: number; tileId: number; flag: number }[];
}

export interface RpgMakerTilesetBuildResult {
  readonly entry: RpgMakerTilesetEntryJson;
  readonly records: readonly RpgMakerTilesetFlagRecord[];
  readonly touchedTileIds: readonly number[];
  readonly touchedTileIdsBySheet: Partial<Record<RpgMakerSheetKind, readonly number[]>>;
}

export interface RpgMakerPatchTilesetsResult {
  readonly jsonText: string;
  readonly tilesetId: number;
  readonly created: boolean;
  readonly updatedTileCount: number;
  readonly updatedSheets: readonly RpgMakerSheetKind[];
  readonly mergedEntry: RpgMakerTilesetEntryJson;
}

function isUpperSheetKind(kind: RpgMakerSheetKind): kind is "B" | "C" | "D" | "E" {
  return kind === "B" || kind === "C" || kind === "D" || kind === "E";
}

/** タイル 1 マス分の通行ルールを RPG ツクール MZ の 16bit フラグ整数へエンコードする。 */
export function encodeRpgMakerTileFlag(rule: RpgMakerTileFlagRule, defaultPassable = true): number {
  let flag = 0;

  // star: true のとき passable が明示 false でなければ上層通過（○相当）とする
  const effectivePassable =
    rule.passable !== undefined ? rule.passable : rule.star === true ? true : defaultPassable;

  if (!effectivePassable) {
    flag |= RPGMAKER_FLAG_BITS.IMPASSABLE_ALL;
  }

  if (rule.passDirs) {
    if (rule.passDirs.down !== undefined) {
      flag = rule.passDirs.down
        ? flag & ~RPGMAKER_FLAG_BITS.IMPASSABLE_DOWN
        : flag | RPGMAKER_FLAG_BITS.IMPASSABLE_DOWN;
    }
    if (rule.passDirs.left !== undefined) {
      flag = rule.passDirs.left
        ? flag & ~RPGMAKER_FLAG_BITS.IMPASSABLE_LEFT
        : flag | RPGMAKER_FLAG_BITS.IMPASSABLE_LEFT;
    }
    if (rule.passDirs.right !== undefined) {
      flag = rule.passDirs.right
        ? flag & ~RPGMAKER_FLAG_BITS.IMPASSABLE_RIGHT
        : flag | RPGMAKER_FLAG_BITS.IMPASSABLE_RIGHT;
    }
    if (rule.passDirs.up !== undefined) {
      flag = rule.passDirs.up
        ? flag & ~RPGMAKER_FLAG_BITS.IMPASSABLE_UP
        : flag | RPGMAKER_FLAG_BITS.IMPASSABLE_UP;
    }
  }

  if (rule.star) flag |= RPGMAKER_FLAG_BITS.STAR;
  if (rule.ladder) flag |= RPGMAKER_FLAG_BITS.LADDER;
  if (rule.bush) flag |= RPGMAKER_FLAG_BITS.BUSH;
  if (rule.counter) flag |= RPGMAKER_FLAG_BITS.COUNTER;
  if (rule.damage) flag |= RPGMAKER_FLAG_BITS.DAMAGE;
  if (rule.boatPassable === false) flag |= RPGMAKER_FLAG_BITS.BOAT_IMPASSABLE;
  if (rule.shipPassable === false) flag |= RPGMAKER_FLAG_BITS.SHIP_IMPASSABLE;
  if (rule.airshipLandOk === false) flag |= RPGMAKER_FLAG_BITS.AIRSHIP_NO_LAND;

  if (rule.terrainTag !== undefined) {
    if (!Number.isInteger(rule.terrainTag) || rule.terrainTag < 0 || rule.terrainTag > 7) {
      throw new Error(`terrainTag (${rule.terrainTag}) は 0〜7 の整数で指定してください。`);
    }
    flag = (flag & ~RPGMAKER_FLAG_BITS.TERRAIN_TAG_MASK) | (rule.terrainTag << RPGMAKER_FLAG_BITS.TERRAIN_TAG_SHIFT);
  }

  return flag;
}

/**
 * シート種別と配置役割から RPG ツクール MZ 標準の既定通行ルールを返す。
 * MZ `rmmz_objects.js` `Game_Map.checkPassage` 仕様どおり、水辺以外の地面・壁・障害物には
 * `boatPassable: false, shipPassable: false`（`0x0600`）を立てて船の陸上・障害物侵入を防止する。
 */
export function defaultRpgMakerRuleForPlacement(
  sheetKind: RpgMakerSheetKind,
  role: RpgMakerSlotPlacement["role"],
): RpgMakerTileFlagRule {
  if (sheetKind === "A1") {
    if (role === "water") {
      // 浅瀬既定: 徒歩不可・小型船可・大型船不可・飛行船着陸不可（0x0C0F）
      return { passable: false, boatPassable: true, shipPassable: false, airshipLandOk: false };
    }
    if (role === "waterfall") {
      // 滝既定: 全移動不可（0x0E0F）
      return { passable: false, boatPassable: false, shipPassable: false, airshipLandOk: false };
    }
    // 岸辺・装飾陸地: 徒歩可・船不可（0x0600）
    return { passable: true, boatPassable: false, shipPassable: false };
  }
  if (sheetKind === "A2" || sheetKind === "A5") {
    // 陸地・床既定: 徒歩可・船不可（0x0600 = 1536）
    return { passable: true, boatPassable: false, shipPassable: false };
  }
  if (sheetKind === "A3" || sheetKind === "A4") {
    // 屋根・壁既定: 徒歩不可・船不可・飛行船着陸不可（0x0E0F = 3599）
    return { passable: false, boatPassable: false, shipPassable: false, airshipLandOk: false };
  }
  // B〜E 上層タイル既定: 障害物（徒歩不可・船不可 = 0x060F = 1551）
  return { passable: false, boatPassable: false, shipPassable: false };
}

/** シート配置 1 件が占有する RPG ツクール MZ の全 tileId を算出する。 */
export function computeRpgMakerPlacementTileIds(
  sheetKind: RpgMakerSheetKind,
  placement: RpgMakerSlotPlacement,
): readonly RpgMakerPlacementTileCell[] {
  if (sheetKind === "A1" || sheetKind === "A2" || sheetKind === "A3" || sheetKind === "A4") {
    const base =
      sheetKind === "A1"
        ? RPGMAKER_TILE_ID_A1
        : sheetKind === "A2"
          ? RPGMAKER_TILE_ID_A2
          : sheetKind === "A3"
            ? RPGMAKER_TILE_ID_A3
            : RPGMAKER_TILE_ID_A4;
    const maxSlots = sheetKind === "A1" ? 16 : sheetKind === "A4" ? 48 : 32;
    if (!Number.isInteger(placement.slotIndex) || placement.slotIndex < 0 || placement.slotIndex >= maxSlots) {
      throw new Error(`${sheetKind} の slotIndex (${placement.slotIndex}) が範囲外です（0〜${maxSlots - 1}）。`);
    }
    const start = base + placement.slotIndex * 48;
    const ids: number[] = [];
    for (let shape = 0; shape < 48; shape++) ids.push(start + shape);
    return [{ dx: 0, dy: 0, tileIds: ids }];
  }

  if (sheetKind === "A5") {
    if (!Number.isInteger(placement.slotIndex) || placement.slotIndex < 0 || placement.slotIndex >= 128) {
      throw new Error(`A5 の slotIndex (${placement.slotIndex}) が範囲外です（0〜127）。`);
    }
    return [{ dx: 0, dy: 0, tileIds: [RPGMAKER_TILE_ID_A5 + placement.slotIndex] }];
  }

  // B / C / D / E: 左右 8 列ページ単位（左 0..127, 右 128..255）
  const base =
    sheetKind === "B"
      ? RPGMAKER_TILE_ID_B
      : sheetKind === "C"
        ? RPGMAKER_TILE_ID_C
        : sheetKind === "D"
          ? RPGMAKER_TILE_ID_D
          : RPGMAKER_TILE_ID_E;
  const cells: RpgMakerPlacementTileCell[] = [];
  for (let dy = 0; dy < placement.tileH; dy++) {
    for (let dx = 0; dx < placement.tileW; dx++) {
      const tx = placement.tileX + dx;
      const ty = placement.tileY + dy;
      if (tx < 0 || tx >= 16 || ty < 0 || ty >= 16) {
        throw new Error(`シート ${sheetKind} 配置 "${placement.name}" のセル (${tx}, ${ty}) が範囲外です。`);
      }
      const page = tx < 8 ? 0 : 1;
      const localX = page === 0 ? tx : tx - 8;
      const subSlot = page * 128 + ty * 8 + localX;
      cells.push({ dx, dy, tileIds: [base + subSlot] });
    }
  }
  return cells;
}

/** 初期 8192 長の RPG ツクール MZ flags 配列を生成する（B(0,0)=0x0010 ★消しゴム予約済み）。 */
export function createEmptyRpgMakerFlags(): number[] {
  const flags = new Array<number>(RPGMAKER_TILE_ID_MAX).fill(0);
  flags[0] = RPGMAKER_FLAG_BITS.STAR; // B シート (0, 0) は透過消しゴム（★）
  return flags;
}

export interface RpgMakerTilesetFlagSheetInput {
  readonly sheetKind: RpgMakerSheetKind;
  readonly pngStem: string;
  readonly result: RpgMakerSheetResult;
  /** placement インデックス別の通行ルール指定。 */
  readonly rulesByPlacement?: readonly (RpgMakerTileFlagRule | undefined)[];
}

export interface RpgMakerTilesetBuildOptions {
  readonly id?: number;
  readonly name: string;
  readonly mode?: 0 | 1;
  readonly note?: string;
  readonly sheets: readonly RpgMakerTilesetFlagSheetInput[];
}

function mergeFlagRules(base: RpgMakerTileFlagRule, override: RpgMakerTileFlagRule | undefined): RpgMakerTileFlagRule {
  if (!override) return base;
  const mergedPassDirs: RpgMakerTilePassDirs | undefined =
    base.passDirs || override.passDirs ? { ...base.passDirs, ...override.passDirs } : undefined;
  const starImplicitPassable = override.star === true && override.passable === undefined;
  const out: RpgMakerTileFlagRule = {
    ...base,
    ...override,
    ...(mergedPassDirs ? { passDirs: mergedPassDirs } : {}),
    ...(starImplicitPassable
      ? {
          passable: true,
          // ★上層通過タイルは下層タイルの船通行判定を邪魔しないよう既定の船制限を外す（明示指定時は維持）
          ...(override.boatPassable === undefined ? { boatPassable: true } : {}),
          ...(override.shipPassable === undefined ? { shipPassable: true } : {}),
        }
      : {}),
  };
  return out;
}

/** 複数シートの配置結果と通行ルールから、RPG ツクール MZ `data/Tilesets.json` エントリを構築する。 */
export function buildRpgMakerTilesetEntry(options: RpgMakerTilesetBuildOptions): RpgMakerTilesetBuildResult {
  const id = options.id ?? 1;
  if (!Number.isInteger(id) || id < 1 || id > 9999) {
    throw new Error(`tilesetId (${id}) は 1〜9999 の整数で指定してください。`);
  }
  const mode: 0 | 1 = options.mode === 0 ? 0 : 1;
  const flags = createEmptyRpgMakerFlags();
  const tilesetNames = new Array<string>(9).fill("");
  const records: RpgMakerTilesetFlagRecord[] = [];
  const touched = new Set<number>();
  const touchedBySheet: Partial<Record<RpgMakerSheetKind, number[]>> = {};

  for (const sheetInput of options.sheets) {
    const sheetIdx = RPGMAKER_TILESET_SHEET_INDEX[sheetInput.sheetKind];
    const upper = isUpperSheetKind(sheetInput.sheetKind);
    tilesetNames[sheetIdx] = sheetInput.pngStem;
    const sheetTouched = new Set<number>();
    if (sheetInput.sheetKind === "B") {
      flags[0] = RPGMAKER_FLAG_BITS.STAR;
      touched.add(0);
      sheetTouched.add(0);
    }

    for (let i = 0; i < sheetInput.result.placements.length; i++) {
      const p = sheetInput.result.placements[i]!;
      const defaultRule = defaultRpgMakerRuleForPlacement(sheetInput.sheetKind, p.role);
      const userRule = sheetInput.rulesByPlacement?.[i];

      if (!upper && userRule?.topRowsStar) {
        throw new Error(
          `シート ${sheetInput.sheetKind} "${p.name}": topRowsStar は上層複数マスシート（B〜E）専用です。`,
        );
      }
      if (!upper && userRule?.cellOverrides && Object.keys(userRule.cellOverrides).length > 0) {
        throw new Error(
          `シート ${sheetInput.sheetKind} "${p.name}": cellOverrides は上層複数マスシート（B〜E）専用です。`,
        );
      }

      const mergedBase = mergeFlagRules(defaultRule, userRule);
      const cells = computeRpgMakerPlacementTileIds(sheetInput.sheetKind, p);

      // cellOverrides の座標キー事前検証（B〜E の実配置セル範囲内のみ許可）
      if (userRule?.cellOverrides) {
        for (const key of Object.keys(userRule.cellOverrides)) {
          const m = /^(\d+),(\d+)$/.exec(key);
          if (!m) {
            throw new Error(`シート ${sheetInput.sheetKind} "${p.name}": cellOverrides キー "${key}" は "dx,dy" 形式で指定してください。`);
          }
          const ox = Number(m[1]);
          const oy = Number(m[2]);
          if (ox < 0 || ox >= p.tileW || oy < 0 || oy >= p.tileH) {
            throw new Error(
              `シート ${sheetInput.sheetKind} "${p.name}": cellOverrides キー "${key}" が占有サイズ（${p.tileW}x${p.tileH}）の範囲外です。`,
            );
          }
        }
      }

      const cellFlags: Array<{ dx: number; dy: number; tileId: number; flag: number }> = [];
      let primaryFlag = encodeRpgMakerTileFlag(mergedBase, defaultRule.passable ?? true);

      for (const cell of cells) {
        let cellRule: RpgMakerTileFlagRule = mergedBase;
        if (upper && mergedBase.topRowsStar && p.tileH > 1 && cell.dy < p.tileH - 1) {
          // 上段★セルは下段（幹や土台）の方向別通行不可を引き継がず、全方向すり抜け可能な★（0x0010）とする
          cellRule = mergeFlagRules(
            { ...mergedBase, passDirs: undefined },
            {
              star: true,
              passable: true,
              boatPassable: true,
              shipPassable: true,
            },
          );
        }
        const ov = userRule?.cellOverrides?.[`${cell.dx},${cell.dy}`];
        if (ov) {
          cellRule = mergeFlagRules(cellRule, ov);
        }
        const encoded = encodeRpgMakerTileFlag(cellRule, defaultRule.passable ?? true);
        if (cells.length === 1 || (cell.dx === 0 && cell.dy === p.tileH - 1)) {
          primaryFlag = encoded;
        }
        for (const tid of cell.tileIds) {
          flags[tid] = encoded;
          touched.add(tid);
          sheetTouched.add(tid);
        }
        if (cells.length > 1) {
          cellFlags.push({ dx: cell.dx, dy: cell.dy, tileId: cell.tileIds[0]!, flag: encoded });
        }
      }

      const allTileIds = cells.flatMap((c) => c.tileIds);
      records.push({
        sheet: sheetInput.sheetKind,
        name: p.name,
        role: p.role,
        slotIndex: p.slotIndex,
        tileIdStart: allTileIds[0]!,
        tileIdCount: allTileIds.length,
        flag: primaryFlag,
        ...(cellFlags.length > 0 ? { cellFlags } : {}),
      });
    }

    touchedBySheet[sheetInput.sheetKind] = [...sheetTouched].sort((a, b) => a - b);
  }

  return {
    entry: {
      id,
      flags,
      mode,
      name: options.name,
      note: options.note ?? "",
      tilesetNames,
    },
    records,
    touchedTileIds: [...touched].sort((a, b) => a - b),
    touchedTileIdsBySheet: touchedBySheet,
  };
}

function validateExistingTilesetEntry(raw: Record<string, unknown>, idx: number): void {
  if (raw.id !== undefined && (!Number.isInteger(raw.id) || (raw.id as number) < 1 || (raw.id as number) > 9999)) {
    throw new Error(`既存 Tilesets.json[${idx}].id (${String(raw.id)}) が不正です。`);
  }
  if (!Array.isArray(raw.flags)) {
    throw new Error(`既存 Tilesets.json[${idx}].flags が配列ではありません。`);
  }
  if (raw.flags.length > RPGMAKER_TILE_ID_MAX) {
    throw new Error(`既存 Tilesets.json[${idx}].flags の長さ（${raw.flags.length}）が MZ 上限（${RPGMAKER_TILE_ID_MAX}）を超えています。`);
  }
  for (let i = 0; i < raw.flags.length; i++) {
    const v = raw.flags[i];
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 0xffff) {
      throw new Error(`既存 Tilesets.json[${idx}].flags[${i}] (${String(v)}) が有効な 16bit 整数ではありません。`);
    }
  }
  if (!Array.isArray(raw.tilesetNames) || raw.tilesetNames.length !== 9) {
    throw new Error(`既存 Tilesets.json[${idx}].tilesetNames は長さ 9 の文字列配列である必要があります。`);
  }
  for (let i = 0; i < 9; i++) {
    if (typeof raw.tilesetNames[i] !== "string") {
      throw new Error(`既存 Tilesets.json[${idx}].tilesetNames[${i}] が文字列ではありません。`);
    }
  }
  if (raw.mode !== undefined && raw.mode !== 0 && raw.mode !== 1) {
    throw new Error(`既存 Tilesets.json[${idx}].mode (${String(raw.mode)}) が 0/1 ではありません。`);
  }
  if (raw.name !== undefined && typeof raw.name !== "string") {
    throw new Error(`既存 Tilesets.json[${idx}].name が文字列ではありません。`);
  }
  if (raw.note !== undefined && typeof raw.note !== "string") {
    throw new Error(`既存 Tilesets.json[${idx}].note が文字列ではありません。`);
  }
}

/** RPG ツクール MZ の data/Tilesets.json 形式（1 エントリ 1 行コンパクト配列）へ決定的にシリアライズする。 */
function formatMzTilesetsJson(arr: readonly (Record<string, unknown> | null)[]): string {
  const lines = arr.map((item) => JSON.stringify(item));
  return "[\n" + lines.join(",\n") + "\n]\n";
}

/**
 * 既存の RPG ツクール MZ `data/Tilesets.json` に生成エントリを非破壊マージする。
 * - 他 ID のタイルセットおよび今回更新対象外のシート名・タイルフラグを破壊しない。
 * - 更新対象シートの古いタイルフラグ（移動・削除された配置）はリセットしてから新フラグを書き込む。
 * - すべての更新対象エントリで `flags[0] === 0x0010`（B(0,0) ★消しゴム）を保証する。
 */
export function patchRpgMakerTilesetsJson(
  existingJsonText: string | null,
  built: RpgMakerTilesetBuildResult,
  options: {
    /** 対象タイルセット ID（明示時はその ID を更新/作成。省略時は同名検索→末尾追加）。 */
    readonly tilesetId?: number;
    readonly sheetKindsUpdated: readonly RpgMakerSheetKind[];
    readonly updateName?: boolean;
    readonly updateMode?: boolean;
  },
): RpgMakerPatchTilesetsResult {
  let arr: Array<Record<string, unknown> | null>;
  if (existingJsonText === null) {
    arr = [null];
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existingJsonText);
    } catch (err) {
      throw new Error(`既存 Tilesets.json の JSON パースに失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!Array.isArray(parsed) || (parsed.length > 0 && parsed[0] !== null)) {
      throw new Error("既存 Tilesets.json は先頭要素が null の RPG ツクール MZ 配列形式（[null, {...}, ...]）である必要があります。");
    }
    arr = parsed.map((item, idx) => {
      if (item === null) return null;
      if (typeof item !== "object" || Array.isArray(item)) {
        throw new Error(`既存 Tilesets.json[${idx}] に不正な要素が含まれています。`);
      }
      const rec = { ...(item as Record<string, unknown>) };
      validateExistingTilesetEntry(rec, idx);
      return rec;
    });
    if (arr.length === 0) arr.push(null);
  }

  let targetId = options.tilesetId;
  if (targetId !== undefined) {
    if (!Number.isInteger(targetId) || targetId < 1 || targetId > 9999) {
      throw new Error(`tilesetId (${targetId}) は 1〜9999 の整数で指定してください。`);
    }
  } else {
    const matchingIds: number[] = [];
    for (let i = 1; i < arr.length; i++) {
      const item = arr[i];
      if (item !== null && item !== undefined && item.name === built.entry.name) {
        matchingIds.push(i);
      }
    }
    if (matchingIds.length > 1) {
      throw new Error(
        `既存 Tilesets.json に同名タイルセット "${built.entry.name}" が複数存在します（ID: ${matchingIds.join(", ")}）。--tileset-id で更新先 ID を明示してください。`,
      );
    }
    targetId = matchingIds.length === 1 ? matchingIds[0]! : arr.length;
    if (targetId > 9999) {
      throw new Error(`Tilesets.json の自動割当 ID (${targetId}) が上限 9999 を超えています。`);
    }
  }

  const existedBeforePadding = targetId < arr.length && arr[targetId] !== null && arr[targetId] !== undefined;
  // スキップされた隙間 ID は null プレースホルダで埋め、巨大ダミー配列の生成・メモリ爆発を防ぐ
  while (arr.length <= targetId) {
    arr.push(null);
  }

  const prev = existedBeforePadding ? arr[targetId]! : null;
  const created = !existedBeforePadding;

  const mergedFlags = createEmptyRpgMakerFlags();
  if (prev) {
    const prevFlags = prev.flags as number[];
    for (let i = 0; i < prevFlags.length; i++) {
      mergedFlags[i] = prevFlags[i]!;
    }
  }

  // 更新対象シートのタイル ID 範囲を一旦クリア（移動・削除された旧タイルの残骸フラグを除去）
  const allowedSheetSet = new Set<RpgMakerSheetKind>(options.sheetKindsUpdated);
  for (const kind of allowedSheetSet) {
    const [start, end] = RPGMAKER_SHEET_TILE_ID_RANGES[kind];
    for (let tid = start; tid < end; tid++) {
      mergedFlags[tid] = 0;
    }
  }

  // sheetKindsUpdated に含まれるシートのフラグだけを書き込む
  let updatedTileCount = 0;
  for (const kind of allowedSheetSet) {
    const sheetIds = built.touchedTileIdsBySheet[kind] ?? [];
    for (const tid of sheetIds) {
      mergedFlags[tid] = built.entry.flags[tid]!;
      updatedTileCount++;
    }
  }
  // B(0,0) 透過消しゴム（0x0010）を常に保証（既存不正値 0 による通行判定破壊を防止）
  mergedFlags[0] = RPGMAKER_FLAG_BITS.STAR;

  const mergedNames = new Array<string>(9).fill("");
  if (prev) {
    const prevNames = prev.tilesetNames as string[];
    for (let i = 0; i < 9; i++) mergedNames[i] = prevNames[i]!;
  }
  const updatedSheets: RpgMakerSheetKind[] = [];
  for (const kind of allowedSheetSet) {
    const idx = RPGMAKER_TILESET_SHEET_INDEX[kind];
    const nextName = built.entry.tilesetNames[idx];
    if (nextName) {
      mergedNames[idx] = nextName;
      updatedSheets.push(kind);
    }
  }

  const prevName = prev && typeof prev.name === "string" ? prev.name : built.entry.name;
  const finalName = options.updateName || created ? built.entry.name : prevName;
  const prevNote = prev && typeof prev.note === "string" ? prev.note : "";
  const finalNote = built.entry.note || prevNote;
  const prevMode: 0 | 1 = prev && (prev.mode === 0 || prev.mode === 1) ? prev.mode : built.entry.mode;
  const finalMode: 0 | 1 = options.updateMode || created ? built.entry.mode : prevMode;

  const mergedEntry: RpgMakerTilesetEntryJson = {
    id: targetId,
    flags: mergedFlags,
    mode: finalMode,
    name: finalName,
    note: finalNote,
    tilesetNames: mergedNames,
  };

  arr[targetId] = {
    ...(prev ?? {}),
    ...mergedEntry,
  };

  return {
    jsonText: formatMzTilesetsJson(arr),
    tilesetId: targetId,
    created,
    updatedTileCount,
    updatedSheets,
    mergedEntry,
  };
}

// ============================================================
// 共通ビットマップ補助（厳密整数拡大・水平反転・安全な Porter-Duff 合成・トリム）
// ============================================================

function blendPixelOver(
  dstRgba: Uint8Array,
  dp: number,
  sr: number,
  sg: number,
  sb: number,
  sa: number,
): void {
  if (sa === 0) return;
  const da = dstRgba[dp + 3]!;
  if (sa === 255 || da === 0) {
    dstRgba[dp] = sr;
    dstRgba[dp + 1] = sg;
    dstRgba[dp + 2] = sb;
    dstRgba[dp + 3] = sa;
    return;
  }
  // 浮動小数の未丸め outAF を分母に使い、Uint8Array ラップ（256 -> 0）を完全防止
  const inv = (255 - sa) / 255;
  const outAF = sa + da * inv;
  if (outAF <= 0) return;
  const r = Math.round((sr * sa + dstRgba[dp]! * da * inv) / outAF);
  const g = Math.round((sg * sa + dstRgba[dp + 1]! * da * inv) / outAF);
  const b = Math.round((sb * sa + dstRgba[dp + 2]! * da * inv) / outAF);
  const a = Math.round(outAF);
  dstRgba[dp] = Math.max(0, Math.min(255, r));
  dstRgba[dp + 1] = Math.max(0, Math.min(255, g));
  dstRgba[dp + 2] = Math.max(0, Math.min(255, b));
  dstRgba[dp + 3] = Math.max(0, Math.min(255, a));
}

function blitBuffer(
  src: PixelBuffer,
  dst: PixelBuffer,
  dstX: number,
  dstY: number,
  flipX = false,
): void {
  for (let y = 0; y < src.height; y++) {
    const dy = dstY + y;
    if (dy < 0 || dy >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const sx = flipX ? src.width - 1 - x : x;
      const dx = dstX + x;
      if (dx < 0 || dx >= dst.width) continue;
      const si = y * src.width + sx;
      const di = dy * dst.width + dx;
      const sp = si * 4;
      const dp = di * 4;
      const sa = src.rgba[sp + 3]!;
      const prevDa = dst.rgba[dp + 3]!;
      blendPixelOver(
        dst.rgba,
        dp,
        src.rgba[sp]!,
        src.rgba[sp + 1]!,
        src.rgba[sp + 2]!,
        sa,
      );
      if (sa > 0) {
        copyPixelMeta(src, si, dst, di, flipX, sa, prevDa);
      }
    }
  }
}

function clearRect(buf: PixelBuffer, rx: number, ry: number, rw: number, rh: number): void {
  const x0 = Math.max(0, rx);
  const y0 = Math.max(0, ry);
  const x1 = Math.min(buf.width, rx + rw);
  const y1 = Math.min(buf.height, ry + rh);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const di = y * buf.width + x;
      const p = di * 4;
      buf.rgba[p] = 0;
      buf.rgba[p + 1] = 0;
      buf.rgba[p + 2] = 0;
      buf.rgba[p + 3] = 0;
      clearPixelMeta(buf, di);
    }
  }
}

function fillBgColor(buf: PixelBuffer, color: Rgba): void {
  for (let i = 0; i < buf.rgba.length; i += 4) {
    buf.rgba[i] = color[0];
    buf.rgba[i + 1] = color[1];
    buf.rgba[i + 2] = color[2];
    buf.rgba[i + 3] = color[3];
  }
}

function resolveFitScale(
  srcW: number,
  srcH: number,
  cellW: number,
  cellH: number,
  explicitScale: number | undefined,
  label: string,
): number {
  if (srcW <= 0 || srcH <= 0) {
    throw new Error(`${label}: 入力画像サイズ（${srcW}x${srcH}）が無効です。`);
  }
  if (explicitScale !== undefined) {
    if (!Number.isInteger(explicitScale) || explicitScale < 1 || explicitScale > 16) {
      throw new Error(`${label}: scale (${explicitScale}) は 1〜16 の整数で指定してください。`);
    }
    if (srcW * explicitScale > cellW || srcH * explicitScale > cellH) {
      throw new Error(
        `${label}: 拡大後サイズ（${srcW * explicitScale}x${srcH * explicitScale}）がセルサイズ（${cellW}x${cellH}）を超えています。`,
      );
    }
    return explicitScale;
  }
  const fit = Math.floor(Math.min(cellW / srcW, cellH / srcH));
  if (fit < 1) {
    throw new Error(
      `${label}: 元サイズ（${srcW}x${srcH}）がセルサイズ（${cellW}x${cellH}）より大きいため整数縮小できません（ミクセル禁止）。`,
    );
  }
  return Math.min(16, fit);
}

function alignInCell(
  scaledW: number,
  scaledH: number,
  cellW: number,
  cellH: number,
  align: RpgMakerCellAlign,
): readonly [number, number] {
  const ox = align === "top-left" ? 0 : Math.floor((cellW - scaledW) / 2);
  const oy =
    align === "top-left"
      ? 0
      : align === "center"
        ? Math.floor((cellH - scaledH) / 2)
        : cellH - scaledH;
  return [ox, oy];
}

function sampleFrameIndices(frameCount: number, count: number): number[] {
  if (frameCount <= 0) throw new Error("入力フレームが空です。");
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    if (frameCount === 1) {
      out.push(0);
    } else if (frameCount >= count) {
      out.push(Math.min(frameCount - 1, Math.floor((i * frameCount) / count)));
    } else {
      out.push(Math.floor((i * frameCount) / count) % frameCount);
    }
  }
  return out;
}

function computeOpaqueBounds(buf: PixelBuffer): { x: number; y: number; w: number; h: number } | null {
  let minX = buf.width;
  let minY = buf.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < buf.height; y++) {
    for (let x = 0; x < buf.width; x++) {
      if (buf.rgba[(y * buf.width + x) * 4 + 3]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function cropBuffer(src: PixelBuffer, rx: number, ry: number, rw: number, rh: number): PixelBuffer {
  const out = new PixelBuffer(rw, rh);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const si = (ry + y) * src.width + (rx + x);
      const di = y * rw + x;
      const sp = si * 4;
      const dp = di * 4;
      out.rgba[dp] = src.rgba[sp]!;
      out.rgba[dp + 1] = src.rgba[sp + 1]!;
      out.rgba[dp + 2] = src.rgba[sp + 2]!;
      out.rgba[dp + 3] = src.rgba[sp + 3]!;
      copyPixelMeta(src, si, out, di, false);
    }
  }
  return out;
}

// ============================================================
// 2. img/system/Weapons1~3.png（SV 武器振り 3 コマ × 12 武器/ページ）
// ============================================================

export const RPGMAKER_WEAPON_CELL_W = 96;
export const RPGMAKER_WEAPON_CELL_H = 64;
export const RPGMAKER_WEAPONS_PER_PAGE = 12; // 2 列 × 6 行
export const RPGMAKER_WEAPON_SHEET_W = RPGMAKER_WEAPON_CELL_W * 6; // 576
export const RPGMAKER_WEAPON_SHEET_H = RPGMAKER_WEAPON_CELL_H * 6; // 384

export interface RpgMakerWeaponInput {
  readonly name: string;
  readonly source: string;
  readonly frames: readonly PixelBuffer[];
  /** 明示武器スロット（0 始まり、ページ横断可: 0..11 = Weapons1, 12..23 = Weapons2, 24..35 = Weapons3）。 */
  readonly slot?: number;
  readonly scale?: number;
  readonly align?: RpgMakerCellAlign;
  readonly flipX?: boolean;
  /** MZ の Sprite_Weapon は既定ワンショット 3 コマ振り（false）。 */
  readonly loop?: boolean;
}

export interface RpgMakerWeaponsOptions {
  readonly baseName?: string;
  readonly cellW?: number;
  readonly cellH?: number;
  readonly defaultScale?: number;
  readonly defaultAlign?: RpgMakerCellAlign;
  readonly defaultFlipX?: boolean;
}

export interface RpgMakerWeaponPlacement {
  readonly weaponId: number; // 1-based MZ weaponImageId
  readonly pageIndex: number; // 0-based (0 -> Weapons1)
  readonly slotInPage: number; // 0..11
  readonly name: string;
  readonly source: string;
  readonly scale: number;
  readonly frameIndices: readonly [number, number, number];
  readonly pixelRect: readonly [number, number, number, number];
}

export interface RpgMakerWeaponPageResult {
  readonly pageIndex: number;
  readonly fileName: string;
  readonly buffer: PixelBuffer;
  readonly placements: readonly RpgMakerWeaponPlacement[];
}

export interface RpgMakerWeaponsResult {
  readonly cellSize: readonly [number, number];
  readonly pages: readonly RpgMakerWeaponPageResult[];
  readonly placements: readonly RpgMakerWeaponPlacement[];
  readonly warnings: readonly string[];
}

/**
 * RPG ツクール MZ `img/system/Weapons1~3.png`（既定 576×384、96×64 セル、3 コマ × 12 武器/ページ）を組み立てる。
 * 配置が存在するページのみを出力し、既存の前ページ（例: `Weapons1.png`）を空白画像で破壊しない。
 */
export function assembleRpgMakerWeapons(
  entries: readonly RpgMakerWeaponInput[],
  options: RpgMakerWeaponsOptions = {},
): RpgMakerWeaponsResult {
  if (entries.length === 0) {
    throw new Error("Weapons シートに配置する武器を 1 つ以上指定してください。");
  }
  const baseName = validateRpgMakerFileStem(options.baseName ?? "Weapons", "Weapons baseName");
  const cellW = options.cellW ?? RPGMAKER_WEAPON_CELL_W;
  const cellH = options.cellH ?? RPGMAKER_WEAPON_CELL_H;
  if (!Number.isInteger(cellW) || cellW < 16 || cellW > 512 || !Number.isInteger(cellH) || cellH < 16 || cellH > 512) {
    throw new Error(`Weapons セルサイズ（${cellW}x${cellH}）は 16〜512 の整数で指定してください。`);
  }

  const warnings: string[] = [];
  if (cellW !== RPGMAKER_WEAPON_CELL_W || cellH !== RPGMAKER_WEAPON_CELL_H) {
    warnings.push(
      `Weapons セルサイズ ${cellW}x${cellH} は標準 MZ 規格（96x64）と異なります。標準ランタイムでは切り出しがずれるためカスタムプラグイン併用が必要です。`,
    );
  }

  const usedSlots = new Set<number>();
  const resolved: Array<{ globalSlot: number; entry: RpgMakerWeaponInput }> = [];
  const ordered = [
    ...entries.filter((e) => e.slot !== undefined),
    ...entries.filter((e) => e.slot === undefined),
  ];

  for (const e of ordered) {
    if (e.frames.length === 0) {
      throw new Error(`武器 "${e.name}" のフレームが空です。`);
    }
    let slot = e.slot;
    if (slot !== undefined) {
      if (!Number.isInteger(slot) || slot < 0 || slot >= 36) {
        throw new Error(`武器 "${e.name}" の slot (${slot}) は 0〜35 の整数で指定してください（Weapons1〜3）。`);
      }
      if (usedSlots.has(slot)) {
        throw new Error(`武器スロット ${slot} が重複しています（"${e.name}"）。`);
      }
    } else {
      slot = 0;
      while (slot < 36 && usedSlots.has(slot)) slot++;
      if (slot >= 36) {
        throw new Error(`Weapons1〜3 の上限（36 武器）を超えました（"${e.name}"）。`);
      }
    }
    usedSlots.add(slot);
    resolved.push({ globalSlot: slot, entry: e });
  }

  resolved.sort((a, b) => a.globalSlot - b.globalSlot);
  // 配置のあるページのみ生成する（slot=24 指定時に Weapons1/2 を空白上書きしない）
  const pageMap = new Map<number, { buffer: PixelBuffer; placements: RpgMakerWeaponPlacement[] }>();
  const allPlacements: RpgMakerWeaponPlacement[] = [];

  for (const { globalSlot, entry } of resolved) {
    const pageIndex = Math.floor(globalSlot / RPGMAKER_WEAPONS_PER_PAGE);
    const slotInPage = globalSlot % RPGMAKER_WEAPONS_PER_PAGE;
    const colBlock = Math.floor(slotInPage / 6); // 0 or 1
    const row = slotInPage % 6; // 0..5
    const baseX = colBlock * 3 * cellW;
    const baseY = row * cellH;
    // MZ Sprite_Weapon はワンショット 3 コマ振り（0 -> 1 -> 2）が標準
    const picked = pickRpgMakerSvThreeFrames(entry.frames.length, entry.loop === true);
    const align = entry.align ?? options.defaultAlign ?? "center";
    const flipX = entry.flipX ?? options.defaultFlipX ?? false;

    const first = entry.frames[picked[0]]!;
    const scale = resolveFitScale(
      first.width,
      first.height,
      cellW,
      cellH,
      entry.scale ?? options.defaultScale,
      `武器 "${entry.name}"`,
    );

    if (entry.frames.length < 3) {
      warnings.push(`武器 "${entry.name}": 入力フレームが ${entry.frames.length} コマのため、3 コマへ自動補完しました。`);
    }

    let pageObj = pageMap.get(pageIndex);
    if (!pageObj) {
      pageObj = { buffer: new PixelBuffer(cellW * 6, cellH * 6), placements: [] };
      pageMap.set(pageIndex, pageObj);
    }

    for (let f = 0; f < 3; f++) {
      const src = entry.frames[picked[f]!]!;
      if (src.width * scale > cellW || src.height * scale > cellH) {
        throw new Error(
          `武器 "${entry.name}" フレーム ${picked[f]} の拡大後サイズ（${src.width * scale}x${src.height * scale}）がセルサイズ（${cellW}x${cellH}）を超えています。`,
        );
      }
      const bakedSrc = bakeNormalOverrideIfNeeded(src);
      const scaled = scalePixelBufferNearest(bakedSrc, scale);
      const [ox, oy] = alignInCell(scaled.width, scaled.height, cellW, cellH, align);
      blitBuffer(scaled, pageObj.buffer, baseX + f * cellW + ox, baseY + oy, flipX);
    }

    const pl: RpgMakerWeaponPlacement = {
      weaponId: globalSlot + 1,
      pageIndex,
      slotInPage,
      name: entry.name,
      source: entry.source,
      scale,
      frameIndices: picked,
      pixelRect: [baseX, baseY, cellW * 3, cellH],
    };
    pageObj.placements.push(pl);
    allPlacements.push(pl);
  }

  const sortedPageIndices = [...pageMap.keys()].sort((a, b) => a - b);
  const pages: RpgMakerWeaponPageResult[] = sortedPageIndices.map((pageIndex) => {
    const p = pageMap.get(pageIndex)!;
    return {
      pageIndex,
      fileName: `${baseName}${pageIndex + 1}.png`,
      buffer: p.buffer,
      placements: p.placements,
    };
  });

  return {
    cellSize: [cellW, cellH],
    pages,
    placements: allPlacements,
    warnings,
  };
}

// ============================================================
// 3. img/system/States.png & img/system/Balloon.png（8 コマ横並びアニメ行シート）
// ============================================================

export const RPGMAKER_STATES_COLS = 8;
export const RPGMAKER_STATES_CELL_SIZE = 96;
export const RPGMAKER_STATES_DEFAULT_ROWS = 10;

export const RPGMAKER_BALLOON_COLS = 8;
export const RPGMAKER_BALLOON_CELL_SIZE = 48;
export const RPGMAKER_BALLOON_DEFAULT_ROWS = 15;

export interface RpgMakerRowAnimInput {
  readonly name: string;
  readonly source: string;
  readonly frames: readonly PixelBuffer[];
  /** 明示行番号（0 始まり）。省略時は空き行または既存ベース末尾の次行へ自動配置。 */
  readonly row?: number;
  readonly scale?: number;
  readonly align?: RpgMakerCellAlign;
}

export interface RpgMakerRowAnimOptions {
  readonly kind: "states" | "balloon";
  readonly cellSize?: number;
  readonly minRows?: number;
  readonly defaultScale?: number;
  readonly defaultAlign?: RpgMakerCellAlign;
  /** 既存 States.png / Balloon.png へ非破壊追記する場合のベース画像。 */
  readonly baseBuffer?: PixelBuffer;
  readonly allowOverwriteBase?: boolean;
}

export interface RpgMakerRowAnimPlacement {
  readonly row: number; // 0-based row index (MZ overlayId / balloonId = row + 1)
  readonly mzId: number; // 1-based ID in MZ editor
  readonly name: string;
  readonly source: string;
  readonly scale: number;
  readonly frameIndices: readonly number[];
  readonly pixelRect: readonly [number, number, number, number];
}

export interface RpgMakerRowAnimResult {
  readonly kind: "states" | "balloon";
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;
  readonly buffer: PixelBuffer;
  readonly placements: readonly RpgMakerRowAnimPlacement[];
  readonly warnings: readonly string[];
}

function isRowOccupied(buf: PixelBuffer, row: number, cellSize: number): boolean {
  const y0 = row * cellSize;
  const y1 = Math.min(buf.height, y0 + cellSize);
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < buf.width; x++) {
      if (buf.rgba[(y * buf.width + x) * 4 + 3]! > 0) return true;
    }
  }
  return false;
}

/**
 * RPG ツクール MZ `img/system/States.png`（8 列 × N 行 @ 96px）および
 * `img/system/Balloon.png`（8 列 × N 行 @ 48px）を組み立てる。
 */
export function assembleRpgMakerRowAnimSheet(
  entries: readonly RpgMakerRowAnimInput[],
  options: RpgMakerRowAnimOptions,
): RpgMakerRowAnimResult {
  const kindLabel = options.kind === "states" ? "States" : "Balloon";
  if (entries.length === 0) {
    throw new Error(`${kindLabel} シートに配置するアニメを 1 つ以上指定してください。`);
  }
  const cols = 8;
  const nativeCell = options.kind === "states" ? RPGMAKER_STATES_CELL_SIZE : RPGMAKER_BALLOON_CELL_SIZE;
  const cellSize = options.cellSize ?? nativeCell;
  if (!Number.isInteger(cellSize) || cellSize < 16 || cellSize > 256) {
    throw new Error(`${kindLabel} の cellSize (${cellSize}) は 16〜256 の整数で指定してください。`);
  }
  // PNG デコーダ上限（4096px）と整合する最大行数を厳密保証し、--base 往復不能や OOM を防ぐ
  const maxRows = Math.min(256, Math.floor(RPGMAKER_MAX_PNG_DIMENSION / cellSize));
  const warnings: string[] = [];
  if (cellSize !== nativeCell) {
    warnings.push(
      `${kindLabel} セルサイズ ${cellSize}px は標準 MZ 規格（${nativeCell}px）と異なります。標準ランタイムでは切り出しがずれるためカスタムプラグイン併用が必要です。`,
    );
  }
  if (options.minRows !== undefined) {
    if (!Number.isInteger(options.minRows) || options.minRows < 1 || options.minRows > maxRows) {
      throw new Error(
        `${kindLabel} の minRows (${options.minRows}) は 1〜${maxRows} の整数で指定してください（高さ上限 ${RPGMAKER_MAX_PNG_DIMENSION}px）。`,
      );
    }
  }

  const sheetW = cols * cellSize;
  let baseRows = 0;
  const occupiedBaseRows = new Set<number>();
  if (options.baseBuffer) {
    if (options.baseBuffer.width !== sheetW) {
      throw new Error(
        `既存 ${kindLabel}.png の幅（${options.baseBuffer.width}px）が期待値（${sheetW}px = 8×${cellSize}）と一致しません。`,
      );
    }
    if (options.baseBuffer.height % cellSize !== 0) {
      throw new Error(
        `既存 ${kindLabel}.png の高さ（${options.baseBuffer.height}px）がセルサイズ（${cellSize}px）の整数倍ではありません。`,
      );
    }
    baseRows = options.baseBuffer.height / cellSize;
    if (baseRows > maxRows) {
      throw new Error(`既存 ${kindLabel}.png の行数（${baseRows}）が上限（${maxRows} 行）を超えています。`);
    }
    for (let r = 0; r < baseRows; r++) {
      if (isRowOccupied(options.baseBuffer, r, cellSize)) occupiedBaseRows.add(r);
    }
  }

  const usedRows = new Set<number>();
  const resolved: Array<{ row: number; entry: RpgMakerRowAnimInput }> = [];
  const ordered = [
    ...entries.filter((e) => e.row !== undefined),
    ...entries.filter((e) => e.row === undefined),
  ];

  for (const e of ordered) {
    if (e.frames.length === 0) {
      throw new Error(`${kindLabel} "${e.name}" のフレームが空です。`);
    }
    let row = e.row;
    if (row !== undefined) {
      if (!Number.isInteger(row) || row < 0 || row >= maxRows) {
        throw new Error(
          `${kindLabel} "${e.name}" の row (${row}) は 0〜${maxRows - 1} の整数で指定してください（高さ上限 ${RPGMAKER_MAX_PNG_DIMENSION}px）。`,
        );
      }
      if (usedRows.has(row)) {
        throw new Error(`${kindLabel} の行 ${row} が重複しています（"${e.name}"）。`);
      }
      if (occupiedBaseRows.has(row) && !options.allowOverwriteBase) {
        throw new Error(
          `${kindLabel} の行 ${row} は既存画像で使用中です（"${e.name}"）。上書きするには --allow-overwrite-base を指定してください。`,
        );
      }
    } else {
      row = 0;
      while (usedRows.has(row) || occupiedBaseRows.has(row)) row++;
      if (row >= maxRows) {
        throw new Error(`${kindLabel} の行数上限（${maxRows} 行 / ${RPGMAKER_MAX_PNG_DIMENSION}px）を超えました。`);
      }
    }
    usedRows.add(row);
    resolved.push({ row, entry: e });
  }

  resolved.sort((a, b) => a.row - b.row);
  const maxEntryRow = Math.max(...resolved.map((r) => r.row));
  const defaultMinRows =
    options.minRows ??
    Math.min(maxRows, options.kind === "states" ? RPGMAKER_STATES_DEFAULT_ROWS : RPGMAKER_BALLOON_DEFAULT_ROWS);
  const totalRows = Math.max(defaultMinRows, baseRows, maxEntryRow + 1);
  const out = new PixelBuffer(sheetW, totalRows * cellSize);
  if (options.baseBuffer) {
    blitBuffer(options.baseBuffer, out, 0, 0);
  }

  const placements: RpgMakerRowAnimPlacement[] = [];

  for (const { row, entry } of resolved) {
    if (occupiedBaseRows.has(row) && options.allowOverwriteBase) {
      clearRect(out, 0, row * cellSize, sheetW, cellSize);
    }
    const indices = sampleFrameIndices(entry.frames.length, cols);
    const align = entry.align ?? options.defaultAlign ?? "center";
    const first = entry.frames[indices[0]!]!;
    const scale = resolveFitScale(
      first.width,
      first.height,
      cellSize,
      cellSize,
      entry.scale ?? options.defaultScale,
      `${kindLabel} "${entry.name}"`,
    );

    if (entry.frames.length === 1) {
      warnings.push(`${kindLabel} "${entry.name}": 静止画（1 コマ）を全 8 コマへ展開しました。`);
    }

    for (let c = 0; c < cols; c++) {
      const src = entry.frames[indices[c]!]!;
      if (src.width * scale > cellSize || src.height * scale > cellSize) {
        throw new Error(
          `${kindLabel} "${entry.name}" フレーム ${indices[c]} の拡大後サイズ（${src.width * scale}x${src.height * scale}）がセルサイズ（${cellSize}px）を超えています。`,
        );
      }
      const bakedSrc = bakeNormalOverrideIfNeeded(src);
      const scaled = scalePixelBufferNearest(bakedSrc, scale);
      const [ox, oy] = alignInCell(scaled.width, scaled.height, cellSize, cellSize, align);
      blitBuffer(scaled, out, c * cellSize + ox, row * cellSize + oy);
    }

    placements.push({
      row,
      mzId: row + 1,
      name: entry.name,
      source: entry.source,
      scale,
      frameIndices: indices,
      pixelRect: [0, row * cellSize, sheetW, cellSize],
    });
  }

  return {
    kind: options.kind,
    cellSize,
    cols,
    rows: totalRows,
    buffer: out,
    placements,
    warnings,
  };
}

// ============================================================
// 4. img/enemies/ & img/sv_enemies/（敵キャラ単体出力）
// ============================================================

export type RpgMakerEnemyView = "front" | "sv";

export interface RpgMakerEnemyOptions {
  readonly name: string;
  readonly source: string;
  readonly view?: RpgMakerEnemyView;
  /** 明示整数拡大倍率（1〜16）。省略時は targetHeight または既定値から算出。 */
  readonly scale?: number;
  /** 目標高さ目安（px）。scale 未指定時、この高さ以下に収まる最大整数倍率を選ぶ。 */
  readonly targetHeight?: number;
  /** 透明余白を自動トリミングするか（既定 true）。 */
  readonly trim?: boolean;
  /** トリム後の周囲余白 px（既定 2）。 */
  readonly padPx?: number;
  /** 水平反転（MZ の sv_enemies は右向き標準のため、左向き素材を右向きにする際に使用）。 */
  readonly flipX?: boolean;
  /** 足元に 1x ピクセルグリッド準拠の接地楕円影を描画するか（既定 false）。 */
  readonly shadow?: boolean;
  /** Phase 38: サイズ超過警告の基準とする画面幅（既定 816）。 */
  readonly screenWidth?: number;
  /** Phase 38: サイズ超過警告の基準とする画面高さ（既定 624）。 */
  readonly screenHeight?: number;
}

export interface RpgMakerEnemyResult {
  readonly name: string;
  readonly source: string;
  readonly view: RpgMakerEnemyView;
  readonly folder: "img/enemies/" | "img/sv_enemies/";
  readonly buffer: PixelBuffer;
  readonly scale: number;
  readonly trimmedRect: readonly [number, number, number, number];
  readonly warnings: readonly string[];
}

/** RPG ツクール MZ `img/enemies/`・`img/sv_enemies/` 用の敵キャラ単体 PNG バッファを生成する。 */
export function assembleRpgMakerEnemy(
  frame: PixelBuffer,
  options: RpgMakerEnemyOptions,
): RpgMakerEnemyResult {
  const view: RpgMakerEnemyView = options.view ?? "front";
  const padPx = options.padPx ?? 2;
  if (!Number.isInteger(padPx) || padPx < 0 || padPx > 64) {
    throw new Error(`padPx (${padPx}) は 0〜64 の整数で指定してください。`);
  }
  const warnings: string[] = [];

  const bounds = computeOpaqueBounds(frame);
  if (!bounds) {
    throw new Error(`敵キャラ "${options.name}" の描画フレームが完全に透明です。`);
  }
  const useTrim = options.trim !== false;
  const bakedFrame = bakeNormalOverrideIfNeeded(frame);
  const work = useTrim ? cropBuffer(bakedFrame, bounds.x, bounds.y, bounds.w, bounds.h) : bakedFrame;

  let scale: number;
  if (options.scale !== undefined) {
    if (!Number.isInteger(options.scale) || options.scale < 1 || options.scale > 16) {
      throw new Error(`敵キャラ "${options.name}" の scale (${options.scale}) は 1〜16 の整数で指定してください。`);
    }
    scale = options.scale;
  } else if (options.targetHeight !== undefined) {
    if (!Number.isInteger(options.targetHeight) || options.targetHeight < 16 || options.targetHeight > 1024) {
      throw new Error(`targetHeight (${options.targetHeight}) は 16〜1024 の整数で指定してください。`);
    }
    scale = Math.max(1, Math.min(16, Math.floor(options.targetHeight / work.height)));
  } else {
    scale = Math.max(1, Math.min(4, Math.floor(288 / Math.max(work.width, work.height))));
  }

  // 影は 1x ピクセルグリッドで合成してから整数拡大することでミクセル発生・padPx 浸食を完全防止する
  const shadowRows1x = options.shadow ? Math.max(2, Math.round(Math.min(4, work.height * 0.14))) : 0;
  const logicalW = work.width;
  const logicalH = work.height + shadowRows1x;
  const projW = logicalW * scale + padPx * 2;
  const projH = logicalH * scale + padPx * 2;

  // 巨大中間バッファの確保前に出力サイズ上限を先行検証する
  if (projW > 2048 || projH > 2048) {
    throw new Error(`敵キャラ "${options.name}" の出力サイズ（${projW}x${projH}）が上限 2048px を超えています。`);
  }
  const hasExplicitScreen = options.screenWidth !== undefined || options.screenHeight !== undefined;
  const screenW = options.screenWidth ?? RPGMAKER_BATTLEBACK_SCREEN_W;
  const screenH = options.screenHeight ?? RPGMAKER_BATTLEBACK_SCREEN_H;
  if (!Number.isInteger(screenW) || screenW < 64 || screenW > 4096 || !Number.isInteger(screenH) || screenH < 64 || screenH > 4096) {
    throw new Error(`画面基準解像度（${screenW}x${screenH}）は 64〜4096 の整数で指定してください。`);
  }
  if (projW > screenW || projH > screenH) {
    warnings.push(
      hasExplicitScreen
        ? `敵キャラ "${options.name}" の出力サイズ（${projW}x${projH}）が基準画面サイズ（${screenW}x${screenH}）より大きいです。`
        : `敵キャラ "${options.name}" の出力サイズ（${projW}x${projH}）が MZ 標準画面サイズ（816x624）より大きいです。`,
    );
  }

  const logicalBuf = new PixelBuffer(logicalW, logicalH);
  if (options.shadow) {
    const cx = logicalW / 2;
    const ry = Math.max(1, shadowRows1x * 0.9);
    const cy = logicalH - ry;
    const rx = Math.max(2, logicalW * 0.36);
    for (let y = Math.max(0, Math.floor(cy - ry)); y < logicalH; y++) {
      for (let x = 0; x < logicalW; x++) {
        const nx = (x + 0.5 - cx) / rx;
        const ny = (y + 0.5 - cy) / ry;
        if (nx * nx + ny * ny <= 1.0) {
          const si = y * logicalW + x;
          const p = si * 4;
          logicalBuf.rgba[p] = 10;
          logicalBuf.rgba[p + 1] = 12;
          logicalBuf.rgba[p + 2] = 22;
          logicalBuf.rgba[p + 3] = 128;
          logicalBuf.flags[si] = FLAG_SHADOW;
        }
      }
    }
  }
  blitBuffer(work, logicalBuf, 0, 0, options.flipX === true);

  const scaled = scalePixelBufferNearest(logicalBuf, scale);
  const out = new PixelBuffer(projW, projH);
  blitBuffer(scaled, out, padPx, padPx, false);

  return {
    name: options.name,
    source: options.source,
    view,
    folder: view === "sv" ? "img/sv_enemies/" : "img/enemies/",
    buffer: out,
    scale,
    trimmedRect: useTrim ? [bounds.x, bounds.y, bounds.w, bounds.h] : [0, 0, frame.width, frame.height],
    warnings,
  };
}

// ============================================================
// 5. img/battlebacks1/ & img/battlebacks2/（MZ 戦闘背景 1000×740）
// ============================================================

export const RPGMAKER_BATTLEBACK_DEFAULT_W = 1000;
export const RPGMAKER_BATTLEBACK_DEFAULT_H = 740;
export const RPGMAKER_BATTLEBACK_SCREEN_W = 816;
export const RPGMAKER_BATTLEBACK_SCREEN_H = 624;

export type RpgMakerBattlebackLayer = 1 | 2;
export type RpgMakerBattlebackFit = "cover" | "contain" | "tile";

export interface RpgMakerBattlebackOptions {
  readonly name: string;
  readonly source: string;
  readonly layer?: RpgMakerBattlebackLayer;
  readonly width?: number;
  readonly height?: number;
  /** 厳密整数拡大倍率（省略時は fit に合わせて自動算出）。 */
  readonly scale?: number;
  /** フィット方式（既定 "cover": 整数拡大で画面を満たして中央クロップ）。 */
  readonly fit?: RpgMakerBattlebackFit;
  /** contain / 透過時の背景塗りつぶし色（HEX、省略時は透明）。 */
  readonly bgColor?: string;
  /** Phase 38: ゲーム基準画面幅（1280 等。省略時は 816、または 1280x720 以上のワイド戦闘背景時は出力幅）。 */
  readonly screenWidth?: number;
  /** Phase 38: ゲーム基準画面高さ（720 等。省略時は 624、または 1280x720 以上のワイド戦闘背景時は出力高さ）。 */
  readonly screenHeight?: number;
}

export interface RpgMakerBattlebackResult {
  readonly name: string;
  readonly source: string;
  readonly layer: RpgMakerBattlebackLayer;
  readonly folder: "img/battlebacks1/" | "img/battlebacks2/";
  readonly buffer: PixelBuffer;
  readonly scale: number;
  readonly fit: RpgMakerBattlebackFit;
  /** Front-View（rmmz_sprites.js `adjustPosition`: y=0）の 816×624 切り出し領域。 */
  readonly frontSafeRect: readonly [number, number, number, number];
  /** Side-View（rmmz_sprites.js `adjustPosition`: 下端揃え y=H-624）の 816×624 切り出し領域。 */
  readonly svSafeRect: readonly [number, number, number, number];
  /** Front-View と Side-View の両方で確実に見える共通安全領域（1000×740 時は [92, 116, 816, 508]）。 */
  readonly safeRect: readonly [number, number, number, number];
  readonly warnings: readonly string[];
}

/**
 * RPG ツクール MZ `img/battlebacks1/`（床）・`img/battlebacks2/`（壁・遠景）を
 * ミクセルゼロの厳密整数拡大・直接境界サンプリング（巨大中間バッファ不要）で生成する。
 */
export function assembleRpgMakerBattleback(
  src: PixelBuffer,
  options: RpgMakerBattlebackOptions,
): RpgMakerBattlebackResult {
  const layer: RpgMakerBattlebackLayer = options.layer === 2 ? 2 : 1;
  const width = options.width ?? RPGMAKER_BATTLEBACK_DEFAULT_W;
  const height = options.height ?? RPGMAKER_BATTLEBACK_DEFAULT_H;
  if (!Number.isInteger(width) || width < 64 || width > 2048 || !Number.isInteger(height) || height < 64 || height > 2048) {
    throw new Error(`戦闘背景サイズ（${width}x${height}）は 64〜2048 の整数で指定してください。`);
  }
  const fit: RpgMakerBattlebackFit = options.fit ?? "cover";
  const warnings: string[] = [];

  const hasExplicitScreen = options.screenWidth !== undefined || options.screenHeight !== undefined;
  if (
    options.screenWidth !== undefined &&
    (!Number.isInteger(options.screenWidth) || options.screenWidth < 64 || options.screenWidth > 4096)
  ) {
    throw new Error(`screenWidth (${options.screenWidth}) は 64〜4096 の整数で指定してください。`);
  }
  if (
    options.screenHeight !== undefined &&
    (!Number.isInteger(options.screenHeight) || options.screenHeight < 64 || options.screenHeight > 4096)
  ) {
    throw new Error(`screenHeight (${options.screenHeight}) は 64〜4096 の整数で指定してください。`);
  }
  // 16:9 / 16:10 等のワイド解像度（幅>=1280, 高さ>=720, アスペクト比>=1.5）は自動的に出力サイズを基準解像度とする
  const isWideAspect = width >= 1280 && height >= 720 && width / height >= 1.5;
  const screenW = options.screenWidth ?? (isWideAspect ? width : RPGMAKER_BATTLEBACK_SCREEN_W);
  const screenH = options.screenHeight ?? (isWideAspect ? height : RPGMAKER_BATTLEBACK_SCREEN_H);

  if (hasExplicitScreen) {
    if (width < screenW || height < screenH) {
      warnings.push(
        `戦闘背景サイズ ${width}x${height} は指定画面解像度（${screenW}x${screenH}）未満です。Sprite_Battleback.adjustPosition が自動非整数拡大するため ${screenW}x${screenH} 以上を推奨します。`,
      );
    }
  } else if (!isWideAspect && (width < RPGMAKER_BATTLEBACK_DEFAULT_W || height < RPGMAKER_BATTLEBACK_DEFAULT_H)) {
    warnings.push(
      `戦闘背景サイズ ${width}x${height} は MZ 標準規格（1000x740）未満です。Sprite_Battleback.adjustPosition が自動非整数拡大するため 1000x740 を推奨します。`,
    );
  }

  let scale: number;
  if (options.scale !== undefined) {
    if (!Number.isInteger(options.scale) || options.scale < 1 || options.scale > 16) {
      throw new Error(`戦闘背景 "${options.name}" の scale (${options.scale}) は 1〜16 の整数で指定してください。`);
    }
    scale = options.scale;
  } else if (fit === "cover") {
    scale = Math.max(1, Math.min(16, Math.ceil(Math.max(width / src.width, height / src.height))));
  } else if (fit === "contain") {
    scale = Math.max(1, Math.min(16, Math.floor(Math.min(width / src.width, height / src.height))));
  } else {
    scale = src.width <= 48 ? 3 : src.width <= 128 ? 2 : 1;
  }

  const bakedSrc = bakeNormalOverrideIfNeeded(src, { tile: fit === "tile" });
  const out = new PixelBuffer(width, height);
  if (options.bgColor) {
    const parsedBg = parseRpgMakerHexColor(options.bgColor);
    if (!parsedBg) {
      throw new Error(`bgColor "${options.bgColor}" は #RRGGBB または #RRGGBBAA 形式で指定してください。`);
    }
    fillBgColor(out, parsedBg);
    if (parsedBg[3] > 0) {
      const norm = out.ensureNormalOverride();
      for (let i = 0; i < norm.length; i += 4) {
        norm[i] = 128;
        norm[i + 1] = 128;
        norm[i + 2] = 255;
        norm[i + 3] = parsedBg[3];
      }
    }
  }

  const scaledW = bakedSrc.width * scale;
  const scaledH = bakedSrc.height * scale;

  // 巨大中間バッファを確保せず、出力領域（最大 2048x2048）へ直接整数最近傍サンプリングする
  if (fit === "tile") {
    for (let y = 0; y < height; y++) {
      const sy = Math.floor((y % scaledH) / scale);
      for (let x = 0; x < width; x++) {
        const sx = Math.floor((x % scaledW) / scale);
        const si = sy * bakedSrc.width + sx;
        const di = y * width + x;
        const sp = si * 4;
        const dp = di * 4;
        const sa = bakedSrc.rgba[sp + 3]!;
        const prevDa = out.rgba[dp + 3]!;
        blendPixelOver(out.rgba, dp, bakedSrc.rgba[sp]!, bakedSrc.rgba[sp + 1]!, bakedSrc.rgba[sp + 2]!, sa);
        if (sa > 0) copyPixelMeta(bakedSrc, si, out, di, false, sa, prevDa);
      }
    }
  } else {
    const ox = Math.floor((width - scaledW) / 2);
    const oy = Math.floor((height - scaledH) / 2);
    const x0 = Math.max(0, ox);
    const y0 = Math.max(0, oy);
    const x1 = Math.min(width, ox + scaledW);
    const y1 = Math.min(height, oy + scaledH);
    for (let y = y0; y < y1; y++) {
      const sy = Math.floor((y - oy) / scale);
      for (let x = x0; x < x1; x++) {
        const sx = Math.floor((x - ox) / scale);
        const si = sy * bakedSrc.width + sx;
        const di = y * width + x;
        const sp = si * 4;
        const dp = di * 4;
        const sa = bakedSrc.rgba[sp + 3]!;
        const prevDa = out.rgba[dp + 3]!;
        blendPixelOver(out.rgba, dp, bakedSrc.rgba[sp]!, bakedSrc.rgba[sp + 1]!, bakedSrc.rgba[sp + 2]!, sa);
        if (sa > 0) copyPixelMeta(bakedSrc, si, out, di, false, sa, prevDa);
      }
    }
    if (fit === "cover" && (scaledW < width || scaledH < height)) {
      warnings.push(
        `戦闘背景 "${options.name}": scale=${scale}x の拡大後サイズ（${scaledW}x${scaledH}）が目標サイズ（${width}x${height}）未満のため余白が生じます。`,
      );
    }
    if (fit === "contain" && (scaledW > width || scaledH > height)) {
      warnings.push(
        `戦闘背景 "${options.name}": scale=${scale}x の拡大後サイズ（${scaledW}x${scaledH}）が目標サイズ（${width}x${height}）を超えるため端が切り取られます。`,
      );
    }
  }

  // rmmz_sprites.js Sprite_Battleback.prototype.adjustPosition 準拠:
  // 横方向は中央揃え、縦方向は Front-View で上端(y=0)・Side-View で下端(y=height-screenH)基準。
  const ratioX = screenW / width;
  const ratioY = screenH / height;
  const runtimeScale = Math.max(1, ratioX, ratioY);
  const visW = Math.min(width, Math.round(screenW / runtimeScale));
  const visH = Math.min(height, Math.round(screenH / runtimeScale));
  const safeX = Math.floor((width - visW) / 2);
  const frontSafeRect: readonly [number, number, number, number] = [safeX, 0, visW, visH];
  const svTop = Math.max(0, height - visH);
  const svSafeRect: readonly [number, number, number, number] = [safeX, svTop, visW, visH];
  const sharedBottom = Math.min(height, visH);
  const sharedH = Math.max(0, sharedBottom - svTop);
  const safeRect: readonly [number, number, number, number] = [
    safeX,
    sharedH > 0 ? svTop : 0,
    sharedH > 0 ? visW : 0,
    sharedH,
  ];

  return {
    name: options.name,
    source: options.source,
    layer,
    folder: layer === 2 ? "img/battlebacks2/" : "img/battlebacks1/",
    buffer: out,
    scale,
    fit,
    frontSafeRect,
    svSafeRect,
    safeRect,
    warnings,
  };
}

/** 戦闘背景の事前抽出チャンネル画像（composeScene の normalFrames / emissiveFrames / specularFrames 等）を Albedo と同一座標で整数最近傍サンプリングする。 */
export function scaleRpgMakerBattlebackChannel(
  src: PixelBuffer,
  width: number,
  height: number,
  scale: number,
  fit: RpgMakerBattlebackFit,
  bgFill?: Rgba,
): PixelBuffer {
  const out = new PixelBuffer(width, height);
  if (bgFill && bgFill[3] > 0) {
    fillBgColor(out, bgFill);
  }
  const scaledW = src.width * scale;
  const scaledH = src.height * scale;
  if (fit === "tile") {
    for (let y = 0; y < height; y++) {
      const sy = Math.floor((y % scaledH) / scale);
      for (let x = 0; x < width; x++) {
        const sx = Math.floor((x % scaledW) / scale);
        const sp = (sy * src.width + sx) * 4;
        const dp = (y * width + x) * 4;
        if (src.rgba[sp + 3]! > 0 || !bgFill) {
          out.rgba[dp] = src.rgba[sp]!;
          out.rgba[dp + 1] = src.rgba[sp + 1]!;
          out.rgba[dp + 2] = src.rgba[sp + 2]!;
          out.rgba[dp + 3] = src.rgba[sp + 3]!;
        }
      }
    }
  } else {
    const ox = Math.floor((width - scaledW) / 2);
    const oy = Math.floor((height - scaledH) / 2);
    const x0 = Math.max(0, ox);
    const y0 = Math.max(0, oy);
    const x1 = Math.min(width, ox + scaledW);
    const y1 = Math.min(height, oy + scaledH);
    for (let y = y0; y < y1; y++) {
      const sy = Math.floor((y - oy) / scale);
      for (let x = x0; x < x1; x++) {
        const sx = Math.floor((x - ox) / scale);
        const sp = (sy * src.width + sx) * 4;
        const dp = (y * width + x) * 4;
        if (src.rgba[sp + 3]! > 0 || !bgFill) {
          out.rgba[dp] = src.rgba[sp]!;
          out.rgba[dp + 1] = src.rgba[sp + 1]!;
          out.rgba[dp + 2] = src.rgba[sp + 2]!;
          out.rgba[dp + 3] = src.rgba[sp + 3]!;
        }
      }
    }
  }
  return out;
}
