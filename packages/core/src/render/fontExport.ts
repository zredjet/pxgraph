// Phase 15: ピクセルフォント書き出しエンジン（`pxgraph font`）。
// 内蔵フォント（3x5 / 5x7 / 8x8 / jp7）から完全決定的な PNG アトラス・BMFont (.fnt)・
// Godot 4 FontFile メタデータ・Unity .png.meta・Web / @pxgraph/runtime JSON を生成する。
// 純粋 CPU・外部依存ゼロ・0 バイト決定性。

import type { Rgba } from "../graph/types";
import { ICON_SHORTCODES, expandTextShortcodes } from "../nodes/draw/jpFont";
import { getFontGlyph, listFontChars, type TextFont } from "../nodes/draw/text";
import { PixelBuffer } from "./buffer";

export type FontExportFormat = "bmfont" | "godot" | "unity" | "web";

export const VALID_FONT_FORMATS: readonly FontExportFormat[] = ["bmfont", "godot", "unity", "web"] as const;

export function isFontExportFormat(v: string): v is FontExportFormat {
  return (VALID_FONT_FORMATS as readonly string[]).includes(v);
}

export interface BitmapFontExportOptions {
  font: TextFont;
  /** 出力ベース名（既定: font 名）。 */
  name?: string;
  /** 出力対象文字集合（省略時はフォント内蔵の全文字セット）。 */
  chars?: string;
  /** 整数拡大倍率（既定 1、範囲 1..4）。 */
  scale?: number;
  /** 文字本体色（既定 #ffffff）。 */
  color?: Rgba;
  /** 任意 1px 縁取り色。 */
  outlineColor?: Rgba;
  /** 任意ドロップ影色（右下 [1, 1]）。 */
  shadowColor?: Rgba;
  /** アトラス内セル間パディング（px、既定 1）。 */
  padding?: number;
  /** アトラス最大幅（px、既定 256）。 */
  maxAtlasWidth?: number;
  /** 文字間隔（scale 適用前 px、既定 1）。 */
  letterSpacing?: number;
  /** 行間（scale 適用前 px、既定 2）。 */
  lineGap?: number;
  /** 2 のべき乗アトラス寸法へ揃えるか（既定 true）。 */
  powerOfTwo?: boolean;
}

export interface ExportedGlyphMetric {
  char: string;
  codePoint: number;
  x: number;
  y: number;
  width: number;
  height: number;
  xoffset: number;
  yoffset: number;
  xadvance: number;
}

export interface WebBitmapFontData {
  version: 1;
  name: string;
  font: TextFont;
  image: string;
  atlasWidth: number;
  atlasHeight: number;
  glyphHeight: number;
  lineHeight: number;
  base: number;
  letterSpacing: number;
  scale: number;
  shortcodes: Readonly<Record<string, string>>;
  glyphs: Record<
    string,
    {
      codePoint: number;
      x: number;
      y: number;
      w: number;
      h: number;
      xoffset: number;
      yoffset: number;
      xadvance: number;
    }
  >;
}

export interface BitmapFontExportResult {
  name: string;
  font: TextFont;
  atlas: PixelBuffer;
  glyphs: readonly ExportedGlyphMetric[];
  lineHeight: number;
  base: number;
  bmfontText: string;
  godotImportText: string;
  unityMetaText: string;
  webFontData: WebBitmapFontData;
}

