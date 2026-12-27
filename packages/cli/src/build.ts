// `pxgraph build [pxgraph.config.json]` — プロジェクト設定による一括アセットビルド（Phase 4）。
// 複数の export / pack ターゲットを一括実行し、--watch でファイル変更を検知して自動再ビルドする。

import {
  RPGMAKER_SHEET_KINDS,
  RPGMAKER_TILE_SIZES,
  compileGraphText,
  isRpgMakerSheetKind,
  isRpgMakerTileSize,
  packSheet,
  parseJson,
  renderGraph,
  type ImageLoader,
  type JsonObject,
  type JsonValue,
  type PixelBuffer,
  type RpgMakerSheetKind,
  type RpgMakerTileSize,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  CODEGEN_TARGETS,
  defaultCodegenFileName,
  generateCatalogCode,
  type CodegenTarget,
} from "./codegen";
import {
  EXPORT_FORMATS,
  buildManifestJson,
  detectPixelMetadata,
  findGodotProject,
  writeEngineExport,
  type ExportAssetSheet,
  type ExportClipSpec,
  type ExportFormat,
  type ExportManifestEntry,
} from "./export";
import { formatIssues } from "./format";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { expandGraphPaths, runPack } from "./pack";
import { decodePng, encodePng } from "./png";
import {
  collectRpgMakerTilesetInputPaths,
  parseRpgMakerSheetEntries,
  renderRpgMaker4DirFrames,
  runRpgMakerTilesetJob,
  type RpgMakerTilesetConfigEntry,
} from "./rpgmaker";

interface BuildTarget {
  name: string;
  kind: "export" | "pack" | "rpgmaker-tileset";
  inputs: string[];
  out: string;
  format: ExportFormat;
  atlas: string;
  dedupe: boolean;
  padding: number;
  powerOfTwo: boolean;
  maxSize: number;
  allClips: boolean;
  allVariants: boolean;
  splitSlots: boolean;
  exportParallax: boolean;
  manifest?: string;
  codegen: CodegenTarget | null;
  codegenOut?: string;
  /** Phase 30: RPG ツクール MZ 目標タイルサイズ（16/24/32/48、rpgmaker-tileset 時は既定 48）。 */
  tileSize?: RpgMakerTileSize;
  /** Phase 30: RPG ツクール B〜E プロップ等の既定整数拡大倍率。 */
  scale?: number;
  /** Phase 30: RPG ツクール 4 方向歩行書き出し時に優先使用するクリップ名（省略時は walk 系を自動選択）。 */
  rpgClip?: string;
  /** Phase 30: kind="rpgmaker-tileset" 時のシート別エントリ定義（A1〜A5, B〜E）。 */
  sheets?: Partial<Record<RpgMakerSheetKind, readonly RpgMakerTilesetConfigEntry[]>>;
}

interface BuildConfig {
  configPath: string;
  baseDir: string;
  targets: BuildTarget[];
}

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

