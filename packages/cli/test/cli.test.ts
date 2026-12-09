import { ALL_NODES, compileGraphText, patchJsonPath } from "@pxgraph/core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isAssetGraphFile, makeGraphLoader, makeStyleLoader } from "../src/loaders";
import { decodePng } from "../src/png";

const ROOT = resolve(import.meta.dirname, "../../..");
const CLI = join(ROOT, "packages/cli/dist/pxgraph.js");
const EXAMPLES_DIR = join(ROOT, "examples");
const EXPECTED_DIR = join(EXAMPLES_DIR, "expected");

function runCli(args: string[]): string {
  return execFileSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: "utf8",
  });
}

function makeLoader(graphPath: string) {
  const baseDir = dirname(resolve(graphPath));
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (!existsSync(full)) return { error: `missing ${full}` };
    try {
      return decodePng(readFileSync(full));
    } catch (e) {
      return { error: String(e) };
    }
  };
}

describe("pxgraph CLI", () => {
  it("lists all Phase 0 nodes and details", () => {
    const list = runCli(["nodes"]);
    expect(list).toContain("draw.ellipse");
    expect(list).toContain("pixel.shade");
    expect(list).toContain("pixel.outline");
    expect(list).toContain("pixel.patch");
    expect(list).toContain("pattern.brick");

    const detail = runCli(["nodes", "draw.ellipse", "pixel.shade"]);
    expect(detail).toContain("=== draw.ellipse ===");
    expect(detail).toContain("=== pixel.shade ===");
  });

  it("covers every registered node across examples/*.px.json with 0 validation issues", () => {
    const files = readdirSync(EXAMPLES_DIR).filter((f) => isAssetGraphFile(f)).sort();
    expect(files.length).toBeGreaterThanOrEqual(4);

    const usedTypes = new Set<string>();
    for (const file of files) {
      const fullPath = join(EXAMPLES_DIR, file);
      const text = readFileSync(fullPath, "utf8");
      const compiled = compileGraphText(text, {
        loadImage: makeLoader(fullPath),
        loadStyle: makeStyleLoader(fullPath),
        loadGraph: makeGraphLoader(fullPath),
        basePath: fullPath,
      });
      expect(compiled.issues, `${file} should have 0 validation issues`).toEqual([]);
      expect(compiled.graph).toBeDefined();
      for (const node of compiled.graph!.nodes.values()) {
        usedTypes.add(node.type);
      }
    }

    for (const def of ALL_NODES) {
      expect(usedTypes.has(def.type), `node type ${def.type} must be used in examples/`).toBe(true);
    }
  });

  it("supports new, info, set (minimal diff CST), diff, gif, and sequence outputs", () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p1-"));
    try {
      // new templates
      for (const tpl of ["item", "char", "tile"] as const) {
        const f = join(tmp, `tpl-${tpl}.px.json`);
        runCli(["new", f, "--template", tpl]);
        expect(runCli(["validate", f])).toContain("OK:");
        runCli(["render", f, "--out", join(tmp, `out-${tpl}`)]);
      }

      // new --image sprite template
      const spriteGraph = join(tmp, "tpl-sprite.px.json");
      runCli(["new", spriteGraph, "--image", join(EXAMPLES_DIR, "assets/gem.png")]);
      expect(runCli(["validate", spriteGraph])).toContain("OK:");
      runCli(["render", spriteGraph, "--out", join(tmp, "out-sprite")]);

      // info & mermaid
      const infoJson = JSON.parse(runCli(["info", join(EXAMPLES_DIR, "recipe-slime.px.json"), "--json"])) as {
        nodeCount: number;
        vars: string[];
      };
      expect(infoJson.nodeCount).toBeGreaterThan(5);
      expect(infoJson.vars).toContain("lift");
      expect(runCli(["info", join(EXAMPLES_DIR, "gem.px.json"), "--mermaid"])).toContain("flowchart LR");

      // set minimal-diff CST preserves untouched formatting & reverses identically
      const gemOrig = readFileSync(join(EXAMPLES_DIR, "gem.px.json"), "utf8");
      const patched = patchJsonPath(gemOrig, ["params", "gemColor", "value"], "#38b764");
      const restored = patchJsonPath(patched, ["params", "gemColor", "value"], "#e43b44");
      expect(restored).toBe(gemOrig);

      const copyGem = join(tmp, "gem-copy.px.json");
      writeFileSync(copyGem, gemOrig, "utf8");
      runCli(["set", copyGem, "gemColor=#38b764", "canvas.frames=2"]);
      expect(readFileSync(copyGem, "utf8")).toContain('"#38b764"');
      expect(runCli(["validate", copyGem])).toContain("2F");

      // diff --set
      const diffOut = join(tmp, "diff-out");
      const diffLog = runCli(["diff", join(EXAMPLES_DIR, "gem.px.json"), "--set", "gemColor=#38b764", "--out", diffOut]);
      expect(diffLog).toContain("差分画素:");
      expect(existsSync(join(diffOut, "diff.contact.png"))).toBe(true);
      expect(existsSync(join(diffOut, "diff.json"))).toBe(true);

      // GIF & sequence deterministic output
      const s1 = join(tmp, "swing1");
      const s2 = join(tmp, "swing2");
      runCli(["render", join(EXAMPLES_DIR, "swing-sword.px.json"), "--out", s1]);
      runCli(["render", join(EXAMPLES_DIR, "swing-sword.px.json"), "--out", s2]);
      const g1 = readFileSync(join(s1, "swing-sword.gif"));
      const g2 = readFileSync(join(s2, "swing-sword.gif"));
      expect(g1.subarray(0, 6).toString("latin1")).toBe("GIF89a");
      expect(g1.equals(g2)).toBe(true);
      expect(existsSync(join(s1, "frames/swing-sword_00.png"))).toBe(true);
      expect(existsSync(join(s1, "frames/swing-sword_05.png"))).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("renders all examples/*.px.json deterministically (byte-identical across runs) and supports --node / --set", () => {
    const files = readdirSync(EXAMPLES_DIR).filter((f) => f.endsWith(".px.json")).sort();
    const dir1 = mkdtempSync(join(tmpdir(), "pxgraph-det1-"));
    const dir2 = mkdtempSync(join(tmpdir(), "pxgraph-det2-"));
    try {
      for (const file of files) {
        const name = file.slice(0, -".px.json".length);
        const fullPath = join(EXAMPLES_DIR, file);
        const o1 = join(dir1, name);
        const o2 = join(dir2, name);
        runCli(["render", fullPath, "--out", o1]);
        runCli(["render", fullPath, "--out", o2]);

        for (const fname of [`${name}.sheet.png`, `${name}.sheet.json`, `${name}.contact.png`, `${name}.contact.light.png`, `${name}.stats.json`]) {
          const b1 = readFileSync(join(o1, fname));
          const b2 = readFileSync(join(o2, fname));
          expect(b1.equals(b2), `${file} -> ${fname} must be byte-identical`).toBe(true);
        }
      }

      const gemPath = join(EXAMPLES_DIR, "gem.px.json");
      runCli(["render", gemPath, "--node", "shaded", "--out", dir1]);
      expect(existsSync(join(dir1, "gem.node.shaded.contact.png"))).toBe(true);

      runCli(["render", gemPath, "--set", "gemColor=#38b764", "--out", dir1]);
      expect(existsSync(join(dir1, "gem.set.contact.png"))).toBe(true);
    } finally {
      rmSync(dir1, { recursive: true, force: true });
      rmSync(dir2, { recursive: true, force: true });
    }
  }, 120_000);

  it("supports Phase 3 CLI commands and deterministic multi-clip, variant, sweep, and normal map outputs", () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p3-"));
    try {
      const knight = join(EXAMPLES_DIR, "knight-clips.px.json");
      const outA = join(tmp, "clips-a");
      const outB = join(tmp, "clips-b");

      // --all-clips 決定性（統合シート・統合法線マップ・確認シートが完全バイト一致）
      runCli(["render", knight, "--all-clips", "--out", outA]);
      runCli(["render", knight, "--all-clips", "--out", outB]);
      for (const fname of ["knight-clips.clips.sheet.png", "knight-clips.clips.normal.png", "knight-clips.clips.sheet.json", "knight-clips.clips.contact.png"]) {
        expect(readFileSync(join(outA, fname)).equals(readFileSync(join(outB, fname))), `deterministic ${fname}`).toBe(true);
      }

      // --all-variants と --sweep
      const varOut = join(tmp, "variants");
      runCli(["render", knight, "--all-variants", "--out", varOut]);
      expect(existsSync(join(varOut, "knight-clips.variants.contact.png"))).toBe(true);
      expect(existsSync(join(varOut, "variants/paladin/knight-clips_paladin.normal.png"))).toBe(true);

      const sweepOut = join(tmp, "sweep");
      runCli(["render", join(EXAMPLES_DIR, "ui-panel.px.json"), "--sweep", "borderPx=2,3,4", "--out", sweepOut]);
      expect(existsSync(join(sweepOut, "ui-panel.sweep.contact.png"))).toBe(true);

      // part list & part import（CST 最小差分）
      const partList = runCli(["part", "list"]);
      expect(partList).toContain("part.blingSparkle");
      const gemCopy = join(tmp, "gem.px.json");
      writeFileSync(gemCopy, readFileSync(join(EXAMPLES_DIR, "gem.px.json"), "utf8"));
      runCli(["part", "import", gemCopy, "blingSparkle"]);
      expect(readFileSync(gemCopy, "utf8")).toContain('"blingSparkle"');

      // score / analyze / recolor / fix / audit
      const scoreJson = JSON.parse(runCli(["score", knight, "--json"])) as { total: number; grade: string };
      expect(scoreJson.total).toBeGreaterThanOrEqual(95);
      expect(scoreJson.grade).toBe("S");

      const analyzeJson = JSON.parse(runCli(["analyze", join(EXAMPLES_DIR, "assets/gem.png"), "--json"])) as { width: number; uniqueColors: number };
      expect(analyzeJson.width).toBe(16);
      expect(analyzeJson.uniqueColors).toBeGreaterThanOrEqual(4);

      const recolored = join(tmp, "gem-pico8.px.json");
      runCli(["recolor", gemCopy, "--palette", "pico8", "--out", recolored]);
      expect(runCli(["validate", recolored])).toContain("OK:");

      const fixOut = runCli(["fix", gemCopy]);
      expect(fixOut).toContain("修正不要");

      const auditJson = JSON.parse(runCli(["audit", EXAMPLES_DIR, "--json"])) as { count: number; totalErrors: number };
      expect(auditJson.count).toBeGreaterThanOrEqual(19);
      expect(auditJson.totalErrors).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("matches baseline images for all examples/*.px.json (or updates with UPDATE_EXPECTED=1)", () => {
    const files = readdirSync(EXAMPLES_DIR).filter((f) => f.endsWith(".px.json")).sort();
    expect(files.length).toBeGreaterThan(0);

    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-exp-"));
    try {
      for (const file of files) {
        const name = file.slice(0, -".px.json".length);
        const fullPath = join(EXAMPLES_DIR, file);
        const outDir = join(tmp, name);
        runCli(["render", fullPath, "--out", outDir]);
        const actual = readFileSync(join(outDir, `${name}.sheet.png`));
        const expectedPath = join(EXPECTED_DIR, `${name}.sheet.png`);

        if (process.env.UPDATE_EXPECTED === "1") {
          mkdirSync(EXPECTED_DIR, { recursive: true });
          writeFileSync(expectedPath, actual);
        } else {
          expect(existsSync(expectedPath), `missing baseline ${expectedPath}`).toBe(true);
          const expected = readFileSync(expectedPath);
          expect(actual.equals(expected), `${file} rendered PNG differs from expected baseline`).toBe(true);
        }
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 90_000);
});
