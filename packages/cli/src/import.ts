// `pxgraph trace <png>` / `pxgraph import-aseprite <file.aseprite>` — 既存ドット絵・Aseprite 逆取り込み（Phase 8）。
// 外部ツール不要・純粋 TS（Node zlib 展開のみ使用）で完全決定的に編集可能な *.px.json へ変換する。

import { colorDistSq, colorLuma, compileGraphText, formatHexColor, type Rgba } from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { formatIssues } from "./format";
import { decodePng } from "./png";

// draw.grid の legend に使う安全な 1 文字記号表（`.` と空白は透明予約なので除外）
const LEGEND_CHARS =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@#$%&*+=-:/?!~^<>()[]{}";

function quantizeColors(rgba: Uint8Array, maxColors: number): Map<string, string> {
  // 出現頻度順に収集
  const counts = new Map<string, { col: Rgba; count: number }>();
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]!;
    if (a < 128) continue;
    const col: Rgba = [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, 255];
    const hex = formatHexColor(col);
    const prev = counts.get(hex);
    if (prev) prev.count++;
    else counts.set(hex, { col, count: 1 });
  }

  const all = [...counts.entries()].map(([hex, v]) => ({ hex, ...v }));
  all.sort((a, b) => b.count - a.count || (a.hex < b.hex ? -1 : 1));

  if (all.length <= maxColors) {
    const idMap = new Map<string, string>();
    for (const c of all) idMap.set(c.hex, c.hex);
    return idMap;
  }

  // 貪欲メディアン・最頻代表色抽出＋最近傍マッピング（完全決定的）
  const reps = all.slice(0, maxColors);
  const mapping = new Map<string, string>();
  for (const c of all) {
    let best = reps[0]!;
    let bestD = Infinity;
    for (const r of reps) {
      const d = colorDistSq(c.col, r.col);
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    mapping.set(c.hex, best.hex);
  }
  return mapping;
}

interface ExtractedFrameGrid {
  rows: string[];
  legend: Record<string, string>;
  nonEmpty: boolean;
}

function buildPaletteAndGrids(
  frames: ReadonlyArray<{ width: number; height: number; rgba: Uint8Array }>,
  maxColors: number,
): { palette: Record<string, string>; grids: ExtractedFrameGrid[] } {
  const totalBytes = frames.reduce((acc, f) => acc + f.rgba.length, 0);
  const combined = new Uint8Array(totalBytes);
  let off = 0;
  for (const f of frames) {
    combined.set(f.rgba, off);
    off += f.rgba.length;
  }

  const colorMap = quantizeColors(combined, Math.min(maxColors, LEGEND_CHARS.length));
  const uniqueHexes = [...new Set(colorMap.values())];
  // 知覚輝度の暗い順 → 明るい順にソートして読みやすいパレットにする
  uniqueHexes.sort((a, b) => {
    const pa: Rgba = [parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16), 255];
    const pb: Rgba = [parseInt(b.slice(1, 3), 16), parseInt(b.slice(3, 5), 16), parseInt(b.slice(5, 7), 16), 255];
    return colorLuma(pa) - colorLuma(pb) || (a < b ? -1 : 1);
  });

  const palette: Record<string, string> = {};
  const hexToPalName = new Map<string, string>();
  const hexToChar = new Map<string, string>();
  uniqueHexes.forEach((hex, idx) => {
    const pName = `c${idx}`;
    palette[pName] = hex;
    hexToPalName.set(hex, `@${pName}`);
    hexToChar.set(hex, LEGEND_CHARS[idx]!);
  });

  const grids: ExtractedFrameGrid[] = frames.map((f) => {
    const rows: string[] = [];
    const usedChars = new Set<string>();
    let nonEmpty = false;
    for (let y = 0; y < f.height; y++) {
      let row = "";
      for (let x = 0; x < f.width; x++) {
        const p = (y * f.width + x) * 4;
        if (f.rgba[p + 3]! < 128) {
          row += ".";
          continue;
        }
        const rawHex = formatHexColor([f.rgba[p]!, f.rgba[p + 1]!, f.rgba[p + 2]!, 255]);
        const mappedHex = colorMap.get(rawHex) ?? rawHex;
        const ch = hexToChar.get(mappedHex) ?? "a";
        row += ch;
        usedChars.add(ch);
        nonEmpty = true;
      }
      rows.push(row);
    }
    const legend: Record<string, string> = {};
    for (const [hex, ch] of hexToChar) {
      if (usedChars.has(ch)) legend[ch] = hexToPalName.get(hex)!;
    }
    return { rows, legend, nonEmpty };
  });

  return { palette, grids };
}

