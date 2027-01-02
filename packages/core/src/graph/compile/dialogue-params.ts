// E5: 世界内タイポグラフィ＆台詞・文字芝居（draw.dialogue beats / style.typography）のコンパイラ。
// complex-params.ts (568 行) のサイズ上限を守りつつ独立検証・多言語ビート整合性チェックを提供する。

import { parseHexColor } from "../color";
import {
  DIALOGUE_SURFACE_STYLES,
  DIALOGUE_VOICES,
  type CompiledDialogueBeat,
  type CompiledTypographyStyle,
  type DialogueSurfaceStyle,
  type DialogueVoice,
} from "../dialogue-types";
import type { JsonObject, JsonValue, Rgba } from "../types";
import { checkKeys, isObj, type CompileIssueFn } from "./constants";

const BEAT_KEYS = new Set([
  "id",
  "startFrame",
  "durationFrames",
  "voice",
  "force",
  "tremble",
  "pauseFrames",
  "eyeEmotion",
  "actorPart",
]);
const TYPO_KEYS = new Set([
  "defaultFont",
  "bubbleSurfaceStyle",
  "bubbleColor",
  "bubbleOutline",
  "misreadGuard",
  "maxDeformPerScreen",
]);
const VOICE_SET = new Set<string>(DIALOGUE_VOICES);
const SURFACE_STYLE_SET = new Set<string>(DIALOGUE_SURFACE_STYLES);
const FONT_SET = new Set<string>(["3x5", "5x7", "8x8", "jp7"]);
const BEAT_ID_RE = /^[a-zA-Z0-9_-]+$/;

/** `draw.dialogue` の `beats` パラメータを検証・コンパイルする。 */
export function compileDialogueBeatsParam(
  raw: JsonValue | undefined,
  path: string,
  error: CompileIssueFn,
): readonly CompiledDialogueBeat[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    error("E_TYPE", path, "beats は配列で書きます。", '例: [{ "id": "hesitation", "startFrame": 0, "durationFrames": 4 }]');
    return [];
  }
  const out: CompiledDialogueBeat[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const bp = `${path}[${i}]`;
    if (!isObj(item)) {
      error("E_TYPE", bp, "beats 要素はオブジェクトで書きます。");
      continue;
    }
    checkKeys(item as JsonObject, BEAT_KEYS, bp, error);
    if (typeof item.id !== "string" || !BEAT_ID_RE.test(item.id)) {
      error("E_SCHEMA", `${bp}.id`, `beat.id "${String(item.id)}" は英数字・_・- のみで書きます。`);
      continue;
    }
    if (seen.has(item.id)) {
      error("E_SCHEMA", `${bp}.id`, `beat.id "${item.id}" が重複しています。`);
      continue;
    }
    seen.add(item.id);
    if (typeof item.startFrame !== "number" || !Number.isInteger(item.startFrame) || item.startFrame < 0) {
      error("E_TYPE", `${bp}.startFrame`, "startFrame は 0 以上の整数で書きます。");
      continue;
    }
    let durationFrames = 4;
    if (item.durationFrames !== undefined) {
      if (typeof item.durationFrames !== "number" || !Number.isInteger(item.durationFrames) || item.durationFrames < 1) {
        error("E_TYPE", `${bp}.durationFrames`, "durationFrames は 1 以上の整数で書きます。");
      } else durationFrames = item.durationFrames;
    }
    let voice: DialogueVoice | undefined;
    if (item.voice !== undefined) {
      if (typeof item.voice !== "string" || !VOICE_SET.has(item.voice)) {
        error("E_TYPE", `${bp}.voice`, `voice は ${DIALOGUE_VOICES.join(" / ")} のいずれかです。`);
      } else voice = item.voice as DialogueVoice;
    }
    let force: number | undefined;
    if (item.force !== undefined) {
      if (typeof item.force !== "number" || !Number.isFinite(item.force) || item.force < 0 || item.force > 1) {
        error("E_TYPE", `${bp}.force`, "force は 0..1 の数値で書きます。");
      } else force = item.force;
    }
    let tremble: number | undefined;
    if (item.tremble !== undefined) {
      if (typeof item.tremble !== "number" || !Number.isFinite(item.tremble) || item.tremble < 0 || item.tremble > 1) {
        error("E_TYPE", `${bp}.tremble`, "tremble は 0..1 の数値で書きます。");
      } else tremble = item.tremble;
    }
    let pauseFrames = 0;
    if (item.pauseFrames !== undefined) {
      if (typeof item.pauseFrames !== "number" || !Number.isInteger(item.pauseFrames) || item.pauseFrames < 0) {
        error("E_TYPE", `${bp}.pauseFrames`, "pauseFrames は 0 以上の整数で書きます。");
      } else pauseFrames = item.pauseFrames;
    }
    let eyeEmotion: string | undefined;
    if (item.eyeEmotion !== undefined) {
      if (typeof item.eyeEmotion !== "string" || !item.eyeEmotion.trim()) {
        error("E_TYPE", `${bp}.eyeEmotion`, "eyeEmotion は空でない文字列で書きます。");
      } else eyeEmotion = item.eyeEmotion;
    }
    let actorPart: string | undefined;
    if (item.actorPart !== undefined) {
      if (typeof item.actorPart !== "string" || !item.actorPart.trim()) {
        error("E_TYPE", `${bp}.actorPart`, "actorPart は空でない文字列で書きます。");
      } else actorPart = item.actorPart;
    }

    out.push({
      id: item.id,
      startFrame: item.startFrame,
      durationFrames,
      ...(voice ? { voice } : {}),
      ...(force !== undefined ? { force } : {}),
      ...(tremble !== undefined ? { tremble } : {}),
      pauseFrames,
      ...(eyeEmotion ? { eyeEmotion } : {}),
      ...(actorPart ? { actorPart } : {}),
    });
  }
  return out;
}

