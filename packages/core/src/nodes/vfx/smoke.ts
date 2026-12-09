// Phase 11: vfx.smoke — セル調クラスター雲煙・立ち昇る煙・蒸気ループ VFX（完全決定的・マット高さマップ付き）。

import { hash01 } from "../../graph/hash";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "vfx.smoke",
  summary:
    "複数の球形パフが融合しながら立ち昇るセル調ドット絵の煙・雲・蒸気を生成する。シームレスループとワンショット拡散の両方に対応し、立体高さマップ付きで pixel.shade とも自然に連携する",
  inputs: {},
  params: {
    origin: p.vec2({ default: [24, 34], doc: "煙の発生中心 [x, y]（px）" }),
    rise: p.number({ default: 18, min: 0, max: 64, hardMin: -64, hardMax: 128, doc: "寿命中に上昇する距離（px）" }),
    driftX: p.number({ default: 4, min: -32, max: 32, hardMin: -64, hardMax: 64, doc: "横風による流れ量（px）" }),
    spread: p.number({ default: 6, min: 0, max: 32, hardMin: 0, hardMax: 64, doc: "発生位置の横揺らぎ幅（px）" }),
    puffs: p.int({ default: 7, min: 2, max: 20, hardMin: 1, hardMax: 48, doc: "煙の塊（パフ）数" }),
    minRadius: p.number({ default: 2.2, min: 1, max: 10, hardMin: 0.8, hardMax: 24, doc: "パフ最小半径（px）" }),
    maxRadius: p.number({ default: 5.5, min: 2, max: 18, hardMin: 1, hardMax: 36, doc: "パフ最大半径（px）" }),
    style: p.enum({
      default: "billow",
      options: ["billow", "wisp", "steam"] as const,
      doc: "billow=もくもく積乱雲/爆発煙 / wisp=たなびく薄い煙 / steam=細く立ち昇る湯気",
    }),
    loop: p.bool({ default: true, doc: "true=完全シームレスループ、false=ワンショット発生〜消滅" }),
    ramp: p.ramp({ doc: '煙の明暗ランプ（暗い底影 -> 明るい上面。例: "@smoke"）' }),
    color: p.color({ default: "#94a0b8", doc: "ramp 未指定時の煙色" }),
    outlineColor: p.color({ default: "", optional: true, doc: "省略可。煙外周 1px の輪郭色" }),
    seed: p.int({ default: 13, min: 0, max: 9999, doc: "シード値" }),
  },
  example: {
    origin: [24, 34],
    rise: 18,
    puffs: 7,
    maxRadius: 5.5,
    style: "billow",
    loop: true,
    ramp: "@stone",
    seed: 13,
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const [ox, oy] = ctx.vec2("origin");
    const rise = ctx.number("rise");
    const driftX = ctx.number("driftX");
    const spread = ctx.number("spread");
    const puffs = ctx.int("puffs");
    const minR = ctx.number("minRadius");
    const maxR = ctx.number("maxRadius");
    const style = ctx.enumVal("style") as "billow" | "wisp" | "steam";
    const loop = ctx.bool("loop");
    const rampVal = ctx.ramp("ramp");
    const colParam = ctx.color("color") ?? ([148, 160, 184, 255] as const);
    const outlineColor = ctx.color("outlineColor");
    const seed = ctx.int("seed");
    const t = ctx.evalCtx.t;

    const field = new Float32Array(w * h);
    const domeH = new Float32Array(w * h);
    const litAccum = new Float32Array(w * h);

    for (let i = 0; i < puffs; i++) {
      const h1 = hash01(seed, i, 3);
      const h2 = hash01(seed, i, 11);
      const h3 = hash01(seed, i, 29);

      const life = loop ? (t + i / puffs + h1 * 0.12) % 1 : Math.min(1, t * 1.15 - h1 * 0.15);
      if (life < 0 || life >= 1) continue;

      // 膨らみながら上昇し、終盤でふっと消える半径カーブ
      const grow = Math.sin(Math.pow(life, 0.72) * Math.PI);
      const rBase = minR + (maxR - minR) * (0.45 + h2 * 0.55);
      const rad = Math.max(0.6, rBase * (style === "steam" ? 0.65 * grow : grow * 1.12));
      if (rad < 1.0) continue;

      const swayAmp = style === "wisp" ? 4.2 : style === "steam" ? 2.4 : 1.6;
      const px = ox + (h3 - 0.5) * 2 * spread + driftX * life + Math.sin(life * Math.PI * 2 + h1 * Math.PI * 2) * swayAmp;
      const py = oy - rise * life;

      const xMin = Math.max(0, Math.floor(px - rad - 1));
      const xMax = Math.min(w - 1, Math.ceil(px + rad + 1));
      const yMin = Math.max(0, Math.floor(py - rad - 1));
      const yMax = Math.min(h - 1, Math.ceil(py + rad + 1));
      const r2 = rad * rad;

      for (let y = yMin; y <= yMax; y++) {
        const dy = y - py;
        for (let x = xMin; x <= xMax; x++) {
          const dx = x - px;
          const d2 = dx * dx + dy * dy;
          if (d2 > r2) continue;
          const normD = Math.sqrt(d2) / rad;
          const contrib = (1 - normD * normD) * (1 - normD * normD);
          const idx = y * w + x;
          field[idx] = field[idx]! + contrib;
          const z = Math.sqrt(Math.max(0, 1 - normD * normD));
          const hVal = 115 + z * 110 + (1 - life) * 20;
          if (hVal > domeH[idx]!) domeH[idx] = hVal;
          // 左上光源でのセル調明暗評価
          const shade = Math.max(0, Math.min(1, 0.55 - (dx / rad) * 0.28 - (dy / rad) * 0.42 + z * 0.22));
          if (shade > litAccum[idx]!) litAccum[idx] = shade;
        }
      }
    }

    const threshold = style === "wisp" ? 0.34 : 0.28;
    const rampColors = rampVal.ramp?.colors;
    const rampId = rampVal.rampId;
    const opaque = new Uint8Array(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (field[idx]! < threshold) continue;
        opaque[idx] = 1;
        const tone = Math.max(0.08, Math.min(0.98, litAccum[idx]!));
        const col = rampColors && rampColors.length >= 2 ? pickRampTone(rampColors, tone) : colParam;
        const hv = Math.max(90, Math.min(240, Math.round(domeH[idx]!)));
        out.setPixel(x, y, col, rampId, hv, 2, false);
        // 煙は完全マット（emissive = 0, specular = 12）
        out.emissiveMap[idx] = 0;
        out.specularMap[idx] = 12;
      }
    }

    if (outlineColor && outlineColor[3] > 0) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (opaque[idx] === 1) continue;
          const touches =
            (x > 0 && opaque[idx - 1] === 1) ||
            (x + 1 < w && opaque[idx + 1] === 1) ||
            (y > 0 && opaque[idx - w] === 1) ||
            (y + 1 < h && opaque[idx + w] === 1);
          if (touches) {
            out.setPixel(x, y, outlineColor, 0, 95, 1, false);
          }
        }
      }
    }

    return out;
  },
});
