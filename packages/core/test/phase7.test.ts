import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  LOOK_PRESETS,
  compileGraphText,
  renderGraph,
  scoreRender,
  type StyleLoader,
} from "../src/index";

const ROOT = join(__dirname, "../../..");
const EXAMPLES = join(ROOT, "examples");

function makeStyleLoader(baseDir: string): StyleLoader {
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (!existsSync(full)) return { error: `missing ${full}` };
    return readFileSync(full, "utf8");
  };
}

function renderText(doc: Record<string, unknown>, extra?: Parameters<typeof compileGraphText>[1]) {
  const compiled = compileGraphText(JSON.stringify(doc), extra);
  expect(compiled.issues.filter((i) => i.severity === "error")).toEqual([]);
  expect(compiled.graph).not.toBeNull();
  return { graph: compiled.graph!, res: renderGraph(compiled.graph!) };
}

describe("Phase 7: World-Building, Cliffs, 2:1 Isometric, Pixel Typography, Shared Style & Era Looks", () => {
  it("registers all Phase 7 nodes (52+ total)", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(52);
    const types = new Set(ALL_NODES.map((n) => n.type));
    for (const expected of ["draw.isoBox", "pattern.isoTile", "draw.text", "pixel.look"]) {
      expect(types.has(expected)).toBe(true);
    }
  });

  it("loads pxgraph.style.json, merges shared palette/defaults without unused warnings, and reports E_STYLE on missing/invalid styles", () => {
    const styleJson = JSON.stringify({
      version: 1,
      name: "test-world",
      palette: {
        ink: "#181425",
        unusedShared: "#ff00ff",
        hero: "ramp(#4488dd, 4)",
      },
      params: {
        unusedSharedParam: { type: "int", value: 3 },
      },
      defaults: {
        shade: { light: [-1, -1], ambient: 0.55 },
        outline: { mode: "selective", connectivity: 4, color: "@ink", snapToPalette: true },
      },
    });
    const compiled = compileGraphText(
      JSON.stringify({
        version: 1,
        style: "./pxgraph.style.json",
        canvas: { size: [16, 16], frames: 1, fps: 8, loop: false, tile: false },
        nodes: {
          body: { type: "draw.rect", x: 3, y: 3, w: 10, h: 10, ramp: "@hero", profile: "dome" },
          shaded: { type: "pixel.shade", in: "body" },
          outlined: { type: "pixel.outline", in: "shaded" },
          out: { type: "output.sheet", in: "outlined" },
        },
      }),
      { loadStyle: () => styleJson },
    );

    expect(compiled.issues).toEqual([]);
    expect(compiled.graph?.styleName).toBe("test-world");
    const res = renderGraph(compiled.graph!);
    expect(res.diagnostics.totalColors).toBeGreaterThanOrEqual(3);
    expect(res.diagnostics.frames[0]!.semiAlpha).toBe(0);

    // 存在しないスタイル -> E_STYLE
    const missing = compileGraphText(
      JSON.stringify({
        version: 1,
        style: "./does-not-exist.style.json",
        canvas: { size: [16, 16], frames: 1, fps: 8, loop: false, tile: false },
        nodes: {
          a: { type: "draw.rect", x: 2, y: 2, w: 4, h: 4, color: "#ff0000" },
          out: { type: "output.sheet", in: "a" },
        },
      }),
      { loadStyle: () => ({ error: "not found" }) },
    );
    expect(missing.issues.some((i) => i.code === "E_STYLE")).toBe(true);
  });

  it("supports cliffHeight and dither/shore 2-terrain blending in pattern.autotile", () => {
    const baseDoc = (extra: Record<string, unknown>) => ({
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 8, loop: false, tile: false },
      palette: {
        ink: "#181425",
        grass: "ramp(#4ca84c, 4)",
        cliff: "ramp(#7a5640, 4)",
        water: "ramp(#3478c8, 4)",
      },
      nodes: {
        t: {
          type: "pattern.autotile",
          layout: "single",
          tileSize: 16,
          mask: 1, // 北だけ接続 -> 南が露出（崖が出現）
          fillRamp: "@grass",
          edgeRamp: "@grass",
          outlineColor: "@ink",
          ...extra,
        },
        s: { type: "pixel.shade", in: "t", light: [-1, -1] },
        out: { type: "output.sheet", in: "s" },
      },
    });

    const plain = renderText(baseDoc({})).res.frames[0]!;
    const withCliff = renderText(baseDoc({ cliffHeight: 5, cliffRamp: "@cliff" })).res.frames[0]!;
    const withShore = renderText(
      baseDoc({ cliffHeight: 4, cliffRamp: "@cliff", blendMode: "shore", underRamp: "@water" }),
    ).res.frames[0]!;
    const withDither = renderText(baseDoc({ blendMode: "dither", underRamp: "@water" })).res.frames[0]!;

    expect(Buffer.compare(Buffer.from(plain.rgba), Buffer.from(withCliff.rgba))).not.toBe(0);
    expect(Buffer.compare(Buffer.from(withCliff.rgba), Buffer.from(withShore.rgba))).not.toBe(0);
    expect(Buffer.compare(Buffer.from(plain.rgba), Buffer.from(withDither.rgba))).not.toBe(0);
  });

  it("renders pixel-crisp 2:1 isometric draw.isoBox and pattern.isoTile (single & grid) deterministically", () => {
    const boxDoc = {
      version: 1,
      canvas: { size: [32, 32], frames: 1, fps: 8, loop: false, tile: false },
      palette: { ink: "#181425", top: "ramp(#52a84b, 4)", wall: "ramp(#7a533c, 4)" },
      nodes: {
        box: {
          type: "draw.isoBox",
          cx: 16,
          topY: 4,
          sizeX: 5,
          sizeY: 5,
          heightZ: 10,
          topLip: 2,
          topRamp: "@top",
          leftRamp: "@wall",
          rightRamp: "@wall",
          outlineColor: "@ink",
        },
        s: { type: "pixel.shade", in: "box", light: [-1, -1] },
        out: { type: "output.sheet", in: "s", normal: true },
      },
    };
    const b1 = renderText(boxDoc).res;
    const b2 = renderText(boxDoc).res;
    expect(Buffer.compare(Buffer.from(b1.frames[0]!.rgba), Buffer.from(b2.frames[0]!.rgba))).toBe(0);
    expect(b1.diagnostics.frames[0]!.semiAlpha).toBe(0);
    expect(b1.diagnostics.frames[0]!.opaque).toBeGreaterThan(200);
    expect(b1.sheet.normalBuffer).toBeDefined();

    for (const mode of ["single", "grid"] as const) {
      const { res } = renderText({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 8, loop: false, tile: mode === "grid" },
        palette: { stone: "ramp(#7b849b, 4)", alt: "ramp(#55607a, 4)", ink: "#181425" },
        nodes: {
          iso: {
            type: "pattern.isoTile",
            mode,
            tileW: 16,
            thickness: mode === "single" ? 4 : 0,
            style: mode === "grid" ? "checker" : "stone",
            ramp: "@stone",
            altRamp: "@alt",
            grooveColor: "@ink",
          },
          s: { type: "pixel.shade", in: "iso", light: [-1, -1] },
          out: { type: "output.sheet", in: "s" },
        },
      });
      expect(res.diagnostics.frames[0]!.semiAlpha).toBe(0);
      expect(res.diagnostics.frames[0]!.opaque).toBeGreaterThanOrEqual(mode === "grid" ? 900 : 120);
    }
  });

  it("renders crisp built-in 3x5 / 5x7 / 8x8 pixel fonts with animation wave in draw.text", () => {
    for (const font of ["3x5", "5x7", "8x8"] as const) {
      const { res } = renderText({
        version: 1,
        canvas: { size: [64, 24], frames: 2, fps: 8, loop: true, tile: false },
        palette: { gold: "ramp(#f0b840, 4)", ink: "#181425" },
        nodes: {
          txt: {
            type: "draw.text",
            text: "HP 99!",
            x: 32,
            y: 6,
            font,
            align: "center",
            ramp: "@gold",
            outlineColor: "@ink",
            waveAmp: 1,
          },
          out: { type: "output.sheet", in: "txt" },
        },
      });
      expect(res.diagnostics.frames[0]!.semiAlpha).toBe(0);
      expect(res.diagnostics.frames[0]!.opaque).toBeGreaterThan(40);
      expect(Buffer.compare(Buffer.from(res.frames[0]!.rgba), Buffer.from(res.frames[1]!.rgba))).not.toBe(0);
    }
  });

  it("transforms any graph cleanly across all era looks in pixel.look and lookOverride (GB <= 4 colors)", () => {
    for (const preset of LOOK_PRESETS) {
      const { res } = renderText({
        version: 1,
        canvas: { size: [24, 24], frames: 1, fps: 8, loop: false, tile: false },
        palette: { ruby: "ramp(#e43b44, 4)", gold: "ramp(#f0b840, 4)", ink: "#181425" },
        nodes: {
          a: { type: "draw.ellipse", x: 3, y: 3, w: 18, h: 18, ramp: "@ruby", profile: "dome" },
          b: { type: "draw.rect", x: 8, y: 8, w: 8, h: 8, ramp: "@gold", profile: "bevel" },
          m: { type: "composite.layers", layers: ["a", "b"] },
          s: { type: "pixel.shade", in: "m", light: [-1, -1] },
          o: { type: "pixel.outline", in: "s", color: "@ink" },
          lk: { type: "pixel.look", in: "o", preset },
          out: { type: "output.sheet", in: "lk" },
        },
      });
      expect(res.diagnostics.frames[0]!.semiAlpha).toBe(0);
      if (preset === "gb") {
        expect(res.diagnostics.totalColors).toBeLessThanOrEqual(4);
      }
    }
  });

  it("validates parallax layers (including E_PARALLAX) and renders all 4 Phase 7 showcase examples cleanly", () => {
    const badParallax = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [32, 16], frames: 1, fps: 8, loop: false, tile: true },
        parallax: [{ node: "nonexistentLayer", speed: 0.5 }],
        nodes: {
          bg: { type: "draw.rect", x: 0, y: 0, w: 32, h: 16, color: "#334477" },
          out: { type: "output.sheet", in: "bg" },
        },
      }),
    );
    expect(badParallax.issues.some((i) => i.code === "E_PARALLAX")).toBe(true);

    const styleLoader = makeStyleLoader(EXAMPLES);
    const targets: Array<{ name: string; minScore: number; expectNormal?: boolean; expectParallax?: number }> = [
      { name: "iso-castle-block", minScore: 100, expectNormal: true },
      { name: "parallax-horizon", minScore: 100, expectParallax: 4 },
      { name: "rpg-sign-banner", minScore: 100 },
      { name: "cliff-island-autotile", minScore: 85, expectNormal: true },
    ];
    for (const target of targets) {
      const fullPath = join(EXAMPLES, `${target.name}.px.json`);
      const text = readFileSync(fullPath, "utf8");
      const compiled = compileGraphText(text, { loadStyle: makeStyleLoader(dirname(fullPath)) ?? styleLoader });
      expect(compiled.issues).toEqual([]);
      expect(compiled.graph).not.toBeNull();
      const res = renderGraph(compiled.graph!);
      const sc = scoreRender(compiled.graph!, res, compiled.issues);
      expect(sc.total).toBeGreaterThanOrEqual(target.minScore);
      if (target.expectNormal) {
        expect(res.sheet.normalBuffer).toBeDefined();
      }
      if (target.expectParallax) {
        expect(res.parallaxLayers?.length).toBe(target.expectParallax);
      }
    }
  });
});
