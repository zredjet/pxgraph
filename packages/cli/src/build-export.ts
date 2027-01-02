// `pxgraph build` の汎用 export ターゲット実行と HD-2D 統合マニフェスト出力。

import {
  compileGraphText,
  packSheet,
  parseJson,
  renderGraph,
  type ImageLoader,
  type JsonObject,
  type JsonValue,
  type PixelBuffer,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  loadBuildCache,
  normalizePathKey,
  writeFileAtomic,
  type BuildCacheHd2dAsset,
} from "./build-cache";
import type { BuildTarget, Hd2dManifestConfig } from "./build-types";
import { defaultCodegenFileName, generateCatalogCode } from "./codegen";
import {
  buildManifestJson,
  detectPixelMetadata,
  findGodotProject,
  writeEngineExport,
  type ExportAssetSheet,
  type ExportClipSpec,
  type ExportManifestEntry,
} from "./export";
import { renderRpgMaker4DirFrames } from "./features/rpgmaker/tiles";
import { formatIssues } from "./format";
import { expandGraphPaths, makeGraphLoader, makeStyleLoader } from "./loaders";
import { decodePng, encodePng } from "./png";

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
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

export function runExportTarget(
  target: BuildTarget,
  baseDir: string,
  strict: boolean,
  onPlannedFiles?: (absPaths: readonly string[]) => void,
  reportOpts?: { readonly reportDir?: string; readonly noContact?: boolean },
): { count: number; warnings: number; writtenFiles: string[]; hd2dAssets: BuildCacheHd2dAsset[] } {
  const files = expandGraphPaths(target.inputs);
  const entries: ExportManifestEntry[] = [];
  const emittedFiles = new Set<string>();
  const writtenFiles: string[] = [];
  const hd2dAssets: BuildCacheHd2dAsset[] = [];
  let warnings = 0;

  for (const filePath of files) {
    const text = readFileSync(filePath, "utf8");
    const rawJson = parseJson(text).value;
    const loader = makeImageLoader(filePath);
    const styleLoader = makeStyleLoader(filePath);
    const graphLoader = makeGraphLoader(filePath);
    const absPath = resolve(filePath);
    const baseName = stripExt(filePath);
    const relSource = relative(baseDir, filePath).replace(/\\/g, "/");

    const probe = compileGraphText(text, { loadImage: loader, loadStyle: styleLoader, loadGraph: graphLoader, basePath: absPath });
    if (!probe.graph) throw new Error(`${filePath} の検証失敗:\n${formatIssues(probe.issues)}`);

    const variantList: Array<string | undefined> =
      target.allVariants && probe.graph.variants.size > 0 ? [...probe.graph.variants.keys()] : [undefined];

    for (const vName of variantList) {
      const assetName = vName ? `${baseName}_${vName}` : baseName;
      const vCompile = vName
        ? compileGraphText(text, { loadImage: loader, loadStyle: styleLoader, loadGraph: graphLoader, basePath: absPath, variant: vName })
        : probe;
      if (!vCompile.graph) throw new Error(`${filePath} (${vName ?? "default"}) の検証失敗:\n${formatIssues(vCompile.issues)}`);
      const vGraph = vCompile.graph;
      const meta = detectPixelMetadata(vGraph, rawJson);

      const dir4Result =
        target.format === "rpgmaker" && !target.rpgWindow && !meta.autotile && !meta.nineSlice && !vGraph.canvas.tile
          ? renderRpgMaker4DirFrames(text, absPath, vGraph, {
              ...(vName ? { variant: vName } : {}),
              ...(target.rpgClip ? { clip: target.rpgClip } : {}),
            })
          : null;
      if (dir4Result) {
        warnings += dir4Result.warnings.length;
      }

      if (target.allClips && vGraph.clips.size > 0) {
        const allFrames: PixelBuffer[] = [];
        const allNormals: PixelBuffer[] = [];
        const allEmissives: PixelBuffer[] = [];
        const allSpeculars: PixelBuffer[] = [];
        const clips: ExportClipSpec[] = [];
        let hasNormal = false;
        let hasEmissive = false;
        let hasSpecular = false;
        let scale = 1;
        let padPx = 0;

        for (const [cName, cDef] of vGraph.clips) {
          const c = compileGraphText(text, {
            loadImage: loader,
            loadStyle: styleLoader,
            loadGraph: graphLoader,
            basePath: absPath,
            clip: cName,
            ...(vName ? { variant: vName } : {}),
          });
          if (!c.graph) throw new Error(`${filePath} (${cName}) の検証失敗`);
          const r = renderGraph(c.graph);
          warnings += c.issues.filter((i) => i.severity === "warning").length + r.diagnostics.warnings.length;
          scale = r.sheet.scale;
          padPx = r.sheet.paddingPx;
          const from = allFrames.length;
          allFrames.push(...r.frames);
          if (r.normalFrames) {
            hasNormal = true;
            allNormals.push(...r.normalFrames);
          }
          if (r.emissiveFrames) {
            hasEmissive = true;
            allEmissives.push(...r.emissiveFrames);
          }
          if (r.specularFrames) {
            hasSpecular = true;
            allSpeculars.push(...r.specularFrames);
          }
          clips.push({
            name: cName,
            from,
            to: allFrames.length - 1,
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

        const packed = packSheet(allFrames, 0, padPx, scale);
        const png = encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba);
        const normalPng =
          hasNormal && allNormals.length === allFrames.length
            ? (() => {
                const pn = packSheet(allNormals, 0, padPx, scale);
                return encodePng(pn.buffer.width, pn.buffer.height, pn.buffer.rgba);
              })()
            : undefined;
        const emissivePng =
          hasEmissive && allEmissives.length === allFrames.length
            ? (() => {
                const pe = packSheet(allEmissives, 0, padPx, scale);
                return encodePng(pe.buffer.width, pe.buffer.height, pe.buffer.rgba);
              })()
            : undefined;
        const specularPng =
          hasSpecular && allSpeculars.length === allFrames.length
            ? (() => {
                const ps = packSheet(allSpeculars, 0, padPx, scale);
                return encodePng(ps.buffer.width, ps.buffer.height, ps.buffer.rgba);
              })()
            : undefined;

        const sheet: ExportAssetSheet = {
          name: assetName,
          source: relSource,
          png,
          ...(normalPng ? { normalPng } : {}),
          ...(emissivePng ? { emissivePng } : {}),
          ...(specularPng ? { specularPng } : {}),
          width: packed.buffer.width,
          height: packed.buffer.height,
          frameWidth: vGraph.canvas.width * scale,
          frameHeight: vGraph.canvas.height * scale,
          scale,
          fps: vGraph.canvas.fps,
          ...(flatDurations && flatDurations.length === packed.rects.length ? { frameDurations: flatDurations } : {}),
          loop: vGraph.canvas.loop,
          tile: vGraph.canvas.tile,
          anchorPx: [vGraph.canvas.anchor[0] * scale, vGraph.canvas.anchor[1] * scale],
          rects: packed.rects,
          clips,
          rawFrames: allFrames,
          ...meta,
          ...(dir4Result && dir4Result.events.length > 0 ? { events: dir4Result.events } : {}),
          ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
          ...(target.tileSize ? { rpgTileSize: target.tileSize } : {}),
          ...(target.scale !== undefined ? { rpgScale: target.scale } : {}),
          ...(target.rpgObject ? { rpgObject: true } : {}),
          ...(target.rpgObjectAnimation ? { rpgObjectAnimation: target.rpgObjectAnimation } : {}),
          ...(target.rpgWindow ? { rpgWindow: true } : {}),
          ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
          ...(vGraph.lintIgnore ? { lintIgnore: vGraph.lintIgnore } : {}),
        };
        const res = writeEngineExport(sheet, target.out, target.format, onPlannedFiles, reportOpts);
        for (const p of res.writtenPaths) {
          const k = normalizePathKey(p);
          if (emittedFiles.has(k)) {
            throw new Error(`ターゲット "${target.name}" で出力ファイル "${p}" が別素材と衝突しました（入力名やプレフィックスを確認してください）。`);
          }
          emittedFiles.add(k);
          writtenFiles.push(p);
        }
        if (res.entry.normalImage || res.entry.emissiveImage || res.entry.specularImage) {
          hd2dAssets.push({
            albedo: resolve(target.out, res.entry.image),
            ...(res.entry.normalImage ? { normal: resolve(target.out, res.entry.normalImage) } : {}),
            ...(res.entry.emissiveImage ? { emissive: resolve(target.out, res.entry.emissiveImage) } : {}),
            ...(res.entry.specularImage ? { specular: resolve(target.out, res.entry.specularImage) } : {}),
            ...(res.hasEmissivePixels !== undefined ? { hasEmissivePixels: res.hasEmissivePixels } : {}),
            width: res.entry.size[0],
            height: res.entry.size[1],
            kind: target.kind,
            target: target.name,
          });
        }
        if (res.warnings) warnings += res.warnings.length;
        entries.push(res.entry);
      } else {
        const clipCompile =
          !dir4Result && target.rpgClip && vGraph.clips.has(target.rpgClip)
            ? compileGraphText(text, {
                loadImage: loader,
                loadStyle: styleLoader,
                loadGraph: graphLoader,
                basePath: absPath,
                ...(vName ? { variant: vName } : {}),
                clip: target.rpgClip,
              })
            : vCompile;
        if (!clipCompile.graph) {
          throw new Error(`${filePath} (${target.rpgClip ?? vName ?? "default"}) の検証失敗:\n${formatIssues(clipCompile.issues)}`);
        }
        const activeGraph = clipCompile.graph;
        const r = renderGraph(activeGraph);
        warnings += clipCompile.issues.filter((i) => i.severity === "warning").length + r.diagnostics.warnings.length;
        const png = encodePng(r.sheet.buffer.width, r.sheet.buffer.height, r.sheet.buffer.rgba);
        const normalPng =
          r.sheet.normal && r.sheet.normalBuffer
            ? encodePng(r.sheet.normalBuffer.width, r.sheet.normalBuffer.height, r.sheet.normalBuffer.rgba)
            : undefined;
        const emissivePng =
          r.sheet.emissive && r.sheet.emissiveBuffer
            ? encodePng(r.sheet.emissiveBuffer.width, r.sheet.emissiveBuffer.height, r.sheet.emissiveBuffer.rgba)
            : undefined;
        const specularPng =
          r.sheet.specular && r.sheet.specularBuffer
            ? encodePng(r.sheet.specularBuffer.width, r.sheet.specularBuffer.height, r.sheet.specularBuffer.rgba)
            : undefined;
        const effectiveEvents = dir4Result ? dir4Result.events : r.events;
        const sheet: ExportAssetSheet = {
          name: assetName,
          source: relSource,
          png,
          ...(normalPng ? { normalPng } : {}),
          ...(emissivePng ? { emissivePng } : {}),
          ...(specularPng ? { specularPng } : {}),
          width: r.sheet.buffer.width,
          height: r.sheet.buffer.height,
          frameWidth: activeGraph.canvas.width * r.sheet.scale,
          frameHeight: activeGraph.canvas.height * r.sheet.scale,
          scale: r.sheet.scale,
          fps: activeGraph.canvas.fps,
          ...(activeGraph.canvas.frameDurations ? { frameDurations: activeGraph.canvas.frameDurations } : {}),
          loop: activeGraph.canvas.loop,
          tile: activeGraph.canvas.tile,
          anchorPx: [activeGraph.canvas.anchor[0] * r.sheet.scale, activeGraph.canvas.anchor[1] * r.sheet.scale],
          rects: r.sheet.rects,
          rawFrames: r.frames,
          ...meta,
          ...(effectiveEvents && effectiveEvents.length > 0 ? { events: effectiveEvents } : {}),
          ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
          ...(target.rpgClip && !dir4Result ? { rpgClipUsed: target.rpgClip } : {}),
          ...(target.tileSize ? { rpgTileSize: target.tileSize } : {}),
          ...(target.scale !== undefined ? { rpgScale: target.scale } : {}),
          ...(target.rpgObject ? { rpgObject: true } : {}),
          ...(target.rpgObjectAnimation ? { rpgObjectAnimation: target.rpgObjectAnimation } : {}),
          ...(target.rpgWindow ? { rpgWindow: true } : {}),
          ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
          ...(activeGraph.lintIgnore ? { lintIgnore: activeGraph.lintIgnore } : {}),
        };
        const res = writeEngineExport(sheet, target.out, target.format, onPlannedFiles, reportOpts);
        for (const p of res.writtenPaths) {
          const k = normalizePathKey(p);
          if (emittedFiles.has(k)) {
            throw new Error(`ターゲット "${target.name}" で出力ファイル "${p}" が別素材と衝突しました（入力名やプレフィックスを確認してください）。`);
          }
          emittedFiles.add(k);
          writtenFiles.push(p);
        }
        if (res.entry.normalImage || res.entry.emissiveImage || res.entry.specularImage) {
          hd2dAssets.push({
            albedo: resolve(target.out, res.entry.image),
            ...(res.entry.normalImage ? { normal: resolve(target.out, res.entry.normalImage) } : {}),
            ...(res.entry.emissiveImage ? { emissive: resolve(target.out, res.entry.emissiveImage) } : {}),
            ...(res.entry.specularImage ? { specular: resolve(target.out, res.entry.specularImage) } : {}),
            ...(res.hasEmissivePixels !== undefined ? { hasEmissivePixels: res.hasEmissivePixels } : {}),
            width: res.entry.size[0],
            height: res.entry.size[1],
            kind: target.kind,
            target: target.name,
          });
        }
        if (res.warnings) warnings += res.warnings.length;
        entries.push(res.entry);

        const extraMetaDir = reportOpts?.reportDir ? resolve(reportOpts.reportDir) : resolve(target.out);

        if (target.splitSlots && r.slots && r.slots.length > 0) {
          const slotsDir = join(target.out, "slots");
          const slotsJsonPath = join(extraMetaDir, `${assetName}.slots.json`);
          if (onPlannedFiles) {
            const plannedSlots: string[] = [slotsJsonPath];
            for (const sl of r.slots) {
              plannedSlots.push(join(slotsDir, `${assetName}_${sl.name}.sheet.png`));
              if (sl.normalFrames) plannedSlots.push(join(slotsDir, `${assetName}_${sl.name}.normal.png`));
              if (sl.emissiveFrames) plannedSlots.push(join(slotsDir, `${assetName}_${sl.name}.emissive.png`));
              if (sl.specularFrames) plannedSlots.push(join(slotsDir, `${assetName}_${sl.name}.specular.png`));
            }
            onPlannedFiles(plannedSlots);
          }
          mkdirSync(slotsDir, { recursive: true });
          mkdirSync(extraMetaDir, { recursive: true });
          const slotList: Array<{
            name: string;
            z: number;
            sheet: string;
            normal?: string;
            emissive?: string;
            specular?: string;
          }> = [];
          for (const sl of r.slots) {
            const packedS = packSheet(sl.frames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
            const sPath = join(slotsDir, `${assetName}_${sl.name}.sheet.png`);
            writeFileSync(sPath, encodePng(packedS.buffer.width, packedS.buffer.height, packedS.buffer.rgba));
            writtenFiles.push(resolve(sPath));
            const item: (typeof slotList)[number] = {
              name: sl.name,
              z: sl.z,
              sheet: relative(extraMetaDir, sPath).replace(/\\/g, "/"),
            };
            if (sl.normalFrames) {
              const pn = packSheet(sl.normalFrames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
              const nPath = join(slotsDir, `${assetName}_${sl.name}.normal.png`);
              writeFileSync(nPath, encodePng(pn.buffer.width, pn.buffer.height, pn.buffer.rgba));
              writtenFiles.push(resolve(nPath));
              item.normal = relative(extraMetaDir, nPath).replace(/\\/g, "/");
            }
            if (sl.emissiveFrames) {
              const pe = packSheet(sl.emissiveFrames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
              const ePath = join(slotsDir, `${assetName}_${sl.name}.emissive.png`);
              writeFileSync(ePath, encodePng(pe.buffer.width, pe.buffer.height, pe.buffer.rgba));
              writtenFiles.push(resolve(ePath));
              item.emissive = relative(extraMetaDir, ePath).replace(/\\/g, "/");
            }
            if (sl.specularFrames) {
              const ps = packSheet(sl.specularFrames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
              const spPath = join(slotsDir, `${assetName}_${sl.name}.specular.png`);
              writeFileSync(spPath, encodePng(ps.buffer.width, ps.buffer.height, ps.buffer.rgba));
              writtenFiles.push(resolve(spPath));
              item.specular = relative(extraMetaDir, spPath).replace(/\\/g, "/");
            }
            slotList.push(item);
          }
          writeFileSync(
            slotsJsonPath,
            JSON.stringify(
              {
                name: assetName,
                size: [vGraph.canvas.width, vGraph.canvas.height],
                frames: vGraph.canvas.frames,
                fps: vGraph.canvas.fps,
                anchor: vGraph.canvas.anchor,
                slots: slotList,
              },
              null,
              2,
            ) + "\n",
            "utf8",
          );
          writtenFiles.push(resolve(slotsJsonPath));
        }

        if (target.exportParallax && r.parallaxLayers && r.parallaxLayers.length > 0) {
          const layersDir = join(target.out, "layers");
          const parallaxJsonPath = join(extraMetaDir, `${assetName}.parallax.json`);
          if (onPlannedFiles) {
            const plannedLayers: string[] = [parallaxJsonPath];
            for (let li = 0; li < r.parallaxLayers.length; li++) {
              const pl = r.parallaxLayers[li]!;
              plannedLayers.push(join(layersDir, `${assetName}_${String(li).padStart(2, "0")}_${pl.name}.png`));
            }
            onPlannedFiles(plannedLayers);
          }
          mkdirSync(layersDir, { recursive: true });
          mkdirSync(extraMetaDir, { recursive: true });
          const manifestLayers: Array<{ index: number; name: string; speed: number; file: string }> = [];
          for (let li = 0; li < r.parallaxLayers.length; li++) {
            const pl = r.parallaxLayers[li]!;
            const packedL = packSheet(pl.frames, 0, 0, r.sheet.scale);
            const lPath = join(layersDir, `${assetName}_${String(li).padStart(2, "0")}_${pl.name}.png`);
            writeFileSync(lPath, encodePng(packedL.buffer.width, packedL.buffer.height, packedL.buffer.rgba));
            writtenFiles.push(resolve(lPath));
            manifestLayers.push({
              index: li,
              name: pl.name,
              speed: pl.speed,
              file: relative(extraMetaDir, lPath).replace(/\\/g, "/"),
            });
          }
          writeFileSync(
            parallaxJsonPath,
            JSON.stringify(
              {
                name: assetName,
                size: [vGraph.canvas.width, vGraph.canvas.height],
                frames: vGraph.canvas.frames,
                fps: vGraph.canvas.fps,
                layers: manifestLayers,
              },
              null,
              2,
            ) + "\n",
            "utf8",
          );
          writtenFiles.push(resolve(parallaxJsonPath));
        }
      }
    }
  }

  if (target.manifest) {
    const mPath = resolve(target.out, target.manifest);
    mkdirSync(dirname(mPath), { recursive: true });
    writeFileSync(mPath, buildManifestJson(entries, target.format), "utf8");
    writtenFiles.push(mPath);
  }
  if (target.codegen) {
    const gd = findGodotProject(target.out);
    const code = generateCatalogCode(target.codegen, entries, { format: target.format, resDir: gd?.resDir ?? null });
    const outPath = target.codegenOut
      ? resolve(target.out, target.codegenOut)
      : join(target.out, defaultCodegenFileName(target.codegen));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, code, "utf8");
    writtenFiles.push(resolve(outPath));
  }
  if (strict && warnings > 0) {
    throw new Error(`ターゲット "${target.name}" で警告 ${warnings} 件が発生しました（--strict）。`);
  }
  return { count: entries.length, warnings, writtenFiles, hd2dAssets };
}

interface Hd2dManifestAssetDoc {
  readonly albedo: string;
  readonly normal?: string;
  readonly emissive?: string;
  readonly specular?: string;
  readonly hasEmissive: boolean;
  readonly size?: readonly [number, number];
  readonly kind?: string;
  readonly target?: string;
}

function toPosixRel(baseDir: string, absPath: string, allowOutsideBase = false): string {
  const rel = relative(resolve(baseDir), resolve(absPath)).replace(/\\/g, "/");
  if (isAbsolute(rel) || /^[a-zA-Z]:\//.test(rel)) {
    throw new Error(
      `hd2dManifest: "${resolve(absPath)}" は baseDir "${resolve(baseDir)}" と別ドライブ／絶対パスになるため相対化できません。baseDir を見直してください。`,
    );
  }
  if (!allowOutsideBase && (rel === ".." || rel.startsWith("../"))) {
    throw new Error(
      `hd2dManifest: 出力 "${resolve(absPath)}" が baseDir "${resolve(baseDir)}" の外側にあります（"${rel}"）。hd2dManifest.baseDir を共通親ディレクトリへ設定してください。`,
    );
  }
  return rel;
}

export function buildAndWriteHd2dManifest(
  manifestCfg: Hd2dManifestConfig,
  assetsByTarget: ReadonlyMap<string, readonly BuildCacheHd2dAsset[]>,
  activeTargetNames: ReadonlySet<string>,
  allConfigTargetNames: ReadonlySet<string>,
  isPartialBuild: boolean,
  cache: ReturnType<typeof loadBuildCache> | null,
): { count: number; changed: boolean } {
  const entries = new Map<string, Hd2dManifestAssetDoc>();
  const addAssetList = (list: readonly BuildCacheHd2dAsset[]): void => {
    for (const a of list) {
      if (!a.normal && !a.emissive && !a.specular) continue;
      const relAlbedo = toPosixRel(manifestCfg.baseDir, a.albedo);
      const key =
        manifestCfg.keyFormat === "stem"
          ? basename(a.albedo).replace(/\.png$/i, "")
          : relAlbedo.replace(/\.png$/i, "");
      if (entries.has(key)) {
        const prev = entries.get(key)!;
        if (prev.albedo !== relAlbedo) {
          throw new Error(
            `hd2dManifest: キー "${key}" が "${prev.albedo}" と "${relAlbedo}" で衝突しました。keyFormat: "path" を使用するかファイル名を分けてください。`,
          );
        }
      }
      entries.set(key, {
        albedo: relAlbedo,
        ...(a.normal ? { normal: toPosixRel(manifestCfg.baseDir, a.normal) } : {}),
        ...(a.emissive ? { emissive: toPosixRel(manifestCfg.baseDir, a.emissive) } : {}),
        ...(a.specular ? { specular: toPosixRel(manifestCfg.baseDir, a.specular) } : {}),
        hasEmissive: a.hasEmissivePixels === true,
        ...(a.width !== undefined && a.height !== undefined ? { size: [a.width, a.height] as const } : {}),
        ...(a.kind ? { kind: a.kind } : {}),
        ...(a.target ? { target: a.target } : {}),
      });
    }
  };

  if (isPartialBuild) {
    const reconstructedTargets = new Set<string>();
    if (cache) {
      for (const tName of allConfigTargetNames) {
        if (activeTargetNames.has(tName)) continue;
        const cached = cache.targets[tName];
        if (cached && Array.isArray(cached.hd2dAssets)) {
          addAssetList(cached.hd2dAssets);
          reconstructedTargets.add(tName);
        }
      }
    }
    const missingInactiveTargets = [...allConfigTargetNames].filter(
      (tName) => !activeTargetNames.has(tName) && !reconstructedTargets.has(tName),
    );
    if (missingInactiveTargets.length > 0 && existsSync(manifestCfg.out)) {
      let parsed: JsonValue | undefined;
      try {
        parsed = parseJson(readFileSync(manifestCfg.out, "utf8")).value;
      } catch {
        throw new Error(
          `hd2dManifest: 既存マニフェスト "${manifestCfg.out}" が破損しているため --target 部分マージできません。--target なしでフルビルドしてください。`,
        );
      }
      if (!isObj(parsed) || !isObj(parsed.assets)) {
        throw new Error(
          `hd2dManifest: 既存マニフェスト "${manifestCfg.out}" の形式が不正なため --target 部分マージできません。--target なしでフルビルドしてください。`,
        );
      }
      if (parsed.keyFormat !== manifestCfg.keyFormat) {
        throw new Error(
          `hd2dManifest: 既存マニフェストの keyFormat ("${String(parsed.keyFormat)}") が現行設定 ("${manifestCfg.keyFormat}") と異なるため --target 部分マージできません。--target なしでフルビルドしてください。`,
        );
      }
      const prevBaseRel = typeof parsed.baseDir === "string" ? parsed.baseDir : undefined;
      const curBaseRel = relative(dirname(manifestCfg.out), manifestCfg.baseDir).replace(/\\/g, "/") || ".";
      if (prevBaseRel !== undefined && prevBaseRel !== curBaseRel) {
        throw new Error(
          `hd2dManifest: 既存マニフェストの baseDir ("${prevBaseRel}") が現行設定 ("${curBaseRel}") と異なるため --target 部分マージできません。--target なしでフルビルドしてください。`,
        );
      }
      for (const [k, rawVal] of Object.entries(parsed.assets)) {
        if (!isObj(rawVal) || typeof rawVal.albedo !== "string") continue;
        const prevTarget = typeof rawVal.target === "string" ? rawVal.target : undefined;
        if (!prevTarget || !allConfigTargetNames.has(prevTarget)) continue;
        if (activeTargetNames.has(prevTarget) || reconstructedTargets.has(prevTarget)) continue;
        entries.set(k, {
          albedo: rawVal.albedo,
          ...(typeof rawVal.normal === "string" ? { normal: rawVal.normal } : {}),
          ...(typeof rawVal.emissive === "string" ? { emissive: rawVal.emissive } : {}),
          ...(typeof rawVal.specular === "string" ? { specular: rawVal.specular } : {}),
          hasEmissive: rawVal.hasEmissive === true,
          ...(Array.isArray(rawVal.size) && rawVal.size.length === 2 && typeof rawVal.size[0] === "number" && typeof rawVal.size[1] === "number"
            ? { size: [rawVal.size[0], rawVal.size[1]] as const }
            : {}),
          ...(typeof rawVal.kind === "string" ? { kind: rawVal.kind } : {}),
          target: prevTarget,
        });
      }
    }
  }

  for (const [, list] of assetsByTarget) {
    addAssetList(list);
  }

  const sortedKeys = [...entries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const sortedAssets = Object.create(null) as Record<string, Hd2dManifestAssetDoc>;
  for (const k of sortedKeys) {
    Object.defineProperty(sortedAssets, k, {
      value: entries.get(k)!,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }

  const baseDirRel = relative(dirname(manifestCfg.out), manifestCfg.baseDir).replace(/\\/g, "/") || ".";
  const doc = {
    version: 1,
    generator: "pxgraph",
    keyFormat: manifestCfg.keyFormat,
    baseDir: baseDirRel,
    count: sortedKeys.length,
    assets: sortedAssets,
  };
  const jsonText = JSON.stringify(doc, null, 2) + "\n";
  const prevText = existsSync(manifestCfg.out) ? readFileSync(manifestCfg.out, "utf8") : null;
  const changed = prevText !== jsonText;
  if (changed) {
    writeFileAtomic(manifestCfg.out, jsonText);
  }
  return { count: sortedKeys.length, changed };
}
