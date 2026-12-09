import {
  ALL_NODES,
  analyzeA11yContrast,
  compileGraphText,
  generateOklchRamp,
  oklchToRgb,
  renderGraph,
  rgbToOklch,
  simulateVision,
} from "../src/index";
import { describe, expect, it } from "vitest";

describe("Phase 11 Core: OKLCH Ramps, A11y CVD Simulation, Pixel Craft v3, VFX & JP Font/UI Nodes", () => {
  it("registers all 10 Phase 11 nodes (68 total)", () => {
    const names = new Set(ALL_NODES.map((n) => n.type));
    for (const expected of [
      "pixel.castShadow",
      "pixel.clusterShade",
      "pixel.caustics",
      "vfx.lightning",
      "vfx.smoke",
      "vfx.ripple",
      "vfx.godray",
      "draw.progressBar",
      "draw.iconFrame",
      "draw.cursor",
    ]) {
      expect(names.has(expected)).toBe(true);
    }
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(68);
  });

  it("converts sRGB <-> OKLCH round-trip and compiles oklchRamp(...) in palette & inline nodes", () => {
    const [L, C, h] = rgbToOklch(240, 194, 75);
    expect(L).toBeGreaterThan(0.7);
    expect(C).toBeGreaterThan(0.08);
    expect(h).toBeGreaterThan(70);
    expect(h).toBeLessThan(110);
    const [r, g, b] = oklchToRgb(L, C, h);
    expect(Math.abs(r - 240)).toBeLessThanOrEqual(2);
    expect(Math.abs(g - 194)).toBeLessThanOrEqual(2);
    expect(Math.abs(b - 75)).toBeLessThanOrEqual(2);

    const ramp = generateOklchRamp([244, 198, 164, 255], 4, -18, 10, 0.62, 0.95);
    expect(ramp.length).toBe(4);
    // 暗い段 -> 明るい段へ単調増加
    const lumas = ramp.map((c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]);
    expect(lumas[0]!).toBeLessThan(lumas[1]!);
    expect(lumas[1]!).toBeLessThan(lumas[2]!);
    expect(lumas[2]!).toBeLessThan(lumas[3]!);

    const doc = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 8 },
      palette: { skin: "oklchRamp(#f4c6a4, 4)" },
      nodes: {
        orb: { type: "draw.ellipse", x: 2, y: 2, w: 12, h: 12, ramp: "@skin", profile: "dome" },
        shaded: { type: "pixel.shade", in: "orb" },
        clustered: { type: "pixel.clusterShade", in: "shaded", minCluster: 3, antiBanding: true },
        out: { type: "output.sheet", in: "clustered" },
      },
    });
    const compiled = compileGraphText(doc);
    expect(compiled.issues.filter((i) => i.severity === "error")).toEqual([]);
    const res = renderGraph(compiled.graph!);
    expect(res.diagnostics.totalColors).toBeGreaterThanOrEqual(3);
  });

  it("renders pixel.castShadow (ground+self), pixel.caustics, vfx.lightning, vfx.smoke, vfx.ripple & vfx.godray deterministically", () => {
    const doc = JSON.stringify({
      version: 1,
      canvas: { size: [32, 32], frames: 4, fps: 8, loop: true },
      palette: {
        ink: "#181425",
        water: "oklchRamp(#369ee0, 4)",
        bolt: "oklchRamp(#58d8ff, 4)",
        smoke: "oklchRamp(#64708a, 4)",
      },
      nodes: {
        pool: { type: "draw.ellipse", x: 4, y: 14, w: 24, h: 14, ramp: "@water", profile: "flat" },
        caustics: { type: "pixel.caustics", in: "pool", mask: "pool", cellsX: 2, cellsY: 2, ramp: "@water", seed: 3 },
        ripples: { type: "vfx.ripple", center: [16, 20], maxRx: 10, maxRy: 5, rings: 2, ramp: "@water", seed: 5 },
        clouds: { type: "vfx.smoke", origin: [16, 22], rise: 10, puffs: 4, ramp: "@smoke", seed: 7 },
        rays: { type: "vfx.godray", origin: [6, 0], angle: 68, width: 8, length: 28, ramp: "@bolt", seed: 2 },
        bolt: { type: "vfx.lightning", from: [16, 2], to: [16, 20], branches: 2, ramp: "@bolt", seed: 9 },
        merged: { type: "composite.layers", layers: ["rays", "caustics", "ripples", "clouds", "bolt"] },
        casted: { type: "pixel.castShadow", in: "merged", mode: "both", light: [-1, -0.7], elevation: 1.1 },
        out: { type: "output.sheet", in: "casted", normal: true, emissive: true, specular: true },
      },
    });
    const c1 = compileGraphText(doc);
    expect(c1.issues.filter((i) => i.severity === "error")).toEqual([]);
    const r1 = renderGraph(c1.graph!);
    const r2 = renderGraph(c1.graph!);
    expect(Buffer.compare(Buffer.from(r1.sheet.buffer.rgba), Buffer.from(r2.sheet.buffer.rgba))).toBe(0);
    // Emissive と Specular が両方生成されている
    expect(r1.sheet.emissiveBuffer).toBeDefined();
    expect(r1.sheet.specularBuffer).toBeDefined();
    let emCount = 0;
    for (let i = 3; i < r1.sheet.emissiveBuffer!.rgba.length; i += 4) {
      if (r1.sheet.emissiveBuffer!.rgba[i]! > 0) emCount++;
    }
    expect(emCount).toBeGreaterThan(20);
  });

  it("renders Japanese Kana (with dakuten/handakuten) + RPG icons in draw.text and UI nodes (progressBar, iconFrame, cursor) + CVD a11y analysis", () => {
    const doc = JSON.stringify({
      version: 1,
      canvas: { size: [112, 48], frames: 2, fps: 6, loop: true },
      palette: {
        ink: "#181425",
        hp: "oklchRamp(#e84855, 4)",
        gold: "oklchRamp(#e6ad3a, 4)",
      },
      nodes: {
        slot: { type: "draw.iconFrame", x: 4, y: 10, w: 22, h: 22, style: "ornate", rarity: "legendary", cooldown: 0.35, selected: true },
        jp: { type: "draw.text", text: "ぱわー{heart}がばぐ{sword}", x: 30, y: 6, font: "jp7", letterSpacing: 0, ramp: "@gold", outlineColor: "@ink" },
        bar: { type: "draw.progressBar", x: 30, y: 20, w: 56, h: 8, value: 0.75, segments: 4, fillRamp: "@hp", shimmer: true },
        cur: { type: "draw.cursor", x: 30, y: 34, style: "hand", ramp: "@gold", outlineColor: "@ink" },
        all: { type: "composite.layers", layers: ["slot", "jp", "bar", "cur"] },
        out: { type: "output.sheet", in: "all" },
      },
    });
    const c = compileGraphText(doc);
    expect(c.issues.filter((i) => i.severity === "error")).toEqual([]);
    const res = renderGraph(c.graph!);
    expect(res.diagnostics.warnings).toEqual([]);

    const summary = analyzeA11yContrast(res.frames);
    expect(summary.uniqueColors).toBeGreaterThanOrEqual(8);
    expect(summary.wcagContrastRatio).toBeGreaterThan(5);
    expect(summary.verdict).toBe("PASS");

    const deutan = simulateVision(res.frames[0]!, "deuteranopia");
    const gray = simulateVision(res.frames[0]!, "grayscale");
    expect(deutan.width).toBe(112);
    expect(gray.height).toBe(48);
    // グレースケールは R==G==B になっている
    for (let i = 0; i < gray.rgba.length; i += 4) {
      if (gray.rgba[i + 3]! === 0) continue;
      expect(gray.rgba[i]).toBe(gray.rgba[i + 1]);
      expect(gray.rgba[i + 1]).toBe(gray.rgba[i + 2]);
    }
  });
});
