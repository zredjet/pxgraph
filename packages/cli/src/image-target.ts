// Phase 38: 汎用単発静止画・UI・タイトル・ピクチャ・パララックス出力ターゲット（kind: "image" / `pxgraph image`）。
// 任意リネーム・厳密整数拡大・固定サイズ（cover/contain/tile/none）・.px.json / .scene.px.json 両対応・
// 同期 HD-2D 4ch サイドカー（.normal/.emissive/.specular.png）・reportDir / noContact に対応。

import {
  GENERIC_IMAGE_MAX_DIM,
  LOOK_PRESETS,
  PixelBuffer,
  VALID_GENERIC_IMAGE_FITS,
  VALID_LIGHTING_PRESETS,
  analyzeHd2dChannels,
  assembleGenericImage,
  compileGraphText,
  compileSceneText,
  composeScene,
  extractHd2dChannels,
  isLookPreset,
  isSceneLightingPreset,
  parseRpgMakerHexColor,
  renderGraph,
  resolveVariantNameTemplate,
  scaleGenericImageChannel,
  validateRpgMakerFileStem,
  type GenericImageFit,
  type GenericImageResult,
  type ImageLoader,
  type JsonObject,
  type JsonValue,
  type LookPreset,
  type Rgba,
  type RpgMakerCellAlign,
  type SceneAssetLoader,
  type SceneLightingPreset,
} from "@pxgraph/core";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { stageAndCommitFilesAtomic } from "./build-cache";
import { SheetCanvas, THEMES, buildHd2dChannelsContactSheet, type SheetTheme } from "./contact";
import { formatIssues } from "./format";
import { isAssetGraphFile, makeGraphLoader, makeStyleLoader } from "./loaders";
import { decodePng, encodePng } from "./png";
import { collectBattlebackInputPaths } from "./rpgmaker-tier4";

const VALID_ALIGNS: readonly RpgMakerCellAlign[] = ["center", "bottom-center", "top-left"];

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function stripExt(filePath: string): string {
  return basename(filePath)
    .replace(/\.scene\.px\.json$/, "")
    .replace(/\.px\.json$/, "")
    .replace(/\.json$/, "")
    .replace(/\.png$/i, "");
}

function makeTrackedImageLoaders(graphPath: string, tracked?: string[]) {
  const baseDir = dirname(resolve(graphPath));
  const rawStyle = makeStyleLoader(graphPath);
  const rawGraph = makeGraphLoader(graphPath);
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
  const loadStyle: typeof rawStyle = (relPath) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (tracked) tracked.push(full);
    return rawStyle(relPath);
  };
  const loadGraph: typeof rawGraph = (relPath) => {
    const res = rawGraph(relPath);
    if ("resolvedPath" in res && tracked) tracked.push(res.resolvedPath);
    return res;
  };
  return { loadImage, loadStyle, loadGraph };
}

function makeSceneAssetLoader(
  scenePath: string,
  tracked?: string[],
  outWarnings?: string[],
): SceneAssetLoader {
  const baseDir = dirname(resolve(scenePath));
  return (req) => {
    const full = isAbsolute(req.graph) ? req.graph : resolve(baseDir, req.graph);
    if (tracked) tracked.push(full);
    if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
    const text = readFileSync(full, "utf8");
    const overrides = req.set ? new Map(Object.entries(req.set)) : undefined;
    const styleOverride = req.style ? (isAbsolute(req.style) ? req.style : resolve(baseDir, req.style)) : undefined;
    if (styleOverride && tracked) tracked.push(styleOverride);
    const compiled = compileGraphText(text, {
      ...makeTrackedImageLoaders(full, tracked),
      basePath: full,
      ...(req.clip ? { clip: req.clip } : {}),
      ...(req.variant ? { variant: req.variant } : {}),
      ...(overrides && overrides.size > 0 ? { overrides } : {}),
      ...(styleOverride ? { styleOverride } : {}),
    });
    if (!compiled.graph) return { error: formatIssues(compiled.issues) };
    const render = renderGraph(compiled.graph);
    if (outWarnings) {
      const ignoreSet = new Set(compiled.graph.lintIgnore ?? []);
      const subName = stripExt(full);
      for (const iss of compiled.issues) {
        if (iss.severity === "warning" && !ignoreSet.has(iss.code)) {
          outWarnings.push(`${subName}: ${iss.code}: ${iss.message}`);
        }
      }
      for (const rw of render.diagnostics.warnings) {
        if (rw.code === "W_DOUBLE_OUTLINE") continue;
        if (!ignoreSet.has(rw.code)) {
          outWarnings.push(`${subName}: ${rw.code}: ${rw.message}`);
        }
      }
    }
    return {
      graphPath: full,
      width: compiled.graph.canvas.width,
      height: compiled.graph.canvas.height,
      frames: compiled.graph.canvas.frames,
      fps: compiled.graph.canvas.fps,
      loop: compiled.graph.canvas.loop,
      anchor: compiled.graph.canvas.anchor,
      render,
    };
  };
}

function expandImageInputFileOrDir(p: string): string[] {
  const abs = resolve(p);
  if (existsSync(abs) && statSync(abs).isDirectory()) {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const full = join(dir, ent.name);
        if (ent.isDirectory()) {
          if (ent.name === "node_modules" || ent.name === "out" || ent.name.startsWith(".")) continue;
          walk(full);
        } else if (
          isAssetGraphFile(ent.name) ||
          ent.name.endsWith(".scene.px.json") ||
          ent.name.toLowerCase().endsWith(".png")
        ) {
          out.push(full);
        }
      }
    };
    walk(abs);
    return out;
  }
  return [abs];
}

