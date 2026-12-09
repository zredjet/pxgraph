// Phase 17: pixel.weather — 法線・曲率・AO・高さ段差駆動の表面ウェザリング＆自然堆積＆微細質感ノード。
// 純粋 CPU 整数グリッド・完全決定的・半透明ゼロ。シルエット・目・輪郭・自発光を厳密保護する。

import { colorDistSq } from "../../graph/color";
import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { FLAG_SHADOW, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export const WEATHER_MODES = ["wear", "accumulate", "grime", "cracks", "microTex"] as const;
export const WEATHER_TEXTURES = ["hammered", "stipple", "fur", "scales", "grain"] as const;

type WeatherMode = (typeof WEATHER_MODES)[number];
type WeatherTexture = (typeof WEATHER_TEXTURES)[number];

function findClosestRampIdx(colors: readonly Rgba[], r: number, g: number, b: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < colors.length; i++) {
    const c = colors[i]!;
    const d = colorDistSq([r, g, b, 255], [c[0], c[1], c[2], 255]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** 2x2 ブロック補間による滑らかな決定的コヒーレントノイズ（0..1）。1px 砂嵐を防ぎ自然な塊を作る。 */
function coherentNoise(seed: number, x: number, y: number, cell: number): number {
  const fx = x / cell;
  const fy = y / cell;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const v00 = hash01(seed, x0, y0);
  const v10 = hash01(seed, x0 + 1, y0);
  const v01 = hash01(seed, x0, y0 + 1);
  const v11 = hash01(seed, x0 + 1, y0 + 1);
  const a = v00 + (v10 - v00) * sx;
  const b = v01 + (v11 - v01) * sx;
  return a + (b - a) * sy;
}

export default defineNode({
  type: "pixel.weather",
  summary:
    "高さマップ・曲率・パーツ接合部（AO）を解析し、凸エッジの塗装剥げ／金属擦れ（wear）、上向き面への雪・苔・砂の自動堆積（accumulate）、凹み・足元の錆・汚れ（grime）、分岐ひび割れ（cracks）、鍛造ハンマー目・鱗・毛並み等の微細質感（microTex）を形状に沿って自動付与する",
  inputs: {
    in: { doc: "ウェザリングを施す入力画像（pixel.shade 後・pixel.outline 前が推奨）" },
  },
  params: {
    mode: p.enum({
      default: "wear",
      options: WEATHER_MODES,
      doc: "wear=凸エッジ摩耗・金属擦れ / accumulate=上向き面への雪・苔・砂堆積 / grime=凹み・接合部・足元の汚れ・錆 / cracks=分岐1pxひび割れ / microTex=鍛造目・点描・毛並み・鱗・木目",
    }),
    texture: p.enum({
      default: "hammered",
      options: WEATHER_TEXTURES,
      doc: "mode=microTex 時に使う表面パターン（hammered=鍛造ハンマー目 / stipple=石肌点描 / fur=毛並み / scales=鱗 / grain=繊維・木目）",
    }),
    maskRamp: p.ramp({
      doc: '省略可。指定するとこのパレットランプの画素だけに限定適用する（例: "@stone" や "@armor" だけを対象にする）',
    }),
    ramp: p.ramp({
      doc: '堆積・苔・雪・錆・擦れに使うパレットランプ（例: "@moss", "@snow", "@rust"）。省略時は元画素自身のランプ段を上下させて色数ゼロ増で表現する',
    }),
    color: p.color({
      default: "",
      optional: true,
      doc: "ramp 未指定時の明示色（省略時は元画素のランプ明暗段シフトを使う）",
    }),
    amount: p.number({
      default: 0.55,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "ウェザリングの密度・被覆量（0〜1）",
    }),
    thickness: p.int({
      default: 2,
      min: 1,
      max: 6,
      hardMin: 1,
      hardMax: 12,
      doc: "accumulate の積もり厚み / grime の広がり / cracks の亀裂本数と長さスケール（px）",
    }),
    drip: p.number({
      default: 0.35,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "accumulate 時、縁から下へ有機的に垂れ下がる苔・雪ツララの度合い（0〜1）",
    }),
    highlightEdge: p.bool({
      default: true,
      doc: "true にすると cracks の光側縁に 1px ベベルハイライト、accumulate の上縁に明るい頂点ハイライトを自動付与する",
    }),
    bottomBias: p.number({
      default: 0.4,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "grime 時、下部・接地側へ汚れや湿り気を集中させる度合い（0=凹み・接合部のみ、1=足元重視）",
    }),
    seed: p.int({
      default: 1,
      min: 0,
      max: 9999,
      animatable: false,
      doc: "決定的ランダムシード",
    }),
    preserveEmissive: p.bool({
      default: true,
      doc: "true にすると自発光（emissiveMap > 0）画素を保護する",
    }),
  },
  example: {
    in: "shaded",
    mode: "accumulate",
    maskRamp: "@stone",
    ramp: "@moss",
    amount: 0.65,
    thickness: 2,
    drip: 0.4,
    seed: 7,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const out = src.clone();

    const mode = ctx.enumVal("mode") as WeatherMode;
    const texture = ctx.enumVal("texture") as WeatherTexture;
    const maskRamp = ctx.ramp("maskRamp");
    const weatherRampVal = ctx.ramp("ramp");
    const weatherRamp = weatherRampVal.ramp;
    const weatherColor = ctx.color("color");
    const amount = ctx.number("amount");
    const thickness = ctx.int("thickness");
    const drip = ctx.number("drip");
    const highlightEdge = ctx.bool("highlightEdge");
    const bottomBias = ctx.number("bottomBias");
    const seed = ctx.int("seed");
    const preserveEmissive = ctx.bool("preserveEmissive");

    if (amount <= 0) return out;

    const isTarget = (idx: number): boolean => {
      if (src.rgba[idx * 4 + 3]! < 255) return false;
      if ((src.flags[idx]! & FLAG_SHADOW) !== 0) return false;
      if (preserveEmissive && src.emissiveMap[idx]! > 0) return false;
      const rid = src.rampId[idx]!;
      if (maskRamp.rampId > 0) return rid === maskRamp.rampId;
      return rid > 0;
    };

    const paintPixel = (idx: number, tone01: number, stepDelta: number, specDelta = 0, heightDelta = 0): void => {
      const p4 = idx * 4;
      if (weatherRamp && weatherRamp.colors.length > 0) {
        const col = pickRampTone(weatherRamp.colors, tone01);
        out.rgba[p4] = col[0];
        out.rgba[p4 + 1] = col[1];
        out.rgba[p4 + 2] = col[2];
        out.rampId[idx] = weatherRamp.id;
      } else if (weatherColor && weatherColor[3] > 0) {
        out.rgba[p4] = weatherColor[0];
        out.rgba[p4 + 1] = weatherColor[1];
        out.rgba[p4 + 2] = weatherColor[2];
      } else {
        const rid = src.rampId[idx]!;
        const ownRamp = rid > 0 ? ctx.palette.rampsById[rid] : undefined;
        if (!ownRamp || ownRamp.colors.length < 2) return;
        const curCi = findClosestRampIdx(ownRamp.colors, out.rgba[p4]!, out.rgba[p4 + 1]!, out.rgba[p4 + 2]!);
        const nextCi = Math.max(0, Math.min(ownRamp.colors.length - 1, curCi + stepDelta));
        const col = ownRamp.colors[nextCi]!;
        out.rgba[p4] = col[0];
        out.rgba[p4 + 1] = col[1];
        out.rgba[p4 + 2] = col[2];
      }
      if (specDelta !== 0) {
        out.specularMap[idx] = Math.max(0, Math.min(255, out.specularMap[idx]! + specDelta));
      }
      if (heightDelta !== 0) {
        out.heightMap[idx] = Math.max(1, Math.min(255, out.heightMap[idx]! + heightDelta));
      }
    };

    const sampleH = (x: number, y: number): number => {
      if (x < 0 || x >= w || y < 0 || y >= h) return 0;
      const idx = y * w + x;
      if (src.rgba[idx * 4 + 3]! < 255) return 0;
      return src.heightMap[idx]!;
    };

    if (mode === "wear") {
      // 凸エッジ・稜線への塗装剥げ・金属擦れハイライト
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (!isTarget(idx)) continue;
          const hC = src.heightMap[idx]!;
          const hL = sampleH(x - 1, y);
          const hR = sampleH(x + 1, y);
          const hT = sampleH(x, y - 1);
          const hB = sampleH(x, y + 1);
          const avg4 = (hL + hR + hT + hB) * 0.25;
          const convexity = Math.max(0, (hC - avg4) / 38);

          // 上・左の露出縁や急段差エッジを強く検出
          const topExposed = hT === 0 || hC - hT > 22 ? 0.62 : 0;
          const leftExposed = hL === 0 || hC - hL > 22 ? 0.52 : 0;
          const rightDrop = hR === 0 || hC - hR > 28 ? 0.28 : 0;
          const edgeScore = Math.min(1.4, convexity * 0.85 + topExposed + leftExposed + rightDrop);
          if (edgeScore < 0.28) continue;

          // コヒーレントノイズで 2〜3px 単位の自然な擦れストリークに砕く
          const n = coherentNoise(seed + 11, x, y, 2.2) * 0.65 + hash01(seed + 31, x, y) * 0.35;
          const threshold = 1.08 - amount * 0.78;
          if (edgeScore * (0.45 + 0.75 * n) >= threshold) {
            const sharpCorner = topExposed > 0 && leftExposed > 0 && highlightEdge;
            paintPixel(idx, sharpCorner ? 0.98 : 0.78, sharpCorner ? 2 : 1, 45, 4);
          }
        }
      }
      return out;
    }

    if (mode === "accumulate") {
      // 上向き面・段差棚への雪・苔・砂の自動堆積（＋縁 1px 垂れ下がり）
      for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) {
          const idx = y * w + x;
          if (!isTarget(idx)) continue;

          // 上が非対象・透明、または大きく低い段差棚なら堆積開始面
          let isLedge = false;
          if (y === 0) {
            isLedge = true;
          } else {
            const upIdx = (y - 1) * w + x;
            const upAlpha = src.rgba[upIdx * 4 + 3]!;
            if (upAlpha < 255) {
              isLedge = true;
            } else {
              const upLayer = src.layerId[upIdx]!;
              const curLayer = src.layerId[idx]!;
              const hDiff = src.heightMap[idx]! - src.heightMap[upIdx]!;
              if ((upLayer !== curLayer && hDiff > 10) || hDiff > 24) {
                isLedge = true;
              }
            }
          }
          if (!isLedge) continue;

          const wave = coherentNoise(seed + 17, x, y, 3.0) * 0.68 + hash01(seed + 43, x, y >> 1) * 0.32;
          if (wave > amount * 1.18) continue;

          let depth = Math.max(1, Math.round(thickness * (0.45 + 0.75 * (1 - wave / Math.max(0.1, amount * 1.2)))));
          // 有機的な垂れ下がり（苔の房・雪のツララ）
          if (drip > 0 && hash01(seed + 71, x, y) < drip * 0.55) {
            depth += hash01(seed + 83, x, y) < drip * 0.45 ? 2 : 1;
          }

          for (let dy = 0; dy < depth && y + dy < h; dy++) {
            const cIdx = (y + dy) * w + x;
            if (!isTarget(cIdx)) break;
            let tone = 0.62;
            if (dy === 0 && highlightEdge) tone = 0.94;
            else if (dy === depth - 1 && depth >= 2) tone = 0.24;
            else if (dy === 1 && depth >= 3) tone = 0.68;
            paintPixel(cIdx, tone, dy === 0 ? 1 : -1, -24, 12);
          }
          // 同一棚の内部を再検出しないよう堆積分だけ進める
          y += Math.max(0, depth - 1);
        }
      }
      return out;
    }

    if (mode === "grime") {
      // 凹み（AO）・パーツ接合部・足元の錆／汚れ／湿り気
      let minY = h;
      let maxY = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (isTarget(y * w + x)) {
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      const spanY = Math.max(1, maxY - minY);
      const rad = Math.max(1, Math.min(3, thickness));

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (!isTarget(idx)) continue;
          const hC = src.heightMap[idx]!;
          const curLayer = src.layerId[idx]!;

          let occ = 0;
          let wSum = 0;
          for (let oy = -rad; oy <= rad; oy++) {
            for (let ox = -rad; ox <= rad; ox++) {
              if (ox === 0 && oy === 0) continue;
              const nx = x + ox;
              const ny = y + oy;
              if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
              const d = Math.hypot(ox, oy);
              if (d > rad + 0.4) continue;
              const inv = 1 / d;
              wSum += inv;
              const nIdx = ny * w + nx;
              if (src.rgba[nIdx * 4 + 3]! < 255) continue;
              const dh = src.heightMap[nIdx]! - hC;
              if (dh > 8) occ += inv * Math.min(1, dh / 48);
              else if (src.layerId[nIdx]! !== curLayer && src.heightMap[nIdx]! >= hC - 12) occ += inv * 0.85;
            }
          }
          const crevice = wSum > 0 ? Math.min(1, (occ / wSum) * 2.6) : 0;
          const bottomFrac = Math.pow(Math.max(0, (y - minY) / spanY), 2.1) * bottomBias;
          const blotch = coherentNoise(seed + 101, x, y, 2.8) * 0.72 + hash01(seed + 131, x, y) * 0.28;
          const grimeScore = Math.max(crevice * 0.95, bottomFrac * 1.15) * (0.4 + 0.85 * blotch);

          if (grimeScore >= 0.82 - amount * 0.62) {
            const heavy = grimeScore > 0.78;
            paintPixel(idx, heavy ? 0.18 : 0.45, -1, -36, -4);
          }
        }
      }
      return out;
    }

    if (mode === "cracks") {
      // 決定的分岐ランダムウォークによる 1px ひび割れ＋光側 1px ベベルハイライト
      const candidates: number[] = [];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          if (!isTarget(idx)) continue;
          // 周囲 4 近傍のうち 3 つ以上が対象（内部画素）を始点候補に
          let nb = 0;
          if (isTarget(idx - 1)) nb++;
          if (isTarget(idx + 1)) nb++;
          if (isTarget(idx - w)) nb++;
          if (isTarget(idx + w)) nb++;
          if (nb >= 3) candidates.push(idx);
        }
      }
      if (candidates.length === 0) return out;

      const crackMask = new Uint8Array(w * h);
      const count = Math.max(1, Math.min(12, Math.round(amount * (thickness + 2.5))));
      const baseLen = Math.max(4, Math.round(thickness * 3.5 + 3));
      const dirs: readonly [number, number][] = [
        [1, 0],
        [1, 1],
        [0, 1],
        [-1, 1],
        [-1, 0],
        [-1, -1],
        [0, -1],
        [1, -1],
      ];

      const formsBlob = (nx: number, ny: number): boolean => {
        // 2x2 の太い塊にならないか検査
        const has = (px: number, py: number) =>
          px >= 0 && px < w && py >= 0 && py < h && crackMask[py * w + px] === 1;
        const quads: readonly [[number, number], [number, number], [number, number]][] = [
          [[-1, 0], [0, -1], [-1, -1]],
          [[1, 0], [0, -1], [1, -1]],
          [[-1, 0], [0, 1], [-1, 1]],
          [[1, 0], [0, 1], [1, 1]],
        ];
        for (const [[ax, ay], [bx, by], [cx, cy]] of quads) {
          if (has(nx + ax, ny + ay) && has(nx + bx, ny + by) && has(nx + cx, ny + cy)) return true;
        }
        return false;
      };

      const walkCrack = (sx: number, sy: number, initDir: number, steps: number, branchId: number): void => {
        let cx = sx;
        let cy = sy;
        let dir = ((initDir % 8) + 8) % 8;
        for (let s = 0; s < steps; s++) {
          const idx = cy * w + cx;
          if (!isTarget(idx)) break;
          crackMask[idx] = 1;
          const r = hash01(seed + branchId * 97, s, cx * 31 + cy);
          if (r < 0.28) dir = (dir + 1) & 7;
          else if (r > 0.72) dir = (dir + 7) & 7;
          const [dx, dy] = dirs[dir]!;
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx <= 0 || nx >= w - 1 || ny <= 0 || ny >= h - 1) break;
          if (!isTarget(ny * w + nx) || formsBlob(nx, ny)) break;
          cx = nx;
          cy = ny;
          // 枝分かれ（幹のみ 1 回）
          if (branchId < 100 && s === Math.floor(steps * 0.5) && hash01(seed + 503, cx, cy) < 0.65) {
            const sideDir = hash01(seed + 521, cx, cy) < 0.5 ? (dir + 2) & 7 : (dir + 6) & 7;
            walkCrack(cx, cy, sideDir, Math.max(2, Math.floor(steps * 0.45)), branchId + 100);
          }
        }
      };

      for (let i = 0; i < count; i++) {
        const pick = Math.floor(hash01(seed + 211, i, 13) * candidates.length);
        const startIdx = candidates[Math.min(candidates.length - 1, pick)]!;
        const sx = startIdx % w;
        const sy = (startIdx - sx) / w;
        const initDir = Math.floor(hash01(seed + 229, i, 29) * 8);
        walkCrack(sx, sy, initDir, baseLen, i + 1);
      }

      // まず光側ベベルハイライトを描き、その上に暗い亀裂本体を描く（亀裂が絶対に潰れない）
      if (highlightEdge) {
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = y * w + x;
            if (crackMask[idx] !== 1) continue;
            const lx = x + 1;
            const ly = y + 1;
            if (lx < w) {
              const rIdx = y * w + lx;
              if (crackMask[rIdx] === 0 && isTarget(rIdx)) {
                paintPixel(rIdx, 0.88, 1, 18, 6);
              }
            } else if (ly < h) {
              const bIdx = ly * w + x;
              if (crackMask[bIdx] === 0 && isTarget(bIdx)) {
                paintPixel(bIdx, 0.88, 1, 18, 6);
              }
            }
          }
        }
      }

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (crackMask[idx] !== 1) continue;
          if (weatherRamp && weatherRamp.colors.length > 0) {
            paintPixel(idx, 0.04, -2, -45, -34);
          } else if (weatherColor && weatherColor[3] > 0) {
            paintPixel(idx, 0.04, -2, -45, -34);
          } else {
            // 自身のランプ最暗段へ落とす
            const rid = src.rampId[idx]!;
            const ownRamp = rid > 0 ? ctx.palette.rampsById[rid] : undefined;
            if (ownRamp && ownRamp.colors.length > 0) {
              const dark = ownRamp.colors[0]!;
              const p4 = idx * 4;
              out.rgba[p4] = dark[0];
              out.rgba[p4 + 1] = dark[1];
              out.rgba[p4 + 2] = dark[2];
              out.heightMap[idx] = Math.max(1, out.heightMap[idx]! - 34);
              out.specularMap[idx] = Math.max(0, out.specularMap[idx]! - 45);
            }
          }
        }
      }
      return out;
    }

    // mode === "microTex": 形状に馴染む方向性微細質感（hammered / stipple / fur / scales / grain）
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (!isTarget(idx)) continue;

        let delta = 0;
        let tone = 0.5;
        if (texture === "hammered") {
          // 鍛造ハンマーの 4x4 オフセット凹み（左上暗 -1、右下ハイライト +1）
          const row = Math.floor(y / 3);
          const ox = ((x + (row & 1) * 2) % 4 + 4) % 4;
          const oy = ((y % 3) + 3) % 3;
          const cellProb = hash01(seed + 307, Math.floor((x + (row & 1) * 2) / 4), row);
          if (cellProb < amount * 0.92) {
            if (ox === 0 && oy === 0) {
              delta = -1;
              tone = 0.25;
            } else if (ox === 2 && oy === 2) {
              delta = 1;
              tone = 0.85;
            }
          }
        } else if (texture === "stipple") {
          // 石肌・土の疎な有機点描（隣接ドットがくっつきにくい疎サンプリング）
          const r = hash01(seed + 353, x, y);
          const low = coherentNoise(seed + 359, x, y, 3.0);
          if (r < amount * 0.24 && low < 0.55) {
            delta = -1;
            tone = 0.22;
          } else if (r > 1 - amount * 0.16 && low > 0.52) {
            delta = 1;
            tone = 0.84;
          }
        } else if (texture === "fur") {
          // 縦方向の毛並み房（2〜3px 段違いストリーク）
          const colHash = hash01(seed + 401, x, Math.floor(y / 3));
          const phase = (y + Math.floor(hash01(seed + 409, x, 7) * 3)) % 3;
          if (colHash < amount * 0.48 && phase === 0) {
            delta = -1;
            tone = 0.28;
          } else if (colHash > 1 - amount * 0.36 && phase === 1) {
            delta = 1;
            tone = 0.82;
          }
        } else if (texture === "scales") {
          // 交互 4x3 アーチ鱗（下縁が暗く -1、鱗中央が明るい +1）
          const row = Math.floor(y / 3);
          const sx = ((x + (row & 1) * 2) % 4 + 4) % 4;
          const sy = ((y % 3) + 3) % 3;
          const keep = hash01(seed + 443, Math.floor((x + (row & 1) * 2) / 4), row) < amount * 1.15;
          if (keep) {
            if ((sy === 2 && (sx === 1 || sx === 2)) || (sy === 1 && sx === 0)) {
              delta = -1;
              tone = 0.2;
            } else if (sy === 0 && sx === 2) {
              delta = 1;
              tone = 0.86;
            }
          }
        } else {
          // grain: 緩やかな横繊維・木目・革シボ
          const stripe = Math.sin(y * 1.35 + coherentNoise(seed + 467, x, y, 4.0) * 3.2);
          if (stripe < -0.65 && hash01(seed + 479, x >> 1, y) < amount * 0.85) {
            delta = -1;
            tone = 0.26;
          } else if (stripe > 0.72 && hash01(seed + 487, x >> 1, y) < amount * 0.65) {
            delta = 1;
            tone = 0.82;
          }
        }

        if (delta !== 0) {
          paintPixel(idx, tone, delta, delta > 0 ? 12 : -10, delta * 3);
        }
      }
    }

    return out;
  },
});
