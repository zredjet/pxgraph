// グラフファイルへの純粋な CST 編集操作（SPEC 14.1）。
// すべての関数は `text -> text` の純粋関数で、変更しない行は 1 バイトも変えない。

import { parseHexColor } from "../graph/color";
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
const VARIANT_IDENT = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
const TOP_ORDER = ["version", "description", "extends", "style", "look", "motion", "directions", "events", "locales", "parallax", "canvas", "palette", "params", "vars", "rig", "slots", "sockets", "hitboxes", "variants", "clips", "parts", "groups", "nodes", "layout"];
const CANVAS_ORDER = ["size", "frames", "fps", "frameDurations", "loop", "tile", "anchor", "allowSemiAlpha"];
const PARAM_ORDER = ["type", "value", "min", "max", "label"];
const LAYER_ORDER = ["in", "mode", "offset", "visible"];
const GROUP_ORDER = ["label", "color", "nodes", "collapsed"];
const PART_PREFIX = "part.";
const RESERVED_PART_INPUT = new Set(["type", "comment", "disabled"]);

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

function nodeInputKeys(text: string, node: CstObject): string[] {
  const type = stringAt(text, findMember(node, "type")?.value);
  if (type?.startsWith(PART_PREFIX)) {
    return partDeclaredInputs(text, type.slice(PART_PREFIX.length));
  }
  return Object.keys(defOf(text, node)?.inputs ?? {});
}

