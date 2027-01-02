// E1: 職人批評 v3 向けの赤入れ回帰・競合・未使用規則サマリ評価器。
// critique.ts (946/946 上限) を 1 行も増やさずに赤入れ品質監査を統合する。

import type { RedlineApplyReport } from "../graph/redline-types";
import type { CompiledGraph } from "../graph/types";
import type { CraftCritiqueReport, CritiqueFinding } from "./critique";
import type { RenderResult } from "./engine";

export interface RedlineCritiqueSummary {
  readonly ruleCount: number;
  readonly maxRules: number;
  readonly appliedPixels: number;
  readonly conflictCount: number;
  readonly pinFailureCount: number;
  readonly unusedRuleCount: number;
  readonly status: "pass" | "warn" | "fail";
}

export interface CraftCritiqueWithRedline extends CraftCritiqueReport {
  readonly redline?: RedlineCritiqueSummary;
}

export function evaluateRedlineCritique(
  graph: CompiledGraph,
  render: RenderResult,
): { summary?: RedlineCritiqueSummary; findings: CritiqueFinding[] } {
  const cfg = graph.redlines;
  const rep: RedlineApplyReport | undefined = render.redlineReport;
  if (!cfg || !rep) return { findings: [] };

  const findings: CritiqueFinding[] = [];
  for (const err of rep.errors) {
    findings.push({
      severity: "issue",
      category: "cleanliness",
      code: err.code,
      message: err.message,
      hint: err.hint ?? "赤入れ規則の競合または回帰ピンを修正してください。",
    });
  }
  for (const warn of rep.warnings) {
    findings.push({
      severity: "warn",
      category: "cleanliness",
      code: warn.code,
      message: warn.message,
      hint: warn.hint ?? "未使用の赤入れ規則を整理してください。",
    });
  }

  const status: RedlineCritiqueSummary["status"] =
    rep.conflicts.length > 0 || rep.pinFailures.length > 0
      ? "fail"
      : rep.unusedRuleIds.length > 0 || cfg.corrections.length > cfg.maxRules
        ? "warn"
        : "pass";

  return {
    summary: {
      ruleCount: cfg.corrections.length,
      maxRules: cfg.maxRules,
      appliedPixels: rep.appliedPixels,
      conflictCount: rep.conflicts.length,
      pinFailureCount: rep.pinFailures.length,
      unusedRuleCount: rep.unusedRuleIds.length,
      status,
    },
    findings,
  };
}

/** 既存 `CraftCritiqueReport` へオプトインで赤入れ批評を統合する（赤入れ未使用時は元オブジェクトをそのまま返す）。 */
export function attachRedlineCritique(
  report: CraftCritiqueReport,
  graph: CompiledGraph,
  render: RenderResult,
): CraftCritiqueWithRedline {
  const res = evaluateRedlineCritique(graph, render);
  if (!res.summary) return report;
  const penalty = res.summary.conflictCount * 15 + res.summary.pinFailureCount * 20;
  if (penalty === 0) {
    return {
      ...report,
      findings: [...report.findings, ...res.findings],
      redline: res.summary,
    };
  }
  const nextScore = Math.max(0, Math.round(report.craftScore - penalty));
  const nextGrade: CraftCritiqueReport["grade"] =
    nextScore >= 92 ? "S" : nextScore >= 82 ? "A" : nextScore >= 70 ? "B" : nextScore >= 55 ? "C" : "D";
  return {
    ...report,
    craftScore: nextScore,
    grade: nextGrade,
    findings: [...report.findings, ...res.findings],
    redline: res.summary,
  };
}
