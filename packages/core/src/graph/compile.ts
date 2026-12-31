// グラフファイルの検証・コンパイル・評価順決定（SPEC 2〜6, 12 章）。

import {
  formatHexColor,
  mixColor,
  parseHexColor,
} from "./color";
import { EASING_NAMES, applyEasing, isEasingName } from "./easing";
import type { EasingName } from "./easing";
import {
  ExprError,
  compileColorExpr,
  compileNumExpr,
  compileRampExpr,
} from "./expr";
import type { ExprWarning, PaletteTypeLookup, ParamTypeLookup } from "./expr";
import { resolveExtends } from "./extends";
import { parseJson } from "./json";
import { evalMotionVars, parseMotionSpec } from "./motions";
import { parseAndExpandParts } from "./parts";
import { buildAllFrameContexts } from "./rig";
import { isLookPreset, parseStyleText, VALID_LOOK_PRESETS, type ParsedStyleFile } from "./style";
import { suggest } from "./suggest";
import {
  LAYER_BLEND_MODES,
  VALID_CANVAS_EDGES,
  VALID_DIRECTIONS,
  isDirection4,
  type CanvasEdge,
  type CompileOptions,
  type CompileResult,
  type CompiledCanvas,
  type CompiledClipDef,
  type CompiledColorMapEntry,
  type CompiledEventDef,
  type CompiledGroupDef,
  type CompiledHitboxDef,
  type CompiledLayerSpec,
  type CompiledLegendEntry,
  type CompiledMotionSpec,
  type CompiledNode,
  type CompiledPalette,
  type CompiledParallaxLayer,
  type CompiledParamDef,
  type LayerDitherMode,
  type CompiledPixelPatchItem,
  type CompiledRamp,
  type CompiledRigBone,
  type CompiledRigIk,
  type CompiledRigSpring,
  type CompiledSdfShape,
  type CompiledSlotDef,
  type CompiledSocketDef,
  type CompiledVarDef,
  type CompiledVariantDef,
  type CompiledVoxelShape,
  type DecodedImage,
  type Direction4,
  type EvalContext,
  type HitboxKind,
  type Issue,
  type JsonObject,
  type JsonPrimitive,
  type JsonValue,
  type LayerBlendMode,
  type LookPreset,
  type ParamType,
  type Point2D,
  type Rgba,
  type SdfOp,
  type SdfPrimitiveKind,
  type ValueResolver,
  type Vec2,
  type Vec3,
  type VoxelPatternKind,
  type VoxelPrimitiveKind,
} from "./types";
import type { NodeDef, ParamDef, ResolvedPixelPatch, ResolvedRampValue, ResolvedSdfShape, ResolvedVoxelShape } from "../nodes/define";
import { ALL_NODES, NODE_MAP } from "../nodes/registry";

const IDENT_RE = /^[a-z][a-zA-Z0-9_]*$/;
const VARIANT_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
const TOP_KEYS = new Set(["version", "description", "extends", "style", "look", "motion", "directions", "events", "locales", "parallax", "canvas", "palette", "params", "vars", "rig", "slots", "sockets", "hitboxes", "variants", "clips", "parts", "groups", "nodes", "layout", "lintIgnore"]);
const CANVAS_EDGE_SET = new Set<string>(VALID_CANVAS_EDGES);
/** `lintIgnore` でグラフ単位に抑制できる既知の警告・リント・批評コード一覧（`E_*` エラーは抑制不可）。 */
export const SUPPRESSIBLE_LINT_CODES: ReadonlySet<string> = new Set([
  // コンパイラ・式警告
  "W_RANGE",
  "W_PARAM_RANGE",
  "W_UNREACHABLE",
  "W_UNUSED_PARAM",
  "W_UNUSED_PALETTE",
  "W_UNUSED_PART",
  "W_GROUP_NODE",
  "W_EXPR_CLAMP_ORDER",
  "W_EXPR_CLAMP_RANGE",
  "W_EXPR_LERP_RANGE",
  "W_EXPR_DIV_ZERO",
  // 描画診断警告
  "W_EMPTY",
  "W_CLIPPED",
  "W_SEMI_ALPHA",
  "W_ORPHAN_PIXEL",
  "W_DOUBLE_OUTLINE",
  "W_TILE_SEAM",
  "W_LOOP_SEAM",
  // HD-2D 4ch 監査警告
  "W_HD2D_EMISSIVE_FLOOD",
  "W_HD2D_EMISSIVE_LEAK",
  // 静的リント
  "L_LOOP_NON_PERIODIC",
  "L_PARAM_NO_RANGE",
  "L_DISABLED_NODE",
  "L_HARDCODED_COLORS",
  "L_EMPTY_VARIANT",
  "L_UNKNOWN_VARIANT_PARAM",
  "L_HIGH_NODE_COUNT",
  "L_LAYER_OCCLUDED",
  // 職人批評
  "C_PIXEL_CRAWL",
  "C_VOLUME_SWING",
  "C_MOTION_JITTER",
  "C_EDGE_LEGIBILITY",
  "C_MICRO_NOISE",
  "C_RAMP_ORDER",
  "C_RAMP_MUDDY",
  "C_RAMP_FLAT",
  "C_RAMP_HUESHIFT_TIP",
  "C_ORPHAN_PIXEL",
  "C_HD2D_FLAT_NORMAL",
]);
const GROUP_KEYS = new Set(["label", "color", "nodes", "collapsed"]);
const PARALLAX_KEYS = new Set(["node", "name", "speed"]);
const RIG_BONE_KEYS = new Set(["parent", "offset", "angle", "pivot", "ik", "spring"]);
const RIG_IK_KEYS = new Set(["target", "len1", "len2", "bend"]);
const RIG_SPRING_KEYS = new Set(["stiffness", "damping"]);
const SLOT_OBJ_KEYS = new Set(["node", "z"]);
const SOCKET_KEYS = new Set(["bone", "pos", "offset", "angle"]);
const HITBOX_KEYS = new Set(["kind", "node", "pad", "rect", "visible"]);
const HITBOX_KINDS = new Set<HitboxKind>(["hitbox", "hurtbox", "collider"]);
const EVENT_KEYS = new Set(["frame", "name", "socket", "params"]);
const VOXEL_KINDS = new Set<VoxelPrimitiveKind>(["box", "sphere", "cylinder", "cone", "pyramid"]);
const VOXEL_PATTERNS = new Set<VoxelPatternKind>(["none", "panel", "rivets", "stripes", "checker", "brick", "vent"]);
const VOXEL_SHAPE_KEYS = new Set(["kind", "pos", "size", "rot", "ramp", "color", "emissive", "specular", "subtract", "pattern", "patternScale"]);
const SDF_KINDS = new Set<SdfPrimitiveKind>(["circle", "box", "roundedBox", "capsule", "polygon", "ring", "star", "crescent"]);
const SDF_OPS = new Set<SdfOp>(["union", "smoothUnion", "subtract", "smoothSubtract", "intersect"]);
const SDF_SHAPE_KEYS = new Set(["kind", "op", "smoothK", "pos", "to", "size", "r", "r2", "angle", "points", "spikes", "cutOffset", "onion", "ramp"]);
const CLIP_KEYS = new Set(["description", "frames", "fps", "frameDurations", "loop", "anchor", "params", "motion", "events"]);
const CANVAS_KEYS = new Set(["size", "frames", "fps", "frameDurations", "loop", "tile", "anchor", "allowSemiAlpha", "allowEdges", "allowBottomEdge"]);
const PARAM_LONG_KEYS = new Set(["type", "value", "min", "max", "label"]);
const PARAM_TYPES: readonly ParamType[] = ["int", "number", "bool", "vec2", "color"];
const LAYER_MODES = new Set<LayerBlendMode>(LAYER_BLEND_MODES);
const LAYER_DITHER_MODES = new Set<LayerDitherMode>([
  "none",
  "bayer2",
  "bayer4",
  "checker",
  "blueNoise",
  "hatch45",
  "hatch135",
  "crosshatch",
  "halftone",
  "scanline",
]);

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function frameTime(frame: number, frames: number, loop: boolean): number {
  if (frames <= 1) return 0;
  return loop ? frame / frames : frame / (frames - 1);
}

export function evalVarsForFrame(
  canvas: CompiledCanvas,
  paramMap: ReadonlyMap<string, number | boolean | Vec2 | Rgba>,
  palette: CompiledPalette,
  vars: ReadonlyMap<string, CompiledVarDef>,
  varOrder: readonly string[],
  frame: number,
  direction?: Direction4,
): EvalContext {
  const varValues = new Map<string, number>();
  const ctx: EvalContext = {
    t: frameTime(frame, canvas.frames, canvas.loop),
    frame,
    frames: canvas.frames,
    w: canvas.width,
    h: canvas.height,
    ...(direction ? { direction } : {}),
    params: paramMap,
    vars: varValues,
    palette,
  };
  for (const name of varOrder) {
    const def = vars.get(name);
    if (def) varValues.set(name, def.eval(ctx));
  }
  return ctx;
}

function parseOverrideValue(type: ParamType, raw: string): number | boolean | Vec2 | Rgba | null {
  if (type === "int") {
    const n = Number(raw);
    return Number.isInteger(n) ? n : null;
  }
  if (type === "number") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  if (type === "bool") {
    if (raw === "true") return true;
    if (raw === "false") return false;
    return null;
  }
  if (type === "color") {
    return parseHexColor(raw);
  }
  if (type === "vec2") {
    const cleaned = raw.trim().replace(/^\[/, "").replace(/\]$/, "");
    const parts = cleaned.split(",").map((s) => Number(s.trim()));
    if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      return [parts[0]!, parts[1]!];
    }
    return null;
  }
  return null;
}

export function compileGraphText(text: string, options?: CompileOptions): CompileResult {
  const parsed = parseJson(text);
  const issues: Issue[] = [...parsed.issues];
  if (parsed.value === undefined) {
    return { issues };
  }
  return compileGraphValue(parsed.value, issues, options);
}

