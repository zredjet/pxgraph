import {
  MOTION_PRESETS,
  PixelBuffer,
  compileGraphText,
  compileSceneText,
  composeScene,
  renderGraph,
  resolveAutotile16,
  resolveAutotile47,
  type GraphLoader,
  type SceneAssetLoader,
} from "@pxgraph/core";
import { describe, expect, it } from "vitest";

describe("Phase 12 Core: extends Inheritance, Common Motion Library & Declarative 2D Scene Engine", () => {
  it("resolves extends chains, smart-merges params/nodes, deletes keys via null, and detects cycles/missing files", () => {
    const files: Record<string, string> = {
      "/virtual/base.px.json": JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 2, fps: 6, loop: true },
        palette: {
          ink: "#181425",
          armor: "oklchRamp($armorColor, 4)",
          cape: "oklchRamp($capeColor, 4)",
        },
        params: {
          armorColor: { type: "color", value: "#5577bb", label: "鎧色" },
          capeColor: { type: "color", value: "#cc3344", label: "マント色" },
        },
        nodes: {
          cape: { type: "draw.rect", x: 2, y: 4, w: 4, h: 8, ramp: "@cape" },
          body: { type: "draw.rect", x: 5, y: 4, w: 6, h: 8, ramp: "@armor" },
          all: { type: "composite.layers", layers: ["cape", "body"] },
          lined: { type: "pixel.outline", in: "all", color: "@ink" },
          out: { type: "output.sheet", in: "lined" },
        },
      }),
      "/virtual/child.px.json": JSON.stringify({
        version: 1,
        extends: "./base.px.json",
        params: {
          armorColor: "#33aa66",
        },
        nodes: {
          cape: null,
          body: { w: 8 },
          all: { layers: ["body"] },
        },
      }),
      "/virtual/cycleA.px.json": JSON.stringify({ version: 1, extends: "./cycleB.px.json", canvas: { size: [16, 16] }, nodes: {} }),
      "/virtual/cycleB.px.json": JSON.stringify({ version: 1, extends: "./cycleA.px.json", canvas: { size: [16, 16] }, nodes: {} }),
    };

    const loadGraph: GraphLoader = (relPath) => {
      const key = `/virtual/${relPath.replace(/^\.\//, "")}`;
      const text = files[key];
      if (!text) return { error: `not found: ${key}` };
      return { text, resolvedPath: key };
    };

    // 子グラフが親パラメータの型・label を継承しつつ値だけ短縮上書きし、ノードを部分マージ＆null削除できる
    const c = compileGraphText(files["/virtual/child.px.json"]!, { loadGraph, basePath: "/virtual/child.px.json" });
    expect(c.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(c.graph).toBeDefined();
    expect(c.graph!.extendsChain).toEqual(["./base.px.json"]);
    expect(c.graph!.params.get("armorColor")?.label).toBe("鎧色");
    expect(c.graph!.params.get("armorColor")?.rawValue).toBe("#33aa66");
    expect(c.graph!.nodes.has("cape")).toBe(false);
    const res = renderGraph(c.graph!);
    expect(res.frames.length).toBe(2);
    expect(res.diagnostics.warnings).toEqual([]);

    // 循環参照は E_EXTENDS_CYCLE を返す
    const cyc = compileGraphText(files["/virtual/cycleA.px.json"]!, { loadGraph, basePath: "/virtual/cycleA.px.json" });
    expect(cyc.issues.some((i) => i.code === "E_EXTENDS_CYCLE")).toBe(true);

    // 存在しない親グラフは E_EXTENDS_LOAD を返す
    const missing = compileGraphText(
      JSON.stringify({ version: 1, extends: "./nope.px.json", canvas: { size: [16, 16] }, nodes: {} }),
      { loadGraph, basePath: "/virtual/test.px.json" },
    );
    expect(missing.issues.some((i) => i.code === "E_EXTENDS_LOAD")).toBe(true);
  });

  it("applies all 7 common motion presets deterministically to rig bones and $motion_* vars across clips", () => {
    expect(MOTION_PRESETS.length).toBeGreaterThanOrEqual(7);

    const makeGraphWithMotion = (preset: string) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [24, 24], frames: 6, fps: 8, loop: true },
        motion: preset,
        palette: { ink: "#181425", body: "oklchRamp(#5588cc, 4)" },
        rig: {
          torso: { offset: [12, 14] },
          head: { parent: "torso", offset: [0, -5] },
          elbowR: { parent: "torso", ik: { target: [17, 13], len1: 3, len2: 3, bend: 1 } },
          handR: { parent: "elbowR", offset: [3, 0] },
        },
        clips: {
          walk: { frames: 6, fps: 8, loop: true, motion: "walk_rpg4" },
          attack: { frames: 6, fps: 12, loop: false, motion: { preset: "slash_combo3", intensity: 0.8 } },
        },
        nodes: {
          leg: { type: "draw.capsule", from: [12, 16], to: ["clamp(12 + $motion_stride, 4, 20)", 21], rStart: 1.5, rEnd: 1.2, ramp: "@body" },
          hd: { type: "draw.ellipse", x: "clamp(round($rig_head_x) - 3, 2, 16)", y: "clamp(round($rig_head_y) - 3, 2, 16)", w: 6, h: 6, ramp: "@body" },
          wpn: { type: "draw.rect", x: "clamp(round($rig_handR_x) - 1, 2, 20)", y: "clamp(round($rig_handR_y) - 2, 2, 20)", w: 2, h: 4, ramp: "@body" },
          all: { type: "composite.layers", layers: ["leg", "hd", "wpn"] },
          lined: { type: "pixel.outline", in: "all", color: "@ink" },
          out: { type: "output.sheet", in: "lined" },
        },
      });

    for (const m of MOTION_PRESETS) {
      const doc = makeGraphWithMotion(m.name);
      const c = compileGraphText(doc);
      expect(c.issues.filter((i) => i.severity === "error")).toEqual([]);
      const r1 = renderGraph(c.graph!);
      const r2 = renderGraph(c.graph!);
      expect(Buffer.compare(Buffer.from(r1.sheet.buffer.rgba), Buffer.from(r2.sheet.buffer.rgba))).toBe(0);
    }

    // クリップ指定で motion が切り替わり異なる画像が生成される
    const baseDoc = makeGraphWithMotion("idle_breathe");
    const cIdle = compileGraphText(baseDoc);
    const cWalk = compileGraphText(baseDoc, { clip: "walk" });
    const cAtk = compileGraphText(baseDoc, { clip: "attack" });
    expect(cWalk.graph!.motion?.preset).toBe("walk_rpg4");
    expect(cAtk.graph!.motion?.preset).toBe("slash_combo3");
    const rIdle = renderGraph(cIdle.graph!);
    const rWalk = renderGraph(cWalk.graph!);
    const rAtk = renderGraph(cAtk.graph!);
    expect(Buffer.compare(Buffer.from(rIdle.sheet.buffer.rgba), Buffer.from(rWalk.sheet.buffer.rgba))).not.toBe(0);
    expect(Buffer.compare(Buffer.from(rWalk.sheet.buffer.rgba), Buffer.from(rAtk.sheet.buffer.rgba))).not.toBe(0);
  });

  it("resolves 47-tile/16-tile autotile bitmasks and composes a deterministic HD-2D 4-channel scene with HUD", () => {
    // オートタイル解決: 孤立タイル = 0、全囲まれ中心タイル = 46 (47枚) / 15 (16枚)
    expect(resolveAutotile47(false, false, false, false, false, false, false, false).index).toBe(0);
    expect(resolveAutotile47(true, true, true, true, true, true, true, true).index).toBe(46);
    expect(resolveAutotile16(false, false, false, false).index).toBe(0);
    expect(resolveAutotile16(true, true, true, true).index).toBe(15);

    // 最小シーンをメモリ内ローダーで合成
    const tileGraph = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 2, tile: true },
        palette: { g: "oklchRamp(#44aa55, 3)" },
        nodes: {
          r: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, ramp: "@g", height: 120 },
          out: { type: "output.sheet", in: "r" },
        },
      }),
    ).graph!;
    const entityGraph = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 2 },
        palette: { c: "oklchRamp(#ff9933, 4)" },
        nodes: {
          e: { type: "draw.ellipse", x: 3, y: 3, w: 10, h: 10, ramp: "@c", height: 220 },
          g: { type: "pixel.glow", in: "e", ramp: "@c", radius: 2, intensity: 0.9 },
          out: { type: "output.sheet", in: "g", normal: true, emissive: true, specular: true },
        },
      }),
    ).graph!;
    const tileRender = renderGraph(tileGraph);
    const entityRender = renderGraph(entityGraph);

    const sceneText = JSON.stringify({
      version: 1,
      canvas: { size: [64, 48], frames: 2, fps: 8, loop: true },
      tileSize: 16,
      tilesets: { grass: { graph: "grass.px.json", mode: "single" } },
      tilemaps: [{ name: "ground", legend: { "#": "grass", ".": null }, rows: ["####", "####", "####"] }],
      entities: [
        { id: "orbA", graph: "orb.px.json", x: { from: 16, to: 32 }, y: 36, anchor: "bottom-center" },
        { id: "orbB", graph: "orb.px.json", x: 48, y: 24, anchor: "bottom-center", flipX: true },
      ],
      hud: [{ id: "badge", graph: "orb.px.json", x: 2, y: 2 }],
      lighting: {
        enabled: true,
        preset: "midnight",
        lights: [{ id: "l1", x: 24, y: 24, radius: 40, color: "#ffaa44", intensity: 1.2 }],
      },
    });

    const compiled = compileSceneText(sceneText);
    expect(compiled.issues).toEqual([]);
    expect(compiled.scene).toBeDefined();

    const loader: SceneAssetLoader = (req) => {
      if (req.graph === "grass.px.json") {
        return { graphPath: req.graph, width: 16, height: 16, frames: 2, fps: 8, loop: true, anchor: [8, 15], render: tileRender };
      }
      return { graphPath: req.graph, width: 16, height: 16, frames: 2, fps: 8, loop: true, anchor: [8, 15], render: entityRender };
    };

    const s1 = composeScene(compiled.scene!, loader);
    const s2 = composeScene(compiled.scene!, loader);
    expect(s1.issues).toEqual([]);
    expect(s1.frames.length).toBe(2);
    expect(s1.stats.tileCount).toBe(12);
    expect(s1.stats.entityCount).toBe(2);
    expect(s1.stats.hudCount).toBe(1);
    // 0-byte 決定性
    expect(Buffer.compare(Buffer.from(s1.frames[0]!.rgba), Buffer.from(s2.frames[0]!.rgba))).toBe(0);
    expect(Buffer.compare(Buffer.from(s1.frames[1]!.rgba), Buffer.from(s2.frames[1]!.rgba))).toBe(0);
    // Day と Midnight でライティング結果が異なる
    const sDay = composeScene(compiled.scene!, loader, { lightingPresetOverride: "day" });
    expect(Buffer.compare(Buffer.from(s1.frames[0]!.rgba), Buffer.from(sDay.frames[0]!.rgba))).not.toBe(0);
    expect(s1.frames[0]!).toBeInstanceOf(PixelBuffer);
  });
});
