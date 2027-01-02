// R3: アクション作画リグ実行ヘルパー（drawings 差し替え・cadence 異周期・contacts 接触置換・impact 演出・slot/hitbox 同期）。

import { colorLuma } from "../graph/color";
import type { ClipPoseImpactMode, CompiledClipPose, CompiledContactDef } from "../graph/surface-types";
import type { CompiledGraph, CompiledNode, EvalContext, Issue, Vec2 } from "../graph/types";
import type { ResolvedLayerEntry } from "../nodes/define";
import { PixelBuffer } from "./buffer";

function evalContactTargetAnchor(
  contact: CompiledContactDef,
  graph: CompiledGraph,
  evalCtx: EvalContext,
): Vec2 {
  if (contact.anchors.targetSocket) {
    const sock = graph.sockets.find((s) => s.name === contact.anchors.targetSocket);
    if (sock) return sock.pos(evalCtx);
  }
  if (contact.anchors.targetBone) {
    const bx = evalCtx.vars.get(`rig_${contact.anchors.targetBone}_x`) ?? 0;
    const by = evalCtx.vars.get(`rig_${contact.anchors.targetBone}_y`) ?? 0;
    return [bx, by];
  }
  return contact.anchors.primary;
}

function shiftBufferInt(src: PixelBuffer, dx: number, dy: number): PixelBuffer {
  const rx = Math.round(dx);
  const ry = Math.round(dy);
  if (rx === 0 && ry === 0) return src;
  const out = new PixelBuffer(src.width, src.height);
  if (src.hasSurfaceChannels()) {
    out.ensureSurfaceChannels();
    out.copyPartNamesFrom(src);
  }
  for (let y = 0; y < src.height; y++) {
    const ty = y + ry;
    if (ty < 0 || ty >= src.height) continue;
    for (let x = 0; x < src.width; x++) {
      const tx = x + rx;
      if (tx < 0 || tx >= src.width) continue;
      const si = y * src.width + x;
      if (src.rgba[si * 4 + 3]! === 0) continue;
      out.copyPixelFullFrom(src, si, ty * src.width + tx);
    }
  }
  return out;
}

function resolvePartInstId(graph: CompiledGraph, nodeId: string): string | undefined {
  for (const [instId, inst] of graph.partInstances) {
    if (inst.outNodeId === nodeId) return instId;
  }
  return undefined;
}

/**
 * composite.layers のフレーム別有効レイヤー一覧を解決する。
 * R3 の cadence / spacing / drawings / contacts（override & mask）を一括適用しつつ、非メンバーの layerTag を不変に保つ。
 */
