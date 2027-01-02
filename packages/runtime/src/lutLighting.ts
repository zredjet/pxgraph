// @pxgraph/runtime: PxLutLightingRenderer — R2 色面単位パレット LUT 段照明ランタイム（ゼロ依存）。
// CPU 純粋関数 `applyPxLutLightingCpu`（Node / Vitest 検証可能・コアと完全画素一致）と、
// WebGL2 `texelFetch` (`GL_NEAREST`, 非プリマルチプライ RGBA8) + Canvas2D フォールバックを提供する。

export interface PxLutLightingOptions {
  /** 索引画像のパレット色数（lutTexture の幅、2..255）。 */
  paletteSize: number;
  /** 光源ファミリ数。 */
  familyCount: number;
  /** 光量バンド数。 */
  bandCount: number;
  /** 任意の実行時ファミリ全体オーバーライド（-1 または未指定で索引画像 G チャンネルの値を使用）。 */
  familyOverride?: number;
  /** 任意の実行時バンド全体シフト（例: -1 で暗転、+1 で閃光）。 */
  bandOffset?: number;
}

function normalizeLutParams(
  options: PxLutLightingOptions,
  runtimeOverride?: { familyOverride?: number; bandOffset?: number },
): { pSize: number; fCount: number; bCount: number; famOv: number; bandOff: number } {
  const pSize = Math.max(1, Math.floor(Number.isFinite(options.paletteSize) ? options.paletteSize : 1));
  const fCount = Math.max(1, Math.floor(Number.isFinite(options.familyCount) ? options.familyCount : 1));
  const bCount = Math.max(1, Math.floor(Number.isFinite(options.bandCount) ? options.bandCount : 1));
  const rawFam = runtimeOverride?.familyOverride ?? options.familyOverride;
  const famOv = rawFam !== undefined && Number.isFinite(rawFam) && rawFam >= 0 ? Math.floor(rawFam) : -1;
  const rawBand = runtimeOverride?.bandOffset ?? options.bandOffset;
  const bandOff = rawBand !== undefined && Number.isFinite(rawBand) ? Math.round(rawBand) : 0;
  return { pSize, fCount, bCount, famOv, bandOff };
}

/**
 * 純粋 CPU パレット LUT 解決（ベイク済み索引画像 R=baseIdx, G=familyIdx(255=自発光アイデンティティ行),
 * B=bandIdx, A=255/0 から LUT テクスチャ [x=baseIdx, y=familyIdx * bandCount + bandIdx] を整数参照する）。
 * Node / Vitest で DOM なしにコア出力との 1px 完全一致を検証できる。
 */
export function applyPxLutLightingCpu(
  indexedRgba: Uint8Array,
  lutRgba: Uint8Array,
  width: number,
  height: number,
  options: PxLutLightingOptions,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const { pSize, fCount, bCount, famOv, bandOff } = normalizeLutParams(options);
  const lutH = Math.max(1, Math.floor(lutRgba.length / (pSize * 4)));
  const hasIdentityRow = lutH > fCount * bCount;
  const identityRowY = fCount * bCount;

  for (let i = 0; i < width * height; i++) {
    const p4 = i * 4;
    const a = indexedRgba[p4 + 3]!;
    if (a === 0) continue;
    const baseIdx = Math.max(0, Math.min(pSize - 1, indexedRgba[p4]!));
    const rawFam = indexedRgba[p4 + 1]!;
    let lutY: number;
    if (rawFam === 255 && hasIdentityRow) {
      // 自発光画素: アイデンティティ行を参照（familyOverride / bandOffset の影響を受けない）
      lutY = identityRowY;
    } else {
      const famIdx = Math.max(0, Math.min(fCount - 1, famOv >= 0 ? famOv : rawFam));
      const bandIdx = Math.max(0, Math.min(bCount - 1, indexedRgba[p4 + 2]! + bandOff));
      lutY = Math.min(lutH - 1, famIdx * bCount + bandIdx);
    }
    const lp4 = (lutY * pSize + baseIdx) * 4;
    out[p4] = lutRgba[lp4]!;
    out[p4 + 1] = lutRgba[lp4 + 1]!;
    out[p4 + 2] = lutRgba[lp4 + 2]!;
    out[p4 + 3] = 255;
  }
  return out;
}

const VERT_LUT_SRC = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[](vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(-1.0, 1.0), vec2(1.0, 1.0));
void main() {
  gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0);
}`;

const FRAG_LUT_SRC = `#version 300 es
precision highp float;
out vec4 outColor;
uniform sampler2D uIndexed;
uniform sampler2D uLut;
uniform ivec2 uSize;
uniform int uPaletteSize;
uniform int uFamilyCount;
uniform int uBandCount;
uniform int uLutHeight;
uniform int uFamilyOverride;
uniform int uBandOffset;

