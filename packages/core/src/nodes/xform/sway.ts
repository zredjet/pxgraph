// Phase 24: xform.sway — 根元ピン留め（top/bottom/left/right）の二次物理揺れ・風なびき・追従しなり。
// 3×3 多数決スーパーサンプリングで半透明ゼロ・新色ゼロ・全メタデータ（rampId/heightMap/emissiveMap/specularMap/normalOverride）を保持する。

import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const SWAY_PINS = ["top", "bottom", "left", "right"] as const;
export type SwayPin = (typeof SWAY_PINS)[number];

const TAU = Math.PI * 2;
const SUB_OFFSETS: readonly number[] = [-0.3, 0, 0.3];

export default defineNode({
  type: "xform.sway",
  summary:
    "任意レイヤーへ根元ピン留め（top/bottom/left/right）の二次物理揺れ・風なびき・フォロースルー追従しなりを付与する。3×3 多数決スーパーサンプリングで半透明ゼロ・パレット厳守・法線＆高さマップを完全保持（ポニーテール・マント裾・提灯・翼・木枝に最適）。",
  inputs: {
    in: { doc: "揺れ・追従しなりを適用する入力画像" },
  },
  params: {
    pin: p.enum({
      default: "top",
      options: SWAY_PINS,
      doc: "固定する根元辺（top=髪・マント・提灯 / bottom=草木・羽飾り / left=旗・リボン左固定 / right=右固定）。",
    }),
    amplitude: p.number({
      default: 2.8,
      min: -16,
      max: 16,
      hardMin: -48,
      hardMax: 48,
      doc: "自由端（先端）の最大揺れ振幅（px。cycles=0 時は直接オフセットとして使える）。",
    }),
    wind: p.number({
      default: 0,
      min: -20,
      max: 20,
      hardMin: -64,
      hardMax: 64,
      doc: "一定方向への風なびきバイアス（px。正で右／下、負で左／上へしなやかに傾く）。",
    }),
    cycles: p.number({
      default: 1,
      min: 0,
      max: 4,
      hardMin: 0,
      hardMax: 12,
      doc: "1 ループ（t=0..1）あたりの往復揺れ周期数（整数値で完全ループ。0 で静的／式制御モード）。",
    }),
    phase: p.number({
      default: 0,
      min: -1,
      max: 1,
      hardMin: -4,
      hardMax: 4,
      doc: "フォロースルー位相遅れ（0..1。例: 体=0、髪=0.12、マント=0.22 で生きた追従運動）。",
    }),
    stiffness: p.number({
      default: 1.7,
      min: 0.5,
      max: 4.0,
      hardMin: 0.25,
      hardMax: 6.0,
      doc: "しなりカーブ指数 u^stiffness（1.0=剛体振り子、1.6〜2.2=自然な髪・布の鞭しなり、3.0=先端のみ柔らかく揺れる）。",
    }),
    waveLag: p.number({
      default: 0.35,
      min: 0,
      max: 1.5,
      hardMin: 0,
      hardMax: 3.0,
      doc: "根元から先端へ伝わる遅延位相量（>0 で先端が根元より遅れて追従し、布・髪の有機感が出る）。",
    }),
    pinCoord: p.int({
      default: -1,
      min: -1,
      max: 512,
      hardMin: -1,
      hardMax: 1024,
      doc: "根元の明示座標（負値で不透明バウンディングボックスの根元端を自動検出）。",
    }),
  },
  example: {
    in: "ponytail",
    pin: "top",
    amplitude: 2.5,
    wind: 1.2,
    cycles: 1,
    phase: 0.14,
    stiffness: 1.8,
    waveLag: 0.4,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const pin = ctx.enumVal("pin") as SwayPin;
    const amp = ctx.number("amplitude");
    const wind = ctx.number("wind");
    const cycles = Math.max(0, ctx.number("cycles"));
    const phase = ctx.number("phase");
    const stiffness = Math.max(0.25, ctx.number("stiffness"));
    const waveLag = Math.max(0, ctx.number("waveLag"));
    const pinCoordRaw = ctx.int("pinCoord");

    if (Math.abs(amp) < 1e-4 && Math.abs(wind) < 1e-4) {
      return src.clone();
    }

    // 1. 不透明バウンディングボックスを算出
    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (src.rgba[(y * w + x) * 4 + 3]! > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return src.clone();

    const isVert = pin === "top" || pin === "bottom";
    const span = isVert ? Math.max(1, maxY - minY) : Math.max(1, maxX - minX);
    const pinPos =
      pinCoordRaw >= 0
        ? pinCoordRaw
        : pin === "top"
          ? minY
          : pin === "bottom"
            ? maxY
            : pin === "left"
              ? minX
              : maxX;

    const basePhase = (ctx.evalCtx.t * cycles - phase) * TAU;
    const calcOffset = (coordAlongAxis: number): number => {
      const dist = pin === "top" || pin === "left" ? coordAlongAxis - pinPos : pinPos - coordAlongAxis;
      if (dist <= 0) return 0;
      const u = Math.max(0, Math.min(1.5, dist / span));
      const weight = Math.pow(u, stiffness);
      const osc = cycles > 0 ? Math.sin(basePhase - u * waveLag * TAU) : 1;
      return (amp * osc + wind) * weight;
    };

    const out = new PixelBuffer(w, h);
    out.cellSize = src.cellSize;
    const srcNorm = src.normalOverride;

    // 2. 逆写像 + 3×3 多数決スーパーサンプリング（半透明ゼロ・全メタデータ保持）
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        let hitCount = 0;
        const hits: number[] = [];

        for (let syi = 0; syi < 3; syi++) {
          const py = dy + 0.5 + SUB_OFFSETS[syi]!;
          for (let sxi = 0; sxi < 3; sxi++) {
            const px = dx + 0.5 + SUB_OFFSETS[sxi]!;
            let sx: number;
            let sy: number;
            if (isVert) {
              const offX = calcOffset(py);
              // 長さ保存のためのわずかな縦引き上げ（振り子弧効果）
              const arcLift = Math.min(2.0, (offX * offX) / Math.max(8, span * 2.4));
              sx = px - offX;
              sy = pin === "top" ? py + arcLift : py - arcLift;
            } else {
              const offY = calcOffset(px);
              const arcPull = Math.min(2.0, (offY * offY) / Math.max(8, span * 2.4));
              sx = pin === "left" ? px + arcPull : px - arcPull;
              sy = py - offY;
            }
            const ix = Math.floor(sx);
            const iy = Math.floor(sy);
            if (ix < 0 || ix >= w || iy < 0 || iy >= h) continue;
            const sIdx = iy * w + ix;
            if (src.rgba[sIdx * 4 + 3]! > 0) {
              hitCount++;
              hits.push(sIdx);
            }
          }
        }

        if (hitCount < 5) continue;

        // 多数決で代表ソース画素を選択（色混ざり・新色ゼロ）
        let bestIdx = hits[0]!;
        let bestVotes = 0;
        for (let i = 0; i < hits.length; i++) {
          const cand = hits[i]!;
          const cp = cand * 4;
          const cr = src.rgba[cp]!;
          const cg = src.rgba[cp + 1]!;
          const cb = src.rgba[cp + 2]!;
          let votes = 0;
          for (let j = 0; j < hits.length; j++) {
            const op = hits[j]! * 4;
            if (src.rgba[op] === cr && src.rgba[op + 1] === cg && src.rgba[op + 2] === cb) votes++;
          }
          if (votes > bestVotes) {
            bestVotes = votes;
            bestIdx = cand;
          }
        }

        const dIdx = dy * w + dx;
        const sp = bestIdx * 4;
        const dp = dIdx * 4;
        out.rgba[dp] = src.rgba[sp]!;
        out.rgba[dp + 1] = src.rgba[sp + 1]!;
        out.rgba[dp + 2] = src.rgba[sp + 2]!;
        out.rgba[dp + 3] = 255;
        out.rampId[dIdx] = src.rampId[bestIdx]!;
        out.heightMap[dIdx] = src.heightMap[bestIdx]!;
        out.layerId[dIdx] = src.layerId[bestIdx]!;
        out.flags[dIdx] = src.flags[bestIdx]!;
        out.emissiveMap[dIdx] = src.emissiveMap[bestIdx]!;
        out.specularMap[dIdx] = src.specularMap[bestIdx]!;
        out.copySurfaceMetaFrom(src, bestIdx, dIdx);
        if (srcNorm && srcNorm[sp + 3]! > 0) {
          const dstNorm = out.ensureNormalOverride();
          dstNorm[dp] = srcNorm[sp]!;
          dstNorm[dp + 1] = srcNorm[sp + 1]!;
          dstNorm[dp + 2] = srcNorm[sp + 2]!;
          dstNorm[dp + 3] = srcNorm[sp + 3]!;
        }
      }
    }

    out.copyPartNamesFrom(src);
    return out;
  },
});
