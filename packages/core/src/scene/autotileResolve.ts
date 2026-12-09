// Phase 12: 16 枚 / 47 枚オートタイル（8 近傍ビットマスク）解決ユーティリティ。
// `pattern.autotile` の AUTOTILE_16_MASKS / AUTOTILE_47_MASKS を単一の正としてそのまま参照する。

import { AUTOTILE_16_MASKS, AUTOTILE_47_MASKS } from "../nodes/pattern/autotile";

const BIT_N = 1;
const BIT_NE = 2;
const BIT_E = 4;
const BIT_SE = 8;
const BIT_S = 16;
const BIT_SW = 32;
const BIT_W = 64;
const BIT_NW = 128;

const MASK_TO_INDEX_47 = new Map<number, number>();
for (let i = 0; i < AUTOTILE_47_MASKS.length; i++) {
  MASK_TO_INDEX_47.set(AUTOTILE_47_MASKS[i]!, i);
}

/**
 * 8 近傍の同種地形フラグから 47 枚オートタイルの正規化ビットマスクとインデックス（0..46）を返す。
 * 47 枚シートは 12 列 × 4 行配置（col = idx % 12, row = Math.floor(idx / 12)）。
 */
export function resolveAutotile47(
  n: boolean,
  ne: boolean,
  e: boolean,
  se: boolean,
  s: boolean,
  sw: boolean,
  w: boolean,
  nw: boolean,
): { index: number; mask: number; col: number; row: number } {
  let mask = 0;
  if (n) mask |= BIT_N;
  if (e) mask |= BIT_E;
  if (s) mask |= BIT_S;
  if (w) mask |= BIT_W;
  if (n && e && ne) mask |= BIT_NE;
  if (s && e && se) mask |= BIT_SE;
  if (s && w && sw) mask |= BIT_SW;
  if (n && w && nw) mask |= BIT_NW;
  const index = MASK_TO_INDEX_47.get(mask) ?? 0;
  return { index, mask, col: index % 12, row: Math.floor(index / 12) };
}

/**
 * 4 近傍（N/E/S/W）の同種地形フラグから 16 枚オートタイルのインデックス（0..15）を返す。
 * 16 枚シートは 4 列 × 4 行配置（col = idx % 4, row = Math.floor(idx / 4)）。
 */
export function resolveAutotile16(
  n: boolean,
  e: boolean,
  s: boolean,
  w: boolean,
): { index: number; mask: number; col: number; row: number } {
  const index = (n ? 1 : 0) | (e ? 2 : 0) | (s ? 4 : 0) | (w ? 8 : 0);
  const mask = AUTOTILE_16_MASKS[index] ?? 0;
  return { index, mask, col: index % 4, row: Math.floor(index / 4) };
}
