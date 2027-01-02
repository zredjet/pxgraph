// グラフのフレーム別評価・複数出力生成エンジン（SPEC 6, 9 章）。

import type { RedlineApplyReport } from "../graph/redline-types";
import { buildAllFrameContexts } from "../graph/rig";
import type {
  CompiledGraph,
  EvalContext,
  HitboxKind,
  JsonPrimitive,
  Rgba,
  Vec2,
} from "../graph/types";
import { packSheet } from "../nodes/output/sheet";
import { applyLookToBuffer } from "../nodes/pixel/look";
import { NODE_MAP } from "../nodes/registry";
import { applyPoseImpactToFrame, resolveEffectiveNodeFrameForRig } from "./actionRigExec";
import { PixelBuffer } from "./buffer";
import { extractEmissiveMap, extractSpecularMap } from "./channels";
import { analyzeFrames } from "./diagnostics";
import type { RenderDiagnostics } from "./diagnostics";
import {
  executeCompiledNode,
  findActivePose,
  graphHasTemporalFeatures,
  makeNodeExecContext,
  resolveDisabledBypassFrames,
  type NodeAuditCollector,
} from "./eval-nodes";
import { generateNormalMap } from "./normal";
import { applyRedlineCorrections } from "./redlineApply";
import { renderProvenanceVisual, resolveSurfaceFrames } from "./surfaceResolve";

export interface RenderedSheet {
  nodeId: string;
  buffer: PixelBuffer;
  scale: number;
  paddingPx: number;
  columns: number;
  rects: [number, number, number, number][];
  normal: boolean;
  normalStrength: number;
  normalBuffer?: PixelBuffer;
  emissive: boolean;
  emissiveBuffer?: PixelBuffer;
  specular: boolean;
  specularBuffer?: PixelBuffer;
}

export interface RenderedGifSpec {
  nodeId: string;
  scale: number;
  bg: Rgba | null;
  loop: boolean;
}

export interface RenderedSequenceSpec {
  nodeId: string;
  digits: number;
  startIndex: number;
  scale: number;
  normal: boolean;
  normalStrength: number;
  emissive: boolean;
  specular: boolean;
}

export interface RenderedParallaxLayer {
  name: string;
  node: string;
  speed: number;
  frames: PixelBuffer[];
}

export interface RenderedSlot {
  name: string;
  node: string;
  z: number;
  frames: PixelBuffer[];
  normalFrames?: PixelBuffer[];
  emissiveFrames?: PixelBuffer[];
  specularFrames?: PixelBuffer[];
}

export interface EvaluatedSocket {
  x: number;
  y: number;
  relX: number;
  relY: number;
  angle: number;
}

export interface EvaluatedHitbox {
  kind: HitboxKind;
  rect: [number, number, number, number] | null;
}

export interface FrameSocketsData {
  frame: number;
  sockets: Record<string, EvaluatedSocket>;
  hitboxes: Record<string, EvaluatedHitbox>;
}

export interface RenderedSocketsData {
  anchor: [number, number];
  size: [number, number];
  frames: FrameSocketsData[];
}

export interface EvaluatedEvent {
  frame: number;
  name: string;
  socket?: string;
  pos?: [number, number];
  relPos?: [number, number];
  params?: Readonly<Record<string, JsonPrimitive>>;
}

export interface RenderResult {
  frames: PixelBuffer[];
  normalFrames?: PixelBuffer[];
  emissiveFrames?: PixelBuffer[];
  specularFrames?: PixelBuffer[];
  parallaxLayers?: RenderedParallaxLayer[];
  slots?: RenderedSlot[];
  socketsData?: RenderedSocketsData;
  /** Phase 14: 解決済みフレームイベント一覧（ソケット座標付き）。 */
  events?: EvaluatedEvent[];
  sheet: RenderedSheet;
  hasSheetOutput: boolean;
  gif?: RenderedGifSpec;
  sequence?: RenderedSequenceSpec;
  /** R1: トップレベル surface 解決時の決定由来マップ列（オプトイン）。 */
  provenanceFrames?: PixelBuffer[];
  /** D1/D2/E5: --show-proxy / --show-fracture / --show-dialogue 要求時に収集する診断データ。 */
  proxyAudits?: unknown[];
  fractureAudits?: unknown[];
  dialogueAudits?: unknown[];
  /** E1: redlines / style.corrections 有効時の単一パス適用・競合・回帰レポート。 */
  redlineReport?: RedlineApplyReport;
  /** E4: captureAllNodeFrames 有効時の中間ノードフレーム列（合成前レイヤー再構成用）。 */
  capturedNodeFrames?: ReadonlyMap<string, readonly PixelBuffer[]>;
  capturedEvalCtxs?: readonly EvalContext[];
  diagnostics: RenderDiagnostics;
}

