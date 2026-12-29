import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { allSettledOrThrow, EXAMPLES_DIR as EXAMPLES, runCliAsync } from "./helpers/run-cli";

describe("Phase 28 CLI: Action VFX (vfx.aura / vfx.explosion / vfx.trail) & Cinematic 2D Scene Engine v4", () => {
  it("renders supernova-aura-paladin and arcade-pixel-explosion with 100/100 S, 0 strict warnings, critique >= 94 S, variants, HD-2D 4ch & 0-byte determinism", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p28-"));
    try {
      const [docs] = await allSettledOrThrow([
        runCliAsync(["nodes", "vfx.aura", "vfx.explosion", "vfx.trail"]),
        ...(["supernova-aura-paladin", "arcade-pixel-explosion"] as const).map(async (name) => {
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

      expect(docs).toContain("=== vfx.aura ===");
      expect(docs).toContain("kiFlame");
      expect(docs).toContain("=== vfx.explosion ===");
      expect(docs).toContain("fireball");
      expect(docs).toContain("=== vfx.trail ===");
      expect(docs).toContain("ribbonArc");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("composes aurora-sky-sanctum Scene Engine v4 deterministically with --time-of-day and --palette-lock endesga32", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p28-scene-"));
    try {
      const scenePath = join(EXAMPLES, "scenes/aurora-sky-sanctum.scene.px.json");
      const outA = join(tmp, "a");
      const outB = join(tmp, "b");
      const outPal = join(tmp, "pal");

      const [, , palLog] = await allSettledOrThrow([
        runCliAsync(["compose", scenePath, "--out", outA, "--time-of-day"], { poolGroup: "detA" }),
        runCliAsync(["compose", scenePath, "--out", outB], { poolGroup: "detB" }),
        runCliAsync(["compose", scenePath, "--out", outPal, "--palette-lock", "endesga32"]),
      ] as const);

      expect(existsSync(join(outA, "aurora-sky-sanctum.png"))).toBe(true);
      expect(existsSync(join(outA, "aurora-sky-sanctum.gif"))).toBe(true);
      expect(existsSync(join(outA, "aurora-sky-sanctum.tod.contact.png"))).toBe(true);
      expect(readFileSync(join(outA, "aurora-sky-sanctum.png")).equals(readFileSync(join(outB, "aurora-sky-sanctum.png")))).toBe(true);
      expect(readFileSync(join(outA, "aurora-sky-sanctum.gif")).equals(readFileSync(join(outB, "aurora-sky-sanctum.gif")))).toBe(true);

      const m = palLog.match(/(\d+)\s*色/);
      expect(m).not.toBeNull();
      expect(Number(m![1])).toBeLessThanOrEqual(32);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
