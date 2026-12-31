// Phase 3 CLI サブコマンド群:
//   pxgraph part list [<file>] / import <target> <partName> [--from <source>]
//   pxgraph score <file> [--clip <name>] [--variant <name>] [--json]
//   pxgraph analyze <image.png> [--json]
//   pxgraph recolor <file> [--palette <name>] [--hue <deg>] [--sat <d>] [--light <d>] [--out <file> | --write]
//   pxgraph fix <file> [--prune-unused] [--write]
//   pxgraph audit <dir> [--strict] [--json]

import {
  PALETTE_PRESETS,
  analyzeImage,
  compileGraphText,
  critiqueRender,
  importPart,
  insertCleanupBeforeOutput,
  parseJson,
  recolorGraphText,
  removeGraphParam,
  removePaletteEntry,
  renderGraph,
  scoreRender,
  suggest,
  type ImageLoader,
  type JsonObject,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { formatIssues } from "./format";
import { extractCharaPaletteFromFile } from "./ingest";
import { isAssetGraphFile, makeGraphLoader, makeStyleLoader } from "./loaders";
import { runPartExtract } from "./part";
import { decodePng } from "./png";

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

function findCommonPartsPath(): string | null {
  for (const rel of [
    "../../../skills/pxgraph/parts/common.px.json",
    "../../skills/pxgraph/parts/common.px.json",
    "../../../../skills/pxgraph/parts/common.px.json",
  ]) {
    const p = fileURLToPath(new URL(rel, import.meta.url));
    if (existsSync(p)) return p;
  }
  const cwdPath = resolve("skills/pxgraph/parts/common.px.json");
  return existsSync(cwdPath) ? cwdPath : null;
}

function loadPartsMap(filePath: string): Record<string, JsonObject> | null {
  if (!existsSync(filePath)) return null;
  const parsed = parseJson(readFileSync(filePath, "utf8"));
  if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) return null;
  const rawParts = (parsed.value as JsonObject).parts;
  if (!rawParts || typeof rawParts !== "object" || Array.isArray(rawParts)) return {};
  const out: Record<string, JsonObject> = {};
  for (const [k, v] of Object.entries(rawParts)) {
    if (v && typeof v === "object" && !Array.isArray(v)) out[k] = v as JsonObject;
  }
  return out;
}

