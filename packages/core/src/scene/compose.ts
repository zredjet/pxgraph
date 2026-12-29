// Phase 12: 宣言的 2D シーン／マップ合成エンジン（`*.scene.px.json` の検証・コンパイル・CPU 決定的合成）。
// 純粋 TS（Node fs 非依存）。パララックス・16/47枚オートタイル自動解決・Y ソート・HD-2D 4ch 照明・HUD を 1 パスで合成する。

import { parseHexColor } from "../graph/color";
import { isEasingName, type EasingName } from "../graph/easing";
import { hash01 } from "../graph/hash";
import { parseJson } from "../graph/json";
import { PALETTE_PRESETS } from "../graph/palettes";
import { isLookPreset, VALID_LOOK_PRESETS } from "../graph/style";
import { suggest } from "../graph/suggest";
import type { Issue, JsonObject, JsonValue, LookPreset, Rgba } from "../graph/types";
import { applyGradeToBuffer, GRADE_PRESETS, type GradePreset } from "../nodes/pixel/grade";
import { applyLookToBuffer } from "../nodes/pixel/look";
import { DITHER_MODES, FLAG_SHADOW, PixelBuffer, type DitherMode } from "../render/buffer";
import { extractEmissiveMap, extractSpecularMap } from "../render/channels";
import { generateNormalMap } from "../render/normal";
import { resolveAutotile16, resolveAutotile47 } from "./autotileResolve";
import {
  applySceneAtmosphere,
  applySceneChromatic,
  applySceneGodrays,
  applySceneLighting,
  applySceneLightning,
  applyScenePaletteLock,
  applySceneVignette,
  applySceneWaterReflection,
  applySceneWeather,
  evalSceneTrack,
  isSceneLightingPreset,
  resolveEffectiveSunDir,
  VALID_LIGHTING_PRESETS,
} from "./lighting";
import {
  SCENE_WEATHER_MODES,
  type CompiledScene,
  type CompiledSceneAtmosphere,
  type CompiledSceneCameraShake,
  type CompiledSceneChromatic,
  type CompiledSceneEntity,
  type CompiledSceneForeground,
  type CompiledSceneGodrays,
  type CompiledSceneGrade,
  type CompiledSceneHud,
  type CompiledSceneLight,
  type CompiledSceneLighting,
  type CompiledSceneLightning,
  type CompiledSceneParallax,
  type CompiledSceneTilemap,
  type CompiledSceneTileset,
  type CompiledSceneVignette,
  type CompiledSceneWaterReflection,
  type CompiledSceneWeather,
  type ComposeSceneOptions,
  type ComposedSceneResult,
  type LoadedSceneAsset,
  type ResolvedEntityPlacement,
  type ResolvedTileCell,
  type ResolvedTilemapLayer,
  type SceneAnchor,
  type SceneAssetLoader,
  type SceneChannelCache,
  type SceneCompileResult,
  type SceneLightingPreset,
  type SceneNumberTrack,
  type SceneTilesetMode,
  type SceneWeatherMode,
} from "./types";

const SCENE_TOP_KEYS = new Set([
  "version",
  "description",
  "canvas",
  "tileSize",
  "style",
  "look",
  "background",
  "camera",
  "parallax",
  "foreground",
  "tilesets",
  "tilemaps",
  "entities",
  "hud",
  "lighting",
  "waterReflection",
  "atmosphere",
  "weather",
  "grade",
  "vignette",
  "chromatic",
]);

const VALID_ANCHORS = new Set<SceneAnchor>(["bottom-center", "top-left", "center"]);
const VALID_TILESET_MODES = new Set<SceneTilesetMode>(["autotile47", "autotile16", "single"]);

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseTrack(
  raw: JsonValue | undefined,
  defaultVal: number,
  path: string,
  error: (code: string, path: string, message: string, hint?: string) => void,
): SceneNumberTrack {
  if (raw === undefined) return { kind: "const", constVal: defaultVal };
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return { kind: "const", constVal: raw };
  }
  if (isObj(raw)) {
    if ("keys" in raw && Array.isArray(raw.keys)) {
      const keys: { at: number; value: number; ease?: EasingName }[] = [];
      for (let i = 0; i < raw.keys.length; i++) {
        const k = raw.keys[i];
        if (!isObj(k) || typeof k.at !== "number" || typeof k.value !== "number") {
          error("E_SCENE", `${path}.keys[${i}]`, 'keys の各要素は { "at": 0..1, "value": 数値 } で書きます。');
          continue;
        }
        let ease: EasingName | undefined;
        if (k.ease !== undefined) {
          if (typeof k.ease === "string" && isEasingName(k.ease)) ease = k.ease;
          else error("E_SCENE", `${path}.keys[${i}].ease`, `未知のイージング "${String(k.ease)}" です。`);
        }
        keys.push({ at: k.at, value: k.value, ...(ease ? { ease } : {}) });
      }
      keys.sort((a, b) => a.at - b.at);
      return { kind: "keys", keys };
    }
    if (typeof raw.from === "number" && typeof raw.to === "number") {
      let ease: EasingName = "linear";
      if (raw.ease !== undefined) {
        if (typeof raw.ease === "string" && isEasingName(raw.ease)) ease = raw.ease;
        else error("E_SCENE", `${path}.ease`, `未知のイージング "${String(raw.ease)}" です。`);
      }
      return { kind: "tween", from: raw.from, to: raw.to, ease };
    }
  }
  error("E_SCENE", path, "数値または { from, to, ease? } / { keys: [...] } で書きます。");
  return { kind: "const", constVal: defaultVal };
}

function parseSetMap(raw: JsonValue | undefined, path: string, error: (code: string, path: string, message: string, hint?: string) => void): Record<string, string> | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw)) {
    error("E_SCENE", path, '"set" は { "paramName": "value" } のオブジェクトで書きます。');
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string") out[k] = v;
    else if (typeof v === "number" || typeof v === "boolean") out[k] = String(v);
    else if (Array.isArray(v)) out[k] = v.join(",");
    else error("E_SCENE", `${path}.${k}`, `set.${k} は文字列・数値・真偽値・配列で書きます。`);
  }
  return out;
}

/**
 * `*.scene.px.json` テキストを検証・コンパイルする。
 */
