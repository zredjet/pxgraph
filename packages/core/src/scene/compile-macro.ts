// E3: シーン `macroBrush` & `arrivalWaves[]` セクションの厳格検証・コンパイラ。

import { parseHexColor } from "../graph/color";
import { checkKeys, isObj, type CompileIssueFn } from "../graph/compile/constants";
import type { JsonObject, JsonValue, Rgba } from "../graph/types";
import {
  ARRIVAL_WAVE_KINDS,
  MACRO_DENSITY_MODES,
  MACRO_GUIDE_KINDS,
  MACRO_HISTORY_KINDS,
  type ArrivalWaveKind,
  type CompiledArrivalWave,
  type CompiledMacroBrush,
  type CompiledMacroDensityZone,
  type CompiledMacroGuide,
  type CompiledMacroHistoryStep,
  type MacroDensityMode,
  type MacroGuideKind,
  type MacroHistoryKind,
} from "./macro-types";

const MACRO_KEYS = new Set([
  "seed",
  "maxRadiusTiles",
  "chunkSizeTiles",
  "frozenChunks",
  "guides",
  "history",
  "densityZones",
  "sparseOutput",
]);
const GUIDE_KEYS = new Set(["id", "kind", "points", "widthPx", "strength", "color"]);
const HISTORY_KEYS = new Set(["id", "kind", "guideId", "tilemaps", "strength", "tiltDeg", "color", "darkColor"]);
const DENSITY_KEYS = new Set(["id", "rect", "mode"]);
const WAVE_KEYS = new Set([
  "id",
  "kind",
  "guideId",
  "origin",
  "target",
  "arriveFrame",
  "speedPxPerFrame",
  "pulseFrames",
  "restFrame",
  "entityIds",
  "bandColor",
  "bandWidthPx",
  "stopBeforeTargetPx",
]);

const GUIDE_KIND_SET = new Set<string>(MACRO_GUIDE_KINDS);
const HISTORY_KIND_SET = new Set<string>(MACRO_HISTORY_KINDS);
const DENSITY_MODE_SET = new Set<string>(MACRO_DENSITY_MODES);
const WAVE_KIND_SET = new Set<string>(ARRIVAL_WAVE_KINDS);

function parseVec2Pair(raw: JsonValue | undefined, path: string, error: CompileIssueFn): readonly [number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 2 || typeof raw[0] !== "number" || typeof raw[1] !== "number" || !Number.isFinite(raw[0]) || !Number.isFinite(raw[1])) {
    error("E_SCENE", path, "[x, y] の数値 2 要素配列で書きます。");
    return undefined;
  }
  return [raw[0], raw[1]];
}

function parseOptionalHex(raw: JsonValue | undefined, path: string, error: CompileIssueFn): Rgba | undefined {
  if (raw === undefined) return undefined;
  const col = typeof raw === "string" ? parseHexColor(raw) : null;
  if (!col) {
    error("E_SCENE", path, "色は #rrggbb 形式で書きます。");
    return undefined;
  }
  return col;
}