function parseStrictInt(val: JsonValue | undefined, label: string, min: number, max: number): number | undefined {
  if (val === undefined) return undefined;
  if (typeof val !== "number" || !Number.isInteger(val) || val < min || val > max) {
    throw new Error(`${label} (${String(val)}) は ${min}〜${max} の整数で指定してください。`);
  }
  return val;
}

function parseVariantsList(raw: JsonValue | undefined, label: string): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0 || !raw.every((x): x is string => typeof x === "string" && x.trim().length > 0)) {
    throw new Error(`${label} は 1 件以上の空でないバリアント名配列で指定してください。`);
  }
  const out = raw.map((x) => x.trim());
  const seen = new Set<string>();
  for (const v of out) {
    if (seen.has(v)) {
      throw new Error(`${label}: バリアント "${v}" が重複指定されています。`);
    }
    seen.add(v);
  }
  return out;
}

export interface ImageEntryConfig {
  readonly file: string;
  readonly name?: string;
  readonly clip?: string;
  readonly variant?: string;
  readonly variants?: readonly string[];
  readonly allVariants?: boolean;
  readonly nameTemplate?: string;
  readonly frame?: number;
  readonly scale?: number;
  readonly width?: number;
  readonly height?: number;
  readonly fit?: GenericImageFit;
  readonly align?: RpgMakerCellAlign;
  readonly bgColor?: string;
  readonly trim?: boolean;
  readonly padPx?: number;
  readonly flipX?: boolean;
  readonly scenePreset?: SceneLightingPreset;
  readonly lookOverride?: LookPreset;
  readonly hd2dChannels?: boolean;
}

export interface ImageJobConfig {
  readonly name: string;
  readonly outDir: string;
  readonly reportDir?: string;
  readonly noContact?: boolean;
  readonly baseDir: string;
  readonly configFilePath?: string;
  readonly entries: readonly ImageEntryConfig[];
  readonly scale?: number;
  readonly width?: number;
  readonly height?: number;
  readonly fit?: GenericImageFit;
  readonly align?: RpgMakerCellAlign;
  readonly bgColor?: string;
  readonly trim?: boolean;
  readonly padPx?: number;
  readonly flipX?: boolean;
  readonly scenePreset?: SceneLightingPreset;
  readonly lookOverride?: LookPreset;
  readonly variants?: readonly string[];
  readonly allVariants?: boolean;
  readonly nameTemplate?: string;
  readonly hd2dChannels?: boolean;
  readonly strict?: boolean;
}

export interface ImageJobEmitted {
  readonly name: string;
  readonly source: string;
  readonly pngPath: string;
  readonly normalPngPath?: string;
  readonly emissivePngPath?: string;
  readonly specularPngPath?: string;
  readonly hd2dContactPath?: string;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly fit: GenericImageFit;
  readonly hasEmissivePixels?: boolean;
}

export interface ImageJobSummary {
  readonly name: string;
  readonly images: readonly ImageJobEmitted[];
  readonly jsonPath: string;
  readonly contactDarkPath?: string;
  readonly contactLightPath?: string;
  readonly warnings: readonly string[];
}

