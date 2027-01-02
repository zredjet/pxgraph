// nodes 検証・parts 展開統合・トポロジカルソート＆循環検出。

import type { ParamDef } from "../../nodes/define";
import { ALL_NODES, NODE_MAP } from "../../nodes/registry";
import type { PaletteTypeLookup, ParamTypeLookup } from "../expr";
import { parseAndExpandParts } from "../parts";
import type { ParsedStyleFile } from "../style";
import { suggest } from "../suggest";
import type { CompiledContactDef, CompiledDrawingVariant } from "../surface-types";
import type {
  CompileOptions,
  CompiledCanvas,
  CompiledClipDef,
  CompiledLayerSpec,
  CompiledLegendEntry,
  CompiledNode,
  CompiledPalette,
  CompiledPartDef,
  CompiledPartInstance,
  CompiledRamp,
  CompiledRigBone,
  CompiledVarDef,
  DecodedImage,
  JsonObject,
  Rgba,
  ValueResolver,
  Vec2,
} from "../types";
import { compileActionRigPreSort } from "./action-rig";
import { compileLayersParam } from "./complex-params";
import { IDENT_RE, isObj, type CompileIssueFn } from "./constants";
import { evalVarsForFrame } from "./eval-utils";
import { compileParamValue } from "./param-values";

export interface NumericCheckEntry {
  path: string;
  def: ParamDef;
  resolver: ValueResolver<number>;
}

export interface CompiledNodesResult {
  parts: Map<string, CompiledPartDef>;
  partInstances: Map<string, CompiledPartInstance>;
  nodeIds: Set<string>;
  compiledNodes: Map<string, CompiledNode>;
  images: Map<string, DecodedImage>;
  outputNodes: string[];
  order: string[];
  numericChecks: NumericCheckEntry[];
  drawings: Map<string, Map<string, CompiledDrawingVariant>>;
  contacts: Map<string, CompiledContactDef>;
  actionRigNodes: Set<string>;
}

export function getNodeDeps(node: CompiledNode): string[] {
  const deps = [...node.inputs.values()];
  if (node.layers) {
    for (const l of node.layers) deps.push(l.in);
  }
  if (typeof node.bypassTo === "string" && !deps.includes(node.bypassTo)) {
    deps.push(node.bypassTo);
  }
  return deps;
}

