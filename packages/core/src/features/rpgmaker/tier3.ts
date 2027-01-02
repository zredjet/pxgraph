// Phase 32: RPG ツクール MZ Tier 3 シートアセンブラ
// （img/system/Window.png 192×192 ウィンドウスキン & img/sv_actors/ 9×6 サイドビュー戦闘キャラ）。
// 純粋な TypeScript（Node・ブラウザ両対応、外部依存ゼロ、完全決定的、厳密整数最近傍拡大のみ）。

import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { bakeNormalOverrideIfNeeded, copyPixelMeta } from "../../render/channels";
import { parseRpgMakerHexColor, type RpgMakerCellAlign } from "../../render/imageUtils";
import { scalePixelBufferNearest } from "./tiles";

// ---------------------------------------------------------------------------
// 共通ヘルパー
// ---------------------------------------------------------------------------

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function setPx(buf: PixelBuffer, x: number, y: number, rgba: Rgba): void {
  if (x < 0 || y < 0 || x >= buf.width || y >= buf.height) return;
  const p = (y * buf.width + x) * 4;
  buf.rgba[p] = rgba[0];
  buf.rgba[p + 1] = rgba[1];
  buf.rgba[p + 2] = rgba[2];
  buf.rgba[p + 3] = rgba[3];
}

function blendPx(buf: PixelBuffer, x: number, y: number, rgba: Rgba): void {
  if (x < 0 || y < 0 || x >= buf.width || y >= buf.height) return;
  const sa = rgba[3];
  if (sa === 0) return;
  const p = (y * buf.width + x) * 4;
  const da = buf.rgba[p + 3]!;
  if (sa === 255 || da === 0) {
    buf.rgba[p] = rgba[0];
    buf.rgba[p + 1] = rgba[1];
    buf.rgba[p + 2] = rgba[2];
    buf.rgba[p + 3] = sa;
    return;
  }
  const saF = sa / 255;
  const daF = da / 255;
  const outA = saF + daF * (1 - saF);
  buf.rgba[p] = clampByte((rgba[0] * saF + buf.rgba[p]! * daF * (1 - saF)) / outA);
  buf.rgba[p + 1] = clampByte((rgba[1] * saF + buf.rgba[p + 1]! * daF * (1 - saF)) / outA);
  buf.rgba[p + 2] = clampByte((rgba[2] * saF + buf.rgba[p + 2]! * daF * (1 - saF)) / outA);
  buf.rgba[p + 3] = clampByte(outA * 255);
}

function fillRect(buf: PixelBuffer, rx: number, ry: number, rw: number, rh: number, rgba: Rgba, blend = false): void {
  const x0 = Math.max(0, rx);
  const y0 = Math.max(0, ry);
  const x1 = Math.min(buf.width, rx + rw);
  const y1 = Math.min(buf.height, ry + rh);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (blend) blendPx(buf, x, y, rgba);
      else setPx(buf, x, y, rgba);
    }
  }
}

function clearRect(buf: PixelBuffer, rx: number, ry: number, rw: number, rh: number): void {
  const x0 = Math.max(0, rx);
  const y0 = Math.max(0, ry);
  const x1 = Math.min(buf.width, rx + rw);
  const y1 = Math.min(buf.height, ry + rh);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = (y * buf.width + x) * 4;
      buf.rgba[p] = 0;
      buf.rgba[p + 1] = 0;
      buf.rgba[p + 2] = 0;
      buf.rgba[p + 3] = 0;
    }
  }
}

function countOpaque(buf: PixelBuffer): number {
  let n = 0;
  for (let i = 3; i < buf.rgba.length; i += 4) {
    if (buf.rgba[i]! > 0) n++;
  }
  return n;
}

function rgbaToHex(c: Rgba): string {
  const h = (v: number): string => clampByte(v).toString(16).padStart(2, "0");
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}

function lerpRgba(a: Rgba, b: Rgba, t: number): Rgba {
  const u = Math.max(0, Math.min(1, t));
  return [
    clampByte(a[0] + (b[0] - a[0]) * u),
    clampByte(a[1] + (b[1] - a[1]) * u),
    clampByte(a[2] + (b[2] - a[2]) * u),
    clampByte(a[3] + (b[3] - a[3]) * u),
  ];
}

