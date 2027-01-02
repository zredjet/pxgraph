// E2: 空間バリュー予算＆構造省略ディレクター（Spatial Value Budget & Detail-LOD Director）。
// 純粋 TS・完全決定論・非破壊原則（カメラ非依存の基準調律・ワールド固定 LOD・空/地形分離・
// 静的パレット行分離離散輪郭・4 階調ノタン＆0px 歩行ちらつき監査を提供する）。

import { oklchToRgb, rgbToOklch } from "../graph/color";
import type { Issue, Rgba } from "../graph/types";
import { PixelBuffer } from "../render/buffer";
import {
  evaluateValueDirectorAudit as runValueAudit,
  renderNotanFrame,
} from "./valueAudit";
import {
  VALUE_BAND_TARGET_L,
  type CompiledValueDirector,
  type CompiledValueZone,
  type ValueDirectorAuditResult,
  type ValueDirectorRole,
  type ValueTemperature,
  type ValueWalkShimmerResult,
} from "./value-types";

export { renderNotanFrame };

const DX4 = [1, -1, 0, 0] as const;
const DY4 = [0, 0, 1, -1] as const;
const DX8 = [1, -1, 0, 0, 1, -1, 1, -1] as const;
const DY8 = [0, 0, 1, -1, 1, 1, -1, -1] as const;

export interface ValueLutZoneBuffers {
  readonly zoneId: Uint16Array;
  readonly bandOffset: Int8Array;
  readonly familyOverride: Int16Array;
}

function packRgb(r: number, g: number, b: number): number {
  return (r << 16) | (g << 8) | b;
}

function isPixelEmissive(src: PixelBuffer, emissive: PixelBuffer | null, idx: number): boolean {
  if (emissive) {
    const p4 = idx * 4;
    if (
      emissive.rgba[p4 + 3]! > 0 &&
      (emissive.rgba[p4]! > 12 || emissive.rgba[p4 + 1]! > 12 || emissive.rgba[p4 + 2]! > 12)
    ) {
      return true;
    }
  }
  return src.emissiveMap[idx]! > 12;
}

function applyZoneColorShift(r: number, g: number, b: number, band: 1 | 2 | 3 | 4, temp: ValueTemperature): [number, number, number] {
  // カメラ非依存の基準明度差（中立 0.50 基準）を用いてパンや遠方 1 タイル編集で全体が脈動しないようにする
  const targetL = VALUE_BAND_TARGET_L[band - 1]!;
  const deltaL = Math.max(-0.24, Math.min(0.24, (targetL - 0.5) * 0.65));
  if (Math.abs(deltaL) <= 0.015 && temp === "neutral") return [r, g, b];
  const [curL, curC, curH] = rgbToOklch(r, g, b);
  const nextL = Math.max(0.06, Math.min(0.95, curL + deltaL));
  let nextH = curH;
  let nextC = curC;
  if (temp === "cool") {
    nextH = curC < 0.02 ? 250 : curH + ((250 - curH + 540) % 360 - 180) * 0.16;
    nextC = Math.min(0.18, Math.max(curC, 0.025));
  } else if (temp === "warm") {
    nextH = curC < 0.02 ? 55 : curH + ((55 - curH + 540) % 360 - 180) * 0.16;
    nextC = Math.min(0.18, Math.max(curC, 0.025));
  }
  return oklchToRgb(nextL, nextC, nextH);
}

/** ワールド座標 `(wx, wy)` またはレイヤー種別に一致する最優先ゾーン（後宣言優先）を返す。 */
export function resolveValueZoneAt(
  director: CompiledValueDirector,
  wx: number,
  wy: number,
  tileSize: number,
  layer: "parallax" | "tilemap" | "foreground",
): CompiledValueZone | undefined {
  let matched: CompiledValueZone | undefined;
  const row = Math.floor(wy / Math.max(1, tileSize));
  for (const z of director.zones) {
    if (z.targetLayer && z.targetLayer !== layer) continue;
    if (!z.targetLayer && layer !== "tilemap") continue;
    if (z.rect) {
      const [rx, ry, rw, rh] = z.rect;
      if (wx < rx || wx >= rx + rw || wy < ry || wy >= ry + rh) continue;
    }
    if (z.tileRows) {
      if (row < z.tileRows[0] || row > z.tileRows[1]) continue;
    }
    matched = z;
  }
  return matched;
}

