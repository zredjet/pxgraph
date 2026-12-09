import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const DEFAULT_CRYSTAL: readonly Rgba[] = [
  [36, 42, 108, 255],
  [58, 114, 214, 255],
  [104, 210, 248, 255],
  [224, 252, 255, 255],
];

interface CrystalShard {
  cx: number;
  baseY: number;
  w: number;
  h: number;
  tilt: number; // 上端の横傾き（px）
  layerId: number;
}

export default defineNode({
  type: "draw.crystal",
  summary:
    "多面体クリスタル・魔法鉱石クラスターを生成する。鋭い 3 面ファセット・稜線ハイライト・高い法線高さマップ・高光沢スペキュラマップに加え、glowCore で内部自発光（*.emissive.png）も出力できる",
  inputs: {},
  params: {
    cx: p.number({ default: 16, doc: "クラスターの底中心 X 座標（px）" }),
    baseY: p.number({ default: 28, doc: "クラスターの底辺 Y 座標（px）" }),
    count: p.int({ default: 3, min: 1, max: 7, hardMin: 1, hardMax: 12, animatable: false, doc: "結晶の柱の本数（中央主柱＋左右の脇柱）" }),
    height: p.int({ default: 18, min: 6, max: 96, hardMin: 4, hardMax: 192, doc: "中央主柱の高さ（px）" }),
    width: p.int({ default: 8, min: 3, max: 32, hardMin: 3, hardMax: 64, doc: "中央主柱の太さ（px）" }),
    spread: p.number({ default: 0.75, min: 0, max: 1.8, hardMin: 0, hardMax: 3, doc: "脇柱の広がり・傾き具合" }),
    ramp: p.ramp({ doc: '結晶のパレットランプ（深色 → 主色 → 明色 → 鋭い白反射。例: "@crystal"）' }),
    glowCore: p.number({
      default: 0.65,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "結晶中心部の自発光強度（HD-2D *.emissive.png へ出力。0 で非発光）",
    }),
    seed: p.int({ default: 5, min: 0, max: 9999, animatable: false, doc: "脇柱の傾き・サイズ変化シード" }),
  },
  example: {
    cx: 16,
    baseY: 28,
    count: 3,
    height: 18,
    width: 8,
    ramp: "@crystal",
    glowCore: 0.75,
  },
  execute(ctx) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const out = new PixelBuffer(cw, ch);

    const cx = ctx.number("cx");
    const baseY = ctx.number("baseY");
    const count = ctx.int("count");
    const mainH = ctx.int("height");
    const mainW = ctx.int("width");
    const spread = ctx.number("spread");
    const rampVal = ctx.ramp("ramp");
    const glowCore = ctx.number("glowCore");
    const seed = ctx.int("seed");

    const colors: readonly Rgba[] =
      rampVal.ramp && rampVal.ramp.colors.length >= 2 ? rampVal.ramp.colors : DEFAULT_CRYSTAL;

    // 脇柱（奥）→ 中央主柱（手前）の順に構築
    const shards: CrystalShard[] = [];
    for (let i = 1; i < count; i++) {
      const side = i % 2 === 1 ? -1 : 1;
      const tier = Math.ceil(i / 2);
      const rH = 0.56 + hash01(i * 17, seed, seed) * 0.24 - (tier - 1) * 0.1;
      const rW = 0.62 + hash01(i * 29, seed + 3, seed) * 0.2;
      const sh = Math.max(5, Math.round(mainH * Math.max(0.35, rH)));
      const sw = Math.max(3, Math.round(mainW * Math.max(0.45, rW)));
      const offsetX = side * (mainW * 0.42 * tier + sw * 0.25) * spread;
      const tilt = side * (2.2 + tier * 2.4 + hash01(i * 41, seed, seed) * 2.0) * spread;
      shards.push({
        cx: cx + offsetX,
        baseY: baseY - Math.round((tier - 1) * 1),
        w: sw,
        h: sh,
        tilt,
        layerId: 2 + i,
      });
    }
    // 中央主柱を最前面へ
    shards.push({
      cx,
      baseY,
      w: mainW,
      h: mainH,
      tilt: (hash01(7, seed, seed) - 0.5) * 1.4 * spread,
      layerId: 100,
    });

    for (const sh of shards) {
      const tipH = Math.max(2, Math.round(sh.h * 0.34));
      const bodyH = Math.max(2, sh.h - tipH);
      const halfW = sh.w * 0.5;
      const minY = Math.max(0, Math.floor(sh.baseY - sh.h - 1));
      const maxY = Math.min(ch - 1, Math.ceil(sh.baseY));

      for (let y = minY; y <= maxY; y++) {
        const dy = sh.baseY - y; // 0（底）.. sh.h（頂点）
        if (dy < 0 || dy > sh.h) continue;
        const u = dy / Math.max(1, sh.h);
        // 軸中心の傾き
        const axisX = sh.cx + sh.tilt * u;
        // 先端尖塔（dy > bodyH）は直線的に細まり、胴体はわずかに根元が締まる
        let curHalfW: number;
        if (dy > bodyH) {
          const tipU = (dy - bodyH) / Math.max(1, tipH);
          curHalfW = halfW * Math.max(0, 1 - tipU);
        } else {
          const bodyU = dy / Math.max(1, bodyH);
          curHalfW = halfW * (0.86 + 0.14 * bodyU);
        }
        if (curHalfW < 0.35) continue;

        const xStart = Math.max(0, Math.floor(axisX - curHalfW));
        const xEnd = Math.min(cw - 1, Math.ceil(axisX + curHalfW));
        // 中央稜線は左上光源に合わせてやや左寄り
        const ridgeX = axisX - curHalfW * 0.18;

        for (let x = xStart; x <= xEnd; x++) {
          const dist = Math.abs(x + 0.5 - axisX);
          if (dist > curHalfW) continue;

          // 3 面ファセット（左明面 / 中央稜線・正面 / 右暗面）＋先端ファセット段差
          const relX = (x + 0.5 - axisX) / Math.max(0.5, curHalfW); // -1..1
          const isTip = dy > bodyH;
          const isRidge = Math.abs(x + 0.5 - ridgeX) <= 0.65;
          const isShoulder = Math.abs(dy - bodyH) <= 0.7;

          let tone: number;
          let hv: number;
          if (isRidge && (isTip || u > 0.35)) {
            tone = 0.98;
            hv = 248;
          } else if (relX < -0.18) {
            // 左上向きの明面
            tone = isTip ? 0.88 : 0.68 + u * 0.18;
            hv = Math.round(185 + (1 + relX) * 55);
          } else if (relX < 0.35) {
            // 正面ファセット
            tone = isTip ? 0.64 : 0.44 + u * 0.22;
            hv = Math.round(215 - Math.abs(relX) * 45);
          } else {
            // 右暗面（下端にわずかな内部透過コースティクス反射）
            const internalCaustic = u < 0.28 && relX > 0.45 ? 0.18 : 0;
            tone = (isTip ? 0.32 : 0.18 + u * 0.14) + internalCaustic;
            hv = Math.round(145 - relX * 55);
          }
          if (isShoulder && relX < 0.25) {
            tone = Math.min(1, tone + 0.22);
            hv = Math.min(252, hv + 16);
          }

          const col = pickRampTone(colors, Math.max(0, Math.min(1, tone)));
          out.setPixel(x, y, col, rampVal.rampId, Math.max(60, Math.min(252, hv)), sh.layerId, false);
          const idx = y * cw + x;
          out.specularMap[idx] = isRidge || isShoulder ? 255 : 225;
          if (glowCore > 0) {
            const coreProximity = Math.max(0, 1 - Math.abs(relX) * 0.9) * (0.45 + 0.55 * (1 - Math.abs(u - 0.55) * 1.4));
            const em = Math.round(coreProximity * glowCore * 255);
            if (em > 28) out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, Math.min(255, em));
          }
        }
      }
    }

    return out;
  },
});
