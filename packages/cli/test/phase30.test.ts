import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleMcpRequest } from "../src/mcp";
import { decodePng } from "../src/png";
import { splitPairSpec } from "../src/features/rpgmaker/tiles";

const ROOT = resolve(import.meta.dirname, "../../..");
const CLI = join(ROOT, "packages/cli/dist/pxgraph.js");
const EXAMPLES = join(ROOT, "examples");

function runCli(args: string[], allowFail = false): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    const e = err as { status?: number; stdout?: string | Buffer; stderr?: string | Buffer };
    if (!allowFail) {
      throw new Error(`CLI failed (${args.join(" ")}): ${String(e.stderr ?? e.stdout ?? err)}`);
    }
    return {
      status: e.status ?? 1,
      stdout: String(e.stdout ?? ""),
      stderr: String(e.stderr ?? ""),
    };
  }
}

/** 全面不透明・水平タイリング対応の 3 フレーム 16×16 滝グラフを生成する（A1 正常系用）。 */
function makeSeamlessWaterfallGraph(): string {
  return JSON.stringify(
    {
      version: 1,
      canvas: { size: [16, 16], frames: 3, fps: 6, loop: true, tile: true },
      palette: {
        water: "ramp(#2d7dd2, 4)",
      },
      nodes: {
        base: {
          type: "draw.rect",
          x: 0,
          y: 0,
          w: 16,
          h: 16,
          color: "@water[1]",
        },
        streak: {
          type: "draw.rect",
          x: 4,
          y: "frame * 4",
          w: 3,
          h: 6,
          color: "@water[3]",
        },
        comp: {
          type: "composite.layers",
          layers: [{ in: "base" }, { in: "streak" }],
        },
        out: { type: "output.sheet", in: "comp" },
      },
    },
    null,
    2,
  );
}

/** 全面透明（空）の 16×16 グラフを生成する（seam / --strict 異常系用）。 */
function makeEmptyTileGraph(): string {
  return JSON.stringify(
    {
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 8, loop: false, tile: true },
      palette: { ink: "#181425" },
      nodes: {
        empty: { type: "draw.rect", x: 0, y: 0, w: 0, h: 0, color: "@ink" },
        out: { type: "output.sheet", in: "empty" },
      },
    },
    null,
    2,
  );
}

