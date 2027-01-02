// Phase 30: RPG ツクール MZ 48px タイルセット（A1〜A5 / B〜E）組み立て CLI & 継ぎ目検証シート生成。
// 単一 JSON 設定（pxgraph.config.json の kind: "rpgmaker-tileset" / --config）および
// 直接コマンド `pxgraph rpgmaker-tiles` の両方から決定的（0 バイト一致）に動作する。

import {
  PixelBuffer,
  RPGMAKER_SHEET_KINDS,
  RPGMAKER_TILE_SIZES,
  analyzeHd2dChannels,
  assembleRpgMakerA1,
  assembleRpgMakerA2,
  assembleRpgMakerA3,
  assembleRpgMakerA4,
  assembleRpgMakerA5,
  assembleRpgMakerUpperSheet,
  buildRpgMakerTilesetEntry,
  compileGraphText,
  extractHd2dChannels,
  isRpgMakerSheetKind,
  isRpgMakerTileSize,
  parseJson,
  patchRpgMakerTilesetsJson,
  renderGraph,
  simulateRpgFloorAutotileMap,
  simulateRpgWallAutotileMap,
  simulateRpgWaterfallMap,
  suggest,
  validateRpgMakerFileStem,
  type CompiledGraph,
  type Direction4,
  type EvaluatedEvent,
  type ImageLoader,
  type JsonObject,
  type JsonValue,
  type LookPreset,
  type Rgba,
  type RpgMakerA1SlotInput,
  type RpgMakerA4SlotInput,
  type RpgMakerAutotileSourceLayout,
  type RpgMakerFloorSlotInput,
  type RpgMakerSheetKind,
  type RpgMakerSheetResult,
  type RpgMakerSingleTileInput,
  type RpgMakerTileFlagRule,
  type RpgMakerTilePassDirs,
  type RpgMakerTileSize,
  type RpgMakerTilesetFlagSheetInput,
  type RpgMakerUpperItemInput,
  type RpgMakerWallSlotInput,
} from "@pxgraph/core";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { intersectLintIgnore, normalizePathKey, stageAndCommitFilesAtomic } from "../../build-cache";
import { SheetCanvas, THEMES, buildHd2dChannelsContactSheet, type SheetTheme } from "../../contact";
import { detectPixelMetadata } from "../../export";
import { formatIssues } from "../../format";
import { expandGraphPaths, makeGraphLoader, makeStyleLoader } from "../../loaders";
import { decodePng, encodePng } from "../../png";

const EMERALD: Rgba = [72, 214, 148, 255];
const AMBER: Rgba = [245, 180, 65, 255];
const CYAN: Rgba = [72, 232, 255, 255];
const CORAL: Rgba = [240, 102, 118, 255];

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

/** 歩行キャラの 4 方向フレーム用クリップを選択する。明示指定が存在しない場合はエラーを投げる。 */
export function selectRpgMakerWalkClip(graph: CompiledGraph, explicitClip?: string): string | undefined {
  if (explicitClip !== undefined) {
    if (graph.clips.has(explicitClip)) return explicitClip;
    const available = [...graph.clips.keys()];
    const cand = suggest(explicitClip, available);
    throw new Error(
      available.length > 0
        ? `rpgClip "${explicitClip}" はグラフに存在しません（候補: ${available.join(", ")}${cand ? `。もしかして "${cand}"？` : ""}）。`
        : `rpgClip "${explicitClip}" が指定されましたが、グラフに clips が定義されていません。`,
    );
  }
  if (graph.clips.size === 0) return undefined;
  if (graph.clips.has("walk")) return "walk";
  for (const name of graph.clips.keys()) {
    if (name.toLowerCase().includes("walk")) return name;
  }
  if (graph.clips.has("idle")) return "idle";
  return undefined;
}

export interface RpgMaker4DirRenderResult {
  readonly frames: Partial<Record<Direction4, PixelBuffer[]>>;
  readonly clipUsed?: string;
  readonly warnings: readonly string[];
  readonly events: readonly EvaluatedEvent[];
}

/** `directions` 定義済みグラフから RPG ツクール 3×4 歩行シート用の実 4 方向フレームを描画する。 */
export function renderRpgMaker4DirFrames(
  text: string,
  absPath: string,
  baseGraph: CompiledGraph,
  options: {
    variant?: string;
    clip?: string;
    styleOverride?: string;
    lookOverride?: LookPreset;
    locale?: string;
    localeStrings?: Readonly<Record<string, string>>;
    imageOverride?: string;
    overrides?: ReadonlyMap<string, string>;
  } = {},
): RpgMaker4DirRenderResult | null {
  if (!baseGraph.directions || baseGraph.directions.length <= 1) {
    if (options.clip !== undefined) {
      // 非 4 方向グラフに明示 rpgClip が指定された場合も存在検証を行う
      selectRpgMakerWalkClip(baseGraph, options.clip);
    }
    return null;
  }
  const loader = makeImageLoader(absPath);
  const styleLoader = makeStyleLoader(absPath);
  const graphLoader = makeGraphLoader(absPath);
  const chosenClip = selectRpgMakerWalkClip(baseGraph, options.clip);
  const out: Partial<Record<Direction4, PixelBuffer[]>> = {};
  const warnings: string[] = [];
  let chosenEvents: EvaluatedEvent[] = [];

  for (const dir of baseGraph.directions) {
    const compiled = compileGraphText(text, {
      loadImage: loader,
      loadStyle: styleLoader,
      loadGraph: graphLoader,
      basePath: absPath,
      direction: dir,
      ...(chosenClip ? { clip: chosenClip } : {}),
      ...(options.variant ? { variant: options.variant } : {}),
      ...(options.styleOverride ? { styleOverride: options.styleOverride } : {}),
      ...(options.lookOverride ? { lookOverride: options.lookOverride } : {}),
      ...(options.locale ? { locale: options.locale } : {}),
      ...(options.localeStrings ? { localeStrings: options.localeStrings } : {}),
      ...(options.imageOverride ? { imageOverride: options.imageOverride } : {}),
      ...(options.overrides && options.overrides.size > 0 ? { overrides: options.overrides } : {}),
    });
    if (!compiled.graph) {
      throw new Error(`${absPath} (direction=${dir}) の検証失敗:\n${formatIssues(compiled.issues)}`);
    }
    for (const iss of compiled.issues) {
      if (iss.severity === "warning") warnings.push(`[${dir}] ${iss.code}: ${iss.message}`);
    }
    const rendered = renderGraph(compiled.graph);
    for (const w of rendered.diagnostics.warnings) {
      warnings.push(`[${dir}] ${w.code}: ${w.message}`);
    }
    out[dir] = rendered.frames;
    // 代表向き（down 優先、なければ先頭向き）から選択クリップのフレームイベントを回収
    if (rendered.events && rendered.events.length > 0 && (dir === "down" || chosenEvents.length === 0)) {
      chosenEvents = [...rendered.events];
    }
  }
  return {
    frames: out,
    ...(chosenClip ? { clipUsed: chosenClip } : {}),
    warnings,
    events: chosenEvents,
  };
}

interface LoadedTileGraph {
  readonly name: string;
  readonly source: string;
  readonly graph: CompiledGraph;
  readonly frames: PixelBuffer[];
  readonly srcTileSize: number;
  readonly sourceLayout: RpgMakerAutotileSourceLayout;
  readonly cliffHeight: number;
  readonly borderPx: number;
  readonly hasWaterfallNode: boolean;
  readonly warnings: readonly string[];
}

function countOpaquePixels(buf: PixelBuffer): number {
  let n = 0;
  for (let i = 3; i < buf.rgba.length; i += 4) {
    if (buf.rgba[i]! > 0) n++;
  }
  return n;
}

function loadTileGraphs(
  filePath: string,
  baseDir: string,
  opts: { variant?: string; allVariants?: boolean; clip?: string } = {},
): LoadedTileGraph[] {
  const absPath = resolve(filePath);
  if (!existsSync(absPath)) {
    throw new Error(`入力グラフ "${filePath}" が見つかりません。`);
  }
  const text = readFileSync(absPath, "utf8");
  const rawJson = parseJson(text).value;
  const loader = makeImageLoader(absPath);
  const styleLoader = makeStyleLoader(absPath);
  const graphLoader = makeGraphLoader(absPath);
  const baseName = stripExt(absPath);
  const relSource = relative(baseDir, absPath).replace(/\\/g, "/");

  const probe = compileGraphText(text, {
    loadImage: loader,
    loadStyle: styleLoader,
    loadGraph: graphLoader,
    basePath: absPath,
  });
  if (!probe.graph) {
    throw new Error(`${filePath} の検証失敗:\n${formatIssues(probe.issues)}`);
  }

  const variants: Array<string | undefined> = opts.variant
    ? [opts.variant]
    : opts.allVariants && probe.graph.variants.size > 0
      ? [...probe.graph.variants.keys()]
      : [undefined];

  const results: LoadedTileGraph[] = [];
  for (const vName of variants) {
    const c =
      vName || opts.clip
        ? compileGraphText(text, {
            loadImage: loader,
            loadStyle: styleLoader,
            loadGraph: graphLoader,
            basePath: absPath,
            ...(vName ? { variant: vName } : {}),
            ...(opts.clip ? { clip: opts.clip } : {}),
          })
        : probe;
    if (!c.graph) {
      throw new Error(`${filePath}${vName ? ` (${vName})` : ""} の検証失敗:\n${formatIssues(c.issues)}`);
    }
    const r = renderGraph(c.graph);
    const meta = detectPixelMetadata(c.graph, rawJson);
    const sourceLayout: RpgMakerAutotileSourceLayout = meta.autotile ? meta.autotile.layout : "single";
    const srcTileSize = meta.autotile ? meta.autotile.tileSize : Math.min(c.graph.canvas.width, c.graph.canvas.height);
    const cliffHeight = meta.autotile?.cliffHeight ?? 0;
    const borderPx = meta.autotile?.borderPx ?? 2;
    let hasWaterfallNode = false;
    for (const n of c.graph.nodes.values()) {
      if (n.type === "vfx.waterfall") hasWaterfallNode = true;
    }

    const loadWarnings: string[] = [];
    for (const iss of c.issues) {
      if (iss.severity === "warning") loadWarnings.push(`${iss.code}: ${iss.message}`);
    }
    for (const w of r.diagnostics.warnings) {
      // フルブリードのタイルシートで必然的に出る W_CLIPPED / W_DOUBLE_OUTLINE 以外の実質警告（W_EMPTY 等）を拾う
      if (w.code !== "W_CLIPPED" && w.code !== "W_DOUBLE_OUTLINE") {
        loadWarnings.push(`${w.code}: ${w.message}`);
      }
    }
    if (r.frames.length === 0 || countOpaquePixels(r.frames[0]!) === 0) {
      loadWarnings.push(`W_EMPTY: フレーム 0 が完全に透明です。`);
    }

    results.push({
      name: vName ? `${baseName}_${vName}` : baseName,
      source: relSource,
      graph: c.graph,
      frames: r.frames,
      srcTileSize,
      sourceLayout,
      cliffHeight,
      borderPx,
      hasWaterfallNode,
      warnings: loadWarnings,
    });
  }
  return results;
}

