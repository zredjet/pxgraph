// 高さマップ（PixelBuffer.height）からの 2D 法線マップ生成（Phase 3）。
//
// タンジェント空間法線マップ（+X=右、+Y=上、+Z=手前）を RGBA8888 にエンコードする。
// Godot 4 CanvasTexture.normal_texture / Phaser / PixiJS / Unity 2D ライトとそのまま互換。

import { posMod } from "../graph/hash";
import { FLAG_SHADOW, PixelBuffer } from "./buffer";

export interface NormalMapOptions {
  /** 法線の凹凸強度（既定 2.0）。大きいほど傾斜が強調される。 */
  strength?: number;
  /** true のとき左右上下をシームレス折り返しでサンプリングする。 */
  tile?: boolean;
  /** true のとき Y 軸を反転する（DirectX 系向け。既定 false = OpenGL/Godot 標準 +Y 上向き）。 */
  invertY?: boolean;
  /** セル境界を跨がないための明示セルサイズ（省略時は `src.cellSize` を使用）。 */
  cellSize?: number;
}

/**
 * PixelBuffer の height マップから決定的な 2D タンジェント空間法線マップを生成する。
 * 透明画素および影専用画素（FLAG_SHADOW）は透明のままにする。
 */
export function generateNormalMap(src: PixelBuffer, options: NormalMapOptions = {}): PixelBuffer {
  const w = src.width;
  const h = src.height;
  const strength = options.strength ?? 2.0;
  const tile = options.tile ?? false;
  const ySign = options.invertY ? -1 : 1;
  const out = new PixelBuffer(w, h);

  const cellSize = options.cellSize !== undefined ? options.cellSize : src.cellSize > 0 ? src.cellSize : 0;

  const sampleHeight = (x: number, y: number, cx0: number, cy0: number, cx1: number, cy1: number): number => {
    let sx = x;
    let sy = y;
    if (cellSize > 0) {
      sx = Math.max(cx0, Math.min(cx1, sx));
      sy = Math.max(cy0, Math.min(cy1, sy));
    } else if (tile) {
      sx = posMod(x, w);
      sy = posMod(y, h);
    } else if (sx < 0 || sy < 0 || sx >= w || sy >= h) {
      return 0;
    }
    const idx = sy * w + sx;
    if (src.rgba[idx * 4 + 3]! === 0 || (src.flags[idx]! & FLAG_SHADOW) !== 0) {
      return 0;
    }
    // 輪郭外周の画素が height=0 のままでもシルエット段差が出るよう最低値 48 を補う
    const hv = src.heightMap[idx]!;
    return (hv > 0 ? hv : 96) / 255;
  };

  for (let y = 0; y < h; y++) {
    const cy0 = cellSize > 0 ? Math.floor(y / cellSize) * cellSize : 0;
    const cy1 = cellSize > 0 ? Math.min(h - 1, cy0 + cellSize - 1) : h - 1;
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p4 = idx * 4;
      const a = src.rgba[p4 + 3]!;
      if (a === 0 || (src.flags[idx]! & FLAG_SHADOW) !== 0) continue;

      // Phase 14: draw.voxel 等の実 3D 法線オーバーライドがあればそれを直接採用する
      if (src.normalOverride && src.normalOverride[p4 + 3]! > 0) {
        out.rgba[p4] = src.normalOverride[p4]!;
        out.rgba[p4 + 1] = options.invertY ? 255 - src.normalOverride[p4 + 1]! : src.normalOverride[p4 + 1]!;
        out.rgba[p4 + 2] = src.normalOverride[p4 + 2]!;
        out.rgba[p4 + 3] = a;
        continue;
      }

      const cx0 = cellSize > 0 ? Math.floor(x / cellSize) * cellSize : 0;
      const cx1 = cellSize > 0 ? Math.min(w - 1, cx0 + cellSize - 1) : w - 1;

      // 3x3 Sobel カーネルで (dh/dx, dh/dy) を算出
      const tl = sampleHeight(x - 1, y - 1, cx0, cy0, cx1, cy1);
      const t = sampleHeight(x, y - 1, cx0, cy0, cx1, cy1);
      const tr = sampleHeight(x + 1, y - 1, cx0, cy0, cx1, cy1);
      const l = sampleHeight(x - 1, y, cx0, cy0, cx1, cy1);
      const r = sampleHeight(x + 1, y, cx0, cy0, cx1, cy1);
      const bl = sampleHeight(x - 1, y + 1, cx0, cy0, cx1, cy1);
      const b = sampleHeight(x, y + 1, cx0, cy0, cx1, cy1);
      const br = sampleHeight(x + 1, y + 1, cx0, cy0, cx1, cy1);

      const gx = (tr + 2 * r + br - (tl + 2 * l + bl)) * 0.25;
      const gy = (bl + 2 * b + br - (tl + 2 * t + tr)) * 0.25;

      // 右に向かって高さが増える（gx > 0）なら法線は左向き（nx < 0）。
      // 下に向かって高さが増える（gy > 0）なら法線は上向き（+Y 上向き空間では ny > 0）。
      let nx = -gx * strength;
      let ny = gy * strength * ySign;
      let nz = 1.0;

      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;

      out.rgba[p4] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      out.rgba[p4 + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      out.rgba[p4 + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      out.rgba[p4 + 3] = a;
    }
  }

  return out;
}
