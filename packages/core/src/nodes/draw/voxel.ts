// Phase 14: `draw.voxel` — 純粋 CPU 宣言的 3D ボクセル／プリミティブ投影ラスタライザ。
// 解析的レイ・プリミティブ交差＋CSG 減算（subtract）により、任意角度回転でも穴あき・半透明ゼロで
// パレットランプ厳守の立体ピクセルアートと実 3D 法線マップ（normalOverride）を同時生成する。

import type { Rgba, Vec3, VoxelPatternKind } from "../../graph/types";
import { DITHER_MODES, PixelBuffer, ditherThreshold, type DitherMode } from "../../render/buffer";
import { defineNode, p, type ResolvedVoxelShape } from "../define";

export const VOXEL_PATTERN_KINDS: readonly VoxelPatternKind[] = [
  "none",
  "panel",
  "rivets",
  "stripes",
  "checker",
  "brick",
  "vent",
] as const;

const DEG2RAD = Math.PI / 180;

export interface Mat3 {
  // 行優先 3x3 行列
  m00: number; m01: number; m02: number;
  m10: number; m11: number; m12: number;
  m20: number; m21: number; m22: number;
}

export function eulerMat3(rxDeg: number, ryDeg: number, rzDeg: number): Mat3 {
  const rx = rxDeg * DEG2RAD;
  const ry = ryDeg * DEG2RAD;
  const rz = rzDeg * DEG2RAD;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  // R = Rz * Ry * Rx
  return {
    m00: cz * cy,
    m01: cz * sy * sx - sz * cx,
    m02: cz * sy * cx + sz * sx,
    m10: sz * cy,
    m11: sz * sy * sx + cz * cx,
    m12: sz * sy * cx - cz * sx,
    m20: -sy,
    m21: cy * sx,
    m22: cy * cx,
  };
}

export function mulMat3Vec(m: Mat3, v: Vec3): Vec3 {
  return [
    m.m00 * v[0] + m.m01 * v[1] + m.m02 * v[2],
    m.m10 * v[0] + m.m11 * v[1] + m.m12 * v[2],
    m.m20 * v[0] + m.m21 * v[1] + m.m22 * v[2],
  ];
}

export function mulMat3TVec(m: Mat3, v: Vec3): Vec3 {
  return [
    m.m00 * v[0] + m.m10 * v[1] + m.m20 * v[2],
    m.m01 * v[0] + m.m11 * v[1] + m.m21 * v[2],
    m.m02 * v[0] + m.m12 * v[1] + m.m22 * v[2],
  ];
}

export interface PreparedVoxelShape {
  readonly shape: ResolvedVoxelShape;
  readonly index: number;
  readonly pos: Vec3;
  readonly half: Vec3;
  readonly rotMat: Mat3;
}

export function prepareVoxelShapes(shapes: readonly ResolvedVoxelShape[]): PreparedVoxelShape[] {
  return shapes.map((shape, index) => ({
    shape,
    index,
    pos: shape.pos,
    half: [Math.max(0.05, Math.abs(shape.size[0]) * 0.5), Math.max(0.05, Math.abs(shape.size[1]) * 0.5), Math.max(0.05, Math.abs(shape.size[2]) * 0.5)],
    rotMat: eulerMat3(shape.rot[0], shape.rot[1], shape.rot[2]),
  }));
}

export interface RaySpanHit {
  t0: number;
  t1: number;
  n0: Vec3; // ワールド空間の入口法線
  n1: Vec3; // ワールド空間の出口法線（外向き）
  edge0: number; // 0..1: 面の端（角・エッジ）への近さ
  edge1: number;
  prep: PreparedVoxelShape;
}