// ============================================================
// RPG ツクール MZ 実機アルゴリズム検証シート（暗/明）
// ============================================================

function downsampleBuffer(src: PixelBuffer, maxW: number, maxH: number): { buf: PixelBuffer; scaleText: string } {
  if (src.width <= maxW && src.height <= maxH) {
    return { buf: src, scaleText: "1X" };
  }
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
  return { buf: out, scaleText: `1/${div}X` };
}

export interface RpgMakerSimSummary {
  readonly totalSeamIssues: number;
  readonly checkedPlacements: number;
  readonly simulations: readonly { name: string; role: string; seamIssues: number; buffer: PixelBuffer }[];
}

/**
 * 生成された RPG ツクールシートの **全配置スロット（A1 水面は全 3 フレーム）** に対して
 * 実機オートタイル結合シミュレーションと継ぎ目検査を実行する。
 * 確認シートのサムネイルカード表示のみ最大 4 枚に絞る。
 */
export function runRpgMakerSheetSimulations(result: RpgMakerSheetResult): RpgMakerSimSummary {
  const sims: Array<{ name: string; role: string; seamIssues: number; buffer: PixelBuffer }> = [];
  let totalSeamIssues = 0;
  let checkedPlacements = 0;
  const T = result.tileSize;
  const MAX_PREVIEW_CARDS = 4;

  if (result.sheetKind === "A1") {
    for (const p of result.placements) {
      checkedPlacements++;
      if (p.role === "waterfall") {
        const sim = simulateRpgWaterfallMap(result.buffer, T, p.pixelRect[0], p.pixelRect[1]);
        totalSeamIssues += sim.seamIssues;
        if (sims.length < MAX_PREVIEW_CARDS) {
          sims.push({ name: `${p.name} (WF 3F)`, role: p.role, seamIssues: sim.seamIssues, buffer: sim.buffer });
        }
      } else if (p.role === "water") {
        // A1 水面は横 3 フレーム（0, 2T, 4T）すべてを検査する
        let waterIssues = 0;
        let firstBuf: PixelBuffer | null = null;
        for (let f = 0; f < 3; f++) {
          const sim = simulateRpgFloorAutotileMap(result.buffer, T, p.pixelRect[0] + f * 2 * T, p.pixelRect[1]);
          waterIssues += sim.seamIssues;
          if (f === 0) firstBuf = sim.buffer;
        }
        totalSeamIssues += waterIssues;
        if (sims.length < MAX_PREVIEW_CARDS && firstBuf) {
          sims.push({ name: `${p.name} (3F)`, role: p.role, seamIssues: waterIssues, buffer: firstBuf });
        }
      } else {
        const sim = simulateRpgFloorAutotileMap(result.buffer, T, p.pixelRect[0], p.pixelRect[1]);
        totalSeamIssues += sim.seamIssues;
        if (sims.length < MAX_PREVIEW_CARDS) {
          sims.push({ name: p.name, role: p.role, seamIssues: sim.seamIssues, buffer: sim.buffer });
        }
      }
    }
  } else if (result.sheetKind === "A2") {
    for (const p of result.placements) {
      checkedPlacements++;
      const sim = simulateRpgFloorAutotileMap(result.buffer, T, p.pixelRect[0], p.pixelRect[1]);
      totalSeamIssues += sim.seamIssues;
      if (sims.length < MAX_PREVIEW_CARDS) {
        sims.push({ name: p.name, role: p.role, seamIssues: sim.seamIssues, buffer: sim.buffer });
      }
    }
  } else if (result.sheetKind === "A3") {
    for (const p of result.placements) {
      checkedPlacements++;
      const sim = simulateRpgWallAutotileMap(result.buffer, T, p.pixelRect[0], p.pixelRect[1]);
      totalSeamIssues += sim.seamIssues;
      if (sims.length < MAX_PREVIEW_CARDS) {
        sims.push({ name: p.name, role: p.role, seamIssues: sim.seamIssues, buffer: sim.buffer });
      }
    }
  } else if (result.sheetKind === "A4") {
    const ceilings = result.placements.filter((p) => p.role === "ceiling");
    const walls = result.placements.filter((p) => p.role === "wall");
    const usedWalls = new Set<number>();
    for (const c of ceilings) {
      checkedPlacements++;
      const pairWall = walls.find((w) => w.tileX === c.tileX && w.tileY === c.tileY + 3);
      if (pairWall) {
        usedWalls.add(pairWall.slotIndex);
        checkedPlacements++;
        const sim = simulateRpgWallAutotileMap(
          result.buffer,
          T,
          pairWall.pixelRect[0],
          pairWall.pixelRect[1],
          result.buffer,
          c.pixelRect[0],
          c.pixelRect[1],
        );
        totalSeamIssues += sim.seamIssues;
        if (sims.length < MAX_PREVIEW_CARDS) {
          sims.push({
            name: c.name.replace(/:top$/, ""),
            role: "ceiling+wall",
            seamIssues: sim.seamIssues,
            buffer: sim.buffer,
          });
        }
      } else {
        const sim = simulateRpgFloorAutotileMap(result.buffer, T, c.pixelRect[0], c.pixelRect[1]);
        totalSeamIssues += sim.seamIssues;
        if (sims.length < MAX_PREVIEW_CARDS) {
          sims.push({ name: c.name, role: "ceiling", seamIssues: sim.seamIssues, buffer: sim.buffer });
        }
      }
    }
    for (const w of walls) {
      if (usedWalls.has(w.slotIndex)) continue;
      checkedPlacements++;
      const sim = simulateRpgWallAutotileMap(result.buffer, T, w.pixelRect[0], w.pixelRect[1]);
      totalSeamIssues += sim.seamIssues;
      if (sims.length < MAX_PREVIEW_CARDS) {
        sims.push({ name: w.name, role: "wall", seamIssues: sim.seamIssues, buffer: sim.buffer });
      }
    }
  }

  return { totalSeamIssues, checkedPlacements, simulations: sims };
}

/** RPG ツクール MZ タイルセット＋実機オートタイル結合シミュレーション確認シート（暗/明）を生成する。 */
export function buildRpgMakerSimContactSheet(
  result: RpgMakerSheetResult,
  simSummary: RpgMakerSimSummary,
  title: string,
  themeName: SheetTheme,
): { width: number; height: number; rgba: Uint8Array } {
  const theme = THEMES[themeName];
  const isLight = themeName === "light";
  const accentEmerald: Rgba = isLight ? [20, 128, 78, 255] : EMERALD;
  const accentAmber: Rgba = isLight ? [178, 108, 14, 255] : AMBER;
  const accentCyan: Rgba = isLight ? [16, 114, 168, 255] : CYAN;
  const accentCoral: Rgba = isLight ? [196, 48, 68, 255] : CORAL;
  const pad = 14;
  const gap = 14;
  const headerH = 36;

  const overview = downsampleBuffer(result.buffer, 384, 384);
  const sheetW = overview.buf.width;
  const sheetH = overview.buf.height;

  const simCards = simSummary.simulations.map((s) => {
    const ds = downsampleBuffer(s.buffer, 224, 168);
    return { ...s, view: ds.buf, scaleText: ds.scaleText };
  });

  const simCols = simCards.length > 1 ? 2 : Math.max(1, simCards.length);
  const simCardW = simCards.length > 0 ? Math.max(...simCards.map((c) => c.view.width), 160) : 0;
  const simCardH = simCards.length > 0 ? Math.max(...simCards.map((c) => c.view.height), 96) + 16 : 0;
  const simRows = simCards.length > 0 ? Math.ceil(simCards.length / simCols) : 0;
  const simAreaW = simCards.length > 0 ? simCols * simCardW + (simCols - 1) * gap : 0;
  const simAreaH = simCards.length > 0 ? simRows * simCardH + (simRows - 1) * gap : 0;

  const contentH = Math.max(sheetH, simAreaH);
  const totalW = Math.max(460, pad * 2 + sheetW + (simAreaW > 0 ? gap + simAreaW : 0));
  const totalH = pad * 2 + headerH + 14 + contentH;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  sc.drawText(pad, pad, `${title.toUpperCase()}  MZ ${result.sheetKind}`, theme.text, 2);

  const ok = simSummary.totalSeamIssues === 0 && result.warnings.length === 0;
  const badgeCol = simSummary.totalSeamIssues > 0 ? accentCoral : result.warnings.length > 0 ? accentAmber : accentEmerald;
  const badge = `${result.placements.length} SLOTS  SEAM:${simSummary.totalSeamIssues}`;
  const badgeW = badge.length * 4 + 12;
  sc.fillRect(totalW - pad - badgeW, pad, badgeW, 12, theme.panelBg);
  sc.strokeRect(totalW - pad - badgeW, pad, badgeW, 12, badgeCol);
  sc.drawText(totalW - pad - badgeW + 6, pad + 3, badge, badgeCol, 1);

  sc.drawText(
    pad,
    pad + 18,
    `${result.buffer.width}X${result.buffer.height}PX  TILE:${result.tileSize}PX  WARN:${result.warnings.length}${ok ? "  OK" : ""}`,
    theme.subText,
    1,
  );

  // 左: 生成された RPG ツクールシート実体
  const bodyY = pad + headerH;
  sc.drawText(pad, bodyY, `1. SHEET ${result.sheetKind} (${overview.scaleText})`, accentCyan, 1);
  const boxY = bodyY + 12;
  sc.fillChecker(pad, boxY, sheetW, sheetH, 8, theme.checkerA, theme.checkerB);
  sc.blitScaled(overview.buf, pad, boxY, 1);
  const scaleX = sheetW / result.buffer.width;
  const scaleY = sheetH / result.buffer.height;
  for (const p of result.placements) {
    const rx = pad + Math.round(p.pixelRect[0] * scaleX);
    const ry = boxY + Math.round(p.pixelRect[1] * scaleY);
    const rw = Math.max(2, Math.round(p.pixelRect[2] * scaleX));
    const rh = Math.max(2, Math.round(p.pixelRect[3] * scaleY));
    sc.strokeRect(rx, ry, rw, rh, accentCyan);
  }
  if (result.sheetKind === "B" || result.sheetKind === "C" || result.sheetKind === "D" || result.sheetKind === "E") {
    const midX = pad + Math.floor(sheetW / 2);
    sc.fillRect(midX, boxY, 1, sheetH, accentAmber);
    if (result.sheetKind === "B") {
      const cellW = Math.max(4, Math.round(result.tileSize * scaleX));
      const cellH = Math.max(4, Math.round(result.tileSize * scaleY));
      sc.strokeRect(pad, boxY, cellW, cellH, accentCoral);
    }
  }
  sc.strokeRect(pad, boxY, sheetW, sheetH, theme.border);

  // 右: MZ 実機アルゴリズム結合シミュレーション
  if (simCards.length > 0) {
    const simX = pad + sheetW + gap;
    sc.drawText(simX, bodyY, "2. RPG MAKER MZ AUTOTILE SIMULATION", accentEmerald, 1);
    simCards.forEach((card, idx) => {
      const col = idx % simCols;
      const row = Math.floor(idx / simCols);
      const cx = simX + col * (simCardW + gap);
      const cy = boxY + row * (simCardH + gap);
      const label = `${card.name.slice(0, 18).toUpperCase()} (${card.scaleText})`;
      sc.drawText(cx, cy, label, card.seamIssues === 0 ? theme.text : accentCoral, 1);
      const imgY = cy + 12;
      sc.fillChecker(cx, imgY, card.view.width, card.view.height, 8, theme.checkerA, theme.checkerB);
      sc.blitScaled(card.view, cx, imgY, 1);
      sc.strokeRect(cx, imgY, card.view.width, card.view.height, card.seamIssues === 0 ? theme.border : accentCoral);
    });
  }

  return { width: totalW, height: totalH, rgba: sc.rgba };
}

