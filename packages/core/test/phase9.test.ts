import { ALL_NODES, compileGraphText, renderGraph } from "@pxgraph/core";
import { describe, expect, it } from "vitest";

describe("Phase 9 Core: rig v2 (rotation/IK/spring), slots/sockets/hitboxes, HD-2D channels & 6 new nodes", () => {
  it("registers all 58 nodes including the 6 Phase 9 nodes", () => {
    const types = new Set(ALL_NODES.map((n) => n.type));
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(58);
    expect(types.has("xform.shear")).toBe(true);
    expect(types.has("pixel.reflect")).toBe(true);
    expect(types.has("vfx.waterfall")).toBe(true);
    expect(types.has("draw.ribbon")).toBe(true);
    expect(types.has("draw.crystal")).toBe(true);
    expect(types.has("draw.roof")).toBe(true);
  });

  it("solves rig v2 rotation inheritance, 2-bone analytical IK, and loop-stable spring lag", () => {
    const graphText = JSON.stringify({
      version: 1,
      canvas: { size: [32, 32], frames: 6, fps: 8, loop: true, tile: false, anchor: [16, 28] },
      rig: {
        // 1. 回転継承: root を 90 度回転すると offset [4, 0] の子ボーンは [0, 4] へ回る
        root: { offset: [10, 10], angle: 90 },
        rotChild: { parent: "root", offset: [4, 0], angle: 15 },
        // 2. 2 ボーン解析 IK: shoulder(10, 10) から target(18, 16)（距離 10）へ len1=6, len2=6 で到達
        shoulder: { offset: [10, 10] },
        elbow: {
          parent: "shoulder",
          ik: { target: [18, 16], len1: 6, len2: 6, bend: 1 },
        },
        hand: { parent: "elbow", offset: [6, 0] },
        // 3. バネ遅延追従: 急変する目標に対して遅れて追従し、再実行でも完全一致
        mover: { offset: ["10 + sin(t * TAU) * 8", 12] },
        tail: { parent: "mover", offset: [-2, 0], spring: { stiffness: 0.3, damping: 0.5 } },
      },
      sockets: {
        rotTip: { bone: "rotChild" },
        ikHand: { bone: "hand" },
        springTail: { bone: "tail" },
        moverRaw: { bone: "mover" },
      },
      nodes: {
        dot: { type: "draw.rect", x: "round($rig_hand_x)", y: "round($rig_hand_y)", w: 2, h: 2, color: "#ffffff" },
        out: { type: "output.sheet", in: "dot" },
      },
    });

    const compiled = compileGraphText(graphText);
    expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    expect(compiled.graph).toBeTruthy();

    const r1 = renderGraph(compiled.graph!);
    const r2 = renderGraph(compiled.graph!);
    expect(r1.socketsData).toBeTruthy();
    expect(r1.socketsData).toEqual(r2.socketsData);

    const f0 = r1.socketsData!.frames[0]!.sockets;
    // 回転継承チェック: [10,10] + rot90([4,0]) = [10, 14], angle = 90 + 15 = 105
    expect(f0.rotTip!.x).toBeCloseTo(10, 1);
    expect(f0.rotTip!.y).toBeCloseTo(14, 1);
    expect(f0.rotTip!.angle).toBeCloseTo(105, 1);

    // 2 ボーン IK チェック: hand が目標 [18, 16] に精密到達＆elbow の距離が len1=6
    expect(f0.ikHand!.x).toBeCloseTo(18, 1);
    expect(f0.ikHand!.y).toBeCloseTo(16, 1);
    const elbowDist = Math.hypot(f0.elbow!.x - 10, f0.elbow!.y - 10);
    expect(elbowDist).toBeCloseTo(6, 1);

    // バネ遅延追従チェック: mover と異なる軌跡（位相遅れ）を描きつつ滑らかに追従
    const diffs = r1.socketsData!.frames.map((fr) => Math.abs(fr.sockets.springTail!.x - (fr.sockets.moverRaw!.x - 2)));
    expect(Math.max(...diffs)).toBeGreaterThan(0.5);
  });

  it("extracts slots, sockets, hitboxes (including frame-gated visibility) and validates errors", () => {
    const valid = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 4, fps: 8, loop: true, tile: false, anchor: [8, 14] },
      slots: {
        body: { node: "bodyBox", z: 0 },
        weapon: { node: "swordBox", z: 1 },
      },
      sockets: {
        grip: { pos: [11, 8], angle: -30 },
      },
      hitboxes: {
        hurt: { kind: "hurtbox", node: "bodyBox" },
        attack: { kind: "hitbox", node: "swordBox", visible: "eq(frame, 2)" },
      },
      nodes: {
        bodyBox: { type: "draw.rect", x: 5, y: 4, w: 6, h: 10, color: "#5b6ee1" },
        swordBox: { type: "draw.rect", x: 11, y: 3, w: 3, h: 7, color: "#73eff7" },
        merged: { type: "composite.layers", layers: ["bodyBox", "swordBox"] },
        out: { type: "output.sheet", in: "merged" },
      },
    });

    const compiled = compileGraphText(valid);
    expect(compiled.graph).toBeTruthy();
    const res = renderGraph(compiled.graph!);
    expect(res.slots?.map((s) => s.name)).toEqual(["body", "weapon"]);
    expect(res.socketsData?.frames[0]!.sockets.grip).toEqual({ x: 11, y: 8, relX: 3, relY: -6, angle: -30 });
    expect(res.socketsData?.frames[0]!.hitboxes.hurt?.rect).toEqual([5, 4, 6, 10]);
    expect(res.socketsData?.frames[0]!.hitboxes.attack?.rect).toBeNull();
    expect(res.socketsData?.frames[2]!.hitboxes.attack?.rect).toEqual([11, 3, 3, 7]);

    // 未知ノード参照の検証エラー
    const bad = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 8, loop: false, tile: false },
        slots: { weapon: "missingNode" },
        hitboxes: { hit: { node: "ghostNode" } },
        nodes: {
          b: { type: "draw.rect", x: 2, y: 2, w: 4, h: 4, color: "#ffffff" },
          out: { type: "output.sheet", in: "b" },
        },
      }),
    );
    expect(bad.graph).toBeUndefined();
    expect(bad.issues.some((i) => i.code === "E_SLOT")).toBe(true);
    expect(bad.issues.some((i) => i.code === "E_HITBOX")).toBe(true);
  });

  it("produces HD-2D emissive and specular channels through glow, shade, and dropShadow", () => {
    const graphText = JSON.stringify({
      version: 1,
      canvas: { size: [24, 24], frames: 1, fps: 8, loop: false, tile: false },
      palette: {
        crys: ["#243484", "#4080d8", "#74d4f8", "#e8ffff"],
      },
      nodes: {
        c: { type: "draw.crystal", cx: 12, baseY: 20, count: 3, height: 14, width: 6, ramp: "@crys", glowCore: 0.9 },
        sh: { type: "pixel.shade", in: "c", material: "gem" },
        gl: { type: "pixel.glow", in: "sh", mask: "c", ramp: "@crys", radius: 2, mode: "dither", innerBoost: 0 },
        ds: { type: "pixel.dropShadow", in: "gl", mode: "ground", groundY: 21 },
        out: { type: "output.sheet", in: "ds", normal: true, emissive: true, specular: true },
      },
    });
    const compiled = compileGraphText(graphText);
    expect(compiled.graph).toBeTruthy();
    const res = renderGraph(compiled.graph!);
    expect(res.normalFrames).toHaveLength(1);
    expect(res.emissiveFrames).toHaveLength(1);
    expect(res.specularFrames).toHaveLength(1);

    let emissiveCount = 0;
    let highSpecCount = 0;
    const em = res.emissiveFrames![0]!.rgba;
    const sp = res.specularFrames![0]!.rgba;
    for (let i = 0; i < em.length; i += 4) {
      if (em[i + 3]! > 0) emissiveCount++;
      if (sp[i + 3]! > 0 && sp[i]! >= 180) highSpecCount++;
    }
    expect(emissiveCount).toBeGreaterThan(20);
    expect(highSpecCount).toBeGreaterThan(20);
  });

  it("renders all 6 new nodes (shear, reflect, waterfall, ribbon, crystal, roof) deterministically", () => {
    const graphText = JSON.stringify({
      version: 1,
      canvas: { size: [48, 48], frames: 4, fps: 8, loop: true, tile: false },
      palette: {
        roof: ["#522230", "#88303c", "#c04a4e", "#ea8672"],
        water: ["#244e8a", "#367ec2", "#68c0e8", "#d8f6ff"],
        cape: ["#5a1828", "#a8283c", "#e04858", "#ffa098"],
      },
      nodes: {
        rf: { type: "draw.roof", x: 4, y: 2, w: 20, h: 10, style: "tile", shape: "hip", ramp: "@roof" },
        wf: { type: "vfx.waterfall", x: 28, y: 4, w: 12, h: 20, ramp: "@water", streams: 3, splashHeight: 4 },
        rb: { type: "draw.ribbon", from: [6, 20], to: [22, 24], widthStart: 4, widthEnd: 2, ramp: "@cape" },
        sh: { type: "xform.shear", in: "rb", shearX: 0.25, anchor: "bottom" },
        cr: { type: "draw.crystal", cx: 14, baseY: 36, count: 3, height: 10, width: 5, ramp: "@water" },
        ref: { type: "pixel.reflect", in: "cr", waterY: 36, maxHeight: 8, waveAmp: 1.0, fade: "dither" },
        all: { type: "composite.layers", layers: ["rf", "wf", "sh", "ref"] },
        out: { type: "output.sheet", in: "all" },
      },
    });
    const compiled = compileGraphText(graphText);
    expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const r1 = renderGraph(compiled.graph!);
    const r2 = renderGraph(compiled.graph!);
    expect(r1.frames).toHaveLength(4);
    expect(Buffer.from(r1.sheet.buffer.rgba)).toEqual(Buffer.from(r2.sheet.buffer.rgba));
    expect(r1.diagnostics.frames[0]!.opaque).toBeGreaterThan(350);
    // 滝・リボン・水面映り込みがアニメーションでフレーム変化すること
    expect(Buffer.from(r1.frames[0]!.rgba)).not.toEqual(Buffer.from(r1.frames[2]!.rgba));
  });
});
