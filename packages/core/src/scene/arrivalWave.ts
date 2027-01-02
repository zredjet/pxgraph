// E3 (#6 × #7 合成): 地形流れ距離から到達時刻を逆算する「到達時刻ウェーブ（Arrival Waves）」。
// 符号付き流れ距離・空/発光保護・ワールド固定ディザ・全ウェーブ等高線監査を提供する。

import { mixColor } from "../graph/color";
import { posMod } from "../graph/hash";
import type { Rgba } from "../graph/types";
import { PixelBuffer } from "../render/buffer";
import { pointToPolylineDistance } from "./macroBrush";
import type {
  ArrivalWaveEntitySchedule,
  CompiledArrivalWave,
  CompiledMacroBrush,
  CompiledMacroGuide,
} from "./macro-types";

const ISOCHRONE_PALETTE: readonly Rgba[] = [
  [54, 72, 168, 255],
  [56, 138, 204, 255],
  [66, 194, 164, 255],
  [164, 214, 96, 255],
  [244, 186, 72, 255],
  [242, 92, 74, 255],
];

/**
 * 点 (wx, wy) から目標 target までの符号付き残り流れ距離 (px) を算出する。
 * 上流（target 手前）が正、target 位置が 0、下流（target 通過後）が負になる。
 */
export function computeWaveRemainingDistance(
  wx: number,
  wy: number,
  wave: CompiledArrivalWave,
  guide: CompiledMacroGuide | undefined,
): number {
  if (guide && guide.points.length >= 2) {
    const pPt = pointToPolylineDistance(wx, wy, guide.points);
    const tPt = pointToPolylineDistance(wave.target[0], wave.target[1], guide.points);
    let dirSign = 1;
    if (wave.origin) {
      const oPt = pointToPolylineDistance(wave.origin[0], wave.origin[1], guide.points);
      if (oPt.along > tPt.along) dirSign = -1;
    }
    return (tPt.along - pPt.along) * dirSign;
  }
  if (wave.origin) {
    const vx = wave.target[0] - wave.origin[0];
    const vy = wave.target[1] - wave.origin[1];
    const len = Math.hypot(vx, vy);
    if (len > 0.001) {
      const proj = ((wx - wave.origin[0]) * vx + (wy - wave.origin[1]) * vy) / len;
      return len - proj;
    }
  }
  return Math.hypot(wave.target[0] - wx, wave.target[1] - wy);
}

/**
 * t=0 の固定エンティティ位置から、各ウェーブのエンティティ開始フレームを事前確定する。
 * 複数ウェーブが同一エンティティを対象にする場合は宣言順の早いウェーブを優先する。
 */
export function buildArrivalWaveSchedules(
  waves: readonly CompiledArrivalWave[],
  macroBrush: CompiledMacroBrush | undefined,
  entityBasePos: ReadonlyMap<string, readonly [number, number]>,
): {
  schedules: ArrivalWaveEntitySchedule[];
  byEntity: Map<string, { wave: CompiledArrivalWave; startFrame: number; distancePx: number }>;
} {
  const guidesById = new Map<string, CompiledMacroGuide>();
  for (const g of macroBrush?.guides ?? []) guidesById.set(g.id, g);

  const schedules: ArrivalWaveEntitySchedule[] = [];
  const byEntity = new Map<string, { wave: CompiledArrivalWave; startFrame: number; distancePx: number }>();

  for (const wave of waves) {
    const guide = wave.guideId ? guidesById.get(wave.guideId) : undefined;
    for (const eid of wave.entityIds) {
      if (byEntity.has(eid)) continue;
      const pos = entityBasePos.get(eid);
      if (!pos) continue;
      const dist = computeWaveRemainingDistance(pos[0], pos[1], wave, guide);
      // ambient ウェーブは目標手前 stopBeforeTargetPx 以内（および目標通過後）へ波及させない
      if (wave.kind === "ambient" && dist < wave.stopBeforeTargetPx) continue;
      const startFrame = wave.arriveFrame - Math.round(dist / wave.speedPxPerFrame);
      byEntity.set(eid, { wave, startFrame, distancePx: Math.round(dist * 10) / 10 });
      schedules.push({
        waveId: wave.id,
        entityId: eid,
        distancePx: Math.round(dist * 10) / 10,
        startFrame,
        pulseFrames: wave.pulseFrames,
      });
    }
  }
  return { schedules, byEntity };
}