// ============================================================
// 宣言的タイルセット設定パーサ & 実行（build.ts / CLI 共用）
// ============================================================

export interface RpgMakerTilesetConfigEntry {
  readonly file?: string;
  readonly top?: string;
  readonly wall?: string;
  readonly role?: "water" | "shore" | "waterfall" | "roof" | "wall";
  readonly slot?: number;
  readonly pairIndex?: number;
  readonly variant?: string;
  readonly allVariants?: boolean;
  readonly clip?: string;
  readonly scale?: number;
  readonly tileX?: number;
  readonly tileY?: number;
  readonly align?: "bottom-center" | "center" | "top-left";
  /** Phase 33: data/Tilesets.json 用通行フラグ・地形タグルール。 */
  readonly flags?: RpgMakerTileFlagRule;
  /** Phase 33: A4 ペア天面専用の通行ルール（省略時は flags を共用）。 */
  readonly topFlags?: RpgMakerTileFlagRule;
  /** Phase 33: A4 ペア壁面専用の通行ルール（省略時は flags を共用）。 */
  readonly wallFlags?: RpgMakerTileFlagRule;
}

export interface RpgMakerTilesetJob {
  readonly name: string;
  readonly outDir: string;
  readonly tileSize: RpgMakerTileSize;
  readonly defaultScale?: number;
  readonly defaultAllVariants?: boolean;
  readonly baseDir: string;
  readonly sheets: Partial<Record<RpgMakerSheetKind, readonly RpgMakerTilesetConfigEntry[]>>;
  /** Phase 33: `<name>.tileset.json`（data/Tilesets.json エントリ）を出力するか。 */
  readonly tilesetJson?: boolean;
  /** Phase 33: data/Tilesets.json 上のターゲット ID（1〜9999、省略時は同名更新または新規追加）。 */
  readonly tilesetId?: number;
  /** Phase 33: MZ タイルセットモード（0=フィールド, 1=エリア。既定 1）。 */
  readonly tilesetMode?: 0 | 1;
  /** Phase 33: MZ タイルセットのメモ欄 note。 */
  readonly tilesetNote?: string;
  /** Phase 33: 指定された RPG ツクール MZ プロジェクトフォルダの `data/Tilesets.json` を非破壊更新する。 */
  readonly patchMzProject?: string;
  /** Phase 33: `patchMzProject` 先に `data/Tilesets.json` が未存在のとき新規作成を許可する。 */
  readonly initMzDb?: boolean;
  /** Phase 33: 設定ファイルパス（出力による自己上書き防止用）。 */
  readonly configFilePath?: string;
  /** Phase 33: true の場合、警告または継ぎ目エラーがあれば DB/画像書き込み前に中断して例外を投げる。 */
  readonly strict?: boolean;
  /** Phase 37: true の場合、各シート PNG と同期した `.normal.png` / `.emissive.png` / `.specular.png` を出力する。 */
  readonly hd2dChannels?: boolean;
  /** Phase 38: 確認シートとメタ JSON（*.rpgmaker.json / *.tileset.json）の出力先分離ディレクトリ。 */
  readonly reportDir?: string;
  /** Phase 38: true の場合、確認シート PNG（*.sim.contact*.png / *.hd2d.contact.png）の生成を省略する。 */
  readonly noContact?: boolean;
}

export interface RpgMakerTilesetBuildSummary {
  readonly name: string;
  readonly tileSize: RpgMakerTileSize;
  readonly sheets: Array<{
    readonly sheet: RpgMakerSheetKind;
    readonly png: string;
    readonly normalPng?: string;
    readonly emissivePng?: string;
    readonly specularPng?: string;
    readonly json: string;
    readonly simDark?: string;
    readonly simLight?: string;
    readonly hd2dContact?: string;
    readonly hasEmissivePixels?: boolean;
    readonly width: number;
    readonly height: number;
    readonly slots: number;
    readonly seamIssues: number;
    readonly warnings: readonly string[];
  }>;
  readonly tilesetJsonPath?: string;
  readonly patchedTilesetsJsonPath?: string;
  readonly patchedTilesetId?: number;
  readonly updatedTileFlagCount?: number;
  readonly totalWarnings: number;
  readonly totalSeamIssues: number;
}

const VALID_A1_ROLES = ["water", "shore", "waterfall"] as const;
const VALID_A3_ROLES = ["roof", "wall"] as const;
const VALID_ALIGNS = ["bottom-center", "center", "top-left"] as const;

function parseStrictIntField(val: JsonValue | undefined, label: string, min: number, max: number): number | undefined {
  if (val === undefined) return undefined;
  if (typeof val !== "number" || !Number.isInteger(val) || val < min || val > max) {
    throw new Error(`${label} (${String(val)}) は ${min}〜${max} の整数で指定してください。`);
  }
  return val;
}

const VALID_FLAG_KEYS = new Set([
  "passable",
  "passDirs",
  "star",
  "ladder",
  "bush",
  "counter",
  "damage",
  "boatPassable",
  "shipPassable",
  "airshipLandOk",
  "terrainTag",
  "topRowsStar",
  "cellOverrides",
]);

export function parseRpgMakerTileFlagRule(raw: JsonValue | undefined, label: string, allowCellOverrides = true): RpgMakerTileFlagRule | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw)) {
    throw new Error(`${label} はオブジェクトで指定してください。`);
  }
  for (const k of Object.keys(raw)) {
    if (!VALID_FLAG_KEYS.has(k) || (!allowCellOverrides && (k === "cellOverrides" || k === "topRowsStar"))) {
      throw new Error(`${label}.${k}: 未知または無効な通行フラグ設定キーです。`);
    }
  }
  const readBool = (k: string): boolean | undefined => {
    const v = raw[k];
    if (v === undefined) return undefined;
    if (typeof v !== "boolean") throw new Error(`${label}.${k} は true / false で指定してください。`);
    return v;
  };
  let passDirs: RpgMakerTilePassDirs | undefined;
  if (raw.passDirs !== undefined) {
    if (!isObj(raw.passDirs)) throw new Error(`${label}.passDirs は { down?, left?, right?, up? } オブジェクトで指定してください。`);
    const dirObj: { down?: boolean; left?: boolean; right?: boolean; up?: boolean } = {};
    for (const [dk, dv] of Object.entries(raw.passDirs)) {
      if (dk !== "down" && dk !== "left" && dk !== "right" && dk !== "up") {
        throw new Error(`${label}.passDirs.${dk}: down / left / right / up のみ指定できます。`);
      }
      if (typeof dv !== "boolean") throw new Error(`${label}.passDirs.${dk} は true / false で指定してください。`);
      dirObj[dk] = dv;
    }
    passDirs = dirObj;
  }
  const terrainTag = parseStrictIntField(raw.terrainTag, `${label}.terrainTag`, 0, 7);
  let cellOverrides: Record<string, RpgMakerTileFlagRule> | undefined;
  if (raw.cellOverrides !== undefined) {
    if (!isObj(raw.cellOverrides)) throw new Error(`${label}.cellOverrides は { "dx,dy": {...} } オブジェクトで指定してください。`);
    cellOverrides = {};
    for (const [ck, cv] of Object.entries(raw.cellOverrides)) {
      const sub = parseRpgMakerTileFlagRule(cv, `${label}.cellOverrides["${ck}"]`, false);
      if (sub) cellOverrides[ck] = sub;
    }
  }
  const passable = readBool("passable");
  const star = readBool("star");
  const ladder = readBool("ladder");
  const bush = readBool("bush");
  const counter = readBool("counter");
  const damage = readBool("damage");
  const boatPassable = readBool("boatPassable");
  const shipPassable = readBool("shipPassable");
  const airshipLandOk = readBool("airshipLandOk");
  const topRowsStar = readBool("topRowsStar");
  return {
    ...(passable !== undefined ? { passable } : {}),
    ...(passDirs ? { passDirs } : {}),
    ...(star !== undefined ? { star } : {}),
    ...(ladder !== undefined ? { ladder } : {}),
    ...(bush !== undefined ? { bush } : {}),
    ...(counter !== undefined ? { counter } : {}),
    ...(damage !== undefined ? { damage } : {}),
    ...(boatPassable !== undefined ? { boatPassable } : {}),
    ...(shipPassable !== undefined ? { shipPassable } : {}),
    ...(airshipLandOk !== undefined ? { airshipLandOk } : {}),
    ...(terrainTag !== undefined ? { terrainTag } : {}),
    ...(topRowsStar !== undefined ? { topRowsStar } : {}),
    ...(cellOverrides ? { cellOverrides } : {}),
  };
}

