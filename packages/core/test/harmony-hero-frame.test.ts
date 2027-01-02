import {
  DEFAULT_HARMONY_THRESHOLDS,
  compileGraphText,
  renderGraphHarmonyPreset,
  selectHarmonyTierFromMetrics,
  type HarmonyReadabilityMetrics,
} from "../src/index";
import { describe, expect, it } from "vitest";

const HARMONY_GRAPH = {
  version: 1,
  canvas: { size: [32, 32], frames: 4, fps: 10, loop: true },
  palette: {
    steel: ["#22283d", "#5a6988", "#c0cbdc", "#ffffff"],
    crimson: ["#3e1e2e", "#a83244", "#f0786c"],
    gold: ["#5a3614", "#f0ae34", "#fff078"],
    eye: "#63e8ff",
  },
  drawings: {
    blade: {
      special_slash: { node: "blade_special", pivot: [22, 16], basePivot: [22, 16] },
    },
  },
  sockets: {
    hand: { pos: [20, 16] },
  },
  harmony: {
    presets: {
      finisher: {
        anchor: 2,
        criticalParts: ["eye", "blade"],
        exposures: [
          { part: "cape", range: [-2, 1], priority: 2 },
          { part: "blade", offset: 0, priority: 3 },
        ],
        locks: [{ part: "blade", kind: "socket", name: "hand", maxDriftPx: 2 }],
        specialDrawings: {
          blade: { drawing: "blade.special_slash" },
        },
        style: "woodblock",
        enterFrames: 2,
        holdFrames: 3,
        exitFrames: 3,
        dabrashi: "scanline",
        exitDeconstruct: true,
        seed: 9,
      },
    },
  },
  nodes: {
    // マントはフレームによって横に大きく広がる（背後レイヤー）
    cape_layer: {
      type: "draw.polygon",
      points: [
        [10, 12],
        [18, 12],
        [18, 28],
        ["round(4 + frame * 3)", 28],
      ],
      ramp: "@crimson",
      height: 110,
    },
    // 鎧は前面にありマントの一部を遮蔽する
    armor_layer: {
      type: "draw.rect",
      x: 11,
      y: 11,
      w: 9,
      h: 15,
      ramp: "@steel",
      height: 190,
    },
    eye_layer: {
      type: "draw.rect",
      x: 13,
      y: 13,
      w: 4,
      h: 1,
      color: "@eye",
      height: 245,
    },
    blade_base: {
      type: "draw.rect",
      x: 21,
      y: 8,
      w: 3,
      h: 14,
      ramp: "@steel",
      height: 220,
    },
    blade_special: {
      type: "draw.polygon",
      points: [
        [20, 12],
        [30, 8],
        [30, 16],
        [20, 18],
      ],
      ramp: "@gold",
      height: 240,
    },
    assembly: {
      type: "composite.layers",
      layers: [
        { in: "cape_layer", part: "cape" },
        { in: "armor_layer", part: "armor" },
        { in: "eye_layer", part: "eye" },
        { in: "blade_base", part: "blade" },
      ],
    },
    shaded: { type: "pixel.shade", in: "assembly", light: [-1, -1], material: "metal" },
    out: { type: "output.sheet", in: "shaded" },
  },
};

