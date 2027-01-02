import {
  DEFAULT_HARMONY_THRESHOLDS,
  PixelBuffer,
  applyDiscreteEntityOutline,
  selectHarmonyTierFromMetrics,
  type CompiledValueDirector,
  type HarmonyReadabilityMetrics,
} from "../../core/src/index";
import { describe, expect, it } from "vitest";
import {
  PX_DEFAULT_HARMONY_THRESHOLDS,
  PxDialogueActor,
  PxHarmonyPlayer,
  applyPxDiscreteOutlineRgba,
  selectPxHarmonyTier,
} from "../src/index";

describe("Phase 42 Runtime SDK (E2 / E4 / E5 zero-dependency parity & determinism)", () => {
  it("E2: applyPxDiscreteOutlineRgba matches Core applyDiscreteEntityOutline byte-for-byte", () => {
    const srcA = new PixelBuffer(8, 8);
    const srcN = new PixelBuffer(8, 8);
    const srcE = new PixelBuffer(8, 8);
    const srcS = new PixelBuffer(8, 8);
    srcA.ensureSurfaceChannels();
    srcA.partNames!.set(1, "eye");
    srcA.partNames!.set(2, "armor");
    for (let y = 1; y <= 6; y++) {
      for (let x = 1; x <= 6; x++) {
        const isEdge = x === 1 || x === 6 || y === 1 || y === 6;
        srcA.setPixel(x, y, isEdge ? [20, 20, 28, 255] : [180, 190, 210, 255]);
        srcN.setPixel(x, y, [128, 128, 255, 255]);
        srcA.partId![y * 8 + x] = y === 1 && x === 3 ? 1 : 2;
      }
    }

    for (const behavior of ["hide", "darken", "normal"] as const) {
      for (const zoneMode of ["normal", "lost"] as const) {
        const dir: CompiledValueDirector = {
          enabled: true,
          zones: [
            { id: "z", zoneIndex: 1, rect: [0, 0, 32, 32], role: "walkable", valueBand: 2, temperature: "cool", detailLod: 3, outlineZone: zoneMode },
          ],
          hierarchy: [],
          roleAssignments: new Map(),
          outlinePolicy: {
            coreParts: ["eye"],
            bodyInLostZone: behavior,
            crowdRadiusPx: 16,
            crowdMode: "normal",
            leaderIds: [],
          },
        };
        const coreRes = applyDiscreteEntityOutline(srcA, srcN, srcE, srcS, "e1", 10, 10, [{ id: "e1", wx: 10, wy: 10 }], dir, 16);
        const rtRgba = applyPxDiscreteOutlineRgba(srcA.rgba, coreRes.outlineClass.rgba, {
          zoneMode,
          bodyInLostZone: behavior,
          crowded: false,
        });
        expect(Array.from(rtRgba)).toEqual(Array.from(coreRes.albedo.rgba));
      }
    }
  });

  it("E4: selectPxHarmonyTier has 100% parity with Core across all 5 tiers and PxHarmonyPlayer steps deterministically", () => {
    const vectors: HarmonyReadabilityMetrics[] = [
      { heroAreaPx: 500, preclipAreaPx: 500, heroVisibility: 0.96, criticalPartVisibility: 1, edgeClipRatio: 0.02, overlapRatio: 0.04, contactDriftPx: 0 },
      { heroAreaPx: 400, preclipAreaPx: 400, heroVisibility: 0.72, criticalPartVisibility: 0.55, edgeClipRatio: 0.05, overlapRatio: 0.3, contactDriftPx: 0 },
      { heroAreaPx: 400, preclipAreaPx: 400, heroVisibility: 0.5, criticalPartVisibility: 0.2, edgeClipRatio: 0.05, overlapRatio: 0.65, contactDriftPx: 0 },
      { heroAreaPx: 200, preclipAreaPx: 400, heroVisibility: 0.5, criticalPartVisibility: 0.8, edgeClipRatio: 0.5, overlapRatio: 0.1, contactDriftPx: 0 },
      { heroAreaPx: 12, preclipAreaPx: 12, heroVisibility: 0.9, criticalPartVisibility: 1, edgeClipRatio: 0, overlapRatio: 0, contactDriftPx: 0 },
      { heroAreaPx: 300, preclipAreaPx: 300, heroVisibility: 0.1, criticalPartVisibility: 0.1, edgeClipRatio: 0.1, overlapRatio: 0.1, contactDriftPx: 0 },
    ];
    for (const v of vectors) {
      expect(selectPxHarmonyTier(v, PX_DEFAULT_HARMONY_THRESHOLDS)).toBe(
        selectHarmonyTierFromMetrics(v, DEFAULT_HARMONY_THRESHOLDS),
      );
    }

    const player = new PxHarmonyPlayer({
      presetId: "finisher",
      fps: 10,
      enterFrames: 2,
      holdFrames: 3,
      exitFrames: 2,
    });
    expect(player.trigger(vectors[0]!)).toBe("fullHarmony");
    expect(player.getState()).toMatchObject({ active: true, phase: "enter", frameIndex: 0, hitstop: false });
    expect(player.step(200)).toMatchObject({ active: true, phase: "hold", frameIndex: 2, hitstop: true });
    expect(player.step(300)).toMatchObject({ active: true, phase: "exit", frameIndex: 5, hitstop: false });
    expect(player.step(300)).toMatchObject({ active: false, phase: "idle", hitstop: false });
  });

  it("E5: PxDialogueActor fires beat callbacks deterministically and honors accessibilityPlain", () => {
    const glyphs = {
      A: { w: 4, h: 5, rows: [".##.", "#..#", "####", "#..#", "#..#"] },
      "!": { w: 2, h: 5, rows: ["#.", "#.", "#.", "..", "#."] },
    };

    const runOnce = (plain: boolean) => {
      const fired: string[] = [];
      const actor = new PxDialogueActor({
        text: "[hesitation]A[/][command]A![/]",
        fps: 10,
        accessibilityPlain: plain,
        beats: [
          { id: "hesitation", startFrame: 0, durationFrames: 2, voice: "tremble", tremble: 0.8, eyeEmotion: "nervous" },
          { id: "command", startFrame: 2, durationFrames: 2, voice: "shout", force: 0.9, eyeEmotion: "fierce" },
        ],
        onBeat: (id, meta) => fired.push(`${id}:${meta.voice}:${meta.eyeEmotion ?? ""}:${meta.frame}`),
      });
      actor.step(0);
      const mid = actor.step(200);
      const rgba = actor.renderToRgba(24, 12, 2, 2, glyphs);
      return { fired, visibleCount: mid.length, plainText: actor.plainText, rgba };
    };

    const r1 = runOnce(false);
    const r2 = runOnce(false);
    const rPlain = runOnce(true);

    expect(r1.plainText).toBe("AA!");
    expect(r1.fired).toEqual(r2.fired);
    expect(r1.fired).toEqual(["hesitation:tremble:nervous:0", "command:shout:fierce:2"]);
    expect(r1.rgba).toEqual(r2.rgba);
    // accessibilityPlain では shout の横膨張が解除されるため差分が出る
    expect(rPlain.rgba).not.toEqual(r1.rgba);
  });

  it("regressions: matches silhouette/crowded outline parity, guards NaN/3000ms steps, rewinds beats on backward seek, and handles newlines", () => {
    // 1. E2 silhouette & crowded の Core <-> Runtime 100% バイト一致
    const srcA = new PixelBuffer(8, 8);
    const srcN = new PixelBuffer(8, 8);
    const srcE = new PixelBuffer(8, 8);
    const srcS = new PixelBuffer(8, 8);
    srcA.ensureSurfaceChannels();
    srcA.partNames!.set(1, "eye");
    srcA.partNames!.set(2, "armor");
    for (let y = 1; y <= 6; y++) {
      for (let x = 1; x <= 6; x++) {
        const isEdge = x === 1 || x === 6 || y === 1 || y === 6;
        srcA.setPixel(x, y, isEdge ? [20, 20, 28, 255] : [180, 190, 210, 255]);
        srcN.setPixel(x, y, [128, 128, 255, 255]);
        srcA.partId![y * 8 + x] = y === 1 && x === 3 ? 1 : 2;
      }
    }
    const silDir: CompiledValueDirector = {
      enabled: true,
      zones: [{ id: "z", zoneIndex: 1, rect: [0, 0, 32, 32], role: "walkable", valueBand: 2, temperature: "cool", detailLod: 3, outlineZone: "silhouette" }],
      hierarchy: [],
      roleAssignments: new Map(),
      outlinePolicy: { coreParts: ["eye"], bodyInLostZone: "darken", crowdRadiusPx: 16, crowdMode: "merge", leaderIds: [] },
    };
    const coreSil = applyDiscreteEntityOutline(srcA, srcN, srcE, srcS, "e1", 10, 10, [{ id: "e1", wx: 10, wy: 10 }], silDir, 16);
    const rtSil = applyPxDiscreteOutlineRgba(srcA.rgba, coreSil.outlineClass.rgba, { zoneMode: "silhouette", bodyInLostZone: "darken", crowded: false });
    expect(Array.from(rtSil)).toEqual(Array.from(coreSil.albedo.rgba));

    const coreCrowd = applyDiscreteEntityOutline(srcA, srcN, srcE, srcS, "e1", 10, 10, [{ id: "e1", wx: 10, wy: 10 }, { id: "e2", wx: 14, wy: 10 }], silDir, 16);
    const rtCrowd = applyPxDiscreteOutlineRgba(srcA.rgba, coreSil.outlineClass.rgba, { zoneMode: "silhouette", bodyInLostZone: "darken", crowded: true });
    expect(Array.from(rtCrowd)).toEqual(Array.from(coreCrowd.albedo.rgba));

    // 2. E4 NaN 指標は安全側 normalImpact・step(3000) は 2000ms で打ち切られず完走
    expect(
      selectPxHarmonyTier({
        heroAreaPx: Number.NaN,
        preclipAreaPx: 100,
        heroVisibility: 1,
        criticalPartVisibility: 1,
        edgeClipRatio: 0,
        overlapRatio: 0,
        contactDriftPx: 0,
      }),
    ).toBe("normalImpact");
    const longPlayer = new PxHarmonyPlayer({ presetId: "p", fps: 10, enterFrames: 1, holdFrames: 25, exitFrames: 2 });
    longPlayer.trigger({ heroAreaPx: 200, preclipAreaPx: 200, heroVisibility: 1, criticalPartVisibility: 1, edgeClipRatio: 0, overlapRatio: 0, contactDriftPx: 0 });
    expect(longPlayer.step(3000)).toMatchObject({ active: false, phase: "idle" });

    // 3. E5 onBeat は startFrame 昇順で発火・後方シークで再発火・NaN シーク無視・\n 改行描画
    const log: string[] = [];
    const actor = new PxDialogueActor({
      text: "[late]B[/]\n[early]A[/]",
      fps: 10,
      beats: [
        { id: "late", startFrame: 3, durationFrames: 1, pauseFrames: 1 },
        { id: "early", startFrame: 1, durationFrames: 1 },
      ],
      onBeat: (id) => log.push(id),
    });
    actor.seekFrame(5);
    expect(log).toEqual(["early", "late"]);
    actor.seekFrame(Number.NaN);
    expect(log).toEqual(["early", "late"]);
    actor.seekFrame(1);
    expect(log).toEqual(["early", "late", "early"]);

    const glyphs = {
      A: { w: 3, h: 3, rows: [".#.", "###", "#.#"] },
      B: { w: 3, h: 3, rows: ["##.", "###", "##."] },
    };
    actor.seekFrame(5);
    const img = actor.renderToRgba(16, 16, 1, 1, glyphs, [255, 255, 255, 255], 1, 1, 2);
    // 1 行目 (y=1..3) と 2 行目 (y=6..8) の双方に不透明画素が描画される
    let row1 = 0;
    let row2 = 0;
    for (let x = 0; x < 16; x++) {
      if (img[(1 * 16 + x) * 4 + 3]! > 0) row1++;
      if (img[(6 * 16 + x) * 4 + 3]! > 0) row2++;
    }
    expect(row1).toBeGreaterThan(0);
    expect(row2).toBeGreaterThan(0);
  });
});
