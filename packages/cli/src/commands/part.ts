// `pxgraph part` — 再利用部品の一覧表示・CST 取り込み・ノード群からの部品抽出。

import {
  EditError,
  compileGraphText,
  extractPartCst,
  importPart,
  parseJson,
  partPlan,
  renderGraph,
  suggest,
  suggestPartClusters,
  type ImageLoader,
  type JsonObject,
  type JsonValue,
  type PixelBuffer,
} from "@pxgraph/core";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { writeFileAtomic } from "../build-cache";
import { formatIssues } from "../format";
import { findRepoAsset, makeGraphLoader, makeStyleLoader } from "../loaders";
import { decodePng } from "../png";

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

function framesByteEqual(a: readonly PixelBuffer[], b: readonly PixelBuffer[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const fa = a[i]!;
    const fb = b[i]!;
    if (fa.width !== fb.width || fa.height !== fb.height || fa.rgba.length !== fb.rgba.length) return false;
    for (let p = 0; p < fa.rgba.length; p++) {
      if (fa.rgba[p] !== fb.rgba[p]) return false;
    }
  }
  return true;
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

export function runPartExtract(args: string[]): number {
  let nodesArg: string | undefined;
  let auto = false;
  let label: string | undefined;
  let doWrite = false;
  let asJson = false;
  const pos: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--nodes") {
      nodesArg = args[++i];
      if (!nodesArg || nodesArg.startsWith("-")) {
        process.stderr.write("ERROR [E_CLI] part extract: --nodes の後にノード ID を指定してください。\n  修正方法: --nodes body,shaded,lined\n");
        return 1;
      }
    } else if (a === "--auto") auto = true;
    else if (a === "--label") {
      label = args[++i];
      if (label === undefined) {
        process.stderr.write("ERROR [E_CLI] part extract: --label の後に表示名を指定してください。\n  修正方法: --label 影付け\n");
        return 1;
      }
    } else if (a === "--write") doWrite = true;
    else if (a === "--json") asJson = true;
    else if (a.startsWith("-")) {
      process.stderr.write(
        `ERROR [E_CLI] part extract: 未知のオプション "${a}" です。\n  修正方法: pxgraph part extract <file.px.json> [partName] (--nodes id1,id2,... | --auto) [--label <表示名>] [--write] [--json]\n`,
      );
      return 1;
    } else pos.push(a);
  }

  const file = pos[0];
  let partName = pos[1];
  const usage = "pxgraph part extract <file.px.json> [partName] (--nodes <id1,id2,...> | --auto) [--label <表示名>] [--write] [--json]";
  if (!file || pos.length > 2) {
    process.stderr.write(`ERROR [E_CLI] part extract: 対象ファイルと（任意の）部品名を指定してください。\n  修正方法: ${usage}\n`);
    return 1;
  }
  if (!auto && !nodesArg?.trim()) {
    process.stderr.write(`ERROR [E_CLI] part extract: --nodes <id1,id2,...> または --auto を指定してください。\n  修正方法: ${usage}\n`);
    return 1;
  }
  if (auto && nodesArg?.trim()) {
    process.stderr.write("ERROR [E_CLI] part extract: --nodes と --auto は同時指定できません。\n  修正方法: どちらか一方を指定する。\n");
    return 1;
  }

  try {
    const absFile = resolve(file);
    const original = readFileSync(absFile, "utf8");
    const parsed = parseJson(original);
    if (!isObj(parsed.value) || !isObj(parsed.value.nodes)) {
      throw new Error(`${file} を有効なグラフ JSON として読めません。`);
    }
    const rawNodes = parsed.value.nodes;
    const rawParts = isObj(parsed.value.parts) ? parsed.value.parts : {};
    const compileOpts = {
      loadImage: makeImageLoader(absFile),
      loadStyle: makeStyleLoader(absFile),
      loadGraph: makeGraphLoader(absFile),
      basePath: absFile,
    };
    const pre = compileGraphText(original, compileOpts);
    if (!pre.graph) {
      process.stderr.write(formatIssues(pre.issues) + "\n");
      process.stderr.write(`ERROR [E_VALIDATE] ${file}: 元のグラフに検証エラーがあるため部品抽出できません。\n  修正方法: 先に pxgraph validate のエラーを直す。\n`);
      return 1;
    }

    const reservedIds = new Set<string>([...pre.graph.nodes.keys(), ...pre.graph.partInstances.keys()]);
    const reservedPartNames = new Set<string>(pre.graph.parts.keys());
    const pinnedNodeIds = new Set<string>();
    for (const pl of pre.graph.parallax) pinnedNodeIds.add(pl.node);
    for (const sl of pre.graph.slots) pinnedNodeIds.add(sl.node);
    for (const hb of pre.graph.hitboxes) {
      if (hb.node) pinnedNodeIds.add(hb.node);
    }

    let selectedIds: string[];
    if (auto) {
      const clusters = suggestPartClusters(rawNodes, rawParts, parsed.value);
      if (clusters.length === 0) {
        throw new Error("自動抽出できる単一出口の連結ノード群（3〜10 ノード）が見つかりませんでした。--nodes で明示指定してください。");
      }
      selectedIds = clusters[0]!.nodes;
      if (!partName) {
        let autoName = clusters[0]!.name;
        for (let i = 2; autoName in rawParts || reservedPartNames.has(autoName); i++) {
          autoName = `${clusters[0]!.name}${i}`;
        }
        partName = autoName;
      }
    } else {
      selectedIds = [...new Set(nodesArg!.split(",").map((s) => s.trim()).filter(Boolean))];
      if (selectedIds.length === 0) {
        throw new Error("--nodes に 1 つ以上のノード ID をカンマ区切りで指定してください。");
      }
      if (!partName) {
        const base = selectedIds[selectedIds.length - 1]!.replace(/[^a-zA-Z0-9_]/g, "");
        const head = base ? base[0]!.toLowerCase() + base.slice(1) : "subpx";
        const safeHead = /^[a-z]/.test(head) ? head : `part_${head}`;
        partName = `${safeHead}Part`;
        for (let i = 2; partName in rawParts || reservedPartNames.has(partName); i++) {
          partName = `${safeHead}Part${i}`;
        }
      }
    }
    if (partName.startsWith("part.")) partName = partName.slice("part.".length);

    const extractOpts = { reservedIds, reservedPartNames, pinnedNodeIds };
    const plan = partPlan(original, selectedIds, extractOpts);
    const extracted = extractPartCst(original, selectedIds, partName, label, extractOpts);
    const after = compileGraphText(extracted.text, compileOpts);
    if (!after.graph) {
      process.stderr.write(formatIssues(after.issues) + "\n");
      process.stderr.write(`ERROR [E_VALIDATE] ${file}: 部品抽出後の再検証に失敗したため保存しませんでした。\n  修正方法: 抽出ノードの組み合わせを見直す。\n`);
      return 1;
    }

    const beforeRender = renderGraph(pre.graph);
    const afterRender = renderGraph(after.graph);
    if (!framesByteEqual(beforeRender.frames, afterRender.frames)) {
      process.stderr.write(
        `ERROR [E_PART] ${file}: 部品抽出後に描画結果が変化したため保存を中止しました（継承ノード衝突や未対応参照の可能性があります）。\n  修正方法: 抽出するノード範囲と部品名を見直す。\n`,
      );
      return 1;
    }

    const afterParsed = parseJson(extracted.text);
    const afterTopCount =
      isObj(afterParsed.value) && isObj(afterParsed.value.nodes)
        ? Object.keys(afterParsed.value.nodes).length
        : Object.keys(rawNodes).length - selectedIds.length + 1;

    if (doWrite) writeFileAtomic(absFile, extracted.text);

    const report = {
      file,
      written: doWrite,
      partName,
      partType: `part.${partName}`,
      instanceId: extracted.id,
      extractedNodes: selectedIds,
      inputs: plan.inputs,
      out: plan.out,
      topLevelNodesBefore: Object.keys(rawNodes).length,
      topLevelNodesAfter: afterTopCount,
    };

    if (asJson) {
      process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    } else {
      const verb = doWrite ? "extracted" : "dry-run extract";
      process.stdout.write(
        `${verb} part.${partName}（${selectedIds.length} ノード -> 1 ノード "${extracted.id}"、トップレベル ${report.topLevelNodesBefore} -> ${report.topLevelNodesAfter}）\n`,
      );
      process.stdout.write(`  抽出ノード: ${selectedIds.join(", ")}\n`);
      process.stdout.write(
        `  入力: ${plan.inputs.length > 0 ? plan.inputs.map((i) => `${i.name} <- ${i.source}`).join(", ") : "なし"} / 出力: ${plan.out}\n`,
      );
      if (!doWrite) {
        process.stdout.write("  ※ 確認のみです。ファイルへ適用するには --write を付けて再実行してください。\n");
      }
    }
    return 0;
  } catch (err) {
    const code = err instanceof EditError ? err.code : "E_PART";
    process.stderr.write(
      `ERROR [${code}] part extract: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 抽出対象のノード ID と部品名を確認する。\n`,
    );
    return 1;
  }
}

export function cmdPart(args: string[]): number {
  const sub = args[0];
  if (sub === "list") {
    const asJson = args.includes("--json");
    const file =
      args.slice(1).find((a) => !a.startsWith("-")) ??
      findRepoAsset("skills/pxgraph/parts/common.px.json", import.meta.url);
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
    const sourcePath = fromFile ?? findRepoAsset("skills/pxgraph/parts/common.px.json", import.meta.url);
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
    const recheck = compileGraphText(after, {
      loadImage: makeImageLoader(targetFile),
      loadStyle: makeStyleLoader(targetFile),
      loadGraph: makeGraphLoader(targetFile),
      basePath: resolve(targetFile),
    });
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
