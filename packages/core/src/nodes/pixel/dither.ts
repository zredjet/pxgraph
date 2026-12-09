import { colorDistSq, colorLuma } from "../../graph/color";
import { ACTIVE_DITHER_MODES, FLAG_SHADOW, ditherThreshold, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

function packRgb(rgba: Uint8Array, idx: number): number {
  const p4 = idx * 4;
  return (rgba[p4]! << 16) | (rgba[p4 + 1]! << 8) | rgba[p4 + 2]!;
}

export default defineNode({
  type: "pixel.dither",
  summary:
    "入力画像を Bayer / 市松 / ブルーノイズ有機点描 / 45度・135度斜線ハッチング / クロスハッチ / ハーフトーン / スキャンラインの芸術ディザで指定ランプ（または元ランプ）へ量子化する。edgeOnly=true で広い面を汚さずトーン境界帯だけに網掛けできる",
  inputs: {
    in: { doc: "ディザを掛ける入力画像" },
  },
  params: {
    mode: p.enum({
      default: "bayer4",
      options: ACTIVE_DITHER_MODES,
      doc: "ディザ行列の種類（bayer4/bayer2/checker/blueNoise=有機点描/hatch45・hatch135=斜線版画/crosshatch=クロスハッチ/halftone=網点/scanline=横線）",
    }),
    ramp: p.ramp({ doc: "量子化先のパレットランプ。省略すると各画素が元々持つランプを使う" }),
    maskRamp: p.ramp({ doc: '省略可。指定するとこのパレットランプの画素だけにディザを限定適用する（例: "@cape" だけクロスハッチ）' }),
    strength: p.number({
      default: 0.7,
      min: 0,
      max: 1.5,
      hardMin: 0,
      hardMax: 2,
      doc: "ディザの強さ（0 で純粋量子化、0.5〜1.0 で網掛け・ハッチング階調）",
    }),
    edgeOnly: p.bool({
      default: false,
      doc: "true にすると広いベタ面（クラスター内部）を一切汚さず、同一パーツ内のトーン変化境界（edgeWidth 以内）だけに美しいディザを配置する",
    }),
    edgeWidth: p.int({
      default: 2,
      min: 1,
      max: 6,
      hardMin: 1,
      hardMax: 12,
      doc: "edgeOnly=true 時にディザを適用するトーン境界からの距離（px）",
    }),
    preserveEmissive: p.bool({
      default: true,
      doc: "true にすると自発光（emissiveMap > 0）画素を保護する（edgeOnly / maskRamp 使用時）",
    }),
  },
  example: { in: "shaded", mode: "blueNoise", edgeOnly: true, edgeWidth: 2, strength: 0.75 },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const out = src.clone();
    const w = src.width;
    const h = src.height;
    const mode = ctx.enumVal("mode") as DitherMode;
    const targetRamp = ctx.ramp("ramp");
    const maskRamp = ctx.ramp("maskRamp");
    const strength = ctx.number("strength");
    const edgeOnly = ctx.bool("edgeOnly");
    const edgeWidth = ctx.int("edgeWidth");
    const preserveEmissive = ctx.bool("preserveEmissive");

    // edgeOnly=true 時: 同一ランプ・同一レイヤー内で隣接画素と色が異なる境界からのマンハッタン距離マップを作成
    let nearBoundary: Uint8Array | null = null;
    if (edgeOnly) {
      const dist = new Uint8Array(w * h);
      dist.fill(255);
      const queue = new Int32Array(w * h);
      let head = 0;
      let tail = 0;

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (src.rgba[idx * 4 + 3]! === 0) continue;
          const rid = src.rampId[idx]!;
          const lid = src.layerId[idx]!;
          const selfKey = packRgb(src.rgba, idx);
          let touchesToneDiff = false;
          const nbs: readonly [number, number][] = [
            [x - 1, y],
            [x + 1, y],
            [x, y - 1],
            [x, y + 1],
          ];
          for (const [nx, ny] of nbs) {
            if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
            const nIdx = ny * w + nx;
            if (src.rgba[nIdx * 4 + 3]! === 0) continue;
            if (src.rampId[nIdx]! === rid && src.layerId[nIdx]! === lid && packRgb(src.rgba, nIdx) !== selfKey) {
              touchesToneDiff = true;
              break;
            }
          }
          if (touchesToneDiff) {
            dist[idx] = 0;
            queue[tail++] = idx;
          }
        }
      }

      const maxD = Math.max(0, edgeWidth - 1);
      while (head < tail) {
        const ci = queue[head++]!;
        const cd = dist[ci]!;
        if (cd >= maxD) continue;
        const cx = ci % w;
        const cy = (ci - cx) / w;
        const rid = src.rampId[ci]!;
        const lid = src.layerId[ci]!;
        const nbs: readonly [number, number][] = [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ];
        for (const [nx, ny] of nbs) {
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const ni = ny * w + nx;
          if (dist[ni]! <= cd + 1 || src.rgba[ni * 4 + 3]! === 0) continue;
          if (src.rampId[ni]! !== rid || src.layerId[ni]! !== lid) continue;
          dist[ni] = cd + 1;
          queue[tail++] = ni;
        }
      }
      nearBoundary = dist;
    }

    const selectiveMode = edgeOnly || maskRamp.rampId > 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        const a = src.rgba[p4 + 3]!;
        if (a === 0) continue;

        if (selectiveMode) {
          if ((src.flags[idx]! & FLAG_SHADOW) !== 0) continue;
          if (preserveEmissive && src.emissiveMap[idx]! > 0) continue;
          if (maskRamp.rampId > 0 && src.rampId[idx]! !== maskRamp.rampId) continue;
        }
        if (nearBoundary && nearBoundary[idx]! >= edgeWidth) continue;

        const rId = targetRamp.ramp ? targetRamp.rampId : src.rampId[idx]!;
        const ramp = targetRamp.ramp ?? (rId > 0 ? ctx.palette.rampsById[rId] : undefined);
        if (!ramp || ramp.colors.length < 2) continue;

        const th = ditherThreshold(mode, x, y) * strength;

        if (edgeOnly && !targetRamp.ramp) {
          // 既にランプ量子化済みの画像では現在段と隣接段の間だけで境界ディザを掛ける（全体明度を変えない）
          let curCi = 0;
          let bestD = Infinity;
          const selfRgba: readonly [number, number, number, number] = [src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!, 255];
          for (let i = 0; i < ramp.colors.length; i++) {
            const d = colorDistSq(selfRgba, ramp.colors[i]!);
            if (d < bestD) {
              bestD = d;
              curCi = i;
            }
          }
          // 周囲 4 近傍の同一ランプ平均段との中間値へディザ
          let sumCi = curCi * 2;
          let cnt = 2;
          const nbs: readonly [number, number][] = [
            [x - 1, y],
            [x + 1, y],
            [x, y - 1],
            [x, y + 1],
          ];
          for (const [nx, ny] of nbs) {
            if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
            const ni = ny * w + nx;
            if (src.rgba[ni * 4 + 3]! === 0 || src.rampId[ni]! !== rId) continue;
            const np = ni * 4;
            let nCi = 0;
            let nBest = Infinity;
            const nRgba: readonly [number, number, number, number] = [src.rgba[np]!, src.rgba[np + 1]!, src.rgba[np + 2]!, 255];
            for (let i = 0; i < ramp.colors.length; i++) {
              const d = colorDistSq(nRgba, ramp.colors[i]!);
              if (d < nBest) {
                nBest = d;
                nCi = i;
              }
            }
            sumCi += nCi;
            cnt++;
          }
          const avgCi = sumCi / cnt;
          const nextCi = Math.min(ramp.colors.length - 1, Math.max(0, Math.round(avgCi + th)));
          const col = ramp.colors[nextCi]!;
          out.rgba[p4] = col[0];
          out.rgba[p4 + 1] = col[1];
          out.rgba[p4 + 2] = col[2];
          out.rgba[p4 + 3] = a === 255 ? col[3] : a;
          out.rampId[idx] = ramp.id;
          continue;
        }

        const luma = colorLuma([src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!, a]);
        const scaled = Math.max(0, Math.min(1, luma + th / (ramp.colors.length - 1))) * (ramp.colors.length - 1);
        const ci = Math.min(ramp.colors.length - 1, Math.max(0, Math.round(scaled)));
        const col = ramp.colors[ci]!;
        out.rgba[p4] = col[0];
        out.rgba[p4 + 1] = col[1];
        out.rgba[p4 + 2] = col[2];
        out.rgba[p4 + 3] = a === 255 ? col[3] : a;
        out.rampId[idx] = ramp.id;
      }
    }
    return out;
  },
});
