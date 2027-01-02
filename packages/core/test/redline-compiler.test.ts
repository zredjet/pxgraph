import {
  analyzeRedlineGraph,
  attachRedlineCritique,
  compileGraphText,
  critiqueRender,
  disablePromotedPatchNodesInGraph,
  refineProposalWithRejections,
  renamePaletteEntry,
  renderGraph,
  upsertRedlineCorrectionInGraph,
  upsertRedlineCorrectionInStyle,
} from "../src/index";
import { describe, expect, it } from "vitest";

const BASE_GRAPH = {
  version: 1,
  canvas: { size: [16, 16], frames: 2, fps: 8, loop: true },
  palette: {
    steel: ["#22283d", "#4b5878", "#8395b2", "#c3d0e2", "#ffffff"],
    gold: ["#5a3614", "#b06c1e", "#f0ae34", "#fff078"],
    eye: "#63e8ff",
  },
  nodes: {
    body: { type: "draw.rect", x: 3, y: 4, w: 10, h: 10, ramp: "@steel", height: 180 },
    helm: { type: "draw.rect", x: 4, y: 2, w: 8, h: 4, ramp: "@gold", height: 220 },
    assembly: {
      type: "composite.layers",
      layers: [
        { in: "body", part: "armor" },
        { in: "helm", part: "helm" },
      ],
    },
    shaded: { type: "pixel.shade", in: "assembly", light: [-1, -1], material: "metal" },
    out: { type: "output.sheet", in: "shaded" },
  },
};