describe("E4: Temporal-Recomposed Harmony Hero-Frame Engine", () => {
  it("recomposes from pre-flattened composite.layers, applies specialDrawings, produces opaque integer stylization + exitDeconstruct", () => {
    const c = compileGraphText(JSON.stringify(HARMONY_GRAPH));
    expect(c.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(c.graph).toBeDefined();

    const r1 = renderGraphHarmonyPreset(c.graph!, "finisher", { includeStressAudit: true });
    const r2 = renderGraphHarmonyPreset(c.graph!, "finisher", { includeStressAudit: true });

    // 1 バイト決定論
    expect(r1.frames.length).toBe(8); // enter 2 + hold 3 + exit 3
    for (let i = 0; i < r1.frames.length; i++) {
      expect(r1.frames[i]!.rgba).toEqual(r2.frames[i]!.rgba);
      // 半透明ピクセルゼロ（alpha は 0 または 255 のみ）
      for (let p = 3; p < r1.frames[i]!.rgba.length; p += 4) {
        expect(r1.frames[i]!.rgba[p] === 0 || r1.frames[i]!.rgba[p] === 255).toBe(true);
      }
    }

    // cape はより広い露出フレーム（offset -2 -> frame 0）を採用していること
    expect(r1.chosenOffsets.cape).toBe(-2);
    // 通常ヒーローは fullHarmony
    expect(r1.tier).toBe("fullHarmony");
    // specialDrawings (blade_special) により specialRedrawn が recomposed と異なること
    expect(r1.specialRedrawn.rgba).not.toEqual(r1.recomposed.rgba);
    // exitDeconstruct により exit 最終フレームが rawAnchor に向かって復帰すること
    expect(r1.frames[r1.frames.length - 1]!.rgba).not.toEqual(r1.harmonyHold.rgba);

    // ストレス監査 5 ケースが 5 ティア全てを網羅していること
    const stressTiers = new Set((r1.stressCases ?? []).map((s) => s.tier));
    expect(stressTiers).toEqual(
      new Set(["fullHarmony", "localHarmony", "silhouette", "abstractImpact", "normalImpact"]),
    );
  });

  it("rejects invalid discriminated specialDrawings (both or neither keys)", () => {
    const both = {
      ...HARMONY_GRAPH,
      harmony: {
        presets: {
          bad: {
            specialDrawings: {
              blade: { drawing: "blade.special_slash", node: "blade_special" },
            },
          },
        },
      },
    };
    const neither = {
      ...HARMONY_GRAPH,
      harmony: {
        presets: {
          bad: {
            specialDrawings: {
              blade: {},
            },
          },
        },
      },
    };
    expect(compileGraphText(JSON.stringify(both)).issues.some((i) => i.severity === "error")).toBe(true);
    expect(compileGraphText(JSON.stringify(neither)).issues.some((i) => i.severity === "error")).toBe(true);
  });

  it("reaches every one of the 5 fallback tiers via selectHarmonyTierFromMetrics", () => {
    const cases: Array<[HarmonyReadabilityMetrics, string]> = [
      [{ heroAreaPx: 400, preclipAreaPx: 400, heroVisibility: 0.95, criticalPartVisibility: 1, edgeClipRatio: 0.02, overlapRatio: 0.05, contactDriftPx: 0 }, "fullHarmony"],
      [{ heroAreaPx: 400, preclipAreaPx: 400, heroVisibility: 0.72, criticalPartVisibility: 0.55, edgeClipRatio: 0.05, overlapRatio: 0.3, contactDriftPx: 0 }, "localHarmony"],
      [{ heroAreaPx: 400, preclipAreaPx: 400, heroVisibility: 0.5, criticalPartVisibility: 0.2, edgeClipRatio: 0.05, overlapRatio: 0.65, contactDriftPx: 0 }, "silhouette"],
      [{ heroAreaPx: 200, preclipAreaPx: 400, heroVisibility: 0.5, criticalPartVisibility: 0.8, edgeClipRatio: 0.5, overlapRatio: 0.1, contactDriftPx: 0 }, "abstractImpact"],
      [{ heroAreaPx: 10, preclipAreaPx: 10, heroVisibility: 0.9, criticalPartVisibility: 1, edgeClipRatio: 0, overlapRatio: 0, contactDriftPx: 0 }, "normalImpact"],
    ];
    for (const [m, expected] of cases) {
      expect(selectHarmonyTierFromMetrics(m, DEFAULT_HARMONY_THRESHOLDS)).toBe(expected);
    }
  });

  it("regressions: replays downstream outline/redlines, preserves subtract mode, rejects holdFrames=0, and naturally triggers occluded/clipped/micro tiers on real graphs", () => {
    // 1. holdFrames: 0 と半透明 palette はコンパイルエラー
    const badHold = {
      ...HARMONY_GRAPH,
      harmony: { presets: { f: { ...HARMONY_GRAPH.harmony.presets.finisher, holdFrames: 0 } } },
    };
    expect(compileGraphText(JSON.stringify(badHold)).issues.some((i) => i.severity === "error")).toBe(true);

    const badPal = {
      ...HARMONY_GRAPH,
      harmony: { presets: { f: { ...HARMONY_GRAPH.harmony.presets.finisher, palette: ["#11111180", "#444444", "#ffffff"] } } },
    };
    expect(compileGraphText(JSON.stringify(badPal)).issues.some((i) => i.severity === "error")).toBe(true);

    // 2. 下流 pixel.outline と composite.layers の subtract が再構成結果へ忠実にリプレイされること
    const subGraph = {
      ...HARMONY_GRAPH,
      nodes: {
        ...HARMONY_GRAPH.nodes,
        cutout: { type: "draw.rect", x: 14, y: 16, w: 3, h: 3, color: "#ffffff" },
        assembly: {
          type: "composite.layers",
          layers: [
            { in: "cape_layer", part: "cape" },
            { in: "armor_layer", part: "armor" },
            { in: "cutout", part: "cutout", mode: "subtract" },
            { in: "eye_layer", part: "eye" },
            { in: "blade_base", part: "blade" },
          ],
        },
        outlined: { type: "pixel.outline", in: "shaded", mode: "solid", color: "#080810" },
        out: { type: "output.sheet", in: "outlined" },
      },
    };
    const rSub = renderGraphHarmonyPreset(compileGraphText(JSON.stringify(subGraph)).graph!, "finisher");
    // cutout 中央 (15, 17) は subtract で透明抜けのまま維持される
    expect(rSub.recomposed.rgba[(17 * 32 + 15) * 4 + 3]).toBe(0);
    // 下流 pixel.outline の縁色 (#080810) が recomposed に存在する
    let hasOutline = false;
    for (let i = 0; i < rSub.recomposed.rgba.length; i += 4) {
      if (rSub.recomposed.rgba[i + 3] === 255 && rSub.recomposed.rgba[i] === 8 && rSub.recomposed.rgba[i + 1] === 8 && rSub.recomposed.rgba[i + 2] === 16) {
        hasOutline = true;
        break;
      }
    }
    expect(hasOutline).toBe(true);

    // 3. 実グラフで重度遮蔽 (silhouette)・極小ターゲット (normalImpact) に自然到達すること
    const occludedGraph = {
      ...HARMONY_GRAPH,
      nodes: {
        ...HARMONY_GRAPH.nodes,
        wall: { type: "draw.rect", x: 10, y: 8, w: 22, h: 20, color: "#333344" },
        assembly: {
          type: "composite.layers",
          layers: [
            { in: "armor_layer", part: "armor" },
            { in: "eye_layer", part: "eye" },
            { in: "blade_base", part: "blade" },
            { in: "wall", part: "occluder" },
          ],
        },
      },
    };
    const rOcc = renderGraphHarmonyPreset(compileGraphText(JSON.stringify(occludedGraph)).graph!, "finisher");
    expect(rOcc.metrics.overlapRatio).toBeGreaterThan(0.45);
    expect(rOcc.metrics.criticalPartVisibility).toBe(0);
    expect(rOcc.tier).toBe("silhouette");

    const microGraph = {
      version: 1,
      canvas: { size: [16, 16], frames: 2 },
      harmony: { presets: { m: { anchor: 0, enterFrames: 1, holdFrames: 2, exitFrames: 1 } } },
      nodes: {
        dot: { type: "draw.rect", x: 7, y: 7, w: 2, h: 2, color: "#ffffff" },
        out: { type: "output.sheet", in: "dot" },
      },
    };
    const rMicro = renderGraphHarmonyPreset(compileGraphText(JSON.stringify(microGraph)).graph!, "m");
    expect(rMicro.tier).toBe("normalImpact");
  });
});