/** 単位空間 [-1..1]^3（半径 1）で解析的レイ・プリミティブ区間交差を行う。 */
function intersectUnitPrimitive(
  kind: ResolvedVoxelShape["kind"],
  ro: Vec3,
  rd: Vec3,
): { t0: number; t1: number; n0: Vec3; n1: Vec3; edge0: number; edge1: number } | null {
  const ox = ro[0], oy = ro[1], oz = ro[2];
  const dx = rd[0], dy = rd[1], dz = rd[2];

  if (kind === "box") {
    let tmin = -1e9;
    let tmax = 1e9;
    let n0: Vec3 = [0, 0, 1];
    let n1: Vec3 = [0, 0, -1];

    const axes: Array<[number, number, Vec3, Vec3]> = [
      [ox, dx, [-1, 0, 0], [1, 0, 0]],
      [oy, dy, [0, -1, 0], [0, 1, 0]],
      [oz, dz, [0, 0, -1], [0, 0, 1]],
    ];
    for (const [o, d, negN, posN] of axes) {
      if (Math.abs(d) < 1e-8) {
        if (o < -1 || o > 1) return null;
      } else {
        const inv = 1 / d;
        let ta = (-1 - o) * inv;
        let tb = (1 - o) * inv;
        let na = negN;
        let nb = posN;
        if (ta > tb) {
          const tmp = ta; ta = tb; tb = tmp;
          const tn = na; na = nb; nb = tn;
        }
        if (ta > tmin) {
          tmin = ta;
          n0 = na;
        }
        if (tb < tmax) {
          tmax = tb;
          n1 = nb;
        }
        if (tmin > tmax) return null;
      }
    }
    const edgeAt = (t: number): number => {
      const px = Math.abs(ox + dx * t);
      const py = Math.abs(oy + dy * t);
      const pz = Math.abs(oz + dz * t);
      // 3 座標のうち 2 番目に大きい値が 1 に近いほど稜線（エッジ）に近い
      const sorted = [px, py, pz].sort((a, b) => a - b);
      return Math.max(0, Math.min(1, (sorted[1]! - 0.72) / 0.28));
    };
    return { t0: tmin, t1: tmax, n0, n1, edge0: edgeAt(tmin), edge1: edgeAt(tmax) };
  }

  if (kind === "sphere") {
    const a = dx * dx + dy * dy + dz * dz;
    const b = ox * dx + oy * dy + oz * dz;
    const c = ox * ox + oy * oy + oz * oz - 1;
    const disc = b * b - a * c;
    if (disc < 0 || a < 1e-12) return null;
    const sq = Math.sqrt(disc);
    const t0 = (-b - sq) / a;
    const t1 = (-b + sq) / a;
    const p0: Vec3 = [ox + dx * t0, oy + dy * t0, oz + dz * t0];
    const p1: Vec3 = [ox + dx * t1, oy + dy * t1, oz + dz * t1];
    return { t0, t1, n0: p0, n1: p1, edge0: 0, edge1: 0 };
  }

  if (kind === "cylinder") {
    // Y 軸円柱: x^2 + z^2 <= 1, y in [-1, 1]
    const a = dx * dx + dz * dz;
    const b = ox * dx + oz * dz;
    const c = ox * ox + oz * oz - 1;
    let tSide0 = -1e9;
    let tSide1 = 1e9;
    if (a > 1e-10) {
      const disc = b * b - a * c;
      if (disc < 0) return null;
      const sq = Math.sqrt(disc);
      tSide0 = (-b - sq) / a;
      tSide1 = (-b + sq) / a;
    } else if (c > 0) {
      return null;
    }

    let tCap0 = -1e9;
    let tCap1 = 1e9;
    let nCap0: Vec3 = [0, -1, 0];
    let nCap1: Vec3 = [0, 1, 0];
    if (Math.abs(dy) < 1e-8) {
      if (oy < -1 || oy > 1) return null;
    } else {
      const ta = (-1 - oy) / dy;
      const tb = (1 - oy) / dy;
      if (ta <= tb) {
        tCap0 = ta; tCap1 = tb;
        nCap0 = [0, -1, 0]; nCap1 = [0, 1, 0];
      } else {
        tCap0 = tb; tCap1 = ta;
        nCap0 = [0, 1, 0]; nCap1 = [0, -1, 0];
      }
    }

    const t0 = Math.max(tSide0, tCap0);
    const t1 = Math.min(tSide1, tCap1);
    if (t0 > t1) return null;
    const n0: Vec3 = tSide0 >= tCap0 ? [ox + dx * t0, 0, oz + dz * t0] : nCap0;
    const n1: Vec3 = tSide1 <= tCap1 ? [ox + dx * t1, 0, oz + dz * t1] : nCap1;
    const edgeAt = (t: number): number => {
      const r = Math.hypot(ox + dx * t, oz + dz * t);
      const ay = Math.abs(oy + dy * t);
      return Math.max(0, Math.min(1, (Math.min(r, ay) - 0.78) / 0.22));
    };
    return { t0, t1, n0, n1, edge0: edgeAt(t0), edge1: edgeAt(t1) };
  }

  if (kind === "pyramid") {
    // 四角錐: 底面 y=-1 ([-1..1]x[-1..1]), 頂点 (0, 1, 0) -> 5 半空間交差
    // 側面法線: (±2, 1, 0) / (0, 1, ±2) with plane dot(n, p) <= 1
    const planes: ReadonlyArray<[number, number, number, number]> = [
      [0, -1, 0, 1], // -y <= 1 -> y >= -1
      [2, 1, 0, 1],  // 2x + y <= 1
      [-2, 1, 0, 1], // -2x + y <= 1
      [0, 1, 2, 1],  // 2z + y <= 1
      [0, 1, -2, 1], // -2z + y <= 1
    ];
    let tmin = -1e9;
    let tmax = 1e9;
    let n0: Vec3 = [0, 1, 0];
    let n1: Vec3 = [0, -1, 0];
    for (const [nx, ny, nz, dVal] of planes) {
      const denom = nx * dx + ny * dy + nz * dz;
      const num = dVal - (nx * ox + ny * oy + nz * oz);
      if (Math.abs(denom) < 1e-8) {
        if (num < 0) return null;
      } else {
        const t = num / denom;
        if (denom < 0) {
          if (t > tmin) {
            tmin = t;
            n0 = [nx, ny, nz];
          }
        } else {
          if (t < tmax) {
            tmax = t;
            n1 = [nx, ny, nz];
          }
        }
        if (tmin > tmax) return null;
      }
    }
    return { t0: tmin, t1: tmax, n0, n1, edge0: 0.2, edge1: 0.2 };
  }

  // cone: 頂点 (0, 1, 0), 底面 y=-1 半径 1 -> x^2 + z^2 <= ((1 - y)/2)^2, y in [-1, 1]
  // 簡潔かつ堅牢な 2 次曲線交差 + 底面キャップ
  const k = 0.5; // radius = k * (1 - y)
  const k2 = k * k;
  const qy = 1 - oy;
  const a = dx * dx + dz * dz - k2 * dy * dy;
  const b = ox * dx + oz * dz + k2 * qy * dy;
  const c = ox * ox + oz * oz - k2 * qy * qy;
  const candTs: Array<{ t: number; n: Vec3 }> = [];

  if (Math.abs(a) > 1e-10) {
    const disc = b * b - a * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      for (const t of [(-b - sq) / a, (-b + sq) / a]) {
        const py = oy + dy * t;
        if (py >= -1 - 1e-5 && py <= 1 + 1e-5) {
          const px = ox + dx * t;
          const pz = oz + dz * t;
          const r = Math.hypot(px, pz);
          candTs.push({ t, n: r > 1e-6 ? [px / r, k, pz / r] : [0, 1, 0] });
        }
      }
    }
  } else if (Math.abs(b) > 1e-10) {
    const t = -c / (2 * b);
    const py = oy + dy * t;
    if (py >= -1 - 1e-5 && py <= 1 + 1e-5) {
      const px = ox + dx * t;
      const pz = oz + dz * t;
      const r = Math.hypot(px, pz);
      candTs.push({ t, n: r > 1e-6 ? [px / r, k, pz / r] : [0, 1, 0] });
    }
  }
  // 底面キャップ y = -1
  if (Math.abs(dy) > 1e-8) {
    const tb = (-1 - oy) / dy;
    const px = ox + dx * tb;
    const pz = oz + dz * tb;
    if (px * px + pz * pz <= 1 + 1e-5) {
      candTs.push({ t: tb, n: [0, -1, 0] });
    }
  }
  if (candTs.length < 2) return null;
  candTs.sort((u, v) => u.t - v.t);
  const first = candTs[0]!;
  const last = candTs[candTs.length - 1]!;
  if (last.t - first.t < 1e-6) return null;
  return { t0: first.t, t1: last.t, n0: first.n, n1: last.n, edge0: 0, edge1: 0 };
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** ワールド座標のレイ (ro, rd) と準備済み 3D 形状の交差区間を求める。 */
export function intersectPreparedShape(ro: Vec3, rd: Vec3, prep: PreparedVoxelShape): RaySpanHit | null {
  // ワールド -> 形状ローカル空間
  const rel: Vec3 = [ro[0] - prep.pos[0], ro[1] - prep.pos[1], ro[2] - prep.pos[2]];
  const rotO = mulMat3TVec(prep.rotMat, rel);
  const rotD = mulMat3TVec(prep.rotMat, rd);
  const hx = prep.half[0], hy = prep.half[1], hz = prep.half[2];
  const localO: Vec3 = [rotO[0] / hx, rotO[1] / hy, rotO[2] / hz];
  const localD: Vec3 = [rotD[0] / hx, rotD[1] / hy, rotD[2] / hz];

  const hit = intersectUnitPrimitive(prep.shape.kind, localO, localD);
  if (!hit) return null;

  // 単位空間法線 -> スケール逆転置 -> ワールド空間へ回転
  const unscaleN = (n: Vec3): Vec3 => normalize3(mulMat3Vec(prep.rotMat, [n[0] / hx, n[1] / hy, n[2] / hz]));
  return {
    t0: hit.t0,
    t1: hit.t1,
    n0: unscaleN(hit.n0),
    n1: unscaleN(hit.n1),
    edge0: hit.edge0,
    edge1: hit.edge1,
    prep,
  };
}

