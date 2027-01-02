import {
  PixelBuffer,
  applyDiscreteEntityOutline,
  applyTilemapDetailLod,
  compileGraphText,
  compileSceneText,
  composeScene,
  renderGraph,
  type CompiledValueDirector,
  type SceneAssetLoader,
} from "../src/index";
import { describe, expect, it } from "vitest";

function makeSolidGraph(hex: string, size = 16): string {
  return JSON.stringify({
    version: 1,
    canvas: { size: [size, size], frames: 1, fps: 8, loop: true },
    nodes: {
      r: { type: "draw.rect", x: 0, y: 0, w: size, h: size, color: hex, height: 180 },
      out: { type: "output.sheet", in: "r", normal: true },
    },
  });
}

function makeNoisyTileGraph(): string {
  // 孤立 1px 高周波粒を複数配置し、Detail-LOD 1/2 が確実に簡略化するタイルを作る
  const dots: Array<[number, number, string]> = [];
  for (let y = 2; y < 14; y += 3) {
    for (let x = 2; x < 14; x += 3) {
      dots.push([x, y, "#99bbee"]);
    }
  }
  return JSON.stringify({
    version: 1,
    canvas: { size: [16, 16], frames: 1, fps: 8, loop: true, tile: true },
    nodes: {
      r1: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "#445577", height: 140 },
      p: { type: "pixel.patch", in: "r1", pixels: dots },
      out: { type: "output.sheet", in: "p", normal: true },
    },
  });
}

function makeMemoryLoader(files: Record<string, string>): SceneAssetLoader {
  return (req) => {
    const raw = files[req.graph];
    if (!raw) return { error: `missing ${req.graph}` };
    const c = compileGraphText(raw);
    if (!c.graph) return { error: c.issues.map((i) => i.message).join("; ") };
    const r = renderGraph(c.graph);
    return {
      graphPath: req.graph,
      width: c.graph.canvas.width,
      height: c.graph.canvas.height,
      frames: c.graph.canvas.frames,
      fps: c.graph.canvas.fps,
      loop: c.graph.canvas.loop,
      anchor: c.graph.canvas.anchor,
      render: r,
    };
  };
}

