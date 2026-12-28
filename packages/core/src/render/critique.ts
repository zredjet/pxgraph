// Phase 15: AI 職人批評エンジン v3（時間軸ピクセルクロール・体積保存・1x 視認性・OKLCH 色相シフト診断）。
// 純粋 CPU・完全決定的・外部依存ゼロ。

import { oklabDeltaE, rgbToOklch, shortestAngleDelta } from "../graph/color";
import type { CompiledGraph, Issue, Rgba } from "../graph/types";
import type { PixelBuffer } from "./buffer";
import { extractEmissiveMap, extractSpecularMap } from "./channels";
import type { RenderResult } from "./engine";
import { analyzeHd2dChannels, type Hd2dChannelAudit } from "./hd2dAudit";
import { generateNormalMap } from "./normal";
import { scoreRender, type QualityScore } from "./score";

export type CritiqueSeverity = "info" | "warn" | "issue";
export type CritiqueCategory = "temporal" | "volume" | "legibility" | "palette" | "cleanliness" | "hd2d";

export interface PixelCrawlHit {
  frame: number;
  x: number;
  y: number;
  kind: "pop_in" | "pop_out" | "color_flicker";
  deltaE: number;
}

export interface FrameMotionSample {
  frame: number;
  opaque: number;
  cx: number;
  cy: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  footY: number;
  stepDist: number;
}

export interface RampHarmonyReport {
  name: string;
  count: number;
  lightness: number[];
  chroma: number[];
  hue: number[];
  minStepDeltaE: number;
  avgStepDeltaE: number;
  monotonicL: boolean;
  hueShiftDeg: number;
  status: "good" | "flat" | "muddy" | "non_monotonic";
  note: string;
}

export interface CritiqueFinding {
  severity: CritiqueSeverity;
  category: CritiqueCategory;
  code: string;
  message: string;
  hint: string;
  frame?: number;
  pos?: readonly [number, number];
}

export interface CraftCritiqueReport {
  craftScore: number;
  grade: "S" | "A" | "B" | "C" | "D";
  baseScore: QualityScore;
  temporal: {
    analyzedFrames: number;
    crawlHits: PixelCrawlHit[];
    crawlCount: number;
    crawlRate: number;
    score: number;
  };
  volume: {
    meanOpaque: number;
    minOpaque: number;
    maxOpaque: number;
    maxDeltaPercent: number;
    motionSmoothness: number;
    footJitterPx: number;
    samples: FrameMotionSample[];
    score: number;
  };
  legibility: {
    silhouetteCompactness: number;
    edgeContrastRatio: number;
    microDetailRiskPx: number;
    score: number;
  };
  paletteHarmony: {
    ramps: RampHarmonyReport[];
    oklchSpreadScore: number;
    hueShiftCoverage: number;
    score: number;
  };
  /** Phase 40: HD-2D 4ch（Albedo / Normal / Emissive / Specular）監査結果（4ch 出力または自発光マップあり時）。 */
  hd2d?: Hd2dChannelAudit;
  findings: CritiqueFinding[];
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function pixelAt(buf: PixelBuffer, x: number, y: number): Rgba {
  const p = (y * buf.width + x) * 4;
  return [buf.rgba[p]!, buf.rgba[p + 1]!, buf.rgba[p + 2]!, buf.rgba[p + 3]!];
}

function relLum(c: Rgba): number {
  return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
}

/** 時間軸ピクセルクロール / 孤立 1 フレームちらつき検出。 */
function analyzeTemporalCrawl(
  frames: readonly PixelBuffer[],
  loop: boolean,
): {
  analyzedFrames: number;
  crawlHits: PixelCrawlHit[];
  crawlCount: number;
  crawlRate: number;
  score: number;
} {
  const n = frames.length;
  if (n < 3) {
    return {
      analyzedFrames: n,
      crawlHits: [],
      crawlCount: 0,
      crawlRate: 0,
      score: 100,
    };
  }

  const w = frames[0]!.width;
  const h = frames[0]!.height;
  const allHits: PixelCrawlHit[] = [];
  let totalOpaquePixels = 0;

  const startF = loop ? 0 : 1;
  const endF = loop ? n - 1 : n - 2;

  for (let f = startF; f <= endF; f++) {
    const prev = frames[(f - 1 + n) % n]!;
    const curr = frames[f]!;
    const next = frames[(f + 1) % n]!;

    // まずフレーム f で prev ≈ next だが curr だけ飛び出している候補マップを作る
    const candKind = new Uint8Array(w * h); // 0=none, 1=pop_in, 2=pop_out, 3=color_flicker
    const candDe = new Float32Array(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const cP = pixelAt(prev, x, y);
        const cC = pixelAt(curr, x, y);
        const cN = pixelAt(next, x, y);
        const aP = cP[3] > 0;
        const aC = cC[3] > 0;
        const aN = cN[3] > 0;
        if (aC) totalOpaquePixels++;

        if (!aP && !aN && aC) {
          candKind[idx] = 1;
          candDe[idx] = 1;
        } else if (aP && aN && !aC) {
          const dePN = oklabDeltaE(cP, cN);
          if (dePN <= 0.06) {
            candKind[idx] = 2;
            candDe[idx] = 1;
          }
        } else if (aP && aN && aC) {
          const dePN = oklabDeltaE(cP, cN);
          if (dePN <= 0.045) {
            const deCP = oklabDeltaE(cC, cP);
            const deCN = oklabDeltaE(cC, cN);
            const minJump = Math.min(deCP, deCN);
            if (minJump >= 0.14) {
              candKind[idx] = 3;
              candDe[idx] = minJump;
            }
          }
        }
      }
    }

    // 8 近傍で同様にちらついている画素が <= 1 個（長さ3以上の輪郭線移動を除外）かつ
    // prev/next 双方の 1px 近傍から単純並進で説明できない画素だけを真の孤立ピクセルクロールとして検出する
    const matchesRigidShift = (buf: PixelBuffer, x: number, y: number, target: Rgba): boolean => {
      const targetOpaque = target[3] > 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const nc = pixelAt(buf, nx, ny);
          if (targetOpaque) {
            if (nc[3] > 0 && oklabDeltaE(nc, target) <= 0.08) return true;
          } else if (nc[3] === 0) {
            return true;
          }
        }
      }
      return false;
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const k = candKind[idx]!;
        if (k === 0) continue;

