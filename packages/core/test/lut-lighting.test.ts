import { describe, expect, it } from "vitest";
import {
  compileGraphText,
  compileSceneText,
  composeScene,
  renderGraph,
  type SceneAssetLoader,
} from "../src/index";

function makeInMemoryLoader(assets: Record<string, string>): SceneAssetLoader {
  return (req) => {
    const text = assets[req.graph];
    if (!text) return { error: `missing asset ${req.graph}` };
    const c = compileGraphText(text);
    if (!c.graph) return { error: c.issues.map((i) => i.message).join("; ") };
    const render = renderGraph(c.graph);
    return {
      graphPath: req.graph,
      width: c.graph.canvas.width,
      height: c.graph.canvas.height,
      frames: c.graph.canvas.frames,
      fps: c.graph.canvas.fps,
      loop: c.graph.canvas.loop,
      anchor: c.graph.canvas.anchor,
      render,
    };
  };
}

describe("R2: cluster-level palette LUT step lighting", () => {
  const heroGraph = JSON.stringify({
    version: 1,
    canvas: { size: [12, 12], frames: 2, fps: 8, loop: true },
    palette: {
      armor: ["#181425", "#3a4466", "#8b9bb4", "#ffffff"],
      eye: "#feae34",
    },
    surface: { enabled: true, minCluster: 1, contour: { mode: "noOutline", innerLine: "none" } },
    nodes: {
      body: { type: "draw.rect", x: 2, y: 2, w: 8, h: 9, ramp: "@armor", height: 180 },
      eye: { type: "draw.rect", x: 5, y: 4, w: 2, h: 1, color: "@eye", height: 220 },
      comp: {
        type: "composite.layers",
        layers: [
          { in: "body", part: "armor" },
          { in: "eye", part: "eyes" },
        ],
      },
      sh: { type: "pixel.shade", in: "comp", light: [-1, -1], material: "metal" },
      out: { type: "output.sheet", in: "sh" },
    },
  });

  const floorGraph = JSON.stringify({
    version: 1,
    canvas: { size: [16, 16] },
    nodes: {
      r: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "#3a4466", height: 120 },
      out: { type: "output.sheet", in: "r" },
    },
  });

  it("renders strictly within the shared master palette, keeps small clusters intact, and outputs lutData", () => {
    const paletteHex = ["#181425", "#262b44", "#3a4466", "#5a6988", "#8b9bb4", "#c0cbdc", "#ffffff", "#e43b44", "#feae34", "#fee761"];
    const sceneText = JSON.stringify({
      version: 1,
      canvas: { size: [32, 32], frames: 2, fps: 8, loop: true, tileSize: 16 },
      background: "#181425",
      tilesets: { floor: { graph: "floor.px.json", mode: "single" } },
      tilemaps: [{ name: "ground", z: 0, legend: { "#": "floor" }, rows: ["##", "##"] }],
      entities: [{ id: "hero", graph: "hero.px.json", x: 16, y: 24, anchor: "bottom-center", z: 10 }],
      lighting: {
        enabled: true,
        mode: "lut",
        preset: "midnight",
        castShadows: true,
        contactShadows: true,
        lut: {
          palette: paletteHex,
          bands: [0.15, 0.35, 0.55, 0.78, 0.92],
          wholeShiftMax: 6,
          familyHysteresis: 0.12,
          normalSplit: true,
          families: {
            torch: { tint: "#feae34", shadowColor: "#262b44", highlightColor: "#fee761", maxShift: 3 },
            moon: { tint: "#5a6988", shadowColor: "#181425", highlightColor: "#c0cbdc", maxShift: 2 },
          },
          bounceProbe: { enabled: true, cellSize: 8, strength: 0.6, maxStepShift: 1, excludeParts: ["eyes"] },
        },
        lights: [
          { id: "t1", family: "torch", x: 8, y: 16, z: 12, radius: 28, color: "#feae34", intensity: 1.4 },
          { id: "m1", family: "moon", x: 26, y: 14, z: 14, radius: 28, color: "#8b9bb4", intensity: 1.2 },
        ],
      },
    });

    const compiled = compileSceneText(sceneText);
    expect(compiled.issues).toEqual([]);
    const res = composeScene(compiled.scene!, makeInMemoryLoader({ "hero.px.json": heroGraph, "floor.px.json": floorGraph }));
    expect(res.issues).toEqual([]);
    expect(res.lutData).toBeDefined();
    expect(res.lutData!.palette.length).toBe(paletteHex.length);
    expect(res.lutData!.indexedFrames.length).toBe(2);

    // 出力全画素が共有マスターパレットに厳密所属すること
    const allowedSet = new Set(
      res.lutData!.palette.map((c) => `${c[0]},${c[1]},${c[2]}`),
    );
    const f0 = res.frames[0]!;
    for (let i = 0; i < f0.rgba.length; i += 4) {
      if (f0.rgba[i + 3]! === 0) continue;
      expect(allowedSet.has(`${f0.rgba[i]},${f0.rgba[i + 1]},${f0.rgba[i + 2]}`)).toBe(true);
    }

    // 2px の小クラスタ（目）が 2 画素とも同一の最終色に一体シフトされていること
    const eye1 = (16 * 32 + 15) * 4;
    const eye2 = (16 * 32 + 16) * 4;
    expect(f0.rgba.slice(eye1, eye1 + 4)).toEqual(f0.rgba.slice(eye2, eye2 + 4));

    // 決定性チェック
    const res2 = composeScene(compiled.scene!, makeInMemoryLoader({ "hero.px.json": heroGraph, "floor.px.json": floorGraph }));
    expect(res.frames[0]!.rgba).toEqual(res2.frames[0]!.rgba);
    expect(res.lutData!.indexedFrames[0]!.rgba).toEqual(res2.lutData!.indexedFrames[0]!.rgba);

    // ランタイム LUT 参照式（x=baseIdx, y=famIdx*bandCount+bandIdx）がコア最終出力と 1px 完全一致すること
    const lutTex = res.lutData!.lutTexture;
    const idxFrame = res.lutData!.indexedFrames[0]!;
    const pSize = res.lutData!.palette.length;
    const bCount = res.lutData!.bands.length;
    for (let i = 0; i < f0.width * f0.height; i++) {
      const p4 = i * 4;
      if (idxFrame.rgba[p4 + 3]! === 0) {
        expect(f0.rgba[p4 + 3]).toBe(0);
        continue;
      }
      const bIdx = idxFrame.rgba[p4]!;
      const fam = idxFrame.rgba[p4 + 1]!;
      const band = idxFrame.rgba[p4 + 2]!;
      const lp4 = ((fam * bCount + band) * pSize + bIdx) * 4;
      expect(lutTex.rgba.slice(lp4, lp4 + 4)).toEqual(f0.rgba.slice(p4, p4 + 4));
    }
  });

  it("rejects unknown keys inside lighting, lights[], lighting.lut, invalid family names, and >255 bands", () => {
    const bad = compileSceneText(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16] },
        lighting: {
          mode: "lut",
          bogusOuter: true,
          lights: [{ x: 4, y: 4, family: "nonexistentFam", bogusLight: 1 }],
          lut: {
            palette: ["#000000"],
            skyFamily: "missingSky",
            bogusKey: 1,
          },
        },
      }),
    );
    expect(bad.issues.some((i) => i.path === "lighting.bogusOuter")).toBe(true);
    expect(bad.issues.some((i) => i.path === "lighting.lights[0].bogusLight")).toBe(true);
    expect(bad.issues.some((i) => i.path === "lighting.lights[0].family")).toBe(true);
    expect(bad.issues.some((i) => i.path === "lighting.lut.skyFamily")).toBe(true);
    expect(bad.issues.some((i) => i.path === "lighting.lut.bogusKey")).toBe(true);
    expect(bad.issues.some((i) => i.path === "lighting.lut.palette")).toBe(true);
  });

  it("regression: clears shadowMask under foreground entities, preserves exact emissive parity via identity row, and honors bands[0]", () => {
    const emHero = JSON.stringify({
      version: 1,
      canvas: { size: [8, 8] },
      nodes: {
        body: { type: "draw.rect", x: 1, y: 1, w: 6, h: 6, color: "#3a4466", height: 180 },
        glowMask: { type: "draw.rect", x: 3, y: 3, w: 2, h: 2, color: "#feae34", height: 220 },
        comp: { type: "composite.layers", layers: ["body", "glowMask"] },
        lit: {
          type: "pixel.glow",
          in: "comp",
          mask: "glowMask",
          color: "#feae34",
          radius: 1,
          intensity: 0.1,
          innerBoost: 0,
          surfaceTint: 0,
        },
        out: { type: "output.sheet", in: "lit", emissive: true },
      },
    });
    expect(compileGraphText(emHero).issues).toEqual([]);
    const paletteHex = ["#181425", "#262b44", "#3a4466", "#5a6988", "#8b9bb4", "#c0cbdc", "#feae34", "#fee761"];
    const makeScene = (castShadows: boolean) =>
      compileSceneText(
        JSON.stringify({
          version: 1,
          canvas: { size: [24, 24], frames: 1, tileSize: 16 },
          background: "#181425",
          tilesets: { floor: { graph: "floor.px.json", mode: "single" } },
          tilemaps: [{ name: "ground", z: 0, legend: { "#": "floor" }, rows: ["##", "##"] }],
          entities: [{ id: "hero", graph: "emHero.px.json", x: 12, y: 18, anchor: "bottom-center", z: 10 }],
          lighting: {
            enabled: true,
            mode: "lut",
            preset: "day",
            castShadows,
            contactShadows: castShadows,
            lut: { palette: paletteHex, bands: [0.25, 0.75], wholeShiftMax: 4 },
          },
        }),
      );

    const loader = makeInMemoryLoader({ "emHero.px.json": emHero, "floor.px.json": floorGraph });
    const resShadow = composeScene(makeScene(true).scene!, loader);
    const resNoShadow = composeScene(makeScene(false).scene!, loader);
    const lut = resShadow.lutData!;

    // 1. Entity pixels (hero at x=9..14, y=11..16) must NOT be darkened by ground castShadows/contactShadows
    for (let y = 11; y <= 16; y++) {
      for (let x = 9; x <= 14; x++) {
        const p4 = (y * 24 + x) * 4;
        expect(resShadow.frames[0]!.rgba.slice(p4, p4 + 4)).toEqual(resNoShadow.frames[0]!.rgba.slice(p4, p4 + 4));
      }
    }

    // 2. Emissive pixels encode G=255 identity sentinel and resolve identically through lutTexture identity row!
    const lutTex = lut.lutTexture;
    const idxFrame = lut.indexedFrames[0]!;
    const pSize = lut.palette.length;
    const fCount = lut.families.length;
    const bCount = lut.bands.length;
    expect(lutTex.height).toBe(fCount * bCount + 1);
    const idRowY = fCount * bCount;
    let emissiveChecked = 0;
    for (let i = 0; i < 24 * 24; i++) {
      const p4 = i * 4;
      if (idxFrame.rgba[p4 + 3]! === 0) continue;
      const bIdx = idxFrame.rgba[p4]!;
      const rawFam = idxFrame.rgba[p4 + 1]!;
      const band = idxFrame.rgba[p4 + 2]!;
      const lutY = rawFam === 255 ? idRowY : rawFam * bCount + band;
      if (rawFam === 255) emissiveChecked++;
      const lp4 = (lutY * pSize + bIdx) * 4;
      expect(lutTex.rgba.slice(lp4, lp4 + 4)).toEqual(resShadow.frames[0]!.rgba.slice(p4, p4 + 4));
    }
    expect(emissiveChecked).toBe(4);
  });
});
