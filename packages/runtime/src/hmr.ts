// Phase 16: `@pxgraph/runtime` Live HMR クライアント（`pxgraph dev` の SSE `/__px_hmr` と連携）。
// ブラウザリロードなしで実行中ゲームのスプライトシート・法線・自発光・光沢テクスチャを即時差し替える。

import type { PxHmrAssetEvent, PxHmrLoadedChannels } from "./types";

export type PxHmrListener = (event: PxHmrAssetEvent, images: PxHmrLoadedChannels) => void;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

export class PxHotReload {
  readonly baseUrl: string;
  private source: EventSource | null = null;
  private readonly listeners = new Map<string, Set<PxHmrListener>>();
  private _connected = false;
  private _updatesReceived = 0;

  constructor(baseUrl = "") {
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  get connected(): boolean {
    return this._connected;
  }

  get updatesReceived(): number {
    return this._updatesReceived;
  }

  /** 指定アセット名（または全アセット対象 "*"）の更新ハンドラを登録する。 */
  onUpdate(assetName: string, listener: PxHmrListener): () => void {
    let set = this.listeners.get(assetName);
    if (!set) {
      set = new Set();
      this.listeners.set(assetName, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  /** `pxgraph dev` サーバーの `/__px_hmr` SSE へ接続する。 */
  connect(): this {
    if (this.source || typeof EventSource === "undefined") return this;
    const url = `${this.baseUrl}/__px_hmr`;
    const es = new EventSource(url);
    this.source = es;

    es.addEventListener("open", () => {
      this._connected = true;
    });
    es.addEventListener("error", () => {
      this._connected = false;
    });
    es.addEventListener("asset-updated", (rawEv: Event) => {
      const msg = rawEv as MessageEvent<string>;
      let payload: PxHmrAssetEvent;
      try {
        payload = JSON.parse(msg.data) as PxHmrAssetEvent;
      } catch {
        return;
      }
      void this.dispatchUpdate(payload);
    });
    return this;
  }

  private async dispatchUpdate(ev: PxHmrAssetEvent): Promise<void> {
    const withBase = (rel: string) =>
      rel.startsWith("http://") || rel.startsWith("https://")
        ? `${rel}${rel.includes("?") ? "&" : "?"}v=${encodeURIComponent(ev.hash)}`
        : `${this.baseUrl}${rel}${rel.includes("?") ? "&" : "?"}v=${encodeURIComponent(ev.hash)}`;

    const exact = this.listeners.get(ev.name);
    const wildcard = this.listeners.get("*");
    if ((!exact || exact.size === 0) && (!wildcard || wildcard.size === 0)) {
      this._updatesReceived++;
      return;
    }

    try {
      const sheet = await loadImage(withBase(ev.sheetUrl));
      const normal = ev.normalUrl ? await loadImage(withBase(ev.normalUrl)) : undefined;
      const emissive = ev.emissiveUrl ? await loadImage(withBase(ev.emissiveUrl)) : undefined;
      const specular = ev.specularUrl ? await loadImage(withBase(ev.specularUrl)) : undefined;
      const channels: PxHmrLoadedChannels = {
        sheet,
        ...(normal ? { normal } : {}),
        ...(emissive ? { emissive } : {}),
        ...(specular ? { specular } : {}),
      };
      this._updatesReceived++;
      if (exact) {
        for (const fn of exact) fn(ev, channels);
      }
      if (wildcard) {
        for (const fn of wildcard) fn(ev, channels);
      }
    } catch {
      // 画像デコードの一時失敗は無視し、次回更新で再試行
    }
  }

  close(): void {
    this.source?.close();
    this.source = null;
    this._connected = false;
  }
}