export function parseRpgMakerSheetEntries(
  rawList: JsonValue,
  baseDir: string,
  label: string,
  sheetKind?: RpgMakerSheetKind,
): RpgMakerTilesetConfigEntry[] {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new Error(`${label} は 1 件以上のエントリを含む配列で指定してください。`);
  }
  const out: RpgMakerTilesetConfigEntry[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    const itemLabel = `${label}[${i}]`;
    if (typeof item === "string") {
      if (!item.trim()) throw new Error(`${itemLabel} に空のパスは指定できません。`);
      out.push({ file: resolve(baseDir, item) });
      continue;
    }
    if (!isObj(item)) {
      throw new Error(`${itemLabel} はファイルパス文字列またはオブジェクトで指定してください。`);
    }

    let role: RpgMakerTilesetConfigEntry["role"];
    if (item.role !== undefined) {
      if (typeof item.role !== "string") {
        throw new Error(`${itemLabel}.role は文字列で指定してください。`);
      }
      const allowed: readonly string[] =
        sheetKind === "A1" ? VALID_A1_ROLES : sheetKind === "A3" ? VALID_A3_ROLES : [...VALID_A1_ROLES, ...VALID_A3_ROLES];
      if (!allowed.includes(item.role)) {
        const cand = suggest(item.role, allowed);
        throw new Error(
          `${itemLabel}.role "${item.role}" は無効です（使用可能: ${allowed.join(", ")}${cand ? `。もしかして "${cand}"？` : ""}）。`,
        );
      }
      role = item.role as RpgMakerTilesetConfigEntry["role"];
    }

    let align: RpgMakerTilesetConfigEntry["align"];
    if (item.align !== undefined) {
      if (typeof item.align !== "string" || !(VALID_ALIGNS as readonly string[]).includes(item.align)) {
        const cand = typeof item.align === "string" ? suggest(item.align, VALID_ALIGNS) : null;
        throw new Error(
          `${itemLabel}.align "${String(item.align)}" は無効です（使用可能: ${VALID_ALIGNS.join(", ")}${cand ? `。もしかして "${cand}"？` : ""}）。`,
        );
      }
      align = item.align as RpgMakerTilesetConfigEntry["align"];
    }

    if (item.allVariants !== undefined && typeof item.allVariants !== "boolean") {
      throw new Error(`${itemLabel}.allVariants は true / false で指定してください。`);
    }
    const slot = parseStrictIntField(item.slot, `${itemLabel}.slot`, 0, 127);
    const pairIndex = parseStrictIntField(item.pairIndex, `${itemLabel}.pairIndex`, 0, 23);
    const scale = parseStrictIntField(item.scale, `${itemLabel}.scale`, 1, 16);
    const tileX = parseStrictIntField(item.tileX, `${itemLabel}.tileX`, 0, 15);
    const tileY = parseStrictIntField(item.tileY, `${itemLabel}.tileY`, 0, 15);
    const flags = parseRpgMakerTileFlagRule(item.flags, `${itemLabel}.flags`);
    const topFlags = parseRpgMakerTileFlagRule(item.topFlags, `${itemLabel}.topFlags`);
    const wallFlags = parseRpgMakerTileFlagRule(item.wallFlags, `${itemLabel}.wallFlags`);

    out.push({
      ...(typeof item.file === "string" ? { file: resolve(baseDir, item.file) } : {}),
      ...(typeof item.top === "string" ? { top: resolve(baseDir, item.top) } : {}),
      ...(typeof item.wall === "string" ? { wall: resolve(baseDir, item.wall) } : {}),
      ...(role ? { role } : {}),
      ...(slot !== undefined ? { slot } : {}),
      ...(pairIndex !== undefined ? { pairIndex } : {}),
      ...(typeof item.variant === "string" ? { variant: item.variant } : {}),
      ...(typeof item.allVariants === "boolean" ? { allVariants: item.allVariants } : {}),
      ...(typeof item.clip === "string" ? { clip: item.clip } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(tileX !== undefined ? { tileX } : {}),
      ...(tileY !== undefined ? { tileY } : {}),
      ...(align ? { align } : {}),
      ...(flags ? { flags } : {}),
      ...(topFlags ? { topFlags } : {}),
      ...(wallFlags ? { wallFlags } : {}),
    });
  }
  return out;
}

/** タイルセット設定内の全入力ファイルパスを列挙する（`pxgraph build --watch` 監視用）。 */
export function collectRpgMakerTilesetInputPaths(
  sheets: Partial<Record<RpgMakerSheetKind, readonly RpgMakerTilesetConfigEntry[]>>,
): string[] {
  const paths: string[] = [];
  for (const list of Object.values(sheets)) {
    if (!list) continue;
    for (const e of list) {
      if (e.file) paths.push(e.file);
      if (e.top) paths.push(e.top);
      if (e.wall) paths.push(e.wall);
    }
  }
  return paths;
}

interface BuiltSheetWithRules {
  readonly result: RpgMakerSheetResult;
  readonly rulesByPlacement: readonly (RpgMakerTileFlagRule | undefined)[];
  readonly lintIgnore?: readonly string[];
}

