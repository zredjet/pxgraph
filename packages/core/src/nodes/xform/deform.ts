// Phase 19: xform.deform — ピクセル規律 2.5D パース・曲線曲げ（bend）・膨張（bulge）・4 隅ケージ変形（cage）。
// 3×3 多数決スーパーサンプリングで半透明ゼロ・新色ゼロ・rampId/heightMap/emissiveMap/specularMap/normalOverride を保持する。

import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const DEFORM_MODES = ["bend", "perspective", "bulge", "cage"] as const;
export type DeformMode = (typeof DEFORM_MODES)[number];

const DEG2RAD = Math.PI / 180;
const SUB_OFFSETS: readonly number[] = [-0.32, 0, 0.32];

/** 4 隅バイリニア四角形 Q(u, v) = P の逆写像 (u, v) を 2D Newton-Raphson（決定的 7 反復）で解く。 */
function inverseBilinear(
  px: number,
  py: number,
  x00: number,
  y00: number,
  x10: number,
  y10: number,
  x11: number,
  y11: number,
  x01: number,
  y01: number,
): readonly [number, number] | null {
  let u = 0.5;
  let v = 0.5;
  for (let iter = 0; iter < 7; iter++) {
    const omU = 1 - u;
    const omV = 1 - v;
    const fx = omU * omV * x00 + u * omV * x10 + u * v * x11 + omU * v * x01 - px;
    const fy = omU * omV * y00 + u * omV * y10 + u * v * y11 + omU * v * y01 - py;
    if (Math.abs(fx) < 1e-4 && Math.abs(fy) < 1e-4) break;

    const j00 = omV * (x10 - x00) + v * (x11 - x01);
    const j01 = omU * (x01 - x00) + u * (x11 - x10);
    const j10 = omV * (y10 - y00) + v * (y11 - y01);
    const j11 = omU * (y01 - y00) + u * (y11 - y10);
    const det = j00 * j11 - j01 * j10;
    if (Math.abs(det) < 1e-8) return null;
    u -= (j11 * fx - j01 * fy) / det;
    v -= (-j10 * fx + j00 * fy) / det;
    if (u < -0.5 || u > 1.5 || v < -0.5 || v > 1.5) return null;
  }
  if (u < -0.001 || u > 1.001 || v < -0.001 || v > 1.001) return null;
  return [u, v];
}

