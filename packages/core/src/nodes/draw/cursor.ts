// Phase 11: draw.cursor — RPG 選択カーソル・指差しポインタ・ターゲティング照準ノード。

import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const CURSOR_ARROW_7: readonly string[] = [
  "#......",
  "##.....",
  "#h#....",
  "#hh#...",
  "#h#....",
  "##.....",
  "#......",
];

const CURSOR_HAND_9: readonly string[] = [
  "..###....",
  ".#hhh##..",
  "#hhhhhh#.",
  "#hhmhhh#.",
  ".#mmmm#..",
  "..####...",
];

const CURSOR_RETICLE_9: readonly string[] = [
  "##.....##",
  "#.......#",
  "....h....",
  ".........",
  "..h...h..",
  ".........",
  "....h....",
  "#.......#",
  "##.....##",
];

export default defineNode({
  type: "draw.cursor",
  summary:
    "RPG コマンド選択用の矢印・指差しポインタ・四隅ブラケット・照準レティクルを描く。整数ドット単位の軽快な往復バウンス（bob）アニメーション付き",
  inputs: {},
  params: {
    x: p.int({ default: 4, doc: "基準 X 座標（px）" }),
    y: p.int({ default: 4, doc: "基準 Y 座標（px）" }),
    style: p.enum({
      default: "arrow",
      options: ["arrow", "hand", "brackets", "reticle"] as const,
      doc: "arrow=王道右向き三角 / hand=指差しグラブ / brackets=四隅選択枠 / reticle=ターゲティング照準",
    }),
    size: p.int({ default: 12, min: 7, max: 48, hardMin: 6, hardMax: 96, doc: "brackets モード時の枠サイズ（px）" }),
    bob: p.number({ default: 1.2, min: 0, max: 4, hardMin: 0, hardMax: 12, doc: "周期アニメーションの振幅（px、0 で静止）" }),
    ramp: p.ramp({ doc: 'カーソルの明暗ランプ（例: "@gold"）' }),
    color: p.color({ default: "#ffe46b", doc: "ramp 未指定時の色" }),
    outlineColor: p.color({ default: "#181425", doc: "外周 1px 輪郭色" }),
  },
  example: {
    x: 6,
    y: 12,
    style: "arrow",
    bob: 1.2,
    ramp: "@gold",
    outlineColor: "@ink",
  },
  execute(ctx) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const out = new PixelBuffer(cw, ch);

    const bx = ctx.int("x");
    const by = ctx.int("y");
    const style = ctx.enumVal("style") as "arrow" | "hand" | "brackets" | "reticle";
    const size = ctx.int("size");
    const bob = ctx.number("bob");
    const rampVal = ctx.ramp("ramp");
    const colParam = ctx.color("color") ?? ([255, 228, 107, 255] as const);
    const outlineCol = ctx.color("outlineColor") ?? ([24, 20, 37, 255] as const);

    const wave = Math.round(Math.sin(ctx.evalCtx.t * Math.PI * 2) * bob);
    const rampCols = rampVal.ramp?.colors;
    const hiCol = rampCols && rampCols.length >= 2 ? pickRampTone(rampCols, 1.0) : colParam;
    const midCol = rampCols && rampCols.length >= 2 ? pickRampTone(rampCols, 0.6) : colParam;
    const darkCol = rampCols && rampCols.length >= 2 ? pickRampTone(rampCols, 0.25) : outlineCol;

    const plot = (px: number, py: number, kind: "h" | "m" | "o") => {
      if (px < 0 || px >= cw || py < 0 || py >= ch) return;
      const idx = py * cw + px;
      if (kind === "o") {
        out.setPixel(px, py, outlineCol, 0, 140, 1, false);
      } else {
        out.setPixel(px, py, kind === "h" ? hiCol : midCol, 0, kind === "h" ? 235 : 195, 2, false);
        out.emissiveMap[idx] = kind === "h" ? 190 : 110;
        out.specularMap[idx] = 200;
      }
    };

    if (style === "brackets") {
      const pad = Math.max(0, wave);
      const s = size + pad * 2;
      const x0 = bx - pad;
      const y0 = by - pad;
      const arm = Math.max(2, Math.min(4, Math.floor(size / 4)));
      const corners: readonly [number, number, number, number][] = [
        [x0, y0, 1, 1],
        [x0 + s - 1, y0, -1, 1],
        [x0, y0 + s - 1, 1, -1],
        [x0 + s - 1, y0 + s - 1, -1, -1],
      ];
      for (const [cx, cy, dx, dy] of corners) {
        for (let i = 0; i < arm; i++) {
          plot(cx + dx * i, cy, i === 0 ? "h" : "m");
          plot(cx, cy + dy * i, i === 0 ? "h" : "m");
        }
      }
      return out;
    }

    const sprite = style === "hand" ? CURSOR_HAND_9 : style === "reticle" ? CURSOR_RETICLE_9 : CURSOR_ARROW_7;
    const ox = style === "reticle" ? bx : bx + wave;
    const oy = by;

    for (let ry = 0; ry < sprite.length; ry++) {
      const row = sprite[ry]!;
      for (let rx = 0; rx < row.length; rx++) {
        const chCell = row[rx];
        if (chCell === ".") continue;
        if (chCell === "#") {
          plot(ox + rx, oy + ry, style === "reticle" ? "m" : "o");
        } else if (chCell === "h") {
          plot(ox + rx, oy + ry, "h");
        } else if (chCell === "m") {
          plot(ox + rx, oy + ry, "m");
        }
      }
    }
    // reticle の暗縁補強なし・arrow/hand の輪郭はパターン内に組込済
    void darkCol;
    return out;
  },
});
