// R3: `pxgraph transitions` コマンドおよび MCP `px_transitions` 共有ランナー。
// 全クリップ中断遷移の監査シート PNG・ハブ＆スメアアトラス PNG・ランタイム遷移マニフェスト JSON を書き出す。

import {
  analyzeGraphTransitions,
  isDirection4,
  isLookPreset,
  LOOK_PRESETS,
  packSheet,
  PixelBuffer,
  VALID_DIRECTIONS,
  type CompileOptions,
  type Direction4,
  type LookPreset,
  type Rgba,
  type TransitionAnalysisResult,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { makeImageLoader } from "./operations/define";
import { encodePng } from "./png";

export interface TransitionsJobOptions {
  file: string;
  outDir?: string;
  /** false を指定するとディスクへ書き出さずメモリ内 PNG のみ返す（MCP 既定）。既定 true。 */
  writeOutputs?: boolean;
  top?: number;
  variant?: string;
  direction?: Direction4;
  style?: string;
  look?: LookPreset;
  strict?: boolean;
}

export interface TransitionsJobResult {
  ok: boolean;
  file: string;
  clipCount: number;
  totalPairs: number;
  coveredPairs: number;
  uncoveredHighCostCount: number;
  maxRawCost: number;
  maxMitigatedCost: number;
  contactSheetPath: string | null;
  atlasSheetPath: string | null;
  manifestPath: string | null;
  /** メモリ内生成済み監査シート PNG（MCP インライン返却用、JSON 出力時は除外可能） */
  contactSheetPng?: Uint8Array;
  worstPairs: ReadonlyArray<{
    from: string;
    to: string;
    rawCost: number;
    mitigatedCost: number;
    via: string;
    covered: boolean;
  }>;
  recommendedHubs: TransitionAnalysisResult["recommendedHubs"];
}

function drawCellScaled(
  dst: PixelBuffer,
  src: PixelBuffer,
  ox: number,
  oy: number,
  scale: number,
): void {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const sp = (y * src.width + x) * 4;
      if (src.rgba[sp + 3]! === 0) continue;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const dx = ox + x * scale + sx;
          const dy = oy + y * scale + sy;
          if (dx < 0 || dx >= dst.width || dy < 0 || dy >= dst.height) continue;
          const dp = (dy * dst.width + dx) * 4;
          dst.rgba[dp] = src.rgba[sp]!;
          dst.rgba[dp + 1] = src.rgba[sp + 1]!;
          dst.rgba[dp + 2] = src.rgba[sp + 2]!;
          dst.rgba[dp + 3] = 255;
        }
      }
    }
  }
}

function fillRectRgba(dst: PixelBuffer, x0: number, y0: number, w: number, h: number, col: Rgba): void {
  for (let y = y0; y < y0 + h; y++) {
    if (y < 0 || y >= dst.height) continue;
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || x >= dst.width) continue;
      const p = (y * dst.width + x) * 4;
      dst.rgba[p] = col[0];
      dst.rgba[p + 1] = col[1];
      dst.rgba[p + 2] = col[2];
      dst.rgba[p + 3] = col[3];
    }
  }
}

