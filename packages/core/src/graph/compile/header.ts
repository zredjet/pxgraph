// トップレベルメタデータ（version / description / lintIgnore / style / look / motion / directions / locales）および canvas のコンパイル。

import { parseMotionSpec } from "../motions";
import { isLookPreset, parseStyleText, VALID_LOOK_PRESETS, type ParsedStyleFile } from "../style";
import { suggest } from "../suggest";
import {
  VALID_CANVAS_EDGES,
  VALID_DIRECTIONS,
  isDirection4,
  type CanvasEdge,
  type CompileOptions,
  type CompiledCanvas,
  type CompiledMotionSpec,
  type Direction4,
  type JsonObject,
  type LookPreset,
  type Vec2,
} from "../types";
import {
  CANVAS_EDGE_SET,
  CANVAS_KEYS,
  SUPPRESSIBLE_LINT_CODES,
  TOP_KEYS,
  isObj,
  type CompileIssueFn,
} from "./constants";

export interface CompiledHeader {
  description: string | undefined;
  lintIgnore: string[] | undefined;
  lintIgnoreSet: Set<string>;
  effectiveStylePath: string | undefined;
  parsedStyle: ParsedStyleFile | undefined;
  effectiveLook: LookPreset | undefined;
  topMotion: CompiledMotionSpec | undefined;
  directions: Direction4[] | undefined;
  activeDirection: Direction4 | undefined;
  locales: Map<string, Map<string, string>>;
  activeLocale: string | undefined;
  activeLocaleMap: Map<string, string>;
  canvas: CompiledCanvas;
}

