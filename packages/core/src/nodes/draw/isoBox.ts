import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "draw.isoBox",
  summary:
    "ジャギーなしの純粋 2:1 アイソメトリック（等角投影）ブロック・建物・地形キューブを描く。天面・左壁・右壁それぞれに別ランプと 3D 高さマップを割り当て、pixel.shade・2D 法線マップと自然に連動する",
  inputs: {},
  params: {
    cx: p.number({ default: 24, doc: "天面ひし形の上端頂点 X 座標（px）" }),
    topY: p.number({ default: 8, doc: "天面ひし形の上端頂点 Y 座標（px）" }),
    sizeX: p.int({ default: 7, min: 1, max: 48, hardMin: 1, hardMax: 128, doc: "右下方向のアイソメ幅（1 単位 = 横 2px・縦 1px）" }),
    sizeY: p.int({ default: 7, min: 1, max: 48, hardMin: 1, hardMax: 128, doc: "左下方向のアイソメ奥行（1 単位 = 横 2px・縦 1px）" }),
    heightZ: p.int({ default: 12, min: 0, max: 96, hardMin: 0, hardMax: 256, doc: "壁面の垂直高さ（px。0 で薄い天面タイルのみ）" }),
    topLip: p.int({ default: 0, min: 0, max: 6, hardMin: 0, hardMax: 16, doc: "壁面上端へ垂れ下がる天板・草・屋根リップの厚み（px）" }),
    topRamp: p.ramp({ doc: '天面の明暗ランプ（例: "@grass" / "@stone"）' }),
    leftRamp: p.ramp({ doc: '左前面壁の明暗ランプ（省略時は topRamp を使用）' }),
    rightRamp: p.ramp({ doc: '右前面壁の明暗ランプ（省略時は leftRamp を使用）' }),
    topColor: p.color({ default: "#6abe30", optional: true, doc: "topRamp 未指定時の天面色" }),
    leftColor: p.color({ default: "#8a5a3c", optional: true, doc: "leftRamp 未指定時の左壁色" }),
    rightColor: p.color({ default: "#5b3928", optional: true, doc: "rightRamp 未指定時の右壁色" }),
    innerEdge: p.bool({ default: true, doc: "true にすると天面と正面稜線の 1px ハイライトエッジを際立たせる" }),
    outlineColor: p.color({ default: "", optional: true, doc: "省略可。ブロック外周 1px の縁取り色" }),
    roughness: p.number({ default: 0.25, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "表面の高さ微揺らぎ（0 でフラット幾何学）" }),
    seed: p.int({ default: 1, min: 0, max: 9999, animatable: false, doc: "表面揺らぎの決定的シード" }),
  },
  example: {
    cx: 24,
    topY: 8,
    sizeX: 7,
    sizeY: 7,
    heightZ: 12,
    topLip: 2,
    topRamp: "@grass",
    leftRamp: "@stone",
    rightRamp: "@stone",
    outlineColor: "@ink",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const cx = Math.round(ctx.number("cx"));
    const topY = Math.round(ctx.number("topY"));
    const sx = ctx.int("sizeX");
    const sy = ctx.int("sizeY");
    const hz = ctx.int("heightZ");
    const topLip = ctx.int("topLip");
    const innerEdge = ctx.bool("innerEdge");
    const roughness = ctx.number("roughness");
    const seed = ctx.int("seed");

    const topRampVal = ctx.ramp("topRamp");
    const leftRampVal = ctx.ramp("leftRamp");
    const rightRampVal = ctx.ramp("rightRamp");
    const topColorParam = ctx.color("topColor") ?? ([106, 190, 48, 255] as const);
    const leftColorParam = ctx.color("leftColor") ?? ([138, 90, 60, 255] as const);
    const rightColorParam = ctx.color("rightColor") ?? ([91, 57, 40, 255] as const);
    const outlineColor = ctx.color("outlineColor");

    const topRampId = topRampVal.rampId;
    const leftRampId = leftRampVal.rampId !== 0 ? leftRampVal.rampId : topRampId;
    const rightRampId = rightRampVal.rampId !== 0 ? rightRampVal.rampId : leftRampId;

    const topCol: Rgba = topRampVal.ramp
      ? pickRampTone(topRampVal.ramp.colors, 0.72)
      : topColorParam;
    const topHiCol: Rgba = topRampVal.ramp
      ? pickRampTone(topRampVal.ramp.colors, 0.96)
      : topColorParam;
    const leftCol: Rgba = leftRampVal.ramp
      ? pickRampTone(leftRampVal.ramp.colors, 0.48)
      : leftColorParam;
    const rightCol: Rgba = rightRampVal.ramp
      ? pickRampTone(rightRampVal.ramp.colors, 0.24)
      : rightColorParam;

    const minX = cx - 2 * sy - 1;
    const maxX = cx + 2 * sx;
    const maxTopY = topY + sx + sy;
    const frontX = cx + 2 * (sx - sy);

    const colBottomY = new Map<number, number>();
    const solid = new Uint8Array(w * h);

    // 1. 純粋 2:1 天面ひし形（u = (2*(dy+0.5)+(dx+0.5))/4, v = (2*(dy+0.5)-(dx+0.5))/4）
    for (let y = topY; y < maxTopY; y++) {
      const y0 = y - topY + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const x0 = x - cx + 0.5;
        const u = (2 * y0 + x0) * 0.25;
        const v = (2 * y0 - x0) * 0.25;
        if (u < 0 || u > sx || v < 0 || v > sy) continue;

        const prevBot = colBottomY.get(x);
        if (prevBot === undefined || y > prevBot) colBottomY.set(x, y);

        if (x < 0 || x >= w || y < 0 || y >= h) continue;
        const n = (hash01(x + seed * 19, y + seed * 11, seed) - 0.5) * 18 * roughness;
        const isFrontRim = innerEdge && (u >= sx - 0.55 || v >= sy - 0.55);
        // 天面は左上から右下へわずかに傾けた高台ドーム（法線マップ＆shade が綺麗に立つ）
        const slope = (1 - (u / sx + v / sy) * 0.5) * 18;
        const hv = Math.max(185, Math.min(252, Math.round(218 + slope + (isFrontRim ? 16 : 0) + n)));
        out.setPixel(x, y, isFrontRim ? topHiCol : topCol, topRampId, hv, 3, false);
        solid[y * w + x] = 1;
      }
    }

    // 2. 左前面壁（x < frontX）および右前面壁（x >= frontX）
    if (hz > 0) {
      for (const [x, yBot] of colBottomY) {
        const isLeft = x < frontX;
        const wallCol = isLeft ? leftCol : rightCol;
        const wallRampId = isLeft ? leftRampId : rightRampId;
        const wallLayer = isLeft ? 2 : 1;
        const baseWallH = isLeft ? 168 : 108;
        const isSpine = innerEdge && (x === frontX - 1 || x === frontX);

        for (let dz = 1; dz <= hz; dz++) {
          const y = yBot + dz;
          if (x < 0 || x >= w || y < 0 || y >= h) continue;
          const n = (hash01(x + seed * 29, y + seed * 17, seed) - 0.5) * 22 * roughness;

          // 上端の垂れ草／屋根リップ
          const lipJitter = roughness > 0 ? Math.round((hash01(x + seed * 7, seed * 3, seed) - 0.5) * roughness * 1.4) : 0;
          if (topLip > 0 && dz <= Math.max(1, topLip + lipJitter)) {
            const lipH = Math.max(150, Math.min(242, Math.round((isLeft ? 205 : 178) + n * 0.6)));
            out.setPixel(x, y, topCol, topRampId, lipH, 3, false);
            solid[y * w + x] = 1;
            continue;
          }

          // リップ直下 1px のオーバーハング影＋下部ほどやや暗くなる垂直グラデ
          const underLipShadow = topLip > 0 && dz === Math.max(1, topLip + lipJitter) + 1 ? -22 : 0;
          const verticalGrad = (1 - dz / Math.max(1, hz)) * 18;
          const spineBoost = isSpine ? (isLeft ? 14 : -10) : 0;
          const hv = Math.max(62, Math.min(215, Math.round(baseWallH + verticalGrad + underLipShadow + spineBoost + n)));
          out.setPixel(x, y, wallCol, wallRampId, hv, wallLayer, false);
          solid[y * w + x] = 1;
        }
      }
    }

    // 3. 任意の 1px 外周アウトライン
    if (outlineColor && outlineColor[3] > 0) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (solid[idx] === 1) continue;
          const touches =
            (x > 0 && solid[idx - 1] === 1) ||
            (x + 1 < w && solid[idx + 1] === 1) ||
            (y > 0 && solid[idx - w] === 1) ||
            (y + 1 < h && solid[idx + w] === 1);
          if (touches) {
            out.setPixel(x, y, outlineColor, 0, 52, 1, false);
          }
        }
      }
    }

    return out;
  },
});
