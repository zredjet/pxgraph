// E4: 時間再構成・特別作画つき「ハーモニー静止融解」決め絵ソルバ。
// 平坦化フレームから切り抜かず、合成前レイヤー（composite.layers 解決済みバッファ）を論理部位名で照合・
// ロック整列・特別作画差し替え・真の composite.layers 合成・下流 DAG リプレイまで一貫実行する。

import {
  selectHarmonyTierFromMetrics,
  type CompiledHarmonyExposure,
  type CompiledHarmonyLock,
  type CompiledHarmonyPreset,
  type HarmonyReadabilityMetrics,
  type HarmonyTier,
} from "../graph/harmony-types";
import type { CompiledGraph, CompiledNode, EvalContext } from "../graph/types";
import { compositeResolvedLayers } from "../nodes/composite/layers";
import type { ResolvedLayerEntry } from "../nodes/define";
import { rotatePixelBuffer } from "../nodes/xform/rotsprite";
import { resolveActionRigLayers } from "./actionRigExec";
import { PixelBuffer } from "./buffer";
import { renderGraph, type RenderResult } from "./engine";
import { findActivePose } from "./eval-nodes";

export interface RecomposeHeroResult {
  readonly presetId: string;
  readonly anchorFrame: number;
  readonly rawAnchor: PixelBuffer;
  readonly recomposed: PixelBuffer;
  readonly specialRedrawn: PixelBuffer;
  readonly sourceOffsetMap: Int8Array;
  readonly heroMask: Uint8Array;
  readonly chosenOffsets: Readonly<Record<string, number>>;
  readonly metrics: HarmonyReadabilityMetrics;
  readonly tier: HarmonyTier;
  readonly strokeAngleDeg: number;
  readonly hitCenter: readonly [number, number];
  readonly hasLayeredParts: boolean;
}

/** `anchor: "impact" | number` を厳格優先順で解決する。 */
export function resolveHarmonyAnchorFrame(graph: CompiledGraph, preset: CompiledHarmonyPreset): number {
  const frames = Math.max(1, graph.canvas.frames);
  if (typeof preset.anchor === "number") {
    return Math.max(0, Math.min(frames - 1, preset.anchor));
  }
  if (graph.activeClip) {
    const clip = graph.clips.get(graph.activeClip);
    if (clip?.poses) {
      const impactPose = clip.poses.find((p) => p.impact !== "none");
      if (impactPose) return Math.max(0, Math.min(frames - 1, impactPose.startFrame));
      const named = clip.poses.find((p) => p.id === "impact");
      if (named) return Math.max(0, Math.min(frames - 1, named.startFrame));
    }
  }
  const ev = graph.events.find((e) => e.name === "impact");
  if (ev) return Math.max(0, Math.min(frames - 1, ev.frame));
  return Math.floor((frames - 1) / 2);
}

/** inputs と layers の双方を辿り、プリセットの部位と最も一致する有効な composite.layers を選出する。 */
function findPrimaryCompositeNode(graph: CompiledGraph, preset: CompiledHarmonyPreset): CompiledNode | undefined {
  const outId = graph.outputs[0];
  if (!outId) return undefined;
  const targetParts = new Set<string>();
  for (const ex of preset.exposures) targetParts.add(ex.part);
  for (const lk of preset.locks) targetParts.add(lk.part);
  for (const sp of preset.specialDrawings.keys()) targetParts.add(sp);
  for (const cp of preset.criticalParts ?? []) targetParts.add(cp);

  const visited = new Set<string>();
  const queue: Array<{ id: string; depth: number }> = [{ id: outId, depth: 0 }];
  let bestNode: CompiledNode | undefined;
  let bestMatch = -1;
  let bestDepth = Infinity;

  while (queue.length > 0) {
    const { id, depth } = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const n = graph.nodes.get(id);
    if (!n) continue;
    if (!n.disabled && n.type === "composite.layers" && n.layers && n.layers.length > 0) {
      let match = 0;
      if (targetParts.size > 0) {
        for (const l of n.layers) {
          const pName = l.part ?? l.in;
          if (targetParts.has(pName)) match++;
        }
      }
      if (match > bestMatch || (match === bestMatch && depth < bestDepth)) {
        bestMatch = match;
        bestDepth = depth;
        bestNode = n;
      }
    }
    for (const src of n.inputs.values()) queue.push({ id: src, depth: depth + 1 });
    if (n.layers) {
      for (const l of n.layers) queue.push({ id: l.in, depth: depth + 1 });
    }
  }
  return bestNode;
}

