// Vitest globalSetup: E2E スイート全体でヘッドレス Chromium サーバーを 1 プロセスだけ起動・共有する。
// vitest.config.ts により PX_TEST_SUITE が "e2e" または "all" のときだけ読み込まれる。

import { chromium, type BrowserServer } from "playwright";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    pxE2eWsEndpoint?: string;
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const server: BrowserServer = await chromium.launchServer({ headless: true });
  project.provide("pxE2eWsEndpoint", server.wsEndpoint());
  return async () => {
    await server.close();
  };
}
