// クロスプラットフォームなテストランナー（macOS / Linux / Windows 対応）。
// 使い方: node scripts/run-tests.mjs <all|core|cli|fast|e2e|watch> [vitest 引数...]
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const mode = process.argv[2] ?? "all";
const extraArgs = process.argv.slice(3);

// watch モードは Vite が TS ソースを直接変換する純粋単体テスト（core + editor + runtime）のみを対象にし、
// dist/pxgraph.js の古いバンドルに対して偽陽性になるリスクを防ぐ。
const suiteMap = {
  all: { suite: "all", vitestArgs: ["run"], buildArgs: ["--if-stale", "--typecheck"] },
  core: { suite: "core", vitestArgs: ["run"], buildArgs: null },
  cli: { suite: "cli", vitestArgs: ["run"], buildArgs: ["--if-stale"] },
  fast: { suite: "fast", vitestArgs: ["run"], buildArgs: ["--if-stale"] },
  e2e: { suite: "e2e", vitestArgs: ["run"], buildArgs: ["--if-stale"] },
  watch: { suite: "core", vitestArgs: [], buildArgs: null },
};

const cfg = suiteMap[mode];
if (!cfg) {
  console.error(`Unknown test mode "${mode}". Expected one of: ${Object.keys(suiteMap).join(", ")}`);
  process.exit(1);
}

if (cfg.buildArgs) {
  const b = spawnSync(process.execPath, [join(root, "scripts/build.mjs"), ...cfg.buildArgs], {
    cwd: root,
    stdio: "inherit",
    shell: false,
  });
  if (b.error) {
    console.error(`build failed to start: ${b.error.message}`);
    process.exit(1);
  }
  if (b.status !== 0) process.exit(b.status ?? 1);
}

if (mode === "all") {
  const a = spawnSync(process.execPath, [join(root, "scripts/arch-check.mjs")], {
    cwd: root,
    stdio: "inherit",
    shell: false,
  });
  if (a.error) {
    console.error(`arch-check failed to start: ${a.error.message}`);
    process.exit(1);
  }
  if (a.status !== 0) process.exit(a.status ?? 1);
}

const vitestEntry = join(root, "node_modules/vitest/vitest.mjs");
const v = spawnSync(process.execPath, [vitestEntry, ...cfg.vitestArgs, ...extraArgs], {
  cwd: root,
  stdio: "inherit",
  shell: false,
  env: { ...process.env, PX_TEST_SUITE: cfg.suite },
});
if (v.error) {
  console.error(`vitest failed to start: ${v.error.message}`);
  process.exit(1);
}
process.exit(v.status ?? 1);
