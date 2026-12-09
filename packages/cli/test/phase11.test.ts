import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../..");
const CLI = join(ROOT, "packages/cli/dist/pxgraph.js");
const EXAMPLES = join(ROOT, "examples");
const SAMPLES = join(ROOT, "samples");

function runCli(args: string[]): string {
  return execFileSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: "utf8",
  });
}

describe("Phase 11 CLI: --check-a11y, 4 Showcase S-Rank Strict Verification & 34-Preset Audit", () => {
  let workDir: string;

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-phase11-cli-"));
  });

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("renders all 4 Phase 11 showcases with --strict, 100/100 S rank, --check-a11y sheets, and 0-byte determinism", () => {
    const showcases = [
      "rpg-portrait-heroine.px.json",
      "storm-obelisk.px.json",
      "fountain-plaza.px.json",
      "rpg-hud-jp.px.json",
    ];

    for (const file of showcases) {
      const full = join(EXAMPLES, file);
      const base = file.replace(/\.px\.json$/, "");
      const outA = join(workDir, `${base}-A`);
      const outB = join(workDir, `${base}-B`);

      const logA = runCli(["render", full, "--out", outA, "--check-a11y", "--strict"]);
      runCli(["render", full, "--out", outB, "--check-a11y", "--strict"]);

      expect(logA).toContain("色覚確認シート:");
      expect(logA).toContain("判定:PASS");
      expect(existsSync(join(outA, `${base}.a11y.contact.png`))).toBe(true);
      expect(existsSync(join(outA, `${base}.channels.contact.png`))).toBe(true);

      // 0-byte 決定性（sheet + a11y + normal + emissive + specular）
      for (const suffix of [".sheet.png", ".a11y.contact.png", ".normal.png", ".emissive.png", ".specular.png"]) {
        expect(Buffer.compare(readFileSync(join(outA, `${base}${suffix}`)), readFileSync(join(outB, `${base}${suffix}`)))).toBe(0);
      }

      const scoreJson = JSON.parse(runCli(["score", full, "--json"])) as { total: number; grade: string };
      expect(scoreJson.total).toBe(100);
      expect(scoreJson.grade).toBe("S");
    }
  });

  it("audits all 34 curated presets in samples/ with 0 errors and high average score", () => {
    const audit = JSON.parse(runCli(["audit", SAMPLES, "--json"])) as {
      count: number;
      totalErrors: number;
      avgScore: number;
    };
    expect(audit.count).toBeGreaterThanOrEqual(34);
    expect(audit.totalErrors).toBe(0);
    expect(audit.avgScore).toBeGreaterThanOrEqual(96);
  });
});
