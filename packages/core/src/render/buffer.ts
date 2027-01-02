// CPU 整数グリッド用ピクセルバッファとドット絵プリミティブ（SPEC 9 章）。
// 純粋な TypeScript。Node でもブラウザでも同じ結果（ビット完全一致）になる。

import { posMod } from "../graph/hash";
import type { HeightProfile, Point2D, Rgba } from "../graph/types";

export const BAYER_2X2: readonly number[] = [
  0 / 4, 2 / 4,
  3 / 4, 1 / 4,
];

export const BAYER_4X4: readonly number[] = [
  0 / 16,  8 / 16,  2 / 16, 10 / 16,
  12 / 16, 4 / 16, 14 / 16,  6 / 16,
  3 / 16, 11 / 16,  1 / 16,  9 / 16,
  15 / 16, 7 / 16, 13 / 16,  5 / 16,
];

/** Phase 18: Ulichney Void-and-Cluster 16×16 周期ブルーノイズ行列（0..255）。機械的格子臭ゼロの有機点描。 */
export const BLUE_NOISE_16X16: readonly number[] = [
  239, 196, 142, 252, 121, 185,   3, 172,  85, 156, 120,  79,  43, 222, 167, 136,
  106, 157,   9,  59, 212,  78, 231, 129, 204, 240,  22, 213, 139,  94, 193,  13,
  230,  74, 203,  96, 162,  38, 109,  54,  15,  99,  66, 180,   1, 238,  69,  47,
  176,  31, 130, 236,  20, 138, 245, 190, 164, 141, 198, 112,  53, 152, 122, 206,
  146, 110, 189,  51, 173, 215,  88,  32,  73, 229,  39, 248, 170, 220,  17,  89,
   62,   4, 244,  83, 115,   8, 155, 123, 205,   7, 127,  80,  27, 101, 191, 253,
  168, 217, 151,  34, 226, 195,  63, 254, 178,  93, 158, 210, 145,  67, 133,  42,
   77, 125,  97, 177,  71, 134,  41, 104,  26,  60, 241,  45, 186, 237,  19, 225,
  200,  12,  49, 211,  16, 235, 169, 214, 143, 192, 107,  10,  86, 118, 159, 105,
  144, 182, 250, 108, 154,  84, 117,   0,  75, 227, 131, 219, 174,  56, 208,  37,
  234,  65, 135,  33, 197,  52, 243, 187,  36, 163,  50,  28, 148, 251,   2,  82,
  165,  21,  92, 175, 221,  18, 149,  95, 124, 249,  90, 199,  68, 102, 188, 119,
   46, 202, 242, 114,  76, 128, 224,  61, 207,  23, 153, 116, 233,  40, 140, 223,
   98, 150,   5,  57, 161,  35, 181,  11, 166,  72, 184,   6, 209, 171,  14,  70,
  218, 126, 179, 228, 201,  91, 247, 111, 137, 232, 100,  55, 132,  87, 246, 183,
   29,  81,  44, 103,  24, 147,  64, 216,  48,  30, 194, 255, 160,  25, 113,  58,
];

/** Phase 18: 45度 `/` 版画斜線ハッチング（25% で 4px 間隔、50% で 2px 間隔の連続斜線）。 */
export const HATCH45_4X4: readonly number[] = [
   0 / 16,  8 / 16,  4 / 16, 12 / 16,
  10 / 16,  6 / 16, 14 / 16,  1 / 16,
   5 / 16, 13 / 16,  2 / 16,  9 / 16,
  15 / 16,  3 / 16, 11 / 16,  7 / 16,
];

/** Phase 18: 135度 `\` 版画斜線ハッチング（HATCH45 の水平反転）。 */
export const HATCH135_4X4: readonly number[] = [
  12 / 16,  4 / 16,  8 / 16,  0 / 16,
   1 / 16, 14 / 16,  6 / 16, 10 / 16,
   9 / 16,  2 / 16, 13 / 16,  5 / 16,
   7 / 16, 11 / 16,  3 / 16, 15 / 16,
];

/** Phase 18: ゴシック・銅版画クロスハッチング（25% `/` → 50% `#` 格子 → 75% 密彫り）。 */
export const CROSSHATCH_4X4: readonly number[] = [
   0 / 16,  8 / 16,  6 / 16, 12 / 16,
  13 / 16,  4 / 16,  9 / 16,  1 / 16,
   7 / 16, 10 / 16,  2 / 16, 14 / 16,
  11 / 16,  3 / 16, 15 / 16,  5 / 16,
];

