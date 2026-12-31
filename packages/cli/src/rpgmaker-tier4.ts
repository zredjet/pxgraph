// Phase 33: RPG ツクール MZ Tier 4 CLI パッカー
// - `pxgraph rpgmaker-weapons`: img/system/Weapons1~3.png（576×384、96×64 セル、3 コマ × 12 武器/ページ、実配置ページのみ出力）
// - `pxgraph rpgmaker-states`: img/system/States.png（8 列 × N 行 @ 96×96、既存追記・自己上書き防止対応）
// - `pxgraph rpgmaker-balloon`: img/system/Balloon.png（8 列 × N 行 @ 48×48、既存追記・自己上書き防止対応）
// - `pxgraph rpgmaker-enemies`: img/enemies/・img/sv_enemies/（余白トリム・厳密整数拡大・1x 接地影・衝突検査・並置確認シート）
// - `pxgraph rpgmaker-battleback`: img/battlebacks1/・battlebacks2/（1000×740、*.px.json ＆ *.scene.px.json 対応、Front/SV 安全枠）

import {
  PixelBuffer,
  RPGMAKER_BALLOON_CELL_SIZE,
  RPGMAKER_BATTLEBACK_DEFAULT_H,
  RPGMAKER_BATTLEBACK_DEFAULT_W,
  RPGMAKER_STATES_CELL_SIZE,
  RPGMAKER_WEAPON_CELL_H,
  RPGMAKER_WEAPON_CELL_W,
  VALID_LIGHTING_PRESETS,
  analyzeHd2dChannels,
  assembleRpgMakerBattleback,
  assembleRpgMakerEnemy,
  assembleRpgMakerRowAnimSheet,
  assembleRpgMakerWeapons,
  compileGraphText,
  compileSceneText,
  composeScene,
  extractHd2dChannels,
  isSceneLightingPreset,
  parseRpgMakerHexColor,
  renderGraph,
  scaleRpgMakerBattlebackChannel,
  validateRpgMakerFileStem,
  type ImageLoader,
  type JsonObject,
  type JsonValue,
  type Rgba,
  type RpgMakerBattlebackFit,
  type RpgMakerBattlebackLayer,
  type RpgMakerBattlebackResult,
  type RpgMakerCellAlign,
  type RpgMakerEnemyResult,
  type RpgMakerEnemyView,
  type RpgMakerRowAnimInput,
  type RpgMakerRowAnimResult,
  type RpgMakerWeaponInput,
  type RpgMakerWeaponPageResult,
  type RpgMakerWeaponsResult,
  type SceneAssetLoader,
  type SceneLightingPreset,
} from "@pxgraph/core";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { intersectLintIgnore, normalizePathKey, stageAndCommitFilesAtomic } from "./build-cache";
import { SheetCanvas, THEMES, buildHd2dChannelsContactSheet, type SheetTheme } from "./contact";
import { formatIssues } from "./format";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { expandGraphPaths } from "./pack";
import { decodePng, encodePng } from "./png";

const VALID_ALIGNS: readonly RpgMakerCellAlign[] = ["center", "bottom-center", "top-left"];
const VALID_BATTLEBACK_FITS: readonly RpgMakerBattlebackFit[] = ["cover", "contain", "tile"];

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
  return basename(filePath)
    .replace(/\.scene\.px\.json$/, "")
    .replace(/\.px\.json$/, "")
    .replace(/\.json$/, "")
    .replace(/\.png$/i, "");
}

function stageAndCommitWrites(
  writes: readonly { path: string; data: string | Uint8Array }[],
  protectedPaths: readonly string[],
  _outDir: string,
): void {
  stageAndCommitFilesAtomic(writes, protectedPaths, "rpgmaker-tier4");
}

function makeImageLoader(graphPath: string, tracked?: string[]): ImageLoader {
  const baseDir = dirname(resolve(graphPath));
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (tracked) tracked.push(full);
    if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
    try {
      return decodePng(readFileSync(full));
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
}

function makeSceneAssetLoader(scenePath: string, tracked?: string[]): SceneAssetLoader {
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
      loadImage: makeImageLoader(full, tracked),
      loadStyle: makeStyleLoader(full),
      loadGraph: makeGraphLoader(full),
      basePath: full,
      ...(req.clip ? { clip: req.clip } : {}),
      ...(req.variant ? { variant: req.variant } : {}),
      ...(overrides && overrides.size > 0 ? { overrides } : {}),
      ...(styleOverride ? { styleOverride } : {}),
    });
    if (!compiled.graph) return { error: formatIssues(compiled.issues) };
    const render = renderGraph(compiled.graph);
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

/** `*.scene.px.json` 内で参照されている全サブグラフパスを収集する（`pxgraph build --watch` 監視用）。 */
export function collectBattlebackInputPaths(filePath: string): string[] {
  const abs = resolve(filePath);
  const out = new Set<string>([abs]);
  if (!abs.endsWith(".scene.px.json") || !existsSync(abs)) return [...out];
  try {
    const baseDir = dirname(abs);
    const compiled = compileSceneText(readFileSync(abs, "utf8"));
    const sc = compiled.scene;
    if (!sc) return [...out];
    const addRel = (g: string | undefined) => {
      if (g) out.add(isAbsolute(g) ? g : resolve(baseDir, g));
    };
    if (sc.style) addRel(sc.style);
    if (sc.parallax) addRel(sc.parallax.graph);
    for (const fg of sc.foreground ?? []) addRel(fg.graph);
    for (const ts of sc.tilesets.values()) addRel(ts.graph);
    for (const ent of sc.entities) addRel(ent.graph);
    for (const h of sc.hud) addRel(h.graph);
  } catch {
    // 検証エラーはビルド本体で報告する
  }
  return [...out];
}

function loadGraphFrames(
  filePath: string,
  baseDir: string,
  opts: {
    clip?: string;
    variant?: string;
    allVariants?: boolean;
    explicitName?: string;
    allowClipped?: boolean;
    trackedInputs?: string[];
  } = {},
): Array<{
  name: string;
  source: string;
  absPath: string;
  frames: PixelBuffer[];
  loop: boolean;
  warnings: string[];
  lintIgnore?: readonly string[];
}> {
  const absPath = resolve(filePath);
  if (!existsSync(absPath)) throw new Error(`入力グラフ "${filePath}" が見つかりません。`);
  const text = readFileSync(absPath, "utf8");
  const loadImage = makeImageLoader(absPath, opts.trackedInputs);
  const loadStyle = makeStyleLoader(absPath);
  const loadGraph = makeGraphLoader(absPath);
  const stemName = stripExt(absPath);
  const relSrc = relative(baseDir, absPath).replace(/\\/g, "/");

  const probe = compileGraphText(text, { loadImage, loadStyle, loadGraph, basePath: absPath });
  if (!probe.graph) {
    throw new Error(`${filePath} の検証失敗:\n${formatIssues(probe.issues)}`);
  }

  const variants: Array<string | undefined> = opts.variant
    ? [opts.variant]
    : opts.allVariants && probe.graph.variants.size > 0
      ? [...probe.graph.variants.keys()]
      : [undefined];

  const results: Array<{
    name: string;
    source: string;
    absPath: string;
    frames: PixelBuffer[];
    loop: boolean;
    warnings: string[];
    lintIgnore?: readonly string[];
  }> = [];
  for (const vName of variants) {
    const compiled =
      vName || opts.clip
        ? compileGraphText(text, {
            loadImage,
            loadStyle,
            loadGraph,
            basePath: absPath,
            ...(vName ? { variant: vName } : {}),
            ...(opts.clip ? { clip: opts.clip } : {}),
          })
        : probe;
    if (!compiled.graph) {
      throw new Error(`${filePath}${vName ? ` (${vName})` : ""} の検証失敗:\n${formatIssues(compiled.issues)}`);
    }
    const rendered = renderGraph(compiled.graph);
    const warnings: string[] = [];
    for (const iss of compiled.issues) {
      if (iss.severity === "warning") warnings.push(`${iss.code}: ${iss.message}`);
    }
    for (const w of rendered.diagnostics.warnings) {
      if (w.code === "W_DOUBLE_OUTLINE") continue;
      if (w.code === "W_CLIPPED" && opts.allowClipped) continue;
      warnings.push(`${w.code}: ${w.message}`);
    }
    // 単一明示 variant 指定時は explicitName をそのまま維持し、allVariants 展開時はサフィックスを付与する
    const resolvedName = opts.explicitName
      ? variants.length > 1 && vName
        ? `${opts.explicitName}_${vName}`
        : opts.explicitName
      : vName
        ? `${stemName}_${vName}`
        : stemName;

    results.push({
      name: resolvedName,
      source: relSrc,
      absPath,
      frames: rendered.frames,
      loop: compiled.graph.canvas.loop,
      warnings,
      ...(compiled.graph.lintIgnore ? { lintIgnore: compiled.graph.lintIgnore } : {}),
    });
  }
  return results;
}

function downsampleForContact(src: PixelBuffer, maxW: number, maxH: number): { buf: PixelBuffer; label: string } {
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

function loadBasePngAsBuffer(pngPath: string): PixelBuffer {
  if (!existsSync(pngPath)) throw new Error(`ベース PNG "${pngPath}" が見つかりません。`);
  const dec = decodePng(readFileSync(pngPath));
  const buf = new PixelBuffer(dec.width, dec.height);
  buf.rgba.set(dec.rgba);
  return buf;
}

function expandInputFileOrDir(p: string): string[] {
  if (existsSync(p) && statSync(p).isDirectory()) return expandGraphPaths([p]);
  return [p];
}

function readNextOpt(args: string[], idx: number): string | null {
  const v = args[idx];
  if (!v || v.startsWith("-")) return null;
  return v;
}

function parseStrictInt(val: JsonValue | undefined, label: string, min: number, max: number): number | undefined {
  if (val === undefined) return undefined;
  if (typeof val !== "number" || !Number.isInteger(val) || val < min || val > max) {
    throw new Error(`${label} (${String(val)}) は ${min}〜${max} の整数で指定してください。`);
  }
  return val;
}

// ============================================================
// 1. Weapons1~3.png
// ============================================================

export interface RpgMakerWeaponEntryConfig {
  readonly file: string;
  readonly name?: string;
  readonly slot?: number;
  readonly clip?: string;
  readonly variant?: string;
  readonly allVariants?: boolean;
  readonly scale?: number;
  readonly align?: RpgMakerCellAlign;
  readonly flipX?: boolean;
}

export interface RpgMakerWeaponsJobConfig {
  readonly name: string;
  readonly outDir: string;
  readonly baseDir: string;
  readonly configFilePath?: string;
  readonly entries: readonly RpgMakerWeaponEntryConfig[];
  readonly cellW?: number;
  readonly cellH?: number;
  readonly scale?: number;
  readonly align?: RpgMakerCellAlign;
  readonly flipX?: boolean;
  readonly allVariants?: boolean;
  readonly strict?: boolean;
  readonly hd2dChannels?: boolean;
  readonly reportDir?: string;
  readonly noContact?: boolean;
}

export interface RpgMakerWeaponsJobSummary {
  readonly name: string;
  readonly cellSize: readonly [number, number];
  readonly weaponCount: number;
  readonly pages: readonly {
    readonly pageIndex: number;
    readonly pngPath: string;
    readonly normalPngPath?: string;
    readonly emissivePngPath?: string;
    readonly specularPngPath?: string;
    readonly contactDarkPath?: string;
    readonly contactLightPath?: string;
    readonly hd2dContactPath?: string;
    readonly hasEmissivePixels?: boolean;
    readonly width: number;
    readonly height: number;
    readonly count: number;
  }[];
  readonly jsonPath: string;
  readonly warnings: readonly string[];
}

export function parseRpgMakerWeaponEntries(raw: JsonValue, baseDir: string, label: string): RpgMakerWeaponEntryConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`${label} は 1 件以上の武器定義配列で指定してください。`);
  }
  return raw.map((item, i) => {
    const ctx = `${label}[${i}]`;
    if (typeof item === "string") {
      if (!item.trim()) throw new Error(`${ctx} に空のパスは指定できません。`);
      return { file: resolve(baseDir, item) };
    }
    if (!isObj(item) || typeof item.file !== "string" || !item.file.trim()) {
      throw new Error(`${ctx}: "file" を指定してください。`);
    }
    const slot = parseStrictInt(item.slot, `${ctx}.slot`, 0, 35);
    const scale = parseStrictInt(item.scale, `${ctx}.scale`, 1, 16);
    let align: RpgMakerCellAlign | undefined;
    if (item.align !== undefined) {
      if (typeof item.align !== "string" || !(VALID_ALIGNS as readonly string[]).includes(item.align)) {
        throw new Error(`${ctx}.align "${String(item.align)}" は無効です（center / bottom-center / top-left）。`);
      }
      align = item.align as RpgMakerCellAlign;
    }
    if (item.flipX !== undefined && typeof item.flipX !== "boolean") throw new Error(`${ctx}.flipX は boolean で指定してください。`);
    if (item.allVariants !== undefined && typeof item.allVariants !== "boolean") throw new Error(`${ctx}.allVariants は boolean で指定してください。`);
    return {
      file: resolve(baseDir, item.file),
      ...(typeof item.name === "string" && item.name.trim() ? { name: item.name.trim() } : {}),
      ...(slot !== undefined ? { slot } : {}),
      ...(typeof item.clip === "string" ? { clip: item.clip } : {}),
      ...(typeof item.variant === "string" ? { variant: item.variant } : {}),
      ...(typeof item.allVariants === "boolean" ? { allVariants: item.allVariants } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(align ? { align } : {}),
      ...(typeof item.flipX === "boolean" ? { flipX: item.flipX } : {}),
    };
  });
}