function parseBuildConfig(configPath: string): BuildConfig {
  const abs = resolve(configPath);
  if (!existsSync(abs)) {
    throw new Error(`設定ファイル "${configPath}" が見つかりません。pxgraph.config.json を作成してください。`);
  }
  const parsed = parseJson(readFileSync(abs, "utf8"));
  if (!parsed.value || !isObj(parsed.value)) {
    throw new Error(`${configPath}: JSON オブジェクトで書いてください。`);
  }
  const root = parsed.value;
  if (root.version !== 1) {
    throw new Error(`${configPath}: "version": 1 が必要です。`);
  }
  if (!Array.isArray(root.targets) || root.targets.length === 0) {
    throw new Error(`${configPath}: targets に 1 つ以上のビルドターゲットを書いてください。`);
  }
  const baseDir = dirname(abs);
  const targets: BuildTarget[] = root.targets.map((raw, idx) => {
    if (!isObj(raw)) throw new Error(`targets[${idx}] はオブジェクトで書きます。`);
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : `target-${idx + 1}`;
    let kind: BuildTarget["kind"] = "export";
    if (raw.kind !== undefined) {
      if (raw.kind !== "pack" && raw.kind !== "export" && raw.kind !== "rpgmaker-tileset") {
        throw new Error(
          `targets[${idx}].kind "${String(raw.kind)}" は無効です（export / pack / rpgmaker-tileset のいずれかを指定してください）。`,
        );
      }
      kind = raw.kind;
    }
    if (typeof raw.out !== "string" || !raw.out.trim()) {
      throw new Error(`targets[${idx}].out に出力フォルダを書いてください。`);
    }

    let tileSize: RpgMakerTileSize | undefined;
    if (raw.tileSize !== undefined) {
      if (typeof raw.tileSize !== "number" || !isRpgMakerTileSize(raw.tileSize)) {
        throw new Error(
          `targets[${idx}].tileSize (${String(raw.tileSize)}) は ${RPGMAKER_TILE_SIZES.join(" / ")} のいずれかを指定してください。`,
        );
      }
      tileSize = raw.tileSize;
    }
    let scale: number | undefined;
    if (raw.scale !== undefined) {
      if (typeof raw.scale !== "number" || !Number.isInteger(raw.scale) || raw.scale < 1 || raw.scale > 16) {
        throw new Error(`targets[${idx}].scale (${String(raw.scale)}) は 1〜16 の整数で指定してください。`);
      }
      scale = raw.scale;
    }
    const rpgClip = typeof raw.rpgClip === "string" && raw.rpgClip.trim() ? raw.rpgClip.trim() : undefined;

    let sheets: Partial<Record<RpgMakerSheetKind, readonly RpgMakerTilesetConfigEntry[]>> | undefined;
    let inputs: string[] = [];
    if (kind === "rpgmaker-tileset") {
      if (!isObj(raw.sheets)) {
        throw new Error(`targets[${idx}] (kind="rpgmaker-tileset") には "sheets": { "A2": [...], ... } を指定してください。`);
      }
      sheets = {};
      for (const [sk, sv] of Object.entries(raw.sheets)) {
        const up = sk.toUpperCase();
        if (!isRpgMakerSheetKind(up)) {
          throw new Error(
            `targets[${idx}].sheets: 未知のシート種別 "${sk}" です（使用可能: ${RPGMAKER_SHEET_KINDS.join(", ")}）。`,
          );
        }
        sheets[up] = parseRpgMakerSheetEntries(sv, baseDir, `targets[${idx}].sheets.${sk}`, up);
      }
      if (Object.keys(sheets).length === 0) {
        throw new Error(`targets[${idx}].sheets に 1 つ以上のシート定義を書いてください。`);
      }
      tileSize = tileSize ?? 48;
    } else {
      if (!Array.isArray(raw.inputs) || raw.inputs.length === 0 || !raw.inputs.every((x): x is string => typeof x === "string")) {
        throw new Error(`targets[${idx}].inputs にはパスの配列を書いてください。`);
      }
      inputs = raw.inputs.map((p) => resolve(baseDir, p));
    }

    const fmt = typeof raw.format === "string" && (EXPORT_FORMATS as readonly string[]).includes(raw.format)
      ? (raw.format as ExportFormat)
      : kind === "pack"
        ? "texturepacker"
        : kind === "rpgmaker-tileset"
          ? "rpgmaker"
          : "sheet";
    const cg =
      typeof raw.codegen === "string" && (CODEGEN_TARGETS as readonly string[]).includes(raw.codegen)
        ? (raw.codegen as CodegenTarget)
        : null;
    return {
      name,
      kind,
      inputs,
      out: resolve(baseDir, raw.out),
      format: fmt,
      atlas: typeof raw.atlas === "string" && raw.atlas.trim() ? raw.atlas.trim() : name,
      dedupe: raw.dedupe === true,
      padding: typeof raw.padding === "number" ? Math.max(0, Math.round(raw.padding)) : 1,
      powerOfTwo: raw.powerOfTwo === true,
      maxSize: typeof raw.maxSize === "number" ? Math.max(64, Math.min(4096, Math.round(raw.maxSize))) : 2048,
      allClips: raw.allClips === true,
      allVariants: raw.allVariants === true,
      splitSlots: raw.splitSlots === true,
      exportParallax: raw.exportParallax === true,
      manifest: typeof raw.manifest === "string" ? raw.manifest : undefined,
      codegen: cg,
      codegenOut: typeof raw.codegenOut === "string" ? raw.codegenOut : undefined,
      ...(tileSize !== undefined ? { tileSize } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(rpgClip ? { rpgClip } : {}),
      ...(sheets ? { sheets } : {}),
    };
  });

  return { configPath: abs, baseDir, targets };
}

function runExportTarget(target: BuildTarget, baseDir: string, strict: boolean): { count: number; warnings: number } {
  const files = expandGraphPaths(target.inputs);
  const entries: ExportManifestEntry[] = [];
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
      // バリアント別に再コンパイルしたグラフからメタデータ（tileSize / layout 等）を解決する
      const vCompile = vName
        ? compileGraphText(text, { loadImage: loader, loadStyle: styleLoader, loadGraph: graphLoader, basePath: absPath, variant: vName })
        : probe;
      if (!vCompile.graph) throw new Error(`${filePath} (${vName ?? "default"}) の検証失敗:\n${formatIssues(vCompile.issues)}`);
      const vGraph = vCompile.graph;
      const meta = detectPixelMetadata(vGraph, rawJson);

      // Phase 30: format="rpgmaker" かつ directions 定義ありのキャラは build でも実 4 方向歩行シートを生成する
      const dir4Result =
        target.format === "rpgmaker" && !meta.autotile && !meta.nineSlice && !vGraph.canvas.tile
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
          clips.push({ name: cName, from, to: allFrames.length - 1, fps: cDef.fps, loop: cDef.loop });
        }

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
          loop: vGraph.canvas.loop,
          tile: vGraph.canvas.tile,
          anchorPx: vGraph.canvas.anchor,
          rects: packed.rects,
          clips,
          rawFrames: allFrames,
          ...meta,
          ...(dir4Result && dir4Result.events.length > 0 ? { events: dir4Result.events } : {}),
          ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
          ...(target.tileSize ? { rpgTileSize: target.tileSize } : {}),
          ...(target.scale !== undefined ? { rpgScale: target.scale } : {}),
        };
        const res = writeEngineExport(sheet, target.out, target.format);
        if (res.warnings) warnings += res.warnings.length;
        entries.push(res.entry);
      } else {
        const r = renderGraph(vGraph);
        warnings += vCompile.issues.filter((i) => i.severity === "warning").length + r.diagnostics.warnings.length;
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
          frameWidth: vGraph.canvas.width * r.sheet.scale,
          frameHeight: vGraph.canvas.height * r.sheet.scale,
          scale: r.sheet.scale,
          fps: vGraph.canvas.fps,
          loop: vGraph.canvas.loop,
          tile: vGraph.canvas.tile,
          anchorPx: vGraph.canvas.anchor,
          rects: r.sheet.rects,
          rawFrames: r.frames,
          ...meta,
          ...(effectiveEvents && effectiveEvents.length > 0 ? { events: effectiveEvents } : {}),
          ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
          ...(target.tileSize ? { rpgTileSize: target.tileSize } : {}),
          ...(target.scale !== undefined ? { rpgScale: target.scale } : {}),
        };
        const res = writeEngineExport(sheet, target.out, target.format);
        if (res.warnings) warnings += res.warnings.length;
        entries.push(res.entry);

        // Phase 10: モジュラースロット分割書き出し（pxgraph.config.json の splitSlots: true）
        if (target.splitSlots && r.slots && r.slots.length > 0) {
          const slotsDir = join(target.out, "slots");
          mkdirSync(slotsDir, { recursive: true });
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
            const sFile = `${assetName}_${sl.name}.sheet.png`;
            writeFileSync(join(slotsDir, sFile), encodePng(packedS.buffer.width, packedS.buffer.height, packedS.buffer.rgba));
            const item: (typeof slotList)[number] = { name: sl.name, z: sl.z, sheet: `slots/${sFile}` };
            if (sl.normalFrames) {
              const pn = packSheet(sl.normalFrames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
              const nFile = `${assetName}_${sl.name}.normal.png`;
              writeFileSync(join(slotsDir, nFile), encodePng(pn.buffer.width, pn.buffer.height, pn.buffer.rgba));
              item.normal = `slots/${nFile}`;
            }
            if (sl.emissiveFrames) {
              const pe = packSheet(sl.emissiveFrames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
              const eFile = `${assetName}_${sl.name}.emissive.png`;
              writeFileSync(join(slotsDir, eFile), encodePng(pe.buffer.width, pe.buffer.height, pe.buffer.rgba));
              item.emissive = `slots/${eFile}`;
            }
            if (sl.specularFrames) {
              const ps = packSheet(sl.specularFrames, r.sheet.columns, r.sheet.paddingPx, r.sheet.scale);
              const spFile = `${assetName}_${sl.name}.specular.png`;
              writeFileSync(join(slotsDir, spFile), encodePng(ps.buffer.width, ps.buffer.height, ps.buffer.rgba));
              item.specular = `slots/${spFile}`;
            }
            slotList.push(item);
          }
          writeFileSync(
            join(target.out, `${assetName}.slots.json`),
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
        }

        // Phase 10: パララックス多層レイヤー書き出し（pxgraph.config.json の exportParallax: true）
        if (target.exportParallax && r.parallaxLayers && r.parallaxLayers.length > 0) {
          const layersDir = join(target.out, "layers");
          mkdirSync(layersDir, { recursive: true });
          const manifestLayers: Array<{ index: number; name: string; speed: number; file: string }> = [];
          for (let li = 0; li < r.parallaxLayers.length; li++) {
            const pl = r.parallaxLayers[li]!;
            const packedL = packSheet(pl.frames, 0, 0, r.sheet.scale);
            const fName = `${assetName}_${String(li).padStart(2, "0")}_${pl.name}.png`;
            writeFileSync(join(layersDir, fName), encodePng(packedL.buffer.width, packedL.buffer.height, packedL.buffer.rgba));
            manifestLayers.push({ index: li, name: pl.name, speed: pl.speed, file: `layers/${fName}` });
          }
          writeFileSync(
            join(target.out, `${assetName}.parallax.json`),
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
        }
      }
    }
  }

  if (target.manifest) {
    const mPath = resolve(target.out, target.manifest);
    mkdirSync(dirname(mPath), { recursive: true });
    writeFileSync(mPath, buildManifestJson(entries, target.format), "utf8");
  }
  if (target.codegen) {
    const gd = findGodotProject(target.out);
    const code = generateCatalogCode(target.codegen, entries, { format: target.format, resDir: gd?.resDir ?? null });
    const outPath = target.codegenOut
      ? resolve(target.out, target.codegenOut)
      : join(target.out, defaultCodegenFileName(target.codegen));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, code, "utf8");
  }
  if (strict && warnings > 0) {
    throw new Error(`ターゲット "${target.name}" で警告 ${warnings} 件が発生しました（--strict）。`);
  }
  return { count: entries.length, warnings };
}

