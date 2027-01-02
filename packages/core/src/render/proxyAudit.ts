// D1: `--show-proxy` 監査用（8 方向ターンテーブル＆矛盾ヒートマップ生成）。

import { PixelBuffer } from "./buffer";
import {
  renderProxyAngle,
  type CompiledProxyHull,
  type ProxyRenderOptions,
  type ProxyRigAuditData,
} from "./proxySolver";

/** `--show-proxy` 監査用：8 方向ターンテーブル＆矛盾ヒートマップを構築する。 */
export function buildProxyAuditData(
  nodeId: string,
  hull: CompiledProxyHull,
  baseOpts: Omit<ProxyRenderOptions, "yaw">,
): ProxyRigAuditData {
  const angles = [0, 45, 90, 135, 180, 225, 270, 315] as const;
  const turnaroundFrames = angles.map((yaw) => renderProxyAngle(hull, { ...baseOpts, yaw }));

  const hm = new PixelBuffer(hull.width, hull.height);
  // ハル投影空間と同一座標系で比較するため preserveExactViews: false で 45° ベースを描画する
  const f45 = renderProxyAngle(hull, { ...baseOpts, yaw: 45, preserveExactViews: false });
  for (let i = 0; i < hull.width * hull.height; i++) {
    const p4 = i * 4;
    if (f45.rgba[p4 + 3]! > 0) {
      hm.rgba[p4] = 84;
      hm.rgba[p4 + 1] = 104;
      hm.rgba[p4 + 2] = 136;
      hm.rgba[p4 + 3] = 255;
    }
  }
  const shiftX = Math.round(hull.frontCx - hull.q34Cx);
  const shiftY = Math.round(hull.footY - hull.q34FootY);
  // 2D 矛盾除去 (cheatOmit) を赤紫、2D 加算チート (cheatAdd) をシアンで可視化
  for (const op of hull.cheatOmitPixels) {
    const tx = op.x + shiftX;
    const ty = op.y + shiftY;
    if (tx < 0 || tx >= hm.width || ty < 0 || ty >= hm.height) continue;
    const p4 = (ty * hm.width + tx) * 4;
    hm.rgba[p4] = 255;
    hm.rgba[p4 + 1] = 84;
    hm.rgba[p4 + 2] = 128;
    hm.rgba[p4 + 3] = 255;
  }
  for (const cp of hull.cheatAdd) {
    const tx = cp.x + shiftX;
    const ty = cp.y + shiftY;
    if (tx < 0 || tx >= hm.width || ty < 0 || ty >= hm.height) continue;
    const p4 = (ty * hm.width + tx) * 4;
    hm.rgba[p4] = 64;
    hm.rgba[p4 + 1] = 244;
    hm.rgba[p4 + 2] = 244;
    hm.rgba[p4 + 3] = 255;
  }

  // 2D 投影画素数ベースで矛盾率を統一計算（分子・分母とも 2D 画素単位）
  const totalRef = Math.max(1, hull.proj45Area + hull.cheatAdd.length);
  const contradictionRatio = Math.round(((hull.cheatAdd.length + hull.cheatOmitCount) / totalRef) * 1000) / 1000;

  return {
    nodeId,
    voxelCount: hull.voxelCount,
    gridSize: [hull.gx, hull.gy, hull.gz],
    cheatAddCount: hull.cheatAdd.length,
    cheatOmitCount: hull.cheatOmitCount,
    contradictionRatio,
    handoffs: hull.handoffs,
    turnaroundAngles: angles,
    turnaroundFrames,
    contradictionHeatmap: hm,
  };
}