export function collectRpgMakerWeaponInputPaths(entries: readonly RpgMakerWeaponEntryConfig[]): string[] {
  return entries.map((e) => e.file);
}

/** build.ts 事前出力衝突予約用：Weapons ターゲットが生成し得る全ページ PNG・確認シート・JSON パスを算出する。 */
export function predictRpgMakerWeaponOutputPaths(
  stem: string,
  outDir: string,
  entries: readonly RpgMakerWeaponEntryConfig[],
  defaultAllVariants = false,
  hd2dChannels = false,
  options?: { readonly reportDir?: string; readonly noContact?: boolean },
): string[] {
  const safeName = validateRpgMakerFileStem(stem || "Weapons", "weapons name");
  const metaDir = options?.reportDir ? resolve(options.reportDir) : outDir;
  const writeContact = !options?.noContact;
  const usedSlots = new Set<number>();
  const pageIndices = new Set<number>();

  const countEntryItems = (e: RpgMakerWeaponEntryConfig): number => {
    const files = expandInputFileOrDir(e.file);
    let total = 0;
    for (const f of files) {
      if (!existsSync(f)) {
        total += 1;
        continue;
      }
      if (!e.variant && (e.allVariants ?? defaultAllVariants)) {
        try {
          const probe = compileGraphText(readFileSync(f, "utf8"), {
            loadImage: makeImageLoader(f),
            loadStyle: makeStyleLoader(f),
            loadGraph: makeGraphLoader(f),
            basePath: resolve(f),
          });
          total += probe.graph && probe.graph.variants.size > 0 ? probe.graph.variants.size : 1;
        } catch {
          total += 1;
        }
      } else {
        total += 1;
      }
    }
    return total;
  };

  const ordered = [
    ...entries.filter((e) => e.slot !== undefined),
    ...entries.filter((e) => e.slot === undefined),
  ];
  for (const e of ordered) {
    const n = countEntryItems(e);
    for (let i = 0; i < n; i++) {
      let s = e.slot !== undefined ? e.slot + i : 0;
      if (e.slot === undefined) {
        while (s < 36 && usedSlots.has(s)) s++;
      }
      if (s >= 0 && s < 36) {
        usedSlots.add(s);
        pageIndices.add(Math.floor(s / 12));
      }
    }
  }
  const paths = [join(metaDir, `${safeName}.weapons.json`)];
  for (const pi of [...pageIndices].sort((a, b) => a - b)) {
    const pStem = `${safeName}${pi + 1}`;
    paths.push(
      join(outDir, `${pStem}.png`),
      ...(writeContact ? [join(metaDir, `${pStem}.contact.png`), join(metaDir, `${pStem}.contact.light.png`)] : []),
      ...(hd2dChannels
        ? [
            join(outDir, `${pStem}.normal.png`),
            join(outDir, `${pStem}.emissive.png`),
            join(outDir, `${pStem}.specular.png`),
            ...(writeContact ? [join(metaDir, `${pStem}.hd2d.contact.png`)] : []),
          ]
        : []),
    );
  }
  return paths;
}

function buildWeaponsContactSheet(
  res: RpgMakerWeaponsResult,
  page: RpgMakerWeaponPageResult,
  title: string,
  themeName: SheetTheme,
): { width: number; height: number; rgba: Uint8Array } {
  const th = THEMES[themeName];
  const isLight = themeName === "light";
  const accentCyan = isLight ? CYAN_LIGHT : CYAN_DARK;
  const accentEmerald = isLight ? EMERALD_LIGHT : EMERALD_DARK;
  const pad = 14;
  const headerH = 34;
  const view = downsampleForContact(page.buffer, 576, 384);
  const totalW = Math.max(480, pad * 2 + view.buf.width);
  const totalH = pad * 2 + headerH + 14 + view.buf.height;
  const sc = new SheetCanvas(totalW, totalH, th.bg);
  sc.drawText(pad, pad, `${title.toUpperCase()}  MZ SV WEAPONS`, th.text, 2);
  sc.drawText(
    pad,
    pad + 18,
    `${page.buffer.width}X${page.buffer.height}PX  CELL:${res.cellSize[0]}X${res.cellSize[1]}  WEAPONS:${page.placements.length}/12 (${view.label})`,
    th.subText,
    1,
  );
  const boxY = pad + headerH + 10;
  sc.fillChecker(pad, boxY, view.buf.width, view.buf.height, 8, th.checkerA, th.checkerB);
  sc.blitScaled(view.buf, pad, boxY, 1);
  const sx = view.buf.width / page.buffer.width;
  const sy = view.buf.height / page.buffer.height;
  for (const pl of page.placements) {
    const rx = pad + Math.round(pl.pixelRect[0] * sx);
    const ry = boxY + Math.round(pl.pixelRect[1] * sy);
    const rw = Math.max(2, Math.round(pl.pixelRect[2] * sx));
    const rh = Math.max(2, Math.round(pl.pixelRect[3] * sy));
    sc.strokeRect(rx, ry, rw, rh, accentCyan);
    sc.drawText(rx + 2, ry + 2, `#${pl.weaponId} ${pl.name.slice(0, 12).toUpperCase()}`, accentEmerald, 1);
  }
  sc.strokeRect(pad, boxY, view.buf.width, view.buf.height, th.border);
  return { width: totalW, height: totalH, rgba: sc.rgba };
}

export function runRpgMakerWeaponsJob(config: RpgMakerWeaponsJobConfig): RpgMakerWeaponsJobSummary {
  const safeName = validateRpgMakerFileStem(config.name || "Weapons", "weapons name");
  const inputs: RpgMakerWeaponInput[] = [];
  const loadWarnings: string[] = [];
  const protectedInputs: string[] = config.configFilePath ? [config.configFilePath] : [];
  const seenNames = new Set<string>();
  const weaponLintIgnoreByName = new Map<string, readonly string[] | undefined>();

  for (const e of config.entries) {
    const files = expandInputFileOrDir(e.file);
    let seq = 0;
    for (const f of files) {
      const loaded = loadGraphFrames(f, config.baseDir, {
        explicitName: files.length === 1 ? e.name : undefined,
        clip: e.clip,
        variant: e.variant,
        allVariants: e.allVariants ?? config.allVariants,
        allowClipped: false,
        trackedInputs: protectedInputs,
      });
      for (const item of loaded) {
        protectedInputs.push(item.absPath);
        weaponLintIgnoreByName.set(item.name, item.lintIgnore);
        for (const w of item.warnings) loadWarnings.push(`${item.name}: ${w}`);
        const nameKey = item.name.toLowerCase();
        if (seenNames.has(nameKey)) {
          throw new Error(`武器名 "${item.name}" が重複しています。各エントリの name を一意にしてください。`);
        }
        seenNames.add(nameKey);
        inputs.push({
          name: item.name,
          source: item.source,
          frames: item.frames,
          loop: false, // MZ Sprite_Weapon はワンショット 3 コマ振り
          ...(e.slot !== undefined ? { slot: e.slot + seq } : {}),
          ...(e.scale !== undefined ? { scale: e.scale } : {}),
          ...(e.align ? { align: e.align } : {}),
          ...(e.flipX !== undefined ? { flipX: e.flipX } : {}),
        });
        seq++;
      }
    }
  }

  const assembled = assembleRpgMakerWeapons(inputs, {
    baseName: safeName,
    ...(config.cellW !== undefined ? { cellW: config.cellW } : {}),
    ...(config.cellH !== undefined ? { cellH: config.cellH } : {}),
    ...(config.scale !== undefined ? { defaultScale: config.scale } : {}),
    ...(config.align ? { defaultAlign: config.align } : {}),
    ...(config.flipX !== undefined ? { defaultFlipX: config.flipX } : {}),
  });

  const warnings = [...loadWarnings, ...assembled.warnings];
  const metaDir = config.reportDir ? resolve(config.reportDir) : resolve(config.outDir);
  const writeContact = !config.noContact;

  const plannedWrites: Array<{ path: string; data: string | Uint8Array }> = [];
  const pages: RpgMakerWeaponsJobSummary["pages"][number][] = [];
  for (const p of assembled.pages) {
    const stem = p.fileName.replace(/\.png$/i, "");
    const pngPath = join(config.outDir, p.fileName);
    const darkPath = writeContact ? join(metaDir, `${stem}.contact.png`) : undefined;
    const lightPath = writeContact ? join(metaDir, `${stem}.contact.light.png`) : undefined;
    const normalPngPath = config.hd2dChannels ? join(config.outDir, `${stem}.normal.png`) : undefined;
    const emissivePngPath = config.hd2dChannels ? join(config.outDir, `${stem}.emissive.png`) : undefined;
    const specularPngPath = config.hd2dChannels ? join(config.outDir, `${stem}.specular.png`) : undefined;
    const hd2dContactPath = config.hd2dChannels && writeContact ? join(metaDir, `${stem}.hd2d.contact.png`) : undefined;

    plannedWrites.push({ path: pngPath, data: encodePng(p.buffer.width, p.buffer.height, p.buffer.rgba) });
    if (darkPath && lightPath) {
      const dk = buildWeaponsContactSheet(assembled, p, stem, "dark");
      const lt = buildWeaponsContactSheet(assembled, p, stem, "light");
      plannedWrites.push(
        { path: darkPath, data: encodePng(dk.width, dk.height, dk.rgba) },
        { path: lightPath, data: encodePng(lt.width, lt.height, lt.rgba) },
      );
    }
    let hasEmissivePixels: boolean | undefined;
    if (config.hd2dChannels && normalPngPath && emissivePngPath && specularPngPath) {
      const ch = extractHd2dChannels(p.buffer);
      const pageIgnore = intersectLintIgnore(p.placements.map((pl) => weaponLintIgnoreByName.get(pl.name)));
      const audit = analyzeHd2dChannels(p.buffer, ch.normal, ch.emissive, ch.specular, {
        ...(pageIgnore ? { lintIgnore: pageIgnore } : {}),
      });
      hasEmissivePixels = audit.emissivePixels > 0;
      for (const w of audit.warnings) warnings.push(`${stem}: ${w.code}: ${w.message}`);
      plannedWrites.push(
        { path: normalPngPath, data: encodePng(ch.normal.width, ch.normal.height, ch.normal.rgba) },
        { path: emissivePngPath, data: encodePng(ch.emissive.width, ch.emissive.height, ch.emissive.rgba) },
        { path: specularPngPath, data: encodePng(ch.specular.width, ch.specular.height, ch.specular.rgba) },
      );
      if (hd2dContactPath) {
        const { sheet: hd2dSheet } = buildHd2dChannelsContactSheet(p.buffer, ch, stem, "dark", audit);
        plannedWrites.push({ path: hd2dContactPath, data: encodePng(hd2dSheet.width, hd2dSheet.height, hd2dSheet.rgba) });
      }
    }
    pages.push({
      pageIndex: p.pageIndex,
      pngPath,
      ...(normalPngPath ? { normalPngPath } : {}),
      ...(emissivePngPath ? { emissivePngPath } : {}),
      ...(specularPngPath ? { specularPngPath } : {}),
      ...(darkPath ? { contactDarkPath: darkPath } : {}),
      ...(lightPath ? { contactLightPath: lightPath } : {}),
      ...(hd2dContactPath ? { hd2dContactPath } : {}),
      ...(hasEmissivePixels !== undefined ? { hasEmissivePixels } : {}),
      width: p.buffer.width,
      height: p.buffer.height,
      count: p.placements.length,
    });
  }

  if (config.strict && warnings.length > 0) {
    throw new Error(`警告 ${warnings.length} 件が発生したため書き込みを中断しました（--strict）:\n${warnings.map((w) => `  - ${w}`).join("\n")}`);
  }

  const jsonPath = join(metaDir, `${safeName}.weapons.json`);
  plannedWrites.push({
    path: jsonPath,
    data:
      JSON.stringify(
        {
          version: 1,
          generator: "pxgraph",
          engine: "RPG Maker MZ",
          kind: "system-weapons",
          folder: "img/system/",
          cellSize: assembled.cellSize,
          pages: assembled.pages.map((p) => {
            const pStem = p.fileName.replace(/\.png$/i, "");
            return {
              pageIndex: p.pageIndex,
              file: p.fileName,
              ...(config.hd2dChannels
                ? {
                    hd2dChannels: {
                      normal: `${pStem}.normal.png`,
                      emissive: `${pStem}.emissive.png`,
                      specular: `${pStem}.specular.png`,
                    },
                  }
                : {}),
              size: [p.buffer.width, p.buffer.height],
              count: p.placements.length,
            };
          }),
          weaponIdByName: Object.fromEntries(assembled.placements.map((pl) => [pl.name, pl.weaponId])),
          placements: assembled.placements,
          warnings,
        },
        null,
        2,
      ) + "\n",
  });

  stageAndCommitWrites(plannedWrites, protectedInputs, config.outDir);

  return {
    name: safeName,
    cellSize: assembled.cellSize,
    weaponCount: assembled.placements.length,
    pages,
    jsonPath,
    warnings,
  };
}

