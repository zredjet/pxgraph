import { pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "draw.floodFill",
  summary: "入力画像の指定座標 at=[x, y] から同じ色・透明の連結領域を 4 近傍で塗りつぶす。輪郭線で囲った内側を一括塗りするときに使う",
  inputs: {
    in: { doc: "塗りつぶす元の画像" },
  },
  params: {
    at: p.vec2({ default: [8, 8], doc: "塗り始めの座標 [x, y]（整数 px）" }),
    color: p.color({ default: "#ffffff", doc: "塗り色（ramp 未指定時に使用）" }),
    ramp: p.ramp({ doc: "パレットランプ参照。指定すると塗った領域が pixel.shade の対象になる" }),
    tone: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "ramp 指定時の初期明度位置" }),
    height: p.int({ default: 170, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "塗った領域の高さ（1〜255）" }),
    dome: p.bool({ default: false, doc: "true にすると境界からの距離に応じてドーム状の高さ勾配を付ける" }),
  },
  example: { in: "wireframe", at: [8, 8], ramp: "@steel", dome: true },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const out = src.clone();
    const w = out.width;
    const h = out.height;
    const [sxRaw, syRaw] = ctx.vec2("at");
    const sx = Math.round(sxRaw);
    const sy = Math.round(syRaw);
    if (sx < 0 || sx >= w || sy < 0 || sy >= h) return out;

    const rampVal = ctx.ramp("ramp");
    const tone = ctx.number("tone");
    const fillColor = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : (ctx.color("color") ?? [255, 255, 255, 255]);
    const baseHeight = ctx.int("height");
    const dome = ctx.bool("dome");

    const startP = (sy * w + sx) * 4;
    const tr = src.rgba[startP]!;
    const tg = src.rgba[startP + 1]!;
    const tb = src.rgba[startP + 2]!;
    const ta = src.rgba[startP + 3]!;

    const visited = new Uint8Array(w * h);
    const queue: number[] = [sy * w + sx];
    visited[sy * w + sx] = 1;
    const filled: number[] = [];

    const matches = (idx: number): boolean => {
      const p4 = idx * 4;
      return src.rgba[p4] === tr && src.rgba[p4 + 1] === tg && src.rgba[p4 + 2] === tb && src.rgba[p4 + 3] === ta;
    };

    for (let head = 0; head < queue.length; head++) {
      const idx = queue[head]!;
      filled.push(idx);
      const x = idx % w;
      const y = Math.floor(idx / w);
      const neighbors: [number, number][] = [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ];
      for (const [nx, ny] of neighbors) {
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const nIdx = ny * w + nx;
        if (visited[nIdx] === 1 || !matches(nIdx)) continue;
        visited[nIdx] = 1;
        queue.push(nIdx);
      }
    }

    if (!dome) {
      for (const idx of filled) {
        const x = idx % w;
        const y = Math.floor(idx / w);
        out.setPixel(x, y, fillColor, rampVal.rampId, baseHeight, 1, false);
      }
      return out;
    }

    // BFS で境界距離を求めてドーム高さを付与
    const dist = new Int16Array(w * h).fill(-1);
    const dq: number[] = [];
    for (const idx of filled) {
      const x = idx % w;
      const y = Math.floor(idx / w);
      const isEdge =
        x === 0 ||
        x === w - 1 ||
        y === 0 ||
        y === h - 1 ||
        visited[y * w + (x - 1)] === 0 ||
        visited[y * w + (x + 1)] === 0 ||
        visited[(y - 1) * w + x] === 0 ||
        visited[(y + 1) * w + x] === 0;
      if (isEdge) {
        dist[idx] = 0;
        dq.push(idx);
      }
    }
    let maxD = 1;
    for (let head = 0; head < dq.length; head++) {
      const idx = dq[head]!;
      const d = dist[idx]!;
      if (d > maxD) maxD = d;
      const x = idx % w;
      const y = Math.floor(idx / w);
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ] as const) {
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const nIdx = ny * w + nx;
        if (visited[nIdx] === 1 && dist[nIdx] === -1) {
          dist[nIdx] = d + 1;
          dq.push(nIdx);
        }
      }
    }
    for (const idx of filled) {
      const x = idx % w;
      const y = Math.floor(idx / w);
      const u = Math.max(0, dist[idx]!) / maxD;
      const hv = Math.round(baseHeight * (0.28 + 0.72 * Math.sqrt(u)));
      out.setPixel(x, y, fillColor, rampVal.rampId, hv, 1, false);
    }
    return out;
  },
});
