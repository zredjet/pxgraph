// 姉妹ツール `charagraph`（*.chara.json）から OKLCH AnimeRamp 5 色パレットを抽出する純粋 TS ブリッジ。
// `pxgraph import-ref` / `ingest` / `decompose` / `recolor` / `prompt` の `--from-chara` で共有する。

import { colorLuma, formatHexColor, oklchToRgb, parseHexColor, rgbToOklch } from "./color";
import { parseJson } from "./json";
import type { JsonObject, JsonValue, Rgba } from "./types";

export interface CharaAnimeRampHexes {
  readonly line: string;
  readonly shadow2: string;
  readonly shadow1: string;
  readonly base: string;
  readonly highlight: string;
}

export interface ExtractedCharaPalette {
  readonly name: string;
  readonly ramps: Readonly<Record<string, CharaAnimeRampHexes>>;
  readonly baseHexes: readonly string[];
  /** 全 AnimeRamp ストップを輝度昇順・重複排除でまとめた量子化ロック用 HEX パレット。 */
  readonly paletteHexes: readonly string[];
}

interface CharaAnimeRampOptions {
  shadowShift?: number;
  lightShift?: number;
  shadowDepth?: number;
  lineDarken?: number;
  saturationBoost?: number;
}

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function angleDelta(fromDeg: number, toDeg: number): number {
  let d = ((toDeg - fromDeg + 540) % 360) - 180;
  if (d < -180) d += 360;
  return d;
}

/** `charagraph` の `generateAnimeRamp` と同一の OKLCH 5 色ランプ（line / shadow2 / shadow1 / base / highlight）を生成する。 */
export function expandCharaAnimeRamp(base: Rgba, opts: CharaAnimeRampOptions = {}): CharaAnimeRampHexes {
  const [L, C, H] = rgbToOklch(base[0], base[1], base[2]);
  const isNeutral = C < 0.018;

  const autoShadowShift = isNeutral
    ? 0
    : H < 115 || H > 325
      ? Math.sign(angleDelta(H, 345)) * Math.min(18, Math.max(8, Math.abs(angleDelta(H, 345)) * 0.32))
      : Math.sign(angleDelta(H, 280)) * Math.min(20, Math.max(8, Math.abs(angleDelta(H, 280)) * 0.32));

  const autoLightShift = isNeutral
    ? 0
    : Math.sign(angleDelta(H, 92)) * Math.min(14, Math.abs(angleDelta(H, 92)) * 0.25);

  const shadowShift = opts.shadowShift ?? autoShadowShift;
  const lightShift = opts.lightShift ?? autoLightShift;
  const depth = opts.shadowDepth ?? 1.0;
  const satBoost = opts.saturationBoost ?? 1.15;
  const lineDarken = Math.max(0.2, Math.min(0.8, opts.lineDarken ?? 0.56));

  const s1L = Math.max(0.14, L - 0.115 * depth);
  const s1C = isNeutral ? Math.min(0.032, C + 0.014) : C * satBoost;
  const s1H = isNeutral ? 275 : H + shadowShift;
  const [s1r, s1g, s1b] = oklchToRgb(s1L, s1C, s1H);

  const s2L = Math.max(0.1, L - 0.24 * depth);
  const s2C = isNeutral ? Math.min(0.045, C + 0.022) : C * (1 + (satBoost - 1) * 1.45);
  const s2H = isNeutral ? 278 : H + shadowShift * 1.75;
  const [s2r, s2g, s2b] = oklchToRgb(s2L, s2C, s2H);

  const hiL = Math.min(0.97, Math.max(L + 0.14, L + (1 - L) * 0.52));
  const hiC = isNeutral ? Math.max(0.008, C * 0.5) : C * 0.72;
  const hiH = isNeutral ? 88 : H + lightShift;
  const [hir, hig, hib] = oklchToRgb(hiL, hiC, hiH);

  const lnL = Math.max(0.19, Math.min(0.46, L * (1 - lineDarken)));
  const lnC = isNeutral ? Math.max(0.024, C + 0.018) : Math.max(0.045, C * 0.92);
  const lnH = isNeutral ? 280 : H + shadowShift * 1.25;
  const [lnr, lng, lnb] = oklchToRgb(lnL, lnC, lnH);

  return {
    line: formatHexColor([lnr, lng, lnb, 255]),
    shadow2: formatHexColor([s2r, s2g, s2b, 255]),
    shadow1: formatHexColor([s1r, s1g, s1b, 255]),
    base: formatHexColor([base[0], base[1], base[2], 255]),
    highlight: formatHexColor([hir, hig, hib, 255]),
  };
}

function parseAnimeRampOptions(rawOpts: string): CharaAnimeRampOptions {
  const opts: CharaAnimeRampOptions = {};
  const matchNum = (key: string): number | undefined => {
    const m = rawOpts.match(new RegExp(`\\b${key}\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`));
    if (!m) return undefined;
    const n = Number(m[1]);
    return Number.isFinite(n) ? n : undefined;
  };
  const shadowShift = matchNum("shadowShift");
  const lightShift = matchNum("lightShift");
  const shadowDepth = matchNum("shadowDepth");
  const lineDarken = matchNum("lineDarken");
  const saturationBoost = matchNum("saturationBoost");
  if (shadowShift !== undefined) opts.shadowShift = shadowShift;
  if (lightShift !== undefined) opts.lightShift = lightShift;
  if (shadowDepth !== undefined) opts.shadowDepth = shadowDepth;
  if (lineDarken !== undefined) opts.lineDarken = lineDarken;
  if (saturationBoost !== undefined) opts.saturationBoost = saturationBoost;
  return opts;
}

