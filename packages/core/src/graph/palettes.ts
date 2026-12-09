// 定番ピクセルアートパレット集と CST 最小差分リカラー（Phase 3 `pxgraph recolor`）。

import { setGraphParamValue, setPaletteEntry, setPaletteRampStop } from "../edit/ops";
import { formatHexColor, lightenColor, darkenColor, parseHexColor, saturateColor, shiftHueColor } from "./color";
import { parseJson } from "./json";
import type { JsonObject, Rgba } from "./types";

export const PALETTE_PRESETS: Readonly<Record<string, readonly string[]>> = {
  pico8: [
    "#000000", "#1d2b53", "#7e2553", "#008751",
    "#ab5236", "#5f574f", "#c2c3c7", "#fff1e8",
    "#ff004d", "#ffa300", "#ffec27", "#00e436",
    "#29adff", "#83769c", "#ff77a8", "#ffccaa",
  ],
  sweetie16: [
    "#1a1c2c", "#5d275d", "#b13e53", "#ef7d57",
    "#ffcd75", "#a7f070", "#38b764", "#257179",
    "#29366f", "#3b5dc9", "#41a6f6", "#73eff7",
    "#f4f4f4", "#94b0c2", "#566c86", "#333c57",
  ],
  gameboy: ["#0f380f", "#306230", "#8bac0f", "#9bbc0f"],
  endesga32: [
    "#be4a2f", "#d77643", "#ead4aa", "#e4a672", "#b86f50", "#733e39", "#3e2731", "#a22633",
    "#e43b44", "#f77622", "#feae34", "#fee761", "#63c74d", "#3e8948", "#265c42", "#193c3e",
    "#124e89", "#0099db", "#2ce8f5", "#ffffff", "#c0cbdc", "#8b9bb4", "#5a6988", "#3a4466",
    "#262b44", "#181425", "#ff0044", "#68386c", "#b55088", "#f6757a", "#e8b796", "#c28569",
  ],
  nes: [
    "#000000", "#fcfcfc", "#f8f8f8", "#bcbcbc", "#7c7c7c", "#a4e4fc", "#3cbcfc", "#0078f8",
    "#0000fc", "#b8b8f8", "#6888fc", "#0058f8", "#0000bc", "#d8b8f8", "#9878f8", "#6844fc",
    "#4428bc", "#f8b8f8", "#f878f8", "#d800cc", "#940084", "#f8a4c0", "#f85898", "#e40058",
    "#a80020", "#f0d0b0", "#f87858", "#f83800", "#a81000", "#fce0a8", "#fca044", "#e45c10",
    "#881400", "#f8d878", "#f8b800", "#ac7c00", "#503000", "#d8f878", "#b8f818", "#00b800",
    "#007800", "#b8f8b8", "#58d854", "#00a800", "#006800", "#b8f8d8", "#58f898", "#00a844",
  ],
  apollo: [
    "#172038", "#253a5e", "#3c5e8b", "#4f8fba", "#73bed3", "#a4dddb", "#19332d", "#25562e",
    "#468232", "#75a743", "#a8ca58", "#d0da91", "#4d2b32", "#7a4841", "#ad7757", "#c09473",
    "#d7b594", "#e7d5b3", "#341c27", "#602c2c", "#884b2b", "#be772b", "#de9e41", "#e8c170",
    "#241527", "#411d31", "#752438", "#a53030", "#cf573c", "#da863e", "#1e1d39", "#402751",
    "#7a367b", "#a23e8c", "#c65197", "#df84a5", "#090a14", "#10141f", "#151d28", "#202e37",
    "#394a50", "#577277", "#819796", "#a8b5b2", "#c7cfcc", "#ebede9",
  ],
};

export function nearestPaletteHex(rgba: Rgba, paletteHexes: readonly string[]): string {
  let best = paletteHexes[0] ?? "#000000";
  let bestDist = Infinity;
  for (const hex of paletteHexes) {
    const c = parseHexColor(hex);
    if (!c) continue;
    // 人間の視感に近い重み付き RGB 距離
    const dr = rgba[0] - c[0];
    const dg = rgba[1] - c[1];
    const db = rgba[2] - c[2];
    const dist = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
    if (dist < bestDist) {
      bestDist = dist;
      best = hex;
    }
  }
  return best;
}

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