function relativeLuminance(c: Rgba): number {
  const lin = (ch: number): number => {
    const s = ch / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

function contrastRatio(a: Rgba, b: Rgba): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

function blitRegion(
  src: PixelBuffer,
  sx0: number,
  sy0: number,
  sw: number,
  sh: number,
  dst: PixelBuffer,
  dx0: number,
  dy0: number,
  blend = true,
  alphaScale = 1,
): void {
  for (let y = 0; y < sh; y++) {
    const sy = sy0 + y;
    const dy = dy0 + y;
    if (sy < 0 || sy >= src.height || dy < 0 || dy >= dst.height) continue;
    for (let x = 0; x < sw; x++) {
      const sx = sx0 + x;
      const dx = dx0 + x;
      if (sx < 0 || sx >= src.width || dx < 0 || dx >= dst.width) continue;
      const sp = (sy * src.width + sx) * 4;
      const a = clampByte(src.rgba[sp + 3]! * alphaScale);
      if (a === 0 && blend) continue;
      const rgba: Rgba = [src.rgba[sp]!, src.rgba[sp + 1]!, src.rgba[sp + 2]!, a];
      if (blend) blendPx(dst, dx, dy, rgba);
      else setPx(dst, dx, dy, rgba);
    }
  }
}

function blitAlignedCell(
  src: PixelBuffer,
  dst: PixelBuffer,
  cellX: number,
  cellY: number,
  cellW: number,
  cellH: number,
  align: RpgMakerCellAlign,
  flipX = false,
): void {
  const copyW = Math.min(cellW, src.width);
  const copyH = Math.min(cellH, src.height);
  const ox = align === "top-left" ? 0 : Math.floor((cellW - copyW) / 2);
  const oy =
    align === "top-left"
      ? 0
      : align === "center"
        ? Math.floor((cellH - copyH) / 2)
        : cellH - copyH;

  for (let y = 0; y < copyH; y++) {
    const dy = cellY + oy + y;
    if (dy < 0 || dy >= dst.height) continue;
    for (let x = 0; x < copyW; x++) {
      const dx = cellX + ox + x;
      if (dx < 0 || dx >= dst.width) continue;
      const sx = flipX ? copyW - 1 - x : x;
      const si = y * src.width + sx;
      const sp = si * 4;
      const sa = src.rgba[sp + 3]!;
      if (sa === 0) continue;
      const di = dy * dst.width + dx;
      const prevDa = dst.rgba[di * 4 + 3]!;
      blendPx(dst, dx, dy, [src.rgba[sp]!, src.rgba[sp + 1]!, src.rgba[sp + 2]!, sa]);
      copyPixelMeta(src, si, dst, di, flipX, sa, prevDa);
    }
  }
}

function cropOpaqueBounds(buf: PixelBuffer): { x: number; y: number; w: number; h: number } | null {
  let minX = buf.width;
  let minY = buf.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < buf.height; y++) {
    for (let x = 0; x < buf.width; x++) {
      if (buf.rgba[(y * buf.width + x) * 4 + 3]! > 0) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function extractSubBuffer(buf: PixelBuffer, rx: number, ry: number, rw: number, rh: number): PixelBuffer {
  const out = new PixelBuffer(rw, rh);
  blitRegion(buf, rx, ry, rw, rh, out, 0, 0, false, 1);
  return out;
}

// ---------------------------------------------------------------------------
// 1. RPG ツクール MZ `img/system/Window.png`（192×192px 固定規格）
// ---------------------------------------------------------------------------

export const RPGMAKER_WINDOW_SIZE = 192;
export const RPGMAKER_WINDOW_QUAD = 96;
export const RPGMAKER_WINDOW_FRAME_SLICE = 24;
export const RPGMAKER_WINDOW_CURSOR_SIZE = 48;
export const RPGMAKER_WINDOW_CURSOR_SLICE = 4;
export const RPGMAKER_WINDOW_PAUSE_CELL = 24;
export const RPGMAKER_WINDOW_COLOR_CELL = 12;

export const RPGMAKER_WINDOW_THEMES = ["classic", "ornate", "parchment", "stone", "crimson", "cyber"] as const;
export type RpgMakerWindowTheme = (typeof RPGMAKER_WINDOW_THEMES)[number];

export const RPGMAKER_WINDOW_PATTERNS = ["none", "dots", "diag", "checker", "grid", "weave"] as const;
export type RpgMakerWindowPattern = (typeof RPGMAKER_WINDOW_PATTERNS)[number];

export function isRpgMakerWindowTheme(s: string): s is RpgMakerWindowTheme {
  return (RPGMAKER_WINDOW_THEMES as readonly string[]).includes(s);
}

export function isRpgMakerWindowPattern(s: string): s is RpgMakerWindowPattern {
  return (RPGMAKER_WINDOW_PATTERNS as readonly string[]).includes(s);
}

/**
 * RPG ツクール MZ `ColorManager.textColor(0..31)` の標準 32 色パレット。
 * 0:通常白 / 16:システム色 / 17:ピンチ黄 / 18:戦闘不能赤 / 19:ゲージ背景 /
 * 20-21:HPゲージ / 22-23:MPゲージ・コスト / 24-25:能力上下 / 26-27:CTゲージ / 28-29:TPゲージ・コスト。
 */
export const RPGMAKER_WINDOW_DEFAULT_TEXT_COLORS: readonly string[] = [
  "#ffffff", "#20a0d6", "#ff784c", "#66cc40", "#99ccff", "#ccc0ff", "#ffffa0", "#808080",
  "#c0c0c0", "#2080cc", "#ff3810", "#00a010", "#3e9ade", "#a098ff", "#ffcc20", "#404040",
  "#84aaff", "#ffff40", "#ff2020", "#202040", "#e08040", "#f0c040", "#4080c0", "#40c0f0",
  "#80ff80", "#c08080", "#c080ff", "#f0a0ff", "#30a030", "#80ff80", "#a060e0", "#f080c0",
];

interface WindowThemePreset {
  readonly bgTop: Rgba;
  readonly bgBottom: Rgba;
  readonly pattern: RpgMakerWindowPattern;
  readonly patternColor: Rgba;
  readonly patternAlpha: number;
  /** [外輪郭, 暗部, 中間, ハイライト] */
  readonly frameRamp: readonly [Rgba, Rgba, Rgba, Rgba];
  readonly cornerAccent: Rgba;
  readonly ornateCorner: boolean;
  readonly cursorFill: Rgba;
  readonly cursorBorder: Rgba;
  readonly arrowColor: Rgba;
  readonly arrowOutline: Rgba;
  readonly pauseColor: Rgba;
  readonly pauseOutline: Rgba;
  readonly textColorOverrides?: Readonly<Record<number, string>>;
}

function mustHex(hex: string): Rgba {
  const c = parseRpgMakerHexColor(hex);
  if (!c) throw new Error(`Invalid internal hex: ${hex}`);
  return c;
}

const WINDOW_THEME_PRESETS: Readonly<Record<RpgMakerWindowTheme, WindowThemePreset>> = {
  classic: {
    bgTop: mustHex("#243a78"),
    bgBottom: mustHex("#101b3d"),
    pattern: "dots",
    patternColor: mustHex("#7ea4f0"),
    patternAlpha: 26,
    frameRamp: [mustHex("#101424"), mustHex("#687aa4"), mustHex("#c6d4ec"), mustHex("#ffffff")],
    cornerAccent: mustHex("#f4d068"),
    ornateCorner: false,
    cursorFill: [148, 198, 255, 86],
    cursorBorder: mustHex("#eef6ff"),
    arrowColor: mustHex("#fff4c8"),
    arrowOutline: mustHex("#101424"),
    pauseColor: mustHex("#ffdf70"),
    pauseOutline: mustHex("#101424"),
  },
  ornate: {
    bgTop: mustHex("#1d2b58"),
    bgBottom: mustHex("#0d132b"),
    pattern: "diag",
    patternColor: mustHex("#d9b464"),
    patternAlpha: 24,
    frameRamp: [mustHex("#14101c"), mustHex("#7a5220"), mustHex("#d6a346"), mustHex("#fff0b0")],
    cornerAccent: mustHex("#fff7d6"),
    ornateCorner: true,
    cursorFill: [244, 206, 110, 84],
    cursorBorder: mustHex("#fff2b8"),
    arrowColor: mustHex("#ffe68a"),
    arrowOutline: mustHex("#14101c"),
    pauseColor: mustHex("#ffe68a"),
    pauseOutline: mustHex("#14101c"),
    textColorOverrides: { 16: "#f5d78c" },
  },
  parchment: {
    bgTop: mustHex("#e4cfa2"),
    bgBottom: mustHex("#caa972"),
    pattern: "weave",
    patternColor: mustHex("#8c6538"),
    patternAlpha: 26,
    frameRamp: [mustHex("#24150c"), mustHex("#6c4220"), mustHex("#a8703c"), mustHex("#e6bd7c")],
    cornerAccent: mustHex("#f8e4a8"),
    ornateCorner: true,
    cursorFill: [140, 84, 34, 72],
    cursorBorder: mustHex("#5c3214"),
    arrowColor: mustHex("#4a2610"),
    arrowOutline: mustHex("#f4e2b8"),
    pauseColor: mustHex("#7a3016"),
    pauseOutline: mustHex("#f4e2b8"),
    textColorOverrides: {
      0: "#24160e",
      7: "#665544",
      8: "#4a3c30",
      16: "#2c4c88",
      17: "#9c5200",
      18: "#a81818",
      19: "#8c7450",
      23: "#1c5e8a",
      24: "#1e6e2e",
      25: "#982838",
      29: "#1e6e2e",
    },
  },
  stone: {
    bgTop: mustHex("#2d3242"),
    bgBottom: mustHex("#181b26"),
    pattern: "checker",
    patternColor: mustHex("#8894b0"),
    patternAlpha: 22,
    frameRamp: [mustHex("#0e1018"), mustHex("#4a5268"), mustHex("#8a96b2"), mustHex("#d2dce8")],
    cornerAccent: mustHex("#a6d4f0"),
    ornateCorner: false,
    cursorFill: [176, 206, 236, 78],
    cursorBorder: mustHex("#e4f0ff"),
    arrowColor: mustHex("#d6e4f8"),
    arrowOutline: mustHex("#0e1018"),
    pauseColor: mustHex("#88d0ff"),
    pauseOutline: mustHex("#0e1018"),
    textColorOverrides: { 16: "#a8c6ec" },
  },
  crimson: {
    bgTop: mustHex("#541a2c"),
    bgBottom: mustHex("#260a16"),
    pattern: "grid",
    patternColor: mustHex("#e88a98"),
    patternAlpha: 24,
    frameRamp: [mustHex("#180810"), mustHex("#845020"), mustHex("#dca23e"), mustHex("#fff0a8")],
    cornerAccent: mustHex("#ff7888"),
    ornateCorner: true,
    cursorFill: [255, 198, 112, 82],
    cursorBorder: mustHex("#ffeeb2"),
    arrowColor: mustHex("#ffe288"),
    arrowOutline: mustHex("#180810"),
    pauseColor: mustHex("#ffe288"),
    pauseOutline: mustHex("#180810"),
    textColorOverrides: { 16: "#ffd288" },
  },
  cyber: {
    bgTop: mustHex("#0f2836"),
    bgBottom: mustHex("#07121c"),
    pattern: "grid",
    patternColor: mustHex("#38e4f0"),
    patternAlpha: 30,
    frameRamp: [mustHex("#040a10"), mustHex("#1a667c"), mustHex("#3cc8dc"), mustHex("#b6fcff")],
    cornerAccent: mustHex("#ff5cd6"),
    ornateCorner: false,
    cursorFill: [64, 224, 244, 78],
    cursorBorder: mustHex("#a8ffff"),
    arrowColor: mustHex("#72f8ff"),
    arrowOutline: mustHex("#040a10"),
    pauseColor: mustHex("#ff6ce0"),
    pauseOutline: mustHex("#040a10"),
    textColorOverrides: { 16: "#68f2ff", 19: "#0c202c" },
  },
};

export interface RpgMakerWindowSkinOptions {
  readonly theme?: RpgMakerWindowTheme;
  /** ドット密度スケール（1/2/3、既定 3 = MZ 48px 16×3 基準と整合）。 */
  readonly pixelScale?: 1 | 2 | 3;
  /** 背景グラデーション上端色・下端色（0,0,96,96）。 */
  readonly bgTop?: Rgba;
  readonly bgBottom?: Rgba;
  /** 背景領域のアルファ（0..255、既定 255。MZ 実行時に backOpacity=192 が乗算される）。 */
  readonly bgOpacity?: number;
  /** タイル模様プリセット（0,96,96,96）。 */
  readonly pattern?: RpgMakerWindowPattern;
  readonly patternColor?: Rgba;
  readonly patternAlpha?: number;
  /** カスタムフレーム画像（`draw.nineSlice` グラフ出力や 96×96/48×48/32×32 フレーム）。 */
  readonly frameBuffer?: PixelBuffer;
  /** `frameBuffer` の 9-slice 角幅（論理 px）。 */
  readonly frameSlice?: number;
  /** `frameBuffer` の外枠リム幅（論理 px。内側塗りつぶし除去に使用）。 */
  readonly frameRimPx?: number;
  /** `frameBuffer` の明示整数拡大倍率（1..8）。 */
  readonly frameScale?: number;
  /** カスタム背景画像（0,0,96,96 へ配置）。 */
  readonly backgroundBuffer?: PixelBuffer;
  /** カスタム模様タイル（0,96,96,96 へシームレスタイリング）。 */
  readonly patternBuffer?: PixelBuffer;
  readonly patternScale?: number;
  /** カスタムカーソル画像（96,96,48,48 へ配置）。 */
  readonly cursorBuffer?: PixelBuffer;
  readonly cursorScale?: number;
  /** カスタムポーズサイン（1〜4 フレーム、144,96,48,48 の 2×2 へ配置）。 */
  readonly pauseFrames?: readonly PixelBuffer[];
  readonly pauseScale?: number;
  /** カスタムスクロール矢印（120,24,48,48 の中央空洞内へ配置）。 */
  readonly arrows?: {
    readonly up?: PixelBuffer;
    readonly down?: PixelBuffer;
    readonly left?: PixelBuffer;
    readonly right?: PixelBuffer;
  };
  /** 枠色ランプ（[外輪郭, 暗, 中間, ハイライト]）。 */
  readonly frameRamp?: readonly [Rgba, Rgba, Rgba, Rgba];
  readonly cursorFill?: Rgba;
  readonly cursorBorder?: Rgba;
  readonly arrowColor?: Rgba;
  readonly pauseColor?: Rgba;
  /** `ColorManager.textColor(0..31)` の個別色上書き。 */
  readonly textColors?: Readonly<Record<number, Rgba>>;
}

export interface RpgMakerWindowSkinResult {
  readonly buffer: PixelBuffer;
  readonly theme: RpgMakerWindowTheme;
  readonly pixelScale: 1 | 2 | 3;
  readonly pattern: RpgMakerWindowPattern;
  readonly textColors: readonly string[];
  readonly normalTextContrast: number;
  readonly warnings: readonly string[];
}

function drawProceduralWindowBack(
  dst: PixelBuffer,
  top: Rgba,
  bottom: Rgba,
  bgOpacity: number,
  pixelScale: number,
): void {
  const step = Math.max(1, pixelScale);
  const bands = Math.max(1, Math.floor(RPGMAKER_WINDOW_QUAD / step));
  for (let by = 0; by < bands; by++) {
    const t = bands <= 1 ? 0 : by / (bands - 1);
    const c = lerpRgba(top, bottom, t);
    const col: Rgba = [c[0], c[1], c[2], clampByte(bgOpacity)];
    const y0 = by * step;
    const h = by === bands - 1 ? RPGMAKER_WINDOW_QUAD - y0 : step;
    fillRect(dst, 0, y0, RPGMAKER_WINDOW_QUAD, h, col, false);
  }
}

function drawProceduralWindowPattern(
  dst: PixelBuffer,
  pattern: RpgMakerWindowPattern,
  color: Rgba,
  alpha: number,
  pixelScale: number,
): void {
  if (pattern === "none" || alpha <= 0) return;
  const pxCol: Rgba = [color[0], color[1], color[2], clampByte(alpha)];
  const step = Math.max(1, pixelScale);
  const cells = Math.floor(RPGMAKER_WINDOW_QUAD / step);
  for (let gy = 0; gy < cells; gy++) {
    for (let gx = 0; gx < cells; gx++) {
      let on = false;
      if (pattern === "dots") {
        on = gx % 4 === 0 && gy % 4 === 0;
      } else if (pattern === "diag") {
        on = (gx + gy) % 4 === 0;
      } else if (pattern === "checker") {
        on = (gx + gy) % 2 === 0;
      } else if (pattern === "grid") {
        on = gx % 8 === 0 || gy % 8 === 0;
      } else if (pattern === "weave") {
        on = (gy % 4 === 0 && gx % 2 === 0) || (gx % 4 === 2 && gy % 2 === 1);
      }
      if (on) {
        fillRect(dst, gx * step, RPGMAKER_WINDOW_QUAD + gy * step, step, step, pxCol, false);
      }
    }
  }
}

function drawProceduralWindowFrame(
  dst: PixelBuffer,
  ramp: readonly [Rgba, Rgba, Rgba, Rgba],
  cornerAccent: Rgba,
  ornateCorner: boolean,
  pixelScale: 1 | 2 | 3,
): void {
  const [outline, dark, mid, hi] = ramp;
  // 論理サイズ（pixelScale=3 -> 32x32, 2 -> 48x48, 1 -> 96x96）で描画し整数拡大で 96x96 に確定
  const lw = RPGMAKER_WINDOW_QUAD / pixelScale;
  const lh = RPGMAKER_WINDOW_QUAD / pixelScale;
  const frameBuf = new PixelBuffer(lw, lh);
  const rim = pixelScale === 3 ? 4 : pixelScale === 2 ? 5 : 7;

  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      const distL = x;
      const distR = lw - 1 - x;
      const distT = y;
      const distB = lh - 1 - y;
      const d = Math.min(distL, distR, distT, distB);
      if (d >= rim) continue;
      // 1px 四隅面取り（クラシック RPG 枠）
      const cornerSum = Math.min(distL, distR) + Math.min(distT, distB);
      if (cornerSum === 0) continue;

      let col: Rgba;
      if (d === 0 || cornerSum === 1) {
        col = outline;
      } else if (d === rim - 1) {
        col = outline;
      } else if (d === 1) {
        // 外側ベベル（上・左はハイライト、下・右は暗部）
        col = distT === 1 || distL === 1 ? hi : dark;
      } else {
        col = mid;
      }
      setPx(frameBuf, x, y, col);
    }
  }

  // 四隅の装飾リベット（ornate または pixelScale<=2 のアクセント）
  if (ornateCorner) {
    const cOff = 2;
    const pts: readonly [number, number][] = [
      [cOff, cOff],
      [lw - 1 - cOff, cOff],
      [cOff, lh - 1 - cOff],
      [lw - 1 - cOff, lh - 1 - cOff],
    ];
    for (const [px, py] of pts) {
      setPx(frameBuf, px, py, cornerAccent);
      if (rim >= 4) {
        // 装飾コーナーの小さな内側留め具
        const ix = px < lw / 2 ? px + 1 : px - 1;
        const iy = py < lh / 2 ? py + 1 : py - 1;
        setPx(frameBuf, ix, iy, hi);
        const ox = px < lw / 2 ? px + 2 : px - 2;
        const oy = py < lh / 2 ? py + 2 : py - 2;
        if (ox >= 0 && ox < lw && oy >= 0 && oy < lh) {
          setPx(frameBuf, ox, py, dark);
          setPx(frameBuf, px, oy, dark);
        }
      }
    }
  } else {
    // classic/stone/cyber: 四隅の明点アクセント
    const pts: readonly [number, number][] = [
      [2, 2],
      [lw - 3, 2],
      [2, lh - 3],
      [lw - 3, lh - 3],
    ];
    for (const [px, py] of pts) {
      setPx(frameBuf, px, py, cornerAccent);
    }
  }

  const scaled = pixelScale === 1 ? frameBuf : scalePixelBufferNearest(frameBuf, pixelScale);
  blitRegion(scaled, 0, 0, RPGMAKER_WINDOW_QUAD, RPGMAKER_WINDOW_QUAD, dst, RPGMAKER_WINDOW_QUAD, 0, false, 1);
  // 中央 48x48 空洞（矢印領域）を保証クリア
  clearRect(dst, 120, 24, 48, 48);
}

/**
 * カスタム `frameBuffer`（`draw.nineSlice` または中空フレーム）を MZ `Window.png` の
 * 96×96 フレーム象限（`m = 24`）へ厳密整数倍で変換する。
 * 中心部が不透明（`draw.nineSlice` 等）の場合は中心色を抽出して返却し、フレーム中央を透過化する。
 */
function applyCustomWindowFrame(
  dst: PixelBuffer,
  frameBuffer: PixelBuffer,
  options: {
    readonly frameSlice?: number;
    readonly frameRimPx?: number;
    readonly frameScale?: number;
  },
  warnings: string[],
): { sampledBgTop?: Rgba; sampledBgBottom?: Rgba } {
  const bounds = cropOpaqueBounds(frameBuffer);
  if (!bounds) {
    warnings.push("カスタム frameBuffer が完全透明（描画ピクセル 0）です。");
    return {};
  }
  const trimmed =
    bounds.x === 0 && bounds.y === 0 && bounds.w === frameBuffer.width && bounds.h === frameBuffer.height
      ? frameBuffer
      : extractSubBuffer(frameBuffer, bounds.x, bounds.y, bounds.w, bounds.h);

  // 既に中空の正方形フレーム（例: 96x96 / 48x48 / 32x32）か判定（scale <= 8 かつ 96x96 一致時のみ短絡）
  const cx = Math.floor(trimmed.width / 2);
  const cy = Math.floor(trimmed.height / 2);
  const centerOpaque = trimmed.rgba[(cy * trimmed.width + cx) * 4 + 3]! > 0;

  if (options.frameRimPx !== undefined) {
    if (!Number.isInteger(options.frameRimPx) || options.frameRimPx < 1 || options.frameRimPx > RPGMAKER_WINDOW_FRAME_SLICE) {
      throw new Error(`frameRimPx (${options.frameRimPx}) は 1〜${RPGMAKER_WINDOW_FRAME_SLICE} の整数を指定してください。`);
    }
  }

  const hollowAutoScale = RPGMAKER_WINDOW_QUAD / trimmed.width;
  const canUseHollowShortcut =
    !centerOpaque &&
    trimmed.width === trimmed.height &&
    RPGMAKER_WINDOW_QUAD % trimmed.width === 0 &&
    options.frameSlice === undefined &&
    (options.frameScale !== undefined
      ? Number.isInteger(options.frameScale) &&
        options.frameScale >= 1 &&
        options.frameScale <= 8 &&
        trimmed.width * options.frameScale === RPGMAKER_WINDOW_QUAD
      : hollowAutoScale >= 1 && hollowAutoScale <= 8);

  if (canUseHollowShortcut) {
    const autoScale = options.frameScale ?? hollowAutoScale;
    const scaled = autoScale === 1 ? trimmed : scalePixelBufferNearest(trimmed, autoScale);
    blitRegion(scaled, 0, 0, RPGMAKER_WINDOW_QUAD, RPGMAKER_WINDOW_QUAD, dst, RPGMAKER_WINDOW_QUAD, 0, false, 1);
    clearRect(dst, 120, 24, 48, 48);
    return {};
  }

  // 9-slice 分解変換（draw.nineSlice 等）
  const rawSlice =
    options.frameSlice ?? Math.max(2, Math.min(24, Math.floor(Math.min(trimmed.width, trimmed.height) / 4)));
  if (!Number.isInteger(rawSlice) || rawSlice < 1 || rawSlice * 2 >= trimmed.width || rawSlice * 2 >= trimmed.height) {
    throw new Error(
      `frameSlice (${rawSlice}) がフレーム画像寸法（${trimmed.width}x${trimmed.height}）に対して大きすぎます。`,
    );
  }

  let scale: number;
  if (options.frameScale !== undefined) {
    if (!Number.isInteger(options.frameScale) || options.frameScale < 1 || options.frameScale > 8) {
      throw new Error(`frameScale (${options.frameScale}) は 1〜8 の整数を指定してください。`);
    }
    if (rawSlice * options.frameScale > RPGMAKER_WINDOW_FRAME_SLICE) {
      throw new Error(
        `frameSlice(${rawSlice}) × frameScale(${options.frameScale}) = ${rawSlice * options.frameScale}px が MZ フレーム角上限（24px）を超過しています。`,
      );
    }
    scale = options.frameScale;
  } else {
    scale = Math.max(1, Math.min(4, Math.floor(RPGMAKER_WINDOW_FRAME_SLICE / rawSlice)));
    if (rawSlice > RPGMAKER_WINDOW_FRAME_SLICE) {
      throw new Error(`frameSlice (${rawSlice}px) が MZ フレーム角上限（24px）を超過しています（縮小は非対応）。`);
    }
  }

  // 外枠リム幅（内側パネル塗りつぶしをフレーム領域から除去するための境界）
  const rimLogical = options.frameRimPx ?? rawSlice;
  const effectiveRimLogical = Math.min(rawSlice, rimLogical);
  if (rimLogical > rawSlice) {
    warnings.push(
      `frameRimPx (${rimLogical}px) が frameSlice (${rawSlice}px) より大きいため、枠リムを ${rawSlice}px で切り出しました。`,
    );
  }

  // 中央内部の色をサンプリング（枠線・内側輪郭を踏まないよう max(rawSlice, rimLogical) の内側を採用）
  let sampledBgTop: Rgba | undefined;
  let sampledBgBottom: Rgba | undefined;
  if (centerOpaque) {
    const innerPad = Math.max(rawSlice, rimLogical);
    const innerTopY = innerPad;
    const innerBotY = trimmed.height - 1 - innerPad;
    if (innerTopY <= innerBotY) {
      const pTop = (innerTopY * trimmed.width + cx) * 4;
      const pBot = (innerBotY * trimmed.width + cx) * 4;
      if (trimmed.rgba[pTop + 3]! > 0) {
        sampledBgTop = [trimmed.rgba[pTop]!, trimmed.rgba[pTop + 1]!, trimmed.rgba[pTop + 2]!, 255];
      }
      if (trimmed.rgba[pBot + 3]! > 0) {
        sampledBgBottom = [trimmed.rgba[pBot]!, trimmed.rgba[pBot + 1]!, trimmed.rgba[pBot + 2]!, 255];
      }
    } else if (cy >= 0 && cy < trimmed.height) {
      const pMid = (cy * trimmed.width + cx) * 4;
      if (trimmed.rgba[pMid + 3]! > 0) {
        const c: Rgba = [trimmed.rgba[pMid]!, trimmed.rgba[pMid + 1]!, trimmed.rgba[pMid + 2]!, 255];
        sampledBgTop = c;
        sampledBgBottom = c;
      }
    }
  }

  const rimPx = Math.min(RPGMAKER_WINDOW_FRAME_SLICE, effectiveRimLogical * scale);
  const cornerPx = rawSlice * scale;

  const midW = trimmed.width - rawSlice * 2;
  const midH = trimmed.height - rawSlice * 2;
  const scalePart = (sub: PixelBuffer): PixelBuffer => (scale === 1 ? sub : scalePixelBufferNearest(sub, scale));

  const tl = scalePart(extractSubBuffer(trimmed, 0, 0, rawSlice, rawSlice));
  const tr = scalePart(extractSubBuffer(trimmed, trimmed.width - rawSlice, 0, rawSlice, rawSlice));
  const bl = scalePart(extractSubBuffer(trimmed, 0, trimmed.height - rawSlice, rawSlice, rawSlice));
  const br = scalePart(extractSubBuffer(trimmed, trimmed.width - rawSlice, trimmed.height - rawSlice, rawSlice, rawSlice));
  const topEdge = scalePart(extractSubBuffer(trimmed, rawSlice, 0, midW, rawSlice));
  const botEdge = scalePart(extractSubBuffer(trimmed, rawSlice, trimmed.height - rawSlice, midW, rawSlice));
  const leftEdge = scalePart(extractSubBuffer(trimmed, 0, rawSlice, rawSlice, midH));
  const rightEdge = scalePart(extractSubBuffer(trimmed, trimmed.width - rawSlice, rawSlice, rawSlice, midH));

  // 一旦 96x96 のローカルフレームキャンバスへ描画
  const frame96 = new PixelBuffer(RPGMAKER_WINDOW_QUAD, RPGMAKER_WINDOW_QUAD);

  // 上辺・下辺を四隅間（cornerPx .. 96 - cornerPx）にシームレスタイリング
  const edgeSpan = RPGMAKER_WINDOW_QUAD - cornerPx * 2;
  for (let x = 0; x < edgeSpan; x++) {
    const sx = x % topEdge.width;
    for (let y = 0; y < rimPx; y++) {
      const spT = (y * topEdge.width + sx) * 4;
      setPx(frame96, cornerPx + x, y, [topEdge.rgba[spT]!, topEdge.rgba[spT + 1]!, topEdge.rgba[spT + 2]!, topEdge.rgba[spT + 3]!]);
      const syB = botEdge.height - rimPx + y;
      const spB = (syB * botEdge.width + sx) * 4;
      setPx(frame96, cornerPx + x, RPGMAKER_WINDOW_QUAD - rimPx + y, [
        botEdge.rgba[spB]!,
        botEdge.rgba[spB + 1]!,
        botEdge.rgba[spB + 2]!,
        botEdge.rgba[spB + 3]!,
      ]);
    }
  }
  // 左辺・右辺を四隅間にシームレスタイリング
  for (let y = 0; y < edgeSpan; y++) {
    const sy = y % leftEdge.height;
    for (let x = 0; x < rimPx; x++) {
      const spL = (sy * leftEdge.width + x) * 4;
      setPx(frame96, x, cornerPx + y, [leftEdge.rgba[spL]!, leftEdge.rgba[spL + 1]!, leftEdge.rgba[spL + 2]!, leftEdge.rgba[spL + 3]!]);
      const sxR = rightEdge.width - rimPx + x;
      const spR = (sy * rightEdge.width + sxR) * 4;
      setPx(frame96, RPGMAKER_WINDOW_QUAD - rimPx + x, cornerPx + y, [
        rightEdge.rgba[spR]!,
        rightEdge.rgba[spR + 1]!,
        rightEdge.rgba[spR + 2]!,
        rightEdge.rgba[spR + 3]!,
      ]);
    }
  }

  // 四隅を配置（中心部が不透明な nineSlice では内側コーナーからパネル塗り色のみをフラッド除去し ornate 角装飾を保持する）
  const blitCorner = (part: PixelBuffer, ox: number, oy: number, fromLeft: boolean, fromTop: boolean): void => {
    const clearMask = new Uint8Array(part.width * part.height);
    if (centerOpaque && rimPx < part.width && rimPx < part.height) {
      const seedX = fromLeft ? part.width - 1 : 0;
      const seedY = fromTop ? part.height - 1 : 0;
      const sp0 = (seedY * part.width + seedX) * 4;
      if (part.rgba[sp0 + 3]! > 0) {
        const sr = part.rgba[sp0]!;
        const sg = part.rgba[sp0 + 1]!;
        const sb = part.rgba[sp0 + 2]!;
        const queue: number[] = [seedX, seedY];
        clearMask[seedY * part.width + seedX] = 1;
        while (queue.length > 0) {
          const cy0 = queue.pop()!;
          const cx0 = queue.pop()!;
          const dirs = [
            [cx0 + 1, cy0],
            [cx0 - 1, cy0],
            [cx0, cy0 + 1],
            [cx0, cy0 - 1],
          ];
          for (const [nx, ny] of dirs) {
            if (nx! < 0 || nx! >= part.width || ny! < 0 || ny! >= part.height) continue;
            const dH = fromLeft ? nx! : part.width - 1 - nx!;
            const dV = fromTop ? ny! : part.height - 1 - ny!;
            if (dH < rimPx || dV < rimPx) continue;
            const nIdx = ny! * part.width + nx!;
            if (clearMask[nIdx]!) continue;
            const np = nIdx * 4;
            if (part.rgba[np + 3]! === 0) continue;
            const diff =
              Math.abs(part.rgba[np]! - sr) + Math.abs(part.rgba[np + 1]! - sg) + Math.abs(part.rgba[np + 2]! - sb);
            if (diff <= 54) {
              clearMask[nIdx] = 1;
              queue.push(nx!, ny!);
            }
          }
        }
      }
    }
    for (let y = 0; y < part.height; y++) {
      for (let x = 0; x < part.width; x++) {
        if (clearMask[y * part.width + x]!) continue;
        const sp = (y * part.width + x) * 4;
        setPx(frame96, ox + x, oy + y, [part.rgba[sp]!, part.rgba[sp + 1]!, part.rgba[sp + 2]!, part.rgba[sp + 3]!]);
      }
    }
  };
  blitCorner(tl, 0, 0, true, true);
  blitCorner(tr, RPGMAKER_WINDOW_QUAD - cornerPx, 0, false, true);
  blitCorner(bl, 0, RPGMAKER_WINDOW_QUAD - cornerPx, true, false);
  blitCorner(br, RPGMAKER_WINDOW_QUAD - cornerPx, RPGMAKER_WINDOW_QUAD - cornerPx, false, false);

  blitRegion(frame96, 0, 0, RPGMAKER_WINDOW_QUAD, RPGMAKER_WINDOW_QUAD, dst, RPGMAKER_WINDOW_QUAD, 0, false, 1);
  // 中央 48x48 空洞（矢印領域）を保証クリア
  clearRect(dst, 120, 24, 48, 48);

  return {
    ...(sampledBgTop ? { sampledBgTop } : {}),
    ...(sampledBgBottom ? { sampledBgBottom } : {}),
  };
}

/** MZ スクロール矢印 4 方向を中央空洞 `(120, 24, 48, 48)` の正規座標へ左右対称に描画する。 */
function drawProceduralScrollArrows(dst: PixelBuffer, fill: Rgba, outline: Rgba, pixelScale: 1 | 2 | 3): void {
  const drawUpDown = (ox: number, oy: number, pointingUp: boolean): void => {
    const lw = 24 / pixelScale;
    const lh = 12 / pixelScale;
    const sub = new PixelBuffer(lw, lh);
    const cx = (lw - 1) / 2;
    const padY = pixelScale === 3 ? 0 : 1;
    const hEff = Math.max(4, lh - padY * 2);
    for (let row = 0; row < hEff; row++) {
      const progress = pointingUp ? row : hEff - 1 - row;
      const halfSpan = Math.min(Math.floor(lw / 2) - 1, progress);
      const y = padY + row;
      const xStart = Math.max(0, Math.floor(cx - halfSpan));
      const xEnd = Math.min(lw - 1, Math.ceil(cx + halfSpan));
      for (let x = xStart; x <= xEnd; x++) {
        const isEdge = row === 0 || row === hEff - 1 || x === xStart || x === xEnd;
        setPx(sub, x, y, isEdge ? outline : fill);
      }
    }
    const scaled = pixelScale === 1 ? sub : scalePixelBufferNearest(sub, pixelScale);
    blitRegion(scaled, 0, 0, 24, 12, dst, ox, oy, true, 1);
  };

  const drawLeftRight = (ox: number, oy: number, pointingLeft: boolean): void => {
    const lw = 12 / pixelScale;
    const lh = 24 / pixelScale;
    const sub = new PixelBuffer(lw, lh);
    const cy = (lh - 1) / 2;
    const padX = pixelScale === 3 ? 0 : 1;
    const wEff = Math.max(4, lw - padX * 2);
    for (let col = 0; col < wEff; col++) {
      const progress = pointingLeft ? col : wEff - 1 - col;
      const halfSpan = Math.min(Math.floor(lh / 2) - 1, progress);
      const x = padX + col;
      const yStart = Math.max(0, Math.floor(cy - halfSpan));
      const yEnd = Math.min(lh - 1, Math.ceil(cy + halfSpan));
      for (let y = yStart; y <= yEnd; y++) {
        const isEdge = col === 0 || col === wEff - 1 || y === yStart || y === yEnd;
        setPx(sub, x, y, isEdge ? outline : fill);
      }
    }
    const scaled = pixelScale === 1 ? sub : scalePixelBufferNearest(sub, pixelScale);
    blitRegion(scaled, 0, 0, 12, 24, dst, ox, oy, true, 1);
  };

  // rmmz_core.js _refreshArrows 正規座標:
  // Up: (132, 24, 24, 12) / Down: (132, 60, 24, 12) / Left: (120, 36, 12, 24) / Right: (156, 36, 12, 24)
  drawUpDown(132, 24, true);
  drawUpDown(132, 60, false);
  drawLeftRight(120, 36, true);
  drawLeftRight(156, 36, false);
}

/** MZ 選択カーソル 9-slice（m=4, 96,96,48,48）を描画する。 */
function drawProceduralCursor(dst: PixelBuffer, fill: Rgba, border: Rgba, pixelScale: 1 | 2 | 3): void {
  const ox = 96;
  const oy = 96;
  const sz = RPGMAKER_WINDOW_CURSOR_SIZE;
  // m=4px 以内に収まる枠厚（pixelScale=3 -> 3px、2 -> 2px、1 -> 2px）にして 9-slice 伸縮時の枠伸びを防止
  const b = pixelScale === 3 ? 3 : 2;
  const innerOutline: Rgba = [border[0], border[1], border[2], Math.min(255, Math.round(fill[3] * 1.45))];

  // 内側ハイライト塗り
  fillRect(dst, ox + b, oy + b, sz - b * 2, sz - b * 2, fill, false);
  // 内側 1px ソフトグロー（m=4 内）
  if (b < RPGMAKER_WINDOW_CURSOR_SLICE) {
    const g = b;
    const gW = sz - g * 2;
    fillRect(dst, ox + g, oy + g, gW, 1, innerOutline, false);
    fillRect(dst, ox + g, oy + sz - 1 - g, gW, 1, innerOutline, false);
    fillRect(dst, ox + g, oy + g, 1, gW, innerOutline, false);
    fillRect(dst, ox + sz - 1 - g, oy + g, 1, gW, innerOutline, false);
  }
  // 外枠（四隅 1px 面取り）
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const d = Math.min(x, sz - 1 - x, y, sz - 1 - y);
      if (d >= b) continue;
      const cornerSum = Math.min(x, sz - 1 - x) + Math.min(y, sz - 1 - y);
      if (cornerSum === 0) continue;
      setPx(dst, ox + x, oy + y, border);
    }
  }
}

