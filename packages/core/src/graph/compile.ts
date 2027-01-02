// グラフファイルの検証・コンパイル・評価順決定（SPEC 2〜6, 12 章）。
// 責務別に ./compile/* へ分割し、本ファイルは公開エントリとフェーズオーケストレーションのみを担う。

import type { NodeDef } from "../nodes/define";
import { resolveExtends } from "./extends";
import { parseJson } from "./json";
import type { CompileOptions, CompileResult, CompiledParamDef, Issue, JsonValue } from "./types";
import { SUPPRESSIBLE_LINT_CODES, isObj } from "./compile/constants";
import { evalVarsForFrame, formatPaletteSummary, frameTime } from "./compile/eval-utils";
import { compileHeaderAndCanvas } from "./compile/header";
import { compileNodesAndOrder } from "./compile/nodes";
import { compileParamsAndSelection } from "./compile/params-clips";
import { compilePostNodeSections } from "./compile/post-nodes";
import { compileSurfaceSection } from "./compile/surface";
import { compileVarsRigAndPalette } from "./compile/vars-rig-palette";

export { SUPPRESSIBLE_LINT_CODES, evalVarsForFrame, formatPaletteSummary, frameTime };
export type { NodeDef };

export function compileGraphText(text: string, options?: CompileOptions): CompileResult {
  const parsed = parseJson(text);
  const issues: Issue[] = [...parsed.issues];
  if (parsed.value === undefined) {
    return { issues };
  }
  return compileGraphValue(parsed.value, issues, options);
}

