// D1: q34 (+45°) 重なり最大化整列・行保護付きハル彫刻・2D チート残差抽出ヘルパー。
import type { PixelBuffer } from "./buffer";

export interface ProxyCheatPixel {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  a: number;
  rampId: number;
  height: number;
  emissive: number;
  specular: number;
  partId: number;
}

export interface Q34CarveResult {
  q34AlignedCx: number;
  voxelCount: number;
  cheatAdd: ProxyCheatPixel[];
  cheatOmitPixels: Array<{ x: number; y: number }>;
  proj45Area: number;
}

function isOpaqueAt(buf: PixelBuffer, x: number, y: number): boolean {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= buf.width || iy < 0 || iy >= buf.height) return false;
  return buf.rgba[(iy * buf.width + ix) * 4 + 3]! > 0;
}

/** q34 (+45°) を未彫刻ハル投影へ整列し、行保護付き彫刻と 2D 残差 (cheatAdd / cheatOmit) を抽出する。 */
export function carveAndExtractQ34Residuals(
  q34: PixelBuffer,
  q34RawCx: number,
  q34FootY: number,
  occ: Uint8Array,
  gx: number,
  gy: number,
  gz: number,
  originX: number,
  originY: number,
  originZ: number,
  initialVoxelCount: number,
): Q34CarveResult {
  const c45 = Math.SQRT1_2;
  const s45 = Math.SQRT1_2;
  const qTotal = q34.width * q34.height;
  let voxelCount = initialVoxelCount;

  // 1. 2D チートによる bbox 中心偏りを補正するため、未彫刻 45° 投影との重なり最大化 X オフセットを探索
  let bestDx = 0;
  let bestOverlap = -1;
  for (let dx = -4; dx <= 4; dx++) {
    let ov = 0;
    const seen = new Uint8Array(qTotal);
    for (let vy = 0; vy < gy; vy++) {
      const qy = Math.round(q34FootY + (vy - originY));
      if (qy < 0 || qy >= q34.height) continue;
      for (let vz = 0; vz < gz; vz++) {
        const wz = vz - originZ;
        for (let vx = 0; vx < gx; vx++) {
          if (!occ[(vy * gz + vz) * gx + vx]) continue;
          const qx = Math.round(q34RawCx + dx + ((vx - originX) * c45 + wz * s45));
          if (qx < 0 || qx >= q34.width) continue;
          const qi = qy * q34.width + qx;
          if (seen[qi]) continue;
          seen[qi] = 1;
          if (q34.rgba[qi * 4 + 3]! > 0) ov++;
        }
      }
    }
    if (ov > bestOverlap || (ov === bestOverlap && Math.abs(dx) < Math.abs(bestDx))) {
      bestOverlap = ov;
      bestDx = dx;
    }
  }
  const q34AlignedCx = q34RawCx + bestDx;

  // 2. 彫刻前 45° 2D 投影マスクを記録
  const preProj = new Uint8Array(qTotal);
  for (let vy = 0; vy < gy; vy++) {
    const qy = Math.round(q34FootY + (vy - originY));
    if (qy < 0 || qy >= q34.height) continue;
    for (let vz = 0; vz < gz; vz++) {
      const wz = vz - originZ;
      for (let vx = 0; vx < gx; vx++) {
        if (!occ[(vy * gz + vz) * gx + vx]) continue;
        const qx = Math.round(q34AlignedCx + ((vx - originX) * c45 + wz * s45));
        if (qx >= 0 && qx < q34.width) preProj[qy * q34.width + qx] = 1;
      }
    }
  }

  // 3. q34 外側へはみ出すボクセルを行最低 1 ボクセル保護＋全体 85% 保護で彫刻
  const toCarve: number[] = [];
  for (let vy = 0; vy < gy; vy++) {
    const qy = q34FootY + (vy - originY);
    const rowCarve: number[] = [];
    let rowTotal = 0;
    for (let vz = 0; vz < gz; vz++) {
      const wz = vz - originZ;
      for (let vx = 0; vx < gx; vx++) {
        const vIdx = (vy * gz + vz) * gx + vx;
        if (!occ[vIdx]) continue;
        rowTotal++;
        if (!isOpaqueAt(q34, q34AlignedCx + ((vx - originX) * c45 + wz * s45), qy)) {
          rowCarve.push(vIdx);
        }
      }
    }
    if (rowTotal > 0 && rowCarve.length < rowTotal) {
      for (const idx of rowCarve) toCarve.push(idx);
    }
  }
  if (toCarve.length < voxelCount * 0.85) {
    for (const idx of toCarve) occ[idx] = 0;
    voxelCount -= toCarve.length;
  }

  // 4. 彫刻後 45° 投影マスクと彫刻前投影から 2D 残差を抽出
  const postProj = new Uint8Array(qTotal);
  for (let vy = 0; vy < gy; vy++) {
    const qy = Math.round(q34FootY + (vy - originY));
    if (qy < 0 || qy >= q34.height) continue;
    for (let vz = 0; vz < gz; vz++) {
      const wz = vz - originZ;
      for (let vx = 0; vx < gx; vx++) {
        if (!occ[(vy * gz + vz) * gx + vx]) continue;
        const qx = Math.round(q34AlignedCx + ((vx - originX) * c45 + wz * s45));
        if (qx >= 0 && qx < q34.width) postProj[qy * q34.width + qx] = 1;
      }
    }
  }

  const cheatAdd: ProxyCheatPixel[] = [];
  const cheatOmitPixels: Array<{ x: number; y: number }> = [];
  let proj45Area = 0;
  for (let y = 0; y < q34.height; y++) {
    for (let x = 0; x < q34.width; x++) {
      const idx = y * q34.width + x;
      const p4 = idx * 4;
      const a = q34.rgba[p4 + 3]!;
      if (preProj[idx] === 1) proj45Area++;
      if (a > 0 && postProj[idx] === 0) {
        cheatAdd.push({
          x,
          y,
          r: q34.rgba[p4]!,
          g: q34.rgba[p4 + 1]!,
          b: q34.rgba[p4 + 2]!,
          a,
          rampId: q34.rampId[idx]!,
          height: q34.heightMap[idx]!,
          emissive: q34.emissiveMap[idx]!,
          specular: q34.specularMap[idx]!,
          partId: q34.partId ? q34.partId[idx]! : q34.layerId[idx]!,
        });
      } else if (a === 0 && preProj[idx] === 1) {
        cheatOmitPixels.push({ x, y });
      }
    }
  }

  return { q34AlignedCx, voxelCount, cheatAdd, cheatOmitPixels, proj45Area };
}
