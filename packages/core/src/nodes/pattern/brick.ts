import { hash01, posMod } from "../../graph/hash";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "pattern.brick",
  summary: "シームレス対応のレンガ・石積みタイル模様を描く。目地・互い違い・石ごとの色/高さばらつき・斜面ベベルを 1 ノードで作れ、pixel.shade と組み合わせると立体的な壁になる",
  inputs: {},
  params: {
    brickW: p.int({ default: 8, min: 3, max: 64, hardMin: 2, doc: "レンガ 1 個の幅（目地込み、px）。キャンバス幅の約数にするとシームレスになる" }),
    brickH: p.int({ default: 4, min: 3, max: 64, hardMin: 2, doc: "レンガ 1 個の高さ（目地込み、px）。キャンバス高さの約数にするとシームレスになる" }),
    mortar: p.int({ default: 1, min: 0, max: 4, hardMin: 0, doc: "目地の太さ（px）。0 で目地なし" }),
    stagger: p.number({ default: 0.5, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "奇数段の横ずらし比（0.5 で半個分ずれるレンガ積み）" }),
    bevel: p.int({ default: 1, min: 0, max: 4, hardMin: 0, doc: "レンガ縁の斜面幅（px）。pixel.shade で上・左にハイライト、下・右に影が付く" }),
    jitter: p.number({ default: 0.25, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "レンガ 1 個ごとの明るさ・高さのばらつき" }),
    roughness: p.number({ default: 0.15, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "レンガ表面の細かい凹凸ざらつき（高さへのノイズ）" }),
    chip: p.number({ default: 0, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "石の四隅をランダムに 1px 欠けさせる確率（0=角張ったレンガ、0.3〜0.6=手積み石壁）" }),
    ramp: p.ramp({ doc: "レンガ本体のパレットランプ（例: \"@brick\"）。pixel.shade で立体陰影が付く" }),
    color: p.color({ default: "#9e6b52", doc: "ramp 未指定時のレンガ色" }),
    mortarColor: p.color({ default: "#222034", doc: "目地の色（明示色として描かれ、pixel.shade で潰れない）" }),
    offset: p.vec2({ default: [0, 0], doc: "全体の位置ずらし [x, y]（px）" }),
    seed: p.int({ default: 1, animatable: false, doc: "乱数シード（整数）" }),
  },
  example: { brickW: 8, brickH: 4, mortar: 1, stagger: 0.5, bevel: 1, jitter: 0.25, ramp: "@brick", mortarColor: "@mortar", seed: 3 },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const buf = new PixelBuffer(w, h);
    const brickW = Math.max(2, ctx.int("brickW"));
    const brickH = Math.max(2, ctx.int("brickH"));
    const mortar = Math.min(ctx.int("mortar"), Math.min(brickW, brickH) - 1);
    const stagger = ctx.number("stagger");
    const bevel = ctx.int("bevel");
    const jitter = ctx.number("jitter");
    const roughness = ctx.number("roughness");
    const chip = ctx.number("chip");
    const rampVal = ctx.ramp("ramp");
    const fallbackColor = ctx.color("color") ?? [158, 107, 82, 255];
    const mortarColor = ctx.color("mortarColor") ?? [34, 32, 52, 255];
    const [ox, oy] = ctx.vec2("offset");
    const seed = ctx.int("seed");

    const colsPerTile = Math.max(1, Math.round(w / brickW));
    const rowsPerTile = Math.max(1, Math.round(h / brickH));
    const staggerPx = Math.round(brickW * stagger);

    const innerW = brickW - mortar;
    const innerH = brickH - mortar;

    for (let y = 0; y < h; y++) {
      const sy = posMod(y + Math.round(oy), h);
      const rowIdx = Math.floor(sy / brickH);
      const localY = sy - rowIdx * brickH;
      const rowShift = (rowIdx & 1) === 1 ? staggerPx : 0;

      for (let x = 0; x < w; x++) {
        const sx = posMod(x + Math.round(ox) + rowShift, w);
        const colIdx = Math.floor(sx / brickW);
        const localX = sx - colIdx * brickW;

        const isMortar = mortar > 0 && (localX >= innerW || localY >= innerH);
        const wrappedRow = posMod(rowIdx, rowsPerTile);
        const wrappedCol = posMod(colIdx, colsPerTile);
        let isChipped = false;
        if (!isMortar && chip > 0 && innerW >= 3 && innerH >= 3) {
          const isCornerX = localX === 0 ? 0 : localX === innerW - 1 ? 1 : -1;
          const isCornerY = localY === 0 ? 0 : localY === innerH - 1 ? 1 : -1;
          if (isCornerX !== -1 && isCornerY !== -1) {
            const cornerHash = hash01(wrappedCol * 2 + isCornerX, wrappedRow * 2 + isCornerY, seed, 509);
            if (cornerHash < chip * 0.5) isChipped = true;
          }
        }
        if (isMortar || isChipped) {
          if (mortarColor[3] > 0) {
            buf.setPixel(x, y, mortarColor, 0, 30, 1, false);
          }
          continue;
        }

        // キャンバス境界で折り返したレンガにも同じ ID を割り当て、完全シームレスにする
        const brickHash = hash01(wrappedCol, wrappedRow, seed, 211);
        const pixelNoise = hash01(posMod(x, w), posMod(y, h), seed, 307);

        // レンガ内部の端距離からベベル高さを算出
        const distL = localX;
        const distR = innerW - 1 - localX;
        const distT = localY;
        const distB = innerH - 1 - localY;
        const minEdge = Math.min(distL, distR, distT, distB);

        let bevelFactor = 1.0;
        if (bevel > 0 && minEdge < bevel) {
          bevelFactor = 0.45 + 0.55 * (minEdge / bevel);
        }

        // 上・左の端をわずかに高く、下・右を低くすることで、1px ベベルでも pixel.shade の法線が綺麗に立つ
        let directionalSlope = 0;
        if (distT === 0) directionalSlope += 16;
        if (distL === 0) directionalSlope += 12;
        if (distB === 0) directionalSlope -= 18;
        if (distR === 0) directionalSlope -= 14;

        const brickBaseH = 165 + (brickHash - 0.5) * 70 * jitter;
        const roughDelta = (pixelNoise - 0.5) * 48 * roughness;
        const hv = Math.max(40, Math.min(255, Math.round(brickBaseH * bevelFactor + directionalSlope + roughDelta)));

        const tone = Math.max(0.15, Math.min(0.9, 0.58 + (brickHash - 0.5) * 0.45 * jitter + (pixelNoise - 0.5) * 0.16 * roughness));
        const col = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : fallbackColor;
        buf.setPixel(x, y, col, rampVal.rampId, hv, 2 + ((wrappedRow * colsPerTile + wrappedCol) % 64), false);
      }
    }
    return buf;
  },
});