export interface TraceOptions {
  frames?: number;
  fps?: number;
  tile?: boolean;
  maxColors?: number;
  name?: string;
}

/** PNG バッファを編集可能な `*.px.json` テキストへ逆変換する。 */
export function tracePngToGraph(pngBytes: Uint8Array, opts: TraceOptions = {}): string {
  const decoded = decodePng(pngBytes);
  const frameCount = Math.max(1, opts.frames ?? 1);
  const fw = Math.floor(decoded.width / frameCount);
  const fh = decoded.height;
  if (fw < 1 || fh < 1) {
    throw new Error(`画像サイズ ${decoded.width}x${decoded.height} を ${frameCount} フレームに分割できません。`);
  }

  const slicedFrames: Array<{ width: number; height: number; rgba: Uint8Array }> = [];
  for (let f = 0; f < frameCount; f++) {
    const rgba = new Uint8Array(fw * fh * 4);
    for (let y = 0; y < fh; y++) {
      const srcOff = (y * decoded.width + f * fw) * 4;
      const dstOff = y * fw * 4;
      rgba.set(decoded.rgba.subarray(srcOff, srcOff + fw * 4), dstOff);
    }
    slicedFrames.push({ width: fw, height: fh, rgba });
  }

  const maxColors = Math.max(2, Math.min(LEGEND_CHARS.length, opts.maxColors ?? 48));
  const { palette, grids } = buildPaletteAndGrids(slicedFrames, maxColors);

  const nodes: Record<string, unknown> = {};
  if (frameCount === 1) {
    nodes.traced = {
      type: "draw.grid",
      x: 0,
      y: 0,
      rows: grids[0]!.rows,
      legend: grids[0]!.legend,
      height: 180,
    };
    nodes.out = { type: "output.sheet", in: "traced" };
  } else {
    const layers: Array<{ in: string; visible: string }> = [];
    for (let i = 0; i < frameCount; i++) {
      const id = `frame${i}`;
      nodes[id] = {
        type: "draw.grid",
        x: 0,
        y: 0,
        rows: grids[i]!.rows,
        legend: grids[i]!.legend,
        height: 180,
      };
      layers.push({ in: id, visible: `eq(frame, ${i})` });
    }
    nodes.merged = { type: "composite.layers", layers };
    nodes.out = { type: "output.sheet", in: "merged" };
  }

  const doc = {
    version: 1,
    description: `${opts.name ?? "traced"} (${fw}x${fh}${frameCount > 1 ? ` ${frameCount}F` : ""}) — PNG から逆変換`,
    canvas: {
      size: [fw, fh],
      frames: frameCount,
      fps: opts.fps ?? 8,
      loop: frameCount > 1,
      tile: Boolean(opts.tile),
      anchor: [Math.floor(fw / 2), fh - 1],
    },
    palette,
    nodes,
  };

  return JSON.stringify(doc, null, 2) + "\n";
}

// ============================================================
// Aseprite (.ase / .aseprite) バイナリパーサ（純粋 TS）
// 公式仕様: https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md
// ============================================================

interface AseLayer {
  index: number;
  name: string;
  visible: boolean;
  type: number; // 0 = normal, 1 = group
  opacity: number;
}

interface AseCel {
  layerIndex: number;
  x: number;
  y: number;
  opacity: number;
  w: number;
  h: number;
  rgba: Uint8Array;
}

interface AseTag {
  name: string;
  from: number;
  to: number;
  direction: number;
}

export interface ParsedAseprite {
  width: number;
  height: number;
  frames: number;
  fps: number;
  durations: number[];
  layers: AseLayer[];
  frameBuffers: Uint8Array[];
  tags: AseTag[];
}

