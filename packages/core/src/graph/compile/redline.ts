// E1: 出自逆追跡・多層赤入れコンパイラ（redlines / style.corrections）の検証・コンパイル。
// style.ts では生スペックのみパースし、compile.ts で有効パレット確定後に @palette / @ramp[i] を解決する。

import { parseHexColor } from "../color";
import {
  REDLINE_CURVATURES,
  REDLINE_NORMAL_DIRS,
  REDLINE_SCOPES,
  type CompiledRedlineAction,
  type CompiledRedlineCorrection,
  type CompiledRedlineGoldenPin,
  type CompiledRedlinesConfig,
  type RawRedlineActionSpec,
  type RawRedlineCorrectionSpec,
  type RawRedlineGoldenPin,
  type RedlineCurvature,
  type RedlineExcludeSpec,
  type RedlineMatchSpec,
  type RedlineNormalDir,
  type RedlineScope,
} from "../redline-types";
import { PROVENANCE_LABELS, SHADE_MATERIALS, type ProvenanceCode, type ShadeMaterial } from "../surface-types";
import type { CompiledPalette, Direction4, JsonObject, JsonValue, Rgba } from "../types";
import { checkKeys, isObj, type CompileIssueFn } from "./constants";

const REDLINES_KEYS = new Set(["maxRules", "corrections"]);
const CORRECTION_KEYS = new Set(["id", "scope", "disabled", "match", "action", "goldenPins"]);
const MATCH_KEYS = new Set([
  "asset",
  "clip",
  "frame",
  "part",
  "material",
  "provenanceIn",
  "rampStep",
  "normalDir",
  "curvature",
  "adjacentPart",
  "relPos",
  "exclude",
]);
const EXCLUDE_KEYS = new Set(["asset", "clip", "frame", "part", "relPos"]);
const ACTION_KEYS = new Set(["kind", "delta", "color"]);
const PIN_KEYS = new Set(["asset", "clip", "direction", "variant", "locale", "frame", "x", "y", "expected"]);
const DIR4_SET = new Set<string>(["down", "right", "up", "left"]);
const SCOPE_SET = new Set<string>(REDLINE_SCOPES);
const NORMAL_DIR_SET = new Set<string>(REDLINE_NORMAL_DIRS);
const CURVATURE_SET = new Set<string>(REDLINE_CURVATURES);
const MATERIAL_SET = new Set<string>(SHADE_MATERIALS);
const PROV_NAME_TO_CODE = new Map<string, ProvenanceCode>(
  PROVENANCE_LABELS.map((label, idx) => [label, idx as ProvenanceCode]),
);
const RAMP_IDX_RE = /^@([a-zA-Z0-9_]+)\[(\d+)\]$/;

export interface ResolvedRedlineColor {
  color: Rgba;
  rampId: number;
  rampStep: number;
}

/** `#rrggbb` / `@color` / `@ramp` / `@ramp[i]` を有効パレットから解決し、usedPalette へ登録する。 */
export function resolveRedlineColorRef(
  raw: string,
  palette: CompiledPalette,
  usedPalette?: Set<string>,
): ResolvedRedlineColor | null {
  const m = RAMP_IDX_RE.exec(raw);
  if (m) {
    const name = m[1]!;
    const idx = Number.parseInt(m[2]!, 10);
    const ramp = palette.ramps.get(name);
    if (!ramp || idx < 0 || idx >= ramp.colors.length) return null;
    usedPalette?.add(name);
    return { color: ramp.colors[idx]!, rampId: ramp.id, rampStep: idx + 1 };
  }
  if (raw.startsWith("@")) {
    const name = raw.slice(1);
    const col = palette.colors.get(name);
    if (col) {
      usedPalette?.add(name);
      return { color: col, rampId: 0, rampStep: 0 };
    }
    const ramp = palette.ramps.get(name);
    if (ramp && ramp.colors.length > 0) {
      usedPalette?.add(name);
      return { color: ramp.colors[0]!, rampId: ramp.id, rampStep: 1 };
    }
    return null;
  }
  const hex = parseHexColor(raw);
  if (!hex) return null;
  return { color: hex, rampId: 0, rampStep: 0 };
}