/** MZ ポーズサイン 4 フレーム 2×2（144,96,48,48, 24×24/枠）を描画する。 */
function drawProceduralPauseSign(dst: PixelBuffer, fill: Rgba, outline: Rgba, pixelScale: 1 | 2 | 3): void {
  const lw = RPGMAKER_WINDOW_PAUSE_CELL / pixelScale;
  const lh = RPGMAKER_WINDOW_PAUSE_CELL / pixelScale;
  const hi: Rgba = [
    clampByte(fill[0] + (255 - fill[0]) * 0.55),
    clampByte(fill[1] + (255 - fill[1]) * 0.55),
    clampByte(fill[2] + (255 - fill[2]) * 0.55),
    255,
  ];
  const bobOffsets = [0, 1, 2, 1];
  const coords: readonly [number, number][] = [
    [144, 96],
    [168, 96],
    [144, 120],
    [168, 120],
  ];

  for (let fi = 0; fi < 4; fi++) {
    const sub = new PixelBuffer(lw, lh);
    const dyOff = bobOffsets[fi]! * (pixelScale === 1 ? 2 : 1);
    const cx = Math.floor(lw / 2);
    const topY = Math.max(1, Math.floor(lh / 4) + dyOff - 1);
    const halfH = Math.max(2, Math.floor(lh / 4));

    // 下向きクリスタル矢印（上下バウンス＋フレーム 2 でハイライト閃光、外周 1px 輪郭のみ）
    for (let r = 0; r <= halfH; r++) {
      const span = halfH - r;
      const y = topY + r;
      for (let dx = -span; dx <= span; dx++) {
        const x = cx + dx;
        const col = fi === 2 && r === 0 && Math.abs(dx) <= 1 ? hi : r === 0 && dx === 0 ? hi : fill;
        setPx(sub, x, y, col);
      }
      if (r === 0) {
        // 上辺外枠
        for (let dx = -span; dx <= span; dx++) setPx(sub, cx + dx, y - 1, outline);
      }
      setPx(sub, cx - span - 1, y, outline);
      setPx(sub, cx + span + 1, y, outline);
    }
    setPx(sub, cx, topY + halfH + 1, outline);

    const scaled = pixelScale === 1 ? sub : scalePixelBufferNearest(sub, pixelScale);
    blitRegion(scaled, 0, 0, RPGMAKER_WINDOW_PAUSE_CELL, RPGMAKER_WINDOW_PAUSE_CELL, dst, coords[fi]![0], coords[fi]![1], true, 1);
  }
}

