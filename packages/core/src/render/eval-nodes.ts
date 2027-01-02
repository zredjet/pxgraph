// グラフノード列のフレーム単位／シーケンス単位評価と実行コンテキスト生成。
// engine.ts の肥大化を防ぎつつ、executeSequence・temporal 判定・R1 表面記録・R3 アクションリグの
// 実行オーケストレーションを単一実装で共有する（renderGraph / renderFrameAllNodes 両対応）。

import type { CompiledDialogueBeat } from "../graph/dialogue-types";
import type {
  CompiledGraph,
  CompiledNode,
  DecodedImage,
  EvalContext,
  Issue,
  Point2D,
  Rgba,
  Vec2,
} from "../graph/types";
import type {
  NodeExecContext,
  ResolvedLayerEntry,
  ResolvedPixelPatch,
  ResolvedRampValue,
  ResolvedSdfShape,
  ResolvedVoxelShape,
} from "../nodes/define";
import { NODE_MAP } from "../nodes/registry";
import { resolveActionRigLayers } from "./actionRigExec";
import { PixelBuffer } from "./buffer";

export interface NodeAuditCollector {
  proxyAudits: unknown[];
  fractureAudits: unknown[];
  dialogueAudits: unknown[];
}

export function makeNodeExecContext(
  node: CompiledNode,
  graph: CompiledGraph,
  evalCtx: EvalContext,
  frameIndex: number,
  allNodeFrames: ReadonlyMap<string, readonly PixelBuffer[]>,
  allEvalCtxs?: readonly EvalContext[],
  audits?: NodeAuditCollector,
  warnings?: Issue[],
): NodeExecContext {
  const evalParam = <T>(name: string): T => {
    const fn = node.params.get(name);
    if (!fn) throw new Error(`内部エラー: ノード "${node.id}" にパラメータ "${name}" がありません。`);
    return fn(evalCtx) as T;
  };

  return {
    nodeId: node.id,
    canvas: graph.canvas,
    evalCtx,
    palette: graph.palette,
    recordSurface: Boolean(graph.recordSurface),
    ...(graph.styleResolveGrammar ? { styleResolveGrammar: graph.styleResolveGrammar } : {}),
    ...(graph.styleTypography ? { styleTypography: graph.styleTypography } : {}),
    ...(graph.partIdTable ? { partIdTable: graph.partIdTable } : {}),
    ...(graph.surface ? { graphSurface: graph.surface } : {}),
    ...(graph.activeClip ? { activeClip: graph.activeClip } : {}),
    ...(audits
      ? {
          onAudit: (kind, data) => {
            if (kind === "proxy") audits.proxyAudits.push(data);
            else if (kind === "fracture") audits.fractureAudits.push(data);
            else if (kind === "dialogue") audits.dialogueAudits.push(data);
          },
        }
      : {}),
    ...(warnings
      ? {
          onWarning: (issue) => {
            warnings.push(issue);
          },
        }
      : {}),
    input(name: string): PixelBuffer | undefined {
      const srcId = node.inputs.get(name);
      return srcId ? allNodeFrames.get(srcId)?.[frameIndex] : undefined;
    },
    inputAtFrame(name: string, frameOffset: number, wrapLoop = graph.canvas.loop): PixelBuffer | undefined {
      const srcId = node.inputs.get(name);
      if (!srcId) return undefined;
      const list = allNodeFrames.get(srcId);
      if (!list || list.length === 0) return undefined;
      const rawIdx = frameIndex + Math.round(frameOffset);
      if (rawIdx >= 0 && rawIdx < list.length) return list[rawIdx];
      if (!wrapLoop) return undefined;
      const wrapped = ((rawIdx % list.length) + list.length) % list.length;
      return list[wrapped];
    },
    requireInput(name: string): PixelBuffer {
      const srcId = node.inputs.get(name);
      const buf = srcId ? allNodeFrames.get(srcId)?.[frameIndex] : undefined;
      if (!buf) throw new Error(`内部エラー: ノード "${node.id}" の入力 "${name}" が見つかりません。`);
      return buf;
    },
    layers(): readonly ResolvedLayerEntry[] {
      if (!node.layers) return [];
      const activePose = findActivePose(graph, frameIndex);
      return resolveActionRigLayers(
        node,
        graph,
        activePose,
        evalCtx,
        frameIndex,
        allNodeFrames,
        allEvalCtxs,
        warnings,
      );
    },
    image(name: string): DecodedImage | undefined {
      const key = evalParam<string>(name);
      return graph.images.get(key);
    },
    hasParam: (name) => Boolean(node.explicitParams?.has(name)),
    int: (name) => evalParam<number>(name),
    number: (name) => evalParam<number>(name),
    bool: (name) => evalParam<boolean>(name),
    vec2: (name) => evalParam<Vec2>(name),
    color: (name) => evalParam<Rgba | null>(name),
    ramp: (name) => evalParam<ResolvedRampValue>(name),
    enumVal: (name) => evalParam<string | number>(name),
    points: (name) => evalParam<readonly Point2D[]>(name),
    gridRows: (name) => evalParam<readonly string[]>(name),
    legend: (name) => evalParam<ReadonlyMap<string, import("../graph/types").CompiledLegendEntry>>(name),
    pixels: (name) => evalParam<readonly ResolvedPixelPatch[]>(name),
    perFramePixels: (name) => evalParam<ReadonlyMap<number, readonly import("../graph/types").CompiledPixelPatchItem[]>>(name),
    colorMap: (name) => evalParam<readonly import("../graph/types").CompiledColorMapEntry[]>(name),
    string: (name) => evalParam<string>(name),
    voxelShapes: (name) => evalParam<readonly ResolvedVoxelShape[]>(name),
    sdfShapes: (name) => evalParam<readonly ResolvedSdfShape[]>(name),
    rampEnumMap: (name) => evalParam<ReadonlyMap<number, string>>(name),
    dialogueBeats: (name) => evalParam<readonly CompiledDialogueBeat[]>(name),
  };
}

