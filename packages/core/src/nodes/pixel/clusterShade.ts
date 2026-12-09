// Phase 11: pixel.clusterShade — ドット絵本来の「クラスター塗り」整理 & アンチバンディング仕上げノード。
// 同一ランプ内の 1〜2px 孤立陰影粒を周囲の支配的トーンへ統合し、輪郭に沿った枕塗りバンディングや内部ジャギーを滑らかに整える。

import { FLAG_SHADOW, PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

function packRgb(rgba: Uint8Array, idx: number): number {
  const p4 = idx * 4;
  return (rgba[p4]! << 16) | (rgba[p4 + 1]! << 8) | rgba[p4 + 2]!;
}

export default defineNode({
  type: "pixel.clusterShade",
  summary:
    "pixel.shade 後の陰影をドット絵らしい大きな面（クラスター）へ統合し、1〜2px の細かな陰影ノイズ・輪郭沿いバンディング・内部ジャギーを整理する。外周シルエット・輪郭線・目などの非ランプ画素は厳密に保護する",
  inputs: {
    in: { doc: "クラスター整理する入力画像（pixel.shade 後・pixel.outline 前後どちらでも使用可）" },
  },
  params: {
    minCluster: p.int({
      default: 3,
      min: 1,
      max: 8,
      hardMin: 1,
      hardMax: 16,
      doc: "同一ランプ内でこの画素数未満の極小陰影クラスターを周囲の最頻トーンへ吸収する（3 で 1〜2px の細粒を統合）",
    }),
    antiBanding: p.bool({
      default: true,
      doc: "true にすると輪郭線直下で 1px 幅に並走するバンディング（枕塗り段差）を緩和する",
    }),
    smoothJaggies: p.bool({
      default: true,
      doc: "true にするとクラスター境界の 1px 飛び出し（内部ジャギー）を周囲色へ馴染ませる",
    }),
    preserveEmissive: p.bool({
      default: true,
      doc: "true にすると自発光（emissiveMap > 0）画素を保護する",
    }),
    passes: p.int({
      default: 1,
      min: 1,
      max: 3,
      hardMin: 1,
      hardMax: 5,
      doc: "整理パスの反復回数（1〜2 が推奨）",
    }),
  },
  example: {
    in: "shaded",
    minCluster: 3,
    antiBanding: true,
    smoothJaggies: true,
    passes: 1,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const cur = src.clone();

    const minCluster = ctx.int("minCluster");
    const antiBanding = ctx.bool("antiBanding");
    const smoothJaggies = ctx.bool("smoothJaggies");
    const preserveEmissive = ctx.bool("preserveEmissive");
    const passes = ctx.int("passes");

    const isEditable = (buf: PixelBuffer, idx: number): boolean => {
      if (buf.rgba[idx * 4 + 3]! < 255) return false;
      if (buf.rampId[idx]! === 0) return false; // ランプ塗り画素のみ対象（目・装飾・輪郭を保護）
      const fl = buf.flags[idx]!;
      if ((fl & FLAG_SHADOW) !== 0) return false;
      if (preserveEmissive && buf.emissiveMap[idx]! > 0) return false;
      return true;
    };

    const DIRS4: readonly [number, number][] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    for (let pass = 0; pass < passes; pass++) {
      // 1. 同一ランプ・同一色 4-連結クラスターの極小島吸収（minCluster 未満を隣接最頻色へ統合）
      if (minCluster > 1) {
        const visited = new Uint8Array(w * h);
        const nextRgba = new Uint8Array(cur.rgba);
        const queue = new Int32Array(w * h);

        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const startIdx = y * w + x;
            if (visited[startIdx] === 1 || !isEditable(cur, startIdx)) continue;
            const rid = cur.rampId[startIdx]!;
            const lid = cur.layerId[startIdx]!;
            const colKey = packRgb(cur.rgba, startIdx);

            let head = 0;
            let tail = 0;
            queue[tail++] = startIdx;
            visited[startIdx] = 1;
            const members: number[] = [];

            while (head < tail) {
              const ci = queue[head++]!;
              members.push(ci);
              const cx = ci % w;
              const cy = (ci - cx) / w;
              for (const [dx, dy] of DIRS4) {
                const nx = cx + dx;
                const ny = cy + dy;
                if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                const ni = ny * w + nx;
                if (visited[ni] === 1 || !isEditable(cur, ni)) continue;
                if (cur.rampId[ni]! === rid && cur.layerId[ni]! === lid && packRgb(cur.rgba, ni) === colKey) {
                  visited[ni] = 1;
                  queue[tail++] = ni;
                }
              }
            }

            if (members.length < minCluster) {
              // 周囲の同一ランプ隣接色のうち最頻色を探す
              const borderCounts = new Map<number, number>();
              for (const mi of members) {
                const mx = mi % w;
                const my = (mi - mx) / w;
                for (const [dx, dy] of DIRS4) {
                  const nx = mx + dx;
                  const ny = my + dy;
                  if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                  const ni = ny * w + nx;
                  if (!isEditable(cur, ni)) continue;
                  if (cur.rampId[ni]! !== rid || cur.layerId[ni]! !== lid) continue;
                  const nk = packRgb(cur.rgba, ni);
                  if (nk === colKey) continue;
                  borderCounts.set(nk, (borderCounts.get(nk) ?? 0) + 1);
                }
              }
              let bestKey = -1;
              let bestCnt = 0;
              for (const [k, cnt] of borderCounts) {
                if (cnt > bestCnt || (cnt === bestCnt && k < bestKey)) {
                  bestCnt = cnt;
                  bestKey = k;
                }
              }
              if (bestKey >= 0) {
                const nr = (bestKey >> 16) & 255;
                const ng = (bestKey >> 8) & 255;
                const nb = bestKey & 255;
                for (const mi of members) {
                  const p4 = mi * 4;
                  nextRgba[p4] = nr;
                  nextRgba[p4 + 1] = ng;
                  nextRgba[p4 + 2] = nb;
                }
              }
            }
          }
        }
        cur.rgba.set(nextRgba);
      }

      // 2. 内部ジャギー緩和（4 近傍のうち 3 つ以上が同一ランプの別色なら馴染ませる）
      if (smoothJaggies) {
        const nextRgba = new Uint8Array(cur.rgba);
        for (let y = 1; y < h - 1; y++) {
          for (let x = 1; x < w - 1; x++) {
            const idx = y * w + x;
            if (!isEditable(cur, idx)) continue;
            const rid = cur.rampId[idx]!;
            const lid = cur.layerId[idx]!;
            const selfKey = packRgb(cur.rgba, idx);

            const counts = new Map<number, number>();
            let sameCount = 0;
            for (const [dx, dy] of DIRS4) {
              const ni = (y + dy) * w + (x + dx);
              if (!isEditable(cur, ni) || cur.rampId[ni]! !== rid || cur.layerId[ni]! !== lid) continue;
              const nk = packRgb(cur.rgba, ni);
              if (nk === selfKey) sameCount++;
              else counts.set(nk, (counts.get(nk) ?? 0) + 1);
            }
            if (sameCount <= 1) {
              for (const [nk, cnt] of counts) {
                if (cnt >= 3) {
                  const p4 = idx * 4;
                  nextRgba[p4] = (nk >> 16) & 255;
                  nextRgba[p4 + 1] = (nk >> 8) & 255;
                  nextRgba[p4 + 2] = nk & 255;
                  break;
                }
              }
            }
          }
        }
        cur.rgba.set(nextRgba);
      }

      // 3. アンチバンディング（外周に平行な 1px 孤立帯を内側クラスターへ寄せる）
      if (antiBanding) {
        const nextRgba = new Uint8Array(cur.rgba);
        const isEdgeBoundary = (x: number, y: number): boolean => {
          for (const [dx, dy] of DIRS4) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || nx >= w || ny < 0 || ny >= h) return true;
            const ni = ny * w + nx;
            if (cur.rgba[ni * 4 + 3]! < 255 || cur.rampId[ni]! === 0) return true;
          }
          return false;
        };

        for (let y = 1; y < h - 1; y++) {
          for (let x = 1; x < w - 1; x++) {
            const idx = y * w + x;
            if (!isEditable(cur, idx) || !isEdgeBoundary(x, y)) continue;
            const rid = cur.rampId[idx]!;
            const lid = cur.layerId[idx]!;
            const selfKey = packRgb(cur.rgba, idx);

            // 外周に沿った 1px 帯（反対側が別の同一ランプ色かつ左右も同色でない角点）を整理
            const nKey = isEditable(cur, idx - w) && cur.rampId[idx - w] === rid && cur.layerId[idx - w] === lid ? packRgb(cur.rgba, idx - w) : -1;
            const sKey = isEditable(cur, idx + w) && cur.rampId[idx + w] === rid && cur.layerId[idx + w] === lid ? packRgb(cur.rgba, idx + w) : -1;
            const wKey = isEditable(cur, idx - 1) && cur.rampId[idx - 1] === rid && cur.layerId[idx - 1] === lid ? packRgb(cur.rgba, idx - 1) : -1;
            const eKey = isEditable(cur, idx + 1) && cur.rampId[idx + 1] === rid && cur.layerId[idx + 1] === lid ? packRgb(cur.rgba, idx + 1) : -1;

            const neighbors = [nKey, sKey, wKey, eKey].filter((k) => k >= 0);
            if (neighbors.length < 2) continue;
            const sameN = neighbors.filter((k) => k === selfKey).length;
            const other = neighbors.filter((k) => k !== selfKey);
            if (sameN === 0 && other.length >= 2 && other[0] === other[1]) {
              const nk = other[0]!;
              const p4 = idx * 4;
              nextRgba[p4] = (nk >> 16) & 255;
              nextRgba[p4 + 1] = (nk >> 8) & 255;
              nextRgba[p4 + 2] = nk & 255;
            }
          }
        }
        cur.rgba.set(nextRgba);
      }
    }

    return cur;
  },
});
