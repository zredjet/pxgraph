// AI 向け多面確認シート PNG の生成（SPEC 11.2）。
// 外部フォント不要の内蔵 3x5 ドットフォントで、ラベル・フレーム番号・座標ルーラーを描く。

import type { A11yContrastSummary, CompiledCanvas, Hd2dChannelAudit, RenderedSocketsData, Rgba } from "@pxgraph/core";
import { PixelBuffer, analyzeA11yContrast, analyzeHd2dChannels, parseHexColor, renderHd2dLitPreview, simulateVision } from "@pxgraph/core";

export type SheetTheme = "dark" | "light";

export interface ThemePalette {
  bg: Rgba;
  panelBg: Rgba;
  border: Rgba;
  checkerA: Rgba;
  checkerB: Rgba;
  text: Rgba;
  subText: Rgba;
  gridLine: Rgba;
  gridMajor: Rgba;
  silhouette: Rgba;
  anchor: Rgba;
}

export const THEMES: Record<SheetTheme, ThemePalette> = {
  dark: {
    bg: [18, 20, 26, 255],
    panelBg: [24, 27, 35, 255],
    border: [58, 65, 84, 255],
    checkerA: [30, 34, 44, 255],
    checkerB: [38, 43, 56, 255],
    text: [232, 236, 245, 255],
    subText: [152, 162, 184, 255],
    gridLine: [72, 82, 108, 120],
    gridMajor: [130, 148, 190, 185],
    silhouette: [242, 246, 255, 255],
    anchor: [255, 88, 118, 255],
  },
  light: {
    bg: [236, 239, 245, 255],
    panelBg: [248, 249, 252, 255],
    border: [182, 190, 206, 255],
    checkerA: [230, 233, 240, 255],
    checkerB: [212, 217, 228, 255],
    text: [28, 32, 44, 255],
    subText: [92, 102, 124, 255],
    gridLine: [120, 132, 158, 120],
    gridMajor: [70, 82, 110, 190],
    silhouette: [26, 30, 42, 255],
    anchor: [220, 38, 78, 255],
  },
};

// 3x5 ピクセルフォント（大文字・数字・記号）
const FONT_3X5: Record<string, readonly string[]> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "010", "010", "010"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  A: ["010", "101", "111", "101", "101"],
  B: ["110", "101", "110", "101", "110"],
  C: ["111", "100", "100", "100", "111"],
  D: ["110", "101", "101", "101", "110"],
  E: ["111", "100", "110", "100", "111"],
  F: ["111", "100", "110", "100", "100"],
  G: ["111", "100", "101", "101", "111"],
  H: ["101", "101", "111", "101", "101"],
  I: ["111", "010", "010", "010", "111"],
  J: ["001", "001", "001", "101", "111"],
  K: ["101", "101", "110", "101", "101"],
  L: ["100", "100", "100", "100", "111"],
  M: ["101", "111", "101", "101", "101"],
  N: ["111", "101", "101", "101", "101"],
  O: ["111", "101", "101", "101", "111"],
  P: ["111", "101", "111", "100", "100"],
  Q: ["111", "101", "101", "111", "001"],
  R: ["110", "101", "110", "101", "101"],
  S: ["111", "100", "111", "001", "111"],
  T: ["111", "010", "010", "010", "010"],
  U: ["101", "101", "101", "101", "111"],
  V: ["101", "101", "101", "101", "010"],
  W: ["101", "101", "101", "111", "101"],
  X: ["101", "101", "010", "101", "101"],
  Y: ["101", "101", "010", "010", "010"],
  Z: ["111", "001", "010", "100", "111"],
  " ": ["000", "000", "000", "000", "000"],
  ":": ["000", "010", "000", "010", "000"],
  "-": ["000", "000", "111", "000", "000"],
  ".": ["000", "000", "000", "000", "010"],
  "/": ["001", "001", "010", "100", "100"],
  "(": ["010", "100", "100", "100", "010"],
  ")": ["010", "001", "001", "001", "010"],
  "#": ["101", "111", "101", "111", "101"],
  "+": ["000", "010", "111", "010", "000"],
  ",": ["000", "000", "000", "010", "100"],
  "=": ["000", "111", "000", "111", "000"],
  "_": ["000", "000", "000", "000", "111"],
  "%": ["101", "001", "010", "100", "101"],
  ">": ["100", "010", "001", "010", "100"],
  "<": ["001", "010", "100", "010", "001"],
  "!": ["010", "010", "010", "000", "010"],
  "?": ["110", "001", "010", "000", "010"],
};

export class SheetCanvas {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;

  constructor(width: number, height: number, fill: Rgba) {
    this.width = width;
    this.height = height;
    this.rgba = new Uint8Array(width * height * 4);
    this.fillRect(0, 0, width, height, fill);
  }

