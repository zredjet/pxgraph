// Phase 16: レトロ実機 ROM バイナリ＆携帯機書き出しエンジン（`pxgraph export-rom`）。
// NES (.chr/.pal), Game Boy (.2bpp/.pal), SNES (.4bpp/.pal BGR555), GBA (.4bpp/.pal BGR555),
// PICO-8 (.p8 カートリッジ), Playdate 1-bit (.1bit.bin/.playdate.h) を純粋 CPU・0 バイト決定性で生成し、
// 書き出した実バイナリ自身から逆デコードしたハードウェア再現バッファ（decoded）を返却して完全検証する。

import { oklabDeltaE } from "../graph/color";
import type { Rgba } from "../graph/types";
import { PixelBuffer } from "./buffer";

export type RomTarget = "nes" | "gb" | "snes" | "gba" | "pico8" | "playdate";

export const VALID_ROM_TARGETS: readonly RomTarget[] = [
  "nes",
  "gb",
  "snes",
  "gba",
  "pico8",
  "playdate",
] as const;

export function isRomTarget(v: string): v is RomTarget {
  return (VALID_ROM_TARGETS as readonly string[]).includes(v);
}

export interface RomExportOptions {
  target: RomTarget;
  name?: string;
  /** 同一 8x8 タイルを重複排除するか（既定 true、SNES/GBA は左右上下反転も検出）。 */
  dedupe?: boolean;
  /** Playdate 1-bit 変換時のディザ方式（既定 "bayer4"）。 */
  dither?: "bayer4" | "threshold";
}

export interface RomExportFile {
  suffix: string;
  data: Uint8Array | string;
}

export interface RomExportResult {
  target: RomTarget;
  name: string;
  width: number;
  height: number;
  tilesX: number;
  tilesY: number;
  totalTiles: number;
  uniqueTiles: number;
  bytesTotal: number;
  paletteColors: readonly Rgba[];
  files: readonly RomExportFile[];
  decoded: PixelBuffer;
  summary: string;
}

// 公式 2C02 NES マスターパレット（代表 64 色 sRGB、0x0F = 黒）
const NES_MASTER_PALETTE: readonly Rgba[] = [
  [84, 84, 84, 255], [0, 30, 116, 255], [8, 16, 144, 255], [48, 0, 136, 255],
  [68, 0, 100, 255], [92, 0, 48, 255], [84, 4, 0, 255], [60, 24, 0, 255],
  [32, 42, 0, 255], [8, 58, 0, 255], [0, 64, 0, 255], [0, 60, 0, 255],
  [0, 50, 60, 255], [0, 0, 0, 255], [0, 0, 0, 255], [0, 0, 0, 255],
  [152, 150, 152, 255], [8, 76, 196, 255], [48, 50, 236, 255], [92, 30, 228, 255],
  [136, 20, 176, 255], [160, 20, 100, 255], [152, 34, 32, 255], [120, 60, 0, 255],
  [84, 90, 0, 255], [40, 114, 0, 255], [8, 124, 0, 255], [0, 118, 40, 255],
  [0, 102, 120, 255], [0, 0, 0, 255], [0, 0, 0, 255], [0, 0, 0, 255],
  [236, 238, 236, 255], [76, 154, 236, 255], [120, 124, 236, 255], [176, 98, 236, 255],
  [228, 84, 236, 255], [236, 88, 180, 255], [236, 106, 100, 255], [212, 136, 32, 255],
  [160, 170, 0, 255], [116, 196, 0, 255], [76, 208, 32, 255], [56, 204, 108, 255],
  [56, 180, 204, 255], [60, 60, 60, 255], [0, 0, 0, 255], [0, 0, 0, 255],
  [236, 238, 236, 255], [168, 204, 236, 255], [188, 188, 236, 255], [212, 178, 236, 255],
  [236, 174, 236, 255], [236, 174, 212, 255], [236, 180, 176, 255], [228, 196, 144, 255],
  [204, 210, 120, 255], [180, 222, 120, 255], [168, 226, 144, 255], [152, 226, 180, 255],
  [160, 214, 228, 255], [160, 162, 160, 255], [0, 0, 0, 255], [0, 0, 0, 255],
];

