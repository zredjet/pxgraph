// Phase 16: `pxgraph export-rom` — レトロ実機 ROM バイナリ書き出し CLI & ハードウェア検証シート生成。

import {
  VALID_ROM_TARGETS,
  exportRomBinary,
  isRomTarget,
  type PixelBuffer,
  type Rgba,
  type RomExportResult,
  type RomTarget,
} from "@pxgraph/core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { SheetCanvas, THEMES } from "./contact";
import { loadInputAsBuffer } from "./optimize";
import { encodePng } from "./png";

const EMERALD: Rgba = [72, 214, 148, 255];
const CYAN: Rgba = [72, 232, 255, 255];

/** ORIGINAL vs 実 ROM バイナリから逆デコードしたハードウェア再現プレビューシートを生成する。 */
export function buildRomContactSheet(
  sourceBuf: PixelBuffer,
  res: RomExportResult,
  title: string,
): { width: number; height: number; rgba: Uint8Array } {
  const theme = THEMES.dark;
  const w = sourceBuf.width;
  const h = sourceBuf.height;
  const zoom = Math.max(1, Math.min(8, Math.floor(144 / Math.max(w, h))));
  const cellW = Math.max(104, w * zoom);
  const cellH = Math.max(84, h * zoom);
  const pad = 14;
  const gap = 16;
  const headerH = 34;
  const labelH = 14;
  const swatchH = 26;

  const totalW = Math.max(pad * 2 + cellW * 2 + gap, 400);
  const totalH = pad * 2 + headerH + labelH + cellH + gap + swatchH;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  sc.drawText(pad, pad, `${title.toUpperCase()}  ROM:${res.target.toUpperCase()}`, theme.text, 2);

  const badge = `${res.bytesTotal}B  ${res.uniqueTiles}/${res.totalTiles}T`;
  const badgeW = badge.length * 4 + 10;
  sc.fillRect(totalW - pad - badgeW, pad, badgeW, 12, theme.panelBg);
  sc.strokeRect(totalW - pad - badgeW, pad, badgeW, 12, EMERALD);
  sc.drawText(totalW - pad - badgeW + 5, pad + 3, badge, EMERALD, 1);

  sc.drawText(
    pad,
    pad + 18,
    `SIZE:${w}X${h}  FILES:${res.files.map((f) => f.suffix).join(" ")}`,
    theme.subText,
    1,
  );

  const rowY = pad + headerH;
  const boxY = rowY + labelH;
  const panels: readonly { label: string; buf: PixelBuffer; border: Rgba }[] = [
    { label: "1. ORIGINAL", buf: sourceBuf, border: theme.border },
    { label: `2. ${res.target.toUpperCase()} ROM DECODED`, buf: res.decoded, border: CYAN },
  ];

  for (let i = 0; i < panels.length; i++) {
    const p = panels[i]!;
    const px = pad + i * (cellW + gap);
    sc.drawText(px, rowY + 2, p.label, i === 1 ? CYAN : theme.subText, 1);
    sc.fillChecker(px, boxY, cellW, cellH, Math.max(4, zoom * 2), theme.checkerA, theme.checkerB);
    const ox = px + Math.floor((cellW - w * zoom) / 2);
    const oy = boxY + Math.floor((cellH - h * zoom) / 2);
    sc.blitScaled(p.buf, ox, oy, zoom);
    sc.strokeRect(px, boxY, cellW, cellH, p.border);
  }

  // Bottom Hardware Palette Swatch Bar
  const swY = boxY + cellH + gap;
  sc.fillRect(pad, swY, totalW - pad * 2, swatchH, theme.panelBg);
  sc.strokeRect(pad, swY, totalW - pad * 2, swatchH, theme.border);
  sc.drawText(pad + 8, swY + 10, `HW PALETTE (${res.paletteColors.length}):`, theme.subText, 1);
  let sx = pad + 82;
  for (const col of res.paletteColors.slice(0, 16)) {
    sc.fillRect(sx, swY + 6, 12, 14, col);
    sc.strokeRect(sx, swY + 6, 12, 14, theme.border);
    sx += 14;
    if (sx > totalW - pad - 16) break;
  }

  return { width: totalW, height: totalH, rgba: sc.rgba };
}

