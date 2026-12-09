// 決定論的 PNG エンコーダ / デコーダ（外部依存ゼロ）。
// 書き出し: 8 ビット RGBA・フィルタなし・時刻情報なし（バイト単位で決定論的）。
// 読み込み: 非インターレースの全カラータイプ（0, 2, 3, 4, 6）とビット深度（1, 2, 4, 8, 16）。

import type { DecodedImage } from "@pxgraph/core";
import { crc32, deflateSync, inflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(data, crc32(head.subarray(4))), 0);
  return Buffer.concat([head, data, tail]);
}

export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  if (rgba.length !== width * height * 4) {
    throw new Error(`PNG: 画素データの長さが ${width}×${height} と合いません。`);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function scaleNearestRgba(rgba: Uint8Array, width: number, height: number, scale: number): { width: number; height: number; rgba: Uint8Array } {
  if (scale <= 1) return { width, height, rgba };
  const nw = width * scale;
  const nh = height * scale;
  const out = new Uint8Array(nw * nh * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sp = (y * width + x) * 4;
      const r = rgba[sp]!;
      const g = rgba[sp + 1]!;
      const b = rgba[sp + 2]!;
      const a = rgba[sp + 3]!;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const dp = ((y * scale + sy) * nw + (x * scale + sx)) * 4;
          out[dp] = r;
          out[dp + 1] = g;
          out[dp + 2] = b;
          out[dp + 3] = a;
        }
      }
    }
  }
  return { width: nw, height: nh, rgba: out };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

const COLOR_CHANNELS: ReadonlyMap<number, number> = new Map([
  [0, 1],
  [2, 3],
  [3, 1],
  [4, 2],
  [6, 4],
]);

export function decodePng(file: Uint8Array): DecodedImage {
  const buf = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(SIGNATURE)) {
    throw new Error("PNG シグネチャが一致しません。");
  }
  if (buf.toString("latin1", 12, 16) !== "IHDR" || buf.readUInt32BE(8) !== 13) {
    throw new Error("IHDR チャンクが不正です。");
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24]!;
  const colorType = buf[25]!;
  const interlace = buf[28]!;
  if (width === 0 || height === 0 || width > 4096 || height > 4096) {
    throw new Error(`PNG サイズ ${width}×${height} は対応範囲外です（1〜4096）。`);
  }
  if (interlace !== 0) {
    throw new Error("インターレース PNG は非対応です。非インターレースで保存してください。");
  }
  const channels = COLOR_CHANNELS.get(colorType);
  if (channels === undefined) {
    throw new Error(`未対応のカラータイプ ${colorType} です。`);
  }

  let pos = 8;
  const idatParts: Buffer[] = [];
  let plte: Buffer | undefined;
  let trns: Buffer | undefined;

  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("latin1", pos + 4, pos + 8);
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) throw new Error(`チャンク "${type}" が途中で切れています。`);
    const data = buf.subarray(dataStart, dataEnd);
    if (type === "IDAT") idatParts.push(data);
    else if (type === "PLTE") plte = data;
    else if (type === "tRNS") trns = data;
    else if (type === "IEND") break;
    pos = dataEnd + 4;
  }

  if (idatParts.length === 0) throw new Error("IDAT チャンクがありません。");
  const inflated = inflateSync(Buffer.concat(idatParts));
  const bitsPerPixel = channels * bitDepth;
  const rowBytes = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));

  if (inflated.length < (rowBytes + 1) * height) {
    throw new Error("展開後の画像データが不足しています。");
  }

  const scanlines = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (rowBytes + 1)]!;
    const srcStart = y * (rowBytes + 1) + 1;
    const dstStart = y * rowBytes;
    for (let i = 0; i < rowBytes; i++) {
      const rawByte = inflated[srcStart + i]!;
      const left = i >= bpp ? scanlines[dstStart + i - bpp]! : 0;
      const up = y > 0 ? scanlines[dstStart - rowBytes + i]! : 0;
      const upLeft = y > 0 && i >= bpp ? scanlines[dstStart - rowBytes + i - bpp]! : 0;
      let val = rawByte;
      if (filter === 1) val = (rawByte + left) & 0xff;
      else if (filter === 2) val = (rawByte + up) & 0xff;
      else if (filter === 3) val = (rawByte + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) val = (rawByte + paeth(left, up, upLeft)) & 0xff;
      else if (filter !== 0) throw new Error(`未知の PNG フィルタ ${filter} です。`);
      scanlines[dstStart + i] = val;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  const maxSample = (1 << bitDepth) - 1;

  for (let y = 0; y < height; y++) {
    const rowOff = y * rowBytes;
    const readSample = (sampleIndex: number): number => {
      if (bitDepth === 8) return scanlines[rowOff + sampleIndex]!;
      if (bitDepth === 16) return scanlines[rowOff + sampleIndex * 2]!;
      const bitPos = sampleIndex * bitDepth;
      const byteVal = scanlines[rowOff + (bitPos >> 3)]!;
      const shift = 8 - bitDepth - (bitPos & 7);
      return (byteVal >> shift) & maxSample;
    };

    for (let x = 0; x < width; x++) {
      const dp = (y * width + x) * 4;
      if (colorType === 6) {
        rgba[dp] = readSample(x * 4);
        rgba[dp + 1] = readSample(x * 4 + 1);
        rgba[dp + 2] = readSample(x * 4 + 2);
        rgba[dp + 3] = readSample(x * 4 + 3);
      } else if (colorType === 2) {
        const r = readSample(x * 3);
        const g = readSample(x * 3 + 1);
        const b = readSample(x * 3 + 2);
        let a = 255;
        if (trns && trns.length >= 6) {
          const tr = bitDepth === 16 ? trns[0]! : trns.readUInt16BE(0) & 0xff;
          const tg = bitDepth === 16 ? trns[2]! : trns.readUInt16BE(2) & 0xff;
          const tb = bitDepth === 16 ? trns[4]! : trns.readUInt16BE(4) & 0xff;
          if (r === tr && g === tg && b === tb) a = 0;
        }
        rgba[dp] = r;
        rgba[dp + 1] = g;
        rgba[dp + 2] = b;
        rgba[dp + 3] = a;
      } else if (colorType === 3) {
        if (!plte) throw new Error("パレット PNG に PLTE チャンクがありません。");
        const idx = readSample(x);
        rgba[dp] = plte[idx * 3] ?? 0;
        rgba[dp + 1] = plte[idx * 3 + 1] ?? 0;
        rgba[dp + 2] = plte[idx * 3 + 2] ?? 0;
        rgba[dp + 3] = trns && idx < trns.length ? trns[idx]! : 255;
      } else if (colorType === 0) {
        const raw = readSample(x);
        const g = bitDepth < 8 ? Math.round((raw * 255) / maxSample) : raw;
        let a = 255;
        if (trns && trns.length >= 2) {
          const tg = bitDepth === 16 ? trns[0]! : trns.readUInt16BE(0);
          if (raw === tg) a = 0;
        }
        rgba[dp] = g;
        rgba[dp + 1] = g;
        rgba[dp + 2] = g;
        rgba[dp + 3] = a;
      } else if (colorType === 4) {
        const g = readSample(x * 2);
        const a = readSample(x * 2 + 1);
        rgba[dp] = g;
        rgba[dp + 1] = g;
        rgba[dp + 2] = g;
        rgba[dp + 3] = a;
      }
    }
  }
  return { width, height, rgba };
}
