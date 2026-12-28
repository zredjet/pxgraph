// Phase 12: 純粋 TS CPU HD-2D 4 チャンネル・シーンライティング。
// Albedo + Normal + Emissive + Specular + 時間帯プリセット + 複数 2D 点光源 + クロスブルームを決定的に合成する。

import { nearestColor, parseHexColor } from "../graph/color";
import { applyEasing } from "../graph/easing";
import { hash01, posMod } from "../graph/hash";
import { PALETTE_PRESETS } from "../graph/palettes";
import type { Rgba } from "../graph/types";
import { ditherThreshold, PixelBuffer, type DitherMode } from "../render/buffer";
import type {
  CompiledSceneAtmosphere,
  CompiledSceneChromatic,
  CompiledSceneGodrays,
  CompiledSceneLighting,
  CompiledSceneLightning,
  CompiledSceneVignette,
  CompiledSceneWaterReflection,
  CompiledSceneWeather,
  SceneLightingPreset,
  SceneNumberTrack,
} from "./types";

const TAU = Math.PI * 2;
const DEG2RAD = Math.PI / 180;

export interface LightingPresetDefaults {
  ambient: readonly [number, number, number];
  sunDir: readonly [number, number, number];
  sunColor: readonly [number, number, number];
  sunIntensity: number;
  skyTint: readonly [number, number, number];
  skyTintMix: number;
  lightBoost: number;
  bloomScale: number;
}

export const SCENE_LIGHTING_PRESETS: Readonly<Record<SceneLightingPreset, LightingPresetDefaults>> = {
  day: {
    ambient: [0.76, 0.78, 0.84],
    sunDir: [-0.52, -0.62, 0.58],
    sunColor: [1.0, 0.96, 0.88],
    sunIntensity: 0.42,
    skyTint: [1.0, 1.0, 1.0],
    skyTintMix: 0,
    lightBoost: 0.55,
    bloomScale: 0.45,
  },
  sunset: {
    ambient: [0.54, 0.36, 0.44],
    sunDir: [-0.82, -0.32, 0.47],
    sunColor: [1.0, 0.60, 0.32],
    sunIntensity: 0.68,
    skyTint: [1.0, 0.66, 0.44],
    skyTintMix: 0.32,
    lightBoost: 0.95,
    bloomScale: 0.82,
  },
  twilight: {
    ambient: [0.30, 0.28, 0.48],
    sunDir: [-0.42, -0.58, 0.70],
    sunColor: [0.64, 0.56, 0.96],
    sunIntensity: 0.30,
    skyTint: [0.46, 0.42, 0.78],
    skyTintMix: 0.48,
    lightBoost: 1.18,
    bloomScale: 1.0,
  },
  midnight: {
    ambient: [0.16, 0.20, 0.36],
    sunDir: [0.35, -0.64, 0.68],
    sunColor: [0.48, 0.64, 0.98],
    sunIntensity: 0.24,
    skyTint: [0.22, 0.28, 0.54],
    skyTintMix: 0.62,
    lightBoost: 1.38,
    bloomScale: 1.25,
  },
};

export const VALID_LIGHTING_PRESETS: readonly SceneLightingPreset[] = ["day", "sunset", "twilight", "midnight"] as const;

export function isSceneLightingPreset(v: unknown): v is SceneLightingPreset {
  return typeof v === "string" && (VALID_LIGHTING_PRESETS as readonly string[]).includes(v);
}

/** シーン内のアニメトラック（const / tween / keys）を時刻 t (0..1) で評価する。 */
export function evalSceneTrack(track: SceneNumberTrack, t: number): number {
  if (track.kind === "const") return track.constVal ?? 0;
  if (track.kind === "tween") {
    const u = applyEasing(track.ease ?? "linear", Math.max(0, Math.min(1, t)));
    return (track.from ?? 0) + ((track.to ?? 0) - (track.from ?? 0)) * u;
  }
  const keys = track.keys;
  if (!keys || keys.length === 0) return 0;
  if (keys.length === 1 || t <= keys[0]!.at) return keys[0]!.value;
  const last = keys[keys.length - 1]!;
  if (t >= last.at) return last.value;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (t >= a.at && t <= b.at) {
      const span = Math.max(1e-6, b.at - a.at);
      const u = applyEasing(a.ease ?? "linear", (t - a.at) / span);
      return a.value + (b.value - a.value) * u;
    }
  }
  return last.value;
}

