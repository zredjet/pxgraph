// グラフコンパイラの定数・共通バリデーションユーティリティ（リーフモジュール）。

import { parseHexColor } from "../color";
import type { ExprWarning, ParamTypeLookup } from "../expr";
import {
  LAYER_BLEND_MODES,
  VALID_CANVAS_EDGES,
  type HitboxKind,
  type JsonObject,
  type JsonValue,
  type LayerBlendMode,
  type LayerDitherMode,
  type ParamType,
  type Rgba,
  type SdfOp,
  type SdfPrimitiveKind,
  type Vec2,
  type VoxelPatternKind,
  type VoxelPrimitiveKind,
} from "../types";

export type CompileIssueFn = (code: string, path: string, message: string, hint?: string) => void;

export const IDENT_RE = /^[a-z][a-zA-Z0-9_]*$/;
export const VARIANT_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
export const TOP_KEYS = new Set([
  "version",
  "description",
  "extends",
  "style",
  "look",
  "motion",
  "directions",
  "events",
  "locales",
  "parallax",
  "canvas",
  "palette",
  "params",
  "vars",
  "rig",
  "drawings",
  "contacts",
  "slots",
  "sockets",
  "hitboxes",
  "variants",
  "clips",
  "transitions",
  "surface",
  "redlines",
  "harmony",
  "parts",
  "groups",
  "nodes",
  "layout",
  "lintIgnore",
]);
export const CANVAS_EDGE_SET = new Set<string>(VALID_CANVAS_EDGES);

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
  // R1 / R3 表面・接触診断警告
  "W_SURFACE_GAP_UNSATISFIED",
  "W_CONTACT_ANCHOR_DRIFT",
  // Phase 42 (E1-E5) 診断警告
  "W_REDLINE_RULE_CAP",
  "W_REDLINE_UNUSED",
  "W_VALUE_BUDGET_UNSATISFIED",
  "W_MACRO_FROZEN_CHUNK_DIRTY",
  "W_LOCALE_BEAT_MISMATCH",
  "W_DIALOGUE_MISSING_GLYPH",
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

export const GROUP_KEYS = new Set(["label", "color", "nodes", "collapsed"]);
export const PARALLAX_KEYS = new Set(["node", "name", "speed"]);
export const RIG_BONE_KEYS = new Set(["parent", "offset", "angle", "pivot", "ik", "spring"]);
export const RIG_IK_KEYS = new Set(["target", "len1", "len2", "bend"]);
export const RIG_SPRING_KEYS = new Set(["stiffness", "damping"]);
export const SLOT_OBJ_KEYS = new Set(["node", "z"]);
export const SOCKET_KEYS = new Set(["bone", "pos", "offset", "angle"]);
export const HITBOX_KEYS = new Set(["kind", "node", "pad", "rect", "visible"]);
export const HITBOX_KINDS = new Set<HitboxKind>(["hitbox", "hurtbox", "collider"]);
export const EVENT_KEYS = new Set(["frame", "name", "socket", "params"]);
export const VOXEL_KINDS = new Set<VoxelPrimitiveKind>(["box", "sphere", "cylinder", "cone", "pyramid"]);
export const VOXEL_PATTERNS = new Set<VoxelPatternKind>(["none", "panel", "rivets", "stripes", "checker", "brick", "vent"]);
export const VOXEL_SHAPE_KEYS = new Set(["kind", "pos", "size", "rot", "ramp", "color", "emissive", "specular", "subtract", "pattern", "patternScale"]);
export const SDF_KINDS = new Set<SdfPrimitiveKind>(["circle", "box", "roundedBox", "capsule", "polygon", "ring", "star", "crescent"]);
export const SDF_OPS = new Set<SdfOp>(["union", "smoothUnion", "subtract", "smoothSubtract", "intersect"]);
export const SDF_SHAPE_KEYS = new Set(["kind", "op", "smoothK", "pos", "to", "size", "r", "r2", "angle", "points", "spikes", "cutOffset", "onion", "ramp"]);
export const CLIP_KEYS = new Set(["description", "frames", "fps", "frameDurations", "loop", "anchor", "params", "motion", "events", "poses"]);
export const CANVAS_KEYS = new Set(["size", "frames", "fps", "frameDurations", "loop", "tile", "anchor", "allowSemiAlpha", "allowEdges", "allowBottomEdge"]);
export const PARAM_LONG_KEYS = new Set(["type", "value", "min", "max", "label"]);
export const PARAM_TYPES: readonly ParamType[] = ["int", "number", "bool", "vec2", "color"];
export const LAYER_MODES = new Set<LayerBlendMode>(LAYER_BLEND_MODES);
export const LAYER_DITHER_MODES = new Set<LayerDitherMode>([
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

export function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function emitExprWarnings(
  warnings: readonly ExprWarning[] | undefined,
  path: string,
  paramLookup: ParamTypeLookup,
): void {
  if (!warnings || !paramLookup.reportWarning) return;
  for (const w of warnings) {
    paramLookup.reportWarning(w.code, path, w.message, w.hint);
  }
}

export function parseOverrideValue(type: ParamType, raw: string): number | boolean | Vec2 | Rgba | null {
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

export function checkKeys(
  obj: JsonObject,
  allowed: ReadonlySet<string>,
  path: string,
  error: CompileIssueFn,
): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) {
      error("E_UNKNOWN_KEY", path ? `${path}.${k}` : k, `未知のキー "${k}" です。`, `許可されたキー: ${[...allowed].join(", ")}`);
    }
  }
}

export function parseParamLiteral(
  type: ParamType,
  raw: JsonValue,
  path: string,
  error: CompileIssueFn,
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
