import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  FLORA_STYLES,
  ROCK_DIRECTIONS,
  ROCK_STYLES,
  SKY_STYLES,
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

describe("Phase 27 Core: draw.sky (100th node), draw.rock & draw.flora", () => {
  it("renders all 5 draw.sky styles with celestial bodies, aurora loop, emissiveMap & zero semi-alpha", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(102);
    expect(SKY_STYLES).toEqual(["starryNight", "aurora", "eclipse", "sunset", "nebula"]);

    const styleHashes = new Set<number>();
    for (const style of SKY_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [48, 32], frames: 4, fps: 6, loop: true },
        nodes: {
          sky: {
            type: "draw.sky",
            style,
            celestial: true,
            moonPhase: style === "starryNight" ? 1.0 : 0.45,
            stars: 0.7,
            twinkle: true,
            auroraBands: 2,
            auroraSpeed: 1,
            dither: "bayer4",
            tile: true,
            emissive: 195,
            seed: 5,
          },
          out: { type: "output.sheet", in: "sky", emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const rA = renderGraph(compiled.graph!);
      const rB = renderGraph(compiled.graph!);
      expect(rA.frames[0]!.rgba).toEqual(rB.frames[0]!.rgba);
      assertZeroSemiAlpha(rA.frames[0]!.rgba);

      let emCount = 0;
      for (let i = 0; i < 48 * 32; i++) if (rA.frames[0]!.emissiveMap[i]! > 0) emCount++;
      expect(emCount).toBeGreaterThan(20);
      if (style === "aurora") {
        expect(hashBytes(rA.frames[0]!.rgba)).not.toBe(hashBytes(rA.frames[1]!.rgba));
      }
      styleHashes.add(hashBytes(rA.frames[0]!.rgba));
    }
    expect(styleHashes.size).toBe(5);
  });

  it("renders all 5 draw.rock styles & stalactite directions with faceted 3D normalOverride & zero semi-alpha", () => {
    expect(ROCK_STYLES).toEqual(["floatingIsland", "cliff", "boulder", "stalactite", "basalt"]);
    expect(ROCK_DIRECTIONS).toEqual(["both", "down", "up"]);

    const styleHashes = new Set<number>();
    for (const style of ROCK_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [44, 44], frames: 1, fps: 1, loop: false },
        palette: {
          rock: "oklchRamp(#6e748c, 4)",
          cap: "oklchRamp(#56a862, 4)",
        },
        nodes: {
          r: {
            type: "draw.rock",
            style,
            ramp: "@rock",
            capRamp: "@cap",
            capThickness: 4,
            strata: 0.6,
            roots: true,
            cracks: 0.35,
            writeNormal: true,
            seed: 5,
          },
          out: { type: "output.sheet", in: "r", normal: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const rA = renderGraph(compiled.graph!).frames[0]!;
      const rB = renderGraph(compiled.graph!).frames[0]!;
      expect(rA.rgba).toEqual(rB.rgba);
      expect(rA.normalOverride).not.toBeNull();
      assertZeroSemiAlpha(rA.rgba);
      styleHashes.add(hashBytes(rA.rgba));
    }
    expect(styleHashes.size).toBe(5);

    const dirHashes = new Set<number>();
    for (const direction of ROCK_DIRECTIONS) {
      const compiled = compileGraphText(
        JSON.stringify({
          version: 1,
          canvas: { size: [40, 40], frames: 1, fps: 1, loop: false },
          nodes: {
            r: { type: "draw.rock", style: "stalactite", direction, seed: 3 },
            out: { type: "output.sheet", in: "r" },
          },
        }),
      );
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      dirHashes.add(hashBytes(renderGraph(compiled.graph!).frames[0]!.rgba));
    }
    expect(dirHashes.size).toBe(3);
  });

  it("renders all 6 draw.flora styles with animated wind sway, 3D normalOverride, emissiveMap & zero semi-alpha", () => {
    expect(FLORA_STYLES).toEqual(["grass", "flowers", "mushrooms", "fern", "reeds", "coral"]);

    const styleHashes = new Set<number>();
    for (const style of FLORA_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [48, 48], frames: 4, fps: 6, loop: true },
        palette: {
          body: "oklchRamp(#4a9e58, 4)",
          acc: "oklchRamp(#44d8ff, 4)",
        },
        nodes: {
          f: {
            type: "draw.flora",
            style,
            ramp: "@body",
            accentRamp: "@acc",
            count: 4,
            density: 0.8,
            swayAmp: 1.5,
            swayCycles: 1,
            emissive: style === "mushrooms" || style === "coral" ? 220 : 0,
            writeNormal: true,
            seed: 5,
          },
          out: { type: "output.sheet", in: "f", normal: true, emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const rA = renderGraph(compiled.graph!);
      const rB = renderGraph(compiled.graph!);
      expect(rA.frames[0]!.rgba).toEqual(rB.frames[0]!.rgba);
      expect(rA.frames[0]!.normalOverride).not.toBeNull();
      assertZeroSemiAlpha(rA.frames[0]!.rgba);
      expect(hashBytes(rA.frames[0]!.rgba)).not.toBe(hashBytes(rA.frames[1]!.rgba));
      if (style === "mushrooms" || style === "coral") {
        let em = 0;
        for (let i = 0; i < 48 * 48; i++) if (rA.frames[0]!.emissiveMap[i]! > 0) em++;
        expect(em).toBeGreaterThan(40);
      }
      styleHashes.add(hashBytes(rA.frames[0]!.rgba));
    }
    expect(styleHashes.size).toBe(6);
  });
});
