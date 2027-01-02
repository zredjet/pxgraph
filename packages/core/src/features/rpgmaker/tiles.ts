// Phase 30: RPG ツクール MZ 48px（16/24/32/48px 可変）タイル・オートタイル変換＆シートアセンブラ。
// 純粋な TypeScript（Node・ブラウザ両対応、外部依存ゼロ、完全決定的）。
// RPG ツクール MZ 公式 rmmz_core.js（Tilemap.FLOOR_AUTOTILE_TABLE / WALL_AUTOTILE_TABLE /
// WATERFALL_AUTOTILE_TABLE）と 1 ピクセル誤差なく一致するハーフタイル配置・シミュレーションを実装する。

import { AUTOTILE_16_MASKS, AUTOTILE_47_MASKS } from "../../nodes/pattern/autotile";
import { PixelBuffer } from "../../render/buffer";
import { bakeNormalOverrideIfNeeded, copyPixelMeta } from "../../render/channels";

const BIT_N = 1;
const BIT_NE = 2;
const BIT_E = 4;
const BIT_SE = 8;
const BIT_S = 16;
const BIT_SW = 32;
const BIT_W = 64;
const BIT_NW = 128;

/** RPG ツクール MZ がネイティブ対応するタイルサイズ（既定 48px）。 */
export const RPGMAKER_TILE_SIZES = [16, 24, 32, 48] as const;
export type RpgMakerTileSize = (typeof RPGMAKER_TILE_SIZES)[number];

/** RPG ツクール MZ タイルセットシート種別（A1〜A5、B〜E）。 */
export const RPGMAKER_SHEET_KINDS = ["A1", "A2", "A3", "A4", "A5", "B", "C", "D", "E"] as const;
export type RpgMakerSheetKind = (typeof RPGMAKER_SHEET_KINDS)[number];

export type RpgMakerAutotileSourceLayout = "blob47" | "bitmask16" | "wall16" | "single";

export type HalfTileCoord = readonly [number, number];
export type AutotileQuad = readonly [HalfTileCoord, HalfTileCoord, HalfTileCoord, HalfTileCoord];

export function isRpgMakerTileSize(n: number): n is RpgMakerTileSize {
  return n === 16 || n === 24 || n === 32 || n === 48;
}

export function isRpgMakerSheetKind(s: string): s is RpgMakerSheetKind {
  return (RPGMAKER_SHEET_KINDS as readonly string[]).includes(s);
}

/**
 * RPG ツクール MZ 公式 `Tilemap.FLOOR_AUTOTILE_TABLE`（全 48 形状）。
 * 各要素は `[TL, TR, BL, BR]` のハーフタイル座標 `[qx, qy]`（`2T×3T` ブロック内の `0..3 × 0..5`）。
 */
export const RPGMAKER_FLOOR_TABLE: readonly AutotileQuad[] = [
  // 0..15: 4 辺すべて接続（欠損内角ビット: NW=1, NE=2, SE=4, SW=8）
  [[2, 4], [1, 4], [2, 3], [1, 3]],
  [[2, 0], [1, 4], [2, 3], [1, 3]],
  [[2, 4], [3, 0], [2, 3], [1, 3]],
  [[2, 0], [3, 0], [2, 3], [1, 3]],
  [[2, 4], [1, 4], [2, 3], [3, 1]],
  [[2, 0], [1, 4], [2, 3], [3, 1]],
  [[2, 4], [3, 0], [2, 3], [3, 1]],
  [[2, 0], [3, 0], [2, 3], [3, 1]],
  [[2, 4], [1, 4], [2, 1], [1, 3]],
  [[2, 0], [1, 4], [2, 1], [1, 3]],
  [[2, 4], [3, 0], [2, 1], [1, 3]],
  [[2, 0], [3, 0], [2, 1], [1, 3]],
  [[2, 4], [1, 4], [2, 1], [3, 1]],
  [[2, 0], [1, 4], [2, 1], [3, 1]],
  [[2, 4], [3, 0], [2, 1], [3, 1]],
  [[2, 0], [3, 0], [2, 1], [3, 1]],
  // 16..19: W 露出（欠損内角: NE=1, SE=2）
  [[0, 4], [1, 4], [0, 3], [1, 3]],
  [[0, 4], [3, 0], [0, 3], [1, 3]],
  [[0, 4], [1, 4], [0, 3], [3, 1]],
  [[0, 4], [3, 0], [0, 3], [3, 1]],
  // 20..23: N 露出（欠損内角: SE=1, SW=2）
  [[2, 2], [1, 2], [2, 3], [1, 3]],
  [[2, 2], [1, 2], [2, 3], [3, 1]],
  [[2, 2], [1, 2], [2, 1], [1, 3]],
  [[2, 2], [1, 2], [2, 1], [3, 1]],
  // 24..27: E 露出（欠損内角: SW=1, NW=2）
  [[2, 4], [3, 4], [2, 3], [3, 3]],
  [[2, 4], [3, 4], [2, 1], [3, 3]],
  [[2, 0], [3, 4], [2, 3], [3, 3]],
  [[2, 0], [3, 4], [2, 1], [3, 3]],
  // 28..31: S 露出（欠損内角: NW=1, NE=2）
  [[2, 4], [1, 4], [2, 5], [1, 5]],
  [[2, 0], [1, 4], [2, 5], [1, 5]],
  [[2, 4], [3, 0], [2, 5], [1, 5]],
  [[2, 0], [3, 0], [2, 5], [1, 5]],
  // 32: W+E 露出（縦通路）, 33: N+S 露出（横通路）
  [[0, 4], [3, 4], [0, 3], [3, 3]],
  [[2, 2], [1, 2], [2, 5], [1, 5]],
  // 34..35: W+N 露出（SE 内角有無）
  [[0, 2], [1, 2], [0, 3], [1, 3]],
  [[0, 2], [1, 2], [0, 3], [3, 1]],
  // 36..37: N+E 露出（SW 内角有無）
  [[2, 2], [3, 2], [2, 3], [3, 3]],
  [[2, 2], [3, 2], [2, 1], [3, 3]],
  // 38..39: E+S 露出（NW 内角有無）
  [[2, 4], [3, 4], [2, 5], [3, 5]],
  [[2, 0], [3, 4], [2, 5], [3, 5]],
  // 40..41: S+W 露出（NE 内角有無）
  [[0, 4], [1, 4], [0, 5], [1, 5]],
  [[0, 4], [3, 0], [0, 5], [1, 5]],
  // 42..45: 3 辺露出（先端キャップ: N, W, S, E）
  [[0, 2], [3, 2], [0, 3], [3, 3]],
  [[0, 2], [1, 2], [0, 5], [1, 5]],
  [[0, 4], [3, 4], [0, 5], [3, 5]],
  [[2, 2], [3, 2], [2, 5], [3, 5]],
  // 46: 4 辺すべて露出（孤立 1×1 島）
  [[0, 2], [3, 2], [0, 5], [3, 5]],
  // 47: フォールバック（アイコンセル）
  [[0, 0], [1, 0], [0, 1], [1, 1]],
];

/**
 * RPG ツクール MZ 公式 `Tilemap.WALL_AUTOTILE_TABLE`（全 16 形状）。
 * ビット構成: `W露出=1, N露出=2, E露出=4, S露出=8`。`2T×2T` ブロック内の `0..3 × 0..3`。
 */
export const RPGMAKER_WALL_TABLE: readonly AutotileQuad[] = [
  [[2, 2], [1, 2], [2, 1], [1, 1]], // 0: なし
  [[0, 2], [1, 2], [0, 1], [1, 1]], // 1: W
  [[2, 0], [1, 0], [2, 1], [1, 1]], // 2: N
  [[0, 0], [1, 0], [0, 1], [1, 1]], // 3: W+N
  [[2, 2], [3, 2], [2, 1], [3, 1]], // 4: E
  [[0, 2], [3, 2], [0, 1], [3, 1]], // 5: W+E
  [[2, 0], [3, 0], [2, 1], [3, 1]], // 6: N+E
  [[0, 0], [3, 0], [0, 1], [3, 1]], // 7: W+N+E
  [[2, 2], [1, 2], [2, 3], [1, 3]], // 8: S
  [[0, 2], [1, 2], [0, 3], [1, 3]], // 9: W+S
  [[2, 0], [1, 0], [2, 3], [1, 3]], // 10: N+S
  [[0, 0], [1, 0], [0, 3], [1, 3]], // 11: W+N+S
  [[2, 2], [3, 2], [2, 3], [3, 3]], // 12: E+S
  [[0, 2], [3, 2], [0, 3], [3, 3]], // 13: W+E+S
  [[2, 0], [3, 0], [2, 3], [3, 3]], // 14: N+E+S
  [[0, 0], [3, 0], [0, 3], [3, 3]], // 15: W+N+E+S
];

/**
 * RPG ツクール MZ 公式 `Tilemap.WATERFALL_AUTOTILE_TABLE`（全 4 形状）。
 * ビット構成: `W露出=1, E露出=2`。アニメフレーム `f∈{0,1,2}` 時は `qy` へ `2*f` を加算する。
 */
export const RPGMAKER_WATERFALL_TABLE: readonly AutotileQuad[] = [
  [[2, 0], [1, 0], [2, 1], [1, 1]], // 0: 中央（W+E 接続）
  [[0, 0], [1, 0], [0, 1], [1, 1]], // 1: 左端（W 露出）
  [[2, 0], [3, 0], [2, 1], [3, 1]], // 2: 右端（E 露出）
  [[0, 0], [3, 0], [0, 1], [3, 1]], // 3: 1 マス幅（W+E 露出）
];

export interface RpgMakerA1SlotDef {
  readonly kind: number;
  readonly role: "water" | "shore" | "waterfall";
  /** A1 シート上の開始タイル座標 X（0..15）。 */
  readonly tileX: number;
  /** A1 シート上の開始タイル座標 Y（0..11）。 */
  readonly tileY: number;
  /** 占有タイル幅（animated water=6, shore/waterfall=2）。 */
  readonly tileW: number;
  /** 占有タイル高（すべて 3）。 */
  readonly tileH: number;
}

