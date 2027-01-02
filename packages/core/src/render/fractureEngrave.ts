// D2: 「彫り線が未来の破断面になる『伏線破壊』表現」（Foreshadowed Fracture & Formation Solver）。
// 純粋 TS・完全決定論。フレーム 0 基準の不変破片グラフ・min(A,B) 境界装飾・発光亀裂 (RGBA+emissiveMap)・
// 逆変換サンプリング回転（45° 穴ゼロ＆0° 1px 一致）・1対1 確定フォーメーション割当を提供する。

import { darkenColor } from "../graph/color";
import { hashInts } from "../graph/hash";
import type { Rgba } from "../graph/types";
import { PixelBuffer } from "./buffer";
import {
  buildFormationSlots,
  FRACTURE_FORMATIONS,
  FRACTURE_NEG_SPACES,
  type FractureFormation,
  type FractureNegativeSpace,
} from "./fractureLayout";

export {
  FRACTURE_FORMATIONS,
  FRACTURE_NEG_SPACES,
  type FractureFormation,
  type FractureNegativeSpace,
};

function hashToUnit(h: number): number {
  return (h >>> 0) / 4294967296;
}

export const FRACTURE_STYLES = ["voronoi", "crystal", "radial", "brick", "organic"] as const;
export type FractureStyle = (typeof FRACTURE_STYLES)[number];

export interface FractureFragment {
  readonly id: number;
  readonly cx: number;
  readonly cy: number;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly area: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly spinDir: number;
}

export interface CompiledFracturePlan {
  readonly width: number;
  readonly height: number;
  readonly pieceCount: number;
  /** アンカーシルエット基準の不変ピクセル帰属マップ: 0..pieceCount-1、透明部は -1 */
  readonly ownerMap: Int16Array;
  /** 全キャンバス帰属マップ（アニメーションでアンカー外へ出た不透明画素も破片欠落させず追従） */
  readonly fullOwnerMap: Int16Array;
  /** 1=min(A,B) ルールで選ばれた破断面シーム画素 */
  readonly seamMask: Uint8Array;
  readonly fragments: readonly FractureFragment[];
  readonly centerX: number;
  readonly centerY: number;
  readonly baseSpread: number;
}

export interface FracturePlanParams {
  pieces: number;
  style: FractureStyle;
  formation: FractureFormation;
  spread: number;
  negativeSpace: FractureNegativeSpace;
  seed: number;
}

export interface FractureFrameParams {
  progress: number;
  engraveDepth: number;
  crackGlow: number;
  crackColor: Rgba;
  spin: number;
  /** 任意：アニメ化された spread をフレーム毎に反映する倍率（既定 1） */
  spreadScale?: number;
}

export interface FractureAuditData {
  nodeId: string;
  pieceCount: number;
  seamPixelCount: number;
  stageProgress: readonly number[];
  stageFrames: readonly PixelBuffer[];
  idMapBuffer: PixelBuffer;
}

const DX4 = [1, -1, 0, 0] as const;
const DY4 = [0, 0, 1, -1] as const;
const DEG2RAD = Math.PI / 180;

const FRAGMENT_PALETTE: readonly Rgba[] = [
  [255, 96, 112, 255],
  [96, 212, 255, 255],
  [124, 240, 148, 255],
  [255, 212, 84, 255],
  [196, 128, 255, 255],
  [255, 152, 76, 255],
  [96, 244, 224, 255],
  [255, 128, 208, 255],
];

