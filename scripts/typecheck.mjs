// 型検査。場所ごとに使える API が違うので、tsconfig を分けて順に実行する。
//   packages/core/tsconfig.json    core 全体。DOM も Node の API も使えない（純粋 TS）
//   packages/cli/tsconfig.json     CLI とテスト。Node の API を使える
//   packages/editor/tsconfig.json  GUI エディタ。DOM API を使える
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const tsc = join(root, "node_modules/.bin", process.platform === "win32" ? "tsc.cmd" : "tsc");
const projects = [
  "packages/core/tsconfig.json",
  "packages/cli/tsconfig.json",
  "packages/editor/tsconfig.json",
  "packages/runtime/tsconfig.json",
];

let failed = false;
for (const project of projects) {
  const result = spawnSync(tsc, ["--noEmit", "-p", project], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
