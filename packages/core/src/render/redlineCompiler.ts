// E1: 出自逆追跡・多層赤入れコンパイラ（Provenance-Traced Multi-Layer Redline Compiler）。
// 反事実バイパス（pixel.patch ON/OFF）で 3 層（tone / silhouette / surfaceGrammar）へ責任帰属し、
// 実シミュレーション検証済みの提案・境界 6 サンプル・自己整合 goldenPins を決定論生成する。

import { resolveRedlineColorRef } from "../graph/compile/redline";
import { rgbToOklch } from "../graph/color";
import type {
  CompiledRedlineCorrection,
  RawRedlineActionSpec,
  RawRedlineCorrectionSpec,
  RawRedlineGoldenPin,
  RedlineBlameLayer,
  RedlineBoundarySample,
  RedlineCurvature,
  RedlineNormalDir,
  RedlineProposal,
} from "../graph/redline-types";
import { ID_TO_SHADE_MATERIAL, PROVENANCE_CODE, type ShadeMaterial } from "../graph/surface-types";
import type { CompiledGraph, Rgba } from "../graph/types";
import { PixelBuffer } from "./buffer";
import { renderGraph } from "./engine";
import { applyRedlineCorrections, classifyCurvature, matchRulePixel, quantizeNormalDir } from "./redlineApply";
import { computePartBBoxes } from "./surfaceResolveHelpers";

export interface RedlineDiffPixel {
  readonly frame: number;
  readonly x: number;
  readonly y: number;
  readonly layer: RedlineBlameLayer;
  readonly part: string;
  readonly material?: ShadeMaterial;
  readonly provenance: number;
  readonly normalDir: RedlineNormalDir;
  readonly curvature: RedlineCurvature;
  readonly relPos: readonly [number, number];
  readonly beforeRgba: Rgba;
  readonly afterRgba: Rgba;
  readonly rampDelta?: number;
}

export interface RedlineAnalysisResult {
  readonly patchNodeIds: readonly string[];
  readonly totalDiffPixels: number;
  readonly layerCounts: Readonly<Record<RedlineBlameLayer, number>>;
  readonly diffPixels: readonly RedlineDiffPixel[];
  readonly proposals: readonly RedlineProposal[];
  readonly blameMapFrame0: PixelBuffer;
  readonly beforeFrame0: PixelBuffer;
  readonly afterFrame0: PixelBuffer;
}

function rgbaToHex(c: Rgba): string {
  if (c[3] === 0) return "transparent";
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return c[3] === 255 ? `#${h(c[0])}${h(c[1])}${h(c[2])}` : `#${h(c[0])}${h(c[1])}${h(c[2])}${h(c[3])}`;
}

