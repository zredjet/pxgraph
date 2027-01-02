// D3: シーン接点作画（couplings[]）の検証・コンパイル。

import { parseHexColor } from "../graph/color";
import { suggest } from "../graph/suggest";
import type { JsonObject, JsonValue, Rgba } from "../graph/types";
import { isSceneObj, parseSceneTrack, type SceneErrorFn } from "./compile-effects";
import type { CompiledSceneCoupling, ScarCouplingStyle } from "./types";

function checkKeys(obj: JsonObject, allowed: ReadonlySet<string>, path: string, error: SceneErrorFn): void {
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

const IMMERSION_KEYS = new Set(["type", "id", "entity", "surfaceY", "depth", "meniscusColor", "submergeTint", "refractAmp", "refractFreq", "rippleWidth", "seed"]);
const YIELDING_KEYS = new Set(["type", "id", "actor", "prop", "splitYOffset", "pushPx", "stiffness", "frontTint"]);
const INTERLEAVE_KEYS = new Set(["type", "id", "actorA", "actorB", "order", "indentPx", "creaseShadow", "shadowColor"]);
const SCAR_KEYS = new Set(["type", "id", "source", "target", "style", "depth", "radius", "frames", "socket", "emissive", "seed"]);
const VALID_SCAR_STYLES = new Set<ScarCouplingStyle>(["cut", "scorch", "wet", "footprint"]);

function parseOptColor(
  raw: JsonValue | undefined,
  path: string,
  error: SceneErrorFn,
  fallback?: Rgba,
): Rgba | undefined {
  if (raw === undefined) return fallback;
  if (typeof raw !== "string") {
    error("E_SCENE", path, `${path} は "#rrggbb" 文字列で書きます。`);
    return fallback;
  }
  const parsed = parseHexColor(raw);
  if (!parsed) {
    error("E_SCENE", path, `色 "${raw}" の形式が不正です（#rrggbb または #rrggbbaa を指定してください）。`);
    return fallback;
  }
  return parsed;
}

export function compileSceneCouplings(
  raw: JsonValue | undefined,
  entityIds: ReadonlySet<string>,
  error: SceneErrorFn,
): CompiledSceneCoupling[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    error("E_SCENE", "couplings", '"couplings" は接点定義オブジェクトの配列で書きます。');
    return undefined;
  }
  const out: CompiledSceneCoupling[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const cp = `couplings[${i}]`;
    if (!isSceneObj(item) || typeof item.type !== "string") {
      error("E_SCENE", cp, 'couplings の各要素は { "type": "immersion|yielding|interleave|scar", ... } で書きます。');
      continue;
    }
    const id = typeof item.id === "string" && item.id.trim() !== "" ? item.id.trim() : `coupling_${i}`;
    if (item.type === "immersion") {
      checkKeys(item, IMMERSION_KEYS, cp, error);
      if (typeof item.entity !== "string" || !entityIds.has(item.entity)) {
        error("E_SCENE", `${cp}.entity`, `存在しないエンティティ "${String(item.entity)}" を参照しています。`);
        continue;
      }
      const meniscusColor = parseOptColor(item.meniscusColor, `${cp}.meniscusColor`, error, [228, 246, 255, 255])!;
      const submergeTint = parseOptColor(item.submergeTint, `${cp}.submergeTint`, error, [32, 86, 128, 255])!;
      out.push({
        type: "immersion",
        id,
        entity: item.entity,
        surfaceY: parseSceneTrack(item.surfaceY, 0, `${cp}.surfaceY`, error),
        depth: typeof item.depth === "number" && Number.isFinite(item.depth) ? Math.max(1, Math.round(item.depth)) : 24,
        meniscusColor,
        submergeTint,
        refractAmp:
          typeof item.refractAmp === "number" && Number.isFinite(item.refractAmp)
            ? Math.max(0, Math.min(4, item.refractAmp))
            : 1.2,
        refractFreq:
          typeof item.refractFreq === "number" && Number.isFinite(item.refractFreq)
            ? Math.max(0.1, Math.min(4, item.refractFreq))
            : 0.45,
        rippleWidth:
          typeof item.rippleWidth === "number" && Number.isFinite(item.rippleWidth)
            ? Math.max(0, Math.min(6, Math.round(item.rippleWidth)))
            : 1,
        seed: typeof item.seed === "number" && Number.isFinite(item.seed) ? Math.round(item.seed) : 11,
      });
    } else if (item.type === "yielding") {
      checkKeys(item, YIELDING_KEYS, cp, error);
      if (typeof item.actor !== "string" || !entityIds.has(item.actor)) {
        error("E_SCENE", `${cp}.actor`, `存在しないアクター "${String(item.actor)}" です。`);
        continue;
      }
      if (typeof item.prop !== "string" || !entityIds.has(item.prop)) {
        error("E_SCENE", `${cp}.prop`, `存在しない柔軟プロップ "${String(item.prop)}" です。`);
        continue;
      }
      const frontTint = parseOptColor(item.frontTint, `${cp}.frontTint`, error);
      out.push({
        type: "yielding",
        id,
        actor: item.actor,
        prop: item.prop,
        splitYOffset:
          typeof item.splitYOffset === "number" && Number.isFinite(item.splitYOffset) ? Math.round(item.splitYOffset) : 4,
        pushPx:
          typeof item.pushPx === "number" && Number.isFinite(item.pushPx)
            ? Math.max(0, Math.min(12, Math.round(item.pushPx)))
            : 3,
        stiffness:
          typeof item.stiffness === "number" && Number.isFinite(item.stiffness)
            ? Math.max(0.2, Math.min(3, item.stiffness))
            : 1.0,
        ...(frontTint ? { frontTint } : {}),
      });
    } else if (item.type === "interleave") {
      checkKeys(item, INTERLEAVE_KEYS, cp, error);
      if (
        typeof item.actorA !== "string" ||
        !entityIds.has(item.actorA) ||
        typeof item.actorB !== "string" ||
        !entityIds.has(item.actorB)
      ) {
        error("E_SCENE", cp, 'interleave は有効な "actorA" と "actorB" のエンティティ ID が必須です。');
        continue;
      }
      if (!Array.isArray(item.order) || item.order.length < 2 || !item.order.every((s) => typeof s === "string")) {
        error("E_SCENE", `${cp}.order`, '"order" は 2 個以上の "entityId.partName" 文字列配列で書きます。');
        continue;
      }
      let orderValid = true;
      for (let oi = 0; oi < item.order.length; oi++) {
        const tok = item.order[oi] as string;
        const dot = tok.indexOf(".");
        const entId = dot > 0 ? tok.slice(0, dot) : tok;
        if (entId !== item.actorA && entId !== item.actorB) {
          error(
            "E_SCENE",
            `${cp}.order[${oi}]`,
            `interleave.order のエンティティ "${entId}" は actorA("${item.actorA}") または actorB("${item.actorB}") のいずれかで指定してください。`,
          );
          orderValid = false;
        }
      }
      if (!orderValid) continue;
      const shadowColor = parseOptColor(item.shadowColor, `${cp}.shadowColor`, error, [14, 12, 26, 255])!;
      out.push({
        type: "interleave",
        id,
        actorA: item.actorA,
        actorB: item.actorB,
        order: item.order as string[],
        indentPx:
          typeof item.indentPx === "number" && Number.isFinite(item.indentPx)
            ? Math.max(0, Math.min(3, Math.round(item.indentPx)))
            : 1,
        creaseShadow: typeof item.creaseShadow === "boolean" ? item.creaseShadow : true,
        shadowColor,
      });
    } else if (item.type === "scar") {
      checkKeys(item, SCAR_KEYS, cp, error);
      if (typeof item.source !== "string" || !entityIds.has(item.source)) {
        error("E_SCENE", `${cp}.source`, `存在しない source エンティティ "${String(item.source)}" です。`);
        continue;
      }
      if (typeof item.target !== "string" || (item.target !== "tilemap" && !entityIds.has(item.target))) {
        error("E_SCENE", `${cp}.target`, `target "${String(item.target)}" は "tilemap" または有効なエンティティ ID で書きます。`);
        continue;
      }
      let style: ScarCouplingStyle = "cut";
      if (item.style !== undefined) {
        if (typeof item.style === "string" && VALID_SCAR_STYLES.has(item.style as ScarCouplingStyle)) {
          style = item.style as ScarCouplingStyle;
        } else {
          error("E_SCENE", `${cp}.style`, `未知の scar.style "${String(item.style)}" です。`);
        }
      }
      let framesRange: readonly [number, number] | undefined;
      if (item.frames !== undefined) {
        if (
          Array.isArray(item.frames) &&
          item.frames.length === 2 &&
          typeof item.frames[0] === "number" &&
          typeof item.frames[1] === "number" &&
          Number.isFinite(item.frames[0]) &&
          Number.isFinite(item.frames[1]) &&
          item.frames[0] >= 0 &&
          item.frames[1] >= item.frames[0]
        ) {
          framesRange = [Math.round(item.frames[0]), Math.round(item.frames[1])];
        } else {
          error("E_SCENE", `${cp}.frames`, '"frames" は [開始, 終了] の非負整数タプル（開始 <= 終了）で書きます。');
        }
      }
      const emissive = parseOptColor(item.emissive, `${cp}.emissive`, error);
      out.push({
        type: "scar",
        id,
        source: item.source,
        target: item.target,
        style,
        depth:
          typeof item.depth === "number" && Number.isFinite(item.depth)
            ? Math.max(0.1, Math.min(3, item.depth))
            : 1,
        radius:
          typeof item.radius === "number" && Number.isFinite(item.radius)
            ? Math.max(1, Math.min(64, Math.round(item.radius)))
            : 2,
        ...(framesRange ? { frames: framesRange } : {}),
        ...(typeof item.socket === "string" ? { socket: item.socket } : {}),
        ...(emissive ? { emissive } : {}),
        seed: typeof item.seed === "number" && Number.isFinite(item.seed) ? Math.round(item.seed) : 17,
      });
    } else {
      error("E_SCENE", `${cp}.type`, `未知の coupling type "${item.type}" です。`, "指定可能: immersion, yielding, interleave, scar");
    }
  }
  return out.length > 0 ? out : undefined;
}