        let sameNeighbors = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            if (candKind[ny * w + nx]! > 0) sameNeighbors++;
          }
        }
        if (sameNeighbors > 1) continue;

        const cC = pixelAt(curr, x, y);
        let opaqueCurr4 = 0;
        let sameColorCurr4 = 0;
        const dirs4: readonly [number, number][] = [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ];
        for (const [dx, dy] of dirs4) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const nc = pixelAt(curr, nx, ny);
          if (nc[3] > 0) {
            opaqueCurr4++;
            if (cC[3] > 0 && oklabDeltaE(nc, cC) <= 0.06) sameColorCurr4++;
          }
        }

        // 回転・並進による自然な輪郭移動を除外し、真の孤立ポップイン / 孤立ピンホール / 孤立1px色ちらつきだけ捕捉する
        if (k === 1) {
          // pop_in: 孤立した突起（周囲4近傍の不透明が <= 1）のみクロールとみなす
          if (opaqueCurr4 >= 2) continue;
        } else if (k === 2) {
          // pop_out: 不透明内部に突然 1F だけ空く孤立ピンホール（周囲4近傍の不透明 >= 3）のみ捕捉
          if (opaqueCurr4 < 3) continue;
        } else if (k === 3) {
          // color_flicker: 周囲と同色塊の一部、または前後フレーム 1px 近傍から並進説明できる色変化を除外
          if (sameColorCurr4 >= 2) continue;
          if (matchesRigidShift(prev, x, y, cC) || matchesRigidShift(next, x, y, cC)) continue;
        }

        allHits.push({
          frame: f,
          x,
          y,
          kind: k === 1 ? "pop_in" : k === 2 ? "pop_out" : "color_flicker",
          deltaE: round3(candDe[idx]!),
        });
      }
    }
  }

  const crawlCount = allHits.length;
  const crawlRate = totalOpaquePixels > 0 ? round3(crawlCount / totalOpaquePixels) : 0;
  // わずかな 1px 表現（1〜2px）には寛容にしつつ、明確なちらつき増加を比例減点
  let score = 100;
  if (crawlCount > 0) {
    const perFrame = crawlCount / Math.max(1, endF - startF + 1);
    const penalty = Math.min(55, Math.round(perFrame * 5 + crawlRate * 600));
    score = Math.max(0, 100 - penalty);
  }

  return {
    analyzedFrames: n,
    crawlHits: allHits.slice(0, 64),
    crawlCount,
    crawlRate,
    score,
  };
}

