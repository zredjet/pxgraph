// `pxgraph build` の RPG ツクール MZ 11 ターゲット種別の実行ディスパッチャ。

import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { BuildCacheHd2dAsset } from "../../build-cache";
import type { BuildConfig, BuildTarget } from "../../build-types";
import { defaultCodegenFileName, generateCatalogCode } from "../../codegen";
import { buildManifestJson, findGodotProject, type ExportManifestEntry } from "../../export";
import { runRpgMakerCharsJob, runRpgMakerFacesJob, runRpgMakerIconsJob } from "./sheets";
import { runRpgMakerSvActorJob, runRpgMakerWindowJob } from "./tier3";
import { runRpgMakerBattlebackJob, runRpgMakerEnemiesJob, runRpgMakerRowAnimJob, runRpgMakerWeaponsJob } from "./tier4";
import { runRpgMakerTilesetJob } from "./tiles";

export interface RpgMakerRunContext {
  readonly config: BuildConfig;
  readonly strict: boolean;
  readonly effReportDir?: string;
  readonly effNoContact: boolean;
  readonly effScreenWidth?: number;
  readonly effScreenHeight?: number;
  readonly svAlreadyReserved: boolean;
  readonly reserveOutput: (absPath: string, owner: string) => void;
}

export interface RpgMakerRunOutput {
  readonly writtenFiles: string[];
  readonly hd2dAssets: BuildCacheHd2dAsset[];
}

function formatManifestDataRel(targetOut: string, jsonPath: string): string {
  return relative(resolve(targetOut), resolve(jsonPath)).replace(/\\/g, "/");
}

function writeRpgManifestAndCodegen(
  target: BuildTarget,
  entries: readonly ExportManifestEntry[],
  recordWritten: (p: string | undefined) => void,
): void {
  if (target.manifest) {
    const mPath = resolve(target.out, target.manifest);
    mkdirSync(dirname(mPath), { recursive: true });
    writeFileSync(mPath, buildManifestJson(entries, "rpgmaker", target.atlas), "utf8");
    recordWritten(mPath);
  }
  if (target.codegen) {
    const gd = findGodotProject(target.out);
    const code = generateCatalogCode(target.codegen, entries, {
      format: "rpgmaker",
      atlas: target.atlas,
      resDir: gd?.resDir ?? null,
    });
    const outCode = target.codegenOut
      ? resolve(target.out, target.codegenOut)
      : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
    mkdirSync(dirname(outCode), { recursive: true });
    writeFileSync(outCode, code, "utf8");
    recordWritten(outCode);
  }
}

