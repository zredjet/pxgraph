// @pxgraph/runtime: 軽量な時代別ルック変換（HD-2D / SNES / FC / GB / PICO-8 / Sweetie16）。

import type { PxLookPreset } from "./types";

const PALETTES: Record<Exclude<PxLookPreset, "none" | "hd2d" | "snes">, readonly (readonly [number, number, number])[]> = {
  gb: [
    [15, 56, 15],
    [48, 98, 48],
    [139, 172, 15],
    [155, 188, 15],
  ],
  fc: [
    [15, 15, 15], [255, 255, 255], [124, 124, 124], [188, 188, 188],
    [0, 0, 252], [0, 120, 248], [60, 188, 252], [164, 228, 252],
    [168, 0, 32], [228, 0, 88], [248, 56, 0], [248, 120, 88],
    [252, 160, 68], [248, 216, 120], [0, 168, 0], [0, 184, 0],
    [184, 248, 24], [0, 136, 136], [104, 68, 252], [216, 0, 204],
  ],
  pico8: [
    [0, 0, 0], [29, 43, 83], [126, 37, 83], [0, 135, 81],
    [171, 82, 54], [95, 87, 79], [194, 195, 199], [255, 241, 232],
    [255, 0, 77], [255, 163, 0], [255, 236, 39], [0, 228, 54],
    [41, 173, 255], [131, 118, 156], [255, 119, 168], [255, 204, 170],
  ],
  sweetie16: [
    [26, 28, 44], [93, 39, 93], [177, 62, 83], [239, 125, 87],
    [255, 205, 117], [167, 240, 112], [56, 183, 100], [37, 113, 121],
    [41, 54, 111], [59, 93, 201], [65, 166, 246], [115, 239, 247],
    [244, 244, 244], [148, 176, 194], [86, 108, 134], [51, 60, 87],
  ],
};

const BAYER4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

function clamp255(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/**
 * ImageData へ時代別ルック変換（SNES 5bit量子化 / GB 4階調 / FC / PICO-8 / Sweetie16 / HD-2D 映画調コントラスト）をインプレース適用する。
 */
export function applyPxLook(imageData: ImageData, preset: PxLookPreset): ImageData {
  if (preset === "none") return imageData;
  const { data, width, height } = imageData;

  if (preset === "snes") {
    // 15-bit RGB555 量子化（SNES 実機色深度）
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! === 0) continue;
      data[i] = Math.round((data[i]! >> 3) * (255 / 31));
      data[i + 1] = Math.round((data[i + 1]! >> 3) * (255 / 31));
      data[i + 2] = Math.round((data[i + 2]! >> 3) * (255 / 31));
    }
    return imageData;
  }

  if (preset === "hd2d") {
    // わずかな S 字コントラスト＋暗部ネイビーティント＋明部ウォームティント
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! === 0) continue;
      const r = data[i]! / 255;
      const g = data[i + 1]! / 255;
      const b = data[i + 2]! / 255;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const cool = (1 - l) * 0.08;
      const warm = l * 0.06;
      data[i] = clamp255(((r - 0.5) * 1.12 + 0.5 + warm) * 255);
      data[i + 1] = clamp255(((g - 0.5) * 1.10 + 0.5 + warm * 0.4) * 255);
      data[i + 2] = clamp255(((b - 0.5) * 1.12 + 0.5 + cool) * 255);
    }
    return imageData;
  }

  const pal = PALETTES[preset];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3]! === 0) continue;
      const bayer = ((BAYER4[(y & 3) * 4 + (x & 3)]! / 16) - 0.5) * 24;
      const r = clamp255(data[i]! + bayer);
      const g = clamp255(data[i + 1]! + bayer);
      const b = clamp255(data[i + 2]! + bayer);
      if (preset === "gb") {
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        const idx = Math.min(3, Math.max(0, Math.floor(lum * 4)));
        const c = pal[idx]!;
        data[i] = c[0];
        data[i + 1] = c[1];
        data[i + 2] = c[2];
      } else {
        let best = pal[0]!;
        let bestD = Infinity;
        for (let k = 0; k < pal.length; k++) {
          const c = pal[k]!;
          const d = (r - c[0]) ** 2 * 2 + (g - c[1]) ** 2 * 4 + (b - c[2]) ** 2;
          if (d < bestD) {
            bestD = d;
            best = c;
          }
        }
        data[i] = best[0];
        data[i + 1] = best[1];
        data[i + 2] = best[2];
      }
    }
  }
  return imageData;
}