export function cmdPart(args: string[]): number {
  const sub = args[0];
  if (sub === "list") {
    const asJson = args.includes("--json");
    const file = args.slice(1).find((a) => !a.startsWith("-")) ?? findCommonPartsPath();
    if (!file) {
      process.stderr.write(
        "ERROR [E_IO] part list: 部品ライブラリが見つかりません。\n  修正方法: グラフファイルを指定する（例: pxgraph part list examples/knight-clips.px.json）。\n",
      );
      return 1;
    }
    const parts = loadPartsMap(file);
    if (parts === null) {
      process.stderr.write(`ERROR [E_IO] ${file}: ファイルを JSON として読めません。\n  修正方法: パスと JSON 構文を確認する。\n`);
      return 1;
    }
    const names = Object.keys(parts);
    if (asJson) {
      const jsonList = names.map((name) => {
        const p = parts[name]!;
        return {
          name,
          type: `part.${name}`,
          label: typeof p.label === "string" ? p.label : name,
          comment: typeof p.comment === "string" ? p.comment : "",
          inputs: Array.isArray(p.inputs) ? p.inputs.filter((x): x is string => typeof x === "string") : [],
          params: p.params && typeof p.params === "object" && !Array.isArray(p.params) ? Object.keys(p.params) : [],
          nodes: p.nodes && typeof p.nodes === "object" && !Array.isArray(p.nodes) ? Object.keys(p.nodes).length : 0,
        };
      });
      process.stdout.write(JSON.stringify(jsonList, null, 2) + "\n");
      return 0;
    }
    process.stdout.write(`部品一覧 (${file}) — ${names.length} 件\n`);
    for (const name of names) {
      const p = parts[name]!;
      const label = typeof p.label === "string" ? ` (${p.label})` : "";
      const inputs = Array.isArray(p.inputs) ? p.inputs.join(", ") : "";
      const params =
        p.params && typeof p.params === "object" && !Array.isArray(p.params) ? Object.keys(p.params).join(", ") : "";
      const comment = typeof p.comment === "string" ? ` — ${p.comment}` : "";
      process.stdout.write(`  part.${name}${label}${comment}\n`);
      if (inputs || params) {
        process.stdout.write(`    inputs: [${inputs}]  params: [${params}]\n`);
      }
    }
    return 0;
  }

  if (sub === "import") {
    let targetFile: string | undefined;
    let partName: string | undefined;
    let fromFile: string | undefined;
    for (let i = 1; i < args.length; i++) {
      const a = args[i]!;
      if (a === "--from") {
        fromFile = args[++i];
      } else if (!a.startsWith("-")) {
        if (!targetFile) targetFile = a;
        else if (!partName) partName = a;
      }
    }
    if (!targetFile || !partName) {
      process.stderr.write(
        "ERROR [E_CLI] part import: 取り込み先ファイルと部品名を指定してください。\n  修正方法: pxgraph part import my.px.json blingSparkle [--from common.px.json]\n",
      );
      return 1;
    }
    const sourcePath = fromFile ?? findCommonPartsPath();
    if (!sourcePath || !existsSync(sourcePath)) {
      process.stderr.write(
        "ERROR [E_IO] part import: 取り込み元の部品ライブラリが見つかりません。\n  修正方法: --from <source.px.json> を指定する。\n",
      );
      return 1;
    }
    const srcParts = loadPartsMap(sourcePath);
    if (!srcParts || !srcParts[partName]) {
      const cand = srcParts ? suggest(partName, Object.keys(srcParts)) : null;
      process.stderr.write(
        `ERROR [E_PART] part import: "${sourcePath}" に部品 "${partName}" が見つかりません。\n  修正方法: ${cand ? `"${cand}" の打ち間違いですか？` : "pxgraph part list で利用可能な部品名を確認する。"}\n`,
      );
      return 1;
    }
    if (!existsSync(targetFile)) {
      process.stderr.write(`ERROR [E_IO] ${targetFile}: 取り込み先ファイルがありません。\n  修正方法: パスを確認する。\n`);
      return 1;
    }
    const before = readFileSync(targetFile, "utf8");
    const after = importPart(before, partName, srcParts[partName]!);
    const recheck = compileGraphText(after, { loadImage: makeImageLoader(targetFile), loadStyle: makeStyleLoader(targetFile), loadGraph: makeGraphLoader(targetFile), basePath: resolve(targetFile) });
    if (!recheck.graph) {
      process.stderr.write(formatIssues(recheck.issues) + "\n");
      return 1;
    }
    writeFileSync(targetFile, after, "utf8");
    process.stdout.write(`部品 "part.${partName}" を ${targetFile} へ取り込みました（元: ${sourcePath}）。\n`);
    return 0;
  }

  if (sub === "extract") {
    return runPartExtract(args.slice(1));
  }

  process.stderr.write(
    "ERROR [E_CLI] part: サブコマンド list / import / extract を指定してください。\n  修正方法: pxgraph part list | part import <file> <partName> | part extract <file> --auto --write\n",
  );
  return 1;
}