// 初代 Game Boy DMG 4 階調 LCD パレット（index 0 = 最明/透過背景, 3 = 最暗）
const GB_DMG_PALETTE: readonly Rgba[] = [
  [224, 248, 208, 255],
  [136, 192, 112, 255],
  [52, 104, 86, 255],
  [8, 24, 32, 255],
];

// 公式 PICO-8 16 色パレット（index 0 = 透過黒）
const PICO8_PALETTE: readonly Rgba[] = [
  [0, 0, 0, 255],
  [29, 43, 83, 255],
  [126, 37, 83, 255],
  [0, 135, 81, 255],
  [171, 82, 54, 255],
  [95, 87, 79, 255],
  [194, 195, 199, 255],
  [255, 241, 232, 255],
  [255, 0, 77, 255],
  [255, 163, 0, 255],
  [255, 236, 39, 255],
  [0, 228, 54, 255],
  [41, 173, 255, 255],
  [131, 118, 156, 255],
  [255, 119, 168, 255],
  [255, 204, 170, 255],
];

// Playdate 反射型 1-bit LCD 再現色（実機 Sharp Memory LCD の明紙/暗インク）
const PLAYDATE_LIGHT: Rgba = [177, 175, 168, 255];
const PLAYDATE_DARK: Rgba = [49, 47, 40, 255];

const BAYER_4X4: readonly (readonly number[])[] = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

function relLum(r: number, g: number, b: number): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function nearestIndex(c: Rgba, palette: readonly Rgba[], startIdx = 0): number {
  let best = startIdx;
  let bestDe = Infinity;
  for (let i = startIdx; i < palette.length; i++) {
    const de = oklabDeltaE(c, palette[i]!);
    if (de < bestDe) {
      bestDe = de;
      best = i;
    }
  }
  return best;
}

/** 15-bit BGR555 へ量子化し、Little-Endian 2 バイト表現と復元 RGBA を返す。 */
function quantizeBgr555(c: Rgba): { u16: number; rgba: Rgba } {
  const r5 = Math.min(31, Math.round((c[0] * 31) / 255));
  const g5 = Math.min(31, Math.round((c[1] * 31) / 255));
  const b5 = Math.min(31, Math.round((c[2] * 31) / 255));
  const u16 = (b5 << 10) | (g5 << 5) | r5;
  const rgba: Rgba = [
    Math.round((r5 * 255) / 31),
    Math.round((g5 * 255) / 31),
    Math.round((b5 * 255) / 31),
    255,
  ];
  return { u16, rgba };
}

function decodeBgr555(u16: number): Rgba {
  const r5 = u16 & 31;
  const g5 = (u16 >> 5) & 31;
  const b5 = (u16 >> 10) & 31;
  return [Math.round((r5 * 255) / 31), Math.round((g5 * 255) / 31), Math.round((b5 * 255) / 31), 255];
}

