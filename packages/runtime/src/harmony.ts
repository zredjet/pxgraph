// E4 ゼロ依存ランタイム: ハーモニー静止融解 5 段階ティア決定＆決め絵シーケンス再生器。
// Core の selectHarmonyTierFromMetrics と完全同一の決定表を外部依存ゼロで実装する。

export type PxHarmonyTier =
  | "fullHarmony"
  | "localHarmony"
  | "silhouette"
  | "abstractImpact"
  | "normalImpact";

export interface PxHarmonyMetrics {
  readonly heroAreaPx: number;
  readonly preclipAreaPx: number;
  readonly heroVisibility: number;
  readonly criticalPartVisibility: number;
  readonly edgeClipRatio: number;
  readonly overlapRatio: number;
  readonly contactDriftPx: number;
}

export interface PxHarmonyThresholds {
  readonly minHeroAreaPx: number;
  readonly minHeroVisibility: number;
  readonly maxEdgeClipRatio: number;
  readonly maxOverlapRatio: number;
  readonly minCriticalPartVisibility: number;
}

export const PX_DEFAULT_HARMONY_THRESHOLDS: PxHarmonyThresholds = {
  minHeroAreaPx: 16,
  minHeroVisibility: 0.4,
  maxEdgeClipRatio: 0.35,
  maxOverlapRatio: 0.45,
  minCriticalPartVisibility: 0.35,
};

/** Core と 100% 同一の 5 段階フォールバックティア決定表（非有限値は安全側 normalImpact）。 */
export function selectPxHarmonyTier(
  metrics: PxHarmonyMetrics,
  thresholds: PxHarmonyThresholds = PX_DEFAULT_HARMONY_THRESHOLDS,
): PxHarmonyTier {
  if (
    !Number.isFinite(metrics.heroAreaPx) ||
    !Number.isFinite(metrics.heroVisibility) ||
    !Number.isFinite(metrics.edgeClipRatio) ||
    !Number.isFinite(metrics.overlapRatio) ||
    !Number.isFinite(metrics.criticalPartVisibility)
  ) {
    return "normalImpact";
  }
  if (metrics.heroAreaPx < thresholds.minHeroAreaPx || metrics.heroVisibility < 0.15) {
    return "normalImpact";
  }
  if (metrics.edgeClipRatio > thresholds.maxEdgeClipRatio || metrics.heroVisibility < thresholds.minHeroVisibility) {
    return "abstractImpact";
  }
  if (
    metrics.overlapRatio > thresholds.maxOverlapRatio &&
    metrics.criticalPartVisibility < thresholds.minCriticalPartVisibility
  ) {
    return "silhouette";
  }
  if (
    metrics.overlapRatio > Math.min(0.25, thresholds.maxOverlapRatio) ||
    metrics.criticalPartVisibility < Math.max(0.65, thresholds.minCriticalPartVisibility)
  ) {
    return "localHarmony";
  }
  return "fullHarmony";
}

export interface PxHarmonyManifest {
  readonly presetId: string;
  readonly fps: number;
  readonly enterFrames: number;
  readonly holdFrames: number;
  readonly exitFrames: number;
  readonly thresholds?: PxHarmonyThresholds;
}

export interface PxHarmonyPlaybackState {
  readonly active: boolean;
  readonly tier: PxHarmonyTier;
  readonly phase: "idle" | "enter" | "hold" | "exit";
  readonly frameIndex: number;
  readonly totalFrames: number;
  readonly hitstop: boolean;
}

/** 決定論的ハーモニー決め絵プレイヤー（呼び出し側経過時間 dtMs 駆動・Date/Math.random ゼロ）。 */
export class PxHarmonyPlayer {
  private readonly fps: number;
  private readonly enterFrames: number;
  private readonly holdFrames: number;
  private readonly exitFrames: number;
  private readonly thresholds: PxHarmonyThresholds;
  private active = false;
  private tier: PxHarmonyTier = "normalImpact";
  private elapsedMs = 0;
  private frameIndex = 0;

  constructor(manifest: PxHarmonyManifest) {
    this.fps = Number.isFinite(manifest.fps) && manifest.fps > 0 ? manifest.fps : 12;
    this.enterFrames = Number.isFinite(manifest.enterFrames) ? Math.max(0, Math.floor(manifest.enterFrames)) : 0;
    this.holdFrames = Number.isFinite(manifest.holdFrames) ? Math.max(1, Math.floor(manifest.holdFrames)) : 1;
    this.exitFrames = Number.isFinite(manifest.exitFrames) ? Math.max(0, Math.floor(manifest.exitFrames)) : 0;
    this.thresholds = manifest.thresholds ?? PX_DEFAULT_HARMONY_THRESHOLDS;
  }

  get totalFrames(): number {
    return Math.max(1, this.enterFrames + this.holdFrames + this.exitFrames);
  }

  trigger(metrics: PxHarmonyMetrics): PxHarmonyTier {
    this.tier = selectPxHarmonyTier(metrics, this.thresholds);
    this.active = true;
    this.elapsedMs = 0;
    this.frameIndex = 0;
    return this.tier;
  }

  cancel(): void {
    this.active = false;
    this.elapsedMs = 0;
    this.frameIndex = 0;
  }

  step(dtMs: number): PxHarmonyPlaybackState {
    if (!this.active || !Number.isFinite(dtMs) || dtMs < 0) return this.getState();
    this.elapsedMs += dtMs;
    const nextIdx = Math.floor((this.elapsedMs * this.fps + 1e-6) / 1000);
    if (nextIdx >= this.totalFrames) {
      this.active = false;
      this.frameIndex = this.totalFrames - 1;
    } else {
      this.frameIndex = nextIdx;
    }
    return this.getState();
  }

  getState(): PxHarmonyPlaybackState {
    if (!this.active) {
      return {
        active: false,
        tier: this.tier,
        phase: "idle",
        frameIndex: this.frameIndex,
        totalFrames: this.totalFrames,
        hitstop: false,
      };
    }
    const phase: PxHarmonyPlaybackState["phase"] =
      this.frameIndex < this.enterFrames
        ? "enter"
        : this.frameIndex < this.enterFrames + this.holdFrames
          ? "hold"
          : "exit";
    return {
      active: true,
      tier: this.tier,
      phase,
      frameIndex: this.frameIndex,
      totalFrames: this.totalFrames,
      hitstop: phase === "hold" && this.tier !== "normalImpact",
    };
  }
}
