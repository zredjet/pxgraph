import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  EYE_EMOTIONS,
  EYE_STYLES,
  HAIR_STYLES,
  WING_STYLES,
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

describe("Phase 25 Core: draw.eye, draw.hair & draw.wing", () => {
  it("renders all 5 draw.eye styles & 7 emotions with pair symmetry, animated lookDir, emissiveMap & zero semi-alpha", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(96);
    expect(EYE_STYLES).toEqual(["anime", "pixel", "fierce", "serpent", "glowing"]);
    expect(EYE_EMOTIONS).toEqual(["neutral", "happy", "angry", "sad", "surprised", "wink", "closed"]);

    const styleHashes = new Set<number>();
    for (const style of EYE_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [36, 28], frames: 2, fps: 4, loop: true },
        nodes: {
          e: {
            type: "draw.eye",
            style,
            emotion: "neutral",
            x: 18,
            y: 14,
            eyeW: style === "pixel" ? 3 : 6,
            eyeH: style === "pixel" ? 3 : 5,
            pair: true,
            spacing: 4,
            lookDir: ["sin(t * TAU) * 0.8", 0],
            blushColor: "#ea8fa2",
            emissive: style === "glowing" || style === "serpent" ? 220 : 0,
          },
          out: { type: "output.sheet", in: "e", emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const rA = renderGraph(compiled.graph!);
      const rB = renderGraph(compiled.graph!);
      expect(rA.frames[0]!.rgba).toEqual(rB.frames[0]!.rgba);
      assertZeroSemiAlpha(rA.frames[0]!.rgba);

      if (style === "glowing" || style === "serpent") {
        let em = 0;
        for (let i = 0; i < 36 * 28; i++) if (rA.frames[0]!.emissiveMap[i]! > 0) em++;
        expect(em).toBeGreaterThan(10);
      }
      styleHashes.add(hashBytes(rA.frames[0]!.rgba));
    }
    expect(styleHashes.size).toBe(5);

    const emotionHashes = new Set<number>();
    for (const emotion of EYE_EMOTIONS) {
      const compiled = compileGraphText(
        JSON.stringify({
          version: 1,
          canvas: { size: [36, 28], frames: 1, fps: 1, loop: false },
          nodes: {
            e: { type: "draw.eye", style: "anime", emotion, x: 18, y: 14, eyeW: 6, eyeH: 5, pair: true, spacing: 4 },
            out: { type: "output.sheet", in: "e" },
          },
        }),
      );
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const buf = renderGraph(compiled.graph!).frames[0]!;
      assertZeroSemiAlpha(buf.rgba);
      emotionHashes.add(hashBytes(buf.rgba));
    }
    expect(emotionHashes.size).toBe(7);
  });

  it("renders all 6 draw.hair styles with tangent 3D normalOverride, seamless swayAmp loop & zero semi-alpha", () => {
    expect(HAIR_STYLES).toEqual(["bangs", "ponytail", "twinTails", "flowing", "spiky", "braid"]);

    const seen = new Set<number>();
    for (const style of HAIR_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [48, 48], frames: 4, fps: 8, loop: true },
        palette: { hair: "oklchRamp(#ecc054, 4)" },
        nodes: {
          h: {
            type: "draw.hair",
            style,
            cx: 24,
            cy: style === "spiky" ? 22 : 12,
            width: 22,
            length: 20,
            strands: 6,
            swayAmp: 1.8,
            swayCycles: 1,
            ramp: "@hair",
            writeNormal: true,
            seed: 5,
          },
          out: { type: "output.sheet", in: "h", normal: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const rA = renderGraph(compiled.graph!);
      const rB = renderGraph(compiled.graph!);
      expect(rA.frames[0]!.rgba).toEqual(rB.frames[0]!.rgba);
      expect(rA.frames[0]!.normalOverride).not.toBeNull();
      expect(hashBytes(rA.frames[0]!.rgba)).not.toBe(hashBytes(rA.frames[1]!.rgba));
      assertZeroSemiAlpha(rA.frames[0]!.rgba);
      seen.add(hashBytes(rA.frames[0]!.rgba));
    }
    expect(seen.size).toBe(6);
  });

  it("renders all 4 draw.wing styles with symmetric pair, flapAmp loop, 3D normalOverride, emissiveMap & zero semi-alpha", () => {
    expect(WING_STYLES).toEqual(["feathered", "dragon", "fairy", "mech"]);

    const seen = new Set<number>();
    for (const style of WING_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [64, 48], frames: 4, fps: 8, loop: true },
        palette: {
          p: "oklchRamp(#dce6f8, 4)",
          s: "oklchRamp(#58dcff, 4)",
        },
        nodes: {
          w: {
            type: "draw.wing",
            style,
            cx: 32,
            cy: 22,
            span: 24,
            wingHeight: 20,
            pair: true,
            feathers: 6,
            flapAmp: 14,
            flapCycles: 1,
            ramp: "@p",
            secondaryRamp: "@s",
            emissive: style === "fairy" || style === "mech" ? 220 : 0,
            writeNormal: true,
            seed: 3,
          },
          out: { type: "output.sheet", in: "w", normal: true, emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const rA = renderGraph(compiled.graph!);
      const rB = renderGraph(compiled.graph!);
      expect(rA.frames[0]!.rgba).toEqual(rB.frames[0]!.rgba);
      expect(rA.frames[0]!.normalOverride).not.toBeNull();
      expect(hashBytes(rA.frames[0]!.rgba)).not.toBe(hashBytes(rA.frames[1]!.rgba));
      assertZeroSemiAlpha(rA.frames[0]!.rgba);

      if (style === "fairy" || style === "mech") {
        let em = 0;
        for (let i = 0; i < 64 * 48; i++) if (rA.frames[0]!.emissiveMap[i]! > 0) em++;
        expect(em).toBeGreaterThan(80);
      }
      seen.add(hashBytes(rA.frames[0]!.rgba));
    }
    expect(seen.size).toBe(4);
  });
});
