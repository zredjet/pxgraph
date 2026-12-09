import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  DRAPE_STYLES,
  MOUNTAIN_STYLES,
  VINE_MODES,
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

describe("Phase 22 Core: draw.mountain, draw.vine, draw.drape & pixel.stylize", () => {
  it("renders all 4 draw.mountain styles with snowLine, multi-ridge depth, seamless scroll & 3D normalOverride", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(88);
    expect(MOUNTAIN_STYLES).toEqual(["alpine", "craggy", "mesa", "volcanic"]);

    const seen = new Set<number>();
    for (const style of MOUNTAIN_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [48, 32], frames: 4, fps: 6, loop: true },
        nodes: {
          m: {
            type: "draw.mountain",
            style,
            peakHeight: 24,
            ridges: 2,
            peaks: style === "volcanic" ? 1 : 3,
            snowLine: 0.58,
            scroll: 1,
            dither: "blueNoise",
            seed: 4,
          },
          out: { type: "output.sheet", in: "m", normal: true },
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
      seen.add(hashBytes(resA.frames[0]!.rgba));
    }
    expect(seen.size).toBe(4);
  });

  it("renders all 3 draw.vine modes (hanging/climbing/drape) with blossoms, emissiveMap & seamless sway", () => {
    expect(VINE_MODES).toEqual(["hanging", "climbing", "drape"]);

    const seen = new Set<number>();
    for (const mode of VINE_MODES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [40, 40], frames: 4, fps: 6, loop: true },
        nodes: {
          v: {
            type: "draw.vine",
            mode,
            from: mode === "climbing" ? [8, 36] : [4, 6],
            to: mode === "climbing" ? [32, 6] : [36, 8],
            sag: 14,
            strands: 2,
            leafSize: 3,
            flowerColor: "#ff9cc4",
            flowerDensity: 0.5,
            flowerEmissive: 200,
            sway: 2.0,
            seed: 7,
          },
          out: { type: "output.sheet", in: "v", normal: true, emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const resA = renderGraph(compiled.graph!);
      const resB = renderGraph(compiled.graph!);
      expect(resA.frames[0]!.rgba).toEqual(resB.frames[0]!.rgba);
      expect(hashBytes(resA.frames[0]!.rgba)).not.toBe(hashBytes(resA.frames[1]!.rgba));
      assertZeroSemiAlpha(resA.frames[0]!.rgba);

      let opaque = 0;
      let em = 0;
      for (let i = 0; i < 40 * 40; i++) {
        if (resA.frames[0]!.rgba[i * 4 + 3] === 255) opaque++;
        if (resA.frames[0]!.emissiveMap[i]! > 0) em++;
      }
      expect(opaque).toBeGreaterThan(30);
      expect(em).toBeGreaterThan(0);
      seen.add(hashBytes(resA.frames[0]!.rgba));
    }
    expect(seen.size).toBe(3);
  });

  it("renders all 4 draw.drape styles with 2-pin support, sculpted 3D folds, trim, wave loop & pixel.shade velvet integration", () => {
    expect(DRAPE_STYLES).toEqual(["cape", "curtain", "banner", "scarf"]);

    const seen = new Set<number>();
    for (const style of DRAPE_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [40, 40], frames: 4, fps: 6, loop: true },
        palette: { cloth: "oklchRamp(#c23456, 4)" },
        nodes: {
          d: {
            type: "draw.drape",
            style,
            pins: [
              [12, 6],
              [28, 6],
            ],
            length: 26,
            flare: style === "cape" ? 0.4 : 0.05,
            folds: 5,
            foldDepth: 0.9,
            wind: style === "scarf" ? 8 : 0,
            waveAmp: 1.5,
            trimColor: "#f0c864",
            ramp: "@cloth",
            writeNormal: true,
          },
          sh: { type: "pixel.shade", in: "d", material: "velvet", dither: "blueNoise" },
          out: { type: "output.sheet", in: "sh", normal: true },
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
      seen.add(hashBytes(resA.frames[0]!.rgba));
    }
    expect(seen.size).toBe(4);
  });

  it("applies pixel.stylize edgeRoughness, toneBreakup & maskRamp-targeted anisoSheen with specularMap output and zero semi-alpha", () => {
    const makeStylize = (stylizeParams: Record<string, unknown>) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [36, 36], frames: 1, fps: 1, loop: false },
        palette: {
          hair: "oklchRamp(#98b0e0, 4)",
          skin: "oklchRamp(#f0c0a0, 4)",
        },
        nodes: {
          h: { type: "draw.ellipse", x: 6, y: 4, w: 24, h: 16, ramp: "@hair", profile: "dome" },
          f: { type: "draw.ellipse", x: 10, y: 16, w: 16, h: 14, ramp: "@skin", profile: "dome" },
          comp: { type: "composite.layers", layers: ["h", "f"] },
          sh: { type: "pixel.shade", in: "comp" },
          st: { type: "pixel.stylize", in: "sh", ...stylizeParams },
          out: { type: "output.sheet", in: "st", specular: true },
        },
      });

    const baseBuf = renderGraph(
      compileGraphText(makeStylize({ edgeRoughness: 0, toneBreakup: 0, anisoSheen: 0 })).graph!,
    ).frames[0]!;
    const roughBuf = renderGraph(
      compileGraphText(makeStylize({ edgeRoughness: 0.55, toneBreakup: 0.55, anisoSheen: 0, seed: 3 })).graph!,
    ).frames[0]!;
    const sheenCompiled = compileGraphText(
      makeStylize({
        maskRamp: "@hair",
        edgeRoughness: 0,
        toneBreakup: 0.4,
        anisoSheen: 0.95,
        sheenArc: 0.4,
        sheenStrands: 0.7,
        sheenColor: "@hair[3]",
      }),
    );
    expect(sheenCompiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const sheenA = renderGraph(sheenCompiled.graph!).frames[0]!;
    const sheenB = renderGraph(sheenCompiled.graph!).frames[0]!;

    expect(sheenA.rgba).toEqual(sheenB.rgba);
    assertZeroSemiAlpha(roughBuf.rgba);
    assertZeroSemiAlpha(sheenA.rgba);
    expect(hashBytes(roughBuf.rgba)).not.toBe(hashBytes(baseBuf.rgba));
    expect(hashBytes(sheenA.rgba)).not.toBe(hashBytes(baseBuf.rgba));

    // maskRamp: "@hair" により @skin 領域（下半分）へは追加の光沢 specular が書き込まれない
    let hairSpecBoost = 0;
    let skinSpecBoost = 0;
    for (let y = 0; y < 36; y++) {
      for (let x = 0; x < 36; x++) {
        const idx = y * 36 + x;
        if (sheenA.specularMap[idx]! > baseBuf.specularMap[idx]!) {
          if (y < 20) hairSpecBoost++;
          else if (y > 22) skinSpecBoost++;
        }
      }
    }
    expect(hairSpecBoost).toBeGreaterThan(6);
    expect(skinSpecBoost).toBe(0);
  });
});
