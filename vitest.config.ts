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

// PX_TEST_SUITE:
//   未設定 / "all" : 全 69 ファイルを単一スケジューラで並列実行（E2E も t=0 から開始）
//   "core"         : packages/core/test のみ（最速・純粋ユニットテスト）
//   "fast"         : Chromium E2E を除く全 58 ファイル（開発中の高速確認用）
//   "e2e"          : Playwright Chromium E2E 11 ファイルのみ
const suite = process.env.PX_TEST_SUITE ?? "all";

const include =
  suite === "core"
    ? ["packages/core/test/**/*.test.ts"]
    : suite === "e2e"
      ? E2E_TESTS
      : ["packages/*/test/**/*.test.ts"];

const exclude = [...configDefaults.exclude, ...(suite === "fast" ? E2E_TESTS : [])];

export default defineConfig({
  test: {
    include,
    exclude,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