function smoothstep(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

/** フレーム 0 のシルエットから不変の破片グラフと 1 対 1 フォーメーション割当を 1 回構築する。 */
export function buildFracturePlan(frame0: PixelBuffer, params: FracturePlanParams): CompiledFracturePlan {
  const w = frame0.width;
  const h = frame0.height;
  const total = w * h;
  const ownerMap = new Int16Array(total).fill(-1);
  const fullOwnerMap = new Int16Array(total).fill(-1);
  const seamMask = new Uint8Array(total);

  const opaquePts: Array<[number, number]> = [];
  let sumX = 0;
  let sumY = 0;
  let bMinX = w;
  let bMaxX = -1;
  let bMinY = h;
  let bMaxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (frame0.rgba[(y * w + x) * 4 + 3]! > 0) {
        opaquePts.push([x, y]);
        sumX += x;
        sumY += y;
        if (x < bMinX) bMinX = x;
        if (x > bMaxX) bMaxX = x;
        if (y < bMinY) bMinY = y;
        if (y > bMaxY) bMaxY = y;
      }
    }
  }

  if (opaquePts.length === 0) {
    return {
      width: w,
      height: h,
      pieceCount: 0,
      ownerMap,
      fullOwnerMap,
      seamMask,
      fragments: [],
      centerX: w * 0.5,
      centerY: h * 0.5,
      baseSpread: Math.max(0, params.spread),
    };
  }

  const centerX = sumX / opaquePts.length;
  const centerY = sumY / opaquePts.length;
  const safePieces = Math.max(1, Math.min(96, Math.min(opaquePts.length, Math.round(params.pieces))));

  // 1. 不透明画素内から決定的シード点を配置（Farthest-Point Sampling で極小片や空破片を防ぐ）
  const seeds: Array<[number, number]> = [];
  const firstIdx = Math.floor(hashToUnit(hashInts(params.seed, 101)) * opaquePts.length);
  seeds.push(opaquePts[firstIdx]!);

  while (seeds.length < safePieces) {
    let bestPt = opaquePts[0]!;
    let bestScore = -1;
    const stride = Math.max(1, Math.floor(opaquePts.length / 256));
    for (let pi = 0; pi < opaquePts.length; pi += stride) {
      const pt = opaquePts[pi]!;
      let minD2 = Infinity;
      for (const sd of seeds) {
        const d2 = (pt[0] - sd[0]) ** 2 + (pt[1] - sd[1]) ** 2;
        if (d2 < minD2) minD2 = d2;
      }
      const jitter = hashToUnit(hashInts(params.seed, pt[0], pt[1], seeds.length)) * 0.25;
      const score = minD2 + jitter;
      if (score > bestScore) {
        bestScore = score;
        bestPt = pt;
      }
    }
    seeds.push(bestPt);
  }

  // 2. スタイル別距離関数（シルエット BBox 基準・非ラップ brick を含む全画素帰属計算）
  const bw = Math.max(1, bMaxX - bMinX + 1);
  const bh = Math.max(1, bMaxY - bMinY + 1);
  const brickRows = Math.max(1, Math.round(Math.sqrt(safePieces)));
  const brickBaseCols = Math.floor(safePieces / brickRows);
  const brickExtra = safePieces % brickRows;
  const radialOffset = hashToUnit(hashInts(params.seed, 7)) * Math.PI * 2;

  const classifyCell = (x: number, y: number): number => {
    if (params.style === "radial") {
      const ang = Math.atan2(y - centerY, x - centerX) + Math.PI;
      const norm = ((ang + radialOffset) % (Math.PI * 2)) / (Math.PI * 2);
      return Math.min(safePieces - 1, Math.floor(norm * safePieces));
    }
    if (params.style === "brick") {
      const u = Math.max(0, Math.min(0.999999, (x - bMinX) / bw));
      const v = Math.max(0, Math.min(0.999999, (y - bMinY) / bh));
      const row = Math.min(brickRows - 1, Math.floor(v * brickRows));
      const rowCols = brickBaseCols + (row < brickExtra ? 1 : 0);
      const rowStartId = row * brickBaseCols + Math.min(row, brickExtra);
      const stag = rowCols > 1 ? ((row & 1) === 1 ? 0.25 : -0.25) / rowCols : 0;
      const col = Math.max(0, Math.min(rowCols - 1, Math.floor((u + stag) * rowCols)));
      return rowStartId + col;
    }
    let bestId = 0;
    let bestD = Infinity;
    for (let si = 0; si < seeds.length; si++) {
      const [sx, sy] = seeds[si]!;
      let dx = x - sx;
      let dy = y - sy;
      if (params.style === "crystal") {
        const d = Math.abs(dx * 0.866 + dy * 0.5) + Math.abs(-dx * 0.5 + dy * 0.866) * 1.25;
        if (d < bestD) {
          bestD = d;
          bestId = si;
        }
        continue;
      }
      if (params.style === "organic") {
        const warp = (hashToUnit(hashInts(params.seed, Math.floor(x / 2), Math.floor(y / 2), 99)) - 0.5) * 3.5;
        dx += warp;
        dy -= warp * 0.7;
      }
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD) {
        bestD = d2;
        bestId = si;
      }
    }
    return bestId;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      fullOwnerMap[y * w + x] = classifyCell(x, y);
    }
  }
  for (const [x, y] of opaquePts) {
    ownerMap[y * w + x] = fullOwnerMap[y * w + x]!;
  }

  // 3. 破片ごとの重心・BBox 集計＆空破片を詰めて連続 ID 化
  interface RawFrag {
    origId: number;
    sumX: number;
    sumY: number;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    area: number;
  }
  const rawMap = new Map<number, RawFrag>();
  for (const [x, y] of opaquePts) {
    const oid = ownerMap[y * w + x]!;
    let rf = rawMap.get(oid);
    if (!rf) {
      rf = { origId: oid, sumX: x, sumY: y, minX: x, minY: y, maxX: x, maxY: y, area: 1 };
      rawMap.set(oid, rf);
    } else {
      rf.sumX += x;
      rf.sumY += y;
      if (x < rf.minX) rf.minX = x;
      if (y < rf.minY) rf.minY = y;
      if (x > rf.maxX) rf.maxX = x;
      if (y > rf.maxY) rf.maxY = y;
      rf.area++;
    }
  }
  const compactList = [...rawMap.values()].sort((a, b) => a.origId - b.origId);
  const remap = new Map<number, number>();
  compactList.forEach((rf, newId) => remap.set(rf.origId, newId));
  for (let i = 0; i < total; i++) {
    if (ownerMap[i]! >= 0) ownerMap[i] = remap.get(ownerMap[i]!)!;
    const mappedFull = remap.get(fullOwnerMap[i]!);
    if (mappedFull !== undefined) {
      fullOwnerMap[i] = mappedFull;
    } else {
      // アンカーに含まれなかったセルは最近傍破片へ割り当て
      const fx = i % w;
      const fy = Math.floor(i / w);
      let nearId = 0;
      let nearD = Infinity;
      for (let ci = 0; ci < compactList.length; ci++) {
        const rf = compactList[ci]!;
        const d = (fx - rf.sumX / rf.area) ** 2 + (fy - rf.sumY / rf.area) ** 2;
        if (d < nearD) {
          nearD = d;
          nearId = ci;
        }
      }
      fullOwnerMap[i] = nearId;
    }
  }

  // 4. min(A, B) 境界ルールで破断面シームを確定（所有者不変・二重線ゼロ）
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const a = ownerMap[idx]!;
      if (a < 0) continue;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX4[d]!;
        const ny = y + DY4[d]!;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const b = ownerMap[ny * w + nx]!;
        if (b >= 0 && b !== a && a < b) {
          seamMask[idx] = 1;
          break;
        }
      }
    }
  }

  // 5. 目標フォーメーションのスロット生成＆決定論的 1 対 1 最小コスト割当
  const pieceCount = compactList.length;
  const slots = buildFormationSlots(
    pieceCount,
    centerX,
    centerY,
    w,
    h,
    params.formation,
    params.spread,
    params.negativeSpace,
    params.seed,
  );
  const edges: Array<{ fragIdx: number; slotIdx: number; dist: number }> = [];
  for (let fi = 0; fi < pieceCount; fi++) {
    const f = compactList[fi]!;
    const fcx = f.sumX / f.area;
    const fcy = f.sumY / f.area;
    for (let si = 0; si < slots.length; si++) {
      const [sx, sy] = slots[si]!;
      edges.push({ fragIdx: fi, slotIdx: si, dist: Math.hypot(sx - fcx, sy - fcy) });
    }
  }
  edges.sort((a, b) => a.dist - b.dist || a.fragIdx - b.fragIdx || a.slotIdx - b.slotIdx);
  const assignedSlot = new Int32Array(pieceCount).fill(-1);
  const usedSlot = new Uint8Array(pieceCount);
  for (const e of edges) {
    if (assignedSlot[e.fragIdx]! >= 0 || usedSlot[e.slotIdx]!) continue;
    assignedSlot[e.fragIdx] = e.slotIdx;
    usedSlot[e.slotIdx] = 1;
  }

  const zeroSpread = params.spread <= 0.0001;
  const fragments: FractureFragment[] = compactList.map((rf, id) => {
    const fcx = rf.sumX / rf.area;
    const fcy = rf.sumY / rf.area;
    const slot = slots[Math.max(0, assignedSlot[id]!)]!;
    const dirSign = hashToUnit(hashInts(params.seed, id, 53)) >= 0.5 ? 1 : -1;
    return {
      id,
      cx: fcx,
      cy: fcy,
      minX: rf.minX,
      minY: rf.minY,
      maxX: rf.maxX,
      maxY: rf.maxY,
      area: rf.area,
      targetX: zeroSpread ? fcx : slot[0],
      targetY: zeroSpread ? fcy : slot[1],
      spinDir: dirSign,
    };
  });

  return {
    width: w,
    height: h,
    pieceCount,
    ownerMap,
    fullOwnerMap,
    seamMask,
    fragments,
    centerX,
    centerY,
    baseSpread: Math.max(0, params.spread),
  };
}