export function resolveActionRigLayers(
  node: CompiledNode,
  graph: CompiledGraph,
  activePose: CompiledClipPose | undefined,
  evalCtx: EvalContext,
  frameIndex: number,
  allNodeFrames: ReadonlyMap<string, readonly PixelBuffer[]>,
  allEvalCtxs: readonly EvalContext[] | undefined,
  warnings?: Issue[],
): readonly ResolvedLayerEntry[] {
  if (!node.layers) return [];

  // 1. この composite に適用されるアクティブな contacts を解決
  const layerNames = node.layers.map((s) => s.part ?? s.in);
  const layerRawIns = node.layers.map((s) => s.in);
  const layerInstIds = node.layers.map((s) => resolvePartInstId(graph, s.in));
  const replacedIndices = new Set<number>();
  const contactInsertAt = new Map<number, Array<{ contact: CompiledContactDef; matchedIndices: number[]; anchorPartName: string }>>();

  if (activePose && activePose.contacts.length > 0 && graph.contacts) {
    for (const cid of activePose.contacts) {
      const contact = graph.contacts.get(cid);
      if (!contact) continue;
      if (contact.composite && contact.composite !== node.id) continue;

      const matchedIndices: number[] = [];
      let zAnchorIdx = -1;
      for (let i = 0; i < node.layers.length; i++) {
        const pName = layerNames[i]!;
        const rIn = layerRawIns[i]!;
        const instId = layerInstIds[i];
        const isMember =
          contact.members.includes(pName) ||
          contact.members.includes(rIn) ||
          (instId !== undefined && contact.members.includes(instId));
        if (isMember) {
          matchedIndices.push(i);
          if (
            contact.zAnchor &&
            (pName === contact.zAnchor || rIn === contact.zAnchor || (instId !== undefined && instId === contact.zAnchor))
          ) {
            zAnchorIdx = i;
          }
        }
      }
      if (matchedIndices.length === 0) continue;
      const insertIdx = zAnchorIdx >= 0 ? zAnchorIdx : matchedIndices[matchedIndices.length - 1]!;
      // replaceMode === "override" のときのみメンバー層を非表示化（"mask" は接触外領域を維持し前面上書き）
      if (contact.replaceMode !== "mask") {
        for (const mi of matchedIndices) replacedIndices.add(mi);
      }
      const anchorPartName = layerNames[insertIdx]!;
      const list = contactInsertAt.get(insertIdx) ?? [];
      list.push({ contact, matchedIndices, anchorPartName });
      contactInsertAt.set(insertIdx, list);
    }
  }

  // 2. 各レイヤーを解決し、置換対象は隠しつつ最前面位置へ接触作画を挿入
  const entries: ResolvedLayerEntry[] = [];
  for (let li = 0; li < node.layers.length; li++) {
    const spec = node.layers[li]!;
    const partName = spec.part ?? spec.in;
    const instId = layerInstIds[li];
    const lookupKeys = [partName, spec.in, instId].filter((k): k is string => Boolean(k));
    const origLayerTag = li + 1;

    if (!replacedIndices.has(li)) {
      let sampleFrame = frameIndex;
      let sampleEvalCtx = evalCtx;
      if (activePose && allEvalCtxs) {
        let matchedCadence: number | undefined;
        for (const k of lookupKeys) {
          if (activePose.cadence.has(k)) {
            matchedCadence = activePose.cadence.get(k);
            break;
          }
        }
        const rel = Math.max(0, frameIndex - activePose.startFrame);
        if (matchedCadence !== undefined) {
          const step = Math.max(1, matchedCadence);
          const held = activePose.startFrame + Math.floor(rel / step) * step;
          if (held >= 0 && held < allEvalCtxs.length) {
            sampleFrame = held;
            sampleEvalCtx = allEvalCtxs[held]!;
          }
        } else if (activePose.spacing && activePose.spacing.length > 0 && activePose.frames > 1) {
          const sp = activePose.spacing[Math.min(activePose.spacing.length - 1, rel)]!;
          const clamped = Math.max(0, Math.min(1, sp));
          const held = activePose.startFrame + Math.round(clamped * (activePose.frames - 1));
          if (held >= 0 && held < allEvalCtxs.length) {
            sampleFrame = held;
            sampleEvalCtx = allEvalCtxs[held]!;
          }
        }
      }
      let resolvedSourceId = spec.in;
      let pivotDeltaX = 0;
      let pivotDeltaY = 0;
      if (activePose) {
        for (const k of lookupKeys) {
          if (activePose.use.has(k)) {
            const variantName = activePose.use.get(k)!;
            const variant = graph.drawings?.get(k)?.get(variantName);
            if (variant) {
              resolvedSourceId = variant.node;
              if (variant.pivot && variant.basePivot) {
                pivotDeltaX = variant.basePivot[0] - variant.pivot[0];
                pivotDeltaY = variant.basePivot[1] - variant.pivot[1];
              }
            }
            break;
          }
        }
      }
      const buf = allNodeFrames.get(resolvedSourceId)?.[sampleFrame];
      if (!buf) throw new Error(`内部エラー: レイヤー "${resolvedSourceId}" が見つかりません。`);
      const baseOffset = spec.offset(sampleEvalCtx);
      const offset: Vec2 =
        pivotDeltaX !== 0 || pivotDeltaY !== 0
          ? [baseOffset[0] + pivotDeltaX, baseOffset[1] + pivotDeltaY]
          : baseOffset;
      const partId = graph.partIdTable?.get(partName);
      entries.push({
        sourceId: resolvedSourceId,
        layerTag: origLayerTag,
        // 差し替え後も論理部位名（partName）を保持し、表面解決や部位 ID を一貫させる
        part: partName,
        ...(partId !== undefined ? { partId } : {}),
        buffer: buf,
        mode: spec.mode,
        offset,
        visible: spec.visible(sampleEvalCtx),
        ...(spec.angle ? { angle: spec.angle(sampleEvalCtx) } : {}),
        ...(spec.pivot ? { pivot: spec.pivot(sampleEvalCtx) } : {}),
        ...(spec.opacity ? { opacity: spec.opacity(sampleEvalCtx) } : {}),
        ...(spec.dither ? { dither: spec.dither } : {}),
        ...(spec.snapToPalette !== undefined ? { snapToPalette: spec.snapToPalette } : {}),
      });
    }

    const contactsHere = contactInsertAt.get(li);
    if (contactsHere) {
      for (const { contact, matchedIndices, anchorPartName } of contactsHere) {
        const cBuf = allNodeFrames.get(contact.node)?.[frameIndex];
        if (!cBuf) throw new Error(`内部エラー: contact "${contact.id}" のノード "${contact.node}" が見つかりません。`);
        const targetPos = evalContactTargetAnchor(contact, graph, evalCtx);
        const rawDx = targetPos[0] - contact.anchors.primary[0];
        const rawDy = targetPos[1] - contact.anchors.primary[1];
        const offX = Math.round(rawDx);
        const offY = Math.round(rawDy);

        // 許容アンカーズレ検査（サブピクセル誤差＋secondary 側のメンバー層相対変位ドリフト）
        if (warnings) {
          let drift = Math.hypot(rawDx - offX, rawDy - offY);
          if (contact.anchors.secondary) {
            const firstMemOff = node.layers[matchedIndices[0]!]!.offset(evalCtx);
            const secMemIdx = matchedIndices.length >= 2 ? matchedIndices[1]! : matchedIndices[0]!;
            const secMemOff = node.layers[secMemIdx]!.offset(evalCtx);
            // 剛体接触作画は (offX, offY) で全体移動するため、2番目メンバーの実オフセットとの乖離がドリフトとなる
            const secDrift = Math.hypot(offX - secMemOff[0], offY - secMemOff[1]);
            const memberSplitDrift =
              matchedIndices.length >= 2
                ? Math.hypot(secMemOff[0] - firstMemOff[0], secMemOff[1] - firstMemOff[1])
                : 0;
            drift = Math.max(drift, secDrift, memberSplitDrift);
          }
          if (drift > contact.maxDrift + 1e-6) {
            warnings.push({
              severity: "warning",
              code: "W_CONTACT_ANCHOR_DRIFT",
              path: `contacts.${contact.id}`,
              message: `フレーム ${frameIndex} の接触作画 "${contact.id}" のアンカー誤差 (${drift.toFixed(2)}px) が許容値 maxDrift (${contact.maxDrift}px) を超えています。`,
              hint: "contact の anchors.primary / secondary / targetBone / targetSocket または maxDrift を見直す。",
            });
          }
        }

        const cPartId = graph.partIdTable?.get(anchorPartName) ?? origLayerTag;
        entries.push({
          sourceId: contact.node,
          layerTag: origLayerTag,
          part: anchorPartName,
          partId: cPartId,
          buffer: cBuf,
          mode: "normal",
          offset: [offX, offY],
          visible: true,
        });
      }
    }
  }

  return entries;
}

