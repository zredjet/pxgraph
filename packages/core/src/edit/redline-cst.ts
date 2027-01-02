// E1: 承認済み赤入れ規則の CST 最小差分書戻し（pxgraph.style.json / *.px.json）と
// 昇格元 pixel.patch ノードの選択的剪定・無効化。未編集行は 1 バイトも変えない。

import type { RawRedlineCorrectionSpec } from "../graph/redline-types";
import type { JsonObject, JsonValue } from "../graph/types";
import { findMember, parseCst, valueOf, type CstObject } from "./cst";
import { appendItem, insertMember, patchValue } from "./patch";

const GRAPH_TOP_ORDER = [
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
];

const STYLE_TOP_ORDER = [
  "version",
  "name",
  "look",
  "palette",
  "params",
  "defaults",
  "resolveGrammar",
  "redlineMaxRules",
  "corrections",
  "typography",
];

function rawRuleToJson(rule: RawRedlineCorrectionSpec): JsonObject {
  const matchObj: JsonObject = {};
  if (rule.match.asset !== undefined) matchObj.asset = rule.match.asset;
  if (rule.match.clip !== undefined) matchObj.clip = rule.match.clip;
  if (rule.match.frame !== undefined) matchObj.frame = rule.match.frame;
  if (rule.match.part !== undefined) matchObj.part = rule.match.part;
  if (rule.match.material !== undefined) matchObj.material = rule.match.material;
  if (rule.match.provenanceIn !== undefined) matchObj.provenanceIn = [...rule.match.provenanceIn];
  if (rule.match.rampStep !== undefined) {
    matchObj.rampStep = Array.isArray(rule.match.rampStep)
      ? [rule.match.rampStep[0], rule.match.rampStep[1]]
      : (rule.match.rampStep as number);
  }
  if (rule.match.normalDir !== undefined) matchObj.normalDir = rule.match.normalDir;
  if (rule.match.curvature !== undefined) matchObj.curvature = rule.match.curvature;
  if (rule.match.adjacentPart !== undefined) matchObj.adjacentPart = rule.match.adjacentPart;
  if (rule.match.relPos !== undefined) matchObj.relPos = [rule.match.relPos[0], rule.match.relPos[1]];
  if (rule.match.exclude && rule.match.exclude.length > 0) {
    matchObj.exclude = rule.match.exclude.map((ex) => {
      const o: JsonObject = {};
      if (ex.asset !== undefined) o.asset = ex.asset;
      if (ex.clip !== undefined) o.clip = ex.clip;
      if (ex.frame !== undefined) o.frame = ex.frame;
      if (ex.part !== undefined) o.part = ex.part;
      if (ex.relPos !== undefined) o.relPos = [ex.relPos[0], ex.relPos[1]];
      return o;
    });
  }

  const actionObj: JsonObject = { kind: rule.action.kind };
  if (rule.action.kind === "rampShift") actionObj.delta = rule.action.delta;
  if (rule.action.kind === "setColor" || rule.action.kind === "fill") actionObj.color = rule.action.color;

  const out: JsonObject = {
    id: rule.id,
    scope: rule.scope,
    ...(rule.disabled ? { disabled: true } : {}),
    match: matchObj,
    action: actionObj,
  };
  if (rule.goldenPins && rule.goldenPins.length > 0) {
    out.goldenPins = rule.goldenPins.map((p) => {
      const po: JsonObject = {
        ...(p.asset !== undefined ? { asset: p.asset } : {}),
        ...(p.clip !== undefined ? { clip: p.clip } : {}),
        ...(p.direction !== undefined ? { direction: p.direction } : {}),
        ...(p.variant !== undefined ? { variant: p.variant } : {}),
        ...(p.locale !== undefined ? { locale: p.locale } : {}),
        frame: p.frame,
        x: p.x,
        y: p.y,
        expected: p.expected,
      };
      return po;
    });
  }
  return out;
}

function insertIndexFor(obj: CstObject, order: readonly string[], key: string): number {
  const rank = order.indexOf(key);
  if (rank < 0) return obj.members.length;
  for (let i = 0; i < obj.members.length; i++) {
    const mr = order.indexOf(obj.members[i]!.key);
    if (mr > rank) return i;
  }
  return obj.members.length;
}

