// pxgraph 純 CPU 新旧並列バイト一致オラクル（Stage 1-2）。
// 使い方:
//   node scripts/refactor-verify.mjs --base <commit-sha> [--diff-dir <dir>] [--allow-identical] [--self-test] [--json]
//
// 保証する不変条件:
//   1. git archive <base> を os.tmpdir() 配下へ隔離展開し、esbuild エイリアスで両サイドを独立バンドル
//   2. metafile.inputs 検査で <sideRoot> 外（作業ツリー等）からのファイル混入を 0 件に強制
//   3. base と work の packages/*/src が同一の場合は --allow-identical なしでは fail（自己比較偽緑を防止）
//   4. 全 examples/**・samples/**・scenes/**・選択行列（clip/variant/overrides/direction/locale）・全 106 ノード網羅スキーマコーパス（下限・上限・列挙・未知パラメータ）を両側で完全バイト照合
//   5. --self-test で 1px / コンパイル問題 / 描画診断 / メタデータ変異の確実な検出を自己証明

import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const HARNESS_SRC = join(REPO_ROOT, "scripts/refactor-harness.ts");

function normPath(p) {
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
  const posixAbs = abs.replace(/\\/g, "/");
  return process.platform === "darwin" || process.platform === "win32" ? posixAbs.toLowerCase() : posixAbs;
}

function runCmd(cmd, args, cwd, label) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", shell: false, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`${label} failed to start: ${r.error.message}`);
  if (r.status !== 0) {
    throw new Error(`${label} exited ${r.status}:\n${r.stderr || r.stdout}`);
  }
  return r.stdout;
}