function decorateSeamPixel(
  out: PixelBuffer,
  dIdx: number,
  engrave: number,
  glow: number,
  crackColor: Rgba,
): void {
  const dp = dIdx * 4;
  // 彫り込みを先に一律適用し、その上へ発光を連続合成することで crackGlow 立ち上がり時のポップを解消
  if (engrave > 0.01) {
    const dCol = darkenColor([out.rgba[dp]!, out.rgba[dp + 1]!, out.rgba[dp + 2]!, 255], engrave * 0.45);
    out.rgba[dp] = dCol[0];
    out.rgba[dp + 1] = dCol[1];
    out.rgba[dp + 2] = dCol[2];
    out.heightMap[dIdx] = Math.max(1, out.heightMap[dIdx]! - Math.round(engrave * 48));
  }
  if (glow > 0.01) {
    out.rgba[dp] = Math.round(out.rgba[dp]! * (1 - glow) + crackColor[0] * glow);
    out.rgba[dp + 1] = Math.round(out.rgba[dp + 1]! * (1 - glow) + crackColor[1] * glow);
    out.rgba[dp + 2] = Math.round(out.rgba[dp + 2]! * (1 - glow) + crackColor[2] * glow);
    out.emissiveMap[dIdx] = Math.max(out.emissiveMap[dIdx]!, Math.round(255 * glow));
  }
}