function upsertInCorrectionsArray(
  text: string,
  arrOwner: CstObject,
  rule: RawRedlineCorrectionSpec,
  allowReplaceMismatched = false,
): string {
  const jsonRule = rawRuleToJson(rule);
  const corrMember = findMember(arrOwner, "corrections");
  if (!corrMember) {
    return insertMember(text, arrOwner, "corrections", [jsonRule], {
      index: insertIndexFor(arrOwner, ["maxRules", "corrections"], "corrections"),
    });
  }
  if (corrMember.value.kind !== "array") {
    throw new Error("corrections が配列ではありません。");
  }
  const items = corrMember.value.items;
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    if (it.kind === "object") {
      const idVal = findMember(it, "id")?.value;
      if (idVal?.kind === "string" && valueOf(text, idVal) === rule.id) {
        if (!allowReplaceMismatched) {
          const existingMatch = findMember(it, "match")?.value;
          const existingJson = existingMatch ? JSON.stringify(valueOf(text, existingMatch)) : "";
          if (existingJson !== JSON.stringify(jsonRule.match)) {
            throw new Error(
              `赤入れ規則 id "${rule.id}" が既存の異なる match 条件と衝突しています（既存ピン保護のため上書きを拒否しました）。`,
            );
          }
        }
        return patchValue(text, it, jsonRule);
      }
    }
  }
  return appendItem(text, corrMember.value, jsonRule);
}

/** `pxgraph.style.json` の `corrections[]` へ赤入れ規則を CST 最小差分で追記／更新する。 */
export function upsertRedlineCorrectionInStyle(
  styleText: string,
  rule: RawRedlineCorrectionSpec,
  allowReplaceMismatched = false,
): string {
  const cst = parseCst(styleText);
  if (cst?.kind !== "object") throw new Error("スタイル JSON がオブジェクトではありません。");
  const corrMember = findMember(cst, "corrections");
  const jsonRule = rawRuleToJson(rule);
  if (!corrMember) {
    return insertMember(styleText, cst, "corrections", [jsonRule], { index: insertIndexFor(cst, STYLE_TOP_ORDER, "corrections") });
  }
  return upsertInCorrectionsArray(styleText, cst, rule, allowReplaceMismatched);
}

/** `*.px.json` のトップレベル `redlines.corrections[]` へ赤入れ規則を CST 最小差分で追記／更新する。 */
export function upsertRedlineCorrectionInGraph(
  graphText: string,
  rule: RawRedlineCorrectionSpec,
  allowReplaceMismatched = false,
): string {
  const cst = parseCst(graphText);
  if (cst?.kind !== "object") throw new Error("グラフ JSON がオブジェクトではありません。");
  const redMember = findMember(cst, "redlines");
  const jsonRule = rawRuleToJson(rule);
  if (!redMember) {
    const block: JsonValue = { corrections: [jsonRule] };
    return insertMember(graphText, cst, "redlines", block, { index: insertIndexFor(cst, GRAPH_TOP_ORDER, "redlines") });
  }
  if (redMember.value.kind !== "object") {
    throw new Error("redlines がオブジェクトではありません。");
  }
  return upsertInCorrectionsArray(graphText, redMember.value, rule, allowReplaceMismatched);
}

/** 昇格元の `pixel.patch` ノードへ `disabled: true` を CST 最小差分で付与する。 */
export function disablePromotedPatchNodesInGraph(graphText: string, patchNodeIds: readonly string[]): string {
  let current = graphText;
  for (const nodeId of patchNodeIds) {
    const cst = parseCst(current);
    if (cst?.kind !== "object") break;
    const nodesVal = findMember(cst, "nodes")?.value;
    if (nodesVal?.kind !== "object") break;
    const nodeMember = findMember(nodesVal, nodeId);
    if (!nodeMember || nodeMember.value.kind !== "object") continue;
    const disMember = findMember(nodeMember.value, "disabled");
    if (disMember) {
      current = patchValue(current, disMember.value, true);
    } else {
      current = insertMember(current, nodeMember.value, "disabled", true, {
        index: insertIndexFor(nodeMember.value, ["type", "disabled", "in", "pixels", "perFrame", "wrap"], "disabled"),
      });
    }
  }
  return current;
}

export interface ReconcilePatchesResult {
  readonly text: string;
  readonly disabledNodeIds: readonly string[];
  readonly prunedNodeIds: readonly string[];
  readonly unresolvedPatchIds: readonly string[];
}