function dominantBlockPixel(
  src: PixelBuffer,
  normal: PixelBuffer | null,
  requireTerrain: boolean,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  emissive: PixelBuffer | null,
): number {
  const counts = new Map<number, { count: number; idx: number }>();
  const x0 = Math.max(0, bx);
  const y0 = Math.max(0, by);
  const x1 = Math.min(src.width, bx + bw);
  const y1 = Math.min(src.height, by + bh);
  let bestKey = -1;
  let bestCount = 0;
  let bestIdx = -1;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = y * src.width + x;
      const p4 = idx * 4;
      if (src.rgba[p4 + 3]! === 0 || isPixelEmissive(src, emissive, idx)) continue;
      if (requireTerrain && normal && normal.rgba[p4 + 3]! === 0) continue;
      const k = packRgb(src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!);
      const entry = counts.get(k);
      const c = entry ? entry.count + 1 : 1;
      if (!entry) counts.set(k, { count: 1, idx });
      else entry.count = c;
      if (c > bestCount || (c === bestCount && k < bestKey)) {
        bestCount = c;
        bestKey = k;
        bestIdx = entry ? entry.idx : idx;
      }
    }
  }
  return bestIdx;
}

function simplifyLocalNeighbor(
  src: PixelBuffer,
  normal: PixelBuffer | null,
  requireTerrain: boolean,
  emissive: PixelBuffer | null,
  x: number,
  y: number,
  lod: 1 | 2,
): number {
  const w = src.width;
  const h = src.height;
  const idx = y * w + x;
  const p4 = idx * 4;
  const selfKey = packRgb(src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!);
  const [selfL] = rgbToOklch(src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!);

  const counts = new Map<number, { count: number; idx: number; L: number }>();
  let same4 = 0;
  let valid4 = 0;
  for (let d = 0; d < 4; d++) {
    const nx = x + DX4[d]!;
    const ny = y + DY4[d]!;
    if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
    const ni = ny * w + nx;
    const np4 = ni * 4;
    if (src.rgba[np4 + 3]! === 0 || isPixelEmissive(src, emissive, ni)) continue;
    if (requireTerrain && normal && normal.rgba[np4 + 3]! === 0) continue;
    valid4++;
    const nk = packRgb(src.rgba[np4]!, src.rgba[np4 + 1]!, src.rgba[np4 + 2]!);
    if (nk === selfKey) same4++;
    const e = counts.get(nk);
    if (e) e.count++;
    else counts.set(nk, { count: 1, idx: ni, L: rgbToOklch(src.rgba[np4]!, src.rgba[np4 + 1]!, src.rgba[np4 + 2]!)[0] });
  }
  if (valid4 < 3) return -1;

  if (same4 === 0) {
    let bestIdx = -1;
    let bestCnt = 0;
    let bestKey = Infinity;
    for (const [k, v] of counts) {
      if (v.count >= 3 && (v.count > bestCnt || (v.count === bestCnt && k < bestKey))) {
        bestCnt = v.count;
        bestKey = k;
        bestIdx = v.idx;
      }
    }
    if (bestIdx >= 0) return bestIdx;
  }

  if (lod === 1 && valid4 === 4) {
    const lIdx = idx - 1;
    const rIdx = idx + 1;
    const uIdx = idx - w;
    const dIdx = idx + w;
    const lK = packRgb(src.rgba[lIdx * 4]!, src.rgba[lIdx * 4 + 1]!, src.rgba[lIdx * 4 + 2]!);
    const rK = packRgb(src.rgba[rIdx * 4]!, src.rgba[rIdx * 4 + 1]!, src.rgba[rIdx * 4 + 2]!);
    const uK = packRgb(src.rgba[uIdx * 4]!, src.rgba[uIdx * 4 + 1]!, src.rgba[uIdx * 4 + 2]!);
    const dK = packRgb(src.rgba[dIdx * 4]!, src.rgba[dIdx * 4 + 1]!, src.rgba[dIdx * 4 + 2]!);
    if (lK === rK && lK !== selfKey && (counts.get(lK)?.L ?? 0) > selfL + 0.08) return lIdx;
    if (uK === dK && uK !== selfKey && (counts.get(uK)?.L ?? 0) > selfL + 0.08) return uIdx;
  }
  return -1;
}

