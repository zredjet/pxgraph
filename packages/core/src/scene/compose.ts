// Phase 12: 宣言的 2D シーン／マップ合成エンジン（`*.scene.px.json` の検証・コンパイル・CPU 決定的合成）。
// 純粋 TS（Node fs 非依存）。パララックス・16/47枚オートタイル自動解決・Y ソート・HD-2D 4ch 照明・HUD を 1 パスで合成する。

import { parseHexColor } from "../graph/color";
import { hash01 } from "../graph/hash";
import { parseJson } from "../graph/json";
import { isLookPreset, VALID_LOOK_PRESETS } from "../graph/style";
import { suggest } from "../graph/suggest";
import type { Issue, JsonObject, JsonValue, LookPreset, Rgba } from "../graph/types";
import { applyGradeToBuffer } from "../nodes/pixel/grade";
import { applyLookToBuffer } from "../nodes/pixel/look";
import { FLAG_SHADOW, PixelBuffer } from "../render/buffer";
import { extractEmissiveMap, extractSpecularMap } from "../render/channels";
import { generateNormalMap } from "../render/normal";
import { resolveAutotile16, resolveAutotile47 } from "./autotileResolve";
import { buildArrivalWaveSchedules, resolveArrivalWaveEntityFrame } from "./arrivalWave";
import { compileSceneCouplings } from "./compile-couplings";
import { compileSceneEffects, parseSceneTrack } from "./compile-effects";
import {
  applySceneBackgroundDirectors,
  blitSceneForegroundLayers,
  buildEntityOutlineOverrides,
  compileSceneDirectorSections,
  compositeEntityOutlineClass,
  finalizeSceneDirectorAudits,
  stampEntityOwnerMask,
  stampTileOwnerMap,
} from "./composeDirector";
import { applyDialogueWeatherInteraction, recordDialogueBubbleMask } from "./dialogueWeather";
import { resolveEffectiveLutFamilies } from "./lutTable";
import { applyParallaxValueLod } from "./valueDirector";
import {
  applyTilemapScars,
  resolveCoupledEntityCommands,
  type CouplingEntityDraw,
} from "./couplings";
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
  resolveEffectiveSunDir,
} from "./lighting";
import {
  applySceneLutLightingFrames,
  createSceneOwnershipBuffer,
  snapBufferToMasterPalette,
  type SceneLutFrameInput,
  type SceneOwnershipBuffer,
} from "./lutLighting";
import {
  type CompiledScene,
  type CompiledSceneCameraShake,
  type CompiledSceneEntity,
  type CompiledSceneForeground,
  type CompiledSceneHud,
  type CompiledSceneParallax,
  type CompiledSceneTilemap,
  type CompiledSceneTileset,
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
  type SceneCouplingAuditEntry,
  type SceneNumberTrack,
  type SceneTilesetMode,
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
  "couplings",
  "valueDirector",
  "macroBrush",
  "arrivalWaves",
  "harmony",
]);