function readU16(buf: Uint8Array, off: number): number {
  return buf[off]! | (buf[off + 1]! << 8);
}
function readI16(buf: Uint8Array, off: number): number {
  const v = readU16(buf, off);
  return v >= 0x8000 ? v - 0x10000 : v;
}
function readU32(buf: Uint8Array, off: number): number {
  return (buf[off]! | (buf[off + 1]! << 8) | (buf[off + 2]! << 16) | (buf[off + 3]! << 24)) >>> 0;
}
function readAseString(buf: Uint8Array, off: number): { text: string; next: number } {
  const len = readU16(buf, off);
  const bytes = buf.subarray(off + 2, off + 2 + len);
  return { text: Buffer.from(bytes).toString("utf8"), next: off + 2 + len };
}

function decodeCelPixels(
  rawPixels: Uint8Array,
  w: number,
  h: number,
  colorDepth: number,
  palette: readonly Rgba[],
  transparentIdx: number,
): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  if (colorDepth === 32) {
    out.set(rawPixels.subarray(0, Math.min(rawPixels.length, out.length)));
  } else if (colorDepth === 16) {
    for (let i = 0; i < w * h; i++) {
      const v = rawPixels[i * 2] ?? 0;
      const a = rawPixels[i * 2 + 1] ?? 0;
      out[i * 4] = v;
      out[i * 4 + 1] = v;
      out[i * 4 + 2] = v;
      out[i * 4 + 3] = a;
    }
  } else if (colorDepth === 8) {
    for (let i = 0; i < w * h; i++) {
      const idx = rawPixels[i] ?? 0;
      if (idx === transparentIdx) continue;
      const c = palette[idx] ?? ([0, 0, 0, 255] as const);
      out[i * 4] = c[0];
      out[i * 4 + 1] = c[1];
      out[i * 4 + 2] = c[2];
      out[i * 4 + 3] = c[3];
    }
  }
  return out;
}

