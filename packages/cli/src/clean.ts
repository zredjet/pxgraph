// Phase 34: `pxgraph clean <files|dirs...> [--write] [--no-layout] [--no-groups] [--no-palette] [--json]`
// 未使用ノード（W_UNREACHABLE）・未使用 params（W_UNUSED_PARAM）・未使用 palette（W_UNUSED_PALETTE）・
// 孤立 layout / groups 参照を CST 最小差分で安全に掃除する（既定はドライラン、--write で検証後原子的書き戻し）。
// 逆 extends 依存を検出し、他グラフから継承されている親グラフへの破壊的削除を防ぐ。

import { cleanGraphCst, compileGraphText, parseJson, type GraphLoader, type ImageLoader, type JsonObject, type JsonValue } from "@pxgraph/core";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { normalizePathKey, writeFileAtomic } from "./build-cache";
import { formatIssues } from "./format";
import { isAssetGraphFile, makeStyleLoader } from "./loaders";
import { expandGraphPaths } from "./pack";
import { decodePng } from "./png";

export interface CleanFileReport {
  readonly file: string;
  readonly changed: boolean;
  readonly written: boolean;
  readonly skippedBase?: boolean;
  readonly removedNodes: readonly string[];
  readonly removedParams: readonly string[];
  readonly removedPalette: readonly string[];
  readonly removedLayout: readonly string[];
  readonly prunedGroups: readonly string[];
  readonly error?: string;
}

export interface CleanJobOptions {
  readonly inputs: readonly string[];
  readonly write?: boolean;
  readonly pruneLayout?: boolean;
  readonly pruneGroups?: boolean;
  readonly prunePalette?: boolean;
}

export interface CleanJobSummary {
  readonly version: 1;
  readonly write: boolean;
  readonly ok: boolean;
  readonly files: readonly CleanFileReport[];
}

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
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

