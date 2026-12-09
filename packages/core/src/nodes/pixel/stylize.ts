import { collectPaletteOpaqueColors, colorLuma, lightenColor, nearestColor } from "../../graph/color";
import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { FLAG_SHADOW } from "../../render/buffer";
import { defineNode, p } from "../define";

const DEG = Math.PI / 180;

function smoothNoise2D(x: number, y: number, scale: number, seed: number): number {
  const sx = x / Math.max(0.5, scale);
  const sy = y / Math.max(0.5, scale);
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const n00 = hash01(x0, y0, seed, 13);
  const n10 = hash01(x0 + 1, y0, seed, 13);
  const n01 = hash01(x0, y0 + 1, seed, 13);
  const n11 = hash01(x0 + 1, y0 + 1, seed, 13);
  const a = n00 + (n10 - n00) * ux;
  const b = n01 + (n11 - n01) * ux;
  return a + (b - a) * uy;
}

export default defineNode({
  type: "pixel.stylize",
  summary:
    "幾何図形の直線・楕円境界やトーン境界に有機的な手描きクラスター揺らぎ（edgeRoughness / toneBreakup）を与えつつ、髪・シルク・ブラッシュ金属の曲線に沿う異方性光沢帯（anisoSheen・天使の輪／毛束ノッチ）を自動付与する絵画仕上げノード。",
  inputs: {
    in: { doc: "絵画仕上げ・異方性光沢を適用する入力画像" },
  },
  params: {
    edgeRoughness: p.number({
      default: 0.25,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "シルエット外縁に 2〜3px 塊の有機的な手描き揺らぎを加える強さ（0=輪郭維持、0.2〜0.5=石・布・髪の自然な崩し）。",
    }),
    toneBreakup: p.number({
      default: 0.35,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "内部の機械的な階調境界を 2〜3px の筆触クラスターへ崩す強さ（0=無効）。",
    }),
    clusterScale: p.number({
      default: 2.6,
      min: 1.2,
      max: 8,
      hardMin: 1,
      hardMax: 16,
      doc: "筆触クラスター揺らぎの空間スケール（px。2.2〜3.5 で孤立ドットのない手描き筆致）。",
    }),
    anisoSheen: p.number({
      default: 0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "髪・シルク・金属の異方性光沢帯（天使の輪・弧状ハイライト）の強さ（0=無効、0.7〜1.0 で鮮明な光沢帯）。",
    }),
    sheenCenter: p.vec2({
      default: [-1, -1],
      doc: "異方性光沢帯の基準中心 [cx, cy]（負値で対象領域 / maskRamp の重心へ自動配置）。",
    }),
    sheenOffset: p.number({
      default: -0.18,
      min: -0.8,
      max: 0.8,
      hardMin: -1.5,
      hardMax: 1.5,
      doc: "光沢帯の縦オフセット比（-0.15〜-0.25 で頭頂やや下の髪に自然な天使の輪が乗る）。",
    }),
    sheenAngle: p.number({
      default: -14,
      min: -180,
      max: 180,
      doc: "異方性光沢帯の傾き角（度）。",
    }),
    sheenWidth: p.number({
      default: 2.6,
      min: 1,
      max: 10,
      hardMin: 0.5,
      hardMax: 24,
      doc: "異方性光沢帯の基準太さ（px）。",
    }),
    sheenArc: p.number({
      default: 0.36,
      min: -1,
      max: 1,
      hardMin: -2,
      hardMax: 2,
      doc: "光沢帯のアーチ湾曲率（正値で上向きアーチ、負値で下向きアーチ）。",
    }),
    sheenStrands: p.number({
      default: 0.65,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "光沢帯を毛束・繊維状のノッチへ区切る強さ（0=滑らかな帯、0.5〜0.85=手描きドット絵らしい毛束ハイライト）。",
    }),
    sheenColor: p.color({
      default: "",
      optional: true,
      doc: "異方性光沢の色（省略時は画素自身のランプ最明段または自動明化色を使用）。",
    }),
    maskRamp: p.ramp({
      default: "",
      doc: "特定ランプの部位（例: @hair / @silk）だけに効果を限定したい場合に指定（省略時は全体）。",
    }),
    preserveOutline: p.bool({
      default: true,
      doc: "true にすると最外周 1px の暗い輪郭線画素を保護する。",
    }),
    cleanOrphans: p.bool({
      default: true,
      doc: "true にすると崩し後に生じた孤立 1px ドットを自動掃除する。",
    }),
    snapToPalette: p.bool({
      default: true,
      doc: "true にすると光沢合成後の色を既存グラフパレット内へスナップして色数膨張を防ぐ。",
    }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "筆触揺らぎと毛束パターンの決定論シード。" }),
  },
  example: {
    in: "shaded",
    maskRamp: "@hair",
    edgeRoughness: 0.15,
    toneBreakup: 0.45,
    anisoSheen: 0.9,
    sheenArc: 0.4,
    sheenStrands: 0.72,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const out = src.clone();

    const edgeRoughness = Math.max(0, Math.min(1, ctx.number("edgeRoughness")));
    const toneBreakup = Math.max(0, Math.min(1, ctx.number("toneBreakup")));
    const clusterScale = Math.max(1.0, ctx.number("clusterScale"));
    const anisoSheen = Math.max(0, Math.min(1, ctx.number("anisoSheen")));
    const sheenCenterP = ctx.vec2("sheenCenter");
    const sheenOffset = ctx.number("sheenOffset");
    const sheenRad = ctx.number("sheenAngle") * DEG;
    const sheenWidth = Math.max(0.5, ctx.number("sheenWidth"));
    const sheenArc = ctx.number("sheenArc");
    const sheenStrands = Math.max(0, Math.min(1, ctx.number("sheenStrands")));
    const sheenCol = ctx.color("sheenColor");
    const maskRampRes = ctx.ramp("maskRamp");
    const maskRampId = maskRampRes.rampId;
    const preserveOutline = ctx.bool("preserveOutline");
    const cleanOrphans = ctx.bool("cleanOrphans");
    const snapToPalette = ctx.bool("snapToPalette");
    const seed = ctx.int("seed");

    const total = w * h;
    // rampId -> ramp colors の逆引きマップ（異方性光沢で最明段自動昇格に使用）
    const rampById = new Map<number, readonly Rgba[]>();
    for (const rm of ctx.palette.ramps.values()) {
      rampById.set(rm.id, rm.colors);
    }

    const isEligible = (idx: number): boolean => {
      if (src.rgba[idx * 4 + 3]! !== 255) return false;
      if ((src.flags[idx]! & FLAG_SHADOW) !== 0) return false;
      if (maskRampId > 0 && src.rampId[idx]! !== maskRampId) return false;
      return true;
    };

    // 最外周暗い輪郭線フラグを事前検出
    const isOuterOutline = new Uint8Array(total);
    if (preserveOutline) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (src.rgba[idx * 4 + 3]! !== 255 || (src.flags[idx]! & FLAG_SHADOW) !== 0) continue;
          const border =
            x === 0 ||
            x === w - 1 ||
            y === 0 ||
            y === h - 1 ||
            src.rgba[(idx - 1) * 4 + 3]! === 0 ||
            src.rgba[(idx + 1) * 4 + 3]! === 0 ||
            src.rgba[(idx - w) * 4 + 3]! === 0 ||
            src.rgba[(idx + w) * 4 + 3]! === 0;
          if (!border) continue;
          const p4 = idx * 4;
          const lum = colorLuma([src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!, 255]);
          if (src.rampId[idx]! === 0 && lum < 0.28) {
            isOuterOutline[idx] = 1;
          }
        }
      }
    }

    // 1. シルエット境界の有機クラスター崩し（edgeRoughness > 0）
    if (edgeRoughness > 0.001) {
      const thresh = 0.5 + (1 - edgeRoughness) * 0.34;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          const a = src.rgba[idx * 4 + 3]!;
          if (a === 255) {
            if (!isEligible(idx) || isOuterOutline[idx] === 1) continue;
            // 外縁 1px で、近傍に透明がちょうど 1〜2 方向だけある直線/緩斜面を 2〜3px クラスター単位で軽く削る
            let transCount = 0;
            let solidNb = 0;
            const nbs = [idx - 1, idx + 1, idx - w, idx + w];
            for (const ni of nbs) {
              if (src.rgba[ni * 4 + 3]! === 0) transCount++;
              else solidNb++;
            }
            if (transCount >= 1 && transCount <= 2 && solidNb >= 2) {
              const nv = smoothNoise2D(x, y, clusterScale, seed + 31);
              if (nv > thresh + 0.08) {
                out.clearPixel(x, y);
              }
            }
          } else if (a === 0) {
            // 透明側へ 1px クラスター膨張（隣接 2 方向以上に適格画素がある場合のみ＝孤立角を作らない）
            const nbs = [idx - 1, idx + 1, idx - w, idx + w];
            let bestNb = -1;
            let eligCount = 0;
            for (const ni of nbs) {
              if (isEligible(ni) && isOuterOutline[ni] === 0) {
                eligCount++;
                if (bestNb < 0) bestNb = ni;
              }
            }
            if (eligCount >= 2 && bestNb >= 0) {
              const nv = smoothNoise2D(x, y, clusterScale, seed + 73);
              if (nv > thresh) {
                const bp = bestNb * 4;
                out.setPixel(
                  x,
                  y,
                  [src.rgba[bp]!, src.rgba[bp + 1]!, src.rgba[bp + 2]!, 255],
                  src.rampId[bestNb]!,
                  src.heightMap[bestNb]!,
                  src.layerId[bestNb]!,
                );
              }
            }
          }
        }
      }
    }

    // 2. 内部トーン境界の手描き筆触クラスター崩し（toneBreakup > 0）
    if (toneBreakup > 0.001) {
      const snapBeforeTone = out.rgba.slice();
      const toneThresh = 0.5 + (1 - toneBreakup) * 0.36;
      const dirs: readonly [number, number][] = [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          if (out.rgba[idx * 4 + 3]! !== 255 || (out.flags[idx]! & FLAG_SHADOW) !== 0) continue;
          if (isOuterOutline[idx] === 1) continue;
          if (maskRampId > 0 && out.rampId[idx]! !== maskRampId) continue;
          // ランプのない明示ディテール（目・宝石・縁取り等）は保護
          if (out.rampId[idx]! === 0) continue;

          const p4 = idx * 4;
          const r0 = snapBeforeTone[p4]!;
          const g0 = snapBeforeTone[p4 + 1]!;
          const b0 = snapBeforeTone[p4 + 2]!;
          const myRamp = out.rampId[idx]!;

          // 同じランプ内で別トーン色と接する境界画素だけをクラスター揺らぎで押し引きする
          let diffNb = -1;
          for (const [dx, dy] of dirs) {
            const ni = (y + dy) * w + (x + dx);
            if (out.rgba[ni * 4 + 3]! !== 255 || out.rampId[ni]! !== myRamp) continue;
            const np = ni * 4;
            if (
              snapBeforeTone[np]! !== r0 ||
              snapBeforeTone[np + 1]! !== g0 ||
              snapBeforeTone[np + 2]! !== b0
            ) {
              diffNb = ni;
              break;
            }
          }
          if (diffNb < 0) continue;

          const nv = smoothNoise2D(x, y, clusterScale, seed + 149);
          if (nv > toneThresh) {
            const np = diffNb * 4;
            out.rgba[p4] = snapBeforeTone[np]!;
            out.rgba[p4 + 1] = snapBeforeTone[np + 1]!;
            out.rgba[p4 + 2] = snapBeforeTone[np + 2]!;
          }
        }
      }
    }

    // 3. 異方性光沢帯（髪・シルク・ブラッシュ金属の曲線ハイライト＋毛束ノッチ）
    if (anisoSheen > 0.001) {
      let minX = w;
      let maxX = -1;
      let minY = h;
      let maxY = -1;
      let sumX = 0;
      let sumY = 0;
      let count = 0;

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (out.rgba[idx * 4 + 3]! !== 255 || (out.flags[idx]! & FLAG_SHADOW) !== 0) continue;
          if (isOuterOutline[idx] === 1) continue;
          if (maskRampId > 0 && out.rampId[idx]! !== maskRampId) continue;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          sumX += x + 0.5;
          sumY += y + 0.5;
          count++;
        }
      }

      if (count > 0) {
        const regW = Math.max(4, maxX - minX + 1);
        const regH = Math.max(4, maxY - minY + 1);
        const cx = sheenCenterP[0] >= 0 ? sheenCenterP[0] : sumX / count;
        const cy = sheenCenterP[1] >= 0 ? sheenCenterP[1] : sumY / count + regH * sheenOffset;
        const cosA = Math.cos(sheenRad);
        const sinA = Math.sin(sheenRad);
        const halfSpan = Math.max(3, regW * 0.52);

        const snapPool = snapToPalette ? collectPaletteOpaqueColors(ctx.palette) : null;

        for (let y = minY; y <= maxY; y++) {
          for (let x = minX; x <= maxX; x++) {
            const idx = y * w + x;
            if (out.rgba[idx * 4 + 3]! !== 255 || (out.flags[idx]! & FLAG_SHADOW) !== 0) continue;
            if (isOuterOutline[idx] === 1) continue;
            if (maskRampId > 0 && out.rampId[idx]! !== maskRampId) continue;

            // 外周 1px の端ギリギリには光沢を乗せず立体的な回り込み感を維持
            const nearTrans =
              x === 0 ||
              x === w - 1 ||
              y === 0 ||
              y === h - 1 ||
              out.rgba[(idx - 1) * 4 + 3]! === 0 ||
              out.rgba[(idx + 1) * 4 + 3]! === 0 ||
              out.rgba[(idx - w) * 4 + 3]! === 0 ||
              out.rgba[(idx + w) * 4 + 3]! === 0;
            if (nearTrans) continue;

            const dx = x + 0.5 - cx;
            const dy = y + 0.5 - cy;
            // 回転ローカル座標（u = 光沢帯に沿う横方向、v = 帯を横切る縦方向）
            const lu = dx * cosA + dy * sinA;
            const lv = -dx * sinA + dy * cosA;
            const uNorm = lu / halfSpan;
            if (Math.abs(uNorm) > 1.05) continue;

            // アーチ曲線（正値で中央が高く左右へ穏やかに下がる天使の輪）
            const archY = sheenArc * uNorm * uNorm * halfSpan * 0.42;
            const distFromBand = Math.abs(lv - archY);

            // 毛束ノッチ変調（横座標 1.5〜2.5px 周期で光沢幅と切れ目を刻む）
            const strandCell = Math.floor((lu + 128) / 2.0);
            const strandHash = hash01(strandCell, seed, 211);
            const strandGap = sheenStrands > 0.05 && strandHash < sheenStrands * 0.36;
            if (strandGap && distFromBand > sheenWidth * 0.25) continue;

            const strandWidthScale = 1 - sheenStrands * 0.45 + strandHash * sheenStrands * 0.72;
            const endTaper = Math.max(0.25, 1 - uNorm * uNorm * 0.65);
            const effHalfW = sheenWidth * 0.5 * strandWidthScale * endTaper * (0.55 + 0.45 * anisoSheen);
            if (distFromBand > effHalfW) continue;

            // 光沢色の決定（指定色 / 自ランプ最明段 / 自動明化）
            const p4 = idx * 4;
            const curCol: Rgba = [out.rgba[p4]!, out.rgba[p4 + 1]!, out.rgba[p4 + 2]!, 255];
            let target: Rgba;
            if (sheenCol && sheenCol[3] > 0) {
              target = sheenCol;
            } else {
              const rm = rampById.get(out.rampId[idx]!);
              if (rm && rm.length >= 2) {
                target = rm[rm.length - 1]!;
              } else {
                target = lightenColor(curCol, 0.36);
              }
            }

            // 帯の中心は強く、端は 1 段控えめにブレンド
            const bandStrength = anisoSheen * (distFromBand <= effHalfW * 0.55 ? 1.0 : 0.62);
            const mr = Math.round(curCol[0] + (target[0] - curCol[0]) * bandStrength);
            const mg = Math.round(curCol[1] + (target[1] - curCol[1]) * bandStrength);
            const mb = Math.round(curCol[2] + (target[2] - curCol[2]) * bandStrength);
            const finalCol: Rgba =
              snapPool && snapPool.length > 0 ? nearestColor([mr, mg, mb, 255], snapPool) : [mr, mg, mb, 255];

            out.rgba[p4] = finalCol[0];
            out.rgba[p4 + 1] = finalCol[1];
            out.rgba[p4 + 2] = finalCol[2];
            out.specularMap[idx] = Math.max(out.specularMap[idx]!, Math.round(180 * bandStrength));
          }
        }
      }
    }

    // 4. 孤立 1px ドット掃除（cleanOrphans）
    if (cleanOrphans && edgeRoughness > 0.001) {
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          if (out.rgba[idx * 4 + 3]! !== 255 || (out.flags[idx]! & FLAG_SHADOW) !== 0) continue;
          const n4 =
            (out.rgba[(idx - 1) * 4 + 3]! > 0 ? 1 : 0) +
            (out.rgba[(idx + 1) * 4 + 3]! > 0 ? 1 : 0) +
            (out.rgba[(idx - w) * 4 + 3]! > 0 ? 1 : 0) +
            (out.rgba[(idx + w) * 4 + 3]! > 0 ? 1 : 0);
          if (n4 === 0) out.clearPixel(x, y);
        }
      }
    }

    return out;
  },
});