/** R3: アクティブポーズの 1 コマ演出（invert / bw / flash）を決定論適用する。 */
export function applyPoseImpactToFrame(src: PixelBuffer, impact: ClipPoseImpactMode): PixelBuffer {
  if (impact === "none") return src;
  const out = src.clone();
  for (let i = 0; i < out.rgba.length; i += 4) {
    if (out.rgba[i + 3]! === 0) continue;
    if (impact === "invert") {
      out.rgba[i] = 255 - out.rgba[i]!;
      out.rgba[i + 1] = 255 - out.rgba[i + 1]!;
      out.rgba[i + 2] = 255 - out.rgba[i + 2]!;
    } else if (impact === "bw") {
      const lum = colorLuma([out.rgba[i]!, out.rgba[i + 1]!, out.rgba[i + 2]!, 255]);
      const v = lum >= 0.42 ? 250 : 14;
      out.rgba[i] = v;
      out.rgba[i + 1] = v;
      out.rgba[i + 2] = v;
    } else if (impact === "flash") {
      out.rgba[i] = 255;
      out.rgba[i + 1] = 252;
      out.rgba[i + 2] = 240;
    }
  }
  return out;
}

function findLayerPartForNode(graph: CompiledGraph, nodeId: string): string | undefined {
  for (const n of graph.nodes.values()) {
    if (!n.layers) continue;
    for (const spec of n.layers) {
      if (spec.in === nodeId) return spec.part ?? spec.in;
    }
  }
  return undefined;
}

