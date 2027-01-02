// シーンのライティング（RGB / R2 パレット LUT 段照明）セクション検証・コンパイル。
import { parseHexColor } from "../graph/color";
import { PALETTE_PRESETS } from "../graph/palettes";
import { suggest } from "../graph/suggest";
import type { JsonObject, JsonValue, Rgba } from "../graph/types";
import { DITHER_MODES, type DitherMode } from "../render/buffer";
import { isSceneLightingPreset, VALID_LIGHTING_PRESETS } from "./lighting";
import type {
  CompiledSceneBounceProbe,
  CompiledSceneLight,
  CompiledSceneLighting,
  CompiledSceneLutConfig,
  CompiledSceneLutFamily,
  SceneLightingMode,
  SceneLightingPreset,
  SceneNumberTrack,
} from "./types";

export type LightingErrorFn = (code: string, path: string, message: string, hint?: string) => void;
export type TrackParserFn = (raw: JsonValue | undefined, defaultVal: number, path: string, error: LightingErrorFn) => SceneNumberTrack;

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function checkKeys(obj: JsonObject, allowed: ReadonlySet<string>, path: string, error: LightingErrorFn): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) {
      const cand = suggest(k, allowed);
      error(
        "E_UNKNOWN_KEY",
        `${path}.${k}`,
        `${path} に未知のキー "${k}" があります。`,
        cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...allowed].join(", ")}`,
      );
    }
  }
}

const LIGHTING_KEYS = new Set([
  "enabled",
  "mode",
  "lut",
  "preset",
  "ambient",
  "sunDir",
  "sunColor",
  "sunIntensity",
  "bloom",
  "bloomRadius",
  "lights",
  "castShadows",
  "shadowOpacity",
  "shadowLength",
  "shadowColor",
  "paletteLock",
  "paletteLockDither",
  "contactShadows",
  "contactShadowOpacity",
  "contactShadowColor",
]);
const LIGHT_ITEM_KEYS = new Set([
  "id",
  "x",
  "y",
  "z",
  "radius",
  "color",
  "intensity",
  "flicker",
  "phase",
  "angle",
  "cone",
  "softness",
  "volumetric",
  "family",
]);
const LUT_KEYS = new Set([
  "palette",
  "bands",
  "wholeShiftMax",
  "familyHysteresis",
  "normalSplit",
  "skyFamily",
  "presetFamilies",
  "families",
  "bounceProbe",
  "lockFinal",
]);
const LUT_FAMILY_KEYS = new Set(["tint", "shadowColor", "highlightColor", "terminatorTint", "maxShift", "table"]);
const BOUNCE_PROBE_KEYS = new Set(["enabled", "cellSize", "strength", "maxStepShift", "excludeParts"]);

function compileSceneLutConfig(raw: JsonValue, error: LightingErrorFn): CompiledSceneLutConfig {
  const fallback: CompiledSceneLutConfig = {
    palette: "auto",
    bands: [0.18, 0.38, 0.58, 0.78, 0.92],
    wholeShiftMax: 12,
    familyHysteresis: 0.12,
    normalSplit: true,
    families: [],
    lockFinal: true,
  };
  if (!isObj(raw)) {
    error("E_SCENE", "lighting.lut", '"lighting.lut" はオブジェクトで書きます。');
    return fallback;
  }
  checkKeys(raw, LUT_KEYS, "lighting.lut", error);

  let palette: string | readonly string[] = "auto";
  if (raw.palette !== undefined) {
    if (typeof raw.palette === "string") {
      const key = raw.palette.trim().toLowerCase();
      if (key === "auto" || key in PALETTE_PRESETS) {
        palette = key;
      } else {
        error(
          "E_SCENE",
          "lighting.lut.palette",
          `未知のパレット "${raw.palette}" です。`,
          `指定可能: auto, ${Object.keys(PALETTE_PRESETS).join(", ")} または 2〜255 色の #rrggbb 配列`,
        );
      }
    } else if (Array.isArray(raw.palette) && raw.palette.every((c) => typeof c === "string")) {
      if (raw.palette.length < 2 || raw.palette.length > 255) {
        error("E_SCENE", "lighting.lut.palette", `パレット色数は 2〜255 色である必要があります（現在 ${raw.palette.length} 色）。`);
      } else {
        const list: string[] = [];
        for (let i = 0; i < raw.palette.length; i++) {
          const hex = raw.palette[i] as string;
          if (!parseHexColor(hex)) error("E_SCENE", `lighting.lut.palette[${i}]`, `色 "${hex}" の形式が不正です。`);
          else list.push(hex);
        }
        if (list.length >= 2) palette = list;
      }
    } else {
      error("E_SCENE", "lighting.lut.palette", '"lighting.lut.palette" は "auto" / プリセット名 / #rrggbb 配列で書きます。');
    }
  }

  let bands: readonly number[] = fallback.bands;
  if (raw.bands !== undefined) {
    if (
      Array.isArray(raw.bands) &&
      raw.bands.length >= 2 &&
      raw.bands.length <= 255 &&
      raw.bands.every((n) => typeof n === "number" && Number.isFinite(n))
    ) {
      bands = [...(raw.bands as number[])].sort((a, b) => a - b);
    } else {
      error("E_SCENE", "lighting.lut.bands", '"lighting.lut.bands" は 2〜255 個の有限数値配列で書きます。');
    }
  }

  const knownPaletteSize = Array.isArray(palette)
    ? palette.length
    : typeof palette === "string" && palette !== "auto" && palette in PALETTE_PRESETS
      ? Math.min(255, PALETTE_PRESETS[palette]!.length)
      : undefined;

  const families: CompiledSceneLutFamily[] = [];
  if (raw.families !== undefined) {
    if (!isObj(raw.families)) {
      error("E_SCENE", "lighting.lut.families", '"lighting.lut.families" はファミリ名 -> 定義オブジェクトで書きます。');
    } else {
      const fEntries = Object.entries(raw.families);
      if (fEntries.length > 254) {
        error("E_SCENE", "lighting.lut.families", `光源ファミリ数は最大 254 個までです（現在 ${fEntries.length} 個）。`);
      }
      for (const [fName, rawF] of fEntries.slice(0, 254)) {
        const fp = `lighting.lut.families.${fName}`;
        if (!isObj(rawF)) {
          error("E_SCENE", fp, "ファミリ定義はオブジェクトで書きます。");
          continue;
        }
        checkKeys(rawF, LUT_FAMILY_KEYS, fp, error);
        const parseOptCol = (v: JsonValue | undefined, k: string): Rgba | undefined => {
          if (v === undefined) return undefined;
          if (typeof v === "string") {
            const c = parseHexColor(v);
            if (!c) error("E_SCENE", `${fp}.${k}`, `色 "${v}" の形式が不正です。`);
            return c ?? undefined;
          }
          error("E_SCENE", `${fp}.${k}`, `${fp}.${k} は #rrggbb 文字列で書きます。`);
          return undefined;
        };
        let table: number[][] | undefined;
        if (rawF.table !== undefined) {
          if (
            Array.isArray(rawF.table) &&
            rawF.table.every(
              (row) =>
                Array.isArray(row) &&
                row.every(
                  (n) =>
                    typeof n === "number" &&
                    Number.isFinite(n) &&
                    Number.isInteger(n) &&
                    n >= 0 &&
                    (knownPaletteSize === undefined ? n < 255 : n < knownPaletteSize),
                ),
            )
          ) {
            table = (rawF.table as number[][]).map((row) => row.map((n) => Math.round(n)));
          } else {
            error(
              "E_SCENE",
              `${fp}.table`,
              '"table" は 0 以上・パレット色数未満の整数 2 次元配列で書きます。',
            );
          }
        }
        const tint = parseOptCol(rawF.tint, "tint");
        const shadowColor = parseOptCol(rawF.shadowColor, "shadowColor");
        const highlightColor = parseOptCol(rawF.highlightColor, "highlightColor");
        const terminatorTint = parseOptCol(rawF.terminatorTint, "terminatorTint");
        families.push({
          name: fName,
          ...(tint ? { tint } : {}),
          ...(shadowColor ? { shadowColor } : {}),
          ...(highlightColor ? { highlightColor } : {}),
          ...(terminatorTint ? { terminatorTint } : {}),
          maxShift:
            typeof rawF.maxShift === "number" && Number.isFinite(rawF.maxShift)
              ? Math.max(1, Math.min(8, Math.round(rawF.maxShift)))
              : 2,
          ...(table ? { table } : {}),
        });
      }
    }
  }

  const validFamilyNames = new Set<string>(
    families.length > 0 ? families.map((f) => f.name) : ["day", "torch", "moon"],
  );
  if (raw.skyFamily !== undefined) {
    if (typeof raw.skyFamily !== "string" || !validFamilyNames.has(raw.skyFamily)) {
      error(
        "E_SCENE",
        "lighting.lut.skyFamily",
        `未定義の skyFamily "${String(raw.skyFamily)}" です。`,
        `指定可能: ${[...validFamilyNames].join(", ")}`,
      );
    }
  }

  let presetFamilies: Record<string, string> | undefined;
  if (raw.presetFamilies !== undefined) {
    if (!isObj(raw.presetFamilies)) {
      error("E_SCENE", "lighting.lut.presetFamilies", '"presetFamilies" はプリセット名 -> ファミリ名のオブジェクトで書きます。');
    } else {
      presetFamilies = {};
      for (const [pk, pv] of Object.entries(raw.presetFamilies)) {
        if (typeof pv === "string" && validFamilyNames.has(pv)) {
          presetFamilies[pk] = pv;
        } else {
          error(
            "E_SCENE",
            `lighting.lut.presetFamilies.${pk}`,
            `未定義のファミリ名 "${String(pv)}" です。`,
            `指定可能: ${[...validFamilyNames].join(", ")}`,
          );
        }
      }
    }
  }

  let bounceProbe: CompiledSceneBounceProbe | undefined;
  if (raw.bounceProbe !== undefined) {
    if (!isObj(raw.bounceProbe)) {
      error("E_SCENE", "lighting.lut.bounceProbe", '"bounceProbe" はオブジェクトで書きます。');
    } else {
      checkKeys(raw.bounceProbe, BOUNCE_PROBE_KEYS, "lighting.lut.bounceProbe", error);
      const excludeParts: string[] = [];
      if (Array.isArray(raw.bounceProbe.excludeParts)) {
        for (const p of raw.bounceProbe.excludeParts) {
          if (typeof p === "string") excludeParts.push(p);
        }
      }
      bounceProbe = {
        enabled: typeof raw.bounceProbe.enabled === "boolean" ? raw.bounceProbe.enabled : true,
        cellSize: typeof raw.bounceProbe.cellSize === "number" ? Math.max(4, Math.min(32, Math.round(raw.bounceProbe.cellSize))) : 8,
        strength: typeof raw.bounceProbe.strength === "number" ? Math.max(0, Math.min(1, raw.bounceProbe.strength)) : 0.45,
        maxStepShift: typeof raw.bounceProbe.maxStepShift === "number" ? Math.max(0, Math.min(2, Math.round(raw.bounceProbe.maxStepShift))) : 1,
        excludeParts,
      };
    }
  }

  return {
    palette,
    bands,
    wholeShiftMax: typeof raw.wholeShiftMax === "number" ? Math.max(0, Math.min(128, Math.round(raw.wholeShiftMax))) : 12,
    familyHysteresis: typeof raw.familyHysteresis === "number" ? Math.max(0, Math.min(1, raw.familyHysteresis)) : 0.12,
    normalSplit: typeof raw.normalSplit === "boolean" ? raw.normalSplit : true,
    ...(typeof raw.skyFamily === "string" ? { skyFamily: raw.skyFamily } : {}),
    ...(presetFamilies ? { presetFamilies } : {}),
    families,
    ...(bounceProbe ? { bounceProbe } : {}),
    lockFinal: typeof raw.lockFinal === "boolean" ? raw.lockFinal : true,
  };
}

