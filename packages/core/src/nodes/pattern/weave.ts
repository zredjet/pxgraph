import { hash01, posMod } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "pattern.weave",
  summary:
    "布織り（linen）・鎖帷子（chainmail）・竜/魚の鱗（scales）・屋根瓦（shingles）・綾織り（diagonal）の質感パターンを生成する。単体タイルにも composite.layers(mode=\"heightAdd\") の凹凸バンプにも使える",
  inputs: {},
  params: {
    style: p.enum({
      default: "scales",
      options: ["linen", "chainmail", "scales", "shingles", "diagonal"],
      doc: "模様の種類（linen=布 / chainmail=鎖帷子 / scales=鱗 / shingles=瓦 / diagonal=綾織り）",
    }),
    scale: p.int({
      default: 4,
      min: 2,
      max: 16,
      hardMin: 2,
      hardMax: 32,
      animatable: false,
      doc: "1 モジュール（1 枚の鱗・1 輪の鎖・1 織り目）の大きさ（px）",
    }),
    depth: p.number({
      default: 0.75,
      min: 0.1,
      max: 1,
      hardMin: 0,
      hardMax: 1.5,
      doc: "高さマップの凹凸強度（heightAdd 合成時にもそのまま効く）",
    }),
    ramp: p.ramp({ doc: 'パレットランプ参照（例: "@scale"）。指定すると pixel.shade で立体陰影が付く' }),
    color: p.color({ default: "#68829e", optional: true, doc: "ramp 未指定時の基本色" }),
    accentColor: p.color({ default: "", optional: true, doc: "省略可。鎖の隙間・瓦の溝・織り目の交差溝に置く暗色" }),
    offset: p.vec2({ default: [0, 0], doc: "模様の平行移動オフセット [dx, dy]" }),
    seed: p.int({ default: 1, min: 0, max: 9999, animatable: false, doc: "微細な個体差揺らぎ用シード" }),
  },
  example: {
    style: "scales",
    scale: 5,
    depth: 0.8,
    ramp: "@dragon",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const style = ctx.enumVal("style") as "linen" | "chainmail" | "scales" | "shingles" | "diagonal";
    const scale = ctx.int("scale");
    const depth = ctx.number("depth");
    const rampVal = ctx.ramp("ramp");
    const fallbackColor = ctx.color("color") ?? ([104, 130, 158, 255] as const);
    const accentColor = ctx.color("accentColor");
    const [ox, oy] = ctx.vec2("offset");
    const seed = ctx.int("seed");

    const baseFill: Rgba = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, 0.56) : fallbackColor;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const px = posMod(Math.round(x - ox), Math.max(1, w * 4));
        const py = posMod(Math.round(y - oy), Math.max(1, h * 4));

        // relH: -1..+1 の相対凹凸（128 中心に変換するため heightAdd でも直感的に効く）
        let relH = 0;
        let isGroove = false;

        if (style === "linen") {
          const half = Math.max(1, Math.floor(scale / 2));
          const cx = Math.floor(px / half);
          const cy = Math.floor(py / half);
          const lx = (px % half) / half;
          const ly = (py % half) / half;
          const over = ((cx + cy) & 1) === 0;
          const arch = over ? Math.sin(lx * Math.PI) : Math.sin(ly * Math.PI);
          relH = (arch * 2 - 1) * 0.72 + (over ? 0.14 : -0.14);
          isGroove = arch < 0.22;
        } else if (style === "diagonal") {
          const pMod = posMod(px + py, scale);
          const u = pMod / scale;
          relH = Math.sin(u * Math.PI * 2) * 0.75;
          isGroove = pMod === scale - 1;
        } else if (style === "chainmail") {
          const row = Math.floor(py / scale);
          const sx = px + ((row & 1) !== 0 ? Math.floor(scale / 2) : 0);
          const lx = (posMod(sx, scale) + 0.5) / scale - 0.5;
          const ly = (posMod(py, scale) + 0.5) / scale - 0.5;
          const r = Math.hypot(lx, ly);
          // 金属リング（半径 0.28..0.48 が盛り上がり、中央穴と外隙が沈む）
          const ringDist = Math.abs(r - 0.34);
          if (ringDist < 0.16) {
            relH = (1 - ringDist / 0.16) * 0.95;
          } else {
            relH = -0.85;
            isGroove = true;
          }
        } else if (style === "scales") {
          const rowH = Math.max(2, Math.round(scale * 0.75));
          const row = Math.floor(py / rowH);
          const sx = px + ((row & 1) !== 0 ? Math.floor(scale / 2) : 0);
          const col = Math.floor(sx / scale);
          const lx = (posMod(sx, scale) + 0.5) / scale; // 0..1
          const ly = (posMod(py, rowH) + 0.5) / rowH; // 0..1
          const dx = (lx - 0.5) * 2; // -1..1
          // 下端が半円状に重なる鱗プロファイル
          const edgeY = Math.sqrt(Math.max(0, 1 - dx * dx * 0.85));
          const jitter = (hash01(col * 17 + 3, row * 31 + 5, seed) - 0.5) * 0.16;
          if (ly > edgeY * 0.92) {
            relH = -0.82;
            isGroove = true;
          } else {
            const dome = Math.sqrt(Math.max(0, 1 - dx * dx * 0.65)) * (0.45 + 0.55 * (1 - Math.abs(ly - 0.45)));
            relH = (dome * 1.5 - 0.55) + jitter;
          }
        } else {
          // shingles: 重なり瓦
          const row = Math.floor(py / scale);
          const sx = px + ((row & 1) !== 0 ? Math.floor(scale / 2) : 0);
          const col = Math.floor(sx / scale);
          const lx = posMod(sx, scale);
          const ly = posMod(py, scale);
          const jitter = (hash01(col * 13 + 7, row * 23 + 11, seed) - 0.5) * 0.22;
          if (ly === scale - 1 || lx === 0) {
            relH = -0.88;
            isGroove = true;
          } else {
            // 下に向かってわずかに張り出す瓦の傾斜
            const slope = ly / Math.max(1, scale - 1);
            relH = -0.25 + slope * 1.05 + jitter;
          }
        }

        const hv = Math.max(16, Math.min(250, Math.round(128 + relH * 78 * depth)));
        if (isGroove && accentColor && accentColor[3] > 0) {
          out.setPixel(x, y, accentColor, 0, hv, 1, false);
        } else {
          const tone = Math.max(0, Math.min(1, 0.5 + relH * 0.35 * depth));
          const col = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : baseFill;
          out.setPixel(x, y, col, rampVal.rampId, hv, 1, false);
        }
      }
    }

    return out;
  },
});