/** 画像の不透明画素から最大 maxColors 色を代表抽出（色数超過時は OKLab 距離貪欲選択）。 */
function extractRepresentativePalette(buf: PixelBuffer, maxOpaqueColors: number): Rgba[] {
  const freq = new Map<string, { rgba: Rgba; count: number }>();
  for (let i = 0; i < buf.rgba.length; i += 4) {
    if (buf.rgba[i + 3]! < 128) continue;
    const r = buf.rgba[i]!;
    const g = buf.rgba[i + 1]!;
    const b = buf.rgba[i + 2]!;
    const key = `${r},${g},${b}`;
    const ex = freq.get(key);
    if (ex) ex.count++;
    else freq.set(key, { rgba: [r, g, b, 255], count: 1 });
  }
  const sorted = [...freq.values()].sort(
    (a, b) => b.count - a.count || relLum(a.rgba[0], a.rgba[1], a.rgba[2]) - relLum(b.rgba[0], b.rgba[1], b.rgba[2]),
  );
  if (sorted.length <= maxOpaqueColors) {
    return sorted.map((s) => s.rgba).sort((a, b) => relLum(a[0], a[1], a[2]) - relLum(b[0], b[1], b[2]));
  }
  // 最頻色を核にして、面積重み×既存選択からの最小 ΔE が最大の色を順次選ぶ（Farthest-Point 決定的量子化）
  const picked: Rgba[] = [sorted[0]!.rgba];
  while (picked.length < maxOpaqueColors) {
    let bestCand = sorted[0]!.rgba;
    let bestScore = -1;
    for (const s of sorted) {
      let minDe = Infinity;
      for (const p of picked) {
        const de = oklabDeltaE(s.rgba, p);
        if (de < minDe) minDe = de;
      }
      const sc = minDe * (1 + Math.log1p(s.count) * 0.25);
      if (sc > bestScore) {
        bestScore = sc;
        bestCand = s.rgba;
      }
    }
    picked.push(bestCand);
  }
  return picked.sort((a, b) => relLum(a[0], a[1], a[2]) - relLum(b[0], b[1], b[2]));
}

function tileKey(indices: Uint8Array, flipX: boolean, flipY: boolean): string {
  let out = "";
  for (let y = 0; y < 8; y++) {
    const sy = flipY ? 7 - y : y;
    for (let x = 0; x < 8; x++) {
      const sx = flipX ? 7 - x : x;
      out += indices[sy * 8 + sx]!.toString(16);
    }
  }
  return out;
}

function encodeTile2bppPlanar(idx: Uint8Array): Uint8Array {
  // NES CHR: 8 bytes plane 0 + 8 bytes plane 1 (16 bytes)
  const out = new Uint8Array(16);
  for (let y = 0; y < 8; y++) {
    let p0 = 0;
    let p1 = 0;
    for (let x = 0; x < 8; x++) {
      const v = idx[y * 8 + x]! & 3;
      const bit = 7 - x;
      if (v & 1) p0 |= 1 << bit;
      if (v & 2) p1 |= 1 << bit;
    }
    out[y] = p0;
    out[8 + y] = p1;
  }
  return out;
}

function decodeTile2bppPlanar(bytes: Uint8Array, offset: number): Uint8Array {
  const out = new Uint8Array(64);
  for (let y = 0; y < 8; y++) {
    const p0 = bytes[offset + y]!;
    const p1 = bytes[offset + 8 + y]!;
    for (let x = 0; x < 8; x++) {
      const bit = 7 - x;
      out[y * 8 + x] = ((p0 >> bit) & 1) | (((p1 >> bit) & 1) << 1);
    }
  }
  return out;
}

function encodeTile2bppInterleaved(idx: Uint8Array): Uint8Array {
  // Game Boy 2bpp: per row [loByte, hiByte] (16 bytes)
  const out = new Uint8Array(16);
  for (let y = 0; y < 8; y++) {
    let p0 = 0;
    let p1 = 0;
    for (let x = 0; x < 8; x++) {
      const v = idx[y * 8 + x]! & 3;
      const bit = 7 - x;
      if (v & 1) p0 |= 1 << bit;
      if (v & 2) p1 |= 1 << bit;
    }
    out[y * 2] = p0;
    out[y * 2 + 1] = p1;
  }
  return out;
}

function decodeTile2bppInterleaved(bytes: Uint8Array, offset: number): Uint8Array {
  const out = new Uint8Array(64);
  for (let y = 0; y < 8; y++) {
    const p0 = bytes[offset + y * 2]!;
    const p1 = bytes[offset + y * 2 + 1]!;
    for (let x = 0; x < 8; x++) {
      const bit = 7 - x;
      out[y * 8 + x] = ((p0 >> bit) & 1) | (((p1 >> bit) & 1) << 1);
    }
  }
  return out;
}

