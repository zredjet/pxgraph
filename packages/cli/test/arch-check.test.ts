import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error -- ESM ビルドスクリプトを直接単体テストする
import { analyzeFile, analyzeRepo, findCycles, tightenBaseline } from "../../../scripts/arch-check.mjs";
// @ts-expect-error -- ESM 検証スクリプトを直接単体テストする
import { runRefactorVerify } from "../../../scripts/refactor-verify.mjs";

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "pxgraph-arch-test-"));
  tempDirs.push(dir);
  return dir;
}

function writeRel(root: string, rel: string, content: string): void {
  const full = join(root, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

describe("scripts/arch-check.mjs static architecture & determinism guards", () => {
  it("ignores TypeScript type-only imports, Date type positions, var/switch shadowing, and shadowed globals", () => {
    const code = `
      import type { Foo } from "../edit/ops";
      import { type Bar, okVal } from "./leaf";
      type Stamp = Date;
      export function safe(Date: number, Math: { random: () => number }, performance: { now: () => number }) {
        const obj = { Date: 1 };
        return okVal + Date + Math.random() + performance.now() + obj.Date;
      }
      export function hoistedVar() {
        if (true) {
          var Math = { random: () => 1 };
        }
        return Math.random();
      }
      export function switchShadow(n: number) {
        switch (n) {
          case 1:
            const Date = 1;
            return Date;
          default:
            return 0;
        }
      }
      export const x: Stamp | null = null;
    `;
    const res = analyzeFile(code, "packages/core/src/graph/sample.ts", { checkDeterminism: true });
    expect(res.imports).toEqual(["./leaf"]);
    expect(res.nonDetHits).toEqual([]);
  });

  it("detects runtime determinism bypasses: template literal, destructuring, aliasing, param-default scope, Intl, crypto, process, chain", () => {
    const code = `
      export function bad(x = Math.random()) {
        const Math = { random: () => 0 };
        return x + Math.random();
      }
      export function moreBad() {
        const a = Math[\`random\`]();
        const { random } = Math;
        const m = Math;
        const { Date: D } = globalThis;
        const c = (globalThis?.Math).random();
        const i = Intl.DateTimeFormat().format();
        const u = crypto.randomUUID();
        const p = performance.timeOrigin;
        return [a, random(), m, D, c, i, u, p];
      }
    `;
    const res = analyzeFile(code, "packages/core/src/nodes/draw/bad.ts", { checkDeterminism: true });
    expect(res.nonDetHits).toContain("Math.random");
    expect(res.nonDetHits).toContain("Math(alias)");
    expect(res.nonDetHits).toContain("globalThis.Date");
    expect(res.nonDetHits).toContain("Intl.DateTimeFormat");
    expect(res.nonDetHits).toContain("crypto.randomUUID");
    expect(res.nonDetHits).toContain("performance.timeOrigin");
  });

  it("detects re-export cycles, trailing-slash directory cycles, require/dynamic imports, layer rules, legacy switch/or dispatch, and movedFrom 1-to-1 constraints", () => {
    const root = makeTempRepo();
    writeRel(root, "packages/core/src/graph/a.ts", `export * from "./b/";\nexport const a = 1;\n`);
    writeRel(root, "packages/core/src/graph/b/index.ts", `import { a } from "../a.js";\nexport const b = a + 1;\n`);
    writeRel(root, "packages/core/src/graph/badLayer.ts", `import { x } from "../edit/x";\nexport const y = x;\n`);
    writeRel(root, "packages/core/src/graph/badDyn.ts", `const p = "../edit/x";\nexport const go = () => import(p);\n`);
    writeRel(root, "packages/core/src/edit/x.ts", `export const x = 1;\n`);
    writeRel(root, "packages/core/src/render/badFeat.ts", `import { f } from "../features/rpgmaker/f";\nexport const r = f;\n`);
    writeRel(root, "packages/core/src/features/rpgmaker/f.ts", `export const f = 1;\n`);
    writeRel(root, "packages/runtime/src/badRt.ts", `import fs from "node:fs";\nexport const z = fs;\n`);
    writeRel(root, "packages/editor/src/main.tsx", `export const main = 1;\n`);
    writeRel(root, "packages/editor/test/badMain.test.ts", `import "../src/main?raw";\n`);
    writeRel(root, "packages/cli/test/phase99.test.ts", `import playwright from "playwright";\nexport const go = () => playwright.chromium.launch();\n`);
    writeRel(root, "packages/cli/src/main.ts", `export function d(cmd: string) { if (cmd === "a" || cmd === "b") return 1; switch (cmd) { case "c": return 2; } return 0; }\n`);
    writeRel(root, "packages/cli/src/hugeNew.ts", Array.from({ length: 805 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n");
    writeRel(root, "packages/cli/src/movedOk.ts", Array.from({ length: 850 }, (_, i) => `export const m${i} = ${i};`).join("\n") + "\n");
    writeRel(root, "packages/cli/src/stillExists.ts", Array.from({ length: 820 }, (_, i) => `export const s${i} = ${i};`).join("\n") + "\n");
    writeRel(root, "packages/cli/src/cloneOfExisting.ts", Array.from({ length: 830 }, (_, i) => `export const c${i} = ${i};`).join("\n") + "\n");

    const baseline = {
      version: 1,
      newFileHardLimit: 800,
      newFileWarnLimit: 600,
      allowedPhaseFiles: [],
      largeFileCaps: {
        "packages/cli/src/oldPlace.ts": 900,
        "packages/cli/src/stillExists.ts": 900,
      },
      movedFrom: {
        "packages/cli/src/movedOk.ts": "packages/cli/src/oldPlace.ts",
        "packages/cli/src/cloneOfExisting.ts": "packages/cli/src/stillExists.ts",
      },
      maxDirectChromiumLaunch: 0,
      maxLegacyCliDispatch: 0,
      maxLegacyMcpDispatch: 0,
    };

    const res = analyzeRepo(root, { baseline });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e: string) => e.includes("[CYCLE]") && e.includes("b/index.ts"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("graph 層") && e.includes("badLayer.ts"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("badDyn.ts") && e.includes("動的ロード"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("render 層") && e.includes("badFeat.ts"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("ゼロ依存ランタイム"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("src/main.tsx"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("[PHASE_FILE]") && e.includes("phase99.test.ts"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("[CHROMIUM_LAUNCH]"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("[LEGACY_CLI]"))).toBe(true);
    expect(res.metrics.legacyCliDispatch).toBe(3);
    expect(res.errors.some((e: string) => e.includes("[SIZE_LIMIT]") && e.includes("hugeNew.ts"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("movedOk.ts"))).toBe(false);
    expect(res.errors.some((e: string) => e.includes("cloneOfExisting.ts") && e.includes("移動元ファイルがまだ存在"))).toBe(true);

    // tightenBaseline promotes legitimate 1-to-1 movedFrom and drops deleted oldPlace.ts, without cloning stillExists.ts
    const tightened = tightenBaseline(baseline, res.observed);
    expect(tightened.largeFileCaps["packages/cli/src/movedOk.ts"]).toBe(850);
    expect(tightened.largeFileCaps["packages/cli/src/oldPlace.ts"]).toBeUndefined();
    expect(tightened.largeFileCaps["packages/cli/src/stillExists.ts"]).toBe(820);
    expect(tightened.largeFileCaps["packages/cli/src/cloneOfExisting.ts"]).toBeUndefined();
  });

  it("resolves '.' directory imports to index.ts rather than sibling .ts file", () => {
    const root = makeTempRepo();
    writeRel(root, "packages/core/src/graph/compile.ts", `export { x } from "./compile/index";\n`);
    writeRel(root, "packages/core/src/graph/compile/index.ts", `export const x = 1;\n`);
    writeRel(root, "packages/core/src/graph/compile/sub.ts", `import { x } from ".";\nexport const y = x + 1;\n`);
    const baseline = {
      version: 1,
      newFileHardLimit: 800,
      newFileWarnLimit: 600,
      allowedPhaseFiles: [],
      largeFileCaps: {},
      maxDirectChromiumLaunch: 0,
      maxLegacyCliDispatch: 0,
      maxLegacyMcpDispatch: 0,
    };
    const res = analyzeRepo(root, { baseline });
    expect(res.ok).toBe(true);
    expect(res.metrics.cycles).toBe(0);
  });

  it("handles Tarjan SCC self-loops and multi-node cycles accurately", () => {
    const adj = new Map<string, string[]>([
      ["a", ["b"]],
      ["b", ["c"]],
      ["c", ["a"]],
      ["d", ["d"]],
      ["e", []],
    ]);
    const cycles = findCycles(adj);
    expect(cycles).toEqual([
      ["a", "b", "c"],
      ["d", "d"],
    ]);
  });
});

describe("scripts/refactor-verify.mjs byte-exact oracle self-test", () => {
  it("proves 1px, compiler-issue, render-diagnostic, and metadata mutations are deterministically caught", async () => {
    const res = await runRefactorVerify({ selfTest: true });
    expect(res.ok).toBe(true);
    expect(res.pixelDiffField).toBe("framesSha256");
    expect(res.issueDiffField).toBe("issuesJson");
    expect(res.diagDiffField).toBe("diagnosticsJson");
    expect(res.metadataDiffField).toBe("metadataJson");
  });
});