export function compileGraphValue(rootVal: JsonValue, existingIssues: Issue[] = [], options?: CompileOptions): CompileResult {
  const issues: Issue[] = [...existingIssues];

  const error = (code: string, path: string, message: string, hint?: string) => {
    issues.push({ severity: "error", code, path, message, ...(hint ? { hint } : {}) });
  };
  const warn = (code: string, path: string, message: string, hint?: string) => {
    issues.push({ severity: "warning", code, path, message, ...(hint ? { hint } : {}) });
  };

  if (!isObj(rootVal)) {
    error("E_SCHEMA", "", "グラフファイルの最上位は JSON オブジェクトである必要があります。", '{ "version": 1, "canvas": ..., "nodes": ... } の形で書く。');
    return { issues };
  }

  // Phase 12: トップレベル extends の解決（親グラフをマージしてから全体検証する）
  const ownRootObj = rootVal;
  const { merged: resolvedRoot, extendsChain } = resolveExtends(rootVal, options, error);
  rootVal = resolvedRoot;

  // 継承時に子グラフが明示定義していない親由来キーは未使用警告から除外する
  const ownParamKeys = isObj(ownRootObj.params) ? new Set(Object.keys(ownRootObj.params)) : new Set<string>();
  const ownVarKeys = isObj(ownRootObj.vars) ? new Set(Object.keys(ownRootObj.vars)) : new Set<string>();
  const ownPaletteKeys = isObj(ownRootObj.palette) ? new Set(Object.keys(ownRootObj.palette)) : new Set<string>();

  for (const key of Object.keys(rootVal)) {
    if (!TOP_KEYS.has(key)) {
      const cand = suggest(key, TOP_KEYS);
      error(
        "E_UNKNOWN_KEY",
        key,
        `トップレベルに未知のキー "${key}" があります。`,
        cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...TOP_KEYS].join(", ")}`,
      );
    }
  }

  if (rootVal.version === undefined) {
    error("E_SCHEMA", "version", '必須キー "version" がありません。', '"version": 1 を足す。');
  } else if (rootVal.version !== 1) {
    error("E_SCHEMA", "version", `対応していないバージョン ${JSON.stringify(rootVal.version)} です。`, '"version": 1 にする。');
  }

  let description: string | undefined;
  if (rootVal.description !== undefined) {
    if (typeof rootVal.description !== "string") {
      error("E_TYPE", "description", '"description" は文字列で書きます。', '例: "description": "16x16 の鉄の剣"');
    } else {
      description = rootVal.description;
    }
  }

  // Phase 39: トップレベル lintIgnore（警告・リント・批評コードのグラフ単位抑制、E_* は抑制不可）
  let lintIgnore: string[] | undefined;
  const lintIgnoreSet = new Set<string>();
  if (rootVal.lintIgnore !== undefined) {
    if (!Array.isArray(rootVal.lintIgnore)) {
      error("E_TYPE", "lintIgnore", '"lintIgnore" は警告・リントコード文字列の配列で書きます。', '例: "lintIgnore": ["W_CLIPPED"]');
    } else {
      const list: string[] = [];
      for (let i = 0; i < rootVal.lintIgnore.length; i++) {
        const rawCode = rootVal.lintIgnore[i];
        const iPath = `lintIgnore[${i}]`;
        if (typeof rawCode !== "string" || rawCode.trim() === "") {
          error("E_TYPE", iPath, "lintIgnore の各要素は非空の文字列コードで書きます。", '例: "W_CLIPPED", "L_PARAM_NO_RANGE"');
          continue;
        }
        const code = rawCode.trim();
        if (code.startsWith("E_")) {
          error("E_TYPE", iPath, `エラーコード "${code}" は lintIgnore で抑制できません。`, "抑制できるのは W_* / L_* / C_* の警告・リント・批評コードのみです。");
          continue;
        }
        if (!SUPPRESSIBLE_LINT_CODES.has(code)) {
          const cand = suggest(code, SUPPRESSIBLE_LINT_CODES);
          error(
            "E_TYPE",
            iPath,
            `lintIgnore に未知の警告・リントコード "${code}" が指定されています。`,
            cand ? `"${cand}" の打ち間違いですか？` : `主な指定可能コード: W_CLIPPED, W_ORPHAN_PIXEL, W_EXPR_CLAMP_ORDER, L_LAYER_OCCLUDED, W_HD2D_EMISSIVE_FLOOD`,
          );
          continue;
        }
        if (!lintIgnoreSet.has(code)) {
          lintIgnoreSet.add(code);
          list.push(code);
        }
      }
      if (list.length > 0) lintIgnore = list;
    }
  }

  // Phase 7: style (プロジェクト共通スタイル pxgraph.style.json) & look
  let stylePath: string | undefined;
  let parsedStyle: ParsedStyleFile | undefined;
  if (rootVal.style !== undefined) {
    if (typeof rootVal.style !== "string" || rootVal.style.trim() === "") {
      error("E_STYLE", "style", '"style" はスタイル JSON ファイルへの相対パス（文字列）で書きます。', '例: "style": "./pxgraph.style.json"');
    } else {
      stylePath = rootVal.style.trim();
    }
  }
  const effectiveStylePath = options?.styleOverride ?? stylePath;
  if (effectiveStylePath) {
    if (options?.loadStyle) {
      const loaded = options.loadStyle(effectiveStylePath);
      if (typeof loaded !== "string") {
        error("E_STYLE", "style", `スタイル "${effectiveStylePath}" を読み込めません: ${loaded.error}`, "スタイルファイルのパスが存在するか確認する。");
      } else {
        const res = parseStyleText(loaded);
        if (res.error || !res.style) {
          error("E_STYLE", "style", `スタイル "${effectiveStylePath}" の解析に失敗しました: ${res.error ?? "不明なエラー"}`, res.hint);
        } else {
          parsedStyle = res.style;
        }
      }
    }
  }

  let graphLook: LookPreset | undefined;
  if (rootVal.look !== undefined) {
    if (!isLookPreset(rootVal.look)) {
      error("E_TYPE", "look", `look の値 ${JSON.stringify(rootVal.look)} は未対応です。`, `指定可能: ${VALID_LOOK_PRESETS.join(", ")}`);
    } else {
      graphLook = rootVal.look;
    }
  }
  const effectiveLook: LookPreset | undefined = options?.lookOverride ?? graphLook ?? parsedStyle?.look;

  // Phase 12: トップレベル motion（共通モーションプリセット）
  let topMotion: CompiledMotionSpec | undefined;
  if (rootVal.motion !== undefined) {
    topMotion = parseMotionSpec(rootVal.motion, "motion", error);
  }

  // Phase 14: トップレベル directions（4 方向 RPG キャラクター向き宣言）
  let directions: Direction4[] | undefined;
  if (rootVal.directions !== undefined) {
    if (!Array.isArray(rootVal.directions) || rootVal.directions.length === 0) {
      error("E_DIRECTION", "directions", '"directions" は ["down", "right", "up", "left"] のような非空配列で書きます。');
    } else {
      const seen = new Set<Direction4>();
      const list: Direction4[] = [];
      for (let i = 0; i < rootVal.directions.length; i++) {
        const d = rootVal.directions[i];
        if (!isDirection4(d)) {
          error(
            "E_DIRECTION",
            `directions[${i}]`,
            `未知の向き ${JSON.stringify(d)} です。`,
            `指定可能: ${VALID_DIRECTIONS.join(", ")}`,
          );
        } else if (!seen.has(d)) {
          seen.add(d);
          list.push(d);
        }
      }
      if (list.length > 0) directions = list;
    }
  }
  let activeDirection: Direction4 | undefined = options?.direction ?? directions?.[0];
  if (options?.direction !== undefined && !isDirection4(options.direction)) {
    error(
      "E_DIRECTION",
      "--direction",
      `未対応の向き "${String(options.direction)}" です。`,
      `指定可能: ${VALID_DIRECTIONS.join(", ")}`,
    );
    activeDirection = directions?.[0];
  }

  // Phase 15: トップレベル locales（多言語 UI ローカライズ辞書）
  const locales = new Map<string, Map<string, string>>();
  if (rootVal.locales !== undefined) {
    if (!isObj(rootVal.locales)) {
      error("E_LOCALE", "locales", '"locales" は { "ja": { "title": "..." }, "en": { "title": "..." } } のオブジェクトで書きます。');
    } else {
      for (const [lang, rawDict] of Object.entries(rootVal.locales)) {
        const lPath = `locales.${lang}`;
        if (!isObj(rawDict)) {
          error("E_LOCALE", lPath, `ロケール "${lang}" は { "キー": "文字列" } のオブジェクトで書きます。`);
          continue;
        }
        const dict = new Map<string, string>();
        for (const [k, v] of Object.entries(rawDict)) {
          if (typeof v !== "string") {
            error("E_LOCALE", `${lPath}.${k}`, `ロケール値 "${lang}.${k}" は文字列で指定してください。`);
            continue;
          }
          dict.set(k, v);
        }
        locales.set(lang, dict);
      }
    }
  }
  const localeKeys = [...locales.keys()];
  let activeLocale: string | undefined = options?.locale ?? localeKeys[0];
  if (options?.locale !== undefined && !locales.has(options.locale) && !options.localeStrings) {
    const cand = suggest(options.locale, localeKeys);
    error(
      "E_LOCALE",
      "--locale",
      `未定義のロケール "${options.locale}" が指定されました。`,
      cand
        ? `"${cand}" の打ち間違いですか？`
        : localeKeys.length > 0
          ? `利用可能ロケール: ${localeKeys.join(", ")}`
          : 'グラフのトップレベルに "locales": { "ja": {...}, "en": {...} } を定義するか --locale-file を指定する。',
    );
    activeLocale = localeKeys[0];
  }
  const activeLocaleMap = new Map<string, string>();
  if (activeLocale && locales.has(activeLocale)) {
    for (const [k, v] of locales.get(activeLocale)!) {
      activeLocaleMap.set(k, v);
    }
  }
  if (options?.localeStrings) {
    for (const [k, v] of Object.entries(options.localeStrings)) {
      activeLocaleMap.set(k, v);
    }
  }

  // canvas
  let canvas: CompiledCanvas = {
    width: 16,
    height: 16,
    frames: 1,
    fps: 8,
    loop: false,
    tile: false,
    anchor: [8, 15],
    allowSemiAlpha: false,
  };
  if (rootVal.canvas === undefined) {
    error("E_SCHEMA", "canvas", '必須キー "canvas" がありません。', '"canvas": { "size": [16, 16] } を追加する。');
  } else if (!isObj(rootVal.canvas)) {
    error("E_CANVAS", "canvas", '"canvas" はオブジェクトで書きます。', '"canvas": { "size": [16, 16] } のように書く。');
  } else {
    const c = rootVal.canvas;
    for (const k of Object.keys(c)) {
      if (!CANVAS_KEYS.has(k)) {
        const cand = suggest(k, CANVAS_KEYS);
        error("E_UNKNOWN_KEY", `canvas.${k}`, `canvas に未知のキー "${k}" があります。`, cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...CANVAS_KEYS].join(", ")}`);
      }
    }
    let width = 16;
    let height = 16;
    if (c.size === undefined) {
      error("E_CANVAS", "canvas.size", '必須キー "canvas.size" がありません。', '"size": [16, 16] のように [幅, 高さ] を指定する。');
    } else if (
      !Array.isArray(c.size) ||
      c.size.length !== 2 ||
      typeof c.size[0] !== "number" ||
      typeof c.size[1] !== "number" ||
      !Number.isInteger(c.size[0]) ||
      !Number.isInteger(c.size[1]) ||
      c.size[0] < 1 ||
      c.size[0] > 512 ||
      c.size[1] < 1 ||
      c.size[1] > 512
    ) {
      error("E_CANVAS", "canvas.size", '"canvas.size" は 1〜512 の整数 2 個 [幅, 高さ] で書きます。', '例: "size": [16, 16] または [32, 32]');
    } else {
      width = c.size[0];
      height = c.size[1];
    }

    let frames = 1;
    if (c.frames !== undefined) {
      if (typeof c.frames !== "number" || !Number.isInteger(c.frames) || c.frames < 1 || c.frames > 128) {
        error("E_CANVAS", "canvas.frames", '"canvas.frames" は 1〜128 の整数で書きます。', '例: "frames": 6');
      } else {
        frames = c.frames;
      }
    }

    let fps = 8;
    if (c.fps !== undefined) {
      if (typeof c.fps !== "number" || !Number.isFinite(c.fps) || c.fps < 1 || c.fps > 60) {
        error("E_CANVAS", "canvas.fps", '"canvas.fps" は 1〜60 の数値で書きます。', '例: "fps": 8');
      } else {
        fps = c.fps;
      }
    }

    let loop = false;
    if (c.loop !== undefined) {
      if (typeof c.loop !== "boolean") {
        error("E_CANVAS", "canvas.loop", '"canvas.loop" は真偽値（true / false）で書きます。', '"loop": true または false にする。');
      } else {
        loop = c.loop;
      }
    }

    let tile = false;
    if (c.tile !== undefined) {
      if (typeof c.tile !== "boolean") {
        error("E_CANVAS", "canvas.tile", '"canvas.tile" は真偽値（true / false）で書きます。', '"tile": true または false にする。');
      } else {
        tile = c.tile;
      }
    }

    let allowSemiAlpha = false;
    if (c.allowSemiAlpha !== undefined) {
      if (typeof c.allowSemiAlpha !== "boolean") {
        error("E_CANVAS", "canvas.allowSemiAlpha", '"canvas.allowSemiAlpha" は真偽値（true / false）で書きます。');
      } else {
        allowSemiAlpha = c.allowSemiAlpha;
      }
    }

    const allowEdgeSet = new Set<CanvasEdge>();
    if (c.allowEdges !== undefined) {
      if (!Array.isArray(c.allowEdges)) {
        error("E_CANVAS", "canvas.allowEdges", '"canvas.allowEdges" は ["bottom"] のような端名配列で書きます。', `指定可能: ${VALID_CANVAS_EDGES.join(", ")}`);
      } else {
        for (let ei = 0; ei < c.allowEdges.length; ei++) {
          const rawE = c.allowEdges[ei];
          if (typeof rawE !== "string" || !CANVAS_EDGE_SET.has(rawE)) {
            const cand = typeof rawE === "string" ? suggest(rawE, CANVAS_EDGE_SET) : null;
            error(
              "E_CANVAS",
              `canvas.allowEdges[${ei}]`,
              `canvas.allowEdges に未知の端名 ${JSON.stringify(rawE)} があります。`,
              cand ? `"${cand}" の打ち間違いですか？` : `指定可能: ${VALID_CANVAS_EDGES.join(", ")}`,
            );
          } else {
            allowEdgeSet.add(rawE as CanvasEdge);
          }
        }
      }
    }
    if (c.allowBottomEdge !== undefined) {
      if (typeof c.allowBottomEdge !== "boolean") {
        error("E_CANVAS", "canvas.allowBottomEdge", '"canvas.allowBottomEdge" は真偽値（true / false）で書きます。');
      } else if (c.allowBottomEdge) {
        allowEdgeSet.add("bottom");
      } else {
        allowEdgeSet.delete("bottom");
      }
    }
    const allowEdges = allowEdgeSet.size > 0 ? VALID_CANVAS_EDGES.filter((e) => allowEdgeSet.has(e)) : undefined;

    let anchor: Vec2 = [Math.floor(width / 2), height - 1];
    if (c.anchor !== undefined) {
      if (
        !Array.isArray(c.anchor) ||
        c.anchor.length !== 2 ||
        typeof c.anchor[0] !== "number" ||
        typeof c.anchor[1] !== "number" ||
        !Number.isFinite(c.anchor[0]) ||
        !Number.isFinite(c.anchor[1])
      ) {
        error("E_CANVAS", "canvas.anchor", '"canvas.anchor" は [x, y] の数値配列で書きます。', '例: "anchor": [12, 22]');
      } else {
        anchor = [c.anchor[0], c.anchor[1]];
      }
    }

    let frameDurations: number[] | undefined;
    if (c.frameDurations !== undefined) {
      if (!Array.isArray(c.frameDurations) || c.frameDurations.length !== frames) {
        error(
          "E_CANVAS",
          "canvas.frameDurations",
          `"canvas.frameDurations" は frames (${frames}) と同じ長さの正の整数配列（ms）で書きます。`,
          `例: "frameDurations": [${Array.from({ length: Math.min(frames, 4) }, () => 100).join(", ")}${frames > 4 ? ", ..." : ""}]`,
        );
      } else {
        const parsedDurs: number[] = [];
        let ok = true;
        for (let fi = 0; fi < c.frameDurations.length; fi++) {
          const d = c.frameDurations[fi];
          if (typeof d !== "number" || !Number.isInteger(d) || d < 10 || d > 60000) {
            error("E_CANVAS", `canvas.frameDurations[${fi}]`, `frameDurations[${fi}] は 10〜60000 の整数（ms）で書きます。`);
            ok = false;
          } else {
            parsedDurs.push(d);
          }
        }
        if (ok) frameDurations = parsedDurs;
      }
    }

    if (width * frames > 4096 && Math.ceil(Math.sqrt(frames)) * Math.max(width, height) > 4096) {
      error("E_CANVAS", "canvas", `サイズ ${width}×${height}、${frames} フレームはスプライトシート上限（4096px）を超えます。`, "サイズまたはフレーム数を減らす。");
    }

    canvas = {
      width,
      height,
      frames,
      fps,
      ...(frameDurations ? { frameDurations } : {}),
      loop,
      tile,
      anchor,
      allowSemiAlpha,
      ...(allowEdges ? { allowEdges } : {}),
    };
  }

  // params（共有スタイル style.params をベースにし、グラフ固有 params で上書き）
  const params = new Map<string, CompiledParamDef>();
  const paramValues = new Map<string, number | boolean | Vec2 | Rgba>();
  const styleProvidedParams = new Set<string>();
  let mergedRawParams: JsonObject | undefined;
  if (parsedStyle && Object.keys(parsedStyle.params).length > 0) {
    mergedRawParams = { ...parsedStyle.params };
    for (const k of Object.keys(parsedStyle.params)) styleProvidedParams.add(k);
  }
  if (rootVal.params !== undefined) {
    if (!isObj(rootVal.params)) {
      error("E_PARAM", "params", '"params" はオブジェクトで書きます。', '例: "params": { "size": 8 }');
    } else {
      mergedRawParams = { ...(mergedRawParams ?? {}), ...rootVal.params };
      for (const k of Object.keys(rootVal.params)) styleProvidedParams.delete(k);
    }
  }
  if (mergedRawParams !== undefined) {
    if (true) {
      for (const [name, raw] of Object.entries(mergedRawParams)) {
        const path = `params.${name}`;
        if (!IDENT_RE.test(name)) {
          error("E_PARAM", path, `パラメータ名 "${name}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの名前にする（例: bladeLen）。");
          continue;
        }
        let type: ParamType | undefined;
        let value: number | boolean | Vec2 | Rgba | undefined;
        let min: number | undefined;
        let max: number | undefined;
        let label: string | undefined;
        let rawVal: JsonValue = raw;

        if (isObj(raw)) {
          for (const k of Object.keys(raw)) {
            if (!PARAM_LONG_KEYS.has(k)) {
              const cand = suggest(k, PARAM_LONG_KEYS);
              error("E_UNKNOWN_KEY", `${path}.${k}`, `params.${name} に未知のキー "${k}" があります。`, cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...PARAM_LONG_KEYS].join(", ")}`);
            }
          }
          if (typeof raw.type !== "string" || !(PARAM_TYPES as readonly string[]).includes(raw.type)) {
            error("E_PARAM", `${path}.type`, `params.${name}.type が不正です。`, `type は ${PARAM_TYPES.join(" / ")} のいずれかにする。`);
            continue;
          }
          type = raw.type as ParamType;
          rawVal = raw.value ?? null;
          if (raw.value === undefined) {
            error("E_PARAM", `${path}.value`, `params.${name} に必須キー "value" がありません。`, '"value" に既定値を書く。');
            continue;
          }
          if (raw.min !== undefined) {
            if (typeof raw.min !== "number" || !Number.isFinite(raw.min)) {
              error("E_PARAM", `${path}.min`, "min は数値で書きます。");
            } else {
              min = raw.min;
            }
          }
          if (raw.max !== undefined) {
            if (typeof raw.max !== "number" || !Number.isFinite(raw.max)) {
              error("E_PARAM", `${path}.max`, "max は数値で書きます。");
            } else {
              max = raw.max;
            }
          }
          if (min !== undefined && max !== undefined && min > max) {
            error("E_PARAM", path, `min (${min}) が max (${max}) より大きいです。`, "min <= max になるように直す。");
          }
          if (raw.label !== undefined) {
            if (typeof raw.label !== "string") error("E_PARAM", `${path}.label`, "label は文字列で書きます。");
            else label = raw.label;
          }
          value = parseParamLiteral(type, raw.value, `${path}.value`, error);
        } else {
          if (typeof raw === "number" && Number.isFinite(raw)) {
            type = Number.isInteger(raw) ? "int" : "number";
            value = raw;
          } else if (typeof raw === "boolean") {
            type = "bool";
            value = raw;
          } else if (typeof raw === "string") {
            const c = parseHexColor(raw);
            if (!c) {
              error("E_PARAM", path, `色文字列 "${raw}" の形式が不正です。`, "#rgb、#rgba、#rrggbb、#rrggbbaa のいずれかで書く。");
              continue;
            }
            type = "color";
            value = c;
          } else if (Array.isArray(raw) && raw.length === 2 && typeof raw[0] === "number" && typeof raw[1] === "number") {
            type = "vec2";
            value = [raw[0], raw[1]];
          } else {
            error("E_PARAM", path, `params.${name} の値の型を判別できません。`, "数値・真偽値・#色・[x, y] または { type, value } で書く。");
            continue;
          }
        }

        if (type && value !== undefined) {
          if ((type === "int" || type === "number") && typeof value === "number") {
            if (min !== undefined && value < min) {
              warn("W_RANGE", path, `既定値 ${value} が min (${min}) より小さいです。`, `value を ${min} 以上にするか min を下げる。`);
            }
            if (max !== undefined && value > max) {
              warn("W_RANGE", path, `既定値 ${value} が max (${max}) より大きいです。`, `value を ${max} 以下にするか max を上げる。`);
            }
          }
          params.set(name, { name, type, value, rawValue: rawVal, min, max, label });
          paramValues.set(name, value);
        }
      }
    }
  }

  // Phase 3: variants の検証・収集
  const variants = new Map<string, CompiledVariantDef>();
  const variantParsedParams = new Map<string, Map<string, number | boolean | Vec2 | Rgba>>();
  if (rootVal.variants !== undefined) {
    if (!isObj(rootVal.variants)) {
      error("E_VARIANT", "variants", '"variants" はオブジェクトで書きます。', '例: "variants": { "gold": { "bladeColor": "#f4c542" } }');
    } else {
      for (const [vName, rawV] of Object.entries(rootVal.variants)) {
        const vPath = `variants.${vName}`;
        if (!VARIANT_NAME_RE.test(vName)) {
          error("E_VARIANT", vPath, `バリアント名 "${vName}" は英数字と _ / - で書いてください。`);
          continue;
        }
        if (!isObj(rawV)) {
          error("E_VARIANT", vPath, `variants.${vName} は { "param名": 値 } のオブジェクトで書きます。`);
          continue;
        }
        const rawMap = new Map<string, JsonValue>();
        const parsedMap = new Map<string, number | boolean | Vec2 | Rgba>();
        for (const [pName, pVal] of Object.entries(rawV)) {
          const pDef = params.get(pName);
          if (!pDef) {
            const cand = suggest(pName, params.keys());
            error(
              "E_VARIANT",
              `${vPath}.${pName}`,
              `バリアント "${vName}" が未定義のパラメータ "${pName}" を指定しています。`,
              cand ? `"${cand}" の打ち間違いですか？` : `定義済み params: ${[...params.keys()].join(", ") || "(なし)"}`,
            );
            continue;
          }
          const lit = parseParamLiteral(pDef.type, pVal, `${vPath}.${pName}`, error);
          if (lit !== undefined) {
            rawMap.set(pName, pVal);
            parsedMap.set(pName, lit);
          }
        }
        variants.set(vName, { name: vName, params: rawMap });
        variantParsedParams.set(vName, parsedMap);
      }
    }
  }

  // Phase 3: clips の検証・収集
  const clips = new Map<string, CompiledClipDef>();
  const clipParsedParams = new Map<string, Map<string, number | boolean | Vec2 | Rgba>>();
  if (rootVal.clips !== undefined) {
    if (!isObj(rootVal.clips)) {
      error("E_CLIP", "clips", '"clips" はオブジェクトで書きます。', '例: "clips": { "idle": { "frames": 4, "fps": 6, "loop": true } }');
    } else {
      for (const [cName, rawC] of Object.entries(rootVal.clips)) {
        const cPath = `clips.${cName}`;
        if (!VARIANT_NAME_RE.test(cName)) {
          error("E_CLIP", cPath, `クリップ名 "${cName}" は英数字と _ / - で書いてください。`);
          continue;
        }
        if (!isObj(rawC)) {
          error("E_CLIP", cPath, `clips.${cName} はオブジェクトで書きます。`);
          continue;
        }
        for (const k of Object.keys(rawC)) {
          if (!CLIP_KEYS.has(k)) {
            const cand = suggest(k, CLIP_KEYS);
            error("E_UNKNOWN_KEY", `${cPath}.${k}`, `clips.${cName} に未知のキー "${k}" があります。`, cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...CLIP_KEYS].join(", ")}`);
          }
        }
        let cFrames = canvas.frames;
        if (rawC.frames !== undefined) {
          if (typeof rawC.frames !== "number" || !Number.isInteger(rawC.frames) || rawC.frames < 1 || rawC.frames > 128) {
            error("E_CLIP", `${cPath}.frames`, "clips.*.frames は 1〜128 の整数で書きます。");
          } else cFrames = rawC.frames;
        }
        let cFps = canvas.fps;
        if (rawC.fps !== undefined) {
          if (typeof rawC.fps !== "number" || !Number.isFinite(rawC.fps) || rawC.fps < 1 || rawC.fps > 60) {
            error("E_CLIP", `${cPath}.fps`, "clips.*.fps は 1〜60 の数値で書きます。");
          } else cFps = rawC.fps;
        }
        let cFrameDurations: number[] | undefined;
        if (rawC.frameDurations !== undefined) {
          if (!Array.isArray(rawC.frameDurations) || rawC.frameDurations.length !== cFrames) {
            error(
              "E_CLIP",
              `${cPath}.frameDurations`,
              `clips.${cName}.frameDurations はフレーム数 (${cFrames}) と同じ長さの正の整数配列（ms）で書きます。`,
            );
          } else {
            const parsedDurs: number[] = [];
            let ok = true;
            for (let fi = 0; fi < rawC.frameDurations.length; fi++) {
              const d = rawC.frameDurations[fi];
              if (typeof d !== "number" || !Number.isInteger(d) || d < 10 || d > 60000) {
                error("E_CLIP", `${cPath}.frameDurations[${fi}]`, `frameDurations[${fi}] は 10〜60000 の整数（ms）で書きます。`);
                ok = false;
              } else {
                parsedDurs.push(d);
              }
            }
            if (ok) cFrameDurations = parsedDurs;
          }
        }
        let cLoop = canvas.loop;
        if (rawC.loop !== undefined) {
          if (typeof rawC.loop !== "boolean") {
            error("E_CLIP", `${cPath}.loop`, "clips.*.loop は真偽値で書きます。");
          } else cLoop = rawC.loop;
        }
        let cAnchor: Vec2 | undefined;
        if (rawC.anchor !== undefined) {
          if (
            !Array.isArray(rawC.anchor) ||
            rawC.anchor.length !== 2 ||
            typeof rawC.anchor[0] !== "number" ||
            typeof rawC.anchor[1] !== "number"
          ) {
            error("E_CLIP", `${cPath}.anchor`, "clips.*.anchor は [x, y] で書きます。");
          } else cAnchor = [rawC.anchor[0], rawC.anchor[1]];
        }
        const cDesc = typeof rawC.description === "string" ? rawC.description : undefined;
        let cMotion: CompiledMotionSpec | undefined;
        if (rawC.motion !== undefined) {
          cMotion = parseMotionSpec(rawC.motion, `${cPath}.motion`, error);
        }
        let cEvents: CompiledEventDef[] | undefined;
        if (rawC.events !== undefined) {
          cEvents = parseEventsList(rawC.events, `${cPath}.events`, cFrames, error);
        }
        const rawMap = new Map<string, JsonValue>();
        const parsedMap = new Map<string, number | boolean | Vec2 | Rgba>();
        if (rawC.params !== undefined) {
          if (!isObj(rawC.params)) {
            error("E_CLIP", `${cPath}.params`, "clips.*.params はオブジェクトで書きます。");
          } else {
            for (const [pName, pVal] of Object.entries(rawC.params)) {
              const pDef = params.get(pName);
              if (!pDef) {
                const cand = suggest(pName, params.keys());
                error(
                  "E_CLIP",
                  `${cPath}.params.${pName}`,
                  `クリップ "${cName}" が未定義のパラメータ "${pName}" を指定しています。`,
                  cand ? `"${cand}" の打ち間違いですか？` : `定義済み params: ${[...params.keys()].join(", ") || "(なし)"}`,
                );
                continue;
              }
              const lit = parseParamLiteral(pDef.type, pVal, `${cPath}.params.${pName}`, error);
              if (lit !== undefined) {
                rawMap.set(pName, pVal);
                parsedMap.set(pName, lit);
              }
            }
          }
        }
        clips.set(cName, {
          name: cName,
          ...(cDesc ? { description: cDesc } : {}),
          frames: cFrames,
          fps: cFps,
          ...(cFrameDurations ? { frameDurations: cFrameDurations } : {}),
          loop: cLoop,
          ...(cAnchor ? { anchor: cAnchor } : {}),
          ...(cMotion ? { motion: cMotion } : {}),
          ...(cEvents ? { events: cEvents } : {}),
          params: rawMap,
        });
        clipParsedParams.set(cName, parsedMap);
      }
    }
  }

  // Phase 14: トップレベル events（アニメーションフレームイベント）
  const topEvents: CompiledEventDef[] =
    rootVal.events !== undefined ? parseEventsList(rootVal.events, "events", canvas.frames, error) : [];

  // 優先順: --set > --variant > --clip > params 既定値
  let activeClip: string | undefined;
  let activeClipMotion: CompiledMotionSpec | undefined;
  let activeClipEvents: readonly CompiledEventDef[] | undefined;
  if (options?.clip !== undefined) {
    const clipDef = clips.get(options.clip);
    if (!clipDef) {
      const cand = suggest(options.clip, clips.keys());
      error(
        "E_CLIP",
        `--clip ${options.clip}`,
        `クリップ "${options.clip}" はグラフに定義されていません。`,
        cand ? `"${cand}" の打ち間違いですか？` : `定義済み clips: ${[...clips.keys()].join(", ") || "(なし)"}`,
      );
    } else {
      activeClip = clipDef.name;
      activeClipMotion = clipDef.motion;
      activeClipEvents = clipDef.events;
      const nextFrameDurations =
        clipDef.frameDurations ??
        (canvas.frameDurations && canvas.frameDurations.length === clipDef.frames ? canvas.frameDurations : undefined);
      canvas = {
        width: canvas.width,
        height: canvas.height,
        frames: clipDef.frames,
        fps: clipDef.fps,
        ...(nextFrameDurations ? { frameDurations: nextFrameDurations } : {}),
        loop: clipDef.loop,
        tile: canvas.tile,
        anchor: clipDef.anchor ?? canvas.anchor,
        allowSemiAlpha: canvas.allowSemiAlpha,
        ...(canvas.allowEdges ? { allowEdges: canvas.allowEdges } : {}),
      };
      const cp = clipParsedParams.get(clipDef.name);
      if (cp) {
        for (const [k, v] of cp) paramValues.set(k, v);
      }
    }
  }
  const rawActiveMotion: CompiledMotionSpec | undefined = activeClipMotion ?? topMotion;
  const activeMotion: CompiledMotionSpec | undefined =
    rawActiveMotion && activeDirection
      ? {
          ...rawActiveMotion,
          facing:
            activeDirection === "down"
              ? "down"
              : activeDirection === "up"
                ? "up"
                : activeDirection === "left"
                  ? "left"
                  : "side",
        }
      : rawActiveMotion;
  const activeEvents: readonly CompiledEventDef[] = activeClipEvents ?? topEvents;
  const hasAnyMotion = activeMotion !== undefined || [...clips.values()].some((c) => c.motion !== undefined);

  let activeVariant: string | undefined;
  if (options?.variant !== undefined) {
    const vDef = variants.get(options.variant);
    if (!vDef) {
      const cand = suggest(options.variant, variants.keys());
      error(
        "E_VARIANT",
        `--variant ${options.variant}`,
        `バリアント "${options.variant}" はグラフに定義されていません。`,
        cand ? `"${cand}" の打ち間違いですか？` : `定義済み variants: ${[...variants.keys()].join(", ") || "(なし)"}`,
      );
    } else {
      activeVariant = vDef.name;
      const vp = variantParsedParams.get(vDef.name);
      if (vp) {
        for (const [k, v] of vp) paramValues.set(k, v);
      }
    }
  }

  // CLI --set の上書き適用
  if (options?.overrides) {
    for (const [name, strVal] of options.overrides) {
      const def = params.get(name);
      if (!def) {
        const cand = suggest(name, params.keys());
        error(
          "E_PARAM",
          `--set ${name}`,
          `上書きしようとしたパラメータ "${name}" はグラフに定義されていません。`,
          cand ? `"${cand}" の打ち間違いですか？` : `定義済み params: ${[...params.keys()].join(", ") || "(なし)"}`,
        );
        continue;
      }
      const parsedVal = parseOverrideValue(def.type, strVal);
      if (parsedVal === null) {
        error("E_PARAM", `--set ${name}`, `"${strVal}" は ${def.type} 型の値として読めません。`, `${def.type} 型に合う形式で指定する。`);
        continue;
      }
      paramValues.set(name, parsedVal);
    }
  }

  const usedParams = new Set<string>();
  const usedVars = new Set<string>();
  const usedPalette = new Set<string>();

  // vars（フレーム評価の中間変数）を宣言順にコンパイル
  const vars = new Map<string, CompiledVarDef>();
  const varOrder: string[] = [];

  // Phase 12: 共通モーションが定義されているグラフでは $motion_* 組み込み変数を事前登録する
  if (hasAnyMotion) {
    for (const mKey of ["motion_phase", "motion_bob", "motion_stride", "motion_swing", "motion_cast"] as const) {
      vars.set(mKey, {
        name: mKey,
        eval: (ctx) => (activeMotion ? (evalMotionVars(activeMotion, ctx)[mKey] ?? 0) : mKey === "motion_phase" ? ctx.t : 0),
        usesTime: true,
      });
      varOrder.push(mKey);
    }
  }

  const paramOnlyLookup: ParamTypeLookup = {
    getParamType: (name) => params.get(name)?.type,
    allParamNames: () => params.keys(),
    reportWarning: warn,
  };

  if (rootVal.vars !== undefined) {
    if (!isObj(rootVal.vars)) {
      error("E_PARAM", "vars", '"vars" はオブジェクトで書きます。', '例: "vars": { "jumpY": "round(-$jump * sin(t * PI))" }');
    } else {
      for (const [name, raw] of Object.entries(rootVal.vars)) {
        const path = `vars.${name}`;
        if (!IDENT_RE.test(name)) {
          error("E_PARAM", path, `変数名 "${name}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの名前にする。");
          continue;
        }
        if (params.has(name)) {
          error("E_PARAM", path, `変数 "${name}" は params の名前と重複しています。`, "別の名前にする。");
          continue;
        }
        const varLookup: ParamTypeLookup = {
          getParamType: (n) => params.get(n)?.type,
          allParamNames: () => params.keys(),
          getVarInfo: (n) => {
            const v = vars.get(n);
            return v ? { usesTime: v.usesTime } : undefined;
          },
          allVarNames: () => vars.keys(),
          reportWarning: warn,
        };
        if (typeof raw === "number" && Number.isFinite(raw)) {
          vars.set(name, { name, eval: () => raw, usesTime: false });
          varOrder.push(name);
        } else if (typeof raw === "string") {
          try {
            const ce = compileNumExpr(raw, varLookup, true);
            emitExprWarnings(ce.warnings, path, varLookup);
            for (const p of ce.usedParams) {
              if (p.startsWith("var:")) usedVars.add(p.slice(4));
              else usedParams.add(p);
            }
            vars.set(name, { name, eval: ce.eval, usesTime: ce.usesTime });
            varOrder.push(name);
          } catch (e) {
            const ee = e instanceof ExprError ? e : new ExprError(String(e));
            error("E_EXPR", path, ee.message, ee.hint);
          }
        } else if (isObj(raw) && ("keys" in raw || "from" in raw)) {
          const fn = compileAnimated<number>(
            raw,
            path,
            true,
            (v, subPath, allowTime) => compileNumAtom(v, subPath, allowTime, varLookup, usedParams, usedVars, error),
            (a, b, u) => a + (b - a) * u,
            varLookup,
            usedParams,
            usedVars,
            error,
          );
          vars.set(name, { name, eval: fn, usesTime: true });
          varOrder.push(name);
        } else {
          error("E_TYPE", path, `vars.${name} は数値、式文字列、または tween / keys で書きます。`);
        }
      }
    }
  }

  // Phase 6 & 9: rig v2（親子ボーン階層＋回転継承＋2ボーン解析 IK＋バネ遅延追従）の検証・トポロジカルソート・$rig_<bone>_* 変数登録
  const rig = new Map<string, CompiledRigBone>();
  const rigOrder: string[] = [];
  if (rootVal.rig !== undefined) {
    if (!isObj(rootVal.rig)) {
      error("E_RIG", "rig", '"rig" はオブジェクトで書きます。', '例: "rig": { "root": { "offset": [0, "$bob"] }, "head": { "parent": "root", "offset": [0, -1], "angle": "sin(t*TAU)*6" } }');
    } else {
      const rawRigEntries = Object.entries(rootVal.rig);
      const boneNames = new Set(rawRigEntries.map(([k]) => k));
      const rawBones = new Map<string, CompiledRigBone>();
      const parentOf = new Map<string, string | undefined>();
      const rigLookup: ParamTypeLookup = {
        getParamType: (n) => params.get(n)?.type,
        allParamNames: () => params.keys(),
        getVarInfo: (n) => {
          const v = vars.get(n);
          return v ? { usesTime: v.usesTime } : undefined;
        },
        allVarNames: () => vars.keys(),
        reportWarning: warn,
      };

      for (const [bName, rawB] of rawRigEntries) {
        const bPath = `rig.${bName}`;
        if (!IDENT_RE.test(bName)) {
          error("E_RIG", bPath, `ボーン名 "${bName}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの名前にする。");
          continue;
        }
        if (!isObj(rawB)) {
          error("E_RIG", bPath, `rig.${bName} はオブジェクト（{ "parent"?: "...", "offset"?: [dx, dy], "angle"?: 0, "ik"?: ..., "spring"?: ... }）で書きます。`);
          continue;
        }
        for (const k of Object.keys(rawB)) {
          if (!RIG_BONE_KEYS.has(k)) {
            const cand = suggest(k, RIG_BONE_KEYS);
            error("E_UNKNOWN_KEY", `${bPath}.${k}`, `rig.${bName} に未知のキー "${k}" があります。`, cand ? `"${cand}" の打ち間違いですか？` : "使えるキー: parent, offset, angle, pivot, ik, spring");
          }
        }
        let parent: string | undefined;
        if (rawB.parent !== undefined) {
          if (typeof rawB.parent !== "string" || !boneNames.has(rawB.parent)) {
            const cand = typeof rawB.parent === "string" ? suggest(rawB.parent, boneNames) : null;
            error("E_RIG", `${bPath}.parent`, `親ボーン "${String(rawB.parent)}" が rig に存在しません。`, cand ? `"${cand}" の打ち間違いですか？` : `定義済みボーン: ${[...boneNames].join(", ")}`);
          } else {
            parent = rawB.parent;
          }
        }
        const offsetFn: ValueResolver<Vec2> =
          rawB.offset !== undefined
            ? compileVec2Value(rawB.offset, `${bPath}.offset`, true, rigLookup, usedParams, usedVars, error)
            : () => [0, 0];
        const angleFn: ValueResolver<number> =
          rawB.angle !== undefined
            ? compileAnimated<number>(
                rawB.angle,
                `${bPath}.angle`,
                true,
                (v, sp, at) => compileNumAtom(v, sp, at, rigLookup, usedParams, usedVars, error),
                (a, b, u) => a + (b - a) * u,
                rigLookup,
                usedParams,
                usedVars,
                error,
              )
            : () => 0;
        const pivotFn: ValueResolver<Vec2> | undefined =
          rawB.pivot !== undefined
            ? compileVec2Value(rawB.pivot, `${bPath}.pivot`, true, rigLookup, usedParams, usedVars, error)
            : undefined;

        let ik: CompiledRigIk | undefined;
        if (rawB.ik !== undefined) {
          if (!isObj(rawB.ik)) {
            error("E_RIG", `${bPath}.ik`, 'ik は { "target": [tx, ty], "len1": 6, "len2": 5, "bend"?: 1|-1 } で書きます。');
          } else {
            for (const k of Object.keys(rawB.ik)) {
              if (!RIG_IK_KEYS.has(k)) {
                error("E_UNKNOWN_KEY", `${bPath}.ik.${k}`, `ik に未知のキー "${k}" があります。`, "使えるキー: target, len1, len2, bend");
              }
            }
            if (rawB.ik.target === undefined || rawB.ik.len1 === undefined || rawB.ik.len2 === undefined) {
              error("E_RIG", `${bPath}.ik`, "ik には target / len1 / len2 が必須です。", '{ "target": [18, 16], "len1": 6, "len2": 5, "bend": 1 } のように書く。');
            } else {
              const targetFn = compileVec2Value(rawB.ik.target, `${bPath}.ik.target`, true, rigLookup, usedParams, usedVars, error);
              const len1Fn = compileNumAtom(rawB.ik.len1, `${bPath}.ik.len1`, true, rigLookup, usedParams, usedVars, error);
              const len2Fn = compileNumAtom(rawB.ik.len2, `${bPath}.ik.len2`, true, rigLookup, usedParams, usedVars, error);
              const bendFn =
                rawB.ik.bend !== undefined
                  ? compileNumAtom(rawB.ik.bend, `${bPath}.ik.bend`, true, rigLookup, usedParams, usedVars, error)
                  : () => 1;
              ik = { target: targetFn, len1: len1Fn, len2: len2Fn, bend: bendFn };
            }
          }
        }

        let spring: CompiledRigSpring | undefined;
        if (rawB.spring !== undefined) {
          if (!isObj(rawB.spring)) {
            error("E_RIG", `${bPath}.spring`, 'spring は { "stiffness": 0.35, "damping": 0.65 } で書きます。');
          } else {
            for (const k of Object.keys(rawB.spring)) {
              if (!RIG_SPRING_KEYS.has(k)) {
                error("E_UNKNOWN_KEY", `${bPath}.spring.${k}`, `spring に未知のキー "${k}" があります。`, "使えるキー: stiffness, damping");
              }
            }
            const stiffness = rawB.spring.stiffness === undefined ? 0.35 : Number(rawB.spring.stiffness);
            const damping = rawB.spring.damping === undefined ? 0.65 : Number(rawB.spring.damping);
            if (!Number.isFinite(stiffness) || stiffness < 0.05 || stiffness > 0.95) {
              error("E_RIG", `${bPath}.spring.stiffness`, "stiffness は 0.05〜0.95 の数値で書きます。");
            } else if (!Number.isFinite(damping) || damping < 0.05 || damping > 0.95) {
              error("E_RIG", `${bPath}.spring.damping`, "damping は 0.05〜0.95 の数値で書きます。");
            } else {
              spring = { stiffness, damping };
            }
          }
        }

        parentOf.set(bName, parent);
        rawBones.set(bName, {
          name: bName,
          ...(parent ? { parent } : {}),
          offset: offsetFn,
          angle: angleFn,
          ...(pivotFn ? { pivot: pivotFn } : {}),
          ...(ik ? { ik } : {}),
          ...(spring ? { spring } : {}),
        });
      }

      // ボーン階層の循環検出＆親→子トポロジカル順
      const visitState = new Map<string, 1 | 2>();
      const visitBone = (name: string): void => {
        const st = visitState.get(name);
        if (st === 2) return;
        if (st === 1) {
          error("E_CYCLE", `rig.${name}`, `rig の親子参照が循環しています（${name}）。`, "親ボーンの循環を切る。");
          return;
        }
        visitState.set(name, 1);
        const pName = parentOf.get(name);
        if (pName && rawBones.has(pName)) visitBone(pName);
        visitState.set(name, 2);
        rigOrder.push(name);
      };
      for (const bName of rawBones.keys()) visitBone(bName);

      for (const bName of rigOrder) {
        const bone = rawBones.get(bName)!;
        rig.set(bName, bone);
        const parent = bone.parent;
        const vx = `rig_${bName}_x`;
        const vy = `rig_${bName}_y`;
        const va = `rig_${bName}_angle`;
        // 単一フレーム evalVarsForFrame 用フォールバック（マルチフレーム本評価は buildAllFrameContexts が上書き注入）
        const fallbackWorld = (ctx: EvalContext): [number, number, number] => {
          const [lx, ly] = bone.offset(ctx);
          const px = parent ? (ctx.vars.get(`rig_${parent}_x`) ?? 0) : 0;
          const py = parent ? (ctx.vars.get(`rig_${parent}_y`) ?? 0) : 0;
          const pa = parent ? (ctx.vars.get(`rig_${parent}_angle`) ?? 0) : 0;
          const la = bone.angle(ctx);
          if (Math.abs(pa) < 1e-6) return [px + lx, py + ly, pa + la];
          const rad = (pa * Math.PI) / 180;
          const c = Math.cos(rad);
          const s = Math.sin(rad);
          return [px + lx * c - ly * s, py + lx * s + ly * c, pa + la];
        };
        vars.set(vx, { name: vx, eval: (ctx) => fallbackWorld(ctx)[0], usesTime: true });
        vars.set(vy, { name: vy, eval: (ctx) => fallbackWorld(ctx)[1], usesTime: true });
        vars.set(va, { name: va, eval: (ctx) => fallbackWorld(ctx)[2], usesTime: true });
        varOrder.push(vx, vy, va);
        if (bone.ik) {
          const vua = `rig_${bName}_upper_angle`;
          vars.set(vua, { name: vua, eval: () => 0, usesTime: true });
          varOrder.push(vua);
        }
      }
    }
  }

  const fullParamLookup: ParamTypeLookup = {
    getParamType: (name) => params.get(name)?.type,
    allParamNames: () => params.keys(),
    getVarInfo: (name) => {
      const v = vars.get(name);
      return v ? { usesTime: v.usesTime } : undefined;
    },
    allVarNames: () => vars.keys(),
    reportWarning: warn,
  };

  // palette 構築
  const paletteColors = new Map<string, Rgba>();
  const paletteRamps = new Map<string, CompiledRamp>();
  const rampsById: CompiledRamp[] = [{ id: 0, name: "__none__", colors: [] }];
  const addRamp = (name: string, colors: readonly Rgba[]): CompiledRamp => {
    const id = rampsById.length;
    const entry: CompiledRamp = { id, name, colors };
    rampsById.push(entry);
    return entry;
  };

  const emptyPalette: CompiledPalette = { colors: paletteColors, ramps: paletteRamps, rampsById };
  const paletteEvalCtx = evalVarsForFrame(canvas, paramValues, emptyPalette, vars, varOrder, 0, activeDirection);

  const styleProvidedPalette = new Set<string>();
  let mergedRawPalette: JsonObject | undefined;
  if (parsedStyle && Object.keys(parsedStyle.palette).length > 0) {
    mergedRawPalette = { ...parsedStyle.palette };
    for (const k of Object.keys(parsedStyle.palette)) styleProvidedPalette.add(k);
  }
  if (rootVal.palette !== undefined) {
    if (!isObj(rootVal.palette)) {
      error("E_PALETTE", "palette", '"palette" はオブジェクトで書きます。', '例: "palette": { "ink": "#181425", "steel": ["#3a4466", "#8b9bb4", "#c0cbdc"] }');
    } else {
      mergedRawPalette = { ...(mergedRawPalette ?? {}), ...rootVal.palette };
      for (const k of Object.keys(rootVal.palette)) styleProvidedPalette.delete(k);
    }
  }

  if (mergedRawPalette !== undefined) {
    const progressivePaletteLookup: PaletteTypeLookup = {
      getPaletteKind: (k) => (paletteColors.has(k) ? "color" : paletteRamps.has(k) ? "ramp" : undefined),
      getRampLength: (k) => paletteRamps.get(k)?.colors.length,
      allPaletteNames: () => [...paletteColors.keys(), ...paletteRamps.keys()],
    };
    if (true) {
      for (const [name, raw] of Object.entries(mergedRawPalette)) {
        const path = `palette.${name}`;
        if (!IDENT_RE.test(name)) {
          error("E_PALETTE", path, `パレット名 "${name}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの名前にする。");
          continue;
        }
        if (Array.isArray(raw)) {
          if (raw.length < 2) {
            error("E_PALETTE", path, "ランプ配列には 2 色以上必要です。", "暗い色から明るい色の順に 2 色以上並べる。");
            continue;
          }
          const cols: Rgba[] = [];
          let ok = true;
          for (let i = 0; i < raw.length; i++) {
            const item = raw[i];
            if (typeof item !== "string") {
              error("E_PALETTE", `${path}[${i}]`, "ランプの色は文字列で書きます。", '"#rrggbb" または色式を書く。');
              ok = false;
              continue;
            }
            try {
              const ce = compileColorExpr(item, paramOnlyLookup, progressivePaletteLookup, false);
              emitExprWarnings(ce.warnings, `${path}[${i}]`, paramOnlyLookup);
              for (const p of ce.usedParams) usedParams.add(p);
              for (const pl of ce.usedPalette) usedPalette.add(pl);
              cols.push(ce.eval(paletteEvalCtx));
            } catch (e) {
              const ee = e instanceof ExprError ? e : new ExprError(String(e));
              error("E_PALETTE", `${path}[${i}]`, ee.message, ee.hint);
              ok = false;
            }
          }
          if (ok) {
            paletteRamps.set(name, addRamp(name, cols));
          }
        } else if (typeof raw === "string") {
          const trimmed = raw.trim();
          if (trimmed.startsWith("ramp(") || trimmed.startsWith("oklchRamp(") || trimmed.startsWith("bridgeRamp(")) {
            try {
              const re = compileRampExpr(trimmed, paramOnlyLookup, progressivePaletteLookup, false);
              emitExprWarnings(re.warnings, path, paramOnlyLookup);
              for (const p of re.usedParams) usedParams.add(p);
              for (const pl of re.usedPalette) usedPalette.add(pl);
              const cols = re.eval(paletteEvalCtx);
              paletteRamps.set(name, addRamp(name, cols));
            } catch (e) {
              const ee = e instanceof ExprError ? e : new ExprError(String(e));
              error("E_PALETTE", path, ee.message, ee.hint);
            }
          } else {
            try {
              const ce = compileColorExpr(trimmed, paramOnlyLookup, progressivePaletteLookup, false);
              emitExprWarnings(ce.warnings, path, paramOnlyLookup);
              for (const p of ce.usedParams) usedParams.add(p);
              for (const pl of ce.usedPalette) usedPalette.add(pl);
              paletteColors.set(name, ce.eval(paletteEvalCtx));
            } catch (e) {
              const ee = e instanceof ExprError ? e : new ExprError(String(e));
              error("E_PALETTE", path, ee.message, ee.hint);
            }
          }
        } else {
          error("E_PALETTE", path, `palette.${name} は色文字列、色配列（ランプ）、または "ramp(...)" 式で書きます。`, '例: "#181425" または ["#3a4466", "#8b9bb4", "#c0cbdc"]');
        }
      }
    }
  }

  const palette: CompiledPalette = { colors: paletteColors, ramps: paletteRamps, rampsById };
  const paletteLookup: PaletteTypeLookup = {
    getPaletteKind: (name) => (paletteColors.has(name) ? "color" : paletteRamps.has(name) ? "ramp" : undefined),
    getRampLength: (name) => paletteRamps.get(name)?.colors.length,
    allPaletteNames: () => [...paletteColors.keys(), ...paletteRamps.keys()],
  };

  // nodes 検証
  if (rootVal.nodes === undefined) {
    error("E_SCHEMA", "nodes", '必須キー "nodes" がありません。', '"nodes": { ... } を追加する。');
    return { issues };
  }
  if (!isObj(rootVal.nodes)) {
    error("E_SCHEMA", "nodes", '"nodes" はオブジェクトで書きます。', '"nodes": { "body": { "type": ... } } のように書く。');
    return { issues };
  }

  const { parts, partInstances, expandedNodes: rawNodes, expandedNodeIds, partBypassTargets } = parseAndExpandParts(
    rootVal.parts,
    rootVal.nodes,
    error,
    warn,
  );
  const nodeIds = new Set(Object.keys(rawNodes));
  const compiledNodes = new Map<string, CompiledNode>();
  const images = new Map<string, DecodedImage>();
  const outputNodes: string[] = [];
  const seenOutputTypes = new Set<string>();
  const numericChecks: Array<{ path: string; def: ParamDef; resolver: ValueResolver<number> }> = [];

  for (const [nodeId, rawNode] of Object.entries(rawNodes)) {
    const nodePath = `nodes.${nodeId}`;
    if (!expandedNodeIds.has(nodeId) && !IDENT_RE.test(nodeId)) {
      error("E_SCHEMA", nodePath, `ノード ID "${nodeId}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの ID にする。");
      continue;
    }
    if (!isObj(rawNode)) {
      error("E_TYPE", nodePath, `ノード "${nodeId}" はオブジェクトで書きます。`, '{ "type": "draw.rect", ... } の形で書く。');
      continue;
    }
    if (typeof rawNode.type !== "string") {
      error("E_NODE_TYPE", `${nodePath}.type`, `ノード "${nodeId}" に必須キー "type"（文字列）がありません。`, '"type": "draw.rect" のようにノードの種類を書く。');
      continue;
    }
    const def = NODE_MAP.get(rawNode.type);
    if (!def) {
      const cand = suggest(rawNode.type, NODE_MAP.keys());
      error(
        "E_NODE_TYPE",
        `${nodePath}.type`,
        `未知のノード種類 "${rawNode.type}" です。`,
        cand ? `"${cand}" の打ち間違いですか？` : `利用可能なノード: ${ALL_NODES.map((n) => n.type).join(", ")}`,
      );
      continue;
    }

    if (def.type.startsWith("output.")) {
      if (seenOutputTypes.has(def.type)) {
        error("E_OUTPUT", nodePath, `出力ノード "${def.type}" が 2 つ以上あります。`, "同じ種類の出力ノードは 1 つだけにする。");
      } else {
        seenOutputTypes.add(def.type);
        outputNodes.push(nodeId);
      }
    }

    const allowedKeys = new Set(["type", "comment", "disabled", ...Object.keys(def.inputs), ...Object.keys(def.params)]);
    for (const key of Object.keys(rawNode)) {
      if (!allowedKeys.has(key)) {
        const cand = suggest(key, allowedKeys);
        error(
          "E_UNKNOWN_KEY",
          `${nodePath}.${key}`,
          `ノード "${nodeId}" (${def.type}) に未知のキー "${key}" があります。`,
          cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...allowedKeys].filter((k) => k !== "type").join(", ")}`,
        );
      }
    }

    let comment: string | undefined;
    if (rawNode.comment !== undefined) {
      if (typeof rawNode.comment !== "string") {
        error("E_TYPE", `${nodePath}.comment`, "comment は文字列で書きます。");
      } else {
        comment = rawNode.comment;
      }
    }

    let disabled: boolean | undefined;
    if (rawNode.disabled !== undefined) {
      if (typeof rawNode.disabled !== "boolean") {
        error("E_TYPE", `${nodePath}.disabled`, "disabled は真偽値（true / false）で書きます。");
      } else if (rawNode.disabled && def.type.startsWith("output.")) {
        error("E_OUTPUT", `${nodePath}.disabled`, `出力ノード "${nodeId}" (${def.type}) は disabled にできません。`, "disabled を外すか false にする。");
      } else if (rawNode.disabled) {
        disabled = true;
      }
    }

    const inputs = new Map<string, string>();
    for (const [inName, inSpec] of Object.entries(def.inputs)) {
      const inVal = rawNode[inName];
      const inPath = `${nodePath}.${inName}`;
      if (inVal === undefined) {
        if (!inSpec.optional) {
          error("E_REF", inPath, `必須入力 "${inName}" が指定されていません。`, `"${inName}": "<接続元ノード ID>" を書く。`);
        }
        continue;
      }
      if (typeof inVal !== "string") {
        error("E_TYPE", inPath, `入力 "${inName}" は接続元ノード ID（文字列）で書きます。`, `"${inName}": "<ノード ID>" のように書く。`);
        continue;
      }
      if (!nodeIds.has(inVal)) {
        const cand = suggest(inVal, nodeIds);
        error(
          "E_REF",
          inPath,
          `存在しないノード "${inVal}" へ接続しています。`,
          cand ? `"${cand}" の打ち間違いですか？` : `定義済みノード: ${[...nodeIds].join(", ")}`,
        );
        continue;
      }
      inputs.set(inName, inVal);
    }

    const paramResolvers = new Map<string, ValueResolver<unknown>>();
    let compiledLayers: CompiledLayerSpec[] | undefined;

    const styleNodeDefaults = parsedStyle?.nodeDefaults.get(def.type);
    for (const [pName, pDef] of Object.entries(def.params)) {
      const pPath = `${nodePath}.${pName}`;
      const rawPVal = rawNode[pName] !== undefined ? rawNode[pName] : styleNodeDefaults?.[pName];

      if (pDef.kind === "layers") {
        compiledLayers = compileLayersParam(rawPVal, pPath, nodeIds, rig, fullParamLookup, usedParams, usedVars, error);
        continue;
      }

      if (pDef.kind === "file") {
        const effectivePath = options?.imageOverride ?? (typeof rawPVal === "string" ? rawPVal : "");
        if (!effectivePath) {
          error("E_IMAGE", pPath, `必須の画像パス "${pName}" が指定されていません。`, `"${pName}": "assets/hero.png" のようにグラフからの相対パスを書く。`);
          paramResolvers.set(pName, () => "");
          continue;
        }
        if (options?.loadImage) {
          const loaded = options.loadImage(effectivePath);
          if ("error" in loaded) {
            error("E_IMAGE", pPath, `画像 "${effectivePath}" を読み込めません: ${loaded.error}`, "パスが存在し、非インターレース PNG であることを確認する。");
          } else {
            images.set(`${nodeId}.${pName}`, loaded);
          }
        }
        paramResolvers.set(pName, () => `${nodeId}.${pName}`);
        continue;
      }

      const compiled = compileParamValue(
        rawPVal,
        pDef,
        pPath,
        fullParamLookup,
        paletteLookup,
        palette,
        addRamp,
        usedParams,
        usedVars,
        usedPalette,
        error,
        warn,
        activeLocaleMap,
      );
      paramResolvers.set(pName, compiled);

      if ((pDef.kind === "int" || pDef.kind === "number") && rawPVal !== undefined) {
        numericChecks.push({ path: pPath, def: pDef, resolver: compiled as ValueResolver<number> });
      }
    }

    if (def.type === "draw.grid") {
      const rowsResolver = paramResolvers.get("rows") as ValueResolver<readonly string[]> | undefined;
      const legendResolver = paramResolvers.get("legend") as ValueResolver<ReadonlyMap<string, CompiledLegendEntry>> | undefined;
      if (rowsResolver && legendResolver) {
        const dummyCtx = evalVarsForFrame(canvas, paramValues, palette, vars, varOrder, 0);
        const rows = rowsResolver(dummyCtx);
        const leg = legendResolver(dummyCtx);
        const unknownChars = new Set<string>();
        for (const r of rows) {
          for (const ch of r) {
            if (ch !== "." && ch !== " " && !leg.has(ch)) unknownChars.add(ch);
          }
        }
        if (unknownChars.size > 0) {
          error(
            "E_TYPE",
            `${nodePath}.rows`,
            `rows に legend 未定義の文字 ${[...unknownChars].map((c) => `"${c}"`).join(", ")} が使われています。`,
            `legend に文字ごとの色または @ランプを定義するか、透明部は "." を使う。`,
          );
        }
      }
    }

    const hasBypass = partBypassTargets.has(nodeId);
    const bypassTo = hasBypass ? partBypassTargets.get(nodeId) : undefined;
    compiledNodes.set(nodeId, {
      id: nodeId,
      type: def.type,
      comment,
      ...(disabled ? { disabled: true } : {}),
      ...(hasBypass ? { bypassTo } : {}),
      inputs,
      layers: compiledLayers,
      params: paramResolvers,
    });
  }

  if (outputNodes.length === 0) {
    error("E_OUTPUT", "nodes", "出力ノード（output.sheet / output.gif / output.sequence）がありません。", '"out": { "type": "output.sheet", "in": "<最終ノード ID>" } を追加する。');
  } else if (outputNodes.length > 1) {
    // 全出力ノードが同じ入力ノードを参照することを推奨・確認
    const firstIn = compiledNodes.get(outputNodes[0]!)?.inputs.get("in");
    for (let i = 1; i < outputNodes.length; i++) {
      const otherIn = compiledNodes.get(outputNodes[i]!)?.inputs.get("in");
      if (firstIn && otherIn && firstIn !== otherIn) {
        error(
          "E_OUTPUT",
          `nodes.${outputNodes[i]!}.in`,
          `複数の出力ノードが異なるノード（"${firstIn}" と "${otherIn}"）を入力にしています。`,
          `すべての出力ノードの "in" を同じ最終ノード "${firstIn}" にそろえる。`,
        );
      }
    }
  }

  // トポロジカルソート & 循環検査
  const order: string[] = [];
  const state = new Map<string, "visiting" | "done">();
  const getDeps = (node: CompiledNode): string[] => {
    const deps = [...node.inputs.values()];
    if (node.layers) {
      for (const l of node.layers) deps.push(l.in);
    }
    if (typeof node.bypassTo === "string" && !deps.includes(node.bypassTo)) {
      deps.push(node.bypassTo);
    }
    return deps;
  };

  const visit = (id: string, stack: string[]): void => {
    const st = state.get(id);
    if (st === "done") return;
    if (st === "visiting") {
      const cycleStart = stack.indexOf(id);
      const chain = [...stack.slice(cycleStart), id].join(" -> ");
      error("E_CYCLE", `nodes.${id}`, `ノードが循環参照しています（${chain}）。`, "入力の接続先を見直してループを切る。");
      return;
    }
    state.set(id, "visiting");
    const node = compiledNodes.get(id);
    if (node) {
      for (const dep of getDeps(node)) {
        if (compiledNodes.has(dep)) visit(dep, [...stack, id]);
      }
    }
    state.set(id, "done");
    order.push(id);
  };

  for (const id of compiledNodes.keys()) {
    visit(id, []);
  }

  // Phase 7: parallax（視差スクロール多層背景メタデータ）
  const parallax: CompiledParallaxLayer[] = [];
  if (rootVal.parallax !== undefined) {
    if (!Array.isArray(rootVal.parallax)) {
      error("E_PARALLAX", "parallax", '"parallax" は [{ "node": "...", "speed": 0.2 }, ...] の配列で書きます。', '例: "parallax": [{ "node": "sky", "speed": 0.1 }, { "node": "hills", "speed": 0.5 }]');
    } else {
      for (let i = 0; i < rootVal.parallax.length; i++) {
        const entry = rootVal.parallax[i];
        const ePath = `parallax[${i}]`;
        if (!isObj(entry)) {
          error("E_PARALLAX", ePath, "各パララックスレイヤーはオブジェクトで書きます。");
          continue;
        }
        for (const k of Object.keys(entry)) {
          if (!PARALLAX_KEYS.has(k)) {
            error("E_UNKNOWN_KEY", `${ePath}.${k}`, `parallax エントリに未知のキー "${k}" があります。`, "使えるキー: node, name, speed");
          }
        }
        if (typeof entry.node !== "string" || !nodeIds.has(entry.node)) {
          const cand = typeof entry.node === "string" ? suggest(entry.node, nodeIds) : undefined;
          error(
            "E_PARALLAX",
            `${ePath}.node`,
            `パララックスレイヤーが未定義ノード ${JSON.stringify(entry.node)} を参照しています。`,
            cand ? `"${cand}" の打ち間違いですか？` : `定義済みノード: ${[...nodeIds].join(", ")}`,
          );
          continue;
        }
        const speed = entry.speed === undefined ? 1 : entry.speed;
        if (typeof speed !== "number" || !Number.isFinite(speed) || speed < 0 || speed > 10) {
          error("E_PARALLAX", `${ePath}.speed`, "speed は 0〜10 の数値で書きます。", "遠景は 0.05〜0.2、中景は 0.4〜0.6、近景は 1.0 が目安。");
          continue;
        }
        const lName = typeof entry.name === "string" && entry.name.trim() !== "" ? entry.name.trim() : entry.node;
        parallax.push({ node: entry.node, name: lName, speed });
      }
    }
  }

  // Phase 9: slots（モジュラー着せ替え分割書き出し用スロット定義）
  const slots: CompiledSlotDef[] = [];
  if (rootVal.slots !== undefined) {
    if (!isObj(rootVal.slots)) {
      error("E_SLOT", "slots", '"slots" は { "body": "nodeId", "weapon": { "node": "swordNode", "z": 2 } } のオブジェクトで書きます。');
    } else {
      let autoZ = 0;
      for (const [sName, rawS] of Object.entries(rootVal.slots)) {
        const sPath = `slots.${sName}`;
        if (!VARIANT_NAME_RE.test(sName)) {
          error("E_SLOT", sPath, `スロット名 "${sName}" が命名規則に合いません。`, "英数字・_・- の名前にする。");
          continue;
        }
        if (typeof rawS === "string") {
          if (!nodeIds.has(rawS)) {
            const cand = suggest(rawS, nodeIds);
            error("E_SLOT", sPath, `スロット "${sName}" が未定義ノード "${rawS}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : `定義済みノード: ${[...nodeIds].join(", ")}`);
            continue;
          }
          slots.push({ name: sName, node: rawS, z: autoZ++ });
        } else if (isObj(rawS)) {
          for (const k of Object.keys(rawS)) {
            if (!SLOT_OBJ_KEYS.has(k)) {
              error("E_UNKNOWN_KEY", `${sPath}.${k}`, `slots.${sName} に未知のキー "${k}" があります。`, "使えるキー: node, z");
            }
          }
          if (typeof rawS.node !== "string" || !nodeIds.has(rawS.node)) {
            const cand = typeof rawS.node === "string" ? suggest(rawS.node, nodeIds) : null;
            error("E_SLOT", `${sPath}.node`, `スロット "${sName}" が未定義ノード "${String(rawS.node)}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
            continue;
          }
          const z = rawS.z === undefined ? autoZ++ : Number(rawS.z);
          if (!Number.isFinite(z)) {
            error("E_SLOT", `${sPath}.z`, "z は数値で書きます。");
            continue;
          }
          slots.push({ name: sName, node: rawS.node, z });
        } else {
          error("E_SLOT", sPath, `slots.${sName} はノード ID 文字列か { "node": "...", "z"?: 0 } で書きます。`);
        }
      }
      slots.sort((a, b) => a.z - b.z);
    }
  }

  // Phase 9: sockets（装備装着点・弾発射口・目線などの自動ソケット定義）
  const sockets: CompiledSocketDef[] = [];
  if (rootVal.sockets !== undefined) {
    if (!isObj(rootVal.sockets)) {
      error("E_SOCKET", "sockets", '"sockets" は { "handR": { "bone": "hand", "offset": [0, 0] }, "muzzle": { "pos": [18, 10] } } のオブジェクトで書きます。');
    } else {
      for (const [kName, rawK] of Object.entries(rootVal.sockets)) {
        const kPath = `sockets.${kName}`;
        if (!VARIANT_NAME_RE.test(kName)) {
          error("E_SOCKET", kPath, `ソケット名 "${kName}" が命名規則に合いません。`);
          continue;
        }
        if (!isObj(rawK)) {
          error("E_SOCKET", kPath, `sockets.${kName} はオブジェクトで書きます。`);
          continue;
        }
        for (const k of Object.keys(rawK)) {
          if (!SOCKET_KEYS.has(k)) {
            error("E_UNKNOWN_KEY", `${kPath}.${k}`, `sockets.${kName} に未知のキー "${k}" があります。`, "使えるキー: bone, pos, offset, angle");
          }
        }
        let boneName: string | undefined;
        if (rawK.bone !== undefined) {
          if (typeof rawK.bone !== "string" || !rig.has(rawK.bone)) {
            const cand = typeof rawK.bone === "string" ? suggest(rawK.bone, rig.keys()) : null;
            error("E_RIG", `${kPath}.bone`, `ソケット "${kName}" が未定義ボーン "${String(rawK.bone)}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
            continue;
          }
          boneName = rawK.bone;
        }
        const angleExtraFn: ValueResolver<number> =
          rawK.angle !== undefined
            ? compileNumAtom(rawK.angle, `${kPath}.angle`, true, fullParamLookup, usedParams, usedVars, error)
            : () => 0;

        if (boneName) {
          const offFn: ValueResolver<Vec2> =
            rawK.offset !== undefined
              ? compileVec2Value(rawK.offset, `${kPath}.offset`, true, fullParamLookup, usedParams, usedVars, error)
              : rawK.pos !== undefined
                ? compileVec2Value(rawK.pos, `${kPath}.pos`, true, fullParamLookup, usedParams, usedVars, error)
                : () => [0, 0];
          sockets.push({
            name: kName,
            bone: boneName,
            pos: (ctx) => {
              const [ox, oy] = offFn(ctx);
              const bx = ctx.vars.get(`rig_${boneName}_x`) ?? 0;
              const by = ctx.vars.get(`rig_${boneName}_y`) ?? 0;
              return [bx + ox, by + oy];
            },
            angle: (ctx) => (ctx.vars.get(`rig_${boneName}_angle`) ?? 0) + angleExtraFn(ctx),
          });
        } else if (rawK.pos !== undefined) {
          const posFn = compileVec2Value(rawK.pos, `${kPath}.pos`, true, fullParamLookup, usedParams, usedVars, error);
          sockets.push({ name: kName, pos: posFn, angle: angleExtraFn });
        } else {
          error("E_SOCKET", kPath, `sockets.${kName} には bone または pos のいずれかが必須です。`);
        }
      }
    }
  }

  // Phase 14: events の socket 参照検証（sockets 解決後に実施）
  const socketNames = new Set(sockets.map((s) => s.name));
  for (let ei = 0; ei < activeEvents.length; ei++) {
    const ev = activeEvents[ei]!;
    if (ev.socket && !socketNames.has(ev.socket)) {
      const cand = suggest(ev.socket, socketNames);
      error(
        "E_EVENT",
        `events[${ei}].socket`,
        `イベント "${ev.name}" が未定義のソケット "${ev.socket}" を参照しています。`,
        cand ? `"${cand}" の打ち間違いですか？` : `定義済み sockets: ${[...socketNames].join(", ") || "(なし)"}`,
      );
    }
  }

  // Phase 9: hitboxes（攻撃判定・やられ判定・当たり判定の自動 AABB 抽出）
  const hitboxes: CompiledHitboxDef[] = [];
  if (rootVal.hitboxes !== undefined) {
    if (!isObj(rootVal.hitboxes)) {
      error("E_HITBOX", "hitboxes", '"hitboxes" は { "hurt": { "node": "body", "kind": "hurtbox" }, "attack": { "node": "slash", "kind": "hitbox" } } で書きます。');
    } else {
      for (const [hName, rawH] of Object.entries(rootVal.hitboxes)) {
        const hPath = `hitboxes.${hName}`;
        if (!VARIANT_NAME_RE.test(hName)) {
          error("E_HITBOX", hPath, `ヒットボックス名 "${hName}" が命名規則に合いません。`);
          continue;
        }
        if (!isObj(rawH)) {
          error("E_HITBOX", hPath, `hitboxes.${hName} はオブジェクトで書きます。`);
          continue;
        }
        for (const k of Object.keys(rawH)) {
          if (!HITBOX_KEYS.has(k)) {
            error("E_UNKNOWN_KEY", `${hPath}.${k}`, `hitboxes.${hName} に未知のキー "${k}" があります。`, "使えるキー: kind, node, pad, rect, visible");
          }
        }
        let kind: HitboxKind = "hitbox";
        if (rawH.kind !== undefined) {
          if (typeof rawH.kind !== "string" || !HITBOX_KINDS.has(rawH.kind as HitboxKind)) {
            error("E_HITBOX", `${hPath}.kind`, `kind は hitbox / hurtbox / collider のいずれかで書きます。`);
          } else {
            kind = rawH.kind as HitboxKind;
          }
        }
        const pad = rawH.pad === undefined ? 0 : Number(rawH.pad);
        if (!Number.isFinite(pad)) {
          error("E_HITBOX", `${hPath}.pad`, "pad は数値で書きます。");
        }
        const visibleFn = compileBoolValue(rawH.visible, true, `${hPath}.visible`, true, fullParamLookup, usedParams, usedVars, error);

        if (rawH.node !== undefined) {
          if (typeof rawH.node !== "string" || !nodeIds.has(rawH.node)) {
            const cand = typeof rawH.node === "string" ? suggest(rawH.node, nodeIds) : null;
            error("E_HITBOX", `${hPath}.node`, `ヒットボックス "${hName}" が未定義ノード "${String(rawH.node)}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
            continue;
          }
          hitboxes.push({ name: hName, kind, node: rawH.node, pad: Number.isFinite(pad) ? Math.round(pad) : 0, visible: visibleFn });
        } else if (rawH.rect !== undefined) {
          if (!Array.isArray(rawH.rect) || rawH.rect.length !== 4) {
            error("E_HITBOX", `${hPath}.rect`, "rect は [x, y, w, h] の 4 要素配列で書きます。");
            continue;
          }
          const rx = compileNumAtom(rawH.rect[0]!, `${hPath}.rect[0]`, true, fullParamLookup, usedParams, usedVars, error);
          const ry = compileNumAtom(rawH.rect[1]!, `${hPath}.rect[1]`, true, fullParamLookup, usedParams, usedVars, error);
          const rw = compileNumAtom(rawH.rect[2]!, `${hPath}.rect[2]`, true, fullParamLookup, usedParams, usedVars, error);
          const rh = compileNumAtom(rawH.rect[3]!, `${hPath}.rect[3]`, true, fullParamLookup, usedParams, usedVars, error);
          hitboxes.push({ name: hName, kind, pad: Number.isFinite(pad) ? Math.round(pad) : 0, rect: [rx, ry, rw, rh], visible: visibleFn });
        } else {
          error("E_HITBOX", hPath, `hitboxes.${hName} には node または rect のいずれかが必須です。`);
        }
      }
    }
  }

  if (outputNodes.length > 0) {
    const reachable = new Set<string>();
    const markReach = (id: string) => {
      if (reachable.has(id)) return;
      reachable.add(id);
      const node = compiledNodes.get(id);
      if (!node) return;
      for (const dep of getDeps(node)) markReach(dep);
    };
    for (const outId of outputNodes) markReach(outId);
    for (const pl of parallax) markReach(pl.node);
    for (const sl of slots) markReach(sl.node);
    for (const hb of hitboxes) {
      if (hb.node) markReach(hb.node);
    }
    for (const id of compiledNodes.keys()) {
      if (!reachable.has(id)) {
        warn("W_UNREACHABLE", `nodes.${id}`, `ノード "${id}" は出力ノードにつながっていません。`, "不要なら消すか、合成ノード・出力ノードへつなぐ。");
      }
    }
  }

  for (const name of params.keys()) {
    if (styleProvidedParams.has(name)) continue;
    if (extendsChain.length > 0 && !ownParamKeys.has(name)) continue;
    if (!usedParams.has(name)) {
      warn("W_UNUSED_PARAM", `params.${name}`, `パラメータ "$${name}" はどこからも参照されていません。`, "ノードや palette / vars から使うか、不要なら消す。");
    }
  }
  for (const name of vars.keys()) {
    if (name.startsWith("rig_") || name.startsWith("motion_")) continue;
    if (extendsChain.length > 0 && !ownVarKeys.has(name)) continue;
    if (!usedVars.has(name)) {
      warn("W_UNUSED_PARAM", `vars.${name}`, `変数 "$${name}" はどこからも参照されていません。`, "ノードから使うか、不要なら消す。");
    }
  }
  for (const name of [...paletteColors.keys(), ...paletteRamps.keys()]) {
    if (styleProvidedPalette.has(name)) continue;
    if (extendsChain.length > 0 && !ownPaletteKeys.has(name)) continue;
    if (!usedPalette.has(name)) {
      warn("W_UNUSED_PALETTE", `palette.${name}`, `パレット "@${name}" はどこからも参照されていません。`, "ノードから使うか、不要なら消す。");
    }
  }

  // Phase 34: トップレベル groups（視覚グルーピング・折りたたみ・Mermaid subgraph）
  const groups = new Map<string, CompiledGroupDef>();
  const rawTopNodeIds = new Set(Object.keys(rootVal.nodes));
  if (rootVal.groups !== undefined) {
    if (!isObj(rootVal.groups)) {
      error("E_GROUP", "groups", '"groups" は { "body": { "label": "胴体", "nodes": ["torso", "cape"] } } のオブジェクトで書きます。');
    } else {
      for (const [gId, rawG] of Object.entries(rootVal.groups)) {
        const gPath = `groups.${gId}`;
        if (!IDENT_RE.test(gId)) {
          error("E_GROUP", gPath, `グループ ID "${gId}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの ID にする。");
          continue;
        }
        if (!isObj(rawG)) {
          error("E_GROUP", gPath, `groups.${gId} はオブジェクトで書きます。`);
          continue;
        }
        for (const k of Object.keys(rawG)) {
          if (!GROUP_KEYS.has(k)) {
            const cand = suggest(k, GROUP_KEYS);
            error("E_UNKNOWN_KEY", `${gPath}.${k}`, `groups.${gId} に未知のキー "${k}" があります。`, cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...GROUP_KEYS].join(", ")}`);
          }
        }
        if (typeof rawG.label !== "string" || rawG.label.trim() === "") {
          error("E_GROUP", `${gPath}.label`, `groups.${gId}.label は空でない文字列で書きます。`);
          continue;
        }
        let color: string | undefined;
        if (rawG.color !== undefined) {
          if (typeof rawG.color !== "string" || !parseHexColor(rawG.color)) {
            error("E_GROUP", `${gPath}.color`, `groups.${gId}.color は "#rrggbb" 等の有効な色文字列で書きます。`);
          } else {
            color = rawG.color;
          }
        }
        let collapsed: boolean | undefined;
        if (rawG.collapsed !== undefined) {
          if (typeof rawG.collapsed !== "boolean") {
            error("E_GROUP", `${gPath}.collapsed`, `groups.${gId}.collapsed は真偽値（true / false）で書きます。`);
          } else if (rawG.collapsed) {
            collapsed = true;
          }
        }
        if (!Array.isArray(rawG.nodes) || !rawG.nodes.every((n) => typeof n === "string")) {
          error("E_GROUP", `${gPath}.nodes`, `groups.${gId}.nodes はノード ID（文字列）の配列で書きます。`);
          continue;
        }
        const gNodes: string[] = [];
        for (let ni = 0; ni < rawG.nodes.length; ni++) {
          const nid = rawG.nodes[ni] as string;
          if (!rawTopNodeIds.has(nid) && !nodeIds.has(nid)) {
            warn("W_GROUP_NODE", `${gPath}.nodes[${ni}]`, `グループ "${gId}" が存在しないノード "${nid}" を参照しています。`, "`pxgraph clean --write` で孤立参照を掃除できます。");
          } else if (!gNodes.includes(nid)) {
            gNodes.push(nid);
          }
        }
        groups.set(gId, {
          id: gId,
          label: rawG.label,
          ...(color ? { color } : {}),
          nodes: gNodes,
          ...(collapsed ? { collapsed: true } : {}),
        });
      }
    }
  }

  const hasErrorsSoFar = issues.some((i) => i.severity === "error");
  if (!hasErrorsSoFar) {
    const solvedCtxs = buildAllFrameContexts(canvas, paramValues, palette, vars, varOrder, rig, rigOrder, activeMotion);
    for (const check of numericChecks) {
      const def = check.def;
      if (def.kind !== "int" && def.kind !== "number") continue;
      let hardFail = false;
      let softFail = false;
      for (let f = 0; f < canvas.frames; f++) {
        const val = check.resolver(solvedCtxs[f]!);
        if (!Number.isFinite(val)) {
          error("E_EXPR", check.path, `フレーム ${f} で値が有限数になりません。`, "0 除算などがないか確認する。");
          hardFail = true;
          break;
        }
        if (def.hardMin !== undefined && val < def.hardMin) {
          error("E_TYPE", check.path, `値 ${val} が下限 ${def.hardMin} 未満です（フレーム ${f}）。`, `${def.hardMin} 以上にする。`);
          hardFail = true;
          break;
        }
        if (def.hardMax !== undefined && val > def.hardMax) {
          error("E_TYPE", check.path, `値 ${val} が上限 ${def.hardMax} を超えています（フレーム ${f}）。`, `${def.hardMax} 以下にする。`);
          hardFail = true;
          break;
        }
        if (!softFail && ((def.min !== undefined && val < def.min) || (def.max !== undefined && val > def.max))) {
          warn(
            "W_RANGE",
            check.path,
            `値 ${val} が推奨範囲 ${def.min ?? ""}..${def.max ?? ""} の外です（フレーム ${f}）。`,
            "意図した値でなければ推奨範囲内に戻す。",
          );
          softFail = true;
        }
      }
      if (!hardFail && (def.hardMin !== undefined || def.hardMax !== undefined)) {
        for (const pDef of params.values()) {
          if (pDef.type !== "int" && pDef.type !== "number") continue;
          for (const bound of [pDef.min, pDef.max]) {
            if (bound === undefined) continue;
            const testParams = new Map(paramValues);
            testParams.set(pDef.name, bound);
            const testVal = check.resolver(evalVarsForFrame(canvas, testParams, palette, vars, varOrder, 0));
            if (
              (def.hardMin !== undefined && testVal < def.hardMin) ||
              (def.hardMax !== undefined && testVal > def.hardMax)
            ) {
              warn(
                "W_PARAM_RANGE",
                check.path,
                `params.${pDef.name} を ${bound} にすると値が ${testVal} になり許容範囲（${def.hardMin ?? ""}..${def.hardMax ?? ""}）を外れます。`,
                `params.${pDef.name} の min/max を狭めるか式に max/clamp を入れる。`,
              );
              break;
            }
          }
        }
      }
    }
  }

  const filteredIssues =
    lintIgnoreSet.size > 0
      ? issues.filter((i) => i.severity === "error" || !lintIgnoreSet.has(i.code))
      : issues;

  if (filteredIssues.some((i) => i.severity === "error")) {
    return { issues: filteredIssues };
  }

  const finalParams = new Map<string, CompiledParamDef>();
  for (const [k, v] of params) {
    finalParams.set(k, { ...v, value: paramValues.get(k) ?? v.value });
  }

  return {
    graph: {
      description,
      ...(extendsChain.length > 0 ? { extendsChain } : {}),
      ...(effectiveStylePath ? { stylePath: effectiveStylePath } : {}),
      ...(parsedStyle?.name ? { styleName: parsedStyle.name } : {}),
      ...(effectiveLook && effectiveLook !== "none" ? { look: effectiveLook } : {}),
      ...(activeMotion ? { motion: activeMotion } : {}),
      ...(directions ? { directions } : {}),
      ...(activeDirection ? { activeDirection } : {}),
      events: activeEvents,
      ...(locales.size > 0 ? { locales } : {}),
      ...(activeLocale ? { activeLocale } : {}),
      ...(lintIgnore ? { lintIgnore } : {}),
      parallax,
      canvas,
      params: finalParams,
      vars,
      varOrder,
      rig,
      rigOrder,
      slots,
      sockets,
      hitboxes,
      palette,
      images,
      parts,
      partInstances,
      clips,
      ...(activeClip ? { activeClip } : {}),
      variants,
      ...(activeVariant ? { activeVariant } : {}),
      ...(groups.size > 0 ? { groups } : {}),
      nodes: compiledNodes,
      order,
      outputs: outputNodes,
    },
    issues: filteredIssues,
  };
}