/** テキスト内の `[beatId]` タグ ID 集合を抽出する（`\[` エスケープを除外）。 */
export function extractBeatTagIds(text: string): Set<string> {
  const out = new Set<string>();
  let idx = 0;
  while (idx < text.length) {
    const ch = text[idx]!;
    if (ch === "\\" && idx + 1 < text.length && (text[idx + 1] === "[" || text[idx + 1] === "]")) {
      idx += 2;
      continue;
    }
    if (ch === "[") {
      const close = text.indexOf("]", idx + 1);
      if (close > idx + 1) {
        const token = text.slice(idx + 1, close);
        if (token !== "/" && BEAT_ID_RE.test(token)) out.add(token);
        idx = close + 1;
        continue;
      }
    }
    idx++;
  }
  return out;
}

/** `draw.dialogue` の text 内ビートタグの閉じ忘れ・余剰閉じタグを検証する。 */
export function validateDialogueBeatTags(text: string, path: string, error: CompileIssueFn): void {
  const stack: string[] = [];
  let idx = 0;
  while (idx < text.length) {
    const ch = text[idx]!;
    if (ch === "\\" && idx + 1 < text.length && (text[idx + 1] === "[" || text[idx + 1] === "]")) {
      idx += 2;
      continue;
    }
    if (ch === "[") {
      const close = text.indexOf("]", idx + 1);
      if (close > idx + 1) {
        const token = text.slice(idx + 1, close);
        if (token === "/") {
          if (stack.length === 0) {
            error("E_SCHEMA", path, "対応する開始タグのない余剰の [/] タグがあります。", "括弧を文字として書く場合は \\[ / \\] でエスケープしてください。");
            return;
          }
          stack.pop();
          idx = close + 1;
          continue;
        }
        if (BEAT_ID_RE.test(token)) {
          stack.push(token);
          idx = close + 1;
          continue;
        }
      }
    }
    idx++;
  }
  if (stack.length > 0) {
    error("E_SCHEMA", path, `ビートタグ [${stack[stack.length - 1]}] が [/] で閉じられていません。`, "対応する [/] で閉じるか、文字としての括弧は \\[ でエスケープしてください。");
  }
}

