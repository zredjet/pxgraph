// E5 (Node #110): 世界内タイポグラフィ＆台詞・文字芝居ノード `draw.dialogue`。
// 既存の draw.text / jpFont.ts を 0 バイト不変に保ちつつ、意味ビート・声パラメータ字形変形・
// 1x 誤読ガード・表面チャンネル出力（pixel.weather / vfx.fractureEngrave / LUT 照明直結）を提供する。

import {
  DIALOGUE_MODES,
  DIALOGUE_SURFACE_STYLES,
  DIALOGUE_VOICES,
  type DialogueMode,
  type DialogueSurfaceStyle,
  type DialogueVoice,
} from "../../graph/dialogue-types";
import type { Rgba } from "../../graph/types";
import {
  DIALOGUE_EXTRA_GLYPHS,
  renderDialogueBuffer,
  type GlyphLookupFn,
} from "../../render/dialogueActing";
import { defineNode, p } from "../define";
import { expandTextShortcodes, listJpAndIconChars, lookupJpOrIconGlyph } from "./jpFont";
import { BUILTIN_FONT_NAMES, getFontGlyph, listFontChars, type TextFont } from "./text";

const cachedLookups = new Map<TextFont, GlyphLookupFn>();
const cachedAllChars = new Map<TextFont, readonly string[]>();

function makeDialogueGlyphLookup(font: TextFont): GlyphLookupFn {
  const hit = cachedLookups.get(font);
  if (hit) return hit;
  const supported = new Set(listFontChars(font));
  const supportsJp = font === "jp7" || font === "5x7";
  const fn: GlyphLookupFn = (ch: string) => {
    const extra = DIALOGUE_EXTRA_GLYPHS[ch];
    if (extra) return { glyph: extra, missing: false };
    const isKnown =
      ch === " " ||
      ch === "　" ||
      ch === "\n" ||
      ch === "?" ||
      supported.has(ch) ||
      supported.has(ch.toUpperCase()) ||
      (supportsJp && Boolean(lookupJpOrIconGlyph(ch)));
    return { glyph: getFontGlyph(font, ch), missing: !isKnown };
  };
  cachedLookups.set(font, fn);
  return fn;
}

function getDialogueFontChars(font: TextFont): readonly string[] {
  const hit = cachedAllChars.get(font);
  if (hit) return hit;
  const set = new Set<string>(listFontChars(font));
  if (font === "5x7") {
    for (const c of listJpAndIconChars()) set.add(c);
  }
  for (const c of Object.keys(DIALOGUE_EXTRA_GLYPHS)) set.add(c);
  const arr = [...set];
  cachedAllChars.set(font, arr);
  return arr;
}