export function parseImageEntries(raw: JsonValue, baseDir: string, label: string): ImageEntryConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`${label} は 1 件以上の画像エントリ配列で指定してください。`);
  }
  return raw.map((item, i) => {
    const ctx = `${label}[${i}]`;
    if (typeof item === "string") {
      if (!item.trim()) throw new Error(`${ctx} に空のパスは指定できません。`);
      return { file: resolve(baseDir, item.trim()) };
    }
    if (!isObj(item) || typeof item.file !== "string" || !item.file.trim()) {
      throw new Error(`${ctx}: "file" を指定してください。`);
    }
    const frame = parseStrictInt(item.frame, `${ctx}.frame`, 0, 1024);
    const scale = parseStrictInt(item.scale, `${ctx}.scale`, 1, 16);
    const width = parseStrictInt(item.width, `${ctx}.width`, 1, GENERIC_IMAGE_MAX_DIM);
    const height = parseStrictInt(item.height, `${ctx}.height`, 1, GENERIC_IMAGE_MAX_DIM);
    const padPx = parseStrictInt(item.padPx, `${ctx}.padPx`, 0, 256);
    let fit: GenericImageFit | undefined;
    if (item.fit !== undefined) {
      if (typeof item.fit !== "string" || !(VALID_GENERIC_IMAGE_FITS as readonly string[]).includes(item.fit)) {
        throw new Error(`${ctx}.fit "${String(item.fit)}" は無効です（${VALID_GENERIC_IMAGE_FITS.join(" / ")}）。`);
      }
      fit = item.fit as GenericImageFit;
    }
    let align: RpgMakerCellAlign | undefined;
    if (item.align !== undefined) {
      if (typeof item.align !== "string" || !(VALID_ALIGNS as readonly string[]).includes(item.align)) {
        throw new Error(`${ctx}.align "${String(item.align)}" は無効です（${VALID_ALIGNS.join(" / ")}）。`);
      }
      align = item.align as RpgMakerCellAlign;
    }
    if (item.bgColor !== undefined) {
      if (typeof item.bgColor !== "string" || !parseRpgMakerHexColor(item.bgColor)) {
        throw new Error(`${ctx}.bgColor "${String(item.bgColor)}" は #RRGGBB または #RRGGBBAA 形式で指定してください。`);
      }
    }
    let scenePreset: SceneLightingPreset | undefined;
    if (item.scenePreset !== undefined) {
      if (typeof item.scenePreset !== "string" || !isSceneLightingPreset(item.scenePreset)) {
        throw new Error(`${ctx}.scenePreset "${String(item.scenePreset)}" は無効です（${VALID_LIGHTING_PRESETS.join(" / ")}）。`);
      }
      scenePreset = item.scenePreset;
    }
    let lookOverride: LookPreset | undefined;
    if (item.look !== undefined) {
      if (typeof item.look !== "string" || !isLookPreset(item.look)) {
        throw new Error(`${ctx}.look "${String(item.look)}" は無効です（${LOOK_PRESETS.join(" / ")}）。`);
      }
      lookOverride = item.look;
    }
    for (const bk of ["trim", "flipX", "allVariants", "hd2dChannels"] as const) {
      if (item[bk] !== undefined && typeof item[bk] !== "boolean") {
        throw new Error(`${ctx}.${bk} は true / false で指定してください。`);
      }
    }
    const variants = parseVariantsList(item.variants, `${ctx}.variants`);
    if (typeof item.variant === "string" && item.variant.trim() && variants) {
      throw new Error(`${ctx}: variant と variants は同時に指定できません。`);
    }
    if (item.nameTemplate !== undefined && (typeof item.nameTemplate !== "string" || !item.nameTemplate.trim())) {
      throw new Error(`${ctx}.nameTemplate は空でない文字列で指定してください。`);
    }
    return {
      file: resolve(baseDir, item.file.trim()),
      ...(typeof item.name === "string" && item.name.trim() ? { name: item.name.trim() } : {}),
      ...(typeof item.clip === "string" && item.clip.trim() ? { clip: item.clip.trim() } : {}),
      ...(typeof item.variant === "string" && item.variant.trim() ? { variant: item.variant.trim() } : {}),
      ...(variants ? { variants } : {}),
      ...(typeof item.allVariants === "boolean" ? { allVariants: item.allVariants } : {}),
      ...(typeof item.nameTemplate === "string" ? { nameTemplate: item.nameTemplate.trim() } : {}),
      ...(frame !== undefined ? { frame } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(fit ? { fit } : {}),
      ...(align ? { align } : {}),
      ...(typeof item.bgColor === "string" ? { bgColor: item.bgColor } : {}),
      ...(typeof item.trim === "boolean" ? { trim: item.trim } : {}),
      ...(padPx !== undefined ? { padPx } : {}),
      ...(typeof item.flipX === "boolean" ? { flipX: item.flipX } : {}),
      ...(scenePreset ? { scenePreset } : {}),
      ...(lookOverride ? { lookOverride } : {}),
      ...(typeof item.hd2dChannels === "boolean" ? { hd2dChannels: item.hd2dChannels } : {}),
    };
  });
}

export function collectImageInputPaths(entries: readonly ImageEntryConfig[]): string[] {
  const out = new Set<string>();
  for (const e of entries) {
    const files = expandImageInputFileOrDir(e.file);
    for (const f of files) {
      if (f.endsWith(".scene.px.json")) {
        for (const p of collectBattlebackInputPaths(f)) out.add(p);
      } else {
        out.add(f);
      }
    }
  }
  return [...out];
}

function resolveEntryVariantList(
  entry: ImageEntryConfig,
  graphVariants: ReadonlySet<string> | null,
  defaults: { variants?: readonly string[]; allVariants?: boolean },
): Array<string | undefined> {
  // エントリ個別の指定（variant / variants / allVariants）をターゲット既定値より優先して解決する
  if (entry.variant) return [entry.variant];
  if (entry.variants && entry.variants.length > 0) return [...entry.variants];
  if (entry.allVariants !== undefined) {
    if (entry.allVariants && graphVariants && graphVariants.size > 0) return [...graphVariants];
    return [undefined];
  }
  if (defaults.variants && defaults.variants.length > 0) return [...defaults.variants];
  if (defaults.allVariants && graphVariants && graphVariants.size > 0) return [...graphVariants];
  return [undefined];
}

function assertNoNonGraphVariantSpec(
  filePath: string,
  entry: ImageEntryConfig,
  defaults: { variants?: readonly string[] },
): void {
  if (entry.variant || (entry.variants && entry.variants.length > 0) || (defaults.variants && defaults.variants.length > 0)) {
    throw new Error(
      `入力 "${basename(filePath)}"（PNG / シーン）には variant / variants を指定できません。バリアント展開は *.px.json グラフのみ対応です。`,
    );
  }
}