/** パララックス層へ局所 Detail-LOD＋バリュー/温度調律を適用（不変ソースをクローン・自発光候補除外）。 */
export function applyParallaxValueLod(
  src: PixelBuffer,
  director: CompiledValueDirector,
  tileSize: number,
): PixelBuffer {
  const hasParallaxZone = director.zones.some((z) => z.targetLayer === "parallax");
  if (!director.enabled || !hasParallaxZone) return src;
  const out = src.clone();
  const w = src.width;
  const h = src.height;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const z = resolveValueZoneAt(director, x, y, tileSize, "parallax");
      if (!z) continue;
      const idx = y * w + x;
      const p4 = idx * 4;
      if (src.rgba[p4 + 3]! === 0 || isPixelEmissive(src, null, idx)) continue;
      let r = src.rgba[p4]!;
      let g = src.rgba[p4 + 1]!;
      let b = src.rgba[p4 + 2]!;
      if (z.detailLod === 0) {
        const bx = (x >> 2) << 2;
        const by = (y >> 2) << 2;
        const best = dominantBlockPixel(src, null, false, bx, by, 4, 4, null);
        if (best >= 0) {
          const bp4 = best * 4;
          r = src.rgba[bp4]!;
          g = src.rgba[bp4 + 1]!;
          b = src.rgba[bp4 + 2]!;
        }
      } else if (z.detailLod === 1 || z.detailLod === 2) {
        const rep = simplifyLocalNeighbor(src, null, false, null, x, y, z.detailLod);
        if (rep >= 0) {
          const rp4 = rep * 4;
          r = src.rgba[rp4]!;
          g = src.rgba[rp4 + 1]!;
          b = src.rgba[rp4 + 2]!;
        }
      }
      const [nr, ng, nb] = applyZoneColorShift(r, g, b, z.valueBand, z.temperature);
      out.rgba[p4] = nr;
      out.rgba[p4 + 1] = ng;
      out.rgba[p4 + 2] = nb;
    }
  }
  return out;
}

/** 前景フレーミング層（targetLayer: "foreground"）へ Detail-LOD＋バリュー調律を適用（不変クローン）。 */
export function applyForegroundValueLod(
  src: PixelBuffer,
  director: CompiledValueDirector,
  tileSize: number,
): PixelBuffer {
  const hasFgZone = director.zones.some((z) => z.targetLayer === "foreground");
  if (!director.enabled || !hasFgZone) return src;
  const out = src.clone();
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const z = resolveValueZoneAt(director, x, y, tileSize, "foreground");
      if (!z) continue;
      const idx = y * src.width + x;
      const p4 = idx * 4;
      if (src.rgba[p4 + 3]! === 0 || isPixelEmissive(src, null, idx)) continue;
      const [nr, ng, nb] = applyZoneColorShift(src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!, z.valueBand, z.temperature);
      out.rgba[p4] = nr;
      out.rgba[p4 + 1] = ng;
      out.rgba[p4 + 2] = nb;
    }
  }
  return out;
}

