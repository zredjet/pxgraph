// 色・色空間（RGB/HSL）・色相シフト付きドット絵ランプ生成・パレットスナップ。

import type { CompiledPalette, Rgba } from "./types";

export const TRANSPARENT: Rgba = [0, 0, 0, 0];

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/** `#rgb` / `#rgba` / `#rrggbb` / `#rrggbbaa` または `"transparent"` を RGBA へ変換する。失敗時は null。 */
export function parseHexColor(text: string): Rgba | null {
  const trimmed = text.trim();
  if (trimmed === "transparent") return TRANSPARENT;
  if (!trimmed.startsWith("#")) return null;
  const hex = trimmed.slice(1);
  if (!/^[0-9a-fA-F]+$/.test(hex)) return null;
  if (hex.length === 3 || hex.length === 4) {
    const r = parseInt(hex[0]! + hex[0]!, 16);
    const g = parseInt(hex[1]! + hex[1]!, 16);
    const b = parseInt(hex[2]! + hex[2]!, 16);
    const a = hex.length === 4 ? parseInt(hex[3]! + hex[3]!, 16) : 255;
    return [r, g, b, a];
  }
  if (hex.length === 6 || hex.length === 8) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) : 255;
    return [r, g, b, a];
  }
  return null;
}

export function formatHexColor(c: Rgba): string {
  const h = (n: number) => clampByte(n).toString(16).padStart(2, "0");
  if (c[3] === 255) return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
  return `#${h(c[0])}${h(c[1])}${h(c[2])}${h(c[3])}`;
}