export function predictImageOutputPaths(
  sheetName: string,
  outDir: string,
  entries: readonly ImageEntryConfig[],
  opts: {
    readonly reportDir?: string;
    readonly noContact?: boolean;
    readonly variants?: readonly string[];
    readonly allVariants?: boolean;
    readonly nameTemplate?: string;
    readonly hd2dChannels?: boolean;
  } = {},
): string[] {
  const metaDir = opts.reportDir ? resolve(opts.reportDir) : resolve(outDir);
  const absOut = resolve(outDir);
  const safeSheet = validateRpgMakerFileStem(sheetName || "images", "image target name");
  const paths: string[] = [];

  for (const e of entries) {
    const files = expandImageInputFileOrDir(e.file);
    const useHd2d = e.hd2dChannels ?? opts.hd2dChannels ?? false;
    const tpl = e.nameTemplate ?? opts.nameTemplate;
    for (const f of files) {
      const explicitName = files.length === 1 ? e.name : undefined;
      const stem = stripExt(f);
      const isNonGraph = f.endsWith(".scene.px.json") || f.toLowerCase().endsWith(".png");
      if (isNonGraph) {
        assertNoNonGraphVariantSpec(f, e, { variants: opts.variants });
      }
      let graphVariants: Set<string> | null = null;
      if (!isNonGraph && existsSync(f)) {
        try {
          const probe = compileGraphText(readFileSync(f, "utf8"), {
            ...makeTrackedImageLoaders(f),
            basePath: resolve(f),
          });
          if (probe.graph) graphVariants = new Set(probe.graph.variants.keys());
        } catch {
          graphVariants = null;
        }
      }
      const vList = isNonGraph
        ? [undefined]
        : resolveEntryVariantList(e, graphVariants, { variants: opts.variants, allVariants: opts.allVariants });

      vList.forEach((vName, vIdx) => {
        const resolvedName = validateRpgMakerFileStem(
          resolveVariantNameTemplate(tpl, {
            atlas: safeSheet,
            name: explicitName ?? stem,
            variant: vName,
            index: vIdx,
            total: vList.length,
          }),
          "image name",
        );
        paths.push(join(absOut, `${resolvedName}.png`));
        if (useHd2d) {
          paths.push(
            join(absOut, `${resolvedName}.normal.png`),
            join(absOut, `${resolvedName}.emissive.png`),
            join(absOut, `${resolvedName}.specular.png`),
          );
          if (!opts.noContact) {
            paths.push(join(metaDir, `${resolvedName}.hd2d.contact.png`));
          }
        }
      });
    }
  }

  paths.push(join(metaDir, `${safeSheet}.image.json`));
  if (!opts.noContact) {
    paths.push(
      join(metaDir, `${safeSheet}.image.contact.png`),
      join(metaDir, `${safeSheet}.image.contact.light.png`),
    );
  }
  return paths;
}

function downsampleForSheet(src: PixelBuffer, maxW: number, maxH: number): { buf: PixelBuffer; label: string } {
  if (src.width <= maxW && src.height <= maxH) return { buf: src, label: "1X" };
  const div = Math.max(2, Math.ceil(src.width / maxW), Math.ceil(src.height / maxH));
  const w = Math.max(1, Math.floor(src.width / div));
  const h = Math.max(1, Math.floor(src.height / div));
  const out = new PixelBuffer(w, h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(src.height - 1, y * div);
    for (let x = 0; x < w; x++) {
      const sx = Math.min(src.width - 1, x * div);
      const sp = (sy * src.width + sx) * 4;
      const dp = (y * w + x) * 4;
      out.rgba[dp] = src.rgba[sp]!;
      out.rgba[dp + 1] = src.rgba[sp + 1]!;
      out.rgba[dp + 2] = src.rgba[sp + 2]!;
      out.rgba[dp + 3] = src.rgba[sp + 3]!;
    }
  }
  return { buf: out, label: `1/${div}X` };
}

function buildImageLineupSheet(
  results: readonly GenericImageResult[],
  title: string,
  themeName: SheetTheme,
): { width: number; height: number; rgba: Uint8Array } {
  const th = THEMES[themeName];
  const isLight = themeName === "light";
  const accentCyan: Rgba = isLight ? [24, 108, 184, 255] : [72, 232, 255, 255];
  const pad = 14;
  const gap = 14;
  const headerH = 34;

  const views = results.map((r) => {
    const ds = downsampleForSheet(r.buffer, 320, 220);
    return { r, view: ds.buf, scaleLabel: ds.label };
  });
  const cols = Math.min(4, Math.max(1, views.length));
  const cellW = Math.max(110, ...views.map((v) => v.view.width));
  const cellH = Math.max(64, ...views.map((v) => v.view.height));
  const rows = Math.ceil(views.length / cols);
  const labelH = 20;

  const totalW = Math.max(420, pad * 2 + cols * cellW + (cols - 1) * gap);
  const totalH = pad * 2 + headerH + 8 + rows * (cellH + labelH) + Math.max(0, rows - 1) * gap;
  const sc = new SheetCanvas(totalW, totalH, th.bg);
  sc.drawText(pad, pad, `${title.toUpperCase().slice(0, 28)}  IMAGE TARGET`, th.text, 2);
  sc.drawText(pad, pad + 18, `COUNT:${results.length}  LOSSLESS INTEGER SCALE`, th.subText, 1);

  const startY = pad + headerH + 8;
  views.forEach((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = pad + col * (cellW + gap);
    const cy = startY + row * (cellH + labelH + gap);
    const ox = cx + Math.floor((cellW - item.view.width) / 2);
    const oy = cy + Math.floor((cellH - item.view.height) / 2);
    sc.fillChecker(ox, oy, item.view.width, item.view.height, 8, th.checkerA, th.checkerB);
    sc.blitScaled(item.view, ox, oy, 1);
    sc.strokeRect(ox, oy, item.view.width, item.view.height, accentCyan);
    sc.drawText(cx, cy + cellH + 3, item.r.name.slice(0, 20).toUpperCase(), th.text, 1);
    sc.drawText(
      cx,
      cy + cellH + 11,
      `${item.r.buffer.width}X${item.r.buffer.height} ${item.r.scale}X (${item.scaleLabel})`,
      th.subText,
      1,
    );
  });

  return { width: totalW, height: totalH, rgba: sc.rgba };
}

