import { collectPaletteOpaqueColors, colorLuma, nearestColor } from "../../graph/color";
import { FLAG_SHADOW } from "../../render/buffer";
import { defineNode, p } from "../define";

function clampByte(n: number): number {
  return n <= 0 ? 0 : n >= 255 ? 255 : Math.round(n);
}

export default defineNode({
  type: "pixel.rimlight",
  summary:
    "シルエット外周 1〜2px のうち指定した逆光／第 2 光源方向を向くエッジだけに鋭いリムハイライトを付与し、暗背景からキャラ・武器・建築を立体分離する（明側輪郭柔化 softenOutline・ランプ限定 maskRamp・パレットスナップ対応）。",
  inputs: {
    in: { doc: "リムライトを適用する入力画像（pixel.outline の後または前）" },
  },
  params: {
    light: p.vec2({
      default: [0.85, -0.55],
      doc: "リムライト（逆光・第 2 光源）の 2D 方向 [lx, ly]（主光源 [-0.6, -0.8] の反対側 [0.85, -0.55] が定番）。",
    }),
    color: p.color({
      default: "#7cf0ff",
      doc: "リムハイライトの光色（例: 月光の冷シアン・炎の琥珀橙・魔法のマゼンタ）。",
    }),
    strength: p.number({
      default: 0.8,
      min: 0.05,
      max: 1.0,
      hardMin: 0,
      hardMax: 1.0,
      doc: "リム光のブレンド強度（1.0 で指定色そのまま、0.6〜0.85 で下地素材へ自然に馴染む）。",
    }),
    rimWidth: p.int({
      default: 1,
      min: 1,
      max: 2,
      hardMin: 1,
      hardMax: 3,
      doc: "リムハイライトの太さ（px。1px が最もシャープで名作ドット絵らしい）。",
    }),
    spread: p.number({
      default: 0.34,
      min: 0.05,
      max: 0.9,
      hardMin: 0,
      hardMax: 0.98,
      doc: "エッジ法線と光源方向の一致閾値（低いほど広範囲、高いほどエッジ先端のみ）。",
    }),
    skipOutline: p.bool({
      default: true,
      doc: "true にすると最外周 1px の暗い輪郭線をスキップし、その 1px 内側の本体エッジへリム光を乗せる。",
    }),
    softenOutline: p.bool({
      default: false,
      doc: "true にすると光が強く当たる側の外周輪郭線自体もリム色寄りへ柔らかく明るめにして、暗背景での立体分離を高める。",
    }),
    maskRamp: p.ramp({
      default: "",
      doc: "特定ランプの部位だけにリムライトを限定したい場合に指定（省略時は全体）。",
    }),
    emissive: p.int({
      default: 140,
      min: 0,
      max: 255,
      hardMin: 0,
      hardMax: 255,
      doc: "リム画素へ書き込む HD-2D 自発光強度（0 で書き込まない）。",
    }),
    snapToPalette: p.bool({
      default: true,
      doc: "true にすると既存グラフパレット内の近い色へスナップし色数膨張を防ぐ。",
    }),
  },
  example: {
    in: "outlined",
    light: [0.85, -0.55],
    color: "#7cf0ff",
    strength: 0.82,
    rimWidth: 1,
    skipOutline: true,
    softenOutline: true,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const out = src.clone();

    const lVec = ctx.vec2("light");
    const lLen = Math.hypot(lVec[0], lVec[1]) || 1;
    const lx = lVec[0] / lLen;
    const ly = lVec[1] / lLen;
    const rimCol = ctx.color("color") ?? ([124, 240, 255, 255] as const);
    const strength = Math.max(0, Math.min(1, ctx.number("strength")));
    const rimWidth = Math.max(1, ctx.int("rimWidth"));
    const spread = Math.max(0, Math.min(0.98, ctx.number("spread")));
    const skipOutline = ctx.bool("skipOutline");
    const softenOutline = ctx.bool("softenOutline");
    const maskRampVal = ctx.ramp("maskRamp");
    const maskRampId = maskRampVal.rampId;
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const snapToPalette = ctx.bool("snapToPalette");

    if (strength <= 0.001) return out;

    const total = w * h;
    // 影フラグを除く本体シルエットマスク
    const solid = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (src.rgba[i * 4 + 3]! === 255 && (src.flags[i]! & FLAG_SHADOW) === 0) {
        solid[i] = 1;
      }
    }

    // 1. 4 近傍シルエット内向き距離（1 = 最外周、2 = 1px 内側、3 = 2px 内側 ...）
    const dist = new Uint8Array(total);
    const maxTrack = rimWidth + 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (solid[idx] !== 1) continue;
        const onBorder =
          x === 0 ||
          x === w - 1 ||
          y === 0 ||
          y === h - 1 ||
          solid[idx - 1] === 0 ||
          solid[idx + 1] === 0 ||
          solid[idx - w] === 0 ||
          solid[idx + w] === 0;
        if (onBorder) dist[idx] = 1;
      }
    }
    for (let d = 2; d <= maxTrack; d++) {
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          if (solid[idx] !== 1 || dist[idx] !== 0) continue;
          if (
            dist[idx - 1] === d - 1 ||
            dist[idx + 1] === d - 1 ||
            dist[idx - w] === d - 1 ||
            dist[idx + w] === d - 1
          ) {
            dist[idx] = d;
          }
        }
      }
    }

    // 2. 暗輪郭線（dist===1 かつ内側画素より明確に暗い最外周画素）の自動判別
    const isOutlinePx = new Uint8Array(total);
    if (skipOutline || softenOutline) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (dist[idx] !== 1) continue;
          const p4 = idx * 4;
          const lum = colorLuma([src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!, 255]);
          // 内側近傍（dist >= 2）の平均輝度と比較
          let innerSum = 0;
          let innerCnt = 0;
          for (let oy = -1; oy <= 1; oy++) {
            const ny = y + oy;
            if (ny < 0 || ny >= h) continue;
            for (let ox = -1; ox <= 1; ox++) {
              const nx = x + ox;
              if (nx < 0 || nx >= w) continue;
              const nIdx = ny * w + nx;
              if (dist[nIdx]! >= 2) {
                const np = nIdx * 4;
                innerSum += colorLuma([src.rgba[np]!, src.rgba[np + 1]!, src.rgba[np + 2]!, 255]);
                innerCnt++;
              }
            }
          }
          if (innerCnt > 0) {
            const innerAvg = innerSum / innerCnt;
            if (lum < 0.24 || (src.rampId[idx]! === 0 && lum < innerAvg - 0.06)) {
              isOutlinePx[idx] = 1;
            }
          }
        }
      }
    }

    // 3. 5×5 ガウシアン勾配による滑らかな外向きシルエット法線
    const snapPool = snapToPalette ? collectPaletteOpaqueColors(ctx.palette) : [];
    const applyRimColor = (idx: number, mixW: number, emBoost: number): void => {
      const p4 = idx * 4;
      let nr = clampByte(src.rgba[p4]! * (1 - mixW) + rimCol[0] * mixW);
      let ng = clampByte(src.rgba[p4 + 1]! * (1 - mixW) + rimCol[1] * mixW);
      let nb = clampByte(src.rgba[p4 + 2]! * (1 - mixW) + rimCol[2] * mixW);
      if (snapToPalette && snapPool.length > 0) {
        const sn = nearestColor([nr, ng, nb, 255], snapPool);
        nr = sn[0];
        ng = sn[1];
        nb = sn[2];
      }
      out.rgba[p4] = nr;
      out.rgba[p4 + 1] = ng;
      out.rgba[p4 + 2] = nb;
      out.rampId[idx] = 0;
      if (emBoost > 0) out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, emBoost);
      out.specularMap[idx] = Math.max(out.specularMap[idx]!, 210);
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const d = dist[idx]!;
        if (d === 0 || d > rimWidth + 1) continue;
        if (maskRampId > 0 && src.rampId[idx]! !== maskRampId && !(softenOutline && isOutlinePx[idx] === 1)) {
          continue;
        }

        // 外向きシルエット法線（透明側が +方向）
        let gx = 0;
        let gy = 0;
        for (let oy = -2; oy <= 2; oy++) {
          for (let ox = -2; ox <= 2; ox++) {
            if (ox === 0 && oy === 0) continue;
            const nx = x + ox;
            const ny = y + oy;
            const isEmpty = nx < 0 || nx >= w || ny < 0 || ny >= h || solid[ny * w + nx] === 0;
            if (!isEmpty) continue;
            const wgt = 1 / (ox * ox + oy * oy);
            gx += ox * wgt;
            gy += oy * wgt;
          }
        }
        const gLen = Math.hypot(gx, gy);
        if (gLen < 1e-4) continue;
        const enx = gx / gLen;
        const eny = gy / gLen;
        const align = enx * lx + eny * ly;
        if (align <= spread) continue;

        const facing = Math.min(1, (align - spread) / Math.max(0.08, 1 - spread));

        if (d === 1 && isOutlinePx[idx] === 1) {
          if (softenOutline && align > spread + 0.14) {
            const softW = strength * 0.48 * facing;
            applyRimColor(idx, softW, Math.round(emissiveVal * 0.45 * facing));
          }
          continue;
        }

        // 外周輪郭をスキップするか判定：直近 4 近傍に暗輪郭線がある dist===2..rimWidth+1 か、輪郭なし dist===1..rimWidth
        let hasAdjacentOutline = false;
        if (skipOutline && d >= 2) {
          if (
            (x > 0 && isOutlinePx[idx - 1] === 1) ||
            (x + 1 < w && isOutlinePx[idx + 1] === 1) ||
            (y > 0 && isOutlinePx[idx - w] === 1) ||
            (y + 1 < h && isOutlinePx[idx + w] === 1)
          ) {
            hasAdjacentOutline = true;
          }
        }

        const effectiveRing =
          skipOutline && hasAdjacentOutline
            ? 1
            : !skipOutline
              ? d
              : d === 1
                ? 1
                : d === 2 && rimWidth >= 2
                  ? 2
                  : 99;
        if (effectiveRing > rimWidth) continue;

        const ringFalloff = effectiveRing === 1 ? 1.0 : 0.58;
        const mixW = strength * ringFalloff * (0.45 + 0.55 * facing);
        applyRimColor(idx, mixW, Math.round(emissiveVal * ringFalloff * facing));
      }
    }

    return out;
  },
});
