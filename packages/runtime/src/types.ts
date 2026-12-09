// @pxgraph/runtime 公開型定義（ゼロ依存・WebGL2 / Canvas2D 両対応）。

export type PxTimeOfDay = "day" | "sunset" | "twilight" | "midnight";
export type PxLookPreset = "none" | "hd2d" | "snes" | "fc" | "gb" | "pico8" | "sweetie16";
export type PxImageSource = HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap;

export interface PxPointLight {
  x: number;
  y: number;
  z?: number;
  radius: number;
  /** CSS "#rrggbb" または [r, g, b] (0..1) */
  color: string | readonly [number, number, number];
  intensity?: number;
}

export interface PxHD2DConfig {
  /** ターゲットキャンバス（WebGL2 を優先し、非対応時は自動的に Canvas2D CPU へフォールバック）。 */
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  /** true のとき WebGL2 を使わず強制的に Canvas2D CPU パスで描画する。 */
  forceCpu?: boolean;
}

export interface PxHD2DChannels {
  albedo: PxImageSource;
  normal?: PxImageSource | null;
  emissive?: PxImageSource | null;
  specular?: PxImageSource | null;
}

export interface PxHD2DRenderOptions {
  preset?: PxTimeOfDay;
  ambient?: readonly [number, number, number];
  sunDir?: readonly [number, number, number];
  sunColor?: readonly [number, number, number];
  sunIntensity?: number;
  bloom?: number;
  lights?: readonly PxPointLight[];
  look?: PxLookPreset;
}

export interface PxSlotEntry {
  name: string;
  z: number;
  image: PxImageSource;
  visible?: boolean;
}

export interface PxSocketPose {
  x: number;
  y: number;
  relX: number;
  relY: number;
  angle: number;
}

export interface PxHitboxFrame {
  kind: "hitbox" | "hurtbox" | "collider";
  rect: readonly [number, number, number, number] | null;
}

export interface PxSocketsManifest {
  anchor: readonly [number, number];
  size: readonly [number, number];
  frames: readonly {
    frame: number;
    sockets: Readonly<Record<string, PxSocketPose>>;
    hitboxes: Readonly<Record<string, PxHitboxFrame>>;
  }[];
}

export interface PxParallaxLayerInput {
  name: string;
  speed: number;
  image: PxImageSource;
  y?: number;
}

/** Phase 14: アニメーションフレームイベント定義（*.events.json と互換）。 */
export interface PxFrameEvent {
  frame: number;
  name: string;
  socket?: string;
  pos?: readonly [number, number];
  relPos?: readonly [number, number];
  params?: Readonly<Record<string, string | number | boolean | null>>;
}

export interface PxDispatchedEvent {
  frame: number;
  name: string;
  socket?: string;
  worldX?: number;
  worldY?: number;
  params?: Readonly<Record<string, string | number | boolean | null>>;
}

export interface PxSpriteStackConfig {
  /** `pixel.stack (mode: "slices")` で書き出したスライスシート画像。 */
  image: PxImageSource;
  /** 1 スライスあたりのサイズ（px）。 */
  sliceSize: number;
  /** スライス層数。 */
  slices: number;
  /** 横並び列数（省略時は画像幅 / sliceSize から自動算出）。 */
  columns?: number;
}

/** Phase 15: `pxgraph font --format web` 出力の *.font.json と完全互換のビットマップフォント定義。 */
export interface PxBitmapFontGlyph {
  codePoint: number;
  x: number;
  y: number;
  w: number;
  h: number;
  xoffset: number;
  yoffset: number;
  xadvance: number;
}

export interface PxBitmapFontData {
  version: 1;
  name: string;
  font: string;
  image: string;
  atlasWidth: number;
  atlasHeight: number;
  glyphHeight: number;
  lineHeight: number;
  base: number;
  letterSpacing: number;
  scale: number;
  shortcodes?: Readonly<Record<string, string>>;
  glyphs: Readonly<Record<string, PxBitmapFontGlyph>>;
}

export interface PxBitmapFontDrawOptions {
  /** 整数拡大倍率（既定 1）。 */
  scale?: number;
  /** 水平揃え（既定 "left"）。 */
  align?: "left" | "center" | "right";
  /** 追加文字間隔（px、既定 0）。 */
  extraSpacing?: number;
  /** 行間上書き（px）。 */
  lineHeight?: number;
  /** 表示文字数上限（RPG タイプライター会話送り用）。 */
  maxChars?: number;
  /** オプションの文字色ティント（白地アトラス向け CSS 色文字列）。 */
  tint?: string;
}

/** Phase 16: `pxgraph dev` Live HMR 更新通知ペイロード。 */
export interface PxHmrAssetEvent {
  name: string;
  hash: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  sheetUrl: string;
  normalUrl?: string;
  emissiveUrl?: string;
  specularUrl?: string;
}

export interface PxHmrLoadedChannels {
  sheet: HTMLImageElement;
  normal?: HTMLImageElement;
  emissive?: HTMLImageElement;
  specular?: HTMLImageElement;
}
