// 部品化（parts）の検証とノード展開（Phase 3）。
//
// グラフ内の `parts` 定義を検証し、`nodes` 内の `type: "part.<名前>"` ノードを
// `<インスタンスID>.<内部ノードID>` へ決定的に展開する。レンダラは展開後のノードだけを見る。

import { NODE_MAP } from "../nodes/registry";
import { parseHexColor } from "./color";
import { suggest } from "./suggest";
import type {
  CompiledParamDef,
  CompiledPartDef,
  CompiledPartInstance,
  JsonObject,
  JsonValue,
  ParamType,
  Rgba,
  Vec2,
} from "./types";

const IDENT_RE = /^[a-z][a-zA-Z0-9_]*$/;
const PART_KEYS = new Set(["label", "comment", "inputs", "params", "nodes", "out", "layout"]);
const RESERVED_PART_KEYS = new Set(["type", "comment", "disabled"]);
const PARAM_TYPES: readonly ParamType[] = ["int", "number", "bool", "vec2", "color"];

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

interface ParsedPartRaw {
  def: CompiledPartDef;
  nodes: JsonObject;
}

function parsePartParamDef(
  name: string,
  raw: JsonValue,
  path: string,
  error: (code: string, path: string, message: string, hint?: string) => void,
): CompiledParamDef | null {
  let type: ParamType | undefined;
  let value: number | boolean | Vec2 | Rgba | undefined;
  let rawValue: JsonValue = raw;
  let min: number | undefined;
  let max: number | undefined;
  let label: string | undefined;

  if (isObj(raw)) {
    if (typeof raw.type !== "string" || !(PARAM_TYPES as readonly string[]).includes(raw.type)) {
      error("E_PART", `${path}.type`, `部品パラメータ "${name}" の type が不正です。`, `type は ${PARAM_TYPES.join(" / ")} のいずれかにする。`);
      return null;
    }
    type = raw.type as ParamType;
    if (raw.value === undefined) {
      error("E_PART", `${path}.value`, `部品パラメータ "${name}" に value がありません。`);
      return null;
    }
    rawValue = raw.value;
    if (typeof raw.min === "number" && Number.isFinite(raw.min)) min = raw.min;
    if (typeof raw.max === "number" && Number.isFinite(raw.max)) max = raw.max;
    if (typeof raw.label === "string") label = raw.label;
    value = parseSimpleLiteral(type, raw.value, `${path}.value`, error);
  } else {
    if (typeof raw === "number" && Number.isFinite(raw)) {
      type = Number.isInteger(raw) ? "int" : "number";
      value = raw;
    } else if (typeof raw === "boolean") {
      type = "bool";
      value = raw;
    } else if (typeof raw === "string") {
      const c = parseHexColor(raw);
      if (!c) {
        error("E_PART", path, `部品パラメータ "${name}" の色文字列 "${raw}" が不正です。`);
        return null;
      }
      type = "color";
      value = c;
    } else if (Array.isArray(raw) && raw.length === 2 && typeof raw[0] === "number" && typeof raw[1] === "number") {
      type = "vec2";
      value = [raw[0], raw[1]];
    } else {
      error("E_PART", path, `部品パラメータ "${name}" の型を判別できません。`);
      return null;
    }
  }

  if (!type || value === undefined) return null;
  return { name, type, value, rawValue, min, max, label };
}

function parseSimpleLiteral(
  type: ParamType,
  raw: JsonValue,
  path: string,
  error: (code: string, path: string, message: string, hint?: string) => void,
): number | boolean | Vec2 | Rgba | undefined {
  if (type === "int") {
    if (typeof raw === "number" && Number.isInteger(raw)) return raw;
    error("E_PART", path, "int 型の既定値は整数で書きます。");
    return undefined;
  }
  if (type === "number") {
    if (typeof raw === "number" && Number.isFinite(raw)) return raw;
    error("E_PART", path, "number 型の既定値は数値で書きます。");
    return undefined;
  }
  if (type === "bool") {
    if (typeof raw === "boolean") return raw;
    error("E_PART", path, "bool 型の既定値は true / false で書きます。");
    return undefined;
  }
  if (type === "vec2") {
    if (Array.isArray(raw) && raw.length === 2 && typeof raw[0] === "number" && typeof raw[1] === "number") {
      return [raw[0], raw[1]];
    }
    error("E_PART", path, "vec2 型の既定値は [x, y] で書きます。");
    return undefined;
  }
  if (typeof raw === "string") {
    const c = parseHexColor(raw);
    if (c) return c;
  }
  error("E_PART", path, 'color 型の既定値は "#rrggbb" 等の文字列で書きます。');
  return undefined;
}

