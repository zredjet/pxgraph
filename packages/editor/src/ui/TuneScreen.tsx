// 調整画面（Tune Screen）: ドット絵拡大プレビュー・軽量 1px タッチアップ・再生・params/palette/canvas 編集。

import {
  EASING_NAMES,
  LOOK_PRESETS,
  PixelBuffer,
  addGraphParam,
  addPaletteEntry,
  applyPixelTouchUp,
  buildAllFrameContexts,
  critiqueRender,
  findTrailingPatchNode,
  formatHexColor,
  generateNormalMap,
  removeGraphParam,
  removePaletteEntry,
  setCanvasField,
  setDescription,
  setFrameDurations,
  setGraphParamValue,
  setHitboxRect,
  setKeysArrayAtPath,
  setPaletteEntry,
  setPaletteRampStop,
  setRigBoneOffset,
  setRigIkTarget,
  setSocketPos,
  type DecodedImage,
  type Direction4,
  type JsonObject,
  type JsonValue,
  type LookPreset,
  type PixelTouchEdit,
  type Rgba,
  type Vec2,
} from "@pxgraph/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Switch } from "../aizome/components";
import {
  blitBufferToCanvas,
  blitNormalLitToCanvas,
  blitTile3x3ToCanvas,
  countDiffPixels,
  samplePixelHex,
  type DiffOverlayMode,
  type PreviewBg,
  type StrokePreviewPixel,
} from "../model/canvas";
import { buildGraphModel, type GraphModel, type PaletteChip } from "../model/graph";
import type { EditOp } from "../sync/document";
import {
  BucketIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CursorIcon,
  EraserIcon,
  EyedropperIcon,
  LightIcon,
  MirrorIcon,
  PauseIcon,
  PenIcon,
  PlayIcon,
  PlusIcon,
  StepBackIcon,
  StepForwardIcon,
  TrashIcon,
} from "./icons";

export type TouchTool = "inspect" | "pen" | "bucket" | "eraser" | "eyedropper";

const LOOK_LABELS: Record<LookPreset, string> = {
  none: "原画",
  fc: "FC / NES",
  gb: "GameBoy",
  snes: "SNES 16bit",
  hd2d: "HD-2D",
  pico8: "PICO-8",
  sweetie16: "Sweetie16",
};

const DIR_LABELS: Record<Direction4, string> = {
  down: "↓ 下",
  right: "→ 右",
  up: "↑ 上",
  left: "← 左",
};

const CRITIQUE_4BG: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: "#0e1118", label: "深夜" },
  { hex: "#2b3547", label: "夕方" },
  { hex: "#8a94a6", label: "曇天" },
  { hex: "#f0f2f7", label: "明背景" },
];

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

interface PenColor {
  /** `pixel.patch` に書き込む値（"#ffffff", "@ink", "@gem[2]" 等）。 */
  token: string;
  /** 表示・プレビュー用の解決済み #rrggbb。 */
  hex: string;
}

function bresenhamLine(x0: number, y0: number, x1: number, y1: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  let cx = x0;
  let cy = y0;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    pts.push([cx, cy]);
    if (cx === x1 && cy === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }
  return pts;
}

function Section({
  title,
  count,
  defaultOpen = true,
  action,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section>
      <div className="px-sec__head">
        <button type="button" className="px-sec__toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
          <span>{title}</span>
          {count !== undefined && <span className="px-caption">({count})</span>}
        </button>
        {action}
      </div>
      {open && <div className="px-sec__body">{children}</div>}
    </section>
  );
}

function SmallPixelCanvas({ buffer, scale = 1 }: { buffer: PixelBuffer; scale?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) blitBufferToCanvas(ref.current, buffer);
  }, [buffer]);
  return (
    <canvas
      ref={ref}
      className="px-pixel-canvas"
      style={{ width: `${buffer.width * scale}px`, height: `${buffer.height * scale}px` }}
    />
  );
}