  blendPixel(x: number, y: number, col: Rgba): void {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height || col[3] === 0) return;
    const p = (y * this.width + x) * 4;
    if (col[3] === 255) {
      this.rgba[p] = col[0];
      this.rgba[p + 1] = col[1];
      this.rgba[p + 2] = col[2];
      this.rgba[p + 3] = 255;
      return;
    }
    const a = col[3] / 255;
    const inv = 1 - a;
    this.rgba[p] = Math.round(col[0] * a + this.rgba[p]! * inv);
    this.rgba[p + 1] = Math.round(col[1] * a + this.rgba[p + 1]! * inv);
    this.rgba[p + 2] = Math.round(col[2] * a + this.rgba[p + 2]! * inv);
    this.rgba[p + 3] = 255;
  }

  fillRect(x: number, y: number, w: number, h: number, col: Rgba): void {
    const x0 = Math.max(0, x);
    const y0 = Math.max(0, y);
    const x1 = Math.min(this.width, x + w);
    const y1 = Math.min(this.height, y + h);
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.blendPixel(px, py, col);
      }
    }
  }

  strokeRect(x: number, y: number, w: number, h: number, col: Rgba): void {
    this.fillRect(x, y, w, 1, col);
    this.fillRect(x, y + h - 1, w, 1, col);
    this.fillRect(x, y, 1, h, col);
    this.fillRect(x + w - 1, y, 1, h, col);
  }

  fillChecker(x: number, y: number, w: number, h: number, cellPx: number, a: Rgba, b: Rgba): void {
    const step = Math.max(2, cellPx);
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const odd = ((Math.floor(px / step) + Math.floor(py / step)) & 1) === 1;
        this.blendPixel(x + px, y + py, odd ? b : a);
      }
    }
  }

  drawText(x: number, y: number, text: string, col: Rgba, scale = 1): void {
    const upper = text.toUpperCase();
    let cx = x;
    for (const ch of upper) {
      const glyph = FONT_3X5[ch] ?? FONT_3X5[" "]!;
      for (let gy = 0; gy < 5; gy++) {
        const row = glyph[gy]!;
        for (let gx = 0; gx < 3; gx++) {
          if (row[gx] === "1") {
            this.fillRect(cx + gx * scale, y + gy * scale, scale, scale, col);
          }
        }
      }
      cx += 4 * scale;
    }
  }

  blitScaled(
    src: PixelBuffer,
    dx: number,
    dy: number,
    scale: number,
    silhouetteColor?: Rgba,
  ): void {
    for (let sy = 0; sy < src.height; sy++) {
      for (let sx = 0; sx < src.width; sx++) {
        const sp = (sy * src.width + sx) * 4;
        const a = src.rgba[sp + 3]!;
        if (a === 0) continue;
        const col: Rgba = silhouetteColor
          ? [silhouetteColor[0], silhouetteColor[1], silhouetteColor[2], a]
          : [src.rgba[sp]!, src.rgba[sp + 1]!, src.rgba[sp + 2]!, a];
        this.fillRect(dx + sx * scale, dy + sy * scale, scale, scale, col);
      }
    }
  }

  blitValueScaled(src: PixelBuffer, dx: number, dy: number, scale: number): void {
    for (let sy = 0; sy < src.height; sy++) {
      for (let sx = 0; sx < src.width; sx++) {
        const sp = (sy * src.width + sx) * 4;
        const a = src.rgba[sp + 3]!;
        if (a === 0) continue;
        const lum = Math.round(0.299 * src.rgba[sp]! + 0.587 * src.rgba[sp + 1]! + 0.114 * src.rgba[sp + 2]!);
        this.fillRect(dx + sx * scale, dy + sy * scale, scale, scale, [lum, lum, lum, a]);
      }
    }
  }

  drawGridOverlay(dx: number, dy: number, wPx: number, hPx: number, scale: number, theme: ThemePalette): void {
    const majorStep = wPx <= 16 && hPx <= 16 ? 4 : 8;
    const totalW = wPx * scale;
    const totalH = hPx * scale;
    for (let gx = 1; gx < wPx; gx++) {
      const isMajor = gx % majorStep === 0;
      this.fillRect(dx + gx * scale, dy, 1, totalH, isMajor ? theme.gridMajor : theme.gridLine);
    }
    for (let gy = 1; gy < hPx; gy++) {
      const isMajor = gy % majorStep === 0;
      this.fillRect(dx, dy + gy * scale, totalW, 1, isMajor ? theme.gridMajor : theme.gridLine);
    }
    // 座標目盛り（上端 X、左端 Y）
    for (let gx = 0; gx < wPx; gx += majorStep) {
      this.drawText(dx + gx * scale + 1, dy - 8, String(gx), theme.subText, 1);
    }
    for (let gy = 0; gy < hPx; gy += majorStep) {
      const label = String(gy);
      const labelW = label.length * 4;
      this.drawText(dx - labelW - 2, dy + gy * scale + 1, label, theme.subText, 1);
    }
  }

  drawAnchorCross(dx: number, dy: number, anchorX: number, anchorY: number, scale: number, col: Rgba): void {
    const cx = dx + Math.round((anchorX + 0.5) * scale);
    const cy = dy + Math.round((anchorY + 0.5) * scale);
    const arm = Math.max(3, Math.floor(scale * 0.6));
    this.fillRect(cx - arm, cy, arm * 2 + 1, 1, col);
    this.fillRect(cx, cy - arm, 1, arm * 2 + 1, col);
  }

  /** Bresenham 整数線分描画（モーションアーク・診断オーバーレイ用）。 */
  drawLine(x0: number, y0: number, x1: number, y1: number, col: Rgba): void {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = -Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx + dy;
    while (true) {
      this.blendPixel(ix0, iy0, col);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        ix0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        iy0 += sy;
      }
    }
  }
}

export interface ContactSheetOptions {
  theme: SheetTheme;
  gridFrame?: number;
  showAnchor?: boolean;
  showValue?: boolean;
  allColorsHex?: readonly string[];
  title?: string;
}

function chooseZoom(w: number, h: number, targetPx: number, maxZoom: number): number {
  const maxDim = Math.max(w, h);
  return Math.max(1, Math.min(maxZoom, Math.floor(targetPx / maxDim)));
}