export interface RenderGraphOptions {
  /** D1/D2/E5 診断データ収集を有効にする（既定 false）。 */
  captureAudits?: boolean;
  /** targetNodeId 指定時も look / surface / sockets を適用する（transitions ノードハブ評価用）。 */
  applyPostForTargetNode?: boolean;
  /** E1: 反事実解析時にバイパスするノード ID 集合（pixel.patch 等）。 */
  bypassNodeIds?: ReadonlySet<string>;
  /** E1: surface 未定義グラフでも強制的に表面チャンネルを記録する。 */
  forceRecordSurface?: boolean;
  /** E4: ポーズ impact フラッシュ適用前の生フレームを保持する。 */
  skipPoseImpact?: boolean;
  /** E4: 全ノードの中間フレーム列と EvalContext を結果に含める。 */
  captureAllNodeFrames?: boolean;
  /** E1: 反事実解析で look / 既存 redlines を一時スキップする。 */
  skipLook?: boolean;
  skipRedlines?: boolean;
  /** E4: 指定ノードの出力フレーム列を差し替えて下流（shade/outline/xform/surface/redlines）を再評価する。 */
  overrideNodeFrames?: ReadonlyMap<string, readonly PixelBuffer[]>;
}

function computeOpaqueBbox(buf: PixelBuffer, pad: number): [number, number, number, number] | null {
  const w = buf.width;
  const h = buf.height;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (buf.rgba[(y * w + x) * 4 + 3]! > 0) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const rx = Math.max(0, minX - pad);
  const ry = Math.max(0, minY - pad);
  const rx2 = Math.min(w - 1, maxX + pad);
  const ry2 = Math.min(h - 1, maxY + pad);
  return [rx, ry, Math.max(1, rx2 - rx + 1), Math.max(1, ry2 - ry + 1)];
}

