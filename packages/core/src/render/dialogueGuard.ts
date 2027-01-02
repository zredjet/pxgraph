// E5: 1x ネイティブ 8x8 ビットマップ誤読ガード＆整数字形変形ヘルパー（純粋 TS・完全決定論）。

import type { DialogueMisreadEvent, DialogueVoice } from "../graph/dialogue-types";
import { hashInts } from "../graph/hash";

export interface RawBitmapGlyph {
  readonly rows: readonly string[];
  readonly w: number;
  readonly h: number;
}

export type GlyphLookupFn = (ch: string) => { glyph: RawBitmapGlyph; missing: boolean };

/** 意味的に同一とみなす半角/全角記号ペア（誤読と誤検知しない）。 */
const SEMANTIC_EQUIV_MAP: Readonly<Record<string, string>> = {
  "!": "!",
  "！": "!",
  "?": "?",
  "？": "?",
  ".": ".",
  "。": ".",
  ",": ",",
  "、": ",",
  "(": "(",
  "（": "(",
  ")": ")",
  "）": ")",
  ":": ":",
  "：": ":",
  "-": "-",
  "ー": "-",
};

function areSemanticallyEquivalent(a: string, b: string): boolean {
  if (a === b) return true;
  const na = SEMANTIC_EQUIV_MAP[a];
  return na !== undefined && na === SEMANTIC_EQUIV_MAP[b];
}

/** 1x グリフを正規化 8x8 ビットマスク（Uint8Array[64]）へ展開する。 */
export function glyphToMask8x8(g: RawBitmapGlyph): Uint8Array {
  const mask = new Uint8Array(64);
  const rh = Math.min(8, g.h);
  const rw = Math.min(8, g.w);
  for (let y = 0; y < rh; y++) {
    const row = g.rows[y] ?? "";
    for (let x = 0; x < rw; x++) {
      if (row[x] === "#") mask[y * 8 + x] = 1;
    }
  }
  return mask;
}

function maskSignature(m: Uint8Array): string {
  let s = "";
  for (let i = 0; i < 64; i++) s += m[i] ? "1" : "0";
  return s;
}

function hamming8x8(a: Uint8Array, b: Uint8Array): number {
  let d = 0;
  for (let i = 0; i < 64; i++) {
    if (a[i] !== b[i]) d++;
  }
  return d;
}

export interface FontMaskBank {
  readonly font: string;
  readonly entries: ReadonlyArray<{ ch: string; sig: string; mask: Uint8Array }>;
  readonly sigByChar: ReadonlyMap<string, string>;
}

/** lookup 関数参照ごとに分離キャッシュし、カスタム lookup / 文字集合が内蔵キャッシュを汚染しないようにする。 */
const fontBankCacheByLookup = new WeakMap<GlyphLookupFn, Map<string, FontMaskBank>>();

export function buildFontMaskBank(
  font: string,
  allChars: readonly string[],
  lookup: GlyphLookupFn,
): FontMaskBank {
  const cacheKey = `${font}:${allChars.length}:${allChars[0] ?? ""}:${allChars[allChars.length - 1] ?? ""}`;
  let perLookup = fontBankCacheByLookup.get(lookup);
  if (perLookup) {
    const cached = perLookup.get(cacheKey);
    if (cached) return cached;
  } else {
    perLookup = new Map();
    fontBankCacheByLookup.set(lookup, perLookup);
  }
  const entries: Array<{ ch: string; sig: string; mask: Uint8Array }> = [];
  const sigByChar = new Map<string, string>();
  const seenSig = new Set<string>();
  for (const ch of allChars) {
    if (ch === " " || ch === "　" || ch === "\n") continue;
    const { glyph } = lookup(ch);
    const mask = glyphToMask8x8(glyph);
    const sig = maskSignature(mask);
    sigByChar.set(ch, sig);
    // へ/ヘ 等の完全同一ビットマップ群は重複比較しない
    if (!seenSig.has(sig)) {
      seenSig.add(sig);
      entries.push({ ch, sig, mask });
    }
  }
  const bank: FontMaskBank = { font, entries, sigByChar };
  perLookup.set(cacheKey, bank);
  return bank;
}

