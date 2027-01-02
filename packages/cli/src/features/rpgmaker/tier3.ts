// Phase 32: RPG ツクール MZ Tier 3 CLI パッカー
// - `pxgraph rpgmaker-window`: img/system/Window.png（192×192px ウィンドウスキン＋実機シミュレーション確認シート）
// - `pxgraph rpgmaker-sv-actor`: img/sv_actors/（9×6 = 18 モーション × 3 コマ サイドビュー戦闘キャラ）

import {
  LOOK_PRESETS,
  PixelBuffer,
  RPGMAKER_SV_COLS,
  RPGMAKER_SV_MOTIONS,
  RPGMAKER_SV_MOTION_NAMES,
  RPGMAKER_SV_ROWS,
  RPGMAKER_WINDOW_PATTERNS,
  RPGMAKER_WINDOW_SIZE,
  RPGMAKER_WINDOW_THEMES,
  VALID_DIRECTIONS,
  analyzeHd2dChannels,
  assembleRpgMakerSvActor,
  assembleRpgMakerWindowSkin,
  compileGraphText,
  extractHd2dChannels,
  isLookPreset,
  isRpgMakerSvMotionName,
  isRpgMakerWindowPattern,
  isRpgMakerWindowTheme,
  parseJson,
  parseRpgMakerHexColor,
  renderGraph,
  resolveRpgMakerSvMotionAlias,
  resolveVariantNameTemplate,
  simulateRpgMakerWindowPreview,
  suggest,
  validateRpgMakerFileStem,
  type CompiledGraph,
  type Direction4,
  type ImageLoader,
  type JsonObject,
  type JsonValue,
  type LookPreset,
  type Rgba,
  type RpgMakerCellAlign,
  type RpgMakerSvActorResult,
  type RpgMakerSvMotionInput,
  type RpgMakerSvMotionName,
  type RpgMakerWindowPattern,
  type RpgMakerWindowSkinResult,
  type RpgMakerWindowTheme,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { intersectLintIgnore, normalizePathKey, stageAndCommitFilesAtomic } from "../../build-cache";
import { SheetCanvas, THEMES, buildHd2dChannelsContactSheet, type SheetTheme } from "../../contact";
import { detectPixelMetadata } from "../../export";
import { formatIssues } from "../../format";
import { makeGraphLoader, makeStyleLoader } from "../../loaders";
import { decodePng, encodePng } from "../../png";

const VALID_ALIGNS: readonly RpgMakerCellAlign[] = ["center", "bottom-center", "top-left"];

const EMERALD_DARK: Rgba = [72, 214, 148, 255];
const EMERALD_LIGHT: Rgba = [20, 128, 82, 255];
const AMBER_DARK: Rgba = [245, 180, 65, 255];
const AMBER_LIGHT: Rgba = [176, 98, 12, 255];
const CYAN_DARK: Rgba = [72, 232, 255, 255];
const CYAN_LIGHT: Rgba = [24, 108, 184, 255];
const ROSE_DARK: Rgba = [245, 118, 146, 255];
const ROSE_LIGHT: Rgba = [176, 36, 68, 255];

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function stripExt(filePath: string): string {
  const base = basename(filePath);
  if (base.endsWith(".px.json")) return base.slice(0, -".px.json".length);
  if (base.endsWith(".json")) return base.slice(0, -".json".length);
  if (base.endsWith(".png")) return base.slice(0, -".png".length);
  return base;
}

function makeTrackedLoaders(graphPath: string, tracked?: string[]) {
  const baseDir = dirname(resolve(graphPath));
  const origStyle = makeStyleLoader(graphPath);
  const origGraph = makeGraphLoader(graphPath);
  const loadImage: ImageLoader = (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (tracked) tracked.push(full);
    if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
    try {
      return decodePng(readFileSync(full));
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
  const loadStyle = (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (tracked) tracked.push(full);
    return origStyle(relPath);
  };
  const loadGraph = (relPath: string, fromPath?: string) => {
    const d = fromPath ? dirname(resolve(fromPath)) : baseDir;
    const full = isAbsolute(relPath) ? relPath : resolve(d, relPath);
    if (tracked) tracked.push(full);
    return origGraph(relPath, fromPath);
  };
  return { loadImage, loadStyle, loadGraph };
}

function isDecimalIntString(s: string): boolean {
  return /^(?:0|[1-9]\d*)$/.test(s);
}

function pushUniqueWarning(list: string[], msg: string): void {
  if (!list.includes(msg)) list.push(msg);
}

function readNextOptionValue(args: string[], nextIndex: number): string | null {
  const val = args[nextIndex];
  if (!val || val.startsWith("-")) return null;
  return val;
}

function resolveMaybeRel(rawPath: string, baseDir: string): string {
  return isAbsolute(rawPath) ? rawPath : resolve(baseDir, rawPath);
}

function parseIntField(v: JsonValue | undefined, label: string, min: number, max: number): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new Error(`${label} は ${min}〜${max} の整数で指定してください（指定値: ${String(v)}）。`);
  }
  return v;
}

function parseBoolField(v: JsonValue | undefined, label: string): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") {
    throw new Error(`${label} は true / false の真偽値で指定してください（指定値: ${JSON.stringify(v)}）。`);
  }
  return v;
}

function parseNonEmptyStringField(v: JsonValue | undefined, label: string): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !v.trim()) {
    throw new Error(`${label} は空でない文字列で指定してください（指定値: ${JSON.stringify(v)}）。`);
  }
  return v.trim();
}

function assertNoOutputCollisions(outputs: readonly string[], protectedInputs: readonly string[], label: string): void {
  const inputSet = new Set(protectedInputs.map((p) => normalizePathKey(p)));
  const seenOut = new Set<string>();
  for (const out of outputs) {
    const abs = resolve(out);
    const key = normalizePathKey(abs);
    if (inputSet.has(key)) {
      throw new Error(
        `${label}: 出力ファイル "${abs}" が入力・設定ファイルと同一パスになるため上書きを拒否しました。別の --out または --name を指定してください。`,
      );
    }
    if (seenOut.has(key)) {
      throw new Error(`${label}: 出力ファイル "${abs}" が重複しています（大文字小文字の違いを含む）。`);
    }
    seenOut.add(key);
  }
}