/**
 * 指定フレームにおける到達時刻ウェーブ制御下のエンティティ実効フレーム番号を返す。
 * 波通過中のみ 1:1 ネイティブ速度で反応再生し、それ以外は restFrame で静止する。
 */
export function resolveArrivalWaveEntityFrame(
  entityId: string,
  sceneFrame: number,
  frameCount: number,
  loop: boolean,
  assetFrames: number,
  defaultAf: number,
  byEntity: ReadonlyMap<string, { wave: CompiledArrivalWave; startFrame: number; distancePx: number }>,
): number {
  const entry = byEntity.get(entityId);
  if (!entry || assetFrames <= 1) return defaultAf;
  const { wave, startFrame } = entry;
  const wrap = loop && frameCount > 1;
  const dt = wrap ? posMod(sceneFrame - startFrame, frameCount) : sceneFrame - startFrame;
  const effPulse = wrap ? Math.min(wave.pulseFrames, frameCount) : wave.pulseFrames;
  if (dt >= 0 && dt < effPulse) {
    return Math.min(assetFrames - 1, dt);
  }
  return Math.min(assetFrames - 1, wave.restFrame);
}

/** 地形上を通過する到達時刻ウェーブ帯（草の風傾き・砂埃・水面キラめき）を整数描画する。 */
export function applyArrivalWaveTerrainBands(
  albedo: PixelBuffer,
  normal: PixelBuffer | null,
  emissive: PixelBuffer | null,
  waves: readonly CompiledArrivalWave[],
  macroBrush: CompiledMacroBrush | undefined,
  sceneFrame: number,
  frameCount: number,
  loop: boolean,
  camX: number,
  camY: number,
): void {
  if (waves.length === 0) return;
  const guidesById = new Map<string, CompiledMacroGuide>();
  for (const g of macroBrush?.guides ?? []) guidesById.set(g.id, g);
  const w = albedo.width;
  const h = albedo.height;
  const wrap = loop && frameCount > 1;

  for (const wave of waves) {
    const guide = wave.guideId ? guidesById.get(wave.guideId) : undefined;
    const bandCol: Rgba =
      wave.bandColor ?? (wave.kind === "telegraph" ? [232, 214, 152, 255] : [172, 214, 198, 255]);
    const halfBand = wave.bandWidthPx * 0.5;
    const waveFrontDist = (wave.arriveFrame - sceneFrame) * wave.speedPxPerFrame;
    const periodDist = wrap ? frameCount * wave.speedPxPerFrame : 0;

    for (let y = 0; y < h; y++) {
      const wy = y + camY;
      for (let x = 0; x < w; x++) {
        const p4 = (y * w + x) * 4;
        if (albedo.rgba[p4 + 3]! === 0) continue;
        // 空・パララックス（normal alpha === 0）と自発光画素（emissive > 12）は保護
        if (normal && normal.rgba[p4 + 3]! === 0) continue;
        if (
          emissive &&
          emissive.rgba[p4 + 3]! > 0 &&
          (emissive.rgba[p4]! > 12 || emissive.rgba[p4 + 1]! > 12 || emissive.rgba[p4 + 2]! > 12)
        ) {
          continue;
        }
        const wx = x + camX;
        const dist = computeWaveRemainingDistance(wx, wy, wave, guide);
        if (wave.kind === "ambient" && dist < wave.stopBeforeTargetPx) continue;
        if (guide) {
          const gp = pointToPolylineDistance(wx, wy, guide.points);
          if (gp.dist > Math.max(guide.widthPx * 1.5, 16)) continue;
        }
        let diff = Math.abs(dist - waveFrontDist);
        if (wrap && periodDist > 0) {
          const wrapped = posMod(dist - waveFrontDist + periodDist * 0.5, periodDist) - periodDist * 0.5;
          diff = Math.abs(wrapped);
        }
        if (diff <= halfBand) {
          // ワールド座標固定の市松ディザでカメラパン時もちらつきゼロ
          const strength = 1 - diff / Math.max(1, halfBand);
          if (strength > 0.45 || (((wx + wy) & 1) === 0)) {
            const mixed = mixColor(
              [albedo.rgba[p4]!, albedo.rgba[p4 + 1]!, albedo.rgba[p4 + 2]!, 255],
              bandCol,
              0.38 * strength,
            );
            albedo.rgba[p4] = mixed[0];
            albedo.rgba[p4 + 1] = mixed[1];
            albedo.rgba[p4 + 2] = mixed[2];
          }
        }
      }
    }
  }
}