function buildOneSheet(
  sheetKind: RpgMakerSheetKind,
  entries: readonly RpgMakerTilesetConfigEntry[],
  job: RpgMakerTilesetJob,
): BuiltSheetWithRules {
  const expandEntryFiles = (p: string): string[] => {
    if (existsSync(p) && statSync(p).isDirectory()) return expandGraphPaths([p]);
    return [p];
  };
  const extraWarnings: string[] = [];
  const sheetLintIgnores: Array<readonly string[] | undefined> = [];
  const loadTileGraphsTracked = (
    filePath: string,
    baseDir: string,
    opts?: { variant?: string; allVariants?: boolean; clip?: string },
  ): LoadedTileGraph[] => {
    const items = loadTileGraphs(filePath, baseDir, opts);
    for (const item of items) sheetLintIgnores.push(item.graph.lintIgnore);
    return items;
  };
  const mergeResult = (
    res: RpgMakerSheetResult,
    inputRules: readonly (RpgMakerTileFlagRule | { top?: RpgMakerTileFlagRule; wall?: RpgMakerTileFlagRule } | undefined)[],
  ): BuiltSheetWithRules => {
    const merged = extraWarnings.length > 0 ? { ...res, warnings: [...extraWarnings, ...res.warnings] } : res;
    const rulesByPlacement = merged.placements.map((p, idx) => {
      const srcIdx = merged.placementInputIndices?.[idx] ?? idx;
      const r = inputRules[srcIdx];
      if (!r) return undefined;
      if ("top" in r || "wall" in r) {
        return p.role === "wall" ? r.wall : r.top;
      }
      return r as RpgMakerTileFlagRule;
    });
    const lintIgnore = intersectLintIgnore(sheetLintIgnores);
    return { result: merged, rulesByPlacement, ...(lintIgnore ? { lintIgnore } : {}) };
  };

  if (sheetKind === "A1") {
    const inputs: RpgMakerA1SlotInput[] = [];
    const inputRules: Array<RpgMakerTileFlagRule | undefined> = [];
    for (const e of entries) {
      if (!e.file) throw new Error(`A1 エントリに "file" を指定してください。`);
      if (e.role && e.role !== "water" && e.role !== "shore" && e.role !== "waterfall") {
        throw new Error(`A1 エントリの role "${e.role}" は無効です（water / shore / waterfall を指定してください）。`);
      }
      const files = expandEntryFiles(e.file);
      let seqIdx = 0;
      for (const f of files) {
        const loaded = loadTileGraphsTracked(f, job.baseDir, {
          variant: e.variant,
          allVariants: e.allVariants ?? job.defaultAllVariants,
          clip: e.clip,
        });
        for (const item of loaded) {
          for (const w of item.warnings) extraWarnings.push(`${item.name}: ${w}`);
          const role: "water" | "shore" | "waterfall" =
            (e.role as "water" | "shore" | "waterfall" | undefined) ??
            (item.hasWaterfallNode ? "waterfall" : item.frames.length >= 2 ? "water" : "shore");
          if (e.slot !== undefined && seqIdx > 0) {
            throw new Error(
              `A1 の明示 slot (${e.slot}) は複数ファイル／allVariants 展開と同時に指定できません（"${item.name}"）。`,
            );
          }
          inputs.push({
            name: item.name,
            source: item.source,
            role,
            ...(e.slot !== undefined ? { slot: e.slot } : {}),
            frames: item.frames,
            srcTileSize: item.srcTileSize,
            sourceLayout: item.sourceLayout,
            cliffHeight: item.cliffHeight,
            borderPx: item.borderPx,
          });
          inputRules.push(e.flags);
          seqIdx++;
        }
      }
    }
    return mergeResult(assembleRpgMakerA1(inputs, job.tileSize), inputRules);
  }

  if (sheetKind === "A2") {
    const inputs: RpgMakerFloorSlotInput[] = [];
    const inputRules: Array<RpgMakerTileFlagRule | undefined> = [];
    for (const e of entries) {
      if (!e.file) throw new Error(`A2 エントリに "file" を指定してください。`);
      const files = expandEntryFiles(e.file);
      let seqIdx = 0;
      for (const f of files) {
        const loaded = loadTileGraphsTracked(f, job.baseDir, {
          variant: e.variant,
          allVariants: e.allVariants ?? job.defaultAllVariants,
          clip: e.clip,
        });
        for (const item of loaded) {
          for (const w of item.warnings) extraWarnings.push(`${item.name}: ${w}`);
          inputs.push({
            name: item.name,
            source: item.source,
            ...(e.slot !== undefined ? { slot: e.slot + seqIdx } : {}),
            buffer: item.frames[0]!,
            srcTileSize: item.srcTileSize,
            sourceLayout: item.sourceLayout,
            cliffHeight: item.cliffHeight,
            borderPx: item.borderPx,
          });
          inputRules.push(e.flags);
          seqIdx++;
        }
      }
    }
    return mergeResult(assembleRpgMakerA2(inputs, job.tileSize), inputRules);
  }

  if (sheetKind === "A3") {
    const inputs: RpgMakerWallSlotInput[] = [];
    const inputRules: Array<RpgMakerTileFlagRule | undefined> = [];
    for (const e of entries) {
      if (!e.file) throw new Error(`A3 エントリに "file" を指定してください。`);
      if (e.role && e.role !== "roof" && e.role !== "wall") {
        throw new Error(`A3 エントリの role "${e.role}" は無効です（roof / wall を指定してください）。`);
      }
      const files = expandEntryFiles(e.file);
      let seqIdx = 0;
      for (const f of files) {
        const loaded = loadTileGraphsTracked(f, job.baseDir, {
          variant: e.variant,
          allVariants: e.allVariants ?? job.defaultAllVariants,
          clip: e.clip,
        });
        for (const item of loaded) {
          for (const w of item.warnings) extraWarnings.push(`${item.name}: ${w}`);
          inputs.push({
            name: item.name,
            source: item.source,
            ...(e.slot !== undefined ? { slot: e.slot + seqIdx } : {}),
            ...(e.role === "roof" || e.role === "wall" ? { role: e.role } : {}),
            buffer: item.frames[0]!,
            srcTileSize: item.srcTileSize,
            sourceLayout: item.sourceLayout,
          });
          inputRules.push(e.flags);
          seqIdx++;
        }
      }
    }
    return mergeResult(assembleRpgMakerA3(inputs, job.tileSize), inputRules);
  }

  if (sheetKind === "A4") {
    const inputs: RpgMakerA4SlotInput[] = [];
    const inputRules: Array<{ top?: RpgMakerTileFlagRule; wall?: RpgMakerTileFlagRule } | undefined> = [];
    for (const e of entries) {
      if (e.top || e.wall) {
        const tops: LoadedTileGraph[] = [];
        if (e.top) {
          for (const tf of expandEntryFiles(e.top)) {
            tops.push(
              ...loadTileGraphsTracked(tf, job.baseDir, {
                variant: e.variant,
                allVariants: e.allVariants ?? job.defaultAllVariants,
                clip: e.clip,
              }),
            );
          }
        }
        const walls: LoadedTileGraph[] = [];
        if (e.wall) {
          for (const wf of expandEntryFiles(e.wall)) {
            walls.push(
              ...loadTileGraphsTracked(wf, job.baseDir, {
                variant: e.variant,
                allVariants: e.allVariants ?? job.defaultAllVariants,
                clip: e.clip,
              }),
            );
          }
        }
        if (tops.length > 1 && walls.length > 1 && tops.length !== walls.length) {
          throw new Error(
            `A4 ペアの天面数（${tops.length}）と壁面数（${walls.length}）が一致しません。バリアント数を揃えるか、片方を単一指定にしてください。`,
          );
        }
        const pairCount = Math.max(tops.length, walls.length);
        for (let pi = 0; pi < pairCount; pi++) {
          const topItem = tops[pi] ?? (tops.length === 1 ? tops[0] : undefined);
          const wallItem = walls[pi] ?? (walls.length === 1 ? walls[0] : undefined);
          if (topItem) for (const w of topItem.warnings) extraWarnings.push(`${topItem.name}(top): ${w}`);
          if (wallItem) for (const w of wallItem.warnings) extraWarnings.push(`${wallItem.name}(wall): ${w}`);
          const labelName = topItem?.name ?? wallItem?.name ?? `pair_${pi}`;
          const srcLabel = [topItem?.source, wallItem?.source].filter(Boolean).join(" + ");
          inputs.push({
            name: labelName,
            source: srcLabel,
            ...(e.pairIndex !== undefined ? { pairIndex: e.pairIndex + pi } : {}),
            ...(topItem
              ? {
                  top: {
                    buffer: topItem.frames[0]!,
                    srcTileSize: topItem.srcTileSize,
                    sourceLayout: topItem.sourceLayout,
                    cliffHeight: topItem.cliffHeight,
                    borderPx: topItem.borderPx,
                  },
                }
              : {}),
            ...(wallItem
              ? {
                  wall: {
                    buffer: wallItem.frames[0]!,
                    srcTileSize: wallItem.srcTileSize,
                    sourceLayout: wallItem.sourceLayout,
                  },
                }
              : {}),
          });
          inputRules.push({ top: e.topFlags ?? e.flags, wall: e.wallFlags ?? e.flags });
        }
      } else if (e.file) {
        const files = expandEntryFiles(e.file);
        let seqIdx = 0;
        for (const f of files) {
          const loaded = loadTileGraphsTracked(f, job.baseDir, {
            variant: e.variant,
            allVariants: e.allVariants ?? job.defaultAllVariants,
            clip: e.clip,
          });
          for (const item of loaded) {
            for (const w of item.warnings) extraWarnings.push(`${item.name}: ${w}`);
            if (item.sourceLayout === "wall16") {
              inputs.push({
                name: item.name,
                source: item.source,
                ...(e.pairIndex !== undefined ? { pairIndex: e.pairIndex + seqIdx } : {}),
                wall: { buffer: item.frames[0]!, srcTileSize: item.srcTileSize, sourceLayout: item.sourceLayout },
              });
            } else {
              inputs.push({
                name: item.name,
                source: item.source,
                ...(e.pairIndex !== undefined ? { pairIndex: e.pairIndex + seqIdx } : {}),
                top: {
                  buffer: item.frames[0]!,
                  srcTileSize: item.srcTileSize,
                  sourceLayout: item.sourceLayout,
                  cliffHeight: item.cliffHeight,
                  borderPx: item.borderPx,
                },
              });
            }
            inputRules.push({ top: e.topFlags ?? e.flags, wall: e.wallFlags ?? e.flags });
            seqIdx++;
          }
        }
      } else {
        throw new Error(`A4 エントリに "top"/"wall" または "file" を指定してください。`);
      }
    }
    return mergeResult(assembleRpgMakerA4(inputs, job.tileSize), inputRules);
  }

  if (sheetKind === "A5") {
    const inputs: RpgMakerSingleTileInput[] = [];
    const inputRules: Array<RpgMakerTileFlagRule | undefined> = [];
    for (const e of entries) {
      if (!e.file) throw new Error(`A5 エントリに "file" を指定してください。`);
      const files = expandEntryFiles(e.file);
      let seqIdx = 0;
      for (const f of files) {
        const loaded = loadTileGraphsTracked(f, job.baseDir, {
          variant: e.variant,
          allVariants: e.allVariants ?? job.defaultAllVariants,
          clip: e.clip,
        });
        for (const item of loaded) {
          for (const w of item.warnings) extraWarnings.push(`${item.name}: ${w}`);
          // A5 は 1 タイル厳密一致が必要なので、ターゲット全体の B〜E 用 defaultScale は暗黙継承しない
          inputs.push({
            name: item.name,
            source: item.source,
            ...(e.slot !== undefined ? { slot: e.slot + seqIdx } : {}),
            buffer: item.frames[0]!,
            ...(e.scale !== undefined ? { scale: e.scale } : {}),
          });
          inputRules.push(e.flags);
          seqIdx++;
        }
      }
    }
    return mergeResult(assembleRpgMakerA5(inputs, job.tileSize), inputRules);
  }

  // B / C / D / E 上層シート
  const inputs: RpgMakerUpperItemInput[] = [];
  const inputRules: Array<RpgMakerTileFlagRule | undefined> = [];
  for (const e of entries) {
    if (!e.file) throw new Error(`シート ${sheetKind} エントリに "file" を指定してください。`);
    const files = expandEntryFiles(e.file);
    let seqIdx = 0;
    for (const f of files) {
      const loaded = loadTileGraphsTracked(f, job.baseDir, {
        variant: e.variant,
        allVariants: e.allVariants ?? job.defaultAllVariants,
        clip: e.clip,
      });
      for (const item of loaded) {
        for (const w of item.warnings) extraWarnings.push(`${item.name}: ${w}`);
        if ((e.tileX !== undefined || e.tileY !== undefined) && seqIdx > 0) {
          throw new Error(
            `シート ${sheetKind} の明示座標 (tileX/tileY) は複数ファイル／allVariants 展開と同時に指定できません（"${item.name}"）。`,
          );
        }
        inputs.push({
          name: item.name,
          source: item.source,
          buffer: item.frames[0]!,
          ...(e.scale !== undefined ? { scale: e.scale } : job.defaultScale !== undefined ? { scale: job.defaultScale } : {}),
          ...(e.tileX !== undefined ? { tileX: e.tileX } : {}),
          ...(e.tileY !== undefined ? { tileY: e.tileY } : {}),
          ...(e.align ? { align: e.align } : {}),
        });
        inputRules.push(e.flags);
        seqIdx++;
      }
    }
  }
  return mergeResult(assembleRpgMakerUpperSheet(sheetKind, inputs, job.tileSize), inputRules);
}

