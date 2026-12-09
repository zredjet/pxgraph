// @pxgraph/runtime: PxParallaxStage — 視差多層背景の無限水平スクロール描画。

import type { PxParallaxLayerInput } from "./types";

export class PxParallaxStage {
  private readonly layers: readonly PxParallaxLayerInput[];

  constructor(layers: readonly PxParallaxLayerInput[]) {
    this.layers = [...layers];
  }

  /** カメラ X 座標に応じて各層を独立速度で水平ループ描画する。 */
  draw(ctx: CanvasRenderingContext2D, cameraX: number, viewWidth: number, offsetY = 0, scale = 1): void {
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    for (const layer of this.layers) {
      const img = layer.image;
      const lw = ("naturalWidth" in img ? img.naturalWidth : img.width) * scale;
      const lh = ("naturalHeight" in img ? img.naturalHeight : img.height) * scale;
      if (lw <= 0 || lh <= 0) continue;
      const shift = Math.round(cameraX * layer.speed * scale);
      const off = ((shift % lw) + lw) % lw;
      const y = Math.round((offsetY + (layer.y ?? 0)) * scale);
      for (let rx = -off; rx < viewWidth; rx += lw) {
        ctx.drawImage(img, rx, y, lw, lh);
      }
    }
    ctx.restore();
  }
}