export function buildContactSheet(
  frames: readonly PixelBuffer[],
  canvas: CompiledCanvas,
  options: ContactSheetOptions,
): { width: number; height: number; rgba: Uint8Array } {
  const theme = THEMES[options.theme];
  const fw = canvas.width;
  const fh = canvas.height;
  const count = frames.length;
  const pad = 12;
  const gap = 14;
  const headerH = 22;
  const labelH = 14;
  const colors = options.allColorsHex ?? [];
  const swatchBarH = colors.length > 0 ? 22 : 0;

  if (count === 1) {
    const buf = frames[0]!;
    const zoom = chooseZoom(fw, fh, 160, 10);
    const gridZoom = chooseZoom(fw, fh, 192, 12);
    const tileZoom = chooseZoom(fw * 3, fh * 3, 192, 6);
    const rulerLeft = 16;
    const rulerTop = 10;

    const p1W = canvas.tile ? Math.max(56, fw * 3 + 8) : Math.max(44, fw + 8);
    const p1H = canvas.tile ? Math.max(44, fh * 4 + 20) : Math.max(44, fh + 8);
    const p2W = fw * zoom;
    const p2H = fh * zoom;
    const p3W = canvas.tile ? fw * 3 * tileZoom : fw * zoom;
    const p3H = canvas.tile ? fh * 3 * tileZoom : fh * zoom;
    const p4W = fw * gridZoom + rulerLeft;
    const p4H = fh * gridZoom + rulerTop;
    const showVal = Boolean(options.showValue);
    const p5W = showVal ? fw * zoom : 0;
    const p5H = showVal ? fh * zoom : 0;

    const rowH = Math.max(p1H, p2H, p3H, p4H, p5H) + labelH;
    const totalW = pad * 2 + p1W + p2W + p3W + p4W + gap * 3 + (showVal ? gap + p5W : 0);
    const totalH = pad * 2 + headerH + rowH + (swatchBarH > 0 ? gap + swatchBarH : 0);

    const sc = new SheetCanvas(totalW, totalH, theme.bg);
    const title = options.title ?? `${fw}X${fh}${canvas.tile ? " TILE" : ""}`;
    sc.drawText(pad, pad, title, theme.text, 2);

    let x = pad;
    const yBase = pad + headerH;

    // Panel 1: 1X（タイル時は 1X 単体と 1X 3x3 を縦に並べて実ゲーム画面の密度感を確認できる）
    sc.drawText(x, yBase, canvas.tile ? "1X / 3X3" : "1X", theme.subText, 1);
    if (canvas.tile && fw * 3 <= 96 && fh * 3 <= 96) {
      const p1x = x + Math.floor((p1W - fw) / 2);
      const p1y = yBase + labelH + 4;
      sc.fillChecker(p1x, p1y, fw, fh, Math.max(2, Math.floor(fw / 4)), theme.checkerA, theme.checkerB);
      sc.blitScaled(buf, p1x, p1y, 1);
      sc.strokeRect(p1x - 1, p1y - 1, fw + 2, fh + 2, theme.border);
      const t1x = x + Math.floor((p1W - fw * 3) / 2);
      const t1y = p1y + fh + 10;
      if (t1x >= pad && t1y + fh * 3 <= yBase + rowH) {
        for (let ty = 0; ty < 3; ty++) {
          for (let tx = 0; tx < 3; tx++) {
            sc.blitScaled(buf, t1x + tx * fw, t1y + ty * fh, 1);
          }
        }
        sc.strokeRect(t1x - 1, t1y - 1, fw * 3 + 2, fh * 3 + 2, theme.border);
      }
    } else {
      const p1x = x + Math.floor((p1W - fw) / 2);
      const p1y = yBase + labelH + Math.floor((rowH - labelH - fh) / 2);
      sc.fillChecker(p1x, p1y, fw, fh, Math.max(2, Math.floor(fw / 4)), theme.checkerA, theme.checkerB);
      sc.blitScaled(buf, p1x, p1y, 1);
      sc.strokeRect(p1x - 1, p1y - 1, fw + 2, fh + 2, theme.border);
    }
    x += p1W + gap;

    // Panel 2: Nx zoom
    sc.drawText(x, yBase, `${zoom}X`, theme.subText, 1);
    const p2y = yBase + labelH;
    sc.fillChecker(x, p2y, p2W, p2H, Math.max(4, zoom), theme.checkerA, theme.checkerB);
    sc.blitScaled(buf, x, p2y, zoom);
    if (options.showAnchor) sc.drawAnchorCross(x, p2y, canvas.anchor[0], canvas.anchor[1], zoom, theme.anchor);
    sc.strokeRect(x - 1, p2y - 1, p2W + 2, p2H + 2, theme.border);
    x += p2W + gap;

    // Panel 3: 3x3 TILE or SILHOUETTE
    if (canvas.tile) {
      sc.drawText(x, yBase, `3X3 TILE (${tileZoom}X)`, theme.subText, 1);
      const p3y = yBase + labelH;
      sc.fillChecker(x, p3y, p3W, p3H, Math.max(4, tileZoom), theme.checkerA, theme.checkerB);
      for (let ty = 0; ty < 3; ty++) {
        for (let tx = 0; tx < 3; tx++) {
          sc.blitScaled(buf, x + tx * fw * tileZoom, p3y + ty * fh * tileZoom, tileZoom);
        }
      }
      sc.strokeRect(x - 1, p3y - 1, p3W + 2, p3H + 2, theme.border);
    } else {
      sc.drawText(x, yBase, "SILHOUETTE", theme.subText, 1);
      const p3y = yBase + labelH;
      sc.fillRect(x, p3y, p3W, p3H, theme.panelBg);
      sc.blitScaled(buf, x, p3y, zoom, theme.silhouette);
      sc.strokeRect(x - 1, p3y - 1, p3W + 2, p3H + 2, theme.border);
    }
    x += p3W + gap;

    // Panel 4: GRID with coordinate rulers
    sc.drawText(x + rulerLeft, yBase, `GRID (${gridZoom}X)`, theme.subText, 1);
    const gx = x + rulerLeft;
    const gy = yBase + labelH + rulerTop;
    sc.fillChecker(gx, gy, fw * gridZoom, fh * gridZoom, Math.max(4, gridZoom), theme.checkerA, theme.checkerB);
    sc.blitScaled(buf, gx, gy, gridZoom);
    sc.drawGridOverlay(gx, gy, fw, fh, gridZoom, theme);
    sc.strokeRect(gx - 1, gy - 1, fw * gridZoom + 2, fh * gridZoom + 2, theme.border);

    if (showVal) {
      const vx = x + p4W + gap;
      const vy = yBase + labelH;
      sc.drawText(vx, yBase, "VALUE (GRAY)", theme.subText, 1);
      sc.fillChecker(vx, vy, p5W, p5H, Math.max(4, zoom), theme.checkerA, theme.checkerB);
      sc.blitValueScaled(buf, vx, vy, zoom);
      sc.strokeRect(vx - 1, vy - 1, p5W + 2, p5H + 2, theme.border);
    }

    if (swatchBarH > 0) {
      drawSwatchBar(sc, pad, totalH - pad - swatchBarH, totalW - pad * 2, colors, theme);
    }
    return { width: sc.width, height: sc.height, rgba: sc.rgba };
  }

  // 複数フレーム（アニメーション）レイアウト
  const cols = Math.min(count, 8);
  const rows = Math.ceil(count / cols);
  const zoom = chooseZoom(fw, fh, 128, 6);
  const cellW = fw * zoom;
  const cellH = fh * zoom;
  const cellGap = 6;
  const stripW = cols * cellW + (cols - 1) * cellGap;
  const stripH = rows * cellH + (rows - 1) * cellGap;

  const gridFrameIdx = Math.max(0, Math.min(count - 1, options.gridFrame ?? 0));
  const gridZoom = chooseZoom(fw, fh, 168, 8);
  const rulerLeft = 16;
  const rulerTop = 10;
  const gridW = fw * gridZoom + rulerLeft;
  const gridH = fh * gridZoom + rulerTop;
  const oneXStripW = count * (fw + 2);
  const tileZoom = chooseZoom(fw * 3, fh * 3, 144, 4);
  const tileW = canvas.tile ? fw * 3 * tileZoom : 0;
  const tileH = canvas.tile ? fh * 3 * tileZoom : 0;
  const showVal = Boolean(options.showValue);
  const valW = showVal ? fw * zoom : 0;
  const valH = showVal ? fh * zoom : 0;

  const bottomW =
    gridW +
    gap +
    Math.max(oneXStripW, 80) +
    (canvas.tile ? gap + tileW : 0) +
    (showVal ? gap + valW : 0);
  const bottomH = Math.max(gridH, fh + 16, tileH, valH) + labelH;

  const totalW = pad * 2 + Math.max(stripW, bottomW);
  const totalH =
    pad * 2 +
    headerH +
    (labelH + stripH) +
    gap +
    (labelH + stripH) +
    gap +
    bottomH +
    (swatchBarH > 0 ? gap + swatchBarH : 0);

  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  const title = options.title ?? `${fw}X${fh} ${count}F ${canvas.fps}FPS${canvas.loop ? " LOOP" : ""}`;
  sc.drawText(pad, pad, title, theme.text, 2);

  // Row 1: 全フレーム拡大
  let y = pad + headerH;
  sc.drawText(pad, y, `FRAMES (${zoom}X)`, theme.subText, 1);
  y += labelH;
  for (let i = 0; i < count; i++) {
    const cx = pad + (i % cols) * (cellW + cellGap);
    const cy = y + Math.floor(i / cols) * (cellH + cellGap);
    sc.fillChecker(cx, cy, cellW, cellH, Math.max(4, zoom), theme.checkerA, theme.checkerB);
    sc.blitScaled(frames[i]!, cx, cy, zoom);
    if (options.showAnchor) sc.drawAnchorCross(cx, cy, canvas.anchor[0], canvas.anchor[1], zoom, theme.anchor);
    sc.fillRect(cx + 1, cy + 1, String(i).length * 4 + 3, 7, theme.bg);
    sc.drawText(cx + 2, cy + 2, String(i), theme.text, 1);
    sc.strokeRect(cx - 1, cy - 1, cellW + 2, cellH + 2, theme.border);
  }
  y += stripH + gap;

  // Row 2: タイル時は全フレームの 3x3 シームレス敷き詰め（大型タイルは 1/2 オフセット継ぎ目検査）、非タイル時は全フレームシルエット
  if (canvas.tile) {
    const fits3x3 = fw * 3 <= cellW && fh * 3 <= cellH;
    if (fits3x3) {
      const miniTileZoom = Math.max(1, Math.floor(Math.min(cellW / (fw * 3), cellH / (fh * 3))));
      const miniW = fw * 3 * miniTileZoom;
      const miniH = fh * 3 * miniTileZoom;
      sc.drawText(pad, y, `3X3 TILE PER FRAME (${miniTileZoom}X)`, theme.subText, 1);
      y += labelH;
      for (let i = 0; i < count; i++) {
        const cx = pad + (i % cols) * (cellW + cellGap);
        const cy = y + Math.floor(i / cols) * (cellH + cellGap);
        sc.fillRect(cx, cy, cellW, cellH, theme.panelBg);
        const ox = cx + Math.floor((cellW - miniW) / 2);
        const oy = cy + Math.floor((cellH - miniH) / 2);
        for (let ty = 0; ty < 3; ty++) {
          for (let tx = 0; tx < 3; tx++) {
            sc.blitScaled(frames[i]!, ox + tx * fw * miniTileZoom, oy + ty * fh * miniTileZoom, miniTileZoom);
          }
        }
        sc.fillRect(cx + 1, cy + 1, String(i).length * 4 + 3, 7, theme.bg);
        sc.drawText(cx + 2, cy + 2, String(i), theme.text, 1);
        sc.strokeRect(cx - 1, cy - 1, cellW + 2, cellH + 2, theme.border);
      }
    } else {
      sc.drawText(pad, y, `SEAM CHECK HALF-WRAP (${zoom}X)`, theme.subText, 1);
      y += labelH;
      const halfX = Math.floor(fw / 2);
      for (let i = 0; i < count; i++) {
        const cx = pad + (i % cols) * (cellW + cellGap);
        const cy = y + Math.floor(i / cols) * (cellH + cellGap);
        sc.fillRect(cx, cy, cellW, cellH, theme.panelBg);
        const src = frames[i]!;
        for (let sy = 0; sy < fh; sy++) {
          for (let sx = 0; sx < fw; sx++) {
            const wx = (sx + halfX) % fw;
            const sp = (sy * fw + wx) * 4;
            const a = src.rgba[sp + 3]!;
            if (a === 0) continue;
            sc.fillRect(cx + sx * zoom, cy + sy * zoom, zoom, zoom, [src.rgba[sp]!, src.rgba[sp + 1]!, src.rgba[sp + 2]!, a]);
          }
        }
        sc.fillRect(cx + 1, cy + 1, String(i).length * 4 + 3, 7, theme.bg);
        sc.drawText(cx + 2, cy + 2, String(i), theme.text, 1);
        sc.strokeRect(cx - 1, cy - 1, cellW + 2, cellH + 2, theme.border);
      }
    }
  } else {
    sc.drawText(pad, y, "SILHOUETTE", theme.subText, 1);
    y += labelH;
    for (let i = 0; i < count; i++) {
      const cx = pad + (i % cols) * (cellW + cellGap);
      const cy = y + Math.floor(i / cols) * (cellH + cellGap);
      sc.fillRect(cx, cy, cellW, cellH, theme.panelBg);
      sc.blitScaled(frames[i]!, cx, cy, zoom, theme.silhouette);
      sc.drawText(cx + 2, cy + 2, String(i), theme.subText, 1);
      sc.strokeRect(cx - 1, cy - 1, cellW + 2, cellH + 2, theme.border);
    }
  }
  y += stripH + gap;

  // Row 3: GRID (指定フレーム) + 1X ストリップ (+ タイル時は 3x3)
  let bx = pad;
  sc.drawText(bx + rulerLeft, y, `GRID F${gridFrameIdx} (${gridZoom}X)`, theme.subText, 1);
  const gx = bx + rulerLeft;
  const gy = y + labelH + rulerTop;
  sc.fillChecker(gx, gy, fw * gridZoom, fh * gridZoom, Math.max(4, gridZoom), theme.checkerA, theme.checkerB);
  sc.blitScaled(frames[gridFrameIdx]!, gx, gy, gridZoom);
  sc.drawGridOverlay(gx, gy, fw, fh, gridZoom, theme);
  sc.strokeRect(gx - 1, gy - 1, fw * gridZoom + 2, fh * gridZoom + 2, theme.border);
  bx += gridW + gap;

  sc.drawText(bx, y, "1X STRIP", theme.subText, 1);
  for (let i = 0; i < count; i++) {
    const ox = bx + i * (fw + 2);
    const oy = y + labelH + rulerTop;
    sc.fillChecker(ox, oy, fw, fh, Math.max(2, Math.floor(fw / 4)), theme.checkerA, theme.checkerB);
    sc.blitScaled(frames[i]!, ox, oy, 1);
  }
  bx += Math.max(oneXStripW, 80) + gap;

  if (canvas.tile) {
    sc.drawText(bx, y, `3X3 TILE F${gridFrameIdx}`, theme.subText, 1);
    const ty0 = y + labelH + rulerTop;
    sc.fillChecker(bx, ty0, tileW, tileH, Math.max(4, tileZoom), theme.checkerA, theme.checkerB);
    for (let ty = 0; ty < 3; ty++) {
      for (let tx = 0; tx < 3; tx++) {
        sc.blitScaled(frames[gridFrameIdx]!, bx + tx * fw * tileZoom, ty0 + ty * fh * tileZoom, tileZoom);
      }
    }
    sc.strokeRect(bx - 1, ty0 - 1, tileW + 2, tileH + 2, theme.border);
    bx += tileW + gap;
  }

  if (showVal) {
    sc.drawText(bx, y, `VALUE F${gridFrameIdx}`, theme.subText, 1);
    const vy0 = y + labelH + rulerTop;
    sc.fillChecker(bx, vy0, valW, valH, Math.max(4, zoom), theme.checkerA, theme.checkerB);
    sc.blitValueScaled(frames[gridFrameIdx]!, bx, vy0, zoom);
    sc.strokeRect(bx - 1, vy0 - 1, valW + 2, valH + 2, theme.border);
  }

  if (swatchBarH > 0) {
    drawSwatchBar(sc, pad, totalH - pad - swatchBarH, totalW - pad * 2, colors, theme);
  }
  return { width: sc.width, height: sc.height, rgba: sc.rgba };
}

