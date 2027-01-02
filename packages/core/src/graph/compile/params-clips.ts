// params・variants・clips・トップレベル events および clip/variant/--set 優先解決のコンパイル。

import { parseHexColor } from "../color";
import { parseMotionSpec } from "../motions";
import type { ParsedStyleFile } from "../style";
import { suggest } from "../suggest";
import type {
  CompileOptions,
  CompiledCanvas,
  CompiledClipDef,
  CompiledEventDef,
  CompiledMotionSpec,
  CompiledParamDef,
  CompiledVariantDef,
  Direction4,
  JsonObject,
  JsonValue,
  ParamType,
  Rgba,
  Vec2,
} from "../types";
import { parseEventsList } from "./complex-params";
import {
  CLIP_KEYS,
  IDENT_RE,
  PARAM_LONG_KEYS,
  PARAM_TYPES,
  VARIANT_NAME_RE,
  isObj,
  parseOverrideValue,
  parseParamLiteral,
  type CompileIssueFn,
} from "./constants";

export interface CompiledParamsAndSelection {
  canvas: CompiledCanvas;
  params: Map<string, CompiledParamDef>;
  paramValues: Map<string, number | boolean | Vec2 | Rgba>;
  styleProvidedParams: Set<string>;
  variants: Map<string, CompiledVariantDef>;
  clips: Map<string, CompiledClipDef>;
  activeClip: string | undefined;
  activeVariant: string | undefined;
  activeMotion: CompiledMotionSpec | undefined;
  activeEvents: readonly CompiledEventDef[];
  hasAnyMotion: boolean;
}