export function compileSceneText(text: string): SceneCompileResult {
  const parsed = parseJson(text);
  const issues: Issue[] = [...parsed.issues];
  if (parsed.value === undefined) return { issues };

  const error = (code: string, path: string, message: string, hint?: string) => {
    issues.push({ severity: "error", code, path, message, ...(hint ? { hint } : {}) });
  };

  if (!isObj(parsed.value)) {
    error("E_SCENE", "", "シーンファイルの最上位は JSON オブジェクトである必要があります。", '{ "version": 1, "canvas": { "size": [320, 192] }, ... } の形で書く。');
    return { issues };
  }
  const root = parsed.value;

  for (const k of Object.keys(root)) {
    if (!SCENE_TOP_KEYS.has(k)) {
      const cand = suggest(k, SCENE_TOP_KEYS);
      error(
        "E_UNKNOWN_KEY",
        k,
        `シーンファイルのトップレベルに未知のキー "${k}" があります。`,
        cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...SCENE_TOP_KEYS].join(", ")}`,
      );
    }
  }

  if (root.version !== undefined && root.version !== 1) {
    error("E_SCENE", "version", `未対応のシーン version "${String(root.version)}" です。`, '"version": 1 にする。');
  }

  const description = typeof root.description === "string" ? root.description : undefined;

  // canvas
  let width = 320;
  let height = 192;
  let frames = 1;
  let fps = 8;
  let loop = true;
  let tileSize = typeof root.tileSize === "number" && Number.isInteger(root.tileSize) && root.tileSize >= 4 && root.tileSize <= 64 ? root.tileSize : 16;

  if (!isObj(root.canvas)) {
    error("E_SCENE", "canvas", '必須キー "canvas" がありません。', '"canvas": { "size": [320, 192], "frames": 6, "fps": 8, "loop": true } を書く。');
  } else {
    const c = root.canvas;
    if (
      !Array.isArray(c.size) ||
      c.size.length !== 2 ||
      typeof c.size[0] !== "number" ||
      typeof c.size[1] !== "number" ||
      !Number.isInteger(c.size[0]) ||
      !Number.isInteger(c.size[1]) ||
      c.size[0] < 16 ||
      c.size[0] > 1024 ||
      c.size[1] < 16 ||
      c.size[1] > 1024
    ) {
      error("E_SCENE", "canvas.size", '"canvas.size" は 16〜1024 の整数 [幅, 高さ] で書きます。', '例: "size": [320, 192]');
    } else {
      width = c.size[0];
      height = c.size[1];
    }
    if (c.frames !== undefined) {
      if (typeof c.frames !== "number" || !Number.isInteger(c.frames) || c.frames < 1 || c.frames > 128) {
        error("E_SCENE", "canvas.frames", "canvas.frames は 1〜128 の整数で書きます。");
      } else frames = c.frames;
    }
    if (c.fps !== undefined) {
      if (typeof c.fps !== "number" || !Number.isFinite(c.fps) || c.fps < 1 || c.fps > 60) {
        error("E_SCENE", "canvas.fps", "canvas.fps は 1〜60 の数値で書きます。");
      } else fps = c.fps;
    }
    if (typeof c.loop === "boolean") loop = c.loop;
    if (typeof c.tileSize === "number" && Number.isInteger(c.tileSize) && c.tileSize >= 4 && c.tileSize <= 64) {
      tileSize = c.tileSize;
    }
  }

  const style = typeof root.style === "string" && root.style.trim() !== "" ? root.style.trim() : undefined;
  let look: LookPreset | undefined;
  if (root.look !== undefined) {
    if (!isLookPreset(root.look)) {
      error("E_SCENE", "look", `look の値 ${JSON.stringify(root.look)} は未対応です。`, `指定可能: ${VALID_LOOK_PRESETS.join(", ")}`);
    } else look = root.look;
  }

  let background: Rgba = [24, 28, 52, 255];
  if (root.background !== undefined) {
    if (typeof root.background === "string") {
      const parsedCol = parseHexColor(root.background);
      if (!parsedCol) error("E_SCENE", "background", `色 "${root.background}" の形式が不正です。`, '"#1a2444" 形式で書く。');
      else background = parsedCol;
    } else {
      error("E_SCENE", "background", '"background" は #rrggbb 色文字列で書きます。');
    }
  }

  let cameraX: SceneNumberTrack = { kind: "const", constVal: 0 };
  let cameraY: SceneNumberTrack = { kind: "const", constVal: 0 };
  let cameraShake: CompiledSceneCameraShake | undefined;
  if (root.camera !== undefined) {
    if (!isObj(root.camera)) {
      error("E_SCENE", "camera", '"camera" は { "x"?: 0, "y"?: 0, "shake"?: {...} } で書きます。');
    } else {
      cameraX = parseTrack(root.camera.x, 0, "camera.x", error);
      cameraY = parseTrack(root.camera.y, 0, "camera.y", error);
      if (root.camera.shake !== undefined) {
        if (!isObj(root.camera.shake)) {
          error("E_SCENE", "camera.shake", '"camera.shake" は { "ampX": 2, "ampY": 1, ... } で書きます。');
        } else {
          const rs = root.camera.shake;
          cameraShake = {
            ampX: typeof rs.ampX === "number" ? Math.max(0, Math.min(24, rs.ampX)) : 1.5,
            ampY: typeof rs.ampY === "number" ? Math.max(0, Math.min(24, rs.ampY)) : 1.0,
            freq: typeof rs.freq === "number" ? Math.max(1, Math.min(16, rs.freq)) : 3,
            seed: typeof rs.seed === "number" ? Math.round(rs.seed) : 1,
            decay: typeof rs.decay === "boolean" ? rs.decay : false,
          };
        }
      }
    }
  }

  let parallax: CompiledSceneParallax | undefined;
  if (root.parallax !== undefined) {
    if (!isObj(root.parallax) || typeof root.parallax.graph !== "string") {
      error("E_SCENE", "parallax", '"parallax" は { "graph": "../parallax-horizon.px.json", "variant"?: "daylight" } で書きます。');
    } else {
      parallax = {
        graph: root.parallax.graph,
        ...(typeof root.parallax.variant === "string" ? { variant: root.parallax.variant } : {}),
        y: typeof root.parallax.y === "number" ? root.parallax.y : 0,
        scrollSpeed: typeof root.parallax.scrollSpeed === "number" ? root.parallax.scrollSpeed : 1,
        repeatX: typeof root.parallax.repeatX === "boolean" ? root.parallax.repeatX : true,
      };
    }
  }

  // Phase 28: foreground（前景パララックス・フレーミング層）
  const foreground: CompiledSceneForeground[] = [];
  if (root.foreground !== undefined) {
    if (!Array.isArray(root.foreground)) {
      error("E_SCENE", "foreground", '"foreground" は配列で書きます。');
    } else {
      for (let i = 0; i < root.foreground.length; i++) {
        const rf = root.foreground[i];
        const fPath = `foreground[${i}]`;
        if (!isObj(rf) || typeof rf.graph !== "string") {
          error("E_SCENE", fPath, 'foreground 要素には必須キー "graph"（文字列）が必要です。');
          continue;
        }
        let silCol: Rgba | undefined;
        if (rf.silhouetteColor !== undefined) {
          if (typeof rf.silhouetteColor === "string") {
            const parsed = parseHexColor(rf.silhouetteColor);
            if (!parsed) error("E_SCENE", `${fPath}.silhouetteColor`, `色 "${rf.silhouetteColor}" の形式が不正です。`);
            else silCol = parsed;
          } else {
            error("E_SCENE", `${fPath}.silhouetteColor`, '"silhouetteColor" は #rrggbb 色文字列で書きます。');
          }
        }
        foreground.push({
          id: typeof rf.id === "string" ? rf.id : `fg_${i}`,
          graph: rf.graph,
          x: typeof rf.x === "number" ? Math.round(rf.x) : 0,
          y: typeof rf.y === "number" ? Math.round(rf.y) : 0,
          scrollSpeed: typeof rf.scrollSpeed === "number" ? rf.scrollSpeed : 1.35,
          repeatX: typeof rf.repeatX === "boolean" ? rf.repeatX : false,
          ...(typeof rf.clip === "string" ? { clip: rf.clip } : {}),
          ...(typeof rf.variant === "string" ? { variant: rf.variant } : {}),
          ...(rf.set !== undefined ? { set: parseSetMap(rf.set, `${fPath}.set`, error) } : {}),
          ...(silCol ? { silhouetteColor: silCol } : {}),
          silhouetteStrength:
            typeof rf.silhouetteStrength === "number"
              ? Math.max(0, Math.min(1, rf.silhouetteStrength))
              : silCol
                ? 0.72
                : 0,
          flipX: typeof rf.flipX === "boolean" ? rf.flipX : false,
          frameOffset: typeof rf.frameOffset === "number" ? Math.round(rf.frameOffset) : 0,
          visible: typeof rf.visible === "boolean" ? rf.visible : true,
        });
      }
    }
  }

  // tilesets
  const tilesets = new Map<string, CompiledSceneTileset>();
  if (root.tilesets !== undefined) {
    if (!isObj(root.tilesets)) {
      error("E_SCENE", "tilesets", '"tilesets" は { "grass": { "graph": "...", "mode": "autotile47" } } で書きます。');
    } else {
      for (const [name, rawTs] of Object.entries(root.tilesets)) {
        const tsPath = `tilesets.${name}`;
        if (!isObj(rawTs) || typeof rawTs.graph !== "string") {
          error("E_SCENE", tsPath, `tilesets.${name} には必須キー "graph"（文字列）が必要です。`);
          continue;
        }
        let mode: SceneTilesetMode = "single";
        if (rawTs.mode !== undefined) {
          if (typeof rawTs.mode === "string" && VALID_TILESET_MODES.has(rawTs.mode as SceneTilesetMode)) {
            mode = rawTs.mode as SceneTilesetMode;
          } else {
            error("E_SCENE", `${tsPath}.mode`, `未知の tileset mode "${String(rawTs.mode)}" です。`, "指定可能: autotile47, autotile16, single");
          }
        }
        tilesets.set(name, {
          name,
          graph: rawTs.graph,
          mode,
          tileIndex: typeof rawTs.tileIndex === "number" ? Math.max(0, Math.floor(rawTs.tileIndex)) : 0,
          ...(typeof rawTs.clip === "string" ? { clip: rawTs.clip } : {}),
          ...(typeof rawTs.variant === "string" ? { variant: rawTs.variant } : {}),
          ...(rawTs.set !== undefined ? { set: parseSetMap(rawTs.set, `${tsPath}.set`, error) } : {}),
          solid: typeof rawTs.solid === "boolean" ? rawTs.solid : false,
        });
      }
    }
  }

  // tilemaps
  const tilemaps: CompiledSceneTilemap[] = [];
  if (root.tilemaps !== undefined) {
    if (!Array.isArray(root.tilemaps)) {
      error("E_SCENE", "tilemaps", '"tilemaps" は配列で書きます。');
    } else {
      for (let i = 0; i < root.tilemaps.length; i++) {
        const rawTm = root.tilemaps[i];
        const tmPath = `tilemaps[${i}]`;
        if (!isObj(rawTm)) {
          error("E_SCENE", tmPath, "tilemap 要素はオブジェクトで書きます。");
          continue;
        }
        const name = typeof rawTm.name === "string" ? rawTm.name : `layer_${i}`;
        const offsetX = Array.isArray(rawTm.offset) && typeof rawTm.offset[0] === "number" ? rawTm.offset[0] : 0;
        const offsetY = Array.isArray(rawTm.offset) && typeof rawTm.offset[1] === "number" ? rawTm.offset[1] : 0;
        const z = typeof rawTm.z === "number" ? rawTm.z : i;
        const legend = new Map<string, string | null>();
        if (isObj(rawTm.legend)) {
          for (const [ch, tsName] of Object.entries(rawTm.legend)) {
            if (tsName === null || tsName === "") {
              legend.set(ch, null);
            } else if (typeof tsName === "string") {
              if (!tilesets.has(tsName)) {
                const cand = suggest(tsName, tilesets.keys());
                error(
                  "E_SCENE",
                  `${tmPath}.legend.${ch}`,
                  `tilemap legend が未定義の tileset "${tsName}" を参照しています。`,
                  cand ? `"${cand}" の打ち間違いですか？` : `定義済み tilesets: ${[...tilesets.keys()].join(", ") || "(なし)"}`,
                );
              } else {
                legend.set(ch, tsName);
              }
            } else {
              error("E_SCENE", `${tmPath}.legend.${ch}`, "legend の値は tileset 名または null で書きます。");
            }
          }
        } else {
          error("E_SCENE", `${tmPath}.legend`, 'tilemap には "legend": { "#": "grass", ".": null } が必要です。');
        }
        const rows: string[] = [];
        if (Array.isArray(rawTm.rows) && rawTm.rows.every((r) => typeof r === "string")) {
          for (const r of rawTm.rows) rows.push(r as string);
        } else {
          error("E_SCENE", `${tmPath}.rows`, 'tilemap には文字列配列 "rows" が必要です。');
        }
        tilemaps.push({ sourceIndex: i, name, offsetX, offsetY, z, legend, rows });
      }
      tilemaps.sort((a, b) => a.z - b.z);
    }
  }

  // entities
  const entities: CompiledSceneEntity[] = [];
  if (root.entities !== undefined) {
    if (!Array.isArray(root.entities)) {
      error("E_SCENE", "entities", '"entities" は配列で書きます。');
    } else {
      for (let i = 0; i < root.entities.length; i++) {
        const rawE = root.entities[i];
        const ePath = `entities[${i}]`;
        if (!isObj(rawE) || typeof rawE.graph !== "string") {
          error("E_SCENE", ePath, 'entity 要素には必須キー "graph"（文字列）が必要です。');
          continue;
        }
        let anchor: SceneAnchor = "bottom-center";
        if (rawE.anchor !== undefined) {
          if (typeof rawE.anchor === "string" && VALID_ANCHORS.has(rawE.anchor as SceneAnchor)) {
            anchor = rawE.anchor as SceneAnchor;
          } else {
            error("E_SCENE", `${ePath}.anchor`, `未知の anchor "${String(rawE.anchor)}" です。`, "指定可能: bottom-center, top-left, center");
          }
        }
        entities.push({
          id: typeof rawE.id === "string" ? rawE.id : `entity_${i}`,
          graph: rawE.graph,
          x: parseTrack(rawE.x, 0, `${ePath}.x`, error),
          y: parseTrack(rawE.y, 0, `${ePath}.y`, error),
          anchor,
          ...(typeof rawE.clip === "string" ? { clip: rawE.clip } : {}),
          ...(typeof rawE.variant === "string" ? { variant: rawE.variant } : {}),
          ...(rawE.set !== undefined ? { set: parseSetMap(rawE.set, `${ePath}.set`, error) } : {}),
          flipX: typeof rawE.flipX === "boolean" ? rawE.flipX : false,
          frameOffset: typeof rawE.frameOffset === "number" ? Math.round(rawE.frameOffset) : 0,
          z: typeof rawE.z === "number" ? rawE.z : 0,
          ySort: typeof rawE.ySort === "boolean" ? rawE.ySort : true,
          visible: typeof rawE.visible === "boolean" ? rawE.visible : true,
          ...(typeof rawE.castShadow === "boolean" ? { castShadow: rawE.castShadow } : {}),
          ...(typeof rawE.overWater === "boolean" ? { overWater: rawE.overWater } : {}),
        });
      }
    }
  }

  // hud
  const hud: CompiledSceneHud[] = [];
  if (root.hud !== undefined) {
    if (!Array.isArray(root.hud)) {
      error("E_SCENE", "hud", '"hud" は配列で書きます。');
    } else {
      for (let i = 0; i < root.hud.length; i++) {
        const rawH = root.hud[i];
        const hPath = `hud[${i}]`;
        if (!isObj(rawH) || typeof rawH.graph !== "string") {
          error("E_SCENE", hPath, 'hud 要素には必須キー "graph"（文字列）が必要です。');
          continue;
        }
        hud.push({
          id: typeof rawH.id === "string" ? rawH.id : `hud_${i}`,
          graph: rawH.graph,
          x: typeof rawH.x === "number" ? Math.round(rawH.x) : 0,
          y: typeof rawH.y === "number" ? Math.round(rawH.y) : 0,
          ...(typeof rawH.clip === "string" ? { clip: rawH.clip } : {}),
          ...(typeof rawH.variant === "string" ? { variant: rawH.variant } : {}),
          ...(rawH.set !== undefined ? { set: parseSetMap(rawH.set, `${hPath}.set`, error) } : {}),
          frameOffset: typeof rawH.frameOffset === "number" ? Math.round(rawH.frameOffset) : 0,
          visible: typeof rawH.visible === "boolean" ? rawH.visible : true,
        });
      }
    }
  }

  // lighting
  const lights: CompiledSceneLight[] = [];
  let lighting: CompiledSceneLighting = {
    enabled: false,
    preset: "day",
    bloom: 0.75,
    bloomRadius: 3,
    lights,
  };
  if (root.lighting !== undefined) {
    if (!isObj(root.lighting)) {
      error("E_SCENE", "lighting", '"lighting" はオブジェクトで書きます。');
    } else {
      const rl = root.lighting;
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
            if (!parseHexColor(hex)) {
              error("E_SCENE", `lighting.paletteLock[${ci}]`, `色 "${hex}" の形式が不正です。`);
            } else {
              validHexes.push(hex);
            }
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
      lighting = {
        enabled,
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
  }

  // Phase 20: waterReflection（シーン水面自動映り込みプレーン）
  let waterReflection: CompiledSceneWaterReflection | undefined;
  if (root.waterReflection !== undefined) {
    if (!isObj(root.waterReflection)) {
      error("E_SCENE", "waterReflection", '"waterReflection" は { "y": 132, "height": 60, ... } のオブジェクトで書きます。');
    } else {
      const rw = root.waterReflection;
      const wy = typeof rw.y === "number" ? Math.max(1, Math.min(height - 1, Math.round(rw.y))) : Math.round(height * 0.68);
      let tint: Rgba = [24, 52, 86, 255];
      if (rw.tint !== undefined) {
        if (typeof rw.tint === "string") {
          const parsedTint = parseHexColor(rw.tint);
          if (!parsedTint) error("E_SCENE", "waterReflection.tint", `色 "${rw.tint}" の形式が不正です。`);
          else tint = parsedTint;
        } else {
          error("E_SCENE", "waterReflection.tint", '"waterReflection.tint" は #rrggbb 文字列で書きます。');
        }
      }
      waterReflection = {
        y: wy,
        height: typeof rw.height === "number" ? Math.max(1, Math.min(height - wy, Math.round(rw.height))) : height - wy,
        squashY: typeof rw.squashY === "number" ? Math.max(0.25, Math.min(1.5, rw.squashY)) : 0.78,
        waveAmp: typeof rw.waveAmp === "number" ? Math.max(0, Math.min(8, rw.waveAmp)) : 1.5,
        wavelength: typeof rw.wavelength === "number" ? Math.max(2, Math.min(64, rw.wavelength)) : 8,
        cycles: typeof rw.cycles === "number" ? Math.round(rw.cycles) : 1,
        tint,
        strength: typeof rw.strength === "number" ? Math.max(0.05, Math.min(0.95, rw.strength)) : 0.6,
        fade: typeof rw.fade === "number" ? Math.max(0, Math.min(0.95, rw.fade)) : 0.42,
        shimmer: typeof rw.shimmer === "number" ? Math.max(0, Math.min(1.5, rw.shimmer)) : 0.35,
      };
    }
  }

  // Phase 20: atmosphere（大気遠近法フォグ＋シームレス雲影ゴボ）
  let atmosphere: CompiledSceneAtmosphere | undefined;
  if (root.atmosphere !== undefined) {
    if (!isObj(root.atmosphere)) {
      error("E_SCENE", "atmosphere", '"atmosphere" は { "fogColor": "#283a68", "fogAmount": 0.3, ... } で書きます。');
    } else {
      const ra = root.atmosphere;
      let fogColor: Rgba = [44, 62, 108, 255];
      if (ra.fogColor !== undefined) {
        if (typeof ra.fogColor === "string") {
          const parsedFog = parseHexColor(ra.fogColor);
          if (!parsedFog) error("E_SCENE", "atmosphere.fogColor", `色 "${ra.fogColor}" の形式が不正です。`);
          else fogColor = parsedFog;
        } else {
          error("E_SCENE", "atmosphere.fogColor", '"atmosphere.fogColor" は #rrggbb 文字列で書きます。');
        }
      }
      let godrays: CompiledSceneGodrays | undefined;
      if (ra.godrays !== undefined) {
        if (!isObj(ra.godrays)) {
          error("E_SCENE", "atmosphere.godrays", '"atmosphere.godrays" は { "strength": 0.35, "count": 4, "angle": 24, ... } で書きます。');
        } else {
          const rg = ra.godrays;
          let gCol: Rgba | undefined;
          if (rg.color !== undefined) {
            if (typeof rg.color === "string") {
              const parsed = parseHexColor(rg.color);
              if (!parsed) error("E_SCENE", "atmosphere.godrays.color", `色 "${rg.color}" の形式が不正です。`);
              else gCol = parsed;
            } else {
              error("E_SCENE", "atmosphere.godrays.color", '"atmosphere.godrays.color" は #rrggbb 文字列で書きます。');
            }
          }
          godrays = {
            strength: typeof rg.strength === "number" ? Math.max(0, Math.min(1, rg.strength)) : 0.36,
            count: typeof rg.count === "number" ? Math.max(1, Math.min(12, Math.round(rg.count))) : 4,
            angle: typeof rg.angle === "number" ? Math.max(-75, Math.min(75, rg.angle)) : 24,
            width: typeof rg.width === "number" ? Math.max(4, Math.min(80, rg.width)) : 18,
            ...(gCol ? { color: gCol } : {}),
            speed: typeof rg.speed === "number" ? Math.max(0, Math.min(4, rg.speed)) : 1,
            seed: typeof rg.seed === "number" ? Math.round(rg.seed) : 7,
          };
        }
      }
      atmosphere = {
        fogColor,
        fogAmount: typeof ra.fogAmount === "number" ? Math.max(0, Math.min(0.85, ra.fogAmount)) : 0,
        fogStartY: typeof ra.fogStartY === "number" ? Math.round(ra.fogStartY) : 0,
        fogEndY: typeof ra.fogEndY === "number" ? Math.round(ra.fogEndY) : Math.round(height * 0.65),
        cloudShadow: typeof ra.cloudShadow === "number" ? Math.max(0, Math.min(0.7, ra.cloudShadow)) : 0,
        cloudScale: typeof ra.cloudScale === "number" ? Math.max(8, Math.min(256, ra.cloudScale)) : 44,
        cloudSpeedX: typeof ra.cloudSpeedX === "number" ? ra.cloudSpeedX : 1,
        cloudSpeedY: typeof ra.cloudSpeedY === "number" ? ra.cloudSpeedY : 0,
        ...(typeof ra.parallaxFog === "number" ? { parallaxFog: Math.max(0, Math.min(0.9, ra.parallaxFog)) } : {}),
        ...(godrays ? { godrays } : {}),
      };
    }
  }

  // Phase 24: weather（シーン内蔵シームレス天候＋水面自動波紋）
  let weather: CompiledSceneWeather | undefined;
  if (root.weather !== undefined) {
    if (!isObj(root.weather)) {
      error("E_SCENE", "weather", '"weather" は { "mode": "rain", "count": 48, ... } で書きます。');
    } else {
      const rw = root.weather;
      let mode: SceneWeatherMode = "rain";
      if (rw.mode !== undefined) {
        if (typeof rw.mode === "string" && (SCENE_WEATHER_MODES as readonly string[]).includes(rw.mode)) {
          mode = rw.mode as SceneWeatherMode;
        } else {
          error("E_SCENE", "weather.mode", `未知の天候モード "${String(rw.mode)}" です。`, `指定可能: ${SCENE_WEATHER_MODES.join(", ")}`);
        }
      }
      let wCol: Rgba | undefined;
      if (rw.color !== undefined) {
        if (typeof rw.color === "string") {
          const parsedC = parseHexColor(rw.color);
          if (!parsedC) error("E_SCENE", "weather.color", `色 "${rw.color}" の形式が不正です。`);
          else wCol = parsedC;
        } else {
          error("E_SCENE", "weather.color", '"weather.color" は #rrggbb 文字列で書きます。');
        }
      }
      let lightning: CompiledSceneLightning | undefined;
      if (rw.lightning !== undefined && rw.lightning !== false) {
        if (rw.lightning === true) {
          lightning = {
            frames: [Math.min(Math.max(0, frames - 1), 2)],
            boltX: -1,
            color: [190, 224, 255, 255],
            flashStrength: 0.42,
            seed: 13,
          };
        } else if (isObj(rw.lightning)) {
          const rlt = rw.lightning;
          const ltFrames =
            Array.isArray(rlt.frames) && rlt.frames.every((v) => typeof v === "number")
              ? (rlt.frames as number[]).map((v) => Math.max(0, Math.round(v)))
              : [Math.min(Math.max(0, frames - 1), 2)];
          let ltCol: Rgba = [190, 224, 255, 255];
          if (typeof rlt.color === "string") {
            const parsed = parseHexColor(rlt.color);
            if (!parsed) error("E_SCENE", "weather.lightning.color", `色 "${rlt.color}" の形式が不正です。`);
            else ltCol = parsed;
          }
          lightning = {
            frames: ltFrames,
            boltX: typeof rlt.boltX === "number" ? Math.round(rlt.boltX) : -1,
            color: ltCol,
            flashStrength: typeof rlt.flashStrength === "number" ? Math.max(0, Math.min(0.9, rlt.flashStrength)) : 0.42,
            seed: typeof rlt.seed === "number" ? Math.round(rlt.seed) : 13,
          };
        } else {
          error("E_SCENE", "weather.lightning", '"weather.lightning" は true または { "frames": [2], ... } で書きます。');
        }
      }
      weather = {
        mode,
        count: typeof rw.count === "number" ? Math.max(0, Math.min(240, Math.round(rw.count))) : 42,
        wind: typeof rw.wind === "number" ? Math.max(-4, Math.min(4, rw.wind)) : 0.4,
        speed: typeof rw.speed === "number" ? Math.max(0.25, Math.min(6, rw.speed)) : 1,
        ...(wCol ? { color: wCol } : {}),
        opacity: typeof rw.opacity === "number" ? Math.max(0.05, Math.min(1, rw.opacity)) : 0.72,
        waterRipples: typeof rw.waterRipples === "boolean" ? rw.waterRipples : true,
        seed: typeof rw.seed === "number" ? Math.round(rw.seed) : 7,
        ...(lightning ? { lightning } : {}),
      };
    }
  }

  // Phase 24: grade（シーン全体 OKLCH カラーグレーディング）
  let grade: CompiledSceneGrade | undefined;
  if (root.grade !== undefined) {
    if (!isObj(root.grade)) {
      error("E_SCENE", "grade", '"grade" は { "preset": "moonlight", "strength": 0.45, ... } で書きます。');
    } else {
      const rg = root.grade;
      let preset: GradePreset = "custom";
      if (rg.preset !== undefined) {
        if (typeof rg.preset === "string" && (GRADE_PRESETS as readonly string[]).includes(rg.preset)) {
          preset = rg.preset as GradePreset;
        } else {
          error("E_SCENE", "grade.preset", `未知のグレーディング preset "${String(rg.preset)}" です。`, `指定可能: ${GRADE_PRESETS.join(", ")}`);
        }
      }
      let shadowTint: Rgba | undefined;
      if (typeof rg.shadowTint === "string") {
        const sc = parseHexColor(rg.shadowTint);
        if (!sc) error("E_SCENE", "grade.shadowTint", `色 "${rg.shadowTint}" の形式が不正です。`);
        else shadowTint = sc;
      }
      let highlightTint: Rgba | undefined;
      if (typeof rg.highlightTint === "string") {
        const hc = parseHexColor(rg.highlightTint);
        if (!hc) error("E_SCENE", "grade.highlightTint", `色 "${rg.highlightTint}" の形式が不正です。`);
        else highlightTint = hc;
      }
      grade = {
        preset,
        strength: typeof rg.strength === "number" ? Math.max(0, Math.min(1, rg.strength)) : 0.45,
        saturation: typeof rg.saturation === "number" ? Math.max(0, Math.min(2, rg.saturation)) : 1.0,
        contrast: typeof rg.contrast === "number" ? Math.max(0.4, Math.min(2, rg.contrast)) : 1.0,
        brightness: typeof rg.brightness === "number" ? Math.max(-0.5, Math.min(0.5, rg.brightness)) : 0,
        hueShift: typeof rg.hueShift === "number" ? rg.hueShift : 0,
        ...(shadowTint ? { shadowTint } : {}),
        ...(highlightTint ? { highlightTint } : {}),
        tintStrength: typeof rg.tintStrength === "number" ? Math.max(0, Math.min(1, rg.tintStrength)) : 0.45,
      };
    }
  }

  // Phase 24: vignette（シネマティック四隅ビネット）
  let vignette: CompiledSceneVignette | undefined;
  if (root.vignette !== undefined) {
    if (!isObj(root.vignette)) {
      error("E_SCENE", "vignette", '"vignette" は { "strength": 0.42, "radius": 0.58, "color"?: "#0a0c1c" } で書きます。');
    } else {
      const rv = root.vignette;
      let vCol: Rgba = [8, 10, 22, 255];
      if (typeof rv.color === "string") {
        const vc = parseHexColor(rv.color);
        if (!vc) error("E_SCENE", "vignette.color", `色 "${rv.color}" の形式が不正です。`);
        else vCol = vc;
      }
      vignette = {
        strength: typeof rv.strength === "number" ? Math.max(0, Math.min(0.9, rv.strength)) : 0.4,
        radius: typeof rv.radius === "number" ? Math.max(0.15, Math.min(0.95, rv.radius)) : 0.58,
        color: vCol,
      };
    }
  }

  // Phase 28: chromatic（シーン全体への微細光学 RGB 色収差）
  let chromatic: CompiledSceneChromatic | undefined;
  if (root.chromatic !== undefined) {
    if (!isObj(root.chromatic)) {
      error("E_SCENE", "chromatic", '"chromatic" は { "mode": "radial", "amount": 1.2, "strength": 0.45 } で書きます。');
    } else {
      const rc = root.chromatic;
      const mode: "aberration" | "radial" = rc.mode === "aberration" ? "aberration" : "radial";
      if (rc.mode !== undefined && rc.mode !== "aberration" && rc.mode !== "radial") {
        error("E_SCENE", "chromatic.mode", `未知の chromatic.mode "${String(rc.mode)}" です。`, "指定可能: aberration, radial");
      }
      chromatic = {
        mode,
        amount: typeof rc.amount === "number" ? Math.max(0, Math.min(8, rc.amount)) : 1.2,
        strength: typeof rc.strength === "number" ? Math.max(0, Math.min(1, rc.strength)) : 0.42,
      };
    }
  }

  if (issues.some((i) => i.severity === "error")) {
    return { issues };
  }

  return {
    scene: {
      ...(description ? { description } : {}),
      canvas: { width, height, frames, fps, loop, tileSize },
      ...(style ? { style } : {}),
      ...(look ? { look } : {}),
      background,
      camera: { x: cameraX, y: cameraY, ...(cameraShake ? { shake: cameraShake } : {}) },
      ...(parallax ? { parallax } : {}),
      ...(foreground.length > 0 ? { foreground } : {}),
      tilesets,
      tilemaps,
      entities,
      hud,
      lighting,
      ...(waterReflection ? { waterReflection } : {}),
      ...(atmosphere ? { atmosphere } : {}),
      ...(weather ? { weather } : {}),
      ...(grade ? { grade } : {}),
      ...(vignette ? { vignette } : {}),
      ...(chromatic ? { chromatic } : {}),
    },
    issues,
  };
}

interface AssetChannelsCache {
  asset: LoadedSceneAsset;
  normals: PixelBuffer[];
  emissives: PixelBuffer[];
  speculars: PixelBuffer[];
}

interface InternalSceneChannelCache extends SceneChannelCache {
  readonly entries: WeakMap<LoadedSceneAsset, { tile?: AssetChannelsCache; nonTile?: AssetChannelsCache }>;
}

/** 不変な `LoadedSceneAsset` を使い回す単一セッション（例: `--time-of-day`）用の 4ch チャンネルキャッシュを作成する。 */
export function createSceneChannelCache(): SceneChannelCache {
  const cache: InternalSceneChannelCache = {
    __brand: "SceneChannelCache",
    entries: new WeakMap(),
  };
  return cache;
}

function getAssetChannels(
  asset: LoadedSceneAsset,
  tile: boolean,
  sessionCache?: SceneChannelCache,
): AssetChannelsCache {
  const internal = sessionCache as InternalSceneChannelCache | undefined;
  let slot = internal?.entries.get(asset);
  const existing = tile ? slot?.tile : slot?.nonTile;
  if (existing) return existing;

  const normals: PixelBuffer[] = [];
  const emissives: PixelBuffer[] = [];
  const speculars: PixelBuffer[] = [];
  for (let f = 0; f < asset.render.frames.length; f++) {
    const src = asset.render.frames[f]!;
    normals.push(asset.render.normalFrames?.[f] ?? generateNormalMap(src, { strength: 1.8, tile }));
    emissives.push(asset.render.emissiveFrames?.[f] ?? extractEmissiveMap(src));
    speculars.push(asset.render.specularFrames?.[f] ?? extractSpecularMap(src));
  }
  const entry: AssetChannelsCache = { asset, normals, emissives, speculars };
  if (internal) {
    if (!slot) {
      slot = {};
      internal.entries.set(asset, slot);
    }
    if (tile) slot.tile = entry;
    else slot.nonTile = entry;
  }
  return entry;
}

/** ソース矩形を 4 チャンネル同時にターゲットシーンバッファへ描画する（半透明アルファブレンド・flipX 法線 X 反転対応）。 */
function blit4Channel(
  dstAlbedo: PixelBuffer,
  dstNormal: PixelBuffer,
  dstEmissive: PixelBuffer,
  dstSpecular: PixelBuffer,
  srcAlbedo: PixelBuffer,
  srcNormal: PixelBuffer | null,
  srcEmissive: PixelBuffer | null,
  srcSpecular: PixelBuffer | null,
  sx0: number,
  sy0: number,
  sw: number,
  sh: number,
  dx0: number,
  dy0: number,
  flipX: boolean,
): void {
  const dw = dstAlbedo.width;
  const dh = dstAlbedo.height;
  for (let ly = 0; ly < sh; ly++) {
    const ty = dy0 + ly;
    if (ty < 0 || ty >= dh) continue;
    const sy = sy0 + ly;
    if (sy < 0 || sy >= srcAlbedo.height) continue;
    for (let lx = 0; lx < sw; lx++) {
      const tx = dx0 + lx;
      if (tx < 0 || tx >= dw) continue;
      const sx = sx0 + (flipX ? sw - 1 - lx : lx);
      if (sx < 0 || sx >= srcAlbedo.width) continue;

      const sIdx = (sy * srcAlbedo.width + sx) * 4;
      const sa = srcAlbedo.rgba[sIdx + 3]!;
      if (sa === 0) continue;

      const dIdx = (ty * dw + tx) * 4;
      if (sa === 255) {
        dstAlbedo.rgba[dIdx] = srcAlbedo.rgba[sIdx]!;
        dstAlbedo.rgba[dIdx + 1] = srcAlbedo.rgba[sIdx + 1]!;
        dstAlbedo.rgba[dIdx + 2] = srcAlbedo.rgba[sIdx + 2]!;
        dstAlbedo.rgba[dIdx + 3] = 255;
      } else {
        const alpha = sa / 255;
        const inv = 1 - alpha;
        dstAlbedo.rgba[dIdx] = Math.round(srcAlbedo.rgba[sIdx]! * alpha + dstAlbedo.rgba[dIdx]! * inv);
        dstAlbedo.rgba[dIdx + 1] = Math.round(srcAlbedo.rgba[sIdx + 1]! * alpha + dstAlbedo.rgba[dIdx + 1]! * inv);
        dstAlbedo.rgba[dIdx + 2] = Math.round(srcAlbedo.rgba[sIdx + 2]! * alpha + dstAlbedo.rgba[dIdx + 2]! * inv);
        dstAlbedo.rgba[dIdx + 3] = Math.min(255, Math.round(sa + dstAlbedo.rgba[dIdx + 3]! * inv));
      }

      if (srcNormal) {
        const na = srcNormal.rgba[sIdx + 3]!;
        if (na > 0) {
          dstNormal.rgba[dIdx] = flipX ? 255 - srcNormal.rgba[sIdx]! : srcNormal.rgba[sIdx]!;
          dstNormal.rgba[dIdx + 1] = srcNormal.rgba[sIdx + 1]!;
          dstNormal.rgba[dIdx + 2] = srcNormal.rgba[sIdx + 2]!;
          dstNormal.rgba[dIdx + 3] = na;
        }
      }

      if (srcEmissive) {
        const ea = srcEmissive.rgba[sIdx + 3]!;
        if (ea > 0) {
          dstEmissive.rgba[dIdx] = srcEmissive.rgba[sIdx]!;
          dstEmissive.rgba[dIdx + 1] = srcEmissive.rgba[sIdx + 1]!;
          dstEmissive.rgba[dIdx + 2] = srcEmissive.rgba[sIdx + 2]!;
          dstEmissive.rgba[dIdx + 3] = ea;
        } else if (sa === 255) {
          // 不透明画素が下層の自発光を遮蔽する
          dstEmissive.rgba[dIdx] = 0;
          dstEmissive.rgba[dIdx + 1] = 0;
          dstEmissive.rgba[dIdx + 2] = 0;
          dstEmissive.rgba[dIdx + 3] = 0;
        }
      }

      if (srcSpecular) {
        const spa = srcSpecular.rgba[sIdx + 3]!;
        if (spa > 0) {
          dstSpecular.rgba[dIdx] = srcSpecular.rgba[sIdx]!;
          dstSpecular.rgba[dIdx + 1] = srcSpecular.rgba[sIdx + 1]!;
          dstSpecular.rgba[dIdx + 2] = srcSpecular.rgba[sIdx + 2]!;
          dstSpecular.rgba[dIdx + 3] = spa;
        }
      }
    }
  }
}

function assetCacheKey(graph: string, clip?: string, variant?: string, set?: Readonly<Record<string, string>>, style?: string): string {
  const entries = set ? Object.entries(set).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : null;
  const setVal = entries && entries.length > 0 ? entries : null;
  return JSON.stringify([graph, clip ?? null, variant ?? null, setVal, style ?? null]);
}

/**
 * コンパイル済みシーンを純粋 CPU で全フレーム合成する（完全決定的）。
 */
export function composeScene(
  scene: CompiledScene,
  loadAsset: SceneAssetLoader,
  options?: ComposeSceneOptions,
): ComposedSceneResult {
  const issues: Issue[] = [];
  const { width, height, frames: frameCount, fps, loop, tileSize } = scene.canvas;
  const assetCache = new Map<string, AssetChannelsCache>();
  const loadedAssets = new Map<string, LoadedSceneAsset>();

  const loadCached = (
    req: { graph: string; clip?: string; variant?: string; set?: Readonly<Record<string, string>> },
    isTile: boolean,
    errPath: string,
  ): AssetChannelsCache | null => {
    const key = assetCacheKey(req.graph, req.clip, req.variant, req.set, scene.style);
    const hit = assetCache.get(key);
    if (hit) return hit;
    const loaded = loadAsset({
      graph: req.graph,
      ...(req.clip ? { clip: req.clip } : {}),
      ...(req.variant ? { variant: req.variant } : {}),
      ...(req.set ? { set: req.set } : {}),
      ...(scene.style ? { style: scene.style } : {}),
    });
    if ("error" in loaded) {
      issues.push({
        severity: "error",
        code: "E_SCENE_ASSET",
        path: errPath,
        message: `アセット "${req.graph}" の読み込み・描画に失敗しました: ${loaded.error}`,
        hint: "パスが存在し、pxgraph validate でエラーがないことを確認する。",
      });
      return null;
    }
    const entry = getAssetChannels(loaded, isTile, options?.channelCache);
    assetCache.set(key, entry);
    loadedAssets.set(key, loaded);
    return entry;
  };

  // 1. パララックス・タイルセット・エンティティ・HUD のアセットを事前ロード
  const parallaxCache = scene.parallax
    ? loadCached({ graph: scene.parallax.graph, ...(scene.parallax.variant ? { variant: scene.parallax.variant } : {}) }, true, "parallax")
    : null;

  const tilesetCaches = new Map<string, { def: CompiledSceneTileset; cache: AssetChannelsCache }>();
  for (const [tsName, tsDef] of scene.tilesets) {
    const c = loadCached(
      {
        graph: tsDef.graph,
        ...(tsDef.clip ? { clip: tsDef.clip } : {}),
        ...(tsDef.variant ? { variant: tsDef.variant } : {}),
        ...(tsDef.set ? { set: tsDef.set } : {}),
      },
      true,
      `tilesets.${tsName}`,
    );
    if (c) tilesetCaches.set(tsName, { def: tsDef, cache: c });
  }

  const entityCaches = scene.entities.map((e, i) => ({
    entity: e,
    cache: e.visible
      ? loadCached(
          {
            graph: e.graph,
            ...(e.clip ? { clip: e.clip } : {}),
            ...(e.variant ? { variant: e.variant } : {}),
            ...(e.set ? { set: e.set } : {}),
          },
          false,
          `entities[${i}]`,
        )
      : null,
  }));

  const hudCaches = scene.hud.map((h, i) => ({
    hud: h,
    cache: h.visible
      ? loadCached(
          {
            graph: h.graph,
            ...(h.clip ? { clip: h.clip } : {}),
            ...(h.variant ? { variant: h.variant } : {}),
            ...(h.set ? { set: h.set } : {}),
          },
          false,
          `hud[${i}]`,
        )
      : null,
  }));

  // Phase 28: 前景パララックス・フレーミング層のアセット読み込み
  const foregroundCaches = (scene.foreground ?? []).map((fg, i) => ({
    fg,
    cache: fg.visible
      ? loadCached(
          {
            graph: fg.graph,
            ...(fg.clip ? { clip: fg.clip } : {}),
            ...(fg.variant ? { variant: fg.variant } : {}),
            ...(fg.set ? { set: fg.set } : {}),
          },
          fg.repeatX,
          `foreground[${i}]`,
        )
      : null,
  }));

  // 2. タイルマップのオートタイル 8 近傍解決（Tiled / LDtk 書き出しでも共有）
  const resolvedTilemaps: ResolvedTilemapLayer[] = [];
  let totalTiles = 0;

  for (const tm of scene.tilemaps) {
    const rowCount = tm.rows.length;
    const colCount = tm.rows.reduce((m, r) => Math.max(m, r.length), 0);
    const gridTs = (r: number, c: number): string | null => {
      if (r < 0 || r >= rowCount || c < 0 || c >= colCount) return "__OOB__";
      const ch = tm.rows[r]?.[c] ?? ".";
      return tm.legend.get(ch) ?? null;
    };
    const cells: ResolvedTileCell[] = [];
    for (let r = 0; r < rowCount; r++) {
      const line = tm.rows[r] ?? "";
      for (let c = 0; c < line.length; c++) {
        const ch = line[c]!;
        const tsName = tm.legend.get(ch) ?? null;
        if (!tsName) continue;
        const tsEntry = tilesetCaches.get(tsName);
        if (!tsEntry) continue;
        const mode = tsEntry.def.mode;

        const same = (nr: number, nc: number): boolean => {
          const v = gridTs(nr, nc);
          return v === tsName || v === "__OOB__";
        };

        let tileIndex = tsEntry.def.tileIndex;
        let mask = 0;
        if (mode === "autotile47") {
          const res = resolveAutotile47(
            same(r - 1, c),
            same(r - 1, c + 1),
            same(r, c + 1),
            same(r + 1, c + 1),
            same(r + 1, c),
            same(r + 1, c - 1),
            same(r, c - 1),
            same(r - 1, c - 1),
          );
          tileIndex = res.index;
          mask = res.mask;
        } else if (mode === "autotile16") {
          const res = resolveAutotile16(same(r - 1, c), same(r, c + 1), same(r + 1, c), same(r, c - 1));
          tileIndex = res.index;
          mask = res.mask;
        }
        cells.push({ col: c, row: r, tileset: tsName, tileIndex, mask });
        totalTiles++;
      }
    }
    resolvedTilemaps.push({
      name: tm.name,
      cols: colCount,
      rows: rowCount,
      offsetX: tm.offsetX,
      offsetY: tm.offsetY,
      z: tm.z,
      cells,
    });
  }

  // エンティティ初期配置メタデータ（Tiled / LDtk 書き出し用）
  const resolvedEntities: ResolvedEntityPlacement[] = [];
  for (const item of entityCaches) {
    if (!item.cache) continue;
    resolvedEntities.push({
      id: item.entity.id,
      graph: item.entity.graph,
      x: Math.round(evalSceneTrack(item.entity.x, 0)),
      y: Math.round(evalSceneTrack(item.entity.y, 0)),
      anchor: item.entity.anchor,
      ...(item.entity.clip ? { clip: item.entity.clip } : {}),
      ...(item.entity.variant ? { variant: item.entity.variant } : {}),
      flipX: item.entity.flipX,
      width: item.cache.asset.width,
      height: item.cache.asset.height,
    });
  }

  // 3. フレームごとに 4 チャンネル合成 -> HD-2D ライティング -> HUD 合成 -> Era Look
  const frames: PixelBuffer[] = [];
  const unlitFrames: PixelBuffer[] = [];
  const normalFrames: PixelBuffer[] = [];
  const emissiveFrames: PixelBuffer[] = [];
  const specularFrames: PixelBuffer[] = [];
  const cameraOffsets: Array<readonly [number, number]> = [];

  const lightingEnabled = options?.lightingEnabledOverride ?? scene.lighting.enabled;
  const effectiveLook = options?.lookOverride ?? scene.look;

  for (let f = 0; f < frameCount; f++) {
    const t = frameCount <= 1 ? 0 : loop ? f / frameCount : f / (frameCount - 1);
    let shakeDx = 0;
    let shakeDy = 0;
    if (scene.camera.shake && (scene.camera.shake.ampX > 0 || scene.camera.shake.ampY > 0)) {
      const sh = scene.camera.shake;
      const decayMul = sh.decay ? Math.max(0, 1 - t) : 1;
      const sx = Math.sin(t * Math.PI * 2 * sh.freq + hash01(sh.seed, 1, 7) * 6.283);
      const sy = Math.cos(t * Math.PI * 2 * (sh.freq + 1) + hash01(sh.seed, 2, 13) * 6.283);
      shakeDx = Math.round(sx * sh.ampX * decayMul);
      shakeDy = Math.round(sy * sh.ampY * decayMul);
    }
    const camX = Math.round(evalSceneTrack(scene.camera.x, t)) + shakeDx;
    const camY = Math.round(evalSceneTrack(scene.camera.y, t)) + shakeDy;
    cameraOffsets.push([camX, camY]);

    const albedo = new PixelBuffer(width, height);
    const normal = new PixelBuffer(width, height);
    const emissive = new PixelBuffer(width, height);
    const specular = new PixelBuffer(width, height);

    // 3a. 背景単色塗りつぶし
    for (let i = 0; i < width * height; i++) {
      const p4 = i * 4;
      albedo.rgba[p4] = scene.background[0];
      albedo.rgba[p4 + 1] = scene.background[1];
      albedo.rgba[p4 + 2] = scene.background[2];
      albedo.rgba[p4 + 3] = 255;
    }

    // 3b. パララックス多層背景（Normal alpha=0 のまま。Phase 24: atmosphere.parallaxFog で遠景層ほど深く霧へ溶かす）
    if (parallaxCache && scene.parallax) {
      const pLayers = parallaxCache.asset.render.parallaxLayers;
      const py = Math.round(scene.parallax.y);
      const pFogAmt = scene.atmosphere?.parallaxFog ?? 0;
      const pFogCol = scene.atmosphere?.fogColor ?? ([44, 62, 108, 255] as const);

      const tintParallaxLayer = (srcBuf: PixelBuffer, speed: number): PixelBuffer => {
        if (pFogAmt <= 0.001) return srcBuf;
        const depthFog = Math.max(0, Math.min(0.9, pFogAmt * Math.max(0.1, 1 - speed * 1.1)));
        if (depthFog <= 0.001) return srcBuf;
        const tinted = srcBuf.clone();
        for (let i = 0; i < tinted.rgba.length; i += 4) {
          if (tinted.rgba[i + 3]! === 0) continue;
          tinted.rgba[i] = Math.round(tinted.rgba[i]! * (1 - depthFog) + pFogCol[0] * depthFog);
          tinted.rgba[i + 1] = Math.round(tinted.rgba[i + 1]! * (1 - depthFog) + pFogCol[1] * depthFog);
          tinted.rgba[i + 2] = Math.round(tinted.rgba[i + 2]! * (1 - depthFog) + pFogCol[2] * depthFog);
        }
        return tinted;
      };

      if (pLayers && pLayers.length > 0) {
        for (const pl of pLayers) {
          const pBuf = tintParallaxLayer(pl.frames[f % pl.frames.length]!, pl.speed);
          const pw = pBuf.width;
          const ph = pBuf.height;
          const shift = Math.round(camX * pl.speed * scene.parallax.scrollSpeed);
          const offX = ((shift % pw) + pw) % pw;
          if (scene.parallax.repeatX) {
            for (let rx = -offX; rx < width; rx += pw) {
              blit4Channel(albedo, normal, emissive, specular, pBuf, null, null, null, 0, 0, pw, ph, rx, py, false);
            }
          } else {
            blit4Channel(albedo, normal, emissive, specular, pBuf, null, null, null, 0, 0, pw, ph, -shift, py, false);
          }
        }
      } else {
        const pBuf = tintParallaxLayer(parallaxCache.asset.render.frames[f % parallaxCache.asset.render.frames.length]!, 0.25);
        const pw = pBuf.width;
        const ph = pBuf.height;
        const shift = Math.round(camX * 0.25 * scene.parallax.scrollSpeed);
        const offX = ((shift % pw) + pw) % pw;
        for (let rx = -offX; rx < width; rx += pw) {
          blit4Channel(albedo, normal, emissive, specular, pBuf, null, null, null, 0, 0, pw, ph, rx, py, false);
        }
      }
    }

    // 3c. タイルマップ描画（z 昇順）
    for (const rtm of resolvedTilemaps) {
      for (const cell of rtm.cells) {
        const tsEntry = tilesetCaches.get(cell.tileset);
        if (!tsEntry) continue;
        const { def, cache } = tsEntry;
        const af = f % cache.asset.render.frames.length;
        const srcA = cache.asset.render.frames[af]!;
        const srcN = cache.normals[af]!;
        const srcE = cache.emissives[af]!;
        const srcS = cache.speculars[af]!;

        let sx = 0;
        let sy = 0;
        let tw = tileSize;
        let th = tileSize;
        if (def.mode === "autotile47") {
          const cols = Math.max(1, Math.floor(srcA.width / tileSize));
          sx = (cell.tileIndex % cols) * tileSize;
          sy = Math.floor(cell.tileIndex / cols) * tileSize;
        } else if (def.mode === "autotile16") {
          const cols = Math.max(1, Math.floor(srcA.width / tileSize));
          sx = (cell.tileIndex % cols) * tileSize;
          sy = Math.floor(cell.tileIndex / cols) * tileSize;
        } else {
          tw = Math.min(tileSize, srcA.width);
          th = Math.min(tileSize, srcA.height);
        }

        const dx = rtm.offsetX + cell.col * tileSize - camX;
        const dy = rtm.offsetY + cell.row * tileSize - camY;
        blit4Channel(albedo, normal, emissive, specular, srcA, srcN, srcE, srcS, sx, sy, tw, th, dx, dy, false);
      }
    }

    // 3d. エンティティ Y ソート＆描画（Phase 20: 太陽投影影＆前景マスク対応）
    interface DrawableEntity {
      sortZ: number;
      sortY: number;
      order: number;
      dx: number;
      dy: number;
      flipX: boolean;
      af: number;
      castShadow: boolean;
      overWater: boolean;
      cache: AssetChannelsCache;
    }
    const drawList: DrawableEntity[] = [];
    for (let i = 0; i < entityCaches.length; i++) {
      const item = entityCaches[i]!;
      if (!item.cache) continue;
      const e = item.entity;
      const wx = Math.round(evalSceneTrack(e.x, t));
      const wy = Math.round(evalSceneTrack(e.y, t));
      const aw = item.cache.asset.width;
      const ah = item.cache.asset.height;
      let dx = wx - camX;
      let dy = wy - camY;
      if (e.anchor === "bottom-center") {
        dx -= Math.floor(aw / 2);
        dy -= ah;
      } else if (e.anchor === "center") {
        dx -= Math.floor(aw / 2);
        dy -= Math.floor(ah / 2);
      }
      const af = ((f + e.frameOffset) % item.cache.asset.render.frames.length + item.cache.asset.render.frames.length) % item.cache.asset.render.frames.length;
      drawList.push({
        sortZ: e.z,
        sortY: e.ySort ? wy : 0,
        order: i,
        dx,
        dy,
        flipX: e.flipX,
        af,
        castShadow: e.castShadow !== false,
        overWater: e.overWater === true,
        cache: item.cache,
      });
    }
    drawList.sort((a, b) => a.sortZ - b.sortZ || a.sortY - b.sortY || a.order - b.order);

    // 3d-pre: Phase 20 太陽／月方向連動の統一地面投影影（lighting.castShadows=true 時のみ）
    if (scene.lighting.castShadows) {
      const activePresetForShadow = options?.lightingPresetOverride ?? scene.lighting.preset;
      const [sdx, sdy, sdz] = resolveEffectiveSunDir(scene.lighting, activePresetForShadow);
      const shadowLen = scene.lighting.shadowLength ?? 0.72;
      const shadowOp = scene.lighting.shadowOpacity ?? 0.42;
      const shadowCol = scene.lighting.shadowColor ?? ([14, 18, 36, 255] as const);
      const skewX = (-sdx / Math.max(0.28, Math.abs(sdy) + sdz * 0.45)) * shadowLen * 0.72;
      const scaleY = Math.max(0.18, Math.min(0.45, 0.24 + (1 - Math.abs(sdy)) * 0.16)) * shadowLen * 0.44;
      const presetAlphaScale =
        activePresetForShadow === "sunset" ? 1.12 : activePresetForShadow === "twilight" ? 0.8 : activePresetForShadow === "midnight" ? 0.68 : 1.0;
      const effOp = Math.max(0, Math.min(0.85, shadowOp * presetAlphaScale));
      const shadowMask = new Uint8Array(width * height);
      const waterCutY = scene.waterReflection ? scene.waterReflection.y : height;

      for (const d of drawList) {
        if (!d.castShadow) continue;
        const srcA = d.cache.asset.render.frames[d.af]!;
        const sw = srcA.width;
        const sh = srcA.height;
        // エンティティ本体の最下端（足元）を自動検出
        let footLy = sh - 1;
        for (let ly = sh - 1; ly >= 0; ly--) {
          let rowHas = false;
          for (let lx = 0; lx < sw; lx++) {
            const idx = ly * sw + lx;
            if (srcA.rgba[idx * 4 + 3]! > 0 && (srcA.flags[idx]! & FLAG_SHADOW) === 0) {
              rowHas = true;
              break;
            }
          }
          if (rowHas) {
            footLy = ly;
            break;
          }
        }
        const footWorldY = d.dy + footLy;
        for (let ly = 0; ly <= footLy; ly++) {
          const hAbove = footLy - ly;
          const offX = Math.round(hAbove * skewX);
          const ty = Math.round(footWorldY + hAbove * scaleY);
          if (ty < 0 || ty >= waterCutY) continue;
          for (let lx = 0; lx < sw; lx++) {
            const sx = d.flipX ? sw - 1 - lx : lx;
            const sIdx = ly * sw + sx;
            if (srcA.rgba[sIdx * 4 + 3]! < 128 || (srcA.flags[sIdx]! & FLAG_SHADOW) !== 0) continue;
            const tx = d.dx + lx + offX;
            if (tx < 0 || tx >= width) continue;
            const tIdx = ty * width + tx;
            // 地形タイル（normal alpha > 0）の上にのみ地面投影影を落とす
            if (normal.rgba[tIdx * 4 + 3]! > 0) {
              shadowMask[tIdx] = 1;
            }
          }
        }
      }

      for (let i = 0; i < width * height; i++) {
        if (shadowMask[i] !== 1) continue;
        const p4 = i * 4;
        albedo.rgba[p4] = Math.round(albedo.rgba[p4]! * (1 - effOp) + shadowCol[0] * effOp);
        albedo.rgba[p4 + 1] = Math.round(albedo.rgba[p4 + 1]! * (1 - effOp) + shadowCol[1] * effOp);
        albedo.rgba[p4 + 2] = Math.round(albedo.rgba[p4 + 2]! * (1 - effOp) + shadowCol[2] * effOp);
      }
    }

    // 3d-pre2: Phase 28 エンティティ足元コンタクト AO 楕円影（lighting.contactShadows=true 時のみ）
    if (scene.lighting.contactShadows) {
      const cOp = scene.lighting.contactShadowOpacity ?? 0.52;
      const cCol = scene.lighting.contactShadowColor ?? ([10, 12, 28, 255] as const);
      const waterCutY = scene.waterReflection ? scene.waterReflection.y : height;
      for (const d of drawList) {
        if (!d.castShadow) continue;
        const srcA = d.cache.asset.render.frames[d.af]!;
        const sw = srcA.width;
        const sh = srcA.height;
        let footLy = -1;
        let minFootX = sw;
        let maxFootX = -1;
        for (let ly = sh - 1; ly >= 0; ly--) {
          for (let lx = 0; lx < sw; lx++) {
            const idx = ly * sw + lx;
            if (srcA.rgba[idx * 4 + 3]! > 0 && (srcA.flags[idx]! & FLAG_SHADOW) === 0) {
              if (footLy < 0) footLy = ly;
              if (footLy - ly <= 3) {
                if (lx < minFootX) minFootX = lx;
                if (lx > maxFootX) maxFootX = lx;
              }
            }
          }
          if (footLy >= 0 && footLy - ly > 3) break;
        }
        if (footLy < 0 || maxFootX < minFootX) continue;
        const fcx = d.dx + (minFootX + maxFootX) * 0.5;
        const fcy = d.dy + footLy + 1;
        const rx = Math.max(3, (maxFootX - minFootX) * 0.56);
        const ry = Math.max(1.5, Math.min(4.5, rx * 0.28));
        const yLo = Math.max(0, Math.floor(fcy - ry));
        const yHi = Math.min(waterCutY - 1, Math.ceil(fcy + ry));
        const xLo = Math.max(0, Math.floor(fcx - rx));
        const xHi = Math.min(width - 1, Math.ceil(fcx + rx));
        for (let ty = yLo; ty <= yHi; ty++) {
          for (let tx = xLo; tx <= xHi; tx++) {
            const ux = (tx - fcx) / rx;
            const uy = (ty - fcy) / ry;
            const d2 = ux * ux + uy * uy;
            if (d2 > 1) continue;
            const tIdx = ty * width + tx;
            if (normal.rgba[tIdx * 4 + 3]! === 0) continue;
            const a = cOp * (1 - d2 * 0.65);
            const p4 = tIdx * 4;
            albedo.rgba[p4] = Math.round(albedo.rgba[p4]! * (1 - a) + cCol[0] * a);
            albedo.rgba[p4 + 1] = Math.round(albedo.rgba[p4 + 1]! * (1 - a) + cCol[1] * a);
            albedo.rgba[p4 + 2] = Math.round(albedo.rgba[p4 + 2]! * (1 - a) + cCol[2] * a);
          }
        }
      }
    }

    const fgMask = scene.waterReflection ? new Uint8Array(width * height) : null;

    for (const d of drawList) {
      const srcA = d.cache.asset.render.frames[d.af]!;
      const srcN = d.cache.normals[d.af]!;
      const srcE = d.cache.emissives[d.af]!;
      const srcS = d.cache.speculars[d.af]!;
      blit4Channel(
        albedo,
        normal,
        emissive,
        specular,
        srcA,
        srcN,
        srcE,
        srcS,
        0,
        0,
        srcA.width,
        srcA.height,
        d.dx,
        d.dy,
        d.flipX,
      );
      if (fgMask && d.overWater) {
        for (let ly = 0; ly < srcA.height; ly++) {
          const ty = d.dy + ly;
          if (ty < 0 || ty >= height) continue;
          for (let lx = 0; lx < srcA.width; lx++) {
            const tx = d.dx + lx;
            if (tx < 0 || tx >= width) continue;
            const sx = d.flipX ? srcA.width - 1 - lx : lx;
            if (srcA.rgba[(ly * srcA.width + sx) * 4 + 3]! > 0) {
              fgMask[ty * width + tx] = 1;
            }
          }
        }
      }
    }

    unlitFrames.push(albedo.clone());
    normalFrames.push(normal);
    emissiveFrames.push(emissive);
    specularFrames.push(specular);

    // 3e. HD-2D 4 チャンネル CPU ライティング
    const effectivePreset = options?.lightingPresetOverride ?? scene.lighting.preset;
    let finalFrame: PixelBuffer = lightingEnabled
      ? applySceneLighting(albedo, normal, emissive, specular, scene.lighting, {
          t,
          cameraX: camX,
          cameraY: camY,
          ...(options?.lightingPresetOverride ? { presetOverride: options.lightingPresetOverride } : {}),
        })
      : albedo;

    // 3e-2. Phase 20/28 大気遠近法フォグ＆雲影ゴボ＋シーン横断ゴッドレイ（オプトイン）
    if (scene.atmosphere) {
      finalFrame = applySceneAtmosphere(finalFrame, normal, emissive, scene.atmosphere, {
        t,
        preset: effectivePreset,
        lightingEnabled,
      });
      if (scene.atmosphere.godrays && scene.atmosphere.godrays.strength > 0.001) {
        finalFrame = applySceneGodrays(finalFrame, scene.atmosphere.godrays, {
          t,
          preset: effectivePreset,
        });
      }
    }

    // 3e-3. Phase 20 シーン全体の水面自動反転映り込みプレーン（オプトイン）
    if (scene.waterReflection) {
      finalFrame = applySceneWaterReflection(finalFrame, emissive, fgMask, scene.waterReflection, {
        t,
        preset: effectivePreset,
        lightingEnabled,
      });
    }

    // 3e-3b. Phase 24/28 シーン内蔵シームレス天候（＋雷鳴フラッシュ＆天空稲妻）
    if (scene.weather) {
      finalFrame = applySceneWeather(finalFrame, scene.weather, {
        t,
        ...(scene.waterReflection
          ? { waterY: scene.waterReflection.y, waterHeight: scene.waterReflection.height }
          : {}),
        preset: effectivePreset,
      });
      if (scene.weather.lightning) {
        finalFrame = applySceneLightning(finalFrame, scene.weather.lightning, {
          frameIndex: f,
          frameCount,
        });
      }
    }

    // 3e-3b2. Phase 28 前景パララックス・フレーミング層（エンティティ＆照明＆天候より手前を高速スクロール）
    for (const fgItem of foregroundCaches) {
      if (!fgItem.cache) continue;
      const fg = fgItem.fg;
      const af =
        ((f + fg.frameOffset) % fgItem.cache.asset.render.frames.length + fgItem.cache.asset.render.frames.length) %
        fgItem.cache.asset.render.frames.length;
      const rawBuf = fgItem.cache.asset.render.frames[af]!;
      let srcA = rawBuf;
      if (fg.silhouetteColor && fg.silhouetteStrength > 0.001) {
        const tinted = rawBuf.clone();
        const st = fg.silhouetteStrength;
        const sr = fg.silhouetteColor[0];
        const sg = fg.silhouetteColor[1];
        const sb = fg.silhouetteColor[2];
        for (let i = 0; i < tinted.rgba.length; i += 4) {
          if (tinted.rgba[i + 3]! === 0) continue;
          tinted.rgba[i] = Math.round(tinted.rgba[i]! * (1 - st) + sr * st);
          tinted.rgba[i + 1] = Math.round(tinted.rgba[i + 1]! * (1 - st) + sg * st);
          tinted.rgba[i + 2] = Math.round(tinted.rgba[i + 2]! * (1 - st) + sb * st);
        }
        srcA = tinted;
      }
      const fw = srcA.width;
      const fh = srcA.height;
      const shiftX = Math.round(camX * fg.scrollSpeed);
      const shiftY = Math.round(camY * Math.min(1, fg.scrollSpeed * 0.5));
      if (fg.repeatX) {
        const offX = (((shiftX - fg.x) % fw) + fw) % fw;
        for (let rx = -offX; rx < width; rx += fw) {
          blit4Channel(finalFrame, normal, emissive, specular, srcA, null, null, null, 0, 0, fw, fh, rx, fg.y - shiftY, fg.flipX);
        }
      } else {
        blit4Channel(
          finalFrame,
          normal,
          emissive,
          specular,
          srcA,
          null,
          null,
          null,
          0,
          0,
          fw,
          fh,
          fg.x - shiftX,
          fg.y - shiftY,
          fg.flipX,
        );
      }
    }

    // 3e-3c. Phase 24 シーン全体 OKLCH カラーグレーディング
    if (scene.grade && scene.grade.strength > 0.001) {
      finalFrame = applyGradeToBuffer(finalFrame, {
        preset: scene.grade.preset,
        strength: scene.grade.strength,
        saturation: scene.grade.saturation,
        contrast: scene.grade.contrast,
        brightness: scene.grade.brightness,
        hueShift: scene.grade.hueShift,
        ...(scene.grade.shadowTint ? { shadowTint: scene.grade.shadowTint } : {}),
        ...(scene.grade.highlightTint ? { highlightTint: scene.grade.highlightTint } : {}),
        tintStrength: scene.grade.tintStrength,
        snapPalette: "none",
        preserveEmissive: true,
      });
    }

    // 3e-3d. Phase 24 シネマティック四隅ビネット
    if (scene.vignette && scene.vignette.strength > 0.001) {
      finalFrame = applySceneVignette(finalFrame, scene.vignette);
    }

    // 3e-3e. Phase 28 シーン全体への微細光学色収差
    if (scene.chromatic && scene.chromatic.strength > 0.001 && scene.chromatic.amount > 0.05) {
      finalFrame = applySceneChromatic(finalFrame, scene.chromatic);
    }

    // 3e-4. Phase 20 パレットロック HD-2D 量子化（オプトイン）
    const effectivePaletteLock = options?.paletteLockOverride ?? scene.lighting.paletteLock;
    if (effectivePaletteLock) {
      finalFrame = applyScenePaletteLock(
        finalFrame,
        effectivePaletteLock,
        scene.lighting.paletteLockDither ?? "blueNoise",
      );
    }

    // 3f. HUD（スクリーン空間・照明影響なし）
    for (const hItem of hudCaches) {
      if (!hItem.cache) continue;
      const h = hItem.hud;
      const af = ((f + h.frameOffset) % hItem.cache.asset.render.frames.length + hItem.cache.asset.render.frames.length) % hItem.cache.asset.render.frames.length;
      const srcA = hItem.cache.asset.render.frames[af]!;
      blit4Channel(finalFrame, normal, emissive, specular, srcA, null, null, null, 0, 0, srcA.width, srcA.height, h.x, h.y, false);
    }

    // 3g. 任意の時代別ルック変換
    if (effectiveLook && effectiveLook !== "none") {
      finalFrame = applyLookToBuffer(finalFrame, effectiveLook);
    }

    frames.push(finalFrame);
  }

  // ユニーク色数集計（フレーム 0）
  const colorSet = new Set<number>();
  const f0 = frames[0]!;
  for (let i = 0; i < f0.rgba.length; i += 4) {
    if (f0.rgba[i + 3]! === 0) continue;
    colorSet.add((f0.rgba[i]! << 16) | (f0.rgba[i + 1]! << 8) | f0.rgba[i + 2]!);
  }

  return {
    width,
    height,
    frames,
    unlitFrames,
    normalFrames,
    emissiveFrames,
    specularFrames,
    resolvedTilemaps,
    resolvedEntities,
    cameraOffsets,
    loadedAssets,
    stats: {
      width,
      height,
      frames: frameCount,
      fps,
      tileCount: totalTiles,
      entityCount: resolvedEntities.length,
      hudCount: hudCaches.filter((h) => h.cache !== null).length,
      lightCount: scene.lighting.lights.length,
      uniqueAssets: assetCache.size,
      uniqueColors: colorSet.size,
    },
    issues,
  };
}
