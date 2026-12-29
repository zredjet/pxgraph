import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { allSettledOrThrow, EXAMPLES_DIR as EXAMPLES, runCliAsync } from "./helpers/run-cli";

describe("Phase 24 CLI: Arcane VFX, Secondary Follow-Through Sway, Subpixel v2 & Cinematic Scene v3", () => {
  it("renders arcane-summon-beam and breathing-valkyrie-subpixel with 100/100 S, 0 strict warnings, critique >= 94 S, variants, HD-2D 4ch & 0-byte determinism", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p24-sprites-"));
    try {
      const [docs] = await allSettledOrThrow([
        runCliAsync(["nodes", "vfx.rune", "vfx.beam", "xform.sway", "xform.subpixel"]),
        ...(["arcane-summon-beam", "breathing-valkyrie-subpixel"] as const).map(async (name) => {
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

      expect(docs).toContain("=== vfx.rune ===");
      expect(docs).toContain("squashY");
      expect(docs).toContain("=== vfx.beam ===");
      expect(docs).toContain("flareRadius");
      expect(docs).toContain("=== xform.sway ===");
      expect(docs).toContain("waveLag");
      expect(docs).toContain("=== xform.subpixel ===");
      expect(docs).toContain("lumaBand");
      expect(docs).toContain("preserveOutline");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("composes stormy-cathedral-harbor.scene.px.json (Scene v3) with --time-of-day, --palette-lock endesga32 (<= 32 colors) & 0-byte determinism", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p24-scene-"));
    try {
      const scenePath = join(EXAMPLES, "scenes/stormy-cathedral-harbor.scene.px.json");
      const outA = join(tmp, "harbor-a");
      const outB = join(tmp, "harbor-b");
      const outLocked = join(tmp, "harbor-locked");

      const [stdoutA, , stdoutLocked] = await allSettledOrThrow([
        runCliAsync(["compose", scenePath, "--out", outA, "--time-of-day"], { poolGroup: "detA" }),
        runCliAsync(["compose", scenePath, "--out", outB, "--time-of-day"], { poolGroup: "detB" }),
        runCliAsync(["compose", scenePath, "--out", outLocked, "--palette-lock", "endesga32", "--time-of-day"]),
      ] as const);

      expect(stdoutA).toContain("320x192, 6F");
      for (const f of [
        "stormy-cathedral-harbor.png",
        "stormy-cathedral-harbor.gif",
        "stormy-cathedral-harbor.contact.png",
        "stormy-cathedral-harbor.tod.contact.png",
      ]) {
        const pA = join(outA, f);
        const pB = join(outB, f);
        expect(existsSync(pA), `${f} should exist`).toBe(true);
        expect(readFileSync(pA).equals(readFileSync(pB)), `${f} must be 0-byte deterministic`).toBe(true);
        expect(existsSync(join(outLocked, f)), `locked ${f} should exist`).toBe(true);
      }

      const m = stdoutLocked.match(/(\d+)\s*色/);
      expect(m).not.toBeNull();
      expect(Number(m![1])).toBeLessThanOrEqual(32);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