const VALID_ANCHORS = new Set<SceneAnchor>(["bottom-center", "top-left", "center"]);
const VALID_TILESET_MODES = new Set<SceneTilesetMode>(["autotile47", "autotile16", "single"]);

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const parseTrack = parseSceneTrack;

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
  const seenEntityIds = new Set<string>();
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
        const entId = typeof rawE.id === "string" ? rawE.id : `entity_${i}`;
        if (seenEntityIds.has(entId)) {
          error("E_SCENE", `${ePath}.id`, `エンティティ ID "${entId}" が重複しています。`, "各エンティティには一意の id を付ける。");
        } else {
          seenEntityIds.add(entId);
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
          id: entId,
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

  // lighting / waterReflection / atmosphere / weather / grade / vignette / chromatic
  const { lighting, waterReflection, atmosphere, weather, grade, vignette, chromatic } = compileSceneEffects(
    root,
    height,
    frames,
    error,
  );
  const entityIdSet = new Set(entities.map((e) => e.id));
  const tilemapNameSet = new Set<string>();
  for (const tm of tilemaps) {
    if (root.macroBrush !== undefined && tilemapNameSet.has(tm.name)) {
      error("E_SCENE", `tilemaps`, `macroBrush 使用時はタイルマップ名 "${tm.name}" を一意にしてください。`);
    }
    tilemapNameSet.add(tm.name);
  }
  const couplings = compileSceneCouplings(root.couplings, entityIdSet, error);
  const dirs = compileSceneDirectorSections(root, entityIdSet, tilemapNameSet, frames, error);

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
      ...(couplings ? { couplings } : {}),
      ...(dirs.valueDirector ? { valueDirector: dirs.valueDirector } : {}),
      ...(dirs.macroBrush ? { macroBrush: dirs.macroBrush } : {}),
      ...(dirs.arrivalWaves ? { arrivalWaves: dirs.arrivalWaves } : {}),
      ...(dirs.harmony ? { harmony: dirs.harmony } : {}),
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
  ownership?: {
    buf: SceneOwnershipBuffer;
    ownerId: number;
    isEntity: boolean;
    excludeParts?: ReadonlySet<string>;
  },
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

      const sPix = sy * srcAlbedo.width + sx;
      const sIdx = sPix * 4;
      const sa = srcAlbedo.rgba[sIdx + 3]!;
      if (sa === 0) continue;

      const dPix = ty * dw + tx;
      const dIdx = dPix * 4;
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

      if (ownership) {
        ownership.buf.ownerId[dPix] = ownership.ownerId;
        const localPart = srcAlbedo.partId ? srcAlbedo.partId[sPix]! : srcAlbedo.layerId[sPix]!;
        ownership.buf.scenePartId[dPix] = localPart;
        ownership.buf.isEntityMask[dPix] = ownership.isEntity ? 1 : 0;
        // 上描きされた不透明エンティティ画素には地面投影影 (shadowMask) を引き継がない
        if (sa >= 128) ownership.buf.shadowMask[dPix] = 0;
        if (ownership.excludeParts && ownership.excludeParts.size > 0 && srcAlbedo.partNames) {
          const pName = srcAlbedo.partNames.get(localPart);
          ownership.buf.excludeBounceMask[dPix] = pName && ownership.excludeParts.has(pName) ? 1 : 0;
        } else {
          ownership.buf.excludeBounceMask[dPix] = 0;
        }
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
  const useLutLighting = Boolean(lightingEnabled && scene.lighting.mode === "lut" && scene.lighting.lut);
  const bounceExcludeParts =
    useLutLighting && scene.lighting.lut?.bounceProbe?.excludeParts.length
      ? new Set(scene.lighting.lut.bounceProbe.excludeParts)
      : undefined;
  const lutFrameInputs: SceneLutFrameInput[] = [];
  const lutFgMasks: Array<Uint8Array | null> = [];
  const lutDialogueMasks: Array<Uint8Array | null> = [];
  const lutPostParams: Array<{ t: number; camX: number; camY: number }> = [];
  const hasCouplings = Boolean(scene.couplings && scene.couplings.length > 0);
  const couplingAudits: SceneCouplingAuditEntry[] | undefined =
    hasCouplings && options?.captureCouplingAudits ? [] : undefined;
  const hasDirectors = Boolean(scene.valueDirector?.enabled || scene.macroBrush || (scene.arrivalWaves && scene.arrivalWaves.length > 0));
  const waveData = scene.arrivalWaves?.length
    ? buildArrivalWaveSchedules(
        scene.arrivalWaves,
        scene.macroBrush,
        new Map(resolvedEntities.map((re) => [re.id, [re.x, re.y] as const])),
      )
    : undefined;
  const effLutFams = scene.lighting.lut ? resolveEffectiveLutFamilies(scene.lighting.lut) : undefined;
  const lutFamNames = effLutFams?.map((fm) => fm.name);
  const lutFamTints = effLutFams
    ? new Map(effLutFams.filter((fm): fm is typeof fm & { tint: Rgba } => fm.tint !== undefined).map((fm) => [fm.name, fm.tint] as const))
    : undefined;
  let dirLodModified0 = 0;
  let dirStaticBg0: PixelBuffer | undefined;
  let dirTerrainMask0: Uint8Array | undefined;
  let dirEntityOwnerMask0: Int16Array | undefined;
  let dirMacroResult0: import("./macroBrush").MacroBrushApplyResult | undefined;
  const dirEntityBoxes0: Array<{ id: string; role: import("./value-types").ValueDirectorRole; dx: number; dy: number; w: number; h: number }> = [];
  const dirOutlineFrames: PixelBuffer[] | undefined =
    scene.valueDirector?.enabled && scene.valueDirector.outlinePolicy ? [] : undefined;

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
    const ownership = useLutLighting ? createSceneOwnershipBuffer(width, height) : undefined;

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
        const baseBuf = scene.valueDirector?.enabled ? applyParallaxValueLod(srcBuf, scene.valueDirector, tileSize) : srcBuf;
        if (pFogAmt <= 0.001) return baseBuf;
        const depthFog = Math.max(0, Math.min(0.9, pFogAmt * Math.max(0.1, 1 - speed * 1.1)));
        if (depthFog <= 0.001) return baseBuf;
        const tinted = baseBuf.clone();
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
    const tileOwnerMap = hasDirectors && scene.macroBrush ? new Int16Array(width * height).fill(-1) : undefined;
    for (let tmIdx = 0; tmIdx < resolvedTilemaps.length; tmIdx++) {
      const rtm = resolvedTilemaps[tmIdx]!;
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
        if (tileOwnerMap) stampTileOwnerMap(tileOwnerMap, width, height, srcA, sx, sy, tw, th, dx, dy, tmIdx);
        blit4Channel(
          albedo,
          normal,
          emissive,
          specular,
          srcA,
          srcN,
          srcE,
          srcS,
          sx,
          sy,
          tw,
          th,
          dx,
          dy,
          false,
          ownership ? { buf: ownership, ownerId: Math.min(1023, tmIdx + 1), isEntity: false } : undefined,
        );
      }
    }

    // E2 / E3: タイルマップ合成直後・エンティティ前に確定順で背景ディレクター層を適用
    let frameValueZone: import("./valueDirector").ValueLutZoneBuffers | undefined;
    if (hasDirectors) {
      const dRes = applySceneBackgroundDirectors(
        scene,
        albedo,
        normal,
        specular,
        emissive,
        resolvedTilemaps,
        f,
        frameCount,
        camX,
        camY,
        useLutLighting,
        lutFamNames,
        lutFamTints,
        issues,
        tileOwnerMap,
        Boolean(options?.captureMacroAudit),
      );
      frameValueZone = dRes.valueZone;
      if (f === 0) {
        dirLodModified0 = dRes.lodModifiedPixels;
        dirMacroResult0 = dRes.macroResult;
        if (scene.valueDirector?.enabled && (options?.captureValueAudit || options?._onStaticBgFrame0)) {
          dirStaticBg0 = albedo.clone();
          options?._onStaticBgFrame0?.(dirStaticBg0);
        }
        if (scene.valueDirector?.enabled && options?.captureValueAudit) {
          dirTerrainMask0 = new Uint8Array(width * height);
          for (let i = 0; i < width * height; i++) {
            if (normal.rgba[i * 4 + 3]! > 0) dirTerrainMask0[i] = 1;
          }
          dirEntityOwnerMask0 = new Int16Array(width * height).fill(-1);
        }
      }
    }

    // 3d. エンティティ Y ソート＆描画（Phase 20: 太陽投影影＆前景マスク対応）
    interface DrawableEntity {
      id: string;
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
      const baseAf = ((f + e.frameOffset) % item.cache.asset.render.frames.length + item.cache.asset.render.frames.length) % item.cache.asset.render.frames.length;
      const af = waveData
        ? resolveArrivalWaveEntityFrame(e.id, f, frameCount, loop, item.cache.asset.render.frames.length, baseAf, waveData.byEntity)
        : baseAf;
      if (f === 0 && scene.valueDirector?.enabled) {
        const assigned = scene.valueDirector.roleAssignments.get(e.id);
        const fallbackRole: import("./value-types").ValueDirectorRole | undefined =
          assigned ?? (scene.valueDirector.roleAssignments.size === 0 ? (i === 0 ? "hero" : "threat") : undefined);
        if (fallbackRole) {
          dirEntityBoxes0.push({ id: e.id, role: fallbackRole, dx, dy, w: aw, h: ah });
        }
      }
      drawList.push({
        id: e.id,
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

    const outlineByOrder = buildEntityOutlineOverrides(scene, drawList, camX, camY);

    // D3 Phase A: タイルマップ直後・エンティティ前に tilemap 対象の scar を 4ch 同期適用
    let couplingEntities: CouplingEntityDraw[] | undefined;
    if (hasCouplings && scene.couplings) {
      couplingEntities = drawList.map((d) => {
        const ov = outlineByOrder.get(d.order);
        return {
          id: d.id,
          order: d.order,
          sortZ: d.sortZ,
          sortY: d.sortY,
          dx: d.dx,
          dy: d.dy,
          flipX: d.flipX,
          af: d.af,
          overWater: d.overWater,
          asset: d.cache.asset,
          albedo: ov ? ov.albedo : d.cache.asset.render.frames[d.af]!,
          normal: ov ? ov.normal : d.cache.normals[d.af]!,
          emissive: ov ? ov.emissive : d.cache.emissives[d.af]!,
          specular: ov ? ov.specular : d.cache.speculars[d.af]!,
        };
      });
      const byId = new Map<string, CouplingEntityDraw>();
      for (const ce of couplingEntities) byId.set(ce.id, ce);
      applyTilemapScars(scene.couplings, f, byId, albedo, normal, emissive, specular, couplingAudits);
    }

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
      const baseWaterCutY = scene.waterReflection ? scene.waterReflection.y : height;
      const castImmersionByEnt = new Map<string, number>();
      if (scene.couplings) {
        for (const c of scene.couplings) {
          if (c.type === "immersion") {
            castImmersionByEnt.set(c.entity, Math.round(evalSceneTrack(c.surfaceY, t)) - camY);
          }
        }
      }

      for (const d of drawList) {
        if (!d.castShadow) continue;
        const immCut = castImmersionByEnt.get(d.id);
        const waterCutY = immCut !== undefined ? Math.min(baseWaterCutY, immCut) : baseWaterCutY;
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
        if (immCut !== undefined && footWorldY >= immCut) continue;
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
        if (ownership) {
          if (effOp > 0.001) ownership.shadowMask[i] = 1;
          continue;
        }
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
      const baseWaterCutY = scene.waterReflection ? scene.waterReflection.y : height;
      const immersionSurfaceByEnt = new Map<string, number>();
      if (scene.couplings) {
        for (const c of scene.couplings) {
          if (c.type === "immersion") {
            immersionSurfaceByEnt.set(c.entity, Math.round(evalSceneTrack(c.surfaceY, t)) - camY);
          }
        }
      }
      for (const d of drawList) {
        if (!d.castShadow || cOp <= 0.001) continue;
        const immCut = immersionSurfaceByEnt.get(d.id);
        const waterCutY = immCut !== undefined ? Math.min(baseWaterCutY, immCut) : baseWaterCutY;
        const srcA = d.cache.asset.render.frames[d.af]!;
        const sw = srcA.width;
        const sh = srcA.height;
        let footLy = -1;
        let minFootX = sw;
        let maxFootX = -1;
        for (let ly = sh - 1; ly >= 0; ly--) {
          for (let lx = 0; lx < sw; lx++) {
            const sx = (ownership || hasCouplings) && d.flipX ? sw - 1 - lx : lx;
            const idx = ly * sw + sx;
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
        if (immCut !== undefined && fcy >= immCut) continue;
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
            if (ownership) {
              ownership.shadowMask[tIdx] = 1;
              continue;
            }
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
    const dialogueMask = scene.weather?.interactWithDialogue ? new Uint8Array(width * height) : null;
    const frameOutlineClass = dirOutlineFrames ? new PixelBuffer(width, height) : undefined;
    const entityBoxIdxById =
      f === 0 && dirEntityOwnerMask0 ? new Map(dirEntityBoxes0.map((b, bi) => [b.id, bi])) : undefined;

    if (hasCouplings && scene.couplings && couplingEntities) {
      const cmds = resolveCoupledEntityCommands(couplingEntities, scene.couplings, f, t, camY, couplingAudits);
      const idByOrder = new Map(drawList.map((d) => [d.order, d.id]));
      for (const cmd of cmds) {
        const ov = outlineByOrder.get(cmd.entityOrder);
        if (frameOutlineClass) compositeEntityOutlineClass(frameOutlineClass, cmd.albedo, ov?.outlineClass, cmd.dx, cmd.dy, cmd.flipX);
        if (dirEntityOwnerMask0 && entityBoxIdxById) {
          const bIdx = entityBoxIdxById.get(idByOrder.get(cmd.entityOrder) ?? "");
          if (bIdx !== undefined) stampEntityOwnerMask(dirEntityOwnerMask0, width, height, cmd.albedo, cmd.dx, cmd.dy, cmd.flipX, bIdx);
        }
        if (dialogueMask) recordDialogueBubbleMask(dialogueMask, width, height, cmd.albedo, cmd.dx, cmd.dy, cmd.flipX);
        blit4Channel(
          albedo,
          normal,
          emissive,
          specular,
          cmd.albedo,
          cmd.normal,
          cmd.emissive,
          cmd.specular,
          0,
          0,
          cmd.albedo.width,
          cmd.albedo.height,
          cmd.dx,
          cmd.dy,
          cmd.flipX,
          ownership
            ? {
                buf: ownership,
                ownerId: Math.min(65535, 1024 + cmd.entityOrder),
                isEntity: true,
                ...(bounceExcludeParts ? { excludeParts: bounceExcludeParts } : {}),
              }
            : undefined,
        );
        if (fgMask && (cmd.overWater || cmd.protectWaterMask)) {
          for (let ly = 0; ly < cmd.albedo.height; ly++) {
            const ty = cmd.dy + ly;
            if (ty < 0 || ty >= height) continue;
            for (let lx = 0; lx < cmd.albedo.width; lx++) {
              const tx = cmd.dx + lx;
              if (tx < 0 || tx >= width) continue;
              const sx = cmd.flipX ? cmd.albedo.width - 1 - lx : lx;
              const sIdx = ly * cmd.albedo.width + sx;
              if (cmd.albedo.rgba[sIdx * 4 + 3]! > 0 && (cmd.overWater || (cmd.protectWaterMask && cmd.protectWaterMask[sIdx]! > 0))) {
                fgMask[ty * width + tx] = 1;
              }
            }
          }
        }
      }
    } else {
      for (const d of drawList) {
        const ov = outlineByOrder.get(d.order);
        const srcA = ov ? ov.albedo : d.cache.asset.render.frames[d.af]!;
        const srcN = ov ? ov.normal : d.cache.normals[d.af]!;
        const srcE = ov ? ov.emissive : d.cache.emissives[d.af]!;
        const srcS = ov ? ov.specular : d.cache.speculars[d.af]!;
        if (frameOutlineClass) compositeEntityOutlineClass(frameOutlineClass, srcA, ov?.outlineClass, d.dx, d.dy, d.flipX);
        if (dirEntityOwnerMask0 && entityBoxIdxById) {
          const bIdx = entityBoxIdxById.get(d.id);
          if (bIdx !== undefined) stampEntityOwnerMask(dirEntityOwnerMask0, width, height, srcA, d.dx, d.dy, d.flipX, bIdx);
        }
        if (dialogueMask) recordDialogueBubbleMask(dialogueMask, width, height, srcA, d.dx, d.dy, d.flipX);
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
          ownership
            ? {
                buf: ownership,
                ownerId: Math.min(65535, 1024 + d.order),
                isEntity: true,
                ...(bounceExcludeParts ? { excludeParts: bounceExcludeParts } : {}),
              }
            : undefined,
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
    }

    if (dirOutlineFrames && frameOutlineClass) dirOutlineFrames.push(frameOutlineClass);
    unlitFrames.push(albedo.clone());
    normalFrames.push(normal);
    emissiveFrames.push(emissive);
    specularFrames.push(specular);

    if (useLutLighting && ownership) {
      lutFrameInputs.push({
        albedo,
        normal,
        emissive,
        specular,
        ownership,
        t,
        cameraX: camX,
        cameraY: camY,
        ...(frameValueZone ? { valueZone: frameValueZone } : {}),
      });
      lutFgMasks.push(fgMask);
      lutDialogueMasks.push(dialogueMask);
      lutPostParams.push({ t, camX, camY });
      continue;
    }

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
      if (dialogueMask) {
        finalFrame = applyDialogueWeatherInteraction(finalFrame, dialogueMask, scene.weather, f);
      }
    }

    // 3e-3b2. Phase 28 前景パララックス・フレーミング層（RGB / LUT 共通ヘルパー）
    if (foregroundCaches.length > 0) {
      blitSceneForegroundLayers(finalFrame, normal, emissive, specular, foregroundCaches, f, camX, camY, blit4Channel, scene.valueDirector, tileSize);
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

  // R2: LUT モードは全フレーム一括で 2 パスループ・色面単位段照明を実行し、post-FX を適用
  let lutData: import("./types").ComposedSceneLutData | undefined;
  if (useLutLighting && lutFrameInputs.length > 0) {
    const effectivePreset = options?.lightingPresetOverride ?? scene.lighting.preset;
    const effectivePalLock = options?.paletteLockOverride ?? scene.lighting.paletteLock;
    const lutRes = applySceneLutLightingFrames(lutFrameInputs, scene.lighting, {
      ...(options?.lightingPresetOverride ? { presetOverride: options.lightingPresetOverride } : {}),
      ...(options?.paletteLockOverride ? { paletteOverride: options.paletteLockOverride } : {}),
      loop,
    });
    lutData = lutRes.lutData;
    const lockFinal = scene.lighting.lut?.lockFinal !== false;
    for (let f = 0; f < lutRes.frames.length; f++) {
      let finalFrame = lutRes.frames[f]!;
      const normal = normalFrames[f]!;
      const emissive = emissiveFrames[f]!;
      const specular = specularFrames[f]!;
      const fgMask = lutFgMasks[f] ?? null;
      const { t, camX, camY } = lutPostParams[f]!;
      if (scene.atmosphere) {
        finalFrame = applySceneAtmosphere(finalFrame, normal, emissive, scene.atmosphere, { t, preset: effectivePreset, lightingEnabled });
        if (scene.atmosphere.godrays && scene.atmosphere.godrays.strength > 0.001) {
          finalFrame = applySceneGodrays(finalFrame, scene.atmosphere.godrays, { t, preset: effectivePreset });
        }
      }
      if (scene.waterReflection) {
        finalFrame = applySceneWaterReflection(finalFrame, emissive, fgMask, scene.waterReflection, { t, preset: effectivePreset, lightingEnabled });
      }
      if (scene.weather) {
        finalFrame = applySceneWeather(finalFrame, scene.weather, {
          t,
          ...(scene.waterReflection ? { waterY: scene.waterReflection.y, waterHeight: scene.waterReflection.height } : {}),
          preset: effectivePreset,
        });
        if (scene.weather.lightning) {
          finalFrame = applySceneLightning(finalFrame, scene.weather.lightning, { frameIndex: f, frameCount });
        }
        const dMask = lutDialogueMasks[f] ?? null;
        if (dMask) {
          finalFrame = applyDialogueWeatherInteraction(finalFrame, dMask, scene.weather, f);
        }
      }
      if (foregroundCaches.length > 0) {
        blitSceneForegroundLayers(finalFrame, normal, emissive, specular, foregroundCaches, f, camX, camY, blit4Channel, scene.valueDirector, tileSize);
      }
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
      if (scene.vignette && scene.vignette.strength > 0.001) {
        finalFrame = applySceneVignette(finalFrame, scene.vignette);
      }
      if (scene.chromatic && scene.chromatic.strength > 0.001 && scene.chromatic.amount > 0.05) {
        finalFrame = applySceneChromatic(finalFrame, scene.chromatic);
      }
      if (effectivePalLock === "snes" || effectivePalLock === "rgb555") {
        finalFrame = applyScenePaletteLock(finalFrame, effectivePalLock, scene.lighting.paletteLockDither);
      } else if (lockFinal) {
        finalFrame = snapBufferToMasterPalette(finalFrame, lutRes.lutData.palette);
      }
      for (const hItem of hudCaches) {
        if (!hItem.cache) continue;
        const h = hItem.hud;
        const af = ((f + h.frameOffset) % hItem.cache.asset.render.frames.length + hItem.cache.asset.render.frames.length) % hItem.cache.asset.render.frames.length;
        const srcA = hItem.cache.asset.render.frames[af]!;
        blit4Channel(finalFrame, normal, emissive, specular, srcA, null, null, null, 0, 0, srcA.width, srcA.height, h.x, h.y, false);
      }
      if (effectiveLook && effectiveLook !== "none") {
        finalFrame = applyLookToBuffer(finalFrame, effectiveLook);
      }
      void camX;
      void camY;
      frames.push(finalFrame);
    }
  }

  // ユニーク色数集計（フレーム 0）
  const colorSet = new Set<number>();
  const f0 = frames[0]!;
  for (let i = 0; i < f0.rgba.length; i += 4) {
    if (f0.rgba[i + 3]! === 0) continue;
    colorSet.add((f0.rgba[i]! << 16) | (f0.rgba[i + 1]! << 8) | f0.rgba[i + 2]!);
  }

  const dirAudits = hasDirectors
    ? finalizeSceneDirectorAudits({
        scene,
        frames,
        cam0X: cameraOffsets[0]?.[0] ?? 0,
        cam0Y: cameraOffsets[0]?.[1] ?? 0,
        captureValueAudit: Boolean(options?.captureValueAudit),
        captureMacroAudit: Boolean(options?.captureMacroAudit),
        skipWalkShimmerAudit: Boolean(options?._skipWalkShimmerAudit),
        lodModifiedPixels: dirLodModified0,
        staticBgFrame0: dirStaticBg0,
        entityBoxes0: dirEntityBoxes0,
        entityOwnerMask0: dirEntityOwnerMask0,
        terrainMask0: dirTerrainMask0,
        outlineClassFrames: dirOutlineFrames,
        macroResult0: dirMacroResult0,
        waveSchedules: waveData?.schedules ?? [],
        loadAsset,
        baseOptions: options,
        composeFn: composeScene,
        issues,
      })
    : {};

  return {
    width,
    height,
    frames,
    unlitFrames,
    normalFrames,
    emissiveFrames,
    specularFrames,
    ...(lutData ? { lutData } : {}),
    ...(couplingAudits && couplingAudits.length > 0 ? { couplingAudits } : {}),
    ...(dirAudits.valueAudit ? { valueAudit: dirAudits.valueAudit } : {}),
    ...(dirAudits.macroAudit ? { macroAudit: dirAudits.macroAudit } : {}),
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