function encodeTile4bppPlanarSnes(idx: Uint8Array): Uint8Array {
  // SNES 4bpp: 16 bytes (planes 0,1 interleaved) + 16 bytes (planes 2,3 interleaved) = 32 bytes
  const out = new Uint8Array(32);
  for (let y = 0; y < 8; y++) {
    let p0 = 0;
    let p1 = 0;
    let p2 = 0;
    let p3 = 0;
    for (let x = 0; x < 8; x++) {
      const v = idx[y * 8 + x]! & 15;
      const bit = 7 - x;
      if (v & 1) p0 |= 1 << bit;
      if (v & 2) p1 |= 1 << bit;
      if (v & 4) p2 |= 1 << bit;
      if (v & 8) p3 |= 1 << bit;
    }
    out[y * 2] = p0;
    out[y * 2 + 1] = p1;
    out[16 + y * 2] = p2;
    out[16 + y * 2 + 1] = p3;
  }
  return out;
}

function decodeTile4bppPlanarSnes(bytes: Uint8Array, offset: number): Uint8Array {
  const out = new Uint8Array(64);
  for (let y = 0; y < 8; y++) {
    const p0 = bytes[offset + y * 2]!;
    const p1 = bytes[offset + y * 2 + 1]!;
    const p2 = bytes[offset + 16 + y * 2]!;
    const p3 = bytes[offset + 16 + y * 2 + 1]!;
    for (let x = 0; x < 8; x++) {
      const bit = 7 - x;
      out[y * 8 + x] =
        ((p0 >> bit) & 1) |
        (((p1 >> bit) & 1) << 1) |
        (((p2 >> bit) & 1) << 2) |
        (((p3 >> bit) & 1) << 3);
    }
  }
  return out;
}

function encodeTile4bppLinearGba(idx: Uint8Array): Uint8Array {
  // GBA 4bpp linear: 2 pixels/byte (low nibble = even x, high nibble = odd x), 32 bytes/tile
  const out = new Uint8Array(32);
  for (let i = 0; i < 64; i += 2) {
    out[i >> 1] = (idx[i]! & 15) | ((idx[i + 1]! & 15) << 4);
  }
  return out;
}

function decodeTile4bppLinearGba(bytes: Uint8Array, offset: number): Uint8Array {
  const out = new Uint8Array(64);
  for (let i = 0; i < 32; i++) {
    const b = bytes[offset + i]!;
    out[i * 2] = b & 15;
    out[i * 2 + 1] = (b >> 4) & 15;
  }
  return out;
}

