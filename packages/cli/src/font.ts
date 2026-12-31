// Phase 15: `pxgraph font <3x5|5x7|8x8|jp7>` — ピクセルフォント書き出し CLI & 標本シート生成。

import {
  BUILTIN_FONT_NAMES,
  VALID_FONT_FORMATS,
  expandTextShortcodes,
  exportBitmapFont,
  isBuiltinFont,
  isFontExportFormat,
  parseHexColor,
  type BitmapFontExportResult,
  type FontExportFormat,
  type Rgba,
  type TextFont,
} from "@pxgraph/core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { SheetCanvas, THEMES } from "./contact";
import { encodePng } from "./png";

const EMERALD: Rgba = [72, 214, 148, 255];

/** 書き出したアトラス＋メトリクスそのものを使って標本テキストを描画し、メトリクス整合性を視覚実証する。 */
function renderAtlasLine(
  sc: SheetCanvas,
  res: BitmapFontExportResult,
  rawText: string,
  startX: number,
  startY: number,
  zoom: number,
): void {
  const expanded = expandTextShortcodes(rawText);
  const glyphMap = res.webFontData.glyphs;
  const atlas = res.atlas;
  let cx = startX;

  for (const ch of Array.from(expanded)) {
    const g = glyphMap[ch] ?? glyphMap[ch.toUpperCase()] ?? glyphMap["?"] ?? glyphMap[" "];
    if (!g) continue;
    for (let sy = 0; sy < g.h; sy++) {
      for (let sx = 0; sx < g.w; sx++) {
        const sp = ((g.y + sy) * atlas.width + (g.x + sx)) * 4;
        const a = atlas.rgba[sp + 3]!;
        if (a === 0) continue;
        const col: Rgba = [atlas.rgba[sp]!, atlas.rgba[sp + 1]!, atlas.rgba[sp + 2]!, a];
        sc.fillRect(
          cx + (g.xoffset + sx) * zoom,
          startY + (g.yoffset + sy) * zoom,
          zoom,
          zoom,
          col,
        );
      }
    }
    cx += g.xadvance * zoom;
  }
}

export function buildFontSpecimenSheet(
  res: BitmapFontExportResult,
  formats: readonly FontExportFormat[],
): { width: number; height: number; rgba: Uint8Array } {
  const theme = THEMES.dark;
  const pad = 14;
  const gap = 12;

  const atlasZoom = res.atlas.width <= 256 && res.atlas.height <= 256 ? 2 : 1;
  const atlasDispW = res.atlas.width * atlasZoom;
  const atlasDispH = res.atlas.height * atlasZoom;

  const specimenLines: string[] =
    res.font === "jp7"
      ? [
          "{heart} HP 99/99  {coin} 1280G  {star} LV.18",
          "ゆうしゃ は でんせつの つるぎ を てにいれた！",
          "{sword} たたかう  {shield} まもる  {potion} どうぐ",
          "QUEST CLEAR! +2500 EXP",
        ]
      : res.font === "3x5"
        ? [
            "HP 99/99  MP 45/45  LV 12",
            "CRIT! -128 DMG  +500 GOLD",
            "0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ",
          ]
        : [
            "HP 99/99  MP 45/45  LV.12",
            "QUEST CLEAR! +2500 GOLD",
            "0123456789 ABCDEFGHIJKLMN",
          ];

  const specZoom = res.font === "3x5" ? 3 : 2;
  const lineStepPx = Math.max(18, res.lineHeight * specZoom + 6);
  const specBoxH = 16 + specimenLines.length * lineStepPx + 10;

  const headerH = 34;
  const contentW = Math.max(atlasDispW, 520);
  const totalW = pad * 2 + contentW;
  const totalH = pad * 2 + headerH + 14 + atlasDispH + gap + 14 + specBoxH;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);

  // Header
  sc.drawText(pad, pad, `FONT: ${res.name.toUpperCase()} (${res.font.toUpperCase()})`, theme.text, 2);
  sc.drawText(
    pad,
    pad + 18,
    `ATLAS:${res.atlas.width}X${res.atlas.height}  GLYPHS:${res.glyphs.length}  LINEH:${res.lineHeight}  FORMATS:${formats.join(",").toUpperCase()}`,
    EMERALD,
    1,
  );

  // Top: Packed Glyph Atlas
  const atlasY = pad + headerH;
  sc.drawText(pad, atlasY, `PACKED GLYPH ATLAS (${atlasZoom}X)`, theme.subText, 1);
  const boxY = atlasY + 12;
  sc.fillChecker(pad, boxY, atlasDispW, atlasDispH, Math.max(4, atlasZoom * 4), theme.checkerA, theme.checkerB);
  sc.blitScaled(res.atlas, pad, boxY, atlasZoom);
  sc.strokeRect(pad, boxY, atlasDispW, atlasDispH, theme.border);

  // Bottom: Live Specimen rendered strictly from exported glyph metrics
  const specLabelY = boxY + atlasDispH + gap;
  sc.drawText(pad, specLabelY, `SPECIMEN RENDERED FROM EXPORTED METRICS (${specZoom}X)`, theme.subText, 1);
  const specBoxY = specLabelY + 12;
  sc.fillRect(pad, specBoxY, contentW, specBoxH, [16, 18, 30, 255]);
  sc.strokeRect(pad, specBoxY, contentW, specBoxH, theme.border);

  let ly = specBoxY + 12;
  for (const line of specimenLines) {
    renderAtlasLine(sc, res, line, pad + 12, ly, specZoom);
    ly += lineStepPx;
  }

  return { width: totalW, height: totalH, rgba: sc.rgba };
}

