// E1 CLI: `pxgraph redline <graph.px.json>` — 出自逆追跡・多層赤入れコンパイラ＆回帰検証＆アトミック CST 書戻し。

import {
  analyzeRedlineGraph,
  compileGraphText,
  parseJson,
  PixelBuffer,
  reconcilePromotedPatchesInGraph,
  refineProposalWithRejections,
  renderGraph,
  upsertRedlineCorrectionInGraph,
  upsertRedlineCorrectionInStyle,
  type CompiledGraph,
  type Direction4,
  type Issue,
  type RawRedlineCorrectionSpec,
  type RedlineAnalysisResult,
  type RedlineApplyReport,
  type Rgba,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { formatIssues } from "./format";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { makeImageLoader, stripExt } from "./operations/define";
import { encodePng } from "./png";

function fillRect(dst: PixelBuffer, x0: number, y0: number, w: number, h: number, col: Rgba): void {
  for (let y = y0; y < y0 + h; y++) {
    if (y < 0 || y >= dst.height) continue;
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || x >= dst.width) continue;
      const p = (y * dst.width + x) * 4;
      dst.rgba[p] = col[0];
      dst.rgba[p + 1] = col[1];
      dst.rgba[p + 2] = col[2];
      dst.rgba[p + 3] = col[3];
    }
  }
}

function drawScaled(dst: PixelBuffer, src: PixelBuffer, ox: number, oy: number, scale: number): void {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const sp = (y * src.width + x) * 4;
      if (src.rgba[sp + 3]! === 0) continue;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const dx = ox + x * scale + sx;
          const dy = oy + y * scale + sy;
          if (dx < 0 || dx >= dst.width || dy < 0 || dy >= dst.height) continue;
          const dp = (dy * dst.width + dx) * 4;
          dst.rgba[dp] = src.rgba[sp]!;
          dst.rgba[dp + 1] = src.rgba[sp + 1]!;
          dst.rgba[dp + 2] = src.rgba[sp + 2]!;
          dst.rgba[dp + 3] = 255;
        }
      }
    }
  }
}

function writeAtomicUtf8(targetPath: string, content: string): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, content, "utf8");
  try {
    renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

/** E1 確認シート: Before / After / 3 層責任帰属マップ / 決定境界 6 サンプルスウォッチ帯。 */
export function buildRedlineContactSheet(analysis: RedlineAnalysisResult): PixelBuffer {
  const w = analysis.beforeFrame0.width;
  const h = analysis.beforeFrame0.height;
  const scale = Math.max(w, h) <= 32 ? 4 : Math.max(w, h) <= 64 ? 3 : 2;
  const cw = w * scale;
  const ch = h * scale;
  const pad = 8;
  const samples = analysis.proposals[0]?.boundarySamples ?? [];
  const swatchH = samples.length > 0 ? 20 : 0;
  const outW = pad + 3 * (cw + pad);
  const outH = pad + ch + (swatchH > 0 ? pad + swatchH : 0) + pad;
  const out = new PixelBuffer(outW, outH);
  fillRect(out, 0, 0, outW, outH, [18, 20, 28, 255]);

  const panels = [analysis.beforeFrame0, analysis.afterFrame0, analysis.blameMapFrame0];
  for (let i = 0; i < 3; i++) {
    const x0 = pad + i * (cw + pad);
    fillRect(out, x0, pad, cw, ch, [30, 34, 46, 255]);
    drawScaled(out, panels[i]!, x0, pad, scale);
  }

  if (samples.length > 0) {
    const sy = pad + ch + pad;
    const sw = Math.max(12, Math.floor((outW - pad * (samples.length + 1)) / samples.length));
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i]!;
      const sx = pad + i * (sw + pad);
      const half = Math.floor(sw / 2);
      fillRect(out, sx, sy, half, swatchH, s.beforeRgba[3] > 0 ? s.beforeRgba : [30, 34, 46, 255]);
      fillRect(out, sx + half, sy, sw - half, swatchH, s.afterRgba[3] > 0 ? s.afterRgba : [30, 34, 46, 255]);
    }
  }
  return out;
}