export function parseAsepriteBinary(bytes: Uint8Array): ParsedAseprite {
  if (bytes.length < 128) {
    throw new Error("Aseprite ヘッダが 128 バイト未満です。");
  }
  const magic = readU16(bytes, 4);
  if (magic !== 0xa5e0) {
    throw new Error(`Aseprite マジック番号が一致しません（0x${magic.toString(16)}、期待値: 0xa5e0）。`);
  }
  const frameCount = Math.max(1, readU16(bytes, 6));
  const width = readU16(bytes, 8);
  const height = readU16(bytes, 10);
  const colorDepth = readU16(bytes, 12);
  const transparentIdx = bytes[28] ?? 0;

  if (![8, 16, 32].includes(colorDepth)) {
    throw new Error(`未対応の色深度 ${colorDepth}bit です（8/16/32bit に対応）。`);
  }

  const palette: Rgba[] = Array.from({ length: 256 }, () => [0, 0, 0, 255]);
  const layers: AseLayer[] = [];
  const tags: AseTag[] = [];
  const frameCels: AseCel[][] = Array.from({ length: frameCount }, () => []);
  const durations: number[] = [];

  let pos = 128;
  for (let f = 0; f < frameCount; f++) {
    if (pos + 16 > bytes.length) break;
    const frameBytes = readU32(bytes, pos);
    const frameMagic = readU16(bytes, pos + 4);
    if (frameMagic !== 0xf1fa) {
      throw new Error(`フレーム ${f} のマジック番号が不正です（0x${frameMagic.toString(16)}）。`);
    }
    const oldChunks = readU16(bytes, pos + 6);
    const durationMs = readU16(bytes, pos + 8);
    durations.push(durationMs > 0 ? durationMs : 100);
    const newChunks = readU32(bytes, pos + 12);
    const chunkCount = newChunks !== 0 ? newChunks : oldChunks;

    let cPos = pos + 16;
    const frameEnd = Math.min(bytes.length, pos + frameBytes);
    for (let c = 0; c < chunkCount && cPos + 6 <= frameEnd; c++) {
      const chunkSize = readU32(bytes, cPos);
      const chunkType = readU16(bytes, cPos + 4);
      const dataStart = cPos + 6;
      const dataEnd = Math.min(frameEnd, cPos + chunkSize);

      if (chunkType === 0x2004 && dataStart + 16 <= dataEnd) {
        // Layer chunk
        const flags = readU16(bytes, dataStart);
        const type = readU16(bytes, dataStart + 2);
        const opacity = bytes[dataStart + 12] ?? 255;
        const { text: name } = readAseString(bytes, dataStart + 16);
        layers.push({
          index: layers.length,
          name,
          visible: (flags & 1) !== 0,
          type,
          opacity,
        });
      } else if (chunkType === 0x2005 && dataStart + 16 <= dataEnd) {
        // Cel chunk
        const layerIndex = readU16(bytes, dataStart);
        const x = readI16(bytes, dataStart + 2);
        const y = readI16(bytes, dataStart + 4);
        const opacity = bytes[dataStart + 6] ?? 255;
        const celType = readU16(bytes, dataStart + 7);
        const body = dataStart + 16;

        if (celType === 0 && body + 4 <= dataEnd) {
          // Raw Image Data
          const cw = readU16(bytes, body);
          const ch = readU16(bytes, body + 2);
          const rawPix = bytes.subarray(body + 4, dataEnd);
          frameCels[f]!.push({
            layerIndex,
            x,
            y,
            opacity,
            w: cw,
            h: ch,
            rgba: decodeCelPixels(rawPix, cw, ch, colorDepth, palette, transparentIdx),
          });
        } else if (celType === 1 && body + 2 <= dataEnd) {
          // Linked Cel
          const linkedFrame = readU16(bytes, body);
          const srcCel = frameCels[linkedFrame]?.find((cl) => cl.layerIndex === layerIndex);
          if (srcCel) {
            frameCels[f]!.push({ ...srcCel, x, y, opacity });
          }
        } else if (celType === 2 && body + 4 <= dataEnd) {
          // Compressed Image (zlib)
          const cw = readU16(bytes, body);
          const ch = readU16(bytes, body + 2);
          const inflated = inflateSync(bytes.subarray(body + 4, dataEnd));
          frameCels[f]!.push({
            layerIndex,
            x,
            y,
            opacity,
            w: cw,
            h: ch,
            rgba: decodeCelPixels(inflated, cw, ch, colorDepth, palette, transparentIdx),
          });
        }
      } else if (chunkType === 0x2019 && dataStart + 20 <= dataEnd) {
        // Palette chunk
        const firstIdx = readU32(bytes, dataStart + 4);
        const lastIdx = readU32(bytes, dataStart + 8);
        let pOff = dataStart + 20;
        for (let idx = firstIdx; idx <= lastIdx && pOff + 6 <= dataEnd; idx++) {
          const flags = readU16(bytes, pOff);
          const r = bytes[pOff + 2] ?? 0;
          const g = bytes[pOff + 3] ?? 0;
          const b = bytes[pOff + 4] ?? 0;
          const a = bytes[pOff + 5] ?? 255;
          pOff += 6;
          if ((flags & 1) !== 0 && pOff + 2 <= dataEnd) {
            pOff = readAseString(bytes, pOff).next;
          }
          if (idx < 256) palette[idx] = [r, g, b, a];
        }
      } else if (chunkType === 0x2018 && dataStart + 10 <= dataEnd) {
        // Tags chunk
        const tagCount = readU16(bytes, dataStart);
        let tOff = dataStart + 10;
        for (let ti = 0; ti < tagCount && tOff + 17 <= dataEnd; ti++) {
          const from = readU16(bytes, tOff);
          const to = readU16(bytes, tOff + 2);
          const direction = bytes[tOff + 4] ?? 0;
          const { text: name, next } = readAseString(bytes, tOff + 17);
          tags.push({ name, from, to, direction });
          tOff = next;
        }
      }

      if (chunkSize < 6) break;
      cPos += chunkSize;
    }

    if (frameBytes < 16) break;
    pos += frameBytes;
  }

  // 可視レイヤーを昇順に合成してフレームごとの RGBA バッファを構築
  const frameBuffers: Uint8Array[] = [];
  for (let f = 0; f < frameCount; f++) {
    const out = new Uint8Array(width * height * 4);
    const cels = [...frameCels[f]!].sort((a, b) => a.layerIndex - b.layerIndex);
    for (const cel of cels) {
      const layer = layers[cel.layerIndex];
      if (layer && (!layer.visible || layer.type !== 0)) continue;
      const layerOp = (layer ? layer.opacity : 255) / 255;
      const celOp = (cel.opacity / 255) * layerOp;
      for (let cy = 0; cy < cel.h; cy++) {
        const dy = cel.y + cy;
        if (dy < 0 || dy >= height) continue;
        for (let cx = 0; cx < cel.w; cx++) {
          const dx = cel.x + cx;
          if (dx < 0 || dx >= width) continue;
          const sp = (cy * cel.w + cx) * 4;
          const sa = Math.round(cel.rgba[sp + 3]! * celOp);
          if (sa < 128) continue;
          const dp = (dy * width + dx) * 4;
          out[dp] = cel.rgba[sp]!;
          out[dp + 1] = cel.rgba[sp + 1]!;
          out[dp + 2] = cel.rgba[sp + 2]!;
          out[dp + 3] = 255;
        }
      }
    }
    frameBuffers.push(out);
  }

  const avgDur = durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : 125;
  const fps = Math.max(1, Math.min(60, Math.round(1000 / Math.max(16, avgDur))));

  return { width, height, frames: frameCount, fps, durations, layers, frameBuffers, tags };
}