/**
 * R3: slots およびノード連動 hitboxes のために、drawings 差し替え（pivot 差分込み）・
 * cadence ホールド・アクティブ contacts 置換を反映した有効バッファを解決する。
 */
export function resolveEffectiveNodeFrameForRig(
  graph: CompiledGraph,
  nodeId: string,
  slotOrPartName: string | undefined,
  activePose: CompiledClipPose | undefined,
  frameIndex: number,
  allNodeFrames: ReadonlyMap<string, readonly PixelBuffer[]>,
  evalCtx?: EvalContext,
): PixelBuffer | undefined {
  let effectiveNode = nodeId;
  let sampleFrame = frameIndex;
  let shiftDx = 0;
  let shiftDy = 0;

  if (activePose) {
    const layerPartName = findLayerPartForNode(graph, nodeId);
    const instId = resolvePartInstId(graph, nodeId);
    const candidateKeys = [slotOrPartName, layerPartName, nodeId, instId].filter(
      (k): k is string => Boolean(k),
    );

    // 1. アクティブ contact が対象部位を override 置換している場合は接触作画（アンカー変位込み）を返す
    if (activePose.contacts.length > 0 && graph.contacts) {
      for (const cid of activePose.contacts) {
        const contact = graph.contacts.get(cid);
        if (!contact || contact.replaceMode === "mask") continue;
        if (candidateKeys.some((k) => contact.members.includes(k))) {
          const cList = allNodeFrames.get(contact.node);
          const cBuf = cList?.[Math.max(0, Math.min((cList?.length ?? 1) - 1, frameIndex))];
          if (cBuf) {
            if (evalCtx) {
              const targetPos = evalContactTargetAnchor(contact, graph, evalCtx);
              return shiftBufferInt(cBuf, targetPos[0] - contact.anchors.primary[0], targetPos[1] - contact.anchors.primary[1]);
            }
            return cBuf;
          }
        }
      }
    }

    // 2. 優先順（slotOrPartName -> layerPartName -> nodeId -> instId）で最初に一致した cadence / use を採用
    for (const key of candidateKeys) {
      if (activePose.cadence.has(key)) {
        const step = Math.max(1, activePose.cadence.get(key)!);
        const rel = Math.max(0, frameIndex - activePose.startFrame);
        sampleFrame = activePose.startFrame + Math.floor(rel / step) * step;
        break;
      }
    }
    for (const key of candidateKeys) {
      if (activePose.use.has(key)) {
        const vName = activePose.use.get(key)!;
        const vDef = graph.drawings?.get(key)?.get(vName);
        if (vDef) {
          effectiveNode = vDef.node;
          if (vDef.pivot && vDef.basePivot) {
            shiftDx = vDef.basePivot[0] - vDef.pivot[0];
            shiftDy = vDef.basePivot[1] - vDef.pivot[1];
          }
        }
        break;
      }
    }
  }

  const list = allNodeFrames.get(effectiveNode);
  if (!list || list.length === 0) return undefined;
  const baseBuf = list[Math.max(0, Math.min(list.length - 1, sampleFrame))];
  if (!baseBuf) return undefined;
  return shiftDx !== 0 || shiftDy !== 0 ? shiftBufferInt(baseBuf, shiftDx, shiftDy) : baseBuf;
}