function parseIntPair(raw: JsonValue | undefined, path: string, error: CompileIssueFn): readonly [number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 2 || typeof raw[0] !== "number" || typeof raw[1] !== "number" || !Number.isInteger(raw[0]) || !Number.isInteger(raw[1])) {
    error("E_TYPE", path, "整数 2 要素の配列 [x, y] で書きます。");
    return undefined;
  }
  return [raw[0], raw[1]];
}

function parseMatchSpec(raw: JsonValue | undefined, path: string, error: CompileIssueFn): RedlineMatchSpec | undefined {
  if (!isObj(raw)) {
    error("E_TYPE", path, "match はオブジェクトで書きます。");
    return undefined;
  }
  checkKeys(raw, MATCH_KEYS, path, error);
  let asset: string | undefined;
  if (raw.asset !== undefined) {
    if (typeof raw.asset !== "string" || !raw.asset.trim()) error("E_TYPE", `${path}.asset`, "asset は空でない文字列で書きます。");
    else asset = raw.asset;
  }
  let clip: string | undefined;
  if (raw.clip !== undefined) {
    if (typeof raw.clip !== "string" || !raw.clip.trim()) error("E_TYPE", `${path}.clip`, "clip は空でない文字列で書きます。");
    else clip = raw.clip;
  }
  let frame: number | undefined;
  if (raw.frame !== undefined) {
    if (typeof raw.frame !== "number" || !Number.isInteger(raw.frame) || raw.frame < 0) {
      error("E_TYPE", `${path}.frame`, "frame は 0 以上の整数で書きます。");
    } else frame = raw.frame;
  }
  let part: string | undefined;
  if (raw.part !== undefined) {
    if (typeof raw.part !== "string" || !raw.part.trim()) error("E_TYPE", `${path}.part`, "part は空でない文字列で書きます。");
    else part = raw.part;
  }
  let material: ShadeMaterial | undefined;
  if (raw.material !== undefined) {
    if (typeof raw.material !== "string" || !MATERIAL_SET.has(raw.material)) {
      error("E_TYPE", `${path}.material`, `未知の material "${String(raw.material)}" です。`, `指定可能: ${SHADE_MATERIALS.join(", ")}`);
    } else material = raw.material as ShadeMaterial;
  }
  let provenanceIn: ProvenanceCode[] | undefined;
  if (raw.provenanceIn !== undefined) {
    if (!Array.isArray(raw.provenanceIn) || raw.provenanceIn.length === 0) {
      error("E_TYPE", `${path}.provenanceIn`, "provenanceIn は 1 件以上の由来コード配列で書きます。");
    } else {
      provenanceIn = [];
      for (let i = 0; i < raw.provenanceIn.length; i++) {
        const it = raw.provenanceIn[i];
        if (typeof it === "number" && Number.isInteger(it) && it >= 0 && it < PROVENANCE_LABELS.length) {
          provenanceIn.push(it as ProvenanceCode);
        } else if (typeof it === "string" && PROV_NAME_TO_CODE.has(it)) {
          provenanceIn.push(PROV_NAME_TO_CODE.get(it)!);
        } else {
          error("E_TYPE", `${path}.provenanceIn[${i}]`, `未知の provenance "${String(it)}" です。`, `指定可能: ${PROVENANCE_LABELS.join(", ")}`);
        }
      }
    }
  }
  let rampStep: number | readonly [number, number] | undefined;
  if (raw.rampStep !== undefined) {
    if (typeof raw.rampStep === "number" && Number.isInteger(raw.rampStep) && raw.rampStep >= 0) {
      rampStep = raw.rampStep;
    } else if (
      Array.isArray(raw.rampStep) &&
      raw.rampStep.length === 2 &&
      typeof raw.rampStep[0] === "number" &&
      typeof raw.rampStep[1] === "number" &&
      Number.isInteger(raw.rampStep[0]) &&
      Number.isInteger(raw.rampStep[1]) &&
      raw.rampStep[0] >= 0 &&
      raw.rampStep[1] >= raw.rampStep[0]
    ) {
      rampStep = [raw.rampStep[0], raw.rampStep[1]];
    } else {
      error("E_TYPE", `${path}.rampStep`, "rampStep は 0 以上の整数または [min, max] で書きます。");
    }
  }
  let normalDir: RedlineNormalDir | undefined;
  if (raw.normalDir !== undefined) {
    if (typeof raw.normalDir !== "string" || !NORMAL_DIR_SET.has(raw.normalDir)) {
      error("E_TYPE", `${path}.normalDir`, `normalDir は ${REDLINE_NORMAL_DIRS.join(" / ")} のいずれかです。`);
    } else normalDir = raw.normalDir as RedlineNormalDir;
  }
  let curvature: RedlineCurvature | undefined;
  if (raw.curvature !== undefined) {
    if (typeof raw.curvature !== "string" || !CURVATURE_SET.has(raw.curvature)) {
      error("E_TYPE", `${path}.curvature`, `curvature は ${REDLINE_CURVATURES.join(" / ")} のいずれかです。`);
    } else curvature = raw.curvature as RedlineCurvature;
  }
  let adjacentPart: string | undefined;
  if (raw.adjacentPart !== undefined) {
    if (typeof raw.adjacentPart !== "string" || !raw.adjacentPart.trim()) {
      error("E_TYPE", `${path}.adjacentPart`, "adjacentPart は空でない文字列で書きます。");
    } else adjacentPart = raw.adjacentPart;
  }
  const relPos = raw.relPos !== undefined ? parseIntPair(raw.relPos, `${path}.relPos`, error) : undefined;

  let exclude: RedlineExcludeSpec[] | undefined;
  if (raw.exclude !== undefined) {
    if (!Array.isArray(raw.exclude)) {
      error("E_TYPE", `${path}.exclude`, "exclude は配列で書きます。");
    } else {
      exclude = [];
      for (let i = 0; i < raw.exclude.length; i++) {
        const ex = raw.exclude[i];
        const ep = `${path}.exclude[${i}]`;
        if (!isObj(ex)) {
          error("E_TYPE", ep, "exclude 要素はオブジェクトで書きます。");
          continue;
        }
        checkKeys(ex, EXCLUDE_KEYS, ep, error);
        let exAsset: string | undefined;
        if (ex.asset !== undefined) {
          if (typeof ex.asset !== "string" || !ex.asset.trim()) error("E_TYPE", `${ep}.asset`, "exclude.asset は空でない文字列で書きます。");
          else exAsset = ex.asset;
        }
        let exClip: string | undefined;
        if (ex.clip !== undefined) {
          if (typeof ex.clip !== "string" || !ex.clip.trim()) error("E_TYPE", `${ep}.clip`, "exclude.clip は空でない文字列で書きます。");
          else exClip = ex.clip;
        }
        let exFrame: number | undefined;
        if (ex.frame !== undefined) {
          if (typeof ex.frame !== "number" || !Number.isInteger(ex.frame) || ex.frame < 0) {
            error("E_TYPE", `${ep}.frame`, "exclude.frame は 0 以上の整数で書きます。");
          } else exFrame = ex.frame;
        }
        let exPart: string | undefined;
        if (ex.part !== undefined) {
          if (typeof ex.part !== "string" || !ex.part.trim()) error("E_TYPE", `${ep}.part`, "exclude.part は空でない文字列で書きます。");
          else exPart = ex.part;
        }
        const exRel = ex.relPos !== undefined ? parseIntPair(ex.relPos, `${ep}.relPos`, error) : undefined;
        if (
          exAsset === undefined &&
          exClip === undefined &&
          exFrame === undefined &&
          exPart === undefined &&
          exRel === undefined
        ) {
          error("E_SCHEMA", ep, "exclude 要素には 1 つ以上の絞り込み条件（asset / clip / frame / part / relPos）が必要です。");
          continue;
        }
        exclude.push({
          ...(exAsset !== undefined ? { asset: exAsset } : {}),
          ...(exClip !== undefined ? { clip: exClip } : {}),
          ...(exFrame !== undefined ? { frame: exFrame } : {}),
          ...(exPart !== undefined ? { part: exPart } : {}),
          ...(exRel ? { relPos: exRel } : {}),
        });
      }
    }
  }

  return {
    ...(asset ? { asset } : {}),
    ...(clip ? { clip } : {}),
    ...(frame !== undefined ? { frame } : {}),
    ...(part ? { part } : {}),
    ...(material ? { material } : {}),
    ...(provenanceIn ? { provenanceIn } : {}),
    ...(rampStep !== undefined ? { rampStep } : {}),
    ...(normalDir ? { normalDir } : {}),
    ...(curvature ? { curvature } : {}),
    ...(adjacentPart ? { adjacentPart } : {}),
    ...(relPos ? { relPos } : {}),
    ...(exclude ? { exclude } : {}),
  };
}

