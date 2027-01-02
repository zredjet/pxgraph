import { colorLuma } from "../../graph/color";
import { FLAG_SHADOW, PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const SUBPIXEL_MODES = ["edge", "lumaBand"] as const;
export type SubpixelMode = (typeof SUBPIXEL_MODES)[number];

function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

export default defineNode({
  type: "xform.subpixel",
  summary:
    "小数移動量（dx, dy）の端数に応じて進行方向エッジ（edge）または内部明度境界を含む 0.25px 単位（lumaBand）のパレット明暗段をずらし、1px 未満の滑らかな呼吸・微振動（サブピクセルアニメーション）を半透明ゼロで表現する",
  inputs: {
    in: { doc: "サブピクセル移動を掛ける入力画像（pixel.shade 後推奨）" },
  },
  params: {
    mode: p.enum({
      default: "edge",
      options: SUBPIXEL_MODES,
      doc: "サブピクセル方式（edge=既存互換の外縁明暗シフト / lumaBand=シルエット＆内部明度境界の両方を 0.25px 単位で滑らか補間する職人呼吸モード）。",
    }),
    dx: p.number({
      default: 0,
      min: -8,
      max: 8,
      hardMin: -64,
      hardMax: 64,
      doc: '小数対応の横移動量（px。例: "sin(t * TAU) * 0.6"）',
    }),
    dy: p.number({
      default: 0,
      min: -8,
      max: 8,
      hardMin: -64,
      hardMax: 64,
      doc: '小数対応の縦移動量（px。例: "sin(t * TAU) * 0.5"）',
    }),
    threshold: p.number({
      default: 0.25,
      min: 0.05,
      max: 0.49,
      hardMin: 0.01,
      hardMax: 0.49,
      doc: "端数（|frac|）がこの値以上のときエッジ明暗シフトを発動する（lumaBand 時は 0.12 以上で 0.25px 段階補間も発動）",
    }),
    shiftSteps: p.int({
      default: 1,
      min: 1,
      max: 2,
      hardMin: 1,
      hardMax: 3,
      doc: "ランプ上でずらす段数（1 が自然な 0.5px 呼吸）",
    }),
    preserveOutline: p.bool({
      default: false,
      doc: "true にすると最外周 1px の暗い輪郭線画素を保護し、輪郭を滲ませず内部のハイライトとシルエットだけを滑らかに呼吸させる。",
    }),
  },
  example: {
    in: "shaded",
    mode: "lumaBand",
    dy: "sin(t * TAU) * 0.55",
    threshold: 0.2,
    shiftSteps: 1,
    preserveOutline: true,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const mode = ctx.enumVal("mode") as SubpixelMode;
    const dx = ctx.number("dx");
    const dy = ctx.number("dy");
    const threshold = ctx.number("threshold");
    const shiftSteps = ctx.int("shiftSteps");
    const preserveOutline = ctx.bool("preserveOutline");

    const ix = Math.round(dx);
    const iy = Math.round(dy);
    const fx = dx - ix; // [-0.5..0.5]
    const fy = dy - iy; // [-0.5..0.5]

    // 1. まず整数部だけ厳密シフト
    const shifted = new PixelBuffer(w, h);
    shifted.cellSize = src.cellSize;
    const srcNorm = src.normalOverride;
    for (let y = 0; y < h; y++) {
      const dyPos = y + iy;
      if (dyPos < 0 || dyPos >= h) continue;
      for (let x = 0; x < w; x++) {
        const dxPos = x + ix;
        if (dxPos < 0 || dxPos >= w) continue;
        const sIdx = y * w + x;
        const sp = sIdx * 4;
        if (src.rgba[sp + 3]! === 0) continue;
        const dIdx = dyPos * w + dxPos;
        const dp = dIdx * 4;
        shifted.rgba[dp] = src.rgba[sp]!;
        shifted.rgba[dp + 1] = src.rgba[sp + 1]!;
        shifted.rgba[dp + 2] = src.rgba[sp + 2]!;
        shifted.rgba[dp + 3] = src.rgba[sp + 3]!;
        shifted.rampId[dIdx] = src.rampId[sIdx]!;
        shifted.heightMap[dIdx] = src.heightMap[sIdx]!;
        shifted.layerId[dIdx] = src.layerId[sIdx]!;
        shifted.flags[dIdx] = src.flags[sIdx]!;
        shifted.emissiveMap[dIdx] = src.emissiveMap[sIdx]!;
        shifted.specularMap[dIdx] = src.specularMap[sIdx]!;
        shifted.copySurfaceMetaFrom(src, sIdx, dIdx);
        if (srcNorm && srcNorm[sp + 3]! > 0) {
          const dstNorm = shifted.ensureNormalOverride();
          dstNorm[dp] = srcNorm[sp]!;
          dstNorm[dp + 1] = srcNorm[sp + 1]!;
          dstNorm[dp + 2] = srcNorm[sp + 2]!;
          dstNorm[dp + 3] = srcNorm[sp + 3]!;
        }
      }
    }
    shifted.copyPartNamesFrom(src);

    // 外周暗い輪郭線保護判定（preserveOutline=true 時のみ有効。false 時は既存と 0 バイト完全一致）
    const isProtectedOutline = (x: number, y: number, idx: number): boolean => {
      if (!preserveOutline) return false;
      if ((shifted.flags[idx]! & FLAG_SHADOW) !== 0) return true;
      const border =
        x === 0 ||
        x === w - 1 ||
        y === 0 ||
        y === h - 1 ||
        shifted.rgba[(idx - 1) * 4 + 3]! === 0 ||
        shifted.rgba[(idx + 1) * 4 + 3]! === 0 ||
        shifted.rgba[(idx - w) * 4 + 3]! === 0 ||
        shifted.rgba[(idx + w) * 4 + 3]! === 0;
      if (!border) return false;
      const p4 = idx * 4;
      return colorLuma([shifted.rgba[p4]!, shifted.rgba[p4 + 1]!, shifted.rgba[p4 + 2]!, 255]) < 0.28;
    };

    const findRampIdx = (r: number, g: number, b: number, colors: readonly (readonly [number, number, number, number])[]): number => {
      const curLum = luminance(r, g, b);
      let bestIdx = 0;
      let bestDiff = Infinity;
      for (let ci = 0; ci < colors.length; ci++) {
        const c = colors[ci]!;
        const d = Math.abs(luminance(c[0], c[1], c[2]) - curLum);
        if (d < bestDiff) {
          bestDiff = d;
          bestIdx = ci;
        }
      }
      return bestIdx;
    };

    if (mode === "lumaBand") {
      // Phase 24: 0.25px 単位の滑らか呼吸（シルエット境界＋内部ランプ明度段の双方を補間）
      const minFrac = Math.min(threshold, 0.12);
      const ax = Math.abs(fx);
      const ay = Math.abs(fy);
      if (ax < minFrac && ay < minFrac) return shifted;

      const stepX = ax >= minFrac ? Math.sign(fx) : 0;
      const stepY = ay >= minFrac ? Math.sign(fy) : 0;
      const mag = Math.max(ax, ay);
      // 0.12..0.28 は 0.25px（市松間引きで 50% の境界画素のみシフト）、0.28..0.50 は 0.5px（全境界画素シフト）
      const quarterStep = mag < Math.max(threshold, 0.28);

      const out = shifted.clone();
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          const p4 = idx * 4;
          if (shifted.rgba[p4 + 3]! === 0 || (shifted.flags[idx]! & FLAG_SHADOW) !== 0) continue;
          if (isProtectedOutline(x, y, idx)) continue;
          const rId = shifted.rampId[idx]!;
          if (rId <= 0) continue;
          const ramp = ctx.palette.rampsById[rId];
          if (!ramp || ramp.colors.length < 2) continue;

          if (quarterStep && ((x + y) & 1) !== 0) continue;

          const curIdx = findRampIdx(shifted.rgba[p4]!, shifted.rgba[p4 + 1]!, shifted.rgba[p4 + 2]!, ramp.colors);

          // 進行方向と逆方向の隣画素を調べ、内部明度境界（lumaBand）なら進行方向へ 1 段送り込む
          const tx = x - stepX;
          const ty = y - stepY;
          const lx = x + stepX;
          const ly = y + stepY;

          let delta = 0;
          if (tx >= 0 && tx < w && ty >= 0 && ty < h) {
            const tIdx = ty * w + tx;
            if (shifted.rgba[tIdx * 4 + 3]! > 0 && shifted.rampId[tIdx]! === rId && !isProtectedOutline(tx, ty, tIdx)) {
              const tp = tIdx * 4;
              const prevBandIdx = findRampIdx(shifted.rgba[tp]!, shifted.rgba[tp + 1]!, shifted.rgba[tp + 2]!, ramp.colors);
              if (prevBandIdx !== curIdx) {
                delta = prevBandIdx > curIdx ? shiftSteps : -shiftSteps;
              }
            }
          }

          // 内部バンド境界でない場合はシルエット境界でも軽く補間（preserveOutline=true 時は外縁シルエットをロック）
          if (delta === 0 && !preserveOutline) {
            const leadOpen =
              lx < 0 || lx >= w || ly < 0 || ly >= h || shifted.rgba[(ly * w + lx) * 4 + 3]! === 0 || shifted.rampId[ly * w + lx]! !== rId;
            const trailOpen =
              tx < 0 || tx >= w || ty < 0 || ty >= h || shifted.rgba[(ty * w + tx) * 4 + 3]! === 0 || shifted.rampId[ty * w + tx]! !== rId;
            if (leadOpen !== trailOpen) {
              delta = leadOpen ? shiftSteps : -shiftSteps;
            }
          }

          if (delta === 0) continue;
          const nextIdx = Math.max(0, Math.min(ramp.colors.length - 1, curIdx + delta));
          const col = ramp.colors[nextIdx]!;
          out.rgba[p4] = col[0];
          out.rgba[p4 + 1] = col[1];
          out.rgba[p4 + 2] = col[2];
        }
      }
      return out;
    }

    const stepX = Math.abs(fx) >= threshold ? Math.sign(fx) : 0;
    const stepY = Math.abs(fy) >= threshold ? Math.sign(fy) : 0;
    if (stepX === 0 && stepY === 0) return shifted;

    // 2. 端数方向のエッジ画素をパレットランプ内で ±shiftSteps 段シフト（半透明ゼロ・新色ゼロ・既存 0 バイト互換）
    const out = shifted.clone();
    const isSameRegion = (x: number, y: number, rId: number): boolean => {
      if (x < 0 || x >= w || y < 0 || y >= h) return false;
      const idx = y * w + x;
      return shifted.rgba[idx * 4 + 3]! > 0 && shifted.rampId[idx]! === rId;
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        if (shifted.rgba[p4 + 3]! === 0) continue;
        if (isProtectedOutline(x, y, idx)) continue;
        const rId = shifted.rampId[idx]!;
        if (rId <= 0) continue;
        const ramp = ctx.palette.rampsById[rId];
        if (!ramp || ramp.colors.length < 2) continue;

        // 進行方向側・反対側の境界判定
        const leadOpen =
          (stepX !== 0 && !isSameRegion(x + stepX, y, rId)) ||
          (stepY !== 0 && !isSameRegion(x, y + stepY, rId));
        const trailOpen =
          (stepX !== 0 && !isSameRegion(x - stepX, y, rId)) ||
          (stepY !== 0 && !isSameRegion(x, y - stepY, rId));
        if (leadOpen === trailOpen) continue;

        // 現在の画素がランプのどの段に最も近いか検索
        const bestIdx = findRampIdx(shifted.rgba[p4]!, shifted.rgba[p4 + 1]!, shifted.rgba[p4 + 2]!, ramp.colors);
        // 進行側の境界画素は内部方向へ明るく（重心移動感）、反対側の境界画素は1段暗く引いて見せる
        const nextIdx = Math.max(
          0,
          Math.min(ramp.colors.length - 1, bestIdx + (leadOpen ? shiftSteps : -shiftSteps)),
        );
        const col = ramp.colors[nextIdx]!;
        out.rgba[p4] = col[0];
        out.rgba[p4 + 1] = col[1];
        out.rgba[p4 + 2] = col[2];
      }
    }

    return out;
  },
});
