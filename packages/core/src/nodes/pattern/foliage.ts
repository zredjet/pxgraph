import { hash01, posMod } from "../../graph/hash";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "pattern.foliage",
  summary: "シームレス対応の葉クラスター・草むら・苔模様を描く。草原タイル・木冠・茂み・ダンジョンの苔に使う",
  inputs: {},
  params: {
    clusters: p.int({ default: 12, min: 1, max: 64, hardMin: 1, doc: "葉・草の塊（クラスター）の個数" }),
    leafSize: p.int({ default: 4, min: 2, max: 12, hardMin: 2, doc: "1 クラスターの基準幅（px）" }),
    style: p.enum({ default: "tuft", options: ["tuft", "canopy"], doc: "tuft は草原の草束、canopy は丸い葉の茂み・樹冠" }),
    ramp: p.ramp({ doc: "葉・草のパレットランプ（例: \"@grass\"）" }),
    bgColor: p.color({ default: "", optional: true, doc: "下地の地面/影色（省略すると透明背景にクラスターだけを描く）" }),
    tile: p.bool({ default: true, doc: "true にするとキャンバス端を折り返してシームレスにする" }),
    seed: p.int({ default: 1, animatable: false, doc: "乱数シード（整数）" }),
  },
  example: { clusters: 14, leafSize: 4, style: "tuft", ramp: "@grass", bgColor: "@grass[1]", tile: true, seed: 3 },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const buf = new PixelBuffer(w, h);
    const clusters = ctx.int("clusters");
    const leafSize = ctx.int("leafSize");
    const style = ctx.enumVal("style");
    const rampVal = ctx.ramp("ramp");
    const bgColor = ctx.color("bgColor");
    const tile = ctx.bool("tile");
    const seed = ctx.int("seed");

    if (bgColor && bgColor[3] > 0) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          buf.setPixel(x, y, bgColor, rampVal.rampId, 96, 1, false);
        }
      }
    }

    const baseFill = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, 0.65) : ([99, 199, 77, 255] as const);

    // 層状に小さな塊を配置（上側のクラスターほど高い height を持ち、pixel.shade で立体的な茂みになる）
    for (let i = 0; i < clusters; i++) {
      const cx = Math.floor(hash01(i, seed, 701) * w);
      const cy = Math.floor(hash01(i, seed, 709) * h);
      const sizeVar = Math.max(2, leafSize + Math.round((hash01(i, seed, 719) - 0.5) * 2));
      const baseH = 140 + Math.round((i / Math.max(1, clusters - 1)) * 95);

      if (style === "tuft") {
        // 小さな V 字 / 3 本草束
        const bladeH = Math.max(2, Math.round(sizeVar * 0.8));
        const offsets: [number, number, number][] = [
          [0, 0, baseH - 25],
          [-1, -1, baseH + 10],
          [0, -1, baseH + 15],
          [1, -1, baseH - 5],
        ];
        if (bladeH >= 3) {
          offsets.push([-1, -2, baseH + 25], [1, -2, baseH + 5]);
        }
        for (const [ox, oy, hv] of offsets) {
          const px = tile ? posMod(cx + ox, w) : cx + ox;
          const py = tile ? posMod(cy + oy, h) : cy + oy;
          if (px >= 0 && px < w && py >= 0 && py < h) {
            buf.setPixel(px, py, baseFill, rampVal.rampId, hv, 2 + (i % 60), false);
          }
        }
      } else {
        // 丸い葉クラスター（ドーム高さ）
        const rx = sizeVar / 2;
        const ry = Math.max(1, (sizeVar - 1) / 2);
        const minX = -Math.ceil(rx);
        const maxX = Math.ceil(rx);
        const minY = -Math.ceil(ry);
        const maxY = Math.ceil(ry);
        for (let oy = minY; oy <= maxY; oy++) {
          for (let ox = minX; ox <= maxX; ox++) {
            const nx = ox / rx;
            const ny = oy / ry;
            const r2 = nx * nx + ny * ny;
            if (r2 > 1.0) continue;
            const hv = Math.round(baseH * (0.45 + 0.55 * Math.sqrt(1 - r2)));
            buf.setPixel(cx + ox, cy + oy, baseFill, rampVal.rampId, hv, 2 + (i % 60), tile);
          }
        }
      }
    }
    return buf;
  },
});
