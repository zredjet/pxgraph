import { darkenColor } from "../../graph/color";
import { hash01 } from "../../graph/hash";
import type { Point2D, Rgba } from "../../graph/types";
import { DITHER_MODES, ditherThreshold, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const DRAPE_STYLES = ["cape", "curtain", "banner", "scarf"] as const;
export type DrapeStyle = (typeof DRAPE_STYLES)[number];

const DEFAULT_CLOTH_RAMP: readonly Rgba[] = [
  [54, 18, 36, 255],
  [108, 28, 52, 255],
  [168, 46, 68, 255],
  [226, 98, 108, 255],
];

export default defineNode({
  type: "draw.drape",
  summary:
    "肩留め・吊り環などのピン座標（pins）から重力方向へ放射する布ドレープ皺を、連続 heightMap と厳密 3D 法線（normalOverride）付きでスカルプト生成する。後段 pixel.shade v2（velvet/cloth）へ渡すだけで手描き名作級の立体マント・カーテン・垂れ幕・マフラーになる。",
  inputs: {
    in: { optional: true, doc: "任意の下地（省略時は透明キャンバスへ布のみ描く）" },
  },
  params: {
    style: p.enum({
      default: "cape",
      options: DRAPE_STYLES,
      doc: "布の形状スタイル（cape=裾広がりのマント・クローク / curtain=縦ひだのカーテン / banner=先細り・燕尾の垂れ幕 / scarf=横へなびくマフラー）。",
    }),
    pins: p.points({
      default: [
        [16, 10],
        [40, 10],
      ],
      minPoints: 2,
      doc: "布を上端で固定するピン留め座標 [x, y] の配列（2 点以上推奨。式・アニメ対応）。",
    }),
    length: p.int({
      default: 34,
      min: 6,
      max: 256,
      hardMin: 4,
      hardMax: 512,
      doc: "ピン留めラインから裾までの垂下長さ（px）。",
    }),
    flare: p.number({
      default: 0.35,
      min: -0.6,
      max: 1.5,
      hardMin: -0.9,
      hardMax: 3.0,
      doc: "裾の広がり率（正値でマントのように広がり、負値で旗のように先細る）。",
    }),
    folds: p.int({
      default: 5,
      min: 1,
      max: 14,
      hardMin: 1,
      hardMax: 24,
      doc: "ピンから放射する立体ひだ（プリーツ）の本数。",
    }),
    foldDepth: p.number({
      default: 0.78,
      min: 0.05,
      max: 1.5,
      hardMin: 0,
      hardMax: 2.5,
      doc: "ひだの立体起伏の深さ（heightMap と 3D 法線勾配の強さ）。",
    }),
    wind: p.number({
      default: 0,
      min: -20,
      max: 20,
      hardMin: -64,
      hardMax: 64,
      doc: "風による裾の横なびきオフセット（px。正で右、負で左）。",
    }),
    waveAmp: p.number({
      default: 1.5,
      min: 0,
      max: 8,
      hardMin: 0,
      hardMax: 24,
      doc: "完全シームレスループする布の波打ち振幅（px）。",
    }),
    waveSpeed: p.number({
      default: 1,
      min: 0,
      max: 4,
      hardMin: 0,
      hardMax: 12,
      doc: "1 ループ（t=0..1）あたりの波の進行周期数（整数値で完全ループ）。",
    }),
    trimColor: p.color({
      default: "",
      optional: true,
      doc: "裾に沿う装飾トリム帯の色（例: 金縁。省略時はトリムなし）。",
    }),
    trimWidth: p.int({
      default: 2,
      min: 1,
      max: 6,
      hardMin: 1,
      hardMax: 16,
      doc: "裾トリム帯の幅（px）。",
    }),
    ramp: p.ramp({
      default: "",
      doc: "布の明暗ランプ（指定すると rampId を保持し後段 pixel.shade v2 の velvet/cloth でさらに立体化できる）。",
    }),
    preShade: p.bool({
      default: true,
      doc: "true にすると単体でも立体的に見えるよう 3D ひだ法線で初期陰影を塗る（rampId/normalOverride はそのまま保持）。",
    }),
    light: p.vec2({ default: [-0.6, -0.8], doc: "preShade=true 時の初期光源方向 [lx, ly]。" }),
    dither: p.enum({
      default: "none",
      options: DITHER_MODES,
      doc: "preShade=true 時の階調ディザ方式。",
    }),
    writeNormal: p.bool({
      default: true,
      animatable: false,
      doc: "true（既定）で連続ひだ高さ場の解析 3D 法線を normalOverride へ書き込み、pixel.shade v2 と HD-2D 法線マップを滑らかにする。",
    }),
    height: p.int({ default: 205, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "基準高さ（1〜255）。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "ひだの微細揺らぎシード。" }),
  },
  example: {
    style: "cape",
    pins: [
      [16, 12],
      [40, 12],
    ],
    length: 36,
    flare: 0.42,
    folds: 6,
    foldDepth: 0.85,
    waveAmp: 1.5,
    trimColor: "#f0c864",
    ramp: "@cape",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const style = ctx.enumVal("style") as DrapeStyle;
    const rawPins = ctx.points("pins");
    const length = Math.max(4, ctx.int("length"));
    const flare = ctx.number("flare");
    const folds = Math.max(1, ctx.int("folds"));
    const foldDepth = Math.max(0, ctx.number("foldDepth"));
    const wind = ctx.number("wind");
    const waveAmp = Math.max(0, ctx.number("waveAmp"));
    const waveSpeed = ctx.number("waveSpeed");
    const trimCol = ctx.color("trimColor");
    const trimWidth = Math.max(1, ctx.int("trimWidth"));
    const rampRes = ctx.ramp("ramp");
    const preShade = ctx.bool("preShade");
    const lVec = ctx.vec2("light");
    const ditherMode = ctx.enumVal("dither") as DitherMode;
    const writeNormal = ctx.bool("writeNormal");
    const baseHeight = ctx.int("height");
    const seed = ctx.int("seed");

    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : DEFAULT_CLOTH_RAMP;
    const rampId = rampRes.rampId;

    const lLen = Math.hypot(lVec[0], lVec[1], 0.55) || 1;
    const lx = lVec[0] / lLen;
    const ly = lVec[1] / lLen;
    const lz = 0.55 / lLen;

    // ピン座標を左→右へ整列（1 点以下ならフォールバック幅を作る）
    const pins: Point2D[] =
      rawPins.length >= 2
        ? [...rawPins].sort((a, b) => a.x - b.x)
        : rawPins.length === 1
          ? [
              { x: rawPins[0]!.x - 6, y: rawPins[0]!.y },
              { x: rawPins[0]!.x + 6, y: rawPins[0]!.y },
            ]
          : [
              { x: w * 0.28, y: h * 0.2 },
              { x: w * 0.72, y: h * 0.2 },
            ];

    const pinL = pins[0]!;
    const pinR = pins[pins.length - 1]!;
    const topSpan = Math.max(4, pinR.x - pinL.x);
    const topMidX = (pinL.x + pinR.x) * 0.5;
    const topAvgY = (pinL.y + pinR.y) * 0.5;
    const phaseT = ctx.evalCtx.t * Math.PI * 2 * waveSpeed;
    const seedPhase = hash01(seed, 19, 3) * Math.PI * 2;

    // ピン間の上端カテナリーたわみ高さ topY(u) を返す
    const sampleTopY = (u: number): number => {
      const targetX = pinL.x + topSpan * u;
      let seg = 0;
      for (let i = 0; i < pins.length - 1; i++) {
        if (targetX >= pins[i]!.x) seg = i;
      }
      const a = pins[seg]!;
      const b = pins[Math.min(pins.length - 1, seg + 1)]!;
      const segW = Math.max(0.5, b.x - a.x);
      const su = Math.max(0, Math.min(1, (targetX - a.x) / segW));
      const baseLine = a.y + (b.y - a.y) * su;
      const cat = 4 * su * (1 - su);
      const sagAmt =
        style === "cape" ? Math.min(6, segW * 0.14) : style === "curtain" ? Math.min(4, segW * 0.1) : style === "scarf" ? 1.0 : 1.5;
      return baseLine + sagAmt * cat;
    };

    // 任意の正規化布座標 (u ∈ [0,1], v ∈ [0,1]) に対する立体ひだ高さ Z ∈ [0,1]
    const evalFoldHeight = (u: number, v: number): number => {
      // 1. 全体ドーム（中央がやや手前、両端が奥へ回り込む）
      const macroDome = Math.sqrt(Math.max(0.04, 1 - Math.pow((u - 0.5) * 1.85, 2)));

      // 2. ピン駆動の放射状プリーツひだ（ピン付近で鋭く収束し、下へ行くほど豊かに広がる）
      const foldPhase = u * Math.PI * folds + Math.sin(v * 2.4 + seedPhase) * 0.35;
      // わずかに非対称な波形で丸い山＋鋭い谷の布質感を作る
      const rawWave = Math.cos(foldPhase - (waveAmp > 0 ? Math.sin(phaseT - v * 2.2) * 0.45 : 0));
      const pleat = Math.sign(rawWave) * Math.pow(Math.abs(rawWave), 0.78);

      // 3. 2 ピン間の張力スワッグ（上部 v=0.05..0.4 にかけて横に弧を描く引き連れ皺）
      const swagEnv = Math.exp(-Math.pow((v - 0.18) / 0.18, 2));
      const swagArc = Math.sin((v * 5.2 - 4 * u * (1 - u) * 1.4) * Math.PI) * swagEnv * 0.38;

      // 4. ピン近傍のピンチ強調
      let pinPull = 0;
      for (let i = 0; i < pins.length; i++) {
        const pu = (pins[i]!.x - pinL.x) / topSpan;
        const du = u - pu;
        const dist = Math.hypot(du * 1.6, v * 1.15);
        pinPull += Math.exp(-dist * 5.0) * 0.25;
      }

      const foldGrow = style === "curtain" ? 0.65 + 0.35 * v : 0.32 + 0.68 * Math.pow(v, 0.65);
      const zVal = 0.52 + (macroDome - 0.5) * 0.32 + (pleat * 0.38 * foldGrow + swagArc + pinPull) * foldDepth;
      return Math.max(0.05, Math.min(1.0, zVal));
    };

    // 任意のピクセル (px, py) を布ローカル (u, v) と裾までの距離へ変換
    const mapPixel = (
      px: number,
      py: number,
    ): { inside: boolean; u: number; v: number; distToHem: number; distToEdge: number } => {
      const approxV = (py - topAvgY) / Math.max(1, length);
      if (approxV < -0.25 || approxV > 1.3) {
        return { inside: false, u: 0, v: 0, distToHem: 99, distToEdge: 99 };
      }

      const vClamped = Math.max(0, Math.min(1, approxV));
      // スタイル別の幅展開と横風シフト
      let halfW: number;
      let centerShift: number;
      if (style === "cape") {
        halfW = topSpan * 0.5 * (1 + flare * Math.pow(vClamped, 0.85));
        centerShift = wind * vClamped * vClamped + Math.sin(phaseT - vClamped * 3.1 + seedPhase) * waveAmp * vClamped;
      } else if (style === "curtain") {
        halfW = topSpan * 0.5 * (1 + flare * 0.35 * vClamped);
        centerShift = wind * vClamped * 0.65 + Math.sin(phaseT - vClamped * 2.8 + seedPhase) * waveAmp * 0.65 * vClamped;
      } else if (style === "banner") {
        halfW = topSpan * 0.5 * (1 + flare * 0.3 * vClamped);
        centerShift = wind * vClamped * 0.8 + Math.sin(phaseT - vClamped * 3.4 + seedPhase) * waveAmp * vClamped;
      } else {
        // scarf: 流れるように片側へカーブしながら細まる
        const dir = wind >= 0 ? 1 : -1;
        halfW = topSpan * 0.5 * Math.max(0.28, 1 - 0.45 * vClamped + flare * 0.25 * vClamped);
        centerShift =
          (wind !== 0 ? wind : dir * topSpan * 0.65) * Math.pow(vClamped, 1.15) +
          Math.sin(phaseT - vClamped * 4.0 + seedPhase) * waveAmp * 1.2 * vClamped;
      }

      const cx = topMidX + centerShift;
      const edgeRipple = Math.sin(vClamped * Math.PI * 2.5 - phaseT + seedPhase) * Math.min(1.4, waveAmp * 0.45) * vClamped;
      const leftX = cx - halfW + edgeRipple;
      const rightX = cx + halfW + edgeRipple;
      if (px < leftX || px > rightX) {
        return { inside: false, u: 0, v: 0, distToHem: 99, distToEdge: 99 };
      }

      const u = Math.max(0, Math.min(1, (px - leftX) / Math.max(1, rightX - leftX)));
      const topY = sampleTopY(u);
      if (py < topY) {
        return { inside: false, u: 0, v: 0, distToHem: 99, distToEdge: 99 };
      }

      // ひだ連動の穏やかな裾ウェーブ（山が前に出るところが優雅に 1px だけ下がる）
      const hemFold = Math.cos(u * Math.PI * folds - (waveAmp > 0 ? Math.sin(phaseT - 2.2) * 0.45 : 0));
      let hemMod = hemFold * Math.min(1.25, 0.55 + foldDepth * 0.55);
      if (style === "cape") {
        // マント裾は中央が丸く優雅に下がる
        hemMod += Math.sin(u * Math.PI) * 2.8;
      } else if (style === "banner") {
        // 燕尾切り込み（中央 V カット）
        const midDist = Math.abs(u - 0.5) * 2;
        hemMod = hemMod * 0.45 + (midDist - 0.5) * Math.min(10, length * 0.26);
      } else if (style === "scarf") {
        // なびくマフラー先端は滑らかな斜めカット
        hemMod = (u - 0.5) * 4.2;
      }
      const hemWave = Math.cos(u * Math.PI * 2 + phaseT) * waveAmp * 0.42;
      const bottomY = topAvgY + length + hemMod + hemWave;
      if (py > bottomY) {
        return { inside: false, u: 0, v: 0, distToHem: 99, distToEdge: 99 };
      }

      const v = Math.max(0, Math.min(1, (py - topY) / Math.max(1, bottomY - topY)));
      const distToHem = bottomY - py;
      const distToEdge = Math.min(px - leftX, rightX - px);
      return { inside: true, u, v, distToHem, distToEdge };
    };

    const eps = 0.75;
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const m = mapPixel(px + 0.5, py + 0.5);
        if (!m.inside) continue;

        const zC = evalFoldHeight(m.u, m.v);
        // 連続布面からの厳密 3D 勾配法線
        const mR = mapPixel(px + 0.5 + eps, py + 0.5);
        const mL = mapPixel(px + 0.5 - eps, py + 0.5);
        const mB = mapPixel(px + 0.5, py + 0.5 + eps);
        const mT = mapPixel(px + 0.5, py + 0.5 - eps);

        const zR = mR.inside ? evalFoldHeight(mR.u, mR.v) : zC * 0.72;
        const zL = mL.inside ? evalFoldHeight(mL.u, mL.v) : zC * 0.72;
        const zB = mB.inside ? evalFoldHeight(mB.u, mB.v) : zC * 0.85;
        const zT = mT.inside ? evalFoldHeight(mT.u, mT.v) : zC * 0.85;

        const dzdx = (zR - zL) / (2 * eps);
        const dzdy = (zB - zT) / (2 * eps);
        const slopeBoost = 4.6 * Math.max(0.25, foldDepth);
        const nx0 = -dzdx * slopeBoost;
        const ny0 = -dzdy * slopeBoost;
        const nz0 = 1.0;
        const nLen = Math.hypot(nx0, ny0, nz0) || 1;
        const nx = nx0 / nLen;
        const ny = ny0 / nLen;
        const nz = nz0 / nLen;

        const ndotl = nx * lx + ny * ly + nz * lz;
        const hv = Math.max(32, Math.min(252, Math.round(baseHeight * (0.34 + 0.66 * zC))));

        // 裾トリム帯判定
        const onTrim =
          trimCol !== null &&
          trimCol[3] > 0 &&
          m.distToHem <= trimWidth + 0.25 &&
          m.distToHem >= 0.4;

        if (onTrim && trimCol) {
          // トリムも布のひだ陰影へ軽く馴染ませて立体一体感を保つ
          const tCol = ndotl < -0.1 ? darkenColor(trimCol, 0.28) : trimCol;
          out.setPixel(px, py, [tCol[0], tCol[1], tCol[2], 255], 0, Math.min(255, hv + 10), 2);
        } else {
          let col: Rgba;
          if (preShade) {
            const lit = Math.max(0, Math.min(1, 0.44 + ndotl * 0.52 + (zC - 0.5) * 0.22));
            const d = ditherThreshold(ditherMode, px, py) * (0.85 / Math.max(2, ramp.length));
            const idxR = Math.max(0, Math.min(ramp.length - 1, Math.round((lit + d) * (ramp.length - 1))));
            col = ramp[idxR]!;
          } else {
            col = ramp[Math.floor(ramp.length * 0.5)]!;
          }
          out.setPixel(px, py, [col[0], col[1], col[2], 255], rampId, hv, 1);
        }

        if (writeNormal) {
          out.setNormalOverride(px, py, nx, ny, nz);
        }
      }
    }

    return out;
  },
});