function clamp255(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/**
 * 1 フレーム分の合成済み Albedo / Normal / Emissive / Specular バッファに対して
 * HD-2D 4 チャンネル CPU ライティングとクロスブルームを適用する。
 */
export function applySceneLighting(
  albedo: PixelBuffer,
  normal: PixelBuffer,
  emissive: PixelBuffer,
  specular: PixelBuffer,
  lighting: CompiledSceneLighting,
  opts: {
    t: number;
    cameraX: number;
    cameraY: number;
    presetOverride?: SceneLightingPreset;
    /** 遠景スカイ部（normal alpha=0 画素）は直接光を受けずに時間帯ティントのみ適用する。 */
  },
): PixelBuffer {
  const w = albedo.width;
  const h = albedo.height;
  const out = new PixelBuffer(w, h);
  const preset = opts.presetOverride ?? lighting.preset;
  const defaults = SCENE_LIGHTING_PRESETS[preset];

  const amb = lighting.ambient ?? defaults.ambient;
  const rawSun = lighting.sunDir ?? defaults.sunDir;
  const sunLen = Math.hypot(rawSun[0], rawSun[1], rawSun[2]) || 1;
  const sdx = rawSun[0] / sunLen;
  const sdy = rawSun[1] / sunLen;
  const sdz = rawSun[2] / sunLen;
  const sunCol = lighting.sunColor ?? defaults.sunColor;
  const sunInt = lighting.sunIntensity ?? defaults.sunIntensity;

  // カメラ空間へ変換した今フレームのアクティブ光源一覧（Phase 24: 指向性スポットライト／コーン＋ボリューム対応）
  const activeLights = lighting.lights.map((lt) => {
    const wx = evalSceneTrack(lt.x, opts.t) - opts.cameraX;
    const wy = evalSceneTrack(lt.y, opts.t) - opts.cameraY;
    const flick =
      lt.flicker > 0
        ? 1 + Math.sin((opts.t + lt.phase) * TAU * 2) * 0.55 * lt.flicker + Math.cos((opts.t + lt.phase) * TAU * 3) * 0.45 * lt.flicker
        : 1;
    const effInt = Math.max(0, lt.intensity * defaults.lightBoost * flick);
    const hasCone = lt.cone !== undefined && lt.cone > 0 && lt.cone < 359;
    const angleDeg = lt.angle ? evalSceneTrack(lt.angle, opts.t) : 0;
    const angleRad = angleDeg * DEG2RAD;
    const halfConeRad = hasCone ? Math.max(2, Math.min(179, lt.cone! * 0.5)) * DEG2RAD : Math.PI;
    const soft = Math.max(0.05, Math.min(1, lt.softness ?? 0.35));
    const outerCos = Math.cos(halfConeRad);
    const innerCos = Math.cos(halfConeRad * Math.max(0.05, 1 - soft));
    const volumetric = Math.max(0, Math.min(1, lt.volumetric ?? 0));
    return {
      x: wx,
      y: wy,
      z: lt.z,
      radius: Math.max(1, lt.radius),
      r: lt.color[0] / 255,
      g: lt.color[1] / 255,
      b: lt.color[2] / 255,
      intensity: effInt,
      hasCone,
      dirX: Math.cos(angleRad),
      dirY: Math.sin(angleRad),
      outerCos,
      innerCos,
      volumetric,
    };
  });
  const hasVolumetricLights = activeLights.some((lt) => lt.volumetric > 0.001);

  const evalConeMask = (lt: (typeof activeLights)[number], px: number, py: number): number => {
    if (!lt.hasCone) return 1;
    const vx = px - lt.x;
    const vy = py - lt.y;
    const d = Math.hypot(vx, vy);
    if (d < 1.2) return 1;
    const cosAng = (vx * lt.dirX + vy * lt.dirY) / d;
    if (cosAng <= lt.outerCos) return 0;
    if (cosAng >= lt.innerCos) return 1;
    const u = (cosAng - lt.outerCos) / Math.max(1e-5, lt.innerCos - lt.outerCos);
    return u * u * (3 - 2 * u);
  };

  // 1. 直接光 + 環境光 + スペキュラ + エミッシブ合算（float バッファで高精度計算）
  const accR = new Float32Array(w * h);
  const accG = new Float32Array(w * h);
  const accB = new Float32Array(w * h);

  // ハーフベクトル（太陽光・視線 = (0, 0, 1)）
  const hsx = sdx;
  const hsy = sdy;
  const hsz = sdz + 1;
  const hsLen = Math.hypot(hsx, hsy, hsz) || 1;
  const nhsx = hsx / hsLen;
  const nhsy = hsy / hsLen;
  const nhsz = hsz / hsLen;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p4 = idx * 4;
      const a = albedo.rgba[p4 + 3]!;
      if (a === 0) continue;

      const ar = albedo.rgba[p4]! / 255;
      const ag = albedo.rgba[p4 + 1]! / 255;
      const ab = albedo.rgba[p4 + 2]! / 255;

      const na = normal.rgba[p4 + 3]!;
      if (na === 0) {
        // 背景・遠景パララックス空層：時間帯の空気遠近ティント（＋ボリュームコーン光条）
        const mix = defaults.skyTintMix;
        let tr = ar * (1 - mix) + ar * defaults.skyTint[0] * mix;
        let tg = ag * (1 - mix) + ag * defaults.skyTint[1] * mix;
        let tb = ab * (1 - mix) + ab * defaults.skyTint[2] * mix;
        if (hasVolumetricLights) {
          for (let li = 0; li < activeLights.length; li++) {
            const lt = activeLights[li]!;
            if (lt.volumetric <= 0.001) continue;
            const dist2D = Math.hypot(lt.x - x, lt.y - y);
            if (dist2D >= lt.radius) continue;
            const coneMask = evalConeMask(lt, x, y);
            if (coneMask <= 0.001) continue;
            const att = 1 - dist2D / lt.radius;
            const beamGlow = att * Math.pow(att, 0.35) * coneMask * lt.volumetric * lt.intensity * 0.36;
            tr += lt.r * beamGlow;
            tg += lt.g * beamGlow;
            tb += lt.b * beamGlow;
          }
        }
        accR[idx] = tr;
        accG[idx] = tg;
        accB[idx] = tb;
        continue;
      }

      // タンジェント空間法線復元（+Y 上向きの法線マップに対し、画面 +Y 下向きへ合わせるため Y 反転）
      const nx = (normal.rgba[p4]! / 127.5) - 1;
      const ny = -((normal.rgba[p4 + 1]! / 127.5) - 1);
      const nz = Math.max(0.05, (normal.rgba[p4 + 2]! / 127.5) - 1);
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const nnx = nx / nLen;
      const nny = ny / nLen;
      const nnz = nz / nLen;

      const specStrength = specular.rgba[p4 + 3]! > 0 ? specular.rgba[p4]! / 255 : 0.1;

      // 環境光 + 太陽光ディフューズ
      let lr = amb[0];
      let lg = amb[1];
      let lb = amb[2];

      const sunDot = Math.max(0, nnx * sdx + nny * sdy + nnz * sdz);
      const sunDiff = (0.35 + 0.65 * sunDot) * sunInt;
      lr += sunCol[0] * sunDiff;
      lg += sunCol[1] * sunDiff;
      lb += sunCol[2] * sunDiff;

      let specR = 0;
      let specG = 0;
      let specB = 0;
      if (specStrength > 0.14 && sunDot > 0) {
        const ndh = Math.max(0, nnx * nhsx + nny * nhsy + nnz * nhsz);
        const sp = Math.pow(ndh, 14) * specStrength * sunInt * 0.85;
        specR += sunCol[0] * sp;
        specG += sunCol[1] * sp;
        specB += sunCol[2] * sp;
      }

      // 2D 点光源・指向性スポットライト群
      let volR = 0;
      let volG = 0;
      let volB = 0;
      for (let li = 0; li < activeLights.length; li++) {
        const lt = activeLights[li]!;
        const dx = lt.x - x;
        const dy = lt.y - y;
        const dist2D = Math.hypot(dx, dy);
        if (dist2D >= lt.radius) continue;
        const coneMask = evalConeMask(lt, x, y);
        if (coneMask <= 0.001) continue;
        const att = 1 - dist2D / lt.radius;
        const falloff = att * att * lt.intensity * coneMask;

        const dz = lt.z;
        const d3 = Math.hypot(dx, dy, dz) || 1;
        const ldx = dx / d3;
        const ldy = dy / d3;
        const ldz = dz / d3;

        const ndl = Math.max(0, nnx * ldx + nny * ldy + nnz * ldz);
        const diff = (0.32 + 0.68 * ndl) * falloff;
        lr += lt.r * diff;
        lg += lt.g * diff;
        lb += lt.b * diff;

        if (lt.volumetric > 0.001) {
          const beamGlow = att * Math.pow(att, 0.35) * coneMask * lt.volumetric * lt.intensity * 0.28;
          volR += lt.r * beamGlow;
          volG += lt.g * beamGlow;
          volB += lt.b * beamGlow;
        }

        if (specStrength > 0.14 && ndl > 0) {
          const hx = ldx;
          const hy = ldy;
          const hz = ldz + 1;
          const hLen = Math.hypot(hx, hy, hz) || 1;
          const ndh = Math.max(0, (nnx * hx + nny * hy + nnz * hz) / hLen);
          const sp = Math.pow(ndh, 12) * specStrength * falloff * 0.9;
          specR += lt.r * sp;
          specG += lt.g * sp;
          specB += lt.b * sp;
        }
      }

      let r = ar * lr + specR + volR;
      let g = ag * lg + specG + volG;
      let b = ab * lb + specB + volB;

      // 自発光画素は環境光で暗くならず、元のピクセル造形を保ちつつ鮮やかに光らせる
      const ea = emissive.rgba[p4 + 3]! / 255;
      if (ea > 0) {
        const er = emissive.rgba[p4]! / 255;
        const eg = emissive.rgba[p4 + 1]! / 255;
        const eb = emissive.rgba[p4 + 2]! / 255;
        const emBoost = 0.88 + 0.16 * defaults.bloomScale;
        r = Math.max(r, er * emBoost) + er * ea * 0.12 * defaults.bloomScale;
        g = Math.max(g, eg * emBoost) + eg * ea * 0.12 * defaults.bloomScale;
        b = Math.max(b, eb * emBoost) + eb * ea * 0.12 * defaults.bloomScale;
      }

      accR[idx] = r;
      accG[idx] = g;
      accB[idx] = b;
    }
  }

  // 2. 自発光ピクセルの HD-2D ダイヤモンド／クロスブルーム
  const bloomStrength = lighting.bloom * defaults.bloomScale;
  const radius = Math.max(0, Math.min(6, Math.round(lighting.bloomRadius)));
  if (bloomStrength > 0.01 && radius > 0) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        const ea = emissive.rgba[p4 + 3]!;
        if (ea < 16 || (emissive.rgba[p4]! === 0 && emissive.rgba[p4 + 1]! === 0 && emissive.rgba[p4 + 2]! === 0)) continue;
        const er = (emissive.rgba[p4]! / 255) * (ea / 255) * bloomStrength * 0.16;
        const eg = (emissive.rgba[p4 + 1]! / 255) * (ea / 255) * bloomStrength * 0.16;
        const eb = (emissive.rgba[p4 + 2]! / 255) * (ea / 255) * bloomStrength * 0.16;

        for (let oy = -radius; oy <= radius; oy++) {
          const ty = y + oy;
          if (ty < 0 || ty >= h) continue;
          for (let ox = -radius; ox <= radius; ox++) {
            const tx = x + ox;
            if (tx < 0 || tx >= w) continue;
            const man = Math.abs(ox) + Math.abs(oy);
            if (man === 0 || man > radius + 1) continue;
            const crossBoost = ox === 0 || oy === 0 ? 1.15 : 0.72;
            const wgt = (1 - man / (radius + 2)) * crossBoost;
            const tIdx = ty * w + tx;
            accR[tIdx] = accR[tIdx]! + er * wgt;
            accG[tIdx] = accG[tIdx]! + eg * wgt;
            accB[tIdx] = accB[tIdx]! + eb * wgt;
          }
        }
      }
    }
  }

  // 3. 量子化して出力 PixelBuffer へ書き戻す
  for (let i = 0; i < w * h; i++) {
    const p4 = i * 4;
    const a = albedo.rgba[p4 + 3]!;
    if (a === 0) continue;
    // ソフトトーンマップ（白飛びしすぎず鮮やかさを維持）
    const r = accR[i]!;
    const g = accG[i]!;
    const b = accB[i]!;
    out.rgba[p4] = clamp255((r > 1 ? 1 - 0.12 / (r + 0.12) + 0.12 : r) * 255);
    out.rgba[p4 + 1] = clamp255((g > 1 ? 1 - 0.12 / (g + 0.12) + 0.12 : g) * 255);
    out.rgba[p4 + 2] = clamp255((b > 1 ? 1 - 0.12 / (b + 0.12) + 0.12 : b) * 255);
    out.rgba[p4 + 3] = a;
    const hasEmRgb = emissive.rgba[p4]! > 0 || emissive.rgba[p4 + 1]! > 0 || emissive.rgba[p4 + 2]! > 0;
    out.emissiveMap[i] = hasEmRgb ? emissive.rgba[p4 + 3]! : 0;
  }

  return out;
}

