import { describe, expect, it } from "vitest";
import { compileGraphText, renderGraph, type ProxyRigAuditData } from "../src/index";

describe("D1: draw.proxyRig multi-view proxy hull & 2D cheat solver", () => {
  const makeRigGraph = (yawExpr: string | number, extra = {}) =>
    JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: typeof yawExpr === "string" ? 4 : 1, fps: 8 },
      palette: {
        body: "#5fcde4",
        sideCol: "#3a4466",
        tuft: "#feae34",
        backCol: "#d95763",
      },
      nodes: {
        front: { type: "draw.rect", x: 5, y: 4, w: 6, h: 10, color: "@body" },
        side: { type: "draw.rect", x: 6, y: 4, w: 4, h: 10, color: "@sideCol" },
        q34Body: { type: "draw.rect", x: 5, y: 4, w: 6, h: 10, color: "@body" },
        // q34 だけの「2D の嘘」（右上に飛び出す髪・角パーツ）
        q34Tuft: { type: "draw.rect", x: 11, y: 3, w: 2, h: 2, color: "@tuft" },
        q34: { type: "composite.layers", layers: ["q34Body", "q34Tuft"] },
        back: { type: "draw.rect", x: 5, y: 4, w: 6, h: 10, color: "@backCol" },
        rig: {
          type: "draw.proxyRig",
          front: "front",
          side: "side",
          q34: "q34",
          back: "back",
          yaw: yawExpr,
          ...extra,
        },
        out: { type: "output.sheet", in: "rig", normal: true },
      },
    });

  it("preserves exact views at 0/45/90/180 deg, renders hole-free intermediate angles with +Y-up normals, and applies q34 cheat only inside cheatWindow", () => {
    const c0 = compileGraphText(makeRigGraph(0));
    expect(c0.issues).toEqual([]);
    const r0 = renderGraph(c0.graph!);
    const rFront = renderGraph(c0.graph!, "front");
    // 0° は front と 1px 完全一致、45° は q34 と 1px 完全一致、90° は side と 1px 完全一致、180° は back と 1px 完全一致
    expect(r0.frames[0]!.rgba).toEqual(rFront.frames[0]!.rgba);

    const c45 = compileGraphText(makeRigGraph(45));
    expect(renderGraph(c45.graph!).frames[0]!.rgba).toEqual(renderGraph(c45.graph!, "q34").frames[0]!.rgba);

    const c90 = compileGraphText(makeRigGraph(90));
    const r90 = renderGraph(c90.graph!);
    const rSide = renderGraph(c90.graph!, "side");
    expect(r90.frames[0]!.rgba).toEqual(rSide.frames[0]!.rgba);

    const c180 = compileGraphText(makeRigGraph(180));
    expect(renderGraph(c180.graph!).frames[0]!.rgba).toEqual(renderGraph(c180.graph!, "back").frames[0]!.rgba);

    // 1px 垂直シフト回帰検証: preserveExactViews=false の 0°/1° でも足元 Y (maxY) が front (13) と厳密一致すること
    const c1 = compileGraphText(makeRigGraph(1, { preserveExactViews: false }));
    const f1 = renderGraph(c1.graph!).frames[0]!;
    let maxY1 = -1;
    let minY1 = 999;
    for (let y = 0; y < f1.height; y++) {
      for (let x = 0; x < f1.width; x++) {
        if (f1.rgba[(y * f1.width + x) * 4 + 3]! > 0) {
          if (y > maxY1) maxY1 = y;
          if (y < minY1) minY1 = y;
        }
      }
    }
    expect(maxY1).toBe(13);
    expect(minY1).toBe(4);

    // 中間角（38° = q34 付近の cheatWindow 内）: 穴ゼロ・+Y=上法線・本体色保持・2D の嘘 (tuft #feae34) が現れること
    const c38 = compileGraphText(makeRigGraph(38, { cheatWindow: 18, cheatStrength: 0.9 }));
    expect(c38.issues).toEqual([]);
    const r38 = renderGraph(c38.graph!, undefined, { captureAudits: true });
    const f38 = r38.frames[0]!;
    expect(f38.normalOverride).not.toBeNull();
    let hasTuftAt38 = false;
    let hasBodyColAt38 = false;
    let topNySum = 0;
    let topNyCnt = 0;
    let botNySum = 0;
    let botNyCnt = 0;
    for (let y = 0; y < f38.height; y++) {
      for (let x = 0; x < f38.width; x++) {
        const p4 = (y * f38.width + x) * 4;
        if (f38.rgba[p4 + 3]! === 0) continue;
        if (f38.rgba[p4] === 0xfe && f38.rgba[p4 + 1] === 0xae && f38.rgba[p4 + 2] === 0x34) hasTuftAt38 = true;
        if (f38.rgba[p4] === 0x5f && f38.rgba[p4 + 1] === 0xcd && f38.rgba[p4 + 2] === 0xe4) hasBodyColAt38 = true;
        if (f38.normalOverride && f38.normalOverride[p4 + 3]! > 0) {
          if (y === 4) {
            topNySum += f38.normalOverride[p4 + 1]!;
            topNyCnt++;
          } else if (y === 13) {
            botNySum += f38.normalOverride[p4 + 1]!;
            botNyCnt++;
          }
        }
      }
    }
    expect(hasTuftAt38).toBe(true);
    expect(hasBodyColAt38).toBe(true);
    // +Y=上規約: 上面法線 G > 128、下面法線 G < 128
    expect(topNyCnt).toBeGreaterThan(0);
    expect(botNyCnt).toBeGreaterThan(0);
    expect(topNySum / topNyCnt).toBeGreaterThan(128);
    expect(botNySum / botNyCnt).toBeLessThan(128);

    // 監査データが 8 方向ターンテーブル＆矛盾ヒートマップを含むこと
    expect(r38.proxyAudits?.length).toBe(1);
    const audit = r38.proxyAudits![0] as ProxyRigAuditData;
    expect(audit.voxelCount).toBeGreaterThan(0);
    expect(audit.cheatAddCount).toBeGreaterThan(0);
    expect(audit.turnaroundFrames.length).toBe(8);

    // cheatWindow 外（120°）では q34 の嘘パーツが消え、本体は内部穴ゼロで描画されること
    const c120 = compileGraphText(makeRigGraph(120, { cheatWindow: 15 }));
    const r120 = renderGraph(c120.graph!);
    const f120 = r120.frames[0]!;
    let hasTuftAt120 = false;
    let opaque120 = 0;
    let interiorHoles = 0;
    for (let y = 1; y < f120.height - 1; y++) {
      for (let x = 1; x < f120.width - 1; x++) {
        const i = y * f120.width + x;
        const p4 = i * 4;
        if (f120.rgba[p4 + 3]! > 0) {
          opaque120++;
          if (f120.rgba[p4] === 0xfe && f120.rgba[p4 + 1] === 0xae && f120.rgba[p4 + 2] === 0x34) hasTuftAt120 = true;
        } else if (
          f120.rgba[(i - 1) * 4 + 3]! > 0 &&
          f120.rgba[(i + 1) * 4 + 3]! > 0 &&
          f120.rgba[(i - f120.width) * 4 + 3]! > 0 &&
          f120.rgba[(i + f120.width) * 4 + 3]! > 0
        ) {
          interiorHoles++;
        }
      }
    }
    expect(hasTuftAt120).toBe(false);
    expect(opaque120).toBeGreaterThan(25);
    expect(interiorHoles).toBe(0);
  });

  it("regression: detects 1px animated edits on 32x32 sprites without stale column-stride hull cache", () => {
    const anim32 = JSON.stringify({
      version: 1,
      canvas: { size: [32, 32], frames: 2, fps: 8 },
      nodes: {
        base: { type: "draw.rect", x: 10, y: 10, w: 12, h: 12, color: "#5fcde4" },
        // x=13, y=13 の 1px だけフレーム 1 で赤く変化（旧 stride=64 は列 0 と 16 しか読まず見逃していた）
        dot: { type: "draw.rect", x: 13, y: 13, w: 1, h: 1, color: "#ff0000" },
        front: {
          type: "composite.layers",
          layers: ["base", { in: "dot", visible: "eq(frame, 1)" }],
        },
        side: { type: "draw.rect", x: 12, y: 10, w: 8, h: 12, color: "#3a4466" },
        rig: { type: "draw.proxyRig", front: "front", side: "side", yaw: 15 },
        out: { type: "output.sheet", in: "rig" },
      },
    });
    const compiled = compileGraphText(anim32);
    expect(compiled.issues).toEqual([]);
    const res = renderGraph(compiled.graph!);
    let hasRedF0 = false;
    let hasRedF1 = false;
    for (let i = 0; i < 32 * 32; i++) {
      const p4 = i * 4;
      if (res.frames[0]!.rgba[p4] === 255 && res.frames[0]!.rgba[p4 + 1] === 0 && res.frames[0]!.rgba[p4 + 3] === 255) hasRedF0 = true;
      if (res.frames[1]!.rgba[p4] === 255 && res.frames[1]!.rgba[p4 + 1] === 0 && res.frames[1]!.rgba[p4 + 3] === 255) hasRedF1 = true;
    }
    expect(hasRedF0).toBe(false);
    expect(hasRedF1).toBe(true);
  });

  it("caches proxy hull across animated turnaround frames deterministically", () => {
    const g = makeRigGraph("round(t * 270)");
    const c = compileGraphText(g);
    expect(c.issues).toEqual([]);
    const r1 = renderGraph(c.graph!);
    const r2 = renderGraph(c.graph!);
    expect(r1.frames.length).toBe(4);
    for (let f = 0; f < 4; f++) {
      expect(r1.frames[f]!.rgba).toEqual(r2.frames[f]!.rgba);
    }
  });
});
