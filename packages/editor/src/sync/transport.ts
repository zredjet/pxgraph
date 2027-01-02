// サーバーとのやり取り（SPEC 14.1）。画面はここを通してだけファイルを読み書きする。

import type {
  ChangeEvent,
  EncodedImage,
  EngineExportRequest,
  EngineExportResponse,
  ExportFileRequest,
  GraphResponse,
  IngestSaveRequest,
  IngestSaveResponse,
  LineupResponse,
  SceneMoveEntityRequest,
  SceneMoveLightRequest,
  ScenePaintTileRequest,
  SceneRenderRequest,
  SceneRenderResponse,
  ScenesListResponse,
} from "@pxgraph/core";

export type PutResult =
  | { kind: "ok"; revision: string }
  | { kind: "conflict"; file: GraphResponse | null }
  | { kind: "rejected"; message: string }
  | { kind: "offline"; message: string };

export interface Transport {
  get(): Promise<GraphResponse | null>;
  put(text: string, baseRevision: string | null, expectedFile?: string): Promise<PutResult>;
  image(key: string): Promise<EncodedImage>;
  switchFile?(file: string): Promise<GraphResponse>;
  exportFile?(req: ExportFileRequest): Promise<Blob>;
  exportEngine?(req: EngineExportRequest): Promise<EngineExportResponse>;
  lineup?(): Promise<LineupResponse>;
  listScenes?(): Promise<ScenesListResponse>;
  renderScene?(req: SceneRenderRequest): Promise<SceneRenderResponse>;
  moveSceneEntity?(req: SceneMoveEntityRequest): Promise<SceneRenderResponse>;
  paintSceneTile?(req: ScenePaintTileRequest): Promise<SceneRenderResponse>;
  moveSceneLight?(req: SceneMoveLightRequest): Promise<SceneRenderResponse>;
  saveIngest?(req: IngestSaveRequest): Promise<IngestSaveResponse>;
  subscribe(onChange: (event: ChangeEvent) => void, onConnection: (connected: boolean) => void): () => void;
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string") return body.error;
  } catch {
    // 非 JSON 本文
  }
  return `サーバーが ${response.status} を返しました。`;
}

export function httpTransport(): Transport {
  return {
    async get() {
      const response = await fetch("/api/graph", { cache: "no-store" });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(await errorMessage(response));
      return (await response.json()) as GraphResponse;
    },

    async put(text, baseRevision, expectedFile) {
      let response: Response;
      try {
        response = await fetch("/api/graph", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            baseRevision,
            ...(expectedFile ? { file: expectedFile } : {}),
          }),
        });
      } catch (error) {
        return { kind: "offline", message: error instanceof Error ? error.message : String(error) };
      }
      try {
        if (response.ok) {
          const body = (await response.json()) as { revision?: unknown };
          if (typeof body.revision !== "string") {
            return { kind: "offline", message: "サーバー応答の形式が不正です。" };
          }
          return { kind: "ok", revision: body.revision };
        }
        if (response.status === 409) {
          const body = (await response.json()) as GraphResponse | { error: string };
          return { kind: "conflict", file: body && typeof body === "object" && "text" in body ? body : null };
        }
        if (response.status >= 500) return { kind: "offline", message: await errorMessage(response) };
        return { kind: "rejected", message: await errorMessage(response) };
      } catch (error) {
        return { kind: "offline", message: error instanceof Error ? error.message : String(error) };
      }
    },

    async image(key) {
      const response = await fetch(`/api/image/${encodeURIComponent(key)}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      return (await response.json()) as EncodedImage;
    },

    async switchFile(file) {
      const response = await fetch("/api/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      return (await response.json()) as GraphResponse;
    },

    async exportFile(req) {
      const response = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      return await response.blob();
    },

    async exportEngine(req) {
      const response = await fetch("/api/export-engine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      return (await response.json()) as EngineExportResponse;
    },

    async lineup() {
      const response = await fetch("/api/lineup", { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      return (await response.json()) as LineupResponse;
    },

    async listScenes() {
      const response = await fetch("/api/scenes", { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      return (await response.json()) as ScenesListResponse;
    },

    async renderScene(req) {
      const response = await fetch("/api/scene/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      return (await response.json()) as SceneRenderResponse;
    },

    async moveSceneEntity(req) {
      const response = await fetch("/api/scene/entity", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      return (await response.json()) as SceneRenderResponse;
    },

    async paintSceneTile(req) {
      const response = await fetch("/api/scene/tile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      return (await response.json()) as SceneRenderResponse;
    },

    async moveSceneLight(req) {
      const response = await fetch("/api/scene/light", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      return (await response.json()) as SceneRenderResponse;
    },

    async saveIngest(req) {
      const response = await fetch("/api/ingest/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      return (await response.json()) as IngestSaveResponse;
    },

    subscribe(onChange, onConnection) {
      const events = new EventSource("/api/events");
      events.addEventListener("open", () => onConnection(true));
      events.addEventListener("error", () => onConnection(false));
      events.addEventListener("change", (event) => {
        onChange(JSON.parse((event as MessageEvent<string>).data) as ChangeEvent);
      });
      return () => events.close();
    },
  };
}
