// グラフ画面（Graph Screen）— Phase 35 `fxgraph` パリティ大改修:
// 検索可能折りたたみノードパレット（クリック＆D&D・エッジ上ドロップ挿入）、
// 折りたたみ可能グループ（groups）、非破壊バイパス（disabled / M キー）、部品化（part extract）、
// ライブドットサムネイル + ノード定義自動生成インスペクタ。

import {
  ALL_NODES,
  NODE_MAP,
  addLayer,
  addNode,
  clearLayout,
  compileGraphText,
  connectInput,
  duplicateNodes,
  extractPartCst,
  insertNodeOnEdge,
  parseJson,
  partPlan,
  removeGroup,
  removeLayer,
  removeNode,
  setGroup,
  setLayout,
  setNodeDisabled,
  type DecodedImage,
  type JsonObject,
  type NodeDef,
  type PixelBuffer,
} from "@pxgraph/core";
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeProps,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button } from "../aizome/components";
import { blitBufferToCanvas, type PreviewBg } from "../model/canvas";
import { nodeCategory, renderNodeThumbnails, type GraphModel, type RawGroupInfo } from "../model/graph";
import type { EditOp } from "../sync/document";
import { Inspector } from "./Inspector";
import { ChevronDownIcon, ChevronRightIcon, LayoutIcon, PlusIcon, TrashIcon } from "./icons";

export interface GraphScreenProps {
  model: GraphModel;
  text: string;
  editable: boolean;
  frame: number;
  onFrameChange?: (frame: number) => void;
  bg: PreviewBg;
  changedNodes: readonly string[];
  decodedImages?: ReadonlyMap<string, DecodedImage>;
  styles?: Readonly<Record<string, string>>;
  extendsGraphs?: Readonly<Record<string, string>>;
  onEdit: (op: EditOp) => void;
}

const CATEGORY_COLORS: Record<string, string> = {
  draw: "#5fcde4",
  pattern: "#63c74d",
  image: "#feae34",
  xform: "#b55088",
  composite: "#68386c",
  pixel: "#3e8948",
  vfx: "#ff6b35",
  output: "#e43b44",
};

const CATEGORY_LABELS: Record<string, string> = {
  draw: "描画 (draw)",
  pattern: "模様 (pattern)",
  image: "画像 (image)",
  xform: "変換 (xform)",
  composite: "合成 (composite)",
  pixel: "仕上げ (pixel)",
  vfx: "エフェクト (vfx)",
  output: "出力 (output)",
};

const QUICK_EDGE_INSERT_TYPES = [
  "pixel.outline",
  "pixel.shade",
  "xform.mirror",
  "xform.transform",
  "pixel.cleanup",
  "pixel.rimlight",
] as const;

const GROUP_COLOR_SWATCHES = ["#5fcde4", "#63c74d", "#feae34", "#b55088", "#e43b44", "#8b9bb4"] as const;

const NODE_W = 210;
const NODE_H = 104;

interface PxNodeData extends Record<string, unknown> {
  id: string;
  type: string;
  comment: string;
  inputPorts: string[];
  hasLayers: boolean;
  isOutput: boolean;
  disabled: boolean;
  editable: boolean;
  buffer: PixelBuffer | undefined;
  bg: PreviewBg;
  pixelStats: string;
  changed: boolean;
  dimmed: boolean;
  onToggleBypass: (id: string, next: boolean) => void;
}

interface PxGroupData extends Record<string, unknown> {
  groupId: string;
  label: string;
  color: string;
  memberCount: number;
  width: number;
  height: number;
  collapsed: boolean;
  editable: boolean;
  onToggleCollapse: (groupId: string) => void;
  onRemoveGroup: (groupId: string) => void;
}

type AnyFlowNode = Node<PxNodeData, "pxNode"> | Node<PxGroupData, "pxGroup"> | Node<PxGroupData, "pxGroupCollapsed">;

interface EdgeMeta {
  id: string;
  sourceId: string;
  targetId: string;
  targetInput: string;
  layerIndex?: number;
}

function summarizeBuffer(buf: PixelBuffer | undefined): string {
  if (!buf) return "—";
  let opaque = 0;
  const cols = new Set<number>();
  for (let i = 0; i < buf.rgba.length; i += 4) {
    if (buf.rgba[i + 3]! > 0) {
      opaque++;
      cols.add((buf.rgba[i]! << 16) | (buf.rgba[i + 1]! << 8) | buf.rgba[i + 2]!);
    }
  }
  return `${opaque}px · ${cols.size}色`;
}

function NodeThumbCanvas({ buffer }: { buffer: PixelBuffer | undefined }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current && buffer) blitBufferToCanvas(ref.current, buffer);
  }, [buffer]);
  if (!buffer) return <span className="px-caption">—</span>;
  return <canvas ref={ref} />;
}

