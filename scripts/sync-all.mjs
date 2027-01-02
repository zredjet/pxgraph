// 生成ドキュメント（docs/NODES.md）・スキル資産（skills/pxgraph/recipes, presets）・
// ドキュメント件数/コマンド整合性を一括同期・検証する単一スクリプト。
//
// 使い方:
//   node scripts/sync-all.mjs          生成物を最新状態に同期し、ドキュメント整合性も検証する
//   node scripts/sync-all.mjs --check  厳密に読み取り専用でドリフトを検知する（CI 用・dist/ を一切書き換えない）

import { build } from "esbuild";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { syncSkillAssets } from "./sync-skill.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

function normalizeEntryPath(p) {
  let abs = resolve(p);
  try {
    abs = realpathSync.native(abs);
  } catch {
    try {
      abs = realpathSync(abs);
    } catch {
      // ignore
    }
  }
  return process.platform === "win32" || process.platform === "darwin" ? abs.toLowerCase() : abs;
}

/**
 * ワークスペースを一切汚さず、esbuild（write: false + os.tmpdir）でライブ TS ソースから
 * ノード・CLI・MCP レジストリを読み込む。
 */
async function loadLiveRegistries(repoRoot) {
  const res = await build({
    stdin: {
      contents: `
        export { ALL_NODES, formatNodesMarkdown } from "./packages/core/src/index.ts";
        export { CLI_COMMANDS, CLI_COMMAND_MAP } from "./packages/cli/src/operations/cli-registry.ts";
        export { MCP_TOOLS, MCP_TOOL_ORDER } from "./packages/cli/src/operations/mcp-registry.ts";
      `,
      resolveDir: repoRoot,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "node22",
    alias: {
      "@pxgraph/core": join(repoRoot, "packages/core/src/index.ts"),
    },
    logLevel: "silent",
  });
  const tmpDir = mkdtempSync(join(tmpdir(), "pxgraph-sync-all-"));
  try {
    const modPath = join(tmpDir, "registries.mjs");
    writeFileSync(modPath, res.outputFiles[0].contents);
    return await import(pathToFileURL(modPath).href);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function checkAllCountOccurrences(text, fileLabel, regex, expectedNum, itemLabel, errors) {
  const matches = [...text.matchAll(regex)];
  if (matches.length === 0) {
    errors.push(`DOC_DRIFT: ${fileLabel} に「${itemLabel}」の件数表記（${expectedNum}）が見つかりません。`);
    return;
  }
  for (const m of matches) {
    const found = Number(m[1]);
    if (found !== expectedNum) {
      errors.push(`DOC_DRIFT: ${fileLabel} に古い${itemLabel}件数 "${m[0]}" が残っています（期待: ${expectedNum}）。`);
    }
  }
}

function checkCommandReferences(sectionText, fileLabel, cliCommandMap, errors) {
  const seen = new Set();
  for (const line of sectionText.split("\n")) {
    if (!line.startsWith("|")) continue;
    // マークダウン表の 1 列目（コマンド列）だけを厳密に抽出する（2 列目の説明文にある `item` / `char` 等と混同しない）
    const cells = line.split("|");
    const col1 = (cells[1] ?? "").trim();
    if (!col1.includes("`pxgraph ")) continue;

    const primaryRe = /`pxgraph ([a-z][a-z0-9-]*)([^`]*)`/g;
    let m;
    while ((m = primaryRe.exec(col1)) !== null) {
      const candidates = [m[1]];
      const tail = m[2] ?? "";
      if (/^(?:\s*\/\s*[a-z][a-z0-9-]*)+$/.test(tail)) {
        for (const extra of tail.split("/").map((s) => s.trim()).filter(Boolean)) {
          candidates.push(extra);
        }
      }
      for (const sub of candidates) {
        if (seen.has(sub)) continue;
        seen.add(sub);
        if (!cliCommandMap.has(sub)) {
          errors.push(`DOC_DRIFT: ${fileLabel} が未登録コマンド "pxgraph ${sub}" を参照しています。`);
        }
      }
    }
    const pairedRe = /`\s*\/\s*`([a-z][a-z0-9-]*)(?:[\s`]|$)/g;
    while ((m = pairedRe.exec(col1)) !== null) {
      const sub = m[1];
      if (seen.has(sub)) continue;
      seen.add(sub);
      if (!cliCommandMap.has(sub)) {
        errors.push(`DOC_DRIFT: ${fileLabel} が未登録ペアコマンド "${sub}" を参照しています。`);
      }
    }
  }
  if (seen.size === 0) {
    errors.push(`DOC_DRIFT: ${fileLabel} のコマンド表からコマンド参照を 1 件も検出できませんでした。`);
  }
}