/** ワールド座標の 1 点 p が準備済み 3D 形状の内部にあるか判定する（pixel.stack スライス生成用）。 */
export function pointInsidePreparedShape(pWorld: Vec3, prep: PreparedVoxelShape): { inside: boolean; normal: Vec3 } {
  const rel: Vec3 = [pWorld[0] - prep.pos[0], pWorld[1] - prep.pos[1], pWorld[2] - prep.pos[2]];
  const rotP = mulMat3TVec(prep.rotMat, rel);
  const lx = rotP[0] / prep.half[0];
  const ly = rotP[1] / prep.half[1];
  const lz = rotP[2] / prep.half[2];

  let inside = false;
  let ln: Vec3 = [0, 1, 0];
  const kind = prep.shape.kind;
  if (kind === "box") {
    inside = Math.abs(lx) <= 1 && Math.abs(ly) <= 1 && Math.abs(lz) <= 1;
    if (inside) {
      const ax = Math.abs(lx), ay = Math.abs(ly), az = Math.abs(lz);
      if (ay >= ax && ay >= az) ln = [0, ly >= 0 ? 1 : -1, 0];
      else if (ax >= az) ln = [lx >= 0 ? 1 : -1, 0, 0];
      else ln = [0, 0, lz >= 0 ? 1 : -1];
    }
  } else if (kind === "sphere") {
    inside = lx * lx + ly * ly + lz * lz <= 1;
    ln = [lx, ly, lz];
  } else if (kind === "cylinder") {
    const r2 = lx * lx + lz * lz;
    inside = r2 <= 1 && Math.abs(ly) <= 1;
    if (inside) {
      ln = Math.abs(ly) > Math.sqrt(r2) ? [0, ly >= 0 ? 1 : -1, 0] : [lx, 0, lz];
    }
  } else if (kind === "cone") {
    const lim = 0.5 * (1 - ly);
    inside = ly >= -1 && ly <= 1 && lx * lx + lz * lz <= lim * lim;
    if (inside) {
      ln = ly < -0.92 ? [0, -1, 0] : [lx, 0.5, lz];
    }
  } else {
    // pyramid
    const lim = 0.5 * (1 - ly);
    inside = ly >= -1 && ly <= 1 && Math.abs(lx) <= lim && Math.abs(lz) <= lim;
    if (inside) {
      if (ly < -0.92) ln = [0, -1, 0];
      else if (Math.abs(lx) >= Math.abs(lz)) ln = [lx >= 0 ? 2 : -2, 1, 0];
      else ln = [0, 1, lz >= 0 ? 2 : -2];
    }
  }
  if (!inside) return { inside: false, normal: [0, 1, 0] };
  return { inside: true, normal: normalize3(mulMat3Vec(prep.rotMat, [ln[0] / prep.half[0], ln[1] / prep.half[1], ln[2] / prep.half[2]])) };
}