function executeBuild(config: BuildConfig, targetFilters: ReadonlySet<string>, strict: boolean): void {
  const t0 = Date.now();
  const active =
    targetFilters.size > 0 ? config.targets.filter((t) => targetFilters.has(t.name)) : config.targets;
  if (active.length === 0) {
    throw new Error(`指定されたターゲット（${[...targetFilters].join(", ")}）が見つかりません。`);
  }
  for (const target of active) {
    if (target.kind === "rpgmaker-tileset") {
      const res = runRpgMakerTilesetJob({
        name: target.atlas,
        outDir: target.out,
        tileSize: target.tileSize ?? 48,
        ...(target.scale !== undefined ? { defaultScale: target.scale } : {}),
        defaultAllVariants: target.allVariants,
        baseDir: config.baseDir,
        sheets: target.sheets ?? {},
      });
      for (const s of res.sheets) {
        process.stdout.write(
          `[rpgmaker-tileset:${target.name}] ${s.sheet} -> ${basename(s.png)} (${s.width}x${s.height}, ${res.tileSize}px, ${s.slots} スロット, seam=${s.seamIssues})\n`,
        );
        for (const w of s.warnings) {
          process.stdout.write(`  WARN: ${w}\n`);
        }
      }
      if (target.manifest || target.codegen) {
        const tsEntries: ExportManifestEntry[] = res.sheets.map((s) => ({
          name: `${target.atlas}_${s.sheet}`,
          source: relative(config.baseDir, config.configPath).replace(/\\/g, "/"),
          image: basename(s.png),
          data: basename(s.json),
          size: [s.width, s.height],
          frameSize: [res.tileSize, res.tileSize],
          frames: s.slots,
          fps: 1,
          loop: false,
          tile: true,
          anchor: [Math.floor(res.tileSize / 2), Math.floor(res.tileSize / 2)],
        }));
        if (target.manifest) {
          const mPath = resolve(target.out, target.manifest);
          mkdirSync(dirname(mPath), { recursive: true });
          writeFileSync(mPath, buildManifestJson(tsEntries, "rpgmaker", target.atlas), "utf8");
        }
        if (target.codegen) {
          const gd = findGodotProject(target.out);
          const code = generateCatalogCode(target.codegen, tsEntries, {
            format: "rpgmaker",
            atlas: target.atlas,
            resDir: gd?.resDir ?? null,
          });
          const outCode = target.codegenOut
            ? resolve(target.out, target.codegenOut)
            : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
          mkdirSync(dirname(outCode), { recursive: true });
          writeFileSync(outCode, code, "utf8");
        }
      }
      if (strict && (res.totalWarnings > 0 || res.totalSeamIssues > 0)) {
        throw new Error(
          `ターゲット "${target.name}" で警告 ${res.totalWarnings} 件 / 継ぎ目エラー ${res.totalSeamIssues} 件が発生しました（--strict）。`,
        );
      }
    } else if (target.kind === "pack") {
      const res = runPack({
        inputs: target.inputs,
        outDir: target.out,
        atlasName: target.atlas,
        format: target.format,
        dedupe: target.dedupe,
        padding: target.padding,
        powerOfTwo: target.powerOfTwo,
        maxSize: target.maxSize,
        allClips: target.allClips,
        allVariants: target.allVariants,
        manifest: target.manifest,
        codegen: target.codegen,
        codegenOut: target.codegenOut,
        baseDir: config.baseDir,
        ...(target.tileSize ? { rpgTileSize: target.tileSize } : {}),
        ...(target.scale !== undefined ? { rpgScale: target.scale } : {}),
      });
      process.stdout.write(
        `[pack:${target.name}] ${res.assetCount} 素材 -> ${basename(res.atlasPng)} (${res.width}x${res.height}, ${res.uniqueFrames}/${res.totalFrames}F)\n`,
      );
    } else {
      const res = runExportTarget(target, config.baseDir, strict);
      process.stdout.write(`[export:${target.name}] ${res.count} 素材 -> ${target.out} (${target.format})\n`);
    }
  }
  process.stdout.write(`ビルド完了 (${Date.now() - t0}ms)\n`);
}

