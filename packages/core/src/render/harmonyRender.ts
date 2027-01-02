// E4: 非半透明「ハーモニー静止融解」スタイル描画・剥離復帰（buildFracturePlan 直結）・
// 5 段階フォールバック実装＆最悪ケースストレス監査。

import { rgbToOklch } from "../graph/color";
import { hashInts } from "../graph/hash";
import {
  selectHarmonyTierFromMetrics,
  type CompiledHarmonyPreset,
  type HarmonyReadabilityMetrics,
  type HarmonyStyle,
  type HarmonyTier,
} from "../graph/harmony-types";
import type { CompiledGraph, Rgba } from "../graph/types";
import { PixelBuffer } from "./buffer";
import { buildFracturePlan, renderFractureFrame } from "./fractureEngrave";
import { recomposeGraphHeroFrame, type RecomposeHeroResult } from "./harmonySolver";

const STYLE_DEFAULT_PALETTES: Readonly<Record<HarmonyStyle, readonly [Rgba, Rgba, Rgba, Rgba]>> = {
  woodblock: [
    [18, 16, 28, 255],
    [82, 74, 96, 255],
    [236, 224, 198, 255],
    [216, 62, 68, 255],
  ],
  inkPoster: [
    [14, 14, 20, 255],
    [68, 72, 86, 255],
    [244, 242, 234, 255],
    [255, 204, 72, 255],
  ],
  celFlash: [
    [20, 22, 46, 255],
    [76, 124, 214, 255],
    [248, 250, 255, 255],
    [255, 238, 124, 255],
  ],
  crimsonSplit: [
    [16, 10, 18, 255],
    [126, 28, 44, 255],
    [246, 238, 226, 255],
    [238, 74, 82, 255],
  ],
};

export interface HarmonyStressCase {
  readonly name: string;
  readonly metrics: HarmonyReadabilityMetrics;
  readonly tier: HarmonyTier;
  readonly preview: PixelBuffer;
}

export interface HarmonyRenderResult {
  readonly presetId: string;
  readonly anchorFrame: number;
  readonly tier: HarmonyTier;
  readonly metrics: HarmonyReadabilityMetrics;
  readonly strokeAngleDeg: number;
  readonly chosenOffsets: Readonly<Record<string, number>>;
  readonly frames: readonly PixelBuffer[];
  readonly rawAnchor: PixelBuffer;
  readonly recomposed: PixelBuffer;
  readonly specialRedrawn: PixelBuffer;
  readonly harmonyHold: PixelBuffer;
  readonly sourceOffsetVisual: PixelBuffer;
  readonly exitCrackMask?: PixelBuffer;
  readonly stressCases?: readonly HarmonyStressCase[];
}

function getStylePalette(preset: CompiledHarmonyPreset): readonly [Rgba, Rgba, Rgba, Rgba] {
  const def = STYLE_DEFAULT_PALETTES[preset.style];
  if (!preset.palette || preset.palette.length < 3) return def;
  return [
    preset.palette[0]!,
    preset.palette[1]!,
    preset.palette[2]!,
    preset.palette[3] ?? def[3],
  ];
}

function writeRgb(buf: PixelBuffer, idx: number, c: Rgba): void {
  const p4 = idx * 4;
  buf.rgba[p4] = c[0];
  buf.rgba[p4 + 1] = c[1];
  buf.rgba[p4 + 2] = c[2];
  buf.rgba[p4 + 3] = 255;
}

/** 商業ドット絵原則に基づき、ハーモニー出力のアルファを厳格に 0 または 255 へ二値化する。 */
function enforceBinaryAlpha(buf: PixelBuffer): PixelBuffer {
  for (let i = 0; i < buf.width * buf.height; i++) {
    const p4 = i * 4;
    const a = buf.rgba[p4 + 3]!;
    if (a === 0 || a === 255) continue;
    if (a >= 128) {
      buf.rgba[p4 + 3] = 255;
    } else {
      buf.clearPixel(i % buf.width, Math.floor(i / buf.width));
    }
  }
  return buf;
}

