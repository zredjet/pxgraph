// グラフのフレーム別評価・複数出力生成エンジン（SPEC 6, 9 章）。

import { buildAllFrameContexts } from "../graph/rig";
import type {
  CompiledColorMapEntry,
  CompiledGraph,
  CompiledLegendEntry,
  CompiledNode,
  CompiledPixelPatchItem,
  DecodedImage,
  EvalContext,
  HitboxKind,
  JsonPrimitive,
  Point2D,
  Rgba,
  Vec2,
} from "../graph/types";
import type { NodeExecContext, ResolvedLayerEntry, ResolvedPixelPatch, ResolvedRampValue, ResolvedSdfShape, ResolvedVoxelShape } from "../nodes/define";
import { packSheet } from "../nodes/output/sheet";
import { applyLookToBuffer } from "../nodes/pixel/look";
import { NODE_MAP } from "../nodes/registry";
import { PixelBuffer } from "./buffer";
import { extractEmissiveMap, extractSpecularMap } from "./channels";
import { analyzeFrames } from "./diagnostics";
import type { RenderDiagnostics } from "./diagnostics";
import { generateNormalMap } from "./normal";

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
  diagnostics: RenderDiagnostics;
}

function makeExecContext(
  node: CompiledNode,
  graph: CompiledGraph,
  evalCtx: EvalContext,
  frameIndex: number,
  allNodeFrames: ReadonlyMap<string, readonly PixelBuffer[]>,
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
      return node.layers.map((spec) => {
        const buf = allNodeFrames.get(spec.in)?.[frameIndex];
        if (!buf) throw new Error(`内部エラー: レイヤー "${spec.in}" が見つかりません。`);
        return {
          buffer: buf,
          mode: spec.mode,
          offset: spec.offset(evalCtx),
          visible: spec.visible(evalCtx),
          ...(spec.angle ? { angle: spec.angle(evalCtx) } : {}),
          ...(spec.pivot ? { pivot: spec.pivot(evalCtx) } : {}),
          ...(spec.opacity ? { opacity: spec.opacity(evalCtx) } : {}),
          ...(spec.dither ? { dither: spec.dither } : {}),
          ...(spec.snapToPalette !== undefined ? { snapToPalette: spec.snapToPalette } : {}),
        };
      });
    },
    image(name: string): DecodedImage | undefined {
      const key = evalParam<string>(name);
      return graph.images.get(key);
    },
    int: (name) => evalParam<number>(name),
    number: (name) => evalParam<number>(name),
    bool: (name) => evalParam<boolean>(name),
    vec2: (name) => evalParam<Vec2>(name),
    color: (name) => evalParam<Rgba | null>(name),
    ramp: (name) => evalParam<ResolvedRampValue>(name),
    enumVal: (name) => evalParam<string | number>(name),
    points: (name) => evalParam<readonly Point2D[]>(name),
    gridRows: (name) => evalParam<readonly string[]>(name),
    legend: (name) => evalParam<ReadonlyMap<string, CompiledLegendEntry>>(name),
    pixels: (name) => evalParam<readonly ResolvedPixelPatch[]>(name),
    perFramePixels: (name) => evalParam<ReadonlyMap<number, readonly CompiledPixelPatchItem[]>>(name),
    colorMap: (name) => evalParam<readonly CompiledColorMapEntry[]>(name),
    string: (name) => evalParam<string>(name),
    voxelShapes: (name) => evalParam<readonly ResolvedVoxelShape[]>(name),
    sdfShapes: (name) => evalParam<readonly ResolvedSdfShape[]>(name),
    rampEnumMap: (name) => evalParam<ReadonlyMap<number, string>>(name),
  };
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

/** Phase 34: disabled ノードの非破壊バイパス先フレーム列を解決する（renderGraph / renderFrameAllNodes 共通）。 */
function resolveDisabledBypassFrames(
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
    // mask / map のみのジェネレータノード（vfx.liquid / pixel.caustics 等）を誤って mask 素通ししない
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

export function renderGraph(graph: CompiledGraph, targetNodeId?: string): RenderResult {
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

  // トポロジカル順でノード単位×全フレーム評価（vfx.afterimage 等が前フレームを O(1) 参照できる）
  const allNodeFrames = new Map<string, PixelBuffer[]>();
  const needExtraNodes =
    !targetNodeId && (graph.parallax.length > 0 || graph.slots.length > 0 || graph.hitboxes.some((hb) => Boolean(hb.node)));
  for (const id of graph.order) {
    const node = graph.nodes.get(id)!;
    if (node.disabled) {
      allNodeFrames.set(id, resolveDisabledBypassFrames(node, graph, allNodeFrames, frameCount));
      if (id === outNodeId && !needExtraNodes) break;
      continue;
    }
    const def = NODE_MAP.get(node.type)!;
    const framesOut: PixelBuffer[] = [];
    for (let f = 0; f < frameCount; f++) {
      const execCtx = makeExecContext(node, graph, evalCtxs[f]!, f, allNodeFrames);
      framesOut.push(def.execute(execCtx));
    }
    allNodeFrames.set(id, framesOut);
    if (id === outNodeId && !needExtraNodes) break;
  }

  const rawRenderedFrames = allNodeFrames.get(outNodeId)!;
  const activeLook = !targetNodeId && graph.look && graph.look !== "none" ? graph.look : undefined;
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

  // Phase 9: モジュラー着せ替えスロット
  const slots: RenderedSlot[] | undefined =
    !targetNodeId && graph.slots.length > 0
      ? graph.slots.map((sl) => {
          const rawSlFrames = allNodeFrames.get(sl.node) ?? [];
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
  if (!targetNodeId && (graph.sockets.length > 0 || graph.hitboxes.length > 0 || graph.rigOrder.length > 0)) {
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
          const buf = allNodeFrames.get(hb.node)?.[f];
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

  const diagnostics = analyzeFrames(renderedFrames, graph.canvas, targetNodeId !== undefined, graph.lintIgnore);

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
  const hasTemporal = [...graph.nodes.values()].some((n) => n.type === "vfx.afterimage");

  const nodeBuffers = new Map<string, PixelBuffer>();
  if (hasTemporal && graph.canvas.frames > 1) {
    const allNodeFrames = new Map<string, PixelBuffer[]>();
    for (const id of graph.order) {
      const node = graph.nodes.get(id)!;
      const framesOut: PixelBuffer[] = node.disabled
        ? resolveDisabledBypassFrames(node, graph, allNodeFrames, graph.canvas.frames)
        : (() => {
            const def = NODE_MAP.get(node.type)!;
            const list: PixelBuffer[] = [];
            for (let i = 0; i < graph.canvas.frames; i++) {
              list.push(def.execute(makeExecContext(node, graph, evalCtxs[i]!, i, allNodeFrames)));
            }
            return list;
          })();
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
        : NODE_MAP.get(node.type)!.execute(makeExecContext(node, graph, evalCtx, 0, singleFrames));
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