// ============================================================
// Phase 20: シネマティック 2D シーン合成エフェクト群
//   - 大気遠近法フォグ（atmosphere.fogAmount / fogColor）
//   - シームレス雲影ゴボ（atmosphere.cloudShadow）
//   - シーン全体の水面自動反転映り込みプレーン（waterReflection）
//   - パレットロック HD-2D 量子化（lighting.paletteLock）
// すべてオプトイン設計で既存シーンと 0 バイト後方互換。
// ============================================================

/** 現在の時間帯プリセットまたはカスタム指定から正規化太陽方向ベクトルを返す。 */
export function resolveEffectiveSunDir(
  lighting: CompiledSceneLighting,
  presetOverride?: SceneLightingPreset,
): readonly [number, number, number] {
  const preset = presetOverride ?? lighting.preset;
  const raw = lighting.sunDir ?? SCENE_LIGHTING_PRESETS[preset].sunDir;
  const len = Math.hypot(raw[0], raw[1], raw[2]) || 1;
  return [raw[0] / len, raw[1] / len, raw[2] / len];
}

function periodicNoise2D(x: number, y: number, periodX: number, periodY: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = posMod(xi, periodX);
  const x1 = posMod(xi + 1, periodX);
  const y0 = posMod(yi, periodY);
  const y1 = posMod(yi + 1, periodY);
  const n00 = hash01(x0, y0, seed, 17);
  const n10 = hash01(x1, y0, seed, 17);
  const n01 = hash01(x0, y1, seed, 17);
  const n11 = hash01(x1, y1, seed, 17);
  const a = n00 + (n10 - n00) * ux;
  const b = n01 + (n11 - n01) * ux;
  return a + (b - a) * uy;
}

