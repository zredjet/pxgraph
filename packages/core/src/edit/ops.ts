// グラフファイルへの純粋な CST 編集操作（SPEC 14.1）。
// すべての関数は `text -> text` の純粋関数で、変更しない行は 1 バイトも変えない。

import type { JsonObject, JsonValue, LayerBlendMode } from "../graph/types";
import type { NodeDef } from "../nodes/define";
import { NODE_MAP } from "../nodes/registry";
import { findMember, parseCst, valueOf, type CstArray, type CstMember, type CstNode, type CstObject } from "./cst";
import {
  appendItem,
  formatValue,
  insertItem,
  insertMember,
  insertRawMember,
  lineIndent,
  patchValue,
  removeItem,
  removeMember,
  replaceValue,
} from "./patch";

export type EditErrorCode = "E_EDIT_FILE" | "E_EDIT_TARGET" | "E_EDIT_NAME" | "E_EDIT_CYCLE";

export class EditError extends Error {
  constructor(
    readonly code: EditErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "EditError";
  }
}

const IDENT = /^[a-z][a-zA-Z0-9_]*$/;
const TOP_ORDER = ["version", "description", "canvas", "palette", "params", "vars", "variants", "clips", "parts", "nodes", "layout"];
const CANVAS_ORDER = ["size", "frames", "fps", "loop", "tile", "anchor", "allowSemiAlpha"];
const PARAM_ORDER = ["type", "value", "min", "max", "label"];
const LAYER_ORDER = ["in", "mode", "offset", "visible"];

type TextEdit = { start: number; end: number; insert: string };

function rootObject(text: string): CstObject {
  const cst = parseCst(text);
  if (cst?.kind !== "object") throw new EditError("E_EDIT_FILE", "ファイルが JSON オブジェクトとして読めません。");
  return cst;
}

function section(text: string, key: string): CstObject | undefined {
  const val = findMember(rootObject(text), key)?.value;
  return val?.kind === "object" ? val : undefined;
}

function nodesObject(text: string): CstObject {
  const val = section(text, "nodes");
  if (!val) throw new EditError("E_EDIT_FILE", '"nodes" がありません。');
  return val;
}

function nodeMember(text: string, id: string): CstMember & { value: CstObject } {
  const member = findMember(nodesObject(text), id);
  if (member?.value.kind !== "object") throw new EditError("E_EDIT_TARGET", `ノード "${id}" がありません。`);
  return member as CstMember & { value: CstObject };
}

function stringAt(text: string, node: CstNode | undefined): string | undefined {
  return node?.kind === "string" ? (valueOf(text, node) as string) : undefined;
}

function defOf(text: string, node: CstObject): NodeDef | undefined {
  const type = stringAt(text, findMember(node, "type")?.value);
  return type === undefined ? undefined : NODE_MAP.get(type);
}

function isOutputType(type: string | undefined): boolean {
  return type !== undefined && type.startsWith("output.");
}

function insertIndex(object: CstObject, order: readonly string[], key: string): number {
  const rank = (name: string): number => {
    const idx = order.indexOf(name);
    return idx < 0 ? order.length - 1.5 : idx;
  };
  const mine = rank(key);
  const idx = object.members.findIndex((member) => rank(member.key) > mine);
  return idx < 0 ? object.members.length : idx;
}

function nodeKeyOrder(def: NodeDef | undefined): string[] {
  return ["type", ...Object.keys(def?.inputs ?? {}), ...Object.keys(def?.params ?? {}), "comment"];
}

function setMember(
  text: string,
  object: CstObject,
  order: readonly string[],
  key: string,
  value: JsonValue | undefined,
  multiline = false,
): string {
  const index = object.members.findLastIndex((member) => member.key === key);
  if (value === undefined) return index < 0 ? text : removeMember(text, object, index);
  if (index >= 0) return patchValue(text, object.members[index]!.value, value);
  return insertMember(text, object, key, value, { index: insertIndex(object, order, key), multiline });
}

function applyEdits(text: string, edits: TextEdit[]): string {
  let result = text;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.insert + result.slice(edit.end);
  }
  return result;
}

function sliceWithEdits(text: string, start: number, end: number, edits: TextEdit[]): string {
  const local = edits
    .filter((e) => e.start >= start && e.end <= end)
    .map((e) => ({ start: e.start - start, end: e.end - start, insert: e.insert }));
  return applyEdits(text.slice(start, end), local);
}

function checkIdent(kind: string, name: string, used?: CstObject): void {
  if (!IDENT.test(name)) {
    throw new EditError("E_EDIT_NAME", `${kind}の名前 "${name}" は使えません。英小文字で始め、英数字と _ だけにしてください。`);
  }
  if (findMember(used, name)) {
    throw new EditError("E_EDIT_NAME", `${kind}の名前 "${name}" はすでに使われています。`);
  }
}

