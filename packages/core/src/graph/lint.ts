// Phase 34: グラフ静的リント & 自動パーツ抽出クラスタ提案（純粋 TS、ブラウザ・Node fs 非依存）。
// `pxgraph lint` / `pxgraph part extract --auto` / MCP `px_lint` / エディタ診断で共有利用する。

import { NODE_MAP } from "../nodes/registry";
import { parseHexColor } from "./color";
import { compileGraphText } from "./compile";
import { parseJson } from "./json";
import type { CompileOptions, CompiledGraph, EvalContext, JsonObject, JsonValue, Rgba } from "./types";

export type LintSeverity = "error" | "warning" | "info";

export interface LintIssue {
  code: string;
  severity: LintSeverity;
  path: string;
  message: string;
  hint?: string;
}

export interface LintReport {
  ok: boolean;
  errors: number;
  warnings: number;
  infos: number;
  issues: LintIssue[];
}

export interface PartClusterSuggestion {
  /** 提案する部品名（英小文字始まり）。 */
  name: string;
  /** 抽出対象となるトップレベルノード ID 群（定義順・単一出口）。 */
  nodes: string[];
  /** 部品の外部入力となる上流ノード ID 群。 */
  inputs: string[];
  /** 部品の出口となるノード ID。 */
  out: string;
}

const PERIODIC_PARAMS = new Set([
  "phase",
  "angle",
  "rotate",
  "rotation",
  "scroll",
  "scrollX",
  "scrollY",
  "offset",
  "wavePhase",
  "swayPhase",
]);

const EXPR_PARAM_KINDS = new Set(["int", "number", "vec2", "color"]);

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function cmpAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** `$t` / `@t` のようなパラメータ・パレット参照を除いた式文字列に自由変数 `t` が現れるか。 */
function exprUsesFreeTime(expr: string): boolean {
  const stripped = expr.replace(/[$@][a-zA-Z_][a-zA-Z0-9_]*/g, "");
  return /\bt\b/.test(stripped);
}

/** `t` が `sin(...)` / `cos(...)` / `pingpong(...)` / `fract(...)` / `mod(...)` 等の周期関数内で使われているか。 */
function isPeriodicExpr(expr: string): boolean {
  if (!exprUsesFreeTime(expr)) return true;
  const stripped = expr.replace(/[$@][a-zA-Z_][a-zA-Z0-9_]*/g, "");
  return /\b(sin|cos|pingpong|fract|mod|wave|saw)\s*\([^)]*\bt\b/.test(stripped);
}

function collectHexLiterals(val: JsonValue, out: Set<string>): void {
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed.includes("$") && !trimmed.includes("@") && /^#[0-9a-fA-F]{3,8}$/.test(trimmed) && parseHexColor(trimmed)) {
      const hex = trimmed.toLowerCase();
      if (hex !== "#ffffff" && hex !== "#fff" && hex !== "#000000" && hex !== "#000" && hex !== "#00000000") {
        out.add(hex);
      }
    }
    return;
  }
  if (Array.isArray(val)) {
    for (const item of val) collectHexLiterals(item, out);
    return;
  }
  if (isObj(val)) {
    for (const [k, child] of Object.entries(val)) {
      if (k === "type" || k === "comment") continue;
      collectHexLiterals(child, out);
    }
  }
}