/**
 * 大気遠近法フォグ＋シームレス雲影ゴボを合成済みフレームへ適用する。
 */
export function applySceneAtmosphere(
  frame: PixelBuffer,
  normal: PixelBuffer,
  emissive: PixelBuffer,
  atmosphere: CompiledSceneAtmosphere,
  opts: { t: number; preset?: SceneLightingPreset; lightingEnabled: boolean },
): PixelBuffer {
  const hasFog = atmosphere.fogAmount > 0.001;
  const hasCloud = atmosphere.cloudShadow > 0.001;
  if (!hasFog && !hasCloud) return frame;

  const w = frame.width;
  const h = frame.height;
  const out = frame.clone();
  const defaults = opts.lightingEnabled ? SCENE_LIGHTING_PRESETS[opts.preset ?? "day"] : null;

  // 時間帯プリセットのスカイティントへフォグ色を自然に調和させる
  let fogR = atmosphere.fogColor[0];
  let fogG = atmosphere.fogColor[1];
  let fogB = atmosphere.fogColor[2];
  if (defaults && defaults.skyTintMix > 0) {
    const m = defaults.skyTintMix * 0.55;
    fogR = fogR * (1 - m) + fogR * defaults.skyTint[0] * m;
    fogG = fogG * (1 - m) + fogG * defaults.skyTint[1] * m;
    fogB = fogB * (1 - m) + fogB * defaults.skyTint[2] * m;
  }

  const periodX = Math.max(2, Math.round(w / Math.max(8, atmosphere.cloudScale)));
  const periodY = Math.max(2, Math.round(h / Math.max(8, atmosphere.cloudScale)));
  const shiftX = opts.t * Math.round(atmosphere.cloudSpeedX) * periodX;
  const shiftY = opts.t * Math.round(atmosphere.cloudSpeedY) * periodY;
  const cloudTimeScale = opts.preset === "midnight" ? 0.55 : opts.preset === "twilight" ? 0.72 : 1.0;

  const y0 = atmosphere.fogStartY;
  const y1 = atmosphere.fogEndY;
  const spanY = y1 - y0;

  for (let y = 0; y < h; y++) {
    let fogFactor = 0;
    if (hasFog && Math.abs(spanY) >= 1) {
      // y0 で最大（fogAmount）、y1 に向かって 0 へ減衰（y0 < y1: 遠景フォグ / y0 > y1: 低地・湖面霧）
      const u = (y - y0) / spanY;
      if (u <= 0) {
        fogFactor = atmosphere.fogAmount;
      } else if (u < 1) {
        const s = 1 - u;
        fogFactor = atmosphere.fogAmount * s * s * (3 - 2 * s);
      }
    }

    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p4 = idx * 4;
      const a = out.rgba[p4 + 3]!;
      if (a === 0) continue;

      let r = out.rgba[p4]!;
      let g = out.rgba[p4 + 1]!;
      let b = out.rgba[p4 + 2]!;
      const emA = emissive.rgba[p4 + 3]! / 255;
      const isGroundOrEntity = normal.rgba[p4 + 3]! > 0;

      // 1. 雲影ゴボ（地面・エンティティ上のみ。空や強い自発光には掛けない）
      if (hasCloud && isGroundOrEntity && emA < 0.4) {
        const nx = (x / w) * periodX - shiftX;
        const ny = (y / h) * periodY - shiftY;
        const n1 = periodicNoise2D(nx, ny, periodX, periodY, 31);
        const n2 = periodicNoise2D(nx * 2, ny * 2, periodX * 2, periodY * 2, 79);
        const cv = n1 * 0.68 + n2 * 0.32;
        if (cv > 0.5) {
          const tC = Math.min(1, (cv - 0.5) / 0.34);
          const shade = tC * tC * (3 - 2 * tC) * atmosphere.cloudShadow * cloudTimeScale * (1 - emA);
          const mulR = 1 - shade * 0.85;
          const mulG = 1 - shade * 0.78;
          const mulB = 1 - shade * 0.52;
          r *= mulR;
          g *= mulG;
          b *= mulB;
        }
      }

      // 2. 大気遠近法フォグ（遠景・地面双方に自然に馴染み、自発光は透過して輝く）
      if (fogFactor > 0.001) {
        const effFog = fogFactor * (1 - emA * 0.82) * (isGroundOrEntity ? 1.0 : 0.45);
        r = r * (1 - effFog) + fogR * effFog;
        g = g * (1 - effFog) + fogG * effFog;
        b = b * (1 - effFog) + fogB * effFog;
      }

      out.rgba[p4] = clamp255(r);
      out.rgba[p4 + 1] = clamp255(g);
      out.rgba[p4 + 2] = clamp255(b);
    }
  }

  return out;
}

/**
 * シーン全体の水面自動反転映り込みプレーン（空・月・木・社・キャラ・点光源・蛍まで丸ごとリップル反転）。
 */
