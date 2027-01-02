import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PixelBuffer,
  analyzeHd2dChannels,
  assembleGenericImage,
  assembleRpgMakerBattleback,
  compileGraphText,
  critiqueRender,
  extractHd2dChannels,
  lintGraphText,
  renderGraph,
  renderHd2dLitPreview,
  resolveVariantNameTemplate,
  scaleGenericImageChannel,
} from "@pxgraph/core";
import { cmdBuild } from "../src/build";
import { buildHd2dChannelsContactSheet } from "../src/contact";
import { cmdPack } from "../src/pack";
import { decodePng, encodePng } from "../src/png";
import { cmdRpgMakerSvActor } from "../src/features/rpgmaker/tier3";
import { runRpgMakerEnemiesJob } from "../src/features/rpgmaker/tier4";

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

describe("Tri-Review Core Regressions (Batch 1)", () => {
  it("imageExport: flat normals over bgColor (zero mixel halo), single-axis contain scaling, padPx clipping, and fit='none' warning", () => {
    // 1) bgColor + hd2dChannels keeps flat [128,128,255] normals on background & borders
    const src2 = new PixelBuffer(2, 2);
    src2.setPixel(1, 1, [220, 140, 80, 255], 0, 200);
    const resBg = assembleGenericImage(src2, {
      name: "bg_norm",
      source: "bg_norm.px.json",
      scale: 3,
      bgColor: "#ffffff",
      hd2dChannels: true,
    });
    const ch = extractHd2dChannels(resBg.buffer);
    // Top-left 3x3 scaled background block must be strictly flat [128,128,255] with no 1px mixel border
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        const p = (y * ch.normal.width + x) * 4;
        expect([ch.normal.rgba[p], ch.normal.rgba[p + 1], ch.normal.rgba[p + 2]]).toEqual([128, 128, 255]);
      }
    }

    // 2) Single-axis width-only / height-only with fit="contain" scales properly
    const src4x2 = new PixelBuffer(4, 2);
    for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) src4x2.setPixel(x, y, [100, 150, 200, 255]);
    const wOnly = assembleGenericImage(src4x2, { name: "w", source: "w.px.json", width: 12, fit: "contain" });
    expect(wOnly.scale).toBe(3);
    expect([wOnly.buffer.width, wOnly.buffer.height]).toEqual([12, 6]);
    const hOnly = assembleGenericImage(src4x2, { name: "h", source: "h.px.json", height: 10, fit: "contain" });
    expect(hOnly.scale).toBe(5);
    expect([hOnly.buffer.width, hOnly.buffer.height]).toEqual([20, 10]);

    // 3) padPx is strictly respected as untouched border in cover & tile
    const covPad = assembleGenericImage(src4x2, {
      name: "cov",
      source: "cov.px.json",
      width: 8,
      height: 8,
      padPx: 1,
      fit: "cover",
    });
    const tilePad = assembleGenericImage(src4x2, {
      name: "til",
      source: "til.px.json",
      width: 8,
      height: 8,
      padPx: 1,
      fit: "tile",
    });
    for (const buf of [covPad.buffer, tilePad.buffer]) {
      // Every outer 1px border pixel must remain transparent (alpha === 0)
      for (let x = 0; x < 8; x++) {
        expect(buf.rgba[(0 * 8 + x) * 4 + 3]).toBe(0);
        expect(buf.rgba[(7 * 8 + x) * 4 + 3]).toBe(0);
      }
      for (let y = 0; y < 8; y++) {
        expect(buf.rgba[(y * 8 + 0) * 4 + 3]).toBe(0);
        expect(buf.rgba[(y * 8 + 7) * 4 + 3]).toBe(0);
      }
    }
    // Rejects padPx leaving zero usable interior
    expect(() =>
      assembleGenericImage(src4x2, { name: "badpad", source: "x.px.json", width: 8, height: 8, padPx: 4 }),
    ).toThrow(/padPx/);

    // 4) scaleGenericImageChannel composites semi-alpha consistently with opaque bgFill & respects padPx
    const semiSrc = new PixelBuffer(2, 2);
    semiSrc.setPixel(0, 0, [140, 130, 250, 128]);
    const scaledCh = scaleGenericImageChannel(
      semiSrc,
      6,
      6,
      2,
      "contain",
      [0, 0, 2, 2],
      [1, 1],
      false,
      true,
      [128, 128, 255, 255],
      1,
    );
    expect(scaledCh.rgba[(1 * 6 + 1) * 4 + 3]).toBe(255); // alpha stays 255 over opaque bg
    expect(scaledCh.rgba[(0 * 6 + 0) * 4 + 3]).toBe(255); // outer pad stays bg fill

    // 5) fit: "none" warns when content overflows target box
    const bigSrc = new PixelBuffer(16, 16);
    bigSrc.setPixel(0, 0, [255, 0, 0, 255]);
    const noneOver = assembleGenericImage(bigSrc, { name: "ov", source: "ov.px.json", width: 8, height: 8, fit: "none" });
    expect(noneOver.warnings.some((w) => w.includes("切り取られます"))).toBe(true);
  });

  it("hd2dAudit & resolveVariantNameTemplate: dimension checks, bounded ratios, occluder cleanup, and safe $-free single-pass templates", () => {
    // 1) Dimension mismatch throws
    const a8 = new PixelBuffer(8, 8);
    const b1 = new PixelBuffer(1, 1);
    expect(() => analyzeHd2dChannels(a8, b1, a8, a8)).toThrow(/寸法/);
    expect(() => renderHd2dLitPreview(a8, b1, a8, a8)).toThrow(/寸法/);

    // 2) Ratios stay <= 1.0 even when normal surfacePixels < albedoOpaquePixels
    const alb = new PixelBuffer(8, 8);
    const nor = new PixelBuffer(8, 8);
    const emi = new PixelBuffer(8, 8);
    const spc = new PixelBuffer(8, 8);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        alb.setPixel(x, y, [120, 140, 180, 255]);
        emi.setPixel(x, y, [255, 200, 100, 255]);
        spc.setPixel(x, y, [200, 200, 200, 255]);
        if (y < 4) nor.setPixel(x, y, [140, 120, 255, 255]);
      }
    }
    const audit = analyzeHd2dChannels(alb, nor, emi, spc);
    expect(audit.emissiveRatio).toBeLessThanOrEqual(1);
    expect(audit.specularBoostedRatio).toBeLessThanOrEqual(1);
    expect(audit.emissiveRatio).toBe(1);

    // 3) Opaque black occluder [0,0,0,255] does NOT pollute lit preview emissiveMap
    const occEmi = new PixelBuffer(8, 8);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) occEmi.setPixel(x, y, [0, 0, 0, 255]);
    const lit = renderHd2dLitPreview(alb, nor, occEmi, spc);
    expect(lit.emissiveMap.some((v) => v > 0)).toBe(false);

    // 4) resolveVariantNameTemplate: preserves $$ / $& literally, prevents double-substitution, rejects missing variant & path traversal
    expect(
      resolveVariantNameTemplate("{atlas}_{variant}", { atlas: "$$Hero", variant: "blue", index: 0, total: 2 }),
    ).toBe("$$Hero_blue");
    expect(
      resolveVariantNameTemplate("{atlas}_{variant}", { atlas: "$&Hero", variant: "blue", index: 0, total: 2 }),
    ).toBe("$&Hero_blue");
    expect(
      resolveVariantNameTemplate("{atlas}_{variant}", { atlas: "Foo_{variant}", variant: "bar", index: 0, total: 2 }),
    ).toBe("Foo_{variant}_bar");
    expect(() =>
      resolveVariantNameTemplate("HD2D_{variant}", { atlas: "Hero", index: 0, total: 1 }),
    ).toThrow(/バリアント/);
    expect(() =>
      resolveVariantNameTemplate("../{atlas}", { atlas: "Hero", index: 0, total: 1 }),
    ).toThrow(/不正/);
  });

  it("critiqueRender: audits frames beyond frame 0, filters hd2d.warnings with lintIgnore, and wraps tile normals", () => {
    // 1) Multi-frame animation that only floods emissive on frame 1 MUST still trigger W_HD2D_EMISSIVE_FLOOD
    const animFlood = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 2, fps: 4, loop: true },
      palette: { glow: "#ffee44" },
      nodes: {
        box: { type: "draw.rect", x: 3, y: 3, w: 10, h: 10, color: "@glow" },
        em: { type: "pixel.glow", in: "box", color: "@glow", radius: 1, intensity: "frame" },
        out: { type: "output.sheet", in: "em", emissive: true },
      },
    });
    const compAnim = compileGraphText(animFlood);
    expect(compAnim.graph).toBeDefined();
    const critAnim = critiqueRender(compAnim.graph!, renderGraph(compAnim.graph!));
    expect(critAnim.findings.some((f) => f.code === "W_HD2D_EMISSIVE_FLOOD" && f.frame === 1)).toBe(true);
    expect(critAnim.hd2d?.warnings.some((w) => w.code === "W_HD2D_EMISSIVE_FLOOD")).toBe(true);

    // 2) lintIgnore clears BOTH findings AND hd2d.warnings (while keeping emissiveRatio measurement)
    const suppressed = JSON.stringify({
      version: 1,
      lintIgnore: ["W_HD2D_EMISSIVE_FLOOD"],
      canvas: { size: [16, 16], frames: 2, fps: 4, loop: true },
      palette: { glow: "#ffee44" },
      nodes: {
        box: { type: "draw.rect", x: 3, y: 3, w: 10, h: 10, color: "@glow" },
        em: { type: "pixel.glow", in: "box", color: "@glow", radius: 1, intensity: "frame" },
        out: { type: "output.sheet", in: "em", emissive: true },
      },
    });
    const compSup = compileGraphText(suppressed);
    const critSup = critiqueRender(compSup.graph!, renderGraph(compSup.graph!));
    expect(critSup.hd2d!.emissiveRatio).toBeGreaterThanOrEqual(0.65);
    expect(critSup.findings.some((f) => f.code === "W_HD2D_EMISSIVE_FLOOD")).toBe(false);
    expect(critSup.hd2d!.warnings).toHaveLength(0);

    // 3) Fallback normal map in critique respects canvas.tile=true (flat full tile => 0% normal variance)
    const flatTile = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 1, tile: true },
      palette: { c: "#8899aa" },
      nodes: {
        box: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "@c", profile: "flat" },
        em: { type: "pixel.glow", in: "box", color: "@c", radius: 1, intensity: 0.5 },
        out: { type: "output.sheet", in: "em", emissive: true },
      },
    });
    const compTile = compileGraphText(flatTile);
    const critTile = critiqueRender(compTile.graph!, renderGraph(compTile.graph!));
    expect(critTile.hd2d?.normalVarianceRatio).toBe(0);
  });

  it("expr.ts: avoids false positive on clamp(24,0,w), catches clamp(0,$x,10), mod(x,0), static if folding, and exact paths", () => {
    const graphJson = JSON.stringify({
      version: 1,
      canvas: { size: [24, 24], frames: 4, fps: 8, loop: true },
      palette: { ink: "#ffffff" },
      params: { x: { type: "number", value: 5 } },
      vars: {
        validCap: "clamp(24, 0, w)",
        badSwap1: "clamp(4, 24, frame)",
        badSwap2: "clamp(0, $x, 10)",
        badRangeRev: "clamp(frame, 20, 4)",
        badRangeDeg: "clamp(frame, 8, 8)",
        badModZero: "mod(frame, 0)",
        badIfDiv: "1 / if(1, 0, frame)",
        badIfLerp: "lerp(0, 1, if(0, frame, -5))",
      },
      nodes: {
        dot: {
          type: "draw.ellipse",
          x: "round($validCap + $badSwap1 + $badSwap2 + $badRangeRev + $badRangeDeg + $badModZero + $badIfDiv + $badIfLerp) * 0 + 8",
          y: 8,
          w: 6,
          h: 6,
          color: "@ink",
        },
        out: { type: "output.sheet", in: "dot" },
      },
    });

    const comp = compileGraphText(graphJson);
    expect(comp.graph).toBeDefined();
    const byPath = (p: string) => comp.issues.filter((i) => i.path === p).map((i) => i.code);
    expect(byPath("vars.validCap")).toEqual([]);
    expect(byPath("vars.badSwap1")).toEqual(["W_EXPR_CLAMP_ORDER"]);
    expect(byPath("vars.badSwap2")).toEqual(["W_EXPR_CLAMP_ORDER"]);
    expect(byPath("vars.badRangeRev")).toEqual(["W_EXPR_CLAMP_RANGE"]);
    expect(byPath("vars.badRangeDeg")).toEqual(["W_EXPR_CLAMP_RANGE"]);
    expect(byPath("vars.badModZero")).toEqual(["W_EXPR_DIV_ZERO"]);
    expect(byPath("vars.badIfDiv")).toEqual(["W_EXPR_DIV_ZERO"]);
    expect(byPath("vars.badIfLerp")).toEqual(["W_EXPR_LERP_RANGE"]);
  });

  it("L_LAYER_OCCLUDED: catches dither@opacity=1, parts, and extends; avoids false positives on offset/visible=0/alpha=0/inherited threshold", () => {
    const dir = makeTmpDir("pxgraph-tri-lint-");

    // 1) dither="bayer4" with default opacity=1 STILL occludes -> MUST warn
    const ditherOpaque = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 1 },
      palette: { bg: "#1a2b3c", grain: ["#334455", "#556677"] },
      nodes: {
        base: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "@bg" },
        noise: { type: "pattern.noise", ramp: "@grain", scale: 2, seed: 1 },
        comp: { type: "composite.layers", layers: [{ in: "base" }, { in: "noise", dither: "bayer4" }] },
        out: { type: "output.sheet", in: "comp" },
      },
    });
    expect(lintGraphText(ditherOpaque).issues.some((i) => i.code === "L_LAYER_OCCLUDED")).toBe(true);

    // 2) offset / visible="0" / transparent color / hidden lower layer -> MUST NOT warn
    for (const variant of [
      { noise: { ramp: "@grain" }, lower: {}, upper: { offset: [8, 0] } },
      { noise: { ramp: "@grain" }, lower: {}, upper: { visible: "0" } },
      { noise: { color: "#ffffff00" }, lower: {}, upper: {} },
      { noise: { ramp: "@grain" }, lower: { visible: false }, upper: {} },
    ]) {
      const g = JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 1 },
        palette: { bg: "#1a2b3c", grain: ["#334455", "#556677"] },
        nodes: {
          base: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "@bg" },
          noise: { type: "pattern.noise", scale: 2, seed: 1, ...variant.noise },
          comp: {
            type: "composite.layers",
            layers: [
              { in: "base", ...variant.lower },
              { in: "noise", ...variant.upper },
            ],
          },
          out: { type: "output.sheet", in: "comp" },
        },
      });
      expect(lintGraphText(g).issues.some((i) => i.code === "L_LAYER_OCCLUDED")).toBe(false);
    }

    // 3) extends: parent sets threshold=0.4, child overrides seed -> NO false positive
    const parentPath = join(dir, "parent.px.json");
    const childPath = join(dir, "child.px.json");
    writeFileSync(
      parentPath,
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 1 },
        palette: { bg: "#1a2b3c", grain: ["#334455", "#556677"] },
        nodes: {
          base: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "@bg" },
          noise: { type: "pattern.noise", ramp: "@grain", scale: 2, threshold: 0.4, seed: 1 },
          comp: { type: "composite.layers", layers: ["base", "noise"] },
          out: { type: "output.sheet", in: "comp" },
        },
      }),
      "utf8",
    );
    writeFileSync(
      childPath,
      JSON.stringify({
        version: 1,
        extends: "./parent.px.json",
        nodes: {
          noise: { type: "pattern.noise", seed: 9 },
        },
      }),
      "utf8",
    );
    const loadGraph = (rel: string) => {
      const full = resolve(dir, rel);
      return existsSync(full) ? { text: readFileSync(full, "utf8"), resolvedPath: full } : { error: "not found" };
    };
    expect(
      lintGraphText(readFileSync(childPath, "utf8"), { basePath: childPath, loadGraph }).issues.some(
        (i) => i.code === "L_LAYER_OCCLUDED",
      ),
    ).toBe(false);

    // 4) parts: opaque pattern.noise inside instantiated part DOES warn
    const partGraph = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 1 },
      palette: { bg: "#1a2b3c", grain: ["#334455", "#556677"] },
      parts: {
        badPart: {
          inputs: ["base"],
          out: "c",
          nodes: {
            n: { type: "pattern.noise", ramp: "@grain", scale: 2, seed: 1 },
            c: { type: "composite.layers", layers: ["base", "n"] },
          },
        },
      },
      nodes: {
        base: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "@bg" },
        p: { type: "part.badPart", base: "base" },
        out: { type: "output.sheet", in: "p" },
      },
    });
    expect(lintGraphText(partGraph).issues.some((i) => i.code === "L_LAYER_OCCLUDED")).toBe(true);
  });

  it("extends allowBottomEdge:false revocation, lintIgnore merge, and battleback square/single-axis/disjoint safeRect", () => {
    const dir = makeTmpDir("pxgraph-tri-ext-");
    const basePath = join(dir, "base.px.json");
    const childPath = join(dir, "child.px.json");
    writeFileSync(
      basePath,
      JSON.stringify({
        version: 1,
        lintIgnore: ["W_ORPHAN_PIXEL"],
        canvas: { size: [16, 16], frames: 1, fps: 1, allowEdges: ["bottom"] },
        palette: { body: "#cc6644" },
        nodes: {
          body: { type: "draw.rect", x: 4, y: 8, w: 8, h: 8, color: "@body" },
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
        lintIgnore: ["W_SEMI_ALPHA"],
        canvas: { allowBottomEdge: false },
        nodes: {},
      }),
      "utf8",
    );
    const loadGraph = (rel: string) => {
      const full = resolve(dir, rel);
      return existsSync(full) ? { text: readFileSync(full, "utf8"), resolvedPath: full } : { error: "not found" };
    };
    const comp = compileGraphText(readFileSync(childPath, "utf8"), { basePath: childPath, loadGraph });
    expect(comp.graph).toBeDefined();
    // Both parent and child lintIgnore entries merged
    expect(comp.graph!.lintIgnore).toContain("W_ORPHAN_PIXEL");
    expect(comp.graph!.lintIgnore).toContain("W_SEMI_ALPHA");
    // allowBottomEdge: false revoked inherited bottom allowance -> W_CLIPPED fires!
    expect(renderGraph(comp.graph!).diagnostics.warnings.some((w) => w.code === "W_CLIPPED")).toBe(true);

    // Battleback regressions
    const src = new PixelBuffer(320, 180);
    for (let y = 0; y < 180; y++) for (let x = 0; x < 320; x++) src.setPixel(x, y, [30, 50, 80, 255]);
    // 1) Square 1280x1280 retains legacy 816x624 screen basis
    const sq = assembleRpgMakerBattleback(src, { name: "Sq", source: "sq.px.json", width: 1280, height: 1280 });
    expect(sq.frontSafeRect[2]).toBe(816);
    expect(sq.frontSafeRect[3]).toBe(624);
    // 2) Single-axis screenWidth=1280 on 1280x720 keeps screenH=720
    const singleW = assembleRpgMakerBattleback(src, {
      name: "Wide1Axis",
      source: "w.px.json",
      width: 1280,
      height: 720,
      screenWidth: 1280,
    });
    expect(singleW.safeRect).toEqual([0, 0, 1280, 720]);
    // 3) Disjoint Front/SV views produce empty safeRect height (0, not 1)
    const disjoint = assembleRpgMakerBattleback(src, {
      name: "Disjoint",
      source: "d.px.json",
      width: 816,
      height: 624,
      screenWidth: 1632,
      screenHeight: 624,
    });
    expect(disjoint.safeRect[3]).toBe(0);
  });
});