function checkExprValueLoopPeriodicity(
  val: JsonValue,
  path: string,
  issues: LintIssue[],
): void {
  if (typeof val === "string") {
    if (exprUsesFreeTime(val) && !isPeriodicExpr(val)) {
      issues.push({
        code: "L_LOOP_NON_PERIODIC",
        severity: "warning",
        path,
        message: `loop: true のグラフで "${path}" の式 "${val}" が非周期的に t へ依存しています。`,
        hint: "sin(t * TAU) / cos(t * TAU) / pingpong(t) などの周期関数で包むとループの継ぎ目が消えます。",
      });
    }
    return;
  }
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      const item = val[i];
      if (item !== undefined) checkExprValueLoopPeriodicity(item, `${path}[${i}]`, issues);
    }
    return;
  }
  if (isObj(val)) {
    if ("from" in val && "to" in val) {
      if (JSON.stringify(val.from) !== JSON.stringify(val.to)) {
        issues.push({
          code: "L_LOOP_NON_PERIODIC",
          severity: "warning",
          path,
          message: `loop: true のグラフで "${path}" に始点と終点が異なる tween が使われています。`,
          hint: "ループ終端で値が飛びます。keys で t=0 と t=1 を一致させるか周期式にしてください。",
        });
      }
    } else if (Array.isArray(val.keys) && val.keys.length >= 2) {
      const first = val.keys[0];
      const last = val.keys[val.keys.length - 1];
      if (Array.isArray(first) && Array.isArray(last) && first[0] === 0 && last[0] === 1) {
        if (JSON.stringify(first[1]) !== JSON.stringify(last[1])) {
          issues.push({
            code: "L_LOOP_NON_PERIODIC",
            severity: "warning",
            path,
            message: `loop: true のグラフで "${path}" の keys が t=0 と t=1 で一致していません。`,
            hint: "t=0 と t=1 の値を同じにするとシームレスなループになります。",
          });
        }
      }
    }
  }
}

function checkNodeLoopPeriodicity(
  nodeId: string,
  rawNode: JsonObject,
  issues: LintIssue[],
): void {
  const type = typeof rawNode.type === "string" ? rawNode.type : "";
  const def = NODE_MAP.get(type);
  if (!def) return;

  for (const [key, val] of Object.entries(rawNode)) {
    if (key === "type" || key === "comment" || key === "disabled" || PERIODIC_PARAMS.has(key)) continue;
    if (key in def.inputs) continue; // ノード配線（"in": "t" 等）は式ではない

    if (key === "layers" && Array.isArray(val)) {
      for (let li = 0; li < val.length; li++) {
        const entry = val[li];
        if (!isObj(entry)) continue;
        if (entry.offset !== undefined) checkExprValueLoopPeriodicity(entry.offset, `nodes.${nodeId}.layers[${li}].offset`, issues);
        if (entry.opacity !== undefined) checkExprValueLoopPeriodicity(entry.opacity, `nodes.${nodeId}.layers[${li}].opacity`, issues);
      }
      continue;
    }

    const pDef = def.params[key];
    if (!pDef || !EXPR_PARAM_KINDS.has(pDef.kind)) continue;
    if ("animatable" in pDef && pDef.animatable === false) continue;
    checkExprValueLoopPeriodicity(val, `nodes.${nodeId}.${key}`, issues);
  }
}

function sanitizePartName(raw: string, used: ReadonlySet<string>): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, "");
  let base = cleaned ? cleaned[0]!.toLowerCase() + cleaned.slice(1) : "subpx";
  if (!/^[a-z]/.test(base)) base = `part_${base}`;
  let name = `${base}Part`;
  for (let i = 2; used.has(name); i++) name = `${base}Part${i}`;
  return name;
}

/** 1 ノード（raw JSON）の直接上流ノード ID 一覧（named inputs + composite.layers + part.* inputs）を抽出する。 */
export function extractRawNodeDependencies(
  rawNode: JsonObject,
  allNodeIds: ReadonlySet<string>,
  rawParts?: JsonObject,
): string[] {
  const deps: string[] = [];
  const type = typeof rawNode.type === "string" ? rawNode.type : "";
  if (type.startsWith("part.")) {
    const partName = type.slice("part.".length);
    const partDef = rawParts && isObj(rawParts[partName]) ? (rawParts[partName] as JsonObject) : undefined;
    const partInputs = Array.isArray(partDef?.inputs)
      ? partDef.inputs.filter((x): x is string => typeof x === "string")
      : [];
    for (const key of partInputs) {
      const target = rawNode[key];
      if (typeof target === "string" && allNodeIds.has(target)) deps.push(target);
    }
    return deps;
  }

  const def = NODE_MAP.get(type);
  const inputKeys = def ? Object.keys(def.inputs) : [];
  for (const key of inputKeys) {
    const target = rawNode[key];
    if (typeof target === "string" && allNodeIds.has(target)) deps.push(target);
  }
  if (Array.isArray(rawNode.layers)) {
    for (const item of rawNode.layers) {
      if (typeof item === "string" && allNodeIds.has(item)) {
        deps.push(item);
      } else if (isObj(item) && typeof item.in === "string" && allNodeIds.has(item.in)) {
        deps.push(item.in);
      }
    }
  }
  return deps;
}