function exportTiledRom(
  buf: PixelBuffer,
  target: "nes" | "gb" | "snes" | "gba",
  name: string,
  dedupe: boolean,
): RomExportResult {
  const tilesX = Math.max(1, Math.ceil(buf.width / 8));
  const tilesY = Math.max(1, Math.ceil(buf.height / 8));
  const paddedW = tilesX * 8;
  const paddedH = tilesY * 8;
  const totalTiles = tilesX * tilesY;
  const is4bpp = target === "snes" || target === "gba";
  const allowFlip = is4bpp;
  const tileBytesLen = is4bpp ? 32 : 16;

  // 1. ハードウェアパレット構築（index 0 = 透過）
  let hwPalette: Rgba[] = [];
  let palBytes: Uint8Array;

  if (target === "nes") {
    const rep = extractRepresentativePalette(buf, 3);
    const nesIds: number[] = [0x0f]; // index 0: transparent backdrop
    hwPalette = [[0, 0, 0, 0]];
    for (let i = 0; i < 3; i++) {
      const c = rep[i];
      if (!c) {
        nesIds.push(0x0f);
        hwPalette.push(NES_MASTER_PALETTE[0x0f]!);
      } else {
        const nid = nearestIndex(c, NES_MASTER_PALETTE);
        nesIds.push(nid);
        hwPalette.push(NES_MASTER_PALETTE[nid]!);
      }
    }
    palBytes = new Uint8Array(nesIds);
  } else if (target === "gb") {
    hwPalette = [[0, 0, 0, 0], GB_DMG_PALETTE[1]!, GB_DMG_PALETTE[2]!, GB_DMG_PALETTE[3]!];
    // DMG OBP0 レジスタ互換 4 値バイト列
    palBytes = new Uint8Array([0, 1, 2, 3]);
  } else {
    // SNES / GBA: 16 色 BGR555 パレット（index 0 = 透過）
    const rep = extractRepresentativePalette(buf, 15);
    palBytes = new Uint8Array(32);
    hwPalette = [[0, 0, 0, 0]];
    for (let i = 0; i < 15; i++) {
      const c = rep[i] ?? ([0, 0, 0, 255] as Rgba);
      const q = quantizeBgr555(c);
      palBytes[(i + 1) * 2] = q.u16 & 0xff;
      palBytes[(i + 1) * 2 + 1] = (q.u16 >> 8) & 0xff;
      hwPalette.push(decodeBgr555(q.u16));
    }
  }

  // 2. 8x8 タイル単位で量子化＆重複排除＋実バイナリエンコード
  const uniqueTileChunks: Uint8Array[] = [];
  const seenKeys = new Map<string, number>();
  const mapEntries: Array<{ tileId: number; flipX: boolean; flipY: boolean }> = [];

  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const tileIdx = new Uint8Array(64);
      for (let py = 0; py < 8; py++) {
        const sy = ty * 8 + py;
        for (let px = 0; px < 8; px++) {
          const sx = tx * 8 + px;
          if (sx >= buf.width || sy >= buf.height) {
            tileIdx[py * 8 + px] = 0;
            continue;
          }
          const p = (sy * buf.width + sx) * 4;
          const a = buf.rgba[p + 3]!;
          if (a < 128) {
            tileIdx[py * 8 + px] = 0;
            continue;
          }
          const c: Rgba = [buf.rgba[p]!, buf.rgba[p + 1]!, buf.rgba[p + 2]!, 255];
          if (target === "gb") {
            const lum = relLum(c[0], c[1], c[2]);
            tileIdx[py * 8 + px] = lum >= 0.62 ? 1 : lum >= 0.32 ? 2 : 3;
          } else {
            tileIdx[py * 8 + px] = nearestIndex(c, hwPalette, 1);
          }
        }
      }

      let foundId = -1;
      let foundFx = false;
      let foundFy = false;
      if (dedupe) {
        const candidates: readonly [boolean, boolean][] = allowFlip
          ? [
              [false, false],
              [true, false],
              [false, true],
              [true, true],
            ]
          : [[false, false]];
        for (const [fx, fy] of candidates) {
          const k = tileKey(tileIdx, fx, fy);
          const hit = seenKeys.get(k);
          if (hit !== undefined) {
            foundId = hit;
            foundFx = fx;
            foundFy = fy;
            break;
          }
        }
      }

      if (foundId === -1) {
        foundId = uniqueTileChunks.length;
        const encoded =
          target === "nes"
            ? encodeTile2bppPlanar(tileIdx)
            : target === "gb"
              ? encodeTile2bppInterleaved(tileIdx)
              : target === "snes"
                ? encodeTile4bppPlanarSnes(tileIdx)
                : encodeTile4bppLinearGba(tileIdx);
        uniqueTileChunks.push(encoded);
        if (dedupe) seenKeys.set(tileKey(tileIdx, false, false), foundId);
      }
      mapEntries.push({ tileId: foundId, flipX: foundFx, flipY: foundFy });
    }
  }

  const chrBytes = new Uint8Array(uniqueTileChunks.length * tileBytesLen);
  for (let i = 0; i < uniqueTileChunks.length; i++) {
    chrBytes.set(uniqueTileChunks[i]!, i * tileBytesLen);
  }

  // タイルマップバイナリ（NES/GB: 1B/cell, SNES/GBA: 2B LE 16-bit エントリ＋H/V反転ビット）
  const mapBytes = new Uint8Array(is4bpp ? totalTiles * 2 : totalTiles);
  for (let i = 0; i < mapEntries.length; i++) {
    const e = mapEntries[i]!;
    if (target === "snes") {
      // SNES BG map entry: vhopppcc cccccccc (bit 14 = H-flip, bit 15 = V-flip)
      const u16 = (e.tileId & 0x3ff) | (e.flipX ? 0x4000 : 0) | (e.flipY ? 0x8000 : 0);
      mapBytes[i * 2] = u16 & 0xff;
      mapBytes[i * 2 + 1] = (u16 >> 8) & 0xff;
    } else if (target === "gba") {
      // GBA Screenblock entry: bit 10 = H-flip, bit 11 = V-flip
      const u16 = (e.tileId & 0x3ff) | (e.flipX ? 0x0400 : 0) | (e.flipY ? 0x0800 : 0);
      mapBytes[i * 2] = u16 & 0xff;
      mapBytes[i * 2 + 1] = (u16 >> 8) & 0xff;
    } else {
      mapBytes[i] = e.tileId & 0xff;
    }
  }

  // 3. 実バイナリからハードウェア逆デコードして検証用プレビューバッファを生成
  const decoded = new PixelBuffer(buf.width, buf.height);
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const mIdx = ty * tilesX + tx;
      let tileId = 0;
      let flipX = false;
      let flipY = false;
      if (target === "snes") {
        const u16 = mapBytes[mIdx * 2]! | (mapBytes[mIdx * 2 + 1]! << 8);
        tileId = u16 & 0x3ff;
        flipX = (u16 & 0x4000) !== 0;
        flipY = (u16 & 0x8000) !== 0;
      } else if (target === "gba") {
        const u16 = mapBytes[mIdx * 2]! | (mapBytes[mIdx * 2 + 1]! << 8);
        tileId = u16 & 0x3ff;
        flipX = (u16 & 0x0400) !== 0;
        flipY = (u16 & 0x0800) !== 0;
      } else {
        tileId = mapBytes[mIdx]!;
      }

      const rawIdx =
        target === "nes"
          ? decodeTile2bppPlanar(chrBytes, tileId * 16)
          : target === "gb"
            ? decodeTile2bppInterleaved(chrBytes, tileId * 16)
            : target === "snes"
              ? decodeTile4bppPlanarSnes(chrBytes, tileId * 32)
              : decodeTile4bppLinearGba(chrBytes, tileId * 32);

      for (let py = 0; py < 8; py++) {
        const dy = ty * 8 + py;
        if (dy >= buf.height) continue;
        const sy = flipY ? 7 - py : py;
        for (let px = 0; px < 8; px++) {
          const dx = tx * 8 + px;
          if (dx >= buf.width) continue;
          const sx = flipX ? 7 - px : px;
          const ci = rawIdx[sy * 8 + sx]!;
          if (ci === 0) continue;
          let col: Rgba;
          if (target === "nes") {
            col = NES_MASTER_PALETTE[palBytes[ci]!]!;
          } else if (target === "gb") {
            col = GB_DMG_PALETTE[ci]!;
          } else {
            const u16 = palBytes[ci * 2]! | (palBytes[ci * 2 + 1]! << 8);
            col = decodeBgr555(u16);
          }
          decoded.setPixel(dx, dy, col, 0, 128, 1, false);
        }
      }
    }
  }

  const tileExt = target === "nes" ? ".chr" : target === "gb" ? ".2bpp" : ".4bpp";
  const files: RomExportFile[] = [
    { suffix: tileExt, data: chrBytes },
    { suffix: ".pal", data: palBytes },
    { suffix: ".map.bin", data: mapBytes },
  ];

  const bytesTotal = chrBytes.length + palBytes.length + mapBytes.length;
  return {
    target,
    name,
    width: paddedW,
    height: paddedH,
    tilesX,
    tilesY,
    totalTiles,
    uniqueTiles: uniqueTileChunks.length,
    bytesTotal,
    paletteColors: hwPalette.slice(1),
    files,
    decoded,
    summary: `${target.toUpperCase()} ${uniqueTileChunks.length}/${totalTiles} tiles (${chrBytes.length}B ${tileExt} + ${palBytes.length}B .pal + ${mapBytes.length}B .map.bin)`,
  };
}