/** 体積保存・重心モーションアーク・接地安定性解析。 */
function analyzeVolumeAndArc(
  frames: readonly PixelBuffer[],
  loop: boolean,
  isTile: boolean,
): {
  meanOpaque: number;
  minOpaque: number;
  maxOpaque: number;
  maxDeltaPercent: number;
  motionSmoothness: number;
  footJitterPx: number;
  samples: FrameMotionSample[];
  score: number;
} {
  const samples: FrameMotionSample[] = [];
  const w = frames[0]?.width ?? 1;
  const h = frames[0]?.height ?? 1;
  const diag = Math.max(1, Math.hypot(w, h));

  for (let f = 0; f < frames.length; f++) {
    const buf = frames[f]!;
    let opaque = 0;
    let sumX = 0;
    let sumY = 0;
    let minX = buf.width;
    let minY = buf.height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < buf.height; y++) {
      for (let x = 0; x < buf.width; x++) {
        const a = buf.rgba[(y * buf.width + x) * 4 + 3]!;
        if (a === 0) continue;
        opaque++;
        sumX += x + 0.5;
        sumY += y + 0.5;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }

    const cx = opaque > 0 ? round1(sumX / opaque) : round1(buf.width * 0.5);
    const cy = opaque > 0 ? round1(sumY / opaque) : round1(buf.height * 0.5);
    const prev = f > 0 ? samples[f - 1]! : null;
    const stepDist = prev ? round3(Math.hypot(cx - prev.cx, cy - prev.cy)) : 0;

    samples.push({
      frame: f,
      opaque,
      cx,
      cy,
      minX: opaque > 0 ? minX : 0,
      minY: opaque > 0 ? minY : 0,
      maxX: opaque > 0 ? maxX : 0,
      maxY: opaque > 0 ? maxY : 0,
      footY: opaque > 0 ? maxY : 0,
      stepDist,
    });
  }

  if (samples.length === 0) {
    return {
      meanOpaque: 0,
      minOpaque: 0,
      maxOpaque: 0,
      maxDeltaPercent: 0,
      motionSmoothness: 100,
      footJitterPx: 0,
      samples,
      score: 100,
    };
  }

  const opaques = samples.map((s) => s.opaque);
  const meanOpaque = round1(opaques.reduce((a, b) => a + b, 0) / opaques.length);
  const minOpaque = Math.min(...opaques);
  const maxOpaque = Math.max(...opaques);
  const maxDeltaPercent = meanOpaque > 0 ? round1(((maxOpaque - minOpaque) / meanOpaque) * 100) : 0;

  const nonEmpty = samples.filter((s) => s.opaque > 0);
  const footYs = nonEmpty.map((s) => s.footY);
  const footJitterPx = footYs.length >= 2 ? Math.max(...footYs) - Math.min(...footYs) : 0;

  if (samples.length < 2 || isTile) {
    return {
      meanOpaque,
      minOpaque,
      maxOpaque,
      maxDeltaPercent,
      motionSmoothness: 100,
      footJitterPx,
      samples,
      score: 100,
    };
  }

  // 加速度ジャーク（2 階差分）でモーションアークの滑らかさを評価
  let accelSum = 0;
  let accelCount = 0;
  const n = samples.length;
  const start = loop ? 0 : 1;
  const end = loop ? n - 1 : n - 2;
  for (let f = start; f <= end; f++) {
    if (n < 3) break;
    const p = samples[(f - 1 + n) % n]!;
    const c = samples[f]!;
    const nx = samples[(f + 1) % n]!;
    const ax = nx.cx - 2 * c.cx + p.cx;
    const ay = nx.cy - 2 * c.cy + p.cy;
    accelSum += Math.hypot(ax, ay) / diag;
    accelCount++;
  }
  const avgNormAccel = accelCount > 0 ? accelSum / accelCount : 0;
  const motionSmoothness = Math.max(0, Math.min(100, Math.round(100 - avgNormAccel * 240)));

  // 爆発・消滅エフェクトなど単調増加/単調減少は許容し、往復的に大きく体積が暴れるケースを減点
  let signChanges = 0;
  let prevDiff = 0;
  for (let i = 1; i < opaques.length; i++) {
    const d = opaques[i]! - opaques[i - 1]!;
    if (Math.abs(d) > Math.max(3, meanOpaque * 0.08)) {
      if (prevDiff !== 0 && Math.sign(d) !== Math.sign(prevDiff)) signChanges++;
      prevDiff = d;
    }
  }

  let score = 100;
  if (maxDeltaPercent > 40 && signChanges >= 2) {
    score -= Math.min(30, Math.round((maxDeltaPercent - 35) * 0.6));
  }
  if (motionSmoothness < 60) {
    score -= Math.min(25, Math.round((60 - motionSmoothness) * 0.6));
  }
  score = Math.max(0, score);

  return {
    meanOpaque,
    minOpaque,
    maxOpaque,
    maxDeltaPercent,
    motionSmoothness,
    footJitterPx,
    samples,
    score,
  };
}