/** 既定選択および goldenPins が参照する全 (clip / direction / variant / locale) 選択を網羅検証する。 */
export function verifyGraphRedlineSelections(
  text: string,
  absFile: string,
  baseGraph: CompiledGraph,
  baseReport: RedlineApplyReport | undefined,
  styleOverride?: string,
): { ok: boolean; errors: Issue[]; report: RedlineApplyReport | undefined; verifiedSelections: number } {
  const allErrors: Issue[] = [...(baseReport?.errors ?? [])];
  const seenKeys = new Set<string>([
    JSON.stringify([baseGraph.activeClip ?? null, baseGraph.activeDirection ?? null, null, null]),
  ]);
  const extraSelections: Array<{ clip?: string; direction?: Direction4; variant?: string; locale?: string }> = [];

  for (const rule of baseGraph.redlines?.corrections ?? []) {
    for (const pin of rule.goldenPins ?? []) {
      const key = JSON.stringify([pin.clip ?? null, pin.direction ?? null, pin.variant ?? null, pin.locale ?? null]);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      extraSelections.push({
        ...(pin.clip ? { clip: pin.clip } : {}),
        ...(pin.direction ? { direction: pin.direction } : {}),
        ...(pin.variant ? { variant: pin.variant } : {}),
        ...(pin.locale ? { locale: pin.locale } : {}),
      });
    }
  }

  for (const sel of extraSelections) {
    const c = compileGraphText(text, {
      loadImage: makeImageLoader(absFile),
      loadStyle: makeStyleLoader(absFile),
      loadGraph: makeGraphLoader(absFile),
      basePath: absFile,
      assetId: stripExt(basename(absFile)),
      ...(styleOverride ? { styleOverride } : {}),
      ...(sel.clip ? { clip: sel.clip } : {}),
      ...(sel.direction ? { direction: sel.direction } : {}),
      ...(sel.variant ? { variant: sel.variant } : {}),
      ...(sel.locale ? { locale: sel.locale } : {}),
    });
    if (!c.graph) {
      allErrors.push(...c.issues.filter((i) => i.severity === "error"));
      continue;
    }
    const r = renderGraph(c.graph);
    if (r.redlineReport?.errors.length) {
      allErrors.push(...r.redlineReport.errors);
    }
  }

  const mergedReport: RedlineApplyReport | undefined = baseReport
    ? { ...baseReport, errors: allErrors }
    : allErrors.length > 0
      ? { appliedPixels: 0, unusedRuleIds: [], conflicts: [], pinFailures: [], ruleHits: {}, warnings: [], errors: allErrors }
      : undefined;

  return {
    ok: allErrors.length === 0,
    errors: allErrors,
    report: mergedReport,
    verifiedSelections: 1 + extraSelections.length,
  };
}

