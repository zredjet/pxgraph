// Phase 11: vfx.godray — 森・神殿・窓辺に差し込む斜め秩序ディザ光条（ゴッドレイ、半透明ゼロ・HD-2D Emissive 対応）。

import { hash01 } from "../../graph/hash";
import { BAYER_2X2, BAYER_4X4, PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "vfx.godray",
  summary:
    "森の木漏れ日・神殿の天窓・祭壇への祝福光など、斜めに差し込むドット絵ゴッドレイ光条を秩序ディザ（半透明ゼロ）で生成する。穏やかな揺らぎループと HD-2D Emissive ブルームに対応",
  inputs: {},
  params: {
    origin: p.vec2({ default: [10, 0], doc: "光条の差し込み起点 [x, y]（px）" }),
    angle: p.number({ default: 68, min: -180, max: 180, doc: "光条の進行角度（度、0=右、90=真下、68=右下斜め）" }),
    width: p.number({ default: 10, min: 2, max: 48, hardMin: 1, hardMax: 96, doc: "起点での光帯幅（px）" }),
    spread: p.number({ default: 0.28, min: 0, max: 1.2, hardMin: 0, hardMax: 2, doc: "距離に応じた扇状の広がり係数" }),
    length: p.number({ default: 46, min: 8, max: 128, hardMin: 4, hardMax: 256, doc: "光条の届く長さ（px）" }),
    rays: p.int({ default: 3, min: 1, max: 6, hardMin: 1, hardMax: 12, doc: "内部の光の筋（ストリーク）本数" }),
    density: p.number({ default: 0.52, min: 0.1, max: 1.0, hardMin: 0.05, hardMax: 1.5, doc: "秩序ディザの密度（0.35〜0.6 が透け感と存在感の好バランス）" }),
    dither: p.enum({
      default: "bayer4",
      options: ["bayer4", "bayer2", "checker"] as const,
      doc: "半透明ゼロで空気感を表現するディザパターン",
    }),
    ramp: p.ramp({ doc: '光条のパレットランプ（例: "@glow"）' }),
    color: p.color({ default: "#fff4c8", doc: "ramp 未指定時の光色" }),
    seed: p.int({ default: 3, min: 0, max: 9999, doc: "シード値" }),
  },
  example: {
    origin: [12, 0],
    angle: 66,
    width: 10,
    spread: 0.26,
    length: 44,
    rays: 3,
    density: 0.5,
    dither: "bayer4",
    ramp: "@glow",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const [ox, oy] = ctx.vec2("origin");
    const angleRad = (ctx.number("angle") * Math.PI) / 180;
    const width = ctx.number("width");
    const spread = ctx.number("spread");
    const length = ctx.number("length");
    const rays = ctx.int("rays");
    const density = ctx.number("density");
    const dither = ctx.enumVal("dither") as "bayer4" | "bayer2" | "checker";
    const rampVal = ctx.ramp("ramp");
    const colParam = ctx.color("color") ?? ([255, 244, 200, 255] as const);
    const seed = ctx.int("seed");
    const phase = ctx.evalCtx.t * Math.PI * 2;

    const dirX = Math.cos(angleRad);
    const dirY = Math.sin(angleRad);
    const perpX = -dirY;
    const perpY = dirX;
    const rampColors = rampVal.ramp?.colors;

    // 各筋の横位置と揺らぎ位相を決定的に用意
    const rayOffsets: number[] = [];
    const rayPhases: number[] = [];
    for (let r = 0; r < rays; r++) {
      const frac = rays === 1 ? 0 : (r / (rays - 1)) * 2 - 1;
      rayOffsets.push(frac * 0.68 + (hash01(seed, r, 17) - 0.5) * 0.16);
      rayPhases.push(hash01(seed, r, 37) * Math.PI * 2);
    }

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - ox;
        const dy = y - oy;
        const along = dx * dirX + dy * dirY;
        if (along < 0 || along > length) continue;

        const halfW = width * 0.5 + along * spread;
        const across = dx * perpX + dy * perpY;
        const uAcross = across / Math.max(1, halfW);
        if (Math.abs(uAcross) > 1) continue;

        const alongFade = 1 - Math.pow(along / length, 1.35);
        const edgeFade = 1 - uAcross * uAcross;

        // 複数筋の重なり＋穏やかな周期シマー
        let streak = 0;
        for (let r = 0; r < rays; r++) {
          const distR = Math.abs(uAcross - rayOffsets[r]!);
          const shimmer = 0.78 + 0.22 * Math.sin(phase + rayPhases[r]!);
          const sVal = Math.max(0, 1 - distR * (1.2 + rays * 0.35)) * shimmer;
          if (sVal > streak) streak = sVal;
        }

        const strength = alongFade * (0.35 * edgeFade + 0.65 * streak) * density;
        if (strength <= 0.04) continue;

        let thr: number;
        if (dither === "bayer4") thr = BAYER_4X4[(y & 3) * 4 + (x & 3)]! + 0.03125;
        else if (dither === "bayer2") thr = BAYER_2X2[(y & 1) * 2 + (x & 1)]! + 0.125;
        else thr = ((x + y) & 1) === 0 ? 0.25 : 0.75;

        if (strength < thr) continue;

        const tone = Math.max(0.55, Math.min(1.0, 0.55 + strength * 0.65));
        const col = rampColors && rampColors.length >= 2 ? pickRampTone(rampColors, tone) : colParam;
        const idx = y * w + x;
        out.setPixel(x, y, col, 0, 210, 1, false);
        out.emissiveMap[idx] = Math.min(220, Math.round(95 + strength * 145));
      }
    }

    return out;
  },
});
