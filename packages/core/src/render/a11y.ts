// Phase 11: 色覚多様性シミュレーション（P 型 / D 型 / T 型 / 明度グレースケール）＆明度対比診断。
// Viénot (1999) / Machado (2009) リニア RGB 行列変換による完全決定的・純粋 CPU 実装。

import { PixelBuffer } from "./buffer";

export type VisionMode = "deuteranopia" | "protanopia" | "tritanopia" | "grayscale";

type Mat3 = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

const CVD_MATRICES: Readonly<Record<Exclude<VisionMode, "grayscale">, Mat3>> = {
  // 2 型色覚（D 型・緑弱/緑盲）
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  // 1 型色覚（P 型・赤弱/赤盲）
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  // 3 型色覚（T 型・青黄）
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

function srgbToLin(v: number): number {
  const u = v / 255;
  return u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4);
}

function linToSrgb(u: number): number {
  const c = Math.max(0, Math.min(1, u));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

/** 1 枚の PixelBuffer へ指定の色覚シミュレーションを適用した新しい PixelBuffer を返す。 */
export function simulateVision(src: PixelBuffer, mode: VisionMode): PixelBuffer {
  const out = src.clone();
  const total = src.width * src.height;
  for (let i = 0; i < total; i++) {
    const p4 = i * 4;
    if (src.rgba[p4 + 3]! === 0) continue;
    const r = src.rgba[p4]!;
    const g = src.rgba[p4 + 1]!;
    const b = src.rgba[p4 + 2]!;

    if (mode === "grayscale") {
      const y = Math.max(0, Math.min(255, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
      out.rgba[p4] = y;
      out.rgba[p4 + 1] = y;
      out.rgba[p4 + 2] = y;
      continue;
    }

    const lr = srgbToLin(r);
    const lg = srgbToLin(g);
    const lb = srgbToLin(b);
    const m = CVD_MATRICES[mode];
    const nr = m[0][0] * lr + m[0][1] * lg + m[0][2] * lb;
    const ng = m[1][0] * lr + m[1][1] * lg + m[1][2] * lb;
    const nb = m[2][0] * lr + m[2][1] * lg + m[2][2] * lb;

    out.rgba[p4] = linToSrgb(nr);
    out.rgba[p4 + 1] = linToSrgb(ng);
    out.rgba[p4 + 2] = linToSrgb(nb);
  }
  return out;
}

export interface A11yContrastSummary {
  /** 元の不透明ユニーク色数 */
  uniqueColors: number;
  /** 明度レンジ (0..1) */
  lumaRange: number;
  /** 明度コントラスト比（最明 / 最暗 WCAG 相対輝度比） */
  wcagContrastRatio: number;
  /** D 型シミュレーション時に色が潰れて同一/近接に衝突したペア数 */
  deutanConfusions: number;
  /** P 型シミュレーション時の衝突ペア数 */
  protanConfusions: number;
  /** 視認性ランク（PASS / CAUTION） */
  verdict: "PASS" | "CAUTION";
}

function relativeLuminance(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
}

function countConfusions(colors: ReadonlyArray<readonly [number, number, number]>, mode: "deuteranopia" | "protanopia"): number {
  const m = CVD_MATRICES[mode];
  const sim = colors.map(([r, g, b]) => {
    const lr = srgbToLin(r);
    const lg = srgbToLin(g);
    const lb = srgbToLin(b);
    return [
      linToSrgb(m[0][0] * lr + m[0][1] * lg + m[0][2] * lb),
      linToSrgb(m[1][0] * lr + m[1][1] * lg + m[1][2] * lb),
      linToSrgb(m[2][0] * lr + m[2][1] * lg + m[2][2] * lb),
    ] as const;
  });

  let confusions = 0;
  for (let i = 0; i < colors.length; i++) {
    for (let j = i + 1; j < colors.length; j++) {
      const a = colors[i]!;
      const b = colors[j]!;
      const origDist = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (origDist < 65) continue; // 元から近いランプ隣段は除外
      const sa = sim[i]!;
      const sb = sim[j]!;
      const simDist = Math.hypot(sa[0] - sb[0], sa[1] - sb[1], sa[2] - sb[2]);
      if (simDist < 22) confusions++;
    }
  }
  return confusions;
}

/** フレーム群の色覚多様性・明度対比サマリーを算出する。 */
export function analyzeA11yContrast(frames: readonly PixelBuffer[]): A11yContrastSummary {
  const seen = new Map<string, readonly [number, number, number]>();
  let minL = 1;
  let maxL = 0;

  for (const f of frames) {
    for (let i = 0; i < f.rgba.length; i += 4) {
      if (f.rgba[i + 3]! < 128) continue;
      const r = f.rgba[i]!;
      const g = f.rgba[i + 1]!;
      const b = f.rgba[i + 2]!;
      const key = `${r},${g},${b}`;
      if (!seen.has(key)) {
        seen.set(key, [r, g, b]);
        const lum = relativeLuminance(r, g, b);
        if (lum < minL) minL = lum;
        if (lum > maxL) maxL = lum;
      }
    }
  }

  const colors = [...seen.values()];
  const lumaRange = colors.length > 0 ? Math.round((maxL - minL) * 1000) / 1000 : 0;
  const wcagContrastRatio =
    colors.length > 0 ? Math.round(((maxL + 0.05) / (minL + 0.05)) * 100) / 100 : 1;
  const deutanConfusions = countConfusions(colors, "deuteranopia");
  const protanConfusions = countConfusions(colors, "protanopia");
  const verdict: "PASS" | "CAUTION" = wcagContrastRatio >= 3.0 && deutanConfusions <= 3 ? "PASS" : "CAUTION";

  return {
    uniqueColors: colors.length,
    lumaRange,
    wcagContrastRatio,
    deutanConfusions,
    protanConfusions,
    verdict,
  };
}