/** 部品内ノードの JSON 値に含まれる `$partParam` を、インスタンスの実引数（または既定値）へ置換する。 */
function substitutePartParams(val: JsonValue, paramSubs: ReadonlyMap<string, JsonValue>): JsonValue {
  if (paramSubs.size === 0) return val;
  if (typeof val === "string") {
    // 文字列全体が "$name" だけなら元の型（数値・配列・bool 等）を保って差し替える
    if (val.startsWith("$") && IDENT_RE.test(val.slice(1))) {
      const hit = paramSubs.get(val.slice(1));
      if (hit !== undefined) return hit;
    }
    // 式文字列の中にある $name を差し替える
    return val.replace(/\$([a-z][a-zA-Z0-9_]*)(?![a-zA-Z0-9_])/g, (whole, name: string) => {
      const hit = paramSubs.get(name);
      if (hit === undefined) return whole;
      if (typeof hit === "number") return hit < 0 ? `(${hit})` : String(hit);
      if (typeof hit === "boolean") return hit ? "1" : "0";
      if (typeof hit === "string") {
        // 色リテラルや単純参照ならそのまま、複合式なら括弧で囲む
        const trimmed = hit.trim();
        if (trimmed.startsWith("#") || trimmed.startsWith("@") || /^\$[a-z][a-zA-Z0-9_]*$/.test(trimmed)) {
          return trimmed;
        }
        return `(${trimmed})`;
      }
      return whole;
    });
  }
  if (Array.isArray(val)) {
    return val.map((item) => substitutePartParams(item, paramSubs));
  }
  if (isObj(val)) {
    const out: JsonObject = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = k === "type" || k === "comment" || k === "disabled" ? v : substitutePartParams(v, paramSubs);
    }
    return out;
  }
  return val;
}

function rewriteRef(
  ref: string,
  instanceId: string,
  partInputMap: ReadonlyMap<string, string>,
  innerNodeIds: ReadonlySet<string>,
): string {
  const wired = partInputMap.get(ref);
  if (wired !== undefined) return wired;
  if (innerNodeIds.has(ref)) return `${instanceId}.${ref}`;
  return ref;
}

function rewriteOuterNodeRefs(node: JsonObject, instanceOutMap: ReadonlyMap<string, string>): JsonObject {
  if (instanceOutMap.size === 0) return node;
  const type = typeof node.type === "string" ? node.type : "";
  const def = NODE_MAP.get(type);
  const out: JsonObject = { ...node };
  if (def) {
    for (const inKey of Object.keys(def.inputs)) {
      const cur = out[inKey];
      if (typeof cur === "string" && instanceOutMap.has(cur)) {
        out[inKey] = instanceOutMap.get(cur)!;
      }
    }
  }
  if (Array.isArray(out.layers)) {
    out.layers = out.layers.map((item) => {
      if (typeof item === "string" && instanceOutMap.has(item)) {
        return instanceOutMap.get(item)!;
      }
      if (isObj(item) && typeof item.in === "string" && instanceOutMap.has(item.in)) {
        return { ...item, in: instanceOutMap.get(item.in)! };
      }
      return item;
    });
  }
  return out;
}

export interface ExpandedPartsResult {
  parts: Map<string, CompiledPartDef>;
  partInstances: Map<string, CompiledPartInstance>;
  expandedNodes: JsonObject;
  /** 展開された内部ノード ID の集合（"." を含む ID を許可するため）。 */
  expandedNodeIds: Set<string>;
  /** Phase 34: disabled な部品インスタンスの出口ノード ID -> 明示バイパス先（ノード ID または null=透明）。 */
  partBypassTargets: Map<string, string | null>;
}

