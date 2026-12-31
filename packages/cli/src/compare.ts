// Phase 34: `pxgraph compare <files|dirs...> --out <grid.png> [--mode peak|strip] [--all-variants] [--all-looks] [--all-directions] [--cols N] [--scale N] [--json]`
// 複数グラフ（およびバリアント・時代ルック・4 方向）を 1 枚の決定的比較グリッド PNG（暗＋明）＋ JSON へ出力する。

import {
  LOOK_PRESETS,
  PixelBuffer,
  compileGraphText,
  critiqueRender,
  renderGraph,
  scoreRender,
  type Direction4,
  type ImageLoader,
  type LookPreset,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, resolve } from "node:path";
import { collectTransitiveFileDeps, normalizePathKey, writeFileAtomic } from "./build-cache";
import { SheetCanvas, THEMES, type SheetTheme } from "./contact";
import { formatIssues } from "./format";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { expandGraphPaths } from "./pack";
import { decodePng, encodePng } from "./png";

export type CompareMode = "peak" | "strip";

export interface CompareJobOptions {
  readonly inputs: readonly string[];
  readonly outPath: string;
  readonly mode?: CompareMode;
  readonly allVariants?: boolean;
  readonly allLooks?: boolean;
  readonly allDirections?: boolean;
  readonly cols?: number;
  readonly scale?: number;
}

export interface CompareItemSummary {
  readonly label: string;
  readonly file: string;
  readonly variant?: string;
  readonly look?: LookPreset;
  readonly direction?: Direction4;
  readonly size: readonly [number, number];
  readonly frames: number;
  readonly fps: number;
  readonly loop: boolean;
  readonly peakFrame: number;
  readonly colors: number;
  readonly score: number;
  readonly grade: string;
  readonly critiqueGrade: string;
  readonly warnings: readonly string[];
}

export interface CompareJobSummary {
  readonly version: 1;
  readonly mode: CompareMode;
  readonly out: string;
  readonly light: string;
  readonly metaJson: string;
  readonly size: readonly [number, number];
  readonly cellSize: readonly [number, number];
  readonly scale: number;
  readonly count: number;
  readonly items: readonly CompareItemSummary[];
}

interface RenderedCompareEntry {
  readonly item: CompareItemSummary;
  readonly frames: readonly PixelBuffer[];
}