export function cmdScore(args: string[]): number {
  let file: string | undefined;
  let clip: string | undefined;
  let variant: string | undefined;
  let asJson = false;
  let withCritique = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--json") asJson = true;
    else if (a === "--critique") withCritique = true;
    else if (a === "--clip") clip = args[++i];
    else if (a === "--variant") variant = args[++i];
    else if (!a.startsWith("-") && !file) file = a;
  }
  if (!file) {
    process.stderr.write("ERROR [E_CLI] score: グラフファイルを指定してください。\n  修正方法: pxgraph score examples/sword.px.json\n");
    return 1;
  }
  const text = readFileSync(file, "utf8");
  const compiled = compileGraphText(text, {
    loadImage: makeImageLoader(file),
    loadStyle: makeStyleLoader(file),
    loadGraph: makeGraphLoader(file),
    basePath: resolve(file),
    ...(clip ? { clip } : {}),
    ...(variant ? { variant } : {}),
  });
  if (!compiled.graph) {
    process.stderr.write(formatIssues(compiled.issues) + "\n");
    return 1;
  }
  const res = renderGraph(compiled.graph);
  const score = scoreRender(compiled.graph, res, compiled.issues);
  const critique = withCritique ? critiqueRender(compiled.graph, res, compiled.issues) : undefined;

  if (asJson) {
    process.stdout.write(
      JSON.stringify({ file, clip, variant, ...score, ...(critique ? { critique } : {}) }, null, 2) + "\n",
    );
    return 0;
  }

  process.stdout.write(`品質スコア: ${score.total} / 100 (ランク ${score.grade}) — ${file}\n`);
  const labels: Record<keyof typeof score.categories, string> = {
    silhouette: "シルエット・構図",
    palette: "パレット規律    ",
    cleanliness: "ピクセル清潔さ  ",
    consistency: "タイル/ループ   ",
    structure: "グラフ設計      ",
  };
  for (const [k, cat] of Object.entries(score.categories) as Array<[keyof typeof score.categories, (typeof score.categories)[keyof typeof score.categories]]>) {
    const note = cat.notes.length > 0 ? ` (${cat.notes.join(", ")})` : "";
    process.stdout.write(`  ${labels[k]}: ${String(cat.score).padStart(2)} / ${cat.max}${note}\n`);
  }
  if (critique) {
    process.stdout.write(
      `職人批評 v3: ${critique.craftScore}/100 (ランク ${critique.grade}) — crawl:${critique.temporal.crawlCount} / 面積変動:${critique.volume.maxDeltaPercent}% / 1x:${critique.legibility.score} / OKLCH:${critique.paletteHarmony.score}\n`,
    );
  }
  if (score.tips.length > 0) {
    process.stdout.write("改善ヒント:\n");
    for (const tip of score.tips) process.stdout.write(`  - ${tip}\n`);
  }
  return 0;
}

export function cmdAnalyze(args: string[]): number {
  const asJson = args.includes("--json");
  const file = args.find((a) => !a.startsWith("-"));
  if (!file) {
    process.stderr.write("ERROR [E_CLI] analyze: PNG 画像ファイルを指定してください。\n  修正方法: pxgraph analyze examples/assets/gem.png\n");
    return 1;
  }
  if (!existsSync(file)) {
    process.stderr.write(`ERROR [E_IO] ${file}: ファイルが見つかりません。\n  修正方法: PNG パスを確認する。\n`);
    return 1;
  }
  const decoded = decodePng(readFileSync(file));
  const analysis = analyzeImage(decoded);

  if (asJson) {
    process.stdout.write(JSON.stringify({ file, ...analysis }, null, 2) + "\n");
    return 0;
  }

  process.stdout.write(`画像解析: ${file}\n`);
  process.stdout.write(
    `サイズ: ${analysis.width}x${analysis.height} | 不透明: ${analysis.opaque}px (${Math.round(analysis.coverage * 100)}%) | 色数: ${analysis.uniqueColors} 色\n`,
  );
  if (analysis.bbox) {
    process.stdout.write(`描画範囲: ${analysis.bbox[0]},${analysis.bbox[1]}–${analysis.bbox[2]},${analysis.bbox[3]}\n`);
  }
  process.stdout.write(
    `診断: 半透明=${analysis.semiAlpha}px, 孤立ドット=${analysis.orphans.length}個, 二重線候補=${analysis.doubleOutlines.length}か所\n`,
  );
  process.stdout.write("主な使用色（上位 12 色）:\n");
  for (const c of analysis.colors.slice(0, 12)) {
    process.stdout.write(`  ${c.hex}  ${String(c.count).padStart(5)}px (${String(Math.round(c.ratio * 100)).padStart(3)}%)  H:${c.hue}° L:${Math.round(c.light * 100)}%\n`);
  }
  process.stdout.write("推奨 palette 定義案:\n");
  process.stdout.write(JSON.stringify({ palette: analysis.suggestedPalette }, null, 2) + "\n");
  return 0;
}

