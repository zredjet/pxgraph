import { ALL_NODES, compileGraphText, setGroup } from "@pxgraph/core";
import { describe, expect, it } from "vitest";
import type { RawGroupInfo } from "../src/model/graph";
import {
  buildToggleBypassEditOp,
  buildToggleGroupCollapseEditOp,
  canInsertOnEdge,
  computeSelectedLiveIds,
  groupPaletteNodes,
  pointToSegmentDist,
} from "../src/model/graph-state";

const SAMPLE_GRAPH = JSON.stringify(
  {
    version: 1,
    canvas: { size: [16, 16] },
    groups: {
      g1: { label: "輪郭パス", color: "#5fcde4", nodes: ["shape", "outline"], collapsed: false },
    },
    nodes: {
      shape: { type: "draw.rect", x: 2, y: 2, w: 12, h: 12, color: "#ffffff" },
      outline: { type: "pixel.outline", in: "shape", color: "#000000" },
      out: { type: "output.sheet", in: "outline" },
    },
  },
  null,
  2,
);

describe("graph-state pure helpers", () => {
  it("pointToSegmentDist は線分上・端点外・縮退線分を正確に計算する", () => {
    expect(pointToSegmentDist(5, 3, 0, 0, 10, 0)).toBeCloseTo(3, 6);
    expect(pointToSegmentDist(-3, 4, 0, 0, 10, 0)).toBeCloseTo(5, 6);
    expect(pointToSegmentDist(4, 3, 1, 1, 1, 1)).toBeCloseTo(Math.hypot(3, 2), 6);
  });

  it("canInsertOnEdge は入力ポートを持つ非出力ノードのみ true を返す", () => {
    expect(canInsertOnEdge("pixel.outline")).toBe(true);
    expect(canInsertOnEdge("xform.mirror")).toBe(true);
    expect(canInsertOnEdge("draw.rect")).toBe(false);
    expect(canInsertOnEdge("output.sheet")).toBe(false);
    expect(canInsertOnEdge("nonexistent.node")).toBe(false);
  });

  it("computeSelectedLiveIds は存在しないノードと折りたたみグループ内ノードを除外する", () => {
    const grp: RawGroupInfo = { id: "g1", label: "G", nodes: ["hidden"], collapsed: true };
    const collapsed = new Map<string, RawGroupInfo>([["hidden", grp]]);
    const live = new Set(["a", "hidden", "b"]);
    expect(computeSelectedLiveIds(["a", "missing", "hidden", "b"], live, collapsed)).toEqual(["a", "b"]);
  });

  it("groupPaletteNodes は ALL_NODES のカテゴリ順とメンバ順を厳密に保つ", () => {
    const all = groupPaletteNodes(ALL_NODES, "");
    const expectedCats: string[] = [];
    for (const def of ALL_NODES) {
      const cat = def.type.split(".")[0]!;
      if (!expectedCats.includes(cat)) expectedCats.push(cat);
    }
    expect(all.map(([cat]) => cat)).toEqual(expectedCats);
    const drawGroup = all.find(([cat]) => cat === "draw")![1];
    expect(drawGroup.map((d) => d.type)).toEqual(ALL_NODES.filter((d) => d.type.startsWith("draw.")).map((d) => d.type));

    const filtered = groupPaletteNodes(ALL_NODES, "outline");
    expect(filtered.some(([cat, list]) => cat === "pixel" && list.some((d) => d.type === "pixel.outline"))).toBe(true);
    expect(groupPaletteNodes(ALL_NODES, "___no_match___")).toEqual([]);
  });

  it("buildToggleBypassEditOp / buildToggleGroupCollapseEditOp がコンパイル可能な CST を生成し、409 リベース時に外部グループ編集を保持する", () => {
    expect(compileGraphText(SAMPLE_GRAPH).graph).toBeDefined();
    expect(buildToggleBypassEditOp({ id: "out", type: "output.sheet", disabled: false })).toBeNull();

    const bypassOp = buildToggleBypassEditOp({ id: "outline", type: "pixel.outline", disabled: false })!;
    const bypassed = bypassOp.apply(SAMPLE_GRAPH);
    expect(JSON.parse(bypassed).nodes.outline.disabled).toBe(true);
    expect(compileGraphText(bypassed).graph).toBeDefined();

    // 折りたたみ操作を作成した後に外部でグループ名・色・所属ノードが更新されても、リベース時に上書きしない
    const grpOp = buildToggleGroupCollapseEditOp({
      id: "g1",
      label: "輪郭パス",
      color: "#5fcde4",
      nodes: ["shape", "outline"],
      collapsed: false,
    });
    const externallyUpdated = setGroup(SAMPLE_GRAPH, "g1", {
      label: "外部リネーム",
      color: "#feae34",
      nodes: ["shape", "outline", "out"],
      collapsed: false,
    });
    const rebased = grpOp.apply(externallyUpdated);
    expect(JSON.parse(rebased).groups.g1).toEqual({
      label: "外部リネーム",
      color: "#feae34",
      nodes: ["shape", "outline", "out"],
      collapsed: true,
    });
    expect(compileGraphText(rebased).graph).toBeDefined();

    // グループ自体が外部削除されていたら安全に例外で取り消される
    const withoutGroup = JSON.stringify({ ...JSON.parse(SAMPLE_GRAPH), groups: {} });
    expect(() => grpOp.apply(withoutGroup)).toThrow(/削除/);
  });
});
