// E1: 出自逆追跡・多層赤入れ規則の単一パス適用エンジン＆回帰ピン検証。
// 基底表面スナップショットのみを参照して 4 階層スコープ解決・同スコープ競合エラー・回帰検証を実行する。

import { oklchToRgb, rgbToOklch } from "../graph/color";
import {
  REDLINE_SCOPE_RANK,
  type CompiledRedlineAction,
  type CompiledRedlineCorrection,
  type CompiledRedlineGoldenPin,
  type RedlineApplyReport,
  type RedlineConflictHit,
  type RedlineCurvature,
  type RedlineMatchSpec,
  type RedlineNormalDir,
  type RedlinePinFailure,
} from "../graph/redline-types";
import { ID_TO_SHADE_MATERIAL, PROVENANCE_CODE } from "../graph/surface-types";
import type { CompiledGraph, CompiledPalette, Issue, Rgba } from "../graph/types";
import { FLAG_SHADOW, PixelBuffer } from "./buffer";
import { computePartBBoxes } from "./surfaceResolveHelpers";

const DX4 = [1, -1, 0, 0] as const;
const DY4 = [0, 0, 1, -1] as const;

function rgbaToHex(c: Rgba | null): string {
  if (!c || c[3] === 0) return "transparent";
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return c[3] === 255 ? `#${h(c[0])}${h(c[1])}${h(c[2])}` : `#${h(c[0])}${h(c[1])}${h(c[2])}${h(c[3])}`;
}

function sameRgba(a: Rgba | null, b: Rgba | null): boolean {
  if (!a || a[3] === 0) return !b || b[3] === 0;
  if (!b || b[3] === 0) return false;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function sameAction(a: CompiledRedlineAction, b: CompiledRedlineAction): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "rampShift" && b.kind === "rampShift") return a.delta === b.delta;
  if ((a.kind === "setColor" && b.kind === "setColor") || (a.kind === "fill" && b.kind === "fill")) {
    return sameRgba(a.color, b.color) && a.rampId === b.rampId && a.rampStep === b.rampStep;
  }
  return true;
}

/** `normalOverride` または `heightMap` 勾配から 5 方向の整数法線向きを分類する。 */
export function quantizeNormalDir(buf: PixelBuffer, x: number, y: number): RedlineNormalDir {
  const w = buf.width;
  const h = buf.height;
  const idx = y * w + x;
  let nx = 0;
  let ny = 0;
  if (buf.normalOverride && buf.normalOverride[idx * 4 + 3]! > 0) {
    nx = (buf.normalOverride[idx * 4]! - 127.5) / 127.5;
    // normalOverride G は Y-up (255=上, 0=下)
    ny = -(buf.normalOverride[idx * 4 + 1]! - 127.5) / 127.5;
  } else {
    const hL = x > 0 && buf.rgba[(idx - 1) * 4 + 3]! > 0 ? buf.heightMap[idx - 1]! : 0;
    const hR = x + 1 < w && buf.rgba[(idx + 1) * 4 + 3]! > 0 ? buf.heightMap[idx + 1]! : 0;
    const hU = y > 0 && buf.rgba[(idx - w) * 4 + 3]! > 0 ? buf.heightMap[idx - w]! : 0;
    const hD = y + 1 < h && buf.rgba[(idx + w) * 4 + 3]! > 0 ? buf.heightMap[idx + w]! : 0;
    nx = (hL - hR) / 255;
    ny = (hU - hD) / 255;
  }
  const mag = Math.hypot(nx, ny);
  if (mag < 0.22) return "front";
  if (Math.abs(nx) >= Math.abs(ny)) return nx < 0 ? "left" : "right";
  return ny < 0 ? "top" : "bottom";
}