// ============================================================
// 2. States.png & Balloon.png
// ============================================================

export interface RpgMakerRowAnimEntryConfig {
  readonly file: string;
  readonly name?: string;
  readonly row?: number;
  readonly clip?: string;
  readonly variant?: string;
  readonly allVariants?: boolean;
  readonly scale?: number;
  readonly align?: RpgMakerCellAlign;
}

export interface RpgMakerRowAnimJobConfig {
  readonly kind: "states" | "balloon";
  readonly name: string;
  readonly outDir: string;
  readonly baseDir: string;
  readonly configFilePath?: string;
  readonly entries: readonly RpgMakerRowAnimEntryConfig[];
  readonly cellSize?: number;
  readonly minRows?: number;
  readonly scale?: number;
  readonly align?: RpgMakerCellAlign;
  readonly basePngPath?: string;
  readonly allowOverwriteBase?: boolean;
  readonly allVariants?: boolean;
  readonly strict?: boolean;
  readonly reportDir?: string;
  readonly noContact?: boolean;
}

export interface RpgMakerRowAnimJobSummary {
  readonly kind: "states" | "balloon";
  readonly name: string;
  readonly pngPath: string;
  readonly jsonPath: string;
  readonly contactDarkPath?: string;
  readonly contactLightPath?: string;
  readonly width: number;
  readonly height: number;
  readonly cellSize: number;
  readonly rows: number;
  readonly count: number;
  readonly warnings: readonly string[];
}

export function parseRpgMakerRowAnimEntries(raw: JsonValue, baseDir: string, label: string): RpgMakerRowAnimEntryConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`${label} は 1 件以上のアニメ定義配列で指定してください。`);
  }
  return raw.map((item, i) => {
    const ctx = `${label}[${i}]`;
    if (typeof item === "string") {
      if (!item.trim()) throw new Error(`${ctx} に空のパスは指定できません。`);
      return { file: resolve(baseDir, item) };
    }
    if (!isObj(item) || typeof item.file !== "string" || !item.file.trim()) {
      throw new Error(`${ctx}: "file" を指定してください。`);
    }
    const row = parseStrictInt(item.row, `${ctx}.row`, 0, 255);
    const scale = parseStrictInt(item.scale, `${ctx}.scale`, 1, 16);
    let align: RpgMakerCellAlign | undefined;
    if (item.align !== undefined) {
      if (typeof item.align !== "string" || !(VALID_ALIGNS as readonly string[]).includes(item.align)) {
        throw new Error(`${ctx}.align "${String(item.align)}" は無効です（center / bottom-center / top-left）。`);
      }
      align = item.align as RpgMakerCellAlign;
    }
    if (item.allVariants !== undefined && typeof item.allVariants !== "boolean") throw new Error(`${ctx}.allVariants は boolean で指定してください。`);
    return {
      file: resolve(baseDir, item.file),
      ...(typeof item.name === "string" && item.name.trim() ? { name: item.name.trim() } : {}),
      ...(row !== undefined ? { row } : {}),
      ...(typeof item.clip === "string" ? { clip: item.clip } : {}),
      ...(typeof item.variant === "string" ? { variant: item.variant } : {}),
      ...(typeof item.allVariants === "boolean" ? { allVariants: item.allVariants } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(align ? { align } : {}),
    };
  });
}

export function collectRpgMakerRowAnimInputPaths(
  entries: readonly RpgMakerRowAnimEntryConfig[],
  basePngPath?: string,
): string[] {
  const out = entries.map((e) => e.file);
  if (basePngPath) out.push(basePngPath);
  return out;
}

function buildRowAnimContactSheet(
  res: RpgMakerRowAnimResult,
  title: string,
  themeName: SheetTheme,
): { width: number; height: number; rgba: Uint8Array } {
  const th = THEMES[themeName];
  const isLight = themeName === "light";
  const accentCyan = isLight ? CYAN_LIGHT : CYAN_DARK;
  const accentEmerald = isLight ? EMERALD_LIGHT : EMERALD_DARK;
  const pad = 14;
  const headerH = 34;
  const view = downsampleForContact(res.buffer, 576, 512);
  const totalW = Math.max(460, pad * 2 + view.buf.width);
  const totalH = pad * 2 + headerH + 14 + view.buf.height;
  const sc = new SheetCanvas(totalW, totalH, th.bg);
  sc.drawText(pad, pad, `${title.toUpperCase()}  MZ ${res.kind.toUpperCase()}`, th.text, 2);
  sc.drawText(
    pad,
    pad + 18,
    `${res.buffer.width}X${res.buffer.height}PX  CELL:${res.cellSize}PX  ROWS:${res.rows}  ADDED:${res.placements.length} (${view.label})`,
    th.subText,
    1,
  );
  const boxY = pad + headerH + 10;
  sc.fillChecker(pad, boxY, view.buf.width, view.buf.height, 8, th.checkerA, th.checkerB);
  sc.blitScaled(view.buf, pad, boxY, 1);
  const sy = view.buf.height / res.buffer.height;
  for (const pl of res.placements) {
    const ry = boxY + Math.round(pl.pixelRect[1] * sy);
    const rh = Math.max(2, Math.round(pl.pixelRect[3] * sy));
    sc.strokeRect(pad, ry, view.buf.width, rh, accentCyan);
    sc.drawText(pad + 3, ry + 2, `#${pl.mzId} ${pl.name.slice(0, 16).toUpperCase()}`, accentEmerald, 1);
  }
  sc.strokeRect(pad, boxY, view.buf.width, view.buf.height, th.border);
  return { width: totalW, height: totalH, rgba: sc.rgba };
}

