import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  BEAM_STYLES,
  RUNE_STYLES,
  SCENE_WEATHER_MODES,
  SUBPIXEL_MODES,
  SWAY_PINS,
  compileGraphText,
  compileSceneText,
  composeScene,
  renderGraph,
  type SceneAssetLoader,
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

describe("Phase 24 Core: vfx.rune, vfx.beam, xform.sway, xform.subpixel v2 & Cinematic Scene Engine v3", () => {
  it("renders all 4 vfx.rune styles with squashY perspective, seamless spin loop, emissiveMap & 0-byte determinism", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(93);
    expect(RUNE_STYLES).toEqual(["arcane", "celestial", "hex", "seal"]);

    const seen = new Set<number>();
    for (const style of RUNE_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [48, 48], frames: 4, fps: 8, loop: true },
        nodes: {
          r: {
            type: "vfx.rune",
            style,
            cx: 24,
            cy: 24,
            radius: 19,
            points: 6,
            spin: 1,
            innerSpin: -1,
            squashY: style === "seal" ? 0.5 : 1.0,
            pulse: 0.4,
            emissive: 230,
            seed: 5,
          },
          out: { type: "output.sheet", in: "r", emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const resA = renderGraph(compiled.graph!);
      const resB = renderGraph(compiled.graph!);
      expect(resA.frames[0]!.rgba).toEqual(resB.frames[0]!.rgba);
      expect(hashBytes(resA.frames[0]!.rgba)).not.toBe(hashBytes(resA.frames[1]!.rgba));
      assertZeroSemiAlpha(resA.frames[0]!.rgba);

      let emCount = 0;
      for (let i = 0; i < 48 * 48; i++) {
        if (resA.frames[0]!.emissiveMap[i]! > 0) emCount++;
      }
      expect(emCount).toBeGreaterThan(80);
      seen.add(hashBytes(resA.frames[0]!.rgba));
    }
    expect(seen.size).toBe(4);
  });

  it("renders all 4 vfx.beam styles with emitter flare, impact burst, traveling wave loop, emissiveMap & zero semi-alpha", () => {
    expect(BEAM_STYLES).toEqual(["plasma", "laser", "arcane", "lightning"]);

    const seen = new Set<number>();
    for (const style of BEAM_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [56, 40], frames: 4, fps: 8, loop: true },
        nodes: {
          b: {
            type: "vfx.beam",
            style,
            from: [10, 22],
            to: [48, 16],
            width: 8,
            coreRatio: 0.42,
            waveAmp: 1.8,
            speed: 1,
            flareRadius: 6,
            impactRadius: 7,
            emissive: 250,
            seed: 7,
          },
          out: { type: "output.sheet", in: "b", emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const resA = renderGraph(compiled.graph!);
      const resB = renderGraph(compiled.graph!);
      expect(resA.frames[0]!.rgba).toEqual(resB.frames[0]!.rgba);
      expect(hashBytes(resA.frames[0]!.rgba)).not.toBe(hashBytes(resA.frames[1]!.rgba));
      assertZeroSemiAlpha(resA.frames[0]!.rgba);

      let emCount = 0;
      for (let i = 0; i < 56 * 40; i++) {
        if (resA.frames[0]!.emissiveMap[i]! > 0) emCount++;
      }
      expect(emCount).toBeGreaterThan(150);
      seen.add(hashBytes(resA.frames[0]!.rgba));
    }
    expect(seen.size).toBe(4);
  });

  it("evaluates xform.sway (4 pins + follow-through phase + normalOverride) and xform.subpixel v2 (lumaBand + preserveOutline) with zero semi-alpha", () => {
    expect(SWAY_PINS).toEqual(["top", "bottom", "left", "right"]);
    expect(SUBPIXEL_MODES).toEqual(["edge", "lumaBand"]);

    const swaySeen = new Set<number>();
    for (const pin of SWAY_PINS) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [40, 40], frames: 4, fps: 8, loop: true },
        palette: { cloth: "oklchRamp(#c43050, 4)" },
        nodes: {
          s: {
            type: "draw.sdf",
            shapes: [{ kind: "roundedBox", pos: [20, 20], size: [14, 22], r2: 3 }],
            ramp: "@cloth",
            profile: "dome",
            writeNormal: true,
          },
          sw: {
            type: "xform.sway",
            in: "s",
            pin,
            amplitude: 3.0,
            wind: 1.5,
            cycles: 1,
            phase: 0.15,
            stiffness: 1.7,
            waveLag: 0.35,
          },
          out: { type: "output.sheet", in: "sw", normal: true },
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
      swaySeen.add(hashBytes(resA.frames[0]!.rgba));
    }
    expect(swaySeen.size).toBe(4);

    // xform.subpixel v2: lumaBand vs edge + preserveOutline
    const makeSub = (mode: "edge" | "lumaBand", preserveOutline: boolean) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 1, loop: false },
        palette: { armor: "oklchRamp(#6c84a8, 4)", ink: "#121024" },
        nodes: {
          b: { type: "draw.ellipse", x: 6, y: 6, w: 20, h: 20, ramp: "@armor", profile: "dome" },
          sh: { type: "pixel.shade", in: "b", ao: 0.35 },
          ol: { type: "pixel.outline", in: "sh", mode: "selective", color: "@ink" },
          sub: {
            type: "xform.subpixel",
            in: "ol",
            mode,
            dy: 0.35,
            threshold: 0.2,
            shiftSteps: 1,
            preserveOutline,
          },
          out: { type: "output.sheet", in: "sub" },
        },
      });

    const edgeBuf = renderGraph(compileGraphText(makeSub("edge", false)).graph!).frames[0]!;
    const lumaBuf = renderGraph(compileGraphText(makeSub("lumaBand", true)).graph!).frames[0]!;
    const lumaNoProt = renderGraph(compileGraphText(makeSub("lumaBand", false)).graph!).frames[0]!;
    assertZeroSemiAlpha(lumaBuf.rgba);
    expect(hashBytes(lumaBuf.rgba)).not.toBe(hashBytes(edgeBuf.rgba));
    expect(hashBytes(lumaBuf.rgba)).not.toBe(hashBytes(lumaNoProt.rgba));
  });

  it("composes Cinematic Scene Engine v3 (spotlight cone + volumetric, all 6 weather modes + rain waterRipples, parallaxFog, grade & vignette) deterministically", () => {
    expect(SCENE_WEATHER_MODES).toEqual(["rain", "snow", "fireflies", "petals", "embers", "dustMotes"]);

    const makeAsset = (raw: object) => {
      const compiled = compileGraphText(JSON.stringify(raw));
      const render = renderGraph(compiled.graph!);
      return {
        graphPath: "mem",
        width: compiled.graph!.canvas.width,
        height: compiled.graph!.canvas.height,
        frames: compiled.graph!.canvas.frames,
        fps: compiled.graph!.canvas.fps,
        loop: compiled.graph!.canvas.loop,
        anchor: compiled.graph!.canvas.anchor,
        render,
      };
    };

    const groundTile = makeAsset({
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 1, loop: false, tile: true },
      nodes: {
        g: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "#446854" },
        out: { type: "output.sheet", in: "g", normal: true },
      },
    });
    const parallaxAsset = makeAsset({
      version: 1,
      canvas: { size: [64, 32], frames: 1, fps: 1, loop: false },
      nodes: {
        sky: { type: "draw.rect", x: 0, y: 0, w: 64, h: 32, color: "#2c3c68" },
        out: { type: "output.sheet", in: "sky" },
      },
    });
    const loader: SceneAssetLoader = (req) => {
      if (req.graph === "ground.px.json") return groundTile;
      if (req.graph === "sky.px.json") return parallaxAsset;
      return { error: `unknown ${req.graph}` };
    };

    const makeScene = (extra: Record<string, unknown>, extraLights: object[] = []) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [64, 64], frames: 2, fps: 6, loop: true },
        tileSize: 16,
        background: "#121834",
        parallax: { graph: "sky.px.json", y: 0, scrollSpeed: 1, repeatX: true },
        tilesets: { g: { graph: "ground.px.json", mode: "single" } },
        tilemaps: [{ name: "floor", offset: [0, 16], z: 0, legend: { "#": "g" }, rows: ["####", "####", "####"] }],
        lighting: { enabled: true, preset: "midnight", bloom: 0.6, lights: extraLights },
        waterReflection: { y: 44, height: 20, strength: 0.7, waveAmp: 1.2 },
        ...extra,
      });

    const baseHash = hashBytes(composeScene(compileSceneText(makeScene({})).scene!, loader).frames[0]!.rgba);

    // 1. Directional spotlight cone + volumetric beam
    const spotScene = compileSceneText(
      makeScene({}, [
        {
          id: "searchlight",
          x: 8,
          y: 20,
          z: 20,
          radius: 56,
          color: "#ffe48c",
          intensity: 1.5,
          angle: { from: 0, to: 30, ease: "inOutQuad" },
          cone: 28,
          softness: 0.35,
          volumetric: 0.9,
        },
      ]),
    );
    expect(spotScene.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const spotRes = composeScene(spotScene.scene!, loader);
    expect(hashBytes(spotRes.frames[0]!.rgba)).not.toBe(baseHash);
    expect(hashBytes(spotRes.frames[0]!.rgba)).not.toBe(hashBytes(spotRes.frames[1]!.rgba));

    // 2. All 6 weather modes produce distinct frames + rain ripples
    const weatherHashes = new Set<number>();
    for (const mode of SCENE_WEATHER_MODES) {
      const ws = compileSceneText(makeScene({ weather: { mode, count: 36, wind: -0.5, opacity: 0.78, waterRipples: true, seed: 9 } }));
      expect(ws.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const wr = composeScene(ws.scene!, loader);
      const h0 = hashBytes(wr.frames[0]!.rgba);
      expect(h0).not.toBe(baseHash);
      weatherHashes.add(h0);
    }
    expect(weatherHashes.size).toBe(6);

    // 3. parallaxFog + scene.grade + scene.vignette combined determinism
    const fullScene = compileSceneText(
      makeScene({
        atmosphere: { fogColor: "#1d2c52", fogAmount: 0.25, fogStartY: 0, fogEndY: 44, parallaxFog: 0.65 },
        grade: { preset: "moonlight", strength: 0.4 },
        vignette: { strength: 0.45, radius: 0.55, color: "#060814" },
      }),
    );
    expect(fullScene.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const fullA = composeScene(fullScene.scene!, loader);
    const fullB = composeScene(fullScene.scene!, loader);
    expect(fullA.frames[0]!.rgba).toEqual(fullB.frames[0]!.rgba);
    expect(hashBytes(fullA.frames[0]!.rgba)).not.toBe(baseHash);
  });
});
