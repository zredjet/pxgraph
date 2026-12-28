import { describe, expect, it } from "vitest";
import {
  cleanGraphCst,
  collectMutableParams,
  collectMutableParamsFromCompiled,
  compileGraphText,
  extractPartCst,
  insertNodeOnEdge,
  lintGraphText,
  mutateParamOverrides,
  partPlan,
  removeGroup,
  removeNode,
  removeVariant,
  renameNode,
  renderFrameAllNodes,
  renderGraph,
  replaceNodeType,
  setCanvasField,
  setFrameDurations,
  setGroup,
  setNodeDisabled,
  setVariant,
  suggestPartClusters,
} from "../src/index";

describe("Phase 34 Core: frameDurations, disabled bypass, groups, lint, evolve, and CST edit ops", () => {
  it("validates and compiles canvas.frameDurations and clip frameDurations", () => {
    const valid = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 3, fps: 8, frameDurations: [100, 250, 80], loop: true },
      clips: {
        idle: { frames: 2, fps: 6, frameDurations: [300, 150] },
        walk: { frames: 4, fps: 10 },
      },
      palette: { ink: "#181425", blue: ["#224488", "#66aaff"] },
      nodes: {
        box: { type: "draw.rect", x: 4, y: 4, w: 8, h: 8, ramp: "@blue" },
        out: { type: "output.sheet", in: "box" },
      },
    });

    const base = compileGraphText(valid);
    expect(base.graph).toBeDefined();
    expect(base.graph!.canvas.frameDurations).toEqual([100, 250, 80]);

    const idle = compileGraphText(valid, { clip: "idle" });
    expect(idle.graph).toBeDefined();
    expect(idle.graph!.canvas.frameDurations).toEqual([300, 150]);

    // walk changes frame count to 4 without clip frameDurations -> drops mismatched parent frameDurations cleanly
    const walk = compileGraphText(valid, { clip: "walk" });
    expect(walk.graph).toBeDefined();
    expect(walk.graph!.canvas.frameDurations).toBeUndefined();

    // Invalid length fails E_CANVAS
    const badLen = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 3, frameDurations: [100, 200] },
      nodes: {
        box: { type: "draw.rect", x: 4, y: 4, w: 8, h: 8, color: "#ff0000" },
        out: { type: "output.sheet", in: "box" },
      },
    });
    const badRes = compileGraphText(badLen);
    expect(badRes.graph).toBeUndefined();
    expect(badRes.issues.some((i) => i.code === "E_CANVAS" && i.path === "canvas.frameDurations")).toBe(true);
  });

  it("bypasses disabled nodes non-destructively (filter passthrough, source transparent, part disabled, output rejected)", () => {
    const baseText = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 8 },
      palette: { ink: "#181425", gem: ["#3344aa", "#6688dd", "#aaccff"] },
      nodes: {
        body: { type: "draw.rect", x: 5, y: 5, w: 6, h: 6, ramp: "@gem" },
        lined: { type: "pixel.outline", in: "body", color: "@ink" },
        out: { type: "output.sheet", in: "lined" },
      },
    });

    const active = renderGraph(compileGraphText(baseText).graph!);
    const bypassedText = setNodeDisabled(baseText, "lined", true);
    const bypassed = renderGraph(compileGraphText(bypassedText).graph!);
    const bodyOnly = renderGraph(compileGraphText(baseText).graph!, "body");

    // Disabled pixel.outline passes through `body` byte-identically
    expect(Buffer.from(bypassed.frames[0]!.rgba).equals(Buffer.from(bodyOnly.frames[0]!.rgba))).toBe(true);
    expect(Buffer.from(bypassed.frames[0]!.rgba).equals(Buffer.from(active.frames[0]!.rgba))).toBe(false);

    // Disabled source node yields transparent buffer
    const srcBypassed = renderGraph(compileGraphText(setNodeDisabled(baseText, "body", true)).graph!, "body");
    expect(srcBypassed.frames[0]!.rgba.every((b) => b === 0)).toBe(true);

    // Output node cannot be disabled
    expect(() => setNodeDisabled(baseText, "out", true)).toThrow(/出力ノード/);
    const badOut = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16] },
      nodes: {
        body: { type: "draw.rect", x: 4, y: 4, w: 6, h: 6, color: "#ff0000" },
        out: { type: "output.sheet", in: "body", disabled: true },
      },
    });
    expect(compileGraphText(badOut).issues.some((i) => i.code === "E_OUTPUT")).toBe(true);
  });

  it("compiles groups, emits W_GROUP_NODE on stale refs, and supports setGroup/removeGroup CST ops", () => {
    const text = JSON.stringify(
      {
        version: 1,
        canvas: { size: [16, 16] },
        nodes: {
          body: { type: "draw.rect", x: 4, y: 4, w: 8, h: 8, color: "#4488cc" },
          out: { type: "output.sheet", in: "body" },
        },
      },
      null,
      2,
    );
    const withGroup = setGroup(text, "mainBody", { label: "本体", color: "#5fcde4", nodes: ["body", "ghost"], collapsed: true });
    const compiled = compileGraphText(withGroup);
    expect(compiled.graph).toBeDefined();
    expect(compiled.graph!.groups?.get("mainBody")?.label).toBe("本体");
    expect(compiled.graph!.groups?.get("mainBody")?.collapsed).toBe(true);
    expect(compiled.issues.some((i) => i.code === "W_GROUP_NODE")).toBe(true);

    const removed = removeGroup(withGroup, "mainBody");
    expect(removed).not.toContain('"groups"');
    expect(compileGraphText(removed).graph?.groups).toBeUndefined();
  });

  it("lints loop non-periodicity, hardcoded colors, disabled nodes, and suggests extractable part clusters", () => {
    const graphObj = {
      version: 1,
      canvas: { size: [16, 16], frames: 4, fps: 8, loop: true },
      params: { size: 6 },
      variants: { emptyVar: {} },
      nodes: {
        a: { type: "draw.rect", x: "2 + t * 4", y: 2, w: "$size", h: 6, color: "#aa3344" },
        b: { type: "draw.rect", x: 4, y: 4, w: 4, h: 4, color: "#33aa55" },
        c: { type: "draw.rect", x: 6, y: 6, w: 3, h: 3, color: "#3355cc", disabled: true },
        mix: { type: "composite.layers", layers: ["a", "b", "c"] },
        out: { type: "output.sheet", in: "mix" },
      },
    };
    const report = lintGraphText(JSON.stringify(graphObj));
    const codes = new Set(report.issues.map((i) => i.code));
    expect(codes.has("L_PARAM_NO_RANGE")).toBe(true);
    expect(codes.has("L_LOOP_NON_PERIODIC")).toBe(true);
    expect(codes.has("L_HARDCODED_COLORS")).toBe(true);
    expect(codes.has("L_DISABLED_NODE")).toBe(true);
    expect(codes.has("L_EMPTY_VARIANT")).toBe(true);

    // Suggest part clusters on larger graph (single-output 3+ node branch)
    const nodes: Record<string, Record<string, unknown>> = {
      base: { type: "draw.rect", x: 2, y: 2, w: 12, h: 12, color: "#334455" },
      s1: { type: "draw.rect", x: 4, y: 4, w: 6, h: 6, color: "#884422" },
      s2: { type: "pixel.outline", in: "s1", color: "#111111" },
      s3: { type: "xform.transform", in: "s2", dx: 1, dy: 0 },
      mix: { type: "composite.layers", layers: ["base", "s3"] },
      out: { type: "output.sheet", in: "mix" },
    };
    const clusters = suggestPartClusters(nodes as never, {});
    expect(clusters.length).toBeGreaterThan(0);
    expect(clusters[0]!.out).toBe("s3");
    expect(clusters[0]!.nodes).toEqual(["s1", "s2", "s3"]);
  });

  it("supports CST insertNodeOnEdge, replaceNodeType, setFrameDurations, setVariant, cleanGraphCst, and extractPartCst", () => {
    const src = JSON.stringify(
      {
        version: 1,
        canvas: { size: [16, 16], frames: 2, fps: 8 },
        palette: { ink: "#181425", main: ["#334466", "#88aacc"], unusedCol: "#ff00ff" },
        params: { w: { type: "int", value: 8, min: 4, max: 12 }, unusedP: 3 },
        groups: { g1: { label: "胴体", nodes: ["body", "shaded", "orphan"] } },
        nodes: {
          dead: { type: "draw.rect", x: 0, y: 0, w: 2, h: 2, color: "#ff0000" },
          body: { type: "draw.rect", x: 4, y: 4, w: "$w", h: 8, ramp: "@main" },
          shaded: { type: "pixel.shade", in: "body" },
          lined: { type: "pixel.outline", in: "shaded", color: "@ink" },
          mix: { type: "composite.layers", layers: ["lined"] },
          out: { type: "output.sheet", in: "mix" },
        },
        layout: { dead: [0, 0], body: [10, 10], stale: [99, 99] },
      },
      null,
      2,
    );

    // 1. cleanGraphCst removes dead node, unused param/palette, stale layout & group refs
    const cleaned = cleanGraphCst(src, {
      removeNodes: ["dead"],
      removeParams: ["unusedP"],
      removePalette: ["unusedCol"],
      pruneLayout: true,
      pruneGroups: true,
    });
    expect(cleaned.removedNodes).toEqual(["dead"]);
    expect(cleaned.removedParams).toEqual(["unusedP"]);
    expect(cleaned.removedPalette).toEqual(["unusedCol"]);
    expect(cleaned.removedLayout).toEqual(["stale"]);
    expect(cleaned.prunedGroups).toEqual(["g1"]);
    expect(compileGraphText(cleaned.text).graph).toBeDefined();

    // 2. insertNodeOnEdge on named port AND on composite.layers
    const ins1 = insertNodeOnEdge(cleaned.text, "body", "shaded", "in", "xform.transform");
    expect(compileGraphText(ins1.text).graph).toBeDefined();
    const ins2 = insertNodeOnEdge(ins1.text, "lined", "mix", "layers", "xform.mirror", 0);
    expect(compileGraphText(ins2.text).graph).toBeDefined();

    // 3. replaceNodeType preserves connections and compiles cleanly
    const replaced = replaceNodeType(ins2.text, ins1.id, "xform.mirror");
    expect(compileGraphText(replaced).graph).toBeDefined();

    // 4. setFrameDurations + setVariant / removeVariant
    const withDurs = setFrameDurations(replaced, [120, 240]);
    expect(compileGraphText(withDurs).graph!.canvas.frameDurations).toEqual([120, 240]);
    const withVar = setVariant(withDurs, "wide", { w: 12 });
    expect(compileGraphText(withVar, { variant: "wide" }).graph).toBeDefined();
    expect(removeVariant(withVar, "wide")).not.toContain('"variants"');

    // 5. partPlan + extractPartCst preserves exact rendered pixels!
    const beforeRender = renderGraph(compileGraphText(cleaned.text).graph!);
    const plan = partPlan(cleaned.text, ["body", "shaded", "lined"]);
    expect(plan.out).toBe("lined");
    expect(plan.inputs).toEqual([]);
    const extracted = extractPartCst(cleaned.text, ["body", "shaded", "lined"], "heroBody", "胴体部品");
    const afterCompiled = compileGraphText(extracted.text);
    expect(afterCompiled.graph).toBeDefined();
    const afterRender = renderGraph(afterCompiled.graph!);
    expect(Buffer.from(afterRender.frames[0]!.rgba).equals(Buffer.from(beforeRender.frames[0]!.rgba))).toBe(true);
  });

  it("deterministically mutates params with collectMutableParams + mutateParamOverrides", () => {
    const root = {
      params: {
        len: { type: "int", value: 8, min: 4, max: 14 },
        tint: { type: "color", value: "#4488dd" },
      },
    };
    const specs = collectMutableParams(root);
    expect(specs.length).toBe(2);
    const a1 = mutateParamOverrides(specs, 42, 1, 0.35);
    const a2 = mutateParamOverrides(specs, 42, 1, 0.35);
    const b1 = mutateParamOverrides(specs, 42, 2, 0.35);
    expect(a1).toEqual(a2);
    expect(a1).not.toEqual(b1);
    expect(typeof a1.len).toBe("number");
    expect((a1.len as number) >= 4 && (a1.len as number) <= 14).toBe(true);
    expect(typeof a1.tint).toBe("string");
    expect((a1.tint as string).startsWith("#")).toBe(true);
  });

  it("matches renderGraph and renderFrameAllNodes on disabled nodes, multi-input parts, source-first parts, and mask-only nodes", () => {
    // 1. renderFrameAllNodes parity on disabled filter (temporal & non-temporal)
    const animText = JSON.stringify({
      version: 1,
      canvas: { size: [12, 12], frames: 2, fps: 8, loop: true },
      nodes: {
        body: { type: "draw.rect", x: "2 + frame", y: 2, w: 6, h: 6, color: "#cc3344" },
        lined: { type: "pixel.outline", in: "body", color: "#111111", disabled: true },
        out: { type: "output.sheet", in: "lined" },
      },
    });
    const animGraph = compileGraphText(animText).graph!;
    const full = renderGraph(animGraph);
    const all0 = renderFrameAllNodes(animGraph, 0);
    expect(Buffer.from(all0.get("lined")!.rgba).equals(Buffer.from(full.frames[0]!.rgba))).toBe(true);
    expect(Buffer.from(all0.get("out")!.rgba).equals(Buffer.from(full.frames[0]!.rgba))).toBe(true);

    // 2. Disabled multi-input part bypasses declared first input `a` (red), NOT internal first layer `b` (green)
    const multiPartText = JSON.stringify({
      version: 1,
      canvas: { size: [8, 8], frames: 1 },
      parts: {
        combo: {
          inputs: ["a", "b"],
          nodes: {
            mix: { type: "composite.layers", layers: ["b", "a"] },
          },
          out: "mix",
        },
        withShadow: {
          inputs: ["src"],
          nodes: {
            shadow: { type: "draw.rect", x: 0, y: 0, w: 8, h: 8, color: "#0000ff" },
            mix: { type: "composite.layers", layers: ["shadow", "src"] },
          },
          out: "mix",
        },
      },
      nodes: {
        red: { type: "draw.rect", x: 0, y: 0, w: 8, h: 8, color: "#ff0000" },
        green: { type: "draw.rect", x: 0, y: 0, w: 8, h: 8, color: "#00ff00" },
        p1: { type: "part.combo", a: "red", b: "green", disabled: true },
        p2: { type: "part.withShadow", src: "red", disabled: true },
        out: { type: "output.sheet", in: "p1" },
      },
    });
    const mpGraph = compileGraphText(multiPartText).graph!;
    const p1Res = renderGraph(mpGraph, "p1");
    expect([...p1Res.frames[0]!.rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
    const p2Res = renderGraph(mpGraph, "p2");
    expect([...p2Res.frames[0]!.rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);

    // 3. Disabled mask-only generator (vfx.liquid) goes transparent instead of leaking mask
    const liquidText = JSON.stringify({
      version: 1,
      canvas: { size: [8, 8], frames: 1 },
      nodes: {
        msk: { type: "draw.rect", x: 0, y: 0, w: 8, h: 8, color: "#ff00ff" },
        liq: { type: "vfx.liquid", mask: "msk", color: "#3388ff", disabled: true },
        out: { type: "output.sheet", in: "liq" },
      },
    });
    const liqRes = renderGraph(compileGraphText(liquidText).graph!);
    expect(liqRes.frames[0]!.rgba.every((b) => b === 0)).toBe(true);
  });

  it("enforces CST safety: part wiring on rename/remove/replace, layerIndex check, multi-output insert, part convexity, frameDurations bounds, and extends clip cleanup", () => {
    const baseText = JSON.stringify(
      {
        version: 1,
        canvas: { size: [16, 16], frames: 2, fps: 8, frameDurations: [100, 200] },
        params: { unusedP: 3 },
        clips: { idle: { frames: 2, fps: 8, params: { unusedP: 4 } } },
        parts: {
          combo: {
            inputs: ["a", "b"],
            nodes: { mix: { type: "composite.layers", layers: ["a", "b"] } },
            out: "mix",
          },
        },
        groups: { g: { label: "G", nodes: ["a", "inst"] } },
        slots: { body: { node: "a", z: 0 } },
        hitboxes: { hurt: { kind: "hurtbox", node: "a" } },
        nodes: {
          a: { type: "draw.rect", x: 1, y: 1, w: 6, h: 6, color: "#ff0000" },
          b: { type: "draw.rect", x: 4, y: 4, w: 6, h: 6, color: "#00ff00" },
          inst: { type: "part.combo", a: "a", b: "b" },
          mix: { type: "composite.layers", layers: ["a", "b"] },
          outSheet: { type: "output.sheet", in: "inst" },
          outGif: { type: "output.gif", in: "inst" },
        },
      },
      null,
      2,
    );

    // setCanvasField("frames") drops mismatched frameDurations; setFrameDurations checks length & range
    const resized = setCanvasField(baseText, "frames", 4);
    expect(compileGraphText(resized).graph!.canvas.frameDurations).toBeUndefined();
    expect(() => setFrameDurations(baseText, [100])).toThrow(/長さ/);
    expect(() => setFrameDurations(baseText, [0, 100])).toThrow(/10〜60000/);
    expect(() => setGroup(baseText, "bad", { label: "X", color: "not-a-color", nodes: ["a"] })).toThrow(/#RRGGBB/);

    // insertNodeOnEdge rejects mismatched layerIndex
    expect(() => insertNodeOnEdge(baseText, "a", "mix", "layers", "xform.mirror", 1)).toThrow(/接続されていません/);

    // insertNodeOnEdge supports part.* target and multi-output rewiring
    const insPart = insertNodeOnEdge(baseText, "a", "inst", "a", "xform.mirror");
    expect(compileGraphText(insPart.text).graph).toBeDefined();
    const insOut = insertNodeOnEdge(baseText, "inst", "outSheet", "in", "xform.mirror");
    expect(compileGraphText(insOut.text).graph).toBeDefined();

    // renameNode updates part.* inputs, slots, hitboxes, groups
    const renamed = renameNode(baseText, "a", "aa");
    const renCompiled = compileGraphText(renamed);
    expect(renCompiled.graph).toBeDefined();
    expect(renamed).toContain('"a": "aa"');
    expect(renamed).toContain('"node": "aa"');

    // replaceNodeType from part.* preserves connected inputs, and to composite.layers carries all inputs
    const repToLayers = replaceNodeType(baseText, "inst", "composite.layers");
    expect(compileGraphText(repToLayers).graph).toBeDefined();
    expect(repToLayers).toContain('"layers": ["a", "b"]');

    // removeNode prunes groups unless preserveGroups: true
    const rmDefault = removeNode(baseText, "inst");
    expect(rmDefault).not.toContain('"inst"');
    const rmKeep = removeNode(baseText, "inst", { preserveGroups: true });
    expect(rmKeep).toContain('"inst"');

    // cleanGraphCst prunes clips.*.params too
    const cl = cleanGraphCst(baseText, { removeParams: ["unusedP"] });
    expect(compileGraphText(cl.text).graph).toBeDefined();
    expect(cl.text).not.toContain('"unusedP"');

    // partPlan rejects non-convex selection (single external output `a`, yet `b` outside feeds `c` inside -> cycle!)
    const nonConvexText = JSON.stringify({
      version: 1,
      canvas: { size: [8, 8] },
      nodes: {
        a: { type: "draw.rect", x: 1, y: 1, w: 4, h: 4, color: "#ff0000" },
        b: { type: "xform.mirror", in: "a" },
        c: { type: "pixel.outline", in: "b", color: "#111111" },
        out: { type: "output.sheet", in: "b" },
      },
    });
    expect(() => partPlan(nonConvexText, ["a", "c"])).toThrow(/循環/);

    // extends child changing clips.idle.frames drops parent clips.idle.frameDurations cleanly
    const parentClip = JSON.stringify({
      version: 1,
      canvas: { size: [8, 8], frames: 2, fps: 8 },
      clips: { idle: { frames: 2, fps: 8, frameDurations: [100, 300] } },
      nodes: {
        a: { type: "draw.rect", x: 1, y: 1, w: 4, h: 4, color: "#ff0000" },
        out: { type: "output.sheet", in: "a" },
      },
    });
    const childClip = JSON.stringify({
      version: 1,
      extends: "parent.px.json",
      clips: { idle: { frames: 4 } },
    });
    const childCompiled = compileGraphText(childClip, {
      clip: "idle",
      loadGraph: () => ({ text: parentClip, resolvedPath: "/parent.px.json" }),
    });
    expect(childCompiled.graph).toBeDefined();
    expect(childCompiled.graph!.canvas.frames).toBe(4);
    expect(childCompiled.graph!.canvas.frameDurations).toBeUndefined();
  });

  it("avoids false positives in lintGraphText and clamps int mutations in evolve", () => {
    // Literal text "don't" and node ref "in": "t" must NOT trigger L_LOOP_NON_PERIODIC; null variant must NOT trigger L_EMPTY_VARIANT
    const cleanLoopText = JSON.stringify({
      version: 1,
      canvas: { size: [32, 16], frames: 4, fps: 8, loop: true },
      palette: { ink: "#ffffff" },
      nodes: {
        t: { type: "draw.text", text: "don't", x: 2, y: 2, color: "@ink" },
        k: { type: "xform.mirror", in: "t" },
        out: { type: "output.sheet", in: "k" },
      },
    });
    const cleanLint = lintGraphText(cleanLoopText);
    expect(cleanLint.issues.some((i) => i.code === "L_LOOP_NON_PERIODIC")).toBe(false);

    // Non-periodic `t * TAU` outside sin/cos MUST trigger L_LOOP_NON_PERIODIC
    const badLoopText = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 4, fps: 8, loop: true },
      palette: { ink: "#ffffff" },
      nodes: {
        a: { type: "draw.rect", x: "t * TAU", y: 2, w: 4, h: 4, color: "@ink" },
        out: { type: "output.sheet", in: "a" },
      },
    });
    expect(lintGraphText(badLoopText).issues.some((i) => i.code === "L_LOOP_NON_PERIODIC")).toBe(true);

    // Unranged int=1 mutates by >= 1 and fractional bounds clamp after rounding
    const g = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [8, 8] },
        params: {
          small: { type: "int", value: 1 },
          tight: { type: "int", value: 2, min: 1.4, max: 2.6 },
        },
        nodes: {
          a: { type: "draw.rect", x: "$small", y: "$tight", w: 2, h: 2, color: "#ff0000" },
          out: { type: "output.sheet", in: "a" },
        },
      }),
    ).graph!;
    const specs = collectMutableParamsFromCompiled(g.params);
    let sawSmallChange = false;
    for (let i = 1; i <= 12; i++) {
      const ov = mutateParamOverrides(specs, 99, i, 0.3);
      if (ov.small !== 1) sawSmallChange = true;
      expect((ov.tight as number) >= 2 && (ov.tight as number) <= 2).toBe(true);
    }
    expect(sawSmallChange).toBe(true);
  });
});