function exportPico8Cart(buf: PixelBuffer, name: string): RomExportResult {
  const sheetW = 128;
  const sheetH = 128;
  const copyW = Math.min(sheetW, buf.width);
  const copyH = Math.min(sheetH, buf.height);
  const grid = new Uint8Array(sheetW * sheetH);

  for (let y = 0; y < copyH; y++) {
    for (let x = 0; x < copyW; x++) {
      const p = (y * buf.width + x) * 4;
      if (buf.rgba[p + 3]! < 128) {
        grid[y * sheetW + x] = 0;
        continue;
      }
      const c: Rgba = [buf.rgba[p]!, buf.rgba[p + 1]!, buf.rgba[p + 2]!, 255];
      // 透明色 index 0 (#000000) を避けて 1..15 へ量子化
      grid[y * sheetW + x] = nearestIndex(c, PICO8_PALETTE, 1);
    }
  }

  const gfxLines: string[] = [];
  for (let y = 0; y < sheetH; y++) {
    let row = "";
    for (let x = 0; x < sheetW; x++) {
      row += grid[y * sheetW + x]!.toString(16);
    }
    gfxLines.push(row);
  }

  const safeTitle = name.replace(/[^a-zA-Z0-9_-]/g, "_");
  const cartText = [
    "pico-8 cartridge // http://www.pico-8.com",
    "version 42",
    "__lua__",
    `-- ${safeTitle} exported by pxgraph`,
    "function _draw()",
    " cls(1)",
    ` sspr(0,0,${copyW},${copyH},${Math.max(0, Math.floor((128 - copyW * 2) / 2))},${Math.max(0, Math.floor((128 - copyH * 2) / 2))},${copyW * 2},${copyH * 2})`,
    "end",
    "__gfx__",
    ...gfxLines,
    "",
  ].join("\n");

  // 実 __gfx__ 文字列から逆デコードしてハードウェア検証
  const decoded = new PixelBuffer(buf.width, buf.height);
  for (let y = 0; y < copyH; y++) {
    const line = gfxLines[y]!;
    for (let x = 0; x < copyW; x++) {
      const idx = parseInt(line[x]!, 16);
      if (idx === 0) continue;
      decoded.setPixel(x, y, PICO8_PALETTE[idx]!, 0, 128, 1, false);
    }
  }

  const tilesX = Math.max(1, Math.ceil(copyW / 8));
  const tilesY = Math.max(1, Math.ceil(copyH / 8));
  // PICO-8 .p8 は純粋 ASCII のため文字数 === UTF-8 バイト数
  const byteLen = cartText.length;
  return {
    target: "pico8",
    name,
    width: copyW,
    height: copyH,
    tilesX,
    tilesY,
    totalTiles: tilesX * tilesY,
    uniqueTiles: tilesX * tilesY,
    bytesTotal: byteLen,
    paletteColors: PICO8_PALETTE.slice(1),
    files: [{ suffix: ".p8", data: cartText }],
    decoded,
    summary: `PICO-8 .p8 cartridge (${copyW}x${copyH} in 128x128 __gfx__, ${byteLen}B)`,
  };
}

