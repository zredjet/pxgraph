import {
  buildArrivalWaveSchedules,
  compileGraphText,
  compileSceneText,
  composeScene,
  renderGraph,
  resolveArrivalWaveEntityFrame,
  type CompiledArrivalWave,
  type SceneAssetLoader,
} from "../src/index";
import { describe, expect, it } from "vitest";

function makeTileGraph(hex: string): string {
  return JSON.stringify({
    version: 1,
    canvas: { size: [16, 16], frames: 1, fps: 8, loop: true, tile: true },
    nodes: {
      r: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: hex, height: 180 },
      out: { type: "output.sheet", in: "r", normal: true },
    },
  });
}

function makeLoader(): SceneAssetLoader {
  const map: Record<string, string> = {
    "stone.px.json": makeTileGraph("#667788"),
    "alt.px.json": makeTileGraph("#887766"),
    "unit.px.json": makeTileGraph("#ffcc44"),
  };
  return (req) => {
    const c = compileGraphText(map[req.graph]!);
    const r = renderGraph(c.graph!);
    return {
      graphPath: req.graph,
      width: 16,
      height: 16,
      frames: 1,
      fps: 8,
      loop: true,
      anchor: [8, 16],
      render: r,
    };
  };
}

describe("E3: Macro Terrain History & Arrival-Time Wave", () => {
  it("strictly confines 1-tile mutation diffs to R_max * tileSize (including vertical rainDrain) and tracks halo chunk drift", () => {
    const loader = makeLoader();
    const baseRows = [
      "............",
      ".##########.",
      ".##########.",
      ".##########.",
      ".##########.",
      ".##########.",
      ".##########.",
      ".##########.",
      ".##########.",
      "............",
    ];
    // (col=2, row=2) の 1 タイルのみ穴あけ変異させる（R_max = 2 タイル = 32px 以遠は垂直方向含め 0-byte 一致すべき）
    const mutatedRows = baseRows.map((r, ri) => (ri === 2 ? r.slice(0, 2) + "." + r.slice(3) : r));

    const makeScene = (rows: string[], frozenChunks?: Record<string, string>) => ({
      version: 1,
      canvas: { size: [192, 160], frames: 2, fps: 8, loop: true },
      tileSize: 16,
      background: "#181425",
      tilesets: { stone: { graph: "stone.px.json", mode: "single", solid: true } },
      tilemaps: [{ name: "wall", offset: [0, 0], z: 0, legend: { "#": "stone", ".": null }, rows }],
      entities: [],
      lighting: { enabled: false, preset: "day" },
      macroBrush: {
        seed: 7,
        maxRadiusTiles: 2,
        chunkSizeTiles: 4,
        ...(frozenChunks ? { frozenChunks } : {}),
        guides: [{ id: "g1", kind: "strata", points: [[0, 64], [192, 80]], widthPx: 6, strength: 0.7 }],
        history: [
          { id: "s1", kind: "strata", guideId: "g1", tilemaps: ["wall"], strength: 0.7, tiltDeg: 10 },
          { id: "d1", kind: "rainDrain", tilemaps: ["wall"], strength: 0.8 },
          { id: "o1", kind: "overgrowth", tilemaps: ["wall"], strength: 0.7 },
        ],
      },
    });

    const cBase = compileSceneText(JSON.stringify(makeScene(baseRows)));
    const cMut = compileSceneText(JSON.stringify(makeScene(mutatedRows)));
    expect(cBase.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(cMut.issues.filter((i) => i.severity === "error")).toEqual([]);

    const rBase = composeScene(cBase.scene!, loader, { captureMacroAudit: true });
    const rMut = composeScene(cMut.scene!, loader, { captureMacroAudit: true });

    const ovBase = rBase.macroAudit!.sparseOverlay;
    const ovMut = rMut.macroAudit!.sparseOverlay;
    expect(rBase.macroAudit!.maxRadiusPx).toBe(32);

    // 変異タイル (col=2, row=2) の領域は x∈[32..47], y∈[32..47]。
    // R_max = 2 タイル = 32px（安全側チェック: チェビシェフ距離 > 2 タイル、すなわち x < 0 or x >= 80 or y < 0 or y >= 80）
    // の全ピクセル（特に真下の col=2, row=6..8 すなわち y >= 96！）で 0 バイト差分を証明する。
    let outsideDiffs = 0;
    let verticalBelowDiffs = 0;
    for (let y = 0; y < 160; y++) {
      for (let x = 0; x < 192; x++) {
        const tc = Math.floor(x / 16);
        const tr = Math.floor(y / 16);
        const chebTiles = Math.max(Math.abs(tc - 2), Math.abs(tr - 2));
        if (chebTiles <= 2) continue;
        const p = (y * 192 + x) * 4;
        const differs =
          ovBase.rgba[p] !== ovMut.rgba[p] ||
          ovBase.rgba[p + 1] !== ovMut.rgba[p + 1] ||
          ovBase.rgba[p + 2] !== ovMut.rgba[p + 2] ||
          ovBase.rgba[p + 3] !== ovMut.rgba[p + 3];
        if (differs) {
          outsideDiffs++;
          if (tc === 2 && tr > 4) verticalBelowDiffs++;
        }
      }
    }
    expect(verticalBelowDiffs).toBe(0);
    expect(outsideDiffs).toBe(0);

    // ハロー付きチャンクハッシュ: (0,0) チャンクは変化し、遠方チャンク (2,2) は完全一致すること
    const hashesBase = rBase.macroAudit!.chunkHashes;
    const hashesMut = rMut.macroAudit!.chunkHashes;
    expect(hashesBase["wall:0,0"]).toBeDefined();
    expect(hashesBase["wall:0,0"]).not.toBe(hashesMut["wall:0,0"]);
    expect(hashesBase["wall:2,2"]).toBe(hashesMut["wall:2,2"]);

    // frozenChunks に基準ハッシュを固定して変異シーンを合成すると dirtyChunks に壁チャンクが検出される
    const cFrozen = compileSceneText(JSON.stringify(makeScene(mutatedRows, hashesBase)));
    const rFrozen = composeScene(cFrozen.scene!, loader, { captureMacroAudit: true });
    const dirtyKeys = rFrozen.macroAudit!.dirtyChunks.map((d) => d.key);
    expect(dirtyKeys).toContain("wall:0,0");
    expect(dirtyKeys).not.toContain("wall:2,2");
  });

  it("computes loop-wrapped arrivalWaves backward from static t=0 flow distance and enforces ambient stopBeforeTargetPx", () => {
    const waves: CompiledArrivalWave[] = [
      {
        id: "tele",
        kind: "telegraph",
        origin: [0, 0],
        target: [100, 0],
        arriveFrame: 1, // 距離 50px / speed 25 = 2F 前 -> startFrame = -1 -> loop(6) で sceneFrame=5 が dt=0!
        speedPxPerFrame: 25,
        pulseFrames: 2,
        restFrame: 0,
        entityIds: ["mid_guard"],
        bandWidthPx: 10,
        stopBeforeTargetPx: 0,
      },
      {
        id: "amb",
        kind: "ambient",
        origin: [0, 0],
        target: [100, 0],
        arriveFrame: 3,
        speedPxPerFrame: 20,
        pulseFrames: 2,
        restFrame: 0,
        entityIds: ["near_target", "far_grass"],
        bandWidthPx: 8,
        stopBeforeTargetPx: 20,
      },
    ];
    const anchors = new Map<string, readonly [number, number]>([
      ["mid_guard", [50, 0]], // ターゲットまで 50px -> 2F 手前 -> startFrame = -1 -> loop(6) で frame 5/0 がパルス
      ["near_target", [90, 0]], // ターゲットまで 10px < stopBeforeTargetPx (20px) -> 除外
      ["far_grass", [40, 0]], // ターゲットまで 60px >= 20px -> 採用
    ]);
    const { schedules, byEntity } = buildArrivalWaveSchedules(waves, undefined, anchors);
    const guardSched = schedules.find((s) => s.entityId === "mid_guard")!;
    expect(guardSched.distancePx).toBe(50);
    expect(guardSched.startFrame).toBe(-1);
    // ループ巻き戻し: sceneFrame 5 -> dt=0 (frame 0), sceneFrame 0 -> dt=1 (frame 1), sceneFrame 2 -> restFrame 0
    expect(resolveArrivalWaveEntityFrame("mid_guard", 5, 6, true, 4, 3, byEntity)).toBe(0);
    expect(resolveArrivalWaveEntityFrame("mid_guard", 0, 6, true, 4, 3, byEntity)).toBe(1);
    expect(resolveArrivalWaveEntityFrame("mid_guard", 2, 6, true, 4, 3, byEntity)).toBe(0);

    expect(schedules.some((s) => s.entityId === "near_target")).toBe(false);
    expect(schedules.some((s) => s.entityId === "far_grass")).toBe(true);
  });

  it("regressions: keeps sub-tile offsets R_max-bounded, detects config/missing frozenChunk drift, and prevents arrivalWave past-target flood", () => {
    const loader = makeLoader();
    const rowsA = [
      "........",
      ".######.",
      ".######.",
      ".######.",
      ".######.",
      ".######.",
      "........",
    ];
    const rowsB = rowsA.map((r, ri) => (ri === 1 ? r.slice(0, 1) + "." + r.slice(2) : r));
    const makeSubTileScene = (rows: string[], histColor?: string, frozenChunks?: Record<string, string>) => ({
      version: 1,
      canvas: { size: [144, 128], frames: 1, fps: 8, loop: true },
      tileSize: 16,
      background: "#181425",
      tilesets: { stone: { graph: "stone.px.json", mode: "single", solid: true } },
      // 非タイル整合オフセット [5, 7]
      tilemaps: [{ name: "wall", offset: [5, 7], z: 0, legend: { "#": "stone", ".": null }, rows }],
      entities: [],
      lighting: { enabled: false, preset: "day" },
      macroBrush: {
        seed: 3,
        maxRadiusTiles: 2,
        chunkSizeTiles: 4,
        ...(frozenChunks ? { frozenChunks } : {}),
        history: [{ id: "o1", kind: "overgrowth", tilemaps: ["wall"], strength: 0.8, ...(histColor ? { color: histColor } : {}) }],
      },
    });
    const rA = composeScene(compileSceneText(JSON.stringify(makeSubTileScene(rowsA))).scene!, loader, { captureMacroAudit: true });
    const rB = composeScene(compileSceneText(JSON.stringify(makeSubTileScene(rowsB))).scene!, loader, { captureMacroAudit: true });
    let outDiffs = 0;
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 144; x++) {
        const tc = Math.floor((x - 5) / 16);
        const tr = Math.floor((y - 7) / 16);
        if (Math.max(Math.abs(tc - 1), Math.abs(tr - 1)) <= 2) continue;
        const p = (y * 144 + x) * 4;
        if (
          rA.macroAudit!.sparseOverlay.rgba[p] !== rB.macroAudit!.sparseOverlay.rgba[p] ||
          rA.macroAudit!.sparseOverlay.rgba[p + 3] !== rB.macroAudit!.sparseOverlay.rgba[p + 3]
        ) {
          outDiffs++;
        }
      }
    }
    expect(outDiffs).toBe(0);

    // 設定変更（color）および欠損チャンクキーのドリフト検知
    const frozenWithExtra = { ...rA.macroAudit!.chunkHashes, "deleted_layer:0,0": "deadbeef" };
    const rCfgDrift = composeScene(
      compileSceneText(JSON.stringify(makeSubTileScene(rowsA, "#228833", frozenWithExtra))).scene!,
      loader,
      { captureMacroAudit: true },
    );
    expect(rCfgDrift.macroAudit!.dirtyChunks.some((d) => d.key === "wall:0,0")).toBe(true);
    expect(rCfgDrift.macroAudit!.dirtyChunks.some((d) => d.key === "deleted_layer:0,0" && d.actualHash === "<missing>")).toBe(true);

    // arrivalWaves: 目標通過後の画素 (x > target.x) は waveFrontDist > 0 時に帯で塗り潰されない
    const waveScene = {
      version: 1,
      canvas: { size: [96, 32], frames: 4, fps: 8, loop: false },
      tileSize: 16,
      background: "#181425",
      tilesets: { stone: { graph: "stone.px.json", mode: "single", solid: true } },
      tilemaps: [{ name: "floor", offset: [0, 0], z: 0, legend: { "#": "stone" }, rows: ["######", "######"] }],
      entities: [],
      lighting: { enabled: false, preset: "day" },
      arrivalWaves: [
        {
          id: "w1",
          kind: "telegraph",
          origin: [0, 16],
          target: [32, 16],
          arriveFrame: 3,
          speedPxPerFrame: 12,
          pulseFrames: 1,
          bandColor: "#ff0000",
          bandWidthPx: 6,
        },
      ],
    };
    const rWave = composeScene(compileSceneText(JSON.stringify(waveScene)).scene!, loader);
    // frame 0 では waveFrontDist = 36px (x=-4 付近)。target(32) より後ろの x=80 は絶対に赤染まりしない
    const pPast = (16 * 96 + 80) * 4;
    expect([rWave.frames[0]!.rgba[pPast], rWave.frames[0]!.rgba[pPast + 1], rWave.frames[0]!.rgba[pPast + 2]]).toEqual([0x66, 0x77, 0x88]);
  });
});
