// Phase 13: ネイティブ `.aseprite` バイナリ書き出しエンコーダ（完全決定的・外部ツール不要）。
// Aseprite 公式バイナリ仕様（Header 0xA5E0 + Frame 0xF1FA + Palette 0x2019 + Layer 0x2004 + Tags 0x2018 + Compressed Cel 0x2005）に準拠し、
// `pxgraph import-aseprite` および実機 Aseprite アプリとの完全往復（レイヤー・フレームタグ・パレット保持）を実現する。

import { colorLuma, type PixelBuffer, type Rgba } from "@pxgraph/core";
import { deflateSync } from "node:zlib";

export interface AsepriteExportLayer {
  readonly name: string;
  readonly visible?: boolean;
  readonly opacity?: number;
  /** フレームごとの RGBA バッファ（全フレーム同一サイズ width × height）。 */
  readonly frames: readonly PixelBuffer[];
}

export interface AsepriteExportTag {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  /** 0 = Forward, 1 = Reverse, 2 = Ping-Pong */
  readonly direction?: number;
}

export interface AsepriteBinaryInput {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** 各フレームの再生時間（ms）。省略時は `Math.round(1000 / fps)` を全フレームへ適用。 */
  readonly durationsMs?: readonly number[];
  /** レイヤー配列（背面 → 前面順）。1 つ以上必須。 */
  readonly layers: readonly AsepriteExportLayer[];
  /** 任意のフレームタグ一覧（clips に対応）。 */
  readonly tags?: readonly AsepriteExportTag[];
}

function u16le(v: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v & 0xffff, 0);
  return b;
}

function i16le(v: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), 0);
  return b;
}

function u32le(v: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v >>> 0, 0);
  return b;
}

function aseString(s: string): Buffer {
  const utf8 = Buffer.from(s, "utf8");
  return Buffer.concat([u16le(utf8.length), utf8]);
}

function wrapChunk(chunkType: number, payload: Buffer): Buffer {
  const size = 6 + payload.length;
  return Buffer.concat([u32le(size), u16le(chunkType), payload]);
}

function buildPaletteChunk(colors: readonly Rgba[]): Buffer {
  const count = Math.min(256, Math.max(1, colors.length));
  const parts: Buffer[] = [
    u32le(count), // new palette size
    u32le(0), // first color index
    u32le(count - 1), // last color index
    Buffer.alloc(8), // reserved (8 zero bytes)
  ];
  for (let i = 0; i < count; i++) {
    const c = colors[i] ?? ([0, 0, 0, 255] as const);
    parts.push(
      u16le(0), // flags (no color name)
      Buffer.from([c[0], c[1], c[2], c[3]]),
    );
  }
  return wrapChunk(0x2019, Buffer.concat(parts));
}

function buildLayerChunk(name: string, visible: boolean, opacity: number): Buffer {
  const flags = (visible ? 1 : 0) | 2; // 1 = Visible, 2 = Editable
  const header = Buffer.alloc(16);
  header.writeUInt16LE(flags, 0); // flags
  header.writeUInt16LE(0, 2); // layer type: 0 = Normal (image)
  header.writeUInt16LE(0, 4); // child level
  header.writeUInt16LE(0, 6); // default layer width (ignored)
  header.writeUInt16LE(0, 8); // default layer height (ignored)
  header.writeUInt16LE(0, 10); // blend mode: 0 = Normal
  header[12] = Math.max(0, Math.min(255, Math.round(opacity)));
  // bytes 13..15 = 0 (reserved)
  return wrapChunk(0x2004, Buffer.concat([header, aseString(name)]));
}

const TAG_COLORS: readonly [number, number, number][] = [
  [82, 168, 255],
  [92, 214, 134],
  [255, 130, 92],
  [196, 128, 255],
  [255, 206, 84],
  [92, 224, 216],
];

function buildTagsChunk(tags: readonly AsepriteExportTag[]): Buffer {
  const parts: Buffer[] = [
    u16le(tags.length),
    Buffer.alloc(8), // reserved
  ];
  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i]!;
    const col = TAG_COLORS[i % TAG_COLORS.length]!;
    const entry = Buffer.alloc(17);
    entry.writeUInt16LE(tag.from, 0);
    entry.writeUInt16LE(tag.to, 2);
    entry[4] = tag.direction ?? 0; // loop animation direction: 0 = forward
    entry.writeUInt16LE(0, 5); // repeat (0 = infinite)
    // bytes 7..12 = reserved (6 bytes)
    entry[13] = col[0];
    entry[14] = col[1];
    entry[15] = col[2];
    entry[16] = 0; // extra byte (0)
    parts.push(entry, aseString(tag.name));
  }
  return wrapChunk(0x2018, Buffer.concat(parts));
}

