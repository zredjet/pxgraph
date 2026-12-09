// @pxgraph/runtime: PxHD2DRenderer — WebGL2 4 チャンネル HD-2D 照明（自動 Canvas2D CPU フォールバック付き）。
// Albedo + Normal + Emissive + Specular + 最大 16 個の 2D 点光源 + クロスブルームをゼロ依存でリアルタイム描画する。

import { applyPxLook } from "./look";
import type { PxHD2DChannels, PxHD2DConfig, PxHD2DRenderOptions, PxImageSource, PxTimeOfDay } from "./types";

interface PresetVals {
  ambient: readonly [number, number, number];
  sunDir: readonly [number, number, number];
  sunColor: readonly [number, number, number];
  sunIntensity: number;
  lightBoost: number;
  bloomScale: number;
}

export const PX_TIME_OF_DAY_PRESETS: Readonly<Record<PxTimeOfDay, PresetVals>> = {
  day: {
    ambient: [0.76, 0.78, 0.84],
    sunDir: [-0.52, -0.62, 0.58],
    sunColor: [1.0, 0.96, 0.88],
    sunIntensity: 0.42,
    lightBoost: 0.55,
    bloomScale: 0.45,
  },
  sunset: {
    ambient: [0.54, 0.36, 0.44],
    sunDir: [-0.82, -0.32, 0.47],
    sunColor: [1.0, 0.60, 0.32],
    sunIntensity: 0.68,
    lightBoost: 0.95,
    bloomScale: 0.82,
  },
  twilight: {
    ambient: [0.30, 0.28, 0.48],
    sunDir: [-0.42, -0.58, 0.70],
    sunColor: [0.64, 0.56, 0.96],
    sunIntensity: 0.30,
    lightBoost: 1.18,
    bloomScale: 1.0,
  },
  midnight: {
    ambient: [0.16, 0.20, 0.36],
    sunDir: [0.35, -0.64, 0.68],
    sunColor: [0.48, 0.64, 0.98],
    sunIntensity: 0.24,
    lightBoost: 1.38,
    bloomScale: 1.25,
  },
};

