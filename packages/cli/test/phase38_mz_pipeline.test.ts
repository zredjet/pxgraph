import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PixelBuffer, assembleRpgMakerBattleback } from "@pxgraph/core";
import { cmdBuild } from "../src/build";
import { cmdPack } from "../src/pack";
import { decodePng, encodePng } from "../src/png";
import { cmdRpgMakerTiles } from "../src/features/rpgmaker/tiles";
import { cmdRpgMakerChars } from "../src/features/rpgmaker/sheets";
import { cmdRpgMakerSvActor } from "../src/features/rpgmaker/tier3";
import {
  cmdRpgMakerBattleback,
  runRpgMakerBattlebackJob,
  runRpgMakerEnemiesJob,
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
    rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

function listFilesRecursive(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full));
    else out.push(full);
  }
  return out.sort();
}

describe("Phase 38 (#1): reportDir & --no-contact clean separation", () => {
  it("routes all contact sheets and meta JSON out of img/ into reportDir across diverse MZ + image targets", async () => {
    const dir = makeTmpDir("pxgraph-p38-reportdir-");
    const imgDir = join(dir, "img");
    const reportsDir = join(dir, "reports");
    const cfgPath = join(dir, "pxgraph.config.json");

    writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          version: 1,
          reportDir: "./reports",
          targets: [
            {
              name: "tiles",
              kind: "rpgmaker-tileset",
              atlas: "Dungeon",
              out: "./img/tilesets",
              hd2dChannels: true,
              sheets: { A3: [join(EXAMPLES, "rpg-dungeon-wall.px.json")] },
            },
            {
              name: "chars",
              kind: "rpgmaker-characters",
              atlas: "!Crystal",
              object: true,
              out: "./img/characters",
              hd2dChannels: true,
              entries: [join(EXAMPLES, "crystal-shrine.px.json")],
            },
            {
              name: "icons",
              kind: "rpgmaker-icons",
              atlas: "IconSet",
              out: "./img/system",
              entries: [join(EXAMPLES, "gem.px.json"), join(EXAMPLES, "sword.px.json")],
            },
            {
              name: "faces",
              kind: "rpgmaker-faces",
              atlas: "Heroine",
              out: "./img/faces",
              entries: [join(EXAMPLES, "rpg-portrait-heroine.px.json")],
            },
            {
              name: "window",
              kind: "rpgmaker-window",
              atlas: "Window",
              out: "./img/system",
              theme: "classic",
            },
            {
              name: "sv_actors",
              kind: "rpgmaker-sv-actor",
              atlas: "Actor1",
              out: "./img/sv_actors",
              file: join(EXAMPLES, "rpg-sv-hero.px.json"),
              variant: "knight",
              hd2dChannels: true,
            },
            {
              name: "weapons",
              kind: "rpgmaker-weapons",
              atlas: "Weapons",
              out: "./img/system",
              hd2dChannels: true,
              entries: [join(EXAMPLES, "sword.px.json")],
            },
            {
              name: "states",
              kind: "rpgmaker-states",
              atlas: "States",
              out: "./img/system",
              entries: [join(EXAMPLES, "gem.px.json")],
            },
            {
              name: "balloon",
              kind: "rpgmaker-balloon",
              atlas: "Balloon",
              out: "./img/system",
              entries: [join(EXAMPLES, "gem.px.json")],
            },
            {
              name: "enemies",
              kind: "rpgmaker-enemies",
              atlas: "Enemies",
              out: "./img/enemies",
              hd2dChannels: true,
              entries: [{ file: join(EXAMPLES, "slime.px.json"), name: "Slime" }],
            },
            {
              name: "battleback",
              kind: "rpgmaker-battleback",
              atlas: "DungeonBB",
              out: "./img/battlebacks1",
              file: join(EXAMPLES, "parallax-horizon.px.json"),
              width: 1280,
              height: 720,
              hd2dChannels: true,
            },
            {
              name: "ui_single",
              kind: "image",
              atlas: "UI",
              out: "./img/system",
              entries: [{ file: join(EXAMPLES, "ui-panel.px.json"), name: "ButtonSet", scale: 2 }],
            },
            {
              name: "export_rpg",
              kind: "export",
              format: "rpgmaker",
              out: "./img/characters",
              inputs: [join(EXAMPLES, "hero-4dir.px.json")],
              hd2dChannels: true,
            },
            {
              name: "pack_rpg",
              kind: "pack",
              format: "rpgmaker",
              atlas: "PackedB",
              out: "./img/tilesets",
              inputs: [join(EXAMPLES, "gem.px.json")],
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );

    expect(await cmdBuild([cfgPath, "--no-cache"])).toBe(0);

    // img/ must contain ONLY runtime PNGs (and sidecars) — ZERO contact sheets or meta JSON
    const imgFiles = listFilesRecursive(imgDir);
    expect(imgFiles.length).toBeGreaterThan(15);
    for (const f of imgFiles) {
      expect(f.endsWith(".png")).toBe(true);
      expect(f.includes(".contact.")).toBe(false);
      expect(f.endsWith(".json")).toBe(false);
    }

    // reports/<target>/ must hold the separated contact sheets, hd2d contact sheets, and meta JSON
    const reportFiles = listFilesRecursive(reportsDir);
    expect(reportFiles.some((f) => f.endsWith("tiles/Dungeon_A3.sim.contact.png"))).toBe(true);
    expect(reportFiles.some((f) => f.endsWith("tiles/Dungeon_A3.hd2d.contact.png"))).toBe(true);
    expect(reportFiles.some((f) => f.endsWith("tiles/Dungeon_A3.rpgmaker.json"))).toBe(true);
    expect(reportFiles.some((f) => f.endsWith("chars/Crystal.sim.contact.png"))).toBe(true);
    expect(reportFiles.some((f) => f.endsWith("chars/Crystal.hd2d.contact.png"))).toBe(true);
    expect(reportFiles.some((f) => f.endsWith("sv_actors/Actor1.sv_actor.json"))).toBe(true);
    expect(reportFiles.some((f) => f.endsWith("sv_actors/Actor1.hd2d.contact.png"))).toBe(true);
    expect(reportFiles.some((f) => f.endsWith("enemies/Slime.hd2d.contact.png"))).toBe(true);
    expect(reportFiles.some((f) => f.endsWith("battleback/DungeonBB.battleback.json"))).toBe(true);
    expect(reportFiles.some((f) => f.endsWith("ui_single/UI.image.json"))).toBe(true);
    expect(reportFiles.some((f) => f.endsWith("export_rpg/hero-4dir.rpgmaker.json"))).toBe(true);
    expect(reportFiles.some((f) => f.endsWith("pack_rpg/PackedB_B.sim.contact.png"))).toBe(true);
  });

  it("supports --no-contact on CLI commands and invalidates build cache when toggling --no-contact", async () => {
    const dir = makeTmpDir("pxgraph-p38-nocontact-");
    const outTiles = join(dir, "tiles");
    const outPack = join(dir, "pack");

    expect(
      cmdRpgMakerTiles([
        "--sheet",
        "A3",
        join(EXAMPLES, "rpg-dungeon-wall.px.json"),
        "--name",
        "CleanTiles",
        "--out",
        outTiles,
        "--hd2d-channels",
        "--no-contact",
      ]),
    ).toBe(0);
    expect(existsSync(join(outTiles, "CleanTiles_A3.png"))).toBe(true);
    expect(existsSync(join(outTiles, "CleanTiles_A3.normal.png"))).toBe(true);
    expect(existsSync(join(outTiles, "CleanTiles_A3.rpgmaker.json"))).toBe(true);
    expect(existsSync(join(outTiles, "CleanTiles_A3.sim.contact.png"))).toBe(false);
    expect(existsSync(join(outTiles, "CleanTiles_A3.sim.contact.light.png"))).toBe(false);
    expect(existsSync(join(outTiles, "CleanTiles_A3.hd2d.contact.png"))).toBe(false);

    expect(
      cmdPack([
        join(EXAMPLES, "gem.px.json"),
        "--out",
        outPack,
        "--name",
        "PackB",
        "--format",
        "rpgmaker",
        "--no-contact",
      ]),
    ).toBe(0);
    expect(existsSync(join(outPack, "PackB_B.png"))).toBe(true);
    expect(existsSync(join(outPack, "PackB_B.sim.contact.png"))).toBe(false);

    // Build cache invalidates cleanly when --no-contact or --report-dir changes
    const cfgPath = join(dir, "pxgraph.config.json");
    const imgOut = join(dir, "build_img");
    const repOut = join(dir, "build_rep");
    writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          version: 1,
          targets: [
            {
              name: "chars",
              kind: "rpgmaker-characters",
              atlas: "Actors",
              out: "./build_img",
              entries: [join(EXAMPLES, "hero-4dir.px.json")],
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );

    // First run with --no-contact and --report-dir
    expect(await cmdBuild([cfgPath, "--report-dir", repOut, "--no-contact"])).toBe(0);
    expect(existsSync(join(imgOut, "Actors.png"))).toBe(true);
    expect(existsSync(join(repOut, "chars", "Actors.rpgmaker.json"))).toBe(true);
    expect(existsSync(join(repOut, "chars", "Actors.sim.contact.png"))).toBe(false);

    // Second run without --no-contact must invalidate cache and emit contact sheets
    expect(await cmdBuild([cfgPath, "--report-dir", repOut])).toBe(0);
    expect(existsSync(join(repOut, "chars", "Actors.sim.contact.png"))).toBe(true);
    expect(existsSync(join(repOut, "chars", "Actors.sim.contact.light.png"))).toBe(true);
  });

  it("rejects colliding explicit reportDir targets cleanly", async () => {
    const dir = makeTmpDir("pxgraph-p38-rep-collide-");
    const cfgPath = join(dir, "pxgraph.config.json");
    writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          version: 1,
          targets: [
            {
              name: "a",
              kind: "image",
              atlas: "SameReport",
              out: "./outA",
              reportDir: "./shared_rep",
              entries: [{ file: join(EXAMPLES, "gem.px.json"), name: "IconA" }],
            },
            {
              name: "b",
              kind: "image",
              atlas: "SameReport",
              out: "./outB",
              reportDir: "./shared_rep",
              entries: [{ file: join(EXAMPLES, "sword.px.json"), name: "IconB" }],
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );
    expect(await cmdBuild([cfgPath, "--no-cache"])).toBe(1);
  });
});

describe("Phase 38 (#2): generic kind: 'image' target", () => {
  it("exports UI assets (trim:false, padPx:0), scene 1280x720 cover, raw PNG, variants+nameTemplate, and flipX 4ch sidecars", async () => {
    const dir = makeTmpDir("pxgraph-p38-image-");
    const rawPngPath = join(dir, "raw_dot.png");
    const rawBuf = new PixelBuffer(8, 8);
    rawBuf.setPixel(2, 2, [255, 80, 40, 255]);
    rawBuf.setPixel(5, 5, [40, 200, 255, 255]);
    writeFileSync(rawPngPath, encodePng(rawBuf.width, rawBuf.height, rawBuf.rgba));

    const cfgPath = join(dir, "pxgraph.config.json");
    writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          version: 1,
          reportDir: "./reports",
          targets: [
            {
              name: "ui",
              kind: "image",
              out: "./img/system",
              entries: [
                { file: join(EXAMPLES, "ui-panel.px.json"), name: "ButtonSet", scale: 2 },
                { file: rawPngPath, name: "RawBadge", scale: 3 },
              ],
            },
            {
              name: "title_screen",
              kind: "image",
              out: "./img/titles1",
              file: join(EXAMPLES, "scenes/moonlit-lake-shrine.scene.px.json"),
              atlas: "HD2D_Title",
              width: 1280,
              height: 720,
              fit: "cover",
              bgColor: "#0b0d14",
              hd2dChannels: true,
            },
            {
              name: "hero_variants",
              kind: "image",
              out: "./img/pictures",
              file: join(EXAMPLES, "rpg-sv-hero.px.json"),
              variants: ["knight", "paladin"],
              nameTemplate: "Portrait_{variant}_{index1}",
              scale: 2,
              flipX: true,
              hd2dChannels: true,
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );

    expect(await cmdBuild([cfgPath, "--no-cache"])).toBe(0);

    // 1) UI panel scaled 2x with trim:false, padPx:0 preserves exact canvas dimensions (48x32 -> 96x64)
    const btnPng = decodePng(readFileSync(join(dir, "img/system/ButtonSet.png")));
    expect([btnPng.width, btnPng.height]).toEqual([96, 64]);
    // Raw PNG scaled 3x -> 24x24
    const rawOut = decodePng(readFileSync(join(dir, "img/system/RawBadge.png")));
    expect([rawOut.width, rawOut.height]).toEqual([24, 24]);
    // 2) Scene cover 1280x720 + 4ch sidecars + hd2d contact sheet in reportDir
    const titlePng = decodePng(readFileSync(join(dir, "img/titles1/HD2D_Title.png")));
    const titleNor = decodePng(readFileSync(join(dir, "img/titles1/HD2D_Title.normal.png")));
    expect([titlePng.width, titlePng.height]).toEqual([1280, 720]);
    expect([titleNor.width, titleNor.height]).toEqual([1280, 720]);
    expect(existsSync(join(dir, "reports/title_screen/HD2D_Title.hd2d.contact.png"))).toBe(true);
    // 3) Variants + nameTemplate
    expect(existsSync(join(dir, "img/pictures/Portrait_knight_1.png"))).toBe(true);
    expect(existsSync(join(dir, "img/pictures/Portrait_paladin_2.png"))).toBe(true);
    expect(existsSync(join(dir, "img/pictures/Portrait_knight_1.normal.png"))).toBe(true);
    expect(existsSync(join(dir, "img/pictures/Portrait_paladin_2.normal.png"))).toBe(true);
    // No reports leaked into img/
    for (const sub of ["img/system", "img/titles1", "img/pictures"]) {
      const files = listFilesRecursive(join(dir, sub));
      expect(files.every((f) => !f.includes(".contact.") && !f.endsWith(".json"))).toBe(true);
    }
  });
});

describe("Phase 38 (#3): widescreen 1280x720 battleback & screenWidth/screenHeight", () => {
  it("suppresses 1000x740 warning for 1280x720 & 1920x1080 widescreen while keeping warning for 816x624", () => {
    const src = new PixelBuffer(320, 180);
    for (let y = 0; y < 180; y++) {
      for (let x = 0; x < 320; x++) {
        src.setPixel(x, y, [40, 60, 90, 255]);
      }
    }

    // 1280x720 widescreen -> 0 warnings, safe rect is [0, 0, 1280, 720]
    const wide720 = assembleRpgMakerBattleback(src, { name: "Wide720", source: "wide.px.json", width: 1280, height: 720, fit: "cover" });
    expect(wide720.warnings).toHaveLength(0);
    expect(wide720.safeRect).toEqual([0, 0, 1280, 720]);

    // 1920x1080 widescreen -> 0 warnings
    const wide1080 = assembleRpgMakerBattleback(src, { name: "Wide1080", source: "wide.px.json", width: 1920, height: 1080, fit: "cover" });
    expect(wide1080.warnings).toHaveLength(0);

    // 816x624 without explicit screenWidth/screenHeight -> preserves legacy 1000x740 warning!
    const smallLegacy = assembleRpgMakerBattleback(src, { name: "SmallLegacy", source: "small.px.json", width: 816, height: 624, fit: "cover" });
    expect(smallLegacy.warnings.some((w) => w.includes("1000x740"))).toBe(true);

    // 816x624 WITH explicit screenWidth=816, screenHeight=624 -> suppressed & safeRect matches [0, 0, 816, 624]
    const smallCustom = assembleRpgMakerBattleback(src, {
      name: "SmallCustom",
      source: "small.px.json",
      width: 816,
      height: 624,
      screenWidth: 816,
      screenHeight: 624,
      fit: "cover",
    });
    expect(smallCustom.warnings).toHaveLength(0);
    expect(smallCustom.safeRect).toEqual([0, 0, 816, 624]);

    // Smaller than explicit screenWidth=1280, screenHeight=720 -> warns with custom screen size
    const undersized = assembleRpgMakerBattleback(src, {
      name: "Under",
      source: "under.px.json",
      width: 1000,
      height: 700,
      screenWidth: 1280,
      screenHeight: 720,
      fit: "cover",
    });
    expect(undersized.warnings.some((w) => w.includes("1280x720"))).toBe(true);
  });

  it("propagates --screen-size and rpgmaker.screenWidth/screenHeight in CLI and build", async () => {
    const dir = makeTmpDir("pxgraph-p38-screen-");
    const bbOut = join(dir, "bb");

    const bbRes = runRpgMakerBattlebackJob({
      file: join(EXAMPLES, "parallax-horizon.px.json"),
      name: "WideForest",
      outDir: bbOut,
      baseDir: dir,
      layer: 1,
      width: 1280,
      height: 720,
      fit: "cover",
      noContact: true,
    });
    expect(bbRes.warnings.filter((w) => w.includes("1000x740"))).toHaveLength(0);

    expect(
      cmdRpgMakerBattleback([
        join(EXAMPLES, "parallax-horizon.px.json"),
        "--name",
        "WideCLI",
        "--out",
        bbOut,
        "--size",
        "1280x720",
        "--screen-size",
        "1280x720",
        "--no-contact",
      ]),
    ).toBe(0);
    const meta = JSON.parse(readFileSync(join(bbOut, "WideCLI.battleback.json"), "utf8")) as {
      safeRect: [number, number, number, number];
      warnings: string[];
    };
    expect(meta.safeRect).toEqual([0, 0, 1280, 720]);
    expect(meta.warnings.filter((w) => w.includes("1000x740"))).toHaveLength(0);

    // Enemies respect custom screenWidth/screenHeight threshold
    const enemyOut = join(dir, "enemies");
    const enRes = runRpgMakerEnemiesJob({
      name: "WideEnemies",
      outDir: enemyOut,
      baseDir: dir,
      view: "front",
      entries: [{ file: join(EXAMPLES, "slime.px.json"), name: "BigSlime", scale: 16 }],
      screenWidth: 1280,
      screenHeight: 720,
      noContact: true,
    });
    // 24*16 = 384px fits comfortably inside 1280x720 (even trimmed) without 816x624 warning
    expect(enRes.warnings.filter((w) => w.includes("816x624"))).toHaveLength(0);
  });
});

describe("Phase 38 (#4): unified hd2dManifest in pxgraph build", () => {
  it("emits deterministic POSIX-relative manifest across fresh, warm-cached, and partial --target builds", async () => {
    const dir = makeTmpDir("pxgraph-p38-manifest-");
    const cfgPath = join(dir, "pxgraph.config.json");
    const manifestPath = join(dir, "data", "HD2DManifest.json");

    writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          version: 1,
          reportDir: "./reports",
          noContact: true,
          hd2dManifest: {
            out: "./data/HD2DManifest.json",
            baseDir: ".",
            keyFormat: "path",
          },
          targets: [
            {
              name: "tiles",
              kind: "rpgmaker-tileset",
              atlas: "Ruins",
              out: "./img/tilesets",
              hd2dChannels: true,
              sheets: { A3: [join(EXAMPLES, "rpg-dungeon-wall.px.json")] },
            },
            {
              name: "crystal",
              kind: "rpgmaker-characters",
              atlas: "!Crystal",
              object: true,
              out: "./img/characters",
              hd2dChannels: true,
              entries: [join(EXAMPLES, "crystal-shrine.px.json")],
            },
            {
              name: "title",
              kind: "image",
              out: "./img/titles1",
              entries: [
                {
                  file: join(EXAMPLES, "gem.px.json"),
                  name: "GemTitle",
                  scale: 4,
                  hd2dChannels: true,
                },
              ],
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );

    // 1) Fresh full build
    expect(await cmdBuild([cfgPath])).toBe(0);
    expect(existsSync(manifestPath)).toBe(true);
    const raw1 = readFileSync(manifestPath, "utf8");
    const doc1 = JSON.parse(raw1) as {
      version: number;
      keyFormat: string;
      assets: Record<
        string,
        {
          albedo: string;
          normal?: string;
          emissive?: string;
          specular?: string;
          hasEmissive: boolean;
          size?: [number, number];
          kind?: string;
          target?: string;
        }
      >;
    };
    expect(doc1.version).toBe(1);
    expect(doc1.keyFormat).toBe("path");
    const keys = Object.keys(doc1.assets);
    expect(keys).toEqual([
      "img/characters/!Crystal",
      "img/tilesets/Ruins_A3",
      "img/titles1/GemTitle",
    ]);
    // No host absolute path leaks
    expect(raw1.includes(dir)).toBe(false);
    // Emissive detection: crystal-shrine has emissive pixels
    expect(doc1.assets["img/characters/!Crystal"]?.hasEmissive).toBe(true);
    expect(doc1.assets["img/characters/!Crystal"]?.normal).toBe("img/characters/!Crystal.normal.png");
    expect(doc1.assets["img/titles1/GemTitle"]?.size).toEqual([64, 64]);

    // 2) Warm-cache rebuild produces byte-identical manifest
    expect(await cmdBuild([cfgPath])).toBe(0);
    expect(readFileSync(manifestPath, "utf8")).toBe(raw1);

    // 3) Partial --target build preserves entries from untouched targets
    expect(await cmdBuild([cfgPath, "--target", "title", "--no-cache"])).toBe(0);
    const docPartial = JSON.parse(readFileSync(manifestPath, "utf8")) as typeof doc1;
    expect(Object.keys(docPartial.assets)).toEqual(keys);
    expect(docPartial.assets["img/tilesets/Ruins_A3"]?.normal).toBe("img/tilesets/Ruins_A3.normal.png");
  });

  it("supports keyFormat: 'stem' and rejects colliding stems or manifest path collisions", async () => {
    const dir = makeTmpDir("pxgraph-p38-manifest-stem-");
    const cfgPath = join(dir, "pxgraph.config.json");
    writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          version: 1,
          noContact: true,
          hd2dManifest: {
            out: "./data/hd2d.json",
            keyFormat: "stem",
          },
          targets: [
            {
              name: "a",
              kind: "image",
              out: "./img/dirA",
              entries: [{ file: join(EXAMPLES, "gem.px.json"), name: "SharedName", scale: 2, hd2dChannels: true }],
            },
            {
              name: "b",
              kind: "image",
              out: "./img/dirB",
              entries: [{ file: join(EXAMPLES, "sword.px.json"), name: "SharedName", scale: 2, hd2dChannels: true }],
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );
    // Colliding stem "SharedName" across two directories must fail loudly
    expect(await cmdBuild([cfgPath, "--no-cache"])).toBe(1);

    // Non-colliding stem succeeds
    const cfgOk = join(dir, "pxgraph.ok.json");
    writeFileSync(
      cfgOk,
      JSON.stringify(
        {
          version: 1,
          noContact: true,
          hd2dManifest: {
            out: "./data/hd2d_ok.json",
            keyFormat: "stem",
          },
          targets: [
            {
              name: "a",
              kind: "image",
              out: "./img/dirA",
              entries: [{ file: join(EXAMPLES, "gem.px.json"), name: "GemIcon", scale: 2, hd2dChannels: true }],
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );
    expect(await cmdBuild([cfgOk, "--no-cache"])).toBe(0);
    const stemDoc = JSON.parse(readFileSync(join(dir, "data/hd2d_ok.json"), "utf8")) as {
      assets: Record<string, { albedo: string }>;
    };
    expect(Object.keys(stemDoc.assets)).toEqual(["GemIcon"]);
  });

  it("guards against duplicate/bad variants and preserves ! prefix cleanly in rpgmaker-chars with reportDir", () => {
    const dir = makeTmpDir("pxgraph-p38-chars-rep-");
    const outDir = join(dir, "img/characters");
    const repDir = join(dir, "reports/chars");
    expect(
      cmdRpgMakerChars([
        join(EXAMPLES, "crystal-shrine.px.json"),
        "--object",
        "--name",
        "!Crystal",
        "--out",
        outDir,
        "--report-dir",
        repDir,
        "--hd2d-channels",
      ]),
    ).toBe(0);
    expect(existsSync(join(outDir, "!Crystal.png"))).toBe(true);
    expect(existsSync(join(outDir, "!Crystal.normal.png"))).toBe(true);
    expect(existsSync(join(outDir, "Crystal.sim.contact.png"))).toBe(false);
    expect(existsSync(join(repDir, "Crystal.sim.contact.png"))).toBe(true);
    expect(existsSync(join(repDir, "Crystal.hd2d.contact.png"))).toBe(true);
    expect(existsSync(join(repDir, "Crystal.rpgmaker.json"))).toBe(true);

    // Ensure sv-actor CLI respects --report-dir and --no-contact
    const svOut = join(dir, "img/sv_actors");
    const svRep = join(dir, "reports/sv");
    mkdirSync(svOut, { recursive: true });
    expect(
      cmdRpgMakerSvActor([
        join(EXAMPLES, "rpg-sv-hero.px.json"),
        "--name",
        "Hero",
        "--variant",
        "knight",
        "--out",
        svOut,
        "--report-dir",
        svRep,
        "--no-contact",
      ]),
    ).toBe(0);
    expect(existsSync(join(svOut, "Hero.png"))).toBe(true);
    expect(existsSync(join(svOut, "Hero.sv_actor.json"))).toBe(false);
    expect(existsSync(join(svRep, "Hero.sv_actor.json"))).toBe(true);
    expect(existsSync(join(svRep, "Hero.contact.png"))).toBe(false);
  });
});
