// 汎用画像書き出し・シート配置で共有する中立ユーティリティ（RPG Maker 専用層へ依存しない）。

import type { Rgba } from "../graph/types";

export type RpgMakerCellAlign = "center" | "bottom-center" | "top-left";

/** `#RRGGBB` / `#RRGGBBAA` を RGBA 配列へパースする。 */
export function parseRpgMakerHexColor(hex: string): Rgba | null {
  const s = hex.trim();
  const m = s.match(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
  if (!m) return null;
  const raw = m[1]!;
  const r = parseInt(raw.slice(0, 2), 16);
  const g = parseInt(raw.slice(2, 4), 16);
  const b = parseInt(raw.slice(4, 6), 16);
  const a = raw.length === 8 ? parseInt(raw.slice(6, 8), 16) : 255;
  return [r, g, b, a];
}