function emitExprWarnings(
  warnings: readonly ExprWarning[] | undefined,
  path: string,
  paramLookup: ParamTypeLookup,
): void {
  if (!warnings || !paramLookup.reportWarning) return;
  for (const w of warnings) {
    paramLookup.reportWarning(w.code, path, w.message, w.hint);
  }
}

function parseParamLiteral(
  type: ParamType,
  raw: JsonValue,
  path: string,
  error: (code: string, path: string, message: string, hint?: string) => void,
): number | boolean | Vec2 | Rgba | undefined {
  switch (type) {
    case "int":
      if (typeof raw !== "number" || !Number.isInteger(raw)) {
        error("E_PARAM", path, "int 型の value は整数で書きます。", "小数ではなく整数を書く。");
        return undefined;
      }
      return raw;
    case "number":
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        error("E_PARAM", path, "number 型の value は数値で書きます。");
        return undefined;
      }
      return raw;
    case "bool":
      if (typeof raw !== "boolean") {
        error("E_PARAM", path, "bool 型の value は true / false で書きます。");
        return undefined;
      }
      return raw;
    case "vec2":
      if (!Array.isArray(raw) || raw.length !== 2 || typeof raw[0] !== "number" || typeof raw[1] !== "number") {
        error("E_PARAM", path, "vec2 型の value は [x, y] の数値配列で書きます。");
        return undefined;
      }
      return [raw[0], raw[1]];
    case "color": {
      if (typeof raw !== "string") {
        error("E_PARAM", path, 'color 型の value は "#rrggbb" 等の文字列で書きます。');
        return undefined;
      }
      const c = parseHexColor(raw);
      if (!c) {
        error("E_PARAM", path, `不正な色 "${raw}" です。`, "#rgb、#rgba、#rrggbb、#rrggbbaa のいずれかで書く。");
        return undefined;
      }
      return c;
    }
  }
}