function sanitizeIdent(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return fallback;
  return /^[a-z]/.test(cleaned) ? cleaned : `c_${cleaned}`;
}

/** Aseprite バイナリを編集可能な `*.px.json`（フレーム＋タグ由来 `clips` 付き）へ変換する。 */
export function importAsepriteToGraph(
  aseBytes: Uint8Array,
  opts: { name?: string; maxColors?: number; tile?: boolean } = {},
): string {
  const parsed = parseAsepriteBinary(aseBytes);
  const framesData = parsed.frameBuffers.map((rgba) => ({
    width: parsed.width,
    height: parsed.height,
    rgba,
  }));
  const maxColors = Math.max(2, Math.min(LEGEND_CHARS.length, opts.maxColors ?? 48));
  const { palette, grids } = buildPaletteAndGrids(framesData, maxColors);

  const hasTags = parsed.tags.length > 0 && parsed.frames > 1;
  const nodes: Record<string, unknown> = {};
  const clips: Record<string, { frames: number; fps: number; loop: boolean; params: Record<string, number> }> = {};

  if (parsed.frames === 1) {
    nodes.sprite = {
      type: "draw.grid",
      x: 0,
      y: 0,
      rows: grids[0]!.rows,
      legend: grids[0]!.legend,
      height: 180,
    };
    nodes.out = { type: "output.sheet", in: "sprite" };
  } else {
    const layers: Array<{ in: string; visible: string }> = [];
    for (let i = 0; i < parsed.frames; i++) {
      const id = `frame${i}`;
      nodes[id] = {
        type: "draw.grid",
        x: 0,
        y: 0,
        rows: grids[i]!.rows,
        legend: grids[i]!.legend,
        height: 180,
      };
      layers.push({
        in: id,
        visible: hasTags ? `eq(frame + $clipStart, ${i})` : `eq(frame, ${i})`,
      });
    }
    nodes.merged = { type: "composite.layers", layers };
    nodes.out = { type: "output.sheet", in: "merged" };

    if (hasTags) {
      const seen = new Set<string>();
      for (let ti = 0; ti < parsed.tags.length; ti++) {
        const t = parsed.tags[ti]!;
        let cName = sanitizeIdent(t.name, `clip_${ti}`);
        while (seen.has(cName)) cName = `${cName}_${ti}`;
        seen.add(cName);
        const span = Math.max(1, Math.min(parsed.frames - t.from, t.to - t.from + 1));
        const tagDurs = parsed.durations.slice(t.from, t.from + span);
        const tagAvgDur = tagDurs.length > 0 ? tagDurs.reduce((a, b) => a + b, 0) / tagDurs.length : 1000 / Math.max(1, parsed.fps);
        const tagFps = Math.max(1, Math.min(60, Math.round(1000 / Math.max(16, tagAvgDur))));
        clips[cName] = {
          frames: span,
          fps: tagFps,
          loop: true,
          params: { clipStart: t.from },
        };
      }
    }
  }

  const doc: Record<string, unknown> = {
    version: 1,
    description: `${opts.name ?? "aseprite-import"} (${parsed.width}x${parsed.height} ${parsed.frames}F) — Aseprite から逆取り込み`,
    canvas: {
      size: [parsed.width, parsed.height],
      frames: parsed.frames,
      fps: parsed.fps,
      loop: parsed.frames > 1,
      tile: Boolean(opts.tile),
      anchor: [Math.floor(parsed.width / 2), parsed.height - 1],
    },
    palette,
    ...(hasTags ? { params: { clipStart: { type: "int", value: 0, min: 0, max: Math.max(0, parsed.frames - 1), label: "開始フレーム" } } } : {}),
    ...(Object.keys(clips).length > 0 ? { clips } : {}),
    nodes,
  };

  return JSON.stringify(doc, null, 2) + "\n";
}