export function compileParamsAndSelection(
  rootVal: JsonObject,
  initialCanvas: CompiledCanvas,
  parsedStyle: ParsedStyleFile | undefined,
  topMotion: CompiledMotionSpec | undefined,
  activeDirection: Direction4 | undefined,
  options: CompileOptions | undefined,
  error: CompileIssueFn,
  warn: CompileIssueFn,
): CompiledParamsAndSelection {
  let canvas = initialCanvas;

  // params（共有スタイル style.params をベースにし、グラフ固有 params で上書き）
  const params = new Map<string, CompiledParamDef>();
  const paramValues = new Map<string, number | boolean | Vec2 | Rgba>();
  const styleProvidedParams = new Set<string>();
  let mergedRawParams: JsonObject | undefined;
  if (parsedStyle && Object.keys(parsedStyle.params).length > 0) {
    mergedRawParams = { ...parsedStyle.params };
    for (const k of Object.keys(parsedStyle.params)) styleProvidedParams.add(k);
  }
  if (rootVal.params !== undefined) {
    if (!isObj(rootVal.params)) {
      error("E_PARAM", "params", '"params" はオブジェクトで書きます。', '例: "params": { "size": 8 }');
    } else {
      mergedRawParams = { ...(mergedRawParams ?? {}), ...rootVal.params };
      for (const k of Object.keys(rootVal.params)) styleProvidedParams.delete(k);
    }
  }
  if (mergedRawParams !== undefined) {
    for (const [name, raw] of Object.entries(mergedRawParams)) {
      const path = `params.${name}`;
      if (!IDENT_RE.test(name)) {
        error("E_PARAM", path, `パラメータ名 "${name}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの名前にする（例: bladeLen）。");
        continue;
      }
      let type: ParamType | undefined;
      let value: number | boolean | Vec2 | Rgba | undefined;
      let min: number | undefined;
      let max: number | undefined;
      let label: string | undefined;
      let rawVal: JsonValue = raw;

      if (isObj(raw)) {
        for (const k of Object.keys(raw)) {
          if (!PARAM_LONG_KEYS.has(k)) {
            const cand = suggest(k, PARAM_LONG_KEYS);
            error("E_UNKNOWN_KEY", `${path}.${k}`, `params.${name} に未知のキー "${k}" があります。`, cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...PARAM_LONG_KEYS].join(", ")}`);
          }
        }
        if (typeof raw.type !== "string" || !(PARAM_TYPES as readonly string[]).includes(raw.type)) {
          error("E_PARAM", `${path}.type`, `params.${name}.type が不正です。`, `type は ${PARAM_TYPES.join(" / ")} のいずれかにする。`);
          continue;
        }
        type = raw.type as ParamType;
        rawVal = raw.value ?? null;
        if (raw.value === undefined) {
          error("E_PARAM", `${path}.value`, `params.${name} に必須キー "value" がありません。`, '"value" に既定値を書く。');
          continue;
        }
        if (raw.min !== undefined) {
          if (typeof raw.min !== "number" || !Number.isFinite(raw.min)) {
            error("E_PARAM", `${path}.min`, "min は数値で書きます。");
          } else {
            min = raw.min;
          }
        }
        if (raw.max !== undefined) {
          if (typeof raw.max !== "number" || !Number.isFinite(raw.max)) {
            error("E_PARAM", `${path}.max`, "max は数値で書きます。");
          } else {
            max = raw.max;
          }
        }
        if (min !== undefined && max !== undefined && min > max) {
          error("E_PARAM", path, `min (${min}) が max (${max}) より大きいです。`, "min <= max になるように直す。");
        }
        if (raw.label !== undefined) {
          if (typeof raw.label !== "string") error("E_PARAM", `${path}.label`, "label は文字列で書きます。");
          else label = raw.label;
        }
        value = parseParamLiteral(type, raw.value, `${path}.value`, error);
      } else {
        if (typeof raw === "number" && Number.isFinite(raw)) {
          type = Number.isInteger(raw) ? "int" : "number";
          value = raw;
        } else if (typeof raw === "boolean") {
          type = "bool";
          value = raw;
        } else if (typeof raw === "string") {
          const c = parseHexColor(raw);
          if (!c) {
            error("E_PARAM", path, `色文字列 "${raw}" の形式が不正です。`, "#rgb、#rgba、#rrggbb、#rrggbbaa のいずれかで書く。");
            continue;
          }
          type = "color";
          value = c;
        } else if (Array.isArray(raw) && raw.length === 2 && typeof raw[0] === "number" && typeof raw[1] === "number") {
          type = "vec2";
          value = [raw[0], raw[1]];
        } else {
          error("E_PARAM", path, `params.${name} の値の型を判別できません。`, "数値・真偽値・#色・[x, y] または { type, value } で書く。");
          continue;
        }
      }

      if (type && value !== undefined) {
        if ((type === "int" || type === "number") && typeof value === "number") {
          if (min !== undefined && value < min) {
            warn("W_RANGE", path, `既定値 ${value} が min (${min}) より小さいです。`, `value を ${min} 以上にするか min を下げる。`);
          }
          if (max !== undefined && value > max) {
            warn("W_RANGE", path, `既定値 ${value} が max (${max}) より大きいです。`, `value を ${max} 以下にするか max を上げる。`);
          }
        }
        params.set(name, { name, type, value, rawValue: rawVal, min, max, label });
        paramValues.set(name, value);
      }
    }
  }

  // Phase 3: variants の検証・収集
  const variants = new Map<string, CompiledVariantDef>();
  const variantParsedParams = new Map<string, Map<string, number | boolean | Vec2 | Rgba>>();
  if (rootVal.variants !== undefined) {
    if (!isObj(rootVal.variants)) {
      error("E_VARIANT", "variants", '"variants" はオブジェクトで書きます。', '例: "variants": { "gold": { "bladeColor": "#f4c542" } }');
    } else {
      for (const [vName, rawV] of Object.entries(rootVal.variants)) {
        const vPath = `variants.${vName}`;
        if (!VARIANT_NAME_RE.test(vName)) {
          error("E_VARIANT", vPath, `バリアント名 "${vName}" は英数字と _ / - で書いてください。`);
          continue;
        }
        if (!isObj(rawV)) {
          error("E_VARIANT", vPath, `variants.${vName} は { "param名": 値 } のオブジェクトで書きます。`);
          continue;
        }
        const rawMap = new Map<string, JsonValue>();
        const parsedMap = new Map<string, number | boolean | Vec2 | Rgba>();
        for (const [pName, pVal] of Object.entries(rawV)) {
          const pDef = params.get(pName);
          if (!pDef) {
            const cand = suggest(pName, params.keys());
            error(
              "E_VARIANT",
              `${vPath}.${pName}`,
              `バリアント "${vName}" が未定義のパラメータ "${pName}" を指定しています。`,
              cand ? `"${cand}" の打ち間違いですか？` : `定義済み params: ${[...params.keys()].join(", ") || "(なし)"}`,
            );
            continue;
          }
          const lit = parseParamLiteral(pDef.type, pVal, `${vPath}.${pName}`, error);
          if (lit !== undefined) {
            rawMap.set(pName, pVal);
            parsedMap.set(pName, lit);
          }
        }
        variants.set(vName, { name: vName, params: rawMap });
        variantParsedParams.set(vName, parsedMap);
      }
    }
  }

  // Phase 3: clips の検証・収集
  const clips = new Map<string, CompiledClipDef>();
  const clipParsedParams = new Map<string, Map<string, number | boolean | Vec2 | Rgba>>();
  if (rootVal.clips !== undefined) {
    if (!isObj(rootVal.clips)) {
      error("E_CLIP", "clips", '"clips" はオブジェクトで書きます。', '例: "clips": { "idle": { "frames": 4, "fps": 6, "loop": true } }');
    } else {
      for (const [cName, rawC] of Object.entries(rootVal.clips)) {
        const cPath = `clips.${cName}`;
        if (!VARIANT_NAME_RE.test(cName)) {
          error("E_CLIP", cPath, `クリップ名 "${cName}" は英数字と _ / - で書いてください。`);
          continue;
        }
        if (!isObj(rawC)) {
          error("E_CLIP", cPath, `clips.${cName} はオブジェクトで書きます。`);
          continue;
        }
        for (const k of Object.keys(rawC)) {
          if (!CLIP_KEYS.has(k)) {
            const cand = suggest(k, CLIP_KEYS);
            error("E_UNKNOWN_KEY", `${cPath}.${k}`, `clips.${cName} に未知のキー "${k}" があります。`, cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...CLIP_KEYS].join(", ")}`);
          }
        }
        let cFrames = canvas.frames;
        if (rawC.frames !== undefined) {
          if (typeof rawC.frames !== "number" || !Number.isInteger(rawC.frames) || rawC.frames < 1 || rawC.frames > 128) {
            error("E_CLIP", `${cPath}.frames`, "clips.*.frames は 1〜128 の整数で書きます。");
          } else cFrames = rawC.frames;
        }
        let cFps = canvas.fps;
        if (rawC.fps !== undefined) {
          if (typeof rawC.fps !== "number" || !Number.isFinite(rawC.fps) || rawC.fps < 1 || rawC.fps > 60) {
            error("E_CLIP", `${cPath}.fps`, "clips.*.fps は 1〜60 の数値で書きます。");
          } else cFps = rawC.fps;
        }
        let cFrameDurations: number[] | undefined;
        if (rawC.frameDurations !== undefined) {
          if (!Array.isArray(rawC.frameDurations) || rawC.frameDurations.length !== cFrames) {
            error(
              "E_CLIP",
              `${cPath}.frameDurations`,
              `clips.${cName}.frameDurations はフレーム数 (${cFrames}) と同じ長さの正の整数配列（ms）で書きます。`,
            );
          } else {
            const parsedDurs: number[] = [];
            let ok = true;
            for (let fi = 0; fi < rawC.frameDurations.length; fi++) {
              const d = rawC.frameDurations[fi];
              if (typeof d !== "number" || !Number.isInteger(d) || d < 10 || d > 60000) {
                error("E_CLIP", `${cPath}.frameDurations[${fi}]`, `frameDurations[${fi}] は 10〜60000 の整数（ms）で書きます。`);
                ok = false;
              } else {
                parsedDurs.push(d);
              }
            }
            if (ok) cFrameDurations = parsedDurs;
          }
        }
        let cLoop = canvas.loop;
        if (rawC.loop !== undefined) {
          if (typeof rawC.loop !== "boolean") {
            error("E_CLIP", `${cPath}.loop`, "clips.*.loop は真偽値で書きます。");
          } else cLoop = rawC.loop;
        }
        let cAnchor: Vec2 | undefined;
        if (rawC.anchor !== undefined) {
          if (
            !Array.isArray(rawC.anchor) ||
            rawC.anchor.length !== 2 ||
            typeof rawC.anchor[0] !== "number" ||
            typeof rawC.anchor[1] !== "number"
          ) {
            error("E_CLIP", `${cPath}.anchor`, "clips.*.anchor は [x, y] で書きます。");
          } else cAnchor = [rawC.anchor[0], rawC.anchor[1]];
        }
        const cDesc = typeof rawC.description === "string" ? rawC.description : undefined;
        let cMotion: CompiledMotionSpec | undefined;
        if (rawC.motion !== undefined) {
          cMotion = parseMotionSpec(rawC.motion, `${cPath}.motion`, error);
        }
        let cEvents: CompiledEventDef[] | undefined;
        if (rawC.events !== undefined) {
          cEvents = parseEventsList(rawC.events, `${cPath}.events`, cFrames, error);
        }
        const rawMap = new Map<string, JsonValue>();
        const parsedMap = new Map<string, number | boolean | Vec2 | Rgba>();
        if (rawC.params !== undefined) {
          if (!isObj(rawC.params)) {
            error("E_CLIP", `${cPath}.params`, "clips.*.params はオブジェクトで書きます。");
          } else {
            for (const [pName, pVal] of Object.entries(rawC.params)) {
              const pDef = params.get(pName);
              if (!pDef) {
                const cand = suggest(pName, params.keys());
                error(
                  "E_CLIP",
                  `${cPath}.params.${pName}`,
                  `クリップ "${cName}" が未定義のパラメータ "${pName}" を指定しています。`,
                  cand ? `"${cand}" の打ち間違いですか？` : `定義済み params: ${[...params.keys()].join(", ") || "(なし)"}`,
                );
                continue;
              }
              const lit = parseParamLiteral(pDef.type, pVal, `${cPath}.params.${pName}`, error);
              if (lit !== undefined) {
                rawMap.set(pName, pVal);
                parsedMap.set(pName, lit);
              }
            }
          }
        }
        clips.set(cName, {
          name: cName,
          ...(cDesc ? { description: cDesc } : {}),
          frames: cFrames,
          fps: cFps,
          ...(cFrameDurations ? { frameDurations: cFrameDurations } : {}),
          loop: cLoop,
          ...(cAnchor ? { anchor: cAnchor } : {}),
          ...(cMotion ? { motion: cMotion } : {}),
          ...(cEvents ? { events: cEvents } : {}),
          params: rawMap,
        });
        clipParsedParams.set(cName, parsedMap);
      }
    }
  }

  // Phase 14: トップレベル events（アニメーションフレームイベント）
  const topEvents: CompiledEventDef[] =
    rootVal.events !== undefined ? parseEventsList(rootVal.events, "events", canvas.frames, error) : [];

  // 優先順: --set > --variant > --clip > params 既定値
  let activeClip: string | undefined;
  let activeClipMotion: CompiledMotionSpec | undefined;
  let activeClipEvents: readonly CompiledEventDef[] | undefined;
  if (options?.clip !== undefined) {
    const clipDef = clips.get(options.clip);
    if (!clipDef) {
      const cand = suggest(options.clip, clips.keys());
      error(
        "E_CLIP",
        `--clip ${options.clip}`,
        `クリップ "${options.clip}" はグラフに定義されていません。`,
        cand ? `"${cand}" の打ち間違いですか？` : `定義済み clips: ${[...clips.keys()].join(", ") || "(なし)"}`,
      );
    } else {
      activeClip = clipDef.name;
      activeClipMotion = clipDef.motion;
      activeClipEvents = clipDef.events;
      const nextFrameDurations =
        clipDef.frameDurations ??
        (canvas.frameDurations && canvas.frameDurations.length === clipDef.frames ? canvas.frameDurations : undefined);
      canvas = {
        width: canvas.width,
        height: canvas.height,
        frames: clipDef.frames,
        fps: clipDef.fps,
        ...(nextFrameDurations ? { frameDurations: nextFrameDurations } : {}),
        loop: clipDef.loop,
        tile: canvas.tile,
        anchor: clipDef.anchor ?? canvas.anchor,
        allowSemiAlpha: canvas.allowSemiAlpha,
        ...(canvas.allowEdges ? { allowEdges: canvas.allowEdges } : {}),
      };
      const cp = clipParsedParams.get(clipDef.name);
      if (cp) {
        for (const [k, v] of cp) paramValues.set(k, v);
      }
    }
  }
  const rawActiveMotion: CompiledMotionSpec | undefined = activeClipMotion ?? topMotion;
  const activeMotion: CompiledMotionSpec | undefined =
    rawActiveMotion && activeDirection
      ? {
          ...rawActiveMotion,
          facing:
            activeDirection === "down"
              ? "down"
              : activeDirection === "up"
                ? "up"
                : activeDirection === "left"
                  ? "left"
                  : "side",
        }
      : rawActiveMotion;
  const activeEvents: readonly CompiledEventDef[] = activeClipEvents ?? topEvents;
  const hasAnyMotion = activeMotion !== undefined || [...clips.values()].some((c) => c.motion !== undefined);

  let activeVariant: string | undefined;
  if (options?.variant !== undefined) {
    const vDef = variants.get(options.variant);
    if (!vDef) {
      const cand = suggest(options.variant, variants.keys());
      error(
        "E_VARIANT",
        `--variant ${options.variant}`,
        `バリアント "${options.variant}" はグラフに定義されていません。`,
        cand ? `"${cand}" の打ち間違いですか？` : `定義済み variants: ${[...variants.keys()].join(", ") || "(なし)"}`,
      );
    } else {
      activeVariant = vDef.name;
      const vp = variantParsedParams.get(vDef.name);
      if (vp) {
        for (const [k, v] of vp) paramValues.set(k, v);
      }
    }
  }

  // CLI --set の上書き適用
  if (options?.overrides) {
    for (const [name, strVal] of options.overrides) {
      const def = params.get(name);
      if (!def) {
        const cand = suggest(name, params.keys());
        error(
          "E_PARAM",
          `--set ${name}`,
          `上書きしようとしたパラメータ "${name}" はグラフに定義されていません。`,
          cand ? `"${cand}" の打ち間違いですか？` : `定義済み params: ${[...params.keys()].join(", ") || "(なし)"}`,
        );
        continue;
      }
      const parsedVal = parseOverrideValue(def.type, strVal);
      if (parsedVal === null) {
        error("E_PARAM", `--set ${name}`, `"${strVal}" は ${def.type} 型の値として読めません。`, `${def.type} 型に合う形式で指定する。`);
        continue;
      }
      paramValues.set(name, parsedVal);
    }
  }

  return {
    canvas,
    params,
    paramValues,
    styleProvidedParams,
    variants,
    clips,
    activeClip,
    activeVariant,
    activeMotion,
    activeEvents,
    hasAnyMotion,
  };
}
