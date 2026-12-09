import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_NODES, compileGraphText, renderFrameAllNodes, renderGraph, scoreRender } from "../src/index";

const ROOT = join(__dirname, "../../..");
const EXAMPLES = join(ROOT, "examples");

function renderText(doc: Record<string, unknown>) {
  const compiled = compileGraphText(JSON.stringify(doc));
  expect(compiled.issues.filter((i) => i.severity === "error")).toEqual([]);
  expect(compiled.graph).not.toBeNull();
  return { graph: compiled.graph!, res: renderGraph(compiled.graph!) };
}

function opaqueBBox(rgba: Uint8Array, w: number, h: number): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = w;
  let maxX = -1;
  let minY = h;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rgba[(y * w + x) * 4 + 3]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { minX, maxX, minY, maxY };
}

describe("Phase 6: Motion, Secondary Sway, Action Juice, Pixel VFX & Hierarchical Rig", () => {
  it("registers all 6 Phase 6 nodes", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(48);
    const types = new Set(ALL_NODES.map((n) => n.type));
    for (const expected of [
      "xform.wave",
      "xform.subpixel",
      "vfx.smear",
      "vfx.afterimage",
      "vfx.flame",
      "vfx.particles",
    ]) {
      expect(types.has(expected)).toBe(true);
    }
  });

  it("accumulates parent-child rig offsets, attaches composite.layers via bone, injects $rig_<bone>_x/y, and validates E_RIG / E_CYCLE", () => {
    const { res } = renderText({
      version: 1,
      canvas: { size: [32, 32], frames: 2, fps: 8, loop: false, tile: false },
      palette: { ink: "#181425", red: "#e43b44", cyan: "#38dcff" },
      rig: {
        root: { offset: ["frame * 4", 0] },
        torso: { parent: "root", offset: [2, 1] },
        head: { parent: "torso", offset: [1, -2] },
      },
      nodes: {
        headDot: { type: "draw.rect", x: 10, y: 10, w: 2, h: 2, color: "@red" },
        marker: {
          type: "draw.rect",
          x: "10 + $rig_head_x",
          y: "14 + $rig_head_y",
          w: 2,
          h: 2,
          color: "@cyan",
        },
        merged: {
          type: "composite.layers",
          layers: [{ in: "headDot", bone: "head" }, "marker"],
        },
        out: { type: "output.sheet", in: "merged" },
      },
    });

    // F0: root=(0,0) -> torso=(2,1) -> head=(3,-1) => headDot at (13,9), marker at (13,13)
    const f0 = res.frames[0]!;
    expect(f0.rgba[(9 * 32 + 13) * 4 + 3]).toBe(255);
    expect(f0.rgba[(13 * 32 + 13) * 4 + 3]).toBe(255);
    expect(f0.rgba[(10 * 32 + 10) * 4 + 3]).toBe(0);

    // F1: root=(4,0) -> torso=(6,1) -> head=(7,-1) => headDot at (17,9), marker at (17,13)
    const f1 = res.frames[1]!;
    expect(f1.rgba[(9 * 32 + 17) * 4 + 3]).toBe(255);
    expect(f1.rgba[(13 * 32 + 17) * 4 + 3]).toBe(255);

    // 未知の親ボーン -> E_RIG
    const badParent = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 8, loop: false, tile: false },
        rig: { head: { parent: "missingRoot", offset: [0, 0] } },
        nodes: {
          a: { type: "draw.rect", x: 4, y: 4, w: 4, h: 4, color: "#ff0000" },
          out: { type: "output.sheet", in: "a" },
        },
      }),
    );
    expect(badParent.issues.some((i) => i.code === "E_RIG")).toBe(true);

    // 未知の bone 名を composite.layers で指定 -> E_RIG
    const badBoneRef = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 8, loop: false, tile: false },
        rig: { root: { offset: [0, 0] } },
        nodes: {
          a: { type: "draw.rect", x: 4, y: 4, w: 4, h: 4, color: "#ff0000" },
          m: { type: "composite.layers", layers: [{ in: "a", bone: "nonexistent" }] },
          out: { type: "output.sheet", in: "m" },
        },
      }),
    );
    expect(badBoneRef.issues.some((i) => i.code === "E_RIG")).toBe(true);

    // 循環ボーン参照 -> E_CYCLE
    const cyclic = compileGraphText(
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 8, loop: false, tile: false },
        rig: {
          a: { parent: "b", offset: [1, 0] },
          b: { parent: "a", offset: [1, 0] },
        },
        nodes: {
          r: { type: "draw.rect", x: 4, y: 4, w: 4, h: 4, color: "#ff0000" },
          out: { type: "output.sheet", in: "r" },
        },
      }),
    );
    expect(cyclic.issues.some((i) => i.code === "E_CYCLE")).toBe(true);
  });

  it("waves smoothly from anchored edge in xform.wave while preserving rampId and heightMap", () => {
    const { res } = renderText({
      version: 1,
      canvas: { size: [32, 32], frames: 4, fps: 8, loop: true, tile: false },
      palette: { cloth: "ramp(#3358b8, 4)" },
      nodes: {
        flag: { type: "draw.rect", x: 6, y: 12, w: 20, h: 8, ramp: "@cloth", profile: "dome", height: 180 },
        waved: {
          type: "xform.wave",
          in: "flag",
          axis: "y",
          amplitude: 2.5,
          wavelength: 14,
          cycles: 1,
          anchor: "left",
          anchorPos: 6,
          falloff: 1.0,
        },
        shaded: { type: "pixel.shade", in: "waved", light: [-1, -1] },
        out: { type: "output.sheet", in: "shaded" },
      },
    });

    // 左端 x=6（固定側）は全フレームで y=12..19 に固定されている
    for (const frame of res.frames) {
      expect(frame.rgba[(12 * 32 + 6) * 4 + 3]).toBe(255);
      expect(frame.rgba[(19 * 32 + 6) * 4 + 3]).toBe(255);
      expect(frame.rgba[(10 * 32 + 6) * 4 + 3]).toBe(0);
    }
    // フレーム間で波形が変化し、pixel.shade がランプ陰影を適用できている（複数色）
    expect(Buffer.compare(Buffer.from(res.frames[0]!.rgba), Buffer.from(res.frames[1]!.rgba))).not.toBe(0);
    expect(res.diagnostics.totalColors).toBeGreaterThanOrEqual(2);
    expect(res.diagnostics.frames[0]!.semiAlpha).toBe(0);
  });

  it("shifts edge tones subtly in xform.subpixel without introducing semi-alpha or off-palette colors", () => {
    const makeDoc = (dy: number) => ({
      version: 1,
      canvas: { size: [20, 20], frames: 1, fps: 8, loop: false, tile: false },
      palette: { body: "ramp(#4287f5, 4)" },
      nodes: {
        ball: { type: "draw.ellipse", x: 4, y: 4, w: 12, h: 12, ramp: "@body", profile: "dome" },
        shaded: { type: "pixel.shade", in: "ball", light: [-1, -1] },
        sub: { type: "xform.subpixel", in: "shaded", dy, threshold: 0.25, shiftSteps: 1 },
        out: { type: "output.sheet", in: "sub" },
      },
    });

    const neutral = renderText(makeDoc(0)).res;
    const shifted = renderText(makeDoc(0.45)).res;
    expect(Buffer.compare(Buffer.from(neutral.frames[0]!.rgba), Buffer.from(shifted.frames[0]!.rgba))).not.toBe(0);
    expect(shifted.diagnostics.frames[0]!.semiAlpha).toBe(0);
    expect(shifted.diagnostics.totalColors).toBeLessThanOrEqual(4);
  });

  it("generates zero-semi-alpha, zero-orphan arc and linear motion smears in vfx.smear", () => {
    const cases: Array<{ from: [number, number]; to: [number, number]; smear: Record<string, unknown> }> = [
      { from: [14, 16], to: [26, 16], smear: { mode: "arc", pivot: [12, 16], angle: -85, steps: 14 } },
      { from: [22, 10], to: [22, 22], smear: { mode: "linear", dir: [-8, 0], steps: 10 } },
    ];
    for (const c of cases) {
      const raw = renderText({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 8, loop: false, tile: false },
        palette: { slash: "ramp(#38dcff, 4)" },
        nodes: {
          blade: { type: "draw.line", from: c.from, to: c.to, width: 2, ramp: "@slash" },
          out: { type: "output.sheet", in: "blade" },
        },
      }).res;
      const { res } = renderText({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 8, loop: false, tile: false },
        palette: { slash: "ramp(#38dcff, 4)" },
        nodes: {
          blade: { type: "draw.line", from: c.from, to: c.to, width: 2, ramp: "@slash" },
          smear: {
            type: "vfx.smear",
            in: "blade",
            ...c.smear,
            ramp: "@slash",
            ditherTail: true,
            keepSource: true,
            cleanOrphans: true,
          },
          out: { type: "output.sheet", in: "smear" },
        },
      });
      expect(res.diagnostics.frames[0]!.semiAlpha).toBe(0);
      expect(res.diagnostics.frames[0]!.orphans).toEqual([]);
      expect(res.diagnostics.frames[0]!.opaque).toBeGreaterThan(raw.diagnostics.frames[0]!.opaque * 2);
    }
  });

  it("samples past frames via inputAtFrame in vfx.afterimage (loop wrap, no-wrap, and renderFrameAllNodes parity)", () => {
    const makeDoc = (loop: boolean, wrapLoop: "true" | "false") => ({
      version: 1,
      canvas: { size: [32, 16], frames: 4, fps: 8, loop, tile: false },
      palette: { hero: "#ff4444", ghost: "ramp(#38dcff, 4)" },
      nodes: {
        dot: { type: "draw.rect", x: "4 + frame * 6", y: 6, w: 4, h: 4, color: "@hero" },
        trailed: {
          type: "vfx.afterimage",
          in: "dot",
          count: 2,
          step: 1,
          ramp: "@ghost",
          mode: "dither",
          wrapLoop,
          cleanOrphans: true,
        },
        out: { type: "output.sheet", in: "trailed" },
      },
    });

    // 非ループ (wrapLoop: "false"): F0 は残像なし（4x4=16px）、F2 は過去2フレーム分の残像付き
    const noWrap = renderText(makeDoc(false, "false"));
    expect(noWrap.res.diagnostics.frames[0]!.opaque).toBe(16);
    expect(noWrap.res.diagnostics.frames[2]!.opaque).toBeGreaterThan(24);
    expect(noWrap.res.diagnostics.frames[2]!.semiAlpha).toBe(0);
    expect(noWrap.res.diagnostics.frames[2]!.orphans).toEqual([]);

    // ループ (wrapLoop: "true"): F0 にも末尾フレーム(F3, F2)からの残像が付く
    const wrapped = renderText(makeDoc(true, "true"));
    expect(wrapped.res.diagnostics.frames[0]!.opaque).toBeGreaterThan(24);
    const bboxF0 = opaqueBBox(wrapped.res.frames[0]!.rgba, 32, 16);
    expect(bboxF0.maxX).toBeGreaterThanOrEqual(22);

    // GUI エディタ用の単フレーム全ノード評価 renderFrameAllNodes でも同一結果になる
    const allNodesF0 = renderFrameAllNodes(wrapped.graph, 0);
    const liveOut = allNodesF0.get("trailed");
    expect(liveOut).toBeDefined();
    expect(Buffer.compare(Buffer.from(liveOut!.rgba), Buffer.from(wrapped.res.frames[0]!.rgba))).toBe(0);
  });

  it("generates deterministic seamless vfx.flame and all 6 presets / 5 shapes of vfx.particles", () => {
    const flameDoc = {
      version: 1,
      canvas: { size: [32, 32], frames: 6, fps: 10, loop: true, tile: false },
      palette: { fire: "ramp(#ff7a18, 4)" },
      nodes: {
        f: { type: "vfx.flame", cx: 16, baseY: 26, width: 14, height: 18, tongues: 3, sparks: 2, ramp: "@fire", seed: 7 },
        out: { type: "output.sheet", in: "f" },
      },
    };
    const fA = renderText(flameDoc).res;
    const fB = renderText(flameDoc).res;
    for (let i = 0; i < 6; i++) {
      expect(Buffer.compare(Buffer.from(fA.frames[i]!.rgba), Buffer.from(fB.frames[i]!.rgba))).toBe(0);
      expect(fA.diagnostics.frames[i]!.semiAlpha).toBe(0);
      expect(fA.diagnostics.frames[i]!.opaque).toBeGreaterThan(80);
    }

    const presets = ["burst", "rise", "rain", "snow", "orbit", "sparkle"] as const;
    const shapes = ["dot", "plus", "diamond", "streak", "puff"] as const;
    for (let i = 0; i < presets.length; i++) {
      const preset = presets[i]!;
      const shape = shapes[i % shapes.length]!;
      const doc = {
        version: 1,
        canvas: { size: [32, 32], frames: 4, fps: 10, loop: preset !== "burst", tile: false },
        palette: { fx: "ramp(#ff9922, 4)" },
        nodes: {
          p: {
            type: "vfx.particles",
            preset,
            shape,
            origin: [16, 16],
            spread: [10, 10],
            count: 8,
            size: 3,
            ramp: "@fx",
            seed: 13 + i,
          },
          out: { type: "output.sheet", in: "p" },
        },
      };
      const a = renderText(doc).res;
      const b = renderText(doc).res;
      expect(Buffer.compare(Buffer.from(a.frames[1]!.rgba), Buffer.from(b.frames[1]!.rgba))).toBe(0);
      expect(a.diagnostics.frames[1]!.semiAlpha).toBe(0);
      expect(a.diagnostics.frames[1]!.opaque).toBeGreaterThan(0);
    }
  });

  it("compiles, renders with 0 warnings, and achieves S-rank on all 4 Phase 6 showcase examples", () => {
    const targets: Array<{ name: string; minScore: number; expectNormal: boolean }> = [
      { name: "campfire-vfx", minScore: 100, expectNormal: true },
      { name: "explosion-vfx", minScore: 100, expectNormal: false },
      { name: "waving-banner", minScore: 100, expectNormal: true },
      { name: "dash-slash-knight", minScore: 95, expectNormal: true },
    ];
    for (const target of targets) {
      const text = readFileSync(join(EXAMPLES, `${target.name}.px.json`), "utf8");
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toEqual([]);
      expect(compiled.graph).not.toBeNull();
      const res = renderGraph(compiled.graph!);
      expect(res.diagnostics.warnings).toEqual([]);
      const sc = scoreRender(compiled.graph!, res, compiled.issues);
      expect(sc.total).toBeGreaterThanOrEqual(target.minScore);
      expect(sc.grade).toBe("S");
      expect(res.gif).toBeDefined();
      if (target.expectNormal) {
        expect(res.sheet.normalBuffer).toBeDefined();
      }
    }
  });
});
