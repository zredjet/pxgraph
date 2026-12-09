import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  DEFORM_MODES,
  SDF_OPS,
  SDF_PRIMITIVE_KINDS,
  VOXEL_PATTERN_KINDS,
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

describe("Phase 19 Core: draw.sdf (2D Boolean/Smooth SDF + analytical normal), xform.deform (bend/perspective/bulge/cage), and draw.voxel v2 (3D UV patterns, castShadows, 3D AO)", () => {
  it("evaluates all 8 draw.sdf primitives, 5 CSG ops, onion shell, noise displacement, and writes analytical normalOverride", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(76);
    expect(SDF_PRIMITIVE_KINDS).toHaveLength(8);
    expect(SDF_OPS).toHaveLength(5);

    const text = JSON.stringify({
      version: 1,
      canvas: { size: [40, 40], frames: 1, fps: 1, loop: false },
      palette: {
        steel: "oklchRamp(#96b0cc, 4)",
        gold: "oklchRamp(#e6b648, 4)",
      },
      nodes: {
        sdf: {
          type: "draw.sdf",
          shapes: [
            { kind: "roundedBox", pos: [20, 20], size: [26, 26], r2: 5 },
            { kind: "circle", op: "smoothUnion", smoothK: 3.5, pos: [20, 32], r: 6 },
            { kind: "capsule", op: "smoothUnion", smoothK: 2.0, pos: [10, 12], to: [10, 24], r: 2.5, r2: 1.5, ramp: "@gold" },
            { kind: "box", op: "union", pos: [30, 18], size: [4, 10] },
            { kind: "star", op: "smoothSubtract", smoothK: 1.0, pos: [20, 18], r: 6, r2: 2.8, spikes: 5 },
            { kind: "crescent", op: "union", pos: [20, 10], r: 4, r2: 3.2, cutOffset: [1.5, -1.5], ramp: "@gold" },
            { kind: "ring", op: "union", pos: [20, 18], r: 9, r2: 1.4, ramp: "@gold" },
            { kind: "polygon", op: "intersect", points: [[2, 2], [38, 2], [38, 38], [2, 38]] },
          ],
          noiseAmp: 0.4,
          noiseFreq: 0.3,
          seed: 7,
          ramp: "@steel",
          profile: "dome",
          bevelPx: 6,
          writeNormal: true,
        },
        shaded: { type: "pixel.shade", in: "sdf", material: "chrome" },
        out: { type: "output.sheet", in: "shaded", normal: true },
      },
    });
    const compiled = compileGraphText(text);
    expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const resA = renderGraph(compiled.graph!);
    const resB = renderGraph(compiled.graph!);
    const bufA = resA.frames[0]!;
    expect(bufA.rgba).toEqual(resB.frames[0]!.rgba);
    expect(bufA.normalOverride).not.toBeNull();

    // 中央 (20, 18) は star による smoothSubtract でくり抜かれている
    expect(bufA.rgba[(18 * 40 + 20) * 4 + 3]).toBe(0);
    // 周囲には不透明画素＋実 3D 法線が書き込まれている
    let opaqueCount = 0;
    let normalCount = 0;
    for (let i = 0; i < 40 * 40; i++) {
      const a = bufA.rgba[i * 4 + 3]!;
      expect(a === 0 || a === 255).toBe(true);
      if (a === 255) {
        opaqueCount++;
        if (bufA.normalOverride![i * 4 + 3]! > 0) normalCount++;
      }
    }
    expect(opaqueCount).toBeGreaterThan(200);
    expect(normalCount).toBe(opaqueCount);
  });

  it("applies all 4 xform.deform modes (bend/perspective/bulge/cage) deterministically with zero semi-alpha and preserved metadata", () => {
    expect(DEFORM_MODES).toEqual(["bend", "perspective", "bulge", "cage"]);

    const makeGraph = (deformCfg: Record<string, unknown>) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 1, loop: false },
        palette: { steel: "oklchRamp(#96b0cc, 4)" },
        nodes: {
          rect: { type: "draw.rect", x: 10, y: 6, w: 12, h: 20, radius: 2, ramp: "@steel", profile: "dome" },
          def: { type: "xform.deform", in: "rect", ...deformCfg },
          out: { type: "output.sheet", in: "def" },
        },
      });

    const baseBuf = renderGraph(compileGraphText(makeGraph({ mode: "bend", angle: 0 })).graph!).frames[0]!;
    const configs: Array<Record<string, unknown>> = [
      { mode: "bend", axis: "y", angle: 32 },
      { mode: "perspective", turnY: 36, perspDepth: 0.3 },
      { mode: "bulge", strength: 0.55, radius: 14 },
      { mode: "cage", tl: [3, 1], tr: [-2, 2], br: [2, -1], bl: [-3, 0] },
    ];

    const seen = new Set<number>();
    for (const cfg of configs) {
      const compiled = compileGraphText(makeGraph(cfg));
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const bufA = renderGraph(compiled.graph!).frames[0]!;
      const bufB = renderGraph(compiled.graph!).frames[0]!;
      expect(bufA.rgba).toEqual(bufB.rgba);

      let opaque = 0;
      let withRamp = 0;
      for (let i = 0; i < 32 * 32; i++) {
        const a = bufA.rgba[i * 4 + 3]!;
        expect(a === 0 || a === 255).toBe(true);
        if (a === 255) {
          opaque++;
          if (bufA.rampId[i]! > 0) withRamp++;
        }
      }
      expect(opaque).toBeGreaterThan(80);
      expect(withRamp).toBe(opaque);
      const h = hashBytes(bufA.rgba);
      expect(h).not.toBe(hashBytes(baseBuf.rgba));
      seen.add(h);
    }
    expect(seen.size).toBe(4);
  });

  it("supports draw.voxel v2 3D local-UV patterns, 3D raycast castShadows, and 3D junction AO deterministically", () => {
    expect(VOXEL_PATTERN_KINDS).toEqual(["none", "panel", "rivets", "stripes", "checker", "brick", "vent"]);

    const makeVoxel = (extra: Record<string, unknown>, pattern = "none") =>
      JSON.stringify({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 1, loop: false },
        palette: { armor: "oklchRamp(#6c9472, 4)" },
        nodes: {
          v: {
            type: "draw.voxel",
            yaw: 35,
            pitch: 24,
            scale: 1.2,
            ...extra,
            voxels: [
              { kind: "box", pos: [0, -3, 0], size: [14, 6, 14], ramp: "@armor", pattern },
              { kind: "box", pos: [-3, 3, -2], size: [6, 7, 6], ramp: "@armor" },
            ],
          },
          out: { type: "output.sheet", in: "v", normal: true },
        },
      });

    const base = renderGraph(compileGraphText(makeVoxel({})).graph!).frames[0]!;
    const baseHash = hashBytes(base.rgba);

    // 各 3D パターンが元画像から明確に変化し 0 バイト決定的
    for (const pat of VOXEL_PATTERN_KINDS.filter((p) => p !== "none")) {
      const compiled = compileGraphText(makeVoxel({}, pat));
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const a = renderGraph(compiled.graph!).frames[0]!;
      const b = renderGraph(compiled.graph!).frames[0]!;
      expect(a.rgba).toEqual(b.rgba);
      expect(hashBytes(a.rgba), `pattern=${pat} should alter voxel surface`).not.toBe(baseHash);
    }

    // 3D castShadows と 3D AO も有効時に明確な陰影差を生む
    const shadowed = renderGraph(compileGraphText(makeVoxel({ castShadows: true, shadowStrength: 0.45 })).graph!).frames[0]!;
    const aoBuf = renderGraph(compileGraphText(makeVoxel({ ao: 0.8, aoRadius: 2.5 })).graph!).frames[0]!;
    expect(hashBytes(shadowed.rgba)).not.toBe(baseHash);
    expect(hashBytes(aoBuf.rgba)).not.toBe(baseHash);
  });
});