export function rgbToHsl(r: number, g: number, b: number): [h: number, s: number, l: number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return [h, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [r: number, g: number, b: number] {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp01(s);
  const ln = clamp01(l);
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [clampByte((r + m) * 255), clampByte((g + m) * 255), clampByte((b + m) * 255)];
}

export function darkenColor(c: Rgba, amount: number): Rgba {
  const k = clamp01(1 - clamp01(amount));
  return [clampByte(c[0] * k), clampByte(c[1] * k), clampByte(c[2] * k), c[3]];
}

export function lightenColor(c: Rgba, amount: number): Rgba {
  const t = clamp01(amount);
  return [
    clampByte(c[0] + (255 - c[0]) * t),
    clampByte(c[1] + (255 - c[1]) * t),
    clampByte(c[2] + (255 - c[2]) * t),
    c[3],
  ];
}

export function shiftHueColor(c: Rgba, deg: number): Rgba {
  const [h, s, l] = rgbToHsl(c[0], c[1], c[2]);
  const [r, g, b] = hslToRgb(h + deg, s, l);
  return [r, g, b, c[3]];
}

export function saturateColor(c: Rgba, factor: number): Rgba {
  const [h, s, l] = rgbToHsl(c[0], c[1], c[2]);
  const [r, g, b] = hslToRgb(h, clamp01(s * Math.max(0, factor)), l);
  return [r, g, b, c[3]];
}

export function mixColor(a: Rgba, b: Rgba, ratio: number): Rgba {
  const t = clamp01(ratio);
  return [
    clampByte(a[0] + (b[0] - a[0]) * t),
    clampByte(a[1] + (b[1] - a[1]) * t),
    clampByte(a[2] + (b[2] - a[2]) * t),
    clampByte(a[3] + (b[3] - a[3]) * t),
  ];
}

export function withAlphaColor(c: Rgba, alpha01: number): Rgba {
  return [c[0], c[1], c[2], clampByte(clamp01(alpha01) * 255)];
}

export function colorLuma(c: Rgba): number {
  return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
}

export function colorDistSq(a: Rgba, b: Rgba): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  // 人間の視感重みに近い簡易距離
  return dr * dr * 2 + dg * dg * 4 + db * db * 3;
}

export function nearestColor(target: Rgba, candidates: readonly Rgba[]): Rgba {
  if (candidates.length === 0) return target;
  let best = candidates[0]!;
  let bestD = Infinity;
  for (const c of candidates) {
    if (c[3] === 0) continue;
    const d = colorDistSq(target, c);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return [best[0], best[1], best[2], target[3]];
}

export function collectPaletteOpaqueColors(palette: CompiledPalette): Rgba[] {
  const list: Rgba[] = [];
  for (const c of palette.colors.values()) {
    if (c[3] > 0) list.push(c);
  }
  for (const r of palette.ramps.values()) {
    for (const c of r.colors) {
      if (c[3] > 0) list.push(c);
    }
  }
  return list;
}

export function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  const d = (((toDeg - fromDeg) % 360) + 540) % 360 - 180;
  if (Math.abs(d) < 1) return 0;
  return d;
}

/**
 * ドット絵用の色相シフト付き明暗ランプを自動生成する（暗い色 -> 明るい色の昇順）。
 * 影側は青紫（250°）へ、ハイライト側は黄（55°）へ自然に寄せる。
 * 第 5/6 引数 darkL / lightL（0..1）で最暗・最明の明度レンジを直接指定できる。
 */
export function generateHueShiftRamp(
  base: Rgba,
  count: number,
  shadowHueDeg?: number,
  lightHueDeg?: number,
  darkL?: number,
  lightL?: number,
): Rgba[] {
  const n = Math.max(2, Math.min(8, Math.round(count)));
  const [h, s, l] = rgbToHsl(base[0], base[1], base[2]);

  const autoShadowShift =
    s < 0.06 ? 0 : Math.sign(shortestAngleDelta(h, 250)) * Math.min(26, Math.abs(shortestAngleDelta(h, 250)) * 0.35);
  const autoLightShift =
    s < 0.06 ? 0 : Math.sign(shortestAngleDelta(h, 55)) * Math.min(22, Math.abs(shortestAngleDelta(h, 55)) * 0.35);

  const shadowShift = shadowHueDeg ?? autoShadowShift;
  const lightShift = lightHueDeg ?? autoLightShift;

  const basePos = n <= 2 ? 1 : (n - 1) * 0.62;
  const minL = darkL !== undefined ? clamp01(darkL) : Math.max(0.08, Math.min(l * 0.36, 0.24));
  const maxL = lightL !== undefined ? clamp01(lightL) : Math.min(0.95, Math.max(l + (1 - l) * 0.58, l + 0.14));

  const out: Rgba[] = [];
  for (let i = 0; i < n; i++) {
    if (
      i === Math.round(basePos) &&
      shadowHueDeg === undefined &&
      lightHueDeg === undefined &&
      darkL === undefined &&
      lightL === undefined
    ) {
      out.push([base[0], base[1], base[2], base[3]]);
      continue;
    }
    if (i < basePos) {
      const u = basePos === 0 ? 0 : 1 - i / basePos;
      const targetL = l + (minL - l) * Math.pow(u, 0.92);
      const targetS = s < 0.06 ? Math.min(0.14, s + 0.08 * u) : clamp01(s * (1 + 0.16 * u));
      const targetH = s < 0.06 ? 245 : h + shadowShift * u;
      const [r, g, b] = hslToRgb(targetH, targetS, targetL);
      out.push([r, g, b, base[3]]);
    } else {
      const span = n - 1 - basePos;
      const u = span <= 0 ? 0 : (i - basePos) / span;
      const targetL = l + (maxL - l) * Math.pow(u, 0.9);
      const targetS = clamp01(s * (1 - 0.18 * u));
      const targetH = s < 0.06 ? 55 : h + lightShift * u;
      const [r, g, b] = hslToRgb(targetH, targetS, targetL);
      out.push([r, g, b, base[3]]);
    }
  }
  return out;
}

/** セレクティブアウトライン用に、ある色を青紫方向へ少し寄せて大きく暗くした輪郭色を作る。 */
export function darkenForOutline(c: Rgba, amount = 0.58): Rgba {
  const [h, s, l] = rgbToHsl(c[0], c[1], c[2]);
  const shift = s < 0.06 ? 0 : Math.sign(shortestAngleDelta(h, 255)) * Math.min(18, Math.abs(shortestAngleDelta(h, 255)) * 0.25);
  const targetH = s < 0.06 ? 250 : h + shift;
  const targetS = s < 0.06 ? 0.12 : clamp01(s * 1.15);
  const targetL = Math.max(0.06, l * (1 - clamp01(amount)));
  const [r, g, b] = hslToRgb(targetH, targetS, targetL);
  return [r, g, b, 255];
}

// ============================================================
// Phase 11: OKLab / OKLCH 知覚均等色空間 & OKLCH ドット絵ランプ
// Björn Ottosson OKLab 公式変換係数（純粋 CPU・完全決定的）
// ============================================================

function srgbToLinear(c: number): number {
  const u = c / 255;
  return u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4);
}

function linearToSrgb(u: number): number {
  const v = clamp01(u);
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return clampByte(s * 255);
}

export function rgbToOklab(r: number, g: number, b: number): [L: number, a: number, b: number] {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bk = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, a, bk];
}