/** 加算区間群から減算区間群を差し引き、minT 以降で最も手前（t 最小）の可視表面ヒットを返す。 */
export function resolveCsgRayHit(
  ro: Vec3,
  rd: Vec3,
  prepared: readonly PreparedVoxelShape[],
  minT = -Infinity,
): { t: number; normal: Vec3; edge: number; prep: PreparedVoxelShape } | null {
  interface Segment {
    t0: number;
    t1: number;
    n0: Vec3;
    n1: Vec3;
    edge0: number;
    edge1: number;
    prep: PreparedVoxelShape;
  }

  let solids: Segment[] = [];
  const cuts: RaySpanHit[] = [];

  for (const prep of prepared) {
    const hit = intersectPreparedShape(ro, rd, prep);
    if (!hit) continue;
    if (prep.shape.subtract) cuts.push(hit);
    else solids.push(hit);
  }
  if (solids.length === 0) return null;

  for (const cut of cuts) {
    const next: Segment[] = [];
    for (const s of solids) {
      if (cut.t1 <= s.t0 || cut.t0 >= s.t1) {
        next.push(s);
      } else {
        if (s.t0 < cut.t0) {
          next.push({
            t0: s.t0,
            t1: cut.t0,
            n0: s.n0,
            n1: [-cut.n0[0], -cut.n0[1], -cut.n0[2]],
            edge0: s.edge0,
            edge1: cut.edge0,
            prep: s.prep,
          });
        }
        if (cut.t1 < s.t1) {
          // くり抜かれた内壁面（減算形状の出口面の法線を反転）
          next.push({
            t0: cut.t1,
            t1: s.t1,
            n0: [-cut.n1[0], -cut.n1[1], -cut.n1[2]],
            n1: s.n1,
            edge0: cut.edge1,
            edge1: s.edge1,
            prep: s.prep,
          });
        }
      }
    }
    solids = next;
    if (solids.length === 0) return null;
  }

  let best: Segment | null = null;
  let bestT = Infinity;
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i]!;
    if (s.t1 <= minT) continue;
    const hitT = s.t0 < minT ? minT : s.t0;
    if (
      !best ||
      hitT < bestT - 1e-6 ||
      (Math.abs(hitT - bestT) <= 1e-6 && s.prep.index > best.prep.index)
    ) {
      best = s;
      bestT = hitT;
    }
  }
  if (!best) return null;
  return { t: bestT, normal: best.n0, edge: best.edge0, prep: best.prep };
}

