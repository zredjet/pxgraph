// D1: 「2D の嘘を逆算する多視点プロキシ＆輪郭切替」（Multi-View Proxy Hull + 2D Cheat Residual Solver）。
// 純粋バッファ専用ソルバー（engine.ts 非依存・循環依存ゼロ・完全決定論）。
// 厳密座標規約: front=0° (+X右, +Y下, 視線-Z), side=+90° (sideFacing="right" で +X→+Z), q34=+45°, back=180° (X反転整合)。
// 逆投影レイマーチ＆ソース画像逆サンプリングにより 1px 割れゼロ・基準角 1px 完全一致・+Y=上 3D 法線出力を保証する。

import { PixelBuffer } from "./buffer";
import { carveAndExtractQ34Residuals, type ProxyCheatPixel } from "./proxyQ34";

export type { ProxyCheatPixel };

export type ProxySideFacing = "right" | "left";

export interface ProxyHullInputs {
  front: PixelBuffer;
  side: PixelBuffer;
  q34?: PixelBuffer;
  back?: PixelBuffer;
  sideFacing: ProxySideFacing;
}

export interface CompiledProxyHull {
  readonly width: number;
  readonly height: number;
  readonly gx: number;
  readonly gy: number;
  readonly gz: number;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly footY: number;
  readonly sideFacing: ProxySideFacing;
  readonly occ: Uint8Array;
  readonly voxelCount: number;
  readonly frontCx: number;
  readonly frontFootY: number;
  readonly sideCx: number;
  readonly sideFootY: number;
  readonly q34Cx: number;
  readonly q34FootY: number;
  readonly backCx: number;
  readonly backFootY: number;
  readonly front: PixelBuffer;
  readonly side: PixelBuffer;
  readonly q34?: PixelBuffer;
  readonly back?: PixelBuffer;
  readonly cheatAdd: readonly ProxyCheatPixel[];
  readonly cheatOmitPixels: readonly { x: number; y: number }[];
  readonly cheatOmitCount: number;
  readonly proj45Area: number;
  readonly handoffs: readonly { view: string; centerDeg: number; halfWindowDeg: number }[];
}

export interface ProxyRenderOptions {
  yaw: number;
  pitch: number;
  cheatWindow: number;
  cheatStrength: number;
  preserveExactViews: boolean;
  outlineSnap: boolean;
}

export interface ProxyRigAuditData {
  nodeId: string;
  voxelCount: number;
  gridSize: readonly [number, number, number];
  cheatAddCount: number;
  cheatOmitCount: number;
  contradictionRatio: number;
  handoffs: readonly { view: string; centerDeg: number; halfWindowDeg: number }[];
  turnaroundAngles: readonly number[];
  turnaroundFrames: readonly PixelBuffer[];
  contradictionHeatmap: PixelBuffer;
}

const DEG2RAD = Math.PI / 180;

interface ViewBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cx: number;
  footY: number;
  opaqueCount: number;
}

function measureView(buf: PixelBuffer): ViewBounds {
  let minX = buf.width;
  let maxX = -1;
  let minY = buf.height;
  let maxY = -1;
  let opaqueCount = 0;
  for (let y = 0; y < buf.height; y++) {
    for (let x = 0; x < buf.width; x++) {
      if (buf.rgba[(y * buf.width + x) * 4 + 3]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        opaqueCount++;
      }
    }
  }
  if (opaqueCount === 0) {
    return {
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
      cx: Math.floor(buf.width * 0.5),
      footY: Math.floor(buf.height * 0.5),
      opaqueCount: 0,
    };
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    cx: (minX + maxX) * 0.5,
    footY: maxY,
    opaqueCount,
  };
}

function isOpaqueAt(buf: PixelBuffer, x: number, y: number): boolean {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= buf.width || iy < 0 || iy >= buf.height) return false;
  return buf.rgba[(iy * buf.width + ix) * 4 + 3]! > 0;
}

function samplePartNameAt(buf: PixelBuffer, x: number, y: number): string | undefined {
  if (!buf.partId || !buf.partNames) return undefined;
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= buf.width || iy < 0 || iy >= buf.height) return undefined;
  const pid = buf.partId[iy * buf.width + ix]!;
  return pid > 0 ? buf.partNames.get(pid) : undefined;
}

function rowHasOpaque(buf: PixelBuffer, y: number): boolean {
  const iy = Math.round(y);
  if (iy < 0 || iy >= buf.height) return false;
  const rowOff = iy * buf.width;
  for (let x = 0; x < buf.width; x++) {
    if (buf.rgba[(rowOff + x) * 4 + 3]! > 0) return true;
  }
  return false;
}