export function runRpgMakerRowAnimJob(config: RpgMakerRowAnimJobConfig): RpgMakerRowAnimJobSummary {
  const defaultStem = config.kind === "states" ? "States" : "Balloon";
  const safeName = validateRpgMakerFileStem(config.name || defaultStem, `${config.kind} name`);
  const metaDir = config.reportDir ? resolve(config.reportDir) : resolve(config.outDir);
  const writeContact = !config.noContact;
  const pngPath = join(config.outDir, `${safeName}.png`);
  const jsonPath = join(metaDir, `${safeName}.${config.kind}.json`);
  const darkPath = writeContact ? join(metaDir, `${safeName}.contact.png`) : undefined;
  const lightPath = writeContact ? join(metaDir, `${safeName}.contact.light.png`) : undefined;

  // --base 自己上書き防止（IconSet と同一の非破壊保証）
  if (config.basePngPath) {
    const baseKey = normalizePathKey(config.basePngPath);
    if (
      baseKey === normalizePathKey(pngPath) ||
      (darkPath && baseKey === normalizePathKey(darkPath)) ||
      (lightPath && baseKey === normalizePathKey(lightPath))
    ) {
      throw new Error(
        `出力先 "${resolve(pngPath)}" が --base 画像（"${resolve(config.basePngPath)}"）と同一ファイルです。非破壊追記を保つため、別フォルダへ出力するか --name を変更してください。`,
      );
    }
  }

  const inputs: RpgMakerRowAnimInput[] = [];
  const loadWarnings: string[] = [];
  const protectedInputs: string[] = [];
  if (config.configFilePath) protectedInputs.push(config.configFilePath);
  if (config.basePngPath) protectedInputs.push(config.basePngPath);
  const seenNames = new Set<string>();
  const weaponLintIgnoreByName = new Map<string, readonly string[] | undefined>();

  for (const e of config.entries) {
    const files = expandInputFileOrDir(e.file);
    let seq = 0;
    for (const f of files) {
      const loaded = loadGraphFrames(f, config.baseDir, {
        explicitName: files.length === 1 ? e.name : undefined,
        clip: e.clip,
        variant: e.variant,
        allVariants: e.allVariants ?? config.allVariants,
        allowClipped: false,
        trackedInputs: protectedInputs,
      });
      for (const item of loaded) {
        protectedInputs.push(item.absPath);
        weaponLintIgnoreByName.set(item.name, item.lintIgnore);
        for (const w of item.warnings) loadWarnings.push(`${item.name}: ${w}`);
        const nameKey = item.name.toLowerCase();
        if (seenNames.has(nameKey)) {
          throw new Error(`${defaultStem} エントリ名 "${item.name}" が重複しています。name を一意にしてください。`);
        }
        seenNames.add(nameKey);
        inputs.push({
          name: item.name,
          source: item.source,
          frames: item.frames,
          ...(e.row !== undefined ? { row: e.row + seq } : {}),
          ...(e.scale !== undefined ? { scale: e.scale } : {}),
          ...(e.align ? { align: e.align } : {}),
        });
        seq++;
      }
    }
  }

  const baseBuffer = config.basePngPath ? loadBasePngAsBuffer(config.basePngPath) : undefined;
  const assembled = assembleRpgMakerRowAnimSheet(inputs, {
    kind: config.kind,
    ...(config.cellSize !== undefined ? { cellSize: config.cellSize } : {}),
    ...(config.minRows !== undefined ? { minRows: config.minRows } : {}),
    ...(config.scale !== undefined ? { defaultScale: config.scale } : {}),
    ...(config.align ? { defaultAlign: config.align } : {}),
    ...(baseBuffer ? { baseBuffer } : {}),
    ...(config.allowOverwriteBase ? { allowOverwriteBase: true } : {}),
  });

  const warnings = [...loadWarnings, ...assembled.warnings];
  if (config.strict && warnings.length > 0) {
    throw new Error(`警告 ${warnings.length} 件が発生したため書き込みを中断しました（--strict）。`);
  }

  const rowWrites: Array<{ path: string; data: string | Uint8Array }> = [
    { path: pngPath, data: encodePng(assembled.buffer.width, assembled.buffer.height, assembled.buffer.rgba) },
  ];
  if (darkPath && lightPath) {
    const dk = buildRowAnimContactSheet(assembled, safeName, "dark");
    const lt = buildRowAnimContactSheet(assembled, safeName, "light");
    rowWrites.push(
      { path: darkPath, data: encodePng(dk.width, dk.height, dk.rgba) },
      { path: lightPath, data: encodePng(lt.width, lt.height, lt.rgba) },
    );
  }
  rowWrites.push({
    path: jsonPath,
    data:
      JSON.stringify(
        {
          version: 1,
          generator: "pxgraph",
          engine: "RPG Maker MZ",
          kind: `system-${config.kind}`,
          folder: "img/system/",
          file: `${safeName}.png`,
          size: [assembled.buffer.width, assembled.buffer.height],
          cellSize: assembled.cellSize,
          cols: assembled.cols,
          rows: assembled.rows,
          idByName: Object.fromEntries(assembled.placements.map((pl) => [pl.name, pl.mzId])),
          placements: assembled.placements,
          warnings,
        },
        null,
        2,
      ) + "\n",
  });
  stageAndCommitWrites(rowWrites, protectedInputs, config.outDir);

  return {
    kind: config.kind,
    name: safeName,
    pngPath,
    jsonPath,
    ...(darkPath ? { contactDarkPath: darkPath } : {}),
    ...(lightPath ? { contactLightPath: lightPath } : {}),
    width: assembled.buffer.width,
    height: assembled.buffer.height,
    cellSize: assembled.cellSize,
    rows: assembled.rows,
    count: assembled.placements.length,
    warnings,
  };
}

// ============================================================
// 3. img/enemies/ & img/sv_enemies/
// ============================================================

export interface RpgMakerEnemyEntryConfig {
  readonly file: string;
  readonly name?: string;
  readonly clip?: string;
  readonly variant?: string;
  readonly allVariants?: boolean;
  readonly frame?: number;
  readonly scale?: number;
  readonly targetHeight?: number;
  readonly trim?: boolean;
  readonly padPx?: number;
  readonly flipX?: boolean;
  readonly shadow?: boolean;
}

export interface RpgMakerEnemiesJobConfig {
  readonly name?: string;
  readonly outDir: string;
  readonly baseDir: string;
  readonly configFilePath?: string;
  readonly view: RpgMakerEnemyView;
  readonly entries: readonly RpgMakerEnemyEntryConfig[];
  readonly scale?: number;
  readonly targetHeight?: number;
  readonly trim?: boolean;
  readonly padPx?: number;
  readonly flipX?: boolean;
  readonly shadow?: boolean;
  readonly allVariants?: boolean;
  readonly strict?: boolean;
  readonly hd2dChannels?: boolean;
  readonly screenWidth?: number;
  readonly screenHeight?: number;
  readonly reportDir?: string;
  readonly noContact?: boolean;
}

export interface RpgMakerEnemiesJobSummary {
  readonly view: RpgMakerEnemyView;
  readonly folder: "img/enemies/" | "img/sv_enemies/";
  readonly enemies: readonly {
    readonly name: string;
    readonly pngPath: string;
    readonly normalPngPath?: string;
    readonly emissivePngPath?: string;
    readonly specularPngPath?: string;
    readonly hd2dContactPath?: string;
    readonly hasEmissivePixels?: boolean;
    readonly width: number;
    readonly height: number;
    readonly scale: number;
  }[];
  readonly jsonPath: string;
  readonly contactDarkPath?: string;
  readonly contactLightPath?: string;
  readonly warnings: readonly string[];
}

export function parseRpgMakerEnemyEntries(raw: JsonValue, baseDir: string, label: string): RpgMakerEnemyEntryConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`${label} は 1 件以上の敵キャラ定義配列で指定してください。`);
  }
  return raw.map((item, i) => {
    const ctx = `${label}[${i}]`;
    if (typeof item === "string") {
      if (!item.trim()) throw new Error(`${ctx} に空のパスは指定できません。`);
      return { file: resolve(baseDir, item) };
    }
    if (!isObj(item) || typeof item.file !== "string" || !item.file.trim()) {
      throw new Error(`${ctx}: "file" を指定してください。`);
    }
    const frame = parseStrictInt(item.frame, `${ctx}.frame`, 0, 1024);
    const scale = parseStrictInt(item.scale, `${ctx}.scale`, 1, 16);
    const targetHeight = parseStrictInt(item.targetHeight, `${ctx}.targetHeight`, 16, 1024);
    const padPx = parseStrictInt(item.padPx, `${ctx}.padPx`, 0, 64);
    for (const bk of ["trim", "flipX", "shadow", "allVariants"] as const) {
      if (item[bk] !== undefined && typeof item[bk] !== "boolean") {
        throw new Error(`${ctx}.${bk} は true / false で指定してください。`);
      }
    }
    return {
      file: resolve(baseDir, item.file),
      ...(typeof item.name === "string" && item.name.trim() ? { name: item.name.trim() } : {}),
      ...(typeof item.clip === "string" ? { clip: item.clip } : {}),
      ...(typeof item.variant === "string" ? { variant: item.variant } : {}),
      ...(typeof item.allVariants === "boolean" ? { allVariants: item.allVariants } : {}),
      ...(frame !== undefined ? { frame } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(targetHeight !== undefined ? { targetHeight } : {}),
      ...(typeof item.trim === "boolean" ? { trim: item.trim } : {}),
      ...(padPx !== undefined ? { padPx } : {}),
      ...(typeof item.flipX === "boolean" ? { flipX: item.flipX } : {}),
      ...(typeof item.shadow === "boolean" ? { shadow: item.shadow } : {}),
    };
  });
}

export function collectRpgMakerEnemyInputPaths(entries: readonly RpgMakerEnemyEntryConfig[]): string[] {
  return entries.map((e) => e.file);
}

/** build.ts 事前出力衝突予約用：Enemies ターゲットが生成する全敵 PNG・確認シート・JSON パスを算出する。 */
export function predictRpgMakerEnemyOutputPaths(
  sheetName: string | undefined,
  view: RpgMakerEnemyView,
  outDir: string,
  entries: readonly RpgMakerEnemyEntryConfig[],
  defaultAllVariants = false,
  hd2dChannels = false,
  options?: { readonly reportDir?: string; readonly noContact?: boolean },
): string[] {
  const metaDir = options?.reportDir ? resolve(options.reportDir) : outDir;
  const writeContact = !options?.noContact;
  const names: string[] = [];
  for (const e of entries) {
    const files = expandInputFileOrDir(e.file);
    for (const f of files) {
      const explicitName = files.length === 1 ? e.name : undefined;
      const stem = stripExt(f);
      if (e.variant) {
        names.push(validateRpgMakerFileStem(explicitName ?? `${stem}_${e.variant}`, "enemy name"));
      } else if ((e.allVariants ?? defaultAllVariants) && existsSync(f)) {
        try {
          const probe = compileGraphText(readFileSync(f, "utf8"), {
            loadImage: makeImageLoader(f),
            loadStyle: makeStyleLoader(f),
            loadGraph: makeGraphLoader(f),
            basePath: resolve(f),
          });
          if (probe.graph && probe.graph.variants.size > 0) {
            if (explicitName && probe.graph.variants.size === 1) {
              names.push(validateRpgMakerFileStem(explicitName, "enemy name"));
            } else {
              for (const v of probe.graph.variants.keys()) {
                names.push(validateRpgMakerFileStem(`${explicitName ?? stem}_${v}`, "enemy name"));
              }
            }
          } else {
            names.push(validateRpgMakerFileStem(explicitName ?? stem, "enemy name"));
          }
        } catch {
          names.push(validateRpgMakerFileStem(explicitName ?? stem, "enemy name"));
        }
      } else {
        names.push(validateRpgMakerFileStem(explicitName ?? stem, "enemy name"));
      }
    }
  }
  const stem = validateRpgMakerFileStem(
    sheetName ?? (names.length === 1 ? names[0]! : view === "sv" ? "sv_enemies" : "enemies"),
    "enemies sheet name",
  );
  return [
    ...names.flatMap((n) =>
      hd2dChannels
        ? [
            join(outDir, `${n}.png`),
            join(outDir, `${n}.normal.png`),
            join(outDir, `${n}.emissive.png`),
            join(outDir, `${n}.specular.png`),
            ...(writeContact ? [join(metaDir, `${n}.hd2d.contact.png`)] : []),
          ]
        : [join(outDir, `${n}.png`)],
    ),
    join(metaDir, `${stem}.enemies.json`),
    ...(writeContact
      ? [join(metaDir, `${stem}.enemies.contact.png`), join(metaDir, `${stem}.enemies.contact.light.png`)]
      : []),
  ];
}

function buildEnemiesLineupSheet(
  results: readonly RpgMakerEnemyResult[],
  title: string,
  themeName: SheetTheme,
): { width: number; height: number; rgba: Uint8Array } {
  const th = THEMES[themeName];
  const isLight = themeName === "light";
  const accentCyan = isLight ? CYAN_LIGHT : CYAN_DARK;
  const accentAmber = isLight ? AMBER_LIGHT : AMBER_DARK;
  const pad = 14;
  const gap = 14;
  const headerH = 34;

  const views = results.map((r) => {
    const ds = downsampleForContact(r.buffer, 240, 240);
    return { r, view: ds.buf, scaleLabel: ds.label };
  });
  const maxH = Math.max(...views.map((v) => v.view.height), 64);
  const rowW = views.reduce((acc, v) => acc + Math.max(v.view.width, 72) + gap, -gap);
  const totalW = Math.max(440, pad * 2 + rowW);
  const totalH = pad * 2 + headerH + 22 + maxH + 16;

  const sc = new SheetCanvas(totalW, totalH, th.bg);
  const viewTag = results[0]?.view === "sv" ? "SV_ENEMIES" : "ENEMIES";
  sc.drawText(pad, pad, `${title.toUpperCase()}  MZ ${viewTag}`, th.text, 2);
  sc.drawText(pad, pad + 18, `COUNT:${results.length}  COMMON BASELINE (FOOT ALIGNED)`, th.subText, 1);

  const baselineY = pad + headerH + 14 + maxH;
  sc.fillRect(pad, baselineY, totalW - pad * 2, 1, accentAmber);

  let cx = pad;
  for (const item of views) {
    const slotW = Math.max(item.view.width, 72);
    const dx = cx + Math.floor((slotW - item.view.width) / 2);
    const dy = baselineY - item.view.height;
    sc.fillChecker(dx, dy, item.view.width, item.view.height, 8, th.checkerA, th.checkerB);
    sc.blitScaled(item.view, dx, dy, 1);
    sc.strokeRect(dx, dy, item.view.width, item.view.height, accentCyan);
    sc.drawText(cx, baselineY + 4, item.r.name.slice(0, 14).toUpperCase(), th.text, 1);
    sc.drawText(cx, baselineY + 12, `${item.r.buffer.width}X${item.r.buffer.height} ${item.r.scale}X`, th.subText, 1);
    cx += slotW + gap;
  }

  return { width: totalW, height: totalH, rgba: sc.rgba };
}