/** `parallax` / `slots` / `hitboxes` から直接参照されているトップレベルノード ID 集合。 */
function collectPinnedNodeRefs(root: JsonObject): Set<string> {
  const pinned = new Set<string>();
  if (Array.isArray(root.parallax)) {
    for (const item of root.parallax) {
      if (isObj(item) && typeof item.node === "string") pinned.add(item.node);
    }
  }
  if (isObj(root.slots)) {
    for (const val of Object.values(root.slots)) {
      if (typeof val === "string") pinned.add(val);
      else if (isObj(val) && typeof val.node === "string") pinned.add(val.node);
    }
  }
  if (isObj(root.hitboxes)) {
    for (const val of Object.values(root.hitboxes)) {
      if (isObj(val) && typeof val.node === "string") pinned.add(val.node);
    }
  }
  if (isObj(root.drawings)) {
    for (const partObj of Object.values(root.drawings)) {
      if (!isObj(partObj)) continue;
      for (const v of Object.values(partObj)) {
        if (typeof v === "string") pinned.add(v);
        else if (isObj(v) && typeof v.node === "string") pinned.add(v.node);
      }
    }
  }
  if (isObj(root.contacts)) {
    for (const val of Object.values(root.contacts)) {
      if (isObj(val)) {
        if (typeof val.node === "string") pinned.add(val.node);
        if (typeof val.composite === "string") pinned.add(val.composite);
      }
    }
  }
  if (isObj(root.transitions) && isObj(root.transitions.hubs)) {
    for (const val of Object.values(root.transitions.hubs)) {
      if (isObj(val) && typeof val.node === "string") pinned.add(val.node);
    }
  }
  return pinned;
}

/**
 * グラフのトップレベル nodes から、単一出口で `parts` へ安全に抽出できるまとまったサブグラフ候補（3〜10 ノード）を検出する。
 * `L_HIGH_NODE_COUNT` の提案および `pxgraph part extract --auto` で共有する。
 */
