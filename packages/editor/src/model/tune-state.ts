// TuneScreen の純 TS 状態遷移モデル・リプレイ・1px タッチアップ／塗りつぶし／ギズモ編集命令ビルダー。
// React・DOM・fetch に依存せず Node.js 単体テストで決定的に検証できる。

import {
  applyPixelTouchUp,
  setCanvasField,
  setHitboxRect,
  setRigBoneOffset,
  setRigIkTarget,
  setSocketPos,
  type PixelBuffer,
  type PixelTouchEdit,
} from "@pxgraph/core";
import type { EditOp } from "../sync/document";
import type { DiffOverlayMode, StrokePreviewPixel } from "./canvas";
import type { PaletteChip } from "./graph";

export type TouchTool = "inspect" | "pen" | "bucket" | "eraser" | "eyedropper";

export interface PenColor {
  token: string;
  hex: string;
}

export interface DopesheetSelection {
  trackLabel: string;
  frameIdx: number;
}

export interface GizmoDragState {
  kind: "anchor" | "bone" | "ik" | "socket" | "hitbox";
  name: string;
  x: number;
  y: number;
  parentX?: number;
  parentY?: number;
  origRect?: readonly [number, number, number, number];
}

export interface TuneState {
  tool: TouchTool;
  mirrorX: boolean;
  /** 選択中のペントークン（"@ink", "@gem[2]", "#ffffff" 等）。表示 hex は paletteChips から導出する。 */
  penToken: string;
  penFallbackHex: string;
  showGrid: boolean;
  showSilhouette: boolean;
  showNormal: boolean;
  light2d: boolean;
  lightPos: readonly [number, number];
  diffMode: DiffOverlayMode;
  showTile3x3: boolean;
  /** 直近に自動同期した canvas.tile フラグ（手動切替を再レンダーで上書きしないため）。 */
  lastAutoTile: boolean | null;
  showAnchor: boolean;
  showOnion: boolean;
  showGizmos: boolean;
  showCritiqueOverlay: boolean;
  showDir4Strip: boolean;
  zoomMode: number; // 0 = auto
  playing: boolean;
  speed: number;
  abEnabled: boolean;
  abSwipe: number;
  abSnapshotLabel: string;
  dopesheetSel: DopesheetSelection | null;
}

export type TuneAction =
  | { type: "setTool"; tool: TouchTool }
  | { type: "toggleMirrorX" }
  | { type: "setPenColor"; token: string; hex: string }
  | { type: "toggleGrid" }
  | { type: "toggleSilhouette" }
  | { type: "toggleNormal" }
  | { type: "toggleLight2d" }
  | { type: "setLightPos"; pos: readonly [number, number] }
  | { type: "setDiffMode"; mode: DiffOverlayMode }
  | { type: "toggleTile3x3" }
  | { type: "syncCanvasTile"; tile: boolean }
  | { type: "toggleAnchor" }
  | { type: "toggleOnion" }
  | { type: "toggleGizmos" }
  | { type: "toggleCritiqueOverlay" }
  | { type: "toggleDir4Strip" }
  | { type: "setZoomMode"; zoom: number }
  | { type: "togglePlaying" }
  | { type: "setPlaying"; playing: boolean }
  | { type: "setSpeed"; speed: number }
  | { type: "setAbEnabled"; enabled: boolean; label?: string }
  | { type: "setAbSwipe"; swipe: number }
  | { type: "setAbSnapshotLabel"; label: string }
  | { type: "setDopesheetSel"; sel: DopesheetSelection | null }
  | { type: "handleShortcutKey"; key: string; hasMultipleFrames: boolean };

export function createInitialTuneState(): TuneState {
  return {
    tool: "inspect",
    mirrorX: false,
    penToken: "#ffffff",
    penFallbackHex: "#ffffff",
    showGrid: true,
    showSilhouette: false,
    showNormal: false,
    light2d: false,
    lightPos: [0.28, 0.25],
    diffMode: "none",
    showTile3x3: false,
    lastAutoTile: null,
    showAnchor: false,
    showOnion: false,
    showGizmos: false,
    showCritiqueOverlay: false,
    showDir4Strip: false,
    zoomMode: 0,
    playing: false,
    speed: 1,
    abEnabled: false,
    abSwipe: 50,
    abSnapshotLabel: "固定 A",
    dopesheetSel: null,
  };
}

/** パレットトークンなら最新の paletteChips から解決 hex を導出する（存在しないトークンは安全なリテラル hex へフォールバック）。 */
export function resolvePenColor(state: TuneState, paletteChips: readonly PaletteChip[]): PenColor {
  if (state.penToken.startsWith("@")) {
    const hit = paletteChips.find((c) => c.token === state.penToken);
    if (hit) return { token: hit.token, hex: hit.hex };
    return { token: state.penFallbackHex, hex: state.penFallbackHex };
  }
  return { token: state.penToken, hex: state.penFallbackHex };
}

