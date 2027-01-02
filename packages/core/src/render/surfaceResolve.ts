// R1: 形の意味を守る「部位ローカル表面解決」（Surface Buffer & Part-Local Semantic Resolve）。
// 純粋 TS・完全決定論・固定走査順。部位内隔離解決・ネガティブスペース保護・曲線対応単調ジャギー整形・
// 許容形辞書・2px 境界解決・2 パス成分別時間軸ヒステリシスを提供する。

import { colorLuma, darkenColor, darkenForOutline } from "../graph/color";
import {
  ID_TO_SHADE_MATERIAL,
  PROVENANCE_CODE,
  type CompiledSurfaceConfig,
} from "../graph/surface-types";
import type { CompiledPalette, Issue, Rgba } from "../graph/types";
import { FLAG_SHADOW, PixelBuffer } from "./buffer";
import {
  applyOpenGapRule,
  applySharpPointRule,
  buildNameToPartIds,
  computePartBBoxes,
  DX4,
  DX8,
  DY4,
  DY8,
  getMaterialGrammar,
  isCheckerDitherPixel,
  packRgb,
  renderProvenanceVisual,
  resolveRelativeRampColor,
  stabilizeSequenceTemporal,
  tokenizeShapeRow,
} from "./surfaceResolveHelpers";

export {
  getPixelProvenance,
  PROVENANCE_COLORS,
  renderProvenanceVisual,
  type PixelProvenanceInfo,
} from "./surfaceResolveHelpers";

export interface SurfaceResolveResult {
  frames: PixelBuffer[];
  provenanceFrames: PixelBuffer[];
  warnings: Issue[];
}

