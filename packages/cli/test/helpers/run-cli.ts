import { execFile, fork, type ChildProcess } from "node:child_process";
import { statSync } from "node:fs";
import { cpus } from "node:os";
import { join, resolve } from "node:path";

export const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
export const CLI_BIN = join(REPO_ROOT, "packages/cli/dist/pxgraph.js");
export const EXAMPLES_DIR = join(REPO_ROOT, "examples");
export const SAMPLES_DIR = join(REPO_ROOT, "samples");

const WORKER_SCRIPT = resolve(import.meta.dirname, "cli-worker.mjs");
const DEFAULT_MAX_BUFFER = 10 * 1024 * 1024;
const STDERR_TAIL_BYTES = 4096;

export interface RunCliOptions {
  cwd?: string;
  maxBuffer?: number;
  timeout?: number;
  /** 別プロセス間の 0 バイト決定性検証など、独立した OS ワーカー群へ分離したい場合に指定する。 */
  poolGroup?: string;
}

interface WorkerResponse {
  id: number;
  status: number;
  stdout: string;
  stderr: string;
}

interface PendingJob {
  id: number;
  args: readonly string[];
  cwd: string;
  timeout?: number;
  maxBuffer: number;
  resolve: (res: WorkerResponse) => void;
  reject: (err: Error) => void;
}

interface RefableChannel {
  ref?: () => void;
  unref?: () => void;
}

interface WorkerSlot {
  child: ChildProcess;
  busy: boolean;
  finalized: boolean;
  current: PendingJob | null;
  timer: ReturnType<typeof setTimeout> | null;
  stderrTail: string;
}

function setChildIdleRef(child: ChildProcess, active: boolean): void {
  const ch = (child as unknown as { channel?: RefableChannel }).channel;
  if (active) {
    child.ref();
    ch?.ref?.();
  } else {
    child.unref();
    ch?.unref?.();
  }
}

class CliWorkerPool {
  private readonly maxWorkers: number;
  private readonly workers: WorkerSlot[] = [];
  private readonly queue: PendingJob[] = [];
  private closed = false;
  private nextId = 1;

  constructor(maxWorkers: number) {
    this.maxWorkers = Math.max(1, maxWorkers);
  }

  private clearJobTimer(slot: WorkerSlot): void {
    if (slot.timer !== null) {
      clearTimeout(slot.timer);
      slot.timer = null;
    }
  }

  private finalizeSlot(slot: WorkerSlot, reason: string, killChild = false): void {
    if (slot.finalized) return;
    slot.finalized = true;
    this.clearJobTimer(slot);

    const idx = this.workers.indexOf(slot);
    if (idx >= 0) this.workers.splice(idx, 1);

    const job = slot.current;
    slot.current = null;
    slot.busy = false;

    if (killChild) {
      try {
        if (slot.child.connected) slot.child.disconnect();
      } catch {
        // ignore
      }
      try {
        slot.child.kill("SIGKILL");
      } catch {
        // ignore
      }
    }

    if (job) {
      const tail = slot.stderrTail.trim();
      const suffix = tail ? `\n${tail}` : "";
      job.reject(new Error(`${reason} while running: pxgraph ${job.args.join(" ")}${suffix}`));
    }

    if (!this.closed) {
      this.pump();
    }
  }

