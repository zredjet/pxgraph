// シーンのエフェクト系セクション（lighting / waterReflection / atmosphere / weather / grade / vignette / chromatic）の検証・コンパイル。

import { parseHexColor } from "../graph/color";
import { isEasingName, type EasingName } from "../graph/easing";
import type { JsonObject, JsonValue, Rgba } from "../graph/types";
import { GRADE_PRESETS, type GradePreset } from "../nodes/pixel/grade";
import { compileSceneLighting } from "./compile-lighting";
import {
  SCENE_WEATHER_MODES,
  type CompiledSceneAtmosphere,
  type CompiledSceneChromatic,
  type CompiledSceneGodrays,
  type CompiledSceneGrade,
  type CompiledSceneLighting,
  type CompiledSceneLightning,
  type CompiledSceneVignette,
  type CompiledSceneWaterReflection,
  type CompiledSceneWeather,
  type SceneNumberTrack,
  type SceneWeatherMode,
} from "./types";

export type SceneErrorFn = (code: string, path: string, message: string, hint?: string) => void;

export function isSceneObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function parseSceneTrack(
  raw: JsonValue | undefined,
  defaultVal: number,
  path: string,
  error: SceneErrorFn,
): SceneNumberTrack {
  if (raw === undefined) return { kind: "const", constVal: defaultVal };
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return { kind: "const", constVal: raw };
  }
  if (isSceneObj(raw)) {
    if ("keys" in raw && Array.isArray(raw.keys)) {
      const keys: { at: number; value: number; ease?: EasingName }[] = [];
      for (let i = 0; i < raw.keys.length; i++) {
        const k = raw.keys[i];
        if (!isSceneObj(k) || typeof k.at !== "number" || typeof k.value !== "number") {
          error("E_SCENE", `${path}.keys[${i}]`, 'keys の各要素は { "at": 0..1, "value": 数値 } で書きます。');
          continue;
        }
        let ease: EasingName | undefined;
        if (k.ease !== undefined) {
          if (typeof k.ease === "string" && isEasingName(k.ease)) ease = k.ease;
          else error("E_SCENE", `${path}.keys[${i}].ease`, `未知のイージング "${String(k.ease)}" です。`);
        }
        keys.push({ at: k.at, value: k.value, ...(ease ? { ease } : {}) });
      }
      keys.sort((a, b) => a.at - b.at);
      return { kind: "keys", keys };
    }
    if (typeof raw.from === "number" && typeof raw.to === "number") {
      let ease: EasingName = "linear";
      if (raw.ease !== undefined) {
        if (typeof raw.ease === "string" && isEasingName(raw.ease)) ease = raw.ease;
        else error("E_SCENE", `${path}.ease`, `未知のイージング "${String(raw.ease)}" です。`);
      }
      return { kind: "tween", from: raw.from, to: raw.to, ease };
    }
  }
  error("E_SCENE", path, "数値または { from, to, ease? } / { keys: [...] } で書きます。");
  return { kind: "const", constVal: defaultVal };
}

export interface CompiledSceneEffects {
  lighting: CompiledSceneLighting;
  waterReflection?: CompiledSceneWaterReflection;
  atmosphere?: CompiledSceneAtmosphere;
  weather?: CompiledSceneWeather;
  grade?: CompiledSceneGrade;
  vignette?: CompiledSceneVignette;
  chromatic?: CompiledSceneChromatic;
}