export function reduceTuneState(state: TuneState, action: TuneAction): TuneState {
  switch (action.type) {
    case "setTool":
      return state.tool === action.tool ? state : { ...state, tool: action.tool };
    case "toggleMirrorX":
      return { ...state, mirrorX: !state.mirrorX };
    case "setPenColor":
      if (state.penToken === action.token && state.penFallbackHex === action.hex) return state;
      return { ...state, penToken: action.token, penFallbackHex: action.hex };
    case "toggleGrid":
      return { ...state, showGrid: !state.showGrid };
    case "toggleSilhouette":
      return { ...state, showSilhouette: !state.showSilhouette };
    case "toggleNormal":
      return { ...state, showNormal: !state.showNormal };
    case "toggleLight2d":
      return { ...state, light2d: !state.light2d };
    case "setLightPos":
      return {
        ...state,
        lightPos: [Math.max(0, Math.min(1, action.pos[0])), Math.max(0, Math.min(1, action.pos[1]))],
      };
    case "setDiffMode":
      return state.diffMode === action.mode ? state : { ...state, diffMode: action.mode };
    case "toggleTile3x3":
      return { ...state, showTile3x3: !state.showTile3x3 };
    case "syncCanvasTile":
      if (state.lastAutoTile === action.tile) return state;
      return { ...state, lastAutoTile: action.tile, showTile3x3: action.tile };
    case "toggleAnchor":
      return { ...state, showAnchor: !state.showAnchor };
    case "toggleOnion":
      return { ...state, showOnion: !state.showOnion };
    case "toggleGizmos":
      return { ...state, showGizmos: !state.showGizmos };
    case "toggleCritiqueOverlay":
      return { ...state, showCritiqueOverlay: !state.showCritiqueOverlay };
    case "toggleDir4Strip":
      return { ...state, showDir4Strip: !state.showDir4Strip };
    case "setZoomMode":
      return state.zoomMode === action.zoom ? state : { ...state, zoomMode: action.zoom };
    case "togglePlaying":
      return { ...state, playing: !state.playing };
    case "setPlaying":
      return state.playing === action.playing ? state : { ...state, playing: action.playing };
    case "setSpeed":
      return state.speed === action.speed ? state : { ...state, speed: action.speed };
    case "setAbEnabled":
      return {
        ...state,
        abEnabled: action.enabled,
        ...(action.label !== undefined ? { abSnapshotLabel: action.label } : {}),
      };
    case "setAbSwipe": {
      const clamped = Math.max(0, Math.min(100, action.swipe));
      return state.abSwipe === clamped ? state : { ...state, abSwipe: clamped };
    }
    case "setAbSnapshotLabel":
      return state.abSnapshotLabel === action.label ? state : { ...state, abSnapshotLabel: action.label };
    case "setDopesheetSel":
      return { ...state, dopesheetSel: action.sel };
    case "handleShortcutKey": {
      const k = action.key.toLowerCase();
      if (k === "v") return reduceTuneState(state, { type: "setTool", tool: "inspect" });
      if (k === "p" || k === "b") return reduceTuneState(state, { type: "setTool", tool: "pen" });
      if (k === "f") return reduceTuneState(state, { type: "setTool", tool: "bucket" });
      if (k === "e") return reduceTuneState(state, { type: "setTool", tool: "eraser" });
      if (k === "i") return reduceTuneState(state, { type: "setTool", tool: "eyedropper" });
      if (k === "m") return reduceTuneState(state, { type: "toggleMirrorX" });
      if (k === "l") return reduceTuneState(state, { type: "toggleLight2d" });
      if (k === "k") return reduceTuneState(state, { type: "toggleGizmos" });
      if (k === "g") return reduceTuneState(state, { type: "toggleGrid" });
      if (k === " " && action.hasMultipleFrames) return reduceTuneState(state, { type: "togglePlaying" });
      return state;
    }
  }
}

/** 操作列を決定的に再生する（Node 単体テスト・Playwright リプレイ共通）。 */
export function replayTuneActions(initial: TuneState, actions: readonly TuneAction[]): TuneState {
  let cur = initial;
  for (const act of actions) cur = reduceTuneState(cur, act);
  return cur;
}

/** 再生タイマーのフレーム遅延（ms）を計算する（16ms 下限・frameDurations 対応）。 */
export function computePlaybackDelayMs(
  fps: number,
  frameDurations: readonly number[] | undefined,
  frameIndex: number,
  speed: number,
): number {
  const baseMs = frameDurations?.[frameIndex] ?? Math.round(1000 / Math.max(1, fps));
  return Math.max(16, Math.round(baseMs / Math.max(0.05, speed)));
}

