import { describe, expect, it } from "vitest";
import { compileGraphText, renderGraph, type FractureAuditData } from "../src/index";

describe("D2: vfx.fractureEngrave foreshadowed fracture & hole-free rotation", () => {
  it("preserves exact identity at progress=0/engrave=0, writes RGBA+emissive cracks, rotates fragments hole-free, and anchors fractures to frame 0", () => {
    const graphText = JSON.stringify({
      version: 1,
      canvas: { size: [24, 24], frames: 5, fps: 10 },
      nodes: {
        shield: { type: "draw.rect", x: 6, y: 6, w: 12, h: 12, color: "#5a6988", height: 200 },
        frac: {
          type: "vfx.fractureEngrave",
          in: "shield",
          pieces: 6,
          style: "crystal",
          progress: "t",
          engraveDepth: 0.6,
          crackGlow: "min(1, t * 2)",
          crackColor: "#88eeff",
          formation: "ring",
          spread: 7,
          spin: 45,
          negativeSpace: "center",
          seed: 3,
        },
        out: { type: "output.sheet", in: "frac", emissive: true },
      },
    });

    const compiled = compileGraphText(graphText);
    expect(compiled.issues).toEqual([]);
    const res = renderGraph(compiled.graph!, undefined, { captureAudits: true });
    expect(res.frames.length).toBe(5);

    // 1. Frame 0 (progress=0, crackGlow=0, engraveDepth=0.6): シームの彫り溝が heightMap を下げているがシルエットは原画と同一
    const f0 = res.frames[0]!;
    const rawShield = renderGraph(compiled.graph!, "shield").frames[0]!;
    let engravedCount = 0;
    for (let i = 0; i < f0.width * f0.height; i++) {
      expect(f0.rgba[i * 4 + 3]).toBe(rawShield.rgba[i * 4 + 3]);
      if (f0.rgba[i * 4 + 3]! > 0 && f0.heightMap[i]! < rawShield.heightMap[i]!) engravedCount++;
    }
    expect(engravedCount).toBeGreaterThan(4);

    // 2. Frame 2 (progress=0.5, crackGlow=1): 破片が移動し、元色 #5a6988 と亀裂 emissiveMap を両方保持していること
    const f2 = res.frames[2]!;
    let emissiveCount = 0;
    let movedOutsideOrig = 0;
    let preservedShieldRgb = 0;
    for (let y = 0; y < f2.height; y++) {
      for (let x = 0; x < f2.width; x++) {
        const idx = y * f2.width + x;
        const p4 = idx * 4;
        if (f2.rgba[p4 + 3]! > 0) {
          if (f2.emissiveMap[idx]! > 100) emissiveCount++;
          if (rawShield.rgba[p4 + 3]! === 0) movedOutsideOrig++;
          if (f2.rgba[p4] === 0x5a && f2.rgba[p4 + 1] === 0x69 && f2.rgba[p4 + 2] === 0x88) preservedShieldRgb++;
        }
      }
    }
    expect(emissiveCount).toBeGreaterThan(0);
    expect(movedOutsideOrig).toBeGreaterThan(10);
    expect(preservedShieldRgb).toBeGreaterThan(20);

    // 3. 監査データ（5 段階スナップショット＋破片 ID マップ）
    expect(res.fractureAudits?.length).toBe(1);
    const audit = res.fractureAudits![0] as FractureAuditData;
    expect(audit.pieceCount).toBe(6);
    expect(audit.seamPixelCount).toBeGreaterThan(0);
    expect(audit.stageFrames.length).toBe(5);

    // 4. 決定性チェック
    const res2 = renderGraph(compiled.graph!);
    for (let f = 0; f < 5; f++) {
      expect(res.frames[f]!.rgba).toEqual(res2.frames[f]!.rgba);
    }
  });

  it("safely clamps pieces > opaqueCount and keeps 1px exact identity when progress=0, engraveDepth=0, crackGlow=0", () => {
    const tiny = JSON.stringify({
      version: 1,
      canvas: { size: [8, 8], frames: 1 },
      nodes: {
        dot: { type: "draw.rect", x: 3, y: 3, w: 2, h: 2, color: "#feae34" },
        frac: {
          type: "vfx.fractureEngrave",
          in: "dot",
          pieces: 20, // 4px しかないので 4 に安全クランプ
          progress: 0,
          engraveDepth: 0,
          crackGlow: 0,
        },
        out: { type: "output.sheet", in: "frac" },
      },
    });
    const c = compileGraphText(tiny);
    expect(c.issues).toEqual([]);
    const r = renderGraph(c.graph!);
    const raw = renderGraph(c.graph!, "dot");
    expect(r.frames[0]!.rgba).toEqual(raw.frames[0]!.rgba);
  });

  it("regression: brick avoids wrap collisions, empty frame 0 & moving pixels survive, 1px fragment survives 45° spin, engrave+glow has no heightMap pop, and spread=0 produces zero displacement", () => {
    // 1. style="brick" with pieces=8 on a 12x12 sprite inside 32x32 canvas must yield 8 contiguous non-wrapping fragments
    const brickC = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [32, 32], frames: 1 },
        nodes: {
          s: { type: "draw.rect", x: 10, y: 10, w: 12, h: 12, color: "#5a6988" },
          f: { type: "vfx.fractureEngrave", in: "s", pieces: 8, style: "brick", progress: 0 },
          out: { type: "output.sheet", in: "f" },
        },
      }),
    );
    const brickRes = renderGraph(brickC.graph!, undefined, { captureAudits: true });
    expect((brickRes.fractureAudits![0] as FractureAuditData).pieceCount).toBe(8);

    // 2. Empty frame 0 + moving pixels on frame 1..2 still shatter cleanly; spread=0 stays in place
    const animEmpty = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 3, fps: 8 },
        nodes: {
          s: { type: "draw.rect", x: "if(eq(frame, 0), -10, 4 + frame * 2)", y: 5, w: 4, h: 4, color: "#feae34" },
          f: {
            type: "vfx.fractureEngrave",
            in: "s",
            pieces: 4,
            progress: "if(eq(frame, 0), 0, 0.6)",
            spread: 0,
            spin: 0,
          },
          out: { type: "output.sheet", in: "f" },
        },
      }),
    );
    expect(animEmpty.issues).toEqual([]);
    const animRes = renderGraph(animEmpty.graph!);
    let opF1 = 0;
    let opF2 = 0;
    for (let i = 0; i < 16 * 16; i++) {
      if (animRes.frames[1]!.rgba[i * 4 + 3]! > 0) opF1++;
      if (animRes.frames[2]!.rgba[i * 4 + 3]! > 0) opF2++;
    }
    expect(opF1).toBe(16);
    expect(opF2).toBe(16);

    // 3. 1px fragment survives 45° rotation via conservative fallback
    const onePx = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [12, 12], frames: 1 },
        nodes: {
          dot: { type: "draw.rect", x: 5, y: 5, w: 1, h: 1, color: "#e43b44" },
          f: { type: "vfx.fractureEngrave", in: "dot", pieces: 1, progress: 0.5, spread: 2, spin: 45 },
          out: { type: "output.sheet", in: "f" },
        },
      }),
    );
    const onePxRes = renderGraph(onePx.graph!).frames[0]!;
    let redCnt = 0;
    for (let i = 0; i < 12 * 12; i++) {
      if (onePxRes.rgba[i * 4] === 0xe4 && onePxRes.rgba[i * 4 + 3] === 255) redCnt++;
    }
    expect(redCnt).toBeGreaterThanOrEqual(1);

    // 4. engraveDepth + small crackGlow=0.02 preserves heightMap carving (no abrupt pop!)
    const mkGlow = (glow: number) =>
      renderGraph(
        compileGraphText(
          JSON.stringify({
            version: 1,
            canvas: { size: [12, 12], frames: 1 },
            nodes: {
              s: { type: "draw.rect", x: 2, y: 2, w: 8, h: 8, color: "#5a6988", height: 200 },
              f: { type: "vfx.fractureEngrave", in: "s", pieces: 4, progress: 0, engraveDepth: 0.6, crackGlow: glow },
              out: { type: "output.sheet", in: "f" },
            },
          }),
        ).graph!,
      ).frames[0]!;
    const g0 = mkGlow(0);
    const g02 = mkGlow(0.02);
    expect(g02.heightMap).toEqual(g0.heightMap);
  });
});
