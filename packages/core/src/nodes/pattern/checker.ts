import { posMod } from "../../graph/hash";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "pattern.checker",
  summary: "シームレスな市松・ダイヤ・縞・斜めストライプ模様を描く。ダンジョン床タイル・布地・屋根瓦・金属の光沢帯マスクに使う",
  inputs: {},
  params: {
    mode: p.enum({
      default: "checker",
      options: ["checker", "diamond", "stripeH", "stripeV", "diag"],
      doc: "checker=市松、diamond=ひし形、stripeH=横縞、stripeV=縦縞、diag=45 度斜め縞",
    }),
    cellW: p.int({ default: 4, min: 1, max: 64, hardMin: 1, doc: "セルの幅または帯の周期（px）" }),
    cellH: p.int({ default: 4, min: 1, max: 64, hardMin: 1, doc: "セルの高さ（px）" }),
    colorA: p.color({ default: "#8b9bb4", doc: "模様 A の色（transparent で透過）" }),
    colorB: p.color({ default: "#5a6988", doc: "模様 B の色（transparent で透過）" }),
    rampA: p.ramp({ doc: "模様 A にランプを割り当てる場合に指定" }),
    rampB: p.ramp({ doc: "模様 B にランプを割り当てる場合に指定" }),
    bevel: p.bool({ default: false, doc: "true にすると各市松セルの縁にわずかなベベル高さを付ける" }),
    offset: p.vec2({ default: [0, 0], doc: "模様のずらし [x, y]（px）" }),
  },
  example: { mode: "checker", cellW: 8, cellH: 8, rampA: "@tileLight", rampB: "@tileDark", bevel: true },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const buf = new PixelBuffer(w, h);
    const mode = ctx.enumVal("mode");
    const cw = Math.max(1, ctx.int("cellW"));
    const ch = Math.max(1, ctx.int("cellH"));
    const rampA = ctx.ramp("rampA");
    const rampB = ctx.ramp("rampB");
    const colA = rampA.ramp ? pickRampTone(rampA.ramp.colors, 0.65) : (ctx.color("colorA") ?? [139, 155, 180, 255]);
    const colB = rampB.ramp ? pickRampTone(rampB.ramp.colors, 0.55) : (ctx.color("colorB") ?? [90, 105, 136, 255]);
    const bevel = ctx.bool("bevel");
    const [ox, oy] = ctx.vec2("offset");
    const dx = Math.round(ox);
    const dy = Math.round(oy);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sx = x + dx;
        const sy = y + dy;
        let isA = true;
        if (mode === "checker") {
          isA = ((Math.floor(sx / cw) + Math.floor(sy / ch)) & 1) === 0;
        } else if (mode === "stripeH") {
          isA = (Math.floor(sy / ch) & 1) === 0;
        } else if (mode === "stripeV") {
          isA = (Math.floor(sx / cw) & 1) === 0;
        } else if (mode === "diag") {
          isA = (Math.floor((sx + sy) / cw) & 1) === 0;
        } else if (mode === "diamond") {
          const lx = Math.abs(posMod(sx, cw * 2) - cw) / cw;
          const ly = Math.abs(posMod(sy, ch * 2) - ch) / ch;
          isA = lx + ly < 1.0;
        }
        const col = isA ? colA : colB;
        const rId = isA ? rampA.rampId : rampB.rampId;
        if (col[3] === 0) continue;

        let hv = isA ? 185 : 150;
        if (bevel && mode === "checker" && cw >= 3 && ch >= 3) {
          const lx = posMod(sx, cw);
          const ly = posMod(sy, ch);
          if (lx === 0 || ly === 0) hv += 24;
          else if (lx === cw - 1 || ly === ch - 1) hv -= 24;
        }
        buf.setPixel(x, y, col, rId, hv, isA ? 1 : 2, false);
      }
    }
    return buf;
  },
});
