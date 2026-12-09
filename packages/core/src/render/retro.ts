// Phase 13: 実機レトロハード制約バリデータ（GB / NES / SNES / GBA）＆
// 4 方向反転対称（none / flipX / flipY / flipXY）VRAM タイル最適化エンジン。
// 純粋 TS・外部依存ゼロ・完全決定的。

import { PixelBuffer } from "./buffer";

export type RetroHardwareId = "gb" | "nes" | "snes" | "gba";

export interface RetroHardwareProfile {
  readonly id: RetroHardwareId;
  readonly label: string;
  readonly tileSize: number;
  /** 1 タイル（8×8）あたりの最大不透明色数（透明除く）。GB/NES は 3 色＋透明 = 4。 */
  readonly maxOpaqueColorsPerTile: number;
  /** 属性ブロックサイズ（NES は 16×16 = 2×2 タイルで同一サブパレットを共有）。 */
  readonly attrBlockPx: number;
  /** 画面全体での推奨サブパレット数上限。 */
  readonly maxSubPalettes: number;
  /** 画面全体での推奨最大色数（GB は 4 階調）。 */
  readonly maxGlobalColors: number;
  /** VRAM タイル上限（ユニークタイル数）。 */
  readonly maxVramTiles: number;
}

export const RETRO_HARDWARE_PROFILES: Readonly<Record<RetroHardwareId, RetroHardwareProfile>> = {
  gb: {
    id: "gb",
    label: "Game Boy (DMG)",
    tileSize: 8,
    maxOpaqueColorsPerTile: 4, // BG は 4 階調、スプライトは 3 色＋透明
    attrBlockPx: 8,
    maxSubPalettes: 1,
    maxGlobalColors: 4,
    maxVramTiles: 384,
  },
  nes: {
    id: "nes",
    label: "NES / Famicom (2bpp)",
    tileSize: 8,
    maxOpaqueColorsPerTile: 3, // 3 色＋透明（または共通背景色 1＋3 色）
    attrBlockPx: 16,
    maxSubPalettes: 4,
    maxGlobalColors: 13,
    maxVramTiles: 256,
  },
  snes: {
    id: "snes",
    label: "SNES / Super Famicom (4bpp)",
    tileSize: 8,
    maxOpaqueColorsPerTile: 15, // 15 色＋透明
    attrBlockPx: 8,
    maxSubPalettes: 8,
    maxGlobalColors: 128,
    maxVramTiles: 1024,
  },
  gba: {
    id: "gba",
    label: "Game Boy Advance (4bpp)",
    tileSize: 8,
    maxOpaqueColorsPerTile: 15,
    attrBlockPx: 8,
    maxSubPalettes: 16,
    maxGlobalColors: 256,
    maxVramTiles: 1024,
  },
};

export const VALID_RETRO_HARDWARES: readonly RetroHardwareId[] = ["gb", "nes", "snes", "gba"] as const;

export function isRetroHardwareId(v: unknown): v is RetroHardwareId {
  return typeof v === "string" && (VALID_RETRO_HARDWARES as readonly string[]).includes(v);
}

export interface VramTileMapEntry {
  readonly col: number;
  readonly row: number;
  readonly tile: number;
  readonly flipX: boolean;
  readonly flipY: boolean;
}

export interface VramOptimizeOptions {
  readonly cellSize?: number;
  readonly allowFlipX?: boolean;
  readonly allowFlipY?: boolean;
  readonly atlasCols?: number;
}

export interface VramOptimizeResult {
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;
  readonly totalCells: number;
  readonly uniqueCount: number;
  readonly savedCount: number;
  readonly savedPercent: number;
  readonly flipMatches: number;
  readonly tiles: readonly PixelBuffer[];
  readonly map: readonly VramTileMapEntry[];
  readonly atlas: PixelBuffer;
  readonly reconstructed: PixelBuffer;
  readonly reconstructionErrors: number;
}

