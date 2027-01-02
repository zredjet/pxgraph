#!/usr/bin/env node
// Stage 3 差分オラクル: base コミット vs 現行ツリーで CLI / MCP / Build (全14ターゲット) の完全互換性を検証する。
//
// 使い方:
//   node scripts/cli-mcp-verify.mjs --base 30d04b9
//   node scripts/cli-mcp-verify.mjs --self

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  let baseRef = "30d04b9";
  let selfMode = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--base" && argv[i + 1]) {
      baseRef = argv[++i];
    } else if (a === "--self") {
      selfMode = true;
    } else if (a === "--help" || a === "-h") {
      console.log("使い方: node scripts/cli-mcp-verify.mjs [--base <git-ref>] [--self]");
      process.exit(0);
    }
  }
  return { baseRef, selfMode };
}

const LIB_ENTRY_SOURCE = `
export { dispatchCli } from "./main";
export { handleMcpRequest } from "./mcp";
export { cmdBuild } from "./build";
`;

const DRIVER_SOURCE = `
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

const [libPath, examplesDir, workDir, treeRoot] = process.argv.slice(2);
const { dispatchCli, handleMcpRequest, cmdBuild } = await import(pathToFileURL(libPath).href);

function sha256Buf(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

async function captureCli(args, cwd) {
  const prevCwd = process.cwd();
  let stdout = "";
  let stderr = "";
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = (chunk) => {
    stdout += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    return true;
  };
  process.stderr.write = (chunk) => {
    stderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    return true;
  };
  let code = -1;
  try {
    if (cwd) process.chdir(cwd);
    code = await dispatchCli(args);
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
    process.chdir(prevCwd);
  }
  return { code, stdout, stderr };
}

function normalizeText(str, replacements) {
  let out = str.replace(/\\\\/g, "/");
  for (const [needle, token] of replacements) {
    if (!needle) continue;
    const posixNeedle = needle.replace(/\\\\/g, "/");
    out = out.split(posixNeedle).join(token);
  }
  return out;
}

function normalizeBuildLog(str, replacements) {
  return normalizeText(str, replacements).replace(/\\(\\d+ms\\)/g, "(<MS>)").replace(/所要時間: \\d+ms/g, "所要時間: <MS>");
}

function normalizeValueDeep(val, replacements) {
  if (typeof val === "string") {
    const trimmed = val.trim();
    if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      try {
        const inner = JSON.parse(val);
        return JSON.stringify(normalizeValueDeep(inner, replacements), null, 2);
      } catch {
        // 通常文字列として正規化
      }
    }
    return normalizeText(val, replacements);
  }
  if (Array.isArray(val)) return val.map((v) => normalizeValueDeep(v, replacements));
  if (val && typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = normalizeValueDeep(v, replacements);
    return out;
  }
  return val;
}

function snapshotDir(rootDir, replacements) {
  const files = {};
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else {
        const rel = relative(rootDir, full).replace(/\\\\/g, "/");
        if (rel.endsWith(".pxgraph-cache.json")) continue;
        const raw = readFileSync(full);
        if (rel.endsWith(".json") || rel.endsWith(".ts") || rel.endsWith(".gd") || rel.endsWith(".cs") || rel.endsWith(".md")) {
          const norm = normalizeText(raw.toString("utf8"), replacements);
          files[rel] = { size: Buffer.byteLength(norm, "utf8"), sha256: sha256Buf(Buffer.from(norm, "utf8")) };
        } else {
          files[rel] = { size: raw.length, sha256: sha256Buf(raw) };
        }
      }
    }
  };
  walk(rootDir);
  return files;
}

async function main() {
  const replacements = [
    [workDir, "<WORK>"],
    [examplesDir, "<EXAMPLES>"],
    [treeRoot, "<REPO>"],
  ];

  const cwdA = join(workDir, "cwd-a");
  const cwdB = join(workDir, "cwd-b");
  const unrelatedCwd = join(workDir, "unrelated-cwd");
  mkdirSync(cwdA, { recursive: true });
  mkdirSync(cwdB, { recursive: true });
  mkdirSync(unrelatedCwd, { recursive: true });

  const gem = join(examplesDir, "gem.px.json");
  const knight = join(examplesDir, "knight-clips.px.json");

  // 1. CLI 契約検証
  const cli = {};
  const runCliCase = async (key, args, cwd) => {
    const res = await captureCli(args, cwd);
    cli[key] = {
      code: res.code,
      stdout: normalizeText(res.stdout, replacements),
      stderr: normalizeText(res.stderr, replacements),
    };
  };

  await runCliCase("help_flag", ["--help"], cwdA);
  await runCliCase("help_short", ["-h"], cwdA);
  await runCliCase("no_args", [], cwdA);
  await runCliCase("pixelize_no_args", ["pixelize"], cwdA);
  await runCliCase("ingest_no_args", ["ingest"], cwdA);
  await runCliCase("typo_suggest", ["rndr"], cwdA);
  await runCliCase("unknown_cmd", ["zzznosuchcommand"], cwdA);
  await runCliCase("validate_cwdA", ["validate", gem], cwdA);
  await runCliCase("validate_cwdB", ["validate", gem], cwdB);
  await runCliCase("info_json_cwdA", ["info", gem, "--json"], cwdA);
  await runCliCase("info_json_cwdB", ["info", gem, "--json"], cwdB);
  await runCliCase("motions_json", ["motions", "--json"], cwdA);
  await runCliCase("nodes_detail", ["nodes", "draw.rect"], cwdA);
  await runCliCase("part_list", ["part", "list", knight], cwdA);
  await runCliCase("score_json", ["score", gem, "--json"], cwdA);
  await runCliCase("lint_json", ["lint", gem, "--json"], cwdA);

  // 2. MCP 契約検証（handleMcpRequest は同期呼び出し・stdio 汚染ゼロを同時検証）
  const prevCwd = process.cwd();
  process.chdir(unrelatedCwd);
  const mcp = {};
  let mcpStdoutPollution = "";
  let mcpStderrPollution = "";
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = (chunk) => {
    mcpStdoutPollution += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    return true;
  };
  process.stderr.write = (chunk) => {
    mcpStderrPollution += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    return true;
  };
  try {
    mcp.initialize = handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize" });
    mcp.notification = handleMcpRequest({ jsonrpc: "2.0", method: "notifications/initialized" });
    mcp.toolsList = handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    mcp.resourcesList = handleMcpRequest({ jsonrpc: "2.0", id: 3, method: "resources/list" });
    mcp.resourceSkill = handleMcpRequest({
      jsonrpc: "2.0",
      id: 4,
      method: "resources/read",
      params: { uri: "pxgraph://skill" },
    });
    mcp.callNodes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "px_nodes", arguments: { types: ["draw.rect"] } },
    });
    mcp.callValidate = handleMcpRequest({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "px_validate", arguments: { file: gem } },
    });
    mcp.callScore = handleMcpRequest({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "px_score", arguments: { file: gem } },
    });
    mcp.callLint = handleMcpRequest({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "px_lint", arguments: { inputs: [gem] } },
    });
    mcp.callLintBogus = handleMcpRequest({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "px_lint", arguments: { inputs: [gem], bogus: true } },
    });
    mcp.callRender = handleMcpRequest({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "px_render", arguments: { file: gem } },
    });
    const mcpWinOut = join(workDir, "mcp-win");
    mcp.callWindow = handleMcpRequest({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "px_rpgmaker_window", arguments: { theme: "classic", outDir: mcpWinOut } },
    });
    mcp.callMissingName = handleMcpRequest({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: {},
    });
    mcp.callUnknownTool = handleMcpRequest({
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: { name: "px_does_not_exist", arguments: {} },
    });
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
    process.chdir(prevCwd);
  }
  const mcpNormalized = normalizeValueDeep(mcp, replacements);

  // 3. Build 契約検証（全 14 ターゲット種別 + reportDir + hd2dManifest + cold/warm + noContact + 衝突拒否）
  const buildFullDir = join(workDir, "build-full");
  mkdirSync(buildFullDir, { recursive: true });
  const fullCfgPath = join(buildFullDir, "pxgraph.config.json");
  writeFileSync(
    fullCfgPath,
    JSON.stringify(
      {
        version: 1,
        reportDir: "./reports",
        hd2dManifest: "./hd2d-manifest.json",
        targets: [
          {
            name: "tiles",
            kind: "rpgmaker-tileset",
            atlas: "Dungeon",
            out: "./img/tilesets",
            hd2dChannels: true,
            tilesetJson: true,
            sheets: { A3: [join(examplesDir, "rpg-dungeon-wall.px.json")] },
          },
          {
            name: "chars",
            kind: "rpgmaker-characters",
            atlas: "!Crystal",
            object: true,
            out: "./img/characters",
            hd2dChannels: true,
            entries: [join(examplesDir, "crystal-shrine.px.json")],
          },
          {
            name: "icons",
            kind: "rpgmaker-icons",
            atlas: "IconSet",
            out: "./img/system",
            entries: [join(examplesDir, "gem.px.json"), join(examplesDir, "sword.px.json")],
          },
          {
            name: "faces",
            kind: "rpgmaker-faces",
            atlas: "Heroine",
            out: "./img/faces",
            entries: [join(examplesDir, "rpg-portrait-heroine.px.json")],
          },
          {
            name: "window",
            kind: "rpgmaker-window",
            atlas: "Window",
            out: "./img/system",
            theme: "classic",
          },
          {
            name: "sv_actors",
            kind: "rpgmaker-sv-actor",
            atlas: "Actor1",
            out: "./img/sv_actors",
            file: join(examplesDir, "rpg-sv-hero.px.json"),
            variant: "knight",
            hd2dChannels: true,
          },
          {
            name: "weapons",
            kind: "rpgmaker-weapons",
            atlas: "Weapons",
            out: "./img/system",
            hd2dChannels: true,
            entries: [join(examplesDir, "sword.px.json")],
          },
          {
            name: "states",
            kind: "rpgmaker-states",
            atlas: "States",
            out: "./img/system",
            entries: [join(examplesDir, "gem.px.json")],
          },
          {
            name: "balloon",
            kind: "rpgmaker-balloon",
            atlas: "Balloon",
            out: "./img/system",
            entries: [join(examplesDir, "gem.px.json")],
          },
          {
            name: "enemies",
            kind: "rpgmaker-enemies",
            atlas: "Enemies",
            out: "./img/enemies",
            hd2dChannels: true,
            entries: [{ file: join(examplesDir, "slime.px.json"), name: "Slime" }],
          },
          {
            name: "battleback",
            kind: "rpgmaker-battleback",
            atlas: "DungeonBB",
            out: "./img/battlebacks1",
            file: join(examplesDir, "parallax-horizon.px.json"),
            width: 1280,
            height: 720,
            hd2dChannels: true,
          },
          {
            name: "ui_single",
            kind: "image",
            atlas: "UI",
            out: "./img/system",
            entries: [{ file: join(examplesDir, "ui-panel.px.json"), name: "ButtonSet", scale: 2 }],
          },
          {
            name: "export_rpg",
            kind: "export",
            format: "rpgmaker",
            out: "./img/characters",
            inputs: [join(examplesDir, "hero-4dir.px.json")],
            hd2dChannels: true,
          },
          {
            name: "pack_rpg",
            kind: "pack",
            format: "rpgmaker",
            atlas: "PackedB",
            out: "./img/tilesets",
            inputs: [join(examplesDir, "gem.px.json")],
          },
        ],
      },
      null,
      2,
    ),
    "utf8",
  );

  const captureBuild = async (args) => {
    let stdout = "";
    let stderr = "";
    const origOut = process.stdout.write.bind(process.stdout);
    const origErr = process.stderr.write.bind(process.stderr);
    process.stdout.write = (c) => {
      stdout += typeof c === "string" ? c : Buffer.from(c).toString("utf8");
      return true;
    };
    process.stderr.write = (c) => {
      stderr += typeof c === "string" ? c : Buffer.from(c).toString("utf8");
      return true;
    };
    let code = -1;
    try {
      code = await cmdBuild(args);
    } finally {
      process.stdout.write = origOut;
      process.stderr.write = origErr;
    }
    return {
      code,
      stdout: normalizeText(stdout, replacements),
      stderr: normalizeText(stderr, replacements),
    };
  };

  const coldBuild = await captureBuild([fullCfgPath]);
  const coldFiles = snapshotDir(buildFullDir, replacements);
  const warmBuild = await captureBuild([fullCfgPath]);
  const warmFiles = snapshotDir(buildFullDir, replacements);

  // noContact ビルド
  const noContactDir = join(workDir, "build-nocontact");
  mkdirSync(noContactDir, { recursive: true });
  const ncCfgPath = join(noContactDir, "pxgraph.config.json");
  writeFileSync(
    ncCfgPath,
    JSON.stringify({
      version: 1,
      noContact: true,
      targets: [
        {
          name: "tiles_nc",
          kind: "rpgmaker-tileset",
          atlas: "Clean",
          out: "./img/tilesets",
          sheets: { A3: [join(examplesDir, "rpg-dungeon-wall.px.json")] },
        },
        {
          name: "img_nc",
          kind: "image",
          atlas: "UI",
          out: "./img/system",
          entries: [{ file: join(examplesDir, "ui-panel.px.json"), name: "Panel", scale: 2 }],
        },
      ],
    }),
    "utf8",
  );
  const noContactBuild = await captureBuild([ncCfgPath, "--no-cache"]);
  const noContactFiles = snapshotDir(noContactDir, replacements);

  // Tilesets.json 衝突拒否ビルド（異なる atlas 名で同一 patchMzProject + 同一 tilesetId + 同一シート A3 を狙う実 DB 衝突）
  const colDir = join(workDir, "build-collision");
  mkdirSync(colDir, { recursive: true });
  const colCfgPath = join(colDir, "pxgraph.config.json");
  writeFileSync(
    colCfgPath,
    JSON.stringify({
      version: 1,
      targets: [
        {
          name: "t1",
          kind: "rpgmaker-tileset",
          atlas: "TownA",
          out: "./img/tilesets",
          patchMzProject: ".",
          initMzDb: true,
          tilesetId: 1,
          sheets: { A3: [join(examplesDir, "rpg-dungeon-wall.px.json")] },
        },
        {
          name: "t2",
          kind: "rpgmaker-tileset",
          atlas: "TownB",
          out: "./img/tilesets",
          patchMzProject: ".",
          initMzDb: true,
          tilesetId: 1,
          sheets: { A3: [join(examplesDir, "rpg-dungeon-wall.px.json")] },
        },
      ],
    }),
    "utf8",
  );
  const collisionBuild = await captureBuild([colCfgPath, "--no-cache"]);
  const warmCachedTargets = [...warmBuild.stdout.matchAll(/^\\[cached:([^\\]]+)\\]/gm)].map((m) => m[1]).sort();

  const report = {
    cli,
    mcp: mcpNormalized,
    mcpStdioPollution: { stdout: mcpStdoutPollution, stderr: mcpStderrPollution },
    build: {
      coldCode: coldBuild.code,
      coldStdout: normalizeBuildLog(coldBuild.stdout, replacements),
      coldStderr: normalizeBuildLog(coldBuild.stderr, replacements),
      coldFiles,
      warmCode: warmBuild.code,
      warmFilesEqualCold: JSON.stringify(coldFiles) === JSON.stringify(warmFiles),
      cacheFileExists: existsSync(join(buildFullDir, ".pxgraph-cache.json")),
      warmCachedTargets,
      noContactCode: noContactBuild.code,
      noContactFiles,
      collisionCode: collisionBuild.code,
      collisionErrorCode: (collisionBuild.stderr.match(/ERROR \\[([A-Z0-9_]+)\\]/) || [])[1] || "",
      collisionStderr: normalizeBuildLog(collisionBuild.stderr, replacements),
      collisionDbCreated: existsSync(join(colDir, "data", "Tilesets.json")),
    },
  };
  writeFileSync(join(workDir, "report.json"), JSON.stringify(report, null, 2), "utf8");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
`;