/** RPG ツクール MZ 公式 A1（16T×12T）の全 16 スロット配置表（`rmmz_core.js` 準拠）。 */
export const RPGMAKER_A1_SLOTS: readonly RpgMakerA1SlotDef[] = [
  { kind: 0, role: "water", tileX: 0, tileY: 0, tileW: 6, tileH: 3 },
  { kind: 1, role: "water", tileX: 0, tileY: 3, tileW: 6, tileH: 3 },
  { kind: 2, role: "shore", tileX: 6, tileY: 0, tileW: 2, tileH: 3 },
  { kind: 3, role: "shore", tileX: 6, tileY: 3, tileW: 2, tileH: 3 },
  { kind: 4, role: "water", tileX: 8, tileY: 0, tileW: 6, tileH: 3 },
  { kind: 5, role: "waterfall", tileX: 14, tileY: 0, tileW: 2, tileH: 3 },
  { kind: 6, role: "water", tileX: 8, tileY: 3, tileW: 6, tileH: 3 },
  { kind: 7, role: "waterfall", tileX: 14, tileY: 3, tileW: 2, tileH: 3 },
  { kind: 8, role: "water", tileX: 0, tileY: 6, tileW: 6, tileH: 3 },
  { kind: 9, role: "waterfall", tileX: 6, tileY: 6, tileW: 2, tileH: 3 },
  { kind: 10, role: "water", tileX: 0, tileY: 9, tileW: 6, tileH: 3 },
  { kind: 11, role: "waterfall", tileX: 6, tileY: 9, tileW: 2, tileH: 3 },
  { kind: 12, role: "water", tileX: 8, tileY: 6, tileW: 6, tileH: 3 },
  { kind: 13, role: "waterfall", tileX: 14, tileY: 6, tileW: 2, tileH: 3 },
  { kind: 14, role: "water", tileX: 8, tileY: 9, tileW: 6, tileH: 3 },
  { kind: 15, role: "waterfall", tileX: 14, tileY: 9, tileW: 2, tileH: 3 },
];

/** 8 方向接続ビットマスク（N=1..NW=128）を RPG ツクール MZ のフロア形状番号（0..46）へ変換する。 */
export function rpgFloorShapeFromMask(mask: number): number {
  const n = (mask & BIT_N) !== 0;
  const e = (mask & BIT_E) !== 0;
  const s = (mask & BIT_S) !== 0;
  const w = (mask & BIT_W) !== 0;
  const nw = n && w && (mask & BIT_NW) !== 0;
  const ne = n && e && (mask & BIT_NE) !== 0;
  const se = s && e && (mask & BIT_SE) !== 0;
  const sw = s && w && (mask & BIT_SW) !== 0;

  if (n && e && s && w) {
    return (nw ? 0 : 1) | (ne ? 0 : 2) | (se ? 0 : 4) | (sw ? 0 : 8);
  }
  if (!w && n && e && s) return 16 + ((ne ? 0 : 1) | (se ? 0 : 2));
  if (!n && w && e && s) return 20 + ((se ? 0 : 1) | (sw ? 0 : 2));
  if (!e && n && w && s) return 24 + ((sw ? 0 : 1) | (nw ? 0 : 2));
  if (!s && n && w && e) return 28 + ((nw ? 0 : 1) | (ne ? 0 : 2));
  if (!w && !e && n && s) return 32;
  if (!n && !s && w && e) return 33;
  if (!w && !n && e && s) return 34 + (se ? 0 : 1);
  if (!n && !e && w && s) return 36 + (sw ? 0 : 1);
  if (!e && !s && w && n) return 38 + (nw ? 0 : 1);
  if (!s && !w && n && e) return 40 + (ne ? 0 : 1);
  if (!w && !n && !e && s) return 42;
  if (!n && !w && !s && e) return 43;
  if (!w && !s && !e && n) return 44;
  if (!n && !e && !s && w) return 45;
  return 46;
}

/** 4 方向接続ビットマスク（N=1, E=4, S=16, W=64）を RPG ツクール MZ の壁形状番号（0..15）へ変換する。 */
export function rpgWallShapeFromMask(mask: number): number {
  const wOpen = (mask & BIT_W) === 0 ? 1 : 0;
  const nOpen = (mask & BIT_N) === 0 ? 2 : 0;
  const eOpen = (mask & BIT_E) === 0 ? 4 : 0;
  const sOpen = (mask & BIT_S) === 0 ? 8 : 0;
  return wOpen | nOpen | eOpen | sOpen;
}

/** 左右接続から RPG ツクール MZ の滝形状番号（0..3）を返す。 */
export function rpgWaterfallShapeFromMask(hasW: boolean, hasE: boolean): number {
  return (hasW ? 0 : 1) | (hasE ? 0 : 2);
}

/** ソースタイルサイズと目標 MZ タイルサイズから整数倍率を検証・解決する（ミクセル防止）。 */
export function resolveRpgMakerScale(
  srcTileSize: number,
  targetTileSize: RpgMakerTileSize,
  requireEvenHalf = true,
): { ok: true; scale: number } | { ok: false; error: string; hint: string } {
  if (!Number.isInteger(srcTileSize) || srcTileSize <= 0) {
    return {
      ok: false,
      error: `ソースタイルサイズ ${srcTileSize}px が不正です。`,
      hint: "tileSize は 16 / 24 / 48 などの正の整数を指定する。",
    };
  }
  if (requireEvenHalf && srcTileSize % 2 !== 0) {
    return {
      ok: false,
      error: `ソースタイルサイズ ${srcTileSize}px は奇数であり、RPG ツクールのハーフタイル（1/2 分割）に分割できません。`,
      hint: "tileSize を偶数（推奨: 16px または 24px、MZ 等倍なら 48px）に変更する。",
    };
  }
  if (targetTileSize % srcTileSize !== 0) {
    const divisors = [8, 12, 16, 24, 32, 48].filter((d) => targetTileSize % d === 0 && (!requireEvenHalf || d % 2 === 0));
    return {
      ok: false,
      error: `ソースタイルサイズ ${srcTileSize}px は RPG ツクール MZ 目標サイズ ${targetTileSize}px へ整数倍拡大できません（${(targetTileSize / srcTileSize).toFixed(2)}倍となりミクセルが発生します）。`,
      hint: `目標 ${targetTileSize}px には ${divisors.join(" / ")}px のソースを使用するか、--tile-size を変更する。`,
    };
  }
  return { ok: true, scale: targetTileSize / srcTileSize };
}

/** PixelBuffer を純粋整数最近傍（Nearest Neighbor）で拡大する（cellSize・normalOverride も保持）。 */
export function scalePixelBufferNearest(src: PixelBuffer, scale: number): PixelBuffer {
  if (!Number.isInteger(scale) || scale < 1 || scale > 16) {
    throw new Error(`scale (${scale}) は 1〜16 の整数を指定してください。`);
  }
  if (scale === 1) return src.clone();
  const s = scale;
  const dst = new PixelBuffer(src.width * s, src.height * s);
  dst.cellSize = src.cellSize * s;
  const dstNorm = src.normalOverride ? dst.ensureNormalOverride() : null;
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const si = y * src.width + x;
      const sp = si * 4;
      const r = src.rgba[sp]!;
      const g = src.rgba[sp + 1]!;
      const b = src.rgba[sp + 2]!;
      const a = src.rgba[sp + 3]!;
      const hasNorm = src.normalOverride !== null && src.normalOverride[sp + 3]! > 0;
      if (a === 0 && !hasNorm) continue;
      const ramp = src.rampId[si]!;
      const h = src.heightMap[si]!;
      const layer = src.layerId[si]!;
      const fl = src.flags[si]!;
      const em = src.emissiveMap[si]!;
      const spec = src.specularMap[si]!;
      const nr = hasNorm ? src.normalOverride![sp]! : 0;
      const ng = hasNorm ? src.normalOverride![sp + 1]! : 0;
      const nb = hasNorm ? src.normalOverride![sp + 2]! : 0;
      const na = hasNorm ? src.normalOverride![sp + 3]! : 0;
      for (let dy = 0; dy < s; dy++) {
        const ty = y * s + dy;
        for (let dx = 0; dx < s; dx++) {
          const tx = x * s + dx;
          const di = ty * dst.width + tx;
          const dp = di * 4;
          if (a > 0) {
            dst.rgba[dp] = r;
            dst.rgba[dp + 1] = g;
            dst.rgba[dp + 2] = b;
            dst.rgba[dp + 3] = a;
            dst.rampId[di] = ramp;
            dst.heightMap[di] = h;
            dst.layerId[di] = layer;
            dst.flags[di] = fl;
            dst.emissiveMap[di] = em;
            dst.specularMap[di] = spec;
          }
          if (dstNorm && hasNorm) {
            dstNorm[dp] = nr;
            dstNorm[dp + 1] = ng;
            dstNorm[dp + 2] = nb;
            dstNorm[dp + 3] = na;
          }
        }
      }
    }
  }
  return dst;
}

function blitRect(
  src: PixelBuffer,
  sx: number,
  sy: number,
  w: number,
  h: number,
  dst: PixelBuffer,
  dx: number,
  dy: number,
): void {
  for (let y = 0; y < h; y++) {
    const srcY = sy + y;
    const dstY = dy + y;
    if (srcY < 0 || srcY >= src.height || dstY < 0 || dstY >= dst.height) continue;
    for (let x = 0; x < w; x++) {
      const srcX = sx + x;
      const dstX = dx + x;
      if (srcX < 0 || srcX >= src.width || dstX < 0 || dstX >= dst.width) continue;
      const si = srcY * src.width + srcX;
      const di = dstY * dst.width + dstX;
      const sp = si * 4;
      const dp = di * 4;
      dst.rgba[dp] = src.rgba[sp]!;
      dst.rgba[dp + 1] = src.rgba[sp + 1]!;
      dst.rgba[dp + 2] = src.rgba[sp + 2]!;
      dst.rgba[dp + 3] = src.rgba[sp + 3]!;
      copyPixelMeta(src, si, dst, di, false);
    }
  }
}

const BLOB47_INDEX = new Map<number, number>(AUTOTILE_47_MASKS.map((m, i) => [m, i]));
const BITMASK16_INDEX = new Map<number, number>(AUTOTILE_16_MASKS.map((m, i) => [m, i]));