function drawSwatchBar(
  sc: SheetCanvas,
  x: number,
  y: number,
  maxWidth: number,
  colorsHex: readonly string[],
  theme: ThemePalette,
): void {
  sc.drawText(x, y, `PALETTE (${colorsHex.length})`, theme.subText, 1);
  const sw = 12;
  const sh = 12;
  const sy = y + 8;
  let sx = x;
  for (const hex of colorsHex) {
    if (sx + sw > x + maxWidth) break;
    const c = parseHexColor(hex);
    if (c) {
      sc.fillRect(sx, sy, sw, sh, [c[0], c[1], c[2], 255]);
      sc.strokeRect(sx, sy, sw, sh, theme.border);
    }
    sx += sw + 3;
  }
}

export interface DiffResult {
  changedFrames: number;
  changedPixels: number;
  totalPixels: number;
  sheet: { width: number; height: number; rgba: Uint8Array };
}

/** 2 つの描画結果（BEFORE / AFTER）と差分ヒートマップを並べた比較シートを作る。 */
export function buildDiffSheet(
  before: readonly PixelBuffer[],
  after: readonly PixelBuffer[],
  title = "DIFF",
): DiffResult {
  const theme = THEMES.dark;
  const count = Math.max(before.length, after.length);
  const fw = Math.max(before[0]?.width ?? 1, after[0]?.width ?? 1);
  const fh = Math.max(before[0]?.height ?? 1, after[0]?.height ?? 1);
  const zoom = chooseZoom(fw, fh, 120, 6);
  const cellW = fw * zoom;
  const cellH = fh * zoom;
  const pad = 12;
  const gap = 8;
  const headerH = 22;
  const labelH = 12;

  const rowW = count * cellW + Math.max(0, count - 1) * gap;
  const totalW = pad * 2 + Math.max(rowW, 180);
  const totalH = pad * 2 + headerH + (labelH + cellH) * 3 + gap * 2;
  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  sc.drawText(pad, pad, title, theme.text, 2);

  let changedFrames = 0;
  let changedPixels = 0;
  const totalPixels = count * fw * fh;

  const yBefore = pad + headerH;
  const yAfter = yBefore + labelH + cellH + gap;
  const yDiff = yAfter + labelH + cellH + gap;
  sc.drawText(pad, yBefore, "BEFORE", theme.subText, 1);
  sc.drawText(pad, yAfter, "AFTER", theme.subText, 1);
  sc.drawText(pad, yDiff, "DIFF HEATMAP", theme.subText, 1);

  for (let i = 0; i < count; i++) {
    const cx = pad + i * (cellW + gap);
    const bf = before[i];
    const af = after[i];
    sc.fillChecker(cx, yBefore + labelH, cellW, cellH, Math.max(4, zoom), theme.checkerA, theme.checkerB);
    if (bf) sc.blitScaled(bf, cx, yBefore + labelH, zoom);
    sc.strokeRect(cx - 1, yBefore + labelH - 1, cellW + 2, cellH + 2, theme.border);

    sc.fillChecker(cx, yAfter + labelH, cellW, cellH, Math.max(4, zoom), theme.checkerA, theme.checkerB);
    if (af) sc.blitScaled(af, cx, yAfter + labelH, zoom);
    sc.strokeRect(cx - 1, yAfter + labelH - 1, cellW + 2, cellH + 2, theme.border);

    sc.fillRect(cx, yDiff + labelH, cellW, cellH, theme.panelBg);
    let frameChanged = false;
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        const bp = bf && x < bf.width && y < bf.height ? (y * bf.width + x) * 4 : -1;
        const ap = af && x < af.width && y < af.height ? (y * af.width + x) * 4 : -1;
        const br = bp >= 0 ? bf!.rgba[bp]! : 0;
        const bg = bp >= 0 ? bf!.rgba[bp + 1]! : 0;
        const bb = bp >= 0 ? bf!.rgba[bp + 2]! : 0;
        const ba = bp >= 0 ? bf!.rgba[bp + 3]! : 0;
        const ar = ap >= 0 ? af!.rgba[ap]! : 0;
        const ag = ap >= 0 ? af!.rgba[ap + 1]! : 0;
        const ab = ap >= 0 ? af!.rgba[ap + 2]! : 0;
        const aa = ap >= 0 ? af!.rgba[ap + 3]! : 0;
        const delta = Math.abs(br - ar) + Math.abs(bg - ag) + Math.abs(bb - ab) + Math.abs(ba - aa);
        if (delta > 0) {
          frameChanged = true;
          changedPixels++;
          const hot = Math.min(255, 110 + Math.round(delta * 0.45));
          const col: Rgba = ba === 0 && aa > 0 ? [80, 235, 140, 255] : ba > 0 && aa === 0 ? [255, 70, 95, 255] : [255, hot, 55, 255];
          sc.fillRect(cx + x * zoom, yDiff + labelH + y * zoom, zoom, zoom, col);
        } else if (aa > 0) {
          sc.fillRect(cx + x * zoom, yDiff + labelH + y * zoom, zoom, zoom, [46, 52, 66, 255]);
        }
      }
    }
    if (frameChanged) changedFrames++;
    sc.strokeRect(cx - 1, yDiff + labelH - 1, cellW + 2, cellH + 2, theme.border);
  }

  return { changedFrames, changedPixels, totalPixels, sheet: { width: sc.width, height: sc.height, rgba: sc.rgba } };
}