/** 1x 実寸視認性・シルエット分離・極小ノイズ解析。 */
function analyzeLegibility(
  frames: readonly PixelBuffer[],
  isTile: boolean,
): {
  silhouetteCompactness: number;
  edgeContrastRatio: number;
  microDetailRiskPx: number;
  score: number;
} {
  if (frames.length === 0) {
    return { silhouetteCompactness: 0, edgeContrastRatio: 0, microDetailRiskPx: 0, score: 0 };
  }

  let compSum = 0;
  let edgeContrastSum = 0;
  let microRiskSum = 0;
  let validFrames = 0;

  for (const buf of frames) {
    const w = buf.width;
    const h = buf.height;
    let opaque = 0;
    let perimeter = 0;
    let edgePairs = 0;
    let edgeLumDeltaSum = 0;
    let microRisk = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const c = pixelAt(buf, x, y);
        if (c[3] === 0) continue;
        opaque++;
        const lum = relLum(c);

        const dirs: readonly [number, number][] = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ];
        let touchesTrans = false;
        let sameColor4 = 0;
        let opaqueNeighbors = 0;
        let neighLumSum = 0;

        for (const [dx, dy] of dirs) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) {
            touchesTrans = true;
            continue;
          }
          const nc = pixelAt(buf, nx, ny);
          if (nc[3] === 0) {
            touchesTrans = true;
          } else {
            opaqueNeighbors++;
            const nLum = relLum(nc);
            neighLumSum += nLum;
            if (nc[0] === c[0] && nc[1] === c[1] && nc[2] === c[2]) {
              sameColor4++;
            }
          }
        }

        if (touchesTrans) {
          perimeter++;
          if (opaqueNeighbors > 0) {
            edgeLumDeltaSum += Math.abs(lum - neighLumSum / opaqueNeighbors);
            edgePairs++;
          }
        } else if (opaqueNeighbors === 4 && sameColor4 === 0) {
          // 周囲4近傍と違う色の孤立内部1pxで、しかも輝度差が小さいと 1x で潰れてノイズ化する
          const avgNLum = neighLumSum / 4;
          if (Math.abs(lum - avgNLum) < 0.065) {
            microRisk++;
          }
        }
      }
    }

    if (opaque === 0) continue;
    validFrames++;
    // 等周比の正規化（円〜正方形で約 0.6〜1.0、細切れノイズで低下）
    const compactness = Math.min(1, (4 * Math.PI * opaque) / Math.max(1, perimeter * perimeter));
    compSum += compactness;
    edgeContrastSum += edgePairs > 0 ? edgeLumDeltaSum / edgePairs : 0;
    microRiskSum += microRisk;
  }

  if (validFrames === 0) {
    return { silhouetteCompactness: 0, edgeContrastRatio: 0, microDetailRiskPx: 0, score: 0 };
  }

  const silhouetteCompactness = round3(compSum / validFrames);
  const edgeContrastRatio = round3(edgeContrastSum / validFrames);
  const microDetailRiskPx = Math.round(microRiskSum / validFrames);

  let score = 100;
  if (!isTile && edgeContrastRatio < 0.06) {
    score -= 10;
  }
  if (!isTile && silhouetteCompactness < 0.14) {
    score -= 10;
  }
  if (microDetailRiskPx > 6) {
    score -= Math.min(20, Math.round((microDetailRiskPx - 6) * 1.5));
  }
  score = Math.max(0, score);

  return {
    silhouetteCompactness,
    edgeContrastRatio,
    microDetailRiskPx,
    score,
  };
}

