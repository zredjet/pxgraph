import { describe, expect, it } from "vitest";
import { compileGraphText } from "../src/index";

describe("compileGraphText diagnostic ordering & cross-section invariants", () => {
  it("preserves exact warning/error ordering across extends, style, metadata-only reachability, groups, numericChecks, and lintIgnore", () => {
    const parentGraph = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 2, fps: 8, loop: true },
      palette: { parentUnused: "#112233", ink: "#181425" },
      params: { parentParam: 4 },
      nodes: {
        base: { type: "draw.rect", x: 2, y: 2, w: 8, h: 8, color: "@ink" },
        out: { type: "output.sheet", in: "base" },
      },
    });
    const styleJson = JSON.stringify({
      name: "test-style",
      params: { styleUnused: 10 },
      palette: { stylePal: "#445566" },
    });
    const childGraph = JSON.stringify({
      version: 1,
      extends: "./parent.px.json",
      style: "./pxgraph.style.json",
      canvas: { size: [16, 16], frames: 2, fps: 8, loop: true },
      palette: { childUnusedPal: "#ff0000" },
      params: { childUnusedParam: 7 },
      nodes: {
        orphanNode: { type: "draw.rect", x: 0, y: 0, w: 2, h: 2, color: "@ink" },
        // radius: 20 は draw.rect.radius の目安上限 16 超（W_RANGE を numericChecks で必ず発火させる）
        slotOnlyNode: { type: "draw.rect", x: 1, y: 1, w: 2, h: 2, radius: 20, color: "@ink" },
      },
      slots: { extra: "slotOnlyNode" },
      groups: {
        g1: { label: "G1", nodes: ["base", "nonExistentNode"] },
      },
    });

    const res = compileGraphText(childGraph, {
      loadGraph: () => ({ text: parentGraph, resolvedPath: "/virtual/parent.px.json" }),
      loadStyle: () => styleJson,
    });

    expect(res.graph).toBeDefined();
    // 1. slotOnlyNode は slots 経由で到達可能なので W_UNREACHABLE にならない
    // 2. 親・スタイル由来キー（parentParam / parentUnused / styleUnused / stylePal）は未使用警告対象外
    // 3. 出力順: W_UNREACHABLE -> W_UNUSED_PARAM -> W_UNUSED_PALETTE -> W_GROUP_NODE -> W_RANGE (numericChecks)
    expect(res.issues.map((i) => `${i.code}:${i.path}`)).toEqual([
      "W_UNREACHABLE:nodes.orphanNode",
      "W_UNUSED_PARAM:params.childUnusedParam",
      "W_UNUSED_PALETTE:palette.childUnusedPal",
      "W_GROUP_NODE:groups.g1.nodes[1]",
      "W_RANGE:nodes.slotOnlyNode.radius",
    ]);

    // lintIgnore は指定警告だけ抑制し、未指定警告およびエラーは一切抑制しない
    const suppressed = compileGraphText(
      JSON.stringify({
        ...JSON.parse(childGraph),
        lintIgnore: ["W_UNREACHABLE", "W_GROUP_NODE", "W_RANGE"],
      }),
      {
        loadGraph: () => ({ text: parentGraph, resolvedPath: "/virtual/parent.px.json" }),
        loadStyle: () => styleJson,
      },
    );
    expect(suppressed.graph).toBeDefined();
    expect(suppressed.issues.map((i) => `${i.code}:${i.path}`)).toEqual([
      "W_UNUSED_PARAM:params.childUnusedParam",
      "W_UNUSED_PALETTE:palette.childUnusedPal",
    ]);

    // エラーと警告が混在するグラフで lintIgnore を指定してもエラーは保持される
    const withErrorAndIgnore = compileGraphText(
      JSON.stringify({
        ...JSON.parse(childGraph),
        events: [{ frame: 0, name: "hit", socket: "missingSocket" }],
        lintIgnore: ["W_UNREACHABLE", "W_GROUP_NODE", "W_UNUSED_PARAM", "W_UNUSED_PALETTE"],
      }),
      {
        loadGraph: () => ({ text: parentGraph, resolvedPath: "/virtual/parent.px.json" }),
        loadStyle: () => styleJson,
      },
    );
    expect(withErrorAndIgnore.graph).toBeUndefined();
    expect(withErrorAndIgnore.issues.map((i) => `${i.code}:${i.path}`)).toEqual([
      "E_EVENT:events[0].socket",
    ]);
  });

  it("validates event sockets after sockets section and genuinely skips numericChecks when earlier errors exist", () => {
    // body.w = -1 は hardMin=0 違反（numericChecks が実行されれば E_TYPE:nodes.body.w を出す）
    const graphWithBadEvent = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 2 },
      events: [{ frame: 0, name: "hit", socket: "missingSocket" }],
      sockets: { hand: { pos: [8, 8] } },
      nodes: {
        body: { type: "draw.rect", x: 1, y: 1, w: -1, h: 4, color: "#ffffff" },
        out: { type: "output.sheet", in: "body" },
      },
    });
    const res = compileGraphText(graphWithBadEvent);
    expect(res.graph).toBeUndefined();
    expect(res.issues.map((i) => `${i.code}:${i.path}`)).toEqual(["E_EVENT:events[0].socket"]);

    // 対照実験: event ソケットが正しければ numericChecks が実行され E_TYPE:nodes.body.w が発火する
    const graphWithValidEvent = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 2 },
      events: [{ frame: 0, name: "hit", socket: "hand" }],
      sockets: { hand: { pos: [8, 8] } },
      nodes: {
        body: { type: "draw.rect", x: 1, y: 1, w: -1, h: 4, color: "#ffffff" },
        out: { type: "output.sheet", in: "body" },
      },
    });
    const control = compileGraphText(graphWithValidEvent);
    expect(control.graph).toBeUndefined();
    expect(control.issues.map((i) => `${i.code}:${i.path}`)).toEqual(["E_TYPE:nodes.body.w"]);
  });
});