function PxFlowNode({ data, selected }: NodeProps<Node<PxNodeData, "pxNode">>) {
  const cat = nodeCategory(data.type);
  const accent = CATEGORY_COLORS[cat] ?? "#8b9bb4";
  const ports = data.hasLayers ? ["layers"] : data.inputPorts;

  return (
    <div
      className={`px-node${selected ? " px-node--selected" : ""}${data.dimmed ? " px-node--dim" : ""}${data.disabled ? " px-node--disabled" : ""}`}
      data-testid={`flow-node-${data.id}`}
      data-disabled={data.disabled ? "true" : "false"}
    >
      {ports.map((port, idx) => {
        const topPct = ports.length === 1 ? 50 : Math.round(((idx + 1) / (ports.length + 1)) * 100);
        return (
          <Handle
            key={port}
            id={port}
            type="target"
            position={Position.Left}
            style={{ top: `${topPct}%`, width: 9, height: 9, background: accent }}
            title={`入力: ${port}`}
          />
        );
      })}
      {!data.isOutput && (
        <Handle
          id="out"
          type="source"
          position={Position.Right}
          style={{ width: 9, height: 9, background: accent }}
          title="出力"
        />
      )}

      <div className="px-node__head">
        <span className="px-node__cat" style={{ backgroundColor: accent }} />
        <span className="px-node__id">{data.id}</span>
        {data.disabled && <Badge tone="warning">OFF</Badge>}
        {data.changed && <Badge tone="warning">変更</Badge>}
        <span className="px-node__type">{data.type}</span>
        {!data.isOutput && (
          <button
            type="button"
            className={`px-node__bypass${data.disabled ? " is-off" : ""}`}
            disabled={!data.editable}
            title={data.disabled ? "バイパス解除 (M)" : "バイパス / OFF (M)"}
            aria-label={`${data.id} バイパス切替`}
            data-testid={`node-bypass-${data.id}`}
            onClick={(e) => {
              e.stopPropagation();
              data.onToggleBypass(data.id, !data.disabled);
            }}
          >
            {data.disabled ? "OFF" : "ON"}
          </button>
        )}
      </div>

      <div className="px-node__body">
        <div className={`px-node__thumb px-bg-${data.bg}`} data-testid={`node-thumb-${data.id}`}>
          <NodeThumbCanvas buffer={data.buffer} />
        </div>
        <div className="px-node__meta">
          <span className="px-mono px-node__stats">{data.pixelStats}</span>
          {ports.length > 0 && <span>in: {ports.join(", ")}</span>}
          {data.comment && <span className="px-node__comment">{data.comment}</span>}
        </div>
      </div>
    </div>
  );
}

function PxGroupFrameNode({ data }: NodeProps<Node<PxGroupData, "pxGroup">>) {
  return (
    <div
      className="px-group-frame"
      style={{
        width: data.width,
        height: data.height,
        borderColor: data.color,
        backgroundColor: `${data.color}14`,
      }}
      data-testid={`group-frame-${data.groupId}`}
    >
      <div className="px-group-frame__head" style={{ borderBottomColor: `${data.color}55` }}>
        <span className="px-group-frame__dot" style={{ backgroundColor: data.color }} />
        <span className="px-group-frame__label">{data.label}</span>
        <span className="px-caption">({data.memberCount})</span>
        <div className="px-grow" />
        <button
          type="button"
          className="px-group-frame__btn"
          disabled={!data.editable}
          onClick={(e) => {
            e.stopPropagation();
            data.onToggleCollapse(data.groupId);
          }}
          title="グループを折りたたむ"
          data-testid={`group-collapse-${data.groupId}`}
        >
          畳む
        </button>
        <button
          type="button"
          className="px-group-frame__btn"
          disabled={!data.editable}
          onClick={(e) => {
            e.stopPropagation();
            data.onRemoveGroup(data.groupId);
          }}
          title="グループを解除（ノードは残ります）"
          data-testid={`group-remove-${data.groupId}`}
        >
          <TrashIcon size={12} />
        </button>
      </div>
    </div>
  );
}

function PxGroupCollapsedNode({ data }: NodeProps<Node<PxGroupData, "pxGroupCollapsed">>) {
  return (
    <div
      className="px-group-collapsed"
      style={{ borderColor: data.color, backgroundColor: `${data.color}22` }}
      data-testid={`group-collapsed-${data.groupId}`}
    >
      <Handle id="in" type="target" position={Position.Left} style={{ width: 9, height: 9, background: data.color }} />
      <Handle id="out" type="source" position={Position.Right} style={{ width: 9, height: 9, background: data.color }} />
      <div className="px-group-frame__head" style={{ borderBottom: "none" }}>
        <span className="px-group-frame__dot" style={{ backgroundColor: data.color }} />
        <span className="px-group-frame__label">{data.label}</span>
        <Badge tone="neutral">{data.memberCount} ノード</Badge>
        <button
          type="button"
          className="px-group-frame__btn"
          disabled={!data.editable}
          onClick={(e) => {
            e.stopPropagation();
            data.onToggleCollapse(data.groupId);
          }}
          title="グループを展開"
          data-testid={`group-expand-${data.groupId}`}
        >
          展開
        </button>
      </div>
    </div>
  );
}

const NODE_TYPES = {
  pxNode: PxFlowNode,
  pxGroup: PxGroupFrameNode,
  pxGroupCollapsed: PxGroupCollapsedNode,
};

function pointToSegmentDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function canInsertOnEdge(type: string): boolean {
  if (type.startsWith("output.")) return false;
  const def = NODE_MAP.get(type);
  return def !== undefined && Object.keys(def.inputs).length > 0;
}