function parseActionSpec(raw: JsonValue | undefined, path: string, error: CompileIssueFn): RawRedlineActionSpec | undefined {
  if (!isObj(raw)) {
    error("E_TYPE", path, "action はオブジェクトで書きます。");
    return undefined;
  }
  checkKeys(raw, ACTION_KEYS, path, error);
  const kind = raw.kind;
  if (kind === "rampShift") {
    if (typeof raw.delta !== "number" || !Number.isInteger(raw.delta) || raw.delta === 0 || Math.abs(raw.delta) > 8) {
      error("E_TYPE", `${path}.delta`, "rampShift.delta は -8..8 の 0 でない整数で書きます。");
      return undefined;
    }
    return { kind: "rampShift", delta: raw.delta };
  }
  if (kind === "setColor" || kind === "fill") {
    if (typeof raw.color !== "string" || !raw.color.trim()) {
      error("E_TYPE", `${path}.color`, `${kind}.color は色文字列（#rrggbb / @palette / @ramp[i]）で書きます。`);
      return undefined;
    }
    return { kind, color: raw.color };
  }
  if (kind === "erase" || kind === "lock") {
    return { kind };
  }
  error("E_TYPE", `${path}.kind`, `未知の action.kind "${String(kind)}" です。`, "指定可能: rampShift, setColor, fill, erase, lock");
  return undefined;
}

