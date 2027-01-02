// 調整画面の SVG オーバーレイ（グリッド・基準点・対称線・2Dライト・ギズモ・批評・ホバー枠）。

import type { critiqueRender } from "@pxgraph/core";
import type { PreviewBg } from "../../model/canvas";
import type { GizmoDragState, TouchTool } from "../../model/tune-state";
import type { GizmoData } from "./TuneShared";

type CritiqueReport = ReturnType<typeof critiqueRender>;

export interface TuneCanvasOverlayProps {
  width: number;
  height: number;
  anchor: readonly [number, number];
  effectiveZoom: number;
  bg: PreviewBg;
  editable: boolean;
  safeFrame: number;
  tool: TouchTool;
  showGrid: boolean;
  showTile3x3: boolean;
  showAnchor: boolean;
  mirrorX: boolean;
  light2d: boolean;
  lightPos: readonly [number, number];
  showGizmos: boolean;
  gizmoData: GizmoData | null;
  gizmoDrag: GizmoDragState | null;
  onStartGizmoDrag: (drag: GizmoDragState, pointerId?: number) => void;
  showCritiqueOverlay: boolean;
  critique: CritiqueReport | null;
  currentCrawlHits: ReadonlyArray<{ x: number; y: number; kind: string }>;
  hoverPx: { x: number; y: number; hex: string | null } | null;
}