/**
 * 昇格した規則が実際に再現した `(frame, x, y)` 座標だけを `pixel.patch` から安全に剪定し、
 * 残存する未昇格の手直し画素を破壊しない。全画素が昇格完了した `pixel.patch` のみ `disabled: true` 化する。
 */
export function reconcilePromotedPatchesInGraph(
  graphText: string,
  patchNodeIds: readonly string[],
  coveredPixels: readonly (readonly [number, number, number])[],
  frameCount: number,
): ReconcilePatchesResult {
  const coveredSet = new Set(coveredPixels.map(([f, x, y]) => `${f}:${x}:${y}`));
  const coveredAllFrames = (x: number, y: number): boolean => {
    for (let f = 0; f < Math.max(1, frameCount); f++) {
      if (!coveredSet.has(`${f}:${x}:${y}`)) return false;
    }
    return true;
  };
  let current = graphText;
  const disabledNodeIds: string[] = [];
  const prunedNodeIds: string[] = [];
  const unresolvedPatchIds: string[] = [];

  for (const nodeId of patchNodeIds) {
    const cst = parseCst(current);
    if (cst?.kind !== "object") {
      unresolvedPatchIds.push(nodeId);
      continue;
    }
    const nodesVal = findMember(cst, "nodes")?.value;
    if (nodesVal?.kind !== "object") {
      unresolvedPatchIds.push(nodeId);
      continue;
    }
    const nodeMember = findMember(nodesVal, nodeId);
    if (!nodeMember || nodeMember.value.kind !== "object") {
      unresolvedPatchIds.push(nodeId);
      continue;
    }

    const rawNode = valueOf(current, nodeMember.value) as JsonObject;
    let remainingCount = 0;
    let removedCount = 0;
    let nextPixels: JsonValue[] | undefined;
    if (Array.isArray(rawNode.pixels)) {
      nextPixels = [];
      for (const entry of rawNode.pixels) {
        if (Array.isArray(entry) && typeof entry[0] === "number" && typeof entry[1] === "number") {
          const x = Math.round(entry[0]);
          const y = Math.round(entry[1]);
          if (coveredAllFrames(x, y)) {
            removedCount++;
            continue;
          }
        }
        nextPixels.push(entry);
        remainingCount++;
      }
    }

    let nextPerFrame: JsonObject | undefined;
    if (rawNode.perFrame && typeof rawNode.perFrame === "object" && !Array.isArray(rawNode.perFrame)) {
      nextPerFrame = {};
      for (const [fk, arr] of Object.entries(rawNode.perFrame)) {
        const fi = Number.parseInt(fk, 10);
        if (!Array.isArray(arr) || !Number.isInteger(fi)) {
          nextPerFrame[fk] = arr;
          remainingCount++;
          continue;
        }
        const kept: JsonValue[] = [];
        for (const entry of arr) {
          if (Array.isArray(entry) && typeof entry[0] === "number" && typeof entry[1] === "number") {
            if (coveredSet.has(`${fi}:${Math.round(entry[0])}:${Math.round(entry[1])}`)) {
              removedCount++;
              continue;
            }
          }
          kept.push(entry);
          remainingCount++;
        }
        if (kept.length > 0) nextPerFrame[fk] = kept;
      }
    }

    if (removedCount === 0 && remainingCount > 0) continue;

    if (remainingCount === 0) {
      current = disablePromotedPatchNodesInGraph(current, [nodeId]);
      disabledNodeIds.push(nodeId);
    } else {
      const cst2 = parseCst(current);
      const nObj = cst2?.kind === "object" ? findMember(findMember(cst2, "nodes")?.value as CstObject, nodeId)?.value : undefined;
      if (nObj?.kind === "object") {
        if (nextPixels !== undefined) {
          const pm = findMember(nObj, "pixels");
          if (pm) current = patchValue(current, pm.value, nextPixels);
        }
        if (nextPerFrame !== undefined) {
          const cst3 = parseCst(current);
          const nObj3 = cst3?.kind === "object" ? findMember(findMember(cst3, "nodes")?.value as CstObject, nodeId)?.value : undefined;
          const pfm = nObj3?.kind === "object" ? findMember(nObj3, "perFrame") : undefined;
          if (pfm) current = patchValue(current, pfm.value, nextPerFrame);
        }
        prunedNodeIds.push(nodeId);
      }
    }
  }
  return { text: current, disabledNodeIds, prunedNodeIds, unresolvedPatchIds };
}