/** ソースオートタイルシートから指定ビットマスクのタイル開始座標 `(tx, ty)` を検索する。 */
function findSourceTileOrigin(
  layout: RpgMakerAutotileSourceLayout,
  tileSize: number,
  mask: number,
): readonly [number, number] | null {
  if (layout === "single") return [0, 0];
  if (layout === "blob47") {
    const idx = BLOB47_INDEX.get(mask);
    if (idx === undefined) return null;
    return [(idx % 12) * tileSize, Math.floor(idx / 12) * tileSize];
  }
  // bitmask16 / wall16 は 4 方向カーディナルビットで引く
  const card = mask & (BIT_N | BIT_E | BIT_S | BIT_W);
  let canonical = card;
  const n = (card & BIT_N) !== 0;
  const e = (card & BIT_E) !== 0;
  const s = (card & BIT_S) !== 0;
  const w = (card & BIT_W) !== 0;
  if (n && e) canonical |= BIT_NE;
  if (s && e) canonical |= BIT_SE;
  if (s && w) canonical |= BIT_SW;
  if (n && w) canonical |= BIT_NW;
  const idx = BITMASK16_INDEX.get(canonical);
  if (idx === undefined) return null;
  return [(idx % 4) * tileSize, Math.floor(idx / 4) * tileSize];
}

type Quadrant = "TL" | "TR" | "BL" | "BR";

function blitQuadrant(
  src: PixelBuffer,
  tileOrigin: readonly [number, number],
  tileSize: number,
  quad: Quadrant,
  dst: PixelBuffer,
  dstQx: number,
  dstQy: number,
): void {
  const half = tileSize >> 1;
  const qxOff = quad === "TR" || quad === "BR" ? half : 0;
  const qyOff = quad === "BL" || quad === "BR" ? half : 0;
  blitRect(
    src,
    tileOrigin[0] + qxOff,
    tileOrigin[1] + qyOff,
    half,
    half,
    dst,
    dstQx * half,
    dstQy * half,
  );
}

// 47 枚ブロブから RPG ツクール標準 2T×3T フロアブロック（24 ハーフタイル）への厳密写像。
// すべての象限が元の同一象限（TL→TL, TR→TR, BL→BL, BR→BR）から抽出されるため、
// RPG ツクール MZ の FLOOR_AUTOTILE_TABLE で再結合した際、47 形状すべてが継ぎ目ゼロで復元される。
const MASK_ISOLATED = 0;
const MASK_FULL = 255;
const MASK_INNER_NW = 255 & ~BIT_NW;
const MASK_INNER_NE = 255 & ~BIT_NE;
const MASK_INNER_SW = 255 & ~BIT_SW;
const MASK_INNER_SE = 255 & ~BIT_SE;
const MASK_OUTER_NW = BIT_E | BIT_S | BIT_SE;
const MASK_OUTER_NE = BIT_W | BIT_S | BIT_SW;
const MASK_OUTER_SW = BIT_N | BIT_E | BIT_NE;
const MASK_OUTER_SE = BIT_N | BIT_W | BIT_NW;
const MASK_EDGE_N = BIT_E | BIT_S | BIT_W | BIT_SE | BIT_SW;
const MASK_EDGE_S = BIT_N | BIT_E | BIT_W | BIT_NE | BIT_NW;
const MASK_EDGE_W = BIT_N | BIT_E | BIT_S | BIT_NE | BIT_SE;
const MASK_EDGE_E = BIT_N | BIT_W | BIT_S | BIT_NW | BIT_SW;

interface HalfTileExtractSpec {
  readonly dstQx: number;
  readonly dstQy: number;
  readonly mask: number;
  readonly quad: Quadrant;
}

const FLOOR_BLOCK_EXTRACTION: readonly HalfTileExtractSpec[] = [
  // Top-left T×T: 孤立タイル（エディタアイコン / shape 47）
  { dstQx: 0, dstQy: 0, mask: MASK_ISOLATED, quad: "TL" },
  { dstQx: 1, dstQy: 0, mask: MASK_ISOLATED, quad: "TR" },
  { dstQx: 0, dstQy: 1, mask: MASK_ISOLATED, quad: "BL" },
  { dstQx: 1, dstQy: 1, mask: MASK_ISOLATED, quad: "BR" },
  // Top-right T×T: 内角 4 象限
  { dstQx: 2, dstQy: 0, mask: MASK_INNER_NW, quad: "TL" },
  { dstQx: 3, dstQy: 0, mask: MASK_INNER_NE, quad: "TR" },
  { dstQx: 2, dstQy: 1, mask: MASK_INNER_SW, quad: "BL" },
  { dstQx: 3, dstQy: 1, mask: MASK_INNER_SE, quad: "BR" },
  // Bottom 2T×2T: 外角・辺・中央
  { dstQx: 0, dstQy: 2, mask: MASK_OUTER_NW, quad: "TL" },
  { dstQx: 1, dstQy: 2, mask: MASK_EDGE_N, quad: "TR" },
  { dstQx: 2, dstQy: 2, mask: MASK_EDGE_N, quad: "TL" },
  { dstQx: 3, dstQy: 2, mask: MASK_OUTER_NE, quad: "TR" },

  { dstQx: 0, dstQy: 3, mask: MASK_EDGE_W, quad: "BL" },
  { dstQx: 1, dstQy: 3, mask: MASK_FULL, quad: "BR" },
  { dstQx: 2, dstQy: 3, mask: MASK_FULL, quad: "BL" },
  { dstQx: 3, dstQy: 3, mask: MASK_EDGE_E, quad: "BR" },

  { dstQx: 0, dstQy: 4, mask: MASK_EDGE_W, quad: "TL" },
  { dstQx: 1, dstQy: 4, mask: MASK_FULL, quad: "TR" },
  { dstQx: 2, dstQy: 4, mask: MASK_FULL, quad: "TL" },
  { dstQx: 3, dstQy: 4, mask: MASK_EDGE_E, quad: "TR" },

  { dstQx: 0, dstQy: 5, mask: MASK_OUTER_SW, quad: "BL" },
  { dstQx: 1, dstQy: 5, mask: MASK_EDGE_S, quad: "BR" },
  { dstQx: 2, dstQy: 5, mask: MASK_EDGE_S, quad: "BL" },
  { dstQx: 3, dstQy: 5, mask: MASK_OUTER_SE, quad: "BR" },
];

const WALL_BLOCK_EXTRACTION: readonly HalfTileExtractSpec[] = FLOOR_BLOCK_EXTRACTION
  .filter((s) => s.dstQy >= 2)
  .map((s) => ({ ...s, dstQy: s.dstQy - 2 }));

function checkSourceDimensions(
  src: PixelBuffer,
  srcTileSize: number,
  sourceLayout: RpgMakerAutotileSourceLayout,
  label: string,
): void {
  if (sourceLayout === "single") {
    if (src.width !== srcTileSize || src.height !== srcTileSize) {
      throw new Error(
        `${label}サイズ（${src.width}x${src.height}）は単体正方形（${srcTileSize}x${srcTileSize}）である必要があります（非正方形素材は暗黙トリミングしません）。`,
      );
    }
    return;
  }
  const reqW = sourceLayout === "blob47" ? srcTileSize * 12 : srcTileSize * 4;
  const reqH = srcTileSize * 4;
  if (src.width < reqW || src.height < reqH) {
    throw new Error(
      `${label}サイズ（${src.width}x${src.height}）が ${sourceLayout}（必要最小 ${reqW}x${reqH}）より小さいです。`,
    );
  }
}

/** ソースオートタイル（blob47 / bitmask16 / single）から RPG ツクール MZ の 2T×3T フロアブロックを生成する。 */
export function convertToRpgFloorBlock(
  src: PixelBuffer,
  srcTileSize: number,
  targetTileSize: RpgMakerTileSize,
  sourceLayout: RpgMakerAutotileSourceLayout,
  options: { cliffHeight?: number; borderPx?: number } = {},
): { buffer: PixelBuffer; warnings: string[] } {
  const sc = resolveRpgMakerScale(srcTileSize, targetTileSize, true);
  if (!sc.ok) throw new Error(`${sc.error} ${sc.hint}`);

  const warnings: string[] = [];
  if (sourceLayout === "bitmask16" || sourceLayout === "wall16") {
    warnings.push(
      `ソースが ${sourceLayout}（16 枚）のため、内角 4 象限は中央タイルで代替されます。完全な内角表現には layout: "blob47" を推奨します。`,
    );
  }
  if (options.cliffHeight && options.cliffHeight > 0) {
    const lipSpan = options.cliffHeight + Math.max(1, options.borderPx ?? 2);
    if (lipSpan > srcTileSize / 2) {
      warnings.push(
        `cliffHeight(${options.cliffHeight}px)＋垂れ縁がハーフタイル高(${srcTileSize / 2}px)を超えています。上半分へはみ出す表現は MZ フロア規格で再現できないため、高い崖は A4（天面＋wall16 壁面分離）を推奨します。`,
      );
    }
  }
  checkSourceDimensions(src, srcTileSize, sourceLayout, "ソース画像");

  const bakedSrc = bakeNormalOverrideIfNeeded(src, {
    tile: sourceLayout === "single",
    cellSize: sourceLayout === "single" ? 0 : src.cellSize > 0 ? src.cellSize : srcTileSize,
  });
  const rawBlock = new PixelBuffer(srcTileSize * 2, srcTileSize * 3);
  for (const spec of FLOOR_BLOCK_EXTRACTION) {
    const origin = findSourceTileOrigin(sourceLayout, srcTileSize, spec.mask);
    if (!origin) continue;
    blitQuadrant(bakedSrc, origin, srcTileSize, spec.quad, rawBlock, spec.dstQx, spec.dstQy);
  }

  return {
    buffer: scalePixelBufferNearest(rawBlock, sc.scale),
    warnings,
  };
}