/** Phase 19: 3D ヒット点の形状ローカル UV 座標から、回転に完全追従する表面模様の明暗差分を返す。 */
function evalVoxelSurfacePattern(
  pWorld: Vec3,
  worldNormal: Vec3,
  prep: PreparedVoxelShape,
): number {
  const pat = prep.shape.pattern;
  if (pat === "none") return 0;

  const rel: Vec3 = [pWorld[0] - prep.pos[0], pWorld[1] - prep.pos[1], pWorld[2] - prep.pos[2]];
  const rp = mulMat3TVec(prep.rotMat, rel);
  const rn = mulMat3TVec(prep.rotMat, worldNormal);
  const hx = prep.half[0];
  const hy = prep.half[1];
  const hz = prep.half[2];
  const sc = prep.shape.patternScale;

  let u: number;
  let v: number;
  let uh: number;
  let vh: number;

  if (prep.shape.kind === "cylinder" || prep.shape.kind === "cone") {
    if (Math.abs(rn[1]) > 0.72) {
      u = rp[0];
      v = rp[2];
      uh = hx;
      vh = hz;
    } else {
      const avgR = (hx + hz) * 0.5;
      u = Math.atan2(rp[2], rp[0]) * avgR;
      v = rp[1];
      uh = Math.PI * avgR;
      vh = hy;
    }
  } else if (prep.shape.kind === "sphere") {
    const avgR = (hx + hy + hz) / 3;
    u = Math.atan2(rp[2], rp[0]) * avgR;
    v = Math.asin(Math.max(-1, Math.min(1, rp[1] / hy))) * avgR;
    uh = Math.PI * avgR;
    vh = Math.PI * 0.5 * avgR;
  } else {
    // box / pyramid: 最大法線成分の面へボクセル実寸で投影
    const ax = Math.abs(rn[0]);
    const ay = Math.abs(rn[1]);
    const az = Math.abs(rn[2]);
    if (ay >= ax && ay >= az) {
      u = rp[0];
      v = rp[2];
      uh = hx;
      vh = hz;
    } else if (ax >= az) {
      u = rp[2];
      v = rp[1];
      uh = hz;
      vh = hy;
    } else {
      u = rp[0];
      v = rp[1];
      uh = hx;
      vh = hy;
    }
  }

  const su = u * sc;
  const sv = v * sc;
  const distEdgeU = Math.max(0, uh - Math.abs(u));
  const distEdgeV = Math.max(0, vh - Math.abs(v));
  const minEdge = Math.min(distEdgeU, distEdgeV);

  if (pat === "panel") {
    // 装甲パネルの枠溝（-0.26）と内側 1 ボクセルのキャッチライト（+0.12）＋中央分割溝
    const borderGroove = minEdge >= 0.65 && minEdge <= 1.45;
    const midGroove = (uh >= 4.5 && Math.abs(u) < 0.45 && distEdgeV > 1.2) || (vh >= 4.5 && Math.abs(v) < 0.45 && distEdgeU > 1.2);
    if (borderGroove || midGroove) return -0.26;
    if (minEdge > 1.45 && minEdge <= 2.35 && (u < 0 || v > 0)) return 0.12;
    return 0;
  }

  if (pat === "rivets") {
    // 装甲板の四隅＆辺上のリベット鋲（+0.24 ハイライト＋隣接影 -0.18）
    if (minEdge >= 0.7 && minEdge <= 1.85) {
      const period = Math.max(2.4, 3.2 / sc);
      const fu = (((su + uh * sc) % period) + period) % period;
      const fv = (((sv + vh * sc) % period) + period) % period;
      if (fu < 1.0 && fv < 1.0) return 0.24;
      if (fu < 1.5 && fv < 1.5) return -0.16;
    }
    return 0;
  }

  if (pat === "stripes") {
    const period = 4.0;
    const phase = (((su + sv) % period) + period) % period;
    return phase < 1.8 ? -0.26 : 0.08;
  }

  if (pat === "checker") {
    const cu = Math.floor(su / 2.2);
    const cv = Math.floor(sv / 2.2);
    return ((cu + cv) & 1) === 0 ? 0.1 : -0.2;
  }

  if (pat === "brick") {
    const rowH = 2.6;
    const brickW = 4.6;
    const row = Math.floor((sv + 100) / rowH);
    const fy = (sv + 100) - row * rowH;
    const offU = su + 100 + (row & 1) * (brickW * 0.5);
    const fx = offU - Math.floor(offU / brickW) * brickW;
    if (fy < 0.65 || fx < 0.65) return -0.28;
    if (fy > rowH - 0.65) return 0.08;
    return 0;
  }

  // vent: 放熱・吸気ルーバースリット
  if (minEdge > 1.0) {
    const pitch = 2.0;
    const fy = (((sv + 100) % pitch) + pitch) % pitch;
    if (fy < 0.85) return -0.3;
    return 0.1;
  }
  return 0;
}

