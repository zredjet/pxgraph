import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  AURA_STYLES,
  EXPLOSION_STYLES,
  TRAIL_STYLES,
  TRAIL_Z_HALVES,
  compileGraphText,
  compileSceneText,
  composeScene,
  renderGraph,
  type LoadedSceneAsset,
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

describe("Phase 28 Core: vfx.aura, vfx.explosion, vfx.trail (105 nodes) & Scene Engine v4", () => {
  it("renders all 5 vfx.aura styles with silhouette hug, orbiting Z orbs, emissiveMap & zero semi-alpha", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(105);
    expect(AURA_STYLES).toEqual(["kiFlame", "barrier", "sacred", "shadow", "electric"]);

    const hashes = new Set<number>();
    for (const style of AURA_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [48, 48], frames: 4, fps: 8, loop: true },
        palette: { armor: "oklchRamp(#90a4c8, 4)" },
        nodes: {
          body: {
            type: "draw.sdf",
            shapes: [
              { kind: "circle", pos: [24, 16], r: 5 },
              { kind: "roundedBox", op: "union", pos: [24, 28], size: [12, 14], r2: 2 },
            ],
            ramp: "@armor",
            profile: "dome",
            writeNormal: true,
          },
          au: {
            type: "vfx.aura",
            in: "body",
            style,
            thickness: 6,
            intensity: 1.0,
            speed: 1,
            orbitOrbs: 3,
            frontOverlay: 0.35,
            dither: "bayer4",
            emissive: 235,
            seed: 5,
          },
          out: { type: "output.sheet", in: "au", normal: true, emissive: true },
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

      let em = 0;
      for (let i = 0; i < 48 * 48; i++) if (rA.frames[0]!.emissiveMap[i]! > 0) em++;
      expect(em).toBeGreaterThan(80);
      hashes.add(hashBytes(rA.frames[0]!.rgba));
    }
    expect(hashes.size).toBe(5);
  });

  it("renders all 4 vfx.explosion styles & 4-stage choreography with spherical normalOverride, emissiveMap & zero semi-alpha", () => {
    expect(EXPLOSION_STYLES).toEqual(["fireball", "plasma", "holy", "smokePlume"]);

    const styleHashes = new Set<number>();
    for (const style of EXPLOSION_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [52, 52], frames: 4, fps: 10, loop: false },
        nodes: {
          e: {
            type: "vfx.explosion",
            style,
            radius: 19,
            progress: "0.10 + t * 0.75",
            sparks: 8,
            shockRing: true,
            dither: "bayer4",
            emissive: 245,
            writeNormal: true,
            seed: 5,
          },
          out: { type: "output.sheet", in: "e", normal: true, emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const rA = renderGraph(compiled.graph!);
      const rB = renderGraph(compiled.graph!);
      expect(rA.frames[1]!.rgba).toEqual(rB.frames[1]!.rgba);
      expect(rA.frames[1]!.normalOverride).not.toBeNull();
      assertZeroSemiAlpha(rA.frames[1]!.rgba);
      // 4 段階すべて異なるフレームになる
      const fHashes = new Set(rA.frames.map((f) => hashBytes(f.rgba)));
      expect(fHashes.size).toBe(4);
      styleHashes.add(hashBytes(rA.frames[1]!.rgba));
    }
    expect(styleHashes.size).toBe(4);
  });

  it("renders all 4 vfx.trail styles & zHalf splits with headGlow, emissiveMap & zero semi-alpha", () => {
    expect(TRAIL_STYLES).toEqual(["ribbon", "comet", "spark", "ribbonArc"]);
    expect(TRAIL_Z_HALVES).toEqual(["all", "front", "back"]);

    const styleHashes = new Set<number>();
    for (const style of TRAIL_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [48, 48], frames: 4, fps: 8, loop: true },
        nodes: {
          tr: {
            type: "vfx.trail",
            style,
            radius: 18,
            squashY: 0.45,
            angle: -18,
            width: 4.5,
            tailLength: 0.72,
            headGlow: true,
            dither: "bayer4",
            emissive: 240,
            seed: 5,
          },
          out: { type: "output.sheet", in: "tr", emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const rA = renderGraph(compiled.graph!);
      const rB = renderGraph(compiled.graph!);
      expect(rA.frames[0]!.rgba).toEqual(rB.frames[0]!.rgba);
      assertZeroSemiAlpha(rA.frames[0]!.rgba);
      expect(hashBytes(rA.frames[0]!.rgba)).not.toBe(hashBytes(rA.frames[1]!.rgba));
      styleHashes.add(hashBytes(rA.frames[0]!.rgba));
    }
    expect(styleHashes.size).toBe(4);

    // ribbonArc zHalf="front" / "back" / "all" がすべて明確に異なること
    const zHashes = new Set<number>();
    for (const zHalf of TRAIL_Z_HALVES) {
      const compiled = compileGraphText(
        JSON.stringify({
          version: 1,
          canvas: { size: [48, 48], frames: 1, fps: 1, loop: false },
          nodes: {
            tr: { type: "vfx.trail", style: "ribbonArc", zHalf, progress: 0.25, radius: 18, width: 4.5 },
            out: { type: "output.sheet", in: "tr" },
          },
        }),
      );
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      zHashes.add(hashBytes(renderGraph(compiled.graph!).frames[0]!.rgba));
    }
    expect(zHashes.size).toBe(3);
  });

  it("composes Scene Engine v4 features (foreground, godrays, weather.lightning, contactShadows, camera.shake, chromatic) deterministically", () => {
    const makeAsset = (graphText: string, graphPath: string): LoadedSceneAsset => {
      const compiled = compileGraphText(graphText);
      const rendered = renderGraph(compiled.graph!);
      return {
        graphPath,
        width: compiled.graph!.canvas.width,
        height: compiled.graph!.canvas.height,
        frames: rendered.frames.length,
        fps: compiled.graph!.canvas.fps,
        loop: compiled.graph!.canvas.loop,
        anchor: compiled.graph!.canvas.anchor,
        render: rendered,
      };
    };

    const groundTile = makeAsset(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 1, loop: false },
        nodes: {
          r: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "#4e7a56" },
          out: { type: "output.sheet", in: "r", normal: true },
        },
      }),
      "ground.px.json",
    );
    const heroAsset = makeAsset(
      JSON.stringify({
        version: 1,
        canvas: { size: [20, 24], frames: 1, fps: 1, loop: false },
        nodes: {
          r: { type: "draw.rect", x: 4, y: 2, w: 12, h: 20, color: "#c8d6f0" },
          out: { type: "output.sheet", in: "r", normal: true },
        },
      }),
      "hero.px.json",
    );
    const fgAsset = makeAsset(
      JSON.stringify({
        version: 1,
        canvas: { size: [12, 64], frames: 1, fps: 1, loop: false },
        nodes: {
          r: { type: "draw.rect", x: 0, y: 0, w: 10, h: 64, color: "#344060" },
          out: { type: "output.sheet", in: "r" },
        },
      }),
      "fg.px.json",
    );

    const loader = (req: { graph: string }) => {
      if (req.graph === "ground.px.json") return groundTile;
      if (req.graph === "hero.px.json") return heroAsset;
      if (req.graph === "fg.px.json") return fgAsset;
      return { error: `unknown: ${req.graph}` };
    };

    const baseSceneObj = {
      version: 1,
      canvas: { size: [96, 64], frames: 3, fps: 6, loop: true },
      tileSize: 16,
      background: "#121a34",
      camera: { x: { from: 0, to: 6 }, y: 0 },
      tilesets: { g: { graph: "ground.px.json", mode: "single" } },
      tilemaps: [
        {
          name: "floor",
          offset: [0, 32],
          z: 0,
          legend: { "#": "g", ".": null },
          rows: ["######", "######"],
        },
      ],
      entities: [{ id: "h", graph: "hero.px.json", x: 48, y: 48, anchor: "bottom-center" }],
      lighting: { enabled: true, preset: "midnight", lights: [] },
    };

    const v4SceneObj = {
      ...baseSceneObj,
      camera: { x: { from: 0, to: 6 }, y: 0, shake: { ampX: 2, ampY: 1, freq: 2, seed: 3 } },
      foreground: [{ id: "fg0", graph: "fg.px.json", x: 0, y: 0, scrollSpeed: 1.5, silhouetteColor: "#080c1c", silhouetteStrength: 0.7 }],
      atmosphere: {
        fogColor: "#142444",
        fogAmount: 0.15,
        godrays: { strength: 0.45, count: 3, angle: 22, width: 14, speed: 1, seed: 5 },
      },
      weather: {
        mode: "rain",
        count: 16,
        wind: -0.4,
        lightning: { frames: [1], boltX: 32, color: "#c8ecff", flashStrength: 0.5 },
      },
      chromatic: { mode: "radial", amount: 1.2, strength: 0.4 },
      lighting: { enabled: true, preset: "midnight", contactShadows: true, contactShadowOpacity: 0.6, lights: [] },
    };

    const cBase = compileSceneText(JSON.stringify(baseSceneObj));
    const cV4 = compileSceneText(JSON.stringify(v4SceneObj));
    expect(cBase.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    expect(cV4.issues.filter((i) => i.severity === "error")).toHaveLength(0);

    const rBase = composeScene(cBase.scene!, loader);
    const rV4A = composeScene(cV4.scene!, loader);
    const rV4B = composeScene(cV4.scene!, loader);

    // 0 バイト決定性
    expect(rV4A.frames[0]!.rgba).toEqual(rV4B.frames[0]!.rgba);
    expect(rV4A.frames[1]!.rgba).toEqual(rV4B.frames[1]!.rgba);
    // v4 有効時は明確に描画が変わる
    expect(hashBytes(rV4A.frames[0]!.rgba)).not.toBe(hashBytes(rBase.frames[0]!.rgba));
    // 雷鳴フラッシュ発火フレーム（frame 1）はフレーム 0 より全体輝度が上昇していること
    const avgLuma = (rgba: Uint8Array): number => {
      let s = 0;
      for (let i = 0; i < rgba.length; i += 4) s += rgba[i]! + rgba[i + 1]! + rgba[i + 2]!;
      return s / (rgba.length / 4);
    };
    expect(avgLuma(rV4A.frames[1]!.rgba)).toBeGreaterThan(avgLuma(rV4A.frames[0]!.rgba) + 12);
  });
});