export function compileGraphValue(
  rootVal: JsonValue,
  existingIssues: Issue[] = [],
  options?: CompileOptions,
): CompileResult {
  const issues: Issue[] = [...existingIssues];

  const error = (code: string, path: string, message: string, hint?: string) => {
    issues.push({ severity: "error", code, path, message, ...(hint ? { hint } : {}) });
  };
  const warn = (code: string, path: string, message: string, hint?: string) => {
    issues.push({ severity: "warning", code, path, message, ...(hint ? { hint } : {}) });
  };

  if (!isObj(rootVal)) {
    error(
      "E_SCHEMA",
      "",
      "グラフファイルの最上位は JSON オブジェクトである必要があります。",
      '{ "version": 1, "canvas": ..., "nodes": ... } の形で書く。',
    );
    return { issues };
  }

  // Phase 12: トップレベル extends の解決（親グラフをマージしてから全体検証する）
  const ownRootObj = rootVal;
  const { merged: resolvedRoot, extendsChain } = resolveExtends(rootVal, options, error);
  rootVal = resolvedRoot;

  // 継承時に子グラフが明示定義していない親由来キーは未使用警告から除外する
  const ownParamKeys = isObj(ownRootObj.params) ? new Set(Object.keys(ownRootObj.params)) : new Set<string>();
  const ownVarKeys = isObj(ownRootObj.vars) ? new Set(Object.keys(ownRootObj.vars)) : new Set<string>();
  const ownPaletteKeys = isObj(ownRootObj.palette) ? new Set(Object.keys(ownRootObj.palette)) : new Set<string>();

  // 1. ヘッダー・メタデータ・canvas
  const header = compileHeaderAndCanvas(rootVal, options, error);

  // 2. params・variants・clips・events・優先上書き解決
  const sel = compileParamsAndSelection(
    rootVal,
    header.canvas,
    header.parsedStyle,
    header.topMotion,
    header.activeDirection,
    options,
    error,
    warn,
  );

  const usedParams = new Set<string>();
  const usedVars = new Set<string>();
  const usedPalette = new Set<string>();

  // 3. vars・rig・palette
  const vrp = compileVarsRigAndPalette(
    rootVal,
    sel.canvas,
    sel.params,
    sel.paramValues,
    header.parsedStyle,
    sel.activeMotion,
    sel.hasAnyMotion,
    header.activeDirection,
    usedParams,
    usedVars,
    usedPalette,
    error,
    warn,
  );

  // 4. nodes 検証・parts 展開・トポロジカルソート
  if (rootVal.nodes === undefined) {
    error("E_SCHEMA", "nodes", '必須キー "nodes" がありません。', '"nodes": { ... } を追加する。');
    return { issues };
  }
  if (!isObj(rootVal.nodes)) {
    error("E_SCHEMA", "nodes", '"nodes" はオブジェクトで書きます。', '"nodes": { "body": { "type": ... } } のように書く。');
    return { issues };
  }

  const nodeRes = compileNodesAndOrder(
    rootVal,
    rootVal.nodes,
    sel.canvas,
    sel.paramValues,
    vrp.vars,
    vrp.varOrder,
    vrp.rig,
    sel.clips,
    vrp.palette,
    vrp.addRamp,
    vrp.fullParamLookup,
    vrp.paletteLookup,
    header.parsedStyle,
    header.activeLocaleMap,
    options,
    usedParams,
    usedVars,
    usedPalette,
    error,
    warn,
  );

  // 5a. R1 トップレベル surface コンパイル（@palette 参照を usedPalette へ登録してから後段未使用チェックへ渡す）
  const surface = compileSurfaceSection(
    rootVal.surface,
    vrp.palette,
    header.parsedStyle?.resolveGrammar,
    sel.canvas.loop,
    error,
    usedPalette,
    sel.clips,
  );

  // 5b. 後段セクション（parallax / slots / sockets / events.socket / hitboxes / 到達性・未使用警告 / groups / numericChecks）
  const post = compilePostNodeSections({
    rootVal,
    rawNodesObj: rootVal.nodes,
    nodeIds: nodeRes.nodeIds,
    partInstances: nodeRes.partInstances,
    compiledNodes: nodeRes.compiledNodes,
    outputNodes: nodeRes.outputNodes,
    clips: sel.clips,
    contacts: nodeRes.contacts,
    actionRigNodes: nodeRes.actionRigNodes,
    canvas: sel.canvas,
    params: sel.params,
    paramValues: sel.paramValues,
    styleProvidedParams: sel.styleProvidedParams,
    styleProvidedPalette: vrp.styleProvidedPalette,
    extendsChain,
    ownParamKeys,
    ownVarKeys,
    ownPaletteKeys,
    vars: vrp.vars,
    varOrder: vrp.varOrder,
    rig: vrp.rig,
    rigOrder: vrp.rigOrder,
    activeMotion: sel.activeMotion,
    activeEvents: sel.activeEvents,
    palette: vrp.palette,
    paletteColors: vrp.paletteColors,
    paletteRamps: vrp.paletteRamps,
    fullParamLookup: vrp.fullParamLookup,
    usedParams,
    usedVars,
    usedPalette,
    numericChecks: nodeRes.numericChecks,
    issues,
    error,
    warn,
  });

  // 5c. R1 安定 partId テーブル採番
  const hasResolveNode = [...nodeRes.compiledNodes.values()].some((n) => !n.disabled && n.type === "pixel.resolve");
  const recordSurface = Boolean((surface && surface.enabled) || hasResolveNode);
  const partIdTable = recordSurface
    ? (() => {
        const table = new Map<string, number>();
        let nextId = 1;
        for (const id of nodeRes.order) {
          const n = nodeRes.compiledNodes.get(id);
          if (!n?.layers) continue;
          for (const spec of n.layers) {
            const pName = spec.part ?? spec.in;
            if (!table.has(pName)) table.set(pName, nextId++);
          }
        }
        return table;
      })()
    : undefined;

  // 6. lintIgnore 適用＆最終結果組立
  const filteredIssues =
    header.lintIgnoreSet.size > 0
      ? issues.filter((i) => i.severity === "error" || !header.lintIgnoreSet.has(i.code))
      : issues;

  if (filteredIssues.some((i) => i.severity === "error")) {
    return { issues: filteredIssues };
  }

  const finalParams = new Map<string, CompiledParamDef>();
  for (const [k, v] of sel.params) {
    finalParams.set(k, { ...v, value: sel.paramValues.get(k) ?? v.value });
  }

  return {
    graph: {
      description: header.description,
      ...(extendsChain.length > 0 ? { extendsChain } : {}),
      ...(header.effectiveStylePath ? { stylePath: header.effectiveStylePath } : {}),
      ...(header.parsedStyle?.name ? { styleName: header.parsedStyle.name } : {}),
      ...(header.effectiveLook && header.effectiveLook !== "none" ? { look: header.effectiveLook } : {}),
      ...(sel.activeMotion ? { motion: sel.activeMotion } : {}),
      ...(header.directions ? { directions: header.directions } : {}),
      ...(header.activeDirection ? { activeDirection: header.activeDirection } : {}),
      events: sel.activeEvents,
      ...(header.locales.size > 0 ? { locales: header.locales } : {}),
      ...(header.activeLocale ? { activeLocale: header.activeLocale } : {}),
      ...(header.lintIgnore ? { lintIgnore: header.lintIgnore } : {}),
      ...(header.parsedStyle?.resolveGrammar ? { styleResolveGrammar: header.parsedStyle.resolveGrammar } : {}),
      ...(surface ? { surface } : {}),
      ...(recordSurface ? { recordSurface: true } : {}),
      ...(partIdTable && partIdTable.size > 0 ? { partIdTable } : {}),
      ...(nodeRes.drawings.size > 0 ? { drawings: nodeRes.drawings } : {}),
      ...(nodeRes.contacts.size > 0 ? { contacts: nodeRes.contacts } : {}),
      ...(post.transitions ? { transitions: post.transitions } : {}),
      parallax: post.parallax,
      canvas: sel.canvas,
      params: finalParams,
      vars: vrp.vars,
      varOrder: vrp.varOrder,
      rig: vrp.rig,
      rigOrder: vrp.rigOrder,
      slots: post.slots,
      sockets: post.sockets,
      hitboxes: post.hitboxes,
      palette: vrp.palette,
      images: nodeRes.images,
      parts: nodeRes.parts,
      partInstances: nodeRes.partInstances,
      clips: sel.clips,
      ...(sel.activeClip ? { activeClip: sel.activeClip } : {}),
      variants: sel.variants,
      ...(sel.activeVariant ? { activeVariant: sel.activeVariant } : {}),
      ...(post.groups.size > 0 ? { groups: post.groups } : {}),
      nodes: nodeRes.compiledNodes,
      order: nodeRes.order,
      outputs: nodeRes.outputNodes,
    },
    issues: filteredIssues,
  };
}