function exportPlaydate1Bit(buf: PixelBuffer, name: string, dither: "bayer4" | "threshold"): RomExportResult {
  const w = buf.width;
  const h = buf.height;
  const rowBytes = Math.ceil(w / 8);
  const planeSize = rowBytes * h;
  // バイナリ形式: 6B ヘッダ [w_u16LE, h_u16LE, rowBytes_u16LE] + imagePlane (1=白紙, 0=暗インク) + maskPlane (1=不透明)
  const bin = new Uint8Array(6 + planeSize * 2);
  bin[0] = w & 0xff;
  bin[1] = (w >> 8) & 0xff;
  bin[2] = h & 0xff;
  bin[3] = (h >> 8) & 0xff;
  bin[4] = rowBytes & 0xff;
  bin[5] = (rowBytes >> 8) & 0xff;

  const imgOff = 6;
  const maskOff = 6 + planeSize;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      if (buf.rgba[p + 3]! < 128) continue;
      const byteIdx = y * rowBytes + (x >> 3);
      const bit = 7 - (x & 7);
      bin[maskOff + byteIdx]! |= 1 << bit;

      const lum = relLum(buf.rgba[p]!, buf.rgba[p + 1]!, buf.rgba[p + 2]!);
      const thresh = dither === "bayer4" ? (BAYER_4X4[y & 3]![x & 3]! + 0.5) / 16 : 0.5;
      if (lum >= thresh) {
        bin[imgOff + byteIdx]! |= 1 << bit;
      }
    }
  }

  // 実 1bpp バイナリから逆デコードして Playdate LCD プレビュー生成
  const decoded = new PixelBuffer(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const byteIdx = y * rowBytes + (x >> 3);
      const bit = 7 - (x & 7);
      const opaque = ((bin[maskOff + byteIdx]! >> bit) & 1) === 1;
      if (!opaque) continue;
      const isLight = ((bin[imgOff + byteIdx]! >> bit) & 1) === 1;
      decoded.setPixel(x, y, isLight ? PLAYDATE_LIGHT : PLAYDATE_DARK, 0, isLight ? 220 : 64, 1, false);
    }
  }

  const ident = name.replace(/[^a-zA-Z0-9_]/g, "_").replace(/^(\d)/, "_$1");
  const formatHexArray = (slice: Uint8Array): string => {
    const parts: string[] = [];
    for (let i = 0; i < slice.length; i++) {
      parts.push("0x" + slice[i]!.toString(16).padStart(2, "0"));
    }
    return parts.join(", ");
  };
  const headerText = [
    `/* Generated by pxgraph export-rom --target playdate (${w}x${h}, 1-bit ${dither}) */`,
    "#pragma once",
    "#include <stdint.h>",
    `#define ${ident.toUpperCase()}_WIDTH ${w}`,
    `#define ${ident.toUpperCase()}_HEIGHT ${h}`,
    `#define ${ident.toUpperCase()}_ROWBYTES ${rowBytes}`,
    `static const uint8_t ${ident}_bitmap[${planeSize}] = { ${formatHexArray(bin.subarray(imgOff, imgOff + planeSize))} };`,
    `static const uint8_t ${ident}_mask[${planeSize}] = { ${formatHexArray(bin.subarray(maskOff, maskOff + planeSize))} };`,
    "",
  ].join("\n");

  return {
    target: "playdate",
    name,
    width: w,
    height: h,
    tilesX: Math.max(1, Math.ceil(w / 8)),
    tilesY: Math.max(1, Math.ceil(h / 8)),
    totalTiles: Math.max(1, Math.ceil(w / 8)) * Math.max(1, Math.ceil(h / 8)),
    uniqueTiles: Math.max(1, Math.ceil(w / 8)) * Math.max(1, Math.ceil(h / 8)),
    bytesTotal: bin.length,
    paletteColors: [PLAYDATE_DARK, PLAYDATE_LIGHT],
    files: [
      { suffix: ".1bit.bin", data: bin },
      { suffix: ".playdate.h", data: headerText },
    ],
    decoded,
    summary: `Playdate 1-bit (${w}x${h}, ${dither}, ${bin.length}B .1bit.bin + .playdate.h)`,
  };
}

/**
 * PixelBuffer を実機レトロ ROM バイナリ（NES / GB / SNES / GBA / PICO-8 / Playdate）へ決定的に書き出す。
 */
export function exportRomBinary(buf: PixelBuffer, options: RomExportOptions): RomExportResult {
  const name = options.name ?? "sprite";
  const dedupe = options.dedupe ?? true;
  const dither = options.dither ?? "bayer4";

  if (options.target === "pico8") return exportPico8Cart(buf, name);
  if (options.target === "playdate") return exportPlaydate1Bit(buf, name, dither);
  return exportTiledRom(buf, options.target, name, dedupe);
}