function sameRgba(a: Rgba, b: Rgba): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function fnv1a32(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function fingerprintRule(rule: Omit<RawRedlineCorrectionSpec, "id" | "goldenPins">): string {
  return fnv1a32(JSON.stringify(rule)).toString(16).padStart(8, "0");
}

function makeGoldenPin(d: RedlineDiffPixel, graph: CompiledGraph): RawRedlineGoldenPin {
  return {
    ...(graph.assetId ? { asset: graph.assetId } : {}),
    ...(graph.activeClip ? { clip: graph.activeClip } : {}),
    ...(graph.activeDirection ? { direction: graph.activeDirection } : {}),
    ...(graph.activeVariant ? { variant: graph.activeVariant } : {}),
    ...(graph.activeLocale ? { locale: graph.activeLocale } : {}),
    frame: d.frame,
    x: d.x,
    y: d.y,
    expected: rgbaToHex(d.afterRgba),
  };
}

function classifyDiffPixel(
  base: PixelBuffer,
  edited: PixelBuffer,
  frame: number,
  x: number,
  y: number,
  graph: CompiledGraph,
  bboxes: ReadonlyMap<number, { minX: number; minY: number; maxX: number; maxY: number }>,
  pidToName: ReadonlyMap<number, string>,
): RedlineDiffPixel {
  const idx = y * base.width + x;
  const p4 = idx * 4;
  const beforeRgba: Rgba = [base.rgba[p4]!, base.rgba[p4 + 1]!, base.rgba[p4 + 2]!, base.rgba[p4 + 3]!];
  const afterRgba: Rgba = [edited.rgba[p4]!, edited.rgba[p4 + 1]!, edited.rgba[p4 + 2]!, edited.rgba[p4 + 3]!];
  const pid = base.partId ? base.partId[idx]! : 0;
  const part = pidToName.get(pid) ?? "";
  const bb = bboxes.get(pid);
  const relPos: readonly [number, number] = bb ? [x - bb.minX, y - bb.minY] : [x, y];
  const mid = base.materialId ? base.materialId[idx]! : 0;
  const material = ID_TO_SHADE_MATERIAL[mid];
  const provenance = base.provenance ? base.provenance[idx]! : PROVENANCE_CODE.BASE;
  const normalDir = quantizeNormalDir(base, x, y);
  const curvature = classifyCurvature(base, x, y);

  let layer: RedlineBlameLayer;
  if ((beforeRgba[3] === 0) !== (afterRgba[3] === 0)) {
    layer = "silhouette";
  } else if (
    provenance === PROVENANCE_CODE.CLUSTER_MERGED ||
    provenance === PROVENANCE_CODE.JAGGY_FIXED ||
    provenance === PROVENANCE_CODE.SELOUT ||
    provenance === PROVENANCE_CODE.INNER_LINE ||
    provenance === PROVENANCE_CODE.GAP_PRESERVED ||
    provenance === PROVENANCE_CODE.ACCEPTABLE_SHAPE ||
    provenance === PROVENANCE_CODE.TEMPORAL_HOLD ||
    provenance === PROVENANCE_CODE.STYLE_BREAKUP
  ) {
    layer = "surfaceGrammar";
  } else {
    layer = "tone";
  }

  let rampDelta: number | undefined;
  if (layer === "tone" && beforeRgba[3] > 0 && afterRgba[3] > 0) {
    const rid = base.rampId[idx]!;
    const ramp = rid > 0 ? graph.palette.rampsById.find((r) => r.id === rid) : undefined;
    if (ramp) {
      let bi = -1;
      let ai = -1;
      for (let i = 0; i < ramp.colors.length; i++) {
        const rc = ramp.colors[i]!;
        if (rc[0] === beforeRgba[0] && rc[1] === beforeRgba[1] && rc[2] === beforeRgba[2]) bi = i;
        if (rc[0] === afterRgba[0] && rc[1] === afterRgba[1] && rc[2] === afterRgba[2]) ai = i;
      }
      if (bi >= 0 && ai >= 0 && bi !== ai) rampDelta = ai - bi;
    } else if (graph.palette.colors.size === 0 && graph.palette.ramps.size === 0) {
      const [bl] = rgbToOklch(beforeRgba[0], beforeRgba[1], beforeRgba[2]);
      const [al] = rgbToOklch(afterRgba[0], afterRgba[1], afterRgba[2]);
      if (Math.abs(al - bl) > 0.04) rampDelta = al > bl ? 1 : -1;
    }
  }

  return {
    frame,
    x,
    y,
    layer,
    part,
    ...(material ? { material } : {}),
    provenance,
    normalDir,
    curvature,
    relPos,
    beforeRgba,
    afterRgba,
    ...(rampDelta !== undefined ? { rampDelta } : {}),
  };
}

function compileCandidateRule(rule: RawRedlineCorrectionSpec, graph: CompiledGraph): CompiledRedlineCorrection | null {
  if (rule.action.kind === "setColor" || rule.action.kind === "fill") {
    const rc = resolveRedlineColorRef(rule.action.color, graph.palette);
    if (!rc || rc.color[3] !== 255) return null;
    return {
      id: rule.id,
      scope: rule.scope,
      source: "graph",
      match: rule.match,
      action: { kind: rule.action.kind, color: rc.color, rampId: rc.rampId, rampStep: rc.rampStep, colorSpec: rule.action.color },
      goldenPins: [],
    };
  }
  return {
    id: rule.id,
    scope: rule.scope,
    source: "graph",
    match: rule.match,
    action: rule.action,
    goldenPins: [],
  };
}

/** 候補規則を実際にシミュレート適用し、真に一致する決定境界サンプル最大 6 例と再現済み差分画素集合を返す。 */
function simulateAndExtractSamples(
  baseFrames: readonly PixelBuffer[],
  diffs: readonly RedlineDiffPixel[],
  rule: RawRedlineCorrectionSpec,
  graph: CompiledGraph,
): { samples: RedlineBoundarySample[]; reproducedDiffs: RedlineDiffPixel[] } {
  const compiled = compileCandidateRule(rule, graph);
  if (!compiled) return { samples: [], reproducedDiffs: [] };
  const simGraph: CompiledGraph = { ...graph, redlines: { maxRules: 200, corrections: [compiled] } };
  const simRes = applyRedlineCorrections(baseFrames, simGraph);
  const simFrames = simRes.frames;

  const reproducedDiffs: RedlineDiffPixel[] = [];
  for (const d of diffs) {
    const sf = simFrames[d.frame];
    if (!sf) continue;
    const p4 = (d.y * sf.width + d.x) * 4;
    const got: Rgba = [sf.rgba[p4]!, sf.rgba[p4 + 1]!, sf.rgba[p4 + 2]!, sf.rgba[p4 + 3]!];
    if (sameRgba(got, d.afterRgba)) reproducedDiffs.push(d);
  }

  interface Cand {
    frame: number;
    x: number;
    y: number;
    relPos: readonly [number, number];
    part: string;
    material: string;
    normalDir: RedlineNormalDir;
    curvature: RedlineCurvature;
    beforeRgba: Rgba;
    afterRgba: Rgba;
    bucket: string;
  }
  const cands: Cand[] = [];
  for (let fi = 0; fi < baseFrames.length; fi++) {
    const base = baseFrames[fi]!;
    const sim = simFrames[fi]!;
    const bboxes = computePartBBoxes(base);
    const pidToName = base.partNames ?? new Map<number, string>();
    const w = base.width;
    const h = base.height;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        const isOp = base.rgba[p4 + 3]! > 0;
        if (rule.action.kind === "fill" ? isOp : !isOp) continue;
        const pid = base.partId ? base.partId[idx]! : 0;
        const part = pidToName.get(pid) ?? "";
        const bb = bboxes.get(pid);
        const relX = bb ? x - bb.minX : x;
        const relY = bb ? y - bb.minY : y;
        const mid = base.materialId ? base.materialId[idx]! : 0;
        const mat = ID_TO_SHADE_MATERIAL[mid];
        if (!matchRulePixel(rule.match, base, fi, x, y, part, relX, relY, mat, graph, pidToName)) continue;
        const beforeRgba: Rgba = [base.rgba[p4]!, base.rgba[p4 + 1]!, base.rgba[p4 + 2]!, base.rgba[p4 + 3]!];
        const afterRgba: Rgba = [sim.rgba[p4]!, sim.rgba[p4 + 1]!, sim.rgba[p4 + 2]!, sim.rgba[p4 + 3]!];
        const nDir = quantizeNormalDir(base, x, y);
        const curv = classifyCurvature(base, x, y);
        cands.push({
          frame: fi,
          x,
          y,
          relPos: [relX, relY],
          part,
          material: mat ?? "none",
          normalDir: nDir,
          curvature: curv,
          beforeRgba,
          afterRgba,
          bucket: `${part || "root"}|${mat ?? "none"}|${nDir}|${curv}|f${fi}`,
        });
      }
    }
  }
  cands.sort((a, b) => a.frame - b.frame || a.y - b.y || a.x - b.x);
  const picked: Cand[] = [];
  const usedBuckets = new Set<string>();
  const usedFrames = new Set<number>();
  for (const c of cands) {
    if (picked.length >= 6) break;
    if (!usedBuckets.has(c.bucket) || !usedFrames.has(c.frame)) {
      picked.push(c);
      usedBuckets.add(c.bucket);
      usedFrames.add(c.frame);
    }
  }
  for (const c of cands) {
    if (picked.length >= 6) break;
    if (!picked.includes(c)) picked.push(c);
  }
  const samples: RedlineBoundarySample[] = picked.map((c, idx) => ({
    index: idx + 1,
    sampleId: `f${c.frame}_${c.x}_${c.y}`,
    frame: c.frame,
    x: c.x,
    y: c.y,
    relPos: c.relPos,
    part: c.part,
    material: c.material,
    normalDir: c.normalDir,
    curvature: c.curvature,
    reason: `${c.part || "root"}/${c.material} (${c.normalDir}, ${c.curvature}, frame ${c.frame})`,
    beforeRgba: c.beforeRgba,
    afterRgba: c.afterRgba,
  }));
  return { samples, reproducedDiffs };
}