export function suggestPartClusters(
  rawNodes: JsonObject,
  rawParts: JsonObject = {},
  root?: JsonObject,
): PartClusterSuggestion[] {
  const nodeIds = Object.keys(rawNodes);
  const nodeIdSet = new Set(nodeIds);
  const typeOf = new Map<string, string>();
  const inputsOf = new Map<string, string[]>();
  const consumersOf = new Map<string, Set<string>>();
  const pinned = root ? collectPinnedNodeRefs(root) : new Set<string>();

  for (const id of nodeIds) consumersOf.set(id, new Set());
  for (const [id, raw] of Object.entries(rawNodes)) {
    if (!isObj(raw) || typeof raw.type !== "string") continue;
    typeOf.set(id, raw.type);
    const deps = extractRawNodeDependencies(raw, nodeIdSet, rawParts);
    inputsOf.set(id, deps);
    for (const dep of deps) consumersOf.get(dep)?.add(id);
  }

  const isExtractable = (id: string): boolean => {
    const t = typeOf.get(id);
    if (!t) return false;
    if (t.startsWith("output.") || t.startsWith("part.")) return false;
    if (pinned.has(id)) return false;
    return true;
  };

  const outputIds = nodeIds.filter((id) => typeOf.get(id)?.startsWith("output.") === true);
  const reachable = new Set<string>();
  if (outputIds.length > 0) {
    const stack = [...outputIds, ...pinned];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (reachable.has(cur)) continue;
      reachable.add(cur);
      for (const dep of inputsOf.get(cur) ?? []) stack.push(dep);
    }
  } else {
    for (const id of nodeIds) reachable.add(id);
  }
  const totalExtractable = nodeIds.filter((id) => reachable.has(id) && isExtractable(id)).length;

  const rawCandidates: { nodes: string[]; inputs: string[]; out: string; truncated: boolean }[] = [];
  for (const outId of nodeIds) {
    if (!reachable.has(outId) || !isExtractable(outId)) continue;
    const consumers = consumersOf.get(outId);
    if (!consumers || consumers.size === 0) continue;

    const cluster = new Set<string>([outId]);
    let truncated = false;
    let changed = true;
    while (changed) {
      changed = false;
      for (const cur of [...cluster]) {
        for (const dep of inputsOf.get(cur) ?? []) {
          if (cluster.has(dep) || !reachable.has(dep) || !isExtractable(dep)) continue;
          const depConsumers = consumersOf.get(dep);
          if (!depConsumers || depConsumers.size === 0) continue;
          const allInside = [...depConsumers].every((c) => cluster.has(c));
          if (allInside) {
            if (cluster.size >= 10) {
              truncated = true;
              continue;
            }
            cluster.add(dep);
            changed = true;
          }
        }
      }
    }
    if (cluster.size < 3) continue;
    if (totalExtractable <= 10 && cluster.size >= totalExtractable) continue;

    const externalOuts = [...cluster].filter((id) => [...(consumersOf.get(id) ?? [])].some((c) => !cluster.has(c)));
    if (externalOuts.length !== 1 || externalOuts[0] !== outId) continue;

    const extInputs: string[] = [];
    for (const id of cluster) {
      for (const dep of inputsOf.get(id) ?? []) {
        if (!cluster.has(dep) && !extInputs.includes(dep)) extInputs.push(dep);
      }
    }
    const orderedNodes = nodeIds.filter((id) => cluster.has(id));
    rawCandidates.push({ nodes: orderedNodes, inputs: extInputs, out: outId, truncated });
  }

  rawCandidates.sort(
    (a, b) =>
      Number(a.truncated) - Number(b.truncated) ||
      (a.inputs.length <= 1 ? 0 : 1) - (b.inputs.length <= 1 ? 0 : 1) ||
      a.inputs.length - b.inputs.length ||
      b.nodes.length - a.nodes.length ||
      cmpAscii(a.out, b.out),
  );

  const picked: PartClusterSuggestion[] = [];
  const usedNodes = new Set<string>();
  const usedPartNames = new Set<string>(Object.keys(rawParts));
  for (const cand of rawCandidates) {
    if (cand.nodes.some((id) => usedNodes.has(id))) continue;
    const name = sanitizePartName(cand.out, usedPartNames);
    usedPartNames.add(name);
    for (const id of cand.nodes) usedNodes.add(id);
    picked.push({ name, nodes: cand.nodes, inputs: cand.inputs, out: cand.out });
    if (picked.length >= 3) break;
  }
  return picked;
}

