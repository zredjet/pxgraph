// JSON の文字列の一部だけを書き換える。変えていない部分は 1 バイトも変えない（SPEC 14.1）。

import type { JsonValue } from "../graph/types";
import { findMember, parseCst, type CstArray, type CstMember, type CstNode, type CstObject } from "./cst";

/** 値を 1 行で書く。 */
export function formatValue(value: JsonValue): string {
  if (value === null || typeof value === "boolean") return String(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`JSON に書けない数値です: ${value}`);
    return JSON.stringify(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(formatValue).join(", ")}]`;
  const entries = Object.entries(value);
  if (entries.length === 0) return "{}";
  return `{ ${entries.map(([key, child]) => `${JSON.stringify(key)}: ${formatValue(child)}`).join(", ")} }`;
}

function splice(text: string, start: number, end: number, insert: string): string {
  return text.slice(0, start) + insert + text.slice(end);
}

/** pos を含む行の行頭空白。 */
function indentAt(text: string, pos: number): string {
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  let end = lineStart;
  while (text[end] === " " || text[end] === "\t") end++;
  return text.slice(lineStart, end);
}

/** ファイルが使っている改行。 */
function newlineOf(text: string): string {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

/** 要素ごとに改行して書かれたオブジェクトか。 */
function isMultiline(text: string, object: CstObject): boolean {
  const first = object.members[0];
  return first !== undefined && text.slice(object.start, first.keyStart).includes("\n");
}

/** 値を置き換える。 */
export function replaceValue(text: string, node: CstNode, value: JsonValue): string {
  return splice(text, node.start, node.end, formatValue(value));
}

function collectPatches(
  text: string,
  node: CstNode,
  value: JsonValue,
  edits: { start: number; end: number; insert: string }[],
): void {
  if (node.kind === "array") {
    if (Array.isArray(value) && value.length === node.items.length) {
      node.items.forEach((item, index) => collectPatches(text, item, value[index]!, edits));
      return;
    }
  } else if (node.kind === "object") {
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      const keys = Object.keys(value);
      if (keys.length === node.members.length && node.members.every((member, index) => member.key === keys[index])) {
        for (const member of node.members) collectPatches(text, member.value, value[member.key]!, edits);
        return;
      }
    }
  } else if (typeof value !== "object" || value === null) {
    if (JSON.parse(text.slice(node.start, node.end)) === value) return;
  }
  edits.push({ start: node.start, end: node.end, insert: formatValue(value) });
}

/**
 * 値を書き換える。配列とオブジェクトは形（要素数・キー順）が同じなら変わった値だけを置き換える。
 */
export function patchValue(text: string, node: CstNode, value: JsonValue): string {
  const edits: { start: number; end: number; insert: string }[] = [];
  collectPatches(text, node, value, edits);
  let result = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    result = splice(result, edit.start, edit.end, edit.insert);
  }
  return result;
}

/** キーの名前を変える。 */
export function renameKey(text: string, member: CstMember, key: string): string {
  return splice(text, member.keyStart, member.keyEnd, JSON.stringify(key));
}

export interface InsertOptions {
  /** 追加する位置（0 で先頭）。省略すると末尾。 */
  index?: number;
  /** 空のオブジェクトに追加するとき、要素ごとに改行する書き方にする。 */
  multiline?: boolean;
}

function insertEntry(
  text: string,
  object: CstObject,
  entry: (indent: string) => string,
  options: InsertOptions,
): string {
  const count = object.members.length;
  const index = Math.min(options.index ?? count, count);
  const newline = newlineOf(text);

  if (count === 0) {
    const indent = indentAt(text, object.start);
    if (!options.multiline) return splice(text, object.start, object.end, `{ ${entry(indent)} }`);
    return splice(text, object.start, object.end, `{${newline}${indent}  ${entry(`${indent}  `)}${newline}${indent}}`);
  }

  if (isMultiline(text, object)) {
    if (index === count) {
      const last = object.members[count - 1]!;
      const indent = indentAt(text, last.keyStart);
      return splice(text, last.value.end, last.value.end, `,${newline}${indent}${entry(indent)}`);
    }
    const next = object.members[index]!;
    const indent = indentAt(text, next.keyStart);
    return splice(text, next.keyStart, next.keyStart, `${entry(indent)},${newline}${indent}`);
  }

  if (index === count) {
    const last = object.members[count - 1]!;
    return splice(text, last.value.end, last.value.end, `, ${entry(indentAt(text, last.keyStart))}`);
  }
  const next = object.members[index]!;
  return splice(text, next.keyStart, next.keyStart, `${entry(indentAt(text, next.keyStart))}, `);
}

/** オブジェクトに要素を追加する。 */
export function insertMember(
  text: string,
  object: CstObject,
  key: string,
  value: JsonValue,
  options: InsertOptions = {},
): string {
  const entry = `${JSON.stringify(key)}: ${formatValue(value)}`;
  return insertEntry(text, object, () => entry, options);
}

/** オブジェクトに既存の生 JSON 文字列（raw）をそのまま移す。 */
export function insertRawMember(
  text: string,
  object: CstObject,
  key: string,
  raw: string,
  fromIndent: string,
  options: InsertOptions = {},
): string {
  return insertEntry(
    text,
    object,
    (indent) => {
      const lines = raw.split("\n");
      const moved = lines.map((line, index) =>
        index > 0 && line.startsWith(fromIndent) ? indent + line.slice(fromIndent.length) : line,
      );
      return `${JSON.stringify(key)}: ${moved.join("\n")}`;
    },
    options,
  );
}

/** pos を含む行の行頭空白（公開用）。 */
export function lineIndent(text: string, pos: number): string {
  return indentAt(text, pos);
}

/** 配列の末尾に要素を追加する。すでにある要素の書き方は変えない。 */
export function appendItem(text: string, array: CstArray, value: JsonValue): string {
  const last = array.items[array.items.length - 1];
  if (!last) return splice(text, array.start, array.end, `[${formatValue(value)}]`);
  const first = array.items[0]!;
  const multiline = text.slice(array.start, first.start).includes("\n");
  const separator = multiline ? `,${newlineOf(text)}${indentAt(text, last.start)}` : ", ";
  return splice(text, last.end, last.end, `${separator}${formatValue(value)}`);
}

/** 配列の指定位置に要素を追加する。 */
export function insertItem(text: string, array: CstArray, index: number, value: JsonValue): string {
  const count = array.items.length;
  if (count === 0 || index >= count) return appendItem(text, array, value);
  const first = array.items[0]!;
  const target = array.items[Math.max(0, index)]!;
  const multiline = text.slice(array.start, first.start).includes("\n");
  const separator = multiline ? `,${newlineOf(text)}${indentAt(text, target.start)}` : ", ";
  return splice(text, target.start, target.start, `${formatValue(value)}${separator}`);
}

/** 配列から要素を消す。 */
export function removeItem(text: string, array: CstArray, index: number): string {
  const item = array.items[index];
  if (!item) return text;
  const count = array.items.length;
  if (count === 1) return splice(text, array.start, array.end, "[]");
  if (index < count - 1) return splice(text, item.start, array.items[index + 1]!.start, "");
  return splice(text, array.items[index - 1]!.end, item.end, "");
}

/** オブジェクトから要素を消す。 */
export function removeMember(text: string, object: CstObject, index: number): string {
  const member = object.members[index];
  if (!member) return text;
  const count = object.members.length;
  if (count === 1) return splice(text, object.start, object.end, "{}");
  if (index < count - 1) {
    return splice(text, member.keyStart, object.members[index + 1]!.keyStart, "");
  }
  return splice(text, object.members[index - 1]!.value.end, member.value.end, "");
}

/** 指定パス（オブジェクトキー列）の値を最小差分で書き換える（`pxgraph set` 互換）。 */
export function patchJsonPath(text: string, path: readonly string[], newValue: JsonValue): string {
  const root = parseCst(text);
  if (!root) throw new Error("JSON として読めません。");
  let cur: CstNode = root;
  for (let i = 0; i < path.length; i++) {
    const key = path[i]!;
    if (cur.kind !== "object") {
      throw new Error(`パス "${path.slice(0, i).join(".")}" はオブジェクトではありません。`);
    }
    const found = findMember(cur, key);
    if (!found) {
      if (i === path.length - 1) {
        return insertMember(text, cur, key, newValue);
      }
      throw new Error(`キー "${path.slice(0, i + 1).join(".")}" が見つかりません。`);
    }
    cur = found.value;
  }
  return patchValue(text, cur, newValue);
}
