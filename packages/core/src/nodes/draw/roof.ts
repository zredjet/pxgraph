import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const DEFAULT_ROOF: readonly Rgba[] = [
  [82, 34, 48, 255],
  [136, 48, 60, 255],
  [192, 74, 78, 255],
  [234, 134, 114, 255],
];

const DEFAULT_TRIM: readonly Rgba[] = [
  [66, 44, 34, 255],
  [118, 78, 52, 255],
  [172, 122, 78, 255],
];

export default defineNode({
  type: "draw.roof",
  summary:
    "RPG 建築用の瓦・シングル・わらぶき・スレート屋根を 1 ノードで描く。切妻（gable）・寄棟（hip）・反り破風（pagoda）・2:1 アイソメ（iso）に対応し、段差瓦の高さマップにより pixel.shade と 2D 法線マップが立体的に効く",
  inputs: {},
  params: {
    x: p.int({ default: 4, doc: "屋根の左端 X 座標（px）" }),
    y: p.int({ default: 4, doc: "屋根の上端（棟）Y 座標（px）" }),
    w: p.int({ default: 40, min: 8, max: 192, hardMin: 6, hardMax: 256, doc: "屋根の全幅（px）" }),
    h: p.int({ default: 18, min: 5, max: 96, hardMin: 4, hardMax: 192, doc: "屋根の高さ（px）" }),
    style: p.enum({
      default: "tile",
      options: ["tile", "shingle", "thatch", "slate"],
      doc: "tile=丸瓦・洋瓦 / shingle=互い違い木板シングル / thatch=わらぶき束 / slate=石板スレート",
    }),
    shape: p.enum({
      default: "hip",
      options: ["gable", "hip", "pagoda", "iso"],
      doc: "gable=三角切妻屋根 / hip=台形寄棟屋根 / pagoda=反り軒の和風・東洋屋根 / iso=2:1 アイソメ三角屋根",
    }),
    ramp: p.ramp({ doc: '屋根材のパレットランプ（例: "@roof"）。pixel.shade と連動' }),
    trimRamp: p.ramp({ doc: '棟木・破風板・軒枠のパレットランプ（例: "@wood"）。省略時は trimColor / 既定木色' }),
    trimColor: p.color({ default: "", optional: true, doc: "棟木・軒トリムの単色指定（trimRamp 未指定時）" }),
    rowH: p.int({ default: 3, min: 2, max: 8, hardMin: 2, hardMax: 16, animatable: false, doc: "瓦・シングルの 1 段の縦ピッチ（px）" }),
    ridgeHeight: p.int({ default: 2, min: 0, max: 6, hardMin: 0, hardMax: 12, doc: "頂上の棟キャップの厚み（px。0 でなし）" }),
    seed: p.int({ default: 3, min: 0, max: 9999, animatable: false, doc: "瓦・わらの微妙なばらつきシード" }),
  },
  example: {
    x: 4,
    y: 4,
    w: 40,
    h: 18,
    style: "tile",
    shape: "hip",
    ramp: "@roof",
    trimRamp: "@wood",
  },
  execute(ctx) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const out = new PixelBuffer(cw, ch);

    const x0 = ctx.int("x");
    const y0 = ctx.int("y");
    const ww = ctx.int("w");
    const hh = ctx.int("h");
    const style = ctx.enumVal("style") as "tile" | "shingle" | "thatch" | "slate";
    const shape = ctx.enumVal("shape") as "gable" | "hip" | "pagoda" | "iso";
    const rampVal = ctx.ramp("ramp");
    const trimRampVal = ctx.ramp("trimRamp");
    const trimColor = ctx.color("trimColor");
    const rowH = ctx.int("rowH");
    const ridgeH = ctx.int("ridgeHeight");
    const seed = ctx.int("seed");

    const colors: readonly Rgba[] =
      rampVal.ramp && rampVal.ramp.colors.length >= 2 ? rampVal.ramp.colors : DEFAULT_ROOF;
    const trimColors: readonly Rgba[] =
      trimRampVal.ramp && trimRampVal.ramp.colors.length >= 2
        ? trimRampVal.ramp.colors
        : trimColor && trimColor[3] > 0
          ? [trimColor]
          : DEFAULT_TRIM;
    const trimRampId = trimRampVal.rampId;
    const midX = x0 + (ww - 1) * 0.5;

    for (let ly = 0; ly < hh; ly++) {
      const py = y0 + ly;
      if (py < 0 || py >= ch) continue;
      const u = ly / Math.max(1, hh - 1); // 0（棟）.. 1（軒先）

      // 形状ごとの行の左右幅を算出
      let halfSpan: number;
      if (shape === "gable") {
        halfSpan = Math.max(1, (ww * 0.5) * (0.12 + 0.88 * u));
      } else if (shape === "iso") {
        // 2:1 アイソメ寄棟ピラミッド（上は尖り、下へ 2:1 で広がる）
        halfSpan = Math.max(1, Math.min(ww * 0.5, (ly + 1) * 2));
      } else if (shape === "pagoda") {
        // 反り軒：上は細く、下へ行くほど凹カーブでグッと広がる
        const flare = Math.pow(u, 1.42);
        halfSpan = Math.max(2, (ww * 0.5) * (0.28 + 0.72 * flare));
      } else {
        // hip（台形寄棟）
        halfSpan = Math.max(2, (ww * 0.5) * (0.58 + 0.42 * u));
      }

      const rowLeft = Math.max(x0, Math.round(midX - halfSpan));
      const rowRight = Math.min(x0 + ww - 1, Math.round(midX + halfSpan));
      const rowIdx = Math.floor(ly / rowH);
      const inRowY = ly % rowH;
      const isRidge = ly < ridgeH;
      const isEaveBottom = ly === hh - 1;

      for (let px = rowLeft; px <= rowRight; px++) {
        if (px < 0 || px >= cw) continue;
        const lx = px - x0;
        const isEdgeTrim =
          (shape === "gable" || shape === "pagoda") &&
          (px === rowLeft || px === rowRight) &&
          trimColors.length > 0;

        // 棟キャップ＆破風端トリム
        if (isRidge || isEdgeTrim) {
          const trimTone = isRidge ? (ly === 0 ? 0.85 : 0.48) : px === rowLeft ? 0.72 : 0.35;
          const col = pickRampTone(trimColors, trimTone);
          out.setPixel(px, py, col, trimRampId, isRidge ? 236 - ly * 12 : 205, 2, false);
          continue;
        }

        // 屋根材ごとのテクスチャ・段差高さ
        let tone = 0.58 - u * 0.2;
        let hv = Math.round(215 - u * 85);

        if (style === "tile") {
          const tileW = 4;
          const stagger = (rowIdx & 1) * 2;
          const tx = (lx + stagger) % tileW;
          const isGroove = tx === 0;
          const isRowLip = inRowY === rowH - 1;
          const jitter = (hash01(Math.floor((lx + stagger) / tileW) + seed * 5, rowIdx + seed * 11, seed) - 0.5) * 0.16;
          if (isRowLip) {
            tone -= 0.24;
            hv -= 28;
          } else if (isGroove) {
            tone -= 0.16;
            hv -= 18;
          } else {
            // 丸瓦の丸い山の頂点
            const crown = tx === 2 ? 0.14 : 0.04;
            tone += crown + jitter;
            hv += tx === 2 ? 18 : 6;
          }
        } else if (style === "shingle") {
          const tileW = 5;
          const stagger = (rowIdx & 1) * 2;
          const tx = (lx + stagger) % tileW;
          const cellId = Math.floor((lx + stagger) / tileW);
          const jitter = (hash01(cellId * 13 + seed, rowIdx * 7 + seed, seed) - 0.5) * 0.24;
          tone += jitter;
          if (inRowY === rowH - 1) {
            tone -= 0.22;
            hv -= 26;
          } else if (tx === 0) {
            tone -= 0.14;
            hv -= 14;
          } else {
            hv += inRowY === 0 ? 12 : 4;
          }
        } else if (style === "thatch") {
          // わらぶき：縦の繊維筋＋ギザギザの軒先
          const strand = hash01(lx * 3 + seed, Math.floor(ly / 2) + seed * 5, seed);
          if (isEaveBottom && strand < 0.35) continue;
          const rib = ((lx + rowIdx) % 3 === 0 ? -0.14 : 0.08) + (strand - 0.5) * 0.2;
          tone += rib;
          hv += Math.round((strand - 0.5) * 32) - (inRowY === rowH - 1 ? 14 : 0);
        } else {
          // slate（石板スレート：斜めグリッド＆クールな段差）
          const tileW = 6;
          const stagger = (rowIdx & 1) * 3;
          const tx = (lx + stagger) % tileW;
          const cellId = Math.floor((lx + stagger) / tileW);
          const jitter = (hash01(cellId * 19 + seed, rowIdx * 11 + seed, seed) - 0.5) * 0.18;
          tone += jitter;
          if (inRowY === rowH - 1) {
            tone -= 0.25;
            hv -= 30;
          } else if (tx === 0) {
            tone -= 0.12;
            hv -= 12;
          }
        }

        // アイソメ屋根の左右斜面明暗（左斜面が明るく、右斜面が影）
        if (shape === "iso") {
          if (px > midX) {
            tone -= 0.22;
            hv -= 22;
          } else {
            tone += 0.1;
          }
        }

        // 軒先（最下段）は 1 段暗めて建築の立体感を出す
        if (isEaveBottom) {
          tone -= 0.18;
          hv -= 20;
        }

        const col = pickRampTone(colors, Math.max(0, Math.min(1, tone)));
        out.setPixel(px, py, col, rampVal.rampId, Math.max(48, Math.min(248, hv)), 1, false);
        if (style === "slate" || style === "tile") {
          out.specularMap[py * cw + px] = 95;
        }
      }
    }

    return out;
  },
});
