// R3: 全クリップ中断遷移監査・統合スメア自動生成・ランタイム遷移マニフェスト構築。
// マルチクリップをソースから同一オプションで再コンパイルし、シルエット IoU・重心ジャンプ・体積差・
// ソケット移動からワースト遷移を定量スコア化し、ハブ提案とランタイムアトラスを生成する。

import { compileGraphText } from "../graph/compile";
import type { CompiledTransitionRule } from "../graph/surface-types";
import type { CompileOptions, Issue, Rgba } from "../graph/types";
import { PixelBuffer } from "./buffer";
import { renderGraph, type EvaluatedSocket } from "./engine";

export interface TransitionPairAudit {
  fromClip: string;
  fromFrame: number;
  toClip: string;
  toFrame: number;
  rawCost: number;
  mitigatedCost: number;
  silhouetteJump: number;
  comJump: number;
  volumeSwing: number;
  socketJump: number;
  via: string;
  bridgeFrames: number;
  logic: "immediate" | "wait";
  covered: boolean;
  /** 視覚監査用：遷移前フレーム */
  fromBuffer: PixelBuffer;
  /** 視覚監査用：中継ハブまたはスメアフレーム（direct 時は null） */
  bridgeBuffer: PixelBuffer | null;
  /** 視覚監査用：遷移先 0f フレーム */
  toBuffer: PixelBuffer;
}

export interface TransitionHubRecommendation {
  suggestedName: string;
  targetClip: string;
  pairCount: number;
  avgRawCost: number;
  sampleFrom: string;
}

export interface TransitionManifestHub {
  name: string;
  atlasFrame: number;
  source: "clip" | "node" | "smear";
  clip?: string;
  frame?: number;
  node?: string;
}

export interface TransitionManifestRule {
  fromClip: string;
  fromFrameStart?: number;
  fromFrameEnd?: number;
  toClip: string;
  via: string;
  atlasFrame: number | null;
  frames: number;
  logic: "immediate" | "wait";
  preserve: readonly string[];
  carry: Readonly<Record<string, "matchVelocity" | "continue">>;
}

export interface TransitionManifest {
  version: 1;
  canvas: { width: number; height: number };
  clips: Readonly<
    Record<string, { frames: number; fps: number; loop: boolean; frameDurations?: readonly number[] }>
  >;
  hubs: readonly TransitionManifestHub[];
  rules: readonly TransitionManifestRule[];
}

export interface TransitionAnalysisResult {
  clipNames: readonly string[];
  totalPairs: number;
  coveredPairs: number;
  uncoveredHighCostCount: number;
  maxRawCost: number;
  maxMitigatedCost: number;
  worstPairs: readonly TransitionPairAudit[];
  recommendedHubs: readonly TransitionHubRecommendation[];
  manifest: TransitionManifest;
  /** ハブ＋自動生成スメアの全フレーム（transitions.sheet.png 用） */
  atlasFrames: readonly PixelBuffer[];
  issues: readonly Issue[];
}

interface FrameMetrics {
  buf: PixelBuffer;
  mask: Uint8Array;
  area: number;
  cx: number;
  cy: number;
  sockets: Readonly<Record<string, EvaluatedSocket>>;
}

function extractMetrics(buf: PixelBuffer, sockets?: Readonly<Record<string, EvaluatedSocket>>): FrameMetrics {
  const total = buf.width * buf.height;
  const mask = new Uint8Array(total);
  let area = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < buf.height; y++) {
    for (let x = 0; x < buf.width; x++) {
      const i = y * buf.width + x;
      if (buf.rgba[i * 4 + 3]! > 0) {
        mask[i] = 1;
        area++;
        sx += x;
        sy += y;
      }
    }
  }
  return {
    buf,
    mask,
    area,
    cx: area > 0 ? sx / area : buf.width * 0.5,
    cy: area > 0 ? sy / area : buf.height * 0.5,
    sockets: sockets ?? {},
  };
}