describe("E1: Provenance-Traced Multi-Layer Redline Compiler", () => {
  it("keeps correction-only graphs separated from surface.enabled cluster merging", () => {
    const plain = compileGraphText(JSON.stringify(BASE_GRAPH));
    expect(plain.graph).toBeDefined();
    expect(plain.graph!.recordSurface).toBeUndefined();
    expect(plain.graph!.surface).toBeUndefined();

    const withRule = {
      ...BASE_GRAPH,
      redlines: {
        maxRules: 40,
        corrections: [
          {
            id: "lift_helm",
            scope: "asset-part",
            match: { part: "helm", rampStep: [1, 4] },
            action: { kind: "rampShift", delta: 1 },
          },
        ],
      },
    };
    const c = compileGraphText(JSON.stringify(withRule));
    expect(c.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(c.graph).toBeDefined();
    expect(c.graph!.recordSurface).toBe(true);
    expect(c.graph!.surface).toBeUndefined();

    const rPlain = renderGraph(plain.graph!);
    const rRule = renderGraph(c.graph!);
    expect(rRule.redlineReport).toBeDefined();
    expect(rRule.redlineReport!.appliedPixels).toBeGreaterThan(0);
    expect(rRule.redlineReport!.errors).toEqual([]);

    // 部位 "armor" は surface.enabled 未有効のため 1px も不本意なクラスタ統合を受けない
    let armorDiffs = 0;
    for (let y = 7; y <= 13; y++) {
      for (let x = 3; x <= 12; x++) {
        const p = (y * 16 + x) * 4;
        if (
          rPlain.frames[0]!.rgba[p] !== rRule.frames[0]!.rgba[p] ||
          rPlain.frames[0]!.rgba[p + 1] !== rRule.frames[0]!.rgba[p + 1] ||
          rPlain.frames[0]!.rgba[p + 2] !== rRule.frames[0]!.rgba[p + 2]
        ) {
          armorDiffs++;
        }
      }
    }
    expect(armorDiffs).toBe(0);
  });

  it("resolves style-level corrections after effective palette and supports renamePaletteEntry", () => {
    const styleJson = JSON.stringify({
      version: 1,
      palette: {
        accent: "#ffaa00",
      },
      redlineMaxRules: 20,
      corrections: [
        {
          id: "style_helm_accent",
          scope: "style-global",
          match: { part: "helm", relPos: [0, 0] },
          action: { kind: "setColor", color: "@accent" },
        },
      ],
    });
    const childGraph = {
      ...BASE_GRAPH,
      style: "./pxgraph.style.json",
      palette: {
        ...BASE_GRAPH.palette,
        accent: "#11ccff", // グラフ側パレット上書きが赤入れにも反映されること
      },
    };
    const comp = compileGraphText(JSON.stringify(childGraph), {
      loadStyle: () => styleJson,
      assetId: "duelist_test",
    });
    expect(comp.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(comp.graph).toBeDefined();
    const res = renderGraph(comp.graph!);
    const p = (2 * 16 + 4) * 4;
    expect([res.frames[0]!.rgba[p], res.frames[0]!.rgba[p + 1], res.frames[0]!.rgba[p + 2]]).toEqual([0x11, 0xcc, 0xff]);

    // renamePaletteEntry が redlines 内の @palette / @ramp[i] 参照も追随更新すること
    const renamed = renamePaletteEntry(
      JSON.stringify(
        {
          ...BASE_GRAPH,
          redlines: {
            corrections: [
              {
                id: "r1",
                scope: "asset-part",
                match: { part: "helm" },
                action: { kind: "setColor", color: "@gold[3]" },
                goldenPins: [{ frame: 0, x: 5, y: 2, expected: "@gold[3]" }],
              },
            ],
          },
        },
        null,
        2,
      ),
      "gold",
      "amber",
    );
    expect(renamed).toContain('"@amber[3]"');
    expect(renamed).not.toContain('"@gold[3]"');
  });

  it("enforces single-pass execution, 4-tier scope dominance, same-scope E_REDLINE_CONFLICT, and goldenPins regression", () => {
    // 1. 単一パス（カスケード禁止）＋ 4 段階スコープ優先（frame-pin > asset-part）
    const scopedGraph = {
      ...BASE_GRAPH,
      redlines: {
        corrections: [
          {
            id: "low_scope",
            scope: "asset-part",
            match: { part: "helm", relPos: [1, 1] },
            action: { kind: "setColor", color: "#ff0000" },
          },
          {
            id: "high_scope",
            scope: "frame-pin",
            match: { part: "helm", frame: 0, relPos: [1, 1] },
            action: { kind: "setColor", color: "#00ff00" },
            goldenPins: [
              { frame: 0, x: 5, y: 3, expected: "#00ff00" },
              // 別クリップ用のピンは現クリップでは無視される
              { clip: "other_clip", frame: 0, x: 5, y: 3, expected: "#0000ff" },
            ],
          },
        ],
      },
    };
    const c1 = compileGraphText(JSON.stringify(scopedGraph));
    expect(c1.graph).toBeDefined();
    const r1 = renderGraph(c1.graph!);
    expect(r1.redlineReport!.conflicts).toEqual([]);
    expect(r1.redlineReport!.pinFailures).toEqual([]);
    const p = (3 * 16 + 5) * 4;
    expect([r1.frames[0]!.rgba[p], r1.frames[0]!.rgba[p + 1], r1.frames[0]!.rgba[p + 2]]).toEqual([0, 255, 0]);
    // frame 1 では high_scope は不一致なので low_scope の赤になる
    expect([r1.frames[1]!.rgba[p], r1.frames[1]!.rgba[p + 1], r1.frames[1]!.rgba[p + 2]]).toEqual([255, 0, 0]);

    // 2. 同スコープ競合 -> E_REDLINE_CONFLICT
    const conflictGraph = {
      ...BASE_GRAPH,
      redlines: {
        corrections: [
          {
            id: "rule_a",
            scope: "asset-part",
            match: { part: "helm", relPos: [1, 1] },
            action: { kind: "setColor", color: "#ff0000" },
          },
          {
            id: "rule_b",
            scope: "asset-part",
            match: { part: "helm", relPos: [1, 1] },
            action: { kind: "setColor", color: "#0000ff" },
          },
        ],
      },
    };
    const c2 = compileGraphText(JSON.stringify(conflictGraph));
    const r2 = renderGraph(c2.graph!);
    expect(r2.redlineReport!.conflicts.length).toBeGreaterThan(0);
    expect(r2.redlineReport!.errors.some((e) => e.code === "E_REDLINE_CONFLICT")).toBe(true);

    // 3. 回帰ピン失敗 -> E_REDLINE_REGRESSION & critique 減点統合
    const pinFailGraph = {
      ...BASE_GRAPH,
      redlines: {
        corrections: [
          {
            id: "rule_pin_fail",
            scope: "asset-part",
            match: { part: "helm", relPos: [1, 1] },
            action: { kind: "setColor", color: "#ff0000" },
            goldenPins: [{ frame: 0, x: 5, y: 3, expected: "#00ff00" }],
          },
        ],
      },
    };
    const c3 = compileGraphText(JSON.stringify(pinFailGraph));
    const r3 = renderGraph(c3.graph!);
    expect(r3.redlineReport!.pinFailures.length).toBe(1);
    expect(r3.redlineReport!.errors.some((e) => e.code === "E_REDLINE_REGRESSION")).toBe(true);

    const crit = attachRedlineCritique(critiqueRender(c3.graph!, r3, c3.issues), c3.graph!, r3);
    expect(crit.redline?.status).toBe("fail");
    expect(crit.redline?.pinFailureCount).toBe(1);
    expect(crit.findings.some((f) => f.code === "E_REDLINE_REGRESSION")).toBe(true);
  });

  it("decomposes pixel.patch into 3 blame layers, produces boundary samples, refines rejections, and performs CST writeback", () => {
    const patchedGraph = {
      ...BASE_GRAPH,
      nodes: {
        ...BASE_GRAPH.nodes,
        hand: {
          type: "pixel.patch",
          in: "shaded",
          pixels: [
            [11, 5, "@gold[3]"],
            [10, 5, "@gold[3]"],
            [1, 1, "@eye"], // 透明領域への追加 -> silhouette 層
          ],
        },
        out: { type: "output.sheet", in: "hand" },
      },
    };
    const rawText = JSON.stringify(patchedGraph, null, 2) + "\n";
    const c = compileGraphText(rawText);
    expect(c.graph).toBeDefined();
    const analysis = analyzeRedlineGraph(c.graph!);
    expect(analysis.patchNodeIds).toEqual(["hand"]);
    expect(analysis.layerCounts.tone).toBeGreaterThan(0);
    expect(analysis.layerCounts.silhouette).toBeGreaterThan(0);
    expect(analysis.proposals.length).toBeGreaterThanOrEqual(2);
    // 上流優先ソート（priority 昇順）
    expect(analysis.proposals[0]!.priority).toBeLessThanOrEqual(analysis.proposals[1]!.priority);
    expect(analysis.proposals[0]!.boundarySamples.length).toBeGreaterThan(0);

    // 却下サンプルから exclude を追記
    const refined = refineProposalWithRejections(analysis.proposals[0]!, [1]);
    expect(refined).toBeDefined();
    expect(refined!.match.exclude?.length).toBe(1);

    // CST 書戻し＋昇格済み pixel.patch の disabled 化
    const withRule = upsertRedlineCorrectionInGraph(rawText, refined!);
    const neutralized = disablePromotedPatchNodesInGraph(withRule, analysis.patchNodeIds);
    expect(neutralized).toContain('"redlines"');
    expect(neutralized).toContain('"disabled": true');
    const recompiled = compileGraphText(neutralized);
    expect(recompiled.issues.filter((i) => i.severity === "error")).toEqual([]);

    const styleWritten = upsertRedlineCorrectionInStyle('{\n  "version": 1\n}\n', refined!);
    expect(styleWritten).toContain('"corrections"');
    expect(styleWritten).toContain(refined!.id);
  });

  it("regressions: selective patch pruning preserves unrelated manual pixels, part-relative reject excludes pixel, tombstones & opaque validation work", () => {
    // 1. 複数部位にまたがる pixel.patch で 1 部位のみ昇格しても他部位の手直しは破壊されない
    const multiPatch = {
      ...BASE_GRAPH,
      nodes: {
        ...BASE_GRAPH.nodes,
        hand: {
          type: "pixel.patch",
          in: "shaded",
          pixels: [
            [11, 5, "@gold[3]"], // helm (tone)
            [1, 1, "@eye"], // transparent -> silhouette
          ],
        },
        out: { type: "output.sheet", in: "hand" },
      },
    };
    const raw = JSON.stringify(multiPatch, null, 2) + "\n";
    const c = compileGraphText(raw);
    const analysis = analyzeRedlineGraph(c.graph!);
    const silProp = analysis.proposals.find((p) => p.layer === "silhouette")!;
    expect(silProp).toBeDefined();
    expect(silProp.coveredPixels && silProp.coveredPixels.length).toBeGreaterThan(0);

    // refineProposalWithRejections が part 相対 relPos を exclude へ書き、適用時に該当画素を実際に除外すること
    const toneProp = analysis.proposals.find((p) => p.layer === "tone")!;
    const s0 = toneProp.boundarySamples[0]!;
    const refinedTone = refineProposalWithRejections(toneProp, [s0.index])!;
    expect(refinedTone.match.exclude?.[0]?.relPos).toEqual(s0.relPos);
    const withExcl = upsertRedlineCorrectionInGraph(JSON.stringify(BASE_GRAPH), refinedTone);
    const rBase = renderGraph(compileGraphText(JSON.stringify(BASE_GRAPH)).graph!);
    const rExcl = renderGraph(compileGraphText(withExcl).graph!);
    const ep = (s0.y * 16 + s0.x) * 4;
    expect(Array.from(rExcl.frames[s0.frame]!.rgba.slice(ep, ep + 4))).toEqual(
      Array.from(rBase.frames[s0.frame]!.rgba.slice(ep, ep + 4)),
    );

    // 2. トゥームストーン disabled: true で継承スタイル規則を無効化できること
    const styleWithRule = JSON.stringify({
      version: 1,
      corrections: [
        {
          id: "global_helm_red",
          scope: "style-global",
          match: { part: "helm", relPos: [0, 0] },
          action: { kind: "setColor", color: "#ff0000" },
        },
      ],
    });
    const tombGraph = {
      ...BASE_GRAPH,
      style: "./style.json",
      redlines: {
        corrections: [{ id: "global_helm_red", disabled: true }],
      },
    };
    const cTomb = compileGraphText(JSON.stringify(tombGraph), { loadStyle: () => styleWithRule });
    expect(cTomb.issues.filter((i) => i.severity === "error")).toEqual([]);
    const rTomb = renderGraph(cTomb.graph!);
    const hp = (2 * 16 + 4) * 4;
    expect([rTomb.frames[0]!.rgba[hp], rTomb.frames[0]!.rgba[hp + 1], rTomb.frames[0]!.rgba[hp + 2]]).not.toEqual([255, 0, 0]);

    // 3. 半透明カラーの setColor / fill はコンパイルエラー
    const semiRule = {
      ...BASE_GRAPH,
      redlines: {
        corrections: [
          {
            id: "bad_alpha",
            scope: "asset-part",
            match: { part: "helm" },
            action: { kind: "setColor", color: "#ff000080" },
          },
        ],
      },
    };
    expect(compileGraphText(JSON.stringify(semiRule)).issues.some((i) => i.severity === "error")).toBe(true);

    // 4. renamePaletteEntry が match.asset など非色フィールドを壊さないこと
    const renamed = renamePaletteEntry(
      JSON.stringify(
        {
          ...BASE_GRAPH,
          redlines: {
            corrections: [
              {
                id: "r_asset",
                scope: "asset-part",
                match: { asset: "@gold", part: "helm" },
                action: { kind: "setColor", color: "@gold[2]" },
              },
            ],
          },
        },
        null,
        2,
      ),
      "gold",
      "amber",
    );
    expect(renamed).toContain('"asset": "@gold"');
    expect(renamed).toContain('"color": "@amber[2]"');
  });
});
