// 調整画面（Tune Screen）: ドット絵拡大プレビュー・軽量 1px タッチアップ・再生・params/palette/canvas 編集。

import {
  PixelBuffer,
  buildAllFrameContexts,
  critiqueRender,
  findTrailingPatchNode,
  generateNormalMap,
  type DecodedImage,
  type Direction4,
  type JsonObject,
  type JsonValue,
  type LookPreset,
  type Rgba,
  type Vec2,
} from "@pxgraph/core";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Badge } from "../aizome/components";
import {
  blitBufferToCanvas,
  blitNormalLitToCanvas,
  blitTile3x3ToCanvas,
  countDiffPixels,
  samplePixelHex,
  type PreviewBg,
  type StrokePreviewPixel,
} from "../model/canvas";
import { buildGraphModel, type GraphModel } from "../model/graph";
import {
  buildFloodFillEditOp,
  buildGizmoEditOp,
  computePlaybackDelayMs,
  createIdleStrokeBuffer,
  createInitialTuneState,
  extendStrokeBuffer,
  finalizeStrokeEditOp,
  reduceTuneState,
  resolvePenColor,
  type ActiveStrokeBuffer,
  type GizmoDragState,
  type TouchTool,
} from "../model/tune-state";
import type { EditOp } from "../sync/document";
import { TuneCanvasOverlay } from "./tune/TuneCanvasOverlay";
import { TuneInspectorSidebar } from "./tune/TuneInspectorSidebar";
import { LOOK_LABELS, type DopesheetTrack, type GizmoData } from "./tune/TuneShared";
import { TuneTimelineBar } from "./tune/TuneTimelineBar";
import { TuneToolbars } from "./tune/TuneToolbars";

export type { TouchTool };

export interface TuneScreenProps {
  model: GraphModel;
  text: string;
  editable: boolean;
  frame: number;
  onFrameChange: (frame: number) => void;
  bg: PreviewBg;
  onBgChange: (bg: PreviewBg) => void;
  activeClip: string;
  onClipChange: (clip: string) => void;
  activeVariant: string;
  onVariantChange: (variant: string) => void;
  activeDirection: Direction4 | "";
  onDirectionChange: (dir: Direction4 | "") => void;
  activeLook: LookPreset;
  onLookChange: (look: LookPreset) => void;
  decodedImages: ReadonlyMap<string, DecodedImage>;
  styles?: Readonly<Record<string, string>>;
  extendsGraphs?: Readonly<Record<string, string>>;
  externalBeforeFrames: readonly PixelBuffer[] | null;
  onRevertExternal: () => void;
  onDismissExternalDiff: () => void;
  onEdit: (op: EditOp) => void;
}

function cloneBuffer(src: PixelBuffer): PixelBuffer {
  const copy = new PixelBuffer(src.width, src.height);
  copy.rgba.set(src.rgba);
  return copy;
}

