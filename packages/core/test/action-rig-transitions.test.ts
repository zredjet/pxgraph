import { describe, expect, it } from "vitest";
import {
  analyzeGraphTransitions,
  compileGraphText,
  lintGraphText,
  renderGraph,
  type PixelBuffer,
} from "../src/index";

function pxAt(buf: PixelBuffer, x: number, y: number): number[] {
  const p = (y * buf.width + x) * 4;
  return [buf.rgba[p]!, buf.rgba[p + 1]!, buf.rgba[p + 2]!, buf.rgba[p + 3]!];
}

describe("R3: action rig (drawings / contacts / clips.poses / cadence / impact / transitions)", () => {
  it("handles reversed declaration order, drawings swap, cadence hold, contacts replacement, impact frame, slot/hitbox sync, and clean idempotency", () => {
    // わざと composite より後ろに drawing / contact ノードを宣言し、トポロジカル依存エッジ注入が効くことを検証
    const graphText = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 4, fps: 12, loop: true },
      palette: {
        body: "#5a6988",
        arm: "#8b9bb4",
        armSwing: "#feae34",
        contactCol: "#e43b44",
      },
      drawings: {
        arm: {
          swing: { node: "arm_swing", pivot: [8, 8], basePivot: [8, 8] },
        },
      },
      contacts: {
        grip: {
          composite: "comp",
          members: ["body", "arm"],
          node: "grip_pose",
          anchors: { primary: [0, 0] },
          maxDrift: 1.5,
        },
      },
      clips: {
        attack: {
          frames: 4,
          fps: 12,
          loop: false,
          poses: [
            { id: "windup", frames: 1 },
            { id: "swing", frames: 1, use: { arm: "swing" }, impact: "invert" },
            { id: "grip", frames: 2, contacts: ["grip"], cadence: { body: 2 } },
          ],
        },
        idle: {
          frames: 2,
          fps: 8,
          loop: true,
        },
      },
      slots: {
        arm: "arm_base",
      },
      hitboxes: {
        arm: { kind: "hitbox", node: "arm_base" },
      },
      transitions: {
        hubs: {
          recover: { clip: "idle", frame: 0 },
          crouchHub: { node: "hub_node" },
        },
        rules: [
          { from: "attack[1..3]", to: "idle", via: "recover", frames: 1, logic: "immediate", carry: { arm: "matchVelocity" } },
          { from: "idle", to: "attack", via: "smearOnly", frames: 1, logic: "immediate" },
        ],
      },
      nodes: {
        out: { type: "output.sheet", in: "comp" },
        comp: {
          type: "composite.layers",
          layers: [
            { in: "body_base", part: "body" },
            { in: "arm_base", part: "arm" },
          ],
        },
        body_base: { type: "draw.rect", x: 3, y: 4, w: 6, h: 8, color: "@body" },
        arm_base: { type: "draw.rect", x: "9 + frame", y: 5, w: 3, h: 4, color: "@arm" },
        arm_swing: { type: "draw.rect", x: 11, y: 2, w: 4, h: 6, color: "@armSwing" },
        grip_pose: { type: "draw.rect", x: 4, y: 4, w: 8, h: 8, color: "@contactCol" },
        hub_node: { type: "draw.rect", x: 5, y: 6, w: 6, h: 6, color: "@body" },
      },
    });

    const compiled = compileGraphText(graphText, { clip: "attack" });
    expect(compiled.issues).toEqual([]);
    expect(compiled.graph).toBeDefined();

    // トポロジカル順で arm_swing / grip_pose が comp より前に来ていること
    const order = compiled.graph!.order;
    expect(order.indexOf("arm_swing")).toBeLessThan(order.indexOf("comp"));
    expect(order.indexOf("grip_pose")).toBeLessThan(order.indexOf("comp"));

    const res = renderGraph(compiled.graph!);
    expect(res.frames.length).toBe(4);

    // Frame 0: base arm (#8b9bb4) at (9, 5)
    expect(pxAt(res.frames[0]!, 9, 5)).toEqual([0x8b, 0x9b, 0xb4, 255]);
    // Frame 1: arm_swing (#feae34) + impact="invert" -> (255-0xfe, 255-0xae, 255-0x34) = [1, 81, 203, 255]
    expect(pxAt(res.frames[1]!, 12, 3)).toEqual([255 - 0xfe, 255 - 0xae, 255 - 0x34, 255]);
    // Frame 2: contact grip_pose (#e43b44) replaced body+arm
    expect(pxAt(res.frames[2]!, 5, 5)).toEqual([0xe4, 0x3b, 0x44, 255]);
    expect(pxAt(res.frames[2]!, 3, 4)[3]).toBe(0); // body_base was replaced

    // Slot & hitbox sync: frame 1 の arm スロット／ヒットボックスは差し替え後の arm_swing の領域 [11, 2, 4, 6]
    expect(pxAt(res.slots![0]!.frames[1]!, 12, 3)[3]).toBe(255);
    expect(res.socketsData!.frames[1]!.hitboxes.arm!.rect).toEqual([11, 2, 4, 6]);

    // lintGraphText / 到達性検査が drawings / contacts / transitions.hubs ノードを未使用扱いしないこと（clean --write 安全）
    const lintRes = lintGraphText(graphText);
    expect(lintRes.issues.filter((i) => i.code === "W_UNREACHABLE" || i.code === "L_UNUSED_NODE")).toEqual([]);

    // マルチクリップ中断遷移監査が全ペアを評価し、ハブ＋実ペア別スメアアトラスとマニフェストを生成すること
    const audit = analyzeGraphTransitions(graphText, {}, { topN: 10 });
    expect(audit.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(audit.clipNames).toEqual(["attack", "idle"]);
    expect(audit.totalPairs).toBe(6); // attack(4)->idle + idle(2)->attack
    expect(audit.coveredPairs).toBeGreaterThanOrEqual(5); // attack[1..3]->idle (3) + idle[0..1]->attack (2)
    expect(audit.atlasFrames.length).toBeGreaterThanOrEqual(4); // 2 hubs + 2 concrete per-pair smears
    expect(audit.manifest.version).toBe(1);
    expect(audit.manifest.rules.length).toBe(3); // 1 hub rule + 2 concrete smear rules matching audit pairs
  });

  it("rejects indirect dependency cycles through drawings and mismatched poses frame sums", () => {
    const cycleText = JSON.stringify({
      version: 1,
      canvas: { size: [8, 8], frames: 2 },
      drawings: { a: { alt: "bad_draw" } },
      clips: {
        c1: { frames: 2, poses: [{ id: "p0", frames: 3 }] },
      },
      nodes: {
        base: { type: "draw.rect", x: 1, y: 1, w: 4, h: 4, color: "#ffffff" },
        comp: { type: "composite.layers", layers: [{ in: "base", part: "a" }] },
        bad_draw: { type: "xform.mirror", in: "comp" },
        out: { type: "output.sheet", in: "comp" },
      },
    });
    const res = compileGraphText(cycleText);
    expect(res.issues.some((i) => i.code === "E_CYCLE")).toBe(true);
    expect(res.issues.some((i) => i.code === "E_POSE_FRAMES")).toBe(true);
  });

  it("rejects conflicting contacts claiming the same member in one pose", () => {
    const conflictText = JSON.stringify({
      version: 1,
      canvas: { size: [8, 8], frames: 1 },
      contacts: {
        c1: { members: ["body", "arm"], node: "n1" },
        c2: { members: ["arm", "sword"], node: "n2" },
      },
      clips: {
        hit: { frames: 1, poses: [{ id: "p", frames: 1, contacts: ["c1", "c2"] }] },
      },
      nodes: {
        body: { type: "draw.rect", x: 1, y: 1, w: 4, h: 4, color: "#ffffff" },
        arm: { type: "draw.rect", x: 2, y: 2, w: 2, h: 2, color: "#ff0000" },
        sword: { type: "draw.rect", x: 4, y: 2, w: 2, h: 2, color: "#00ff00" },
        n1: { type: "draw.rect", x: 1, y: 1, w: 4, h: 4, color: "#0000ff" },
        n2: { type: "draw.rect", x: 2, y: 2, w: 4, h: 4, color: "#ffff00" },
        comp: { type: "composite.layers", layers: ["body", "arm", "sword"] },
        out: { type: "output.sheet", in: "comp" },
      },
    });
    const res = compileGraphText(conflictText, { clip: "hit" });
    expect(res.issues.some((i) => i.code === "E_CONTACT_CONFLICT")).toBe(true);
  });

  it("regression: fires W_CONTACT_ANCHOR_DRIFT when secondary diverges, implements replaceMode=mask, syncs cadence/pivot/contacts to slots & hitboxes, and validates transitions ranges & carry", async () => {
    const { renderFrameAllNodes } = await import("../src/index");
    // 1. W_CONTACT_ANCHOR_DRIFT fires when secondary member moves > maxDrift; replaceMode="mask" keeps non-covered member pixels
    const driftGraph = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 2, fps: 8 },
      contacts: {
        maskGrip: {
          composite: "comp",
          members: ["hand", "weapon"],
          node: "contact_patch",
          replaceMode: "mask",
          anchors: { primary: [0, 0], secondary: [4, 0] },
          maxDrift: 1.5,
        },
      },
      clips: {
        test: {
          frames: 2,
          fps: 8,
          poses: [
            { id: "p0", frames: 1, cadence: { hand: 2 } },
            { id: "p1", frames: 1, contacts: ["maskGrip"] },
          ],
        },
      },
      nodes: {
        hand: { type: "draw.rect", x: 1, y: 1, w: 4, h: 4, color: "#5fcde4" },
        weapon: { type: "draw.rect", x: 8, y: 1, w: 4, h: 4, color: "#63c74d" },
        contact_patch: { type: "draw.rect", x: 5, y: 5, w: 3, h: 3, color: "#e43b44" },
        comp: {
          type: "composite.layers",
          layers: [
            { in: "hand", part: "hand", offset: [0, 0] },
            { in: "weapon", part: "weapon", offset: ["frame * 5", 0] },
          ],
        },
        out: { type: "output.sheet", in: "comp" },
      },
    });
    const compiledDrift = compileGraphText(driftGraph, { clip: "test" });
    expect(compiledDrift.issues).toEqual([]);
    const resDrift = renderGraph(compiledDrift.graph!);
    expect(resDrift.diagnostics.warnings.some((w) => w.code === "W_CONTACT_ANCHOR_DRIFT")).toBe(true);
    // replaceMode="mask" keeps hand at (1,1) visible alongside contact_patch at (5,5)
    expect(pxAt(resDrift.frames[1]!, 2, 2)).toEqual([0x5f, 0xcd, 0xe4, 255]);
    expect(pxAt(resDrift.frames[1]!, 6, 6)).toEqual([0xe4, 0x3b, 0x44, 255]);

    // 2. renderFrameAllNodes renders pose 1 use-only swap + real animated cadence hold + pivot delta in hitbox
    const swapGraph = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 4, fps: 8 },
      drawings: {
        arm: { raised: { node: "arm_up", pivot: [4, 4], basePivot: [6, 4] } },
      },
      clips: {
        act: {
          frames: 4,
          fps: 8,
          poses: [
            { id: "hold", frames: 2, cadence: { body: 2 } },
            { id: "raise", frames: 2, use: { arm: "raised" } },
          ],
        },
      },
      hitboxes: { atk: { kind: "hitbox", node: "arm_base" } },
      nodes: {
        body_base: { type: "draw.rect", x: "2 + frame * 3", y: 2, w: 3, h: 3, color: "#5a6988" },
        arm_base: { type: "draw.rect", x: 2, y: 8, w: 3, h: 3, color: "#8b9bb4" },
        arm_up: { type: "draw.rect", x: 2, y: 8, w: 3, h: 3, color: "#feae34" },
        comp: {
          type: "composite.layers",
          layers: [
            { in: "body_base", part: "body" },
            { in: "arm_base", part: "arm" },
          ],
        },
        out: { type: "output.sheet", in: "comp" },
      },
    });
    const compiledSwap = compileGraphText(swapGraph, { clip: "act" });
    expect(compiledSwap.issues).toEqual([]);
    const resSwap = renderGraph(compiledSwap.graph!);
    // cadence: { body: 2 } holds frame 1 at frame 0's x=2 (not x=5)
    expect(pxAt(resSwap.frames[1]!, 2, 2)).toEqual([0x5a, 0x69, 0x88, 255]);
    expect(pxAt(resSwap.frames[1]!, 6, 2)[3]).toBe(0);
    // hitbox "atk" tracks node "arm_base" -> layer part "arm" -> raised with basePivot-pivot = [+2, 0] => [4, 8, 3, 3]
    expect(resSwap.socketsData!.frames[2]!.hitboxes.atk!.rect).toEqual([4, 8, 3, 3]);
    // renderFrameAllNodes(frame 2) renders the swapped arm_up (#feae34) at shifted (4, 8)
    const all2 = renderFrameAllNodes(compiledSwap.graph!, 2);
    expect(pxAt(all2.get("out")!, 4, 8)).toEqual([0xfe, 0xae, 0x34, 255]);

    // 3. transitions-compile rejects reversed/OOB frame ranges, dual clip+node hub, and carry when slots is empty
    const badTr = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [8, 8], frames: 2 },
        clips: { a: { frames: 2 }, b: { frames: 2 } },
        transitions: {
          hubs: { badHub: { clip: "a", frame: 0, node: "n" } },
          rules: [
            { from: "a[2..1]", to: "b", via: "direct" },
            { from: "a[5]", to: "b", via: "direct" },
            { from: "a", to: "b", via: "direct", carry: { missingSlot: "continue" } },
          ],
        },
        nodes: {
          n: { type: "draw.rect", x: 1, y: 1, w: 4, h: 4, color: "#ffffff" },
          out: { type: "output.sheet", in: "n" },
        },
      }),
    );
    expect(badTr.issues.some((i) => i.path === "transitions.hubs.badHub")).toBe(true);
    expect(badTr.issues.some((i) => i.path === "transitions.rules[0].from")).toBe(true);
    expect(badTr.issues.some((i) => i.path === "transitions.rules[1].from")).toBe(true);
    expect(badTr.issues.some((i) => i.path === "transitions.rules[2].carry.missingSlot")).toBe(true);
  });
});
