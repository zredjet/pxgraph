// Phase 29: 106 番目ノード `pixel.autoNormal`
// 取り込み画像（Nano Banana 3 等の AI 生成ドット絵含む）や通常スプライトから、
// 厳密ユークリッド距離場（SDF 膨張）＋明度マイクロ凹凸を組み合わせた HD-2D 3D 法線マップ（normalOverride）と
// 自動自発光マスク（emissiveMap）・光沢マップ（specularMap）を生成する。

import { colorLuma, rgbToHsl } from "../../graph/color";
import { posMod } from "../../graph/hash";
import { FLAG_SHADOW, PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const AUTO_NORMAL_MODES = ["hybrid", "inflated", "bevel", "luma"] as const;
export type AutoNormalMode = (typeof AUTO_NORMAL_MODES)[number];

const INF = 1e9;

/** Felzenszwalb-Huttenlocher 1D 厳密ユークリッド距離変換（O(N)・完全決定的）。 */
function edt1d(f: Float64Array, n: number, out: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = 0;
    for (;;) {
      const vk = v[k]!;
      s = (f[q]! + q * q - (f[vk]! + vk * vk)) / (2 * (q - vk));
      if (s > z[k]!) break;
      k--;
      if (k < 0) {
        k = 0;
        break;
      }
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    const d = q - v[k]!;
    out[q] = d * d + f[v[k]!]!;
  }
}

/** 2D 厳密ユークリッド内側距離場（シルエット外縁からの距離 px）を計算する。 */
function computeInsideSdf(src: PixelBuffer, tile: boolean): Float32Array {
  const w = src.width;
  const h = src.height;
  const distSq = new Float64Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const opaque = src.rgba[idx * 4 + 3]! > 0 && (src.flags[idx]! & FLAG_SHADOW) === 0;
      if (!opaque) {
        distSq[idx] = 0;
      } else if (!tile && (x === 0 || y === 0 || x === w - 1 || y === h - 1)) {
        // キャンバス境界に接している場合も外縁距離 1 とみなす
        distSq[idx] = 1;
      } else {
        distSq[idx] = INF;
      }
    }
  }

  const maxDim = Math.max(w, h);
  const f = new Float64Array(maxDim);
  const d = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);

  // 列方向（Y）
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = distSq[y * w + x]!;
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) distSq[y * w + x] = d[y]!;
  }
  // 行方向（X）
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) f[x] = distSq[row + x]!;
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) distSq[row + x] = d[x]!;
  }

  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    out[i] = Math.sqrt(Math.max(0, distSq[i]!));
  }
  return out;
}