/** Phase 18: 印刷ハーフトーン（4×4 中央から円形に成長する網点）。 */
export const HALFTONE_4X4: readonly number[] = [
  12 / 16,  5 / 16,  6 / 16, 13 / 16,
   4 / 16,  0 / 16,  1 / 16,  7 / 16,
   8 / 16,  2 / 16,  3 / 16,  9 / 16,
  14 / 16, 10 / 16, 11 / 16, 15 / 16,
];

/** Phase 18: 水平スキャンライン／版画横線ディザ。 */
export const SCANLINE_4X4: readonly number[] = [
   0 / 16,  4 / 16,  2 / 16,  6 / 16,
   8 / 16, 12 / 16, 10 / 16, 14 / 16,
   1 / 16,  5 / 16,  3 / 16,  7 / 16,
   9 / 16, 13 / 16, 11 / 16, 15 / 16,
];

export const DITHER_MODES = [
  "none",
  "bayer2",
  "bayer4",
  "checker",
  "blueNoise",
  "hatch45",
  "hatch135",
  "crosshatch",
  "halftone",
  "scanline",
] as const;

export const ACTIVE_DITHER_MODES = [
  "bayer4",
  "bayer2",
  "checker",
  "blueNoise",
  "hatch45",
  "hatch135",
  "crosshatch",
  "halftone",
  "scanline",
] as const;

export type DitherMode = (typeof DITHER_MODES)[number];

export function bayerThreshold(mode: "none" | "bayer2" | "bayer4", x: number, y: number): number {
  if (mode === "bayer2") {
    return BAYER_2X2[(posMod(y, 2) << 1) | posMod(x, 2)]! - 0.375;
  }
  if (mode === "bayer4") {
    return BAYER_4X4[(posMod(y, 4) << 2) | posMod(x, 4)]! - 0.46875;
  }
  return 0;
}

/** Phase 18: 全 10 種の共通ディザしきい値関数（-0.5..+0.5 中心。bayer2/bayer4/checker は旧実装と 0 バイト完全互換）。 */
export function ditherThreshold(mode: DitherMode, x: number, y: number): number {
  if (mode === "none") return 0;
  if (mode === "bayer2") {
    return BAYER_2X2[(posMod(y, 2) << 1) | posMod(x, 2)]! - 0.375;
  }
  if (mode === "bayer4") {
    return BAYER_4X4[(posMod(y, 4) << 2) | posMod(x, 4)]! - 0.46875;
  }
  if (mode === "checker") {
    return posMod(x + y, 2) === 0 ? -0.25 : 0.25;
  }
  if (mode === "blueNoise") {
    return BLUE_NOISE_16X16[(posMod(y, 16) << 4) | posMod(x, 16)]! / 256 - 0.498046875;
  }
  const idx4 = (posMod(y, 4) << 2) | posMod(x, 4);
  if (mode === "hatch45") return HATCH45_4X4[idx4]! - 0.46875;
  if (mode === "hatch135") return HATCH135_4X4[idx4]! - 0.46875;
  if (mode === "crosshatch") return CROSSHATCH_4X4[idx4]! - 0.46875;
  if (mode === "halftone") return HALFTONE_4X4[idx4]! - 0.46875;
  return SCANLINE_4X4[idx4]! - 0.46875;
}

export const FLAG_SHADOW = 1;