export default defineNode({
  type: "xform.deform",
  summary:
    "ピクセル規律を守った 2.5D パース＆3D フリップ回転（perspective）・曲線しなり（bend）・膨張/くびれ（bulge）・4 隅自由ケージ（cage）変形。3×3 多数決スーパーサンプリングで半透明ゼロ・パレット厳守・法線＆高さマップを保持する",
  inputs: {
    in: { doc: "変形する入力画像" },
  },
  params: {
    mode: p.enum({
      default: "bend",
      options: DEFORM_MODES,
      doc: "bend=円弧曲げ（弓・尻尾・剣・大樹のしなり） / perspective=2.5D 台形パース＆3D Y/X 軸フリップ回転 / bulge=中心膨張・くびれ / cage=4 隅オフセットによる自由バイリニア変形",
    }),
    axis: p.enum({
      default: "y",
      options: ["y", "x"] as const,
      doc: "mode=bend 時の主軸（y=縦長の木・塔・剣を左右へしならせる / x=横長の橋・翼・刃を上下へ反らせる）",
    }),
    angle: p.number({
      default: 24,
      min: -180,
      max: 180,
      hardMin: -360,
      hardMax: 360,
      doc: "mode=bend 時の曲げ角（度。0 で無変形、正負で左右・上下にしなる）",
    }),
    turnY: p.number({
      default: 0,
      min: -82,
      max: 82,
      hardMin: -86,
      hardMax: 86,
      doc: "mode=perspective 時の 2.5D Y 軸回転角（度。盾・コイン・紋章の 3D ターン演出に使う）",
    }),
    turnX: p.number({
      default: 0,
      min: -82,
      max: 82,
      hardMin: -86,
      hardMax: 86,
      doc: "mode=perspective 時の 2.5D X 軸あおり／見下ろし傾き角（度）",
    }),
    tiltX: p.number({
      default: 0,
      min: -0.8,
      max: 0.8,
      hardMin: -0.92,
      hardMax: 0.92,
      doc: "mode=perspective 時の横台形パース（正で上辺が狭く奥へ倒れる、負で下辺が狭くなる）",
    }),
    tiltY: p.number({
      default: 0,
      min: -0.8,
      max: 0.8,
      hardMin: -0.92,
      hardMax: 0.92,
      doc: "mode=perspective 時の縦台形パース（正で右辺が手前へ大きく張り出す突き出しパース）",
    }),
    perspDepth: p.number({
      default: 0.28,
      min: 0,
      max: 0.85,
      hardMin: 0,
      hardMax: 1.5,
      doc: "mode=perspective 時、turnY / turnX 回転に連動する遠近キーストーンの強さ",
    }),
    strength: p.number({
      default: 0.35,
      min: -0.9,
      max: 1.2,
      hardMin: -1.5,
      hardMax: 2.0,
      doc: "mode=bulge 時の膨張（正）またはくびれ（負）の強さ",
    }),
    radius: p.number({
      default: 16,
      min: 2,
      max: 128,
      hardMin: 1,
      hardMax: 256,
      doc: "mode=bulge 時の影響半径（px）",
    }),
    pivot: p.vec2({
      default: [-1, -1],
      doc: "変形の中心基準点 [cx, cy]（負値で不透明バウンディングボックス中央を自動算出）",
    }),
    tl: p.vec2({ default: [0, 0], doc: "mode=cage 時の左上隅オフセット [dx, dy]（px）" }),
    tr: p.vec2({ default: [0, 0], doc: "mode=cage 時の右上隅オフセット [dx, dy]（px）" }),
    br: p.vec2({ default: [0, 0], doc: "mode=cage 時の右下隅オフセット [dx, dy]（px）" }),
    bl: p.vec2({ default: [0, 0], doc: "mode=cage 時の左下隅オフセット [dx, dy]（px）" }),
  },
  example: {
    in: "shield",
    mode: "perspective",
    turnY: "sin(t * TAU) * 38",
    perspDepth: 0.32,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const mode = ctx.enumVal("mode") as DeformMode;
    const axis = ctx.enumVal("axis") as "x" | "y";
    const angleDeg = ctx.number("angle");
    const turnYDeg = ctx.number("turnY");
    const turnXDeg = ctx.number("turnX");
    const tiltX = ctx.number("tiltX");
    const tiltY = ctx.number("tiltY");
    const perspDepth = ctx.number("perspDepth");
    const strength = ctx.number("strength");
    const radius = Math.max(1, ctx.number("radius"));
    const [pivXRaw, pivYRaw] = ctx.vec2("pivot");
    const [tlX, tlY] = ctx.vec2("tl");
    const [trX, trY] = ctx.vec2("tr");
    const [brX, brY] = ctx.vec2("br");
    const [blX, blY] = ctx.vec2("bl");

    // 入力の不透明バウンディングボックスを算出
    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (src.rgba[(y * w + x) * 4 + 3]! > 0) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return src.clone();

    const bboxW = Math.max(1, maxX - minX + 1);
    const bboxH = Math.max(1, maxY - minY + 1);
    const cx = pivXRaw >= 0 ? pivXRaw : (minX + maxX + 1) * 0.5;
    const cy = pivYRaw >= 0 ? pivYRaw : (minY + maxY + 1) * 0.5;

    // 変形量ゼロの高速短絡
    if (mode === "bend" && Math.abs(angleDeg) < 0.25) return src.clone();
    if (mode === "perspective" && Math.abs(turnYDeg) < 0.25 && Math.abs(turnXDeg) < 0.25 && Math.abs(tiltX) < 0.002 && Math.abs(tiltY) < 0.002) {
      return src.clone();
    }
    if (mode === "bulge" && Math.abs(strength) < 0.002) return src.clone();
    if (mode === "cage" && tlX === 0 && tlY === 0 && trX === 0 && trY === 0 && brX === 0 && brY === 0 && blX === 0 && blY === 0) {
      return src.clone();
    }

    // モード別逆写像 (outX, outY) -> (srcX, srcY)
    const bendRad = angleDeg * DEG2RAD;
    const spanBend = axis === "y" ? bboxH : bboxW;
    const bendR = Math.abs(bendRad) > 1e-4 ? spanBend / bendRad : 1e9;
    const bendAnchorY = maxY + 0.5;
    const bendAnchorX = minX + 0.5;

    const tyRad = turnYDeg * DEG2RAD;
    const txRad = turnXDeg * DEG2RAD;
    const cosY = Math.max(0.06, Math.cos(tyRad));
    const sinY = Math.sin(tyRad);
    const cosX = Math.max(0.06, Math.cos(txRad));
    const sinX = Math.sin(txRad);

    // 4 隅ケージの変形後頂点
    const qx00 = minX + tlX;
    const qy00 = minY + tlY;
    const qx10 = maxX + 1 + trX;
    const qy10 = minY + trY;
    const qx11 = maxX + 1 + brX;
    const qy11 = maxY + 1 + brY;
    const qx01 = minX + blX;
    const qy01 = maxY + 1 + blY;

    const invMap = (ox: number, oy: number): readonly [number, number] | null => {
      if (mode === "bend") {
        if (axis === "y") {
          // 下端 (cx, bendAnchorY) を根元として円弧へ曲げる
          const dx = ox - (cx + bendR);
          const dy = bendAnchorY - oy;
          const dist = Math.hypot(dx, dy);
          // 根元からの角度（bendR > 0 なら中心は右、bendR < 0 なら中心は左）
          const theta = bendR > 0 ? Math.atan2(dy, -dx) : -Math.atan2(dy, dx);
          const arcDist = theta * Math.abs(bendR);
          const radialOffset = bendR > 0 ? bendR - dist : dist - Math.abs(bendR);
          return [cx + radialOffset, bendAnchorY - arcDist];
        } else {
          // 左端 (bendAnchorX, cy) を根元として上下へ反らせる
          const dx = ox - bendAnchorX;
          const dy = oy - (cy + bendR);
          const dist = Math.hypot(dx, dy);
          const theta = bendR > 0 ? Math.atan2(dx, -dy) : -Math.atan2(dx, dy);
          const arcDist = theta * Math.abs(bendR);
          const radialOffset = bendR > 0 ? bendR - dist : dist - Math.abs(bendR);
          return [bendAnchorX + arcDist, cy + radialOffset];
        }
      }

      if (mode === "perspective") {
        // 1. 正規化座標 [-1..1]
        const nx = (ox - cx) / Math.max(1, bboxW * 0.5);
        const ny = (oy - cy) / Math.max(1, bboxH * 0.5);
        // 2. 3D Y/X 軸回転の遠近逆投影 + 台形パース
        const scaleXFromY = Math.max(0.18, 1 - ny * (tiltX + sinX * perspDepth));
        const scaleYFromX = Math.max(0.18, 1 + nx * (tiltY + sinY * perspDepth));
        const sxNorm = nx / (cosY * scaleXFromY);
        const syNorm = ny / (cosX * scaleYFromX);
        return [cx + sxNorm * bboxW * 0.5, cy + syNorm * bboxH * 0.5];
      }

      if (mode === "bulge") {
        const dx = ox - cx;
        const dy = oy - cy;
        const dist = Math.hypot(dx, dy);
        if (dist >= radius || dist < 1e-5) return [ox, oy];
        const rn = dist / radius;
        const power = strength >= 0 ? 1 + strength * 0.9 : 1 / (1 - strength * 0.9);
        const mappedRn = Math.pow(rn, power);
        const scaleF = mappedRn / rn;
        return [cx + dx * scaleF, cy + dy * scaleF];
      }

      // cage
      const uv = inverseBilinear(ox, oy, qx00, qy00, qx10, qy10, qx11, qy11, qx01, qy01);
      if (!uv) return null;
      return [minX + uv[0] * bboxW, minY + uv[1] * bboxH];
    };

    const out = new PixelBuffer(w, h);
    out.cellSize = src.cellSize;
    const hasNormOv = src.normalOverride !== null;

    // 3×3 多数決スーパーサンプリングで半透明・穴・にじみゼロのピクセルパーフェクト変形
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let opaqueHits = 0;
        const counts = new Map<number, number>();
        let centerIdx = -1;

        for (let sj = 0; sj < 3; sj++) {
          const py = y + 0.5 + SUB_OFFSETS[sj]!;
          for (let si = 0; si < 3; si++) {
            const px = x + 0.5 + SUB_OFFSETS[si]!;
            const mapped = invMap(px, py);
            if (!mapped) continue;
            const sx = Math.floor(mapped[0]);
            const sy = Math.floor(mapped[1]);
            if (sx < 0 || sx >= w || sy < 0 || sy >= h) continue;
            const sIdx = sy * w + sx;
            if (src.rgba[sIdx * 4 + 3]! === 0) continue;
            opaqueHits++;
            if (si === 1 && sj === 1) centerIdx = sIdx;
            counts.set(sIdx, (counts.get(sIdx) ?? 0) + 1);
          }
        }

        // 過半数（5/9 以上、または中心ヒットかつ 4/9 以上）で不透明採用
        if (opaqueHits < 5 && !(centerIdx >= 0 && opaqueHits >= 4)) continue;

        let winIdx = centerIdx;
        let winCount = centerIdx >= 0 ? (counts.get(centerIdx) ?? 0) : 0;
        for (const [sIdx, cnt] of counts) {
          if (cnt > winCount) {
            winCount = cnt;
            winIdx = sIdx;
          }
        }
        if (winIdx < 0) continue;

        const dIdx = y * w + x;
        const sp = winIdx * 4;
        const dp = dIdx * 4;
        out.rgba[dp] = src.rgba[sp]!;
        out.rgba[dp + 1] = src.rgba[sp + 1]!;
        out.rgba[dp + 2] = src.rgba[sp + 2]!;
        out.rgba[dp + 3] = src.rgba[sp + 3]!;
        out.rampId[dIdx] = src.rampId[winIdx]!;
        out.heightMap[dIdx] = src.heightMap[winIdx]!;
        out.layerId[dIdx] = src.layerId[winIdx]!;
        out.flags[dIdx] = src.flags[winIdx]!;
        out.emissiveMap[dIdx] = src.emissiveMap[winIdx]!;
        out.specularMap[dIdx] = src.specularMap[winIdx]!;
        out.copySurfaceMetaFrom(src, winIdx, dIdx);

        if (hasNormOv && src.normalOverride && src.normalOverride[sp + 3]! > 0) {
          let nx = (src.normalOverride[sp]! / 255) * 2 - 1;
          let ny = (src.normalOverride[sp + 1]! / 255) * 2 - 1;
          let nz = (src.normalOverride[sp + 2]! / 255) * 2 - 1;
          if (mode === "perspective" && (Math.abs(tyRad) > 1e-4 || Math.abs(txRad) > 1e-4)) {
            // 2.5D ターンに連動して実 3D 法線も回転
            const nx1 = nx * cosY + nz * sinY;
            const nz1 = -nx * sinY + nz * cosY;
            const ny2 = ny * cosX - nz1 * sinX;
            const nz2 = ny * sinX + nz1 * cosX;
            nx = nx1;
            ny = ny2;
            nz = Math.max(0.15, nz2);
          }
          out.setNormalOverride(x, y, nx, ny, nz);
        }
      }
    }

    out.copyPartNamesFrom(src);
    return out;
  },
});
