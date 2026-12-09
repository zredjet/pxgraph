import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const CLI = join(ROOT, "packages/cli/dist/pxgraph.js");
const EXAMPLES = join(ROOT, "examples");

function runCli(args: string[]): string {
  return execFileSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
}

describe("Phase 17 CLI: pixel.shade v2 & pixel.weather showcases, strict 100S quality, variants & determinism", () => {
  it("renders ancient-golem and ember-paladin with 100/100 S, 0 strict warnings, critique S, HD-2D channels, and 0-byte determinism", () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p17-"));
    try {
      for (const name of ["ancient-golem", "ember-paladin"]) {
        const graphPath = join(EXAMPLES, `${name}.px.json`);
        const outA = join(tmp, `${name}-a`);
        const outB = join(tmp, `${name}-b`);

        runCli(["render", graphPath, "--out", outA, "--strict"]);
        runCli(["render", graphPath, "--out", outB, "--strict"]);

        for (const ext of ["sheet.png", "normal.png", "emissive.png", "specular.png", "gif"]) {
          const fA = join(outA, `${name}.${ext}`);
          const fB = join(outB, `${name}.${ext}`);
          expect(existsSync(fA), `${name}.${ext} should exist`).toBe(true);
          expect(readFileSync(fA).equals(readFileSync(fB)), `${name}.${ext} must be 0-byte deterministic`).toBe(true);
        }

        // バリアント比較シート生成
        runCli(["render", graphPath, "--all-variants", "--out", outA]);
        expect(existsSync(join(outA, `${name}.variants.contact.png`))).toBe(true);

        // 品質スコア 100/100 (S) ＆ 職人批評 v3 S ランク
        const scoreOut = JSON.parse(runCli(["score", graphPath, "--critique", "--json"])) as {
          total: number;
          grade: string;
          critique?: { craftScore: number; grade: string };
        };
        expect(scoreOut.total, `${name} score`).toBe(100);
        expect(scoreOut.grade, `${name} grade`).toBe("S");
        expect(scoreOut.critique?.craftScore ?? 0, `${name} critique`).toBeGreaterThanOrEqual(95);
        expect(scoreOut.critique?.grade, `${name} critique grade`).toBe("S");
      }

      // pxgraph nodes に pixel.weather と pixel.shade v2 の新パラメータが自動反映されていること
      const shadeDoc = runCli(["nodes", "pixel.shade", "pixel.weather"]);
      expect(shadeDoc).toContain("materials:");
      expect(shadeDoc).toContain('"chrome"');
      expect(shadeDoc).toContain('"velvet"');
      expect(shadeDoc).toContain('"iridescent"');
      expect(shadeDoc).toContain("pointLight:");
      expect(shadeDoc).toContain("=== pixel.weather ===");
      expect(shadeDoc).toContain('"accumulate"');
      expect(shadeDoc).toContain('"cracks"');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
