// @pxgraph/runtime: PxModularSprite — モジュラースロット着せ替え合成＆ソケット／ヒットボックス取得。

import type {
  PxDispatchedEvent,
  PxFrameEvent,
  PxHitboxFrame,
  PxImageSource,
  PxSlotEntry,
  PxSocketPose,
  PxSocketsManifest,
} from "./types";

export type PxEventListener = (event: PxDispatchedEvent) => void;

export class PxModularSprite {
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly frames: number;
  private readonly slots: Map<string, PxSlotEntry>;
  private readonly sockets?: PxSocketsManifest;
  private events: readonly PxFrameEvent[] = [];
  private readonly listeners: Set<PxEventListener> = new Set();
  private lastDispatchedFrame = -1;

  constructor(opts: {
    frameWidth: number;
    frameHeight: number;
    frames: number;
    slots: readonly PxSlotEntry[];
    sockets?: PxSocketsManifest;
    events?: readonly PxFrameEvent[];
  }) {
    this.frameWidth = opts.frameWidth;
    this.frameHeight = opts.frameHeight;
    this.frames = Math.max(1, opts.frames);
    this.slots = new Map();
    for (const sl of opts.slots) {
      this.slots.set(sl.name, { ...sl, visible: sl.visible ?? true });
    }
    this.sockets = opts.sockets;
    if (opts.events) this.events = [...opts.events];
  }

  /** アニメーションフレームイベント一覧を設定／差し替える（クリップ切替時など）。 */
  setEvents(events: readonly PxFrameEvent[]): void {
    this.events = [...events];
    this.lastDispatchedFrame = -1;
  }

  /** フレームイベント購読リスナーを登録する（解除関数を返す）。 */
  onEvent(listener: PxEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 指定フレームに登録されたイベントをワールド座標付きで発火する。
   * 同じフレームでの連続重複発火を防ぐには `dedupe = true`（既定）を使用する。
   */
  dispatchFrameEvents(
    frame: number,
    worldX: number,
    worldY: number,
    opts?: { scale?: number; flipX?: boolean; anchor?: "top-left" | "bottom-center"; dedupe?: boolean },
  ): PxDispatchedEvent[] {
    const fi = ((Math.floor(frame) % this.frames) + this.frames) % this.frames;
    const dedupe = opts?.dedupe ?? true;
    if (dedupe && fi === this.lastDispatchedFrame) return [];
    this.lastDispatchedFrame = fi;

    const scale = opts?.scale ?? 1;
    const flipX = opts?.flipX ?? false;
    const anchor = opts?.anchor ?? "bottom-center";
    const dw = this.frameWidth * scale;
    const dh = this.frameHeight * scale;
    const originX = anchor === "bottom-center" ? worldX - dw / 2 : worldX;
    const originY = anchor === "bottom-center" ? worldY - dh : worldY;

    const fired: PxDispatchedEvent[] = [];
    for (const ev of this.events) {
      if (ev.frame !== fi) continue;
      let ex: number | undefined;
      let ey: number | undefined;
      if (ev.socket) {
        const pose = this.getSocket(ev.socket, fi, flipX);
        if (pose) {
          ex = originX + pose.x * scale;
          ey = originY + pose.y * scale;
        }
      } else if (ev.pos) {
        ex = originX + (flipX ? this.frameWidth - ev.pos[0] : ev.pos[0]) * scale;
        ey = originY + ev.pos[1] * scale;
      }
      const payload: PxDispatchedEvent = {
        frame: fi,
        name: ev.name,
        ...(ev.socket ? { socket: ev.socket } : {}),
        ...(ex !== undefined && ey !== undefined ? { worldX: ex, worldY: ey } : {}),
        ...(ev.params ? { params: ev.params } : {}),
      };
      fired.push(payload);
      for (const cb of this.listeners) cb(payload);
    }
    return fired;
  }

  /** スロットの表示/非表示をリアルタイム切替する（例: マント OFF、武器 OFF）。 */
  setSlotVisible(name: string, visible: boolean): void {
    const sl = this.slots.get(name);
    if (sl) sl.visible = visible;
  }

  /** 装備スロットの画像を別アイテムへ差し替える（例: 鉄剣 -> 魔剣）。 */
  swapSlot(name: string, image: PxImageSource): void {
    const sl = this.slots.get(name);
    if (sl) sl.image = image;
  }

  /** 指定フレームのソケット座標（ワールド配置用の相対座標または反転後座標）を取得する。 */
  getSocket(name: string, frame: number, flipX = false): PxSocketPose | null {
    if (!this.sockets || this.sockets.frames.length === 0) return null;
    const f = ((Math.floor(frame) % this.sockets.frames.length) + this.sockets.frames.length) % this.sockets.frames.length;
    const pose = this.sockets.frames[f]?.sockets[name];
    if (!pose) return null;
    if (!flipX) return pose;
    return {
      x: this.frameWidth - pose.x,
      y: pose.y,
      relX: -pose.relX,
      relY: pose.relY,
      angle: -pose.angle,
    };
  }

  /** 指定フレームのヒットボックス／当たり判定矩形を取得する。 */
  getHitbox(name: string, frame: number): PxHitboxFrame | null {
    if (!this.sockets || this.sockets.frames.length === 0) return null;
    const f = ((Math.floor(frame) % this.sockets.frames.length) + this.sockets.frames.length) % this.sockets.frames.length;
    return this.sockets.frames[f]?.hitboxes[name] ?? null;
  }

  /** 有効なスロット群を z 昇順で Canvas2D へ描画する（`flipX` 対応・補間ゼロ）。 */
  draw(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    frame: number,
    opts?: { scale?: number; flipX?: boolean; anchor?: "top-left" | "bottom-center" },
  ): void {
    const scale = opts?.scale ?? 1;
    const flipX = opts?.flipX ?? false;
    const anchor = opts?.anchor ?? "bottom-center";
    const fi = ((Math.floor(frame) % this.frames) + this.frames) % this.frames;
    const sx = fi * this.frameWidth;

    const dw = this.frameWidth * scale;
    const dh = this.frameHeight * scale;
    const dx = Math.round(anchor === "bottom-center" ? x - dw / 2 : x);
    const dy = Math.round(anchor === "bottom-center" ? y - dh : y);

    const ordered = [...this.slots.values()].sort((a, b) => a.z - b.z);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (flipX) {
      ctx.translate(dx + dw, dy);
      ctx.scale(-1, 1);
      for (const sl of ordered) {
        if (!sl.visible) continue;
        ctx.drawImage(sl.image, sx, 0, this.frameWidth, this.frameHeight, 0, 0, dw, dh);
      }
    } else {
      for (const sl of ordered) {
        if (!sl.visible) continue;
        ctx.drawImage(sl.image, sx, 0, this.frameWidth, this.frameHeight, dx, dy, dw, dh);
      }
    }
    ctx.restore();
  }
}