function compileNumAtom(
  raw: JsonValue,
  path: string,
  allowTime: boolean,
  paramLookup: ParamTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  error: (code: string, path: string, message: string, hint?: string) => void,
): ValueResolver<number> {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return () => raw;
  }
  if (typeof raw === "string") {
    try {
      const ce = compileNumExpr(raw, paramLookup, allowTime);
      emitExprWarnings(ce.warnings, path, paramLookup);
      for (const p of ce.usedParams) {
        if (p.startsWith("var:")) usedVars.add(p.slice(4));
        else usedParams.add(p);
      }
      return ce.eval;
    } catch (e) {
      const ee = e instanceof ExprError ? e : new ExprError(String(e));
      error("E_EXPR", path, ee.message, ee.hint);
      return () => 0;
    }
  }
  error("E_TYPE", path, "数値または式文字列が必要です。", '例: 8 または "$size + 2"');
  return () => 0;
}

function compileBoolValue(
  raw: JsonValue | undefined,
  defaultVal: boolean,
  path: string,
  animatable: boolean,
  paramLookup: ParamTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  error: (code: string, path: string, message: string, hint?: string) => void,
): ValueResolver<boolean> {
  if (raw === undefined) return () => defaultVal;
  if (typeof raw === "boolean") return () => raw;
  if (typeof raw === "string") {
    if (raw.startsWith("$") && IDENT_RE.test(raw.slice(1))) {
      const name = raw.slice(1);
      const pt = paramLookup.getParamType(name);
      if (pt === "bool") {
        usedParams.add(name);
        return (ctx) => ctx.params.get(name) as boolean;
      }
    }
    try {
      const ce = compileNumExpr(raw, paramLookup, animatable);
      emitExprWarnings(ce.warnings, path, paramLookup);
      for (const p of ce.usedParams) {
        if (p.startsWith("var:")) usedVars.add(p.slice(4));
        else usedParams.add(p);
      }
      return (ctx) => ce.eval(ctx) !== 0;
    } catch (e) {
      const ee = e instanceof ExprError ? e : new ExprError(String(e));
      error("E_EXPR", path, ee.message, ee.hint);
      return () => defaultVal;
    }
  }
  if (isObj(raw) && "keys" in raw) {
    return compileAnimated<boolean>(
      raw,
      path,
      animatable,
      (v, subPath) => {
        if (typeof v !== "boolean") {
          error("E_TYPE", subPath, "bool のキー値は true / false で書きます。");
          return () => false;
        }
        return () => v;
      },
      (a, b, u) => (u >= 1 ? b : a),
      paramLookup,
      usedParams,
      usedVars,
      error,
    );
  }
  error("E_TYPE", path, "真偽値（true / false）または keys が必要です。", "true または false を書く。");
  return () => defaultVal;
}