function parseRawPin(raw: JsonValue, path: string, error: CompileIssueFn): RawRedlineGoldenPin | undefined {
  if (!isObj(raw)) {
    error("E_TYPE", path, "goldenPins 要素はオブジェクトで書きます。");
    return undefined;
  }
  checkKeys(raw, PIN_KEYS, path, error);
  if (typeof raw.frame !== "number" || !Number.isInteger(raw.frame) || raw.frame < 0) {
    error("E_TYPE", `${path}.frame`, "frame は 0 以上の整数で書きます。");
    return undefined;
  }
  if (typeof raw.x !== "number" || !Number.isInteger(raw.x) || raw.x < 0) {
    error("E_TYPE", `${path}.x`, "x は 0 以上の整数で書きます。");
    return undefined;
  }
  if (typeof raw.y !== "number" || !Number.isInteger(raw.y) || raw.y < 0) {
    error("E_TYPE", `${path}.y`, "y は 0 以上の整数で書きます。");
    return undefined;
  }
  if (typeof raw.expected !== "string" || !raw.expected.trim()) {
    error("E_TYPE", `${path}.expected`, 'expected は色文字列または "transparent" で書きます。');
    return undefined;
  }
  let direction: Direction4 | undefined;
  if (raw.direction !== undefined) {
    if (typeof raw.direction !== "string" || !DIR4_SET.has(raw.direction)) {
      error("E_TYPE", `${path}.direction`, "direction は down / right / up / left のいずれかです。");
    } else direction = raw.direction as Direction4;
  }
  let pinAsset: string | undefined;
  if (raw.asset !== undefined) {
    if (typeof raw.asset !== "string" || !raw.asset.trim()) error("E_TYPE", `${path}.asset`, "goldenPin.asset は空でない文字列で書きます。");
    else pinAsset = raw.asset;
  }
  let pinClip: string | undefined;
  if (raw.clip !== undefined) {
    if (typeof raw.clip !== "string" || !raw.clip.trim()) error("E_TYPE", `${path}.clip`, "goldenPin.clip は空でない文字列で書きます。");
    else pinClip = raw.clip;
  }
  let pinVariant: string | undefined;
  if (raw.variant !== undefined) {
    if (typeof raw.variant !== "string" || !raw.variant.trim()) error("E_TYPE", `${path}.variant`, "goldenPin.variant は空でない文字列で書きます。");
    else pinVariant = raw.variant;
  }
  let pinLocale: string | undefined;
  if (raw.locale !== undefined) {
    if (typeof raw.locale !== "string" || !raw.locale.trim()) error("E_TYPE", `${path}.locale`, "goldenPin.locale は空でない文字列で書きます。");
    else pinLocale = raw.locale;
  }
  return {
    ...(pinAsset !== undefined ? { asset: pinAsset } : {}),
    ...(pinClip !== undefined ? { clip: pinClip } : {}),
    ...(direction ? { direction } : {}),
    ...(pinVariant !== undefined ? { variant: pinVariant } : {}),
    ...(pinLocale !== undefined ? { locale: pinLocale } : {}),
    frame: raw.frame,
    x: raw.x,
    y: raw.y,
    expected: raw.expected,
  };
}