/** 複数シート（A1〜A5 / B〜E）を一括生成し、PNG・メタ JSON・MZ 実機シミュレーション確認シート（暗/明）・任意 Tilesets.json パッチを書き出す。 */
export function runRpgMakerTilesetJob(job: RpgMakerTilesetJob): RpgMakerTilesetBuildSummary {
  const safeName = validateRpgMakerFileStem(job.name, "tileset name");
  const sheetSummaries: RpgMakerTilesetBuildSummary["sheets"] = [];
  const flagInputs: RpgMakerTilesetFlagSheetInput[] = [];
  const updatedKinds: RpgMakerSheetKind[] = [];
  const jobWarnings: string[] = [];
  let totalWarnings = 0;
  let totalSeamIssues = 0;

  // 先に全シートを構築・検証してから書き込み（途中失敗・--strict 失敗時の半端な出力や DB 改変を完全防止）
  const builtSheets: Array<{
    kind: RpgMakerSheetKind;
    result: RpgMakerSheetResult;
    rulesByPlacement: readonly (RpgMakerTileFlagRule | undefined)[];
    sim: RpgMakerSimSummary;
    lintIgnore?: readonly string[];
  }> = [];

  for (const kind of RPGMAKER_SHEET_KINDS) {
    const entries = job.sheets[kind];
    if (!entries || entries.length === 0) continue;
    const { result, rulesByPlacement, lintIgnore } = buildOneSheet(kind, entries, job);
    const sim = runRpgMakerSheetSimulations(result);
    builtSheets.push({ kind, result, rulesByPlacement, sim, ...(lintIgnore ? { lintIgnore } : {}) });
    flagInputs.push({
      sheetKind: kind,
      pngStem: `${safeName}_${kind}`,
      result,
      rulesByPlacement,
    });
    updatedKinds.push(kind);
    totalWarnings += result.warnings.length;
    totalSeamIssues += sim.totalSeamIssues;
  }
  if (builtSheets.length === 0) {
    throw new Error("出力するシート定義（A1〜A5 / B〜E）が 1 つも指定されていません。");
  }

  // 通行フラグエントリ生成（cellOverrides / topRowsStar 等のバリデーションもここで完了）
  const builtTileset = buildRpgMakerTilesetEntry({
    id: job.tilesetId ?? 1,
    name: safeName,
    mode: job.tilesetMode ?? 1,
    note: job.tilesetNote ?? "",
    sheets: flagInputs,
  });

  // patchMzProject 事前検証（Tilesets.json 存在確認・既存形式検査・出力フォルダ整合チェックを書き込み前に実施）
  let patchedResult: ReturnType<typeof patchRpgMakerTilesetsJson> | undefined;
  let mzTilesetsJsonPath: string | undefined;
  let existingTilesetsText: string | null = null;
  if (job.patchMzProject) {
    const projRoot = resolve(job.patchMzProject);
    const dataDir = join(projRoot, "data");
    mzTilesetsJsonPath = join(dataDir, "Tilesets.json");
    const hasExisting = existsSync(mzTilesetsJsonPath);
    if (hasExisting && !statSync(mzTilesetsJsonPath).isFile()) {
      throw new Error(`MZ データベースパス（${mzTilesetsJsonPath}）が通常ファイルではありません。`);
    }
    if (!hasExisting && !job.initMzDb) {
      throw new Error(
        `MZ プロジェクトに data/Tilesets.json（${mzTilesetsJsonPath}）が見つかりません。正しいプロジェクトルートを指定するか、新規作成を許可する場合は --init-db（設定では initMzDb: true）を指定してください。`,
      );
    }
    existingTilesetsText = hasExisting ? readFileSync(mzTilesetsJsonPath, "utf8") : null;
    patchedResult = patchRpgMakerTilesetsJson(existingTilesetsText, builtTileset, {
      ...(job.tilesetId !== undefined ? { tilesetId: job.tilesetId } : {}),
      sheetKindsUpdated: updatedKinds,
      updateName: job.tilesetId === undefined,
      updateMode: job.tilesetMode !== undefined,
    });

    const expectedTilesetsImgDir = join(projRoot, "img", "tilesets");
    if (normalizePathKey(job.outDir) !== normalizePathKey(expectedTilesetsImgDir)) {
      const relOut = relative(job.baseDir, resolve(job.outDir)).replace(/\\/g, "/") || ".";
      const relExpected = relative(job.baseDir, expectedTilesetsImgDir).replace(/\\/g, "/") || "img/tilesets";
      jobWarnings.push(
        `Tilesets.json を更新しますが、PNG 出力先（${relOut}）が MZ 標準フォルダ（${relExpected}）と異なります。`,
      );
    }
  }

  // 全出力予定パスを事前構築し、入力・設定ファイルの自己上書き・ディレクトリ衝突を検出する
  const protectedKeys = new Set<string>();
  if (job.configFilePath) protectedKeys.add(normalizePathKey(job.configFilePath));
  for (const inp of collectRpgMakerTilesetInputPaths(job.sheets)) {
    protectedKeys.add(normalizePathKey(inp));
  }

  const plannedWrites: Array<{ path: string; data: string | Uint8Array; atomic?: boolean }> = [];
  const seenOutKeys = new Set<string>();
  const stageWrite = (destPath: string, data: string | Uint8Array, atomic = false): void => {
    const key = normalizePathKey(destPath);
    if (protectedKeys.has(key)) {
      throw new Error(`出力ファイル "${resolve(destPath)}" が入力グラフまたは設定ファイルと同一パスになるため上書きを拒否しました。`);
    }
    if (seenOutKeys.has(key)) {
      throw new Error(`出力ファイル "${resolve(destPath)}" が重複しています。`);
    }
    if (existsSync(destPath) && statSync(destPath).isDirectory()) {
      throw new Error(`出力先 "${resolve(destPath)}" に同名のディレクトリが存在するため書き込めません。`);
    }
    seenOutKeys.add(key);
    plannedWrites.push({ path: destPath, data, atomic });
  };

  const metaDir = job.reportDir ? resolve(job.reportDir) : resolve(job.outDir);
  const writeContact = !job.noContact;

  for (const { kind, result, sim, lintIgnore } of builtSheets) {
    const pngName = `${safeName}_${kind}.png`;
    const jsonName = `${safeName}_${kind}.rpgmaker.json`;
    const simDarkName = `${safeName}_${kind}.sim.contact.png`;
    const simLightName = `${safeName}_${kind}.sim.contact.light.png`;
    const hd2dContactName = `${safeName}_${kind}.hd2d.contact.png`;

    const pngPath = join(job.outDir, pngName);
    const jsonPath = join(metaDir, jsonName);
    const simDarkPath = writeContact ? join(metaDir, simDarkName) : undefined;
    const simLightPath = writeContact ? join(metaDir, simLightName) : undefined;

    const pngBytes = encodePng(result.buffer.width, result.buffer.height, result.buffer.rgba);
    const hd2dOut = job.hd2dChannels ? extractHd2dChannels(result.buffer) : null;
    const normalPath = hd2dOut ? join(job.outDir, `${safeName}_${kind}.normal.png`) : undefined;
    const emissivePath = hd2dOut ? join(job.outDir, `${safeName}_${kind}.emissive.png`) : undefined;
    const specularPath = hd2dOut ? join(job.outDir, `${safeName}_${kind}.specular.png`) : undefined;
    const hd2dAudit = hd2dOut
      ? analyzeHd2dChannels(result.buffer, hd2dOut.normal, hd2dOut.emissive, hd2dOut.specular, {
          ...(lintIgnore ? { lintIgnore } : {}),
        })
      : undefined;
    const hd2dAuditWarnings = hd2dAudit ? hd2dAudit.warnings.map((w) => `${w.code}: ${w.message}`) : [];
    totalWarnings += hd2dAuditWarnings.length;
    const hd2dContactPath = hd2dOut && writeContact ? join(metaDir, hd2dContactName) : undefined;

    const sheetFlagRecords = builtTileset.records.filter((r) => r.sheet === kind);
    const sheetWarnings = [...result.warnings, ...hd2dAuditWarnings, ...jobWarnings];
    const metaDoc = {
      version: 1,
      generator: "pxgraph",
      engine: "RPG Maker MZ",
      kind: `tileset-${kind.toLowerCase()}`,
      sheet: kind,
      folder: "img/tilesets/",
      file: pngName,
      ...(hd2dOut
        ? {
            hd2dChannels: {
              normal: `${safeName}_${kind}.normal.png`,
              emissive: `${safeName}_${kind}.emissive.png`,
              specular: `${safeName}_${kind}.specular.png`,
            },
            ...(hd2dAudit ? { hd2dAudit: { emissiveRatio: hd2dAudit.emissiveRatio, emissivePixels: hd2dAudit.emissivePixels, normalVarianceRatio: hd2dAudit.normalVarianceRatio, specularBoostedRatio: hd2dAudit.specularBoostedRatio } } : {}),
          }
        : {}),
      tileSize: result.tileSize,
      sheetSize: [result.buffer.width, result.buffer.height],
      gridTiles: [result.buffer.width / result.tileSize, result.buffer.height / result.tileSize],
      reservedEmptyOrigin: kind === "B",
      checkedPlacements: sim.checkedPlacements,
      seamIssues: sim.totalSeamIssues,
      warnings: sheetWarnings,
      placements: result.placements,
      tileFlags: sheetFlagRecords,
      ...(simDarkPath ? { simulationContactDark: simDarkName } : {}),
      ...(simLightPath ? { simulationContactLight: simLightName } : {}),
      ...(hd2dContactPath ? { hd2dContact: hd2dContactName } : {}),
    };

    stageWrite(pngPath, pngBytes);
    if (hd2dOut && normalPath && emissivePath && specularPath) {
      stageWrite(normalPath, encodePng(hd2dOut.normal.width, hd2dOut.normal.height, hd2dOut.normal.rgba));
      stageWrite(emissivePath, encodePng(hd2dOut.emissive.width, hd2dOut.emissive.height, hd2dOut.emissive.rgba));
      stageWrite(specularPath, encodePng(hd2dOut.specular.width, hd2dOut.specular.height, hd2dOut.specular.rgba));
      if (hd2dContactPath) {
        const { sheet: hd2dSheet } = buildHd2dChannelsContactSheet(
          result.buffer,
          hd2dOut,
          `${safeName}_${kind}`,
          "dark",
          hd2dAudit,
        );
        stageWrite(hd2dContactPath, encodePng(hd2dSheet.width, hd2dSheet.height, hd2dSheet.rgba));
      }
    }
    if (simDarkPath && simLightPath) {
      const darkSheet = buildRpgMakerSimContactSheet(result, sim, `${safeName}_${kind}`, "dark");
      const lightSheet = buildRpgMakerSimContactSheet(result, sim, `${safeName}_${kind}`, "light");
      stageWrite(simDarkPath, encodePng(darkSheet.width, darkSheet.height, darkSheet.rgba));
      stageWrite(simLightPath, encodePng(lightSheet.width, lightSheet.height, lightSheet.rgba));
    }
    stageWrite(jsonPath, JSON.stringify(metaDoc, null, 2) + "\n");

    sheetSummaries.push({
      sheet: kind,
      png: pngPath,
      ...(normalPath ? { normalPng: normalPath } : {}),
      ...(emissivePath ? { emissivePng: emissivePath } : {}),
      ...(specularPath ? { specularPng: specularPath } : {}),
      json: jsonPath,
      ...(simDarkPath ? { simDark: simDarkPath } : {}),
      ...(simLightPath ? { simLight: simLightPath } : {}),
      ...(hd2dContactPath ? { hd2dContact: hd2dContactPath } : {}),
      ...(hd2dAudit ? { hasEmissivePixels: hd2dAudit.emissivePixels > 0 } : {}),
      width: result.buffer.width,
      height: result.buffer.height,
      slots: result.placements.length,
      seamIssues: sim.totalSeamIssues,
      warnings: sheetWarnings,
    });
  }

  totalWarnings += jobWarnings.length;

  let tilesetJsonPath: string | undefined;
  if (job.tilesetJson || job.patchMzProject) {
    tilesetJsonPath = join(metaDir, `${safeName}.tileset.json`);
    // パッチ時は既存エントリとマージ済みの実エントリをそのまま書き出す
    const entryOut = patchedResult ? patchedResult.mergedEntry : builtTileset.entry;
    stageWrite(tilesetJsonPath, JSON.stringify(entryOut, null, 2) + "\n");
  }

  // --strict 時は診断用確認シートは出力しつつ、実機 DB（data/Tilesets.json）への破壊的更新を遮断する
  const strictBlocked = job.strict === true && (totalWarnings > 0 || totalSeamIssues > 0);

  if (patchedResult && mzTilesetsJsonPath && !strictBlocked) {
    // 内容が 1 バイトも変わらない場合は DB ファイルを書き直さない（watch ループ防止）
    if (existingTilesetsText !== patchedResult.jsonText) {
      stageWrite(mzTilesetsJsonPath, patchedResult.jsonText, true);
    }
  }

  stageAndCommitFilesAtomic(
    plannedWrites,
    [...(job.configFilePath ? [job.configFilePath] : []), ...collectRpgMakerTilesetInputPaths(job.sheets)],
    "rpgmaker-tiles",
  );

  return {
    name: safeName,
    tileSize: job.tileSize,
    sheets: sheetSummaries,
    ...(tilesetJsonPath ? { tilesetJsonPath } : {}),
    ...(patchedResult && mzTilesetsJsonPath && !strictBlocked
      ? {
          patchedTilesetsJsonPath: mzTilesetsJsonPath,
          patchedTilesetId: patchedResult.tilesetId,
          updatedTileFlagCount: patchedResult.updatedTileCount,
        }
      : {}),
    totalWarnings,
    totalSeamIssues,
  };
}

