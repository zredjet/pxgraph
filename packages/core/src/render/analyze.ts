// 既存ドット絵 PNG の解析（Phase 3 `pxgraph analyze`）。
// 色分布・明度順グループ化・孤立ドット・二重線・推奨 palette JSON を抽出する。

import { formatHexColor, rgbToHsl } from "../graph/color";
import type { DecodedImage, Rgba } from "../graph/types";
import { PixelBuffer } from "./buffer";
import { analyzeFrames } from "./diagnostics";

export interface AnalyzedColorEntry {
  hex: string;
  count: number;
  ratio: number;
  hue: number;
  sat: number;
  light: number;
}

export interface ImageAnalysis {
  width: number;
  height: number;
  opaque: number;
  coverage: number;
  bbox: [number, number, number, number] | null;
  uniqueColors: number;
  semiAlpha: number;
  orphans: [number, number][];
  doubleOutlines: [number, number][];
  colors: AnalyzedColorEntry[];
  suggestedPalette: Record<string, string | string[]>;
}

export function analyzeImage(image: DecodedImage): ImageAnalysis {
  const buf = new PixelBuffer(image.width, image.height);
  buf.rgba.set(image.rgba);

  const diag = analyzeFrames([buf], {
    width: image.width,
    height: image.height,
    frames: 1,
    fps: 8,
    loop: false,
    tile: false,
    anchor: [Math.floor(image.width / 2), image.height - 1],
    allowSemiAlpha: false,
  });
  const st = diag.frames[0]!;

  const counts = new Map<string, { rgba: Rgba; count: number }>();
  for (let i = 0; i < image.rgba.length; i += 4) {
    const a = image.rgba[i + 3]!;
    if (a === 0) continue;
    const rgba: Rgba = [image.rgba[i]!, image.rgba[i + 1]!, image.rgba[i + 2]!, a];
    const hex = formatHexColor(rgba);
    const cur = counts.get(hex);
    if (cur) cur.count++;
    else counts.set(hex, { rgba, count: 1 });
  }

  const totalOpaque = Math.max(1, st.opaque);
  const colors: AnalyzedColorEntry[] = [...counts.entries()]
    .map(([hex, { rgba, count }]) => {
      const [hue, sat, light] = rgbToHsl(rgba[0], rgba[1], rgba[2]);
      return {
        hex,
        count,
        ratio: Number((count / totalOpaque).toFixed(4)),
        hue: Math.round(hue),
        sat: Number(sat.toFixed(3)),
        light: Number(light.toFixed(3)),
      };
    })
    .sort((a, b) => b.count - a.count || (a.hex < b.hex ? -1 : 1));

  // 自動パレット提案: 最暗色を ink、残りを色相バケット（無彩色 / 45° 区切り）で明度昇順ランプ化
  const suggestedPalette: Record<string, string | string[]> = {};
  if (colors.length > 0) {
    const byLight = [...colors].sort((a, b) => a.light - b.light);
    const darkest = byLight[0]!;
    let remaining = byLight;
    if (darkest.light < 0.18 && colors.length >= 3) {
      suggestedPalette.ink = darkest.hex;
      remaining = byLight.slice(1);
    }

    const buckets = new Map<string, AnalyzedColorEntry[]>();
    for (const c of remaining) {
      const key = c.sat < 0.12 ? "neutral" : `h${Math.floor(((c.hue + 22.5) % 360) / 45)}`;
      const list = buckets.get(key) ?? [];
      list.push(c);
      buckets.set(key, list);
    }

    const sortedBuckets = [...buckets.entries()].sort(
      (a, b) => b[1].reduce((s, c) => s + c.count, 0) - a[1].reduce((s, c) => s + c.count, 0),
    );
    sortedBuckets.forEach(([, list], idx) => {
      list.sort((a, b) => a.light - b.light);
      const name = idx === 0 ? "main" : `accent${idx}`;
      if (list.length === 1) {
        suggestedPalette[name] = list[0]!.hex;
      } else {
        suggestedPalette[name] = list.map((c) => c.hex);
      }
    });
  }

  return {
    width: image.width,
    height: image.height,
    opaque: st.opaque,
    coverage: st.coverage,
    bbox: st.bbox,
    uniqueColors: st.colors,
    semiAlpha: st.semiAlpha,
    orphans: st.orphans,
    doubleOutlines: st.doubleOutlines,
    colors,
    suggestedPalette,
  };
}