export interface ComparisonRowEntry {
  label: string;
  frames: readonly PixelBuffer[];
}

/**
 * 複数クリップ・複数バリアント・--sweep 比較用の多段確認シートを生成する（Phase 3）。
 */
export function buildComparisonSheet(
  rows: readonly ComparisonRowEntry[],
  themeMode: SheetTheme,
  title: string,
): { width: number; height: number; rgba: Uint8Array } {
  const theme = THEMES[themeMode];
  const firstFrame = rows[0]?.frames[0];
  if (!firstFrame) return { width: 64, height: 32, rgba: new Uint8Array(64 * 32 * 4) };

  const fw = firstFrame.width;
  const fh = firstFrame.height;
  const maxFrames = Math.max(...rows.map((r) => Math.min(8, r.frames.length)));
  const zoom = chooseZoom(fw, fh, maxFrames > 1 ? 112 : Math.max(200, Math.min(384, fw * 2)), 6);
  const cellW = fw * zoom;
  const cellH = fh * zoom;
  const pad = 12;
  const headerH = 22;
  const labelH = 11;
  const cellGap = 6;
  const rowGap = 12;

  const contentW = Math.max(
    title.length * 8,
    ...rows.map((r) => Math.max(r.label.length * 4, Math.min(8, r.frames.length) * (cellW + cellGap) - cellGap)),
  );
  const totalW = pad * 2 + contentW;
  const totalH = pad * 2 + headerH + rows.length * (labelH + cellH) + Math.max(0, rows.length - 1) * rowGap;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  sc.drawText(pad, pad, title.toUpperCase(), theme.text, 2);

  let y = pad + headerH;
  for (const row of rows) {
    sc.drawText(pad, y, row.label.toUpperCase(), theme.subText, 1);
    y += labelH;
    const shown = Math.min(8, row.frames.length);
    for (let i = 0; i < shown; i++) {
      const cx = pad + i * (cellW + cellGap);
      sc.fillChecker(cx, y, cellW, cellH, Math.max(4, zoom), theme.checkerA, theme.checkerB);
      sc.blitScaled(row.frames[i]!, cx, y, zoom);
      if (shown > 1) {
        sc.fillRect(cx + 1, y + 1, String(i).length * 4 + 3, 7, theme.bg);
        sc.drawText(cx + 2, y + 2, String(i), theme.text, 1);
      }
      sc.strokeRect(cx - 1, y - 1, cellW + 2, cellH + 2, theme.border);
    }
    y += cellH + rowGap;
  }

  return { width: sc.width, height: sc.height, rgba: sc.rgba };
}

