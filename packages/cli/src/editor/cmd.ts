// `pxgraph editor <file|dir> [--port <n>] [--no-open]` サブコマンド（SPEC 14.1）。

import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { startEditorServer, type EditorServer } from "./server";

const DEFAULT_PORT = 5189;
const PORT_TRIES = 20;

function isInUse(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error as { code?: unknown }).code === "EADDRINUSE";
}

function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // ブラウザのない環境では無視
  }
}

async function startWithPort(file: string, port: number | null): Promise<EditorServer> {
  if (port !== null) {
    return await startEditorServer({ file, port });
  }
  for (let candidate = DEFAULT_PORT; candidate < DEFAULT_PORT + PORT_TRIES; candidate++) {
    try {
      return await startEditorServer({ file, port: candidate });
    } catch (error) {
      if (!isInUse(error)) throw error;
    }
  }
  return await startEditorServer({ file, port: 0 });
}

export async function cmdEditor(args: string[]): Promise<number> {
  let target: string | undefined;
  let port: number | null = null;
  let noOpen = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--port") {
      const raw = args[++i];
      const n = Number(raw);
      if (!raw || !Number.isInteger(n) || n < 1 || n > 65535) {
        process.stderr.write(
          `ERROR [E_CLI] --port: ポート番号 "${raw ?? ""}" が不正です。\n  修正方法: 1〜65535 の整数を指定する（例: --port 5189）。\n`,
        );
        return 1;
      }
      port = n;
    } else if (a === "--no-open") {
      noOpen = true;
    } else if (a.startsWith("-")) {
      process.stderr.write(
        `ERROR [E_CLI] editor: 不明なオプション "${a}" です。\n  修正方法: pxgraph editor <file|dir> [--port <n>] [--no-open]\n`,
      );
      return 1;
    } else if (!target) {
      target = a;
    } else {
      process.stderr.write(
        `ERROR [E_CLI] editor: 余分な引数 "${a}" があります。\n  修正方法: グラフファイルまたはフォルダを 1 つだけ指定する。\n`,
      );
      return 1;
    }
  }

  if (!target) {
    process.stderr.write(
      "ERROR [E_CLI] editor: グラフファイルまたはフォルダを指定してください。\n  修正方法: pxgraph editor examples/sword.px.json または pxgraph editor examples/\n",
    );
    return 1;
  }

  let filePath = resolve(target);
  if (!existsSync(filePath)) {
    process.stderr.write(
      `ERROR [E_IO] ${target}: ファイルまたはフォルダが見つかりません。\n  修正方法: パスを確認するか、pxgraph new <file> で新規作成する。\n`,
    );
    return 1;
  }

  const stat = statSync(filePath);
  if (stat.isDirectory()) {
    const graphs = readdirSync(filePath)
      .filter((entry) => entry.endsWith(".px.json") && statSync(join(filePath, entry)).isFile())
      .sort();
    if (graphs.length === 0) {
      process.stderr.write(
        `ERROR [E_IO] ${target}: フォルダ内に .px.json ファイルがありません。\n  修正方法: pxgraph new ${join(target, "item.px.json")} で作成する。\n`,
      );
      return 1;
    }
    filePath = join(filePath, graphs[0]!);
  } else if (!stat.isFile()) {
    process.stderr.write(
      `ERROR [E_IO] ${target}: ファイルでもフォルダでもありません。\n  修正方法: グラフファイルまたはフォルダのパスを確認する。\n`,
    );
    return 1;
  }

  let server: EditorServer;
  try {
    server = await startWithPort(filePath, port);
  } catch (error) {
    if (isInUse(error)) {
      process.stderr.write(
        `ERROR [E_PORT] --port: ポート ${port} は他のプロセスが使用中です。\n  修正方法: 別の番号を指定するか --port を外す。\n`,
      );
      return 1;
    }
    process.stderr.write(
      `ERROR [E_IO] editor: サーバーを起動できませんでした（${error instanceof Error ? error.message : String(error)}）。\n  修正方法: ポートや権限を確認する。\n`,
    );
    return 1;
  }

  process.stdout.write(`エディタ: ${server.url}\n`);
  process.stdout.write(`ファイル: ${filePath}\n`);
  process.stdout.write("終了するには Ctrl+C。\n");
  if (!noOpen) openBrowser(server.url);

  await new Promise<void>((done) => {
    const stop = (): void => {
      server.close().then(done, done);
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return 0;
}