export function cmdFont(args: string[]): number {
  let fontArg: string | undefined;
  let outDir: string | undefined;
  let name: string | undefined;
  let chars: string | undefined;
  let formatsRaw = "bmfont,godot,unity,web";
  let colorHex = "#ffffff";
  let outlineHex: string | undefined;
  let shadowHex: string | undefined;
  let scale = 1;
  let padding = 1;
  let jsonOut = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") outDir = args[++i];
    else if (a === "--name") name = args[++i];
    else if (a === "--chars") chars = args[++i];
    else if (a === "--format") formatsRaw = args[++i] ?? "";
    else if (a === "--color") colorHex = args[++i] ?? "#ffffff";
    else if (a === "--outline") outlineHex = args[++i];
    else if (a === "--shadow") shadowHex = args[++i] ?? "#0c0d18";
    else if (a === "--scale") {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 4) {
        process.stderr.write("ERROR [E_CLI] --scale: 1〜4 の整数を指定してください。\n  修正方法: --scale 1\n");
        return 1;
      }
      scale = n;
    } else if (a === "--padding") {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 0 || n > 8) {
        process.stderr.write("ERROR [E_CLI] --padding: 0〜8 の整数を指定してください。\n  修正方法: --padding 1\n");
        return 1;
      }
      padding = n;
    } else if (a === "--json") jsonOut = true;
    else if (!a.startsWith("-") && !fontArg) fontArg = a;
    else {
      process.stderr.write(
        `ERROR [E_CLI] font: 不明なオプション "${a}" です。\n  修正方法: pxgraph font <3x5|5x7|8x8|jp7> --out <dir> [--format bmfont,godot,unity,web] [--color #ffffff] [--outline #181425]\n`,
      );
      return 1;
    }
  }

  if (!fontArg || !isBuiltinFont(fontArg)) {
    process.stderr.write(
      `ERROR [E_CLI] font: フォント名には ${BUILTIN_FONT_NAMES.join(" / ")} のいずれかを指定してください。\n  修正方法: pxgraph font jp7 --out out/fonts/jp7\n`,
    );
    return 1;
  }
  const font: TextFont = fontArg;

  const formats: FontExportFormat[] = [];
  for (const part of formatsRaw.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (!isFontExportFormat(part)) {
      process.stderr.write(
        `ERROR [E_CLI] --format: 未対応のフォント形式 "${part}" です。\n  修正方法: ${VALID_FONT_FORMATS.join(", ")} からカンマ区切りで指定する。\n`,
      );
      return 1;
    }
    if (!formats.includes(part)) formats.push(part);
  }
  if (formats.length === 0) formats.push("bmfont", "web");

  const color = parseHexColor(colorHex);
  if (!color) {
    process.stderr.write(`ERROR [E_CLI] --color: 不正な色コード "${colorHex}" です。\n  修正方法: #ffffff のように指定する。\n`);
    return 1;
  }
  const outlineColor = outlineHex ? parseHexColor(outlineHex) : undefined;
  if (outlineHex && !outlineColor) {
    process.stderr.write(`ERROR [E_CLI] --outline: 不正な色コード "${outlineHex}" です。\n  修正方法: #181425 のように指定する。\n`);
    return 1;
  }
  const shadowColor = shadowHex ? parseHexColor(shadowHex) : undefined;
  if (shadowHex && !shadowColor) {
    process.stderr.write(`ERROR [E_CLI] --shadow: 不正な色コード "${shadowHex}" です。\n  修正方法: #0b0d14 のように指定する。\n`);
    return 1;
  }

  const resolvedOut = resolve(outDir ?? join("out", "fonts", font));
  mkdirSync(resolvedOut, { recursive: true });

  const exported = exportBitmapFont({
    font,
    name: name ?? `pxfont-${font}`,
    chars,
    scale,
    color,
    outlineColor: outlineColor ?? undefined,
    shadowColor: shadowColor ?? undefined,
    padding,
  });

  const writtenFiles: string[] = [];

  // Atlas PNG
  const atlasPath = join(resolvedOut, `${exported.name}.png`);
  writeFileSync(atlasPath, encodePng(exported.atlas.width, exported.atlas.height, exported.atlas.rgba));
  writtenFiles.push(atlasPath);

  if (formats.includes("bmfont") || formats.includes("godot")) {
    const fntPath = join(resolvedOut, `${exported.name}.fnt`);
    writeFileSync(fntPath, exported.bmfontText, "utf8");
    writtenFiles.push(fntPath);
  }
  if (formats.includes("godot")) {
    const gdPath = join(resolvedOut, `${exported.name}.fnt.import`);
    writeFileSync(gdPath, exported.godotImportText, "utf8");
    writtenFiles.push(gdPath);
  }
  if (formats.includes("unity")) {
    const metaPath = join(resolvedOut, `${exported.name}.png.meta`);
    writeFileSync(metaPath, exported.unityMetaText, "utf8");
    writtenFiles.push(metaPath);
  }
  if (formats.includes("web") || formats.includes("unity")) {
    const webPath = join(resolvedOut, `${exported.name}.font.json`);
    writeFileSync(webPath, JSON.stringify(exported.webFontData, null, 2) + "\n", "utf8");
    writtenFiles.push(webPath);
  }

  // Specimen contact sheet
  const specimen = buildFontSpecimenSheet(exported, formats);
  const specimenPath = join(resolvedOut, `${exported.name}.font.contact.png`);
  writeFileSync(specimenPath, encodePng(specimen.width, specimen.height, specimen.rgba));
  writtenFiles.push(specimenPath);

  if (jsonOut) {
    process.stdout.write(
      JSON.stringify(
        {
          name: exported.name,
          font: exported.font,
          atlasWidth: exported.atlas.width,
          atlasHeight: exported.atlas.height,
          glyphCount: exported.glyphs.length,
          lineHeight: exported.lineHeight,
          formats,
          files: writtenFiles,
        },
        null,
        2,
      ) + "\n",
    );
  } else {
    process.stdout.write(`ピクセルフォント書き出し完了: ${exported.name} (${exported.font})\n`);
    process.stdout.write(
      `  アトラス: ${exported.atlas.width}x${exported.atlas.height} / グリフ数: ${exported.glyphs.length} 文字 / 行高: ${exported.lineHeight}px\n`,
    );
    process.stdout.write(`  出力先: ${resolvedOut}\n`);
    for (const f of writtenFiles) {
      process.stdout.write(`    - ${f}\n`);
    }
  }

  return 0;
}
