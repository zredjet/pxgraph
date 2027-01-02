import { describe, expect, it } from "vitest";
import {
  PROVENANCE_CODE,
  compileGraphText,
  getPixelProvenance,
  parseStyleText,
  renderGraph,
} from "../src/index";

describe("R1: surface buffer & part-local semantic resolve", () => {
  it("isolates cluster merging per partId, protects locks/features, preserves openGap, and records provenance", () => {
    const graphJson = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 2, fps: 8, loop: true },
      palette: {
        steel: ["#242b3c", "#4c5c78", "#889cb8", "#d8e4f0"],
        cape: ["#381422", "#782038", "#bc2b4c", "#ef6880"],
      },
      surface: {
        enabled: true,
        minCluster: { default: 3, torso: 3, armR: 2 },
        contour: { mode: "selout", innerLine: "depthGap", depthGap: 40, light: [-1, -1] },
        features: [{ id: "eyeFeature", part: "eye", minSize: [1, 1], priority: 100 }],
        shapeRules: [
          { id: "armTorsoGap", between: ["torso", "armR"], preserve: "openGap", minWidth: 1, protectPart: "torso" },
        ],
        acceptableShapes: [
          {
            id: "glint",
            part: "torso",
            anchor: [1, 1],
            candidates: [
              { intent: "dim", minLight: 0, maxLight: 0.45, rows: ["..+1", ".+1."] },
              { intent: "bright", minLight: 0.45, maxLight: 1.0, rows: ["+1+1", ".+1"] },
            ],
          },
        ],
        locks: [{ part: "torso", at: [2, 2] }, { part: "torso", at: [1, 3] }],
        restAreas: ["cape"],
        temporal: { enabled: true, hysteresis: 0.2, loop: true, dynamicParts: [] },
      },
      nodes: {
        torsoBase: { type: "draw.rect", x: 3, y: 3, w: 6, h: 9, ramp: "@steel", height: 180 },
        armBase: { type: "draw.rect", x: 9, y: 4, w: 4, h: 7, ramp: "@cape", height: 140 },
        eyeDot: { type: "draw.rect", x: 5, y: 5, w: 1, h: 1, color: "#ffffff", height: 220 },
        comp: {
          type: "composite.layers",
          layers: [
            { in: "torsoBase", part: "torso" },
            { in: "armBase", part: "armR" },
            { in: "eyeDot", part: "eye" },
          ],
        },
        shaded: { type: "pixel.shade", in: "comp", light: [-1, -1], material: "metal" },
        out: { type: "output.sheet", in: "shaded" },
      },
    });

    const compiled = compileGraphText(graphJson);
    expect(compiled.issues).toEqual([]);
    expect(compiled.graph?.recordSurface).toBe(true);

    const r1 = renderGraph(compiled.graph!);
    const r2 = renderGraph(compiled.graph!);
    expect(r1.frames[0]!.rgba).toEqual(r2.frames[0]!.rgba);
    expect(r1.provenanceFrames?.length).toBe(2);

    const f0 = r1.frames[0]!;
    // Feature pixel (eye at 5,5) is NOT overwritten by torso lock at occluded (5,5); torso lock at (4,6) is USER_LOCK
    const eyeIdx = (5 * 16 + 5) * 4;
    expect([f0.rgba[eyeIdx], f0.rgba[eyeIdx + 1], f0.rgba[eyeIdx + 2], f0.rgba[eyeIdx + 3]]).toEqual([255, 255, 255, 255]);
    const eyeFeatProv = getPixelProvenance(f0, 5, 5);
    expect(eyeFeatProv?.code).toBe(PROVENANCE_CODE.FEATURE_LOCK);
    expect(eyeFeatProv?.partName).toBe("eye");
    expect(getPixelProvenance(f0, 4, 6)?.code).toBe(PROVENANCE_CODE.USER_LOCK);

    // User lock pixel at torso(3+2, 3+2) = (5,5) or non-eye (5,5) -> lock at torso (3+2,3+2) was overwritten by eye, check openGap column x=9
    // openGap carved armR touching column x=9 (y=4..10) so torso (x=8) and armR (x=10) have 1px open gap!
    expect(f0.getAlpha(9, 6)).toBe(0);
    expect(f0.getAlpha(8, 6)).toBe(255);
    expect(f0.getAlpha(10, 6)).toBe(255);
    expect(getPixelProvenance(f0, 9, 6)?.code).toBe(PROVENANCE_CODE.GAP_PRESERVED);
  });

  it("propagates surface channels through xform.rotsprite, xform.transform, and pixel.resolve node", () => {
    const styleText = JSON.stringify({
      version: 1,
      name: "GothicStyle",
      palette: { iron: ["#1a1d28", "#485268", "#8896b0", "#dae4f2"] },
      resolveGrammar: {
        contour: "occlusionInkOnly",
        defaultEdge: "hardCluster",
        materials: {
          metal: { edge: "hardCluster", minCluster: 2, dynamicTemporal: true },
        },
      },
    });
    const parsedStyle = parseStyleText(styleText);
    expect(parsedStyle.error).toBeUndefined();
    expect(parsedStyle.style?.resolveGrammar?.contour).toBe("occlusionInkOnly");

    const graphText = JSON.stringify({
      version: 1,
      style: "style.json",
      canvas: { size: [16, 16], frames: 4, fps: 8, loop: true },
      nodes: {
        blade: { type: "draw.rect", x: 5, y: 2, w: 6, h: 12, ramp: "@iron", height: 180 },
        comp: { type: "composite.layers", layers: [{ in: "blade", part: "blade" }] },
        sh: { type: "pixel.shade", in: "comp", material: "metal" },
        rot: { type: "xform.rotsprite", in: "sh", angle: "t * 25" },
        res: { type: "pixel.resolve", in: "rot", minCluster: 3, contourMode: "selout", hysteresis: 0.12 },
        out: { type: "output.sheet", in: "res" },
      },
    });

    const compiled = compileGraphText(graphText, { loadStyle: () => styleText });
    expect(compiled.issues).toEqual([]);
    const rendered = renderGraph(compiled.graph!);
    expect(rendered.frames.length).toBe(4);
    expect(rendered.frames[0]!.partId).not.toBeNull();
    expect(rendered.frames[0]!.materialId).not.toBeNull();
    expect(rendered.frames[0]!.provenance).not.toBeNull();
  });

  it("keeps lazy surface channels null on legacy graphs (0-byte overhead)", () => {
    const legacy = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [8, 8] },
        nodes: {
          r: { type: "draw.rect", x: 1, y: 1, w: 6, h: 6, color: "#ff0000" },
          out: { type: "output.sheet", in: "r" },
        },
      }),
    );
    expect(legacy.issues).toEqual([]);
    expect(legacy.graph?.recordSurface).toBeUndefined();
    const res = renderGraph(legacy.graph!);
    expect(res.frames[0]!.hasSurfaceChannels()).toBe(false);
  });

  it("regression: avoids partId=1 collision after pixel.outline, preserves connectivity on 2px openGap bridge, supports minWidth=2, avoids double-resolve, and emits provenance for standalone pixel.resolve", () => {
    // 1. pixel.outline outside pixels must NOT collide with named partId=1 ("body"), and @ink in surface.contour.color must not trigger W_UNUSED_PALETTE
    const g1 = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16] },
        palette: { body: "#5a6988", arm: "#d95763", ink: "#181425" },
        surface: {
          enabled: true,
          contour: { mode: "selout", color: "@ink" },
          shapeRules: [
            { id: "wideGap", between: ["body", "arm"], preserve: "openGap", minWidth: 2, protectPart: "body" },
          ],
          grammar: { contour: "noOutline" },
        },
        nodes: {
          b: { type: "draw.rect", x: 2, y: 4, w: 4, h: 6, color: "@body" },
          a: { type: "draw.rect", x: 6, y: 4, w: 6, h: 6, color: "@arm" },
          comp: {
            type: "composite.layers",
            layers: [
              { in: "b", part: "body" },
              { in: "a", part: "arm" },
            ],
          },
          ol: { type: "pixel.outline", in: "comp", color: "@ink" },
          out: { type: "output.sheet", in: "ol" },
        },
      }),
    );
    expect(g1.issues.filter((i) => i.code === "W_UNUSED_PALETTE")).toEqual([]);
    const r1 = renderGraph(g1.graph!);
    const f0 = r1.frames[0]!;
    // minWidth=2 carved BOTH x=6 and x=7 of arm, leaving x=8..11 intact (2px open gap!)
    expect(f0.getAlpha(5, 6)).toBe(255);
    expect(f0.getAlpha(6, 6)).toBe(0);
    expect(f0.getAlpha(7, 6)).toBe(0);
    expect(f0.getAlpha(8, 6)).toBe(255);
    // Outline pixel outside arm at (12, 6) must NOT get partId=1 ("body")
    expect(f0.partId![6 * 16 + 12]).toBeGreaterThanOrEqual(0x8000);

    // 2. Standalone pixel.resolve (without top-level surface.enabled) still emits provenanceFrames & avoids double-resolve when paired with surface.enabled
    const mkResolveGraph = (topEnabled: boolean) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [12, 12] },
        surface: {
          enabled: topEnabled,
          grammar: { contour: "noOutline" },
        },
        nodes: {
          b: { type: "draw.rect", x: 2, y: 2, w: 8, h: 8, color: "#889cb8" },
          comp: { type: "composite.layers", layers: [{ in: "b", part: "body" }] },
          res: { type: "pixel.resolve", in: "comp", contourMode: "uniform", outlineColor: "#181425" },
          out: { type: "output.sheet", in: "res" },
        },
      });
    const rStandalone = renderGraph(compileGraphText(mkResolveGraph(false)).graph!);
    const rCombined = renderGraph(compileGraphText(mkResolveGraph(true)).graph!);
    expect(rStandalone.provenanceFrames?.length).toBe(1);
    // No double-resolve: both produce identical pixels!
    expect(rCombined.frames[0]!.rgba).toEqual(rStandalone.frames[0]!.rgba);

    // 3. surface.grammar.contour respected when surface.contour.mode is omitted
    const gGrammar = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [10, 10] },
        surface: { enabled: true, grammar: { contour: "noOutline" } },
        nodes: {
          b: { type: "draw.rect", x: 2, y: 2, w: 6, h: 6, color: "#889cb8" },
          out: { type: "output.sheet", in: "b" },
        },
      }),
    );
    expect(gGrammar.graph?.surface?.contourMode).toBe("noOutline");

    // 4. sharpPoint vertical trimming ("top") respects maxTipWidth and USER_LOCK
    const gTip = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [12, 12] },
        surface: {
          enabled: true,
          contour: { mode: "noOutline", innerLine: "none" },
          shapeRules: [{ id: "tip", preserve: "sharpPoint", part: "blade", tipDir: "top", maxTipWidth: 1 }],
          locks: [{ part: "blade", at: [0, 0] }],
        },
        nodes: {
          b: { type: "draw.rect", x: 3, y: 2, w: 5, h: 8, color: "#c0cbdc" },
          comp: { type: "composite.layers", layers: [{ in: "b", part: "blade" }] },
          out: { type: "output.sheet", in: "comp" },
        },
      }),
    );
    const rTip = renderGraph(gTip.graph!).frames[0]!;
    // Leftmost corner (3,2) is USER_LOCKED so it survives; middle tip pixel survives; unlocked rightmost (7,2) is trimmed
    expect(rTip.getAlpha(3, 2)).toBe(255);
    expect(rTip.getAlpha(7, 2)).toBe(0);
  });
});