export function compileHeaderAndCanvas(
  rootVal: JsonObject,
  options: CompileOptions | undefined,
  error: CompileIssueFn,
): CompiledHeader {
  for (const key of Object.keys(rootVal)) {
    if (!TOP_KEYS.has(key)) {
      const cand = suggest(key, TOP_KEYS);
      error(
        "E_UNKNOWN_KEY",
        key,
        `トップレベルに未知のキー "${key}" があります。`,
        cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...TOP_KEYS].join(", ")}`,
      );
    }
  }

  if (rootVal.version === undefined) {
    error("E_SCHEMA", "version", '必須キー "version" がありません。', '"version": 1 を足す。');
  } else if (rootVal.version !== 1) {
    error("E_SCHEMA", "version", `対応していないバージョン ${JSON.stringify(rootVal.version)} です。`, '"version": 1 にする。');
  }

  let description: string | undefined;
  if (rootVal.description !== undefined) {
    if (typeof rootVal.description !== "string") {
      error("E_TYPE", "description", '"description" は文字列で書きます。', '例: "description": "16x16 の鉄の剣"');
    } else {
      description = rootVal.description;
    }
  }

  // Phase 39: トップレベル lintIgnore（警告・リント・批評コードのグラフ単位抑制、E_* は抑制不可）
  let lintIgnore: string[] | undefined;
  const lintIgnoreSet = new Set<string>();
  if (rootVal.lintIgnore !== undefined) {
    if (!Array.isArray(rootVal.lintIgnore)) {
      error("E_TYPE", "lintIgnore", '"lintIgnore" は警告・リントコード文字列の配列で書きます。', '例: "lintIgnore": ["W_CLIPPED"]');
    } else {
      const list: string[] = [];
      for (let i = 0; i < rootVal.lintIgnore.length; i++) {
        const rawCode = rootVal.lintIgnore[i];
        const iPath = `lintIgnore[${i}]`;
        if (typeof rawCode !== "string" || rawCode.trim() === "") {
          error("E_TYPE", iPath, "lintIgnore の各要素は非空の文字列コードで書きます。", '例: "W_CLIPPED", "L_PARAM_NO_RANGE"');
          continue;
        }
        const code = rawCode.trim();
        if (code.startsWith("E_")) {
          error("E_TYPE", iPath, `エラーコード "${code}" は lintIgnore で抑制できません。`, "抑制できるのは W_* / L_* / C_* の警告・リント・批評コードのみです。");
          continue;
        }
        if (!SUPPRESSIBLE_LINT_CODES.has(code)) {
          const cand = suggest(code, SUPPRESSIBLE_LINT_CODES);
          error(
            "E_TYPE",
            iPath,
            `lintIgnore に未知の警告・リントコード "${code}" が指定されています。`,
            cand ? `"${cand}" の打ち間違いですか？` : `主な指定可能コード: W_CLIPPED, W_ORPHAN_PIXEL, W_EXPR_CLAMP_ORDER, L_LAYER_OCCLUDED, W_HD2D_EMISSIVE_FLOOD`,
          );
          continue;
        }
        if (!lintIgnoreSet.has(code)) {
          lintIgnoreSet.add(code);
          list.push(code);
        }
      }
      if (list.length > 0) lintIgnore = list;
    }
  }

  // Phase 7: style (プロジェクト共通スタイル pxgraph.style.json) & look
  let stylePath: string | undefined;
  let parsedStyle: ParsedStyleFile | undefined;
  if (rootVal.style !== undefined) {
    if (typeof rootVal.style !== "string" || rootVal.style.trim() === "") {
      error("E_STYLE", "style", '"style" はスタイル JSON ファイルへの相対パス（文字列）で書きます。', '例: "style": "./pxgraph.style.json"');
    } else {
      stylePath = rootVal.style.trim();
    }
  }
  const effectiveStylePath = options?.styleOverride ?? stylePath;
  if (effectiveStylePath) {
    if (options?.loadStyle) {
      const loaded = options.loadStyle(effectiveStylePath);
      if (typeof loaded !== "string") {
        error("E_STYLE", "style", `スタイル "${effectiveStylePath}" を読み込めません: ${loaded.error}`, "スタイルファイルのパスが存在するか確認する。");
      } else {
        const res = parseStyleText(loaded);
        if (res.error || !res.style) {
          error("E_STYLE", "style", `スタイル "${effectiveStylePath}" の解析に失敗しました: ${res.error ?? "不明なエラー"}`, res.hint);
        } else {
          parsedStyle = res.style;
        }
      }
    }
  }

  let graphLook: LookPreset | undefined;
  if (rootVal.look !== undefined) {
    if (!isLookPreset(rootVal.look)) {
      error("E_TYPE", "look", `look の値 ${JSON.stringify(rootVal.look)} は未対応です。`, `指定可能: ${VALID_LOOK_PRESETS.join(", ")}`);
    } else {
      graphLook = rootVal.look;
    }
  }
  const effectiveLook: LookPreset | undefined = options?.lookOverride ?? graphLook ?? parsedStyle?.look;

  // Phase 12: トップレベル motion（共通モーションプリセット）
  let topMotion: CompiledMotionSpec | undefined;
  if (rootVal.motion !== undefined) {
    topMotion = parseMotionSpec(rootVal.motion, "motion", error);
  }

  // Phase 14: トップレベル directions（4 方向 RPG キャラクター向き宣言）
  let directions: Direction4[] | undefined;
  if (rootVal.directions !== undefined) {
    if (!Array.isArray(rootVal.directions) || rootVal.directions.length === 0) {
      error("E_DIRECTION", "directions", '"directions" は ["down", "right", "up", "left"] のような非空配列で書きます。');
    } else {
      const seen = new Set<Direction4>();
      const list: Direction4[] = [];
      for (let i = 0; i < rootVal.directions.length; i++) {
        const d = rootVal.directions[i];
        if (!isDirection4(d)) {
          error(
            "E_DIRECTION",
            `directions[${i}]`,
            `未知の向き ${JSON.stringify(d)} です。`,
            `指定可能: ${VALID_DIRECTIONS.join(", ")}`,
          );
        } else if (!seen.has(d)) {
          seen.add(d);
          list.push(d);
        }
      }
      if (list.length > 0) directions = list;
    }
  }
  let activeDirection: Direction4 | undefined = options?.direction ?? directions?.[0];
  if (options?.direction !== undefined && !isDirection4(options.direction)) {
    error(
      "E_DIRECTION",
      "--direction",
      `未対応の向き "${String(options.direction)}" です。`,
      `指定可能: ${VALID_DIRECTIONS.join(", ")}`,
    );
    activeDirection = directions?.[0];
  }

  // Phase 15: トップレベル locales（多言語 UI ローカライズ辞書）
  const locales = new Map<string, Map<string, string>>();
  if (rootVal.locales !== undefined) {
    if (!isObj(rootVal.locales)) {
      error("E_LOCALE", "locales", '"locales" は { "ja": { "title": "..." }, "en": { "title": "..." } } のオブジェクトで書きます。');
    } else {
      for (const [lang, rawDict] of Object.entries(rootVal.locales)) {
        const lPath = `locales.${lang}`;
        if (!isObj(rawDict)) {
          error("E_LOCALE", lPath, `ロケール "${lang}" は { "キー": "文字列" } のオブジェクトで書きます。`);
          continue;
        }
        const dict = new Map<string, string>();
        for (const [k, v] of Object.entries(rawDict)) {
          if (typeof v !== "string") {
            error("E_LOCALE", `${lPath}.${k}`, `ロケール値 "${lang}.${k}" は文字列で指定してください。`);
            continue;
          }
          dict.set(k, v);
        }
        locales.set(lang, dict);
      }
    }
  }
  const localeKeys = [...locales.keys()];
  let activeLocale: string | undefined = options?.locale ?? localeKeys[0];
  if (options?.locale !== undefined && !locales.has(options.locale) && !options.localeStrings) {
    const cand = suggest(options.locale, localeKeys);
    error(
      "E_LOCALE",
      "--locale",
      `未定義のロケール "${options.locale}" が指定されました。`,
      cand
        ? `"${cand}" の打ち間違いですか？`
        : localeKeys.length > 0
          ? `利用可能ロケール: ${localeKeys.join(", ")}`
          : 'グラフのトップレベルに "locales": { "ja": {...}, "en": {...} } を定義するか --locale-file を指定する。',
    );
    activeLocale = localeKeys[0];
  }
  const activeLocaleMap = new Map<string, string>();
  if (activeLocale && locales.has(activeLocale)) {
    for (const [k, v] of locales.get(activeLocale)!) {
      activeLocaleMap.set(k, v);
    }
  }
  if (options?.localeStrings) {
    for (const [k, v] of Object.entries(options.localeStrings)) {
      activeLocaleMap.set(k, v);
    }
  }

  // canvas
  let canvas: CompiledCanvas = {
    width: 16,
    height: 16,
    frames: 1,
    fps: 8,
    loop: false,
    tile: false,
    anchor: [8, 15],
    allowSemiAlpha: false,
  };
  if (rootVal.canvas === undefined) {
    error("E_SCHEMA", "canvas", '必須キー "canvas" がありません。', '"canvas": { "size": [16, 16] } を追加する。');
  } else if (!isObj(rootVal.canvas)) {
    error("E_CANVAS", "canvas", '"canvas" はオブジェクトで書きます。', '"canvas": { "size": [16, 16] } のように書く。');
  } else {
    const c = rootVal.canvas;
    for (const k of Object.keys(c)) {
      if (!CANVAS_KEYS.has(k)) {
        const cand = suggest(k, CANVAS_KEYS);
        error("E_UNKNOWN_KEY", `canvas.${k}`, `canvas に未知のキー "${k}" があります。`, cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...CANVAS_KEYS].join(", ")}`);
      }
    }
    let width = 16;
    let height = 16;
    if (c.size === undefined) {
      error("E_CANVAS", "canvas.size", '必須キー "canvas.size" がありません。', '"size": [16, 16] のように [幅, 高さ] を指定する。');
    } else if (
      !Array.isArray(c.size) ||
      c.size.length !== 2 ||
      typeof c.size[0] !== "number" ||
      typeof c.size[1] !== "number" ||
      !Number.isInteger(c.size[0]) ||
      !Number.isInteger(c.size[1]) ||
      c.size[0] < 1 ||
      c.size[0] > 512 ||
      c.size[1] < 1 ||
      c.size[1] > 512
    ) {
      error("E_CANVAS", "canvas.size", '"canvas.size" は 1〜512 の整数 2 個 [幅, 高さ] で書きます。', '例: "size": [16, 16] または [32, 32]');
    } else {
      width = c.size[0];
      height = c.size[1];
    }

    let frames = 1;
    if (c.frames !== undefined) {
      if (typeof c.frames !== "number" || !Number.isInteger(c.frames) || c.frames < 1 || c.frames > 128) {
        error("E_CANVAS", "canvas.frames", '"canvas.frames" は 1〜128 の整数で書きます。', '例: "frames": 6');
      } else {
        frames = c.frames;
      }
    }

    let fps = 8;
    if (c.fps !== undefined) {
      if (typeof c.fps !== "number" || !Number.isFinite(c.fps) || c.fps < 1 || c.fps > 60) {
        error("E_CANVAS", "canvas.fps", '"canvas.fps" は 1〜60 の数値で書きます。', '例: "fps": 8');
      } else {
        fps = c.fps;
      }
    }

    let loop = false;
    if (c.loop !== undefined) {
      if (typeof c.loop !== "boolean") {
        error("E_CANVAS", "canvas.loop", '"canvas.loop" は真偽値（true / false）で書きます。', '"loop": true または false にする。');
      } else {
        loop = c.loop;
      }
    }

    let tile = false;
    if (c.tile !== undefined) {
      if (typeof c.tile !== "boolean") {
        error("E_CANVAS", "canvas.tile", '"canvas.tile" は真偽値（true / false）で書きます。', '"tile": true または false にする。');
      } else {
        tile = c.tile;
      }
    }

    let allowSemiAlpha = false;
    if (c.allowSemiAlpha !== undefined) {
      if (typeof c.allowSemiAlpha !== "boolean") {
        error("E_CANVAS", "canvas.allowSemiAlpha", '"canvas.allowSemiAlpha" は真偽値（true / false）で書きます。');
      } else {
        allowSemiAlpha = c.allowSemiAlpha;
      }
    }

    const allowEdgeSet = new Set<CanvasEdge>();
    if (c.allowEdges !== undefined) {
      if (!Array.isArray(c.allowEdges)) {
        error("E_CANVAS", "canvas.allowEdges", '"canvas.allowEdges" は ["bottom"] のような端名配列で書きます。', `指定可能: ${VALID_CANVAS_EDGES.join(", ")}`);
      } else {
        for (let ei = 0; ei < c.allowEdges.length; ei++) {
          const rawE = c.allowEdges[ei];
          if (typeof rawE !== "string" || !CANVAS_EDGE_SET.has(rawE)) {
            const cand = typeof rawE === "string" ? suggest(rawE, CANVAS_EDGE_SET) : null;
            error(
              "E_CANVAS",
              `canvas.allowEdges[${ei}]`,
              `canvas.allowEdges に未知の端名 ${JSON.stringify(rawE)} があります。`,
              cand ? `"${cand}" の打ち間違いですか？` : `指定可能: ${VALID_CANVAS_EDGES.join(", ")}`,
            );
          } else {
            allowEdgeSet.add(rawE as CanvasEdge);
          }
        }
      }
    }
    if (c.allowBottomEdge !== undefined) {
      if (typeof c.allowBottomEdge !== "boolean") {
        error("E_CANVAS", "canvas.allowBottomEdge", '"canvas.allowBottomEdge" は真偽値（true / false）で書きます。');
      } else if (c.allowBottomEdge) {
        allowEdgeSet.add("bottom");
      } else {
        allowEdgeSet.delete("bottom");
      }
    }
    const allowEdges = allowEdgeSet.size > 0 ? VALID_CANVAS_EDGES.filter((e) => allowEdgeSet.has(e)) : undefined;

    let anchor: Vec2 = [Math.floor(width / 2), height - 1];
    if (c.anchor !== undefined) {
      if (
        !Array.isArray(c.anchor) ||
        c.anchor.length !== 2 ||
        typeof c.anchor[0] !== "number" ||
        typeof c.anchor[1] !== "number" ||
        !Number.isFinite(c.anchor[0]) ||
        !Number.isFinite(c.anchor[1])
      ) {
        error("E_CANVAS", "canvas.anchor", '"canvas.anchor" は [x, y] の数値配列で書きます。', '例: "anchor": [12, 22]');
      } else {
        anchor = [c.anchor[0], c.anchor[1]];
      }
    }

    let frameDurations: number[] | undefined;
    if (c.frameDurations !== undefined) {
      if (!Array.isArray(c.frameDurations) || c.frameDurations.length !== frames) {
        error(
          "E_CANVAS",
          "canvas.frameDurations",
          `"canvas.frameDurations" は frames (${frames}) と同じ長さの正の整数配列（ms）で書きます。`,
          `例: "frameDurations": [${Array.from({ length: Math.min(frames, 4) }, () => 100).join(", ")}${frames > 4 ? ", ..." : ""}]`,
        );
      } else {
        const parsedDurs: number[] = [];
        let ok = true;
        for (let fi = 0; fi < c.frameDurations.length; fi++) {
          const d = c.frameDurations[fi];
          if (typeof d !== "number" || !Number.isInteger(d) || d < 10 || d > 60000) {
            error("E_CANVAS", `canvas.frameDurations[${fi}]`, `frameDurations[${fi}] は 10〜60000 の整数（ms）で書きます。`);
            ok = false;
          } else {
            parsedDurs.push(d);
          }
        }
        if (ok) frameDurations = parsedDurs;
      }
    }

    if (width * frames > 4096 && Math.ceil(Math.sqrt(frames)) * Math.max(width, height) > 4096) {
      error("E_CANVAS", "canvas", `サイズ ${width}×${height}、${frames} フレームはスプライトシート上限（4096px）を超えます。`, "サイズまたはフレーム数を減らす。");
    }

    canvas = {
      width,
      height,
      frames,
      fps,
      ...(frameDurations ? { frameDurations } : {}),
      loop,
      tile,
      anchor,
      allowSemiAlpha,
      ...(allowEdges ? { allowEdges } : {}),
    };
  }

  return {
    description,
    lintIgnore,
    lintIgnoreSet,
    effectiveStylePath,
    parsedStyle,
    effectiveLook,
    topMotion,
    directions,
    activeDirection,
    locales,
    activeLocale,
    activeLocaleMap,
    canvas,
  };
}