/** ワースト N 遷移ペアの 3 コマ比較監査シート（FROM | BRIDGE | TO + コストバー）を生成する。 */
export function buildTransitionsContactSheet(result: TransitionAnalysisResult): PixelBuffer {
  const rows = result.worstPairs;
  const cw = Math.max(8, result.manifest.canvas.width);
  const ch = Math.max(8, result.manifest.canvas.height);
  const scale = cw <= 32 ? 4 : cw <= 64 ? 3 : 2;
  const cellW = cw * scale;
  const cellH = ch * scale;
  const pad = 10;
  const barH = 8;
  const rowH = cellH + barH + pad;
  const totalW = pad + (cellW + pad) * 3;
  const totalH = Math.max(rowH + pad, pad + rows.length * rowH);
  const out = new PixelBuffer(totalW, totalH);
  fillRectRgba(out, 0, 0, totalW, totalH, [20, 22, 32, 255]);

  for (let ri = 0; ri < rows.length; ri++) {
    const pair = rows[ri]!;
    const y0 = pad + ri * rowH;
    const xFrom = pad;
    const xBridge = pad + cellW + pad;
    const xTo = pad + (cellW + pad) * 2;

    // セル背景（暗チェッカー代替の落ち着いたパネル）
    fillRectRgba(out, xFrom, y0, cellW, cellH, [32, 36, 48, 255]);
    fillRectRgba(out, xBridge, y0, cellW, cellH, pair.bridgeBuffer ? [36, 44, 58, 255] : [28, 28, 36, 255]);
    fillRectRgba(out, xTo, y0, cellW, cellH, [32, 36, 48, 255]);

    drawCellScaled(out, pair.fromBuffer, xFrom, y0, scale);
    if (pair.bridgeBuffer) {
      drawCellScaled(out, pair.bridgeBuffer, xBridge, y0, scale);
    } else {
      // direct（未中継）は中央に細い赤クロスを表示
      const cx = xBridge + Math.floor(cellW / 2);
      const cy = y0 + Math.floor(cellH / 2);
      fillRectRgba(out, cx - 6, cy - 1, 13, 3, [140, 56, 68, 255]);
    }
    drawCellScaled(out, pair.toBuffer, xTo, y0, scale);

    // コストバー（rawCost を灰背景上に表示し、mitigatedCost を色分けバーで描画）
    const barW = totalW - pad * 2;
    const barY = y0 + cellH + 2;
    fillRectRgba(out, pad, barY, barW, barH - 2, [40, 44, 58, 255]);
    const rawW = Math.round((Math.min(100, pair.rawCost) / 100) * barW);
    fillRectRgba(out, pad, barY, rawW, barH - 2, [96, 84, 112, 255]);
    const mitW = Math.round((Math.min(100, pair.mitigatedCost) / 100) * barW);
    const barCol: Rgba =
      pair.mitigatedCost < 35
        ? [80, 212, 132, 255]
        : pair.mitigatedCost < 55
          ? [248, 192, 64, 255]
          : [236, 76, 88, 255];
    fillRectRgba(out, pad, barY, mitW, barH - 2, barCol);
  }
  return out;
}

function stripPxExt(file: string): string {
  const b = basename(file);
  if (b.endsWith(".px.json")) return b.slice(0, -8);
  const dot = b.lastIndexOf(".");
  return dot > 0 ? b.slice(0, dot) : b;
}

