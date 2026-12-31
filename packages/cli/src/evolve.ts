// Phase 34: `pxgraph evolve <file> [--count N] [--mutate 0.3] [--seed 1] [--save-variants K] [--out <dir>] [--json]`
// グラフの params（extends 継承分含む）を決定的に変異させて一括描画し、score + critique 自動採点で順位付け、
// 比較コンタクトシート（暗/明）＆JSON・任意 variants 保存（既存バリアント非破壊・全案検証＋原子的書込）を行う。

import {
  collectMutableParamsFromCompiled,
  compileGraphText,
  critiqueRender,
  mutateParamOverrides,
  parseJson,
  renderGraph,
  scoreRender,
  setVariant,
  type ImageLoader,
  type JsonValue,
  type PixelBuffer,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { writeFileAtomic } from "./build-cache";
import { buildComparisonSheet, type ComparisonRowEntry } from "./contact";
import { formatIssues } from "./format";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { decodePng, encodePng } from "./png";

export interface EvolveJobOptions {
  readonly file: string;
  readonly count?: number;
  readonly mutate?: number;
  readonly seed?: number;
  readonly saveVariants?: number;
  readonly outDir?: string;
}

export interface EvolveCandidateReport {
  readonly id: string;
  readonly rank: number;
  readonly isBaseline: boolean;
  readonly score: number;
  readonly grade: string;
  readonly critiqueGrade: string;
  readonly critiqueIssues: number;
  readonly warnings: readonly string[];
  readonly overrides: Readonly<Record<string, JsonValue>>;
}

export interface EvolveJobSummary {
  readonly version: 1;
  readonly file: string;
  readonly seed: number;
  readonly mutate: number;
  readonly count: number;
  readonly contactSheet: string;
  readonly contactSheetLight: string;
  readonly metaJson: string;
  readonly savedVariants: readonly string[];
  readonly candidates: readonly EvolveCandidateReport[];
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

export function runEvolveJob(options: EvolveJobOptions): EvolveJobSummary {
  const count = options.count ?? 6;
  const mutate = options.mutate ?? 0.3;
  const seed = options.seed ?? 1;
  const saveVariantsCount = options.saveVariants ?? 0;

  if (!Number.isInteger(count) || count < 1 || count > 24) {
    throw new Error(`--count は 1〜24 の整数で指定してください（実際は ${count}）。`);
  }
  if (!Number.isFinite(mutate) || mutate <= 0 || mutate > 1) {
    throw new Error(`--mutate は 0 より大きく 1 以下の数値で指定してください（実際は ${mutate}）。`);
  }
  if (!Number.isInteger(seed)) {
    throw new Error(`--seed は整数で指定してください（実際は ${seed}）。`);
  }
  if (!Number.isInteger(saveVariantsCount) || saveVariantsCount < 0 || saveVariantsCount > count) {
    throw new Error(`--save-variants は 0〜${count} の整数で指定してください（実際は ${saveVariantsCount}）。`);
  }

  const absFile = resolve(options.file);
  const originalText = readFileSync(absFile, "utf8");
  const baseCompileOpts = {
    loadImage: makeImageLoader(absFile),
    loadStyle: makeStyleLoader(absFile),
    loadGraph: makeGraphLoader(absFile),
    basePath: absFile,
  };

  const baseCompiled = compileGraphText(originalText, baseCompileOpts);
  if (!baseCompiled.graph) {
    throw new Error(`${options.file} のコンパイルに失敗しました:\n${formatIssues(baseCompiled.issues)}`);
  }

  const mutableSpecs = collectMutableParamsFromCompiled(baseCompiled.graph.params);
  if (mutableSpecs.length === 0) {
    throw new Error(
      `"${options.file}" には変異可能な int / number / color 型の params がありません。トップレベル params を定義してから再実行してください。`,
    );
  }

  interface EvalEntry {
    id: string;
    index: number;
    isBaseline: boolean;
    overrides: Record<string, JsonValue>;
    frames: readonly PixelBuffer[];
    score: number;
    grade: string;
    critiqueGrade: string;
    critiqueIssues: number;
    warnings: string[];
  }

  const evaluateCandidate = (
    id: string,
    index: number,
    isBaseline: boolean,
    overridesObj: Record<string, JsonValue>,
  ): EvalEntry | null => {
    const overrideMap = new Map<string, string>();
    for (const [k, v] of Object.entries(overridesObj)) {
      overrideMap.set(k, typeof v === "string" ? v : String(v));
    }
    const c = compileGraphText(originalText, {
      ...baseCompileOpts,
      ...(overrideMap.size > 0 ? { overrides: overrideMap } : {}),
    });
    if (!c.graph) return null;
    const r = renderGraph(c.graph);
    const sc = scoreRender(c.graph, r, c.issues);
    const cr = critiqueRender(c.graph, r, c.issues);
    const warnings = [
      ...new Set([
        ...c.issues.filter((i) => i.severity === "warning").map((i) => i.code),
        ...r.diagnostics.warnings.map((w) => w.code),
      ]),
    ];
    return {
      id,
      index,
      isBaseline,
      overrides: overridesObj,
      frames: r.frames,
      score: sc.total,
      grade: sc.grade,
      critiqueGrade: cr.grade,
      critiqueIssues: cr.findings.length,
      warnings,
    };
  };

  const baseEntry = evaluateCandidate("base", 0, true, {});
  if (!baseEntry) {
    throw new Error(`${options.file} のベースライン描画に失敗しました。`);
  }

  const variants: EvalEntry[] = [];
  for (let i = 1; i <= count; i++) {
    const overridesObj = mutateParamOverrides(mutableSpecs, seed, i, mutate);
    const ev = evaluateCandidate(`v${i}`, i, false, overridesObj);
    if (ev) variants.push(ev);
  }

  // 警告ゼロ > 高スコア > critique 課題少 > 候補インデックス昇順で決定的ランキング（localeCompare 不使用）
  const variantsRanked = [...variants].sort((a, b) => {
    const cleanA = a.warnings.length === 0 ? 1 : 0;
    const cleanB = b.warnings.length === 0 ? 1 : 0;
    return (
      cleanB - cleanA ||
      b.score - a.score ||
      a.critiqueIssues - b.critiqueIssues ||
      a.index - b.index
    );
  });
  const ordered = [baseEntry, ...variantsRanked];

  // 先に variants 保存パッチを構築・全保存バリアント個別検証し、失敗時は PNG も書かずに中断する
  const savedVariants: string[] = [];
  let patchedSourceText: string | null = null;
  if (saveVariantsCount > 0 && variantsRanked.length > 0) {
    const usedVariantNames = new Set<string>(baseCompiled.graph.variants.keys());
    const parsedRaw = parseJson(originalText).value;
    if (parsedRaw && typeof parsedRaw === "object" && !Array.isArray(parsedRaw)) {
      const rawVars = parsedRaw.variants;
      if (rawVars && typeof rawVars === "object" && !Array.isArray(rawVars)) {
        for (const k of Object.keys(rawVars)) usedVariantNames.add(k);
      }
    }

    let patched = originalText;
    const toSave = variantsRanked.slice(0, saveVariantsCount);
    let seq = 1;
    for (const item of toSave) {
      while (usedVariantNames.has(`evolve${seq}`)) seq++;
      const vName = `evolve${seq++}`;
      usedVariantNames.add(vName);
      patched = setVariant(patched, vName, item.overrides);
      savedVariants.push(vName);
    }

    const recheckBase = compileGraphText(patched, baseCompileOpts);
    if (!recheckBase.graph) {
      throw new Error(`variants 保存後の再検証に失敗しました:\n${formatIssues(recheckBase.issues)}`);
    }
    for (const vName of savedVariants) {
      const recheckVar = compileGraphText(patched, { ...baseCompileOpts, variant: vName });
      if (!recheckVar.graph) {
        throw new Error(`保存バリアント "${vName}" の再検証に失敗しました:\n${formatIssues(recheckVar.issues)}`);
      }
    }
    patchedSourceText = patched;
  }

  const name = graphStem(absFile);
  const outDir = resolve(options.outDir ?? join("out", `${name}-evolve`));
  mkdirSync(outDir, { recursive: true });

  const rows: ComparisonRowEntry[] = ordered.map((item, idx) => ({
    label: item.isBaseline
      ? `BASE ${item.score}${item.grade}`
      : `#${idx} ${item.id} ${item.score}${item.grade}`,
    frames: item.frames,
  }));

  const darkSheet = buildComparisonSheet(rows, "dark", `EVOLVE ${name} S${seed}`);
  const lightSheet = buildComparisonSheet(rows, "light", `EVOLVE ${name} S${seed}`);
  const darkPath = join(outDir, `${name}.evolve.contact.png`);
  const lightPath = join(outDir, `${name}.evolve.contact.light.png`);
  const metaPath = join(outDir, `${name}.evolve.json`);

  writeFileAtomic(darkPath, encodePng(darkSheet.width, darkSheet.height, darkSheet.rgba));
  writeFileAtomic(lightPath, encodePng(lightSheet.width, lightSheet.height, lightSheet.rgba));
  if (patchedSourceText !== null) {
    writeFileAtomic(absFile, patchedSourceText);
  }

  const reports: EvolveCandidateReport[] = ordered.map((item, idx) => ({
    id: item.id,
    rank: idx,
    isBaseline: item.isBaseline,
    score: item.score,
    grade: item.grade,
    critiqueGrade: item.critiqueGrade,
    critiqueIssues: item.critiqueIssues,
    warnings: item.warnings,
    overrides: item.overrides,
  }));

  const summary: EvolveJobSummary = {
    version: 1,
    file: options.file,
    seed,
    mutate,
    count: variantsRanked.length,
    contactSheet: darkPath,
    contactSheetLight: lightPath,
    metaJson: metaPath,
    savedVariants,
    candidates: reports,
  };
  writeFileAtomic(metaPath, JSON.stringify(summary, null, 2) + "\n");
  return summary;
}

function parseStrictNumericArg(flag: string, raw: string | undefined): { ok: true; value: number } | { ok: false; err: string } {
  if (raw === undefined || raw.trim() === "" || raw.startsWith("--")) {
    return { ok: false, err: `ERROR [E_CLI] ${flag}: 数値を指定してください。\n  修正方法: ${flag} に有効な数値を指定する。\n` };
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    return { ok: false, err: `ERROR [E_CLI] ${flag}: "${raw}" は有効な数値ではありません。\n  修正方法: ${flag} に有効な数値を指定する。\n` };
  }
  return { ok: true, value: n };
}

export function cmdEvolve(args: string[]): number {
  let count: number | undefined;
  let mutate: number | undefined;
  let seed: number | undefined;
  let saveVariants: number | undefined;
  let outDir: string | undefined;
  let asJson = false;
  const pos: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--count") {
      const r = parseStrictNumericArg(a, args[++i]);
      if (!r.ok) {
        process.stderr.write(r.err);
        return 1;
      }
      count = r.value;
    } else if (a === "--mutate") {
      const r = parseStrictNumericArg(a, args[++i]);
      if (!r.ok) {
        process.stderr.write(r.err);
        return 1;
      }
      mutate = r.value;
    } else if (a === "--seed") {
      const r = parseStrictNumericArg(a, args[++i]);
      if (!r.ok) {
        process.stderr.write(r.err);
        return 1;
      }
      seed = r.value;
    } else if (a === "--save-variants") {
      const r = parseStrictNumericArg(a, args[++i]);
      if (!r.ok) {
        process.stderr.write(r.err);
        return 1;
      }
      saveVariants = r.value;
    } else if (a === "--out") {
      outDir = args[++i];
      if (!outDir || outDir.trim() === "" || outDir.startsWith("-")) {
        process.stderr.write("ERROR [E_CLI] --out: 出力フォルダを指定してください。\n  修正方法: --out out/evolve\n");
        return 1;
      }
    } else if (a === "--json") asJson = true;
    else if (a.startsWith("-")) {
      process.stderr.write(
        `ERROR [E_CLI] evolve: 未知のオプション "${a}" です。\n  修正方法: pxgraph evolve <file.px.json> [--count 6] [--mutate 0.3] [--seed 1] [--save-variants K] [--out <dir>] [--json]\n`,
      );
      return 1;
    } else pos.push(a);
  }

  if (pos.length !== 1) {
    process.stderr.write(
      "ERROR [E_CLI] evolve: 探索するグラフファイルを 1 つ指定してください。\n  修正方法: pxgraph evolve examples/sword.px.json --count 6 --mutate 0.3 --out out/sword-evolve\n",
    );
    return 1;
  }

  try {
    const summary = runEvolveJob({
      file: pos[0]!,
      ...(count !== undefined ? { count } : {}),
      ...(mutate !== undefined ? { mutate } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...(saveVariants !== undefined ? { saveVariants } : {}),
      ...(outDir !== undefined ? { outDir } : {}),
    });

    if (asJson) {
      process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
    } else {
      process.stdout.write(`evolve ${summary.file}（${summary.count} 案生成・seed=${summary.seed}・mutate=${summary.mutate}）\n`);
      process.stdout.write(`  比較シート(暗): ${summary.contactSheet}\n`);
      process.stdout.write(`  比較シート(明): ${summary.contactSheetLight}\n`);
      process.stdout.write(`  採点 JSON: ${summary.metaJson}\n`);
      if (summary.savedVariants.length > 0) {
        process.stdout.write(`  variants 保存: ${summary.savedVariants.join(", ")}\n`);
      }
      for (const c of summary.candidates) {
        const tag = c.isBaseline ? "BASE" : `#${c.rank} ${c.id}`;
        const ovs = Object.entries(c.overrides)
          .map(([k, v]) => `${k}=${String(v)}`)
          .join(", ");
        process.stdout.write(
          `  ${tag} | score=${c.score}(${c.grade}) critique=${c.critiqueGrade}(${c.critiqueIssues}) | warn=${c.warnings.join(",") || "なし"} | ${ovs || "(既定)"}\n`,
        );
      }
    }
    return 0;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_EVOLVE] evolve: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 対象ファイルとオプション（--count / --mutate / --seed）を確認する。\n`,
    );
    return 1;
  }
}