/** Windows ドライブ文字（`C:\...`）と誤分割せずに `--pair <top>:<wall>` を分割する。 */
export function splitPairSpec(spec: string): readonly [string, string] | null {
  const pxBoundary = spec.indexOf(".px.json:");
  if (pxBoundary >= 0) {
    const left = spec.slice(0, pxBoundary + ".px.json".length);
    const right = spec.slice(pxBoundary + ".px.json:".length);
    return left.trim() && right.trim() ? [left, right] : null;
  }
  const jsonBoundary = spec.indexOf(".json:");
  if (jsonBoundary >= 0) {
    const left = spec.slice(0, jsonBoundary + ".json".length);
    const right = spec.slice(jsonBoundary + ".json:".length);
    return left.trim() && right.trim() ? [left, right] : null;
  }
  // ドライブレター（先頭 1 文字英字 + ":"）をスキップして最初の ":" で分割
  const start = /^[A-Za-z]:/.test(spec) ? 2 : 0;
  const idx = spec.indexOf(":", start);
  if (idx < 0) return null;
  const left = spec.slice(0, idx);
  const right = spec.slice(idx + 1);
  return left.trim() && right.trim() ? [left, right] : null;
}

function readNextOptionValue(args: string[], nextIndex: number): string | null {
  const val = args[nextIndex];
  if (!val || val.startsWith("-")) return null;
  return val;
}