/** 2 色間の OKLab 知覚色差 ΔE（0 = 同色、~0.04 = 僅差、>=0.12 = 明確な差）。 */
export function oklabDeltaE(c1: Rgba, c2: Rgba): number {
  if (c1[3] === 0 && c2[3] === 0) return 0;
  if (c1[3] === 0 || c2[3] === 0) return 1;
  const [l1, a1, b1] = rgbToOklab(c1[0], c1[1], c1[2]);
  const [l2, a2, b2] = rgbToOklab(c2[0], c2[1], c2[2]);
  const da = (c1[3] - c2[3]) / 255;
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2, da * 0.5);
}

export function rgbToOklch(r: number, g: number, b: number): [L: number, C: number, hDeg: number] {
  const [L, a, bk] = rgbToOklab(r, g, b);
  const C = Math.hypot(a, bk);
  let h = (Math.atan2(bk, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return [L, C, h];
}

function oklchToLinearRgb(L: number, C: number, hDeg: number): [number, number, number] {
  const rad = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const bk = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * bk;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * bk;
  const s_ = L - 0.0894841775 * a - 1.291485548 * bk;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** sRGB 色域内に収まる最大彩度へ二分探索クランプして鮮やかさを保つ OKLCH -> RGB 変換。 */
export function oklchToRgb(L: number, C: number, hDeg: number): [r: number, g: number, b: number] {
  const cl = clamp01(L);
  const cc = Math.max(0, C);
  const inGamut = (rgb: [number, number, number]) =>
    rgb[0] >= -0.0005 && rgb[0] <= 1.0005 && rgb[1] >= -0.0005 && rgb[1] <= 1.0005 && rgb[2] >= -0.0005 && rgb[2] <= 1.0005;

  const direct = oklchToLinearRgb(cl, cc, hDeg);
  if (inGamut(direct)) {
    return [linearToSrgb(direct[0]), linearToSrgb(direct[1]), linearToSrgb(direct[2])];
  }

  let lo = 0;
  let hi = cc;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5;
    if (inGamut(oklchToLinearRgb(cl, mid, hDeg))) lo = mid;
    else hi = mid;
  }
  const safe = oklchToLinearRgb(cl, lo, hDeg);
  return [linearToSrgb(safe[0]), linearToSrgb(safe[1]), linearToSrgb(safe[2])];
}

/**
 * OKLCH 知覚均等色空間ベースのドット絵明暗ランプ（暗い色 -> 明るい色の昇順）。
 * 黄色〜肌色が影で濁らず、青〜紫もハイライトが均等に抜ける。
 * 影は青紫（OKLCH ~275°）または赤橙方向へ、ハイライトは暖黄（OKLCH ~95°）へ自然にシフトする。
 */
export function generateOklchRamp(
  base: Rgba,
  count: number,
  shadowHueDeg?: number,
  lightHueDeg?: number,
  darkL?: number,
  lightL?: number,
): Rgba[] {
  const n = Math.max(2, Math.min(8, Math.round(count)));
  const [L, C, h] = rgbToOklch(base[0], base[1], base[2]);
  const isNeutral = C < 0.025;

  // OKLCH では黄が ~95°、暖赤が ~30°、青紫が ~275°。
  // 肌/黄系（50°..110°）の影は赤み方向（35°）へ寄せると濁らずリッチな影になる。
  const shadowAnchor = h >= 45 && h <= 115 ? 35 : 275;
  const autoShadowShift = isNeutral
    ? 0
    : Math.sign(shortestAngleDelta(h, shadowAnchor)) * Math.min(30, Math.abs(shortestAngleDelta(h, shadowAnchor)) * 0.36);
  const autoLightShift = isNeutral
    ? 0
    : Math.sign(shortestAngleDelta(h, 95)) * Math.min(24, Math.abs(shortestAngleDelta(h, 95)) * 0.32);

  const shadowShift = shadowHueDeg ?? autoShadowShift;
  const lightShift = lightHueDeg ?? autoLightShift;

  const basePos = n <= 2 ? 1 : (n - 1) * 0.6;
  const minL = darkL !== undefined ? clamp01(darkL) : Math.max(0.22, Math.min(L * 0.48, 0.36));
  const maxL = lightL !== undefined ? clamp01(lightL) : Math.min(0.96, Math.max(L + (1 - L) * 0.56, L + 0.14));

  const out: Rgba[] = [];
  for (let i = 0; i < n; i++) {
    if (
      i === Math.round(basePos) &&
      shadowHueDeg === undefined &&
      lightHueDeg === undefined &&
      darkL === undefined &&
      lightL === undefined
    ) {
      out.push([base[0], base[1], base[2], base[3]]);
      continue;
    }
    if (i < basePos) {
      const u = basePos === 0 ? 0 : 1 - i / basePos;
      const tL = L + (minL - L) * Math.pow(u, 0.94);
      const tC = isNeutral ? Math.min(0.035, C + 0.02 * u) : C * (1 + 0.12 * u - 0.18 * u * u);
      const tH = isNeutral ? 275 : h + shadowShift * u;
      const [r, g, b] = oklchToRgb(tL, tC, tH);
      out.push([r, g, b, base[3]]);
    } else {
      const span = n - 1 - basePos;
      const u = span <= 0 ? 0 : (i - basePos) / span;
      const tL = L + (maxL - L) * Math.pow(u, 0.92);
      const tC = C * (1 - 0.32 * u);
      const tH = isNeutral ? 95 : h + lightShift * u;
      const [r, g, b] = oklchToRgb(tL, tC, tH);
      out.push([r, g, b, base[3]]);
    }
  }
  return out;
}

/**
 * Phase 20: OKLCH 色相ブリッジ調和ランプ生成（暗い色 -> 明るい色の昇順）。
 * 異なる素材色（葉・服・鎧・石など）の暗部を共通の影アンカー色（shadowAnchor）へ、
 * 明部を共通の光源アンカー色（lightAnchor）へ最短色相角で滑らかに収束させ、
 * 絵画的な統一感（hue-bridged palette harmony）を生み出す。
 */
export function generateBridgeRamp(
  base: Rgba,
  count: number,
  shadowAnchor: Rgba,
  lightAnchor: Rgba,
  darkL?: number,
  lightL?: number,
): Rgba[] {
  const n = Math.max(2, Math.min(8, Math.round(count)));
  const [bL, bC, bH] = rgbToOklch(base[0], base[1], base[2]);
  const [sL, sC, sH] = rgbToOklch(shadowAnchor[0], shadowAnchor[1], shadowAnchor[2]);
  const [lL, lC, lH] = rgbToOklch(lightAnchor[0], lightAnchor[1], lightAnchor[2]);

  const baseNeutral = bC < 0.02;
  const shadowNeutral = sC < 0.015;
  const lightNeutral = lC < 0.015;

  const basePos = n <= 2 ? 1 : (n - 1) * 0.56;
  const minL = darkL !== undefined ? clamp01(darkL) : Math.max(0.16, Math.min(sL + 0.04, bL * 0.46, 0.36));
  const maxL = lightL !== undefined ? clamp01(lightL) : Math.min(0.97, Math.max(lL * 0.96, bL + (1 - bL) * 0.54, bL + 0.14));

  const out: Rgba[] = [];
  for (let i = 0; i < n; i++) {
    if (i < basePos) {
      const u = basePos === 0 ? 0 : 1 - i / basePos; // 0 (base) .. 1 (deepest shadow)
      const tL = bL + (minL - bL) * Math.pow(u, 0.92);
      const bridgeW = Math.pow(u, 1.08) * 0.72;
      let tH: number;
      if (shadowNeutral) {
        tH = bH;
      } else if (baseNeutral) {
        tH = sH;
      } else {
        tH = bH + shortestAngleDelta(bH, sH) * bridgeW;
      }
      const targetShadowC = shadowNeutral ? bC * 0.35 : Math.max(sC * 0.92, bC * 0.55);
      const tC = baseNeutral
        ? bC + (sC * 0.78 - bC) * bridgeW
        : bC + (targetShadowC - bC) * Math.pow(u, 0.95);
      const [r, g, b] = oklchToRgb(tL, Math.max(0, tC), tH);
      out.push([r, g, b, base[3]]);
    } else {
      const span = n - 1 - basePos;
      const u = span <= 0 ? 0 : (i - basePos) / span; // 0 (base) .. 1 (brightest light)
      const tL = bL + (maxL - bL) * Math.pow(u, 0.9);
      const bridgeW = Math.pow(u, 1.05) * 0.68;
      let tH: number;
      if (lightNeutral) {
        tH = bH;
      } else if (baseNeutral) {
        tH = lH;
      } else {
        tH = bH + shortestAngleDelta(bH, lH) * bridgeW;
      }
      const targetLightC = lightNeutral ? bC * 0.25 : Math.min(0.22, Math.max(lC * 0.95, bC * 0.42));
      const tC = baseNeutral
        ? bC + (lC * 0.65 - bC) * bridgeW
        : bC + (targetLightC - bC) * Math.pow(u, 0.95);
      const [r, g, b] = oklchToRgb(tL, Math.max(0, tC), tH);
      out.push([r, g, b, base[3]]);
    }
  }
  return out;
}
