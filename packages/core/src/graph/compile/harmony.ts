// E4: 時間再構成・特別作画つき「ハーモニー静止融解」決め絵エンジンのコンパイラ。
// グラフ (*.px.json) とシーン (*.scene.px.json) の両方の `harmony` セクションを共通検証する。

import { parseHexColor } from "../color";
import {
  DEFAULT_HARMONY_THRESHOLDS,
  HARMONY_DABRASHI_MODES,
  HARMONY_LOCK_KINDS,
  HARMONY_STYLES,
  type CompiledHarmonyConfig,
  type CompiledHarmonyExposure,
  type CompiledHarmonyLock,
  type CompiledHarmonyPreset,
  type CompiledHarmonyScarTarget,
  type CompiledHarmonySpecialDrawing,
  type CompiledHarmonyThresholds,
  type HarmonyDabrashiMode,
  type HarmonyLockKind,
  type HarmonyStyle,
} from "../harmony-types";
import type { CompiledContactDef, CompiledDrawingVariant } from "../surface-types";
import type { CompiledPalette, JsonObject, JsonValue, Rgba } from "../types";
import { checkKeys, isObj, type CompileIssueFn } from "./constants";
import { resolveRedlineColorRef } from "./redline";

const HARMONY_ROOT_KEYS = new Set(["presets"]);
const PRESET_KEYS = new Set([
  "anchor",
  "heroEntity",
  "threatEntities",
  "criticalParts",
  "exposures",
  "locks",
  "specialDrawings",
  "style",
  "palette",
  "strokeAngleDeg",
  "enterFrames",
  "holdFrames",
  "exitFrames",
  "dabrashi",
  "exitDeconstruct",
  "seed",
  "fallbackThresholds",
  "scarTarget",
]);
const EXPOSURE_KEYS = new Set(["part", "offset", "range", "priority"]);
const LOCK_KEYS = new Set(["part", "kind", "name", "maxDriftPx"]);
const SPECIAL_DRAWING_KEYS = new Set(["drawing", "node"]);
const THRESHOLD_KEYS = new Set([
  "minHeroAreaPx",
  "minHeroVisibility",
  "maxEdgeClipRatio",
  "maxOverlapRatio",
  "minCriticalPartVisibility",
]);
const SCAR_TARGET_KEYS = new Set(["tilemap", "entityId"]);

const STYLE_SET = new Set<string>(HARMONY_STYLES);
const DABRASHI_SET = new Set<string>(HARMONY_DABRASHI_MODES);
const LOCK_KIND_SET = new Set<string>(HARMONY_LOCK_KINDS);

export interface CompileHarmonyContext {
  mode: "graph" | "scene";
  frames: number;
  maxFrames?: number;
  palette?: CompiledPalette;
  usedPalette?: Set<string>;
  nodeIds?: ReadonlySet<string>;
  partInstances?: ReadonlyMap<string, { outNodeId: string }>;
  drawings?: ReadonlyMap<string, ReadonlyMap<string, CompiledDrawingVariant>>;
  contacts?: ReadonlyMap<string, CompiledContactDef>;
  socketNames?: ReadonlySet<string>;
  entityIds?: ReadonlySet<string>;
  tilemapNames?: ReadonlySet<string>;
  referencedNodes?: Set<string>;
}

function parseRatio(raw: JsonValue | undefined, fallback: number, path: string, error: CompileIssueFn): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 1) {
    error("E_TYPE", path, "0..1 の数値で書きます。");
    return fallback;
  }
  return raw;
}

function parseNonNegInt(raw: JsonValue | undefined, fallback: number, max: number, path: string, error: CompileIssueFn): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > max) {
    error("E_TYPE", path, `0..${max} の整数で書きます。`);
    return fallback;
  }
  return raw;
}