/** `pxgraph.style.json` や `*.px.json` の `corrections` 配列を生スペックとして検証パースする。 */
export function parseRawRedlineCorrections(
  raw: JsonValue | undefined,
  path: string,
  source: "style" | "parent" | "graph",
  error: CompileIssueFn,
): RawRedlineCorrectionSpec[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    error("E_TYPE", path, "corrections は配列で書きます。");
    return [];
  }
  const out: RawRedlineCorrectionSpec[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const ip = `${path}[${i}]`;
    if (!isObj(item)) {
      error("E_TYPE", ip, "corrections 要素はオブジェクトで書きます。");
      continue;
    }
    checkKeys(item, CORRECTION_KEYS, ip, error);
    if (typeof item.id !== "string" || !item.id.trim()) {
      error("E_TYPE", `${ip}.id`, "id は空でない文字列で書きます。");
      continue;
    }
    if (seen.has(item.id)) {
      error("E_REDLINE_DUP_ID", `${ip}.id`, `赤入れ規則 id "${item.id}" が重複しています。`, "各規則の id は一意にする。");
      continue;
    }
    seen.add(item.id);
    const disabled = item.disabled === true;
    if (item.disabled !== undefined && typeof item.disabled !== "boolean") {
      error("E_TYPE", `${ip}.disabled`, "disabled は真偽値で書きます。");
    }
    // 継承・スタイル由来規則の id 単位無効化トゥームストーン ({ id, disabled: true }) を許可
    if (disabled && item.scope === undefined && item.match === undefined && item.action === undefined) {
      out.push({
        id: item.id,
        scope: "asset-part",
        disabled: true,
        source,
        match: {},
        action: { kind: "lock" },
      });
      continue;
    }
    if (typeof item.scope !== "string" || !SCOPE_SET.has(item.scope)) {
      error("E_TYPE", `${ip}.scope`, `scope は ${REDLINE_SCOPES.join(" / ")} のいずれかです。`);
      continue;
    }
    const match = parseMatchSpec(item.match, `${ip}.match`, error);
    const action = parseActionSpec(item.action, `${ip}.action`, error);
    const pins: RawRedlineGoldenPin[] = [];
    if (item.goldenPins !== undefined) {
      if (!Array.isArray(item.goldenPins)) {
        error("E_TYPE", `${ip}.goldenPins`, "goldenPins は配列で書きます。");
      } else {
        for (let pi = 0; pi < item.goldenPins.length; pi++) {
          const parsedPin = parseRawPin(item.goldenPins[pi]!, `${ip}.goldenPins[${pi}]`, error);
          if (parsedPin) pins.push(parsedPin);
        }
      }
    }
    if (match && action) {
      out.push({
        id: item.id,
        scope: item.scope as RedlineScope,
        ...(disabled ? { disabled: true } : {}),
        source,
        match,
        action,
        ...(pins.length > 0 ? { goldenPins: pins } : {}),
      });
    }
  }
  return out;
}

/**
 * スタイル由来 `corrections` とグラフのトップレベル `redlines` を `id` 順マージし、
 * 有効パレット確定後に `@palette` / `@ramp[i]` を解決する。
 */
