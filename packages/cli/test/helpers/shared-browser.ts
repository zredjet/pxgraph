// E2E テスト用 共有 Playwright ブラウザヘルパ（Stage 2-1）。
// - globalSetup が起動した 1 本の Chromium サーバーへワーカー単位で接続し、テストごとに独立した BrowserContext を払い出す。
// - PX_TEST_SUITE が "e2e" / "all" なのに wsEndpoint が欠落している場合はサイレントフォールバックせず失敗させる。
// - 単体ファイルを直接 `vitest run <file>` で実行した場合のみ、排他ロック付き自動ビルド＋ローカル起動へ安全フォールバックする。

import { spawnSync } from "node:child_process";
import { closeSync, openSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { afterAll, inject, onTestFinished } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
const STANDALONE_BUILD_LOCK = join(tmpdir(), "pxgraph-standalone-e2e-build.lock");

let cachedSharedBrowser: Browser | null = null;
let pendingSharedBrowser: Promise<Browser> | null = null;
let cachedStandaloneBrowser: Browser | null = null;
let pendingStandaloneBrowser: Promise<Browser> | null = null;
let standaloneBuilt = false;
let cleanupHookInstalled = false;

function installCleanupHook(): void {
  if (cleanupHookInstalled) return;
  cleanupHookInstalled = true;
  try {
    afterAll(async () => {
      await closeWorkerBrowserConnections();
    });
  } catch {
    // テストスイート外から直接呼ばれた場合は無視
  }
}

/** 複数ワーカーが並列に standalone `--if-stale` ビルドへ突入しても dist を競合書込しないよう排他実行する。 */
function ensureStandaloneBuildLocked(): void {
  if (standaloneBuilt) return;
  const deadline = Date.now() + 60_000;
  let lockFd: number | null = null;
  while (lockFd === null) {
    try {
      lockFd = openSync(STANDALONE_BUILD_LOCK, "wx");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST" || Date.now() > deadline) {
        // 期限超過または非 EEXIST の場合は古いロックを破棄して 1 回だけ試行
        try {
          unlinkSync(STANDALONE_BUILD_LOCK);
        } catch {
          // ignore
        }
        break;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    const b = spawnSync(process.execPath, [join(REPO_ROOT, "scripts/build.mjs"), "--if-stale"], {
      cwd: REPO_ROOT,
      stdio: "pipe",
      shell: false,
    });
    if (b.status !== 0) {
      throw new Error(`standalone E2E build failed: ${b.stderr?.toString("utf8") || b.stdout?.toString("utf8")}`);
    }
    standaloneBuilt = true;
  } finally {
    if (lockFd !== null) {
      try {
        closeSync(lockFd);
      } catch {
        // ignore
      }
      try {
        unlinkSync(STANDALONE_BUILD_LOCK);
      } catch {
        // ignore
      }
    }
  }
}

async function getBrowser(): Promise<Browser> {
  const wsEndpoint = inject("pxE2eWsEndpoint");
  const suite = process.env.PX_TEST_SUITE;

  if (wsEndpoint) {
    if (cachedSharedBrowser && cachedSharedBrowser.isConnected()) {
      return cachedSharedBrowser;
    }
    if (!pendingSharedBrowser) {
      pendingSharedBrowser = chromium
        .connect(wsEndpoint)
        .then((browser) => {
          cachedSharedBrowser = browser;
          browser.once("disconnected", () => {
            if (cachedSharedBrowser === browser) cachedSharedBrowser = null;
          });
          installCleanupHook();
          return browser;
        })
        .finally(() => {
          pendingSharedBrowser = null;
        });
    }
    return await pendingSharedBrowser;
  }

  if (suite === "e2e" || suite === "all") {
    throw new Error(
      `PX_TEST_SUITE="${suite}" では e2e-global-setup の共有ブラウザ wsEndpoint が必須ですが取得できませんでした。vitest.config.ts を確認してください。`,
    );
  }

  ensureStandaloneBuildLocked();

  if (cachedStandaloneBrowser && cachedStandaloneBrowser.isConnected()) {
    return cachedStandaloneBrowser;
  }
  if (!pendingStandaloneBrowser) {
    pendingStandaloneBrowser = chromium
      .launch({ headless: true })
      .then((browser) => {
        cachedStandaloneBrowser = browser;
        browser.once("disconnected", () => {
          if (cachedStandaloneBrowser === browser) cachedStandaloneBrowser = null;
        });
        installCleanupHook();
        return browser;
      })
      .finally(() => {
        pendingStandaloneBrowser = null;
      });
  }
  return await pendingStandaloneBrowser;
}

export async function closeWorkerBrowserConnections(): Promise<void> {
  const pendingS = pendingSharedBrowser;
  const pendingL = pendingStandaloneBrowser;
  if (pendingS) await pendingS.catch(() => undefined);
  if (pendingL) await pendingL.catch(() => undefined);

  const shared = cachedSharedBrowser;
  cachedSharedBrowser = null;
  if (shared && shared.isConnected()) {
    await shared.close().catch(() => undefined);
  }
  const standalone = cachedStandaloneBrowser;
  cachedStandaloneBrowser = null;
  if (standalone && standalone.isConnected()) {
    await standalone.close().catch(() => undefined);
  }
}

export interface E2EPageOptions {
  viewport?: { width: number; height: number };
}

export interface E2EPageHandle {
  page: Page;
  context: BrowserContext;
  close(): Promise<void>;
}

/**
 * 完全に隔離された BrowserContext 上に新しい Page を開く（入れ子の複数ページ同時使用に対応）。
 * タイムアウト時にも確実にクローズされるよう Vitest の onTestFinished にも登録する。
 */
export async function openE2EPage(options: E2EPageOptions = {}): Promise<E2EPageHandle> {
  const browser = await getBrowser();
  const context = await browser.newContext(options.viewport ? { viewport: options.viewport } : {});
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await context.close().catch(() => undefined);
  };
  try {
    onTestFinished(async () => {
      await close();
    });
  } catch {
    // テストコールバック外で呼ばれた場合は呼び出し側の finally に委ねる
  }
  try {
    const page = await context.newPage();
    return { page, context, close };
  } catch (err) {
    await close();
    throw err;
  }
}

/**
 * 独立した BrowserContext + Page を開いてコールバックを実行し、成功・失敗を問わず確実にクローズする。
 */
export async function withE2EPage<T>(
  options: E2EPageOptions,
  fn: (page: Page, context: BrowserContext) => Promise<T>,
): Promise<T> {
  const handle = await openE2EPage(options);
  try {
    return await fn(handle.page, handle.context);
  } finally {
    await handle.close();
  }
}

/** テストから共有ブラウザ接続有無を検証するためのヘルパ。 */
export function hasSharedE2EEndpoint(): boolean {
  return Boolean(inject("pxE2eWsEndpoint"));
}