export function runRpgMakerEnemiesJob(config: RpgMakerEnemiesJobConfig): RpgMakerEnemiesJobSummary {
  const assembled: RpgMakerEnemyResult[] = [];
  const loadWarnings: string[] = [];
  const protectedInputs: string[] = config.configFilePath ? [config.configFilePath] : [];
  const usedNames = new Set<string>();
  const enemyLintIgnoreByName = new Map<string, readonly string[] | undefined>();

  for (const e of config.entries) {
    const files = expandInputFileOrDir(e.file);
    for (const f of files) {
      const loaded = loadGraphFrames(f, config.baseDir, {
        explicitName: files.length === 1 ? e.name : undefined,
        clip: e.clip,
        variant: e.variant,
        allVariants: e.allVariants ?? config.allVariants,
        allowClipped: false,
        trackedInputs: protectedInputs,
      });
      for (const item of loaded) {
        protectedInputs.push(item.absPath);
        for (const w of item.warnings) loadWarnings.push(`${item.name}: ${w}`);
        const safeEnemyName = validateRpgMakerFileStem(item.name, "enemy name");
        enemyLintIgnoreByName.set(safeEnemyName, item.lintIgnore);
        if (usedNames.has(safeEnemyName.toLowerCase())) {
          throw new Error(`敵キャラ出力名 "${safeEnemyName}" が重複しています。name を分けて指定してください。`);
        }
        usedNames.add(safeEnemyName.toLowerCase());
        const fIdx = Math.min(item.frames.length - 1, Math.max(0, e.frame ?? 0));
        // エントリ個別の targetHeight が指定されている場合、ターゲット既定の scale で潰さない
        const effectiveScale = e.scale !== undefined ? e.scale : e.targetHeight !== undefined ? undefined : config.scale;
        const effectiveTargetHeight = e.targetHeight !== undefined ? e.targetHeight : config.targetHeight;
        const res = assembleRpgMakerEnemy(item.frames[fIdx]!, {
          name: safeEnemyName,
          source: item.source,
          view: config.view,
          ...(effectiveScale !== undefined ? { scale: effectiveScale } : {}),
          ...(effectiveTargetHeight !== undefined ? { targetHeight: effectiveTargetHeight } : {}),
          trim: e.trim ?? config.trim ?? true,
          padPx: e.padPx ?? config.padPx ?? 2,
          flipX: e.flipX ?? config.flipX ?? false,
          shadow: e.shadow ?? config.shadow ?? false,
          ...(config.screenWidth !== undefined ? { screenWidth: config.screenWidth } : {}),
          ...(config.screenHeight !== undefined ? { screenHeight: config.screenHeight } : {}),
        });
        assembled.push(res);
      }
    }
  }
  if (assembled.length === 0) throw new Error("敵キャラ入力を 1 つ以上指定してください。");

  const stem = validateRpgMakerFileStem(
    config.name ?? (assembled.length === 1 ? assembled[0]!.name : config.view === "sv" ? "sv_enemies" : "enemies"),
    "enemies sheet name",
  );

  const metaDir = config.reportDir ? resolve(config.reportDir) : resolve(config.outDir);
  const writeContact = !config.noContact;
  const warnings = [...loadWarnings];
  const outList: RpgMakerEnemiesJobSummary["enemies"][number][] = [];
  const plannedWrites: Array<{ path: string; data: string | Uint8Array }> = [];
  for (const r of assembled) {
    const pngPath = join(config.outDir, `${r.name}.png`);
    const normalPngPath = config.hd2dChannels ? join(config.outDir, `${r.name}.normal.png`) : undefined;
    const emissivePngPath = config.hd2dChannels ? join(config.outDir, `${r.name}.emissive.png`) : undefined;
    const specularPngPath = config.hd2dChannels ? join(config.outDir, `${r.name}.specular.png`) : undefined;
    const hd2dContactPath = config.hd2dChannels && writeContact ? join(metaDir, `${r.name}.hd2d.contact.png`) : undefined;
    warnings.push(...r.warnings);
    plannedWrites.push({ path: pngPath, data: encodePng(r.buffer.width, r.buffer.height, r.buffer.rgba) });
    let hasEmissivePixels: boolean | undefined;
    if (config.hd2dChannels && normalPngPath && emissivePngPath && specularPngPath) {
      const ch = extractHd2dChannels(r.buffer);
      const enemyIgnore = enemyLintIgnoreByName.get(r.name);
      const audit = analyzeHd2dChannels(r.buffer, ch.normal, ch.emissive, ch.specular, {
        ...(enemyIgnore ? { lintIgnore: enemyIgnore } : {}),
      });
      hasEmissivePixels = audit.emissivePixels > 0;
      for (const w of audit.warnings) warnings.push(`${r.name}: ${w.code}: ${w.message}`);
      plannedWrites.push(
        { path: normalPngPath, data: encodePng(ch.normal.width, ch.normal.height, ch.normal.rgba) },
        { path: emissivePngPath, data: encodePng(ch.emissive.width, ch.emissive.height, ch.emissive.rgba) },
        { path: specularPngPath, data: encodePng(ch.specular.width, ch.specular.height, ch.specular.rgba) },
      );
      if (hd2dContactPath) {
        const { sheet: hd2dSheet } = buildHd2dChannelsContactSheet(r.buffer, ch, r.name, "dark", audit);
        plannedWrites.push({ path: hd2dContactPath, data: encodePng(hd2dSheet.width, hd2dSheet.height, hd2dSheet.rgba) });
      }
    }
    outList.push({
      name: r.name,
      pngPath,
      ...(normalPngPath ? { normalPngPath } : {}),
      ...(emissivePngPath ? { emissivePngPath } : {}),
      ...(specularPngPath ? { specularPngPath } : {}),
      ...(hd2dContactPath ? { hd2dContactPath } : {}),
      ...(hasEmissivePixels !== undefined ? { hasEmissivePixels } : {}),
      width: r.buffer.width,
      height: r.buffer.height,
      scale: r.scale,
    });
  }

  if (config.strict && warnings.length > 0) {
    throw new Error(`警告 ${warnings.length} 件が発生したため書き込みを中断しました（--strict）:\n${warnings.map((w) => `  - ${w}`).join("\n")}`);
  }

  const darkPath = writeContact ? join(metaDir, `${stem}.enemies.contact.png`) : undefined;
  const lightPath = writeContact ? join(metaDir, `${stem}.enemies.contact.light.png`) : undefined;
  const jsonPath = join(metaDir, `${stem}.enemies.json`);
  const folder = config.view === "sv" ? "img/sv_enemies/" : "img/enemies/";
  if (darkPath && lightPath) {
    const dk = buildEnemiesLineupSheet(assembled, stem, "dark");
    const lt = buildEnemiesLineupSheet(assembled, stem, "light");
    plannedWrites.push(
      { path: darkPath, data: encodePng(dk.width, dk.height, dk.rgba) },
      { path: lightPath, data: encodePng(lt.width, lt.height, lt.rgba) },
    );
  }
  plannedWrites.push({
    path: jsonPath,
    data:
      JSON.stringify(
        {
          version: 1,
          generator: "pxgraph",
          engine: "RPG Maker MZ",
          kind: config.view === "sv" ? "sv-enemies" : "enemies",
          folder,
          enemies: assembled.map((r) => ({
            name: r.name,
            file: `${r.name}.png`,
            ...(config.hd2dChannels
              ? {
                  hd2dChannels: {
                    normal: `${r.name}.normal.png`,
                    emissive: `${r.name}.emissive.png`,
                    specular: `${r.name}.specular.png`,
                  },
                }
              : {}),
            source: r.source,
            size: [r.buffer.width, r.buffer.height],
            scale: r.scale,
            trimmedRect: r.trimmedRect,
          })),
          warnings,
        },
        null,
        2,
      ) + "\n",
  });

  // 全敵 PNG・確認シート・JSON の衝突を一括検査してから書き込む
  stageAndCommitWrites(plannedWrites, protectedInputs, config.outDir);

  return {
    view: config.view,
    folder,
    enemies: outList,
    jsonPath,
    ...(darkPath ? { contactDarkPath: darkPath } : {}),
    ...(lightPath ? { contactLightPath: lightPath } : {}),
    warnings,
  };
}

// ============================================================
// 4. img/battlebacks1/ & img/battlebacks2/
// ============================================================

export interface RpgMakerBattlebackJobConfig {
  readonly file: string;
  readonly name?: string;
  readonly outDir: string;
  readonly baseDir: string;
  readonly configFilePath?: string;
  readonly layer?: RpgMakerBattlebackLayer;
  readonly width?: number;
  readonly height?: number;
  readonly scale?: number;
  readonly fit?: RpgMakerBattlebackFit;
  readonly bgColor?: string;
  readonly clip?: string;
  readonly variant?: string;
  readonly frame?: number;
  readonly scenePreset?: SceneLightingPreset;
  readonly strict?: boolean;
  readonly hd2dChannels?: boolean;
  readonly screenWidth?: number;
  readonly screenHeight?: number;
  readonly reportDir?: string;
  readonly noContact?: boolean;
}

export interface RpgMakerBattlebackJobSummary {
  readonly name: string;
  readonly layer: RpgMakerBattlebackLayer;
  readonly folder: "img/battlebacks1/" | "img/battlebacks2/";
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
  readonly scale: number;
  readonly fit: RpgMakerBattlebackFit;
  readonly frontSafeRect: readonly [number, number, number, number];
  readonly svSafeRect: readonly [number, number, number, number];
  readonly safeRect: readonly [number, number, number, number];
  readonly warnings: readonly string[];
}