function nextPot(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function deterministicGuidHex(seed: string): string {
  // 4 本の独立 FNV-1a 32-bit ハッシュから 32 桁 hex GUID を決定的に生成する
  const parts: string[] = [];
  for (let lane = 0; lane < 4; lane++) {
    let h = (0x811c9dc5 ^ (lane * 0x9e3779b9)) >>> 0;
    const input = `pxgraph:font:${lane}:${seed}`;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    parts.push(h.toString(16).padStart(8, "0"));
  }
  return parts.join("");
}

/** 指定内蔵フォントのアトラス PNG と全エンジン向けフォント記述子を決定的に生成する。 */
export function exportBitmapFont(options: BitmapFontExportOptions): BitmapFontExportResult {
  const font = options.font;
  const name = options.name ?? `pxfont-${font}`;
  const scale = Math.max(1, Math.min(4, Math.round(options.scale ?? 1)));
  const color: Rgba = options.color ?? [255, 255, 255, 255];
  const outlineColor = options.outlineColor && options.outlineColor[3] > 0 ? options.outlineColor : undefined;
  const shadowColor = options.shadowColor && options.shadowColor[3] > 0 ? options.shadowColor : undefined;
  const padding = Math.max(0, Math.min(8, Math.round(options.padding ?? 1)));
  const maxAtlasWidth = Math.max(64, Math.min(2048, Math.round(options.maxAtlasWidth ?? 256)));
  const letterSpacing = Math.max(0, Math.round(options.letterSpacing ?? 1));
  const lineGap = Math.max(0, Math.round(options.lineGap ?? 2));
  const powerOfTwo = options.powerOfTwo ?? true;

  // 対象文字リストを重複除去＆コードポイント昇順で決定的に整列
  const rawList = options.chars
    ? Array.from(expandTextShortcodes(options.chars))
    : listFontChars(font);
  const uniqueChars: string[] = [];
  const seen = new Set<string>();
  for (const ch of rawList) {
    if (ch === "\n" || ch === "\r") continue;
    if (!seen.has(ch)) {
      seen.add(ch);
      uniqueChars.push(ch);
    }
  }
  // 空白文字が無ければ進み幅用に保証
  if (!seen.has(" ")) {
    uniqueChars.unshift(" ");
  }
  uniqueChars.sort((a, b) => (a.codePointAt(0) ?? 0) - (b.codePointAt(0) ?? 0));

  const outlinePad = outlineColor ? 1 : 0;
  const shadowExtra = shadowColor ? 1 : 0;

  interface PreparedGlyph {
    char: string;
    codePoint: number;
    rows: readonly string[];
    rawW: number;
    rawH: number;
    cellW: number;
    cellH: number;
    xoffset: number;
    yoffset: number;
    xadvance: number;
    x: number;
    y: number;
  }

  const sampleH = getFontGlyph(font, "A").h;
  const glyphHeight = sampleH * scale;
  const lineHeight = (sampleH + lineGap) * scale;
  const base = glyphHeight;

  const prepared: PreparedGlyph[] = uniqueChars.map((ch) => {
    const g = getFontGlyph(font, ch);
    const bodyW = g.w * scale;
    const bodyH = g.h * scale;
    const cellW = bodyW + outlinePad * 2 + shadowExtra;
    const cellH = bodyH + outlinePad * 2 + shadowExtra;
    return {
      char: ch,
      codePoint: ch.codePointAt(0) ?? 32,
      rows: g.rows,
      rawW: g.w,
      rawH: g.h,
      cellW,
      cellH,
      xoffset: -outlinePad,
      yoffset: -outlinePad,
      xadvance: (g.w + letterSpacing) * scale,
      x: 0,
      y: 0,
    };
  });

  // 決定的シェルフパッキング（行折り返し）
  let cursorX = padding;
  let cursorY = padding;
  let rowMaxH = 0;
  let usedW = 0;

  for (const pg of prepared) {
    if (cursorX + pg.cellW + padding > maxAtlasWidth && cursorX > padding) {
      cursorX = padding;
      cursorY += rowMaxH + padding;
      rowMaxH = 0;
    }
    pg.x = cursorX;
    pg.y = cursorY;
    cursorX += pg.cellW + padding;
    if (cursorX > usedW) usedW = cursorX;
    if (pg.cellH > rowMaxH) rowMaxH = pg.cellH;
  }

  const tightW = Math.max(16, usedW);
  const tightH = Math.max(16, cursorY + rowMaxH + padding);
  const atlasW = powerOfTwo ? nextPot(tightW) : tightW;
  const atlasH = powerOfTwo ? nextPot(tightH) : tightH;

  const atlas = new PixelBuffer(atlasW, atlasH);

  // 各グリフを整数ドットで描画（draw.text と完全同一の規則）
  for (const pg of prepared) {
    const cw = pg.cellW;
    const ch = pg.cellH;
    const mask = new Uint8Array(cw * ch);

    for (let ry = 0; ry < pg.rawH; ry++) {
      const rowStr = pg.rows[ry]!;
      for (let rx = 0; rx < pg.rawW; rx++) {
        if (rowStr[rx] !== "#") continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const lx = outlinePad + rx * scale + sx;
            const ly = outlinePad + ry * scale + sy;
            mask[ly * cw + lx] = 1;
          }
        }
      }
    }

    // 1. 任意ドロップ影（右下 1px）
    if (shadowColor) {
      for (let ly = 0; ly < ch; ly++) {
        for (let lx = 0; lx < cw; lx++) {
          if (mask[ly * cw + lx] !== 1) continue;
          const sx = lx + 1;
          const sy = ly + 1;
          if (sx < cw && sy < ch && mask[sy * cw + sx] !== 1) {
            atlas.setPixel(pg.x + sx, pg.y + sy, shadowColor, 0, 64, 1, false);
          }
        }
      }
    }

    // 2. 任意 1px 4 近傍縁取り
    if (outlineColor) {
      for (let ly = 0; ly < ch; ly++) {
        for (let lx = 0; lx < cw; lx++) {
          const idx = ly * cw + lx;
          if (mask[idx] === 1) continue;
          const touches =
            (lx > 0 && mask[idx - 1] === 1) ||
            (lx + 1 < cw && mask[idx + 1] === 1) ||
            (ly > 0 && mask[idx - cw] === 1) ||
            (ly + 1 < ch && mask[idx + cw] === 1);
          if (touches) {
            atlas.setPixel(pg.x + lx, pg.y + ly, outlineColor, 0, 88, 1, false);
          }
        }
      }
    }

    // 3. 本体
    for (let ly = 0; ly < ch; ly++) {
      for (let lx = 0; lx < cw; lx++) {
        if (mask[ly * cw + lx] !== 1) continue;
        atlas.setPixel(pg.x + lx, pg.y + ly, color, 0, 220, 2, false);
      }
    }
  }

  const glyphs: ExportedGlyphMetric[] = prepared.map((pg) => ({
    char: pg.char,
    codePoint: pg.codePoint,
    x: pg.x,
    y: pg.y,
    width: pg.cellW,
    height: pg.cellH,
    xoffset: pg.xoffset,
    yoffset: pg.yoffset,
    xadvance: pg.xadvance,
  }));

  // 1. AngelCode BMFont (.fnt)
  const imageFile = `${name}.png`;
  const fntLines: string[] = [
    `info face="${name}" size=${glyphHeight} bold=0 italic=0 charset="" unicode=1 stretchH=100 smooth=0 aa=1 padding=0,0,0,0 spacing=${padding},${padding} outline=${outlinePad}`,
    `common lineHeight=${lineHeight} base=${base} scaleW=${atlasW} scaleH=${atlasH} pages=1 packed=0 alphaChnl=0 redChnl=4 greenChnl=4 blueChnl=4`,
    `page id=0 file="${imageFile}"`,
    `chars count=${glyphs.length}`,
  ];
  for (const g of glyphs) {
    fntLines.push(
      `char id=${g.codePoint} x=${g.x} y=${g.y} width=${g.width} height=${g.height} xoffset=${g.xoffset} yoffset=${g.yoffset} xadvance=${g.xadvance} page=0 chnl=15`,
    );
  }
  const bmfontText = fntLines.join("\n") + "\n";

  // 2. Godot 4 FontFile .fnt.import（Nearest / Pixel-Perfect 設定）
  const godotImportText = [
    "[remap]",
    'importer="font_data_bmfont"',
    'type="FontFile"',
    `uid="uid://pxf${deterministicGuidHex(name).slice(0, 12)}"`,
    "",
    "[deps]",
    `source_file="res://${name}.fnt"`,
    "",
    "[params]",
    "fallbacks=[]",
    "compress=false",
    "scaling_mode=0",
    "",
  ].join("\n");

  // 3. Unity TextureImporter .png.meta（Point Filter / 無圧縮 / 決定的 GUID）
  const guid = deterministicGuidHex(`${name}.png`);
  const unityMetaText = [
    "fileFormatVersion: 2",
    `guid: ${guid}`,
    "TextureImporter:",
    "  internalIDToNameTable: []",
    "  externalObjects: {}",
    "  serializedVersion: 12",
    "  mipmaps:",
    "    enableMipMap: 0",
    "  textureSettings:",
    "    serializedVersion: 2",
    "    filterMode: 0",
    "    aniso: 1",
    "    mipBias: 0",
    "    wrapU: 1",
    "    wrapV: 1",
    "    wrapW: 1",
    "  spritePixelsToUnits: 16",
    "  textureCompression: 0",
    "  alphaIsTransparency: 1",
    "  spriteMode: 1",
    "  textureType: 8",
    "",
  ].join("\n");

  // 4. Web / @pxgraph/runtime JSON
  const glyphMap: WebBitmapFontData["glyphs"] = {};
  for (const g of glyphs) {
    glyphMap[g.char] = {
      codePoint: g.codePoint,
      x: g.x,
      y: g.y,
      w: g.width,
      h: g.height,
      xoffset: g.xoffset,
      yoffset: g.yoffset,
      xadvance: g.xadvance,
    };
  }
  const webFontData: WebBitmapFontData = {
    version: 1,
    name,
    font,
    image: imageFile,
    atlasWidth: atlasW,
    atlasHeight: atlasH,
    glyphHeight,
    lineHeight,
    base,
    letterSpacing: letterSpacing * scale,
    scale,
    shortcodes: { ...ICON_SHORTCODES },
    glyphs: glyphMap,
  };

  return {
    name,
    font,
    atlas,
    glyphs,
    lineHeight,
    base,
    bmfontText,
    godotImportText,
    unityMetaText,
    webFontData,
  };
}