function isDynamicSeam(src: PixelBuffer, plan: CompiledFracturePlan, idx: number, x: number, y: number): boolean {
  if (plan.seamMask[idx]) return true;
  if (plan.ownerMap[idx]! >= 0) return false;
  const a = plan.fullOwnerMap[idx]!;
  if (a < 0) return false;
  for (let d = 0; d < 4; d++) {
    const nx = x + DX4[d]!;
    const ny = y + DY4[d]!;
    if (nx < 0 || nx >= src.width || ny < 0 || ny >= src.height) continue;
    const ni = ny * src.width + nx;
    if (src.rgba[ni * 4 + 3]! === 0) continue;
    const b = plan.fullOwnerMap[ni]!;
    if (b >= 0 && b !== a && a < b) return true;
  }
  return false;
}

/** 1 フレーム分の彫り線・発光亀裂・逆変換回転破片飛散を描画する。 */
export function renderFractureFrame(
  src: PixelBuffer,
  plan: CompiledFracturePlan,
  params: FractureFrameParams,
): PixelBuffer {
  const w = src.width;
  const h = src.height;
  const progress = Math.max(0, Math.min(1, params.progress));
  const engrave = Math.max(0, Math.min(1, params.engraveDepth));
  const glow = Math.max(0, Math.min(1, params.crackGlow));
  const spreadScale = params.spreadScale !== undefined ? Math.max(0, params.spreadScale) : 1;

  // progress === 0: 伏線彫り込みフェーズ（変位 0・回転 0 → シーム以外は元絵と 1px 完全一致）
  if (progress <= 0.0001 || plan.pieceCount === 0) {
    const out = src.clone();
    if (engrave <= 0.001 && glow <= 0.001) return out;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (out.rgba[i * 4 + 3]! === 0) continue;
        if (isDynamicSeam(src, plan, i, x, y)) {
          decorateSeamPixel(out, i, engrave, glow, params.crackColor);
        }
      }
    }
    return out;
  }

  // progress > 0: 逆変換サンプリングによる穴ゼロ破片飛散＆フォーメーション配置
  const out = new PixelBuffer(w, h);
  if (src.hasSurfaceChannels()) {
    out.ensureSurfaceChannels();
    out.copyPartNamesFrom(src);
  }
  const eased = smoothstep(progress);

  // アニメ入力でアンカー外へ動いた不透明画素も破片ごとのフレーム BBox へ拡張して保持する
  const fMinX = new Int32Array(plan.pieceCount);
  const fMaxX = new Int32Array(plan.pieceCount);
  const fMinY = new Int32Array(plan.pieceCount);
  const fMaxY = new Int32Array(plan.pieceCount);
  const fRepIdx = new Int32Array(plan.pieceCount).fill(-1);
  for (let i = 0; i < plan.pieceCount; i++) {
    const fg = plan.fragments[i]!;
    fMinX[i] = fg.minX;
    fMaxX[i] = fg.maxX;
    fMinY[i] = fg.minY;
    fMaxY[i] = fg.maxY;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (src.rgba[idx * 4 + 3]! === 0) continue;
      const oid = plan.fullOwnerMap[idx]!;
      if (oid < 0 || oid >= plan.pieceCount) continue;
      if (fRepIdx[oid]! < 0) fRepIdx[oid] = idx;
      if (x < fMinX[oid]!) fMinX[oid] = x;
      if (x > fMaxX[oid]!) fMaxX[oid] = x;
      if (y < fMinY[oid]!) fMinY[oid] = y;
      if (y > fMaxY[oid]!) fMaxY[oid] = y;
    }
  }

  for (const frag of plan.fragments) {
    const dstCx = frag.cx + (frag.targetX - frag.cx) * eased * spreadScale;
    const dstCy = frag.cy + (frag.targetY - frag.cy) * eased * spreadScale;
    const rotRad = params.spin * frag.spinDir * eased * DEG2RAD;
    const cosR = Math.cos(-rotRad);
    const sinR = Math.sin(-rotRad);
    const cosFwd = Math.cos(rotRad);
    const sinFwd = Math.sin(rotRad);

    const halfW = Math.max(frag.cx - fMinX[frag.id]!, fMaxX[frag.id]! - frag.cx) + 1;
    const halfH = Math.max(frag.cy - fMinY[frag.id]!, fMaxY[frag.id]! - frag.cy) + 1;
    const rad = Math.ceil(Math.hypot(halfW, halfH)) + 1;
    const x0 = Math.max(0, Math.floor(dstCx - rad));
    const x1 = Math.min(w - 1, Math.ceil(dstCx + rad));
    const y0 = Math.max(0, Math.floor(dstCy - rad));
    const y1 = Math.min(h - 1, Math.ceil(dstCy + rad));
    let written = 0;

    const writeFragPixel = (sIdx: number, sx: number, sy: number, dIdx: number): void => {
      out.copyPixelFullFrom(src, sIdx, dIdx);
      written++;
      if (out.normalOverride && Math.abs(rotRad) > 0.001) {
        const dp = dIdx * 4;
        if (out.normalOverride[dp + 3]! > 0) {
          const nx = (out.normalOverride[dp]! - 127.5) / 127.5;
          const nyUp = (out.normalOverride[dp + 1]! - 127.5) / 127.5;
          const rnx = nx * cosFwd + nyUp * sinFwd;
          const rny = -nx * sinFwd + nyUp * cosFwd;
          out.normalOverride[dp] = Math.max(0, Math.min(255, Math.round(rnx * 127.5 + 127.5)));
          out.normalOverride[dp + 1] = Math.max(0, Math.min(255, Math.round(rny * 127.5 + 127.5)));
        }
      }
      if (isDynamicSeam(src, plan, sIdx, sx, sy)) {
        decorateSeamPixel(out, dIdx, engrave, glow, params.crackColor);
      }
    };

    for (let dy = y0; dy <= y1; dy++) {
      const ry = dy - dstCy;
      for (let dx = x0; dx <= x1; dx++) {
        const rx = dx - dstCx;
        const sx = Math.round(frag.cx + rx * cosR - ry * sinR);
        const sy = Math.round(frag.cy + rx * sinR + ry * cosR);
        if (sx < 0 || sx >= w || sy < 0 || sy >= h) continue;
        const sIdx = sy * w + sx;
        if (plan.fullOwnerMap[sIdx]! !== frag.id) continue;
        if (src.rgba[sIdx * 4 + 3]! === 0) continue;
        writeFragPixel(sIdx, sx, sy, dy * w + dx);
      }
    }

    // 1px 極小破片が 45° 回転で格子中心を外した場合の保守的フォールバック（破片消失を防止）
    if (written === 0 && fRepIdx[frag.id]! >= 0) {
      const tx = Math.round(dstCx);
      const ty = Math.round(dstCy);
      if (tx >= 0 && tx < w && ty >= 0 && ty < h) {
        const rep = fRepIdx[frag.id]!;
        writeFragPixel(rep, rep % w, Math.floor(rep / w), ty * w + tx);
      }
    }
  }
  return out;
}

