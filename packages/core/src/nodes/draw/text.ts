import type { Rgba } from "../../graph/types";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";
import { expandTextShortcodes, listJpAndIconChars, lookupJpOrIconGlyph } from "./jpFont";

// 内蔵 3x5 極小ビットマップフォント（ダメージ数字・バッジ・極小ラベル向け）
const FONT_3X5: Readonly<Record<string, readonly string[]>> = {
  " ": ["...", "...", "...", "...", "..."],
  "0": ["###", "#.#", "#.#", "#.#", "###"],
  "1": [".#.", "##.", ".#.", ".#.", "###"],
  "2": ["###", "..#", "###", "#..", "###"],
  "3": ["###", "..#", "###", "..#", "###"],
  "4": ["#.#", "#.#", "###", "..#", "..#"],
  "5": ["###", "#..", "###", "..#", "###"],
  "6": ["###", "#..", "###", "#.#", "###"],
  "7": ["###", "..#", "..#", ".#.", ".#."],
  "8": ["###", "#.#", "###", "#.#", "###"],
  "9": ["###", "#.#", "###", "..#", "###"],
  A: [".#.", "#.#", "###", "#.#", "#.#"],
  B: ["##.", "#.#", "##.", "#.#", "##."],
  C: [".##", "#..", "#..", "#..", ".##"],
  D: ["##.", "#.#", "#.#", "#.#", "##."],
  E: ["###", "#..", "##.", "#..", "###"],
  F: ["###", "#..", "##.", "#..", "#.."],
  G: [".##", "#..", "#.#", "#.#", ".##"],
  H: ["#.#", "#.#", "###", "#.#", "#.#"],
  I: ["###", ".#.", ".#.", ".#.", "###"],
  J: ["..#", "..#", "..#", "#.#", ".#."],
  K: ["#.#", "#.#", "##.", "#.#", "#.#"],
  L: ["#..", "#..", "#..", "#..", "###"],
  M: ["#.#", "###", "###", "#.#", "#.#"],
  N: ["###", "#.#", "#.#", "#.#", "#.#"],
  O: [".#.", "#.#", "#.#", "#.#", ".#."],
  P: ["##.", "#.#", "##.", "#..", "#.."],
  Q: [".#.", "#.#", "#.#", ".##", "..#"],
  R: ["##.", "#.#", "##.", "#.#", "#.#"],
  S: [".##", "#..", ".#.", "..#", "##."],
  T: ["###", ".#.", ".#.", ".#.", ".#."],
  U: ["#.#", "#.#", "#.#", "#.#", "###"],
  V: ["#.#", "#.#", "#.#", "#.#", ".#."],
  W: ["#.#", "#.#", "###", "###", "#.#"],
  X: ["#.#", "#.#", ".#.", "#.#", "#.#"],
  Y: ["#.#", "#.#", ".#.", ".#.", ".#."],
  Z: ["###", "..#", ".#.", "#..", "###"],
  "!": [".#.", ".#.", ".#.", "...", ".#."],
  "?": ["##.", "..#", ".#.", "...", ".#."],
  "+": ["...", ".#.", "###", ".#.", "..."],
  "-": ["...", "...", "###", "...", "..."],
  ".": ["...", "...", "...", "...", ".#."],
  ",": ["...", "...", "...", ".#.", "#.."],
  ":": ["...", ".#.", "...", ".#.", "..."],
  "/": ["..#", "..#", ".#.", "#..", "#.."],
  "%": ["#.#", "..#", ".#.", "#..", "#.#"],
  "#": ["#.#", "###", "#.#", "###", "#.#"],
  "(": ["..#", ".#.", ".#.", ".#.", "..#"],
  ")": ["#..", ".#.", ".#.", ".#.", "#.."],
  "'": [".#.", ".#.", "...", "...", "..."],
  ">": ["#..", ".#.", "..#", ".#.", "#.."],
  "<": ["..#", ".#.", "#..", ".#.", "..#"],
};