/**
 * RPG ツクール MZ 標準 `img/system/Window.png`（192×192px）を決定的に組み立てる。
 * `rmmz_core.js` / `rmmz_managers.js` の切り出し座標（背景・模様・9-slice 枠・矢印 4 方向・カーソル・ポーズサイン 4F・32 文字色）に完全準拠。
 */
export function assembleRpgMakerWindowSkin(options: RpgMakerWindowSkinOptions = {}): RpgMakerWindowSkinResult {
  const theme: RpgMakerWindowTheme = options.theme ?? "classic";
  if (!isRpgMakerWindowTheme(theme)) {
    throw new Error(`theme "${String(theme)}" は無効です（${RPGMAKER_WINDOW_THEMES.join(" / ")}）。`);
  }
  const pixelScale = options.pixelScale ?? 3;
  if (pixelScale !== 1 && pixelScale !== 2 && pixelScale !== 3) {
    throw new Error(`pixelScale (${String(pixelScale)}) は 1 / 2 / 3 のいずれかを指定してください（既定 3）。`);
  }
  const bgOpacity = options.bgOpacity ?? 255;
  if (!Number.isInteger(bgOpacity) || bgOpacity < 0 || bgOpacity > 255) {
    throw new Error(`bgOpacity (${bgOpacity}) は 0〜255 の整数を指定してください。`);
  }

  const preset = WINDOW_THEME_PRESETS[theme];
  const pattern: RpgMakerWindowPattern = options.pattern ?? preset.pattern;
  if (!isRpgMakerWindowPattern(pattern)) {
    throw new Error(`pattern "${String(pattern)}" は無効です（${RPGMAKER_WINDOW_PATTERNS.join(" / ")}）。`);
  }

  const warnings: string[] = [];
  const out = new PixelBuffer(RPGMAKER_WINDOW_SIZE, RPGMAKER_WINDOW_SIZE);

  // 1. Top-Right (96, 0, 96, 96): ウィンドウ外枠（先に実行し nineSlice の内部背景色を抽出可能にする）
  let sampledTop: Rgba | undefined;
  let sampledBot: Rgba | undefined;
  if (options.frameBuffer) {
    const sampled = applyCustomWindowFrame(
      out,
      options.frameBuffer,
      {
        ...(options.frameSlice !== undefined ? { frameSlice: options.frameSlice } : {}),
        ...(options.frameRimPx !== undefined ? { frameRimPx: options.frameRimPx } : {}),
        ...(options.frameScale !== undefined ? { frameScale: options.frameScale } : {}),
      },
      warnings,
    );
    sampledTop = sampled.sampledBgTop;
    sampledBot = sampled.sampledBgBottom;
  } else {
    drawProceduralWindowFrame(
      out,
      options.frameRamp ?? preset.frameRamp,
      preset.cornerAccent,
      preset.ornateCorner,
      pixelScale,
    );
  }

  // 2. Top-Left (0, 0, 96, 96): 背景フィル
  const effBgTop = options.bgTop ?? sampledTop ?? preset.bgTop;
  const effBgBot = options.bgBottom ?? sampledBot ?? preset.bgBottom;
  if (options.backgroundBuffer) {
    const bgBuf = options.backgroundBuffer;
    if (bgBuf.width > RPGMAKER_WINDOW_QUAD || bgBuf.height > RPGMAKER_WINDOW_QUAD) {
      throw new Error(
        `backgroundBuffer の寸法（${bgBuf.width}x${bgBuf.height}）が MZ 背景象限（96x96）を超過しています（縮小は非対応）。`,
      );
    }
    const maxDim = Math.max(bgBuf.width, bgBuf.height);
    const sc = Math.max(1, Math.min(8, Math.floor(RPGMAKER_WINDOW_QUAD / maxDim)));
    const scaled = sc === 1 ? bgBuf : scalePixelBufferNearest(bgBuf, sc);
    // 96x96 全体へシームレスに敷き詰め
    for (let y = 0; y < RPGMAKER_WINDOW_QUAD; y++) {
      for (let x = 0; x < RPGMAKER_WINDOW_QUAD; x++) {
        const sx = x % scaled.width;
        const sy = y % scaled.height;
        const sp = (sy * scaled.width + sx) * 4;
        setPx(out, x, y, [
          scaled.rgba[sp]!,
          scaled.rgba[sp + 1]!,
          scaled.rgba[sp + 2]!,
          clampByte((scaled.rgba[sp + 3]! * bgOpacity) / 255),
        ]);
      }
    }
  } else {
    drawProceduralWindowBack(out, effBgTop, effBgBot, bgOpacity, pixelScale);
  }

  // 3. Bottom-Left (0, 96, 96, 96): 背景オーバーレイタイル模様
  if (options.patternBuffer) {
    const pBuf = options.patternBuffer;
    const pScale = options.patternScale ?? 1;
    if (!Number.isInteger(pScale) || pScale < 1 || pScale > 8) {
      throw new Error(`patternScale (${pScale}) は 1〜8 の整数を指定してください。`);
    }
    if (pBuf.width * pScale > RPGMAKER_WINDOW_QUAD || pBuf.height * pScale > RPGMAKER_WINDOW_QUAD) {
      throw new Error(
        `patternBuffer 拡大後サイズ（${pBuf.width * pScale}x${pBuf.height * pScale}）が 96x96 を超過しています。`,
      );
    }
    const scaled = pScale === 1 ? pBuf : scalePixelBufferNearest(pBuf, pScale);
    if (RPGMAKER_WINDOW_QUAD % scaled.width !== 0 || RPGMAKER_WINDOW_QUAD % scaled.height !== 0) {
      warnings.push(
        `patternBuffer（${scaled.width}x${scaled.height}）は 96px の約数ではないため、96x96 境界でタイル周期が途切れる可能性があります。`,
      );
    }
    const alphaRatio = options.patternAlpha !== undefined ? Math.max(0, Math.min(1, options.patternAlpha / 255)) : 1;
    for (let y = 0; y < RPGMAKER_WINDOW_QUAD; y++) {
      for (let x = 0; x < RPGMAKER_WINDOW_QUAD; x++) {
        const sx = x % scaled.width;
        const sy = y % scaled.height;
        const sp = (sy * scaled.width + sx) * 4;
        setPx(out, x, RPGMAKER_WINDOW_QUAD + y, [
          scaled.rgba[sp]!,
          scaled.rgba[sp + 1]!,
          scaled.rgba[sp + 2]!,
          clampByte(scaled.rgba[sp + 3]! * alphaRatio),
        ]);
      }
    }
  } else {
    drawProceduralWindowPattern(
      out,
      pattern,
      options.patternColor ?? preset.patternColor,
      options.patternAlpha ?? preset.patternAlpha,
      pixelScale,
    );
  }

  // 4. Scroll Arrows inside (120, 24, 48, 48)
  drawProceduralScrollArrows(out, options.arrowColor ?? preset.arrowColor, preset.arrowOutline, pixelScale);
  if (options.arrows) {
    const placeArrow = (buf: PixelBuffer | undefined, ox: number, oy: number, w: number, h: number, label: string): void => {
      if (!buf) return;
      if (buf.width > w || buf.height > h) {
        throw new Error(`矢印画像 ${label}（${buf.width}x${buf.height}）が枠サイズ（${w}x${h}）を超過しています。`);
      }
      clearRect(out, ox, oy, w, h);
      const sc = Math.max(1, Math.min(Math.floor(w / buf.width), Math.floor(h / buf.height)));
      const scaled = sc === 1 ? buf : scalePixelBufferNearest(buf, sc);
      blitAlignedCell(scaled, out, ox, oy, w, h, "center", false);
    };
    placeArrow(options.arrows.up, 132, 24, 24, 12, "up");
    placeArrow(options.arrows.down, 132, 60, 24, 12, "down");
    placeArrow(options.arrows.left, 120, 36, 12, 24, "left");
    placeArrow(options.arrows.right, 156, 36, 12, 24, "right");
  }

  // 5. Bottom-Right Top-Left (96, 96, 48, 48): 選択カーソル 9-slice (m=4)
  if (options.cursorBuffer) {
    const cBuf = options.cursorBuffer;
    const cScale =
      options.cursorScale ??
      Math.min(8, Math.max(1, Math.floor(RPGMAKER_WINDOW_CURSOR_SIZE / Math.max(cBuf.width, cBuf.height))));
    if (!Number.isInteger(cScale) || cScale < 1 || cScale > 8) {
      throw new Error(`cursorScale (${cScale}) は 1〜8 の整数を指定してください。`);
    }
    if (cBuf.width * cScale > RPGMAKER_WINDOW_CURSOR_SIZE || cBuf.height * cScale > RPGMAKER_WINDOW_CURSOR_SIZE) {
      throw new Error(
        `cursorBuffer 拡大後サイズ（${cBuf.width * cScale}x${cBuf.height * cScale}）がカーソル枠（48x48）を超過しています。`,
      );
    }
    const scaled = cScale === 1 ? cBuf : scalePixelBufferNearest(cBuf, cScale);
    if (scaled.width !== RPGMAKER_WINDOW_CURSOR_SIZE || scaled.height !== RPGMAKER_WINDOW_CURSOR_SIZE) {
      warnings.push(
        `cursorBuffer の拡大後サイズ（${scaled.width}x${scaled.height}）が 48x48 未満のため余白付き中央配置しました。MZ の 9-slice カーソル（m=4）では 48x48 約数サイズ（12/16/24/48px）を推奨します。`,
      );
    }
    blitAlignedCell(scaled, out, 96, 96, RPGMAKER_WINDOW_CURSOR_SIZE, RPGMAKER_WINDOW_CURSOR_SIZE, "center", false);
  } else {
    drawProceduralCursor(out, options.cursorFill ?? preset.cursorFill, options.cursorBorder ?? preset.cursorBorder, pixelScale);
  }

  // 6. Bottom-Right Top-Right (144, 96, 48, 48): ポーズサイン 4 フレーム (2×2 × 24×24)
  if (options.pauseFrames && options.pauseFrames.length > 0) {
    if (options.pauseFrames.length < 4) {
      warnings.push(
        `pauseFrames が ${options.pauseFrames.length} 枚のため、4 フレーム（2×2）へループ補完しました。`,
      );
    } else if (options.pauseFrames.length > 4) {
      warnings.push(
        `pauseFrames が ${options.pauseFrames.length} 枚あるため、先頭 4 フレーム（2×2）のみを配置しました。`,
      );
    }
    const coords: readonly [number, number][] = [
      [144, 96],
      [168, 96],
      [144, 120],
      [168, 120],
    ];
    for (let fi = 0; fi < 4; fi++) {
      const f = options.pauseFrames[fi % options.pauseFrames.length]!;
      const pScale =
        options.pauseScale ??
        Math.min(8, Math.max(1, Math.floor(RPGMAKER_WINDOW_PAUSE_CELL / Math.max(f.width, f.height))));
      if (!Number.isInteger(pScale) || pScale < 1 || pScale > 8) {
        throw new Error(`pauseScale (${pScale}) は 1〜8 の整数を指定してください。`);
      }
      if (f.width * pScale > RPGMAKER_WINDOW_PAUSE_CELL || f.height * pScale > RPGMAKER_WINDOW_PAUSE_CELL) {
        throw new Error(
          `pauseFrames[${fi}] 拡大後サイズ（${f.width * pScale}x${f.height * pScale}）がポーズサイン枠（24x24）を超過しています。`,
        );
      }
      const scaled = pScale === 1 ? f : scalePixelBufferNearest(f, pScale);
      blitAlignedCell(
        scaled,
        out,
        coords[fi]![0],
        coords[fi]![1],
        RPGMAKER_WINDOW_PAUSE_CELL,
        RPGMAKER_WINDOW_PAUSE_CELL,
        "center",
        false,
      );
    }
  } else {
    drawProceduralPauseSign(out, options.pauseColor ?? preset.pauseColor, preset.pauseOutline, pixelScale);
  }

  // 7. Bottom-Right Lower Half (96, 144, 96, 48): 32 色テキストカラーパレット (8×4 × 12×12)
  const resolvedColors: Rgba[] = RPGMAKER_WINDOW_DEFAULT_TEXT_COLORS.map((hex) => mustHex(hex));
  if (preset.textColorOverrides) {
    for (const [k, hex] of Object.entries(preset.textColorOverrides)) {
      const idx = Number(k);
      if (Number.isInteger(idx) && idx >= 0 && idx < 32) {
        resolvedColors[idx] = mustHex(hex);
      }
    }
  }
  if (options.textColors) {
    for (const [k, rgba] of Object.entries(options.textColors)) {
      if (!/^(?:0|[1-9]\d*)$/.test(k)) {
        throw new Error(`textColors のインデックス "${k}" は 0〜31 の整数で指定してください。`);
      }
      const idx = Number(k);
      if (idx < 0 || idx >= 32) {
        throw new Error(`textColors のインデックス "${k}" は 0〜31 の整数で指定してください。`);
      }
      if (rgba) {
        resolvedColors[idx] = [rgba[0], rgba[1], rgba[2], 255];
      }
    }
  }

  for (let i = 0; i < 32; i++) {
    const col = i % 8;
    const row = Math.floor(i / 8);
    fillRect(
      out,
      96 + col * RPGMAKER_WINDOW_COLOR_CELL,
      144 + row * RPGMAKER_WINDOW_COLOR_CELL,
      RPGMAKER_WINDOW_COLOR_CELL,
      RPGMAKER_WINDOW_COLOR_CELL,
      resolvedColors[i]!,
      false,
    );
  }

  // 通常文字色 \C[0] と実効背景（背景 + タイル模様合成、4×4 グリッド最悪値）の WCAG コントラスト検査
  const backOpacityRatio = 192 / 255;
  const sampleCoords = [12, 36, 60, 84];
  let worstContrast = Infinity;
  let maxEffectiveAlpha = 0;
  for (const sy of sampleCoords) {
    for (const sx of sampleCoords) {
      const bp = (sy * out.width + sx) * 4;
      const pp = ((96 + sy) * out.width + sx) * 4;
      // 暗背景 (#101420) 上に back -> pattern の順で MZ _refreshBack 同様に合成
      let r = 16;
      let g = 20;
      let b = 32;
      const ba = (out.rgba[bp + 3]! / 255) * backOpacityRatio;
      r = r * (1 - ba) + out.rgba[bp]! * ba;
      g = g * (1 - ba) + out.rgba[bp + 1]! * ba;
      b = b * (1 - ba) + out.rgba[bp + 2]! * ba;
      const pa = (out.rgba[pp + 3]! / 255) * backOpacityRatio;
      r = r * (1 - pa) + out.rgba[pp]! * pa;
      g = g * (1 - pa) + out.rgba[pp + 1]! * pa;
      b = b * (1 - pa) + out.rgba[pp + 2]! * pa;
      const combinedA = ba + pa * (1 - ba);
      if (combinedA > maxEffectiveAlpha) maxEffectiveAlpha = combinedA;
      const c = contrastRatio(resolvedColors[0]!, [clampByte(r), clampByte(g), clampByte(b), 255]);
      if (c < worstContrast) worstContrast = c;
    }
  }
  const normalTextContrast = Math.round((Number.isFinite(worstContrast) ? worstContrast : 1) * 100) / 100;
  if (maxEffectiveAlpha < 0.2) {
    warnings.push(
      `ウィンドウ背景＋模様の不透明度が非常に低い（実効アルファ ${Math.round(maxEffectiveAlpha * 100)}%）ため、マップ背景色によって文字視認性が低下する可能性があります。`,
    );
  }
  if (normalTextContrast < 4.5) {
    warnings.push(
      `通常文字色 \\C[0]（${rgbaToHex(resolvedColors[0]!)}）とウィンドウ背景のコントラスト比が ${normalTextContrast}:1 です（推奨 4.5:1 以上）。背景・模様を暗くするか textColors[0] を調整してください。`,
    );
  }

  return {
    buffer: out,
    theme,
    pixelScale,
    pattern,
    textColors: resolvedColors.map(rgbaToHex),
    normalTextContrast,
    warnings,
  };
}

