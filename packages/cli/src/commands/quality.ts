// 品質診断・画像解析・リカラー・自動修正・一括監査 CLI サブコマンド群
// (`score` / `analyze` / `recolor` / `fix` / `audit`)。

import {
  PALETTE_PRESETS,
  analyzeImage,
  attachRedlineCritique,
  compileGraphText,
  critiqueRender,
  insertCleanupBeforeOutput,
  recolorGraphText,
  removeGraphParam,
  removePaletteEntry,
  renderGraph,
  scoreRender,
  type ImageLoader,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { formatIssues } from "../format";
import { extractCharaPaletteFromFile } from "../ingest";
import { isAssetGraphFile, makeGraphLoader, makeStyleLoader } from "../loaders";
import { decodePng } from "../png";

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
    assetId: basename(file).replace(/\.px\.json$|\.json$/, ""),
    ...(clip ? { clip } : {}),
    ...(variant ? { variant } : {}),
  });
  if (!compiled.graph) {
    process.stderr.write(formatIssues(compiled.issues) + "\n");
    return 1;
  }
  const res = renderGraph(compiled.graph);
  const score = scoreRender(compiled.graph, res, compiled.issues);
  const critique = withCritique
    ? attachRedlineCritique(critiqueRender(compiled.graph, res, compiled.issues), compiled.graph, res)
    : undefined;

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
  for (const [k, cat] of Object.entries(score.categories) as Array<
    [keyof typeof score.categories, (typeof score.categories)[keyof typeof score.categories]]
  >) {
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
    process.stdout.write(
      `  ${c.hex}  ${String(c.count).padStart(5)}px (${String(Math.round(c.ratio * 100)).padStart(3)}%)  H:${c.hue}° L:${Math.round(c.light * 100)}%\n`,
    );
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

  const check = compileGraphText(res.text, {
    loadImage: makeImageLoader(file),
    loadStyle: makeStyleLoader(file),
    loadGraph: makeGraphLoader(file),
    basePath: resolve(file),
  });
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
  const compiled = compileGraphText(original, {
    loadImage: makeImageLoader(file),
    loadStyle: makeStyleLoader(file),
    loadGraph: makeGraphLoader(file),
    basePath: resolve(file),
  });
  if (!compiled.graph) {
    process.stderr.write(formatIssues(compiled.issues) + "\n");
    return 1;
  }
  const beforeRender = renderGraph(compiled.graph);
  const beforeScore = scoreRender(compiled.graph, beforeRender, compiled.issues);

  let updated = original;
  const applied: string[] = [];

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

  const recheck = compileGraphText(updated, {
    loadImage: makeImageLoader(file),
    loadStyle: makeStyleLoader(file),
    loadGraph: makeGraphLoader(file),
    basePath: resolve(file),
  });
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
    const compiled = compileGraphText(text, {
      loadImage: makeImageLoader(full),
      loadStyle: makeStyleLoader(full),
      loadGraph: makeGraphLoader(full),
      basePath: resolve(full),
    });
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

  process.stdout.write(
    `pxgraph 監査レポート (${target}) — ${rows.length} ファイル | 平均スコア ${avgScore}/100 | 合計色数 ${allColors.size}\n`,
  );
  process.stdout.write("ファイル                                 サイズ    F  色数  スコア  エラー 警告\n");
  for (const r of rows) {
    process.stdout.write(
      `${r.file.slice(0, 40).padEnd(40)} ${r.size.padEnd(8)} ${String(r.frames).padStart(2)}  ${String(r.colors).padStart(4)}  ${String(r.score).padStart(3)}(${r.grade})  ${String(r.errors).padStart(4)}   ${String(r.warnings).padStart(4)}\n`,
    );
  }
  return totalErrors > 0 || (strict && totalWarnings > 0) ? 1 : 0;
}