function compileAnimated<T>(
  raw: JsonValue,
  path: string,
  animatable: boolean,
  parseSingle: (v: JsonValue, subPath: string, allowTime: boolean) => ValueResolver<T>,
  lerpVal: (a: T, b: T, u: number) => T,
  paramLookup: ParamTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  error: (code: string, path: string, message: string, hint?: string) => void,
): ValueResolver<T> {
  if (isObj(raw)) {
    if (!animatable) {
      error("E_TYPE", path, "このパラメータはアニメーション（tween / keys）に対応していません。", "定数または定数式で書く。");
      return parseSingle(0, path, false);
    }
    if ("keys" in raw) {
      if (!Array.isArray(raw.keys) || raw.keys.length < 2) {
        error("E_TYPE", `${path}.keys`, "keys は 2 点以上の [時刻, 値, ease?] 配列で書きます。", '例: { "keys": [[0, 10], [0.5, 8], [1, 10]] }');
        return parseSingle(0, path, false);
      }
      const keyItems: Array<{ timeFn: ValueResolver<number>; valFn: ValueResolver<T>; ease: EasingName }> = [];
      let prevStaticTime = -Infinity;
      for (let i = 0; i < raw.keys.length; i++) {
        const entry = raw.keys[i];
        const kPath = `${path}.keys[${i}]`;
        if (!Array.isArray(entry) || (entry.length !== 2 && entry.length !== 3)) {
          error("E_TYPE", kPath, "keys の各要素は [時刻, 値] または [時刻, 値, ease] で書きます。");
          continue;
        }
        const timeFn = compileNumAtom(entry[0]!, `${kPath}[0]`, false, paramLookup, usedParams, usedVars, error);
        if (typeof entry[0] === "number") {
          if (entry[0] < 0 || entry[0] > 1) {
            error("E_TYPE", `${kPath}[0]`, `時刻 ${entry[0]} は 0〜1 の範囲で書きます。`);
          } else if (entry[0] < prevStaticTime) {
            error("E_TYPE", `${kPath}[0]`, `時刻 ${entry[0]} が前のキー（${prevStaticTime}）より戻っています。`, "時刻は昇順に並べる。");
          }
          prevStaticTime = entry[0];
        }
        // Phase 1: keys の値に $params や $vars を含む式も書ける
        const valFn = parseSingle(entry[1]!, `${kPath}[1]`, true);
        let ease: EasingName = "linear";
        if (entry.length === 3) {
          if (typeof entry[2] !== "string" || !isEasingName(entry[2])) {
            const cand = typeof entry[2] === "string" ? suggest(entry[2], EASING_NAMES) : null;
            error("E_TYPE", `${kPath}[2]`, `未知のイージング "${String(entry[2])}" です。`, cand ? `"${cand}" の打ち間違いですか？` : `使えるイージング: ${EASING_NAMES.join(", ")}`);
          } else {
            ease = entry[2];
          }
        }
        keyItems.push({ timeFn, valFn, ease });
      }
      if (keyItems.length < 2) return parseSingle(0, path, false);
      return (ctx) => {
        const t = ctx.t;
        const firstT = keyItems[0]!.timeFn(ctx);
        if (t <= firstT) return keyItems[0]!.valFn(ctx);
        for (let i = 0; i < keyItems.length - 1; i++) {
          const t0 = keyItems[i]!.timeFn(ctx);
          const t1 = keyItems[i + 1]!.timeFn(ctx);
          if (t <= t1 || i === keyItems.length - 2) {
            if (t1 <= t0) return keyItems[i + 1]!.valFn(ctx);
            const u = applyEasing(keyItems[i]!.ease, (t - t0) / (t1 - t0));
            return lerpVal(keyItems[i]!.valFn(ctx), keyItems[i + 1]!.valFn(ctx), u);
          }
        }
        return keyItems[keyItems.length - 1]!.valFn(ctx);
      };
    }

    if ("from" in raw || "to" in raw) {
      if (raw.from === undefined || raw.to === undefined) {
        error("E_TYPE", path, 'tween には "from" と "to" の両方が必要です。', '{ "from": 0, "to": 4, "ease": "outQuad" } のように書く。');
        return parseSingle(0, path, false);
      }
      const allowedTween = new Set(["from", "to", "ease", "start", "end"]);
      for (const k of Object.keys(raw)) {
        if (!allowedTween.has(k)) {
          const cand = suggest(k, allowedTween);
          error("E_UNKNOWN_KEY", `${path}.${k}`, `tween に未知のキー "${k}" があります。`, cand ? `"${cand}" の打ち間違いですか？` : "使えるキー: from, to, ease, start, end");
        }
      }
      const fromFn = parseSingle(raw.from, `${path}.from`, false);
      const toFn = parseSingle(raw.to, `${path}.to`, false);
      const startFn = raw.start !== undefined ? compileNumAtom(raw.start, `${path}.start`, false, paramLookup, usedParams, usedVars, error) : () => 0;
      const endFn = raw.end !== undefined ? compileNumAtom(raw.end, `${path}.end`, false, paramLookup, usedParams, usedVars, error) : () => 1;
      let ease: EasingName = "linear";
      if (raw.ease !== undefined) {
        if (typeof raw.ease !== "string" || !isEasingName(raw.ease)) {
          const cand = typeof raw.ease === "string" ? suggest(raw.ease, EASING_NAMES) : null;
          error("E_TYPE", `${path}.ease`, `未知のイージング "${String(raw.ease)}" です。`, cand ? `"${cand}" の打ち間違いですか？` : `使えるイージング: ${EASING_NAMES.join(", ")}`);
        } else {
          ease = raw.ease;
        }
      }
      return (ctx) => {
        const s = startFn(ctx);
        const e = endFn(ctx);
        const rawU = e <= s ? (ctx.t >= e ? 1 : 0) : (ctx.t - s) / (e - s);
        const u = applyEasing(ease, rawU);
        return lerpVal(fromFn(ctx), toFn(ctx), u);
      };
    }
  }
  return parseSingle(raw, path, animatable);
}