/** 静的背景タイルマップ層へワールド固定 Detail-LOD（albedo + normal + specular 同期・空保護）を適用する。 */
export function applyTilemapDetailLod(
  albedo: PixelBuffer,
  normal: PixelBuffer,
  specular: PixelBuffer,
  emissive: PixelBuffer,
  director: CompiledValueDirector,
  camX: number,
  camY: number,
  tileSize: number,
): number {
  if (!director.enabled) return 0;
  const srcA = albedo.clone();
  const srcN = normal.clone();
  const srcS = specular.clone();
  const w = albedo.width;
  const h = albedo.height;
  let modified = 0;

  for (let y = 0; y < h; y++) {
    const wy = y + camY;
    for (let x = 0; x < w; x++) {
      const wx = x + camX;
      const idx = y * w + x;
      const p4 = idx * 4;
      // タイル実画素のみ対象（空・パララックスの normal.a === 0 は一切汚さない）
      if (srcA.rgba[p4 + 3]! === 0 || srcN.rgba[p4 + 3]! === 0 || isPixelEmissive(srcA, emissive, idx)) continue;
      const z = resolveValueZoneAt(director, wx, wy, tileSize, "tilemap");
      if (!z || z.detailLod >= 3) continue;

      let repIdx = -1;
      if (z.detailLod === 0) {
        const bWx = Math.floor(wx / 4) * 4;
        const bWy = Math.floor(wy / 4) * 4;
        repIdx = dominantBlockPixel(srcA, srcN, true, bWx - camX, bWy - camY, 4, 4, emissive);
      } else if (z.detailLod === 1 || z.detailLod === 2) {
        repIdx = simplifyLocalNeighbor(srcA, srcN, true, emissive, x, y, z.detailLod);
      }

      if (repIdx >= 0 && repIdx !== idx) {
        const rp4 = repIdx * 4;
        const changed =
          srcA.rgba[rp4] !== albedo.rgba[p4] ||
          srcA.rgba[rp4 + 1] !== albedo.rgba[p4 + 1] ||
          srcA.rgba[rp4 + 2] !== albedo.rgba[p4 + 2] ||
          srcN.rgba[rp4] !== normal.rgba[p4] ||
          srcN.rgba[rp4 + 1] !== normal.rgba[p4 + 1] ||
          srcN.rgba[rp4 + 2] !== normal.rgba[p4 + 2] ||
          srcS.rgba[rp4] !== specular.rgba[p4];
        if (changed) {
          albedo.rgba[p4] = srcA.rgba[rp4]!;
          albedo.rgba[p4 + 1] = srcA.rgba[rp4 + 1]!;
          albedo.rgba[p4 + 2] = srcA.rgba[rp4 + 2]!;
          normal.rgba[p4] = srcN.rgba[rp4]!;
          normal.rgba[p4 + 1] = srcN.rgba[rp4 + 1]!;
          normal.rgba[p4 + 2] = srcN.rgba[rp4 + 2]!;
          normal.rgba[p4 + 3] = srcN.rgba[rp4 + 3]!;
          specular.rgba[p4] = srcS.rgba[rp4]!;
          specular.rgba[p4 + 1] = srcS.rgba[rp4 + 1]!;
          specular.rgba[p4 + 2] = srcS.rgba[rp4 + 2]!;
          specular.rgba[p4 + 3] = srcS.rgba[rp4 + 3]!;
          modified++;
        }
      }
    }
  }
  return modified;
}

function pickLutFamilyIndexForTemp(
  temp: ValueTemperature,
  explicitFamily: string | undefined,
  familyNames: readonly string[] | undefined,
  familyTints: ReadonlyMap<string, Rgba> | undefined,
): number {
  if (!familyNames || familyNames.length === 0) return -1;
  if (explicitFamily) {
    const idx = familyNames.indexOf(explicitFamily);
    if (idx >= 0) return idx;
  }
  if (temp === "neutral" || !familyTints) return -1;
  let bestIdx = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < familyNames.length; i++) {
    const tint = familyTints.get(familyNames[i]!);
    if (!tint) continue;
    const warmth = (tint[0] - tint[2]) / 255;
    const score = temp === "warm" ? warmth : -warmth;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestScore > 0.05 ? bestIdx : -1;
}