function renderBlameMap(base0: PixelBuffer, diffs: readonly RedlineDiffPixel[]): PixelBuffer {
  const out = new PixelBuffer(base0.width, base0.height);
  for (let i = 0; i < base0.width * base0.height; i++) {
    const p4 = i * 4;
    if (base0.rgba[p4 + 3]! > 0) {
      const l = Math.round(0.299 * base0.rgba[p4]! + 0.587 * base0.rgba[p4 + 1]! + 0.114 * base0.rgba[p4 + 2]!);
      const dim = Math.max(24, Math.round(l * 0.45));
      out.rgba[p4] = dim;
      out.rgba[p4 + 1] = dim;
      out.rgba[p4 + 2] = dim;
      out.rgba[p4 + 3] = 255;
    }
  }
  for (const d of diffs) {
    if (d.frame !== 0) continue;
    const p4 = (d.y * base0.width + d.x) * 4;
    const col: Rgba =
      d.layer === "tone" ? [80, 170, 255, 255] : d.layer === "silhouette" ? [255, 84, 96, 255] : [255, 224, 72, 255];
    out.rgba[p4] = col[0];
    out.rgba[p4 + 1] = col[1];
    out.rgba[p4 + 2] = col[2];
    out.rgba[p4 + 3] = 255;
  }
  return out;
}

