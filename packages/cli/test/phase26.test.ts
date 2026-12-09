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

describe("Phase 26 CLI: Baroque Filigree Relief, 2D Refraction Displace & Optical Chromatic FX", () => {
  it("renders baroque-aegis-filigree and cyber-holo-portal with 100/100 S, 0 strict warnings, critique >= 94 S, variants, HD-2D 4ch & 0-byte determinism", () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p26-"));
    try {
      for (const name of ["baroque-aegis-filigree", "cyber-holo-portal"]) {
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

        runCli(["render", graphPath, "--all-variants", "--out", outA]);
        expect(existsSync(join(outA, `${name}.variants.contact.png`))).toBe(true);

        const scoreOut = JSON.parse(runCli(["score", graphPath, "--critique", "--json"])) as {
          total: number;
          grade: string;
          critique?: { craftScore: number; grade: string };
        };
        expect(scoreOut.total, `${name} score`).toBe(100);
        expect(scoreOut.grade, `${name} grade`).toBe("S");
        expect(scoreOut.critique?.craftScore ?? 0, `${name} critique`).toBeGreaterThanOrEqual(94);
        expect(scoreOut.critique?.grade, `${name} critique grade`).toBe("S");
      }

      const docs = runCli(["nodes", "pattern.ornament", "xform.displace", "pixel.chromatic"]);
      expect(docs).toContain("=== pattern.ornament ===");
      expect(docs).toContain("filigree");
      expect(docs).toContain("=== xform.displace ===");
      expect(docs).toContain("shockwave");
      expect(docs).toContain("=== pixel.chromatic ===");
      expect(docs).toContain("hologram");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