function extractArchive(baseRef, destDir) {
  const tarRes = spawnSync("git", ["archive", "--format=tar", baseRef], {
    cwd: REPO_ROOT,
    shell: false,
    maxBuffer: 256 * 1024 * 1024,
  });
  if (tarRes.error || tarRes.status !== 0) {
    throw new Error(`git archive ${baseRef} failed: ${tarRes.stderr?.toString("utf8") || tarRes.error?.message}`);
  }
  const untar = spawnSync("tar", ["-xf", "-", "-C", destDir], {
    input: tarRes.stdout,
    shell: false,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (untar.error || untar.status !== 0) {
    throw new Error(`tar extract failed: ${untar.stderr?.toString("utf8") || untar.error?.message}`);
  }
}

async function bundleHarnessForSide(sideRoot, outFile, sideName) {
  const normSide = normPath(sideRoot);
  const normHarness = normPath(HARNESS_SRC);
  const coreEntry = join(sideRoot, "packages/core/src/index.ts");
  const coreEditEntry = join(sideRoot, "packages/core/src/edit/index.ts");
  const cliPng = join(sideRoot, "packages/cli/src/png.ts");
  const cliGif = join(sideRoot, "packages/cli/src/gif.ts");
  const cliContact = join(sideRoot, "packages/cli/src/contact.ts");
  const cliLoaders = join(sideRoot, "packages/cli/src/loaders.ts");

  const sideAliasPlugin = {
    name: `pxgraph-side-alias-${sideName}`,
    setup(b) {
      b.onResolve({ filter: /^@pxgraph\/core$/ }, () => ({ path: coreEntry }));
      b.onResolve({ filter: /^@pxgraph\/core\/edit$/ }, () => ({ path: coreEditEntry }));
      b.onResolve({ filter: /^__PX_CLI_PNG__$/ }, () => ({ path: cliPng }));
      b.onResolve({ filter: /^__PX_CLI_GIF__$/ }, () => ({ path: cliGif }));
      b.onResolve({ filter: /^__PX_CLI_CONTACT__$/ }, () => ({ path: cliContact }));
      b.onResolve({ filter: /^__PX_CLI_LOADERS__$/ }, () => ({ path: cliLoaders }));
    },
  };

  const result = await build({
    entryPoints: [HARNESS_SRC],
    outfile: outFile,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    absWorkingDir: sideRoot,
    metafile: true,
    logLevel: "silent",
    plugins: [sideAliasPlugin],
  });

  // 隔離検証: バンドル入力がすべて <sideRoot> または HARNESS_SRC 内に収まっていること
  const leaked = [];
  for (const inputRel of Object.keys(result.metafile.inputs)) {
    const absInput = normPath(resolve(sideRoot, inputRel));
    if (absInput === normHarness) continue;
    if (!absInput.startsWith(`${normSide}/`) && absInput !== normSide) {
      leaked.push(absInput);
    }
  }
  if (leaked.length > 0) {
    throw new Error(`[ISOLATION_BREACH] ${sideName} バンドルに <sideRoot> 外のファイルが混入しました:\n  ${leaked.join("\n  ")}`);
  }
}

function buildPositiveNodeGraph(node) {
  const isOutput = node.type.startsWith("output.");
  const example = { ...(node.example ?? {}) };
  delete example.type;

  const nodes = {};
  const palette = {
    ink: "#181425",
    base: ["#262b44", "#3a4466", "#5a6988", "#8b9bb4"],
    accent: ["#a22633", "#e43b44", "#feae34", "#fee761"],
    glow: ["#124e89", "#0099db", "#2ce8f5", "#ffffff"],
  };

  const hasInputs = Object.keys(node.inputs).length > 0;
  const hasLayers = Object.values(node.params).some((p) => p.kind === "layers");
  if (hasInputs || hasLayers || isOutput) {
    nodes.srcA = { type: "draw.ellipse", x: 2, y: 2, w: 12, h: 12, ramp: "@base" };
    nodes.srcB = { type: "draw.rect", x: 5, y: 5, w: 6, h: 6, ramp: "@accent" };
  }

  const targetNode = { type: node.type };

  let inputIdx = 0;
  for (const [inName] of Object.entries(node.inputs)) {
    targetNode[inName] = inputIdx % 2 === 0 ? "srcA" : "srcB";
    inputIdx++;
  }

  for (const [pName, pDef] of Object.entries(node.params)) {
    if (example[pName] !== undefined) {
      targetNode[pName] = example[pName];
    }
    if (pDef.kind === "file") {
      targetNode[pName] = "synthetic-sample.png";
    } else if (pDef.kind === "layers") {
      targetNode[pName] = [
        { in: "srcA", mode: "normal" },
        { in: "srcB", mode: "normal" },
      ];
    } else if (pDef.kind === "ramp") {
      const val = targetNode[pName];
      if (typeof val !== "string" || !val.startsWith("@")) {
        targetNode[pName] = "@base";
      } else {
        const palKey = val.slice(1);
        if (!palette[palKey]) palette[palKey] = palette.base;
      }
    } else if (pDef.kind === "color") {
      const val = targetNode[pName];
      if (typeof val === "string" && val.startsWith("@")) {
        const isIndexed = val.includes("[");
        const palKey = val.slice(1).split("[")[0];
        if (!palette[palKey]) palette[palKey] = isIndexed ? palette.base : "#feae34";
      }
    } else if (pDef.kind === "points" && (!Array.isArray(targetNode[pName]) || targetNode[pName].length < (pDef.minPoints ?? 2))) {
      targetNode[pName] = [
        [3, 3],
        [12, 5],
        [10, 12],
        [4, 11],
      ];
    } else if (pDef.kind === "gridRows" && (!Array.isArray(targetNode[pName]) || targetNode[pName].length === 0)) {
      targetNode[pName] = ["....", ".##.", ".##.", "...."];
    } else if (pDef.kind === "legend" && (!targetNode[pName] || typeof targetNode[pName] !== "object" || Object.keys(targetNode[pName]).length === 0)) {
      targetNode[pName] = { "#": "@ink" };
    } else if (pDef.kind === "pixels" && (!Array.isArray(targetNode[pName]) || targetNode[pName].length === 0)) {
      targetNode[pName] = [[4, 4, "#ffffff"]];
    } else if (pDef.kind === "colorMap" && (!targetNode[pName] || typeof targetNode[pName] !== "object" || Object.keys(targetNode[pName]).length === 0)) {
      targetNode[pName] = { "#262b44": "#feae34" };
    } else if (pDef.kind === "voxelShapes" && (!Array.isArray(targetNode[pName]) || targetNode[pName].length === 0)) {
      targetNode[pName] = [{ kind: "box", pos: [0, 0, 0], size: [6, 6, 6], ramp: "@base" }];
    } else if (pDef.kind === "sdfShapes" && (!Array.isArray(targetNode[pName]) || targetNode[pName].length === 0)) {
      targetNode[pName] = [{ kind: "circle", pos: [8, 8], r: 5, ramp: "@base" }];
    } else if (pDef.kind === "rampEnumMap" && targetNode[pName] && typeof targetNode[pName] === "object") {
      for (const rk of Object.keys(targetNode[pName])) {
        const clean = rk.startsWith("@") ? rk.slice(1) : rk;
        if (!palette[clean]) palette[clean] = palette.base;
      }
    }

    if (node.type === "output.sheet" && pName === "scale") targetNode[pName] = 1;
    if (node.type === "output.gif" && pName === "scale") targetNode[pName] = 1;
    if (node.type === "pattern.autotile" && pName === "tileSize") targetNode[pName] = 8;
    if (pDef.kind === "int" || pDef.kind === "number") {
      if (typeof targetNode[pName] === "string" && targetNode[pName].includes("$")) {
        targetNode[pName] = pDef.default ?? pDef.min ?? 1;
      }
    }
  }

  const collectPalRefs = (v) => {
    if (typeof v === "string" && v.startsWith("@")) {
      const key = v.slice(1).split("[")[0];
      if (key && !palette[key]) palette[key] = palette.base;
    } else if (Array.isArray(v)) {
      for (const item of v) collectPalRefs(item);
    } else if (v && typeof v === "object") {
      for (const val of Object.values(v)) collectPalRefs(val);
    }
  };
  collectPalRefs(targetNode);

  if (isOutput) {
    nodes.out = targetNode;
  } else {
    nodes.target = targetNode;
    nodes.out = { type: "output.sheet", in: "target" };
  }

  return {
    version: 1,
    canvas: { size: [16, 16], frames: 2, fps: 8, loop: true, tile: false },
    palette,
    nodes,
  };
}

function buildSchemaCases(unionNodes) {
  const cases = [];
  for (const node of unionNodes) {
    const posGraph = buildPositiveNodeGraph(node);
    cases.push({
      id: `schema:pos:${node.type}`,
      kind: "synthetic-render",
      nodeType: node.type,
      expectSuccess: true,
      text: JSON.stringify(posGraph),
    });

    // コンパイル境界テスト: 下限 (hardMin-1)・上限 (hardMax+1)・列挙不正をそれぞれ独立にカバー
    let addedMin = false;
    let addedMax = false;
    let addedEnum = false;
    for (const [pName, pDef] of Object.entries(node.params)) {
      if ((pDef.kind === "int" || pDef.kind === "number") && pDef.hardMin !== undefined && !addedMin) {
        const g = structuredClone(posGraph);
        const tgt = g.nodes.target ?? g.nodes.out;
        tgt[pName] = pDef.hardMin - 1;
        cases.push({
          id: `schema:neg-min:${node.type}:${pName}`,
          kind: "synthetic-compile",
          nodeType: node.type,
          expectFail: true,
          text: JSON.stringify(g),
        });
        addedMin = true;
      }
      if ((pDef.kind === "int" || pDef.kind === "number") && pDef.hardMax !== undefined && !addedMax) {
        const g = structuredClone(posGraph);
        const tgt = g.nodes.target ?? g.nodes.out;
        tgt[pName] = pDef.hardMax + 1;
        cases.push({
          id: `schema:neg-max:${node.type}:${pName}`,
          kind: "synthetic-compile",
          nodeType: node.type,
          expectFail: true,
          text: JSON.stringify(g),
        });
        addedMax = true;
      }
      if (pDef.kind === "enum" && !addedEnum) {
        const g = structuredClone(posGraph);
        const tgt = g.nodes.target ?? g.nodes.out;
        tgt[pName] = "__invalid_enum_value__";
        cases.push({
          id: `schema:neg-enum:${node.type}:${pName}`,
          kind: "synthetic-compile",
          nodeType: node.type,
          expectFail: true,
          text: JSON.stringify(g),
        });
        addedEnum = true;
      }
      if (addedMin && addedMax && addedEnum) break;
    }

    // 未知パラメータ検出ケース
    const badParamGraph = structuredClone(posGraph);
    (badParamGraph.nodes.target ?? badParamGraph.nodes.out).__unknownParam__ = 123;
    cases.push({
      id: `schema:neg-unknown:${node.type}`,
      kind: "synthetic-compile",
      nodeType: node.type,
      expectFail: true,
      text: JSON.stringify(badParamGraph),
    });
  }

  // 構文・トポロジ不正系
  cases.push(
    { id: "schema:neg-json-syntax", kind: "synthetic-compile", expectFail: true, text: "{ invalid json" },
    {
      id: "schema:neg-unknown-top",
      kind: "synthetic-compile",
      expectFail: true,
      text: JSON.stringify({ version: 1, badTop: 1, canvas: { size: [8, 8] }, nodes: {} }),
    },
    {
      id: "schema:neg-cycle",
      kind: "synthetic-compile",
      expectFail: true,
      text: JSON.stringify({
        version: 1,
        canvas: { size: [8, 8] },
        nodes: {
          a: { type: "pixel.outline", in: "b", color: "#000000" },
          b: { type: "pixel.outline", in: "a", color: "#000000" },
          out: { type: "output.sheet", in: "a" },
        },
      }),
    },
  );

  // 優先順位合成ケース（default < clip < variant < overrides）
  const precedenceGraph = JSON.stringify({
    version: 1,
    canvas: { size: [8, 8], frames: 2, fps: 8, loop: true },
    params: { tone: "#111111", w: 2 },
    clips: {
      walk: { frames: 2, fps: 10, loop: true, params: { tone: "#222222", w: 4 } },
    },
    variants: {
      gold: { tone: "#333333", w: 6 },
    },
    nodes: {
      body: { type: "draw.rect", x: 1, y: 1, w: "$w", h: 4, color: "$tone" },
      out: { type: "output.sheet", in: "body", scale: 2, paddingPx: 1 },
    },
  });
  cases.push(
    {
      id: "precedence:clip+variant",
      kind: "synthetic-render",
      clip: "walk",
      variant: "gold",
      expectSuccess: true,
      text: precedenceGraph,
    },
    {
      id: "precedence:clip+variant+override",
      kind: "synthetic-render",
      clip: "walk",
      variant: "gold",
      overrides: { tone: "#444444" },
      expectSuccess: true,
      text: precedenceGraph,
    },
  );

  return cases;
}

function buildSelectionMatrixCases() {
  const matrix = [
    { id: "matrix:sword-override-sheets-gif", kind: "asset", filePath: "examples/sword.px.json", overrides: { bladeWidth: "4", bladeColor: "#feae34" }, includeContactAndGif: true, expectSuccess: true },
    { id: "matrix:knight-clip-walk", kind: "asset", filePath: "examples/knight-clips.px.json", clip: "walk_down", includeContactAndGif: true, expectSuccess: true },
    { id: "matrix:knight-clip-walk-variant-paladin", kind: "asset", filePath: "examples/knight-clips.px.json", clip: "walk_down", variant: "paladin", expectSuccess: true },
    { id: "matrix:ui-panel-variant-classicBlue", kind: "asset", filePath: "examples/ui-panel.px.json", variant: "classicBlue", expectSuccess: true },
    { id: "matrix:hero-4dir-up", kind: "asset", filePath: "examples/hero-4dir.px.json", direction: "up", expectSuccess: true },
    { id: "matrix:hero-4dir-right", kind: "asset", filePath: "examples/hero-4dir.px.json", direction: "right", expectSuccess: true },
    { id: "matrix:i18n-en", kind: "asset", filePath: "examples/rpg-dialogue-i18n.px.json", locale: "en", expectSuccess: true },
    { id: "matrix:i18n-ja", kind: "asset", filePath: "examples/rpg-dialogue-i18n.px.json", locale: "ja", expectSuccess: true },
    { id: "matrix:hero-mage-extends", kind: "asset", filePath: "examples/hero-mage.px.json", includeContactAndGif: true, expectSuccess: true },
    { id: "matrix:crystal-shrine-hd2d", kind: "asset", filePath: "examples/crystal-shrine.px.json", expectSuccess: true },
  ];
  for (const m of matrix) {
    if (!existsSync(join(REPO_ROOT, m.filePath))) {
      throw new Error(`選択行列の必須フィクスチャが見つかりません: ${m.filePath}`);
    }
  }
  return matrix;
}

function findFirstPixelDiff(beforeFrames, afterFrames) {
  const count = Math.max(beforeFrames.length, afterFrames.length);
  for (let fi = 0; fi < count; fi++) {
    const a = beforeFrames[fi];
    const b = afterFrames[fi];
    if (!a || !b) return `frame ${fi}: missing on one side (${beforeFrames.length} vs ${afterFrames.length})`;
    if (a.width !== b.width || a.height !== b.height) {
      return `frame ${fi}: size ${a.width}x${a.height} vs ${b.width}x${b.height}`;
    }
    const ba = Buffer.from(a.rgbaBase64, "base64");
    const bb = Buffer.from(b.rgbaBase64, "base64");
    for (let i = 0; i < ba.length; i += 4) {
      if (ba[i] !== bb[i] || ba[i + 1] !== bb[i + 1] || ba[i + 2] !== bb[i + 2] || ba[i + 3] !== bb[i + 3]) {
        const px = i / 4;
        const x = px % a.width;
        const y = Math.floor(px / a.width);
        return `frame ${fi} @(${x},${y}): rgba(${ba[i]},${ba[i + 1]},${ba[i + 2]},${ba[i + 3]}) vs rgba(${bb[i]},${bb[i + 1]},${bb[i + 2]},${bb[i + 3]})`;
      }
    }
  }
  return null;
}

export function compareResultLists(baseResults, workResults) {
  const diffs = [];
  const fields = [
    "ok",
    "issuesJson",
    "metadataJson",
    "diagnosticsJson",
    "scoreJson",
    "framesSha256",
    "unlitSha256",
    "normalSha256",
    "emissiveSha256",
    "specularSha256",
    "sheetPngSha256",
    "sheetMetaJson",
    "eventsJson",
    "socketsDataJson",
    "slotsJson",
    "parallaxJson",
    "gifSpecJson",
    "sequenceSpecJson",
    "contactDarkSha256",
    "contactLightSha256",
    "gifSha256",
  ];
  const baseMap = new Map(baseResults.map((r) => [r.id, r]));
  const workMap = new Map(workResults.map((r) => [r.id, r]));

  for (const id of new Set([...baseMap.keys(), ...workMap.keys()])) {
    const a = baseMap.get(id);
    const b = workMap.get(id);
    if (!a || !b) {
      diffs.push({ id, field: "presence", base: Boolean(a), work: Boolean(b) });
      continue;
    }
    for (const f of fields) {
      if (a[f] !== b[f]) {
        diffs.push({ id, field: f, base: a[f], work: b[f] });
        break;
      }
    }
  }
  return diffs;
}

export async function runRefactorVerify(options) {
  const baseRef = options.base;
  const allowIdentical = Boolean(options.allowIdentical);
  const selfTest = Boolean(options.selfTest);
  const baseCorpus = Boolean(options.baseCorpus);
  const diffDir = options.diffDir ? resolve(REPO_ROOT, options.diffDir) : null;

  if (!selfTest) {
    if (!baseRef) {
      throw new Error("--base <commit-sha> を指定してください（例: --base 30d04b9）。");
    }
    const statusDiff = runCmd("git", ["diff", baseRef, "--", "packages/core/src", "packages/cli/src"], REPO_ROOT, "git diff");
    const untracked = runCmd("git", ["ls-files", "--others", "--exclude-standard", "--", "packages/core/src", "packages/cli/src"], REPO_ROOT, "git ls-files");
    if (!allowIdentical && statusDiff.trim() === "" && untracked.trim() === "") {
      throw new Error(
        `base (${baseRef}) と作業ツリーの packages/{core,cli}/src が完全一致しています。自己比較による偽成功を防ぐため中断しました（意図的検証は --allow-identical を指定）。`,
      );
    }
  }

  const tmpRoot = mkdtempSync(join(tmpdir(), "pxgraph-rv-"));
  let cleanedUp = false;
  const cleanupTmp = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    rmSync(tmpRoot, { recursive: true, force: true });
  };
  const onSigInt = () => {
    cleanupTmp();
    process.exit(130);
  };
  const onSigTerm = () => {
    cleanupTmp();
    process.exit(143);
  };
  process.once("SIGINT", onSigInt);
  process.once("SIGTERM", onSigTerm);

  try {
    const baseDir = join(tmpRoot, "base");
    const baseBundle = join(tmpRoot, "base-harness.mjs");
    const workBundle = join(tmpRoot, "work-harness.mjs");
    mkdirSync(baseDir, { recursive: true });

    if (selfTest) {
      // セルフテスト: 1px / コンパイル問題 / 描画診断 / メタデータの 4 変異をすべて検知できることを自己証明する
      await bundleHarnessForSide(REPO_ROOT, baseBundle, "selftest-base");
      await bundleHarnessForSide(REPO_ROOT, workBundle, "selftest-work");
      const miniCase = [{ id: "selftest:gem", kind: "asset", filePath: "examples/gem.px.json", expectSuccess: true }];
      const specBase = join(tmpRoot, "st-base.json");
      const outBase = join(tmpRoot, "out-base.json");
      writeFileSync(specBase, JSON.stringify({ fixtureRoot: REPO_ROOT, cases: miniCase }), "utf8");
      runCmd(process.execPath, [baseBundle, "run", specBase, outBase], tmpRoot, "selftest base");
      const baseRes = JSON.parse(readFileSync(outBase, "utf8"));

      const runMutation = (kind) => {
        const sp = join(tmpRoot, `st-${kind}.json`);
        const out = join(tmpRoot, `out-${kind}.json`);
        writeFileSync(sp, JSON.stringify({ fixtureRoot: REPO_ROOT, cases: miniCase, mutation: { kind, targetId: "selftest:gem" } }), "utf8");
        runCmd(process.execPath, [workBundle, "run", sp, out], tmpRoot, `selftest ${kind} mutation`);
        const diffs = compareResultLists(baseRes, JSON.parse(readFileSync(out, "utf8")));
        if (diffs.length === 0) throw new Error(`self-test FAILED: ${kind} mutation was NOT detected!`);
        return diffs[0].field;
      };

      const pixelDiffField = runMutation("pixel");
      const issueDiffField = runMutation("issue");
      const diagDiffField = runMutation("diagnostic");
      const metadataDiffField = runMutation("metadata");
      return {
        ok: true,
        selfTest: true,
        pixelDiffField,
        issueDiffField,
        diagDiffField,
        metadataDiffField,
      };
    }

    extractArchive(baseRef, baseDir);
    await bundleHarnessForSide(baseDir, baseBundle, "base");
    await bundleHarnessForSide(REPO_ROOT, workBundle, "work");

    const baseSchemaPath = join(tmpRoot, "base-schema.json");
    const workSchemaPath = join(tmpRoot, "work-schema.json");
    runCmd(process.execPath, [baseBundle, "schema", baseSchemaPath], tmpRoot, "base schema");
    runCmd(process.execPath, [workBundle, "schema", workSchemaPath], tmpRoot, "work schema");
    const baseSchema = JSON.parse(readFileSync(baseSchemaPath, "utf8"));
    const workSchema = JSON.parse(readFileSync(workSchemaPath, "utf8"));
    const schemaNodes = (() => {
      if (baseCorpus) {
        return [...baseSchema].sort((a, b) => (a.type < b.type ? -1 : 1));
      }
      const unionMap = new Map();
      for (const n of baseSchema) unionMap.set(n.type, n);
      for (const n of workSchema) if (!unionMap.has(n.type)) unionMap.set(n.type, n);
      return [...unionMap.values()].sort((a, b) => (a.type < b.type ? -1 : 1));
    })();

    const fixturesPath = join(tmpRoot, "fixtures.json");
    if (baseCorpus) {
      runCmd(process.execPath, [baseBundle, "list-fixtures", baseDir, fixturesPath], tmpRoot, "list base fixtures");
    } else {
      runCmd(process.execPath, [workBundle, "list-fixtures", REPO_ROOT, fixturesPath], tmpRoot, "list fixtures");
    }
    const fixtures = JSON.parse(readFileSync(fixturesPath, "utf8"));

    const cases = [
      ...fixtures.assets.map((f) => ({ id: `asset:${f}`, kind: "asset", filePath: f, expectSuccess: true })),
      ...fixtures.scenes.map((f) => ({ id: `scene:${f}`, kind: "scene", filePath: f, expectSuccess: true })),
      ...buildSelectionMatrixCases(),
      ...buildSchemaCases(schemaNodes),
    ];

    const specPath = join(tmpRoot, "spec.json");
    const baseOutPath = join(tmpRoot, "base-results.json");
    const workOutPath = join(tmpRoot, "work-results.json");
    writeFileSync(specPath, JSON.stringify({ fixtureRoot: baseCorpus ? baseDir : REPO_ROOT, cases }), "utf8");

    runCmd(process.execPath, [baseBundle, "run", specPath, baseOutPath], tmpRoot, "run base oracle");
    runCmd(process.execPath, [workBundle, "run", specPath, workOutPath], tmpRoot, "run work oracle");

    const baseResults = JSON.parse(readFileSync(baseOutPath, "utf8"));
    const workResults = JSON.parse(readFileSync(workOutPath, "utf8"));
    const baseMap = new Map(baseResults.map((r) => [r.id, r]));
    const workMap = new Map(workResults.map((r) => [r.id, r]));

    // 必須正例・必須負例チェック
    const positiveFailures = [];
    const negativeFailures = [];
    const expectedPositiveIds = new Set(cases.filter((c) => c.expectSuccess).map((c) => c.id));
    const expectedFailIds = new Set(cases.filter((c) => c.expectFail).map((c) => c.id));
    const renderedNodeTypes = new Set();

    for (const c of cases) {
      const br = baseMap.get(c.id);
      const wr = workMap.get(c.id);
      if (expectedPositiveIds.has(c.id)) {
        if (!br?.ok || !wr?.ok) {
          positiveFailures.push(`${c.id}: base.ok=${br?.ok} work.ok=${wr?.ok} issues=${wr?.issuesJson}`);
        } else if (br.nodeType && wr.framesSha256) {
          renderedNodeTypes.add(br.nodeType);
        }
      } else if (expectedFailIds.has(c.id)) {
        if (br?.ok !== false || wr?.ok !== false) {
          negativeFailures.push(`${c.id}: expected compile failure, got base.ok=${br?.ok} work.ok=${wr?.ok}`);
        }
      }
    }

    const rawDiffs = compareResultLists(baseResults, workResults);
    // --base-corpus 時のみ、TOP_KEYS 拡張に伴う schema:neg-unknown-top の「使えるキー一覧」ヒント文言差分を
    // エラーコード(E_UNKNOWN_KEY)・場所・メッセージ一致を確認したうえで許容する
    const diffs = baseCorpus
      ? rawDiffs.filter((d) => {
          if (d.id !== "schema:neg-unknown-top" || d.field !== "issuesJson") return true;
          try {
            const bi = JSON.parse(baseMap.get(d.id)?.issuesJson ?? "[]");
            const wi = JSON.parse(workMap.get(d.id)?.issuesJson ?? "[]");
            if (
              bi.length === wi.length &&
              bi.every(
                (b, idx) =>
                  b.code === wi[idx]?.code &&
                  b.path === wi[idx]?.path &&
                  b.severity === wi[idx]?.severity &&
                  b.message === wi[idx]?.message,
              )
            ) {
              return false;
            }
          } catch {
            // keep diff
          }
          return true;
        })
      : rawDiffs;

    const diffDetails = [];
    const caseMap = new Map(cases.map((c) => [c.id, c]));
    const dumpRoot = baseCorpus ? baseDir : REPO_ROOT;
    for (const d of diffs.slice(0, 5)) {
      let pixelDetail = null;
      let diffPng = null;
      if (d.field === "framesSha256" || d.field === "sheetPngSha256") {
        const cInput = caseMap.get(d.id);
        if (cInput) {
          const dumpSpec = join(tmpRoot, `dump-${diffDetails.length}.json`);
          const bDump = join(tmpRoot, `dump-b-${diffDetails.length}.json`);
          const wDump = join(tmpRoot, `dump-w-${diffDetails.length}.json`);
          writeFileSync(dumpSpec, JSON.stringify({ fixtureRoot: dumpRoot, caseInput: cInput }), "utf8");
          runCmd(process.execPath, [baseBundle, "dump-frames", dumpSpec, bDump], tmpRoot, "dump base frames");
          runCmd(process.execPath, [workBundle, "dump-frames", dumpSpec, wDump], tmpRoot, "dump work frames");
          pixelDetail = findFirstPixelDiff(JSON.parse(readFileSync(bDump, "utf8")), JSON.parse(readFileSync(wDump, "utf8")));
          if (diffDir) {
            const safeName = d.id.replace(/[^a-zA-Z0-9._-]+/g, "_");
            diffPng = join(diffDir, `${safeName}.diff.png`);
            runCmd(process.execPath, [workBundle, "diff-sheet", bDump, wDump, d.id, diffPng], tmpRoot, "build diff sheet");
          }
        }
      }
      diffDetails.push({ ...d, pixelDetail, diffPng });
    }

    const ok =
      diffs.length === 0 &&
      positiveFailures.length === 0 &&
      negativeFailures.length === 0 &&
      renderedNodeTypes.size === schemaNodes.length;
    return {
      ok,
      baseRef,
      totalCases: cases.length,
      assets: fixtures.assets.length,
      scenes: fixtures.scenes.length,
      renderedNodeTypes: renderedNodeTypes.size,
      totalNodeTypes: schemaNodes.length,
      positiveFailures,
      negativeFailures,
      diffCount: diffs.length,
      diffDetails,
    };
  } finally {
    process.removeListener("SIGINT", onSigInt);
    process.removeListener("SIGTERM", onSigTerm);
    cleanupTmp();
  }
}

const isMain = Boolean(
  process.argv[1] && normPath(process.argv[1]) === normPath(fileURLToPath(import.meta.url)),
);

if (isMain) {
  const args = process.argv.slice(2);
  let base = null;
  let diffDir = null;
  let allowIdentical = false;
  let selfTest = false;
  let baseCorpus = false;
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--base" && args[i + 1]) base = args[++i];
    else if (a === "--diff-dir" && args[i + 1]) diffDir = args[++i];
    else if (a === "--allow-identical") allowIdentical = true;
    else if (a === "--self-test") selfTest = true;
    else if (a === "--base-corpus") baseCorpus = true;
    else if (a === "--json") asJson = true;
  }

  try {
    const summary = await runRefactorVerify({ base, diffDir, allowIdentical, selfTest, baseCorpus });
    if (asJson) {
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    } else if (summary.selfTest) {
      console.log(
        `refactor-verify --self-test: OK (1px=${summary.pixelDiffField}, issue=${summary.issueDiffField}, diag=${summary.diagDiffField}, meta=${summary.metadataDiffField})`,
      );
    } else {
      console.log(
        `refactor-verify (${summary.baseRef} vs work): ${summary.ok ? "OK (0 byte diffs)" : "FAIL"} — cases=${summary.totalCases} (assets=${summary.assets}, scenes=${summary.scenes}, nodes=${summary.renderedNodeTypes}/${summary.totalNodeTypes})`,
      );
      for (const f of summary.positiveFailures.slice(0, 10)) console.error(`  POS_FAIL ${f}`);
      for (const f of summary.negativeFailures.slice(0, 10)) console.error(`  NEG_FAIL ${f}`);
      for (const d of summary.diffDetails) {
        console.error(`  DIFF [${d.id}] field=${d.field}${d.pixelDetail ? ` (${d.pixelDetail})` : ""}${d.diffPng ? ` -> ${relative(REPO_ROOT, d.diffPng)}` : ""}`);
      }
    }
    process.exit(summary.ok ? 0 : 1);
  } catch (err) {
    console.error(`refactor-verify ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