/** 全 6 実機プラットフォーム（ORIGINAL + NES / GB / SNES / GBA / PICO-8 / Playdate）の一覧比較シート。 */
export function buildAllRomsContactSheet(
  sourceBuf: PixelBuffer,
  results: readonly RomExportResult[],
  title: string,
): { width: number; height: number; rgba: Uint8Array } {
  const theme = THEMES.dark;
  const w = sourceBuf.width;
  const h = sourceBuf.height;
  const zoom = Math.max(1, Math.min(5, Math.floor(96 / Math.max(w, h))));
  const cellW = Math.max(84, w * zoom);
  const cellH = Math.max(76, h * zoom);
  const pad = 14;
  const gap = 12;
  const headerH = 30;
  const labelH = 14;

  const cards: Array<{ label: string; sub: string; buf: PixelBuffer; border: Rgba }> = [
    { label: "ORIGINAL", sub: `${w}X${h}`, buf: sourceBuf, border: theme.border },
    ...results.map((r) => ({
      label: r.target.toUpperCase(),
      sub: `${r.bytesTotal}B`,
      buf: r.decoded,
      border: CYAN,
    })),
  ];

  const cols = 4;
  const rows = Math.ceil(cards.length / cols);
  const totalW = pad * 2 + cols * cellW + (cols - 1) * gap;
  const totalH = pad * 2 + headerH + rows * (labelH + cellH + 12) + Math.max(0, rows - 1) * gap;
  const sc = new SheetCanvas(totalW, totalH, theme.bg);

  sc.drawText(pad, pad, `${title.toUpperCase()}  ALL RETRO ROM TARGETS`, theme.text, 2);
  sc.drawText(pad, pad + 18, "DECODED DIRECTLY FROM EXPORTED HARDWARE BINARY ROMS", EMERALD, 1);

  for (let i = 0; i < cards.length; i++) {
    const c = cards[i]!;
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (cellW + gap);
    const y = pad + headerH + row * (labelH + cellH + 12 + gap);
    sc.drawText(x, y, c.label, i === 0 ? theme.text : CYAN, 1);
    const boxY = y + labelH;
    sc.fillChecker(x, boxY, cellW, cellH, Math.max(4, zoom * 2), theme.checkerA, theme.checkerB);
    const ox = x + Math.floor((cellW - w * zoom) / 2);
    const oy = boxY + Math.floor((cellH - h * zoom) / 2);
    sc.blitScaled(c.buf, ox, oy, zoom);
    sc.strokeRect(x, boxY, cellW, cellH, c.border);
    sc.drawText(x, boxY + cellH + 3, c.sub, theme.subText, 1);
  }

  return { width: totalW, height: totalH, rgba: sc.rgba };
}