/** 透明周囲を切り詰めたタイト bbox で zlib 圧縮 Cel チャンク（0x2005, celType=2）を構築する。空フレームは null を返す。 */
function buildCompressedCelChunk(layerIndex: number, frame: PixelBuffer): Buffer | null {
  const w = frame.width;
  const h = frame.height;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (frame.rgba[(y * w + x) * 4 + 3]! > 0) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;

  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const raw = Buffer.alloc(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const srcOff = ((minY + y) * w + minX) * 4;
    const dstOff = y * cw * 4;
    raw.set(frame.rgba.subarray(srcOff, srcOff + cw * 4), dstOff);
  }
  const compressed = deflateSync(raw, { level: 9 });

  const celHeader = Buffer.alloc(16);
  celHeader.writeUInt16LE(layerIndex, 0);
  celHeader.writeInt16LE(minX, 2);
  celHeader.writeInt16LE(minY, 4);
  celHeader[6] = 255; // opacity
  celHeader.writeUInt16LE(2, 7); // celType = 2 (Compressed Image)
  celHeader.writeInt16LE(0, 9); // z-index
  // bytes 11..15 = reserved (5 zero bytes)

  const payload = Buffer.concat([celHeader, u16le(cw), u16le(ch), compressed]);
  return wrapChunk(0x2005, payload);
}

function extractSortedPalette(layers: readonly AsepriteExportLayer[]): Rgba[] {
  const seen = new Map<number, Rgba>();
  for (const layer of layers) {
    for (const frame of layer.frames) {
      for (let i = 0; i < frame.rgba.length; i += 4) {
        const a = frame.rgba[i + 3]!;
        if (a < 16) continue;
        const r = frame.rgba[i]!;
        const g = frame.rgba[i + 1]!;
        const b = frame.rgba[i + 2]!;
        const key = (r << 16) | (g << 8) | b;
        if (!seen.has(key)) seen.set(key, [r, g, b, 255]);
      }
    }
  }
  const list = [...seen.values()];
  list.sort((a, b) => colorLuma(a) - colorLuma(b) || a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  if (list.length === 0) list.push([0, 0, 0, 255]);
  return list.slice(0, 256);
}

/**
 * 決定的な `.aseprite` バイナリ（32bit RGBA・zlib 圧縮セル・実レイヤー・フレームタグ・パレット付き）を生成する。
 */
export function encodeAsepriteBinary(input: AsepriteBinaryInput): Buffer {
  const layers = input.layers;
  if (layers.length === 0) {
    throw new Error("Aseprite 書き出しには 1 つ以上のレイヤーが必要です。");
  }
  const frameCount = Math.max(1, ...layers.map((l) => l.frames.length));
  const defaultDuration = Math.max(10, Math.min(0xffff, Math.round(1000 / Math.max(1, input.fps))));
  const palette = extractSortedPalette(layers);

  const frameBuffers: Buffer[] = [];
  for (let f = 0; f < frameCount; f++) {
    const chunks: Buffer[] = [];
    if (f === 0) {
      chunks.push(buildPaletteChunk(palette));
      for (const layer of layers) {
        chunks.push(buildLayerChunk(layer.name, layer.visible ?? true, layer.opacity ?? 255));
      }
      if (input.tags && input.tags.length > 0) {
        chunks.push(buildTagsChunk(input.tags));
      }
    }
    for (let li = 0; li < layers.length; li++) {
      const layer = layers[li]!;
      const frameBuf = layer.frames[Math.min(f, layer.frames.length - 1)];
      if (!frameBuf) continue;
      const cel = buildCompressedCelChunk(li, frameBuf);
      if (cel) chunks.push(cel);
    }

    const body = Buffer.concat(chunks);
    const frameSize = 16 + body.length;
    const frameHeader = Buffer.alloc(16);
    frameHeader.writeUInt32LE(frameSize, 0);
    frameHeader.writeUInt16LE(0xf1fa, 4); // frame magic
    frameHeader.writeUInt16LE(Math.min(0xffff, chunks.length), 6); // old chunks
    const rawDur = input.durationsMs?.[f];
    const clampedDur =
      rawDur !== undefined && Number.isFinite(rawDur)
        ? Math.max(1, Math.min(0xffff, Math.round(rawDur)))
        : defaultDuration;
    frameHeader.writeUInt16LE(clampedDur, 8); // frame duration ms
    // bytes 10..11 = reserved
    frameHeader.writeUInt32LE(chunks.length, 12); // new chunks count
    frameBuffers.push(frameHeader, body);
  }

  const allFrames = Buffer.concat(frameBuffers);
  const fileSize = 128 + allFrames.length;
  const header = Buffer.alloc(128);
  header.writeUInt32LE(fileSize, 0);
  header.writeUInt16LE(0xa5e0, 4); // Aseprite magic
  header.writeUInt16LE(frameCount, 6);
  header.writeUInt16LE(input.width, 8);
  header.writeUInt16LE(input.height, 10);
  header.writeUInt16LE(32, 12); // 32bpp RGBA
  header.writeUInt32LE(1, 14); // flags: 1 = Layer opacity has valid value
  header.writeUInt16LE(defaultDuration, 18); // deprecated speed
  header[28] = 0; // transparent palette index
  header.writeUInt16LE(palette.length, 32); // number of colors
  header[34] = 1; // pixel width
  header[35] = 1; // pixel height
  header.writeInt16LE(0, 36); // grid x
  header.writeInt16LE(0, 38); // grid y
  header.writeUInt16LE(16, 40); // grid width
  header.writeUInt16LE(16, 42); // grid height

  return Buffer.concat([header, allFrames]);
}

// 未使用警告防止のため参照だけ保持（signed offset ユーティリティ）
export { i16le };
