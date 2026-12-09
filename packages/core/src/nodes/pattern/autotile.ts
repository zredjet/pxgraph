import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { BAYER_4X4, PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

// 8方向ビットフラグ（時計回り）
const BIT_N = 1;
const BIT_NE = 2;
const BIT_E = 4;
const BIT_SE = 8;
const BIT_S = 16;
const BIT_SW = 32;
const BIT_W = 64;
const BIT_NW = 128;

/** 4方向（N/E/S/W）の 16 枚オートタイル用ビットマスク表（4×4 配置）。 */
export const AUTOTILE_16_MASKS: readonly number[] = Array.from({ length: 16 }, (_, i) => {
  const n = (i & 1) !== 0;
  const e = (i & 2) !== 0;
  const s = (i & 4) !== 0;
  const w = (i & 8) !== 0;
  let m = 0;
  if (n) m |= BIT_N;
  if (e) m |= BIT_E;
  if (s) m |= BIT_S;
  if (w) m |= BIT_W;
  if (n && e) m |= BIT_NE;
  if (s && e) m |= BIT_SE;
  if (s && w) m |= BIT_SW;
  if (n && w) m |= BIT_NW;
  return m;
});

/** 8方向ブロブ（コーナー条件付き）の標準 47 枚オートタイル用ビットマスク表（12×4 配置）。 */
export const AUTOTILE_47_MASKS: readonly number[] = (() => {
  const seen = new Set<number>();
  const out: number[] = [];
  for (let raw = 0; raw < 256; raw++) {
    const n = (raw & BIT_N) !== 0;
    const e = (raw & BIT_E) !== 0;
    const s = (raw & BIT_S) !== 0;
    const w = (raw & BIT_W) !== 0;
    let canonical = raw & (BIT_N | BIT_E | BIT_S | BIT_W);
    if (n && e && (raw & BIT_NE) !== 0) canonical |= BIT_NE;
    if (s && e && (raw & BIT_SE) !== 0) canonical |= BIT_SE;
    if (s && w && (raw & BIT_SW) !== 0) canonical |= BIT_SW;
    if (n && w && (raw & BIT_NW) !== 0) canonical |= BIT_NW;
    if (!seen.has(canonical)) {
      seen.add(canonical);
      out.push(canonical);
    }
  }
  return out;
})();

function drawSingleAutotile(
  out: PixelBuffer,
  ox: number,
  oy: number,
  size: number,
  mask: number,
  opts: {
    borderPx: number;
    topLipPx: number;
    bevel: number;
    roughness: number;
    roundCorners: boolean;
    fillColor: Rgba;
    fillRampId: number;
    edgeColor: Rgba;
    edgeRampId: number;
    outlineColor: Rgba | null;
    cliffHeight: number;
    cliffColor: Rgba;
    cliffRampId: number;
    underColor: Rgba | null;
    underRampId: number;
    blendMode: "none" | "dither" | "shore";
    foamColor: Rgba | null;
    seed: number;
  },
): void {
  const hasN = (mask & BIT_N) !== 0;
  const hasNE = (mask & BIT_NE) !== 0;
  const hasE = (mask & BIT_E) !== 0;
  const hasSE = (mask & BIT_SE) !== 0;
  const hasS = (mask & BIT_S) !== 0;
  const hasSW = (mask & BIT_SW) !== 0;
  const hasW = (mask & BIT_W) !== 0;
  const hasNW = (mask & BIT_NW) !== 0;

  const {
    borderPx,
    topLipPx,
    bevel,
    roughness,
    roundCorners,
    fillColor,
    fillRampId,
    edgeColor,
    edgeRampId,
    outlineColor,
    cliffHeight,
    cliffColor,
    cliffRampId,
    underColor,
    underRampId,
    blendMode,
    foamColor,
    seed,
  } = opts;

  const effCliffH = !hasS && cliffHeight > 0 ? Math.min(cliffHeight, Math.max(1, size - 4)) : 0;

  for (let ly = 0; ly < size; ly++) {
    for (let lx = 0; lx < size; lx++) {
      const jitterNoise = hash01(lx + seed * 31, ly + seed * 17, seed);
      const lipJitter = roughness > 0 ? Math.round((jitterNoise - 0.5) * 2 * roughness * 2) : 0;
      const texBump = Math.round((jitterNoise - 0.5) * 34 * roughness);

      // 外角 1px の角丸カット（blendMode != "none" 時は下地地形で埋める）
      const isRoundedCut =
        roundCorners &&
        ((!hasN && !hasW && lx === 0 && ly === 0) ||
          (!hasN && !hasE && lx === size - 1 && ly === 0) ||
          (!hasS && !hasW && lx === 0 && ly === size - 1) ||
          (!hasS && !hasE && lx === size - 1 && ly === size - 1));

      if (isRoundedCut) {
        if (blendMode !== "none" && underColor) {
          const uh = Math.max(60, Math.min(130, Math.round(92 + texBump * 0.45)));
          out.setPixel(ox + lx, oy + ly, underColor, underRampId, uh, 3, false);
        }
        continue;
      }

      const dN = hasN ? 999 : ly;
      const dS = hasS ? 999 : size - 1 - ly;
      const dW = hasW ? 999 : lx;
      const dE = hasE ? 999 : size - 1 - lx;

      // 内角（隣接 2 辺はつながっているが斜めだけ欠けている箇所）
      let dInner = 999;
      if (hasN && hasW && !hasNW) dInner = Math.min(dInner, Math.max(lx, ly));
      if (hasN && hasE && !hasNE) dInner = Math.min(dInner, Math.max(size - 1 - lx, ly));
      if (hasS && hasW && !hasSW) dInner = Math.min(dInner, Math.max(lx, size - 1 - ly));
      if (hasS && hasE && !hasSE) dInner = Math.min(dInner, Math.max(size - 1 - lx, size - 1 - ly));

      const minEdge = Math.min(dN, dS, dW, dE, dInner);

      // Phase 7: 2 地形ブレンド（外縁を砂浜・波打ち際・ディザで下地地形へ自然接続）
      if (blendMode !== "none" && underColor) {
        const blendSpan = Math.max(2, borderPx + 1);
        if (blendMode === "shore") {
          const shoreEdge = minEdge === 0;
          const isFoam = minEdge === 1 || (minEdge === 2 && jitterNoise > 0.68);
          if (shoreEdge) {
            const uh = Math.max(58, Math.min(125, Math.round(88 + texBump * 0.4)));
            out.setPixel(ox + lx, oy + ly, underColor, underRampId, uh, 3, false);
            continue;
          }
          if (isFoam && !effCliffH) {
            if (foamColor) {
              out.setPixel(ox + lx, oy + ly, foamColor, 0, 140, 3, false);
              continue;
            }
          }
        } else if (blendMode === "dither" && minEdge < blendSpan) {
          const ratio = (minEdge + 0.35) / blendSpan;
          const thresh = BAYER_4X4[((ly & 3) << 2) | (lx & 3)]!;
          if (ratio <= thresh) {
            const uh = Math.max(64, Math.min(132, Math.round(96 + texBump * 0.5)));
            out.setPixel(ox + lx, oy + ly, underColor, underRampId, uh, 3, false);
            continue;
          }
        }
      }

      // 外枠 1px 輪郭（丸め角の内側斜めも含める）
      const isOuterCornerDiag =
        roundCorners &&
        ((!hasN && !hasW && lx + ly === 1) ||
          (!hasN && !hasE && size - 1 - lx + ly === 1) ||
          (!hasS && !hasW && lx + (size - 1 - ly) === 1) ||
          (!hasS && !hasE && size - 1 - lx + (size - 1 - ly) === 1));

      if (outlineColor && (minEdge === 0 || isOuterCornerDiag)) {
        out.setPixel(ox + lx, oy + ly, outlineColor, 0, 56, 1, false);
        continue;
      }

      // Phase 7: 南側露出辺の崖・段差壁面（strata + 垂れ草リップ影）
      if (effCliffH > 0) {
        const cliffTopY = size - effCliffH + (roughness > 0 ? Math.round((hash01(lx + seed * 13, seed * 7, seed) - 0.5) * roughness * 1.6) : 0);
        if (ly >= cliffTopY) {
          const depth = ly - cliffTopY;
          // 崖最上段 1px は天板のオーバーハング影で深く締める
          const overhangShadow = depth === 0 ? -36 : 0;
          // 水平の地層段差＋縦の岩割れ目
          const strata = (depth % 3 === 1 ? -14 : 8) + (hash01(lx >> 1, (ly >> 1) + seed * 5, seed) - 0.5) * 28;
          const sideFade = Math.min(dW, dE) === 1 ? -12 : 0;
          const cliffH = Math.max(58, Math.min(156, Math.round(112 + overhangShadow + strata + sideFade)));
          // 崖の下端 1px（shore ブレンド時は波打ち際泡）
          if (blendMode === "shore" && ly === size - 1 && foamColor) {
            out.setPixel(ox + lx, oy + ly, foamColor, 0, 128, 3, false);
          } else {
            out.setPixel(ox + lx, oy + ly, cliffColor, cliffRampId, cliffH, 2, false);
          }
          continue;
        }
        // 崖直上の垂れ草／縁リップ
        if (ly >= cliffTopY - Math.max(1, borderPx)) {
          const overhangH = Math.max(165, Math.min(248, Math.round(218 + texBump * 0.5)));
          out.setPixel(ox + lx, oy + ly, edgeColor, edgeRampId, overhangH, 1, false);
          continue;
        }
      }

      const effTopLip = Math.max(1, topLipPx + lipJitter);
      const isTopLip = !hasN && dN < effTopLip + (outlineColor ? 1 : 0);
      const isSideOrBottomEdge =
        Math.min(dS, dW, dE, dInner) < borderPx + (outlineColor ? 1 : 0);

      // 高さマップ計算（露出辺からの距離でベベルを付ける）
      const bevelNorm = bevel > 0 ? Math.min(1, (minEdge + 0.5) / (bevel + 1)) : 1;

      if (isTopLip) {
        // 上辺のリップ（草の上縁や石の天板）は一段高く盛り上げる
        const lipH = Math.max(150, Math.min(250, Math.round(212 + (1 - dN / Math.max(1, effTopLip + 1)) * 32 + texBump * 0.6)));
        out.setPixel(ox + lx, oy + ly, edgeColor, edgeRampId, lipH, 1, false);
      } else if (isSideOrBottomEdge) {
        const edgeH = Math.max(80, Math.min(220, Math.round(115 + bevelNorm * 85 + texBump * 0.5)));
        out.setPixel(ox + lx, oy + ly, edgeColor, edgeRampId, edgeH, 1, false);
      } else {
        // 内部地肌（接続辺でも自然に連続するテクスチャ高さ）
        const innerH = Math.max(90, Math.min(215, Math.round(148 + bevelNorm * 28 + texBump)));
        out.setPixel(ox + lx, oy + ly, fillColor, fillRampId, innerH, 1, false);
      }
    }
  }
}

export default defineNode({
  type: "pattern.autotile",
  summary:
    "16 枚（4 方向）または 47 枚（8 方向ブロブ）の RPG オートタイルセットを一括生成する。崖・段差壁面（cliffHeight）や 2 地形ブレンド（dither / shore）にも対応し、高さマップで pixel.shade / 法線マップと連動する",
  inputs: {},
  params: {
    layout: p.enum({
      default: "bitmask16",
      options: ["bitmask16", "blob47", "single"] as const,
      doc: "bitmask16（4×4=16枚）、blob47（12×4=47枚・Godot/RPG 標準）、single（mask 指定の単体 1 枚）",
    }),
    tileSize: p.int({ default: 16, min: 8, max: 64, hardMin: 6, hardMax: 64, animatable: false, doc: "1 タイルの大きさ（px）。bitmask16 は 4×4、blob47 は 12×4 タイルを並べる" }),
    mask: p.int({ default: 255, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "layout=single 時の 8 方向ビットマスク（N=1, NE=2, E=4, SE=8, S=16, SW=32, W=64, NW=128）" }),
    borderPx: p.int({ default: 2, min: 1, max: 8, hardMin: 1, hardMax: 16, doc: "左右・下・内角の縁の太さ（px）" }),
    topLipPx: p.int({ default: 3, min: 1, max: 10, hardMin: 1, hardMax: 16, doc: "上辺（北側露出辺）の縁・草リップの厚み（px）" }),
    bevel: p.int({ default: 2, min: 0, max: 6, hardMin: 0, hardMax: 16, doc: "縁の立体ベベル幅（px）" }),
    roughness: p.number({ default: 0.35, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "縁リップと地肌の有機的な揺らぎ（0 で直線・幾何学的）" }),
    roundCorners: p.bool({ default: true, doc: "true にすると外角 1px を丸めて自然なドット絵タイルにする" }),
    fillRamp: p.ramp({ default: "", doc: "内部地肌の明暗ランプ（\"@dirt\" 等）" }),
    edgeRamp: p.ramp({ default: "", doc: "露出縁・上辺リップの明暗ランプ（\"@grass\" 等。省略時は fillRamp を使用）" }),
    fillColor: p.color({ default: "#7a5842", optional: true, doc: "fillRamp 未指定時の単色" }),
    edgeColor: p.color({ default: "", optional: true, doc: "edgeRamp 未指定時の単色" }),
    outlineColor: p.color({ default: "", optional: true, doc: "外周 1px の縁取り色（\"@ink\" 等。省略すると輪郭なし）" }),
    cliffHeight: p.int({ default: 0, min: 0, max: 16, hardMin: 0, hardMax: 32, animatable: false, doc: "南側露出辺に生成する崖・段差壁面の高さ（px、0 で崖なし）" }),
    cliffRamp: p.ramp({ default: "", doc: "崖壁面の明暗ランプ（\"@cliff\" 等。省略時は fillRamp を流用）" }),
    cliffColor: p.color({ default: "", optional: true, doc: "cliffRamp 未指定時の崖壁面色" }),
    blendMode: p.enum({
      default: "none",
      options: ["none", "dither", "shore"] as const,
      doc: "外縁の 2 地形ブレンド（none=透明切り抜き / dither=Bayer ディザ境界 / shore=岸辺・波打ち際）",
    }),
    underRamp: p.ramp({ default: "", doc: "blendMode 有効時に外縁へ露出させる下地地形のランプ（\"@water\" / \"@sand\" 等）" }),
    underColor: p.color({ default: "", optional: true, doc: "underRamp 未指定時の下地地形単色" }),
    foamColor: p.color({ default: "", optional: true, doc: "blendMode=shore 時の波打ち際ハイライト色（省略時は underRamp 最明段）" }),
    seed: p.int({ default: 1, min: 0, max: 9999, animatable: false, doc: "テクスチャ揺らぎの決定的乱数シード" }),
  },
  example: {
    layout: "bitmask16",
    tileSize: 16,
    borderPx: 2,
    topLipPx: 3,
    cliffHeight: 5,
    fillRamp: "@grass",
    edgeRamp: "@grass",
    cliffRamp: "@cliff",
    outlineColor: "@ink",
  },
  execute(ctx) {
    const out = new PixelBuffer(ctx.canvas.width, ctx.canvas.height);
    const layout = ctx.enumVal("layout") as "bitmask16" | "blob47" | "single";
    const tileSize = ctx.int("tileSize");
    const maskSingle = ctx.int("mask");
    const borderPx = ctx.int("borderPx");
    const topLipPx = ctx.int("topLipPx");
    const bevel = ctx.int("bevel");
    const roughness = ctx.number("roughness");
    const roundCorners = ctx.bool("roundCorners");
    const cliffHeight = ctx.int("cliffHeight");
    const blendMode = ctx.enumVal("blendMode") as "none" | "dither" | "shore";
    const seed = ctx.int("seed");

    const fillRampVal = ctx.ramp("fillRamp");
    const edgeRampVal = ctx.ramp("edgeRamp");
    const cliffRampVal = ctx.ramp("cliffRamp");
    const underRampVal = ctx.ramp("underRamp");
    const fillColorParam = ctx.color("fillColor") ?? ([122, 88, 66, 255] as const);
    const edgeColorParam = ctx.color("edgeColor");
    const cliffColorParam = ctx.color("cliffColor");
    const underColorParam = ctx.color("underColor");
    const foamColorParam = ctx.color("foamColor");
    const outlineColor = ctx.color("outlineColor");

    const fillRampId = fillRampVal.rampId;
    const fillColor: Rgba = fillRampVal.ramp
      ? fillRampVal.ramp.colors[Math.floor(fillRampVal.ramp.colors.length / 2)]!
      : fillColorParam;

    const edgeRampId = edgeRampVal.rampId !== 0 ? edgeRampVal.rampId : fillRampId;
    const edgeColor: Rgba = edgeRampVal.ramp
      ? edgeRampVal.ramp.colors[Math.floor(edgeRampVal.ramp.colors.length / 2)]!
      : (edgeColorParam ?? fillColor);

    const cliffRampId = cliffRampVal.rampId !== 0 ? cliffRampVal.rampId : fillRampId;
    const cliffColor: Rgba = cliffRampVal.ramp
      ? cliffRampVal.ramp.colors[Math.floor(cliffRampVal.ramp.colors.length / 2)]!
      : (cliffColorParam ?? fillColor);

    const underRampId = underRampVal.rampId;
    const underColor: Rgba | null = underRampVal.ramp
      ? underRampVal.ramp.colors[Math.floor(underRampVal.ramp.colors.length / 2)]!
      : underColorParam;

    const foamColor: Rgba | null =
      foamColorParam ??
      (underRampVal.ramp && underRampVal.ramp.colors.length > 0
        ? underRampVal.ramp.colors[underRampVal.ramp.colors.length - 1]!
        : null);

    const opts = {
      borderPx,
      topLipPx,
      bevel,
      roughness,
      roundCorners,
      fillColor,
      fillRampId,
      edgeColor,
      edgeRampId,
      outlineColor,
      cliffHeight,
      cliffColor,
      cliffRampId,
      underColor,
      underRampId,
      blendMode,
      foamColor,
      seed,
    };

    if (layout === "single") {
      drawSingleAutotile(out, 0, 0, tileSize, maskSingle, opts);
      return out;
    }

    out.cellSize = tileSize;
    const masks = layout === "blob47" ? AUTOTILE_47_MASKS : AUTOTILE_16_MASKS;
    const cols = layout === "blob47" ? 12 : 4;
    for (let i = 0; i < masks.length; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      drawSingleAutotile(out, col * tileSize, row * tileSize, tileSize, masks[i]!, opts);
    }
    return out;
  },
});