export function renderGraph(graph: CompiledGraph, targetNodeId?: string, options?: RenderGraphOptions): RenderResult {
  const paramMap = new Map<string, number | boolean | Vec2 | Rgba>();
  for (const [k, def] of graph.params) {
    paramMap.set(k, def.value);
  }

  const resolvedTarget =
    targetNodeId !== undefined ? (graph.partInstances.get(targetNodeId)?.outNodeId ?? targetNodeId) : undefined;
  const outNodeId = resolvedTarget ?? graph.outputs[0]!;
  if (!graph.nodes.has(outNodeId)) {
    throw new Error(`指定されたノード "${targetNodeId ?? outNodeId}" はグラフに存在しません。`);
  }

  const frameCount = graph.canvas.frames;
  const evalCtxs = buildAllFrameContexts(
    graph.canvas,
    paramMap,
    graph.palette,
    graph.vars,
    graph.varOrder,
    graph.rig,
    graph.rigOrder,
    graph.motion,
    graph.activeDirection,
  );

  let effGraph = graph;
  if (options?.forceRecordSurface && !graph.recordSurface) {
    const partIdTable = graph.partIdTable ?? (() => {
      const tbl = new Map<string, number>();
      let nid = 1;
      for (const id of graph.order) {
        const n = graph.nodes.get(id);
        if (!n?.layers) continue;
        for (const sp of n.layers) {
          const pn = sp.part ?? sp.in;
          if (!tbl.has(pn)) tbl.set(pn, nid++);
        }
      }
      return tbl;
    })();
    effGraph = { ...graph, recordSurface: true, partIdTable };
  }

  // トポロジカル順でノード単位×全フレーム評価（vfx.afterimage / pixel.resolve 等が前後フレームを参照できる）
  const allNodeFrames = new Map<string, PixelBuffer[]>();
  const audits: NodeAuditCollector | undefined = options?.captureAudits
    ? { proxyAudits: [], fractureAudits: [], dialogueAudits: [] }
    : undefined;
  const extraWarnings: import("../graph/types").Issue[] = [];
  const applyPost = !targetNodeId || Boolean(options?.applyPostForTargetNode);
  const needExtraNodes =
    Boolean(options?.captureAllNodeFrames) ||
    (!targetNodeId &&
      (effGraph.parallax.length > 0 ||
        effGraph.slots.length > 0 ||
        effGraph.hitboxes.some((hb) => Boolean(hb.node)) ||
        Boolean(effGraph.transitions && effGraph.transitions.hubs.size > 0) ||
        Boolean(effGraph.harmony && effGraph.harmony.presets.size > 0))) ||
    (applyPost && effGraph.hitboxes.some((hb) => Boolean(hb.node)));
  for (const id of effGraph.order) {
    const node = effGraph.nodes.get(id)!;
    const overridden = options?.overrideNodeFrames?.get(id);
    const framesOut = overridden
      ? overridden.map((f) => f.clone())
      : options?.bypassNodeIds?.has(id)
        ? resolveDisabledBypassFrames(node, effGraph, allNodeFrames, frameCount)
        : executeCompiledNode(node, effGraph, evalCtxs, allNodeFrames, audits, extraWarnings);
    allNodeFrames.set(id, framesOut);
    if (id === outNodeId && !needExtraNodes) break;
  }

  let rawRenderedFrames = allNodeFrames.get(outNodeId)!;
  // pixel.resolve が outNodeId 上流で既に実行済みなら、engine 側の二重表面解決を抑止する
  const hasUpstreamResolve = (() => {
    const seen = new Set<string>();
    const stack = [outNodeId];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      const n = effGraph.nodes.get(cur);
      if (!n) continue;
      if (!n.disabled && n.type === "pixel.resolve") return true;
      for (const src of n.inputs.values()) stack.push(src);
      if (n.layers) for (const l of n.layers) stack.push(l.in);
    }
    return false;
  })();

  let provenanceFrames: PixelBuffer[] | undefined;
  if (applyPost && effGraph.surface?.enabled && !hasUpstreamResolve) {
    const sRes = resolveSurfaceFrames(rawRenderedFrames, effGraph.surface, effGraph.palette, effGraph.activeClip);
    rawRenderedFrames = sRes.frames;
    provenanceFrames = sRes.provenanceFrames;
    extraWarnings.push(...sRes.warnings);
  }
  let redlineReport: RedlineApplyReport | undefined;
  if (applyPost && !options?.skipRedlines && effGraph.redlines && effGraph.redlines.corrections.length > 0) {
    const rRes = applyRedlineCorrections(rawRenderedFrames, effGraph);
    rawRenderedFrames = rRes.frames;
    redlineReport = rRes.report;
    extraWarnings.push(...rRes.report.warnings);
    if (provenanceFrames || rawRenderedFrames.some((f) => f.provenance !== null)) {
      provenanceFrames = rawRenderedFrames.map((f) => renderProvenanceVisual(f));
    }
  } else if (!provenanceFrames && rawRenderedFrames.some((f) => f.provenance !== null)) {
    // pixel.resolve 単体または --node 指定でも --show-provenance を確実に機能させる
    provenanceFrames = rawRenderedFrames.map((f) => renderProvenanceVisual(f));
  }
  if (applyPost && !options?.skipPoseImpact && effGraph.activeClip) {
    const hasImpact = effGraph.clips.get(effGraph.activeClip)?.poses?.some((p) => p.impact !== "none");
    if (hasImpact) {
      rawRenderedFrames = rawRenderedFrames.map((buf, f) => {
        const pose = findActivePose(effGraph, f);
        return pose && pose.impact !== "none" ? applyPoseImpactToFrame(buf, pose.impact) : buf;
      });
    }
  }
  const activeLook = applyPost && !options?.skipLook && graph.look && graph.look !== "none" ? graph.look : undefined;
  const renderedFrames = activeLook
    ? rawRenderedFrames.map((buf) => applyLookToBuffer(buf, activeLook))
    : rawRenderedFrames;

  const parallaxLayers: RenderedParallaxLayer[] | undefined =
    !targetNodeId && graph.parallax.length > 0
      ? graph.parallax.map((pl) => {
          const baseLayerFrames = allNodeFrames.get(pl.node) ?? [];
          const layerFrames = activeLook
            ? baseLayerFrames.map((buf) => applyLookToBuffer(buf, activeLook))
            : baseLayerFrames;
          return { name: pl.name, node: pl.node, speed: pl.speed, frames: layerFrames };
        })
      : undefined;

  const dummyEval = evalCtxs[0]!;

  let sheetNodeId = outNodeId;
  let hasSheetOutput = false;
  let columns = 0;
  let paddingPx = 0;
  let scale = 1;
  let sheetNormal = false;
  let sheetNormalStrength = 2.0;
  let sheetEmissive = false;
  let sheetSpecular = false;
  let gif: RenderedGifSpec | undefined;
  let sequence: RenderedSequenceSpec | undefined;

  if (!targetNodeId) {
    for (const oid of graph.outputs) {
      const onode = graph.nodes.get(oid)!;
      if (onode.type === "output.sheet") {
        hasSheetOutput = true;
        sheetNodeId = oid;
        columns = onode.params.get("columns")!(dummyEval) as number;
        paddingPx = onode.params.get("paddingPx")!(dummyEval) as number;
        scale = onode.params.get("scale")!(dummyEval) as number;
        sheetNormal = Boolean(onode.params.get("normal")?.(dummyEval));
        sheetNormalStrength = (onode.params.get("normalStrength")?.(dummyEval) as number | undefined) ?? 2.0;
        sheetEmissive = Boolean(onode.params.get("emissive")?.(dummyEval));
        sheetSpecular = Boolean(onode.params.get("specular")?.(dummyEval));
      } else if (onode.type === "output.gif") {
        gif = {
          nodeId: oid,
          scale: onode.params.get("scale")!(dummyEval) as number,
          bg: onode.params.get("bg")!(dummyEval) as Rgba | null,
          loop: onode.params.get("loop")!(dummyEval) as boolean,
        };
      } else if (onode.type === "output.sequence") {
        sequence = {
          nodeId: oid,
          digits: onode.params.get("digits")!(dummyEval) as number,
          startIndex: onode.params.get("startIndex")!(dummyEval) as number,
          scale: onode.params.get("scale")!(dummyEval) as number,
          normal: Boolean(onode.params.get("normal")?.(dummyEval)),
          normalStrength: (onode.params.get("normalStrength")?.(dummyEval) as number | undefined) ?? 2.0,
          emissive: Boolean(onode.params.get("emissive")?.(dummyEval)),
          specular: Boolean(onode.params.get("specular")?.(dummyEval)),
        };
      }
    }
  }

  const packed = packSheet(renderedFrames, columns, paddingPx, scale);
  const needNormal = !targetNodeId && (sheetNormal || Boolean(sequence?.normal));
  const normalStrength = sheetNormal ? sheetNormalStrength : (sequence?.normalStrength ?? 2.0);
  const normalFrames = needNormal
    ? renderedFrames.map((buf) => generateNormalMap(buf, { strength: normalStrength, tile: graph.canvas.tile }))
    : undefined;
  const normalBuffer =
    sheetNormal && normalFrames ? packSheet(normalFrames, columns, paddingPx, scale).buffer : undefined;

  const needEmissive = !targetNodeId && (sheetEmissive || Boolean(sequence?.emissive));
  const emissiveFrames = needEmissive ? rawRenderedFrames.map((buf) => extractEmissiveMap(buf)) : undefined;
  const emissiveBuffer =
    sheetEmissive && emissiveFrames ? packSheet(emissiveFrames, columns, paddingPx, scale).buffer : undefined;

  const needSpecular = !targetNodeId && (sheetSpecular || Boolean(sequence?.specular));
  const specularFrames = needSpecular ? rawRenderedFrames.map((buf) => extractSpecularMap(buf)) : undefined;
  const specularBuffer =
    sheetSpecular && specularFrames ? packSheet(specularFrames, columns, paddingPx, scale).buffer : undefined;

  // Phase 9: モジュラー着せ替えスロット（R3: ポーズの drawings 差し替え・cadence を同期反映）
  const slots: RenderedSlot[] | undefined =
    !targetNodeId && graph.slots.length > 0
      ? graph.slots.map((sl) => {
          const baseList = allNodeFrames.get(sl.node) ?? [];
          const rawSlFrames = baseList.map((_, f) => {
            const pose = findActivePose(graph, f);
            return resolveEffectiveNodeFrameForRig(graph, sl.node, sl.name, pose, f, allNodeFrames, evalCtxs[f]) ?? baseList[f]!;
          });
          const slFrames = activeLook ? rawSlFrames.map((b) => applyLookToBuffer(b, activeLook)) : rawSlFrames;
          return {
            name: sl.name,
            node: sl.node,
            z: sl.z,
            frames: slFrames,
            ...(needNormal
              ? { normalFrames: slFrames.map((b) => generateNormalMap(b, { strength: normalStrength, tile: graph.canvas.tile })) }
              : {}),
            ...(needEmissive ? { emissiveFrames: rawSlFrames.map((b) => extractEmissiveMap(b)) } : {}),
            ...(needSpecular ? { specularFrames: rawSlFrames.map((b) => extractSpecularMap(b)) } : {}),
          };
        })
      : undefined;

  // Phase 9: ソケット＆ヒットボックスのフレーム別算出
  let socketsData: RenderedSocketsData | undefined;
  if (applyPost && (graph.sockets.length > 0 || graph.hitboxes.length > 0 || graph.rigOrder.length > 0)) {
    const [ax, ay] = graph.canvas.anchor;
    const perFrame: FrameSocketsData[] = [];
    for (let f = 0; f < frameCount; f++) {
      const ectx = evalCtxs[f]!;
      const sockMap: Record<string, EvaluatedSocket> = {};
      // 明示 sockets
      for (const s of graph.sockets) {
        const [sx, sy] = s.pos(ectx);
        const rx = Math.round(sx * 100) / 100;
        const ry = Math.round(sy * 100) / 100;
        sockMap[s.name] = {
          x: rx,
          y: ry,
          relX: Math.round((rx - ax) * 100) / 100,
          relY: Math.round((ry - ay) * 100) / 100,
          angle: Math.round(s.angle(ectx) * 100) / 100,
        };
      }
      // rig ボーンも明示ソケットと同名衝突しない限り自動出力
      for (const bName of graph.rigOrder) {
        if (sockMap[bName]) continue;
        const bx = Math.round((ectx.vars.get(`rig_${bName}_x`) ?? 0) * 100) / 100;
        const by = Math.round((ectx.vars.get(`rig_${bName}_y`) ?? 0) * 100) / 100;
        const ba = Math.round((ectx.vars.get(`rig_${bName}_angle`) ?? 0) * 100) / 100;
        sockMap[bName] = {
          x: bx,
          y: by,
          relX: Math.round((bx - ax) * 100) / 100,
          relY: Math.round((by - ay) * 100) / 100,
          angle: ba,
        };
      }
      const hbMap: Record<string, EvaluatedHitbox> = {};
      for (const hb of graph.hitboxes) {
        if (!hb.visible(ectx)) {
          hbMap[hb.name] = { kind: hb.kind, rect: null };
          continue;
        }
        if (hb.node) {
          const pose = findActivePose(graph, f);
          const buf = resolveEffectiveNodeFrameForRig(graph, hb.node, hb.name, pose, f, allNodeFrames, ectx);
          hbMap[hb.name] = { kind: hb.kind, rect: buf ? computeOpaqueBbox(buf, hb.pad) : null };
        } else if (hb.rect) {
          const rx = Math.round(hb.rect[0](ectx)) - hb.pad;
          const ry = Math.round(hb.rect[1](ectx)) - hb.pad;
          const rw = Math.max(0, Math.round(hb.rect[2](ectx)) + hb.pad * 2);
          const rh = Math.max(0, Math.round(hb.rect[3](ectx)) + hb.pad * 2);
          hbMap[hb.name] = { kind: hb.kind, rect: rw > 0 && rh > 0 ? [rx, ry, rw, rh] : null };
        }
      }
      perFrame.push({ frame: f, sockets: sockMap, hitboxes: hbMap });
    }
    socketsData = {
      anchor: [ax, ay],
      size: [graph.canvas.width, graph.canvas.height],
      frames: perFrame,
    };
  }

  // Phase 14: アニメーションフレームイベントの解決（ソケット参照時は該当フレームの座標を自動付与）
  let events: EvaluatedEvent[] | undefined;
  if (!targetNodeId && graph.events.length > 0) {
    events = graph.events.map((ev) => {
      const fIdx = Math.max(0, Math.min(frameCount - 1, ev.frame));
      const sock = ev.socket ? socketsData?.frames[fIdx]?.sockets[ev.socket] : undefined;
      return {
        frame: ev.frame,
        name: ev.name,
        ...(ev.socket ? { socket: ev.socket } : {}),
        ...(sock ? { pos: [sock.x, sock.y] as [number, number], relPos: [sock.relX, sock.relY] as [number, number] } : {}),
        ...(ev.params ? { params: ev.params } : {}),
      };
    });
  }

  const diagnostics = analyzeFrames(renderedFrames, graph.canvas, !applyPost, graph.lintIgnore);
  if (extraWarnings.length > 0) {
    const filteredExtra =
      graph.lintIgnore && graph.lintIgnore.length > 0
        ? extraWarnings.filter((w) => !graph.lintIgnore!.includes(w.code))
        : extraWarnings;
    if (filteredExtra.length > 0) {
      diagnostics.warnings = [...diagnostics.warnings, ...filteredExtra];
    }
  }

  return {
    frames: renderedFrames,
    ...(normalFrames ? { normalFrames } : {}),
    ...(emissiveFrames ? { emissiveFrames } : {}),
    ...(specularFrames ? { specularFrames } : {}),
    ...(parallaxLayers ? { parallaxLayers } : {}),
    ...(slots ? { slots } : {}),
    ...(socketsData ? { socketsData } : {}),
    ...(events ? { events } : {}),
    sheet: {
      nodeId: sheetNodeId,
      buffer: packed.buffer,
      scale,
      paddingPx,
      columns,
      rects: packed.rects,
      normal: sheetNormal,
      normalStrength: sheetNormalStrength,
      ...(normalBuffer ? { normalBuffer } : {}),
      emissive: sheetEmissive,
      ...(emissiveBuffer ? { emissiveBuffer } : {}),
      specular: sheetSpecular,
      ...(specularBuffer ? { specularBuffer } : {}),
    },
    hasSheetOutput,
    gif,
    sequence,
    ...(provenanceFrames ? { provenanceFrames } : {}),
    ...(audits && audits.proxyAudits.length > 0 ? { proxyAudits: audits.proxyAudits } : {}),
    ...(audits && audits.fractureAudits.length > 0 ? { fractureAudits: audits.fractureAudits } : {}),
    ...(audits && audits.dialogueAudits.length > 0 ? { dialogueAudits: audits.dialogueAudits } : {}),
    ...(redlineReport ? { redlineReport } : {}),
    ...(options?.captureAllNodeFrames ? { capturedNodeFrames: allNodeFrames, capturedEvalCtxs: evalCtxs } : {}),
    diagnostics,
  };
}

