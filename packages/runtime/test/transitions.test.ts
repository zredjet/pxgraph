import { describe, expect, it } from "vitest";
import { PxTransitionPlayer, type PxTransitionManifest } from "../src/transitions";

describe("@pxgraph/runtime PxTransitionPlayer", () => {
  const manifest: PxTransitionManifest = {
    version: 1,
    canvas: { width: 16, height: 16 },
    clips: {
      attack: { frames: 4, fps: 10, loop: false },
      dodge: { frames: 3, fps: 10, loop: false },
      idle: { frames: 2, fps: 8, loop: true },
    },
    hubs: [
      { name: "crouch", atlasFrame: 0, source: "node", node: "hub_crouch" },
      { name: "smear_0", atlasFrame: 1, source: "smear" },
    ],
    rules: [
      {
        fromClip: "attack",
        fromFrameStart: 1,
        fromFrameEnd: 3,
        toClip: "dodge",
        via: "crouch",
        atlasFrame: 0,
        frames: 2,
        logic: "immediate",
        preserve: ["head"],
        carry: { cape: "matchVelocity" },
      },
      {
        fromClip: "dodge",
        toClip: "idle",
        via: "smearOnly",
        atlasFrame: 1,
        frames: 1,
        logic: "immediate",
        preserve: [],
        carry: { cape: "continue" },
      },
    ],
  };

  it("starts target logic immediately at frame 0 while rendering 2f bridge, resets event dedup, and handles re-entrant interrupts", () => {
    const player = new PxTransitionPlayer(manifest, "attack", {
      attack: [{ frame: 0, name: "atk_start" }],
      dodge: [
        { frame: 0, name: "invuln_on" },
        { frame: 1, name: "dodge_mid" },
      ],
      idle: [{ frame: 0, name: "idle_ready" }],
    });

    const start = player.play("attack");
    expect(start.events.map((e) => e.name)).toEqual(["atk_start"]);

    // Advance to attack[2], then interrupt -> dodge
    player.advanceFrame();
    player.advanceFrame();
    expect(player.getRenderState().logicalFrame).toBe(2);

    const intr = player.interrupt("dodge");
    expect(intr.decision.via).toBe("crouch");
    expect(intr.decision.bridgeFrames).toBe(2);
    // 論理は即時 dodge[0] 開始＆invuln_on イベント発火、描画は atlas[0]（crouch ハブ）
    expect(intr.events.map((e) => e.name)).toEqual(["invuln_on"]);
    const st0 = player.getRenderState();
    expect(st0.logicalClip).toBe("dodge");
    expect(st0.logicalFrame).toBe(0);
    expect(st0.visualSource).toBe("atlas");
    expect(st0.atlasFrameIndex).toBe(0);
    expect(st0.bridgeRemaining).toBe(2);
    expect(st0.slotFrameOverrides.cape).toBeGreaterThanOrEqual(0);

    // 1f 進行: 論理は dodge[1] + dodge_mid 発火、描画はまだ bridgeRemaining=1 で atlas[0]
    const step1 = player.advanceFrame();
    expect(step1.events.map((e) => e.name)).toEqual(["dodge_mid"]);
    expect(step1.state.visualSource).toBe("atlas");
    expect(step1.state.bridgeRemaining).toBe(1);

    // 再入中断: ブリッジ途中でさらに idle へ中断しても破綻せず atlas[1] (smear) へ切り替わる
    const reIntr = player.interrupt("idle");
    expect(reIntr.decision.via).toBe("smearOnly");
    expect(reIntr.events.map((e) => e.name)).toEqual(["idle_ready"]);
    expect(player.getRenderState().visualSource).toBe("atlas");
    expect(player.getRenderState().atlasFrameIndex).toBe(1);

    // 1f 進行: ブリッジ終了して通常クリップ描画に戻る
    const step2 = player.advanceFrame();
    expect(step2.state.visualSource).toBe("clip");
    expect(step2.state.logicalClip).toBe("idle");
    expect(step2.state.logicalFrame).toBe(1);

    // 再度 dodge へ切り替えたときイベント重複排除がリセットされ invuln_on が再発火すること
    const back = player.interrupt("dodge");
    expect(back.events.map((e) => e.name)).toEqual(["invuln_on"]);
  });

  it("regression: preserves slotFrameOverrides during logic=wait, handles step(NaN)/large dtMs safely, clears stale slotProgress on play(), and fires frame-0 events on loop wrap & frameDurations", () => {
    const waitManifest: PxTransitionManifest = {
      version: 1,
      canvas: { width: 16, height: 16 },
      clips: {
        idle: { frames: 2, fps: 10, loop: true, frameDurations: [50, 150] },
        attack: { frames: 8, fps: 10, loop: false },
      },
      hubs: [{ name: "hub", atlasFrame: 0, source: "node", node: "h" }],
      rules: [
        {
          fromClip: "idle",
          toClip: "attack",
          via: "hub",
          atlasFrame: 0,
          frames: 2,
          logic: "wait",
          preserve: [],
          carry: { cape: "continue" },
        },
      ],
    };

    const player = new PxTransitionPlayer(waitManifest, "idle", {
      idle: [{ frame: 0, name: "idle_beat" }],
      attack: [{ frame: 0, name: "atk_go" }],
    });

    // First step(0) delivers initial frame-0 event without requiring play(); step(NaN) does NOT corrupt player
    const s0 = player.step(0);
    expect(s0.events.map((e) => e.name)).toEqual(["idle_beat"]);
    const sNan = player.step(Number.NaN);
    expect(sNan.state.logicalFrame).toBe(0);
    expect(sNan.events).toEqual([]);

    // frameDurations[0] = 50ms advances idle[0] -> idle[1]; frameDurations[1] = 150ms wraps back to idle[0] and re-fires idle_beat
    const s50 = player.step(55);
    expect(s50.state.logicalFrame).toBe(1);
    const sWrap = player.step(155);
    expect(sWrap.state.logicalFrame).toBe(0);
    expect(sWrap.events.map((e) => e.name)).toEqual(["idle_beat"]);

    // Advance to idle[1] (phase=0.5), then interrupt -> attack with logic="wait" (2f bridge)
    player.advanceFrame();
    expect(player.getRenderState().logicalFrame).toBe(1);
    player.interrupt("attack");
    expect(player.getRenderState().logicalClip).toBe("idle");
    expect(player.getRenderState().bridgeRemaining).toBe(2);

    // Bridge tick 1: still waiting, slotOverrides not corrupted by old 2-frame clip!
    player.advanceFrame();
    expect(player.getRenderState().logicalClip).toBe("idle");
    // Bridge tick 2: activates attack[0] with cape carried cleanly to frame 4 (= floor(0.5 * 8))!
    const activated = player.advanceFrame();
    expect(activated.state.logicalClip).toBe("attack");
    expect(activated.state.logicalFrame).toBe(0);
    expect(activated.state.slotFrameOverrides.cape).toBe(4);
    expect(activated.events.map((e) => e.name)).toEqual(["atk_go"]);

    // Huge dtMs (60000ms) does not leave unbounded backlog across subsequent 16ms ticks
    player.play("idle");
    player.step(60000);
    const afterNormal = player.step(10);
    expect(afterNormal.events.length).toBeLessThanOrEqual(1);

    // play() clears stale slotProgress so subsequent continue carry starts from phase 0
    player.play("idle");
    player.interrupt("attack");
    player.advanceFrame();
    const afterReset = player.advanceFrame();
    expect(afterReset.state.slotFrameOverrides.cape).toBe(0);
  });
});