/** ベースフレーム列と編集後フレーム列の差分を 3 層へ帰属し、実シミュレーション検証済みの提案と境界 6 例を生成する。 */
export function analyzeRedlineFrames(
  baseFrames: readonly PixelBuffer[],
  editedFrames: readonly PixelBuffer[],
  graph: CompiledGraph,
  patchNodeIds: readonly string[],
): RedlineAnalysisResult {
  const diffPixels: RedlineDiffPixel[] = [];
  const layerCounts: Record<RedlineBlameLayer, number> = { tone: 0, silhouette: 0, surfaceGrammar: 0 };
  const frameCount = Math.min(baseFrames.length, editedFrames.length);

  for (let fi = 0; fi < frameCount; fi++) {
    const base = baseFrames[fi]!;
    const edited = editedFrames[fi]!;
    if (base.width !== edited.width || base.height !== edited.height) continue;
    const bboxes = computePartBBoxes(base);
    const pidToName = base.partNames ?? new Map<number, string>();
    for (let y = 0; y < base.height; y++) {
      for (let x = 0; x < base.width; x++) {
        const p4 = (y * base.width + x) * 4;
        if (
          base.rgba[p4] === edited.rgba[p4] &&
          base.rgba[p4 + 1] === edited.rgba[p4 + 1] &&
          base.rgba[p4 + 2] === edited.rgba[p4 + 2] &&
          base.rgba[p4 + 3] === edited.rgba[p4 + 3]
        ) {
          continue;
        }
        const dp = classifyDiffPixel(base, edited, fi, x, y, graph, bboxes, pidToName);
        layerCounts[dp.layer]++;
        diffPixels.push(dp);
      }
    }
  }

  const proposals: RedlineProposal[] = [];

  // 1. tone 層提案（上流優先: resolveGrammar → 単一パス規則）
  const toneDiffs = diffPixels.filter((d) => d.layer === "tone");
  if (toneDiffs.length > 0) {
    const rep = toneDiffs[0]!;
    const matchedTone = toneDiffs.filter(
      (d) => d.part === rep.part && d.normalDir === rep.normalDir && d.curvature === rep.curvature && (!rep.material || d.material === rep.material),
    );
    const withDelta = matchedTone.filter((d) => d.rampDelta !== undefined && d.rampDelta !== 0);
    const avgRaw = withDelta.length > 0 ? withDelta.reduce((s, d) => s + (d.rampDelta ?? 0), 0) / withDelta.length : 0;
    const exactDelta = withDelta.length > 0 ? Math.max(-8, Math.min(8, Math.round(avgRaw) || (avgRaw > 0 ? 1 : -1))) : 1;
    const uniformDelta = withDelta.length > 0 && withDelta.every((d) => d.rampDelta === exactDelta);
    const resolvedAction: RawRedlineActionSpec = uniformDelta
      ? { kind: "rampShift", delta: exactDelta }
      : { kind: "setColor", color: rgbaToHex(rep.afterRgba) };
    const partTag = rep.part || "unnamed";

    const baseMatch = {
      ...(rep.part ? { part: rep.part } : {}),
      ...(rep.material ? { material: rep.material } : {}),
      normalDir: rep.normalDir,
      curvature: rep.curvature,
    };

    const tryTone = (
      propId: string,
      priority: number,
      targetKind: "resolveGrammar" | "correction",
      summary: string,
      suggestedGrammar?: Readonly<Record<string, string | number | boolean>>,
    ) => {
      const fp = fingerprintRule({ scope: "asset-part", match: baseMatch, action: resolvedAction });
      const ruleId = `redline_tone_${partTag}_${fp}`;
      let draft: RawRedlineCorrectionSpec = { id: ruleId, scope: "asset-part", match: baseMatch, action: resolvedAction };
      let sim = simulateAndExtractSamples(baseFrames, matchedTone, draft, graph);
      if (sim.reproducedDiffs.length === 0 && resolvedAction.kind === "rampShift") {
        // rampShift が再現不能な色替えなら setColor へ安全フォールバック
        const fallbackAct: RawRedlineActionSpec = { kind: "setColor", color: rgbaToHex(rep.afterRgba) };
        const fp2 = fingerprintRule({ scope: "asset-part", match: baseMatch, action: fallbackAct });
        draft = { id: `redline_tone_${partTag}_${fp2}`, scope: "asset-part", match: baseMatch, action: fallbackAct };
        sim = simulateAndExtractSamples(baseFrames, matchedTone, draft, graph);
      }
      const pins = (sim.reproducedDiffs.length > 0 ? sim.reproducedDiffs : [rep])
        .slice(0, 4)
        .map((d) => makeGoldenPin(d, graph));
      const finalRule: RawRedlineCorrectionSpec = { ...draft, goldenPins: pins };
      proposals.push({
        id: propId,
        fingerprint: fingerprintRule({ scope: finalRule.scope, match: finalRule.match, action: finalRule.action }),
        layer: "tone",
        priority,
        targetKind,
        summary,
        affectedPixels: sim.reproducedDiffs.length || matchedTone.length,
        coveredPixels: sim.reproducedDiffs.map((d) => [d.frame, d.x, d.y] as const),
        ...(suggestedGrammar ? { suggestedGrammar } : {}),
        suggestedRule: finalRule,
        boundarySamples: sim.samples,
      });
    };

    if (rep.material) {
      tryTone(
        "prop_tone_grammar",
        1,
        "resolveGrammar",
        `上流優先: 材質 "${rep.material}" の resolveGrammar（darkReserveRatio / pixel.shade 光量）を調整して ${matchedTone.length}px の階調差を解消`,
        { material: rep.material, rampDelta: exactDelta },
      );
    }
    tryTone(
      "prop_tone_rule",
      2,
      "correction",
      `部位 "${rep.part || "root"}"（${rep.normalDir} / ${rep.curvature}）へ単一パス赤入れ規則 (${resolvedAction.kind}) を適用（${matchedTone.length}px）`,
    );
  }

  // 2. silhouette 層提案（1 画素単位で自己整合ピンを保証）
  const silDiffs = diffPixels.filter((d) => d.layer === "silhouette");
  if (silDiffs.length > 0) {
    const rep = silDiffs[0]!;
    const isErase = rep.afterRgba[3] === 0;
    const silMatch = {
      frame: rep.frame,
      ...(rep.part ? { part: rep.part } : {}),
      relPos: rep.relPos,
    };
    const silAction: RawRedlineActionSpec = isErase ? { kind: "erase" } : { kind: "fill", color: rgbaToHex(rep.afterRgba) };
    const fp = fingerprintRule({ scope: "frame-pin", match: silMatch, action: silAction });
    const draft: RawRedlineCorrectionSpec = {
      id: `redline_sil_${rep.part || "unnamed"}_${isErase ? "carve" : "fill"}_${fp}`,
      scope: "frame-pin",
      match: silMatch,
      action: silAction,
    };
    const sim = simulateAndExtractSamples(baseFrames, silDiffs, draft, graph);
    const pins = (sim.reproducedDiffs.length > 0 ? sim.reproducedDiffs : [rep])
      .slice(0, 4)
      .map((d) => makeGoldenPin(d, graph));
    proposals.push({
      id: "prop_silhouette_rule",
      fingerprint: fp,
      layer: "silhouette",
      priority: 1,
      targetKind: isErase ? "shapeRule" : "correction",
      summary: `シルエット境界 ${sim.reproducedDiffs.length || 1}px の${isErase ? "削り（sharpPoint / openGap 候補）" : "描き足し（fill 補正）"}を構造化`,
      affectedPixels: sim.reproducedDiffs.length || 1,
      coveredPixels: sim.reproducedDiffs.map((d) => [d.frame, d.x, d.y] as const),
      suggestedRule: { ...draft, goldenPins: pins },
      boundarySamples: sim.samples,
    });
  }

  // 3. surfaceGrammar 層提案
  const gramDiffs = diffPixels.filter((d) => d.layer === "surfaceGrammar");
  if (gramDiffs.length > 0) {
    const rep = gramDiffs[0]!;
    const sgMatch = {
      ...(rep.part ? { part: rep.part } : {}),
      provenanceIn: [rep.provenance as never],
    };
    const sgAction: RawRedlineActionSpec = { kind: "setColor", color: rgbaToHex(rep.afterRgba) };
    const fp = fingerprintRule({ scope: "asset-part", match: sgMatch, action: sgAction });
    const draft: RawRedlineCorrectionSpec = {
      id: `redline_grammar_${rep.part || "unnamed"}_${rep.provenance}_${fp}`,
      scope: "asset-part",
      match: sgMatch,
      action: sgAction,
    };
    const sim = simulateAndExtractSamples(baseFrames, gramDiffs, draft, graph);
    const pins = (sim.reproducedDiffs.length > 0 ? sim.reproducedDiffs : [rep])
      .slice(0, 4)
      .map((d) => makeGoldenPin(d, graph));
    proposals.push({
      id: "prop_surface_grammar",
      fingerprint: fp,
      layer: "surfaceGrammar",
      priority: 1,
      targetKind: "resolveGrammar",
      summary: `表面解決由来画素 ${sim.reproducedDiffs.length || 1}px の変更を resolveGrammar / 単一パス規則へ昇格`,
      affectedPixels: sim.reproducedDiffs.length || 1,
      coveredPixels: sim.reproducedDiffs.map((d) => [d.frame, d.x, d.y] as const),
      suggestedRule: { ...draft, goldenPins: pins },
      boundarySamples: sim.samples,
    });
  }

  proposals.sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const base0 = baseFrames[0] ?? new PixelBuffer(graph.canvas.width, graph.canvas.height);
  const after0 = editedFrames[0] ?? base0;
  return {
    patchNodeIds,
    totalDiffPixels: diffPixels.length,
    layerCounts,
    diffPixels,
    proposals,
    blameMapFrame0: renderBlameMap(base0, diffPixels),
    beforeFrame0: base0,
    afterFrame0: after0,
  };
}