export function compileSceneMacroBrush(
  raw: JsonValue | undefined,
  tilemapNames: ReadonlySet<string>,
  error: CompileIssueFn,
): CompiledMacroBrush | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw)) {
    error("E_SCENE", "macroBrush", "macroBrush はオブジェクトで書きます。");
    return undefined;
  }
  checkKeys(raw as JsonObject, MACRO_KEYS, "macroBrush", error);

  const seed =
    typeof raw.seed === "number" && Number.isInteger(raw.seed) ? raw.seed : 1;
  if (raw.seed !== undefined && (typeof raw.seed !== "number" || !Number.isInteger(raw.seed))) {
    error("E_SCENE", "macroBrush.seed", "seed は整数で書きます。");
  }

  let maxRadiusTiles = 3;
  if (raw.maxRadiusTiles !== undefined) {
    if (typeof raw.maxRadiusTiles !== "number" || !Number.isInteger(raw.maxRadiusTiles) || raw.maxRadiusTiles < 1 || raw.maxRadiusTiles > 6) {
      error("E_SCENE", "macroBrush.maxRadiusTiles", "maxRadiusTiles は 1..6 の整数で書きます。");
    } else maxRadiusTiles = raw.maxRadiusTiles;
  }

  let chunkSizeTiles = 8;
  if (raw.chunkSizeTiles !== undefined) {
    if (typeof raw.chunkSizeTiles !== "number" || !Number.isInteger(raw.chunkSizeTiles) || raw.chunkSizeTiles < 2 || raw.chunkSizeTiles > 32) {
      error("E_SCENE", "macroBrush.chunkSizeTiles", "chunkSizeTiles は 2..32 の整数で書きます。");
    } else chunkSizeTiles = raw.chunkSizeTiles;
  }

  const frozenChunks = new Map<string, string>();
  if (raw.frozenChunks !== undefined) {
    if (!isObj(raw.frozenChunks)) {
      error("E_SCENE", "macroBrush.frozenChunks", 'frozenChunks は { "tilemap:cx,cy": "hash" } のオブジェクトで書きます。');
    } else {
      for (const [k, v] of Object.entries(raw.frozenChunks)) {
        if (typeof v !== "string" || !v.trim()) {
          error("E_SCENE", `macroBrush.frozenChunks.${k}`, "チャンクハッシュ文字列で書きます。");
          continue;
        }
        frozenChunks.set(k, v);
      }
    }
  }

  const guides: CompiledMacroGuide[] = [];
  const guideIds = new Set<string>();
  if (raw.guides !== undefined) {
    if (!Array.isArray(raw.guides)) {
      error("E_SCENE", "macroBrush.guides", "guides は配列で書きます。");
    } else {
      for (let i = 0; i < raw.guides.length; i++) {
        const g = raw.guides[i];
        const gp = `macroBrush.guides[${i}]`;
        if (!isObj(g)) {
          error("E_SCENE", gp, "guide 要素はオブジェクトで書きます。");
          continue;
        }
        checkKeys(g, GUIDE_KEYS, gp, error);
        if (typeof g.id !== "string" || !g.id.trim()) {
          error("E_SCENE", `${gp}.id`, "guide.id は空でない文字列で書きます。");
          continue;
        }
        if (guideIds.has(g.id)) {
          error("E_SCENE", `${gp}.id`, `guide.id "${g.id}" が重複しています。`);
          continue;
        }
        guideIds.add(g.id);
        if (typeof g.kind !== "string" || !GUIDE_KIND_SET.has(g.kind)) {
          error("E_SCENE", `${gp}.kind`, `kind は ${MACRO_GUIDE_KINDS.join(" / ")} のいずれかです。`);
          continue;
        }
        if (!Array.isArray(g.points) || g.points.length < 2) {
          error("E_SCENE", `${gp}.points`, "points は 2 点以上の [x, y] 配列で書きます。");
          continue;
        }
        const pts: Array<readonly [number, number]> = [];
        for (let pi = 0; pi < g.points.length; pi++) {
          const pt = parseVec2Pair(g.points[pi], `${gp}.points[${pi}]`, error);
          if (pt) pts.push(pt);
        }
        if (pts.length < 2) continue;
        const widthPx =
          typeof g.widthPx === "number" && Number.isFinite(g.widthPx) && g.widthPx >= 1 && g.widthPx <= 64
            ? Math.round(g.widthPx)
            : 6;
        const strength =
          typeof g.strength === "number" && Number.isFinite(g.strength) && g.strength >= 0 && g.strength <= 1
            ? g.strength
            : 0.7;
        const color = parseOptionalHex(g.color, `${gp}.color`, error);
        guides.push({
          id: g.id,
          kind: g.kind as MacroGuideKind,
          points: pts,
          widthPx,
          strength,
          ...(color ? { color } : {}),
        });
      }
    }
  }

  const history: CompiledMacroHistoryStep[] = [];
  if (raw.history !== undefined) {
    if (!Array.isArray(raw.history)) {
      error("E_SCENE", "macroBrush.history", "history は配列で書きます。");
    } else {
      const seenH = new Set<string>();
      for (let i = 0; i < raw.history.length; i++) {
        const h = raw.history[i];
        const hp = `macroBrush.history[${i}]`;
        if (!isObj(h)) {
          error("E_SCENE", hp, "history 要素はオブジェクトで書きます。");
          continue;
        }
        checkKeys(h, HISTORY_KEYS, hp, error);
        const id = typeof h.id === "string" && h.id.trim() ? h.id : `step_${i}`;
        if (seenH.has(id)) {
          error("E_SCENE", `${hp}.id`, `history.id "${id}" が重複しています。`);
          continue;
        }
        seenH.add(id);
        if (typeof h.kind !== "string" || !HISTORY_KIND_SET.has(h.kind)) {
          error("E_SCENE", `${hp}.kind`, `kind は ${MACRO_HISTORY_KINDS.join(" / ")} のいずれかです。`);
          continue;
        }
        let guideId: string | undefined;
        if (h.guideId !== undefined) {
          if (typeof h.guideId !== "string" || !guideIds.has(h.guideId)) {
            error("E_SCENE", `${hp}.guideId`, `guideId "${String(h.guideId)}" が macroBrush.guides に存在しません。`);
          } else guideId = h.guideId;
        }
        let tilemaps: string[] | undefined;
        if (h.tilemaps !== undefined) {
          if (!Array.isArray(h.tilemaps)) {
            error("E_SCENE", `${hp}.tilemaps`, "tilemaps は文字列配列で書きます。");
          } else {
            tilemaps = [];
            for (let ti = 0; ti < h.tilemaps.length; ti++) {
              const tn = h.tilemaps[ti];
              if (typeof tn !== "string" || !tilemapNames.has(tn)) {
                error("E_SCENE", `${hp}.tilemaps[${ti}]`, `タイルマップ "${String(tn)}" が存在しません。`);
              } else tilemaps.push(tn);
            }
          }
        }
        const strength =
          typeof h.strength === "number" && Number.isFinite(h.strength) && h.strength >= 0 && h.strength <= 1
            ? h.strength
            : 0.65;
        const tiltDeg =
          typeof h.tiltDeg === "number" && Number.isFinite(h.tiltDeg) ? h.tiltDeg : 14;
        const color = parseOptionalHex(h.color, `${hp}.color`, error);
        const darkColor = parseOptionalHex(h.darkColor, `${hp}.darkColor`, error);
        history.push({
          id,
          index: history.length + 1,
          kind: h.kind as MacroHistoryKind,
          ...(guideId ? { guideId } : {}),
          ...(tilemaps ? { tilemaps } : {}),
          strength,
          tiltDeg,
          ...(color ? { color } : {}),
          ...(darkColor ? { darkColor } : {}),
        });
      }
    }
  }

  const densityZones: CompiledMacroDensityZone[] = [];
  if (raw.densityZones !== undefined) {
    if (!Array.isArray(raw.densityZones)) {
      error("E_SCENE", "macroBrush.densityZones", "densityZones は配列で書きます。");
    } else {
      for (let i = 0; i < raw.densityZones.length; i++) {
        const dz = raw.densityZones[i];
        const dp = `macroBrush.densityZones[${i}]`;
        if (!isObj(dz)) {
          error("E_SCENE", dp, "densityZones 要素はオブジェクトで書きます。");
          continue;
        }
        checkKeys(dz, DENSITY_KEYS, dp, error);
        const id = typeof dz.id === "string" && dz.id.trim() ? dz.id : `dz_${i}`;
        if (
          !Array.isArray(dz.rect) ||
          dz.rect.length !== 4 ||
          dz.rect.some((n) => typeof n !== "number" || !Number.isFinite(n)) ||
          (dz.rect[2] as number) <= 0 ||
          (dz.rect[3] as number) <= 0
        ) {
          error("E_SCENE", `${dp}.rect`, "rect は [x, y, w, h]（w > 0, h > 0）で書きます。");
          continue;
        }
        if (typeof dz.mode !== "string" || !DENSITY_MODE_SET.has(dz.mode)) {
          error("E_SCENE", `${dp}.mode`, `mode は ${MACRO_DENSITY_MODES.join(" / ")} のいずれかです。`);
          continue;
        }
        densityZones.push({
          id,
          rect: [
            Math.round(dz.rect[0] as number),
            Math.round(dz.rect[1] as number),
            Math.round(dz.rect[2] as number),
            Math.round(dz.rect[3] as number),
          ],
          mode: dz.mode as MacroDensityMode,
        });
      }
    }
  }

  const sparseOutput = raw.sparseOutput !== false;
  if (raw.sparseOutput !== undefined && typeof raw.sparseOutput !== "boolean") {
    error("E_SCENE", "macroBrush.sparseOutput", "sparseOutput は真偽値で書きます。");
  }

  return {
    seed,
    maxRadiusTiles,
    chunkSizeTiles,
    frozenChunks,
    guides,
    history,
    densityZones,
    sparseOutput,
  };
}