export function applySceneWaterReflection(
  frame: PixelBuffer,
  emissive: PixelBuffer,
  fgMask: Uint8Array | null,
  water: CompiledSceneWaterReflection,
  opts: { t: number; preset?: SceneLightingPreset; lightingEnabled: boolean },
): PixelBuffer {
  const w = frame.width;
  const h = frame.height;
  const waterY = Math.max(1, Math.min(h - 1, Math.round(water.y)));
  const maxH = Math.max(1, Math.min(h - waterY, Math.round(water.height)));
  const out = frame.clone();

  const defaults = opts.lightingEnabled ? SCENE_LIGHTING_PRESETS[opts.preset ?? "day"] : null;
  let tintR = water.tint[0];
  let tintG = water.tint[1];
  let tintB = water.tint[2];
  if (defaults) {
    tintR = clamp255(tintR * (0.45 + 0.55 * defaults.ambient[0] + defaults.sunColor[0] * defaults.sunIntensity * 0.35));
    tintG = clamp255(tintG * (0.45 + 0.55 * defaults.ambient[1] + defaults.sunColor[1] * defaults.sunIntensity * 0.35));
    tintB = clamp255(tintB * (0.45 + 0.55 * defaults.ambient[2] + defaults.sunColor[2] * defaults.sunIntensity * 0.35));
  }

  const squash = Math.max(0.25, water.squashY);
  const wavelength = Math.max(2, water.wavelength);

  for (let dy = 0; dy < maxH; dy++) {
    const dstY = waterY + dy;
    const u = dy / Math.max(1, maxH - 1);
    const srcY = Math.max(0, Math.min(waterY - 1, Math.round(waterY - 1 - dy / squash)));
    const ripple = Math.round(
      Math.sin((dy / wavelength - opts.t * water.cycles) * TAU + Math.sin(dy * 0.42) * 0.55) *
        water.waveAmp *
        (0.32 + 0.68 * u),
    );
    const shimmerWave = Math.sin((dy / Math.max(2, wavelength * 0.6) - opts.t * water.cycles) * TAU);

    for (let x = 0; x < w; x++) {
      const dIdx = dstY * w + x;
      // 水面より手前の前景エンティティ画素は上書きせず保護
      if (fgMask && fgMask[dIdx] === 1) continue;

      const sx = Math.max(0, Math.min(w - 1, x - ripple));
      const sIdx = srcY * w + sx;
      const sp = sIdx * 4;
      const dp = dIdx * 4;

      const sr = frame.rgba[sp]!;
      const sg = frame.rgba[sp + 1]!;
      const sb = frame.rgba[sp + 2]!;
      const br = frame.rgba[dp]!;
      const bg = frame.rgba[dp + 1]!;
      const bb = frame.rgba[dp + 2]!;

      // 水面ティントを掛けた反射色を作る
      const tintMix = Math.min(0.82, 0.24 + u * 0.34);
      let refR = sr * (1 - tintMix) + tintR * tintMix;
      let refG = sg * (1 - tintMix) + tintG * tintMix;
      let refB = sb * (1 - tintMix) + tintB * tintMix;

      // 自発光・高輝度反射（月・灯籠・蛍）に波頭のきらめきシマーを乗せる
      const emA = emissive.rgba[sp + 3]! / 255;
      const luma = (0.299 * sr + 0.587 * sg + 0.114 * sb) / 255;
      if (water.shimmer > 0 && (emA > 0.2 || luma > 0.72) && shimmerWave > 0.25) {
        const spark = (shimmerWave - 0.25) * water.shimmer * (0.65 + emA * 0.85) * (1 - u * 0.55);
        refR += sr * spark * 0.65;
        refG += sg * spark * 0.65;
        refB += sb * spark * 0.65;
      }

      const refWeight = Math.max(0.05, Math.min(0.95, water.strength * (1 - u * water.fade)));
      let r = br * (1 - refWeight) + refR * refWeight;
      let g = bg * (1 - refWeight) + refG * refWeight;
      let b = bb * (1 - refWeight) + refB * refWeight;

      // 水際 1px にわずかな岸辺ハイライトラインを引いて水面境界を際立たせる
      if (dy === 0) {
        r = r * 0.76 + (tintR + 54) * 0.24;
        g = g * 0.76 + (tintG + 62) * 0.24;
        b = b * 0.76 + (tintB + 74) * 0.24;
      }

      out.rgba[dp] = clamp255(r);
      out.rgba[dp + 1] = clamp255(g);
      out.rgba[dp + 2] = clamp255(b);
      out.rgba[dp + 3] = 255;
    }
  }

  return out;
}

const sceneLockCache = new Map<string, Rgba[]>();

function resolvePaletteLockColors(lock: string | readonly string[]): { isSnes: boolean; colors: readonly Rgba[] } {
  if (typeof lock === "string") {
    const key = lock.trim().toLowerCase();
    if (key === "snes" || key === "rgb555") {
      return { isSnes: true, colors: [] };
    }
    const cached = sceneLockCache.get(key);
    if (cached) return { isSnes: false, colors: cached };
    const hexes = PALETTE_PRESETS[key];
    if (!hexes) return { isSnes: false, colors: [] };
    const parsed: Rgba[] = [];
    for (const h of hexes) {
      const c = parseHexColor(h);
      if (c) parsed.push(c);
    }
    sceneLockCache.set(key, parsed);
    return { isSnes: false, colors: parsed };
  }
  const parsed: Rgba[] = [];
  for (const h of lock) {
    const c = parseHexColor(h);
    if (c) parsed.push(c);
  }
  return { isSnes: false, colors: parsed };
}

/**
 * HD-2D 照明＋ブルーム＋大気フォグ後の画像を、指定レトロパレットへディザ付きで完全ロックする。
 */
export function applyScenePaletteLock(
  frame: PixelBuffer,
  lock: string | readonly string[],
  ditherMode: DitherMode = "blueNoise",
): PixelBuffer {
  const { isSnes, colors } = resolvePaletteLockColors(lock);
  if (!isSnes && colors.length === 0) return frame;

  const w = frame.width;
  const h = frame.height;
  const out = frame.clone();
  const spread = isSnes ? 7 : 22;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p4 = idx * 4;
      const a = frame.rgba[p4 + 3]!;
      if (a === 0) continue;

      const d = ditherThreshold(ditherMode, x, y) * spread;
      const r = clamp255(frame.rgba[p4]! + d);
      const g = clamp255(frame.rgba[p4 + 1]! + d);
      const b = clamp255(frame.rgba[p4 + 2]! + d);

      if (isSnes) {
        out.rgba[p4] = clamp255(Math.round(r / 8) * 8);
        out.rgba[p4 + 1] = clamp255(Math.round(g / 8) * 8);
        out.rgba[p4 + 2] = clamp255(Math.round(b / 8) * 8);
      } else {
        const snapped = nearestColor([r, g, b, 255], colors);
        out.rgba[p4] = snapped[0];
        out.rgba[p4 + 1] = snapped[1];
        out.rgba[p4 + 2] = snapped[2];
      }
      out.rgba[p4 + 3] = a;
    }
  }

  return out;
}