/**
 * `Window.png`（192×192）から `rmmz_core.js` の切り出し仕様そのままに
 * 任意の幅×高さの RPG ツクール MZ ウィンドウ実機プレビューを描画する（テスト＆確認シート兼用）。
 */
export function simulateRpgMakerWindowPreview(
  windowSkin: PixelBuffer,
  width: number,
  height: number,
  options: {
    readonly backOpacity?: number;
    readonly cursorRect?: readonly [number, number, number, number];
    readonly showArrows?: boolean;
    readonly pauseFrame?: number;
    readonly backdropColor?: Rgba;
  } = {},
): PixelBuffer {
  if (windowSkin.width !== RPGMAKER_WINDOW_SIZE || windowSkin.height !== RPGMAKER_WINDOW_SIZE) {
    throw new Error(`Window.png の寸法（${windowSkin.width}x${windowSkin.height}）は 192x192 である必要があります。`);
  }
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 48 || height < 48 || width > 8192 || height > 8192) {
    throw new Error(`simulateRpgMakerWindowPreview の寸法（${width}x${height}）は 48〜8192 の有限数値で指定してください。`);
  }
  const w = Math.floor(width);
  const h = Math.floor(height);
  const out = new PixelBuffer(w, h);
  if (options.backdropColor) {
    fillRect(out, 0, 0, w, h, options.backdropColor, false);
  }

  // 1. _refreshBack: (0,0,96,96) を inset=4 で伸縮描画 + (0,96,96,96) をタイリング合成（backOpacity=192/255）
  const backOpacity = (options.backOpacity ?? 192) / 255;
  const mBack = 4;
  const bw = Math.max(1, w - mBack * 2);
  const bh = Math.max(1, h - mBack * 2);
  for (let y = 0; y < bh; y++) {
    const sy = Math.min(95, Math.floor((y * 96) / bh));
    const py = 96 + (y % 96);
    for (let x = 0; x < bw; x++) {
      const sx = Math.min(95, Math.floor((x * 96) / bw));
      const px = x % 96;
      const bp = (sy * windowSkin.width + sx) * 4;
      const ba = clampByte(windowSkin.rgba[bp + 3]! * backOpacity);
      if (ba > 0) {
        blendPx(out, mBack + x, mBack + y, [windowSkin.rgba[bp]!, windowSkin.rgba[bp + 1]!, windowSkin.rgba[bp + 2]!, ba]);
      }
      const pp = (py * windowSkin.width + px) * 4;
      const pa = clampByte(windowSkin.rgba[pp + 3]! * backOpacity);
      if (pa > 0) {
        blendPx(out, mBack + x, mBack + y, [windowSkin.rgba[pp]!, windowSkin.rgba[pp + 1]!, windowSkin.rgba[pp + 2]!, pa]);
      }
    }
  }

  // 2. _refreshFrame: 9-slice (96,0,96,96, m=24) — rmmz_core.js 通り 48px 中央辺を比例伸縮
  const fm = RPGMAKER_WINDOW_FRAME_SLICE;
  blitRegion(windowSkin, 96, 0, fm, fm, out, 0, 0, true, 1);
  blitRegion(windowSkin, 168, 0, fm, fm, out, w - fm, 0, true, 1);
  blitRegion(windowSkin, 96, 72, fm, fm, out, 0, h - fm, true, 1);
  blitRegion(windowSkin, 168, 72, fm, fm, out, w - fm, h - fm, true, 1);
  const innerW = Math.max(0, w - fm * 2);
  for (let x = 0; x < innerW; x++) {
    const sx = 120 + Math.min(47, Math.floor((x * 48) / innerW));
    blitRegion(windowSkin, sx, 0, 1, fm, out, fm + x, 0, true, 1);
    blitRegion(windowSkin, sx, 72, 1, fm, out, fm + x, h - fm, true, 1);
  }
  const innerH = Math.max(0, h - fm * 2);
  for (let y = 0; y < innerH; y++) {
    const sy = 24 + Math.min(47, Math.floor((y * 48) / innerH));
    blitRegion(windowSkin, 96, sy, fm, 1, out, 0, fm + y, true, 1);
    blitRegion(windowSkin, 168, sy, fm, 1, out, w - fm, fm + y, true, 1);
  }

  // 3. _refreshCursor: 9-slice (96,96,48,48, m=4) — MZ のレイヤー順（フレームより上）に一致させ、出力範囲へクリップ
  if (options.cursorRect) {
    const [rawCx, rawCy, rawCw, rawCh] = options.cursorRect;
    if (
      !Number.isFinite(rawCx) ||
      !Number.isFinite(rawCy) ||
      !Number.isFinite(rawCw) ||
      !Number.isFinite(rawCh) ||
      rawCw < 0 ||
      rawCh < 0
    ) {
      throw new Error(`cursorRect ([${rawCx}, ${rawCy}, ${rawCw}, ${rawCh}]) は有限の非負サイズで指定してください。`);
    }
    const cx0 = Math.floor(rawCx);
    const cy0 = Math.floor(rawCy);
    const cw = Math.floor(rawCw);
    const ch = Math.floor(rawCh);
    const cm = RPGMAKER_WINDOW_CURSOR_SLICE;
    const yStart = Math.max(0, -cy0);
    const yEnd = Math.min(ch, h - cy0);
    const xStart = Math.max(0, -cx0);
    const xEnd = Math.min(cw, w - cx0);
    for (let y = yStart; y < yEnd; y++) {
      const sy =
        y < cm
          ? 96 + y
          : y >= ch - cm
            ? 96 + 48 - (ch - y)
            : 96 + cm + Math.floor(((y - cm) * (48 - cm * 2)) / Math.max(1, ch - cm * 2));
      for (let x = xStart; x < xEnd; x++) {
        const sx =
          x < cm
            ? 96 + x
            : x >= cw - cm
              ? 96 + 48 - (cw - x)
              : 96 + cm + Math.floor(((x - cm) * (48 - cm * 2)) / Math.max(1, cw - cm * 2));
        const sp = (sy * windowSkin.width + sx) * 4;
        if (windowSkin.rgba[sp + 3]! > 0) {
          blendPx(out, cx0 + x, cy0 + y, [
            windowSkin.rgba[sp]!,
            windowSkin.rgba[sp + 1]!,
            windowSkin.rgba[sp + 2]!,
            windowSkin.rgba[sp + 3]!,
          ]);
        }
      }
    }
  }

  // 4. _refreshArrows: 上 (132,24,24,12)・下 (132,60,24,12)
  if (options.showArrows) {
    blitRegion(windowSkin, 132, 24, 24, 12, out, Math.floor(w / 2) - 12, 6, true, 1);
    blitRegion(windowSkin, 132, 60, 24, 12, out, Math.floor(w / 2) - 12, h - 18, true, 1);
  }

  // 5. _refreshPauseSign: 2×2 の指定フレーム (144,96,48,48)
  if (options.pauseFrame !== undefined && options.pauseFrame >= 0) {
    const fi = options.pauseFrame % 4;
    const px = 144 + (fi % 2) * 24;
    const py = 96 + Math.floor(fi / 2) * 24;
    blitRegion(windowSkin, px, py, 24, 24, out, Math.floor(w / 2) - 12, h - 24, true, 1);
  }

  return out;
}

