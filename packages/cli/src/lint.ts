// Phase 34: `pxgraph lint <files|dirs...> [--strict] [--json]`
// 複数グラフの静的解析（コンパイル検証＋未使用要素＋直書き色＋ループ周期性＋自動パーツ化提案）を実行する。

import { lintGraphText, type ImageLoader, type LintIssue } from "@pxgraph/core";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { expandGraphPaths } from "./pack";
import { decodePng } from "./png";

export interface LintFileSummary {
  readonly file: string;
  readonly ok: boolean;
  readonly errors: number;
  readonly warnings: number;
  readonly infos: number;
  readonly issues: readonly LintIssue[];
}

export interface LintJobSummary {
  readonly version: 1;
  readonly strict: boolean;
  readonly ok: boolean;
  readonly totalFiles: number;
  readonly totalErrors: number;
  readonly totalWarnings: number;
  readonly totalInfos: number;
  readonly files: readonly LintFileSummary[];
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

export function runLintJob(inputs: readonly string[], strict = false): LintJobSummary {
  const files = expandGraphPaths(inputs);
  if (files.length === 0) {
    throw new Error("指定した場所にグラフファイル（*.px.json）が見つかりません。");
  }

  const summaries: LintFileSummary[] = [];
  let totalErrors = 0;
  let totalWarnings = 0;
  let totalInfos = 0;

  for (const file of files) {
    const abs = resolve(file);
    const text = readFileSync(abs, "utf8");
    const report = lintGraphText(text, {
      loadImage: makeImageLoader(abs),
      loadStyle: makeStyleLoader(abs),
      loadGraph: makeGraphLoader(abs),
      basePath: abs,
    });
    const ok = strict ? report.errors === 0 && report.warnings === 0 : report.errors === 0;
    totalErrors += report.errors;
    totalWarnings += report.warnings;
    totalInfos += report.infos;
    summaries.push({
      file,
      ok,
      errors: report.errors,
      warnings: report.warnings,
      infos: report.infos,
      issues: report.issues,
    });
  }

  const ok = strict ? totalErrors === 0 && totalWarnings === 0 : totalErrors === 0;
  return {
    version: 1,
    strict,
    ok,
    totalFiles: summaries.length,
    totalErrors,
    totalWarnings,
    totalInfos,
    files: summaries,
  };
}

export function cmdLint(args: string[]): number {
  const inputs: string[] = [];
  let strict = false;
  let asJson = false;

  for (const a of args) {
    if (a === "--strict") strict = true;
    else if (a === "--json") asJson = true;
    else if (a.startsWith("-")) {
      process.stderr.write(`ERROR [E_CLI] lint: 未知のオプション "${a}" です。\n  修正方法: pxgraph lint <files|dirs...> [--strict] [--json]\n`);
      return 1;
    } else {
      inputs.push(a);
    }
  }

  if (inputs.length === 0) {
    process.stderr.write(
      "ERROR [E_CLI] lint: 解析するグラフファイルまたはフォルダを指定してください。\n  修正方法: pxgraph lint examples/ [--strict] [--json]\n",
    );
    return 1;
  }

  try {
    const summary = runLintJob(inputs, strict);
    if (asJson) {
      process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
    } else {
      for (const f of summary.files) {
        if (f.issues.length === 0) {
          process.stdout.write(`ok ${f.file}\n`);
          continue;
        }
        process.stdout.write(
          `${f.ok ? "warn" : "ng"} ${f.file}（エラー ${f.errors} / 警告 ${f.warnings} / 情報 ${f.infos}）\n`,
        );
        for (const iss of f.issues) {
          const tag = iss.severity === "error" ? "ERROR" : iss.severity === "warning" ? "WARN" : "INFO";
          process.stdout.write(`  ${tag} [${iss.code}] ${iss.path}: ${iss.message}\n`);
          if (iss.hint) process.stdout.write(`    修正方法: ${iss.hint}\n`);
        }
      }
      process.stdout.write(
        `lint 合計 ${summary.totalFiles} 件: エラー ${summary.totalErrors} / 警告 ${summary.totalWarnings} / 情報 ${summary.totalInfos}\n`,
      );
    }
    return summary.ok ? 0 : 1;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_LINT] lint: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 指定パスに *.px.json が存在するか確認する。\n`,
    );
    return 1;
  }
}