/** frameDurations 用のローカル下書き付き数値入力（途中入力 "2" -> "25" -> "250" を壊さず blur/Enter で確定）。 */
function DurationInput({
  index,
  value,
  disabled,
  onCommit,
}: {
  index: number;
  value: number;
  disabled: boolean;
  onCommit: (nextMs: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setDraft(String(value));
      return;
    }
    const parsed = Math.round(Number(trimmed));
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.max(10, Math.min(60000, parsed));
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <label className="px-dur-chip">
      <span className="px-caption px-mono">F{index}</span>
      <input
        type="number"
        className="px-num-input px-dur-chip__input"
        min={10}
        max={60000}
        step={10}
        value={draft}
        disabled={disabled}
        aria-label={`フレーム ${index} の時間 (ms)`}
        data-testid={`frame-dur-input-${index}`}
        onFocus={() => setFocused(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          setFocused(false);
          commit(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit((e.target as HTMLInputElement).value);
            (e.target as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setDraft(String(value));
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
    </label>
  );
}

function FrameThumb({
  buffer,
  index,
  durationMs,
  current,
  bg,
  onClick,
}: {
  buffer: PixelBuffer;
  index: number;
  durationMs?: number;
  current: boolean;
  bg: PreviewBg;
  onClick: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) blitBufferToCanvas(ref.current, buffer);
  }, [buffer]);
  return (
    <button
      type="button"
      className={`px-frame-btn px-bg-${bg}`}
      aria-current={current ? "true" : undefined}
      aria-label={`フレーム ${index + 1}`}
      onClick={onClick}
    >
      <canvas ref={ref} />
      <span className="px-frame-btn__idx">{index}</span>
      {durationMs !== undefined && <span className="px-frame-btn__ms">{durationMs}ms</span>}
    </button>
  );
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

  const [tool, setTool] = useState<TouchTool>("inspect");
  const [mirrorX, setMirrorX] = useState(false);
  const [penColor, setPenColor] = useState<PenColor>({ token: "#ffffff", hex: "#ffffff" });
  const [showGrid, setShowGrid] = useState(true);
  const [showSilhouette, setShowSilhouette] = useState(false);
  const [showNormal, setShowNormal] = useState(false);
  const [light2d, setLight2d] = useState(false);
  const [lightPos, setLightPos] = useState<[number, number]>([0.28, 0.25]);
  const [diffMode, setDiffMode] = useState<DiffOverlayMode>("none");
  const [showTile3x3, setShowTile3x3] = useState(false);
  const [showAnchor, setShowAnchor] = useState(false);
  const [showOnion, setShowOnion] = useState(false);
  const [showGizmos, setShowGizmos] = useState(false);
  const [showCritiqueOverlay, setShowCritiqueOverlay] = useState(false);
  const [showDir4Strip, setShowDir4Strip] = useState(false);
  const [gizmoDrag, setGizmoDrag] = useState<{
    kind: "anchor" | "bone" | "ik" | "socket" | "hitbox";
    name: string;
    x: number;
    y: number;
    parentX?: number;
    parentY?: number;
    origRect?: readonly [number, number, number, number];
  } | null>(null);
  const [zoomMode, setZoomMode] = useState<number>(0); // 0 = auto
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [hoverPx, setHoverPx] = useState<{ x: number; y: number; hex: string | null } | null>(null);
  const [strokePreview, setStrokePreview] = useState<StrokePreviewPixel[]>([]);
  // Phase 16: 左右スワイプ A/B 比較モード状態
  const [abEnabled, setAbEnabled] = useState(false);
  const [abSwipe, setAbSwipe] = useState(50);
  const [abSnapshot, setAbSnapshot] = useState<PixelBuffer | null>(null);
  const [abSnapshotLabel, setAbSnapshotLabel] = useState("固定 A");
  const abCanvasRef = useRef<HTMLCanvasElement>(null);
  // Phase 16: ドープシートキー直接編集選択状態
  const [dopesheetSel, setDopesheetSel] = useState<{ trackLabel: string; frameIdx: number } | null>(null);
  const [dopesheetDraftVal, setDopesheetDraftVal] = useState("");

  const albedoBuf = frames[safeFrame] ?? null;
  const currentBuf = (showNormal && normalFrames?.[safeFrame] ? normalFrames[safeFrame] : albedoBuf) ?? null;
  const beforeBuf = externalBeforeFrames?.[safeFrame] ?? null;
  const diffPixelCount = useMemo(() => countDiffPixels(beforeBuf, albedoBuf), [beforeBuf, albedoBuf]);

  const activeNormalBuf = useMemo(() => {
    if (!light2d || !albedoBuf) return null;
    if (normalFrames?.[safeFrame]) return normalFrames[safeFrame]!;
    return generateNormalMap(albedoBuf, { strength: 2.4, tile: canvasInfo.tile });
  }, [light2d, albedoBuf, normalFrames, safeFrame, canvasInfo.tile]);

  // Phase 35: ブラウザ内ライブ critique v3 レポート（ピクセルクロール座標・4背景視認・体積・OKLCH）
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

  // Phase 35: 4 方向プレビューストリップ（フレーム配列を safeFrame から独立メモ化し、再生ティック毎の再コンパイルを防止）
  const activeEffDir = activeDirection || model.directions[0] || "";
  const dir4FrameSets = useMemo(() => {
    if (!showDir4Strip || model.directions.length === 0) return [];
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
  }, [showDir4Strip, model.directions, activeEffDir, model.render, text, decodedImages, styles, extendsGraphs, activeLook, activeClip, activeVariant]);

  const dir4Previews = useMemo(
    () =>
      dir4FrameSets.map(({ dir, frames: fList }) => ({
        dir,
        buf: fList[Math.min(safeFrame, Math.max(0, fList.length - 1))] ?? null,
      })),
    [dir4FrameSets, safeFrame],
  );

  useEffect(() => {
    if (!externalBeforeFrames) setDiffMode("none");
  }, [externalBeforeFrames]);

  // タイル素材を開いた直後は 3x3 プレビューを自動オン（手動切替は維持）
  const prevTileFlag = useRef<boolean | null>(null);
  useEffect(() => {
    if (prevTileFlag.current !== canvasInfo.tile) {
      prevTileFlag.current = canvasInfo.tile;
      setShowTile3x3(canvasInfo.tile);
    }
  }, [canvasInfo.tile]);

  // 再生タイマー（canvas.frameDurations 対応）
  useEffect(() => {
    if (!playing || frames.length <= 1) return;
    const baseMs = canvasInfo.frameDurations?.[safeFrame] ?? Math.round(1000 / Math.max(1, canvasInfo.fps));
    const delayMs = Math.max(16, Math.round(baseMs / speed));
    const id = window.setTimeout(() => {
      onFrameChange((safeFrame + 1) % frames.length);
    }, delayMs);
    return () => window.clearTimeout(id);
  }, [playing, frames.length, canvasInfo.fps, canvasInfo.frameDurations, speed, safeFrame, onFrameChange]);

  // ツールショートカット（入力欄にフォーカスがないとき）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const k = e.key.toLowerCase();
      if (k === "v") setTool("inspect");
      else if (k === "p" || k === "b") setTool("pen");
      else if (k === "f") setTool("bucket");
      else if (k === "e") setTool("eraser");
      else if (k === "i") setTool("eyedropper");
      else if (k === "m") setMirrorX((v) => !v);
      else if (k === "l") setLight2d((v) => !v);
      else if (k === "k") setShowGizmos((v) => !v);
      else if (k === "g") setShowGrid((v) => !v);
      else if (k === " " && frames.length > 1) {
        e.preventDefault();
        setPlaying((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [frames.length]);

  // パレットチップが変わったとき、選択中トークンがパレット参照なら解決色を同期
  useEffect(() => {
    if (penColor.token.startsWith("@")) {
      const hit = model.paletteChips.find((c) => c.token === penColor.token);
      if (hit && hit.hex !== penColor.hex) {
        setPenColor({ token: hit.token, hex: hit.hex });
      }
    }
  }, [model.paletteChips, penColor.token, penColor.hex]);

  const viewRef = useRef<HTMLDivElement>(null);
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
    if (zoomMode > 0) return zoomMode;
    const baseW = showTile3x3 ? canvasInfo.width * 3 : canvasInfo.width;
    const baseH = showTile3x3 ? canvasInfo.height * 3 : canvasInfo.height;
    const maxW = viewBox && viewBox.w > 80 ? Math.min(384, viewBox.w - 48) : 384;
    const maxH = viewBox && viewBox.h > 80 ? Math.min(384, viewBox.h - 24) : 384;
    const zoomW = Math.floor(maxW / Math.max(1, baseW));
    const zoomH = Math.floor(maxH / Math.max(1, baseH));
    return Math.max(2, Math.min(20, Math.min(zoomW, zoomH)));
  }, [zoomMode, showTile3x3, canvasInfo.width, canvasInfo.height, viewBox]);

  const displayW = (showTile3x3 ? canvasInfo.width * 3 : canvasInfo.width) * effectiveZoom;
  const displayH = (showTile3x3 ? canvasInfo.height * 3 : canvasInfo.height) * effectiveZoom;

  const mainCanvasRef = useRef<HTMLCanvasElement>(null);
  const actualCanvasRef = useRef<HTMLCanvasElement>(null);

  const onionPrev = useMemo(() => {
    if (!showOnion || frames.length <= 1) return undefined;
    const prevIdx = (safeFrame - 1 + frames.length) % frames.length;
    return frames[prevIdx];
  }, [showOnion, frames, safeFrame]);

  const onionNext = useMemo(() => {
    if (!showOnion || frames.length <= 2) return undefined;
    const nextIdx = (safeFrame + 1) % frames.length;
    return frames[nextIdx];
  }, [showOnion, frames, safeFrame]);

  // Phase 13: 現在フレームのリグボーン・IK・ソケット・ヒットボックス解決座標（ギズモ表示＆ドラッグ用）
  const gizmoData = useMemo(() => {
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
    const bones: Array<{ name: string; parent?: string; x: number; y: number; px?: number; py?: number; ikTarget?: [number, number] }> = [];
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

  // Phase 16: グラフ内の `keys` アニメーショントラック抽出（直接編集対応ドープシート）
  const dopesheetTracks = useMemo(() => {
    const tracks: Array<{
      label: string;
      path: string[];
      times: number[];
      keys: Array<{ at: number; value: JsonValue; ease?: string }>;
    }> = [];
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
            keys.push({
              at: k[0],
              value: k[1] ?? 0,
              ...(typeof k[2] === "string" ? { ease: k[2] } : {}),
            });
          } else if (k && typeof k === "object" && !Array.isArray(k) && typeof (k as JsonObject).at === "number") {
            const ko = k as JsonObject;
            times.push(ko.at as number);
            keys.push({
              at: ko.at as number,
              value: ko.value ?? 0,
              ...(typeof ko.ease === "string" ? { ease: ko.ease } : {}),
            });
          }
        }
        if (times.length > 0) tracks.push({ label: path.join("."), path, times, keys });
        return;
      }
      for (const [k, v] of Object.entries(obj)) {
        if (tracks.length >= 8) break;
        if (v && typeof v === "object" && !Array.isArray(v)) {
          visit(v, [...path, k]);
        }
      }
    };
    visit(raw.vars, ["vars"]);
    visit(raw.rig, ["rig"]);
    visit(raw.nodes, ["nodes"]);
    return tracks;
  }, [model.raw, frames.length]);

  const cloneBuffer = (src: PixelBuffer): PixelBuffer => {
    const copy = new PixelBuffer(src.width, src.height);
    copy.rgba.set(src.rgba);
    return copy;
  };

  const abDiffCount = useMemo(
    () => (abEnabled && abSnapshot && currentBuf ? countDiffPixels(abSnapshot, currentBuf) : 0),
    [abEnabled, abSnapshot, currentBuf],
  );

  useEffect(() => {
    if (abEnabled && abCanvasRef.current && abSnapshot) {
      blitBufferToCanvas(abCanvasRef.current, abSnapshot, { silhouette: showSilhouette });
    }
  }, [abEnabled, abSnapshot, showSilhouette]);

  useEffect(() => {
    if (!currentBuf) return;
    if (mainCanvasRef.current) {
      if (light2d && !showNormal && !showSilhouette && !showTile3x3 && albedoBuf && activeNormalBuf && diffMode === "none") {
        blitNormalLitToCanvas(mainCanvasRef.current, albedoBuf, activeNormalBuf, lightPos[0], lightPos[1], strokePreview);
      } else if (showTile3x3 && !showSilhouette) {
        blitTile3x3ToCanvas(mainCanvasRef.current, currentBuf, strokePreview);
      } else {
        blitBufferToCanvas(mainCanvasRef.current, currentBuf, {
          silhouette: showSilhouette,
          silhouetteColor: bg === "light" ? [28, 32, 48, 255] : [232, 238, 248, 255],
          onionPrev,
          onionNext,
          strokeOverlay: strokePreview,
          diffCompare: beforeBuf,
          diffMode,
        });
      }
    }
    if (actualCanvasRef.current) {
      if (light2d && !showNormal && albedoBuf && activeNormalBuf && diffMode === "none") {
        blitNormalLitToCanvas(actualCanvasRef.current, albedoBuf, activeNormalBuf, lightPos[0], lightPos[1], strokePreview);
      } else {
        blitBufferToCanvas(actualCanvasRef.current, currentBuf, {
          strokeOverlay: strokePreview,
          diffCompare: beforeBuf,
          diffMode,
        });
      }
    }
  }, [currentBuf, albedoBuf, activeNormalBuf, light2d, lightPos, showNormal, showTile3x3, showSilhouette, bg, onionPrev, onionNext, strokePreview, beforeBuf, diffMode]);

  // 1px タッチアップドラッグ状態
  const strokeRef = useRef<{
    active: boolean;
    mode: "pen" | "eraser";
    lastPx: [number, number] | null;
    map: Map<string, { x: number; y: number; token: string | null; hex: string | null }>;
  }>({ active: false, mode: "pen", lastPx: null, map: new Map() });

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
    if (match) {
      setPenColor({ token: match.token, hex: match.hex });
    } else {
      setPenColor({ token: hex, hex });
    }
  };

  const eventToPixel = (e: React.PointerEvent<HTMLDivElement>): [number, number] | null => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rawX = Math.floor((e.clientX - rect.left) / effectiveZoom);
    const rawY = Math.floor((e.clientY - rect.top) / effectiveZoom);
    if (showTile3x3) {
      if (rawX < 0 || rawY < 0 || rawX >= canvasInfo.width * 3 || rawY >= canvasInfo.height * 3) return null;
      return [rawX % canvasInfo.width, rawY % canvasInfo.height];
    }
    if (rawX < 0 || rawY < 0 || rawX >= canvasInfo.width || rawY >= canvasInfo.height) return null;
    return [rawX, rawY];
  };

  const pushStrokePoint = (px: [number, number]) => {
    const st = strokeRef.current;
    const pts = st.lastPx ? bresenhamLine(st.lastPx[0], st.lastPx[1], px[0], px[1]) : [px];
    st.lastPx = px;
    const token = st.mode === "pen" ? penColor.token : null;
    const hex = st.mode === "pen" ? penColor.hex : null;
    let changed = false;
    const addPx = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= canvasInfo.width || y >= canvasInfo.height) return;
      const key = `${x},${y}`;
      const prev = st.map.get(key);
      if (!prev || prev.token !== token) {
        st.map.set(key, { x, y, token, hex });
        changed = true;
      }
    };
    for (const [x, y] of pts) {
      addPx(x, y);
      if (mirrorX) addPx(canvasInfo.width - 1 - x, y);
    }
    if (changed) {
      setStrokePreview([...st.map.values()].map((p) => ({ x: p.x, y: p.y, hex: p.hex })));
    }
  };

  const floodFillAt = (startX: number, startY: number) => {
    if (!albedoBuf || !editable) return;
    const w = albedoBuf.width;
    const h = albedoBuf.height;
    const src = albedoBuf.rgba;
    const editMap = new Map<string, PixelTouchEdit>();

    const fillFrom = (sx: number, sy: number) => {
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) return;
      const baseOff = (sy * w + sx) * 4;
      const tr = src[baseOff]!;
      const tg = src[baseOff + 1]!;
      const tb = src[baseOff + 2]!;
      const ta = src[baseOff + 3]!;

      const visited = new Uint8Array(w * h);
      const queue: Array<[number, number]> = [[sx, sy]];
      visited[sy * w + sx] = 1;

      for (let head = 0; head < queue.length; head++) {
        const [cx, cy] = queue[head]!;
        editMap.set(`${cx},${cy}`, { x: cx, y: cy, color: penColor.token });
        const neighbors: Array<[number, number]> = [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const idx = ny * w + nx;
          if (visited[idx]) continue;
          const o = idx * 4;
          if (src[o] === tr && src[o + 1] === tg && src[o + 2] === tb && src[o + 3] === ta) {
            visited[idx] = 1;
            queue.push([nx, ny]);
          }
        }
      }
    };

    fillFrom(startX, startY);
    if (mirrorX) fillFrom(w - 1 - startX, startY);

    const edits = [...editMap.values()];
    if (edits.length === 0) return;
    onEdit({
      label: `塗りつぶし（${edits.length} px）`,
      apply: (docText) => applyPixelTouchUp(docText, safeFrame, edits).text,
    });
  };

  const commitStroke = () => {
    const st = strokeRef.current;
    if (!st.active) return;
    st.active = false;
    st.lastPx = null;
    const edits: PixelTouchEdit[] = [...st.map.values()].map((p) => ({
      x: p.x,
      y: p.y,
      color: p.token,
    }));
    st.map.clear();
    setStrokePreview([]);
    if (edits.length === 0 || !editable) return;
    const label = st.mode === "pen" ? `1px 描画（${edits.length} px）` : `1px 消去（${edits.length} px）`;
    onEdit({
      label,
      apply: (src) => applyPixelTouchUp(src, safeFrame, edits).text,
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const px = eventToPixel(e);
    if (!px) return;
    if (e.button === 2 || e.altKey || tool === "eyedropper") {
      e.preventDefault();
      pickColorAt(px[0], px[1]);
      if (tool === "eyedropper") setTool("pen");
      return;
    }
    if (e.button !== 0 || !editable) return;
    if (tool === "bucket") {
      e.preventDefault();
      floodFillAt(px[0], px[1]);
      return;
    }
    if (tool === "pen" || tool === "eraser") {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      strokeRef.current = { active: true, mode: tool, lastPx: null, map: new Map() };
      pushStrokePoint(px);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (light2d) {
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const lx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const ly = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        setLightPos([lx, ly]);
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
    if (strokeRef.current.active && px) {
      pushStrokePoint(px);
    }
  };

  const commitGizmoDrag = () => {
    if (!gizmoDrag || !editable) {
      setGizmoDrag(null);
      return;
    }
    const g = gizmoDrag;
    setGizmoDrag(null);
    try {
      if (g.kind === "anchor") {
        onEdit({
          label: `基準点 anchor -> [${g.x}, ${g.y}]`,
          mergeKey: "gizmo:anchor",
          apply: (src) => setCanvasField(src, "anchor", [g.x, g.y]),
        });
      } else if (g.kind === "bone") {
        const lx = g.x - (g.parentX ?? 0);
        const ly = g.y - (g.parentY ?? 0);
        onEdit({
          label: `ボーン rig.${g.name} -> [${lx}, ${ly}]`,
          mergeKey: `gizmo:bone:${g.name}`,
          apply: (src) => setRigBoneOffset(src, g.name, [lx, ly]),
        });
      } else if (g.kind === "ik") {
        onEdit({
          label: `IK ターゲット rig.${g.name} -> [${g.x}, ${g.y}]`,
          mergeKey: `gizmo:ik:${g.name}`,
          apply: (src) => setRigIkTarget(src, g.name, [g.x, g.y]),
        });
      } else if (g.kind === "socket") {
        const vx = g.x - (g.parentX ?? 0);
        const vy = g.y - (g.parentY ?? 0);
        onEdit({
          label: `ソケット sockets.${g.name} -> [${vx}, ${vy}]`,
          mergeKey: `gizmo:socket:${g.name}`,
          apply: (src) => setSocketPos(src, g.name, [vx, vy]),
        });
      } else if (g.kind === "hitbox" && g.origRect) {
        onEdit({
          label: `ヒットボックス hitboxes.${g.name} -> [${g.x}, ${g.y}, ${g.origRect[2]}, ${g.origRect[3]}]`,
          mergeKey: `gizmo:hitbox:${g.name}`,
          apply: (src) => setHitboxRect(src, g.name, [g.x, g.y, g.origRect![2], g.origRect![3]]),
        });
      }
    } catch {
      // 継承元のみの定義など直接書き戻せない場合は無視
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

  // パラメータ追加フォーム
  const [addingParam, setAddingParam] = useState(false);
  const [newParamName, setNewParamName] = useState("");
  const [newParamType, setNewParamType] = useState<"int" | "number" | "color" | "bool">("int");
  const [addingPalette, setAddingPalette] = useState(false);
  const [newPalName, setNewPalName] = useState("");
  const [newPalKind, setNewPalKind] = useState<"color" | "ramp">("color");

  const diag = model.render?.diagnostics;
  const frameStat = diag?.frames[safeFrame];
  const paramEntries = compiled ? [...compiled.params.values()] : [];

  const handleAddParam = () => {
    const name = newParamName.trim();
    if (!name) return;
    const def: JsonValue =
      newParamType === "int"
        ? { type: "int", value: 1, min: 0, max: 16 }
        : newParamType === "number"
          ? { type: "number", value: 0.5, min: 0, max: 1 }
          : newParamType === "color"
            ? { type: "color", value: "#5fcde4" }
            : { type: "bool", value: false };
    try {
      onEdit({ label: `params.${name} を追加`, apply: (src) => addGraphParam(src, name, def) });
      setNewParamName("");
      setAddingParam(false);
    } catch {
      // 不正な名前は無視
    }
  };

  const handleAddPalette = () => {
    const name = newPalName.trim();
    if (!name) return;
    const val: JsonValue =
      newPalKind === "color" ? "#5fcde4" : ["#222034", "#3f3f74", "#5b6ee1", "#9badb7"];
    try {
      onEdit({ label: `palette.${name} を追加`, apply: (src) => addPaletteEntry(src, name, val) });
      setNewPalName("");
      setAddingPalette(false);
    } catch {
      // 不正な名前は無視
    }
  };

  return (
    <div className="px-main">
      {/* 左〜中央: ピクセルアートプレビューステージ */}
      <div className="px-stage">
        {/* 上段ツールバー: 表示切替・背景・倍率 */}
        <div className="px-head">
          <div className="px-segment" role="group" aria-label="タッチアップツール">
            <button
              type="button"
              aria-pressed={tool === "inspect"}
              onClick={() => setTool("inspect")}
              title="確認ツール (V)"
              data-testid="tool-inspect"
            >
              <CursorIcon size={14} /> 確認
            </button>
            <button
              type="button"
              aria-pressed={tool === "pen"}
              onClick={() => setTool("pen")}
              title="1px ペン (P) → pixel.patch"
              data-testid="tool-pen"
            >
              <PenIcon size={14} /> ペン
            </button>
            <button
              type="button"
              aria-pressed={tool === "bucket"}
              onClick={() => setTool("bucket")}
              title="バケツ塗りつぶし (F) → pixel.patch"
              data-testid="tool-bucket"
            >
              <BucketIcon size={14} /> バケツ
            </button>
            <button
              type="button"
              aria-pressed={tool === "eraser"}
              onClick={() => setTool("eraser")}
              title="1px 消しゴム (E) → pixel.patch"
              data-testid="tool-eraser"
            >
              <EraserIcon size={14} /> 消しゴム
            </button>
            <button
              type="button"
              aria-pressed={tool === "eyedropper"}
              onClick={() => setTool("eyedropper")}
              title="スポイト (I / 右クリック / Alt+クリック)"
              data-testid="tool-eyedropper"
            >
              <EyedropperIcon size={14} /> スポイト
            </button>
          </div>

          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={mirrorX}
            onClick={() => setMirrorX((v) => !v)}
            title="左右対称ミラー描画 (M)"
            data-testid="btn-mirror-x"
          >
            <MirrorIcon size={14} /> 対称
          </button>

          <div className="px-grow" />

          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={light2d}
            onClick={() => setLight2d((v) => !v)}
            title="マウス追従 2D 法線ライトプレビュー (L)"
            data-testid="btn-2d-light"
          >
            <LightIcon size={14} /> 2Dライト
          </button>

          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={showGizmos}
            onClick={() => setShowGizmos((v) => !v)}
            title="リグ・IK・ソケット・ヒットボックス・基準点ギズモ直接編集 (K)"
            data-testid="btn-gizmos"
          >
            ギズモ
          </button>

          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={showGrid}
            onClick={() => setShowGrid((v) => !v)}
            title="ピクセルグリッド (G)"
          >
            グリッド
          </button>
          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={showSilhouette}
            onClick={() => setShowSilhouette((v) => !v)}
          >
            シルエット
          </button>
          {normalFrames && normalFrames.length > 0 && (
            <button
              type="button"
              className="px-toggle-btn"
              aria-pressed={showNormal}
              onClick={() => setShowNormal((v) => !v)}
              data-testid="toggle-normal"
            >
              法線
            </button>
          )}
          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={showTile3x3}
            onClick={() => setShowTile3x3((v) => !v)}
            data-testid="toggle-tile3x3"
          >
            3×3
          </button>
          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={showAnchor}
            onClick={() => setShowAnchor((v) => !v)}
          >
            基準点
          </button>
          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={abEnabled}
            onClick={() => {
              if (!abEnabled && currentBuf) {
                setAbSnapshot(cloneBuffer(currentBuf));
                setAbSnapshotLabel(`固定 A (${LOOK_LABELS[activeLook]})`);
              }
              setAbEnabled((v) => !v);
            }}
            title="左右スワイプ A/B 比較モード"
            data-testid="toggle-ab-swipe"
          >
            A/B 比較
          </button>
          {frames.length > 1 && (
            <button
              type="button"
              className="px-toggle-btn"
              aria-pressed={showOnion}
              onClick={() => setShowOnion((v) => !v)}
            >
              オニオン
            </button>
          )}
          {critique && (
            <button
              type="button"
              className="px-toggle-btn"
              aria-pressed={showCritiqueOverlay}
              onClick={() => setShowCritiqueOverlay((v) => !v)}
              title="職人批評 v3: ピクセルクロール等の指摘座標をキャンバスへ重ねて表示"
              data-testid="toggle-critique-overlay"
            >
              批評 {critique.grade} ({critique.craftScore})
            </button>
          )}

          <div className="px-segment" role="group" aria-label="背景">
            <button type="button" aria-pressed={bg === "dark"} onClick={() => onBgChange("dark")}>
              暗
            </button>
            <button type="button" aria-pressed={bg === "light"} onClick={() => onBgChange("light")}>
              明
            </button>
            <button type="button" aria-pressed={bg === "checker"} onClick={() => onBgChange("checker")}>
              市松
            </button>
          </div>

          <select
            className="px-select-sm"
            aria-label="表示倍率"
            value={zoomMode}
            onChange={(e) => setZoomMode(Number(e.target.value))}
          >
            <option value={0}>自動 ({effectiveZoom}x)</option>
            <option value={4}>4x</option>
            <option value={8}>8x</option>
            <option value={12}>12x</option>
            <option value={16}>16x</option>
            <option value={24}>24x</option>
          </select>
        </div>

        {/* サブバー: 1px ペンのアクティブ色 & クイックパレットチップ */}
        <div className="px-subbar">
          <div className="px-pen-color">
            <span className="px-caption">1px 色:</span>
            <label className="px-pen-swatch" style={{ backgroundColor: penColor.hex }} title="自由色を選択">
              <input
                type="color"
                value={penColor.hex.slice(0, 7)}
                onChange={(e) => setPenColor({ token: e.target.value, hex: e.target.value })}
                aria-label="1px ペンの色"
              />
            </label>
            <span className="px-caption px-mono" data-testid="pen-token">
              {penColor.token}
            </span>
          </div>

          {model.paletteChips.length > 0 && (
            <div className="px-chip-strip" role="group" aria-label="パレットクイック選択">
              {model.paletteChips.map((chip: PaletteChip) => (
                <button
                  key={chip.token}
                  type="button"
                  className="px-chip"
                  style={{ backgroundColor: chip.hex }}
                  aria-pressed={penColor.token === chip.token}
                  title={`${chip.label} (${chip.hex})`}
                  onClick={() => {
                    setPenColor({ token: chip.token, hex: chip.hex });
                    if (tool === "inspect" || tool === "eraser") setTool("pen");
                  }}
                />
              ))}
            </div>
          )}

          <div className="px-grow" />
          {model.directions.length > 0 && (
            <div className="px-row" style={{ gap: 4 }} data-testid="dir-selector">
              <div className="px-segment" role="group" aria-label="4 方向切替">
                {model.directions.map((d) => {
                  const isActive = (activeDirection || model.directions[0]) === d;
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => onDirectionChange(d)}
                      data-testid={`dir-btn-${d}`}
                    >
                      {DIR_LABELS[d]}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="px-toggle-btn"
                aria-pressed={showDir4Strip}
                onClick={() => setShowDir4Strip((v) => !v)}
                data-testid="toggle-dir4-strip"
                title="4 方向を並べて同時確認"
              >
                4方向一覧
              </button>
            </div>
          )}
          {model.clipNames.length > 0 && (
            <label className="px-row" style={{ gap: 4 }}>
              <span className="px-caption">クリップ:</span>
              <select
                className="px-select-sm px-mono"
                value={model.clipNames.includes(activeClip) ? activeClip : ""}
                onChange={(e) => onClipChange(e.target.value)}
                data-testid="select-clip"
              >
                <option value="">（既定）</option>
                {model.clipNames.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          )}
          {model.variantNames.length > 0 && (
            <label className="px-row" style={{ gap: 4 }}>
              <span className="px-caption">バリアント:</span>
              <select
                className="px-select-sm px-mono"
                value={model.variantNames.includes(activeVariant) ? activeVariant : ""}
                onChange={(e) => onVariantChange(e.target.value)}
                data-testid="select-variant"
              >
                <option value="">（既定）</option>
                {model.variantNames.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="px-row" style={{ gap: 4 }}>
            <span className="px-caption">ルック:</span>
            <select
              className="px-select-sm"
              aria-label="時代別ルック"
              value={activeLook}
              onChange={(e) => onLookChange(e.target.value as LookPreset)}
              data-testid="select-look"
            >
              {LOOK_PRESETS.map((lk) => (
                <option key={lk} value={lk}>
                  {LOOK_LABELS[lk]}
                </option>
              ))}
            </select>
          </label>
          <span className="px-caption px-mono" data-testid="patch-target">
            {trailingPatchId
              ? `補正先: nodes.${trailingPatchId}`
              : "補正先: 初回描画時に nodes.touch (pixel.patch) を自動挿入"}
          </span>
        </div>

        {/* AI 外部編集レビューバー（SSE 外部変更検知時に自動表示） */}
        {externalBeforeFrames && (
          <div className="px-diff-bar" data-testid="ai-diff-bar">
            <span className="px-diff-bar__title">AI / 外部編集を検出</span>
            <Badge tone="primary">
              <span data-testid="ai-diff-count">差分 {diffPixelCount} px</span>
            </Badge>
            <div className="px-segment" role="group" aria-label="差分表示切替">
              <button
                type="button"
                aria-pressed={diffMode === "none"}
                onClick={() => setDiffMode("none")}
                data-testid="btn-diff-after"
              >
                変更後
              </button>
              <button
                type="button"
                aria-pressed={diffMode === "highlight"}
                onClick={() => setDiffMode((m) => (m === "highlight" ? "none" : "highlight"))}
                data-testid="btn-diff-highlight"
              >
                差分ハイライト
              </button>
              <button
                type="button"
                aria-pressed={diffMode === "before"}
                onClick={() => setDiffMode((m) => (m === "before" ? "none" : "before"))}
                data-testid="btn-diff-before"
              >
                変更前を表示
              </button>
            </div>
            <div className="px-grow" />
            <Button size="sm" variant="secondary" onClick={onRevertExternal} disabled={!editable} data-testid="btn-diff-revert">
              外部変更を元に戻す
            </Button>
            <Button size="sm" variant="ghost" onClick={onDismissExternalDiff} data-testid="btn-diff-dismiss">
              確認済み
            </Button>
          </div>
        )}

        {/* Phase 16: 左右スワイプ A/B 比較バー */}
        {abEnabled && abSnapshot && (
          <div className="px-ab-bar" data-testid="ab-swipe-bar">
            <span className="px-ab-bar__tag">左: {abSnapshotLabel}</span>
            <span className="px-ab-bar__tag px-ab-bar__tag--b">右: 現在 B ({LOOK_LABELS[activeLook]})</span>
            <Badge tone={abDiffCount > 0 ? "primary" : "neutral"}>
              <span data-testid="ab-diff-count">差分 {abDiffCount} px</span>
            </Badge>
            <input
              type="range"
              className="px-slider"
              min={0}
              max={100}
              value={abSwipe}
              onChange={(e) => setAbSwipe(Number(e.target.value))}
              aria-label="A/B スワイプ位置"
              data-testid="ab-swipe-slider"
              style={{ maxWidth: 160 }}
            />
            <span className="px-caption px-mono">{abSwipe}%</span>
            <div className="px-grow" />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                if (currentBuf) {
                  setAbSnapshot(cloneBuffer(currentBuf));
                  setAbSnapshotLabel(`固定 A (${LOOK_LABELS[activeLook]})`);
                }
              }}
              data-testid="ab-pin-a"
            >
              現在を A に固定
            </Button>
          </div>
        )}

        {/* Phase 35: 4 方向プレビューストリップ */}
        {showDir4Strip && dir4Previews.length > 0 && (
          <div className="px-dir4-strip" data-testid="dir4-strip">
            {dir4Previews.map(({ dir, buf }) => {
              const isCur = (activeDirection || model.directions[0]) === dir;
              return (
                <button
                  key={dir}
                  type="button"
                  className={`px-dir4-card${isCur ? " is-active" : ""}`}
                  onClick={() => onDirectionChange(dir)}
                  data-testid={`dir4-card-${dir}`}
                >
                  <div className={`px-dir4-card__box px-bg-${bg}`}>
                    {buf ? <SmallPixelCanvas buffer={buf} scale={Math.max(1, Math.min(3, Math.floor(48 / Math.max(buf.width, buf.height, 1))))} /> : <span>—</span>}
                  </div>
                  <span className="px-caption px-mono">{DIR_LABELS[dir]}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* メイン拡大キャンバス */}
        <div ref={viewRef} className="px-view" data-bg={bg}>
          {currentBuf ? (
            <div
              className="px-canvas-frame"
              data-tool={tool}
              data-testid="pixel-stage"
              style={{ width: `${displayW}px`, height: `${displayH}px` }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={() => setHoverPx(null)}
              onContextMenu={(e) => e.preventDefault()}
            >
              <canvas
                ref={mainCanvasRef}
                className="px-pixel-canvas"
                style={abEnabled && abSnapshot && !showTile3x3 ? { clipPath: `inset(0 0 0 ${abSwipe}%)` } : undefined}
              />
              {abEnabled && abSnapshot && !showTile3x3 && (
                <>
                  <canvas
                    ref={abCanvasRef}
                    className="px-pixel-canvas px-ab-overlay"
                    style={{ clipPath: `inset(0 ${100 - abSwipe}% 0 0)` }}
                  />
                  <div
                    className="px-ab-divider"
                    data-testid="ab-swipe-divider"
                    style={{ left: `${abSwipe}%` }}
                    onPointerDown={(ev) => {
                      ev.stopPropagation();
                      const parent = ev.currentTarget.parentElement;
                      if (!parent) return;
                      const rect = parent.getBoundingClientRect();
                      const onMove = (me: PointerEvent) => {
                        const pct = Math.max(0, Math.min(100, Math.round(((me.clientX - rect.left) / rect.width) * 100)));
                        setAbSwipe(pct);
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
              <svg
                className="px-overlay-svg"
                viewBox={`0 0 ${showTile3x3 ? canvasInfo.width * 3 : canvasInfo.width} ${showTile3x3 ? canvasInfo.height * 3 : canvasInfo.height}`}
                preserveAspectRatio="none"
              >
                {showGrid && effectiveZoom >= 4 && (
                  <g>
                    {Array.from(
                      { length: (showTile3x3 ? canvasInfo.width * 3 : canvasInfo.width) - 1 },
                      (_, i) => i + 1,
                    ).map((x) => {
                      const isTileBoundary = showTile3x3 && x % canvasInfo.width === 0;
                      const isMajor = !showTile3x3 && x % 4 === 0;
                      return (
                        <line
                          key={`vx${x}`}
                          x1={x}
                          y1={0}
                          x2={x}
                          y2={showTile3x3 ? canvasInfo.height * 3 : canvasInfo.height}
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
                    {Array.from(
                      { length: (showTile3x3 ? canvasInfo.height * 3 : canvasInfo.height) - 1 },
                      (_, i) => i + 1,
                    ).map((y) => {
                      const isTileBoundary = showTile3x3 && y % canvasInfo.height === 0;
                      const isMajor = !showTile3x3 && y % 4 === 0;
                      return (
                        <line
                          key={`hy${y}`}
                          x1={0}
                          y1={y}
                          x2={showTile3x3 ? canvasInfo.width * 3 : canvasInfo.width}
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
                    <line x1={canvasInfo.anchor[0] + 0.5} y1={0} x2={canvasInfo.anchor[0] + 0.5} y2={canvasInfo.height} strokeDasharray={`${3 / effectiveZoom}`} />
                    <line x1={0} y1={canvasInfo.anchor[1] + 0.5} x2={canvasInfo.width} y2={canvasInfo.anchor[1] + 0.5} strokeDasharray={`${3 / effectiveZoom}`} />
                    <rect x={canvasInfo.anchor[0]} y={canvasInfo.anchor[1]} width={1} height={1} fill="none" />
                  </g>
                )}

                {mirrorX && !showTile3x3 && (
                  <line
                    x1={canvasInfo.width / 2}
                    y1={0}
                    x2={canvasInfo.width / 2}
                    y2={canvasInfo.height}
                    stroke="rgba(95, 205, 228, 0.85)"
                    strokeWidth={1.5 / effectiveZoom}
                    strokeDasharray={`${3 / effectiveZoom}`}
                  />
                )}

                {light2d && !showTile3x3 && (
                  <g stroke="rgba(255, 214, 102, 0.9)" strokeWidth={1.5 / effectiveZoom} fill="none">
                    <circle
                      cx={lightPos[0] * canvasInfo.width}
                      cy={lightPos[1] * canvasInfo.height}
                      r={1.4}
                    />
                    <circle
                      cx={lightPos[0] * canvasInfo.width}
                      cy={lightPos[1] * canvasInfo.height}
                      r={0.3}
                      fill="rgba(255, 232, 150, 0.95)"
                    />
                  </g>
                )}

                {showGizmos && !showTile3x3 && gizmoData && (
                  <g className="px-gizmos-layer" data-testid="gizmos-overlay">
                    {/* ヒットボックス矩形 */}
                    {gizmoData.hitboxes.map((hb) => {
                      const draggingThis = gizmoDrag?.kind === "hitbox" && gizmoDrag.name === hb.name;
                      const rx = draggingThis ? gizmoDrag.x : hb.rect[0];
                      const ry = draggingThis ? gizmoDrag.y : hb.rect[1];
                      const stroke =
                        hb.kind === "hitbox" ? "#ff5a6e" : hb.kind === "hurtbox" ? "#5fcde4" : "#f4c542";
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
                              setGizmoDrag({ kind: "hitbox", name: hb.name, x: rx, y: ry, origRect: hb.rect });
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
                              setGizmoDrag({
                                kind: "bone",
                                name: b.name,
                                x: Math.round(bx),
                                y: Math.round(by),
                                parentX: Math.round(b.px ?? 0),
                                parentY: Math.round(b.py ?? 0),
                              });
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
                                  setGizmoDrag({ kind: "ik", name: b.name, x: Math.round(ikX), y: Math.round(ikY) });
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
                          <line
                            x1={sx - 0.8}
                            y1={sy + 0.5}
                            x2={sx + 1.8}
                            y2={sy + 0.5}
                            stroke="#48e898"
                            strokeWidth={1.6 / effectiveZoom}
                          />
                          <line
                            x1={sx + 0.5}
                            y1={sy - 0.8}
                            x2={sx + 0.5}
                            y2={sy + 1.8}
                            stroke="#48e898"
                            strokeWidth={1.6 / effectiveZoom}
                          />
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
                              setGizmoDrag({
                                kind: "socket",
                                name: sk.name,
                                x: Math.round(sx),
                                y: Math.round(sy),
                                parentX: Math.round(boneRef?.x ?? 0),
                                parentY: Math.round(boneRef?.y ?? 0),
                              });
                            }}
                          />
                        </g>
                      );
                    })}

                    {/* ドラッグ可能な基準点 anchor ピン */}
                    {(() => {
                      const ax = gizmoDrag?.kind === "anchor" ? gizmoDrag.x : canvasInfo.anchor[0];
                      const ay = gizmoDrag?.kind === "anchor" ? gizmoDrag.y : canvasInfo.anchor[1];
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
                            setGizmoDrag({ kind: "anchor", name: "anchor", x: ax, y: ay });
                          }}
                        />
                      );
                    })()}
                  </g>
                )}

                {showCritiqueOverlay && !showTile3x3 && critique && (
                  <g data-testid="critique-overlay">
                    {currentCrawlHits.map((hit, idx) => {
                      const col =
                        hit.kind === "color_flicker"
                          ? "#f4c542"
                          : hit.kind === "pop_in"
                            ? "#48e898"
                            : "#ff5a6e";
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
          <span>
            {hoverPx ? `(${hoverPx.x}, ${hoverPx.y})` : "(-, -)"}
          </span>
          {hoverPx && (
            <span className="px-diag-bar__hex">
              <span
                className="px-diag-bar__dot"
                style={{ backgroundColor: hoverPx.hex ?? "transparent" }}
              />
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

        {/* アニメーション再生バー & フレームストリップ */}
        {frames.length > 1 && (
          <>
            <div className="px-transport">
              <div className="px-transport__buttons">
                <Button
                  size="sm"
                  variant="ghost"
                  className="az-btn--icon"
                  aria-label="前のフレーム"
                  onClick={() => {
                    setPlaying(false);
                    onFrameChange((safeFrame - 1 + frames.length) % frames.length);
                  }}
                >
                  <StepBackIcon size={15} />
                </Button>
                <Button
                  size="sm"
                  variant={playing ? "primary" : "secondary"}
                  className="az-btn--icon"
                  aria-label={playing ? "一時停止" : "再生"}
                  onClick={() => setPlaying((v) => !v)}
                >
                  {playing ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="az-btn--icon"
                  aria-label="次のフレーム"
                  onClick={() => {
                    setPlaying(false);
                    onFrameChange((safeFrame + 1) % frames.length);
                  }}
                >
                  <StepForwardIcon size={15} />
                </Button>
              </div>

              <span className="px-caption px-mono">
                {safeFrame + 1} / {frames.length} ({canvasInfo.fps} fps{canvasInfo.loop ? " loop" : ""})
              </span>

              <div className="px-grow" />

              <div className="px-segment" role="group" aria-label="再生速度">
                {[0.25, 0.5, 1, 2].map((s) => (
                  <button key={s} type="button" aria-pressed={speed === s} onClick={() => setSpeed(s)}>
                    {s}x
                  </button>
                ))}
              </div>
            </div>
            <div className="px-film">
              {frames.map((buf, idx) => {
                const durMs = canvasInfo.frameDurations?.[idx] ?? Math.round(1000 / Math.max(1, canvasInfo.fps));
                return (
                  <FrameThumb
                    key={idx}
                    buffer={buf}
                    index={idx}
                    durationMs={durMs}
                    current={idx === safeFrame}
                    bg={bg}
                    onClick={() => {
                      setPlaying(false);
                      onFrameChange(idx);
                    }}
                  />
                );
              })}
            </div>
            {/* Phase 35: フレーム別再生時間 (frameDurations) インライン編集バー */}
            <div className="px-dur-bar" data-testid="frame-durations-bar">
              <span className="px-caption">フレーム時間 (ms):</span>
              <div className="px-dur-bar__inputs">
                {frames.map((_, idx) => {
                  const defaultMs = Math.round(1000 / Math.max(1, canvasInfo.fps));
                  const curMs = canvasInfo.frameDurations?.[idx] ?? defaultMs;
                  const canEditDur = editable && !activeClip && model.canEditLocalFrameDurations;
                  return (
                    <DurationInput
                      key={idx}
                      index={idx}
                      value={curMs}
                      disabled={!canEditDur}
                      onCommit={(v) => {
                        const baseArr = frames.map((__, j) => canvasInfo.frameDurations?.[j] ?? defaultMs);
                        baseArr[idx] = v;
                        try {
                          onEdit({
                            label: `F${idx} の表示時間を ${v}ms へ変更`,
                            mergeKey: `frameDurations:${idx}`,
                            apply: (src) => setFrameDurations(src, baseArr),
                          });
                        } catch {
                          // CST 制約エラー時は変更しない
                        }
                      }}
                    />
                  );
                })}
              </div>
              {canvasInfo.frameDurations && editable && !activeClip && model.canEditLocalFrameDurations && (
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="frame-dur-reset"
                  onClick={() => {
                    try {
                      onEdit({
                        label: "frameDurations を均等 FPS へ戻す",
                        apply: (src) => setFrameDurations(src, undefined),
                      });
                    } catch {
                      // ignore
                    }
                  }}
                >
                  均等に戻す
                </Button>
              )}
              {activeClip && <span className="px-caption">※ クリップ選択中は表示のみ</span>}
              {!activeClip && !model.canEditLocalFrameDurations && (
                <span className="px-caption">※ 継承元の canvas のため表示のみ</span>
              )}
            </div>
            {dopesheetTracks.length > 0 && (
              <div className="px-dopesheet" data-testid="dopesheet">
                {dopesheetTracks.map((tr) => (
                  <div key={tr.label} className="px-dopesheet__row">
                    <span className="px-dopesheet__label px-mono">{tr.label}</span>
                    <div className="px-dopesheet__lane">
                      {frames.map((_, fi) => {
                        const t = frames.length <= 1 ? 0 : canvasInfo.loop ? fi / frames.length : fi / (frames.length - 1);
                        const matchIdx = tr.keys.findIndex(
                          (k) => Math.abs(k.at - t) <= 0.5 / Math.max(1, frames.length),
                        );
                        const hasKey = matchIdx >= 0;
                        const isSel = dopesheetSel?.trackLabel === tr.label && dopesheetSel.frameIdx === fi;
                        return (
                          <button
                            key={fi}
                            type="button"
                            className={`px-dopesheet__cell${fi === safeFrame ? " is-active" : ""}${isSel ? " is-selected" : ""}`}
                            data-testid={`dopesheet-cell-${tr.label}-${fi}`}
                            onClick={() => {
                              setPlaying(false);
                              onFrameChange(fi);
                              setDopesheetSel({ trackLabel: tr.label, frameIdx: fi });
                              const curVal = hasKey ? tr.keys[matchIdx]!.value : tr.keys[0]?.value ?? 0;
                              setDopesheetDraftVal(typeof curVal === "string" ? curVal : JSON.stringify(curVal));
                            }}
                            title={`${tr.label} F${fi}`}
                          >
                            {hasKey && <span className="px-dopesheet__diamond" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                {(() => {
                  if (!dopesheetSel) return null;
                  const tr = dopesheetTracks.find((x) => x.label === dopesheetSel.trackLabel);
                  if (!tr) return null;
                  const fi = dopesheetSel.frameIdx;
                  const t = Math.round(
                    (frames.length <= 1 ? 0 : canvasInfo.loop ? fi / frames.length : fi / (frames.length - 1)) * 1000,
                  ) / 1000;
                  const matchIdx = tr.keys.findIndex(
                    (k) => Math.abs(k.at - t) <= 0.5 / Math.max(1, frames.length),
                  );
                  const existing = matchIdx >= 0 ? tr.keys[matchIdx]! : null;
                  const parseDraft = (raw: string): JsonValue => {
                    const s = raw.trim();
                    if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
                    if (s === "true") return true;
                    if (s === "false") return false;
                    if (s.startsWith("[") && s.endsWith("]")) {
                      try {
                        return JSON.parse(s) as JsonValue;
                      } catch {
                        return s;
                      }
                    }
                    return s;
                  };
                  const toJsonKeys = (list: typeof tr.keys): JsonValue[] =>
                    list.map((k) => (k.ease && k.ease !== "linear" ? [k.at, k.value, k.ease] : [k.at, k.value]));
                  return (
                    <div className="px-dopesheet-editor" data-testid="dopesheet-key-editor">
                      <span className="px-mono px-caption">
                        {tr.label} @ F{fi} (t={t})
                      </span>
                      <input
                        type="text"
                        className="px-text-input px-text-input--mono"
                        style={{ width: 96 }}
                        value={dopesheetDraftVal}
                        disabled={!editable}
                        aria-label="キー値"
                        data-testid="dopesheet-value-input"
                        onChange={(e) => setDopesheetDraftVal(e.target.value)}
                      />
                      <select
                        className="px-select-sm"
                        value={existing?.ease ?? "linear"}
                        disabled={!editable || !existing}
                        aria-label="イージング"
                        onChange={(e) => {
                          if (!existing) return;
                          const next = tr.keys.map((k, i) =>
                            i === matchIdx ? { ...k, ease: e.target.value } : k,
                          );
                          onEdit({
                            label: `${tr.label} キーのイージングを変更`,
                            apply: (src) => setKeysArrayAtPath(src, tr.path, toJsonKeys(next)),
                          });
                        }}
                      >
                        {EASING_NAMES.map((en) => (
                          <option key={en} value={en}>
                            {en}
                          </option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={!editable}
                        data-testid={existing ? "dopesheet-save-key" : "dopesheet-add-key"}
                        onClick={() => {
                          const val = parseDraft(dopesheetDraftVal);
                          const next = existing
                            ? tr.keys.map((k, i) => (i === matchIdx ? { ...k, value: val } : k))
                            : [...tr.keys, { at: t, value: val }];
                          onEdit({
                            label: existing ? `${tr.label} F${fi} キーを更新` : `${tr.label} F${fi} へキー追加`,
                            apply: (src) => setKeysArrayAtPath(src, tr.path, toJsonKeys(next)),
                          });
                        }}
                      >
                        {existing ? "キー更新" : "+ キー追加"}
                      </Button>
                      {existing && tr.keys.length > 2 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!editable}
                          data-testid="dopesheet-del-key"
                          onClick={() => {
                            const next = tr.keys.filter((_, i) => i !== matchIdx);
                            onEdit({
                              label: `${tr.label} F${fi} キーを削除`,
                              apply: (src) => setKeysArrayAtPath(src, tr.path, toJsonKeys(next)),
                            });
                          }}
                        >
                          削除
                        </Button>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </>
        )}
      </div>

      {/* 右サイドバー: params / palette / canvas */}
      <aside className="px-side">
        {/* params */}
        <Section
          title="調整 (params)"
          count={paramEntries.length}
          action={
            <button
              type="button"
              className="px-icon-btn"
              title="調整値を追加"
              disabled={!editable}
              onClick={() => setAddingParam((v) => !v)}
            >
              <PlusIcon size={15} />
            </button>
          }
        >
          {addingParam && (
            <div className="px-pal-item">
              <div className="px-row">
                <input
                  className="px-text-input px-text-input--mono"
                  placeholder="名前 (例: mainColor)"
                  value={newParamName}
                  onChange={(e) => setNewParamName(e.target.value)}
                />
                <select
                  className="px-select-sm"
                  value={newParamType}
                  onChange={(e) => setNewParamType(e.target.value as "int" | "number" | "color" | "bool")}
                >
                  <option value="int">int</option>
                  <option value="number">number</option>
                  <option value="color">color</option>
                  <option value="bool">bool</option>
                </select>
                <Button size="sm" variant="primary" onClick={handleAddParam}>
                  追加
                </Button>
              </div>
            </div>
          )}

          {paramEntries.length === 0 ? (
            <p className="px-caption">params はまだありません。</p>
          ) : (
            paramEntries.map((p) => {
              const title = p.label ? `${p.label}` : p.name;
              if (p.type === "int" || p.type === "number") {
                const num = typeof p.value === "number" ? p.value : 0;
                const min = p.min ?? (p.type === "int" ? 0 : 0);
                const max = p.max ?? (p.type === "int" ? Math.max(16, num * 2) : Math.max(1, num * 2));
                const step = p.type === "int" ? 1 : 0.05;
                return (
                  <div key={p.name} className="px-field">
                    <div className="px-field__head">
                      <div>
                        <span className="px-field__label">{title}</span>{" "}
                        <span className="px-field__key">${p.name}</span>
                      </div>
                      <button
                        type="button"
                        className="px-icon-btn"
                        title={`${p.name} を削除`}
                        disabled={!editable}
                        onClick={() =>
                          onEdit({ label: `params.${p.name} を削除`, apply: (src) => removeGraphParam(src, p.name) })
                        }
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                    <div className="px-row">
                      <input
                        type="range"
                        className="px-slider"
                        min={min}
                        max={max}
                        step={step}
                        value={num}
                        disabled={!editable}
                        aria-label={p.name}
                        data-testid={`param-slider-${p.name}`}
                        onChange={(e) => {
                          const next = p.type === "int" ? Math.round(Number(e.target.value)) : Number(e.target.value);
                          onEdit({
                            label: `${title} を変更`,
                            mergeKey: `param:${p.name}`,
                            apply: (src) => setGraphParamValue(src, p.name, next),
                          });
                        }}
                      />
                      <input
                        type="number"
                        className="px-num-input"
                        step={step}
                        value={num}
                        disabled={!editable}
                        aria-label={`${p.name} 数値`}
                        data-testid={`param-num-${p.name}`}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          const next = p.type === "int" ? Math.round(v) : v;
                          onEdit({
                            label: `${title} を変更`,
                            mergeKey: `param:${p.name}`,
                            apply: (src) => setGraphParamValue(src, p.name, next),
                          });
                        }}
                      />
                    </div>
                  </div>
                );
              }

              if (p.type === "color") {
                const hex = Array.isArray(p.value) && p.value.length === 4 ? formatHexColor(p.value as Rgba) : "#ffffff";
                return (
                  <div key={p.name} className="px-field">
                    <div className="px-field__head">
                      <div>
                        <span className="px-field__label">{title}</span>{" "}
                        <span className="px-field__key">${p.name}</span>
                      </div>
                      <button
                        type="button"
                        className="px-icon-btn"
                        title={`${p.name} を削除`}
                        disabled={!editable}
                        onClick={() =>
                          onEdit({ label: `params.${p.name} を削除`, apply: (src) => removeGraphParam(src, p.name) })
                        }
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                    <div className="px-row">
                      <label className="px-pen-swatch" style={{ backgroundColor: hex }}>
                        <input
                          type="color"
                          value={hex.slice(0, 7)}
                          disabled={!editable}
                          aria-label={`${p.name} 色`}
                          data-testid={`param-color-${p.name}`}
                          onChange={(e) =>
                            onEdit({
                              label: `${title} を変更`,
                              mergeKey: `param:${p.name}`,
                              apply: (src) => setGraphParamValue(src, p.name, e.target.value),
                            })
                          }
                        />
                      </label>
                      <input
                        className="px-text-input px-text-input--mono"
                        value={typeof p.rawValue === "string" ? p.rawValue : hex}
                        disabled={!editable}
                        aria-label={`${p.name} HEX`}
                        data-testid={`param-hex-${p.name}`}
                        onChange={(e) => {
                          const v = e.target.value.trim();
                          if (/^#[0-9a-fA-F]{3,8}$/.test(v)) {
                            onEdit({
                              label: `${title} を変更`,
                              mergeKey: `param:${p.name}`,
                              apply: (src) => setGraphParamValue(src, p.name, v),
                            });
                          }
                        }}
                      />
                    </div>
                  </div>
                );
              }

              if (p.type === "bool") {
                return (
                  <div key={p.name} className="px-field">
                    <div className="px-field__head">
                      <Switch
                        label={`${title} ($${p.name})`}
                        checked={p.value === true}
                        disabled={!editable}
                        onChange={(next) =>
                          onEdit({
                            label: `${title} を変更`,
                            apply: (src) => setGraphParamValue(src, p.name, next),
                          })
                        }
                      />
                    </div>
                  </div>
                );
              }

              // vec2
              const vec = Array.isArray(p.value) ? [Number(p.value[0] ?? 0), Number(p.value[1] ?? 0)] : [0, 0];
              return (
                <div key={p.name} className="px-field">
                  <div className="px-field__head">
                    <div>
                      <span className="px-field__label">{title}</span>{" "}
                      <span className="px-field__key">${p.name}</span>
                    </div>
                  </div>
                  <div className="px-row">
                    <span className="px-caption">X</span>
                    <input
                      type="number"
                      className="px-num-input"
                      value={vec[0]}
                      disabled={!editable}
                      onChange={(e) => {
                        const x = Number(e.target.value);
                        if (!Number.isFinite(x)) return;
                        onEdit({
                          label: `${title} を変更`,
                          mergeKey: `param:${p.name}`,
                          apply: (src) => setGraphParamValue(src, p.name, [x, vec[1]!]),
                        });
                      }}
                    />
                    <span className="px-caption">Y</span>
                    <input
                      type="number"
                      className="px-num-input"
                      value={vec[1]}
                      disabled={!editable}
                      onChange={(e) => {
                        const y = Number(e.target.value);
                        if (!Number.isFinite(y)) return;
                        onEdit({
                          label: `${title} を変更`,
                          mergeKey: `param:${p.name}`,
                          apply: (src) => setGraphParamValue(src, p.name, [vec[0]!, y]),
                        });
                      }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </Section>

        {/* palette */}
        <Section
          title="パレット (palette)"
          count={model.paletteItems.length}
          action={
            <button
              type="button"
              className="px-icon-btn"
              title="パレットを追加"
              disabled={!editable}
              onClick={() => setAddingPalette((v) => !v)}
            >
              <PlusIcon size={15} />
            </button>
          }
        >
          {addingPalette && (
            <div className="px-pal-item">
              <div className="px-row">
                <input
                  className="px-text-input px-text-input--mono"
                  placeholder="名前 (例: gold)"
                  value={newPalName}
                  onChange={(e) => setNewPalName(e.target.value)}
                />
                <select
                  className="px-select-sm"
                  value={newPalKind}
                  onChange={(e) => setNewPalKind(e.target.value as "color" | "ramp")}
                >
                  <option value="color">単色</option>
                  <option value="ramp">ランプ</option>
                </select>
                <Button size="sm" variant="primary" onClick={handleAddPalette}>
                  追加
                </Button>
              </div>
            </div>
          )}

          {model.paletteItems.length === 0 ? (
            <p className="px-caption">palette はまだありません。</p>
          ) : (
            model.paletteItems.map((item) => (
              <div key={item.name} className="px-pal-item">
                <div className="px-field__head">
                  <span className="px-field__key">@{item.name}</span>
                  <div className="px-row" style={{ gap: 4 }}>
                    <span className="px-caption">
                      {item.kind === "color" ? "単色" : item.kind === "rampExpr" ? "自動ランプ" : `${item.resolvedHexes.length}段`}
                    </span>
                    <button
                      type="button"
                      className="px-icon-btn"
                      title={`@${item.name} を削除`}
                      disabled={!editable}
                      onClick={() =>
                        onEdit({
                          label: `palette.${item.name} を削除`,
                          apply: (src) => removePaletteEntry(src, item.name),
                        })
                      }
                    >
                      <TrashIcon size={13} />
                    </button>
                  </div>
                </div>

                {item.kind === "color" && (
                  <div className="px-row">
                    <label
                      className="px-pen-swatch"
                      style={{ backgroundColor: item.resolvedHexes[0] ?? "#888888" }}
                      title="クリックで色を変更"
                    >
                      <input
                        type="color"
                        value={(item.resolvedHexes[0] ?? "#888888").slice(0, 7)}
                        disabled={!editable}
                        aria-label={`palette.${item.name} 色`}
                        data-testid={`palette-color-${item.name}`}
                        onChange={(e) =>
                          onEdit({
                            label: `palette.${item.name} を変更`,
                            mergeKey: `palette:${item.name}`,
                            apply: (src) => setPaletteEntry(src, item.name, e.target.value),
                          })
                        }
                      />
                    </label>
                    <input
                      className="px-text-input px-text-input--mono"
                      defaultValue={typeof item.raw === "string" ? item.raw : ""}
                      key={`${item.name}:${String(item.raw)}`}
                      disabled={!editable}
                      aria-label={`palette.${item.name} 値`}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v && v !== item.raw) {
                          onEdit({
                            label: `palette.${item.name} を変更`,
                            apply: (src) => setPaletteEntry(src, item.name, v),
                          });
                        }
                      }}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      title="1px ペンへセット"
                      onClick={() => {
                        setPenColor({ token: `@${item.name}`, hex: item.resolvedHexes[0] ?? "#ffffff" });
                        setTool("pen");
                      }}
                    >
                      <PenIcon size={13} />
                    </Button>
                  </div>
                )}

                {item.kind === "rampArray" && (
                  <div className="px-pal-stops">
                    {item.resolvedHexes.map((hex, idx) => (
                      <div key={idx} className="px-pal-stop">
                        <label
                          className="px-pen-swatch"
                          style={{ width: 18, height: 18, backgroundColor: hex }}
                          title={`@${item.name}[${idx}] (${hex}) を編集`}
                        >
                          <input
                            type="color"
                            value={hex.slice(0, 7)}
                            disabled={!editable}
                            onChange={(e) =>
                              onEdit({
                                label: `palette.${item.name}[${idx}] を変更`,
                                mergeKey: `palette:${item.name}:${idx}`,
                                apply: (src) => setPaletteRampStop(src, item.name, idx, e.target.value),
                              })
                            }
                          />
                        </label>
                        <button
                          type="button"
                          style={{
                            border: 0,
                            background: "transparent",
                            color: "inherit",
                            font: "inherit",
                            padding: 0,
                            cursor: "pointer",
                          }}
                          title={`@${item.name}[${idx}] を 1px ペンにセット`}
                          onClick={() => {
                            setPenColor({ token: `@${item.name}[${idx}]`, hex });
                            setTool("pen");
                          }}
                        >
                          [{idx}]
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {item.kind === "rampExpr" && (
                  <>
                    <div className="px-pal-stops">
                      {item.resolvedHexes.map((hex, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className="px-pal-stop__btn"
                          style={{ backgroundColor: hex }}
                          title={`@${item.name}[${idx}] (${hex}) を 1px ペンにセット`}
                          onClick={() => {
                            setPenColor({ token: `@${item.name}[${idx}]`, hex });
                            setTool("pen");
                          }}
                        />
                      ))}
                    </div>
                    <input
                      className="px-text-input px-text-input--mono"
                      defaultValue={typeof item.raw === "string" ? item.raw : ""}
                      key={`${item.name}:${String(item.raw)}`}
                      disabled={!editable}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v && v !== item.raw) {
                          onEdit({
                            label: `palette.${item.name} を変更`,
                            apply: (src) => setPaletteEntry(src, item.name, v),
                          });
                        }
                      }}
                    />
                  </>
                )}
              </div>
            ))
          )}
        </Section>

        {/* Phase 35: 職人批評 (critique v3) & 4背景 1x 視認チェック */}
        {critique && (
          <Section
            title="職人批評 (critique v3)"
            count={critique.findings.length}
            defaultOpen={false}
            action={
              <Badge tone={critique.grade === "S" || critique.grade === "A" ? "success" : critique.grade === "B" ? "primary" : "warning"}>
                {critique.grade} · {critique.craftScore}
              </Badge>
            }
          >
            <div className="px-critique-panel" data-testid="critique-section">
              <div className="px-critique-scores">
                <div className="px-critique-stat">
                  <span className="px-caption">時間軸</span>
                  <span className="px-mono">{critique.temporal.score}</span>
                </div>
                <div className="px-critique-stat">
                  <span className="px-caption">体積保存</span>
                  <span className="px-mono">{critique.volume.score}</span>
                </div>
                <div className="px-critique-stat">
                  <span className="px-caption">1x 視認</span>
                  <span className="px-mono">{critique.legibility.score}</span>
                </div>
                <div className="px-critique-stat">
                  <span className="px-caption">OKLCH</span>
                  <span className="px-mono">{critique.paletteHarmony.score}</span>
                </div>
              </div>

              <div className="px-row">
                <Switch
                  label={`クロール座標をキャンバスへ重ねる（全 ${critique.temporal.crawlCount} 件 / 現F ${currentCrawlHits.length} 件）`}
                  checked={showCritiqueOverlay}
                  onChange={setShowCritiqueOverlay}
                />
              </div>

              {albedoBuf && (
                <div className="px-field">
                  <span className="px-field__label">4 背景 1x 実寸視認チップ</span>
                  <div className="px-critique-4bg" data-testid="critique-4bg-chips">
                    {CRITIQUE_4BG.map((bgItem) => (
                      <div key={bgItem.hex} className="px-critique-4bg__item">
                        <div className="px-critique-4bg__box" style={{ backgroundColor: bgItem.hex }}>
                          <SmallPixelCanvas buffer={albedoBuf} scale={1} />
                        </div>
                        <span className="px-caption">{bgItem.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {critique.findings.length === 0 ? (
                <p className="px-caption">指摘はありません（高品質です）。</p>
              ) : (
                <div className="px-critique-findings">
                  {critique.findings.slice(0, 8).map((f, idx) => (
                    <div key={`${f.code}-${idx}`} className="px-critique-finding">
                      <div className="px-row" style={{ gap: 6 }}>
                        <Badge tone={f.severity === "issue" ? "danger" : f.severity === "warn" ? "warning" : "neutral"}>
                          {f.code}
                        </Badge>
                        {f.frame !== undefined && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setPlaying(false);
                              onFrameChange(f.frame!);
                              setShowCritiqueOverlay(true);
                            }}
                          >
                            F{f.frame} へ移動
                          </Button>
                        )}
                      </div>
                      <span className="px-caption" style={{ color: "var(--text)" }}>
                        {f.message}
                      </span>
                      <span className="px-caption">改善: {f.hint}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Section>
        )}

        {/* canvas */}
        <Section title="キャンバス (canvas)" defaultOpen={false}>
          <div className="px-field">
            <span className="px-field__label">説明 (description)</span>
            <input
              className="px-text-input"
              defaultValue={model.description}
              key={model.description}
              disabled={!editable}
              onBlur={(e) => {
                if (e.target.value !== model.description) {
                  onEdit({
                    label: "説明を変更",
                    apply: (src) => setDescription(src, e.target.value),
                  });
                }
              }}
            />
          </div>

          <div className="px-field">
            <span className="px-field__label">サイズ (px)</span>
            <div className="px-row">
              <span className="px-caption">W</span>
              <input
                type="number"
                className="px-num-input"
                min={1}
                max={512}
                value={canvasInfo.width}
                disabled={!editable}
                onChange={(e) => {
                  const w = Math.max(1, Math.min(512, Math.round(Number(e.target.value))));
                  if (!Number.isFinite(w)) return;
                  onEdit({
                    label: "canvas.size を変更",
                    mergeKey: "canvas:size",
                    apply: (src) => setCanvasField(src, "size", [w, canvasInfo.height]),
                  });
                }}
              />
              <span className="px-caption">H</span>
              <input
                type="number"
                className="px-num-input"
                min={1}
                max={512}
                value={canvasInfo.height}
                disabled={!editable}
                onChange={(e) => {
                  const h = Math.max(1, Math.min(512, Math.round(Number(e.target.value))));
                  if (!Number.isFinite(h)) return;
                  onEdit({
                    label: "canvas.size を変更",
                    mergeKey: "canvas:size",
                    apply: (src) => setCanvasField(src, "size", [canvasInfo.width, h]),
                  });
                }}
              />
            </div>
          </div>

          <div className="px-row">
            <div className="px-field" style={{ flex: 1 }}>
              <span className="px-field__label">フレーム数</span>
              <input
                type="number"
                className="px-num-input"
                style={{ width: "100%" }}
                min={1}
                max={128}
                value={canvasInfo.frames}
                disabled={!editable}
                onChange={(e) => {
                  const f = Math.max(1, Math.min(128, Math.round(Number(e.target.value))));
                  if (!Number.isFinite(f)) return;
                  onEdit({
                    label: "canvas.frames を変更",
                    apply: (src) => setCanvasField(src, "frames", f),
                  });
                }}
              />
            </div>
            <div className="px-field" style={{ flex: 1 }}>
              <span className="px-field__label">FPS</span>
              <input
                type="number"
                className="px-num-input"
                style={{ width: "100%" }}
                min={1}
                max={60}
                value={canvasInfo.fps}
                disabled={!editable}
                onChange={(e) => {
                  const fps = Math.max(1, Math.min(60, Number(e.target.value)));
                  if (!Number.isFinite(fps)) return;
                  onEdit({
                    label: "canvas.fps を変更",
                    apply: (src) => setCanvasField(src, "fps", fps),
                  });
                }}
              />
            </div>
          </div>

          <Switch
            label="ループ (loop)"
            checked={canvasInfo.loop}
            disabled={!editable}
            onChange={(next) =>
              onEdit({ label: "canvas.loop を変更", apply: (src) => setCanvasField(src, "loop", next) })
            }
          />
          <Switch
            label="シームレスタイル (tile)"
            checked={canvasInfo.tile}
            disabled={!editable}
            onChange={(next) =>
              onEdit({ label: "canvas.tile を変更", apply: (src) => setCanvasField(src, "tile", next) })
            }
          />
          <Switch
            label="半透明を許可 (allowSemiAlpha)"
            checked={canvasInfo.allowSemiAlpha}
            disabled={!editable}
            onChange={(next) =>
              onEdit({
                label: "canvas.allowSemiAlpha を変更",
                apply: (src) => setCanvasField(src, "allowSemiAlpha", next),
              })
            }
          />
        </Section>
      </aside>
    </div>
  );
}