export default defineNode({
  type: "pixel.autoNormal",
  summary:
    "取り込み画像（Nano Banana 3 等）や一般スプライトから SDF 膨張＋明度凹凸で HD-2D 3D 法線マップ（normalOverride）・自発光（emissiveMap）・光沢（specularMap）を自動生成する",
  inputs: {
    in: { optional: false, doc: "入力スプライト" },
    mask: { optional: true, doc: "省略可。指定すると自発光（emissiveMap）の適用範囲をこのマスク内に限定する" },
  },
  params: {
    mode: p.enum({
      default: "hybrid",
      options: AUTO_NORMAL_MODES,
      doc: "法線生成方式（hybrid=SDF球面膨張＋明度凹凸 / inflated=滑らか球面膨張 / bevel=角落とし / luma=明度凹凸のみ）",
    }),
    depth: p.number({ default: 1.6, min: 0.2, max: 4.0, hardMin: 0.05, hardMax: 8.0, doc: "3D 法線の立体勾配強度" }),
    bevelRadius: p.number({ default: 6.0, min: 1.5, max: 24.0, hardMin: 1, hardMax: 64, doc: "SDF 膨張が頂点へ達する半径（px）" }),
    lumaWeight: p.number({ default: 0.4, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "hybrid 時の明度マイクロ凹凸の寄与比率" }),
    smooth: p.int({ default: 1, min: 0, max: 3, hardMin: 0, hardMax: 4, animatable: false, doc: "高さ場の事前平滑化回数（0 でシャープ、1〜2 で滑らか）" }),
    autoEmissive: p.bool({ default: true, doc: "高輝度・高彩度アクセントから HD-2D 自発光マップ（emissiveMap）を自動抽出する" }),
    emissiveLuma: p.number({ default: 0.78, min: 0.3, max: 0.98, hardMin: 0.1, hardMax: 1, doc: "自発光と判定する最小輝度（0..1）" }),
    emissiveSat: p.number({ default: 0.32, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "自発光と判定する最小彩度（0..1。極白 >=0.93 は彩度無視）" }),
    emissiveStrength: p.number({ default: 0.85, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "抽出する自発光の強さ" }),
    autoSpecular: p.bool({ default: true, doc: "明部ハイライトから HD-2D スペキュラ光沢（specularMap）を自動生成する" }),
    specularStrength: p.number({ default: 0.6, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "抽出するスペキュラ光沢の強さ" }),
    tile: p.bool({ default: false, doc: "true のとき上下左右シームレス折り返しで法線を計算する" }),
  },
  example: { in: "sprite", mode: "hybrid", depth: 1.6, autoEmissive: true, autoSpecular: true },
  execute(ctx) {
    const src = ctx.input("in");
    if (!src) return new PixelBuffer(ctx.canvas.width, ctx.canvas.height);
    const mask = ctx.input("mask");

    const mode = ctx.enumVal("mode") as AutoNormalMode;
    const depth = ctx.number("depth");
    const bevelRadius = Math.max(1, ctx.number("bevelRadius"));
    const lumaWeight = ctx.number("lumaWeight");
    const smoothPasses = ctx.int("smooth");
    const autoEmissive = ctx.bool("autoEmissive");
    const emissiveLuma = ctx.number("emissiveLuma");
    const emissiveSat = ctx.number("emissiveSat");
    const emissiveStrength = ctx.number("emissiveStrength");
    const autoSpecular = ctx.bool("autoSpecular");
    const specularStrength = ctx.number("specularStrength");
    const tile = ctx.bool("tile");

    const w = src.width;
    const h = src.height;
    const out = src.clone();
    const sdf = computeInsideSdf(src, tile);

    // 1. 連続高さ場 heightField (0..1) を構築
    let hf = new Float32Array(w * h);
    const opaqueMask = new Uint8Array(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        if (src.rgba[p4 + 3]! === 0 || (src.flags[idx]! & FLAG_SHADOW) !== 0) continue;
        opaqueMask[idx] = 1;

        const luma = colorLuma([src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!, 255]);
        const d = sdf[idx]!;
        const u = Math.min(1, d / bevelRadius);
        const pillow = Math.sqrt(Math.max(0, 1 - (1 - u) * (1 - u)));

        let hv = 0;
        if (mode === "inflated") hv = pillow;
        else if (mode === "bevel") hv = u;
        else if (mode === "luma") hv = luma;
        else hv = pillow * (1 - lumaWeight * 0.55) + luma * (lumaWeight * 0.55);

        hf[idx] = hv;
      }
    }

    // 2. 不透明シルエット内部のみで高さ場を平滑化（外周段差のにじみ防止）
    for (let pass = 0; pass < smoothPasses; pass++) {
      const next = new Float32Array(hf);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (!opaqueMask[idx]!) continue;
          let sum = hf[idx]! * 4;
          let wt = 4;
          const neighbors: Array<[number, number, number]> = [
            [x - 1, y, 2],
            [x + 1, y, 2],
            [x, y - 1, 2],
            [x, y + 1, 2],
            [x - 1, y - 1, 1],
            [x + 1, y - 1, 1],
            [x - 1, y + 1, 1],
            [x + 1, y + 1, 1],
          ];
          for (const [nx, ny, wgt] of neighbors) {
            const sx = tile ? posMod(nx, w) : nx;
            const sy = tile ? posMod(ny, h) : ny;
            if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
            const nIdx = sy * w + sx;
            if (!opaqueMask[nIdx]!) continue;
            sum += hf[nIdx]! * wgt;
            wt += wgt;
          }
          next[idx] = sum / wt;
        }
      }
      hf = next;
    }

    // 3. 3x3 Sobel 勾配からタンジェント空間 3D 法線を算出し normalOverride & heightMap へ書き込み
    const sampleH = (x: number, y: number): number => {
      const sx = tile ? posMod(x, w) : x;
      const sy = tile ? posMod(y, h) : y;
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) return 0;
      const idx = sy * w + sx;
      return opaqueMask[idx]! ? hf[idx]! : 0;
    };

    const normalBuf = out.ensureNormalOverride();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (!opaqueMask[idx]!) continue;
        const p4 = idx * 4;

        out.heightMap[idx] = Math.max(16, Math.min(255, Math.round(hf[idx]! * 235 + 18)));

        const tl = sampleH(x - 1, y - 1);
        const t = sampleH(x, y - 1);
        const tr = sampleH(x + 1, y - 1);
        const l = sampleH(x - 1, y);
        const r = sampleH(x + 1, y);
        const bl = sampleH(x - 1, y + 1);
        const b = sampleH(x, y + 1);
        const br = sampleH(x + 1, y + 1);

        const gx = (tr + 2 * r + br - (tl + 2 * l + bl)) * 0.25;
        const gy = (bl + 2 * b + br - (tl + 2 * t + tr)) * 0.25;

        let nx = -gx * depth * 2.2;
        let ny = gy * depth * 2.2;
        let nz = 1.0;
        const len = Math.hypot(nx, ny, nz);
        nx /= len;
        ny /= len;
        nz /= len;

        normalBuf[p4] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
        normalBuf[p4 + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
        normalBuf[p4 + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
        normalBuf[p4 + 3] = 255;

        // 4. 自動自発光（emissiveMap）＆自動光沢（specularMap）
        const rr = src.rgba[p4]!;
        const gg = src.rgba[p4 + 1]!;
        const bb = src.rgba[p4 + 2]!;
        const luma = colorLuma([rr, gg, bb, 255]);
        const [, sat] = rgbToHsl(rr, gg, bb);

        if (autoEmissive && emissiveStrength > 0) {
          const inMask = !mask || mask.rgba[p4 + 3]! > 0;
          if (inMask && ((luma >= emissiveLuma && sat >= emissiveSat) || luma >= 0.93)) {
            const boost = luma >= 0.93 ? 1 : Math.min(1, (luma - emissiveLuma) / Math.max(0.05, 1 - emissiveLuma) * 0.6 + 0.4);
            const ev = Math.max(0, Math.min(255, Math.round(boost * emissiveStrength * 255)));
            if (ev > out.emissiveMap[idx]!) out.emissiveMap[idx] = ev;
          }
        }

        if (autoSpecular && specularStrength > 0 && luma >= 0.55) {
          const ridge = Math.min(1, Math.hypot(gx, gy) * 2.0);
          const sv = Math.max(
            0,
            Math.min(255, Math.round(((luma - 0.55) / 0.45 * 0.7 + ridge * 0.3) * specularStrength * 255)),
          );
          if (sv > out.specularMap[idx]!) out.specularMap[idx] = sv;
        }
      }
    }

    return out;
  },
});