describe("E2: Spatial Value Budget & Detail-LOD Director", () => {
  it("applies world-anchored Detail-LOD updating albedo/normal/specular while protecting emissive > 12", () => {
    const w = 16;
    const h = 16;
    const albedo = new PixelBuffer(w, h);
    const normal = new PixelBuffer(w, h);
    const emissive = new PixelBuffer(w, h);
    const specular = new PixelBuffer(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // 4x4 ブロック内で [40,40,40] が 12px 多数派、[220,220,220] が 4px 少数派
        const isMinor = (x % 4 === 0) && (y % 4 === 0);
        albedo.setPixel(x, y, isMinor ? [220, 220, 220, 255] : [40, 40, 40, 255]);
        normal.setPixel(x, y, isMinor ? [210, 128, 255, 255] : [128, 128, 255, 255]);
        specular.setPixel(x, y, isMinor ? [200, 200, 200, 255] : [30, 30, 30, 255]);
        if (x === 4 && y === 4) {
          albedo.setPixel(x, y, [255, 230, 80, 255]);
          emissive.setPixel(x, y, [255, 200, 40, 255]);
        }
      }
    }

    const dir: CompiledValueDirector = {
      enabled: true,
      zones: [
        {
          id: "bg",
          zoneIndex: 1,
          rect: [0, 0, 16, 16],
          role: "far-bg",
          valueBand: 1,
          temperature: "cool",
          detailLod: 0,
          outlineZone: "lost",
        },
      ],
      hierarchy: [],
      roleAssignments: new Map(),
    };
    const modified = applyTilemapDetailLod(albedo, normal, specular, emissive, dir, 0, 0, 16);
    expect(modified).toBeGreaterThan(0);

    // emissive > 12 の (4,4) は 1 バイトも変更されない
    const emP = (4 * w + 4) * 4;
    expect([albedo.rgba[emP], albedo.rgba[emP + 1], albedo.rgba[emP + 2]]).toEqual([255, 230, 80]);

    // LOD 0 は代表ピクセルの albedo + normal + specular を同期コピーする
    const p0 = (0 * w + 0) * 4;
    expect([albedo.rgba[p0], albedo.rgba[p0 + 1], albedo.rgba[p0 + 2]]).toEqual([40, 40, 40]);
    expect([normal.rgba[p0], normal.rgba[p0 + 1], normal.rgba[p0 + 2]]).toEqual([128, 128, 255]);
    expect(specular.rgba[p0]).toBe(30);
  });

  it("uses copy-on-write for discrete outlinePolicy without mutating cached entity buffers", () => {
    const srcA = new PixelBuffer(8, 8);
    const srcN = new PixelBuffer(8, 8);
    const srcE = new PixelBuffer(8, 8);
    const srcS = new PixelBuffer(8, 8);
    srcA.ensureSurfaceChannels();
    srcA.partNames!.set(1, "eye");
    srcA.partNames!.set(2, "armor");
    // 内部を明るい色、外周 1px を暗い輪郭色にする
    for (let y = 1; y <= 6; y++) {
      for (let x = 1; x <= 6; x++) {
        const isEdge = x === 1 || x === 6 || y === 1 || y === 6;
        srcA.setPixel(x, y, isEdge ? [20, 20, 28, 255] : [180, 190, 210, 255]);
        srcN.setPixel(x, y, [128, 128, 255, 255]);
        srcA.partId![y * 8 + x] = y === 1 && x === 3 ? 1 : 2;
      }
    }
    const beforeSnapshot = new Uint8Array(srcA.rgba);
    const dir: CompiledValueDirector = {
      enabled: true,
      zones: [
        { id: "lost_zone", zoneIndex: 1, rect: [0, 0, 32, 32], role: "walkable", valueBand: 2, temperature: "cool", detailLod: 3, outlineZone: "lost" },
      ],
      hierarchy: [],
      roleAssignments: new Map(),
      outlinePolicy: {
        coreParts: ["eye"],
        bodyInLostZone: "hide",
        crowdRadiusPx: 16,
        crowdMode: "normal",
        leaderIds: [],
      },
    };
    const out = applyDiscreteEntityOutline(srcA, srcN, srcE, srcS, "e1", 10, 10, [{ id: "e1", wx: 10, wy: 10 }], dir, 16);
    // 入力バッファは不変（copy-on-write）
    expect(srcA.rgba).toEqual(beforeSnapshot);
    expect(out.albedo).not.toBe(srcA);
    // body 輪郭 (x=1, y=2) は lost + hide で消去され、core 輪郭 (x=3, y=1) は保護される
    expect(out.albedo.rgba[(2 * 8 + 1) * 4 + 3]).toBe(0);
    expect(out.albedo.rgba[(1 * 8 + 3) * 4 + 3]).toBe(255);
    expect(out.outlineClass.rgba[(1 * 8 + 3) * 4]).toBe(1);
    expect(out.outlineClass.rgba[(2 * 8 + 1) * 4]).toBe(2);
  });

  it("passes 0px static post-LOD walk-shimmer audit on compliant scenes, detects hierarchy violations, and proves world-anchored stability vs screen-anchored drift", () => {
    const loader = makeMemoryLoader({
      "tile.px.json": makeNoisyTileGraph(),
      "hero.px.json": makeSolidGraph("#ffeeaa", 16),
      "dark_foe.px.json": makeSolidGraph("#404860", 16),
    });

    const sceneDoc = {
      version: 1,
      canvas: { size: [64, 48], frames: 1, fps: 8, loop: true },
      tileSize: 16,
      background: "#181425",
      tilesets: { floor: { graph: "tile.px.json", mode: "single" } },
      tilemaps: [
        {
          name: "ground",
          offset: [0, 0],
          z: 0,
          legend: { "#": "floor" },
          rows: ["####", "####", "####"],
        },
      ],
      entities: [
        { id: "hero", graph: "hero.px.json", x: 24, y: 36, anchor: "bottom-center", z: 10 },
        { id: "foe", graph: "dark_foe.px.json", x: 48, y: 36, anchor: "bottom-center", z: 10 },
      ],
      lighting: {
        enabled: true,
        mode: "lut",
        preset: "midnight",
        lut: {
          palette: "endesga32",
          bands: [0.18, 0.38, 0.58, 0.78, 0.94],
          skyFamily: "moon",
          families: {
            moon: { tint: "#5a6988", shadowColor: "#181425", highlightColor: "#c0cbdc", maxShift: 2 },
            torch: { tint: "#feae34", shadowColor: "#262b44", highlightColor: "#fee761", maxShift: 3 },
          },
          lockFinal: true,
        },
      },
      valueDirector: {
        enabled: true,
        zones: [
          { id: "walk", rect: [0, 0, 64, 48], role: "walkable", valueBand: 2, temperature: "cool", detailLod: 2, outlineZone: "normal" },
        ],
        hierarchy: [
          { subject: "hero", against: "walkable", minDeltaL: 0.12 },
          { subject: "threat", against: "walkable", minDeltaL: 0.45 },
        ],
        roleAssignments: { hero: "hero", foe: "threat" },
        walkShimmerAudit: { entityId: "hero", steps: 4, dxPerStep: 1 },
      },
    };

    const compiled = compileSceneText(JSON.stringify(sceneDoc));
    expect(compiled.issues.filter((i) => i.severity === "error")).toEqual([]);
    const res = composeScene(compiled.scene!, loader, { captureValueAudit: true });
    expect(res.valueAudit).toBeDefined();
    expect(res.valueAudit!.notanFrames.length).toBe(1);
    expect(res.valueAudit!.lodModifiedPixels).toBeGreaterThan(0);

    // 静的背景 post-LOD シマー 0px
    expect(res.valueAudit!.walkShimmer?.staticPostLodDiffPixels).toBe(0);
    expect(res.valueAudit!.walkShimmer?.passed).toBe(true);

    // hero は満足、threat (minDeltaL 0.45) は違反＋処方箋あり
    const heroCheck = res.valueAudit!.violations.find((v) => v.subject === "hero");
    const threatCheck = res.valueAudit!.violations.find((v) => v.subject === "threat");
    expect(heroCheck?.satisfied).toBe(true);
    expect(threatCheck?.satisfied).toBe(false);
    expect(threatCheck?.prescription).toBeTruthy();

    // Positive control: ワールド固定 LOD 0 はカメラパン (camX=0 vs camX=1) で同一ワールド座標に一致し、
    // 誤って画面座標固定 (camX=0) にすると 4x4 ブロック位相がずれて差分が検出される
    const makeWorldStripe = (camX: number) => {
      const b = new PixelBuffer(16, 16);
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const wx = x + camX;
          // ワールド座標 wx=4..7 を赤、wx=8..11 を青にする
          const col: [number, number, number, number] =
            wx >= 4 && wx < 8 ? [220, 40, 40, 255] : [40, 80, 220, 255];
          b.setPixel(x, y, col);
        }
      }
      return b;
    };
    const dirLod0: CompiledValueDirector = {
      enabled: true,
      zones: [{ id: "z", zoneIndex: 1, rect: [0, 0, 32, 32], role: "far-bg", valueBand: 1, temperature: "neutral", detailLod: 0, outlineZone: "normal" }],
      hierarchy: [],
      roleAssignments: new Map(),
    };
    const aCam0 = makeWorldStripe(0);
    const aCam1 = makeWorldStripe(1);
    const aCam1Wrong = makeWorldStripe(1);
    const tileNormal = new PixelBuffer(16, 16);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) tileNormal.setPixel(x, y, [128, 128, 255, 255]);
    }
    const dummy = new PixelBuffer(16, 16);
    applyTilemapDetailLod(aCam0, tileNormal.clone(), dummy.clone(), dummy.clone(), dirLod0, 0, 0, 16);
    applyTilemapDetailLod(aCam1, tileNormal.clone(), dummy.clone(), dummy.clone(), dirLod0, 1, 0, 16);
    applyTilemapDetailLod(aCam1Wrong, tileNormal.clone(), dummy.clone(), dummy.clone(), dirLod0, 0, 0, 16);

    // ワールド座標 wx=7 (aCam0 では x=7, aCam1 では x=6): ワールド固定なら一致、画面固定だと 4x4 ブロック境界がずれて不一致
    const p0 = (4 * 16 + 7) * 4;
    const p1 = (4 * 16 + 6) * 4;
    expect(Array.from(aCam0.rgba.slice(p0, p0 + 3))).toEqual(Array.from(aCam1.rgba.slice(p1, p1 + 3)));
    // 画面固定（camX=0 のままシフト画像に適用）では x=4..7 ブロックに wx=5..8（赤3:青1）vs x=0..3 に wx=1..4（青3:赤1）となり wx=4(x=3) が青に化けて差分発生
    const wx4Cam0 = (4 * 16 + 4) * 4;
    const wx4Cam1 = (4 * 16 + 3) * 4;
    expect(Array.from(aCam0.rgba.slice(wx4Cam0, wx4Cam0 + 3))).toEqual(Array.from(aCam1.rgba.slice(wx4Cam1, wx4Cam1 + 3)));
    expect(Array.from(aCam0.rgba.slice(wx4Cam0, wx4Cam0 + 3))).not.toEqual(Array.from(aCam1Wrong.rgba.slice(wx4Cam1, wx4Cam1 + 3)));
  });

  it("regressions: protects sky/parallax in LOD & valueTuning, isolates LUT entities from terrain valueZones, and detects real walkShimmer failures", async () => {
    const { applyBackgroundValueTuning, evaluateWalkShimmerAudit } = await import("../src/scene/composeDirector").then(
      async (cd) => ({
        applyBackgroundValueTuning: (await import("../src/scene/valueDirector")).applyBackgroundValueTuning,
        evaluateWalkShimmerAudit: cd.evaluateWalkShimmerAudit,
      }),
    );

    // 1. normal.alpha === 0（空・パララックス）は LOD 0 および背景バリュー調律から保護される
    const skyA = new PixelBuffer(8, 8);
    const skyN = new PixelBuffer(8, 8); // 全透明 = 空
    const skyE = new PixelBuffer(8, 8);
    const skyS = new PixelBuffer(8, 8);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        skyA.setPixel(x, y, (x + y) % 2 === 0 ? [120, 140, 190, 255] : [90, 110, 160, 255]);
      }
    }
    const skySnap = new Uint8Array(skyA.rgba);
    const dirSky: CompiledValueDirector = {
      enabled: true,
      zones: [{ id: "z", zoneIndex: 1, rect: [0, 0, 16, 16], role: "far-bg", valueBand: 1, temperature: "cool", detailLod: 0, outlineZone: "normal" }],
      hierarchy: [],
      roleAssignments: new Map(),
    };
    expect(applyTilemapDetailLod(skyA, skyN, skyS, skyE, dirSky, 0, 0, 8)).toBe(0);
    applyBackgroundValueTuning(skyA, skyN, skyE, dirSky, 0, 0, 8, false);
    expect(skyA.rgba).toEqual(skySnap);

    // 2. walkShimmerAudit: エンティティなしシーンは擬似合格を捏造しない（undefined）
    const loader = makeMemoryLoader({
      "tile.px.json": makeNoisyTileGraph(),
      "hero.px.json": makeSolidGraph("#ffeeaa", 16),
    });
    const noEntScene = compileSceneText(
      JSON.stringify({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 8, loop: true },
        tileSize: 16,
        tilesets: { floor: { graph: "tile.px.json", mode: "single" } },
        tilemaps: [{ name: "g", offset: [0, 0], z: 0, legend: { "#": "floor" }, rows: ["##", "##"] }],
        entities: [],
        lighting: { enabled: false, preset: "day" },
        valueDirector: {
          enabled: true,
          zones: [{ id: "w", rect: [0, 0, 32, 32], role: "walkable", valueBand: 2, temperature: "neutral", detailLod: 2, outlineZone: "normal" }],
        },
      }),
    ).scene!;
    const noEntRes = composeScene(noEntScene, loader, { captureValueAudit: true });
    expect(noEntRes.valueAudit?.walkShimmer).toBeUndefined();

    // 3. walkShimmerAudit 陽性コントロール: 移動範囲外の最終背景 1px がちらつけば必ず passed=false
    const entScene = compileSceneText(
      JSON.stringify({
        version: 1,
        canvas: { size: [64, 48], frames: 1, fps: 8, loop: true },
        tileSize: 16,
        tilesets: { floor: { graph: "tile.px.json", mode: "single" } },
        tilemaps: [{ name: "g", offset: [0, 0], z: 0, legend: { "#": "floor" }, rows: ["####", "####", "####"] }],
        entities: [{ id: "hero", graph: "hero.px.json", x: 12, y: 24, anchor: "bottom-center", z: 10 }],
        lighting: { enabled: false, preset: "day" },
        valueDirector: {
          enabled: true,
          zones: [{ id: "w", rect: [0, 0, 64, 48], role: "walkable", valueBand: 2, temperature: "neutral", detailLod: 2, outlineZone: "normal" }],
          walkShimmerAudit: { entityId: "hero", steps: 2, dxPerStep: 1 },
        },
      }),
    ).scene!;
    const baseRes = composeScene(entScene, loader, { captureValueAudit: false });
    const failedAudit = evaluateWalkShimmerAudit(
      entScene,
      baseRes.unlitFrames[0]!,
      baseRes.frames[0]!,
      [{ id: "hero", role: "hero", dx: 4, dy: 8, w: 16, h: 16 }],
      loader,
      undefined,
      (sc, ld, op) => {
        const r = composeScene(sc, ld, op);
        // 遠方の静的隅 (60, 44) に意図的な 1px ちらつきを注入
        r.frames[0]!.setPixel(60, 44, [255, 0, 255, 255]);
        return r;
      },
    );
    expect(failedAudit?.passed).toBe(false);
    expect(failedAudit?.litCompositeOutsidePixels).toBeGreaterThan(0);
  });
});