/** OKLCH ランプ単調性・ΔE 間隔・色相シフト調和解析（実際に描画色で使われたランプを優先評価）。 */
function analyzePaletteHarmony(
  graph: CompiledGraph,
  frames: readonly PixelBuffer[],
): {
  ramps: RampHarmonyReport[];
  oklchSpreadScore: number;
  hueShiftCoverage: number;
  score: number;
} {
  // 描画フレームに実在する RGBA 色の画素数を集計し、実際に多く塗られたランプを上位に並べる
  const renderedColorCounts = new Map<string, number>();
  for (const buf of frames) {
    for (let i = 0; i < buf.rgba.length; i += 4) {
      if (buf.rgba[i + 3]! > 0) {
        const k = `${buf.rgba[i]},${buf.rgba[i + 1]},${buf.rgba[i + 2]}`;
        renderedColorCounts.set(k, (renderedColorCounts.get(k) ?? 0) + 1);
      }
    }
  }

  const allNamed = [...graph.palette.ramps.entries()].filter(
    ([name, r]) => !name.startsWith("__") && r.colors.filter((c) => c[3] > 0).length >= 2,
  );
  const scoredRamps = allNamed
    .map(([name, r]) => {
      let matchedTones = 0;
      let matchedPx = 0;
      for (const c of r.colors) {
        if (c[3] === 0) continue;
        const cnt = renderedColorCounts.get(`${c[0]},${c[1]},${c[2]}`) ?? 0;
        if (cnt > 0) {
          matchedTones++;
          matchedPx += cnt;
        }
      }
      return { name, r, matchedTones, matchedPx };
    })
    .filter((e) => e.matchedTones >= 2 || e.matchedPx >= 12)
    .sort((a, b) => b.matchedTones - a.matchedTones || b.matchedPx - a.matchedPx);

  const targetRamps: Array<[string, (typeof allNamed)[number][1]]> =
    scoredRamps.length > 0 ? scoredRamps.map((e) => [e.name, e.r]) : allNamed;

  const reports: RampHarmonyReport[] = [];
  let chromaticRamps = 0;
  let shiftedChromaticRamps = 0;
  let spreadSum = 0;

  for (const [name, ramp] of targetRamps) {
    const cols = ramp.colors.filter((c) => c[3] > 0);

    const lArr: number[] = [];
    const cArr: number[] = [];
    const hArr: number[] = [];
    for (const c of cols) {
      const [L, C, H] = rgbToOklch(c[0], c[1], c[2]);
      lArr.push(round3(L));
      cArr.push(round3(C));
      hArr.push(round1(H));
    }

    let minDe = Infinity;
    let deSum = 0;
    let monotonicL = true;
    for (let i = 0; i < cols.length - 1; i++) {
      const de = oklabDeltaE(cols[i]!, cols[i + 1]!);
      if (de < minDe) minDe = de;
      deSum += de;
      if (lArr[i + 1]! < lArr[i]! - 0.02) {
        monotonicL = false;
      }
    }
    const avgDe = deSum / (cols.length - 1);
    const avgC = cArr.reduce((a, b) => a + b, 0) / cArr.length;
    const hueShiftDeg = round1(shortestAngleDelta(hArr[0]!, hArr[hArr.length - 1]!));

    const isChromatic = avgC >= 0.035 && cols.length >= 3;
    if (isChromatic) {
      chromaticRamps++;
      if (Math.abs(hueShiftDeg) >= 2.5) shiftedChromaticRamps++;
    }

    // 肌/黄系ハイライト（H 55..110）でシャドウが緑濁り（H 120..160）へ寄っていないか検査
    const hiH = hArr[hArr.length - 1]!;
    const loH = hArr[0]!;
    const muddyYellowShadow =
      isChromatic && hiH >= 55 && hiH <= 112 && loH >= 122 && loH <= 165 && cArr[0]! >= 0.04;

    let status: RampHarmonyReport["status"] = "good";
    let note = "明度間隔・色相シフト良好";
    if (!monotonicL) {
      status = "non_monotonic";
      note = "明度 L の昇順が逆転している段あり";
    } else if (minDe < 0.05) {
      status = "flat";
      note = `隣接トーン差 ΔE=${round3(minDe)} が近く見分けにくい`;
    } else if (muddyYellowShadow) {
      status = "muddy";
      note = `黄/肌系シャドウが緑寄り（H=${loH}°）に濁る傾向`;
    } else if (isChromatic && Math.abs(hueShiftDeg) < 2.5) {
      note = "色相シフト小さめ（oklchRamp で暖寒シフト可）";
    }

    // ランプ個別の OKLCH 間隔スコア（理想 minDe >= 0.08）
    let rSpread = Math.min(100, Math.round((minDe / 0.08) * 100));
    if (!monotonicL) rSpread = Math.max(0, rSpread - 30);
    if (muddyYellowShadow) rSpread = Math.max(0, rSpread - 20);
    spreadSum += rSpread;

    reports.push({
      name,
      count: cols.length,
      lightness: lArr,
      chroma: cArr,
      hue: hArr,
      minStepDeltaE: round3(minDe),
      avgStepDeltaE: round3(avgDe),
      monotonicL,
      hueShiftDeg,
      status,
      note,
    });
  }

  if (reports.length === 0) {
    return {
      ramps: [],
      oklchSpreadScore: 100,
      hueShiftCoverage: 1,
      score: 100,
    };
  }

  const oklchSpreadScore = Math.round(spreadSum / reports.length);
  const hueShiftCoverage = chromaticRamps > 0 ? round3(shiftedChromaticRamps / chromaticRamps) : 1;

  let score = oklchSpreadScore;
  const badCount = reports.filter((r) => r.status === "non_monotonic" || r.status === "muddy").length;
  if (badCount > 0) score = Math.max(0, score - badCount * 8);
  score = Math.max(0, Math.min(100, score));

  return {
    ramps: reports,
    oklchSpreadScore,
    hueShiftCoverage,
    score,
  };
}

