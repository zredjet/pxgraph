import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cmdBuild } from "../src/build";
import { decodePng } from "../src/png";
import { cmdRpgMakerTiles } from "../src/features/rpgmaker/tiles";
import { cmdRpgMakerChars } from "../src/features/rpgmaker/sheets";
import { cmdRpgMakerSvActor } from "../src/features/rpgmaker/tier3";
import { cmdRpgMakerBattleback, cmdRpgMakerEnemies, cmdRpgMakerWeapons } from "../src/features/rpgmaker/tier4";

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
    rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

function countOpaque(rgba: Uint8Array): number {
  let c = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i]! > 0) c++;
  }
  return c;
}

describe("Phase 37: RPG Maker MZ 4ch HD-2D Sidecar Export (--hd2d-channels)", () => {
  it("emits synchronized deterministic .normal/.emissive/.specular.png for rpgmaker-tiles", () => {
    const dir = makeTmpDir("pxgraph-p37-tiles-");
    const outA = join(dir, "runA");
    const outB = join(dir, "runB");

    expect(
      cmdRpgMakerTiles([
        "--sheet",
        "A3",
        join(EXAMPLES, "rpg-dungeon-wall.px.json"),
        "--name",
        "HD2D_Test",
        "--out",
        outA,
        "--hd2d-channels",
      ]),
    ).toBe(0);

    expect(
      cmdRpgMakerTiles([
        "--sheet",
        "A3",
        join(EXAMPLES, "rpg-dungeon-wall.px.json"),
        "--name",
        "HD2D_Test",
        "--out",
        outB,
        "--hd2d-channels",
      ]),
    ).toBe(0);

    for (const suffix of [".png", ".normal.png", ".emissive.png", ".specular.png"]) {
      const a = readFileSync(join(outA, `HD2D_Test_A3${suffix}`));
      const b = readFileSync(join(outB, `HD2D_Test_A3${suffix}`));
      expect(a.equals(b)).toBe(true);
    }

    const alb = decodePng(readFileSync(join(outA, "HD2D_Test_A3.png")));
    const nor = decodePng(readFileSync(join(outA, "HD2D_Test_A3.normal.png")));
    const spc = decodePng(readFileSync(join(outA, "HD2D_Test_A3.specular.png")));
    expect([nor.width, nor.height]).toEqual([alb.width, alb.height]);
    expect([spc.width, spc.height]).toEqual([alb.width, alb.height]);
    expect(countOpaque(nor.rgba)).toBeGreaterThan(0);
    // Tangent normal should contain non-flat bevels (not only 128,128,255)
    let variedNormals = 0;
    for (let i = 0; i < nor.rgba.length; i += 4) {
      if (nor.rgba[i + 3]! > 0 && (Math.abs(nor.rgba[i]! - 128) > 8 || Math.abs(nor.rgba[i + 1]! - 128) > 8)) {
        variedNormals++;
      }
    }
    expect(variedNormals).toBeGreaterThan(100);
  });

  it("emits 4ch sidecars for rpgmaker-chars (preserving ! prefix) and rpgmaker-sv-actor", () => {
    const dir = makeTmpDir("pxgraph-p37-chars-");
    const charsDir = join(dir, "characters");
    const svDir = join(dir, "sv_actors");

    expect(
      cmdRpgMakerChars([
        join(EXAMPLES, "crystal-shrine.px.json"),
        "--object",
        "--name",
        "!HD2D_Crystal",
        "--out",
        charsDir,
        "--hd2d-channels",
      ]),
    ).toBe(0);

    expect(existsSync(join(charsDir, "!HD2D_Crystal.png"))).toBe(true);
    expect(existsSync(join(charsDir, "!HD2D_Crystal.normal.png"))).toBe(true);
    expect(existsSync(join(charsDir, "!HD2D_Crystal.emissive.png"))).toBe(true);
    expect(existsSync(join(charsDir, "!HD2D_Crystal.specular.png"))).toBe(true);
    const emi = decodePng(readFileSync(join(charsDir, "!HD2D_Crystal.emissive.png")));
    expect(countOpaque(emi.rgba)).toBeGreaterThan(0);

    expect(
      cmdRpgMakerSvActor([
        join(EXAMPLES, "rpg-sv-hero.px.json"),
        "--name",
        "HD2D_Hero",
        "--out",
        svDir,
        "--hd2d-channels",
      ]),
    ).toBe(0);

    const svAlb = decodePng(readFileSync(join(svDir, "HD2D_Hero.png")));
    const svNor = decodePng(readFileSync(join(svDir, "HD2D_Hero.normal.png")));
    expect([svNor.width, svNor.height]).toEqual([svAlb.width, svAlb.height]);
    expect(countOpaque(svNor.rgba)).toBeGreaterThan(0);
  });

  it("excludes enemy ground shadow from normal/specular and flips normal X when --flip-x is set", () => {
    const dir = makeTmpDir("pxgraph-p37-enemies-");
    const outNormal = join(dir, "no_flip");
    const outFlipped = join(dir, "flipped");

    expect(
      cmdRpgMakerEnemies([
        join(EXAMPLES, "ancient-golem.px.json"),
        "--view",
        "sv",
        "--scale",
        "2",
        "--shadow",
        "--out",
        outNormal,
        "--hd2d-channels",
      ]),
    ).toBe(0);

    expect(
      cmdRpgMakerEnemies([
        join(EXAMPLES, "ancient-golem.px.json"),
        "--view",
        "sv",
        "--scale",
        "2",
        "--shadow",
        "--flip-x",
        "--out",
        outFlipped,
        "--hd2d-channels",
      ]),
    ).toBe(0);

    const alb = decodePng(readFileSync(join(outNormal, "ancient-golem.png")));
    const nor = decodePng(readFileSync(join(outNormal, "ancient-golem.normal.png")));
    const norFlip = decodePng(readFileSync(join(outFlipped, "ancient-golem.normal.png")));
    const emi = decodePng(readFileSync(join(outNormal, "ancient-golem.emissive.png")));
    const spc = decodePng(readFileSync(join(outNormal, "ancient-golem.specular.png")));

    expect([nor.width, nor.height]).toEqual([alb.width, alb.height]);
    expect(countOpaque(emi.rgba)).toBeGreaterThan(0);
    // Ground shadow sits in bottom rows (alpha=128 in albedo, alpha=0 in normal/specular)
    let shadowPixelsChecked = 0;
    for (let y = alb.height - 8; y < alb.height - 2; y++) {
      for (let x = 0; x < alb.width; x++) {
        const p = (y * alb.width + x) * 4;
        if (alb.rgba[p + 3]! === 128) {
          shadowPixelsChecked++;
          expect(nor.rgba[p + 3]!).toBe(0);
          expect(spc.rgba[p + 3]!).toBe(0);
        }
      }
    }
    expect(shadowPixelsChecked).toBeGreaterThan(0);

    // Verify flipX inverted tangent normal X (r + rFlip == 255 for mirrored non-transparent pixels)
    let checkedMirror = 0;
    for (let y = 0; y < nor.height; y++) {
      for (let x = 0; x < nor.width; x++) {
        const p = (y * nor.width + x) * 4;
        const mf = (y * nor.width + (nor.width - 1 - x)) * 4;
        if (nor.rgba[p + 3]! === 255 && norFlip.rgba[mf + 3]! === 255) {
          expect(nor.rgba[p]! + norFlip.rgba[mf]!).toBe(255);
          expect(nor.rgba[p + 1]!).toBe(norFlip.rgba[mf + 1]!);
          expect(nor.rgba[p + 2]!).toBe(norFlip.rgba[mf + 2]!);
          checkedMirror++;
        }
      }
    }
    expect(checkedMirror).toBeGreaterThan(100);
  });

  it("emits 4ch sidecars for rpgmaker-weapons, rpgmaker-battleback (graph & scene), and pxgraph build with cache invalidation", async () => {
    const dir = makeTmpDir("pxgraph-p37-build-");
    const wOut = join(dir, "weapons");
    const bbOut = join(dir, "bb");

    expect(
      cmdRpgMakerWeapons([
        join(EXAMPLES, "sword.px.json"),
        "--out",
        wOut,
        "--hd2d-channels",
      ]),
    ).toBe(0);
    expect(existsSync(join(wOut, "Weapons1.normal.png"))).toBe(true);
    expect(existsSync(join(wOut, "Weapons1.specular.png"))).toBe(true);

    expect(
      cmdRpgMakerBattleback([
        join(EXAMPLES, "scenes", "aurora-sky-sanctum.scene.px.json"),
        "--layer",
        "2",
        "--name",
        "HD2D_Sanctum",
        "--out",
        bbOut,
        "--hd2d-channels",
      ]),
    ).toBe(0);
    const bbAlb = decodePng(readFileSync(join(bbOut, "HD2D_Sanctum.png")));
    const bbNor = decodePng(readFileSync(join(bbOut, "HD2D_Sanctum.normal.png")));
    const bbEmi = decodePng(readFileSync(join(bbOut, "HD2D_Sanctum.emissive.png")));
    expect([bbNor.width, bbNor.height]).toEqual([bbAlb.width, bbAlb.height]);
    expect(countOpaque(bbEmi.rgba)).toBeGreaterThan(0);

    // pxgraph build with hd2dChannels + SHA-256 incremental cache invalidation when sidecar is deleted
    const cfgPath = join(dir, "pxgraph.config.json");
    writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          version: 1,
          targets: [
            {
              name: "sv_enemy_hd2d",
              kind: "rpgmaker-enemies",
              view: "sv",
              out: "./out/sv_enemies",
              manifest: "sv_enemies.manifest.json",
              hd2dChannels: true,
              scale: 2,
              shadow: true,
              entries: [{ file: join(EXAMPLES, "ancient-golem.px.json"), name: "HD2D_Golem" }],
            },
          ],
        },
        null,
        2,
      ),
    );
    expect(await cmdBuild([cfgPath])).toBe(0);
    const norPath = join(dir, "out/sv_enemies/HD2D_Golem.normal.png");
    expect(existsSync(norPath)).toBe(true);
    // Regression (tri-review M3): warm-cache rebuild on pre-reserved rpgmaker-* target + manifest must succeed with 0 self-collisions!
    expect(await cmdBuild([cfgPath])).toBe(0);
    // Regression (tri-review M3): specialized rpgmaker-* manifest includes normalImage/emissiveImage/specularImage
    const svManifest = JSON.parse(readFileSync(join(dir, "out/sv_enemies/sv_enemies.manifest.json"), "utf8"));
    expect(svManifest.assets[0].normalImage).toBe("HD2D_Golem.normal.png");
    expect(svManifest.assets[0].emissiveImage).toBe("HD2D_Golem.emissive.png");
    expect(svManifest.assets[0].specularImage).toBe("HD2D_Golem.specular.png");
    // Delete sidecar -> next build must detect missing recorded output and regenerate it!
    rmSync(norPath);
    expect(existsSync(norPath)).toBe(false);
    expect(await cmdBuild([cfgPath])).toBe(0);
    expect(existsSync(norPath)).toBe(true);

    // Regression (tri-review): .enemies.json records hd2dChannels metadata
    const eMeta = JSON.parse(readFileSync(join(dir, "out/sv_enemies/sv_enemy_hd2d.enemies.json"), "utf8"));
    expect(eMeta.enemies[0].hd2dChannels).toEqual({
      normal: "HD2D_Golem.normal.png",
      emissive: "HD2D_Golem.emissive.png",
      specular: "HD2D_Golem.specular.png",
    });

    // Regression (tri-review): opaque non-shadow pixels emit opaque black [0,0,0,255] to occlude background crystals
    const gNor = decodePng(readFileSync(join(dir, "out/sv_enemies/HD2D_Golem.normal.png")));
    const gEmi = decodePng(readFileSync(join(dir, "out/sv_enemies/HD2D_Golem.emissive.png")));
    let blackOccluders = 0;
    let brightEmissives = 0;
    for (let i = 0; i < gNor.rgba.length; i += 4) {
      if (gNor.rgba[i + 3]! === 255) {
        expect(gEmi.rgba[i + 3]!).toBe(255);
        if (gEmi.rgba[i]! === 0 && gEmi.rgba[i + 1]! === 0 && gEmi.rgba[i + 2]! === 0) blackOccluders++;
        else brightEmissives++;
      }
    }
    expect(blackOccluders).toBeGreaterThan(100);
    expect(brightEmissives).toBeGreaterThan(10);

    // Regression (tri-review): unsupported kind rejects hd2dChannels: true cleanly
    const badCfg = join(dir, "bad.config.json");
    writeFileSync(
      badCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "bad_icons",
            kind: "rpgmaker-icons",
            out: "./out/icons",
            hd2dChannels: true,
            entries: [join(EXAMPLES, "sword.px.json")],
          },
        ],
      }),
    );
    expect(await cmdBuild([badCfg])).toBe(1);

    // Regression (tri-review M2): single-character export+rpgmaker emits 4ch sidecars, rejects non-character hd2dChannels, and guards cross-target collisions
    const singleCfg = join(dir, "single-char.config.json");
    writeFileSync(
      singleCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "single_boss",
            kind: "export",
            format: "rpgmaker",
            inputs: [join(EXAMPLES, "crystal-shrine.px.json")],
            out: "./out/single",
            scale: 2,
            hd2dChannels: true,
          },
        ],
      }),
    );
    expect(await cmdBuild([singleCfg])).toBe(0);
    expect(existsSync(join(dir, "out/single/$crystal-shrine.png"))).toBe(true);
    expect(existsSync(join(dir, "out/single/$crystal-shrine.normal.png"))).toBe(true);
    expect(existsSync(join(dir, "out/single/$crystal-shrine.emissive.png"))).toBe(true);
    expect(existsSync(join(dir, "out/single/$crystal-shrine.specular.png"))).toBe(true);

    // Non-character single-frame asset requesting hd2dChannels on export+rpgmaker must fail cleanly
    const nonCharCfg = join(dir, "nonchar-hd2d.config.json");
    writeFileSync(
      nonCharCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "bad_tile_export",
            kind: "export",
            format: "rpgmaker",
            inputs: [join(EXAMPLES, "rpg-dungeon-wall.px.json")],
            out: "./out/nonchar",
            hd2dChannels: true,
          },
        ],
      }),
    );
    expect(await cmdBuild([nonCharCfg])).toBe(1);

    // Cross-target collision between export+rpgmaker and another target's output must fail before overwriting
    const collideCfg = join(dir, "collide-export.config.json");
    writeFileSync(
      collideCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "t1",
            kind: "export",
            format: "rpgmaker",
            inputs: [join(EXAMPLES, "crystal-shrine.px.json")],
            out: "./out/collide",
            hd2dChannels: true,
          },
          {
            name: "t2",
            kind: "export",
            format: "rpgmaker",
            inputs: [join(EXAMPLES, "crystal-shrine.px.json")],
            out: "./out/collide",
            hd2dChannels: true,
          },
        ],
      }),
    );
    expect(await cmdBuild([collideCfg])).toBe(1);

    // Regression (tri-review M5): export + pack output collision must fail before pack overwrites export output
    const packCollideCfg = join(dir, "collide-pack.config.json");
    writeFileSync(
      packCollideCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "exp1",
            kind: "export",
            format: "sheet",
            inputs: [join(EXAMPLES, "sword.px.json")],
            out: "./out/pack-collide",
          },
          {
            name: "pk1",
            kind: "pack",
            format: "sheet",
            atlas: "sword.sheet",
            inputs: [join(EXAMPLES, "sword.px.json")],
            out: "./out/pack-collide",
          },
        ],
      }),
    );
    expect(await cmdBuild([packCollideCfg])).toBe(1);

    // Regression (tri-review M5): rpgmaker-sv-actor with allVariants: true must not self-collide on cold or warm-cache builds
    const svAllVarCfg = join(dir, "sv-allvar.config.json");
    writeFileSync(
      svAllVarCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "sv_multi",
            kind: "rpgmaker-sv-actor",
            atlas: "HD2D_Multi",
            out: "./out/sv-multi",
            file: join(EXAMPLES, "rpg-sv-hero.px.json"),
            allVariants: true,
            cellSize: 32,
            hd2dChannels: true,
          },
        ],
      }),
    );
    expect(await cmdBuild([svAllVarCfg])).toBe(0);
    expect(await cmdBuild([svAllVarCfg])).toBe(0);
  });
});
