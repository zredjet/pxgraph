// Phase 14: `@pxgraph/runtime` PxSpriteStack — ゼロ依存 Sprite Stacking リアルタイム 360° 回転レンダラ。
// `pixel.stack`（mode: "slices"）が出力した水平スライスシートを Canvas2D で任意角度・高速描画する。

import type { PxImageSource, PxSpriteStackConfig } from "./types";

const DEG2RAD = Math.PI / 180;

export class PxSpriteStack {
  readonly image: PxImageSource;
  readonly sliceSize: number;
  readonly slices: number;
  readonly columns: number;

  constructor(config: PxSpriteStackConfig) {
    this.image = config.image;
    this.sliceSize = Math.max(1, config.sliceSize);
    this.slices = Math.max(1, config.slices);
    const imgW = "naturalWidth" in config.image ? config.image.naturalWidth : config.image.width;
    this.columns = Math.max(1, config.columns ?? Math.floor(imgW / this.sliceSize));
  }

  /**
   * 指定座標 `(x, y)`（底面中央）に、角度 `angleDeg`（度数法）で Sprite Stacking 積層描画する。
   */
  draw(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    angleDeg: number,
    opts?: {
      scale?: number;
      layerSpacing?: number;
      squashY?: number;
      shadow?: boolean;
    },
  ): void {
    const scale = opts?.scale ?? 1;
    const layerSpacing = (opts?.layerSpacing ?? 1) * scale;
    const squashY = opts?.squashY ?? 0.65;
    const drawShadow = opts?.shadow ?? true;
    const rad = angleDeg * DEG2RAD;
    const half = (this.sliceSize * scale) * 0.5;

    ctx.save();
    ctx.imageSmoothingEnabled = false;

    if (drawShadow) {
      ctx.save();
      ctx.translate(Math.round(x), Math.round(y + 1 * scale));
      ctx.scale(1, squashY);
      ctx.fillStyle = "rgba(12, 14, 24, 0.42)";
      ctx.beginPath();
      ctx.ellipse(0, 0, half * 0.82, half * 0.82, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (let s = 0; s < this.slices; s++) {
      const col = s % this.columns;
      const row = Math.floor(s / this.columns);
      const sx = col * this.sliceSize;
      const sy = row * this.sliceSize;
      const ly = Math.round(y - s * layerSpacing);

      ctx.save();
      ctx.translate(Math.round(x), ly);
      ctx.scale(1, squashY);
      ctx.rotate(rad);
      ctx.drawImage(
        this.image,
        sx,
        sy,
        this.sliceSize,
        this.sliceSize,
        -half,
        -half,
        this.sliceSize * scale,
        this.sliceSize * scale,
      );
      ctx.restore();
    }

    ctx.restore();
  }
}
