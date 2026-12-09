import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "draw.nineSlice",
  summary: "9-slice UI パネル・ウィンドウ・ボタン枠を整数グリッドで生成する。角スタイル・ベベル・縁取り・四隅リベットに対応",
  inputs: {},
  params: {
    x: p.int({ default: 0, min: 0, max: 512, doc: "左上 X 座標（px）" }),
    y: p.int({ default: 0, min: 0, max: 512, doc: "左上 Y 座標（px）" }),
    w: p.int({ default: 0, min: 0, max: 512, hardMin: 0, doc: "幅（px）。0 のときキャンバス幅いっぱい" }),
    h: p.int({ default: 0, min: 0, max: 512, hardMin: 0, doc: "高さ（px）。0 のときキャンバス高さいっぱい" }),
    slice: p.int({ default: 5, min: 2, max: 24, hardMin: 2, hardMax: 64, doc: "9-slice の四隅マージン（px）。角装飾のサイズ基準" }),
    borderPx: p.int({ default: 2, min: 1, max: 12, hardMin: 1, hardMax: 32, doc: "外枠リムの太さ（px）" }),
    cornerStyle: p.enum({
      default: "chamfer",
      options: ["square", "chamfer", "round", "ornate"] as const,
      doc: "角の形状（square: 直角、chamfer: 1px 面取り、round: 2px 角丸、ornate: 装飾角＋リベット）",
    }),
    bevelStyle: p.enum({
      default: "raised",
      options: ["raised", "inset", "flat"] as const,
      doc: "高さマップの立体方向（raised: 枠が盛り上がる、inset: 内側が凹む、flat: 平坦）",
    }),
    frameRamp: p.ramp({ default: "", doc: "外枠リムの明暗ランプ（\"@gold\" 等）" }),
    fillRamp: p.ramp({ default: "", doc: "内側パネルの明暗ランプ（\"@panel\" 等。省略時は fillColor または frameRamp）" }),
    frameColor: p.color({ default: "#c0cbdc", optional: true, doc: "frameRamp 未指定時の外枠単色" }),
    fillColor: p.color({ default: "#262b44", optional: true, doc: "内側パネルの単色（fillRamp 指定時はそちらを優先）" }),
    outlineColor: p.color({ default: "", optional: true, doc: "最外周 1px の縁取り色（\"@ink\" 等）" }),
    innerOutlineColor: p.color({ default: "", optional: true, doc: "外枠と内側の境界 1px 線色（\"@ink\" 等）" }),
    rivetColor: p.color({ default: "", optional: true, doc: "cornerStyle=ornate 時に四隅へ打つリベット色（省略時はハイライト扱い）" }),
  },
  example: {
    slice: 6,
    borderPx: 3,
    cornerStyle: "ornate",
    bevelStyle: "raised",
    frameRamp: "@gold",
    fillRamp: "@panel",
    outlineColor: "@ink",
    innerOutlineColor: "@ink",
  },
  execute(ctx) {
    const out = new PixelBuffer(ctx.canvas.width, ctx.canvas.height);
    const x0 = ctx.int("x");
    const y0 = ctx.int("y");
    const wParam = ctx.int("w");
    const hParam = ctx.int("h");
    const w = wParam > 0 ? wParam : Math.max(4, ctx.canvas.width - x0);
    const h = hParam > 0 ? hParam : Math.max(4, ctx.canvas.height - y0);
    const slice = ctx.int("slice");
    const borderPx = ctx.int("borderPx");
    const cornerStyle = ctx.enumVal("cornerStyle") as "square" | "chamfer" | "round" | "ornate";
    const bevelStyle = ctx.enumVal("bevelStyle") as "raised" | "inset" | "flat";

    const frameRampVal = ctx.ramp("frameRamp");
    const fillRampVal = ctx.ramp("fillRamp");
    const frameColorParam = ctx.color("frameColor") ?? ([192, 203, 220, 255] as const);
    const fillColorParam = ctx.color("fillColor") ?? ([38, 43, 68, 255] as const);
    const outlineColor = ctx.color("outlineColor");
    const innerOutlineColor = ctx.color("innerOutlineColor");
    const rivetColor = ctx.color("rivetColor");

    const frameRampId = frameRampVal.rampId;
    const frameCol: Rgba = frameRampVal.ramp
      ? frameRampVal.ramp.colors[Math.floor(frameRampVal.ramp.colors.length / 2)]!
      : frameColorParam;

    const fillRampId = fillRampVal.rampId;
    const fillCol: Rgba = fillRampVal.ramp
      ? fillRampVal.ramp.colors[Math.floor(fillRampVal.ramp.colors.length / 2)]!
      : fillColorParam;

    const hasOutline = outlineColor !== null;
    const outerOffset = hasOutline ? 1 : 0;
    const innerEdgeStart = outerOffset + borderPx;
    const hasInnerLine = innerOutlineColor !== null;
    const fillStart = innerEdgeStart + (hasInnerLine ? 1 : 0);

    const isCutout = (lx: number, ly: number): boolean => {
      const dx = Math.min(lx, w - 1 - lx);
      const dy = Math.min(ly, h - 1 - ly);
      if (cornerStyle === "square") return false;
      if (cornerStyle === "chamfer" || cornerStyle === "ornate") {
        return dx === 0 && dy === 0;
      }
      // round: 2px 角丸
      return dx + dy <= 1;
    };

    for (let ly = 0; ly < h; ly++) {
      for (let lx = 0; lx < w; lx++) {
        if (isCutout(lx, ly)) continue;

        const px = x0 + lx;
        const py = y0 + ly;
        const dL = lx;
        const dR = w - 1 - lx;
        const dT = ly;
        const dB = h - 1 - ly;
        const dEdge = Math.min(dL, dR, dT, dB);

        // 外周 1px 輪郭（カットアウト直隣も含める）
        const touchesCutout =
          (lx > 0 && isCutout(lx - 1, ly)) ||
          (lx + 1 < w && isCutout(lx + 1, ly)) ||
          (ly > 0 && isCutout(lx, ly - 1)) ||
          (ly + 1 < h && isCutout(lx, ly + 1));

        if (hasOutline && (dEdge === 0 || touchesCutout)) {
          out.setPixel(px, py, outlineColor!, 0, 52, 1, false);
          continue;
        }

        // 外枠リム領域（ornate のときは四隅を slice 幅まで広げる）
        const inOrnateCorner =
          cornerStyle === "ornate" &&
          Math.min(dL, dR) < slice &&
          Math.min(dT, dB) < slice &&
          Math.min(dL, dR) + Math.min(dT, dB) <= slice + 1;

        if (dEdge < innerEdgeStart || inOrnateCorner) {
          // ornate 四隅リベット
          if (cornerStyle === "ornate") {
            const rx = outerOffset + Math.max(1, Math.floor(borderPx / 2));
            const ry = rx;
            const atRivet =
              (lx === rx || lx === w - 1 - rx) && (ly === ry || ly === h - 1 - ry);
            if (atRivet) {
              if (rivetColor) {
                out.setPixel(px, py, rivetColor, 0, 250, 1, false);
              } else {
                out.setPixel(px, py, frameCol, frameRampId, 252, 1, false);
              }
              continue;
            }
          }

          // ベベル高さ（上左が明るく下右が暗くなるように傾斜）
          let hv = 180;
          if (bevelStyle === "raised") {
            const topLeft = dT <= dB && dL <= dR;
            const topOrLeft = dT < innerEdgeStart || dL < innerEdgeStart;
            const bottomOrRight = dB < innerEdgeStart || dR < innerEdgeStart;
            if (topOrLeft && !bottomOrRight) hv = 236;
            else if (bottomOrRight && !topOrLeft) hv = 112;
            else hv = topLeft ? 220 : 140;
          } else if (bevelStyle === "inset") {
            const topOrLeft = dT < innerEdgeStart || dL < innerEdgeStart;
            const bottomOrRight = dB < innerEdgeStart || dR < innerEdgeStart;
            if (topOrLeft && !bottomOrRight) hv = 112;
            else if (bottomOrRight && !topOrLeft) hv = 232;
            else hv = 160;
          }
          out.setPixel(px, py, frameCol, frameRampId, hv, 1, false);
          continue;
        }

        // 内枠 1px 溝線
        if (hasInnerLine && dEdge < fillStart) {
          out.setPixel(px, py, innerOutlineColor!, 0, 72, 1, false);
          continue;
        }

        // 内側パネル面（微細な上→下グラデーション高さ）
        const vy = h > fillStart * 2 ? (ly - fillStart) / Math.max(1, h - fillStart * 2 - 1) : 0.5;
        const innerH = bevelStyle === "flat" ? 150 : Math.round(168 - vy * 28);
        out.setPixel(px, py, fillCol, fillRampId, innerH, 1, false);
      }
    }

    return out;
  },
});