export function findActivePose(graph: CompiledGraph, frameIndex: number) {
  if (!graph.activeClip) return undefined;
  const clip = graph.clips.get(graph.activeClip);
  if (!clip?.poses || clip.poses.length === 0) return undefined;
  for (const pose of clip.poses) {
    if (frameIndex >= pose.startFrame && frameIndex < pose.startFrame + pose.frames) {
      return pose;
    }
  }
  return undefined;
}

export function graphHasTemporalFeatures(graph: CompiledGraph): boolean {
  if (graph.surface?.enabled && graph.surface.temporal.enabled) return true;
  if (graph.activeClip) {
    const clip = graph.clips.get(graph.activeClip);
    if (clip?.poses && clip.poses.length > 0) return true;
  }
  for (const node of graph.nodes.values()) {
    if (node.disabled) continue;
    const def = NODE_MAP.get(node.type);
    if (def?.temporal) return true;
  }
  return false;
}

export function resolveDisabledBypassFrames(
  node: CompiledNode,
  graph: CompiledGraph,
  allNodeFrames: ReadonlyMap<string, readonly PixelBuffer[]>,
  frameCount: number,
): PixelBuffer[] {
  if (node.bypassTo === null) {
    return Array.from({ length: frameCount }, () => new PixelBuffer(graph.canvas.width, graph.canvas.height));
  }
  let passthroughSrc: string | undefined;
  if (typeof node.bypassTo === "string") {
    passthroughSrc = node.bypassTo;
  } else if (node.inputs.has("in")) {
    passthroughSrc = node.inputs.get("in");
  } else {
    for (const [port, src] of node.inputs) {
      if (port !== "mask" && port !== "map") {
        passthroughSrc = src;
        break;
      }
    }
    if (!passthroughSrc && node.layers && node.layers.length > 0) {
      passthroughSrc = node.layers[0]!.in;
    }
  }
  const existing = passthroughSrc ? allNodeFrames.get(passthroughSrc) : undefined;
  if (existing && existing.length >= frameCount) {
    return frameCount === existing.length ? [...existing] : existing.slice(0, frameCount);
  }
  return Array.from({ length: frameCount }, () => new PixelBuffer(graph.canvas.width, graph.canvas.height));
}

export function executeCompiledNode(
  node: CompiledNode,
  graph: CompiledGraph,
  evalCtxs: readonly EvalContext[],
  allNodeFrames: ReadonlyMap<string, readonly PixelBuffer[]>,
  audits?: NodeAuditCollector,
  warnings?: Issue[],
): PixelBuffer[] {
  const frameCount = evalCtxs.length;
  if (node.disabled) {
    return resolveDisabledBypassFrames(node, graph, allNodeFrames, frameCount);
  }
  const def = NODE_MAP.get(node.type)!;
  if (def.executeSequence) {
    const ctxs = evalCtxs.map((ev, f) =>
      makeNodeExecContext(node, graph, ev, f, allNodeFrames, evalCtxs, audits, warnings),
    );
    return def.executeSequence(ctxs);
  }
  const framesOut: PixelBuffer[] = [];
  for (let f = 0; f < frameCount; f++) {
    const execCtx = makeNodeExecContext(node, graph, evalCtxs[f]!, f, allNodeFrames, evalCtxs, audits, warnings);
    framesOut.push(def.execute(execCtx));
  }
  return framesOut;
}