/** Albedo と 2D 法線マップ（*.normal.png）を並べて確認するシートを生成する（Phase 3）。 */
export function buildNormalPreviewSheet(
  albedo: readonly PixelBuffer[],
  normals: readonly PixelBuffer[],
  themeMode: SheetTheme,
  title: string,
): { width: number; height: number; rgba: Uint8Array } {
  return buildComparisonSheet(
    [
      { label: "ALBEDO", frames: albedo },
      { label: "NORMAL MAP (+X RIGHT, +Y UP, +Z OUT)", frames: normals },
    ],
    themeMode,
    title,
  );
}

/** HD-2D マルチチャンネル（ALBEDO / NORMAL / EMISSIVE / SPECULAR）一覧確認シートを生成する（Phase 9）。 */
export function buildChannelsPreviewSheet(
  albedo: readonly PixelBuffer[],
  channels: {
    normal?: readonly PixelBuffer[];
    emissive?: readonly PixelBuffer[];
    specular?: readonly PixelBuffer[];
  },
  themeMode: SheetTheme,
  title: string,
): { width: number; height: number; rgba: Uint8Array } {
  const rows: ComparisonRowEntry[] = [{ label: "ALBEDO", frames: albedo }];
  if (channels.normal) rows.push({ label: "NORMAL (+X R, +Y U, +Z OUT)", frames: channels.normal });
  if (channels.emissive) rows.push({ label: "EMISSIVE (BLOOM MASK)", frames: channels.emissive });
  if (channels.specular) rows.push({ label: "SPECULAR (GLOSS MAP)", frames: channels.specular });
  return buildComparisonSheet(rows, themeMode, title);
}

/** ソケット位置・角度およびヒットボックス／やられ判定を重ねて確認するシートを生成する（Phase 9）。 */
export function buildSocketsOverlaySheet(
  frames: readonly PixelBuffer[],
  socketsData: RenderedSocketsData,
  themeMode: SheetTheme,
  title: string,
): { width: number; height: number; rgba: Uint8Array } {
  const theme = THEMES[themeMode];
  const count = Math.min(frames.length, 8);
  const fw = frames[0]!.width;
  const fh = frames[0]!.height;
  const zoom = chooseZoom(fw, fh, count > 1 ? 140 : 220, 8);
  const cellW = fw * zoom;
  const cellH = fh * zoom;
  const pad = 12;
  const headerH = 22;
  const legendH = 14;
  const gap = 8;

  const contentW = Math.max(320, count * cellW + Math.max(0, count - 1) * gap);
  const totalW = pad * 2 + contentW;
  const totalH = pad * 2 + headerH + legendH + cellH;
  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  sc.drawText(pad, pad, title.toUpperCase(), theme.text, 2);
  sc.drawText(pad, pad + headerH, "RED:HITBOX  CYAN:HURTBOX  YEL:COLLIDER  GRN:SOCKET", theme.subText, 1);

  const y0 = pad + headerH + legendH;
  const colHit: Rgba = [255, 72, 92, 235];
  const colHurt: Rgba = [66, 224, 245, 235];
  const colCol: Rgba = [255, 212, 72, 235];
  const colSock: Rgba = [96, 245, 136, 255];

  for (let i = 0; i < count; i++) {
    const cx = pad + i * (cellW + gap);
    sc.fillChecker(cx, y0, cellW, cellH, Math.max(4, zoom), theme.checkerA, theme.checkerB);
    sc.blitScaled(frames[i]!, cx, y0, zoom);

    const fd = socketsData.frames[i];
    if (fd) {
      for (const hb of Object.values(fd.hitboxes)) {
        if (!hb.rect) continue;
        const [rx, ry, rw, rh] = hb.rect;
        const c = hb.kind === "hitbox" ? colHit : hb.kind === "hurtbox" ? colHurt : colCol;
        const bx = cx + rx * zoom;
        const by = y0 + ry * zoom;
        const bw = rw * zoom;
        const bh = rh * zoom;
        sc.fillRect(bx, by, bw, bh, [c[0], c[1], c[2], 42]);
        sc.strokeRect(bx, by, bw, bh, c);
      }

      for (const sock of Object.values(fd.sockets)) {
        const sx = cx + Math.round((sock.x + 0.5) * zoom);
        const sy = y0 + Math.round((sock.y + 0.5) * zoom);
        const arm = Math.max(3, Math.round(zoom * 0.7));
        sc.fillRect(sx - arm, sy, arm * 2 + 1, 1, colSock);
        sc.fillRect(sx, sy - arm, 1, arm * 2 + 1, colSock);
        sc.fillRect(sx - 1, sy - 1, 3, 3, [255, 255, 255, 255]);
        if (Math.abs(sock.angle) > 0.1) {
          const rad = (sock.angle * Math.PI) / 180;
          const tipLen = Math.max(5, Math.round(zoom * 1.4));
          const tx = Math.round(sx + Math.cos(rad) * tipLen);
          const ty = Math.round(sy + Math.sin(rad) * tipLen);
          sc.fillRect(tx - 1, ty - 1, 3, 3, colCol);
        }
      }
    }

    sc.fillRect(cx + 1, y0 + 1, String(i).length * 4 + 3, 7, theme.bg);
    sc.drawText(cx + 2, y0 + 2, String(i), theme.text, 1);
    sc.strokeRect(cx - 1, y0 - 1, cellW + 2, cellH + 2, theme.border);
  }

  return { width: sc.width, height: sc.height, rgba: sc.rgba };
}

