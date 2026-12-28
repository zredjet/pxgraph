// 決定論的 GIF89a アニメーションエンコーダ（外部依存ゼロ）。
// ドット絵向け: 最大 255 色まで完全無損失のグローバルパレットを使い、透過とループに対応する。

import type { PixelBuffer, Rgba } from "@pxgraph/core";
import { scaleNearestRgba } from "./png";

function encodeLzw(indices: Uint8Array, minCodeSize: number): Buffer {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;

  const bytes: number[] = [];
  let bitBuf = 0;
  let bitCount = 0;

  const writeCode = (code: number) => {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      bytes.push(bitBuf & 0xff);
      bitBuf >>= 8;
      bitCount -= 8;
    }
  };

  let dict = new Map<number, number>();
  const resetDict = () => {
    dict = new Map<number, number>();
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  };

  writeCode(clearCode);
  if (indices.length > 0) {
    let prefix = indices[0]!;
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i]!;
      const key = (prefix << 8) | k;
      const found = dict.get(key);
      if (found !== undefined) {
        prefix = found;
      } else {
        writeCode(prefix);
        if (nextCode < 4096) {
          dict.set(key, nextCode++);
          if (nextCode > 1 << codeSize && codeSize < 12) {
            codeSize++;
          }
        } else {
          writeCode(clearCode);
          resetDict();
        }
        prefix = k;
      }
    }
    writeCode(prefix);
  }
  writeCode(eoiCode);
  if (bitCount > 0) bytes.push(bitBuf & 0xff);

  // GIF サブブロック（最大 255 バイトずつ）へ分割
  const chunks: Buffer[] = [Buffer.from([minCodeSize])];
  for (let off = 0; off < bytes.length; off += 255) {
    const slice = bytes.slice(off, off + 255);
    chunks.push(Buffer.from([slice.length, ...slice]));
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

export function encodeGif(
  frames: readonly PixelBuffer[],
  fps: number,
  scale: number,
  bg: Rgba | null,
  loop: boolean,
  frameDurationsMs?: readonly number[],
): Buffer {
  const scaledFrames = frames.map((f) => scaleNearestRgba(f.rgba, f.width, f.height, Math.max(1, scale)));
  const width = scaledFrames[0]!.width;
  const height = scaledFrames[0]!.height;
  const defaultDelayCs = Math.max(2, Math.round(100 / Math.max(1, fps)));

  // 全フレームの不透明色を収集（インデックス 0 は透過用に予約）
  const colorToIndex = new Map<number, number>();
  const palette: [number, number, number][] = [[0, 0, 0]]; // index 0 = transparent
  const hasTransparency = bg === null;

  const getColorIndex = (r: number, g: number, b: number): number => {
    const key = (r << 16) | (g << 8) | b;
    const found = colorToIndex.get(key);
    if (found !== undefined) return found;
    if (palette.length < 256) {
      const idx = palette.length;
      palette.push([r, g, b]);
      colorToIndex.set(key, idx);
      return idx;
    }
    // 256 色を超える場合は既存パレットから最近傍色を選ぶ
    let best = 1;
    let bestD = Infinity;
    for (let i = 1; i < palette.length; i++) {
      const [pr, pg, pb] = palette[i]!;
      const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  if (bg) getColorIndex(bg[0], bg[1], bg[2]);

  const indexedFrames: Uint8Array[] = [];
  for (const sf of scaledFrames) {
    const out = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const p = i * 4;
      const a = sf.rgba[p + 3]!;
      if (a < 128) {
        if (bg) {
          out[i] = getColorIndex(bg[0], bg[1], bg[2]);
        } else {
          out[i] = 0;
        }
      } else if (a < 255 && bg) {
        const fa = a / 255;
        const r = Math.round(sf.rgba[p]! * fa + bg[0] * (1 - fa));
        const g = Math.round(sf.rgba[p + 1]! * fa + bg[1] * (1 - fa));
        const b = Math.round(sf.rgba[p + 2]! * fa + bg[2] * (1 - fa));
        out[i] = getColorIndex(r, g, b);
      } else {
        out[i] = getColorIndex(sf.rgba[p]!, sf.rgba[p + 1]!, sf.rgba[p + 2]!);
      }
    }
    indexedFrames.push(out);
  }

  // パレットサイズを 2 のべき乗へ切り上げ（最小 4 色）
  let tableBits = 2;
  while (1 << tableBits < palette.length && tableBits < 8) tableBits++;
  const tableSize = 1 << tableBits;
  const gct = Buffer.alloc(tableSize * 3);
  for (let i = 0; i < palette.length; i++) {
    const [r, g, b] = palette[i]!;
    gct[i * 3] = r;
    gct[i * 3 + 1] = g;
    gct[i * 3 + 2] = b;
  }

  const header = Buffer.from("GIF89a", "latin1");
  const lsd = Buffer.alloc(7);
  lsd.writeUInt16LE(width, 0);
  lsd.writeUInt16LE(height, 2);
  lsd[4] = 0x80 | ((tableBits - 1) << 4) | (tableBits - 1);
  lsd[5] = 0; // bg color index
  lsd[6] = 0;

  const parts: Buffer[] = [header, lsd, gct];

  // NETSCAPE2.0 ループ拡張ブロック
  if (loop && frames.length > 1) {
    parts.push(
      Buffer.from([
        0x21, 0xff, 0x0b,
        0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
        0x03, 0x01, 0x00, 0x00, 0x00,
      ]),
    );
  }

  const minCodeSize = Math.max(2, tableBits);
  for (let fi = 0; fi < indexedFrames.length; fi++) {
    const idxBuf = indexedFrames[fi]!;
    const ms = frameDurationsMs?.[fi];
    const delayCs =
      ms !== undefined && Number.isFinite(ms)
        ? Math.max(2, Math.min(0xffff, Math.round(ms / 10)))
        : Math.max(2, Math.min(0xffff, defaultDelayCs));
    // Graphic Control Extension（disposal=2: 透明背景リセット）
    const gce = Buffer.alloc(8);
    gce[0] = 0x21;
    gce[1] = 0xf9;
    gce[2] = 0x04;
    gce[3] = (2 << 2) | (hasTransparency ? 1 : 0);
    gce.writeUInt16LE(delayCs, 4);
    gce[6] = 0; // transparent index
    gce[7] = 0;

    // Image Descriptor
    const imgDesc = Buffer.alloc(10);
    imgDesc[0] = 0x2c;
    imgDesc.writeUInt16LE(0, 1);
    imgDesc.writeUInt16LE(0, 3);
    imgDesc.writeUInt16LE(width, 5);
    imgDesc.writeUInt16LE(height, 7);
    imgDesc[9] = 0;

    parts.push(gce, imgDesc, encodeLzw(idxBuf, minCodeSize));
  }

  parts.push(Buffer.from([0x3b])); // Trailer
  return Buffer.concat(parts);
}