/** `.px.json` 本文を静的解析し、コンパイル検証・ループ周期性・パレット/パラメータ衛生・未使用要素・自動部品化候補を報告する。 */
export function lintGraphText(text: string, options?: CompileOptions): LintReport {
  const issues: LintIssue[] = [];
  const compiled = compileGraphText(text, options);
  for (const ci of compiled.issues) {
    issues.push({
      code: ci.code,
      severity: ci.severity === "error" ? "error" : "warning",
      path: ci.path,
      message: ci.message,
      ...(ci.hint ? { hint: ci.hint } : {}),
    });
  }

  const parsed = parseJson(text);
  const root = parsed.value;
  if (!isObj(root)) {
    const errors = issues.filter((i) => i.severity === "error").length;
    const warnings = issues.filter((i) => i.severity === "warning").length;
    const infos = issues.filter((i) => i.severity === "info").length;
    return { ok: errors === 0, errors, warnings, infos, issues };
  }

  const rawParams = isObj(root.params) ? root.params : {};
  const rawPalette = isObj(root.palette) ? root.palette : {};
  const rawNodes = isObj(root.nodes) ? root.nodes : {};
  const rawParts = isObj(root.parts) ? root.parts : {};
  const rawVariants = isObj(root.variants) ? root.variants : {};
  const rawVars = isObj(root.vars) ? root.vars : {};
  const isLoop = compiled.graph ? compiled.graph.canvas.loop : isObj(root.canvas) && root.canvas.loop === true;
  const hasExtends = root.extends !== undefined;
  const hasStyle = root.style !== undefined;

  // 1. params の min/max 欠落チェック（extends/style から継承された min/max は compiled.graph を参照して誤検出を防ぐ）
  let colorParamCount = 0;
  for (const [pName, rawP] of Object.entries(rawParams)) {
    if (rawP === null) continue; // extends の削除指定
    const mergedParam = compiled.graph?.params.get(pName);
    if (mergedParam) {
      if (mergedParam.type === "color") colorParamCount++;
      if ((mergedParam.type === "number" || mergedParam.type === "int") && (mergedParam.min === undefined || mergedParam.max === undefined)) {
        issues.push({
          code: "L_PARAM_NO_RANGE",
          severity: "info",
          path: `params.${pName}`,
          message: `数値パラメータ "$${pName}" に min または max が指定されていません。`,
          hint: "min / max を書くと GUI スライダー・--sweep・pxgraph evolve の探索品質が上がります。",
        });
      }
      continue;
    }
    if (typeof rawP === "string" && parseHexColor(rawP)) {
      colorParamCount++;
    } else if (isObj(rawP)) {
      if (rawP.type === "color") colorParamCount++;
      if ((rawP.type === "number" || rawP.type === "int") && (rawP.min === undefined || rawP.max === undefined)) {
        issues.push({
          code: "L_PARAM_NO_RANGE",
          severity: "info",
          path: `params.${pName}`,
          message: `数値パラメータ "$${pName}" に min または max が指定されていません。`,
          hint: "min / max を書くと GUI スライダー・--sweep・pxgraph evolve の探索品質が上がります。",
        });
      }
    } else if (typeof rawP === "number") {
      issues.push({
        code: "L_PARAM_NO_RANGE",
        severity: "info",
        path: `params.${pName}`,
        message: `省略記法の数値パラメータ "$${pName}" に min / max がありません。`,
        hint: "{ type, value, min, max, label } 形式にすると GUI スライダーや evolve で調整しやすくなります。",
      });
    }
  }
  if (compiled.graph) {
    for (const p of compiled.graph.params.values()) {
      if (p.type === "color" && !(p.name in rawParams)) colorParamCount++;
    }
  }

  // 2. 直書きカラー過多・ループ非周期式・disabled ノード残存チェック
  const hexLiterals = new Set<string>();
  const paletteCount = compiled.graph
    ? compiled.graph.palette.colors.size + compiled.graph.palette.ramps.size
    : Object.keys(rawPalette).length;
  if (isLoop) {
    for (const [vName, vVal] of Object.entries(rawVars)) {
      if (vVal !== null) checkExprValueLoopPeriodicity(vVal, `vars.${vName}`, issues);
    }
  }
  for (const [id, rawNode] of Object.entries(rawNodes)) {
    if (!isObj(rawNode)) continue;
    const type = typeof rawNode.type === "string" ? rawNode.type : "";
    if (!type.startsWith("output.")) {
      collectHexLiterals(rawNode, hexLiterals);
      if (isLoop) {
        checkNodeLoopPeriodicity(id, rawNode, issues);
      }
      if (rawNode.disabled === true) {
        issues.push({
          code: "L_DISABLED_NODE",
          severity: "info",
          path: `nodes.${id}.disabled`,
          message: `ノード "${id}" が disabled: true（バイパス状態）のまま残っています。`,
          hint: "検証が終わったら disabled を外すか、不要なら削除してください。",
        });
      }
    }
  }

  // Phase 39: 全面不透明塗りの pattern.noise が下層レイヤーを覆い隠すミスを解決済みグラフで正確に検出
  // （extends 継承・parts 展開・式評価による visible/offset/opacity/threshold・color 透過・dither 条件を正確に反映）
  if (compiled.graph) {
    detectOccludedNoiseLayers(compiled.graph, issues);
  }
  if (paletteCount === 0 && colorParamCount === 0 && hexLiterals.size >= 3) {
    issues.push({
      code: "L_HARDCODED_COLORS",
      severity: "info",
      path: "palette",
      message: `palette / color param が無いまま、直書きの色リテラルが ${hexLiterals.size} 色あります。`,
      hint: "主要色とランプをトップレベル palette（@名前）または params（$名前）へ集約すると色替えや統一が楽になります。",
    });
  }

  // 3. 空バリアント・未定義 param を指すバリアント（extends の null 削除指定はスキップ）
  for (const [vName, rawV] of Object.entries(rawVariants)) {
    if (rawV === null && hasExtends) continue;
    if (!isObj(rawV) || Object.keys(rawV).length === 0) {
      issues.push({
        code: "L_EMPTY_VARIANT",
        severity: "warning",
        path: `variants.${vName}`,
        message: `バリアント "${vName}" に上書き項目が 1 つもありません。`,
        hint: "不要な空バリアントを削除するか、params 上書き項目を定義してください。",
      });
      continue;
    }
    if (!hasExtends && !hasStyle) {
      for (const key of Object.keys(rawV)) {
        if (!(key in rawParams) && !issues.some((i) => i.path === `variants.${vName}.${key}`)) {
          issues.push({
            code: "L_UNKNOWN_VARIANT_PARAM",
            severity: "warning",
            path: `variants.${vName}.${key}`,
            message: `バリアント "${vName}" が未定義のパラメータ "${key}" を指定しています。`,
          });
        }
      }
    }
  }

  // 4. 展開ノード過多（保守性ヒント + 自動パーツ化提案）
  const topLevelCount = Object.keys(rawNodes).length;
  if (compiled.graph && (compiled.graph.order.length > 24 || topLevelCount > 24)) {
    const clusters = suggestPartClusters(rawNodes, rawParts, root);
    const hint =
      clusters.length > 0
        ? `自動パーツ化候補: ${clusters[0]!.nodes.join(",")}（${clusters[0]!.nodes.length} ノード → \`pxgraph part extract <file> ${clusters[0]!.name} --nodes ${clusters[0]!.nodes.join(",")} --write\` または \`--auto --write\`）。`
        : "繰り返しパターンや仕上げ処理を `parts`（共通部品）へまとめると見通しが良くなります。";
    issues.push({
      code: "L_HIGH_NODE_COUNT",
      severity: "info",
      path: "nodes",
      message: `到達ノード数が ${compiled.graph.order.length} 個（トップレベル ${topLevelCount} 個）あります。`,
      hint,
    });
  }

  const ignoreSet = new Set<string>(compiled.graph?.lintIgnore ?? []);
  if (ignoreSet.size === 0 && Array.isArray(root.lintIgnore)) {
    for (const item of root.lintIgnore) {
      if (typeof item === "string" && !item.startsWith("E_")) ignoreSet.add(item.trim());
    }
  }
  const finalIssues =
    ignoreSet.size > 0
      ? issues.filter((i) => i.severity === "error" || !ignoreSet.has(i.code))
      : issues;

  const errors = finalIssues.filter((i) => i.severity === "error").length;
  const warnings = finalIssues.filter((i) => i.severity === "warning").length;
  const infos = finalIssues.filter((i) => i.severity === "info").length;
  return { ok: errors === 0, errors, warnings, infos, issues: finalIssues };
}

