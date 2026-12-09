// Phase 11: draw.iconFrame — RPG スキル・インベントリ・ポートレート枠ノード（レア度装飾・クールダウン扇形ワイプ・選択光）。

import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const RARITY_COLORS: Readonly<Record<string, readonly [string, string, string]>> = {
  common: ["#5a6988", "#8b9bb4", "#c0cbdc"],
  uncommon: ["#265c42", "#3e8948", "#8cf07c"],
  rare: ["#294c8a", "#4a90e2", "#8ce4ff"],
  epic: ["#552a78", "#9b4dca", "#e39eff"],
  legendary: ["#8f4d12", "#f0b840", "#fff4b8"],
};

function hexToRgba(hex: string): readonly [number, number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 255];
}

export default defineNode({
  type: "draw.iconFrame",
  summary:
    "RPG のアイテム枠・スキル枠・対話ポートレート額縁を描く。装飾スタイル（ornate/stone/wood/crystal）・レア度カラー・時計回りクールダウンワイプ・選択時ハイライト閃光を 1 ノードで生成する",
  inputs: {
    in: { optional: true, doc: "省略可。指定すると枠の内側へアイコンやポートレート画像を自動で合成し、クールダウンワイプを前面に掛ける" },
  },
  params: {
    x: p.int({ default: 2, doc: "左端 X 座標（px）" }),
    y: p.int({ default: 2, doc: "上端 Y 座標（px）" }),
    w: p.int({ default: 24, min: 10, max: 128, hardMin: 8, hardMax: 256, doc: "枠全体の幅（px）" }),
    h: p.int({ default: 24, min: 10, max: 128, hardMin: 8, hardMax: 256, doc: "枠全体の高さ（px）" }),
    style: p.enum({
      default: "ornate",
      options: ["ornate", "stone", "wood", "crystal"] as const,
      doc: "ornate=四隅リベット＆角飾り付きRPG額縁 / stone=石彫り枠 / wood=木枠 / crystal=魔法結晶枠",
    }),
    rarity: p.enum({
      default: "legendary",
      options: ["common", "uncommon", "rare", "epic", "legendary"] as const,
      doc: "frameRamp 未指定時のレア度配色",
    }),
    frameRamp: p.ramp({ doc: '枠の明暗ランプ（省略時は rarity の自動配色）' }),
    bgColor: p.color({ default: "#1b1d33", doc: "枠内側の背景色" }),
    outlineColor: p.color({ default: "#120f1e", doc: "最外周 1px 輪郭色" }),
    cooldown: p.number({ default: 0, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "スキルクールダウン残量（0=使用可、0.01〜1.0=時計回りの市松ディザ暗幕）" }),
    selected: p.bool({ default: false, doc: "true にすると四隅に選択中のキラめきハイライトを点灯する" }),
  },
  example: {
    x: 4,
    y: 4,
    w: 24,
    h: 24,
    style: "ornate",
    rarity: "legendary",
    cooldown: 0.35,
    selected: true,
  },
  execute(ctx) {
    const inner = ctx.input("in");
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const out = new PixelBuffer(cw, ch);

    const x0 = ctx.int("x");
    const y0 = ctx.int("y");
    const fw = ctx.int("w");
    const fh = ctx.int("h");
    const style = ctx.enumVal("style") as "ornate" | "stone" | "wood" | "crystal";
    const rarity = ctx.enumVal("rarity") as keyof typeof RARITY_COLORS;
    const frameRamp = ctx.ramp("frameRamp");
    const bgCol = ctx.color("bgColor") ?? ([27, 29, 51, 255] as const);
    const outlineCol = ctx.color("outlineColor") ?? ([18, 15, 30, 255] as const);
    const cooldown = Math.max(0, Math.min(1, ctx.number("cooldown")));
    const selected = ctx.bool("selected");
    const t = ctx.evalCtx.t;

    const rHex = RARITY_COLORS[rarity] ?? RARITY_COLORS.legendary!;
    const rampCols =
      frameRamp.ramp && frameRamp.ramp.colors.length >= 2
        ? frameRamp.ramp.colors
        : rHex.map((h) => hexToRgba(h));
    const darkCol = pickRampTone(rampCols, 0.05);
    const midCol = pickRampTone(rampCols, 0.5);
    const hiCol = pickRampTone(rampCols, 0.98);
    const bgDark: readonly [number, number, number, number] = [
      Math.round(bgCol[0] * 0.72),
      Math.round(bgCol[1] * 0.72),
      Math.round(bgCol[2] * 0.78),
      255,
    ];

    const thick = style === "ornate" || style === "crystal" ? 3 : 2;
    const cx = x0 + fw * 0.5;
    const cy = y0 + fh * 0.5;

    // 1. 内側背景 + 任意入力画像の合成
    for (let ly = thick; ly < fh - thick; ly++) {
      for (let lx = thick; lx < fw - thick; lx++) {
        const px = x0 + lx;
        const py = y0 + ly;
        if (px < 0 || px >= cw || py < 0 || py >= ch) continue;
        const topEdge = ly === thick || lx === thick;
        out.setPixel(px, py, topEdge ? bgDark : bgCol, 0, 90, 1, false);
        if (inner) {
          const idx = py * cw + px;
          const p4 = idx * 4;
          if (inner.rgba[p4 + 3]! > 0) {
            out.rgba[p4] = inner.rgba[p4]!;
            out.rgba[p4 + 1] = inner.rgba[p4 + 1]!;
            out.rgba[p4 + 2] = inner.rgba[p4 + 2]!;
            out.rgba[p4 + 3] = inner.rgba[p4 + 3]!;
            out.rampId[idx] = inner.rampId[idx]!;
            out.heightMap[idx] = inner.heightMap[idx]!;
            out.layerId[idx] = inner.layerId[idx]!;
            out.flags[idx] = inner.flags[idx]!;
            out.emissiveMap[idx] = inner.emissiveMap[idx]!;
            out.specularMap[idx] = inner.specularMap[idx]!;
          }
        }
      }
    }

    // 2. クールダウン時計回り扇形ワイプ（完全不透明市松ディザ）
    if (cooldown > 0.005) {
      const wipeAngle = cooldown * Math.PI * 2;
      for (let ly = thick; ly < fh - thick; ly++) {
        for (let lx = thick; lx < fw - thick; lx++) {
          const px = x0 + lx;
          const py = y0 + ly;
          if (px < 0 || px >= cw || py < 0 || py >= ch) continue;
          // 12時方向（上）を 0 とした時計回り角度
          let ang = Math.atan2(px - cx, -(py - cy));
          if (ang < 0) ang += Math.PI * 2;
          if (ang <= wipeAngle && ((px + py) & 1) === 0) {
            const idx = py * cw + px;
            const p4 = idx * 4;
            out.rgba[p4] = Math.round(out.rgba[p4]! * 0.35 + outlineCol[0] * 0.65);
            out.rgba[p4 + 1] = Math.round(out.rgba[p4 + 1]! * 0.35 + outlineCol[1] * 0.65);
            out.rgba[p4 + 2] = Math.round(out.rgba[p4 + 2]! * 0.35 + outlineCol[2] * 0.65);
            out.emissiveMap[idx] = 0;
          }
        }
      }
    }

    // 3. 枠フレーム＆装飾
    const pulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 2);
    for (let ly = 0; ly < fh; ly++) {
      for (let lx = 0; lx < fw; lx++) {
        const px = x0 + lx;
        const py = y0 + ly;
        if (px < 0 || px >= cw || py < 0 || py >= ch) continue;
        const inInterior = lx >= thick && lx < fw - thick && ly >= thick && ly < fh - thick;
        if (inInterior) continue;

        const isOuterCorner = (lx === 0 || lx === fw - 1) && (ly === 0 || ly === fh - 1);
        if (isOuterCorner && style !== "stone") continue;

        const isOuter = lx === 0 || lx === fw - 1 || ly === 0 || ly === fh - 1;
        const isInnerRim = lx === thick - 1 || lx === fw - thick || ly === thick - 1 || ly === fh - thick;

        if (isOuter || (thick === 3 && isInnerRim && !(lx <= 2 && ly <= 2) && !(lx >= fw - 3 && ly <= 2) && !(lx <= 2 && ly >= fh - 3) && !(lx >= fw - 3 && ly >= fh - 3))) {
          out.setPixel(px, py, outlineCol, 0, 125, 2, false);
          continue;
        }

        const isCornerAccent =
          (lx <= 2 || lx >= fw - 3) && (ly <= 2 || ly >= fh - 3);
        const topOrLeft = ly < thick || lx < thick;
        let col = topOrLeft ? hiCol : darkCol;
        if (!isCornerAccent && style === "wood" && ((lx + ly) % 3 === 0)) col = midCol;
        if (isCornerAccent && style === "ornate") col = selected && pulse > 0.45 ? [255, 255, 240, 255] : hiCol;
        if (!isCornerAccent && !topOrLeft && (lx === fw - 2 || ly === fh - 2)) col = darkCol;
        else if (!isCornerAccent && (lx === 1 || ly === 1)) col = midCol;

        const idx = py * cw + px;
        out.setPixel(px, py, col, 0, isCornerAccent ? 225 : topOrLeft ? 195 : 155, 3, false);
        out.specularMap[idx] = isCornerAccent || style === "crystal" ? 220 : 120;
        if ((selected && isCornerAccent) || style === "crystal") {
          out.emissiveMap[idx] = selected ? Math.round(135 + pulse * 115) : 95;
        }
      }
    }

    return out;
  },
});