  private spawnSlot(): WorkerSlot {
    const child = fork(WORKER_SCRIPT, [], {
      cwd: REPO_ROOT,
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    setChildIdleRef(child, false);

    const slot: WorkerSlot = {
      child,
      busy: false,
      finalized: false,
      current: null,
      timer: null,
      stderrTail: "",
    };

    child.stderr?.on("data", (chunk: Buffer | string) => {
      slot.stderrTail += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      if (slot.stderrTail.length > STDERR_TAIL_BYTES) {
        slot.stderrTail = slot.stderrTail.slice(-STDERR_TAIL_BYTES);
      }
    });

    child.on("message", (msg: WorkerResponse) => {
      if (slot.finalized) return;
      const job = slot.current;
      if (!job || !msg || msg.id !== job.id) return;
      this.clearJobTimer(slot);
      slot.current = null;
      slot.busy = false;
      setChildIdleRef(slot.child, false);
      job.resolve(msg);
      if (!this.closed) this.pump();
    });

    child.on("error", (err) => {
      this.finalizeSlot(slot, `cli-worker error (${err.message})`, true);
    });

    child.on("disconnect", () => {
      this.finalizeSlot(slot, "cli-worker IPC disconnected unexpectedly", true);
    });

    child.on("exit", (code, signal) => {
      const detail = signal ? `signal=${signal}` : `code=${String(code)}`;
      this.finalizeSlot(slot, `cli-worker exited unexpectedly (${detail})`, false);
    });

    this.workers.push(slot);
    return slot;
  }

  private pump(): void {
    if (this.closed) return;
    while (this.queue.length > 0 && !this.closed) {
      let slot = this.workers.find((w) => !w.finalized && !w.busy && w.child.connected);
      if (!slot && this.workers.length < this.maxWorkers) {
        slot = this.spawnSlot();
      }
      if (!slot) return;
      const job = this.queue.shift()!;
      slot.busy = true;
      slot.current = job;
      setChildIdleRef(slot.child, true);

      if (job.timeout !== undefined && job.timeout > 0) {
        slot.timer = setTimeout(() => {
          this.finalizeSlot(slot!, `cli-worker timed out after ${job.timeout}ms`, true);
        }, job.timeout);
        slot.timer.unref();
      }

      try {
        slot.child.send({ id: job.id, args: [...job.args], cwd: job.cwd }, (err) => {
          if (err) {
            this.finalizeSlot(slot!, `cli-worker IPC send failed (${err.message})`, true);
          }
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.finalizeSlot(slot, `cli-worker IPC send threw (${msg})`, true);
      }
    }
  }

  run(args: readonly string[], cwd: string, timeout?: number, maxBuffer = DEFAULT_MAX_BUFFER): Promise<WorkerResponse> {
    if (this.closed) {
      return Promise.reject(new Error(`cli-worker pool is closed while running: pxgraph ${args.join(" ")}`));
    }
    return new Promise((resolvePromise, rejectPromise) => {
      this.queue.push({
        id: this.nextId++,
        args,
        cwd,
        ...(timeout !== undefined ? { timeout } : {}),
        maxBuffer,
        resolve: resolvePromise,
        reject: rejectPromise,
      });
      this.pump();
    });
  }

  shutdown(): void {
    if (this.closed) return;
    this.closed = true;

    while (this.queue.length > 0) {
      const queued = this.queue.shift()!;
      queued.reject(new Error(`cli-worker pool shut down before running: pxgraph ${queued.args.join(" ")}`));
    }

    for (const slot of [...this.workers]) {
      this.finalizeSlot(slot, "cli-worker pool shut down", true);
    }
    this.workers.length = 0;
  }
}

interface PoolRegistryEntry {
  mtimeMs: number;
  pool: CliWorkerPool;
}

interface GlobalPoolRegistry {
  pools: Map<string, PoolRegistryEntry>;
  exitHookRegistered: boolean;
}

const REGISTRY_KEY = Symbol.for("pxgraph.cliWorkerPoolRegistry");

function getRegistry(): GlobalPoolRegistry {
  const g = globalThis as unknown as Record<symbol, GlobalPoolRegistry | undefined>;
  let reg = g[REGISTRY_KEY];
  if (!reg) {
    reg = { pools: new Map(), exitHookRegistered: false };
    g[REGISTRY_KEY] = reg;
  }
  if (!reg.exitHookRegistered) {
    reg.exitHookRegistered = true;
    process.once("exit", () => {
      for (const entry of reg!.pools.values()) entry.pool.shutdown();
      reg!.pools.clear();
    });
  }
  return reg;
}

function getCliBinMtimeMs(): number {
  try {
    return statSync(CLI_BIN).mtimeMs;
  } catch {
    return 0;
  }
}

function getPool(group: string, maxWorkers: number): CliWorkerPool {
  const reg = getRegistry();
  const mtimeMs = getCliBinMtimeMs();
  const existing = reg.pools.get(group);
  if (existing && existing.mtimeMs === mtimeMs) {
    return existing.pool;
  }
  if (existing) {
    existing.pool.shutdown();
    reg.pools.delete(group);
  }
  const pool = new CliWorkerPool(maxWorkers);
  reg.pools.set(group, { mtimeMs, pool });
  return pool;
}

export function shutdownCliWorkers(group?: string): void {
  const reg = getRegistry();
  if (group !== undefined) {
    const entry = reg.pools.get(group);
    if (entry) {
      entry.pool.shutdown();
      reg.pools.delete(group);
    }
    return;
  }
  for (const entry of reg.pools.values()) entry.pool.shutdown();
  reg.pools.clear();
}

/** 常駐子プロセスワーカー（実バンドル dist/pxgraph.js）経由で CLI コマンドを高速実行する。 */
export async function runCliAsync(args: readonly string[], options?: RunCliOptions): Promise<string> {
  const group = options?.poolGroup ?? "default";
  const maxWorkers = group === "default" ? Math.min(Math.max(2, Math.floor(cpus().length / 4)), 4) : 2;
  const maxBuffer = options?.maxBuffer ?? DEFAULT_MAX_BUFFER;
  const pool = getPool(group, maxWorkers);
  const res = await pool.run(args, options?.cwd ?? REPO_ROOT, options?.timeout, maxBuffer);
  if (Buffer.byteLength(res.stdout, "utf8") > maxBuffer) {
    throw new Error(`pxgraph ${args.join(" ")} stdout exceeded maxBuffer (${maxBuffer} bytes)`);
  }
  if (Buffer.byteLength(res.stderr, "utf8") > maxBuffer) {
    throw new Error(`pxgraph ${args.join(" ")} stderr exceeded maxBuffer (${maxBuffer} bytes)`);
  }
  if (res.status !== 0) {
    const detail = res.stderr ? `\n${res.stderr}` : "";
    throw new Error(`pxgraph ${args.join(" ")} failed (exit=${res.status}):${detail}`);
  }
  return res.stdout;
}

/** スタンドアロン CLI エントリポイント（node dist/pxgraph.js）を直接起動するスモークテスト用。 */
export function runCliSubprocess(args: readonly string[], options?: RunCliOptions): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      process.execPath,
      [CLI_BIN, ...args],
      {
        cwd: options?.cwd ?? REPO_ROOT,
        encoding: "utf8",
        maxBuffer: options?.maxBuffer ?? DEFAULT_MAX_BUFFER,
        ...(options?.timeout !== undefined ? { timeout: options.timeout } : {}),
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = stderr ? `\n${stderr}` : "";
          rejectPromise(new Error(`pxgraph ${args.join(" ")} failed: ${err.message}${detail}`));
          return;
        }
        resolvePromise(stdout);
      },
    );
  });
}

/** すべての並列ブランチが完了するまで待ってから最初の失敗を再送出する（finally の rmSync 競合を防止）。 */
export async function allSettledOrThrow<T extends readonly unknown[]>(
  promises: { [K in keyof T]: Promise<T[K]> },
): Promise<T> {
  const settled = await Promise.allSettled(promises);
  for (const r of settled) {
    if (r.status === "rejected") throw r.reason;
  }
  return settled.map((r) => (r as PromiseFulfilledResult<unknown>).value) as unknown as T;
}

export function defaultTestConcurrency(max = 4): number {
  return Math.min(Math.max(2, Math.floor(cpus().length / 2)), max);
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let nextIndex = 0;
  let firstError: unknown = undefined;
  let hasError = false;
  async function runWorker(): Promise<void> {
    while (true) {
      if (hasError) return;
      const idx = nextIndex++;
      if (idx >= items.length) return;
      try {
        results[idx] = await worker(items[idx]!, idx);
      } catch (err) {
        if (!hasError) {
          hasError = true;
          firstError = err;
        }
        return;
      }
    }
  }
  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  if (hasError) throw firstError;
  return results;
}