function freshNodeId(type: string, used: CstObject, baseOverride?: string): string {
  const base = baseOverride ?? type.slice(type.indexOf(".") + 1);
  if (!findMember(used, base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}${n}`;
    if (!findMember(used, candidate)) return candidate;
  }
}

/** ノードが直接依存しているノード ID（inputs + composite.layers）。 */
export function nodeDependencies(text: string, node: CstObject): string[] {
  const deps: string[] = [];
  const def = defOf(text, node);
  for (const input of Object.keys(def?.inputs ?? {})) {
    const src = stringAt(text, findMember(node, input)?.value);
    if (src !== undefined) deps.push(src);
  }
  const layersVal = findMember(node, "layers")?.value;
  if (layersVal?.kind === "array") {
    for (const item of layersVal.items) {
      if (item.kind === "string") {
        deps.push(valueOf(text, item) as string);
      } else if (item.kind === "object") {
        const src = stringAt(text, findMember(item, "in")?.value);
        if (src !== undefined) deps.push(src);
      }
    }
  }
  return deps;
}

/** from の上流（入力や layers をたどった先）に targetId があるか。 */
function dependsOn(text: string, from: string, targetId: string): boolean {
  const all = nodesObject(text);
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === targetId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = findMember(all, id)?.value;
    if (node?.kind !== "object") continue;
    for (const dep of nodeDependencies(text, node)) stack.push(dep);
  }
  return false;
}

function collectStrings(node: CstNode, out: CstNode[], skipKeys: ReadonlySet<string>): void {
  if (node.kind === "string") out.push(node);
  else if (node.kind === "array") for (const item of node.items) collectStrings(item, out, skipKeys);
  else if (node.kind === "object") {
    for (const member of node.members) {
      if (!skipKeys.has(member.key)) collectStrings(member.value, out, skipKeys);
    }
  }
}

// ---- ノード編集 ----------------------------------------------------------------------------------

/** ノードの入力・パラメータ・comment を書く。value が undefined ならキーを消す（既定値へ戻す）。 */
export function setNodeValue(text: string, nodeId: string, key: string, value: JsonValue | undefined): string {
  const node = nodeMember(text, nodeId).value;
  if (key === "type") throw new EditError("E_EDIT_TARGET", "ノードの type は変えられません。");
  const def = defOf(text, node);
  const known =
    key === "comment" ||
    def === undefined ||
    Object.hasOwn(def.inputs, key) ||
    Object.hasOwn(def.params, key);
  if (!known && value !== undefined) {
    throw new EditError("E_EDIT_TARGET", `${def!.type} に "${key}" というキーはありません。`);
  }
  return setMember(text, node, nodeKeyOrder(def), key, value);
}

/** 入力をつなぐ。sourceId が null ならつなぎを外す。 */
export function connectInput(text: string, nodeId: string, input: string, sourceId: string | null): string {
  const node = nodeMember(text, nodeId).value;
  const def = defOf(text, node);
  if (!def || !Object.hasOwn(def.inputs, input)) {
    throw new EditError("E_EDIT_TARGET", `ノード "${nodeId}" に "${input}" という入力はありません。`);
  }
  if (sourceId === null) return setMember(text, node, nodeKeyOrder(def), input, undefined);
  const source = nodeMember(text, sourceId).value;
  if (isOutputType(stringAt(text, findMember(source, "type")?.value))) {
    throw new EditError("E_EDIT_TARGET", `"${sourceId}" は出力ノードなので他の入力にはつなげません。`);
  }
  if (dependsOn(text, sourceId, nodeId)) {
    throw new EditError("E_EDIT_CYCLE", `"${sourceId}" を "${nodeId}" の ${input} につなぐと循環になります。`);
  }
  return setMember(text, node, nodeKeyOrder(def), input, sourceId);
}

/** `composite.layers` の layers 配列にレイヤーを 1 つ追加する。 */
export function addLayer(
  text: string,
  nodeId: string,
  sourceId: string,
  options?: { mode?: LayerBlendMode; offset?: [number, number]; index?: number },
): string {
  const node = nodeMember(text, nodeId).value;
  const source = nodeMember(text, sourceId).value;
  if (isOutputType(stringAt(text, findMember(source, "type")?.value))) {
    throw new EditError("E_EDIT_TARGET", `"${sourceId}" は出力ノードなのでレイヤーには入れられません。`);
  }
  if (dependsOn(text, sourceId, nodeId)) {
    throw new EditError("E_EDIT_CYCLE", `"${sourceId}" を "${nodeId}" のレイヤーに足すと循環になります。`);
  }
  const hasExtra = (options?.mode !== undefined && options.mode !== "normal") || options?.offset !== undefined;
  const entry: JsonValue = hasExtra
    ? {
        in: sourceId,
        ...(options?.mode && options.mode !== "normal" ? { mode: options.mode } : {}),
        ...(options?.offset ? { offset: options.offset } : {}),
      }
    : sourceId;
  const layersVal = findMember(node, "layers")?.value;
  if (layersVal?.kind === "array") {
    return options?.index !== undefined ? insertItem(text, layersVal, options.index, entry) : appendItem(text, layersVal, entry);
  }
  return setMember(text, node, nodeKeyOrder(defOf(text, node)), "layers", [entry]);
}

/** `composite.layers` から指定位置のレイヤーを消す。 */
export function removeLayer(text: string, nodeId: string, index: number): string {
  const node = nodeMember(text, nodeId).value;
  const layersVal = findMember(node, "layers")?.value;
  if (layersVal?.kind !== "array" || index < 0 || index >= layersVal.items.length) {
    throw new EditError("E_EDIT_TARGET", `ノード "${nodeId}" のレイヤー ${index} がありません。`);
  }
  return removeItem(text, layersVal, index);
}

/** `composite.layers` の指定レイヤーの `in` / `mode` / `offset` / `visible` を変更する。 */
export function setLayerField(
  text: string,
  nodeId: string,
  index: number,
  key: "in" | "mode" | "offset" | "visible",
  value: JsonValue | undefined,
): string {
  const node = nodeMember(text, nodeId).value;
  const layersVal = findMember(node, "layers")?.value;
  if (layersVal?.kind !== "array" || index < 0 || index >= layersVal.items.length) {
    throw new EditError("E_EDIT_TARGET", `ノード "${nodeId}" のレイヤー ${index} がありません。`);
  }
  if (key === "in" && typeof value === "string") {
    const src = nodeMember(text, value).value;
    if (isOutputType(stringAt(text, findMember(src, "type")?.value))) {
      throw new EditError("E_EDIT_TARGET", `"${value}" は出力ノードなので接続できません。`);
    }
    if (dependsOn(text, value, nodeId)) {
      throw new EditError("E_EDIT_CYCLE", `"${value}" を "${nodeId}" につなぐと循環になります。`);
    }
  }
  const item = layersVal.items[index]!;
  if (item.kind === "string") {
    const currentIn = valueOf(text, item) as string;
    if (key === "in" && typeof value === "string") {
      return replaceValue(text, item, value);
    }
    if (value === undefined || (key === "mode" && value === "normal") || (key === "visible" && value === true)) {
      return text;
    }
    const obj: JsonObject = { in: currentIn, [key]: value };
    return replaceValue(text, item, obj);
  }
  if (item.kind !== "object") {
    throw new EditError("E_EDIT_TARGET", `レイヤー ${index} の形式が不正です。`);
  }
  const normalized =
    (key === "mode" && value === "normal") || (key === "visible" && value === true) ? undefined : value;
  return setMember(text, item, LAYER_ORDER, key, normalized);
}

/** `composite.layers` のレイヤー順を移動する。 */
export function moveLayer(text: string, nodeId: string, fromIndex: number, toIndex: number): string {
  const node = nodeMember(text, nodeId).value;
  const layersVal = findMember(node, "layers")?.value;
  if (layersVal?.kind !== "array") throw new EditError("E_EDIT_TARGET", `ノード "${nodeId}" に layers がありません。`);
  const len = layersVal.items.length;
  if (fromIndex < 0 || fromIndex >= len || toIndex < 0 || toIndex >= len || fromIndex === toIndex) return text;
  const values = layersVal.items.map((item) => valueOf(text, item) as JsonValue);
  const [moved] = values.splice(fromIndex, 1);
  values.splice(toIndex, 0, moved!);
  return replaceValue(text, layersVal, values);
}

export interface AddNodeOptions {
  id?: string;
  values?: Record<string, JsonValue>;
}

/** ノードを足す。出力ノードより前（出力ノードがなければ末尾）に置く。 */
export function addNode(text: string, type: string, options: AddNodeOptions = {}): { text: string; id: string } {
  const def = NODE_MAP.get(type);
  if (!def) throw new EditError("E_EDIT_TARGET", `"${type}" という種類のノードはありません。`);
  const all = nodesObject(text);
  const id = options.id ?? freshNodeId(type, all);
  if (options.id !== undefined) checkIdent("ノード", id, all);

  const values = options.values ?? {};
  const order = nodeKeyOrder(def);
  for (const key of Object.keys(values)) {
    if (key === "type" || !order.includes(key)) {
      throw new EditError("E_EDIT_TARGET", `${type} に "${key}" というキーはありません。`);
    }
  }
  const node: JsonObject = { type };
  for (const key of order) {
    if (key !== "type" && Object.hasOwn(values, key)) node[key] = values[key]!;
  }

  let index = all.members.length;
  if (!isOutputType(type)) {
    const firstOutput = all.members.findIndex(
      (member) => member.value.kind === "object" && isOutputType(stringAt(text, findMember(member.value, "type")?.value)),
    );
    if (firstOutput >= 0) index = firstOutput;
  }
  return { text: insertMember(text, all, id, node, { index, multiline: true }), id };
}

/** ノードを消す。参照していた inputs・composite.layers・layout も掃除する。 */
export function removeNode(text: string, nodeId: string): string {
  const all = nodesObject(text);
  const idx = all.members.findLastIndex((member) => member.key === nodeId);
  if (idx < 0) throw new EditError("E_EDIT_TARGET", `ノード "${nodeId}" がありません。`);
  let result = removeMember(text, all, idx);

  for (;;) {
    let changed = false;
    for (const member of nodesObject(result).members) {
      if (member.value.kind !== "object") continue;
      const def = defOf(result, member.value);
      const input = Object.keys(def?.inputs ?? {}).find(
        (name) => stringAt(result, findMember(member.value, name)?.value) === nodeId,
      );
      if (input !== undefined) {
        result = setMember(result, member.value, [], input, undefined);
        changed = true;
        break;
      }
      const layersVal = findMember(member.value, "layers")?.value;
      if (layersVal?.kind === "array") {
        const layerIdx = layersVal.items.findIndex((item) => {
          if (item.kind === "string") return valueOf(result, item) === nodeId;
          if (item.kind === "object") return stringAt(result, findMember(item, "in")?.value) === nodeId;
          return false;
        });
        if (layerIdx >= 0) {
          result = removeItem(result, layersVal, layerIdx);
          changed = true;
          break;
        }
      }
    }
    if (!changed) break;
  }
  return removeLayoutEntry(result, nodeId);
}

/** ノード ID を変える。inputs・composite.layers・layout の参照もまとめて変える。 */
export function renameNode(text: string, oldId: string, newId: string): string {
  if (oldId === newId) return text;
  const all = nodesObject(text);
  const target = nodeMember(text, oldId);
  checkIdent("ノード", newId, all);

  const edits: TextEdit[] = [{ start: target.keyStart, end: target.keyEnd, insert: JSON.stringify(newId) }];
  for (const member of all.members) {
    if (member.value.kind !== "object") continue;
    const def = defOf(text, member.value);
    for (const input of Object.keys(def?.inputs ?? {})) {
      const source = findMember(member.value, input)?.value;
      if (source && stringAt(text, source) === oldId) {
        edits.push({ start: source.start, end: source.end, insert: JSON.stringify(newId) });
      }
    }
    const layersVal = findMember(member.value, "layers")?.value;
    if (layersVal?.kind === "array") {
      for (const item of layersVal.items) {
        if (item.kind === "string" && valueOf(text, item) === oldId) {
          edits.push({ start: item.start, end: item.end, insert: JSON.stringify(newId) });
        } else if (item.kind === "object") {
          const inNode = findMember(item, "in")?.value;
          if (inNode && stringAt(text, inNode) === oldId) {
            edits.push({ start: inNode.start, end: inNode.end, insert: JSON.stringify(newId) });
          }
        }
      }
    }
  }
  const position = findMember(section(text, "layout"), oldId);
  if (position) edits.push({ start: position.keyStart, end: position.keyEnd, insert: JSON.stringify(newId) });
  return applyEdits(text, edits);
}

/** ノードを複製する（出力ノードは複製不可）。 */
export function duplicateNodes(text: string, nodeIds: readonly string[]): { text: string; ids: string[] } {
  const unique = [...new Set(nodeIds)];
  if (unique.length === 0) throw new EditError("E_EDIT_TARGET", "複製するノードを選んでください。");
  const all = nodesObject(text);
  const selected = new Set(unique);
  for (const id of unique) {
    const member = nodeMember(text, id);
    const type = stringAt(text, findMember(member.value, "type")?.value);
    if (isOutputType(type)) throw new EditError("E_EDIT_TARGET", `出力ノード（${id}）は複製できません。`);
  }
  const ordered = all.members.filter(
    (member): member is CstMember & { value: CstObject } => selected.has(member.key) && member.value.kind === "object",
  );

  const taken = new Set<string>(all.members.map((member) => member.key));
  const idMap = new Map<string, string>();
  for (const member of ordered) {
    const base = member.key.replace(/\d+$/, "") || member.key;
    let id = "";
    for (let n = 2; ; n++) {
      const cand = `${base}${n}`;
      if (!taken.has(cand)) {
        id = cand;
        break;
      }
    }
    taken.add(id);
    idMap.set(member.key, id);
  }

  const built = ordered.map((member) => {
    const def = defOf(text, member.value);
    const edits: TextEdit[] = [];
    for (const input of Object.keys(def?.inputs ?? {})) {
      const source = findMember(member.value, input)?.value;
      const sourceId = stringAt(text, source);
      const mapped = sourceId === undefined ? undefined : idMap.get(sourceId);
      if (source && mapped !== undefined) edits.push({ start: source.start, end: source.end, insert: JSON.stringify(mapped) });
    }
    const layersVal = findMember(member.value, "layers")?.value;
    if (layersVal?.kind === "array") {
      for (const item of layersVal.items) {
        if (item.kind === "string") {
          const mapped = idMap.get(valueOf(text, item) as string);
          if (mapped !== undefined) edits.push({ start: item.start, end: item.end, insert: JSON.stringify(mapped) });
        } else if (item.kind === "object") {
          const inNode = findMember(item, "in")?.value;
          const sid = stringAt(text, inNode);
          const mapped = sid === undefined ? undefined : idMap.get(sid);
          if (inNode && mapped !== undefined) edits.push({ start: inNode.start, end: inNode.end, insert: JSON.stringify(mapped) });
        }
      }
    }
    return {
      oldId: member.key,
      id: idMap.get(member.key)!,
      raw: sliceWithEdits(text, member.value.start, member.value.end, edits),
      indent: lineIndent(text, member.keyStart),
    };
  });

  const lastSelectedIndex = all.members.reduce((last, member, idx) => (selected.has(member.key) ? idx : last), -1);
  const firstOutput = all.members.findIndex(
    (member) => member.value.kind === "object" && isOutputType(stringAt(text, findMember(member.value, "type")?.value)),
  );
  let index = lastSelectedIndex + 1;
  if (firstOutput >= 0 && index > firstOutput) index = firstOutput;

  let result = text;
  for (const entry of built) {
    result = insertRawMember(result, nodesObject(result), entry.id, entry.raw, entry.indent, { index, multiline: true });
    index++;
  }

  const layout = section(text, "layout");
  const positions: Record<string, [number, number]> = {};
  for (const entry of built) {
    const posNode = findMember(layout, entry.oldId)?.value;
    const val = posNode ? valueOf(text, posNode) : undefined;
    if (Array.isArray(val) && typeof val[0] === "number" && typeof val[1] === "number") {
      positions[entry.id] = [val[0] + 32, val[1] + 32];
    }
  }
  if (Object.keys(positions).length > 0) result = setLayout(result, positions);
  return { text: result, ids: built.map((e) => e.id) };
}

// ---- params --------------------------------------------------------------------------------------

function paramMember(text: string, name: string): CstMember {
  const member = findMember(section(text, "params"), name);
  if (!member) throw new EditError("E_EDIT_TARGET", `params に "${name}" がありません。`);
  return member;
}

/** params の値を変える。長い書き方なら value だけを変える。 */
export function setGraphParamValue(text: string, name: string, value: JsonValue): string {
  const member = paramMember(text, name);
  if (member.value.kind !== "object") return patchValue(text, member.value, value);
  return setMember(text, member.value, PARAM_ORDER, "value", value);
}

/** params に 1 つ足す。 */
export function addGraphParam(text: string, name: string, definition: JsonValue): string {
  let result = text;
  if (!section(result, "params")) {
    const top = rootObject(result);
    if (findMember(top, "params")) throw new EditError("E_EDIT_FILE", '"params" がオブジェクトではありません。');
    result = insertMember(result, top, "params", {}, { index: insertIndex(top, TOP_ORDER, "params"), multiline: true });
  }
  const params = section(result, "params")!;
  checkIdent("params", name, params);
  return insertMember(result, params, name, definition, { multiline: true });
}

/** params から 1 つ消す。空になった params はキーごと消す。 */
export function removeGraphParam(text: string, name: string): string {
  const params = section(text, "params");
  const index = params?.members.findLastIndex((member) => member.key === name) ?? -1;
  if (!params || index < 0) throw new EditError("E_EDIT_TARGET", `params に "${name}" がありません。`);
  if (params.members.length > 1) return removeMember(text, params, index);
  const top = rootObject(text);
  return removeMember(text, top, top.members.findLastIndex((member) => member.key === "params"));
}

export interface GraphParamMeta {
  label?: string;
  min?: number;
  max?: number;
}

export function setGraphParamMeta(text: string, name: string, meta: GraphParamMeta): string {
  const keys = ["min", "max", "label"] as const;
  const member = paramMember(text, name);
  if (member.value.kind !== "object") {
    if (keys.every((k) => meta[k] === undefined)) return text;
    const value = valueOf(text, member.value) as JsonValue;
    const type =
      typeof value === "number"
        ? Number.isInteger(value)
          ? "int"
          : "number"
        : typeof value === "boolean"
          ? "bool"
          : Array.isArray(value)
            ? "vec2"
            : "color";
    const definition: JsonObject = { type, value };
    for (const k of keys) if (meta[k] !== undefined) definition[k] = meta[k]!;
    return replaceValue(text, member.value, definition);
  }
  let result = text;
  for (const k of keys) {
    const current = paramMember(result, name).value as CstObject;
    result = setMember(result, current, PARAM_ORDER, k, meta[k]);
  }
  return result;
}

export function renameGraphParam(text: string, oldName: string, newName: string): string {
  if (oldName === newName) return text;
  const target = paramMember(text, oldName);
  checkIdent("params", newName, section(text, "params"));
  const edits: TextEdit[] = [{ start: target.keyStart, end: target.keyEnd, insert: JSON.stringify(newName) }];
  const ref = new RegExp(`\\$${oldName}(?![a-zA-Z0-9_])`, "g");
  const strings: CstNode[] = [];
  const skip = new Set(["type", "comment"]);
  const pal = section(text, "palette");
  const vars = section(text, "vars");
  if (pal) collectStrings(pal, strings, skip);
  if (vars) collectStrings(vars, strings, skip);
  collectStrings(nodesObject(text), strings, skip);
  for (const node of strings) {
    const before = valueOf(text, node) as string;
    const after = before.replace(ref, `$${newName}`);
    if (after !== before) edits.push({ start: node.start, end: node.end, insert: JSON.stringify(after) });
  }
  return applyEdits(text, edits);
}

// ---- palette -------------------------------------------------------------------------------------

function paletteMember(text: string, name: string): CstMember {
  const member = findMember(section(text, "palette"), name);
  if (!member) throw new EditError("E_EDIT_TARGET", `palette に "${name}" がありません。`);
  return member;
}

/** palette のエントリ（単色・色配列・ramp() 式）を書き換える。 */
export function setPaletteEntry(text: string, name: string, value: JsonValue): string {
  const member = paletteMember(text, name);
  return patchValue(text, member.value, value);
}

/** palette 内の配列ランプの 1 色だけを最小差分で書き換える。 */
export function setPaletteRampStop(text: string, name: string, index: number, color: string): string {
  const member = paletteMember(text, name);
  if (member.value.kind !== "array") {
    throw new EditError("E_EDIT_TARGET", `palette.${name} は色配列ランプではありません。`);
  }
  const item = member.value.items[index];
  if (!item) throw new EditError("E_EDIT_TARGET", `palette.${name}[${index}] がありません。`);
  return patchValue(text, item, color);
}

/** palette に新しい色またはランプを追加する。 */
export function addPaletteEntry(text: string, name: string, value: JsonValue): string {
  let result = text;
  if (!section(result, "palette")) {
    const top = rootObject(result);
    if (findMember(top, "palette")) throw new EditError("E_EDIT_FILE", '"palette" がオブジェクトではありません。');
    result = insertMember(result, top, "palette", {}, { index: insertIndex(top, TOP_ORDER, "palette"), multiline: true });
  }
  const pal = section(result, "palette")!;
  checkIdent("palette", name, pal);
  return insertMember(result, pal, name, value, { multiline: true });
}

/** palette からエントリを削除する。空になったら palette キーごと消す。 */
export function removePaletteEntry(text: string, name: string): string {
  const pal = section(text, "palette");
  const index = pal?.members.findLastIndex((m) => m.key === name) ?? -1;
  if (!pal || index < 0) throw new EditError("E_EDIT_TARGET", `palette に "${name}" がありません。`);
  if (pal.members.length > 1) return removeMember(text, pal, index);
  const top = rootObject(text);
  return removeMember(text, top, top.members.findLastIndex((m) => m.key === "palette"));
}

/** palette の名前を変更し、ノード内の `@oldName` 参照も追随させる。 */
export function renamePaletteEntry(text: string, oldName: string, newName: string): string {
  if (oldName === newName) return text;
  const target = paletteMember(text, oldName);
  checkIdent("palette", newName, section(text, "palette"));
  const edits: TextEdit[] = [{ start: target.keyStart, end: target.keyEnd, insert: JSON.stringify(newName) }];
  const ref = new RegExp(`@${oldName}(?![a-zA-Z0-9_])`, "g");
  const strings: CstNode[] = [];
  collectStrings(nodesObject(text), strings, new Set(["type", "comment"]));
  for (const node of strings) {
    const before = valueOf(text, node) as string;
    const after = before.replace(ref, `@${newName}`);
    if (after !== before) edits.push({ start: node.start, end: node.end, insert: JSON.stringify(after) });
  }
  return applyEdits(text, edits);
}

// ---- canvas / description / layout ---------------------------------------------------------------

export function setCanvasField(
  text: string,
  key: "size" | "frames" | "fps" | "loop" | "tile" | "anchor" | "allowSemiAlpha",
  value: JsonValue | undefined,
): string {
  const canvas = section(text, "canvas");
  if (!canvas) throw new EditError("E_EDIT_FILE", '"canvas" がありません。');
  return setMember(text, canvas, CANVAS_ORDER, key, value);
}

export function setDescription(text: string, value: string | undefined): string {
  const top = rootObject(text);
  const normalized = value === "" ? undefined : value;
  return setMember(text, top, TOP_ORDER, "description", normalized);
}

export function setLayout(text: string, positions: Record<string, readonly [number, number]>): string {
  const entries = Object.entries(positions);
  if (entries.length === 0) return text;
  let result = text;
  if (!section(result, "layout")) {
    const top = rootObject(result);
    if (findMember(top, "layout")) throw new EditError("E_EDIT_FILE", '"layout" がオブジェクトではありません。');
    result = insertMember(result, top, "layout", {}, { index: insertIndex(top, TOP_ORDER, "layout"), multiline: true });
  }
  for (const [id, pos] of entries) {
    const layout = section(result, "layout")!;
    const rounded: [number, number] = [Math.round(pos[0]), Math.round(pos[1])];
    const idx = layout.members.findLastIndex((m) => m.key === id);
    result =
      idx >= 0
        ? patchValue(result, layout.members[idx]!.value, rounded)
        : insertMember(result, layout, id, rounded, { multiline: true });
  }
  return result;
}

export function clearLayout(text: string): string {
  const top = rootObject(text);
  const idx = top.members.findLastIndex((m) => m.key === "layout");
  if (idx < 0) return text;
  return removeMember(text, top, idx);
}

function removeLayoutEntry(text: string, nodeId: string): string {
  const layout = section(text, "layout");
  if (!layout) return text;
  const idx = layout.members.findLastIndex((m) => m.key === nodeId);
  if (idx < 0) return text;
  if (layout.members.length > 1) return removeMember(text, layout, idx);
  return clearLayout(text);
}

// ---- 軽量 1px タッチアップ（pixel.patch への最小差分書き戻し） -----------------------------------

export interface PixelTouchEdit {
  x: number;
  y: number;
  /** 文字列: 色 / "@palette" / "@ramp[i]"、null: 透過消去、undefined: パッチ上書きを取り消し（元へ戻す）。 */
  color: string | null | undefined;
}

export interface PixelTouchOptions {
  /** true にすると複数フレームでも全フレーム共通の `pixels` に書く。既定は frames > 1 なら `perFrame[frame]`。 */
  allFrames?: boolean;
}

/** 出力ノード（output.*）の直前に接続されている `pixel.patch` ノード ID を探す。なければ null。 */
export function findTrailingPatchNode(text: string): string | null {
  const all = nodesObject(text);
  const outputs: CstObject[] = [];
  for (const member of all.members) {
    if (member.value.kind !== "object") continue;
    const type = stringAt(text, findMember(member.value, "type")?.value);
    if (isOutputType(type)) outputs.push(member.value);
  }
  if (outputs.length === 0) return null;
  const firstIn = stringAt(text, findMember(outputs[0]!, "in")?.value);
  if (!firstIn) return null;
  const upstream = findMember(all, firstIn)?.value;
  if (upstream?.kind !== "object") return null;
  const upType = stringAt(text, findMember(upstream, "type")?.value);
  return upType === "pixel.patch" ? firstIn : null;
}

function canvasFramesCount(text: string): number {
  const canvas = section(text, "canvas");
  const framesNode = findMember(canvas, "frames")?.value;
  if (!framesNode) return 1;
  const val = valueOf(text, framesNode);
  return typeof val === "number" && Number.isInteger(val) && val >= 1 ? val : 1;
}

/**
 * 出力直前の `pixel.patch` ノード（なければ `touch` を新規挿入し全 `output.*` の `in` を差し替え）へ、
 * 1px 単位の補正を最小差分で書き込む。
 */
export function applyPixelTouchUp(
  text: string,
  frame: number,
  edits: readonly PixelTouchEdit[],
  options: PixelTouchOptions = {},
): { text: string; nodeId: string } {
  if (edits.length === 0) {
    return { text, nodeId: findTrailingPatchNode(text) ?? "" };
  }

  // 同一座標の重複編集は最後のもので折りたたむ（順序は最初の出現を維持）
  const deduped = new Map<string, PixelTouchEdit>();
  for (const e of edits) {
    const rx = Math.round(e.x);
    const ry = Math.round(e.y);
    deduped.set(`${rx},${ry}`, { x: rx, y: ry, color: e.color });
  }
  const normalizedEdits = [...deduped.values()];

  let result = text;
  let patchNodeId = findTrailingPatchNode(result);

  if (patchNodeId === null) {
    // すべて「パッチ取消」だけなら新規ノードは作らない
    if (normalizedEdits.every((e) => e.color === undefined)) {
      return { text, nodeId: "" };
    }
    const all = nodesObject(result);
    const outputEntries: Array<{ id: string; inId: string | undefined }> = [];
    for (const member of all.members) {
      if (member.value.kind !== "object") continue;
      const type = stringAt(result, findMember(member.value, "type")?.value);
      if (isOutputType(type)) {
        outputEntries.push({ id: member.key, inId: stringAt(result, findMember(member.value, "in")?.value) });
      }
    }
    if (outputEntries.length === 0) {
      throw new EditError("E_EDIT_TARGET", "出力ノードがないため 1px タッチアップを追加できません。");
    }
    const prevFinalId = outputEntries.find((o) => o.inId !== undefined)?.inId;
    const newId = freshNodeId("pixel.patch", all, "touch");
    const added = addNode(result, "pixel.patch", {
      id: newId,
      values: prevFinalId ? { in: prevFinalId } : {},
    });
    result = added.text;
    patchNodeId = added.id;
    // すべての出力ノードの in を新しい pixel.patch ノードへ差し替える（複数出力整合性維持）
    for (const out of outputEntries) {
      result = connectInput(result, out.id, "in", patchNodeId);
    }
  }

  const frames = canvasFramesCount(result);
  const usePerFrame = frames > 1 && !options.allFrames;
  const frameKey = String(Math.max(0, Math.round(frame)));

  if (!usePerFrame) {
    result = patchPixelArrayMember(result, patchNodeId, "pixels", normalizedEdits);
  } else {
    result = patchPerFramePixels(result, patchNodeId, frameKey, normalizedEdits);
  }

  return { text: result, nodeId: patchNodeId };
}

function patchPixelArrayInPlace(text: string, array: CstArray, edits: readonly PixelTouchEdit[]): { text: string; empty: boolean } {
  let result = text;
  const editMap = new Map<string, PixelTouchEdit>(edits.map((e) => [`${e.x},${e.y}`, e]));
  const handled = new Set<string>();

  // 既存要素の書き換え・削除（後ろから走査して位置ズレを防ぐ）
  const items = array.items;
  const indicesToRemove: number[] = [];
  const replacements: TextEdit[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (item.kind !== "array" || item.items.length !== 3) continue;
    const raw = valueOf(text, item) as JsonValue[];
    if (typeof raw[0] !== "number" || typeof raw[1] !== "number") continue;
    const key = `${Math.round(raw[0])},${Math.round(raw[1])}`;
    const edit = editMap.get(key);
    if (!edit) continue;
    handled.add(key);
    if (edit.color === undefined) {
      indicesToRemove.push(i);
    } else {
      const nextRaw = formatValue([edit.x, edit.y, edit.color]);
      if (text.slice(item.start, item.end) !== nextRaw) {
        replacements.push({ start: item.start, end: item.end, insert: nextRaw });
      }
    }
  }

  if (replacements.length > 0) {
    result = applyEdits(result, replacements);
  }

  // 削除がある場合は 1 つずつ後ろから removeItem（CST 位置ずれ防止）
  const remainingCount = items.length - indicesToRemove.length;
  const toAppend = edits.filter((e) => !handled.has(`${e.x},${e.y}`) && e.color !== undefined);
  return { text: result, empty: remainingCount === 0 && toAppend.length === 0 };
}

function patchPixelArrayMember(
  text: string,
  nodeId: string,
  fieldName: "pixels",
  edits: readonly PixelTouchEdit[],
): string {
  let result = text;
  const node = nodeMember(result, nodeId).value;
  const def = defOf(result, node);
  const existing = findMember(node, fieldName)?.value;

  if (existing?.kind !== "array") {
    const initial: JsonValue[] = edits
      .filter((e) => e.color !== undefined)
      .map((e) => [e.x, e.y, e.color!]);
    if (initial.length === 0) return result;
    return setMember(result, node, nodeKeyOrder(def), fieldName, initial);
  }

  // まず既存エントリの値変更だけ最小差分で適用
  result = patchPixelArrayInPlace(result, existing, edits).text;

  // 削除対象を後ろから消す
  const editMap = new Map(edits.map((e) => [`${e.x},${e.y}`, e]));
  const handled = new Set<string>();
  for (;;) {
    const curNode = nodeMember(result, nodeId).value;
    const curArr = findMember(curNode, fieldName)?.value;
    if (curArr?.kind !== "array") break;
    let removeIdx = -1;
    for (let i = curArr.items.length - 1; i >= 0; i--) {
      const item = curArr.items[i]!;
      if (item.kind !== "array" || item.items.length !== 3) continue;
      const raw = valueOf(result, item) as JsonValue[];
      if (typeof raw[0] !== "number" || typeof raw[1] !== "number") continue;
      const key = `${Math.round(raw[0])},${Math.round(raw[1])}`;
      const edit = editMap.get(key);
      if (!edit) continue;
      handled.add(key);
      if (edit.color === undefined) {
        removeIdx = i;
        break;
      }
    }
    if (removeIdx < 0) break;
    result = removeItem(result, curArr, removeIdx);
  }

  // 新規座標を末尾へ追記
  for (const edit of edits) {
    if (handled.has(`${edit.x},${edit.y}`) || edit.color === undefined) continue;
    const curNode = nodeMember(result, nodeId).value;
    const curArr = findMember(curNode, fieldName)?.value;
    if (curArr?.kind === "array") {
      result = appendItem(result, curArr, [edit.x, edit.y, edit.color]);
    }
  }

  // 空になったらキーを消す
  const finalNode = nodeMember(result, nodeId).value;
  const finalArr = findMember(finalNode, fieldName)?.value;
  if (finalArr?.kind === "array" && finalArr.items.length === 0) {
    result = setMember(result, finalNode, nodeKeyOrder(def), fieldName, undefined);
  }

  return result;
}

function patchPerFramePixels(
  text: string,
  nodeId: string,
  frameKey: string,
  edits: readonly PixelTouchEdit[],
): string {
  let result = text;
  const node = nodeMember(result, nodeId).value;
  const def = defOf(result, node);
  const perFrame = findMember(node, "perFrame")?.value;

  if (perFrame?.kind !== "object") {
    const initial: JsonValue[] = edits
      .filter((e) => e.color !== undefined)
      .map((e) => [e.x, e.y, e.color!]);
    if (initial.length === 0) return result;
    return setMember(result, node, nodeKeyOrder(def), "perFrame", { [frameKey]: initial });
  }

  const frameArr = findMember(perFrame, frameKey)?.value;
  if (frameArr?.kind !== "array") {
    const initial: JsonValue[] = edits
      .filter((e) => e.color !== undefined)
      .map((e) => [e.x, e.y, e.color!]);
    if (initial.length === 0) return result;
    // フレーム番号の昇順位置に挿入
    const fNum = Number(frameKey);
    const idx = perFrame.members.findIndex((m) => Number(m.key) > fNum);
    return insertMember(result, perFrame, frameKey, initial, { index: idx < 0 ? perFrame.members.length : idx });
  }

  result = patchPixelArrayInPlace(result, frameArr, edits).text;

  const editMap = new Map(edits.map((e) => [`${e.x},${e.y}`, e]));
  const handled = new Set<string>();
  for (;;) {
    const curPf = findMember(nodeMember(result, nodeId).value, "perFrame")?.value;
    const curArr = curPf?.kind === "object" ? findMember(curPf, frameKey)?.value : undefined;
    if (curArr?.kind !== "array") break;
    let removeIdx = -1;
    for (let i = curArr.items.length - 1; i >= 0; i--) {
      const item = curArr.items[i]!;
      if (item.kind !== "array" || item.items.length !== 3) continue;
      const raw = valueOf(result, item) as JsonValue[];
      if (typeof raw[0] !== "number" || typeof raw[1] !== "number") continue;
      const key = `${Math.round(raw[0])},${Math.round(raw[1])}`;
      const edit = editMap.get(key);
      if (!edit) continue;
      handled.add(key);
      if (edit.color === undefined) {
        removeIdx = i;
        break;
      }
    }
    if (removeIdx < 0) break;
    result = removeItem(result, curArr, removeIdx);
  }

  for (const edit of edits) {
    if (handled.has(`${edit.x},${edit.y}`) || edit.color === undefined) continue;
    const curPf = findMember(nodeMember(result, nodeId).value, "perFrame")?.value;
    const curArr = curPf?.kind === "object" ? findMember(curPf, frameKey)?.value : undefined;
    if (curArr?.kind === "array") {
      result = appendItem(result, curArr, [edit.x, edit.y, edit.color]);
    }
  }

  // 空になったフレームキーや空になった perFrame を掃除
  const finalNode = nodeMember(result, nodeId).value;
  const finalPf = findMember(finalNode, "perFrame")?.value;
  if (finalPf?.kind === "object") {
    const finalArr = findMember(finalPf, frameKey)?.value;
    if (finalArr?.kind === "array" && finalArr.items.length === 0) {
      const idx = finalPf.members.findLastIndex((m) => m.key === frameKey);
      if (finalPf.members.length > 1) {
        result = removeMember(result, finalPf, idx);
      } else {
        result = setMember(result, finalNode, nodeKeyOrder(def), "perFrame", undefined);
      }
    }
  }

  return result;
}

// ---- 部品の取り込み・自動修正（Phase 3） --------------------------------------------------------

/** 部品定義をグラフのトップレベル `parts` セクションへ CST 最小差分で取り込む。 */
export function importPart(text: string, partName: string, partDefinition: JsonObject): string {
  if (!IDENT.test(partName)) {
    throw new EditError("E_EDIT_NAME", `部品名 "${partName}" は英小文字始まりの識別子にしてください。`);
  }
  let result = text;
  if (!section(result, "parts")) {
    const top = rootObject(result);
    if (findMember(top, "parts")) throw new EditError("E_EDIT_FILE", '"parts" がオブジェクトではありません。');
    result = insertMember(result, top, "parts", {}, { index: insertIndex(top, TOP_ORDER, "parts"), multiline: true });
  }
  const partsObj = section(result, "parts")!;
  const existingIdx = partsObj.members.findLastIndex((m) => m.key === partName);
  if (existingIdx >= 0) {
    return patchValue(result, partsObj.members[existingIdx]!.value, partDefinition);
  }
  return insertMember(result, partsObj, partName, partDefinition, { multiline: true });
}

/** 出力ノード直前に `pixel.cleanup` を 1 つ挟む（`pxgraph fix` 用）。 */
export function insertCleanupBeforeOutput(
  text: string,
  options: { removeOrphans?: boolean; deJaggy?: boolean } = {},
): { text: string; nodeId: string } {
  const all = nodesObject(text);
  const outputEntries: Array<{ id: string; inId: string | undefined }> = [];
  for (const member of all.members) {
    if (member.value.kind !== "object") continue;
    const type = stringAt(text, findMember(member.value, "type")?.value);
    if (isOutputType(type)) {
      outputEntries.push({ id: member.key, inId: stringAt(text, findMember(member.value, "in")?.value) });
    }
  }
  const prevFinalId = outputEntries.find((o) => o.inId !== undefined)?.inId;
  if (!prevFinalId) throw new EditError("E_EDIT_TARGET", "出力ノードへの接続先が見つかりません。");

  const values: Record<string, JsonValue> = { in: prevFinalId };
  if (options.removeOrphans !== undefined) values.removeOrphans = options.removeOrphans;
  if (options.deJaggy !== undefined) values.deJaggy = options.deJaggy;

  const added = addNode(text, "pixel.cleanup", { values });
  let result = added.text;
  for (const out of outputEntries) {
    result = connectInput(result, out.id, "in", added.id);
  }
  return { text: result, nodeId: added.id };
}

// ---- リグ・IK・ソケット・ヒットボックス直接編集（Phase 13 GUI ギズモ CST 書き戻し） ----------

const RIG_BONE_ORDER = ["parent", "offset", "angle", "pivot", "ik", "spring"] as const;
const RIG_IK_ORDER = ["target", "len1", "len2", "bend"] as const;
const SOCKET_ORDER = ["bone", "pos", "offset", "angle"] as const;
const HITBOX_ORDER = ["kind", "node", "pad", "rect", "visible"] as const;

/** `rig.<boneName>.offset` を CST 最小差分で書き換える。 */
export function setRigBoneOffset(text: string, boneName: string, offset: readonly [number, number]): string {
  const rigSec = section(text, "rig");
  if (!rigSec) throw new EditError("E_EDIT_TARGET", '"rig" セクションがありません。');
  const boneM = findMember(rigSec, boneName);
  if (!boneM || boneM.value.kind !== "object") {
    throw new EditError("E_EDIT_TARGET", `rig.${boneName} が見つかりません。`);
  }
  return setMember(text, boneM.value, RIG_BONE_ORDER, "offset", [Math.round(offset[0]), Math.round(offset[1])]);
}

/** `rig.<boneName>.ik.target` を CST 最小差分で書き換える。 */
export function setRigIkTarget(text: string, boneName: string, target: readonly [number, number]): string {
  const rigSec = section(text, "rig");
  if (!rigSec) throw new EditError("E_EDIT_TARGET", '"rig" セクションがありません。');
  const boneM = findMember(rigSec, boneName);
  if (!boneM || boneM.value.kind !== "object") {
    throw new EditError("E_EDIT_TARGET", `rig.${boneName} が見つかりません。`);
  }
  const ikM = findMember(boneM.value, "ik");
  if (!ikM || ikM.value.kind !== "object") {
    throw new EditError("E_EDIT_TARGET", `rig.${boneName}.ik が見つかりません。`);
  }
  return setMember(text, ikM.value, RIG_IK_ORDER, "target", [Math.round(target[0]), Math.round(target[1])]);
}

/** `sockets.<socketName>` の `pos`（またはボーン追従時は `offset`）を CST 最小差分で書き換える。 */
export function setSocketPos(text: string, socketName: string, vec: readonly [number, number]): string {
  const sec = section(text, "sockets");
  if (!sec) throw new EditError("E_EDIT_TARGET", '"sockets" セクションがありません。');
  const sockM = findMember(sec, socketName);
  if (!sockM || sockM.value.kind !== "object") {
    throw new EditError("E_EDIT_TARGET", `sockets.${socketName} が見つかりません。`);
  }
  const hasBone = findMember(sockM.value, "bone") !== undefined;
  const key = hasBone ? "offset" : "pos";
  return setMember(text, sockM.value, SOCKET_ORDER, key, [Math.round(vec[0]), Math.round(vec[1])]);
}

/** `hitboxes.<hitboxName>.rect` を CST 最小差分で書き換える。 */
export function setHitboxRect(
  text: string,
  hitboxName: string,
  rect: readonly [number, number, number, number],
): string {
  const sec = section(text, "hitboxes");
  if (!sec) throw new EditError("E_EDIT_TARGET", '"hitboxes" セクションがありません。');
  const hbM = findMember(sec, hitboxName);
  if (!hbM || hbM.value.kind !== "object") {
    throw new EditError("E_EDIT_TARGET", `hitboxes.${hitboxName} が見つかりません。`);
  }
  return setMember(text, hbM.value, HITBOX_ORDER, "rect", [
    Math.round(rect[0]),
    Math.round(rect[1]),
    Math.max(1, Math.round(rect[2])),
    Math.max(1, Math.round(rect[3])),
  ]);
}

// ---- Phase 16: ドープシートキー直接編集 & 2D シーンエンティティ座標 CST 書き戻し ----------

/** グラフ内の任意パスにある `{ "keys": [[at, value, ease?], ...] }` 配列を CST 最小差分で置き換える。 */
export function setKeysArrayAtPath(
  text: string,
  path: readonly string[],
  nextKeys: readonly JsonValue[],
): string {
  if (path.length === 0) throw new EditError("E_EDIT_TARGET", "キー編集対象パスが空です。");
  let cur: CstNode = rootObject(text);
  for (const seg of path) {
    if (cur.kind !== "object") {
      throw new EditError("E_EDIT_TARGET", `パス "${path.join(".")}" の途中でオブジェクトではありません。`);
    }
    const m = findMember(cur, seg);
    if (!m) {
      throw new EditError("E_EDIT_TARGET", `パス "${path.join(".")}" の "${seg}" が見つかりません。`);
    }
    cur = m.value;
  }
  if (cur.kind !== "object") {
    throw new EditError("E_EDIT_TARGET", `"${path.join(".")}" は keys オブジェクトではありません。`);
  }
  const keysM = findMember(cur, "keys");
  if (!keysM || keysM.value.kind !== "array") {
    throw new EditError("E_EDIT_TARGET", `"${path.join(".")}.keys" 配列が見つかりません。`);
  }
  const timeOf = (k: JsonValue): number => {
    if (Array.isArray(k) && typeof k[0] === "number") return k[0];
    if (k && typeof k === "object" && !Array.isArray(k) && typeof (k as JsonObject).at === "number") {
      return (k as JsonObject).at as number;
    }
    return 0;
  };
  const sorted = [...nextKeys].sort((a, b) => timeOf(a) - timeOf(b));
  return replaceValue(text, keysM.value, sorted);
}

const SCENE_ENTITY_ORDER = ["id", "graph", "x", "y", "anchor", "clip", "variant", "direction", "flipX", "z", "speed"] as const;

/** `*.scene.px.json` の `entities[index]` の x / y 座標を CST 最小差分で書き換える。 */
export function setSceneEntityPos(sceneText: string, entityIndex: number, x: number, y: number): string {
  const root = rootObject(sceneText);
  const entM = findMember(root, "entities");
  if (!entM || entM.value.kind !== "array") {
    throw new EditError("E_EDIT_TARGET", 'シーンに "entities" 配列がありません。');
  }
  const item = entM.value.items[entityIndex];
  if (!item || item.kind !== "object") {
    throw new EditError("E_EDIT_TARGET", `entities[${entityIndex}] が見つかりません。`);
  }
  let out = setMember(sceneText, item, SCENE_ENTITY_ORDER, "x", Math.round(x));
  // 再パースして同じインデックスの y を更新（文字オフセットずれ防止）
  const root2 = rootObject(out);
  const entM2 = findMember(root2, "entities");
  const item2 = entM2?.value.kind === "array" ? entM2.value.items[entityIndex] : undefined;
  if (item2?.kind === "object") {
    out = setMember(out, item2, SCENE_ENTITY_ORDER, "y", Math.round(y));
  }
  return out;
}
