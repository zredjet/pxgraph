// @pxgraph/runtime: PxTransitionPlayer — R3 操作中断遷移＆スロット慣性引き継ぎランタイム（ゼロ依存）。
// 論理クリップは即時 0f から進行させ、描画だけ 1〜2f のハブ／スメア中継を差し込むことで
// 「操作応答 0f 遅延」と「シルエット破綻ゼロ」を両立する。再入中断・イベント重複排除リセット対応。

export interface PxTransitionManifestHub {
  name: string;
  atlasFrame: number;
  source: "clip" | "node" | "smear";
  clip?: string;
  frame?: number;
  node?: string;
}

export interface PxTransitionManifestRule {
  fromClip: string;
  fromFrameStart?: number;
  fromFrameEnd?: number;
  toClip: string;
  via: string;
  atlasFrame: number | null;
  frames: number;
  logic: "immediate" | "wait";
  preserve: readonly string[];
  carry: Readonly<Record<string, "matchVelocity" | "continue">>;
}

export interface PxTransitionClipInfo {
  frames: number;
  fps: number;
  loop: boolean;
  frameDurations?: readonly number[];
}

export interface PxTransitionManifest {
  version: 1;
  canvas: { width: number; height: number };
  clips: Readonly<Record<string, PxTransitionClipInfo>>;
  hubs: readonly PxTransitionManifestHub[];
  rules: readonly PxTransitionManifestRule[];
}

export interface PxTransitionClipEvent {
  frame: number;
  name: string;
}

export interface PxTransitionDecision {
  fromClip: string;
  fromFrame: number;
  toClip: string;
  via: string;
  bridgeFrames: number;
  atlasFrame: number | null;
  logic: "immediate" | "wait";
}

export interface PxTransitionRenderState {
  logicalClip: string;
  logicalFrame: number;
  visualSource: "clip" | "atlas";
  visualClip: string;
  visualFrame: number;
  atlasFrameIndex: number | null;
  bridgeRemaining: number;
  slotFrameOverrides: Readonly<Record<string, number>>;
}

export interface PxTransitionStepResult {
  state: PxTransitionRenderState;
  events: readonly PxTransitionClipEvent[];
}

export class PxTransitionPlayer {
  private logicalClip: string;
  private logicalFrame = 0;
  private pendingClip: string | null = null;
  private pendingSlotOverrides: Record<string, number> | null = null;
  private elapsedMs = 0;
  private bridgeRemaining = 0;
  private bridgeAtlasFrame: number | null = null;
  private clipGen = 0;
  private initialEventsDelivered = false;
  private readonly firedKeys = new Set<string>();
  private readonly clipEvents = new Map<string, readonly PxTransitionClipEvent[]>();
  private readonly slotProgress = new Map<string, { frame: number; total: number; velocity: number }>();
  private slotOverrides: Record<string, number> = {};

  constructor(
    private readonly manifest: PxTransitionManifest,
    initialClip?: string,
    eventsByClip?: Readonly<Record<string, readonly PxTransitionClipEvent[]>>,
  ) {
    const firstClip = initialClip ?? Object.keys(manifest.clips)[0] ?? "";
    this.logicalClip = firstClip;
    if (eventsByClip) {
      for (const [k, v] of Object.entries(eventsByClip)) this.clipEvents.set(k, v);
    }
  }

  private getClipInfo(name: string): PxTransitionClipInfo {
    const raw = this.manifest.clips[name];
    if (!raw) return { frames: 1, fps: 12, loop: true };
    return {
      frames: Math.max(1, Math.floor(raw.frames)),
      fps: Math.max(1, raw.fps),
      loop: raw.loop,
      ...(raw.frameDurations ? { frameDurations: raw.frameDurations } : {}),
    };
  }

  private getCurrentFrameDurationMs(info: PxTransitionClipInfo): number {
    const custom = info.frameDurations?.[this.logicalFrame];
    if (custom !== undefined && Number.isFinite(custom) && custom > 0) return custom;
    return 1000 / Math.max(1, info.fps);
  }

  private matchRule(fromClip: string, fromFrame: number, toClip: string): PxTransitionManifestRule | undefined {
    for (const r of this.manifest.rules) {
      if (r.fromClip !== "*" && r.fromClip !== fromClip) continue;
      if (r.toClip !== "*" && r.toClip !== toClip) continue;
      if (r.fromFrameStart !== undefined && fromFrame < r.fromFrameStart) continue;
      if (r.fromFrameEnd !== undefined && fromFrame > r.fromFrameEnd) continue;
      return r;
    }
    return undefined;
  }