/** Phase 19: 3D 接合部アンビエントオクルージョン（6 方向半球プローブ）。 */
function sampleVoxelAo(
  pWorld: Vec3,
  normal: Vec3,
  selfIndex: number,
  radius: number,
  prepared: readonly PreparedVoxelShape[],
): number {
  // 法線に直交する基底 (t1, t2) を決定的に構築
  const ref: Vec3 = Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const t1 = normalize3([
    normal[1] * ref[2] - normal[2] * ref[1],
    normal[2] * ref[0] - normal[0] * ref[2],
    normal[0] * ref[1] - normal[1] * ref[0],
  ]);
  const t2: Vec3 = [
    normal[1] * t1[2] - normal[2] * t1[1],
    normal[2] * t1[0] - normal[0] * t1[2],
    normal[0] * t1[1] - normal[1] * t1[0],
  ];

  let occluded = 0;
  const dirs = 6;
  for (let i = 0; i < dirs; i++) {
    const ang = (i * Math.PI * 2) / dirs + 0.35;
    const ca = Math.cos(ang) * 0.68;
    const sa = Math.sin(ang) * 0.68;
    const dx = normal[0] * 0.72 + t1[0] * ca + t2[0] * sa;
    const dy = normal[1] * 0.72 + t1[1] * ca + t2[1] * sa;
    const dz = normal[2] * 0.72 + t1[2] * ca + t2[2] * sa;

    const probe: Vec3 = [pWorld[0] + dx * radius, pWorld[1] + dy * radius, pWorld[2] + dz * radius];
    let hitSolid = false;
    let inCut = false;
    for (const other of prepared) {
      if (other.shape.subtract) {
        if (pointInsidePreparedShape(probe, other).inside) {
          inCut = true;
          break;
        }
      } else if (other.index !== selfIndex) {
        if (pointInsidePreparedShape(probe, other).inside) {
          hitSolid = true;
        }
      }
    }
    if (hitSolid && !inCut) occluded++;
  }
  return occluded / dirs;
}

