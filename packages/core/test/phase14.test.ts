import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  MOTION_PRESETS,
  VALID_DIRECTIONS,
  compileGraphText,
  generateNormalMap,
  renderGraph,
} from "../src/index";

const EXAMPLES = join(__dirname, "../../../examples");

function countOpaque(rgba: Uint8Array): number {
  let n = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! > 0) n++;
  return n;
}

describe("Phase 14 Core: 3D Voxel, Sprite Stacking, Cloth/Liquid Physics, 4-Dir RPG & Frame Events", () => {
  it("registers all 72 nodes and 9 common motion presets", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(72);
    const types = new Set(ALL_NODES.map((n) => n.type));
    expect(types.has("draw.voxel")).toBe(true);
    expect(types.has("pixel.stack")).toBe(true);
    expect(types.has("vfx.cloth")).toBe(true);
    expect(types.has("vfx.liquid")).toBe(true);

    const motionNames = new Set(MOTION_PRESETS.map((m) => m.name));
    expect(motionNames.has("walk_4dir")).toBe(true);
    expect(motionNames.has("attack_4dir")).toBe(true);
    expect(MOTION_PRESETS.length).toBe(9);
  });

  it("renders draw.voxel with 5 primitives, CSG subtraction, true 3D normals, and 0-byte determinism", () => {
    const baseDoc = {
      version: 1,
      canvas: { size: [32, 32], frames: 2, fps: 8, loop: true },
      palette: {
        metal: "oklchRamp(#6c88a8, 4)",
        gold: "oklchRamp(#e6b446, 4)",
      },
      nodes: {
        solid: {
          type: "draw.voxel",
          yaw: "t * 90 + 25",
          pitch: 28,
          voxels: [
            { kind: "box", pos: [0, 0, 0], size: [14, 10, 14], ramp: "@metal", specular: 180 },
            { kind: "sphere", pos: [0, 6, 0], size: [6, 6, 6], ramp: "@gold", emissive: 200 },
            { kind: "cylinder", pos: [-6, 0, 0], size: [4, 12, 4], ramp: "@metal" },
            { kind: "cone", pos: [6, 4, 0], size: [4, 6, 4], ramp: "@gold" },
            { kind: "pyramid", pos: [0, 0, 6], size: [5, 5, 5], ramp: "@gold" },
          ],
        },
        cut: {
          type: "draw.voxel",
          yaw: 0,
          pitch: 0,
          voxels: [
            { kind: "box", pos: [0, 0, 0], size: [16, 16, 12], ramp: "@metal" },
            { kind: "box", pos: [0, 0, 0], size: [6, 6, 20], subtract: true },
          ],
        },
        out: { type: "output.sheet", in: "solid", normal: true, emissive: true, specular: true },
      },
    };

    const c = compileGraphText(JSON.stringify(baseDoc));
    expect(c.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(c.graph).toBeTruthy();

    const r1 = renderGraph(c.graph!);
    const r2 = renderGraph(c.graph!);
    expect(Buffer.from(r1.sheet.buffer.rgba).equals(Buffer.from(r2.sheet.buffer.rgba))).toBe(true);
    expect(countOpaque(r1.frames[0]!.rgba)).toBeGreaterThan(150);
    // Frame 0 and frame 1 rotate by 45 deg -> pixels must differ
    expect(Buffer.from(r1.frames[0]!.rgba).equals(Buffer.from(r1.frames[1]!.rgba))).toBe(false);
    // True 3D normal override present and produces varied normal colors
    expect(r1.frames[0]!.normalOverride).not.toBeNull();
    const norm = generateNormalMap(r1.frames[0]!);
    const uniqueNormals = new Set<number>();
    for (let i = 0; i < norm.rgba.length; i += 4) {
      if (norm.rgba[i + 3]! > 0) uniqueNormals.add((norm.rgba[i]! << 16) | (norm.rgba[i + 1]! << 8) | norm.rgba[i + 2]!);
    }
    expect(uniqueNormals.size).toBeGreaterThan(8);

    // CSG subtract carves a hollow center hole in the box
    const cutRes = renderGraph(c.graph!, "cut");
    const centerAlpha = cutRes.frames[0]!.rgba[(16 * 32 + 16) * 4 + 3]!;
    expect(centerAlpha).toBe(0);
    expect(countOpaque(cutRes.frames[0]!.rgba)).toBeGreaterThan(80);
  });

  it("generates Sprite Stacking slice sheets (mode=slices) and rotated previews (mode=preview) deterministically", () => {
    const doc = {
      version: 1,
      canvas: { size: [64, 48], frames: 1, fps: 8, loop: false },
      palette: { wood: "oklchRamp(#9c5e34, 4)" },
      nodes: {
        slices: {
          type: "pixel.stack",
          mode: "slices",
          slices: 12,
          sliceSize: 16,
          yMin: -5,
          yMax: 5,
          voxels: [{ kind: "box", pos: [0, 0, 0], size: [12, 10, 10], ramp: "@wood" }],
        },
        preview: {
          type: "pixel.stack",
          mode: "preview",
          slices: 10,
          sliceSize: 16,
          yaw: 35,
          voxels: [{ kind: "box", pos: [0, 0, 0], size: [12, 10, 10], ramp: "@wood" }],
        },
        out: { type: "output.sheet", in: "slices" },
      },
    };
    const c = compileGraphText(JSON.stringify(doc));
    expect(c.issues.filter((i) => i.severity === "error")).toEqual([]);
    const r = renderGraph(c.graph!);
    expect(r.frames[0]!.cellSize).toBe(16);
    expect(countOpaque(r.frames[0]!.rgba)).toBeGreaterThan(800);

    const p = renderGraph(c.graph!, "preview");
    expect(countOpaque(p.frames[0]!.rgba)).toBeGreaterThan(150);
  });

  it("simulates seamless looping vfx.cloth (banner/chain) and mask-clipped vfx.liquid (potion/lava)", () => {
    const doc = {
      version: 1,
      canvas: { size: [32, 32], frames: 4, fps: 8, loop: true },
      palette: {
        cloth: "oklchRamp(#c9384a, 4)",
        lava: "oklchRamp(#ff7a20, 4)",
      },
      nodes: {
        banner: {
          type: "vfx.cloth",
          pinA: [4, 6],
          pinB: [4, 16],
          style: "banner",
          length: 16,
          ramp: "@cloth",
        },
        chain: {
          type: "vfx.cloth",
          pinA: [24, 4],
          style: "chain",
          length: 16,
          ramp: "@cloth",
        },
        bowlMask: {
          type: "draw.ellipse",
          x: 8,
          y: 12,
          w: 16,
          h: 14,
          color: "#ffffff",
        },
        lava: {
          type: "vfx.liquid",
          mask: "bowlMask",
          style: "lava",
          level: 0.7,
          ramp: "@lava",
          emissive: 220,
        },
        out: { type: "output.sheet", in: "lava", emissive: true },
      },
    };
    const c = compileGraphText(JSON.stringify(doc));
    expect(c.issues.filter((i) => i.severity === "error")).toEqual([]);

    const maskBuf = renderGraph(c.graph!, "bowlMask").frames[0]!;
    const lavaRes = renderGraph(c.graph!);
    const lavaBuf = lavaRes.frames[0]!;
    // Zero pixels outside mask!
    let outsideCount = 0;
    let emissiveCount = 0;
    for (let i = 0; i < 32 * 32; i++) {
      if (lavaBuf.rgba[i * 4 + 3]! > 0 && maskBuf.rgba[i * 4 + 3]! === 0) outsideCount++;
      if (lavaBuf.emissiveMap[i]! > 0) emissiveCount++;
    }
    expect(outsideCount).toBe(0);
    expect(emissiveCount).toBeGreaterThan(40);

    // Cloth banner & chain produce animated frames deterministically
    const b1 = renderGraph(c.graph!, "banner");
    const b2 = renderGraph(c.graph!, "banner");
    expect(Buffer.from(b1.frames[0]!.rgba).equals(Buffer.from(b2.frames[0]!.rgba))).toBe(true);
    expect(Buffer.from(b1.frames[0]!.rgba).equals(Buffer.from(b1.frames[2]!.rgba))).toBe(false);
    expect(countOpaque(renderGraph(c.graph!, "chain").frames[0]!.rgba)).toBeGreaterThan(20);
  });

  it("compiles 4-direction hero-4dir.px.json across all directions with distinct visuals and resolved socket events", () => {
    const src = readFileSync(join(EXAMPLES, "hero-4dir.px.json"), "utf8");
    const styleText = readFileSync(join(EXAMPLES, "pxgraph.style.json"), "utf8");
    const buffers = new Map<string, Uint8Array>();

    for (const dir of VALID_DIRECTIONS) {
      const c = compileGraphText(src, { loadStyle: () => styleText, clip: "attack", direction: dir });
      expect(c.issues.filter((i) => i.severity === "error")).toEqual([]);
      expect(c.graph?.activeDirection).toBe(dir);
      const r = renderGraph(c.graph!);
      expect(r.events).toHaveLength(3);
      const slash = r.events!.find((e) => e.name === "sfx_slash");
      expect(slash?.frame).toBe(1);
      expect(slash?.socket).toBe("handR");
      expect(slash?.pos).toBeDefined();
      buffers.set(dir, r.frames[2]!.rgba);
    }

    // All 4 directions produce visually distinct sprites
    const dirs = [...VALID_DIRECTIONS];
    for (let i = 0; i < dirs.length; i++) {
      for (let j = i + 1; j < dirs.length; j++) {
        expect(Buffer.from(buffers.get(dirs[i]!)!).equals(Buffer.from(buffers.get(dirs[j]!)!))).toBe(false);
      }
    }

    // Unknown socket reference in events triggers E_EVENT
    const bad = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 2 },
        events: [{ frame: 0, name: "boom", socket: "missingSocket" }],
        nodes: {
          r: { type: "draw.rect", x: 2, y: 2, w: 4, h: 4, color: "#ffffff" },
          out: { type: "output.sheet", in: "r" },
        },
      }),
    );
    expect(bad.issues.some((i) => i.code === "E_EVENT")).toBe(true);
  });
});
