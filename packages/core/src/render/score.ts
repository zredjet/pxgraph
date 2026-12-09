// ピクセルアート品質採点（Phase 3 `pxgraph score` / `pxgraph audit`）。
// 決定的な数値指標（0..100 点）と具体的な改善アドバイスを算出する。

import type { CompiledGraph, Issue } from "../graph/types";
import type { RenderResult } from "./engine";

export interface ScoreCategory {
  score: number;
  max: number;
  notes: string[];
}

export interface QualityScore {
  total: number;
  grade: "S" | "A" | "B" | "C" | "D";
  categories: {
    silhouette: ScoreCategory;
    palette: ScoreCategory;
    cleanliness: ScoreCategory;
    consistency: ScoreCategory;
    structure: ScoreCategory;
  };
  tips: string[];
}

export function scoreRender(
  graph: CompiledGraph,
  result: RenderResult,
  compileIssues: readonly Issue[] = [],
): QualityScore {
  const diag = result.diagnostics;
  const canvas = graph.canvas;
  const tips: string[] = [];

  // 1. シルエット・構図（25点）
  let silScore = 25;
  const silNotes: string[] = [];
  const emptyFrames = diag.frames.filter((f) => f.opaque === 0).length;
  if (emptyFrames > 0) {
    silScore -= 25;
    silNotes.push(`空白フレーム ${emptyFrames} 枚`);
    tips.push("空白フレームがあります。描画座標や visible 条件を確認する。");
  } else {
    const avgCov = diag.frames.reduce((s, f) => s + f.coverage, 0) / diag.frames.length;
    if (!canvas.tile) {
      if (avgCov < 0.08) {
        silScore -= 8;
        silNotes.push(`占有率が低め (${Math.round(avgCov * 100)}%)`);
        tips.push("キャンバスに対してモチーフが小さめです。余白を詰めるかモチーフを大きくする。");
      } else if (avgCov > 0.92) {
        silScore -= 4;
        silNotes.push(`余白が少なめ (${Math.round(avgCov * 100)}%)`);
      }
      const clippedFrames = diag.frames.filter((f) => f.edge).length;
      if (clippedFrames > 0) {
        silScore -= Math.min(8, clippedFrames * 3);
        silNotes.push(`端切れ候補 ${clippedFrames} フレーム`);
        tips.push("キャンバス外周 1px に接しています。1px 内側へ収めるか canvas.size を広げる。");
      }
    } else if (avgCov < 0.95) {
      silScore -= 6;
      silNotes.push(`タイル内に透明部あり (${Math.round(avgCov * 100)}%)`);
    }
  }
  silScore = Math.max(0, silScore);

  // 2. パレット規律（25点）
  let palScore = 25;
  const palNotes: string[] = [];
  const area = canvas.width * canvas.height;
  const colorBudget = area <= 256 ? 16 : area <= 1024 ? 24 : 32;
  if (diag.totalColors > colorBudget) {
    const over = diag.totalColors - colorBudget;
    palScore -= Math.min(12, Math.ceil(over * 0.75));
    palNotes.push(`色数過多 (${diag.totalColors} 色 / 目安 ≤ ${colorBudget})`);
    tips.push(`使用色数が ${diag.totalColors} 色と多めです。palette のランプ数を絞るか snapToPalette を使う。`);
  } else if (diag.totalColors <= 1 && emptyFrames === 0) {
    palScore -= 10;
    palNotes.push("単色のみ（陰影なし）");
    tips.push("pixel.shade や ramp を使って明暗階調を付ける。");
  }
  const semiCount = diag.frames.reduce((s, f) => s + f.semiAlpha, 0);
  if (semiCount > 0 && !canvas.allowSemiAlpha) {
    palScore -= Math.min(12, Math.ceil(semiCount * 0.5));
    palNotes.push(`意図しない半透明画素 ${semiCount} px`);
    tips.push("意図しない半透明画素を除去するか、影演出なら canvas.allowSemiAlpha: true にする。");
  }
  const avgContrast =
    diag.frames.length > 0
      ? diag.frames.reduce((s, f) => s + f.valueContrast, 0) / diag.frames.length
      : 0;
  if (diag.totalColors >= 2 && emptyFrames === 0 && avgContrast < 0.2) {
    palScore -= 2;
    palNotes.push(`明度コントラスト狭め (${Math.round(avgContrast * 100)}%)`);
    tips.push("--show-value で明度グレースケールを確認し、明部・中明度・暗部の差を広げると立体感が際立つ。");
  }
  palScore = Math.max(0, palScore);

  // 3. ピクセル清潔さ（20点: 孤立ドット・二重線・ジャギー・バンディング）
  let cleanScore = 20;
  const cleanNotes: string[] = [];
  const totalOrphans = diag.frames.reduce((s, f) => s + f.orphans.length, 0);
  const totalDoubles = diag.frames.reduce((s, f) => s + f.doubleOutlines.length, 0);
  const totalJaggies = diag.frames.reduce((s, f) => s + f.jaggies, 0);
  const avgBanding =
    diag.frames.length > 0
      ? diag.frames.reduce((s, f) => s + f.bandingRatio, 0) / diag.frames.length
      : 0;
  if (totalOrphans > 0) {
    cleanScore -= Math.min(10, totalOrphans * 2);
    cleanNotes.push(`孤立ドット ${totalOrphans} 個`);
    tips.push("孤立 1px ドットがあります。pixel.cleanup を挟むか pxgraph fix を試す。");
  }
  if (totalDoubles > 0) {
    cleanScore -= Math.min(10, Math.ceil(totalDoubles * 1.5));
    cleanNotes.push(`二重線候補 ${totalDoubles} か所`);
    tips.push("輪郭の L 字だぶつきがあります。pixel.cleanup(cleanDoubles: true) または connectivity: 4 を検討する。");
  }
  if (area >= 1024 && totalJaggies >= 6) {
    cleanNotes.push(`ジャギー候補 ${totalJaggies} か所`);
    tips.push("曲線の段差（ジャギー）を draw.path の tension 調整や pixel.aa で整えると滑らかになる。");
  }
  if (!canvas.tile && area >= 576 && avgBanding >= 0.72) {
    cleanNotes.push(`ピローシェーディング傾向 (${Math.round(avgBanding * 100)}%)`);
    tips.push("輪郭全周が均等に暗くなっています。pixel.shade の光源偏り・ao・rimStrength で方向性のある陰影にする。");
  }
  cleanScore = Math.max(0, cleanScore);

  // 4. タイル / ループ連続性（15点）
  let consScore = 15;
  const consNotes: string[] = [];
  if (diag.tileSeam) {
    const seamWarn = diag.warnings.some((w) => w.code === "W_TILE_SEAM");
    if (seamWarn) {
      consScore -= 10;
      consNotes.push(`タイル継ぎ目大 (H=${diag.tileSeam.horizontalSeamDiff}, V=${diag.tileSeam.verticalSeamDiff})`);
      tips.push("タイル境界に段差があります。pattern ノードの offset や xform.tile を使う。");
    } else {
      consNotes.push("タイル継ぎ目良好");
    }
  }
  if (diag.loopSeam) {
    const loopWarn = diag.warnings.some((w) => w.code === "W_LOOP_SEAM");
    if (loopWarn) {
      consScore -= 8;
      consNotes.push(`ループ継ぎ目大 (${diag.loopSeam.seamDiff} vs 隣接 ${diag.loopSeam.avgStepDiff})`);
      tips.push("ループ終端から先頭への跳びが大きいです。周期関数 sin(t * TAU) や keys 終端を先頭に合わせる。");
    } else {
      consNotes.push("ループ連続性良好");
    }
  }
  consScore = Math.max(0, consScore);

  // 5. グラフ設計・再利用性（15点）
  let structScore = 15;
  const structNotes: string[] = [];
  if (graph.params.size === 0) {
    structScore -= 5;
    structNotes.push("params 未定義");
    tips.push("色やサイズ等の調整値を params に出すと、GUI や --set で量産しやすくなる。");
  }
  if (graph.palette.colors.size === 0 && graph.palette.ramps.size === 0) {
    structScore -= 4;
    structNotes.push("palette 未定義");
    tips.push("共有色を palette にまとめると色替えと pixel.shade の一貫性が上がる。");
  }
  const compileWarns = compileIssues.filter((i) => i.severity === "warning").length;
  if (compileWarns > 0) {
    structScore -= Math.min(6, compileWarns * 2);
    structNotes.push(`グラフ警告 ${compileWarns} 件`);
    tips.push("未使用の params / palette や未接続ノードを整理する。");
  }
  structScore = Math.max(0, structScore);

  const total = silScore + palScore + cleanScore + consScore + structScore;
  const grade: QualityScore["grade"] =
    total >= 92 ? "S" : total >= 82 ? "A" : total >= 70 ? "B" : total >= 55 ? "C" : "D";

  return {
    total,
    grade,
    categories: {
      silhouette: { score: silScore, max: 25, notes: silNotes },
      palette: { score: palScore, max: 25, notes: palNotes },
      cleanliness: { score: cleanScore, max: 20, notes: cleanNotes },
      consistency: { score: consScore, max: 15, notes: consNotes },
      structure: { score: structScore, max: 15, notes: structNotes },
    },
    tips,
  };
}
