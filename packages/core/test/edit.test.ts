import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EditError,
  addGraphParam,
  addLayer,
  addNode,
  addPaletteEntry,
  applyPixelTouchUp,
  autoLayout,
  clearLayout,
  compileGraphText,
  connectInput,
  duplicateNodes,
  findTrailingPatchNode,
  moveLayer,
  removeGraphParam,
  removeLayer,
  removeNode,
  removePaletteEntry,
  renameGraphParam,
  renameNode,
  renamePaletteEntry,
  renderFrameAllNodes,
  renderGraph,
  setCanvasField,
  setDescription,
  setGraphParamValue,
  setLayerField,
  setLayout,
  setNodeValue,
  setPaletteEntry,
  setPaletteRampStop,
} from "../src/index";

const EXAMPLES_DIR = join(__dirname, "../../../examples");

function readExample(name: string): string {
  return readFileSync(join(EXAMPLES_DIR, name), "utf8");
}

function countDiffLines(before: string, after: string): number {
  const a = before.split("\n");
  const b = after.split("\n");
  const max = Math.max(a.length, b.length);
  let diff = 0;
  for (let i = 0; i < max; i++) {
    if (a[i] !== b[i]) diff++;
  }
  return diff;
}

describe("CST minimal-diff edits (packages/core/src/edit)", () => {
  it("preserves untouched lines byte-for-byte across all 15 example graphs", () => {
    const files = readdirSync(EXAMPLES_DIR)
      .filter((f) => f.endsWith(".px.json"))
      .sort();
    expect(files.length).toBeGreaterThanOrEqual(15);

    for (const file of files) {
      const original = readExample(file);
      const parsed = JSON.parse(original) as { canvas?: { fps?: number }; description?: string };
      if (!parsed.canvas) {
        // extends 子グラフ（canvas 継承）は description の最小差分往復を検証する
        const updated = setDescription(original, "temp-cst-test");
        expect(countDiffLines(original, updated)).toBeLessThanOrEqual(2);
        if (parsed.description !== undefined) {
          expect(setDescription(updated, parsed.description)).toBe(original);
        }
        continue;
      }
      const updated = setCanvasField(original, "fps", 12);
      expect(countDiffLines(original, updated)).toBeLessThanOrEqual(2);
      const restored = setCanvasField(updated, "fps", parsed.canvas.fps ?? 8);
      if (parsed.canvas.fps !== undefined) {
        expect(restored).toBe(original);
      }
    }
  });

  it("edits params, palette, and description with minimal diff and exact round-trip", () => {
    const original = readExample("gem.px.json");
    const step1 = setGraphParamValue(original, "gemColor", "#38b764");
    expect(countDiffLines(original, step1)).toBe(1);
    expect(setGraphParamValue(step1, "gemColor", "#e43b44")).toBe(original);

    const pal1 = setPaletteEntry(original, "ink", "#000000");
    expect(countDiffLines(original, pal1)).toBe(1);
    expect(setPaletteEntry(pal1, "ink", "#181425")).toBe(original);

    const added = addGraphParam(original, "scaleHint", { type: "int", value: 2, min: 1, max: 4 });
    expect(compileGraphText(added).graph?.params.has("scaleHint")).toBe(true);
    const renamed = renameGraphParam(added, "gemColor", "rubyColor");
    expect(renamed).toContain("ramp($rubyColor, 4)");
    expect(compileGraphText(renamed).graph).toBeDefined();
    const removed = removeGraphParam(added, "scaleHint");
    expect(compileGraphText(removed).graph?.params.has("scaleHint")).toBe(false);

    const palAdded = addPaletteEntry(original, "accent", ["#222222", "#888888", "#eeeeee"]);
    const palStop = setPaletteRampStop(palAdded, "accent", 1, "#999999");
    expect(palStop).toContain("#999999");
    const palRenamed = renamePaletteEntry(original, "gem", "ruby");
    expect(palRenamed).toContain("@ruby");
    expect(compileGraphText(palRenamed).graph).toBeDefined();
    const palRemoved = removePaletteEntry(palAdded, "accent");
    expect(compileGraphText(palRemoved).graph?.palette.ramps.has("accent")).toBe(false);

    const desc1 = setDescription(original, "新しい説明");
    expect(desc1).toContain("新しい説明");
    expect(setDescription(desc1, JSON.parse(original).description)).toBe(original);
  });

  it("supports node add, connect, cycle rejection, duplicate, rename, remove, and composite.layers ops", () => {
    const original = readExample("sword.px.json");
    const added = addNode(original, "pixel.cleanup", { values: { in: "lined" } });
    expect(added.id).toBe("cleanup");
    const wired = connectInput(added.text, "out", "in", added.id);
    expect(compileGraphText(wired).graph).toBeDefined();

    // 循環接続は E_EDIT_CYCLE で拒否される
    expect(() => connectInput(wired, "lined", "in", added.id)).toThrowError(EditError);
    try {
      connectInput(wired, "lined", "in", added.id);
    } catch (e) {
      expect((e as EditError).code).toBe("E_EDIT_CYCLE");
    }

    // ノード改名は入力・layers 参照も追随する
    const renamed = renameNode(wired, added.id, "cleanPass");
    expect(compileGraphText(renamed).graph?.nodes.has("cleanPass")).toBe(true);

    // 複製と削除
    const dup = duplicateNodes(renamed, ["cleanPass"]);
    expect(dup.ids.length).toBe(1);
    const cleaned = removeNode(dup.text, dup.ids[0]!);
    expect(compileGraphText(cleaned).graph).toBeDefined();

    // composite.layers 操作
    const swordParsed = JSON.parse(original) as { nodes: Record<string, { type: string }> };
    const compId = Object.entries(swordParsed.nodes).find(([, n]) => n.type === "composite.layers")?.[0];
    expect(compId).toBeDefined();
    const withLayer = addLayer(original, compId!, "blade", { mode: "heightAdd" });
    const countAfterAdd = JSON.parse(withLayer).nodes[compId!].layers.length as number;
    const modeChanged = setLayerField(withLayer, compId!, countAfterAdd - 1, "mode", "behind");
    expect(JSON.parse(modeChanged).nodes[compId!].layers[countAfterAdd - 1].mode).toBe("behind");
    const moved = moveLayer(modeChanged, compId!, countAfterAdd - 1, 0);
    expect(JSON.parse(moved).nodes[compId!].layers[0].mode).toBe("behind");
    const removedLayer = removeLayer(moved, compId!, 0);
    expect(JSON.parse(removedLayer).nodes[compId!].layers.length).toBe(countAfterAdd - 1);

    // layout 設定と消去
    const withLayout = setLayout(original, { out: [400, 120] });
    expect(JSON.parse(withLayout).layout.out).toEqual([400, 120]);
    expect(clearLayout(withLayout)).not.toContain('"layout"');

    // node パラメータ変更と既定値戻し
    const modNode = setNodeValue(original, "out", "scale", 2);
    expect(JSON.parse(modNode).nodes.out.scale).toBe(2);
    const resetNode = setNodeValue(modNode, "out", "scale", undefined);
    expect(JSON.parse(resetNode).nodes.out.scale).toBeUndefined();
  });

  it("computes deterministic autoLayout and preserves fixed coordinates", () => {
    const nodes = [
      { id: "a", inputs: [] },
      { id: "b", inputs: [] },
      { id: "c", inputs: ["a", "b"] },
      { id: "out", inputs: ["c"] },
    ];
    const p1 = autoLayout(nodes);
    const p2 = autoLayout(nodes);
    expect(p1).toEqual(p2);
    expect(p1.a![0]).toBeLessThan(p1.c![0]);
    expect(p1.c![0]).toBeLessThan(p1.out![0]);

    const pFixed = autoLayout(nodes, { c: [555, 222] });
    expect(pFixed.c).toEqual([555, 222]);
  });

  it("reuses existing trailing pixel.patch for 1px touch-up on single-frame graphs", () => {
    const original = readExample("gem.px.json");
    expect(findTrailingPatchNode(original)).toBe("shine");

    // 既存 [6, 5, "#ffffff"] の色差し替え + 新規 [1, 1, "@ink"] 追加
    const patched = applyPixelTouchUp(original, 0, [
      { x: 6, y: 5, color: "#00ff00" },
      { x: 1, y: 1, color: "@ink" },
    ]);
    expect(patched.nodeId).toBe("shine");
    expect(countDiffLines(original, patched.text)).toBe(1);

    const compiled = compileGraphText(patched.text);
    expect(compiled.graph).toBeDefined();
    const res = renderGraph(compiled.graph!);
    const buf = res.frames[0]!;
    const idx = (5 * buf.width + 6) * 4;
    expect([buf.rgba[idx], buf.rgba[idx + 1], buf.rgba[idx + 2], buf.rgba[idx + 3]]).toEqual([0, 255, 0, 255]);

    // 消しゴム（null）
    const erased = applyPixelTouchUp(patched.text, 0, [{ x: 1, y: 1, color: null }]);
    const buf2 = renderGraph(compileGraphText(erased.text).graph!).frames[0]!;
    const idx11 = (1 * buf2.width + 1) * 4;
    expect(buf2.rgba[idx11 + 3]).toBe(0);

    // パッチ取消（undefined）でエントリ除去
    const reverted = applyPixelTouchUp(erased.text, 0, [{ x: 1, y: 1, color: undefined }]);
    expect(reverted.text).not.toContain("[1, 1,");
  });

  it("inserts trailing pixel.patch and rewires ALL output nodes on multi-output animated graphs", () => {
    const original = readExample("recipe-slime.px.json");
    expect(findTrailingPatchNode(original)).toBeNull();

    // フレーム 2 にだけ 1px 赤ドットを打つ
    const patched = applyPixelTouchUp(original, 2, [{ x: 2, y: 2, color: "#ff0044" }]);
    expect(patched.nodeId).toBe("touch");
    expect(findTrailingPatchNode(patched.text)).toBe("touch");

    const compiled = compileGraphText(patched.text);
    expect(compiled.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(compiled.graph).toBeDefined();

    const res = renderGraph(compiled.graph!);
    const f0 = res.frames[0]!;
    const f2 = res.frames[2]!;
    const idx = (2 * f2.width + 2) * 4;
    // フレーム 0 には影響せず、フレーム 2 にだけ打たれる
    expect(f0.rgba[idx + 3]).toBe(0);
    expect([f2.rgba[idx], f2.rgba[idx + 1], f2.rgba[idx + 2], f2.rgba[idx + 3]]).toEqual([255, 0, 68, 255]);

    // 単一パス全ノードサムネイル評価も全ノード分を返す
    const thumbs = renderFrameAllNodes(compiled.graph!, 2);
    expect(thumbs.size).toBe(compiled.graph!.nodes.size);
    expect(thumbs.get("touch")?.rgba[idx]).toBe(255);
  });
});
