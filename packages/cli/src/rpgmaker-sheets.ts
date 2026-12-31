// Phase 31: RPG ツクール MZ Tier 2 シートパッカー CLI
// - `pxgraph rpgmaker-chars`: 8 キャラまとめシート（12×8 コマ、`!` オブジェクト対応）
// - `pxgraph rpgmaker-icons`: IconSet.png パッカー（横 16 列、32px 既定、既存 IconSet 追記対応）
// - `pxgraph rpgmaker-faces`: img/faces/ パッカー（4×2 = 576×288px @ 144px、clip/variant 展開対応）

import {
  LOOK_PRESETS,
  PixelBuffer,
  RPGMAKER_ICON_COLS,
  RPGMAKER_ICON_SIZES,
  RPGMAKER_TILE_SIZES,
  analyzeHd2dChannels,
  assembleRpgMakerCharacterSheet8,
  assembleRpgMakerFaces,
  assembleRpgMakerIconSet,
  compileGraphText,
  extractHd2dChannels,
  isLookPreset,
  isRpgMakerIconSize,
  isRpgMakerTileSize,
  parseJson,
  parseRpgMakerHexColor,
  renderGraph,
  resolveRpgMakerChar8FileName,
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
  type RpgMakerChar8Result,
  type RpgMakerChar8SlotInput,
  type RpgMakerFaceSlotInput,
  type RpgMakerFacesResult,
  type RpgMakerIconInput,
  type RpgMakerIconSetResult,
  type RpgMakerIconSize,
  type RpgMakerObjectAnimation,
  type RpgMakerTileSize,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { intersectLintIgnore, normalizePathKey, stageAndCommitFilesAtomic } from "./build-cache";
import { SheetCanvas, THEMES, buildHd2dChannelsContactSheet, type SheetTheme } from "./contact";
import { formatIssues } from "./format";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { expandGraphPaths } from "./pack";
import { decodePng, encodePng } from "./png";
import { renderRpgMaker4DirFrames, selectRpgMakerWalkClip } from "./rpgmaker";

const VALID_ALIGNS: readonly RpgMakerCellAlign[] = ["center", "bottom-center", "top-left"];
const VALID_OBJ_ANIMS: readonly RpgMakerObjectAnimation[] = ["loop", "step4"];

const EMERALD_DARK: Rgba = [72, 214, 148, 255];
const EMERALD_LIGHT: Rgba = [20, 128, 82, 255];
const AMBER_DARK: Rgba = [245, 180, 65, 255];
const AMBER_LIGHT: Rgba = [176, 98, 12, 255];
const CYAN_DARK: Rgba = [72, 232, 255, 255];
const CYAN_LIGHT: Rgba = [24, 108, 184, 255];

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function stripExt(filePath: string): string {
  const base = basename(filePath);
  if (base.endsWith(".px.json")) return base.slice(0, -".px.json".length);
  if (base.endsWith(".json")) return base.slice(0, -".json".length);
  return base;
}

function makeImageLoader(graphPath: string): ImageLoader {
  const baseDir = dirname(resolve(graphPath));
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
    try {
      return decodePng(readFileSync(full));
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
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
      throw new Error(`${label}: 出力ファイル "${abs}" が入力・設定ファイルと同一パスになるため上書きを拒否しました。別の --out または --name を指定してください。`);
    }
    if (seenOut.has(key)) {
      throw new Error(`${label}: 出力ファイル "${abs}" が重複しています。`);
    }
    seenOut.add(key);
  }
}

/**
 * `directions` 配列を持たないキャラグラフが `walk_down` / `walk_side` / `walk_up` 等の
 * 方向別クリップ名を持つ場合（例: `knight-clips.px.json`）、それらを実 4 方向フレームとして描画する。
 */
export function renderRpgMakerDirectionalClips(
  text: string,
  absPath: string,
  graph: CompiledGraph,
  opts: { variant?: string; lookOverride?: LookPreset } = {},
): { frames: Partial<Record<Direction4, PixelBuffer[]>>; warnings: string[]; clipUsed: string } | null {
  if (graph.clips.size < 2) return null;
  const clipNames = [...graph.clips.keys()];
  const matchClip = (patterns: readonly string[]): string | undefined => {
    for (const pat of patterns) {
      const hit = clipNames.find((c) => c.toLowerCase().includes(pat));
      if (hit) return hit;
    }
    return undefined;
  };
  const downClip = matchClip(["walk_down", "down"]);
  const leftClip = matchClip(["walk_left", "left"]);
  const rightClip = matchClip(["walk_right", "right", "walk_side", "side"]);
  const upClip = matchClip(["walk_up", "up"]);

  const matchedDistinct = new Set([downClip, leftClip, rightClip, upClip].filter(Boolean));
  if (matchedDistinct.size < 2) return null;

  const loader = makeImageLoader(absPath);
  const styleLoader = makeStyleLoader(absPath);
  const graphLoader = makeGraphLoader(absPath);
  const cache = new Map<string, PixelBuffer[]>();
  const warnings: string[] = [];

  const renderOneClip = (cName: string): PixelBuffer[] => {
    const cached = cache.get(cName);
    if (cached) return cached;
    const c = compileGraphText(text, {
      loadImage: loader,
      loadStyle: styleLoader,
      loadGraph: graphLoader,
      basePath: absPath,
      clip: cName,
      ...(opts.variant ? { variant: opts.variant } : {}),
      ...(opts.lookOverride ? { lookOverride: opts.lookOverride } : {}),
    });
    if (!c.graph) {
      throw new Error(`${absPath} (${cName}) の検証失敗:\n${formatIssues(c.issues)}`);
    }
    for (const iss of c.issues) {
      if (iss.severity === "warning") warnings.push(`[${cName}] ${iss.code}: ${iss.message}`);
    }
    const r = renderGraph(c.graph);
    for (const w of r.diagnostics.warnings) {
      warnings.push(`[${cName}] ${w.code}: ${w.message}`);
    }
    cache.set(cName, r.frames);
    return r.frames;
  };

  const frames: Partial<Record<Direction4, PixelBuffer[]>> = {};
  if (downClip) frames.down = renderOneClip(downClip);
  if (leftClip) frames.left = renderOneClip(leftClip);
  if (rightClip) frames.right = renderOneClip(rightClip);
  if (upClip) frames.up = renderOneClip(upClip);
  return {
    frames,
    warnings,
    clipUsed: [downClip, leftClip, rightClip, upClip].filter(Boolean).join("+"),
  };
}

function downsampleInteger(buf: PixelBuffer, div: number): PixelBuffer {
  if (div <= 1) return buf;
  const w = Math.max(1, Math.ceil(buf.width / div));
  const h = Math.max(1, Math.ceil(buf.height / div));
  const out = new PixelBuffer(w, h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(buf.height - 1, y * div);
    for (let x = 0; x < w; x++) {
      const sx = Math.min(buf.width - 1, x * div);
      const sp = (sy * buf.width + sx) * 4;
      const dp = (y * w + x) * 4;
      out.rgba[dp] = buf.rgba[sp]!;
      out.rgba[dp + 1] = buf.rgba[sp + 1]!;
      out.rgba[dp + 2] = buf.rgba[sp + 2]!;
      out.rgba[dp + 3] = buf.rgba[sp + 3]!;
    }
  }
  return out;
}

function cropBuffer(src: PixelBuffer, sx: number, sy: number, w: number, h: number): PixelBuffer {
  const out = new PixelBuffer(w, h);
  for (let y = 0; y < h; y++) {
    const srcY = sy + y;
    if (srcY < 0 || srcY >= src.height) continue;
    for (let x = 0; x < w; x++) {
      const srcX = sx + x;
      if (srcX < 0 || srcX >= src.width) continue;
      const sp = (srcY * src.width + srcX) * 4;
      const dp = (y * w + x) * 4;
      out.rgba[dp] = src.rgba[sp]!;
      out.rgba[dp + 1] = src.rgba[sp + 1]!;
      out.rgba[dp + 2] = src.rgba[sp + 2]!;
      out.rgba[dp + 3] = src.rgba[sp + 3]!;
    }
  }
  return out;
}