/** 声種別・強さに応じて 1x グリフビットマップを整数変形する（strength: 0..1）。 */
export function deformGlyphMask1x(
  base: Uint8Array,
  w: number,
  h: number,
  voice: DialogueVoice,
  strength: number,
  charIdx: number,
): Uint8Array {
  const out = new Uint8Array(base);
  if (strength <= 0.05 || voice === "neutral" || voice === "tremble") return out;

  if (voice === "shout") {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < Math.min(7, w); x++) {
        if (base[y * 8 + x] === 1 && base[y * 8 + (x + 1)] === 0) {
          const leftOn = x > 0 && base[y * 8 + (x - 1)] === 1;
          if (leftOn || strength >= 0.65) out[y * 8 + (x + 1)] = 1;
        }
      }
    }
  } else if (voice === "dying" || voice === "whisper") {
    const dropProb = voice === "dying" ? strength * 0.42 : strength * 0.22;
    for (let y = Math.floor(h * 0.5); y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (base[y * 8 + x] !== 1) continue;
        const hVal = (hashInts(charIdx, x, y, 61) >>> 0) / 4294967296;
        if (hVal < dropProb) out[y * 8 + x] = 0;
      }
    }
  } else if (voice === "mechanical") {
    if (strength >= 0.4) {
      for (let y = 1; y < h; y += 2) {
        for (let x = 1; x < w; x += 3) {
          if (base[y * 8 + x] === 1 && base[y * 8 + (x - 1)] === 1) {
            out[y * 8 + x] = 0;
          }
        }
      }
    }
  } else if (voice === "oracle") {
    if (strength >= 0.45 && w >= 5) {
      if (base[0] === 0 && base[1] === 1) out[0] = 1;
      const lastR = (h - 1) * 8;
      if (base[lastR + w - 1] === 0 && base[lastR + w - 2] === 1) out[lastR + w - 1] = 1;
    }
  }
  return out;
}

/**
 * 1x 正規化ビットマップ上で自動誤読ガードを実行する。
 * 変形グリフが他グリフ（ソ/ン、シ/ツ、ば/ぱ、0/O、1/I、B/8 等）に近づきすぎた場合、
 * 段階的に変形を弱めて可読性コアを保護する。
 */
export function deformGlyphWithMisreadGuard(
  baseGlyph: RawBitmapGlyph,
  ch: string,
  font: string,
  voice: DialogueVoice,
  force: number,
  charIdx: number,
  guardEnabled: boolean,
  accessibilityPlain: boolean,
  bank: FontMaskBank,
): { mask: Uint8Array; misreadEvent?: DialogueMisreadEvent } {
  const baseMask = glyphToMask8x8(baseGlyph);
  if (accessibilityPlain || voice === "neutral" || force <= 0.05) {
    return { mask: baseMask };
  }

  const selfSig = bank.sigByChar.get(ch) ?? maskSignature(baseMask);
  const safetyMargin = font === "3x5" ? 1 : 2;
  const levels = [force, force * 0.5, 0];
  let firstConflict: DialogueMisreadEvent | undefined;

  for (let li = 0; li < levels.length; li++) {
    const lv = levels[li]!;
    const cand = lv <= 0.01 ? baseMask : deformGlyphMask1x(baseMask, baseGlyph.w, baseGlyph.h, voice, lv, charIdx);
    if (!guardEnabled || lv <= 0.01) {
      return { mask: cand, ...(firstConflict ? { misreadEvent: { ...firstConflict, steppedBackTo: lv } } : {}) };
    }
    const distSelf = hamming8x8(cand, baseMask);
    let worstOtherCh = "";
    let worstOtherDist = Infinity;
    let worstOrigDist = Infinity;
    for (const other of bank.entries) {
      if (other.sig === selfSig || areSemanticallyEquivalent(ch, other.ch)) continue;
      const d = hamming8x8(cand, other.mask);
      if (d < worstOtherDist) {
        worstOtherDist = d;
        worstOtherCh = other.ch;
        worstOrigDist = hamming8x8(baseMask, other.mask);
      }
    }
    if (worstOtherDist > distSelf && worstOtherDist >= Math.min(worstOrigDist, safetyMargin)) {
      return { mask: cand, ...(firstConflict ? { misreadEvent: { ...firstConflict, steppedBackTo: lv } } : {}) };
    }
    if (!firstConflict && worstOtherCh) {
      firstConflict = {
        char: ch,
        confusedWith: worstOtherCh,
        originalDist: worstOrigDist,
        deformedDist: worstOtherDist,
        steppedBackTo: 0,
      };
    }
  }
  return { mask: baseMask, ...(firstConflict ? { misreadEvent: firstConflict } : {}) };
}
