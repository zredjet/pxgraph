import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { allSettledOrThrow, EXAMPLES_DIR as EXAMPLES, runCliAsync } from "./helpers/run-cli";

describe("Phase 26 CLI: Baroque Filigree Relief, 2D Refraction Displace & Optical Chromatic FX", () => {
  it("renders baroque-aegis-filigree and cyber-holo-portal with 100/100 S, 0 strict warnings, critique >= 94 S, variants, HD-2D 4ch & 0-byte determinism", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p26-"));
    try {
      const [docs] = await allSettledOrThrow([
        runCliAsync(["nodes", "pattern.ornament", "xform.displace", "pixel.chromatic"]),
        ...(["baroque-aegis-filigree", "cyber-holo-portal"] as const).map(async (name) => {
          const graphPath = join(EXAMPLES, `${name}.px.json`);
          const outA = join(tmp, `${name}-a`);
          const outB = join(tmp, `${name}-b`);
          const outVar = join(tmp, `${name}-var`);

          const [, , , scoreRaw] = await allSettledOrThrow([
            runCliAsync(["render", graphPath, "--out", outA, "--strict"], { poolGroup: "detA" }),
            runCliAsync(["render", graphPath, "--out", outB, "--strict"], { poolGroup: "detB" }),
            runCliAsync(["render", graphPath, "--all-variants", "--out", outVar]),
            runCliAsync(["score", graphPath, "--critique", "--json"]),
          ] as const);

          for (const ext of ["sheet.png", "normal.png", "emissive.png", "specular.png", "gif"]) {
            const fA = join(outA, `${name}.${ext}`);
            const fB = join(outB, `${name}.${ext}`);
            expect(existsSync(fA), `${name}.${ext} should exist`).toBe(true);
            expect(readFileSync(fA).equals(readFileSync(fB)), `${name}.${ext} must be 0-byte deterministic`).toBe(true);
          }

          expect(existsSync(join(outVar, `${name}.variants.contact.png`))).toBe(true);

          const scoreOut = JSON.parse(scoreRaw) as {
            total: number;
            grade: string;
            critique?: { craftScore: number; grade: string };
          };
          expect(scoreOut.total, `${name} score`).toBe(100);
          expect(scoreOut.grade, `${name} grade`).toBe("S");
          expect(scoreOut.critique?.craftScore ?? 0, `${name} critique`).toBeGreaterThanOrEqual(94);
          expect(scoreOut.critique?.grade, `${name} critique grade`).toBe("S");
        }),
      ]);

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