function sanitizeLabel(text: string, maxLen: number): string {
  const clean = text.toUpperCase().replace(/[^A-Z0-9_\-. :/#+!$]/g, " ").trim();
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

function sheetCanvasToBuffer(sc: SheetCanvas): PixelBuffer {
  const buf = new PixelBuffer(sc.width, sc.height);
  buf.rgba.set(sc.rgba);
  return buf;
}

// ---------------------------------------------------------------------------
// 1. 8 キャラまとめシート (`pxgraph rpgmaker-chars` / `kind: "rpgmaker-characters"`)
// ---------------------------------------------------------------------------

export interface RpgMakerCharEntryConfig {
  readonly file: string;
  readonly name?: string;
  readonly slot?: number;
  readonly variant?: string;
  readonly allVariants?: boolean;
  readonly clip?: string;
  readonly scale?: number;
  readonly objectAnimation?: RpgMakerObjectAnimation;
}

export interface RpgMakerCharsJobConfig {
  readonly name: string;
  readonly outDir: string;
  readonly baseDir: string;
  readonly entries: readonly RpgMakerCharEntryConfig[];
  readonly object?: boolean;
  readonly objectAnimation?: RpgMakerObjectAnimation;
  readonly tileSize?: RpgMakerTileSize;
  readonly scale?: number;
  readonly clip?: string;
  readonly allVariants?: boolean;
  readonly lookOverride?: LookPreset;
  readonly configFilePath?: string;
  readonly hd2dChannels?: boolean;
  readonly reportDir?: string;
  readonly noContact?: boolean;
  readonly strict?: boolean;
}

export interface RpgMakerCharsJobOutput {
  readonly name: string;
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
  readonly objectCharacter: boolean;
  readonly slotCount: number;
  readonly warnings: readonly string[];
}

export function parseRpgMakerCharEntries(raw: JsonValue | undefined, baseDir: string, ctx: string): RpgMakerCharEntryConfig[] {
  if (!Array.isArray(raw)) {
    throw new Error(`${ctx}: 配列で指定してください。`);
  }
  const out: RpgMakerCharEntryConfig[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (typeof item === "string") {
      out.push({ file: resolveMaybeRel(item, baseDir) });
      continue;
    }
    if (!isObj(item)) {
      throw new Error(`${ctx}[${i}]: 文字列パスまたはオブジェクトで指定してください。`);
    }
    if (typeof item.file !== "string" || !item.file.trim()) {
      throw new Error(`${ctx}[${i}].file: グラフファイルパスを指定してください。`);
    }
    const slot = parseIntField(item.slot, `${ctx}[${i}].slot`, 0, 7);
    const scale = parseIntField(item.scale, `${ctx}[${i}].scale`, 1, 16);
    if (item.allVariants !== undefined && typeof item.allVariants !== "boolean") {
      throw new Error(`${ctx}[${i}].allVariants: true / false で指定してください。`);
    }
    let objectAnimation: RpgMakerObjectAnimation | undefined;
    if (item.objectAnimation !== undefined) {
      if (typeof item.objectAnimation !== "string" || !(VALID_OBJ_ANIMS as readonly string[]).includes(item.objectAnimation)) {
        throw new Error(`${ctx}[${i}].objectAnimation: loop / step4 のいずれかを指定してください。`);
      }
      objectAnimation = item.objectAnimation as RpgMakerObjectAnimation;
    }
    out.push({
      file: resolveMaybeRel(item.file, baseDir),
      ...(typeof item.name === "string" && item.name.trim() ? { name: item.name.trim() } : {}),
      ...(slot !== undefined ? { slot } : {}),
      ...(typeof item.variant === "string" && item.variant.trim() ? { variant: item.variant.trim() } : {}),
      ...(item.allVariants !== undefined ? { allVariants: item.allVariants } : {}),
      ...(typeof item.clip === "string" && item.clip.trim() ? { clip: item.clip.trim() } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(objectAnimation ? { objectAnimation } : {}),
    });
  }
  return out;
}

export function collectRpgMakerCharInputPaths(entries: readonly RpgMakerCharEntryConfig[]): string[] {
  const out: string[] = [];
  for (const e of entries) out.push(resolve(e.file));
  return out;
}

/** 8 キャラまとめシートの確認シート（暗・明）を描画する。 */
export function buildRpgMakerChar8ContactSheet(
  res: RpgMakerChar8Result,
  fileName: string,
  themeName: SheetTheme,
  allWarnings?: readonly string[],
): PixelBuffer {
  const theme = THEMES[themeName];
  const isLight = themeName === "light";
  const accentOk = isLight ? EMERALD_LIGHT : EMERALD_DARK;
  const accentWarn = isLight ? AMBER_LIGHT : AMBER_DARK;
  const accentFrame = isLight ? CYAN_LIGHT : CYAN_DARK;

  const pad = 16;
  const headerH = 42;
  const gap = 20;
  const sheetDiv = res.buffer.width > 640 || res.buffer.height > 480 ? 2 : 1;
  const viewSheet = downsampleInteger(res.buffer, sheetDiv);
  const [cellW, cellH] = res.cellSize;

  // 右側スロット一覧（最大 8 行、各行に 4 方向プレビュー + ラベル）
  const previewScale = cellW <= 24 ? 1 : 1;
  const previewDiv = cellW > 48 || cellH > 48 ? 2 : 1;
  const pvW = Math.max(12, Math.ceil(cellW / previewDiv)) * previewScale;
  const pvH = Math.max(12, Math.ceil(cellH / previewDiv)) * previewScale;
  const stripW = pvW * 4 + 6;
  const rowH = Math.max(pvH + 8, 28);
  const rightPanelW = Math.max(250, stripW + 170);
  const rightPanelH = Math.max(60, res.placements.length * rowH + 18);

  const totalW = pad * 2 + viewSheet.width + gap + rightPanelW;
  const totalH = pad * 2 + headerH + Math.max(viewSheet.height + 16, rightPanelH);
  const sc = new SheetCanvas(totalW, totalH, theme.bg);

  // ヘッダー
  const title = `${sanitizeLabel(fileName, 26)}  MZ 8-CHAR (12X8)`;
  sc.drawText(pad, pad, title, theme.text, 2);
  const sub = `${res.buffer.width}X${res.buffer.height}PX  CELL:${cellW}X${cellH}  SLOTS:${res.placements.length}/8${res.objectCharacter ? "  !OBJECT" : ""}`;
  sc.drawText(pad, pad + 18, sub, theme.subText, 1);

  // 状態バッジ（コンパイル・描画・組み立てすべての警告合計を反映）
  const warnCount = allWarnings ? allWarnings.length : res.warnings.length;
  const badgeColor = warnCount > 0 ? accentWarn : accentOk;
  const badgeText = warnCount > 0 ? `WARN:${warnCount}` : "OK";
  const badgeW = badgeText.length * 6 + 14;
  sc.strokeRect(totalW - pad - badgeW, pad, badgeW, 18, badgeColor);
  sc.drawText(totalW - pad - badgeW + 7, pad + 5, badgeText, badgeColor, 1);

  // 左: 12×8 フルシート + 8 スロット枠線
  const bodyY = pad + headerH;
  sc.drawText(pad, bodyY, `1. CHARACTER SHEET${sheetDiv > 1 ? ` (1/${sheetDiv}X)` : " (1X)"}`, accentFrame, 1);
  const sheetY = bodyY + 14;
  sc.fillChecker(pad, sheetY, viewSheet.width, viewSheet.height, 8, theme.checkerA, theme.checkerB);
  sc.blitScaled(viewSheet, pad, sheetY, 1);
  sc.strokeRect(pad, sheetY, viewSheet.width, viewSheet.height, theme.border);

  // 8 スロットのグリッド境界＋スロット番号描画
  const slotViewW = Math.floor(viewSheet.width / 4);
  const slotViewH = Math.floor(viewSheet.height / 2);
  const occupiedSlots = new Set(res.placements.map((p) => p.slotIndex));
  for (let s = 0; s < 8; s++) {
    const sx = pad + (s % 4) * slotViewW;
    const sy = sheetY + Math.floor(s / 4) * slotViewH;
    sc.strokeRect(sx, sy, slotViewW, slotViewH, occupiedSlots.has(s) ? accentFrame : theme.border);
    sc.drawText(sx + 3, sy + 3, `#${s}`, occupiedSlots.has(s) ? accentFrame : theme.subText, 1);
  }

  // 右: スロット詳細（4 方向の代表フレームを横並び表示）
  const rightX = pad + viewSheet.width + gap;
  sc.drawText(rightX, bodyY, "2. SLOTS (D / L / R / U)", accentOk, 1);
  let curY = sheetY;
  for (const pl of res.placements) {
    const [bx, by] = pl.pixelRect;
    // 各行の中央コマ（col=1: 待機ポーズ）を切り出して 4 方向プレビュー
    for (let dirRow = 0; dirRow < 4; dirRow++) {
      const rawCell = cropBuffer(res.buffer, bx + cellW, by + dirRow * cellH, cellW, cellH);
      const pv = downsampleInteger(rawCell, previewDiv);
      const px = rightX + dirRow * (pvW + 2);
      sc.fillChecker(px, curY, pv.width, pv.height, 4, theme.checkerA, theme.checkerB);
      sc.blitScaled(pv, px, curY, 1);
      sc.strokeRect(px, curY, pv.width, pv.height, theme.border);
    }
    const textX = rightX + stripW + 8;
    const modeTag = pl.native4Dir ? "4DIR" : pl.objectAnimation ? pl.objectAnimation.toUpperCase() : "1DIR";
    sc.drawText(textX, curY + 2, `#${pl.slotIndex} ${sanitizeLabel(pl.name, 20)}`, theme.text, 1);
    sc.drawText(textX, curY + 13, `${modeTag} ${pl.scale}X ${pl.sourceCellSize[0]}X${pl.sourceCellSize[1]}`, theme.subText, 1);
    curY += rowH;
  }

  return sheetCanvasToBuffer(sc);
}

/** `pxgraph rpgmaker-chars` / `build kind:"rpgmaker-characters"` 共通実行本体。 */
export function runRpgMakerCharsJob(config: RpgMakerCharsJobConfig): RpgMakerCharsJobOutput {
  const effectiveObject = Boolean(config.object) || config.objectAnimation !== undefined || config.name.trim().startsWith("!");
  const pngFileName = resolveRpgMakerChar8FileName(config.name, effectiveObject);
  const outDir = resolve(config.outDir);
  const metaDir = config.reportDir ? resolve(config.reportDir) : outDir;
  const writeContact = !config.noContact;
  const metaStem = pngFileName.replace(/^!+/, "").replace(/\.png$/i, "");
  const pngPath = join(outDir, pngFileName);
  const jsonPath = join(metaDir, `${metaStem}.rpgmaker.json`);
  const contactDarkPath = writeContact ? join(metaDir, `${metaStem}.sim.contact.png`) : undefined;
  const contactLightPath = writeContact ? join(metaDir, `${metaStem}.sim.contact.light.png`) : undefined;

  const protectedInputs: string[] = [];
  if (config.configFilePath) protectedInputs.push(resolve(config.configFilePath));

  const warnings: string[] = [];
  const slotInputs: RpgMakerChar8SlotInput[] = [];
  const slotLintIgnores: Array<readonly string[] | undefined> = [];

  for (const entry of config.entries) {
    const absPath = resolve(entry.file);
    if (!existsSync(absPath)) {
      throw new Error(`入力グラフ "${entry.file}" が見つかりません。`);
    }
    const expandedFiles = statSync(absPath).isDirectory() ? expandGraphPaths([absPath]) : [absPath];
    let seqIdx = 0;
    for (const graphFile of expandedFiles) {
      protectedInputs.push(resolve(graphFile));
      const text = readFileSync(graphFile, "utf8");
      const loader = makeImageLoader(graphFile);
      const styleLoader = makeStyleLoader(graphFile);
      const graphLoader = makeGraphLoader(graphFile);
      const probe = compileGraphText(text, {
        loadImage: loader,
        loadStyle: styleLoader,
        loadGraph: graphLoader,
        basePath: graphFile,
        ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
      });
      if (!probe.graph) {
        throw new Error(`${graphFile} の検証失敗:\n${formatIssues(probe.issues)}`);
      }
      const expandVariants = entry.allVariants ?? (entry.variant ? false : Boolean(config.allVariants));
      const variantList: Array<string | undefined> = entry.variant
        ? [entry.variant]
        : expandVariants && probe.graph.variants.size > 0
          ? [...probe.graph.variants.keys()]
          : [undefined];

      const useExactEntryName = Boolean(entry.name) && expandedFiles.length === 1 && variantList.length === 1;
      const baseStem = entry.name && expandedFiles.length === 1 ? entry.name : stripExt(graphFile);
      const relSource = relative(config.baseDir, graphFile).replace(/\\/g, "/");

      for (const vName of variantList) {
        const slotName = useExactEntryName ? entry.name! : vName ? `${baseStem}_${vName}` : baseStem;
        const vCompile = vName
          ? compileGraphText(text, {
              loadImage: loader,
              loadStyle: styleLoader,
              loadGraph: graphLoader,
              basePath: graphFile,
              variant: vName,
              ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
            })
          : probe;
        if (!vCompile.graph) {
          throw new Error(`${graphFile} (${vName ?? "default"}) の検証失敗:\n${formatIssues(vCompile.issues)}`);
        }
        const vGraph = vCompile.graph;
        slotLintIgnores.push(vGraph.lintIgnore);
        const explicitClip = entry.clip ?? config.clip;
        const effectiveSlot = entry.slot !== undefined ? entry.slot + seqIdx : undefined;
        seqIdx++;

        const effObjAnim = entry.objectAnimation ?? config.objectAnimation;
        const dir4 =
          effObjAnim !== "step4" && vGraph.directions && vGraph.directions.length > 0
            ? renderRpgMaker4DirFrames(text, graphFile, vGraph, {
                ...(vName ? { variant: vName } : {}),
                ...(explicitClip ? { clip: explicitClip } : {}),
                ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
              })
            : null;
        if (dir4) {
          warnings.push(...dir4.warnings.map((w) => `${slotName}: ${w}`));
          slotInputs.push({
            name: slotName,
            source: relSource,
            ...(effectiveSlot !== undefined ? { slot: effectiveSlot } : {}),
            ...(entry.scale !== undefined ? { scale: entry.scale } : {}),
            frames4Dir: dir4.frames,
            ...(dir4.clipUsed ? { clipUsed: dir4.clipUsed } : {}),
          });
          continue;
        }

        // directions 配列がなくても walk_down / walk_side / walk_up 等の方向別クリップを持つ場合は実 4 方向化
        const dirClips =
          !effectiveObject && effObjAnim !== "step4" && !explicitClip
            ? renderRpgMakerDirectionalClips(text, graphFile, vGraph, {
                ...(vName ? { variant: vName } : {}),
                ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
              })
            : null;
        if (dirClips) {
          warnings.push(...dirClips.warnings.map((w) => `${slotName}: ${w}`));
          slotInputs.push({
            name: slotName,
            source: relSource,
            ...(effectiveSlot !== undefined ? { slot: effectiveSlot } : {}),
            ...(entry.scale !== undefined ? { scale: entry.scale } : {}),
            frames4Dir: dirClips.frames,
            clipUsed: dirClips.clipUsed,
          });
          continue;
        }

        const chosenClip = selectRpgMakerWalkClip(vGraph, explicitClip);
        const c = chosenClip
          ? compileGraphText(text, {
              loadImage: loader,
              loadStyle: styleLoader,
              loadGraph: graphLoader,
              basePath: graphFile,
              ...(vName ? { variant: vName } : {}),
              clip: chosenClip,
              ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
            })
          : vCompile;
        if (!c.graph) {
          throw new Error(`${graphFile} (${chosenClip ?? "default"}) の検証失敗:\n${formatIssues(c.issues)}`);
        }
        for (const iss of c.issues) {
          if (iss.severity === "warning") warnings.push(`${slotName}: ${iss.code}: ${iss.message}`);
        }
        const r = renderGraph(c.graph);
        for (const w of r.diagnostics.warnings) {
          warnings.push(`${slotName}: ${w.code}: ${w.message}`);
        }
        slotInputs.push({
          name: slotName,
          source: relSource,
          ...(effectiveSlot !== undefined ? { slot: effectiveSlot } : {}),
          ...(entry.scale !== undefined ? { scale: entry.scale } : {}),
          frames: r.frames,
          ...(entry.objectAnimation ? { objectAnimation: entry.objectAnimation } : {}),
          ...(chosenClip ? { clipUsed: chosenClip } : {}),
        });
      }
    }
  }

  const normalPngPath = config.hd2dChannels ? pngPath.replace(/\.png$/i, ".normal.png") : undefined;
  const emissivePngPath = config.hd2dChannels ? pngPath.replace(/\.png$/i, ".emissive.png") : undefined;
  const specularPngPath = config.hd2dChannels ? pngPath.replace(/\.png$/i, ".specular.png") : undefined;
  const hd2dContactPath = config.hd2dChannels && writeContact ? join(metaDir, `${metaStem}.hd2d.contact.png`) : undefined;
  const plannedOut = [
    pngPath,
    jsonPath,
    ...(contactDarkPath ? [contactDarkPath] : []),
    ...(contactLightPath ? [contactLightPath] : []),
    ...(normalPngPath ? [normalPngPath, emissivePngPath!, specularPngPath!] : []),
    ...(hd2dContactPath ? [hd2dContactPath] : []),
  ];
  assertNoOutputCollisions(plannedOut, protectedInputs, "rpgmaker-chars");

  const res = assembleRpgMakerCharacterSheet8(slotInputs, {
    ...(effectiveObject ? { object: true } : {}),
    ...(config.objectAnimation ? { objectAnimation: config.objectAnimation } : {}),
    ...(config.tileSize !== undefined ? { tileSize: config.tileSize } : {}),
    ...(config.scale !== undefined ? { scale: config.scale } : {}),
  });
  warnings.push(...res.warnings);

  const plannedWrites: Array<{ path: string; data: string | Uint8Array }> = [
    { path: pngPath, data: encodePng(res.buffer.width, res.buffer.height, res.buffer.rgba) },
  ];
  let hasEmissivePixels: boolean | undefined;
  const sharedLintIgnore = intersectLintIgnore(slotLintIgnores);
  if (config.hd2dChannels && normalPngPath && emissivePngPath && specularPngPath) {
    const ch = extractHd2dChannels(res.buffer);
    const audit = analyzeHd2dChannels(res.buffer, ch.normal, ch.emissive, ch.specular, {
      ...(sharedLintIgnore ? { lintIgnore: sharedLintIgnore } : {}),
    });
    hasEmissivePixels = audit.emissivePixels > 0;
    for (const w of audit.warnings) warnings.push(`${w.code}: ${w.message}`);
    plannedWrites.push(
      { path: normalPngPath, data: encodePng(ch.normal.width, ch.normal.height, ch.normal.rgba) },
      { path: emissivePngPath, data: encodePng(ch.emissive.width, ch.emissive.height, ch.emissive.rgba) },
      { path: specularPngPath, data: encodePng(ch.specular.width, ch.specular.height, ch.specular.rgba) },
    );
    if (hd2dContactPath) {
      const { sheet: hd2dSheet } = buildHd2dChannelsContactSheet(res.buffer, ch, pngFileName, "dark", audit);
      plannedWrites.push({ path: hd2dContactPath, data: encodePng(hd2dSheet.width, hd2dSheet.height, hd2dSheet.rgba) });
    }
  }
  if (config.strict && warnings.length > 0) {
    throw new Error(`警告 ${warnings.length} 件が発生したため書き込みを中断しました（--strict）:\n${warnings.map((w) => `  - ${w}`).join("\n")}`);
  }
  if (contactDarkPath && contactLightPath) {
    const darkBuf = buildRpgMakerChar8ContactSheet(res, pngFileName, "dark", warnings);
    const lightBuf = buildRpgMakerChar8ContactSheet(res, pngFileName, "light", warnings);
    plannedWrites.push(
      { path: contactDarkPath, data: encodePng(darkBuf.width, darkBuf.height, darkBuf.rgba) },
      { path: contactLightPath, data: encodePng(lightBuf.width, lightBuf.height, lightBuf.rgba) },
    );
  }

  const doc = {
    version: 1,
    generator: "pxgraph",
    engine: "RPG Maker MZ",
    kind: "character-sheet-8",
    folder: "img/characters/",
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
    singleCharacterPrefix: false,
    objectCharacter: res.objectCharacter,
    grid: [12, 8],
    characterGrid: [4, 2],
    sheetSize: [res.buffer.width, res.buffer.height],
    cellSize: res.cellSize,
    walkPattern: [0, 1, 2, 1],
    placements: res.placements,
    warnings,
    ...(contactDarkPath ? { contactDark: basename(contactDarkPath) } : {}),
    ...(contactLightPath ? { contactLight: basename(contactLightPath) } : {}),
    ...(hd2dContactPath ? { hd2dContact: basename(hd2dContactPath) } : {}),
    note: res.objectCharacter
      ? "先頭 '!' 付き 8 オブジェクトまとめシート（12×8 コマ・6px 上シフト無効・茂み半透明無効）です。"
      : "RPG ツクール MZ 標準の 8 キャラまとめシート（4×2 体 = 12×8 コマ、'$' なし）です。",
  };
  plannedWrites.push({ path: jsonPath, data: JSON.stringify(doc, null, 2) + "\n" });
  stageAndCommitFilesAtomic(plannedWrites, protectedInputs, "rpgmaker-chars");

  return {
    name: metaStem,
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
    objectCharacter: res.objectCharacter,
    slotCount: res.placements.length,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 2. IconSet.png パッカー (`pxgraph rpgmaker-icons` / `kind: "rpgmaker-icons"`)
// ---------------------------------------------------------------------------

export interface RpgMakerIconEntryConfig {
  readonly file: string;
  readonly name?: string;
  readonly index?: number;
  readonly variant?: string;
  readonly allVariants?: boolean;
  readonly clip?: string;
  readonly frame?: number;
  readonly scale?: number;
  readonly align?: RpgMakerCellAlign;
}

export interface RpgMakerIconsJobConfig {
  readonly name: string;
  readonly outDir: string;
  readonly baseDir: string;
  readonly entries: readonly RpgMakerIconEntryConfig[];
  readonly iconSize?: RpgMakerIconSize;
  readonly basePngPath?: string;
  readonly allowOverwriteBase?: boolean;
  readonly reserveZero?: boolean;
  readonly startIndex?: number;
  readonly scale?: number;
  readonly align?: RpgMakerCellAlign;
  readonly clip?: string;
  readonly allVariants?: boolean;
  readonly lookOverride?: LookPreset;
  readonly configFilePath?: string;
  readonly reportDir?: string;
  readonly noContact?: boolean;
  readonly strict?: boolean;
}

export interface RpgMakerIconsJobOutput {
  readonly name: string;
  readonly pngPath: string;
  readonly jsonPath: string;
  readonly contactDarkPath?: string;
  readonly contactLightPath?: string;
  readonly width: number;
  readonly height: number;
  readonly iconSize: RpgMakerIconSize;
  readonly rows: number;
  readonly iconCount: number;
  readonly indexByName: Readonly<Record<string, number>>;
  readonly warnings: readonly string[];
}

export function parseRpgMakerIconEntries(raw: JsonValue | undefined, baseDir: string, ctx: string): RpgMakerIconEntryConfig[] {
  if (!Array.isArray(raw)) {
    throw new Error(`${ctx}: 配列で指定してください。`);
  }
  const out: RpgMakerIconEntryConfig[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (typeof item === "string") {
      out.push({ file: resolveMaybeRel(item, baseDir) });
      continue;
    }
    if (!isObj(item)) {
      throw new Error(`${ctx}[${i}]: 文字列パスまたはオブジェクトで指定してください。`);
    }
    if (typeof item.file !== "string" || !item.file.trim()) {
      throw new Error(`${ctx}[${i}].file: グラフファイルパスを指定してください。`);
    }
    const index = parseIntField(item.index, `${ctx}[${i}].index`, 0, 4095);
    const frame = parseIntField(item.frame, `${ctx}[${i}].frame`, 0, 10000);
    const scale = parseIntField(item.scale, `${ctx}[${i}].scale`, 1, 16);
    if (item.allVariants !== undefined && typeof item.allVariants !== "boolean") {
      throw new Error(`${ctx}[${i}].allVariants: true / false で指定してください。`);
    }
    let align: RpgMakerCellAlign | undefined;
    if (item.align !== undefined) {
      if (typeof item.align !== "string" || !(VALID_ALIGNS as readonly string[]).includes(item.align)) {
        throw new Error(`${ctx}[${i}].align: center / bottom-center / top-left のいずれかを指定してください。`);
      }
      align = item.align as RpgMakerCellAlign;
    }
    out.push({
      file: resolveMaybeRel(item.file, baseDir),
      ...(typeof item.name === "string" && item.name.trim() ? { name: item.name.trim() } : {}),
      ...(index !== undefined ? { index } : {}),
      ...(typeof item.variant === "string" && item.variant.trim() ? { variant: item.variant.trim() } : {}),
      ...(item.allVariants !== undefined ? { allVariants: item.allVariants } : {}),
      ...(typeof item.clip === "string" && item.clip.trim() ? { clip: item.clip.trim() } : {}),
      ...(frame !== undefined ? { frame } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(align ? { align } : {}),
    });
  }
  return out;
}

export function collectRpgMakerIconInputPaths(config: { entries: readonly RpgMakerIconEntryConfig[]; basePngPath?: string }): string[] {
  const out: string[] = [];
  for (const e of config.entries) out.push(resolve(e.file));
  if (config.basePngPath) out.push(resolve(config.basePngPath));
  return out;
}

/** IconSet.png のインデックス番号付き確認シート（暗・明）を描画する。 */
export function buildRpgMakerIconSetContactSheet(
  res: RpgMakerIconSetResult,
  fileName: string,
  themeName: SheetTheme,
  allWarnings?: readonly string[],
): PixelBuffer {
  const theme = THEMES[themeName];
  const isLight = themeName === "light";
  const accentOk = isLight ? EMERALD_LIGHT : EMERALD_DARK;
  const accentWarn = isLight ? AMBER_LIGHT : AMBER_DARK;
  const accentFrame = isLight ? CYAN_LIGHT : CYAN_DARK;

  const pad = 16;
  const headerH = 42;
  const gap = 16;
  const iconSize = res.iconSize;
  const viewScale = iconSize <= 32 && res.rows <= 8 ? 2 : 1;
  const cellDraw = iconSize * viewScale;
  const labelH = 11;
  const cellStepX = cellDraw + 2;
  const cellStepY = cellDraw + labelH + 2;

  // 表示する行は最大 12 行（新規配置行がある場合は配置先頭行から優先表示する）
  const maxShownRows = 12;
  let startRow = 0;
  if (res.rows > maxShownRows) {
    if (res.placements.length > 0) {
      const firstPlacedRow = Math.min(...res.placements.map((p) => p.row));
      startRow = Math.min(firstPlacedRow, res.rows - maxShownRows);
    } else {
      startRow = res.rows - maxShownRows;
    }
  }
  const shownRows = Math.min(maxShownRows, res.rows - startRow);

  const gridW = RPGMAKER_ICON_COLS * cellStepX + 2;
  const gridH = shownRows * cellStepY + 2;

  const maxLegend = 32;
  const shownLegend = res.placements.slice(0, maxLegend);
  const legendCols = 4;
  const legendRows = Math.max(1, Math.ceil(shownLegend.length / legendCols));
  const legendH = 18 + legendRows * 13 + (res.placements.length > maxLegend ? 13 : 0);

  const totalW = Math.max(540, pad * 2 + gridW);
  const totalH = pad * 2 + headerH + 14 + gridH + gap + legendH;
  const sc = new SheetCanvas(totalW, totalH, theme.bg);

  // ヘッダー
  sc.drawText(pad, pad, `${sanitizeLabel(fileName, 24)}  MZ ICONSET`, theme.text, 2);
  const baseTag = res.baseRows > 0 ? `  BASE:${res.baseRows}ROWS` : "";
  sc.drawText(
    pad,
    pad + 18,
    `${res.buffer.width}X${res.buffer.height}PX  ICON:${iconSize}PX  ROWS:${res.rows}  ADDED:${res.placements.length}${baseTag}`,
    theme.subText,
    1,
  );

  const warnCount = allWarnings ? allWarnings.length : res.warnings.length;
  const badgeColor = warnCount > 0 ? accentWarn : accentOk;
  const badgeText = warnCount > 0 ? `WARN:${warnCount}` : "OK";
  const badgeW = badgeText.length * 6 + 14;
  sc.strokeRect(totalW - pad - badgeW, pad, badgeW, 18, badgeColor);
  sc.drawText(totalW - pad - badgeW + 7, pad + 5, badgeText, badgeColor, 1);

  const bodyY = pad + headerH;
  const endRow = startRow + shownRows - 1;
  sc.drawText(
    pad,
    bodyY,
    `1. ICON GRID (${viewScale}X${res.rows > maxShownRows ? `, ROWS ${startRow}..${endRow}` : ""})`,
    accentFrame,
    1,
  );

  const gridTop = bodyY + 14;
  const addedIndices = new Set(res.placements.map((p) => p.index));

  for (let r = 0; r < shownRows; r++) {
    const absRow = startRow + r;
    for (let c = 0; c < RPGMAKER_ICON_COLS; c++) {
      const idx = absRow * RPGMAKER_ICON_COLS + c;
      const gx = pad + 1 + c * cellStepX;
      const gy = gridTop + 1 + r * cellStepY;
      sc.fillChecker(gx, gy, cellDraw, cellDraw, Math.max(4, Math.floor(cellDraw / 4)), theme.checkerA, theme.checkerB);
      const cellBuf = cropBuffer(res.buffer, c * iconSize, absRow * iconSize, iconSize, iconSize);
      sc.blitScaled(cellBuf, gx, gy, viewScale);
      const isAdded = addedIndices.has(idx);
      sc.strokeRect(gx, gy, cellDraw, cellDraw, isAdded ? accentFrame : theme.border);
      sc.drawText(gx + 2, gy + cellDraw + 2, String(idx), isAdded ? accentFrame : theme.subText, 1);
    }
  }

  // 凡例（名前 → インデックス）
  const legY = gridTop + gridH + gap;
  sc.drawText(pad, legY, "2. ICON INDEX MAP", accentOk, 1);
  const colW = Math.floor((totalW - pad * 2) / legendCols);
  for (let i = 0; i < shownLegend.length; i++) {
    const pl = shownLegend[i]!;
    const lc = i % legendCols;
    const lr = Math.floor(i / legendCols);
    const lx = pad + lc * colW;
    const ly = legY + 14 + lr * 13;
    sc.drawText(lx, ly, `#${pl.index} ${sanitizeLabel(pl.name, 16)}`, theme.text, 1);
  }
  if (res.placements.length > maxLegend) {
    sc.drawText(pad, legY + 14 + legendRows * 13, `+${res.placements.length - maxLegend} MORE ICONS (SEE .ICONSET.JSON)`, theme.subText, 1);
  }

  return sheetCanvasToBuffer(sc);
}

/** `pxgraph rpgmaker-icons` / `build kind:"rpgmaker-icons"` 共通実行本体。 */
export function runRpgMakerIconsJob(config: RpgMakerIconsJobConfig): RpgMakerIconsJobOutput {
  const cleanName = validateRpgMakerFileStem(config.name || "IconSet", "IconSet のファイル名（--name / atlas）");
  const outDir = resolve(config.outDir);
  const metaDir = config.reportDir ? resolve(config.reportDir) : outDir;
  const writeContact = !config.noContact;
  const pngFileName = `${cleanName}.png`;
  const pngPath = join(outDir, pngFileName);
  const jsonPath = join(metaDir, `${cleanName}.iconset.json`);
  const contactDarkPath = writeContact ? join(metaDir, `${cleanName}.contact.png`) : undefined;
  const contactLightPath = writeContact ? join(metaDir, `${cleanName}.contact.light.png`) : undefined;

  const protectedInputs: string[] = [];
  if (config.configFilePath) protectedInputs.push(resolve(config.configFilePath));

  let baseSheet: PixelBuffer | undefined;
  if (config.basePngPath) {
    const absBase = resolve(config.basePngPath);
    if (absBase === resolve(pngPath)) {
      throw new Error(
        `ベース IconSet PNG（${absBase}）と出力先（${pngPath}）が同一ファイルです。再ビルドのたびにアイコンが重複追記されるため、ベース画像は別の元ファイル（例: base/IconSet.base.png）として保管してください。`,
      );
    }
    protectedInputs.push(absBase);
    if (!existsSync(absBase)) {
      throw new Error(`ベース IconSet PNG "${config.basePngPath}" が見つかりません。`);
    }
    const decoded = decodePng(readFileSync(absBase));
    baseSheet = new PixelBuffer(decoded.width, decoded.height);
    baseSheet.rgba.set(decoded.rgba);
  }

  const warnings: string[] = [];
  const iconInputs: RpgMakerIconInput[] = [];

  for (const entry of config.entries) {
    const absPath = resolve(entry.file);
    if (!existsSync(absPath)) {
      throw new Error(`入力グラフ "${entry.file}" が見つかりません。`);
    }
    const expandedFiles = statSync(absPath).isDirectory() ? expandGraphPaths([absPath]) : [absPath];
    let seqIdx = 0;
    for (const graphFile of expandedFiles) {
      protectedInputs.push(resolve(graphFile));
      const text = readFileSync(graphFile, "utf8");
      const loader = makeImageLoader(graphFile);
      const styleLoader = makeStyleLoader(graphFile);
      const graphLoader = makeGraphLoader(graphFile);
      const probe = compileGraphText(text, {
        loadImage: loader,
        loadStyle: styleLoader,
        loadGraph: graphLoader,
        basePath: graphFile,
        ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
      });
      if (!probe.graph) {
        throw new Error(`${graphFile} の検証失敗:\n${formatIssues(probe.issues)}`);
      }
      const expandVariants = entry.allVariants ?? (entry.variant ? false : Boolean(config.allVariants));
      const variantList: Array<string | undefined> = entry.variant
        ? [entry.variant]
        : expandVariants && probe.graph.variants.size > 0
          ? [...probe.graph.variants.keys()]
          : [undefined];

      const useExactEntryName = Boolean(entry.name) && expandedFiles.length === 1 && variantList.length === 1;
      const baseStem = entry.name && expandedFiles.length === 1 ? entry.name : stripExt(graphFile);
      const relSource = relative(config.baseDir, graphFile).replace(/\\/g, "/");
      const effectiveClip = entry.clip ?? config.clip;

      for (const vName of variantList) {
        const iconName = useExactEntryName ? entry.name! : vName ? `${baseStem}_${vName}` : baseStem;
        const c =
          vName || effectiveClip
            ? compileGraphText(text, {
                loadImage: loader,
                loadStyle: styleLoader,
                loadGraph: graphLoader,
                basePath: graphFile,
                ...(vName ? { variant: vName } : {}),
                ...(effectiveClip ? { clip: effectiveClip } : {}),
                ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
              })
            : probe;
        if (!c.graph) {
          throw new Error(`${graphFile} (${vName ?? "default"}) の検証失敗:\n${formatIssues(c.issues)}`);
        }
        for (const iss of c.issues) {
          if (iss.severity === "warning") warnings.push(`${iconName}: ${iss.code}: ${iss.message}`);
        }
        const r = renderGraph(c.graph);
        for (const w of r.diagnostics.warnings) {
          if (w.code !== "W_CLIPPED" && w.code !== "W_DOUBLE_OUTLINE") {
            warnings.push(`${iconName}: ${w.code}: ${w.message}`);
          }
        }
        const reqFrame = entry.frame ?? 0;
        if (reqFrame < 0 || reqFrame >= r.frames.length) {
          warnings.push(`${iconName}: 指定フレーム ${reqFrame} がフレーム数（${r.frames.length}）の範囲外のため、端フレームへクランプしました。`);
        }
        const fIdx = Math.min(r.frames.length - 1, Math.max(0, reqFrame));
        const buf = r.frames[fIdx];
        if (!buf) throw new Error(`${iconName}: フレーム ${fIdx} が存在しません。`);
        iconInputs.push({
          name: iconName,
          source: relSource,
          buffer: buf,
          ...(entry.index !== undefined ? { index: entry.index + seqIdx } : {}),
          ...(entry.scale !== undefined ? { scale: entry.scale } : {}),
          ...(entry.align ? { align: entry.align } : {}),
        });
        seqIdx++;
      }
    }
  }

  assertNoOutputCollisions(
    [pngPath, jsonPath, ...(contactDarkPath ? [contactDarkPath] : []), ...(contactLightPath ? [contactLightPath] : [])],
    protectedInputs,
    "rpgmaker-icons",
  );

  const res = assembleRpgMakerIconSet(iconInputs, {
    ...(config.iconSize !== undefined ? { iconSize: config.iconSize } : {}),
    ...(baseSheet ? { baseSheet } : {}),
    ...(config.allowOverwriteBase ? { allowOverwriteBase: true } : {}),
    ...(config.reserveZero !== undefined ? { reserveZero: config.reserveZero } : {}),
    ...(config.startIndex !== undefined ? { startIndex: config.startIndex } : {}),
    ...(config.scale !== undefined ? { defaultScale: config.scale } : {}),
    ...(config.align ? { align: config.align } : {}),
  });
  warnings.push(...res.warnings);

  mkdirSync(outDir, { recursive: true });
  mkdirSync(metaDir, { recursive: true });
  writeFileSync(pngPath, encodePng(res.buffer.width, res.buffer.height, res.buffer.rgba));
  if (contactDarkPath && contactLightPath) {
    const darkBuf = buildRpgMakerIconSetContactSheet(res, pngFileName, "dark", warnings);
    const lightBuf = buildRpgMakerIconSetContactSheet(res, pngFileName, "light", warnings);
    writeFileSync(contactDarkPath, encodePng(darkBuf.width, darkBuf.height, darkBuf.rgba));
    writeFileSync(contactLightPath, encodePng(lightBuf.width, lightBuf.height, lightBuf.rgba));
  }

  const doc = {
    version: 1,
    generator: "pxgraph",
    engine: "RPG Maker MZ",
    kind: "iconset",
    folder: "img/system/",
    file: pngFileName,
    iconSize: res.iconSize,
    columns: res.columns,
    rows: res.rows,
    baseRows: res.baseRows,
    sheetSize: [res.buffer.width, res.buffer.height],
    indexByName: res.indexByName,
    placements: res.placements,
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
    iconSize: res.iconSize,
    rows: res.rows,
    iconCount: res.placements.length,
    indexByName: res.indexByName,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 3. 顔グラフィック パッカー (`pxgraph rpgmaker-faces` / `kind: "rpgmaker-faces"`)
// ---------------------------------------------------------------------------

export interface RpgMakerFaceEntryConfig {
  readonly file: string;
  readonly name?: string;
  readonly slot?: number;
  readonly variant?: string;
  readonly allVariants?: boolean;
  readonly clip?: string;
  readonly allClips?: boolean;
  readonly frame?: number;
  readonly scale?: number;
  readonly align?: RpgMakerCellAlign;
  readonly bgColor?: string;
}

export interface RpgMakerFacesJobConfig {
  readonly name: string;
  readonly outDir: string;
  readonly baseDir: string;
  readonly entries: readonly RpgMakerFaceEntryConfig[];
  readonly faceSize?: number;
  readonly scale?: number;
  readonly align?: RpgMakerCellAlign;
  readonly bgColor?: string;
  readonly clip?: string;
  readonly allClips?: boolean;
  readonly allVariants?: boolean;
  readonly frame?: number;
  readonly lookOverride?: LookPreset;
  readonly configFilePath?: string;
  readonly reportDir?: string;
  readonly noContact?: boolean;
  readonly strict?: boolean;
}

export interface RpgMakerFacesJobOutput {
  readonly name: string;
  readonly pngPath: string;
  readonly jsonPath: string;
  readonly contactDarkPath?: string;
  readonly contactLightPath?: string;
  readonly width: number;
  readonly height: number;
  readonly faceSize: number;
  readonly slotCount: number;
  readonly warnings: readonly string[];
}

export function parseRpgMakerFaceEntries(raw: JsonValue | undefined, baseDir: string, ctx: string): RpgMakerFaceEntryConfig[] {
  if (!Array.isArray(raw)) {
    throw new Error(`${ctx}: 配列で指定してください。`);
  }
  const out: RpgMakerFaceEntryConfig[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (typeof item === "string") {
      out.push({ file: resolveMaybeRel(item, baseDir) });
      continue;
    }
    if (!isObj(item)) {
      throw new Error(`${ctx}[${i}]: 文字列パスまたはオブジェクトで指定してください。`);
    }
    if (typeof item.file !== "string" || !item.file.trim()) {
      throw new Error(`${ctx}[${i}].file: グラフファイルパスを指定してください。`);
    }
    const slot = parseIntField(item.slot, `${ctx}[${i}].slot`, 0, 7);
    const frame = parseIntField(item.frame, `${ctx}[${i}].frame`, 0, 10000);
    const scale = parseIntField(item.scale, `${ctx}[${i}].scale`, 1, 16);
    if (item.allVariants !== undefined && typeof item.allVariants !== "boolean") {
      throw new Error(`${ctx}[${i}].allVariants: true / false で指定してください。`);
    }
    if (item.allClips !== undefined && typeof item.allClips !== "boolean") {
      throw new Error(`${ctx}[${i}].allClips: true / false で指定してください。`);
    }
    let align: RpgMakerCellAlign | undefined;
    if (item.align !== undefined) {
      if (typeof item.align !== "string" || !(VALID_ALIGNS as readonly string[]).includes(item.align)) {
        throw new Error(`${ctx}[${i}].align: bottom-center / center / top-left のいずれかを指定してください。`);
      }
      align = item.align as RpgMakerCellAlign;
    }
    if (item.bgColor !== undefined) {
      if (typeof item.bgColor !== "string" || !parseRpgMakerHexColor(item.bgColor)) {
        throw new Error(`${ctx}[${i}].bgColor: "#RRGGBB" 形式で指定してください（指定値: ${String(item.bgColor)}）。`);
      }
    }
    out.push({
      file: resolveMaybeRel(item.file, baseDir),
      ...(typeof item.name === "string" && item.name.trim() ? { name: item.name.trim() } : {}),
      ...(slot !== undefined ? { slot } : {}),
      ...(typeof item.variant === "string" && item.variant.trim() ? { variant: item.variant.trim() } : {}),
      ...(item.allVariants !== undefined ? { allVariants: item.allVariants } : {}),
      ...(typeof item.clip === "string" && item.clip.trim() ? { clip: item.clip.trim() } : {}),
      ...(item.allClips !== undefined ? { allClips: item.allClips } : {}),
      ...(frame !== undefined ? { frame } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(align ? { align } : {}),
      ...(typeof item.bgColor === "string" ? { bgColor: item.bgColor } : {}),
    });
  }
  return out;
}

export function collectRpgMakerFaceInputPaths(entries: readonly RpgMakerFaceEntryConfig[]): string[] {
  const out: string[] = [];
  for (const e of entries) out.push(resolve(e.file));
  return out;
}

/** 顔グラフィックシート（576×288）＋ MZ メッセージウィンドウ風プレビュー確認シート（暗・明）を描画する。 */
export function buildRpgMakerFacesContactSheet(
  res: RpgMakerFacesResult,
  fileName: string,
  themeName: SheetTheme,
  allWarnings?: readonly string[],
): PixelBuffer {
  const theme = THEMES[themeName];
  const isLight = themeName === "light";
  const accentOk = isLight ? EMERALD_LIGHT : EMERALD_DARK;
  const accentWarn = isLight ? AMBER_LIGHT : AMBER_DARK;
  const accentFrame = isLight ? CYAN_LIGHT : CYAN_DARK;

  const pad = 16;
  const headerH = 42;
  const gap = 20;
  const sheetDiv = res.buffer.width > 576 || res.buffer.height > 288 ? 2 : 1;
  const viewSheet = downsampleInteger(res.buffer, sheetDiv);
  const slotView = Math.floor(res.faceSize / sheetDiv);

  // MZ メッセージウィンドウ風プレビュー（右側、小 faceSize 時もテキスト 4 行が収まる最小高さを確保）
  const msgFaceSize = Math.min(144, res.faceSize);
  const msgDiv = res.faceSize > 144 ? Math.ceil(res.faceSize / 144) : 1;
  const msgW = Math.max(320, msgFaceSize + 190);
  const msgH = Math.max(msgFaceSize + 24, 96);
  const legendH = 14 + res.placements.length * 13;

  const totalW = pad * 2 + viewSheet.width + gap + msgW;
  const totalH = pad * 2 + headerH + 14 + Math.max(viewSheet.height + 16, msgH + 16 + legendH);
  const sc = new SheetCanvas(totalW, totalH, theme.bg);

  // ヘッダー
  sc.drawText(pad, pad, `${sanitizeLabel(fileName, 24)}  MZ FACES (4X2)`, theme.text, 2);
  sc.drawText(
    pad,
    pad + 18,
    `${res.buffer.width}X${res.buffer.height}PX  FACE:${res.faceSize}PX  SLOTS:${res.placements.length}/8`,
    theme.subText,
    1,
  );

  const warnCount = allWarnings ? allWarnings.length : res.warnings.length;
  const badgeColor = warnCount > 0 ? accentWarn : accentOk;
  const badgeText = warnCount > 0 ? `WARN:${warnCount}` : "OK";
  const badgeW = badgeText.length * 6 + 14;
  sc.strokeRect(totalW - pad - badgeW, pad, badgeW, 18, badgeColor);
  sc.drawText(totalW - pad - badgeW + 7, pad + 5, badgeText, badgeColor, 1);

  const bodyY = pad + headerH;
  sc.drawText(pad, bodyY, `1. FACE SHEET${sheetDiv > 1 ? ` (1/${sheetDiv}X)` : " (1X)"}`, accentFrame, 1);
  const sheetY = bodyY + 14;
  sc.fillChecker(pad, sheetY, viewSheet.width, viewSheet.height, 8, theme.checkerA, theme.checkerB);
  sc.blitScaled(viewSheet, pad, sheetY, 1);
  sc.strokeRect(pad, sheetY, viewSheet.width, viewSheet.height, theme.border);

  const occupied = new Set(res.placements.map((p) => p.slotIndex));
  for (let s = 0; s < 8; s++) {
    const sx = pad + (s % 4) * slotView;
    const sy = sheetY + Math.floor(s / 4) * slotView;
    sc.strokeRect(sx, sy, slotView, slotView, occupied.has(s) ? accentFrame : theme.border);
    sc.drawText(sx + 4, sy + 4, `#${s}`, occupied.has(s) ? accentFrame : theme.subText, 1);
  }

  // 右: MZ メッセージウィンドウ風プレビュー
  const first = res.placements[0];
  const rightX = pad + viewSheet.width + gap;
  sc.drawText(rightX, bodyY, `2. MZ MESSAGE BOX PREVIEW (SLOT #${first?.slotIndex ?? 0})`, accentOk, 1);
  const boxY = sheetY;
  const winBg: Rgba = [20, 28, 54, 255];
  const winBorder: Rgba = [228, 236, 250, 255];
  const winText: Rgba = [242, 246, 255, 255];
  const winSub: Rgba = [150, 174, 214, 255];
  sc.fillRect(rightX, boxY, msgW, msgH, winBg);
  sc.strokeRect(rightX, boxY, msgW, msgH, winBorder);
  sc.strokeRect(rightX + 2, boxY + 2, msgW - 4, msgH - 4, [96, 128, 186, 255]);

  if (first) {
    const [fx, fy, fw, fh] = first.pixelRect;
    const faceCell = downsampleInteger(cropBuffer(res.buffer, fx, fy, fw, fh), msgDiv);
    sc.blitScaled(faceCell, rightX + 12, boxY + 12, 1);
    const tx = rightX + 12 + faceCell.width + 14;
    sc.drawText(tx, boxY + 18, sanitizeLabel(first.name, 22), [255, 224, 118, 255], 1);
    sc.drawText(tx, boxY + 36, "WELCOME TO THE GUILD.", winText, 1);
    sc.drawText(tx, boxY + 50, "READY FOR ADVENTURE?", winText, 1);
    sc.drawText(tx, boxY + 72, `SCALE:${first.scale}X  SRC:${first.sourceSize[0]}X${first.sourceSize[1]}`, winSub, 1);
  }

  // スロット一覧
  const listY = boxY + msgH + 14;
  sc.drawText(rightX, listY, "3. SLOT INDEX MAP", accentFrame, 1);
  res.placements.forEach((pl, i) => {
    sc.drawText(
      rightX,
      listY + 14 + i * 13,
      `#${pl.slotIndex} ${sanitizeLabel(pl.name, 24)} (${pl.scale}X)`,
      theme.text,
      1,
    );
  });

  return sheetCanvasToBuffer(sc);
}

/** `pxgraph rpgmaker-faces` / `build kind:"rpgmaker-faces"` 共通実行本体。 */
export function runRpgMakerFacesJob(config: RpgMakerFacesJobConfig): RpgMakerFacesJobOutput {
  const cleanName = validateRpgMakerFileStem(config.name || "Faces", "顔シートのファイル名（--name / atlas）");
  const outDir = resolve(config.outDir);
  const metaDir = config.reportDir ? resolve(config.reportDir) : outDir;
  const writeContact = !config.noContact;
  const pngFileName = `${cleanName}.png`;
  const pngPath = join(outDir, pngFileName);
  const jsonPath = join(metaDir, `${cleanName}.faces.json`);
  const contactDarkPath = writeContact ? join(metaDir, `${cleanName}.contact.png`) : undefined;
  const contactLightPath = writeContact ? join(metaDir, `${cleanName}.contact.light.png`) : undefined;

  const protectedInputs: string[] = [];
  if (config.configFilePath) protectedInputs.push(resolve(config.configFilePath));

  const sheetBg = config.bgColor ? parseRpgMakerHexColor(config.bgColor) : undefined;
  if (config.bgColor && !sheetBg) {
    throw new Error(`bgColor "${config.bgColor}" が無効です（#RRGGBB または #RRGGBBAA で指定してください）。`);
  }

  const warnings: string[] = [];
  const faceInputs: RpgMakerFaceSlotInput[] = [];

  for (const entry of config.entries) {
    const absPath = resolve(entry.file);
    if (!existsSync(absPath)) {
      throw new Error(`入力グラフ "${entry.file}" が見つかりません。`);
    }
    const expandedFiles = statSync(absPath).isDirectory() ? expandGraphPaths([absPath]) : [absPath];
    let seqIdx = 0;
    for (const graphFile of expandedFiles) {
      protectedInputs.push(resolve(graphFile));
      const text = readFileSync(graphFile, "utf8");
      const loader = makeImageLoader(graphFile);
      const styleLoader = makeStyleLoader(graphFile);
      const graphLoader = makeGraphLoader(graphFile);
      const probe = compileGraphText(text, {
        loadImage: loader,
        loadStyle: styleLoader,
        loadGraph: graphLoader,
        basePath: graphFile,
        ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
      });
      if (!probe.graph) {
        throw new Error(`${graphFile} の検証失敗:\n${formatIssues(probe.issues)}`);
      }

      const expandVariants = entry.allVariants ?? (entry.variant ? false : Boolean(config.allVariants));
      const variantList: Array<string | undefined> = entry.variant
        ? [entry.variant]
        : expandVariants && probe.graph.variants.size > 0
          ? [...probe.graph.variants.keys()]
          : [undefined];

      // 優先順位: entry.clip → entry.allClips → config.clip / config.allClips
      const explicitClip = entry.clip ?? (entry.allClips === true ? undefined : config.clip);
      const expandClips = entry.allClips ?? (explicitClip ? false : Boolean(config.allClips));
      const clipList: Array<string | undefined> = explicitClip
        ? [explicitClip]
        : expandClips && probe.graph.clips.size > 0
          ? [...probe.graph.clips.keys()]
          : [undefined];

      const useExactEntryName =
        Boolean(entry.name) && expandedFiles.length === 1 && variantList.length === 1 && clipList.length === 1;
      const baseStem = entry.name && expandedFiles.length === 1 ? entry.name : stripExt(graphFile);
      const relSource = relative(config.baseDir, graphFile).replace(/\\/g, "/");
      const entryBg = entry.bgColor ? parseRpgMakerHexColor(entry.bgColor) : undefined;
      if (entry.bgColor && !entryBg) {
        throw new Error(`${baseStem}: bgColor "${entry.bgColor}" が無効です（#RRGGBB 形式で指定してください）。`);
      }

      for (const vName of variantList) {
        for (const cName of clipList) {
          const suffix = [vName, cName].filter(Boolean).join("_");
          const faceName = useExactEntryName ? entry.name! : suffix ? `${baseStem}_${suffix}` : baseStem;
          const c =
            vName || cName
              ? compileGraphText(text, {
                  loadImage: loader,
                  loadStyle: styleLoader,
                  loadGraph: graphLoader,
                  basePath: graphFile,
                  ...(vName ? { variant: vName } : {}),
                  ...(cName ? { clip: cName } : {}),
                  ...(config.lookOverride ? { lookOverride: config.lookOverride } : {}),
                })
              : probe;
          if (!c.graph) {
            throw new Error(`${graphFile} (${suffix || "default"}) の検証失敗:\n${formatIssues(c.issues)}`);
          }
          for (const iss of c.issues) {
            if (iss.severity === "warning") warnings.push(`${faceName}: ${iss.code}: ${iss.message}`);
          }
          const r = renderGraph(c.graph);
          for (const w of r.diagnostics.warnings) {
            if (w.code !== "W_CLIPPED" && w.code !== "W_DOUBLE_OUTLINE") {
              warnings.push(`${faceName}: ${w.code}: ${w.message}`);
            }
          }
          const reqFrame = entry.frame ?? config.frame ?? 0;
          if (reqFrame < 0 || reqFrame >= r.frames.length) {
            warnings.push(`${faceName}: 指定フレーム ${reqFrame} がフレーム数（${r.frames.length}）の範囲外のため、端フレームへクランプしました。`);
          }
          const fIdx = Math.min(r.frames.length - 1, Math.max(0, reqFrame));
          const buf = r.frames[fIdx];
          if (!buf) throw new Error(`${faceName}: フレーム ${fIdx} が存在しません。`);
          faceInputs.push({
            name: faceName,
            source: relSource,
            buffer: buf,
            ...(entry.slot !== undefined ? { slot: entry.slot + seqIdx } : {}),
            ...(entry.scale !== undefined ? { scale: entry.scale } : {}),
            ...(entry.align ? { align: entry.align } : {}),
            ...(entryBg ? { bgColor: entryBg } : {}),
          });
          seqIdx++;
        }
      }
    }
  }

  assertNoOutputCollisions(
    [pngPath, jsonPath, ...(contactDarkPath ? [contactDarkPath] : []), ...(contactLightPath ? [contactLightPath] : [])],
    protectedInputs,
    "rpgmaker-faces",
  );

  const res = assembleRpgMakerFaces(faceInputs, {
    ...(config.faceSize !== undefined ? { faceSize: config.faceSize } : {}),
    ...(config.scale !== undefined ? { defaultScale: config.scale } : {}),
    ...(config.align ? { align: config.align } : {}),
    ...(sheetBg ? { bgColor: sheetBg } : {}),
  });
  warnings.push(...res.warnings);

  mkdirSync(outDir, { recursive: true });
  mkdirSync(metaDir, { recursive: true });
  writeFileSync(pngPath, encodePng(res.buffer.width, res.buffer.height, res.buffer.rgba));
  if (contactDarkPath && contactLightPath) {
    const darkBuf = buildRpgMakerFacesContactSheet(res, pngFileName, "dark", warnings);
    const lightBuf = buildRpgMakerFacesContactSheet(res, pngFileName, "light", warnings);
    writeFileSync(contactDarkPath, encodePng(darkBuf.width, darkBuf.height, darkBuf.rgba));
    writeFileSync(contactLightPath, encodePng(lightBuf.width, lightBuf.height, lightBuf.rgba));
  }

  const doc = {
    version: 1,
    generator: "pxgraph",
    engine: "RPG Maker MZ",
    kind: "faces",
    folder: "img/faces/",
    file: pngFileName,
    faceSize: res.faceSize,
    grid: [res.columns, res.rows],
    sheetSize: [res.buffer.width, res.buffer.height],
    placements: res.placements,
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
    faceSize: res.faceSize,
    slotCount: res.placements.length,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 4. CLI サブコマンド本体: rpgmaker-chars / rpgmaker-icons / rpgmaker-faces
// ---------------------------------------------------------------------------

export function cmdRpgMakerChars(args: string[]): number {
  let configPath: string | undefined;
  let cliName: string | undefined;
  let cliOutDir: string | undefined;
  let cliObject: boolean | undefined;
  let cliObjAnim: RpgMakerObjectAnimation | undefined;
  let cliTileSize: RpgMakerTileSize | undefined;
  let cliScale: number | undefined;
  let cliClip: string | undefined;
  let cliAllVariants = false;
  let cliLook: LookPreset | undefined;
  let cliHd2dChannels = false;
  let cliReportDir: string | undefined;
  let cliNoContact = false;
  let strict = false;
  let asJson = false;
  const positional: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--config") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --config: 設定ファイルパスを指定してください。\n  修正方法: --config chars.rpgmaker.json\n");
        return 1;
      }
      configPath = v;
    } else if (a === "--name") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --name: シート名を指定してください。\n  修正方法: --name Actors1\n");
        return 1;
      }
      cliName = v;
    } else if (a === "--out" || a === "-o") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] ${a}: 出力フォルダを指定してください。\n  修正方法: ${a} out/characters\n`);
        return 1;
      }
      cliOutDir = v;
    } else if (a === "--object") {
      cliObject = true;
    } else if (a === "--object-anim") {
      const v = readNextOptionValue(args, ++i);
      if (!v || !(VALID_OBJ_ANIMS as readonly string[]).includes(v)) {
        process.stderr.write(`ERROR [E_CLI] --object-anim: "${v ?? ""}" は無効です。\n  修正方法: loop または step4 を指定する。\n`);
        return 1;
      }
      cliObjAnim = v as RpgMakerObjectAnimation;
    } else if (a === "--tile-size") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !isRpgMakerTileSize(n)) {
        process.stderr.write(
          `ERROR [E_CLI] --tile-size: "${raw ?? ""}" は RPG ツクール MZ で使えません。\n  修正方法: ${RPGMAKER_TILE_SIZES.join(" / ")} のいずれかを指定する。\n`,
        );
        return 1;
      }
      cliTileSize = n;
    } else if (a === "--scale") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write(`ERROR [E_CLI] --scale: "${raw ?? ""}" は無効です（1〜16 の整数）。\n  修正方法: --scale 2\n`);
        return 1;
      }
      cliScale = n;
    } else if (a === "--clip") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --clip: クリップ名を指定してください。\n  修正方法: --clip walk\n");
        return 1;
      }
      cliClip = v;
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
    } else if (a === "--all-variants") cliAllVariants = true;
    else if (a === "--hd2d-channels") cliHd2dChannels = true;
    else if (a === "--report-dir") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --report-dir: 分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir reports/chars\n");
        return 1;
      }
      cliReportDir = v;
    } else if (a === "--no-contact") cliNoContact = true;
    else if (a === "--strict") strict = true;
    else if (a === "--json") asJson = true;
    else if (!a.startsWith("-")) positional.push(a);
    else {
      process.stderr.write(`ERROR [E_CLI] rpgmaker-chars: 不明なオプション "${a}" です。\n  修正方法: pxgraph --help でオプションを確認する。\n`);
      return 1;
    }
  }

  let job: RpgMakerCharsJobConfig;
  try {
    if (configPath) {
      const absCfg = resolve(configPath);
      if (!existsSync(absCfg)) {
        process.stderr.write(`ERROR [E_IO] ${configPath}: 設定ファイルが見つかりません。\n  修正方法: パスを確認してください。\n`);
        return 1;
      }
      const parsed = parseJson(readFileSync(absCfg, "utf8"));
      if (!parsed.value || !isObj(parsed.value)) {
        process.stderr.write(`ERROR [E_JSON] ${configPath}: JSON 構文エラーです。\n  修正方法: 設定ファイルの構文を修正してください。\n`);
        return 1;
      }
      const root = parsed.value;
      const cfgDir = dirname(absCfg);
      const rawEntries = root.entries ?? root.inputs;
      const entries = parseRpgMakerCharEntries(rawEntries, cfgDir, `${configPath}.entries`);
      const cfgTile = root.tileSize !== undefined ? Number(root.tileSize) : undefined;
      if (cfgTile !== undefined && !isRpgMakerTileSize(cfgTile)) {
        throw new Error(`${configPath}.tileSize: ${RPGMAKER_TILE_SIZES.join(" / ")} のいずれかを指定してください。`);
      }
      const cfgScale = parseIntField(root.scale, `${configPath}.scale`, 1, 16);
      const cfgObject = parseBoolField(root.object, `${configPath}.object`);
      const cfgAllVariants = parseBoolField(root.allVariants, `${configPath}.allVariants`);
      const cfgClip = parseNonEmptyStringField(root.clip, `${configPath}.clip`);
      const cfgObjAnim =
        typeof root.objectAnimation === "string" && (VALID_OBJ_ANIMS as readonly string[]).includes(root.objectAnimation)
          ? (root.objectAnimation as RpgMakerObjectAnimation)
          : root.objectAnimation !== undefined
            ? (() => {
                throw new Error(`${configPath}.objectAnimation: loop / step4 のいずれかを指定してください。`);
              })()
            : undefined;
      const effObjAnim = cliObjAnim ?? cfgObjAnim;
      if (effObjAnim !== undefined && cfgObject === false && cliObject !== true) {
        throw new Error(`${configPath}: object: false と objectAnimation: "${effObjAnim}" は同時に指定できません。`);
      }
      const effObject = cliObject ?? cfgObject ?? (effObjAnim !== undefined);
      const effClip = cliClip ?? cfgClip;
      const cfgReportDir = parseNonEmptyStringField(root.reportDir, `${configPath}.reportDir`);
      const cfgNoContact = parseBoolField(root.noContact, `${configPath}.noContact`) === true || parseBoolField(root.contact, `${configPath}.contact`) === false;
      job = {
        name: cliName ?? (parseNonEmptyStringField(root.name, `${configPath}.name`) ?? "Characters"),
        outDir: cliOutDir ? resolve(cliOutDir) : typeof root.out === "string" ? resolveMaybeRel(root.out, cfgDir) : resolve("out/rpgmaker-chars"),
        baseDir: cfgDir,
        configFilePath: absCfg,
        entries: [...entries, ...positional.map((f) => ({ file: resolve(f) }))],
        object: effObject,
        ...(effObjAnim ? { objectAnimation: effObjAnim } : {}),
        ...(cliTileSize ?? cfgTile ? { tileSize: (cliTileSize ?? cfgTile) as RpgMakerTileSize } : {}),
        ...(cliScale ?? cfgScale ? { scale: cliScale ?? cfgScale } : {}),
        ...(effClip ? { clip: effClip } : {}),
        allVariants: cliAllVariants || Boolean(cfgAllVariants),
        ...(cliLook ? { lookOverride: cliLook } : {}),
        ...(cliHd2dChannels || parseBoolField(root.hd2dChannels, `${configPath}.hd2dChannels`) ? { hd2dChannels: true } : {}),
        ...(cliReportDir ? { reportDir: resolve(cliReportDir) } : cfgReportDir ? { reportDir: resolveMaybeRel(cfgReportDir, cfgDir) } : {}),
        ...(cliNoContact || cfgNoContact ? { noContact: true } : {}),
      };
    } else {
      if (positional.length === 0) {
        process.stderr.write(
          "ERROR [E_CLI] rpgmaker-chars: 入力グラフまたは --config を指定してください。\n  修正方法: pxgraph rpgmaker-chars hero-4dir.px.json knight-clips.px.json --name Party --out out/chars\n",
        );
        return 1;
      }
      job = {
        name: cliName ?? "Characters",
        outDir: resolve(cliOutDir ?? "out/rpgmaker-chars"),
        baseDir: process.cwd(),
        entries: positional.map((f) => ({ file: resolve(f) })),
        object: Boolean(cliObject) || cliObjAnim !== undefined,
        ...(cliObjAnim ? { objectAnimation: cliObjAnim } : {}),
        ...(cliTileSize ? { tileSize: cliTileSize } : {}),
        ...(cliScale ? { scale: cliScale } : {}),
        ...(cliClip ? { clip: cliClip } : {}),
        allVariants: cliAllVariants,
        ...(cliLook ? { lookOverride: cliLook } : {}),
        ...(cliHd2dChannels ? { hd2dChannels: true } : {}),
        ...(cliReportDir ? { reportDir: resolve(cliReportDir) } : {}),
        ...(cliNoContact ? { noContact: true } : {}),
      };
    }
  } catch (err) {
    process.stderr.write(
      `ERROR [E_RPGMAKER] rpgmaker-chars: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 設定またはオプションを確認してください。\n`,
    );
    return 1;
  }

  const startedAt = Date.now();
  try {
    const out = runRpgMakerCharsJob(job);
    if (asJson) {
      process.stdout.write(JSON.stringify({ ok: !strict || out.warnings.length === 0, ...out, elapsedMs: Date.now() - startedAt }, null, 2) + "\n");
    } else {
      process.stdout.write(
        `[MZ 8-CHAR] ${out.pngPath} (${out.width}x${out.height}, cell=${out.cellSize[0]}x${out.cellSize[1]}, ${out.slotCount}/8 体${out.objectCharacter ? ", !object" : ""})\n` +
          (out.contactDarkPath ? `  確認シート(暗): ${out.contactDarkPath}\n` : "") +
          (out.contactLightPath ? `  確認シート(明): ${out.contactLightPath}\n` : "") +
          (out.hd2dContactPath ? `  4ch 確認シート: ${out.hd2dContactPath}\n` : ""),
      );
      for (const w of out.warnings) process.stderr.write(`WARN [W_RPGMAKER] ${w}\n`);
      process.stdout.write(`所要時間: ${Date.now() - startedAt}ms\n`);
    }
    if (strict && out.warnings.length > 0) {
      if (!asJson) {
        process.stderr.write(
          `ERROR [E_STRICT] rpgmaker-chars: --strict モードで警告 ${out.warnings.length} 件が発生しました。\n  修正方法: 警告内容を確認して解消するか、--strict を外して再実行してください。\n`,
        );
      }
      return 1;
    }
    return 0;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_RPGMAKER] rpgmaker-chars: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 入力グラフ・スロット番号（0〜7）・--name（'$' 不可）を確認してください。\n`,
    );
    return 1;
  }
}

export function cmdRpgMakerIcons(args: string[]): number {
  let configPath: string | undefined;
  let cliName: string | undefined;
  let cliOutDir: string | undefined;
  let cliIconSize: RpgMakerIconSize | undefined;
  let cliBasePng: string | undefined;
  let cliAllowOverwrite = false;
  let cliReserveZero: boolean | undefined;
  let cliStartIndex: number | undefined;
  let cliScale: number | undefined;
  let cliAlign: RpgMakerCellAlign | undefined;
  let cliAllVariants = false;
  let cliLook: LookPreset | undefined;
  let cliReportDir: string | undefined;
  let cliNoContact = false;
  let strict = false;
  let asJson = false;
  const positional: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--config") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --config: 設定ファイルパスを指定してください。\n  修正方法: --config icons.rpgmaker.json\n");
        return 1;
      }
      configPath = v;
    } else if (a === "--name") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --name: 出力ファイル名を指定してください。\n  修正方法: --name IconSet\n");
        return 1;
      }
      cliName = v;
    } else if (a === "--out" || a === "-o") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] ${a}: 出力フォルダを指定してください。\n  修正方法: ${a} out/system\n`);
        return 1;
      }
      cliOutDir = v;
    } else if (a === "--icon-size") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !isRpgMakerIconSize(n)) {
        process.stderr.write(
          `ERROR [E_CLI] --icon-size: "${raw ?? ""}" は無効です。\n  修正方法: ${RPGMAKER_ICON_SIZES.join(" / ")} のいずれかを指定する（既定 32）。\n`,
        );
        return 1;
      }
      cliIconSize = n;
    } else if (a === "--base") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --base: 既存 IconSet.png のパスを指定してください。\n  修正方法: --base img/system/IconSet.png\n");
        return 1;
      }
      cliBasePng = v;
    } else if (a === "--allow-overwrite") {
      cliAllowOverwrite = true;
    } else if (a === "--no-reserve-zero") {
      cliReserveZero = false;
    } else if (a === "--start-index") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 0 || n > 4095) {
        process.stderr.write(`ERROR [E_CLI] --start-index: "${raw ?? ""}" は無効です（0〜4095 の整数）。\n  修正方法: --start-index 16\n`);
        return 1;
      }
      cliStartIndex = n;
    } else if (a === "--scale") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write(`ERROR [E_CLI] --scale: "${raw ?? ""}" は無効です（1〜16 の整数）。\n  修正方法: --scale 2\n`);
        return 1;
      }
      cliScale = n;
    } else if (a === "--align") {
      const v = readNextOptionValue(args, ++i);
      if (!v || !(VALID_ALIGNS as readonly string[]).includes(v)) {
        process.stderr.write(`ERROR [E_CLI] --align: "${v ?? ""}" は無効です。\n  修正方法: center / bottom-center / top-left のいずれかを指定する。\n`);
        return 1;
      }
      cliAlign = v as RpgMakerCellAlign;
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
    } else if (a === "--all-variants") cliAllVariants = true;
    else if (a === "--report-dir") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --report-dir: 分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir reports/icons\n");
        return 1;
      }
      cliReportDir = v;
    } else if (a === "--no-contact") cliNoContact = true;
    else if (a === "--strict") strict = true;
    else if (a === "--json") asJson = true;
    else if (!a.startsWith("-")) positional.push(a);
    else {
      process.stderr.write(`ERROR [E_CLI] rpgmaker-icons: 不明なオプション "${a}" です。\n  修正方法: pxgraph --help でオプションを確認する。\n`);
      return 1;
    }
  }

  let job: RpgMakerIconsJobConfig;
  try {
    if (configPath) {
      const absCfg = resolve(configPath);
      if (!existsSync(absCfg)) {
        process.stderr.write(`ERROR [E_IO] ${configPath}: 設定ファイルが見つかりません。\n  修正方法: パスを確認してください。\n`);
        return 1;
      }
      const parsed = parseJson(readFileSync(absCfg, "utf8"));
      if (!parsed.value || !isObj(parsed.value)) {
        process.stderr.write(`ERROR [E_JSON] ${configPath}: JSON 構文エラーです。\n  修正方法: 設定ファイルの構文を修正してください。\n`);
        return 1;
      }
      const root = parsed.value;
      const cfgDir = dirname(absCfg);
      const entries = parseRpgMakerIconEntries(root.entries ?? root.inputs ?? [], cfgDir, `${configPath}.entries`);
      const cfgIconSize = root.iconSize !== undefined ? Number(root.iconSize) : undefined;
      if (cfgIconSize !== undefined && !isRpgMakerIconSize(cfgIconSize)) {
        throw new Error(`${configPath}.iconSize: ${RPGMAKER_ICON_SIZES.join(" / ")} のいずれかを指定してください。`);
      }
      const cfgStart = parseIntField(root.startIndex, `${configPath}.startIndex`, 0, 4095);
      const cfgScale = parseIntField(root.scale, `${configPath}.scale`, 1, 16);
      const cfgAllowOverwrite = parseBoolField(root.allowOverwriteBase, `${configPath}.allowOverwriteBase`);
      const cfgReserveZero = parseBoolField(root.reserveZero, `${configPath}.reserveZero`);
      const cfgAllVariants = parseBoolField(root.allVariants, `${configPath}.allVariants`);
      const cfgBase = parseNonEmptyStringField(root.base, `${configPath}.base`);
      const cfgClip = parseNonEmptyStringField(root.clip, `${configPath}.clip`);
      const cfgAlign =
        typeof root.align === "string" && (VALID_ALIGNS as readonly string[]).includes(root.align)
          ? (root.align as RpgMakerCellAlign)
          : root.align !== undefined
            ? (() => {
                throw new Error(`${configPath}.align: center / bottom-center / top-left のいずれかを指定してください。`);
              })()
            : undefined;
      const effStart = cliStartIndex ?? cfgStart;
      const effReserveZero = cliReserveZero ?? cfgReserveZero;
      const cfgReportDir = parseNonEmptyStringField(root.reportDir, `${configPath}.reportDir`);
      const cfgNoContact = parseBoolField(root.noContact, `${configPath}.noContact`) === true || parseBoolField(root.contact, `${configPath}.contact`) === false;
      job = {
        name: cliName ?? (parseNonEmptyStringField(root.name, `${configPath}.name`) ?? "IconSet"),
        outDir: cliOutDir ? resolve(cliOutDir) : typeof root.out === "string" ? resolveMaybeRel(root.out, cfgDir) : resolve("out/rpgmaker-icons"),
        baseDir: cfgDir,
        configFilePath: absCfg,
        entries: [...entries, ...positional.map((f) => ({ file: resolve(f) }))],
        ...(cliIconSize ?? cfgIconSize ? { iconSize: (cliIconSize ?? cfgIconSize) as RpgMakerIconSize } : {}),
        ...(cliBasePng
          ? { basePngPath: resolve(cliBasePng) }
          : cfgBase
            ? { basePngPath: resolveMaybeRel(cfgBase, cfgDir) }
            : {}),
        allowOverwriteBase: cliAllowOverwrite || Boolean(cfgAllowOverwrite),
        ...(effReserveZero !== undefined ? { reserveZero: effReserveZero } : {}),
        ...(effStart !== undefined ? { startIndex: effStart } : {}),
        ...(cliScale ?? cfgScale ? { scale: cliScale ?? cfgScale } : {}),
        ...(cliAlign ?? cfgAlign ? { align: cliAlign ?? cfgAlign } : {}),
        ...(cfgClip ? { clip: cfgClip } : {}),
        allVariants: cliAllVariants || Boolean(cfgAllVariants),
        ...(cliLook ? { lookOverride: cliLook } : {}),
        ...(cliReportDir ? { reportDir: resolve(cliReportDir) } : cfgReportDir ? { reportDir: resolveMaybeRel(cfgReportDir, cfgDir) } : {}),
        ...(cliNoContact || cfgNoContact ? { noContact: true } : {}),
      };
    } else {
      if (positional.length === 0 && !cliBasePng) {
        process.stderr.write(
          "ERROR [E_CLI] rpgmaker-icons: 入力アイコンまたは --config を指定してください。\n  修正方法: pxgraph rpgmaker-icons gem.px.json potion.px.json sword.px.json --out out/system\n",
        );
        return 1;
      }
      job = {
        name: cliName ?? "IconSet",
        outDir: resolve(cliOutDir ?? "out/rpgmaker-icons"),
        baseDir: process.cwd(),
        entries: positional.map((f) => ({ file: resolve(f) })),
        ...(cliIconSize ? { iconSize: cliIconSize } : {}),
        ...(cliBasePng ? { basePngPath: resolve(cliBasePng) } : {}),
        allowOverwriteBase: cliAllowOverwrite,
        ...(cliReserveZero !== undefined ? { reserveZero: cliReserveZero } : {}),
        ...(cliStartIndex !== undefined ? { startIndex: cliStartIndex } : {}),
        ...(cliScale ? { scale: cliScale } : {}),
        ...(cliAlign ? { align: cliAlign } : {}),
        allVariants: cliAllVariants,
        ...(cliLook ? { lookOverride: cliLook } : {}),
        ...(cliReportDir ? { reportDir: resolve(cliReportDir) } : {}),
        ...(cliNoContact ? { noContact: true } : {}),
      };
    }
  } catch (err) {
    process.stderr.write(
      `ERROR [E_RPGMAKER] rpgmaker-icons: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 設定またはオプションを確認してください。\n`,
    );
    return 1;
  }

  const startedAt = Date.now();
  try {
    const out = runRpgMakerIconsJob(job);
    if (asJson) {
      process.stdout.write(JSON.stringify({ ok: !strict || out.warnings.length === 0, ...out, elapsedMs: Date.now() - startedAt }, null, 2) + "\n");
    } else {
      process.stdout.write(
        `[MZ ICONSET] ${out.pngPath} (${out.width}x${out.height}, icon=${out.iconSize}px, ${out.rows} 行, ${out.iconCount} アイコン)\n` +
          (out.contactDarkPath ? `  確認シート(暗): ${out.contactDarkPath}\n` : "") +
          (out.contactLightPath ? `  確認シート(明): ${out.contactLightPath}\n` : ""),
      );
      for (const w of out.warnings) process.stderr.write(`WARN [W_RPGMAKER] ${w}\n`);
      process.stdout.write(`所要時間: ${Date.now() - startedAt}ms\n`);
    }
    if (strict && out.warnings.length > 0) {
      if (!asJson) {
        process.stderr.write(
          `ERROR [E_STRICT] rpgmaker-icons: --strict モードで警告 ${out.warnings.length} 件が発生しました。\n  修正方法: 警告内容を確認して解消するか、--strict を外して再実行してください。\n`,
        );
      }
      return 1;
    }
    return 0;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_RPGMAKER] rpgmaker-icons: ${err instanceof Error ? err.message : String(err)}\n  修正方法: アイコン原画サイズ（<= ${job.iconSize ?? 32}px）・インデックス番号・--base PNG 寸法を確認してください。\n`,
    );
    return 1;
  }
}

