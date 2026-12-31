// `pxgraph pack` — 複数グラフを 1 枚のメガアトラスへ決定的パッキング（Phase 4）。
// `--dedupe` による同一フレーム重複排除、法線マップ同期アトラス、エンジン別書き出し、--manifest / --codegen 対応。

import {
  PixelBuffer,
  RPGMAKER_TILE_SIZES,
  assembleRpgMakerUpperSheet,
  compileGraphText,
  generateNormalMap,
  isRpgMakerTileSize,
  parseJson,
  renderGraph,
  suggest,
  type CompiledGraph,
  type ImageLoader,
  type RpgMakerTileSize,
} from "@pxgraph/core";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  CODEGEN_TARGETS,
  defaultCodegenFileName,
  generateCatalogCode,
  type CodegenTarget,
} from "./codegen";
import {
  EXPORT_FORMATS,
  buildAsepriteJson,
  buildGodotSpriteFramesTres,
  buildManifestJson,
  buildTexturePackerJson,
  buildUnityAuxiliaryMeta,
  buildUnityJson,
  buildUnityTextureMeta,
  detectPixelMetadata,
  findGodotProject,
  unityGuid,
  type ExportAssetSheet,
  type ExportAutotileSpec,
  type ExportAuxMaps,
  type ExportClipSpec,
  type ExportFormat,
  type ExportManifestEntry,
  type ExportNineSliceSpec,
  type UnitySecondaryTex,
} from "./export";
import { formatIssues } from "./format";
import { normalizePathKey } from "./build-cache";
import { isAssetGraphFile, makeGraphLoader, makeStyleLoader } from "./loaders";
import { decodePng, encodePng } from "./png";
import { buildRpgMakerSimContactSheet, runRpgMakerSheetSimulations } from "./rpgmaker";

export interface PackRunOptions {
  inputs: string[];
  outDir: string;
  atlasName: string;
  format: ExportFormat;
  dedupe: boolean;
  padding: number;
  powerOfTwo: boolean;
  maxSize: number;
  allClips: boolean;
  allVariants: boolean;
  manifest?: string;
  codegen?: CodegenTarget | null;
  codegenOut?: string;
  /** Phase 37: 書き込み直前に予定出力パス群を通知し、他ターゲット・入力ファイルとの衝突を事前拒否する。 */
  onPlannedFiles?: (absPaths: readonly string[]) => void;
  baseDir?: string;
  /** Phase 30: format="rpgmaker" 時の MZ タイルサイズ（既定 48）。 */
  rpgTileSize?: RpgMakerTileSize;
  /** Phase 30: format="rpgmaker" 時のプロップ整数拡大倍率。 */
  rpgScale?: number;
  /** Phase 38: 確認シート・メタ JSON の分離出力先ディレクトリ。 */
  reportDir?: string;
  /** Phase 38: true の場合、確認シート PNG の生成を省略する。 */
  noContact?: boolean;
}

export interface PackAssetEntry {
  name: string;
  source: string;
  frameWidth: number;
  frameHeight: number;
  fps: number;
  frameDurations?: readonly number[];
  loop: boolean;
  tile: boolean;
  anchorPx: readonly [number, number];
  frames: PixelBuffer[];
  normalFrames: PixelBuffer[] | null;
  emissiveFrames: PixelBuffer[] | null;
  specularFrames: PixelBuffer[] | null;
  clips?: ExportClipSpec[];
  autotile?: ExportAutotileSpec;
  nineSlice?: ExportNineSliceSpec;
}

export function expandGraphPaths(inputs: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const addFile = (p: string) => {
    const abs = resolve(p);
    if (!seen.has(abs)) {
      seen.add(abs);
      out.push(abs);
    }
  };
  const walkDir = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "out" || entry.name.startsWith(".")) continue;
        walkDir(full);
      } else if (isAssetGraphFile(entry.name)) {
        addFile(full);
      }
    }
  };
  for (const input of inputs) {
    const abs = resolve(input);
    if (!existsSync(abs)) {
      throw new Error(`入力パス "${input}" が見つかりません。`);
    }
    if (statSync(abs).isDirectory()) {
      walkDir(abs);
    } else {
      const base = basename(abs);
      if (base.endsWith(".scene.px.json") || base.endsWith(".wardrobe.px.json")) {
        throw new Error(`"${input}" はシーン／着せ替え定義ファイルです。単体アセットグラフ（*.px.json）を指定してください。`);
      }
      addFile(abs);
    }
  }
  return out;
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