/**
 * README.md と skills/pxgraph/SKILL.md の件数表記・コマンド参照を非破壊に厳密検査する。
 * （手書きキュレーション表は一切上書きしない。）
 */
function checkCuratedDocConsistency(repoRoot, counts, cliCommandMap) {
  const errors = [];
  const { nodeCount, mcpCount, recipeCount, presetCount } = counts;

  const readmePath = join(repoRoot, "README.md");
  if (!existsSync(readmePath)) {
    errors.push("DOC_DRIFT: README.md が存在しません。");
  } else {
    const readme = readFileSync(readmePath, "utf8");
    // バッジ・全件数表記を全箇所検証
    if (!new RegExp(`Nodes-${nodeCount}-`).test(readme)) {
      errors.push(`DOC_DRIFT: README.md ノードバッジ Nodes-${nodeCount} がコード定義と一致しません。`);
    }
    checkAllCountOccurrences(readme, "README.md", /全 (\d+) ノード/g, nodeCount, "ノード", errors);
    checkAllCountOccurrences(readme, "README.md", /全 (\d+) ツール/g, mcpCount, "MCP ツール", errors);
    // プリセット・レシピのアンカー付き件数検証
    if (!new RegExp(`\\*\\*${presetCount} 種\\*\\*\\s*のプリセット`).test(readme)) {
      errors.push(`DOC_DRIFT: README.md のプリセット件数「**${presetCount} 種** のプリセット」が一致しません。`);
    }
    if (!new RegExp(`\\*\\*${recipeCount} 種\\*\\*\\s*のレシピ`).test(readme)) {
      errors.push(`DOC_DRIFT: README.md のレシピ件数「**${recipeCount} 種** のレシピ」が一致しません。`);
    }
    // CLI リファレンス表の全コマンド参照を検証
    const cliRefMatch = readme.match(/## CLI リファレンス([\s\S]*?)\n---\n/);
    if (!cliRefMatch) {
      errors.push("DOC_DRIFT: README.md に `## CLI リファレンス` セクションが見つかりません。");
    } else {
      checkCommandReferences(cliRefMatch[1], "README.md (CLI リファレンス)", cliCommandMap, errors);
    }
  }

  const skillPath = join(repoRoot, "skills/pxgraph/SKILL.md");
  if (!existsSync(skillPath)) {
    errors.push("DOC_DRIFT: skills/pxgraph/SKILL.md が存在しません。");
  } else {
    const skill = readFileSync(skillPath, "utf8");
    // 履歴セクション（## Phase 7 以降）より前の現行ガイド本文で全件数を検証する
    const historyIdx = skill.indexOf("## Phase 7");
    const liveSkill = historyIdx >= 0 ? skill.slice(0, historyIdx) : skill;

    checkAllCountOccurrences(liveSkill, "skills/pxgraph/SKILL.md", /全 (\d+) ノード/g, nodeCount, "ノード", errors);
    checkAllCountOccurrences(liveSkill, "skills/pxgraph/SKILL.md", /全 (\d+) ツール/g, mcpCount, "MCP ツール", errors);
    if (!new RegExp(`${recipeCount} 種のレシピ`).test(liveSkill)) {
      errors.push(`DOC_DRIFT: skills/pxgraph/SKILL.md のレシピ件数「${recipeCount} 種のレシピ」が一致しません。`);
    }
    if (!new RegExp(`${presetCount} 種のキュレーション済みプリセット集`).test(liveSkill)) {
      errors.push(
        `DOC_DRIFT: skills/pxgraph/SKILL.md のプリセット件数「${presetCount} 種のキュレーション済みプリセット集」が一致しません。`,
      );
    }

    const cmdSectionMatch = liveSkill.match(/## コマンド([\s\S]*?)\n---/);
    if (!cmdSectionMatch) {
      errors.push("DOC_DRIFT: skills/pxgraph/SKILL.md に `## コマンド` セクションが見つかりません。");
    } else {
      checkCommandReferences(cmdSectionMatch[1], "skills/pxgraph/SKILL.md (コマンド)", cliCommandMap, errors);
    }
  }

  return errors;
}

export async function runSyncAll(repoRoot, options = {}) {
  const check = options.check ?? false;
  const quiet = options.quiet ?? false;
  const registries = await loadLiveRegistries(repoRoot);
  const { ALL_NODES, formatNodesMarkdown, CLI_COMMANDS, CLI_COMMAND_MAP, MCP_TOOLS } = registries;

  const diffs = [];

  // 1. docs/NODES.md
  const nodesMdPath = join(repoRoot, "docs/NODES.md");
  const expectedNodesMd = Buffer.from(formatNodesMarkdown() + "\n", "utf8");
  const nodesMdMatches = existsSync(nodesMdPath) && readFileSync(nodesMdPath).equals(expectedNodesMd);
  if (!nodesMdMatches) {
    if (check) {
      diffs.push(existsSync(nodesMdPath) ? "MODIFIED docs/NODES.md" : "MISSING docs/NODES.md");
    } else {
      mkdirSync(dirname(nodesMdPath), { recursive: true });
      writeFileSync(nodesMdPath, expectedNodesMd);
      if (!quiet) console.log(`Synced docs/NODES.md (${ALL_NODES.length} nodes)`);
    }
  }

  // 2. skills/pxgraph/recipes & presets
  const skillRes = syncSkillAssets(repoRoot, { check, quiet });
  diffs.push(...skillRes.diffs);

  // 3. Curated doc count / command consistency (read-only in both modes)
  const docErrors = checkCuratedDocConsistency(
    repoRoot,
    {
      nodeCount: ALL_NODES.length,
      mcpCount: MCP_TOOLS.length,
      recipeCount: skillRes.recipeCount,
      presetCount: skillRes.presetCount,
    },
    CLI_COMMAND_MAP,
  );
  diffs.push(...docErrors);

  return {
    ok: diffs.length === 0,
    diffs,
    summary: {
      nodes: ALL_NODES.length,
      cliCommands: CLI_COMMANDS.length,
      mcpTools: MCP_TOOLS.length,
      recipes: skillRes.recipeCount,
      presets: skillRes.presetCount,
    },
  };
}

const isMain = Boolean(
  process.argv[1] && normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url)),
);

if (isMain) {
  const check = process.argv.includes("--check");
  const res = await runSyncAll(root, { check });
  if (!res.ok) {
    console.error(`sync-all: FAILED (${res.diffs.length} issues)`);
    for (const d of res.diffs) console.error(`  ${d}`);
    if (check) {
      console.error("  修正方法: 生成物の差分は `pnpm sync` で更新し、README.md / SKILL.md の件数表記も合わせて更新する。");
    }
    process.exitCode = 1;
  } else {
    const s = res.summary;
    console.log(
      `sync-all: OK (${check ? "check" : "sync"}) — nodes=${s.nodes}, cli=${s.cliCommands}, mcp=${s.mcpTools}, recipes=${s.recipes}, presets=${s.presets}`,
    );
  }
}