/** 多言語 `locales` 間で `draw.dialogue` が参照する `@i18n.<key>` の意味ビートタグ整合性を検査する。 */
export function validateLocaleBeatParity(
  locales: ReadonlyMap<string, ReadonlyMap<string, string>>,
  warn: CompileIssueFn,
  dialogueLocaleKeys?: ReadonlySet<string>,
): void {
  if (locales.size < 2) return;
  const keys = new Set<string>();
  for (const dict of locales.values()) {
    for (const k of dict.keys()) {
      if (!dialogueLocaleKeys || dialogueLocaleKeys.has(k)) keys.add(k);
    }
  }
  for (const key of keys) {
    let refLang: string | undefined;
    let refTags: Set<string> | undefined;
    for (const [lang, dict] of locales) {
      const val = dict.get(key);
      if (val === undefined) continue;
      const tags = extractBeatTagIds(val);
      if (refTags === undefined) {
        refLang = lang;
        refTags = tags;
        continue;
      }
      if (refTags.size === 0 && tags.size === 0) continue;
      const missing = [...refTags].filter((t) => !tags.has(t));
      const extra = [...tags].filter((t) => !refTags!.has(t));
      if (missing.length > 0 || extra.length > 0) {
        warn(
          "W_LOCALE_BEAT_MISMATCH",
          `locales.${lang}.${key}`,
          `ロケール "${lang}" のビートタグが基準 "${refLang}" と一致しません（欠落: ${missing.join(",") || "なし"} / 余剰: ${extra.join(",") || "なし"}）。`,
          "全ロケールで同じ [beatId]...[/] 意味タグを使用してください。",
        );
      }
    }
  }
}

/** `pxgraph.style.json` の `typography` ブロックを厳格パースする。 */
export function parseTypographyStyleObject(
  raw: JsonValue | undefined,
  path: string,
  error: CompileIssueFn,
): CompiledTypographyStyle | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw)) {
    error("E_TYPE", path, "style.typography はオブジェクトで書きます。");
    return undefined;
  }
  checkKeys(raw as JsonObject, TYPO_KEYS, path, error);
  let defaultFont: CompiledTypographyStyle["defaultFont"];
  if (raw.defaultFont !== undefined) {
    if (typeof raw.defaultFont !== "string" || !FONT_SET.has(raw.defaultFont)) {
      error("E_TYPE", `${path}.defaultFont`, "defaultFont は 3x5 / 5x7 / 8x8 / jp7 のいずれかです。");
    } else defaultFont = raw.defaultFont as CompiledTypographyStyle["defaultFont"];
  }
  let bubbleSurfaceStyle: DialogueSurfaceStyle | undefined;
  if (raw.bubbleSurfaceStyle !== undefined) {
    if (typeof raw.bubbleSurfaceStyle !== "string" || !SURFACE_STYLE_SET.has(raw.bubbleSurfaceStyle)) {
      error("E_TYPE", `${path}.bubbleSurfaceStyle`, `bubbleSurfaceStyle は ${DIALOGUE_SURFACE_STYLES.join(" / ")} のいずれかです。`);
    } else bubbleSurfaceStyle = raw.bubbleSurfaceStyle as DialogueSurfaceStyle;
  }
  let bubbleColor: Rgba | undefined;
  if (raw.bubbleColor !== undefined) {
    const c = typeof raw.bubbleColor === "string" ? parseHexColor(raw.bubbleColor) : null;
    if (!c) error("E_TYPE", `${path}.bubbleColor`, "bubbleColor は #rrggbb 形式で書きます。");
    else bubbleColor = c;
  }
  let bubbleOutline: Rgba | undefined;
  if (raw.bubbleOutline !== undefined) {
    const c = typeof raw.bubbleOutline === "string" ? parseHexColor(raw.bubbleOutline) : null;
    if (!c) error("E_TYPE", `${path}.bubbleOutline`, "bubbleOutline は #rrggbb 形式で書きます。");
    else bubbleOutline = c;
  }
  let misreadGuard: boolean | undefined;
  if (raw.misreadGuard !== undefined) {
    if (typeof raw.misreadGuard !== "boolean") error("E_TYPE", `${path}.misreadGuard`, "misreadGuard は真偽値で書きます。");
    else misreadGuard = raw.misreadGuard;
  }
  let maxDeformPerScreen: number | undefined;
  if (raw.maxDeformPerScreen !== undefined) {
    if (typeof raw.maxDeformPerScreen !== "number" || !Number.isInteger(raw.maxDeformPerScreen) || raw.maxDeformPerScreen < 0) {
      error("E_TYPE", `${path}.maxDeformPerScreen`, "maxDeformPerScreen は 0 以上の整数で書きます。");
    } else maxDeformPerScreen = raw.maxDeformPerScreen;
  }
  return {
    ...(defaultFont ? { defaultFont } : {}),
    ...(bubbleSurfaceStyle ? { bubbleSurfaceStyle } : {}),
    ...(bubbleColor ? { bubbleColor } : {}),
    ...(bubbleOutline ? { bubbleOutline } : {}),
    ...(misreadGuard !== undefined ? { misreadGuard } : {}),
    ...(maxDeformPerScreen !== undefined ? { maxDeformPerScreen } : {}),
  };
}