interface BufferBbox {
  minX: number; minY: number; maxX: number; maxY: number; count: number; cx: number; cy: number;
}

function computeBufferBbox(buf: PixelBuffer): BufferBbox {
  let minX = buf.width, minY = buf.height, maxX = -1, maxY = -1, sumX = 0, sumY = 0, count = 0;
  for (let y = 0; y < buf.height; y++) {
    for (let x = 0; x < buf.width; x++) {
      if (buf.rgba[(y * buf.width + x) * 4 + 3]! === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      sumX += x; sumY += y; count++;
    }
  }
  return { minX, minY, maxX, maxY, count, cx: count > 0 ? sumX / count : buf.width * 0.5, cy: count > 0 ? sumY / count : buf.height * 0.5 };
}

/** 論理部位名＋出現回数インデックスでフレーム間レイヤーを安定照合するためのマップを構築する。 */
function indexFrameLayersByLogicalKey(layers: readonly ResolvedLayerEntry[]) {
  const counts = new Map<string, number>();
  const keys: string[] = [];
  const byKey = new Map<string, ResolvedLayerEntry>();
  const byPartFirst = new Map<string, ResolvedLayerEntry>();
  for (const layer of layers) {
    const pName = layer.part ?? layer.sourceId;
    const occ = counts.get(pName) ?? 0;
    counts.set(pName, occ + 1);
    const key = `${pName}#${occ}`;
    keys.push(key);
    byKey.set(key, layer);
    if (!byPartFirst.has(pName)) byPartFirst.set(pName, layer);
  }
  return { keys, byKey, byPartFirst };
}

function evalLockAnchorPoint(
  lk: CompiledHarmonyLock,
  graph: CompiledGraph,
  evalCtx: EvalContext,
  frameByPart: ReadonlyMap<string, ResolvedLayerEntry>,
  selfLayer: ResolvedLayerEntry,
  selfBb: BufferBbox,
): readonly [number, number] {
  if (lk.kind === "socket") {
    const sock = graph.sockets.find((s) => s.name === lk.name);
    if (sock) return sock.pos(evalCtx);
    const bx = evalCtx.vars.get(`rig_${lk.name}_x`), by = evalCtx.vars.get(`rig_${lk.name}_y`);
    if (bx !== undefined && by !== undefined) return [bx, by];
  } else if (lk.kind === "contact") {
    const contact = graph.contacts?.get(lk.name);
    if (contact) {
      const sock = contact.anchors.targetSocket ? graph.sockets.find((s) => s.name === contact.anchors.targetSocket) : undefined;
      if (sock) return sock.pos(evalCtx);
      if (contact.anchors.targetBone) {
        return [evalCtx.vars.get(`rig_${contact.anchors.targetBone}_x`) ?? 0, evalCtx.vars.get(`rig_${contact.anchors.targetBone}_y`) ?? 0];
      }
      return contact.anchors.primary;
    }
  } else if (lk.kind === "partBbox") {
    const refLayer = frameByPart.get(lk.name);
    const refBb = refLayer ? computeBufferBbox(refLayer.buffer) : undefined;
    if (refLayer && refBb && refBb.count > 0) return [refBb.cx + refLayer.offset[0], refBb.cy + refLayer.offset[1]];
  }
  return [selfBb.cx + selfLayer.offset[0], selfBb.cy + selfLayer.offset[1]];
}

function isPositiveLayerMode(mode: ResolvedLayerEntry["mode"]): boolean {
  return mode !== "subtract" && mode !== "mask" && mode !== "heightAdd";
}

function isIntentionalBackLayer(partName: string): boolean {
  return /(?:^|_)(?:cape|cloak|mantle|wing|wings|tail|back|shadow|bg|aura)(?:$|_)/i.test(partName);
}

/** 合成前レイヤー列から各部位の最適時刻を選び、ロック整列・特別作画・下流 DAG リプレイまで一貫適用する。 */
export function recomposeGraphHeroFrame(
  graph: CompiledGraph,
  preset: CompiledHarmonyPreset,
): RecomposeHeroResult {
  const renderRes: RenderResult = renderGraph(graph, undefined, {
    captureAllNodeFrames: true,
    skipPoseImpact: true,
    forceRecordSurface: true,
  });
  const frames = renderRes.frames;
  const frameCount = frames.length;
  const anchorFrame = resolveHarmonyAnchorFrame(graph, preset);
  const rawAnchor = frames[anchorFrame]!.clone();
  const w = rawAnchor.width;
  const h = rawAnchor.height;
  const total = w * h;
  const sourceOffsetMap = new Int8Array(total);
  const heroMask = new Uint8Array(total);
  const chosenOffsets: Record<string, number> = {};

  const compNode = findPrimaryCompositeNode(graph, preset);
  const allNodeFrames = renderRes.capturedNodeFrames;
  const evalCtxs = renderRes.capturedEvalCtxs;

  // レイヤー構造のない単一ノードグラフは安全に単フレーム扱いへフォールバック
  if (!compNode || !allNodeFrames || !evalCtxs) {
    const bb = computeBufferBbox(rawAnchor);
    for (let i = 0; i < total; i++) {
      if (rawAnchor.rgba[i * 4 + 3]! > 0) heroMask[i] = 1;
    }
    let edgeTouch = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (rawAnchor.rgba[(y * w + x) * 4 + 3]! > 0 && (x === 0 || y === 0 || x === w - 1 || y === h - 1)) edgeTouch++;
      }
    }
    const edgeClipRatio = bb.count > 0 ? Math.min(1, (edgeTouch * 1.5) / bb.count) : 1;
    const metrics: HarmonyReadabilityMetrics = {
      heroAreaPx: bb.count,
      preclipAreaPx: Math.max(1, bb.count),
      heroVisibility: bb.count > 0 ? Math.max(0, 1 - edgeClipRatio * 0.25) : 0,
      criticalPartVisibility: bb.count > 0 ? 1 : 0,
      edgeClipRatio: Math.round(edgeClipRatio * 1000) / 1000,
      overlapRatio: 0,
      contactDriftPx: 0,
    };
    const angle = preset.strokeAngleDeg === "auto" ? -35 : preset.strokeAngleDeg;
    return {
      presetId: preset.id,
      anchorFrame,
      rawAnchor,
      recomposed: rawAnchor.clone(),
      specialRedrawn: rawAnchor.clone(),
      sourceOffsetMap,
      heroMask,
      chosenOffsets,
      metrics,
      tier: selectHarmonyTierFromMetrics(metrics, preset.thresholds),
      strokeAngleDeg: angle,
      hitCenter: [Math.round(bb.cx), Math.round(bb.cy)],
      hasLayeredParts: false,
    };
  }

  // 全フレーム分の合成前レイヤー一覧を解決し論理部位キーで索引化
  const layersByFrame = Array.from({ length: frameCount }, (_, f) =>
    resolveActionRigLayers(
      compNode,
      graph,
      findActivePose(graph, f),
      evalCtxs[f]!,
      f,
      allNodeFrames,
      evalCtxs,
    ),
  );
  const indexedByFrame = layersByFrame.map((ls) => indexFrameLayersByLogicalKey(ls));
  const anchorIndexed = indexedByFrame[anchorFrame]!;
  const anchorLayers = layersByFrame[anchorFrame]!;

  const exposureByPart = new Map<string, CompiledHarmonyExposure>();
  for (const ex of preset.exposures) exposureByPart.set(ex.part, ex);

  const locksByPart = new Map<string, CompiledHarmonyLock[]>();
  for (const lk of preset.locks) {
    const arr = locksByPart.get(lk.part) ?? [];
    arr.push(lk);
    locksByPart.set(lk.part, arr);
  }

  let maxContactDrift = 0;

  // 1. 各レイヤーごとに論理部位キーで候補時刻を評価し最適フレーム＆ロック整列オフセットを確定
  const chosenLayerPerIdx = anchorLayers.map((aLayer, li) => {
    const pName = aLayer.part ?? aLayer.sourceId;
    const logicalKey = anchorIndexed.keys[li]!;
    const ex = exposureByPart.get(pName);
    const aBb = computeBufferBbox(aLayer.buffer);
    const partLocks = locksByPart.get(pName);

    let bestFrame = anchorFrame;
    let bestLayer: ResolvedLayerEntry = aLayer;
    let bestShiftX = aLayer.offset[0];
    let bestShiftY = aLayer.offset[1];
    let bestPartDrift = 0;

    if (ex) {
      const candidates: number[] = [];
      if (ex.offset !== undefined) {
        candidates.push(ex.offset);
      } else if (ex.range) {
        for (let off = ex.range[0]; off <= ex.range[1]; off++) candidates.push(off);
      } else {
        candidates.push(0);
      }

      let bestScore = -Infinity;
      for (const off of candidates) {
        const cf = Math.max(0, Math.min(frameCount - 1, anchorFrame + off));
        const cfIdx = indexedByFrame[cf]!;
        const candLayer = cfIdx.byKey.get(logicalKey) ?? cfIdx.byPartFirst.get(pName);
        if (!candLayer || !candLayer.visible) continue;
        const cBb = computeBufferBbox(candLayer.buffer);
        if (cBb.count === 0) continue;

        let shiftX = candLayer.offset[0];
        let shiftY = candLayer.offset[1];
        let candDrift = 0;
        let lockFailed = false;

        if (partLocks && partLocks.length > 0 && aBb.count > 0) {
          const anchorPts: Array<readonly [number, number]> = [];
          const candPts: Array<readonly [number, number]> = [];
          for (const lk of partLocks) {
            const aPt = evalLockAnchorPoint(lk, graph, evalCtxs[anchorFrame]!, anchorIndexed.byPartFirst, aLayer, aBb);
            let cPt = evalLockAnchorPoint(lk, graph, evalCtxs[cf]!, cfIdx.byPartFirst, candLayer, cBb);
            // 静的ソケット/接点の場合は候補部位重心の移動量を参照して離脱を防止
            if (Math.hypot(aPt[0] - cPt[0], aPt[1] - cPt[1]) < 1e-4 && cf !== anchorFrame) {
              anchorPts.push([aBb.cx + aLayer.offset[0], aBb.cy + aLayer.offset[1]]);
              candPts.push([cBb.cx + candLayer.offset[0], cBb.cy + candLayer.offset[1]]);
            } else {
              anchorPts.push(aPt);
              candPts.push(cPt);
            }
          }
          let sumDx = 0;
          let sumDy = 0;
          for (let k = 0; k < partLocks.length; k++) {
            sumDx += anchorPts[k]![0] - candPts[k]![0];
            sumDy += anchorPts[k]![1] - candPts[k]![1];
          }
          const dx = Math.round(sumDx / partLocks.length);
          const dy = Math.round(sumDy / partLocks.length);

          for (let k = 0; k < partLocks.length; k++) {
            const lk = partLocks[k]!;
            const rawJump = Math.hypot(anchorPts[k]![0] - candPts[k]![0], anchorPts[k]![1] - candPts[k]![1]);
            const residual = Math.hypot(candPts[k]![0] + dx - anchorPts[k]![0], candPts[k]![1] + dy - anchorPts[k]![1]);
            if (rawJump > lk.maxDriftPx + 6 || residual > lk.maxDriftPx + 1e-6) {
              lockFailed = true;
              break;
            }
            if (residual > candDrift) candDrift = residual;
          }
          if (lockFailed) continue;
          shiftX += dx;
          shiftY += dy;
        }

        const score = cBb.count * ex.priority - candDrift * 25 + (off !== 0 ? 0.5 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestFrame = cf;
          bestLayer = candLayer;
          bestShiftX = shiftX;
          bestShiftY = shiftY;
          bestPartDrift = Math.round(candDrift * 100) / 100;
        }
      }
    }

    if (bestPartDrift > maxContactDrift) maxContactDrift = bestPartDrift;
    chosenOffsets[pName] = bestFrame - anchorFrame;
    return {
      partName: pName,
      partId: aLayer.partId ?? (graph.partIdTable?.get(pName) ?? li + 1),
      frameOffset: bestFrame - anchorFrame,
      layer: bestLayer,
      shiftX: bestShiftX,
      shiftY: bestShiftY,
    };
  });

  // 2. composite.layers の真の合成意味論（回転・ブレンド・mask・subtract・behind・clip 等）で再構成
  const compSnapResolver = compNode.params.get("snapToPalette");
  const compSnap = compSnapResolver ? Boolean(compSnapResolver(evalCtxs[anchorFrame]!)) : false;

  const recomposedEntries: ResolvedLayerEntry[] = chosenLayerPerIdx.map((it) => ({
    ...it.layer,
    part: it.partName,
    partId: it.partId,
    offset: [it.shiftX, it.shiftY] as const,
  }));
  const recomposedRaw = compositeResolvedLayers(w, h, recomposedEntries, graph.palette, compSnap, true);

  // 3. 特別作画（specialDrawings）差し替え版を構築（drawing.pivotDelta 適用・真の遮蔽/クリップ計測）
  let hasSpecialSwap = false;
  const specialEntries: ResolvedLayerEntry[] = chosenLayerPerIdx.map((it) => {
    const sd = preset.specialDrawings.get(it.partName);
    let bufToDraw = it.layer.buffer;
    let sx = it.shiftX;
    let sy = it.shiftY;
    if (sd) {
      const sdFrames = allNodeFrames.get(sd.nodeId);
      const sdFrameIdx = Math.max(0, Math.min(frameCount - 1, anchorFrame + it.frameOffset));
      if (sdFrames && sdFrames[sdFrameIdx]) {
        bufToDraw = sdFrames[sdFrameIdx]!;
        hasSpecialSwap = true;
        if (sd.kind === "drawing" && sd.pivotDelta) {
          sx += sd.pivotDelta[0];
          sy += sd.pivotDelta[1];
        }
      }
    }
    return {
      ...it.layer,
      part: it.partName,
      partId: it.partId,
      buffer: bufToDraw,
      offset: [sx, sy] as const,
    };
  });

  let occludedPx = 0;
  const topLayerAtPx = new Int16Array(total).fill(-1);
  const specialRaw = compositeResolvedLayers(w, h, specialEntries, graph.palette, compSnap, true, {
    onWrite(layerIdx, dIdx, prevAlpha) {
      const it = chosenLayerPerIdx[layerIdx]!;
      const prevLi = topLayerAtPx[dIdx]!;
      if (prevAlpha > 0 && prevLi >= 0 && prevLi !== layerIdx && isPositiveLayerMode(specialEntries[layerIdx]!.mode)) {
        const prevName = specialEntries[prevLi]!.part ?? specialEntries[prevLi]!.sourceId;
        if (!isIntentionalBackLayer(prevName)) occludedPx++;
      }
      topLayerAtPx[dIdx] = layerIdx;
      sourceOffsetMap[dIdx] = Math.max(-127, Math.min(127, it.frameOffset));
      heroMask[dIdx] = 1;
    },
    onClear(dIdx) {
      topLayerAtPx[dIdx] = -1;
      sourceOffsetMap[dIdx] = 0;
      heroMask[dIdx] = 0;
    },
  });

  // 4. 下流 DAG リプレイ（composite.layers 以降の shade / outline / xform / surface / redlines / look を忠実再現）
  const needsDownstreamReplay =
    compNode.id !== graph.outputs[0] ||
    Boolean(graph.surface?.enabled) ||
    Boolean(graph.redlines && graph.redlines.corrections.length > 0) ||
    Boolean(graph.look && graph.look !== "none");

  const replayWithComposite = (compBuf: PixelBuffer): PixelBuffer => {
    if (!needsDownstreamReplay) return compBuf;
    const rawCompFrames = allNodeFrames.get(compNode.id);
    if (!rawCompFrames) return compBuf;
    const replaced = rawCompFrames.map((fr, idx) => (idx === anchorFrame ? compBuf : fr));
    const replayed = renderGraph(graph, undefined, {
      overrideNodeFrames: new Map([[compNode.id, replaced]]),
      skipPoseImpact: true,
    });
    return replayed.frames[anchorFrame]!.clone();
  };

  const recomposed = replayWithComposite(recomposedRaw);
  const specialRedrawn = hasSpecialSwap ? replayWithComposite(specialRaw) : recomposed.clone();

  // 下流 outline 等で追加された画素も heroMask へ同期
  for (let i = 0; i < total; i++) {
    if (specialRedrawn.rgba[i * 4 + 3]! > 0) heroMask[i] = 1;
  }

  // 5. 真の preclip・画面端クリップ・層間遮蔽・重要部位露出メトリクスを計測
  let offCanvasPx = 0;
  let layerOpaqueSum = 0;
  const partPreclipCount = new Map<string, number>();
  for (const entry of specialEntries) {
    if (!entry.visible || !isPositiveLayerMode(entry.mode)) continue;
    const ang = entry.angle ?? 0;
    const src =
      Math.abs(ang) >= 0.5
        ? rotatePixelBuffer(entry.buffer, ang, entry.pivot?.[0] ?? -1, entry.pivot?.[1] ?? -1)
        : entry.buffer;
    const dx = Math.round(entry.offset[0]);
    const dy = Math.round(entry.offset[1]);
    let partPx = 0;
    for (let y = 0; y < src.height; y++) {
      const ty = y + dy;
      for (let x = 0; x < src.width; x++) {
        if (src.rgba[(y * src.width + x) * 4 + 3]! === 0) continue;
        partPx++;
        const tx = x + dx;
        if (tx < 0 || tx >= w || ty < 0 || ty >= h) offCanvasPx++;
      }
    }
    layerOpaqueSum += partPx;
    const pName = entry.part ?? entry.sourceId;
    partPreclipCount.set(pName, (partPreclipCount.get(pName) ?? 0) + partPx);
  }

  const finalBb = computeBufferBbox(specialRedrawn);
  let edgeTouchPx = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (specialRedrawn.rgba[(y * w + x) * 4 + 3]! === 0) continue;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edgeTouchPx++;
    }
  }
  const preclipAreaPx = Math.max(1, finalBb.count + offCanvasPx);
  const edgeClipRatio = finalBb.count > 0 || offCanvasPx > 0
    ? Math.min(1, (offCanvasPx + edgeTouchPx * 1.5) / preclipAreaPx)
    : 1;
  const overlapRatio = finalBb.count > 0 ? Math.min(1, occludedPx / finalBb.count) : 0;

  let criticalPartVisibility = finalBb.count > 0 ? 1 : 0;
  const critParts = preset.criticalParts && preset.criticalParts.length > 0 ? preset.criticalParts : [];
  if (critParts.length > 0) {
    const visByName = new Map<string, number>();
    const partSrcBuf = specialRedrawn.partId && specialRedrawn.partNames ? specialRedrawn : specialRaw;
    if (partSrcBuf.partId && partSrcBuf.partNames) {
      for (let i = 0; i < total; i++) {
        if (partSrcBuf.rgba[i * 4 + 3]! === 0) continue;
        const nm = partSrcBuf.partNames.get(partSrcBuf.partId[i]!);
        if (nm) visByName.set(nm, (visByName.get(nm) ?? 0) + 1);
      }
    }
    let minCrit = 1;
    for (const cp of critParts) {
      const pre = partPreclipCount.get(cp) ?? 0;
      const vis = visByName.get(cp) ?? 0;
      const ratio = pre > 0 ? Math.min(1, vis / pre) : 0;
      if (ratio < minCrit) minCrit = ratio;
    }
    criticalPartVisibility = Math.round(minCrit * 1000) / 1000;
  }

  const heroVisibility =
    finalBb.count > 0
      ? Math.max(0, Math.min(1, (finalBb.count / preclipAreaPx) * (1 - edgeClipRatio * 0.25)))
      : 0;

  const metrics: HarmonyReadabilityMetrics = {
    heroAreaPx: finalBb.count,
    preclipAreaPx,
    heroVisibility: Math.round(heroVisibility * 1000) / 1000,
    criticalPartVisibility,
    edgeClipRatio: Math.round(edgeClipRatio * 1000) / 1000,
    overlapRatio: Math.round(overlapRatio * 1000) / 1000,
    contactDriftPx: maxContactDrift,
  };
  const tier = selectHarmonyTierFromMetrics(metrics, preset.thresholds);

  // 特別作画差し替え後の武器/刃バッファから統一ハッチング角度を決定論算出
  let strokeAngleDeg = preset.strokeAngleDeg === "auto" ? -35 : preset.strokeAngleDeg;
  if (preset.strokeAngleDeg === "auto") {
    const weaponEntry = specialEntries.find((e) => /blade|sword|weapon|slash|spear/i.test(e.part ?? e.sourceId));
    if (weaponEntry) {
      const wb = computeBufferBbox(weaponEntry.buffer);
      if (wb.count > 0) {
        const dx = wb.maxX - wb.minX + 1;
        const dy = wb.maxY - wb.minY + 1;
        strokeAngleDeg = Math.round((-Math.atan2(dy, dx) * 180) / Math.PI);
      }
    }
  }

  return {
    presetId: preset.id,
    anchorFrame,
    rawAnchor,
    recomposed,
    specialRedrawn,
    sourceOffsetMap,
    heroMask,
    chosenOffsets,
    metrics,
    tier,
    strokeAngleDeg,
    hitCenter: [Math.round(finalBb.cx), Math.round(finalBb.cy)],
    hasLayeredParts: true,
  };
}
