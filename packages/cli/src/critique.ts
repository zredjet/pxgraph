// Phase 15: `pxgraph critique <file>` — AI 職人批評エンジン v3 CLI & 視覚診断シート生成。

import {
  VALID_DIRECTIONS,
  attachRedlineCritique,
  compileGraphText,
  critiqueRender,
  extractEmissiveMap,
  extractSpecularMap,
  generateNormalMap,
  isDirection4,
  renderGraph,
  type CompiledGraph,
  type CraftCritiqueReport,
  type Direction4,
  type ImageLoader,
  type PixelBuffer,
  type Rgba,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { SheetCanvas, THEMES, buildHd2dChannelsContactSheet } from "./contact";
import { formatIssues } from "./format";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { decodePng, encodePng } from "./png";

const MAGENTA: Rgba = [255, 64, 210, 255];
const CYAN: Rgba = [72, 232, 255, 255];
const EMERALD: Rgba = [72, 214, 148, 255];
const AMBER: Rgba = [245, 190, 72, 255];
const CORAL: Rgba = [244, 96, 108, 255];

function stripExt(filePath: string): string {
  const base = basename(filePath);
  if (base.endsWith(".px.json")) return base.slice(0, -".px.json".length);
  if (base.endsWith(".json")) return base.slice(0, -".json".length);
  return base;
}

function gradeColor(grade: CraftCritiqueReport["grade"]): Rgba {
  if (grade === "S") return EMERALD;
  if (grade === "A") return CYAN;
  if (grade === "B") return AMBER;
  return CORAL;
}

function makeImageLoader(graphPath: string): ImageLoader {
  const baseDir = dirname(resolve(graphPath));
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
    try {
      return decodePng(readFileSync(full));
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
}

/** 職人批評エンジン v3 の視覚診断コンタクトシート PNG を生成する。 */
export function buildCritiqueContactSheet(
  graph: CompiledGraph,
  frames: readonly PixelBuffer[],
  report: CraftCritiqueReport,
  title: string,
): { width: number; height: number; rgba: Uint8Array } {
  const theme = THEMES.dark;
  const fw = graph.canvas.width;
  const fh = graph.canvas.height;
  const pad = 14;
  const gap = 12;

  const shownCount = Math.min(frames.length, 8);
  const frameZoom = Math.max(1, Math.min(6, Math.floor(88 / Math.max(fw, fh))));
  const cellW = Math.max(40, fw * frameZoom);
  const cellH = Math.max(40, fh * frameZoom);

  const arcZoom = Math.max(2, Math.min(8, Math.floor(112 / Math.max(fw, fh))));
  const arcW = Math.max(72, fw * arcZoom);
  const arcH = Math.max(72, fh * arcZoom);

  const stripW = shownCount * cellW + Math.max(0, shownCount - 1) * 8;
  const topRowW = stripW + gap + arcW;
  const topRowH = Math.max(cellH + 14, arcH + 14);

  // Bottom Row: Left = 1x Legibility Lab, Right = OKLCH Ramp Harmony
  const chipW = Math.max(28, fw + 10);
  const chipH = Math.max(28, fh + 10);
  const miniZoom = Math.max(1, Math.min(4, Math.floor(64 / Math.max(fw, fh))));
  const silW = fw * miniZoom;
  const silH = fh * miniZoom;
  const legLeftW = Math.max(chipW * 4 + 18, silW * 2 + 12, 220);
  const legH = 14 + chipH + 14 + silH + 14;

  const rampsShown = report.paletteHarmony.ramps.slice(0, 6);
  const rampRowH = 22;
  const rampPanelW = 310;
  const rampPanelH = Math.max(92, 22 + Math.max(1, rampsShown.length) * rampRowH + 8);

  const bottomRowW = legLeftW + gap + rampPanelW;
  const bottomRowH = Math.max(legH, rampPanelH);

  const headerH = 38;
  const footerH = 18;
  const contentW = Math.max(topRowW, bottomRowW, 560);
  const totalW = pad * 2 + contentW;
  const totalH = pad * 2 + headerH + topRowH + gap + bottomRowH + gap + footerH;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);

  // Header
  sc.drawText(pad, pad, `${title.toUpperCase()}  CRITIQUE V3`, theme.text, 2);
  const badgeText = `CRAFT ${report.craftScore}/100 (${report.grade})`;
  const badgeW = badgeText.length * 4 + 12;
  const badgeX = totalW - pad - badgeW;
  sc.fillRect(badgeX, pad - 1, badgeW, 13, theme.panelBg);
  sc.strokeRect(badgeX, pad - 1, badgeW, 13, gradeColor(report.grade));
  sc.drawText(badgeX + 6, pad + 3, badgeText, gradeColor(report.grade), 1);

  const summaryLine =
    `BASE:${report.baseScore.total}${report.baseScore.grade}  ` +
    `CRAWL:${report.temporal.crawlCount}  ` +
    `VOL:${report.volume.maxDeltaPercent}%  ` +
    `ARC:${report.volume.motionSmoothness}  ` +
    `1X:${report.legibility.score}  ` +
    `OKLCH:${report.paletteHarmony.score}`;
  sc.drawText(pad, pad + 18, summaryLine, theme.subText, 1);

  // Row 1: Temporal Frame Strip + Pixel Crawl Overlays
  const row1Y = pad + headerH;
  sc.drawText(
    pad,
    row1Y,
    frames.length >= 3
      ? `TEMPORAL CRAWL (MAGENTA) & COM (CYAN)  [${shownCount}/${frames.length}F]`
      : `FRAME PREVIEW & COM (CYAN)`,
    theme.subText,
    1,
  );

  // 座標ごとの crawl hits をフレーム別マップ化
  const hitsByFrame = new Map<number, { x: number; y: number }[]>();
  for (const hit of report.temporal.crawlHits) {
    const arr = hitsByFrame.get(hit.frame) ?? [];
    arr.push({ x: hit.x, y: hit.y });
    hitsByFrame.set(hit.frame, arr);
  }

  let fx = pad;
  const frameBoxY = row1Y + 12;
  for (let i = 0; i < shownCount; i++) {
    const fIdx = frames.length <= shownCount ? i : Math.floor((i * frames.length) / shownCount);
    const buf = frames[fIdx]!;
    sc.fillChecker(fx, frameBoxY, cellW, cellH, Math.max(4, frameZoom * 2), theme.checkerA, theme.checkerB);
    const ox = fx + Math.floor((cellW - fw * frameZoom) / 2);
    const oy = frameBoxY + Math.floor((cellH - fh * frameZoom) / 2);
    sc.blitScaled(buf, ox, oy, frameZoom);

    // Pixel Crawl hotspots (magenta highlight)
    const fHits = hitsByFrame.get(fIdx);
    if (fHits) {
      for (const h of fHits) {
        const hx = ox + h.x * frameZoom;
        const hy = oy + h.y * frameZoom;
        sc.strokeRect(hx - 1, hy - 1, frameZoom + 2, frameZoom + 2, MAGENTA);
      }
    }

    // Center-of-mass cross (cyan)
    const sample = report.volume.samples[fIdx];
    if (sample && sample.opaque > 0) {
      const cxPx = ox + Math.round(sample.cx * frameZoom);
      const cyPx = oy + Math.round(sample.cy * frameZoom);
      sc.fillRect(cxPx - 2, cyPx, 5, 1, CYAN);
      sc.fillRect(cxPx, cyPx - 2, 1, 5, CYAN);
    }

    sc.strokeRect(fx, frameBoxY, cellW, cellH, fHits && fHits.length > 0 ? MAGENTA : theme.border);
    sc.drawText(fx + 2, frameBoxY + 2, `F${fIdx}`, theme.text, 1);
    fx += cellW + 8;
  }

  // Row 1 Right: COM Motion Arc Overlay
  const arcX = pad + stripW + gap;
  sc.drawText(arcX, row1Y, "COM MOTION ARC", theme.subText, 1);
  sc.fillRect(arcX, frameBoxY, arcW, arcH, theme.panelBg);
  const aOx = arcX + Math.floor((arcW - fw * arcZoom) / 2);
  const aOy = frameBoxY + Math.floor((arcH - fh * arcZoom) / 2);
  if (frames[0]) {
    // ゴーストシルエット（半透明暗青）を下敷きにする
    sc.blitScaled(frames[0], aOx, aOy, arcZoom, [76, 92, 128, 95]);
  }
  const samples = report.volume.samples.filter((s) => s.opaque > 0);
  if (samples.length > 0) {
    // 接地ライン（足元最大 Y）をアンバー点線で示す
    const maxFoot = Math.max(...samples.map((s) => s.footY));
    const footPxY = aOy + Math.round((maxFoot + 1) * arcZoom);
    for (let px = arcX + 4; px < arcX + arcW - 4; px += 4) {
      sc.fillRect(px, Math.min(frameBoxY + arcH - 2, footPxY), 2, 1, AMBER);
    }
    // COM 軌跡ポリライン（シアン）
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i]!;
      const x0 = aOx + Math.round(s.cx * arcZoom);
      const y0 = aOy + Math.round(s.cy * arcZoom);
      if (i + 1 < samples.length) {
        const n = samples[i + 1]!;
        const x1 = aOx + Math.round(n.cx * arcZoom);
        const y1 = aOy + Math.round(n.cy * arcZoom);
        sc.drawLine(x0, y0, x1, y1, CYAN);
      }
      sc.fillRect(x0 - 1, y0 - 1, 3, 3, i === 0 ? EMERALD : CYAN);
    }
  }
  sc.strokeRect(arcX, frameBoxY, arcW, arcH, theme.border);

  // Row 2 Left: 1x Legibility Lab
  const row2Y = row1Y + topRowH + gap;
  sc.drawText(pad, row2Y, `1X LEGIBILITY LAB  (EDGE:${Math.round(report.legibility.edgeContrastRatio * 100)}%  MICRO:${report.legibility.microDetailRiskPx}PX)`, theme.subText, 1);

  const chipBgs: readonly { label: string; col: Rgba }[] = [
    { label: "SLATE", col: [24, 27, 38, 255] },
    { label: "FOREST", col: [58, 82, 65, 255] },
    { label: "SAND", col: [216, 203, 176, 255] },
    { label: "NOIR", col: [11, 13, 20, 255] },
  ];
  const chipsY = row2Y + 12;
  let cx = pad;
  for (const chip of chipBgs) {
    sc.fillRect(cx, chipsY, chipW, chipH, chip.col);
    if (frames[0]) {
      const bx = cx + Math.floor((chipW - fw) / 2);
      const by = chipsY + Math.floor((chipH - fh) / 2);
      sc.blitScaled(frames[0], bx, by, 1);
    }
    sc.strokeRect(cx, chipsY, chipW, chipH, theme.border);
    sc.drawText(cx + 1, chipsY + chipH + 3, chip.label, theme.subText, 1);
    cx += chipW + 6;
  }

  // Silhouette & Value preview below 1x chips
  const silY = chipsY + chipH + 14;
  if (frames[0]) {
    sc.fillRect(pad, silY, silW, silH, theme.panelBg);
    sc.blitScaled(frames[0], pad, silY, miniZoom, theme.silhouette);
    sc.strokeRect(pad, silY, silW, silH, theme.border);
    sc.drawText(pad, silY + silH + 3, "SILHOUETTE", theme.subText, 1);

    const valX = pad + silW + 10;
    sc.fillRect(valX, silY, silW, silH, theme.panelBg);
    sc.blitValueScaled(frames[0], valX, silY, miniZoom);
    sc.strokeRect(valX, silY, silW, silH, theme.border);
    sc.drawText(valX, silY + silH + 3, "VALUE (LUM)", theme.subText, 1);
  }

  // Row 2 Right: OKLCH Ramp Harmony Panel
  const rPanelX = pad + legLeftW + gap;
  const rPanelW = totalW - pad - rPanelX;
  sc.drawText(rPanelX, row2Y, `OKLCH RAMP HARMONY  (SPREAD:${report.paletteHarmony.oklchSpreadScore})`, theme.subText, 1);
  sc.fillRect(rPanelX, chipsY, rPanelW, bottomRowH - 12, theme.panelBg);
  sc.strokeRect(rPanelX, chipsY, rPanelW, bottomRowH - 12, theme.border);

  if (rampsShown.length === 0) {
    sc.drawText(rPanelX + 8, chipsY + 12, "NO NAMED RAMPS IN PALETTE", theme.subText, 1);
  } else {
    let ry = chipsY + 8;
    for (const r of rampsShown) {
      const rampObj = graph.palette.ramps.get(r.name);
      const label = r.name.slice(0, 8).toUpperCase().padEnd(8, " ");
      sc.drawText(rPanelX + 8, ry + 4, label, theme.text, 1);

      // Swatches
      let sx = rPanelX + 46;
      const cols = rampObj?.colors ?? [];
      for (let ci = 0; ci < Math.min(cols.length, 6); ci++) {
        sc.fillRect(sx, ry + 1, 10, 12, cols[ci]!);
        sc.strokeRect(sx, ry + 1, 10, 12, theme.border);
        sx += 11;
      }

      // OKLCH Lightness bar (0..100%)
      const barX = rPanelX + 120;
      const barW = 72;
      sc.fillRect(barX, ry + 6, barW, 2, theme.border);
      for (let li = 0; li < r.lightness.length; li++) {
        const lx = barX + Math.round(Math.max(0, Math.min(1, r.lightness[li]!)) * (barW - 3));
        const dotCol = cols[li] ?? theme.text;
        sc.fillRect(lx, ry + 4, 3, 6, dotCol);
      }

      // Metrics & status
      const statCol =
        r.status === "good" ? EMERALD : r.status === "flat" ? AMBER : CORAL;
      const statText =
        r.status === "good" ? "OK" : r.status === "flat" ? "FLAT" : r.status === "muddy" ? "MUDDY" : "ORDER";
      sc.drawText(
        barX + barW + 8,
        ry + 4,
        `DE:${r.minStepDeltaE.toFixed(2)} ${statText}`,
        statCol,
        1,
      );

      ry += rampRowH;
    }
  }

  // Footer
  const footerY = totalH - pad - footerH + 4;
  const issueN = report.findings.filter((f) => f.severity === "issue").length;
  const warnN = report.findings.filter((f) => f.severity === "warn").length;
  const infoN = report.findings.filter((f) => f.severity === "info").length;
  sc.drawText(
    pad,
    footerY,
    `FINDINGS  ISSUES:${issueN}  WARNS:${warnN}  INFO:${infoN}  |  COLORS:${report.baseScore.categories.palette.score}/25  CLEAN:${report.baseScore.categories.cleanliness.score}/20`,
    issueN > 0 ? CORAL : warnN > 0 ? AMBER : EMERALD,
    1,
  );

  return { width: totalW, height: totalH, rgba: sc.rgba };
}

