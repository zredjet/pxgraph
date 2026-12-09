import { hash01, posMod } from "../../graph/hash";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "pattern.wood",
  summary: "シームレス対応の木目・板張り模様を描く。床タイル・宝箱・木箱・ドア・盾・柵に使う",
  inputs: {},
  params: {
    plankSize: p.int({ default: 4, min: 3, max: 32, hardMin: 2, doc: "板 1 枚の幅（目地込み、px）。キャンバス辺の約数にするとシームレスになる" }),
    mortar: p.int({ default: 1, min: 0, max: 2, hardMin: 0, doc: "板と板の隙間の太さ（px）" }),
    direction: p.enum({ default: "h", options: ["h", "v"], doc: "h は横板、v は縦板" }),
    grain: p.number({ default: 0.45, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "木目筋の強さ（0〜1）" }),
    joints: p.bool({ default: true, doc: "true にすると板の長手方向にも継ぎ目を入れる" }),
    ramp: p.ramp({ doc: "木材のパレットランプ（例: \"@wood\"）。pixel.shade で自然な陰影が付く" }),
    color: p.color({ default: "#9c6340", doc: "ramp 未指定時の木材色" }),
    mortarColor: p.color({ default: "#2b1b1c", doc: "板の隙間色（明示色として保護される）" }),
    offset: p.vec2({ default: [0, 0], doc: "全体の位置ずらし [x, y]（px）" }),
    seed: p.int({ default: 1, animatable: false, doc: "乱数シード（整数）" }),
  },
  example: { plankSize: 4, mortar: 1, direction: "h", grain: 0.45, ramp: "@wood", mortarColor: "@ink", seed: 5 },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const buf = new PixelBuffer(w, h);
    const plankSize = Math.max(2, ctx.int("plankSize"));
    const mortar = Math.min(ctx.int("mortar"), plankSize - 1);
    const dir = ctx.enumVal("direction");
    const grain = ctx.number("grain");
    const joints = ctx.bool("joints");
    const rampVal = ctx.ramp("ramp");
    const fallback = ctx.color("color") ?? [156, 99, 64, 255];
    const mortarColor = ctx.color("mortarColor") ?? [43, 27, 28, 255];
    const [ox, oy] = ctx.vec2("offset");
    const seed = ctx.int("seed");

    const crossLen = dir === "h" ? h : w;
    const alongLen = dir === "h" ? w : h;
    const plankCount = Math.max(1, Math.round(crossLen / plankSize));
    const inner = plankSize - mortar;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sx = posMod(x + Math.round(ox), w);
        const sy = posMod(y + Math.round(oy), h);
        const across = dir === "h" ? sy : sx;
        const along = dir === "h" ? sx : sy;

        const pIdx = posMod(Math.floor(across / plankSize), plankCount);
        const localCross = across % plankSize;
        const isGap = mortar > 0 && localCross >= inner;

        const jointPos = Math.floor(hash01(pIdx, seed, 601) * alongLen);
        const isJoint = joints && mortar > 0 && along === jointPos;

        if (isGap || isJoint) {
          if (mortarColor[3] > 0) buf.setPixel(x, y, mortarColor, 0, 35, 1, false);
          continue;
        }

        const plankTone = hash01(pIdx, seed, 613);
        // 長手方向に緩やかに波打つシームレス木目
        const wave = Math.sin(((along / alongLen) * Math.PI * 2) * (1 + (pIdx % 2)) + plankTone * 6.28);
        const streak = hash01(Math.floor(along / 2), pIdx * 7 + localCross, seed, 619);
        const grainDelta = ((wave * 0.5 + (streak - 0.5)) * 0.5) * grain;

        // 板の上端（左端）をやや高く、下端を低くしてベベル感を出す
        let bevelSlope = 0;
        if (localCross === 0) bevelSlope = 18;
        else if (localCross === inner - 1) bevelSlope = -18;

        const hv = Math.max(45, Math.min(255, Math.round(168 + (plankTone - 0.5) * 40 + grainDelta * 64 + bevelSlope)));
        const tone = Math.max(0.15, Math.min(0.92, 0.58 + (plankTone - 0.5) * 0.28 + grainDelta * 0.35));
        const col = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : fallback;
        buf.setPixel(x, y, col, rampVal.rampId, hv, 2 + (pIdx % 32), false);
      }
    }
    return buf;
  },
});