/**
 * レンダリング済みグラフを職人視点（時間軸・体積・1x 視認性・OKLCH 色相シフト）で総合批評する。
 */
export function critiqueRender(
  graph: CompiledGraph,
  result: RenderResult,
  compileIssues: readonly Issue[] = [],
): CraftCritiqueReport {
  const baseScore = scoreRender(graph, result, compileIssues);
  const temporal = analyzeTemporalCrawl(result.frames, graph.canvas.loop);
  const volume = analyzeVolumeAndArc(result.frames, graph.canvas.loop, graph.canvas.tile);
  const legibility = analyzeLegibility(result.frames, graph.canvas.tile);
  const paletteHarmony = analyzePaletteHarmony(graph, result.frames);

  const findings: CritiqueFinding[] = [];

  // 1. Temporal findings
  if (temporal.crawlCount > 0) {
    const first = temporal.crawlHits[0]!;
    const severity: CritiqueSeverity = temporal.crawlCount >= 4 || temporal.crawlRate >= 0.015 ? "issue" : "warn";
    findings.push({
      severity,
      category: "temporal",
      code: "C_PIXEL_CRAWL",
      message: `時間軸ピクセルクロール／1フレーム孤立ちらつきを ${temporal.crawlCount} か所検出しました（先頭: F${first.frame} (${first.x}, ${first.y})）。`,
      hint: "サブピクセル端数や回転時の境界 1px が跳ねています。座標を整数丸めするか pixel.cleanup / パーツ固定を検討する。",
      frame: first.frame,
      pos: [first.x, first.y],
    });
  }

  // 2. Volume & motion arc findings
  if (!graph.canvas.tile && result.frames.length >= 2) {
    if (volume.score < 85 && volume.maxDeltaPercent > 35) {
      findings.push({
        severity: "warn",
        category: "volume",
        code: "C_VOLUME_SWING",
        message: `フレーム間の面積変動が大きめです（最小 ${volume.minOpaque}px 〜 最大 ${volume.maxOpaque}px、変動幅 ${volume.maxDeltaPercent}%）。`,
        hint: "キャラクタや小物の伸縮（squash & stretch）では横幅と縦幅を反比例させると体積感が保たれます。",
      });
    }
    if (volume.motionSmoothness < 60) {
      findings.push({
        severity: "warn",
        category: "volume",
        code: "C_MOTION_JITTER",
        message: `重心（COM）の移動アークに急変があります（滑らかさ ${volume.motionSmoothness}/100）。`,
        hint: "sin(t * TAU) や easeInOut を用いてフレーム間の重心移動を連続な弧にする。",
      });
    }
  }

  // 3. 1x Legibility findings
  if (!graph.canvas.tile && result.frames.length > 0 && volume.meanOpaque > 0) {
    if (legibility.edgeContrastRatio < 0.06) {
      findings.push({
        severity: "warn",
        category: "legibility",
        code: "C_EDGE_LEGIBILITY",
        message: `1x 実寸での輪郭コントラストが弱めです（境界輝度差 ${Math.round(legibility.edgeContrastRatio * 100)}%）。`,
        hint: "pixel.outline（@ink または selective: true）でシルエット境界を明瞭にする。",
      });
    }
    if (legibility.microDetailRiskPx > 6) {
      findings.push({
        severity: "info",
        category: "legibility",
        code: "C_MICRO_NOISE",
        message: `1x 実寸で埋もれやすい低コントラスト孤立内部ドットが平均 ${legibility.microDetailRiskPx} px あります。`,
        hint: "色面の塊（クラスタ）を 2x2 以上でまとめると 1x 表示でも読みやすくなります。",
      });
    }
  }

  // 4. OKLCH Palette harmony findings
  for (const r of paletteHarmony.ramps) {
    if (r.status === "non_monotonic") {
      findings.push({
        severity: "issue",
        category: "palette",
        code: "C_RAMP_ORDER",
        message: `ランプ "@${r.name}" の OKLCH 明度（L）が暗→明の昇順になっていません。`,
        hint: "palette の色配列を暗い色→明るい順に並べるか oklchRamp($base, 4) を使う。",
      });
    } else if (r.status === "muddy") {
      findings.push({
        severity: "warn",
        category: "palette",
        code: "C_RAMP_MUDDY",
        message: `ランプ "@${r.name}" の影側が緑寄り（H=${r.hue[0]}°）に濁っています。`,
        hint: `oklchRamp($base, ${r.count}) を使うと黄・肌系の影が自然な暖赤方向へシフトして濁りを防げます。`,
      });
    } else if (r.status === "flat") {
      findings.push({
        severity: "warn",
        category: "palette",
        code: "C_RAMP_FLAT",
        message: `ランプ "@${r.name}" の隣接色差が狭めです（最小 OKLab ΔE=${r.minStepDeltaE}）。`,
        hint: "明度ステップを広げるか段数を 3〜4 段に絞るとドット絵のメリハリが向上する。",
      });
    } else if (r.count >= 3 && Math.abs(r.hueShiftDeg) < 2.5 && r.chroma.some((c) => c >= 0.04)) {
      findings.push({
        severity: "info",
        category: "palette",
        code: "C_RAMP_HUESHIFT_TIP",
        message: `ランプ "@${r.name}" はほぼ同色相の明度変化です（ΔH=${r.hueShiftDeg}°）。`,
        hint: `oklchRamp($base, ${r.count}) に置き換えると、影は寒色／ハイライトは暖色へ自動シフトしリッチな階調になります。`,
      });
    }
  }

  // 5. Base cleanliness carry-over（孤立ドット・二重線）
  const totalOrphans = result.diagnostics.frames.reduce((s, f) => s + f.orphans.length, 0);
  if (totalOrphans > 0) {
    const firstFrame = result.diagnostics.frames.find((f) => f.orphans.length > 0)!;
    const p = firstFrame.orphans[0]!;
    findings.push({
      severity: "warn",
      category: "cleanliness",
      code: "C_ORPHAN_PIXEL",
      message: `孤立 1px ドットが合計 ${totalOrphans} 個あります（例: F${firstFrame.frame} (${p[0]}, ${p[1]})）。`,
      hint: "pixel.cleanup または pxgraph fix --write で整理する。",
      frame: firstFrame.frame,
      pos: p,
    });
  }

  // 6. Phase 40: HD-2D 4ch 品質監査（全フレーム走査・最悪フレーム採用・lintIgnore 連動）
  const ignoreSet = graph.lintIgnore && graph.lintIgnore.length > 0 ? new Set(graph.lintIgnore) : undefined;
  let hd2d: Hd2dChannelAudit | undefined;
  const has4chFrames = Boolean(
    (result.normalFrames && result.normalFrames.length > 0) ||
    (result.emissiveFrames && result.emissiveFrames.length > 0) ||
    (result.specularFrames && result.specularFrames.length > 0),
  );
  const hasAnyEmissiveMap = result.frames.some((f) => Boolean(f.emissiveMap && f.emissiveMap.some((v) => v > 0)));
  if (result.frames.length > 0 && (has4chFrames || hasAnyEmissiveMap)) {
    const flatNormalThreshold = 0.02;
    let worstAudit: Hd2dChannelAudit | undefined;
    let worstFrame = 0;
    let floodFrame: number | undefined;
    let leakFrame: number | undefined;
    let flatFrame: number | undefined;
    for (let fi = 0; fi < result.frames.length; fi++) {
      const fr = result.frames[fi]!;
      const normalBuf = result.normalFrames?.[fi] ?? generateNormalMap(fr, { tile: graph.canvas.tile });
      const emissiveBuf = result.emissiveFrames?.[fi] ?? extractEmissiveMap(fr);
      const specularBuf = result.specularFrames?.[fi] ?? extractSpecularMap(fr);
      const a = analyzeHd2dChannels(fr, normalBuf, emissiveBuf, specularBuf, {
        flatNormalThreshold,
        ...(ignoreSet ? { lintIgnore: ignoreSet } : {}),
      });
      if (floodFrame === undefined && a.warnings.some((w) => w.code === "W_HD2D_EMISSIVE_FLOOD")) {
        floodFrame = fi;
      }
      if (leakFrame === undefined && a.warnings.some((w) => w.code === "W_HD2D_EMISSIVE_LEAK")) {
        leakFrame = fi;
      }
      if (flatFrame === undefined && result.normalFrames?.[fi] && a.surfacePixels >= 64 && a.normalVarianceRatio < flatNormalThreshold) {
        flatFrame = fi;
      }
      if (
        !worstAudit ||
        a.warnings.length > worstAudit.warnings.length ||
        (a.warnings.length === worstAudit.warnings.length &&
          (a.emissiveAlphaLeakPixels > worstAudit.emissiveAlphaLeakPixels ||
            a.emissiveRatio > worstAudit.emissiveRatio))
      ) {
        worstAudit = a;
        worstFrame = fi;
      }
    }
    if (worstAudit) {
      hd2d = worstAudit;
      for (const w of hd2d.warnings) {
        const frameNum = w.code === "W_HD2D_EMISSIVE_FLOOD" ? (floodFrame ?? worstFrame) : (leakFrame ?? worstFrame);
        findings.push({
          severity: "warn",
          category: "hd2d",
          code: w.code,
          message: result.frames.length > 1 ? `[F${frameNum}] ${w.message}` : w.message,
          hint: w.hint ?? "HD-2D マテリアル／Emissive 指定を見直してください。",
          ...(result.frames.length > 1 ? { frame: frameNum } : {}),
        });
      }
      if (flatFrame !== undefined) {
        const flatTarget = result.frames[flatFrame]!;
        const flatNorm = result.normalFrames?.[flatFrame] ?? generateNormalMap(flatTarget, { tile: graph.canvas.tile });
        const flatAudit = analyzeHd2dChannels(
          flatTarget,
          flatNorm,
          result.emissiveFrames?.[flatFrame] ?? extractEmissiveMap(flatTarget),
          result.specularFrames?.[flatFrame] ?? extractSpecularMap(flatTarget),
          { flatNormalThreshold, ...(ignoreSet ? { lintIgnore: ignoreSet } : {}) },
        );
        findings.push({
          severity: "info",
          category: "hd2d",
          code: "C_HD2D_FLAT_NORMAL",
          message: `Normal マップがほぼフラットです（凹凸変化率 ${Math.round(flatAudit.normalVarianceRatio * 100)}%、${flatAudit.variedNormalPixels}/${flatAudit.surfacePixels}px）。`,
          hint: "凹凸を強く見せたい場合はランプ階調や pixel.bevel / normalStrength を調整してください。",
          ...(result.frames.length > 1 ? { frame: flatFrame } : {}),
        });
      }
    }
  }

  // Phase 39: グラフ単位の lintIgnore を批評所見にも適用する
  const filteredFindings = ignoreSet ? findings.filter((f) => !ignoreSet.has(f.code)) : findings;

  // 総合職人気質スコア（0..100）
  const motionCombined = result.frames.length >= 2 ? temporal.score * 0.6 + volume.score * 0.4 : 100;
  const rawCraft =
    baseScore.total * 0.58 +
    motionCombined * 0.16 +
    legibility.score * 0.13 +
    paletteHarmony.score * 0.13;
  const craftScore = Math.max(0, Math.min(100, Math.round(rawCraft)));
  const grade: CraftCritiqueReport["grade"] =
    craftScore >= 92 ? "S" : craftScore >= 82 ? "A" : craftScore >= 70 ? "B" : craftScore >= 55 ? "C" : "D";

  return {
    craftScore,
    grade,
    baseScore,
    temporal,
    volume,
    legibility,
    paletteHarmony,
    ...(hd2d ? { hd2d } : {}),
    findings: filteredFindings,
  };
}
