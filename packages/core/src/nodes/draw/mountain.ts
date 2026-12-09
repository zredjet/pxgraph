import { hash01, posMod } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { DITHER_MODES, ditherThreshold, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const MOUNTAIN_STYLES = ["alpine", "craggy", "mesa", "volcanic"] as const;
export type MountainStyle = (typeof MOUNTAIN_STYLES)[number];

const DEFAULT_ROCK_RAMP: readonly Rgba[] = [
  [36, 44, 72, 255],
  [66, 78, 112, 255],
  [112, 126, 158, 255],
  [168, 180, 204, 255],
];

const DEFAULT_SNOW_RAMP: readonly Rgba[] = [
  [124, 154, 198, 255],
  [196, 218, 240, 255],
  [248, 250, 255, 255],
];

function periodicValueNoise1D(x: number, period: number, seed: number): number {
  const pLen = Math.max(2, Math.round(period));
  const fx = posMod(x, pLen);
  const i0 = Math.floor(fx);
  const i1 = (i0 + 1) % pLen;
  const f = fx - i0;
  const u = f * f * (3 - 2 * f);
  const v0 = hash01(i0, seed, 17);
  const v1 = hash01(i1, seed, 17);
  return v0 + (v1 - v0) * u;
}

function periodicFbm1D(x: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.55;
  let norm = 0;
  let freq = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * periodicValueNoise1D(x * freq, basePeriod * freq, seed + o * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return norm > 0 ? sum / norm : 0.5;
}

interface PeakSpec {
  cx: number;
  height: number;
  halfWidth: number;
  skew: number;
  spineBend: number;
  spineFreq: number;
  spinePhase: number;
  plateau: number;
}

export default defineNode({
  type: "draw.mountain",
  summary:
    "決定論的リッジ造形による多層アルプス・岩峰・メサ・火山連峰ジェネレータ。山頂から蛇行して降りる尾根稜線で太陽光側と影側を鮮明に分け、雪線・岩肌ディザ・横スクロール完全ループ・実 3D 法線マップ（normalOverride）を 1 ノードで描画する。",
  inputs: {
    in: { optional: true, doc: "任意の下地（空グラデーション・遠景雲等。省略時は透明キャンバスへ山脈のみ描く）" },
  },
  params: {
    style: p.enum({
      default: "alpine",
      options: MOUNTAIN_STYLES,
      doc: "山脈の地形スタイル（alpine=鋭い雪山連峰 / craggy=険しいファンタジー岩峰 / mesa=階段状の断崖台地 / volcanic=裾野の広い成層火山）。",
    }),
    baseY: p.int({
      default: -1,
      min: -1,
      max: 512,
      hardMin: -1,
      hardMax: 1024,
      doc: "山麓の底辺 Y 座標（負値でキャンバス最下端）。",
    }),
    peakHeight: p.int({
      default: 34,
      min: 8,
      max: 256,
      hardMin: 4,
      hardMax: 512,
      doc: "底辺から主峰山頂までの最大高さ（px）。",
    }),
    ridges: p.int({
      default: 2,
      min: 1,
      max: 4,
      hardMin: 1,
      hardMax: 6,
      doc: "奥から手前へ重なる山脈の層数（2〜3 で遠近感のある連峰）。",
    }),
    peaks: p.int({
      default: 3,
      min: 1,
      max: 10,
      hardMin: 1,
      hardMax: 24,
      doc: "キャンバス幅あたりの主峰数。",
    }),
    jaggedness: p.number({
      default: 0.45,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "稜線と岩肌の険しさ・ギザつき度合い（0=滑らか、0.4〜0.7=絵画的岩峰）。",
    }),
    snowLine: p.number({
      default: 0.62,
      min: 0.15,
      max: 1.1,
      hardMin: 0,
      hardMax: 1.2,
      doc: "雪が積もる標高割合（0..1。1.0 以上で冠雪なし。日向・尾根筋へ自然に雪が垂れ下がる）。",
    }),
    light: p.vec2({
      default: [-0.72, -0.68],
      doc: "太陽光方向 [lx, ly]（既定 [-0.72, -0.68] で左斜面が明るく右斜面が深い影に落ちる）。",
    }),
    ramp: p.ramp({
      default: "",
      doc: "山肌岩盤の明暗ランプ（省略時は既定の青灰アルプス岩ランプ）。",
    }),
    snowRamp: p.ramp({
      default: "",
      doc: "冠雪部分の明暗ランプ（影雪の氷青→日向雪の白。省略時は既定の 3 段雪ランプ）。",
    }),
    dither: p.enum({
      default: "blueNoise",
      options: DITHER_MODES,
      doc: "岩肌・雪線境界のディザ方式（blueNoise で自然な岩粒表現）。",
    }),
    scroll: p.number({
      default: 0,
      min: -4,
      max: 4,
      hardMin: -16,
      hardMax: 16,
      doc: "1 ループ（t=0..1）あたりの横スクロール周期数（整数値で完全シームレスループ）。",
    }),
    tile: p.bool({
      default: false,
      doc: "true にすると左右端がシームレスに折り返す連続山脈にする。",
    }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "峰配置と尾根形状の決定論シード。" }),
  },
  example: {
    style: "alpine",
    peakHeight: 36,
    ridges: 2,
    peaks: 3,
    snowLine: 0.58,
    dither: "blueNoise",
    ramp: "@mountain",
    snowRamp: "@snow",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const style = ctx.enumVal("style") as MountainStyle;
    const baseYP = ctx.int("baseY");
    const baseY = baseYP < 0 ? h : Math.min(h, Math.max(1, baseYP));
    const peakHeight = Math.max(4, ctx.int("peakHeight"));
    const ridges = Math.max(1, ctx.int("ridges"));
    const peakCount = Math.max(1, ctx.int("peaks"));
    const jagged = Math.max(0, Math.min(1, ctx.number("jaggedness")));
    const snowLine = ctx.number("snowLine");
    const lVec = ctx.vec2("light");
    const rockRampRes = ctx.ramp("ramp");
    const snowRampRes = ctx.ramp("snowRamp");
    const ditherMode = ctx.enumVal("dither") as DitherMode;
    const scroll = ctx.number("scroll");
    const tile = ctx.bool("tile") || scroll !== 0;
    const seed = ctx.int("seed");

    const rockRamp: readonly Rgba[] =
      rockRampRes.ramp && rockRampRes.ramp.colors.length >= 2 ? rockRampRes.ramp.colors : DEFAULT_ROCK_RAMP;
    const snowRamp: readonly Rgba[] =
      snowRampRes.ramp && snowRampRes.ramp.colors.length >= 2 ? snowRampRes.ramp.colors : DEFAULT_SNOW_RAMP;
    const rockRampId = rockRampRes.rampId;
    const snowRampId = snowRampRes.rampId;

    const lLen = Math.hypot(lVec[0], lVec[1], 0.45) || 1;
    const lx = lVec[0] / lLen;
    const ly = lVec[1] / lLen;
    const lz = 0.45 / lLen;

    const wrapDeltaX = (x: number, cx: number): number => {
      let d = x - cx;
      if (tile) {
        if (d > w * 0.5) d -= w;
        else if (d < -w * 0.5) d += w;
      }
      return d;
    };

    // 奥の層 (r=0) から手前の層 (r=ridges-1) へ順番に描画
    for (let r = 0; r < ridges; r++) {
      const depthFrac = ridges === 1 ? 1 : r / (ridges - 1); // 0=最遠景, 1=最前景
      const layerSeed = seed * 131 + r * 37 + 19;
      // 遠景の山ほど高く後ろから顔を出し、手前の山は少し低めで力強いコントラスト
      const layerHeightScale = ridges === 1 ? 1.0 : 1.04 - depthFrac * 0.24;
      const layerMaxH = Math.max(4, peakHeight * layerHeightScale);
      const layerPeakCount = Math.max(1, peakCount + (r % 2 === 1 ? 1 : 0));

      // スクロール速度（整数 scroll 指定時は各層とも厳密な整数周回にして完全シームレス）
      const scrollCycles =
        scroll === 0
          ? 0
          : Math.abs(scroll - Math.round(scroll)) < 1e-6
            ? Math.sign(scroll) * Math.max(1, Math.round((Math.abs(scroll) * (r + 1)) / ridges))
            : scroll * ((r + 1) / ridges);
      const scrollPx = Math.round(ctx.evalCtx.t * scrollCycles * w);

      // 主峰リスト生成
      const peaksList: PeakSpec[] = [];
      const spacing = w / layerPeakCount;
      for (let k = 0; k < layerPeakCount; k++) {
        const jitterScale = layerPeakCount === 1 ? 0.08 : 0.42;
        const jitter = (hash01(k, layerSeed, 1) - 0.5) * spacing * jitterScale;
        const cx =
          layerPeakCount === 1
            ? w * 0.5 + jitter + (r === 0 && ridges > 1 ? -w * 0.16 : r > 0 ? w * 0.08 : 0)
            : posMod((k + 0.5) * spacing + jitter + r * spacing * 0.37, w);
        // 中央付近の峰をわずかに高くして構図の主役を作る（tile=true 時は均等）
        const centerBias = tile ? 1.0 : 1.0 - Math.abs(cx / w - 0.5) * 0.22;
        const hVar = layerPeakCount === 1 ? 0.94 + hash01(k, layerSeed, 2) * 0.08 : 0.72 + hash01(k, layerSeed, 2) * 0.32;
        const pH = layerMaxH * hVar * centerBias;
        const halfW =
          spacing *
          (style === "craggy" ? 0.68 : style === "volcanic" ? 0.62 : style === "mesa" ? 0.82 : 0.88) *
          (0.84 + hash01(k, layerSeed, 3) * 0.32);
        const skew = (hash01(k, layerSeed, 4) - 0.5) * (style === "volcanic" ? 0.12 : 0.32);
        const spineBend = (hash01(k, layerSeed, 5) - 0.5) * halfW * (style === "volcanic" ? 0.18 : 0.48);
        const spineFreq = 1.4 + hash01(k, layerSeed, 6) * 1.4;
        const spinePhase = hash01(k, layerSeed, 7) * Math.PI * 2;
        const plateau = style === "mesa" ? 0.42 + hash01(k, layerSeed, 8) * 0.24 : 0;
        peaksList.push({ cx, height: pH, halfWidth: halfW, skew, spineBend, spineFreq, spinePhase, plateau });
      }

      // 各 X 列の標高と支配峰を事前計算
      const topYArr = new Float32Array(w);
      const ownerArr = new Int16Array(w);
      const baseFoot = layerMaxH * (style === "mesa" ? 0.14 : 0.22);

      for (let px = 0; px < w; px++) {
        const sx = tile ? posMod(px - scrollPx, w) : px - scrollPx;
        let bestH = baseFoot * (0.75 + 0.5 * periodicFbm1D((sx / w) * 6, 6, 2, layerSeed + 501));
        let bestOwner = 0;

        for (let k = 0; k < peaksList.length; k++) {
          const pk = peaksList[k]!;
          const dx = wrapDeltaX(sx, pk.cx);
          const effW = pk.halfWidth * (dx < 0 ? 1 - pk.skew : 1 + pk.skew);
          const u = Math.abs(dx) / Math.max(2, effW);
          if (u >= 1.15) continue;

          let prof: number;
          if (style === "alpine") {
            // 鋭く美しいアルプス三角稜線＋裾野のわずかな凹み
            const t = Math.max(0, 1 - u);
            prof = Math.pow(t, 1.24);
          } else if (style === "craggy") {
            // 切り立つ岩峰（急勾配＋段差肩）
            const t = Math.max(0, 1 - u);
            const shoulder = Math.sin(u * Math.PI * 3.0 + k * 1.7) * 0.08 * t;
            prof = Math.pow(t, 1.52) + shoulder;
          } else if (style === "mesa") {
            // 平らな頂上台地＋急崖＋裾野の崖錐
            if (u <= pk.plateau) {
              prof = 0.96;
            } else {
              const cliffU = (u - pk.plateau) / Math.max(0.08, 1 - pk.plateau);
              prof = Math.max(0, Math.pow(Math.max(0, 1 - cliffU), 2.35) * 0.96);
            }
          } else {
            // volcanic: 優美な成層火山シルエット＋山頂の浅いカルデラ窪み
            const t = Math.max(0, 1 - u);
            let vProf = Math.pow(t, 1.32);
            if (u < 0.16) {
              const crater = 1 - u / 0.16;
              vProf -= crater * crater * 0.12;
            }
            prof = Math.max(0, vProf);
          }

          const ridgeCrag =
            style === "mesa"
              ? (periodicFbm1D((sx / w) * 16, 16, 2, layerSeed + 200 + k * 7) - 0.5) * 0.07 * jagged
              : (periodicFbm1D((sx / w) * 14, 14, 3, layerSeed + 200 + k * 7) - 0.5) * 0.24 * jagged * (1 - u * 0.45);
          const candH = pk.height * Math.max(0, prof + ridgeCrag);
          if (candH > bestH) {
            bestH = candH;
            bestOwner = k;
          }
        }

        topYArr[px] = baseY - bestH;
        ownerArr[px] = bestOwner;
      }

      // 画素ごとに尾根稜線・岩面ファセット・雪線・3D 法線を描画
      for (let px = 0; px < w; px++) {
        const topY = Math.round(topYArr[px]!);
        if (topY >= baseY) continue;
        const sx = tile ? posMod(px - scrollPx, w) : px - scrollPx;
        const pk = peaksList[ownerArr[px]!]!;
        const peakTopY = baseY - pk.height;

        // 稜線の 1D 傾き（シルエット法線補助）
        const yL = topYArr[posMod(px - 1, w)]!;
        const yR = topYArr[posMod(px + 1, w)]!;
        const slopeX = (yR - yL) * 0.5;

        for (let py = Math.max(0, topY); py < baseY; py++) {
          const downFromPeak = Math.max(0, py - peakTopY);
          const vPeak = Math.max(0, Math.min(1.2, downFromPeak / Math.max(4, pk.height)));
          const relH = (baseY - py) / Math.max(4, layerMaxH);

          // 山頂から裾野へ蛇行する主尾根（スパイン）位置
          const spineOffset =
            Math.sin(vPeak * Math.PI * pk.spineFreq + pk.spinePhase) * pk.spineBend * vPeak +
            (periodicValueNoise1D(vPeak * 6 + pk.cx * 0.1, 16, layerSeed + 701) - 0.5) * 5.0 * jagged * vPeak;
          const dxFromSpine = wrapDeltaX(sx, pk.cx + spineOffset);

          // 尾根から左右斜め下へ派生する副稜線（リブ）と岩盤段差
          const absDx = Math.abs(dxFromSpine);
          const ribCoord = vPeak * 5.2 - (absDx / Math.max(4, pk.halfWidth)) * 3.8;
          const ribWave = Math.sin(ribCoord * Math.PI + pk.spinePhase * 0.7);
          const rockNoise =
            periodicValueNoise1D((sx + py * 0.45) * 0.28, Math.max(8, Math.round(w * 0.3)), layerSeed + 911) - 0.5;

          // 3D ファセット法線の合成（尾根左右で鮮明に明暗が割れる）
          let nx0: number;
          let ny0: number;
          let nz0: number;
          if (style === "mesa") {
            // 水平地層ステップ＋急崖側面（砂岩ビュートらしい横縞の段差）
            const strataBand = Math.sin(py * 0.85 + rockNoise * 0.65);
            const onCap = py - topY <= 2;
            const sideSlope = Math.tanh(dxFromSpine / Math.max(3.5, pk.halfWidth * 0.22));
            if (onCap) {
              nx0 = slopeX * 0.2;
              ny0 = -0.92;
              nz0 = 0.42;
            } else {
              nx0 = sideSlope * 0.64 + rockNoise * 0.14;
              ny0 = -0.22 + strataBand * 0.42;
              nz0 = 0.58;
            }
          } else {
            // 尾根の左右斜面を鋭く分割（手描きアルプス山脈の核心）
            const creaseSharp = style === "craggy" ? 1.8 : style === "volcanic" ? 3.4 : 2.2;
            const sideSlope = Math.tanh(dxFromSpine / creaseSharp);
            nx0 = sideSlope * 0.84 + ribWave * 0.24 * (0.5 + 0.5 * jagged) + rockNoise * 0.22 + slopeX * 0.12;
            ny0 = -0.44 - (1 - Math.abs(sideSlope)) * 0.24 + ribWave * 0.12;
            nz0 = 0.52;
          }

          const nLen = Math.hypot(nx0, ny0, nz0) || 1;
          const nx = nx0 / nLen;
          const ny = ny0 / nLen;
          const nz = nz0 / nLen;

          const ndotl = nx * lx + ny * ly + nz * lz;

          // 雪線判定（日向側・尾根上ほど雪が低く垂れ下がり、急峻な影壁では岩肌が露出する）
          let isSnow = false;
          if (snowLine < 0.995) {
            const ridgeSnowDip = Math.exp(-absDx / Math.max(2.5, pk.halfWidth * 0.24)) * 0.14;
            const lightSnowBias = ndotl > 0.05 ? -0.05 : 0.09;
            const cragBreak = (ribWave * 0.06 + rockNoise * 0.13) * (0.5 + 0.5 * jagged);
            const effSnowLine = snowLine - ridgeSnowDip + lightSnowBias + cragBreak;
            if (style === "mesa") {
              isSnow = relH >= snowLine && py - topY <= 3 + Math.round(Math.max(0, rockNoise + 0.3) * 2);
            } else {
              isSnow = relH >= effSnowLine;
            }
          }

          // 遠景山脈ほど少し空気遠近でハイライトを抑え、手前山脈の立体を際立たせる
          const depthAtten = ridges === 1 ? 1.0 : 0.78 + 0.22 * depthFrac;
          const rawLit = 0.42 + ndotl * 0.62;
          const baseLift = (1 - Math.min(1, relH)) * (ridges > 1 && r < ridges - 1 ? 0.14 : 0.04);
          let lit = Math.max(0, Math.min(1, rawLit * depthAtten + (1 - depthAtten) * 0.34 - baseLift * 0.25));
          // 山頂尾根の 1px 光の縁
          if (py === topY && ndotl > -0.05) {
            lit = Math.min(1, lit + 0.14);
          }

          const activeRamp = isSnow ? snowRamp : rockRamp;
          const activeRampId = isSnow ? snowRampId : rockRampId;
          const d = ditherThreshold(ditherMode, px, py) * (0.88 / Math.max(2, activeRamp.length));
          const idxR = Math.max(0, Math.min(activeRamp.length - 1, Math.round((lit + d) * (activeRamp.length - 1))));
          const col = activeRamp[idxR]!;

          const hVal = Math.max(
            40,
            Math.min(250, Math.round(64 + depthFrac * 68 + Math.min(1, relH) * 96 + Math.max(0, ndotl) * 18)),
          );
          out.setPixel(px, py, [col[0], col[1], col[2], 255], activeRampId, hVal, r + 1);
          out.setNormalOverride(px, py, nx, ny, nz);
        }
      }
    }

    return out;
  },
});