/** ソースオートタイル（wall16 / bitmask16 / blob47 / single）から RPG ツクール MZ の 2T×2T 壁・屋根ブロックを生成する。 */
export function convertToRpgWallBlock(
  src: PixelBuffer,
  srcTileSize: number,
  targetTileSize: RpgMakerTileSize,
  sourceLayout: RpgMakerAutotileSourceLayout,
): { buffer: PixelBuffer; warnings: string[] } {
  const sc = resolveRpgMakerScale(srcTileSize, targetTileSize, true);
  if (!sc.ok) throw new Error(`${sc.error} ${sc.hint}`);

  const warnings: string[] = [];
  checkSourceDimensions(src, srcTileSize, sourceLayout, "ソース画像");

  const bakedSrc = bakeNormalOverrideIfNeeded(src, {
    tile: sourceLayout === "single",
    cellSize: sourceLayout === "single" ? 0 : src.cellSize > 0 ? src.cellSize : srcTileSize,
  });
  const rawBlock = new PixelBuffer(srcTileSize * 2, srcTileSize * 2);
  for (const spec of WALL_BLOCK_EXTRACTION) {
    const origin = findSourceTileOrigin(sourceLayout, srcTileSize, spec.mask);
    if (!origin) continue;
    blitQuadrant(bakedSrc, origin, srcTileSize, spec.quad, rawBlock, spec.dstQx, spec.dstQy);
  }

  return {
    buffer: scalePixelBufferNearest(rawBlock, sc.scale),
    warnings,
  };
}

/** 任意フレーム配列から RPG ツクール A1 用の 3 フレームを均等抽出する。 */
export function pickThreeAnimFrames(frames: readonly PixelBuffer[]): readonly [PixelBuffer, PixelBuffer, PixelBuffer] {
  if (frames.length === 0) {
    throw new Error("A1 アニメーションタイルのフレームが空です。");
  }
  if (frames.length === 1) return [frames[0]!, frames[0]!, frames[0]!];
  if (frames.length === 2) return [frames[0]!, frames[1]!, frames[0]!];
  if (frames.length === 3) return [frames[0]!, frames[1]!, frames[2]!];
  const i0 = 0;
  const i1 = Math.floor(frames.length / 3);
  const i2 = Math.min(frames.length - 1, Math.floor((frames.length * 2) / 3));
  return [frames[i0]!, frames[i1]!, frames[i2]!];
}

/** A1 水面 3 フレームアニメーションブロック（6T×3T）を生成する。 */
export function convertFramesToRpgWaterAnimBlock(
  frames: readonly PixelBuffer[],
  srcTileSize: number,
  targetTileSize: RpgMakerTileSize,
  sourceLayout: RpgMakerAutotileSourceLayout,
  options: { cliffHeight?: number; borderPx?: number } = {},
): { buffer: PixelBuffer; warnings: string[] } {
  const tri = pickThreeAnimFrames(frames);
  const out = new PixelBuffer(targetTileSize * 6, targetTileSize * 3);
  const warnings: string[] = [];
  if (frames.length < 3) {
    warnings.push(`水面アニメーションのフレーム数が ${frames.length} 枚です（A1 標準は 3 フレーム推奨）。`);
  }
  for (let fi = 0; fi < 3; fi++) {
    const conv = convertToRpgFloorBlock(tri[fi]!, srcTileSize, targetTileSize, sourceLayout, options);
    if (fi === 0) warnings.push(...conv.warnings);
    blitRect(conv.buffer, 0, 0, targetTileSize * 2, targetTileSize * 3, out, fi * targetTileSize * 2, 0);
  }
  return { buffer: out, warnings };
}

/** A1 滝 3 フレームアニメーションブロック（2T×3T、縦 3 段）を生成する。 */
export function convertFramesToRpgWaterfallBlock(
  frames: readonly PixelBuffer[],
  srcTileSize: number,
  targetTileSize: RpgMakerTileSize,
  sourceLayout: RpgMakerAutotileSourceLayout = "single",
): { buffer: PixelBuffer; warnings: string[] } {
  const sc = resolveRpgMakerScale(srcTileSize, targetTileSize, true);
  if (!sc.ok) throw new Error(`${sc.error} ${sc.hint}`);

  const tri = pickThreeAnimFrames(frames);
  const warnings: string[] = [];
  if (frames.length < 3) {
    warnings.push(`滝アニメーションのフレーム数が ${frames.length} 枚です（A1 標準は 3 フレーム推奨）。`);
  }
  for (const fr of tri) {
    checkSourceDimensions(fr, srcTileSize, sourceLayout, "滝ソース画像");
  }

  const raw = new PixelBuffer(srcTileSize * 2, srcTileSize * 3);
  for (let fi = 0; fi < 3; fi++) {
    const srcFr = tri[fi]!;
    const fr = bakeNormalOverrideIfNeeded(srcFr, {
      tile: sourceLayout === "single",
      cellSize: sourceLayout === "single" ? 0 : srcFr.cellSize > 0 ? srcFr.cellSize : srcTileSize,
    });
    const rowBase = fi * 2;
    const leftOrigin = findSourceTileOrigin(sourceLayout, srcTileSize, MASK_EDGE_W) ?? [0, 0];
    const centerOrigin = findSourceTileOrigin(sourceLayout, srcTileSize, MASK_FULL) ?? [0, 0];
    const rightOrigin = findSourceTileOrigin(sourceLayout, srcTileSize, MASK_EDGE_E) ?? [0, 0];

    // WATERFALL_AUTOTILE_TABLE:
    // qx=0: 左端 (W露出 TL/BL), qx=1: 中央右半 (TR/BR), qx=2: 中央左半 (TL/BL), qx=3: 右端 (E露出 TR/BR)
    blitQuadrant(fr, leftOrigin, srcTileSize, "TL", raw, 0, rowBase);
    blitQuadrant(fr, leftOrigin, srcTileSize, "BL", raw, 0, rowBase + 1);
    blitQuadrant(fr, centerOrigin, srcTileSize, "TR", raw, 1, rowBase);
    blitQuadrant(fr, centerOrigin, srcTileSize, "BR", raw, 1, rowBase + 1);
    blitQuadrant(fr, centerOrigin, srcTileSize, "TL", raw, 2, rowBase);
    blitQuadrant(fr, centerOrigin, srcTileSize, "BL", raw, 2, rowBase + 1);
    blitQuadrant(fr, rightOrigin, srcTileSize, "TR", raw, 3, rowBase);
    blitQuadrant(fr, rightOrigin, srcTileSize, "BR", raw, 3, rowBase + 1);
  }

  return {
    buffer: scalePixelBufferNearest(raw, sc.scale),
    warnings,
  };
}

// ============================================================
// シートアセンブラ（A1〜A5、B〜E）
// ============================================================

export interface RpgMakerSlotPlacement {
  readonly name: string;
  readonly source: string;
  readonly role: string;
  readonly slotIndex: number;
  readonly page?: "left" | "right";
  readonly tileX: number;
  readonly tileY: number;
  readonly tileW: number;
  readonly tileH: number;
  readonly pixelRect: readonly [number, number, number, number];
}

export interface RpgMakerSheetResult {
  readonly sheetKind: RpgMakerSheetKind;
  readonly tileSize: RpgMakerTileSize;
  readonly buffer: PixelBuffer;
  readonly placements: readonly RpgMakerSlotPlacement[];
  /** placements[i] に対応する入力 entries 配列インデックス（slotIndex ソート後も正確に逆引き可能）。 */
  readonly placementInputIndices?: readonly number[];
  readonly warnings: readonly string[];
}

function sortPlacementsWithIndices(
  items: Array<{ placement: RpgMakerSlotPlacement; inputIndex: number }>,
): { placements: RpgMakerSlotPlacement[]; placementInputIndices: number[] } {
  items.sort((a, b) => a.placement.slotIndex - b.placement.slotIndex);
  return {
    placements: items.map((x) => x.placement),
    placementInputIndices: items.map((x) => x.inputIndex),
  };
}

export interface RpgMakerA1SlotInput {
  readonly name: string;
  readonly source: string;
  readonly role: "water" | "shore" | "waterfall";
  /** 明示スロット番号（0..15）。省略時は該当 role の空きスロットへ順に配置。 */
  readonly slot?: number;
  readonly frames: readonly PixelBuffer[];
  readonly srcTileSize: number;
  readonly sourceLayout: RpgMakerAutotileSourceLayout;
  readonly cliffHeight?: number;
  readonly borderPx?: number;
}

export function assembleRpgMakerA1(
  entries: readonly RpgMakerA1SlotInput[],
  targetTileSize: RpgMakerTileSize = 48,
): RpgMakerSheetResult {
  const out = new PixelBuffer(targetTileSize * 16, targetTileSize * 12);
  const used = new Set<number>();
  const placed: Array<{ placement: RpgMakerSlotPlacement; inputIndex: number }> = [];
  const warnings: string[] = [];

  // 明示スロット指定を先に確保してから自動配置を空きスロットへ埋める
  const indexed = entries.map((entry, inputIndex) => ({ entry, inputIndex }));
  const ordered = [
    ...indexed.filter((e) => e.entry.slot !== undefined),
    ...indexed.filter((e) => e.entry.slot === undefined),
  ];

  for (const { entry, inputIndex } of ordered) {
    let def: RpgMakerA1SlotDef | undefined;
    if (entry.slot !== undefined) {
      if (!Number.isInteger(entry.slot)) {
        throw new Error(`A1 スロット番号 ${entry.slot} は整数で指定してください（0〜15）。`);
      }
      def = RPGMAKER_A1_SLOTS.find((s) => s.kind === entry.slot);
      if (!def) {
        throw new Error(`A1 スロット番号 ${entry.slot} は範囲外です（0〜15 を指定してください）。`);
      }
      if (def.role !== entry.role) {
        throw new Error(
          `A1 スロット ${entry.slot} は "${def.role}" 専用ですが、"${entry.name}" は "${entry.role}" として指定されています。`,
        );
      }
      if (used.has(def.kind)) {
        throw new Error(`A1 スロット ${entry.slot} が重複しています（"${entry.name}"）。`);
      }
    } else {
      def = RPGMAKER_A1_SLOTS.find((s) => s.role === entry.role && !used.has(s.kind));
      if (!def) {
        throw new Error(`A1 シートの "${entry.role}" スロット上限を超えました（"${entry.name}" を配置できません）。`);
      }
    }
    used.add(def.kind);

    if (entry.frames.length === 0) {
      throw new Error(`A1 スロット "${entry.name}" のフレームが空です。`);
    }

    const floorOpts = { cliffHeight: entry.cliffHeight, borderPx: entry.borderPx };
    const conv =
      def.role === "water"
        ? convertFramesToRpgWaterAnimBlock(entry.frames, entry.srcTileSize, targetTileSize, entry.sourceLayout, floorOpts)
        : def.role === "waterfall"
          ? convertFramesToRpgWaterfallBlock(entry.frames, entry.srcTileSize, targetTileSize, entry.sourceLayout)
          : convertToRpgFloorBlock(entry.frames[0]!, entry.srcTileSize, targetTileSize, entry.sourceLayout, floorOpts);

    warnings.push(...conv.warnings.map((w) => `${entry.name}: ${w}`));
    const px = def.tileX * targetTileSize;
    const py = def.tileY * targetTileSize;
    const pw = def.tileW * targetTileSize;
    const ph = def.tileH * targetTileSize;
    blitRect(conv.buffer, 0, 0, pw, ph, out, px, py);
    placed.push({
      inputIndex,
      placement: {
        name: entry.name,
        source: entry.source,
        role: def.role,
        slotIndex: def.kind,
        tileX: def.tileX,
        tileY: def.tileY,
        tileW: def.tileW,
        tileH: def.tileH,
        pixelRect: [px, py, pw, ph],
      },
    });
  }

  const { placements, placementInputIndices } = sortPlacementsWithIndices(placed);
  return { sheetKind: "A1", tileSize: targetTileSize, buffer: out, placements, placementInputIndices, warnings };
}

