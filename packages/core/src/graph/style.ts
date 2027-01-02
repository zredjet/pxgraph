// プロジェクト共通スタイル定義（pxgraph.style.json、Phase 7）。
// 複数グラフからマスターパレット・共通パラメータ・既定の陰影/輪郭方針・時代別ルックを共有する。

import { parseTypographyStyleObject } from "./compile/dialogue-params";
import { parseRawRedlineCorrections } from "./compile/redline";
import { parseResolveGrammarObject } from "./compile/surface";
import type { CompiledTypographyStyle } from "./dialogue-types";
import { parseJson } from "./json";
import type { RawRedlineCorrectionSpec } from "./redline-types";
import type { CompiledResolveGrammar } from "./surface-types";
import type { JsonObject, JsonValue, LookPreset } from "./types";

export const VALID_LOOK_PRESETS: readonly LookPreset[] = [
  "none",
  "fc",
  "gb",
  "snes",
  "hd2d",
  "pico8",
  "sweetie16",
] as const;

export function isLookPreset(v: unknown): v is LookPreset {
  return typeof v === "string" && (VALID_LOOK_PRESETS as readonly string[]).includes(v);
}

export interface ParsedStyleFile {
  name?: string;
  palette: JsonObject;
  params: JsonObject;
  nodeDefaults: ReadonlyMap<string, JsonObject>;
  look?: LookPreset;
  resolveGrammar?: CompiledResolveGrammar;
  corrections?: readonly RawRedlineCorrectionSpec[];
  redlineMaxRules?: number;
  typography?: CompiledTypographyStyle;
}

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * `pxgraph.style.json` テキストを検証付きでパースする。
 * エラーがあれば日本語メッセージ＋修正方法を返す。
 */
export function parseStyleText(text: string): { style?: ParsedStyleFile; error?: string; hint?: string } {
  const parsed = parseJson(text);
  if (parsed.issues.length > 0 || !isObj(parsed.value)) {
    return {
      error: `スタイル JSON の構文エラーです（${parsed.issues[0]?.message ?? "ルートはオブジェクトである必要があります"}）。`,
      hint: 'pxgraph.style.json は { "version": 1, "palette": { ... } } 形式の JSON で書く。',
    };
  }
  const root = parsed.value;
  if (root.version !== undefined && root.version !== 1) {
    return {
      error: `スタイルファイルの version "${String(root.version)}" は未対応です（1 のみ対応）。`,
      hint: '"version": 1 にする。',
    };
  }
  const name = typeof root.name === "string" ? root.name : undefined;

  let palette: JsonObject = {};
  if (root.palette !== undefined) {
    if (!isObj(root.palette)) {
      return { error: "style.palette はオブジェクトである必要があります。", hint: '"palette": { "ink": "#181425" } の形式で書く。' };
    }
    palette = root.palette;
  }

  let params: JsonObject = {};
  if (root.params !== undefined) {
    if (!isObj(root.params)) {
      return { error: "style.params はオブジェクトである必要があります。", hint: '"params": { "lightDir": { "type": "vec2", "value": [-1, -1] } } の形式で書く。' };
    }
    params = root.params;
  }

  const nodeDefaults = new Map<string, JsonObject>();
  if (root.defaults !== undefined) {
    if (!isObj(root.defaults)) {
      return { error: "style.defaults はオブジェクトである必要があります。", hint: '"defaults": { "shade": { "light": [-1, -1] }, "outline": { "color": "@ink" } } の形式で書く。' };
    }
    for (const [k, v] of Object.entries(root.defaults)) {
      if (!isObj(v)) {
        return { error: `style.defaults.${k} はオブジェクトである必要があります。`, hint: `各ノード種別の既定パラメータをオブジェクトで書く。` };
      }
      // 短縮キー ("shade" / "outline") もフルノード名 ("pixel.shade" / "pixel.outline") も受け付ける
      const nodeType = k.includes(".") ? k : `pixel.${k}`;
      nodeDefaults.set(nodeType, v);
    }
  }

  let look: LookPreset | undefined;
  if (root.look !== undefined) {
    if (!isLookPreset(root.look)) {
      return {
        error: `style.look の値 "${String(root.look)}" は未対応です。`,
        hint: `指定可能: ${VALID_LOOK_PRESETS.join(", ")}`,
      };
    }
    look = root.look;
  }

  let resolveGrammar: CompiledResolveGrammar | undefined;
  if (root.resolveGrammar !== undefined) {
    let grammarErr: string | undefined;
    let grammarHint: string | undefined;
    resolveGrammar = parseResolveGrammarObject(root.resolveGrammar, "resolveGrammar", (_code, _path, msg, hint) => {
      if (!grammarErr) {
        grammarErr = msg;
        grammarHint = hint;
      }
    });
    if (grammarErr) {
      return { error: grammarErr, ...(grammarHint ? { hint: grammarHint } : {}) };
    }
  }

  let redlineMaxRules: number | undefined;
  if (root.redlineMaxRules !== undefined) {
    if (
      typeof root.redlineMaxRules !== "number" ||
      !Number.isInteger(root.redlineMaxRules) ||
      root.redlineMaxRules < 1 ||
      root.redlineMaxRules > 200
    ) {
      return {
        error: "style.redlineMaxRules は 1..200 の整数で書きます。",
        hint: '"redlineMaxRules": 40 のように指定する。',
      };
    }
    redlineMaxRules = root.redlineMaxRules;
  }

  let corrections: RawRedlineCorrectionSpec[] | undefined;
  if (root.corrections !== undefined) {
    let corrErr: string | undefined;
    let corrHint: string | undefined;
    corrections = parseRawRedlineCorrections(root.corrections, "corrections", "style", (_code, _path, msg, hint) => {
      if (!corrErr) {
        corrErr = msg;
        corrHint = hint;
      }
    });
    if (corrErr) {
      return { error: corrErr, ...(corrHint ? { hint: corrHint } : {}) };
    }
  }

  let typography: CompiledTypographyStyle | undefined;
  if (root.typography !== undefined) {
    let typoErr: string | undefined;
    let typoHint: string | undefined;
    typography = parseTypographyStyleObject(root.typography, "typography", (_code, _path, msg, hint) => {
      if (!typoErr) {
        typoErr = msg;
        typoHint = hint;
      }
    });
    if (typoErr) {
      return { error: typoErr, ...(typoHint ? { hint: typoHint } : {}) };
    }
  }

  return {
    style: {
      ...(name ? { name } : {}),
      palette,
      params,
      nodeDefaults,
      ...(look ? { look } : {}),
      ...(resolveGrammar ? { resolveGrammar } : {}),
      ...(corrections && corrections.length > 0 ? { corrections } : {}),
      ...(redlineMaxRules !== undefined ? { redlineMaxRules } : {}),
      ...(typography ? { typography } : {}),
    },
  };
}