function buildBattlebackContactSheet(
  res: RpgMakerBattlebackResult,
  title: string,
  themeName: SheetTheme,
): { width: number; height: number; rgba: Uint8Array } {
  const th = THEMES[themeName];
  const isLight = themeName === "light";
  const accentAmber = isLight ? AMBER_LIGHT : AMBER_DARK;
  const accentCyan = isLight ? CYAN_LIGHT : CYAN_DARK;
  const accentEmerald = isLight ? EMERALD_LIGHT : EMERALD_DARK;
  const pad = 14;
  const headerH = 34;
  const view = downsampleForContact(res.buffer, 500, 370);
  const totalW = Math.max(460, pad * 2 + view.buf.width);
  const totalH = pad * 2 + headerH + 14 + view.buf.height;
  const sc = new SheetCanvas(totalW, totalH, th.bg);
  sc.drawText(pad, pad, `${title.toUpperCase()}  MZ BATTLEBACK${res.layer}`, th.text, 2);
  sc.drawText(
    pad,
    pad + 18,
    `${res.buffer.width}X${res.buffer.height}PX  SCALE:${res.scale}X  FIT:${res.fit.toUpperCase()}  FV+SV SAFE (${view.label})`,
    th.subText,
    1,
  );
  const boxY = pad + headerH + 10;
  sc.fillChecker(pad, boxY, view.buf.width, view.buf.height, 8, th.checkerA, th.checkerB);
  sc.blitScaled(view.buf, pad, boxY, 1);

  const sx = view.buf.width / res.buffer.width;
  const sy = view.buf.height / res.buffer.height;
  const drawFrame = (rect: readonly [number, number, number, number], col: Rgba, label: string, lyOff: number) => {
    const rx = pad + Math.round(rect[0] * sx);
    const ry = boxY + Math.round(rect[1] * sy);
    const rw = Math.max(2, Math.round(rect[2] * sx));
    const rh = Math.max(2, Math.round(rect[3] * sy));
    sc.strokeRect(rx, ry, rw, rh, col);
    sc.drawText(rx + 4, ry + lyOff, label, col, 1);
  };
  drawFrame(res.frontSafeRect, accentCyan, "FRONT (Y=0)", 3);
  drawFrame(res.svSafeRect, accentAmber, `SV (Y=${res.svSafeRect[1]})`, 3);
  if (res.safeRect[2] > 0 && res.safeRect[3] > 0) {
    drawFrame(res.safeRect, accentEmerald, "SHARED SAFE", 12);
  }
  sc.strokeRect(pad, boxY, view.buf.width, view.buf.height, th.border);
  return { width: totalW, height: totalH, rgba: sc.rgba };
}

export function runRpgMakerBattlebackJob(config: RpgMakerBattlebackJobConfig): RpgMakerBattlebackJobSummary {
  const absPath = resolve(config.file);
  if (!existsSync(absPath)) throw new Error(`入力ファイル "${config.file}" が見つかりません。`);
  const safeName = validateRpgMakerFileStem(config.name ?? stripExt(absPath), "battleback name");
  const relSrc = relative(config.baseDir, absPath).replace(/\\/g, "/");
  const isScene = absPath.endsWith(".scene.px.json");

  let srcBuf: PixelBuffer;
  let preChannels: { normal: PixelBuffer; emissive: PixelBuffer; specular: PixelBuffer } | null = null;
  const loadWarnings: string[] = [];
  const protectedInputs: string[] = [absPath];
  if (config.configFilePath) protectedInputs.push(config.configFilePath);
  let bbLintIgnore: readonly string[] | undefined;

  if (isScene) {
    const text = readFileSync(absPath, "utf8");
    const compiled = compileSceneText(text);
    if (!compiled.scene) {
      throw new Error(`${config.file} のシーン検証失敗:\n${formatIssues(compiled.issues)}`);
    }
    for (const iss of compiled.issues) {
      if (iss.severity === "warning") loadWarnings.push(`${iss.code}: ${iss.message}`);
    }
    const composed = composeScene(compiled.scene, makeSceneAssetLoader(absPath, protectedInputs), {
      ...(config.scenePreset ? { lightingPresetOverride: config.scenePreset } : {}),
      // Mode C 向け 4ch 出力時はシーン側の焼き込みライティングを無効化して二重ライティングを防止する
      ...(config.hd2dChannels ? { lightingEnabledOverride: false } : {}),
    });
    const composeErrors = composed.issues.filter((i) => i.severity === "error");
    if (composeErrors.length > 0) {
      throw new Error(`${config.file} のシーン素材読み込み／合成に失敗しました:\n${formatIssues(composeErrors)}`);
    }
    for (const iss of composed.issues) {
      if (iss.severity === "warning") loadWarnings.push(`${iss.code}: ${iss.message}`);
    }
    if (composed.frames.length === 0) {
      throw new Error(`${config.file}: 合成フレームが生成されませんでした。`);
    }
    const fIdx = Math.min(composed.frames.length - 1, Math.max(0, config.frame ?? 0));
    srcBuf = composed.frames[fIdx]!;
    if (config.hd2dChannels && composed.normalFrames[fIdx] && composed.emissiveFrames[fIdx] && composed.specularFrames[fIdx]) {
      // Scene emissive を opaqueOccluder 形式（非発光不透明画素=[0,0,0,a]、発光画素は RGB そのまま+alpha=a）へ正規化
      const rawEm = composed.emissiveFrames[fIdx]!;
      const normEm = new PixelBuffer(srcBuf.width, srcBuf.height);
      for (let idx = 0; idx < srcBuf.width * srcBuf.height; idx++) {
        const p4 = idx * 4;
        const aa = srcBuf.rgba[p4 + 3]!;
        if (aa === 0) continue;
        const ea = rawEm.rgba[p4 + 3]!;
        if (ea > 0) {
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
      preChannels = {
        normal: composed.normalFrames[fIdx]!,
        emissive: normEm,
        specular: composed.specularFrames[fIdx]!,
      };
    }
  } else {
    const loaded = loadGraphFrames(absPath, config.baseDir, {
      explicitName: safeName,
      clip: config.clip,
      variant: config.variant,
      allowClipped: true,
      trackedInputs: protectedInputs,
    });
    const item = loaded[0]!;
    bbLintIgnore = item.lintIgnore;
    loadWarnings.push(...item.warnings);
    const fIdx = Math.min(item.frames.length - 1, Math.max(0, config.frame ?? 0));
    srcBuf = item.frames[fIdx]!;
  }

  const assembled = assembleRpgMakerBattleback(srcBuf, {
    name: safeName,
    source: relSrc,
    layer: config.layer ?? 1,
    width: config.width ?? RPGMAKER_BATTLEBACK_DEFAULT_W,
    height: config.height ?? RPGMAKER_BATTLEBACK_DEFAULT_H,
    ...(config.screenWidth !== undefined ? { screenWidth: config.screenWidth } : {}),
    ...(config.screenHeight !== undefined ? { screenHeight: config.screenHeight } : {}),
    ...(config.scale !== undefined ? { scale: config.scale } : {}),
    fit: config.fit ?? "cover",
    ...(config.bgColor ? { bgColor: config.bgColor } : {}),
  });

  const warnings = [...loadWarnings, ...assembled.warnings];
  const metaDir = config.reportDir ? resolve(config.reportDir) : resolve(config.outDir);
  const writeContact = !config.noContact;

  const pngPath = join(config.outDir, `${safeName}.png`);
  const normalPngPath = config.hd2dChannels ? join(config.outDir, `${safeName}.normal.png`) : undefined;
  const emissivePngPath = config.hd2dChannels ? join(config.outDir, `${safeName}.emissive.png`) : undefined;
  const specularPngPath = config.hd2dChannels ? join(config.outDir, `${safeName}.specular.png`) : undefined;
  const jsonPath = join(metaDir, `${safeName}.battleback.json`);
  const darkPath = writeContact ? join(metaDir, `${safeName}.contact.png`) : undefined;
  const lightPath = writeContact ? join(metaDir, `${safeName}.contact.light.png`) : undefined;
  const hd2dContactPath = config.hd2dChannels && writeContact ? join(metaDir, `${safeName}.hd2d.contact.png`) : undefined;

  const bbWrites: Array<{ path: string; data: string | Uint8Array }> = [
    { path: pngPath, data: encodePng(assembled.buffer.width, assembled.buffer.height, assembled.buffer.rgba) },
  ];
  if (darkPath && lightPath) {
    const dk = buildBattlebackContactSheet(assembled, safeName, "dark");
    const lt = buildBattlebackContactSheet(assembled, safeName, "light");
    bbWrites.push(
      { path: darkPath, data: encodePng(dk.width, dk.height, dk.rgba) },
      { path: lightPath, data: encodePng(lt.width, lt.height, lt.rgba) },
    );
  }
  let hasEmissivePixels: boolean | undefined;
  if (config.hd2dChannels && normalPngPath && emissivePngPath && specularPngPath) {
    const bgAlpha = config.bgColor ? (parseRpgMakerHexColor(config.bgColor)?.[3] ?? 255) : 0;
    const ch = preChannels
      ? {
          normal: scaleRpgMakerBattlebackChannel(
            preChannels.normal,
            assembled.buffer.width,
            assembled.buffer.height,
            assembled.scale,
            assembled.fit,
            bgAlpha > 0 ? [128, 128, 255, bgAlpha] : undefined,
          ),
          emissive: scaleRpgMakerBattlebackChannel(
            preChannels.emissive,
            assembled.buffer.width,
            assembled.buffer.height,
            assembled.scale,
            assembled.fit,
            bgAlpha > 0 ? [0, 0, 0, bgAlpha] : undefined,
          ),
          specular: scaleRpgMakerBattlebackChannel(
            preChannels.specular,
            assembled.buffer.width,
            assembled.buffer.height,
            assembled.scale,
            assembled.fit,
            bgAlpha > 0 ? [28, 28, 28, bgAlpha] : undefined,
          ),
        }
      : extractHd2dChannels(assembled.buffer);
    const audit = analyzeHd2dChannels(assembled.buffer, ch.normal, ch.emissive, ch.specular, {
      ...(bbLintIgnore ? { lintIgnore: bbLintIgnore } : {}),
    });
    hasEmissivePixels = audit.emissivePixels > 0;
    for (const w of audit.warnings) warnings.push(`${w.code}: ${w.message}`);
    bbWrites.push(
      { path: normalPngPath, data: encodePng(ch.normal.width, ch.normal.height, ch.normal.rgba) },
      { path: emissivePngPath, data: encodePng(ch.emissive.width, ch.emissive.height, ch.emissive.rgba) },
      { path: specularPngPath, data: encodePng(ch.specular.width, ch.specular.height, ch.specular.rgba) },
    );
    if (hd2dContactPath) {
      const { sheet: hd2dSheet } = buildHd2dChannelsContactSheet(assembled.buffer, ch, safeName, "dark", audit);
      bbWrites.push({ path: hd2dContactPath, data: encodePng(hd2dSheet.width, hd2dSheet.height, hd2dSheet.rgba) });
    }
  }
  if (config.strict && warnings.length > 0) {
    throw new Error(`警告 ${warnings.length} 件が発生したため書き込みを中断しました（--strict）:\n${warnings.map((w) => `  - ${w}`).join("\n")}`);
  }
  bbWrites.push({
    path: jsonPath,
    data:
      JSON.stringify(
        {
          version: 1,
          generator: "pxgraph",
          engine: "RPG Maker MZ",
          kind: `battleback${assembled.layer}`,
          folder: assembled.folder,
          file: `${safeName}.png`,
          ...(normalPngPath
            ? {
                hd2dChannels: {
                  normal: basename(normalPngPath),
                  emissive: basename(emissivePngPath!),
                  specular: basename(specularPngPath!),
                },
              }
            : {}),
          source: relSrc,
          size: [assembled.buffer.width, assembled.buffer.height],
          scale: assembled.scale,
          fit: assembled.fit,
          frontSafeRect: assembled.frontSafeRect,
          svSafeRect: assembled.svSafeRect,
          safeRect: assembled.safeRect,
          ...(darkPath ? { contactDark: basename(darkPath) } : {}),
          ...(lightPath ? { contactLight: basename(lightPath) } : {}),
          ...(hd2dContactPath ? { hd2dContact: basename(hd2dContactPath) } : {}),
          warnings,
        },
        null,
        2,
      ) + "\n",
  });
  stageAndCommitWrites(bbWrites, protectedInputs, config.outDir);

  return {
    name: safeName,
    layer: assembled.layer,
    folder: assembled.folder,
    pngPath,
    ...(normalPngPath ? { normalPngPath } : {}),
    ...(emissivePngPath ? { emissivePngPath } : {}),
    ...(specularPngPath ? { specularPngPath } : {}),
    jsonPath,
    ...(darkPath ? { contactDarkPath: darkPath } : {}),
    ...(lightPath ? { contactLightPath: lightPath } : {}),
    ...(hd2dContactPath ? { hd2dContactPath } : {}),
    ...(hasEmissivePixels !== undefined ? { hasEmissivePixels } : {}),
    width: assembled.buffer.width,
    height: assembled.buffer.height,
    scale: assembled.scale,
    fit: assembled.fit,
    frontSafeRect: assembled.frontSafeRect,
    svSafeRect: assembled.svSafeRect,
    safeRect: assembled.safeRect,
    warnings,
  };
}

// ============================================================
// CLI サブコマンド群（5 コマンド）
// ============================================================

export function cmdRpgMakerWeapons(args: string[]): number {
  let outDir = "out/rpgmaker-weapons";
  let name = "Weapons";
  let cellW: number | undefined;
  let cellH: number | undefined;
  let scale: number | undefined;
  let align: RpgMakerCellAlign | undefined;
  let flipX = false;
  let allVariants = false;
  let hd2dChannels = false;
  let reportDir: string | undefined;
  let noContact = false;
  let strict = false;
  let asJson = false;
  const files: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out" || a === "-o") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] ${a}: 出力フォルダを指定してください。\n  修正方法: ${a} out/system\n`);
        return 1;
      }
      outDir = v;
    } else if (a === "--name") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --name: 接頭辞を指定してください。\n  修正方法: --name Weapons\n");
        return 1;
      }
      name = v;
    } else if (a === "--cell-size") {
      const v = readNextOpt(args, ++i);
      const m = v ? /^(\d+)x(\d+)$/i.exec(v) : null;
      if (!m) {
        process.stderr.write(`ERROR [E_CLI] --cell-size: "WxH" 形式で指定してください。\n  修正方法: --cell-size ${RPGMAKER_WEAPON_CELL_W}x${RPGMAKER_WEAPON_CELL_H}\n`);
        return 1;
      }
      cellW = Number(m[1]);
      cellH = Number(m[2]);
    } else if (a === "--scale") {
      const v = readNextOpt(args, ++i);
      const n = v ? Number(v) : NaN;
      if (!v || !Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write(`ERROR [E_CLI] --scale: 1〜16 の整数で指定してください。\n  修正方法: --scale 3\n`);
        return 1;
      }
      scale = n;
    } else if (a === "--align") {
      const v = readNextOpt(args, ++i);
      if (!v || !(VALID_ALIGNS as readonly string[]).includes(v)) {
        process.stderr.write(`ERROR [E_CLI] --align: center / bottom-center / top-left を指定してください。\n  修正方法: --align center\n`);
        return 1;
      }
      align = v as RpgMakerCellAlign;
    } else if (a === "--flip-x") flipX = true;
    else if (a === "--all-variants") allVariants = true;
    else if (a === "--hd2d-channels") hd2dChannels = true;
    else if (a === "--report-dir") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --report-dir: 分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir reports/weapons\n");
        return 1;
      }
      reportDir = v;
    } else if (a === "--no-contact") noContact = true;
    else if (a === "--strict") strict = true;
    else if (a === "--json") asJson = true;
    else if (!a.startsWith("-")) files.push(a);
    else {
      process.stderr.write(`ERROR [E_CLI] rpgmaker-weapons: 不明なオプション "${a}" です。\n  修正方法: pxgraph --help で確認する。\n`);
      return 1;
    }
  }

  if (files.length === 0) {
    process.stderr.write("ERROR [E_CLI] rpgmaker-weapons: 武器グラフを 1 つ以上指定してください。\n  修正方法: pxgraph rpgmaker-weapons examples/sword.px.json --out out/system\n");
    return 1;
  }

  try {
    const res = runRpgMakerWeaponsJob({
      name,
      outDir: resolve(outDir),
      baseDir: process.cwd(),
      entries: files.map((f) => ({ file: resolve(f) })),
      ...(cellW !== undefined ? { cellW } : {}),
      ...(cellH !== undefined ? { cellH } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(align ? { align } : {}),
      ...(flipX ? { flipX: true } : {}),
      allVariants,
      ...(hd2dChannels ? { hd2dChannels: true } : {}),
      ...(reportDir ? { reportDir: resolve(reportDir) } : {}),
      ...(noContact ? { noContact: true } : {}),
      strict,
    });
    if (asJson) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    } else {
      for (const p of res.pages) {
        process.stdout.write(`[MZ Weapons] ${p.pngPath} (${p.width}x${p.height}, ${p.count} 武器)\n`);
        if (p.contactDarkPath) process.stdout.write(`  確認シート(暗): ${p.contactDarkPath}\n`);
        if (p.contactLightPath) process.stdout.write(`  確認シート(明): ${p.contactLightPath}\n`);
        if (p.hd2dContactPath) process.stdout.write(`  4ch 確認シート: ${p.hd2dContactPath}\n`);
      }
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    }
    return 0;
  } catch (err) {
    process.stderr.write(`ERROR [E_RPGMAKER] rpgmaker-weapons: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 入力ファイル・セルサイズ・倍率を確認する。\n`);
    return 1;
  }
}