function extractCell(src: PixelBuffer, ox: number, oy: number, cell: number): PixelBuffer {
  const out = new PixelBuffer(cell, cell);
  for (let y = 0; y < cell; y++) {
    const sy = oy + y;
    if (sy >= src.height) continue;
    for (let x = 0; x < cell; x++) {
      const sx = ox + x;
      if (sx >= src.width) continue;
      const sp = (sy * src.width + sx) * 4;
      const dp = (y * cell + x) * 4;
      out.rgba[dp] = src.rgba[sp]!;
      out.rgba[dp + 1] = src.rgba[sp + 1]!;
      out.rgba[dp + 2] = src.rgba[sp + 2]!;
      out.rgba[dp + 3] = src.rgba[sp + 3]!;
    }
  }
  return out;
}

function tileKey(buf: PixelBuffer, flipX: boolean, flipY: boolean): string {
  const w = buf.width;
  const h = buf.height;
  // バイナリ文字列キー（0 衝突・決定的）
  let key = "";
  for (let y = 0; y < h; y++) {
    const sy = flipY ? h - 1 - y : y;
    for (let x = 0; x < w; x++) {
      const sx = flipX ? w - 1 - x : x;
      const p = (sy * w + sx) * 4;
      const a = buf.rgba[p + 3]!;
      if (a === 0) {
        key += "00000000";
      } else {
        const v = ((buf.rgba[p]! << 24) | (buf.rgba[p + 1]! << 16) | (buf.rgba[p + 2]! << 8) | a) >>> 0;
        key += v.toString(16).padStart(8, "0");
      }
    }
  }
  return key;
}

/**
 * 任意の PixelBuffer を `cellSize × cellSize`（既定 8×8）タイルへ分割し、
 * 左右・上下反転対称込みで重複排除した最小 VRAM タイルシートとタイルマップを決定的に構築する。
 */