function makeImageLoader(graphPath: string): ImageLoader {
  const baseDir = dirname(resolve(graphPath));
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
    try {
      return decodePng(readFileSync(full));
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
}

function graphStem(filePath: string): string {
  const base = basename(filePath);
  if (base.endsWith(".px.json")) return base.slice(0, -".px.json".length);
  if (base.endsWith(".json")) return base.slice(0, -".json".length);
  return base;
}

function lightPathOf(outPath: string): string {
  const ext = extname(outPath);
  if (ext.toLowerCase() === ".png") return `${outPath.slice(0, -ext.length)}.light.png`;
  return `${outPath}.light.png`;
}

function jsonPathOf(outPath: string): string {
  const ext = extname(outPath);
  if (ext) return `${outPath.slice(0, -ext.length)}.json`;
  return `${outPath}.json`;
}

function selectPeakFrame(frames: readonly PixelBuffer[]): number {
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < frames.length; i++) {
    const buf = frames[i]!;
    let opaque = 0;
    for (let p = 3; p < buf.rgba.length; p += 4) {
      if (buf.rgba[p]! > 0) opaque++;
    }
    if (opaque > bestScore) {
      bestScore = opaque;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function selectStripIndices(frameCount: number, peakFrame: number): [number, number, number, number] {
  if (frameCount <= 1) return [0, 0, 0, 0];
  const last = frameCount - 1;
  const early = Math.min(last, Math.max(0, Math.round(peakFrame * 0.45)));
  const tail = Math.min(last, Math.max(peakFrame, Math.round(peakFrame + (last - peakFrame) * 0.6)));
  return [0, early, peakFrame, tail];
}

function chooseAutoScale(maxW: number, maxH: number, mode: CompareMode): number {
  const target = mode === "peak" ? 128 : 96;
  const maxDim = Math.max(1, maxW, maxH);
  return Math.max(1, Math.min(8, Math.floor(target / maxDim)));
}

function renderComparePeakGrid(
  entries: readonly RenderedCompareEntry[],
  maxW: number,
  maxH: number,
  scale: number,
  cols: number,
  themeMode: SheetTheme,
): { width: number; height: number; rgba: Uint8Array } {
  const theme = THEMES[themeMode];
  const pad = 12;
  const headerH = 22;
  const gapX = 12;
  const gapY = 14;
  const labelH = 16;
  const cellW = Math.max(maxW * scale, 92);
  const cellH = maxH * scale;
  const rows = Math.ceil(entries.length / cols);
  const totalW = pad * 2 + cols * cellW + Math.max(0, cols - 1) * gapX;
  const totalH = pad * 2 + headerH + rows * (cellH + labelH) + Math.max(0, rows - 1) * gapY;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  sc.drawText(pad, pad, `COMPARE PEAK (${entries.length}) ${scale}X`, theme.text, 2);

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (cellW + gapX);
    const y = pad + headerH + row * (cellH + labelH + gapY);

    sc.fillChecker(x, y, cellW, cellH, Math.max(4, scale), theme.checkerA, theme.checkerB);
    const frame = entry.frames[entry.item.peakFrame] ?? entry.frames[0]!;
    const drawW = frame.width * scale;
    const drawH = frame.height * scale;
    const ox = x + Math.floor((cellW - drawW) / 2);
    const oy = y + Math.floor((cellH - drawH) / 2);
    sc.blitScaled(frame, ox, oy, scale);

    const hasWarn = entry.item.warnings.length > 0;
    const borderCol = hasWarn ? ([235, 168, 52, 255] as const) : theme.border;
    sc.strokeRect(x - 1, y - 1, cellW + 2, cellH + 2, borderCol);

    const maxChars = Math.max(8, Math.floor(cellW / 4));
    const title = entry.item.label.length > maxChars ? `${entry.item.label.slice(0, maxChars - 1)}.` : entry.item.label;
    const sub = `${entry.item.size[0]}X${entry.item.size[1]} ${entry.item.score}${entry.item.grade}${hasWarn ? ` !${entry.item.warnings.length}` : ""}`;
    sc.drawText(x, y + cellH + 3, title, theme.text, 1);
    sc.drawText(x, y + cellH + 10, sub, hasWarn ? ([235, 168, 52, 255] as const) : theme.subText, 1);
  }

  return { width: sc.width, height: sc.height, rgba: sc.rgba };
}

function renderCompareStripGrid(
  entries: readonly RenderedCompareEntry[],
  maxW: number,
  maxH: number,
  scale: number,
  themeMode: SheetTheme,
): { width: number; height: number; rgba: Uint8Array } {
  const theme = THEMES[themeMode];
  const pad = 12;
  const headerH = 22;
  const labelH = 10;
  const cellGap = 6;
  const rowGap = 12;
  const cellW = maxW * scale;
  const cellH = maxH * scale;
  const stripW = 4 * cellW + 3 * cellGap;
  const maxLabelW = Math.max(
    120,
    ...entries.map((e) => `${e.item.label} ${e.item.score}${e.item.grade} ${e.item.size[0]}X${e.item.size[1]}`.length * 4),
  );
  const totalW = pad * 2 + Math.max(stripW, maxLabelW);
  const totalH = pad * 2 + headerH + entries.length * (labelH + cellH) + Math.max(0, entries.length - 1) * rowGap;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  sc.drawText(pad, pad, `COMPARE STRIP (${entries.length}) ${scale}X`, theme.text, 2);

  let y = pad + headerH;
  for (const entry of entries) {
    const hasWarn = entry.item.warnings.length > 0;
    const header = `${entry.item.label}  ${entry.item.score}${entry.item.grade}  ${entry.item.size[0]}X${entry.item.size[1]}${hasWarn ? `  !${entry.item.warnings.length}` : ""}`;
    sc.drawText(pad, y, header, hasWarn ? ([235, 168, 52, 255] as const) : theme.subText, 1);
    y += labelH;

    const indices = selectStripIndices(entry.frames.length, entry.item.peakFrame);
    for (let c = 0; c < indices.length; c++) {
      const fi = indices[c]!;
      const frame = entry.frames[fi] ?? entry.frames[0]!;
      const x = pad + c * (cellW + cellGap);
      sc.fillChecker(x, y, cellW, cellH, Math.max(4, scale), theme.checkerA, theme.checkerB);
      const ox = x + Math.floor((cellW - frame.width * scale) / 2);
      const oy = y + Math.floor((cellH - frame.height * scale) / 2);
      sc.blitScaled(frame, ox, oy, scale);
      sc.fillRect(x + 1, y + 1, `F${fi}`.length * 4 + 3, 7, theme.bg);
      sc.drawText(x + 2, y + 2, `F${fi}`, theme.text, 1);
      sc.strokeRect(x - 1, y - 1, cellW + 2, cellH + 2, theme.border);
    }
    y += cellH + rowGap;
  }

  return { width: sc.width, height: sc.height, rgba: sc.rgba };
}

/** 複数グラフ（＋variant / look / direction）を決定的に並列描画し、比較シート（暗/明）＆JSON を書き出す。 */
export function runCompareJob(options: CompareJobOptions): CompareJobSummary {
  const mode: CompareMode = options.mode ?? "peak";
  if (mode !== "peak" && mode !== "strip") {
    throw new Error(`--mode "${String(mode)}" は無効です（peak または strip を指定してください）。`);
  }
  const files = expandGraphPaths(options.inputs);
  if (files.length === 0) {
    throw new Error(`指定した場所にグラフファイル（*.px.json）が見つかりません。`);
  }

  const outPath = resolve(options.outPath);
  if (extname(outPath).toLowerCase() !== ".png") {
    throw new Error(`出力パス "${options.outPath}" は .png 拡張子で指定してください（例: out/compare.png）。`);
  }
  const lightPath = lightPathOf(outPath);
  const metaPath = jsonPathOf(outPath);

  const destinations = [outPath, lightPath, metaPath] as const;
  const destKeys = new Set<string>();
  for (const dest of destinations) {
    const key = normalizePathKey(dest);
    if (dest.toLowerCase().endsWith(".px.json")) {
      throw new Error(`出力パス "${dest}" がグラフ拡張子（.px.json）になるため拒否しました。別の出力名を指定してください。`);
    }
    if (destKeys.has(key)) {
      throw new Error(`出力パス "${dest}" が別の出力ファイルと衝突しています。出力名を変更してください。`);
    }
    destKeys.add(key);
    if (existsSync(dest) && statSync(dest).isDirectory()) {
      throw new Error(`出力パス "${dest}" はディレクトリのため書き込めません。`);
    }
  }

  // 全推移的依存ファイル（入力グラフ・extends・style・image.load 画像等）への上書きを防止
  const transitiveDeps = collectTransitiveFileDeps(files);
  const protectedKeys = new Set(transitiveDeps.map((p) => normalizePathKey(p)));
  for (const dest of destinations) {
    if (protectedKeys.has(normalizePathKey(dest))) {
      throw new Error(`出力パス "${dest}" が入力グラフまたは参照リソース（画像・親グラフ・スタイル）と同一のため上書きを拒否しました。`);
    }
  }

  // 同名ステムの衝突を親ディレクトリ名付きで区別
  const stemCounts = new Map<string, number>();
  for (const file of files) {
    const s = graphStem(resolve(file));
    stemCounts.set(s, (stemCounts.get(s) ?? 0) + 1);
  }

  const rendered: RenderedCompareEntry[] = [];

  for (const file of files) {
    const absFile = resolve(file);
    const text = readFileSync(absFile, "utf8");
    const rawStem = graphStem(absFile);
    const stem = (stemCounts.get(rawStem) ?? 0) > 1 ? `${basename(dirname(absFile))}/${rawStem}` : rawStem;
    const imgLoader = makeImageLoader(absFile);
    const styleLoader = makeStyleLoader(absFile);
    const graphLoader = makeGraphLoader(absFile);

    const probe = compileGraphText(text, {
      loadImage: imgLoader,
      loadStyle: styleLoader,
      loadGraph: graphLoader,
      basePath: absFile,
    });
    if (!probe.graph) {
      throw new Error(`${file} のコンパイルに失敗しました:\n${formatIssues(probe.issues)}`);
    }

    const variants: (string | undefined)[] =
      options.allVariants && probe.graph.variants.size > 0
        ? [undefined, ...probe.graph.variants.keys()]
        : [undefined];
    const looks: (LookPreset | undefined)[] = options.allLooks ? [...LOOK_PRESETS] : [undefined];
    const directions: (Direction4 | undefined)[] =
      options.allDirections && probe.graph.directions && probe.graph.directions.length > 0
        ? [...probe.graph.directions]
        : [undefined];

    for (const variant of variants) {
      for (const look of looks) {
        for (const direction of directions) {
          const compiled = compileGraphText(text, {
            loadImage: imgLoader,
            loadStyle: styleLoader,
            loadGraph: graphLoader,
            basePath: absFile,
            ...(variant ? { variant } : {}),
            ...(look ? { lookOverride: look } : {}),
            ...(direction ? { direction } : {}),
          });
          if (!compiled.graph) {
            throw new Error(`${file} のコンパイルに失敗しました:\n${formatIssues(compiled.issues)}`);
          }
          const g = compiled.graph;
          const res = renderGraph(g);
          const sc = scoreRender(g, res, compiled.issues);
          const cr = critiqueRender(g, res, compiled.issues);
          const peakFrame = selectPeakFrame(res.frames);

          const suffixParts: string[] = [];
          if (variant) suffixParts.push(variant);
          if (look && look !== "none") suffixParts.push(look);
          if (direction) suffixParts.push(direction);
          const label = suffixParts.length > 0 ? `${stem}:${suffixParts.join("/")}` : stem;
          const warnCodes = [
            ...new Set([
              ...compiled.issues.filter((i) => i.severity === "warning").map((i) => i.code),
              ...res.diagnostics.warnings.map((w) => w.code),
            ]),
          ];

          rendered.push({
            frames: res.frames,
            item: {
              label,
              file: basename(absFile),
              ...(variant ? { variant } : {}),
              ...(look ? { look } : {}),
              ...(direction ? { direction } : {}),
              size: [g.canvas.width, g.canvas.height],
              frames: res.frames.length,
              fps: g.canvas.fps,
              loop: g.canvas.loop,
              peakFrame,
              colors: res.diagnostics.totalColors,
              score: sc.total,
              grade: sc.grade,
              critiqueGrade: cr.grade,
              warnings: warnCodes,
            },
          });
        }
      }
    }
  }

  const maxW = Math.max(...rendered.map((r) => r.item.size[0]));
  const maxH = Math.max(...rendered.map((r) => r.item.size[1]));
  const scale = options.scale ?? chooseAutoScale(maxW, maxH, mode);
  const cols = options.cols ?? Math.min(4, Math.max(1, Math.ceil(Math.sqrt(rendered.length))));

  const dark =
    mode === "peak"
      ? renderComparePeakGrid(rendered, maxW, maxH, scale, cols, "dark")
      : renderCompareStripGrid(rendered, maxW, maxH, scale, "dark");
  const light =
    mode === "peak"
      ? renderComparePeakGrid(rendered, maxW, maxH, scale, cols, "light")
      : renderCompareStripGrid(rendered, maxW, maxH, scale, "light");

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileAtomic(outPath, encodePng(dark.width, dark.height, dark.rgba));
  writeFileAtomic(lightPath, encodePng(light.width, light.height, light.rgba));

  const summary: CompareJobSummary = {
    version: 1,
    mode,
    out: outPath,
    light: lightPath,
    metaJson: metaPath,
    size: [dark.width, dark.height],
    cellSize: [maxW, maxH],
    scale,
    count: rendered.length,
    items: rendered.map((r) => r.item),
  };
  writeFileAtomic(metaPath, JSON.stringify(summary, null, 2) + "\n");
  return summary;
}

export function cmdCompare(args: string[]): number {
  const inputs: string[] = [];
  let outPath = "out/compare.png";
  let mode: CompareMode = "peak";
  let allVariants = false;
  let allLooks = false;
  let allDirections = false;
  let cols: number | undefined;
  let scale: number | undefined;
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") {
      outPath = args[++i] ?? "";
      if (!outPath) {
        process.stderr.write("ERROR [E_CLI] --out: 出力 PNG パスを指定してください。\n  修正方法: --out out/compare.png\n");
        return 1;
      }
    } else if (a === "--mode") {
      const m = (args[++i] ?? "").trim().toLowerCase();
      if (m !== "peak" && m !== "strip") {
        process.stderr.write(`ERROR [E_CLI] --mode: "${m}" は無効です（peak または strip）。\n  修正方法: --mode peak または --mode strip を指定する。\n`);
        return 1;
      }
      mode = m;
    } else if (a === "--all-variants") {
      allVariants = true;
    } else if (a === "--all-looks") {
      allLooks = true;
    } else if (a === "--all-directions") {
      allDirections = true;
    } else if (a === "--cols") {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write("ERROR [E_CLI] --cols: 1〜16 の整数で指定してください。\n  修正方法: --cols 4\n");
        return 1;
      }
      cols = n;
    } else if (a === "--scale") {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 8) {
        process.stderr.write("ERROR [E_CLI] --scale: 1〜8 の整数で指定してください。\n  修正方法: --scale 4\n");
        return 1;
      }
      scale = n;
    } else if (a === "--json") {
      asJson = true;
    } else if (a.startsWith("-")) {
      process.stderr.write(`ERROR [E_CLI] compare: 未知のオプション "${a}" です。\n  修正方法: pxgraph compare <files|dirs...> --out out/compare.png [--mode peak|strip] [--all-variants] [--all-looks] [--all-directions] [--cols N] [--scale N] [--json]\n`);
      return 1;
    } else {
      inputs.push(a);
    }
  }

  if (inputs.length === 0) {
    process.stderr.write(
      "ERROR [E_CLI] compare: 比較するグラフファイルまたはフォルダを 1 つ以上指定してください。\n  修正方法: pxgraph compare examples/sword.px.json examples/slime.px.json --out out/compare.png\n",
    );
    return 1;
  }

  try {
    const summary = runCompareJob({
      inputs,
      outPath,
      mode,
      allVariants,
      allLooks,
      allDirections,
      ...(cols !== undefined ? { cols } : {}),
      ...(scale !== undefined ? { scale } : {}),
    });
    if (asJson) {
      process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
    } else {
      process.stdout.write(`compared ${summary.count} 件（mode=${summary.mode}、${summary.size[0]}x${summary.size[1]}、${summary.scale}x）\n`);
      process.stdout.write(`  暗背景: ${summary.out}\n`);
      process.stdout.write(`  明背景: ${summary.light}\n`);
      process.stdout.write(`  メタ JSON: ${summary.metaJson}\n`);
      for (const it of summary.items) {
        process.stdout.write(
          `  - ${it.label} | ${it.size[0]}x${it.size[1]} ${it.frames}f | score=${it.score}(${it.grade}) critique=${it.critiqueGrade} | colors=${it.colors}${it.warnings.length > 0 ? ` | warn=${it.warnings.join(",")}` : ""}\n`,
        );
      }
    }
    return 0;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_COMPARE] compare: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 入力グラフと出力パスを確認して再実行する。\n`,
    );
    return 1;
  }
}