export function compileSceneArrivalWaves(
  raw: JsonValue | undefined,
  macroBrush: CompiledMacroBrush | undefined,
  entityIds: ReadonlySet<string>,
  frames: number,
  error: CompileIssueFn,
): readonly CompiledArrivalWave[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    error("E_SCENE", "arrivalWaves", "arrivalWaves は配列で書きます。");
    return undefined;
  }
  const guideIds = new Set((macroBrush?.guides ?? []).map((g) => g.id));
  const out: CompiledArrivalWave[] = [];
  const seenWaveIds = new Set<string>();

  for (let i = 0; i < raw.length; i++) {
    const w = raw[i];
    const wp = `arrivalWaves[${i}]`;
    if (!isObj(w)) {
      error("E_SCENE", wp, "arrivalWaves 要素はオブジェクトで書きます。");
      continue;
    }
    checkKeys(w, WAVE_KEYS, wp, error);
    if (typeof w.id !== "string" || !w.id.trim()) {
      error("E_SCENE", `${wp}.id`, "wave.id は空でない文字列で書きます。");
      continue;
    }
    if (seenWaveIds.has(w.id)) {
      error("E_SCENE", `${wp}.id`, `wave.id "${w.id}" が重複しています。`);
      continue;
    }
    seenWaveIds.add(w.id);

    let kind: ArrivalWaveKind = "telegraph";
    if (w.kind !== undefined) {
      if (typeof w.kind !== "string" || !WAVE_KIND_SET.has(w.kind)) {
        error("E_SCENE", `${wp}.kind`, `kind は ${ARRIVAL_WAVE_KINDS.join(" / ")} のいずれかです。`);
      } else kind = w.kind as ArrivalWaveKind;
    }

    let guideId: string | undefined;
    if (w.guideId !== undefined) {
      if (typeof w.guideId !== "string" || !guideIds.has(w.guideId)) {
        error("E_SCENE", `${wp}.guideId`, `guideId "${String(w.guideId)}" が macroBrush.guides に存在しません。`);
      } else guideId = w.guideId;
    }

    const origin = w.origin !== undefined ? parseVec2Pair(w.origin, `${wp}.origin`, error) : undefined;
    const target = parseVec2Pair(w.target, `${wp}.target`, error);
    if (!target) continue;

    if (typeof w.arriveFrame !== "number" || !Number.isInteger(w.arriveFrame) || w.arriveFrame < 0 || w.arriveFrame >= Math.max(1, frames * 2)) {
      error("E_SCENE", `${wp}.arriveFrame`, `arriveFrame は 0..${Math.max(0, frames * 2 - 1)} の整数で書きます。`);
      continue;
    }
    if (typeof w.speedPxPerFrame !== "number" || !Number.isFinite(w.speedPxPerFrame) || w.speedPxPerFrame < 0.01 || w.speedPxPerFrame > 10000) {
      error("E_SCENE", `${wp}.speedPxPerFrame`, "speedPxPerFrame は 0.01..10000 の有限数値で書きます。");
      continue;
    }
    let pulseFrames = 4;
    if (w.pulseFrames !== undefined) {
      if (typeof w.pulseFrames !== "number" || !Number.isInteger(w.pulseFrames) || w.pulseFrames < 1 || w.pulseFrames > 64) {
        error("E_SCENE", `${wp}.pulseFrames`, "pulseFrames は 1..64 の整数で書きます。");
      } else pulseFrames = w.pulseFrames;
    }
    const restFrame =
      typeof w.restFrame === "number" && Number.isInteger(w.restFrame) && w.restFrame >= 0
        ? w.restFrame
        : 0;

    const eIds: string[] = [];
    if (w.entityIds !== undefined) {
      if (!Array.isArray(w.entityIds)) {
        error("E_SCENE", `${wp}.entityIds`, "entityIds は文字列配列で書きます。");
      } else {
        for (let ei = 0; ei < w.entityIds.length; ei++) {
          const eid = w.entityIds[ei];
          if (typeof eid !== "string" || !entityIds.has(eid)) {
            error("E_SCENE", `${wp}.entityIds[${ei}]`, `エンティティ "${String(eid)}" がシーンに存在しません。`);
          } else eIds.push(eid);
        }
      }
    }

    const bandColor = parseOptionalHex(w.bandColor, `${wp}.bandColor`, error);
    const bandWidthPx =
      typeof w.bandWidthPx === "number" && Number.isFinite(w.bandWidthPx) && w.bandWidthPx >= 2 && w.bandWidthPx <= 64
        ? Math.round(w.bandWidthPx)
        : 10;
    const stopBeforeTargetPx =
      typeof w.stopBeforeTargetPx === "number" && Number.isFinite(w.stopBeforeTargetPx) && w.stopBeforeTargetPx >= 0
        ? Math.round(w.stopBeforeTargetPx)
        : kind === "ambient"
          ? 16
          : 0;

    out.push({
      id: w.id,
      kind,
      ...(guideId ? { guideId } : {}),
      ...(origin ? { origin } : {}),
      target,
      arriveFrame: w.arriveFrame,
      speedPxPerFrame: w.speedPxPerFrame,
      pulseFrames,
      restFrame,
      entityIds: eIds,
      ...(bandColor ? { bandColor } : {}),
      bandWidthPx,
      stopBeforeTargetPx,
    });
  }

  return out.length > 0 ? out : undefined;
}
