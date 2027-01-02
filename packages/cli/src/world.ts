// `pxgraph check-world <dir>` — プロジェクト横断「世界観・比率・パレット・光源」一括検査＆1:1 スケール並べ比較シート（Phase 8）。

import {
  colorDistSq,
  compileGraphText,
  evalVarsForFrame,
  formatHexColor,
  parseHexColor,
  renderGraph,
  scoreRender,
  type CompiledGraph,
  type ImageLoader,
  type PixelBuffer,
  type Rgba,
  type Vec2,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { SheetCanvas, THEMES, type SheetTheme } from "./contact";
import { isAssetGraphFile, makeGraphLoader, makeStyleLoader } from "./loaders";
import { decodePng, encodePng } from "./png";

export interface WorldAssetSummary {
  name: string;
  file: string;
  category: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  tile: boolean;
  isAutotile: boolean;
  colors: number;
  score: number;
  grade: string;
  lightDir: string | null;
  outlinePolicy: string | null;
  anchorBottomOffset: number;
  styleName: string | null;
  paletteCompliance: number | null;
  offStyleColors: string[];
  errors: number;
  warnings: number;
}

export interface WorldIssue {
  severity: "warning" | "info";
  code: "W_WORLD_LIGHT" | "W_WORLD_OUTLINE" | "W_WORLD_PALETTE" | "W_WORLD_FPS" | "W_WORLD_ANCHOR";
  asset: string;
  message: string;
  hint: string;
}

export interface WorldCheckReport {
  dir: string;
  assetCount: number;
  averageScore: number;
  totalUniqueColors: number;
  dominantLight: string | null;
  dominantOutline: string | null;
  styleFile: string | null;
  assets: WorldAssetSummary[];
  issues: WorldIssue[];
}

interface LineupEntry {
  summary: WorldAssetSummary;
  frame0: PixelBuffer;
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

function collectPxFiles(target: string): string[] {
  const abs = resolve(target);
  if (statSync(abs).isFile()) return [abs];
  const out: string[] = [];
  const walk = (cur: string) => {
    for (const entry of readdirSync(cur, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "out" || entry.name.startsWith(".")) continue;
        walk(full);
      } else if (isAssetGraphFile(entry.name)) {
        out.push(full);
      }
    }
  };
  walk(abs);
  return out;
}

function inferCategory(name: string, graph: CompiledGraph, isAutotile: boolean): string {
  const dash = name.indexOf("-");
  if (dash > 0) {
    const prefix = name.slice(0, dash);
    if (["char", "prop", "item", "vfx", "ui", "tile", "bg"].includes(prefix)) return prefix;
  }
  if (graph.parallax.length > 0) return "bg";
  if (isAutotile || graph.canvas.tile) return "tile";
  if ([...graph.nodes.values()].some((n) => n.type === "draw.nineSlice" || n.type === "draw.text" || n.type === "draw.dialogue")) return "ui";
  if ([...graph.nodes.values()].some((n) => n.type.startsWith("vfx."))) return "vfx";
  if (graph.canvas.frames > 1) return "char";
  return "prop";
}

function extractLightAndOutline(graph: CompiledGraph): { lightDir: string | null; outlinePolicy: string | null; isAutotile: boolean } {
  const paramMap = new Map<string, number | boolean | Vec2 | Rgba>();
  for (const [k, def] of graph.params) paramMap.set(k, def.value);
  const evalCtx = evalVarsForFrame(graph.canvas, paramMap, graph.palette, graph.vars, graph.varOrder, 0);

  let lightDir: string | null = null;
  let outlinePolicy: string | null = null;
  let isAutotile = false;

  for (const node of graph.nodes.values()) {
    if (node.type === "pattern.autotile") isAutotile = true;
    if (node.type === "pixel.shade" && lightDir === null) {
      const resolver = node.params.get("light");
      if (resolver) {
        const v = resolver(evalCtx) as Vec2;
        lightDir = `[${Math.round(v[0] * 10) / 10},${Math.round(v[1] * 10) / 10}]`;
      }
    }
    if (node.type === "pixel.outline" && outlinePolicy === null) {
      const modeR = node.params.get("mode");
      const connR = node.params.get("connectivity");
      const mode = modeR ? String(modeR(evalCtx)) : "selective";
      const conn = connR ? String(connR(evalCtx)) : "4";
      outlinePolicy = `${mode}/conn${conn}`;
    }
  }
  return { lightDir, outlinePolicy, isAutotile };
}

function extractStyleColors(styleFile: string): Rgba[] {
  const dummy = JSON.stringify({
    version: 1,
    style: styleFile,
    canvas: { size: [8, 8], frames: 1, fps: 8, loop: false, tile: false },
    nodes: {
      r: { type: "draw.rect", x: 0, y: 0, w: 4, h: 4, color: "#000000" },
      out: { type: "output.sheet", in: "r" },
    },
  });
  const compiled = compileGraphText(dummy, { loadStyle: makeStyleLoader(styleFile) });
  if (!compiled.graph) return [];
  const list: Rgba[] = [];
  for (const c of compiled.graph.palette.colors.values()) if (c[3] > 0) list.push(c);
  for (const r of compiled.graph.palette.ramps.values()) {
    for (const c of r.colors) if (c[3] > 0) list.push(c);
  }
  return list;
}

const CATEGORY_ORDER = ["char", "prop", "item", "vfx", "ui", "tile", "bg"];

/**
 * 全素材を 1:1 実寸スケール（共通ズーム倍率・共通接地ライン）で横並びにした世界観比較シートを生成する。
 */
export function buildWorldLineupSheet(
  entries: readonly LineupEntry[],
  themeName: SheetTheme,
  title: string,
): { width: number; height: number; rgba: Uint8Array } {
  const theme = THEMES[themeName];
  const pad = 16;
  const headerH = 26;
  const scale = 3; // 全素材を共通 3x 実寸比で並べる（等身・線幅・明度差が一目で分かる）
  const slotGap = 14;
  const rowGap = 18;
  const catLabelH = 14;
  const captionH = 16;

  // オートタイル全展開（192x64 等）は横幅が極端に大きいため、中央の代表的な 1 タイル群（最大 96px）に収めるか別行へ
  const byCat = new Map<string, LineupEntry[]>();
  for (const e of entries) {
    const list = byCat.get(e.summary.category) ?? [];
    list.push(e);
    byCat.set(e.summary.category, list);
  }

  interface RowLayout {
    category: string;
    items: Array<{ entry: LineupEntry; dispW: number; dispH: number; slotW: number }>;
    maxH: number;
    rowW: number;
  }

  const rows: RowLayout[] = [];
  const maxRowWidth = 1080;

  for (const cat of CATEGORY_ORDER) {
    const list = byCat.get(cat);
    if (!list || list.length === 0) continue;

    let curItems: RowLayout["items"] = [];
    let curW = 0;
    let curMaxH = 0;

    const flush = (labelSuffix: string) => {
      if (curItems.length === 0) return;
      rows.push({
        category: `${cat.toUpperCase()}${labelSuffix}`,
        items: curItems,
        maxH: curMaxH,
        rowW: curW,
      });
      curItems = [];
      curW = 0;
      curMaxH = 0;
    };

    let partIdx = 0;
    for (const entry of list) {
      // 全展開オートタイルシートは一覧性を保つため 1X/2X で収め、それ以外の全素材は厳密 3X 共通比で並べる
      const itemScale = entry.summary.isAutotile
        ? entry.frame0.width > 96
          ? 1
          : 2
        : scale;
      const dispW = entry.frame0.width * itemScale;
      const dispH = entry.frame0.height * itemScale;
      const shortName = entry.summary.name.replace(/^[a-z]+-/, "").slice(0, 18);
      const scaleTag = itemScale !== scale ? ` ${itemScale}X` : "";
      const sizeText = `${entry.summary.width}X${entry.summary.height} ${entry.summary.colors}C${scaleTag}`;
      const labelW = Math.max(shortName.length, sizeText.length) * 4 + 4;
      const slotW = Math.max(dispW + 6, labelW, 48);
      if (curItems.length > 0 && curW + slotGap + slotW > maxRowWidth) {
        flush(partIdx > 0 ? ` (${partIdx + 1})` : "");
        partIdx++;
      }
      if (curItems.length > 0) curW += slotGap;
      curItems.push({ entry, dispW, dispH, slotW });
      curW += slotW;
      if (dispH > curMaxH) curMaxH = dispH;
    }
    flush(partIdx > 0 ? ` (${partIdx + 1})` : "");
  }

  const contentW = Math.max(360, ...rows.map((r) => r.rowW));
  let totalH = pad * 2 + headerH;
  for (let i = 0; i < rows.length; i++) {
    totalH += catLabelH + rows[i]!.maxH + 8 + captionH + (i < rows.length - 1 ? rowGap : 0);
  }
  const totalW = pad * 2 + contentW;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  sc.drawText(pad, pad, title, theme.text, 2);

  let y = pad + headerH;
  const floorCol: Rgba = themeName === "dark" ? [86, 104, 142, 180] : [136, 148, 174, 200];

  for (const row of rows) {
    sc.drawText(pad, y, `${row.category} (1:1 SCALE ${scale}X)`, theme.subText, 1);
    y += catLabelH;

    const panelH = row.maxH + 8;
    const floorY = y + panelH - 4;
    sc.fillRect(pad, y, contentW, panelH, theme.panelBg);
    sc.strokeRect(pad, y, contentW, panelH, theme.border);
    // 共通接地ライン（全キャラ・プロップの底辺を揃えて比率を直視する）
    sc.fillRect(pad + 1, floorY, contentW - 2, 1, floorCol);

    let x = pad + 4;
    for (const item of row.items) {
      const itemScale = item.entry.summary.isAutotile
        ? item.entry.frame0.width > 96
          ? 1
          : 2
        : scale;
      const dx = x + Math.floor((item.slotW - item.dispW) / 2);
      const dy = floorY - item.dispH;
      sc.blitScaled(item.entry.frame0, dx, dy, itemScale);

      const shortName = item.entry.summary.name.replace(/^[a-z]+-/, "").slice(0, 18);
      const scaleTag = itemScale !== scale ? ` ${itemScale}X` : "";
      const sizeStr = `${item.entry.summary.width}X${item.entry.summary.height} ${item.entry.summary.colors}C${scaleTag}`;
      sc.drawText(x, y + panelH + 3, shortName, theme.text, 1);
      sc.drawText(x, y + panelH + 10, sizeStr, theme.subText, 1);
      x += item.slotW + slotGap;
    }

    y += panelH + captionH + rowGap;
  }

  return { width: sc.width, height: sc.height, rgba: sc.rgba };
}

export function analyzeWorld(
  targetDir: string,
  options?: { styleFile?: string },
): { report: WorldCheckReport; entries: LineupEntry[] } {
  const absTarget = resolve(targetDir);
  const files = collectPxFiles(absTarget);

  // 共有スタイルファイルの自動検出（--style 優先、なければディレクトリ直下の pxgraph.style.json）
  let styleFile: string | null = null;
  if (options?.styleFile) {
    styleFile = resolve(options.styleFile);
  } else {
    const candidate = statSync(absTarget).isDirectory()
      ? join(absTarget, "pxgraph.style.json")
      : join(dirname(absTarget), "pxgraph.style.json");
    if (existsSync(candidate)) styleFile = candidate;
  }
  const styleColors = styleFile && existsSync(styleFile) ? extractStyleColors(styleFile) : [];

  const entries: LineupEntry[] = [];
  const allColors = new Set<string>();
  const lightCounts = new Map<string, number>();
  const outlineCounts = new Map<string, number>();

  for (const full of files) {
    const text = readFileSync(full, "utf8");
    const compiled = compileGraphText(text, {
      loadImage: makeImageLoader(full),
      loadStyle: makeStyleLoader(full),
      loadGraph: makeGraphLoader(full),
      basePath: resolve(full),
    });
    const baseName = basename(full).replace(/\.px\.json$/, "");
    const rel = relative(process.cwd(), full) || basename(full);
    const errs = compiled.issues.filter((i) => i.severity === "error").length;

    if (!compiled.graph) {
      continue;
    }
    const g = compiled.graph;
    const res = renderGraph(g);
    const sc = scoreRender(g, res, compiled.issues);
    const warns = compiled.issues.filter((i) => i.severity === "warning").length + res.diagnostics.warnings.length;
    const { lightDir, outlinePolicy, isAutotile } = extractLightAndOutline(g);
    const category = inferCategory(baseName, g, isAutotile);

    if (lightDir) lightCounts.set(lightDir, (lightCounts.get(lightDir) ?? 0) + 1);
    if (outlinePolicy) outlineCounts.set(outlinePolicy, (outlineCounts.get(outlinePolicy) ?? 0) + 1);
    for (const hex of res.diagnostics.allColorsHex) allColors.add(hex);

    // 共有スタイルパレット準拠率（距離しきい値内で一致とみなす）
    let paletteCompliance: number | null = null;
    const offStyleColors: string[] = [];
    if (styleColors.length > 0 && res.diagnostics.allColorsHex.length > 0) {
      let matched = 0;
      for (const hex of res.diagnostics.allColorsHex) {
        const parsed = parseHexColor(hex);
        if (!parsed || parsed[3] < 255) {
          matched++;
          continue;
        }
        let bestD = Infinity;
        for (const scCol of styleColors) {
          const d = colorDistSq(parsed, scCol);
          if (d < bestD) bestD = d;
        }
        // 約 32 RGB 距離以内ならスタイル同系色とみなす
        if (bestD <= 9000) {
          matched++;
        } else {
          offStyleColors.push(formatHexColor(parsed));
        }
      }
      paletteCompliance = Number((matched / res.diagnostics.allColorsHex.length).toFixed(2));
    }

    const summary: WorldAssetSummary = {
      name: baseName,
      file: rel,
      category,
      width: g.canvas.width,
      height: g.canvas.height,
      frames: g.canvas.frames,
      fps: g.canvas.fps,
      tile: g.canvas.tile,
      isAutotile,
      colors: res.diagnostics.totalColors,
      score: sc.total,
      grade: sc.grade,
      lightDir,
      outlinePolicy,
      anchorBottomOffset: g.canvas.height - 1 - Math.round(g.canvas.anchor[1]),
      styleName: g.styleName ?? null,
      paletteCompliance,
      offStyleColors,
      errors: errs,
      warnings: warns,
    };
    entries.push({ summary, frame0: res.frames[0]! });
  }

  // 最頻の光源方向・アウトライン方針を算出して逸脱を検出
  const dominant = (m: Map<string, number>): string | null => {
    let best: string | null = null;
    let bestN = 0;
    for (const [k, n] of m) {
      if (n > bestN) {
        bestN = n;
        best = k;
      }
    }
    return best;
  };
  const dominantLight = dominant(lightCounts);
  const dominantOutline = dominant(outlineCounts);

  const issues: WorldIssue[] = [];
  for (const e of entries) {
    const s = e.summary;
    if (dominantLight && s.lightDir && s.lightDir !== dominantLight) {
      issues.push({
        severity: "warning",
        code: "W_WORLD_LIGHT",
        asset: s.name,
        message: `光源方向が ${s.lightDir} で、プロジェクト標準 (${dominantLight}) と異なります。`,
        hint: `pixel.shade の light を ${dominantLight} にそろえるか、共有スタイル pxgraph.style.json の defaults.shade を使う。`,
      });
    }
    if (dominantOutline && s.outlinePolicy && s.outlinePolicy !== dominantOutline) {
      issues.push({
        severity: "info",
        code: "W_WORLD_OUTLINE",
        asset: s.name,
        message: `輪郭方針が ${s.outlinePolicy} で、プロジェクト多数派 (${dominantOutline}) と異なります。`,
        hint: `意図的な演出でなければ pixel.outline の mode/connectivity を ${dominantOutline} に統一する。`,
      });
    }
    if (s.paletteCompliance !== null && s.paletteCompliance < 0.5 && s.styleName !== null) {
      issues.push({
        severity: "warning",
        code: "W_WORLD_PALETTE",
        asset: s.name,
        message: `共有スタイル準拠率が ${Math.round(s.paletteCompliance * 100)}% と低めです（乖離色: ${s.offStyleColors.slice(0, 4).join(", ")}）。`,
        hint: "pxgraph.style.json のマスターパレットまたは pxgraph recolor で色調をそろえる。",
      });
    }
  }

  const avgScore =
    entries.length > 0
      ? Math.round(entries.reduce((acc, e) => acc + e.summary.score, 0) / entries.length)
      : 0;

  return {
    report: {
      dir: targetDir,
      assetCount: entries.length,
      averageScore: avgScore,
      totalUniqueColors: allColors.size,
      dominantLight,
      dominantOutline,
      styleFile: styleFile ? relative(process.cwd(), styleFile) || basename(styleFile) : null,
      assets: entries.map((e) => e.summary),
      issues,
    },
    entries,
  };
}

export function cmdCheckWorld(args: string[]): number {
  let targetDir = "samples";
  let outDir = "out/world-check";
  let styleFile: string | undefined;
  let asJson = false;
  let strict = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") outDir = args[++i] ?? outDir;
    else if (a === "--style") styleFile = args[++i];
    else if (a === "--json") asJson = true;
    else if (a === "--strict") strict = true;
    else if (!a.startsWith("-")) targetDir = a;
  }

  if (!existsSync(targetDir)) {
    process.stderr.write(`ERROR [E_IO] check-world: 対象フォルダ "${targetDir}" が見つかりません。\n  修正方法: pxgraph check-world samples/ --out out/world-check\n`);
    return 1;
  }

  const { report, entries } = analyzeWorld(targetDir, { ...(styleFile ? { styleFile } : {}) });
  if (entries.length === 0) {
    process.stderr.write(`ERROR [E_IO] check-world: "${targetDir}" に有効な *.px.json が見つかりません。\n  修正方法: グラフファイルのあるフォルダを指定する。\n`);
    return 1;
  }

  const resolvedOut = resolve(outDir);
  mkdirSync(resolvedOut, { recursive: true });
  const dark = buildWorldLineupSheet(entries, "dark", `WORLD LINEUP (${entries.length} ASSETS)`);
  const light = buildWorldLineupSheet(entries, "light", `WORLD LINEUP (${entries.length} ASSETS)`);
  const darkPath = join(resolvedOut, "world-lineup.contact.png");
  const lightPath = join(resolvedOut, "world-lineup.contact.light.png");
  const jsonPath = join(resolvedOut, "world-report.json");
  writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
  writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
  writeFileSync(jsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");

  if (asJson) {
    process.stdout.write(JSON.stringify({ ...report, lineupDark: darkPath, lineupLight: lightPath }, null, 2) + "\n");
  } else {
    process.stdout.write(
      `世界観一貫性レポート (${targetDir}) — ${report.assetCount} 素材 | 平均スコア ${report.averageScore}/100 | 合計固有色 ${report.totalUniqueColors}\n`,
    );
    process.stdout.write(
      `標準光源: ${report.dominantLight ?? "-"} | 標準輪郭: ${report.dominantOutline ?? "-"} | 共有スタイル: ${report.styleFile ?? "(未設定)"}\n`,
    );
    if (report.issues.length === 0) {
      process.stdout.write("一貫性チェック: 逸脱なし（良好）\n");
    } else {
      for (const iss of report.issues) {
        process.stdout.write(`${iss.severity.toUpperCase()} [${iss.code}] ${iss.asset}: ${iss.message}\n  修正方法: ${iss.hint}\n`);
      }
    }
    process.stdout.write(`1:1 スケール比較シート(暗): ${darkPath}\n1:1 スケール比較シート(明): ${lightPath}\nレポート JSON: ${jsonPath}\n`);
  }

  if (strict && report.issues.some((i) => i.severity === "warning")) {
    return 1;
  }
  return 0;
}
