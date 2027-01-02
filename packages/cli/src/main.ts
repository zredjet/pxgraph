// pxgraph CLI エントリポイント（SPEC 10 章）。
// サブコマンド定義とヘルプ生成は operations/cli-registry.ts に集約する。

import { suggest } from "@pxgraph/core";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CLI_COMMAND_MAP, CLI_COMMAND_NAMES, formatCliHelp } from "./operations/cli-registry";

export async function dispatchCli(args: readonly string[]): Promise<number> {
  const cmd = args[0];
  if (!cmd || cmd === "-h" || cmd === "--help") {
    process.stdout.write(formatCliHelp());
    return 0;
  }
  const spec = CLI_COMMAND_MAP.get(cmd);
  if (spec) {
    return await spec.run(args.slice(1));
  }
  const cand = suggest(cmd, CLI_COMMAND_NAMES);
  process.stderr.write(
    `ERROR [E_CLI] 未知のコマンド "${cmd}" です。\n  修正方法: ${cand ? `"${cand}" の打ち間違いですか？` : "pxgraph --help でコマンド一覧を確認する。"}\n`,
  );
  return 1;
}

function normalizeEntryPath(p: string): string {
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

const isCliMain = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  return normalizeEntryPath(entry) === normalizeEntryPath(fileURLToPath(import.meta.url));
})();

if (isCliMain) {
  void dispatchCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