export interface RpgMakerFloorSlotInput {
  readonly name: string;
  readonly source: string;
  /** 明示スロット番号（0..31）。省略時は順に配置。 */
  readonly slot?: number;
  readonly buffer: PixelBuffer;
  readonly srcTileSize: number;
  readonly sourceLayout: RpgMakerAutotileSourceLayout;
  readonly cliffHeight?: number;
  readonly borderPx?: number;
}

export function assembleRpgMakerA2(
  entries: readonly RpgMakerFloorSlotInput[],
  targetTileSize: RpgMakerTileSize = 48,
): RpgMakerSheetResult {
  const out = new PixelBuffer(targetTileSize * 16, targetTileSize * 12);
  const used = new Set<number>();
  const placed: Array<{ placement: RpgMakerSlotPlacement; inputIndex: number }> = [];
  const warnings: string[] = [];

  const indexed = entries.map((entry, inputIndex) => ({ entry, inputIndex }));
  const ordered = [
    ...indexed.filter((e) => e.entry.slot !== undefined),
    ...indexed.filter((e) => e.entry.slot === undefined),
  ];

  for (const { entry, inputIndex } of ordered) {
    let slot = entry.slot;
    if (slot !== undefined) {
      if (!Number.isInteger(slot) || slot < 0 || slot >= 32) {
        throw new Error(`A2 スロット番号 ${slot} は範囲外です（0〜31 を指定してください）。`);
      }
      if (used.has(slot)) {
        throw new Error(`A2 スロット ${slot} が重複しています（"${entry.name}"）。`);
      }
    } else {
      slot = 0;
      while (slot < 32 && used.has(slot)) slot++;
      if (slot >= 32) {
        throw new Error(`A2 シートのスロット上限（32 ブロック）を超えました（"${entry.name}"）。`);
      }
    }
    used.add(slot);

    const conv = convertToRpgFloorBlock(entry.buffer, entry.srcTileSize, targetTileSize, entry.sourceLayout, {
      cliffHeight: entry.cliffHeight,
      borderPx: entry.borderPx,
    });
    warnings.push(...conv.warnings.map((w) => `${entry.name}: ${w}`));
    const col = slot % 8;
    const row = Math.floor(slot / 8);
    const tileX = col * 2;
    const tileY = row * 3;
    const px = tileX * targetTileSize;
    const py = tileY * targetTileSize;
    const pw = targetTileSize * 2;
    const ph = targetTileSize * 3;
    blitRect(conv.buffer, 0, 0, pw, ph, out, px, py);
    placed.push({
      inputIndex,
      placement: {
        name: entry.name,
        source: entry.source,
        role: col < 4 ? "ground" : "overlay",
        slotIndex: slot,
        tileX,
        tileY,
        tileW: 2,
        tileH: 3,
        pixelRect: [px, py, pw, ph],
      },
    });
  }

  const { placements, placementInputIndices } = sortPlacementsWithIndices(placed);
  return { sheetKind: "A2", tileSize: targetTileSize, buffer: out, placements, placementInputIndices, warnings };
}

export interface RpgMakerWallSlotInput {
  readonly name: string;
  readonly source: string;
  /** 明示スロット番号（0..31）。省略時は role に応じて屋根行（偶数行）/壁行（奇数行）へ自動配置。 */
  readonly slot?: number;
  /** A3 上の役割（roof=偶数行 0..7,16..23 / wall=奇数行 8..15,24..31）。省略時は wall16 を wall、それ以外を roof 扱い。 */
  readonly role?: "roof" | "wall";
  readonly buffer: PixelBuffer;
  readonly srcTileSize: number;
  readonly sourceLayout: RpgMakerAutotileSourceLayout;
}

const A3_ROOF_SLOTS: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 16, 17, 18, 19, 20, 21, 22, 23];
const A3_WALL_SLOTS: readonly number[] = [8, 9, 10, 11, 12, 13, 14, 15, 24, 25, 26, 27, 28, 29, 30, 31];

export function assembleRpgMakerA3(
  entries: readonly RpgMakerWallSlotInput[],
  targetTileSize: RpgMakerTileSize = 48,
): RpgMakerSheetResult {
  const out = new PixelBuffer(targetTileSize * 16, targetTileSize * 8);
  const used = new Set<number>();
  const placed: Array<{ placement: RpgMakerSlotPlacement; inputIndex: number }> = [];
  const warnings: string[] = [];

  const indexed = entries.map((entry, inputIndex) => ({ entry, inputIndex }));
  const ordered = [
    ...indexed.filter((e) => e.entry.slot !== undefined),
    ...indexed.filter((e) => e.entry.slot === undefined),
  ];

  for (const { entry, inputIndex } of ordered) {
    let slot = entry.slot;
    if (slot !== undefined) {
      if (!Number.isInteger(slot) || slot < 0 || slot >= 32) {
        throw new Error(`A3 スロット番号 ${slot} は範囲外です（0〜31 を指定してください）。`);
      }
      if (used.has(slot)) {
        throw new Error(`A3 スロット ${slot} が重複しています（"${entry.name}"）。`);
      }
    } else {
      const desiredRole = entry.role ?? (entry.sourceLayout === "wall16" ? "wall" : "roof");
      const preferred = desiredRole === "wall" ? A3_WALL_SLOTS : A3_ROOF_SLOTS;
      const fallback = desiredRole === "wall" ? A3_ROOF_SLOTS : A3_WALL_SLOTS;
      let picked = preferred.find((s) => !used.has(s));
      if (picked === undefined) {
        picked = fallback.find((s) => !used.has(s));
        if (picked !== undefined) {
          warnings.push(
            `${entry.name}: A3 の ${desiredRole} 専用行（16 スロット）が満杯のため、代替スロット ${picked} へ配置しました。`,
          );
        }
      }
      if (picked === undefined) {
        throw new Error(`A3 シートのスロット上限（32 ブロック）を超えました（"${entry.name}"）。`);
      }
      slot = picked;
    }
    used.add(slot);

    const conv = convertToRpgWallBlock(entry.buffer, entry.srcTileSize, targetTileSize, entry.sourceLayout);
    warnings.push(...conv.warnings.map((w) => `${entry.name}: ${w}`));
    const col = slot % 8;
    const row = Math.floor(slot / 8);
    const tileX = col * 2;
    const tileY = row * 2;
    const px = tileX * targetTileSize;
    const py = tileY * targetTileSize;
    const pw = targetTileSize * 2;
    const ph = targetTileSize * 2;
    blitRect(conv.buffer, 0, 0, pw, ph, out, px, py);
    placed.push({
      inputIndex,
      placement: {
        name: entry.name,
        source: entry.source,
        role: row % 2 === 0 ? "roof" : "wall",
        slotIndex: slot,
        tileX,
        tileY,
        tileW: 2,
        tileH: 2,
        pixelRect: [px, py, pw, ph],
      },
    });
  }

  const { placements, placementInputIndices } = sortPlacementsWithIndices(placed);
  return { sheetKind: "A3", tileSize: targetTileSize, buffer: out, placements, placementInputIndices, warnings };
}

export interface RpgMakerA4SlotInput {
  readonly name: string;
  readonly source: string;
  /** 天面 (2T×3T) と壁面 (2T×2T) のペアとして配置する場合は pairIndex（0..23）または自動配置。 */
  readonly pairIndex?: number;
  readonly top?: {
    readonly buffer: PixelBuffer;
    readonly srcTileSize: number;
    readonly sourceLayout: RpgMakerAutotileSourceLayout;
    readonly cliffHeight?: number;
    readonly borderPx?: number;
  };
  readonly wall?: {
    readonly buffer: PixelBuffer;
    readonly srcTileSize: number;
    readonly sourceLayout: RpgMakerAutotileSourceLayout;
  };
}

