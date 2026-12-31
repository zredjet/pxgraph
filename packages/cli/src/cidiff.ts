// Phase 13: `pxgraph ci-diff` — Git PR / ディレクトリ比較 視覚レビュー CI ツール。
// 変更前後の `*.px.json` 群を自動検出し、差分ヒートマップ確認シート・品質スコア増減・
// パレット/サイズ変化を集計して GitHub PR コメント用 Markdown と JSON レポートを出力する。

import {
  PixelBuffer,
  compileGraphText,
  renderGraph,
  scoreRender,
  type ImageLoader,
} from "@pxgraph/core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { buildDiffSheet, SheetCanvas, THEMES } from "./contact";
import { isAssetGraphFile, makeGraphLoader, makeStyleLoader } from "./loaders";
import { decodePng, encodePng } from "./png";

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

function collectAssetFiles(dir: string): Map<string, string> {
  const root = resolve(dir);
  const out = new Map<string, string>();
  const walk = (cur: string) => {
    for (const entry of readdirSync(cur, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "out" || entry.name.startsWith(".")) continue;
        walk(full);
      } else if (isAssetGraphFile(entry.name)) {
        out.set(relative(root, full).replace(/\\/g, "/"), full);
      }
    }
  };
  if (existsSync(root) && statSync(root).isDirectory()) walk(root);
  return out;
}

interface EvaluatedAsset {
  width: number;
  height: number;
  framesCount: number;
  colors: number;
  score: number;
  grade: string;
  errors: number;
  warnings: number;
  frames: PixelBuffer[];
}

function evaluateGraphText(text: string, refPath: string): EvaluatedAsset {
  const compiled = compileGraphText(text, {
    loadImage: makeImageLoader(refPath),
    loadStyle: makeStyleLoader(refPath),
    loadGraph: makeGraphLoader(refPath),
    basePath: resolve(refPath),
  });
  const errs = compiled.issues.filter((i) => i.severity === "error").length;
  if (!compiled.graph) {
    return {
      width: 0,
      height: 0,
      framesCount: 0,
      colors: 0,
      score: 0,
      grade: "D",
      errors: errs,
      warnings: 0,
      frames: [],
    };
  }
  const res = renderGraph(compiled.graph);
  const sc = scoreRender(compiled.graph, res, compiled.issues);
  const warns = compiled.issues.filter((i) => i.severity === "warning").length + res.diagnostics.warnings.length;
  return {
    width: compiled.graph.canvas.width,
    height: compiled.graph.canvas.height,
    framesCount: compiled.graph.canvas.frames,
    colors: res.diagnostics.totalColors,
    score: sc.total,
    grade: sc.grade,
    errors: errs,
    warnings: warns,
    frames: res.frames,
  };
}

export interface CiDiffAssetReport {
  file: string;
  status: "added" | "deleted" | "modified" | "unchanged";
  before?: { size: string; frames: number; colors: number; score: number; grade: string; warnings: number; errors: number };
  after?: { size: string; frames: number; colors: number; score: number; grade: string; warnings: number; errors: number };
  scoreDelta: number;
  colorDelta: number;
  changedPixels: number;
  totalPixels: number;
  changedPercent: number;
  sizeChanged: boolean;
  diffImage?: string;
}

interface BoardRow {
  label: string;
  status: "added" | "deleted" | "modified";
  beforeFrame?: PixelBuffer;
  afterFrame?: PixelBuffer;
  diffPercent: number;
  scoreNote: string;
}