  private collectCurrentFrameEvents(): PxTransitionClipEvent[] {
    const list = this.clipEvents.get(this.logicalClip);
    if (!list || list.length === 0) return [];
    const out: PxTransitionClipEvent[] = [];
    for (let idx = 0; idx < list.length; idx++) {
      const ev = list[idx]!;
      if (ev.frame !== this.logicalFrame) continue;
      const key = `${this.clipGen}:${ev.frame}:${idx}:${ev.name}`;
      if (this.firedKeys.has(key)) continue;
      this.firedKeys.add(key);
      out.push(ev);
    }
    return out;
  }

  /** 指定クリップを即時 0f から開始する（イベント重複排除世代とスロット慣性をリセット）。 */
  play(clip: string): PxTransitionStepResult {
    this.logicalClip = clip;
    this.logicalFrame = 0;
    this.pendingClip = null;
    this.pendingSlotOverrides = null;
    this.elapsedMs = 0;
    this.bridgeRemaining = 0;
    this.bridgeAtlasFrame = null;
    this.slotOverrides = {};
    this.slotProgress.clear();
    this.clipGen++;
    this.firedKeys.clear();
    this.initialEventsDelivered = true;
    return { state: this.getRenderState(), events: this.collectCurrentFrameEvents() };
  }

  /**
   * 現在のクリップから別クリップへ中断遷移する（ブリッジ再生中の再入中断も安全に処理する）。
   * `logic === "immediate"` の場合、論理クリップは即時 0f へ移行し、描画だけ `frames` コマ間ハブ／スメアを差し込む。
   */
  interrupt(toClip: string): { decision: PxTransitionDecision; events: readonly PxTransitionClipEvent[] } {
    const fromClip = this.logicalClip;
    const fromFrame = this.logicalFrame;
    const fromInfo = this.getClipInfo(fromClip);
    const toInfo = this.getClipInfo(toClip);
    const toFrames = Math.max(1, toInfo.frames);
    const rule = this.matchRule(fromClip, fromFrame, toClip);

    const via = rule?.via ?? "direct";
    const bridgeFrames = rule && rule.atlasFrame !== null ? Math.max(0, Math.floor(rule.frames)) : 0;
    const atlasFrame = rule ? rule.atlasFrame : null;
    const logic = rule?.logic ?? "immediate";

    // スロット慣性引き継ぎ（carry）のターゲット開始フレームを算出（非引き継ぎスロットの古い進捗は破棄）
    const nextSlotOverrides: Record<string, number> = {};
    if (rule) {
      const fromPhase = fromInfo.frames > 0 ? fromFrame / fromInfo.frames : 0;
      for (const [slotName, mode] of Object.entries(rule.carry)) {
        const prev = this.slotProgress.get(slotName);
        const phase = prev && prev.total > 0 ? prev.frame / prev.total : fromPhase;
        if (mode === "continue") {
          nextSlotOverrides[slotName] = Math.max(0, Math.min(toFrames - 1, Math.floor(phase * toFrames)));
        } else {
          // matchVelocity: 直前の進行位相＋1 コマ分を進めた位相に最も近いフレームを選択
          const nextPhase = (phase + 1 / Math.max(1, fromInfo.frames)) % 1;
          nextSlotOverrides[slotName] = Math.max(0, Math.min(toFrames - 1, Math.floor(nextPhase * toFrames) % toFrames));
        }
      }
    }

    // 引き継がれない古いスロット進捗を除去
    for (const k of [...this.slotProgress.keys()]) {
      if (!(k in nextSlotOverrides)) this.slotProgress.delete(k);
    }

    this.elapsedMs = 0;
    this.initialEventsDelivered = true;

    if (logic === "immediate" || bridgeFrames === 0) {
      this.logicalClip = toClip;
      this.logicalFrame = 0;
      this.pendingClip = null;
      this.pendingSlotOverrides = null;
      this.slotOverrides = nextSlotOverrides;
      for (const [slotName, startF] of Object.entries(nextSlotOverrides)) {
        this.slotProgress.set(slotName, { frame: startF, total: toFrames, velocity: 1 });
      }
      this.clipGen++;
      this.firedKeys.clear();
    } else {
      // logic === "wait": 遷移先スロット上書きはブリッジ完了時まで保留し、旧クリップ枠で破壊されるのを防ぐ
      this.pendingClip = toClip;
      this.pendingSlotOverrides = nextSlotOverrides;
      this.slotOverrides = {};
    }

    if (bridgeFrames > 0 && atlasFrame !== null) {
      this.bridgeRemaining = bridgeFrames;
      this.bridgeAtlasFrame = atlasFrame;
    } else {
      this.bridgeRemaining = 0;
      this.bridgeAtlasFrame = null;
    }

    return {
      decision: { fromClip, fromFrame, toClip, via, bridgeFrames, atlasFrame, logic },
      events: this.collectCurrentFrameEvents(),
    };
  }

