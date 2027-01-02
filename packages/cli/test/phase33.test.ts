import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cmdBuild } from "../src/build";
import { handleMcpRequest } from "../src/mcp";
import { decodePng } from "../src/png";
import { cmdRpgMakerTiles } from "../src/features/rpgmaker/tiles";
import {
  cmdRpgMakerBalloon,
  cmdRpgMakerBattleback,
  cmdRpgMakerEnemies,
  cmdRpgMakerStates,
  cmdRpgMakerWeapons,
  collectBattlebackInputPaths,
} from "../src/features/rpgmaker/tier4";

const REPO_ROOT = resolve(__dirname, "../../..");
const EXAMPLES = join(REPO_ROOT, "examples");

const tmpDirs: string[] = [];
function makeTmpDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

describe("Phase 33 CLI & MCP: RPG Maker MZ Tier 4 + Tilesets.json non-destructive patch + MCP v4", () => {
  it("generates Tilesets.json flags, patches MZ project non-destructively, enforces --init-db, blocks --strict DB mutation & config self-overwrite", () => {
    const dir = makeTmpDir("pxgraph-p33-mzdb-");
    const mzProject = join(dir, "mz-game");
    const dataDir = join(mzProject, "data");
    const tilesetsImgDir = join(mzProject, "img/tilesets");
    mkdirSync(dataDir, { recursive: true });

    // Regression: empty data/ directory WITHOUT Tilesets.json MUST fail without --init-db
    const emptyProjCfg = join(dir, "empty-check.json");
    writeFileSync(
      emptyProjCfg,
      JSON.stringify({
        name: "Field",
        tileSize: 48,
        patchMzProject: mzProject,
        sheets: { A2: [{ file: join(EXAMPLES, "grass-autotile.px.json") }] },
      }),
      "utf8",
    );
    expect(cmdRpgMakerTiles(["--config", emptyProjCfg])).toBe(1);
    expect(existsSync(join(dataDir, "Tilesets.json"))).toBe(false);

    // Seed existing Tilesets.json with id=1 (Overworld) and id=2 (Dungeon with pre-existing A4)
    const oldFlags1 = new Array<number>(8192).fill(0);
    oldFlags1[0] = 16;
    oldFlags1[2048] = 0x060f;
    const oldFlags2 = new Array<number>(8192).fill(0);
    oldFlags2[0] = 16;
    oldFlags2[5888] = 0x0e0f;
    const seedText = JSON.stringify([
      null,
      { id: 1, flags: oldFlags1, mode: 0, name: "Overworld", note: "keep1", tilesetNames: ["W_A1", "", "", "", "", "", "", "", ""] },
      { id: 2, flags: oldFlags2, mode: 1, name: "Dungeon", note: "keep2", tilesetNames: ["", "", "", "Pre_A4", "", "", "", "", ""] },
    ]);
    writeFileSync(join(dataDir, "Tilesets.json"), seedText, "utf8");

    // Regression: --strict failure MUST NOT modify data/Tilesets.json
    expect(
      cmdRpgMakerTiles([
        "--sheet",
        "B",
        join(EXAMPLES, "slime.px.json"),
        "--name",
        "Dungeon",
        "--tileset-id",
        "2",
        "--strict",
        "--patch-mz-project",
        mzProject,
      ]),
    ).toBe(1);
    expect(readFileSync(join(dataDir, "Tilesets.json"), "utf8")).toBe(seedText);

    // Valid non-destructive patch (defaults outDir to <mzProject>/img/tilesets!)
    const cfgPath = join(dir, "tileset.json");
    writeFileSync(
      cfgPath,
      JSON.stringify({
        name: "Dungeon",
        tileSize: 48,
        tilesetId: 2,
        tilesetJson: true,
        patchMzProject: mzProject,
        sheets: {
          A2: [{ file: join(EXAMPLES, "grass-autotile.px.json"), flags: { passable: true, terrainTag: 2, bush: true } }],
          B: [{ file: join(EXAMPLES, "ancient-tree.px.json"), scale: 2, flags: { passable: false, topRowsStar: true } }],
        },
      }),
      "utf8",
    );
    expect(cmdRpgMakerTiles(["--config", cfgPath])).toBe(0);
    expect(existsSync(join(tilesetsImgDir, "Dungeon_A2.png"))).toBe(true);
    expect(existsSync(join(tilesetsImgDir, "Dungeon.tileset.json"))).toBe(true);

    const patched = JSON.parse(readFileSync(join(dataDir, "Tilesets.json"), "utf8")) as Array<{
      id: number;
      flags: number[];
      name: string;
      note: string;
      tilesetNames: string[];
    } | null>;
    expect(patched[1]!.flags[2048]).toBe(0x060f);
    expect(patched[2]!.note).toBe("keep2");
    expect(patched[2]!.tilesetNames[1]).toBe("Dungeon_A2");
    expect(patched[2]!.tilesetNames[3]).toBe("Pre_A4");
    expect(patched[2]!.tilesetNames[5]).toBe("Dungeon_B");
    expect(patched[2]!.flags[5888]).toBe(0x0e0f); // untouched A4 preserved
    expect(patched[2]!.flags[2816]).toBe(0x2640); // 0x0600 (land boat/ship block) | 0x0040 (bush) | (2 << 12)
    // Sidecar .tileset.json matches the merged DB entry!
    const sidecar = JSON.parse(readFileSync(join(tilesetsImgDir, "Dungeon.tileset.json"), "utf8")) as {
      tilesetNames: string[];
      note: string;
    };
    expect(sidecar.tilesetNames[3]).toBe("Pre_A4");
    expect(sidecar.note).toBe("keep2");

    // Regression: standalone config self-overwrite rejected
    const selfCfg = join(dir, "SelfName.tileset.json");
    writeFileSync(
      selfCfg,
      JSON.stringify({
        name: "SelfName",
        tilesetJson: true,
        sheets: { A2: [join(EXAMPLES, "grass-autotile.px.json")] },
      }),
      "utf8",
    );
    expect(cmdRpgMakerTiles(["--config", selfCfg, "--out", dir])).toBe(1);
  });

  it("runs all 5 Tier 4 CLI commands deterministically and enforces base self-overwrite, enemy collision, and broken scene guards", () => {
    const dirA = makeTmpDir("pxgraph-p33-t4a-");
    const dirB = makeTmpDir("pxgraph-p33-t4b-");

    for (const dir of [dirA, dirB]) {
      expect(
        cmdRpgMakerWeapons([join(EXAMPLES, "sword.px.json"), join(EXAMPLES, "runeblade.px.json"), "--out", join(dir, "weapons")]),
      ).toBe(0);
      expect(
        cmdRpgMakerStates([join(EXAMPLES, "campfire-vfx.px.json"), "--out", join(dir, "states")]),
      ).toBe(0);
      expect(
        cmdRpgMakerBalloon([join(EXAMPLES, "gem.px.json"), "--out", join(dir, "balloon")]),
      ).toBe(0);
      expect(
        cmdRpgMakerEnemies([
          join(EXAMPLES, "slime.px.json"),
          join(EXAMPLES, "wyvern-boss.px.json"),
          "--view",
          "sv",
          "--shadow",
          "--flip-x",
          "--out",
          join(dir, "enemies"),
        ]),
      ).toBe(0);
      expect(
        cmdRpgMakerBattleback([
          join(EXAMPLES, "scenes/aurora-sky-sanctum.scene.px.json"),
          "--layer",
          "2",
          "--preset",
          "twilight",
          "--name",
          "AuroraSky",
          "--out",
          join(dir, "battlebacks2"),
        ]),
      ).toBe(0);
    }

    for (const [rel, w, h] of [
      ["weapons/Weapons1.png", 576, 384],
      ["states/States.png", 768, 960],
      ["balloon/Balloon.png", 384, 720],
      ["battlebacks2/AuroraSky.png", 1000, 740],
    ] as const) {
      const bufA = readFileSync(join(dirA, rel));
      const bufB = readFileSync(join(dirB, rel));
      expect(bufA.equals(bufB)).toBe(true);
      const dec = decodePng(bufA);
      expect(dec.width).toBe(w);
      expect(dec.height).toBe(h);
    }

    // Regression: States/Balloon --base pointing to output file MUST be rejected
    expect(
      cmdRpgMakerBalloon([
        join(EXAMPLES, "gem.px.json"),
        "--base",
        join(dirA, "balloon/Balloon.png"),
        "--out",
        join(dirA, "balloon"),
      ]),
    ).toBe(1);

    // Regression: Battleback with broken scene asset MUST fail (not silently emit empty PNG)
    const brokenScene = join(dirA, "broken.scene.px.json");
    writeFileSync(
      brokenScene,
      JSON.stringify({
        version: 1,
        canvas: { size: [128, 96], frames: 1, fps: 8 },
        parallax: { graph: "does-not-exist.px.json" },
      }),
      "utf8",
    );
    expect(cmdRpgMakerBattleback([brokenScene, "--out", join(dirA, "broken-bb")])).toBe(1);

    // Regression: collectBattlebackInputPaths collects referenced scene sub-graphs for --watch
    const sceneInputs = collectBattlebackInputPaths(join(EXAMPLES, "scenes/aurora-sky-sanctum.scene.px.json"));
    expect(sceneInputs.length).toBeGreaterThan(2);
    expect(sceneInputs.some((p) => p.endsWith(".px.json") && !p.endsWith(".scene.px.json"))).toBe(true);
  });

  it("executes all Tier 4 targets via pxgraph build with manifest/codegen and catches cross-target DB, Weapons2, and Enemy collisions", async () => {
    const dir = makeTmpDir("pxgraph-p33-build-");
    const mzProj = join(dir, "mzproj");
    mkdirSync(join(mzProj, "data"), { recursive: true });
    const cfgPath = join(dir, "pxgraph.config.json");

    writeFileSync(
      cfgPath,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "tiles",
            kind: "rpgmaker-tileset",
            atlas: "Field",
            out: join(mzProj, "img/tilesets"),
            tilesetId: 1,
            patchMzProject: mzProj,
            initMzDb: true,
            sheets: { A2: [{ file: join(EXAMPLES, "grass-autotile.px.json"), flags: { passable: true, terrainTag: 1 } }] },
          },
          {
            name: "weapons",
            kind: "rpgmaker-weapons",
            out: join(mzProj, "img/system"),
            manifest: "weapons.manifest.json",
            codegen: "ts",
            codegenOut: "weapons.catalog.ts",
            entries: [join(EXAMPLES, "sword.px.json")],
          },
          {
            name: "states",
            kind: "rpgmaker-states",
            out: join(mzProj, "img/system"),
            entries: [join(EXAMPLES, "campfire-vfx.px.json")],
          },
          {
            name: "balloon",
            kind: "rpgmaker-balloon",
            out: join(mzProj, "img/system"),
            entries: [join(EXAMPLES, "gem.px.json")],
          },
          {
            name: "enemies",
            kind: "rpgmaker-enemies",
            view: "front",
            out: join(mzProj, "img/enemies"),
            manifest: "enemies.manifest.json",
            entries: [join(EXAMPLES, "slime.px.json")],
          },
          {
            name: "bb1",
            kind: "rpgmaker-battleback",
            atlas: "BrickFloor",
            layer: 1,
            fit: "tile",
            file: join(EXAMPLES, "brick-wall.px.json"),
            out: join(mzProj, "img/battlebacks1"),
          },
        ],
      }),
      "utf8",
    );

    expect(await cmdBuild([cfgPath])).toBe(0);
    expect(existsSync(join(mzProj, "data/Tilesets.json"))).toBe(true);
    expect(existsSync(join(mzProj, "img/system/Weapons1.png"))).toBe(true);
    expect(existsSync(join(mzProj, "img/system/weapons.manifest.json"))).toBe(true);
    expect(existsSync(join(mzProj, "img/system/weapons.catalog.ts"))).toBe(true);
    expect(existsSync(join(mzProj, "img/enemies/enemies.manifest.json"))).toBe(true);
    expect(existsSync(join(mzProj, "img/battlebacks1/BrickFloor.png"))).toBe(true);

    // Regression Codex #1: manifest colliding with data/Tilesets.json MUST be rejected
    const dbCollisionCfg = join(dir, "db-collision.json");
    writeFileSync(
      dbCollisionCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "tiles",
            kind: "rpgmaker-tileset",
            atlas: "Field",
            out: join(mzProj, "img/tilesets"),
            patchMzProject: mzProj,
            manifest: "../../data/Tilesets.json",
            sheets: { A2: [join(EXAMPLES, "grass-autotile.px.json")] },
          },
        ],
      }),
      "utf8",
    );
    expect(await cmdBuild([dbCollisionCfg])).toBe(1);

    // Regression Codex #9: Weapons page 2 colliding with battleback Weapons2.png MUST be rejected
    const w2CollisionCfg = join(dir, "w2-collision.json");
    writeFileSync(
      w2CollisionCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "weapons",
            kind: "rpgmaker-weapons",
            out: join(dir, "clash"),
            entries: [{ file: join(EXAMPLES, "sword.px.json"), slot: 12 }],
          },
          {
            name: "bb",
            kind: "rpgmaker-battleback",
            atlas: "Weapons2",
            out: join(dir, "clash"),
            file: join(EXAMPLES, "brick-wall.px.json"),
          },
        ],
      }),
      "utf8",
    );
    expect(await cmdBuild([w2CollisionCfg])).toBe(1);

    // Regression Gemini #5: two enemy targets colliding on slime.png MUST be rejected
    const enemyCollisionCfg = join(dir, "enemy-collision.json");
    writeFileSync(
      enemyCollisionCfg,
      JSON.stringify({
        version: 1,
        targets: [
          { name: "e1", kind: "rpgmaker-enemies", atlas: "Mobs1", out: join(dir, "eclash"), entries: [join(EXAMPLES, "slime.px.json")] },
          { name: "e2", kind: "rpgmaker-enemies", atlas: "Mobs2", out: join(dir, "eclash"), entries: [join(EXAMPLES, "slime.px.json")] },
        ],
      }),
      "utf8",
    );
    expect(await cmdBuild([enemyCollisionCfg])).toBe(1);
  });

  it("exposes all 27 tools in MCP v4, invokes all 7 RPG Maker tools with inline PNGs, and strictly rejects invalid arguments", () => {
    const listResp = handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const tools = ((listResp?.result as { tools: Array<{ name: string }> }).tools).map((t) => t.name);
    expect(tools.length).toBeGreaterThanOrEqual(27);

    const dir = makeTmpDir("pxgraph-p33-mcp-");
    const call = (tool: string, args: Record<string, unknown>) =>
      handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: tool, arguments: args } })?.result as {
        content: Array<{ type: string; mimeType?: string; text?: string }>;
        isError?: boolean;
      };

    // Exercise all 7 RPG Maker MCP tools
    const okCases: Array<[string, Record<string, unknown>]> = [
      ["px_rpgmaker_tiles", { name: "Field", outDir: join(dir, "tiles"), sheets: { A2: [join(EXAMPLES, "grass-autotile.px.json")] } }],
      ["px_rpgmaker_chars", { name: "Party", outDir: join(dir, "chars"), entries: [join(EXAMPLES, "hero-4dir.px.json")] }],
      ["px_rpgmaker_icons", { name: "IconSet", outDir: join(dir, "icons"), entries: [join(EXAMPLES, "sword.px.json")] }],
      ["px_rpgmaker_faces", { name: "Faces", outDir: join(dir, "faces"), entries: [join(EXAMPLES, "rpg-portrait-heroine.px.json")] }],
      ["px_rpgmaker_window", { theme: "classic", outDir: join(dir, "win") }],
      ["px_rpgmaker_sv_actor", { file: join(EXAMPLES, "rpg-sv-hero.px.json"), outDir: join(dir, "sv") }],
      ["px_rpgmaker_tier4", { kind: "weapons", entries: [join(EXAMPLES, "sword.px.json")], outDir: join(dir, "w") }],
      ["px_rpgmaker_tier4", { kind: "enemies", view: "sv", shadow: true, entries: [join(EXAMPLES, "slime.px.json")], outDir: join(dir, "e") }],
      ["px_rpgmaker_tier4", { kind: "battleback", layer: 1, fit: "tile", file: join(EXAMPLES, "brick-wall.px.json"), outDir: join(dir, "bb") }],
    ];
    for (const [tool, toolArgs] of okCases) {
      const res = call(tool, toolArgs);
      expect(res.isError, `${tool} failed: ${res.content[0]?.text}`).not.toBe(true);
      expect(res.content.some((c) => c.type === "image" && c.mimeType === "image/png"), `${tool} missing PNG`).toBe(true);
    }

    // Negative MCP validation regressions (Codex #4 & #30, Claude H6, Gemini #10)
    const badCases: Array<[string, Record<string, unknown>]> = [
      ["px_rpgmaker_tiles", { outDir: join(dir, "bad"), tilesetId: "2", sheets: { A2: [join(EXAMPLES, "grass-autotile.px.json")] } }],
      ["px_rpgmaker_tiles", { outDir: join(dir, "bad"), tileSize: 40, sheets: { A2: [join(EXAMPLES, "grass-autotile.px.json")] } }],
      ["px_rpgmaker_window", { outDir: join(dir, "bad"), pixelScale: -1 }],
      ["px_rpgmaker_window", { outDir: join(dir, "bad"), theme: "nonexistent" }],
      ["px_rpgmaker_tier4", { kind: "weapons", outDir: join(dir, "bad"), scale: "bad", entries: [join(EXAMPLES, "sword.px.json")] }],
      ["px_rpgmaker_tier4", { kind: "enemies", outDir: join(dir, "bad"), view: "side", entries: [join(EXAMPLES, "slime.px.json")] }],
      ["px_rpgmaker_tier4", { kind: "balloon", outDir: join(dir, "bad"), cellSize: -1, entries: [join(EXAMPLES, "gem.px.json")] }],
      ["px_rpgmaker_chars", { outDir: join(dir, "bad"), object: false, objectAnimation: "step4", entries: [join(EXAMPLES, "rpg-chest-object.px.json")] }],
    ];
    for (const [tool, toolArgs] of badCases) {
      const res = call(tool, toolArgs);
      expect(res.isError, `${tool} should reject ${JSON.stringify(toolArgs)}`).toBe(true);
      expect(res.content[0]?.text).toContain("ERROR [E_CLI]");
    }
  });
});