/** 部位ごとの採用時刻オフセットを色分け可視化する（青=-N、緑=0、赤=+N）。 */
export function renderSourceOffsetVisual(
  sourceOffsetMap: Int8Array,
  heroMask: Uint8Array,
  w: number,
  h: number,
): PixelBuffer {
  const out = new PixelBuffer(w, h);
  for (let i = 0; i < w * h; i++) {
    if (heroMask[i] === 0) continue;
    const off = sourceOffsetMap[i]!;
    const col: Rgba =
      off < -1
        ? [56, 118, 242, 255]
        : off === -1
          ? [88, 198, 244, 255]
          : off === 0
            ? [104, 224, 136, 255]
            : off === 1
              ? [248, 186, 68, 255]
              : [242, 76, 86, 255];
    writeRgb(out, i, col);
  }
  return out;
}

/** 指定ティアで 1 枚の決め絵フレームを完全不透明整数ピクセル描画する。 */
export function renderHarmonyFrameForTier(
  base: PixelBuffer,
  heroMask: Uint8Array,
  preset: CompiledHarmonyPreset,
  tier: HarmonyTier,
  strokeAngleDeg: number,
  hitCenter: readonly [number, number],
  holdStep = 0,
): { frame: PixelBuffer; hatchMask: PixelBuffer } {
  const w = base.width;
  const h = base.height;
  const hatchMask = new PixelBuffer(w, h);
  if (tier === "normalImpact") {
    return { frame: enforceBinaryAlpha(base.clone()), hatchMask };
  }

  const [ink, mid, paper, accent] = getStylePalette(preset);
  const rad = (strokeAngleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const [hx, hy] = hitCenter;
  const out = tier === "localHarmony" ? base.clone() : new PixelBuffer(w, h);
  const localRadius = Math.max(8, Math.round(Math.min(w, h) * 0.42));

  if (tier === "abstractImpact") {
    // 視認困難時: 斬撃方向ベクトル帯＋打撃点十字閃光のみ（情報破綻を回避）
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const dx = x - hx;
        const dy = y - hy;
        const perp = Math.abs(-dx * sinA + dy * cosA);
        const along = dx * cosA + dy * sinA;
        const dist = Math.hypot(dx, dy);
        if (perp <= 1.25 || (Math.abs(dx) <= 1 && Math.abs(dy) <= 7) || (Math.abs(dy) <= 1 && Math.abs(dx) <= 7)) {
          writeRgb(out, idx, paper);
          writeRgb(hatchMask, idx, accent);
        } else if (perp <= 3.2 && Math.abs(along) <= Math.max(w, h) * 0.45) {
          writeRgb(out, idx, accent);
          writeRgb(hatchMask, idx, accent);
        } else if (dist <= 6) {
          writeRgb(out, idx, mid);
        } else {
          writeRgb(out, idx, ink);
        }
      }
    }
    return { frame: out, hatchMask };
  }

  if (tier === "silhouette") {
    // 3 色逆光シルエット決め絵（内部混雑時）
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const dx = x - hx;
        const dy = y - hy;
        const perp = Math.round(-dx * sinA + dy * cosA);
        const isHero = heroMask[idx] === 1 || base.rgba[idx * 4 + 3]! > 0;
        if (isHero) {
          // 縁 1px はアクセントリム、内部は純黒ベタ
          const edge =
            x === 0 ||
            y === 0 ||
            x === w - 1 ||
            y === h - 1 ||
            base.rgba[(idx - 1) * 4 + 3]! === 0 ||
            base.rgba[(idx + 1) * 4 + 3]! === 0 ||
            base.rgba[(idx - w) * 4 + 3]! === 0 ||
            base.rgba[(idx + w) * 4 + 3]! === 0;
          writeRgb(out, idx, edge ? accent : ink);
        } else {
          writeRgb(out, idx, (perp & 3) === 0 ? mid : paper);
          if ((perp & 3) === 0) writeRgb(hatchMask, idx, mid);
        }
      }
    }
    return { frame: out, hatchMask };
  }

  // fullHarmony または localHarmony（統一方向ハッチング＋主役背後黒ベタ＋剣先白抜き）
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const dx = x - hx;
      const dy = y - hy;
      const dist = Math.hypot(dx, dy);
      if (tier === "localHarmony" && dist > localRadius) continue;

      const along = dx * cosA + dy * sinA;
      const perp = -dx * sinA + dy * cosA;
      const hatchBand = ((Math.round(perp) % 4) + 4) % 4;
      const p4 = idx * 4;
      const hasPix = base.rgba[p4 + 3]! > 0;

      if (hasPix) {
        // 1px 輪郭と高さ段差による版画インク縁取りで立体感を明確化
        const isEdge =
          x === 0 ||
          y === 0 ||
          x === w - 1 ||
          y === h - 1 ||
          base.rgba[(idx - 1) * 4 + 3]! === 0 ||
          base.rgba[(idx + 1) * 4 + 3]! === 0 ||
          base.rgba[(idx - w) * 4 + 3]! === 0 ||
          base.rgba[(idx + w) * 4 + 3]! === 0;
        const hCenter = base.heightMap[idx] ?? 0;
        const hRight = x + 1 < w ? (base.heightMap[idx + 1] ?? hCenter) : hCenter;
        const hDown = y + 1 < h ? (base.heightMap[idx + w] ?? hCenter) : hCenter;
        const slopeShadow = (hCenter - hRight) + (hCenter - hDown);

        const [lVal, cVal] = rgbToOklch(base.rgba[p4]!, base.rgba[p4 + 1]!, base.rgba[p4 + 2]!);
        const effL = Math.max(0, Math.min(1, lVal - Math.max(0, slopeShadow) * 0.008));
        const isHighChroma = cVal >= 0.14;
        if (isEdge || effL < 0.28) {
          writeRgb(out, idx, ink);
        } else if (effL < 0.56) {
          writeRgb(out, idx, hatchBand === 0 ? ink : mid);
          if (hatchBand === 0) writeRgb(hatchMask, idx, ink);
        } else if (isHighChroma) {
          writeRgb(out, idx, accent);
        } else {
          writeRgb(out, idx, hatchBand === 0 && slopeShadow > 4 ? mid : paper);
        }
        // ホールド中の剣先 1px 白閃光シフト
        if (!isEdge && Math.abs(perp) <= 0.8 && Math.abs(along - (2 + holdStep)) <= 1.2) {
          writeRgb(out, idx, paper);
        }
      } else {
        // 背景側: 剣先方向は白抜き、主役背後は黒ベタ塊＋統一斜線ハッチング
        if (along > 2 && Math.abs(perp) <= 5) {
          writeRgb(out, idx, paper);
        } else if (along < -2 && dist < localRadius * 1.15) {
          writeRgb(out, idx, ink);
          if (hatchBand === 0) writeRgb(hatchMask, idx, accent);
        } else if (hatchBand === 0) {
          writeRgb(out, idx, mid);
          writeRgb(hatchMask, idx, mid);
        } else if (tier === "fullHarmony") {
          writeRgb(out, idx, paper);
        }
      }

      // 非半透明ダブラシ（走査線抜け / 秩序市松二重露光）
      if (preset.dabrashi === "scanline" && (y & 1) === 1 && !hasPix) {
        writeRgb(out, idx, ink);
      } else if (preset.dabrashi === "dither" && ((x + y) & 1) === 0 && !hasPix && dist < localRadius) {
        const shX = Math.max(0, Math.min(w - 1, x - Math.round(cosA * 2)));
        const shY = Math.max(0, Math.min(h - 1, y - Math.round(sinA * 2)));
        if (base.rgba[(shY * w + shX) * 4 + 3]! > 0) {
          writeRgb(out, idx, accent);
        }
      }
    }
  }

  return { frame: enforceBinaryAlpha(out), hatchMask };
}

