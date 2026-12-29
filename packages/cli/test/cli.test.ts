import { ALL_NODES, compileGraphText, patchJsonPath } from "@pxgraph/core";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { isAssetGraphFile, makeGraphLoader, makeStyleLoader } from "../src/loaders";
import { decodePng } from "../src/png";
import {
  allSettledOrThrow,
  defaultTestConcurrency,
  EXAMPLES_DIR,
  mapWithConcurrency,
  runCliAsync,
  runCliSubprocess,
  shutdownCliWorkers,
} from "./helpers/run-cli";

const EXPECTED_DIR = join(EXAMPLES_DIR, "expected");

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
  // 75 件の examples/*.px.json 描画結果を「0 バイト決定性テスト」と「基準画像比較テスト」で共有し、
  // 3 重描画を避けつつ独立した別 OS ワーカー群（detA / detB）によるプロセス間決定性を並列検証する。
  // 全 75 件の完了が確定したパスのみ公開し、途中失敗した不完全ディレクトリが再利用されないようにする。
  const cleanupDirs: string[] = [];
  let pass1Promise: Promise<string> | null = null;
  let pass2Promise: Promise<string> | null = null;
  let sharedFiles: string[] | null = null;

  function runExamplePass(files: readonly string[], prefix: string, poolGroup: "detA" | "detB"): Promise<string> {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    cleanupDirs.push(dir);
    const concurrency = defaultTestConcurrency(2);
    return mapWithConcurrency(files, concurrency, async (file) => {
      const name = file.slice(0, -".px.json".length);
      await runCliAsync(["render", join(EXAMPLES_DIR, file), "--out", join(dir, name)], { poolGroup });
    }).then(() => dir);
  }

  async function ensureExamplePass(passes: 1 | 2): Promise<{ files: string[]; dir1: string; dir2: string | null }> {
    const files = sharedFiles ?? readdirSync(EXAMPLES_DIR).filter((f) => f.endsWith(".px.json")).sort();
    sharedFiles = files;

    if (!pass1Promise) {
      const p1 = runExamplePass(files, "pxgraph-det1-", "detA");
      pass1Promise = p1;
      p1.catch(() => {
        if (pass1Promise === p1) pass1Promise = null;
      });
    }
    if (passes === 2 && !pass2Promise) {
      const p2 = runExamplePass(files, "pxgraph-det2-", "detB");
      pass2Promise = p2;
      p2.catch(() => {
        if (pass2Promise === p2) pass2Promise = null;
      });
    }

    if (passes === 2) {
      const [dir1, dir2] = await allSettledOrThrow([pass1Promise, pass2Promise!]);
      return { files, dir1, dir2 };
    }
    const dir1 = await pass1Promise;
    return { files, dir1, dir2: null };
  }

  afterAll(() => {
    shutdownCliWorkers("detA");
    shutdownCliWorkers("detB");
    for (const d of cleanupDirs) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("lists all Phase 0 nodes and details", async () => {
    // スタンドアロン CLI バイナリ（node dist/pxgraph.js）の直接起動スモークも兼ねる
    const [list, detail] = await Promise.all([
      runCliSubprocess(["nodes"]),
      runCliSubprocess(["nodes", "draw.ellipse", "pixel.shade"]),
    ]);
    expect(list).toContain("draw.ellipse");
    expect(list).toContain("pixel.shade");
    expect(list).toContain("pixel.outline");
    expect(list).toContain("pixel.patch");
    expect(list).toContain("pattern.brick");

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

  it("supports new, info, set (minimal diff CST), diff, gif, and sequence outputs", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p1-"));
    try {
      const gemOrig = readFileSync(join(EXAMPLES_DIR, "gem.px.json"), "utf8");
      const patched = patchJsonPath(gemOrig, ["params", "gemColor", "value"], "#38b764");
      const restored = patchJsonPath(patched, ["params", "gemColor", "value"], "#e43b44");
      expect(restored).toBe(gemOrig);

      const copyGem = join(tmp, "gem-copy.px.json");
      writeFileSync(copyGem, gemOrig, "utf8");
      const diffOut = join(tmp, "diff-out");
      const s1 = join(tmp, "swing1");
      const s2 = join(tmp, "swing2");

      // 独立した CLI 検証群を並列実行（失敗時も兄弟完了を待ってから tmp を削除）
      const [infoRaw, mermaidOut, diffLog] = await allSettledOrThrow([
        runCliAsync(["info", join(EXAMPLES_DIR, "recipe-slime.px.json"), "--json"]),
        runCliAsync(["info", join(EXAMPLES_DIR, "gem.px.json"), "--mermaid"]),
        runCliAsync(["diff", join(EXAMPLES_DIR, "gem.px.json"), "--set", "gemColor=#38b764", "--out", diffOut]),
        // new templates (item / char / tile)
        ...(["item", "char", "tile"] as const).map(async (tpl) => {
          const f = join(tmp, `tpl-${tpl}.px.json`);
          await runCliAsync(["new", f, "--template", tpl]);
          const [valOut] = await allSettledOrThrow([
            runCliAsync(["validate", f]),
            runCliAsync(["render", f, "--out", join(tmp, `out-${tpl}`)]),
          ]);
          expect(valOut).toContain("OK:");
        }),
        // new --image sprite template
        (async () => {
          const spriteGraph = join(tmp, "tpl-sprite.px.json");
          await runCliAsync(["new", spriteGraph, "--image", join(EXAMPLES_DIR, "assets/gem.png")]);
          const [valOut] = await allSettledOrThrow([
            runCliAsync(["validate", spriteGraph]),
            runCliAsync(["render", spriteGraph, "--out", join(tmp, "out-sprite")]),
          ]);
          expect(valOut).toContain("OK:");
        })(),
        // set minimal-diff CST
        (async () => {
          await runCliAsync(["set", copyGem, "gemColor=#38b764", "canvas.frames=2"]);
          expect(readFileSync(copyGem, "utf8")).toContain('"#38b764"');
          expect(await runCliAsync(["validate", copyGem])).toContain("2F");
        })(),
        // GIF & sequence deterministic output（別ワーカー群でプロセス間決定性を検証）
        runCliAsync(["render", join(EXAMPLES_DIR, "swing-sword.px.json"), "--out", s1], { poolGroup: "detA" }),
        runCliAsync(["render", join(EXAMPLES_DIR, "swing-sword.px.json"), "--out", s2], { poolGroup: "detB" }),
      ] as const);

      const infoJson = JSON.parse(infoRaw) as { nodeCount: number; vars: string[] };
      expect(infoJson.nodeCount).toBeGreaterThan(5);
      expect(infoJson.vars).toContain("lift");
      expect(mermaidOut).toContain("flowchart LR");

      expect(diffLog).toContain("差分画素:");
      expect(existsSync(join(diffOut, "diff.contact.png"))).toBe(true);
      expect(existsSync(join(diffOut, "diff.json"))).toBe(true);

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

  it("renders all examples/*.px.json deterministically (byte-identical across runs) and supports --node / --set", async () => {
    const { files, dir1, dir2 } = await ensureExamplePass(2);
    for (const file of files) {
      const name = file.slice(0, -".px.json".length);
      const o1 = join(dir1, name);
      const o2 = join(dir2!, name);
      for (const fname of [`${name}.sheet.png`, `${name}.sheet.json`, `${name}.contact.png`, `${name}.contact.light.png`, `${name}.stats.json`]) {
        const b1 = readFileSync(join(o1, fname));
        const b2 = readFileSync(join(o2, fname));
        expect(b1.equals(b2), `${file} -> ${fname} must be byte-identical`).toBe(true);
      }
    }

    const gemPath = join(EXAMPLES_DIR, "gem.px.json");
    await Promise.all([
      runCliAsync(["render", gemPath, "--node", "shaded", "--out", dir1]),
      runCliAsync(["render", gemPath, "--set", "gemColor=#38b764", "--out", dir1]),
    ]);
    expect(existsSync(join(dir1, "gem.node.shaded.contact.png"))).toBe(true);
    expect(existsSync(join(dir1, "gem.set.contact.png"))).toBe(true);
  }, 120_000);

  it("supports Phase 3 CLI commands and deterministic multi-clip, variant, sweep, and normal map outputs", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "pxgraph-p3-"));
    try {
      const knight = join(EXAMPLES_DIR, "knight-clips.px.json");
      const outA = join(tmp, "clips-a");
      const outB = join(tmp, "clips-b");
      const varOut = join(tmp, "variants");
      const sweepOut = join(tmp, "sweep");
      const gemCopy = join(tmp, "gem.px.json");
      writeFileSync(gemCopy, readFileSync(join(EXAMPLES_DIR, "gem.px.json"), "utf8"));
      const recolored = join(tmp, "gem-pico8.px.json");

      const [, , , , partList, scoreRaw, analyzeRaw, auditRaw] = await allSettledOrThrow([
        runCliAsync(["render", knight, "--all-clips", "--out", outA], { poolGroup: "detA" }),
        runCliAsync(["render", knight, "--all-clips", "--out", outB], { poolGroup: "detB" }),
        runCliAsync(["render", knight, "--all-variants", "--out", varOut]),
        runCliAsync(["render", join(EXAMPLES_DIR, "ui-panel.px.json"), "--sweep", "borderPx=2,3,4", "--out", sweepOut]),
        runCliAsync(["part", "list"]),
        runCliAsync(["score", knight, "--json"]),
        runCliAsync(["analyze", join(EXAMPLES_DIR, "assets/gem.png"), "--json"]),
        runCliAsync(["audit", EXAMPLES_DIR, "--json"]),
        (async () => {
          await runCliAsync(["part", "import", gemCopy, "blingSparkle"]);
          expect(readFileSync(gemCopy, "utf8")).toContain('"blingSparkle"');
          const [, fixOut] = await allSettledOrThrow([
            runCliAsync(["recolor", gemCopy, "--palette", "pico8", "--out", recolored]).then(async () => {
              expect(await runCliAsync(["validate", recolored])).toContain("OK:");
            }),
            runCliAsync(["fix", gemCopy]),
          ]);
          expect(fixOut).toContain("修正不要");
        })(),
      ] as const);

      for (const fname of ["knight-clips.clips.sheet.png", "knight-clips.clips.normal.png", "knight-clips.clips.sheet.json", "knight-clips.clips.contact.png"]) {
        expect(readFileSync(join(outA, fname)).equals(readFileSync(join(outB, fname))), `deterministic ${fname}`).toBe(true);
      }
      expect(existsSync(join(varOut, "knight-clips.variants.contact.png"))).toBe(true);
      expect(existsSync(join(varOut, "variants/paladin/knight-clips_paladin.normal.png"))).toBe(true);
      expect(existsSync(join(sweepOut, "ui-panel.sweep.contact.png"))).toBe(true);
      expect(partList).toContain("part.blingSparkle");

      const scoreJson = JSON.parse(scoreRaw) as { total: number; grade: string };
      expect(scoreJson.total).toBeGreaterThanOrEqual(95);
      expect(scoreJson.grade).toBe("S");

      const analyzeJson = JSON.parse(analyzeRaw) as { width: number; uniqueColors: number };
      expect(analyzeJson.width).toBe(16);
      expect(analyzeJson.uniqueColors).toBeGreaterThanOrEqual(4);

      const auditJson = JSON.parse(auditRaw) as { count: number; totalErrors: number };
      expect(auditJson.count).toBeGreaterThanOrEqual(19);
      expect(auditJson.totalErrors).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("matches baseline images for all examples/*.px.json (or updates with UPDATE_EXPECTED=1)", async () => {
    const { files, dir1 } = await ensureExamplePass(1);
    expect(files.length).toBeGreaterThan(0);

    // 全件の出力 PNG を先に読み揃えてから UPDATE_EXPECTED 書き込みまたは比較を行い、部分更新を防止する
    const rendered = files.map((file) => {
      const name = file.slice(0, -".px.json".length);
      return {
        file,
        actual: readFileSync(join(dir1, name, `${name}.sheet.png`)),
        expectedPath: join(EXPECTED_DIR, `${name}.sheet.png`),
      };
    });

    if (process.env.UPDATE_EXPECTED === "1") {
      mkdirSync(EXPECTED_DIR, { recursive: true });
      for (const { actual, expectedPath } of rendered) {
        writeFileSync(expectedPath, actual);
      }
      return;
    }

    for (const { file, actual, expectedPath } of rendered) {
      expect(existsSync(expectedPath), `missing baseline ${expectedPath}`).toBe(true);
      const expected = readFileSync(expectedPath);
      expect(actual.equals(expected), `${file} rendered PNG differs from expected baseline`).toBe(true);
    }
  }, 90_000);
});