function compileLayersParam(
  raw: JsonValue | undefined,
  path: string,
  nodeIds: ReadonlySet<string>,
  rig: ReadonlyMap<string, CompiledRigBone>,
  paramLookup: ParamTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  error: (code: string, path: string, message: string, hint?: string) => void,
): CompiledLayerSpec[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    error("E_TYPE", path, "layers には 1 つ以上のノード ID 配列が必要です。", '例: "layers": ["body", "eyes"]');
    return [];
  }
  const out: CompiledLayerSpec[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]!;
    const itemPath = `${path}[${i}]`;
    if (typeof item === "string") {
      if (!nodeIds.has(item)) {
        const cand = suggest(item, nodeIds);
        error("E_REF", itemPath, `存在しないノード "${item}" へ接続しています。`, cand ? `"${cand}" の打ち間違いですか？` : `定義済みノード: ${[...nodeIds].join(", ")}`);
        continue;
      }
      out.push({ in: item, mode: "normal", offset: () => [0, 0], visible: () => true });
    } else if (isObj(item)) {
      const allowed = new Set([
        "in",
        "mode",
        "offset",
        "bone",
        "rotateWithBone",
        "pivot",
        "visible",
        "opacity",
        "dither",
        "snapToPalette",
      ]);
      for (const k of Object.keys(item)) {
        if (!allowed.has(k)) {
          const cand = suggest(k, allowed);
          error(
            "E_UNKNOWN_KEY",
            `${itemPath}.${k}`,
            `レイヤー指定に未知のキー "${k}" があります。`,
            cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...allowed].join(", ")}`,
          );
        }
      }
      if (typeof item.in !== "string" || !nodeIds.has(item.in)) {
        const cand = typeof item.in === "string" ? suggest(item.in, nodeIds) : null;
        error("E_REF", `${itemPath}.in`, `レイヤーの接続先 "${String(item.in)}" が存在しません。`, cand ? `"${cand}" の打ち間違いですか？` : "有効なノード ID を指定する。");
        continue;
      }
      let mode: LayerBlendMode = "normal";
      if (item.mode !== undefined) {
        if (typeof item.mode !== "string" || !LAYER_MODES.has(item.mode as LayerBlendMode)) {
          error("E_TYPE", `${itemPath}.mode`, `未知の合成モード "${String(item.mode)}" です。`, `${[...LAYER_MODES].join(" / ")} のいずれかを指定する。`);
        } else {
          mode = item.mode as LayerBlendMode;
        }
      }
      let boneName: string | undefined;
      if (item.bone !== undefined) {
        if (typeof item.bone !== "string" || !rig.has(item.bone)) {
          const cand = typeof item.bone === "string" ? suggest(item.bone, rig.keys()) : null;
          error(
            "E_RIG",
            `${itemPath}.bone`,
            `存在しないボーン "${String(item.bone)}" を参照しています。`,
            cand ? `"${cand}" の打ち間違いですか？` : `定義済み rig ボーン: ${[...rig.keys()].join(", ") || "(なし)"}`,
          );
        } else {
          boneName = item.bone;
          usedVars.add(`rig_${boneName}_x`);
          usedVars.add(`rig_${boneName}_y`);
          usedVars.add(`rig_${boneName}_angle`);
        }
      }
      let localOffsetFn: ValueResolver<Vec2> = () => [0, 0];
      if (item.offset !== undefined) {
        localOffsetFn = compileVec2Value(item.offset, `${itemPath}.offset`, true, paramLookup, usedParams, usedVars, error);
      }
      const rotateWithBone = item.rotateWithBone !== false;
      let layerPivotFn: ValueResolver<Vec2> | undefined;
      if (item.pivot !== undefined) {
        layerPivotFn = compileVec2Value(item.pivot, `${itemPath}.pivot`, true, paramLookup, usedParams, usedVars, error);
      }
      const offsetFn: ValueResolver<Vec2> = boneName
        ? (ctx) => {
            const [ox, oy] = localOffsetFn(ctx);
            const bx = ctx.vars.get(`rig_${boneName}_x`) ?? 0;
            const by = ctx.vars.get(`rig_${boneName}_y`) ?? 0;
            return [ox + bx, oy + by];
          }
        : localOffsetFn;
      const angleFn: ValueResolver<number> | undefined =
        boneName && rotateWithBone ? (ctx) => ctx.vars.get(`rig_${boneName}_angle`) ?? 0 : undefined;
      const pivotFn: ValueResolver<Vec2> | undefined = layerPivotFn ?? (boneName ? rig.get(boneName)?.pivot : undefined);
      const visibleFn = compileBoolValue(item.visible, true, `${itemPath}.visible`, true, paramLookup, usedParams, usedVars, error);
      let opacityFn: ValueResolver<number> | undefined;
      if (item.opacity !== undefined) {
        opacityFn = compileNumAtom(item.opacity, `${itemPath}.opacity`, true, paramLookup, usedParams, usedVars, error);
      }
      let dither: LayerDitherMode | undefined;
      if (item.dither !== undefined) {
        if (typeof item.dither !== "string" || !LAYER_DITHER_MODES.has(item.dither as LayerDitherMode)) {
          error(
            "E_TYPE",
            `${itemPath}.dither`,
            `未知のレイヤーディザ "${String(item.dither)}" です。`,
            `${[...LAYER_DITHER_MODES].join(" / ")} のいずれかを指定する。`,
          );
        } else {
          dither = item.dither as LayerDitherMode;
        }
      }
      let snapToPalette: boolean | undefined;
      if (item.snapToPalette !== undefined) {
        if (typeof item.snapToPalette !== "boolean") {
          error("E_TYPE", `${itemPath}.snapToPalette`, "layers[].snapToPalette は true / false で書きます。");
        } else {
          snapToPalette = item.snapToPalette;
        }
      }
      out.push({
        in: item.in,
        mode,
        offset: offsetFn,
        visible: visibleFn,
        ...(angleFn ? { angle: angleFn } : {}),
        ...(pivotFn ? { pivot: pivotFn } : {}),
        ...(opacityFn ? { opacity: opacityFn } : {}),
        ...(dither ? { dither } : {}),
        ...(snapToPalette !== undefined ? { snapToPalette } : {}),
      });
    } else {
      error("E_TYPE", itemPath, 'layers の要素はノード ID 文字列か { "in": "id", "mode": ..., "bone": ..., "visible": ... } で書きます。');
    }
  }
  return out;
}

function compileVec2Value(
  raw: JsonValue,
  path: string,
  animatable: boolean,
  paramLookup: ParamTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  error: (code: string, path: string, message: string, hint?: string) => void,
): ValueResolver<Vec2> {
  return compileAnimated<Vec2>(
    raw,
    path,
    animatable,
    (v, subPath, allowTime) => {
      if (typeof v === "string" && v.startsWith("$")) {
        const name = v.slice(1);
        const pt = paramLookup.getParamType(name);
        if (!pt) {
          const cand = suggest(name, paramLookup.allParamNames());
          error("E_PARAM", subPath, `未定義のパラメータ "${v}" を参照しています。`, cand ? `"$${cand}" の打ち間違いですか？` : undefined);
          return () => [0, 0];
        }
        if (pt !== "vec2") {
          error("E_TYPE", subPath, `パラメータ "${v}" は ${pt} 型なので vec2 の場所には使えません。`);
          return () => [0, 0];
        }
        usedParams.add(name);
        return (ctx) => ctx.params.get(name) as Vec2;
      }
      if (!Array.isArray(v) || v.length !== 2) {
        error("E_TYPE", subPath, "vec2 は [x, y] の 2 要素配列で書きます。", '例: [8, 10] または ["$x + 1", 10]');
        return () => [0, 0];
      }
      const xFn = compileNumAtom(v[0]!, `${subPath}[0]`, allowTime, paramLookup, usedParams, usedVars, error);
      const yFn = compileNumAtom(v[1]!, `${subPath}[1]`, allowTime, paramLookup, usedParams, usedVars, error);
      return (ctx) => [xFn(ctx), yFn(ctx)];
    },
    (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u],
    paramLookup,
    usedParams,
    usedVars,
    error,
  );
}

function compileParamValue(
  raw: JsonValue | undefined,
  def: ParamDef,
  path: string,
  paramLookup: ParamTypeLookup,
  paletteLookup: PaletteTypeLookup,
  palette: CompiledPalette,
  addRamp: (name: string, colors: readonly Rgba[]) => CompiledRamp,
  usedParams: Set<string>,
  usedVars: Set<string>,
  usedPalette: Set<string>,
  error: (code: string, path: string, message: string, hint?: string) => void,
  _warn: (code: string, path: string, message: string, hint?: string) => void,
  activeLocaleMap?: ReadonlyMap<string, string>,
): ValueResolver<unknown> {
  switch (def.kind) {
    case "int": {
      if (raw === undefined) return () => def.default;
      const fn = compileAnimated<number>(
        raw,
        path,
        def.animatable,
        (v, subPath, allowTime) => compileNumAtom(v, subPath, allowTime, paramLookup, usedParams, usedVars, error),
        (a, b, u) => a + (b - a) * u,
        paramLookup,
        usedParams,
        usedVars,
        error,
      );
      return (ctx) => Math.round(fn(ctx));
    }
    case "number": {
      if (raw === undefined) return () => def.default;
      return compileAnimated<number>(
        raw,
        path,
        def.animatable,
        (v, subPath, allowTime) => compileNumAtom(v, subPath, allowTime, paramLookup, usedParams, usedVars, error),
        (a, b, u) => a + (b - a) * u,
        paramLookup,
        usedParams,
        usedVars,
        error,
      );
    }
    case "bool":
      return compileBoolValue(raw, def.default, path, def.animatable, paramLookup, usedParams, usedVars, error);
    case "vec2": {
      if (raw === undefined) return () => def.default;
      return compileVec2Value(raw, path, def.animatable, paramLookup, usedParams, usedVars, error);
    }
    case "enum": {
      if (raw === undefined) return () => def.default;
      if (def.options.includes(raw as string | number)) {
        return () => raw;
      }
      const optStrings = def.options.map((o) => String(o));
      const cand = typeof raw === "string" || typeof raw === "number" ? suggest(String(raw), optStrings) : null;
      error(
        "E_TYPE",
        path,
        `値 ${JSON.stringify(raw)} は選択肢にありません。`,
        cand ? `${JSON.stringify(def.options[optStrings.indexOf(cand)])} の打ち間違いですか？選択肢: ${def.options.map((o) => JSON.stringify(o)).join(", ")}` : `選択肢: ${def.options.map((o) => JSON.stringify(o)).join(", ")}`,
      );
      return () => def.default;
    }
    case "color": {
      const effective = raw === undefined ? def.default : raw;
      if (effective === "" || effective === null) {
        if (def.optional || effective === "") return () => null;
      }
      const parseColorAtom = (v: JsonValue, subPath: string, allowTime: boolean): ValueResolver<Rgba | null> => {
        if (v === null || v === "") return () => null;
        if (typeof v !== "string") {
          error("E_TYPE", subPath, '色は "#rrggbb"、"@名前"、"$名前"、色式などの文字列で書きます。');
          return () => [255, 255, 255, 255];
        }
        try {
          const ce = compileColorExpr(v, paramLookup, paletteLookup, allowTime);
          emitExprWarnings(ce.warnings, subPath, paramLookup);
          for (const p of ce.usedParams) {
            if (p.startsWith("var:")) usedVars.add(p.slice(4));
            else usedParams.add(p);
          }
          for (const pl of ce.usedPalette) usedPalette.add(pl);
          return ce.eval;
        } catch (e) {
          const ee = e instanceof ExprError ? e : new ExprError(String(e));
          error("E_EXPR", subPath, ee.message, ee.hint);
          return () => [255, 255, 255, 255];
        }
      };
      return compileAnimated<Rgba | null>(
        effective,
        path,
        def.animatable,
        parseColorAtom,
        (a, b, u) => (a && b ? mixColor(a, b, u) : u < 0.5 ? a : b),
        paramLookup,
        usedParams,
        usedVars,
        error,
      );
    }
    case "ramp": {
      if (raw === undefined || raw === "") {
        return (): ResolvedRampValue => ({ rampId: 0, ramp: null });
      }
      if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (trimmed.startsWith("@")) {
          const rName = trimmed.slice(1);
          const ramp = palette.ramps.get(rName);
          if (!ramp) {
            const isColor = palette.colors.has(rName);
            const cand = suggest(rName, palette.ramps.keys());
            error(
              "E_PALETTE",
              path,
              isColor ? `"@${rName}" は単色でありランプではありません。` : `未定義のランプ "@${rName}" です。`,
              cand ? `"@${cand}" の打ち間違いですか？` : `palette に 2 色以上の配列または ramp(...) として "${rName}" を定義する。`,
            );
            return (): ResolvedRampValue => ({ rampId: 0, ramp: null });
          }
          usedPalette.add(rName);
          return (): ResolvedRampValue => ({ rampId: ramp.id, ramp });
        }
        if (trimmed.startsWith("ramp(") || trimmed.startsWith("oklchRamp(") || trimmed.startsWith("bridgeRamp(")) {
          try {
            const re = compileRampExpr(trimmed, paramLookup, paletteLookup, false);
            emitExprWarnings(re.warnings, path, paramLookup);
            for (const p of re.usedParams) {
              if (p.startsWith("var:")) usedVars.add(p.slice(4));
              else usedParams.add(p);
            }
            for (const pl of re.usedPalette) usedPalette.add(pl);
            let cached: CompiledRamp | null = null;
            return (ctx): ResolvedRampValue => {
              if (!cached) {
                cached = addRamp(`__inline_${path}`, re.eval(ctx));
              }
              return { rampId: cached.id, ramp: cached };
            };
          } catch (e) {
            const ee = e instanceof ExprError ? e : new ExprError(String(e));
            error("E_EXPR", path, ee.message, ee.hint);
            return (): ResolvedRampValue => ({ rampId: 0, ramp: null });
          }
        }
        error("E_PALETTE", path, `ramp の指定 "${raw}" が不正です。`, '"@ランプ名"、色配列（2 色以上）、または "ramp($color, 4)" で書く。');
        return (): ResolvedRampValue => ({ rampId: 0, ramp: null });
      }
      if (Array.isArray(raw)) {
        if (raw.length < 2) {
          error("E_PALETTE", path, "ランプ配列には 2 色以上必要です。", "暗い色から明るい色の順に 2 色以上並べる。");
          return (): ResolvedRampValue => ({ rampId: 0, ramp: null });
        }
        const fns: Array<(ctx: EvalContext) => Rgba> = [];
        for (let i = 0; i < raw.length; i++) {
          const item = raw[i];
          if (typeof item !== "string") {
            error("E_PALETTE", `${path}[${i}]`, "ランプの各色は文字列で書きます。");
            continue;
          }
          try {
            const ce = compileColorExpr(item, paramLookup, paletteLookup, false);
            emitExprWarnings(ce.warnings, `${path}[${i}]`, paramLookup);
            for (const p of ce.usedParams) {
              if (p.startsWith("var:")) usedVars.add(p.slice(4));
              else usedParams.add(p);
            }
            for (const pl of ce.usedPalette) usedPalette.add(pl);
            fns.push(ce.eval);
          } catch (e) {
            const ee = e instanceof ExprError ? e : new ExprError(String(e));
            error("E_EXPR", `${path}[${i}]`, ee.message, ee.hint);
          }
        }
        let cached: CompiledRamp | null = null;
        return (ctx): ResolvedRampValue => {
          if (!cached) {
            cached = addRamp(`__arr_${path}`, fns.map((f) => f(ctx)));
          }
          return { rampId: cached.id, ramp: cached };
        };
      }
      error("E_TYPE", path, 'ramp は "@名前"、色配列、または "ramp(...)" で書きます。');
      return (): ResolvedRampValue => ({ rampId: 0, ramp: null });
    }
    case "points": {
      const src = raw === undefined ? (def.default as unknown as JsonValue) : raw;
      const minPts = def.minPoints ?? 3;
      if (!Array.isArray(src) || src.length < minPts) {
        error(
          "E_TYPE",
          path,
          `points には ${minPts} 点以上の [x, y] 配列が必要です。`,
          minPts <= 2 ? "例: [[16, 10], [40, 10]]" : "例: [[8, 2], [13, 6], [8, 13], [3, 6]]",
        );
        return () => [];
      }
      const ptFns: Array<ValueResolver<Point2D>> = [];
      for (let i = 0; i < src.length; i++) {
        const pt = src[i];
        const ptPath = `${path}[${i}]`;
        if (!Array.isArray(pt) || pt.length !== 2) {
          error("E_TYPE", ptPath, "頂点は [x, y] の 2 要素配列で書きます。");
          continue;
        }
        const xFn = compileNumAtom(pt[0]!, `${ptPath}[0]`, true, paramLookup, usedParams, usedVars, error);
        const yFn = compileNumAtom(pt[1]!, `${ptPath}[1]`, true, paramLookup, usedParams, usedVars, error);
        ptFns.push((ctx) => ({ x: Math.round(xFn(ctx)), y: Math.round(yFn(ctx)) }));
      }
      return (ctx) => ptFns.map((f) => f(ctx));
    }
    case "gridRows": {
      const src = raw === undefined ? (def.default as unknown as JsonValue) : raw;
      if (!Array.isArray(src) || src.length === 0) {
        error("E_TYPE", path, "rows には 1 行以上の文字列配列が必要です。", '例: ["..oo..", ".o##o.", "..oo.."]');
        return () => [];
      }
      const rows: string[] = [];
      let expectedLen = -1;
      for (let i = 0; i < src.length; i++) {
        const r = src[i];
        if (typeof r !== "string" || r.length === 0) {
          error("E_TYPE", `${path}[${i}]`, "rows の各要素は 1 文字以上の文字列で書きます。");
          continue;
        }
        if (expectedLen === -1) expectedLen = r.length;
        else if (r.length !== expectedLen) {
          error("E_TYPE", `${path}[${i}]`, `行 ${i} の文字数（${r.length}）が先頭行（${expectedLen}）と合いません。`, `全行を ${expectedLen} 文字にそろえる。`);
        }
        rows.push(r);
      }
      return () => rows;
    }
    case "legend": {
      const src = raw === undefined ? (def.default as unknown as JsonValue) : raw;
      if (!isObj(src)) {
        error("E_TYPE", path, "legend は { \"文字\": \"色または @ランプ\" } のオブジェクトで書きます。");
        return () => new Map<string, CompiledLegendEntry>();
      }
      const entryFns = new Map<string, ValueResolver<CompiledLegendEntry>>();
      for (const [ch, val] of Object.entries(src)) {
        const ePath = `${path}.${ch}`;
        if (ch.length !== 1) {
          error("E_TYPE", ePath, `legend のキー "${ch}" は 1 文字にしてください。`, "半角 1 文字のキーを使う（例: \"k\", \"w\", \"#\"）。");
          continue;
        }
        if (typeof val !== "string") {
          error("E_TYPE", ePath, "legend の値は色または @ランプの文字列で書きます。");
          continue;
        }
        const trimmed = val.trim();
        if (trimmed.startsWith("@") && !trimmed.includes("[") && palette.ramps.has(trimmed.slice(1))) {
          const rName = trimmed.slice(1);
          usedPalette.add(rName);
          const ramp = palette.ramps.get(rName)!;
          entryFns.set(ch, () => ({ color: ramp.colors[Math.floor(ramp.colors.length / 2)]!, rampId: ramp.id }));
        } else {
          try {
            const ce = compileColorExpr(trimmed, paramLookup, paletteLookup, true);
            emitExprWarnings(ce.warnings, ePath, paramLookup);
            for (const p of ce.usedParams) {
              if (p.startsWith("var:")) usedVars.add(p.slice(4));
              else usedParams.add(p);
            }
            for (const pl of ce.usedPalette) usedPalette.add(pl);
            entryFns.set(ch, (ctx) => ({ color: ce.eval(ctx), rampId: 0 }));
          } catch (e) {
            const ee = e instanceof ExprError ? e : new ExprError(String(e));
            error("E_EXPR", ePath, ee.message, ee.hint);
          }
        }
      }
      return (ctx) => {
        const m = new Map<string, CompiledLegendEntry>();
        for (const [k, fn] of entryFns) m.set(k, fn(ctx));
        return m;
      };
    }
    case "colorMap": {
      const src = raw === undefined ? (def.default as unknown as JsonValue) : raw;
      if (!isObj(src)) {
        error("E_TYPE", path, 'map は { "#旧色": "#新色" } のオブジェクトで書きます。');
        return () => [];
      }
      const entryFns: Array<ValueResolver<CompiledColorMapEntry>> = [];
      for (const [k, v] of Object.entries(src)) {
        const ePath = `${path}.${k}`;
        const fromCol = parseHexColor(k);
        if (!fromCol) {
          error("E_TYPE", ePath, `map のキー "${k}" は #rrggbb 形式で書きます。`);
          continue;
        }
        if (typeof v !== "string") {
          error("E_TYPE", ePath, "map の置換先の色は文字列で書きます。");
          continue;
        }
        try {
          const ce = compileColorExpr(v, paramLookup, paletteLookup, true);
          emitExprWarnings(ce.warnings, ePath, paramLookup);
          for (const p of ce.usedParams) {
            if (p.startsWith("var:")) usedVars.add(p.slice(4));
            else usedParams.add(p);
          }
          for (const pl of ce.usedPalette) usedPalette.add(pl);
          entryFns.push((ctx) => ({ from: fromCol, to: ce.eval(ctx) }));
        } catch (e) {
          const ee = e instanceof ExprError ? e : new ExprError(String(e));
          error("E_EXPR", ePath, ee.message, ee.hint);
        }
      }
      return (ctx) => entryFns.map((f) => f(ctx));
    }
    case "pixels": {
      if (raw === undefined) return () => [];
      const items = compilePixelList(raw, path, paramLookup, paletteLookup, usedParams, usedVars, usedPalette, error);
      return (ctx): ResolvedPixelPatch[] =>
        items.map((it) => ({
          x: Math.round(it.x(ctx)),
          y: Math.round(it.y(ctx)),
          color: it.color(ctx),
          rampId: it.rampId,
        }));
    }
    case "perFramePixels": {
      if (raw === undefined) return () => new Map<number, readonly CompiledPixelPatchItem[]>();
      if (!isObj(raw)) {
        error("E_TYPE", path, 'perFrame は { "0": [[x, y, color], ...] } のオブジェクトで書きます。');
        return () => new Map<number, readonly CompiledPixelPatchItem[]>();
      }
      const map = new Map<number, readonly CompiledPixelPatchItem[]>();
      for (const [frameKey, listVal] of Object.entries(raw)) {
        if (!/^\d+$/.test(frameKey)) {
          error("E_TYPE", `${path}.${frameKey}`, `フレーム番号キー "${frameKey}" は 0 以上の整数文字列で書きます。`);
          continue;
        }
        const fNum = Number(frameKey);
        map.set(fNum, compilePixelList(listVal, `${path}.${frameKey}`, paramLookup, paletteLookup, usedParams, usedVars, usedPalette, error));
      }
      return () => map;
    }
    case "string": {
      if (raw === undefined) return () => def.default;
      if (typeof raw !== "string") {
        error("E_TYPE", path, `文字列を指定してください（実際: ${JSON.stringify(raw)}）。`, '例: "LEVEL UP!"');
        return () => def.default;
      }
      const lookupKey = (key: string): string => {
        if (activeLocaleMap && activeLocaleMap.has(key)) {
          return activeLocaleMap.get(key)!;
        }
        const keys = activeLocaleMap ? [...activeLocaleMap.keys()] : [];
        const cand = suggest(key, keys);
        error(
          "E_LOCALE",
          path,
          `未定義のローカライズキー "${key}" を参照しています。`,
          cand
            ? `"${cand}" の打ち間違いですか？`
            : keys.length > 0
              ? `利用可能キー: ${keys.join(", ")}`
              : 'トップレベルの "locales" にキーを追加するか --locale-file を指定する。',
        );
        return key;
      };
      if (raw.startsWith("@i18n.")) {
        const key = raw.slice("@i18n.".length).trim();
        const resolved = lookupKey(key);
        return () => resolved;
      }
      if (raw.includes("{{i18n.")) {
        const resolved = raw.replace(/\{\{i18n\.([a-zA-Z0-9_.-]+)\}\}/g, (_m, key: string) => lookupKey(key));
        return () => resolved;
      }
      return () => raw;
    }
    case "voxelShapes": {
      if (raw === undefined) return () => [];
      const items = compileVoxelShapesList(raw, path, paramLookup, paletteLookup, usedParams, usedVars, usedPalette, error);
      return (ctx): ResolvedVoxelShape[] =>
        items.map((it) => {
          const realRamp = it.ramp ? (ctx.palette.ramps.get(it.ramp.name) ?? null) : null;
          return {
            kind: it.kind,
            pos: it.pos(ctx),
            size: it.size(ctx),
            rot: it.rot(ctx),
            rampId: realRamp?.id ?? 0,
            ramp: realRamp,
            color: it.color(ctx),
            emissive: it.emissive,
            specular: it.specular,
            subtract: it.subtract,
            pattern: it.pattern,
            patternScale: it.patternScale,
          };
        });
    }
    case "sdfShapes": {
      if (raw === undefined) return () => [];
      const items = compileSdfShapesList(raw, path, paramLookup, paletteLookup, usedParams, usedVars, usedPalette, error);
      return (ctx): ResolvedSdfShape[] =>
        items.map((it) => {
          const realRamp = it.ramp ? (ctx.palette.ramps.get(it.ramp.name) ?? null) : null;
          return {
            kind: it.kind,
            op: it.op,
            smoothK: it.smoothK(ctx),
            pos: it.pos(ctx),
            to: it.to(ctx),
            size: it.size(ctx),
            r: it.r(ctx),
            r2: it.r2(ctx),
            angle: it.angle(ctx),
            ...(it.points ? { points: it.points.map((fn) => fn(ctx)) } : {}),
            spikes: it.spikes,
            cutOffset: it.cutOffset(ctx),
            onion: it.onion(ctx),
            rampId: realRamp?.id ?? 0,
            ramp: realRamp,
          };
        });
    }
    case "rampEnumMap": {
      if (raw === undefined) return () => new Map<number, string>();
      if (!isObj(raw)) {
        error("E_TYPE", path, 'マップは { "@ランプ名": "値" } のオブジェクトで書きます。');
        return () => new Map<number, string>();
      }
      const pairs: Array<readonly [string, string]> = [];
      for (const [k, v] of Object.entries(raw)) {
        const ePath = `${path}.${k}`;
        const trimmedKey = k.trim();
        if (!trimmedKey.startsWith("@") || trimmedKey.length < 2) {
          error("E_PALETTE", ePath, `キー "${k}" は "@ランプ名" 形式で書きます。`, '例: { "@steel": "chrome", "@cape": "velvet" }');
          continue;
        }
        const rName = trimmedKey.slice(1);
        const ramp = palette.ramps.get(rName);
        if (!ramp) {
          const cand = suggest(rName, [...palette.ramps.keys()]);
          const isColor = palette.colors.has(rName);
          error(
            "E_PALETTE",
            ePath,
            isColor ? `"@${rName}" は単色でありランプではありません。` : `未定義のランプ "@${rName}" です。`,
            cand ? `"@${cand}" の打ち間違いですか？` : `palette に 2 色以上のランプとして "${rName}" を定義する。`,
          );
          continue;
        }
        if (typeof v !== "string" || !def.options.includes(v)) {
          const cand = typeof v === "string" ? suggest(v, def.options) : undefined;
          error(
            "E_TYPE",
            ePath,
            `値 "${String(v)}" は許可されていません。`,
            cand ? `"${cand}" の打ち間違いですか？ 候補: ${def.options.join(" | ")}` : `候補: ${def.options.join(" | ")}`,
          );
          continue;
        }
        usedPalette.add(rName);
        pairs.push([rName, v]);
      }
      return (ctx) => {
        const map = new Map<number, string>();
        for (const [rName, val] of pairs) {
          const r = ctx.palette.ramps.get(rName);
          if (r) map.set(r.id, val);
        }
        return map;
      };
    }
    case "layers":
    case "file":
      return () => [];
  }
}