function makeOverlayGraphLoader(graphPath: string, overrides: ReadonlyMap<string, string>): GraphLoader {
  const rootDir = dirname(resolve(graphPath));
  return (relPath: string, fromPath?: string) => {
    const baseDir = fromPath ? dirname(resolve(fromPath)) : rootDir;
    const full = isAbsolute(relPath) ? resolve(relPath) : resolve(baseDir, relPath);
    const key = normalizePathKey(full);
    const patched = overrides.get(key);
    if (patched !== undefined) {
      return { text: patched, resolvedPath: full };
    }
    if (!existsSync(full)) {
      return { error: `ファイルが見つかりません（${full}）` };
    }
    try {
      return { text: readFileSync(full, "utf8"), resolvedPath: full };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
}

/** 入力群および同一・隣接ディレクトリ内の *.px.json から逆 extends マップ（parentKey -> Set<childAbs>）を構築する。 */
function buildReverseExtendsMap(targetFiles: readonly string[]): Map<string, Set<string>> {
  const candidateFiles = new Set<string>();
  const scannedDirs = new Set<string>();

  const scanDir = (dir: string, depth: number): void => {
    const dirKey = normalizePathKey(dir);
    if (scannedDirs.has(dirKey) || !existsSync(dir)) return;
    scannedDirs.add(dirKey);
    try {
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, ent.name);
        if (ent.isDirectory()) {
          if (depth > 0 && ent.name !== "node_modules" && ent.name !== "out" && !ent.name.startsWith(".")) {
            scanDir(full, depth - 1);
          }
        } else if (isAssetGraphFile(ent.name)) {
          candidateFiles.add(resolve(full));
        }
      }
    } catch {
      // unreadable dir
    }
  };

  for (const f of targetFiles) {
    const abs = resolve(f);
    candidateFiles.add(abs);
    const dir = dirname(abs);
    scanDir(dir, 1);
    const parentDir = dirname(dir);
    if (parentDir !== dir) scanDir(parentDir, 1);
  }

  const reverseMap = new Map<string, Set<string>>();
  for (const abs of candidateFiles) {
    let text: string;
    try {
      text = readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    const parsed = parseJson(text);
    if (!isObj(parsed.value)) continue;
    const ext = parsed.value.extends;
    const refs: string[] = [];
    if (typeof ext === "string" && ext.trim()) refs.push(ext.trim());
    else if (Array.isArray(ext)) {
      for (const item of ext) {
        if (typeof item === "string" && item.trim()) refs.push(item.trim());
      }
    }
    const baseDir = dirname(abs);
    for (const ref of refs) {
      const parentAbs = isAbsolute(ref) ? resolve(ref) : resolve(baseDir, ref);
      const parentKey = normalizePathKey(parentAbs);
      let children = reverseMap.get(parentKey);
      if (!children) {
        children = new Set<string>();
        reverseMap.set(parentKey, children);
      }
      children.add(abs);
    }
  }
  return reverseMap;
}

export function runCleanJob(options: CleanJobOptions): CleanJobSummary {
  const files = expandGraphPaths(options.inputs);
  if (files.length === 0) {
    throw new Error("指定した場所にグラフファイル（*.px.json）が見つかりません。");
  }

  const doWrite = options.write === true;
  const pruneLayout = options.pruneLayout !== false;
  const pruneGroups = options.pruneGroups !== false;
  const prunePalette = options.prunePalette !== false;

  const reverseExtends = buildReverseExtendsMap(files);
  const stagedTexts = new Map<string, string>(); // normalizedKey -> proposed text
  const pendingWrites: Array<{ abs: string; key: string; text: string; reportIndex: number }> = [];
  const reports: CleanFileReport[] = [];
  let hadError = false;

  for (const file of files) {
    const abs = resolve(file);
    const absKey = normalizePathKey(abs);
    try {
      const text = readFileSync(abs, "utf8");
      const compileOpts = {
        loadImage: makeImageLoader(abs),
        loadStyle: makeStyleLoader(abs),
        loadGraph: makeOverlayGraphLoader(abs, stagedTexts),
        basePath: abs,
      };

      const initial = compileGraphText(text, compileOpts);
      if (!initial.graph) {
        hadError = true;
        const err = initial.issues.find((i) => i.severity === "error");
        reports.push({
          file,
          changed: false,
          written: false,
          removedNodes: [],
          removedParams: [],
          removedPalette: [],
          removedLayout: [],
          prunedGroups: [],
          error: err ? `${err.code} ${err.path}: ${err.message}` : "検証エラー",
        });
        continue;
      }

      // 他グラフから extends されている親グラフは、子専用ノード・params・palette を壊さないよう破壊的削除をスキップ
      const dependents = reverseExtends.get(absKey);
      const isSharedBase = dependents !== undefined && dependents.size > 0;

      let current = text;
      let currentCompile = initial;
      const removedNodes: string[] = [];
      const removedParams: string[] = [];
      const removedPalette: string[] = [];
      const removedLayout: string[] = [];
      const prunedGroups: string[] = [];

      // 連鎖的に未使用になるノード・params・palette を収束するまで最大 4 パス掃除
      for (let pass = 0; pass < 4; pass++) {
        const g = currentCompile.graph;
        if (!g) break;
        const unreachableNodes = isSharedBase
          ? []
          : currentCompile.issues
              .filter((i) => i.code === "W_UNREACHABLE" && i.path.startsWith("nodes."))
              .map((i) => i.path.slice("nodes.".length))
              .filter((id) => !id.includes("."));
        const unusedParams = isSharedBase
          ? []
          : currentCompile.issues
              .filter((i) => i.code === "W_UNUSED_PARAM" && i.path.startsWith("params."))
              .map((i) => i.path.slice("params.".length))
              .filter((name) => !name.includes("."));
        const unusedPalette =
          prunePalette && !isSharedBase
            ? currentCompile.issues
                .filter((i) => i.code === "W_UNUSED_PALETTE" && i.path.startsWith("palette."))
                .map((i) => i.path.slice("palette.".length))
                .filter((name) => !name.includes("."))
            : [];

        // extends 継承ノード・部品インスタンス ID をすべて有効集合へ含める
        const validNodeIds = new Set<string>([...g.nodes.keys(), ...g.partInstances.keys()]);

        const cleaned = cleanGraphCst(current, {
          removeNodes: unreachableNodes,
          removeParams: unusedParams,
          removePalette: unusedPalette,
          pruneLayout,
          pruneGroups,
          validNodeIds,
        });
        removedNodes.push(...cleaned.removedNodes);
        removedParams.push(...cleaned.removedParams);
        removedPalette.push(...cleaned.removedPalette);
        removedLayout.push(...cleaned.removedLayout);
        prunedGroups.push(...cleaned.prunedGroups);
        if (cleaned.text === current) break;
        current = cleaned.text;
        currentCompile = compileGraphText(current, compileOpts);
        if (!currentCompile.graph) break;
      }

      const changed = current !== text;
      if (changed && !currentCompile.graph) {
        hadError = true;
        const firstErr = currentCompile.issues.find((i) => i.severity === "error");
        reports.push({
          file,
          changed: false,
          written: false,
          ...(isSharedBase ? { skippedBase: true } : {}),
          removedNodes: [],
          removedParams: [],
          removedPalette: [],
          removedLayout: [],
          prunedGroups: [],
          error: `掃除後の再検証に失敗したため適用できません: ${firstErr?.message ?? formatIssues(currentCompile.issues)}`,
        });
        continue;
      }

      if (changed) {
        stagedTexts.set(absKey, current);
      }
      const reportIndex = reports.length;
      reports.push({
        file,
        changed,
        written: false,
        ...(isSharedBase ? { skippedBase: true } : {}),
        removedNodes,
        removedParams,
        removedPalette,
        removedLayout,
        prunedGroups,
      });
      if (changed && doWrite) {
        pendingWrites.push({ abs, key: absKey, text: current, reportIndex });
      }
    } catch (err) {
      hadError = true;
      reports.push({
        file,
        changed: false,
        written: false,
        removedNodes: [],
        removedParams: [],
        removedPalette: [],
        removedLayout: [],
        prunedGroups: [],
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 全変更候補が子孫グラフまで壊さないか一括検証してから原子的に書き込む
  if (doWrite && pendingWrites.length > 0) {
    const affectedDependents = new Set<string>();
    for (const pw of pendingWrites) {
      const deps = reverseExtends.get(pw.key);
      if (deps) {
        for (const dep of deps) affectedDependents.add(dep);
      }
    }
    let dependentError: string | null = null;
    for (const depAbs of affectedDependents) {
      const depKey = normalizePathKey(depAbs);
      const depText = stagedTexts.get(depKey) ?? readFileSync(depAbs, "utf8");
      const recheck = compileGraphText(depText, {
        loadImage: makeImageLoader(depAbs),
        loadStyle: makeStyleLoader(depAbs),
        loadGraph: makeOverlayGraphLoader(depAbs, stagedTexts),
        basePath: depAbs,
      });
      if (!recheck.graph) {
        const firstErr = recheck.issues.find((i) => i.severity === "error");
        dependentError = `依存グラフ "${depAbs}" の再検証に失敗したため一括保存を中止しました: ${firstErr?.message ?? formatIssues(recheck.issues)}`;
        break;
      }
    }
    if (dependentError) {
      hadError = true;
      for (const pw of pendingWrites) {
        const prev = reports[pw.reportIndex]!;
        reports[pw.reportIndex] = { ...prev, written: false, error: dependentError };
      }
    } else {
      for (const pw of pendingWrites) {
        writeFileAtomic(pw.abs, pw.text);
        const prev = reports[pw.reportIndex]!;
        reports[pw.reportIndex] = { ...prev, written: true };
      }
    }
  }

  return { version: 1, write: doWrite, ok: !hadError, files: reports };
}

export function cmdClean(args: string[]): number {
  const inputs: string[] = [];
  let write = false;
  let pruneLayout = true;
  let pruneGroups = true;
  let prunePalette = true;
  let asJson = false;

  for (const a of args) {
    if (a === "--write") write = true;
    else if (a === "--no-layout") pruneLayout = false;
    else if (a === "--no-groups") pruneGroups = false;
    else if (a === "--no-palette") prunePalette = false;
    else if (a === "--json") asJson = true;
    else if (a.startsWith("-")) {
      process.stderr.write(`ERROR [E_CLI] clean: 未知のオプション "${a}" です。\n  修正方法: pxgraph clean <files|dirs...> [--write] [--no-layout] [--no-groups] [--no-palette] [--json]\n`);
      return 1;
    } else {
      inputs.push(a);
    }
  }

  if (inputs.length === 0) {
    process.stderr.write(
      "ERROR [E_CLI] clean: 掃除するグラフファイルまたはフォルダを指定してください。\n  修正方法: pxgraph clean examples/ [--write]\n",
    );
    return 1;
  }

  try {
    const summary = runCleanJob({ inputs, write, pruneLayout, pruneGroups, prunePalette });
    if (asJson) {
      process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
    } else {
      const targetCount = summary.files.filter((f) => f.changed).length;
      process.stdout.write(
        `clean ${summary.files.length} 件（${write ? "書き戻しモード" : "確認のみ — 適用するには --write"}、変更対象 ${targetCount} 件）\n`,
      );
      for (const r of summary.files) {
        const status = r.error ? "ERR" : r.written ? "CLEANED" : r.changed ? "CANDIDATE" : r.skippedBase ? "SKIP_BASE" : "CLEAN";
        const details: string[] = [];
        if (r.skippedBase) details.push("親グラフ保護（extends 依存あり）");
        if (r.removedNodes.length > 0) details.push(`nodes:[${r.removedNodes.join(",")}]`);
        if (r.removedParams.length > 0) details.push(`params:[${r.removedParams.join(",")}]`);
        if (r.removedPalette.length > 0) details.push(`palette:[${r.removedPalette.join(",")}]`);
        if (r.removedLayout.length > 0) details.push(`layout:[${r.removedLayout.join(",")}]`);
        if (r.prunedGroups.length > 0) details.push(`groups:[${r.prunedGroups.join(",")}]`);
        if (r.error) details.push(r.error);
        process.stdout.write(`  [${status}] ${r.file}${details.length > 0 ? ` — ${details.join(" / ")}` : ""}\n`);
      }
    }
    return summary.ok ? 0 : 1;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_CLEAN] clean: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 対象パスを確認して再実行する。\n`,
    );
    return 1;
  }
}