/** グラフ内の全 `pixel.patch` ノードを反事実バイパスして 3 層責任帰属解析を実行する（pre-look / pre-redlines 空間）。 */
export function analyzeRedlineGraph(
  graph: CompiledGraph,
  targetPatchIds?: readonly string[],
): RedlineAnalysisResult {
  const patchIds =
    targetPatchIds && targetPatchIds.length > 0
      ? [...targetPatchIds]
      : [...graph.nodes.values()].filter((n) => !n.disabled && n.type === "pixel.patch").map((n) => n.id);

  const baseRes = renderGraph(graph, undefined, {
    bypassNodeIds: new Set(patchIds),
    forceRecordSurface: true,
    skipPoseImpact: true,
    skipLook: true,
    skipRedlines: true,
  });
  const editedRes = renderGraph(graph, undefined, {
    forceRecordSurface: true,
    skipPoseImpact: true,
    skipLook: true,
    skipRedlines: true,
  });

  return analyzeRedlineFrames(baseRes.frames, editedRes.frames, graph, patchIds);
}

/** 人間レビューで却下されたサンプル番号（1 始まり）をパート相対座標で `match.exclude` 反例へ追記する。 */
export function refineProposalWithRejections(
  proposal: RedlineProposal,
  rejectedIndices: readonly number[],
): RawRedlineCorrectionSpec | undefined {
  if (!proposal.suggestedRule) return undefined;
  const rejectSet = new Set(rejectedIndices);
  const excludes = [...(proposal.suggestedRule.match.exclude ?? [])];
  const rejectedCoords = new Set<string>();
  for (const sample of proposal.boundarySamples) {
    if (!rejectSet.has(sample.index)) continue;
    rejectedCoords.add(`${sample.frame}:${sample.x}:${sample.y}`);
    excludes.push({
      frame: sample.frame,
      ...(sample.part ? { part: sample.part } : {}),
      relPos: [sample.relPos[0], sample.relPos[1]],
    });
  }
  const keptPins = (proposal.suggestedRule.goldenPins ?? []).filter(
    (p) => !rejectedCoords.has(`${p.frame}:${p.x}:${p.y}`),
  );
  return {
    ...proposal.suggestedRule,
    match: {
      ...proposal.suggestedRule.match,
      ...(excludes.length > 0 ? { exclude: excludes } : {}),
    },
    ...(keptPins.length > 0 ? { goldenPins: keptPins } : { goldenPins: [] }),
  };
}