export function cmdTrace(args: string[]): number {
  let file: string | undefined;
  let outFile: string | undefined;
  let frames = 1;
  let fps = 8;
  let maxColors = 48;
  let tile = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") outFile = args[++i];
    else if (a === "--frames") frames = Math.max(1, Number(args[++i]) || 1);
    else if (a === "--fps") fps = Math.max(1, Number(args[++i]) || 8);
    else if (a === "--max-colors") maxColors = Math.max(2, Number(args[++i]) || 48);
    else if (a === "--tile") tile = true;
    else if (!a.startsWith("-") && !file) file = a;
  }

  if (!file) {
    process.stderr.write("ERROR [E_CLI] trace: PNG 画像ファイルを指定してください。\n  修正方法: pxgraph trace assets/gem.png --out out/gem-traced.px.json\n");
    return 1;
  }
  if (!existsSync(file)) {
    process.stderr.write(`ERROR [E_IO] trace: 画像 "${file}" が見つかりません。\n  修正方法: パスを確認する。\n`);
    return 1;
  }

  try {
    const base = basename(file).replace(/\.png$/i, "");
    const text = tracePngToGraph(readFileSync(file), { frames, fps, tile, maxColors, name: base });
    const check = compileGraphText(text);
    if (!check.graph) {
      process.stderr.write(formatIssues(check.issues) + "\n");
      return 1;
    }
    const dest = resolve(outFile ?? `out/${base}.px.json`);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, text, "utf8");
    process.stdout.write(
      `PNG を逆変換しました: ${dest} (${check.graph.canvas.width}x${check.graph.canvas.height}, ${check.graph.canvas.frames}F, ${check.graph.palette.colors.size} 色)\n`,
    );
    return 0;
  } catch (err) {
    process.stderr.write(`ERROR [E_IMAGE] trace: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 非インターレース PNG であることを確認する。\n`);
    return 1;
  }
}

export function cmdImportAseprite(args: string[]): number {
  let file: string | undefined;
  let outFile: string | undefined;
  let maxColors = 48;
  let tile = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") outFile = args[++i];
    else if (a === "--max-colors") maxColors = Math.max(2, Number(args[++i]) || 48);
    else if (a === "--tile") tile = true;
    else if (!a.startsWith("-") && !file) file = a;
  }

  if (!file) {
    process.stderr.write("ERROR [E_CLI] import-aseprite: .aseprite / .ase ファイルを指定してください。\n  修正方法: pxgraph import-aseprite hero.aseprite --out out/hero.px.json\n");
    return 1;
  }
  if (!existsSync(file)) {
    process.stderr.write(`ERROR [E_IO] import-aseprite: ファイル "${file}" が見つかりません。\n  修正方法: パスを確認する。\n`);
    return 1;
  }

  try {
    const base = basename(file).replace(/\.(aseprite|ase)$/i, "");
    const text = importAsepriteToGraph(readFileSync(file), { name: base, maxColors, tile });
    const check = compileGraphText(text);
    if (!check.graph) {
      process.stderr.write(formatIssues(check.issues) + "\n");
      return 1;
    }
    const dest = resolve(outFile ?? `out/${base}.px.json`);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, text, "utf8");
    process.stdout.write(
      `Aseprite を取り込みました: ${dest} (${check.graph.canvas.width}x${check.graph.canvas.height}, ${check.graph.canvas.frames}F, ${check.graph.clips.size} clips, ${check.graph.palette.colors.size} 色)\n`,
    );
    return 0;
  } catch (err) {
    process.stderr.write(`ERROR [E_IO] import-aseprite: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 有効な .aseprite / .ase ファイルであることを確認する。\n`);
    return 1;
  }
}
