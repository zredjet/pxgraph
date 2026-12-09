import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  CHROMATIC_MODES,
  DISPLACE_MODES,
  ORNAMENT_STYLES,
  ORNAMENT_SYMMETRIES,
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

describe("Phase 26 Core: pattern.ornament, xform.displace & pixel.chromatic", () => {
  it("renders all 6 pattern.ornament styles & 5 symmetries with beveled 3D normalOverride, emissiveMap & zero semi-alpha", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(99);
    expect(ORNAMENT_STYLES).toEqual(["filigree", "gothic", "celtic", "circuit", "damask", "runic"]);
    expect(ORNAMENT_SYMMETRIES).toEqual(["none", "x", "xy", "radial4", "radial8"]);

    const styleHashes = new Set<number>();
    for (const style of ORNAMENT_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [40, 40], frames: 1, fps: 1, loop: false },
        palette: { gold: "oklchRamp(#e6b648, 4)" },
        nodes: {
          o: {
            type: "pattern.ornament",
            style,
            symmetry: style === "damask" ? "none" : "xy",
            scale: 12,
            thickness: 1.4,
            border: true,
            ramp: "@gold",
            emissive: style === "circuit" || style === "runic" ? 215 : 0,
            writeNormal: true,
            seed: 5,
          },
          out: { type: "output.sheet", in: "o", normal: true, emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const rA = renderGraph(compiled.graph!).frames[0]!;
      const rB = renderGraph(compiled.graph!).frames[0]!;
      expect(rA.rgba).toEqual(rB.rgba);
      expect(rA.normalOverride).not.toBeNull();
      assertZeroSemiAlpha(rA.rgba);

      if (style === "circuit" || style === "runic") {
        let em = 0;
        for (let i = 0; i < 40 * 40; i++) if (rA.emissiveMap[i]! > 0) em++;
        expect(em).toBeGreaterThan(80);
      }
      styleHashes.add(hashBytes(rA.rgba));
    }
    expect(styleHashes.size).toBe(6);

    const symHashes = new Set<number>();
    for (const symmetry of ORNAMENT_SYMMETRIES) {
      const compiled = compileGraphText(
        JSON.stringify({
          version: 1,
          canvas: { size: [40, 40], frames: 1, fps: 1, loop: false },
          nodes: {
            o: { type: "pattern.ornament", style: "filigree", symmetry, scale: 12, border: false, seed: 3 },
            out: { type: "output.sheet", in: "o" },
          },
        }),
      );
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      symHashes.add(hashBytes(renderGraph(compiled.graph!).frames[0]!.rgba));
    }
    expect(symHashes.size).toBe(5);
  });

  it("evaluates all 6 xform.displace modes (including map refraction) with 3x3 majority sampling, normalOverride preservation & zero semi-alpha", () => {
    expect(DISPLACE_MODES).toEqual(["heatHaze", "shockwave", "waterRefract", "vortex", "noiseWarp", "map"]);

    const seen = new Set<number>();
    for (const mode of DISPLACE_MODES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [40, 40], frames: 4, fps: 6, loop: true },
        palette: { s: "oklchRamp(#5498e8, 4)" },
        nodes: {
          base: {
            type: "draw.sdf",
            shapes: [
              { kind: "circle", pos: [20, 20], r: 15 },
              { kind: "box", op: "subtract", pos: [20, 20], size: [8, 8] },
            ],
            ramp: "@s",
            profile: "dome",
            writeNormal: true,
          },
          gradMap: { type: "draw.ellipse", x: 6, y: 6, w: 28, h: 28, ramp: "@s", profile: "dome", height: 220 },
          d: {
            type: "xform.displace",
            in: "base",
            ...(mode === "map" ? { map: "gradMap" } : {}),
            mode,
            strength: 3.8,
            radius: 18,
            ringWidth: 6,
            progress: "0.35 + t * 0.4",
            scale: 8,
            speed: 1,
            seed: 5,
          },
          out: { type: "output.sheet", in: "d", normal: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const rA = renderGraph(compiled.graph!);
      const rB = renderGraph(compiled.graph!);
      expect(rA.frames[0]!.rgba).toEqual(rB.frames[0]!.rgba);
      expect(rA.frames[0]!.normalOverride).not.toBeNull();
      assertZeroSemiAlpha(rA.frames[0]!.rgba);
      if (mode !== "map") {
        expect(hashBytes(rA.frames[0]!.rgba)).not.toBe(hashBytes(rA.frames[1]!.rgba));
      }
      seen.add(hashBytes(rA.frames[0]!.rgba));
    }
    expect(seen.size).toBe(6);
  });

  it("applies all 4 pixel.chromatic modes with preserveAlpha, snapToPalette, emissiveMap & zero semi-alpha", () => {
    expect(CHROMATIC_MODES).toEqual(["aberration", "radial", "hologram", "glitch"]);

    const seen = new Set<number>();
    for (const mode of CHROMATIC_MODES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [40, 40], frames: 2, fps: 6, loop: true },
        palette: {
          steel: "oklchRamp(#8ea4c8, 4)",
          holo: "oklchRamp(#54e2ff, 4)",
        },
        nodes: {
          s: {
            type: "draw.sdf",
            shapes: [{ kind: "polygon", points: [[20, 4], [34, 12], [32, 28], [20, 36], [8, 28], [6, 12]] }],
            ramp: "@steel",
            profile: "bevel",
            writeNormal: true,
          },
          sh: { type: "pixel.shade", in: "s", snapLightsToPalette: true },
          ch: {
            type: "pixel.chromatic",
            in: "sh",
            mode,
            amount: 2.0,
            strength: 0.9,
            scanlines: 0.5,
            preserveAlpha: mode === "hologram",
            snapToPalette: mode === "hologram",
            emissive: mode === "hologram" ? 210 : 0,
            seed: 5,
          },
          out: { type: "output.sheet", in: "ch", emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const rA = renderGraph(compiled.graph!);
      const rB = renderGraph(compiled.graph!);
      expect(rA.frames[0]!.rgba).toEqual(rB.frames[0]!.rgba);
      assertZeroSemiAlpha(rA.frames[0]!.rgba);
      if (mode === "hologram") {
        let em = 0;
        for (let i = 0; i < 40 * 40; i++) if (rA.frames[0]!.emissiveMap[i]! > 0) em++;
        expect(em).toBeGreaterThan(100);
      }
      seen.add(hashBytes(rA.frames[0]!.rgba));
    }
    expect(seen.size).toBe(4);
  });
});