/** 静的背景タイル層へカメラ非依存の OKLCH バリュー＆温度調律を適用し、LUT モード用ゾーンマップを返す。 */
export function applyBackgroundValueTuning(
  albedo: PixelBuffer,
  normal: PixelBuffer,
  emissive: PixelBuffer,
  director: CompiledValueDirector,
  camX: number,
  camY: number,
  tileSize: number,
  isLutMode: boolean,
  lutFamilyNames?: readonly string[],
  lutFamilyTints?: ReadonlyMap<string, Rgba>,
): ValueLutZoneBuffers {
  const w = albedo.width;
  const h = albedo.height;
  const total = w * h;
  const zoneId = new Uint16Array(total);
  const bandOffset = new Int8Array(total);
  const familyOverride = new Int16Array(total).fill(-1);
  if (!director.enabled) return { zoneId, bandOffset, familyOverride };

  for (let y = 0; y < h; y++) {
    const wy = y + camY;
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p4 = idx * 4;
      // タイル実画素のみ調律（空・パララックス・自発光は保護）
      if (albedo.rgba[p4 + 3]! === 0 || normal.rgba[p4 + 3]! === 0 || isPixelEmissive(albedo, emissive, idx)) continue;
      const z = resolveValueZoneAt(director, x + camX, wy, tileSize, "tilemap");
      if (!z) continue;
      zoneId[idx] = z.zoneIndex;
      const targetL = VALUE_BAND_TARGET_L[z.valueBand - 1]!;
      const deltaL = (targetL - 0.5) * 0.72;

      if (isLutMode) {
        bandOffset[idx] = Math.max(-2, Math.min(2, Math.round(deltaL / 0.14)));
        familyOverride[idx] = pickLutFamilyIndexForTemp(z.temperature, z.lutFamily, lutFamilyNames, lutFamilyTints);
      } else {
        const [nr, ng, nb] = applyZoneColorShift(albedo.rgba[p4]!, albedo.rgba[p4 + 1]!, albedo.rgba[p4 + 2]!, z.valueBand, z.temperature);
        albedo.rgba[p4] = nr;
        albedo.rgba[p4 + 1] = ng;
        albedo.rgba[p4 + 2] = nb;
      }
    }
  }
  return { zoneId, bandOffset, familyOverride };
}

/**
 * エンティティ単位の離散パレット行輪郭分類（コピーオンライト・静的クラス 1=core / 2=body 出力）。
 * `@pxgraph/runtime` の `applyPxDiscreteOutlineRgba` と全状態（normal / lost / silhouette / crowded）で 1px 完全一致。
 */