function resolveColorToken(raw: string, colorParams: ReadonlyMap<string, Rgba>): Rgba | null {
  const trimmed = raw.trim().replace(/^["']|["']$/g, "");
  if (trimmed.startsWith("$")) {
    return colorParams.get(trimmed.slice(1)) ?? null;
  }
  const parsed = parseHexColor(trimmed);
  return parsed && parsed[3] > 0 ? [parsed[0], parsed[1], parsed[2], 255] : null;
}

/**
 * 姉妹ツール `charagraph` の `*.chara.json` テキストから
 * `params` と `palette`（`animeRamp(...)` / 直接 HEX / ランプオブジェクト）を解決し、
 * `pxgraph` の量子化・リカラーに使える統一パレットを返す。
 */
export function extractCharaGraphPalette(charaJsonText: string): ExtractedCharaPalette {
  const parsed = parseJson(charaJsonText);
  if (parsed.issues.length > 0 || !isObj(parsed.value)) {
    throw new Error(`charagraph JSON を解釈できません: ${parsed.issues[0]?.message ?? "ルートはオブジェクトが必要です"}`);
  }
  const root = parsed.value;
  const name = typeof root.description === "string" && root.description.trim() ? root.description.trim() : "character";

  const colorParams = new Map<string, Rgba>();
  if (isObj(root.params)) {
    for (const [key, val] of Object.entries(root.params)) {
      if (typeof val === "string") {
        const c = parseHexColor(val);
        if (c && c[3] > 0) colorParams.set(key, [c[0], c[1], c[2], 255]);
      } else if (isObj(val) && val.type === "color" && typeof val.value === "string") {
        const c = parseHexColor(val.value);
        if (c && c[3] > 0) colorParams.set(key, [c[0], c[1], c[2], 255]);
      }
    }
  }

  const ramps: Record<string, CharaAnimeRampHexes> = {};
  const baseHexSet = new Set<string>();
  const allColors = new Map<string, Rgba>();
  const referencedParams = new Set<string>();

  const registerHex = (hex: string) => {
    const c = parseHexColor(hex);
    if (!c || c[3] === 0) return;
    const norm = formatHexColor([c[0], c[1], c[2], 255]);
    allColors.set(norm, [c[0], c[1], c[2], 255]);
  };

  const registerRamp = (rampName: string, ramp: CharaAnimeRampHexes) => {
    ramps[rampName] = ramp;
    baseHexSet.add(ramp.base);
    registerHex(ramp.line);
    registerHex(ramp.shadow2);
    registerHex(ramp.shadow1);
    registerHex(ramp.base);
    registerHex(ramp.highlight);
  };

  if (isObj(root.palette)) {
    for (const [key, val] of Object.entries(root.palette)) {
      if (typeof val === "string") {
        const trimmed = val.trim();
        const m = trimmed.match(/^animeRamp\s*\(\s*([^,)]+)\s*(?:,\s*\{([\s\S]*?)\}\s*)?\)$/);
        if (m) {
          const baseTok = m[1]!.trim();
          if (baseTok.startsWith("$")) referencedParams.add(baseTok.slice(1));
          const baseRgba = resolveColorToken(baseTok, colorParams);
          if (baseRgba) {
            const opts = m[2] ? parseAnimeRampOptions(m[2]) : {};
            registerRamp(key, expandCharaAnimeRamp(baseRgba, opts));
          }
          continue;
        }
        if (trimmed.startsWith("$")) referencedParams.add(trimmed.slice(1));
        const direct = resolveColorToken(trimmed, colorParams);
        if (direct) {
          registerRamp(key, expandCharaAnimeRamp(direct));
        }
      } else if (isObj(val)) {
        const baseRgba = typeof val.base === "string" ? resolveColorToken(val.base, colorParams) : null;
        if (baseRgba) {
          const fallback = expandCharaAnimeRamp(baseRgba);
          const pick = (field: JsonValue | undefined, fb: string): string => {
            if (typeof field !== "string") return fb;
            const c = resolveColorToken(field, colorParams);
            return c ? formatHexColor(c) : fb;
          };
          registerRamp(key, {
            line: pick(val.line, fallback.line),
            shadow2: pick(val.shadow2, fallback.shadow2),
            shadow1: pick(val.shadow1, fallback.shadow1),
            base: formatHexColor(baseRgba),
            highlight: pick(val.highlight, fallback.highlight),
          });
        }
      } else if (Array.isArray(val)) {
        for (const item of val) {
          if (typeof item === "string") {
            const c = resolveColorToken(item, colorParams);
            if (c) registerHex(formatHexColor(c));
          }
        }
      }
    }
  }

  // palette に未参照の color パラメータも OKLCH AnimeRamp として追加
  for (const [pKey, rgba] of colorParams) {
    if (referencedParams.has(pKey)) continue;
    const rampKey = pKey.replace(/Color$/i, "") || pKey;
    if (!ramps[rampKey]) {
      registerRamp(rampKey, expandCharaAnimeRamp(rgba));
    }
  }

  if (allColors.size === 0) {
    throw new Error("charagraph ファイル内に有効な色定義（palette / color 型 params）が見つかりません。");
  }

  const paletteHexes = [...allColors.entries()]
    .sort(([, a], [, b]) => colorLuma(a) - colorLuma(b))
    .map(([hex]) => hex);

  return {
    name,
    ramps,
    baseHexes: [...baseHexSet],
    paletteHexes,
  };
}