/** 8 近傍アルファと高さから整数曲率クラス（convex / concave / edge / interior）を分類する。 */
export function classifyCurvature(buf: PixelBuffer, x: number, y: number): RedlineCurvature {
  const w = buf.width;
  const h = buf.height;
  const idx = y * w + x;
  if (buf.rgba[idx * 4 + 3]! === 0) return "edge";
  let opaque4 = 0;
  let opaque8 = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      if (buf.rgba[(ny * w + nx) * 4 + 3]! > 0) {
        opaque8++;
        if (dx === 0 || dy === 0) opaque4++;
      }
    }
  }
  if (opaque8 === 8) {
    // 内部画素でも高さピークは convex、谷は concave として判別
    const hc = buf.heightMap[idx]!;
    let sum = 0;
    for (let d = 0; d < 4; d++) {
      sum += buf.heightMap[(y + DY4[d]!) * w + (x + DX4[d]!)]!;
    }
    const diff = hc - sum * 0.25;
    if (diff >= 18) return "convex";
    if (diff <= -18) return "concave";
    return "interior";
  }
  if (opaque4 <= 2 && opaque8 <= 4) return "convex";
  if (opaque4 >= 3 && opaque8 >= 6) return "concave";
  return "edge";
}

function snapToPaletteColor(rgb: readonly [number, number, number], palette: CompiledPalette): Rgba {
  let best: Rgba = [rgb[0], rgb[1], rgb[2], 255];
  let bestD = Infinity;
  const consider = (c: Rgba) => {
    if (c[3] !== 255) return;
    const d = (c[0] - rgb[0]) ** 2 + (c[1] - rgb[1]) ** 2 + (c[2] - rgb[2]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  };
  for (const c of palette.colors.values()) consider(c);
  for (const r of palette.ramps.values()) {
    for (const c of r.colors) consider(c);
  }
  return best;
}

function matchesSelectionPin(pin: CompiledRedlineGoldenPin, graph: CompiledGraph): boolean {
  if (pin.asset !== undefined && pin.asset !== graph.assetId) return false;
  if (pin.clip !== undefined && pin.clip !== graph.activeClip) return false;
  if (pin.direction !== undefined && pin.direction !== graph.activeDirection) return false;
  if (pin.variant !== undefined && pin.variant !== graph.activeVariant) return false;
  if (pin.locale !== undefined && pin.locale !== graph.activeLocale) return false;
  return true;
}

export function matchRulePixel(
  match: RedlineMatchSpec,
  base: PixelBuffer,
  frameIndex: number,
  x: number,
  y: number,
  partName: string,
  relX: number,
  relY: number,
  matName: string | undefined,
  graph: CompiledGraph,
  pidToName: ReadonlyMap<number, string>,
): boolean {
  if (match.asset !== undefined && match.asset !== graph.assetId) return false;
  if (match.clip !== undefined && match.clip !== graph.activeClip) return false;
  if (match.frame !== undefined && match.frame !== frameIndex) return false;
  if (match.part !== undefined && match.part !== partName) return false;
  if (match.material !== undefined && match.material !== matName) return false;

  const idx = y * base.width + x;
  if (match.provenanceIn && match.provenanceIn.length > 0) {
    const pv = base.provenance ? base.provenance[idx]! : PROVENANCE_CODE.BASE;
    if (!match.provenanceIn.includes(pv as never)) return false;
  }
  if (match.rampStep !== undefined) {
    const step = base.rampStep ? base.rampStep[idx]! : 0;
    if (typeof match.rampStep === "number") {
      if (step !== match.rampStep) return false;
    } else if (step < match.rampStep[0] || step > match.rampStep[1]) {
      return false;
    }
  }
  if (match.relPos !== undefined) {
    if (relX !== match.relPos[0] || relY !== match.relPos[1]) return false;
  }
  if (match.normalDir !== undefined && match.normalDir !== "any") {
    if (quantizeNormalDir(base, x, y) !== match.normalDir) return false;
  }
  if (match.curvature !== undefined && match.curvature !== "any") {
    if (classifyCurvature(base, x, y) !== match.curvature) return false;
  }
  if (match.adjacentPart !== undefined) {
    let touches = false;
    const w = base.width;
    const h = base.height;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX4[d]!;
      const ny = y + DY4[d]!;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const ni = ny * w + nx;
      if (base.rgba[ni * 4 + 3]! === 0) continue;
      const npid = base.partId ? base.partId[ni]! : 0;
      const nName = pidToName.get(npid) ?? "";
      if (nName === match.adjacentPart) {
        touches = true;
        break;
      }
    }
    if (!touches) return false;
  }
  if (match.exclude && match.exclude.length > 0) {
    for (const ex of match.exclude) {
      if (ex.asset !== undefined && ex.asset !== graph.assetId) continue;
      if (ex.clip !== undefined && ex.clip !== graph.activeClip) continue;
      if (ex.frame !== undefined && ex.frame !== frameIndex) continue;
      if (ex.part !== undefined && ex.part !== partName) continue;
      if (ex.relPos !== undefined && (ex.relPos[0] !== relX || ex.relPos[1] !== relY)) continue;
      return false;
    }
  }
  return true;
}