/** A4（16T×15T = 768×720@48px）を最大 24 ペア（8 列 × 3 段の天面 2T×3T + 壁面 2T×2T）で組み立てる。 */
export function assembleRpgMakerA4(
  entries: readonly RpgMakerA4SlotInput[],
  targetTileSize: RpgMakerTileSize = 48,
): RpgMakerSheetResult {
  const out = new PixelBuffer(targetTileSize * 16, targetTileSize * 15);
  const usedTop = new Set<number>();
  const usedWall = new Set<number>();
  const placed: Array<{ placement: RpgMakerSlotPlacement; inputIndex: number }> = [];
  const warnings: string[] = [];

  const indexed = entries.map((entry, inputIndex) => ({ entry, inputIndex }));
  const ordered = [
    ...indexed.filter((e) => e.entry.pairIndex !== undefined),
    ...indexed.filter((e) => e.entry.pairIndex === undefined),
  ];

  for (const { entry, inputIndex } of ordered) {
    if (!entry.top && !entry.wall) continue;
    let pairIdx = entry.pairIndex;
    if (pairIdx !== undefined) {
      if (!Number.isInteger(pairIdx) || pairIdx < 0 || pairIdx >= 24) {
        throw new Error(`A4 ペア番号 ${pairIdx} は範囲外です（0〜23 を指定してください）。`);
      }
      if ((entry.top && usedTop.has(pairIdx)) || (entry.wall && usedWall.has(pairIdx))) {
        throw new Error(`A4 ペア番号 ${pairIdx} が重複しています（"${entry.name}"）。`);
      }
    } else {
      pairIdx = 0;
      while (pairIdx < 24 && ((entry.top && usedTop.has(pairIdx)) || (entry.wall && usedWall.has(pairIdx)))) {
        pairIdx++;
      }
      if (pairIdx >= 24) {
        throw new Error(`A4 シートのスロット上限（24 ペア）を超えました（"${entry.name}"）。`);
      }
    }

    const col = pairIdx % 8;
    const band = Math.floor(pairIdx / 8); // 0, 1, 2
    const tileX = col * 2;
    const topTileY = band * 5;
    const wallTileY = topTileY + 3;

    if (entry.top) {
      usedTop.add(pairIdx);
      const conv = convertToRpgFloorBlock(entry.top.buffer, entry.top.srcTileSize, targetTileSize, entry.top.sourceLayout, {
        cliffHeight: entry.top.cliffHeight,
        borderPx: entry.top.borderPx,
      });
      warnings.push(...conv.warnings.map((w) => `${entry.name}(top): ${w}`));
      const px = tileX * targetTileSize;
      const py = topTileY * targetTileSize;
      const pw = targetTileSize * 2;
      const ph = targetTileSize * 3;
      blitRect(conv.buffer, 0, 0, pw, ph, out, px, py);
      placed.push({
        inputIndex,
        placement: {
          name: entry.wall ? `${entry.name}:top` : entry.name,
          source: entry.source,
          role: "ceiling",
          slotIndex: band * 16 + col,
          tileX,
          tileY: topTileY,
          tileW: 2,
          tileH: 3,
          pixelRect: [px, py, pw, ph],
        },
      });
    }

    if (entry.wall) {
      usedWall.add(pairIdx);
      const conv = convertToRpgWallBlock(entry.wall.buffer, entry.wall.srcTileSize, targetTileSize, entry.wall.sourceLayout);
      warnings.push(...conv.warnings.map((w) => `${entry.name}(wall): ${w}`));
      const px = tileX * targetTileSize;
      const py = wallTileY * targetTileSize;
      const pw = targetTileSize * 2;
      const ph = targetTileSize * 2;
      blitRect(conv.buffer, 0, 0, pw, ph, out, px, py);
      placed.push({
        inputIndex,
        placement: {
          name: entry.top ? `${entry.name}:wall` : entry.name,
          source: entry.source,
          role: "wall",
          slotIndex: band * 16 + 8 + col,
          tileX,
          tileY: wallTileY,
          tileW: 2,
          tileH: 2,
          pixelRect: [px, py, pw, ph],
        },
      });
    }
  }

  const { placements, placementInputIndices } = sortPlacementsWithIndices(placed);
  return { sheetKind: "A4", tileSize: targetTileSize, buffer: out, placements, placementInputIndices, warnings };
}

export interface RpgMakerSingleTileInput {
  readonly name: string;
  readonly source: string;
  readonly slot?: number;
  readonly buffer: PixelBuffer;
  /** 明示拡大倍率（省略時は targetTileSize / buffer.width を整数検証）。 */
  readonly scale?: number;
}

/** A5（8T×16T = 384×768@48px、最大 128 タイル）を組み立てる。 */
export function assembleRpgMakerA5(
  entries: readonly RpgMakerSingleTileInput[],
  targetTileSize: RpgMakerTileSize = 48,
): RpgMakerSheetResult {
  const out = new PixelBuffer(targetTileSize * 8, targetTileSize * 16);
  const used = new Set<number>();
  const placed: Array<{ placement: RpgMakerSlotPlacement; inputIndex: number }> = [];
  const warnings: string[] = [];

  const indexed = entries.map((entry, inputIndex) => ({ entry, inputIndex }));
  const ordered = [
    ...indexed.filter((e) => e.entry.slot !== undefined),
    ...indexed.filter((e) => e.entry.slot === undefined),
  ];

  for (const { entry, inputIndex } of ordered) {
    let slot = entry.slot;
    if (slot !== undefined) {
      if (!Number.isInteger(slot) || slot < 0 || slot >= 128) {
        throw new Error(`A5 スロット番号 ${slot} は範囲外です（0〜127 を指定してください）。`);
      }
      if (used.has(slot)) {
        throw new Error(`A5 スロット ${slot} が重複しています（"${entry.name}"）。`);
      }
    } else {
      slot = 0;
      while (slot < 128 && used.has(slot)) slot++;
      if (slot >= 128) {
        throw new Error(`A5 シートのスロット上限（128 タイル）を超えました（"${entry.name}"）。`);
      }
    }
    used.add(slot);

    let scaleFactor: number;
    if (entry.scale !== undefined) {
      if (!Number.isInteger(entry.scale) || entry.scale < 1 || entry.scale > 16) {
        throw new Error(`"${entry.name}" の scale (${entry.scale}) は 1〜16 の整数が必要です。`);
      }
      const projW = entry.buffer.width * entry.scale;
      const projH = entry.buffer.height * entry.scale;
      if (projW > targetTileSize || projH > targetTileSize) {
        throw new Error(
          `A5 タイル "${entry.name}" の拡大後サイズ（${projW}x${projH}）が 1 タイルサイズ（${targetTileSize}x${targetTileSize}）を超えています。複数マス素材は B〜E シートを使用してください。`,
        );
      }
      if (projW < targetTileSize || projH < targetTileSize) {
        throw new Error(
          `A5 タイル "${entry.name}" の拡大後サイズ（${projW}x${projH}）が 1 タイルサイズ（${targetTileSize}x${targetTileSize}）未満になり透過隙間が生じます。scale を省略して自動整数拡大するか、余白付き素材は B〜E シートを使用してください。`,
        );
      }
      scaleFactor = entry.scale;
    } else {
      if (entry.buffer.width !== entry.buffer.height) {
        throw new Error(
          `A5 タイル "${entry.name}" は正方形（${entry.buffer.width}x${entry.buffer.height}）ではありません。非正方形素材は B〜E シートを使用してください。`,
        );
      }
      const sc = resolveRpgMakerScale(entry.buffer.width, targetTileSize, false);
      if (!sc.ok) throw new Error(`"${entry.name}": ${sc.error} ${sc.hint}`);
      scaleFactor = sc.scale;
    }
    const baked = bakeNormalOverrideIfNeeded(entry.buffer, { tile: true });
    const scaled = scalePixelBufferNearest(baked, scaleFactor);

    const col = slot % 8;
    const row = Math.floor(slot / 8);
    const px = col * targetTileSize;
    const py = row * targetTileSize;
    blitRect(scaled, 0, 0, scaled.width, scaled.height, out, px, py);
    placed.push({
      inputIndex,
      placement: {
        name: entry.name,
        source: entry.source,
        role: "tile",
        slotIndex: slot,
        tileX: col,
        tileY: row,
        tileW: 1,
        tileH: 1,
        pixelRect: [px, py, targetTileSize, targetTileSize],
      },
    });
  }

  const { placements, placementInputIndices } = sortPlacementsWithIndices(placed);
  return { sheetKind: "A5", tileSize: targetTileSize, buffer: out, placements, placementInputIndices, warnings };
}

export interface RpgMakerUpperItemInput {
  readonly name: string;
  readonly source: string;
  readonly buffer: PixelBuffer;
  /** 整数拡大倍率（省略時は元タイル比率から自動決定、判定不能時は 1）。 */
  readonly scale?: number;
  /** 明示配置先のタイル座標（列 0..15、行 0..15）。省略時は左右 8 列ページ境界を跨がない自動配置。 */
  readonly tileX?: number;
  readonly tileY?: number;
  /** セル内揃え（既定 "bottom-center": ツクール標準の足元接地）。 */
  readonly align?: "bottom-center" | "center" | "top-left";
}

/**
 * RPG ツクール MZ 上層タイルシート B / C / D / E（16T×16T = 768×768@48px）を組み立てる。
 * - B シートは `(0, 0)` を消しゴム用透過セルとして自動予約する。
 * - 左右 8×16 ページ境界（列 7→8）を複数マス素材が跨がないよう厳密に制約する。
 */
