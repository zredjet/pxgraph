import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { allSettledOrThrow, EXAMPLES_DIR as EXAMPLES, runCliAsync } from "./helpers/run-cli";

describe("Phase 20 CLI: Expressive Mastery Finale (VFX, Clouds, Weather, Grade, bridgeRamp & Cinematic 2D Scene v2)", () => {
  it("renders phoenix-slash-dissolve and sky-citadel-clouds with 100/100 S, 0 strict warnings, critique S, variants & 0-byte determinism", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p20-"));
    try {
      const [docs] = await allSettledOrThrow([
        runCliAsync(["nodes", "vfx.dissolve", "vfx.slash", "vfx.impact", "draw.cloud", "vfx.weather", "pixel.grade"]),
        ...(["phoenix-slash-dissolve", "sky-citadel-clouds"] as const).map(async (name) => {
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
          expect(scoreOut.critique?.craftScore ?? 0, `${name} critique`).toBeGreaterThanOrEqual(90);
          expect(scoreOut.critique?.grade, `${name} critique grade`).toBe("S");
        }),
      ]);

      expect(docs).toContain("=== vfx.dissolve ===");
      expect(docs).toContain("=== vfx.slash ===");
      expect(docs).toContain("=== vfx.impact ===");
      expect(docs).toContain("=== draw.cloud ===");
      expect(docs).toContain("=== vfx.weather ===");
      expect(docs).toContain("=== pixel.grade ===");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("composes moonlit-lake-shrine.scene.px.json with waterReflection, castShadows, atmosphere, --time-of-day, and --palette-lock deterministically", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p20-scene-"));
    try {
      const scenePath = join(EXAMPLES, "scenes/moonlit-lake-shrine.scene.px.json");
      const outA = join(tmp, "hd2d-a");
      const outB = join(tmp, "hd2d-b");
      const outLocked = join(tmp, "locked");

      const [rawA, , rawLocked] = await allSettledOrThrow([
        runCliAsync(["compose", scenePath, "--out", outA, "--time-of-day", "--json"], { poolGroup: "detA" }),
        runCliAsync(["compose", scenePath, "--out", outB, "--json"], { poolGroup: "detB" }),
        runCliAsync(["compose", scenePath, "--out", outLocked, "--palette-lock", "endesga32", "--json"]),
      ] as const);
      const jsonA = JSON.parse(rawA) as {
        ok: boolean;
        stats: { width: number; height: number; frames: number; uniqueColors: number };
      };
      const jsonLocked = JSON.parse(rawLocked) as {
        ok: boolean;
        stats: { uniqueColors: number };
      };

      expect(jsonA.ok).toBe(true);
      expect(jsonA.stats.width).toBe(320);
      expect(jsonA.stats.height).toBe(192);
      expect(jsonA.stats.frames).toBe(6);
      expect(existsSync(join(outA, "moonlit-lake-shrine.png"))).toBe(true);
      expect(existsSync(join(outA, "moonlit-lake-shrine.gif"))).toBe(true);
      expect(existsSync(join(outA, "moonlit-lake-shrine.contact.png"))).toBe(true);
      expect(existsSync(join(outA, "moonlit-lake-shrine.tod.contact.png"))).toBe(true);
      expect(
        readFileSync(join(outA, "moonlit-lake-shrine.png")).equals(readFileSync(join(outB, "moonlit-lake-shrine.png"))),
      ).toBe(true);

      expect(jsonLocked.ok).toBe(true);
      expect(jsonLocked.stats.uniqueColors).toBeLessThanOrEqual(32);
      expect(
        readFileSync(join(outA, "moonlit-lake-shrine.png")).equals(readFileSync(join(outLocked, "moonlit-lake-shrine.png"))),
      ).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
