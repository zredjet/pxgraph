// Phase 18: pixel.crease — 共有 1px 内部線画・セルアウトシーム（Interior Sel-Out Crease）。
// パーツの重なり（layerId 境界）や高さ急崖（heightMap 段差）の「低い側／奥側」だけに厳密 1px の光源連動カラー線画を描画し、
// パーツ間の 2px 二重太りや手前シルエットの痩せを防ぎつつ、ハイエンド 2D ピクセルアート級の緻密な内部解像度を生み出す。

import { collectPaletteOpaqueColors, darkenForOutline, mixColor, nearestColor } from "../../graph/color";
import type { Rgba } from "../../graph/types";
import { FLAG_SHADOW } from "../../render/buffer";
import { defineNode, p } from "../define";

export const CREASE_MODES = ["selective", "rampDark", "darken", "solid"] as const;
export type CreaseMode = (typeof CREASE_MODES)[number];

const OFFSETS_4: readonly [number, number][] = [
  [0, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
];

export default defineNode({
  type: "pixel.crease",
  summary:
    "合成後のパーツ境界（layerId 重なり）や高さ段差の奥側 1px だけに共有内部線画（セルアウトシーム）を引く。パーツ別に pixel.outline を掛けたときの 2px 二重太りを完全に防ぎ、鎧の継ぎ目・前髪・襟元・建築の梁を鮮明に分離する",
  inputs: {
    in: { doc: "内部線画を引く入力画像（pixel.shade 後・pixel.outline 前が推奨）" },
  },
  params: {
    mode: p.enum({
      default: "selective",
      options: CREASE_MODES,
      doc: "selective=隣接色＆光源方向に応じた自然なセルアウト線 / rampDark=画素自身のランプ最暗段のみ（色数ゼロ増） / darken=元色を暗くした色 / solid=単色",
    }),
    color: p.color({
      default: "#181425",
      doc: "基準インキ色（solid で使用、selective の影側ブレンド先にも使用）",
    }),
    light: p.vec2({
      default: [-1, -1],
      doc: "光源方向 [lx, ly]。mode=selective 時、光側の継ぎ目を柔らかく・影側の重なりを濃くする",
    }),
    darkenAmount: p.number({
      default: 0.5,
      min: 0.1,
      max: 0.9,
      hardMin: 0.05,
      hardMax: 0.95,
      doc: "mode=darken 時の暗化量（0〜1）",
    }),
    layerSeam: p.bool({
      default: true,
      doc: "true にすると異なる layerId の重なり境界（手前パーツの直下 1px）に共有内部線を引く",
    }),
    heightThreshold: p.int({
      default: 48,
      min: 0,
      max: 160,
      hardMin: 0,
      hardMax: 255,
      doc: "同一レイヤー内でも隣接画素との急崖（斜面ではなく平坦部からの段差）がこの値以上なら 1px 段差シームを引く（0 で高さ段差検出オフ）",
    }),
    rampSeam: p.bool({
      default: false,
      doc: "true にすると同一レイヤー内で異なるランプ（@armor と @gold 等）が接する境界にも 1px シームを引く",
    }),
    shadowSideOnly: p.bool({
      default: false,
      doc: "true にすると光源から影になる側（重なりの下・右など）だけに内部線を引き、光側を明るく開ける",
    }),
    minHeightDiff: p.int({
      default: -255,
      min: -255,
      max: 64,
      hardMin: -255,
      hardMax: 255,
      doc: "layerSeam 時、手前レイヤーがこの高さ差以上のときだけシームを引く（既定 -255 はベベル端を含む全レイヤー重なりを対象。平面上の装飾デカールを除外したいときは 8〜16 に上げる）",
    }),
    snapToPalette: p.bool({
      default: true,
      doc: "true にすると生成した内部線色を既存パレット内の近い色へスナップし、色数増加を防ぐ",
    }),
    cleanDoubles: p.bool({
      default: true,
      doc: "true にすると斜め内部線にできた 2×2 の L 字二重太り角を整理して厳密 1px 幅を保つ",
    }),
    preserveEmissive: p.bool({
      default: true,
      doc: "true にすると自発光（emissiveMap > 0）画素を保護する",
    }),
    preserveExplicit: p.bool({
      default: true,
      doc: "true にすると明示色画素（rampId=0: 目・瞳ハイライト・既存輪郭）を上書きせず保護する",
    }),
  },
  example: {
    in: "shaded",
    mode: "selective",
    color: "@ink",
    layerSeam: true,
    heightThreshold: 26,
    snapToPalette: true,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const out = src.clone();

    const mode = ctx.enumVal("mode") as CreaseMode;
    const baseColor: Rgba = ctx.color("color") ?? [24, 20, 37, 255];
    const [lx, ly] = ctx.vec2("light");
    const darkenAmount = ctx.number("darkenAmount");
    const layerSeam = ctx.bool("layerSeam");
    const heightThreshold = ctx.int("heightThreshold");
    const rampSeam = ctx.bool("rampSeam");
    const shadowSideOnly = ctx.bool("shadowSideOnly");
    const minHeightDiff = ctx.int("minHeightDiff");
    const snapToPalette = ctx.bool("snapToPalette");
    const cleanDoubles = ctx.bool("cleanDoubles");
    const preserveEmissive = ctx.bool("preserveEmissive");
    const preserveExplicit = ctx.bool("preserveExplicit");

    const palettePool = snapToPalette ? collectPaletteOpaqueColors(ctx.palette) : [];
    const finishColor = (c: Rgba): Rgba => (snapToPalette && palettePool.length > 0 ? nearestColor(c, palettePool) : c);

    // 各画素の内部シーム判定（必ず低い／奥側だけに立てるため 2 パーツ間で 2px に太らない）
    const creaseMask = new Uint8Array(w * h);
    const dirXBuf = new Int8Array(w * h);
    const dirYBuf = new Int8Array(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        if (src.rgba[p4 + 3]! < 255) continue;
        if ((src.flags[idx]! & FLAG_SHADOW) !== 0) continue;
        if (preserveEmissive && src.emissiveMap[idx]! > 0) continue;
        if (preserveExplicit && src.rampId[idx]! === 0) continue;

        const curLayer = src.layerId[idx]!;
        const curH = src.heightMap[idx]!;
        const curRamp = src.rampId[idx]!;

        let hit = false;
        let toFrontX = 0;
        let toFrontY = 0;

        for (const [ox, oy] of OFFSETS_4) {
          const nx = x + ox;
          const ny = y + oy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const nIdx = ny * w + nx;
          if (src.rgba[nIdx * 4 + 3]! < 255) continue;
          if ((src.flags[nIdx]! & FLAG_SHADOW) !== 0) continue;

          const nbLayer = src.layerId[nIdx]!;
          const nbH = src.heightMap[nIdx]!;
          const nbRamp = src.rampId[nIdx]!;

          let isSeam = false;
          if (layerSeam && nbLayer > curLayer && nbH - curH >= minHeightDiff) {
            isSeam = true;
          } else if (heightThreshold > 0 && nbLayer === curLayer && nbH - curH >= heightThreshold) {
            // 滑らかな連続ベベル斜面（例: 剣の稜線・額縁の斜面）での誤反応を防ぎ、真の段差急崖のみ検出
            const bx = x - ox;
            const by = y - oy;
            const prevH =
              bx >= 0 && bx < w && by >= 0 && by < h && src.rgba[(by * w + bx) * 4 + 3]! === 255
                ? src.heightMap[by * w + bx]!
                : curH;
            const cliffJump = nbH - curH;
            if (Math.abs(curH - prevH) < cliffJump * 0.55) {
              isSeam = true;
            }
          } else if (rampSeam && nbLayer === curLayer && nbRamp > curRamp && curRamp > 0 && nbRamp > 0) {
            isSeam = true;
          }

          if (isSeam) {
            hit = true;
            toFrontX += ox;
            toFrontY += oy;
          }
        }

        if (!hit) continue;

        // 光源から見て影側（手前パーツが光源方向 [lx, ly] にある ＝ 光を遮っている）か判定
        const shadedUnder = toFrontX * lx + toFrontY * ly > 0;
        if (shadowSideOnly && !shadedUnder) continue;

        creaseMask[idx] = 1;
        dirXBuf[idx] = toFrontX;
        dirYBuf[idx] = toFrontY;
      }
    }

    // 斜めシームの L 字二重角整理（直交 2 隣がシームで対角に手前境界がある場合の外角 1px を間引く）
    if (cleanDoubles) {
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          if (creaseMask[idx] !== 1) continue;
          const l = creaseMask[idx - 1] === 1;
          const r = creaseMask[idx + 1] === 1;
          const u = creaseMask[idx - w] === 1;
          const d = creaseMask[idx + w] === 1;
          // 4 隣のうち直交 2 方向がシームであり、自身は水平垂直のどちらの方向にも単独必須ではない L 字角か検査
          if ((l || r) && (u || d) && !(l && r) && !(u && d)) {
            const dx = l ? -1 : 1;
            const dy = u ? -1 : 1;
            const diagIdx = (y + dy) * w + (x + dx);
            // 対角がシームでない（手前パーツの角に食い込む側）なら外角の L 字重複画素を削る
            if (creaseMask[diagIdx] === 0 && src.layerId[diagIdx]! !== src.layerId[idx]!) {
              creaseMask[idx] = 0;
            }
          }
        }
      }
    }

    // 内部線画の色を適用
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (creaseMask[idx] !== 1) continue;
        const p4 = idx * 4;
        const orig: Rgba = [src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!, 255];
        const rId = src.rampId[idx]!;
        const ramp = rId > 0 ? ctx.palette.rampsById[rId] : undefined;

        let col: Rgba;
        if (mode === "solid") {
          col = baseColor;
        } else if (mode === "rampDark") {
          col = ramp && ramp.colors.length > 0 ? ramp.colors[0]! : finishColor(darkenForOutline(orig, darkenAmount));
        } else if (mode === "darken") {
          col = finishColor(darkenForOutline(orig, darkenAmount));
        } else {
          // selective (sel-out): 自分のランプ最暗色を基準に、影落ち側は baseColor へ寄せて締め、光側は柔らかく馴染ませる
          const baseSel =
            ramp && ramp.colors.length > 0 ? darkenForOutline(ramp.colors[0]!, 0.22) : darkenForOutline(orig, 0.5);
          const shadedUnder = dirXBuf[idx]! * lx + dirYBuf[idx]! * ly > 0;
          col = finishColor(shadedUnder ? mixColor(baseSel, baseColor, 0.58) : mixColor(baseSel, baseColor, 0.16));
        }

        out.rgba[p4] = col[0];
        out.rgba[p4 + 1] = col[1];
        out.rgba[p4 + 2] = col[2];
        // シーム箇所はマットな窪みとしてスペキュラを抑える
        out.specularMap[idx] = Math.min(out.specularMap[idx]!, 32);
      }
    }

    return out;
  },
});