// ============================================================
// Phase 24: シネマティック 2D シーン v3（内蔵シームレス天候＋水面自動波紋・四隅ビネット）
// ============================================================

/**
 * シーン内蔵シームレス天候（rain［水面自動リップル波紋連動］/ snow / fireflies / petals / embers / dustMotes）。
 */
export function applySceneWeather(
  frame: PixelBuffer,
  weather: CompiledSceneWeather,
  opts: { t: number; waterY?: number; waterHeight?: number; preset?: SceneLightingPreset },
): PixelBuffer {
  if (weather.count <= 0 || weather.opacity <= 0.001) return frame;
  const w = frame.width;
  const h = frame.height;
  const out = frame.clone();
  const speedInt = Math.max(1, Math.round(weather.speed || 1));
  const op = Math.max(0.05, Math.min(1, weather.opacity));

  const blendPx = (px: number, py: number, col: Rgba, alpha: number): void => {
    if (px < 0 || px >= w || py < 0 || py >= h || alpha <= 0.001) return;
    const p4 = (py * w + px) * 4;
    const a = Math.max(0, Math.min(1, alpha));
    out.rgba[p4] = clamp255(out.rgba[p4]! * (1 - a) + col[0] * a);
    out.rgba[p4 + 1] = clamp255(out.rgba[p4 + 1]! * (1 - a) + col[1] * a);
    out.rgba[p4 + 2] = clamp255(out.rgba[p4 + 2]! * (1 - a) + col[2] * a);
    out.rgba[p4 + 3] = 255;
  };

  const addPx = (px: number, py: number, col: Rgba, alpha: number): void => {
    if (px < 0 || px >= w || py < 0 || py >= h || alpha <= 0.001) return;
    const p4 = (py * w + px) * 4;
    const a = Math.max(0, Math.min(1, alpha));
    out.rgba[p4] = clamp255(out.rgba[p4]! + col[0] * a);
    out.rgba[p4 + 1] = clamp255(out.rgba[p4 + 1]! + col[1] * a);
    out.rgba[p4 + 2] = clamp255(out.rgba[p4 + 2]! + col[2] * a);
    out.rgba[p4 + 3] = 255;
  };

  const defaultColor = (): Rgba => {
    if (weather.color) return weather.color;
    switch (weather.mode) {
      case "rain":
        return opts.preset === "sunset" ? [232, 214, 210, 255] : [182, 220, 255, 255];
      case "snow":
        return [244, 250, 255, 255];
      case "fireflies":
        return [218, 255, 118, 255];
      case "petals":
        return [255, 176, 208, 255];
      case "embers":
        return [255, 146, 52, 255];
      case "dustMotes":
        return [255, 240, 194, 255];
    }
  };
  const baseCol = defaultColor();

  for (let i = 0; i < weather.count; i++) {
    const x0 = hash01(i, weather.seed, 1) * w;
    const y0 = hash01(i, weather.seed, 2) * h;
    const depth = 0.55 + hash01(i, weather.seed, 3) * 0.45;
    const phase = hash01(i, weather.seed, 4);
    const localT = (opts.t * speedInt + phase) % 1;

    if (weather.mode === "rain") {
      const fallDist = h * (depth > 0.78 ? 2 : 1);
      const windShift = Math.round(weather.wind * 24) * (depth > 0.78 ? 2 : 1);
      const px = Math.round(posMod(x0 + opts.t * speedInt * windShift, w));
      const py = Math.round(posMod(y0 + opts.t * speedInt * fallDist, h));
      const streakLen = depth > 0.78 ? 6 : 4;
      const sxStep = Math.round(weather.wind * 2);
      for (let s = 0; s < streakLen; s++) {
        const f = 1 - s / streakLen;
        blendPx(px - Math.round((s * sxStep) / streakLen), py - s, baseCol, op * depth * f * 0.78);
      }
    } else if (weather.mode === "snow") {
      const fallDist = h;
      const flutter = Math.sin((opts.t * speedInt + phase) * TAU) * 4.0 * depth;
      const windShift = Math.round(weather.wind * 20);
      const px = Math.round(posMod(x0 + opts.t * speedInt * windShift + flutter, w));
      const py = Math.round(posMod(y0 + opts.t * speedInt * fallDist, h));
      blendPx(px, py, baseCol, op * depth);
      if (depth > 0.8) {
        blendPx(px + 1, py, baseCol, op * 0.6);
        blendPx(px, py + 1, baseCol, op * 0.6);
      }
    } else if (weather.mode === "petals") {
      const fallDist = h;
      const flutter = Math.sin((opts.t * speedInt + phase) * TAU * 2) * 5.0;
      const windShift = Math.round((weather.wind || 0.4) * 32);
      const px = Math.round(posMod(x0 + opts.t * speedInt * windShift + flutter, w));
      const py = Math.round(posMod(y0 + opts.t * speedInt * fallDist, h));
      blendPx(px, py, baseCol, op * depth);
      blendPx(px + 1, py + ((i + Math.floor(localT * 4)) % 2), baseCol, op * depth * 0.85);
    } else if (weather.mode === "embers") {
      const riseDist = h;
      const sway = Math.sin((opts.t * speedInt + phase) * TAU * 2) * 3.5;
      const windShift = Math.round(weather.wind * 24);
      const px = Math.round(posMod(x0 + opts.t * speedInt * windShift + sway, w));
      const py = Math.round(posMod(y0 - opts.t * speedInt * riseDist, h));
      const glow = 0.55 + 0.45 * Math.sin(localT * TAU);
      addPx(px, py, [255, 232, 160, 255], op * glow);
      addPx(px + 1, py, baseCol, op * glow * 0.45);
      addPx(px - 1, py, baseCol, op * glow * 0.45);
      addPx(px, py + 1, baseCol, op * glow * 0.45);
    } else if (weather.mode === "fireflies") {
      const px = Math.round(posMod(x0 + Math.sin((opts.t * speedInt + phase) * TAU) * 7, w));
      const py = Math.round(posMod(y0 + Math.cos((opts.t * speedInt + phase) * TAU) * 5, h));
      const blink = Math.pow(0.5 + 0.5 * Math.sin((opts.t * speedInt + phase * 2) * TAU), 1.6);
      if (blink > 0.15) {
        addPx(px, py, [255, 255, 220, 255], op * blink);
        addPx(px - 1, py, baseCol, op * blink * 0.45);
        addPx(px + 1, py, baseCol, op * blink * 0.45);
        addPx(px, py - 1, baseCol, op * blink * 0.45);
        addPx(px, py + 1, baseCol, op * blink * 0.45);
      }
    } else {
      // dustMotes: 陽だまりや聖堂光の中を漂う柔らかな光の塵
      const px = Math.round(posMod(x0 + Math.sin((opts.t * speedInt + phase) * TAU) * 5 + weather.wind * 8 * opts.t, w));
      const py = Math.round(posMod(y0 - opts.t * speedInt * 14 + Math.cos((opts.t * speedInt + phase) * TAU) * 3, h));
      const twinkle = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin((opts.t * speedInt + phase * 3) * TAU));
      addPx(px, py, baseCol, op * twinkle * depth * 0.72);
    }
  }

  // 雨モード × waterReflection 連動: 水面上に自動楕円リップル波紋を発生させる！
  if (weather.mode === "rain" && weather.waterRipples && opts.waterY !== undefined && opts.waterHeight !== undefined && opts.waterHeight > 4) {
    const rippleCount = Math.max(4, Math.min(28, Math.round(weather.count * 0.32)));
    for (let i = 0; i < rippleCount; i++) {
      const rcx = Math.round(6 + hash01(i, weather.seed, 91) * Math.max(4, w - 12));
      const rcy = Math.round(opts.waterY + 2 + hash01(i, weather.seed, 92) * Math.max(2, opts.waterHeight - 5));
      const phase = hash01(i, weather.seed, 93);
      const u = (opts.t * speedInt + phase) % 1; // 0..1 拡大波紋ライフ
      const rx = 1.5 + u * 5.5;
      const ry = Math.max(0.8, rx * 0.36);
      const fade = (1 - u) * op * 0.78;
      const steps = Math.max(12, Math.ceil(rx * TAU));
      for (let s = 0; s < steps; s++) {
        const a = (s / steps) * TAU;
        const px = Math.round(rcx + Math.cos(a) * rx);
        const py = Math.round(rcy + Math.sin(a) * ry);
        if (py >= opts.waterY && py < opts.waterY + opts.waterHeight) {
          blendPx(px, py, baseCol, fade);
        }
      }
    }
  }

  return out;
}