/** グラフ／シーン共通のトップレベル `harmony` セクションを検証・コンパイルする。 */
export function compileHarmonySection(
  raw: JsonValue | undefined,
  ctx: CompileHarmonyContext,
  error: CompileIssueFn,
): CompiledHarmonyConfig | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw)) {
    error("E_TYPE", "harmony", 'harmony は { "presets": { ... } } のオブジェクトで書きます。');
    return undefined;
  }
  checkKeys(raw as JsonObject, HARMONY_ROOT_KEYS, "harmony", error);
  if (!isObj(raw.presets) || Object.keys(raw.presets).length === 0) {
    error("E_SCHEMA", "harmony.presets", "harmony.presets には 1 つ以上のプリセット定義が必要です。");
    return undefined;
  }

  const presets = new Map<string, CompiledHarmonyPreset>();
  for (const [presetId, pRaw] of Object.entries(raw.presets)) {
    const pp = `harmony.presets.${presetId}`;
    if (!isObj(pRaw)) {
      error("E_TYPE", pp, "プリセットはオブジェクトで書きます。");
      continue;
    }
    checkKeys(pRaw, PRESET_KEYS, pp, error);

    // anchor（クリップ群を含む最大フレーム数に対して検証）
    const maxAnchorFrames = Math.max(1, ctx.maxFrames ?? ctx.frames);
    let anchor: "impact" | number = "impact";
    if (pRaw.anchor !== undefined) {
      if (pRaw.anchor === "impact") {
        anchor = "impact";
      } else if (typeof pRaw.anchor === "number" && Number.isInteger(pRaw.anchor) && pRaw.anchor >= 0 && pRaw.anchor < maxAnchorFrames) {
        anchor = pRaw.anchor;
      } else {
        error("E_RANGE", `${pp}.anchor`, `anchor は "impact" または 0..${Math.max(0, maxAnchorFrames - 1)} の整数で書きます。`);
      }
    }

    // scene selectors
    let heroEntity: string | undefined;
    if (pRaw.heroEntity !== undefined) {
      if (typeof pRaw.heroEntity !== "string" || !pRaw.heroEntity.trim()) {
        error("E_TYPE", `${pp}.heroEntity`, "heroEntity は空でない文字列で書きます。");
      } else if (ctx.mode === "scene" && ctx.entityIds && !ctx.entityIds.has(pRaw.heroEntity)) {
        error("E_HARMONY_REF", `${pp}.heroEntity`, `エンティティ "${pRaw.heroEntity}" がシーンに存在しません。`);
      } else {
        heroEntity = pRaw.heroEntity;
      }
    }

    let threatEntities: string[] | undefined;
    if (pRaw.threatEntities !== undefined) {
      if (!Array.isArray(pRaw.threatEntities)) {
        error("E_TYPE", `${pp}.threatEntities`, "threatEntities は文字列配列で書きます。");
      } else {
        threatEntities = [];
        for (let i = 0; i < pRaw.threatEntities.length; i++) {
          const eid = pRaw.threatEntities[i];
          if (typeof eid !== "string" || !eid.trim()) {
            error("E_TYPE", `${pp}.threatEntities[${i}]`, "文字列で書きます。");
          } else if (ctx.mode === "scene" && ctx.entityIds && !ctx.entityIds.has(eid)) {
            error("E_HARMONY_REF", `${pp}.threatEntities[${i}]`, `エンティティ "${eid}" が存在しません。`);
          } else {
            threatEntities.push(eid);
          }
        }
      }
    }

    let criticalParts: string[] | undefined;
    if (pRaw.criticalParts !== undefined) {
      if (!Array.isArray(pRaw.criticalParts) || pRaw.criticalParts.some((c) => typeof c !== "string" || !c.trim())) {
        error("E_TYPE", `${pp}.criticalParts`, "criticalParts は空でない部位名配列で書きます。");
      } else {
        criticalParts = pRaw.criticalParts as string[];
      }
    }

    // exposures
    const exposures: CompiledHarmonyExposure[] = [];
    if (pRaw.exposures !== undefined) {
      if (!Array.isArray(pRaw.exposures)) {
        error("E_TYPE", `${pp}.exposures`, "exposures は配列で書きます。");
      } else {
        for (let i = 0; i < pRaw.exposures.length; i++) {
          const ex = pRaw.exposures[i];
          const ep = `${pp}.exposures[${i}]`;
          if (!isObj(ex)) {
            error("E_TYPE", ep, "exposure 要素はオブジェクトで書きます。");
            continue;
          }
          checkKeys(ex, EXPOSURE_KEYS, ep, error);
          if (typeof ex.part !== "string" || !ex.part.trim()) {
            error("E_TYPE", `${ep}.part`, "part は空でない文字列で書きます。");
            continue;
          }
          let offset: number | undefined;
          let range: readonly [number, number] | undefined;
          if (ex.offset !== undefined) {
            if (typeof ex.offset !== "number" || !Number.isInteger(ex.offset) || Math.abs(ex.offset) > 32) {
              error("E_TYPE", `${ep}.offset`, "offset は -32..32 の整数で書きます。");
            } else offset = ex.offset;
          }
          if (ex.range !== undefined) {
            if (
              !Array.isArray(ex.range) ||
              ex.range.length !== 2 ||
              typeof ex.range[0] !== "number" ||
              typeof ex.range[1] !== "number" ||
              !Number.isInteger(ex.range[0]) ||
              !Number.isInteger(ex.range[1]) ||
              ex.range[0] > ex.range[1] ||
              Math.abs(ex.range[0]) > 32 ||
              Math.abs(ex.range[1]) > 32
            ) {
              error("E_TYPE", `${ep}.range`, "range は [min, max] (-32..32, min <= max) の整数配列で書きます。");
            } else range = [ex.range[0], ex.range[1]];
          }
          const priority =
            typeof ex.priority === "number" && Number.isFinite(ex.priority) ? ex.priority : 1;
          exposures.push({
            part: ex.part,
            ...(offset !== undefined ? { offset } : {}),
            ...(range ? { range } : {}),
            priority,
          });
        }
      }
    }

    // locks
    const locks: CompiledHarmonyLock[] = [];
    if (pRaw.locks !== undefined) {
      if (!Array.isArray(pRaw.locks)) {
        error("E_TYPE", `${pp}.locks`, "locks は配列で書きます。");
      } else {
        for (let i = 0; i < pRaw.locks.length; i++) {
          const lk = pRaw.locks[i];
          const lp = `${pp}.locks[${i}]`;
          if (!isObj(lk)) {
            error("E_TYPE", lp, "lock 要素はオブジェクトで書きます。");
            continue;
          }
          checkKeys(lk, LOCK_KEYS, lp, error);
          if (typeof lk.part !== "string" || !lk.part.trim()) {
            error("E_TYPE", `${lp}.part`, "lock.part（移動対象部位名）は必須です。");
            continue;
          }
          if (typeof lk.kind !== "string" || !LOCK_KIND_SET.has(lk.kind)) {
            error("E_TYPE", `${lp}.kind`, `kind は ${HARMONY_LOCK_KINDS.join(" / ")} のいずれかです。`);
            continue;
          }
          if (typeof lk.name !== "string" || !lk.name.trim()) {
            error("E_TYPE", `${lp}.name`, "lock.name は空でない文字列で書きます。");
            continue;
          }
          if (lk.kind === "contact" && ctx.contacts && !ctx.contacts.has(lk.name)) {
            error("E_HARMONY_REF", `${lp}.name`, `contact "${lk.name}" が定義されていません。`);
          }
          if (lk.kind === "socket" && ctx.mode === "graph" && ctx.socketNames && !ctx.socketNames.has(lk.name)) {
            error("E_HARMONY_REF", `${lp}.name`, `socket / bone "${lk.name}" が定義されていません。`);
          }
          const maxDriftPx = parseNonNegInt(lk.maxDriftPx, 1, 16, `${lp}.maxDriftPx`, error);
          locks.push({ part: lk.part, kind: lk.kind as HarmonyLockKind, name: lk.name, maxDriftPx });
        }
      }
    }

    // specialDrawings (判別共用体: { drawing: "part.variant" } | { node: "nodeId" })
    const specialDrawings = new Map<string, CompiledHarmonySpecialDrawing>();
    if (pRaw.specialDrawings !== undefined) {
      if (!isObj(pRaw.specialDrawings)) {
        error("E_TYPE", `${pp}.specialDrawings`, "specialDrawings は { part: { node } | { drawing } } のオブジェクトで書きます。");
      } else {
        for (const [partName, sdRaw] of Object.entries(pRaw.specialDrawings)) {
          const sp = `${pp}.specialDrawings.${partName}`;
          if (!isObj(sdRaw)) {
            error("E_TYPE", sp, 'specialDrawings の値は { "node": "nodeId" } または { "drawing": "part.variant" } で書きます。');
            continue;
          }
          checkKeys(sdRaw, SPECIAL_DRAWING_KEYS, sp, error);
          const hasDrawing = sdRaw.drawing !== undefined;
          const hasNode = sdRaw.node !== undefined;
          if (hasDrawing === hasNode) {
            error("E_SCHEMA", sp, '"drawing" と "node" のどちらか一方だけを指定してください。');
            continue;
          }
          if (hasNode) {
            if (typeof sdRaw.node !== "string" || !sdRaw.node.trim()) {
              error("E_TYPE", `${sp}.node`, "node は空でない文字列で書きます。");
              continue;
            }
            const partInst = ctx.partInstances?.get(sdRaw.node);
            if (ctx.mode === "graph" && ctx.nodeIds && !ctx.nodeIds.has(sdRaw.node) && !partInst) {
              error("E_HARMONY_REF", `${sp}.node`, `ノード "${sdRaw.node}" が存在しません。`);
              continue;
            }
            const resolvedNodeId = partInst ? partInst.outNodeId : sdRaw.node;
            ctx.referencedNodes?.add(resolvedNodeId);
            specialDrawings.set(partName, { kind: "node", nodeId: resolvedNodeId });
          } else if (typeof sdRaw.drawing === "string") {
            const dot = sdRaw.drawing.indexOf(".");
            const dPart = dot >= 0 ? sdRaw.drawing.slice(0, dot) : partName;
            const dVar = dot >= 0 ? sdRaw.drawing.slice(dot + 1) : sdRaw.drawing;
            const entry = ctx.drawings?.get(dPart)?.get(dVar);
            if (ctx.mode === "graph" && !entry) {
              error("E_HARMONY_REF", `${sp}.drawing`, `drawings.${dPart}.${dVar} が見つかりません。`);
              continue;
            }
            const resolvedNodeId = entry?.node ?? sdRaw.drawing;
            const pivotDelta: readonly [number, number] | undefined =
              entry?.pivot && entry?.basePivot
                ? [entry.basePivot[0] - entry.pivot[0], entry.basePivot[1] - entry.pivot[1]]
                : undefined;
            if (entry) ctx.referencedNodes?.add(entry.node);
            specialDrawings.set(partName, {
              kind: "drawing",
              part: dPart,
              variant: dVar,
              nodeId: resolvedNodeId,
              ...(pivotDelta ? { pivotDelta } : {}),
            });
          } else {
            error("E_TYPE", `${sp}.drawing`, 'drawing は "part.variant" 文字列で書きます。');
          }
        }
      }
    }

    // style & palette
    let style: HarmonyStyle = "woodblock";
    if (pRaw.style !== undefined) {
      if (typeof pRaw.style !== "string" || !STYLE_SET.has(pRaw.style)) {
        error("E_TYPE", `${pp}.style`, `style は ${HARMONY_STYLES.join(" / ")} のいずれかです。`);
      } else style = pRaw.style as HarmonyStyle;
    }

    let paletteCols: Rgba[] | undefined;
    let paletteSpecs: string[] | undefined;
    if (pRaw.palette !== undefined) {
      if (!Array.isArray(pRaw.palette) || pRaw.palette.length < 3 || pRaw.palette.length > 4) {
        error("E_TYPE", `${pp}.palette`, "harmony.palette は 3〜4 色の文字列配列で書きます。");
      } else {
        paletteCols = [];
        paletteSpecs = [];
        for (let i = 0; i < pRaw.palette.length; i++) {
          const cRaw = pRaw.palette[i];
          if (typeof cRaw !== "string") {
            error("E_TYPE", `${pp}.palette[${i}]`, "色文字列で書きます。");
            continue;
          }
          paletteSpecs.push(cRaw);
          if (ctx.palette) {
            const rc = resolveRedlineColorRef(cRaw, ctx.palette, ctx.usedPalette);
            if (!rc) error("E_PALETTE", `${pp}.palette[${i}]`, `色 "${cRaw}" を解決できません。`);
            else if (rc.color[3] !== 255) error("E_PALETTE", `${pp}.palette[${i}]`, "harmony.palette に半透明・透明色は指定できません。");
            else paletteCols.push(rc.color);
          } else {
            const hc = parseHexColor(cRaw);
            if (!hc) error("E_PALETTE", `${pp}.palette[${i}]`, `シーンの harmony.palette は #rrggbb 形式で書きます（"${cRaw}"）。`);
            else if (hc[3] !== 255) error("E_PALETTE", `${pp}.palette[${i}]`, "harmony.palette に半透明・透明色は指定できません。");
            else paletteCols.push(hc);
          }
        }
      }
    }

    let strokeAngleDeg: number | "auto" = "auto";
    if (pRaw.strokeAngleDeg !== undefined) {
      if (pRaw.strokeAngleDeg === "auto") {
        strokeAngleDeg = "auto";
      } else if (typeof pRaw.strokeAngleDeg === "number" && Number.isFinite(pRaw.strokeAngleDeg)) {
        strokeAngleDeg = pRaw.strokeAngleDeg;
      } else {
        error("E_TYPE", `${pp}.strokeAngleDeg`, 'strokeAngleDeg は "auto" または角度（数値）で書きます。');
      }
    }

    const enterFrames = parseNonNegInt(pRaw.enterFrames, 2, 16, `${pp}.enterFrames`, error);
    let holdFrames = 4;
    if (pRaw.holdFrames !== undefined) {
      if (typeof pRaw.holdFrames !== "number" || !Number.isInteger(pRaw.holdFrames) || pRaw.holdFrames < 1 || pRaw.holdFrames > 32) {
        error("E_TYPE", `${pp}.holdFrames`, "holdFrames は 1..32 の整数で書きます。");
      } else holdFrames = pRaw.holdFrames;
    }
    const exitFrames = parseNonNegInt(pRaw.exitFrames, 3, 16, `${pp}.exitFrames`, error);

    let dabrashi: HarmonyDabrashiMode = "none";
    if (pRaw.dabrashi !== undefined) {
      if (typeof pRaw.dabrashi !== "string" || !DABRASHI_SET.has(pRaw.dabrashi)) {
        error("E_TYPE", `${pp}.dabrashi`, `dabrashi は ${HARMONY_DABRASHI_MODES.join(" / ")} のいずれかです。`);
      } else dabrashi = pRaw.dabrashi as HarmonyDabrashiMode;
    }

    let exitDeconstruct = true;
    if (pRaw.exitDeconstruct !== undefined) {
      if (typeof pRaw.exitDeconstruct !== "boolean") error("E_TYPE", `${pp}.exitDeconstruct`, "exitDeconstruct は真偽値で書きます。");
      else exitDeconstruct = pRaw.exitDeconstruct;
    }

    const seed = parseNonNegInt(pRaw.seed, 1, 0x7fffffff, `${pp}.seed`, error);

    let thresholds: CompiledHarmonyThresholds = DEFAULT_HARMONY_THRESHOLDS;
    if (pRaw.fallbackThresholds !== undefined) {
      if (!isObj(pRaw.fallbackThresholds)) {
        error("E_TYPE", `${pp}.fallbackThresholds`, "fallbackThresholds はオブジェクトで書きます。");
      } else {
        checkKeys(pRaw.fallbackThresholds, THRESHOLD_KEYS, `${pp}.fallbackThresholds`, error);
        thresholds = {
          minHeroAreaPx: parseNonNegInt(pRaw.fallbackThresholds.minHeroAreaPx, DEFAULT_HARMONY_THRESHOLDS.minHeroAreaPx, 10000, `${pp}.fallbackThresholds.minHeroAreaPx`, error),
          minHeroVisibility: parseRatio(pRaw.fallbackThresholds.minHeroVisibility, DEFAULT_HARMONY_THRESHOLDS.minHeroVisibility, `${pp}.fallbackThresholds.minHeroVisibility`, error),
          maxEdgeClipRatio: parseRatio(pRaw.fallbackThresholds.maxEdgeClipRatio, DEFAULT_HARMONY_THRESHOLDS.maxEdgeClipRatio, `${pp}.fallbackThresholds.maxEdgeClipRatio`, error),
          maxOverlapRatio: parseRatio(pRaw.fallbackThresholds.maxOverlapRatio, DEFAULT_HARMONY_THRESHOLDS.maxOverlapRatio, `${pp}.fallbackThresholds.maxOverlapRatio`, error),
          minCriticalPartVisibility: parseRatio(pRaw.fallbackThresholds.minCriticalPartVisibility, DEFAULT_HARMONY_THRESHOLDS.minCriticalPartVisibility, `${pp}.fallbackThresholds.minCriticalPartVisibility`, error),
        };
      }
    }

    let scarTarget: CompiledHarmonyScarTarget | undefined;
    if (pRaw.scarTarget !== undefined) {
      if (ctx.mode !== "scene") {
        error("E_SCHEMA", `${pp}.scarTarget`, "scarTarget はシーン (*.scene.px.json) の harmony のみ指定できます。");
      } else if (!isObj(pRaw.scarTarget)) {
        error("E_TYPE", `${pp}.scarTarget`, "scarTarget はオブジェクトで書きます。");
      } else {
        checkKeys(pRaw.scarTarget, SCAR_TARGET_KEYS, `${pp}.scarTarget`, error);
        const tm = typeof pRaw.scarTarget.tilemap === "string" ? pRaw.scarTarget.tilemap : undefined;
        const eid = typeof pRaw.scarTarget.entityId === "string" ? pRaw.scarTarget.entityId : undefined;
        if (tm && ctx.tilemapNames && !ctx.tilemapNames.has(tm)) {
          error("E_HARMONY_REF", `${pp}.scarTarget.tilemap`, `タイルマップ "${tm}" が存在しません。`);
        }
        if (eid && ctx.entityIds && !ctx.entityIds.has(eid)) {
          error("E_HARMONY_REF", `${pp}.scarTarget.entityId`, `エンティティ "${eid}" が存在しません。`);
        }
        if (tm || eid) scarTarget = { ...(tm ? { tilemap: tm } : {}), ...(eid ? { entityId: eid } : {}) };
      }
    }

    presets.set(presetId, {
      id: presetId,
      anchor,
      ...(heroEntity ? { heroEntity } : {}),
      ...(threatEntities ? { threatEntities } : {}),
      ...(criticalParts ? { criticalParts } : {}),
      exposures,
      locks,
      specialDrawings,
      style,
      ...(paletteCols && paletteCols.length >= 3 ? { palette: paletteCols } : {}),
      ...(paletteSpecs ? { paletteSpecs } : {}),
      strokeAngleDeg,
      enterFrames,
      holdFrames,
      exitFrames,
      dabrashi,
      exitDeconstruct,
      seed,
      thresholds,
      ...(scarTarget ? { scarTarget } : {}),
    });
  }

  return presets.size > 0 ? { presets } : undefined;
}
