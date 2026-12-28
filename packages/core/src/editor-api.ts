// `pxgraph editor` のサーバーとブラウザ画面が共有する API 型定義（SPEC 14.1）。

import type { Direction4, LookPreset } from "./graph/types";

export interface EncodedImage {
  width: number;
  height: number;
  /** RGBA8888 生バイト列の base64。 */
  data: string;
}

export type ImageEntry =
  | { key: string; width: number; height: number }
  | { error: string };

export interface GraphResponse {
  name: string;
  path: string;
  text: string;
  revision: string;
  images: Record<string, ImageEntry>;
  /** グラフが参照している共有スタイルファイル（相対パス -> JSON 文字列）。 */
  styles?: Record<string, string>;
  /** Phase 13: グラフが extends で参照している親グラフ群（相対パス -> JSON 文字列）。 */
  extendsGraphs?: Record<string, string>;
  /** 同じフォルダにある *.px.json 一覧（昇順）。 */
  files: string[];
}

export interface LineupAssetItem {
  file: string;
  width: number;
  height: number;
  anchor: readonly [number, number];
  frames: number;
  colors: number;
  score: number;
  grade: string;
  /** フレーム 0 の RGBA8888 生バイト列（base64）。 */
  rgba: string;
}

export interface LineupResponse {
  items: LineupAssetItem[];
}

export interface ChangeEvent {
  revision: string | null;
  imagesRevision: string;
  file: string;
}

export interface ExportFileRequest {
  kind: "sheet" | "gif";
  width: number;
  height: number;
  fps: number;
  frameDurations?: readonly number[];
  loop: boolean;
  scale?: number;
  /** 各フレームの RGBA8888 生バイト列（base64）。 */
  frames: string[];
}

/** Phase 35: GUI エンジン別書き出しモーダル用フォーマット。 */
export const EDITOR_ENGINE_FORMATS = [
  "sheet",
  "gif",
  "unity",
  "godot",
  "aseprite",
  "aseprite-bin",
  "texturepacker",
  "rpgmaker",
  "rpgmaker-window",
  "rpgmaker-sv-actor",
  "rom-nes",
  "rom-gb",
  "rom-snes",
  "rom-gba",
  "rom-pico8",
  "rom-playdate",
] as const;

export type EditorEngineFormat = (typeof EDITOR_ENGINE_FORMATS)[number];

export interface EngineExportRequest {
  format: EditorEngineFormat;
  /** 現在グラフと同じフォルダ配下の相対出力ディレクトリ（例: "out/hero"）。省略時は "out/<stem>"。 */
  outDir?: string;
  /** ブラウザ側で表示・保存確認済みのファイル名。サーバ側のアクティブファイルと異なる場合は 409 を返す。 */
  expectedFile?: string;
  /** ブラウザ側で保存確認済みのリビジョン。サーバ側の最新リビジョンと異なる場合は 409 を返す。 */
  expectedRevision?: string;
  clip?: string;
  variant?: string;
  direction?: Direction4;
  look?: LookPreset;
  allClips?: boolean;
  scale?: number;
  rpgTileSize?: 16 | 24 | 32 | 48;
  rpgObject?: boolean;
  rpgObjectAnimation?: "loop" | "step4";
}

export interface EngineExportResponse {
  ok: true;
  format: EditorEngineFormat;
  outDir: string;
  files: string[];
  warnings: string[];
}

/** Phase 16: GUI v3 ライブ 2D シーンエディタ用 API 型定義。 */
export interface SceneFileEntry {
  /** 表示用の相対パス（例: "scenes/sanctuary-village.scene.px.json"）。 */
  file: string;
  name: string;
}

export interface ScenesListResponse {
  scenes: SceneFileEntry[];
}

export interface SceneEntitySummary {
  index: number;
  id: string;
  graph: string;
  x: number;
  y: number;
  animatedX?: boolean;
  animatedY?: boolean;
  clip?: string;
}

/** Phase 36: シーン内タイルマップの直接ペイント用サマリ。 */
export interface SceneTilemapSummary {
  index: number;
  name: string;
  offsetX: number;
  offsetY: number;
  z: number;
  legend: Record<string, string | null>;
  rows: string[];
}

/** Phase 36: シーン内点光源の直接ドラッグ用サマリ。 */
export interface SceneLightSummary {
  index: number;
  id: string;
  x: number;
  y: number;
  animatedX?: boolean;
  animatedY?: boolean;
  radius: number;
  color: string;
  intensity: number;
}

export interface SceneRenderRequest {
  file: string;
  preset?: "day" | "sunset" | "twilight" | "midnight";
  look?: "none" | "fc" | "gb" | "snes" | "hd2d" | "pico8" | "sweetie16";
}

export interface SceneRenderResponse {
  file: string;
  description?: string;
  width: number;
  height: number;
  tileSize: number;
  fps: number;
  preset: string;
  look: string;
  /** 各フレームの PNG Data URL（"data:image/png;base64,..."）。 */
  frames: string[];
  /** 各フレームの評価済みカメラ座標 `[camX, camY]`（シェイク込み）。 */
  camera?: Array<[number, number]>;
  entities: SceneEntitySummary[];
  tilemaps: SceneTilemapSummary[];
  lights: SceneLightSummary[];
  lightsCount: number;
  tilemapsCount: number;
  renderMs: number;
}

export interface SceneMoveEntityRequest {
  file: string;
  entityIndex: number;
  x: number;
  y: number;
  preset?: "day" | "sunset" | "twilight" | "midnight";
  look?: "none" | "fc" | "gb" | "snes" | "hd2d" | "pico8" | "sweetie16";
}

/** Phase 36: シーンタイル直接ペイントリクエスト（複数セル一括更新対応）。 */
export interface ScenePaintTileRequest {
  file: string;
  tilemapIndex: number;
  edits: ReadonlyArray<{ tx: number; ty: number; ch: string }>;
  preset?: "day" | "sunset" | "twilight" | "midnight";
  look?: "none" | "fc" | "gb" | "snes" | "hd2d" | "pico8" | "sweetie16";
}

/** Phase 36: シーン点光源位置移動リクエスト。 */
export interface SceneMoveLightRequest {
  file: string;
  lightIndex: number;
  x: number;
  y: number;
  preset?: "day" | "sunset" | "twilight" | "midnight";
  look?: "none" | "fc" | "gb" | "snes" | "hd2d" | "pico8" | "sweetie16";
}

/** Phase 36: GUI Ingest Studio 保存リクエスト。 */
export interface IngestSaveRequest {
  /** 保存ベース名（拡張子なし、`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$`）。 */
  name: string;
  /** "embed"=draw.grid 単一ファイル、"link"=assets/<name>.png + image.load、"asset-only"=PNG のみ保存。 */
  mode: "embed" | "link" | "asset-only";
  /** mode="embed"|"link" 時に保存する `*.px.json` テキスト。 */
  graphText?: string;
  /** mode="link"|"asset-only" 時に保存する量子化済み PNG 画素（RGBA8888 base64）。 */
  image?: {
    width: number;
    height: number;
    rgbaBase64: string;
  };
  /** 既存ファイルの上書きを明示許可するか（既定 false → 409）。 */
  overwrite?: boolean;
}

export interface IngestSaveResponse {
  ok: true;
  file?: string;
  imagePath?: string;
  files: string[];
}