export function optimizeVramTiles(src: PixelBuffer, opts: VramOptimizeOptions = {}): VramOptimizeResult {
  const cellSize = Math.max(4, Math.min(32, Math.round(opts.cellSize ?? 8)));
  const allowFlipX = opts.allowFlipX ?? true;
  const allowFlipY = opts.allowFlipY ?? true;

  const cols = Math.max(1, Math.ceil(src.width / cellSize));
  const rows = Math.max(1, Math.ceil(src.height / cellSize));
  const totalCells = cols * rows;

  const tiles: PixelBuffer[] = [];
  const keyToTileIndex = new Map<string, number>();
  const map: VramTileMapEntry[] = [];
  let flipMatches = 0;

  const orientations: Array<{ fx: boolean; fy: boolean }> = [{ fx: false, fy: false }];
  if (allowFlipX) orientations.push({ fx: true, fy: false });
  if (allowFlipY) orientations.push({ fx: false, fy: true });
  if (allowFlipX && allowFlipY) orientations.push({ fx: true, fy: true });

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cellBuf = extractCell(src, c * cellSize, r * cellSize, cellSize);

      let matchedIdx = -1;
      let matchedFx = false;
      let matchedFy = false;

      for (const ori of orientations) {
        const k = tileKey(cellBuf, ori.fx, ori.fy);
        const hit = keyToTileIndex.get(k);
        if (hit !== undefined) {
          matchedIdx = hit;
          matchedFx = ori.fx;
          matchedFy = ori.fy;
          break;
        }
      }

      if (matchedIdx >= 0) {
        if (matchedFx || matchedFy) flipMatches++;
        map.push({ col: c, row: r, tile: matchedIdx, flipX: matchedFx, flipY: matchedFy });
      } else {
        const idx = tiles.length;
        tiles.push(cellBuf);
        keyToTileIndex.set(tileKey(cellBuf, false, false), idx);
        map.push({ col: c, row: r, tile: idx, flipX: false, flipY: false });
      }
    }
  }

  // ユニーク VRAM タイルアトラス構築
  const atlasCols = opts.atlasCols ?? Math.min(16, Math.max(1, Math.ceil(Math.sqrt(tiles.length))));
  const atlasRows = Math.max(1, Math.ceil(tiles.length / atlasCols));
  const atlas = new PixelBuffer(atlasCols * cellSize, atlasRows * cellSize);
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i]!;
    const ax = (i % atlasCols) * cellSize;
    const ay = Math.floor(i / atlasCols) * cellSize;
    for (let y = 0; y < cellSize; y++) {
      for (let x = 0; x < cellSize; x++) {
        const sp = (y * cellSize + x) * 4;
        const dp = ((ay + y) * atlas.width + (ax + x)) * 4;
        atlas.rgba[dp] = t.rgba[sp]!;
        atlas.rgba[dp + 1] = t.rgba[sp + 1]!;
        atlas.rgba[dp + 2] = t.rgba[sp + 2]!;
        atlas.rgba[dp + 3] = t.rgba[sp + 3]!;
      }
    }
  }

  // タイルマップから完全復元して 0 ピクセル誤差を自己検証する
  const reconstructed = new PixelBuffer(src.width, src.height);
  for (const entry of map) {
    const t = tiles[entry.tile]!;
    const dx0 = entry.col * cellSize;
    const dy0 = entry.row * cellSize;
    for (let y = 0; y < cellSize; y++) {
      const ty = dy0 + y;
      if (ty >= src.height) continue;
      const sy = entry.flipY ? cellSize - 1 - y : y;
      for (let x = 0; x < cellSize; x++) {
        const tx = dx0 + x;
        if (tx >= src.width) continue;
        const sx = entry.flipX ? cellSize - 1 - x : x;
        const sp = (sy * cellSize + sx) * 4;
        const dp = (ty * src.width + tx) * 4;
        reconstructed.rgba[dp] = t.rgba[sp]!;
        reconstructed.rgba[dp + 1] = t.rgba[sp + 1]!;
        reconstructed.rgba[dp + 2] = t.rgba[sp + 2]!;
        reconstructed.rgba[dp + 3] = t.rgba[sp + 3]!;
      }
    }
  }

  let reconstructionErrors = 0;
  for (let i = 0; i < src.rgba.length; i += 4) {
    const a1 = src.rgba[i + 3]!;
    const a2 = reconstructed.rgba[i + 3]!;
    if (a1 === 0 && a2 === 0) continue;
    if (
      a1 !== a2 ||
      src.rgba[i]! !== reconstructed.rgba[i]! ||
      src.rgba[i + 1]! !== reconstructed.rgba[i + 1]! ||
      src.rgba[i + 2]! !== reconstructed.rgba[i + 2]!
    ) {
      reconstructionErrors++;
    }
  }

  const savedCount = totalCells - tiles.length;
  const savedPercent = totalCells > 0 ? Math.round((savedCount / totalCells) * 1000) / 10 : 0;

  return {
    cellSize,
    cols,
    rows,
    totalCells,
    uniqueCount: tiles.length,
    savedCount,
    savedPercent,
    flipMatches,
    tiles,
    map,
    atlas,
    reconstructed,
    reconstructionErrors,
  };
}

export interface RetroViolation {
  readonly kind: "TILE_COLOR_LIMIT" | "ATTR_BLOCK_COLOR_LIMIT" | "GLOBAL_COLOR_LIMIT" | "VRAM_TILE_LIMIT";
  readonly tx?: number;
  readonly ty?: number;
  readonly blockSize?: number;
  readonly actual: number;
  readonly limit: number;
  readonly message: string;
}

export interface RetroValidationReport {
  readonly ok: boolean;
  readonly hardware: RetroHardwareId;
  readonly profile: RetroHardwareProfile;
  readonly width: number;
  readonly height: number;
  readonly globalColors: number;
  readonly maxColorsInAnyTile: number;
  readonly uniqueVramTiles: number;
  readonly violatingTileCount: number;
  readonly violations: readonly RetroViolation[];
}