export function cmdRecolor(args: string[]): number {
  let file: string | undefined;
  let palette: string | undefined;
  let fromChara: string | undefined;
  let hue: number | undefined;
  let sat: number | undefined;
  let light: number | undefined;
  let outFile: string | undefined;
  let writeInPlace = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--palette") palette = args[++i];
    else if (a === "--from-chara") fromChara = args[++i];
    else if (a === "--hue") hue = Number(args[++i]);
    else if (a === "--sat") sat = Number(args[++i]);
    else if (a === "--light") light = Number(args[++i]);
    else if (a === "--out" || a === "-o") outFile = args[++i];
    else if (a === "--write") writeInPlace = true;
    else if (!a.startsWith("-") && !file) file = a;
  }

  if (!file) {
    process.stderr.write(
      `ERROR [E_CLI] recolor: グラフファイルを指定してください。\n  修正方法: pxgraph recolor examples/gem.px.json --palette pico8 --out out/gem-pico8.px.json\n  使えるパレット: ${Object.keys(PALETTE_PRESETS).join(", ")} または --from-chara <hero.chara.json>\n`,
    );
    return 1;
  }
  if (palette === undefined && fromChara === undefined && hue === undefined && sat === undefined && light === undefined) {
    process.stderr.write(
      `ERROR [E_CLI] recolor: --palette / --from-chara または --hue / --sat / --light を指定してください。\n  修正方法: --palette sweetie16 または --from-chara hero.chara.json または --hue 90\n  使えるパレット: ${Object.keys(PALETTE_PRESETS).join(", ")}\n`,
    );
    return 1;
  }

  let paletteOpt: string | readonly string[] | undefined = palette;
  let charaLabel: string | undefined;
  if (fromChara) {
    try {
      const charaPal = extractCharaPaletteFromFile(fromChara);
      paletteOpt = charaPal.paletteHexes;
      charaLabel = `${charaPal.name} (${charaPal.paletteHexes.length}色)`;
    } catch (err) {
      process.stderr.write(
        `ERROR [E_CHARA] recolor --from-chara: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 有効な charagraph ファイル（*.chara.json）のパスを指定する。\n`,
      );
      return 1;
    }
  }

  const text = readFileSync(file, "utf8");
  let res;
  try {
    res = recolorGraphText(text, {
      ...(paletteOpt ? { palette: paletteOpt } : {}),
      ...(hue !== undefined && Number.isFinite(hue) ? { hue } : {}),
      ...(sat !== undefined && Number.isFinite(sat) ? { sat } : {}),
      ...(light !== undefined && Number.isFinite(light) ? { light } : {}),
    });
  } catch (err) {
    process.stderr.write(
      `ERROR [E_PALETTE] recolor: ${err instanceof Error ? err.message : String(err)}\n  修正方法: --palette は ${Object.keys(PALETTE_PRESETS).join(", ")} から選ぶか --from-chara <hero.chara.json> を指定する。\n`,
    );
    return 1;
  }

  const check = compileGraphText(res.text, { loadImage: makeImageLoader(file), loadStyle: makeStyleLoader(file), loadGraph: makeGraphLoader(file), basePath: resolve(file) });
  if (!check.graph) {
    process.stderr.write(formatIssues(check.issues) + "\n");
    return 1;
  }

  if (charaLabel) {
    process.stdout.write(`charagraph パレット統一: ${charaLabel}\n`);
  }

  if (res.changes.length === 0) {
    process.stdout.write("変更対象の色はありませんでした。\n");
    return 0;
  }
  for (const ch of res.changes) {
    process.stdout.write(`  ${ch.path}: ${ch.from} -> ${ch.to}\n`);
  }

  if (outFile) {
    mkdirSync(dirname(resolve(outFile)), { recursive: true });
    writeFileSync(outFile, res.text, "utf8");
    process.stdout.write(`書き出しました: ${outFile}\n`);
  } else if (writeInPlace) {
    writeFileSync(file, res.text, "utf8");
    process.stdout.write(`上書き更新しました: ${file}\n`);
  } else {
    process.stdout.write("（ドライラン: --write で上書き、または --out <file> で別名保存します）\n");
  }
  return 0;
}

