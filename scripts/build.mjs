// バンドルを並列生成する:
//   packages/cli/dist/pxgraph.js          Node 用 CLI 本体
//   packages/cli/dist/editor.js           ブラウザ用 GUI エディタ（editor.css + IBMPlex*.woff2 同梱）
//   packages/runtime/dist/index.js        @pxgraph/runtime ESM
//   packages/runtime/dist/pxgraph-runtime.iife.js  @pxgraph/runtime IIFE
//   packages/cli/dist/playground-core.js  静的プレイグラウンド用 CPU コア
//
// オプション:
//   --if-stale   ソース・設定・ビルドモードがバンドルより新しいときだけ esbuild を実行する
//   --typecheck  esbuild と並列に 4 プロジェクトの型検査（typecheck.mjs）も実行する
//   --watch      esbuild watch モードで増分再ビルドを継続する
import { build, context } from "esbuild";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tokensToCss } from "./aizome-tokens.mjs";
import { runTypecheck } from "./typecheck.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "packages/cli/dist");
const runtimeDist = join(root, "packages/runtime/dist");
const modeStampPath = join(dist, ".build-mode");
const fontOutputs = [
  "IBMPlexMono-Regular.woff2",
  "IBMPlexMono-Medium.woff2",
  "IBMPlexSansJP-Regular.woff2",
  "IBMPlexSansJP-Medium.woff2",
  "IBMPlexSansJP-SemiBold.woff2",
].map((f) => join(dist, f));
const outputs = [
  join(dist, "pxgraph.js"),
  join(dist, "editor.js"),
  join(dist, "editor.css"),
  join(runtimeDist, "index.js"),
  join(runtimeDist, "pxgraph-runtime.iife.js"),
  join(dist, "playground-core.js"),
  join(dist, "IBMPlex-LICENSE.txt"),
  modeStampPath,
  ...fontOutputs,
];

function newestIn(dir) {
  if (!existsSync(dir)) return 0;
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    newest = Math.max(newest, entry.isDirectory() ? newestIn(path) : statSync(path).mtimeMs);
  }
  return newest;
}

function fileMtime(path) {
  return existsSync(path) ? statSync(path).mtimeMs : 0;
}

const ifStale = process.argv.includes("--if-stale");
const withTypecheck = process.argv.includes("--typecheck");
const watchMode = process.argv.includes("--watch");
const editorDev = process.env.PXGRAPH_EDITOR_DEV === "1" || watchMode;
const expectedMode = editorDev ? "dev" : "prod";

function isStale() {
  if (!outputs.every((path) => existsSync(path))) return true;
  try {
    if (readFileSync(modeStampPath, "utf8").trim() !== expectedMode) return true;
  } catch {
    return true;
  }
  const built = Math.min(...outputs.map((path) => statSync(path).mtimeMs));
  const sources = Math.max(
    newestIn(join(root, "packages/core/src")),
    newestIn(join(root, "packages/cli/src")),
    newestIn(join(root, "packages/editor/src")),
    newestIn(join(root, "packages/runtime/src")),
    newestIn(join(root, "scripts")),
    fileMtime(join(root, "pnpm-lock.yaml")),
    fileMtime(join(root, "package.json")),
    fileMtime(join(root, "tsconfig.base.json")),
    fileMtime(join(root, "packages/core/package.json")),
    fileMtime(join(root, "packages/core/tsconfig.json")),
    fileMtime(join(root, "packages/cli/package.json")),
    fileMtime(join(root, "packages/cli/tsconfig.json")),
    fileMtime(join(root, "packages/editor/package.json")),
    fileMtime(join(root, "packages/editor/tsconfig.json")),
    fileMtime(join(root, "packages/runtime/package.json")),
    fileMtime(join(root, "packages/runtime/tsconfig.json")),
  );
  return sources > built;
}

function finalizeDistAssets(mode) {
  mkdirSync(dist, { recursive: true });
  // SIL Open Font License 1.1 のライセンス文を未改変のままバンドルの隣へコピーする
  copyFileSync(join(root, "packages/editor/src/aizome/fonts/LICENSE.txt"), join(dist, "IBMPlex-LICENSE.txt"));
  writeFileSync(modeStampPath, `${mode}\n`, "utf8");
}

const skipBundle = !watchMode && ifStale && !isStale();

if (skipBundle && !withTypecheck) {
  process.exitCode = 0;
} else {
  const aizomeTokens = {
    name: "aizome-tokens",
    setup(builder) {
      const source = join(root, "packages/editor/src/aizome/tokens.json");
      builder.onResolve({ filter: /^aizome-tokens\.css$/ }, () => ({ path: source, namespace: "aizome-tokens" }));
      builder.onLoad({ filter: /.*/, namespace: "aizome-tokens" }, () => ({
        contents: tokensToCss(readFileSync(source, "utf8")),
        loader: "css",
        watchFiles: [source],
      }));
    },
  };

  const common = {
    bundle: true,
    absWorkingDir: root,
    legalComments: "eof",
    logLevel: "warning",
  };

  const buildConfigs = [
    {
      ...common,
      entryPoints: ["packages/cli/src/main.ts"],
      outfile: outputs[0],
      format: "esm",
      platform: "node",
      target: "node22",
      banner: { js: "#!/usr/bin/env node" },
    },
    {
      ...common,
      entryPoints: ["packages/editor/src/main.tsx"],
      outfile: outputs[1],
      format: "iife",
      platform: "browser",
      target: "es2022",
      jsx: "automatic",
      minify: !editorDev,
      define: { "process.env.NODE_ENV": editorDev ? '"development"' : '"production"' },
      plugins: [aizomeTokens],
      loader: { ".woff2": "file" },
      assetNames: "[name]",
    },
    {
      ...common,
      entryPoints: ["packages/runtime/src/index.ts"],
      outfile: outputs[3],
      format: "esm",
      platform: "browser",
      target: "es2022",
      minify: false,
    },
    {
      ...common,
      entryPoints: ["packages/runtime/src/index.ts"],
      outfile: outputs[4],
      format: "iife",
      globalName: "PxRuntime",
      platform: "browser",
      target: "es2022",
      minify: true,
    },
    {
      ...common,
      entryPoints: ["packages/cli/src/playground-entry.ts"],
      outfile: outputs[5],
      format: "iife",
      globalName: "PxPlaygroundCore",
      platform: "browser",
      target: "es2022",
      minify: true,
    },
  ];

  if (watchMode) {
    mkdirSync(dist, { recursive: true });
    mkdirSync(runtimeDist, { recursive: true });
    const contexts = await Promise.all(buildConfigs.map((cfg) => context(cfg)));
    // 初回ビルド完了を待ってからウォッチ開始・ライセンス文＆モードスタンプを書き出す
    await Promise.all(contexts.map((ctx) => ctx.rebuild()));
    finalizeDistAssets("dev");
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log("[pxgraph build --watch] 監視中... (Ctrl+C で終了)");
    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      await Promise.all(contexts.map((ctx) => ctx.dispose()));
      process.exitCode = 0;
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  } else {
    const tasks = [];
    if (!skipBundle) {
      tasks.push(
        Promise.all(buildConfigs.map((cfg) => build(cfg)))
          .then(() => {
            finalizeDistAssets(expectedMode);
            return 0;
          })
          .catch(() => 1),
      );
    }
    if (withTypecheck) {
      tasks.push(runTypecheck());
    }
    const codes = await Promise.all(tasks);
    if (codes.some((c) => c !== 0)) process.exitCode = 1;
  }
}