function countOpaqueColorsInRect(buf: PixelBuffer, x0: number, y0: number, rw: number, rh: number): Set<number> {
  const s = new Set<number>();
  const x1 = Math.min(buf.width, x0 + rw);
  const y1 = Math.min(buf.height, y0 + rh);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = (y * buf.width + x) * 4;
      if (buf.rgba[p + 3]! < 16) continue;
      s.add((buf.rgba[p]! << 16) | (buf.rgba[p + 1]! << 8) | buf.rgba[p + 2]!);
    }
  }
  return s;
}

/**
 * 実機レトロハード（GB / NES / SNES / GBA）の 8×8 セル色数・属性ブロック・総色数・VRAM タイル上限を検証する。
 */
export function validateRetroHardware(buf: PixelBuffer, hardware: RetroHardwareId): RetroValidationReport {
  const profile = RETRO_HARDWARE_PROFILES[hardware];
  const violations: RetroViolation[] = [];
  const ts = profile.tileSize;
  const cols = Math.ceil(buf.width / ts);
  const rows = Math.ceil(buf.height / ts);

  const globalSet = countOpaqueColorsInRect(buf, 0, 0, buf.width, buf.height);
  if (globalSet.size > profile.maxGlobalColors) {
    violations.push({
      kind: "GLOBAL_COLOR_LIMIT",
      actual: globalSet.size,
      limit: profile.maxGlobalColors,
      message: `総色数 ${globalSet.size} 色が ${profile.label} の上限（${profile.maxGlobalColors} 色）を超えています。`,
    });
  }

  let maxColorsInAnyTile = 0;
  let violatingTileCount = 0;
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      const colors = countOpaqueColorsInRect(buf, tx * ts, ty * ts, ts, ts);
      if (colors.size > maxColorsInAnyTile) maxColorsInAnyTile = colors.size;
      if (colors.size > profile.maxOpaqueColorsPerTile) {
        violatingTileCount++;
        violations.push({
          kind: "TILE_COLOR_LIMIT",
          tx,
          ty,
          blockSize: ts,
          actual: colors.size,
          limit: profile.maxOpaqueColorsPerTile,
          message: `セル (${tx},${ty}) が ${colors.size} 色使用（${profile.label} の 8x8 上限は ${profile.maxOpaqueColorsPerTile} 色）。`,
        });
      }
    }
  }

  // NES の 16x16 BG 属性ブロック検査（1 ブロック内で共通背景色＋3 色 = 最大 4 色）
  if (profile.attrBlockPx > ts) {
    const ab = profile.attrBlockPx;
    const bCols = Math.ceil(buf.width / ab);
    const bRows = Math.ceil(buf.height / ab);
    const blockLimit = profile.maxOpaqueColorsPerTile + 1;
    for (let by = 0; by < bRows; by++) {
      for (let bx = 0; bx < bCols; bx++) {
        const colors = countOpaqueColorsInRect(buf, bx * ab, by * ab, ab, ab);
        if (colors.size > blockLimit) {
          violations.push({
            kind: "ATTR_BLOCK_COLOR_LIMIT",
            tx: bx,
            ty: by,
            blockSize: ab,
            actual: colors.size,
            limit: blockLimit,
            message: `16x16 属性ブロック (${bx},${by}) が ${colors.size} 色使用（上限 ${blockLimit} 色）。`,
          });
        }
      }
    }
  }

  const vram = optimizeVramTiles(buf, { cellSize: ts, allowFlipX: true, allowFlipY: true });
  if (vram.uniqueCount > profile.maxVramTiles) {
    violations.push({
      kind: "VRAM_TILE_LIMIT",
      actual: vram.uniqueCount,
      limit: profile.maxVramTiles,
      message: `ユニーク VRAM タイル数 ${vram.uniqueCount} が ${profile.label} の上限（${profile.maxVramTiles}）を超えています。`,
    });
  }

  return {
    ok: violations.length === 0,
    hardware,
    profile,
    width: buf.width,
    height: buf.height,
    globalColors: globalSet.size,
    maxColorsInAnyTile,
    uniqueVramTiles: vram.uniqueCount,
    violatingTileCount,
    violations,
  };
}
