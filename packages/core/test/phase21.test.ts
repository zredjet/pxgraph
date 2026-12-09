import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  BLOOM_SOURCES,
  LAYER_BLEND_MODES,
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

describe("Phase 21 Core: composite.layers v2 (Aseprite Blend/Clip/Opacity/Dither), pixel.bloom & pixel.rimlight", () => {
  it("supports all 13 composite.layers v2 blend modes (multiply/screen/add/overlay/softLight/clip), animatable opacity, blueNoise dither & snapToPalette with zero semi-alpha", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(84);
    expect(LAYER_BLEND_MODES).toEqual([
      "normal",
      "subtract",
      "mask",
      "replace",
      "behind",
      "heightAdd",
      "maxHeight",
      "multiply",
      "screen",
      "add",
      "overlay",
      "softLight",
      "clip",
    ]);

    const newModes = ["multiply", "screen", "add", "overlay", "softLight", "clip"] as const;
    const baseOnly = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [24, 24], frames: 1, fps: 1, loop: false },
        palette: { steel: "oklchRamp(#6c84a8, 4)" },
        nodes: {
          base: { type: "draw.ellipse", x: 4, y: 4, w: 16, h: 16, ramp: "@steel", profile: "dome" },
          sh: { type: "pixel.shade", in: "base" },
          out: { type: "output.sheet", in: "sh" },
        },
      }),
    );
    const baseBuf = renderGraph(baseOnly.graph!).frames[0]!;

    const hashes = new Set<number>();
    for (const mode of newModes) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [24, 24], frames: 1, fps: 1, loop: false },
        palette: {
          steel: "oklchRamp(#6c84a8, 4)",
          accent: "oklchRamp(#e86a42, 4)",
        },
        nodes: {
          base: { type: "draw.ellipse", x: 4, y: 4, w: 16, h: 16, ramp: "@steel", profile: "dome" },
          sh: { type: "pixel.shade", in: "base" },
          over: { type: "draw.rect", x: 8, y: 2, w: 12, h: 20, color: "@accent[2]" },
          comp: {
            type: "composite.layers",
            layers: ["sh", { in: "over", mode, opacity: 0.85, dither: "none" }],
          },
          out: { type: "output.sheet", in: "comp" },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const r1 = renderGraph(compiled.graph!).frames[0]!;
      const r2 = renderGraph(compiled.graph!).frames[0]!;
      expect(r1.rgba).toEqual(r2.rgba);
      assertZeroSemiAlpha(r1.rgba);
      hashes.add(hashBytes(r1.rgba));

      if (mode === "clip") {
        // clip は下層シルエット外へ 1px たりともはみ出さない
        for (let i = 0; i < 24 * 24; i++) {
          if (baseBuf.rgba[i * 4 + 3]! === 0) {
            expect(r1.rgba[i * 4 + 3]!).toBe(0);
          }
        }
      }
    }
    expect(hashes.size).toBe(6);

    // アニメ可能 opacity + blueNoise ディザ + snapToPalette 検証
    const animText = JSON.stringify({
      version: 1,
      canvas: { size: [24, 24], frames: 4, fps: 6, loop: false },
      palette: {
        steel: "oklchRamp(#6c84a8, 4)",
        glow: "oklchRamp(#4ee4ff, 4)",
      },
      nodes: {
        base: { type: "draw.rect", x: 2, y: 2, w: 20, h: 20, ramp: "@steel", profile: "dome" },
        sh: { type: "pixel.shade", in: "base" },
        wash: { type: "draw.rect", x: 2, y: 2, w: 20, h: 20, color: "@glow[3]" },
        comp: {
          type: "composite.layers",
          snapToPalette: true,
          layers: ["sh", { in: "wash", mode: "add", opacity: "0.2 + t * 0.8", dither: "blueNoise" }],
        },
        out: { type: "output.sheet", in: "comp" },
      },
    });
    const animCompiled = compileGraphText(animText);
    expect(animCompiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const animRes = renderGraph(animCompiled.graph!);
    expect(hashBytes(animRes.frames[0]!.rgba)).not.toBe(hashBytes(animRes.frames[3]!.rgba));
    for (const f of animRes.frames) {
      assertZeroSemiAlpha(f.rgba);
      // パレット 8 色以内へスナップされる
      const cols = new Set<number>();
      for (let i = 0; i < f.rgba.length; i += 4) {
        if (f.rgba[i + 3]! > 0) cols.add((f.rgba[i]! << 16) | (f.rgba[i + 1]! << 8) | f.rgba[i + 2]!);
      }
      expect(cols.size).toBeLessThanOrEqual(8);
    }
  });

  it("renders pixel.bloom across emissive/luma/both sources, 4-point star glare, insideOnly & snapToPalette deterministically", () => {
    expect(BLOOM_SOURCES).toEqual(["emissive", "luma", "both"]);

    const makeBloomGraph = (bloomParams: Record<string, unknown>) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 1, loop: false },
        palette: {
          dark: "oklchRamp(#38445c, 4)",
          neon: "oklchRamp(#52ecff, 4)",
        },
        nodes: {
          plate: { type: "draw.rect", x: 10, y: 10, w: 12, h: 12, ramp: "@dark", profile: "dome" },
          core: { type: "draw.rect", x: 14, y: 14, w: 4, h: 4, color: "@neon[3]" },
          coreGlow: { type: "pixel.glow", in: "core", color: "@neon[2]", radius: 1 },
          comp: { type: "composite.layers", layers: ["plate", "coreGlow"] },
          sh: { type: "pixel.shade", in: "comp" },
          bl: { type: "pixel.bloom", in: "sh", ...bloomParams },
          out: { type: "output.sheet", in: "bl", emissive: true },
        },
      });

    const baseCompiled = compileGraphText(makeBloomGraph({ intensity: 0 }));
    const baseBuf = renderGraph(baseCompiled.graph!).frames[0]!;
    let baseOpaque = 0;
    for (let i = 3; i < baseBuf.rgba.length; i += 4) if (baseBuf.rgba[i] === 255) baseOpaque++;

    // 外周ハロー + 4 芒スターグレア（silhouettes 拡大・決定性・半透明ゼロ・emissive 出力）
    const starCompiled = compileGraphText(
      makeBloomGraph({
        source: "emissive",
        radius: 5,
        intensity: 1.0,
        starLength: 10,
        starAngle: 0,
        dither: "blueNoise",
        snapToPalette: true,
        cleanOrphans: true,
      }),
    );
    expect(starCompiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const starA = renderGraph(starCompiled.graph!).frames[0]!;
    const starB = renderGraph(starCompiled.graph!).frames[0]!;
    expect(starA.rgba).toEqual(starB.rgba);
    assertZeroSemiAlpha(starA.rgba);

    let starOpaque = 0;
    let starEmissive = 0;
    for (let i = 0; i < 32 * 32; i++) {
      if (starA.rgba[i * 4 + 3] === 255) starOpaque++;
      if (starA.emissiveMap[i]! > 0) starEmissive++;
    }
    expect(starOpaque).toBeGreaterThan(baseOpaque);
    expect(starEmissive).toBeGreaterThan(16);

    // insideOnly: true はシルエットを 1px も広げないが内部を照らす
    const insideCompiled = compileGraphText(
      makeBloomGraph({ source: "both", threshold: 0.7, radius: 5, intensity: 1.0, insideOnly: true }),
    );
    const insideBuf = renderGraph(insideCompiled.graph!).frames[0]!;
    assertZeroSemiAlpha(insideBuf.rgba);
    for (let i = 0; i < 32 * 32; i++) {
      expect(insideBuf.rgba[i * 4 + 3]).toBe(baseBuf.rgba[i * 4 + 3]);
    }
    expect(hashBytes(insideBuf.rgba)).not.toBe(hashBytes(baseBuf.rgba));

    // luma ソースでも高輝度画素からブルームが発生
    const lumaCompiled = compileGraphText(
      makeBloomGraph({ source: "luma", threshold: 0.72, radius: 4, intensity: 0.9, tint: "#ff88cc" }),
    );
    const lumaBuf = renderGraph(lumaCompiled.graph!).frames[0]!;
    assertZeroSemiAlpha(lumaBuf.rgba);
    expect(hashBytes(lumaBuf.rgba)).not.toBe(hashBytes(baseBuf.rgba));
  });

  it("applies directional pixel.rimlight on opposite silhouette edges with skipOutline, softenOutline, maskRamp & emissive", () => {
    const makeRimGraph = (rimParams: Record<string, unknown>) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 1, loop: false },
        palette: {
          steel: "oklchRamp(#566886, 4)",
          cloth: "oklchRamp(#7a4262, 4)",
          rim: "#88f4ff",
        },
        nodes: {
          left: { type: "draw.ellipse", x: 5, y: 6, w: 14, h: 20, ramp: "@steel", profile: "dome" },
          right: { type: "draw.ellipse", x: 13, y: 6, w: 14, h: 20, ramp: "@cloth", profile: "dome" },
          comp: { type: "composite.layers", layers: ["left", "right"] },
          sh: { type: "pixel.shade", in: "comp" },
          ol: { type: "pixel.outline", in: "sh", mode: "solid", color: "#121020" },
          rm: { type: "pixel.rimlight", in: "ol", ...rimParams },
          out: { type: "output.sheet", in: "rm", emissive: true },
        },
      });

    // 右上逆光 vs 左下逆光で発光画素の重心 X が左右反転すること
    const rightRes = renderGraph(
      compileGraphText(
        makeRimGraph({ light: [0.9, -0.4], color: "@rim", strength: 0.9, skipOutline: true, snapToPalette: false }),
      ).graph!,
    ).frames[0]!;
    const leftRes = renderGraph(
      compileGraphText(
        makeRimGraph({ light: [-0.9, 0.4], color: "@rim", strength: 0.9, skipOutline: true, snapToPalette: false }),
      ).graph!,
    ).frames[0]!;

    assertZeroSemiAlpha(rightRes.rgba);
    assertZeroSemiAlpha(leftRes.rgba);
    expect(hashBytes(rightRes.rgba)).not.toBe(hashBytes(leftRes.rgba));

    const avgEmissiveX = (buf: typeof rightRes) => {
      let sx = 0;
      let cnt = 0;
      for (let y = 0; y < 32; y++) {
        for (let x = 0; x < 32; x++) {
          if (buf.emissiveMap[y * 32 + x]! > 0) {
            sx += x;
            cnt++;
          }
        }
      }
      return { avgX: cnt > 0 ? sx / cnt : -1, cnt };
    };
    const rStats = avgEmissiveX(rightRes);
    const lStats = avgEmissiveX(leftRes);
    expect(rStats.cnt).toBeGreaterThan(8);
    expect(lStats.cnt).toBeGreaterThan(8);
    expect(rStats.avgX).toBeGreaterThan(18);
    expect(lStats.avgX).toBeLessThan(14);

    // softenOutline: true で輪郭側も変化する
    const softRes = renderGraph(
      compileGraphText(
        makeRimGraph({
          light: [0.9, -0.4],
          color: "@rim",
          strength: 0.9,
          skipOutline: true,
          softenOutline: true,
          snapToPalette: false,
        }),
      ).graph!,
    ).frames[0]!;
    expect(hashBytes(softRes.rgba)).not.toBe(hashBytes(rightRes.rgba));

    // maskRamp: "@steel" で右側 @cloth にはリムが乗らない
    const maskedCompiled = compileGraphText(
      makeRimGraph({
        light: [0.9, -0.4],
        color: "@rim",
        strength: 0.9,
        maskRamp: "@steel",
        skipOutline: true,
        snapToPalette: false,
      }),
    );
    expect(maskedCompiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const maskedA = renderGraph(maskedCompiled.graph!).frames[0]!;
    const maskedB = renderGraph(maskedCompiled.graph!).frames[0]!;
    expect(maskedA.rgba).toEqual(maskedB.rgba);
    const maskedStats = avgEmissiveX(maskedA);
    expect(maskedStats.cnt).toBeLessThan(rStats.cnt);
  });
});