export function cmdCritique(args: string[]): number {
  let file: string | undefined;
  let outDir: string | undefined;
  let clip: string | undefined;
  let variant: string | undefined;
  let direction: Direction4 | undefined;
  let jsonOut = false;
  let strict = false;
  let hd2dChannels = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") outDir = args[++i];
    else if (a === "--clip") clip = args[++i];
    else if (a === "--variant") variant = args[++i];
    else if (a === "--direction") {
      const raw = args[++i] ?? "";
      if (!isDirection4(raw)) {
        process.stderr.write(
          `ERROR [E_CLI] --direction: 未対応の向き "${raw}" です。\n  修正方法: ${VALID_DIRECTIONS.join(" / ")} のいずれかを指定する。\n`,
        );
        return 1;
      }
      direction = raw;
    } else if (a === "--hd2d-channels") hd2dChannels = true;
    else if (a === "--json") jsonOut = true;
    else if (a === "--strict") strict = true;
    else if (!a.startsWith("-") && !file) file = a;
    else {
      process.stderr.write(`ERROR [E_CLI] critique: 不明なオプション "${a}" です。\n  修正方法: pxgraph critique <file> [--out <dir>] [--clip <name>] [--direction <dir>] [--hd2d-channels] [--json] [--strict]\n`);
      return 1;
    }
  }

  if (!file) {
    process.stderr.write("ERROR [E_CLI] critique: 対象ファイルを指定してください。\n  修正方法: pxgraph critique examples/hero-base.px.json\n");
    return 1;
  }
  const absFile = resolve(file);
  if (!existsSync(absFile)) {
    process.stderr.write(`ERROR [E_IO] ${file}: ファイルが見つかりません。\n  修正方法: パスを確認する。\n`);
    return 1;
  }

  const text = readFileSync(absFile, "utf8");
  const compiled = compileGraphText(text, {
    loadImage: makeImageLoader(absFile),
    loadStyle: makeStyleLoader(absFile),
    loadGraph: makeGraphLoader(absFile),
    basePath: absFile,
    assetId: stripExt(absFile),
    clip,
    variant,
    direction,
  });

  if (!compiled.graph) {
    process.stderr.write(formatIssues(compiled.issues) + "\n");
    return 1;
  }

  const rawRendered = renderGraph(compiled.graph);
  const rendered =
    hd2dChannels && rawRendered.frames[0]
      ? {
          ...rawRendered,
          normalFrames:
            rawRendered.normalFrames ??
            rawRendered.frames.map((f) => generateNormalMap(f, { tile: compiled.graph!.canvas.tile })),
          emissiveFrames: rawRendered.emissiveFrames ?? rawRendered.frames.map((f) => extractEmissiveMap(f)),
          specularFrames: rawRendered.specularFrames ?? rawRendered.frames.map((f) => extractSpecularMap(f)),
        }
      : rawRendered;
  const report = attachRedlineCritique(critiqueRender(compiled.graph, rendered, compiled.issues), compiled.graph, rendered);
  const baseName = stripExt(absFile);

  let sheetPath: string | undefined;
  let hd2dSheetPath: string | undefined;
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    const titleSuffix = [clip, variant, direction].filter(Boolean).join("-");
    const stem = titleSuffix ? `${baseName}.${titleSuffix}` : baseName;
    const sheet = buildCritiqueContactSheet(compiled.graph, rendered.frames, report, stem);
    sheetPath = join(outDir, `${stem}.critique.contact.png`);
    writeFileSync(sheetPath, encodePng(sheet.width, sheet.height, sheet.rgba));
    if (hd2dChannels && rendered.frames[0] && rendered.normalFrames?.[0] && rendered.emissiveFrames?.[0] && rendered.specularFrames?.[0]) {
      const { sheet: hd2dSheet } = buildHd2dChannelsContactSheet(
        rendered.frames[0],
        {
          normal: rendered.normalFrames[0],
          emissive: rendered.emissiveFrames[0],
          specular: rendered.specularFrames[0],
        },
        stem,
        "dark",
        report.hd2d,
      );
      hd2dSheetPath = join(outDir, `${stem}.hd2d.contact.png`);
      writeFileSync(hd2dSheetPath, encodePng(hd2dSheet.width, hd2dSheet.height, hd2dSheet.rgba));
    }
  }

  if (jsonOut) {
    process.stdout.write(
      JSON.stringify(
        {
          file: absFile,
          ...(sheetPath ? { sheetPath } : {}),
          ...(hd2dSheetPath ? { hd2dSheetPath } : {}),
          ...report,
        },
        null,
        2,
      ) + "\n",
    );
  } else {
    process.stdout.write(`職人批評 v3: ${file}  総合 ${report.craftScore}/100 (ランク ${report.grade})\n`);
    process.stdout.write(
      `  基礎品質: ${report.baseScore.total}/100 (${report.baseScore.grade}) / 時間軸安定: ${report.temporal.score}/100 (crawl ${report.temporal.crawlCount}件)\n`,
    );
    process.stdout.write(
      `  体積・弧: ${report.volume.score}/100 (面積変動 ${report.volume.maxDeltaPercent}%, 滑らかさ ${report.volume.motionSmoothness}, 足元ブレ ${report.volume.footJitterPx}px)\n`,
    );
    process.stdout.write(
      `  1x視認性: ${report.legibility.score}/100 (輪郭コントラスト ${Math.round(report.legibility.edgeContrastRatio * 100)}%, 極小ノイズ候補 ${report.legibility.microDetailRiskPx}px)\n`,
    );
    process.stdout.write(
      `  OKLCH調和: ${report.paletteHarmony.score}/100 (ランプ ${report.paletteHarmony.ramps.length}本, 間隔 ${report.paletteHarmony.oklchSpreadScore}/100)\n`,
    );
    if (report.hd2d) {
      process.stdout.write(
        `  HD-2D 4ch: 発光 ${Math.round(report.hd2d.emissiveRatio * 100)}% (${report.hd2d.emissivePixels}px, 漏れ ${report.hd2d.emissiveAlphaLeakPixels}px) / 法線変化 ${Math.round(report.hd2d.normalVarianceRatio * 100)}% / スペキュラ ${Math.round(report.hd2d.specularBoostedRatio * 100)}%\n`,
      );
    }
    if (report.redline) {
      process.stdout.write(
        `  赤入れ監査: 規則 ${report.redline.ruleCount}/${report.redline.maxRules} / 適用 ${report.redline.appliedPixels}px / 競合 ${report.redline.conflictCount} / 回帰失敗 ${report.redline.pinFailureCount} / 未使用 ${report.redline.unusedRuleCount} (${report.redline.status})\n`,
      );
    }
    if (report.findings.length === 0) {
      process.stdout.write("  指摘事項なし（職人水準の仕上がりです）。\n");
    } else {
      process.stdout.write("  指摘・改善ヒント:\n");
      for (const f of report.findings) {
        const tag = f.severity === "issue" ? "ISSUE" : f.severity === "warn" ? "WARN" : "INFO";
        const loc = f.frame !== undefined && f.pos ? ` [F${f.frame} (${f.pos[0]},${f.pos[1]})]` : "";
        process.stdout.write(`    [${tag}] ${f.code}${loc}: ${f.message}\n`);
        process.stdout.write(`      修正方法: ${f.hint}\n`);
      }
    }
    if (sheetPath) {
      process.stdout.write(`  診断シート: ${sheetPath}\n`);
    }
    if (hd2dSheetPath) {
      process.stdout.write(`  4ch 診断シート: ${hd2dSheetPath}\n`);
    }
  }

  if (strict && report.findings.some((f) => f.severity === "issue" || f.severity === "warn")) {
    return 1;
  }
  return 0;
}