function stageAndCommitImageWrites(
  writes: readonly { path: string; data: string | Uint8Array }[],
  protectedPaths: readonly string[],
): void {
  stageAndCommitFilesAtomic(writes, protectedPaths, "image");
}

/** `kind: "image"` / `pxgraph image` 共通実行本体。 */
export function runImageJob(config: ImageJobConfig): ImageJobSummary {
  if (config.entries.length === 0) {
    throw new Error("image ターゲットには 1 つ以上のエントリを指定してください。");
  }
  const absOut = resolve(config.outDir);
  const metaDir = config.reportDir ? resolve(config.reportDir) : absOut;
  const safeSheet = validateRpgMakerFileStem(config.name || "images", "image target name");

  const protectedInputs: string[] = config.configFilePath ? [resolve(config.configFilePath)] : [];
  const usedNames = new Set<string>();
  const assembled: GenericImageResult[] = [];
  const emitted: ImageJobEmitted[] = [];
  const warnings: string[] = [];
  const plannedWrites: Array<{ path: string; data: string | Uint8Array }> = [];

  for (const e of config.entries) {
    const files = expandImageInputFileOrDir(e.file);
    if (files.length === 0) {
      throw new Error(`image ターゲットの入力 "${e.file}" に対象ファイル（*.px.json / *.scene.px.json / *.png）が見つかりません。`);
    }
    const useHd2d = e.hd2dChannels ?? config.hd2dChannels ?? false;
    const tpl = e.nameTemplate ?? config.nameTemplate;
    const effScale = e.scale ?? config.scale;
    const effW = e.width ?? config.width;
    const effH = e.height ?? config.height;
    const effFit = e.fit ?? config.fit;
    const effAlign = e.align ?? config.align;
    const effBg = e.bgColor ?? config.bgColor;
    const effTrim = e.trim ?? config.trim ?? false;
    const effPad = e.padPx ?? config.padPx ?? 0;
    const effFlipX = e.flipX ?? config.flipX ?? false;
    const effPreset = e.scenePreset ?? config.scenePreset;
    const effLook = e.lookOverride ?? config.lookOverride;

    for (const f of files) {
      const absPath = resolve(f);
      if (!existsSync(absPath)) throw new Error(`入力ファイル "${f}" が見つかりません。`);
      protectedInputs.push(absPath);
      const relSrc = relative(config.baseDir, absPath).replace(/\\/g, "/");
      const explicitName = files.length === 1 ? e.name : undefined;
      const stem = stripExt(absPath);

      if (absPath.endsWith(".scene.px.json")) {
        assertNoNonGraphVariantSpec(absPath, e, { variants: config.variants });
        const text = readFileSync(absPath, "utf8");
        const compiled = compileSceneText(text);
        if (!compiled.scene) {
          throw new Error(`${f} のシーン検証失敗:\n${formatIssues(compiled.issues)}`);
        }
        for (const iss of compiled.issues) {
          if (iss.severity === "warning") warnings.push(`${stem}: ${iss.code}: ${iss.message}`);
        }
        const composed = composeScene(compiled.scene, makeSceneAssetLoader(absPath, protectedInputs, warnings), {
          ...(effPreset ? { lightingPresetOverride: effPreset } : {}),
          ...(useHd2d ? { lightingEnabledOverride: false } : {}),
        });
        const composeErrors = composed.issues.filter((i) => i.severity === "error");
        if (composeErrors.length > 0) {
          throw new Error(`${f} のシーン合成に失敗しました:\n${formatIssues(composeErrors)}`);
        }
        for (const iss of composed.issues) {
          if (iss.severity === "warning") warnings.push(`${stem}: ${iss.code}: ${iss.message}`);
        }
        if (composed.frames.length === 0) throw new Error(`${f}: 合成フレームが生成されませんでした。`);
        const fIdx = Math.min(composed.frames.length - 1, Math.max(0, e.frame ?? 0));
        const srcBuf = composed.frames[fIdx]!;
        const outName = validateRpgMakerFileStem(
          resolveVariantNameTemplate(tpl, {
            atlas: safeSheet,
            name: explicitName ?? stem,
            index: 0,
            total: 1,
          }),
          "image name",
        );
        if (usedNames.has(outName.toLowerCase())) {
          throw new Error(`画像出力名 "${outName}" が重複しています。name を分けて指定してください。`);
        }
        usedNames.add(outName.toLowerCase());

        const res = assembleGenericImage(srcBuf, {
          name: outName,
          source: relSrc,
          ...(effScale !== undefined ? { scale: effScale } : {}),
          ...(effW !== undefined ? { width: effW } : {}),
          ...(effH !== undefined ? { height: effH } : {}),
          ...(effFit ? { fit: effFit } : {}),
          ...(effAlign ? { align: effAlign } : {}),
          ...(effBg ? { bgColor: effBg } : {}),
          trim: effTrim,
          padPx: effPad,
          flipX: effFlipX,
          hd2dChannels: false, // scene uses pre-extracted channels
        });
        warnings.push(...res.warnings);
        assembled.push(res);

        const pngPath = join(absOut, `${outName}.png`);
        plannedWrites.push({ path: pngPath, data: encodePng(res.buffer.width, res.buffer.height, res.buffer.rgba) });

        let normalPngPath: string | undefined;
        let emissivePngPath: string | undefined;
        let specularPngPath: string | undefined;
        let hd2dContactPath: string | undefined;
        let hasEmissivePixels: boolean | undefined;

        if (useHd2d) {
          const rawNorm = composed.normalFrames[fIdx];
          const rawEm = composed.emissiveFrames[fIdx];
          const rawSpec = composed.specularFrames[fIdx];
          const bgAlpha = effBg ? (parseRpgMakerHexColor(effBg)?.[3] ?? 255) : 0;
          let ch: { normal: PixelBuffer; emissive: PixelBuffer; specular: PixelBuffer };
          if (rawNorm && rawEm && rawSpec) {
            const normEm = new PixelBuffer(srcBuf.width, srcBuf.height);
            for (let idx = 0; idx < srcBuf.width * srcBuf.height; idx++) {
              const p4 = idx * 4;
              const aa = srcBuf.rgba[p4 + 3]!;
              if (aa === 0) continue;
              if (rawEm.rgba[p4 + 3]! > 0) {
                normEm.rgba[p4] = rawEm.rgba[p4]!;
                normEm.rgba[p4 + 1] = rawEm.rgba[p4 + 1]!;
                normEm.rgba[p4 + 2] = rawEm.rgba[p4 + 2]!;
                normEm.rgba[p4 + 3] = aa;
              } else {
                normEm.rgba[p4] = 0;
                normEm.rgba[p4 + 1] = 0;
                normEm.rgba[p4 + 2] = 0;
                normEm.rgba[p4 + 3] = aa;
              }
            }
            ch = {
              normal: scaleGenericImageChannel(
                rawNorm,
                res.buffer.width,
                res.buffer.height,
                res.scale,
                res.fit,
                res.trimmedRect,
                res.placementOffset,
                effFlipX,
                true,
                bgAlpha > 0 ? [128, 128, 255, bgAlpha] : undefined,
                effPad,
              ),
              emissive: scaleGenericImageChannel(
                normEm,
                res.buffer.width,
                res.buffer.height,
                res.scale,
                res.fit,
                res.trimmedRect,
                res.placementOffset,
                effFlipX,
                false,
                bgAlpha > 0 ? [0, 0, 0, bgAlpha] : undefined,
                effPad,
              ),
              specular: scaleGenericImageChannel(
                rawSpec,
                res.buffer.width,
                res.buffer.height,
                res.scale,
                res.fit,
                res.trimmedRect,
                res.placementOffset,
                effFlipX,
                false,
                bgAlpha > 0 ? [28, 28, 28, bgAlpha] : undefined,
                effPad,
              ),
            };
          } else {
            ch = extractHd2dChannels(res.buffer);
          }
          normalPngPath = join(absOut, `${outName}.normal.png`);
          emissivePngPath = join(absOut, `${outName}.emissive.png`);
          specularPngPath = join(absOut, `${outName}.specular.png`);
          plannedWrites.push(
            { path: normalPngPath, data: encodePng(ch.normal.width, ch.normal.height, ch.normal.rgba) },
            { path: emissivePngPath, data: encodePng(ch.emissive.width, ch.emissive.height, ch.emissive.rgba) },
            { path: specularPngPath, data: encodePng(ch.specular.width, ch.specular.height, ch.specular.rgba) },
          );
          const audit = config.noContact
            ? analyzeHd2dChannels(res.buffer, ch.normal, ch.emissive, ch.specular)
            : (() => {
                const sheetRes = buildHd2dChannelsContactSheet(res.buffer, ch, outName, "dark");
                hd2dContactPath = join(metaDir, `${outName}.hd2d.contact.png`);
                plannedWrites.push({
                  path: hd2dContactPath,
                  data: encodePng(sheetRes.sheet.width, sheetRes.sheet.height, sheetRes.sheet.rgba),
                });
                return sheetRes.audit;
              })();
          hasEmissivePixels = audit.emissivePixels > 0;
          for (const aw of audit.warnings) warnings.push(`${outName}: ${aw.code}: ${aw.message}`);
        }

        emitted.push({
          name: outName,
          source: relSrc,
          pngPath,
          ...(normalPngPath ? { normalPngPath } : {}),
          ...(emissivePngPath ? { emissivePngPath } : {}),
          ...(specularPngPath ? { specularPngPath } : {}),
          ...(hd2dContactPath ? { hd2dContactPath } : {}),
          width: res.buffer.width,
          height: res.buffer.height,
          scale: res.scale,
          fit: res.fit,
          ...(hasEmissivePixels !== undefined ? { hasEmissivePixels } : {}),
        });
        continue;
      }

      if (absPath.toLowerCase().endsWith(".png")) {
        assertNoNonGraphVariantSpec(absPath, e, { variants: config.variants });
        const dec = decodePng(readFileSync(absPath));
        const srcBuf = new PixelBuffer(dec.width, dec.height);
        srcBuf.rgba.set(dec.rgba);
        const outName = validateRpgMakerFileStem(
          resolveVariantNameTemplate(tpl, {
            atlas: safeSheet,
            name: explicitName ?? stem,
            index: 0,
            total: 1,
          }),
          "image name",
        );
        if (usedNames.has(outName.toLowerCase())) {
          throw new Error(`画像出力名 "${outName}" が重複しています。name を分けて指定してください。`);
        }
        usedNames.add(outName.toLowerCase());
        const res = assembleGenericImage(srcBuf, {
          name: outName,
          source: relSrc,
          ...(effScale !== undefined ? { scale: effScale } : {}),
          ...(effW !== undefined ? { width: effW } : {}),
          ...(effH !== undefined ? { height: effH } : {}),
          ...(effFit ? { fit: effFit } : {}),
          ...(effAlign ? { align: effAlign } : {}),
          ...(effBg ? { bgColor: effBg } : {}),
          trim: effTrim,
          padPx: effPad,
          flipX: effFlipX,
          hd2dChannels: useHd2d,
        });
        warnings.push(...res.warnings);
        assembled.push(res);
        const pngPath = join(absOut, `${outName}.png`);
        plannedWrites.push({ path: pngPath, data: encodePng(res.buffer.width, res.buffer.height, res.buffer.rgba) });
        let normalPngPath: string | undefined;
        let emissivePngPath: string | undefined;
        let specularPngPath: string | undefined;
        let hd2dContactPath: string | undefined;
        let hasEmissivePixels: boolean | undefined;
        if (useHd2d) {
          const ch = extractHd2dChannels(res.buffer);
          normalPngPath = join(absOut, `${outName}.normal.png`);
          emissivePngPath = join(absOut, `${outName}.emissive.png`);
          specularPngPath = join(absOut, `${outName}.specular.png`);
          plannedWrites.push(
            { path: normalPngPath, data: encodePng(ch.normal.width, ch.normal.height, ch.normal.rgba) },
            { path: emissivePngPath, data: encodePng(ch.emissive.width, ch.emissive.height, ch.emissive.rgba) },
            { path: specularPngPath, data: encodePng(ch.specular.width, ch.specular.height, ch.specular.rgba) },
          );
          const audit = config.noContact
            ? analyzeHd2dChannels(res.buffer, ch.normal, ch.emissive, ch.specular)
            : (() => {
                const sheetRes = buildHd2dChannelsContactSheet(res.buffer, ch, outName, "dark");
                hd2dContactPath = join(metaDir, `${outName}.hd2d.contact.png`);
                plannedWrites.push({
                  path: hd2dContactPath,
                  data: encodePng(sheetRes.sheet.width, sheetRes.sheet.height, sheetRes.sheet.rgba),
                });
                return sheetRes.audit;
              })();
          hasEmissivePixels = audit.emissivePixels > 0;
          for (const aw of audit.warnings) warnings.push(`${outName}: ${aw.code}: ${aw.message}`);
        }
        emitted.push({
          name: outName,
          source: relSrc,
          pngPath,
          ...(normalPngPath ? { normalPngPath } : {}),
          ...(emissivePngPath ? { emissivePngPath } : {}),
          ...(specularPngPath ? { specularPngPath } : {}),
          ...(hd2dContactPath ? { hd2dContactPath } : {}),
          width: res.buffer.width,
          height: res.buffer.height,
          scale: res.scale,
          fit: res.fit,
          ...(hasEmissivePixels !== undefined ? { hasEmissivePixels } : {}),
        });
        continue;
      }

      // 標準 *.px.json グラフ
      const text = readFileSync(absPath, "utf8");
      const { loadImage, loadStyle, loadGraph } = makeTrackedImageLoaders(absPath, protectedInputs);
      const probe = compileGraphText(text, {
        loadImage,
        loadStyle,
        loadGraph,
        basePath: absPath,
        ...(effLook ? { lookOverride: effLook } : {}),
      });
      if (!probe.graph) {
        throw new Error(`${f} の検証失敗:\n${formatIssues(probe.issues)}`);
      }
      const vList = resolveEntryVariantList(e, new Set(probe.graph.variants.keys()), {
        variants: config.variants,
        allVariants: config.allVariants,
      });

      for (let vIdx = 0; vIdx < vList.length; vIdx++) {
        const vName = vList[vIdx];
        const compiled =
          vName || e.clip
            ? compileGraphText(text, {
                loadImage,
                loadStyle,
                loadGraph,
                basePath: absPath,
                ...(vName ? { variant: vName } : {}),
                ...(e.clip ? { clip: e.clip } : {}),
                ...(effLook ? { lookOverride: effLook } : {}),
              })
            : probe;
        if (!compiled.graph) {
          throw new Error(`${f}${vName ? ` (${vName})` : ""} の検証失敗:\n${formatIssues(compiled.issues)}`);
        }
        const outName = validateRpgMakerFileStem(
          resolveVariantNameTemplate(tpl, {
            atlas: safeSheet,
            name: explicitName ?? stem,
            variant: vName,
            index: vIdx,
            total: vList.length,
          }),
          "image name",
        );
        if (usedNames.has(outName.toLowerCase())) {
          throw new Error(`画像出力名 "${outName}" が重複しています。name または nameTemplate を見直してください。`);
        }
        usedNames.add(outName.toLowerCase());

        const rendered = renderGraph(compiled.graph);
        const ignoreSet = new Set(compiled.graph.lintIgnore ?? []);
        for (const iss of compiled.issues) {
          if (iss.severity === "warning" && !ignoreSet.has(iss.code)) {
            warnings.push(`${outName}: ${iss.code}: ${iss.message}`);
          }
        }
        for (const rw of rendered.diagnostics.warnings) {
          if (rw.code === "W_DOUBLE_OUTLINE") continue;
          if (rw.code === "W_CLIPPED" && (effW !== undefined || effH !== undefined || effFit === "tile")) continue;
          if (!ignoreSet.has(rw.code)) {
            warnings.push(`${outName}: ${rw.code}: ${rw.message}`);
          }
        }
        const fIdx = Math.min(rendered.frames.length - 1, Math.max(0, e.frame ?? 0));
        const res = assembleGenericImage(rendered.frames[fIdx]!, {
          name: outName,
          source: relSrc,
          ...(effScale !== undefined ? { scale: effScale } : {}),
          ...(effW !== undefined ? { width: effW } : {}),
          ...(effH !== undefined ? { height: effH } : {}),
          ...(effFit ? { fit: effFit } : {}),
          ...(effAlign ? { align: effAlign } : {}),
          ...(effBg ? { bgColor: effBg } : {}),
          trim: effTrim,
          padPx: effPad,
          flipX: effFlipX,
          hd2dChannels: useHd2d,
        });
        warnings.push(...res.warnings);
        assembled.push(res);

        const pngPath = join(absOut, `${outName}.png`);
        plannedWrites.push({ path: pngPath, data: encodePng(res.buffer.width, res.buffer.height, res.buffer.rgba) });
        let normalPngPath: string | undefined;
        let emissivePngPath: string | undefined;
        let specularPngPath: string | undefined;
        let hd2dContactPath: string | undefined;
        let hasEmissivePixels: boolean | undefined;

        if (useHd2d) {
          const ch = extractHd2dChannels(res.buffer);
          normalPngPath = join(absOut, `${outName}.normal.png`);
          emissivePngPath = join(absOut, `${outName}.emissive.png`);
          specularPngPath = join(absOut, `${outName}.specular.png`);
          plannedWrites.push(
            { path: normalPngPath, data: encodePng(ch.normal.width, ch.normal.height, ch.normal.rgba) },
            { path: emissivePngPath, data: encodePng(ch.emissive.width, ch.emissive.height, ch.emissive.rgba) },
            { path: specularPngPath, data: encodePng(ch.specular.width, ch.specular.height, ch.specular.rgba) },
          );
          const audit = analyzeHd2dChannels(res.buffer, ch.normal, ch.emissive, ch.specular, {
            ...(compiled.graph.lintIgnore ? { lintIgnore: compiled.graph.lintIgnore } : {}),
          });
          if (!config.noContact) {
            const sheetRes = buildHd2dChannelsContactSheet(res.buffer, ch, outName, "dark", audit);
            hd2dContactPath = join(metaDir, `${outName}.hd2d.contact.png`);
            plannedWrites.push({
              path: hd2dContactPath,
              data: encodePng(sheetRes.sheet.width, sheetRes.sheet.height, sheetRes.sheet.rgba),
            });
          }
          hasEmissivePixels = audit.emissivePixels > 0;
          for (const aw of audit.warnings) {
            warnings.push(`${outName}: ${aw.code}: ${aw.message}`);
          }
        }

        emitted.push({
          name: outName,
          source: relSrc,
          pngPath,
          ...(normalPngPath ? { normalPngPath } : {}),
          ...(emissivePngPath ? { emissivePngPath } : {}),
          ...(specularPngPath ? { specularPngPath } : {}),
          ...(hd2dContactPath ? { hd2dContactPath } : {}),
          width: res.buffer.width,
          height: res.buffer.height,
          scale: res.scale,
          fit: res.fit,
          ...(hasEmissivePixels !== undefined ? { hasEmissivePixels } : {}),
        });
      }
    }
  }

  if (config.strict && warnings.length > 0) {
    throw new Error(
      `警告 ${warnings.length} 件が発生したため書き込みを中断しました（--strict）:\n${warnings.map((w) => `  - ${w}`).join("\n")}`,
    );
  }

  const jsonPath = join(metaDir, `${safeSheet}.image.json`);
  let contactDarkPath: string | undefined;
  let contactLightPath: string | undefined;
  if (!config.noContact) {
    contactDarkPath = join(metaDir, `${safeSheet}.image.contact.png`);
    contactLightPath = join(metaDir, `${safeSheet}.image.contact.light.png`);
    const dk = buildImageLineupSheet(assembled, safeSheet, "dark");
    const lt = buildImageLineupSheet(assembled, safeSheet, "light");
    plannedWrites.push(
      { path: contactDarkPath, data: encodePng(dk.width, dk.height, dk.rgba) },
      { path: contactLightPath, data: encodePng(lt.width, lt.height, lt.rgba) },
    );
  }

  plannedWrites.push({
    path: jsonPath,
    data:
      JSON.stringify(
        {
          version: 1,
          generator: "pxgraph",
          kind: "image",
          images: emitted.map((em) => ({
            name: em.name,
            file: basename(em.pngPath),
            ...(em.normalPngPath
              ? {
                  hd2dChannels: {
                    normal: basename(em.normalPngPath),
                    emissive: basename(em.emissivePngPath!),
                    specular: basename(em.specularPngPath!),
                    ...(em.hd2dContactPath ? { contact: basename(em.hd2dContactPath) } : {}),
                    ...(em.hasEmissivePixels !== undefined ? { hasEmissivePixels: em.hasEmissivePixels } : {}),
                  },
                }
              : {}),
            source: em.source,
            size: [em.width, em.height],
            scale: em.scale,
            fit: em.fit,
          })),
          ...(contactDarkPath ? { contactDark: basename(contactDarkPath) } : {}),
          ...(contactLightPath ? { contactLight: basename(contactLightPath) } : {}),
          warnings,
        },
        null,
        2,
      ) + "\n",
  });

  stageAndCommitImageWrites(plannedWrites, protectedInputs);

  return {
    name: safeSheet,
    images: emitted,
    jsonPath,
    ...(contactDarkPath ? { contactDarkPath } : {}),
    ...(contactLightPath ? { contactLightPath } : {}),
    warnings,
  };
}