void main() {
  ivec2 px = ivec2(int(gl_FragCoord.x), uSize.y - 1 - int(gl_FragCoord.y));
  vec4 idxTex = texelFetch(uIndexed, px, 0);
  if (idxTex.a < 0.5 / 255.0) {
    outColor = vec4(0.0);
    return;
  }
  int baseIdx = clamp(int(floor(idxTex.r * 255.0 + 0.5)), 0, uPaletteSize - 1);
  int rawFam = int(floor(idxTex.g * 255.0 + 0.5));
  int idRow = uFamilyCount * uBandCount;
  int lutY;
  if (rawFam == 255 && uLutHeight > idRow) {
    lutY = idRow;
  } else {
    int famRaw = uFamilyOverride >= 0 ? uFamilyOverride : rawFam;
    int famIdx = clamp(famRaw, 0, uFamilyCount - 1);
    int bandIdx = clamp(int(floor(idxTex.b * 255.0 + 0.5)) + uBandOffset, 0, uBandCount - 1);
    lutY = clamp(famIdx * uBandCount + bandIdx, 0, uLutHeight - 1);
  }
  vec4 col = texelFetch(uLut, ivec2(baseIdx, lutY), 0);
  outColor = vec4(col.rgb, 1.0);
}`;

export interface PxLutCanvasRendererOptions extends PxLutLightingOptions {
  canvas?: HTMLCanvasElement;
  forceCpu?: boolean;
}

/**
 * ブラウザ向け WebGL2 (`texelFetch` + `GL_NEAREST` + 非プリマルチプライ) パレット LUT レンダラ。
 * WebGL2 不可または forceCpu=true 時は `applyPxLutLightingCpu` の Canvas2D フォールバックで同一結果を描画する。
 */
export class PxLutLightingRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly backend: "webgl2" | "canvas2d";
  private gl: WebGL2RenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private program: WebGLProgram | null = null;
  private texIndexed: WebGLTexture | null = null;
  private texLut: WebGLTexture | null = null;

  constructor(private readonly opts: PxLutCanvasRendererOptions) {
    let canvas = opts.canvas ?? document.createElement("canvas");
    if (!opts.forceCpu) {
      let gl: WebGL2RenderingContext | null = null;
      try {
        gl = canvas.getContext("webgl2", { premultipliedAlpha: false, antialias: false });
      } catch {
        gl = null;
      }
      if (gl && this.initWebGL2(gl)) {
        this.canvas = canvas;
        this.gl = gl;
        this.backend = "webgl2";
        return;
      }
      // 内部生成 canvas が WebGL2 取得後に init 失敗した場合、ロック済み canvas を破棄して 2D 用を新規作成
      if (gl && !opts.canvas && typeof document !== "undefined") {
        canvas = document.createElement("canvas");
      }
    }
    this.canvas = canvas;
    this.ctx2d = this.canvas.getContext("2d");
    this.backend = "canvas2d";
  }

  private initWebGL2(gl: WebGL2RenderingContext): boolean {
    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT_LUT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_LUT_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return false;
    }
    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return false;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return false;
    }
    const texIdx = this.createNearestTex(gl);
    const texLut = this.createNearestTex(gl);
    if (!texIdx || !texLut) {
      if (texIdx) gl.deleteTexture(texIdx);
      if (texLut) gl.deleteTexture(texLut);
      gl.deleteProgram(prog);
      return false;
    }
    this.program = prog;
    this.texIndexed = texIdx;
    this.texLut = texLut;
    return true;
  }

  private createNearestTex(gl: WebGL2RenderingContext): WebGLTexture | null {
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  render(
    indexedRgba: Uint8Array,
    lutRgba: Uint8Array,
    width: number,
    height: number,
    runtimeOverride?: { familyOverride?: number; bandOffset?: number },
  ): void {
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    const { pSize, fCount, bCount, famOv, bandOff } = normalizeLutParams(this.opts, runtimeOverride);
    const lutH = Math.max(1, Math.floor(lutRgba.length / (pSize * 4)));

    if (this.gl && this.program && this.texIndexed && this.texLut) {
      const gl = this.gl;
      gl.viewport(0, 0, width, height);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texIndexed);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, indexedRgba);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.texLut);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, pSize, lutH, 0, gl.RGBA, gl.UNSIGNED_BYTE, lutRgba);

      gl.useProgram(this.program);
      gl.uniform1i(gl.getUniformLocation(this.program, "uIndexed"), 0);
      gl.uniform1i(gl.getUniformLocation(this.program, "uLut"), 1);
      gl.uniform2i(gl.getUniformLocation(this.program, "uSize"), width, height);
      gl.uniform1i(gl.getUniformLocation(this.program, "uPaletteSize"), pSize);
      gl.uniform1i(gl.getUniformLocation(this.program, "uFamilyCount"), fCount);
      gl.uniform1i(gl.getUniformLocation(this.program, "uBandCount"), bCount);
      gl.uniform1i(gl.getUniformLocation(this.program, "uLutHeight"), lutH);
      gl.uniform1i(gl.getUniformLocation(this.program, "uFamilyOverride"), famOv);
      gl.uniform1i(gl.getUniformLocation(this.program, "uBandOffset"), bandOff);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return;
    }

    if (this.ctx2d) {
      const pixels = applyPxLutLightingCpu(indexedRgba, lutRgba, width, height, {
        paletteSize: pSize,
        familyCount: fCount,
        bandCount: bCount,
        familyOverride: famOv,
        bandOffset: bandOff,
      });
      const img = this.ctx2d.createImageData(width, height);
      img.data.set(pixels);
      this.ctx2d.putImageData(img, 0, 0);
    }
  }

  dispose(): void {
    if (this.gl) {
      if (this.texIndexed) this.gl.deleteTexture(this.texIndexed);
      if (this.texLut) this.gl.deleteTexture(this.texLut);
      if (this.program) this.gl.deleteProgram(this.program);
      this.texIndexed = null;
      this.texLut = null;
      this.program = null;
      this.gl = null;
    }
    this.ctx2d = null;
  }
}