export function assembleRpgMakerUpperSheet(
  kind: "B" | "C" | "D" | "E",
  entries: readonly RpgMakerUpperItemInput[],
  targetTileSize: RpgMakerTileSize = 48,
): RpgMakerSheetResult {
  const out = new PixelBuffer(targetTileSize * 16, targetTileSize * 16);
  const occupied = new Uint8Array(16 * 16);
  const placements: RpgMakerSlotPlacement[] = [];
  const placementInputIndices: number[] = [];
  const warnings: string[] = [];

  // B シートの (0, 0) は RPG ツクール MZ 仕様で必須の透過消しゴムタイル
  if (kind === "B") {
    occupied[0] = 1;
  }

  const isAreaFree = (x: number, y: number, w: number, h: number): boolean => {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(w) || !Number.isInteger(h)) return false;
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 16 || y + h > 16) return false;
    // 左右ページ境界（0..7 vs 8..15）を跨ぐ配置はエディタ上で真っ二つになるため禁止
    const startPage = x < 8 ? 0 : 1;
    const endPage = x + w - 1 < 8 ? 0 : 1;
    if (startPage !== endPage) return false;
    for (let ry = y; ry < y + h; ry++) {
      for (let rx = x; rx < x + w; rx++) {
        if (occupied[ry * 16 + rx] !== 0) return false;
      }
    }
    return true;
  };

  const markArea = (x: number, y: number, w: number, h: number): void => {
    for (let ry = y; ry < y + h; ry++) {
      for (let rx = x; rx < x + w; rx++) {
        occupied[ry * 16 + rx] = 1;
      }
    }
  };

  // 明示座標配置を先に処理してから自動配置で空き領域を埋める
  const indexed = entries.map((entry, inputIndex) => ({ entry, inputIndex }));
  const ordered = [
    ...indexed.filter((e) => e.entry.tileX !== undefined || e.entry.tileY !== undefined),
    ...indexed.filter((e) => e.entry.tileX === undefined && e.entry.tileY === undefined),
  ];

  const usedScales = new Set<number>();

  for (const { entry, inputIndex } of ordered) {
    let scale = entry.scale;
    if (scale === undefined) {
      // 正方形で targetTileSize の約数なら自動スケール（例: 16×16 → 3x = 48×48）、それ以外は 1x
      if (
        entry.buffer.width === entry.buffer.height &&
        entry.buffer.width > 0 &&
        targetTileSize % entry.buffer.width === 0
      ) {
        scale = targetTileSize / entry.buffer.width;
      } else {
        scale = 1;
      }
    }
    if (!Number.isInteger(scale) || scale < 1 || scale > 16) {
      throw new Error(`"${entry.name}" の scale (${scale}) は 1〜16 の整数が必要です。`);
    }

    // メモリ確保前に拡大後のタイル占有サイズを先行検証する
    const projW = entry.buffer.width * scale;
    const projH = entry.buffer.height * scale;
    const tileW = Math.max(1, Math.ceil(projW / targetTileSize));
    const tileH = Math.max(1, Math.ceil(projH / targetTileSize));
    if (tileW > 8 || tileH > 16) {
      throw new Error(
        `シート ${kind} 素材 "${entry.name}" の占有サイズ（${tileW}x${tileH} タイル、拡大後 ${projW}x${projH}px）が 1 ページ上限（8x16 タイル）を超えています。`,
      );
    }

    let placeX = -1;
    let placeY = -1;

    if (entry.tileX !== undefined || entry.tileY !== undefined) {
      const tx = entry.tileX ?? 0;
      const ty = entry.tileY ?? 0;
      if (!Number.isInteger(tx) || !Number.isInteger(ty)) {
        throw new Error(`シート ${kind} 素材 "${entry.name}" の配置座標 (${tx}, ${ty}) は整数で指定してください。`);
      }
      if (kind === "B" && tx === 0 && ty === 0) {
        throw new Error(
          `B シートの (0, 0) は RPG ツクール MZ の消しゴム用透過セルとして予約されているため、"${entry.name}" を配置できません。`,
        );
      }
      if (!isAreaFree(tx, ty, tileW, tileH)) {
        throw new Error(
          `シート ${kind} の座標 (${tx}, ${ty}) に "${entry.name}"（${tileW}x${tileH} タイル）を配置できません（重複、範囲外、または左右 8 列ページ境界を跨いでいます）。`,
        );
      }
      placeX = tx;
      placeY = ty;
    } else {
      // 左ページ（0..7）→ 右ページ（8..15）の順に空き領域をスキャン
      outer: for (const pageStart of [0, 8]) {
        for (let ty = 0; ty <= 16 - tileH; ty++) {
          for (let tx = pageStart; tx <= pageStart + 8 - tileW; tx++) {
            if (isAreaFree(tx, ty, tileW, tileH)) {
              placeX = tx;
              placeY = ty;
              break outer;
            }
          }
        }
      }
      if (placeX < 0) {
        throw new Error(
          `シート ${kind}（16x16 タイル）に "${entry.name}"（${tileW}x${tileH} タイル）の空き領域がありません。次シート（C/D/E）へ分割してください。`,
        );
      }
    }

    const baked = bakeNormalOverrideIfNeeded(entry.buffer);
    const scaled = scalePixelBufferNearest(baked, scale);
    markArea(placeX, placeY, tileW, tileH);
    usedScales.add(scale);

    const cellPxW = tileW * targetTileSize;
    const cellPxH = tileH * targetTileSize;
    const px = placeX * targetTileSize;
    const py = placeY * targetTileSize;
    const align = entry.align ?? "bottom-center";
    const ox = align === "top-left" ? 0 : Math.floor((cellPxW - scaled.width) / 2);
    const oy = align === "top-left" ? 0 : align === "center" ? Math.floor((cellPxH - scaled.height) / 2) : cellPxH - scaled.height;
    blitRect(scaled, 0, 0, scaled.width, scaled.height, out, px + ox, py + oy);

    const page: "left" | "right" = placeX < 8 ? "left" : "right";
    const pageLocalX = placeX < 8 ? placeX : placeX - 8;
    const slotIndex = (page === "right" ? 128 : 0) + placeY * 8 + pageLocalX;
    placements.push({
      name: entry.name,
      source: entry.source,
      role: tileW > 1 || tileH > 1 ? "prop" : "tile",
      slotIndex,
      page,
      tileX: placeX,
      tileY: placeY,
      tileW,
      tileH,
      pixelRect: [px, py, cellPxW, cellPxH],
    });
    placementInputIndices.push(inputIndex);
  }

  if (usedScales.size > 1 && entries.some((e) => e.scale === undefined)) {
    warnings.push(
      `シート ${kind} 内で異なる拡大倍率（${[...usedScales].sort((a, b) => a - b).map((s) => `${s}x`).join(" / ")}）が混在しています。ドット密度を揃えるには --scale または各エントリの scale を明示してください。`,
    );
  }

  return { sheetKind: kind, tileSize: targetTileSize, buffer: out, placements, placementInputIndices, warnings };
}

// ============================================================
// RPG ツクール MZ 実機オートタイル再構築シミュレータ（継ぎ目検証）
// ============================================================

/** RPG ツクール MZ と同一の 4 分割ハーフタイル結合でフロアタイル 1 マスを描画する。 */
export function renderRpgFloorTile(
  block: PixelBuffer,
  tileSize: number,
  shape: number,
  dst: PixelBuffer,
  dstX: number,
  dstY: number,
  blockOx = 0,
  blockOy = 0,
): void {
  const half = tileSize >> 1;
  const quad = RPGMAKER_FLOOR_TABLE[Math.max(0, Math.min(47, shape))]!;
  const offsets: readonly (readonly [number, number])[] = [
    [0, 0],
    [half, 0],
    [0, half],
    [half, half],
  ];
  for (let i = 0; i < 4; i++) {
    const [qx, qy] = quad[i]!;
    const [ox, oy] = offsets[i]!;
    blitRect(block, blockOx + qx * half, blockOy + qy * half, half, half, dst, dstX + ox, dstY + oy);
  }
}

/** RPG ツクール MZ と同一の 4 分割ハーフタイル結合で壁タイル 1 マスを描画する。 */
export function renderRpgWallTile(
  block: PixelBuffer,
  tileSize: number,
  shape: number,
  dst: PixelBuffer,
  dstX: number,
  dstY: number,
  blockOx = 0,
  blockOy = 0,
): void {
  const half = tileSize >> 1;
  const quad = RPGMAKER_WALL_TABLE[Math.max(0, Math.min(15, shape))]!;
  const offsets: readonly (readonly [number, number])[] = [
    [0, 0],
    [half, 0],
    [0, half],
    [half, half],
  ];
  for (let i = 0; i < 4; i++) {
    const [qx, qy] = quad[i]!;
    const [ox, oy] = offsets[i]!;
    blitRect(block, blockOx + qx * half, blockOy + qy * half, half, half, dst, dstX + ox, dstY + oy);
  }
}

/** RPG ツクール MZ と同一の 4 分割ハーフタイル結合で滝タイル 1 マスを描画する。 */
export function renderRpgWaterfallTile(
  block: PixelBuffer,
  tileSize: number,
  shape: number,
  animFrame: number,
  dst: PixelBuffer,
  dstX: number,
  dstY: number,
  blockOx = 0,
  blockOy = 0,
): void {
  const half = tileSize >> 1;
  const quad = RPGMAKER_WATERFALL_TABLE[Math.max(0, Math.min(3, shape))]!;
  const rowShift = (((animFrame % 3) + 3) % 3) * 2;
  const offsets: readonly (readonly [number, number])[] = [
    [0, 0],
    [half, 0],
    [0, half],
    [half, half],
  ];
  for (let i = 0; i < 4; i++) {
    const [qx, qy] = quad[i]!;
    const [ox, oy] = offsets[i]!;
    blitRect(block, blockOx + qx * half, blockOy + (qy + rowShift) * half, half, half, dst, dstX + ox, dstY + oy);
  }
}

// テストミニマップ（7×5）: 孤立 1×1、L 字内角、3×3 塊、1 マス通路、先端キャップをすべて 1 画面で検証
const FLOOR_SIM_GRID: readonly string[] = [
  "###.#..",
  "###....",
  "##.###.",
  "###.##.",
  "..#....",
];

