// CLI 出力整形（エラー・警告の 4 点形式、統計表）。

import type { CompiledCanvas, Issue, RenderDiagnostics } from "@pxgraph/core";

export function formatIssue(issue: Issue): string {
  const tag = issue.severity === "error" ? "ERROR" : "WARN";
  const loc = issue.path ? ` ${issue.path}` : "";
  const lines = [`${tag} [${issue.code}]${loc}: ${issue.message}`];
  if (issue.hint) {
    lines.push(`  修正方法: ${issue.hint}`);
  }
  return lines.join("\n");
}

export function formatIssues(issues: readonly Issue[]): string {
  return issues.map(formatIssue).join("\n");
}

export function formatDiagnosticsTable(diag: RenderDiagnostics, canvas: CompiledCanvas): string {
  const lines: string[] = [];
  lines.push(
    `canvas: ${canvas.width}x${canvas.height} | frames: ${canvas.frames} (${canvas.fps}fps${canvas.loop ? ", loop" : ""}${canvas.tile ? ", tile" : ""}) | colors: ${diag.totalColors}`,
  );
  lines.push("frame | opaque | cov   | colors | bbox         | edge | orphans | doubles");
  lines.push("------+--------+-------+--------+--------------+------+---------+--------");
  for (const fs of diag.frames) {
    const bboxStr = fs.bbox ? `${fs.bbox[0]},${fs.bbox[1]}-${fs.bbox[2]},${fs.bbox[3]}` : "-";
    lines.push(
      `${String(fs.frame).padStart(5)} | ${String(fs.opaque).padStart(6)} | ${fs.coverage.toFixed(2).padStart(5)} | ${String(fs.colors).padStart(6)} | ${bboxStr.padEnd(12)} | ${(fs.edge ? "YES" : "-").padEnd(4)} | ${String(fs.orphans.length).padStart(7)} | ${String(fs.doubleOutlines.length).padStart(7)}`,
    );
  }
  if (diag.tileSeam) {
    lines.push(
      `タイル継ぎ目: 左右=${diag.tileSeam.horizontalSeamDiff}, 上下=${diag.tileSeam.verticalSeamDiff} (内部平均=${diag.tileSeam.interiorDiff})`,
    );
  }
  if (diag.loopSeam) {
    lines.push(
      `ループ継ぎ目: 最終->先頭=${diag.loopSeam.seamDiff} (隣接平均=${diag.loopSeam.avgStepDiff})`,
    );
  }
  if (diag.allColorsHex.length > 0) {
    const shown = diag.allColorsHex.slice(0, 24).join(" ");
    const extra = diag.allColorsHex.length > 24 ? ` (+${diag.allColorsHex.length - 24})` : "";
    lines.push(`使用色 (${diag.totalColors}): ${shown}${extra}`);
  }
  const singleDoubles = diag.frames.filter((f) => f.doubleOutlines.length === 1);
  if (singleDoubles.length > 0) {
    const coords = singleDoubles
      .map((f) => `F${f.frame}:(${f.doubleOutlines[0]![0]},${f.doubleOutlines[0]![1]})`)
      .join(" ");
    lines.push(`二重角 1 件（参考）: ${coords}`);
  }
  return lines.join("\n");
}
