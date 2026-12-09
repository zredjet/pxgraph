// Phase 11: vfx.ripple — 広がる楕円水面波紋 & 雨しぶきクラウン VFX（完全ループ・半透明ゼロ・HD-2D Specular 対応）。

import { hash01 } from "../../graph/hash";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "vfx.ripple",
  summary:
    "泉・噴水・雨の水面に広がる楕円波紋リングと跳ね上がるしぶき粒を完全ループで生成する。終盤のリングは破線ドットで自然に消え（半透明ゼロ）、高光沢 specularMap で HD-2D ライトにキラめく",
  inputs: {},
  params: {
    center: p.vec2({ default: [24, 28], doc: "波紋の中心 [x, y]（px）" }),
    maxRx: p.number({ default: 14, min: 3, max: 48, hardMin: 2, hardMax: 96, doc: "波紋の最大横半径（px）" }),
    maxRy: p.number({ default: 7, min: 2, max: 32, hardMin: 1, hardMax: 64, doc: "波紋の最大縦半径（px、見下ろし楕円比）" }),
    rings: p.int({ default: 3, min: 1, max: 6, hardMin: 1, hardMax: 12, doc: "同時に広がる同心リング数" }),
    splash: p.bool({ default: true, doc: "true にすると波紋発生時に中央から跳ね上がる水しぶき粒を描く" }),
    splashHeight: p.number({ default: 6, min: 2, max: 18, hardMin: 1, hardMax: 32, doc: "水しぶきの跳ね上がり高さ（px）" }),
    ramp: p.ramp({ doc: '波紋の明暗ランプ（例: "@water"）。外へ広がるほど明度を落として自然に溶け込ませる' }),
    color: p.color({ default: "#c8f6ff", doc: "ramp 未指定時の波紋色" }),
    seed: p.int({ default: 5, min: 0, max: 9999, doc: "シード値" }),
  },
  example: {
    center: [24, 28],
    maxRx: 14,
    maxRy: 7,
    rings: 3,
    splash: true,
    ramp: "@water",
    seed: 5,
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const [cx, cy] = ctx.vec2("center");
    const maxRx = ctx.number("maxRx");
    const maxRy = ctx.number("maxRy");
    const rings = ctx.int("rings");
    const splash = ctx.bool("splash");
    const splashH = ctx.number("splashHeight");
    const rampVal = ctx.ramp("ramp");
    const colParam = ctx.color("color") ?? ([200, 246, 255, 255] as const);
    const seed = ctx.int("seed");
    const t = ctx.evalCtx.t;
    const rampColors = rampVal.ramp?.colors;

    for (let ri = 0; ri < rings; ri++) {
      const life = (t + ri / rings) % 1;
      const rx = 2 + (maxRx - 2) * Math.pow(life, 0.82);
      const ry = 1 + (maxRy - 1) * Math.pow(life, 0.82);
      const steps = Math.max(16, Math.round(Math.max(rx, ry) * 8));
      // 広がるにつれ明度を落とし、終盤は破線ドットにして半透明ゼロで消える
      const tone = Math.max(0.35, 1.0 - life * 0.62);
      const col = rampColors && rampColors.length >= 2 ? pickRampTone(rampColors, tone) : colParam;

      for (let s = 0; s < steps; s++) {
        const ang = (s / steps) * Math.PI * 2;
        if (life > 0.72 && ((s + ri) % 3 !== 0)) continue;
        if (life > 0.52 && life <= 0.72 && ((s + ri) % 4 === 0)) continue;
        const px = Math.round(cx + Math.cos(ang) * rx);
        const py = Math.round(cy + Math.sin(ang) * ry);
        if (px < 0 || px >= w || py < 0 || py >= h) continue;
        const idx = py * w + px;
        const hv = Math.round(170 + (1 - life) * 55);
        out.setPixel(px, py, col, 0, hv, 2, false);
        out.specularMap[idx] = Math.round(160 + (1 - life) * 90);
        if (life < 0.38) out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, 90);
      }

      // 発生直後の水しぶき粒クラウン（放物線軌道）
      if (splash && life < 0.45) {
        const u = life / 0.45;
        const arc = 4 * u * (1 - u);
        const dropCount = 3;
        for (let di = 0; di < dropCount; di++) {
          const dir = di - 1;
          const jitter = (hash01(seed, ri, di, 7) - 0.5) * 1.4;
          const dx = Math.round(cx + dir * (1.2 + u * 3.8) + jitter);
          const dy = Math.round(cy - arc * splashH * (di === 1 ? 1.0 : 0.72));
          if (dx < 0 || dx >= w || dy < 0 || dy >= h) continue;
          const dCol = rampColors && rampColors.length >= 2 ? pickRampTone(rampColors, 1.0) : colParam;
          out.setPixel(dx, dy, dCol, 0, 235, 3, false);
          out.specularMap[dy * w + dx] = 245;
          out.emissiveMap[dy * w + dx] = 110;
        }
      }
    }

    return out;
  },
});