function scoreFramePair(a: FrameMetrics, b: FrameMetrics): {
  cost: number;
  silhouetteJump: number;
  comJump: number;
  volumeSwing: number;
  socketJump: number;
} {
  const n = Math.min(a.mask.length, b.mask.length);
  let inter = 0;
  let union = 0;
  for (let i = 0; i < n; i++) {
    const am = a.mask[i]!;
    const bm = b.mask[i]!;
    if (am && bm) inter++;
    if (am || bm) union++;
  }
  const iou = union > 0 ? inter / union : 1;
  const silhouetteJump = Math.max(0, Math.min(1, 1 - iou));
  const diag = Math.max(1, Math.hypot(a.buf.width, a.buf.height));
  const comJump = Math.min(1, Math.hypot(b.cx - a.cx, b.cy - a.cy) / (diag * 0.35));
  const volumeSwing = Math.min(1, Math.abs(b.area - a.area) / Math.max(1, a.area, b.area));

  let sockSum = 0;
  let sockCnt = 0;
  for (const [k, sa] of Object.entries(a.sockets)) {
    const sb = b.sockets[k];
    if (!sb) continue;
    sockSum += Math.min(1, Math.hypot(sb.x - sa.x, sb.y - sa.y) / (diag * 0.4));
    sockCnt++;
  }
  const socketJump = sockCnt > 0 ? sockSum / sockCnt : 0;
  const cost = Math.round((silhouetteJump * 45 + comJump * 25 + volumeSwing * 15 + socketJump * 15) * 10) / 10;
  return {
    cost,
    silhouetteJump: Math.round(silhouetteJump * 1000) / 1000,
    comJump: Math.round(comJump * 1000) / 1000,
    volumeSwing: Math.round(volumeSwing * 1000) / 1000,
    socketJump: Math.round(socketJump * 1000) / 1000,
  };
}

/** 2 フレームの統合シルエット＋方向ストリークによる 1 コマ自動スメアフレームを生成する（半透明ゼロ）。 */
export function buildUnionSmearFrame(from: PixelBuffer, to: PixelBuffer): PixelBuffer {
  const w = Math.max(from.width, to.width);
  const h = Math.max(from.height, to.height);
  const out = new PixelBuffer(w, h);
  const mA = extractMetrics(from);
  const mB = extractMetrics(to);
  const dx = mB.cx - mA.cx;
  const dy = mB.cy - mA.cy;
  const steps = Math.max(2, Math.min(6, Math.round(Math.hypot(dx, dy) * 0.5)));

  // 1. 移動軌跡の残像ストリーク（奇数市松で半透明ゼロのスピードライン表現）
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const ox = Math.round(dx * t);
    const oy = Math.round(dy * t);
    for (let y = 0; y < from.height; y++) {
      for (let x = 0; x < from.width; x++) {
        const si = (y * from.width + x) * 4;
        if (from.rgba[si + 3]! === 0) continue;
        if (((x + y + s) & 1) !== 0) continue;
        const tx = x + ox;
        const ty = y + oy;
        if (tx < 0 || tx >= w || ty < 0 || ty >= h) continue;
        const di = (ty * w + tx) * 4;
        const c: Rgba = [from.rgba[si]!, from.rgba[si + 1]!, from.rgba[si + 2]!, 255];
        out.rgba[di] = Math.min(255, Math.round(c[0] * 0.7 + 72));
        out.rgba[di + 1] = Math.min(255, Math.round(c[1] * 0.7 + 72));
        out.rgba[di + 2] = Math.min(255, Math.round(c[2] * 0.7 + 78));
        out.rgba[di + 3] = 255;
      }
    }
  }

  // 2. 遷移先シルエットを前面に確定合成
  for (let y = 0; y < to.height; y++) {
    for (let x = 0; x < to.width; x++) {
      const si = (y * to.width + x) * 4;
      if (to.rgba[si + 3]! === 0) continue;
      const di = (y * w + x) * 4;
      out.rgba[di] = to.rgba[si]!;
      out.rgba[di + 1] = to.rgba[si + 1]!;
      out.rgba[di + 2] = to.rgba[si + 2]!;
      out.rgba[di + 3] = 255;
    }
  }
  return out;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function mergeHubParamOverrides(
  base: ReadonlyMap<string, string> | undefined,
  hubParams: ReadonlyMap<string, import("../graph/types").JsonValue> | undefined,
): Map<string, string> | undefined {
  if (!hubParams || hubParams.size === 0) return base ? new Map(base) : undefined;
  const out = new Map<string, string>(base ?? []);
  for (const [k, v] of hubParams) {
    out.set(k, typeof v === "string" ? v : JSON.stringify(v));
  }
  return out;
}