export function parseAndExpandParts(
  rawPartsVal: JsonValue | undefined,
  rawNodes: JsonObject,
  error: (code: string, path: string, message: string, hint?: string) => void,
  warn: (code: string, path: string, message: string, hint?: string) => void,
): ExpandedPartsResult {
  const parts = new Map<string, CompiledPartDef>();
  const parsedRawParts = new Map<string, ParsedPartRaw>();
  const partInstances = new Map<string, CompiledPartInstance>();
  const expandedNodeIds = new Set<string>();
  const rawPartBypass = new Map<string, string | null>();

  // 1. 部品定義（parts）を検証
  if (rawPartsVal !== undefined) {
    if (!isObj(rawPartsVal)) {
      error("E_PART", "parts", '"parts" はオブジェクトで書きます。', '例: "parts": { "bling": { "nodes": { ... }, "out": "..." } }');
    } else {
      for (const [partName, rawPart] of Object.entries(rawPartsVal)) {
        const pPath = `parts.${partName}`;
        if (!IDENT_RE.test(partName)) {
          error("E_PART", pPath, `部品名 "${partName}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの名前にする。");
          continue;
        }
        if (!isObj(rawPart)) {
          error("E_PART", pPath, `部品 "${partName}" はオブジェクトで書きます。`);
          continue;
        }
        for (const k of Object.keys(rawPart)) {
          if (!PART_KEYS.has(k)) {
            const cand = suggest(k, PART_KEYS);
            error(
              "E_UNKNOWN_KEY",
              `${pPath}.${k}`,
              `部品 "${partName}" に未知のキー "${k}" があります。`,
              cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...PART_KEYS].join(", ")}`,
            );
          }
        }

        const label = typeof rawPart.label === "string" ? rawPart.label : undefined;
        const comment = typeof rawPart.comment === "string" ? rawPart.comment : undefined;
        const inputs: string[] = [];
        const inputSet = new Set<string>();
        if (rawPart.inputs !== undefined) {
          if (!Array.isArray(rawPart.inputs)) {
            error("E_PART", `${pPath}.inputs`, "部品の inputs は文字列配列で書きます。");
          } else {
            for (let i = 0; i < rawPart.inputs.length; i++) {
              const inName = rawPart.inputs[i];
              if (typeof inName !== "string" || !IDENT_RE.test(inName) || RESERVED_PART_KEYS.has(inName)) {
                error("E_PART", `${pPath}.inputs[${i}]`, `部品の入力名 "${String(inName)}" が不正です。`, "英小文字始まりの識別子（type / comment 以外）にする。");
                continue;
              }
              if (inputSet.has(inName)) {
                error("E_PART", `${pPath}.inputs[${i}]`, `部品の入力名 "${inName}" が重複しています。`);
                continue;
              }
              inputSet.add(inName);
              inputs.push(inName);
            }
          }
        }

        const partParams = new Map<string, CompiledParamDef>();
        if (rawPart.params !== undefined) {
          if (!isObj(rawPart.params)) {
            error("E_PART", `${pPath}.params`, "部品の params はオブジェクトで書きます。");
          } else {
            for (const [paramName, rawP] of Object.entries(rawPart.params)) {
              if (!IDENT_RE.test(paramName) || RESERVED_PART_KEYS.has(paramName) || inputSet.has(paramName)) {
                error("E_PART", `${pPath}.params.${paramName}`, `部品パラメータ名 "${paramName}" が不正または入力名と衝突しています。`);
                continue;
              }
              const compiledP = parsePartParamDef(paramName, rawP, `${pPath}.params.${paramName}`, error);
              if (compiledP) partParams.set(paramName, compiledP);
            }
          }
        }

        if (!isObj(rawPart.nodes) || Object.keys(rawPart.nodes).length === 0) {
          error("E_PART", `${pPath}.nodes`, `部品 "${partName}" には 1 つ以上の nodes が必要です。`);
          continue;
        }
        const innerNodes = rawPart.nodes;
        let validInner = true;
        for (const [innerId, innerVal] of Object.entries(innerNodes)) {
          if (!IDENT_RE.test(innerId) || inputSet.has(innerId)) {
            error("E_PART", `${pPath}.nodes.${innerId}`, `部品内ノード ID "${innerId}" が不正または入力名と衝突しています。`);
            validInner = false;
            continue;
          }
          if (!isObj(innerVal) || typeof innerVal.type !== "string") {
            error("E_PART", `${pPath}.nodes.${innerId}`, `部品内ノード "${innerId}" の形式が不正です。`);
            validInner = false;
            continue;
          }
          if (innerVal.type.startsWith("output.")) {
            error("E_PART", `${pPath}.nodes.${innerId}.type`, "部品の中に output.* ノードは置けません。", "部品の出力ノード ID は out キーで指定する。");
            validInner = false;
          } else if (innerVal.type.startsWith("part.")) {
            error("E_PART", `${pPath}.nodes.${innerId}.type`, "部品の中で別の部品は使えません（入れ子不可）。");
            validInner = false;
          }
        }

        const outId = rawPart.out;
        if (typeof outId !== "string" || !Object.hasOwn(innerNodes, outId)) {
          error("E_PART", `${pPath}.out`, `部品 "${partName}" の out "${String(outId)}" が内部ノードに存在しません。`, `内部ノード（${Object.keys(innerNodes).join(", ")}）のいずれかを指定する。`);
          validInner = false;
        }

        if (validInner && typeof outId === "string") {
          const def: CompiledPartDef = { name: partName, label, comment, inputs, params: partParams, out: outId };
          parts.set(partName, def);
          parsedRawParts.set(partName, { def, nodes: innerNodes });
        }
      }
    }
  }

  // 2. nodes 内の `part.<名前>` インスタンスを展開
  const usedParts = new Set<string>();
  const instanceOutMap = new Map<string, string>();
  const intermediateNodes: JsonObject = {};

  for (const [nodeId, rawNode] of Object.entries(rawNodes)) {
    if (!isObj(rawNode) || typeof rawNode.type !== "string" || !rawNode.type.startsWith("part.")) {
      intermediateNodes[nodeId] = rawNode;
      continue;
    }

    const nodePath = `nodes.${nodeId}`;
    if (!IDENT_RE.test(nodeId)) {
      error("E_SCHEMA", nodePath, `ノード ID "${nodeId}" が命名規則に合いません。`);
      continue;
    }
    const partName = rawNode.type.slice("part.".length);
    const partEntry = parsedRawParts.get(partName);
    if (!partEntry) {
      const cand = suggest(partName, parsedRawParts.keys());
      error(
        "E_PART",
        `${nodePath}.type`,
        `未定義の部品 "${partName}" を参照しています。`,
        cand ? `"part.${cand}" の打ち間違いですか？` : `parts に "${partName}" を定義するか、pxgraph part import で取り込む。`,
      );
      continue;
    }

    usedParts.add(partName);
    const { def, nodes: innerNodes } = partEntry;
    const allowedKeys = new Set(["type", "comment", "disabled", ...def.inputs, ...def.params.keys()]);
    for (const k of Object.keys(rawNode)) {
      if (!allowedKeys.has(k)) {
        const cand = suggest(k, allowedKeys);
        error(
          "E_UNKNOWN_KEY",
          `${nodePath}.${k}`,
          `部品インスタンス "${nodeId}" (part.${partName}) に未知のキー "${k}" があります。`,
          cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...allowedKeys].filter((x) => x !== "type").join(", ")}`,
        );
      }
    }

    let instanceDisabled = false;
    if (rawNode.disabled !== undefined) {
      if (typeof rawNode.disabled !== "boolean") {
        error("E_TYPE", `${nodePath}.disabled`, "disabled は真偽値（true / false）で書きます。");
      } else {
        instanceDisabled = rawNode.disabled;
      }
    }

    // 入力配線マップ
    const partInputMap = new Map<string, string>();
    for (const inName of def.inputs) {
      const wired = rawNode[inName];
      if (wired === undefined) {
        error("E_REF", `${nodePath}.${inName}`, `部品 "${partName}" の必須入力 "${inName}" が未接続です。`, `"${inName}": "<接続元ノード ID>" を書く。`);
        continue;
      }
      if (typeof wired !== "string") {
        error("E_TYPE", `${nodePath}.${inName}`, `入力 "${inName}" はノード ID（文字列）で書きます。`);
        continue;
      }
      partInputMap.set(inName, wired);
    }

    // パラメータ置換マップ（実引数 ?? 既定値）
    const paramSubs = new Map<string, JsonValue>();
    for (const [pName, pDef] of def.params) {
      const supplied = rawNode[pName];
      paramSubs.set(pName, supplied !== undefined ? supplied : pDef.rawValue);
    }

    const innerIdSet = new Set(Object.keys(innerNodes));
    const expandedInnerIds: string[] = [];

    for (const [innerId, innerRaw] of Object.entries(innerNodes)) {
      if (!isObj(innerRaw)) continue;
      const expandedId = `${nodeId}.${innerId}`;
      const cloned: JsonObject = {};
      const innerType = typeof innerRaw.type === "string" ? innerRaw.type : "";
      const innerDef = NODE_MAP.get(innerType);
      const inputKeySet = new Set(Object.keys(innerDef?.inputs ?? {}));

      for (const [k, v] of Object.entries(innerRaw)) {
        if (k === "type" || k === "comment" || k === "disabled") {
          cloned[k] = v;
        } else if (inputKeySet.has(k) && typeof v === "string") {
          cloned[k] = rewriteRef(v, nodeId, partInputMap, innerIdSet);
        } else if (k === "layers" && Array.isArray(v)) {
          cloned[k] = v.map((item) => {
            if (typeof item === "string") {
              return rewriteRef(item, nodeId, partInputMap, innerIdSet);
            }
            if (isObj(item)) {
              const subObj = substitutePartParams(item, paramSubs) as JsonObject;
              if (typeof subObj.in === "string") {
                subObj.in = rewriteRef(subObj.in, nodeId, partInputMap, innerIdSet);
              }
              return subObj;
            }
            return item;
          });
        } else {
          cloned[k] = substitutePartParams(v, paramSubs);
        }
      }
      intermediateNodes[expandedId] = cloned;
      expandedNodeIds.add(expandedId);
      expandedInnerIds.push(expandedId);
    }

    const outNodeId = `${nodeId}.${def.out}`;
    if (instanceDisabled) {
      // 部品境界でのバイパス: 宣言入力 "in" -> 先頭宣言入力 -> 入力なしなら透明（null）。
      const primaryKey = def.inputs.includes("in") ? "in" : def.inputs[0];
      const primarySrc = primaryKey !== undefined ? (partInputMap.get(primaryKey) ?? null) : null;
      const outRaw = intermediateNodes[outNodeId];
      if (isObj(outRaw)) {
        outRaw.disabled = true;
      }
      rawPartBypass.set(outNodeId, primarySrc);
    }
    instanceOutMap.set(nodeId, outNodeId);
    partInstances.set(nodeId, { id: nodeId, part: partName, outNodeId, innerNodeIds: expandedInnerIds });
  }

  // 3. すべてのノード（展開後含む）から部品インスタンス ID への参照を `<id>.<out>` へ張り替える
  const expandedNodes: JsonObject = {};
  for (const [id, val] of Object.entries(intermediateNodes)) {
    expandedNodes[id] = isObj(val) ? rewriteOuterNodeRefs(val, instanceOutMap) : val;
  }

  const partBypassTargets = new Map<string, string | null>();
  for (const [outId, target] of rawPartBypass) {
    if (target === null) {
      partBypassTargets.set(outId, null);
    } else {
      // 別部品インスタンスへ繋がっていた場合はその出口ノード ID へ解決する
      partBypassTargets.set(outId, instanceOutMap.get(target) ?? target);
    }
  }

  for (const partName of parts.keys()) {
    if (!usedParts.has(partName)) {
      warn("W_UNUSED_PART", `parts.${partName}`, `部品 "${partName}" はどのノードからも使われていません。`, "不要なら消すか、nodes から type: \"part." + partName + "\" で使う。");
    }
  }

  return { parts, partInstances, expandedNodes, expandedNodeIds, partBypassTargets };
}
