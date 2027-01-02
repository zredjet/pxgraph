// 型検査。場所ごとに使える API が違うので、tsconfig を分けて並列実行する。
//   packages/core/tsconfig.json    core 全体。DOM も Node の API も使えない（純粋 TS）
//   packages/cli/tsconfig.json     CLI とテスト。Node の API を使える
//   packages/editor/tsconfig.json  GUI エディタ。DOM API を使える
//   packages/runtime/tsconfig.json ブラウザランタイム。DOM API を使える
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const tscEntry = join(root, "node_modules/typescript/bin/tsc");
const projects = [
  "packages/core/tsconfig.json",
  "packages/cli/tsconfig.json",
  "packages/editor/tsconfig.json",
  "packages/editor/tsconfig.test.json",
  "packages/runtime/tsconfig.json",
  "packages/runtime/tsconfig.test.json",
];

function checkProject(project) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [tscEntry, "--noEmit", "-p", project], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });
    const outChunks = [];
    const errChunks = [];
    child.stdout?.on("data", (chunk) => outChunks.push(chunk));
    child.stderr?.on("data", (chunk) => errChunks.push(chunk));
    child.on("error", (err) => {
      resolvePromise({ project, status: 1, stdout: "", stderr: `${err.message}\n` });
    });
    child.on("close", (code) => {
      resolvePromise({
        project,
        status: code ?? 1,
        stdout: Buffer.concat(outChunks).toString("utf8"),
        stderr: Buffer.concat(errChunks).toString("utf8"),
      });
    });
  });
}

export async function runTypecheck() {
  const results = await Promise.all(projects.map((project) => checkProject(project)));
  let failed = false;
  for (const r of results) {
    if (r.stdout) process.stdout.write(r.stdout);
    if (r.stderr) process.stderr.write(r.stderr);
    if (r.status !== 0) failed = true;
  }
  return failed ? 1 : 0;
}

function normalizeEntryPath(p) {
  let resolved = resolve(p);
  try {
    resolved = realpathSync.native(resolved);
  } catch {
    try {
      resolved = realpathSync(resolved);
    } catch {
      // ignore
    }
  }
  return process.platform === "win32" || process.platform === "darwin" ? resolved.toLowerCase() : resolved;
}

const isMain = Boolean(
  process.argv[1] && normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url)),
);
if (isMain) {
  process.exitCode = await runTypecheck();
}