/**
 * シネマティック四隅ビネットをシーン全体へ適用する。
 */
export function applySceneVignette(frame: PixelBuffer, vignette: CompiledSceneVignette): PixelBuffer {
  if (vignette.strength <= 0.001) return frame;
  const w = frame.width;
  const h = frame.height;
  const out = frame.clone();
  const cx = w * 0.5;
  const cy = h * 0.5;
  const innerR = Math.max(0.1, Math.min(0.95, vignette.radius));
  const span = Math.max(0.05, 1.18 - innerR);
  const vr = vignette.color[0];
  const vg = vignette.color[1];
  const vb = vignette.color[2];

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5 - cy) / Math.max(1, cy);
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5 - cx) / Math.max(1, cx);
      const d = Math.hypot(nx, ny);
      if (d <= innerR) continue;
      const u = Math.min(1, (d - innerR) / span);
      const factor = u * u * (3 - 2 * u) * vignette.strength;
      const p4 = (y * w + x) * 4;
      if (out.rgba[p4 + 3]! === 0) continue;
      out.rgba[p4] = clamp255(out.rgba[p4]! * (1 - factor) + vr * factor);
      out.rgba[p4 + 1] = clamp255(out.rgba[p4 + 1]! * (1 - factor) + vg * factor);
      out.rgba[p4 + 2] = clamp255(out.rgba[p4 + 2]! * (1 - factor) + vb * factor);
    }
  }

  return out;
}

// ============================================================
// Phase 28: シネマティック 2D シーン Engine v4（横断ゴッドレイ・雷鳴フラッシュ・光学色収差）
// ============================================================

/**
 * 空や雲間から斜めに降り注ぐシーン横断ボリューメトリック・ゴッドレイ光条柱を適用する。
 */
export function applySceneGodrays(
  frame: PixelBuffer,
  godrays: CompiledSceneGodrays,
  opts: { t: number; preset: SceneLightingPreset },
): PixelBuffer {
  if (godrays.strength <= 0.001 || godrays.count <= 0) return frame;
  const w = frame.width;
  const h = frame.height;
  const out = frame.clone();
  const angleRad = godrays.angle * DEG2RAD;
  const slopeX = Math.tan(angleRad);
  const halfW = Math.max(3, godrays.width * 0.5);
  const ph = opts.t * Math.max(0, Math.round(godrays.speed)) * TAU;

  const col: Rgba =
    godrays.color ??
    (opts.preset === "day"
      ? [255, 246, 206, 255]
      : opts.preset === "sunset"
        ? [255, 198, 128, 255]
        : opts.preset === "twilight"
          ? [164, 214, 255, 255]
          : [118, 244, 214, 255]);

  const shafts: { x0: number; widthScale: number; phase: number }[] = [];
  for (let i = 0; i < godrays.count; i++) {
    const frac = (i + 0.5) / godrays.count;
    const x0 = w * (0.1 + 0.8 * frac) + (hash01(i, godrays.seed, 11) - 0.5) * (w / godrays.count) * 0.45;
    shafts.push({
      x0,
      widthScale: 0.72 + 0.52 * hash01(i, godrays.seed, 17),
      phase: hash01(i, godrays.seed, 23) * TAU,
    });
  }

  for (let y = 0; y < h; y++) {
    const v = y / Math.max(1, h - 1);
    const vertFade = Math.pow(1 - v * 0.78, 1.25);
    const shiftX = y * slopeX;
    for (let x = 0; x < w; x++) {
      let total = 0;
      for (let i = 0; i < shafts.length; i++) {
        const s = shafts[i]!;
        const drift = Math.sin(ph + s.phase) * 3.5;
        const dist = Math.abs(x - (s.x0 + shiftX + drift));
        const curHalf = halfW * s.widthScale * (0.75 + v * 0.55);
        if (dist < curHalf) {
          const u = 1 - dist / curHalf;
          const pulse = 0.78 + 0.22 * Math.sin(ph + s.phase * 1.7);
          total += u * u * pulse;
        }
      }
      if (total <= 0.02) continue;
      const eff = Math.min(0.75, total * vertFade * godrays.strength * 0.65);
      const p4 = (y * w + x) * 4;
      if (out.rgba[p4 + 3]! === 0) continue;
      out.rgba[p4] = clamp255(out.rgba[p4]! + col[0] * eff);
      out.rgba[p4 + 1] = clamp255(out.rgba[p4 + 1]! + col[1] * eff);
      out.rgba[p4 + 2] = clamp255(out.rgba[p4 + 2]! + col[2] * eff);
    }
  }

  return out;
}

