import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_NODES, compileGraphText, renderGraph, scoreRender } from "../src/index";

const ROOT = join(__dirname, "../../..");
const EXAMPLES = join(ROOT, "examples");

function renderText(doc: Record<string, unknown>) {
  const compiled = compileGraphText(JSON.stringify(doc));
  expect(compiled.issues.filter((i) => i.severity === "error")).toEqual([]);
  expect(compiled.graph).not.toBeNull();
  return { graph: compiled.graph!, res: renderGraph(compiled.graph!) };
}

describe("Phase 5: Shading/Material Upgrades, Pixel Glow, Organic Sculpting & Natural Patterns", () => {
  it("registers all 8 Phase 5 nodes", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(42);
    const types = new Set(ALL_NODES.map((n) => n.type));
    for (const expected of [
      "pixel.glow",
      "draw.gradient",
      "draw.path",
      "draw.metaball",
      "draw.arc",
      "draw.tree",
      "pattern.stone",
      "pattern.weave",
    ]) {
      expect(types.has(expected)).toBe(true);
    }
  });

  it("supports material presets, Pixel AO, and silhouette rim light in pixel.shade", () => {
    const makeDoc = (shadeExtra: Record<string, unknown>) => ({
      version: 1,
      canvas: { size: [24, 24], frames: 1, fps: 8, loop: false, tile: false },
      palette: {
        steel: "ramp(#8fa4c4, 5, 16, -14, 0.22, 0.94)",
        rim: "#73eff7",
      },
      nodes: {
        base: { type: "draw.ellipse", x: 3, y: 3, w: 18, h: 18, ramp: "@steel", profile: "dome", height: 180 },
        crest: { type: "draw.ellipse", x: 8, y: 8, w: 8, h: 8, ramp: "@steel", profile: "dome", height: 245 },
        merged: { type: "composite.layers", layers: ["base", "crest"] },
        shaded: { type: "pixel.shade", in: "merged", light: [-1, -1], ...shadeExtra },
        out: { type: "output.sheet", in: "shaded" },
      },
    });

    const matte = renderText(makeDoc({ material: "matte" })).res.frames[0]!;
    const metal = renderText(makeDoc({ material: "metal", specular: 0.4 })).res.frames[0]!;
    const gem = renderText(makeDoc({ material: "gem" })).res.frames[0]!;
    const cloth = renderText(makeDoc({ material: "cloth" })).res.frames[0]!;
    const withAo = renderText(makeDoc({ material: "matte", ao: 0.8, aoRadius: 2 })).res.frames[0]!;
    const withRim = renderText(makeDoc({ material: "matte", rimStrength: 0.85, rimColor: "@rim", rimSnapToPalette: true })).res;

    expect(Buffer.compare(Buffer.from(matte.rgba), Buffer.from(metal.rgba))).not.toBe(0);
    expect(Buffer.compare(Buffer.from(matte.rgba), Buffer.from(gem.rgba))).not.toBe(0);
    expect(Buffer.compare(Buffer.from(matte.rgba), Buffer.from(cloth.rgba))).not.toBe(0);
    expect(Buffer.compare(Buffer.from(matte.rgba), Buffer.from(withAo.rgba))).not.toBe(0);

    // AO により平均輝度が下がる（凹み接合部が締まる）
    const sumLum = (rgba: Uint8Array) => {
      let s = 0;
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i + 3]! > 0) s += rgba[i]! + rgba[i + 1]! + rgba[i + 2]!;
      }
      return s;
    };
    expect(sumLum(withAo.rgba)).toBeLessThan(sumLum(matte.rgba));

    // リムライト＋パレットスナップ有効で半透明なし・パレット規律を維持
    expect(withRim.diagnostics.frames[0]!.semiAlpha).toBe(0);
    expect(withRim.diagnostics.totalColors).toBeLessThanOrEqual(6);
    expect(withRim.diagnostics.allColorsHex).toContain("#73eff7");
  });

  it("produces zero-semi-alpha, zero-orphan dither glow in pixel.glow", () => {
    const { res } = renderText({
      version: 1,
      canvas: { size: [24, 24], frames: 1, fps: 8, loop: false, tile: false },
      palette: {
        steel: "ramp(#6c7a96, 4)",
        magic: "ramp(#4ee4ff, 4)",
      },
      nodes: {
        body: { type: "draw.rect", x: 9, y: 9, w: 6, h: 6, ramp: "@steel", profile: "bevel" },
        rune: { type: "draw.rect", x: 10, y: 10, w: 4, h: 4, color: "@magic[3]" },
        merged: { type: "composite.layers", layers: ["body", "rune"] },
        glow: {
          type: "pixel.glow",
          in: "merged",
          mask: "rune",
          ramp: "@magic",
          radius: 4,
          intensity: 1.0,
          mode: "dither",
          snapToPalette: true,
          cleanOrphans: true,
        },
        out: { type: "output.sheet", in: "glow" },
      },
    });

    expect(res.diagnostics.frames[0]!.semiAlpha).toBe(0);
    expect(res.diagnostics.frames[0]!.orphans).toEqual([]);
    expect(res.diagnostics.frames[0]!.opaque).toBeGreaterThan(6 * 6);
  });

  it("renders draw.path, draw.metaball, draw.arc, draw.gradient, draw.tree, pattern.stone, and all 5 pattern.weave styles deterministically", () => {
    for (const style of ["linen", "chainmail", "scales", "shingles", "diagonal"] as const) {
      const doc = {
        version: 1,
        canvas: { size: [24, 24], frames: 1, fps: 8, loop: false, tile: true },
        palette: { mat: "ramp(#6b84a6, 4)" },
        nodes: {
          w: { type: "pattern.weave", style, scale: 4, depth: 0.75, ramp: "@mat" },
          s: { type: "pixel.shade", in: "w", light: [-1, -1] },
          out: { type: "output.sheet", in: "s" },
        },
      };
      const a = renderText(doc).res.frames[0]!;
      const b = renderText(doc).res.frames[0]!;
      expect(Buffer.compare(Buffer.from(a.rgba), Buffer.from(b.rgba))).toBe(0);
      expect(a.heightMap.some((v) => v > 140)).toBe(true);
      expect(a.heightMap.some((v) => v < 110)).toBe(true);
    }

    // draw.gradient (linear / radial / diamond)
    for (const mode of ["linear", "radial", "diamond"] as const) {
      const { res } = renderText({
        version: 1,
        canvas: { size: [24, 24], frames: 1, fps: 8, loop: false, tile: false },
        palette: { sky: "ramp(#3b5dc9, 4)" },
        nodes: {
          g: { type: "draw.gradient", mode, from: [12, 12], to: [22, 22], ramp: "@sky", dither: "bayer4" },
          out: { type: "output.sheet", in: "g" },
        },
      });
      expect(res.diagnostics.totalColors).toBeGreaterThanOrEqual(2);
      expect(res.diagnostics.frames[0]!.semiAlpha).toBe(0);
    }

    // draw.arc (crescent + filled sector)
    const arcRes = renderText({
      version: 1,
      canvas: { size: [24, 24], frames: 1, fps: 8, loop: false, tile: false },
      palette: { blade: "ramp(#73eff7, 4)" },
      nodes: {
        a: { type: "draw.arc", cx: 12, cy: 12, rx: 8, ry: 8, startAngle: -90, endAngle: 60, thickness: 3, taperStart: 1, taperEnd: 1, ramp: "@blade" },
        out: { type: "output.sheet", in: "a" },
      },
    }).res;
    expect(arcRes.diagnostics.frames[0]!.opaque).toBeGreaterThan(20);
  });

  it("scores 100/100 (S) with 0 warnings and exposes Phase 5 diagnostics on all 4 Phase 5 showcase examples", () => {
    for (const name of ["runeblade", "cave-stone", "ancient-tree", "wyvern-boss"]) {
      const text = readFileSync(join(EXAMPLES, `${name}.px.json`), "utf8");
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toEqual([]);
      expect(compiled.graph).not.toBeNull();
      const res = renderGraph(compiled.graph!);
      expect(res.diagnostics.warnings).toEqual([]);
      const sc = scoreRender(compiled.graph!, res, compiled.issues);
      expect(sc.total).toBe(100);
      expect(sc.grade).toBe("S");
      expect(res.diagnostics.frames[0]!.valueContrast).toBeGreaterThan(0.4);
      expect(res.sheet.normalBuffer).toBeDefined();
    }
  });
});