function stripExt(filePath: string): string {
  const base = basename(filePath);
  if (base.endsWith(".px.json")) return base.slice(0, -".px.json".length);
  if (base.endsWith(".json")) return base.slice(0, -".json".length);
  return base;
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

interface UniqueSlice {
  id: number;
  width: number;
  height: number;
  rgba: Uint8Array;
  normalRgba: Uint8Array | null;
  emissiveRgba: Uint8Array | null;
  specularRgba: Uint8Array | null;
  sortKey: string;
}

interface PlacedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 決定的なシェルフ型 2D ビンパッキング。 */
function packSlicesDeterministic(
  slices: readonly UniqueSlice[],
  padding: number,
  maxSize: number,
  powerOfTwo: boolean,
): { width: number; height: number; placed: Map<number, PlacedRect> } {
  const ordered = [...slices].sort(
    (a, b) => b.height - a.height || b.width - a.width || (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : a.id - b.id),
  );
  const totalArea = ordered.reduce((s, r) => s + (r.width + padding) * (r.height + padding), 0);
  const maxItemW = Math.max(1, ...ordered.map((r) => r.width + padding * 2));
  let targetW = Math.max(maxItemW, Math.ceil(Math.sqrt(totalArea * 1.15)));
  if (powerOfTwo) targetW = nextPow2(targetW);
  targetW = Math.min(maxSize, targetW);

  const tryPack = (widthLimit: number): { width: number; height: number; placed: Map<number, PlacedRect> } | null => {
    const placed = new Map<number, PlacedRect>();
    let curX = padding;
    let curY = padding;
    let shelfH = 0;
    let usedW = 0;

    for (const s of ordered) {
      if (curX + s.width + padding > widthLimit) {
        curX = padding;
        curY += shelfH + padding;
        shelfH = 0;
      }
      if (curX + s.width + padding > widthLimit || curY + s.height + padding > maxSize) {
        return null;
      }
      placed.set(s.id, { x: curX, y: curY, w: s.width, h: s.height });
      usedW = Math.max(usedW, curX + s.width + padding);
      curX += s.width + padding;
      shelfH = Math.max(shelfH, s.height);
    }

    const rawH = curY + shelfH + padding;
    const finalW = powerOfTwo ? nextPow2(usedW) : usedW;
    const finalH = powerOfTwo ? nextPow2(rawH) : rawH;
    if (finalW > maxSize || finalH > maxSize) return null;
    return { width: Math.max(1, finalW), height: Math.max(1, finalH), placed };
  };

  for (let w = targetW; w <= maxSize; w = powerOfTwo ? w * 2 : Math.min(maxSize, Math.ceil(w * 1.25 + 32))) {
    const attempt = tryPack(w);
    if (attempt) return attempt;
    if (w === maxSize) break;
  }
  throw new Error(`アトラス上限（${maxSize}x${maxSize}）に収まりません。--max-size を広げるか入力数を分けてください。`);
}

function renderOneEntry(
  filePath: string,
  entryName: string,
  baseDir: string,
  opts: { clip?: string; variant?: string; allClips?: boolean },
): PackAssetEntry {
  const text = readFileSync(filePath, "utf8");
  const rawJson = parseJson(text).value;
  const loader = makeImageLoader(filePath);
  const styleLoader = makeStyleLoader(filePath);
  const graphLoader = makeGraphLoader(filePath);
  const absPath = resolve(filePath);
  const relSource = relative(baseDir, filePath).replace(/\\/g, "/");

  const probe = compileGraphText(text, {
    loadImage: loader,
    loadStyle: styleLoader,
    loadGraph: graphLoader,
    basePath: absPath,
    ...(opts.variant ? { variant: opts.variant } : {}),
  });
  if (!probe.graph) {
    throw new Error(`${filePath} の検証に失敗しました:\n${formatIssues(probe.issues)}`);
  }

  const meta = detectPixelMetadata(probe.graph, rawJson);

  // マルチクリップ統合パック
  if (opts.allClips && probe.graph.clips.size > 0 && !opts.clip) {
    const frames: PixelBuffer[] = [];
    const normals: PixelBuffer[] = [];
    const emissives: PixelBuffer[] = [];
    const speculars: PixelBuffer[] = [];
    const clips: ExportClipSpec[] = [];
    let hasNormal = false;
    let hasEmissive = false;
    let hasSpecular = false;

    for (const [cName, cDef] of probe.graph.clips) {
      const c = compileGraphText(text, {
        loadImage: loader,
        loadStyle: styleLoader,
        loadGraph: graphLoader,
        basePath: absPath,
        clip: cName,
        ...(opts.variant ? { variant: opts.variant } : {}),
      });
      if (!c.graph) throw new Error(`${filePath} (clip:${cName}) の検証に失敗しました`);
      const r = renderGraph(c.graph);
      const from = frames.length;
      frames.push(...r.frames);
      if (r.normalFrames) {
        hasNormal = true;
        normals.push(...r.normalFrames);
      } else {
        for (const f of r.frames) normals.push(generateNormalMap(f, { strength: 2.0, tile: c.graph.canvas.tile }));
      }
      if (r.emissiveFrames) {
        hasEmissive = true;
        emissives.push(...r.emissiveFrames);
      } else {
        for (const f of r.frames) emissives.push(new PixelBuffer(f.width, f.height));
      }
      if (r.specularFrames) {
        hasSpecular = true;
        speculars.push(...r.specularFrames);
      } else {
        for (const f of r.frames) speculars.push(new PixelBuffer(f.width, f.height));
      }
      clips.push({
        name: cName,
        from,
        to: frames.length - 1,
        fps: cDef.fps,
        loop: cDef.loop,
        ...(c.graph.canvas.frameDurations ? { frameDurations: c.graph.canvas.frameDurations } : {}),
      });
    }

    const anyClipDur = clips.some((cl) => cl.frameDurations !== undefined);
    const flatDurations = anyClipDur
      ? clips.flatMap((cl) => {
          const count = cl.to - cl.from + 1;
          const fallbackMs = Math.max(10, Math.round(1000 / Math.max(1, cl.fps)));
          return Array.from({ length: count }, (_, idx) => cl.frameDurations?.[idx] ?? fallbackMs);
        })
      : undefined;

    return {
      name: entryName,
      source: relSource,
      frameWidth: probe.graph.canvas.width,
      frameHeight: probe.graph.canvas.height,
      fps: probe.graph.canvas.fps,
      ...(flatDurations ? { frameDurations: flatDurations } : {}),
      loop: probe.graph.canvas.loop,
      tile: probe.graph.canvas.tile,
      anchorPx: probe.graph.canvas.anchor,
      frames,
      normalFrames: hasNormal ? normals : null,
      emissiveFrames: hasEmissive ? emissives : null,
      specularFrames: hasSpecular ? speculars : null,
      clips,
      ...meta,
    };
  }

  const compiled =
    opts.clip !== undefined
      ? compileGraphText(text, {
          loadImage: loader,
          loadStyle: styleLoader,
          loadGraph: graphLoader,
          basePath: absPath,
          clip: opts.clip,
          ...(opts.variant ? { variant: opts.variant } : {}),
        })
      : probe;
  if (!compiled.graph) throw new Error(`${filePath} の検証に失敗しました`);
  const g: CompiledGraph = compiled.graph;
  const r = renderGraph(g);

  return {
    name: entryName,
    source: relSource,
    frameWidth: g.canvas.width,
    frameHeight: g.canvas.height,
    fps: g.canvas.fps,
    ...(g.canvas.frameDurations ? { frameDurations: g.canvas.frameDurations } : {}),
    loop: g.canvas.loop,
    tile: g.canvas.tile,
    anchorPx: g.canvas.anchor,
    frames: r.frames,
    normalFrames: r.normalFrames ?? null,
    emissiveFrames: r.emissiveFrames ?? null,
    specularFrames: r.specularFrames ?? null,
    ...meta,
  };
}

export interface PackSummary {
  atlasPng: string;
  normalPng?: string;
  emissivePng?: string;
  specularPng?: string;
  hasEmissivePixels?: boolean;
  dataFile: string;
  writtenFiles: string[];
  width: number;
  height: number;
  assetCount: number;
  totalFrames: number;
  uniqueFrames: number;
  entries: ExportManifestEntry[];
}

function assertUniquePackOutputs(planned: readonly string[]): void {
  const seen = new Map<string, string>();
  for (const p of planned) {
    const abs = resolve(p);
    const key = normalizePathKey(abs);
    const prev = seen.get(key);
    if (prev) {
      throw new Error(
        `出力ファイル "${abs}" が同一 pack 内で重複しています（manifest / codegen / reportDir の出力先が衝突しています）。パスを分けて指定してください。`,
      );
    }
    seen.set(key, abs);
  }
}

function bufferHasEmissivePixels(buf: PixelBuffer | null | undefined): boolean {
  if (!buf) return false;
  for (let i = 0; i < buf.rgba.length; i += 4) {
    if (buf.rgba[i + 3]! > 0 && (buf.rgba[i]! > 0 || buf.rgba[i + 1]! > 0 || buf.rgba[i + 2]! > 0)) {
      return true;
    }
  }
  return false;
}

export function runPack(options: PackRunOptions): PackSummary {
  const baseDir = resolve(options.baseDir ?? process.cwd());
  const files = expandGraphPaths(options.inputs);
  if (files.length === 0) throw new Error("パック対象の *.px.json が見つかりません。");

  const assets: PackAssetEntry[] = [];
  for (const filePath of files) {
    const baseName = stripExt(filePath);
    const text = readFileSync(filePath, "utf8");
    const probe = compileGraphText(text, { loadImage: makeImageLoader(filePath), loadStyle: makeStyleLoader(filePath), loadGraph: makeGraphLoader(filePath), basePath: resolve(filePath) });
    if (!probe.graph) {
      throw new Error(`${filePath} の検証に失敗しました:\n${formatIssues(probe.issues)}`);
    }
    if (options.allVariants && probe.graph.variants.size > 0) {
      for (const vName of probe.graph.variants.keys()) {
        assets.push(
          renderOneEntry(filePath, `${baseName}_${vName}`, baseDir, {
            variant: vName,
            allClips: options.allClips,
          }),
        );
      }
    } else {
      assets.push(renderOneEntry(filePath, baseName, baseDir, { allClips: options.allClips }));
    }
  }

  // Phase 30: `pack --format rpgmaker` は通常の汎用スライス計算を省略し、RPG ツクール MZ 標準 B シートとして直接組み立てる
  if (options.format === "rpgmaker") {
    const tileSize: RpgMakerTileSize = options.rpgTileSize ?? 48;
    const packWarnings: string[] = [];

    const autotileAssets = assets.filter((a) => a.autotile);
    if (autotileAssets.length > 0) {
      throw new Error(
        `pack --format rpgmaker は B シート（上層タイル/プロップ）専用のため、オートタイル素材（${autotileAssets.map((a) => a.name).join(", ")}）を含められません。オートタイルには \`pxgraph rpgmaker-tiles --sheet A2|A3|A4\` を使用してください。`,
      );
    }

    const totalInputFrames = assets.reduce((acc, a) => acc + a.frames.length, 0);
    const seenHashes = new Map<string, string>();
    const upperItems: Array<{ name: string; source: string; buffer: PixelBuffer; scale?: number }> = [];
    const assetToPlacementName = new Map<string, string>();

    for (const a of assets) {
      if (a.frames.length > 1) {
        packWarnings.push(
          `${a.name}: ${a.frames.length} フレームありますが、RPG ツクール B シートは静止タイルのためフレーム 0 のみ配置します（歩行キャラには render / build --format rpgmaker を使用してください）。`,
        );
      }
      const fb = a.frames[0]!;
      if (options.dedupe) {
        const h = createHash("sha256");
        h.update(`${fb.width}x${fb.height}:`);
        h.update(fb.rgba);
        const digest = h.digest("hex");
        const existing = seenHashes.get(digest);
        if (existing) {
          assetToPlacementName.set(a.name, existing);
          continue;
        }
        seenHashes.set(digest, a.name);
      }
      assetToPlacementName.set(a.name, a.name);
      upperItems.push({
        name: a.name,
        source: a.source,
        buffer: fb,
        ...(options.rpgScale !== undefined ? { scale: options.rpgScale } : {}),
      });
    }

    const sheetRes = assembleRpgMakerUpperSheet("B", upperItems, tileSize);
    const allWarnings = [...packWarnings, ...sheetRes.warnings];
    const sim = runRpgMakerSheetSimulations(sheetRes);
    const pngName = `${options.atlasName}_B.png`;
    const jsonName = `${options.atlasName}_B.rpgmaker.json`;
    const simDarkName = `${options.atlasName}_B.sim.contact.png`;
    const simLightName = `${options.atlasName}_B.sim.contact.light.png`;
    const metaDir = options.reportDir ? resolve(options.reportDir) : resolve(options.outDir);
    const writeContact = !options.noContact;
    const pngPath = join(options.outDir, pngName);
    const jsonPath = join(metaDir, jsonName);
    const simDarkPath = writeContact ? join(metaDir, simDarkName) : undefined;
    const simLightPath = writeContact ? join(metaDir, simLightName) : undefined;
    const manifestOutPath = options.manifest ? resolve(options.outDir, options.manifest) : undefined;
    const codegenOutPath = options.codegen
      ? options.codegenOut
        ? resolve(options.outDir, options.codegenOut)
        : join(options.outDir, defaultCodegenFileName(options.codegen, options.atlasName))
      : undefined;
    const plannedRpg = [
      resolve(pngPath),
      resolve(jsonPath),
      ...(simDarkPath ? [resolve(simDarkPath)] : []),
      ...(simLightPath ? [resolve(simLightPath)] : []),
      ...(manifestOutPath ? [resolve(manifestOutPath)] : []),
      ...(codegenOutPath ? [resolve(codegenOutPath)] : []),
    ];
    assertUniquePackOutputs(plannedRpg);
    if (options.onPlannedFiles) {
      options.onPlannedFiles([
        resolve(pngPath),
        resolve(jsonPath),
        ...(simDarkPath ? [resolve(simDarkPath)] : []),
        ...(simLightPath ? [resolve(simLightPath)] : []),
      ]);
    }
    mkdirSync(options.outDir, { recursive: true });
    mkdirSync(metaDir, { recursive: true });
    writeFileSync(pngPath, encodePng(sheetRes.buffer.width, sheetRes.buffer.height, sheetRes.buffer.rgba));
    if (simDarkPath && simLightPath) {
      const darkSheet = buildRpgMakerSimContactSheet(sheetRes, sim, `${options.atlasName}_B`, "dark");
      const lightSheet = buildRpgMakerSimContactSheet(sheetRes, sim, `${options.atlasName}_B`, "light");
      writeFileSync(simDarkPath, encodePng(darkSheet.width, darkSheet.height, darkSheet.rgba));
      writeFileSync(simLightPath, encodePng(lightSheet.width, lightSheet.height, lightSheet.rgba));
    }
    writeFileSync(
      jsonPath,
      JSON.stringify(
        {
          version: 1,
          generator: "pxgraph",
          engine: "RPG Maker MZ",
          kind: "tileset-b",
          sheet: "B",
          folder: "img/tilesets/",
          file: pngName,
          tileSize,
          sheetSize: [sheetRes.buffer.width, sheetRes.buffer.height],
          gridTiles: [16, 16],
          reservedEmptyOrigin: true,
          deduped: options.dedupe,
          seamIssues: sim.totalSeamIssues,
          warnings: allWarnings,
          placements: sheetRes.placements,
          ...(simDarkPath ? { simulationContactDark: simDarkName } : {}),
          ...(simLightPath ? { simulationContactLight: simLightName } : {}),
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );

    const dataRel = relative(resolve(options.outDir), resolve(jsonPath)).replace(/\\/g, "/");
    const placementByName = new Map(sheetRes.placements.map((p) => [p.name, p]));
    const manifestEntries: ExportManifestEntry[] = assets.map((a) => {
      const targetName = assetToPlacementName.get(a.name) ?? a.name;
      const p = placementByName.get(targetName);
      const pw = p ? p.pixelRect[2] : tileSize;
      const ph = p ? p.pixelRect[3] : tileSize;
      return {
        name: a.name,
        source: a.source,
        image: pngName,
        data: dataRel,
        size: [sheetRes.buffer.width, sheetRes.buffer.height],
        frameSize: [pw, ph],
        frames: 1,
        fps: a.fps,
        loop: false,
        tile: true,
        anchor: [Math.floor(pw / 2), ph],
      };
    });

    const rpgWrittenFiles: string[] = [
      resolve(pngPath),
      resolve(jsonPath),
      ...(simDarkPath ? [resolve(simDarkPath)] : []),
      ...(simLightPath ? [resolve(simLightPath)] : []),
    ];
    if (options.manifest) {
      const mPath = resolve(options.outDir, options.manifest);
      mkdirSync(dirname(mPath), { recursive: true });
      writeFileSync(mPath, buildManifestJson(manifestEntries, "rpgmaker", options.atlasName), "utf8");
      rpgWrittenFiles.push(mPath);
    }

    if (options.codegen) {
      const gd = findGodotProject(options.outDir);
      const code = generateCatalogCode(options.codegen, manifestEntries, {
        format: "rpgmaker",
        atlas: options.atlasName,
        resDir: gd?.resDir ?? null,
      });
      const outCode = options.codegenOut
        ? resolve(options.outDir, options.codegenOut)
        : join(options.outDir, defaultCodegenFileName(options.codegen, options.atlasName));
      mkdirSync(dirname(outCode), { recursive: true });
      writeFileSync(outCode, code, "utf8");
      rpgWrittenFiles.push(resolve(outCode));
    }

    return {
      atlasPng: pngPath,
      dataFile: jsonPath,
      writtenFiles: rpgWrittenFiles,
      width: sheetRes.buffer.width,
      height: sheetRes.buffer.height,
      assetCount: assets.length,
      totalFrames: totalInputFrames,
      uniqueFrames: upperItems.length,
      entries: manifestEntries,
    };
  }

  const anyNormal = assets.some((a) => a.normalFrames !== null);
  const anyEmissive = assets.some((a) => a.emissiveFrames !== null);
  const anySpecular = assets.some((a) => a.specularFrames !== null);
  const uniqueSlices: UniqueSlice[] = [];
  const hashToSliceId = new Map<string, number>();
  // assetIndex -> frameIndex -> sliceId
  const frameRefs: number[][] = [];
  let totalFrames = 0;

  for (let ai = 0; ai < assets.length; ai++) {
    const a = assets[ai]!;
    const refs: number[] = [];
    for (let fi = 0; fi < a.frames.length; fi++) {
      totalFrames++;
      const fb = a.frames[fi]!;
      const nb = a.normalFrames?.[fi] ?? (anyNormal ? generateNormalMap(fb, { strength: 0, tile: a.tile }) : null);
      const eb = a.emissiveFrames?.[fi] ?? (anyEmissive ? new PixelBuffer(fb.width, fb.height) : null);
      const sb = a.specularFrames?.[fi] ?? (anySpecular ? new PixelBuffer(fb.width, fb.height) : null);
      let sliceId: number | undefined;
      if (options.dedupe) {
        const h = createHash("sha256");
        h.update(`${fb.width}x${fb.height}:`);
        h.update(fb.rgba);
        if (nb) h.update(nb.rgba);
        if (eb) h.update(eb.rgba);
        if (sb) h.update(sb.rgba);
        const digest = h.digest("hex");
        sliceId = hashToSliceId.get(digest);
        if (sliceId === undefined) {
          sliceId = uniqueSlices.length;
          hashToSliceId.set(digest, sliceId);
          uniqueSlices.push({
            id: sliceId,
            width: fb.width,
            height: fb.height,
            rgba: fb.rgba,
            normalRgba: nb ? nb.rgba : null,
            emissiveRgba: eb ? eb.rgba : null,
            specularRgba: sb ? sb.rgba : null,
            sortKey: `${a.name}#${String(fi).padStart(4, "0")}`,
          });
        }
      } else {
        sliceId = uniqueSlices.length;
        uniqueSlices.push({
          id: sliceId,
          width: fb.width,
          height: fb.height,
          rgba: fb.rgba,
          normalRgba: nb ? nb.rgba : null,
          emissiveRgba: eb ? eb.rgba : null,
          specularRgba: sb ? sb.rgba : null,
          sortKey: `${a.name}#${String(fi).padStart(4, "0")}`,
        });
      }
      refs.push(sliceId);
    }
    frameRefs.push(refs);
  }

  const packed = packSlicesDeterministic(uniqueSlices, options.padding, options.maxSize, options.powerOfTwo);
  const atlasBuf = new PixelBuffer(packed.width, packed.height);
  const normalBuf = anyNormal ? new PixelBuffer(packed.width, packed.height) : null;
  const emissiveBuf = anyEmissive ? new PixelBuffer(packed.width, packed.height) : null;
  const specularBuf = anySpecular ? new PixelBuffer(packed.width, packed.height) : null;

  for (const s of uniqueSlices) {
    const r = packed.placed.get(s.id)!;
    for (let y = 0; y < s.height; y++) {
      const srcRow = y * s.width * 4;
      const dstRow = ((r.y + y) * packed.width + r.x) * 4;
      atlasBuf.rgba.set(s.rgba.subarray(srcRow, srcRow + s.width * 4), dstRow);
      if (normalBuf && s.normalRgba) {
        normalBuf.rgba.set(s.normalRgba.subarray(srcRow, srcRow + s.width * 4), dstRow);
      }
      if (emissiveBuf && s.emissiveRgba) {
        emissiveBuf.rgba.set(s.emissiveRgba.subarray(srcRow, srcRow + s.width * 4), dstRow);
      }
      if (specularBuf && s.specularRgba) {
        specularBuf.rgba.set(s.specularRgba.subarray(srcRow, srcRow + s.width * 4), dstRow);
      }
    }
  }

  const atlasPngName = `${options.atlasName}.png`;
  const atlasPngPath = join(options.outDir, atlasPngName);
  const normalPngName: string | undefined = normalBuf ? `${options.atlasName}.normal.png` : undefined;
  const normalPngPath: string | undefined = normalPngName ? join(options.outDir, normalPngName) : undefined;
  const emissivePngName: string | undefined = emissiveBuf ? `${options.atlasName}.emissive.png` : undefined;
  const emissivePngPath: string | undefined = emissivePngName ? join(options.outDir, emissivePngName) : undefined;
  const specularPngName: string | undefined = specularBuf ? `${options.atlasName}.specular.png` : undefined;
  const specularPngPath: string | undefined = specularPngName ? join(options.outDir, specularPngName) : undefined;
  const dataFileName =
    options.format === "godot"
      ? `${options.atlasName}.tres`
      : options.format === "aseprite"
        ? `${options.atlasName}.aseprite.json`
        : options.format === "unity"
          ? `${options.atlasName}.unity.json`
          : `${options.atlasName}.atlas.json`;

  const plannedAll = [resolve(atlasPngPath), resolve(join(options.outDir, dataFileName))];
  if (normalPngPath) plannedAll.push(resolve(normalPngPath));
  if (emissivePngPath) plannedAll.push(resolve(emissivePngPath));
  if (specularPngPath) plannedAll.push(resolve(specularPngPath));
  if (options.format === "unity") {
    plannedAll.push(resolve(join(options.outDir, `${atlasPngName}.meta`)));
    if (normalPngName) plannedAll.push(resolve(join(options.outDir, `${normalPngName}.meta`)));
    if (emissivePngName) plannedAll.push(resolve(join(options.outDir, `${emissivePngName}.meta`)));
    if (specularPngName) plannedAll.push(resolve(join(options.outDir, `${specularPngName}.meta`)));
  }
  const plannedWithExtras = [...plannedAll];
  if (options.manifest) plannedWithExtras.push(resolve(options.outDir, options.manifest));
  if (options.codegen) {
    plannedWithExtras.push(
      resolve(
        options.codegenOut
          ? resolve(options.outDir, options.codegenOut)
          : join(options.outDir, defaultCodegenFileName(options.codegen, options.atlasName)),
      ),
    );
  }
  assertUniquePackOutputs(plannedWithExtras);
  if (options.onPlannedFiles) {
    options.onPlannedFiles(plannedAll);
  }

  mkdirSync(options.outDir, { recursive: true });
  const writtenFiles: string[] = [];
  const pngBytes = encodePng(atlasBuf.width, atlasBuf.height, atlasBuf.rgba);
  writeFileSync(atlasPngPath, pngBytes);
  writtenFiles.push(resolve(atlasPngPath));

  let normalBytes: Uint8Array | undefined;
  if (normalBuf && normalPngPath) {
    normalBytes = encodePng(normalBuf.width, normalBuf.height, normalBuf.rgba);
    writeFileSync(normalPngPath, normalBytes);
    writtenFiles.push(resolve(normalPngPath));
  }
  let emissiveBytes: Uint8Array | undefined;
  if (emissiveBuf && emissivePngPath) {
    emissiveBytes = encodePng(emissiveBuf.width, emissiveBuf.height, emissiveBuf.rgba);
    writeFileSync(emissivePngPath, emissiveBytes);
    writtenFiles.push(resolve(emissivePngPath));
  }
  let specularBytes: Uint8Array | undefined;
  if (specularBuf && specularPngPath) {
    specularBytes = encodePng(specularBuf.width, specularBuf.height, specularBuf.rgba);
    writeFileSync(specularPngPath, specularBytes);
    writtenFiles.push(resolve(specularPngPath));
  }
  const auxMaps: ExportAuxMaps | undefined =
    emissivePngName || specularPngName
      ? { ...(emissivePngName ? { emissive: emissivePngName } : {}), ...(specularPngName ? { specular: specularPngName } : {}) }
      : undefined;

  // 全フレーム・全アセットの平坦化リストを構築
  const allRects: [number, number, number, number][] = [];
  const allFrameNames: string[] = [];
  const allClips: ExportClipSpec[] = [];
  const manifestEntries: ExportManifestEntry[] = [];

  assets.forEach((a, ai) => {
    const refs = frameRefs[ai]!;
    const assetStart = allRects.length;
    const digits = refs.length >= 100 ? 3 : 2;
    const assetRects: [number, number, number, number][] = [];

    refs.forEach((sliceId, fi) => {
      const p = packed.placed.get(sliceId)!;
      const rect: [number, number, number, number] = [p.x, p.y, p.w, p.h];
      allRects.push(rect);
      assetRects.push(rect);
      allFrameNames.push(`${a.name}_${String(fi).padStart(digits, "0")}`);
    });

    if (a.clips && a.clips.length > 0) {
      for (const c of a.clips) {
        allClips.push({
          name: `${a.name}:${c.name}`,
          from: assetStart + c.from,
          to: assetStart + c.to,
          fps: c.fps,
          loop: c.loop,
          ...(c.frameDurations ? { frameDurations: c.frameDurations } : {}),
        });
      }
    } else {
      allClips.push({
        name: a.name,
        from: assetStart,
        to: assetStart + refs.length - 1,
        fps: a.fps,
        loop: a.loop,
        ...(a.frameDurations ? { frameDurations: a.frameDurations } : {}),
      });
    }

    manifestEntries.push({
      name: a.name,
      source: a.source,
      image: atlasPngName,
      ...(normalPngName ? { normalImage: normalPngName } : {}),
      ...(emissivePngName ? { emissiveImage: emissivePngName } : {}),
      ...(specularPngName ? { specularImage: specularPngName } : {}),
      data: dataFileName,
      size: [packed.width, packed.height],
      frameSize: [a.frameWidth, a.frameHeight],
      frames: refs.length,
      fps: a.fps,
      ...(a.frameDurations && a.frameDurations.length === refs.length ? { frameDurations: a.frameDurations } : {}),
      loop: a.loop,
      tile: a.tile,
      anchor: [a.anchorPx[0], a.anchorPx[1]],
      ...(a.clips && a.clips.length > 0
        ? {
            clips: a.clips.map((c) => ({
              name: c.name,
              from: c.from,
              to: c.to,
              fps: c.fps,
              loop: c.loop,
              ...(c.frameDurations ? { frameDurations: c.frameDurations } : {}),
            })),
          }
        : {}),
      ...(a.autotile
        ? {
            autotile: {
              layout: a.autotile.layout,
              tileSize: a.autotile.tileSize,
              columns: a.autotile.columns,
              rows: a.autotile.rows,
            },
          }
        : {}),
      ...(a.nineSlice ? { nineSlice: a.nineSlice } : {}),
    });
  });

  const anyCombinedDurations = assets.some((a) => a.frameDurations !== undefined || a.clips?.some((c) => c.frameDurations !== undefined));
  const combinedDurations = anyCombinedDurations
    ? assets.flatMap((a) => {
        const fallbackMs = Math.max(10, Math.round(1000 / Math.max(1, a.fps)));
        return Array.from({ length: a.frames.length }, (_, idx) => a.frameDurations?.[idx] ?? fallbackMs);
      })
    : undefined;

  const combinedSheet: ExportAssetSheet = {
    name: options.atlasName,
    source: `${assets.length} graphs`,
    png: pngBytes,
    ...(normalBytes ? { normalPng: normalBytes } : {}),
    ...(emissiveBytes ? { emissivePng: emissiveBytes } : {}),
    ...(specularBytes ? { specularPng: specularBytes } : {}),
    width: packed.width,
    height: packed.height,
    frameWidth: assets[0]!.frameWidth,
    frameHeight: assets[0]!.frameHeight,
    scale: 1,
    fps: assets[0]!.fps,
    ...(combinedDurations && combinedDurations.length === allRects.length ? { frameDurations: combinedDurations } : {}),
    loop: true,
    tile: false,
    anchorPx: [Math.floor(assets[0]!.frameWidth / 2), Math.floor(assets[0]!.frameHeight / 2)],
    rects: allRects,
    frameNames: allFrameNames,
    deduped: options.dedupe,
    clips: allClips,
  };

  const dataPath = join(options.outDir, dataFileName);
  if (options.format === "texturepacker") {
    writeFileSync(dataPath, buildTexturePackerJson(combinedSheet, atlasPngName, normalPngName, auxMaps), "utf8");
  } else if (options.format === "aseprite") {
    writeFileSync(dataPath, buildAsepriteJson(combinedSheet, atlasPngName, normalPngName, auxMaps), "utf8");
  } else if (options.format === "godot") {
    const gd = findGodotProject(options.outDir);
    const resBase = gd?.resDir ?? "res://";
    const imgRes = `${resBase.endsWith("/") ? resBase : `${resBase}/`}${atlasPngName}`;
    const normRes = normalPngName ? `${resBase.endsWith("/") ? resBase : `${resBase}/`}${normalPngName}` : undefined;
    writeFileSync(dataPath, buildGodotSpriteFramesTres(combinedSheet, imgRes, normRes), "utf8");
  } else if (options.format === "unity") {
    const secondary: UnitySecondaryTex[] = [];
    if (normalPngName) {
      secondary.push({ shaderProp: "_NormalMap", fileName: normalPngName, guid: unityGuid(normalPngName) });
      const nmMeta = join(options.outDir, `${normalPngName}.meta`);
      writeFileSync(nmMeta, buildUnityAuxiliaryMeta(normalPngName, "normal"), "utf8");
      writtenFiles.push(resolve(nmMeta));
    }
    if (emissivePngName) {
      secondary.push({ shaderProp: "_EmissionMap", fileName: emissivePngName, guid: unityGuid(emissivePngName) });
      const emMeta = join(options.outDir, `${emissivePngName}.meta`);
      writeFileSync(emMeta, buildUnityAuxiliaryMeta(emissivePngName, "emissive"), "utf8");
      writtenFiles.push(resolve(emMeta));
    }
    if (specularPngName) {
      secondary.push({ shaderProp: "_MaskTex", fileName: specularPngName, guid: unityGuid(specularPngName) });
      const spMeta = join(options.outDir, `${specularPngName}.meta`);
      writeFileSync(spMeta, buildUnityAuxiliaryMeta(specularPngName, "specular"), "utf8");
      writtenFiles.push(resolve(spMeta));
    }
    const mainMeta = join(options.outDir, `${atlasPngName}.meta`);
    writeFileSync(mainMeta, buildUnityTextureMeta(combinedSheet, atlasPngName, secondary), "utf8");
    writtenFiles.push(resolve(mainMeta));
    writeFileSync(dataPath, buildUnityJson(combinedSheet, atlasPngName, secondary), "utf8");
  } else {
    // sheet メガアトラス JSON
    const sheetDoc = {
      name: options.atlasName,
      image: atlasPngName,
      ...(normalPngName ? { normalImage: normalPngName } : {}),
      ...(emissivePngName ? { emissiveImage: emissivePngName } : {}),
      ...(specularPngName ? { specularImage: specularPngName } : {}),
      size: [packed.width, packed.height],
      deduped: options.dedupe,
      totalFrames,
      uniqueFrames: uniqueSlices.length,
      ...(combinedDurations && combinedDurations.length === allRects.length ? { frameDurations: combinedDurations } : {}),
      frames: Object.fromEntries(allFrameNames.map((fn, idx) => [fn, allRects[idx]])),
      assets: manifestEntries,
    };
    writeFileSync(dataPath, JSON.stringify(sheetDoc, null, 2) + "\n", "utf8");
  }
  writtenFiles.push(resolve(dataPath));

  if (options.manifest) {
    const mPath = resolve(options.outDir, options.manifest);
    mkdirSync(dirname(mPath), { recursive: true });
    writeFileSync(mPath, buildManifestJson(manifestEntries, options.format, options.atlasName), "utf8");
    writtenFiles.push(mPath);
  }

  if (options.codegen) {
    const gd = findGodotProject(options.outDir);
    const code = generateCatalogCode(options.codegen, manifestEntries, {
      format: options.format,
      atlas: options.atlasName,
      resDir: gd?.resDir ?? null,
    });
    const outCode = options.codegenOut
      ? resolve(options.outDir, options.codegenOut)
      : join(options.outDir, defaultCodegenFileName(options.codegen, options.atlasName));
    mkdirSync(dirname(outCode), { recursive: true });
    writeFileSync(outCode, code, "utf8");
    writtenFiles.push(resolve(outCode));
  }

  const hasEmissivePixels = emissiveBuf ? bufferHasEmissivePixels(emissiveBuf) : undefined;
  return {
    atlasPng: atlasPngPath,
    ...(normalPngPath ? { normalPng: normalPngPath } : {}),
    ...(emissivePngPath ? { emissivePng: emissivePngPath } : {}),
    ...(specularPngPath ? { specularPng: specularPngPath } : {}),
    ...(hasEmissivePixels !== undefined ? { hasEmissivePixels } : {}),
    dataFile: dataPath,
    writtenFiles,
    width: packed.width,
    height: packed.height,
    assetCount: assets.length,
    totalFrames,
    uniqueFrames: uniqueSlices.length,
    entries: manifestEntries,
  };
}

export function cmdPack(args: string[]): number {
  const inputs: string[] = [];
  let outDir: string | undefined;
  let atlasName = "atlas";
  let format: ExportFormat = "texturepacker";
  let dedupe = false;
  let padding = 1;
  let powerOfTwo = false;
  let maxSize = 2048;
  let allClips = false;
  let allVariants = false;
  let manifest: string | undefined;
  let codegen: CodegenTarget | null = null;
  let codegenOut: string | undefined;
  let rpgTileSize: RpgMakerTileSize | undefined;
  let rpgScale: number | undefined;
  let reportDir: string | undefined;
  let noContact = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") outDir = args[++i];
    else if (a === "--name") atlasName = args[++i] ?? "atlas";
    else if (a === "--tile-size") {
      const n = Number(args[++i]);
      if (!isRpgMakerTileSize(n)) {
        process.stderr.write(`ERROR [E_CLI] --tile-size: ${RPGMAKER_TILE_SIZES.join(" / ")} のいずれかを指定してください。\n  修正方法: --tile-size 48\n`);
        return 1;
      }
      rpgTileSize = n;
    } else if (a === "--scale") {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write("ERROR [E_CLI] --scale: 1〜16 の整数を指定してください。\n  修正方法: --scale 3\n");
        return 1;
      }
      rpgScale = n;
    } else if (a === "--format") {
      const f = args[++i];
      if (!f || !(EXPORT_FORMATS as readonly string[]).includes(f)) {
        const cand = f ? suggest(f, EXPORT_FORMATS) : null;
        process.stderr.write(
          `ERROR [E_CLI] --format: 未知の形式 "${f ?? ""}" です。\n  修正方法: ${cand ? `--format ${cand}` : `使える形式: ${EXPORT_FORMATS.join(", ")}`}\n`,
        );
        return 1;
      }
      format = f as ExportFormat;
    } else if (a === "--dedupe") dedupe = true;
    else if (a === "--padding") padding = Math.max(0, Math.min(32, Number(args[++i] ?? 1)));
    else if (a === "--pot") powerOfTwo = true;
    else if (a === "--max-size") maxSize = Math.max(64, Math.min(4096, Number(args[++i] ?? 2048)));
    else if (a === "--all-clips") allClips = true;
    else if (a === "--all-variants") allVariants = true;
    else if (a === "--manifest") manifest = args[++i];
    else if (a === "--codegen") {
      const cg = args[++i];
      if (!cg || !(CODEGEN_TARGETS as readonly string[]).includes(cg)) {
        process.stderr.write('ERROR [E_CLI] --codegen: ts / gd / cs のいずれかを指定してください。\n  修正方法: --codegen ts\n');
        return 1;
      }
      codegen = cg as CodegenTarget;
    } else if (a === "--codegen-out") codegenOut = args[++i];
    else if (a === "--report-dir") {
      const r = args[++i];
      if (!r || r.startsWith("-")) {
        process.stderr.write(
          "ERROR [E_CLI] --report-dir: 確認シート・メタ JSON の分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir assets/pxgraph/reports\n",
        );
        return 1;
      }
      reportDir = r;
    } else if (a === "--no-contact") noContact = true;
    else if (!a.startsWith("-")) inputs.push(a);
    else {
      process.stderr.write(`ERROR [E_CLI] pack: 不明なオプション "${a}" です。\n`);
      return 1;
    }
  }

  if (inputs.length === 0 || !outDir) {
    process.stderr.write(
      "ERROR [E_CLI] pack: 入力ファイル/フォルダと --out <dir> を指定してください。\n  修正方法: pxgraph pack samples/ --out out/atlas --format texturepacker --dedupe\n",
    );
    return 1;
  }

  try {
    const t0 = Date.now();
    const res = runPack({
      inputs,
      outDir: resolve(outDir),
      atlasName,
      format,
      dedupe,
      padding,
      powerOfTwo,
      maxSize,
      allClips,
      allVariants,
      manifest,
      codegen,
      codegenOut,
      ...(rpgTileSize ? { rpgTileSize } : {}),
      ...(rpgScale !== undefined ? { rpgScale } : {}),
      ...(reportDir ? { reportDir: resolve(reportDir) } : {}),
      ...(noContact ? { noContact: true } : {}),
    });
    const savedNote = dedupe ? ` (重複排除: ${res.totalFrames} -> ${res.uniqueFrames} フレーム)` : "";
    process.stdout.write(
      `メガアトラス生成: ${res.atlasPng} (${res.width}x${res.height}, ${res.assetCount} 素材${savedNote})\n`,
    );
    if (res.normalPng) process.stdout.write(`法線アトラス: ${res.normalPng}\n`);
    if (res.emissivePng) process.stdout.write(`自発光アトラス: ${res.emissivePng}\n`);
    if (res.specularPng) process.stdout.write(`光沢アトラス: ${res.specularPng}\n`);
    process.stdout.write(`メタデータ: ${res.dataFile}\n所要時間: ${Date.now() - t0}ms\n`);
    return 0;
  } catch (err) {
    process.stderr.write(`ERROR [E_PACK] pack: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 入力グラフとオプションを確認する。\n`);
    return 1;
  }
}