function nodeKeyOrderFor(text: string, node: CstObject): string[] {
  const type = stringAt(text, findMember(node, "type")?.value);
  if (type?.startsWith(PART_PREFIX)) {
    return ["type", ...partDeclaredInputs(text, type.slice(PART_PREFIX.length)), "disabled", "comment"];
  }
  return nodeKeyOrder(defOf(text, node));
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
  return ["type", ...Object.keys(def?.inputs ?? {}), ...Object.keys(def?.params ?? {}), "disabled", "comment"];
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

/** ノードが直接依存しているノード ID（inputs + part.* 宣言入力 + composite.layers）。 */
export function nodeDependencies(text: string, node: CstObject): string[] {
  const deps: string[] = [];
  for (const input of nodeInputKeys(text, node)) {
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
    key === "disabled" ||
    def === undefined ||
    Object.hasOwn(def.inputs, key) ||
    Object.hasOwn(def.params, key);
  if (!known && value !== undefined) {
    throw new EditError("E_EDIT_TARGET", `${def!.type} に "${key}" というキーはありません。`);
  }
  return setMember(text, node, nodeKeyOrder(def), key, value);
}

/** 入力をつなぐ。sourceId が null ならつなぎを外す。`part.*` ノードの宣言入力にも対応する。 */
export function connectInput(text: string, nodeId: string, input: string, sourceId: string | null): string {
  const node = nodeMember(text, nodeId).value;
  const inputKeys = nodeInputKeys(text, node);
  if (!inputKeys.includes(input)) {
    throw new EditError("E_EDIT_TARGET", `ノード "${nodeId}" に "${input}" という入力はありません。`);
  }
  const order = nodeKeyOrderFor(text, node);
  if (sourceId === null) return setMember(text, node, order, input, undefined);
  const source = nodeMember(text, sourceId).value;
  if (isOutputType(stringAt(text, findMember(source, "type")?.value))) {
    throw new EditError("E_EDIT_TARGET", `"${sourceId}" は出力ノードなので他の入力にはつなげません。`);
  }
  if (dependsOn(text, sourceId, nodeId)) {
    throw new EditError("E_EDIT_CYCLE", `"${sourceId}" を "${nodeId}" の ${input} につなぐと循環になります。`);
  }
  return setMember(text, node, order, input, sourceId);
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
    throw new EditError("E_EDIT_CYCLE", `"${sourceId}" を "${nodeId}" のレイヤーに追加すると循環になります。`);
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

/** ノードを追加する。出力ノードより前（出力ノードがなければ末尾）に置く。 */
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

/** ノードを消す。参照していた inputs・part.* 入力・composite.layers・layout・groups も掃除する。 */
export function removeNode(text: string, nodeId: string, options?: { preserveGroups?: boolean }): string {
  const all = nodesObject(text);
  const idx = all.members.findLastIndex((member) => member.key === nodeId);
  if (idx < 0) throw new EditError("E_EDIT_TARGET", `ノード "${nodeId}" がありません。`);
  let result = removeMember(text, all, idx);

  for (;;) {
    let changed = false;
    for (const member of nodesObject(result).members) {
      if (member.value.kind !== "object") continue;
      const input = nodeInputKeys(result, member.value).find(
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
  result = removeLayoutEntry(result, nodeId);

  if (options?.preserveGroups !== true) {
    const groupsSec = section(result, "groups");
    if (groupsSec) {
      const groupIds = groupsSec.members.map((m) => m.key);
      for (const gid of groupIds) {
        const curGroups = section(result, "groups");
        const gm = findMember(curGroups, gid);
        if (!gm || gm.value.kind !== "object") continue;
        const gNodesVal = findMember(gm.value, "nodes")?.value;
        if (gNodesVal?.kind !== "array") continue;
        const rawList = valueOf(result, gNodesVal);
        if (!Array.isArray(rawList)) continue;
        const kept = rawList.filter((n): n is string => typeof n === "string" && n !== nodeId);
        if (kept.length === rawList.length) continue;
        if (kept.length === 0) {
          result = removeGroup(result, gid);
        } else {
          result = setMember(result, gm.value, GROUP_ORDER, "nodes", kept);
        }
      }
    }
  }
  return result;
}

/** ノード ID を変える。inputs・part.* 入力・composite.layers・layout・groups・slots・hitboxes・parallax の参照もまとめて変える。 */
export function renameNode(text: string, oldId: string, newId: string): string {
  if (oldId === newId) return text;
  const all = nodesObject(text);
  const target = nodeMember(text, oldId);
  checkIdent("ノード", newId, all);

  const edits: TextEdit[] = [{ start: target.keyStart, end: target.keyEnd, insert: JSON.stringify(newId) }];
  for (const member of all.members) {
    if (member.value.kind !== "object") continue;
    for (const input of nodeInputKeys(text, member.value)) {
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
  const groups = section(text, "groups");
  if (groups) {
    for (const gm of groups.members) {
      if (gm.value.kind !== "object") continue;
      const gNodes = findMember(gm.value, "nodes")?.value;
      if (gNodes?.kind === "array") {
        for (const item of gNodes.items) {
          if (item.kind === "string" && valueOf(text, item) === oldId) {
            edits.push({ start: item.start, end: item.end, insert: JSON.stringify(newId) });
          }
        }
      }
    }
  }
  const slots = section(text, "slots");
  if (slots) {
    for (const sm of slots.members) {
      if (sm.value.kind === "string" && valueOf(text, sm.value) === oldId) {
        edits.push({ start: sm.value.start, end: sm.value.end, insert: JSON.stringify(newId) });
      } else if (sm.value.kind === "object") {
        const nVal = findMember(sm.value, "node")?.value;
        if (nVal && stringAt(text, nVal) === oldId) {
          edits.push({ start: nVal.start, end: nVal.end, insert: JSON.stringify(newId) });
        }
      }
    }
  }
  const hitboxes = section(text, "hitboxes");
  if (hitboxes) {
    for (const hm of hitboxes.members) {
      if (hm.value.kind === "object") {
        const nVal = findMember(hm.value, "node")?.value;
        if (nVal && stringAt(text, nVal) === oldId) {
          edits.push({ start: nVal.start, end: nVal.end, insert: JSON.stringify(newId) });
        }
      }
    }
  }
  const parallaxVal = findMember(rootObject(text), "parallax")?.value;
  if (parallaxVal?.kind === "array") {
    for (const item of parallaxVal.items) {
      if (item.kind === "object") {
        const nVal = findMember(item, "node")?.value;
        if (nVal && stringAt(text, nVal) === oldId) {
          edits.push({ start: nVal.start, end: nVal.end, insert: JSON.stringify(newId) });
        }
      }
    }
  }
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
    const edits: TextEdit[] = [];
    for (const input of nodeInputKeys(text, member.value)) {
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

/** params に 1 つ追加する。 */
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
  key: "size" | "frames" | "fps" | "frameDurations" | "loop" | "tile" | "anchor" | "allowSemiAlpha",
  value: JsonValue | undefined,
): string {
  const canvas = section(text, "canvas");
  if (!canvas) throw new EditError("E_EDIT_FILE", '"canvas" がありません。');
  let result = setMember(text, canvas, CANVAS_ORDER, key, value);
  if (key === "frames") {
    const nextFrames = typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : 1;
    const updatedCanvas = section(result, "canvas");
    const fdNode = findMember(updatedCanvas, "frameDurations")?.value;
    if (updatedCanvas && fdNode?.kind === "array" && fdNode.items.length !== nextFrames) {
      result = setMember(result, updatedCanvas, CANVAS_ORDER, "frameDurations", undefined);
    }
  }
  return result;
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
const SCENE_LIGHT_ORDER = [
  "id",
  "x",
  "y",
  "z",
  "radius",
  "color",
  "intensity",
  "flicker",
  "phase",
  "angle",
  "cone",
  "softness",
  "volumetric",
] as const;

/**
 * シーン要素（entity / light）の x または y メンバをアニメーション（tween / keys）を壊さず更新する。
 * - スカラー数値: 値が同じなら 0 バイト無変更、異なれば setMember で置換。
 * - tween `{ from, to }`: 差分 delta = next - from が 0 なら無変更、非 0 なら from / to を共に delta だけ平行移動。
 * - keys `{ keys: [...] }`: 先頭キーとの差分 delta が 0 なら無変更、非 0 なら全キーの値を delta だけ平行移動。
 */
function updateSceneCoordMember(
  sceneText: string,
  item: CstObject,
  keyOrder: readonly string[],
  axis: "x" | "y",
  nextVal: number,
): string {
  const target = Math.round(nextVal);
  const member = findMember(item, axis);
  if (!member) {
    return setMember(sceneText, item, keyOrder, axis, target);
  }
  if (member.value.kind === "object") {
    const objVal = valueOf(sceneText, member.value);
    if (objVal && typeof objVal === "object" && !Array.isArray(objVal)) {
      const rec = objVal as JsonObject;
      if (typeof rec.from === "number" && typeof rec.to === "number") {
        const delta = target - Math.round(rec.from);
        if (delta === 0) return sceneText;
        const fromM = findMember(member.value, "from");
        const toM = findMember(member.value, "to");
        if (fromM && toM) {
          // 後ろ側のメンバから置換して文字オフセットずれを防ぐ
          const patches = [
            { node: fromM.value, val: Math.round(rec.from + delta) },
            { node: toM.value, val: Math.round(rec.to + delta) },
          ].sort((a, b) => b.node.start - a.node.start);
          let out = sceneText;
          for (const p of patches) out = replaceValue(out, p.node, p.val);
          return out;
        }
      }
      if (Array.isArray(rec.keys) && rec.keys.length > 0) {
        const first = rec.keys[0];
        let base0: number | null = null;
        if (Array.isArray(first) && typeof first[1] === "number") base0 = first[1];
        else if (first && typeof first === "object" && !Array.isArray(first) && typeof (first as JsonObject).value === "number") {
          base0 = (first as JsonObject).value as number;
        }
        if (base0 !== null) {
          const delta = target - Math.round(base0);
          if (delta === 0) return sceneText;
          const keysM = findMember(member.value, "keys");
          if (keysM && keysM.value.kind === "array") {
            const shifted: JsonValue[] = rec.keys.map((k) => {
              if (Array.isArray(k) && typeof k[1] === "number") {
                const copy = [...k];
                copy[1] = Math.round(k[1] + delta);
                return copy;
              }
              if (k && typeof k === "object" && !Array.isArray(k) && typeof (k as JsonObject).value === "number") {
                return { ...(k as JsonObject), value: Math.round(((k as JsonObject).value as number) + delta) };
              }
              return k;
            });
            return replaceValue(sceneText, keysM.value, shifted);
          }
        }
      }
    }
    throw new EditError("E_EDIT_TARGET", `"${axis}" はアニメーション形式のため直接スカラー上書きできません。`);
  }
  const curScalar = valueOf(sceneText, member.value);
  if (typeof curScalar === "number" && Math.round(curScalar) === target) {
    return sceneText;
  }
  return setMember(sceneText, item, keyOrder, axis, target);
}

/** `*.scene.px.json` の `entities[index]` の x / y 座標を CST 最小差分で書き換える（アニメーション平行移動対応）。 */
export function setSceneEntityPos(sceneText: string, entityIndex: number, x: number, y: number): string {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new EditError("E_EDIT_TARGET", "座標 x, y は有限数値にしてください。");
  }
  const root = rootObject(sceneText);
  const entM = findMember(root, "entities");
  if (!entM || entM.value.kind !== "array") {
    throw new EditError("E_EDIT_TARGET", 'シーンに "entities" 配列がありません。');
  }
  const item = entM.value.items[entityIndex];
  if (!item || item.kind !== "object") {
    throw new EditError("E_EDIT_TARGET", `entities[${entityIndex}] が見つかりません。`);
  }
  let out = updateSceneCoordMember(sceneText, item, SCENE_ENTITY_ORDER, "x", x);
  const root2 = rootObject(out);
  const entM2 = findMember(root2, "entities");
  const item2 = entM2?.value.kind === "array" ? entM2.value.items[entityIndex] : undefined;
  if (item2?.kind === "object") {
    out = updateSceneCoordMember(out, item2, SCENE_ENTITY_ORDER, "y", y);
  }
  return out;
}

/** `*.scene.px.json` の `tilemaps[tilemapIndex].rows[ty]` の列 `tx` を 1 文字 `ch` へ CST 最小差分で書き換える。 */
export function setSceneTileCell(sceneText: string, tilemapIndex: number, tx: number, ty: number, ch: string): string {
  if (!Number.isInteger(tilemapIndex) || tilemapIndex < 0) {
    throw new EditError("E_EDIT_TARGET", `tilemapIndex (${tilemapIndex}) が不正です。`);
  }
  if (!Number.isInteger(tx) || !Number.isInteger(ty) || tx < 0 || ty < 0) {
    throw new EditError("E_EDIT_TARGET", `タイル座標 (${tx}, ${ty}) が範囲外です。`);
  }
  if (ch.length !== 1 || ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f) {
    throw new EditError("E_EDIT_TARGET", `タイル文字 "${ch}" は 1 文字の印字可能文字にしてください。`);
  }
  const root = rootObject(sceneText);
  const tmM = findMember(root, "tilemaps");
  if (!tmM || tmM.value.kind !== "array") {
    throw new EditError("E_EDIT_TARGET", 'シーンに "tilemaps" 配列がありません。');
  }
  const tm = tmM.value.items[tilemapIndex];
  if (!tm || tm.kind !== "object") {
    throw new EditError("E_EDIT_TARGET", `tilemaps[${tilemapIndex}] が見つかりません。`);
  }
  const legendM = findMember(tm, "legend");
  if (legendM && legendM.value.kind === "object") {
    const allowed = new Set(legendM.value.members.map((m) => m.key));
    allowed.add(".");
    if (!allowed.has(ch)) {
      throw new EditError("E_EDIT_TARGET", `タイル文字 "${ch}" は tilemaps[${tilemapIndex}].legend に定義されていません。`);
    }
  }
  const rowsM = findMember(tm, "rows");
  if (!rowsM || rowsM.value.kind !== "array") {
    throw new EditError("E_EDIT_TARGET", `tilemaps[${tilemapIndex}] に "rows" 配列がありません。`);
  }
  const rowNode = rowsM.value.items[ty];
  if (!rowNode || rowNode.kind !== "string") {
    throw new EditError("E_EDIT_TARGET", `tilemaps[${tilemapIndex}].rows[${ty}] が見つかりません。`);
  }
  const rawRow = JSON.parse(sceneText.slice(rowNode.start, rowNode.end)) as string;
  if (tx >= rawRow.length) {
    throw new EditError("E_EDIT_TARGET", `タイル X 座標 (${tx}) が行幅 (${rawRow.length}) を超えています。`);
  }
  if (rawRow[tx] === ch) return sceneText;
  const nextRow = rawRow.slice(0, tx) + ch + rawRow.slice(tx + 1);
  return replaceValue(sceneText, rowNode, nextRow);
}

/** `*.scene.px.json` の `lighting.lights[lightIndex]` の x / y 座標を CST 最小差分で書き換える。 */
export function setSceneLightPos(sceneText: string, lightIndex: number, x: number, y: number): string {
  if (!Number.isInteger(lightIndex) || lightIndex < 0) {
    throw new EditError("E_EDIT_TARGET", `lightIndex (${lightIndex}) が不正です。`);
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new EditError("E_EDIT_TARGET", "光源座標 x, y は有限数値にしてください。");
  }
  const root = rootObject(sceneText);
  const lightRootM = findMember(root, "lighting");
  if (!lightRootM || lightRootM.value.kind !== "object") {
    throw new EditError("E_EDIT_TARGET", 'シーンに "lighting" オブジェクトがありません。');
  }
  const lightsM = findMember(lightRootM.value, "lights");
  if (!lightsM || lightsM.value.kind !== "array") {
    throw new EditError("E_EDIT_TARGET", 'シーンに "lighting.lights" 配列がありません。');
  }
  const item = lightsM.value.items[lightIndex];
  if (!item || item.kind !== "object") {
    throw new EditError("E_EDIT_TARGET", `lighting.lights[${lightIndex}] が見つかりません。`);
  }
  let out = updateSceneCoordMember(sceneText, item, SCENE_LIGHT_ORDER, "x", x);
  const root2 = rootObject(out);
  const lightRootM2 = findMember(root2, "lighting");
  const lightsM2 = lightRootM2?.value.kind === "object" ? findMember(lightRootM2.value, "lights") : undefined;
  const item2 = lightsM2?.value.kind === "array" ? lightsM2.value.items[lightIndex] : undefined;
  if (item2?.kind === "object") {
    out = updateSceneCoordMember(out, item2, SCENE_LIGHT_ORDER, "y", y);
  }
  return out;
}

// ---- Phase 34: disabled バイパス・groups・frameDurations・variants・エッジ挿入・ノード置換・clean・part extract ----

/** ノードの `disabled`（非破壊バイパス）を最小差分で設定する。false の場合はキー自体を除去する。 */
export function setNodeDisabled(text: string, nodeId: string, disabled: boolean): string {
  const node = nodeMember(text, nodeId).value;
  const type = stringAt(text, findMember(node, "type")?.value);
  if (disabled && isOutputType(type)) {
    throw new EditError("E_EDIT_TARGET", `出力ノード "${nodeId}" は disabled にできません。`);
  }
  const def = defOf(text, node);
  return setMember(text, node, nodeKeyOrder(def), "disabled", disabled ? true : undefined);
}

/** `canvas.frameDurations`（各フレームの ms）を最小差分で設定・クリアする。 */
export function setFrameDurations(text: string, durations: readonly number[] | undefined): string {
  if (!durations || durations.length === 0) {
    return setCanvasField(text, "frameDurations", undefined);
  }
  const expectedFrames = canvasFramesCount(text);
  if (durations.length !== expectedFrames) {
    throw new EditError(
      "E_EDIT_TARGET",
      `frameDurations の長さ（${durations.length}）は canvas.frames（${expectedFrames}）と一致する必要があります。`,
    );
  }
  const normalized = durations.map((d) => {
    if (typeof d !== "number" || !Number.isFinite(d) || d < 10 || d > 60000) {
      throw new EditError("E_EDIT_TARGET", `frameDurations の値 "${String(d)}" は 10〜60000 ms の数値で指定してください。`);
    }
    return Math.round(d);
  });
  return setCanvasField(text, "frameDurations", normalized);
}

export interface GroupEntryInput {
  label: string;
  color?: string;
  nodes: readonly string[];
  collapsed?: boolean;
}

/** トップレベル `groups.<id>` を追加または更新する。 */
export function setGroup(text: string, id: string, group: GroupEntryInput): string {
  if (!IDENT.test(id)) {
    throw new EditError("E_EDIT_NAME", `グループ ID "${id}" は英小文字始まりの識別子にしてください。`);
  }
  if (!group.label.trim()) {
    throw new EditError("E_EDIT_TARGET", "グループの label は空にできません。");
  }
  if (group.color !== undefined && group.color !== "" && parseHexColor(group.color) === null) {
    throw new EditError("E_EDIT_TARGET", `グループの color "${group.color}" は #RRGGBB 形式で指定してください。`);
  }
  let result = text;
  if (!section(result, "groups")) {
    const top = rootObject(result);
    if (findMember(top, "groups")) throw new EditError("E_EDIT_FILE", '"groups" がオブジェクトではありません。');
    result = insertMember(result, top, "groups", {}, { index: insertIndex(top, TOP_ORDER, "groups"), multiline: true });
  }
  const groups = section(result, "groups")!;
  const obj: JsonObject = {
    label: group.label,
    ...(group.color ? { color: group.color } : {}),
    nodes: [...new Set(group.nodes)],
    ...(group.collapsed ? { collapsed: true } : {}),
  };
  const idx = groups.members.findLastIndex((m) => m.key === id);
  return idx >= 0
    ? replaceValue(result, groups.members[idx]!.value, obj)
    : insertMember(result, groups, id, obj, { multiline: true });
}

/** トップレベル `groups.<id>` を削除する。最後の 1 件なら `groups` キーごと消す。 */
export function removeGroup(text: string, id: string): string {
  const groups = section(text, "groups");
  const idx = groups?.members.findLastIndex((m) => m.key === id) ?? -1;
  if (!groups || idx < 0) return text;
  if (groups.members.length > 1) return removeMember(text, groups, idx);
  const top = rootObject(text);
  const keyIdx = top.members.findLastIndex((m) => m.key === "groups");
  return keyIdx < 0 ? text : removeMember(text, top, keyIdx);
}

/** トップレベル `variants.<name>` を追加または更新する。 */
export function setVariant(text: string, name: string, overrides: Readonly<Record<string, JsonValue>>): string {
  if (!VARIANT_IDENT.test(name)) {
    throw new EditError("E_EDIT_NAME", `バリアント名 "${name}" が命名規則に合いません。`);
  }
  let result = text;
  if (!section(result, "variants")) {
    const top = rootObject(result);
    if (findMember(top, "variants")) throw new EditError("E_EDIT_FILE", '"variants" がオブジェクトではありません。');
    result = insertMember(result, top, "variants", {}, { index: insertIndex(top, TOP_ORDER, "variants"), multiline: true });
  }
  const variants = section(result, "variants")!;
  const obj: JsonObject = { ...overrides };
  const idx = variants.members.findLastIndex((m) => m.key === name);
  return idx >= 0
    ? replaceValue(result, variants.members[idx]!.value, obj)
    : insertMember(result, variants, name, obj, { multiline: true });
}

/** トップレベル `variants.<name>` を削除する。最後の 1 件なら `variants` キーごと消す。 */
export function removeVariant(text: string, name: string): string {
  const variants = section(text, "variants");
  const idx = variants?.members.findLastIndex((m) => m.key === name) ?? -1;
  if (!variants || idx < 0) return text;
  if (variants.members.length > 1) return removeMember(text, variants, idx);
  const top = rootObject(text);
  const keyIdx = top.members.findLastIndex((m) => m.key === "variants");
  return keyIdx < 0 ? text : removeMember(text, top, keyIdx);
}

/**
 * 既存エッジ（`sourceId -> targetId`）の途中に単一入力ノード（`in` ポートを持つフィルタ／変換等）を割り込ませる。
 * `targetInput === "layers"` かつ `layerIndex` 指定時は `composite.layers[layerIndex]` を張り替える。
 */
export function insertNodeOnEdge(
  text: string,
  sourceId: string,
  targetId: string,
  targetInput: string,
  newType: string,
  layerIndex?: number,
): { text: string; id: string } {
  const newDef = NODE_MAP.get(newType);
  if (!newDef) throw new EditError("E_EDIT_TARGET", `"${newType}" という種類のノードはありません。`);
  if (isOutputType(newType)) {
    throw new EditError("E_EDIT_TARGET", `出力ノード "${newType}" はエッジの途中に挿入できません。`);
  }
  const newInputKeys = Object.keys(newDef.inputs);
  const primaryIn = newInputKeys.includes("in") ? "in" : newInputKeys[0];
  if (!primaryIn) {
    throw new EditError("E_EDIT_TARGET", `"${newType}" には入力ポートがないためエッジの途中に挿入できません。`);
  }

  // 接続の存在を確認
  nodeMember(text, sourceId);
  const targetNode = nodeMember(text, targetId).value;
  if (targetInput === "layers") {
    const layersVal = findMember(targetNode, "layers")?.value;
    if (layersVal?.kind !== "array") {
      throw new EditError("E_EDIT_TARGET", `ノード "${targetId}" に layers がありません。`);
    }
    const layerSourceOf = (it: CstNode): string | undefined =>
      it.kind === "string"
        ? (valueOf(text, it) as string)
        : it.kind === "object"
          ? stringAt(text, findMember(it, "in")?.value)
          : undefined;
    let idx: number;
    if (layerIndex !== undefined) {
      if (!Number.isInteger(layerIndex) || layerIndex < 0 || layerIndex >= layersVal.items.length) {
        throw new EditError("E_EDIT_TARGET", `ノード "${targetId}" の layers[${layerIndex}] がありません。`);
      }
      if (layerSourceOf(layersVal.items[layerIndex]!) !== sourceId) {
        throw new EditError(
          "E_EDIT_TARGET",
          `ノード "${targetId}.layers[${layerIndex}]" は "${sourceId}" に接続されていません。`,
        );
      }
      idx = layerIndex;
    } else {
      idx = layersVal.items.findIndex((it) => layerSourceOf(it) === sourceId);
    }
    if (idx < 0 || idx >= layersVal.items.length) {
      throw new EditError("E_EDIT_TARGET", `ノード "${targetId}" の layers に "${sourceId}" からの接続がありません。`);
    }
    const added = addNode(text, newType, { values: { [primaryIn]: sourceId } });
    const rewired = setLayerField(added.text, targetId, idx, "in", added.id);
    return { text: rewired, id: added.id };
  }

  const curSrc = stringAt(text, findMember(targetNode, targetInput)?.value);
  if (curSrc !== sourceId) {
    throw new EditError("E_EDIT_TARGET", `ノード "${targetId}.${targetInput}" は "${sourceId}" に接続されていません。`);
  }
  const targetType = stringAt(text, findMember(targetNode, "type")?.value);
  const added = addNode(text, newType, { values: { [primaryIn]: sourceId } });
  let rewired = connectInput(added.text, targetId, targetInput, added.id);
  // 複数 output.* ノードが同一の sourceId を参照している場合、すべて同じ新規ノードへ張り替える（E_OUTPUT 防止）
  if (isOutputType(targetType) && targetInput === "in") {
    const siblingOutputs = nodesObject(rewired).members
      .filter((m) => {
        if (m.key === targetId || m.value.kind !== "object") return false;
        const mType = stringAt(rewired, findMember(m.value, "type")?.value);
        return isOutputType(mType) && stringAt(rewired, findMember(m.value, "in")?.value) === sourceId;
      })
      .map((m) => m.key);
    for (const outId of siblingOutputs) {
      rewired = connectInput(rewired, outId, "in", added.id);
    }
  }
  return { text: rewired, id: added.id };
}

/**
 * 既存ノードの ID・位置・下流配線を保ったまま、別種類のノードへ差し替える。
 * 同名入力・同名同型パラメータ・`disabled`・`comment` を可能な限り引き継ぐ。`part.*` からの差し替えにも対応する。
 */
export function replaceNodeType(text: string, nodeId: string, newType: string): string {
  const member = nodeMember(text, nodeId);
  const oldType = stringAt(text, findMember(member.value, "type")?.value);
  if (isOutputType(oldType)) {
    throw new EditError("E_EDIT_TARGET", `出力ノード "${nodeId}" は別種別へ差し替えできません。`);
  }
  if (isOutputType(newType)) {
    throw new EditError("E_EDIT_TARGET", `出力ノード "${newType}" へは差し替えできません。`);
  }
  const newDef = NODE_MAP.get(newType);
  if (!newDef) {
    throw new EditError("E_EDIT_TARGET", `ノード種類 "${newType}" が見つかりません。`);
  }
  if (oldType === newType) return text;

  const oldDef = defOf(text, member.value);
  const oldInputs = nodeInputKeys(text, member.value);
  const newInputs = Object.keys(newDef.inputs);

  const connectedInputs = new Map<string, string>();
  for (const key of oldInputs) {
    const ref = stringAt(text, findMember(member.value, key)?.value);
    if (ref !== undefined) connectedInputs.set(key, ref);
  }
  // composite.layers からの差し替え時は全レイヤーソースを拾う
  const layerSources: string[] = [];
  const layersVal = findMember(member.value, "layers")?.value;
  if (layersVal?.kind === "array") {
    for (const item of layersVal.items) {
      if (item.kind === "string") layerSources.push(valueOf(text, item) as string);
      else if (item.kind === "object") {
        const ref = stringAt(text, findMember(item, "in")?.value);
        if (ref !== undefined) layerSources.push(ref);
      }
    }
  }
  const allSources = [...connectedInputs.values(), ...layerSources];
  const firstConnected = allSources[0];

  if (newType === "composite.layers" && allSources.length === 0) {
    throw new EditError("E_EDIT_TARGET", `入力接続のないノード "${nodeId}" は composite.layers へ直接差し替えできません。`);
  }
  if (newType === "image.load" && !findMember(member.value, "file")) {
    throw new EditError("E_EDIT_TARGET", `file パラメータを持たないノード "${nodeId}" は image.load へ直接差し替えできません。`);
  }

  const nextObj: JsonObject = { type: newType };

  // 1. 入力引き継ぎ
  let mappedAny = false;
  for (const key of newInputs) {
    const exact = connectedInputs.get(key);
    if (exact !== undefined) {
      nextObj[key] = exact;
      mappedAny = true;
    }
  }
  if (!mappedAny && firstConnected !== undefined && newInputs.length > 0) {
    const primary = newInputs.includes("in") ? "in" : newInputs[0]!;
    nextObj[primary] = firstConnected;
  }
  if (newType === "composite.layers") {
    nextObj.layers = [...allSources];
  }

  // 2. 同名・同型パラメータの引き継ぎ
  const oldParams = oldDef?.params ?? {};
  for (const [key, newParam] of Object.entries(newDef.params)) {
    if (key === "layers" && nextObj.layers !== undefined) continue;
    const oldParam = oldParams[key];
    if (!oldParam || oldParam.kind !== newParam.kind) continue;
    const existing = findMember(member.value, key)?.value;
    if (existing !== undefined) {
      const val = valueOf(text, existing) as JsonValue;
      // enum の場合は新しい候補集合に含まれる値のみ引き継ぐ
      if (newParam.kind === "enum" && (!newParam.options || !newParam.options.includes(val as string | number))) {
        continue;
      }
      nextObj[key] = val;
    }
  }

  // 3. disabled / comment を引き継ぐ
  const disabledNode = findMember(member.value, "disabled")?.value;
  if (disabledNode && valueOf(text, disabledNode) === true) {
    nextObj.disabled = true;
  }
  const commentStr = stringAt(text, findMember(member.value, "comment")?.value);
  if (commentStr !== undefined) {
    nextObj.comment = commentStr;
  }

  return replaceValue(text, member.value, nextObj);
}

export interface CleanGraphOptions {
  removeNodes?: readonly string[];
  removeParams?: readonly string[];
  removePalette?: readonly string[];
  pruneLayout?: boolean;
  pruneGroups?: boolean;
  /** `extends` 継承後の有効ノード／部品インスタンス ID 集合。指定時は継承先ノードを消さずに残す。 */
  validNodeIds?: ReadonlySet<string>;
}

export interface CleanGraphResult {
  text: string;
  removedNodes: string[];
  removedParams: string[];
  removedPalette: string[];
  removedLayout: string[];
  prunedGroups: string[];
}

/**
 * 未使用ノード・未使用 params・未使用 palette・孤立 layout・孤立 groups 参照を CST 編集で安全に掃除する（`pxgraph clean` 用）。
 */
export function cleanGraphCst(text: string, options: CleanGraphOptions): CleanGraphResult {
  let result = text;
  const removedNodes: string[] = [];
  const removedParams: string[] = [];
  const removedPalette: string[] = [];
  const removedLayout: string[] = [];
  const prunedGroups: string[] = [];

  for (const id of options.removeNodes ?? []) {
    const localNodes = section(result, "nodes");
    if (localNodes && findMember(localNodes, id)) {
      result = removeNode(result, id, { preserveGroups: options.pruneGroups === false });
      removedNodes.push(id);
    }
  }
  for (const name of options.removeParams ?? []) {
    if (findMember(section(result, "params"), name)) {
      result = removeGraphParam(result, name);
      removedParams.push(name);
    }
  }
  if (removedParams.length > 0) {
    const removedSet = new Set(removedParams);
    const variants = section(result, "variants");
    if (variants) {
      const entries = variants.members.map((m) => ({ name: m.key, raw: valueOf(result, m.value) }));
      for (const entry of entries) {
        if (!entry.raw || typeof entry.raw !== "object" || Array.isArray(entry.raw)) continue;
        const obj = entry.raw as JsonObject;
        const keptEntries = Object.entries(obj).filter(([k]) => !removedSet.has(k));
        if (keptEntries.length === Object.keys(obj).length) continue;
        if (keptEntries.length === 0) result = removeVariant(result, entry.name);
        else result = setVariant(result, entry.name, Object.fromEntries(keptEntries));
      }
    }
    // clips.<name>.params からも削除済みパラメータを掃除
    const clips = section(result, "clips");
    if (clips) {
      const clipNames = clips.members.map((m) => m.key);
      for (const cName of clipNames) {
        const curClips = section(result, "clips");
        const cm = findMember(curClips, cName);
        if (!cm || cm.value.kind !== "object") continue;
        const cParamsM = findMember(cm.value, "params");
        if (!cParamsM || cParamsM.value.kind !== "object") continue;
        const paramKeys = cParamsM.value.members.map((m) => m.key).filter((k) => removedSet.has(k));
        if (paramKeys.length === 0) continue;
        const remainingCount = cParamsM.value.members.length - paramKeys.length;
        if (remainingCount <= 0) {
          const idx = cm.value.members.findLastIndex((m) => m.key === "params");
          if (idx >= 0) result = removeMember(result, cm.value, idx);
        } else {
          for (const pk of paramKeys) {
            const curCm = findMember(section(result, "clips"), cName);
            const curCp = curCm?.value.kind === "object" ? findMember(curCm.value, "params")?.value : undefined;
            if (curCp?.kind === "object") {
              const pIdx = curCp.members.findLastIndex((m) => m.key === pk);
              if (pIdx >= 0) result = removeMember(result, curCp, pIdx);
            }
          }
        }
      }
    }
  }
  for (const name of options.removePalette ?? []) {
    if (findMember(section(result, "palette"), name)) {
      result = removePaletteEntry(result, name);
      removedPalette.push(name);
    }
  }

  const hasExtends = findMember(rootObject(result), "extends") !== undefined;
  const computeValidIds = (): Set<string> | null => {
    if (options.validNodeIds) {
      const s = new Set(options.validNodeIds);
      for (const id of removedNodes) s.delete(id);
      return s;
    }
    if (hasExtends) return null;
    const localNodes = section(result, "nodes");
    return new Set(localNodes ? localNodes.members.map((m) => m.key) : []);
  };

  if (options.pruneLayout !== false) {
    const validIds = computeValidIds();
    const layout = section(result, "layout");
    if (layout && validIds) {
      const stale = layout.members.map((m) => m.key).filter((id) => !validIds.has(id));
      for (const id of stale) {
        result = removeLayoutEntry(result, id);
        removedLayout.push(id);
      }
    }
  }
  if (options.pruneGroups !== false) {
    const validIds = computeValidIds();
    const groups = section(result, "groups");
    if (groups && validIds) {
      const entries = groups.members.map((m) => ({ id: m.key, raw: valueOf(result, m.value) }));
      for (const entry of entries) {
        if (!entry.raw || typeof entry.raw !== "object" || Array.isArray(entry.raw)) continue;
        const obj = entry.raw as JsonObject;
        if (!Array.isArray(obj.nodes)) continue;
        const kept = obj.nodes.filter((n): n is string => typeof n === "string" && validIds.has(n));
        if (kept.length === obj.nodes.length) continue;
        prunedGroups.push(entry.id);
        if (kept.length === 0) {
          result = removeGroup(result, entry.id);
        } else {
          result = setGroup(result, entry.id, {
            label: typeof obj.label === "string" ? obj.label : entry.id,
            ...(typeof obj.color === "string" ? { color: obj.color } : {}),
            nodes: kept,
            ...(obj.collapsed === true ? { collapsed: true } : {}),
          });
        }
      }
    }
  }

  return { text: result, removedNodes, removedParams, removedPalette, removedLayout, prunedGroups };
}

export interface PartPlanInput {
  name: string;
  source: string;
}

export interface PartPlan {
  inputs: PartPlanInput[];
  out: string;
}

function partDeclaredInputs(text: string, partName: string): string[] {
  const partsSec = section(text, "parts");
  const partVal = findMember(partsSec, partName)?.value;
  if (partVal?.kind !== "object") return [];
  const inArr = findMember(partVal, "inputs")?.value;
  if (inArr?.kind !== "array") return [];
  const out: string[] = [];
  for (const item of inArr.items) {
    if (item.kind === "string") out.push(valueOf(text, item) as string);
  }
  return out;
}

function collectSectionPinnedNodes(text: string): Set<string> {
  const pinned = new Set<string>();
  const root = rootObject(text);
  const plM = findMember(root, "parallax")?.value;
  if (plM?.kind === "array") {
    for (const item of plM.items) {
      if (item.kind === "object") {
        const n = stringAt(text, findMember(item, "node")?.value);
        if (n) pinned.add(n);
      }
    }
  }
  const slM = section(text, "slots");
  if (slM) {
    for (const m of slM.members) {
      if (m.value.kind === "string") pinned.add(valueOf(text, m.value) as string);
      else if (m.value.kind === "object") {
        const n = stringAt(text, findMember(m.value, "node")?.value);
        if (n) pinned.add(n);
      }
    }
  }
  const hbM = section(text, "hitboxes");
  if (hbM) {
    for (const m of hbM.members) {
      if (m.value.kind === "object") {
        const n = stringAt(text, findMember(m.value, "node")?.value);
        if (n) pinned.add(n);
      }
    }
  }
  return pinned;
}

export interface PartExtractOptions {
  /** 継承先等で予約済みのノード ID（選択ノード以外と衝突させないため）。 */
  readonly reservedIds?: ReadonlySet<string>;
  /** 継承先等で予約済みの部品名。 */
  readonly reservedPartNames?: ReadonlySet<string>;
  /** 継承先等の parallax / slots / hitboxes から参照されている移動不可ノード ID。 */
  readonly pinnedNodeIds?: ReadonlySet<string>;
}

/** 選択ノード群を `parts` へ抽出できるか検証し、外部入力一覧と単一出口ノード ID を算出する。 */
export function partPlan(text: string, nodeIds: readonly string[], options?: PartExtractOptions): PartPlan {
  const all = nodesObject(text);
  const selected = new Set(nodeIds);
  if (selected.size === 0) throw new EditError("E_EDIT_TARGET", "部品にするノードを 1 つ以上選んでください。");

  const pinned = collectSectionPinnedNodes(text);
  if (options?.pinnedNodeIds) {
    for (const id of options.pinnedNodeIds) pinned.add(id);
  }
  for (const id of selected) {
    const member = nodeMember(text, id);
    const type = stringAt(text, findMember(member.value, "type")?.value);
    if (isOutputType(type)) {
      throw new EditError("E_EDIT_TARGET", `出力ノード "${id}" は部品に入れられません。出力ノードを外して選び直してください。`);
    }
    if (type?.startsWith(PART_PREFIX)) {
      throw new EditError("E_EDIT_TARGET", `部品インスタンス "${id}" は別の部品の中に入れられません（入れ子不可）。`);
    }
    if (pinned.has(id)) {
      throw new EditError("E_EDIT_TARGET", `ノード "${id}" は parallax / slots / hitboxes から直接参照されているため部品内部へ移動できません。`);
    }
  }

  const sources: string[] = [];
  const external = new Set<string>();
  const internal = new Set<string>();
  const depsByNode = new Map<string, string[]>();

  for (const member of all.members) {
    if (member.value.kind !== "object") continue;
    const deps = nodeDependencies(text, member.value);
    depsByNode.set(member.key, deps);

    for (const source of deps) {
      if (selected.has(member.key)) {
        if (selected.has(source)) internal.add(source);
        else if (!sources.includes(source)) sources.push(source);
      } else if (selected.has(source)) {
        external.add(source);
      }
    }
  }

  const order = all.members.map((m) => m.key).filter((id) => selected.has(id));
  const outs = external.size > 0 ? order.filter((id) => external.has(id)) : order.filter((id) => !internal.has(id));
  if (outs.length !== 1) {
    const what = external.size > 0 ? "外へつながるノード" : "どこにもつながれていないノード";
    throw new EditError(
      "E_EDIT_TARGET",
      `${what}が ${outs.length} つあります（${outs.join("、")}）。部品の出力は 1 つです。1 つにまとまる範囲を選んでください。`,
    );
  }

  // 凸性検査: 外部入力（sources）から未選択ノードを経由して選択内ノードへ戻れる場合、
  // 1 つの部品ノードへ畳むと循環依存（part -> 外部 -> part）になるため拒否する。
  const visitedOutside = new Set<string>();
  const stack = [...sources];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (selected.has(cur)) {
      throw new EditError(
        "E_EDIT_CYCLE",
        `選択範囲が外部ノードを経由して戻ってくる経路（"${cur}" を含む）があるため、1 つの部品にまとめると循環になります。中間のノードも含めて選び直してください。`,
      );
    }
    if (visitedOutside.has(cur)) continue;
    visitedOutside.add(cur);
    for (const dep of depsByNode.get(cur) ?? []) {
      stack.push(dep);
    }
  }

  const usedNames = new Set<string>(selected);
  const inputs: PartPlanInput[] = sources.map((source) => {
    let name = source;
    for (let n = 1; RESERVED_PART_INPUT.has(name) || usedNames.has(name) || !IDENT.test(name); n++) {
      name = `in${n === 1 ? "" : n}`;
    }
    usedNames.add(name);
    return { name, source };
  });

  return { inputs, out: outs[0]! };
}

/**
 * 選択ノード群をトップレベル `parts.<partName>` へ CST 抽出し、元の位置に `type: "part.<partName>"` インスタンスを配置する。
 * named inputs、`composite.layers`、`layout`、`groups` も整合的に張り替える。
 */
export function extractPartCst(
  text: string,
  nodeIds: readonly string[],
  partName: string,
  label?: string,
  options?: PartExtractOptions,
): { text: string; id: string; plan: PartPlan } {
  const plan = partPlan(text, nodeIds, options);
  if (!IDENT.test(partName)) {
    throw new EditError("E_EDIT_NAME", `部品名 "${partName}" は英小文字始まりの識別子にしてください。`);
  }
  if (findMember(section(text, "parts"), partName) || options?.reservedPartNames?.has(partName)) {
    throw new EditError("E_EDIT_NAME", `部品名 "${partName}" はすでに存在します。`);
  }

  const selected = new Set(nodeIds);
  const all = nodesObject(text);
  const inputNameBySource = new Map(plan.inputs.map((inp) => [inp.source, inp.name]));

  // 抽出ノードの本文を書き方のまま取り出し、外部参照だけ部品入力名へ置換する
  const moved = all.members.flatMap((member) => {
    if (!selected.has(member.key) || member.value.kind !== "object") return [];
    const def = defOf(text, member.value);
    const edits: TextEdit[] = [];
    for (const input of Object.keys(def?.inputs ?? {})) {
      const sourceNode = findMember(member.value, input)?.value;
      const srcId = stringAt(text, sourceNode);
      const renamed = srcId === undefined ? undefined : inputNameBySource.get(srcId);
      if (sourceNode && renamed !== undefined && renamed !== srcId) {
        edits.push({ start: sourceNode.start, end: sourceNode.end, insert: JSON.stringify(renamed) });
      }
    }
    const layersVal = findMember(member.value, "layers")?.value;
    if (layersVal?.kind === "array") {
      for (const item of layersVal.items) {
        if (item.kind === "string") {
          const srcId = valueOf(text, item) as string;
          const renamed = inputNameBySource.get(srcId);
          if (renamed !== undefined && renamed !== srcId) {
            edits.push({ start: item.start, end: item.end, insert: JSON.stringify(renamed) });
          }
        } else if (item.kind === "object") {
          const inVal = findMember(item, "in")?.value;
          const srcId = stringAt(text, inVal);
          const renamed = srcId === undefined ? undefined : inputNameBySource.get(srcId);
          if (inVal && renamed !== undefined && renamed !== srcId) {
            edits.push({ start: inVal.start, end: inVal.end, insert: JSON.stringify(renamed) });
          }
        }
      }
    }
    return [
      {
        id: member.key,
        raw: sliceWithEdits(text, member.value.start, member.value.end, edits),
        indent: lineIndent(text, member.keyStart),
      },
    ];
  });

  const layout = section(text, "layout");
  const positions: Record<string, [number, number]> = {};
  for (const node of moved) {
    const posNode = findMember(layout, node.id)?.value;
    const val = posNode ? valueOf(text, posNode) : undefined;
    if (Array.isArray(val) && typeof val[0] === "number" && typeof val[1] === "number") {
      positions[node.id] = [val[0], val[1]];
    }
  }

  // 新しい部品インスタンス ID を決定（残存ノード ID および継承先予約 ID との衝突を回避）
  const remainingIds = new Set(all.members.filter((m) => !selected.has(m.key)).map((m) => m.key));
  if (options?.reservedIds) {
    for (const rid of options.reservedIds) {
      if (!selected.has(rid)) remainingIds.add(rid);
    }
  }
  let id = partName;
  for (let n = 2; remainingIds.has(id); n++) id = `${partName}${n}`;

  // 外部ノードから plan.out への参照（named inputs / composite.layers / part.* inputs）を新しいインスタンス ID へ張り替える
  let result = text;
  if (id !== plan.out) {
    const edits: TextEdit[] = [];
    for (const member of all.members) {
      if (selected.has(member.key) || member.value.kind !== "object") continue;
      for (const inKey of nodeInputKeys(text, member.value)) {
        const srcNode = findMember(member.value, inKey)?.value;
        if (srcNode && stringAt(text, srcNode) === plan.out) {
          edits.push({ start: srcNode.start, end: srcNode.end, insert: JSON.stringify(id) });
        }
      }
      const layersVal = findMember(member.value, "layers")?.value;
      if (layersVal?.kind === "array") {
        for (const item of layersVal.items) {
          if (item.kind === "string" && valueOf(text, item) === plan.out) {
            edits.push({ start: item.start, end: item.end, insert: JSON.stringify(id) });
          } else if (item.kind === "object") {
            const inVal = findMember(item, "in")?.value;
            if (inVal && stringAt(text, inVal) === plan.out) {
              edits.push({ start: inVal.start, end: inVal.end, insert: JSON.stringify(id) });
            }
          }
        }
      }
    }
    result = applyEdits(result, edits);
  }

  // plan.out 以外の抽出ノードをトップレベル nodes から削除
  for (const node of moved) {
    if (node.id === plan.out) continue;
    const cur = nodesObject(result);
    const rmIdx = cur.members.findLastIndex((m) => m.key === node.id);
    if (rmIdx >= 0) result = removeMember(result, cur, rmIdx);
  }

  // plan.out の位置を部品インスタンスへ置換し、必要ならキー名を変更
  const usage: JsonObject = { type: `${PART_PREFIX}${partName}` };
  for (const inp of plan.inputs) usage[inp.name] = inp.source;
  result = replaceValue(result, nodeMember(result, plan.out).value, usage);
  if (id !== plan.out) {
    const outMember = nodeMember(result, plan.out);
    result = applyEdits(result, [{ start: outMember.keyStart, end: outMember.keyEnd, insert: JSON.stringify(id) }]);
  }

  // layout を更新
  const outPos = positions[plan.out];
  for (const node of moved) result = removeLayoutEntry(result, node.id);
  if (outPos) result = setLayout(result, { [id]: outPos });

  // groups の抽出ノード参照を新しいインスタンス ID へ置換
  const groupsSec = section(result, "groups");
  if (groupsSec) {
    const groupIds = groupsSec.members.map((m) => m.key);
    for (const gid of groupIds) {
      const curGroups = section(result, "groups");
      const gm = findMember(curGroups, gid);
      if (!gm || gm.value.kind !== "object") continue;
      const gNodesM = findMember(gm.value, "nodes");
      if (!gNodesM || gNodesM.value.kind !== "array") continue;
      const list = valueOf(result, gNodesM.value);
      if (!Array.isArray(list)) continue;
      const touched = list.some((item) => typeof item === "string" && selected.has(item));
      if (!touched) continue;
      const nextList: string[] = [];
      let inserted = false;
      for (const item of list) {
        if (typeof item !== "string") continue;
        if (selected.has(item)) {
          if (!inserted) {
            nextList.push(id);
            inserted = true;
          }
        } else if (!nextList.includes(item)) {
          nextList.push(item);
        }
      }
      result = setMember(result, gm.value, GROUP_ORDER, "nodes", nextList);
    }
  }

  // parts.<partName> セクションを CST 挿入
  if (!section(result, "parts")) {
    const top = rootObject(result);
    if (findMember(top, "parts")) throw new EditError("E_EDIT_FILE", '"parts" がオブジェクトではありません。');
    result = insertMember(result, top, "parts", {}, { index: insertIndex(top, TOP_ORDER, "parts"), multiline: true });
  }
  result = insertMember(result, section(result, "parts")!, partName, {}, { multiline: true });
  const getPartObj = (t: string): CstObject => {
    const m = findMember(section(t, "parts"), partName);
    if (!m || m.value.kind !== "object") throw new EditError("E_EDIT_FILE", `parts.${partName} の挿入に失敗しました。`);
    return m.value;
  };
  if (label !== undefined && label !== "") {
    result = insertMember(result, getPartObj(result), "label", label, { multiline: true });
  }
  if (plan.inputs.length > 0) {
    result = insertMember(result, getPartObj(result), "inputs", plan.inputs.map((inp) => inp.name), { multiline: true });
  }
  result = insertMember(result, getPartObj(result), "nodes", {}, { multiline: true });
  for (const node of moved) {
    const partNodesObj = findMember(getPartObj(result), "nodes")?.value;
    if (partNodesObj?.kind === "object") {
      result = insertRawMember(result, partNodesObj, node.id, node.raw, node.indent, { multiline: true });
    }
  }
  result = insertMember(result, getPartObj(result), "out", plan.out, { multiline: true });
  if (Object.keys(positions).length > 0) {
    result = insertMember(result, getPartObj(result), "layout", positions, { multiline: true });
  }

  return { text: result, id, plan };
}