/**
 * 全フレームへ赤入れ規則を単一パス適用する。
 * - 不変基底スナップショットのみを参照（規則連鎖なし）
 * - 4 階層スコープ優先・同スコープ競合は `E_REDLINE_CONFLICT`（後勝ち禁止）
 * - 全チャンネル整合（erase 時の normalOverride / emissive / specular 全消去）
 * - 過去の回帰ピン（goldenPins）を検証し不一致なら `E_REDLINE_REGRESSION`
 */
export function applyRedlineCorrections(
  frames: readonly PixelBuffer[],
  graph: CompiledGraph,
): { frames: PixelBuffer[]; report: RedlineApplyReport } {
  const cfg = graph.redlines;
  if (!cfg || cfg.corrections.length === 0) {
    return {
      frames: frames.map((f) => f.clone()),
      report: {
        appliedPixels: 0,
        ruleHits: {},
        unusedRuleIds: [],
        conflicts: [],
        pinFailures: [],
        errors: [],
        warnings: [],
      },
    };
  }

  const ruleHits: Record<string, number> = {};
  for (const r of cfg.corrections) ruleHits[r.id] = 0;

  const conflicts: RedlineConflictHit[] = [];
  const pinFailures: RedlinePinFailure[] = [];
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  let appliedPixels = 0;

  const outFrames: PixelBuffer[] = [];

  for (let fi = 0; fi < frames.length; fi++) {
    const base = frames[fi]!;
    const out = base.clone();
    out.ensureSurfaceChannels();
    const w = base.width;
    const h = base.height;
    const bboxes = computePartBBoxes(base);
    const pidToName = base.partNames ?? new Map<number, string>();

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        const isOpaque = base.rgba[p4 + 3]! > 0;
        const isShadow = (base.flags[idx]! & FLAG_SHADOW) !== 0;
        const pid = base.partId ? base.partId[idx]! : 0;
        const partName = pidToName.get(pid) ?? "";
        const bb = bboxes.get(pid);
        const relX = bb ? x - bb.minX : x;
        const relY = bb ? y - bb.minY : y;
        const mid = base.materialId ? base.materialId[idx]! : 0;
        const matName = ID_TO_SHADE_MATERIAL[mid];
        const prov = base.provenance ? base.provenance[idx]! : PROVENANCE_CODE.BASE;

        let bestRank = -1;
        let winners: CompiledRedlineCorrection[] = [];

        for (const rule of cfg.corrections) {
          // 透明画素は action.kind === "fill" のみ対象
          if (!isOpaque && rule.action.kind !== "fill") continue;
          if (isOpaque && rule.action.kind === "fill") continue;
          // 影画素・既存 USER_LOCK / FEATURE_LOCK は明示 provenanceIn 指定が無い限り保護
          if (isShadow && !rule.match.provenanceIn) continue;
          if (
            (prov === PROVENANCE_CODE.USER_LOCK || prov === PROVENANCE_CODE.FEATURE_LOCK) &&
            rule.scope !== "frame-pin" &&
            !rule.match.provenanceIn
          ) {
            continue;
          }

          if (!matchRulePixel(rule.match, base, fi, x, y, partName, relX, relY, matName, graph, pidToName)) {
            continue;
          }
          const rank = REDLINE_SCOPE_RANK[rule.scope];
          if (rank > bestRank) {
            bestRank = rank;
            winners = [rule];
          } else if (rank === bestRank) {
            winners.push(rule);
          }
        }

        if (winners.length === 0) continue;

        if (winners.length > 1) {
          const first = winners[0]!;
          const conflictRule = winners.slice(1).find((other) => !sameAction(first.action, other.action));
          if (conflictRule) {
            conflicts.push({
              frame: fi,
              x,
              y,
              scope: first.scope,
              ruleA: first.id,
              ruleB: conflictRule.id,
            });
            continue;
          }
        }

        const win = winners[0]!;
        for (const wRule of winners) ruleHits[wRule.id] = (ruleHits[wRule.id] ?? 0) + 1;
        appliedPixels++;

        if (win.action.kind === "lock") {
          out.provenance![idx] = PROVENANCE_CODE.USER_LOCK;
        } else if (win.action.kind === "erase") {
          out.clearPixel(x, y, false);
          if (out.normalOverride) {
            out.normalOverride[p4] = 0;
            out.normalOverride[p4 + 1] = 0;
            out.normalOverride[p4 + 2] = 0;
            out.normalOverride[p4 + 3] = 0;
          }
          if (out.partId) out.partId[idx] = 0;
          if (out.materialId) out.materialId[idx] = 0;
          if (out.rampStep) out.rampStep[idx] = 0;
          if (out.surfaceU) out.surfaceU[idx] = 0;
          if (out.surfaceV) out.surfaceV[idx] = 0;
          if (out.featureId) out.featureId[idx] = 0;
          if (out.provenance) out.provenance[idx] = PROVENANCE_CODE.USER_LOCK;
        } else if (win.action.kind === "setColor") {
          const c = win.action.color;
          out.rgba[p4] = c[0];
          out.rgba[p4 + 1] = c[1];
          out.rgba[p4 + 2] = c[2];
          out.rgba[p4 + 3] = 255;
          out.rampId[idx] = win.action.rampId;
          out.rampStep![idx] = win.action.rampStep;
          out.provenance![idx] = PROVENANCE_CODE.USER_LOCK;
        } else if (win.action.kind === "fill") {
          // 隣接不透明非影画素から partId / materialId / heightMap / layerId を継承
          let inheritPid = 0;
          let inheritMid = 0;
          let inheritH = 180;
          let inheritLayer = 1;
          for (let d = 0; d < 4; d++) {
            const nx = x + DX4[d]!;
            const ny = y + DY4[d]!;
            if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
            const ni = ny * w + nx;
            if (base.rgba[ni * 4 + 3]! === 0 || (base.flags[ni]! & FLAG_SHADOW) !== 0) continue;
            inheritPid = base.partId ? base.partId[ni]! : 0;
            inheritMid = base.materialId ? base.materialId[ni]! : 0;
            inheritH = base.heightMap[ni]!;
            inheritLayer = base.layerId[ni]!;
            break;
          }
          const c: Rgba = [win.action.color[0], win.action.color[1], win.action.color[2], 255];
          out.setPixel(x, y, c, win.action.rampId, inheritH, inheritLayer, false);
          out.partId![idx] = inheritPid;
          out.materialId![idx] = inheritMid;
          out.rampStep![idx] = win.action.rampStep;
          out.provenance![idx] = PROVENANCE_CODE.USER_LOCK;
        } else if (win.action.kind === "rampShift") {
          const rid = base.rampId[idx]!;
          const ramp = rid > 0 ? graph.palette.rampsById.find((r) => r.id === rid) : undefined;
          if (ramp && ramp.colors.length > 0) {
            let curStep = base.rampStep ? base.rampStep[idx]! : 0;
            if (curStep <= 0 || curStep > ramp.colors.length) {
              let bestS = 0;
              let bestD = Infinity;
              for (let s = 0; s < ramp.colors.length; s++) {
                const rc = ramp.colors[s]!;
                if (rc[3] !== 255) continue;
                const d = (rc[0] - base.rgba[p4]!) ** 2 + (rc[1] - base.rgba[p4 + 1]!) ** 2 + (rc[2] - base.rgba[p4 + 2]!) ** 2;
                if (d < bestD) {
                  bestD = d;
                  bestS = s;
                }
              }
              curStep = bestS + 1;
            }
            const nextIdx = Math.max(0, Math.min(ramp.colors.length - 1, curStep - 1 + win.action.delta));
            const nc = ramp.colors[nextIdx]!;
            if (nc[3] === 255) {
              out.rgba[p4] = nc[0];
              out.rgba[p4 + 1] = nc[1];
              out.rgba[p4 + 2] = nc[2];
              out.rgba[p4 + 3] = 255;
              out.rampStep![idx] = nextIdx + 1;
              out.provenance![idx] = PROVENANCE_CODE.USER_LOCK;
            }
          } else {
            const [lVal, cVal, hVal] = rgbToOklch(base.rgba[p4]!, base.rgba[p4 + 1]!, base.rgba[p4 + 2]!);
            const nextL = Math.max(0.05, Math.min(0.98, lVal + win.action.delta * 0.08));
            const rgb = oklchToRgb(nextL, cVal, hVal);
            const snapped =
              graph.palette.colors.size > 0 || graph.palette.ramps.size > 0
                ? snapToPaletteColor(rgb, graph.palette)
                : ([rgb[0], rgb[1], rgb[2], 255] as const);
            out.rgba[p4] = snapped[0];
            out.rgba[p4 + 1] = snapped[1];
            out.rgba[p4 + 2] = snapped[2];
            out.rgba[p4 + 3] = snapped[3];
            out.provenance![idx] = PROVENANCE_CODE.USER_LOCK;
          }
        }
      }
    }

    outFrames.push(out);
  }

  // 競合エラー集約（同一ペア重複を抑制しつつ決定論報告）
  if (conflicts.length > 0) {
    const first = conflicts[0]!;
    errors.push({
      severity: "error",
      code: "E_REDLINE_CONFLICT",
      path: `redlines.corrections`,
      message: `同一スコープ "${first.scope}" の赤入れ規則 "${first.ruleA}" と "${first.ruleB}" が計 ${conflicts.length} 画素で競合しました（最初の競合: frame=${first.frame}, (${first.x},${first.y})）。`,
      hint: "片方のスコープを狭めるか match.exclude で競合画素を除外してください。",
    });
  }

  // 回帰ピン (goldenPins) 検証
  for (const rule of cfg.corrections) {
    for (const pin of rule.goldenPins) {
      if (!matchesSelectionPin(pin, graph)) continue;
      const frame = outFrames[pin.frame];
      if (!frame || pin.x < 0 || pin.x >= frame.width || pin.y < 0 || pin.y >= frame.height) {
        pinFailures.push({
          ruleId: rule.id,
          frame: pin.frame,
          x: pin.x,
          y: pin.y,
          expected: pin.expectedSpec,
          actual: "out-of-bounds",
        });
        continue;
      }
      const p4 = (pin.y * frame.width + pin.x) * 4;
      const actual: Rgba = [frame.rgba[p4]!, frame.rgba[p4 + 1]!, frame.rgba[p4 + 2]!, frame.rgba[p4 + 3]!];
      if (!sameRgba(actual, pin.expected)) {
        pinFailures.push({
          ruleId: rule.id,
          frame: pin.frame,
          x: pin.x,
          y: pin.y,
          expected: rgbaToHex(pin.expected),
          actual: rgbaToHex(actual),
        });
      }
    }
  }
  if (pinFailures.length > 0) {
    const pf = pinFailures[0]!;
    errors.push({
      severity: "error",
      code: "E_REDLINE_REGRESSION",
      path: `redlines.corrections[${pf.ruleId}].goldenPins`,
      message: `過去の承認済み赤入れピン ${pinFailures.length} 件が再現されませんでした（最初: rule="${pf.ruleId}" frame=${pf.frame} (${pf.x},${pf.y}) 期待=${pf.expected} 実際=${pf.actual}）。`,
      hint: "新規則・パラメータ変更が既存赤入れを壊していないか確認してください。",
    });
  }

  // 未使用規則警告
  const unusedRuleIds: string[] = [];
  for (const rule of cfg.corrections) {
    if ((ruleHits[rule.id] ?? 0) === 0) {
      unusedRuleIds.push(rule.id);
      warnings.push({
        severity: "warning",
        code: "W_REDLINE_UNUSED",
        path: `redlines.corrections[${rule.id}]`,
        message: `赤入れ規則 "${rule.id}" はどの画素にも一致しませんでした。`,
        hint: "不要なら削除するか、match 条件（part / material / normalDir 等）を確認してください。",
      });
    }
  }

  return {
    frames: outFrames,
    report: {
      appliedPixels,
      ruleHits,
      unusedRuleIds,
      conflicts,
      pinFailures,
      errors,
      warnings,
    },
  };
}