describe("Tri-Review CLI Regressions (Batch 2)", () => {
  it("protects transitive image.load PNGs, hard-linked inputs, inactive target inputs, cache file under --no-cache, and directories", async () => {
    const dir = makeTmpDir("pxgraph-tri-protect-");
    const assetsDir = join(dir, "assets");
    mkdirSync(assetsDir, { recursive: true });
    const srcPng = join(assetsDir, "source.png");
    const buf = new PixelBuffer(8, 8);
    buf.setPixel(2, 2, [200, 40, 40, 255]);
    const origBytes = encodePng(buf.width, buf.height, buf.rgba);
    writeFileSync(srcPng, origBytes);

    const graphPath = join(dir, "load.px.json");
    writeFileSync(
      graphPath,
      JSON.stringify({
        version: 1,
        canvas: { size: [8, 8], frames: 1, fps: 1 },
        nodes: {
          img: { type: "image.load", file: "./assets/source.png" },
          out: { type: "output.sheet", in: "img" },
        },
      }),
      "utf8",
    );

    // 1) image target attempting to overwrite its own image.load dependency MUST fail with source untouched
    const cfg1 = join(dir, "cfg1.json");
    writeFileSync(
      cfg1,
      JSON.stringify({
        version: 1,
        targets: [{ name: "overwrite_dep", kind: "image", out: "./assets", entries: [{ file: "./load.px.json", name: "source" }] }],
      }),
      "utf8",
    );
    expect(await cmdBuild([cfg1, "--no-cache"])).toBe(1);
    expect(readFileSync(srcPng).equals(origBytes)).toBe(true);

    // 2) hd2dManifest pointing at .pxgraph-cache.json MUST fail even with --no-cache
    const cfgCache = join(dir, "cfg-cache.json");
    writeFileSync(
      cfgCache,
      JSON.stringify({
        version: 1,
        hd2dManifest: "./.pxgraph-cache.json",
        targets: [{ name: "ok", kind: "image", out: "./out", entries: [{ file: join(EXAMPLES, "gem.px.json"), name: "Gem", hd2dChannels: true }] }],
      }),
      "utf8",
    );
    expect(await cmdBuild([cfgCache, "--no-cache"])).toBe(1);

    // 3) hd2dManifest pointing at an existing directory MUST fail before any target writes
    const existingDir = join(dir, "existing_dir");
    mkdirSync(existingDir, { recursive: true });
    const cfgDir = join(dir, "cfg-dir.json");
    writeFileSync(
      cfgDir,
      JSON.stringify({
        version: 1,
        hd2dManifest: "./existing_dir",
        targets: [{ name: "ok", kind: "image", out: "./out_dir_test", entries: [{ file: join(EXAMPLES, "gem.px.json"), name: "Gem", hd2dChannels: true }] }],
      }),
      "utf8",
    );
    expect(await cmdBuild([cfgDir, "--no-cache"])).toBe(1);
    expect(existsSync(join(dir, "out_dir_test", "Gem.png"))).toBe(false);

    // 4) Hard-linked output file sharing inode with input PNG MUST be rejected with input bytes intact
    const hardOutDir = join(dir, "hard_out");
    mkdirSync(hardOutDir, { recursive: true });
    const hardLinkPath = join(hardOutDir, "linked.png");
    linkSync(srcPng, hardLinkPath);
    const cfgHard = join(dir, "cfg-hard.json");
    writeFileSync(
      cfgHard,
      JSON.stringify({
        version: 1,
        targets: [{ name: "hard", kind: "image", out: "./hard_out", entries: [{ file: "./assets/source.png", name: "linked", scale: 2 }] }],
      }),
      "utf8",
    );
    expect(await cmdBuild([cfgHard, "--no-cache"])).toBe(1);
    expect(readFileSync(srcPng).equals(origBytes)).toBe(true);
  });

  it("pre-reserves sv-actor allVariants before earlier targets write and handles partial --target manifest deletion/keyFormat/__proto__", async () => {
    const dir = makeTmpDir("pxgraph-tri-sv-man-");

    // 1) Earlier image target colliding with later sv-actor allVariants must abort BEFORE earlier target writes
    const cfgCollide = join(dir, "collide.json");
    writeFileSync(
      cfgCollide,
      JSON.stringify({
        version: 1,
        noContact: true,
        targets: [
          { name: "first_img", kind: "image", out: "./shared", entries: [{ file: join(EXAMPLES, "gem.px.json"), name: "knight" }] },
          {
            name: "second_sv",
            kind: "rpgmaker-sv-actor",
            atlas: "Hero",
            out: "./shared",
            file: join(EXAMPLES, "rpg-sv-hero.px.json"),
            allVariants: true,
            nameTemplate: "{variant}",
          },
        ],
      }),
      "utf8",
    );
    expect(await cmdBuild([cfgCollide, "--no-cache"])).toBe(1);
    expect(existsSync(join(dir, "shared", "knight.png"))).toBe(false);

    // 2) Partial --target drops deleted target B and safely handles keyFormat change when cache exists
    const cfgMan = join(dir, "manifest.json");
    const manOut = join(dir, "data/hd2d.json");
    const writeCfg = (includeB: boolean, keyFormat: "path" | "stem") => {
      writeFileSync(
        cfgMan,
        JSON.stringify({
          version: 1,
          noContact: true,
          hd2dManifest: { out: "./data/hd2d.json", keyFormat },
          targets: [
            { name: "A", kind: "image", out: "./img/a", entries: [{ file: join(EXAMPLES, "gem.px.json"), name: "__proto__", hd2dChannels: true }] },
            ...(includeB
              ? [{ name: "B", kind: "image", out: "./img/b", entries: [{ file: join(EXAMPLES, "sword.px.json"), name: "SwordB", hd2dChannels: true }] }]
              : []),
          ],
        }),
        "utf8",
      );
    };
    writeCfg(true, "path");
    expect(await cmdBuild([cfgMan])).toBe(0);
    // Change keyFormat to stem & rebuild only --target A -> cache reconstructs B in stem format, __proto__ preserved!
    writeCfg(true, "stem");
    expect(await cmdBuild([cfgMan, "--target", "A"])).toBe(0);
    const stemDoc = JSON.parse(readFileSync(manOut, "utf8")) as {
      keyFormat: string;
      count: number;
      assets: Record<string, { albedo: string }>;
    };
    expect(stemDoc.keyFormat).toBe("stem");
    expect(stemDoc.count).toBe(2);
    expect(Object.keys(stemDoc.assets).sort()).toEqual(["SwordB", "__proto__"]);

    // Delete B from config and run --target A -> B must be pruned from manifest!
    writeCfg(false, "stem");
    expect(await cmdBuild([cfgMan, "--target", "A"])).toBe(0);
    const prunedDoc = JSON.parse(readFileSync(manOut, "utf8")) as typeof stemDoc;
    expect(Object.keys(prunedDoc.assets)).toEqual(["__proto__"]);
  });

  it("includes non-MZ export & pack assets with accurate hasEmissive:true in hd2dManifest, resolves manifest data paths under reportDir, and isolates Japanese target reportDirs", async () => {
    const dir = makeTmpDir("pxgraph-tri-manifest-all-");
    const cfgPath = join(dir, "pxgraph.config.json");
    writeFileSync(
      cfgPath,
      JSON.stringify({
        version: 1,
        reportDir: "./reports",
        noContact: true,
        hd2dManifest: "./data/HD2DManifest.json",
        targets: [
          {
            name: "村人",
            kind: "image",
            atlas: "SharedAtlas",
            out: "./img/villagers",
            manifest: "manifest.json",
            entries: [{ file: join(EXAMPLES, "gem.px.json"), name: "V1" }],
          },
          {
            name: "魔物",
            kind: "image",
            atlas: "SharedAtlas",
            out: "./img/monsters",
            manifest: "manifest.json",
            entries: [{ file: join(EXAMPLES, "slime.px.json"), name: "M1" }],
          },
          {
            name: "sheet_export",
            kind: "export",
            format: "sheet",
            out: "./img/sheets",
            inputs: [join(EXAMPLES, "crystal-shrine.px.json")],
          },
          {
            name: "pack_atlas",
            kind: "pack",
            format: "sheet",
            atlas: "CrystalPack",
            out: "./img/packed",
            inputs: [join(EXAMPLES, "crystal-shrine.px.json")],
          },
          {
            name: "rpg_no_contact",
            kind: "export",
            format: "rpgmaker",
            out: "./img/chars",
            inputs: [join(EXAMPLES, "hero-4dir.px.json")],
            hd2dChannels: true,
          },
          {
            name: "parallax_rep",
            kind: "export",
            format: "rpgmaker",
            out: "./img/parallax",
            inputs: [join(EXAMPLES, "parallax-horizon.px.json")],
            exportParallax: true,
          },
        ],
      }),
      "utf8",
    );

    expect(await cmdBuild([cfgPath, "--no-cache"])).toBe(0);

    // 1) Japanese target names produce distinct non-colliding reportDirs, and manifest.json `data` resolves to the real JSON file!
    const vMan = JSON.parse(readFileSync(join(dir, "img/villagers/manifest.json"), "utf8")) as {
      assets: Array<{ data: string }>;
    };
    const vDataPath = resolve(join(dir, "img/villagers"), vMan.assets[0]!.data);
    expect(existsSync(vDataPath)).toBe(true);

    // 2) Both sheet export and pack atlas appear in hd2dManifest with hasEmissive: true!
    const hd2d = JSON.parse(readFileSync(join(dir, "data/HD2DManifest.json"), "utf8")) as {
      assets: Record<string, { hasEmissive: boolean; normal?: string; emissive?: string }>;
    };
    expect(hd2d.assets["img/sheets/crystal-shrine.sheet"]?.hasEmissive).toBe(true);
    expect(hd2d.assets["img/packed/CrystalPack"]?.hasEmissive).toBe(true);

    // 3) export format=rpgmaker with noContact=true omits hd2dContact from *.rpgmaker.json
    const rpgMeta = JSON.parse(readFileSync(join(dir, "reports/rpg_no_contact/hero-4dir.rpgmaker.json"), "utf8")) as {
      hd2dContact?: string;
    };
    expect(rpgMeta.hd2dContact).toBeUndefined();

    // 4) exportParallax JSON is routed into reportDir, not img/parallax/
    expect(existsSync(join(dir, "img/parallax/parallax-horizon.parallax.json"))).toBe(false);
    expect(existsSync(join(dir, "reports/parallax_rep/parallax-horizon.parallax.json"))).toBe(true);
  });

  it("honors lintIgnore in rpgmaker-enemies --strict, invalidates cache on style.defaults PNG change, verifies flipX normal-X inversion & {atlas}, CLI guards, and 4ch contact gutter", async () => {
    const dir = makeTmpDir("pxgraph-tri-misc-");

    // 1) Glowing enemy with lintIgnore: ["W_HD2D_EMISSIVE_FLOOD"] succeeds under --strict
    const glowEnemyPath = join(dir, "glow_enemy.px.json");
    writeFileSync(
      glowEnemyPath,
      JSON.stringify({
        version: 1,
        lintIgnore: ["W_HD2D_EMISSIVE_FLOOD"],
        canvas: { size: [16, 16], frames: 1, fps: 1 },
        palette: { glow: "#ffee44" },
        nodes: {
          box: { type: "draw.rect", x: 3, y: 3, w: 10, h: 10, color: "@glow" },
          em: { type: "pixel.glow", in: "box", color: "@glow", radius: 1, intensity: 1.0 },
          out: { type: "output.sheet", in: "em" },
        },
      }),
      "utf8",
    );
    const enemyRes = runRpgMakerEnemiesJob({
      name: "GlowStrict",
      outDir: join(dir, "enemies"),
      baseDir: dir,
      view: "front",
      entries: [{ file: glowEnemyPath, name: "GlowBoss" }],
      hd2dChannels: true,
      noContact: true,
      strict: true,
    });
    expect(enemyRes.warnings).toHaveLength(0);

    // 2) style.defaults["image.load"].file invalidates cache when the PNG changes
    const stDir = join(dir, "style_cache");
    mkdirSync(stDir, { recursive: true });
    const stPng = join(stDir, "tex.png");
    const bufA = new PixelBuffer(4, 4);
    bufA.setPixel(1, 1, [255, 0, 0, 255]);
    writeFileSync(stPng, encodePng(4, 4, bufA.rgba));
    writeFileSync(join(stDir, "pxgraph.style.json"), JSON.stringify({ version: 1, defaults: { "image.load": { file: "tex.png" } } }), "utf8");
    writeFileSync(
      join(stDir, "g.px.json"),
      JSON.stringify({
        version: 1,
        style: "./pxgraph.style.json",
        canvas: { size: [4, 4], frames: 1, fps: 1 },
        nodes: { i: { type: "image.load" }, out: { type: "output.sheet", in: "i" } },
      }),
      "utf8",
    );
    const stCfg = join(stDir, "pxgraph.config.json");
    writeFileSync(
      stCfg,
      JSON.stringify({
        version: 1,
        noContact: true,
        targets: [{ name: "t", kind: "image", out: "./out", entries: [{ file: "./g.px.json", name: "TexOut" }] }],
      }),
      "utf8",
    );
    expect(await cmdBuild([stCfg])).toBe(0);
    const out1 = readFileSync(join(stDir, "out/TexOut.png"));
    // Mutate tex.png
    const bufB = new PixelBuffer(4, 4);
    bufB.setPixel(1, 1, [0, 255, 0, 255]);
    writeFileSync(stPng, encodePng(4, 4, bufB.rgba));
    expect(await cmdBuild([stCfg])).toBe(0);
    const out2 = readFileSync(join(stDir, "out/TexOut.png"));
    expect(out1.equals(out2)).toBe(false);

    // 3) flipX normal-X inversion & {atlas} placeholder & rpgmaker.screenWidth/screenHeight + window screenWidth
    const flipCfg = join(dir, "flip.json");
    writeFileSync(
      flipCfg,
      JSON.stringify({
        version: 1,
        noContact: true,
        rpgmaker: { screenWidth: 1280, screenHeight: 720 },
        targets: [
          {
            name: "swords",
            kind: "image",
            atlas: "SetA",
            out: "./flip_out",
            entries: [
              { file: join(EXAMPLES, "sword.px.json"), name: "SwordOrig", hd2dChannels: true },
              { file: join(EXAMPLES, "sword.px.json"), name: "SwordFlip", flipX: true, hd2dChannels: true },
            ],
            nameTemplate: "{atlas}_{name}",
          },
          {
            name: "win",
            kind: "rpgmaker-window",
            atlas: "Win",
            out: "./win_out",
            screenWidth: 1280,
            screenHeight: 720,
          },
        ],
      }),
      "utf8",
    );
    expect(await cmdBuild([flipCfg, "--no-cache"])).toBe(0);
    const nOrig = decodePng(readFileSync(join(dir, "flip_out/SetA_SwordOrig.normal.png")));
    const nFlip = decodePng(readFileSync(join(dir, "flip_out/SetA_SwordFlip.normal.png")));
    let checkedInverted = 0;
    for (let y = 0; y < nOrig.height; y++) {
      for (let x = 0; x < nOrig.width; x++) {
        const pOrig = (y * nOrig.width + x) * 4;
        const pFlip = (y * nFlip.width + (nOrig.width - 1 - x)) * 4;
        if (nOrig.rgba[pOrig + 3]! > 0 && Math.abs(nOrig.rgba[pOrig]! - 128) > 10) {
          expect(nFlip.rgba[pFlip]).toBe(255 - nOrig.rgba[pOrig]!);
          checkedInverted++;
        }
      }
    }
    expect(checkedInverted).toBeGreaterThan(5);

    // 4) CLI guards: pack --report-dir --no-contact, pack manifest self-collision, sv-actor --variants ",,"
    expect(
      cmdPack([join(EXAMPLES, "gem.px.json"), "--out", join(dir, "p1"), "--format", "rpgmaker", "--report-dir", "--no-contact"]),
    ).toBe(1);
    expect(
      cmdPack([
        join(EXAMPLES, "gem.px.json"),
        "--out",
        join(dir, "p2"),
        "--name",
        "X",
        "--format",
        "rpgmaker",
        "--report-dir",
        join(dir, "p2_rep"),
        "--manifest",
        "../p2_rep/X_B.rpgmaker.json",
      ]),
    ).toBe(1);
    expect(
      cmdRpgMakerSvActor([join(EXAMPLES, "rpg-sv-hero.px.json"), "--variants", ",,", "--out", join(dir, "sv_bad")]),
    ).toBe(1);

    // 5) 4ch contact sheet 1px gutter preserves leftmost red column (border does not overwrite edge pixels)
    const redEdge = new PixelBuffer(320, 240);
    for (let y = 0; y < 240; y++) redEdge.setPixel(0, y, [255, 0, 0, 255]);
    const flatN = new PixelBuffer(320, 240);
    const flatE = new PixelBuffer(320, 240);
    const flatS = new PixelBuffer(320, 240);
    const { sheet } = buildHd2dChannelsContactSheet(redEdge, { normal: flatN, emissive: flatE, specular: flatS }, "EDGE", "dark");
    // Locate red pixels inside panel 1 (leftmost column must survive intact)
    let redCount = 0;
    for (let i = 0; i < sheet.rgba.length; i += 4) {
      if (sheet.rgba[i] === 255 && sheet.rgba[i + 1] === 0 && sheet.rgba[i + 2] === 0) redCount++;
    }
    expect(redCount).toBeGreaterThanOrEqual(200);
  });
});