export function compileSceneLighting(
  rawLighting: JsonValue | undefined,
  parseTrack: TrackParserFn,
  error: LightingErrorFn,
): CompiledSceneLighting {
  const lights: CompiledSceneLight[] = [];
  const defaultLighting: CompiledSceneLighting = {
    enabled: false,
    preset: "day",
    bloom: 0.75,
    bloomRadius: 3,
    lights,
  };
  if (rawLighting === undefined) return defaultLighting;
  if (!isObj(rawLighting)) {
    error("E_SCENE", "lighting", '"lighting" はオブジェクトで書きます。');
    return defaultLighting;
  }

  const rl = rawLighting;
  checkKeys(rl, LIGHTING_KEYS, "lighting", error);
  let preset: SceneLightingPreset = "day";
  if (rl.preset !== undefined) {
    if (isSceneLightingPreset(rl.preset)) preset = rl.preset;
    else error("E_SCENE", "lighting.preset", `未知のライティング preset "${String(rl.preset)}" です。`, `指定可能: ${VALID_LIGHTING_PRESETS.join(", ")}`);
  }
  const enabled = typeof rl.enabled === "boolean" ? rl.enabled : true;
  const parseVec3 = (v: JsonValue | undefined, p: string): readonly [number, number, number] | undefined => {
    if (v === undefined) return undefined;
    if (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n))) {
      return [v[0] as number, v[1] as number, v[2] as number];
    }
    error("E_SCENE", p, `${p} は数値 3 個 [x, y, z] で書きます。`);
    return undefined;
  };
  if (Array.isArray(rl.lights)) {
    for (let i = 0; i < rl.lights.length; i++) {
      const item = rl.lights[i];
      const lp = `lighting.lights[${i}]`;
      if (!isObj(item)) {
        error("E_SCENE", lp, "ライト定義はオブジェクトで書きます。");
        continue;
      }
      checkKeys(item, LIGHT_ITEM_KEYS, lp, error);
      let col: Rgba = [255, 200, 110, 255];
      if (typeof item.color === "string") {
        const c = parseHexColor(item.color);
        if (!c) error("E_SCENE", `${lp}.color`, `色 "${item.color}" の形式が不正です。`);
        else col = c;
      }
      lights.push({
        id: typeof item.id === "string" ? item.id : `light_${i}`,
        x: parseTrack(item.x, 0, `${lp}.x`, error),
        y: parseTrack(item.y, 0, `${lp}.y`, error),
        z: typeof item.z === "number" ? item.z : 18,
        radius: typeof item.radius === "number" ? Math.max(4, item.radius) : 56,
        color: col,
        intensity: typeof item.intensity === "number" ? item.intensity : 1.0,
        flicker: typeof item.flicker === "number" ? Math.max(0, Math.min(0.6, item.flicker)) : 0,
        phase: typeof item.phase === "number" ? item.phase : i * 0.27,
        ...(item.angle !== undefined ? { angle: parseTrack(item.angle, 0, `${lp}.angle`, error) } : {}),
        ...(typeof item.cone === "number" ? { cone: Math.max(5, Math.min(360, item.cone)) } : {}),
        ...(typeof item.softness === "number" ? { softness: Math.max(0.05, Math.min(1, item.softness)) } : {}),
        ...(typeof item.volumetric === "number" ? { volumetric: Math.max(0, Math.min(1, item.volumetric)) } : {}),
        ...(typeof item.family === "string" && item.family.trim() !== "" ? { family: item.family.trim() } : {}),
      });
    }
  }
  let shadowColor: Rgba | undefined;
  if (rl.shadowColor !== undefined) {
    if (typeof rl.shadowColor === "string") {
      const sc = parseHexColor(rl.shadowColor);
      if (!sc) error("E_SCENE", "lighting.shadowColor", `色 "${rl.shadowColor}" の形式が不正です。`);
      else shadowColor = sc;
    } else {
      error("E_SCENE", "lighting.shadowColor", '"lighting.shadowColor" は #rrggbb 文字列で書きます。');
    }
  }
  let paletteLock: string | readonly string[] | undefined;
  if (rl.paletteLock !== undefined && rl.paletteLock !== null && rl.paletteLock !== "") {
    if (typeof rl.paletteLock === "string") {
      const key = rl.paletteLock.trim().toLowerCase();
      if (key === "snes" || key === "rgb555" || key in PALETTE_PRESETS) {
        paletteLock = key;
      } else {
        error(
          "E_SCENE",
          "lighting.paletteLock",
          `未知のパレットロック "${rl.paletteLock}" です。`,
          `指定可能: ${[...Object.keys(PALETTE_PRESETS), "snes"].join(", ")} または #rrggbb 配列`,
        );
      }
    } else if (Array.isArray(rl.paletteLock) && rl.paletteLock.length >= 2 && rl.paletteLock.every((c) => typeof c === "string")) {
      const validHexes: string[] = [];
      for (let ci = 0; ci < rl.paletteLock.length; ci++) {
        const hex = rl.paletteLock[ci] as string;
        if (!parseHexColor(hex)) error("E_SCENE", `lighting.paletteLock[${ci}]`, `色 "${hex}" の形式が不正です。`);
        else validHexes.push(hex);
      }
      if (validHexes.length >= 2) paletteLock = validHexes;
    } else {
      error("E_SCENE", "lighting.paletteLock", '"lighting.paletteLock" はプリセット名または 2 色以上の #rrggbb 配列で書きます。');
    }
  }
  let paletteLockDither: DitherMode | undefined;
  if (rl.paletteLockDither !== undefined) {
    if (typeof rl.paletteLockDither === "string" && (DITHER_MODES as readonly string[]).includes(rl.paletteLockDither)) {
      paletteLockDither = rl.paletteLockDither as DitherMode;
    } else {
      error("E_SCENE", "lighting.paletteLockDither", `未知のディザ方式 "${String(rl.paletteLockDither)}" です。`);
    }
  }
  let contactShadowColor: Rgba | undefined;
  if (rl.contactShadowColor !== undefined) {
    if (typeof rl.contactShadowColor === "string") {
      const parsed = parseHexColor(rl.contactShadowColor);
      if (!parsed) error("E_SCENE", "lighting.contactShadowColor", `色 "${rl.contactShadowColor}" の形式が不正です。`);
      else contactShadowColor = parsed;
    } else {
      error("E_SCENE", "lighting.contactShadowColor", '"lighting.contactShadowColor" は #rrggbb 文字列で書きます。');
    }
  }
  let mode: SceneLightingMode | undefined;
  if (rl.mode !== undefined) {
    if (rl.mode === "rgb" || rl.mode === "lut") mode = rl.mode;
    else error("E_SCENE", "lighting.mode", `未知の lighting.mode "${String(rl.mode)}" です。`, "指定可能: rgb, lut");
  }
  let lut: CompiledSceneLutConfig | undefined;
  if (rl.lut !== undefined) lut = compileSceneLutConfig(rl.lut, error);
  else if (mode === "lut") lut = compileSceneLutConfig({}, error);

  if (lut) {
    const validFams = new Set<string>(
      lut.families.length > 0 ? lut.families.map((f) => f.name) : ["day", "torch", "moon"],
    );
    for (let i = 0; i < lights.length; i++) {
      const f = lights[i]!.family;
      if (f && !validFams.has(f)) {
        error(
          "E_SCENE",
          `lighting.lights[${i}].family`,
          `未定義の光源ファミリ "${f}" です。`,
          `指定可能: ${[...validFams].join(", ")}`,
        );
      }
    }
  }

  return {
    enabled,
    ...(mode ? { mode } : {}),
    ...(lut ? { lut } : {}),
    preset,
    ...(rl.ambient !== undefined ? { ambient: parseVec3(rl.ambient, "lighting.ambient") } : {}),
    ...(rl.sunDir !== undefined ? { sunDir: parseVec3(rl.sunDir, "lighting.sunDir") } : {}),
    ...(rl.sunColor !== undefined ? { sunColor: parseVec3(rl.sunColor, "lighting.sunColor") } : {}),
    ...(typeof rl.sunIntensity === "number" ? { sunIntensity: rl.sunIntensity } : {}),
    bloom: typeof rl.bloom === "number" ? Math.max(0, Math.min(3, rl.bloom)) : 0.85,
    bloomRadius: typeof rl.bloomRadius === "number" ? Math.max(0, Math.min(6, Math.round(rl.bloomRadius))) : 3,
    lights,
    ...(typeof rl.castShadows === "boolean" ? { castShadows: rl.castShadows } : {}),
    ...(typeof rl.shadowOpacity === "number" ? { shadowOpacity: Math.max(0, Math.min(0.9, rl.shadowOpacity)) } : {}),
    ...(typeof rl.shadowLength === "number" ? { shadowLength: Math.max(0.15, Math.min(2.5, rl.shadowLength)) } : {}),
    ...(shadowColor ? { shadowColor } : {}),
    ...(paletteLock ? { paletteLock } : {}),
    ...(paletteLockDither ? { paletteLockDither } : {}),
    ...(typeof rl.contactShadows === "boolean" ? { contactShadows: rl.contactShadows } : {}),
    ...(typeof rl.contactShadowOpacity === "number"
      ? { contactShadowOpacity: Math.max(0, Math.min(0.95, rl.contactShadowOpacity)) }
      : {}),
    ...(contactShadowColor ? { contactShadowColor } : {}),
  };
}
