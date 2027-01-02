// D2: 静止時の彫り込み紋様がそのまま未来の破断面・飛散破片・再編成フォーメーションになる「伏線破壊」VFX ノード。

import type { Rgba } from "../../graph/types";
import {
  buildFractureAuditData,
  buildFracturePlan,
  FRACTURE_FORMATIONS,
  FRACTURE_NEG_SPACES,
  FRACTURE_STYLES,
  renderFractureFrame,
  type FractureFormation,
  type FractureNegativeSpace,
  type FractureStyle,
} from "../../render/fractureEngrave";
import { defineNode, p } from "../define";

export default defineNode({
  type: "vfx.fractureEngrave",
  temporal: true,
  summary:
    "静止・待機状態の『彫り込み線／発光亀裂』がそのまま破壊時の破断面となり、フレーム 0 固定の破片グラフで穴ゼロ回転飛散・指定フォーメーション再編成まで一気通貫で行う伏線破壊ノード。",
  inputs: {
    in: { doc: "彫り線と破断対象となる入力画像ノード。" },
  },
  params: {
    pieces: p.int({
      default: 8,
      min: 2,
      max: 48,
      hardMin: 1,
      hardMax: 96,
      animatable: false,
      doc: "破片分割数（1..96、対象の不透明画素数へ自動安全クランプ）。",
    }),
    style: p.enum({
      default: "voronoi",
      options: FRACTURE_STYLES,
      doc: "破断面の分割スタイル（voronoi / crystal / radial / brick / organic）。",
    }),
    progress: p.number({
      default: 0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "破壊進行度（0=彫り線のみ・1px 原画一致、0..1=飛散・フォーメーション再編成）。",
    }),
    engraveDepth: p.number({
      default: 0.55,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "静止時の彫り込み線の暗さ・高さ溝の深さ（0..1）。",
    }),
    crackGlow: p.number({
      default: 0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "亀裂の発光強度（0..1）。RGBA と emissiveMap へ同時に書き込む。",
    }),
    crackColor: p.color({
      default: "#88eeff",
      doc: "発光亀裂の色（#rrggbb / @パレット）。",
    }),
    formation: p.enum({
      default: "scatter",
      options: FRACTURE_FORMATIONS,
      doc: "破壊後の破片目標フォーメーション（scatter / ring / arc / vShape / wall / orbit）。",
    }),
    spread: p.number({
      default: 12,
      min: 0,
      max: 64,
      hardMin: 0,
      hardMax: 128,
      doc: "破片の展開距離（px）。",
    }),
    spin: p.number({
      default: 45,
      min: -360,
      max: 360,
      hardMin: -720,
      hardMax: 720,
      doc: "破片ごとの最大回転角（度）。逆変換サンプリングにより 45° でも穴ゼロ。",
    }),
    negativeSpace: p.enum({
      default: "none",
      options: FRACTURE_NEG_SPACES,
      doc: "破片が避けるネガティブスペース領域（none / center / top / bottom / left / right）。",
    }),
    seed: p.int({
      default: 1,
      animatable: false,
      doc: "破片シードと回転方向の決定論シード。",
    }),
  },
  example: {
    in: "shield",
    pieces: 10,
    style: "crystal",
    progress: "max(0, (t - 0.3) / 0.7)",
    engraveDepth: 0.6,
    crackGlow: "min(1, t * 2)",
    crackColor: "#88eeff",
    formation: "ring",
    spread: 14,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const plan = buildFracturePlan(src, {
      pieces: ctx.int("pieces"),
      style: ctx.enumVal("style") as FractureStyle,
      formation: ctx.enumVal("formation") as FractureFormation,
      spread: ctx.number("spread"),
      negativeSpace: ctx.enumVal("negativeSpace") as FractureNegativeSpace,
      seed: ctx.int("seed"),
    });
    const crackCol = (ctx.color("crackColor") ?? [136, 238, 255, 255]) as Rgba;
    const frameParams = {
      progress: ctx.number("progress"),
      engraveDepth: ctx.number("engraveDepth"),
      crackGlow: ctx.number("crackGlow"),
      crackColor: crackCol,
      spin: ctx.number("spin"),
    };
    if (ctx.onAudit) {
      ctx.onAudit("fracture", buildFractureAuditData(ctx.nodeId, src, plan, frameParams));
    }
    return renderFractureFrame(src, plan, frameParams);
  },
  executeSequence(ctxs) {
    if (ctxs.length === 0) return [];
    const first = ctxs[0]!;
    const inputs = ctxs.map((c) => c.requireInput("in"));
    // 最初の非空フレームをアンカーに選ぶ（フレーム 0 が空でも破片グラフが機能する）
    let anchorFrame = inputs[0]!;
    for (const buf of inputs) {
      let hasOpaque = false;
      for (let i = 3; i < buf.rgba.length; i += 4) {
        if (buf.rgba[i]! > 0) {
          hasOpaque = true;
          break;
        }
      }
      if (hasOpaque) {
        anchorFrame = buf;
        break;
      }
    }
    // アニメ化された spread を全フレームで反映できるよう最大 spread でフォーメーション基準を構築
    let maxSpread = 0;
    for (const c of ctxs) {
      const sp = Math.max(0, c.number("spread"));
      if (sp > maxSpread) maxSpread = sp;
    }
    const plan = buildFracturePlan(anchorFrame, {
      pieces: first.int("pieces"),
      style: first.enumVal("style") as FractureStyle,
      formation: first.enumVal("formation") as FractureFormation,
      spread: maxSpread,
      negativeSpace: first.enumVal("negativeSpace") as FractureNegativeSpace,
      seed: first.int("seed"),
    });

    const firstCrack = (first.color("crackColor") ?? [136, 238, 255, 255]) as Rgba;
    if (first.onAudit) {
      first.onAudit(
        "fracture",
        buildFractureAuditData(first.nodeId, anchorFrame, plan, {
          engraveDepth: first.number("engraveDepth"),
          crackGlow: Math.max(0.5, first.number("crackGlow")),
          crackColor: firstCrack,
          spin: first.number("spin"),
        }),
      );
    }

    return ctxs.map((ctx, idx) => {
      const fSpread = Math.max(0, ctx.number("spread"));
      const spreadScale = plan.baseSpread > 0 ? fSpread / plan.baseSpread : 0;
      return renderFractureFrame(inputs[idx]!, plan, {
        progress: ctx.number("progress"),
        engraveDepth: ctx.number("engraveDepth"),
        crackGlow: ctx.number("crackGlow"),
        crackColor: (ctx.color("crackColor") ?? [136, 238, 255, 255]) as Rgba,
        spin: ctx.number("spin"),
        spreadScale,
      });
    });
  },
});