function resolveSingleFrame(
  src: PixelBuffer,
  config: CompiledSurfaceConfig,
  palette: CompiledPalette,
  activeClip: string | undefined,
  prevShapeChoices: Map<string, number>,
  gapUnsatisfiedByRule: Map<string, number>,
): PixelBuffer {
  const out = src.clone();
  out.ensureSurfaceChannels();
  const w = out.width;
  const h = out.height;
  const total = w * h;
  const pIds = out.partId!;
  const mIds = out.materialId!;
  const prov = out.provenance!;

  // partId === 0 の未割当画素は 0x8000 | layerId へ逃がし、名前付き partId (1..32767) との衝突を防止
  for (let i = 0; i < total; i++) {
    if (out.rgba[i * 4 + 3]! > 0 && (out.flags[i]! & FLAG_SHADOW) === 0 && pIds[i]! === 0) {
      pIds[i] = 0x8000 | Math.min(0x7fff, Math.max(1, out.layerId[i]!));
    }
  }

  const locked = new Uint8Array(total);
  const bboxes = computePartBBoxes(out);
  const nameToPids = buildNameToPartIds(out);
  const pidToName = out.partNames ?? new Map<number, string>();
  const restSet = new Set(config.restAreas);

  const matchRuleWhen = (when?: readonly string[]): boolean => {
    if (!when || when.length === 0) return true;
    return activeClip !== undefined && when.includes(activeClip);
  };

  // 1. ハードロック＆特徴保護（優先順位 1: userLock → 2: featureLock → 3: sharpPoint）
  for (const lk of config.locks) {
    if (lk.part) {
      const pids = nameToPids.get(lk.part) ?? [];
      for (const pid of pids) {
        const bb = bboxes.get(pid);
        if (!bb) continue;
        const x = bb.minX + lk.x;
        const y = bb.minY + lk.y;
        if (x >= 0 && x < w && y >= 0 && y < h) {
          const idx = y * w + x;
          if (out.rgba[idx * 4 + 3]! > 0 && pIds[idx]! === pid) {
            locked[idx] = 1;
            prov[idx] = PROVENANCE_CODE.USER_LOCK;
          }
        }
      }
    } else if (lk.x >= 0 && lk.x < w && lk.y >= 0 && lk.y < h) {
      const idx = lk.y * w + lk.x;
      if (out.rgba[idx * 4 + 3]! > 0) {
        locked[idx] = 1;
        prov[idx] = PROVENANCE_CODE.USER_LOCK;
      }
    }
  }

  const sortedFeatures = [...config.features].sort(
    (a, b) => b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  for (let fi = 0; fi < sortedFeatures.length; fi++) {
    const feat = sortedFeatures[fi]!;
    const pids = nameToPids.get(feat.part) ?? [];
    for (const pid of pids) {
      for (let i = 0; i < total; i++) {
        if (out.rgba[i * 4 + 3]! === 0 || (out.flags[i]! & FLAG_SHADOW) !== 0 || pIds[i]! !== pid) continue;
        locked[i] = 1;
        out.featureId![i] = fi + 1;
        if (prov[i]! === PROVENANCE_CODE.BASE) prov[i] = PROVENANCE_CODE.FEATURE_LOCK;
      }
    }
  }

  for (const rule of config.shapeRules) {
    if (rule.preserve !== "sharpPoint" || !rule.part || !matchRuleWhen(rule.when)) continue;
    const pids = nameToPids.get(rule.part) ?? [];
    const maxW = rule.maxTipWidth ?? 1;
    const dir = rule.tipDir ?? "auto";
    for (const pid of pids) {
      const bb = bboxes.get(pid);
      if (bb) applySharpPointRule(out, pid, bb, dir, maxW, locked);
    }
  }

  // 2. 部位ローカル色クラスタ解決（事前連結成分サイズ計測により隣接微小クラスタ同士の色スワップを防止）
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const snapRgba = new Uint8Array(out.rgba);
  const snapRamp = new Uint16Array(out.rampId);
  const snapStep = new Uint16Array(out.rampStep!);
  const snapSpec = new Uint8Array(out.specularMap);
  const snapEm = new Uint8Array(out.emissiveMap);

  const compSize = new Int32Array(total);
  const components: Array<{ start: number; pid: number; mat: number; rgb: number; members: number[]; hasLocked: boolean; hasDither: boolean }> = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (visited[start] || snapRgba[start * 4 + 3]! === 0 || (out.flags[start]! & FLAG_SHADOW) !== 0) continue;
      const pid = pIds[start]!;
      const mat = mIds[start]!;
      const baseRgb = packRgb(snapRgba[start * 4]!, snapRgba[start * 4 + 1]!, snapRgba[start * 4 + 2]!);
      let qh = 0;
      let qt = 0;
      queue[qt++] = start;
      visited[start] = 1;
      const members: number[] = [];
      let hasLocked = false;
      let hasDither = false;
      while (qh < qt) {
        const cur = queue[qh++]!;
        members.push(cur);
        if (locked[cur]) hasLocked = true;
        const cx = cur % w;
        const cy = (cur - cx) / w;
        if (members.length <= 2 && isCheckerDitherPixel(out, cx, cy, pid, mat, snapRgba)) hasDither = true;
        for (let d = 0; d < 4; d++) {
          const nx = cx + DX4[d]!;
          const ny = cy + DY4[d]!;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const ni = ny * w + nx;
          if (visited[ni] || snapRgba[ni * 4 + 3]! === 0 || (out.flags[ni]! & FLAG_SHADOW) !== 0) continue;
          if (pIds[ni]! !== pid || mIds[ni]! !== mat) continue;
          if (packRgb(snapRgba[ni * 4]!, snapRgba[ni * 4 + 1]!, snapRgba[ni * 4 + 2]!) !== baseRgb) continue;
          visited[ni] = 1;
          queue[qt++] = ni;
        }
      }
      for (const mi of members) compSize[mi] = members.length;
      components.push({ start, pid, mat, rgb: baseRgb, members, hasLocked, hasDither });
    }
  }

  const partDarkCounts = new Map<number, { dark: number; total: number }>();
  for (let i = 0; i < total; i++) {
    if (snapRgba[i * 4 + 3]! === 0 || (out.flags[i]! & FLAG_SHADOW) !== 0) continue;
    const pid = pIds[i]!;
    const st = partDarkCounts.get(pid) ?? { dark: 0, total: 0 };
    st.total++;
    if (colorLuma([snapRgba[i * 4]!, snapRgba[i * 4 + 1]!, snapRgba[i * 4 + 2]!, 255]) < 0.25) st.dark++;
    partDarkCounts.set(pid, st);
  }

  for (const comp of components) {
    const { start, pid, mat, rgb: baseRgb, members, hasLocked, hasDither } = comp;
    if (hasLocked || hasDither) continue;
    const pName = pidToName.get(pid);
    const mg = getMaterialGrammar(config, mat, pName);
    const edgeStyle = mg?.edge ?? config.grammar?.defaultEdge ?? "hardCluster";
    if (edgeStyle === "organicBreakup") continue;

    const matName = ID_TO_SHADE_MATERIAL[mat];
    let minC =
      mg?.minCluster ??
      (pName !== undefined ? config.minClusterByPart.get(pName) : undefined) ??
      (matName !== undefined ? config.minClusterByPart.get(matName) : undefined) ??
      config.minClusterDefault;
    if (pName && restSet.has(pName)) minC = Math.round(minC * config.restFactor);
    if (members.length >= minC) continue;

    // 1px 斜線保護
    if (members.length === 1) {
      let diagCount = 0;
      const cx = start % w;
      const cy = (start - cx) / w;
      for (let d = 0; d < 8; d++) {
        const nx = cx + DX8[d]!;
        const ny = cy + DY8[d]!;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const ni = ny * w + nx;
        if (snapRgba[ni * 4 + 3]! > 0 && pIds[ni]! === pid && mIds[ni]! === mat) {
          if (packRgb(snapRgba[ni * 4]!, snapRgba[ni * 4 + 1]!, snapRgba[ni * 4 + 2]!) === baseRgb) diagCount++;
        }
      }
      if (diagCount >= 2) continue;
    }

    const curIsDark = colorLuma([snapRgba[start * 4]!, snapRgba[start * 4 + 1]!, snapRgba[start * 4 + 2]!, 255]) < 0.25;
    if (edgeStyle === "inkReserve" && curIsDark) {
      const st = partDarkCounts.get(pid);
      const minRatio = mg?.darkReserveRatio ?? 0.35;
      if (st && (st.dark - members.length) / Math.max(1, st.total) < minRatio) continue;
    }

    // 吸収先は厳密により大きいクラスタ（または minC 以上、同サイズ時は小さい RGB を優先）に限定して相互スワップを防ぐ
    const neighborCounts = new Map<number, { count: number; maxSize: number; sampleIdx: number }>();
    for (const mi of members) {
      const cx = mi % w;
      const cy = (mi - cx) / w;
      for (let d = 0; d < 4; d++) {
        const nx = cx + DX4[d]!;
        const ny = cy + DY4[d]!;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const ni = ny * w + nx;
        if (snapRgba[ni * 4 + 3]! === 0 || (out.flags[ni]! & FLAG_SHADOW) !== 0 || pIds[ni]! !== pid || mIds[ni]! !== mat) continue;
        const nRgb = packRgb(snapRgba[ni * 4]!, snapRgba[ni * 4 + 1]!, snapRgba[ni * 4 + 2]!);
        if (nRgb === baseRgb) continue;
        const nSize = compSize[ni]!;
        if (nSize < minC && (nSize < members.length || (nSize === members.length && nRgb > baseRgb))) continue;
        const entry = neighborCounts.get(nRgb);
        if (entry) {
          entry.count++;
          if (nSize > entry.maxSize) {
            entry.maxSize = nSize;
            entry.sampleIdx = ni;
          }
        } else {
          neighborCounts.set(nRgb, { count: 1, maxSize: nSize, sampleIdx: ni });
        }
      }
    }
    if (neighborCounts.size === 0) continue;
    let bestRgb = -1;
    let bestCount = -1;
    let bestSize = -1;
    let bestSample = -1;
    for (const [rgb, info] of neighborCounts) {
      if (
        info.count > bestCount ||
        (info.count === bestCount && info.maxSize > bestSize) ||
        (info.count === bestCount && info.maxSize === bestSize && rgb < bestRgb)
      ) {
        bestCount = info.count;
        bestSize = info.maxSize;
        bestRgb = rgb;
        bestSample = info.sampleIdx;
      }
    }
    if (bestSample < 0) continue;
    const sp4 = bestSample * 4;
    const targetIsDark = colorLuma([snapRgba[sp4]!, snapRgba[sp4 + 1]!, snapRgba[sp4 + 2]!, 255]) < 0.25;
    for (const mi of members) {
      const mp4 = mi * 4;
      out.rgba[mp4] = snapRgba[sp4]!;
      out.rgba[mp4 + 1] = snapRgba[sp4 + 1]!;
      out.rgba[mp4 + 2] = snapRgba[sp4 + 2]!;
      out.rampId[mi] = snapRamp[bestSample]!;
      out.rampStep![mi] = snapStep[bestSample]!;
      out.specularMap[mi] = snapSpec[bestSample]!;
      out.emissiveMap[mi] = snapEm[bestSample]!;
      prov[mi] = PROVENANCE_CODE.CLUSTER_MERGED;
    }
    if (curIsDark && !targetIsDark) {
      const st = partDarkCounts.get(pid);
      if (st) st.dark = Math.max(0, st.dark - members.length);
    }
  }

  // 2b. 曲線対応の単調ジャギー整形（全メタチャンネルをスナップショットから安全コピー）
  const edgeSnap = new Uint8Array(out.rgba);
  const edgeRamp = new Uint16Array(out.rampId);
  const edgeStep = new Uint16Array(out.rampStep!);
  const edgeSpec = new Uint8Array(out.specularMap);
  const edgeEm = new Uint8Array(out.emissiveMap);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (locked[idx] || edgeSnap[idx * 4 + 3]! === 0 || (out.flags[idx]! & FLAG_SHADOW) !== 0) continue;
      const pid = pIds[idx]!;
      const mat = mIds[idx]!;
      const pName = pidToName.get(pid);
      const mg = getMaterialGrammar(config, mat, pName);
      const edgeStyle = mg?.edge ?? config.grammar?.defaultEdge ?? "hardCluster";
      if (edgeStyle === "organicBreakup" || (mg?.maxJagged !== undefined && mg.maxJagged === 0)) continue;

      const c = packRgb(edgeSnap[idx * 4]!, edgeSnap[idx * 4 + 1]!, edgeSnap[idx * 4 + 2]!);
      const l = idx - 1;
      const r = idx + 1;
      const u = idx - w;
      const d = idx + w;
      const samePart = (ni: number) =>
        edgeSnap[ni * 4 + 3]! > 0 && (out.flags[ni]! & FLAG_SHADOW) === 0 && pIds[ni]! === pid && mIds[ni]! === mat;
      if (samePart(l) && samePart(r) && samePart(u) && samePart(d)) {
        const cl = packRgb(edgeSnap[l * 4]!, edgeSnap[l * 4 + 1]!, edgeSnap[l * 4 + 2]!);
        const cr = packRgb(edgeSnap[r * 4]!, edgeSnap[r * 4 + 1]!, edgeSnap[r * 4 + 2]!);
        const cu = packRgb(edgeSnap[u * 4]!, edgeSnap[u * 4 + 1]!, edgeSnap[u * 4 + 2]!);
        const cd = packRgb(edgeSnap[d * 4]!, edgeSnap[d * 4 + 1]!, edgeSnap[d * 4 + 2]!);
        let matchIdx = -1;
        if (cl !== c && cl === cr && (cl === cu || cl === cd)) matchIdx = l;
        else if (cu !== c && cu === cd && (cu === cl || cu === cr)) matchIdx = u;
        if (matchIdx >= 0) {
          const mp4 = matchIdx * 4;
          out.rgba[idx * 4] = edgeSnap[mp4]!;
          out.rgba[idx * 4 + 1] = edgeSnap[mp4 + 1]!;
          out.rgba[idx * 4 + 2] = edgeSnap[mp4 + 2]!;
          out.rampId[idx] = edgeRamp[matchIdx]!;
          out.rampStep![idx] = edgeStep[matchIdx]!;
          out.specularMap[idx] = edgeSpec[matchIdx]!;
          out.emissiveMap[idx] = edgeEm[matchIdx]!;
          prov[idx] = PROVENANCE_CODE.JAGGY_FIXED;
        }
      }
    }
  }

  // 3. 許容形辞書（acceptableShapes: トークン幅基準・部位限定・ロック保護・rampStep 更新）
  for (const shape of config.acceptableShapes) {
    const pids = nameToPids.get(shape.part) ?? [];
    const targets: Array<{ ox: number; oy: number; pid: number }> = [];
    if (shape.absolute) {
      if (pids.length > 0) {
        targets.push({ ox: shape.anchor[0], oy: shape.anchor[1], pid: pids[0]! });
      }
    } else {
      for (const pid of pids) {
        const bb = bboxes.get(pid);
        if (bb) targets.push({ ox: bb.minX + shape.anchor[0], oy: bb.minY + shape.anchor[1], pid });
      }
    }
    for (const tgt of targets) {
      let lSum = 0;
      let lCnt = 0;
      const sampleRows = shape.candidates[0]?.rows ?? [];
      const rowsH = Math.max(1, sampleRows.length);
      const rowsW = Math.max(1, ...sampleRows.map((r) => tokenizeShapeRow(r).length));
      for (let ry = 0; ry < rowsH; ry++) {
        for (let rx = 0; rx < rowsW; rx++) {
          const px = tgt.ox + rx;
          const py = tgt.oy + ry;
          if (px < 0 || px >= w || py < 0 || py >= h) continue;
          const pi = py * w + px;
          if (out.rgba[pi * 4 + 3]! === 0 || pIds[pi]! !== tgt.pid) continue;
          lSum += colorLuma([out.rgba[pi * 4]!, out.rgba[pi * 4 + 1]!, out.rgba[pi * 4 + 2]!, 255]);
          lCnt++;
        }
      }
      if (lCnt === 0) continue;
      const avgLight = lSum / lCnt;
      const choiceKey = `${shape.id}:${tgt.pid}`;
      const prevIdx = prevShapeChoices.get(choiceKey) ?? -1;
      let bestCi = 0;
      let bestScore = -1e9;
      for (let ci = 0; ci < shape.candidates.length; ci++) {
        const cand = shape.candidates[ci]!;
        const mid = (cand.minLight + cand.maxLight) * 0.5;
        const inRange = avgLight >= cand.minLight && avgLight <= cand.maxLight ? 1 : 0;
        const score = inRange * 10 - Math.abs(avgLight - mid) + (ci === prevIdx ? 0.08 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestCi = ci;
        }
      }
      prevShapeChoices.set(choiceKey, bestCi);
      const chosen = shape.candidates[bestCi]!;
      for (let ry = 0; ry < chosen.rows.length; ry++) {
        const tokens = tokenizeShapeRow(chosen.rows[ry]!);
        for (let rx = 0; rx < tokens.length; rx++) {
          const tok = tokens[rx]!;
          if (tok === "." || tok === " ") continue;
          const px = tgt.ox + rx;
          const py = tgt.oy + ry;
          if (px < 0 || px >= w || py < 0 || py >= h) continue;
          const pi = py * w + px;
          if (locked[pi] || out.rgba[pi * 4 + 3]! === 0 || pIds[pi]! !== tgt.pid) continue;
          const resolved = resolveRelativeRampColor(out, pi, tok, palette);
          if (!resolved) continue;
          out.rgba[pi * 4] = resolved.rgba[0];
          out.rgba[pi * 4 + 1] = resolved.rgba[1];
          out.rgba[pi * 4 + 2] = resolved.rgba[2];
          out.rampStep![pi] = resolved.nextStep;
          locked[pi] = 1;
          prov[pi] = PROVENANCE_CODE.ACCEPTABLE_SHAPE;
        }
      }
    }
  }

  // 4. openGap ネガティブスペース保護（BFS 距離場 + 逐次連結性検査）
  for (const rule of config.shapeRules) {
    if (rule.preserve !== "openGap" || !rule.between || !matchRuleWhen(rule.when)) continue;
    const [partA, partB] = rule.between;
    const pidsA = new Set(nameToPids.get(partA) ?? []);
    const pidsB = new Set(nameToPids.get(partB) ?? []);
    if (pidsA.size === 0 || pidsB.size === 0) continue;
    const protectA = rule.protectPart ? rule.protectPart === partA : true;
    const carveSet = protectA ? pidsB : pidsA;
    const keepSet = protectA ? pidsA : pidsB;
    const unsatisfied = applyOpenGapRule(out, keepSet, carveSet, rule.minWidth ?? 1, locked);
    if (unsatisfied > 0) {
      gapUnsatisfiedByRule.set(rule.id, (gapUnsatisfiedByRule.get(rule.id) ?? 0) + unsatisfied);
    }
  }

  // 5. 部位境界 2px パス（selout / innerLine / occlusionInkOnly）
  const [lxRaw, lyRaw] = config.light;
  const lLen = Math.hypot(lxRaw, lyRaw) || 1;
  const lx = lxRaw / lLen;
  const ly = lyRaw / lLen;
  const preContourAlpha = new Uint8Array(total);
  const preContourPid = new Uint16Array(pIds);
  const preContourHeight = new Uint8Array(out.heightMap);
  for (let i = 0; i < total; i++) preContourAlpha[i] = out.rgba[i * 4 + 3]!;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (preContourAlpha[idx]! === 0 || locked[idx] || (out.flags[idx]! & FLAG_SHADOW) !== 0) continue;
      const pid = preContourPid[idx]!;
      const curH = preContourHeight[idx]!;

      let isOuter = false;
      let gx = 0;
      let gy = 0;
      let hasDepthGap = false;
      let hasPartBoundary = false;

      for (let d = 0; d < 4; d++) {
        const nx = x + DX4[d]!;
        const ny = y + DY4[d]!;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) {
          isOuter = true;
          gx += DX4[d]!;
          gy += DY4[d]!;
          continue;
        }
        const ni = ny * w + nx;
        if (preContourAlpha[ni]! === 0) {
          isOuter = true;
          gx += DX4[d]!;
          gy += DY4[d]!;
        } else if (preContourPid[ni]! !== pid) {
          hasPartBoundary = true;
          if (curH + config.depthGap <= preContourHeight[ni]!) hasDepthGap = true;
        } else if (curH + config.depthGap <= preContourHeight[ni]!) {
          hasDepthGap = true;
        }
      }

      const p4 = idx * 4;
      const curCol: Rgba = [out.rgba[p4]!, out.rgba[p4 + 1]!, out.rgba[p4 + 2]!, 255];

      if (isOuter && config.contourMode !== "noOutline") {
        const gLen = Math.hypot(gx, gy) || 1;
        const litSide = (gx / gLen) * lx + (gy / gLen) * ly;
        if (config.contourMode === "selout") {
          const nextCol = litSide > 0.25 ? darkenColor(curCol, 0.22) : config.outlineColor ?? darkenForOutline(curCol, 0.52);
          out.rgba[p4] = nextCol[0];
          out.rgba[p4 + 1] = nextCol[1];
          out.rgba[p4 + 2] = nextCol[2];
          prov[idx] = PROVENANCE_CODE.SELOUT;
        } else if (config.contourMode === "uniform") {
          const nextCol = config.outlineColor ?? darkenForOutline(curCol, 0.56);
          out.rgba[p4] = nextCol[0];
          out.rgba[p4 + 1] = nextCol[1];
          out.rgba[p4 + 2] = nextCol[2];
          prov[idx] = PROVENANCE_CODE.SELOUT;
        } else if (config.contourMode === "occlusionInkOnly" && litSide < -0.15) {
          const nextCol = config.outlineColor ?? darkenForOutline(curCol, 0.56);
          out.rgba[p4] = nextCol[0];
          out.rgba[p4 + 1] = nextCol[1];
          out.rgba[p4 + 2] = nextCol[2];
          prov[idx] = PROVENANCE_CODE.SELOUT;
        }
      } else if (
        (config.innerLine === "depthGap" && hasDepthGap) ||
        (config.innerLine === "partBoundary" && hasPartBoundary)
      ) {
        const nextCol = darkenForOutline(curCol, 0.36);
        out.rgba[p4] = nextCol[0];
        out.rgba[p4 + 1] = nextCol[1];
        out.rgba[p4 + 2] = nextCol[2];
        prov[idx] = PROVENANCE_CODE.INNER_LINE;
      }
    }
  }

  return out;
}