/** 解決済みグラフ（extends 継承・parts 展開・式評価後）から全面不透明 pattern.noise による下層遮蔽を検出する。 */
function detectOccludedNoiseLayers(graph: CompiledGraph, issues: LintIssue[]): void {
  const paramMap = new Map<string, number | boolean | readonly [number, number] | Rgba>();
  for (const [k, def] of graph.params) {
    paramMap.set(k, def.value);
  }
  const frameCount = Math.max(1, Math.min(32, graph.canvas.frames));
  const frameCtxs: EvalContext[] = [];
  for (let f = 0; f < frameCount; f++) {
    const t = graph.canvas.frames <= 1 ? 0 : graph.canvas.loop ? f / graph.canvas.frames : f / (graph.canvas.frames - 1);
    const vars = new Map<string, number>();
    const ctx: EvalContext = {
      t,
      frame: f,
      frames: graph.canvas.frames,
      w: graph.canvas.width,
      h: graph.canvas.height,
      params: paramMap,
      vars,
      palette: graph.palette,
    };
    for (const [vName, vDef] of graph.vars) {
      vars.set(vName, vDef.eval(ctx));
    }
    frameCtxs.push(ctx);
  }

  for (const node of graph.nodes.values()) {
    if (node.type !== "composite.layers" || node.disabled || !node.layers || node.layers.length < 2) continue;
    for (let li = 1; li < node.layers.length; li++) {
      const layer = node.layers[li]!;
      if (layer.mode !== "normal") continue;
      const srcNode = graph.nodes.get(layer.in);
      if (!srcNode || srcNode.type !== "pattern.noise" || srcNode.disabled) continue;
      if (srcNode.inputs.has("mask")) continue;

      const modeFn = srcNode.params.get("mode");
      const thresholdFn = srcNode.params.get("threshold");
      const rampFn = srcNode.params.get("ramp");
      const colorFn = srcNode.params.get("color");

      let visibleWithLowerCount = 0;
      let occludingCount = 0;

      for (const ctx of frameCtxs) {
        if (!layer.visible(ctx)) continue;
        // 下層（0..li-1）に 1 つでも可視かつ非 disabled なレイヤーがあるフレームのみ対象
        let hasVisibleLower = false;
        for (let bi = 0; bi < li; bi++) {
          const below = node.layers[bi]!;
          if (!below.visible(ctx)) continue;
          const bNode = graph.nodes.get(below.in);
          if (bNode && !bNode.disabled) {
            hasVisibleLower = true;
            break;
          }
        }
        if (!hasVisibleLower) continue;
        visibleWithLowerCount++;

        const [ox, oy] = layer.offset(ctx);
        if (Math.round(ox) !== 0 || Math.round(oy) !== 0) continue;
        if (layer.angle && Math.abs(layer.angle(ctx)) > 1e-6) continue;

        // composite/layers.ts と完全一致: opacity >= 0.999 では dither が無視され全面上書きになる
        const effOp = layer.opacity ? Math.max(0, Math.min(1, layer.opacity(ctx))) : 1;
        if (effOp < 0.999) continue;

        const nMode = modeFn ? String(modeFn(ctx)) : "value";
        if (nMode !== "value") continue;
        const nThreshold = thresholdFn ? Number(thresholdFn(ctx)) : 0;
        if (nThreshold > 0) continue;

        const rampRes = rampFn ? (rampFn(ctx) as { ramp: { colors: readonly Rgba[] } | null } | null) : null;
        if (rampRes && rampRes.ramp) {
          if (rampRes.ramp.colors.some((c) => c[3] < 255)) continue;
        } else {
          const col = colorFn ? (colorFn(ctx) as Rgba | null) : ([255, 255, 255, 255] as Rgba);
          if (!col || col[3] < 255) continue;
        }

        occludingCount++;
      }

      if (visibleWithLowerCount > 0 && occludingCount === visibleWithLowerCount) {
        issues.push({
          code: "L_LAYER_OCCLUDED",
          severity: "warning",
          path: `nodes.${node.id}.layers[${li}]`,
          message: `pattern.noise ノード "${layer.in}"（mode="value", threshold=0, mask 未接続）はキャンバス全面を不透明で塗るため、下層レイヤーが完全に覆い隠されます。`,
          hint: `下層を残すには "${layer.in}" に threshold > 0 / mask を設定するか、layers[${li}] で mode: "overlay" / "softLight" / "clip" や opacity < 1 を指定してください。`,
        });
      }
    }
  }
}