export function cmdExportRom(args: string[]): number {
  let input: string | undefined;
  let targetRaw = "snes";
  let outDir: string | undefined;
  let dedupe = true;
  let dither: "bayer4" | "threshold" = "bayer4";
  let jsonOut = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--target") targetRaw = args[++i] ?? "";
    else if (a === "--out") outDir = args[++i];
    else if (a === "--no-dedupe") dedupe = false;
    else if (a === "--dither") {
      const d = args[++i];
      if (d !== "bayer4" && d !== "threshold") {
        process.stderr.write("ERROR [E_CLI] --dither: bayer4 または threshold を指定してください。\n  修正方法: --dither bayer4\n");
        return 1;
      }
      dither = d;
    } else if (a === "--json") jsonOut = true;
    else if (!a.startsWith("-") && !input) input = a;
    else {
      process.stderr.write(
        `ERROR [E_CLI] export-rom: 不明なオプション "${a}" です。\n  修正方法: pxgraph export-rom <file> --target nes|gb|snes|gba|pico8|playdate|all [--out <dir>]\n`,
      );
      return 1;
    }
  }

  if (!input) {
    process.stderr.write(
      "ERROR [E_CLI] export-rom: 入力ファイル（*.px.json / *.scene.px.json / *.png）を指定してください。\n  修正方法: pxgraph export-rom examples/hero-base.px.json --target snes --out out/rom\n",
    );
    return 1;
  }

  const targets: RomTarget[] = [];
  if (targetRaw === "all") {
    targets.push(...VALID_ROM_TARGETS);
  } else {
    for (const part of targetRaw.split(",").map((s) => s.trim()).filter(Boolean)) {
      if (!isRomTarget(part)) {
        process.stderr.write(
          `ERROR [E_CLI] --target: 未対応のターゲット "${part}" です。\n  修正方法: ${VALID_ROM_TARGETS.join(", ")} または all を指定する。\n`,
        );
        return 1;
      }
      if (!targets.includes(part)) targets.push(part);
    }
  }

  const loaded = loadInputAsBuffer(input);
  if ("error" in loaded) {
    process.stderr.write(`ERROR [E_IO] ${input}: ${loaded.error}\n  修正方法: パスとファイル内容を確認する。\n`);
    return 1;
  }

  const resolvedOut = resolve(outDir ?? join("out", "rom", loaded.name));
  mkdirSync(resolvedOut, { recursive: true });

  const results: RomExportResult[] = [];
  const writtenFiles: string[] = [];

  for (const tgt of targets) {
    const res = exportRomBinary(loaded.buf, {
      target: tgt,
      name: loaded.name,
      dedupe,
      dither,
    });
    results.push(res);

    for (const f of res.files) {
      const prefix = targets.length > 1 ? `${loaded.name}.${tgt}` : loaded.name;
      const fullPath = join(resolvedOut, `${prefix}${f.suffix}`);
      if (typeof f.data === "string") writeFileSync(fullPath, f.data, "utf8");
      else writeFileSync(fullPath, f.data);
      writtenFiles.push(fullPath);
    }

    if (tgt === "playdate") {
      const pdPng = join(resolvedOut, `${loaded.name}.playdate.1bit.png`);
      writeFileSync(pdPng, encodePng(res.decoded.width, res.decoded.height, res.decoded.rgba));
      writtenFiles.push(pdPng);
    }

    if (targets.length === 1) {
      const sheet = buildRomContactSheet(loaded.buf, res, loaded.name);
      const sheetPath = join(resolvedOut, `${loaded.name}.${tgt}.rom.contact.png`);
      writeFileSync(sheetPath, encodePng(sheet.width, sheet.height, sheet.rgba));
      writtenFiles.push(sheetPath);
    }
  }

  if (targets.length > 1) {
    const allSheet = buildAllRomsContactSheet(loaded.buf, results, loaded.name);
    const allPath = join(resolvedOut, `${loaded.name}.all-roms.contact.png`);
    writeFileSync(allPath, encodePng(allSheet.width, allSheet.height, allSheet.rgba));
    writtenFiles.push(allPath);
  }

  if (jsonOut) {
    process.stdout.write(
      JSON.stringify(
        {
          name: loaded.name,
          width: loaded.buf.width,
          height: loaded.buf.height,
          outDir: resolvedOut,
          files: writtenFiles,
          targets: results.map((r) => ({
            target: r.target,
            tilesX: r.tilesX,
            tilesY: r.tilesY,
            totalTiles: r.totalTiles,
            uniqueTiles: r.uniqueTiles,
            bytesTotal: r.bytesTotal,
            summary: r.summary,
          })),
        },
        null,
        2,
      ) + "\n",
    );
  } else {
    process.stdout.write(`レトロ実機 ROM 書き出し完了: ${loaded.name} (${loaded.buf.width}x${loaded.buf.height})\n`);
    for (const r of results) {
      process.stdout.write(`  - ${r.summary}\n`);
    }
    process.stdout.write(`  出力先: ${resolvedOut} (${writtenFiles.length} ファイル)\n`);
  }

  return 0;
}