export function runTransitionsJob(opts: TransitionsJobOptions): TransitionsJobResult {
  const absFile = resolve(opts.file);
  if (!existsSync(absFile)) {
    throw new Error(`ファイルが見つかりません: ${absFile}`);
  }
  if (opts.direction !== undefined && !isDirection4(opts.direction)) {
    throw new Error(`未対応の direction "${String(opts.direction)}" です（指定可能: ${VALID_DIRECTIONS.join(", ")}）。`);
  }
  if (opts.look !== undefined && !isLookPreset(opts.look)) {
    throw new Error(`未対応の look "${String(opts.look)}" です（指定可能: ${LOOK_PRESETS.join(", ")}）。`);
  }
  if (opts.top !== undefined && (!Number.isInteger(opts.top) || opts.top < 1 || opts.top > 64)) {
    throw new Error(`top は 1〜64 の整数で指定してください（指定値: ${String(opts.top)}）。`);
  }
  const text = readFileSync(absFile, "utf8");
  const resolvedStyle = opts.style ? resolve(opts.style) : undefined;
  const compileOpts: CompileOptions = {
    basePath: absFile,
    loadImage: makeImageLoader(absFile),
    loadStyle: makeStyleLoader(absFile),
    loadGraph: makeGraphLoader(absFile),
    ...(opts.variant ? { variant: opts.variant } : {}),
    ...(opts.direction ? { direction: opts.direction } : {}),
    ...(resolvedStyle ? { styleOverride: resolvedStyle } : {}),
    ...(opts.look ? { lookOverride: opts.look } : {}),
  };

  const analysis = analyzeGraphTransitions(text, compileOpts, { topN: opts.top ?? 12 });
  if (analysis.issues.some((i) => i.severity === "error")) {
    throw new Error(analysis.issues.filter((i) => i.severity === "error").map((i) => `${i.code}: ${i.message}`).join("\n"));
  }

  const shouldWrite = opts.writeOutputs !== false;
  const contactBuf = buildTransitionsContactSheet(analysis);
  const contactSheetPng = encodePng(contactBuf.width, contactBuf.height, contactBuf.rgba);

  let contactSheetPath: string | null = null;
  let atlasSheetPath: string | null = null;
  let manifestPath: string | null = null;

  if (shouldWrite) {
    const outDir = resolve(opts.outDir ?? join(resolve("."), "out"));
    mkdirSync(outDir, { recursive: true });
    const baseName = stripPxExt(absFile);

    contactSheetPath = join(outDir, `${baseName}.transitions.contact.png`);
    writeFileSync(contactSheetPath, contactSheetPng);

    if (analysis.atlasFrames.length > 0) {
      const packed = packSheet([...analysis.atlasFrames], 0, 0, 1);
      atlasSheetPath = join(outDir, `${baseName}.transitions.sheet.png`);
      writeFileSync(atlasSheetPath, encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba));
    }

    manifestPath = join(outDir, `${baseName}.transitions.json`);
    const jsonPayload = {
      ...analysis.manifest,
      audit: {
        totalPairs: analysis.totalPairs,
        coveredPairs: analysis.coveredPairs,
        uncoveredHighCostCount: analysis.uncoveredHighCostCount,
        maxRawCost: analysis.maxRawCost,
        maxMitigatedCost: analysis.maxMitigatedCost,
        recommendedHubs: analysis.recommendedHubs,
        worstPairs: analysis.worstPairs.map((p) => ({
          from: `${p.fromClip}[${p.fromFrame}]`,
          to: `${p.toClip}[${p.toFrame}]`,
          rawCost: p.rawCost,
          mitigatedCost: p.mitigatedCost,
          silhouetteJump: p.silhouetteJump,
          comJump: p.comJump,
          volumeSwing: p.volumeSwing,
          socketJump: p.socketJump,
          via: p.via,
          bridgeFrames: p.bridgeFrames,
          logic: p.logic,
          covered: p.covered,
        })),
      },
    };
    writeFileSync(manifestPath, `${JSON.stringify(jsonPayload, null, 2)}\n`, "utf8");
  }

  const ok = !opts.strict || analysis.uncoveredHighCostCount === 0;
  return {
    ok,
    file: absFile,
    clipCount: analysis.clipNames.length,
    totalPairs: analysis.totalPairs,
    coveredPairs: analysis.coveredPairs,
    uncoveredHighCostCount: analysis.uncoveredHighCostCount,
    maxRawCost: analysis.maxRawCost,
    maxMitigatedCost: analysis.maxMitigatedCost,
    contactSheetPath,
    atlasSheetPath,
    manifestPath,
    contactSheetPng,
    worstPairs: analysis.worstPairs.map((p) => ({
      from: `${p.fromClip}[${p.fromFrame}]`,
      to: `${p.toClip}[${p.toFrame}]`,
      rawCost: p.rawCost,
      mitigatedCost: p.mitigatedCost,
      via: p.via,
      covered: p.covered,
    })),
    recommendedHubs: analysis.recommendedHubs,
  };
}

