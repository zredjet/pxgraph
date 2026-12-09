import { describe, expect, it } from "vitest";
import { compileGraphText, renderGraph } from "../src/index";

function runGraph(obj: unknown) {
  const res = compileGraphText(JSON.stringify(obj));
  const errors = res.issues.filter((i) => i.severity === "error");
  expect(errors).toEqual([]);
  return renderGraph(res.graph!);
}

describe("Phase 0 nodes and determinism", () => {
  it("renders draw.rect, draw.ellipse, draw.line, draw.polygon, draw.grid, xform.mirror, xform.transform, composite.layers, pixel.shade, pixel.outline, pixel.patch deterministically", () => {
    const graph = {
      version: 1,
      canvas: { size: [16, 16], frames: 1 },
      palette: {
        ink: "#181425",
        steel: ["#3a4466", "#5a6988", "#8b9bb4", "#c0cbdc"],
        gold: ["#8b4513", "#e4a672", "#fee761"],
      },
      nodes: {
        halfPlate: { type: "draw.rect", x: 3, y: 3, w: 5, h: 9, radius: 1, ramp: "@steel", profile: "bevel" },
        plate: { type: "xform.mirror", in: "halfPlate", axis: "x" },
        boss: { type: "draw.ellipse", x: 6, y: 6, w: 4, h: 4, ramp: "@gold", profile: "dome" },
        slash: { type: "draw.line", from: [4, 4], to: [11, 11], width: 1, color: "@gold[2]" },
        crest: {
          type: "draw.polygon",
          points: [[8, 1], [10, 3], [8, 5], [6, 3]],
          ramp: "@gold",
          profile: "ridge",
        },
        rivets: {
          type: "draw.grid",
          x: 4,
          y: 4,
          rows: ["k......k"],
          legend: { k: "@ink" },
        },
        shifted: { type: "xform.transform", in: "rivets", offset: [0, 1] },
        merged: { type: "composite.layers", layers: ["plate", "boss", "slash", "crest", "shifted"] },
        shaded: { type: "pixel.shade", in: "merged", light: [-1, -1], dither: "bayer2" },
        lined: { type: "pixel.outline", in: "shaded", mode: "selective", connectivity: 4, color: "@ink" },
        patched: { type: "pixel.patch", in: "lined", pixels: [[7, 6, "#ffffff"]] },
        out: { type: "output.sheet", in: "patched" },
      },
    };
    const r1 = runGraph(graph);
    const r2 = runGraph(graph);
    expect(Buffer.from(r1.sheet.buffer.rgba)).toEqual(Buffer.from(r2.sheet.buffer.rgba));
    expect(r1.diagnostics.frames[0]!.opaque).toBeGreaterThan(80);
    // pixel.patch で打った白点がそのまま残っていること
    const p = (6 * 16 + 7) * 4;
    expect([r1.frames[0]!.rgba[p], r1.frames[0]!.rgba[p + 1], r1.frames[0]!.rgba[p + 2]]).toEqual([255, 255, 255]);
  });

  it("renders seamless pattern.brick + pattern.noise tile with low seam diff", () => {
    const tile = {
      version: 1,
      canvas: { size: [16, 16], frames: 1, tile: true },
      palette: {
        mortar: "#222034",
        brick: ["#5e342d", "#8a4b38", "#b56947", "#d99262"],
      },
      nodes: {
        bricks: {
          type: "pattern.brick",
          brickW: 8,
          brickH: 4,
          mortar: 1,
          stagger: 0.5,
          bevel: 1,
          jitter: 0.25,
          ramp: "@brick",
          mortarColor: "@mortar",
          seed: 7,
        },
        grit: {
          type: "pattern.noise",
          mode: "speckle",
          scale: 1,
          density: 0.1,
          color: "@brick[0]",
          tile: true,
          seed: 9,
        },
        merged: { type: "composite.layers", layers: ["bricks", "grit"] },
        shaded: { type: "pixel.shade", in: "merged", light: [-1, -1] },
        out: { type: "output.sheet", in: "shaded" },
      },
    };
    const r = runGraph(tile);
    expect(r.diagnostics.frames[0]!.opaque).toBe(256);
    expect(r.diagnostics.tileSeam).toBeDefined();
    expect(r.diagnostics.warnings.some((w) => w.code === "W_TILE_SEAM")).toBe(false);
  });

  it("detects W_ORPHAN_PIXEL and W_SEMI_ALPHA accurately", () => {
    const g = {
      version: 1,
      canvas: { size: [16, 16] },
      nodes: {
        p: {
          type: "pixel.patch",
          pixels: [
            [2, 2, "#ff0000"],
            [8, 8, "#00ff0080"],
          ],
        },
        out: { type: "output.sheet", in: "p" },
      },
    };
    const r = runGraph(g);
    expect(r.diagnostics.warnings.some((w) => w.code === "W_ORPHAN_PIXEL")).toBe(true);
    expect(r.diagnostics.warnings.some((w) => w.code === "W_SEMI_ALPHA")).toBe(true);
  });
});
