// CST 最小差分リカラー（Phase 3 `pxgraph recolor`）。
// `graph/palettes.ts`（純粋なパレット定数・最近傍探索）から編集層へ分離し、循環依存を排除する。

import { darkenColor, formatHexColor, lightenColor, parseHexColor, saturateColor, shiftHueColor } from "../graph/color";
import { parseJson } from "../graph/json";
import { PALETTE_PRESETS, nearestPaletteHex } from "../graph/palettes";
import type { JsonObject, Rgba } from "../graph/types";
import { setGraphParamValue, setPaletteEntry, setPaletteRampStop } from "./ops";

export interface RecolorOptions {
  /** 組み込みパレット名（pico8, sweetie16, gameboy, endesga32, nes, apollo）またはカスタム #hex 配列。 */
  palette?: string | readonly string[];
  /** 色相シフト（度）。 */
  hue?: number;
  /** 彩度変化（-1..1）。 */
  sat?: number;
  /** 明度変化（-1..1）。 */
  light?: number;
}

export interface RecolorResult {
  text: string;
  changes: Array<{ path: string; from: string; to: string }>;
}

function transformHex(hex: string, options: RecolorOptions, paletteHexes: readonly string[] | null): string {
  const parsed = parseHexColor(hex);
  if (!parsed) return hex;
  let cur: Rgba = parsed;
  if (options.hue) cur = shiftHueColor(cur, options.hue);
  if (options.sat) cur = saturateColor(cur, options.sat);
  if (options.light) {
    cur = options.light > 0 ? lightenColor(cur, options.light) : darkenColor(cur, -options.light);
  }
  if (paletteHexes && paletteHexes.length > 0) {
    return nearestPaletteHex(cur, paletteHexes);
  }
  return formatHexColor(cur);
}

/**
 * グラフファイル内の color 型 `params` およびリテラル `#rrggbb` の `palette` エントリを
 * CST 最小差分でリカラーする。式参照（`$color`, `ramp(...)`）は壊さずに保つ。
 */
export function recolorGraphText(text: string, options: RecolorOptions): RecolorResult {
  const parsed = parseJson(text);
  if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    throw new Error("JSON オブジェクトとして読めません。");
  }
  const root = parsed.value as JsonObject;
  let paletteHexes: readonly string[] | null = null;
  if (typeof options.palette === "string") {
    const preset = PALETTE_PRESETS[options.palette.toLowerCase()];
    if (!preset) {
      throw new Error(
        `未知のパレット "${options.palette}" です。使えるプリセット: ${Object.keys(PALETTE_PRESETS).join(", ")}`,
      );
    }
    paletteHexes = preset;
  } else if (Array.isArray(options.palette)) {
    paletteHexes = options.palette;
  }

  let updated = text;
  const changes: Array<{ path: string; from: string; to: string }> = [];

  // 1. params の color エントリを変換
  const rawParams = root.params;
  if (rawParams && typeof rawParams === "object" && !Array.isArray(rawParams)) {
    for (const [name, val] of Object.entries(rawParams)) {
      if (typeof val === "string" && val.startsWith("#")) {
        const next = transformHex(val, options, paletteHexes);
        if (next.toLowerCase() !== val.toLowerCase()) {
          updated = setGraphParamValue(updated, name, next);
          changes.push({ path: `params.${name}`, from: val, to: next });
        }
      } else if (val && typeof val === "object" && !Array.isArray(val) && val.type === "color" && typeof val.value === "string") {
        const next = transformHex(val.value, options, paletteHexes);
        if (next.toLowerCase() !== val.value.toLowerCase()) {
          updated = setGraphParamValue(updated, name, next);
          changes.push({ path: `params.${name}`, from: val.value, to: next });
        }
      }
    }
  }

  // 2. palette 内のリテラル #hex 単色・色配列ストップも変換（$param や式はそのまま保って追随させる）
  const rawPalette = root.palette;
  if (rawPalette && typeof rawPalette === "object" && !Array.isArray(rawPalette)) {
    for (const [name, val] of Object.entries(rawPalette)) {
      if (typeof val === "string" && /^#[0-9a-fA-F]{3,8}$/.test(val.trim())) {
        const next = transformHex(val.trim(), options, paletteHexes);
        if (next.toLowerCase() !== val.trim().toLowerCase()) {
          updated = setPaletteEntry(updated, name, next);
          changes.push({ path: `palette.${name}`, from: val.trim(), to: next });
        }
      } else if (Array.isArray(val)) {
        val.forEach((stop, idx) => {
          if (typeof stop === "string" && /^#[0-9a-fA-F]{3,8}$/.test(stop.trim())) {
            const next = transformHex(stop.trim(), options, paletteHexes);
            if (next.toLowerCase() !== stop.trim().toLowerCase()) {
              updated = setPaletteRampStop(updated, name, idx, next);
              changes.push({ path: `palette.${name}[${idx}]`, from: stop.trim(), to: next });
            }
          }
        });
      }
    }
  }

  return { text: updated, changes };
}
