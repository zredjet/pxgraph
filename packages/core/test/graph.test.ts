import { describe, expect, it } from "vitest";
import {
  compileGraphText,
  generateHueShiftRamp,
  parseHexColor,
  parseJson,
  renderGraph,
} from "../src/index";

describe("parseJson", () => {
  it("detects comments, trailing commas, single quotes, and duplicate keys with hints", () => {
    const c1 = parseJson('{ /* comment */ "version": 1 }');
    expect(c1.value).toBeUndefined();
    expect(c1.issues[0]?.code).toBe("E_PARSE");
    expect(c1.issues[0]?.hint).toContain("comment");

    const c2 = parseJson('{ "version": 1, }');
    expect(c2.value).toBeUndefined();
    expect(c2.issues[0]?.code).toBe("E_PARSE");
    expect(c2.issues[0]?.message).toContain("カンマ");

    const c3 = parseJson("{ 'version': 1 }");
    expect(c3.value).toBeUndefined();
    expect(c3.issues[0]?.code).toBe("E_PARSE");

    const c4 = parseJson('{ "a": 1, "a": 2 }');
    expect(c4.issues.some((i) => i.code === "E_PARSE" && i.message.includes("2 回"))).toBe(true);
  });
});

describe("color and hue-shift ramp", () => {
  it("parses 3/4/6/8 hex and transparent", () => {
    expect(parseHexColor("#f0a")).toEqual([255, 0, 170, 255]);
    expect(parseHexColor("#f0a8")).toEqual([255, 0, 170, 136]);
    expect(parseHexColor("#181425")).toEqual([24, 20, 37, 255]);
    expect(parseHexColor("transparent")).toEqual([0, 0, 0, 0]);
    expect(parseHexColor("red")).toBeNull();
  });

  it("generates monotonic dark-to-light hue-shifted ramps", () => {
    const ramp = generateHueShiftRamp([228, 59, 68, 255], 4);
    expect(ramp).toHaveLength(4);
    const luma = ramp.map(([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b);
    expect(luma[0]!).toBeLessThan(luma[1]!);
    expect(luma[1]!).toBeLessThan(luma[2]!);
    expect(luma[2]!).toBeLessThan(luma[3]!);
  });
});

describe("compileGraphText validation", () => {
  const baseGraph = {
    version: 1,
    canvas: { size: [16, 16], frames: 4, fps: 8, loop: true },
    palette: {
      ink: "#181425",
      slime: "ramp($color, 4)",
    },
    params: {
      color: { type: "color", value: "#5fcde4" },
      w: { type: "int", value: 10, min: 6, max: 14 },
    },
    nodes: {
      body: {
        type: "draw.ellipse",
        x: "floor((w - $w) / 2)",
        y: { keys: [[0, 4], [0.5, 2], [1, 4]] },
        w: "$w",
        h: 8,
        ramp: "@slime",
      },
      shaded: { type: "pixel.shade", in: "body" },
      lined: { type: "pixel.outline", in: "shaded", color: "@ink" },
      out: { type: "output.sheet", in: "lined" },
    },
  };

  it("compiles a valid animated graph with expressions, keys, and palette ramp", () => {
    const res = compileGraphText(JSON.stringify(baseGraph));
    expect(res.issues).toEqual([]);
    expect(res.graph).toBeDefined();
    const rendered = renderGraph(res.graph!);
    expect(rendered.frames).toHaveLength(4);
    expect(rendered.diagnostics.frames[0]!.opaque).toBeGreaterThan(20);
  });

  it("reports unknown node types with closest candidate suggestion", () => {
    const bad = structuredClone(baseGraph);
    bad.nodes.body.type = "draw.ellips";
    const res = compileGraphText(JSON.stringify(bad));
    expect(res.graph).toBeUndefined();
    const err = res.issues.find((i) => i.code === "E_NODE_TYPE");
    expect(err?.hint).toContain("draw.ellipse");
  });

  it("reports unknown parameter keys with suggestion", () => {
    const bad = structuredClone(baseGraph) as Record<string, unknown>;
    (bad.nodes as Record<string, Record<string, unknown>>).body!.widht = 10;
    const res = compileGraphText(JSON.stringify(bad));
    const err = res.issues.find((i) => i.code === "E_UNKNOWN_KEY");
    expect(err).toBeDefined();
  });

  it("detects cycles (E_CYCLE)", () => {
    const cyc = {
      version: 1,
      canvas: { size: [8, 8] },
      nodes: {
        a: { type: "xform.transform", in: "b" },
        b: { type: "xform.transform", in: "a" },
        out: { type: "output.sheet", in: "a" },
      },
    };
    const res = compileGraphText(JSON.stringify(cyc));
    expect(res.issues.some((i) => i.code === "E_CYCLE")).toBe(true);
  });

  it("detects missing legend characters in draw.grid", () => {
    const badGrid = {
      version: 1,
      canvas: { size: [8, 8] },
      nodes: {
        g: { type: "draw.grid", rows: ["ab", "cd"], legend: { a: "#ffffff" } },
        out: { type: "output.sheet", in: "g" },
      },
    };
    const res = compileGraphText(JSON.stringify(badGrid));
    expect(res.issues.some((i) => i.code === "E_TYPE" && i.message.includes('"b"'))).toBe(true);
  });

  it("emits W_PARAM_RANGE when param bounds violate node hardMin", () => {
    const badRange = {
      version: 1,
      canvas: { size: [16, 16] },
      params: { size: { type: "int", value: 6, min: -4, max: 10 } },
      nodes: {
        r: { type: "draw.rect", x: 2, y: 2, w: "$size", h: 4 },
        out: { type: "output.sheet", in: "r" },
      },
    };
    const res = compileGraphText(JSON.stringify(badRange));
    expect(res.issues.some((i) => i.code === "W_PARAM_RANGE")).toBe(true);
  });

  it("emits W_UNUSED_PARAM, W_UNUSED_PALETTE, W_UNREACHABLE", () => {
    const g = {
      version: 1,
      canvas: { size: [8, 8] },
      palette: { unusedCol: "#ff0000" },
      params: { unusedNum: 3 },
      nodes: {
        a: { type: "draw.rect", x: 1, y: 1, w: 4, h: 4 },
        orphan: { type: "draw.rect", x: 1, y: 1, w: 2, h: 2 },
        out: { type: "output.sheet", in: "a" },
      },
    };
    const res = compileGraphText(JSON.stringify(g));
    expect(res.graph).toBeDefined();
    expect(res.issues.some((i) => i.code === "W_UNUSED_PARAM")).toBe(true);
    expect(res.issues.some((i) => i.code === "W_UNUSED_PALETTE")).toBe(true);
    expect(res.issues.some((i) => i.code === "W_UNREACHABLE")).toBe(true);
  });
});
