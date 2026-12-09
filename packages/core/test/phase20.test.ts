import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  CLOUD_STYLES,
  DISSOLVE_DIRECTIONS,
  DISSOLVE_MODES,
  GRADE_PRESETS,
  IMPACT_MODES,
  VFX_WEATHER_MODES,
  compileGraphText,
  compileSceneText,
  composeScene,
  generateBridgeRamp,
  oklabDeltaE,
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

describe("Phase 20 Core: bridgeRamp, vfx.dissolve/slash/impact, draw.cloud, vfx.weather, pixel.grade & Cinematic 2D Scene Engine v2", () => {
  it("generates perceptually hue-bridged ramps with bridgeRamp() and supports progressive @palette references", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(82);

    const shadow: [number, number, number, number] = [26, 22, 58, 255];
    const light: [number, number, number, number] = [255, 242, 194, 255];
    const leafRamp = generateBridgeRamp([72, 162, 86, 255], 4, shadow, light);
    const robeRamp = generateBridgeRamp([198, 62, 76, 255], 4, shadow, light);
    expect(leafRamp).toHaveLength(4);
    expect(robeRamp).toHaveLength(4);
    // 共通影アンカーへ収束するため、最暗段同士の色差は中調同士より小さくなる
    expect(oklabDeltaE(leafRamp[0]!, robeRamp[0]!)).toBeLessThan(oklabDeltaE(leafRamp[2]!, robeRamp[2]!));
    expect(oklabDeltaE(leafRamp[3]!, robeRamp[3]!)).toBeLessThan(oklabDeltaE(leafRamp[2]!, robeRamp[2]!));

    const text = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 1, loop: false },
      palette: {
        sh: "#1c183c",
        hi: "#fff2c6",
        leaf: "bridgeRamp(#4ca058, 4, @sh, @hi)",
        stone: "bridgeRamp(#98a4b8, 4, @sh, @hi, 0.22, 0.94)",
      },
      nodes: {
        a: { type: "draw.rect", x: 1, y: 1, w: 6, h: 14, ramp: "@leaf", profile: "dome" },
        b: { type: "draw.rect", x: 9, y: 1, w: 6, h: 14, ramp: "@stone", profile: "dome" },
        comp: { type: "composite.layers", layers: ["a", "b"] },
        shaded: { type: "pixel.shade", in: "comp" },
        out: { type: "output.sheet", in: "shaded" },
      },
    });
    const compiled = compileGraphText(text);
    expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const a = renderGraph(compiled.graph!).frames[0]!;
    const b = renderGraph(compiled.graph!).frames[0]!;
    expect(a.rgba).toEqual(b.rgba);
  });

  it("evaluates all 6 vfx.dissolve modes, vfx.slash, and all 4 vfx.impact modes deterministically with zero semi-alpha and emissiveMap", () => {
    expect(DISSOLVE_MODES).toEqual(["burn", "shatter", "teleport", "freeze", "petrify", "glitch"]);
    expect(DISSOLVE_DIRECTIONS).toHaveLength(5);
    expect(IMPACT_MODES).toEqual(["burst", "ring", "star", "hitstop"]);

    const seenDissolve = new Set<number>();
    for (const mode of DISSOLVE_MODES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 1, loop: false },
        palette: { armor: "oklchRamp(#6c84a4, 4)" },
        nodes: {
          body: { type: "draw.ellipse", x: 6, y: 4, w: 20, h: 24, ramp: "@armor", profile: "dome" },
          sh: { type: "pixel.shade", in: "body" },
          d: { type: "vfx.dissolve", in: "sh", mode, progress: 0.5, direction: "bottomUp", seed: 7 },
          out: { type: "output.sheet", in: "d", emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const r1 = renderGraph(compiled.graph!).frames[0]!;
      const r2 = renderGraph(compiled.graph!).frames[0]!;
      expect(r1.rgba).toEqual(r2.rgba);
      for (let i = 0; i < 32 * 32; i++) {
        const a = r1.rgba[i * 4 + 3]!;
        expect(a === 0 || a === 255).toBe(true);
      }
      seenDissolve.add(hashBytes(r1.rgba));
    }
    expect(seenDissolve.size).toBe(6);

    // vfx.slash + vfx.impact 4 モード
    const seenImpact = new Set<number>();
    for (const mode of IMPACT_MODES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [40, 40], frames: 1, fps: 1, loop: false },
        nodes: {
          sl: { type: "vfx.slash", cx: 20, cy: 20, rx: 15, ry: 12, progress: 0.5, thickness: 6 },
          im: { type: "vfx.impact", in: "sl", mode, cx: 22, cy: 18, radius: 14, progress: 0.45 },
          out: { type: "output.sheet", in: "im", emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const buf = renderGraph(compiled.graph!).frames[0]!;
      let emCount = 0;
      for (let i = 0; i < 40 * 40; i++) {
        const a = buf.rgba[i * 4 + 3]!;
        expect(a === 0 || a === 255).toBe(true);
        if (buf.emissiveMap[i]! > 0) emCount++;
      }
      expect(emCount).toBeGreaterThan(40);
      seenImpact.add(hashBytes(buf.rgba));
    }
    expect(seenImpact.size).toBe(4);
  });

  it("renders draw.cloud (3 styles + 3D normalOverride), vfx.weather (4 modes), and pixel.grade (8 OKLCH moods + snapPalette)", () => {
    expect(CLOUD_STYLES).toEqual(["cumulus", "stratus", "storm"]);
    expect(VFX_WEATHER_MODES).toEqual(["rain", "snow", "fireflies", "petals"]);
    expect(GRADE_PRESETS).toHaveLength(9);

    // draw.cloud 3 スタイル + 実 3D 法線出力 + スクロールループ
    const cloudHashes = new Set<number>();
    for (const style of CLOUD_STYLES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [48, 32], frames: 4, fps: 6, loop: true },
        nodes: {
          c: { type: "draw.cloud", style, width: 34, height: 18, scroll: 1, dither: "blueNoise" },
          out: { type: "output.sheet", in: "c", normal: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const res = renderGraph(compiled.graph!);
      expect(res.frames[0]!.normalOverride).not.toBeNull();
      expect(hashBytes(res.frames[0]!.rgba)).not.toBe(hashBytes(res.frames[1]!.rgba));
      cloudHashes.add(hashBytes(res.frames[0]!.rgba));
    }
    expect(cloudHashes.size).toBe(3);

    // vfx.weather 4 モード
    const weatherHashes = new Set<number>();
    for (const mode of VFX_WEATHER_MODES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [32, 32], frames: 4, fps: 8, loop: true },
        nodes: {
          w: { type: "vfx.weather", mode, count: 16, wind: 0.5, speed: 1, seed: 5 },
          out: { type: "output.sheet", in: "w", emissive: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const buf = renderGraph(compiled.graph!).frames[0]!;
      let opaque = 0;
      let em = 0;
      for (let i = 0; i < 32 * 32; i++) {
        const a = buf.rgba[i * 4 + 3]!;
        expect(a === 0 || a === 255).toBe(true);
        if (a === 255) opaque++;
        if (buf.emissiveMap[i]! > 0) em++;
      }
      expect(opaque).toBeGreaterThan(8);
      if (mode === "fireflies") expect(em).toBeGreaterThan(8);
      weatherHashes.add(hashBytes(buf.rgba));
    }
    expect(weatherHashes.size).toBe(4);

    // pixel.grade 8 ムード + snapPalette (pico8 ≤ 16色)
    const gradeHashes = new Set<number>();
    for (const preset of GRADE_PRESETS.filter((p) => p !== "custom")) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [24, 24], frames: 1, fps: 1, loop: false },
        palette: { sky: "oklchRamp(#5498d8, 4)" },
        nodes: {
          bg: { type: "draw.gradient", from: [0, 0], to: [0, 23], ramp: "@sky", dither: "bayer4" },
          gr: { type: "pixel.grade", in: "bg", preset, strength: 0.9, snapPalette: "pico8", dither: "blueNoise" },
          out: { type: "output.sheet", in: "gr" },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const buf = renderGraph(compiled.graph!).frames[0]!;
      const cols = new Set<number>();
      for (let i = 0; i < buf.rgba.length; i += 4) {
        if (buf.rgba[i + 3]! > 0) cols.add((buf.rgba[i]! << 16) | (buf.rgba[i + 1]! << 8) | buf.rgba[i + 2]!);
      }
      expect(cols.size).toBeLessThanOrEqual(16);
      gradeHashes.add(hashBytes(buf.rgba));
    }
    expect(gradeHashes.size).toBeGreaterThanOrEqual(6);
  });

  it("composes Cinematic 2D Scene Engine v2 (sun-projected castShadows, atmosphere fog + cloudShadow, waterReflection, paletteLock) deterministically", () => {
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
        g: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "#4e8a52" },
        out: { type: "output.sheet", in: "g", normal: true },
      },
    });
    const pillar = makeAsset({
      version: 1,
      canvas: { size: [16, 24], frames: 1, fps: 1, loop: false },
      palette: { stone: "oklchRamp(#98a8c0, 4)" },
      nodes: {
        r: { type: "draw.rect", x: 4, y: 2, w: 8, h: 20, ramp: "@stone", profile: "cylinderV" },
        s: { type: "pixel.shade", in: "r" },
        out: { type: "output.sheet", in: "s", normal: true },
      },
    });
    const loader: SceneAssetLoader = (req) => {
      if (req.graph === "ground.px.json") return groundTile;
      if (req.graph === "pillar.px.json") return pillar;
      return { error: `unknown ${req.graph}` };
    };

    const makeScene = (extra: Record<string, unknown>, extraLight: Record<string, unknown> = {}) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [64, 64], frames: 2, fps: 6, loop: true },
        tileSize: 16,
        background: "#1c2850",
        tilesets: { g: { graph: "ground.px.json", mode: "single" } },
        tilemaps: [{ name: "floor", offset: [0, 16], z: 0, legend: { "#": "g" }, rows: ["####", "####", "####"] }],
        entities: [{ id: "p", graph: "pillar.px.json", x: 32, y: 40, anchor: "bottom-center" }],
        lighting: { enabled: true, preset: "day", bloom: 0.5, lights: [], ...extraLight },
        ...extra,
      });

    const baseRes = composeScene(compileSceneText(makeScene({})).scene!, loader);
    const baseHash = hashBytes(baseRes.frames[0]!.rgba);

    // 太陽投影影 ON
    const shadowRes = composeScene(compileSceneText(makeScene({}, { castShadows: true, shadowOpacity: 0.55 })).scene!, loader);
    expect(hashBytes(shadowRes.frames[0]!.rgba)).not.toBe(baseHash);

    // 大気フォグ＋雲影ゴボ ON
    const atmoRes = composeScene(
      compileSceneText(makeScene({ atmosphere: { fogColor: "#385288", fogAmount: 0.35, fogStartY: 0, fogEndY: 48, cloudShadow: 0.3 } })).scene!,
      loader,
    );
    expect(hashBytes(atmoRes.frames[0]!.rgba)).not.toBe(baseHash);

    // シーン水面反転映り込み ON
    const waterRes = composeScene(
      compileSceneText(makeScene({ waterReflection: { y: 42, height: 22, strength: 0.72, waveAmp: 1.5 } })).scene!,
      loader,
    );
    expect(hashBytes(waterRes.frames[0]!.rgba)).not.toBe(baseHash);

    // パレットロック HD-2D（endesga32 ≤ 32 色・0 バイト決定的）
    const lockScene = compileSceneText(
      makeScene(
        { waterReflection: { y: 42, height: 22, strength: 0.7 } },
        { castShadows: true, paletteLock: "endesga32", paletteLockDither: "blueNoise" },
      ),
    );
    expect(lockScene.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const lockA = composeScene(lockScene.scene!, loader);
    const lockB = composeScene(lockScene.scene!, loader);
    expect(lockA.frames[0]!.rgba).toEqual(lockB.frames[0]!.rgba);
    expect(lockA.stats.uniqueColors).toBeLessThanOrEqual(32);
  });
});