/** 2 点間をブレゼンハム整数線分で補間する。 */
export function bresenhamLine(x0: number, y0: number, x1: number, y1: number): Array<[number, number]> {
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
    const e2 = err * 2;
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

export interface ActiveStrokeBuffer {
  active: boolean;
  mode: "pen" | "eraser";
  lastPx: [number, number] | null;
  map: Map<string, { x: number; y: number; token: string | null; hex: string | null }>;
}

export function createIdleStrokeBuffer(): ActiveStrokeBuffer {
  return { active: false, mode: "pen", lastPx: null, map: new Map() };
}

/** 同期 Ref 上のストロークへ新しい座標を追加し、プレビュー更新が必要か返す。 */
export function extendStrokeBuffer(
  stroke: ActiveStrokeBuffer,
  px: [number, number],
  width: number,
  height: number,
  mirrorX: boolean,
  pen: PenColor,
): { changed: boolean; preview: StrokePreviewPixel[] } {
  const pts = stroke.lastPx ? bresenhamLine(stroke.lastPx[0], stroke.lastPx[1], px[0], px[1]) : [px];
  stroke.lastPx = px;
  const token = stroke.mode === "pen" ? pen.token : null;
  const hex = stroke.mode === "pen" ? pen.hex : null;
  let changed = false;
  const addPx = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const key = `${x},${y}`;
    const prev = stroke.map.get(key);
    if (!prev || prev.token !== token) {
      stroke.map.set(key, { x, y, token, hex });
      changed = true;
    }
  };
  for (const [x, y] of pts) {
    addPx(x, y);
    if (mirrorX) addPx(width - 1 - x, y);
  }
  return {
    changed,
    preview: changed ? [...stroke.map.values()].map((p) => ({ x: p.x, y: p.y, hex: p.hex })) : [],
  };
}

/** 完了したストロークを 1 回のリベース可能な CST EditOp へ確定する。 */
export function finalizeStrokeEditOp(stroke: ActiveStrokeBuffer, frameIndex: number): EditOp | null {
  if (!stroke.active) return null;
  const mode = stroke.mode;
  stroke.active = false;
  stroke.lastPx = null;
  const edits: PixelTouchEdit[] = [...stroke.map.values()].map((p) => ({
    x: p.x,
    y: p.y,
    color: p.token,
  }));
  stroke.map.clear();
  if (edits.length === 0) return null;
  const label = mode === "pen" ? `1px 描画（${edits.length} px）` : `1px 消去（${edits.length} px）`;
  return {
    label,
    apply: (src) => applyPixelTouchUp(src, frameIndex, edits).text,
  };
}

/** 4 近傍塗りつぶし（mirrorX 時は左右独立ソース色領域を塗りつぶし）の編集命令列を計算する。 */
export function computeFloodFillEdits(
  buf: Pick<PixelBuffer, "width" | "height" | "rgba">,
  startX: number,
  startY: number,
  mirrorX: boolean,
  colorToken: string,
): PixelTouchEdit[] {
  const { width: w, height: h, rgba: src } = buf;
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
      editMap.set(`${cx},${cy}`, { x: cx, y: cy, color: colorToken });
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

  return [...editMap.values()];
}

export function buildFloodFillEditOp(
  buf: Pick<PixelBuffer, "width" | "height" | "rgba">,
  startX: number,
  startY: number,
  mirrorX: boolean,
  colorToken: string,
  frameIndex: number,
): EditOp | null {
  const edits = computeFloodFillEdits(buf, startX, startY, mirrorX, colorToken);
  if (edits.length === 0) return null;
  return {
    label: `塗りつぶし（${edits.length} px）`,
    apply: (docText) => applyPixelTouchUp(docText, frameIndex, edits).text,
  };
}

/** ギズモドラッグ完了時のリベース可能な CST EditOp（mergeKey 保持）を生成する。 */
export function buildGizmoEditOp(g: GizmoDragState): EditOp | null {
  if (g.kind === "anchor") {
    return {
      label: `基準点 anchor -> [${g.x}, ${g.y}]`,
      mergeKey: "gizmo:anchor",
      apply: (src) => setCanvasField(src, "anchor", [g.x, g.y]),
    };
  }
  if (g.kind === "bone") {
    const lx = g.x - (g.parentX ?? 0);
    const ly = g.y - (g.parentY ?? 0);
    return {
      label: `ボーン rig.${g.name} -> [${lx}, ${ly}]`,
      mergeKey: `gizmo:bone:${g.name}`,
      apply: (src) => setRigBoneOffset(src, g.name, [lx, ly]),
    };
  }
  if (g.kind === "ik") {
    return {
      label: `IK ターゲット rig.${g.name} -> [${g.x}, ${g.y}]`,
      mergeKey: `gizmo:ik:${g.name}`,
      apply: (src) => setRigIkTarget(src, g.name, [g.x, g.y]),
    };
  }
  if (g.kind === "socket") {
    const vx = g.x - (g.parentX ?? 0);
    const vy = g.y - (g.parentY ?? 0);
    return {
      label: `ソケット sockets.${g.name} -> [${vx}, ${vy}]`,
      mergeKey: `gizmo:socket:${g.name}`,
      apply: (src) => setSocketPos(src, g.name, [vx, vy]),
    };
  }
  if (g.kind === "hitbox" && g.origRect) {
    const origW = g.origRect[2];
    const origH = g.origRect[3];
    return {
      label: `ヒットボックス hitboxes.${g.name} -> [${g.x}, ${g.y}, ${origW}, ${origH}]`,
      mergeKey: `gizmo:hitbox:${g.name}`,
      apply: (src) => setHitboxRect(src, g.name, [g.x, g.y, origW, origH]),
    };
  }
  return null;
}