function countInteriorSeamHoles(buf: PixelBuffer, grid: readonly string[], tileSize: number): number {
  const rows = grid.length;
  const cols = grid[0]!.length;
  const half = tileSize >> 1;
  let issues = 0;
  let totalOpaque = 0;
  let filledCells = 0;

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      if (grid[gy]![gx] !== "#") continue;
      filledCells++;
      for (let y = gy * tileSize; y < (gy + 1) * tileSize; y++) {
        for (let x = gx * tileSize; x < (gx + 1) * tileSize; x++) {
          if (buf.rgba[(y * buf.width + x) * 4 + 3]! > 0) totalOpaque++;
        }
      }

      // タイル内部のハーフタイル結合線（縦・横）の透過欠け検査（外周角丸 1〜2px×スケール分のみ除外し中央 75% を厳密検証）
      const margin = Math.max(1, Math.floor(tileSize / 8));
      if (half >= 2) {
        const midXL = gx * tileSize + half - 1;
        const midXR = gx * tileSize + half;
        for (let y = gy * tileSize + margin; y < (gy + 1) * tileSize - margin; y++) {
          const aL = buf.rgba[(y * buf.width + midXL) * 4 + 3]!;
          const aR = buf.rgba[(y * buf.width + midXR) * 4 + 3]!;
          if (aL === 0 || aR === 0) issues++;
        }
        const midYT = gy * tileSize + half - 1;
        const midYB = gy * tileSize + half;
        for (let x = gx * tileSize + margin; x < (gx + 1) * tileSize - margin; x++) {
          const aT = buf.rgba[(midYT * buf.width + x) * 4 + 3]!;
          const aB = buf.rgba[(midYB * buf.width + x) * 4 + 3]!;
          if (aT === 0 || aB === 0) issues++;
        }
      }

      // 右隣も接続している場合、境界 2 列いずれかの透過欠け（両側透明の隙間含む）を検査
      if (gx + 1 < cols && grid[gy]![gx + 1] === "#") {
        const xL = (gx + 1) * tileSize - 1;
        const xR = (gx + 1) * tileSize;
        for (let y = gy * tileSize + margin; y < (gy + 1) * tileSize - margin; y++) {
          const aL = buf.rgba[(y * buf.width + xL) * 4 + 3]!;
          const aR = buf.rgba[(y * buf.width + xR) * 4 + 3]!;
          if (aL === 0 || aR === 0) issues++;
        }
      }
      // 下隣も接続している場合、境界 2 行いずれかの透過欠け（両側透明の隙間含む）を検査
      if (gy + 1 < rows && grid[gy + 1]![gx] === "#") {
        const yT = (gy + 1) * tileSize - 1;
        const yB = (gy + 1) * tileSize;
        for (let x = gx * tileSize + margin; x < (gx + 1) * tileSize - margin; x++) {
          const aT = buf.rgba[(yT * buf.width + x) * 4 + 3]!;
          const aB = buf.rgba[(yB * buf.width + x) * 4 + 3]!;
          if (aT === 0 || aB === 0) issues++;
        }
      }
    }
  }
  if (filledCells > 0 && totalOpaque === 0) {
    return Math.max(issues, tileSize * tileSize);
  }
  return issues;
}

/** 2T×3T フロアブロックを RPG ツクール MZ 実機アルゴリズムで 7×5 テストマップへ描画する。 */
export function simulateRpgFloorAutotileMap(
  block: PixelBuffer,
  tileSize: number,
  blockOx = 0,
  blockOy = 0,
): { buffer: PixelBuffer; seamIssues: number } {
  const rows = FLOOR_SIM_GRID.length;
  const cols = FLOOR_SIM_GRID[0]!.length;
  const out = new PixelBuffer(cols * tileSize, rows * tileSize);
  const at = (x: number, y: number): boolean =>
    y >= 0 && y < rows && x >= 0 && x < cols && FLOOR_SIM_GRID[y]![x] === "#";

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      if (!at(gx, gy)) continue;
      let mask = 0;
      if (at(gx, gy - 1)) mask |= BIT_N;
      if (at(gx + 1, gy - 1)) mask |= BIT_NE;
      if (at(gx + 1, gy)) mask |= BIT_E;
      if (at(gx + 1, gy + 1)) mask |= BIT_SE;
      if (at(gx, gy + 1)) mask |= BIT_S;
      if (at(gx - 1, gy + 1)) mask |= BIT_SW;
      if (at(gx - 1, gy)) mask |= BIT_W;
      if (at(gx - 1, gy - 1)) mask |= BIT_NW;
      const shape = rpgFloorShapeFromMask(mask);
      renderRpgFloorTile(block, tileSize, shape, out, gx * tileSize, gy * tileSize, blockOx, blockOy);
    }
  }
  return { buffer: out, seamIssues: countInteriorSeamHoles(out, FLOOR_SIM_GRID, tileSize) };
}

// 壁テスト（5×4）: 3×2 壁面 + 1×2 柱。A4 ペア時は上段 2 行に天面を連結表示する
const WALL_SIM_GRID: readonly string[] = [
  "###.#",
  "###.#",
];

/** 2T×2T 壁ブロック（任意で A4 天面ブロック連結）を RPG ツクール MZ 実機アルゴリズムで描画する。 */
export function simulateRpgWallAutotileMap(
  wallBlock: PixelBuffer,
  tileSize: number,
  wallOx = 0,
  wallOy = 0,
  topBlock?: PixelBuffer,
  topOx = 0,
  topOy = 0,
): { buffer: PixelBuffer; seamIssues: number } {
  const cols = WALL_SIM_GRID[0]!.length;
  const topRows = topBlock ? 2 : 0;
  const wallRows = WALL_SIM_GRID.length;
  const out = new PixelBuffer(cols * tileSize, (topRows + wallRows) * tileSize);

  const atWall = (x: number, y: number): boolean =>
    y >= 0 && y < wallRows && x >= 0 && x < cols && WALL_SIM_GRID[y]![x] === "#";

  if (topBlock) {
    const topGrid = ["###.#", "###.#"];
    const atTop = (x: number, y: number): boolean =>
      y >= 0 && y < 2 && x >= 0 && x < cols && topGrid[y]![x] === "#";
    for (let gy = 0; gy < 2; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        if (!atTop(gx, gy)) continue;
        let mask = 0;
        if (atTop(gx, gy - 1)) mask |= BIT_N;
        if (atTop(gx + 1, gy - 1)) mask |= BIT_NE;
        if (atTop(gx + 1, gy)) mask |= BIT_E;
        if (atTop(gx + 1, gy + 1)) mask |= BIT_SE;
        if (atTop(gx, gy + 1)) mask |= BIT_S;
        if (atTop(gx - 1, gy + 1)) mask |= BIT_SW;
        if (atTop(gx - 1, gy)) mask |= BIT_W;
        if (atTop(gx - 1, gy - 1)) mask |= BIT_NW;
        renderRpgFloorTile(topBlock, tileSize, rpgFloorShapeFromMask(mask), out, gx * tileSize, gy * tileSize, topOx, topOy);
      }
    }
  }

  for (let gy = 0; gy < wallRows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      if (!atWall(gx, gy)) continue;
      let mask = 0;
      if (atWall(gx, gy - 1)) mask |= BIT_N;
      if (atWall(gx + 1, gy)) mask |= BIT_E;
      if (atWall(gx, gy + 1)) mask |= BIT_S;
      if (atWall(gx - 1, gy)) mask |= BIT_W;
      renderRpgWallTile(
        wallBlock,
        tileSize,
        rpgWallShapeFromMask(mask),
        out,
        gx * tileSize,
        (topRows + gy) * tileSize,
        wallOx,
        wallOy,
      );
    }
  }

  // 壁部＋天面（存在時）の双方で継ぎ目検査を行う
  const wallOnly = new PixelBuffer(cols * tileSize, wallRows * tileSize);
  blitRect(out, 0, topRows * tileSize, cols * tileSize, wallRows * tileSize, wallOnly, 0, 0);
  let seamIssues = countInteriorSeamHoles(wallOnly, WALL_SIM_GRID, tileSize);
  if (topBlock) {
    const topOnly = new PixelBuffer(cols * tileSize, topRows * tileSize);
    blitRect(out, 0, 0, cols * tileSize, topRows * tileSize, topOnly, 0, 0);
    seamIssues += countInteriorSeamHoles(topOnly, ["###.#", "###.#"], tileSize);
    // 天面と壁面の境界（y = topRows * tileSize - 1 vs topRows * tileSize）の透過欠け検査
    const yT = topRows * tileSize - 1;
    const yB = topRows * tileSize;
    const joinMargin = Math.max(1, Math.floor(tileSize / 8));
    for (let gx = 0; gx < cols; gx++) {
      if (WALL_SIM_GRID[0]![gx] !== "#") continue;
      for (let x = gx * tileSize + joinMargin; x < (gx + 1) * tileSize - joinMargin; x++) {
        const aT = out.rgba[(yT * out.width + x) * 4 + 3]!;
        const aB = out.rgba[(yB * out.width + x) * 4 + 3]!;
        if (aT === 0 || aB === 0) seamIssues++;
      }
    }
  }
  return { buffer: out, seamIssues };
}

/** A1 滝ブロック（2T×3T）を 3 マス幅 + 1 マス幅の 3 フレーム並びへシミュレート描画し、全 3 フレームの接続継ぎ目を検査する。 */
export function simulateRpgWaterfallMap(
  waterfallBlock: PixelBuffer,
  tileSize: number,
  blockOx = 0,
  blockOy = 0,
): { buffer: PixelBuffer; seamIssues: number } {
  const out = new PixelBuffer(tileSize * 5, tileSize * 3);
  let seamIssues = 0;
  const half = tileSize >> 1;
  const margin = Math.max(1, Math.floor(tileSize / 8));

  for (let f = 0; f < 3; f++) {
    const rowY = f * tileSize;
    // 左 3 マス: 左端・中央・右端
    renderRpgWaterfallTile(waterfallBlock, tileSize, 1, f, out, 0, rowY, blockOx, blockOy);
    renderRpgWaterfallTile(waterfallBlock, tileSize, 0, f, out, tileSize, rowY, blockOx, blockOy);
    renderRpgWaterfallTile(waterfallBlock, tileSize, 2, f, out, tileSize * 2, rowY, blockOx, blockOy);
    // 右端 1 マス: 単独幅滝
    renderRpgWaterfallTile(waterfallBlock, tileSize, 3, f, out, tileSize * 4, rowY, blockOx, blockOy);

    // 3 マス幅滝の接続境界（col 0->1、col 1->2）および中央タイルのハーフタイル境界の透過欠け検査
    let frameOpaque = 0;
    for (let y = rowY; y < rowY + tileSize; y++) {
      for (let x = 0; x < tileSize * 3; x++) {
        if (out.rgba[(y * out.width + x) * 4 + 3]! > 0) frameOpaque++;
      }
    }
    if (frameOpaque === 0) {
      seamIssues += tileSize * tileSize;
      continue;
    }
    for (const joinX of [tileSize, tileSize * 2, tileSize + half]) {
      for (let y = rowY + margin; y < rowY + tileSize - margin; y++) {
        const aL = out.rgba[(y * out.width + joinX - 1) * 4 + 3]!;
        const aR = out.rgba[(y * out.width + joinX) * 4 + 3]!;
        if (aL === 0 || aR === 0) seamIssues++;
      }
    }
  }
  return { buffer: out, seamIssues };
}