/**
 * グラフの指定ハーモニープリセットから enter -> hold -> exit（剥離復帰）全シーケンスを決定論生成する。
 */
export function renderGraphHarmonyPreset(
  graph: CompiledGraph,
  presetId?: string,
  opts?: { includeStressAudit?: boolean },
): HarmonyRenderResult {
  const cfg = graph.harmony;
  if (!cfg || cfg.presets.size === 0) {
    throw new Error("グラフに harmony.presets が定義されていません。");
  }
  const chosenId = presetId ?? [...cfg.presets.keys()][0]!;
  const preset = cfg.presets.get(chosenId);
  if (!preset) {
    throw new Error(`harmony.presets.${chosenId} が見つかりません。`);
  }

  const rec: RecomposeHeroResult = recomposeGraphHeroFrame(graph, preset);
  const holdSource = rec.tier === "normalImpact" ? rec.rawAnchor : rec.specialRedrawn;
  const { frame: harmonyHold, hatchMask } = renderHarmonyFrameForTier(
    holdSource,
    rec.heroMask,
    preset,
    rec.tier,
    rec.strokeAngleDeg,
    rec.hitCenter,
    0,
  );

  const frames: PixelBuffer[] = [];
  const w = rec.rawAnchor.width;
  const h = rec.rawAnchor.height;

  // 1. enterFrames: 通常アンカー画 -> ハーモニー止め絵へ離散ディザ融解
  for (let ef = 0; ef < preset.enterFrames; ef++) {
    const ratio = (ef + 1) / (preset.enterFrames + 1);
    const fBuf = rec.rawAnchor.clone();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const thresh = (((x * 3 + y * 5) & 7) + 0.5) / 8;
        if (ratio >= thresh) {
          const p4 = (y * w + x) * 4;
          fBuf.rgba[p4] = harmonyHold.rgba[p4]!;
          fBuf.rgba[p4 + 1] = harmonyHold.rgba[p4 + 1]!;
          fBuf.rgba[p4 + 2] = harmonyHold.rgba[p4 + 2]!;
          fBuf.rgba[p4 + 3] = harmonyHold.rgba[p4 + 3]!;
        }
      }
    }
    frames.push(enforceBinaryAlpha(fBuf));
  }

  // 2. holdFrames: 決め絵ホールド（剣先 1px キラめきシフト）
  for (let hf = 0; hf < Math.max(1, preset.holdFrames); hf++) {
    const { frame } = renderHarmonyFrameForTier(
      holdSource,
      rec.heroMask,
      preset,
      rec.tier,
      rec.strokeAngleDeg,
      rec.hitCenter,
      hf,
    );
    frames.push(enforceBinaryAlpha(frame));
  }

  // 3. exitFrames: exitDeconstruct 有効時は buildFracturePlan でハッチングを破片＆火花へ剥離復帰
  let exitCrackMask: PixelBuffer | undefined;
  const fracturePlan =
    preset.exitDeconstruct && rec.tier !== "normalImpact"
      ? buildFracturePlan(hatchMask, {
          pieces: 6,
          style: "crystal",
          formation: "scatter",
          spread: Math.max(4, Math.round(Math.min(w, h) * 0.25)),
          negativeSpace: "none",
          seed: preset.seed,
        })
      : undefined;

  if (fracturePlan && fracturePlan.pieceCount > 0) {
    exitCrackMask = renderFractureFrame(hatchMask, fracturePlan, {
      progress: 0,
      engraveDepth: 0.4,
      crackGlow: 0.9,
      crackColor: getStylePalette(preset)[3],
      spin: 0,
    });
  }

  for (let xf = 0; xf < preset.exitFrames; xf++) {
    const prog = (xf + 1) / (preset.exitFrames + 1);
    const fBuf = rec.rawAnchor.clone();
    // まだ復帰していない領域をハーモニー画で残し、剥離破片を重畳
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const thresh = (((x * 5 + y * 3) & 7) + 0.5) / 8;
        if (1 - prog > thresh) {
          const p4 = (y * w + x) * 4;
          fBuf.rgba[p4] = harmonyHold.rgba[p4]!;
          fBuf.rgba[p4 + 1] = harmonyHold.rgba[p4 + 1]!;
          fBuf.rgba[p4 + 2] = harmonyHold.rgba[p4 + 2]!;
          fBuf.rgba[p4 + 3] = harmonyHold.rgba[p4 + 3]!;
        }
      }
    }
    if (fracturePlan && fracturePlan.pieceCount > 0) {
      const shards = renderFractureFrame(hatchMask, fracturePlan, {
        progress: prog,
        engraveDepth: 0.3,
        crackGlow: 0.85,
        crackColor: getStylePalette(preset)[3],
        spin: 35,
      });
      for (let i = 0; i < w * h; i++) {
        const p4 = i * 4;
        if (shards.rgba[p4 + 3]! > 0 && (hashInts(preset.seed, i, xf) & 1) === 0) {
          fBuf.rgba[p4] = shards.rgba[p4]!;
          fBuf.rgba[p4 + 1] = shards.rgba[p4 + 1]!;
          fBuf.rgba[p4 + 2] = shards.rgba[p4 + 2]!;
          fBuf.rgba[p4 + 3] = 255;
        }
      }
    }
    frames.push(enforceBinaryAlpha(fBuf));
  }

  let stressCases: HarmonyStressCase[] | undefined;
  if (opts?.includeStressAudit) {
    const scenarios: Array<{ name: string; metrics: HarmonyReadabilityMetrics }> = [
      { name: "normal", metrics: { heroAreaPx: 220, preclipAreaPx: 220, heroVisibility: 0.95, criticalPartVisibility: 0.92, edgeClipRatio: 0.0, overlapRatio: 0.05, contactDriftPx: 0 } },
      { name: "localCrowd", metrics: { heroAreaPx: 180, preclipAreaPx: 220, heroVisibility: 0.82, criticalPartVisibility: 0.55, edgeClipRatio: 0.05, overlapRatio: 0.32, contactDriftPx: 1 } },
      { name: "heavyCrowd", metrics: { heroAreaPx: 140, preclipAreaPx: 220, heroVisibility: 0.62, criticalPartVisibility: 0.22, edgeClipRatio: 0.1, overlapRatio: 0.58, contactDriftPx: 1 } },
      { name: "edgeClipped", metrics: { heroAreaPx: 90, preclipAreaPx: 220, heroVisibility: 0.35, criticalPartVisibility: 0.3, edgeClipRatio: 0.48, overlapRatio: 0.2, contactDriftPx: 0 } },
      { name: "microTarget", metrics: { heroAreaPx: 8, preclipAreaPx: 220, heroVisibility: 0.1, criticalPartVisibility: 0.0, edgeClipRatio: 0.7, overlapRatio: 0.8, contactDriftPx: 0 } },
    ];
    stressCases = scenarios.map((sc) => {
      const t = selectHarmonyTierFromMetrics(sc.metrics, preset.thresholds);
      const { frame } = renderHarmonyFrameForTier(
        t === "normalImpact" ? rec.rawAnchor : rec.specialRedrawn,
        rec.heroMask,
        preset,
        t,
        rec.strokeAngleDeg,
        rec.hitCenter,
        0,
      );
      return { name: sc.name, metrics: sc.metrics, tier: t, preview: frame };
    });
  }

  return {
    presetId: preset.id,
    anchorFrame: rec.anchorFrame,
    tier: rec.tier,
    metrics: rec.metrics,
    strokeAngleDeg: rec.strokeAngleDeg,
    chosenOffsets: rec.chosenOffsets,
    frames,
    rawAnchor: rec.rawAnchor,
    recomposed: rec.recomposed,
    specialRedrawn: rec.specialRedrawn,
    harmonyHold,
    sourceOffsetVisual: renderSourceOffsetVisual(rec.sourceOffsetMap, rec.heroMask, w, h),
    ...(exitCrackMask ? { exitCrackMask } : {}),
    ...(stressCases ? { stressCases } : {}),
  };
}