function cmdRpgMakerRowAnimCommon(kind: "states" | "balloon", args: string[]): number {
  const cmdName = kind === "states" ? "rpgmaker-states" : "rpgmaker-balloon";
  let outDir = kind === "states" ? "out/rpgmaker-states" : "out/rpgmaker-balloon";
  let name = kind === "states" ? "States" : "Balloon";
  let cellSize: number | undefined;
  let minRows: number | undefined;
  let scale: number | undefined;
  let align: RpgMakerCellAlign | undefined;
  let basePngPath: string | undefined;
  let allowOverwriteBase = false;
  let allVariants = false;
  let reportDir: string | undefined;
  let noContact = false;
  let strict = false;
  let asJson = false;
  const files: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out" || a === "-o") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] ${a}: 出力フォルダを指定してください。\n  修正方法: ${a} out/system\n`);
        return 1;
      }
      outDir = v;
    } else if (a === "--name") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] --name: ファイル名を指定してください。\n  修正方法: --name ${name}\n`);
        return 1;
      }
      name = v;
    } else if (a === "--cell-size") {
      const v = readNextOpt(args, ++i);
      const n = v ? Number(v) : NaN;
      if (!v || !Number.isInteger(n) || n < 16 || n > 256) {
        const def = kind === "states" ? RPGMAKER_STATES_CELL_SIZE : RPGMAKER_BALLOON_CELL_SIZE;
        process.stderr.write(`ERROR [E_CLI] --cell-size: 16〜256 の整数で指定してください。\n  修正方法: --cell-size ${def}\n`);
        return 1;
      }
      cellSize = n;
    } else if (a === "--rows") {
      const v = readNextOpt(args, ++i);
      const n = v ? Number(v) : NaN;
      if (!v || !Number.isInteger(n) || n < 1 || n > 256) {
        process.stderr.write(`ERROR [E_CLI] --rows: 1〜256 の整数で指定してください。\n  修正方法: --rows 10\n`);
        return 1;
      }
      minRows = n;
    } else if (a === "--scale") {
      const v = readNextOpt(args, ++i);
      const n = v ? Number(v) : NaN;
      if (!v || !Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write(`ERROR [E_CLI] --scale: 1〜16 の整数で指定してください。\n  修正方法: --scale 3\n`);
        return 1;
      }
      scale = n;
    } else if (a === "--align") {
      const v = readNextOpt(args, ++i);
      if (!v || !(VALID_ALIGNS as readonly string[]).includes(v)) {
        process.stderr.write(`ERROR [E_CLI] --align: center / bottom-center / top-left を指定してください。\n  修正方法: --align center\n`);
        return 1;
      }
      align = v as RpgMakerCellAlign;
    } else if (a === "--base") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] --base: 既存 PNG パスを指定してください。\n  修正方法: --base ref/${name}.png\n`);
        return 1;
      }
      basePngPath = resolve(v);
    } else if (a === "--allow-overwrite-base") allowOverwriteBase = true;
    else if (a === "--all-variants") allVariants = true;
    else if (a === "--report-dir") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] --report-dir: 分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir reports/${kind}\n`);
        return 1;
      }
      reportDir = v;
    } else if (a === "--no-contact") noContact = true;
    else if (a === "--strict") strict = true;
    else if (a === "--json") asJson = true;
    else if (!a.startsWith("-")) files.push(a);
    else {
      process.stderr.write(`ERROR [E_CLI] ${cmdName}: 不明なオプション "${a}" です。\n  修正方法: pxgraph --help で確認する。\n`);
      return 1;
    }
  }

  if (files.length === 0) {
    process.stderr.write(`ERROR [E_CLI] ${cmdName}: 入力グラフを 1 つ以上指定してください。\n  修正方法: pxgraph ${cmdName} examples/campfire-vfx.px.json --out out/system\n`);
    return 1;
  }

  try {
    const res = runRpgMakerRowAnimJob({
      kind,
      name,
      outDir: resolve(outDir),
      baseDir: process.cwd(),
      entries: files.map((f) => ({ file: resolve(f) })),
      ...(cellSize !== undefined ? { cellSize } : {}),
      ...(minRows !== undefined ? { minRows } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(align ? { align } : {}),
      ...(basePngPath ? { basePngPath } : {}),
      allowOverwriteBase,
      allVariants,
      ...(reportDir ? { reportDir: resolve(reportDir) } : {}),
      ...(noContact ? { noContact: true } : {}),
      strict,
    });
    if (asJson) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    } else {
      process.stdout.write(`[MZ ${kind}] ${res.pngPath} (${res.width}x${res.height}, cell=${res.cellSize}px, ${res.count} 行配置 / 全 ${res.rows} 行)\n`);
      if (res.contactDarkPath) process.stdout.write(`  確認シート(暗): ${res.contactDarkPath}\n`);
      if (res.contactLightPath) process.stdout.write(`  確認シート(明): ${res.contactLightPath}\n`);
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    }
    return 0;
  } catch (err) {
    process.stderr.write(`ERROR [E_RPGMAKER] ${cmdName}: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 入力グラフ・セルサイズ・--base 画像の寸法と出力先を確認する。\n`);
    return 1;
  }
}

export function cmdRpgMakerStates(args: string[]): number {
  return cmdRpgMakerRowAnimCommon("states", args);
}

export function cmdRpgMakerBalloon(args: string[]): number {
  return cmdRpgMakerRowAnimCommon("balloon", args);
}

export function cmdRpgMakerEnemies(args: string[]): number {
  let outDir = "out/rpgmaker-enemies";
  let name: string | undefined;
  let view: RpgMakerEnemyView = "front";
  let scale: number | undefined;
  let targetHeight: number | undefined;
  let trim = true;
  let padPx: number | undefined;
  let flipX = false;
  let shadow = false;
  let allVariants = false;
  let hd2dChannels = false;
  let screenWidth: number | undefined;
  let screenHeight: number | undefined;
  let reportDir: string | undefined;
  let noContact = false;
  let strict = false;
  let asJson = false;
  const files: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out" || a === "-o") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] ${a}: 出力フォルダを指定してください。\n  修正方法: ${a} out/enemies\n`);
        return 1;
      }
      outDir = v;
    } else if (a === "--name") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --name: 確認シート名を指定してください。\n  修正方法: --name Bosses\n");
        return 1;
      }
      name = v;
    } else if (a === "--view") {
      const v = readNextOpt(args, ++i);
      if (v !== "front" && v !== "sv") {
        process.stderr.write(`ERROR [E_CLI] --view: front または sv を指定してください。\n  修正方法: --view sv\n`);
        return 1;
      }
      view = v;
    } else if (a === "--scale") {
      const v = readNextOpt(args, ++i);
      const n = v ? Number(v) : NaN;
      if (!v || !Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write("ERROR [E_CLI] --scale: 1〜16 の整数で指定してください。\n  修正方法: --scale 3\n");
        return 1;
      }
      scale = n;
    } else if (a === "--target-height") {
      const v = readNextOpt(args, ++i);
      const n = v ? Number(v) : NaN;
      if (!v || !Number.isInteger(n) || n < 16 || n > 1024) {
        process.stderr.write("ERROR [E_CLI] --target-height: 16〜1024 の整数で指定してください。\n  修正方法: --target-height 240\n");
        return 1;
      }
      targetHeight = n;
    } else if (a === "--pad") {
      const v = readNextOpt(args, ++i);
      const n = v ? Number(v) : NaN;
      if (!v || !Number.isInteger(n) || n < 0 || n > 64) {
        process.stderr.write("ERROR [E_CLI] --pad: 0〜64 の整数で指定してください。\n  修正方法: --pad 4\n");
        return 1;
      }
      padPx = n;
    } else if (a === "--no-trim") trim = false;
    else if (a === "--flip-x") flipX = true;
    else if (a === "--shadow") shadow = true;
    else if (a === "--all-variants") allVariants = true;
    else if (a === "--hd2d-channels") hd2dChannels = true;
    else if (a === "--screen-size") {
      const v = readNextOpt(args, ++i);
      const m = v ? /^(\d+)x(\d+)$/i.exec(v) : null;
      if (!m) {
        process.stderr.write('ERROR [E_CLI] --screen-size: "WxH" 形式で指定してください。\n  修正方法: --screen-size 1280x720\n');
        return 1;
      }
      screenWidth = Number(m[1]);
      screenHeight = Number(m[2]);
    } else if (a === "--report-dir") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --report-dir: 分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir reports/enemies\n");
        return 1;
      }
      reportDir = v;
    } else if (a === "--no-contact") noContact = true;
    else if (a === "--strict") strict = true;
    else if (a === "--json") asJson = true;
    else if (!a.startsWith("-")) files.push(a);
    else {
      process.stderr.write(`ERROR [E_CLI] rpgmaker-enemies: 不明なオプション "${a}" です。\n  修正方法: pxgraph --help で確認する。\n`);
      return 1;
    }
  }

  if (files.length === 0) {
    process.stderr.write("ERROR [E_CLI] rpgmaker-enemies: 敵キャラグラフを 1 つ以上指定してください。\n  修正方法: pxgraph rpgmaker-enemies examples/slime.px.json examples/wyvern-boss.px.json --out out/enemies\n");
    return 1;
  }

  try {
    const res = runRpgMakerEnemiesJob({
      ...(name ? { name } : {}),
      outDir: resolve(outDir),
      baseDir: process.cwd(),
      view,
      entries: files.map((f) => ({ file: resolve(f) })),
      ...(scale !== undefined ? { scale } : {}),
      ...(targetHeight !== undefined ? { targetHeight } : {}),
      trim,
      ...(padPx !== undefined ? { padPx } : {}),
      flipX,
      shadow,
      allVariants,
      ...(hd2dChannels ? { hd2dChannels: true } : {}),
      ...(screenWidth !== undefined ? { screenWidth } : {}),
      ...(screenHeight !== undefined ? { screenHeight } : {}),
      ...(reportDir ? { reportDir: resolve(reportDir) } : {}),
      ...(noContact ? { noContact: true } : {}),
      strict,
    });
    if (asJson) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    } else {
      for (const e of res.enemies) {
        process.stdout.write(`[MZ ${res.folder}] ${e.pngPath} (${e.width}x${e.height}, ${e.scale}x)\n`);
        if (e.hd2dContactPath) process.stdout.write(`  4ch 確認シート: ${e.hd2dContactPath}\n`);
      }
      if (res.contactDarkPath) process.stdout.write(`  確認シート(暗): ${res.contactDarkPath}\n`);
      if (res.contactLightPath) process.stdout.write(`  確認シート(明): ${res.contactLightPath}\n`);
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    }
    return 0;
  } catch (err) {
    process.stderr.write(`ERROR [E_RPGMAKER] rpgmaker-enemies: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 入力ファイル・倍率・余白を確認する。\n`);
    return 1;
  }
}

