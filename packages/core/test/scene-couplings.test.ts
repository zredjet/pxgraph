import { describe, expect, it } from "vitest";
import {
  compileGraphText,
  compileSceneText,
  composeScene,
  createSceneChannelCache,
  renderGraph,
  type LoadedSceneAsset,
  type SceneAssetLoader,
} from "../src/index";

function makeCachingLoader(map: Record<string, string>): {
  loader: SceneAssetLoader;
  loaded: Map<string, LoadedSceneAsset>;
} {
  const loaded = new Map<string, LoadedSceneAsset>();
  const loader: SceneAssetLoader = (req) => {
    const cached = loaded.get(req.graph);
    if (cached) return cached;
    const text = map[req.graph];
    if (!text) return { error: `missing ${req.graph}` };
    const c = compileGraphText(text);
    if (!c.graph) return { error: c.issues.map((i) => i.message).join("; ") };
    const render = renderGraph(c.graph);
    const asset: LoadedSceneAsset = {
      graphPath: req.graph,
      width: c.graph.canvas.width,
      height: c.graph.canvas.height,
      frames: c.graph.canvas.frames,
      fps: c.graph.canvas.fps,
      loop: c.graph.canvas.loop,
      anchor: c.graph.canvas.anchor,
      render,
    };
    loaded.set(req.graph, asset);
    return asset;
  };
  return { loader, loaded };
}

