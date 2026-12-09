// グラフ画面（Graph Screen）: React Flow ノードグラフ + ライブドットサムネイル + インスペクタ。

import {
  ALL_NODES,
  NODE_MAP,
  addLayer,
  addNode,
  clearLayout,
  connectInput,
  duplicateNodes,
  removeLayer,
  removeNode,
  setLayout,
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
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button } from "../aizome/components";
import { blitBufferToCanvas, type PreviewBg } from "../model/canvas";
import { nodeCategory, renderNodeThumbnails, type GraphModel } from "../model/graph";
import type { EditOp } from "../sync/document";
import { Inspector } from "./Inspector";
import { LayoutIcon, PlusIcon } from "./icons";

export interface GraphScreenProps {
  model: GraphModel;
  editable: boolean;
  frame: number;
  onFrameChange?: (frame: number) => void;
  bg: PreviewBg;
  changedNodes: readonly string[];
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

interface PxNodeData extends Record<string, unknown> {
  id: string;
  type: string;
  comment: string;
  inputPorts: string[];
  hasLayers: boolean;
  isOutput: boolean;
  buffer: PixelBuffer | undefined;
  bg: PreviewBg;
  pixelStats: string;
  changed: boolean;
  dimmed: boolean;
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

function PxFlowNode({ data, selected }: NodeProps<Node<PxNodeData>>) {
  const cat = nodeCategory(data.type);
  const accent = CATEGORY_COLORS[cat] ?? "#8b9bb4";
  const ports = data.hasLayers ? ["layers"] : data.inputPorts;

  return (
    <div
      className={`px-node${selected ? " px-node--selected" : ""}${data.dimmed ? " px-node--dim" : ""}`}
      data-testid={`flow-node-${data.id}`}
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
        {data.changed && <Badge tone="warning">変更</Badge>}
        <span className="px-node__type">{data.type}</span>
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

const NODE_TYPES = { pxNode: PxFlowNode };

function GraphCanvasInner({ model, editable, frame, onFrameChange, bg, changedNodes, onEdit }: GraphScreenProps) {
  const rf = useReactFlow();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  const thumbnails = useMemo(() => renderNodeThumbnails(model.compiled, frame), [model.compiled, frame]);

  const changedSet = useMemo(() => new Set(changedNodes), [changedNodes]);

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

  const [dragPositions, setDragPositions] = useState<Record<string, [number, number]>>({});

  const flowNodes: Node<PxNodeData>[] = useMemo(() => {
    return model.rawNodes.map((n) => {
      const def = NODE_MAP.get(n.type);
      const pos = dragPositions[n.id] ?? model.positions[n.id] ?? [0, 0];
      return {
        id: n.id,
        type: "pxNode",
        position: { x: pos[0], y: pos[1] },
        selected: n.id === selectedId,
        data: {
          id: n.id,
          type: n.type,
          comment: typeof n.raw.comment === "string" ? n.raw.comment : "",
          inputPorts: def ? Object.keys(def.inputs) : [],
          hasLayers: n.type === "composite.layers",
          isOutput: n.type.startsWith("output."),
          buffer: thumbnails.get(n.id),
          bg,
          pixelStats: summarizeBuffer(thumbnails.get(n.id)),
          changed: changedSet.has(n.id),
          dimmed: connectedSet !== null && !connectedSet.has(n.id),
        },
      };
    });
  }, [model.rawNodes, model.positions, dragPositions, selectedId, thumbnails, bg, changedSet, connectedSet]);

  const flowEdges: Edge[] = useMemo(() => {
    const list: Edge[] = [];
    for (const n of model.rawNodes) {
      for (const [inName, srcId] of Object.entries(n.inputs)) {
        const active = connectedSet === null || (connectedSet.has(srcId) && connectedSet.has(n.id));
        list.push({
          id: `in:${srcId}->${n.id}:${inName}`,
          source: srcId,
          sourceHandle: "out",
          target: n.id,
          targetHandle: inName,
          animated: n.id === selectedId,
          style: { stroke: active ? "var(--primary)" : "var(--border-strong)", strokeWidth: active ? 2 : 1.2, opacity: active ? 1 : 0.35 },
        });
      }
      for (const layer of n.layers) {
        const active = connectedSet === null || (connectedSet.has(layer.in) && connectedSet.has(n.id));
        list.push({
          id: `layer:${layer.index}:${layer.in}->${n.id}`,
          source: layer.in,
          sourceHandle: "out",
          target: n.id,
          targetHandle: "layers",
          label: layer.mode !== "normal" ? layer.mode : undefined,
          animated: n.id === selectedId,
          style: { stroke: active ? "var(--primary)" : "var(--border-strong)", strokeWidth: active ? 2 : 1.2, opacity: active ? 1 : 0.35 },
        });
      }
    }
    return list;
  }, [model.rawNodes, connectedSet, selectedId]);

  const handleNodesChange = (changes: NodeChange<Node<PxNodeData>>[]) => {
    const committed: Record<string, [number, number]> = {};
    for (const ch of changes) {
      if (ch.type === "position" && ch.position) {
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
      } else if (ch.type === "select" && ch.selected) {
        setSelectedId(ch.id);
      } else if (ch.type === "remove" && editable) {
        onEdit({
          label: `ノード "${ch.id}" を削除`,
          node: ch.id,
          apply: (src) => removeNode(src, ch.id),
        });
        if (selectedId === ch.id) setSelectedId(null);
      }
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
    for (const ch of changes) {
      if (ch.type !== "remove") continue;
      if (ch.id.startsWith("in:")) {
        const rest = ch.id.slice(3);
        const [, targetPart] = rest.split("->");
        if (!targetPart) continue;
        const [targetId, inputName] = targetPart.split(":");
        if (!targetId || !inputName) continue;
        onEdit({
          label: `${targetId}.${inputName} の接続を解除`,
          node: targetId,
          apply: (src) => connectInput(src, targetId, inputName, null),
        });
      } else if (ch.id.startsWith("layer:")) {
        const parts = ch.id.slice(6).split(":");
        const idx = Number(parts[0]);
        const targetId = parts[1]?.split("->")[1];
        if (!targetId || !Number.isInteger(idx)) continue;
        onEdit({
          label: `${targetId} レイヤー ${idx} を削除`,
          node: targetId,
          apply: (src) => removeLayer(src, targetId, idx),
        });
      }
    }
  };

  const handleConnect = (conn: Connection) => {
    if (!editable || !conn.source || !conn.target) return;
    const targetNode = model.rawNodes.find((n) => n.id === conn.target);
    if (!targetNode) return;
    try {
      if (targetNode.type === "composite.layers") {
        onEdit({
          label: `${conn.source} を ${conn.target} のレイヤーへ接続`,
          node: conn.target,
          apply: (src) => addLayer(src, conn.target!, conn.source!),
        });
      } else {
        const def = NODE_MAP.get(targetNode.type);
        const port = conn.targetHandle ?? Object.keys(def?.inputs ?? {})[0];
        if (!port) return;
        onEdit({
          label: `${conn.source} を ${conn.target}.${port} へ接続`,
          node: conn.target,
          apply: (src) => connectInput(src, conn.target!, port, conn.source!),
        });
      }
    } catch {
      // 循環接続等は無視
    }
  };

  const groupedNodes = useMemo(() => {
    const groups = new Map<string, NodeDef[]>();
    for (const def of ALL_NODES) {
      const cat = nodeCategory(def.type);
      const list = groups.get(cat) ?? [];
      list.push(def);
      groups.set(cat, list);
    }
    return [...groups.entries()];
  }, []);

  const selectedNode = model.rawNodes.find((n) => n.id === selectedId) ?? null;
  const previewNodeId = selectedId ?? model.compiled?.outputs[0] ?? null;
  const previewBuf = previewNodeId ? thumbnails.get(previewNodeId) : undefined;
  const floatCanvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (floatCanvasRef.current && previewBuf) blitBufferToCanvas(floatCanvasRef.current, previewBuf);
  }, [previewBuf]);

  return (
    <div className="px-main">
      <div className="px-stage">
        <div className="px-head">
          <div style={{ position: "relative" }}>
            <Button
              size="sm"
              variant="primary"
              disabled={!editable}
              onClick={() => setAddMenuOpen((v) => !v)}
              data-testid="graph-add-node-btn"
            >
              <PlusIcon size={14} /> ノードを追加
            </Button>
            {addMenuOpen && (
              <div className="px-menu" data-testid="graph-add-node-menu">
                {groupedNodes.map(([cat, defs]) => (
                  <div key={cat}>
                    <div className="px-menu__group">{CATEGORY_LABELS[cat] ?? cat}</div>
                    {defs.map((def) => (
                      <button
                        key={def.type}
                        type="button"
                        className="px-menu__item px-mono"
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
                          if (addedId) setSelectedId(addedId);
                          setAddMenuOpen(false);
                        }}
                      >
                        <span>{def.type}</span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>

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
            ノード {model.rawNodes.length} 個 · フレーム {frame + 1}
          </span>
        </div>

        <div className="px-flow-wrap" onClick={() => addMenuOpen && setAddMenuOpen(false)}>
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={NODE_TYPES}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={handleConnect}
            onNodeClick={(_e, n) => setSelectedId(n.id)}
            onPaneClick={() => setSelectedId(null)}
            fitView
            fitViewOptions={{ padding: 0.22 }}
            minZoom={0.3}
            maxZoom={2}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={20} size={1} color="var(--border)" />
            <Controls showInteractive={false} />
          </ReactFlow>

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
        onSelectNode={setSelectedId}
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
          if (newId) setSelectedId(newId);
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