export function cmdTransitions(args: string[]): number {
  let file = "";
  let outDir: string | undefined;
  let top = 12;
  let variant: string | undefined;
  let direction: Direction4 | undefined;
  let style: string | undefined;
  let look: LookPreset | undefined;
  let strict = false;
  let asJson = false;

  const takeValue = (flag: string, nextVal: string | undefined): string | null => {
    if (!nextVal || nextVal.startsWith("-")) {
      console.error(`ERROR [E_CLI] transitions: ${flag} の値が指定されていません。`);
      return null;
    }
    return nextVal;
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") {
      const v = takeValue(a, args[++i]);
      if (v === null) return 1;
      outDir = v;
    } else if (a === "--top") {
      const v = takeValue(a, args[++i]);
      if (v === null) return 1;
      if (!/^\d+$/.test(v)) {
        console.error(`ERROR [E_CLI] transitions: --top は 1〜64 の整数で指定してください（指定値: "${v}"）。`);
        return 1;
      }
      const parsed = Number(v);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 64) {
        console.error(`ERROR [E_CLI] transitions: --top は 1〜64 の整数で指定してください（指定値: ${v}）。`);
        return 1;
      }
      top = parsed;
    } else if (a === "--variant") {
      const v = takeValue(a, args[++i]);
      if (v === null) return 1;
      variant = v;
    } else if (a === "--direction") {
      const v = takeValue(a, args[++i]);
      if (v === null) return 1;
      if (!isDirection4(v)) {
        console.error(`ERROR [E_CLI] transitions: 未対応の --direction "${v}" です（指定可能: ${VALID_DIRECTIONS.join(", ")}）。`);
        return 1;
      }
      direction = v;
    } else if (a === "--style") {
      const v = takeValue(a, args[++i]);
      if (v === null) return 1;
      style = v;
    } else if (a === "--look") {
      const v = takeValue(a, args[++i]);
      if (v === null) return 1;
      if (!isLookPreset(v)) {
        console.error(`ERROR [E_CLI] transitions: 未対応の --look "${v}" です（指定可能: ${LOOK_PRESETS.join(", ")}）。`);
        return 1;
      }
      look = v;
    } else if (a === "--strict") {
      strict = true;
    } else if (a === "--json") {
      asJson = true;
    } else if (!a.startsWith("-") && !file) {
      file = a;
    } else {
      console.error(`ERROR [E_CLI] transitions: 未知または不完全な引数 "${a}"`);
      return 1;
    }
  }

  if (!file) {
    console.error("ERROR [E_CLI] 使い方: pxgraph transitions <file.px.json> [--out <dir>] [--top 12] [--strict] [--json]");
    return 1;
  }

  try {
    const res = runTransitionsJob({
      file,
      ...(outDir ? { outDir } : {}),
      writeOutputs: true,
      top,
      ...(variant ? { variant } : {}),
      ...(direction ? { direction } : {}),
      ...(style ? { style } : {}),
      ...(look ? { look } : {}),
      strict,
    });
    const { contactSheetPng: _omitPng, ...publicRes } = res;
    if (asJson) {
      console.log(JSON.stringify(publicRes, null, 2));
    } else {
      const summary = `${res.clipCount} clips, ${res.totalPairs} pairs (covered=${res.coveredPairs}, uncoveredHigh=${res.uncoveredHighCostCount}, maxRaw=${res.maxRawCost}, maxMitigated=${res.maxMitigatedCost})`;
      if (res.ok) {
        console.log(`OK transitions: ${summary}`);
      } else {
        console.error(`ERROR [E_STRICT] transitions: 未カバー高コスト遷移が ${res.uncoveredHighCostCount} 件残っています（${summary}）`);
      }
      if (res.contactSheetPath) console.log(`  contact:  ${res.contactSheetPath}`);
      if (res.atlasSheetPath) console.log(`  atlas:    ${res.atlasSheetPath}`);
      if (res.manifestPath) console.log(`  manifest: ${res.manifestPath}`);
    }
    return res.ok ? 0 : 1;
  } catch (err) {
    console.error(`ERROR [E_TRANSITION] ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}