function parseEventsList(
  raw: JsonValue,
  path: string,
  maxFrames: number,
  error: (code: string, path: string, message: string, hint?: string) => void,
): CompiledEventDef[] {
  if (!Array.isArray(raw)) {
    error("E_EVENT", path, 'events は [{ "frame": 2, "name": "sfx_slash", "socket"?: "handR" }] の配列で書きます。');
    return [];
  }
  const out: CompiledEventDef[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const ePath = `${path}[${i}]`;
    if (!isObj(item)) {
      error("E_EVENT", ePath, "各イベントはオブジェクトで書きます。");
      continue;
    }
    for (const k of Object.keys(item)) {
      if (!EVENT_KEYS.has(k)) {
        error("E_UNKNOWN_KEY", `${ePath}.${k}`, `イベントに未知のキー "${k}" があります。`, "使えるキー: frame, name, socket, params");
      }
    }
    if (typeof item.frame !== "number" || !Number.isInteger(item.frame) || item.frame < 0 || item.frame >= Math.max(1, maxFrames)) {
      error("E_EVENT", `${ePath}.frame`, `frame は 0〜${Math.max(0, maxFrames - 1)} の整数で指定してください。`);
      continue;
    }
    if (typeof item.name !== "string" || item.name.trim().length === 0) {
      error("E_EVENT", `${ePath}.name`, "イベント名 name は非空文字列で指定してください。", '例: "sfx_slash", "footstep", "hitstop"');
      continue;
    }
    let socket: string | undefined;
    if (item.socket !== undefined) {
      if (typeof item.socket !== "string" || item.socket.trim().length === 0) {
        error("E_EVENT", `${ePath}.socket`, "socket はソケット名文字列で指定してください。");
      } else {
        socket = item.socket.trim();
      }
    }
    let evParams: Record<string, JsonPrimitive> | undefined;
    if (item.params !== undefined) {
      if (!isObj(item.params)) {
        error("E_EVENT", `${ePath}.params`, "events.*.params はキーとプリミティブ値のオブジェクトで書きます。");
      } else {
        evParams = {};
        for (const [pk, pv] of Object.entries(item.params)) {
          if (pv === null || typeof pv === "string" || typeof pv === "number" || typeof pv === "boolean") {
            evParams[pk] = pv;
          } else {
            error("E_EVENT", `${ePath}.params.${pk}`, "イベントパラメータ値は数値・文字列・真偽値・null で書きます。");
          }
        }
      }
    }
    out.push({
      frame: item.frame,
      name: item.name.trim(),
      ...(socket ? { socket } : {}),
      ...(evParams ? { params: evParams } : {}),
    });
  }
  out.sort((a, b) => a.frame - b.frame || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return out;
}

function compileVec3Value(
  raw: JsonValue | undefined,
  fallback: Vec3,
  path: string,
  paramLookup: ParamTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  error: (code: string, path: string, message: string, hint?: string) => void,
): ValueResolver<Vec3> {
  if (raw === undefined) return () => fallback;
  if (!Array.isArray(raw) || raw.length !== 3) {
    error("E_TYPE", path, "3D ベクトルは [x, y, z] の 3 要素配列で書きます。");
    return () => fallback;
  }
  const fx = compileNumAtom(raw[0]!, `${path}[0]`, true, paramLookup, usedParams, usedVars, error);
  const fy = compileNumAtom(raw[1]!, `${path}[1]`, true, paramLookup, usedParams, usedVars, error);
  const fz = compileNumAtom(raw[2]!, `${path}[2]`, true, paramLookup, usedParams, usedVars, error);
  return (ctx) => [fx(ctx), fy(ctx), fz(ctx)];
}

function compileVoxelShapesList(
  raw: JsonValue,
  path: string,
  paramLookup: ParamTypeLookup,
  paletteLookup: PaletteTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  usedPalette: Set<string>,
  error: (code: string, path: string, message: string, hint?: string) => void,
): CompiledVoxelShape[] {
  if (!Array.isArray(raw)) {
    error("E_TYPE", path, 'voxels は [{ "kind": "box", "pos": [0,0,0], "size": [10,6,14], "ramp": "@armor" }] の配列で書きます。');
    return [];
  }
  const out: CompiledVoxelShape[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const sPath = `${path}[${i}]`;
    if (!isObj(item)) {
      error("E_TYPE", sPath, "各 3D 形状はオブジェクトで書きます。");
      continue;
    }
    for (const k of Object.keys(item)) {
      if (!VOXEL_SHAPE_KEYS.has(k)) {
        error("E_UNKNOWN_KEY", `${sPath}.${k}`, `3D 形状に未知のキー "${k}" があります。`, `使えるキー: ${[...VOXEL_SHAPE_KEYS].join(", ")}`);
      }
    }
    const kindRaw = item.kind ?? "box";
    if (typeof kindRaw !== "string" || !VOXEL_KINDS.has(kindRaw as VoxelPrimitiveKind)) {
      error("E_TYPE", `${sPath}.kind`, `未知の 3D 形状種別 ${JSON.stringify(kindRaw)} です。`, `指定可能: ${[...VOXEL_KINDS].join(", ")}`);
      continue;
    }
    const kind = kindRaw as VoxelPrimitiveKind;
    const posFn = compileVec3Value(item.pos, [0, 0, 0], `${sPath}.pos`, paramLookup, usedParams, usedVars, error);
    const sizeFn = compileVec3Value(item.size, [8, 8, 8], `${sPath}.size`, paramLookup, usedParams, usedVars, error);
    const rotFn = compileVec3Value(item.rot, [0, 0, 0], `${sPath}.rot`, paramLookup, usedParams, usedVars, error);

    let rampId = 0;
    let rampObj: CompiledRamp | null = null;
    if (item.ramp !== undefined) {
      if (typeof item.ramp !== "string" || !item.ramp.startsWith("@")) {
        error("E_TYPE", `${sPath}.ramp`, 'ramp は "@armor" のように @ 付きパレットランプ名で書きます。');
      } else {
        const rName = item.ramp.slice(1);
        const rKind = paletteLookup.getPaletteKind(rName);
        if (rKind !== "ramp") {
          const cand = suggest(rName, paletteLookup.allPaletteNames());
          error("E_PALETTE", `${sPath}.ramp`, `ランプ "@${rName}" が palette に定義されていません。`, cand ? `"@${cand}" ですか？` : undefined);
        } else {
          usedPalette.add(rName);
          // ランプ実体はコンパイル後の palette から解決するため、実行時 evalCtx.palette.ramps で引く
          // ただし CompiledVoxelShape には rampName 経由解決ができるよう color と同様にするか、下で実行時ルックアップする
          rampObj = { id: 0, name: rName, colors: [] };
        }
      }
    }

    let colorFn: ValueResolver<Rgba | null> = () => null;
    if (item.color !== undefined && item.color !== null) {
      if (typeof item.color !== "string") {
        error("E_TYPE", `${sPath}.color`, 'color は "#rrggbb" や "@ink" 等の色文字列で書きます。');
      } else {
        try {
          const ce = compileColorExpr(item.color, paramLookup, paletteLookup, true);
          emitExprWarnings(ce.warnings, `${sPath}.color`, paramLookup);
          for (const p of ce.usedParams) {
            if (p.startsWith("var:")) usedVars.add(p.slice(4));
            else usedParams.add(p);
          }
          for (const pl of ce.usedPalette) usedPalette.add(pl);
          colorFn = ce.eval;
        } catch (e) {
          const ee = e instanceof ExprError ? e : new ExprError(String(e));
          error("E_EXPR", `${sPath}.color`, ee.message, ee.hint);
        }
      }
    }

    const emissive = typeof item.emissive === "number" && Number.isFinite(item.emissive) ? Math.max(0, Math.min(255, Math.round(item.emissive))) : 0;
    const specular = typeof item.specular === "number" && Number.isFinite(item.specular) ? Math.max(0, Math.min(255, Math.round(item.specular))) : 0;
    const subtract = item.subtract === true;

    let pattern: VoxelPatternKind = "none";
    if (item.pattern !== undefined) {
      if (typeof item.pattern !== "string" || !VOXEL_PATTERNS.has(item.pattern as VoxelPatternKind)) {
        const cand = typeof item.pattern === "string" ? suggest(item.pattern, VOXEL_PATTERNS) : null;
        error(
          "E_TYPE",
          `${sPath}.pattern`,
          `未知の 3D 表面パターン ${JSON.stringify(item.pattern)} です。`,
          cand ? `"${cand}" ですか？ 候補: ${[...VOXEL_PATTERNS].join(" | ")}` : `候補: ${[...VOXEL_PATTERNS].join(" | ")}`,
        );
      } else {
        pattern = item.pattern as VoxelPatternKind;
      }
    }
    const patternScale =
      typeof item.patternScale === "number" && Number.isFinite(item.patternScale) && item.patternScale > 0
        ? Math.max(0.25, Math.min(6, item.patternScale))
        : 1;

    out.push({
      kind,
      pos: posFn,
      size: sizeFn,
      rot: rotFn,
      rampId,
      ramp: rampObj,
      color: colorFn,
      emissive,
      specular,
      subtract,
      pattern,
      patternScale,
    });
  }
  return out;
}

function compileSdfShapesList(
  raw: JsonValue,
  path: string,
  paramLookup: ParamTypeLookup,
  paletteLookup: PaletteTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  usedPalette: Set<string>,
  error: (code: string, path: string, message: string, hint?: string) => void,
): CompiledSdfShape[] {
  if (!Array.isArray(raw)) {
    error("E_TYPE", path, 'shapes は [{ "kind": "circle", "pos": [16, 16], "r": 8 }] の配列で書きます。');
    return [];
  }
  const numOr = (val: JsonValue | undefined, fallback: number, subPath: string): ValueResolver<number> => {
    if (val === undefined) return () => fallback;
    return compileAnimated<number>(
      val,
      subPath,
      true,
      (v, sp, allowTime) => compileNumAtom(v, sp, allowTime, paramLookup, usedParams, usedVars, error),
      (a, b, u) => a + (b - a) * u,
      paramLookup,
      usedParams,
      usedVars,
      error,
    );
  };
  const vec2Or = (val: JsonValue | undefined, fallback: Vec2, subPath: string): ValueResolver<Vec2> => {
    if (val === undefined) return () => fallback;
    return compileVec2Value(val, subPath, true, paramLookup, usedParams, usedVars, error);
  };

  const out: CompiledSdfShape[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const sPath = `${path}[${i}]`;
    if (!isObj(item)) {
      error("E_TYPE", sPath, "各 SDF 形状はオブジェクトで書きます。");
      continue;
    }
    for (const k of Object.keys(item)) {
      if (!SDF_SHAPE_KEYS.has(k)) {
        error("E_UNKNOWN_KEY", `${sPath}.${k}`, `SDF 形状に未知のキー "${k}" があります。`, `使えるキー: ${[...SDF_SHAPE_KEYS].join(", ")}`);
      }
    }
    const kindRaw = item.kind ?? "circle";
    if (typeof kindRaw !== "string" || !SDF_KINDS.has(kindRaw as SdfPrimitiveKind)) {
      const cand = typeof kindRaw === "string" ? suggest(kindRaw, SDF_KINDS) : null;
      error(
        "E_TYPE",
        `${sPath}.kind`,
        `未知の SDF 形状種別 ${JSON.stringify(kindRaw)} です。`,
        cand ? `"${cand}" ですか？ 候補: ${[...SDF_KINDS].join(" | ")}` : `候補: ${[...SDF_KINDS].join(" | ")}`,
      );
      continue;
    }
    const kind = kindRaw as SdfPrimitiveKind;

    const opRaw = item.op ?? "union";
    let op: SdfOp = "union";
    if (typeof opRaw !== "string" || !SDF_OPS.has(opRaw as SdfOp)) {
      const cand = typeof opRaw === "string" ? suggest(opRaw, SDF_OPS) : null;
      error(
        "E_TYPE",
        `${sPath}.op`,
        `未知の SDF 演算子 ${JSON.stringify(opRaw)} です。`,
        cand ? `"${cand}" ですか？ 候補: ${[...SDF_OPS].join(" | ")}` : `候補: ${[...SDF_OPS].join(" | ")}`,
      );
    } else {
      op = opRaw as SdfOp;
    }

    const smoothK = numOr(item.smoothK, 2.5, `${sPath}.smoothK`);
    const pos = vec2Or(item.pos, [16, 16], `${sPath}.pos`);
    const to = vec2Or(item.to, [24, 16], `${sPath}.to`);
    const size = vec2Or(item.size, [10, 10], `${sPath}.size`);
    const r = numOr(item.r, 6, `${sPath}.r`);
    const r2 = numOr(item.r2, 2.5, `${sPath}.r2`);
    const angle = numOr(item.angle, 0, `${sPath}.angle`);
    const cutOffset = vec2Or(item.cutOffset, [3, -2], `${sPath}.cutOffset`);
    const onion = numOr(item.onion, 0, `${sPath}.onion`);
    const spikes =
      typeof item.spikes === "number" && Number.isFinite(item.spikes) ? Math.max(3, Math.min(12, Math.round(item.spikes))) : 5;

    let points: ValueResolver<Point2D>[] | undefined;
    if (item.points !== undefined) {
      if (!Array.isArray(item.points) || item.points.length < 3) {
        error("E_TYPE", `${sPath}.points`, "polygon の points には 3 点以上の [x, y] 配列が必要です。");
      } else {
        points = [];
        for (let pi = 0; pi < item.points.length; pi++) {
          const pt = item.points[pi];
          const ptPath = `${sPath}.points[${pi}]`;
          if (!Array.isArray(pt) || pt.length !== 2) {
            error("E_TYPE", ptPath, "各頂点は [x, y] の 2 要素配列で書きます。");
            continue;
          }
          const xFn = compileNumAtom(pt[0]!, `${ptPath}[0]`, true, paramLookup, usedParams, usedVars, error);
          const yFn = compileNumAtom(pt[1]!, `${ptPath}[1]`, true, paramLookup, usedParams, usedVars, error);
          points.push((ctx) => ({ x: xFn(ctx), y: yFn(ctx) }));
        }
      }
    }

    let rampObj: CompiledRamp | null = null;
    if (item.ramp !== undefined && item.ramp !== "") {
      if (typeof item.ramp !== "string" || !item.ramp.startsWith("@")) {
        error("E_TYPE", `${sPath}.ramp`, 'ramp は "@gold" のように @ 付きパレットランプ名で書きます。');
      } else {
        const rName = item.ramp.slice(1);
        if (paletteLookup.getPaletteKind(rName) !== "ramp") {
          const cand = suggest(rName, paletteLookup.allPaletteNames());
          error("E_PALETTE", `${sPath}.ramp`, `ランプ "@${rName}" が palette に定義されていません。`, cand ? `"@${cand}" ですか？` : undefined);
        } else {
          usedPalette.add(rName);
          rampObj = { id: 0, name: rName, colors: [] };
        }
      }
    }

    out.push({
      kind,
      op,
      smoothK,
      pos,
      to,
      size,
      r,
      r2,
      angle,
      ...(points ? { points } : {}),
      spikes,
      cutOffset,
      onion,
      ramp: rampObj,
    });
  }
  return out;
}

function compilePixelList(
  raw: JsonValue,
  path: string,
  paramLookup: ParamTypeLookup,
  paletteLookup: PaletteTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  usedPalette: Set<string>,
  error: (code: string, path: string, message: string, hint?: string) => void,
): CompiledPixelPatchItem[] {
  if (!Array.isArray(raw)) {
    error("E_TYPE", path, "pixels は [[x, y, color], ...] の配列で書きます。");
    return [];
  }
  const out: CompiledPixelPatchItem[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    const ePath = `${path}[${i}]`;
    if (!Array.isArray(entry) || entry.length !== 3) {
      error("E_TYPE", ePath, "各画素指定は [x, y, color] の 3 要素配列で書きます（消去は color に null）。");
      continue;
    }
    const xFn = compileNumAtom(entry[0]!, `${ePath}[0]`, true, paramLookup, usedParams, usedVars, error);
    const yFn = compileNumAtom(entry[1]!, `${ePath}[1]`, true, paramLookup, usedParams, usedVars, error);
    const cRaw = entry[2];
    let cFn: ValueResolver<Rgba | null>;
    if (cRaw === null || cRaw === "transparent") {
      cFn = () => null;
    } else if (typeof cRaw === "string") {
      try {
        const ce = compileColorExpr(cRaw, paramLookup, paletteLookup, true);
        emitExprWarnings(ce.warnings, `${ePath}[2]`, paramLookup);
        for (const p of ce.usedParams) {
          if (p.startsWith("var:")) usedVars.add(p.slice(4));
          else usedParams.add(p);
        }
        for (const pl of ce.usedPalette) usedPalette.add(pl);
        cFn = ce.eval;
      } catch (e) {
        const ee = e instanceof ExprError ? e : new ExprError(String(e));
        error("E_EXPR", `${ePath}[2]`, ee.message, ee.hint);
        continue;
      }
    } else {
      error("E_TYPE", `${ePath}[2]`, '色は文字列（"#ffffff", "@ink", "@ramp[2]"）または null（消去）で書きます。');
      continue;
    }
    out.push({ x: xFn, y: yFn, color: cFn, rampId: 0 });
  }
  return out;
}

export function formatPaletteSummary(palette: CompiledPalette): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of palette.colors) out[k] = formatHexColor(v);
  for (const [k, v] of palette.ramps) out[k] = v.colors.map(formatHexColor);
  return out;
}

export type { NodeDef };
