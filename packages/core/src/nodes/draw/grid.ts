import type { HeightProfile } from "../../graph/types";
import { PixelBuffer, computeProfileHeight, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const PROFILES: readonly HeightProfile[] = ["flat", "dome", "bevel", "ridge", "cylinderH", "cylinderV"];

export default defineNode({
  type: "draw.grid",
  summary: "1 文字キーの文字列グリッドで局所ピクセルスタンプを描く。目・口・紋章・剣の鍔・細部パーツを 1px 単位で正確に置きたいときに使う",
  inputs: {},
  params: {
    x: p.int({ default: 0, doc: "配置先の左上 X 座標（px）。アニメーションで動かせる" }),
    y: p.int({ default: 0, doc: "配置先の左上 Y 座標（px）。アニメーションで動かせる" }),
    rows: p.gridRows({
      default: ["..##..", ".#ww#.", "..##.."],
      doc: "等幅文字列の配列。'.' と半角空白は既定で透明",
    }),
    legend: p.legend({
      default: { "#": "#181425", w: "#ffffff" },
      doc: "1 文字キー -> 色（\"#rrggbb\", \"@ink\", \"@ramp[2]\"）またはランプ（\"@ramp\"）の辞書。ランプ指定文字は pixel.shade の対象になる",
    }),
    tone: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "legend にランプを指定した文字の初期明度位置" }),
    profile: p.enum({ default: "flat", options: PROFILES, doc: "高さプロファイル（legend にランプ指定がある場合に pixel.shade で効く）" }),
    bevelPx: p.int({ default: 1, min: 1, max: 16, hardMin: 1, doc: "profile=bevel 時の斜面幅（px）" }),
    height: p.int({ default: 210, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "基準の高さ（1〜255）" }),
    visible: p.bool({ default: true, doc: "false にすると何も描かない。keys と組み合わせて表情のコマ別切替に使える" }),
    wrap: p.bool({ default: false, doc: "true にするとキャンバス端を折り返す" }),
  },
  example: {
    x: 8,
    y: 12,
    rows: ["kw..kw", "kk..kk"],
    legend: { k: "@ink", w: "#ffffff" },
  },
  execute(ctx) {
    const buf = new PixelBuffer(ctx.canvas.width, ctx.canvas.height);
    if (!ctx.bool("visible")) return buf;
    const x0 = ctx.int("x");
    const y0 = ctx.int("y");
    const rows = ctx.gridRows("rows");
    const legend = ctx.legend("legend");
    if (rows.length === 0) return buf;

    const tone = ctx.number("tone");
    const profile = ctx.enumVal("profile") as HeightProfile;
    const bevelPx = ctx.int("bevelPx");
    const baseHeight = ctx.int("height");
    const wrap = ctx.bool("wrap");

    const h = rows.length;
    const w = rows[0]!.length;
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    const rx = Math.max(0.5, w / 2);
    const ry = Math.max(0.5, h / 2);

    for (let ly = 0; ly < h; ly++) {
      const row = rows[ly]!;
      for (let lx = 0; lx < row.length; lx++) {
        const ch = row[lx]!;
        if ((ch === "." || ch === " ") && !legend.has(ch)) continue;
        const entry = legend.get(ch);
        if (!entry) continue;
        let color = entry.color;
        if (entry.rampId > 0) {
          const ramp = ctx.palette.rampsById[entry.rampId];
          if (ramp) color = pickRampTone(ramp.colors, tone);
        }
        if (color[3] === 0) continue;
        const distEdge = Math.min(lx, w - 1 - lx, ly, h - 1 - ly);
        const nx = (lx - cx) / rx;
        const ny = (ly - cy) / ry;
        const hv = computeProfileHeight(profile, nx, ny, distEdge, bevelPx, baseHeight);
        buf.setPixel(x0 + lx, y0 + ly, color, entry.rampId, hv, 1, wrap);
      }
    }
    return buf;
  },
});