/** `pxgraph rpgmaker-tiles` サブコマンド本体。 */
export function cmdRpgMakerTiles(args: string[]): number {
  let configPath: string | undefined;
  let sheetKind: RpgMakerSheetKind | undefined;
  let cliTileSize: RpgMakerTileSize | undefined;
  let cliOutDir: string | undefined;
  let cliName: string | undefined;
  let cliScale: number | undefined;
  let cliAllVariants = false;
  let align: "bottom-center" | "center" | "top-left" | undefined;
  let cliTilesetJson = false;
  let cliTilesetId: number | undefined;
  let cliTilesetMode: 0 | 1 | undefined;
  let cliTilesetNote: string | undefined;
  let cliPatchMzProject: string | undefined;
  let cliInitMzDb = false;
  let cliHd2dChannels = false;
  let cliReportDir: string | undefined;
  let cliNoContact = false;
  let strict = false;
  let asJson = false;

  const positional: string[] = [];
  const a1Typed: RpgMakerTilesetConfigEntry[] = [];
  const a4Pairs: RpgMakerTilesetConfigEntry[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--config") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --config: 設定ファイルパスを指定してください。\n  修正方法: --config tileset.rpgmaker.json\n");
        return 1;
      }
      configPath = v;
    } else if (a === "--sheet") {
      const raw = readNextOptionValue(args, ++i);
      const s = (raw ?? "").toUpperCase();
      if (!raw || !isRpgMakerSheetKind(s)) {
        const cand = raw ? suggest(s, RPGMAKER_SHEET_KINDS) : null;
        process.stderr.write(
          `ERROR [E_CLI] --sheet: 未知のシート種別 "${raw ?? ""}" です。\n  修正方法: ${cand ? `--sheet ${cand}` : `使えるシート: ${RPGMAKER_SHEET_KINDS.join(", ")}`}\n`,
        );
        return 1;
      }
      sheetKind = s;
    } else if (a === "--tile-size") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !isRpgMakerTileSize(n)) {
        process.stderr.write(
          `ERROR [E_CLI] --tile-size: "${raw ?? ""}" は RPG ツクール MZ で使えません。\n  修正方法: ${RPGMAKER_TILE_SIZES.join(" / ")} のいずれかを指定する（既定 48）。\n`,
        );
        return 1;
      }
      cliTileSize = n;
    } else if (a === "--out" || a === "-o") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] ${a}: 出力フォルダを指定してください。\n  修正方法: ${a} out/tilesets\n`);
        return 1;
      }
      cliOutDir = v;
    } else if (a === "--name") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --name: 出力ファイル接頭辞を指定してください。\n  修正方法: --name Field\n");
        return 1;
      }
      cliName = v;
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
        process.stderr.write(`ERROR [E_CLI] --align: 未知の値 "${v ?? ""}" です。\n  修正方法: bottom-center / center / top-left のいずれかを指定する。\n`);
        return 1;
      }
      align = v as "bottom-center" | "center" | "top-left";
    } else if (a === "--all-variants") cliAllVariants = true;
    else if (a === "--tileset-json") cliTilesetJson = true;
    else if (a === "--tileset-id") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 1 || n > 9999) {
        process.stderr.write(`ERROR [E_CLI] --tileset-id: "${raw ?? ""}" は無効です（1〜9999 の整数）。\n  修正方法: --tileset-id 2\n`);
        return 1;
      }
      cliTilesetId = n;
    } else if (a === "--tileset-mode") {
      const raw = readNextOptionValue(args, ++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || (n !== 0 && n !== 1)) {
        process.stderr.write(`ERROR [E_CLI] --tileset-mode: "${raw ?? ""}" は無効です（0=フィールド, 1=エリア）。\n  修正方法: --tileset-mode 1\n`);
        return 1;
      }
      cliTilesetMode = n;
    } else if (a === "--tileset-note") {
      const v = readNextOptionValue(args, ++i);
      if (v === null) {
        process.stderr.write(`ERROR [E_CLI] --tileset-note: メモ文字列を指定してください。\n  修正方法: --tileset-note "<GeneratedBy:pxgraph>"\n`);
        return 1;
      }
      cliTilesetNote = v;
    } else if (a === "--patch-mz-project") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write(`ERROR [E_CLI] --patch-mz-project: RPG ツクール MZ プロジェクトフォルダを指定してください。\n  修正方法: --patch-mz-project ./my-mz-game\n`);
        return 1;
      }
      cliPatchMzProject = v;
    } else if (a === "--init-db") cliInitMzDb = true;
    else if (a === "--hd2d-channels") cliHd2dChannels = true;
    else if (a === "--report-dir") {
      const v = readNextOptionValue(args, ++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --report-dir: 確認シート・メタ JSON の分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir reports/tilesets\n");
        return 1;
      }
      cliReportDir = v;
    } else if (a === "--no-contact") cliNoContact = true;
    else if (a === "--strict") strict = true;
    else if (a === "--json") asJson = true;
    else if (a === "--water" || a === "--shore" || a === "--waterfall") {
      const f = readNextOptionValue(args, ++i);
      if (!f) {
        process.stderr.write(`ERROR [E_CLI] ${a}: グラフファイルを指定してください。\n  修正方法: ${a} water.px.json\n`);
        return 1;
      }
      const role = a === "--water" ? "water" : a === "--shore" ? "shore" : "waterfall";
      a1Typed.push({ file: resolve(f), role });
    } else if (a === "--pair") {
      const spec = readNextOptionValue(args, ++i);
      const parts = spec ? splitPairSpec(spec) : null;
      if (!parts) {
        process.stderr.write(
          `ERROR [E_CLI] --pair: "<top.px.json>:<wall.px.json>" の形式で両辺に空でないパスを指定してください。\n  修正方法: --pair dungeon-top.px.json:dungeon-wall.px.json\n`,
        );
        return 1;
      }
      a4Pairs.push({ top: resolve(parts[0]), wall: resolve(parts[1]) });
    } else if (a === "--top") {
      const f = readNextOptionValue(args, ++i);
      if (!f) {
        process.stderr.write(`ERROR [E_CLI] --top: 天面グラフファイルを指定してください。\n  修正方法: --top ceiling.px.json\n`);
        return 1;
      }
      a4Pairs.push({ top: resolve(f) });
    } else if (a === "--wall") {
      const f = readNextOptionValue(args, ++i);
      if (!f) {
        process.stderr.write(`ERROR [E_CLI] --wall: 壁面グラフファイルを指定してください。\n  修正方法: --wall wall.px.json\n`);
        return 1;
      }
      a4Pairs.push({ wall: resolve(f) });
    } else if (!a.startsWith("-")) {
      positional.push(a);
    } else {
      process.stderr.write(`ERROR [E_CLI] rpgmaker-tiles: 不明なオプション "${a}" です。\n  修正方法: pxgraph --help でオプションを確認する。\n`);
      return 1;
    }
  }

  // シート指定と矛盾するオプションの組み合わせを明示的に拒否する
  if (configPath && (sheetKind || positional.length > 0 || a1Typed.length > 0 || a4Pairs.length > 0)) {
    process.stderr.write(
      `ERROR [E_CLI] rpgmaker-tiles: --config 指定時は --sheet / 個別入力ファイル / --water / --pair 等を併用できません。\n  修正方法: すべて --config の JSON 内に書くか、--config を外す。\n`,
    );
    return 1;
  }
  if (!configPath && sheetKind && sheetKind !== "A1" && a1Typed.length > 0) {
    process.stderr.write(
      `ERROR [E_CLI] rpgmaker-tiles: --water / --shore / --waterfall は --sheet A1 専用です（現在: --sheet ${sheetKind}）。\n  修正方法: --sheet A1 に変更するか該当オプションを外す。\n`,
    );
    return 1;
  }
  if (!configPath && sheetKind && sheetKind !== "A4" && a4Pairs.length > 0) {
    process.stderr.write(
      `ERROR [E_CLI] rpgmaker-tiles: --pair / --top / --wall は --sheet A4 専用です（現在: --sheet ${sheetKind}）。\n  修正方法: --sheet A4 に変更するか該当オプションを外す。\n`,
    );
    return 1;
  }

  try {
    const t0 = Date.now();
    let job: RpgMakerTilesetJob;

    if (configPath) {
      const absCfg = resolve(configPath);
      if (!existsSync(absCfg)) {
        throw new Error(`設定ファイル "${configPath}" が見つかりません。`);
      }
      const parsed = parseJson(readFileSync(absCfg, "utf8"));
      if (!parsed.value || !isObj(parsed.value)) {
        throw new Error(`${configPath}: JSON オブジェクトで書いてください。`);
      }
      const root = parsed.value;
      const baseDir = dirname(absCfg);
      let cfgTileSize: RpgMakerTileSize = 48;
      if (root.tileSize !== undefined) {
        if (typeof root.tileSize !== "number" || !isRpgMakerTileSize(root.tileSize)) {
          throw new Error(`${configPath}: tileSize (${String(root.tileSize)}) は 16 / 24 / 32 / 48 のいずれかを指定してください。`);
        }
        cfgTileSize = root.tileSize;
      }
      const cfgScale = parseStrictIntField(root.scale, `${configPath}: scale`, 1, 16);
      if (!isObj(root.sheets)) {
        throw new Error(`${configPath}: "sheets": { "A2": [...], ... } を指定してください。`);
      }
      const sheets: Partial<Record<RpgMakerSheetKind, RpgMakerTilesetConfigEntry[]>> = {};
      for (const [k, v] of Object.entries(root.sheets)) {
        const up = k.toUpperCase();
        if (!isRpgMakerSheetKind(up)) {
          throw new Error(`${configPath}: 未知のシート種別 "${k}" です（${RPGMAKER_SHEET_KINDS.join(", ")}）。`);
        }
        if (sheets[up] !== undefined) {
          throw new Error(`${configPath}: シート種別 "${up}" が大文字・小文字違いで重複定義されています。`);
        }
        sheets[up] = parseRpgMakerSheetEntries(v, baseDir, `sheets.${k}`, up);
      }
      if (Object.keys(sheets).length === 0) {
        throw new Error(`${configPath}: sheets に 1 つ以上のシート定義を書いてください。`);
      }
      const effectiveScale = cliScale ?? cfgScale;
      const cfgTilesetId = parseStrictIntField(root.tilesetId, `${configPath}: tilesetId`, 1, 9999);
      let cfgTilesetMode: 0 | 1 | undefined;
      if (root.tilesetMode !== undefined) {
        if (root.tilesetMode !== 0 && root.tilesetMode !== 1) {
          throw new Error(`${configPath}: tilesetMode は 0（フィールド）または 1（エリア）で指定してください。`);
        }
        cfgTilesetMode = root.tilesetMode;
      }
      if (root.tilesetJson !== undefined && typeof root.tilesetJson !== "boolean") {
        throw new Error(`${configPath}: tilesetJson は true / false で指定してください。`);
      }
      if (root.initMzDb !== undefined && typeof root.initMzDb !== "boolean") {
        throw new Error(`${configPath}: initMzDb は true / false で指定してください。`);
      }
      if (root.tilesetNote !== undefined && typeof root.tilesetNote !== "string") {
        throw new Error(`${configPath}: tilesetNote は文字列で指定してください。`);
      }
      let cfgPatchMz: string | undefined;
      if (root.patchMzProject !== undefined) {
        if (typeof root.patchMzProject !== "string" || !root.patchMzProject.trim()) {
          throw new Error(`${configPath}: patchMzProject は空でないパスで指定してください。`);
        }
        cfgPatchMz = resolve(baseDir, root.patchMzProject.trim());
      }
      const effectivePatchMz = cliPatchMzProject ? resolve(cliPatchMzProject) : cfgPatchMz;
      const defaultOutDir = effectivePatchMz ? join(effectivePatchMz, "img", "tilesets") : resolve("out/rpgmaker-tilesets");
      const cfgReportDir =
        typeof root.reportDir === "string" && root.reportDir.trim()
          ? resolve(baseDir, root.reportDir.trim())
          : undefined;
      const cfgNoContact = root.noContact === true || root.contact === false;
      const effectiveReportDir = cliReportDir ? resolve(cliReportDir) : cfgReportDir;
      const effectiveNoContact = cliNoContact || cfgNoContact;
      job = {
        // 明示 CLI フラグは設定ファイルの既定値を上書きする
        name: cliName ?? (typeof root.name === "string" && root.name.trim() ? root.name.trim() : "Tileset"),
        outDir: cliOutDir ? resolve(cliOutDir) : typeof root.out === "string" ? resolve(baseDir, root.out) : defaultOutDir,
        tileSize: cliTileSize ?? cfgTileSize,
        ...(effectiveScale !== undefined ? { defaultScale: effectiveScale } : {}),
        defaultAllVariants: cliAllVariants || root.allVariants === true,
        baseDir,
        sheets,
        configFilePath: absCfg,
        strict,
        ...(cliTilesetJson || root.tilesetJson === true ? { tilesetJson: true } : {}),
        ...(cliTilesetId !== undefined ? { tilesetId: cliTilesetId } : cfgTilesetId !== undefined ? { tilesetId: cfgTilesetId } : {}),
        ...(cliTilesetMode !== undefined ? { tilesetMode: cliTilesetMode } : cfgTilesetMode !== undefined ? { tilesetMode: cfgTilesetMode } : {}),
        ...(cliTilesetNote !== undefined ? { tilesetNote: cliTilesetNote } : root.tilesetNote !== undefined ? { tilesetNote: root.tilesetNote } : {}),
        ...(effectivePatchMz ? { patchMzProject: effectivePatchMz } : {}),
        ...(cliInitMzDb || root.initMzDb === true ? { initMzDb: true } : {}),
        ...(cliHd2dChannels || root.hd2dChannels === true ? { hd2dChannels: true } : {}),
        ...(effectiveReportDir ? { reportDir: effectiveReportDir } : {}),
        ...(effectiveNoContact ? { noContact: true } : {}),
      };
    } else {
      if (!sheetKind) {
        process.stderr.write(
          `ERROR [E_CLI] rpgmaker-tiles: --sheet <A1|A2|A3|A4|A5|B|C|D|E> または --config <file> を指定してください。\n  修正方法: pxgraph rpgmaker-tiles --sheet A2 --tile-size 48 --out out/tilesets examples/grass-autotile.px.json\n`,
        );
        return 1;
      }
      const list: RpgMakerTilesetConfigEntry[] = [];
      if (sheetKind === "A1") list.push(...a1Typed);
      if (sheetKind === "A4") list.push(...a4Pairs);
      for (const p of positional) {
        list.push({
          file: resolve(p),
          ...(cliScale !== undefined ? { scale: cliScale } : {}),
          ...(align ? { align } : {}),
        });
      }
      if (list.length === 0) {
        process.stderr.write(
          `ERROR [E_CLI] rpgmaker-tiles: シート ${sheetKind} に入れる入力グラフを 1 つ以上指定してください。\n  修正方法: pxgraph rpgmaker-tiles --sheet ${sheetKind} --out out/tilesets <file.px.json...>\n`,
        );
        return 1;
      }
      const effectivePatchMz = cliPatchMzProject ? resolve(cliPatchMzProject) : undefined;
      job = {
        name: cliName ?? "Tileset",
        outDir: cliOutDir
          ? resolve(cliOutDir)
          : effectivePatchMz
            ? join(effectivePatchMz, "img", "tilesets")
            : resolve("out/rpgmaker-tilesets"),
        tileSize: cliTileSize ?? 48,
        ...(cliScale !== undefined ? { defaultScale: cliScale } : {}),
        defaultAllVariants: cliAllVariants,
        baseDir: process.cwd(),
        sheets: { [sheetKind]: list },
        strict,
        ...(cliTilesetJson ? { tilesetJson: true } : {}),
        ...(cliTilesetId !== undefined ? { tilesetId: cliTilesetId } : {}),
        ...(cliTilesetMode !== undefined ? { tilesetMode: cliTilesetMode } : {}),
        ...(cliTilesetNote !== undefined ? { tilesetNote: cliTilesetNote } : {}),
        ...(effectivePatchMz ? { patchMzProject: effectivePatchMz } : {}),
        ...(cliInitMzDb ? { initMzDb: true } : {}),
        ...(cliHd2dChannels ? { hd2dChannels: true } : {}),
        ...(cliReportDir ? { reportDir: resolve(cliReportDir) } : {}),
        ...(cliNoContact ? { noContact: true } : {}),
      };
    }

    const summary = runRpgMakerTilesetJob(job);
    if (asJson) {
      process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
    } else {
      for (const s of summary.sheets) {
        process.stdout.write(
          `[MZ ${s.sheet}] ${s.png} (${s.width}x${s.height}, ${summary.tileSize}px, ${s.slots} スロット, seam=${s.seamIssues})\n`,
        );
        if (s.simDark) process.stdout.write(`  確認シート(暗): ${s.simDark}\n`);
        if (s.simLight) process.stdout.write(`  確認シート(明): ${s.simLight}\n`);
        if (s.hd2dContact) process.stdout.write(`  4ch 確認シート: ${s.hd2dContact}\n`);
        for (const w of s.warnings) {
          process.stdout.write(`  WARN: ${w}\n`);
        }
      }
      if (summary.tilesetJsonPath) {
        process.stdout.write(`  Tilesets.json エントリ: ${summary.tilesetJsonPath}\n`);
      }
      if (summary.patchedTilesetsJsonPath) {
        process.stdout.write(
          `  MZ DB 非破壊更新: ${summary.patchedTilesetsJsonPath} (id=${summary.patchedTilesetId}, flags=${summary.updatedTileFlagCount} タイル)\n`,
        );
      }
      process.stdout.write(`所要時間: ${Date.now() - t0}ms\n`);
    }

    if (strict && (summary.totalWarnings > 0 || summary.totalSeamIssues > 0)) {
      process.stderr.write(
        `ERROR [E_STRICT] rpgmaker-tiles: 警告 ${summary.totalWarnings} 件 / 継ぎ目エラー ${summary.totalSeamIssues} 件が発生しました（--strict）。\n  修正方法: 確認シートと警告メッセージを確認して修正する。\n`,
      );
      return 1;
    }
    return 0;
  } catch (err) {
    process.stderr.write(
      `ERROR [E_RPGMAKER] rpgmaker-tiles: ${err instanceof Error ? err.message : String(err)}\n  修正方法: タイルサイズ（16/24/48px）や入力グラフ・シート指定を確認する。\n`,
    );
    return 1;
  }
}