export function cmdFix(args: string[]): number {
  let file: string | undefined;
  let writeInPlace = false;
  let pruneUnused = false;
  for (const a of args) {
    if (a === "--write") writeInPlace = true;
    else if (a === "--prune-unused") pruneUnused = true;
    else if (!a.startsWith("-") && !file) file = a;
  }
  if (!file) {
    process.stderr.write("ERROR [E_CLI] fix: グラフファイルを指定してください。\n  修正方法: pxgraph fix examples/gem.px.json [--write]\n");
    return 1;
  }
  const original = readFileSync(file, "utf8");
  const compiled = compileGraphText(original, { loadImage: makeImageLoader(file), loadStyle: makeStyleLoader(file), loadGraph: makeGraphLoader(file), basePath: resolve(file) });
  if (!compiled.graph) {
    process.stderr.write(formatIssues(compiled.issues) + "\n");
    return 1;
  }
  const beforeRender = renderGraph(compiled.graph);
  const beforeScore = scoreRender(compiled.graph, beforeRender, compiled.issues);

  let updated = original;
  const applied: string[] = [];

  // 1. 孤立ドット・二重線警告があり、まだ pixel.cleanup が無ければ出力直前に挿入
  const hasOrphan = beforeRender.diagnostics.warnings.some((w) => w.code === "W_ORPHAN_PIXEL");
  const hasDouble = beforeRender.diagnostics.warnings.some((w) => w.code === "W_DOUBLE_OUTLINE");
  const hasCleanupNode = [...compiled.graph.nodes.values()].some((n) => n.type === "pixel.cleanup");
  if ((hasOrphan || hasDouble) && !hasCleanupNode) {
    const ins = insertCleanupBeforeOutput(updated, {
      removeOrphans: hasOrphan,
      deJaggy: hasDouble,
    });
    updated = ins.text;
    applied.push(`nodes.${ins.nodeId} (pixel.cleanup) を出力直前に挿入`);
  }

  // 2. --prune-unused 時は未使用 params / palette を整理
  if (pruneUnused) {
    for (const issue of compiled.issues) {
      if (issue.code === "W_UNUSED_PARAM" && issue.path.startsWith("params.")) {
        const name = issue.path.slice("params.".length);
        try {
          updated = removeGraphParam(updated, name);
          applied.push(`未使用の params.${name} を削除`);
        } catch {
          // ignore
        }
      } else if (issue.code === "W_UNUSED_PALETTE" && issue.path.startsWith("palette.")) {
        const name = issue.path.slice("palette.".length);
        try {
          updated = removePaletteEntry(updated, name);
          applied.push(`未使用の palette.${name} を削除`);
        } catch {
          // ignore
        }
      }
    }
  }

  if (applied.length === 0) {
    process.stdout.write(`修正不要です（スコア ${beforeScore.total}/100 ランク ${beforeScore.grade}）。\n`);
    return 0;
  }

  const recheck = compileGraphText(updated, { loadImage: makeImageLoader(file), loadStyle: makeStyleLoader(file), loadGraph: makeGraphLoader(file), basePath: resolve(file) });
  if (!recheck.graph) {
    process.stderr.write(formatIssues(recheck.issues) + "\n");
    return 1;
  }
  const afterScore = scoreRender(recheck.graph, renderGraph(recheck.graph), recheck.issues);

  for (const msg of applied) process.stdout.write(`  - ${msg}\n`);
  process.stdout.write(`スコア変化: ${beforeScore.total} (${beforeScore.grade}) -> ${afterScore.total} (${afterScore.grade})\n`);

  if (writeInPlace) {
    writeFileSync(file, updated, "utf8");
    process.stdout.write(`反映しました: ${file}\n`);
  } else {
    process.stdout.write("（ドライラン: --write を付けるとファイルへ反映します）\n");
  }
  return 0;
}