function sanitizeLabel(text: string, maxLen = 36): string {
  const cleaned = text.toUpperCase().replace(/[^A-Z0-9 _.:/+\-#()!?$]/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 2)}..` : cleaned;
}

function sheetCanvasToBuffer(sc: SheetCanvas): PixelBuffer {
  const out = new PixelBuffer(sc.width, sc.height);
  out.rgba.set(sc.rgba);
  return out;
}

function downsampleInteger(src: PixelBuffer, div: number): PixelBuffer {
  if (div <= 1) return src;
  const w = Math.max(1, Math.floor(src.width / div));
  const h = Math.max(1, Math.floor(src.height / div));
  const out = new PixelBuffer(w, h);
  for (let y = 0; y < h; y++) {
    const sy = y * div;
    for (let x = 0; x < w; x++) {
      const sx = x * div;
      const sp = (sy * src.width + sx) * 4;
      const dp = (y * w + x) * 4;
      out.rgba[dp] = src.rgba[sp]!;
      out.rgba[dp + 1] = src.rgba[sp + 1]!;
      out.rgba[dp + 2] = src.rgba[sp + 2]!;
      out.rgba[dp + 3] = src.rgba[sp + 3]!;
    }
  }
  return out;
}

function loadPngBuffer(absPath: string): PixelBuffer {
  if (!existsSync(absPath)) {
    throw new Error(`画像ファイル "${absPath}" が見つかりません。`);
  }
  const dec = decodePng(readFileSync(absPath));
  const buf = new PixelBuffer(dec.width, dec.height);
  buf.rgba.set(dec.rgba);
  return buf;
}

/** `.px.json` または `.png` からフレーム列と任意メタデータ（nineSlice）を読み込む。 */
function loadAssetFrames(
  absPath: string,
  opts: {
    readonly variant?: string;
    readonly clip?: string;
    readonly direction?: Direction4;
    readonly lookOverride?: LookPreset;
    readonly trackedInputs?: string[];
  } = {},
): {
  readonly frames: readonly PixelBuffer[];
  readonly nineSlice?: { readonly slice: number; readonly borderPx: number; readonly rimPx: number };
  readonly warnings: readonly string[];
} {
  if (!existsSync(absPath)) {
    throw new Error(`入力ファイル "${absPath}" が見つかりません。`);
  }
  if (absPath.toLowerCase().endsWith(".png")) {
    return { frames: [loadPngBuffer(absPath)], warnings: [] };
  }
  const text = readFileSync(absPath, "utf8");
  const loaders = makeTrackedLoaders(absPath, opts.trackedInputs);
  const compiled = compileGraphText(text, {
    ...loaders,
    basePath: absPath,
    ...(opts.variant ? { variant: opts.variant } : {}),
    ...(opts.clip ? { clip: opts.clip } : {}),
    ...(opts.direction ? { direction: opts.direction } : {}),
    ...(opts.lookOverride ? { lookOverride: opts.lookOverride } : {}),
  });
  if (!compiled.graph) {
    throw new Error(`${absPath} の検証失敗:\n${formatIssues(compiled.issues)}`);
  }
  const warnings: string[] = [];
  const label = stripExt(absPath);
  for (const iss of compiled.issues) {
    if (iss.severity === "warning") pushUniqueWarning(warnings, `${label}: ${iss.code}: ${iss.message}`);
  }
  const r = renderGraph(compiled.graph);
  for (const rw of r.diagnostics.warnings) {
    pushUniqueWarning(warnings, `${label}: ${rw.code}: ${rw.message}`);
  }
  const parsed = parseJson(text);
  const meta = detectPixelMetadata(compiled.graph, parsed.value ?? null);
  let nineSlice: { slice: number; borderPx: number; rimPx: number } | undefined;
  if (meta.nineSlice) {
    nineSlice = { slice: meta.nineSlice.slice, borderPx: meta.nineSlice.borderPx, rimPx: meta.nineSlice.rimPx };
  }
  return {
    frames: r.frames,
    ...(nineSlice ? { nineSlice } : {}),
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 1. RPG ツクール MZ `Window.png`（192×192px）CLI / ジョブ実行
// ---------------------------------------------------------------------------

export interface RpgMakerWindowJobConfig {
  readonly name: string;
  readonly outDir: string;
  readonly baseDir: string;
  readonly configFilePath?: string;
  readonly theme?: RpgMakerWindowTheme;
  readonly pixelScale?: 1 | 2 | 3;
  readonly bgTop?: string;
  readonly bgBottom?: string;
  readonly bgOpacity?: number;
  readonly pattern?: RpgMakerWindowPattern;
  readonly patternColor?: string;
  readonly patternAlpha?: number;
  readonly frameFile?: string;
  readonly frameSlice?: number;
  readonly frameRimPx?: number;
  readonly frameScale?: number;
  readonly backgroundFile?: string;
  readonly patternFile?: string;
  readonly patternScale?: number;
  readonly cursorFile?: string;
  readonly cursorScale?: number;
  readonly pauseFile?: string;
  readonly pauseScale?: number;
  readonly arrows?: {
    readonly up?: string;
    readonly down?: string;
    readonly left?: string;
    readonly right?: string;
  };
  readonly frameRamp?: readonly [string, string, string, string];
  readonly cursorFill?: string;
  readonly cursorBorder?: string;
  readonly arrowColor?: string;
  readonly pauseColor?: string;
  readonly textColors?: Readonly<Record<number, string>>;
  readonly variant?: string;
  readonly lookOverride?: LookPreset;
  readonly reportDir?: string;
  readonly noContact?: boolean;
}

export interface RpgMakerWindowJobOutput {
  readonly name: string;
  readonly pngPath: string;
  readonly jsonPath: string;
  readonly contactDarkPath?: string;
  readonly contactLightPath?: string;
  readonly width: number;
  readonly height: number;
  readonly theme: RpgMakerWindowTheme;
  readonly pixelScale: 1 | 2 | 3;
  readonly normalTextContrast: number;
  readonly warnings: readonly string[];
}

export function collectRpgMakerWindowInputPaths(cfg: {
  readonly frameFile?: string;
  readonly backgroundFile?: string;
  readonly patternFile?: string;
  readonly cursorFile?: string;
  readonly pauseFile?: string;
  readonly arrows?: { readonly up?: string; readonly down?: string; readonly left?: string; readonly right?: string };
}): string[] {
  const out: string[] = [];
  for (const f of [
    cfg.frameFile,
    cfg.backgroundFile,
    cfg.patternFile,
    cfg.cursorFile,
    cfg.pauseFile,
    cfg.arrows?.up,
    cfg.arrows?.down,
    cfg.arrows?.left,
    cfg.arrows?.right,
  ]) {
    if (f) out.push(f);
  }
  return out;
}

function parseHexRequired(hex: string, label: string): Rgba {
  const c = parseRpgMakerHexColor(hex);
  if (!c) {
    throw new Error(`${label} "${hex}" が無効です（#RRGGBB または #RRGGBBAA 形式で指定してください）。`);
  }
  return c;
}

const WINDOW_CONFIG_KEYS: readonly string[] = [
  "name",
  "atlas",
  "out",
  "theme",
  "pixelScale",
  "bgTop",
  "bgBottom",
  "bgOpacity",
  "pattern",
  "patternColor",
  "patternAlpha",
  "frame",
  "frameSlice",
  "frameRimPx",
  "frameScale",
  "background",
  "patternFile",
  "patternScale",
  "cursor",
  "cursorScale",
  "pause",
  "pauseScale",
  "arrows",
  "frameRamp",
  "cursorFill",
  "cursorBorder",
  "arrowColor",
  "pauseColor",
  "textColors",
  "variant",
  "look",
  "reportDir",
  "noContact",
  "contact",
];

const WINDOW_BUILD_EXTRA_KEYS: readonly string[] = [
  "kind",
  "format",
  "manifest",
  "codegen",
  "codegenOut",
  "inputs",
  "screenWidth",
  "screenHeight",
];

export function parseRpgMakerWindowConfigObj(
  obj: JsonObject,
  baseDir: string,
  label: string,
  allowBuildKeys = false,
): Omit<RpgMakerWindowJobConfig, "name" | "outDir" | "baseDir"> & { readonly name?: string; readonly outDir?: string } {
  const allowedKeys = allowBuildKeys ? [...WINDOW_CONFIG_KEYS, ...WINDOW_BUILD_EXTRA_KEYS] : WINDOW_CONFIG_KEYS;
  const allowedSet = new Set(allowedKeys);
  for (const k of Object.keys(obj)) {
    if (!allowedSet.has(k)) {
      const cand = suggest(k, allowedKeys);
      throw new Error(
        `${label}: 未知のキー "${k}" があります（${cand ? `"${cand}" の打ち間違いですか？` : `指定可能: ${WINDOW_CONFIG_KEYS.join(", ")}`}）。`,
      );
    }
  }
  const name = parseNonEmptyStringField(obj.name ?? obj.atlas, `${label}.name`);
  const outRaw = parseNonEmptyStringField(obj.out, `${label}.out`);
  const themeRaw = parseNonEmptyStringField(obj.theme, `${label}.theme`);
  if (themeRaw && !isRpgMakerWindowTheme(themeRaw)) {
    throw new Error(`${label}.theme "${themeRaw}" は無効です（${RPGMAKER_WINDOW_THEMES.join(" / ")}）。`);
  }
  const pixelScaleNum = parseIntField(obj.pixelScale, `${label}.pixelScale`, 1, 3);
  const bgTop = parseNonEmptyStringField(obj.bgTop, `${label}.bgTop`);
  const bgBottom = parseNonEmptyStringField(obj.bgBottom, `${label}.bgBottom`);
  const bgOpacity = parseIntField(obj.bgOpacity, `${label}.bgOpacity`, 0, 255);
  const patternRaw = parseNonEmptyStringField(obj.pattern, `${label}.pattern`);
  if (patternRaw && !isRpgMakerWindowPattern(patternRaw)) {
    throw new Error(`${label}.pattern "${patternRaw}" は無効です（${RPGMAKER_WINDOW_PATTERNS.join(" / ")}）。`);
  }
  const patternColor = parseNonEmptyStringField(obj.patternColor, `${label}.patternColor`);
  const patternAlpha = parseIntField(obj.patternAlpha, `${label}.patternAlpha`, 0, 255);

  const frameRaw = parseNonEmptyStringField(obj.frame, `${label}.frame`);
  const frameSlice = parseIntField(obj.frameSlice, `${label}.frameSlice`, 1, 24);
  const frameRimPx = parseIntField(obj.frameRimPx, `${label}.frameRimPx`, 1, 24);
  const frameScale = parseIntField(obj.frameScale, `${label}.frameScale`, 1, 8);
  const bgFileRaw = parseNonEmptyStringField(obj.background, `${label}.background`);
  const patFileRaw = parseNonEmptyStringField(obj.patternFile, `${label}.patternFile`);
  const patternScale = parseIntField(obj.patternScale, `${label}.patternScale`, 1, 8);
  const cursorRaw = parseNonEmptyStringField(obj.cursor, `${label}.cursor`);
  const cursorScale = parseIntField(obj.cursorScale, `${label}.cursorScale`, 1, 8);
  const pauseRaw = parseNonEmptyStringField(obj.pause, `${label}.pause`);
  const pauseScale = parseIntField(obj.pauseScale, `${label}.pauseScale`, 1, 8);
  const variant = parseNonEmptyStringField(obj.variant, `${label}.variant`);
  const lookRaw = parseNonEmptyStringField(obj.look, `${label}.look`);
  if (lookRaw && !isLookPreset(lookRaw)) {
    throw new Error(`${label}.look "${lookRaw}" は無効です（${LOOK_PRESETS.join(" / ")}）。`);
  }
  const reportDirRaw = parseNonEmptyStringField(obj.reportDir, `${label}.reportDir`);
  const noContactVal = parseBoolField(obj.noContact, `${label}.noContact`);
  const contactVal = parseBoolField(obj.contact, `${label}.contact`);
  const noContact = noContactVal !== undefined ? noContactVal : contactVal === false ? true : undefined;

  let arrows: { up?: string; down?: string; left?: string; right?: string } | undefined;
  if (obj.arrows !== undefined) {
    if (!isObj(obj.arrows)) throw new Error(`${label}.arrows はオブジェクトで指定してください。`);
    const up = parseNonEmptyStringField(obj.arrows.up, `${label}.arrows.up`);
    const down = parseNonEmptyStringField(obj.arrows.down, `${label}.arrows.down`);
    const left = parseNonEmptyStringField(obj.arrows.left, `${label}.arrows.left`);
    const right = parseNonEmptyStringField(obj.arrows.right, `${label}.arrows.right`);
    arrows = {
      ...(up ? { up: resolveMaybeRel(up, baseDir) } : {}),
      ...(down ? { down: resolveMaybeRel(down, baseDir) } : {}),
      ...(left ? { left: resolveMaybeRel(left, baseDir) } : {}),
      ...(right ? { right: resolveMaybeRel(right, baseDir) } : {}),
    };
  }

  let frameRamp: [string, string, string, string] | undefined;
  if (obj.frameRamp !== undefined) {
    if (!Array.isArray(obj.frameRamp) || obj.frameRamp.length !== 4 || !obj.frameRamp.every((x) => typeof x === "string")) {
      throw new Error(`${label}.frameRamp は 4 要素の #RRGGBB 配列（[輪郭, 暗, 中, 明]）で指定してください。`);
    }
    frameRamp = [obj.frameRamp[0] as string, obj.frameRamp[1] as string, obj.frameRamp[2] as string, obj.frameRamp[3] as string];
  }

  const cursorFill = parseNonEmptyStringField(obj.cursorFill, `${label}.cursorFill`);
  const cursorBorder = parseNonEmptyStringField(obj.cursorBorder, `${label}.cursorBorder`);
  const arrowColor = parseNonEmptyStringField(obj.arrowColor, `${label}.arrowColor`);
  const pauseColor = parseNonEmptyStringField(obj.pauseColor, `${label}.pauseColor`);

  let textColors: Record<number, string> | undefined;
  if (obj.textColors !== undefined) {
    if (!isObj(obj.textColors)) {
      throw new Error(`${label}.textColors は {"0": "#ffffff", ...} 形式のオブジェクトで指定してください。`);
    }
    textColors = Object.create(null) as Record<number, string>;
    for (const [k, v] of Object.entries(obj.textColors)) {
      if (!isDecimalIntString(k)) {
        throw new Error(`${label}.textColors["${k}"]: キーは 0〜31 の整数にしてください。`);
      }
      const idx = Number(k);
      if (idx < 0 || idx > 31) {
        throw new Error(`${label}.textColors["${k}"]: キーは 0〜31 の整数にしてください。`);
      }
      const hex = parseNonEmptyStringField(v, `${label}.textColors["${k}"]`);
      if (hex) textColors[idx] = hex;
    }
  }

  return {
    ...(name ? { name } : {}),
    ...(outRaw ? { outDir: resolveMaybeRel(outRaw, baseDir) } : {}),
    ...(themeRaw ? { theme: themeRaw as RpgMakerWindowTheme } : {}),
    ...(pixelScaleNum !== undefined ? { pixelScale: pixelScaleNum as 1 | 2 | 3 } : {}),
    ...(bgTop ? { bgTop } : {}),
    ...(bgBottom ? { bgBottom } : {}),
    ...(bgOpacity !== undefined ? { bgOpacity } : {}),
    ...(patternRaw ? { pattern: patternRaw as RpgMakerWindowPattern } : {}),
    ...(patternColor ? { patternColor } : {}),
    ...(patternAlpha !== undefined ? { patternAlpha } : {}),
    ...(frameRaw ? { frameFile: resolveMaybeRel(frameRaw, baseDir) } : {}),
    ...(frameSlice !== undefined ? { frameSlice } : {}),
    ...(frameRimPx !== undefined ? { frameRimPx } : {}),
    ...(frameScale !== undefined ? { frameScale } : {}),
    ...(bgFileRaw ? { backgroundFile: resolveMaybeRel(bgFileRaw, baseDir) } : {}),
    ...(patFileRaw ? { patternFile: resolveMaybeRel(patFileRaw, baseDir) } : {}),
    ...(patternScale !== undefined ? { patternScale } : {}),
    ...(cursorRaw ? { cursorFile: resolveMaybeRel(cursorRaw, baseDir) } : {}),
    ...(cursorScale !== undefined ? { cursorScale } : {}),
    ...(pauseRaw ? { pauseFile: resolveMaybeRel(pauseRaw, baseDir) } : {}),
    ...(pauseScale !== undefined ? { pauseScale } : {}),
    ...(arrows ? { arrows } : {}),
    ...(frameRamp ? { frameRamp } : {}),
    ...(cursorFill ? { cursorFill } : {}),
    ...(cursorBorder ? { cursorBorder } : {}),
    ...(arrowColor ? { arrowColor } : {}),
    ...(pauseColor ? { pauseColor } : {}),
    ...(textColors ? { textColors } : {}),
    ...(variant ? { variant } : {}),
    ...(lookRaw ? { lookOverride: lookRaw as LookPreset } : {}),
    ...(reportDirRaw ? { reportDir: resolveMaybeRel(reportDirRaw, baseDir) } : {}),
    ...(noContact !== undefined ? { noContact } : {}),
  };
}

/** `Window.png` 確認シート（左: 192×192 拡大＋領域ガイド、右: MZ 実機ウィンドウ 2 種シミュレーション）。 */
function buildRpgMakerWindowContactSheet(
  res: RpgMakerWindowSkinResult,
  fileName: string,
  themeName: SheetTheme,
  allWarnings: readonly string[],
): PixelBuffer {
  const theme = THEMES[themeName];
  const pad = 16;
  const headerH = 44;
  const skinScale = 2;
  const skinW = RPGMAKER_WINDOW_SIZE * skinScale; // 384
  const skinH = RPGMAKER_WINDOW_SIZE * skinScale; // 384
  const previewW = 368;
  const gap = 22;

  const totalW = pad * 2 + skinW + gap + previewW;
  const totalH = pad * 2 + headerH + 16 + skinH + 20;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  const accentOk = themeName === "dark" ? EMERALD_DARK : EMERALD_LIGHT;
  const accentWarn = themeName === "dark" ? AMBER_DARK : AMBER_LIGHT;
  const accentCyan = themeName === "dark" ? CYAN_DARK : CYAN_LIGHT;
  const accentRose = themeName === "dark" ? ROSE_DARK : ROSE_LIGHT;

  // ヘッダ
  sc.drawText(pad, pad, `${sanitizeLabel(fileName, 24)}  MZ WINDOWSKIN (192X192)`, theme.text, 2);
  sc.drawText(
    pad,
    pad + 18,
    `THEME:${res.theme.toUpperCase()}  SCALE:${res.pixelScale}X  PAT:${res.pattern.toUpperCase()}  C0 CONTRAST:${res.normalTextContrast}:1`,
    theme.subText,
    1,
  );
  const badgeCol = allWarnings.length === 0 ? accentOk : accentWarn;
  const badgeText = allWarnings.length === 0 ? "OK" : `WARN:${allWarnings.length}`;
  sc.strokeRect(totalW - pad - 76, pad, 76, 18, badgeCol);
  sc.drawText(totalW - pad - 68, pad + 6, badgeText, badgeCol, 1);

  const bodyY = pad + headerH;
  // 左パネル: Window.png 2x (384x384) + 領域ガイド枠
  sc.drawText(pad, bodyY, "1. WINDOW.PNG ATLAS (2X)", accentCyan, 1);
  const atlasY = bodyY + 14;
  sc.fillChecker(pad, atlasY, skinW, skinH, 8, theme.checkerA, theme.checkerB);
  sc.blitScaled(res.buffer, pad, atlasY, skinScale);
  sc.strokeRect(pad, atlasY, skinW, skinH, theme.border);
  // 4 象限 & サブ領域ガイド
  const q = 96 * skinScale; // 192
  sc.strokeRect(pad, atlasY, q, q, accentCyan);
  sc.strokeRect(pad, atlasY + q, q, q, accentCyan);
  sc.strokeRect(pad + q, atlasY, q, q, accentOk);
  sc.strokeRect(pad + q, atlasY + q, 48 * skinScale, 48 * skinScale, accentWarn);
  sc.strokeRect(pad + q + 48 * skinScale, atlasY + q, 48 * skinScale, 48 * skinScale, accentRose);
  sc.strokeRect(pad + q, atlasY + q + 48 * skinScale, q, 48 * skinScale, accentCyan);

  sc.drawText(pad + 4, atlasY + 4, "BACK", accentCyan, 1);
  sc.drawText(pad + 4, atlasY + q + 4, "TILE PAT", accentCyan, 1);
  sc.drawText(pad + q + 4, atlasY + 4, "FRAME+ARR", accentOk, 1);
  sc.drawText(pad + q + 4, atlasY + q + 4, "CURSOR", accentWarn, 1);
  sc.drawText(pad + q + 48 * skinScale + 4, atlasY + q + 4, "PAUSE 4F", accentRose, 1);
  sc.drawText(pad + q + 4, atlasY + q + 48 * skinScale + 4, "32 COLORS", accentCyan, 1);

  // 右パネル: MZ 実機シミュレーション 2 種
  const rightX = pad + skinW + gap;
  sc.drawText(rightX, bodyY, "2. LIVE MZ MESSAGE WINDOW SIM", accentOk, 1);

  const msgY = atlasY;
  const msgH = 128;
  const simBackdrop: Rgba = themeName === "dark" ? [18, 22, 34, 255] : [132, 146, 170, 255];
  const msgWin = simulateRpgMakerWindowPreview(res.buffer, previewW, msgH, {
    backOpacity: 192,
    pauseFrame: 0,
    backdropColor: simBackdrop,
  });
  sc.blitScaled(msgWin, rightX, msgY, 1);
  sc.strokeRect(rightX, msgY, previewW, msgH, theme.border);

  const c0 = parseRpgMakerHexColor(res.textColors[0]!) ?? ([255, 255, 255, 255] as Rgba);
  const c16 = parseRpgMakerHexColor(res.textColors[16]!) ?? accentCyan;
  const c17 = parseRpgMakerHexColor(res.textColors[17]!) ?? accentWarn;
  const c18 = parseRpgMakerHexColor(res.textColors[18]!) ?? accentRose;
  const c19 = parseRpgMakerHexColor(res.textColors[19]!) ?? ([32, 32, 64, 255] as Rgba);
  const c20 = parseRpgMakerHexColor(res.textColors[20]!) ?? ([224, 128, 64, 255] as Rgba);
  const c23 = parseRpgMakerHexColor(res.textColors[23]!) ?? ([64, 192, 240, 255] as Rgba);
  const c29 = parseRpgMakerHexColor(res.textColors[29]!) ?? ([128, 255, 128, 255] as Rgba);

  sc.drawText(rightX + 26, msgY + 26, "SYSTEM C16: GUILD MASTER", c16, 1);
  sc.drawText(rightX + 26, msgY + 46, "NORMAL C0 : WELCOME, HERO!", c0, 1);
  sc.drawText(rightX + 26, msgY + 64, "CRISIS C17: HP IS LOW!", c17, 1);
  sc.drawText(rightX + 26, msgY + 82, "DEATH  C18: FALLEN IN BATTLE", c18, 1);

  // コマンド＋ステータスウィンドウ（カーソル 9-slice・矢印・HP/MP/TP ゲージ）
  const cmdLabelY = msgY + msgH + 18;
  sc.drawText(rightX, cmdLabelY, "3. MZ COMMAND + GAUGES SIM", accentOk, 1);
  const cmdY = cmdLabelY + 14;
  const cmdH = skinH - (cmdY - atlasY);
  const cmdWin = simulateRpgMakerWindowPreview(res.buffer, previewW, cmdH, {
    backOpacity: 192,
    cursorRect: [20, 24, 146, 30],
    showArrows: true,
    backdropColor: simBackdrop,
  });
  sc.blitScaled(cmdWin, rightX, cmdY, 1);
  sc.strokeRect(rightX, cmdY, previewW, cmdH, theme.border);

  sc.drawText(rightX + 32, cmdY + 34, "> FIGHT", c0, 1);
  sc.drawText(rightX + 32, cmdY + 62, "  MAGIC", c0, 1);
  sc.drawText(rightX + 32, cmdY + 88, "  ITEM", c0, 1);
  sc.drawText(rightX + 32, cmdY + 114, "  GUARD", c0, 1);

  // 右側: MZ ColorManager 準拠 HP / MP / TP ゲージ標本
  const gx = rightX + 186;
  const gw = 152;
  const drawGauge = (gy: number, lbl: string, ratio: number, barCol: Rgba): void => {
    sc.drawText(gx, gy, lbl, c16, 1);
    sc.fillRect(gx, gy + 12, gw, 8, c19);
    sc.fillRect(gx, gy + 12, Math.max(2, Math.round(gw * ratio)), 8, barCol);
    sc.strokeRect(gx, gy + 12, gw, 8, theme.border);
  };
  drawGauge(cmdY + 30, "HP (C20-21)", 0.78, c20);
  drawGauge(cmdY + 68, "MP (C22-23)", 0.56, c23);
  drawGauge(cmdY + 106, "TP (C28-29)", 0.42, c29);

  return sheetCanvasToBuffer(sc);
}

/** `pxgraph rpgmaker-window` / `build kind:"rpgmaker-window"` 共通実行本体。 */
export function runRpgMakerWindowJob(config: RpgMakerWindowJobConfig): RpgMakerWindowJobOutput {
  const cleanName = validateRpgMakerFileStem(config.name || "Window", "Window.png のファイル名（--name / atlas）");
  const outDir = resolve(config.outDir);
  const metaDir = config.reportDir ? resolve(config.reportDir) : outDir;
  const writeContact = !config.noContact;
  const pngFileName = `${cleanName}.png`;
  const pngPath = join(outDir, pngFileName);
  const jsonPath = join(metaDir, `${cleanName}.window.json`);
  const contactDarkPath = writeContact ? join(metaDir, `${cleanName}.contact.png`) : undefined;
  const contactLightPath = writeContact ? join(metaDir, `${cleanName}.contact.light.png`) : undefined;

  const protectedInputs: string[] = [];
  if (config.configFilePath) protectedInputs.push(resolve(config.configFilePath));
  for (const p of collectRpgMakerWindowInputPaths(config)) {
    protectedInputs.push(resolve(p));
  }
  const plannedWindowOutputs = [
    pngPath,
    jsonPath,
    ...(contactDarkPath ? [contactDarkPath] : []),
    ...(contactLightPath ? [contactLightPath] : []),
  ];
  assertNoOutputCollisions(plannedWindowOutputs, protectedInputs, "rpgmaker-window");

  const warnings: string[] = [];
  const loadOpts = {
    ...(config.variant ? { variant: config.variant } : {}),
    ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
    trackedInputs: protectedInputs,
  };

  let frameBuffer: PixelBuffer | undefined;
  let autoFrameSlice = config.frameSlice;
  let autoFrameRim = config.frameRimPx;
  if (config.frameFile) {
    const loaded = loadAssetFrames(resolve(config.frameFile), loadOpts);
    for (const w of loaded.warnings) pushUniqueWarning(warnings, w);
    frameBuffer = loaded.frames[0];
    if (loaded.nineSlice) {
      if (autoFrameSlice === undefined) autoFrameSlice = loaded.nineSlice.slice;
      if (autoFrameRim === undefined) autoFrameRim = Math.min(loaded.nineSlice.slice, loaded.nineSlice.rimPx);
    }
  }

  let backgroundBuffer: PixelBuffer | undefined;
  if (config.backgroundFile) {
    const loaded = loadAssetFrames(resolve(config.backgroundFile), loadOpts);
    warnings.push(...loaded.warnings);
    backgroundBuffer = loaded.frames[0];
  }

  let patternBuffer: PixelBuffer | undefined;
  if (config.patternFile) {
    const loaded = loadAssetFrames(resolve(config.patternFile), loadOpts);
    warnings.push(...loaded.warnings);
    patternBuffer = loaded.frames[0];
  }

  let cursorBuffer: PixelBuffer | undefined;
  if (config.cursorFile) {
    const loaded = loadAssetFrames(resolve(config.cursorFile), loadOpts);
    warnings.push(...loaded.warnings);
    cursorBuffer = loaded.frames[0];
  }

  let pauseFrames: readonly PixelBuffer[] | undefined;
  if (config.pauseFile) {
    const loaded = loadAssetFrames(resolve(config.pauseFile), loadOpts);
    warnings.push(...loaded.warnings);
    pauseFrames = loaded.frames;
  }

  let arrows: { up?: PixelBuffer; down?: PixelBuffer; left?: PixelBuffer; right?: PixelBuffer } | undefined;
  if (config.arrows) {
    arrows = {};
    for (const dir of ["up", "down", "left", "right"] as const) {
      const f = config.arrows[dir];
      if (!f) continue;
      const loaded = loadAssetFrames(resolve(f), loadOpts);
      warnings.push(...loaded.warnings);
      arrows[dir] = loaded.frames[0];
    }
  }

  let parsedTextColors: Record<number, Rgba> | undefined;
  if (config.textColors) {
    parsedTextColors = Object.create(null) as Record<number, Rgba>;
    for (const [k, hex] of Object.entries(config.textColors)) {
      const idx = Number(k);
      parsedTextColors[idx] = parseHexRequired(hex, `textColors[${k}]`);
    }
  }

  const res = assembleRpgMakerWindowSkin({
    ...(config.theme ? { theme: config.theme } : {}),
    ...(config.pixelScale !== undefined ? { pixelScale: config.pixelScale } : {}),
    ...(config.bgTop ? { bgTop: parseHexRequired(config.bgTop, "bgTop") } : {}),
    ...(config.bgBottom ? { bgBottom: parseHexRequired(config.bgBottom, "bgBottom") } : {}),
    ...(config.bgOpacity !== undefined ? { bgOpacity: config.bgOpacity } : {}),
    ...(config.pattern ? { pattern: config.pattern } : {}),
    ...(config.patternColor ? { patternColor: parseHexRequired(config.patternColor, "patternColor") } : {}),
    ...(config.patternAlpha !== undefined ? { patternAlpha: config.patternAlpha } : {}),
    ...(frameBuffer ? { frameBuffer } : {}),
    ...(autoFrameSlice !== undefined ? { frameSlice: autoFrameSlice } : {}),
    ...(autoFrameRim !== undefined ? { frameRimPx: autoFrameRim } : {}),
    ...(config.frameScale !== undefined ? { frameScale: config.frameScale } : {}),
    ...(backgroundBuffer ? { backgroundBuffer } : {}),
    ...(patternBuffer ? { patternBuffer } : {}),
    ...(config.patternScale !== undefined ? { patternScale: config.patternScale } : {}),
    ...(cursorBuffer ? { cursorBuffer } : {}),
    ...(config.cursorScale !== undefined ? { cursorScale: config.cursorScale } : {}),
    ...(pauseFrames ? { pauseFrames } : {}),
    ...(config.pauseScale !== undefined ? { pauseScale: config.pauseScale } : {}),
    ...(arrows ? { arrows } : {}),
    ...(config.frameRamp
      ? {
          frameRamp: [
            parseHexRequired(config.frameRamp[0], "frameRamp[0]"),
            parseHexRequired(config.frameRamp[1], "frameRamp[1]"),
            parseHexRequired(config.frameRamp[2], "frameRamp[2]"),
            parseHexRequired(config.frameRamp[3], "frameRamp[3]"),
          ] as const,
        }
      : {}),
    ...(config.cursorFill ? { cursorFill: parseHexRequired(config.cursorFill, "cursorFill") } : {}),
    ...(config.cursorBorder ? { cursorBorder: parseHexRequired(config.cursorBorder, "cursorBorder") } : {}),
    ...(config.arrowColor ? { arrowColor: parseHexRequired(config.arrowColor, "arrowColor") } : {}),
    ...(config.pauseColor ? { pauseColor: parseHexRequired(config.pauseColor, "pauseColor") } : {}),
    ...(parsedTextColors ? { textColors: parsedTextColors } : {}),
  });
  warnings.push(...res.warnings);

  // 間接参照（image.load / style / extends）を含めて書き込み直前に最終衝突検査
  assertNoOutputCollisions(plannedWindowOutputs, protectedInputs, "rpgmaker-window");

  mkdirSync(outDir, { recursive: true });
  mkdirSync(metaDir, { recursive: true });
  writeFileSync(pngPath, encodePng(res.buffer.width, res.buffer.height, res.buffer.rgba));
  if (contactDarkPath && contactLightPath) {
    const darkBuf = buildRpgMakerWindowContactSheet(res, pngFileName, "dark", warnings);
    const lightBuf = buildRpgMakerWindowContactSheet(res, pngFileName, "light", warnings);
    writeFileSync(contactDarkPath, encodePng(darkBuf.width, darkBuf.height, darkBuf.rgba));
    writeFileSync(contactLightPath, encodePng(lightBuf.width, lightBuf.height, lightBuf.rgba));
  }

  const doc = {
    version: 1,
    generator: "pxgraph",
    engine: "RPG Maker MZ",
    kind: "windowskin",
    folder: "img/system/",
    file: pngFileName,
    size: [res.buffer.width, res.buffer.height],
    theme: res.theme,
    pixelScale: res.pixelScale,
    pattern: res.pattern,
    normalTextContrast: res.normalTextContrast,
    regions: {
      back: [0, 0, 96, 96],
      pattern: [0, 96, 96, 96],
      frame: [96, 0, 96, 96],
      arrows: {
        up: [132, 24, 24, 12],
        down: [132, 60, 24, 12],
        left: [120, 36, 12, 24],
        right: [156, 36, 12, 24],
      },
      cursor: [96, 96, 48, 48],
      pauseSign: [144, 96, 48, 48],
      textColorsGrid: [96, 144, 96, 48],
    },
    textColors: res.textColors,
    ...(config.frameFile ? { frameSource: relative(config.baseDir, resolve(config.frameFile)).replace(/\\/g, "/") } : {}),
    warnings,
    ...(contactDarkPath ? { contactDark: basename(contactDarkPath) } : {}),
    ...(contactLightPath ? { contactLight: basename(contactLightPath) } : {}),
  };
  writeFileSync(jsonPath, JSON.stringify(doc, null, 2) + "\n", "utf8");

  return {
    name: cleanName,
    pngPath,
    jsonPath,
    ...(contactDarkPath ? { contactDarkPath } : {}),
    ...(contactLightPath ? { contactLightPath } : {}),
    width: res.buffer.width,
    height: res.buffer.height,
    theme: res.theme,
    pixelScale: res.pixelScale,
    normalTextContrast: res.normalTextContrast,
    warnings,
  };
}

export function cmdRpgMakerWindow(args: string[]): number {
  let configPath: string | undefined;
  let cliName: string | undefined;
  let cliOutDir: string | undefined;
  let cliTheme: RpgMakerWindowTheme | undefined;
  let cliPixelScale: 1 | 2 | 3 | undefined;
  let cliBgTop: string | undefined;
  let cliBgBottom: string | undefined;
  let cliBgOpacity: number | undefined;
  let cliPattern: RpgMakerWindowPattern | undefined;
  let cliPatternFile: string | undefined;
  let cliFrameFile: string | undefined;
  let cliFrameSlice: number | undefined;
  let cliFrameRimPx: number | undefined;
  let cliFrameScale: number | undefined;
  let cliBgFile: string | undefined;
  let cliCursorFile: string | undefined;
  let cliPauseFile: string | undefined;
  let cliVariant: string | undefined;
  let cliLook: LookPreset | undefined;
  let cliReportDir: string | undefined;
  let cliNoContact = false;
  const cliTextColors: Record<number, string> = Object.create(null) as Record<number, string>;
  let hasCliTextColors = false;
  let strict = false;
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--config") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --config: 設定ファイルパスを指定してください。\n  修正方法: --config window.rpgmaker.json\n");
        return 1;
      }
      configPath = v;
    } else if (a === "--name") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --name: 出力ファイル名を指定してください。\n  修正方法: --name Window\n");
        return 1;
      }
      cliName = v;
    } else if (a === "--out" || a === "-o") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] ${a}: 出力フォルダを指定してください。\n  修正方法: ${a} img/system\n`);
        return 1;
      }
      cliOutDir = v;
    } else if (a === "--theme") {
      const v = readNextOptionValue(args, ++i);
      if (!v || !isRpgMakerWindowTheme(v)) {
        const cand = v ? suggest(v, RPGMAKER_WINDOW_THEMES) : null;
        process.stderr.write(
          `ERROR [E_CLI] --theme: "${v ?? ""}" は無効です。\n  修正方法: ${cand ? `--theme ${cand}` : RPGMAKER_WINDOW_THEMES.join(" / ")}\n`,
        );
        return 1;
      }
      cliTheme = v;
    } else if (a === "--pixel-scale") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || (n !== 1 && n !== 2 && n !== 3)) {
        process.stderr.write(`ERROR [E_CLI] --pixel-scale: "${raw ?? ""}" は無効です。\n  修正方法: 1 / 2 / 3 のいずれかを指定する（既定 3）。\n`);
        return 1;
      }
      cliPixelScale = n;
    } else if (a === "--bg-top") {
      const v = readNextOptionValue(args, ++i);
      if (!v || !parseRpgMakerHexColor(v)) {
        process.stderr.write(`ERROR [E_CLI] --bg-top: "${v ?? ""}" は無効です。\n  修正方法: --bg-top #243a78\n`);
        return 1;
      }
      cliBgTop = v;
    } else if (a === "--bg-bottom") {
      const v = readNextOptionValue(args, ++i);
      if (!v || !parseRpgMakerHexColor(v)) {
        process.stderr.write(`ERROR [E_CLI] --bg-bottom: "${v ?? ""}" は無効です。\n  修正方法: --bg-bottom #101b3d\n`);
        return 1;
      }
      cliBgBottom = v;
    } else if (a === "--bg-opacity") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw && isDecimalIntString(raw) ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 0 || n > 255) {
        process.stderr.write(`ERROR [E_CLI] --bg-opacity: "${raw ?? ""}" は無効です（0〜255 の整数）。\n  修正方法: --bg-opacity 255\n`);
        return 1;
      }
      cliBgOpacity = n;
    } else if (a === "--pattern") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] --pattern: 模様名またはファイルパスを指定してください。\n  修正方法: ${RPGMAKER_WINDOW_PATTERNS.join(" / ")} または tile.px.json\n`);
        return 1;
      }
      const lowerV = v.toLowerCase();
      if (isRpgMakerWindowPattern(v)) {
        cliPattern = v;
        cliPatternFile = undefined;
      } else if (lowerV.endsWith(".px.json") || lowerV.endsWith(".png")) {
        cliPatternFile = v;
        cliPattern = undefined;
      } else {
        const cand = suggest(v, RPGMAKER_WINDOW_PATTERNS);
        process.stderr.write(
          `ERROR [E_CLI] --pattern: "${v}" は無効です。\n  修正方法: ${cand ? `--pattern ${cand}` : `${RPGMAKER_WINDOW_PATTERNS.join(" / ")} または .px.json / .png を指定する。`}\n`,
        );
        return 1;
      }
    } else if (a === "--frame") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --frame: フレームグラフまたは PNG パスを指定してください。\n  修正方法: --frame examples/ui-panel.px.json\n");
        return 1;
      }
      cliFrameFile = v;
    } else if (a === "--frame-slice") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 1 || n > 24) {
        process.stderr.write(`ERROR [E_CLI] --frame-slice: "${raw ?? ""}" は無効です（1〜24 の整数）。\n  修正方法: --frame-slice 6\n`);
        return 1;
      }
      cliFrameSlice = n;
    } else if (a === "--frame-rim") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 1 || n > 24) {
        process.stderr.write(`ERROR [E_CLI] --frame-rim: "${raw ?? ""}" は無効です（1〜24 の整数）。\n  修正方法: --frame-rim 5\n`);
        return 1;
      }
      cliFrameRimPx = n;
    } else if (a === "--frame-scale") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 1 || n > 8) {
        process.stderr.write(`ERROR [E_CLI] --frame-scale: "${raw ?? ""}" は無効です（1〜8 の整数）。\n  修正方法: --frame-scale 3\n`);
        return 1;
      }
      cliFrameScale = n;
    } else if (a === "--bg") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --bg: 背景グラフまたは PNG パスを指定してください。\n  修正方法: --bg bg.px.json\n");
        return 1;
      }
      cliBgFile = v;
    } else if (a === "--cursor") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --cursor: カーソルグラフまたは PNG パスを指定してください。\n  修正方法: --cursor cursor.px.json\n");
        return 1;
      }
      cliCursorFile = v;
    } else if (a === "--pause") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --pause: ポーズサイングラフまたは PNG パスを指定してください。\n  修正方法: --pause pause.px.json\n");
        return 1;
      }
      cliPauseFile = v;
    } else if (a === "--text-color") {
      const v = readNextOptionValue(args, ++i);
      const eq = v ? v.indexOf("=") : -1;
      if (!v || eq <= 0) {
        process.stderr.write("ERROR [E_CLI] --text-color: <index>=<#RRGGBB> 形式で指定してください。\n  修正方法: --text-color 0=#ffffff\n");
        return 1;
      }
      const rawIdx = v.slice(0, eq);
      const idx = isDecimalIntString(rawIdx) ? Number(rawIdx) : NaN;
      const hex = v.slice(eq + 1);
      if (!Number.isInteger(idx) || idx < 0 || idx > 31 || !parseRpgMakerHexColor(hex)) {
        process.stderr.write(`ERROR [E_CLI] --text-color: "${v}" は無効です（index=0..31、色=#RRGGBB）。\n  修正方法: --text-color 16=#84aaff\n`);
        return 1;
      }
      cliTextColors[idx] = hex;
      hasCliTextColors = true;
    } else if (a === "--variant") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --variant: バリアント名を指定してください。\n  修正方法: --variant classicBlue\n");
        return 1;
      }
      cliVariant = v;
    } else if (a === "--look") {
      const v = readNextOptionValue(args, ++i);
      if (!v || !isLookPreset(v)) {
        const cand = v ? suggest(v, LOOK_PRESETS) : null;
        process.stderr.write(
          `ERROR [E_CLI] --look: 未対応のルック "${v ?? ""}" です。\n  修正方法: ${cand ? `--look ${cand}` : `指定可能: ${LOOK_PRESETS.join(", ")}`}\n`,
        );
        return 1;
      }
      cliLook = v;
    } else if (a === "--report-dir") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --report-dir: 分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir reports/window\n");
        return 1;
      }
      cliReportDir = v;
    } else if (a === "--no-contact") {
      cliNoContact = true;
    } else if (a === "--strict") {
      strict = true;
    } else if (a === "--json") {
      asJson = true;
    } else if (a.startsWith("-")) {
      process.stderr.write(`ERROR [E_CLI] rpgmaker-window: 不明なオプション "${a}" です。\n  修正方法: pxgraph --help でオプションを確認する。\n`);
      return 1;
    } else {
      // 位置引数は --frame のショートカットとして扱う
      if (cliFrameFile) {
        process.stderr.write(`ERROR [E_CLI] rpgmaker-window: フレーム入力が複数指定されています（"${a}"）。\n  修正方法: フレームは 1 ファイルのみ指定する。\n`);
        return 1;
      }
      cliFrameFile = a;
    }
  }

  let job: RpgMakerWindowJobConfig;
  try {
    if (configPath) {
      const absCfg = resolve(configPath);
      if (!existsSync(absCfg)) throw new Error(`設定ファイル "${configPath}" が見つかりません。`);
      const parsed = parseJson(readFileSync(absCfg, "utf8"));
      if (!parsed.value || !isObj(parsed.value)) throw new Error(`${configPath}: JSON オブジェクトで記述してください。`);
      const cfgDir = dirname(absCfg);
      const parsedCfg = parseRpgMakerWindowConfigObj(parsed.value, cfgDir, configPath);
      const mergedTextColors =
        parsedCfg.textColors || hasCliTextColors
          ? { ...(parsedCfg.textColors ?? {}), ...(hasCliTextColors ? cliTextColors : {}) }
          : undefined;
      const effPixelScale = cliPixelScale ?? parsedCfg.pixelScale;
      const effBgOpacity = cliBgOpacity ?? parsedCfg.bgOpacity;
      // CLI が別ソースへ差し替えた場合、競合する設定側フィールドをクリアする
      const baseCfg: Record<string, unknown> = { ...parsedCfg };
      if (cliPattern && !cliPatternFile) delete baseCfg.patternFile;
      if (cliPatternFile && !cliPattern) delete baseCfg.pattern;
      if ((cliBgTop || cliBgBottom) && !cliBgFile) delete baseCfg.backgroundFile;
      if (cliBgFile) {
        delete baseCfg.bgTop;
        delete baseCfg.bgBottom;
      }
      if (cliFrameFile) {
        if (cliFrameSlice === undefined) delete baseCfg.frameSlice;
        if (cliFrameRimPx === undefined) delete baseCfg.frameRimPx;
        if (cliFrameScale === undefined) delete baseCfg.frameScale;
      }
      const effFrameSlice = cliFrameSlice ?? (baseCfg.frameSlice as number | undefined);
      const effFrameRim = cliFrameRimPx ?? (baseCfg.frameRimPx as number | undefined);
      const effFrameScale = cliFrameScale ?? (baseCfg.frameScale as number | undefined);
      job = {
        ...(baseCfg as Omit<RpgMakerWindowJobConfig, "name" | "outDir" | "baseDir">),
        name: cliName ?? parsedCfg.name ?? "Window",
        outDir: cliOutDir ? resolve(cliOutDir) : (parsedCfg.outDir ?? resolve("out/rpgmaker-window")),
        baseDir: cfgDir,
        configFilePath: absCfg,
        ...(cliTheme ? { theme: cliTheme } : {}),
        ...(effPixelScale !== undefined ? { pixelScale: effPixelScale } : {}),
        ...(cliBgTop ? { bgTop: cliBgTop } : {}),
        ...(cliBgBottom ? { bgBottom: cliBgBottom } : {}),
        ...(effBgOpacity !== undefined ? { bgOpacity: effBgOpacity } : {}),
        ...(cliPattern ? { pattern: cliPattern } : {}),
        ...(cliFrameFile ? { frameFile: resolve(cliFrameFile) } : {}),
        ...(effFrameSlice !== undefined ? { frameSlice: effFrameSlice } : {}),
        ...(effFrameRim !== undefined ? { frameRimPx: effFrameRim } : {}),
        ...(effFrameScale !== undefined ? { frameScale: effFrameScale } : {}),
        ...(cliBgFile ? { backgroundFile: resolve(cliBgFile) } : {}),
        ...(cliPatternFile ? { patternFile: resolve(cliPatternFile) } : {}),
        ...(cliCursorFile ? { cursorFile: resolve(cliCursorFile) } : {}),
        ...(cliPauseFile ? { pauseFile: resolve(cliPauseFile) } : {}),
        ...(mergedTextColors ? { textColors: mergedTextColors } : {}),
        ...(cliVariant ? { variant: cliVariant } : {}),
        ...(cliLook ? { lookOverride: cliLook } : {}),
        ...(cliReportDir ? { reportDir: resolve(cliReportDir) } : {}),
        ...(cliNoContact ? { noContact: true } : {}),
      };
    } else {
      job = {
        name: cliName ?? "Window",
        outDir: resolve(cliOutDir ?? "out/rpgmaker-window"),
        baseDir: process.cwd(),
        ...(cliTheme ? { theme: cliTheme } : {}),
        ...(cliPixelScale !== undefined ? { pixelScale: cliPixelScale } : {}),
        ...(cliBgTop ? { bgTop: cliBgTop } : {}),
        ...(cliBgBottom ? { bgBottom: cliBgBottom } : {}),
        ...(cliBgOpacity !== undefined ? { bgOpacity: cliBgOpacity } : {}),
        ...(cliPattern ? { pattern: cliPattern } : {}),
        ...(cliFrameFile ? { frameFile: resolve(cliFrameFile) } : {}),
        ...(cliFrameSlice !== undefined ? { frameSlice: cliFrameSlice } : {}),
        ...(cliFrameRimPx !== undefined ? { frameRimPx: cliFrameRimPx } : {}),
        ...(cliFrameScale !== undefined ? { frameScale: cliFrameScale } : {}),
        ...(cliBgFile ? { backgroundFile: resolve(cliBgFile) } : {}),
        ...(cliPatternFile ? { patternFile: resolve(cliPatternFile) } : {}),
        ...(cliCursorFile ? { cursorFile: resolve(cliCursorFile) } : {}),
        ...(cliPauseFile ? { pauseFile: resolve(cliPauseFile) } : {}),
        ...(hasCliTextColors ? { textColors: cliTextColors } : {}),
        ...(cliVariant ? { variant: cliVariant } : {}),
        ...(cliLook ? { lookOverride: cliLook } : {}),
        ...(cliReportDir ? { reportDir: resolve(cliReportDir) } : {}),
        ...(cliNoContact ? { noContact: true } : {}),
      };
    }
  } catch (err) {
    process.stderr.write(
      `ERROR [E_RPGMAKER] rpgmaker-window: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 設定またはオプションを確認してください。\n`,
    );
    return 1;
  }

  const startedAt = Date.now();
  try {
    const out = runRpgMakerWindowJob(job);
    if (asJson) {
      process.stdout.write(JSON.stringify({ ok: !strict || out.warnings.length === 0, ...out, elapsedMs: Date.now() - startedAt }, null, 2) + "\n");
    } else {
      process.stdout.write(
        `[MZ WINDOW] ${out.pngPath} (${out.width}x${out.height}, theme=${out.theme}, pixelScale=${out.pixelScale}x, C0 contrast=${out.normalTextContrast}:1)\n` +
          (out.contactDarkPath ? `  確認シート(暗): ${out.contactDarkPath}\n` : "") +
          (out.contactLightPath ? `  確認シート(明): ${out.contactLightPath}\n` : ""),
      );
      for (const w of out.warnings) process.stderr.write(`WARN [W_RPGMAKER] ${w}\n`);
      process.stdout.write(`所要時間: ${Date.now() - startedAt}ms\n`);
    }
    if (strict && out.warnings.length > 0) {
      if (!asJson) {
        process.stderr.write(
          `ERROR [E_STRICT] rpgmaker-window: --strict モードで警告 ${out.warnings.length} 件が発生しました。\n  修正方法: 警告内容を確認して解消するか、--strict を外して再実行してください。\n`,
        );
      }
      return 1;
    }
    return 0;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_RPGMAKER] rpgmaker-window: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 入力画像・テーマ・フレーム設定を確認してください。\n`,
    );
    return 1;
  }
}

// ---------------------------------------------------------------------------
// 2. RPG ツクール MZ サイドビュー戦闘キャラ（img/sv_actors/: 9×6）CLI / ジョブ実行
// ---------------------------------------------------------------------------

export interface RpgMakerSvMotionOverrideConfig {
  readonly file?: string;
  readonly clip?: string;
  readonly variant?: string;
  readonly direction?: Direction4;
  readonly flipX?: boolean;
}

export interface RpgMakerSvActorJobConfig {
  readonly name: string;
  readonly outDir: string;
  readonly baseDir: string;
  readonly configFilePath?: string;
  /** ベースとなるアクターグラフ（複数クリップ自動マッピング＋フォールバック源）。 */
  readonly file?: string;
  /** モーション別の上書きマップ（クリップ名または別ファイル）。 */
  readonly motions?: Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionOverrideConfig>>;
  readonly cellSize?: number | readonly [number, number];
  readonly scale?: number;
  readonly direction?: Direction4;
  readonly flipX?: boolean;
  readonly flipEscapeFallback?: boolean;
  readonly align?: RpgMakerCellAlign;
  readonly variant?: string;
  /** Phase 39: 出力するバリアントの明示リスト（allVariants より優先）。 */
  readonly variants?: readonly string[];
  readonly allVariants?: boolean;
  /** Phase 39: 出力ファイル名テンプレート（例: `"{variant}"`, `"HD2D_Actor{index1}"`, `"{atlas}_{variant}"`）。 */
  readonly nameTemplate?: string;
  readonly lookOverride?: LookPreset;
  readonly hd2dChannels?: boolean;
  readonly reportDir?: string;
  readonly noContact?: boolean;
  readonly strict?: boolean;
  /** Phase 37: 書き込み前に全予定出力パスを予約検証するコールバック（build.ts 衝突防止）。 */
  readonly onPlannedOutputs?: (paths: readonly string[]) => void;
}

export interface RpgMakerSvActorEmitted {
  readonly name: string;
  readonly variant?: string;
  readonly pngPath: string;
  readonly normalPngPath?: string;
  readonly emissivePngPath?: string;
  readonly specularPngPath?: string;
  readonly jsonPath: string;
  readonly contactDarkPath?: string;
  readonly contactLightPath?: string;
  readonly hd2dContactPath?: string;
  readonly hasEmissivePixels?: boolean;
  readonly width: number;
  readonly height: number;
  readonly cellSize: readonly [number, number];
  readonly explicitCount: number;
  readonly fallbackCount: number;
  readonly warnings: readonly string[];
}

export interface RpgMakerSvActorJobOutput {
  readonly name: string;
  readonly sheets: readonly RpgMakerSvActorEmitted[];
  readonly warnings: readonly string[];
}

export function collectRpgMakerSvActorInputPaths(cfg: {
  readonly file?: string;
  readonly motions?: Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionOverrideConfig>>;
}): string[] {
  const out: string[] = [];
  if (cfg.file) out.push(cfg.file);
  if (cfg.motions) {
    for (const m of Object.values(cfg.motions)) {
      if (m?.file) out.push(m.file);
    }
  }
  return out;
}

export function parseRpgMakerSvActorMotionsObj(
  obj: JsonObject,
  baseDir: string,
  label: string,
): Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionOverrideConfig>> {
  const result: Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionOverrideConfig>> = Object.create(
    null,
  ) as Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionOverrideConfig>>;
  for (const [k, rawVal] of Object.entries(obj)) {
    if (!isRpgMakerSvMotionName(k)) {
      const cand = suggest(k, RPGMAKER_SV_MOTION_NAMES);
      throw new Error(
        `${label}["${k}"]: 未知の SV モーション名です（${cand ? `"${cand}" の打ち間違いですか？` : RPGMAKER_SV_MOTION_NAMES.join(", ")}）。`,
      );
    }
    if (typeof rawVal === "string") {
      const trimmed = rawVal.trim();
      if (!trimmed) throw new Error(`${label}["${k}"] が空文字列です。`);
      const lowerT = trimmed.toLowerCase();
      if (lowerT.endsWith(".px.json") || lowerT.endsWith(".png") || trimmed.includes("/") || trimmed.includes("\\")) {
        result[k] = { file: resolveMaybeRel(trimmed, baseDir) };
      } else {
        result[k] = { clip: trimmed };
      }
    } else if (isObj(rawVal)) {
      const fileRaw = parseNonEmptyStringField(rawVal.file, `${label}["${k}"].file`);
      const clip = parseNonEmptyStringField(rawVal.clip, `${label}["${k}"].clip`);
      const variant = parseNonEmptyStringField(rawVal.variant, `${label}["${k}"].variant`);
      const dirRaw = parseNonEmptyStringField(rawVal.direction, `${label}["${k}"].direction`);
      if (dirRaw && !(VALID_DIRECTIONS as readonly string[]).includes(dirRaw)) {
        throw new Error(`${label}["${k}"].direction "${dirRaw}" は無効です（down / left / right / up）。`);
      }
      const flipX = parseBoolField(rawVal.flipX, `${label}["${k}"].flipX`);
      if (!fileRaw && !clip) {
        throw new Error(`${label}["${k}"] には file または clip を指定してください。`);
      }
      result[k] = {
        ...(fileRaw ? { file: resolveMaybeRel(fileRaw, baseDir) } : {}),
        ...(clip ? { clip } : {}),
        ...(variant ? { variant } : {}),
        ...(dirRaw ? { direction: dirRaw as Direction4 } : {}),
        ...(flipX !== undefined ? { flipX } : {}),
      };
    } else {
      throw new Error(`${label}["${k}"] はクリップ名文字列またはオブジェクトで指定してください。`);
    }
  }
  return result;
}

/** 方向解決: MZ SV アクターは左向き既定（directions に left があれば left、right のみなら right + flipX）。 */
function resolveSvGraphDirection(
  graph: CompiledGraph,
  explicitDir: Direction4 | undefined,
  explicitFlip: boolean | undefined,
): { readonly direction?: Direction4; readonly autoFlipX: boolean } {
  const dirs = graph.directions && graph.directions.length > 0 ? graph.directions : undefined;
  if (explicitDir) {
    if (dirs && !dirs.includes(explicitDir)) {
      throw new Error(`指定された direction "${explicitDir}" はグラフの directions（${dirs.join(", ")}）に含まれていません。`);
    }
    return { direction: explicitDir, autoFlipX: Boolean(explicitFlip) };
  }
  if (!dirs) {
    return { autoFlipX: Boolean(explicitFlip) };
  }
  if (dirs.includes("left")) {
    return { direction: "left", autoFlipX: Boolean(explicitFlip) };
  }
  if (dirs.includes("right")) {
    // 右向きのみ定義されたキャラは MZ の左向き標準へ自動反転（明示 flipX があれば反転をトグル/尊重）
    return { direction: "right", autoFlipX: explicitFlip !== undefined ? explicitFlip : true };
  }
  return { direction: dirs[0]!, autoFlipX: Boolean(explicitFlip) };
}

/** 9×6 サイドビュー戦闘キャラの確認シート（左: 9×6 シート＋3 ストリップ境界、右: 全 18 モーション割当表）。 */
function buildRpgMakerSvActorContactSheet(
  res: RpgMakerSvActorResult,
  fileName: string,
  themeName: SheetTheme,
  allWarnings: readonly string[],
): PixelBuffer {
  const theme = THEMES[themeName];
  const pad = 16;
  const headerH = 44;
  const maxPreviewW = 576;
  const maxPreviewH = 384;
  const div = Math.max(1, Math.ceil(res.buffer.width / maxPreviewW), Math.ceil(res.buffer.height / maxPreviewH));
  const previewBuf = downsampleInteger(res.buffer, div);
  const scale = div === 1 && res.buffer.width <= maxPreviewW / 2 && res.buffer.height <= maxPreviewH / 2 ? 2 : 1;
  const dispW = Math.max(1, previewBuf.width * scale);
  const dispH = Math.max(1, previewBuf.height * scale);
  const leftPanelW = Math.max(220, dispW);

  const rightW = 280;
  const gap = 22;
  const tableH = 26 + RPGMAKER_SV_MOTIONS.length * 15;
  const bodyH = Math.max(dispH + 26, tableH);
  const totalW = Math.max(560, pad * 2 + leftPanelW + gap + rightW);
  const totalH = pad * 2 + headerH + 14 + bodyH + 10;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  const accentOk = themeName === "dark" ? EMERALD_DARK : EMERALD_LIGHT;
  const accentWarn = themeName === "dark" ? AMBER_DARK : AMBER_LIGHT;
  const accentCyan = themeName === "dark" ? CYAN_DARK : CYAN_LIGHT;

  sc.drawText(pad, pad, `${sanitizeLabel(fileName, 24)}  MZ SV ACTOR (9X6)`, theme.text, 2);
  sc.drawText(
    pad,
    pad + 18,
    `${res.buffer.width}X${res.buffer.height}PX  CELL:${res.cellSize[0]}X${res.cellSize[1]}  EXPLICIT:${res.explicitCount}/18  FALLBACK:${res.fallbackCount}`,
    theme.subText,
    1,
  );
  const badgeCol = allWarnings.length === 0 ? accentOk : accentWarn;
  const badgeText = allWarnings.length === 0 ? "OK" : `WARN:${allWarnings.length}`;
  sc.strokeRect(totalW - pad - 76, pad, 76, 18, badgeCol);
  sc.drawText(totalW - pad - 68, pad + 6, badgeText, badgeCol, 1);

  const bodyY = pad + headerH;
  const scaleLabel = div > 1 ? `1/${div}X` : `${scale}X`;
  sc.drawText(pad, bodyY, `1. SV ACTOR SHEET (${scaleLabel})`, accentCyan, 1);
  const gridY = bodyY + 24;
  sc.fillChecker(pad, gridY, dispW, dispH, 8, theme.checkerA, theme.checkerB);
  sc.blitScaled(previewBuf, pad, gridY, scale);

  const stripTitles = dispW >= 180 ? ["STRIP 0: IDLE", "STRIP 1: ACT", "STRIP 2: STATE"] : ["S0", "S1", "S2"];
  if (dispW >= 18 && dispH >= 12) {
    for (let s = 0; s < 3; s++) {
      const sx0 = pad + Math.round((s * dispW) / 3);
      const sx1 = pad + Math.round(((s + 1) * dispW) / 3);
      const sw = Math.max(1, sx1 - sx0);
      if (sw >= 24) {
        sc.drawText(sx0 + 2, bodyY + 13, stripTitles[s]!, theme.subText, 1);
      }
      for (let r = 0; r < RPGMAKER_SV_ROWS; r++) {
        const ry0 = gridY + Math.round((r * dispH) / RPGMAKER_SV_ROWS);
        const ry1 = gridY + Math.round(((r + 1) * dispH) / RPGMAKER_SV_ROWS);
        const rh = Math.max(1, ry1 - ry0);
        const mIdx = s * 6 + r;
        const pl = res.placements[mIdx]!;
        const col = pl.sourceKind === "explicit" ? accentCyan : theme.border;
        sc.strokeRect(sx0, ry0, sw, rh, col);
      }
    }
    sc.strokeRect(pad, gridY, dispW, dispH, theme.border);
  }

  // 右パネル: 18 モーション一覧表
  const rightX = pad + leftPanelW + gap;
  sc.drawText(rightX, bodyY, "2. 18 MOTIONS (COLUMN-MAJOR)", accentOk, 1);
  for (let i = 0; i < res.placements.length; i++) {
    const pl = res.placements[i]!;
    const y = bodyY + 18 + i * 15;
    const tagCol = pl.sourceKind === "explicit" ? accentOk : accentWarn;
    const tag = pl.sourceKind === "explicit" ? "EXP" : "FB ";
    const num = String(pl.index).padStart(2, "0");
    const srcInfo =
      pl.sourceKind === "explicit"
        ? sanitizeLabel(pl.clipUsed ?? stripExt(pl.source), 14)
        : `<- ${sanitizeLabel(pl.fallbackFrom ?? "BASE", 10)}`;
    const flipTag = pl.flipX ? " (F)" : "";
    sc.drawText(rightX, y, `${num} ${pl.motion.toUpperCase().padEnd(8)}`, theme.text, 1);
    sc.drawText(rightX + 74, y, tag, tagCol, 1);
    sc.drawText(rightX + 100, y, `${srcInfo}${flipTag}`, theme.subText, 1);
  }

  return sheetCanvasToBuffer(sc);
}

/** `pxgraph rpgmaker-sv-actor` / `build kind:"rpgmaker-sv-actor"` 共通実行本体。 */
export function runRpgMakerSvActorJob(config: RpgMakerSvActorJobConfig): RpgMakerSvActorJobOutput {
  const cleanBaseName = validateRpgMakerFileStem(
    config.name || (config.file ? stripExt(config.file) : "Actor1_1"),
    "SV アクターのファイル名（--name / atlas）",
  );
  const outDir = resolve(config.outDir);
  const metaDir = config.reportDir ? resolve(config.reportDir) : outDir;
  const writeContact = !config.noContact;

  if (!config.file && (!config.motions || Object.keys(config.motions).length === 0)) {
    throw new Error("SV アクターの入力グラフまたは motions 定義を 1 件以上指定してください。");
  }

  const protectedInputs: string[] = [];
  if (config.configFilePath) protectedInputs.push(resolve(config.configFilePath));
  for (const p of collectRpgMakerSvActorInputPaths(config)) {
    protectedInputs.push(resolve(p));
  }

  // プライマリグラフをプローブして variants / clips / directions を把握
  let primaryAbs: string | undefined;
  let primaryText: string | undefined;
  let primaryProbe: CompiledGraph | undefined;
  if (config.file) {
    primaryAbs = resolve(config.file);
    if (!existsSync(primaryAbs)) {
      throw new Error(`入力グラフ "${config.file}" が見つかりません。`);
    }
    primaryText = readFileSync(primaryAbs, "utf8");
    const c = compileGraphText(primaryText, {
      ...makeTrackedLoaders(primaryAbs, protectedInputs),
      basePath: primaryAbs,
      ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
    });
    if (!c.graph) {
      throw new Error(`${primaryAbs} の検証失敗:\n${formatIssues(c.issues)}`);
    }
    primaryProbe = c.graph;
  }

  let variantList: Array<string | undefined>;
  if (config.variants && config.variants.length > 0) {
    if (config.variant) {
      throw new Error("variant と variants は同時に指定できません。複数バリアントは variants のみ指定してください。");
    }
    const seenV = new Set<string>();
    const list: string[] = [];
    for (const rawV of config.variants) {
      const v = rawV.trim();
      if (!v) throw new Error("variants に空文字列は指定できません。");
      if (seenV.has(v)) throw new Error(`variants に "${v}" が重複指定されています。`);
      if (primaryProbe && !primaryProbe.variants.has(v)) {
        throw new Error(
          `指定された variant "${v}" は入力グラフ "${config.file}" に存在しません（利用可能: ${[...primaryProbe.variants.keys()].join(", ") || "なし"}）。`,
        );
      }
      seenV.add(v);
      list.push(v);
    }
    variantList = list;
  } else if (config.variant) {
    if (primaryProbe && !primaryProbe.variants.has(config.variant)) {
      throw new Error(
        `指定された variant "${config.variant}" は入力グラフ "${config.file}" に存在しません（利用可能: ${[...primaryProbe.variants.keys()].join(", ") || "なし"}）。`,
      );
    }
    variantList = [config.variant];
  } else if (config.allVariants) {
    if (!primaryProbe || primaryProbe.variants.size === 0) {
      throw new Error(
        `--all-variants（allVariants: true）には variants を定義したベース入力グラフが必要です（現在: ${primaryProbe ? "variants 未定義" : "ベースグラフ未指定"}）。`,
      );
    }
    variantList = [...primaryProbe.variants.keys()];
  } else {
    variantList = [undefined];
  }

  const resolvedStems: string[] = variantList.map((vName, vIdx) => {
    const rawStem = resolveVariantNameTemplate(config.nameTemplate, {
      atlas: cleanBaseName,
      name: cleanBaseName,
      ...(vName ? { variant: vName } : {}),
      index: vIdx,
      total: variantList.length,
    });
    return validateRpgMakerFileStem(rawStem, "SV アクター出力名");
  });

  // 全バリアント分の出力ファイル衝突を書き込み前に一括検証
  const plannedOutputs: string[] = [];
  for (const stem of resolvedStems) {
    plannedOutputs.push(
      join(outDir, `${stem}.png`),
      join(metaDir, `${stem}.sv_actor.json`),
      ...(writeContact ? [join(metaDir, `${stem}.contact.png`), join(metaDir, `${stem}.contact.light.png`)] : []),
      ...(config.hd2dChannels
        ? [
            join(outDir, `${stem}.normal.png`),
            join(outDir, `${stem}.emissive.png`),
            join(outDir, `${stem}.specular.png`),
            ...(writeContact ? [join(metaDir, `${stem}.hd2d.contact.png`)] : []),
          ]
        : []),
    );
  }
  assertNoOutputCollisions(plannedOutputs, protectedInputs, "rpgmaker-sv-actor");
  if (config.onPlannedOutputs) {
    config.onPlannedOutputs(plannedOutputs);
  }

  const sheets: RpgMakerSvActorEmitted[] = [];
  const allJobWarnings: string[] = [];
  const stagedWrites: Array<{ path: string; data: string | Uint8Array }> = [];

  for (let vIdx = 0; vIdx < variantList.length; vIdx++) {
    const vName = variantList[vIdx];
    const stem = resolvedStems[vIdx]!;
    const pngFileName = `${stem}.png`;
    const pngPath = join(outDir, pngFileName);
    const jsonPath = join(metaDir, `${stem}.sv_actor.json`);
    const contactDarkPath = writeContact ? join(metaDir, `${stem}.contact.png`) : undefined;
    const contactLightPath = writeContact ? join(metaDir, `${stem}.contact.light.png`) : undefined;
    const hd2dContactPath = config.hd2dChannels && writeContact ? join(metaDir, `${stem}.hd2d.contact.png`) : undefined;

    const sheetWarnings: string[] = [];
    const variantLintIgnores: Array<readonly string[] | undefined> = [];
    const motionMap: Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionInput>> = Object.create(
      null,
    ) as Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionInput>>;
    let fallbackInput: RpgMakerSvMotionInput | undefined;

    // 1. プライマリグラフからの自動クリップマッピング & フォールバック構築
    if (primaryAbs && primaryText && primaryProbe) {
      const relPrimary = relative(config.baseDir, primaryAbs).replace(/\\/g, "/");
      const dirInfo = resolveSvGraphDirection(primaryProbe, config.direction, config.flipX);

      // まず既定（クリップ無指定）フレームをフォールバック用に描画
      const baseCompile = compileGraphText(primaryText, {
        ...makeTrackedLoaders(primaryAbs, protectedInputs),
        basePath: primaryAbs,
        ...(vName ? { variant: vName } : {}),
        ...(dirInfo.direction ? { direction: dirInfo.direction } : {}),
        ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
      });
      if (!baseCompile.graph) {
        throw new Error(`${primaryAbs} の検証失敗:\n${formatIssues(baseCompile.issues)}`);
      }
      variantLintIgnores.push(baseCompile.graph.lintIgnore);
      for (const iss of baseCompile.issues) {
        if (iss.severity === "warning") pushUniqueWarning(sheetWarnings, `${stem}: ${iss.code}: ${iss.message}`);
      }
      const baseRendered = renderGraph(baseCompile.graph);
      for (const rw of baseRendered.diagnostics.warnings) {
        pushUniqueWarning(sheetWarnings, `${stem}: ${rw.code}: ${rw.message}`);
      }
      fallbackInput = {
        frames: baseRendered.frames,
        source: relPrimary,
        flipX: dirInfo.autoFlipX,
      };

      // クリップ一覧から 18 モーションへ自動マッピング（厳密一致をエイリアスより優先、明示上書き済みのモーションはスキップ）
      const clipNames = [...primaryProbe.clips.keys()];
      const exactClips = new Map<RpgMakerSvMotionName, string>();
      const aliasClips = new Map<RpgMakerSvMotionName, string>();
      for (const cName of clipNames) {
        const lower = cName.toLowerCase();
        if (isRpgMakerSvMotionName(lower)) {
          if (!exactClips.has(lower)) exactClips.set(lower, cName);
        } else {
          const resolved = resolveRpgMakerSvMotionAlias(cName);
          if (resolved && !aliasClips.has(resolved)) {
            aliasClips.set(resolved, cName);
          }
        }
      }
      for (const mName of RPGMAKER_SV_MOTION_NAMES) {
        if (config.motions?.[mName]) continue;
        const chosenClip = exactClips.get(mName) ?? aliasClips.get(mName);
        if (!chosenClip) continue;
        const cComp = compileGraphText(primaryText, {
          ...makeTrackedLoaders(primaryAbs, protectedInputs),
          basePath: primaryAbs,
          clip: chosenClip,
          ...(vName ? { variant: vName } : {}),
          ...(dirInfo.direction ? { direction: dirInfo.direction } : {}),
          ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
        });
        if (!cComp.graph) {
          throw new Error(`${primaryAbs} (clip=${chosenClip}) の検証失敗:\n${formatIssues(cComp.issues)}`);
        }
        for (const iss of cComp.issues) {
          if (iss.severity === "warning") pushUniqueWarning(sheetWarnings, `${stem}[${mName}]: ${iss.code}: ${iss.message}`);
        }
        const cRen = renderGraph(cComp.graph);
        for (const rw of cRen.diagnostics.warnings) {
          pushUniqueWarning(sheetWarnings, `${stem}[${mName}]: ${rw.code}: ${rw.message}`);
        }
        motionMap[mName] = {
          frames: cRen.frames,
          source: relPrimary,
          clipUsed: chosenClip,
          flipX: dirInfo.autoFlipX,
        };
      }
    }

    // 2. 明示 motions 上書き（最優先）
    let matchedMotionVariantCount = 0;
    if (config.motions) {
      for (const mName of RPGMAKER_SV_MOTION_NAMES) {
        const ov = config.motions[mName];
        if (!ov) continue;
        const targetAbs = ov.file ? resolve(ov.file) : primaryAbs;
        if (!targetAbs) {
          throw new Error(`モーション "${mName}" にクリップ "${ov.clip ?? ""}" が指定されましたが、ベース入力グラフが未指定です。`);
        }
        const relSrc = relative(config.baseDir, targetAbs).replace(/\\/g, "/");
        if (targetAbs.toLowerCase().endsWith(".png")) {
          if (ov.clip || ov.variant || ov.direction) {
            throw new Error(
              `モーション "${mName}": PNG 入力 "${relSrc}" に対してグラフ専用オプション（clip / variant / direction）は指定できません。`,
            );
          }
          const pngBuf = loadPngBuffer(targetAbs);
          motionMap[mName] = {
            frames: [pngBuf],
            source: relSrc,
            flipX: ov.flipX ?? Boolean(config.flipX),
          };
          continue;
        }
        if (!existsSync(targetAbs)) {
          throw new Error(`モーション "${mName}" の入力グラフ "${targetAbs}" が見つかりません。`);
        }
        const mText = readFileSync(targetAbs, "utf8");
        const mLoaders = makeTrackedLoaders(targetAbs, protectedInputs);
        const mProbe = compileGraphText(mText, {
          ...mLoaders,
          basePath: targetAbs,
          ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
        });
        if (!mProbe.graph) {
          throw new Error(`${targetAbs} の検証失敗:\n${formatIssues(mProbe.issues)}`);
        }
        const effDirInfo = resolveSvGraphDirection(mProbe.graph, ov.direction ?? config.direction, ov.flipX ?? config.flipX);
        if (ov.variant && !mProbe.graph.variants.has(ov.variant)) {
          throw new Error(
            `モーション "${mName}": グラフ "${relSrc}" に variant "${ov.variant}" が存在しません（利用可能: ${[...mProbe.graph.variants.keys()].join(", ") || "なし"}）。`,
          );
        }
        let effVariant: string | undefined = ov.variant;
        if (!effVariant && vName) {
          if (mProbe.graph.variants.has(vName)) {
            effVariant = vName;
            matchedMotionVariantCount++;
          } else if (primaryProbe) {
            pushUniqueWarning(
              sheetWarnings,
              `モーション "${mName}"（${relSrc}）には variant "${vName}" が定義されていないため既定バリアントで描画しました。`,
            );
          }
        }
        if (ov.clip && !mProbe.graph.clips.has(ov.clip)) {
          throw new Error(
            `モーション "${mName}": グラフ "${relSrc}" にクリップ "${ov.clip}" が存在しません（利用可能: ${[...mProbe.graph.clips.keys()].join(", ") || "なし"}）。`,
          );
        }
        const mComp = compileGraphText(mText, {
          ...mLoaders,
          basePath: targetAbs,
          ...(ov.clip ? { clip: ov.clip } : {}),
          ...(effVariant ? { variant: effVariant } : {}),
          ...(effDirInfo.direction ? { direction: effDirInfo.direction } : {}),
          ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
        });
        if (!mComp.graph) {
          throw new Error(`${targetAbs} (${mName}) の検証失敗:\n${formatIssues(mComp.issues)}`);
        }
        variantLintIgnores.push(mComp.graph.lintIgnore);
        for (const iss of mComp.issues) {
          if (iss.severity === "warning") pushUniqueWarning(sheetWarnings, `${stem}[${mName}]: ${iss.code}: ${iss.message}`);
        }
        const mRen = renderGraph(mComp.graph);
        for (const rw of mRen.diagnostics.warnings) {
          pushUniqueWarning(sheetWarnings, `${stem}[${mName}]: ${rw.code}: ${rw.message}`);
        }
        motionMap[mName] = {
          frames: mRen.frames,
          source: relSrc,
          ...(ov.clip ? { clipUsed: ov.clip } : {}),
          flipX: effDirInfo.autoFlipX,
        };
      }
    }
    if (vName && !primaryProbe && matchedMotionVariantCount === 0) {
      throw new Error(`指定された variant "${vName}" がどのモーション入力グラフにも存在しません。`);
    }

    const res = assembleRpgMakerSvActor(motionMap, {
      ...(config.cellSize !== undefined ? { cellSize: config.cellSize } : {}),
      ...(config.scale !== undefined ? { scale: config.scale } : {}),
      ...(config.flipX !== undefined ? { flipX: config.flipX } : {}),
      ...(config.flipEscapeFallback !== undefined ? { flipEscapeFallback: config.flipEscapeFallback } : {}),
      ...(config.align ? { align: config.align } : {}),
      ...(fallbackInput ? { fallback: fallbackInput } : {}),
    });
    for (const rw of res.warnings) pushUniqueWarning(sheetWarnings, rw);
    allJobWarnings.push(...sheetWarnings);

    // 全バリアントが揃うまでメモリにステージし、途中バリアント失敗時の部分書き込みを防ぐ
    stagedWrites.push({ path: pngPath, data: encodePng(res.buffer.width, res.buffer.height, res.buffer.rgba) });
    const normalPngPath = config.hd2dChannels ? join(outDir, `${stem}.normal.png`) : undefined;
    const emissivePngPath = config.hd2dChannels ? join(outDir, `${stem}.emissive.png`) : undefined;
    const specularPngPath = config.hd2dChannels ? join(outDir, `${stem}.specular.png`) : undefined;
    let hasEmissivePixels: boolean | undefined;
    const sharedLintIgnore = intersectLintIgnore(variantLintIgnores);
    if (config.hd2dChannels && normalPngPath && emissivePngPath && specularPngPath) {
      const ch = extractHd2dChannels(res.buffer);
      const audit = analyzeHd2dChannels(res.buffer, ch.normal, ch.emissive, ch.specular, {
        ...(sharedLintIgnore ? { lintIgnore: sharedLintIgnore } : {}),
      });
      hasEmissivePixels = audit.emissivePixels > 0;
      for (const w of audit.warnings) {
        const msg = `${stem}: ${w.code}: ${w.message}`;
        pushUniqueWarning(sheetWarnings, msg);
        pushUniqueWarning(allJobWarnings, msg);
      }
      stagedWrites.push(
        { path: normalPngPath, data: encodePng(ch.normal.width, ch.normal.height, ch.normal.rgba) },
        { path: emissivePngPath, data: encodePng(ch.emissive.width, ch.emissive.height, ch.emissive.rgba) },
        { path: specularPngPath, data: encodePng(ch.specular.width, ch.specular.height, ch.specular.rgba) },
      );
      if (hd2dContactPath) {
        const { sheet: hd2dSheet } = buildHd2dChannelsContactSheet(res.buffer, ch, stem, "dark", audit);
        stagedWrites.push({ path: hd2dContactPath, data: encodePng(hd2dSheet.width, hd2dSheet.height, hd2dSheet.rgba) });
      }
    }
    if (contactDarkPath && contactLightPath) {
      const darkBuf = buildRpgMakerSvActorContactSheet(res, pngFileName, "dark", sheetWarnings);
      const lightBuf = buildRpgMakerSvActorContactSheet(res, pngFileName, "light", sheetWarnings);
      stagedWrites.push(
        { path: contactDarkPath, data: encodePng(darkBuf.width, darkBuf.height, darkBuf.rgba) },
        { path: contactLightPath, data: encodePng(lightBuf.width, lightBuf.height, lightBuf.rgba) },
      );
    }

    const doc = {
      version: 1,
      generator: "pxgraph",
      engine: "RPG Maker MZ",
      kind: "sv-actor",
      folder: "img/sv_actors/",
      file: pngFileName,
      ...(normalPngPath
        ? {
            hd2dChannels: {
              normal: basename(normalPngPath),
              emissive: basename(emissivePngPath!),
              specular: basename(specularPngPath!),
            },
          }
        : {}),
      ...(vName ? { variant: vName } : {}),
      grid: [RPGMAKER_SV_COLS, RPGMAKER_SV_ROWS],
      motionCount: RPGMAKER_SV_MOTIONS.length,
      sheetSize: [res.buffer.width, res.buffer.height],
      cellSize: res.cellSize,
      explicitCount: res.explicitCount,
      fallbackCount: res.fallbackCount,
      placements: res.placements,
      warnings: sheetWarnings,
      ...(contactDarkPath ? { contactDark: basename(contactDarkPath) } : {}),
      ...(contactLightPath ? { contactLight: basename(contactLightPath) } : {}),
      ...(hd2dContactPath ? { hd2dContact: basename(hd2dContactPath) } : {}),
    };
    stagedWrites.push({ path: jsonPath, data: JSON.stringify(doc, null, 2) + "\n" });

    sheets.push({
      name: stem,
      ...(vName ? { variant: vName } : {}),
      pngPath,
      ...(normalPngPath ? { normalPngPath } : {}),
      ...(emissivePngPath ? { emissivePngPath } : {}),
      ...(specularPngPath ? { specularPngPath } : {}),
      jsonPath,
      ...(contactDarkPath ? { contactDarkPath } : {}),
      ...(contactLightPath ? { contactLightPath } : {}),
      ...(hd2dContactPath ? { hd2dContactPath } : {}),
      ...(hasEmissivePixels !== undefined ? { hasEmissivePixels } : {}),
      width: res.buffer.width,
      height: res.buffer.height,
      cellSize: res.cellSize,
      explicitCount: res.explicitCount,
      fallbackCount: res.fallbackCount,
      warnings: sheetWarnings,
    });
  }

  if (config.strict && allJobWarnings.length > 0) {
    throw new Error(
      `警告 ${allJobWarnings.length} 件が発生したため書き込みを中断しました（--strict）:\n${allJobWarnings.map((w) => `  - ${w}`).join("\n")}`,
    );
  }
  stageAndCommitFilesAtomic(stagedWrites, protectedInputs, "rpgmaker-sv-actor");

  return {
    name: cleanBaseName,
    sheets,
    warnings: allJobWarnings,
  };
}

function parseCellSizeArg(raw: string): number | [number, number] | null {
  const s = raw.trim().toLowerCase();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return Number.isInteger(n) && n >= 1 && n <= 512 ? n : null;
  }
  const m = s.match(/^(\d+)x(\d+)$/);
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 512 || h > 512) return null;
  return [w, h];
}

export function parseRpgMakerSvCellSizeJson(v: JsonValue | undefined, label: string): number | readonly [number, number] | undefined {
  if (v === undefined) return undefined;
  if (typeof v === "number") {
    if (!Number.isInteger(v) || v < 1 || v > 512) {
      throw new Error(`${label} は 1〜512 の整数または [w, h] 配列で指定してください。`);
    }
    return v;
  }
  if (Array.isArray(v) && v.length === 2 && typeof v[0] === "number" && typeof v[1] === "number") {
    const [w, h] = v;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 512 || h > 512) {
      throw new Error(`${label} は 1〜512 の正の整数 [w, h] で指定してください。`);
    }
    return [w, h] as const;
  }
  throw new Error(`${label} は 1〜512 の整数または [w, h] 配列で指定してください。`);
}

export function cmdRpgMakerSvActor(args: string[]): number {
  let configPath: string | undefined;
  let cliFile: string | undefined;
  let cliName: string | undefined;
  let cliOutDir: string | undefined;
  let cliCellSize: number | [number, number] | undefined;
  let cliScale: number | undefined;
  let cliDirection: Direction4 | undefined;
  let cliFlipX: boolean | undefined;
  let cliFlipEscapeFallback: boolean | undefined;
  let cliAlign: RpgMakerCellAlign | undefined;
  let cliVariant: string | undefined;
  let cliVariants: string[] | undefined;
  let cliAllVariants = false;
  let cliNameTemplate: string | undefined;
  let cliLook: LookPreset | undefined;
  let cliHd2dChannels = false;
  let cliReportDir: string | undefined;
  let cliNoContact = false;
  const cliMotions: Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionOverrideConfig>> = Object.create(
    null,
  ) as Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionOverrideConfig>>;
  let hasCliMotions = false;
  let strict = false;
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--config") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --config: 設定ファイルパスを指定してください。\n  修正方法: --config sv-actor.rpgmaker.json\n");
        return 1;
      }
      configPath = v;
    } else if (a === "--name") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --name: 出力ファイル名を指定してください。\n  修正方法: --name Actor1_1\n");
        return 1;
      }
      cliName = v;
    } else if (a === "--out" || a === "-o") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] ${a}: 出力フォルダを指定してください。\n  修正方法: ${a} img/sv_actors\n`);
        return 1;
      }
      cliOutDir = v;
    } else if (a === "--cell-size") {
      const v = readNextOptionValue(args, ++i);
      const parsed = v ? parseCellSizeArg(v) : null;
      if (!parsed) {
        process.stderr.write(`ERROR [E_CLI] --cell-size: "${v ?? ""}" は無効です。\n  修正方法: 64 または 64x64 の形式で 1〜512 を指定する。\n`);
        return 1;
      }
      cliCellSize = parsed;
    } else if (a === "--scale") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write(`ERROR [E_CLI] --scale: "${raw ?? ""}" は無効です（1〜16 の整数）。\n  修正方法: --scale 2\n`);
        return 1;
      }
      cliScale = n;
    } else if (a === "--direction" || a === "--dir") {
      const v = readNextOptionValue(args, ++i);
      if (!v || !(VALID_DIRECTIONS as readonly string[]).includes(v)) {
        process.stderr.write(`ERROR [E_CLI] ${a}: "${v ?? ""}" は無効です。\n  修正方法: down / left / right / up のいずれかを指定する（MZ SV 既定は left）。\n`);
        return 1;
      }
      cliDirection = v as Direction4;
    } else if (a === "--flip-x") {
      cliFlipX = true;
    } else if (a === "--no-flip-x") {
      cliFlipX = false;
    } else if (a === "--no-flip-escape") {
      cliFlipEscapeFallback = false;
    } else if (a === "--align") {
      const v = readNextOptionValue(args, ++i);
      if (!v || !(VALID_ALIGNS as readonly string[]).includes(v)) {
        process.stderr.write(`ERROR [E_CLI] --align: "${v ?? ""}" は無効です。\n  修正方法: bottom-center / center / top-left のいずれかを指定する。\n`);
        return 1;
      }
      cliAlign = v as RpgMakerCellAlign;
    } else if (a === "--variant") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --variant: バリアント名を指定してください。\n  修正方法: --variant paladin\n");
        return 1;
      }
      cliVariant = v;
    } else if (a === "--variants") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --variants: カンマ区切りでバリアント名一覧を指定してください。\n  修正方法: --variants actor1,actor2,actor3\n");
        return 1;
      }
      const parts = v.split(",").map((s) => s.trim());
      if (parts.length === 0 || parts.some((s) => s.length === 0)) {
        process.stderr.write(
          `ERROR [E_CLI] --variants: 空のバリアント名が含まれています（"${v}"）。\n  修正方法: --variants actor1,actor2 のように空要素なしで指定してください。\n`,
        );
        return 1;
      }
      cliVariants = parts;
    } else if (a === "--name-template") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write('ERROR [E_CLI] --name-template: 出力ファイル名テンプレートを指定してください。\n  修正方法: --name-template "{variant}" または "HD2D_Actor{index1}"\n');
        return 1;
      }
      cliNameTemplate = v;
    } else if (a === "--all-variants") {
      cliAllVariants = true;
    } else if (a === "--look") {
      const v = readNextOptionValue(args, ++i);
      if (!v || !isLookPreset(v)) {
        const cand = v ? suggest(v, LOOK_PRESETS) : null;
        process.stderr.write(
          `ERROR [E_CLI] --look: 未対応のルック "${v ?? ""}" です。\n  修正方法: ${cand ? `--look ${cand}` : `指定可能: ${LOOK_PRESETS.join(", ")}`}\n`,
        );
        return 1;
      }
      cliLook = v;
    } else if (a === "--motion") {
      const v = readNextOptionValue(args, ++i);
      const eq = v ? v.indexOf("=") : -1;
      if (!v || eq <= 0) {
        process.stderr.write("ERROR [E_CLI] --motion: <motion>=<clip|file> 形式で指定してください。\n  修正方法: --motion swing=attack または --motion dead=ko.px.json\n");
        return 1;
      }
      const mName = v.slice(0, eq).trim();
      const target = v.slice(eq + 1).trim();
      if (!isRpgMakerSvMotionName(mName)) {
        const cand = suggest(mName, RPGMAKER_SV_MOTION_NAMES);
        process.stderr.write(
          `ERROR [E_CLI] --motion: 未知の SV モーション "${mName}" です。\n  修正方法: ${cand ? `"${cand}" の打ち間違いですか？` : RPGMAKER_SV_MOTION_NAMES.join(", ")}\n`,
        );
        return 1;
      }
      if (!target) {
        process.stderr.write(`ERROR [E_CLI] --motion: "${mName}=" の右辺が空です。\n  修正方法: クリップ名または .px.json / .png パスを指定する。\n`);
        return 1;
      }
      const lowerTarget = target.toLowerCase();
      if (lowerTarget.endsWith(".px.json") || lowerTarget.endsWith(".png") || target.includes("/") || target.includes("\\")) {
        cliMotions[mName] = { file: resolve(target) };
      } else {
        cliMotions[mName] = { clip: target };
      }
      hasCliMotions = true;
    } else if (a === "--hd2d-channels") {
      cliHd2dChannels = true;
    } else if (a === "--report-dir") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --report-dir: 分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir reports/sv_actors\n");
        return 1;
      }
      cliReportDir = v;
    } else if (a === "--no-contact") {
      cliNoContact = true;
    } else if (a === "--strict") {
      strict = true;
    } else if (a === "--json") {
      asJson = true;
    } else if (a.startsWith("-")) {
      process.stderr.write(`ERROR [E_CLI] rpgmaker-sv-actor: 不明なオプション "${a}" です。\n  修正方法: pxgraph --help でオプションを確認する。\n`);
      return 1;
    } else {
      if (cliFile) {
        process.stderr.write(`ERROR [E_CLI] rpgmaker-sv-actor: ベースグラフは 1 ファイルのみ指定してください（余分: "${a}"）。\n  修正方法: 別モーションを別ファイルから割り当てる場合は --motion <name>=<file> を使用してください。\n`);
        return 1;
      }
      cliFile = a;
    }
  }

  let job: RpgMakerSvActorJobConfig;
  try {
    if (configPath) {
      const absCfg = resolve(configPath);
      if (!existsSync(absCfg)) throw new Error(`設定ファイル "${configPath}" が見つかりません。`);
      const parsed = parseJson(readFileSync(absCfg, "utf8"));
      if (!parsed.value || !isObj(parsed.value)) throw new Error(`${configPath}: JSON オブジェクトで記述してください。`);
      const root = parsed.value;
      const cfgDir = dirname(absCfg);
      const cfgFileRaw = parseNonEmptyStringField(root.file, `${configPath}.file`);
      const cfgName = parseNonEmptyStringField(root.name ?? root.atlas, `${configPath}.name`);
      const cfgOut = parseNonEmptyStringField(root.out, `${configPath}.out`);
      const cfgCellSize = parseRpgMakerSvCellSizeJson(root.cellSize, `${configPath}.cellSize`);
      const cfgScale = parseIntField(root.scale, `${configPath}.scale`, 1, 16);
      const cfgDirVal = parseNonEmptyStringField(root.direction, `${configPath}.direction`);
      if (cfgDirVal && !(VALID_DIRECTIONS as readonly string[]).includes(cfgDirVal)) {
        throw new Error(`${configPath}.direction "${cfgDirVal}" は無効です（down / left / right / up）。`);
      }
      const cfgFlipX = parseBoolField(root.flipX, `${configPath}.flipX`);
      const cfgFlipEscape = parseBoolField(root.flipEscapeFallback, `${configPath}.flipEscapeFallback`);
      const cfgAlign = parseNonEmptyStringField(root.align, `${configPath}.align`);
      if (cfgAlign && !(VALID_ALIGNS as readonly string[]).includes(cfgAlign)) {
        throw new Error(`${configPath}.align "${cfgAlign}" は無効です（bottom-center / center / top-left）。`);
      }
      const cfgVariant = parseNonEmptyStringField(root.variant, `${configPath}.variant`);
      let cfgVariants: string[] | undefined;
      if (root.variants !== undefined) {
        if (!Array.isArray(root.variants) || root.variants.length === 0 || !root.variants.every((x) => typeof x === "string" && x.trim().length > 0)) {
          throw new Error(`${configPath}.variants は 1 件以上の非空文字列配列で指定してください。`);
        }
        cfgVariants = (root.variants as string[]).map((s) => s.trim());
      }
      if (cfgVariant && cfgVariants) {
        throw new Error(`${configPath}: variant と variants は同時に指定できません。複数バリアントは variants のみ指定してください。`);
      }
      const cfgAllVariants = parseBoolField(root.allVariants, `${configPath}.allVariants`);
      const cfgNameTemplate = parseNonEmptyStringField(root.nameTemplate, `${configPath}.nameTemplate`);
      const cfgReportDir = parseNonEmptyStringField(root.reportDir, `${configPath}.reportDir`);
      const cfgNoContact = parseBoolField(root.noContact, `${configPath}.noContact`) === true || parseBoolField(root.contact, `${configPath}.contact`) === false;
      const cfgLook = parseNonEmptyStringField(root.look, `${configPath}.look`);
      if (cfgLook && !isLookPreset(cfgLook)) {
        throw new Error(`${configPath}.look "${cfgLook}" は無効です。`);
      }
      let cfgMotions: Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionOverrideConfig>> | undefined;
      if (root.motions !== undefined) {
        if (!isObj(root.motions)) throw new Error(`${configPath}.motions はオブジェクトで指定してください。`);
        cfgMotions = parseRpgMakerSvActorMotionsObj(root.motions, cfgDir, `${configPath}.motions`);
      }
      const mergedMotions =
        cfgMotions || hasCliMotions ? { ...(cfgMotions ?? {}), ...(hasCliMotions ? cliMotions : {}) } : undefined;

      const effFile = cliFile ? resolve(cliFile) : cfgFileRaw ? resolveMaybeRel(cfgFileRaw, cfgDir) : undefined;
      const effCellSize = cliCellSize ?? cfgCellSize;
      const effScale = cliScale ?? cfgScale;
      const effFlipX = cliFlipX ?? cfgFlipX;
      const effFlipEscape = cliFlipEscapeFallback ?? cfgFlipEscape;
      const effDirection = cliDirection ?? (cfgDirVal as Direction4 | undefined);
      const effAlign = cliAlign ?? (cfgAlign as RpgMakerCellAlign | undefined);
      const effVariants = cliVariants ?? (cliVariant || cliAllVariants ? undefined : cfgVariants);
      // CLI の --all-variants / --variants は config 側の単一 variant より優先する
      const effVariant = cliVariant ?? (cliAllVariants || effVariants ? undefined : cfgVariant);
      const effAllVariants = cliVariant || effVariants ? false : cliAllVariants || Boolean(cfgAllVariants);
      const effNameTemplate = cliNameTemplate ?? cfgNameTemplate;
      const effLook = cliLook ?? (cfgLook as LookPreset | undefined);
      job = {
        name: cliName ?? cfgName ?? (effFile ? stripExt(effFile) : "Actor1_1"),
        outDir: cliOutDir ? resolve(cliOutDir) : cfgOut ? resolveMaybeRel(cfgOut, cfgDir) : resolve("out/rpgmaker-sv-actors"),
        baseDir: cfgDir,
        configFilePath: absCfg,
        ...(effFile ? { file: effFile } : {}),
        ...(mergedMotions ? { motions: mergedMotions } : {}),
        ...(effCellSize !== undefined ? { cellSize: effCellSize } : {}),
        ...(effScale !== undefined ? { scale: effScale } : {}),
        ...(effDirection ? { direction: effDirection } : {}),
        ...(effFlipX !== undefined ? { flipX: effFlipX } : {}),
        ...(effFlipEscape !== undefined ? { flipEscapeFallback: effFlipEscape } : {}),
        ...(effAlign ? { align: effAlign } : {}),
        ...(effVariant ? { variant: effVariant } : {}),
        ...(effVariants ? { variants: effVariants } : {}),
        allVariants: effAllVariants,
        ...(effNameTemplate ? { nameTemplate: effNameTemplate } : {}),
        ...(effLook ? { lookOverride: effLook } : {}),
        ...(cliHd2dChannels || parseBoolField(root.hd2dChannels, `${configPath}.hd2dChannels`) ? { hd2dChannels: true } : {}),
        ...(cliReportDir ? { reportDir: resolve(cliReportDir) } : cfgReportDir ? { reportDir: resolveMaybeRel(cfgReportDir, cfgDir) } : {}),
        ...(cliNoContact || cfgNoContact ? { noContact: true } : {}),
      };
    } else {
      if (!cliFile && !hasCliMotions) {
        process.stderr.write(
          "ERROR [E_CLI] rpgmaker-sv-actor: 入力グラフまたは --config を指定してください。\n  修正方法: pxgraph rpgmaker-sv-actor <actor.px.json> [--cell-size 64] [--name Actor1_1] [--out img/sv_actors] の形式で指定する。\n",
        );
        return 1;
      }
      job = {
        name: cliName ?? (cliFile ? stripExt(cliFile) : "Actor1_1"),
        outDir: resolve(cliOutDir ?? "out/rpgmaker-sv-actors"),
        baseDir: process.cwd(),
        ...(cliFile ? { file: resolve(cliFile) } : {}),
        ...(hasCliMotions ? { motions: cliMotions } : {}),
        ...(cliCellSize !== undefined ? { cellSize: cliCellSize } : {}),
        ...(cliScale !== undefined ? { scale: cliScale } : {}),
        ...(cliDirection ? { direction: cliDirection } : {}),
        ...(cliFlipX !== undefined ? { flipX: cliFlipX } : {}),
        ...(cliFlipEscapeFallback !== undefined ? { flipEscapeFallback: cliFlipEscapeFallback } : {}),
        ...(cliAlign ? { align: cliAlign } : {}),
        ...(cliVariant ? { variant: cliVariant } : {}),
        ...(cliVariants ? { variants: cliVariants } : {}),
        allVariants: cliAllVariants,
        ...(cliNameTemplate ? { nameTemplate: cliNameTemplate } : {}),
        ...(cliLook ? { lookOverride: cliLook } : {}),
        ...(cliHd2dChannels ? { hd2dChannels: true } : {}),
        ...(cliReportDir ? { reportDir: resolve(cliReportDir) } : {}),
        ...(cliNoContact ? { noContact: true } : {}),
      };
    }
  } catch (err) {
    process.stderr.write(
      `ERROR [E_RPGMAKER] rpgmaker-sv-actor: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 設定またはオプションを確認してください。\n`,
    );
    return 1;
  }

  const startedAt = Date.now();
  try {
    const out = runRpgMakerSvActorJob(job);
    if (asJson) {
      process.stdout.write(JSON.stringify({ ok: !strict || out.warnings.length === 0, ...out, elapsedMs: Date.now() - startedAt }, null, 2) + "\n");
    } else {
      for (const s of out.sheets) {
        process.stdout.write(
          `[MZ SV-ACTOR] ${s.pngPath} (${s.width}x${s.height}, cell=${s.cellSize[0]}x${s.cellSize[1]}, explicit=${s.explicitCount}/18, fallback=${s.fallbackCount})\n` +
            (s.contactDarkPath ? `  確認シート(暗): ${s.contactDarkPath}\n` : "") +
            (s.contactLightPath ? `  確認シート(明): ${s.contactLightPath}\n` : "") +
            (s.hd2dContactPath ? `  4ch 確認シート: ${s.hd2dContactPath}\n` : ""),
        );
      }
      for (const w of out.warnings) process.stderr.write(`WARN [W_RPGMAKER] ${w}\n`);
      process.stdout.write(`所要時間: ${Date.now() - startedAt}ms\n`);
    }
    if (strict && out.warnings.length > 0) {
      if (!asJson) {
        process.stderr.write(
          `ERROR [E_STRICT] rpgmaker-sv-actor: --strict モードで警告 ${out.warnings.length} 件が発生しました。\n  修正方法: 未定義モーションを補うか、--strict を外して再実行してください。\n`,
        );
      }
      return 1;
    }
    return 0;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_RPGMAKER] rpgmaker-sv-actor: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 入力グラフ・--cell-size・--motion 指定を確認してください。\n`,
    );
    return 1;
  }
}