function buildHeatmapFrame(before: PixelBuffer | undefined, after: PixelBuffer | undefined): PixelBuffer {
  const w = Math.max(before?.width ?? 1, after?.width ?? 1);
  const h = Math.max(before?.height ?? 1, after?.height ?? 1);
  const out = new PixelBuffer(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const inB = before && x < before.width && y < before.height;
      const inA = after && x < after.width && y < after.height;
      const bp = inB ? (y * before.width + x) * 4 : -1;
      const ap = inA ? (y * after.width + x) * 4 : -1;
      const br = inB ? before.rgba[bp]! : 0;
      const bg = inB ? before.rgba[bp + 1]! : 0;
      const bb = inB ? before.rgba[bp + 2]! : 0;
      const ba = inB ? before.rgba[bp + 3]! : 0;
      const ar = inA ? after.rgba[ap]! : 0;
      const ag = inA ? after.rgba[ap + 1]! : 0;
      const ab = inA ? after.rgba[ap + 2]! : 0;
      const aa = inA ? after.rgba[ap + 3]! : 0;
      if (ba === 0 && aa === 0) continue;
      if (br === ar && bg === ag && bb === ab && ba === aa) {
        const lum = Math.round(ar * 0.25 + ag * 0.5 + ab * 0.15) * 0.45;
        out.rgba[p] = Math.round(lum);
        out.rgba[p + 1] = Math.round(lum);
        out.rgba[p + 2] = Math.round(lum + 10);
        out.rgba[p + 3] = 255;
      } else if (ba === 0 && aa > 0) {
        // 追加ピクセル = 緑
        out.rgba[p] = 72;
        out.rgba[p + 1] = 235;
        out.rgba[p + 2] = 136;
        out.rgba[p + 3] = 255;
      } else if (ba > 0 && aa === 0) {
        // 削除ピクセル = 赤
        out.rgba[p] = 245;
        out.rgba[p + 1] = 78;
        out.rgba[p + 2] = 98;
        out.rgba[p + 3] = 255;
      } else {
        // 色変化ピクセル = 琥珀オレンジ
        out.rgba[p] = 255;
        out.rgba[p + 1] = 186;
        out.rgba[p + 2] = 56;
        out.rgba[p + 3] = 255;
      }
    }
  }
  return out;
}

function buildCiDiffBoard(rows: readonly BoardRow[], title: string): SheetCanvas {
  const th = THEMES.dark;
  const pad = 12;
  const headerH = 26;
  const colHeaderH = 18;
  const gap = 8;
  const labelW = 148;
  const box = 72;

  if (rows.length === 0) {
    const empty = new SheetCanvas(380, 64, th.bg);
    empty.drawText(pad, pad + 4, title, th.text, 2);
    empty.drawText(pad, pad + 34, "NO VISUAL CHANGES DETECTED", th.subText, 1);
    return empty;
  }

  const totalW = pad * 2 + labelW + box * 3 + gap * 3;
  const totalH = pad * 2 + headerH + colHeaderH + rows.length * (box + gap);
  const canvas = new SheetCanvas(totalW, totalH, th.bg);
  canvas.drawText(pad, pad + 4, title, th.text, 2);

  const xBefore = pad + labelW + gap;
  const xAfter = xBefore + box + gap;
  const xDiff = xAfter + box + gap;
  canvas.drawText(xBefore, pad + headerH + 2, "BEFORE", th.subText, 1);
  canvas.drawText(xAfter, pad + headerH + 2, "AFTER", th.subText, 1);
  canvas.drawText(xDiff, pad + headerH + 2, "DIFF (ADD/DEL/CHG)", th.subText, 1);

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const y = pad + headerH + colHeaderH + i * (box + gap);
    canvas.fillRect(pad, y, labelW, box, th.panelBg);
    canvas.strokeRect(pad, y, labelW, box, th.border);

    const badgeCol =
      r.status === "added"
        ? ([82, 232, 140, 255] as const)
        : r.status === "deleted"
          ? ([245, 92, 110, 255] as const)
          : ([255, 198, 72, 255] as const);
    canvas.drawText(pad + 6, y + 8, r.status.toUpperCase(), badgeCol, 1);
    canvas.drawText(pad + 6, y + 22, r.label.slice(0, 17), th.text, 1);
    canvas.drawText(pad + 6, y + 36, r.scoreNote.slice(0, 17), th.subText, 1);
    canvas.drawText(pad + 6, y + 50, `CHG ${r.diffPercent.toFixed(1)}%`, th.subText, 1);

    const heat = buildHeatmapFrame(r.beforeFrame, r.afterFrame);
    const drawInBox = (bx: number, frame: PixelBuffer | undefined) => {
      canvas.fillChecker(bx, y, box, box, 6, th.checkerA, th.checkerB);
      canvas.strokeRect(bx, y, box, box, th.border);
      if (!frame) return;
      const sc = Math.max(1, Math.min(4, Math.floor((box - 6) / Math.max(frame.width, frame.height))));
      const dx = bx + Math.floor((box - frame.width * sc) / 2);
      const dy = y + Math.floor((box - frame.height * sc) / 2);
      canvas.blitScaled(frame, dx, dy, sc);
    };
    drawInBox(xBefore, r.beforeFrame);
    drawInBox(xAfter, r.afterFrame);
    drawInBox(xDiff, heat);
  }

  return canvas;
}