export function cmdRpgMakerFaces(args: string[]): number {
  let configPath: string | undefined;
  let cliName: string | undefined;
  let cliOutDir: string | undefined;
  let cliFaceSize: number | undefined;
  let cliScale: number | undefined;
  let cliAlign: RpgMakerCellAlign | undefined;
  let cliBgColor: string | undefined;
  let cliClip: string | undefined;
  let cliAllClips = false;
  let cliAllVariants = false;
  let cliFrame: number | undefined;
  let cliLook: LookPreset | undefined;
  let cliReportDir: string | undefined;
  let cliNoContact = false;
  let strict = false;
  let asJson = false;
  const positional: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--config") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --config: 設定ファイルパスを指定してください。\n  修正方法: --config faces.rpgmaker.json\n");
        return 1;
      }
      configPath = v;
    } else if (a === "--name") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --name: シート名を指定してください。\n  修正方法: --name Heroine\n");
        return 1;
      }
      cliName = v;
    } else if (a === "--out" || a === "-o") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] ${a}: 出力フォルダを指定してください。\n  修正方法: ${a} out/faces\n`);
        return 1;
      }
      cliOutDir = v;
    } else if (a === "--face-size") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 16 || n > 512) {
        process.stderr.write(`ERROR [E_CLI] --face-size: "${raw ?? ""}" は無効です（16〜512 の整数、MZ 標準 144）。\n  修正方法: --face-size 144\n`);
        return 1;
      }
      cliFaceSize = n;
    } else if (a === "--scale") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write(`ERROR [E_CLI] --scale: "${raw ?? ""}" は無効です（1〜16 の整数）。\n  修正方法: --scale 3\n`);
        return 1;
      }
      cliScale = n;
    } else if (a === "--align") {
      const v = readNextOptionValue(args, ++i);
      if (!v || !(VALID_ALIGNS as readonly string[]).includes(v)) {
        process.stderr.write(`ERROR [E_CLI] --align: "${v ?? ""}" は無効です。\n  修正方法: bottom-center / center / top-left のいずれかを指定する。\n`);
        return 1;
      }
      cliAlign = v as RpgMakerCellAlign;
    } else if (a === "--bg") {
      const v = readNextOptionValue(args, ++i);
      if (!v || !parseRpgMakerHexColor(v)) {
        process.stderr.write(`ERROR [E_CLI] --bg: "${v ?? ""}" は無効な色指定です。\n  修正方法: --bg #1a2240 のように #RRGGBB で指定する。\n`);
        return 1;
      }
      cliBgColor = v;
    } else if (a === "--clip") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --clip: クリップ名を指定してください。\n  修正方法: --clip happy\n");
        return 1;
      }
      cliClip = v;
    } else if (a === "--frame") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 0) {
        process.stderr.write(`ERROR [E_CLI] --frame: "${raw ?? ""}" は 0 以上の整数で指定してください。\n  修正方法: --frame 0\n`);
        return 1;
      }
      cliFrame = n;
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
    } else if (a === "--all-clips") cliAllClips = true;
    else if (a === "--all-variants") cliAllVariants = true;
    else if (a === "--report-dir") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --report-dir: 分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir reports/faces\n");
        return 1;
      }
      cliReportDir = v;
    } else if (a === "--no-contact") cliNoContact = true;
    else if (a === "--strict") strict = true;
    else if (a === "--json") asJson = true;
    else if (!a.startsWith("-")) positional.push(a);
    else {
      process.stderr.write(`ERROR [E_CLI] rpgmaker-faces: 不明なオプション "${a}" です。\n  修正方法: pxgraph --help でオプションを確認する。\n`);
      return 1;
    }
  }

  let job: RpgMakerFacesJobConfig;
  try {
    if (configPath) {
      const absCfg = resolve(configPath);
      if (!existsSync(absCfg)) {
        process.stderr.write(`ERROR [E_IO] ${configPath}: 設定ファイルが見つかりません。\n  修正方法: パスを確認してください。\n`);
        return 1;
      }
      const parsed = parseJson(readFileSync(absCfg, "utf8"));
      if (!parsed.value || !isObj(parsed.value)) {
        process.stderr.write(`ERROR [E_JSON] ${configPath}: JSON 構文エラーです。\n  修正方法: 設定ファイルの構文を修正してください。\n`);
        return 1;
      }
      const root = parsed.value;
      const cfgDir = dirname(absCfg);
      const entries = parseRpgMakerFaceEntries(root.entries ?? root.inputs, cfgDir, `${configPath}.entries`);
      const cfgFaceSize = parseIntField(root.faceSize, `${configPath}.faceSize`, 16, 512);
      const cfgScale = parseIntField(root.scale, `${configPath}.scale`, 1, 16);
      const cfgFrame = parseIntField(root.frame, `${configPath}.frame`, 0, 10000);
      const cfgAllClips = parseBoolField(root.allClips, `${configPath}.allClips`);
      const cfgAllVariants = parseBoolField(root.allVariants, `${configPath}.allVariants`);
      const cfgClip = parseNonEmptyStringField(root.clip, `${configPath}.clip`);
      const cfgAlign =
        typeof root.align === "string" && (VALID_ALIGNS as readonly string[]).includes(root.align)
          ? (root.align as RpgMakerCellAlign)
          : root.align !== undefined
            ? (() => {
                throw new Error(`${configPath}.align: bottom-center / center / top-left のいずれかを指定してください。`);
              })()
            : undefined;
      const cfgBg = parseNonEmptyStringField(root.bgColor, `${configPath}.bgColor`);
      if (cfgBg && !parseRpgMakerHexColor(cfgBg)) {
        throw new Error(`${configPath}.bgColor: "#RRGGBB" 形式で指定してください。`);
      }
      // CLI --all-clips 指定時は config の clip を上書きする
      const effClip = cliClip ?? (cliAllClips ? undefined : cfgClip);
      const effFrame = cliFrame ?? cfgFrame;
      const cfgReportDir = parseNonEmptyStringField(root.reportDir, `${configPath}.reportDir`);
      const cfgNoContact = parseBoolField(root.noContact, `${configPath}.noContact`) === true || parseBoolField(root.contact, `${configPath}.contact`) === false;
      job = {
        name: cliName ?? (parseNonEmptyStringField(root.name, `${configPath}.name`) ?? "Faces"),
        outDir: cliOutDir ? resolve(cliOutDir) : typeof root.out === "string" ? resolveMaybeRel(root.out, cfgDir) : resolve("out/rpgmaker-faces"),
        baseDir: cfgDir,
        configFilePath: absCfg,
        entries: [...entries, ...positional.map((f) => ({ file: resolve(f) }))],
        ...(cliFaceSize ?? cfgFaceSize ? { faceSize: cliFaceSize ?? cfgFaceSize } : {}),
        ...(cliScale ?? cfgScale ? { scale: cliScale ?? cfgScale } : {}),
        ...(cliAlign ?? cfgAlign ? { align: cliAlign ?? cfgAlign } : {}),
        ...(cliBgColor ?? cfgBg ? { bgColor: cliBgColor ?? cfgBg } : {}),
        ...(effClip ? { clip: effClip } : {}),
        allClips: cliAllClips || Boolean(cfgAllClips),
        allVariants: cliAllVariants || Boolean(cfgAllVariants),
        ...(effFrame !== undefined ? { frame: effFrame } : {}),
        ...(cliLook ? { lookOverride: cliLook } : {}),
        ...(cliReportDir ? { reportDir: resolve(cliReportDir) } : cfgReportDir ? { reportDir: resolveMaybeRel(cfgReportDir, cfgDir) } : {}),
        ...(cliNoContact || cfgNoContact ? { noContact: true } : {}),
      };
    } else {
      if (positional.length === 0) {
        process.stderr.write(
          "ERROR [E_CLI] rpgmaker-faces: 入力ポートレートまたは --config を指定してください。\n  修正方法: pxgraph rpgmaker-faces rpg-portrait-heroine.px.json --all-clips --name Heroine --out out/faces\n",
        );
        return 1;
      }
      job = {
        name: cliName ?? stripExt(positional[0]!),
        outDir: resolve(cliOutDir ?? "out/rpgmaker-faces"),
        baseDir: process.cwd(),
        entries: positional.map((f) => ({ file: resolve(f) })),
        ...(cliFaceSize ? { faceSize: cliFaceSize } : {}),
        ...(cliScale ? { scale: cliScale } : {}),
        ...(cliAlign ? { align: cliAlign } : {}),
        ...(cliBgColor ? { bgColor: cliBgColor } : {}),
        ...(cliClip ? { clip: cliClip } : {}),
        allClips: cliAllClips,
        allVariants: cliAllVariants,
        ...(cliFrame !== undefined ? { frame: cliFrame } : {}),
        ...(cliLook ? { lookOverride: cliLook } : {}),
        ...(cliReportDir ? { reportDir: resolve(cliReportDir) } : {}),
        ...(cliNoContact ? { noContact: true } : {}),
      };
    }
  } catch (err) {
    process.stderr.write(
      `ERROR [E_RPGMAKER] rpgmaker-faces: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 設定またはオプションを確認してください。\n`,
    );
    return 1;
  }

  const startedAt = Date.now();
  try {
    const out = runRpgMakerFacesJob(job);
    if (asJson) {
      process.stdout.write(JSON.stringify({ ok: !strict || out.warnings.length === 0, ...out, elapsedMs: Date.now() - startedAt }, null, 2) + "\n");
    } else {
      process.stdout.write(
        `[MZ FACES] ${out.pngPath} (${out.width}x${out.height}, face=${out.faceSize}px, ${out.slotCount}/8 枠)\n` +
          (out.contactDarkPath ? `  確認シート(暗): ${out.contactDarkPath}\n` : "") +
          (out.contactLightPath ? `  確認シート(明): ${out.contactLightPath}\n` : ""),
      );
      for (const w of out.warnings) process.stderr.write(`WARN [W_RPGMAKER] ${w}\n`);
      process.stdout.write(`所要時間: ${Date.now() - startedAt}ms\n`);
    }
    if (strict && out.warnings.length > 0) {
      if (!asJson) {
        process.stderr.write(
          `ERROR [E_STRICT] rpgmaker-faces: --strict モードで警告 ${out.warnings.length} 件が発生しました。\n  修正方法: 警告内容を確認して解消するか、--strict を外して再実行してください。\n`,
        );
      }
      return 1;
    }
    return 0;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_RPGMAKER] rpgmaker-faces: ${err instanceof Error ? err.message : String(err)}\n  修正方法: ポートレート原画サイズ（<= ${job.faceSize ?? 144}px）・スロット上限（8 枠）を確認してください。\n`,
    );
    return 1;
  }
}
