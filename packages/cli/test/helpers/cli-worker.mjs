// テスト用の常駐 CLI ワーカープロセス。
// バンドル済み packages/cli/dist/pxgraph.js を 1 回だけロードし、複数の CLI コマンドを
// 81ms/回の Node 起動オーバーヘッドなしで実子プロセスとして実行する。
import { dispatchCli } from "../../dist/pxgraph.js";

const origStdoutWrite = process.stdout.write.bind(process.stdout);
const origStderrWrite = process.stderr.write.bind(process.stderr);

function toBuffer(chunk, encoding) {
  if (Buffer.isBuffer(chunk)) return chunk;
  if (chunk instanceof Uint8Array) {
    return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  const enc = typeof encoding === "string" && encoding !== "buffer" && Buffer.isEncoding(encoding) ? encoding : "utf8";
  return Buffer.from(String(chunk), enc);
}

process.on("message", async (msg) => {
  if (!msg || typeof msg !== "object") return;
  const { id, args, cwd } = msg;
  const outChunks = [];
  const errChunks = [];
  let prevCwd = null;
  try {
    prevCwd = process.cwd();
  } catch {
    prevCwd = null;
  }

  process.stdout.write = (chunk, encoding, cb) => {
    outChunks.push(toBuffer(chunk, encoding));
    if (typeof encoding === "function") encoding();
    else if (typeof cb === "function") cb();
    return true;
  };
  process.stderr.write = (chunk, encoding, cb) => {
    errChunks.push(toBuffer(chunk, encoding));
    if (typeof encoding === "function") encoding();
    else if (typeof cb === "function") cb();
    return true;
  };

  let status = 1;
  try {
    if (cwd && cwd !== prevCwd) process.chdir(cwd);
    status = await dispatchCli(args);
  } catch (err) {
    errChunks.push(Buffer.from(err instanceof Error ? (err.stack ?? err.message) : String(err), "utf8"));
    status = 1;
  } finally {
    process.stdout.write = origStdoutWrite;
    process.stderr.write = origStderrWrite;
    if (prevCwd) {
      try {
        if (process.cwd() !== prevCwd) process.chdir(prevCwd);
      } catch {
        try {
          process.chdir(prevCwd);
        } catch {
          // ignore
        }
      }
    }
  }

  if (typeof process.send === "function") {
    process.send({
      id,
      status,
      stdout: Buffer.concat(outChunks).toString("utf8"),
      stderr: Buffer.concat(errChunks).toString("utf8"),
    });
  }
});

process.on("disconnect", () => {
  process.exit(0);
});