function buildPrMarkdown(reports: readonly CiDiffAssetReport[], boardRelPath: string): string {
  const changed = reports.filter((r) => r.status !== "unchanged");
  const added = changed.filter((r) => r.status === "added").length;
  const modified = changed.filter((r) => r.status === "modified").length;
  const deleted = changed.filter((r) => r.status === "deleted").length;
  const regressions = changed.filter((r) => r.scoreDelta < 0 || (r.after?.errors ?? 0) > 0).length;

  const lines: string[] = [
    `## pxgraph Visual CI Diff Report`,
    ``,
    `- **変更アセット数**: ${changed.length} 件（追加 ${added} / 変更 ${modified} / 削除 ${deleted}）`,
    `- **リグレッション**: ${regressions === 0 ? "なし (PASS)" : `${regressions} 件検出 (ACTION REQUIRED)`}`,
    `- **比較ボード画像**: \`${boardRelPath}\``,
    ``,
  ];

  if (changed.length === 0) {
    lines.push(`すべての \`*.px.json\` アセットに視覚的な差分はありません。`, "");
    return lines.join("\n");
  }

  lines.push(
    `| ファイル | 状態 | サイズ / コマ | 色数 | スコア | ピクセル差分 |`,
    `|---|---|---|---|---|---|`,
  );
  for (const r of changed) {
    const sizeStr =
      r.status === "added"
        ? `${r.after?.size ?? "-"} (${r.after?.frames ?? 0}F)`
        : r.status === "deleted"
          ? `${r.before?.size ?? "-"} (削除)`
          : r.sizeChanged
            ? `${r.before?.size} -> ${r.after?.size}`
            : `${r.after?.size ?? "-"} (${r.after?.frames ?? 0}F)`;
    const colStr =
      r.status === "modified"
        ? `${r.before?.colors ?? 0} -> ${r.after?.colors ?? 0} (${r.colorDelta >= 0 ? "+" : ""}${r.colorDelta})`
        : `${r.after?.colors ?? r.before?.colors ?? 0}`;
    const scoreStr =
      r.status === "modified"
        ? `${r.before?.score ?? 0}${r.before?.grade ?? ""} -> ${r.after?.score ?? 0}${r.after?.grade ?? ""} (${r.scoreDelta >= 0 ? "+" : ""}${r.scoreDelta})`
        : r.status === "added"
          ? `${r.after?.score ?? 0}${r.after?.grade ?? ""}`
          : `-`;
    lines.push(
      `| \`${r.file}\` | **${r.status.toUpperCase()}** | ${sizeStr} | ${colStr} | ${scoreStr} | ${r.changedPixels}px (${r.changedPercent.toFixed(1)}%) |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

function readGitFile(ref: string, relPath: string, cwd: string): string | null {
  try {
    return execFileSync("git", ["show", `${ref}:${relPath}`], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

export function cmdCiDiff(args: string[]): number {
  const pos: string[] = [];
  let baseRef: string | undefined;
  let headRef: string | undefined;
  let gitDir = ".";
  let outDir: string | undefined;
  let mdPath: string | undefined;
  let strict = false;
  let maxDrop = 0;
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--base") baseRef = args[++i];
    else if (a === "--head") headRef = args[++i];
    else if (a === "--dir") gitDir = args[++i] ?? ".";
    else if (a === "--out") outDir = args[++i];
    else if (a === "--md") mdPath = args[++i];
    else if (a === "--strict") strict = true;
    else if (a === "--max-drop") maxDrop = Number(args[++i] ?? "0");
    else if (a === "--json") asJson = true;
    else if (!a.startsWith("-")) pos.push(a);
    else {
      process.stderr.write(
        `ERROR [E_CLI] ci-diff: 不明なオプション "${a}" です。\n  修正方法: pxgraph ci-diff <beforeDir> <afterDir> [--out <dir>] [--md <report.md>] [--strict]\n`,
      );
      return 1;
    }
  }

  if (!baseRef && pos.length < 2) {
    process.stderr.write(
      "ERROR [E_CLI] ci-diff: 比較する 2 つのディレクトリ（<beforeDir> <afterDir>）、または --base <git-ref> を指定してください。\n" +
        "  修正方法: pxgraph ci-diff before/ after/ --out out/ci-diff --md out/ci-diff/pr-comment.md\n",
    );
    return 1;
  }

  const startedAt = Date.now();
  const resolvedOut = resolve(outDir ?? join("out", "ci-diff"));
  const diffsSubDir = join(resolvedOut, "diffs");
  mkdirSync(diffsSubDir, { recursive: true });

  const pairs = new Map<string, { beforeText?: string; beforePath?: string; afterText?: string; afterPath?: string }>();

  if (baseRef) {
    const cwd = resolve(gitDir);
    let changedList: string[] = [];
    try {
      const diffArgs = headRef ? ["diff", "--name-only", baseRef, headRef] : ["diff", "--name-only", baseRef];
      const out = execFileSync("git", diffArgs, { cwd, encoding: "utf8" });
      changedList = out
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => isAssetGraphFile(basename(s)));
    } catch (err) {
      process.stderr.write(
        `ERROR [E_GIT] ci-diff: git diff の実行に失敗しました（${err instanceof Error ? err.message : String(err)}）。\n  修正方法: Git リポジトリ内で有効な --base ブランチ/コミットを指定するか、2 つのディレクトリ比較を使う。\n`,
      );
      return 1;
    }
    for (const rel of changedList) {
      const bText = readGitFile(baseRef, rel, cwd);
      const aText = headRef ? readGitFile(headRef, rel, cwd) : existsSync(join(cwd, rel)) ? readFileSync(join(cwd, rel), "utf8") : null;
      const fullPath = join(cwd, rel);
      pairs.set(rel, {
        ...(bText !== null ? { beforeText: bText, beforePath: fullPath } : {}),
        ...(aText !== null ? { afterText: aText, afterPath: fullPath } : {}),
      });
    }
  } else {
    const beforeDir = resolve(pos[0]!);
    const afterDir = resolve(pos[1]!);
    if (!existsSync(beforeDir) || !existsSync(afterDir)) {
      process.stderr.write(`ERROR [E_IO] ci-diff: 指定されたディレクトリが見つかりません（${pos[0]} / ${pos[1]}）。\n`);
      return 1;
    }
    const beforeMap = collectAssetFiles(beforeDir);
    const afterMap = collectAssetFiles(afterDir);
    const allKeys = [...new Set([...beforeMap.keys(), ...afterMap.keys()])].sort();
    for (const rel of allKeys) {
      const bp = beforeMap.get(rel);
      const ap = afterMap.get(rel);
      pairs.set(rel, {
        ...(bp ? { beforeText: readFileSync(bp, "utf8"), beforePath: bp } : {}),
        ...(ap ? { afterText: readFileSync(ap, "utf8"), afterPath: ap } : {}),
      });
    }
  }

  const reports: CiDiffAssetReport[] = [];
  const boardRows: BoardRow[] = [];

  for (const [rel, pair] of pairs) {
    if (pair.beforeText === undefined && pair.afterText !== undefined) {
      const afterEv = evaluateGraphText(pair.afterText, pair.afterPath!);
      const totalPixels = afterEv.width * afterEv.height * Math.max(1, afterEv.framesCount);
      reports.push({
        file: rel,
        status: "added",
        after: {
          size: `${afterEv.width}x${afterEv.height}`,
          frames: afterEv.framesCount,
          colors: afterEv.colors,
          score: afterEv.score,
          grade: afterEv.grade,
          warnings: afterEv.warnings,
          errors: afterEv.errors,
        },
        scoreDelta: 0,
        colorDelta: afterEv.colors,
        changedPixels: totalPixels,
        totalPixels,
        changedPercent: 100,
        sizeChanged: false,
      });
      boardRows.push({
        label: basename(rel, ".px.json"),
        status: "added",
        afterFrame: afterEv.frames[0],
        diffPercent: 100,
        scoreNote: `NEW ${afterEv.score}${afterEv.grade}`,
      });
      continue;
    }

    if (pair.beforeText !== undefined && pair.afterText === undefined) {
      const beforeEv = evaluateGraphText(pair.beforeText, pair.beforePath!);
      const totalPixels = beforeEv.width * beforeEv.height * Math.max(1, beforeEv.framesCount);
      reports.push({
        file: rel,
        status: "deleted",
        before: {
          size: `${beforeEv.width}x${beforeEv.height}`,
          frames: beforeEv.framesCount,
          colors: beforeEv.colors,
          score: beforeEv.score,
          grade: beforeEv.grade,
          warnings: beforeEv.warnings,
          errors: beforeEv.errors,
        },
        scoreDelta: 0,
        colorDelta: -beforeEv.colors,
        changedPixels: totalPixels,
        totalPixels,
        changedPercent: 100,
        sizeChanged: false,
      });
      boardRows.push({
        label: basename(rel, ".px.json"),
        status: "deleted",
        beforeFrame: beforeEv.frames[0],
        diffPercent: 100,
        scoreNote: `DEL (WAS ${beforeEv.score}${beforeEv.grade})`,
      });
      continue;
    }

    // 双方存在：描画してピクセル単位で比較
    const beforeEv = evaluateGraphText(pair.beforeText!, pair.beforePath!);
    const afterEv = evaluateGraphText(pair.afterText!, pair.afterPath!);
    const diff =
      beforeEv.frames.length > 0 && afterEv.frames.length > 0
        ? buildDiffSheet(beforeEv.frames, afterEv.frames, `DIFF ${basename(rel, ".px.json")}`)
        : null;
    const changedPixels = diff?.changedPixels ?? 0;
    const totalPixels = diff?.totalPixels ?? Math.max(1, afterEv.width * afterEv.height);
    const changedPercent = Math.round((changedPixels / Math.max(1, totalPixels)) * 1000) / 10;
    const sizeChanged = beforeEv.width !== afterEv.width || beforeEv.height !== afterEv.height || beforeEv.framesCount !== afterEv.framesCount;
    const isModified = changedPixels > 0 || sizeChanged || beforeEv.score !== afterEv.score;

    let diffImageRel: string | undefined;
    if (isModified && diff) {
      const safeName = rel.replace(/[\\/]/g, "__").replace(/\.px\.json$/, "");
      const imgFile = `${safeName}.diff.contact.png`;
      writeFileSync(join(diffsSubDir, imgFile), encodePng(diff.sheet.width, diff.sheet.height, diff.sheet.rgba));
      diffImageRel = `diffs/${imgFile}`;
    }

    const scoreDelta = afterEv.score - beforeEv.score;
    reports.push({
      file: rel,
      status: isModified ? "modified" : "unchanged",
      before: {
        size: `${beforeEv.width}x${beforeEv.height}`,
        frames: beforeEv.framesCount,
        colors: beforeEv.colors,
        score: beforeEv.score,
        grade: beforeEv.grade,
        warnings: beforeEv.warnings,
        errors: beforeEv.errors,
      },
      after: {
        size: `${afterEv.width}x${afterEv.height}`,
        frames: afterEv.framesCount,
        colors: afterEv.colors,
        score: afterEv.score,
        grade: afterEv.grade,
        warnings: afterEv.warnings,
        errors: afterEv.errors,
      },
      scoreDelta,
      colorDelta: afterEv.colors - beforeEv.colors,
      changedPixels,
      totalPixels,
      changedPercent,
      sizeChanged,
      ...(diffImageRel ? { diffImage: diffImageRel } : {}),
    });

    if (isModified) {
      boardRows.push({
        label: basename(rel, ".px.json"),
        status: "modified",
        beforeFrame: beforeEv.frames[0],
        afterFrame: afterEv.frames[0],
        diffPercent: changedPercent,
        scoreNote: `${beforeEv.score}${beforeEv.grade}->${afterEv.score}${afterEv.grade}`,
      });
    }
  }

  const board = buildCiDiffBoard(boardRows, `PXGRAPH CI VISUAL DIFF (${boardRows.length} CHANGED)`);
  const boardPath = join(resolvedOut, "ci-diff.contact.png");
  writeFileSync(boardPath, encodePng(board.width, board.height, board.rgba));

  const mdOutPath = resolve(mdPath ?? join(resolvedOut, "ci-diff.md"));
  mkdirSync(dirname(mdOutPath), { recursive: true });
  const mdText = buildPrMarkdown(reports, basename(boardPath));
  writeFileSync(mdOutPath, mdText, "utf8");

  const changedCount = reports.filter((r) => r.status !== "unchanged").length;
  const regressions = reports.filter(
    (r) =>
      (r.status === "modified" && r.scoreDelta < -maxDrop) ||
      (r.after !== undefined && r.after.errors > 0),
  );

  const summary = {
    ok: regressions.length === 0,
    totalScanned: reports.length,
    changedCount,
    regressionCount: regressions.length,
    boardImage: boardPath,
    markdownReport: mdOutPath,
    assets: reports,
    elapsedMs: Date.now() - startedAt,
  };
  writeFileSync(join(resolvedOut, "ci-diff.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");

  if (asJson) {
    process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
  } else {
    process.stdout.write(
      `CI 視覚差分レポートを生成しました: 対象 ${reports.length} 件 / 変更 ${changedCount} 件 / リグレッション ${regressions.length} 件\n` +
        `比較ボード: ${boardPath}\n` +
        `PR Markdown: ${mdOutPath}\n` +
        `所要時間: ${Date.now() - startedAt}ms\n`,
    );
  }

  if (strict && regressions.length > 0) return 1;
  return 0;
}