export function TuneCanvasOverlay({
  width,
  height,
  anchor,
  effectiveZoom,
  bg,
  editable,
  safeFrame,
  tool,
  showGrid,
  showTile3x3,
  showAnchor,
  mirrorX,
  light2d,
  lightPos,
  showGizmos,
  gizmoData,
  gizmoDrag,
  onStartGizmoDrag,
  showCritiqueOverlay,
  critique,
  currentCrawlHits,
  hoverPx,
}: TuneCanvasOverlayProps) {
  const viewW = showTile3x3 ? width * 3 : width;
  const viewH = showTile3x3 ? height * 3 : height;

  return (
    <svg className="px-overlay-svg" viewBox={`0 0 ${viewW} ${viewH}`} preserveAspectRatio="none">
      {showGrid && effectiveZoom >= 4 && (
        <g>
          {Array.from({ length: viewW - 1 }, (_, i) => i + 1).map((x) => {
            const isTileBoundary = showTile3x3 && x % width === 0;
            const isMajor = !showTile3x3 && x % 4 === 0;
            return (
              <line
                key={`vx${x}`}
                x1={x}
                y1={0}
                x2={x}
                y2={viewH}
                stroke={
                  isTileBoundary
                    ? "rgba(95, 205, 228, 0.7)"
                    : bg === "light"
                      ? isMajor
                        ? "rgba(24, 28, 42, 0.28)"
                        : "rgba(24, 28, 42, 0.12)"
                      : isMajor
                        ? "rgba(255, 255, 255, 0.24)"
                        : "rgba(255, 255, 255, 0.1)"
                }
                strokeWidth={isTileBoundary ? 2 / effectiveZoom : 1 / effectiveZoom}
              />
            );
          })}
          {Array.from({ length: viewH - 1 }, (_, i) => i + 1).map((y) => {
            const isTileBoundary = showTile3x3 && y % height === 0;
            const isMajor = !showTile3x3 && y % 4 === 0;
            return (
              <line
                key={`hy${y}`}
                x1={0}
                y1={y}
                x2={viewW}
                y2={y}
                stroke={
                  isTileBoundary
                    ? "rgba(95, 205, 228, 0.7)"
                    : bg === "light"
                      ? isMajor
                        ? "rgba(24, 28, 42, 0.28)"
                        : "rgba(24, 28, 42, 0.12)"
                      : isMajor
                        ? "rgba(255, 255, 255, 0.24)"
                        : "rgba(255, 255, 255, 0.1)"
                }
                strokeWidth={isTileBoundary ? 2 / effectiveZoom : 1 / effectiveZoom}
              />
            );
          })}
        </g>
      )}

      {showAnchor && !showTile3x3 && (
        <g stroke="#ff5c7c" strokeWidth={1.5 / effectiveZoom}>
          <line x1={anchor[0] + 0.5} y1={0} x2={anchor[0] + 0.5} y2={height} strokeDasharray={`${3 / effectiveZoom}`} />
          <line x1={0} y1={anchor[1] + 0.5} x2={width} y2={anchor[1] + 0.5} strokeDasharray={`${3 / effectiveZoom}`} />
          <rect x={anchor[0]} y={anchor[1]} width={1} height={1} fill="none" />
        </g>
      )}

      {mirrorX && !showTile3x3 && (
        <line
          x1={width / 2}
          y1={0}
          x2={width / 2}
          y2={height}
          stroke="rgba(95, 205, 228, 0.85)"
          strokeWidth={1.5 / effectiveZoom}
          strokeDasharray={`${3 / effectiveZoom}`}
        />
      )}

      {light2d && !showTile3x3 && (
        <g stroke="rgba(255, 214, 102, 0.9)" strokeWidth={1.5 / effectiveZoom} fill="none">
          <circle cx={lightPos[0] * width} cy={lightPos[1] * height} r={1.4} />
          <circle cx={lightPos[0] * width} cy={lightPos[1] * height} r={0.3} fill="rgba(255, 232, 150, 0.95)" />
        </g>
      )}

      {showGizmos && !showTile3x3 && gizmoData && (
        <g className="px-gizmos-layer" data-testid="gizmos-overlay">
          {/* ヒットボックス矩形 */}
          {gizmoData.hitboxes.map((hb) => {
            const draggingThis = gizmoDrag?.kind === "hitbox" && gizmoDrag.name === hb.name;
            const rx = draggingThis ? gizmoDrag.x : hb.rect[0];
            const ry = draggingThis ? gizmoDrag.y : hb.rect[1];
            const stroke = hb.kind === "hitbox" ? "#ff5a6e" : hb.kind === "hurtbox" ? "#5fcde4" : "#f4c542";
            return (
              <g key={`hb-${hb.name}`}>
                <rect
                  x={rx}
                  y={ry}
                  width={hb.rect[2]}
                  height={hb.rect[3]}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={1.6 / effectiveZoom}
                  strokeDasharray={`${3 / effectiveZoom}`}
                />
                <circle
                  cx={rx + 0.5}
                  cy={ry + 0.5}
                  r={Math.max(0.7, 5 / effectiveZoom)}
                  fill={stroke}
                  stroke="#12141c"
                  strokeWidth={1.2 / effectiveZoom}
                  style={{ pointerEvents: "auto", cursor: "grab" }}
                  data-testid={`gizmo-hitbox-${hb.name}`}
                  onPointerDown={(ev) => {
                    if (!editable) return;
                    ev.stopPropagation();
                    onStartGizmoDrag({ kind: "hitbox", name: hb.name, x: rx, y: ry, origRect: hb.rect }, ev.pointerId);
                  }}
                />
              </g>
            );
          })}

          {/* リグ親子ボーン線＆ハンドル＋IK ターゲット */}
          {gizmoData.bones.map((b) => {
            const draggingBone = gizmoDrag?.kind === "bone" && gizmoDrag.name === b.name;
            const bx = draggingBone ? gizmoDrag.x : b.x;
            const by = draggingBone ? gizmoDrag.y : b.y;
            const draggingIk = gizmoDrag?.kind === "ik" && gizmoDrag.name === b.name;
            const ikX = draggingIk ? gizmoDrag.x : b.ikTarget?.[0];
            const ikY = draggingIk ? gizmoDrag.y : b.ikTarget?.[1];
            return (
              <g key={`bone-${b.name}`}>
                {b.px !== undefined && b.py !== undefined && (
                  <line
                    x1={b.px + 0.5}
                    y1={b.py + 0.5}
                    x2={bx + 0.5}
                    y2={by + 0.5}
                    stroke="rgba(88, 224, 248, 0.9)"
                    strokeWidth={2 / effectiveZoom}
                  />
                )}
                <circle
                  cx={bx + 0.5}
                  cy={by + 0.5}
                  r={Math.max(0.75, 5.5 / effectiveZoom)}
                  fill="#58e0f8"
                  stroke="#0f1728"
                  strokeWidth={1.4 / effectiveZoom}
                  style={{ pointerEvents: "auto", cursor: "grab" }}
                  data-testid={`gizmo-bone-${b.name}`}
                  onPointerDown={(ev) => {
                    if (!editable) return;
                    ev.stopPropagation();
                    onStartGizmoDrag(
                      {
                        kind: "bone",
                        name: b.name,
                        x: Math.round(bx),
                        y: Math.round(by),
                        parentX: Math.round(b.px ?? 0),
                        parentY: Math.round(b.py ?? 0),
                      },
                      ev.pointerId,
                    );
                  }}
                />
                {ikX !== undefined && ikY !== undefined && (
                  <>
                    <line
                      x1={bx + 0.5}
                      y1={by + 0.5}
                      x2={ikX + 0.5}
                      y2={ikY + 0.5}
                      stroke="rgba(255, 198, 72, 0.85)"
                      strokeWidth={1.4 / effectiveZoom}
                      strokeDasharray={`${2 / effectiveZoom}`}
                    />
                    <rect
                      x={ikX + 0.5 - Math.max(0.75, 5 / effectiveZoom)}
                      y={ikY + 0.5 - Math.max(0.75, 5 / effectiveZoom)}
                      width={Math.max(1.5, 10 / effectiveZoom)}
                      height={Math.max(1.5, 10 / effectiveZoom)}
                      transform={`rotate(45 ${ikX + 0.5} ${ikY + 0.5})`}
                      fill="#ffc648"
                      stroke="#1a1408"
                      strokeWidth={1.2 / effectiveZoom}
                      style={{ pointerEvents: "auto", cursor: "grab" }}
                      data-testid={`gizmo-ik-${b.name}`}
                      onPointerDown={(ev) => {
                        if (!editable) return;
                        ev.stopPropagation();
                        onStartGizmoDrag({ kind: "ik", name: b.name, x: Math.round(ikX), y: Math.round(ikY) }, ev.pointerId);
                      }}
                    />
                  </>
                )}
              </g>
            );
          })}

          {/* ソケット十字ピン */}
          {gizmoData.sockets.map((sk) => {
            const draggingSk = gizmoDrag?.kind === "socket" && gizmoDrag.name === sk.name;
            const sx = draggingSk ? gizmoDrag.x : sk.x;
            const sy = draggingSk ? gizmoDrag.y : sk.y;
            const boneRef = sk.bone ? gizmoData.bones.find((b) => b.name === sk.bone) : undefined;
            return (
              <g key={`sk-${sk.name}`}>
                <line x1={sx - 0.8} y1={sy + 0.5} x2={sx + 1.8} y2={sy + 0.5} stroke="#48e898" strokeWidth={1.6 / effectiveZoom} />
                <line x1={sx + 0.5} y1={sy - 0.8} x2={sx + 0.5} y2={sy + 1.8} stroke="#48e898" strokeWidth={1.6 / effectiveZoom} />
                <circle
                  cx={sx + 0.5}
                  cy={sy + 0.5}
                  r={Math.max(0.65, 4.5 / effectiveZoom)}
                  fill="#48e898"
                  stroke="#0b1f16"
                  strokeWidth={1.2 / effectiveZoom}
                  style={{ pointerEvents: "auto", cursor: "grab" }}
                  data-testid={`gizmo-socket-${sk.name}`}
                  onPointerDown={(ev) => {
                    if (!editable) return;
                    ev.stopPropagation();
                    onStartGizmoDrag(
                      {
                        kind: "socket",
                        name: sk.name,
                        x: Math.round(sx),
                        y: Math.round(sy),
                        parentX: Math.round(boneRef?.x ?? 0),
                        parentY: Math.round(boneRef?.y ?? 0),
                      },
                      ev.pointerId,
                    );
                  }}
                />
              </g>
            );
          })}

          {/* ドラッグ可能な基準点 anchor ピン */}
          {(() => {
            const ax = gizmoDrag?.kind === "anchor" ? gizmoDrag.x : anchor[0];
            const ay = gizmoDrag?.kind === "anchor" ? gizmoDrag.y : anchor[1];
            return (
              <circle
                cx={ax + 0.5}
                cy={ay + 0.5}
                r={Math.max(0.8, 6 / effectiveZoom)}
                fill="#ff5c7c"
                stroke="#ffffff"
                strokeWidth={1.4 / effectiveZoom}
                style={{ pointerEvents: "auto", cursor: "grab" }}
                data-testid="gizmo-anchor"
                onPointerDown={(ev) => {
                  if (!editable) return;
                  ev.stopPropagation();
                  onStartGizmoDrag({ kind: "anchor", name: "anchor", x: ax, y: ay }, ev.pointerId);
                }}
              />
            );
          })()}
        </g>
      )}

      {showCritiqueOverlay && !showTile3x3 && critique && (
        <g data-testid="critique-overlay">
          {currentCrawlHits.map((hit, idx) => {
            const col = hit.kind === "color_flicker" ? "#f4c542" : hit.kind === "pop_in" ? "#48e898" : "#ff5a6e";
            return (
              <rect
                key={`crawl-${idx}-${hit.x}-${hit.y}`}
                x={hit.x}
                y={hit.y}
                width={1}
                height={1}
                fill={col}
                fillOpacity={0.34}
                stroke={col}
                strokeWidth={2 / effectiveZoom}
                data-testid="critique-crawl-hit"
              />
            );
          })}
          {critique.findings
            .filter((f) => f.pos && (f.frame === undefined || f.frame === safeFrame))
            .map((f, idx) => (
              <circle
                key={`find-${idx}`}
                cx={f.pos![0] + 0.5}
                cy={f.pos![1] + 0.5}
                r={Math.max(0.8, 6 / effectiveZoom)}
                fill="none"
                stroke={f.severity === "issue" ? "#ff5a6e" : "#f4c542"}
                strokeWidth={1.8 / effectiveZoom}
                strokeDasharray={`${2 / effectiveZoom}`}
              />
            ))}
        </g>
      )}

      {hoverPx && !showTile3x3 && (
        <rect
          x={hoverPx.x}
          y={hoverPx.y}
          width={1}
          height={1}
          fill="none"
          stroke={tool === "eraser" ? "#ff6b6b" : "#5fcde4"}
          strokeWidth={2 / effectiveZoom}
        />
      )}
    </svg>
  );
}