async function runTree(treeRoot, label, examplesDir, tmpRoot, trackedFiles) {
  const workDir = join(tmpRoot, `work-${label}`);
  mkdirSync(workDir, { recursive: true });
  const distDir = join(treeRoot, "packages/cli/dist");
  mkdirSync(distDir, { recursive: true });
  const libPath = join(distDir, `_cli_mcp_verify_lib_${label}_${process.pid}.mjs`);
  trackedFiles.add(libPath);
  const driverPath = join(tmpRoot, `driver-${label}.mjs`);
  const coreEntry = join(treeRoot, "packages/core/src/index.ts");

  try {
    await esbuild({
      stdin: {
        contents: LIB_ENTRY_SOURCE,
        resolveDir: join(treeRoot, "packages/cli/src"),
        loader: "ts",
      },
      bundle: true,
      platform: "node",
      target: "node22",
      format: "esm",
      outfile: libPath,
      banner: {
        js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);',
      },
      alias: {
        "@pxgraph/core": coreEntry,
      },
      logLevel: "silent",
    });
    writeFileSync(driverPath, DRIVER_SOURCE, "utf8");

    execFileSync(process.execPath, [driverPath, libPath, examplesDir, workDir, treeRoot], {
      cwd: treeRoot,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    });
    const reportPath = join(workDir, "report.json");
    return JSON.parse(readFileSync(reportPath, "utf8"));
  } finally {
    if (existsSync(libPath)) rmSync(libPath, { force: true });
    trackedFiles.delete(libPath);
  }
}