/** `--show-fracture` 監査用：5 段階進行スナップショットと破片 ID カラーマップを構築する。 */
export function buildFractureAuditData(
  nodeId: string,
  srcFrame0: PixelBuffer,
  plan: CompiledFracturePlan,
  baseParams: Omit<FractureFrameParams, "progress">,
): FractureAuditData {
  const stageProgress = [0, 0.15, 0.45, 0.75, 1.0] as const;
  const stageFrames = stageProgress.map((progress) =>
    renderFractureFrame(srcFrame0, plan, { ...baseParams, progress }),
  );
  const idMap = new PixelBuffer(plan.width, plan.height);
  let seamPixelCount = 0;
  for (let i = 0; i < plan.width * plan.height; i++) {
    const owner = plan.ownerMap[i]!;
    if (owner < 0) continue;
    const p4 = i * 4;
    if (plan.seamMask[i]) {
      seamPixelCount++;
      idMap.rgba[p4] = 255;
      idMap.rgba[p4 + 1] = 255;
      idMap.rgba[p4 + 2] = 255;
      idMap.rgba[p4 + 3] = 255;
    } else {
      const col = FRAGMENT_PALETTE[owner % FRAGMENT_PALETTE.length]!;
      idMap.rgba[p4] = col[0];
      idMap.rgba[p4 + 1] = col[1];
      idMap.rgba[p4 + 2] = col[2];
      idMap.rgba[p4 + 3] = 255;
    }
  }
  return {
    nodeId,
    pieceCount: plan.pieceCount,
    seamPixelCount,
    stageProgress,
    stageFrames,
    idMapBuffer: idMap,
  };
}