export function TuneScreen({
  model,
  text,
  editable,
  frame,
  onFrameChange,
  bg,
  onBgChange,
  activeClip,
  onClipChange,
  activeVariant,
  onVariantChange,
  activeDirection,
  onDirectionChange,
  activeLook,
  onLookChange,
  decodedImages,
  styles,
  extendsGraphs,
  externalBeforeFrames,
  onRevertExternal,
  onDismissExternalDiff,
  onEdit,
}: TuneScreenProps) {
  const compiled = model.compiled;
  const frames = model.render?.frames ?? [];
  const normalFrames = model.render?.normalFrames;
  const canvasInfo = compiled?.canvas ?? {
    width: 16,
    height: 16,
    frames: 1,
    fps: 8,
    loop: false,
    tile: false,
    anchor: [8, 15] as const,
    allowSemiAlpha: false,
  };
  const safeFrame = frames.length > 0 ? Math.max(0, Math.min(frames.length - 1, frame)) : 0;

  // 純 TS reducer へ集約された UI 状態
  const [tune, dispatch] = useReducer(reduceTuneState, undefined, createInitialTuneState);
  const penColor = useMemo(() => resolvePenColor(tune, model.paletteChips), [tune, model.paletteChips]);

  // DOM・高頻度ポインタ・バイナリスナップショットに閉じたローカル View/Ref 状態
  const [gizmoDrag, setGizmoDrag] = useState<GizmoDragState | null>(null);
  const [hoverPx, setHoverPx] = useState<{ x: number; y: number; hex: string | null } | null>(null);
  const [strokePreview, setStrokePreview] = useState<StrokePreviewPixel[]>([]);
  const [abSnapshot, setAbSnapshot] = useState<PixelBuffer | null>(null);
  const abCanvasRef = useRef<HTMLCanvasElement>(null);
  const strokeRef = useRef<ActiveStrokeBuffer>(createIdleStrokeBuffer());

  const albedoBuf = frames[safeFrame] ?? null;
  const currentBuf = (tune.showNormal && normalFrames?.[safeFrame] ? normalFrames[safeFrame] : albedoBuf) ?? null;
  const beforeBuf = externalBeforeFrames?.[safeFrame] ?? null;
  const diffPixelCount = useMemo(() => countDiffPixels(beforeBuf, albedoBuf), [beforeBuf, albedoBuf]);

  const activeNormalBuf = useMemo(() => {
    if (!tune.light2d || !albedoBuf) return null;
    if (normalFrames?.[safeFrame]) return normalFrames[safeFrame]!;
    return generateNormalMap(albedoBuf, { strength: 2.4, tile: canvasInfo.tile });
  }, [tune.light2d, albedoBuf, normalFrames, safeFrame, canvasInfo.tile]);

  const critique = useMemo(() => {
    if (!compiled || !model.render) return null;
    try {
      return critiqueRender(compiled, model.render, model.compileIssues);
    } catch {
      return null;
    }
  }, [compiled, model.render, model.compileIssues]);

  const currentCrawlHits = useMemo(
    () => (critique ? critique.temporal.crawlHits.filter((h) => h.frame === safeFrame) : []),
    [critique, safeFrame],
  );

  const activeEffDir = activeDirection || model.directions[0] || "";
  const dir4FrameSets = useMemo(() => {
    if (!tune.showDir4Strip || model.directions.length === 0) return [];
    return model.directions.map((dir) => {
      if (dir === activeEffDir && model.render) {
        return { dir, frames: model.render.frames };
      }
      const m = buildGraphModel(text, decodedImages, {
        styles,
        extendsGraphs,
        look: activeLook,
        ...(activeClip ? { clip: activeClip } : {}),
        ...(activeVariant ? { variant: activeVariant } : {}),
        direction: dir,
      });
      return { dir, frames: m.render?.frames ?? [] };
    });
  }, [
    tune.showDir4Strip,
    model.directions,
    activeEffDir,
    model.render,
    text,
    decodedImages,
    styles,
    extendsGraphs,
    activeLook,
    activeClip,
    activeVariant,
  ]);

  const dir4Previews = useMemo(
    () =>
      dir4FrameSets.map(({ dir, frames: fList }) => ({
        dir,
        buf: fList[Math.min(safeFrame, Math.max(0, fList.length - 1))] ?? null,
      })),
    [dir4FrameSets, safeFrame],
  );

  useEffect(() => {
    if (!externalBeforeFrames) dispatch({ type: "setDiffMode", mode: "none" });
  }, [externalBeforeFrames]);

  useEffect(() => {
    dispatch({ type: "syncCanvasTile", tile: canvasInfo.tile });
  }, [canvasInfo.tile]);

  useEffect(() => {
    if (!tune.playing || frames.length <= 1) return;
    const delayMs = computePlaybackDelayMs(canvasInfo.fps, canvasInfo.frameDurations, safeFrame, tune.speed);
    const id = window.setTimeout(() => {
      onFrameChange((safeFrame + 1) % frames.length);
    }, delayMs);
    return () => window.clearTimeout(id);
  }, [tune.playing, frames.length, canvasInfo.fps, canvasInfo.frameDurations, tune.speed, safeFrame, onFrameChange]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === " " && frames.length > 1) e.preventDefault();
      dispatch({ type: "handleShortcutKey", key: e.key, hasMultipleFrames: frames.length > 1 });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [frames.length]);

  const viewRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [viewBox, setViewBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = viewRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => setViewBox({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const effectiveZoom = useMemo(() => {
    if (tune.zoomMode > 0) return tune.zoomMode;
    const baseW = tune.showTile3x3 ? canvasInfo.width * 3 : canvasInfo.width;
    const baseH = tune.showTile3x3 ? canvasInfo.height * 3 : canvasInfo.height;
    const maxW = viewBox && viewBox.w > 80 ? Math.min(384, viewBox.w - 48) : 384;
    const maxH = viewBox && viewBox.h > 80 ? Math.min(384, viewBox.h - 24) : 384;
    const zoomW = Math.floor(maxW / Math.max(1, baseW));
    const zoomH = Math.floor(maxH / Math.max(1, baseH));
    return Math.max(2, Math.min(20, Math.min(zoomW, zoomH)));
  }, [tune.zoomMode, tune.showTile3x3, canvasInfo.width, canvasInfo.height, viewBox]);

  const displayW = (tune.showTile3x3 ? canvasInfo.width * 3 : canvasInfo.width) * effectiveZoom;
  const displayH = (tune.showTile3x3 ? canvasInfo.height * 3 : canvasInfo.height) * effectiveZoom;

  const mainCanvasRef = useRef<HTMLCanvasElement>(null);
  const actualCanvasRef = useRef<HTMLCanvasElement>(null);

  const onionPrev = useMemo(() => {
    if (!tune.showOnion || frames.length <= 1) return undefined;
    return frames[(safeFrame - 1 + frames.length) % frames.length];
  }, [tune.showOnion, frames, safeFrame]);

  const onionNext = useMemo(() => {
    if (!tune.showOnion || frames.length <= 2) return undefined;
    return frames[(safeFrame + 1) % frames.length];
  }, [tune.showOnion, frames, safeFrame]);

  const gizmoData = useMemo<GizmoData | null>(() => {
    if (!compiled) return null;
    const paramMap = new Map<string, number | boolean | Vec2 | Rgba>();
    for (const [k, def] of compiled.params) paramMap.set(k, def.value);
    const evalCtxs = buildAllFrameContexts(
      compiled.canvas,
      paramMap,
      compiled.palette,
      compiled.vars,
      compiled.varOrder,
      compiled.rig,
      compiled.rigOrder,
      compiled.motion,
    );
    const ctx = evalCtxs[Math.min(safeFrame, evalCtxs.length - 1)];
    const bones: GizmoData["bones"] = [];
    if (ctx) {
      for (const bName of compiled.rigOrder) {
        const bDef = compiled.rig.get(bName);
        if (!bDef) continue;
        const bx = ctx.vars.get(`rig_${bName}_x`) ?? 0;
        const by = ctx.vars.get(`rig_${bName}_y`) ?? 0;
        const px = bDef.parent ? (ctx.vars.get(`rig_${bDef.parent}_x`) ?? 0) : undefined;
        const py = bDef.parent ? (ctx.vars.get(`rig_${bDef.parent}_y`) ?? 0) : undefined;
        const ikTarget = bDef.ik ? bDef.ik.target(ctx) : undefined;
        bones.push({
          name: bName,
          ...(bDef.parent ? { parent: bDef.parent } : {}),
          x: bx,
          y: by,
          ...(px !== undefined && py !== undefined ? { px, py } : {}),
          ...(ikTarget ? { ikTarget: [ikTarget[0], ikTarget[1]] } : {}),
        });
      }
    }
    const frameSockets = model.render?.socketsData?.frames[safeFrame];
    const sockets = frameSockets
      ? Object.entries(frameSockets.sockets).map(([name, s]) => ({
          name,
          x: s.x,
          y: s.y,
          bone: compiled.sockets.find((sd) => sd.name === name)?.bone,
        }))
      : [];
    const hitboxes = frameSockets
      ? Object.entries(frameSockets.hitboxes)
          .filter(([, h]) => h.rect !== null)
          .map(([name, h]) => ({ name, kind: h.kind, rect: h.rect! }))
      : [];
    return { bones, sockets, hitboxes };
  }, [compiled, model.render?.socketsData, safeFrame]);

  const dopesheetTracks = useMemo<DopesheetTrack[]>(() => {
    const tracks: DopesheetTrack[] = [];
    const raw = model.raw;
    if (!raw || frames.length <= 1) return tracks;
    const visit = (val: JsonValue | undefined, path: string[]) => {
      if (!val || typeof val !== "object" || Array.isArray(val)) return;
      const obj = val as JsonObject;
      if (Array.isArray(obj.keys)) {
        const times: number[] = [];
        const keys: Array<{ at: number; value: JsonValue; ease?: string }> = [];
        for (const k of obj.keys) {
          if (Array.isArray(k) && k.length >= 2 && typeof k[0] === "number") {
            times.push(k[0]);
            keys.push({ at: k[0], value: k[1] ?? 0, ...(typeof k[2] === "string" ? { ease: k[2] } : {}) });
          } else if (k && typeof k === "object" && !Array.isArray(k) && typeof (k as JsonObject).at === "number") {
            const ko = k as JsonObject;
            times.push(ko.at as number);
            keys.push({ at: ko.at as number, value: ko.value ?? 0, ...(typeof ko.ease === "string" ? { ease: ko.ease } : {}) });
          }
        }
        if (times.length > 0) tracks.push({ label: path.join("."), path, times, keys });
        return;
      }
      for (const [k, v] of Object.entries(obj)) {
        if (tracks.length >= 8) break;
        if (v && typeof v === "object" && !Array.isArray(v)) visit(v, [...path, k]);
      }
    };
    visit(raw.vars, ["vars"]);
    visit(raw.rig, ["rig"]);
    visit(raw.nodes, ["nodes"]);
    return tracks;
  }, [model.raw, frames.length]);

  const abDiffCount = useMemo(
    () => (tune.abEnabled && abSnapshot && currentBuf ? countDiffPixels(abSnapshot, currentBuf) : 0),
    [tune.abEnabled, abSnapshot, currentBuf],
  );

  const hasCurrentBuf = Boolean(currentBuf);
  useEffect(() => {
    if (tune.abEnabled && !tune.showTile3x3 && abCanvasRef.current && abSnapshot) {
      blitBufferToCanvas(abCanvasRef.current, abSnapshot, { silhouette: tune.showSilhouette });
    }
  }, [tune.abEnabled, tune.showTile3x3, hasCurrentBuf, abSnapshot, tune.showSilhouette]);

  useEffect(() => {
    if (!currentBuf) return;
    if (mainCanvasRef.current) {
      if (tune.light2d && !tune.showNormal && !tune.showSilhouette && !tune.showTile3x3 && albedoBuf && activeNormalBuf && tune.diffMode === "none") {
        blitNormalLitToCanvas(mainCanvasRef.current, albedoBuf, activeNormalBuf, tune.lightPos[0], tune.lightPos[1], strokePreview);
      } else if (tune.showTile3x3 && !tune.showSilhouette) {
        blitTile3x3ToCanvas(mainCanvasRef.current, currentBuf, strokePreview);
      } else {
        blitBufferToCanvas(mainCanvasRef.current, currentBuf, {
          silhouette: tune.showSilhouette,
          silhouetteColor: bg === "light" ? [28, 32, 48, 255] : [232, 238, 248, 255],
          onionPrev,
          onionNext,
          strokeOverlay: strokePreview,
          diffCompare: beforeBuf,
          diffMode: tune.diffMode,
        });
      }
    }
    if (actualCanvasRef.current) {
      if (tune.light2d && !tune.showNormal && albedoBuf && activeNormalBuf && tune.diffMode === "none") {
        blitNormalLitToCanvas(actualCanvasRef.current, albedoBuf, activeNormalBuf, tune.lightPos[0], tune.lightPos[1], strokePreview);
      } else {
        blitBufferToCanvas(actualCanvasRef.current, currentBuf, {
          strokeOverlay: strokePreview,
          diffCompare: beforeBuf,
          diffMode: tune.diffMode,
        });
      }
    }
  }, [
    currentBuf,
    albedoBuf,
    activeNormalBuf,
    tune.light2d,
    tune.lightPos,
    tune.showNormal,
    tune.showTile3x3,
    tune.showSilhouette,
    tune.diffMode,
    bg,
    onionPrev,
    onionNext,
    strokePreview,
    beforeBuf,
  ]);

  const trailingPatchId = useMemo(() => {
    try {
      return findTrailingPatchNode(text);
    } catch {
      return null;
    }
  }, [text]);

  const pickColorAt = (x: number, y: number) => {
    if (!currentBuf) return;
    const hex = samplePixelHex(currentBuf, x, y);
    if (!hex) return;
    const match = model.paletteChips.find((c) => c.hex.toLowerCase() === hex.toLowerCase());
    dispatch({
      type: "setPenColor",
      token: match ? match.token : hex,
      hex: match ? match.hex : hex,
    });
  };

  const eventToPixel = (e: React.PointerEvent<HTMLDivElement>): [number, number] | null => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rawX = Math.floor((e.clientX - rect.left) / effectiveZoom);
    const rawY = Math.floor((e.clientY - rect.top) / effectiveZoom);
    if (tune.showTile3x3) {
      if (rawX < 0 || rawY < 0 || rawX >= canvasInfo.width * 3 || rawY >= canvasInfo.height * 3) return null;
      return [rawX % canvasInfo.width, rawY % canvasInfo.height];
    }
    if (rawX < 0 || rawY < 0 || rawX >= canvasInfo.width || rawY >= canvasInfo.height) return null;
    return [rawX, rawY];
  };

  const pushStrokePoint = (px: [number, number]) => {
    const res = extendStrokeBuffer(strokeRef.current, px, canvasInfo.width, canvasInfo.height, tune.mirrorX, penColor);
    if (res.changed) setStrokePreview(res.preview);
  };

  const commitStroke = () => {
    const op = finalizeStrokeEditOp(strokeRef.current, safeFrame);
    setStrokePreview([]);
    if (!op || !editable) return;
    onEdit(op);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const px = eventToPixel(e);
    if (!px) return;
    if (e.button === 2 || e.altKey || tune.tool === "eyedropper") {
      e.preventDefault();
      pickColorAt(px[0], px[1]);
      if (tune.tool === "eyedropper") dispatch({ type: "setTool", tool: "pen" });
      return;
    }
    if (e.button !== 0 || !editable) return;
    if (tune.tool === "bucket") {
      e.preventDefault();
      if (!albedoBuf) return;
      const op = buildFloodFillEditOp(albedoBuf, px[0], px[1], tune.mirrorX, penColor.token, safeFrame);
      if (op) onEdit(op);
      return;
    }
    if (tune.tool === "pen" || tune.tool === "eraser") {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      strokeRef.current = { active: true, mode: tune.tool, lastPx: null, map: new Map() };
      pushStrokePoint(px);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tune.light2d) {
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const lx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const ly = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        dispatch({ type: "setLightPos", pos: [lx, ly] });
      }
    }
    const px = eventToPixel(e);
    if (gizmoDrag && px) {
      setGizmoDrag((cur) => (cur ? { ...cur, x: px[0], y: px[1] } : null));
      return;
    }
    if (px && currentBuf) {
      setHoverPx({ x: px[0], y: px[1], hex: samplePixelHex(currentBuf, px[0], px[1]) });
    } else {
      setHoverPx(null);
    }
    if (strokeRef.current.active && px) pushStrokePoint(px);
  };

  const commitGizmoDrag = () => {
    if (!gizmoDrag || !editable) {
      setGizmoDrag(null);
      return;
    }
    const op = buildGizmoEditOp(gizmoDrag);
    setGizmoDrag(null);
    if (!op) return;
    try {
      onEdit(op);
    } catch {
      // 継承元のみの定義など直接書き戻せない場合は無視
    }
  };

  const startGizmoDrag = (drag: GizmoDragState, pointerId?: number) => {
    setGizmoDrag(drag);
    if (pointerId !== undefined) {
      try {
        stageRef.current?.setPointerCapture(pointerId);
      } catch {
        // ignore
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (gizmoDrag) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      commitGizmoDrag();
      return;
    }
    if (strokeRef.current.active) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      commitStroke();
    }
  };

  const handleLostPointerCapture = () => {
    if (gizmoDrag) {
      setGizmoDrag(null);
    }
  };

  const diag = model.render?.diagnostics;
  const frameStat = diag?.frames[safeFrame];

  return (
    <div className="px-main">
      {/* 左〜中央: ピクセルアートプレビューステージ */}
      <div className="px-stage">
        <TuneToolbars
          model={model}
          editable={editable}
          tune={tune}
          dispatch={dispatch}
          penColor={penColor}
          framesCount={frames.length}
          hasNormalFrames={Boolean(normalFrames && normalFrames.length > 0)}
          critiqueSummary={critique ? { grade: critique.grade, craftScore: critique.craftScore } : null}
          bg={bg}
          onBgChange={onBgChange}
          effectiveZoom={effectiveZoom}
          activeClip={activeClip}
          onClipChange={onClipChange}
          activeVariant={activeVariant}
          onVariantChange={onVariantChange}
          activeDirection={activeDirection}
          onDirectionChange={onDirectionChange}
          activeLook={activeLook}
          onLookChange={onLookChange}
          trailingPatchId={trailingPatchId}
          hasExternalBefore={Boolean(externalBeforeFrames)}
          diffPixelCount={diffPixelCount}
          onRevertExternal={onRevertExternal}
          onDismissExternalDiff={onDismissExternalDiff}
          hasAbSnapshot={Boolean(abSnapshot)}
          abDiffCount={abDiffCount}
          onToggleAb={() => {
            if (!tune.abEnabled && currentBuf) {
              setAbSnapshot(cloneBuffer(currentBuf));
              dispatch({ type: "setAbEnabled", enabled: true, label: `固定 A (${LOOK_LABELS[activeLook]})` });
            } else {
              dispatch({ type: "setAbEnabled", enabled: !tune.abEnabled });
            }
          }}
          onPinAbSnapshot={() => {
            if (currentBuf) {
              setAbSnapshot(cloneBuffer(currentBuf));
              dispatch({ type: "setAbSnapshotLabel", label: `固定 A (${LOOK_LABELS[activeLook]})` });
            }
          }}
          dir4Previews={dir4Previews}
        />

        {/* メイン拡大キャンバス */}
        <div ref={viewRef} className="px-view" data-bg={bg}>
          {currentBuf ? (
            <div
              ref={stageRef}
              className="px-canvas-frame"
              data-tool={tune.tool}
              data-testid="pixel-stage"
              style={{ width: `${displayW}px`, height: `${displayH}px` }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onLostPointerCapture={handleLostPointerCapture}
              onPointerLeave={() => setHoverPx(null)}
              onContextMenu={(e) => e.preventDefault()}
            >
              <canvas
                ref={mainCanvasRef}
                className="px-pixel-canvas"
                style={tune.abEnabled && abSnapshot && !tune.showTile3x3 ? { clipPath: `inset(0 0 0 ${tune.abSwipe}%)` } : undefined}
              />
              {tune.abEnabled && abSnapshot && !tune.showTile3x3 && (
                <>
                  <canvas
                    ref={abCanvasRef}
                    className="px-pixel-canvas px-ab-overlay"
                    style={{ clipPath: `inset(0 ${100 - tune.abSwipe}% 0 0)` }}
                  />
                  <div
                    className="px-ab-divider"
                    data-testid="ab-swipe-divider"
                    style={{ left: `${tune.abSwipe}%` }}
                    onPointerDown={(ev) => {
                      ev.stopPropagation();
                      const parent = ev.currentTarget.parentElement;
                      if (!parent) return;
                      const rect = parent.getBoundingClientRect();
                      const onMove = (me: PointerEvent) => {
                        const pct = Math.max(0, Math.min(100, Math.round(((me.clientX - rect.left) / rect.width) * 100)));
                        dispatch({ type: "setAbSwipe", swipe: pct });
                      };
                      const onUp = () => {
                        window.removeEventListener("pointermove", onMove);
                        window.removeEventListener("pointerup", onUp);
                      };
                      window.addEventListener("pointermove", onMove);
                      window.addEventListener("pointerup", onUp);
                    }}
                  />
                </>
              )}
              <TuneCanvasOverlay
                width={canvasInfo.width}
                height={canvasInfo.height}
                anchor={canvasInfo.anchor}
                effectiveZoom={effectiveZoom}
                bg={bg}
                editable={editable}
                safeFrame={safeFrame}
                tool={tune.tool}
                showGrid={tune.showGrid}
                showTile3x3={tune.showTile3x3}
                showAnchor={tune.showAnchor}
                mirrorX={tune.mirrorX}
                light2d={tune.light2d}
                lightPos={tune.lightPos}
                showGizmos={tune.showGizmos}
                gizmoData={gizmoData}
                gizmoDrag={gizmoDrag}
                onStartGizmoDrag={startGizmoDrag}
                showCritiqueOverlay={tune.showCritiqueOverlay}
                critique={critique}
                currentCrawlHits={currentCrawlHits}
                hoverPx={hoverPx}
              />
            </div>
          ) : (
            <p className="px-empty">検証エラーを直すとプレビューが表示されます。</p>
          )}

          {/* 右下 1x 実寸カード */}
          {currentBuf && (
            <div className="px-actual-card">
              <div className={`px-actual-card__box px-bg-${bg}`}>
                <canvas
                  ref={actualCanvasRef}
                  className="px-pixel-canvas"
                  style={{ width: `${canvasInfo.width}px`, height: `${canvasInfo.height}px` }}
                />
              </div>
              <span className="px-actual-card__label">1x ({canvasInfo.width}×{canvasInfo.height})</span>
            </div>
          )}
        </div>

        {/* 診断 & 座標フッター */}
        <div className="px-diag-bar">
          <span>{hoverPx ? `(${hoverPx.x}, ${hoverPx.y})` : "(-, -)"}</span>
          {hoverPx && (
            <span className="px-diag-bar__hex">
              <span className="px-diag-bar__dot" style={{ backgroundColor: hoverPx.hex ?? "transparent" }} />
              {hoverPx.hex ?? "透明"}
            </span>
          )}
          <div className="px-grow" />
          {frameStat && (
            <>
              <span>不透明 {frameStat.opaque}px ({Math.round(frameStat.coverage * 100)}%)</span>
              <span>色数 {diag?.totalColors ?? frameStat.colors}色</span>
              {frameStat.bbox && (
                <span>
                  範囲 {frameStat.bbox[0]},{frameStat.bbox[1]}–{frameStat.bbox[2]},{frameStat.bbox[3]}
                </span>
              )}
              {diag && diag.warnings.length > 0 ? (
                <Badge tone="warning">診断警告 {diag.warnings.length} 件</Badge>
              ) : (
                <Badge tone="success">診断 OK</Badge>
              )}
            </>
          )}
        </div>

        <TuneTimelineBar
          frames={frames}
          safeFrame={safeFrame}
          fps={canvasInfo.fps}
          loop={canvasInfo.loop}
          frameDurations={canvasInfo.frameDurations}
          playing={tune.playing}
          speed={tune.speed}
          bg={bg}
          editable={editable}
          activeClip={activeClip}
          canEditLocalFrameDurations={model.canEditLocalFrameDurations}
          dopesheetTracks={dopesheetTracks}
          dopesheetSel={tune.dopesheetSel}
          onFrameChange={onFrameChange}
          onSetPlaying={(p) => dispatch({ type: "setPlaying", playing: p })}
          onTogglePlaying={() => dispatch({ type: "togglePlaying" })}
          onSetSpeed={(s) => dispatch({ type: "setSpeed", speed: s })}
          onSelectDopesheet={(sel) => dispatch({ type: "setDopesheetSel", sel })}
          onEdit={onEdit}
        />
      </div>

      <TuneInspectorSidebar
        model={model}
        editable={editable}
        canvasInfo={canvasInfo}
        albedoBuf={albedoBuf}
        critique={critique}
        currentCrawlHitsCount={currentCrawlHits.length}
        showCritiqueOverlay={tune.showCritiqueOverlay}
        onSetCritiqueOverlay={(next) => {
          if (next !== tune.showCritiqueOverlay) dispatch({ type: "toggleCritiqueOverlay" });
        }}
        onJumpToCritiqueFrame={(f) => {
          dispatch({ type: "setPlaying", playing: false });
          onFrameChange(f);
          if (!tune.showCritiqueOverlay) dispatch({ type: "toggleCritiqueOverlay" });
        }}
        onSelectPenFromPalette={(token, hex) => {
          dispatch({ type: "setPenColor", token, hex });
          dispatch({ type: "setTool", tool: "pen" });
        }}
        onEdit={onEdit}
      />
    </div>
  );
}