export function compileRedlinesSection(
  rawRedlines: JsonValue | undefined,
  styleCorrections: readonly RawRedlineCorrectionSpec[] | undefined,
  styleMaxRules: number | undefined,
  palette: CompiledPalette,
  usedPalette: Set<string>,
  error: CompileIssueFn,
  warn: CompileIssueFn,
): CompiledRedlinesConfig | undefined {
  let maxRules = styleMaxRules ?? 40;
  let graphRaw: RawRedlineCorrectionSpec[] = [];

  if (rawRedlines !== undefined) {
    if (!isObj(rawRedlines)) {
      error("E_TYPE", "redlines", "redlines はオブジェクトで書きます。", '{ "maxRules": 40, "corrections": [...] }');
      return undefined;
    }
    checkKeys(rawRedlines as JsonObject, REDLINES_KEYS, "redlines", error);
    if (rawRedlines.maxRules !== undefined) {
      if (typeof rawRedlines.maxRules !== "number" || !Number.isInteger(rawRedlines.maxRules) || rawRedlines.maxRules < 1 || rawRedlines.maxRules > 200) {
        error("E_TYPE", "redlines.maxRules", "maxRules は 1..200 の整数で書きます。");
      } else {
        maxRules = rawRedlines.maxRules;
      }
    }
    graphRaw = parseRawRedlineCorrections(rawRedlines.corrections, "redlines.corrections", "graph", error);
  }

  // id 単位マージ: style < graph（同名 id は後側で上書き、disabled: true で無効化）
  const merged = new Map<string, RawRedlineCorrectionSpec>();
  for (const r of styleCorrections ?? []) merged.set(r.id, r);
  for (const r of graphRaw) merged.set(r.id, r);

  const activeRaw = [...merged.values()].filter((r) => !r.disabled);
  if (activeRaw.length === 0) return undefined;

  if (activeRaw.length > maxRules) {
    warn(
      "W_REDLINE_RULE_CAP",
      "redlines.corrections",
      `赤入れ規則数 (${activeRaw.length}) が推奨上限 (${maxRules}) を超えています。`,
      "共通する規則を resolveGrammar やパラメータへ統合してください。",
    );
  }

  const compiled: CompiledRedlineCorrection[] = [];
  for (let i = 0; i < activeRaw.length; i++) {
    const r = activeRaw[i]!;
    const rp = r.source === "style" ? `style.corrections[${r.id}]` : `redlines.corrections[${r.id}]`;
    let action: CompiledRedlineAction | undefined;
    if (r.action.kind === "setColor" || r.action.kind === "fill") {
      const resolved = resolveRedlineColorRef(r.action.color, palette, usedPalette);
      if (!resolved) {
        error(
          "E_PALETTE",
          `${rp}.action.color`,
          `赤入れ規則 "${r.id}" の色 "${r.action.color}" をパレットから解決できません。`,
          "#rrggbb、@パレット名、または @ランプ名[段] を指定してください。",
        );
        continue;
      }
      if (resolved.color[3] !== 255) {
        error(
          "E_PALETTE",
          `${rp}.action.color`,
          `赤入れ規則 "${r.id}" の ${r.action.kind} には完全不透明色（alpha=255）を指定してください（透明化は action.kind="erase" を使用）。`,
          "#rrggbb または不透明なパレット参照を指定してください。",
        );
        continue;
      }
      action = {
        kind: r.action.kind,
        color: resolved.color,
        rampId: resolved.rampId,
        rampStep: resolved.rampStep,
        colorSpec: r.action.color,
      };
    } else {
      action = r.action;
    }

    const pins: CompiledRedlineGoldenPin[] = [];
    for (let pi = 0; pi < (r.goldenPins?.length ?? 0); pi++) {
      const p = r.goldenPins![pi]!;
      if (p.expected === "transparent") {
        pins.push({ ...p, expected: null, expectedSpec: p.expected });
      } else {
        const rc = resolveRedlineColorRef(p.expected, palette, usedPalette);
        if (!rc) {
          error("E_PALETTE", `${rp}.goldenPins[${pi}].expected`, `回帰ピンの色 "${p.expected}" を解決できません。`);
          continue;
        }
        pins.push({ ...p, expected: rc.color, expectedSpec: p.expected });
      }
    }

    if (!action) continue;
    compiled.push({
      id: r.id,
      scope: r.scope,
      source: r.source ?? "graph",
      match: r.match,
      action,
      goldenPins: pins,
    });
  }

  return compiled.length > 0 ? { maxRules, corrections: compiled } : undefined;
}
