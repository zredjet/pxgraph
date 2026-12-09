import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "output.sheet",
  summary: "最終出力ノード。1 フレームなら単体 PNG、複数フレームならスプライトシート PNG とメタ JSON（*.sheet.json）を書き出す",
  inputs: {
    in: { doc: "書き出す最終画像" },
  },
  params: {
    columns: p.int({ default: 0, min: 0, max: 64, hardMin: 0, animatable: false, doc: "スプライトシートの横並び列数。0 は横 1 列に並べる" }),
    paddingPx: p.int({ default: 0, min: 0, max: 32, hardMin: 0, animatable: false, doc: "フレーム間の余白（px）" }),
    scale: p.int({ default: 1, min: 1, max: 16, hardMin: 1, hardMax: 16, animatable: false, doc: "成果物 PNG の整数倍ニアレスト拡大（通常は 1）" }),
    normal: p.bool({ default: false, animatable: false, doc: "true にすると高さマップから 2D 法線マップ（<名前>.normal.png）を同時書き出しする" }),
    normalStrength: p.number({ default: 2.0, min: 0.2, max: 8.0, hardMin: 0.1, hardMax: 16.0, animatable: false, doc: "法線マップの凹凸強度（normal: true 時に有効）" }),
    emissive: p.bool({ default: false, animatable: false, doc: "true にすると HD-2D 自発光マップ（<名前>.emissive.png）を同時書き出しする" }),
    specular: p.bool({ default: false, animatable: false, doc: "true にすると HD-2D スペキュラマップ（<名前>.specular.png）を同時書き出しする" }),
  },
  example: { in: "lined", scale: 1 },
  execute(ctx) {
    return ctx.requireInput("in").clone();
  },
});

export function packSheet(
  frames: readonly PixelBuffer[],
  columnsRaw: number,
  paddingPx: number,
  scale: number,
): { buffer: PixelBuffer; rects: [number, number, number, number][] } {
  const count = frames.length;
  const fw = frames[0]!.width * scale;
  const fh = frames[0]!.height * scale;
  const cols = columnsRaw > 0 ? Math.min(count, columnsRaw) : count;
  const rows = Math.ceil(count / cols);
  const sheetW = cols * fw + Math.max(0, cols - 1) * paddingPx;
  const sheetH = rows * fh + Math.max(0, rows - 1) * paddingPx;
  const out = new PixelBuffer(sheetW, sheetH);
  const rects: [number, number, number, number][] = [];

  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const ox = col * (fw + paddingPx);
    const oy = row * (fh + paddingPx);
    rects.push([ox, oy, fw, fh]);
    const src = frames[i]!;
    for (let y = 0; y < src.height; y++) {
      for (let x = 0; x < src.width; x++) {
        const sp = (y * src.width + x) * 4;
        const a = src.rgba[sp + 3]!;
        if (a === 0) continue;
        const r = src.rgba[sp]!;
        const g = src.rgba[sp + 1]!;
        const b = src.rgba[sp + 2]!;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const dp = ((oy + y * scale + sy) * sheetW + (ox + x * scale + sx)) * 4;
            out.rgba[dp] = r;
            out.rgba[dp + 1] = g;
            out.rgba[dp + 2] = b;
            out.rgba[dp + 3] = a;
          }
        }
      }
    }
  }
  return { buffer: out, rects };
}