/** 指定 1 フレームの全ノード出力を 1 パスで評価する（GUI グラフ画面のライブサムネイル用）。 */
export function renderFrameAllNodes(graph: CompiledGraph, frame: number): Map<string, PixelBuffer> {
  const paramMap = new Map<string, number | boolean | Vec2 | Rgba>();
  for (const [k, def] of graph.params) {
    paramMap.set(k, def.value);
  }
  const f = Math.max(0, Math.min(graph.canvas.frames - 1, Math.round(frame)));
  const evalCtxs = buildAllFrameContexts(
    graph.canvas,
    paramMap,
    graph.palette,
    graph.vars,
    graph.varOrder,
    graph.rig,
    graph.rigOrder,
    graph.motion,
    graph.activeDirection,
  );
  const hasTemporal = graphHasTemporalFeatures(graph);

  const nodeBuffers = new Map<string, PixelBuffer>();
  if (hasTemporal && graph.canvas.frames > 1) {
    const allNodeFrames = new Map<string, PixelBuffer[]>();
    for (const id of graph.order) {
      const node = graph.nodes.get(id)!;
      const framesOut = executeCompiledNode(node, graph, evalCtxs, allNodeFrames);
      allNodeFrames.set(id, framesOut);
      nodeBuffers.set(id, framesOut[f]!);
    }
  } else {
    const evalCtx = evalCtxs[f]!;
    const singleFrames = new Map<string, PixelBuffer[]>();
    for (const id of graph.order) {
      const node = graph.nodes.get(id)!;
      const buf = node.disabled
        ? resolveDisabledBypassFrames(node, graph, singleFrames, 1)[0]!
        : (() => {
            const def = NODE_MAP.get(node.type)!;
            const execCtx = makeNodeExecContext(node, graph, evalCtx, 0, singleFrames, evalCtxs);
            return def.executeSequence ? def.executeSequence([execCtx])[0]! : def.execute(execCtx);
          })();
      singleFrames.set(id, [buf]);
      nodeBuffers.set(id, buf);
    }
  }
  for (const inst of graph.partInstances.values()) {
    const outBuf = nodeBuffers.get(inst.outNodeId);
    if (outBuf) nodeBuffers.set(inst.id, outBuf);
  }
  return nodeBuffers;
}
