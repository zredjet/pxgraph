import { configDefaults, defineConfig } from "vitest/config";

const E2E_TESTS = [
  "packages/cli/test/editor.test.ts",
  "packages/cli/test/phase4.test.ts",
  "packages/cli/test/phase7.test.ts",
  "packages/cli/test/phase8.test.ts",
  "packages/cli/test/phase10.test.ts",
  "packages/cli/test/phase13.test.ts",
  "packages/cli/test/phase14.test.ts",
  "packages/cli/test/phase15.test.ts",
  "packages/cli/test/phase16.test.ts",
  "packages/cli/test/phase35.test.ts",
  "packages/cli/test/phase36.test.ts",
];

const CORE_AND_UNIT_TESTS = [
  "packages/core/test/**/*.test.ts",
  "packages/editor/test/**/*.test.ts",
  "packages/runtime/test/**/*.test.ts",
];

// PX_TEST_SUITE:
//   "all"  : 全テスト（core + editor単体 + runtime単体 + cli + 共有ブラウザ E2E）
//   "core" : 純粋 Node 単体テストのみ（core + editor + runtime、Chromium 不要・最速）
//   "cli"  : Chromium E2E を除く CLI テストのみ（CI 並列化用）
//   "fast" : Chromium E2E を除く全テスト（開発中の高速確認用）
//   "e2e"  : Playwright Chromium E2E 11 ファイルのみ（共有ブラウザ globalSetup 有効）
//   未設定  : 単体ファイル直接実行を想定し globalSetup を起動しない（E2E 直接実行時は shared-browser が安全フォールバック）
const suite = process.env.PX_TEST_SUITE;

const include =
  suite === "core"
    ? CORE_AND_UNIT_TESTS
    : suite === "cli"
      ? ["packages/cli/test/**/*.test.ts"]
      : suite === "e2e"
        ? E2E_TESTS
        : ["packages/*/test/**/*.test.ts"];

const exclude = [
  ...configDefaults.exclude,
  ...(suite === "fast" || suite === "cli" ? E2E_TESTS : []),
];

// globalSetup は E2E を含む明示スイート実行時のみ有効化し、core/cli/fast/watch や単体ファイル実行で Chromium を起動させない
const globalSetup =
  suite === "e2e" || suite === "all"
    ? ["./packages/cli/test/helpers/e2e-global-setup.ts"]
    : [];

export default defineConfig({
  test: {
    include,
    exclude,
    globalSetup,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