function parseColorRgb01(col: string | readonly [number, number, number]): [number, number, number] {
  if (typeof col !== "string") return [col[0], col[1], col[2]];
  const h = col.replace(/^#/, "");
  if (h.length === 3) {
    return [
      parseInt(h[0]! + h[0]!, 16) / 255,
      parseInt(h[1]! + h[1]!, 16) / 255,
      parseInt(h[2]! + h[2]!, 16) / 255,
    ];
  }
  return [
    parseInt(h.slice(0, 2), 16) / 255 || 1,
    parseInt(h.slice(2, 4), 16) / 255 || 0.8,
    parseInt(h.slice(4, 6), 16) / 255 || 0.5,
  ];
}

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[](vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(-1.0, 1.0), vec2(1.0, 1.0));
const vec2 UV[4] = vec2[](vec2(0.0, 1.0), vec2(1.0, 1.0), vec2(0.0, 0.0), vec2(1.0, 0.0));
out vec2 vUv;
void main() {
  vUv = UV[gl_VertexID];
  gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uAlbedo;
uniform sampler2D uNormal;
uniform sampler2D uEmissive;
uniform sampler2D uSpecular;
uniform vec2 uSize;
uniform vec3 uAmbient;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uBloom;
uniform int uLightCount;
uniform vec4 uLightPosRad[16];
uniform vec4 uLightColInt[16];

void main() {
  vec4 alb = texture(uAlbedo, vUv);
  if (alb.a < 0.01) { outColor = vec4(0.0); return; }

  vec4 normTex = texture(uNormal, vUv);
  vec4 emTex = texture(uEmissive, vUv);
  vec4 spTex = texture(uSpecular, vUv);

  vec3 col = alb.rgb;
  if (normTex.a > 0.05) {
    vec3 n = normalize(vec3(normTex.r * 2.0 - 1.0, -(normTex.g * 2.0 - 1.0), max(0.05, normTex.b * 2.0 - 1.0)));
    float specStr = spTex.a > 0.05 ? spTex.r : 0.1;

    vec3 lightAcc = uAmbient;
    vec3 specAcc = vec3(0.0);

    vec3 sd = normalize(uSunDir);
    float sDot = max(0.0, dot(n, sd));
    lightAcc += uSunColor * (0.35 + 0.65 * sDot) * uSunIntensity;
    if (specStr > 0.14 && sDot > 0.0) {
      vec3 h = normalize(sd + vec3(0.0, 0.0, 1.0));
      specAcc += uSunColor * pow(max(0.0, dot(n, h)), 14.0) * specStr * uSunIntensity * 0.85;
    }

    vec2 px = vUv * uSize;
    for (int i = 0; i < 16; i++) {
      if (i >= uLightCount) break;
      vec4 lp = uLightPosRad[i];
      vec4 lc = uLightColInt[i];
      vec2 d2 = lp.xy - px;
      float dist = length(d2);
      if (dist >= lp.w) continue;
      float att = 1.0 - dist / lp.w;
      float fall = att * att * lc.a;
      vec3 ld = normalize(vec3(d2, lp.z));
      float ndl = max(0.0, dot(n, ld));
      lightAcc += lc.rgb * (0.32 + 0.68 * ndl) * fall;
      if (specStr > 0.14 && ndl > 0.0) {
        vec3 lh = normalize(ld + vec3(0.0, 0.0, 1.0));
        specAcc += lc.rgb * pow(max(0.0, dot(n, lh)), 12.0) * specStr * fall * 0.9;
      }
    }
    col = alb.rgb * lightAcc + specAcc;
  }

  if (emTex.a > 0.02) {
    col = max(col, emTex.rgb * 0.95) + emTex.rgb * emTex.a * 0.14;
  }

  if (uBloom > 0.01) {
    vec2 stepUv = 1.0 / uSize;
    vec3 bAcc = vec3(0.0);
    for (int oy = -2; oy <= 2; oy++) {
      for (int ox = -2; ox <= 2; ox++) {
        int man = abs(ox) + abs(oy);
        if (man == 0 || man > 3) continue;
        vec4 s = texture(uEmissive, vUv + vec2(float(ox), float(oy)) * stepUv);
        float wgt = (1.0 - float(man) / 4.0) * (ox == 0 || oy == 0 ? 1.15 : 0.72);
        bAcc += s.rgb * s.a * wgt;
      }
    }
    col += bAcc * uBloom * 0.16;
  }

  // ソフトトーンマップ
  col = mix(col, 1.0 - 0.12 / (col + 0.12) + 0.12, step(vec3(1.0), col));
  outColor = vec4(clamp(col, 0.0, 1.0), alb.a);
}`;

function makeTex(gl: WebGL2RenderingContext): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
  return t;
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) ?? "unknown shader error";
    gl.deleteShader(sh);
    throw new Error(log);
  }
  return sh;
}

function clamp255(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/**
 * ゼロ依存 HD-2D 4 チャンネル・リアルタイムレンダラ。
 * ブラウザで WebGL2 が使える場合は GPU フラグメントシェーダで描画し、
 * 非対応環境または `forceCpu: true` 時は同一アルゴリズムの Canvas2D CPU パスへ自動フォールバックする。
 */
export class PxHD2DRenderer {
  readonly width: number;
  readonly height: number;
  readonly backend: "webgl2" | "canvas2d";

  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext | null = null;
  private readonly ctx2d: CanvasRenderingContext2D | null = null;
  private readonly prog: WebGLProgram | null = null;
  private readonly tex: Record<"albedo" | "normal" | "emissive" | "specular", WebGLTexture> | null = null;
  private readonly scratchCanvas: HTMLCanvasElement;
  private readonly scratchCtx: CanvasRenderingContext2D;

  constructor(config: PxHD2DConfig) {
    this.canvas = config.canvas;
    this.width = config.width;
    this.height = config.height;
    this.canvas.width = config.width;
    this.canvas.height = config.height;

    this.scratchCanvas = document.createElement("canvas");
    this.scratchCanvas.width = config.width;
    this.scratchCanvas.height = config.height;
    this.scratchCtx = this.scratchCanvas.getContext("2d", { willReadFrequently: true })!;

    let gl: WebGL2RenderingContext | null = null;
    if (!config.forceCpu) {
      try {
        gl = this.canvas.getContext("webgl2", { premultipliedAlpha: false, preserveDrawingBuffer: true });
      } catch {
        gl = null;
      }
    }

    if (gl) {
      try {
        const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
        const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
        const prog = gl.createProgram()!;
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          throw new Error(gl.getProgramInfoLog(prog) ?? "link failed");
        }
        this.gl = gl;
        this.prog = prog;
        this.tex = {
          albedo: makeTex(gl),
          normal: makeTex(gl),
          emissive: makeTex(gl),
          specular: makeTex(gl),
        };
        this.backend = "webgl2";
        return;
      } catch {
        // WebGL2 初期化失敗時は Canvas2D へ安全フォールバック
      }
    }

    this.ctx2d = this.canvas.getContext("2d", { willReadFrequently: true })!;
    this.ctx2d.imageSmoothingEnabled = false;
    this.backend = "canvas2d";
  }

  private readSourceRgba(src: PxImageSource | null | undefined): Uint8ClampedArray | null {
    if (!src) return null;
    this.scratchCtx.clearRect(0, 0, this.width, this.height);
    this.scratchCtx.imageSmoothingEnabled = false;
    this.scratchCtx.drawImage(src, 0, 0, this.width, this.height);
    return this.scratchCtx.getImageData(0, 0, this.width, this.height).data;
  }

  /** Albedo / Normal / Emissive / Specular と点光源群を合成描画する。 */
  render(channels: PxHD2DChannels, options: PxHD2DRenderOptions = {}): void {
    const preset = PX_TIME_OF_DAY_PRESETS[options.preset ?? "twilight"];
    const amb = options.ambient ?? preset.ambient;
    const sunDir = options.sunDir ?? preset.sunDir;
    const sunCol = options.sunColor ?? preset.sunColor;
    const sunInt = options.sunIntensity ?? preset.sunIntensity;
    const bloom = (options.bloom ?? 0.65) * preset.bloomScale;
    const lights = (options.lights ?? []).slice(0, 16);

    if (this.gl && this.prog && this.tex && (!options.look || options.look === "none")) {
      this.renderWebGL2(channels, amb, sunDir, sunCol, sunInt, bloom, preset.lightBoost, lights);
      return;
    }

    // Canvas2D CPU パス（時代別ルック適用時や WebGL2 非対応環境）
    this.renderCpu(channels, amb, sunDir, sunCol, sunInt, bloom, preset.lightBoost, lights, options.look);
  }

  private renderWebGL2(
    channels: PxHD2DChannels,
    amb: readonly [number, number, number],
    sunDir: readonly [number, number, number],
    sunCol: readonly [number, number, number],
    sunInt: number,
    bloom: number,
    lightBoost: number,
    lights: readonly NonNullable<PxHD2DRenderOptions["lights"]>[number][],
  ): void {
    const gl = this.gl!;
    const prog = this.prog!;
    const tex = this.tex!;

    const upload = (unit: number, t: WebGLTexture, src: PxImageSource | null | undefined) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      if (src) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
      }
    };

    upload(0, tex.albedo, channels.albedo);
    upload(1, tex.normal, channels.normal);
    upload(2, tex.emissive, channels.emissive);
    upload(3, tex.specular, channels.specular);

    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog, "uAlbedo"), 0);
    gl.uniform1i(gl.getUniformLocation(prog, "uNormal"), 1);
    gl.uniform1i(gl.getUniformLocation(prog, "uEmissive"), 2);
    gl.uniform1i(gl.getUniformLocation(prog, "uSpecular"), 3);
    gl.uniform2f(gl.getUniformLocation(prog, "uSize"), this.width, this.height);
    gl.uniform3f(gl.getUniformLocation(prog, "uAmbient"), amb[0], amb[1], amb[2]);
    gl.uniform3f(gl.getUniformLocation(prog, "uSunDir"), sunDir[0], sunDir[1], sunDir[2]);
    gl.uniform3f(gl.getUniformLocation(prog, "uSunColor"), sunCol[0], sunCol[1], sunCol[2]);
    gl.uniform1f(gl.getUniformLocation(prog, "uSunIntensity"), sunInt);
    gl.uniform1f(gl.getUniformLocation(prog, "uBloom"), bloom);
    gl.uniform1i(gl.getUniformLocation(prog, "uLightCount"), lights.length);

    const posRad = new Float32Array(16 * 4);
    const colInt = new Float32Array(16 * 4);
    for (let i = 0; i < lights.length; i++) {
      const lt = lights[i]!;
      const [r, g, b] = parseColorRgb01(lt.color);
      posRad[i * 4] = lt.x;
      posRad[i * 4 + 1] = lt.y;
      posRad[i * 4 + 2] = lt.z ?? 18;
      posRad[i * 4 + 3] = Math.max(1, lt.radius);
      colInt[i * 4] = r;
      colInt[i * 4 + 1] = g;
      colInt[i * 4 + 2] = b;
      colInt[i * 4 + 3] = (lt.intensity ?? 1) * lightBoost;
    }
    gl.uniform4fv(gl.getUniformLocation(prog, "uLightPosRad"), posRad);
    gl.uniform4fv(gl.getUniformLocation(prog, "uLightColInt"), colInt);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private renderCpu(
    channels: PxHD2DChannels,
    amb: readonly [number, number, number],
    sunDir: readonly [number, number, number],
    sunCol: readonly [number, number, number],
    sunInt: number,
    bloom: number,
    lightBoost: number,
    lights: readonly NonNullable<PxHD2DRenderOptions["lights"]>[number][],
    look: PxHD2DRenderOptions["look"],
  ): void {
    const alb = this.readSourceRgba(channels.albedo);
    if (!alb) return;
    const norm = this.readSourceRgba(channels.normal);
    const em = this.readSourceRgba(channels.emissive);
    const sp = this.readSourceRgba(channels.specular);

    const w = this.width;
    const h = this.height;
    const accR = new Float32Array(w * h);
    const accG = new Float32Array(w * h);
    const accB = new Float32Array(w * h);

    const sLen = Math.hypot(sunDir[0], sunDir[1], sunDir[2]) || 1;
    const sdx = sunDir[0] / sLen;
    const sdy = sunDir[1] / sLen;
    const sdz = sunDir[2] / sLen;

    const parsedLights = lights.map((lt) => {
      const [r, g, b] = parseColorRgb01(lt.color);
      return { x: lt.x, y: lt.y, z: lt.z ?? 18, radius: Math.max(1, lt.radius), r, g, b, intensity: (lt.intensity ?? 1) * lightBoost };
    });

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        if (alb[p4 + 3]! === 0) continue;
        const ar = alb[p4]! / 255;
        const ag = alb[p4 + 1]! / 255;
        const ab = alb[p4 + 2]! / 255;

        let r = ar;
        let g = ag;
        let b = ab;

        if (norm && norm[p4 + 3]! > 10) {
          const nx = norm[p4]! / 127.5 - 1;
          const ny = -(norm[p4 + 1]! / 127.5 - 1);
          const nz = Math.max(0.05, norm[p4 + 2]! / 127.5 - 1);
          const nLen = Math.hypot(nx, ny, nz) || 1;
          const nnx = nx / nLen;
          const nny = ny / nLen;
          const nnz = nz / nLen;
          const specStr = sp && sp[p4 + 3]! > 10 ? sp[p4]! / 255 : 0.1;

          const sDot = Math.max(0, nnx * sdx + nny * sdy + nnz * sdz);
          let lr = amb[0] + sunCol[0] * (0.35 + 0.65 * sDot) * sunInt;
          let lg = amb[1] + sunCol[1] * (0.35 + 0.65 * sDot) * sunInt;
          let lb = amb[2] + sunCol[2] * (0.35 + 0.65 * sDot) * sunInt;
          let sr = 0;
          let sg = 0;
          let sb = 0;

          for (const lt of parsedLights) {
            const dx = lt.x - x;
            const dy = lt.y - y;
            const d2 = Math.hypot(dx, dy);
            if (d2 >= lt.radius) continue;
            const att = 1 - d2 / lt.radius;
            const fall = att * att * lt.intensity;
            const d3 = Math.hypot(dx, dy, lt.z) || 1;
            const ldx = dx / d3;
            const ldy = dy / d3;
            const ldz = lt.z / d3;
            const ndl = Math.max(0, nnx * ldx + nny * ldy + nnz * ldz);
            const diff = (0.32 + 0.68 * ndl) * fall;
            lr += lt.r * diff;
            lg += lt.g * diff;
            lb += lt.b * diff;
            if (specStr > 0.14 && ndl > 0) {
              const hl = Math.hypot(ldx, ldy, ldz + 1) || 1;
              const ndh = Math.max(0, (nnx * ldx + nny * ldy + nnz * (ldz + 1)) / hl);
              const sv = Math.pow(ndh, 12) * specStr * fall * 0.9;
              sr += lt.r * sv;
              sg += lt.g * sv;
              sb += lt.b * sv;
            }
          }
          r = ar * lr + sr;
          g = ag * lg + sg;
          b = ab * lb + sb;
        }

        if (em && em[p4 + 3]! > 8) {
          const ea = em[p4 + 3]! / 255;
          const er = em[p4]! / 255;
          const eg = em[p4 + 1]! / 255;
          const eb = em[p4 + 2]! / 255;
          r = Math.max(r, er * 0.95) + er * ea * 0.14;
          g = Math.max(g, eg * 0.95) + eg * ea * 0.14;
          b = Math.max(b, eb * 0.95) + eb * ea * 0.14;
        }

        accR[idx] = r;
        accG[idx] = g;
        accB[idx] = b;
      }
    }

    if (em && bloom > 0.01) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p4 = (y * w + x) * 4;
          const ea = em[p4 + 3]!;
          if (ea < 16) continue;
          const er = (em[p4]! / 255) * (ea / 255) * bloom * 0.16;
          const eg = (em[p4 + 1]! / 255) * (ea / 255) * bloom * 0.16;
          const eb = (em[p4 + 2]! / 255) * (ea / 255) * bloom * 0.16;
          for (let oy = -2; oy <= 2; oy++) {
            const ty = y + oy;
            if (ty < 0 || ty >= h) continue;
            for (let ox = -2; ox <= 2; ox++) {
              const tx = x + ox;
              if (tx < 0 || tx >= w) continue;
              const man = Math.abs(ox) + Math.abs(oy);
              if (man === 0 || man > 3) continue;
              const wgt = (1 - man / 4) * (ox === 0 || oy === 0 ? 1.15 : 0.72);
              const ti = ty * w + tx;
              accR[ti] = accR[ti]! + er * wgt;
              accG[ti] = accG[ti]! + eg * wgt;
              accB[ti] = accB[ti]! + eb * wgt;
            }
          }
        }
      }
    }

    const outImg = this.scratchCtx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const p4 = i * 4;
      const a = alb[p4 + 3]!;
      if (a === 0) continue;
      const r = accR[i]!;
      const g = accG[i]!;
      const b = accB[i]!;
      outImg.data[p4] = clamp255((r > 1 ? 1 - 0.12 / (r + 0.12) + 0.12 : r) * 255);
      outImg.data[p4 + 1] = clamp255((g > 1 ? 1 - 0.12 / (g + 0.12) + 0.12 : g) * 255);
      outImg.data[p4 + 2] = clamp255((b > 1 ? 1 - 0.12 / (b + 0.12) + 0.12 : b) * 255);
      outImg.data[p4 + 3] = a;
    }

    if (look && look !== "none") {
      applyPxLook(outImg, look);
    }

    if (this.ctx2d) {
      this.ctx2d.putImageData(outImg, 0, 0);
    } else if (this.gl && this.prog && this.tex) {
      this.scratchCtx.putImageData(outImg, 0, 0);
      this.renderWebGL2({ albedo: this.scratchCanvas }, [1, 1, 1], [0, 0, 1], [0, 0, 0], 0, 0, 0, []);
    }
  }
}
