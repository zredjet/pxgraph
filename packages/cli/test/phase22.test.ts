import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { allSettledOrThrow, EXAMPLES_DIR as EXAMPLES, runCliAsync } from "./helpers/run-cli";

describe("Phase 22 CLI: Painterly Pixel Sculpting, Drapery, Alpine Mountains & Organic Vines", () => {
  it("renders valkyrie-cape-portrait and alpine-vine-overlook with 100/100 S, 0 strict warnings, critique S, variants, HD-2D channels & 0-byte determinism", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p22-"));
    try {
      const [docs] = await allSettledOrThrow([
        runCliAsync(["nodes", "draw.mountain", "draw.vine", "draw.drape", "pixel.stylize"]),
        ...(["valkyrie-cape-portrait", "alpine-vine-overlook"] as const).map(async (name) => {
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

          for (const ext of ["sheet.png", "normal.png", "emissive.png", "gif"]) {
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
          expect(scoreOut.critique?.craftScore ?? 0, `${name} critique`).toBeGreaterThanOrEqual(95);
          expect(scoreOut.critique?.grade, `${name} critique grade`).toBe("S");
        }),
      ]);

      expect(docs).toContain("=== draw.mountain ===");
      expect(docs).toContain("snowLine");
      expect(docs).toContain("=== draw.vine ===");
      expect(docs).toContain("hanging");
      expect(docs).toContain("=== draw.drape ===");
      expect(docs).toContain("foldDepth");
      expect(docs).toContain("=== pixel.stylize ===");
      expect(docs).toContain("anisoSheen");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
