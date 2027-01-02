// R1: `pixel.resolve` ノード — 部位ローカル表面解決・ネガティブスペース保護・曲線対応ジャギー整形・時間軸安定化。

import type {
  CompiledSurfaceConfig,
  ResolveContourMode,
  ResolveInnerLineMode,
} from "../../graph/surface-types";
import { resolveSurfaceFrames } from "../../render/surfaceResolve";
import { defineNode, p, type NodeExecContext } from "../define";

function buildNodeSurfaceConfig(ctx: NodeExecContext): CompiledSurfaceConfig {
  const base = ctx.bool("useGraphSurface") ? ctx.graphSurface : undefined;
  const grammar = base?.grammar ?? ctx.styleResolveGrammar;
  const minCluster = ctx.hasParam("minCluster")
    ? ctx.int("minCluster")
    : base?.minClusterDefault ?? ctx.int("minCluster");
  const contourMode = ctx.hasParam("contourMode")
    ? (ctx.enumVal("contourMode") as ResolveContourMode)
    : base?.contourMode ?? grammar?.contour ?? (ctx.enumVal("contourMode") as ResolveContourMode);
  const innerLine = ctx.hasParam("innerLine")
    ? (ctx.enumVal("innerLine") as ResolveInnerLineMode)
    : base?.innerLine ?? (ctx.enumVal("innerLine") as ResolveInnerLineMode);
  const depthGap = ctx.hasParam("depthGap")
    ? ctx.int("depthGap")
    : base?.depthGap ?? ctx.int("depthGap");
  const light = ctx.hasParam("light")
    ? ctx.vec2("light")
    : base?.light ?? ctx.vec2("light");
  const outlineCol = ctx.hasParam("outlineColor") ? ctx.color("outlineColor") : null;
  const hysteresis = ctx.hasParam("hysteresis")
    ? ctx.number("hysteresis")
    : base?.temporal.hysteresis ?? ctx.number("hysteresis");
  const temporalEnabled = ctx.hasParam("hysteresis")
    ? hysteresis > 0.001
    : base ? base.temporal.enabled && hysteresis > 0.001 : hysteresis > 0.001;
  const restFactor = ctx.hasParam("restFactor")
    ? ctx.number("restFactor")
    : base?.restFactor ?? ctx.number("restFactor");

  return {
    enabled: true,
    minClusterDefault: minCluster,
    minClusterByPart: base?.minClusterByPart ?? new Map(),
    contourMode,
    innerLine,
    depthGap,
    light,
    ...(outlineCol && outlineCol[3] > 0 ? { outlineColor: outlineCol } : base?.outlineColor ? { outlineColor: base.outlineColor } : {}),
    features: base?.features ?? [],
    shapeRules: base?.shapeRules ?? [],
    acceptableShapes: base?.acceptableShapes ?? [],
    locks: base?.locks ?? [],
    restAreas: base?.restAreas ?? [],
    restFactor,
    ...(grammar ? { grammar } : {}),
    temporal: {
      enabled: temporalEnabled,
      hysteresis,
      loop: base?.temporal.loop ?? ctx.canvas.loop,
      dynamicParts: base?.temporal.dynamicParts ?? [],
    },
  };
}

export default defineNode({
  type: "pixel.resolve",
  temporal: true,
  summary:
    "部位ローカル表面解決を行う。部位・材質境界を越えない微小クラスタ統合、曲線対応の単調ジャギー整形、部位境界 2px での選択的輪郭・内部線、2 パス成分別時間軸ヒステリシスを一括適用し、グラフの surface 定義・共有スタイル resolveGrammar と連動する",
  inputs: {
    in: { doc: "表面解決を適用する入力画像" },
  },
  params: {
    minCluster: p.int({
      default: 3,
      min: 1,
      max: 12,
      hardMin: 1,
      hardMax: 32,
      doc: "同一部位・同一材質内で統合対象とする微小色クラスタの最小面積（px）",
    }),
    contourMode: p.enum({
      default: "selout",
      options: ["selout", "noOutline", "occlusionInkOnly", "uniform"] as const,
      doc: "外周輪郭の解決モード（selout=光源連動選択輪郭 / noOutline=輪郭なし / occlusionInkOnly=影側のみ / uniform=均一輪郭）",
    }),
    innerLine: p.enum({
      default: "depthGap",
      options: ["none", "depthGap", "partBoundary"] as const,
      doc: "内部線の発生条件（none=なし / depthGap=高さ段差 / partBoundary=部位境界）",
    }),
    depthGap: p.int({
      default: 48,
      min: 12,
      max: 160,
      hardMin: 8,
      hardMax: 240,
      doc: "innerLine=depthGap 時に内部線を引く高さマップ段差しきい値",
    }),
    light: p.vec2({
      default: [-1, -1],
      doc: "選択的輪郭の基準光源方向 [lx, ly]",
    }),
    outlineColor: p.color({
      default: "",
      optional: true,
      doc: "影側輪郭の明示色（省略時は各色の暗化色を自動算出）",
    }),
    hysteresis: p.number({
      default: 0.14,
      min: 0,
      max: 0.4,
      hardMin: 0,
      hardMax: 0.6,
      doc: "複数フレーム時の表面固定成分の明度ヒステリシスしきい値（0 で無効、発光・高光沢は自動除外）",
    }),
    restFactor: p.number({
      default: 1.5,
      min: 1,
      max: 3,
      hardMin: 1,
      hardMax: 4,
      doc: "surface.restAreas 対象部位の minCluster 倍率",
    }),
    useGraphSurface: p.bool({
      default: true,
      doc: "true のときグラフ最上位の surface（features / shapeRules / acceptableShapes / locks / restAreas）を継承する",
    }),
  },
  example: {
    in: "shaded",
    minCluster: 3,
    contourMode: "selout",
    innerLine: "depthGap",
    depthGap: 48,
    hysteresis: 0.14,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const cfg = buildNodeSurfaceConfig(ctx);
    return resolveSurfaceFrames([src], cfg, ctx.palette, ctx.activeClip).frames[0]!;
  },
  executeSequence(ctxs) {
    if (ctxs.length === 0) return [];
    const inputs = ctxs.map((c) => c.requireInput("in"));
    const cfgs = ctxs.map((c) => buildNodeSurfaceConfig(c));
    return resolveSurfaceFrames(inputs, cfgs, ctxs[0]!.palette, ctxs[0]!.activeClip).frames;
  },
});