function matchTransitionRule(
  rules: readonly CompiledTransitionRule[],
  fromClip: string,
  fromFrame: number,
  toClip: string,
): CompiledTransitionRule | undefined {
  for (const r of rules) {
    if (r.fromClip !== "*" && r.fromClip !== fromClip) continue;
    if (r.toClip !== "*" && r.toClip !== toClip) continue;
    if (r.fromFrameStart !== undefined && fromFrame < r.fromFrameStart) continue;
    if (r.fromFrameEnd !== undefined && fromFrame > r.fromFrameEnd) continue;
    return r;
  }
  return undefined;
}

/**
 * グラフの全クリップを評価し、全中断遷移ペアのジャンプコスト監査・推奨ハブ提案・
 * ランタイム遷移マニフェスト＋アトラスフレーム列を生成する。
 */
export function analyzeGraphTransitions(
  graphText: string,
  compileOpts: CompileOptions = {},
  opts: { topN?: number; highCostThreshold?: number } = {},
): TransitionAnalysisResult {
  const topN = Math.max(1, Math.min(64, opts.topN ?? 12));
  const highCostThreshold = opts.highCostThreshold ?? 45;
  const baseCompiled = compileGraphText(graphText, compileOpts);
  if (!baseCompiled.graph) {
    return {
      clipNames: [],
      totalPairs: 0,
      coveredPairs: 0,
      uncoveredHighCostCount: 0,
      maxRawCost: 0,
      maxMitigatedCost: 0,
      worstPairs: [],
      recommendedHubs: [],
      manifest: { version: 1, canvas: { width: 1, height: 1 }, clips: {}, hubs: [], rules: [] },
      atlasFrames: [],
      issues: baseCompiled.issues,
    };
  }

  const baseGraph = baseCompiled.graph;
  const clipNames = [...baseGraph.clips.keys()];
  const clipMeta: Record<string, { frames: number; fps: number; loop: boolean; frameDurations?: readonly number[] }> = {};
  const clipMetrics = new Map<string, FrameMetrics[]>();
  const issues: Issue[] = [...baseCompiled.issues];

  // 1. 全クリップを同一オプション（variant / direction / style / look / overrides）で再コンパイル＆レンダリング
  for (const cName of clipNames) {
    const cc = compileGraphText(graphText, { ...compileOpts, clip: cName });
    if (!cc.graph) {
      issues.push(...cc.issues);
      continue;
    }
    const rr = renderGraph(cc.graph);
    clipMeta[cName] = {
      frames: cc.graph.canvas.frames,
      fps: cc.graph.canvas.fps,
      loop: cc.graph.canvas.loop,
      ...(cc.graph.canvas.frameDurations ? { frameDurations: cc.graph.canvas.frameDurations } : {}),
    };
    const list: FrameMetrics[] = [];
    for (let f = 0; f < rr.frames.length; f++) {
      list.push(extractMetrics(rr.frames[f]!, rr.socketsData?.frames[f]?.sockets));
    }
    clipMetrics.set(cName, list);
  }

  // 2. 定義済みハブの評価＋アトラス登録（hub.params 反映・node ハブは clip 非依存で評価）
  const atlasFrames: PixelBuffer[] = [];
  const manifestHubs: TransitionManifestHub[] = [];
  const hubMetricsMap = new Map<string, { metrics: FrameMetrics; atlasFrame: number }>();

  if (baseGraph.transitions) {
    for (const [hName, hub] of baseGraph.transitions.hubs) {
      let metrics: FrameMetrics | undefined;
      if (hub.clip) {
        if (hub.params && hub.params.size > 0) {
          const ov = mergeHubParamOverrides(compileOpts.overrides, hub.params);
          const hc = compileGraphText(graphText, { ...compileOpts, clip: hub.clip, ...(ov ? { overrides: ov } : {}) });
          if (hc.graph) {
            const rr = renderGraph(hc.graph);
            const fIdx = Math.max(0, Math.min(rr.frames.length - 1, hub.frame ?? 0));
            if (rr.frames[fIdx]) metrics = extractMetrics(rr.frames[fIdx], rr.socketsData?.frames[fIdx]?.sockets);
          }
        } else {
          const list = clipMetrics.get(hub.clip);
          const fIdx = Math.max(0, Math.min((list?.length ?? 1) - 1, hub.frame ?? 0));
          metrics = list?.[fIdx];
        }
      } else if (hub.node) {
        // node ハブは compileOpts.clip のポーズ/impact 副作用を受けないよう clip を外して評価
        const { clip: _ignoredClip, ...noClipOpts } = compileOpts;
        const ov = mergeHubParamOverrides(compileOpts.overrides, hub.params);
        const hc = compileGraphText(graphText, { ...noClipOpts, ...(ov ? { overrides: ov } : {}) });
        const targetGraph = hc.graph ?? baseGraph;
        const rr = renderGraph(targetGraph, hub.node, { applyPostForTargetNode: true });
        if (rr.frames[0]) {
          metrics = extractMetrics(rr.frames[0], rr.socketsData?.frames[0]?.sockets);
        }
      }
      if (metrics) {
        const atlasFrame = atlasFrames.length;
        atlasFrames.push(metrics.buf);
        hubMetricsMap.set(hName, { metrics, atlasFrame });
        manifestHubs.push({
          name: hName,
          atlasFrame,
          source: hub.clip ? "clip" : "node",
          ...(hub.clip ? { clip: hub.clip, frame: hub.frame ?? 0 } : {}),
          ...(hub.node ? { node: hub.node } : {}),
        });
      }
    }
  }

  // 3. 全ペア（fromClip[f] -> toClip[0]）の遷移コスト監査＆smearOnly 実ペアアトラス同期生成
  const rules = baseGraph.transitions?.rules ?? [];
  const allAudits: TransitionPairAudit[] = [];
  const concreteSmearRules: TransitionManifestRule[] = [];
  let coveredPairs = 0;
  let uncoveredHighCostCount = 0;
  let maxRawCost = 0;
  let maxMitigatedCost = 0;

  for (const fromClip of clipNames) {
    const fromFrames = clipMetrics.get(fromClip);
    if (!fromFrames) continue;
    for (const toClip of clipNames) {
      if (fromClip === toClip) continue;
      const toFrames = clipMetrics.get(toClip);
      if (!toFrames || toFrames.length === 0) continue;
      const toM = toFrames[0]!;

      for (let f = 0; f < fromFrames.length; f++) {
        const fromM = fromFrames[f]!;
        const raw = scoreFramePair(fromM, toM);
        const rule = matchTransitionRule(rules, fromClip, f, toClip);

        let via = "direct";
        let bridgeFrames = 0;
        let logic: "immediate" | "wait" = "immediate";
        let bridgeBuf: PixelBuffer | null = null;
        let mitigatedCost = raw.cost;
        let covered = false;

        if (rule) {
          via = rule.via;
          bridgeFrames = rule.frames;
          logic = rule.logic;
          if (bridgeFrames > 0 && rule.via === "smearOnly") {
            bridgeBuf = buildUnionSmearFrame(fromM.buf, toM.buf);
            const bm = extractMetrics(bridgeBuf, toM.sockets);
            const c1 = scoreFramePair(fromM, bm).cost;
            const c2 = scoreFramePair(bm, toM).cost;
            mitigatedCost = Math.round(Math.min(raw.cost, Math.max(c1, c2) * 0.85) * 10) / 10;
            covered = true;

            // 監査とランタイムを 100% 一致させるため、当該実ペア専用スメアをアトラス＆マニフェストへ登録
            const atlasFrame = atlasFrames.length;
            atlasFrames.push(bridgeBuf);
            manifestHubs.push({ name: `smear_${fromClip}_${f}_to_${toClip}`, atlasFrame, source: "smear" });
            const carryObj: Record<string, "matchVelocity" | "continue"> = {};
            for (const [k, v] of rule.carry) carryObj[k] = v;
            concreteSmearRules.push({
              fromClip,
              fromFrameStart: f,
              fromFrameEnd: f,
              toClip,
              via: "smearOnly",
              atlasFrame,
              frames: rule.frames,
              logic: rule.logic,
              preserve: [...rule.preserve],
              carry: carryObj,
            });
          } else if (bridgeFrames > 0 && rule.via !== "direct" && hubMetricsMap.has(rule.via)) {
            const hm = hubMetricsMap.get(rule.via)!.metrics;
            bridgeBuf = hm.buf;
            const c1 = scoreFramePair(fromM, hm).cost;
            const c2 = scoreFramePair(hm, toM).cost;
            mitigatedCost = Math.round(Math.min(raw.cost, (c1 + c2) * 0.52) * 10) / 10;
            covered = true;
          }
        }

        if (covered) coveredPairs++;
        else if (raw.cost >= highCostThreshold) uncoveredHighCostCount++;
        if (raw.cost > maxRawCost) maxRawCost = raw.cost;
        if (mitigatedCost > maxMitigatedCost) maxMitigatedCost = mitigatedCost;

        allAudits.push({
          fromClip,
          fromFrame: f,
          toClip,
          toFrame: 0,
          rawCost: raw.cost,
          mitigatedCost,
          silhouetteJump: raw.silhouetteJump,
          comJump: raw.comJump,
          volumeSwing: raw.volumeSwing,
          socketJump: raw.socketJump,
          via,
          bridgeFrames,
          logic,
          covered,
          fromBuffer: fromM.buf,
          bridgeBuffer: bridgeBuf,
          toBuffer: toM.buf,
        });
      }
    }
  }

  // 4. ランタイムマニフェストルール組立（smearOnly 実ペア展開を優先配置しつつ元の宣言順を保持）
  const manifestRules: TransitionManifestRule[] = [];
  for (const r of rules) {
    if (r.via === "smearOnly") {
      if (r.frames > 0) {
        for (const cr of concreteSmearRules) {
          if (
            (r.fromClip === "*" || r.fromClip === cr.fromClip) &&
            (r.toClip === "*" || r.toClip === cr.toClip) &&
            (r.fromFrameStart === undefined || cr.fromFrameStart! >= r.fromFrameStart) &&
            (r.fromFrameEnd === undefined || cr.fromFrameEnd! <= r.fromFrameEnd)
          ) {
            if (!manifestRules.includes(cr)) manifestRules.push(cr);
          }
        }
      }
      continue;
    }
    const atlasFrame = r.via !== "direct" && r.frames > 0 ? hubMetricsMap.get(r.via)?.atlasFrame ?? null : null;
    const carryObj: Record<string, "matchVelocity" | "continue"> = {};
    for (const [k, v] of r.carry) carryObj[k] = v;
    manifestRules.push({
      fromClip: r.fromClip,
      ...(r.fromFrameStart !== undefined ? { fromFrameStart: r.fromFrameStart, fromFrameEnd: r.fromFrameEnd } : {}),
      toClip: r.toClip,
      via: r.via,
      atlasFrame,
      frames: r.frames,
      logic: r.logic,
      preserve: [...r.preserve],
      carry: carryObj,
    });
  }

  // ワースト N（未カバー高コスト優先、同点は rawCost 降順→ASCII 決定論タイブレーク）
  allAudits.sort(
    (a, b) =>
      b.mitigatedCost - a.mitigatedCost ||
      b.rawCost - a.rawCost ||
      cmpStr(a.fromClip, b.fromClip) ||
      a.fromFrame - b.fromFrame ||
      cmpStr(a.toClip, b.toClip),
  );
  const worstPairs = allAudits.slice(0, topN);

  // 5. 未カバー高コスト遷移をターゲットクリップ別に集計して推奨ハブを提案
  const recByTarget = new Map<string, { count: number; sum: number; sample: string }>();
  for (const p of allAudits) {
    if (p.covered || p.rawCost < highCostThreshold) continue;
    const cur = recByTarget.get(p.toClip);
    if (cur) {
      cur.count++;
      cur.sum += p.rawCost;
    } else {
      recByTarget.set(p.toClip, { count: 1, sum: p.rawCost, sample: `${p.fromClip}[${p.fromFrame}]` });
    }
  }
  const recommendedHubs: TransitionHubRecommendation[] = [...recByTarget.entries()]
    .map(([targetClip, info]) => ({
      suggestedName: `hub_to_${targetClip}`,
      targetClip,
      pairCount: info.count,
      avgRawCost: Math.round((info.sum / info.count) * 10) / 10,
      sampleFrom: info.sample,
    }))
    .sort((a, b) => b.pairCount - a.pairCount || b.avgRawCost - a.avgRawCost || cmpStr(a.targetClip, b.targetClip));

  return {
    clipNames,
    totalPairs: allAudits.length,
    coveredPairs,
    uncoveredHighCostCount,
    maxRawCost,
    maxMitigatedCost,
    worstPairs,
    recommendedHubs,
    manifest: {
      version: 1,
      canvas: { width: baseGraph.canvas.width, height: baseGraph.canvas.height },
      clips: clipMeta,
      hubs: manifestHubs,
      rules: manifestRules,
    },
    atlasFrames,
    issues,
  };
}