// 内蔵 5x7 標準 RPG ビットマップフォント（大文字・小文字・数字・記号）
const FONT_5X7: Readonly<Record<string, readonly string[]>> = {
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
  "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "..##.", ".#...", "#....", "#####"],
  "3": [".###.", "#...#", "....#", "..##.", "....#", "#...#", ".###."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": [".###.", "#....", "####.", "#...#", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  G: [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".###."],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  J: ["..###", "...#.", "...#.", "...#.", "#..#.", "#..#.", ".##.."],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".###.", "#...#", "#....", ".###.", "....#", "#...#", ".###."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  V: ["#...#", "#...#", "#...#", "#...#", ".#.#.", ".#.#.", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
  X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  a: [".....", ".....", ".###.", "....#", ".####", "#...#", ".####"],
  b: ["#....", "#....", "####.", "#...#", "#...#", "#...#", "####."],
  c: [".....", ".....", ".###.", "#...#", "#....", "#...#", ".###."],
  d: ["....#", "....#", ".####", "#...#", "#...#", "#...#", ".####"],
  e: [".....", ".....", ".###.", "#...#", "#####", "#....", ".###."],
  f: ["..##.", ".#...", "####.", ".#...", ".#...", ".#...", ".#..."],
  g: [".....", ".####", "#...#", "#...#", ".####", "....#", ".###."],
  h: ["#....", "#....", "####.", "#...#", "#...#", "#...#", "#...#"],
  i: ["..#..", ".....", ".##..", "..#..", "..#..", "..#..", ".###."],
  j: ["...#.", ".....", "..##.", "...#.", "...#.", "#..#.", ".##.."],
  k: ["#....", "#....", "#..#.", "#.#..", "##...", "#.#..", "#..#."],
  l: [".##..", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  m: [".....", ".....", "##.#.", "#.#.#", "#.#.#", "#...#", "#...#"],
  n: [".....", ".....", "####.", "#...#", "#...#", "#...#", "#...#"],
  o: [".....", ".....", ".###.", "#...#", "#...#", "#...#", ".###."],
  p: [".....", "####.", "#...#", "#...#", "####.", "#....", "#...."],
  q: [".....", ".####", "#...#", "#...#", ".####", "....#", "....#"],
  r: [".....", ".....", "#.##.", "##..#", "#....", "#....", "#...."],
  s: [".....", ".....", ".####", "#....", ".###.", "....#", "####."],
  t: [".#...", ".#...", "####.", ".#...", ".#...", ".#..#", "..##."],
  u: [".....", ".....", "#...#", "#...#", "#...#", "#..##", ".##.#"],
  v: [".....", ".....", "#...#", "#...#", ".#.#.", ".#.#.", "..#.."],
  w: [".....", ".....", "#...#", "#...#", "#.#.#", "#.#.#", ".#.#."],
  x: [".....", ".....", "#...#", ".#.#.", "..#..", ".#.#.", "#...#"],
  y: [".....", "#...#", "#...#", "#...#", ".####", "....#", ".###."],
  z: [".....", ".....", "#####", "...#.", "..#..", ".#...", "#####"],
  "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
  "?": [".###.", "#...#", "....#", "..##.", "..#..", ".....", "..#.."],
  "+": [".....", "..#..", "..#..", "#####", "..#..", "..#..", "....."],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  ".": [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
  ",": [".....", ".....", ".....", ".....", "..#..", "..#..", ".#..."],
  ":": [".....", "..#..", ".....", ".....", "..#..", ".....", "....."],
  "/": ["....#", "...#.", "...#.", "..#..", ".#...", ".#...", "#...."],
  "%": ["##..#", "##.#.", "..#..", ".#...", "#..##", "...##", "....."],
  "#": [".#.#.", ".#.#.", "#####", ".#.#.", "#####", ".#.#.", ".#.#."],
  "(": ["...#.", "..#..", ".#...", ".#...", ".#...", "..#..", "...#."],
  ")": [".#...", "..#..", "...#.", "...#.", "...#.", "..#..", ".#..."],
  "'": ["..#..", "..#..", ".....", ".....", ".....", ".....", "....."],
  "&": [".##..", "#..#.", ".##..", ".#.#.", "#...#", "#..#.", ".##.#"],
  "=": [".....", ".....", "#####", ".....", "#####", ".....", "....."],
  "*": [".....", "#.#.#", ".###.", "#####", ".###.", "#.#.#", "....."],
  ">": [".....", ".#...", "..#..", "...#.", "..#..", ".#...", "....."],
  "<": [".....", "...#.", "..#..", ".#...", "..#..", "...#.", "....."],
};

export type TextFont = "3x5" | "5x7" | "8x8" | "jp7";

export const BUILTIN_FONT_NAMES: readonly TextFont[] = ["3x5", "5x7", "8x8", "jp7"] as const;

export function isBuiltinFont(v: string): v is TextFont {
  return (BUILTIN_FONT_NAMES as readonly string[]).includes(v);
}

/** 指定内蔵フォントの収録文字一覧を決定的な順序で返す。 */
export function listFontChars(font: TextFont): string[] {
  if (font === "3x5") return Object.keys(FONT_3X5);
  if (font === "5x7") return Object.keys(FONT_5X7);
  if (font === "8x8") {
    // 8x8 は 5x7 大文字・数字・記号（重複除去）
    const out: string[] = [];
    const seen = new Set<string>();
    for (const ch of Object.keys(FONT_5X7)) {
      const up = ch.toUpperCase();
      if (!seen.has(up)) {
        seen.add(up);
        out.push(up);
      }
    }
    return out;
  }
  // jp7: 英数字記号 + 全角空白 + 日本語かな・濁音・半濁音・小書き・RPGアイコン
  const out: string[] = [...Object.keys(FONT_5X7), "　"];
  const seen = new Set<string>(out);
  for (const ch of listJpAndIconChars()) {
    if (!seen.has(ch)) {
      seen.add(ch);
      out.push(ch);
    }
  }
  return out;
}

// 8x8 ボールドフォントは 5x7 大文字を太字＋幅拡張で生成（完全決定的・高視認性アーケードフォント）
// jp7 は 7x7 日本語かな（ひらがな・カタカナ・濁音/半濁音）・RPG アイコン + 5x7 英数字を混在描画できる
export function getFontGlyph(font: TextFont, ch: string): { rows: readonly string[]; w: number; h: number } {
  return getGlyph(font, ch);
}

function getGlyph(font: TextFont, ch: string): { rows: readonly string[]; w: number; h: number } {
  if (font === "jp7") {
    const jp = lookupJpOrIconGlyph(ch);
    if (jp) return jp;
    if (ch === "　") return { rows: [".....", ".....", ".....", ".....", ".....", ".....", "....."], w: 5, h: 7 };
    const rows = FONT_5X7[ch] ?? FONT_5X7[ch.toUpperCase()] ?? FONT_5X7["?"]!;
    return { rows, w: 5, h: 7 };
  }
  if (font === "3x5") {
    const up = ch.toUpperCase();
    const rows = FONT_3X5[up] ?? FONT_3X5["?"]!;
    return { rows, w: 3, h: 5 };
  }
  if (font === "5x7") {
    const jp = lookupJpOrIconGlyph(ch);
    if (jp) return jp;
    const rows = FONT_5X7[ch] ?? FONT_5X7[ch.toUpperCase()] ?? FONT_5X7["?"]!;
    return { rows, w: 5, h: 7 };
  }
  // 8x8 ボールド（5x7 大文字の横太字化 + 下 1px 余白 = 7x8 / 8x8 視覚グリッド）
  const base = FONT_5X7[ch.toUpperCase()] ?? FONT_5X7["?"]!;
  const outRows: string[] = [];
  for (let y = 0; y < 7; y++) {
    const src = base[y]!;
    let row = "";
    for (let x = 0; x < 6; x++) {
      const a = x < 5 && src[x] === "#";
      const b = x > 0 && src[x - 1] === "#";
      row += a || b ? "#" : ".";
    }
    outRows.push(row);
  }
  outRows.push("......");
  return { rows: outRows, w: 6, h: 8 };
}

export default defineNode({
  type: "draw.text",
  summary:
    "内蔵ビットマップフォント（3x5 / 5x7 / 8x8 / jp7 日本語かな＋RPGアイコン）でピクセル文字・看板・ダメージ数字・UI ラベルを描画する。ランプ縦グラデ・1px 縁取り・ドロップ影・波打ちアニメを外部フォント不要＆完全決定的で生成できる",
  inputs: {},
  params: {
    text: p.string({ default: "PXGRAPH", doc: "描画するテキスト（\\n で改行可。jp7 / 5x7 ではひらがな・カタカナ・{heart}/{sword}/{shield}/{coin}/{star}/{gem} アイコンも使用可）" }),
    x: p.number({ default: 4, doc: "描画基準 X 座標（align=center なら中央、right なら右端）" }),
    y: p.number({ default: 4, doc: "描画基準上端 Y 座標（px）" }),
    font: p.enum({
      default: "5x7",
      options: ["3x5", "5x7", "8x8", "jp7"] as const,
      doc: "内蔵ドットフォント（3x5=極小ダメージ数字 / 5x7=RPG標準英数 / 8x8=太字見出し / jp7=日本語かな＋RPGアイコン＋英数混在）",
    }),
    scale: p.int({ default: 1, min: 1, max: 4, hardMin: 1, hardMax: 8, animatable: false, doc: "整数拡大倍率（1〜4）" }),
    align: p.enum({
      default: "left",
      options: ["left", "center", "right"] as const,
      doc: "水平揃え（left / center / right）",
    }),
    letterSpacing: p.int({ default: 1, min: 0, max: 6, hardMin: 0, hardMax: 12, doc: "文字間隔（px、scale 適用前）" }),
    lineHeight: p.int({ default: 2, min: 0, max: 12, hardMin: 0, hardMax: 24, doc: "行間（px、scale 適用前）" }),
    ramp: p.ramp({ doc: '文字の縦グラデーションに使うランプ（例: "@gold"）。省略時は color 単色' }),
    color: p.color({ default: "#fff4d6", doc: "ramp 未指定時の文字色" }),
    outlineColor: p.color({ default: "", optional: true, doc: "省略可。文字外周 1px の縁取り色（例: \"@ink\"）" }),
    shadowColor: p.color({ default: "", optional: true, doc: "省略可。文字のドロップ影色" }),
    shadowOffset: p.vec2({ default: [1, 1], doc: "shadowColor のずらし量 [dx, dy]" }),
    waveAmp: p.number({ default: 0, min: 0, max: 4, hardMin: 0, hardMax: 12, doc: "1 文字ずつ上下に弾む波アニメ振幅（px、0 で静止）" }),
    waveFreq: p.number({ default: 0.7, min: 0.1, max: 3, hardMin: 0.05, hardMax: 8, doc: "波アニメの文字間位相差" }),
  },
  example: {
    text: "INN",
    x: 32,
    y: 8,
    font: "5x7",
    align: "center",
    ramp: "@gold",
    outlineColor: "@ink",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const rawText = ctx.string("text");
    if (!rawText) return out;
    const text = expandTextShortcodes(rawText);

    const baseX = Math.round(ctx.number("x"));
    const baseY = Math.round(ctx.number("y"));
    const font = ctx.enumVal("font") as TextFont;
    const scale = ctx.int("scale");
    const align = ctx.enumVal("align") as "left" | "center" | "right";
    const letterSpacing = ctx.int("letterSpacing");
    const lineHeight = ctx.int("lineHeight");
    const rampVal = ctx.ramp("ramp");
    const colParam = ctx.color("color") ?? ([255, 244, 214, 255] as const);
    const outlineColor = ctx.color("outlineColor");
    const shadowColor = ctx.color("shadowColor");
    const [shX, shY] = ctx.vec2("shadowOffset");
    const waveAmp = ctx.number("waveAmp");
    const waveFreq = ctx.number("waveFreq");
    const phase = ctx.evalCtx.t * Math.PI * 2;

    const lines = text.split("\n");
    const sampleGlyph = getGlyph(font, "A");
    const glyphH = sampleGlyph.h;
    const cellStepY = (glyphH + lineHeight) * scale;

    const glyphMask = new Uint8Array(w * h);
    const glyphTone = new Float32Array(w * h);
    let globalCharIdx = 0;

    for (let li = 0; li < lines.length; li++) {
      const chars = Array.from(lines[li]!);
      const lineGlyphs = chars.map((ch) => getGlyph(font, ch));
      const linePxW =
        lineGlyphs.length > 0
          ? lineGlyphs.reduce((acc, g) => acc + g.w * scale, 0) + (lineGlyphs.length - 1) * letterSpacing * scale
          : 0;
      const startX =
        align === "center"
          ? baseX - Math.floor(linePxW / 2)
          : align === "right"
            ? baseX - linePxW
            : baseX;
      const lineY = baseY + li * cellStepY;

      let cursorX = startX;
      for (let ci = 0; ci < lineGlyphs.length; ci++) {
        const g = lineGlyphs[ci]!;
        const charWaveY = waveAmp > 0 ? Math.round(Math.sin(phase - globalCharIdx * waveFreq) * waveAmp) : 0;
        globalCharIdx++;

        const gx0 = cursorX;
        const gy0 = lineY + charWaveY;
        cursorX += (g.w + letterSpacing) * scale;

        for (let ry = 0; ry < g.h; ry++) {
          const rowStr = g.rows[ry]!;
          const vTone = g.h <= 1 ? 1 : 1 - ry / (g.h - 1);
          for (let rx = 0; rx < g.w; rx++) {
            if (rowStr[rx] !== "#") continue;
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) {
                const px = gx0 + rx * scale + sx;
                const py = gy0 + ry * scale + sy;
                if (px < 0 || px >= w || py < 0 || py >= h) continue;
                const idx = py * w + px;
                glyphMask[idx] = 1;
                glyphTone[idx] = vTone;
              }
            }
          }
        }
      }
    }

    // 1. 任意のドロップ影
    if (shadowColor && shadowColor[3] > 0) {
      const ox = Math.round(shX);
      const oy = Math.round(shY);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (glyphMask[y * w + x] !== 1) continue;
          const dx = x + ox;
          const dy = y + oy;
          if (dx >= 0 && dx < w && dy >= 0 && dy < h && glyphMask[dy * w + dx] !== 1) {
            out.setPixel(dx, dy, shadowColor, 0, 64, 1, false);
          }
        }
      }
    }

    // 2. 任意の 1px 縁取り（4 近傍で二重角を抑制しつつ視認性を確保）
    if (outlineColor && outlineColor[3] > 0) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (glyphMask[idx] === 1) continue;
          const touches =
            (x > 0 && glyphMask[idx - 1] === 1) ||
            (x + 1 < w && glyphMask[idx + 1] === 1) ||
            (y > 0 && glyphMask[idx - w] === 1) ||
            (y + 1 < h && glyphMask[idx + w] === 1);
          if (touches) {
            out.setPixel(x, y, outlineColor, 0, 88, 1, false);
          }
        }
      }
    }

    // 3. 文字本体（ランプ指定時は上から下への 16-bit 風縦グラデーション）
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (glyphMask[idx] !== 1) continue;
        const tone = glyphTone[idx]!;
        const col: Rgba =
          rampVal.ramp && rampVal.ramp.colors.length > 0
            ? pickRampTone(rampVal.ramp.colors, 0.25 + tone * 0.75)
            : colParam;
        const hv = Math.round(170 + tone * 75);
        out.setPixel(x, y, col, 0, hv, 2, false);
      }
    }

    return out;
  },
});