  /** 1 論理フレーム分進める（決定論的テスト・固定ティックループ向け）。 */
  advanceFrame(): PxTransitionStepResult {
    const info = this.getClipInfo(this.logicalClip);
    if (this.bridgeRemaining > 0) {
      this.bridgeRemaining--;
      if (this.bridgeRemaining === 0) {
        this.bridgeAtlasFrame = null;
        if (this.pendingClip) {
          const nextClip = this.pendingClip;
          const nextInfo = this.getClipInfo(nextClip);
          this.logicalClip = nextClip;
          this.logicalFrame = 0;
          this.pendingClip = null;
          this.elapsedMs = 0;
          this.slotOverrides = this.pendingSlotOverrides ?? {};
          this.pendingSlotOverrides = null;
          for (const [slotName, startF] of Object.entries(this.slotOverrides)) {
            this.slotProgress.set(slotName, { frame: startF, total: nextInfo.frames, velocity: 1 });
          }
          this.clipGen++;
          this.firedKeys.clear();
          return { state: this.getRenderState(), events: this.collectCurrentFrameEvents() };
        }
      }
    }

    if (!this.pendingClip) {
      const next = this.logicalFrame + 1;
      if (next < info.frames) {
        this.logicalFrame = next;
      } else if (info.loop) {
        this.logicalFrame = 0;
        this.clipGen++;
        this.firedKeys.clear();
      } else {
        this.logicalFrame = Math.max(0, info.frames - 1);
      }

      // 引き継ぎ中のスロットフレームもアクティブクリップ枠内で追従進行
      const activeInfo = this.getClipInfo(this.logicalClip);
      for (const slotName of Object.keys(this.slotOverrides)) {
        const cur = this.slotOverrides[slotName]!;
        const nf = activeInfo.loop
          ? (cur + 1) % Math.max(1, activeInfo.frames)
          : Math.min(activeInfo.frames - 1, cur + 1);
        this.slotOverrides[slotName] = nf;
        this.slotProgress.set(slotName, { frame: nf, total: activeInfo.frames, velocity: 1 });
      }
    }

    return { state: this.getRenderState(), events: this.collectCurrentFrameEvents() };
  }

  /** 経過ミリ秒 dtMs 分進めて発火した全イベントと最新描画状態を返す（NaN/過大バックログ安全保護付き）。 */
  step(dtMs: number): PxTransitionStepResult {
    const allEvents: PxTransitionClipEvent[] = [];
    if (!this.initialEventsDelivered) {
      this.initialEventsDelivered = true;
      allEvents.push(...this.collectCurrentFrameEvents());
    }
    if (!Number.isFinite(dtMs) || dtMs <= 0) {
      return { state: this.getRenderState(), events: allEvents };
    }
    this.elapsedMs += dtMs;
    let guard = 0;
    while (guard < 64) {
      const info = this.getClipInfo(this.logicalClip);
      const frameMs = this.getCurrentFrameDurationMs(info);
      if (this.elapsedMs < frameMs) break;
      this.elapsedMs -= frameMs;
      guard++;
      const res = this.advanceFrame();
      allEvents.push(...res.events);
    }
    if (guard >= 64) {
      // タブ復帰等の極端な大 dtMs 時は余剰バックログを破棄してバースト連発を防止
      const info = this.getClipInfo(this.logicalClip);
      const frameMs = this.getCurrentFrameDurationMs(info);
      this.elapsedMs = this.elapsedMs % frameMs;
    }
    return { state: this.getRenderState(), events: allEvents };
  }

  getRenderState(): PxTransitionRenderState {
    const useAtlas = this.bridgeRemaining > 0 && this.bridgeAtlasFrame !== null;
    return {
      logicalClip: this.logicalClip,
      logicalFrame: this.logicalFrame,
      visualSource: useAtlas ? "atlas" : "clip",
      visualClip: this.logicalClip,
      visualFrame: this.logicalFrame,
      atlasFrameIndex: useAtlas ? this.bridgeAtlasFrame : null,
      bridgeRemaining: this.bridgeRemaining,
      slotFrameOverrides: { ...this.slotOverrides },
    };
  }
}