describe("Phase 30 CLI: RPG Maker MZ 48px Tilesets (A1..A5, B..E), wall16 & build 4-dir fix", () => {
  let workDir: string;
  let seamlessWfPath: string;
  let emptyTilePath: string;

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-phase30-"));
    seamlessWfPath = join(workDir, "seamless-waterfall.px.json");
    writeFileSync(seamlessWfPath, makeSeamlessWaterfallGraph(), "utf8");
    emptyTilePath = join(workDir, "empty-tile.px.json");
    writeFileSync(emptyTilePath, makeEmptyTileGraph(), "utf8");
  });

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("renders autotiles (blob47 & wall16) directly to 48px MZ blocks with simulation contact sheets and 0-byte determinism", () => {
    const gA = join(workDir, "grass-a");
    const gB = join(workDir, "grass-b");
    for (const out of [gA, gB]) {
      expect(runCli(["render", join(EXAMPLES, "grass-autotile.px.json"), "--format", "rpgmaker", "--out", out]).status).toBe(0);
    }
    const pngA = readFileSync(join(gA, "grass-autotile.rpgmaker.png"));
    const pngB = readFileSync(join(gB, "grass-autotile.rpgmaker.png"));
    expect(Buffer.compare(pngA, pngB)).toBe(0);
    const decGrass = decodePng(pngA);
    expect(decGrass.width).toBe(96);
    expect(decGrass.height).toBe(144);
    expect(existsSync(join(gA, "grass-autotile.rpgmaker.sim.contact.png"))).toBe(true);
    expect(existsSync(join(gA, "grass-autotile.rpgmaker.sim.contact.light.png"))).toBe(true);
    const grassMeta = JSON.parse(readFileSync(join(gA, "grass-autotile.rpgmaker.json"), "utf8")) as {
      kind: string;
      tileSize: number;
      seamIssues: number;
    };
    expect(grassMeta.kind).toBe("autotile-floor");
    expect(grassMeta.tileSize).toBe(48);
    expect(grassMeta.seamIssues).toBe(0);

    // wall16 -> 2T x 2T = 96x96
    const wOut = join(workDir, "wall");
    expect(runCli(["render", join(EXAMPLES, "rpg-dungeon-wall.px.json"), "--format", "rpgmaker", "--out", wOut]).status).toBe(0);
    const decWall = decodePng(readFileSync(join(wOut, "rpg-dungeon-wall.rpgmaker.png")));
    expect(decWall.width).toBe(96);
    expect(decWall.height).toBe(96);
    const wallMeta = JSON.parse(readFileSync(join(wOut, "rpg-dungeon-wall.rpgmaker.json"), "utf8")) as {
      kind: string;
      tileSize: number;
      seamIssues: number;
    };
    expect(wallMeta.kind).toBe("autotile-wall");
    expect(wallMeta.tileSize).toBe(48);
    expect(wallMeta.seamIssues).toBe(0);
  });

  it("fixes build & render --all-clips 4-direction native RPG Maker 3x4 character output (walk clip, events, manifest, 48px scaling)", () => {
    const rcOut = join(workDir, "render-allclips-4dir");
    expect(
      runCli([
        "render",
        join(EXAMPLES, "hero-4dir.px.json"),
        "--all-clips",
        "--format",
        "rpgmaker",
        "--rpg-tile-size",
        "48",
        "--out",
        rcOut,
      ]).status,
    ).toBe(0);
    const rcMeta = JSON.parse(readFileSync(join(rcOut, "hero-4dir.rpgmaker.json"), "utf8")) as {
      native4Dir: boolean;
      clipUsed: string;
      cellSize: [number, number];
      sheetSize: [number, number];
      rows: Array<{ direction: string; flipX: boolean }>;
      events?: Array<{ frame: number; name: string }>;
    };
    expect(rcMeta.native4Dir).toBe(true);
    expect(rcMeta.clipUsed).toBe("walk");
    // hero-4dir は 32x32 なので 48px の非約数 → ミクセル防止のため 32x32（1x）を安全維持
    expect(rcMeta.cellSize).toEqual([32, 32]);
    expect(rcMeta.sheetSize).toEqual([96, 128]);
    expect(rcMeta.rows.map((r) => r.direction)).toEqual(["down", "left", "right", "up"]);
    expect(rcMeta.rows.every((r) => r.flipX === false)).toBe(true);
    // F15: render --all-clips でも walk クリップの events (footstep) が保持されること
    expect(rcMeta.events?.some((e) => e.name === "footstep")).toBe(true);

    // 24x24 キャラ（knight-clips）に --rpg-tile-size 48 を渡すと厳密整数 2x -> 48x48 (144x192)
    const kOut = join(workDir, "render-knight-48");
    expect(
      runCli([
        "render",
        join(EXAMPLES, "knight-clips.px.json"),
        "--all-clips",
        "--format",
        "rpgmaker",
        "--rpg-tile-size",
        "48",
        "--out",
        kOut,
      ]).status,
    ).toBe(0);
    const kDec = decodePng(readFileSync(join(kOut, "$knight-clips.png")));
    expect([kDec.width, kDec.height]).toEqual([144, 192]);

    // pxgraph build (export + rpgmaker-tileset 統合ビルド + manifest/codegen)
    const cfgDir = join(workDir, "mz-project");
    mkdirSync(cfgDir, { recursive: true });
    const cfgPath = join(cfgDir, "pxgraph.config.json");
    writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          version: 1,
          targets: [
            {
              name: "mz-chars",
              kind: "export",
              inputs: [join(EXAMPLES, "hero-4dir.px.json"), join(EXAMPLES, "knight-clips.px.json")],
              out: "img/characters",
              format: "rpgmaker",
              allClips: true,
              tileSize: 48,
              manifest: "characters.manifest.json",
            },
            {
              name: "mz-chars-2x",
              kind: "export",
              inputs: [join(EXAMPLES, "hero-4dir.px.json")],
              out: "img/characters-2x",
              format: "rpgmaker",
              allClips: true,
              scale: 2,
            },
            {
              name: "mz-tiles",
              kind: "rpgmaker-tileset",
              atlas: "World",
              out: "img/tilesets",
              tileSize: 48,
              scale: 2,
              manifest: "tilesets.manifest.json",
              codegen: "ts",
              sheets: {
                A1: [
                  { file: join(EXAMPLES, "grass-autotile.px.json"), role: "shore" },
                  { file: seamlessWfPath, role: "waterfall" },
                ],
                A2: [
                  { file: join(EXAMPLES, "grass-autotile.px.json"), allVariants: true },
                  { file: join(EXAMPLES, "cliff-island-autotile.px.json"), variant: "meadow" },
                ],
                A3: [{ file: join(EXAMPLES, "rpg-dungeon-wall.px.json"), allVariants: true }],
                A4: [
                  {
                    top: join(EXAMPLES, "grass-autotile.px.json"),
                    wall: join(EXAMPLES, "rpg-dungeon-wall.px.json"),
                    allVariants: true,
                  },
                ],
                A5: [
                  join(EXAMPLES, "brick-wall.px.json"),
                  join(EXAMPLES, "recipe-grass-tile.px.json"),
                ],
                B: [
                  { file: join(EXAMPLES, "rpg-cottage.px.json"), scale: 2 },
                  { file: join(EXAMPLES, "ancient-tree.px.json"), scale: 2 },
                  { file: join(EXAMPLES, "gem.px.json"), scale: 3 },
                ],
              },
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );

    expect(runCli(["build", cfgPath]).status).toBe(0);

    // 4 方向キャラが build で native4Dir: true かつ walk events 付きで書き出されていること
    const builtCharPng = readFileSync(join(cfgDir, "img/characters/$hero-4dir.png"));
    const builtCharMeta = JSON.parse(readFileSync(join(cfgDir, "img/characters/hero-4dir.rpgmaker.json"), "utf8")) as {
      native4Dir: boolean;
      clipUsed: string;
      cellSize: [number, number];
      rows: Array<{ direction: string; flipX: boolean }>;
      events?: Array<{ frame: number; name: string }>;
    };
    expect(builtCharMeta.native4Dir).toBe(true);
    expect(builtCharMeta.clipUsed).toBe("walk");
    expect(builtCharMeta.cellSize).toEqual([32, 32]);
    expect(builtCharMeta.rows.every((r) => r.flipX === false)).toBe(true);
    expect(builtCharMeta.events?.some((e) => e.name === "footstep")).toBe(true);
    expect(Buffer.compare(builtCharPng, readFileSync(join(rcOut, "$hero-4dir.png")))).toBe(0);

    // F11: manifest の frameSize と frames が書き出した実シート（48x48, 12 フレーム）と一致すること
    const charManifest = JSON.parse(readFileSync(join(cfgDir, "img/characters/characters.manifest.json"), "utf8")) as {
      assets: Array<{ name: string; frameSize: [number, number]; frames: number }>;
    };
    const knightEntry = charManifest.assets.find((a) => a.name === "knight-clips")!;
    expect(knightEntry.frameSize).toEqual([48, 48]);
    expect(knightEntry.frames).toBe(12);

    // rpgmaker-tileset ターゲットの manifest と codegen (ts) が生成されていること
    expect(existsSync(join(cfgDir, "img/tilesets/tilesets.manifest.json"))).toBe(true);
    expect(existsSync(join(cfgDir, "img/tilesets/World.catalog.ts"))).toBe(true);

    const builtKnightDec = decodePng(readFileSync(join(cfgDir, "img/characters/$knight-clips.png")));
    expect([builtKnightDec.width, builtKnightDec.height]).toEqual([144, 192]);
    const builtHero2xDec = decodePng(readFileSync(join(cfgDir, "img/characters-2x/$hero-4dir.png")));
    expect([builtHero2xDec.width, builtHero2xDec.height]).toEqual([192, 256]);

    // 全 4 方向（down / left / right / up）が実際に異なるピクセル行を持つこと
    const decChar = decodePng(builtCharPng);
    const rowSlice = (rowIdx: number): Buffer => {
      const bytesPerRow = decChar.width * 32 * 4;
      const start = rowIdx * bytesPerRow;
      return Buffer.from(decChar.rgba.subarray(start, start + bytesPerRow));
    };
    expect(Buffer.compare(rowSlice(0), rowSlice(3))).not.toBe(0);
    expect(Buffer.compare(rowSlice(1), rowSlice(2))).not.toBe(0);

    // A1..A5, B 全シートの厳密寸法・継ぎ目ゼロ・シミュレーション PNG 生成を確認
    const expectedDims: Record<string, [number, number]> = {
      A1: [768, 576],
      A2: [768, 576],
      A3: [768, 384],
      A4: [768, 720],
      A5: [384, 768],
      B: [768, 768],
    };
    for (const [sheet, [ew, eh]] of Object.entries(expectedDims)) {
      const pngPath = join(cfgDir, `img/tilesets/World_${sheet}.png`);
      const jsonPath = join(cfgDir, `img/tilesets/World_${sheet}.rpgmaker.json`);
      expect(existsSync(pngPath)).toBe(true);
      expect(existsSync(jsonPath)).toBe(true);
      expect(existsSync(join(cfgDir, `img/tilesets/World_${sheet}.sim.contact.png`))).toBe(true);
      expect(existsSync(join(cfgDir, `img/tilesets/World_${sheet}.sim.contact.light.png`))).toBe(true);
      const dec = decodePng(readFileSync(pngPath));
      expect([dec.width, dec.height]).toEqual([ew, eh]);
      const meta = JSON.parse(readFileSync(jsonPath, "utf8")) as { seamIssues: number; tileSize: number };
      expect(meta.tileSize).toBe(48);
      expect(meta.seamIssues).toBe(0);
    }

    // B シートの (0,0) 48x48 が完全透過であることを実 PNG から検証
    const decB = decodePng(readFileSync(join(cfgDir, "img/tilesets/World_B.png")));
    let bOriginOpaque = 0;
    for (let y = 0; y < 48; y++) {
      for (let x = 0; x < 48; x++) {
        if (decB.rgba[(y * decB.width + x) * 4 + 3]! > 0) bOriginOpaque++;
      }
    }
    expect(bOriginOpaque).toBe(0);

    // 2 回目の build で 0 バイト完全一致
    const a2Before = readFileSync(join(cfgDir, "img/tilesets/World_A2.png"));
    const a4Before = readFileSync(join(cfgDir, "img/tilesets/World_A4.png"));
    expect(runCli(["build", cfgPath]).status).toBe(0);
    expect(Buffer.compare(a2Before, readFileSync(join(cfgDir, "img/tilesets/World_A2.png")))).toBe(0);
    expect(Buffer.compare(a4Before, readFileSync(join(cfgDir, "img/tilesets/World_A4.png")))).toBe(0);
  });

  it("supports rpgmaker-tiles CLI, pack --format rpgmaker (--dedupe/--codegen/--manifest), and catches non-seamless waterfall-cliff", () => {
    const cliOut = join(workDir, "cli-tiles");
    const res = runCli([
      "rpgmaker-tiles",
      "--sheet",
      "A2",
      "--tile-size",
      "48",
      "--name",
      "Field",
      "--out",
      cliOut,
      "--json",
      "--strict",
      join(EXAMPLES, "grass-autotile.px.json"),
    ]);
    expect(res.status).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      tileSize: number;
      totalSeamIssues: number;
      sheets: Array<{ sheet: string; width: number; height: number }>;
    };
    expect(parsed.tileSize).toBe(48);
    expect(parsed.totalSeamIssues).toBe(0);
    expect(parsed.sheets[0]!.width).toBe(768);
    expect(parsed.sheets[0]!.height).toBe(576);

    // 32px -> 48px の非整数倍拡大はミクセル防止のため明確なエラーで失敗すること
    const badRes = runCli(
      ["rpgmaker-tiles", "--sheet", "A5", "--tile-size", "48", "--out", cliOut, join(EXAMPLES, "cave-stone.px.json")],
      true,
    );
    expect(badRes.status).toBe(1);
    expect(badRes.stderr).toContain("E_RPGMAKER");
    expect(badRes.stderr).toContain("ミクセル");

    // 両端に 4px 透過余白を持つ waterfall-cliff は A1 滝シミュレータで seamIssues > 0 となり --strict で失敗すること
    const wfBadOut = join(workDir, "wf-bad");
    const wfBadRes = runCli(
      ["rpgmaker-tiles", "--sheet", "A1", "--tile-size", "48", "--strict", "--out", wfBadOut, "--waterfall", join(EXAMPLES, "waterfall-cliff.px.json")],
      true,
    );
    expect(wfBadRes.status).toBe(1);
    const wfMeta = JSON.parse(readFileSync(join(wfBadOut, "Tileset_A1.rpgmaker.json"), "utf8")) as { seamIssues: number };
    expect(wfMeta.seamIssues).toBeGreaterThan(0);

    // F5: pack --format rpgmaker (--dedupe / --codegen ts / --manifest / multi-tile frameSize / autotile 拒否)
    const packOut = join(workDir, "pack-rpg");
    expect(
      runCli([
        "pack",
        join(EXAMPLES, "rpg-cottage.px.json"),
        join(EXAMPLES, "gem.px.json"),
        join(EXAMPLES, "gem.px.json"),
        "--out",
        packOut,
        "--name",
        "Town",
        "--format",
        "rpgmaker",
        "--tile-size",
        "48",
        "--scale",
        "2",
        "--dedupe",
        "--codegen",
        "ts",
        "--manifest",
        "town.manifest.json",
      ]).status,
    ).toBe(0);
    const decPackB = decodePng(readFileSync(join(packOut, "Town_B.png")));
    expect(decPackB.width).toBe(768);
    expect(decPackB.height).toBe(768);
    expect(existsSync(join(packOut, "Town.catalog.ts"))).toBe(true);
    const packManifest = JSON.parse(readFileSync(join(packOut, "town.manifest.json"), "utf8")) as {
      assets: Array<{ name: string; frameSize: [number, number] }>;
    };
    // 重複 gem が --dedupe で 1 件に統合され、48x48×2 の rpg-cottage が [96, 96] と記録されること
    expect(packManifest.assets.length).toBe(2);
    const cottageEntry = packManifest.assets.find((a) => a.name === "rpg-cottage")!;
    expect(cottageEntry.frameSize).toEqual([96, 96]);

    // pack --format rpgmaker にオートタイルを渡すと E_PACK で拒否され rpgmaker-tiles を案内すること
    const packAutoBad = runCli(
      ["pack", join(EXAMPLES, "grass-autotile.px.json"), "--out", packOut, "--format", "rpgmaker"],
      true,
    );
    expect(packAutoBad.status).toBe(1);
    expect(packAutoBad.stderr).toContain("E_PACK");
    expect(packAutoBad.stderr).toContain("rpgmaker-tiles");
  });

  it("handles F1..F4 regressions: frames=1+directions character, --all-directions autotile, --look forwarding, partial directions, dead autotile BFS & variant tileSize", () => {
    // F1-a: canvas.frames=1 + directions + clips.walk でも picture に誤分類されず $name.png (character) が出ること
    const singleFrameWalkPath = join(workDir, "single-frame-walk.px.json");
    writeFileSync(
      singleFrameWalkPath,
      JSON.stringify({
        version: 1,
        canvas: { size: [24, 24], frames: 1, fps: 6, loop: true },
        palette: { body: "#4488cc", hat: "#cc4444" },
        directions: ["down", "left", "right", "up"],
        clips: {
          walk: { frames: 3, fps: 6, loop: true },
        },
        nodes: {
          body: { type: "draw.rect", x: 6, y: 6, w: 12, h: 14, color: "@body" },
          mark: { type: "draw.rect", x: "10 + dirX * 3", y: "8 + dirY * 2 + frame", w: 4, h: 4, color: "@hat" },
          comp: { type: "composite.layers", layers: [{ in: "body" }, { in: "mark" }] },
          out: { type: "output.sheet", in: "comp" },
        },
      }),
      "utf8",
    );
    const sfOut = join(workDir, "sf-out");
    expect(runCli(["render", singleFrameWalkPath, "--format", "rpgmaker", "--out", sfOut]).status).toBe(0);
    expect(existsSync(join(sfOut, "$single-frame-walk.png"))).toBe(true);
    const sfMeta = JSON.parse(readFileSync(join(sfOut, "single-frame-walk.rpgmaker.json"), "utf8")) as {
      kind: string;
      native4Dir: boolean;
    };
    expect(sfMeta.kind).toBe("character");
    expect(sfMeta.native4Dir).toBe(true);

    // F1-b: --all-directions をオートタイルへ渡してもキャラへ誤分類されないこと
    const adWallOut = join(workDir, "ad-wall");
    expect(
      runCli(["render", join(EXAMPLES, "rpg-dungeon-wall.px.json"), "--all-directions", "--format", "rpgmaker", "--out", adWallOut]).status,
    ).toBe(0);
    const adWallMeta = JSON.parse(readFileSync(join(adWallOut, "rpg-dungeon-wall.rpgmaker.json"), "utf8")) as { kind: string };
    expect(adWallMeta.kind).toBe("autotile-wall");

    // F2: --look gb が 4 方向キャラ出力に反映されること
    const lookDefOut = join(workDir, "look-def");
    const lookGbOut = join(workDir, "look-gb");
    expect(runCli(["render", join(EXAMPLES, "hero-4dir.px.json"), "--all-clips", "--format", "rpgmaker", "--out", lookDefOut]).status).toBe(0);
    expect(
      runCli(["render", join(EXAMPLES, "hero-4dir.px.json"), "--all-clips", "--look", "gb", "--format", "rpgmaker", "--out", lookGbOut]).status,
    ).toBe(0);
    expect(
      Buffer.compare(
        readFileSync(join(lookDefOut, "$hero-4dir.png")),
        readFileSync(join(lookGbOut, "$hero-4dir.png")),
      ),
    ).not.toBe(0);

    // F3: 部分方向（left/right のみ）では native4Dir=false + 警告 + 4 行すべて非空で安全フォールバックすること
    const partialDirPath = join(workDir, "partial-dir.px.json");
    writeFileSync(
      partialDirPath,
      JSON.stringify({
        version: 1,
        canvas: { size: [24, 24], frames: 3, fps: 6, loop: true },
        palette: { body: "#55aa66", mark: "#ffffff" },
        directions: ["left", "right"],
        nodes: {
          body: { type: "draw.rect", x: 6, y: 6, w: 12, h: 14, color: "@body" },
          mark: { type: "draw.rect", x: "10 + dirX * 3", y: "8 + frame", w: 3, h: 3, color: "@mark" },
          comp: { type: "composite.layers", layers: [{ in: "body" }, { in: "mark" }] },
          out: { type: "output.sheet", in: "comp" },
        },
      }),
      "utf8",
    );
    const pdOut = join(workDir, "partial-dir-out");
    expect(runCli(["render", partialDirPath, "--format", "rpgmaker", "--out", pdOut]).status).toBe(0);
    const pdMeta = JSON.parse(readFileSync(join(pdOut, "partial-dir.rpgmaker.json"), "utf8")) as {
      native4Dir: boolean;
      warnings?: string[];
    };
    expect(pdMeta.native4Dir).toBe(false);
    expect((pdMeta.warnings ?? []).length).toBeGreaterThan(0);
    const pdDec = decodePng(readFileSync(join(pdOut, "$partial-dir.png")));
    for (let row = 0; row < 4; row++) {
      let opaque = 0;
      for (let y = row * 24; y < (row + 1) * 24; y++) {
        for (let x = 0; x < pdDec.width; x++) {
          if (pdDec.rgba[(y * pdDec.width + x) * 4 + 3]! > 0) opaque++;
        }
      }
      expect(opaque).toBeGreaterThan(0);
    }

    // F4: 到達不能な死ノード (blob47) が wall16 のメタデータ検出を乗っ取らないこと + バリアント別 tileSize
    const deadNodeWallPath = join(workDir, "dead-node-wall.px.json");
    writeFileSync(
      deadNodeWallPath,
      JSON.stringify({
        version: 1,
        canvas: { size: [64, 64], frames: 1, fps: 8 },
        palette: { ink: "#181425", wall: "ramp(#6b6e82, 4)", trim: "ramp(#8c92a8, 4)" },
        nodes: {
          unusedBlob: {
            type: "pattern.autotile",
            layout: "blob47",
            tileSize: 16,
            fillRamp: "@wall",
            edgeRamp: "@trim",
            outlineColor: "@ink",
          },
          activeWall: {
            type: "pattern.autotile",
            layout: "wall16",
            wallStyle: "brick",
            tileSize: 16,
            fillRamp: "@wall",
            edgeRamp: "@trim",
            outlineColor: "@ink",
          },
          out: { type: "output.sheet", in: "activeWall" },
        },
      }),
      "utf8",
    );
    const dnOut = join(workDir, "dead-node-out");
    expect(runCli(["render", deadNodeWallPath, "--format", "rpgmaker", "--out", dnOut]).status).toBe(0);
    const dnMeta = JSON.parse(readFileSync(join(dnOut, "dead-node-wall.rpgmaker.json"), "utf8")) as { kind: string };
    expect(dnMeta.kind).toBe("autotile-wall");

    // F4-b: バリアントごとに tileSize が異なる autotile でも build --all-variants で両バリアントが正常変換・非空出力されること
    const varTilePath = join(workDir, "variant-tilesize.px.json");
    writeFileSync(
      varTilePath,
      JSON.stringify({
        version: 1,
        canvas: { size: [96, 96], frames: 1, fps: 8 },
        palette: { ink: "#181425", wall: "ramp(#6b6e82, 4)", trim: "ramp(#8c92a8, 4)" },
        params: { ts: { type: "int", value: 16 } },
        variants: {
          ts16: { ts: 16 },
          ts24: { ts: 24 },
        },
        nodes: {
          w: {
            type: "pattern.autotile",
            layout: "wall16",
            wallStyle: "brick",
            tileSize: "$ts",
            fillRamp: "@wall",
            edgeRamp: "@trim",
            outlineColor: "@ink",
          },
          out: { type: "output.sheet", in: "w" },
        },
      }),
      "utf8",
    );
    const varTileDir = join(workDir, "var-tile-build");
    mkdirSync(varTileDir, { recursive: true });
    const varTileCfg = join(varTileDir, "pxgraph.config.json");
    writeFileSync(
      varTileCfg,
      JSON.stringify({
        version: 1,
        targets: [
          { name: "vt", kind: "export", inputs: [varTilePath], out: "out", format: "rpgmaker", allVariants: true, tileSize: 48 },
        ],
      }),
      "utf8",
    );
    expect(runCli(["build", varTileCfg]).status).toBe(0);
    for (const v of ["ts16", "ts24"]) {
      const m = JSON.parse(readFileSync(join(varTileDir, `out/variant-tilesize_${v}.rpgmaker.json`), "utf8")) as {
        sourceTileSize: number;
        tileSize: number;
        seamIssues: number;
      };
      expect(m.sourceTileSize).toBe(v === "ts16" ? 16 : 24);
      expect(m.tileSize).toBe(48);
      expect(m.seamIssues).toBe(0);
    }
  });

  it("handles F6, F7, F9, F10, F14, F15 regressions: 5th slot seam validation, --strict warnings, variant overrides, output.sheet.scale, CLI validation & MCP px_export", () => {
    // F6: 5 番目以降のスロットに空タイルがあっても検証が打ち切られず seamIssues > 0 & --strict で失敗すること
    const slot5Out = join(workDir, "slot5-seam");
    const slot5Res = runCli(
      [
        "rpgmaker-tiles",
        "--sheet",
        "A2",
        "--strict",
        "--out",
        slot5Out,
        join(EXAMPLES, "grass-autotile.px.json"),
        join(EXAMPLES, "grass-autotile.px.json"),
        join(EXAMPLES, "grass-autotile.px.json"),
        join(EXAMPLES, "grass-autotile.px.json"),
        emptyTilePath,
      ],
      true,
    );
    expect(slot5Res.status).toBe(1);
    const slot5Meta = JSON.parse(readFileSync(join(slot5Out, "Tileset_A2.rpgmaker.json"), "utf8")) as { seamIssues: number };
    expect(slot5Meta.seamIssues).toBeGreaterThan(0);

    // F7: build --strict が 4 方向キャラの空フレーム警告で失敗すること
    const emptyDirCharPath = join(workDir, "empty-dir-char.px.json");
    writeFileSync(
      emptyDirCharPath,
      JSON.stringify({
        version: 1,
        canvas: { size: [24, 24], frames: 3, fps: 6, loop: true },
        palette: { body: "#4488cc" },
        directions: ["down", "left", "right", "up"],
        nodes: {
          rect: { type: "draw.rect", x: 6, y: 6, w: "if(isUp, 0, 10)", h: "if(isUp, 0, 10)", color: "@body" },
          out: { type: "output.sheet", in: "rect" },
        },
      }),
      "utf8",
    );
    const strictBuildDir = join(workDir, "strict-build");
    mkdirSync(strictBuildDir, { recursive: true });
    const strictCfg = join(strictBuildDir, "pxgraph.config.json");
    writeFileSync(
      strictCfg,
      JSON.stringify({
        version: 1,
        targets: [{ name: "c", kind: "export", inputs: [emptyDirCharPath], out: "out", format: "rpgmaker" }],
      }),
      "utf8",
    );
    expect(runCli(["build", strictCfg, "--strict"], true).status).toBe(1);

    // F9: target.allVariants=true に対し entry.allVariants=false + slot=8 が効くこと、および allVariants=true + slot=10 が連番配置されること
    const varCfgPath = join(workDir, "var-override.rpgmaker.json");
    const varOut = join(workDir, "var-override-out");
    writeFileSync(
      varCfgPath,
      JSON.stringify({
        name: "VarTest",
        tileSize: 48,
        out: varOut,
        allVariants: true,
        sheets: {
          A2: [
            { file: join(EXAMPLES, "grass-autotile.px.json"), allVariants: false, slot: 8 },
            { file: join(EXAMPLES, "grass-autotile.px.json"), allVariants: true, slot: 10 },
          ],
        },
      }),
      "utf8",
    );
    expect(runCli(["rpgmaker-tiles", "--config", varCfgPath]).status).toBe(0);
    const varMeta = JSON.parse(readFileSync(join(varOut, "VarTest_A2.rpgmaker.json"), "utf8")) as {
      placements: Array<{ slotIndex: number }>;
    };
    expect(varMeta.placements.map((p) => p.slotIndex)).toEqual([8, 10, 11, 12, 13]);

    // F10-a: output.sheet に scale: 2, padding: 1 があるオートタイルでも未拡大 rawFrames から 96x144 (48px) へ正しく変換されること
    const scaledSheetAutoPath = join(workDir, "scaled-sheet-auto.px.json");
    writeFileSync(
      scaledSheetAutoPath,
      JSON.stringify({
        version: 1,
        canvas: { size: [192, 64], frames: 1, fps: 8 },
        palette: { ink: "#181425", dirt: "ramp(#8a5a3c, 4)", grass: "ramp(#55a846, 4)" },
        nodes: {
          tiles: {
            type: "pattern.autotile",
            layout: "blob47",
            tileSize: 16,
            fillRamp: "@dirt",
            edgeRamp: "@grass",
            outlineColor: "@ink",
          },
          out: { type: "output.sheet", in: "tiles", scale: 2, paddingPx: 1 },
        },
      }),
      "utf8",
    );
    const ssaOut = join(workDir, "ssa-out");
    expect(runCli(["render", scaledSheetAutoPath, "--format", "rpgmaker", "--out", ssaOut]).status).toBe(0);
    const ssaDec = decodePng(readFileSync(join(ssaOut, "scaled-sheet-auto.rpgmaker.png")));
    expect([ssaDec.width, ssaDec.height]).toEqual([96, 144]);

    // F10-b: render --format rpgmaker で 32->48 ミクセル拒否が未捕捉スタックトレースではなく構造化 ERROR [E_RPGMAKER] になること
    const badRenderRes = runCli(
      ["render", join(EXAMPLES, "cave-stone.px.json"), "--format", "rpgmaker", "--rpg-tile-size", "48", "--out", ssaOut],
      true,
    );
    expect(badRenderRes.status).toBe(1);
    expect(badRenderRes.stderr).toContain("ERROR [E_RPGMAKER]");
    expect(badRenderRes.stderr).toContain("修正方法:");
    expect(badRenderRes.stderr).not.toContain("at convertToRpg");

    // F14: CLI・設定の厳格バリデーションと splitPairSpec（Windows ドライブ文字含む）
    expect(splitPairSpec("C:\\tiles\\top.px.json:D:\\tiles\\wall.px.json")).toEqual([
      "C:\\tiles\\top.px.json",
      "D:\\tiles\\wall.px.json",
    ]);
    expect(splitPairSpec(":wall.px.json")).toBeNull();
    expect(splitPairSpec("top.px.json:")).toBeNull();

    expect(runCli(["rpgmaker-tiles", "--sheet", "A2", "--name", "--strict", join(EXAMPLES, "grass-autotile.px.json")], true).status).toBe(1);
    expect(runCli(["rpgmaker-tiles", "--sheet", "A4", "--pair", ":wall.px.json"], true).status).toBe(1);
    expect(runCli(["rpgmaker-tiles", "--sheet", "A2", "--water", join(EXAMPLES, "grass-autotile.px.json")], true).status).toBe(1);
    expect(runCli(["rpgmaker-tiles", "--sheet", "A2", "--scale", "1.5", join(EXAMPLES, "grass-autotile.px.json")], true).status).toBe(1);

    // 存在しない rpgClip を明示指定した build はエラーになること
    const badClipCfg = join(workDir, "bad-clip.config.json");
    writeFileSync(
      badClipCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "badclip",
            kind: "export",
            inputs: [join(EXAMPLES, "hero-4dir.px.json")],
            out: "out",
            format: "rpgmaker",
            rpgClip: "nonexistent_clip",
          },
        ],
      }),
      "utf8",
    );
    expect(runCli(["build", badClipCfg], true).status).toBe(1);

    // F15: MCP px_export (format="rpgmaker") が hero-4dir を native4Dir=true で出力すること
    const mcpOut = join(workDir, "mcp-rpg");
    const mcpResp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 30,
      method: "tools/call",
      params: {
        name: "px_export",
        arguments: {
          file: join(EXAMPLES, "hero-4dir.px.json"),
          format: "rpgmaker",
          outDir: mcpOut,
          allClips: true,
        },
      },
    });
    expect(mcpResp).not.toBeNull();
    const mcpResult = (mcpResp as { result?: { isError?: boolean } }).result;
    expect(mcpResult?.isError).not.toBe(true);
    const mcpMeta = JSON.parse(readFileSync(join(mcpOut, "hero-4dir.rpgmaker.json"), "utf8")) as {
      native4Dir: boolean;
      clipUsed: string;
    };
    expect(mcpMeta.native4Dir).toBe(true);
    expect(mcpMeta.clipUsed).toBe("walk");
  });
});