/** 色覚多様性（P 型 / D 型 / T 型 / 明度グレースケール）確認シートを生成する（Phase 11 `--check-a11y`）。 */
export function buildA11ySheet(
  frames: readonly PixelBuffer[],
  themeMode: SheetTheme,
  title: string,
): { sheet: { width: number; height: number; rgba: Uint8Array }; summary: A11yContrastSummary } {
  const summary = analyzeA11yContrast(frames);
  const sample = frames[0]!;
  const panels: Array<{ label: string; buf: PixelBuffer }> = [
    { label: "ORIGINAL", buf: sample },
    { label: "VALUE (LUMA)", buf: simulateVision(sample, "grayscale") },
    { label: "DEUTERANOPIA (D)", buf: simulateVision(sample, "deuteranopia") },
    { label: "PROTANOPIA (P)", buf: simulateVision(sample, "protanopia") },
    { label: "TRITANOPIA (T)", buf: simulateVision(sample, "tritanopia") },
  ];

  const theme = THEMES[themeMode];
  const fw = sample.width;
  const fh = sample.height;
  const zoom = chooseZoom(fw, fh, 132, 6);
  const cellW = fw * zoom;
  const cellH = fh * zoom;
  const pad = 12;
  const gap = 8;
  const headerH = 22;
  const subH = 14;
  const labelH = 10;

  const rowW = panels.length * cellW + (panels.length - 1) * gap;
  const totalW = pad * 2 + Math.max(rowW, 380);
  const totalH = pad * 2 + headerH + subH + labelH + cellH;
  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  sc.drawText(pad, pad, title.toUpperCase(), theme.text, 2);
  sc.drawText(
    pad,
    pad + headerH,
    `CONTRAST ${summary.wcagContrastRatio}:1  LUMA:${summary.lumaRange}  D-CONF:${summary.deutanConfusions}  P-CONF:${summary.protanConfusions}  [${summary.verdict}]`,
    theme.subText,
    1,
  );

  const yLabel = pad + headerH + subH;
  const yImg = yLabel + labelH;
  for (let i = 0; i < panels.length; i++) {
    const p = panels[i]!;
    const cx = pad + i * (cellW + gap);
    sc.drawText(cx, yLabel, p.label, theme.subText, 1);
    sc.fillChecker(cx, yImg, cellW, cellH, Math.max(4, zoom), theme.checkerA, theme.checkerB);
    sc.blitScaled(p.buf, cx, yImg, zoom);
    sc.strokeRect(cx - 1, yImg - 1, cellW + 2, cellH + 2, theme.border);
  }

  return { sheet: { width: sc.width, height: sc.height, rgba: sc.rgba }, summary };
}

function downsampleChannelBuffer(src: PixelBuffer, div: number): PixelBuffer {
  if (div <= 1) return src;
  const w = Math.max(1, Math.floor(src.width / div));
  const h = Math.max(1, Math.floor(src.height / div));
  const out = new PixelBuffer(w, h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(src.height - 1, y * div);
    for (let x = 0; x < w; x++) {
      const sx = Math.min(src.width - 1, x * div);
      const sp = (sy * src.width + sx) * 4;
      const dp = (y * w + x) * 4;
      out.rgba[dp] = src.rgba[sp]!;
      out.rgba[dp + 1] = src.rgba[sp + 1]!;
      out.rgba[dp + 2] = src.rgba[sp + 2]!;
      out.rgba[dp + 3] = src.rgba[sp + 3]!;
    }
  }
  return out;
}

/**
 * Phase 40: HD-2D 4ch 並置確認シート（ALBEDO / NORMAL / EMISSIVE / SPECULAR ＋ 簡易 2D 点光源ライティング合成プレビュー）
 * および 4ch 定量監査結果を生成する。
 */