function normalizeAngleDeg(deg: number): number {
  let a = deg % 360;
  if (a < 0) a += 360;
  return a;
}

function angleDiffDeg(a: number, b: number): number {
  let d = ((a - b + 540) % 360) - 180;
  if (d < -180) d += 360;
  return Math.abs(d);
}

/** 2〜4 視点の 2D ドット絵から 3D 交差ハル＋2D チート残差＋自動ハンドオフ角を逆算構築する。 */
export function buildProxyHull(inputs: ProxyHullInputs): CompiledProxyHull {
  const { front, side, q34, back, sideFacing } = inputs;
  const width = front.width;
  const height = front.height;
  const fb = measureView(front);
  const sb = measureView(side);
  const qb = q34 ? measureView(q34) : fb;
  const bb = back ? measureView(back) : fb;

  const frontSpanX = fb.opaqueCount > 0 ? fb.maxX - fb.minX + 1 : 1;
  let spanX = Math.max(1, Math.min(width, Math.ceil(Math.max(frontSpanX, bb.maxX - bb.minX + 1)) + 2));
  // frontCx - originX を整数に揃えて Math.round の 0.5 丸め非対称による 1px X ズレを防ぐ
  if ((spanX & 1) !== (frontSpanX & 1) && spanX < width) spanX++;
  const spanY = Math.max(
    1,
    Math.min(
      height,
      Math.ceil(Math.max(fb.maxY - fb.minY + 1, sb.maxY - sb.minY + 1, bb.maxY - bb.minY + 1)) + 2,
    ),
  );
  const spanZ = Math.max(1, Math.min(Math.max(width, side.width), Math.ceil(sb.maxX - sb.minX + 1) + 2));

  const gx = spanX;
  const gy = spanY;
  const gz = spanZ;
  const originX = (gx - 1) * 0.5;
  const originY = gy - 1;
  const originZ = (gz - 1) * 0.5;
  const occ = new Uint8Array(gx * gy * gz);
  const sideSign = sideFacing === "right" ? 1 : -1;

  // 各行に部位名が存在するか事前集計（部位名一致優先交差用）
  const sideRowParts = new Map<number, Set<string>>();
  if (side.partId && side.partNames && front.partId && front.partNames) {
    for (let y = 0; y < side.height; y++) {
      const set = new Set<string>();
      for (let x = 0; x < side.width; x++) {
        const pn = samplePartNameAt(side, x, y);
        if (pn) set.add(pn);
      }
      if (set.size > 0) sideRowParts.set(y, set);
    }
  }

  let voxelCount = 0;
  for (let vy = 0; vy < gy; vy++) {
    const dyFromFoot = vy - originY; // <= 0
    const fy = fb.footY + dyFromFoot;
    const sy = sb.footY + dyFromFoot;
    const by = bb.footY + dyFromFoot;
    const sideHasThisRow = rowHasOpaque(side, sy);
    const sidePartsHere = sideRowParts.get(Math.round(sy));

    for (let vx = 0; vx < gx; vx++) {
      const wx = vx - originX;
      const fx = fb.cx + wx;
      const bx = bb.cx - wx; // back=180° は X 反転整合
      const inFront = isOpaqueAt(front, fx, fy);
      const inBack = back ? isOpaqueAt(back, bx, by) : false;
      if (!inFront && !inBack) continue;

      const frontPart = inFront ? samplePartNameAt(front, fx, fy) : undefined;
      const requirePartMatch = Boolean(frontPart && sidePartsHere && sidePartsHere.has(frontPart));

      for (let vz = 0; vz < gz; vz++) {
        const wz = vz - originZ;
        const sx = sb.cx + wz * sideSign;
        let inSide = false;
        if (sideHasThisRow) {
          inSide = isOpaqueAt(side, sx, sy);
          if (inSide && requirePartMatch) {
            const sp = samplePartNameAt(side, sx, sy);
            if (sp && sp !== frontPart) inSide = false;
          }
        } else {
          // 欠損行補完: side にその高さの画素がない場合、中央の薄い板 (|wz|<=1) として保持
          inSide = Math.abs(wz) <= 1;
        }
        if (!inSide) continue;
        occ[(vy * gz + vz) * gx + vx] = 1;
        voxelCount++;
      }
    }
  }

  // q34 (+45°) が与えられた場合: 重なり最大化で中心整列 → 行保護付き 45° ハル彫刻 → 2D 残差抽出
  let cheatAdd: ProxyCheatPixel[] = [];
  let cheatOmitPixels: Array<{ x: number; y: number }> = [];
  let q34AlignedCx = qb.cx;
  let proj45Area = 0;
  if (q34 && qb.opaqueCount > 0) {
    const qRes = carveAndExtractQ34Residuals(
      q34,
      qb.cx,
      qb.footY,
      occ,
      gx,
      gy,
      gz,
      originX,
      originY,
      originZ,
      voxelCount,
    );
    q34AlignedCx = qRes.q34AlignedCx;
    voxelCount = qRes.voxelCount;
    cheatAdd = qRes.cheatAdd;
    cheatOmitPixels = qRes.cheatOmitPixels;
    proj45Area = qRes.proj45Area;
  }
  const cheatOmitCount = cheatOmitPixels.length;

  const handoffs: Array<{ view: string; centerDeg: number; halfWindowDeg: number }> = [
    { view: "front", centerDeg: 0, halfWindowDeg: 35 },
    ...(q34 ? [{ view: "q34", centerDeg: 45, halfWindowDeg: 20 }] : []),
    { view: "side", centerDeg: sideFacing === "right" ? 90 : 270, halfWindowDeg: 35 },
    ...(back ? [{ view: "back", centerDeg: 180, halfWindowDeg: 35 }] : []),
  ];

  return {
    width,
    height,
    gx,
    gy,
    gz,
    originX,
    originY,
    originZ,
    footY: fb.footY,
    sideFacing,
    occ,
    voxelCount,
    frontCx: fb.cx,
    frontFootY: fb.footY,
    sideCx: sb.cx,
    sideFootY: sb.footY,
    q34Cx: q34AlignedCx,
    q34FootY: qb.footY,
    backCx: bb.cx,
    backFootY: bb.footY,
    front,
    side,
    ...(q34 ? { q34 } : {}),
    ...(back ? { back } : {}),
    cheatAdd,
    cheatOmitPixels,
    cheatOmitCount,
    proj45Area,
    handoffs,
  };
}