// ---------------------------------------------------------------------------
// 2. RPG ツクール MZ サイドビュー戦闘キャラ（img/sv_actors/: 9×6 = 18 モーション × 3 コマ）
// ---------------------------------------------------------------------------

export const RPGMAKER_SV_COLS = 9;
export const RPGMAKER_SV_ROWS = 6;
export const RPGMAKER_SV_MOTION_COUNT = 18;
export const RPGMAKER_SV_DEFAULT_CELL_SIZE = 64;

export const RPGMAKER_SV_MOTION_NAMES = [
  "walk",
  "wait",
  "chant",
  "guard",
  "damage",
  "evade",
  "thrust",
  "swing",
  "missile",
  "skill",
  "spell",
  "item",
  "escape",
  "victory",
  "dying",
  "abnormal",
  "sleep",
  "dead",
] as const;

export type RpgMakerSvMotionName = (typeof RPGMAKER_SV_MOTION_NAMES)[number];

export interface RpgMakerSvMotionSpec {
  readonly name: RpgMakerSvMotionName;
  /** `Sprite_Actor.MOTIONS[name].index`（0..17）。列優先で `strip = floor(index/6)`, `row = index%6`。 */
  readonly index: number;
  readonly strip: number;
  readonly row: number;
  readonly loop: boolean;
  readonly jpLabel: string;
}