function diffObjects(path, a, b, diffs) {
  if (diffs.length >= 40) return;
  if (a === b) return;
  if (typeof a !== typeof b || a === null || b === null) {
    diffs.push(`${path}: base=${JSON.stringify(a)?.slice(0, 140)} vs head=${JSON.stringify(b)?.slice(0, 140)}`);
    return;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      diffs.push(`${path}: array len base=${Array.isArray(a) ? a.length : "non-arr"} vs head=${Array.isArray(b) ? b.length : "non-arr"}`);
      return;
    }
    for (let i = 0; i < a.length; i++) diffObjects(`${path}[${i}]`, a[i], b[i], diffs);
    return;
  }
  if (typeof a === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of [...keys].sort()) {
      if (!(k in a)) diffs.push(`${path}.${k}: base に存在せず head のみに存在`);
      else if (!(k in b)) diffs.push(`${path}.${k}: head から欠落`);
      else diffObjects(`${path}.${k}`, a[k], b[k], diffs);
    }
    return;
  }
  diffs.push(`${path}: base=${JSON.stringify(a)?.slice(0, 140)} vs head=${JSON.stringify(b)?.slice(0, 140)}`);
}

async function main() {
  const { baseRef, selfMode } = parseArgs(process.argv.slice(2));
  const rawTmp = mkdtempSync(join(tmpdir(), "pxgraph-cli-mcp-verify-"));
  const tmpRoot = (() => {
    try {
      return realpathSync.native(rawTmp);
    } catch {
      return rawTmp;
    }
  })();
  const examplesDir = join(REPO_ROOT, "examples");
  const trackedFiles = new Set();
  let baseWorktree = null;
  let cleanedUp = false;

  const cleanupAll = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    for (const f of trackedFiles) {
      try {
        if (existsSync(f)) rmSync(f, { force: true });
      } catch {
        // ignore
      }
    }
    if (baseWorktree) {
      try {
        execFileSync("git", ["worktree", "remove", "--force", baseWorktree], {
          cwd: REPO_ROOT,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch {
        // ignore
      }
    }
    rmSync(tmpRoot, { recursive: true, force: true });
  };
  const onSigInt = () => {
    cleanupAll();
    process.exit(130);
  };
  const onSigTerm = () => {
    cleanupAll();
    process.exit(143);
  };
  process.once("SIGINT", onSigInt);
  process.once("SIGTERM", onSigTerm);

  try {
    let baseRoot = REPO_ROOT;
    if (!selfMode) {
      baseWorktree = join(tmpRoot, "base-tree");
      execFileSync("git", ["worktree", "add", "--detach", baseWorktree, baseRef], {
        cwd: REPO_ROOT,
        stdio: ["ignore", "pipe", "pipe"],
      });
      baseRoot = baseWorktree;
    }

    const baseReport = await runTree(baseRoot, "base", examplesDir, tmpRoot, trackedFiles);
    const headReport = await runTree(REPO_ROOT, "head", examplesDir, tmpRoot, trackedFiles);

    // 必須アサーション（base/head 共通の不変条件）
    const invariants = [];
    for (const [tag, rep] of [
      ["base", baseReport],
      ["head", headReport],
    ]) {
      if (rep.build.coldCode !== 0) invariants.push(`${tag}: coldBuild failed (code=${rep.build.coldCode})`);
      if (rep.build.warmCode !== 0) invariants.push(`${tag}: warmBuild failed (code=${rep.build.warmCode})`);
      if (!rep.build.warmFilesEqualCold) invariants.push(`${tag}: warmBuild changed output files`);
      if (!rep.build.cacheFileExists) invariants.push(`${tag}: .pxgraph-cache.json was not written`);
      if ((rep.build.warmCachedTargets?.length ?? 0) !== 14) {
        invariants.push(`${tag}: expected 14/14 warm cache hits, got ${rep.build.warmCachedTargets?.length ?? 0}`);
      }
      if (rep.build.noContactCode !== 0) invariants.push(`${tag}: noContactBuild failed`);
      if (rep.build.collisionCode === 0) invariants.push(`${tag}: collisionBuild unexpectedly succeeded`);
      if (!rep.build.collisionStderr?.includes("Tilesets.json") || !rep.build.collisionStderr?.includes("衝突")) {
        invariants.push(`${tag}: collisionBuild did not emit Tilesets.json slot collision diagnostic`);
      }
      if (rep.build.collisionDbCreated) invariants.push(`${tag}: collisionBuild unexpectedly created Tilesets.json`);
      if (rep.mcpStdioPollution?.stdout || rep.mcpStdioPollution?.stderr) {
        invariants.push(`${tag}: MCP handleMcpRequest polluted stdout/stderr`);
      }
      if (rep.mcp.notification !== null) invariants.push(`${tag}: notification did not return null`);
      if (!rep.mcp.callNodes?.result?.content?.[0]?.text?.includes("draw.rect")) {
        invariants.push(`${tag}: px_nodes detail lookup did not return draw.rect detail`);
      }
      if (!rep.mcp.resourceSkill?.result?.contents?.[0]?.text?.includes("pxgraph")) {
        invariants.push(`${tag}: pxgraph://skill failed from unrelated cwd`);
      }
      const toolCount = rep.mcp.toolsList?.result?.tools?.length ?? 0;
      if (toolCount !== 33) invariants.push(`${tag}: expected 33 MCP tools, got ${toolCount}`);
    }

    const diffs = [];
    diffObjects("report", baseReport, headReport, diffs);

    if (invariants.length > 0 || diffs.length > 0) {
      console.error("cli-mcp-verify: FAILED");
      for (const inv of invariants) console.error(`  [INVARIANT] ${inv}`);
      for (const d of diffs) console.error(`  [DIFF] ${d}`);
      process.exitCode = 1;
      return;
    }

    const cliCases = Object.keys(headReport.cli).length;
    const mcpCases = Object.keys(headReport.mcp).length;
    const fileCount = Object.keys(headReport.build.coldFiles).length;
    console.log(
      `cli-mcp-verify: OK (0 diffs vs ${selfMode ? "self" : baseRef}) — cli=${cliCases}, mcp=${mcpCases} (33 tools), buildFiles=${fileCount}, warmCache=14/14, collisionReject=OK`,
    );
  } finally {
    process.removeListener("SIGINT", onSigInt);
    process.removeListener("SIGTERM", onSigTerm);
    cleanupAll();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
