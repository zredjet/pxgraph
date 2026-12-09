import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AUTOTILE_16_MASKS,
  AUTOTILE_47_MASKS,
  analyzeImage,
  compileGraphText,
  generateNormalMap,
  importPart,
  insertCleanupBeforeOutput,
  recolorGraphText,
  renderGraph,
  scoreRender,
} from "../src/index";

const EXAMPLES = join(__dirname, "../../../examples");

describe("Phase 3: parts, clips, variants, autotile, 9-slice, normal map, score, recolor", () => {
  it("compiles and expands parts, clips, and variants deterministically on knight-clips", () => {
    const text = readFileSync(join(EXAMPLES, "knight-clips.px.json"), "utf8");
    const base = compileGraphText(text);
    expect(base.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(base.graph).toBeDefined();
    expect(base.graph!.parts.size).toBe(2);
    expect(base.graph!.partInstances.size).toBe(2);
    expect(base.graph!.clips.size).toBe(6);
    expect(base.graph!.variants.size).toBe(4);

    // 全クリップがエラー 0・決定的に描画できる
    for (const clipName of base.graph!.clips.keys()) {
      const c1 = compileGraphText(text, { clip: clipName });
      const c2 = compileGraphText(text, { clip: clipName });
      expect(c1.graph).toBeDefined();
      const r1 = renderGraph(c1.graph!);
      const r2 = renderGraph(c2.graph!);
      expect(r1.frames.length).toBe(base.graph!.clips.get(clipName)!.frames);
      expect(Buffer.from(r1.sheet.buffer.rgba)).toEqual(Buffer.from(r2.sheet.buffer.rgba));
      expect(r1.sheet.normal).toBe(true);
      expect(r1.sheet.normalBuffer).toBeDefined();
      expect(Buffer.from(r1.sheet.normalBuffer!.rgba)).toEqual(Buffer.from(r2.sheet.normalBuffer!.rgba));
    }

    // バリアントごとに見た目が変わる（例: iron vs paladin vs ranger）
    const rIron = renderGraph(compileGraphText(text, { variant: "iron" }).graph!);
    const rPaladin = renderGraph(compileGraphText(text, { variant: "paladin" }).graph!);
    const rRanger = renderGraph(compileGraphText(text, { variant: "ranger" }).graph!);
    expect(Buffer.from(rIron.sheet.buffer.rgba).equals(Buffer.from(rPaladin.sheet.buffer.rgba))).toBe(false);
    expect(Buffer.from(rIron.sheet.buffer.rgba).equals(Buffer.from(rRanger.sheet.buffer.rgba))).toBe(false);

    // 部品インスタンス ID でも途中ノード描画ができる
    const partRender = renderGraph(base.graph!, "withPlume");
    expect(partRender.frames.length).toBe(4);
    expect(partRender.diagnostics.frames[0]!.opaque).toBeGreaterThan(0);

    // 品質スコア 100 (S)
    const sc = scoreRender(base.graph!, renderGraph(base.graph!), base.issues);
    expect(sc.total).toBeGreaterThanOrEqual(95);
    expect(sc.grade).toBe("S");
  });

  it("rejects nested parts and output nodes inside parts with E_PART", () => {
    const badPart = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16] },
      parts: {
        bad: {
          nodes: {
            a: { type: "draw.rect", x: 1, y: 1, w: 4, h: 4, color: "#ffffff" },
            o: { type: "output.sheet", in: "a" },
          },
          out: "a",
        },
      },
      nodes: {
        box: { type: "draw.rect", x: 2, y: 2, w: 4, h: 4, color: "#ffffff" },
        out: { type: "output.sheet", in: "box" },
      },
    });
    const res = compileGraphText(badPart);
    expect(res.issues.some((i) => i.code === "E_PART")).toBe(true);
  });

  it("generates canonical 16-tile and 47-tile autotile bitmask sets with deterministic normal maps", () => {
    expect(AUTOTILE_16_MASKS.length).toBe(16);
    expect(AUTOTILE_47_MASKS.length).toBe(47);
    expect(new Set(AUTOTILE_47_MASKS).size).toBe(47);

    for (const fname of ["grass-autotile.px.json", "dungeon-autotile16.px.json", "ui-panel.px.json"]) {
      const text = readFileSync(join(EXAMPLES, fname), "utf8");
      const c = compileGraphText(text);
      expect(c.issues.filter((i) => i.severity === "error")).toEqual([]);
      const r1 = renderGraph(c.graph!);
      const r2 = renderGraph(c.graph!);
      expect(Buffer.from(r1.sheet.buffer.rgba)).toEqual(Buffer.from(r2.sheet.buffer.rgba));
      expect(r1.sheet.normal).toBe(true);
      expect(Buffer.from(r1.sheet.normalBuffer!.rgba)).toEqual(Buffer.from(r2.sheet.normalBuffer!.rgba));

      // 法線マップは不透明領域で Z > 128（手前向き）かつ透明領域は alpha=0
      const norm = r1.normalFrames![0]!;
      let opaqueNorms = 0;
      for (let i = 0; i < norm.rgba.length; i += 4) {
        if (norm.rgba[i + 3]! > 0) {
          opaqueNorms++;
          expect(norm.rgba[i + 2]!).toBeGreaterThanOrEqual(128);
        }
      }
      expect(opaqueNorms).toBeGreaterThan(0);
    }

    // 独立 generateNormalMap の決定性確認
    const uiGraph = compileGraphText(readFileSync(join(EXAMPLES, "ui-panel.px.json"), "utf8")).graph!;
    const frame0 = renderGraph(uiGraph).frames[0]!;
    const n1 = generateNormalMap(frame0, { strength: 2.0 });
    const n2 = generateNormalMap(frame0, { strength: 2.0 });
    expect(Buffer.from(n1.rgba)).toEqual(Buffer.from(n2.rgba));
  });

  it("supports recolorGraphText, importPart, insertCleanupBeforeOutput, and analyzeImage", () => {
    const gemText = readFileSync(join(EXAMPLES, "gem.px.json"), "utf8");
    const rec = recolorGraphText(gemText, { palette: "pico8" });
    expect(rec.changes.length).toBeGreaterThan(0);
    expect(compileGraphText(rec.text).graph).toBeDefined();

    const common = JSON.parse(readFileSync(join(__dirname, "../../../skills/pxgraph/parts/common.px.json"), "utf8")) as {
      parts: Record<string, Record<string, unknown>>;
    };
    const withPart = importPart(gemText, "blingSparkle", common.parts.blingSparkle as never);
    const compWithPart = compileGraphText(withPart);
    expect(compWithPart.graph?.parts.has("blingSparkle")).toBe(true);

    const fixed = insertCleanupBeforeOutput(gemText, { removeOrphans: true });
    expect(compileGraphText(fixed.text).graph?.nodes.has(fixed.nodeId)).toBe(true);

    // analyzeImage
    const gemFrame = renderGraph(compileGraphText(gemText).graph!).frames[0]!;
    const analysis = analyzeImage({ width: gemFrame.width, height: gemFrame.height, rgba: gemFrame.rgba });
    expect(analysis.width).toBe(16);
    expect(analysis.uniqueColors).toBeGreaterThanOrEqual(4);
    expect(Object.keys(analysis.suggestedPalette).length).toBeGreaterThanOrEqual(1);
  });
});
