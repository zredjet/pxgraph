import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compileGraphText, PixelBuffer, renderGraph } from "@pxgraph/core";
import { cmdBuild } from "../src/build";
import { BUILD_CACHE_FILENAME } from "../src/build-cache";
import { cmdClean } from "../src/clean";
import { cmdCompare } from "../src/compare";
import { cmdEvolve } from "../src/evolve";
import { buildAsepriteJson, buildGodotSpriteFramesTres, detectPixelMetadata, writeEngineExport, type ExportAssetSheet } from "../src/export";
import { encodeGif } from "../src/gif";
import { cmdLint } from "../src/lint";
import { handleMcpRequest } from "../src/mcp";
import { runPack } from "../src/pack";
import { cmdPart } from "../src/commands/part";
import { decodePng, encodePng } from "../src/png";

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

describe("Phase 34 CLI, Build Cache & MCP v5: compare, lint, clean, part extract, evolve, frameDurations, cache", () => {
  it("propagates canvas.frameDurations to GIF, Aseprite JSON, .aseprite binary, and Godot 4 .tres", () => {
    const dir = makeTmpDir("pxgraph-p34-dur-");
    const graphText = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 3, fps: 10, frameDurations: [100, 300, 50], loop: true },
      nodes: {
        box: { type: "draw.rect", x: "2 + frame * 2", y: 4, w: 6, h: 6, color: "#5fcde4" },
        out: { type: "output.sheet", in: "box" },
      },
    });
    const compiled = compileGraphText(graphText);
    expect(compiled.graph).toBeDefined();
    const g = compiled.graph!;
    const r = renderGraph(g);

    // GIF GCE blocks contain 10cs, 30cs, 5cs delays
    const gif = encodeGif(r.frames, g.canvas.fps, 1, null, true, g.canvas.frameDurations);
    const delays: number[] = [];
    for (let i = 0; i < gif.length - 7; i++) {
      if (gif[i] === 0x21 && gif[i + 1] === 0xf9 && gif[i + 2] === 0x04) {
        delays.push(gif.readUInt16LE(i + 4));
      }
    }
    expect(delays).toEqual([10, 30, 5]);

    const sheet: ExportAssetSheet = {
      name: "bounce",
      source: "bounce.px.json",
      png: encodePng(r.sheet.buffer.width, r.sheet.buffer.height, r.sheet.buffer.rgba),
      width: r.sheet.buffer.width,
      height: r.sheet.buffer.height,
      frameWidth: 16,
      frameHeight: 16,
      scale: 1,
      fps: 10,
      frameDurations: g.canvas.frameDurations,
      loop: true,
      tile: false,
      anchorPx: [8, 15],
      rects: r.sheet.rects,
      rawFrames: r.frames,
    };

    // Aseprite JSON per-frame duration
    const aseJson = JSON.parse(buildAsepriteJson(sheet, "bounce.sheet.png")) as {
      frames: Record<string, { duration: number }>;
    };
    expect(Object.values(aseJson.frames).map((f) => f.duration)).toEqual([100, 300, 50]);

    // Godot 4 SpriteFrames relative duration (100ms = 1.0, 300ms = 3.0, 50ms = 0.5 @ 10fps)
    const godot = buildGodotSpriteFramesTres(sheet, "res://bounce.sheet.png");
    expect(godot).toContain('"duration": 1.0');
    expect(godot).toContain('"duration": 3.0');
    expect(godot).toContain('"duration": 0.5');

    // .aseprite binary writes valid file deterministically
    const aseOut = writeEngineExport(sheet, dir, "aseprite-bin");
    expect(aseOut.files.some((f) => f.endsWith(".aseprite"))).toBe(true);
  });

  it("runs compare (peak & strip), lint, clean, part extract, and evolve deterministically", () => {
    const dir = makeTmpDir("pxgraph-p34-cli-");

    // 1. compare (peak & strip) + 0-byte determinism
    const cmpA = join(dir, "cmp-a.png");
    const cmpB = join(dir, "cmp-b.png");
    expect(cmdCompare([join(EXAMPLES, "sword.px.json"), join(EXAMPLES, "gem.px.json"), "--out", cmpA, "--scale", "3"])).toBe(0);
    expect(cmdCompare([join(EXAMPLES, "sword.px.json"), join(EXAMPLES, "gem.px.json"), "--out", cmpB, "--scale", "3"])).toBe(0);
    expect(readFileSync(cmpA).equals(readFileSync(cmpB))).toBe(true);
    expect(existsSync(join(dir, "cmp-a.light.png"))).toBe(true);
    expect(existsSync(join(dir, "cmp-a.json"))).toBe(true);
    const dec = decodePng(readFileSync(cmpA));
    expect(dec.width).toBeGreaterThan(100);

    const cmpStrip = join(dir, "cmp-strip.png");
    expect(cmdCompare([join(EXAMPLES, "slime.px.json"), "--mode", "strip", "--out", cmpStrip])).toBe(0);
    expect(existsSync(cmpStrip)).toBe(true);
    expect(existsSync(join(dir, "cmp-strip.light.png"))).toBe(true);

    // 2. lint + clean (--write)
    const dirtyFile = join(dir, "dirty.px.json");
    writeFileSync(
      dirtyFile,
      JSON.stringify(
        {
          version: 1,
          canvas: { size: [16, 16], frames: 2, fps: 8, loop: true },
          palette: { used: "#4488cc", unusedCol: "#ff00ff" },
          params: { unusedParam: 5 },
          groups: { g1: { label: "G1", nodes: ["body", "missingNode"] } },
          nodes: {
            orphan: { type: "draw.rect", x: 0, y: 0, w: 2, h: 2, color: "#112233" },
            body: { type: "draw.rect", x: 4, y: 4, w: 8, h: 8, color: "@used" },
            out: { type: "output.sheet", in: "body" },
          },
          layout: { orphan: [0, 0], body: [10, 10], ghost: [99, 99] },
        },
        null,
        2,
      ),
      "utf8",
    );
    expect(cmdLint([dirtyFile, "--strict"])).toBe(1);
    // Dry-run clean leaves file unchanged
    const beforeClean = readFileSync(dirtyFile, "utf8");
    expect(cmdClean([dirtyFile])).toBe(0);
    expect(readFileSync(dirtyFile, "utf8")).toBe(beforeClean);
    // --write cleans all unused nodes/params/palette/layout/group refs
    expect(cmdClean([dirtyFile, "--write"])).toBe(0);
    expect(cmdLint([dirtyFile, "--strict"])).toBe(0);

    // 3. part extract (--auto --write) preserves exact rendered pixels
    const extFile = join(dir, "extractable.px.json");
    writeFileSync(
      extFile,
      JSON.stringify(
        {
          version: 1,
          canvas: { size: [16, 16], frames: 1, fps: 8 },
          palette: { ink: "#181425", main: ["#334466", "#88aacc"] },
          nodes: {
            bg: { type: "draw.rect", x: 1, y: 1, w: 14, h: 14, color: "#223344" },
            p1: { type: "draw.rect", x: 4, y: 4, w: 8, h: 8, ramp: "@main" },
            p2: { type: "pixel.shade", in: "p1" },
            p3: { type: "pixel.outline", in: "p2", color: "@ink" },
            mix: { type: "composite.layers", layers: ["bg", "p3"] },
            out: { type: "output.sheet", in: "mix" },
          },
        },
        null,
        2,
      ),
      "utf8",
    );
    const beforePx = renderGraph(compileGraphText(readFileSync(extFile, "utf8")).graph!).frames[0]!.rgba;
    expect(cmdPart(["extract", extFile, "--auto", "--write"])).toBe(0);
    const afterText = readFileSync(extFile, "utf8");
    expect(afterText).toContain('"parts"');
    const afterPx = renderGraph(compileGraphText(afterText).graph!).frames[0]!.rgba;
    expect(Buffer.from(afterPx).equals(Buffer.from(beforePx))).toBe(true);

    // 4. evolve (--count 4 --seed 7 --save-variants 2) deterministically creates contact sheets & saves variants
    const evolveGraph = join(dir, "gem-copy.px.json");
    writeFileSync(evolveGraph, readFileSync(join(EXAMPLES, "gem.px.json"), "utf8"), "utf8");
    const evolveOut1 = join(dir, "evolve-1");
    const evolveOut2 = join(dir, "evolve-2");
    expect(cmdEvolve([evolveGraph, "--count", "4", "--mutate", "0.35", "--seed", "7", "--out", evolveOut1])).toBe(0);
    expect(cmdEvolve([evolveGraph, "--count", "4", "--mutate", "0.35", "--seed", "7", "--out", evolveOut2, "--save-variants", "2"])).toBe(0);
    expect(
      readFileSync(join(evolveOut1, "gem-copy.evolve.contact.png")).equals(
        readFileSync(join(evolveOut2, "gem-copy.evolve.contact.png")),
      ),
    ).toBe(true);
    const updatedGem = readFileSync(evolveGraph, "utf8");
    expect(updatedGem).toContain('"evolve1"');
    expect(updatedGem).toContain('"evolve2"');
    expect(compileGraphText(updatedGem, { variant: "evolve1" }).graph).toBeDefined();
  });

  it("caches pxgraph build targets by SHA-256 and invalidates on transitive input edit or deleted output", async () => {
    const dir = makeTmpDir("pxgraph-p34-cache-");
    const parentPath = join(dir, "base.px.json");
    const childPath = join(dir, "child.px.json");
    const outDir = join(dir, "out");
    const cfgPath = join(dir, "pxgraph.config.json");

    writeFileSync(
      parentPath,
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 8 },
        params: { col: "#4488cc" },
        nodes: {
          body: { type: "draw.rect", x: 3, y: 3, w: 10, h: 10, color: "$col" },
          out: { type: "output.sheet", in: "body" },
        },
      }),
      "utf8",
    );
    writeFileSync(
      childPath,
      JSON.stringify({
        version: 1,
        extends: "./base.px.json",
        canvas: { size: [16, 16] },
        nodes: {},
      }),
      "utf8",
    );
    writeFileSync(
      cfgPath,
      JSON.stringify({
        version: 1,
        targets: [{ name: "sprites", kind: "export", inputs: ["./child.px.json"], out: "./out", format: "sheet" }],
      }),
      "utf8",
    );

    // 1st run populates cache
    expect(await cmdBuild([cfgPath])).toBe(0);
    const cacheFile = join(dir, BUILD_CACHE_FILENAME);
    expect(existsSync(cacheFile)).toBe(true);
    const sheetPng = join(outDir, "child.sheet.png");
    expect(existsSync(sheetPng)).toBe(true);
    const pngBefore = readFileSync(sheetPng);

    // 2nd run hits cache cleanly
    expect(await cmdBuild([cfgPath])).toBe(0);
    expect(readFileSync(sheetPng).equals(pngBefore)).toBe(true);

    // Deleting output invalidates cache & rebuilds
    unlinkSync(sheetPng);
    expect(await cmdBuild([cfgPath])).toBe(0);
    expect(existsSync(sheetPng)).toBe(true);

    // Editing transitive `extends` parent invalidates cache & updates rendered PNG!
    writeFileSync(
      parentPath,
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 8 },
        params: { col: "#ee4433" },
        nodes: {
          body: { type: "draw.rect", x: 3, y: 3, w: 10, h: 10, color: "$col" },
          out: { type: "output.sheet", in: "body" },
        },
      }),
      "utf8",
    );
    expect(await cmdBuild([cfgPath])).toBe(0);
    expect(readFileSync(sheetPng).equals(pngBefore)).toBe(false);

    // --clean-cache rebuilds cleanly
    expect(await cmdBuild([cfgPath, "--clean-cache"])).toBe(0);
    expect(existsSync(cacheFile)).toBe(true);
  });

  it("exposes MCP v5 (30 tools) including px_compare, px_lint, px_evolve with strict validation", () => {
    const dir = makeTmpDir("pxgraph-p34-mcp-");
    const listResp = handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const tools = (listResp?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.length).toBeGreaterThanOrEqual(30);
    for (const name of ["px_compare", "px_lint", "px_evolve"]) {
      expect(tools.some((t) => t.name === name)).toBe(true);
    }

    // px_compare returns image + JSON
    const cmpResp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "px_compare",
        arguments: {
          inputs: [join(EXAMPLES, "sword.px.json"), join(EXAMPLES, "gem.px.json")],
          outPath: join(dir, "mcp-cmp.png"),
        },
      },
    });
    const cmpRes = cmpResp?.result as { isError?: boolean; content: Array<{ type: string }> };
    expect(cmpRes.isError).toBeUndefined();
    expect(cmpRes.content.some((c) => c.type === "image")).toBe(true);

    // px_lint returns JSON report
    const lintResp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "px_lint", arguments: { inputs: [join(EXAMPLES, "gem.px.json")] } },
    });
    const lintRes = lintResp?.result as { isError?: boolean; content: Array<{ text?: string }> };
    expect(lintRes.isError).toBeUndefined();
    expect(JSON.parse(lintRes.content[0]!.text!).ok).toBe(true);

    // px_evolve returns image + JSON
    const evResp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "px_evolve", arguments: { file: join(EXAMPLES, "gem.px.json"), count: 3, outDir: join(dir, "ev") } },
    });
    const evRes = evResp?.result as { isError?: boolean; content: Array<{ type: string }> };
    expect(evRes.isError).toBeUndefined();
    expect(evRes.content.some((c) => c.type === "image")).toBe(true);

    // Strict arg validation rejects unknown keys
    const badResp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "px_lint", arguments: { inputs: [join(EXAMPLES, "gem.px.json")], bogus: true } },
    });
    expect((badResp?.result as { isError?: boolean }).isError).toBe(true);

    // Explicit 31-tool name set + server version 0.34.0
    const initResp = handleMcpRequest({ jsonrpc: "2.0", id: 6, method: "initialize" });
    expect((initResp?.result as { serverInfo: { version: string } }).serverInfo.version).toBe("0.34.0");
    const expectedTools = [
      "px_nodes", "px_validate", "px_render", "px_score", "px_set", "px_diff", "px_check_world",
      "px_sweep", "px_recolor", "px_export", "px_trace", "px_import_fx", "px_compose",
      "px_optimize_tiles", "px_critique", "px_decompose", "px_export_rom", "px_ingest",
      "px_prompt_pack", "px_scene_inspect", "px_rpgmaker_tiles", "px_rpgmaker_chars",
      "px_rpgmaker_icons", "px_rpgmaker_faces", "px_rpgmaker_window", "px_rpgmaker_sv_actor",
      "px_rpgmaker_tier4", "px_compare", "px_lint", "px_evolve", "px_transitions",
      "px_redline", "px_harmony",
    ];
    expect(tools.map((t) => t.name)).toEqual(expectedTools);
  });

  it("propagates clip/canvas frameDurations end-to-end across build --all-clips, pack, aseprite-bin headers, and skips disabled metadata", async () => {
    const dir = makeTmpDir("pxgraph-p34-e2e-dur-");
    const heroPath = join(dir, "hero.px.json");
    writeFileSync(
      heroPath,
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 2, fps: 10, frameDurations: [120, 280], loop: true },
        clips: {
          slow: { frames: 2, fps: 10, frameDurations: [300, 50] },
          inheritDur: { frames: 2, fps: 10 },
        },
        nodes: {
          box: { type: "draw.rect", x: "2 + frame * 2", y: 4, w: 6, h: 6, color: "#5fcde4" },
          out: { type: "output.sheet", in: "box" },
        },
      }),
      "utf8",
    );

    // 1. build with allClips: true + aseprite preserves [300, 50, 120, 280]
    const cfgPath = join(dir, "pxgraph.config.json");
    writeFileSync(
      cfgPath,
      JSON.stringify({
        version: 1,
        targets: [
          { name: "ase", kind: "export", inputs: ["./hero.px.json"], out: "./out-ase", format: "aseprite", allClips: true },
          { name: "asebin", kind: "export", inputs: ["./hero.px.json"], out: "./out-bin", format: "aseprite-bin", allClips: true },
        ],
      }),
      "utf8",
    );
    expect(await cmdBuild([cfgPath])).toBe(0);
    const aseJson = JSON.parse(readFileSync(join(dir, "out-ase", "hero.aseprite.json"), "utf8")) as {
      frames: Record<string, { duration: number }>;
    };
    expect(Object.values(aseJson.frames).map((f) => f.duration)).toEqual([300, 50, 120, 280]);

    // Verify actual .aseprite binary frame header duration bytes!
    const bin = readFileSync(join(dir, "out-bin", "hero.aseprite"));
    const readDurs: number[] = [];
    let offset = 128;
    const frameCount = bin.readUInt16LE(6);
    for (let i = 0; i < frameCount; i++) {
      const fSize = bin.readUInt32LE(offset);
      readDurs.push(bin.readUInt16LE(offset + 8));
      offset += fSize;
    }
    expect(readDurs).toEqual([300, 50, 120, 280]);

    // 2. pack with allClips preserves durations too
    const packOut = join(dir, "out-pack");
    const packRes = runPack({
      inputs: [heroPath],
      outDir: packOut,
      atlasName: "mega",
      format: "aseprite",
      dedupe: false,
      padding: 1,
      powerOfTwo: false,
      maxSize: 512,
      allClips: true,
      allVariants: false,
    });
    const packAse = JSON.parse(readFileSync(packRes.dataFile, "utf8")) as {
      frames: Record<string, { duration: number }>;
    };
    expect(Object.values(packAse.frames).map((f) => f.duration)).toEqual([300, 50, 120, 280]);

    // 3. detectPixelMetadata ignores disabled draw.nineSlice
    const disabledUi = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16] },
        nodes: {
          panel: { type: "draw.nineSlice", w: 16, h: 16, slice: 4, borderPx: 2, frameColor: "#8899aa", fillColor: "#223344", disabled: true },
          out: { type: "output.sheet", in: "panel" },
        },
      }),
    ).graph!;
    expect(detectPixelMetadata(disabledUi).nineSlice).toBeUndefined();
  });

  it("handles cross-directory extends images, scene tilesets, Godot project discovery, cache collisions, and out: '.' safely", async () => {
    const dir = makeTmpDir("pxgraph-p34-cache-adv-");
    const baseSub = join(dir, "base");
    mkdirSync(baseSub, { recursive: true });

    // Create 1x1 red PNG at dir/tile.png (next to entry graph, NOT inside base/)
    const make1x1 = (r: number, g: number, b: number) => {
      const buf = new PixelBuffer(4, 4);
      for (let i = 0; i < buf.rgba.length; i += 4) {
        buf.rgba[i] = r;
        buf.rgba[i + 1] = g;
        buf.rgba[i + 2] = b;
        buf.rgba[i + 3] = 255;
      }
      return encodePng(4, 4, buf.rgba);
    };
    const tilePng = join(dir, "tile.png");
    writeFileSync(tilePng, make1x1(255, 0, 0));

    writeFileSync(
      join(baseSub, "parent.px.json"),
      JSON.stringify({
        version: 1,
        canvas: { size: [4, 4] },
        nodes: {
          img: { type: "image.load", file: "tile.png" },
          out: { type: "output.sheet", in: "img" },
        },
      }),
      "utf8",
    );
    writeFileSync(
      join(dir, "hero.px.json"),
      JSON.stringify({
        version: 1,
        extends: "./base/parent.px.json",
        nodes: {},
      }),
      "utf8",
    );

    const cfgPath = join(dir, "pxgraph.config.json");
    writeFileSync(
      cfgPath,
      JSON.stringify({
        version: 1,
        targets: [
          { name: "hero", kind: "export", inputs: ["./hero.px.json"], out: "./out", format: "godot" },
        ],
      }),
      "utf8",
    );

    // 1. Initial build + cross-dir image mutation invalidates cache
    expect(await cmdBuild([cfgPath])).toBe(0);
    const outPng = join(dir, "out", "hero.sheet.png");
    const beforeImg = readFileSync(outPng);
    writeFileSync(tilePng, make1x1(0, 255, 0));
    expect(await cmdBuild([cfgPath])).toBe(0);
    expect(readFileSync(outPng).equals(beforeImg)).toBe(false);

    // 2. Adding project.godot invalidates cache & updates res:// path
    const tresPath = join(dir, "out", "hero.tres");
    expect(readFileSync(tresPath, "utf8")).toContain("res://hero.sheet.png");
    writeFileSync(join(dir, "project.godot"), "[application]\n", "utf8");
    expect(await cmdBuild([cfgPath])).toBe(0);
    expect(readFileSync(tresPath, "utf8")).toContain("res://out/hero.sheet.png");

    // 3. Rejects cache path collision with manifest & unknown build flags
    const badCfg = join(dir, "bad.config.json");
    writeFileSync(
      badCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "collide",
            kind: "export",
            inputs: ["./hero.px.json"],
            out: "./out2",
            format: "sheet",
            manifest: `../${BUILD_CACHE_FILENAME}`,
          },
        ],
      }),
      "utf8",
    );
    expect(await cmdBuild([badCfg])).toBe(1);
    expect(await cmdBuild([cfgPath, "--no-cahce"])).toBe(1);

    // 4. Exclusive out: "." does not loop-invalidate by hashing .pxgraph-cache.json
    const dotDir = makeTmpDir("pxgraph-p34-dot-");
    writeFileSync(
      join(dotDir, "dot.px.json"),
      JSON.stringify({
        version: 1,
        canvas: { size: [8, 8] },
        nodes: {
          a: { type: "draw.rect", x: 1, y: 1, w: 6, h: 6, color: "#4488cc" },
          out: { type: "output.sheet", in: "a" },
        },
      }),
      "utf8",
    );
    const dotCfg = join(dotDir, "pxgraph.config.json");
    writeFileSync(
      dotCfg,
      JSON.stringify({
        version: 1,
        targets: [{ name: "dot", kind: "export", inputs: ["./dot.px.json"], out: ".", format: "sheet" }],
      }),
      "utf8",
    );
    expect(await cmdBuild([dotCfg])).toBe(0);
    const cacheDoc = JSON.parse(readFileSync(join(dotDir, BUILD_CACHE_FILENAME), "utf8")) as {
      targets: { dot: { outputs: Record<string, string> } };
    };
    expect(Object.keys(cacheDoc.targets.dot.outputs).some((p) => p.endsWith(BUILD_CACHE_FILENAME))).toBe(false);

    // 5. Scene tilesets edit invalidates rpgmaker-battleback cache!
    const sceneDir = makeTmpDir("pxgraph-p34-scene-cache-");
    const tileGraph = join(sceneDir, "grass.px.json");
    writeFileSync(
      tileGraph,
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], tile: true },
        nodes: {
          g: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "#228833" },
          out: { type: "output.sheet", in: "g" },
        },
      }),
      "utf8",
    );
    const scenePath = join(sceneDir, "field.scene.px.json");
    writeFileSync(
      scenePath,
      JSON.stringify({
        version: 1,
        canvas: { size: [64, 64] },
        tileSize: 16,
        tilesets: { g: { graph: "./grass.px.json", mode: "single" } },
        tilemaps: [{ name: "ground", z: 0, legend: { g: "g" }, rows: ["gggg", "gggg", "gggg", "gggg"] }],
      }),
      "utf8",
    );
    const sceneCfg = join(sceneDir, "pxgraph.config.json");
    writeFileSync(
      sceneCfg,
      JSON.stringify({
        version: 1,
        targets: [{ name: "bb", kind: "rpgmaker-battleback", file: "./field.scene.px.json", out: "./out", layer: 1 }],
      }),
      "utf8",
    );
    expect(await cmdBuild([sceneCfg])).toBe(0);
    const bbPng = join(sceneDir, "out", "bb.png");
    const bbBefore = readFileSync(bbPng);
    writeFileSync(
      tileGraph,
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], tile: true },
        nodes: {
          g: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "#aa33cc" },
          out: { type: "output.sheet", in: "g" },
        },
      }),
      "utf8",
    );
    expect(await cmdBuild([sceneCfg])).toBe(0);
    expect(readFileSync(bbPng).equals(bbBefore)).toBe(false);
  });

  it("prevents data loss in compare, clean (base protection & extends children), part extract (inherited ID collision), and evolve (non-clobbering variants)", () => {
    const dir = makeTmpDir("pxgraph-p34-safety-");

    // 1. compare refuses overwriting transitive image.load PNG and .json / .px.png outputs
    const srcPng = join(dir, "tile.png");
    const pBuf = new PixelBuffer(4, 4);
    pBuf.rgba.fill(200);
    const origPngBytes = encodePng(4, 4, pBuf.rgba);
    writeFileSync(srcPng, origPngBytes);
    const imgGraph = join(dir, "hero.px.json");
    writeFileSync(
      imgGraph,
      JSON.stringify({
        version: 1,
        canvas: { size: [4, 4] },
        nodes: {
          img: { type: "image.load", file: "tile.png" },
          out: { type: "output.sheet", in: "img" },
        },
      }),
      "utf8",
    );
    expect(cmdCompare([imgGraph, "--out", srcPng])).toBe(1);
    expect(readFileSync(srcPng).equals(origPngBytes)).toBe(true);
    expect(cmdCompare([imgGraph, "--out", join(dir, "grid.json")])).toBe(1);
    expect(cmdCompare([imgGraph, "--out", join(dir, "hero.px.png")])).toBe(1);

    // 2. clean --write protects base graph extended by child, and preserves child's inherited layout/groups without local nodes
    const basePath = join(dir, "base.px.json");
    const childPath = join(dir, "child.px.json");
    writeFileSync(
      basePath,
      JSON.stringify({
        version: 1,
        canvas: { size: [8, 8] },
        params: { accent: "#ff0000" },
        nodes: {
          a: { type: "draw.rect", x: 0, y: 0, w: 8, h: 8, color: "#224466" },
          b: { type: "draw.rect", x: 0, y: 0, w: 8, h: 8, color: "$accent" },
          out: { type: "output.sheet", in: "a" },
        },
      }),
      "utf8",
    );
    writeFileSync(
      childPath,
      JSON.stringify({
        version: 1,
        extends: "./base.px.json",
        layout: { a: [10, 20] },
        groups: { g: { label: "G", nodes: ["a"] } },
        nodes: { out: { in: "b" } },
      }),
      "utf8",
    );
    expect(cmdClean([dir, "--write"])).toBe(0);
    // Child MUST still compile and retain layout.a & groups.g!
    const childAfter = readFileSync(childPath, "utf8");
    expect(childAfter).toContain('"a"');
    expect(childAfter).toContain('"groups"');
    const childRecheck = compileGraphText(childAfter, {
      basePath: childPath,
      loadGraph: (rel) => ({ text: readFileSync(join(dir, rel), "utf8"), resolvedPath: join(dir, rel) }),
    });
    expect(childRecheck.graph).toBeDefined();

    // 3. part extract on extends child does not overwrite inherited node `b`
    const extChildPath = join(dir, "extchild.px.json");
    writeFileSync(
      extChildPath,
      JSON.stringify({
        version: 1,
        extends: "./base.px.json",
        nodes: {
          c: { type: "draw.rect", x: 0, y: 0, w: 8, h: 8, color: "#0000ff" },
          out: { in: "b" },
        },
      }),
      "utf8",
    );
    const loadBase = (rel: string) => ({ text: readFileSync(join(dir, rel), "utf8"), resolvedPath: join(dir, rel) });
    const pxBefore = renderGraph(compileGraphText(readFileSync(extChildPath, "utf8"), { loadGraph: loadBase }).graph!).frames[0]!.rgba;
    expect(cmdPart(["extract", extChildPath, "b", "--nodes", "c", "--write"])).toBe(0);
    const pxAfter = renderGraph(compileGraphText(readFileSync(extChildPath, "utf8"), { loadGraph: loadBase }).graph!).frames[0]!.rgba;
    expect(Buffer.from(pxAfter).equals(Buffer.from(pxBefore))).toBe(true);

    // 4. evolve --save-variants does not overwrite existing authored `evolve1` and works on inherited params
    const evChildPath = join(dir, "evchild.px.json");
    writeFileSync(
      evChildPath,
      JSON.stringify({
        version: 1,
        extends: "./base.px.json",
        variants: { evolve1: { accent: "#123456" } },
        nodes: { out: { in: "b" } },
      }),
      "utf8",
    );
    expect(cmdEvolve([evChildPath, "--count", "2", "--save-variants", "1", "--out", join(dir, "evout")])).toBe(0);
    const evAfter = JSON.parse(readFileSync(evChildPath, "utf8")) as { variants: Record<string, Record<string, string>> };
    expect(evAfter.variants.evolve1?.accent).toBe("#123456");
    expect(evAfter.variants.evolve2).toBeDefined();
  });
});