export default defineNode({
  type: "draw.dialogue",
  summary:
    "声の演技（怒声・震え・瀕死・機械・神託）と翻訳耐性ビートタグ [beat]...[/]・1x ピクセル距離誤読ガード・遅延表面チャンネル出力を備えた世界内タイポグラフィ＆フキダシ／擬音／ダメージ数字ノード。",
  inputs: {},
  params: {
    text: p.string({
      default: "[hesitation]……[/][command]かえれ。[/]",
      doc: '描画テキスト（@i18n.* / {{i18n.*}} / {heart} アイコン / [beatId]...[/] 意味ビートタグ対応）',
    }),
    x: p.number({ default: 32, doc: "基準 X 座標（px）" }),
    y: p.number({ default: 12, doc: "基準 Y 座標（px）" }),
    font: p.enum({
      default: "jp7",
      options: BUILTIN_FONT_NAMES,
      doc: "内蔵ビットマップフォント（3x5 / 5x7 / 8x8 / jp7）。jp7 はかな・英数・記号・RPG アイコン対応。",
    }),
    mode: p.enum({
      default: "bubble",
      options: DIALOGUE_MODES,
      doc: "bubble=フキダシ付き台詞 / inscribed=石碑・看板刻印 / onomatopoeia=擬音 / damage=ダメージ数字",
    }),
    voice: p.enum({
      default: "neutral",
      options: DIALOGUE_VOICES,
      doc: "声の演技スタイル（neutral / shout / tremble / whisper / dying / mechanical / oracle）",
    }),
    force: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "字形変形の強さ（0..1）" }),
    tremble: p.number({ default: 0, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "整数 1px 震え強さ（0..1）" }),
    breath: p.number({ default: 0.25, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "間・余白の取り方（0..1）" }),
    reveal: p.number({ default: 1, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "タイプライター出現進行度（0..1）" }),
    scale: p.int({ default: 1, min: 1, max: 4, hardMin: 1, hardMax: 6, doc: "整数拡大倍率" }),
    align: p.enum({ default: "center", options: ["left", "center", "right"], doc: "行揃え" }),
    letterSpacing: p.int({ default: 1, min: 0, max: 4, hardMin: 0, hardMax: 8, doc: "文字間（px）" }),
    lineHeight: p.int({ default: 2, min: 0, max: 8, hardMin: 0, hardMax: 16, doc: "行間（px）" }),
    surfaceStyle: p.enum({
      default: "matte",
      options: DIALOGUE_SURFACE_STYLES,
      doc: "遅延表面チャンネルの材質表現（matte / stone / metal / cloth / gem / velvet）。stone は matte 材質＋彫刻高さへ安全マッピング。",
    }),
    color: p.color({ default: "#f4f4f4", doc: "文字色（ramp 未指定時）" }),
    ramp: p.ramp({ doc: "省略可。文字へ適用するパレットランプ（rampId も書き込むため pixel.weather / pixel.shade と直結）" }),
    bubbleColor: p.color({ default: "#181425", doc: "bubble / inscribed 時の背景色" }),
    outlineColor: p.color({ default: "#feae34", optional: true, doc: "フキダシ枠線または擬音縁取り色" }),
    emissive: p.number({ default: 0, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "文字の HD-2D 自発光強度（0..1）" }),
    speakerPos: p.vec2({ default: [-1, -1], doc: "フキダシ尻尾を向ける話者座標 [x, y]（負値で尻尾なし）" }),
    avoidPos: p.vec2({ default: [-1, -1], doc: "顔・武器など回避したい矩形の左上 [x, y]（負値で無効）" }),
    avoidSize: p.vec2({ default: [0, 0], doc: "回避矩形のサイズ [w, h]（0 で無効）" }),
    accessibilityPlain: p.bool({ default: false, doc: "true にすると全字形変形・震えを解除し可読最優先の通常字形で描画する" }),
    misreadGuard: p.bool({ default: true, doc: "true で 1x ビットマップ距離による誤読ガード（ソ/ン・ば/ぱ・0/O 等）を有効化" }),
    beats: p.dialogueBeats({ doc: '意味ビート配列（例: [{ "id": "hesitation", "startFrame": 0, "durationFrames": 3, "voice": "tremble" }]）' }),
  },
  example: {
    text: "[hesitation]……[/][command]かえれ。[/]",
    x: 32,
    y: 12,
    font: "jp7",
    mode: "bubble",
    voice: "shout",
    force: 0.7,
    beats: [
      { id: "hesitation", startFrame: 0, durationFrames: 3, voice: "tremble", tremble: 0.6 },
      { id: "command", startFrame: 3, durationFrames: 3, voice: "shout", force: 0.8 },
    ],
  },
  execute(ctx) {
    const rawText = expandTextShortcodes(ctx.string("text"));
    const styleTypo = ctx.styleTypography;
    const font = (ctx.hasParam("font") ? ctx.enumVal("font") : (styleTypo?.defaultFont ?? ctx.enumVal("font"))) as TextFont;
    const mode = ctx.enumVal("mode") as DialogueMode;
    const voice = ctx.enumVal("voice") as DialogueVoice;
    const surfaceStyle = (
      ctx.hasParam("surfaceStyle")
        ? ctx.enumVal("surfaceStyle")
        : (styleTypo?.bubbleSurfaceStyle ?? ctx.enumVal("surfaceStyle"))
    ) as DialogueSurfaceStyle;
    const rampVal = ctx.ramp("ramp");
    const col = (ctx.color("color") ?? ([244, 244, 244, 255] as const)) as Rgba;
    const bubbleCol = (
      ctx.hasParam("bubbleColor")
        ? (ctx.color("bubbleColor") ?? ([24, 20, 37, 255] as const))
        : (styleTypo?.bubbleColor ?? ctx.color("bubbleColor") ?? ([24, 20, 37, 255] as const))
    ) as Rgba;
    const outlineCol = (
      ctx.hasParam("outlineColor")
        ? ctx.color("outlineColor")
        : (styleTypo?.bubbleOutline ?? ctx.color("outlineColor"))
    ) as Rgba | null;
    const sp = ctx.vec2("speakerPos");
    const ap = ctx.vec2("avoidPos");
    const asz = ctx.vec2("avoidSize");
    const misreadGuard = ctx.hasParam("misreadGuard")
      ? ctx.bool("misreadGuard")
      : (styleTypo?.misreadGuard ?? ctx.bool("misreadGuard"));

    const partIdBubble = ctx.partIdTable?.get("dialogue_bubble") ?? 1;
    const partIdText = ctx.partIdTable?.get("dialogue_text") ?? 2;

    const { buffer, audit } = renderDialogueBuffer({
      nodeId: ctx.nodeId,
      width: ctx.canvas.width,
      height: ctx.canvas.height,
      frameIndex: ctx.evalCtx.frame,
      totalFrames: ctx.canvas.frames,
      rawText,
      font,
      mode,
      voice,
      force: ctx.number("force"),
      tremble: ctx.number("tremble"),
      breath: ctx.number("breath"),
      reveal: ctx.number("reveal"),
      scale: ctx.int("scale"),
      x: ctx.number("x"),
      y: ctx.number("y"),
      align: ctx.enumVal("align") as "left" | "center" | "right",
      letterSpacing: ctx.int("letterSpacing"),
      lineHeight: ctx.int("lineHeight"),
      surfaceStyle,
      color: col,
      rampId: rampVal.rampId,
      rampColors: rampVal.ramp ? rampVal.ramp.colors : null,
      bubbleColor: bubbleCol,
      outlineColor: outlineCol,
      emissive: ctx.number("emissive"),
      speakerPos: sp[0] >= 0 && sp[1] >= 0 ? sp : null,
      avoidPos: ap[0] >= 0 && ap[1] >= 0 ? ap : null,
      avoidSize: asz[0] > 0 && asz[1] > 0 ? asz : null,
      accessibilityPlain: ctx.bool("accessibilityPlain"),
      misreadGuard,
      ...(styleTypo?.maxDeformPerScreen !== undefined ? { maxDeformPerScreen: styleTypo.maxDeformPerScreen } : {}),
      beats: ctx.dialogueBeats("beats"),
      partIdBubble,
      partIdText,
      recordSurface: ctx.recordSurface,
      allFontChars: getDialogueFontChars(font),
      lookupGlyph: makeDialogueGlyphLookup(font),
    });

    if (ctx.evalCtx.frame === 0) {
      if (ctx.onAudit) ctx.onAudit("dialogue", audit);
      if (ctx.onWarning && audit.missingGlyphs.length > 0) {
        ctx.onWarning({
          severity: "warning",
          code: "W_DIALOGUE_MISSING_GLYPH",
          path: `nodes.${ctx.nodeId}.text`,
          message: `フォント "${font}" に未収録の文字が含まれています: ${audit.missingGlyphs.join(" ")}`,
          hint: "jp7 フォントを使うか、ひらがな・カタカナ・収録記号へ書き換えてください。",
        });
      }
    }
    return buffer;
  },
});