/** 対象が RPG Maker 系 11 ターゲット種別であれば実行し結果（writtenFiles, hd2dAssets）を返す。非対象なら null。 */
export function runRpgMakerBuildTarget(target: BuildTarget, ctx: RpgMakerRunContext): RpgMakerRunOutput | null {
  const { config, strict, effReportDir, effNoContact, effScreenWidth, effScreenHeight } = ctx;
  const writtenFiles: string[] = [];
  const hd2dAssets: BuildCacheHd2dAsset[] = [];
  const recordWritten = (p: string | undefined): void => {
    if (p) writtenFiles.push(resolve(p));
  };
  const cfgSourceRel = relative(config.baseDir, config.configPath).replace(/\\/g, "/");

  if (target.kind === "rpgmaker-tileset") {
    const res = runRpgMakerTilesetJob({
      name: target.atlas,
      outDir: target.out,
      ...(effReportDir ? { reportDir: effReportDir } : {}),
      noContact: effNoContact,
      tileSize: target.tileSize ?? 48,
      ...(target.scale !== undefined ? { defaultScale: target.scale } : {}),
      defaultAllVariants: target.allVariants,
      baseDir: config.baseDir,
      configFilePath: config.configPath,
      strict,
      sheets: target.sheets ?? {},
      ...(target.tilesetJson ? { tilesetJson: true } : {}),
      ...(target.tilesetId !== undefined ? { tilesetId: target.tilesetId } : {}),
      ...(target.tilesetMode !== undefined ? { tilesetMode: target.tilesetMode } : {}),
      ...(target.tilesetNote !== undefined ? { tilesetNote: target.tilesetNote } : {}),
      ...(target.patchMzProject ? { patchMzProject: target.patchMzProject } : {}),
      ...(target.initMzDb ? { initMzDb: true } : {}),
      ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
    });
    for (const s of res.sheets) {
      recordWritten(s.png);
      recordWritten(s.normalPng);
      recordWritten(s.emissivePng);
      recordWritten(s.specularPng);
      recordWritten(s.json);
      recordWritten(s.simDark);
      recordWritten(s.simLight);
      recordWritten(s.hd2dContact);
      if (s.normalPng) {
        hd2dAssets.push({
          albedo: s.png,
          normal: s.normalPng,
          ...(s.emissivePng ? { emissive: s.emissivePng } : {}),
          ...(s.specularPng ? { specular: s.specularPng } : {}),
          ...(s.hasEmissivePixels !== undefined ? { hasEmissivePixels: s.hasEmissivePixels } : {}),
          width: s.width,
          height: s.height,
          kind: target.kind,
          target: target.name,
        });
      }
      process.stdout.write(
        `[rpgmaker-tileset:${target.name}] ${s.sheet} -> ${basename(s.png)} (${s.width}x${s.height}, ${res.tileSize}px, ${s.slots} スロット, seam=${s.seamIssues})\n`,
      );
      for (const w of s.warnings) process.stdout.write(`  WARN: ${w}\n`);
    }
    recordWritten(res.tilesetJsonPath);
    recordWritten(res.patchedTilesetsJsonPath);
    if (res.patchedTilesetsJsonPath) {
      process.stdout.write(
        `[rpgmaker-tileset:${target.name}] MZ DB 更新 -> ${res.patchedTilesetsJsonPath} (id=${res.patchedTilesetId}, flags=${res.updatedTileFlagCount})\n`,
      );
    }
    if (target.manifest || target.codegen) {
      const tsEntries: ExportManifestEntry[] = res.sheets.map((s) => ({
        name: `${target.atlas}_${s.sheet}`,
        source: cfgSourceRel,
        image: basename(s.png),
        ...(s.normalPng ? { normalImage: basename(s.normalPng) } : {}),
        ...(s.emissivePng ? { emissiveImage: basename(s.emissivePng) } : {}),
        ...(s.specularPng ? { specularImage: basename(s.specularPng) } : {}),
        data: formatManifestDataRel(target.out, s.json),
        size: [s.width, s.height],
        frameSize: [res.tileSize, res.tileSize],
        frames: s.slots,
        fps: 1,
        loop: false,
        tile: true,
        anchor: [Math.floor(res.tileSize / 2), Math.floor(res.tileSize / 2)],
      }));
      writeRpgManifestAndCodegen(target, tsEntries, recordWritten);
    }
    if (strict && (res.totalWarnings > 0 || res.totalSeamIssues > 0)) {
      throw new Error(
        `ターゲット "${target.name}" で警告 ${res.totalWarnings} 件 / 継ぎ目エラー ${res.totalSeamIssues} 件が発生しました（--strict）。`,
      );
    }
    return { writtenFiles, hd2dAssets };
  }

  if (target.kind === "rpgmaker-characters") {
    const res = runRpgMakerCharsJob({
      name: target.atlas,
      outDir: target.out,
      ...(effReportDir ? { reportDir: effReportDir } : {}),
      noContact: effNoContact,
      baseDir: config.baseDir,
      configFilePath: config.configPath,
      entries: target.charEntries ?? [],
      ...(target.rpgObject ? { object: true } : {}),
      ...(target.rpgObjectAnimation ? { objectAnimation: target.rpgObjectAnimation } : {}),
      ...(target.tileSize !== undefined ? { tileSize: target.tileSize } : {}),
      ...(target.scale !== undefined ? { scale: target.scale } : {}),
      ...(target.rpgClip ? { clip: target.rpgClip } : {}),
      allVariants: target.allVariants,
      ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
      strict,
    });
    recordWritten(res.pngPath);
    recordWritten(res.normalPngPath);
    recordWritten(res.emissivePngPath);
    recordWritten(res.specularPngPath);
    recordWritten(res.jsonPath);
    recordWritten(res.contactDarkPath);
    recordWritten(res.contactLightPath);
    recordWritten(res.hd2dContactPath);
    if (res.normalPngPath) {
      hd2dAssets.push({
        albedo: res.pngPath,
        normal: res.normalPngPath,
        ...(res.emissivePngPath ? { emissive: res.emissivePngPath } : {}),
        ...(res.specularPngPath ? { specular: res.specularPngPath } : {}),
        ...(res.hasEmissivePixels !== undefined ? { hasEmissivePixels: res.hasEmissivePixels } : {}),
        width: res.width,
        height: res.height,
        kind: target.kind,
        target: target.name,
      });
    }
    process.stdout.write(
      `[rpgmaker-characters:${target.name}] ${res.slotCount}/8 体 -> ${basename(res.pngPath)} (${res.width}x${res.height}, cell=${res.cellSize[0]}x${res.cellSize[1]})\n`,
    );
    for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    if (target.manifest || target.codegen) {
      const entry: ExportManifestEntry = {
        name: target.atlas,
        source: cfgSourceRel,
        image: basename(res.pngPath),
        ...(res.normalPngPath ? { normalImage: basename(res.normalPngPath) } : {}),
        ...(res.emissivePngPath ? { emissiveImage: basename(res.emissivePngPath) } : {}),
        ...(res.specularPngPath ? { specularImage: basename(res.specularPngPath) } : {}),
        data: formatManifestDataRel(target.out, res.jsonPath),
        size: [res.width, res.height],
        frameSize: res.cellSize,
        frames: 96,
        fps: 8,
        loop: true,
        tile: false,
        anchor: [Math.floor(res.cellSize[0] / 2), res.cellSize[1]],
      };
      writeRpgManifestAndCodegen(target, [entry], recordWritten);
    }
    if (strict && res.warnings.length > 0) {
      throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
    }
    return { writtenFiles, hd2dAssets };
  }

  if (target.kind === "rpgmaker-icons") {
    const res = runRpgMakerIconsJob({
      name: target.atlas,
      outDir: target.out,
      ...(effReportDir ? { reportDir: effReportDir } : {}),
      noContact: effNoContact,
      baseDir: config.baseDir,
      configFilePath: config.configPath,
      entries: target.iconEntries ?? [],
      ...(target.iconSize !== undefined ? { iconSize: target.iconSize } : {}),
      ...(target.basePngPath ? { basePngPath: target.basePngPath } : {}),
      ...(target.allowOverwriteBase ? { allowOverwriteBase: true } : {}),
      ...(target.reserveZero !== undefined ? { reserveZero: target.reserveZero } : {}),
      ...(target.startIndex !== undefined ? { startIndex: target.startIndex } : {}),
      ...(target.scale !== undefined ? { scale: target.scale } : {}),
      ...(target.align ? { align: target.align } : {}),
      ...(target.rpgClip ? { clip: target.rpgClip } : {}),
      allVariants: target.allVariants,
    });
    recordWritten(res.pngPath);
    recordWritten(res.jsonPath);
    recordWritten(res.contactDarkPath);
    recordWritten(res.contactLightPath);
    process.stdout.write(
      `[rpgmaker-icons:${target.name}] ${res.iconCount} アイコン -> ${basename(res.pngPath)} (${res.width}x${res.height}, icon=${res.iconSize}px)\n`,
    );
    for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    if (target.manifest || target.codegen) {
      const entry: ExportManifestEntry = {
        name: target.atlas,
        source: cfgSourceRel,
        image: basename(res.pngPath),
        data: formatManifestDataRel(target.out, res.jsonPath),
        size: [res.width, res.height],
        frameSize: [res.iconSize, res.iconSize],
        frames: res.rows * 16,
        fps: 1,
        loop: false,
        tile: false,
        anchor: [Math.floor(res.iconSize / 2), Math.floor(res.iconSize / 2)],
      };
      writeRpgManifestAndCodegen(target, [entry], recordWritten);
    }
    if (strict && res.warnings.length > 0) {
      throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
    }
    return { writtenFiles, hd2dAssets };
  }

  if (target.kind === "rpgmaker-faces") {
    const res = runRpgMakerFacesJob({
      name: target.atlas,
      outDir: target.out,
      ...(effReportDir ? { reportDir: effReportDir } : {}),
      noContact: effNoContact,
      baseDir: config.baseDir,
      configFilePath: config.configPath,
      entries: target.faceEntries ?? [],
      ...(target.faceSize !== undefined ? { faceSize: target.faceSize } : {}),
      ...(target.scale !== undefined ? { scale: target.scale } : {}),
      ...(target.align ? { align: target.align } : {}),
      ...(target.bgColor ? { bgColor: target.bgColor } : {}),
      ...(target.rpgClip ? { clip: target.rpgClip } : {}),
      allClips: target.allClips,
      allVariants: target.allVariants,
      ...(target.frame !== undefined ? { frame: target.frame } : {}),
    });
    recordWritten(res.pngPath);
    recordWritten(res.jsonPath);
    recordWritten(res.contactDarkPath);
    recordWritten(res.contactLightPath);
    process.stdout.write(
      `[rpgmaker-faces:${target.name}] ${res.slotCount}/8 枠 -> ${basename(res.pngPath)} (${res.width}x${res.height}, face=${res.faceSize}px)\n`,
    );
    for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    if (target.manifest || target.codegen) {
      const entry: ExportManifestEntry = {
        name: target.atlas,
        source: cfgSourceRel,
        image: basename(res.pngPath),
        data: formatManifestDataRel(target.out, res.jsonPath),
        size: [res.width, res.height],
        frameSize: [res.faceSize, res.faceSize],
        frames: 8,
        fps: 1,
        loop: false,
        tile: false,
        anchor: [Math.floor(res.faceSize / 2), res.faceSize],
      };
      writeRpgManifestAndCodegen(target, [entry], recordWritten);
    }
    if (strict && res.warnings.length > 0) {
      throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
    }
    return { writtenFiles, hd2dAssets };
  }

  if (target.kind === "rpgmaker-window") {
    const res = runRpgMakerWindowJob({
      ...(target.windowConfig ?? {}),
      name: target.atlas,
      outDir: target.out,
      ...(effReportDir ? { reportDir: effReportDir } : {}),
      noContact: effNoContact,
      baseDir: config.baseDir,
      configFilePath: config.configPath,
    });
    recordWritten(res.pngPath);
    recordWritten(res.jsonPath);
    recordWritten(res.contactDarkPath);
    recordWritten(res.contactLightPath);
    process.stdout.write(
      `[rpgmaker-window:${target.name}] ${basename(res.pngPath)} (${res.width}x${res.height}, theme=${res.theme}, contrast=${res.normalTextContrast}:1)\n`,
    );
    for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    if (target.manifest || target.codegen) {
      const entry: ExportManifestEntry = {
        name: target.atlas,
        source: cfgSourceRel,
        image: basename(res.pngPath),
        data: formatManifestDataRel(target.out, res.jsonPath),
        size: [res.width, res.height],
        frameSize: [res.width, res.height],
        frames: 1,
        fps: 1,
        loop: false,
        tile: false,
        anchor: [0, 0],
      };
      writeRpgManifestAndCodegen(target, [entry], recordWritten);
    }
    if (strict && res.warnings.length > 0) {
      throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
    }
    return { writtenFiles, hd2dAssets };
  }

  if (target.kind === "rpgmaker-sv-actor") {
    const res = runRpgMakerSvActorJob({
      ...(target.svConfig ?? {}),
      name: target.atlas,
      outDir: target.out,
      ...(effReportDir ? { reportDir: effReportDir } : {}),
      noContact: effNoContact,
      baseDir: config.baseDir,
      configFilePath: config.configPath,
      ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
      strict,
      ...(target.svConfig?.allVariants && !ctx.svAlreadyReserved
        ? {
            onPlannedOutputs: (planned: readonly string[]) => {
              for (const p of planned) ctx.reserveOutput(p, target.name);
            },
          }
        : {}),
    });
    for (const sh of res.sheets) {
      recordWritten(sh.pngPath);
      recordWritten(sh.normalPngPath);
      recordWritten(sh.emissivePngPath);
      recordWritten(sh.specularPngPath);
      recordWritten(sh.jsonPath);
      recordWritten(sh.contactDarkPath);
      recordWritten(sh.contactLightPath);
      recordWritten(sh.hd2dContactPath);
      if (sh.normalPngPath) {
        hd2dAssets.push({
          albedo: sh.pngPath,
          normal: sh.normalPngPath,
          ...(sh.emissivePngPath ? { emissive: sh.emissivePngPath } : {}),
          ...(sh.specularPngPath ? { specular: sh.specularPngPath } : {}),
          ...(sh.hasEmissivePixels !== undefined ? { hasEmissivePixels: sh.hasEmissivePixels } : {}),
          width: sh.width,
          height: sh.height,
          kind: target.kind,
          target: target.name,
        });
      }
      process.stdout.write(
        `[rpgmaker-sv-actor:${target.name}] ${basename(sh.pngPath)} (${sh.width}x${sh.height}, cell=${sh.cellSize[0]}x${sh.cellSize[1]}, explicit=${sh.explicitCount}/18)\n`,
      );
    }
    for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    if (target.manifest || target.codegen) {
      const svEntries: ExportManifestEntry[] = res.sheets.map((sh) => ({
        name: sh.name,
        source: cfgSourceRel,
        image: basename(sh.pngPath),
        ...(sh.normalPngPath ? { normalImage: basename(sh.normalPngPath) } : {}),
        ...(sh.emissivePngPath ? { emissiveImage: basename(sh.emissivePngPath) } : {}),
        ...(sh.specularPngPath ? { specularImage: basename(sh.specularPngPath) } : {}),
        data: formatManifestDataRel(target.out, sh.jsonPath),
        size: [sh.width, sh.height],
        frameSize: sh.cellSize,
        frames: 54,
        fps: 6,
        loop: true,
        tile: false,
        anchor: [Math.floor(sh.cellSize[0] / 2), sh.cellSize[1]],
      }));
      writeRpgManifestAndCodegen(target, svEntries, recordWritten);
    }
    if (strict && res.warnings.length > 0) {
      throw new Error(`ターゲット "${target.name}" で警告 ${res.warnings.length} 件が発生しました（--strict）。`);
    }
    return { writtenFiles, hd2dAssets };
  }

  if (target.kind === "rpgmaker-weapons") {
    const res = runRpgMakerWeaponsJob({
      name: target.atlas,
      outDir: target.out,
      ...(effReportDir ? { reportDir: effReportDir } : {}),
      noContact: effNoContact,
      baseDir: config.baseDir,
      configFilePath: config.configPath,
      entries: target.weaponEntries ?? [],
      ...(target.weaponCellW !== undefined ? { cellW: target.weaponCellW } : {}),
      ...(target.weaponCellH !== undefined ? { cellH: target.weaponCellH } : {}),
      ...(target.scale !== undefined ? { scale: target.scale } : {}),
      ...(target.align ? { align: target.align } : {}),
      ...(target.flipX !== undefined ? { flipX: target.flipX } : {}),
      allVariants: target.allVariants,
      ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
      strict,
    });
    for (const p of res.pages) {
      recordWritten(p.pngPath);
      recordWritten(p.normalPngPath);
      recordWritten(p.emissivePngPath);
      recordWritten(p.specularPngPath);
      recordWritten(p.contactDarkPath);
      recordWritten(p.contactLightPath);
      recordWritten(p.hd2dContactPath);
      if (p.normalPngPath) {
        hd2dAssets.push({
          albedo: p.pngPath,
          normal: p.normalPngPath,
          ...(p.emissivePngPath ? { emissive: p.emissivePngPath } : {}),
          ...(p.specularPngPath ? { specular: p.specularPngPath } : {}),
          ...(p.hasEmissivePixels !== undefined ? { hasEmissivePixels: p.hasEmissivePixels } : {}),
          width: p.width,
          height: p.height,
          kind: target.kind,
          target: target.name,
        });
      }
      process.stdout.write(
        `[rpgmaker-weapons:${target.name}] ${basename(p.pngPath)} (${p.width}x${p.height}, ${p.count} 武器)\n`,
      );
    }
    recordWritten(res.jsonPath);
    for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    if (target.manifest || target.codegen) {
      const wEntries: ExportManifestEntry[] = res.pages.map((p) => ({
        name: basename(p.pngPath, ".png"),
        source: cfgSourceRel,
        image: basename(p.pngPath),
        ...(p.normalPngPath ? { normalImage: basename(p.normalPngPath) } : {}),
        ...(p.emissivePngPath ? { emissiveImage: basename(p.emissivePngPath) } : {}),
        ...(p.specularPngPath ? { specularImage: basename(p.specularPngPath) } : {}),
        data: formatManifestDataRel(target.out, res.jsonPath),
        size: [p.width, p.height],
        frameSize: res.cellSize,
        frames: 36,
        fps: 8,
        loop: false,
        tile: false,
        anchor: [Math.floor(res.cellSize[0] / 2), Math.floor(res.cellSize[1] / 2)],
      }));
      writeRpgManifestAndCodegen(target, wEntries, recordWritten);
    }
    return { writtenFiles, hd2dAssets };
  }

  if (target.kind === "rpgmaker-states" || target.kind === "rpgmaker-balloon") {
    const rowKind = target.kind === "rpgmaker-states" ? "states" : "balloon";
    const res = runRpgMakerRowAnimJob({
      kind: rowKind,
      name: target.atlas,
      outDir: target.out,
      ...(effReportDir ? { reportDir: effReportDir } : {}),
      noContact: effNoContact,
      baseDir: config.baseDir,
      configFilePath: config.configPath,
      entries: target.rowAnimEntries ?? [],
      ...(target.rowAnimCellSize !== undefined ? { cellSize: target.rowAnimCellSize } : {}),
      ...(target.minRows !== undefined ? { minRows: target.minRows } : {}),
      ...(target.scale !== undefined ? { scale: target.scale } : {}),
      ...(target.align ? { align: target.align } : {}),
      ...(target.basePngPath ? { basePngPath: target.basePngPath } : {}),
      ...(target.allowOverwriteBase ? { allowOverwriteBase: true } : {}),
      allVariants: target.allVariants,
      strict,
    });
    recordWritten(res.pngPath);
    recordWritten(res.jsonPath);
    recordWritten(res.contactDarkPath);
    recordWritten(res.contactLightPath);
    process.stdout.write(
      `[${target.kind}:${target.name}] ${basename(res.pngPath)} (${res.width}x${res.height}, cell=${res.cellSize}px, ${res.count}/${res.rows} 行)\n`,
    );
    for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    if (target.manifest || target.codegen) {
      const rowEntry: ExportManifestEntry = {
        name: res.name,
        source: cfgSourceRel,
        image: basename(res.pngPath),
        data: formatManifestDataRel(target.out, res.jsonPath),
        size: [res.width, res.height],
        frameSize: [res.cellSize, res.cellSize],
        frames: res.rows * 8,
        fps: 8,
        loop: true,
        tile: false,
        anchor: [Math.floor(res.cellSize / 2), Math.floor(res.cellSize / 2)],
      };
      writeRpgManifestAndCodegen(target, [rowEntry], recordWritten);
    }
    return { writtenFiles, hd2dAssets };
  }

  if (target.kind === "rpgmaker-enemies") {
    const res = runRpgMakerEnemiesJob({
      name: target.atlas,
      outDir: target.out,
      ...(effReportDir ? { reportDir: effReportDir } : {}),
      noContact: effNoContact,
      ...(effScreenWidth !== undefined ? { screenWidth: effScreenWidth } : {}),
      ...(effScreenHeight !== undefined ? { screenHeight: effScreenHeight } : {}),
      baseDir: config.baseDir,
      configFilePath: config.configPath,
      view: target.enemyView ?? "front",
      entries: target.enemyEntries ?? [],
      ...(target.scale !== undefined ? { scale: target.scale } : {}),
      ...(target.targetHeight !== undefined ? { targetHeight: target.targetHeight } : {}),
      ...(target.trim !== undefined ? { trim: target.trim } : {}),
      ...(target.padPx !== undefined ? { padPx: target.padPx } : {}),
      ...(target.flipX !== undefined ? { flipX: target.flipX } : {}),
      ...(target.shadow !== undefined ? { shadow: target.shadow } : {}),
      allVariants: target.allVariants,
      ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
      strict,
    });
    for (const e of res.enemies) {
      recordWritten(e.pngPath);
      recordWritten(e.normalPngPath);
      recordWritten(e.emissivePngPath);
      recordWritten(e.specularPngPath);
      recordWritten(e.hd2dContactPath);
      if (e.normalPngPath) {
        hd2dAssets.push({
          albedo: e.pngPath,
          normal: e.normalPngPath,
          ...(e.emissivePngPath ? { emissive: e.emissivePngPath } : {}),
          ...(e.specularPngPath ? { specular: e.specularPngPath } : {}),
          ...(e.hasEmissivePixels !== undefined ? { hasEmissivePixels: e.hasEmissivePixels } : {}),
          width: e.width,
          height: e.height,
          kind: target.kind,
          target: target.name,
        });
      }
    }
    recordWritten(res.jsonPath);
    recordWritten(res.contactDarkPath);
    recordWritten(res.contactLightPath);
    process.stdout.write(`[rpgmaker-enemies:${target.name}] ${res.enemies.length} 体 -> ${target.out} (${res.folder})\n`);
    for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    if (target.manifest || target.codegen) {
      const eEntries: ExportManifestEntry[] = res.enemies.map((e) => ({
        name: e.name,
        source: cfgSourceRel,
        image: basename(e.pngPath),
        ...(e.normalPngPath ? { normalImage: basename(e.normalPngPath) } : {}),
        ...(e.emissivePngPath ? { emissiveImage: basename(e.emissivePngPath) } : {}),
        ...(e.specularPngPath ? { specularImage: basename(e.specularPngPath) } : {}),
        data: formatManifestDataRel(target.out, res.jsonPath),
        size: [e.width, e.height],
        frameSize: [e.width, e.height],
        frames: 1,
        fps: 1,
        loop: false,
        tile: false,
        anchor: [Math.floor(e.width / 2), e.height],
      }));
      writeRpgManifestAndCodegen(target, eEntries, recordWritten);
    }
    return { writtenFiles, hd2dAssets };
  }

  if (target.kind === "rpgmaker-battleback" && target.battlebackConfig) {
    const res = runRpgMakerBattlebackJob({
      ...target.battlebackConfig,
      name: target.atlas,
      outDir: target.out,
      ...(effReportDir ? { reportDir: effReportDir } : {}),
      noContact: effNoContact,
      ...(effScreenWidth !== undefined ? { screenWidth: effScreenWidth } : {}),
      ...(effScreenHeight !== undefined ? { screenHeight: effScreenHeight } : {}),
      baseDir: config.baseDir,
      configFilePath: config.configPath,
      ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
      strict,
    });
    recordWritten(res.pngPath);
    recordWritten(res.normalPngPath);
    recordWritten(res.emissivePngPath);
    recordWritten(res.specularPngPath);
    recordWritten(res.jsonPath);
    recordWritten(res.contactDarkPath);
    recordWritten(res.contactLightPath);
    recordWritten(res.hd2dContactPath);
    if (res.normalPngPath) {
      hd2dAssets.push({
        albedo: res.pngPath,
        normal: res.normalPngPath,
        ...(res.emissivePngPath ? { emissive: res.emissivePngPath } : {}),
        ...(res.specularPngPath ? { specular: res.specularPngPath } : {}),
        ...(res.hasEmissivePixels !== undefined ? { hasEmissivePixels: res.hasEmissivePixels } : {}),
        width: res.width,
        height: res.height,
        kind: target.kind,
        target: target.name,
      });
    }
    process.stdout.write(
      `[rpgmaker-battleback:${target.name}] ${basename(res.pngPath)} (${res.width}x${res.height}, ${res.scale}x, fit=${res.fit}, ${res.folder})\n`,
    );
    for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
    if (target.manifest || target.codegen) {
      const bbEntry: ExportManifestEntry = {
        name: res.name,
        source: relative(config.baseDir, target.battlebackConfig.file).replace(/\\/g, "/"),
        image: basename(res.pngPath),
        ...(res.normalPngPath ? { normalImage: basename(res.normalPngPath) } : {}),
        ...(res.emissivePngPath ? { emissiveImage: basename(res.emissivePngPath) } : {}),
        ...(res.specularPngPath ? { specularImage: basename(res.specularPngPath) } : {}),
        data: formatManifestDataRel(target.out, res.jsonPath),
        size: [res.width, res.height],
        frameSize: [res.width, res.height],
        frames: 1,
        fps: 1,
        loop: false,
        tile: res.fit === "tile",
        anchor: [Math.floor(res.width / 2), Math.floor(res.height / 2)],
      };
      writeRpgManifestAndCodegen(target, [bbEntry], recordWritten);
    }
    return { writtenFiles, hd2dAssets };
  }

  return null;
}
