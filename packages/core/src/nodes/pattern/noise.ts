import { hash01, posMod } from "../../graph/hash";
import { PixelBuffer, bayerThreshold, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "pattern.noise",
  summary:
    "決定的・シームレス対応のドットノイズ模様を作る。既定 mode=value（threshold=0）はキャンバス全面を不透明で塗る。下層レイヤーへ質感だけ重ねたい場合は mode=speckle、threshold>0、mask 入力、または composite.layers の overlay/softLight/clip＋opacity/dither を併用する",
  inputs: {
    mask: {
      optional: true,
      doc: "任意マスク入力。接続するとマスクが不透明な画素（alpha > 0）の範囲だけにノイズを生成する",
    },
  },
  params: {
    mode: p.enum({
      default: "value",
      options: ["value", "speckle", "dither"],
      doc: "value は滑らかなタイル対応値ノイズ（threshold=0 では全面不透明塗り）、speckle は density 確率で散る粒（透明抜き）、dither は Bayer ディザ（透明抜き）",
    }),
    scale: p.int({ default: 2, min: 1, max: 32, hardMin: 1, doc: "ノイズ格子の大きさ（px）。1 で 1px ごと、2〜4 で塊のある模様になる" }),
    density: p.number({ default: 0.25, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "mode=speckle で粒を置く確率（0〜1）、mode=dither の濃さ" }),
    threshold: p.number({
      default: 0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "mode=value 時の透明抜きしきい値（0〜1）。0（既定）は全面不透明塗り、>0 でノイズ値が threshold 未満の画素を透明にして下層を透かせる",
    }),
    contrast: p.number({ default: 1.0, min: 0.2, max: 3, hardMin: 0.1, doc: "明暗のコントラスト（mode=value）" }),
    color: p.color({ default: "#ffffff", doc: "塗り色（mode=speckle または ramp 未指定時に使用）" }),
    ramp: p.ramp({ doc: "パレットランプ参照。mode=value ではノイズ値をランプ段階へ割り当て、pixel.shade でも利用できる" }),
    heightMin: p.int({ default: 80, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "ノイズ 0 に対応する高さ" }),
    heightMax: p.int({ default: 210, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "ノイズ 1 に対応する高さ" }),
    offset: p.vec2({ default: [0, 0], doc: "模様のずらし [x, y]（px）" }),
    tile: p.bool({ default: true, doc: "true にするとキャンバス端で継ぎ目なくループする" }),
    seed: p.int({ default: 1, animatable: false, doc: "乱数シード（整数）" }),
  },
  example: { mode: "speckle", scale: 1, density: 0.18, color: "@brick[0]", seed: 4 },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const buf = new PixelBuffer(w, h);
    const mode = ctx.enumVal("mode");
    const scale = Math.max(1, ctx.int("scale"));
    const density = ctx.number("density");
    const threshold = ctx.number("threshold");
    const contrast = ctx.number("contrast");
    const rampVal = ctx.ramp("ramp");
    const flatColor = ctx.color("color") ?? [255, 255, 255, 255];
    const hMin = ctx.int("heightMin");
    const hMax = ctx.int("heightMax");
    const [ox, oy] = ctx.vec2("offset");
    const tile = ctx.bool("tile");
    const seed = ctx.int("seed");
    const maskBuf = ctx.input("mask");

    const gridW = Math.max(1, Math.round(w / scale));
    const gridH = Math.max(1, Math.round(h / scale));

    const sampleCell = (gx: number, gy: number): number => {
      const cx = tile ? posMod(gx, gridW) : gx;
      const cy = tile ? posMod(gy, gridH) : gy;
      return hash01(cx, cy, seed, 101);
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (maskBuf) {
          if (x >= maskBuf.width || y >= maskBuf.height || maskBuf.rgba[(y * maskBuf.width + x) * 4 + 3]! === 0) {
            continue;
          }
        }
        const sx = x + Math.round(ox);
        const sy = y + Math.round(oy);

        if (mode === "speckle") {
          const gx = Math.floor(sx / scale);
          const gy = Math.floor(sy / scale);
          const r = sampleCell(gx, gy);
          if (r >= density) continue;
          const v = density > 0 ? r / density : 0.5;
          const hv = Math.round(hMin + (hMax - hMin) * (1 - v));
          const col = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, 1 - v) : flatColor;
          if (col[3] > 0) buf.setPixel(x, y, col, rampVal.rampId, hv, 1, false);
          continue;
        }

        if (mode === "dither") {
          const th = bayerThreshold("bayer4", sx, sy) + 0.5;
          if (density <= th) continue;
          const col = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, density) : flatColor;
          if (col[3] > 0) buf.setPixel(x, y, col, rampVal.rampId, Math.round((hMin + hMax) / 2), 1, false);
          continue;
        }

        // value ノイズ（タイル対応の双線形補間）
        const fx = (tile ? posMod(sx, w) : sx) / scale;
        const fy = (tile ? posMod(sy, h) : sy) / scale;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = fx - x0;
        const ty = fy - y0;
        const ux = tx * tx * (3 - 2 * tx);
        const uy = ty * ty * (3 - 2 * ty);
        const n00 = sampleCell(x0, y0);
        const n10 = sampleCell(x0 + 1, y0);
        const n01 = sampleCell(x0, y0 + 1);
        const n11 = sampleCell(x0 + 1, y0 + 1);
        const top = n00 + (n10 - n00) * ux;
        const bot = n01 + (n11 - n01) * ux;
        const raw = top + (bot - top) * uy;
        const val = Math.max(0, Math.min(1, 0.5 + (raw - 0.5) * contrast));
        if (threshold > 0 && val < threshold) continue;
        const toneVal = threshold > 0 && threshold < 1 ? (val - threshold) / (1 - threshold) : val;
        const hv = Math.round(hMin + (hMax - hMin) * toneVal);
        const col = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, toneVal) : flatColor;
        if (col[3] > 0) buf.setPixel(x, y, col, rampVal.rampId, hv, 1, false);
      }
    }
    return buf;
  },
});