function collectPxJsonFiles(dir: string): string[] {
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
  if (statSync(dir).isFile()) return [dir];
  walk(dir);
  return out;
}

export function cmdAudit(args: string[]): number {
  const asJson = args.includes("--json");
  const strict = args.includes("--strict");
  const target = args.find((a) => !a.startsWith("-")) ?? ".";

  if (!existsSync(target)) {
    process.stderr.write(`ERROR [E_IO] ${target}: 対象フォルダまたはファイルが見つかりません。\n  修正方法: パスを確認する。\n`);
    return 1;
  }

  const files = collectPxJsonFiles(resolve(target));
  if (files.length === 0) {
    process.stderr.write(`ERROR [E_IO] ${target}: *.px.json が見つかりません。\n  修正方法: グラフファイルのあるフォルダを指定する。\n`);
    return 1;
  }

  interface AuditRow {
    file: string;
    size: string;
    frames: number;
    colors: number;
    score: number;
    grade: string;
    errors: number;
    warnings: number;
  }

  const rows: AuditRow[] = [];
  const allColors = new Set<string>();
  let totalErrors = 0;
  let totalWarnings = 0;

  for (const full of files) {
    const rel = relative(process.cwd(), full) || basename(full);
    const text = readFileSync(full, "utf8");
    const compiled = compileGraphText(text, { loadImage: makeImageLoader(full), loadStyle: makeStyleLoader(full), loadGraph: makeGraphLoader(full), basePath: resolve(full) });
    const errs = compiled.issues.filter((i) => i.severity === "error").length;
    if (!compiled.graph) {
      totalErrors += errs;
      rows.push({ file: rel, size: "-", frames: 0, colors: 0, score: 0, grade: "D", errors: errs, warnings: 0 });
      continue;
    }
    const res = renderGraph(compiled.graph);
    const sc = scoreRender(compiled.graph, res, compiled.issues);
    const warns = compiled.issues.filter((i) => i.severity === "warning").length + res.diagnostics.warnings.length;
    totalWarnings += warns;
    for (const hex of res.diagnostics.allColorsHex) allColors.add(hex);
    rows.push({
      file: rel,
      size: `${compiled.graph.canvas.width}x${compiled.graph.canvas.height}`,
      frames: compiled.graph.canvas.frames,
      colors: res.diagnostics.totalColors,
      score: sc.total,
      grade: sc.grade,
      errors: errs,
      warnings: warns,
    });
  }

  const avgScore = Math.round(rows.reduce((s, r) => s + r.score, 0) / rows.length);

  if (asJson) {
    process.stdout.write(
      JSON.stringify(
        { target, count: rows.length, avgScore, projectUniqueColors: allColors.size, totalErrors, totalWarnings, files: rows },
        null,
        2,
      ) + "\n",
    );
    return totalErrors > 0 || (strict && totalWarnings > 0) ? 1 : 0;
  }

  process.stdout.write(`pxgraph 監査レポート (${target}) — ${rows.length} ファイル | 平均スコア ${avgScore}/100 | 合計色数 ${allColors.size}\n`);
  process.stdout.write("ファイル                                 サイズ    F  色数  スコア  エラー 警告\n");
  for (const r of rows) {
    process.stdout.write(
      `${r.file.slice(0, 40).padEnd(40)} ${r.size.padEnd(8)} ${String(r.frames).padStart(2)}  ${String(r.colors).padStart(4)}  ${String(r.score).padStart(3)}(${r.grade})  ${String(r.errors).padStart(4)}   ${String(r.warnings).padStart(4)}\n`,
    );
  }
  return totalErrors > 0 || (strict && totalWarnings > 0) ? 1 : 0;
}
