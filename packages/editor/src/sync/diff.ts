// 外部変更（AI による CLI 編集など）の差分要約を作る。

import { parseJson, type JsonObject, type JsonValue } from "@pxgraph/core";

export interface ChangeSummary {
  lines: string[];
  nodes: string[];
}

function asObj(v: JsonValue | undefined): JsonObject {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? v : {};
}

function same(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function describeChanges(beforeText: string, afterText: string): ChangeSummary {
  const before = asObj(parseJson(beforeText).value);
  const after = asObj(parseJson(afterText).value);
  const lines: string[] = [];
  const changedNodes: string[] = [];

  if (!same(before.canvas, after.canvas)) {
    lines.push("canvas 設定を変更");
  }
  if (!same(before.description, after.description)) {
    lines.push("説明（description）を変更");
  }

  const bPal = asObj(before.palette);
  const aPal = asObj(after.palette);
  const palKeys = new Set([...Object.keys(bPal), ...Object.keys(aPal)]);
  for (const k of palKeys) {
    if (!(k in bPal)) lines.push(`palette.${k} を追加`);
    else if (!(k in aPal)) lines.push(`palette.${k} を削除`);
    else if (!same(bPal[k], aPal[k])) lines.push(`palette.${k} を変更`);
  }

  const bPar = asObj(before.params);
  const aPar = asObj(after.params);
  const parKeys = new Set([...Object.keys(bPar), ...Object.keys(aPar)]);
  for (const k of parKeys) {
    if (!(k in bPar)) lines.push(`params.${k} を追加`);
    else if (!(k in aPar)) lines.push(`params.${k} を削除`);
    else if (!same(bPar[k], aPar[k])) lines.push(`params.${k} を変更`);
  }

  const bVars = asObj(before.vars);
  const aVars = asObj(after.vars);
  if (!same(bVars, aVars)) {
    lines.push("vars を変更");
  }

  const bNodes = asObj(before.nodes);
  const aNodes = asObj(after.nodes);
  const nodeKeys = new Set([...Object.keys(bNodes), ...Object.keys(aNodes)]);
  for (const id of nodeKeys) {
    if (!(id in bNodes)) {
      lines.push(`ノード "${id}" を追加`);
      changedNodes.push(id);
    } else if (!(id in aNodes)) {
      lines.push(`ノード "${id}" を削除`);
    } else if (!same(bNodes[id], aNodes[id])) {
      lines.push(`ノード "${id}" を変更`);
      changedNodes.push(id);
    }
  }

  if (lines.length === 0) {
    lines.push("書式または layout を変更");
  }
  return { lines: lines.slice(0, 8), nodes: changedNodes };
}
