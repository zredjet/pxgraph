import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  ARCH_STYLES,
  WATER_MODES,
  compileGraphText,
  renderGraph,
} from "../src/index";

function hashBytes(bytes: Uint8Array): number {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function assertZeroSemiAlpha(rgba: Uint8Array): void {
  for (let i = 3; i < rgba.length; i += 4) {
    const a = rgba[i]!;
    expect(a === 0 || a === 255).toBe(true);
  }
}

describe("Phase 23 Core: draw.arch, draw.water & draw.tree v2", () => {
  it("renders all 5 draw.arch styles with 3D normalOverride, stained-glass emissiveMap, and zero semi-alpha", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(90);
    expect(ARCH_STYLES).toEqual(["gothicArch", "roseWindow", "pillar", "battlement", "fence"]);

    const seen = new Set<number>();
    for (const style of ARCH_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [48, 48], frames: 1, fps: 1, loop: false },
        nodes: {
          a: {
            type: "draw.arch",
            style,
            x: 6,
            y: 4,
            w: 36,
            h: 40,
            archThickness: 4,
            spokes: 8,
            glassEmissive: 220,
            writeNormal: true,
          },
          out: { type: "output.sheet", in: "a", normal: true, emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const rA = renderGraph(compiled.graph!).frames[0]!;
      const rB = renderGraph(compiled.graph!).frames[0]!;
      expect(rA.rgba).toEqual(rB.rgba);
      expect(rA.normalOverride).not.toBeNull();
      assertZeroSemiAlpha(rA.rgba);

      let opaque = 0;
      let em = 0;
      for (let i = 0; i < 48 * 48; i++) {
        if (rA.rgba[i * 4 + 3] === 255) opaque++;
        if (rA.emissiveMap[i]! > 0) em++;
      }
      expect(opaque).toBeGreaterThan(150);
      if (style === "roseWindow") expect(em).toBeGreaterThan(100);
      seen.add(hashBytes(rA.rgba));
    }
    expect(seen.size).toBe(5);
  });

  it("renders all 3 draw.water modes with shoreline foam, animated ripples, lilies, specularMap & 0-byte determinism", () => {
    expect(WATER_MODES).toEqual(["pond", "topDown", "side"]);

    const seen = new Set<number>();
    for (const mode of WATER_MODES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [48, 40], frames: 4, fps: 6, loop: true },
        nodes: {
          w: {
            type: "draw.water",
            mode,
            x: 4,
            y: 8,
            w: 40,
            h: 26,
            foamWidth: 2.0,
            waveSpeed: 1,
            glint: 0.75,
            lilies: mode === "side" ? 0 : 3,
            specular: 220,
            seed: 5,
          },
          out: { type: "output.sheet", in: "w", normal: true, specular: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const resA = renderGraph(compiled.graph!);
      const resB = renderGraph(compiled.graph!);
      expect(resA.frames[0]!.rgba).toEqual(resB.frames[0]!.rgba);
      expect(resA.frames[0]!.normalOverride).not.toBeNull();
      expect(hashBytes(resA.frames[0]!.rgba)).not.toBe(hashBytes(resA.frames[1]!.rgba));
      assertZeroSemiAlpha(resA.frames[0]!.rgba);

      let specCount = 0;
      for (let i = 0; i < 48 * 40; i++) {
        if (resA.frames[0]!.specularMap[i]! >= 200) specCount++;
      }
      expect(specCount).toBeGreaterThan(200);
      seen.add(hashBytes(resA.frames[0]!.rgba));
    }
    expect(seen.size).toBe(3);
  });

  it("upgrades draw.tree v2 with dapple, swayAmp loop, blossomColor/blossomEmissive & writeNormal while keeping v1 defaults 0-byte compatible", () => {
    const baseTree = (extra: Record<string, unknown>, frames = 1) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [48, 48], frames, fps: 6, loop: frames > 1 },
        palette: {
          bark: "oklchRamp(#6e4a38, 4)",
          leaf: "oklchRamp(#f28cb6, 4)",
        },
        nodes: {
          t: {
            type: "draw.tree",
            cx: 24,
            baseY: 43,
            trunkW: 6,
            trunkH: 15,
            canopyW: 34,
            canopyH: 24,
            clusters: 7,
            trunkRamp: "@bark",
            leafRamp: "@leaf",
            seed: 7,
            ...extra,
          },
          sh: { type: "pixel.shade", in: "t", ao: 0.45 },
          out: { type: "output.sheet", in: "sh", normal: true, emissive: true },
        },
      });

    // Legacy defaults: normalOverride stays null
    const legacyTreeOnly = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [48, 48], frames: 1, fps: 1, loop: false },
        nodes: {
          t: { type: "draw.tree", cx: 24, baseY: 43, seed: 7 },
          out: { type: "output.sheet", in: "t" },
        },
      }),
    );
    expect(renderGraph(legacyTreeOnly.graph!).frames[0]!.normalOverride).toBeNull();

    const v1Buf = renderGraph(compileGraphText(baseTree({})).graph!).frames[0]!;
    const v2Compiled = compileGraphText(
      baseTree(
        {
          dapple: 0.72,
          swayAmp: 1.2,
          blossomColor: "#fff0f8",
          blossomDensity: 0.65,
          blossomEmissive: 140,
          writeNormal: true,
        },
        4,
      ),
    );
    expect(v2Compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const v2A = renderGraph(v2Compiled.graph!);
    const v2B = renderGraph(v2Compiled.graph!);
    expect(v2A.frames[0]!.rgba).toEqual(v2B.frames[0]!.rgba);
    expect(v2A.frames[0]!.normalOverride).not.toBeNull();
    expect(hashBytes(v2A.frames[0]!.rgba)).not.toBe(hashBytes(v1Buf.rgba));
    expect(hashBytes(v2A.frames[0]!.rgba)).not.toBe(hashBytes(v2A.frames[1]!.rgba));
    assertZeroSemiAlpha(v2A.frames[0]!.rgba);

    let emCount = 0;
    for (let i = 0; i < 48 * 48; i++) {
      if (v2A.frames[0]!.emissiveMap[i]! > 0) emCount++;
    }
    expect(emCount).toBeGreaterThan(10);
  });
});