export async function cmdBuild(args: string[]): Promise<number> {
  let configPath = "pxgraph.config.json";
  const targetFilters = new Set<string>();
  let strict = false;
  let watchMode = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--target") {
      const t = args[++i];
      if (t) targetFilters.add(t);
    } else if (a === "--strict") strict = true;
    else if (a === "--watch") watchMode = true;
    else if (!a.startsWith("-")) configPath = a;
  }

  let config: BuildConfig;
  try {
    config = parseBuildConfig(configPath);
    executeBuild(config, targetFilters, strict);
  } catch (err) {
    process.stderr.write(`ERROR [E_BUILD] build: ${err instanceof Error ? err.message : String(err)}\n  直し方: pxgraph.config.json の内容と入力パスを確認する。\n`);
    return 1;
  }

  if (!watchMode) return 0;

  process.stdout.write("監視モード開始（Ctrl+C で終了）...\n");
  const watchedDirs = new Set<string>([dirname(config.configPath)]);
  const explicitInputFiles = new Set<string>([resolve(config.configPath)]);
  const outputDirs = new Set<string>();
  for (const t of config.targets) {
    outputDirs.add(resolve(t.out));
    const paths = t.kind === "rpgmaker-tileset" && t.sheets ? collectRpgMakerTilesetInputPaths(t.sheets) : t.inputs;
    for (const inp of paths) {
      if (existsSync(inp)) {
        const absInp = resolve(inp);
        if (statSync(absInp).isDirectory()) {
          watchedDirs.add(absInp);
        } else {
          explicitInputFiles.add(absInp);
          watchedDirs.add(dirname(absInp));
        }
      }
    }
  }
  const isGeneratedOutputEvent = (dir: string, fileName: string): boolean => {
    const full = resolve(dir, fileName);
    if (explicitInputFiles.has(full)) return false;
    // 自己生成した *.rpgmaker.json / *.sim.contact*.png / 出力先直下の非 .px.json 出力による無限再ビルドを抑止
    if (fileName.endsWith(".rpgmaker.json") || fileName.includes(".sim.contact") || fileName.endsWith(".manifest.json")) {
      return true;
    }
    if (!fileName.endsWith(".px.json")) {
      for (const od of outputDirs) {
        if (full === od || full.startsWith(`${od}/`) || full.startsWith(`${od}\\`)) {
          return true;
        }
      }
    }
    return false;
  };
  let timer: NodeJS.Timeout | undefined;
  let building = false;
  let ignoreUntilMs = 0;
  const trigger = () => {
    if (building || Date.now() < ignoreUntilMs) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (building) return;
      building = true;
      try {
        config = parseBuildConfig(configPath);
        executeBuild(config, targetFilters, strict);
      } catch (err) {
        process.stderr.write(`ERROR [E_BUILD] ${err instanceof Error ? err.message : String(err)}\n`);
      } finally {
        building = false;
        ignoreUntilMs = Date.now() + 180;
      }
    }, 80);
  };
  const watchers: FSWatcher[] = [];
  for (const d of watchedDirs) {
    try {
      const w = watch(d, (_ev, name) => {
        if (!name) return;
        if (isGeneratedOutputEvent(d, name)) return;
        if (name.endsWith(".px.json") || name.endsWith(".json") || name.endsWith(".png")) trigger();
      });
      watchers.push(w);
    } catch {
      // ignore
    }
  }
  await new Promise<void>((done) => {
    const stop = () => {
      clearTimeout(timer);
      for (const w of watchers) w.close();
      done();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return 0;
}