/**
 * 嵐シーンの決定論的雷鳴フラッシュ＆天空分岐稲妻を適用する。
 */
export function applySceneLightning(
  frame: PixelBuffer,
  lightning: CompiledSceneLightning,
  opts: { frameIndex: number; frameCount: number },
): PixelBuffer {
  if (!lightning.frames.includes(opts.frameIndex)) return frame;
  const w = frame.width;
  const h = frame.height;
  const out = frame.clone();
  const lr = lightning.color[0];
  const lg = lightning.color[1];
  const lb = lightning.color[2];
  const fl = Math.max(0, Math.min(0.85, lightning.flashStrength));

  if (fl > 0.005) {
    for (let y = 0; y < h; y++) {
      const skyBias = 1 - (y / Math.max(1, h)) * 0.35;
      const lift = fl * skyBias;
      for (let x = 0; x < w; x++) {
        const p4 = (y * w + x) * 4;
        if (out.rgba[p4 + 3]! === 0) continue;
        out.rgba[p4] = clamp255(out.rgba[p4]! + lr * lift * 0.55);
        out.rgba[p4 + 1] = clamp255(out.rgba[p4 + 1]! + lg * lift * 0.55);
        out.rgba[p4 + 2] = clamp255(out.rgba[p4 + 2]! + lb * lift * 0.55);
      }
    }
  }

  const boltX0 = lightning.boltX >= 0 ? lightning.boltX : Math.round(w * (0.28 + 0.44 * hash01(opts.frameIndex, lightning.seed, 3)));
  const maxBoltY = Math.round(h * 0.62);
  let curX = boltX0;
  const drawBoltPx = (px: number, py: number, core: boolean): void => {
    if (px < 0 || px >= w || py < 0 || py >= h) return;
    const p4 = (py * w + px) * 4;
    if (core) {
      out.rgba[p4] = 252;
      out.rgba[p4 + 1] = 254;
      out.rgba[p4 + 2] = 255;
      out.rgba[p4 + 3] = 255;
    } else {
      out.rgba[p4] = clamp255(out.rgba[p4]! * 0.35 + lr * 0.85);
      out.rgba[p4 + 1] = clamp255(out.rgba[p4 + 1]! * 0.35 + lg * 0.85);
      out.rgba[p4 + 2] = clamp255(out.rgba[p4 + 2]! * 0.35 + lb * 0.85);
      out.rgba[p4 + 3] = 255;
    }
  };

  for (let y = 0; y < maxBoltY; y++) {
    if (y % 4 === 0) {
      const step = Math.round((hash01(y, opts.frameIndex, lightning.seed, 19) - 0.5) * 6);
      const nextX = Math.max(4, Math.min(w - 5, curX + step));
      const xLo = Math.min(curX, nextX);
      const xHi = Math.max(curX, nextX);
      for (let x = xLo; x <= xHi; x++) {
        drawBoltPx(x, y, true);
        drawBoltPx(x - 1, y, false);
        drawBoltPx(x + 1, y, false);
      }
      curX = nextX;
      if (y === Math.round(maxBoltY * 0.42)) {
        let bx = curX;
        const dir = hash01(opts.frameIndex, lightning.seed, 31) > 0.5 ? 1 : -1;
        for (let by = y; by < Math.min(maxBoltY, y + 26); by++) {
          if (by % 3 === 0) bx += dir * (1 + Math.round(hash01(by, lightning.seed, 37) * 2));
          drawBoltPx(bx, by, false);
        }
      }
    } else {
      drawBoltPx(curX, y, true);
      drawBoltPx(curX - 1, y, false);
      drawBoltPx(curX + 1, y, false);
    }
  }

  return out;
}

/**
 * シーン全体へ微細な光学 RGB 色収差を適用する（aberration / radial）。
 */
export function applySceneChromatic(frame: PixelBuffer, chromatic: CompiledSceneChromatic): PixelBuffer {
  if (chromatic.amount <= 0.05 || chromatic.strength <= 0.001) return frame;
  const w = frame.width;
  const h = frame.height;
  const out = frame.clone();
  const cx = w * 0.5;
  const cy = h * 0.5;
  const maxR = Math.hypot(cx, cy) || 1;
  const st = Math.max(0, Math.min(1, chromatic.strength));

  const sampleChan = (x: number, y: number, ch: number): number => {
    const ix = Math.max(0, Math.min(w - 1, Math.round(x)));
    const iy = Math.max(0, Math.min(h - 1, Math.round(y)));
    return frame.rgba[(iy * w + ix) * 4 + ch]!;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let ox = chromatic.amount;
      let oy = 0;
      if (chromatic.mode === "radial") {
        const dx = x - cx;
        const dy = y - cy;
        const d = Math.hypot(dx, dy);
        const f = Math.pow(d / maxR, 1.35) * chromatic.amount;
        ox = d > 0.5 ? (dx / d) * f : 0;
        oy = d > 0.5 ? (dy / d) * f : 0;
      }
      const p4 = (y * w + x) * 4;
      if (frame.rgba[p4 + 3]! === 0) continue;
      const rShift = sampleChan(x + ox, y + oy, 0);
      const bShift = sampleChan(x - ox, y - oy, 2);
      out.rgba[p4] = clamp255(frame.rgba[p4]! * (1 - st) + rShift * st);
      out.rgba[p4 + 2] = clamp255(frame.rgba[p4 + 2]! * (1 - st) + bShift * st);
    }
  }

  return out;
}