export function compileNodesAndOrder(
  rootVal: JsonObject,
  rawNodesObj: JsonObject,
  canvas: CompiledCanvas,
  paramValues: ReadonlyMap<string, number | boolean | Vec2 | Rgba>,
  vars: ReadonlyMap<string, CompiledVarDef>,
  varOrder: readonly string[],
  rig: ReadonlyMap<string, CompiledRigBone>,
  clips: Map<string, CompiledClipDef>,
  palette: CompiledPalette,
  addRamp: (name: string, colors: readonly Rgba[]) => CompiledRamp,
  fullParamLookup: ParamTypeLookup,
  paletteLookup: PaletteTypeLookup,
  parsedStyle: ParsedStyleFile | undefined,
  activeLocaleMap: ReadonlyMap<string, string>,
  options: CompileOptions | undefined,
  usedParams: Set<string>,
  usedVars: Set<string>,
  usedPalette: Set<string>,
  error: CompileIssueFn,
  warn: CompileIssueFn,
): CompiledNodesResult {
  const { parts, partInstances, expandedNodes: rawNodes, expandedNodeIds, partBypassTargets } = parseAndExpandParts(
    rootVal.parts,
    rawNodesObj,
    error,
    warn,
  );
  const nodeIds = new Set(Object.keys(rawNodes));
  const compiledNodes = new Map<string, CompiledNode>();
  const images = new Map<string, DecodedImage>();
  const outputNodes: string[] = [];
  const seenOutputTypes = new Set<string>();
  const numericChecks: NumericCheckEntry[] = [];

  for (const [nodeId, rawNode] of Object.entries(rawNodes)) {
    const nodePath = `nodes.${nodeId}`;
    if (!expandedNodeIds.has(nodeId) && !IDENT_RE.test(nodeId)) {
      error("E_SCHEMA", nodePath, `ノード ID "${nodeId}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの ID にする。");
      continue;
    }
    if (!isObj(rawNode)) {
      error("E_TYPE", nodePath, `ノード "${nodeId}" はオブジェクトで書きます。`, '{ "type": "draw.rect", ... } の形で書く。');
      continue;
    }
    if (typeof rawNode.type !== "string") {
      error("E_NODE_TYPE", `${nodePath}.type`, `ノード "${nodeId}" に必須キー "type"（文字列）がありません。`, '"type": "draw.rect" のようにノードの種類を書く。');
      continue;
    }
    const def = NODE_MAP.get(rawNode.type);
    if (!def) {
      const cand = suggest(rawNode.type, NODE_MAP.keys());
      error(
        "E_NODE_TYPE",
        `${nodePath}.type`,
        `未知のノード種類 "${rawNode.type}" です。`,
        cand ? `"${cand}" の打ち間違いですか？` : `利用可能なノード: ${ALL_NODES.map((n) => n.type).join(", ")}`,
      );
      continue;
    }

    if (def.type.startsWith("output.")) {
      if (seenOutputTypes.has(def.type)) {
        error("E_OUTPUT", nodePath, `出力ノード "${def.type}" が 2 つ以上あります。`, "同じ種類の出力ノードは 1 つだけにする。");
      } else {
        seenOutputTypes.add(def.type);
        outputNodes.push(nodeId);
      }
    }

    const allowedKeys = new Set(["type", "comment", "disabled", ...Object.keys(def.inputs), ...Object.keys(def.params)]);
    for (const key of Object.keys(rawNode)) {
      if (!allowedKeys.has(key)) {
        const cand = suggest(key, allowedKeys);
        error(
          "E_UNKNOWN_KEY",
          `${nodePath}.${key}`,
          `ノード "${nodeId}" (${def.type}) に未知のキー "${key}" があります。`,
          cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...allowedKeys].filter((k) => k !== "type").join(", ")}`,
        );
      }
    }

    let comment: string | undefined;
    if (rawNode.comment !== undefined) {
      if (typeof rawNode.comment !== "string") {
        error("E_TYPE", `${nodePath}.comment`, "comment は文字列で書きます。");
      } else {
        comment = rawNode.comment;
      }
    }

    let disabled: boolean | undefined;
    if (rawNode.disabled !== undefined) {
      if (typeof rawNode.disabled !== "boolean") {
        error("E_TYPE", `${nodePath}.disabled`, "disabled は真偽値（true / false）で書きます。");
      } else if (rawNode.disabled && def.type.startsWith("output.")) {
        error("E_OUTPUT", `${nodePath}.disabled`, `出力ノード "${nodeId}" (${def.type}) は disabled にできません。`, "disabled を外すか false にする。");
      } else if (rawNode.disabled) {
        disabled = true;
      }
    }

    const inputs = new Map<string, string>();
    for (const [inName, inSpec] of Object.entries(def.inputs)) {
      const inVal = rawNode[inName];
      const inPath = `${nodePath}.${inName}`;
      if (inVal === undefined) {
        if (!inSpec.optional) {
          error("E_REF", inPath, `必須入力 "${inName}" が指定されていません。`, `"${inName}": "<接続元ノード ID>" を書く。`);
        }
        continue;
      }
      if (typeof inVal !== "string") {
        error("E_TYPE", inPath, `入力 "${inName}" は接続元ノード ID（文字列）で書きます。`, `"${inName}": "<ノード ID>" のように書く。`);
        continue;
      }
      if (!nodeIds.has(inVal)) {
        const cand = suggest(inVal, nodeIds);
        error(
          "E_REF",
          inPath,
          `存在しないノード "${inVal}" へ接続しています。`,
          cand ? `"${cand}" の打ち間違いですか？` : `定義済みノード: ${[...nodeIds].join(", ")}`,
        );
        continue;
      }
      inputs.set(inName, inVal);
    }

    const paramResolvers = new Map<string, ValueResolver<unknown>>();
    const explicitParams = new Set<string>();
    let compiledLayers: CompiledLayerSpec[] | undefined;

    const styleNodeDefaults = parsedStyle?.nodeDefaults.get(def.type);
    for (const [pName, pDef] of Object.entries(def.params)) {
      const pPath = `${nodePath}.${pName}`;
      const rawPVal = rawNode[pName] !== undefined ? rawNode[pName] : styleNodeDefaults?.[pName];
      if (rawPVal !== undefined) explicitParams.add(pName);

      if (pDef.kind === "layers") {
        compiledLayers = compileLayersParam(rawPVal, pPath, nodeIds, rig, fullParamLookup, usedParams, usedVars, error);
        continue;
      }

      if (pDef.kind === "file") {
        const effectivePath = options?.imageOverride ?? (typeof rawPVal === "string" ? rawPVal : "");
        if (!effectivePath) {
          error("E_IMAGE", pPath, `必須の画像パス "${pName}" が指定されていません。`, `"${pName}": "assets/hero.png" のようにグラフからの相対パスを書く。`);
          paramResolvers.set(pName, () => "");
          continue;
        }
        if (options?.loadImage) {
          const loaded = options.loadImage(effectivePath);
          if ("error" in loaded) {
            error("E_IMAGE", pPath, `画像 "${effectivePath}" を読み込めません: ${loaded.error}`, "パスが存在し、非インターレース PNG であることを確認する。");
          } else {
            images.set(`${nodeId}.${pName}`, loaded);
          }
        }
        paramResolvers.set(pName, () => `${nodeId}.${pName}`);
        continue;
      }

      const compiled = compileParamValue(
        rawPVal,
        pDef,
        pPath,
        fullParamLookup,
        paletteLookup,
        palette,
        addRamp,
        usedParams,
        usedVars,
        usedPalette,
        error,
        warn,
        activeLocaleMap,
      );
      paramResolvers.set(pName, compiled);

      if ((pDef.kind === "int" || pDef.kind === "number") && rawPVal !== undefined) {
        numericChecks.push({ path: pPath, def: pDef, resolver: compiled as ValueResolver<number> });
      }
    }

    if (def.type === "draw.grid") {
      const rowsResolver = paramResolvers.get("rows") as ValueResolver<readonly string[]> | undefined;
      const legendResolver = paramResolvers.get("legend") as ValueResolver<ReadonlyMap<string, CompiledLegendEntry>> | undefined;
      if (rowsResolver && legendResolver) {
        const dummyCtx = evalVarsForFrame(canvas, paramValues, palette, vars, varOrder, 0);
        const rows = rowsResolver(dummyCtx);
        const leg = legendResolver(dummyCtx);
        const unknownChars = new Set<string>();
        for (const r of rows) {
          for (const ch of r) {
            if (ch !== "." && ch !== " " && !leg.has(ch)) unknownChars.add(ch);
          }
        }
        if (unknownChars.size > 0) {
          error(
            "E_TYPE",
            `${nodePath}.rows`,
            `rows に legend 未定義の文字 ${[...unknownChars].map((c) => `"${c}"`).join(", ")} が使われています。`,
            `legend に文字ごとの色または @ランプを定義するか、透明部は "." を使う。`,
          );
        }
      }
    }

    const hasBypass = partBypassTargets.has(nodeId);
    const bypassTo = hasBypass ? partBypassTargets.get(nodeId) : undefined;
    compiledNodes.set(nodeId, {
      id: nodeId,
      type: def.type,
      comment,
      ...(disabled ? { disabled: true } : {}),
      ...(hasBypass ? { bypassTo } : {}),
      inputs,
      layers: compiledLayers,
      params: paramResolvers,
      ...(explicitParams.size > 0 ? { explicitParams } : {}),
    });
  }

  if (outputNodes.length === 0) {
    error("E_OUTPUT", "nodes", "出力ノード（output.sheet / output.gif / output.sequence）がありません。", '"out": { "type": "output.sheet", "in": "<最終ノード ID>" } を追加する。');
  } else if (outputNodes.length > 1) {
    const firstIn = compiledNodes.get(outputNodes[0]!)?.inputs.get("in");
    for (let i = 1; i < outputNodes.length; i++) {
      const otherIn = compiledNodes.get(outputNodes[i]!)?.inputs.get("in");
      if (firstIn && otherIn && firstIn !== otherIn) {
        error(
          "E_OUTPUT",
          `nodes.${outputNodes[i]!}.in`,
          `複数の出力ノードが異なるノード（"${firstIn}" と "${otherIn}"）を入力にしています。`,
          `すべての出力ノードの "in" を同じ最終ノード "${firstIn}" にそろえる。`,
        );
      }
    }
  }

  // R3: parts 展開後・トポロジカルソート前に drawings / contacts / clips.poses を解決し依存エッジを注入
  const actionRig = compileActionRigPreSort(
    rootVal,
    nodeIds,
    partInstances,
    compiledNodes,
    rig,
    clips,
    error,
  );

  // トポロジカルソート & 循環検査
  const order: string[] = [];
  const state = new Map<string, "visiting" | "done">();

  const visit = (id: string, stack: string[]): void => {
    const st = state.get(id);
    if (st === "done") return;
    if (st === "visiting") {
      const cycleStart = stack.indexOf(id);
      const chain = [...stack.slice(cycleStart), id].join(" -> ");
      error("E_CYCLE", `nodes.${id}`, `ノードが循環参照しています（${chain}）。`, "入力の接続先を見直してループを切る。");
      return;
    }
    state.set(id, "visiting");
    const node = compiledNodes.get(id);
    if (node) {
      for (const dep of getNodeDeps(node)) {
        if (compiledNodes.has(dep)) visit(dep, [...stack, id]);
      }
      const extra = actionRig.extraDeps.get(id);
      if (extra) {
        for (const dep of extra) {
          if (compiledNodes.has(dep)) visit(dep, [...stack, id]);
        }
      }
    }
    state.set(id, "done");
    order.push(id);
  };

  for (const id of compiledNodes.keys()) {
    visit(id, []);
  }

  return {
    parts,
    partInstances,
    nodeIds,
    compiledNodes,
    images,
    outputNodes,
    order,
    numericChecks,
    drawings: actionRig.drawings,
    contacts: actionRig.contacts,
    actionRigNodes: actionRig.referencedNodes,
  };
}