function GraphCanvasInner({
  model,
  text,
  editable,
  frame,
  onFrameChange,
  bg,
  changedNodes,
  decodedImages,
  styles,
  extendsGraphs,
  onEdit,
}: GraphScreenProps) {
  const rf = useReactFlow();
  const [rawSelectedIds, setSelectedIds] = useState<string[]>([]);
  const liveNodeIds = useMemo(() => new Set(model.rawNodes.map((n) => n.id)), [model.rawNodes]);
  // 折りたたまれているグループ所属ノード集合（nodeId -> collapsedGroup）
  const collapsedMemberMap = useMemo(() => {
    const map = new Map<string, RawGroupInfo>();
    for (const grp of model.groups) {
      if (!grp.collapsed) continue;
      for (const nid of grp.nodes) {
        if (!map.has(nid)) map.set(nid, grp);
      }
    }
    return map;
  }, [model.groups]);
  const selectedIds = useMemo(
    () => rawSelectedIds.filter((id) => liveNodeIds.has(id) && !collapsedMemberMap.has(id)),
    [rawSelectedIds, liveNodeIds, collapsedMemberMap],
  );
  useEffect(() => {
    setSelectedIds((prev) => {
      const next = prev.filter((id) => liveNodeIds.has(id) && !collapsedMemberMap.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [liveNodeIds, collapsedMemberMap]);
  const selectedId = selectedIds[selectedIds.length - 1] ?? null;
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [dropHoverEdgeId, setDropHoverEdgeId] = useState<string | null>(null);
  const [draggingPaletteType, setDraggingPaletteType] = useState<string | null>(null);

  // 左ノードパレット状態
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [openCats, setOpenCats] = useState<Record<string, boolean>>({
    draw: true,
    pixel: true,
    xform: true,
    composite: true,
    pattern: false,
    vfx: false,
    image: false,
    output: false,
  });

  // グループ化 & 部品化ポップオーバー状態
  const [groupFormOpen, setGroupFormOpen] = useState(false);
  const [groupLabel, setGroupLabel] = useState("");
  const [groupColor, setGroupColor] = useState<string>(GROUP_COLOR_SWATCHES[0]);
  const [partFormOpen, setPartFormOpen] = useState(false);
  const [partName, setPartName] = useState("");
  const [partLabel, setPartLabel] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);

  const thumbnails = useMemo(() => renderNodeThumbnails(model.compiled, frame), [model.compiled, frame]);
  const changedSet = useMemo(() => new Set(changedNodes), [changedNodes]);

  const [dragPositions, setDragPositions] = useState<Record<string, [number, number]>>({});

  const toggleBypass = useCallback(
    (id: string, next: boolean) => {
      if (!editable) return;
      onEdit({
        label: `ノード "${id}" を${next ? "バイパス" : "有効化"}`,
        node: id,
        apply: (src) => setNodeDisabled(src, id, next),
      });
    },
    [editable, onEdit],
  );

  const toggleGroupCollapse = useCallback(
    (gid: string) => {
      if (!editable) return;
      const grp = model.groups.find((g) => g.id === gid);
      if (!grp) return;
      const willCollapse = !grp.collapsed;
      if (willCollapse) {
        const hiddenSet = new Set(grp.nodes);
        setSelectedIds((prev) => prev.filter((id) => !hiddenSet.has(id)));
      }
      onEdit({
        label: `グループ "${grp.label}" を${grp.collapsed ? "展開" : "折りたたみ"}`,
        apply: (src) =>
          setGroup(src, gid, {
            label: grp.label,
            ...(grp.color ? { color: grp.color } : {}),
            nodes: grp.nodes,
            collapsed: willCollapse,
          }),
      });
    },
    [editable, model.groups, onEdit],
  );

  const handleRemoveGroup = useCallback(
    (gid: string) => {
      if (!editable) return;
      onEdit({
        label: `グループ "${gid}" を解除`,
        apply: (src) => removeGroup(src, gid),
      });
    },
    [editable, onEdit],
  );

  // M キーで選択ノードを非破壊バイパス切替（モーダル開中・IME変換中・編集中・長押しリピートは無視）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.isComposing || !editable) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key.toLowerCase() === "m" && selectedIds.length > 0) {
        const targets = selectedIds
          .map((id) => model.rawNodes.find((n) => n.id === id))
          .filter((n): n is NonNullable<typeof n> => Boolean(n && !n.type.startsWith("output.")));
        if (targets.length === 0) return;
        e.preventDefault();
        const nextDisabled = targets.some((t) => !t.disabled);
        onEdit({
          label: `選択ノード (${targets.length}) を${nextDisabled ? "バイパス" : "有効化"}`,
          apply: (src) => {
            let cur = src;
            for (const t of targets) cur = setNodeDisabled(cur, t.id, nextDisabled);
            return cur;
          },
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editable, selectedIds, model.rawNodes, onEdit]);

  // 選択ノードの上流・下流セット（ハイライト用）
  const connectedSet = useMemo(() => {
    if (!selectedId) return null;
    const set = new Set<string>([selectedId]);
    const upstream = new Map<string, string[]>();
    const downstream = new Map<string, string[]>();
    for (const n of model.rawNodes) {
      const deps = [...Object.values(n.inputs), ...n.layers.map((l) => l.in)];
      upstream.set(n.id, deps);
      for (const d of deps) {
        const list = downstream.get(d) ?? [];
        list.push(n.id);
        downstream.set(d, list);
      }
    }
    const walk = (start: string, adj: Map<string, string[]>) => {
      const stack = [start];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        for (const nxt of adj.get(cur) ?? []) {
          if (!set.has(nxt)) {
            set.add(nxt);
            stack.push(nxt);
          }
        }
      }
    };
    walk(selectedId, upstream);
    walk(selectedId, downstream);
    return set;
  }, [selectedId, model.rawNodes]);

  const effectivePositions = useMemo(() => {
    const map = new Map<string, [number, number]>();
    for (const n of model.rawNodes) {
      map.set(n.id, dragPositions[n.id] ?? model.positions[n.id] ?? [0, 0]);
    }
    return map;
  }, [model.rawNodes, model.positions, dragPositions]);

  const flowNodes: AnyFlowNode[] = useMemo(() => {
    const out: AnyFlowNode[] = [];
    const selSet = new Set(selectedIds);

    // 1. グループフレーム／折りたたみノード
    for (const grp of model.groups) {
      const memberPositions = grp.nodes
        .map((nid) => effectivePositions.get(nid))
        .filter((p): p is [number, number] => p !== undefined);
      if (memberPositions.length === 0) continue;
      const color = grp.color ?? "#5fcde4";

      if (grp.collapsed) {
        const cx = memberPositions.reduce((s, p) => s + p[0], 0) / memberPositions.length;
        const cy = memberPositions.reduce((s, p) => s + p[1], 0) / memberPositions.length;
        out.push({
          id: `group:${grp.id}`,
          type: "pxGroupCollapsed",
          position: { x: Math.round(cx), y: Math.round(cy) },
          draggable: false,
          selectable: false,
          data: {
            groupId: grp.id,
            label: grp.label,
            color,
            memberCount: memberPositions.length,
            width: 210,
            height: 52,
            collapsed: true,
            editable,
            onToggleCollapse: toggleGroupCollapse,
            onRemoveGroup: handleRemoveGroup,
          },
        });
      } else {
        const minX = Math.min(...memberPositions.map((p) => p[0])) - 18;
        const minY = Math.min(...memberPositions.map((p) => p[1])) - 40;
        const maxX = Math.max(...memberPositions.map((p) => p[0] + NODE_W)) + 18;
        const maxY = Math.max(...memberPositions.map((p) => p[1] + NODE_H)) + 18;
        out.push({
          id: `group:${grp.id}`,
          type: "pxGroup",
          position: { x: minX, y: minY },
          draggable: false,
          selectable: false,
          zIndex: -1,
          style: { pointerEvents: "none" },
          data: {
            groupId: grp.id,
            label: grp.label,
            color,
            memberCount: memberPositions.length,
            width: Math.max(240, maxX - minX),
            height: Math.max(150, maxY - minY),
            collapsed: false,
            editable,
            onToggleCollapse: toggleGroupCollapse,
            onRemoveGroup: handleRemoveGroup,
          },
        });
      }
    }

    // 2. 通常ノード（折りたたみグループ内メンバーは非表示）
    for (const n of model.rawNodes) {
      if (collapsedMemberMap.has(n.id)) continue;
      const def = NODE_MAP.get(n.type);
      const partIn = n.type.startsWith("part.")
        ? (model.partInputs[n.type.slice("part.".length)] ?? [])
        : [];
      const inputPorts = def ? Object.keys(def.inputs) : partIn;
      const pos = effectivePositions.get(n.id) ?? [0, 0];
      out.push({
        id: n.id,
        type: "pxNode",
        position: { x: pos[0], y: pos[1] },
        selected: selSet.has(n.id),
        data: {
          id: n.id,
          type: n.type,
          comment: typeof n.raw.comment === "string" ? n.raw.comment : "",
          inputPorts,
          hasLayers: n.type === "composite.layers",
          isOutput: n.type.startsWith("output."),
          disabled: n.disabled,
          editable,
          buffer: thumbnails.get(n.id),
          bg,
          pixelStats: summarizeBuffer(thumbnails.get(n.id)),
          changed: changedSet.has(n.id),
          dimmed: connectedSet !== null && !connectedSet.has(n.id),
          onToggleBypass: toggleBypass,
        },
      });
    }
    return out;
  }, [
    model.groups,
    model.rawNodes,
    model.compiled,
    effectivePositions,
    collapsedMemberMap,
    selectedIds,
    editable,
    thumbnails,
    bg,
    changedSet,
    connectedSet,
    toggleBypass,
    toggleGroupCollapse,
    handleRemoveGroup,
  ]);

  const { flowEdges, edgeMetaMap } = useMemo(() => {
    const list: Edge[] = [];
    const meta = new Map<string, EdgeMeta>();
    const dedupeCollapsed = new Set<string>();

    const pushEdge = (
      id: string,
      rawSrc: string,
      rawTgt: string,
      targetInput: string,
      layerIndex?: number,
      label?: string,
    ) => {
      const srcGrp = collapsedMemberMap.get(rawSrc);
      const tgtGrp = collapsedMemberMap.get(rawTgt);
      if (srcGrp && tgtGrp && srcGrp.id === tgtGrp.id) return; // 折りたたみグループ内部エッジは隠す
      const visSrc = srcGrp ? `group:${srcGrp.id}` : rawSrc;
      const visTgt = tgtGrp ? `group:${tgtGrp.id}` : rawTgt;
      const visTargetHandle = tgtGrp ? "in" : targetInput;
      const isRerouted = Boolean(srcGrp || tgtGrp);
      if (isRerouted) {
        const key = `${visSrc}->${visTgt}:${visTargetHandle}`;
        if (dedupeCollapsed.has(key)) return;
        dedupeCollapsed.add(key);
      } else {
        meta.set(id, { id, sourceId: rawSrc, targetId: rawTgt, targetInput, ...(layerIndex !== undefined ? { layerIndex } : {}) });
      }
      const active = connectedSet === null || (connectedSet.has(rawSrc) && connectedSet.has(rawTgt));
      const isHighlighted = !isRerouted && (id === selectedEdgeId || id === dropHoverEdgeId);
      list.push({
        id,
        source: visSrc,
        sourceHandle: "out",
        target: visTgt,
        targetHandle: visTargetHandle,
        label,
        animated: rawTgt === selectedId || isHighlighted,
        style: {
          stroke: isHighlighted ? "#feae34" : active ? "var(--primary)" : "var(--border-strong)",
          strokeWidth: isHighlighted ? 3.2 : active ? 2 : 1.2,
          opacity: isHighlighted || active ? 1 : 0.35,
        },
      });
    };

    for (const n of model.rawNodes) {
      for (const [inName, srcId] of Object.entries(n.inputs)) {
        pushEdge(`in:${srcId}->${n.id}:${inName}`, srcId, n.id, inName);
      }
      for (const layer of n.layers) {
        pushEdge(
          `layer:${layer.index}:${layer.in}->${n.id}`,
          layer.in,
          n.id,
          "layers",
          layer.index,
          layer.mode !== "normal" ? layer.mode : undefined,
        );
      }
    }
    return { flowEdges: list, edgeMetaMap: meta };
  }, [model.rawNodes, collapsedMemberMap, connectedSet, selectedId, selectedEdgeId, dropHoverEdgeId]);

  const findNearestEdgeMeta = useCallback(
    (flowX: number, flowY: number): EdgeMeta | null => {
      let best: EdgeMeta | null = null;
      let bestDist = 34;
      for (const meta of edgeMetaMap.values()) {
        const sp = effectivePositions.get(meta.sourceId);
        const tp = effectivePositions.get(meta.targetId);
        if (!sp || !tp) continue;
        const dist = pointToSegmentDist(flowX, flowY, sp[0] + NODE_W, sp[1] + NODE_H / 2, tp[0], tp[1] + NODE_H / 2);
        if (dist < bestDist) {
          bestDist = dist;
          best = meta;
        }
      }
      return best;
    },
    [edgeMetaMap, effectivePositions],
  );

  const handleInsertOnEdge = useCallback(
    (edgeMeta: EdgeMeta, newType: string, dropPos?: [number, number]) => {
      if (!editable) return;
      setActionError(null);
      try {
        let insertedId = "";
        onEdit({
          label: `${edgeMeta.sourceId} → ${edgeMeta.targetId} へ ${newType} を挿入`,
          apply: (src) => {
            const res = insertNodeOnEdge(
              src,
              edgeMeta.sourceId,
              edgeMeta.targetId,
              edgeMeta.targetInput,
              newType,
              edgeMeta.layerIndex,
            );
            insertedId = res.id;
            if (dropPos) {
              return setLayout(res.text, { [res.id]: [Math.round(dropPos[0] - NODE_W / 2), Math.round(dropPos[1] - NODE_H / 2)] });
            }
            const sp = effectivePositions.get(edgeMeta.sourceId);
            const tp = effectivePositions.get(edgeMeta.targetId);
            if (sp && tp) {
              return setLayout(res.text, { [res.id]: [Math.round((sp[0] + tp[0]) / 2), Math.round((sp[1] + tp[1]) / 2)] });
            }
            return res.text;
          },
        });
        if (insertedId) setSelectedIds([insertedId]);
        setSelectedEdgeId(null);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      }
    },
    [editable, effectivePositions, onEdit],
  );

  const handleNodesChange = (changes: NodeChange<AnyFlowNode>[]) => {
    const committed: Record<string, [number, number]> = {};
    const removedNodeIds: string[] = [];
    const nextSel = new Set(selectedIds);
    let selChanged = false;

    for (const ch of changes) {
      if (ch.type === "position" && ch.position && !ch.id.startsWith("group:")) {
        if (ch.dragging) {
          setDragPositions((prev) => ({ ...prev, [ch.id]: [ch.position!.x, ch.position!.y] }));
        } else {
          committed[ch.id] = [ch.position.x, ch.position.y];
          setDragPositions((prev) => {
            const copy = { ...prev };
            delete copy[ch.id];
            return copy;
          });
        }
      } else if (ch.type === "select" && !ch.id.startsWith("group:")) {
        selChanged = true;
        if (ch.selected && liveNodeIds.has(ch.id) && !collapsedMemberMap.has(ch.id)) nextSel.add(ch.id);
        else nextSel.delete(ch.id);
      } else if (ch.type === "remove" && editable && !ch.id.startsWith("group:")) {
        removedNodeIds.push(ch.id);
        nextSel.delete(ch.id);
        selChanged = true;
      }
    }
    if (removedNodeIds.length > 0 && editable) {
      const uniqueIds = [...new Set(removedNodeIds)];
      onEdit({
        label: uniqueIds.length === 1 ? `ノード "${uniqueIds[0]}" を削除` : `${uniqueIds.length} 個のノードを削除`,
        apply: (src) => {
          let cur = src;
          for (const nid of uniqueIds) {
            try {
              cur = removeNode(cur, nid);
            } catch {
              // 既に削除済み・存在しないノードは無視
            }
          }
          return cur;
        },
      });
    }
    if (selChanged) {
      setSelectedIds([...nextSel]);
      if (nextSel.size > 0) setSelectedEdgeId(null);
    }
    if (editable && Object.keys(committed).length > 0) {
      onEdit({
        label: "ノード位置を変更",
        mergeKey: "layout",
        apply: (src) => setLayout(src, committed),
      });
    }
  };

  const handleEdgesChange = (changes: EdgeChange[]) => {
    if (!editable) return;
    const removedMetas: EdgeMeta[] = [];
    for (const ch of changes) {
      if (ch.type !== "remove") continue;
      const meta = edgeMetaMap.get(ch.id);
      if (meta) removedMetas.push(meta);
    }
    if (removedMetas.length === 0) return;

    // 複数レイヤーエッジ同時削除時は target ごとに layerIndex 降順で削除し、インデックスズレによる誤削除を防ぐ
    const layerRemovals = removedMetas
      .filter((m): m is EdgeMeta & { layerIndex: number } => m.targetInput === "layers" && m.layerIndex !== undefined)
      .sort((a, b) => (a.targetId === b.targetId ? b.layerIndex - a.layerIndex : a.targetId < b.targetId ? -1 : 1));
    const portRemovals = removedMetas.filter((m) => !(m.targetInput === "layers" && m.layerIndex !== undefined));

    onEdit({
      label:
        removedMetas.length === 1
          ? `${removedMetas[0]!.targetId}.${removedMetas[0]!.targetInput} の接続を解除`
          : `${removedMetas.length} 本の接続を解除`,
      apply: (src) => {
        let cur = src;
        for (const m of layerRemovals) {
          // 現在の CST 上で対象インデックスの接続元が一致する場合のみ削除
          const parsed = parseJson(cur).value;
          const nodesObj = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as JsonObject).nodes : null;
          const tNode =
            nodesObj && typeof nodesObj === "object" && !Array.isArray(nodesObj) ? (nodesObj as JsonObject)[m.targetId] : null;
          const layersVal = tNode && typeof tNode === "object" && !Array.isArray(tNode) ? (tNode as JsonObject).layers : null;
          if (!Array.isArray(layersVal) || m.layerIndex < 0 || m.layerIndex >= layersVal.length) continue;
          const item = layersVal[m.layerIndex];
          const curSource =
            typeof item === "string"
              ? item
              : item && typeof item === "object" && !Array.isArray(item) && typeof (item as JsonObject).in === "string"
                ? ((item as JsonObject).in as string)
                : null;
          if (curSource !== m.sourceId) continue;
          cur = removeLayer(cur, m.targetId, m.layerIndex);
        }
        for (const m of portRemovals) {
          cur = connectInput(cur, m.targetId, m.targetInput, null);
        }
        return cur;
      },
    });
  };

  const handleConnect = (conn: Connection) => {
    if (!editable || !conn.source || !conn.target) return;
    if (conn.source.startsWith("group:") || conn.target.startsWith("group:")) return;
    const targetNode = model.rawNodes.find((n) => n.id === conn.target);
    if (!targetNode) return;
    setActionError(null);
    try {
      if (targetNode.type === "composite.layers") {
        onEdit({
          label: `${conn.source} を ${conn.target} のレイヤーへ接続`,
          node: conn.target,
          apply: (src) => addLayer(src, conn.target!, conn.source!),
        });
      } else {
        const def = NODE_MAP.get(targetNode.type);
        const partIn = targetNode.type.startsWith("part.")
          ? (model.partInputs[targetNode.type.slice("part.".length)] ?? [])
          : [];
        const port = conn.targetHandle ?? Object.keys(def?.inputs ?? {})[0] ?? partIn[0];
        if (!port) return;
        onEdit({
          label: `${conn.source} を ${conn.target}.${port} へ接続`,
          node: conn.target,
          apply: (src) => connectInput(src, conn.target!, port, conn.source!),
        });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  // パレットからの D&D 処理
  const handlePaneDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!editable) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const type = draggingPaletteType;
    if (type && canInsertOnEdge(type)) {
      const flowPos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const near = findNearestEdgeMeta(flowPos.x, flowPos.y);
      setDropHoverEdgeId(near ? near.id : null);
    } else {
      setDropHoverEdgeId(null);
    }
  };

  const handlePaneDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const type = e.dataTransfer.getData("application/pxgraph-node-type") || draggingPaletteType;
    setDraggingPaletteType(null);
    setDropHoverEdgeId(null);
    if (!editable || !type || !NODE_MAP.has(type)) return;

    const flowPos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    if (canInsertOnEdge(type)) {
      const near = findNearestEdgeMeta(flowPos.x, flowPos.y);
      if (near) {
        handleInsertOnEdge(near, type, [flowPos.x, flowPos.y]);
        return;
      }
    }
    let addedId = "";
    onEdit({
      label: `${type} ノードを追加`,
      apply: (src) => {
        const res = addNode(src, type);
        addedId = res.id;
        return setLayout(res.text, { [res.id]: [Math.round(flowPos.x - NODE_W / 2), Math.round(flowPos.y - NODE_H / 2)] });
      },
    });
    if (addedId) setSelectedIds([addedId]);
  };

  // 検索フィルタ付きノードパレット一覧
  const groupedNodes = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    const groups = new Map<string, NodeDef[]>();
    for (const def of ALL_NODES) {
      if (q) {
        const hay = `${def.type} ${def.summary}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const cat = nodeCategory(def.type);
      const list = groups.get(cat) ?? [];
      list.push(def);
      groups.set(cat, list);
    }
    return [...groups.entries()];
  }, [paletteQuery]);

  // extends 継承後の全ノード ID・部品名・ピン留め参照を予約集合として構築（CLI `part extract` 同一基準）
  const partExtractOpts = useMemo(() => {
    const cg = model.compiled;
    if (!cg) return undefined;
    const reservedIds = new Set<string>([...cg.nodes.keys(), ...cg.partInstances.keys()]);
    const reservedPartNames = new Set<string>(cg.parts.keys());
    const pinnedNodeIds = new Set<string>();
    for (const pl of cg.parallax) pinnedNodeIds.add(pl.node);
    for (const sl of cg.slots) pinnedNodeIds.add(sl.node);
    for (const hb of cg.hitboxes) {
      if (hb.node) pinnedNodeIds.add(hb.node);
    }
    return { reservedIds, reservedPartNames, pinnedNodeIds };
  }, [model.compiled]);

  // 選択中ノード群に対する partPlan 事前評価（ポップオーバー開時のみ計算）
  const partPlanPreview = useMemo(() => {
    if (!partFormOpen || selectedIds.length === 0) return { ok: false as const, error: "ノードを選択してください" };
    try {
      const plan = partPlan(text, selectedIds, partExtractOpts);
      return { ok: true as const, plan };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [partFormOpen, text, selectedIds, partExtractOpts]);

  // 選択エッジがグループ折りたたみ等で無効化されていたらクリア
  useEffect(() => {
    if (selectedEdgeId && !edgeMetaMap.has(selectedEdgeId)) {
      setSelectedEdgeId(null);
    }
  }, [selectedEdgeId, edgeMetaMap]);

  const handleCreateGroup = () => {
    if (!editable || selectedIds.length === 0) return;
    setActionError(null);
    const lbl = groupLabel.trim() || "グループ";
    const existingIds = new Set(model.groups.map((g) => g.id));
    let gid = "group1";
    for (let i = 1; existingIds.has(gid); i++) gid = `group${i}`;
    try {
      onEdit({
        label: `グループ "${lbl}" を作成`,
        apply: (src) => setGroup(src, gid, { label: lbl, color: groupColor, nodes: selectedIds }),
      });
      setGroupFormOpen(false);
      setGroupLabel("");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExtractPart = () => {
    if (!editable || !partPlanPreview.ok) return;
    setActionError(null);
    const rawName = partName.trim() || `${selectedIds[selectedIds.length - 1] ?? "sub"}Part`;
    const cleanName = rawName.startsWith("part.") ? rawName.slice("part.".length) : rawName;
    try {
      // 事前に抽出と再コンパイル検証を行い、継承衝突・循環エラー時は保存しない
      const candidate = extractPartCst(text, selectedIds, cleanName, partLabel.trim() || undefined, partExtractOpts);
      const check = compileGraphText(candidate.text, {
        loadImage: (relPath) => decodedImages?.get(relPath) ?? { error: `画像 "${relPath}" が見つかりません。` },
        loadStyle: (relPath) => {
          const hit = styles?.[relPath];
          return hit !== undefined ? hit : { error: `共有スタイル "${relPath}" が見つかりません。` };
        },
        loadGraph: (relPath) => {
          const hit = extendsGraphs?.[relPath];
          return hit !== undefined ? { text: hit, resolvedPath: relPath } : { error: `親グラフ "${relPath}" が見つかりません。` };
        },
      });
      if (!check.graph) {
        const first = check.issues.find((i) => i.severity === "error");
        setActionError(first ? `部品抽出後に検証エラーが発生したため中止しました: ${first.code} ${first.message}` : "部品抽出後の再検証に失敗しました。");
        return;
      }
      let instId = "";
      onEdit({
        label: `部品 "part.${cleanName}" へ抽出`,
        apply: (src) => {
          const res = extractPartCst(src, selectedIds, cleanName, partLabel.trim() || undefined, partExtractOpts);
          instId = res.id;
          return res.text;
        },
      });
      if (instId) setSelectedIds([instId]);
      setPartFormOpen(false);
      setPartName("");
      setPartLabel("");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const selectedNode = model.rawNodes.find((n) => n.id === selectedId) ?? null;
  const selectedEdgeMeta = selectedEdgeId ? edgeMetaMap.get(selectedEdgeId) ?? null : null;
  const previewNodeId = selectedId ?? model.compiled?.outputs[0] ?? null;
  const previewBuf = previewNodeId ? thumbnails.get(previewNodeId) : undefined;
  const floatCanvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (floatCanvasRef.current && previewBuf) blitBufferToCanvas(floatCanvasRef.current, previewBuf);
  }, [previewBuf]);

  const insertableFilterNodes = useMemo(
    () => ALL_NODES.filter((d) => canInsertOnEdge(d.type)),
    [],
  );

  return (
    <div className="px-main">
      {/* Phase 35: 左・検索可能折りたたみノードパレット */}
      {paletteOpen && (
        <aside className="px-palette-pane" data-testid="node-palette">
          <div className="px-palette-pane__head">
            <span className="px-field__label">ノードパレット ({ALL_NODES.length})</span>
            <button
              type="button"
              className="px-caption"
              style={{ border: 0, background: "transparent", cursor: "pointer" }}
              onClick={() => setPaletteOpen(false)}
              title="パレットを閉じる"
            >
              ✕
            </button>
          </div>
          <div className="px-palette-pane__search">
            <input
              type="search"
              className="px-text-input"
              placeholder="ノード検索 (例: outline, shade, vfx...)"
              value={paletteQuery}
              onChange={(e) => setPaletteQuery(e.target.value)}
              aria-label="ノードパレット検索"
              data-testid="node-palette-search"
            />
          </div>
          <div className="px-palette-pane__list" data-testid="graph-add-node-menu">
            {groupedNodes.map(([cat, defs]) => {
              const isOpen = paletteQuery.trim().length > 0 || openCats[cat] === true;
              const accent = CATEGORY_COLORS[cat] ?? "#8b9bb4";
              return (
                <div key={cat} className="px-palette-cat">
                  <button
                    type="button"
                    className="px-palette-cat__head"
                    onClick={() => setOpenCats((prev) => ({ ...prev, [cat]: !prev[cat] }))}
                    aria-expanded={isOpen}
                  >
                    {isOpen ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
                    <span className="px-node__cat" style={{ backgroundColor: accent }} />
                    <span>{CATEGORY_LABELS[cat] ?? cat}</span>
                    <span className="px-caption">({defs.length})</span>
                  </button>
                  {isOpen && (
                    <div className="px-palette-cat__items">
                      {defs.map((def) => (
                        <button
                          key={def.type}
                          type="button"
                          draggable={editable}
                          disabled={!editable}
                          className="px-palette-item"
                          title={`${def.type}: ${def.summary}（クリックで追加／ドラッグで任意位置・エッジ上へ挿入）`}
                          data-testid={`palette-node-${def.type}`}
                          onDragStart={(e) => {
                            e.dataTransfer.setData("application/pxgraph-node-type", def.type);
                            e.dataTransfer.effectAllowed = "copy";
                            setDraggingPaletteType(def.type);
                          }}
                          onDragEnd={() => {
                            setDraggingPaletteType(null);
                            setDropHoverEdgeId(null);
                          }}
                          onClick={() => {
                            let addedId = "";
                            onEdit({
                              label: `${def.type} ノードを追加`,
                              apply: (src) => {
                                const res = addNode(src, def.type);
                                addedId = res.id;
                                return res.text;
                              },
                            });
                            if (addedId) setSelectedIds([addedId]);
                          }}
                        >
                          <span className="px-mono px-palette-item__type">{def.type}</span>
                          <span className="px-palette-item__sum">{def.summary}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {groupedNodes.length === 0 && <p className="px-empty">一致するノードがありません。</p>}
          </div>
        </aside>
      )}

      <div className="px-stage">
        <div className="px-head">
          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={paletteOpen}
            onClick={() => setPaletteOpen((v) => !v)}
            data-testid="graph-add-node-btn"
          >
            <PlusIcon size={14} /> パレット
          </button>

          <Button
            size="sm"
            disabled={!editable}
            onClick={() =>
              onEdit({
                label: "ノードを自動整列",
                apply: (src) => clearLayout(src),
              })
            }
          >
            <LayoutIcon size={14} /> 自動整列
          </Button>
          <Button size="sm" onClick={() => void rf.fitView({ padding: 0.2 })}>
            全体を表示
          </Button>

          {/* グループ化ボタン */}
          <div style={{ position: "relative" }}>
            <Button
              size="sm"
              disabled={!editable || selectedIds.length === 0}
              onClick={() => {
                setPartFormOpen(false);
                setActionError(null);
                setGroupFormOpen((v) => !v);
              }}
              data-testid="btn-group-selected"
              title="選択中のノードをグループにまとめる"
            >
              グループ化 ({selectedIds.length})
            </Button>
            {groupFormOpen && (
              <div className="px-popover" data-testid="group-create-popover">
                <div className="px-field">
                  <span className="px-field__label">グループ名</span>
                  <input
                    className="px-text-input"
                    placeholder="例: 輪郭・影パス"
                    value={groupLabel}
                    onChange={(e) => setGroupLabel(e.target.value)}
                    data-testid="group-label-input"
                  />
                </div>
                <div className="px-row" style={{ gap: 4 }}>
                  {GROUP_COLOR_SWATCHES.map((col) => (
                    <button
                      key={col}
                      type="button"
                      className="px-chip"
                      style={{ backgroundColor: col }}
                      aria-pressed={groupColor === col}
                      onClick={() => setGroupColor(col)}
                    />
                  ))}
                </div>
                <div className="px-row" style={{ justifyContent: "flex-end" }}>
                  <Button size="sm" variant="ghost" onClick={() => setGroupFormOpen(false)}>
                    閉じる
                  </Button>
                  <Button size="sm" variant="primary" onClick={handleCreateGroup} data-testid="group-create-submit">
                    作成
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* 部品化 (part extract) ボタン */}
          <div style={{ position: "relative" }}>
            <Button
              size="sm"
              disabled={!editable || selectedIds.length === 0}
              onClick={() => {
                setGroupFormOpen(false);
                setActionError(null);
                setPartFormOpen((v) => !v);
              }}
              data-testid="btn-extract-part"
              title="選択中の単一出口ノード群を再利用可能な part へ抽出"
            >
              部品化
            </Button>
            {partFormOpen && (
              <div className="px-popover" data-testid="part-extract-popover">
                {partPlanPreview.ok ? (
                  <>
                    <span className="px-caption">
                      出口: <b className="px-mono">{partPlanPreview.plan.out}</b> / 入力:{" "}
                      {partPlanPreview.plan.inputs.length > 0
                        ? partPlanPreview.plan.inputs.map((i) => i.name).join(", ")
                        : "なし"}
                    </span>
                    <div className="px-field">
                      <span className="px-field__label">部品名（英小文字始まり）</span>
                      <input
                        className="px-text-input px-text-input--mono"
                        placeholder="例: shadePass"
                        value={partName}
                        onChange={(e) => setPartName(e.target.value)}
                        data-testid="part-name-input"
                      />
                    </div>
                    <div className="px-field">
                      <span className="px-field__label">表示名（任意）</span>
                      <input
                        className="px-text-input"
                        placeholder="例: 影付け仕上げ"
                        value={partLabel}
                        onChange={(e) => setPartLabel(e.target.value)}
                      />
                    </div>
                    <div className="px-row" style={{ justifyContent: "flex-end" }}>
                      <Button size="sm" variant="ghost" onClick={() => setPartFormOpen(false)}>
                        閉じる
                      </Button>
                      <Button size="sm" variant="primary" onClick={handleExtractPart} data-testid="part-extract-submit">
                        抽出して置換
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <span className="px-caption" style={{ color: "var(--danger)" }}>
                      {partPlanPreview.error}
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => setPartFormOpen(false)}>
                      閉じる
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>

          {actionError && (
            <span className="px-caption" style={{ color: "var(--danger)" }}>
              {actionError}
            </span>
          )}

          <div className="px-grow" />
          {(model.compiled?.canvas.frames ?? 1) > 1 && onFrameChange && (
            <div className="px-row" style={{ gap: 4 }}>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  const total = model.compiled?.canvas.frames ?? 1;
                  onFrameChange((frame - 1 + total) % total);
                }}
              >
                ◀
              </Button>
              <span className="px-caption px-mono">
                F{frame + 1}/{model.compiled?.canvas.frames ?? 1}
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  const total = model.compiled?.canvas.frames ?? 1;
                  onFrameChange((frame + 1) % total);
                }}
              >
                ▶
              </Button>
            </div>
          )}
          <span className="px-caption">
            ノード {model.rawNodes.length} 個 · グループ {model.groups.length} · F{frame + 1}
          </span>
        </div>

        <div
          className="px-flow-wrap"
          onDragOver={handlePaneDragOver}
          onDrop={handlePaneDrop}
        >
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={NODE_TYPES}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={handleConnect}
            onNodeClick={(_e, n) => {
              if (n.id.startsWith("group:")) return;
              setSelectedEdgeId(null);
            }}
            onEdgeClick={(_e, edge) => {
              if (!edgeMetaMap.has(edge.id)) return;
              setSelectedEdgeId((prev) => (prev === edge.id ? null : edge.id));
            }}
            onPaneClick={() => {
              setSelectedIds([]);
              setSelectedEdgeId(null);
              setGroupFormOpen(false);
              setPartFormOpen(false);
            }}
            multiSelectionKeyCode={["Shift", "Meta", "Control"]}
            fitView
            fitViewOptions={{ padding: 0.22 }}
            minZoom={0.25}
            maxZoom={2}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={20} size={1} color="var(--border)" />
            <Controls showInteractive={false} />
          </ReactFlow>

          {/* Phase 35: 選択エッジ上へのクイックノード挿入バー */}
          {selectedEdgeMeta && editable && (
            <div className="px-edge-insert-bar" data-testid="edge-insert-bar">
              <span className="px-caption px-mono">
                エッジ挿入: {selectedEdgeMeta.sourceId} → {selectedEdgeMeta.targetId}
              </span>
              {QUICK_EDGE_INSERT_TYPES.map((t) => (
                <Button
                  key={t}
                  size="sm"
                  variant="secondary"
                  data-testid={`edge-insert-${t}`}
                  onClick={() => handleInsertOnEdge(selectedEdgeMeta, t)}
                >
                  + {t}
                </Button>
              ))}
              <select
                className="px-select-sm px-mono"
                value=""
                aria-label="エッジへ挿入するノードを選択"
                onChange={(e) => {
                  if (e.target.value) handleInsertOnEdge(selectedEdgeMeta, e.target.value);
                }}
              >
                <option value="">他ノードを選択…</option>
                {insertableFilterNodes.map((d) => (
                  <option key={d.type} value={d.type}>
                    {d.type}
                  </option>
                ))}
              </select>
              <Button size="sm" variant="ghost" onClick={() => setSelectedEdgeId(null)}>
                ✕
              </Button>
            </div>
          )}

          {previewBuf && (
            <div className="px-graph-float">
              <span className="px-caption px-mono">
                {selectedId ? `選択中: ${selectedId}` : `最終出力: ${previewNodeId}`}
              </span>
              <div className={`px-graph-float__canvas px-bg-${bg}`}>
                <canvas ref={floatCanvasRef} />
              </div>
            </div>
          )}
        </div>
      </div>

      <Inspector
        model={model}
        node={selectedNode}
        editable={editable}
        onEdit={onEdit}
        onSelectNode={(id) => setSelectedIds(id ? [id] : [])}
        onDuplicate={(id) => {
          let newId: string | null = null;
          onEdit({
            label: `ノード "${id}" を複製`,
            apply: (src) => {
              const res = duplicateNodes(src, [id]);
              newId = res.ids[0] ?? null;
              return res.text;
            },
          });
          if (newId) setSelectedIds([newId]);
        }}
      />
    </div>
  );
}

export function GraphScreen(props: GraphScreenProps) {
  return (
    <ReactFlowProvider>
      <GraphCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