export async function cmdRedline(args: string[]): Promise<number> {
  let file: string | undefined;
  let outDir: string | undefined;
  let styleOverride: string | undefined;
  let applyProposalId: string | undefined;
  let writeStyleTarget: string | undefined;
  let rejectRaw: string | undefined;
  let verifyOnly = false;
  let asJson = false;

  const takeValue = (idx: number, flag: string): string | null => {
    const v = args[idx];
    if (v === undefined || v.startsWith("-")) {
      process.stderr.write(`ERROR [E_CLI] redline: ${flag} には値を指定してください。\n`);
      return null;
    }
    return v;
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") {
      const v = takeValue(++i, a);
      if (v === null) return 1;
      outDir = v;
    } else if (a === "--style") {
      const v = takeValue(++i, a);
      if (v === null) return 1;
      styleOverride = v;
    } else if (a === "--apply") {
      const v = takeValue(++i, a);
      if (v === null) return 1;
      applyProposalId = v;
    } else if (a === "--write-style") {
      const v = takeValue(++i, a);
      if (v === null) return 1;
      writeStyleTarget = v;
    } else if (a === "--reject") {
      const v = takeValue(++i, a);
      if (v === null) return 1;
      rejectRaw = v;
    } else if (a === "--verify") {
      verifyOnly = true;
    } else if (a === "--json") {
      asJson = true;
    } else if (!a.startsWith("-")) {
      file = a;
    } else {
      process.stderr.write(`ERROR [E_CLI] redline: 不明なオプション "${a}" です。\n  修正方法: pxgraph redline <file.px.json> [--verify] [--apply <proposalId>] [--reject 1,3] [--out <dir>]\n`);
      return 1;
    }
  }

  if (verifyOnly && (applyProposalId || writeStyleTarget || rejectRaw)) {
    process.stderr.write("ERROR [E_CLI] redline: --verify は --apply / --write-style / --reject と併用できません。\n");
    return 1;
  }
  if (!applyProposalId && (writeStyleTarget || rejectRaw)) {
    process.stderr.write("ERROR [E_CLI] redline: --write-style / --reject は --apply <proposalId> と併用してください。\n");
    return 1;
  }

  if (!file || !existsSync(file)) {
    process.stderr.write(`ERROR [E_IO] redline: グラフファイル "${file ?? ""}" が見つかりません。\n  修正方法: pxgraph redline <file.px.json> を指定する。\n`);
    return 1;
  }

  const absFile = resolve(file);
  const assetId = stripExt(basename(absFile));
  const resolvedStyle = styleOverride ? resolve(styleOverride) : undefined;
  const text = readFileSync(absFile, "utf8");
  const compiled = compileGraphText(text, {
    loadImage: makeImageLoader(absFile),
    loadStyle: makeStyleLoader(absFile),
    loadGraph: makeGraphLoader(absFile),
    basePath: absFile,
    assetId,
    ...(resolvedStyle ? { styleOverride: resolvedStyle } : {}),
  });
  if (!compiled.graph) {
    process.stderr.write(formatIssues(compiled.issues) + "\n");
    return 1;
  }

  const graph = compiled.graph;
  const rendered = renderGraph(graph);
  let activeReport: RedlineApplyReport | undefined = rendered.redlineReport;

  // --verify: 既存の赤入れ規則と全選択の回帰ピンを検証（--strict 非依存で終了コード 1）
  if (verifyOnly) {
    const vRes = verifyGraphRedlineSelections(text, absFile, graph, activeReport, resolvedStyle);
    if (asJson) {
      process.stdout.write(
        JSON.stringify({ ok: vRes.ok, file: absFile, verifiedSelections: vRes.verifiedSelections, redlineReport: vRes.report ?? null }, null, 2) + "\n",
      );
    } else if (vRes.ok) {
      process.stdout.write(`赤入れ検証 PASS (${vRes.verifiedSelections} 選択): 適用 ${vRes.report?.appliedPixels ?? 0}px / 競合 0 / 回帰失敗 0\n`);
    } else {
      process.stderr.write(formatIssues(vRes.errors) + "\n");
    }
    return vRes.ok ? 0 : 1;
  }

  const analysis = analyzeRedlineGraph(graph);
  const rejected: number[] = [];
  if (rejectRaw !== undefined) {
    for (const part of rejectRaw.split(",")) {
      const tok = part.trim();
      if (!/^[1-9]\d*$/.test(tok)) {
        process.stderr.write(`ERROR [E_CLI] redline --reject: 不正なサンプル番号 "${tok}" です（1 以上の整数をカンマ区切りで指定）。\n`);
        return 1;
      }
      rejected.push(Number.parseInt(tok, 10));
    }
  }

  let appliedPath: string | undefined;
  if (applyProposalId) {
    const prop = analysis.proposals.find((p) => p.id === applyProposalId);
    if (!prop || !prop.suggestedRule) {
      process.stderr.write(`ERROR [E_REDLINE_PROPOSAL] 提案 "${applyProposalId}" が見つかりません。\n  修正方法: 利用可能: ${analysis.proposals.map((p) => p.id).join(", ") || "なし"}\n`);
      return 1;
    }
    const maxSample = prop.boundarySamples.length;
    const outOfRange = rejected.find((n) => n > maxSample);
    if (outOfRange !== undefined) {
      process.stderr.write(`ERROR [E_CLI] redline --reject: サンプル番号 ${outOfRange} は範囲外です（1..${maxSample}）。\n`);
      return 1;
    }
    let finalRule: RawRedlineCorrectionSpec = rejected.length > 0 ? refineProposalWithRejections(prop, rejected)! : prop.suggestedRule;

    // 選択的パッチ整理（該当提案がカバーする [frame,x,y] のみ削除し、無関係な手動修正は保持）
    const coveredPixels = prop.coveredPixels ?? [];

    if (writeStyleTarget) {
      const styleAbs = resolve(writeStyleTarget);
      // グラフの style 参照が実際に styleAbs を指しているか検証（未参照スタイルへ書き戻してパッチだけ消える事故を防止）
      const parsedRoot = parseJson(text).value;
      const rawStyleRef =
        parsedRoot && typeof parsedRoot === "object" && !Array.isArray(parsedRoot) && typeof parsedRoot.style === "string"
          ? resolve(dirname(absFile), parsedRoot.style)
          : undefined;
      if (rawStyleRef !== styleAbs && resolvedStyle !== styleAbs) {
        process.stderr.write(
          `ERROR [E_REDLINE_STYLE] --write-style "${styleAbs}" は対象グラフの "style" 参照と一致しません。\n` +
            `  修正方法: グラフに "style" を設定するか --style "${writeStyleTarget}" を明示指定してください。\n`,
        );
        return 1;
      }
      // 共有スタイル昇格時は対象アセット ID を明示スコープして他アセットへの意図しない波及を防止
      if (!finalRule.match.asset) {
        finalRule = { ...finalRule, match: { ...finalRule.match, asset: assetId } };
      }
      const prevStyleExisted = existsSync(styleAbs);
      const prevStyleText = prevStyleExisted ? readFileSync(styleAbs, "utf8") : undefined;
      const styleText = prevStyleText ?? '{\n  "version": 1\n}\n';
      const nextStyle = upsertRedlineCorrectionInStyle(styleText, finalRule);
      const rec = reconcilePromotedPatchesInGraph(text, analysis.patchNodeIds, coveredPixels, graph.canvas.frames);
      if (rec.unresolvedPatchIds.length > 0) {
        process.stderr.write(`ERROR [E_REDLINE_RECONCILE] 次のパッチノードを安全に整理できませんでした: ${rec.unresolvedPatchIds.join(", ")}\n`);
        return 1;
      }
      const nextGraphText = rec.text;
      const checkComp = compileGraphText(nextGraphText, {
        loadImage: makeImageLoader(absFile),
        loadStyle: (p) => (resolve(dirname(absFile), p) === styleAbs || resolve(p) === styleAbs ? nextStyle : makeStyleLoader(absFile)(p)),
        loadGraph: makeGraphLoader(absFile),
        basePath: absFile,
        assetId,
        ...(rawStyleRef !== styleAbs ? { styleOverride: styleAbs } : {}),
      });
      if (!checkComp.graph) {
        process.stderr.write(formatIssues(checkComp.issues) + "\n");
        return 1;
      }
      const checkRes = renderGraph(checkComp.graph);
      if (checkRes.redlineReport && checkRes.redlineReport.errors.length > 0) {
        process.stderr.write(formatIssues([...checkRes.redlineReport.errors]) + "\n");
        return 1;
      }
      writeAtomicUtf8(styleAbs, nextStyle);
      try {
        writeAtomicUtf8(absFile, nextGraphText);
      } catch (err) {
        if (prevStyleText !== undefined) writeAtomicUtf8(styleAbs, prevStyleText);
        else rmSync(styleAbs, { force: true });
        throw err;
      }
      activeReport = checkRes.redlineReport;
      appliedPath = styleAbs;
    } else {
      const withRule = upsertRedlineCorrectionInGraph(text, finalRule);
      const rec = reconcilePromotedPatchesInGraph(withRule, analysis.patchNodeIds, coveredPixels, graph.canvas.frames);
      if (rec.unresolvedPatchIds.length > 0) {
        process.stderr.write(`ERROR [E_REDLINE_RECONCILE] 次のパッチノードを安全に整理できませんでした: ${rec.unresolvedPatchIds.join(", ")}\n`);
        return 1;
      }
      const nextGraphText = rec.text;
      const checkComp = compileGraphText(nextGraphText, {
        loadImage: makeImageLoader(absFile),
        loadStyle: makeStyleLoader(absFile),
        loadGraph: makeGraphLoader(absFile),
        basePath: absFile,
        assetId,
        ...(resolvedStyle ? { styleOverride: resolvedStyle } : {}),
      });
      if (!checkComp.graph) {
        process.stderr.write(formatIssues(checkComp.issues) + "\n");
        return 1;
      }
      const checkRes = renderGraph(checkComp.graph);
      if (checkRes.redlineReport && checkRes.redlineReport.errors.length > 0) {
        process.stderr.write(formatIssues([...checkRes.redlineReport.errors]) + "\n");
        return 1;
      }
      writeAtomicUtf8(absFile, nextGraphText);
      activeReport = checkRes.redlineReport;
      appliedPath = absFile;
    }
  }

  const name = stripExt(absFile);
  const resolvedOut = resolve(outDir ?? join("out", name));
  mkdirSync(resolvedOut, { recursive: true });
  const sheet = buildRedlineContactSheet(analysis);
  const contactPath = join(resolvedOut, `${name}.redline.contact.png`);
  writeFileSync(contactPath, encodePng(sheet.width, sheet.height, sheet.rgba));
  const jsonPath = join(resolvedOut, `${name}.redline.json`);
  const payload = {
    ok: (activeReport?.errors.length ?? 0) === 0,
    file: absFile,
    patchNodeIds: analysis.patchNodeIds,
    totalDiffPixels: analysis.totalDiffPixels,
    layerCounts: analysis.layerCounts,
    proposals: analysis.proposals,
    redlineReport: activeReport ?? null,
    ...(appliedPath ? { appliedTo: appliedPath } : {}),
    contactPath,
  };
  writeFileSync(jsonPath, JSON.stringify(payload, null, 2) + "\n", "utf8");

  if (asJson) {
    process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
  } else {
    process.stdout.write(
      `赤入れ解析: ${name} (差分 ${analysis.totalDiffPixels}px: tone=${analysis.layerCounts.tone}, silhouette=${analysis.layerCounts.silhouette}, surfaceGrammar=${analysis.layerCounts.surfaceGrammar}, 提案 ${analysis.proposals.length} 件)\n` +
        `確認シート: ${contactPath}\nレポート: ${jsonPath}\n` +
        (appliedPath ? `CST 適用先: ${appliedPath}\n` : ""),
    );
  }
  return (activeReport?.errors.length ?? 0) > 0 ? 1 : 0;
}