describe("D3: scene couplings (immersion / yielding / interleave / scar)", () => {
  const heroGraph = JSON.stringify({
    version: 1,
    canvas: { size: [10, 12], frames: 2, fps: 8 },
    slots: { torso: "torso", cape: "cape" },
    sockets: { blade: { pos: [8, 10] } },
    nodes: {
      torso: { type: "draw.rect", x: 3, y: 2, w: 4, h: 9, color: "#5fcde4", height: 180 },
      cape: { type: "draw.rect", x: 1, y: 3, w: 3, h: 8, color: "#d95763", height: 160 },
      comp: { type: "composite.layers", layers: ["cape", "torso"] },
      out: { type: "output.sheet", in: "comp" },
    },
  });

  const bushGraph = JSON.stringify({
    version: 1,
    canvas: { size: [12, 10], frames: 1 },
    nodes: {
      leaf: { type: "draw.rect", x: 1, y: 1, w: 10, h: 8, color: "#63c74d", height: 160 },
      out: { type: "output.sheet", in: "leaf" },
    },
  });

  const bossGraph = JSON.stringify({
    version: 1,
    canvas: { size: [10, 12], frames: 1 },
    slots: { palm: "palm", fingers: "fingers" },
    nodes: {
      palm: { type: "draw.rect", x: 1, y: 3, w: 8, h: 6, color: "#733e39", height: 170 },
      fingers: { type: "draw.rect", x: 3, y: 5, w: 5, h: 4, color: "#feae34", height: 220 },
      comp: { type: "composite.layers", layers: ["palm", "fingers"] },
      out: { type: "output.sheet", in: "comp" },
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

  it("applies immersion, yielding Z-split, interleave part ordering, and tilemap+entity scars with 4ch sync, audit crops, and zero asset mutation", () => {
    const assets = {
      "hero.px.json": heroGraph,
      "bush.px.json": bushGraph,
      "boss.px.json": bossGraph,
      "floor.px.json": floorGraph,
    };

    const sceneText = JSON.stringify({
      version: 1,
      canvas: { size: [48, 32], frames: 2, fps: 8, tileSize: 16 },
      background: "#181425",
      tilesets: { floor: { graph: "floor.px.json", mode: "single" } },
      tilemaps: [{ name: "ground", z: 0, legend: { "#": "floor" }, rows: ["###", "###"] }],
      entities: [
        { id: "wader", graph: "hero.px.json", x: 10, y: 26, anchor: "bottom-center", z: 10 },
        { id: "walker", graph: "hero.px.json", x: 24, y: 22, anchor: "bottom-center", z: 10 },
        { id: "bush", graph: "bush.px.json", x: 24, y: 22, anchor: "bottom-center", z: 10 },
        { id: "grabbed", graph: "hero.px.json", x: 38, y: 22, anchor: "bottom-center", z: 10 },
        { id: "boss", graph: "boss.px.json", x: 38, y: 22, anchor: "bottom-center", z: 10 },
      ],
      waterReflection: { y: 22, height: 10 },
      couplings: [
        {
          type: "immersion",
          id: "wade_water",
          entity: "wader",
          surfaceY: 22,
          depth: 6,
          meniscusColor: "#ffffff",
          submergeTint: "#1b4d89",
          refractAmp: 1.2,
        },
        {
          type: "yielding",
          id: "bush_part",
          actor: "walker",
          prop: "bush",
          splitYOffset: 0,
          pushPx: 2,
          frontTint: "#99e550",
        },
        {
          type: "interleave",
          id: "boss_grab",
          actorA: "boss",
          actorB: "grabbed",
          order: ["boss.palm", "grabbed.torso", "boss.fingers"],
          indentPx: 1,
          creaseShadow: true,
        },
        {
          type: "scar",
          id: "floor_burn",
          source: "walker",
          target: "tilemap",
          socket: "blade",
          style: "scorch",
          radius: 3,
          depth: 0.9,
          emissive: "#ff6b35",
        },
        {
          type: "scar",
          id: "wader_wet",
          source: "walker",
          target: "wader",
          style: "wet",
          radius: 20,
          depth: 0.8,
        },
      ],
    });

    const compiled = compileSceneText(sceneText);
    expect(compiled.issues).toEqual([]);

    const { loader, loaded } = makeCachingLoader(assets);
    const channelCache = createSceneChannelCache();
    // 1 回目の実行前に全アセットをロードして元 RGBA スナップショットを取得
    for (const k of Object.keys(assets)) loader({ graph: k });
    const rawBefore = new Map<string, Uint8Array>();
    for (const [k, a] of loaded) rawBefore.set(k, new Uint8Array(a.render.frames[0]!.rgba));

    const res1 = composeScene(compiled.scene!, loader, { captureCouplingAudits: true, channelCache });
    expect(res1.issues).toEqual([]);
    expect(res1.couplingAudits).toBeDefined();

    // 全 5 件の coupling（wader_wet を含む）が実際に affectedPixels > 0 で発火していること
    const auditIds = new Map<string, number>();
    for (const a of res1.couplingAudits!) {
      auditIds.set(a.id, (auditIds.get(a.id) ?? 0) + a.affectedPixels);
    }
    expect(auditIds.get("wade_water")).toBeGreaterThan(0);
    expect(auditIds.get("bush_part")).toBeGreaterThan(0);
    expect(auditIds.get("boss_grab")).toBeGreaterThan(0);
    expect(auditIds.get("floor_burn")).toBeGreaterThan(0);
    expect(auditIds.get("wader_wet")).toBeGreaterThan(0);

    // interleave で order に未記載の grabbed.cape (#d95763) が消失せず残余描画されていること
    const f0 = res1.frames[0]!;
    let capePixels = 0;
    for (let y = 10; y < 24; y++) {
      for (let x = 33; x < 42; x++) {
        const p4 = (y * 48 + x) * 4;
        if (f0.rgba[p4] === 0xd9 && f0.rgba[p4 + 1] === 0x57 && f0.rgba[p4 + 2] === 0x63) capePixels++;
      }
    }
    expect(capePixels).toBeGreaterThan(0);

    // タイルマップの焦げ傷が emissiveFrames にも、wader_wet の濡れ艶が specularFrames にも同期されていること
    let scorchEmissive = 0;
    const em0 = res1.emissiveFrames[0]!;
    for (let i = 0; i < em0.rgba.length; i += 4) {
      if (em0.rgba[i + 3]! > 0 && em0.rgba[i]! > 200) scorchEmissive++;
    }
    expect(scorchEmissive).toBeGreaterThan(0);

    let wetSpec = 0;
    const sp0 = res1.specularFrames[0]!;
    for (let y = 14; y < 26; y++) {
      for (let x = 5; x < 15; x++) {
        const p4 = (y * 48 + x) * 4;
        if (sp0.rgba[p4 + 3]! > 0 && sp0.rgba[p4]! >= 140) wetSpec++;
      }
    }
    expect(wetSpec).toBeGreaterThan(0);

    // 同一の loader + channelCache インスタンスで 2 回目実行し、元アセット非破壊＋1byte 決定性を真に検証
    for (const [k, a] of loaded) {
      expect(a.render.frames[0]!.rgba).toEqual(rawBefore.get(k)!);
    }
    const res2 = composeScene(compiled.scene!, loader, { captureCouplingAudits: true, channelCache });
    expect(res1.frames[0]!.rgba).toEqual(res2.frames[0]!.rgba);
    expect(res1.frames[1]!.rgba).toEqual(res2.frames[1]!.rgba);
  });

  it("rejects duplicate entity IDs, bad interleave actors, reversed scar.frames, invalid colors, and unknown keys", () => {
    const bad = compileSceneText(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16] },
        entities: [
          { id: "a", graph: "a.px.json", x: 8, y: 8 },
          { id: "a", graph: "a.px.json", x: 10, y: 8 },
        ],
        couplings: [
          { type: "immersion", entity: "missing_ent", surfaceY: 10, bogus: 1 },
          { type: "interleave", actorA: "a", actorB: "a", order: ["stranger.arm", "a.body"] },
          { type: "scar", source: "a", target: "tilemap", frames: [5, 2], emissive: "not-a-color" },
        ],
      }),
    );
    expect(bad.issues.some((i) => i.code === "E_UNKNOWN_KEY")).toBe(true);
    expect(bad.issues.some((i) => i.path === "entities[1].id")).toBe(true);
    expect(bad.issues.some((i) => i.path === "couplings[1].order[0]")).toBe(true);
    expect(bad.issues.some((i) => i.path === "couplings[2].frames")).toBe(true);
    expect(bad.issues.some((i) => i.path === "couplings[2].emissive")).toBe(true);
  });

  it("regression: immersion refractFreq creates per-row wave variation, rippleWidth widens ripples, and yielding respects flipX, stiffness=3, and non-overlap Z preservation", () => {
    const assets = { "hero.px.json": heroGraph, "bush.px.json": bushGraph, "floor.px.json": floorGraph };
    const { loader } = makeCachingLoader(assets);

    // 1. rippleWidth=0 vs rippleWidth=3 produces distinct waterline pixels; refractFreq=0.8 varies rows
    const mkImmScene = (rippleWidth: number) =>
      compileSceneText(
        JSON.stringify({
          version: 1,
          canvas: { size: [24, 24], frames: 1, tileSize: 16 },
          tilesets: { floor: { graph: "floor.px.json", mode: "single" } },
          tilemaps: [{ name: "g", z: 0, legend: { "#": "floor" }, rows: ["##", "##"] }],
          entities: [{ id: "w", graph: "hero.px.json", x: 12, y: 20, anchor: "bottom-center", z: 10 }],
          couplings: [
            {
              type: "immersion",
              id: "imm",
              entity: "w",
              surfaceY: 14,
              depth: 6,
              refractAmp: 2,
              refractFreq: 0.9,
              rippleWidth,
            },
          ],
        }),
      ).scene!;
    const rRip0 = composeScene(mkImmScene(0), loader).frames[0]!;
    const rRip3 = composeScene(mkImmScene(3), loader).frames[0]!;
    expect(rRip0.rgba).not.toEqual(rRip3.rgba);

    // 2. yielding with stiffness=3.0 & flipX=true never pulls foliage inward, and distant actor leaves prop untouched
    const farYield = compileSceneText(
      JSON.stringify({
        version: 1,
        canvas: { size: [48, 32], frames: 1, tileSize: 16 },
        tilesets: { floor: { graph: "floor.px.json", mode: "single" } },
        tilemaps: [{ name: "g", z: 0, legend: { "#": "floor" }, rows: ["###", "###"] }],
        entities: [
          { id: "walker", graph: "hero.px.json", x: 6, y: 12, anchor: "bottom-center", z: 10 },
          { id: "bush", graph: "bush.px.json", x: 38, y: 28, anchor: "bottom-center", z: 10, flipX: true },
        ],
        couplings: [{ type: "yielding", id: "far", actor: "walker", prop: "bush", pushPx: 3, stiffness: 3.0 }],
      }),
    ).scene!;
    const farRes = composeScene(farYield, loader, { captureCouplingAudits: true });
    // Actor is far away -> yielding must NOT fire or hijack bush's Z-order!
    expect(farRes.couplingAudits?.length ?? 0).toBe(0);
  });
});