export function compileSceneEffects(
  root: JsonObject,
  height: number,
  frames: number,
  error: SceneErrorFn,
): CompiledSceneEffects {
  const lighting = compileSceneLighting(root.lighting, parseSceneTrack, error);

  // waterReflection（シーン水面自動映り込みプレーン）
  let waterReflection: CompiledSceneWaterReflection | undefined;
  if (root.waterReflection !== undefined) {
    if (!isSceneObj(root.waterReflection)) {
      error("E_SCENE", "waterReflection", '"waterReflection" は { "y": 132, "height": 60, ... } のオブジェクトで書きます。');
    } else {
      const rw = root.waterReflection;
      const wy = typeof rw.y === "number" ? Math.max(1, Math.min(height - 1, Math.round(rw.y))) : Math.round(height * 0.68);
      let tint: Rgba = [24, 52, 86, 255];
      if (rw.tint !== undefined) {
        if (typeof rw.tint === "string") {
          const parsedTint = parseHexColor(rw.tint);
          if (!parsedTint) error("E_SCENE", "waterReflection.tint", `色 "${rw.tint}" の形式が不正です。`);
          else tint = parsedTint;
        } else {
          error("E_SCENE", "waterReflection.tint", '"waterReflection.tint" は #rrggbb 文字列で書きます。');
        }
      }
      waterReflection = {
        y: wy,
        height: typeof rw.height === "number" ? Math.max(1, Math.min(height - wy, Math.round(rw.height))) : height - wy,
        squashY: typeof rw.squashY === "number" ? Math.max(0.25, Math.min(1.5, rw.squashY)) : 0.78,
        waveAmp: typeof rw.waveAmp === "number" ? Math.max(0, Math.min(8, rw.waveAmp)) : 1.5,
        wavelength: typeof rw.wavelength === "number" ? Math.max(2, Math.min(64, rw.wavelength)) : 8,
        cycles: typeof rw.cycles === "number" ? Math.round(rw.cycles) : 1,
        tint,
        strength: typeof rw.strength === "number" ? Math.max(0.05, Math.min(0.95, rw.strength)) : 0.6,
        fade: typeof rw.fade === "number" ? Math.max(0, Math.min(0.95, rw.fade)) : 0.42,
        shimmer: typeof rw.shimmer === "number" ? Math.max(0, Math.min(1.5, rw.shimmer)) : 0.35,
      };
    }
  }

  // atmosphere（大気遠近法フォグ＋シームレス雲影ゴボ）
  let atmosphere: CompiledSceneAtmosphere | undefined;
  if (root.atmosphere !== undefined) {
    if (!isSceneObj(root.atmosphere)) {
      error("E_SCENE", "atmosphere", '"atmosphere" は { "fogColor": "#283a68", "fogAmount": 0.3, ... } で書きます。');
    } else {
      const ra = root.atmosphere;
      let fogColor: Rgba = [44, 62, 108, 255];
      if (ra.fogColor !== undefined) {
        if (typeof ra.fogColor === "string") {
          const parsedFog = parseHexColor(ra.fogColor);
          if (!parsedFog) error("E_SCENE", "atmosphere.fogColor", `色 "${ra.fogColor}" の形式が不正です。`);
          else fogColor = parsedFog;
        } else {
          error("E_SCENE", "atmosphere.fogColor", '"atmosphere.fogColor" は #rrggbb 文字列で書きます。');
        }
      }
      let godrays: CompiledSceneGodrays | undefined;
      if (ra.godrays !== undefined) {
        if (!isSceneObj(ra.godrays)) {
          error("E_SCENE", "atmosphere.godrays", '"atmosphere.godrays" は { "strength": 0.35, "count": 4, "angle": 24, ... } で書きます。');
        } else {
          const rg = ra.godrays;
          let gCol: Rgba | undefined;
          if (rg.color !== undefined) {
            if (typeof rg.color === "string") {
              const parsed = parseHexColor(rg.color);
              if (!parsed) error("E_SCENE", "atmosphere.godrays.color", `色 "${rg.color}" の形式が不正です。`);
              else gCol = parsed;
            } else {
              error("E_SCENE", "atmosphere.godrays.color", '"atmosphere.godrays.color" は #rrggbb 文字列で書きます。');
            }
          }
          godrays = {
            strength: typeof rg.strength === "number" ? Math.max(0, Math.min(1, rg.strength)) : 0.36,
            count: typeof rg.count === "number" ? Math.max(1, Math.min(12, Math.round(rg.count))) : 4,
            angle: typeof rg.angle === "number" ? Math.max(-75, Math.min(75, rg.angle)) : 24,
            width: typeof rg.width === "number" ? Math.max(4, Math.min(80, rg.width)) : 18,
            ...(gCol ? { color: gCol } : {}),
            speed: typeof rg.speed === "number" ? Math.max(0, Math.min(4, rg.speed)) : 1,
            seed: typeof rg.seed === "number" ? Math.round(rg.seed) : 7,
          };
        }
      }
      atmosphere = {
        fogColor,
        fogAmount: typeof ra.fogAmount === "number" ? Math.max(0, Math.min(0.85, ra.fogAmount)) : 0,
        fogStartY: typeof ra.fogStartY === "number" ? Math.round(ra.fogStartY) : 0,
        fogEndY: typeof ra.fogEndY === "number" ? Math.round(ra.fogEndY) : Math.round(height * 0.65),
        cloudShadow: typeof ra.cloudShadow === "number" ? Math.max(0, Math.min(0.7, ra.cloudShadow)) : 0,
        cloudScale: typeof ra.cloudScale === "number" ? Math.max(8, Math.min(256, ra.cloudScale)) : 44,
        cloudSpeedX: typeof ra.cloudSpeedX === "number" ? ra.cloudSpeedX : 1,
        cloudSpeedY: typeof ra.cloudSpeedY === "number" ? ra.cloudSpeedY : 0,
        ...(typeof ra.parallaxFog === "number" ? { parallaxFog: Math.max(0, Math.min(0.9, ra.parallaxFog)) } : {}),
        ...(godrays ? { godrays } : {}),
      };
    }
  }

  // weather（シーン内蔵シームレス天候＋水面自動波紋）
  let weather: CompiledSceneWeather | undefined;
  if (root.weather !== undefined) {
    if (!isSceneObj(root.weather)) {
      error("E_SCENE", "weather", '"weather" は { "mode": "rain", "count": 48, ... } で書きます。');
    } else {
      const rw = root.weather;
      let mode: SceneWeatherMode = "rain";
      if (rw.mode !== undefined) {
        if (typeof rw.mode === "string" && (SCENE_WEATHER_MODES as readonly string[]).includes(rw.mode)) {
          mode = rw.mode as SceneWeatherMode;
        } else {
          error("E_SCENE", "weather.mode", `未知の天候モード "${String(rw.mode)}" です。`, `指定可能: ${SCENE_WEATHER_MODES.join(", ")}`);
        }
      }
      let wCol: Rgba | undefined;
      if (rw.color !== undefined) {
        if (typeof rw.color === "string") {
          const parsedC = parseHexColor(rw.color);
          if (!parsedC) error("E_SCENE", "weather.color", `色 "${rw.color}" の形式が不正です。`);
          else wCol = parsedC;
        } else {
          error("E_SCENE", "weather.color", '"weather.color" は #rrggbb 文字列で書きます。');
        }
      }
      let lightning: CompiledSceneLightning | undefined;
      if (rw.lightning !== undefined && rw.lightning !== false) {
        if (rw.lightning === true) {
          lightning = {
            frames: [Math.min(Math.max(0, frames - 1), 2)],
            boltX: -1,
            color: [190, 224, 255, 255],
            flashStrength: 0.42,
            seed: 13,
          };
        } else if (isSceneObj(rw.lightning)) {
          const rlt = rw.lightning;
          const ltFrames =
            Array.isArray(rlt.frames) && rlt.frames.every((v) => typeof v === "number")
              ? (rlt.frames as number[]).map((v) => Math.max(0, Math.round(v)))
              : [Math.min(Math.max(0, frames - 1), 2)];
          let ltCol: Rgba = [190, 224, 255, 255];
          if (typeof rlt.color === "string") {
            const parsed = parseHexColor(rlt.color);
            if (!parsed) error("E_SCENE", "weather.lightning.color", `色 "${rlt.color}" の形式が不正です。`);
            else ltCol = parsed;
          }
          lightning = {
            frames: ltFrames,
            boltX: typeof rlt.boltX === "number" ? Math.round(rlt.boltX) : -1,
            color: ltCol,
            flashStrength: typeof rlt.flashStrength === "number" ? Math.max(0, Math.min(0.9, rlt.flashStrength)) : 0.42,
            seed: typeof rlt.seed === "number" ? Math.round(rlt.seed) : 13,
          };
        } else {
          error("E_SCENE", "weather.lightning", '"weather.lightning" は true または { "frames": [2], ... } で書きます。');
        }
      }
      weather = {
        mode,
        count: typeof rw.count === "number" ? Math.max(0, Math.min(240, Math.round(rw.count))) : 42,
        wind: typeof rw.wind === "number" ? Math.max(-4, Math.min(4, rw.wind)) : 0.4,
        speed: typeof rw.speed === "number" ? Math.max(0.25, Math.min(6, rw.speed)) : 1,
        ...(wCol ? { color: wCol } : {}),
        opacity: typeof rw.opacity === "number" ? Math.max(0.05, Math.min(1, rw.opacity)) : 0.72,
        waterRipples: typeof rw.waterRipples === "boolean" ? rw.waterRipples : true,
        ...(rw.interactWithDialogue === true ? { interactWithDialogue: true } : {}),
        seed: typeof rw.seed === "number" ? Math.round(rw.seed) : 7,
        ...(lightning ? { lightning } : {}),
      };
    }
  }

  // grade（シーン全体 OKLCH カラーグレーディング）
  let grade: CompiledSceneGrade | undefined;
  if (root.grade !== undefined) {
    if (!isSceneObj(root.grade)) {
      error("E_SCENE", "grade", '"grade" は { "preset": "moonlight", "strength": 0.45, ... } で書きます。');
    } else {
      const rg = root.grade;
      let preset: GradePreset = "custom";
      if (rg.preset !== undefined) {
        if (typeof rg.preset === "string" && (GRADE_PRESETS as readonly string[]).includes(rg.preset)) {
          preset = rg.preset as GradePreset;
        } else {
          error("E_SCENE", "grade.preset", `未知のグレーディング preset "${String(rg.preset)}" です。`, `指定可能: ${GRADE_PRESETS.join(", ")}`);
        }
      }
      let shadowTint: Rgba | undefined;
      if (typeof rg.shadowTint === "string") {
        const sc = parseHexColor(rg.shadowTint);
        if (!sc) error("E_SCENE", "grade.shadowTint", `色 "${rg.shadowTint}" の形式が不正です。`);
        else shadowTint = sc;
      }
      let highlightTint: Rgba | undefined;
      if (typeof rg.highlightTint === "string") {
        const hc = parseHexColor(rg.highlightTint);
        if (!hc) error("E_SCENE", "grade.highlightTint", `色 "${rg.highlightTint}" の形式が不正です。`);
        else highlightTint = hc;
      }
      grade = {
        preset,
        strength: typeof rg.strength === "number" ? Math.max(0, Math.min(1, rg.strength)) : 0.45,
        saturation: typeof rg.saturation === "number" ? Math.max(0, Math.min(2, rg.saturation)) : 1.0,
        contrast: typeof rg.contrast === "number" ? Math.max(0.4, Math.min(2, rg.contrast)) : 1.0,
        brightness: typeof rg.brightness === "number" ? Math.max(-0.5, Math.min(0.5, rg.brightness)) : 0,
        hueShift: typeof rg.hueShift === "number" ? rg.hueShift : 0,
        ...(shadowTint ? { shadowTint } : {}),
        ...(highlightTint ? { highlightTint } : {}),
        tintStrength: typeof rg.tintStrength === "number" ? Math.max(0, Math.min(1, rg.tintStrength)) : 0.45,
      };
    }
  }

  // vignette（シネマティック四隅ビネット）
  let vignette: CompiledSceneVignette | undefined;
  if (root.vignette !== undefined) {
    if (!isSceneObj(root.vignette)) {
      error("E_SCENE", "vignette", '"vignette" は { "strength": 0.42, "radius": 0.58, "color"?: "#0a0c1c" } で書きます。');
    } else {
      const rv = root.vignette;
      let vCol: Rgba = [8, 10, 22, 255];
      if (typeof rv.color === "string") {
        const vc = parseHexColor(rv.color);
        if (!vc) error("E_SCENE", "vignette.color", `色 "${rv.color}" の形式が不正です。`);
        else vCol = vc;
      }
      vignette = {
        strength: typeof rv.strength === "number" ? Math.max(0, Math.min(0.9, rv.strength)) : 0.4,
        radius: typeof rv.radius === "number" ? Math.max(0.15, Math.min(0.95, rv.radius)) : 0.58,
        color: vCol,
      };
    }
  }

  // chromatic（シーン全体への微細光学 RGB 色収差）
  let chromatic: CompiledSceneChromatic | undefined;
  if (root.chromatic !== undefined) {
    if (!isSceneObj(root.chromatic)) {
      error("E_SCENE", "chromatic", '"chromatic" は { "mode": "radial", "amount": 1.2, "strength": 0.45 } で書きます。');
    } else {
      const rc = root.chromatic;
      const mode: "aberration" | "radial" = rc.mode === "aberration" ? "aberration" : "radial";
      if (rc.mode !== undefined && rc.mode !== "aberration" && rc.mode !== "radial") {
        error("E_SCENE", "chromatic.mode", `未知の chromatic.mode "${String(rc.mode)}" です。`, "指定可能: aberration, radial");
      }
      chromatic = {
        mode,
        amount: typeof rc.amount === "number" ? Math.max(0, Math.min(8, rc.amount)) : 1.2,
        strength: typeof rc.strength === "number" ? Math.max(0, Math.min(1, rc.strength)) : 0.42,
      };
    }
  }

  return {
    lighting,
    ...(waterReflection ? { waterReflection } : {}),
    ...(atmosphere ? { atmosphere } : {}),
    ...(weather ? { weather } : {}),
    ...(grade ? { grade } : {}),
    ...(vignette ? { vignette } : {}),
    ...(chromatic ? { chromatic } : {}),
  };
}