export function cmdRpgMakerBattleback(args: string[]): number {
  let outDir = "out/rpgmaker-battlebacks";
  let name: string | undefined;
  let layer: RpgMakerBattlebackLayer = 1;
  let width: number | undefined;
  let height: number | undefined;
  let scale: number | undefined;
  let fit: RpgMakerBattlebackFit = "cover";
  let bgColor: string | undefined;
  let clip: string | undefined;
  let variant: string | undefined;
  let frame: number | undefined;
  let scenePreset: SceneLightingPreset | undefined;
  let hd2dChannels = false;
  let screenWidth: number | undefined;
  let screenHeight: number | undefined;
  let reportDir: string | undefined;
  let noContact = false;
  let strict = false;
  let asJson = false;
  let inputFile: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out" || a === "-o") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] ${a}: 出力フォルダを指定してください。\n  修正方法: ${a} out/battlebacks1\n`);
        return 1;
      }
      outDir = v;
    } else if (a === "--name") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --name: 出力ファイル名を指定してください。\n  修正方法: --name GrassField\n");
        return 1;
      }
      name = v;
    } else if (a === "--layer") {
      const v = readNextOpt(args, ++i);
      if (v !== "1" && v !== "2") {
        process.stderr.write("ERROR [E_CLI] --layer: 1（床 battlebacks1）または 2（壁/遠景 battlebacks2）を指定してください。\n  修正方法: --layer 1\n");
        return 1;
      }
      layer = v === "2" ? 2 : 1;
    } else if (a === "--size") {
      const v = readNextOpt(args, ++i);
      const m = v ? /^(\d+)x(\d+)$/i.exec(v) : null;
      if (!m) {
        process.stderr.write(`ERROR [E_CLI] --size: "WxH" 形式で指定してください。\n  修正方法: --size ${RPGMAKER_BATTLEBACK_DEFAULT_W}x${RPGMAKER_BATTLEBACK_DEFAULT_H}\n`);
        return 1;
      }
      width = Number(m[1]);
      height = Number(m[2]);
    } else if (a === "--scale") {
      const v = readNextOpt(args, ++i);
      const n = v ? Number(v) : NaN;
      if (!v || !Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write("ERROR [E_CLI] --scale: 1〜16 の整数で指定してください。\n  修正方法: --scale 4\n");
        return 1;
      }
      scale = n;
    } else if (a === "--fit") {
      const v = readNextOpt(args, ++i);
      if (!v || !(VALID_BATTLEBACK_FITS as readonly string[]).includes(v)) {
        process.stderr.write("ERROR [E_CLI] --fit: cover / contain / tile のいずれかを指定してください。\n  修正方法: --fit cover\n");
        return 1;
      }
      fit = v as RpgMakerBattlebackFit;
    } else if (a === "--bg") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --bg: HEX 色を指定してください。\n  修正方法: --bg #121626\n");
        return 1;
      }
      bgColor = v;
    } else if (a === "--clip") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --clip: クリップ名を指定してください。\n  修正方法: --clip idle\n");
        return 1;
      }
      clip = v;
    } else if (a === "--variant") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --variant: バリアント名を指定してください。\n  修正方法: --variant night\n");
        return 1;
      }
      variant = v;
    } else if (a === "--frame") {
      const v = readNextOpt(args, ++i);
      const n = v ? Number(v) : NaN;
      if (!v || !Number.isInteger(n) || n < 0) {
        process.stderr.write("ERROR [E_CLI] --frame: 0 以上の整数で指定してください。\n  修正方法: --frame 0\n");
        return 1;
      }
      frame = n;
    } else if (a === "--preset") {
      const v = readNextOpt(args, ++i);
      if (!v || !isSceneLightingPreset(v)) {
        process.stderr.write(`ERROR [E_CLI] --preset: ${VALID_LIGHTING_PRESETS.join(" / ")} のいずれかを指定してください。\n  修正方法: --preset twilight\n`);
        return 1;
      }
      scenePreset = v;
    } else if (a === "--hd2d-channels") hd2dChannels = true;
    else if (a === "--screen-size") {
      const v = readNextOpt(args, ++i);
      const m = v ? /^(\d+)x(\d+)$/i.exec(v) : null;
      if (!m) {
        process.stderr.write('ERROR [E_CLI] --screen-size: "WxH" 形式で指定してください。\n  修正方法: --screen-size 1280x720\n');
        return 1;
      }
      screenWidth = Number(m[1]);
      screenHeight = Number(m[2]);
    } else if (a === "--report-dir") {
      const v = readNextOpt(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --report-dir: 分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir reports/battlebacks\n");
        return 1;
      }
      reportDir = v;
    } else if (a === "--no-contact") noContact = true;
    else if (a === "--strict") strict = true;
    else if (a === "--json") asJson = true;
    else if (!a.startsWith("-")) {
      if (inputFile) {
        process.stderr.write("ERROR [E_CLI] rpgmaker-battleback: 入力ファイルは 1 つだけ指定してください。\n  修正方法: pxgraph rpgmaker-battleback <file.px.json|scene.px.json> --out out/battlebacks1\n");
        return 1;
      }
      inputFile = a;
    } else {
      process.stderr.write(`ERROR [E_CLI] rpgmaker-battleback: 不明なオプション "${a}" です。\n  修正方法: pxgraph --help で確認する。\n`);
      return 1;
    }
  }

  if (!inputFile) {
    process.stderr.write("ERROR [E_CLI] rpgmaker-battleback: 入力グラフ（*.px.json または *.scene.px.json）を指定してください。\n  修正方法: pxgraph rpgmaker-battleback examples/scenes/aurora-sky-sanctum.scene.px.json --layer 2 --out out/battlebacks2\n");
    return 1;
  }

  try {
    const res = runRpgMakerBattlebackJob({
      file: resolve(inputFile),
      ...(name ? { name } : {}),
      outDir: resolve(outDir),
      baseDir: process.cwd(),
      layer,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(scale !== undefined ? { scale } : {}),
      fit,
      ...(bgColor ? { bgColor } : {}),
      ...(clip ? { clip } : {}),
      ...(variant ? { variant } : {}),
      ...(frame !== undefined ? { frame } : {}),
      ...(scenePreset ? { scenePreset } : {}),
      ...(hd2dChannels ? { hd2dChannels: true } : {}),
      ...(screenWidth !== undefined ? { screenWidth } : {}),
      ...(screenHeight !== undefined ? { screenHeight } : {}),
      ...(reportDir ? { reportDir: resolve(reportDir) } : {}),
      ...(noContact ? { noContact: true } : {}),
      strict,
    });
    if (asJson) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    } else {
      process.stdout.write(`[MZ ${res.folder}] ${res.pngPath} (${res.width}x${res.height}, ${res.scale}x, fit=${res.fit})\n`);
      if (res.contactDarkPath) process.stdout.write(`  確認シート(暗): ${res.contactDarkPath}\n`);
      if (res.contactLightPath) process.stdout.write(`  確認シート(明): ${res.contactLightPath}\n`);
      if (res.hd2dContactPath) process.stdout.write(`  4ch 確認シート: ${res.hd2dContactPath}\n`);
      for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    }
    return 0;
  } catch (err) {
    process.stderr.write(`ERROR [E_RPGMAKER] rpgmaker-battleback: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 入力ファイル・サイズ・フィット方式を確認する。\n`);
    return 1;
  }
}