/** 全到達時刻ウェーブを統合した等高線監査シート（Isochrone Contour Visual）を生成する。 */
export function renderArrivalIsochroneVisual(
  width: number,
  height: number,
  waves: readonly CompiledArrivalWave[],
  macroBrush: CompiledMacroBrush | undefined,
  camX: number,
  camY: number,
): PixelBuffer {
  const out = new PixelBuffer(width, height);
  if (waves.length === 0) return out;
  const guidesById = new Map<string, CompiledMacroGuide>();
  for (const g of macroBrush?.guides ?? []) guidesById.set(g.id, g);
  const waveGuides = waves.map((w) => (w.guideId ? guidesById.get(w.guideId) : undefined));

  for (let y = 0; y < height; y++) {
    const wy = y + camY;
    for (let x = 0; x < width; x++) {
      const wx = x + camX;
      let bestAbs = Infinity;
      let bestDist = 0;
      let bestStep = 16;
      for (let wi = 0; wi < waves.length; wi++) {
        const wv = waves[wi]!;
        const gd = waveGuides[wi];
        const d = computeWaveRemainingDistance(wx, wy, wv, gd);
        const ad = Math.abs(d);
        if (ad < bestAbs) {
          bestAbs = ad;
          bestDist = d;
          bestStep = Math.max(1, wv.speedPxPerFrame * 2);
        }
      }
      const bucket = Math.floor(bestDist / bestStep);
      const rem = posMod(bestDist, bestStep);
      const isContour = rem < 1.2 || bestStep - rem < 0.3;
      const c = ISOCHRONE_PALETTE[posMod(bucket, ISOCHRONE_PALETTE.length)]!;
      const p4 = (y * width + x) * 4;
      // 目標通過後（負距離）は半分の輝度で上流と視覚区別する
      const shade = bestDist < 0 ? 0.55 : 1.0;
      out.rgba[p4] = isContour ? 255 : Math.round(c[0] * shade);
      out.rgba[p4 + 1] = isContour ? 255 : Math.round(c[1] * shade);
      out.rgba[p4 + 2] = isContour ? 255 : Math.round(c[2] * shade);
      out.rgba[p4 + 3] = 255;
    }
  }

  // 全ウェーブの target 十字マーカーを描画
  for (const wave of waves) {
    const tx = Math.round(wave.target[0] - camX);
    const ty = Math.round(wave.target[1] - camY);
    for (let d = -3; d <= 3; d++) {
      if (tx + d >= 0 && tx + d < width && ty >= 0 && ty < height) {
        const p4 = (ty * width + (tx + d)) * 4;
        out.rgba[p4] = 255;
        out.rgba[p4 + 1] = 40;
        out.rgba[p4 + 2] = 60;
        out.rgba[p4 + 3] = 255;
      }
      if (ty + d >= 0 && ty + d < height && tx >= 0 && tx < width) {
        const p4 = ((ty + d) * width + tx) * 4;
        out.rgba[p4] = 255;
        out.rgba[p4 + 1] = 40;
        out.rgba[p4 + 2] = 60;
        out.rgba[p4 + 3] = 255;
      }
    }
  }
  return out;
}
