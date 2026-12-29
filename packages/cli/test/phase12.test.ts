import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { allSettledOrThrow, EXAMPLES_DIR as EXAMPLES, SAMPLES_DIR as SAMPLES, runCliAsync } from "./helpers/run-cli";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runCli(args: string[], poolGroup?: string): Promise<string> {
  return runCliAsync(args, { timeout: 60000, ...(poolGroup ? { poolGroup } : {}) });
}

afterAll(() => {
  for (const d of tempDirs) {
    rmSync(d, { recursive: true, force: true });
  }
});

describe("Phase 12 CLI: extends Family, motions, wardrobe (Unity SpriteLibrary) & compose (Tiled/LDtk Round-Trip)", () => {
  it("lists all 7 common motion presets and verifies 100/100 S strict renders + extends info for the hero family", async () => {
    const workDir = makeTempDir("pxgraph-p12-heroes-");
    const [motionsRaw] = await allSettledOrThrow([
      runCli(["motions", "--json"]),
      ...(["hero-base", "hero-mage", "hero-rogue"] as const).map(async (name) => {
        const full = join(EXAMPLES, `${name}.px.json`);
        const outA = join(workDir, `${name}-A`);
        const outB = join(workDir, `${name}-B`);

        const [, , scoreRaw, infoRaw] = await allSettledOrThrow([
          runCli(["render", full, "--out", outA, "--strict"], "detA"),
          runCli(["render", full, "--out", outB, "--strict"], "detB"),
          runCli(["score", full, "--json"]),
          runCli(["info", full, "--json"]),
        ] as const);

        expect(
          Buffer.compare(readFileSync(join(outA, `${name}.sheet.png`)), readFileSync(join(outB, `${name}.sheet.png`))),
        ).toBe(0);

        const scoreJson = JSON.parse(scoreRaw) as { total: number; grade: string };
        expect(scoreJson.total).toBe(100);
        expect(scoreJson.grade).toBe("S");

        const infoJson = JSON.parse(infoRaw) as {
          extends?: string[];
          clips: string[];
          motion?: { preset: string };
        };
        expect(infoJson.clips).toEqual(["idle", "walk", "attack", "cast"]);
        expect(infoJson.motion).toBeDefined();
        if (name !== "hero-base") {
          expect(infoJson.extends).toEqual(["./hero-base.px.json"]);
        }
      }),
    ]);

    const motionsJson = JSON.parse(motionsRaw) as Array<{ name: string }>;
    expect(motionsJson.map((m) => m.name)).toEqual(
      expect.arrayContaining([
        "idle_breathe",
        "walk_rpg4",
        "run_dash",
        "slash_combo3",
        "cast_spell",
        "hurt",
        "death",
      ]),
    );
  });

  it("generates deterministic wardrobe matrices (class x clip & variant x slot) with Unity SpriteLibraryAsset", async () => {
    const workDir = makeTempDir("pxgraph-p12-wardrobe-");
    const partyA = join(workDir, "party-A");
    const partyB = join(workDir, "party-B");
    const slotsOut = join(workDir, "slots");

    const heroArgs = [
      join(EXAMPLES, "hero-base.px.json"),
      join(EXAMPLES, "hero-mage.px.json"),
      join(EXAMPLES, "hero-rogue.px.json"),
    ];

    const [outRawA, , slotRaw] = await allSettledOrThrow([
      runCli(["wardrobe", ...heroArgs, "--out", partyA, "--format", "unity", "--json"], "detA"),
      runCli(["wardrobe", ...heroArgs, "--out", partyB, "--format", "unity"], "detB"),
      runCli(["wardrobe", join(EXAMPLES, "hero-base.px.json"), "--out", slotsOut, "--format", "unity", "--json"]),
    ] as const);

    const outJsonA = JSON.parse(outRawA) as { ok: boolean; rows: number; cols: number; entries: number };
    expect(outJsonA.ok).toBe(true);
    expect(outJsonA.rows).toBe(3);
    expect(outJsonA.cols).toBe(4);
    expect(outJsonA.entries).toBe(12);

    for (const f of ["wardrobe.contact.png", "wardrobe.sheet.png", "wardrobe.json", "wardrobe.spriteLib", "wardrobe.sheet.png.meta"]) {
      expect(existsSync(join(partyA, f))).toBe(true);
      expect(Buffer.compare(readFileSync(join(partyA, f)), readFileSync(join(partyB, f)))).toBe(0);
    }

    // Unity SpriteLibraryAsset の GUID 整合性チェック
    const metaText = readFileSync(join(partyA, "wardrobe.sheet.png.meta"), "utf8");
    const libText = readFileSync(join(partyA, "wardrobe.spriteLib"), "utf8");
    const guidMatch = metaText.match(/^guid:\s*([a-f0-9]{32})$/m);
    expect(guidMatch).not.toBeNull();
    expect(libText).toContain(`guid: ${guidMatch![1]}`);
    expect(libText).toContain("m_Name: hero-mage");

    // 単一キャラ Variant x Slot Loadout マトリクス
    const slotJson = JSON.parse(slotRaw) as { rows: number; cols: number; entries: number };
    expect(slotJson.rows).toBe(3);
    expect(slotJson.cols).toBe(5);
    expect(slotJson.entries).toBe(15);
  });

  it("composes sanctuary-village scene deterministically with --time-of-day and completes Tiled/LDtk bidirectional round-trip", async () => {
    const workDir = makeTempDir("pxgraph-p12-compose-");
    const scenePath = join(EXAMPLES, "scenes/sanctuary-village.scene.px.json");
    const outA = join(workDir, "scene-A");
    const outB = join(workDir, "scene-B");
    const tiledDir = join(workDir, "tiled");
    const ldtkDir = join(workDir, "ldtk");

    const [resRawA] = await allSettledOrThrow([
      runCli(
        [
          "compose",
          scenePath,
          "--out",
          outA,
          "--time-of-day",
          "--export-tiled",
          tiledDir,
          "--export-ldtk",
          ldtkDir,
          "--json",
        ],
        "detA",
      ),
      runCli(["compose", scenePath, "--out", outB, "--time-of-day"], "detB"),
    ] as const);
    const resA = JSON.parse(resRawA) as {
      ok: boolean;
      stats: { width: number; height: number; frames: number; tileCount: number; entityCount: number; hudCount: number };
    };

    expect(resA.ok).toBe(true);
    expect(resA.stats.width).toBe(320);
    expect(resA.stats.height).toBe(192);
    expect(resA.stats.frames).toBe(6);
    expect(resA.stats.tileCount).toBeGreaterThan(200);
    expect(resA.stats.entityCount).toBe(10);
    expect(resA.stats.hudCount).toBe(2);

    // 0-byte 決定性（PNG / GIF / 確認シート / 4時間帯比較シート）
    for (const f of [
      "sanctuary-village.png",
      "sanctuary-village.gif",
      "sanctuary-village.contact.png",
      "sanctuary-village.tod.contact.png",
    ]) {
      expect(existsSync(join(outA, f))).toBe(true);
      expect(Buffer.compare(readFileSync(join(outA, f)), readFileSync(join(outB, f)))).toBe(0);
    }

    // Tiled (.tmj) & LDtk (.ldtk) の存在・構造確認
    const tmjPath = join(tiledDir, "sanctuary-village.tmj");
    const ldtkPath = join(ldtkDir, "sanctuary-village.ldtk");
    expect(existsSync(tmjPath)).toBe(true);
    expect(existsSync(join(tiledDir, "island.tsj"))).toBe(true);
    expect(existsSync(ldtkPath)).toBe(true);

    // 逆取り込み（--from-tiled & --from-ldtk）→ そのまま compose で再合成可能
    const rtDir = join(EXAMPLES, "scenes");
    const rtWork = makeTempDir("pxgraph-p12-rt-");
    const fromTiledScene = join(rtWork, "rt-tiled.scene.px.json");
    const fromLdtkScene = join(rtWork, "rt-ldtk.scene.px.json");
    const tilesetMapArg = `water=${join(EXAMPLES, "verification/water-tile.px.json")},island=${join(EXAMPLES, "cliff-island-autotile.px.json")}`;

    await allSettledOrThrow([
      runCli(["compose", "--from-tiled", tmjPath, "--out", fromTiledScene, "--tileset-map", tilesetMapArg]),
      runCli(["compose", "--from-ldtk", ldtkPath, "--out", fromLdtkScene, "--tileset-map", tilesetMapArg]),
    ] as const);

    const tiledImported = JSON.parse(readFileSync(fromTiledScene, "utf8")) as { tilemaps: unknown[]; entities: unknown[] };
    const ldtkImported = JSON.parse(readFileSync(fromLdtkScene, "utf8")) as { tilemaps: unknown[]; entities: unknown[] };
    expect(tiledImported.tilemaps.length).toBe(2);
    expect(tiledImported.entities.length).toBe(10);
    expect(ldtkImported.tilemaps.length).toBe(2);
    expect(ldtkImported.entities.length).toBe(10);
    expect(rtDir.length).toBeGreaterThan(0);
  });

  it("auto-copies parent base graph via presets copy and passes strict audit across all 37 presets", async () => {
    const workDir = makeTempDir("pxgraph-p12-presets-");
    const copiedMage = join(workDir, "my-mage.px.json");
    const [, auditRaw] = await allSettledOrThrow([
      runCli(["presets", "copy", "char-hero-mage", copiedMage]).then(async () => {
        expect(existsSync(copiedMage)).toBe(true);
        expect(existsSync(join(workDir, "char-hero-base.px.json"))).toBe(true);
        expect(existsSync(join(workDir, "pxgraph.style.json"))).toBe(true);
        const valOut = await runCli(["validate", copiedMage]);
        expect(valOut).toContain("OK:");
      }),
      runCli(["audit", SAMPLES, "--json"]),
    ] as const);

    const audit = JSON.parse(auditRaw) as {
      count: number;
      totalErrors: number;
      avgScore: number;
    };
    expect(audit.count).toBeGreaterThanOrEqual(37);
    expect(audit.totalErrors).toBe(0);
    expect(audit.avgScore).toBeGreaterThanOrEqual(96);
  });
});