export function applyDiscreteEntityOutline(
  srcA: PixelBuffer,
  srcN: PixelBuffer,
  srcE: PixelBuffer,
  srcS: PixelBuffer,
  entityId: string,
  centerWx: number,
  centerWy: number,
  allEntityCenters: ReadonlyArray<{ id: string; wx: number; wy: number }>,
  director: CompiledValueDirector,
  tileSize: number,
): {
  albedo: PixelBuffer;
  normal: PixelBuffer;
  emissive: PixelBuffer;
  specular: PixelBuffer;
  outlineClass: PixelBuffer;
} {
  const w = srcA.width;
  const h = srcA.height;
  const outlineClass = new PixelBuffer(w, h);
  const policy = director.outlinePolicy;
  if (!director.enabled || !policy) {
    return { albedo: srcA, normal: srcN, emissive: srcE, specular: srcS, outlineClass };
  }

  const zone = resolveValueZoneAt(director, centerWx, centerWy, tileSize, "tilemap");
  const zoneMode = zone?.outlineZone ?? "normal";
  const isLeader = policy.leaderIds.includes(entityId);
  let crowded = false;
  if (!isLeader && policy.crowdMode === "merge" && policy.crowdRadiusPx > 0) {
    for (const other of allEntityCenters) {
      if (other.id === entityId) continue;
      if (Math.hypot(other.wx - centerWx, other.wy - centerWy) <= policy.crowdRadiusPx) {
        crowded = true;
        break;
      }
    }
  }

  const coreSet = new Set(policy.coreParts);
  const pidToName = srcA.partNames;
  const outA = srcA.clone();
  const outN = srcN.clone();
  const outE = srcE.clone();
  const outS = srcS.clone();

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p4 = idx * 4;
      if (srcA.rgba[p4 + 3]! === 0) continue;

      let touchesTrans = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      let isCore = false;
      if (srcA.partId && pidToName) {
        const selfName = pidToName.get(srcA.partId[idx]!) ?? "";
        if (selfName && coreSet.has(selfName)) isCore = true;
      }
      let innerBrightNeighbor = false;
      const [selfL] = rgbToOklch(srcA.rgba[p4]!, srcA.rgba[p4 + 1]!, srcA.rgba[p4 + 2]!);
      // 8 近傍で角画素の連結輪郭も正しく検出・全 4 近傍から core 判定（方向バイアスなし）
      for (let d = 0; d < 8; d++) {
        const nx = x + DX8[d]!;
        const ny = y + DY8[d]!;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) {
          if (d < 4) touchesTrans = true;
          continue;
        }
        const ni = ny * w + nx;
        const np4 = ni * 4;
        if (srcA.rgba[np4 + 3]! === 0) {
          if (d < 4) touchesTrans = true;
        } else {
          const [nL] = rgbToOklch(srcA.rgba[np4]!, srcA.rgba[np4 + 1]!, srcA.rgba[np4 + 2]!);
          if (nL > selfL + 0.1) innerBrightNeighbor = true;
          if (d < 4 && srcA.partId && pidToName) {
            const nName = pidToName.get(srcA.partId[ni]!) ?? "";
            if (nName && coreSet.has(nName)) isCore = true;
          }
        }
      }
      if (!touchesTrans || !innerBrightNeighbor || selfL > 0.36) continue;

      // 静的クラス（1=core, 2=body）を出力し、ランタイム側で crowded / lost / silhouette を自由に動的切替可能にする
      const cls = isCore ? 1 : 2;
      outlineClass.rgba[p4] = cls;
      outlineClass.rgba[p4 + 1] = cls === 1 ? 255 : 160;
      outlineClass.rgba[p4 + 2] = cls === 1 ? 80 : 220;
      outlineClass.rgba[p4 + 3] = 255;

      if (cls === 1) continue;
      if (crowded || (zoneMode === "lost" && policy.bodyInLostZone === "hide")) {
        outA.rgba[p4 + 3] = 0;
        outN.rgba[p4 + 3] = 0;
        outE.rgba[p4 + 3] = 0;
        outS.rgba[p4 + 3] = 0;
      } else if (zoneMode === "lost" && policy.bodyInLostZone === "darken") {
        outA.rgba[p4] = Math.round(outA.rgba[p4]! * 0.65);
        outA.rgba[p4 + 1] = Math.round(outA.rgba[p4 + 1]! * 0.65);
        outA.rgba[p4 + 2] = Math.round(outA.rgba[p4 + 2]! * 0.65);
      } else if (zoneMode === "silhouette") {
        outA.rgba[p4] = Math.round(outA.rgba[p4]! * 0.5);
        outA.rgba[p4 + 1] = Math.round(outA.rgba[p4 + 1]! * 0.5);
        outA.rgba[p4 + 2] = Math.round(outA.rgba[p4 + 2]! * 0.5);
      }
    }
  }

  return { albedo: outA, normal: outN, emissive: outE, specular: outS, outlineClass };
}

/** 空間バリュー監査レポート・ノタン・違反ヒートマップ・ゾーン図・警告を構築する。 */
export function evaluateValueDirectorAudit(
  finalFrames: readonly PixelBuffer[],
  director: CompiledValueDirector,
  entityBoxes: ReadonlyArray<{ id: string; role: ValueDirectorRole; dx: number; dy: number; w: number; h: number }>,
  camX: number,
  camY: number,
  tileSize: number,
  lodModifiedPixels: number,
  walkShimmer: ValueWalkShimmerResult | undefined,
  outlineClassFrames: PixelBuffer[] | undefined,
  issues: Issue[],
  entityOwnerMask0?: Int16Array,
  terrainMask0?: Uint8Array,
): ValueDirectorAuditResult {
  return runValueAudit(
    finalFrames,
    director,
    entityBoxes,
    camX,
    camY,
    tileSize,
    lodModifiedPixels,
    walkShimmer,
    outlineClassFrames,
    issues,
    resolveValueZoneAt,
    entityOwnerMask0,
    terrainMask0,
  );
}