export const RPGMAKER_SV_MOTIONS: readonly RpgMakerSvMotionSpec[] = [
  { name: "walk", index: 0, strip: 0, row: 0, loop: true, jpLabel: "前進・待機歩行" },
  { name: "wait", index: 1, strip: 0, row: 1, loop: true, jpLabel: "通常待機" },
  { name: "chant", index: 2, strip: 0, row: 2, loop: true, jpLabel: "詠唱待機" },
  { name: "guard", index: 3, strip: 0, row: 3, loop: true, jpLabel: "防御" },
  { name: "damage", index: 4, strip: 0, row: 4, loop: false, jpLabel: "ダメージ" },
  { name: "evade", index: 5, strip: 0, row: 5, loop: false, jpLabel: "回避" },
  { name: "thrust", index: 6, strip: 1, row: 0, loop: false, jpLabel: "突き攻撃" },
  { name: "swing", index: 7, strip: 1, row: 1, loop: false, jpLabel: "振り攻撃" },
  { name: "missile", index: 8, strip: 1, row: 2, loop: false, jpLabel: "飛び道具" },
  { name: "skill", index: 9, strip: 1, row: 3, loop: false, jpLabel: "汎用スキル" },
  { name: "spell", index: 10, strip: 1, row: 4, loop: false, jpLabel: "魔法発動" },
  { name: "item", index: 11, strip: 1, row: 5, loop: false, jpLabel: "アイテム使用" },
  { name: "escape", index: 12, strip: 2, row: 0, loop: true, jpLabel: "逃走" },
  { name: "victory", index: 13, strip: 2, row: 1, loop: true, jpLabel: "勝利" },
  { name: "dying", index: 14, strip: 2, row: 2, loop: true, jpLabel: "瀕死" },
  { name: "abnormal", index: 15, strip: 2, row: 3, loop: true, jpLabel: "状態異常" },
  { name: "sleep", index: 16, strip: 2, row: 4, loop: true, jpLabel: "睡眠" },
  { name: "dead", index: 17, strip: 2, row: 5, loop: true, jpLabel: "戦闘不能" },
];

export const RPGMAKER_SV_CLIP_ALIASES: Readonly<Record<string, RpgMakerSvMotionName>> = {
  walk: "walk",
  walk_left: "walk",
  walk_side: "walk",
  run: "walk",
  move: "walk",
  idle: "wait",
  wait: "wait",
  stand: "wait",
  ready: "wait",
  chant: "chant",
  charge: "chant",
  cast_wait: "chant",
  guard: "guard",
  defend: "guard",
  block: "guard",
  shield: "guard",
  damage: "damage",
  hit: "damage",
  hurt: "damage",
  evade: "evade",
  dodge: "evade",
  dash: "evade",
  thrust: "thrust",
  stab: "thrust",
  lunge: "thrust",
  poke: "thrust",
  swing: "swing",
  attack: "swing",
  slash: "swing",
  strike: "swing",
  missile: "missile",
  shoot: "missile",
  bow: "missile",
  throw: "missile",
  skill: "skill",
  special: "skill",
  tech: "skill",
  spell: "spell",
  magic: "spell",
  cast: "spell",
  item: "item",
  use: "item",
  escape: "escape",
  flee: "escape",
  retreat: "escape",
  victory: "victory",
  win: "victory",
  cheer: "victory",
  dying: "dying",
  weak: "dying",
  kneel: "dying",
  crisis: "dying",
  abnormal: "abnormal",
  status: "abnormal",
  poison: "abnormal",
  stun: "abnormal",
  sleep: "sleep",
  asleep: "sleep",
  dead: "dead",
  ko: "dead",
  down: "dead",
  collapse: "dead",
};

const SV_FALLBACK_CHAIN: Readonly<Record<RpgMakerSvMotionName, readonly RpgMakerSvMotionName[]>> = {
  walk: ["wait"],
  wait: ["walk"],
  chant: ["spell", "skill", "wait", "walk"],
  guard: ["wait", "evade", "walk"],
  damage: ["dying", "abnormal", "wait", "walk"],
  evade: ["walk", "wait"],
  thrust: ["swing", "skill", "walk", "wait"],
  swing: ["thrust", "skill", "walk", "wait"],
  missile: ["swing", "skill", "wait", "walk"],
  skill: ["spell", "swing", "thrust", "wait", "walk"],
  spell: ["chant", "skill", "swing", "wait", "walk"],
  item: ["skill", "wait", "walk"],
  escape: ["walk", "wait"],
  victory: ["wait", "walk"],
  dying: ["damage", "abnormal", "wait", "walk"],
  abnormal: ["dying", "damage", "wait", "walk"],
  sleep: ["dead", "dying", "wait", "walk"],
  dead: ["sleep", "dying", "damage", "wait", "walk"],
};

export function isRpgMakerSvMotionName(s: string): s is RpgMakerSvMotionName {
  return (RPGMAKER_SV_MOTION_NAMES as readonly string[]).includes(s);
}

/** クリップ名を RPG ツクール MZ の 18 SV モーション名へ解決する（未対応は null）。 */
export function resolveRpgMakerSvMotionAlias(clipName: string): RpgMakerSvMotionName | null {
  const key = clipName.trim().toLowerCase();
  if (isRpgMakerSvMotionName(key)) return key;
  if (Object.prototype.hasOwnProperty.call(RPGMAKER_SV_CLIP_ALIASES, key)) {
    return RPGMAKER_SV_CLIP_ALIASES[key] ?? null;
  }
  return null;
}

/**
 * 任意フレーム数から SV アクター 3 パターンを選ぶ。
 * MZ はループモーションを `0→1→2→1→0` でピンポン再生するため、4F 以上のループは半周期両端＋中間
 * `[0, floor(n/4), floor(n/2)]`（4F→[0,1,2]）を選び、ワンショットは `[0, mid, n-1]` を選ぶ。
 */
export function pickRpgMakerSvThreeFrames(frameCount: number, loop: boolean): readonly [number, number, number] {
  if (frameCount <= 1) return [0, 0, 0];
  if (frameCount === 2) return loop ? [0, 1, 0] : [0, 1, 1];
  if (frameCount === 3) return [0, 1, 2];
  if (loop) {
    return [0, Math.max(1, Math.floor(frameCount / 4)), Math.floor(frameCount / 2)];
  }
  return [0, Math.floor((frameCount - 1) / 2), frameCount - 1];
}

export interface RpgMakerSvMotionInput {
  readonly frames: readonly PixelBuffer[];
  readonly source: string;
  readonly clipUsed?: string;
  readonly flipX?: boolean;
}

export interface RpgMakerSvActorOptions {
  /** 1 コマのセルサイズ（正方形 `[s, s]` または `[w, h]`）。省略時はソース最大寸法 × scale。 */
  readonly cellSize?: number | readonly [number, number];
  /** 明示整数拡大倍率（1..16）。 */
  readonly scale?: number;
  /** 全モーションを一括水平反転する（右向き素材を MZ 標準の左向きへ揃える用途）。 */
  readonly flipX?: boolean;
  /** true（既定）のとき、`escape` が `walk` へフォールバックした場合に自動で水平反転（右へ逃走）する。 */
  readonly flipEscapeFallback?: boolean;
  readonly align?: RpgMakerCellAlign;
  /** 明示モーションに 1 つも無い場合の最終フォールバックフレーム。 */
  readonly fallback?: RpgMakerSvMotionInput;
}