export class PixelBuffer {
  readonly width: number;
  readonly height: number;
  /** ストレートアルファ RGBA8888（長さ = width * height * 4）。 */
  readonly rgba: Uint8Array;
  /** 1 始まりのランプ ID（0 = ランプなし / 明示色。長さ = width * height）。 */
  readonly rampId: Uint16Array;
  /** 疑似表面高さ 0..255（pixel.shade の法線勾配に使う）。 */
  readonly heightMap: Uint8Array;
  /** パーツ識別 ID（composite.layers の castShadow や境界判定に使う）。 */
  readonly layerId: Uint16Array;
  /** 画素属性フラグ（FLAG_SHADOW 等）。 */
  readonly flags: Uint8Array;
  /** Phase 9 HD-2D 自発光強度 0..255（*.emissive.png 出力用）。 */
  readonly emissiveMap: Uint8Array;
  /** Phase 9 HD-2D スペキュラ/光沢強度 0..255（*.specular.png 出力用）。 */
  readonly specularMap: Uint8Array;
  /** Phase 14 実 3D 法線オーバーライド（draw.voxel 等の厳密タンジェント法線 RGBA8888、遅延確保）。 */
  normalOverride: Uint8Array | null = null;
  /** R1 遅延表面チャンネル: グラフ内安定部位 ID（layerId とは独立・未利用時 null で 0 バイト互換）。 */
  partId: Uint16Array | null = null;
  /** R1 遅延表面チャンネル: 材質 ID（SHADE_MATERIAL_TO_ID、0=未設定）。 */
  materialId: Uint8Array | null = null;
  /** R1 遅延表面チャンネル: ランプ内 1 始まり段数（Uint16 で 256 段超も対応、0=未設定/非ランプ再着色）。 */
  rampStep: Uint16Array | null = null;
  /** R1 遅延表面チャンネル: 部位 BBox 正規化 UV（0..65535、512px キャンバスもオーバーフローなし）。 */
  surfaceU: Uint16Array | null = null;
  surfaceV: Uint16Array | null = null;
  /** R1 遅延表面チャンネル: 意味特徴 ID（0=なし）。 */
  featureId: Uint16Array | null = null;
  /** R1 遅延表面チャンネル: 決定由来コード（PROVENANCE_CODE）。 */
  provenance: Uint8Array | null = null;
  /** R1 遅延表面メタ: partId -> 部位名マップ。 */
  partNames: Map<number, string> | null = null;
  /** オートタイル等のセル分割サイズ（0 = 画像全体で連続サンプリング、>0 = セル境界でクランプ）。 */
  cellSize = 0;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    const n = width * height;
    this.rgba = new Uint8Array(n * 4);
    this.rampId = new Uint16Array(n);
    this.heightMap = new Uint8Array(n);
    this.layerId = new Uint16Array(n);
    this.flags = new Uint8Array(n);
    this.emissiveMap = new Uint8Array(n);
    this.specularMap = new Uint8Array(n);
  }

  ensureNormalOverride(): Uint8Array {
    if (!this.normalOverride) {
      this.normalOverride = new Uint8Array(this.width * this.height * 4);
    }
    return this.normalOverride;
  }

  hasSurfaceChannels(): boolean {
    return (
      this.partId !== null ||
      this.materialId !== null ||
      this.rampStep !== null ||
      this.surfaceU !== null ||
      this.surfaceV !== null ||
      this.featureId !== null ||
      this.provenance !== null ||
      this.partNames !== null
    );
  }

  ensureSurfaceChannels(): void {
    const n = this.width * this.height;
    if (!this.partId) this.partId = new Uint16Array(n);
    if (!this.materialId) this.materialId = new Uint8Array(n);
    if (!this.rampStep) this.rampStep = new Uint16Array(n);
    if (!this.surfaceU) this.surfaceU = new Uint16Array(n);
    if (!this.surfaceV) this.surfaceV = new Uint16Array(n);
    if (!this.featureId) this.featureId = new Uint16Array(n);
    if (!this.provenance) this.provenance = new Uint8Array(n);
    if (!this.partNames) this.partNames = new Map();
  }

  copyPartNamesFrom(src: PixelBuffer): void {
    if (!src.partNames || src.partNames.size === 0) return;
    if (!this.partNames) this.partNames = new Map();
    for (const [id, name] of src.partNames) {
      if (!this.partNames.has(id)) this.partNames.set(id, name);
    }
  }

  clearSurfacePixel(idx: number): void {
    if (this.partId) this.partId[idx] = 0;
    if (this.materialId) this.materialId[idx] = 0;
    if (this.rampStep) this.rampStep[idx] = 0;
    if (this.surfaceU) this.surfaceU[idx] = 0;
    if (this.surfaceV) this.surfaceV[idx] = 0;
    if (this.featureId) this.featureId[idx] = 0;
    if (this.provenance) this.provenance[idx] = 0;
  }

  copySurfaceMetaFrom(src: PixelBuffer, sIdx: number, dIdx: number): void {
    if (!src.hasSurfaceChannels()) {
      if (this.hasSurfaceChannels()) this.clearSurfacePixel(dIdx);
      return;
    }
    const n = this.width * this.height;
    if (src.partId) {
      if (!this.partId) this.partId = new Uint16Array(n);
      this.partId[dIdx] = src.partId[sIdx]!;
    } else if (this.partId) {
      this.partId[dIdx] = 0;
    }
    if (src.materialId) {
      if (!this.materialId) this.materialId = new Uint8Array(n);
      this.materialId[dIdx] = src.materialId[sIdx]!;
    } else if (this.materialId) {
      this.materialId[dIdx] = 0;
    }
    if (src.rampStep) {
      if (!this.rampStep) this.rampStep = new Uint16Array(n);
      this.rampStep[dIdx] = src.rampStep[sIdx]!;
    } else if (this.rampStep) {
      this.rampStep[dIdx] = 0;
    }
    if (src.surfaceU) {
      if (!this.surfaceU) this.surfaceU = new Uint16Array(n);
      this.surfaceU[dIdx] = src.surfaceU[sIdx]!;
    } else if (this.surfaceU) {
      this.surfaceU[dIdx] = 0;
    }
    if (src.surfaceV) {
      if (!this.surfaceV) this.surfaceV = new Uint16Array(n);
      this.surfaceV[dIdx] = src.surfaceV[sIdx]!;
    } else if (this.surfaceV) {
      this.surfaceV[dIdx] = 0;
    }
    if (src.featureId) {
      if (!this.featureId) this.featureId = new Uint16Array(n);
      this.featureId[dIdx] = src.featureId[sIdx]!;
    } else if (this.featureId) {
      this.featureId[dIdx] = 0;
    }
    if (src.provenance) {
      if (!this.provenance) this.provenance = new Uint8Array(n);
      this.provenance[dIdx] = src.provenance[sIdx]!;
    } else if (this.provenance) {
      this.provenance[dIdx] = 0;
    }
    if (src.partNames && src.partNames.size > 0) {
      if (!this.partNames) {
        this.partNames = new Map(src.partNames);
      } else {
        const pid = src.partId ? src.partId[sIdx]! : 0;
        if (pid > 0 && !this.partNames.has(pid)) {
          const pname = src.partNames.get(pid);
          if (pname !== undefined) this.partNames.set(pid, pname);
        }
      }
    }
  }

  /** 1 画素の RGBA＋全メタチャンネルを一括コピーする（プロキシ・破断・シーン接点合成用）。 */
  copyPixelFullFrom(src: PixelBuffer, sIdx: number, dIdx: number, flipNormalX = false): void {
    const sp = sIdx * 4;
    const dp = dIdx * 4;
    this.rgba[dp] = src.rgba[sp]!;
    this.rgba[dp + 1] = src.rgba[sp + 1]!;
    this.rgba[dp + 2] = src.rgba[sp + 2]!;
    this.rgba[dp + 3] = src.rgba[sp + 3]!;
    this.copyPixelAllMetaFrom(src, sIdx, dIdx, flipNormalX);
  }

  /** 1 画素の全メタチャンネル（6 基本 ch + normalOverride + 遅延表面 ch）を統一転送する。 */
  copyPixelAllMetaFrom(src: PixelBuffer, sIdx: number, dIdx: number, flipNormalX = false): void {
    this.rampId[dIdx] = src.rampId[sIdx]!;
    this.heightMap[dIdx] = src.heightMap[sIdx]!;
    this.layerId[dIdx] = src.layerId[sIdx]!;
    this.flags[dIdx] = src.flags[sIdx]!;
    this.emissiveMap[dIdx] = src.emissiveMap[sIdx]!;
    this.specularMap[dIdx] = src.specularMap[sIdx]!;
    if (src.normalOverride !== null) {
      const sp = sIdx * 4;
      const dp = dIdx * 4;
      if (src.normalOverride[sp + 3]! > 0) {
        const dstNorm = this.ensureNormalOverride();
        const nr = src.normalOverride[sp]!;
        dstNorm[dp] = flipNormalX ? 255 - nr : nr;
        dstNorm[dp + 1] = src.normalOverride[sp + 1]!;
        dstNorm[dp + 2] = src.normalOverride[sp + 2]!;
        dstNorm[dp + 3] = src.normalOverride[sp + 3]!;
      } else if (this.normalOverride !== null) {
        this.normalOverride[dp] = 0;
        this.normalOverride[dp + 1] = 0;
        this.normalOverride[dp + 2] = 0;
        this.normalOverride[dp + 3] = 0;
      }
    } else if (this.normalOverride !== null) {
      const dp = dIdx * 4;
      this.normalOverride[dp] = 0;
      this.normalOverride[dp + 1] = 0;
      this.normalOverride[dp + 2] = 0;
      this.normalOverride[dp + 3] = 0;
    }
    this.copySurfaceMetaFrom(src, sIdx, dIdx);
  }

  setNormalOverride(x: number, y: number, nx: number, ny: number, nz: number): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return;
    const buf = this.ensureNormalOverride();
    const len = Math.hypot(nx, ny, nz) || 1;
    const p = (iy * this.width + ix) * 4;
    buf[p] = Math.max(0, Math.min(255, Math.round(((nx / len) * 0.5 + 0.5) * 255)));
    buf[p + 1] = Math.max(0, Math.min(255, Math.round(((ny / len) * 0.5 + 0.5) * 255)));
    buf[p + 2] = Math.max(0, Math.min(255, Math.round(((nz / len) * 0.5 + 0.5) * 255)));
    buf[p + 3] = 255;
  }

  clone(): PixelBuffer {
    const copy = new PixelBuffer(this.width, this.height);
    copy.rgba.set(this.rgba);
    copy.rampId.set(this.rampId);
    copy.heightMap.set(this.heightMap);
    copy.layerId.set(this.layerId);
    copy.flags.set(this.flags);
    copy.emissiveMap.set(this.emissiveMap);
    copy.specularMap.set(this.specularMap);
    if (this.normalOverride) {
      copy.normalOverride = new Uint8Array(this.normalOverride);
    }
    if (this.partId) copy.partId = new Uint16Array(this.partId);
    if (this.materialId) copy.materialId = new Uint8Array(this.materialId);
    if (this.rampStep) copy.rampStep = new Uint16Array(this.rampStep);
    if (this.surfaceU) copy.surfaceU = new Uint16Array(this.surfaceU);
    if (this.surfaceV) copy.surfaceV = new Uint16Array(this.surfaceV);
    if (this.featureId) copy.featureId = new Uint16Array(this.featureId);
    if (this.provenance) copy.provenance = new Uint8Array(this.provenance);
    if (this.partNames) copy.partNames = new Map(this.partNames);
    copy.cellSize = this.cellSize;
    return copy;
  }

  private resolveCoord(x: number, y: number, wrap: boolean): [number, number] | null {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (wrap) {
      return [posMod(ix, this.width), posMod(iy, this.height)];
    }
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return null;
    return [ix, iy];
  }

  setPixel(
    x: number,
    y: number,
    color: Rgba,
    rampId = 0,
    heightVal = 128,
    layerId = 1,
    wrap = false,
    flags = 0,
  ): void {
    const c = this.resolveCoord(x, y, wrap);
    if (!c) return;
    const idx = c[1] * this.width + c[0];
    const p = idx * 4;
    this.rgba[p] = color[0];
    this.rgba[p + 1] = color[1];
    this.rgba[p + 2] = color[2];
    this.rgba[p + 3] = color[3];
    if (color[3] === 0) {
      this.rampId[idx] = 0;
      this.heightMap[idx] = 0;
      this.layerId[idx] = 0;
      this.flags[idx] = 0;
      this.emissiveMap[idx] = 0;
      this.specularMap[idx] = 0;
      this.clearSurfacePixel(idx);
    } else {
      this.rampId[idx] = rampId;
      this.heightMap[idx] = Math.max(0, Math.min(255, Math.round(heightVal)));
      this.layerId[idx] = layerId;
      this.flags[idx] = flags;
    }
  }

  clearPixel(x: number, y: number, wrap = false): void {
    const c = this.resolveCoord(x, y, wrap);
    if (!c) return;
    const idx = c[1] * this.width + c[0];
    const p = idx * 4;
    this.rgba[p] = 0;
    this.rgba[p + 1] = 0;
    this.rgba[p + 2] = 0;
    this.rgba[p + 3] = 0;
    this.rampId[idx] = 0;
    this.heightMap[idx] = 0;
    this.layerId[idx] = 0;
    this.flags[idx] = 0;
    this.emissiveMap[idx] = 0;
    this.specularMap[idx] = 0;
    this.clearSurfacePixel(idx);
  }

  getAlpha(x: number, y: number, wrap = false): number {
    const c = this.resolveCoord(x, y, wrap);
    if (!c) return 0;
    return this.rgba[(c[1] * this.width + c[0]) * 4 + 3]!;
  }

  getRgba(x: number, y: number, wrap = false): Rgba {
    const c = this.resolveCoord(x, y, wrap);
    if (!c) return [0, 0, 0, 0];
    const p = (c[1] * this.width + c[0]) * 4;
    return [this.rgba[p]!, this.rgba[p + 1]!, this.rgba[p + 2]!, this.rgba[p + 3]!];
  }

  /** ブレゼンハム直線（1px ピクセルパーフェクト）。 */
  drawBresenhamLine(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    plot: (x: number, y: number, stepIndex: number, totalSteps: number) => void,
  ): void {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx - dy;
    const total = Math.max(dx, dy);
    let step = 0;
    for (;;) {
      plot(ix0, iy0, step, total);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        ix0 += sx;
      }
      if (e2 < dx) {
        err += dx;
        iy0 += sy;
      }
      step++;
    }
  }
}

