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
  clip?: string;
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
  fps: number;
  preset: string;
  look: string;
  /** 各フレームの PNG Data URL（"data:image/png;base64,..."）。 */
  frames: string[];
  entities: SceneEntitySummary[];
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
