import { describe, expect, it } from "vitest";
import {
  buildGraphModel,
  decodeBase64Rgba,
  encodeBytesBase64,
  nodeCategory,
  renderNodeThumbnails,
} from "../src/model/graph";

const RICH_GRAPH = JSON.stringify(
  {
    version: 1,
    description: "テスト用ナイト",
    canvas: { size: [16, 16], frames: 2, fps: 8, loop: true },
    palette: {
      ink: "#101420",
      steel: ["#3a4466", "#5a6988", "#8b9bb4"],
      gold: "ramp(#c89d3c, 3)",
    },
    params: {
      accent: { type: "color", value: "#3b5dc9" },
    },
    clips: {
      idle: { frames: 2, fps: 6 },
    },
    variants: {
      dark: { accent: "#05060a" },
    },
    groups: {
      g1: { label: "ベース", color: "#5fcde4", nodes: ["body", "outline"] },
    },
    nodes: {
      body: { type: "draw.rect", x: 3, y: 3, w: 10, h: 10, color: "@steel[1]" },
      outline: { type: "pixel.outline", in: "body", color: "@ink" },
      out: { type: "output.sheet", in: "outline" },
    },
  },
  null,
  2,
);

describe("editor model/graph", () => {
  it("buildGraphModel がコンパイル・レンダー・パレットチップ・グループ・サムネイルを一貫構築する", () => {
    const model = buildGraphModel(RICH_GRAPH, new Map());
    expect(model.description).toBe("テスト用ナイト");
    expect(model.compiled).not.toBeNull();
    expect(model.render).not.toBeNull();
    expect(model.render?.frames.length).toBe(2);
    expect(model.clipNames).toEqual(["idle"]);
    expect(model.variantNames).toEqual(["dark"]);
    expect(model.groups).toEqual([
      { id: "g1", label: "ベース", color: "#5fcde4", nodes: ["body", "outline"], collapsed: false },
    ]);
    expect(model.canEditLocalFrameDurations).toBe(true);

    // paletteItems と paletteChips が単色・配列ランプ・式ランプすべて解決される
    expect(model.paletteItems.map((p) => [p.name, p.kind])).toEqual([
      ["ink", "color"],
      ["steel", "rampArray"],
      ["gold", "rampExpr"],
    ]);
    expect(model.paletteChips.some((c) => c.token === "@ink")).toBe(true);
    expect(model.paletteChips.some((c) => c.token === "@steel[2]")).toBe(true);
    expect(model.paletteChips.some((c) => c.token === "@gold[0]")).toBe(true);

    // 各ノードの位置とサムネイルが取得できる
    expect(Object.keys(model.positions).sort()).toEqual(["body", "out", "outline"]);
    const thumbs = renderNodeThumbnails(model.compiled, 0);
    expect(thumbs.size).toBe(3);
    expect(thumbs.get("out")?.width).toBe(16);
  });

  it("encodeBytesBase64 / decodeBase64Rgba が RGBA バイト列を無損失往復し nodeCategory を分類する", () => {
    const bytes = new Uint8Array([10, 20, 30, 255, 0, 128, 255, 64]);
    const b64 = encodeBytesBase64(bytes);
    const decoded = decodeBase64Rgba(2, 1, b64);
    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(1);
    expect([...decoded.rgba]).toEqual([...bytes]);

    expect(nodeCategory("pixel.outline")).toBe("pixel");
    expect(nodeCategory("custom")).toBe("other");
  });
});