/** 矩形・楕円などの正規化ローカル座標 (nx, ny in [-1..1]) から高さ 0..255 を計算する。 */
export function computeProfileHeight(
  profile: HeightProfile,
  nx: number,
  ny: number,
  edgeDistPx: number,
  bevelPx: number,
  baseHeight: number,
): number {
  const bh = Math.max(1, Math.min(255, Math.round(baseHeight)));
  switch (profile) {
    case "flat":
      return bh;
    case "dome": {
      const r2 = Math.min(1, nx * nx + ny * ny);
      const h = Math.sqrt(Math.max(0, 1 - r2));
      return Math.round(bh * (0.2 + 0.8 * h));
    }
    case "bevel": {
      const bv = Math.max(1, bevelPx);
      const f = Math.min(1, (edgeDistPx + 0.5) / bv);
      return Math.round(bh * (0.25 + 0.75 * f));
    }
    case "ridge": {
      // 中央軸（x=0 または y=0 のうち狭い方）で最大、端へ向かって落ちる屋根形
      const d = Math.min(Math.abs(nx), Math.abs(ny));
      const f = Math.max(0, 1 - d);
      return Math.round(bh * (0.18 + 0.82 * f));
    }
    case "cylinderH": {
      // 横向きの円柱（上下方向に丸み）
      const y2 = Math.min(1, ny * ny);
      const h = Math.sqrt(Math.max(0, 1 - y2));
      return Math.round(bh * (0.2 + 0.8 * h));
    }
    case "cylinderV": {
      // 縦向きの円柱（左右方向に丸み）
      const x2 = Math.min(1, nx * nx);
      const h = Math.sqrt(Math.max(0, 1 - x2));
      return Math.round(bh * (0.2 + 0.8 * h));
    }
  }
}

/** 点 (px, py) と線分 (ax, ay)-(bx, by) の最短距離と、線分上の位置 t (0..1) を返す。 */
export function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { dist: number; t: number } {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const len2 = vx * vx + vy * vy;
  if (len2 === 0) return { dist: Math.hypot(wx, wy), t: 0 };
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2));
  const cx = ax + vx * t;
  const cy = ay + vy * t;
  return { dist: Math.hypot(px - cx, py - cy), t };
}

/** 多角形の内包判定（偶数奇数規則）。 */
export function pointInPolygon(px: number, py: number, points: readonly Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i]!.x;
    const yi = points[i]!.y;
    const xj = points[j]!.x;
    const yj = points[j]!.y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** ランプから tone (0..1) に対応する色を取り出す。 */
export function pickRampTone(colors: readonly Rgba[], tone: number): Rgba {
  if (colors.length === 0) return [255, 255, 255, 255];
  const clamped = Math.max(0, Math.min(1, tone));
  const idx = Math.min(colors.length - 1, Math.round(clamped * (colors.length - 1)));
  return colors[idx]!;
}