export default defineNode({
  type: "draw.voxel",
  summary:
    "純粋 CPU 宣言的 3D ボクセル／プリミティブ投影（任意角度ターンテーブル・CSG 減算・3D ローカル UV 模様［panel/rivets/stripes/checker/brick/vent］・3D レイキャスト自己影・3D 接合部 AO・実 3D 法線マップ出力）。",
  inputs: {},
  params: {
    voxels: p.voxelShapes({
      default: [
        { kind: "box", pos: [0, 0, 0], size: [12, 8, 12], ramp: "@base" },
      ],
      doc: "3D プリミティブ配列（kind: box|sphere|cylinder|cone|pyramid, pos, size, rot, ramp, color, emissive, specular, subtract, pattern: none|panel|rivets|stripes|checker|brick|vent, patternScale）。",
    }),
    center: p.vec2({ default: [-1, -1], doc: "投影中心 [cx, cy]（負値でキャンバス中央）。" }),
    yaw: p.number({ default: 32, min: -720, max: 720, doc: "水平回転角（度）。\"t * 360\" で 360° ターンテーブル。" }),
    pitch: p.number({ default: 28, min: -85, max: 85, doc: "俯瞰角（度）。26.5〜35 が見下ろしドット絵向き。" }),
    roll: p.number({ default: 0, min: -180, max: 180, doc: "ロール回転角（度）。" }),
    scale: p.number({ default: 1.0, min: 0.25, max: 4.0, hardMin: 0.1, hardMax: 8.0, doc: "1 ボクセル単位あたりの描画倍率。" }),
    projection: p.enum({ default: "ortho", options: ["ortho", "persp"] as const, doc: "投影方式（ortho: 正投影、persp: 弱パース投影）。" }),
    light: p.vec2({ default: [-0.65, -0.8], doc: "主光源の 2D 方向 [lx, ly]（手前 +Z 成分を自動合成）。" }),
    ambient: p.number({ default: 0.3, min: 0, max: 0.85, doc: "環境光の底上げ強度。" }),
    bevel: p.number({ default: 0.16, min: 0, max: 0.6, doc: "ボックスや円柱の角・稜線へのエッジハイライト強度。" }),
    castShadows: p.bool({ default: false, doc: "true にすると 3D 光源方向へ二次レイを飛ばし、砲塔→車体や頭部→胴体などの正確な 3D 自己影を落とす。" }),
    shadowStrength: p.number({ default: 0.34, min: 0.05, max: 0.8, hardMin: 0, hardMax: 1, doc: "castShadows=true 時の 3D 自己影の暗さ。" }),
    ao: p.number({ default: 0, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "3D 接合部アンビエントオクルージョンの強さ（0=無効。0.4〜0.7 でメカ・建築の接合部が締まる）。" }),
    aoRadius: p.number({ default: 2.0, min: 0.5, max: 6.0, hardMin: 0.25, hardMax: 12, doc: "3D AO の探索半径（ボクセル単位）。" }),
    dither: p.enum({ default: "none", options: DITHER_MODES, doc: "ランプ段差のディザリング方式（bayer2/bayer4/blueNoise/crosshatch 等全 10 種対応）。" }),
    ramp: p.ramp({ default: "", doc: "形状側で ramp/color を省略したときの既定ランプ。" }),
    color: p.color({ default: "#9badb7", optional: true, doc: "ランプ未指定時の既定色。" }),
    autoShade: p.bool({ default: true, animatable: false, doc: "true で実 3D 法線によりランプ内へ自動陰影（false で後段 pixel.shade へ委ねる）。" }),
  },
  example: {
    voxels: [
      { kind: "box", pos: [0, -2, 0], size: [16, 6, 12], ramp: "@armor" },
      { kind: "cylinder", pos: [0, 3, 0], size: [10, 5, 10], ramp: "@armor" },
      { kind: "box", pos: [7, 3, 0], size: [10, 2, 2], ramp: "@steel" },
    ],
    yaw: "t * 360",
    pitch: 28,
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);
    const shapes = ctx.voxelShapes("voxels");
    if (shapes.length === 0) return out;

    const prepared = prepareVoxelShapes(shapes);
    const cVec = ctx.vec2("center");
    const cx = cVec[0] < 0 ? w * 0.5 : cVec[0];
    const cy = cVec[1] < 0 ? h * 0.5 : cVec[1];
    const yaw = ctx.number("yaw");
    const pitch = ctx.number("pitch");
    const roll = ctx.number("roll");
    const scale = Math.max(0.1, ctx.number("scale"));
    const proj = ctx.enumVal("projection") as "ortho" | "persp";
    const lVec = ctx.vec2("light");
    const ambient = Math.max(0, Math.min(0.95, ctx.number("ambient")));
    const bevel = Math.max(0, Math.min(1, ctx.number("bevel")));
    const castShadows = ctx.bool("castShadows");
    const shadowStrength = ctx.number("shadowStrength");
    const aoStrength = ctx.number("ao");
    const aoRadius = ctx.number("aoRadius");
    const ditherMode = ctx.enumVal("dither") as DitherMode;
    const defaultRamp = ctx.ramp("ramp");
    const defaultColor = ctx.color("color") ?? ([155, 173, 183, 255] as const);
    const autoShade = ctx.bool("autoShade");

    // カメラ基底行列（ビュー空間 -> ワールド空間）
    // カメラは +Z 手前から原点を見つめる。yaw は被写体回転（またはカメラ逆回転）として Y 軸回転、pitch は俯瞰（+X 軸回り）
    const camRot = eulerMat3(-pitch, -yaw, -roll);
    const rightAxis: Vec3 = [camRot.m00, camRot.m10, camRot.m20];
    const upAxis: Vec3 = [camRot.m01, camRot.m11, camRot.m21];
    const fwdAxis: Vec3 = [-camRot.m02, -camRot.m12, -camRot.m22]; // 視線方向（奥向き）

    // ビュー空間光源（画面左上 = [-x, +y, +z] が基準。light=[lx, ly] は画面座標で上が負なので y を反転）
    const viewLight = normalize3([lVec[0], -lVec[1], 0.78]);
    const worldLight = normalize3(mulMat3Vec(camRot, viewLight));

    const camDist = 96;
    const perspFov = 78;

    // 深度範囲を正規化するための一次パス
    interface PixelHit {
      px: number;
      py: number;
      t: number;
      pWorld: Vec3;
      normal: Vec3;
      edge: number;
      prep: PreparedVoxelShape;
    }
    const hits: PixelHit[] = [];
    let minT = 1e9;
    let maxT = -1e9;

    for (let py = 0; py < h; py++) {
      const sy = (cy - (py + 0.5)) / scale;
      for (let px = 0; px < w; px++) {
        const sx = (px + 0.5 - cx) / scale;
        let ro: Vec3;
        let rd: Vec3;
        if (proj === "ortho") {
          ro = [
            rightAxis[0] * sx + upAxis[0] * sy - fwdAxis[0] * camDist,
            rightAxis[1] * sx + upAxis[1] * sy - fwdAxis[1] * camDist,
            rightAxis[2] * sx + upAxis[2] * sy - fwdAxis[2] * camDist,
          ];
          rd = fwdAxis;
        } else {
          ro = [-fwdAxis[0] * camDist, -fwdAxis[1] * camDist, -fwdAxis[2] * camDist];
          rd = normalize3([
            rightAxis[0] * sx + upAxis[0] * sy + fwdAxis[0] * perspFov,
            rightAxis[1] * sx + upAxis[1] * sy + fwdAxis[1] * perspFov,
            rightAxis[2] * sx + upAxis[2] * sy + fwdAxis[2] * perspFov,
          ]);
        }

        const hit = resolveCsgRayHit(ro, rd, prepared);
        if (!hit) continue;
        if (hit.t < minT) minT = hit.t;
        if (hit.t > maxT) maxT = hit.t;
        const pWorld: Vec3 = [ro[0] + rd[0] * hit.t, ro[1] + rd[1] * hit.t, ro[2] + rd[2] * hit.t];
        hits.push({ px, py, t: hit.t, pWorld, normal: hit.normal, edge: hit.edge, prep: hit.prep });
      }
    }

    const spanT = Math.max(1e-4, maxT - minT);

    for (const hit of hits) {
      const { px, py, t, pWorld, normal, edge, prep } = hit;
      const sh = prep.shape;
      const depthNorm = 1 - (t - minT) / spanT; // 手前ほど 1.0
      const heightVal = Math.max(48, Math.min(252, Math.round(72 + depthNorm * 176)));

      // ビュー空間法線（+X=右、+Y=上、+Z=手前）を実 3D 法線マップへ書き込む
      const vn = mulMat3TVec(camRot, normal);
      out.setNormalOverride(px, py, vn[0], vn[1], Math.max(0.15, vn[2]));

      const ramp = sh.ramp ?? defaultRamp.ramp;
      const rampId = sh.ramp ? sh.rampId : defaultRamp.rampId;
      let col: Rgba;
      let outRampId = autoShade ? 0 : rampId;

      if (ramp && ramp.colors.length > 0) {
        if (autoShade) {
          const ndotl = normal[0] * worldLight[0] + normal[1] * worldLight[1] + normal[2] * worldLight[2];
          // 上向き面や稜線にわずかな立体感を乗せる
          const upBoost = Math.max(0, normal[1]) * 0.12;
          const edgeBoost = edge * bevel * (ndotl > -0.1 ? 0.55 : -0.35);

          // Phase 19: 3D ローカル UV 模様・3D レイキャスト自己影・3D 接合部 AO（すべて既定オフで 0 バイト互換）
          const patDelta = sh.pattern !== "none" ? evalVoxelSurfacePattern(pWorld, normal, prep) : 0;
          let shadowDark = 0;
          if (castShadows && sh.emissive === 0 && ndotl > 0.02) {
            const pBias: Vec3 = [
              pWorld[0] + normal[0] * 0.22,
              pWorld[1] + normal[1] * 0.22,
              pWorld[2] + normal[2] * 0.22,
            ];
            const shHit = resolveCsgRayHit(pBias, worldLight, prepared, 0.05);
            if (shHit) {
              shadowDark = shadowStrength;
            }
          }
          const aoDark =
            aoStrength > 0 && sh.emissive === 0
              ? sampleVoxelAo(pWorld, normal, prep.index, aoRadius, prepared) * aoStrength * 0.42
              : 0;

          const lit = Math.max(
            0,
            Math.min(
              1,
              ambient + Math.max(0, ndotl) * (1 - ambient) + upBoost + edgeBoost + patDelta - shadowDark - aoDark,
            ),
          );
          const d = ditherThreshold(ditherMode, px, py) * (1 / Math.max(2, ramp.colors.length));
          const idx = Math.max(0, Math.min(ramp.colors.length - 1, Math.round((lit + d) * (ramp.colors.length - 1))));
          col = ramp.colors[idx]!;
        } else {
          col = ramp.colors[Math.floor(ramp.colors.length / 2)]!;
        }
      } else {
        col = sh.color ?? defaultColor;
        outRampId = 0;
      }

      out.setPixel(px, py, col, outRampId, heightVal, prep.index + 1);
      const pIdx = py * w + px;
      if (sh.emissive > 0) out.emissiveMap[pIdx] = sh.emissive;
      if (sh.specular > 0) out.specularMap[pIdx] = sh.specular;
    }

    return out;
  },
});