function occAt(hull: CompiledProxyHull, vx: number, vy: number, vz: number): number {
  if (vx < 0 || vx >= hull.gx || vy < 0 || vy >= hull.gy || vz < 0 || vz >= hull.gz) return 0;
  return hull.occ[(vy * hull.gz + vz) * hull.gx + vx]!;
}

function sampleSourcePixel(
  buf: PixelBuffer,
  u: number,
  v: number,
): { idx: number; buf: PixelBuffer } | null {
  const ix = Math.round(u);
  const iy = Math.round(v);
  if (ix < 0 || ix >= buf.width || iy < 0 || iy >= buf.height) return null;
  const idx = iy * buf.width + ix;
  if (buf.rgba[idx * 4 + 3]! === 0) return null;
  return { idx, buf };
}

/** 任意角度 (yaw, pitch) を逆投影レイマーチでレンダリングする（穴ゼロ・+Y=上法線出力・基準角完全一致）。 */
export function renderProxyAngle(hull: CompiledProxyHull, opts: ProxyRenderOptions): PixelBuffer {
  const yawNorm = normalizeAngleDeg(opts.yaw);
  const pitch = Math.max(-45, Math.min(45, opts.pitch));

  // 基準角の 1px 完全一致保護（preserveExactViews=true かつ pitch≈0）
  if (opts.preserveExactViews && Math.abs(pitch) <= 0.5) {
    if (angleDiffDeg(yawNorm, 0) <= 0.5) return hull.front.clone();
    const sideAngle = hull.sideFacing === "right" ? 90 : 270;
    if (angleDiffDeg(yawNorm, sideAngle) <= 0.5) return hull.side.clone();
    if (hull.q34 && angleDiffDeg(yawNorm, 45) <= 0.5) return hull.q34.clone();
    if (hull.back && angleDiffDeg(yawNorm, 180) <= 0.5) return hull.back.clone();
  }

  const out = new PixelBuffer(hull.width, hull.height);
  if (hull.voxelCount === 0) return out;
  const normalOv = out.ensureNormalOverride();
  if (hull.front.hasSurfaceChannels() || hull.side.hasSurfaceChannels()) {
    out.ensureSurfaceChannels();
    out.copyPartNamesFrom(hull.front);
    out.copyPartNamesFrom(hull.side);
    if (hull.q34) out.copyPartNamesFrom(hull.q34);
    if (hull.back) out.copyPartNamesFrom(hull.back);
  }

  const yawRad = yawNorm * DEG2RAD;
  const pitchRad = pitch * DEG2RAD;
  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);
  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);
  const sideSign = hull.sideFacing === "right" ? 1 : -1;

  // レイマーチ深度範囲（最大対角半径、急ピッチ時の 1px すり抜け防止のため step=0.35）
  const maxR = Math.ceil(Math.hypot(hull.gx, hull.gy, hull.gz) * 0.65) + 2;
  const step = 0.35;
  // originY = gy - 1 の半値を使うことで pitch=0 時に oy=footY → vy=originY と 1px 誤差ゼロで一致
  const centerYOffset = hull.originY * 0.5;
  const cxCanvas = hull.frontCx;
  const cyCanvas = hull.footY - centerYOffset;

  // 視点ごとの優先順（量子化重み＋決定的優先度タイブレークで 135°/225°/315° も完全決定論）
  const c45 = Math.SQRT1_2;
  const s45 = Math.SQRT1_2;
  const viewCandidates: Array<{ weight: number; prio: number; kind: "front" | "side" | "q34" | "back" }> = [
    { weight: Math.round(Math.max(0, cosY) * 1e6), prio: 0, kind: "front" },
    { weight: Math.round(Math.max(0, -cosY) * 1e6), prio: 3, kind: hull.back ? "back" : "front" },
    { weight: Math.round(Math.abs(sinY) * 1e6), prio: 2, kind: "side" },
  ];
  if (hull.q34) {
    const qDot = cosY * c45 + sinY * s45;
    viewCandidates.push({ weight: Math.round(Math.max(0, qDot) * 1.05 * 1e6), prio: 1, kind: "q34" });
  }
  viewCandidates.sort((a, b) => b.weight - a.weight || a.prio - b.prio);

  for (let oy = 0; oy < hull.height; oy++) {
    const syScreen = oy - cyCanvas;
    for (let ox = 0; ox < hull.width; ox++) {
      const sxScreen = ox - cxCanvas;

      // カメラ空間 (sxScreen, syScreen, rayZ) からオブジェクト空間 (wx, wy, wz) へ逆変換してレイマーチ
      // rayZ は手前 (+maxR) から奥 (-maxR) へ走査し、最初に命中したボクセルを採用
      let hitVx = -1;
      let hitVy = -1;
      let hitVz = -1;
      let hitRayZ = 0;
      for (let rz = maxR; rz >= -maxR; rz -= step) {
        // 逆ピッチ (X 軸周り)
        const py = syScreen * cosP - rz * sinP;
        const pz = syScreen * sinP + rz * cosP;
        // 逆ヨー (Y 軸周り)
        const wx = sxScreen * cosY - pz * sinY;
        const wz = sxScreen * sinY + pz * cosY;

        const vx = Math.round(wx + hull.originX);
        const vy = Math.round(py + centerYOffset);
        const vz = Math.round(wz + hull.originZ);
        if (occAt(hull, vx, vy, vz)) {
          hitVx = vx;
          hitVy = vy;
          hitVz = vz;
          hitRayZ = rz;
          break;
        }
      }
      if (hitVx < 0) continue;

      const wx = hitVx - hull.originX;
      const wyFoot = hitVy - hull.originY;
      const wz = hitVz - hull.originZ;

      // 優先順に従いソース画像から逆サンプリング
      let sampled: { idx: number; buf: PixelBuffer } | null = null;
      for (const vc of viewCandidates) {
        if (vc.kind === "front") {
          sampled = sampleSourcePixel(hull.front, hull.frontCx + wx, hull.frontFootY + wyFoot);
        } else if (vc.kind === "back" && hull.back) {
          sampled = sampleSourcePixel(hull.back, hull.backCx - wx, hull.backFootY + wyFoot);
        } else if (vc.kind === "side") {
          sampled = sampleSourcePixel(hull.side, hull.sideCx + wz * sideSign, hull.sideFootY + wyFoot);
        } else if (vc.kind === "q34" && hull.q34) {
          sampled = sampleSourcePixel(hull.q34, hull.q34Cx + (wx * c45 + wz * s45), hull.q34FootY + wyFoot);
        }
        if (sampled) break;
      }
      if (!sampled) continue;

      const dIdx = oy * hull.width + ox;
      out.copyPixelFullFrom(sampled.buf, sampled.idx, dIdx);

      // 3x3x3 ボクセル勾配から 3D 表面法線を算出しカメラ空間 (+Y=上) へ回転して normalOverride 出力
      let gnx = 0;
      let gny = 0;
      let gnz = 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0 && dz === 0) continue;
            if (!occAt(hull, hitVx + dx, hitVy + dy, hitVz + dz)) {
              gnx += dx;
              gny += dy;
              gnz += dz;
            }
          }
        }
      }
      // オブジェクト空間 → カメラ空間回転 (yaw → pitch)
      const cnx = gnx * cosY + gnz * sinY;
      const tmpZ = -gnx * sinY + gnz * cosY;
      const cnyDown = gny * cosP + tmpZ * sinP;
      const cnz = Math.max(0.15, -gny * sinP + tmpZ * cosP);
      const nLen = Math.hypot(cnx, cnyDown, cnz) || 1;
      const dp = dIdx * 4;
      // +Y=上 規約 (G = (-ny_down)*127.5 + 127.5)
      normalOv[dp] = Math.max(0, Math.min(255, Math.round((cnx / nLen) * 127.5 + 127.5)));
      normalOv[dp + 1] = Math.max(0, Math.min(255, Math.round((-cnyDown / nLen) * 127.5 + 127.5)));
      normalOv[dp + 2] = Math.max(128, Math.min(255, Math.round((cnz / nLen) * 127.5 + 127.5)));
      normalOv[dp + 3] = 255;

      const depthNorm = Math.max(0, Math.min(1, (hitRayZ + maxR) / Math.max(1, maxR * 2)));
      out.heightMap[dIdx] = Math.max(1, Math.min(255, Math.round(40 + depthNorm * 210)));
    }
  }

  // 2D チート残差適用（q34 近傍 cheatWindow 内・低ピッチ時のみ意図的な 2D 嘘パーツを再現、元の alpha を維持）
  const effWin = Math.max(0, Math.min(20, opts.cheatWindow));
  const dist45 = angleDiffDeg(yawNorm, 45);
  if (
    hull.q34 &&
    hull.cheatAdd.length > 0 &&
    effWin > 0 &&
    dist45 <= effWin &&
    Math.abs(pitch) <= 10 &&
    opts.cheatStrength > 0.01
  ) {
    const wFade = (1 - dist45 / effWin) * (1 - Math.abs(pitch) / 15) * opts.cheatStrength;
    if (wFade >= 0.35) {
      const shiftX = Math.round((hull.frontCx - hull.q34Cx) + Math.sin((yawNorm - 45) * DEG2RAD) * 2);
      const shiftY = Math.round(hull.footY - hull.q34FootY);
      for (const cp of hull.cheatAdd) {
        const tx = cp.x + shiftX;
        const ty = cp.y + shiftY;
        if (tx < 0 || tx >= out.width || ty < 0 || ty >= out.height) continue;
        const di = ty * out.width + tx;
        if (out.rgba[di * 4 + 3]! > 0) continue;
        const dp = di * 4;
        out.rgba[dp] = cp.r;
        out.rgba[dp + 1] = cp.g;
        out.rgba[dp + 2] = cp.b;
        out.rgba[dp + 3] = cp.a;
        out.rampId[di] = cp.rampId;
        out.heightMap[di] = cp.height;
        out.emissiveMap[di] = cp.emissive;
        out.specularMap[di] = cp.specular;
        if (out.partId && cp.partId > 0) out.partId[di] = cp.partId;
        normalOv[dp] = 128;
        normalOv[dp + 1] = 128;
        normalOv[dp + 2] = 255;
        normalOv[dp + 3] = 255;
      }
    }
  }

  // outlineSnap: 1px 孤立欠けの簡易穴埋め（回転輪郭の連続性維持）
  if (opts.outlineSnap) {
    const snapA = new Uint8Array(out.width * out.height);
    for (let i = 0; i < snapA.length; i++) snapA[i] = out.rgba[i * 4 + 3]!;
    for (let y = 1; y < out.height - 1; y++) {
      for (let x = 1; x < out.width - 1; x++) {
        const idx = y * out.width + x;
        if (snapA[idx]! > 0) continue;
        const nL = snapA[idx - 1]! > 0 ? idx - 1 : -1;
        const nR = snapA[idx + 1]! > 0 ? idx + 1 : -1;
        const nU = snapA[idx - out.width]! > 0 ? idx - out.width : -1;
        const nD = snapA[idx + out.width]! > 0 ? idx + out.width : -1;
        if (nL >= 0 && nR >= 0 && nU >= 0 && nD >= 0) {
          out.copyPixelFullFrom(out, nU, idx);
        }
      }
    }
  }

  return out;
}