export function buildHd2dChannelsContactSheet(
  albedo: PixelBuffer,
  channels: {
    readonly normal: PixelBuffer;
    readonly emissive: PixelBuffer;
    readonly specular: PixelBuffer;
  },
  title: string,
  themeMode: SheetTheme = "dark",
  precomputedAudit?: Hd2dChannelAudit,
): { sheet: { width: number; height: number; rgba: Uint8Array }; audit: Hd2dChannelAudit } {
  const audit = precomputedAudit ?? analyzeHd2dChannels(albedo, channels.normal, channels.emissive, channels.specular);
  const theme = THEMES[themeMode];
  const isLight = themeMode === "light";
  const accentOk: Rgba = isLight ? [20, 128, 78, 255] : [72, 214, 148, 255];
  const accentWarn: Rgba = isLight ? [178, 108, 14, 255] : [245, 180, 65, 255];
  const accentCyan: Rgba = isLight ? [16, 114, 168, 255] : [72, 232, 255, 255];

  const maxPanelW = 320;
  const maxPanelH = 240;
  const div = Math.max(1, Math.ceil(albedo.width / maxPanelW), Math.ceil(albedo.height / maxPanelH));
  const dsAlbedo = downsampleChannelBuffer(albedo, div);
  const dsNormal = downsampleChannelBuffer(channels.normal, div);
  const dsEmissive = downsampleChannelBuffer(channels.emissive, div);
  const dsSpecular = downsampleChannelBuffer(channels.specular, div);
  const litPreview = renderHd2dLitPreview(dsAlbedo, dsNormal, dsEmissive, dsSpecular);

  const zoom =
    div > 1
      ? 1
      : Math.max(1, Math.min(4, Math.floor(Math.min(maxPanelW / Math.max(1, dsAlbedo.width), maxPanelH / Math.max(1, dsAlbedo.height)))));
  // 枠線 1px がチャンネル外周画素を上書きしないよう 1px ガター（+2px）を確保する
  const cellW = Math.max(158, dsAlbedo.width * zoom + 2);
  const cellH = Math.max(94, dsAlbedo.height * zoom + 2);
  const scaleTag = div > 1 ? `1/${div}X` : `${zoom}X`;

  const panels: ReadonlyArray<{ label: string; buf: PixelBuffer; darkBg?: boolean }> = [
    { label: `1. ALBEDO (${scaleTag})`, buf: dsAlbedo },
    { label: `2. NORMAL (VAR:${Math.round(audit.normalVarianceRatio * 100)}%)`, buf: dsNormal },
    { label: `3. EMISSIVE (GLOW:${Math.round(audit.emissiveRatio * 100)}%)`, buf: dsEmissive, darkBg: true },
    { label: `4. SPECULAR (HI:${Math.round(audit.specularBoostedRatio * 100)}%)`, buf: dsSpecular, darkBg: true },
    { label: "5. LIT PREVIEW (2D POINT LIGHT + BLOOM)", buf: litPreview, darkBg: true },
  ];

  const cols = 3;
  const rows = 2;
  const pad = 14;
  const gap = 12;
  const headerH = 38;
  const labelH = 12;
  const contentW = Math.max(520, cols * cellW + (cols - 1) * gap);
  const contentH = rows * (labelH + cellH) + (rows - 1) * gap;
  const totalW = pad * 2 + contentW;
  const totalH = pad * 2 + headerH + contentH;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  const cleanTitle = title.toUpperCase().replace(/[^A-Z0-9 _.:/+\-#()!?$]/g, " ").trim().slice(0, 28);
  sc.drawText(pad, pad, `${cleanTitle}  HD-2D 4CH`, theme.text, 2);
  const statusOk = audit.warnings.length === 0;
  const badgeCol = statusOk ? accentOk : accentWarn;
  const badgeText = statusOk ? "4CH OK" : `WARN:${audit.warnings.length}`;
  const badgeW = badgeText.length * 4 + 12;
  sc.fillRect(totalW - pad - badgeW, pad, badgeW, 13, theme.panelBg);
  sc.strokeRect(totalW - pad - badgeW, pad, badgeW, 13, badgeCol);
  sc.drawText(totalW - pad - badgeW + 6, pad + 4, badgeText, badgeCol, 1);

  sc.drawText(
    pad,
    pad + 18,
    `${albedo.width}X${albedo.height}PX  EMISSIVE:${Math.round(audit.emissiveRatio * 100)}%  SPEC>32:${Math.round(audit.specularBoostedRatio * 100)}%  NORM-VAR:${Math.round(audit.normalVarianceRatio * 100)}%`,
    theme.subText,
    1,
  );

  const bodyY = pad + headerH;
  for (let i = 0; i < panels.length; i++) {
    const p = panels[i]!;
    const col = i % cols;
    const row = Math.floor(i / cols);
    const px = pad + col * (cellW + gap);
    const py = bodyY + row * (labelH + cellH + gap);
    sc.drawText(px, py, p.label, i === 4 ? accentCyan : theme.subText, 1);
    const boxY = py + labelH;
    const innerW = cellW - 2;
    const innerH = cellH - 2;
    if (p.darkBg) {
      sc.fillRect(px + 1, boxY + 1, innerW, innerH, [12, 14, 20, 255]);
    } else {
      sc.fillChecker(px + 1, boxY + 1, innerW, innerH, 8, theme.checkerA, theme.checkerB);
    }
    const ox = px + 1 + Math.floor((innerW - p.buf.width * zoom) / 2);
    const oy = boxY + 1 + Math.floor((innerH - p.buf.height * zoom) / 2);
    sc.blitScaled(p.buf, ox, oy, zoom);
    sc.strokeRect(px, boxY, cellW, cellH, i === 2 && !statusOk ? accentWarn : theme.border);
  }

  // 右下 6 枠目: チャンネル診断サマリカード
  const infoX = pad + 2 * (cellW + gap);
  const infoY = bodyY + (labelH + cellH + gap);
  sc.drawText(infoX, infoY, "6. 4CH AUDIT", statusOk ? accentOk : accentWarn, 1);
  const infoBoxY = infoY + labelH;
  sc.fillRect(infoX, infoBoxY, cellW, cellH, theme.panelBg);
  sc.strokeRect(infoX, infoBoxY, cellW, cellH, statusOk ? accentOk : accentWarn);
  sc.drawText(infoX + 8, infoBoxY + 8, `SURFACE PX: ${audit.surfacePixels}`, theme.text, 1);
  sc.drawText(infoX + 8, infoBoxY + 20, `EMISSIVE  : ${audit.emissivePixels} (${Math.round(audit.emissiveRatio * 100)}%)`, audit.emissiveRatio >= 0.65 ? accentWarn : theme.subText, 1);
  sc.drawText(infoX + 8, infoBoxY + 32, `EM LEAK   : ${audit.emissiveAlphaLeakPixels}`, audit.emissiveAlphaLeakPixels > 0 ? accentWarn : theme.subText, 1);
  sc.drawText(infoX + 8, infoBoxY + 44, `NORM VAR  : ${Math.round(audit.normalVarianceRatio * 100)}%`, theme.subText, 1);
  sc.drawText(infoX + 8, infoBoxY + 56, `SPEC BOOST: ${Math.round(audit.specularBoostedRatio * 100)}%`, theme.subText, 1);
  sc.drawText(infoX + 8, infoBoxY + 72, statusOk ? "STATUS: PASS" : `STATUS: ${audit.warnings.map((w) => w.code).join(",")}`.slice(0, 32), statusOk ? accentOk : accentWarn, 1);

  return { sheet: { width: sc.width, height: sc.height, rgba: sc.rgba }, audit };
}