export interface RpgMakerSvMotionPlacement {
  readonly motion: RpgMakerSvMotionName;
  readonly index: number;
  readonly strip: number;
  readonly row: number;
  readonly loop: boolean;
  readonly sourceKind: "explicit" | "fallback";
  readonly fallbackFrom?: RpgMakerSvMotionName | "base";
  readonly source: string;
  readonly clipUsed?: string;
  readonly flipX: boolean;
  readonly scale: number;
  readonly sourceSize: readonly [number, number];
  readonly pixelRect: readonly [number, number, number, number];
}

export interface RpgMakerSvActorResult {
  readonly buffer: PixelBuffer;
  readonly cellSize: readonly [number, number];
  readonly placements: readonly RpgMakerSvMotionPlacement[];
  readonly explicitCount: number;
  readonly fallbackCount: number;
  readonly warnings: readonly string[];
}

/**
 * RPG ツクール MZ 標準 `img/sv_actors/` サイドビュー戦闘キャラシート（9 列 × 6 行 = 18 モーション × 3 コマ）を
 * 列優先（`cx = floor(index/6)*3 + pattern`, `cy = index % 6`）で決定的に組み立てる。
 */
export function assembleRpgMakerSvActor(
  motions: Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionInput>>,
  options: RpgMakerSvActorOptions = {},
): RpgMakerSvActorResult {
  if (options.scale !== undefined && (!Number.isInteger(options.scale) || options.scale < 1 || options.scale > 16)) {
    throw new Error(`scale (${options.scale}) は 1〜16 の整数を指定してください。`);
  }

  let fixedCellW: number | undefined;
  let fixedCellH: number | undefined;
  if (options.cellSize !== undefined) {
    if (typeof options.cellSize === "number") {
      if (!Number.isInteger(options.cellSize) || options.cellSize < 1 || options.cellSize > 512) {
        throw new Error(`cellSize (${options.cellSize}) は 1〜512 の整数を指定してください。`);
      }
      fixedCellW = options.cellSize;
      fixedCellH = options.cellSize;
    } else {
      const [cw, ch] = options.cellSize;
      if (!Number.isInteger(cw) || !Number.isInteger(ch) || cw < 1 || ch < 1 || cw > 512 || ch > 512) {
        throw new Error(`cellSize ([${cw}, ${ch}]) は 1〜512 の正の整数で指定してください。`);
      }
      fixedCellW = cw;
      fixedCellH = ch;
    }
  }

  const validExplicit = new Map<RpgMakerSvMotionName, RpgMakerSvMotionInput>();
  for (const spec of RPGMAKER_SV_MOTIONS) {
    const m = motions[spec.name];
    if (m && m.frames.length > 0) {
      validExplicit.set(spec.name, m);
    }
  }
  const hasFallback = Boolean(options.fallback && options.fallback.frames.length > 0);
  if (validExplicit.size === 0 && !hasFallback) {
    throw new Error("SV アクターの入力モーションが空です（1 つ以上のモーションまたは既定フレームを指定してください）。");
  }

  const firstAny: RpgMakerSvMotionInput =
    validExplicit.get("wait") ??
    validExplicit.get("walk") ??
    [...validExplicit.values()][0] ??
    options.fallback!;

  const globalFlip = Boolean(options.flipX);
  const flipEscapeFallback = options.flipEscapeFallback ?? true;
  const warnings: string[] = [];

  interface ResolvedMotion {
    readonly spec: RpgMakerSvMotionSpec;
    readonly input: RpgMakerSvMotionInput;
    readonly sourceKind: "explicit" | "fallback";
    readonly fallbackFrom?: RpgMakerSvMotionName | "base";
    readonly frames: readonly [PixelBuffer, PixelBuffer, PixelBuffer];
    readonly flipX: boolean;
    readonly srcW: number;
    readonly srcH: number;
    readonly scale: number;
    readonly explicitScale: boolean;
  }

  const resolvedList: ResolvedMotion[] = [];
  const fallbackNames: RpgMakerSvMotionName[] = [];

  for (const spec of RPGMAKER_SV_MOTIONS) {
    let input = validExplicit.get(spec.name);
    let sourceKind: "explicit" | "fallback" = "explicit";
    let fallbackFrom: RpgMakerSvMotionName | "base" | undefined;
    let extraFlip = false;

    if (!input) {
      sourceKind = "fallback";
      fallbackNames.push(spec.name);
      for (const cand of SV_FALLBACK_CHAIN[spec.name]) {
        const hit = validExplicit.get(cand);
        if (hit) {
          input = hit;
          fallbackFrom = cand;
          if (spec.name === "escape" && flipEscapeFallback) {
            extraFlip = true;
          }
          break;
        }
      }
      if (!input) {
        input = options.fallback && options.fallback.frames.length > 0 ? options.fallback : firstAny;
        fallbackFrom = "base";
        if (spec.name === "escape" && flipEscapeFallback) {
          extraFlip = true;
        }
      }
    }

    const tri = pickRpgMakerSvThreeFrames(input.frames.length, spec.loop);
    const f3: [PixelBuffer, PixelBuffer, PixelBuffer] = [
      input.frames[tri[0]]!,
      input.frames[tri[1]]!,
      input.frames[tri[2]]!,
    ];

    let srcW = 1;
    let srcH = 1;
    let totalOpaque = 0;
    const emptyFrameSlots: number[] = [];
    for (let fi = 0; fi < f3.length; fi++) {
      const fr = f3[fi]!;
      srcW = Math.max(srcW, fr.width);
      srcH = Math.max(srcH, fr.height);
      const op = countOpaque(fr);
      totalOpaque += op;
      if (op === 0) emptyFrameSlots.push(fi);
    }
    if (sourceKind === "explicit") {
      if (totalOpaque === 0) {
        warnings.push(`モーション "${spec.name}" の全フレームが完全透明（描画ピクセル 0）です。`);
      } else if (emptyFrameSlots.length > 0) {
        warnings.push(
          `モーション "${spec.name}" のパターン ${emptyFrameSlots.join(", ")} が完全透明（描画ピクセル 0）です。`,
        );
      }
    }

    let scale = 1;
    let explicitScale = false;
    if (options.scale !== undefined) {
      scale = options.scale;
      explicitScale = true;
      if (fixedCellW !== undefined && fixedCellH !== undefined) {
        if (srcW * scale > fixedCellW || srcH * scale > fixedCellH) {
          throw new Error(
            `モーション "${spec.name}": 拡大後サイズ（${srcW * scale}x${srcH * scale}）が指定 cellSize（${fixedCellW}x${fixedCellH}）を超過しています。`,
          );
        }
      }
    } else if (fixedCellW !== undefined && fixedCellH !== undefined) {
      if (srcW > fixedCellW || srcH > fixedCellH) {
        throw new Error(
          `モーション "${spec.name}": 原画サイズ（${srcW}x${srcH}）が指定 cellSize（${fixedCellW}x${fixedCellH}）を超過しています（縮小はミクセルの原因になるため非対応です）。`,
        );
      }
      scale = Math.min(16, Math.max(1, Math.min(Math.floor(fixedCellW / srcW), Math.floor(fixedCellH / srcH))));
      const fitsWidth = srcW * scale === fixedCellW;
      const fitsHeight = srcH * scale === fixedCellH;
      if (!fitsWidth && !fitsHeight && sourceKind === "explicit") {
        const alignLabel =
          (options.align ?? "bottom-center") === "center"
            ? "中央配置"
            : (options.align ?? "bottom-center") === "top-left"
              ? "左上配置"
              : "底辺中央配置";
        warnings.push(
          `モーション "${spec.name}": ${srcW}x${srcH} はセルサイズ ${fixedCellW}x${fixedCellH} の整数約数ではないため、ミクセル防止で ${scale}x（${srcW * scale}x${srcH * scale}）にして${alignLabel}しました。`,
        );
      }
    }

    const flipX = Boolean(input.flipX ?? globalFlip) !== extraFlip;
    resolvedList.push({
      spec,
      input,
      sourceKind,
      ...(fallbackFrom ? { fallbackFrom } : {}),
      frames: f3,
      flipX,
      srcW,
      srcH,
      scale,
      explicitScale,
    });
  }

  let cellW = fixedCellW ?? 1;
  let cellH = fixedCellH ?? 1;
  if (fixedCellW === undefined || fixedCellH === undefined) {
    for (const r of resolvedList) {
      cellW = Math.max(cellW, r.srcW * r.scale);
      cellH = Math.max(cellH, r.srcH * r.scale);
    }
  }

  const outW = cellW * RPGMAKER_SV_COLS;
  const outH = cellH * RPGMAKER_SV_ROWS;
  if (outW > 8192 || outH > 8192) {
    throw new Error(`SV アクター出力寸法（${outW}x${outH}）が上限（8192px）を超えています。scale または cellSize を見直してください。`);
  }

  const implicitScales = new Set(resolvedList.filter((r) => !r.explicitScale && r.sourceKind === "explicit").map((r) => r.scale));
  if (implicitScales.size > 1) {
    warnings.push(
      `SV シート内で暗黙の拡大倍率（${[...implicitScales].sort((a, b) => a - b).join("x / ")}x）が混在しています。ドット密度を統一するには --scale を明示指定してください。`,
    );
  }
  if (fallbackNames.length > 0 && validExplicit.size < RPGMAKER_SV_MOTION_COUNT) {
    warnings.push(
      `未定義の SV モーション ${fallbackNames.length} 種（${fallbackNames.join(", ")}）を既存モーションから自動補完しました。`,
    );
  }

  const out = new PixelBuffer(outW, outH);
  const align: RpgMakerCellAlign = options.align ?? "bottom-center";
  const placements: RpgMakerSvMotionPlacement[] = [];

  for (const r of resolvedList) {
    const blockX = r.spec.strip * 3 * cellW;
    const blockY = r.spec.row * cellH;
    for (let pi = 0; pi < 3; pi++) {
      const fr = bakeNormalOverrideIfNeeded(r.frames[pi]!);
      const scaled = r.scale === 1 ? fr : scalePixelBufferNearest(fr, r.scale);
      blitAlignedCell(scaled, out, blockX + pi * cellW, blockY, cellW, cellH, align, r.flipX);
    }
    placements.push({
      motion: r.spec.name,
      index: r.spec.index,
      strip: r.spec.strip,
      row: r.spec.row,
      loop: r.spec.loop,
      sourceKind: r.sourceKind,
      ...(r.fallbackFrom ? { fallbackFrom: r.fallbackFrom } : {}),
      source: r.input.source,
      ...(r.input.clipUsed ? { clipUsed: r.input.clipUsed } : {}),
      flipX: r.flipX,
      scale: r.scale,
      sourceSize: [r.srcW, r.srcH],
      pixelRect: [blockX, blockY, cellW * 3, cellH],
    });
  }

  return {
    buffer: out,
    cellSize: [cellW, cellH],
    placements,
    explicitCount: validExplicit.size,
    fallbackCount: fallbackNames.length,
    warnings,
  };
}