/** 複数フレーム列に対し、R1 部位ローカル表面解決を一括実行する（フレーム別設定配列もサポート）。 */
export function resolveSurfaceFrames(
  inputFrames: readonly PixelBuffer[],
  configOrList: CompiledSurfaceConfig | readonly CompiledSurfaceConfig[],
  palette: CompiledPalette,
  activeClip?: string,
): SurfaceResolveResult {
  const warnings: Issue[] = [];
  const firstCfg = Array.isArray(configOrList) ? configOrList[0] : (configOrList as CompiledSurfaceConfig);
  if (!firstCfg || !firstCfg.enabled || inputFrames.length === 0) {
    const cloned = inputFrames.map((f) => f.clone());
    return {
      frames: cloned,
      provenanceFrames: cloned.map((f) => renderProvenanceVisual(f)),
      warnings,
    };
  }
  const prevShapeChoices = new Map<string, number>();
  const gapUnsatisfiedByRule = new Map<string, number>();
  const resolved = inputFrames.map((frame, fi) => {
    const cfg = Array.isArray(configOrList) ? (configOrList[fi] ?? firstCfg) : (configOrList as CompiledSurfaceConfig);
    return resolveSingleFrame(frame, cfg, palette, activeClip, prevShapeChoices, gapUnsatisfiedByRule);
  });
  for (const [ruleId, cnt] of gapUnsatisfiedByRule) {
    warnings.push({
      severity: "warning",
      code: "W_SURFACE_GAP_UNSATISFIED",
      path: `surface.shapeRules.${ruleId}`,
      message: `openGap ルール "${ruleId}" で、部位の連結性・ロック保護のため開けられなかった接触点が計 ${cnt} 箇所あります。`,
      hint: "該当部位のオフセットを 1px 離すか、protectPart を見直す。",
    });
  }
  stabilizeSequenceTemporal(resolved, firstCfg);
  const provenanceFrames = resolved.map((f) => renderProvenanceVisual(f));
  return { frames: resolved, provenanceFrames, warnings };
}
