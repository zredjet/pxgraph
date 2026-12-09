// バンドルを 2 本作る:
//   packages/cli/dist/pxgraph.js  Node 用 CLI 本体
//   packages/cli/dist/editor.js   ブラウザ用 GUI エディタ（スタイルは editor.css、書体 IBMPlex*.woff2 とライセンス文も同梱）
//
// --if-stale を付けると、ソースがバンドルより新しいときだけ作り直す。
import { build } from "esbuild";
import { copyFileSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tokensToCss } from "./aizome-tokens.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "packages/cli/dist");
const runtimeDist = join(root, "packages/runtime/dist");
const outputs = [
  join(dist, "pxgraph.js"),
  join(dist, "editor.js"),
  join(dist, "editor.css"),
  join(runtimeDist, "index.js"),
  join(runtimeDist, "pxgraph-runtime.iife.js"),
  join(dist, "playground-core.js"),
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

function isStale() {
  if (!outputs.every((path) => existsSync(path))) return true;
  const built = Math.min(...outputs.map((path) => statSync(path).mtimeMs));
  const lockPath = join(root, "pnpm-lock.yaml");
  const sources = Math.max(
    newestIn(join(root, "packages/core/src")),
    newestIn(join(root, "packages/cli/src")),
    newestIn(join(root, "packages/editor/src")),
    newestIn(join(root, "packages/runtime/src")),
    newestIn(join(root, "scripts")),
    existsSync(lockPath) ? statSync(lockPath).mtimeMs : 0,
  );
  return sources > built;
}

if (process.argv.includes("--if-stale") && !isStale()) process.exit(0);

const editorDev = process.env.PXGRAPH_EDITOR_DEV === "1";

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

await Promise.all([
  build({
    ...common,
    entryPoints: ["packages/cli/src/main.ts"],
    outfile: outputs[0],
    format: "esm",
    platform: "node",
    target: "node22",
    banner: { js: "#!/usr/bin/env node" },
  }),
  build({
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
  }),
  build({
    ...common,
    entryPoints: ["packages/runtime/src/index.ts"],
    outfile: outputs[3],
    format: "esm",
    platform: "browser",
    target: "es2022",
    minify: false,
  }),
  build({
    ...common,
    entryPoints: ["packages/runtime/src/index.ts"],
    outfile: outputs[4],
    format: "iife",
    globalName: "PxRuntime",
    platform: "browser",
    target: "es2022",
    minify: true,
  }),
  build({
    ...common,
    entryPoints: ["packages/cli/src/playground-entry.ts"],
    outfile: outputs[5],
    format: "iife",
    globalName: "PxPlaygroundCore",
    platform: "browser",
    target: "es2022",
    minify: true,
  }),
]);

// SIL Open Font License 1.1 のライセンス文を未改変のままバンドルの隣へ写す
copyFileSync(join(root, "packages/editor/src/aizome/fonts/LICENSE.txt"), join(dist, "IBMPlex-LICENSE.txt"));
