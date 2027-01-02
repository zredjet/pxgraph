// E2 / E3 / E4 シーン統合オーケストレータ。
// compose.ts のサイズ上限を守りつつ、valueDirector / macroBrush / arrivalWaves / harmony の
// コンパイル・背景合成順・前景 LOD・輪郭クラス合成・実マルチステップ歩行 0px ちらつき監査を一か所で管理する。

import type { CompileIssueFn } from "../graph/compile/constants";
import { compileHarmonySection } from "../graph/compile/harmony";
import type { CompiledHarmonyConfig } from "../graph/harmony-types";
import type { Issue, JsonObject, Rgba } from "../graph/types";
import { PixelBuffer } from "../render/buffer";
import {
  applyArrivalWaveTerrainBands,
  renderArrivalIsochroneVisual,
} from "./arrivalWave";
import { compileSceneArrivalWaves, compileSceneMacroBrush } from "./compile-macro";
import { compileSceneValueDirector } from "./compile-value-director";
import { applySceneMacroBrush, type MacroBrushApplyResult } from "./macroBrush";
import type {
  ArrivalWaveEntitySchedule,
  CompiledArrivalWave,
  CompiledMacroBrush,
  MacroAuditResult,
} from "./macro-types";
import type {
  CompiledScene,
  CompiledSceneForeground,
  ComposeSceneOptions,
  ComposedSceneResult,
  ResolvedTilemapLayer,
  SceneAssetLoader,
} from "./types";
import { evaluateWalkShimmerAudit } from "./valueAudit";
import {
  applyBackgroundValueTuning,
  applyDiscreteEntityOutline,
  applyForegroundValueLod,
  applyTilemapDetailLod,
  evaluateValueDirectorAudit,
  type ValueLutZoneBuffers,
} from "./valueDirector";
import type {
  CompiledValueDirector,
  ValueDirectorAuditResult,
  ValueDirectorRole,
} from "./value-types";

export { evaluateWalkShimmerAudit };

/** タイルマップ描画時に最前面不透明画素のタイルマップ番号を tileOwnerMap へ記録する。 */
export function stampTileOwnerMap(
  tileOwnerMap: Int16Array,
  sceneW: number,
  sceneH: number,
  srcA: PixelBuffer,
  sx0: number,
  sy0: number,
  sw: number,
  sh: number,
  dx0: number,
  dy0: number,
  tmIdx: number,
): void {
  for (let ly = 0; ly < sh; ly++) {
    const ty = dy0 + ly;
    if (ty < 0 || ty >= sceneH) continue;
    const sy = sy0 + ly;
    if (sy < 0 || sy >= srcA.height) continue;
    for (let lx = 0; lx < sw; lx++) {
      const tx = dx0 + lx;
      if (tx < 0 || tx >= sceneW) continue;
      const sx = sx0 + lx;
      if (sx < 0 || sx >= srcA.width) continue;
      if (srcA.rgba[(sy * srcA.width + sx) * 4 + 3]! > 0) {
        tileOwnerMap[ty * sceneW + tx] = tmIdx;
      }
    }
  }
}

/** エンティティ描画順に frameOutlineClass を更新し、前面の不透明非輪郭画素が背面の輪郭クラスを隠すよう同期する。 */
export function compositeEntityOutlineClass(
  dstClass: PixelBuffer,
  srcA: PixelBuffer,
  srcClass: PixelBuffer | undefined,
  dx: number,
  dy: number,
  flipX: boolean,
): void {
  const dw = dstClass.width;
  const dh = dstClass.height;
  const sw = srcA.width;
  const sh = srcA.height;
  for (let ly = 0; ly < sh; ly++) {
    const ty = dy + ly;
    if (ty < 0 || ty >= dh) continue;
    for (let lx = 0; lx < sw; lx++) {
      const tx = dx + lx;
      if (tx < 0 || tx >= dw) continue;
      const sx = flipX ? sw - 1 - lx : lx;
      const s4 = (ly * sw + sx) * 4;
      const d4 = (ty * dw + tx) * 4;
      if (srcClass && srcClass.rgba[s4 + 3]! > 0) {
        dstClass.rgba[d4] = srcClass.rgba[s4]!;
        dstClass.rgba[d4 + 1] = srcClass.rgba[s4 + 1]!;
        dstClass.rgba[d4 + 2] = srcClass.rgba[s4 + 2]!;
        dstClass.rgba[d4 + 3] = 255;
      } else if (srcA.rgba[s4 + 3]! >= 128) {
        dstClass.rgba[d4] = 0;
        dstClass.rgba[d4 + 1] = 0;
        dstClass.rgba[d4 + 2] = 0;
        dstClass.rgba[d4 + 3] = 0;
      }
    }
  }
}

/** フレーム 0 のエンティティ所有権マスクへ不透明画素を記録する（valueAudit のエンティティ/背景分離用）。 */
export function stampEntityOwnerMask(
  ownerMask: Int16Array,
  sceneW: number,
  sceneH: number,
  srcA: PixelBuffer,
  dx: number,
  dy: number,
  flipX: boolean,
  boxIdx: number,
): void {
  const sw = srcA.width;
  const sh = srcA.height;
  for (let ly = 0; ly < sh; ly++) {
    const ty = dy + ly;
    if (ty < 0 || ty >= sceneH) continue;
    for (let lx = 0; lx < sw; lx++) {
      const tx = dx + lx;
      if (tx < 0 || tx >= sceneW) continue;
      const sx = flipX ? sw - 1 - lx : lx;
      if (srcA.rgba[(ly * sw + sx) * 4 + 3]! > 0) {
        ownerMask[ty * sceneW + tx] = boxIdx;
      }
    }
  }
}

/** RGB / LUT 両経路で共有する前景パララックス・フレーミング層ブリット（valueDirector foreground LOD + silhouetteTint + repeatX）。 */
export function blitSceneForegroundLayers(
  finalFrame: PixelBuffer,
  normal: PixelBuffer,
  emissive: PixelBuffer,
  specular: PixelBuffer,
  foregroundCaches: ReadonlyArray<{ fg: CompiledSceneForeground; cache: { asset: { render: { frames: readonly PixelBuffer[] } } } | null }>,
  f: number,
  camX: number,
  camY: number,
  blitFn: (
    dstA: PixelBuffer,
    dstN: PixelBuffer,
    dstE: PixelBuffer,
    dstS: PixelBuffer,
    srcA: PixelBuffer,
    srcN: PixelBuffer | null,
    srcE: PixelBuffer | null,
    srcS: PixelBuffer | null,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    flipX: boolean,
  ) => void,
  valueDirector?: CompiledValueDirector,
  tileSize = 16,
): void {
  const width = finalFrame.width;
  for (const fgItem of foregroundCaches) {
    if (!fgItem.cache) continue;
    const fg = fgItem.fg;
    const frames = fgItem.cache.asset.render.frames;
    const af = ((f + fg.frameOffset) % frames.length + frames.length) % frames.length;
    const rawBuf = frames[af]!;
    let srcA = valueDirector?.enabled ? applyForegroundValueLod(rawBuf, valueDirector, tileSize) : rawBuf;
    if (fg.silhouetteColor && fg.silhouetteStrength > 0.001) {
      const tinted = srcA.clone();
      const st = fg.silhouetteStrength;
      const sr = fg.silhouetteColor[0];
      const sg = fg.silhouetteColor[1];
      const sb = fg.silhouetteColor[2];
      for (let i = 0; i < tinted.rgba.length; i += 4) {
        if (tinted.rgba[i + 3]! === 0) continue;
        tinted.rgba[i] = Math.round(tinted.rgba[i]! * (1 - st) + sr * st);
        tinted.rgba[i + 1] = Math.round(tinted.rgba[i + 1]! * (1 - st) + sg * st);
        tinted.rgba[i + 2] = Math.round(tinted.rgba[i + 2]! * (1 - st) + sb * st);
      }
      srcA = tinted;
    }
    const fw = srcA.width;
    const fh = srcA.height;
    const shiftX = Math.round(camX * fg.scrollSpeed);
    const shiftY = Math.round(camY * Math.min(1, fg.scrollSpeed * 0.5));
    if (fg.repeatX) {
      const offX = (((shiftX - fg.x) % fw) + fw) % fw;
      for (let rx = -offX; rx < width; rx += fw) {
        blitFn(finalFrame, normal, emissive, specular, srcA, null, null, null, 0, 0, fw, fh, rx, fg.y - shiftY, fg.flipX);
      }
    } else {
      blitFn(finalFrame, normal, emissive, specular, srcA, null, null, null, 0, 0, fw, fh, fg.x - shiftX, fg.y - shiftY, fg.flipX);
    }
  }
}

export function buildEntityOutlineOverrides(
  scene: CompiledScene,
  drawList: ReadonlyArray<{
    id: string;
    order: number;
    dx: number;
    dy: number;
    af: number;
    cache: {
      asset: { width: number; height: number; render: { frames: readonly PixelBuffer[] } };
      normals: readonly PixelBuffer[];
      emissives: readonly PixelBuffer[];
      speculars: readonly PixelBuffer[];
    };
  }>,
  camX: number,
  camY: number,
): Map<number, { albedo: PixelBuffer; normal: PixelBuffer; emissive: PixelBuffer; specular: PixelBuffer; outlineClass?: PixelBuffer }> {
  const map = new Map<
    number,
    { albedo: PixelBuffer; normal: PixelBuffer; emissive: PixelBuffer; specular: PixelBuffer; outlineClass?: PixelBuffer }
  >();
  if (!scene.valueDirector?.enabled || !scene.valueDirector.outlinePolicy) return map;
  const centers = drawList.map((d) => ({
    id: d.id,
    wx: d.dx + camX + Math.floor(d.cache.asset.width / 2),
    wy: d.dy + camY + Math.floor(d.cache.asset.height / 2),
  }));
  for (const d of drawList) {
    map.set(
      d.order,
      resolveEntityOutlineOverride(
        scene,
        d.cache.asset.render.frames[d.af]!,
        d.cache.normals[d.af]!,
        d.cache.emissives[d.af]!,
        d.cache.speculars[d.af]!,
        d.id,
        d.dx,
        d.dy,
        camX,
        camY,
        centers,
      ),
    );
  }
  return map;
}

export function resolveEntityOutlineOverride(
  scene: CompiledScene,
  srcA: PixelBuffer,
  srcN: PixelBuffer,
  srcE: PixelBuffer,
  srcS: PixelBuffer,
  entityId: string,
  dx: number,
  dy: number,
  camX: number,
  camY: number,
  centers: ReadonlyArray<{ id: string; wx: number; wy: number }> | undefined,
): { albedo: PixelBuffer; normal: PixelBuffer; emissive: PixelBuffer; specular: PixelBuffer; outlineClass?: PixelBuffer } {
  if (!scene.valueDirector?.enabled || !scene.valueDirector.outlinePolicy || !centers) {
    return { albedo: srcA, normal: srcN, emissive: srcE, specular: srcS };
  }
  return applyDiscreteEntityOutline(
    srcA,
    srcN,
    srcE,
    srcS,
    entityId,
    dx + camX + Math.floor(srcA.width / 2),
    dy + camY + Math.floor(srcA.height / 2),
    centers,
    scene.valueDirector,
    scene.canvas.tileSize,
  );
}

export interface SceneDirectorCompiledSections {
  valueDirector?: CompiledValueDirector;
  macroBrush?: CompiledMacroBrush;
  arrivalWaves?: readonly CompiledArrivalWave[];
  harmony?: CompiledHarmonyConfig;
}

export function compileSceneDirectorSections(
  root: JsonObject,
  entityIds: ReadonlySet<string>,
  tilemapNames: ReadonlySet<string>,
  frames: number,
  error: CompileIssueFn,
): SceneDirectorCompiledSections {
  const valueDirector = compileSceneValueDirector(root.valueDirector, entityIds, error);
  const macroBrush = compileSceneMacroBrush(root.macroBrush, tilemapNames, error);
  const arrivalWaves = compileSceneArrivalWaves(root.arrivalWaves, macroBrush, entityIds, frames, error);
  const harmony = compileHarmonySection(
    root.harmony,
    { mode: "scene", frames, entityIds, tilemapNames },
    error,
  );
  return {
    ...(valueDirector ? { valueDirector } : {}),
    ...(macroBrush ? { macroBrush } : {}),
    ...(arrivalWaves ? { arrivalWaves } : {}),
    ...(harmony ? { harmony } : {}),
  };
}

export interface BackgroundDirectorFrameResult {
  lodModifiedPixels: number;
  valueZone?: ValueLutZoneBuffers;
  macroResult?: MacroBrushApplyResult;
}

/**
 * 確定順序で背景ディレクター層を実行する:
 * 1. valueDirector tilemap detailLod（ワールド固定）
 * 2. macroBrush 形成履歴（ワールド R_max 局所・タイルマップ所有権厳密参照）
 * 3. valueDirector OKLCH / LUT ゾーン調律（空・自発光保護）
 * 4. arrivalWaves 地形通過帯（符号付き距離・空・自発光保護）
 */
export function applySceneBackgroundDirectors(
  scene: CompiledScene,
  albedo: PixelBuffer,
  normal: PixelBuffer,
  specular: PixelBuffer,
  emissive: PixelBuffer,
  resolvedTilemaps: readonly ResolvedTilemapLayer[],
  frameIndex: number,
  frameCount: number,
  camX: number,
  camY: number,
  isLutMode: boolean,
  lutFamilyNames: readonly string[] | undefined,
  lutFamilyTints: ReadonlyMap<string, Rgba> | undefined,
  issues: Issue[],
  tileOwnerMap?: Int16Array,
  captureMacroAudit = false,
): BackgroundDirectorFrameResult {
  const tileSize = scene.canvas.tileSize;
  let lodModifiedPixels = 0;
  if (scene.valueDirector?.enabled) {
    lodModifiedPixels = applyTilemapDetailLod(
      albedo,
      normal,
      specular,
      emissive,
      scene.valueDirector,
      camX,
      camY,
      tileSize,
    );
  }

  let macroResult: MacroBrushApplyResult | undefined;
  if (scene.macroBrush) {
    macroResult = applySceneMacroBrush(
      albedo,
      normal,
      emissive,
      resolvedTilemaps,
      scene.macroBrush,
      camX,
      camY,
      tileSize,
      frameIndex === 0 ? issues : [],
      tileOwnerMap,
      captureMacroAudit && frameIndex === 0,
    );
  }

  let valueZone: ValueLutZoneBuffers | undefined;
  if (scene.valueDirector?.enabled) {
    valueZone = applyBackgroundValueTuning(
      albedo,
      normal,
      emissive,
      scene.valueDirector,
      camX,
      camY,
      tileSize,
      isLutMode,
      lutFamilyNames,
      lutFamilyTints,
    );
  }

  if (scene.arrivalWaves && scene.arrivalWaves.length > 0) {
    applyArrivalWaveTerrainBands(
      albedo,
      normal,
      emissive,
      scene.arrivalWaves,
      scene.macroBrush,
      frameIndex,
      frameCount,
      scene.canvas.loop,
      camX,
      camY,
    );
  }

  return {
    lodModifiedPixels,
    ...(valueZone ? { valueZone } : {}),
    ...(macroResult ? { macroResult } : {}),
  };
}

export function finalizeSceneDirectorAudits(params: {
  scene: CompiledScene;
  frames: readonly PixelBuffer[];
  cam0X: number;
  cam0Y: number;
  captureValueAudit: boolean;
  captureMacroAudit: boolean;
  skipWalkShimmerAudit: boolean;
  lodModifiedPixels: number;
  staticBgFrame0?: PixelBuffer;
  entityBoxes0: ReadonlyArray<{ id: string; role: ValueDirectorRole; dx: number; dy: number; w: number; h: number }>;
  entityOwnerMask0?: Int16Array;
  terrainMask0?: Uint8Array;
  outlineClassFrames?: PixelBuffer[];
  macroResult0?: MacroBrushApplyResult;
  waveSchedules: readonly ArrivalWaveEntitySchedule[];
  loadAsset: SceneAssetLoader;
  baseOptions: ComposeSceneOptions | undefined;
  composeFn: (scene: CompiledScene, loadAsset: SceneAssetLoader, options?: ComposeSceneOptions) => ComposedSceneResult;
  issues: Issue[];
}): { valueAudit?: ValueDirectorAuditResult; macroAudit?: MacroAuditResult } {
  const { scene, frames, cam0X, cam0Y, issues } = params;
  let valueAudit: ValueDirectorAuditResult | undefined;
  if (scene.valueDirector?.enabled && params.captureValueAudit) {
    const walkShimmer =
      !params.skipWalkShimmerAudit && params.staticBgFrame0 && frames[0]
        ? evaluateWalkShimmerAudit(
            scene,
            params.staticBgFrame0,
            frames[0],
            params.entityBoxes0,
            params.loadAsset,
            params.baseOptions,
            params.composeFn,
          )
        : undefined;
    valueAudit = evaluateValueDirectorAudit(
      frames,
      scene.valueDirector,
      params.entityBoxes0,
      cam0X,
      cam0Y,
      scene.canvas.tileSize,
      params.lodModifiedPixels,
      walkShimmer,
      params.outlineClassFrames,
      issues,
      params.entityOwnerMask0,
      params.terrainMask0,
    );
  }

  let macroAudit: MacroAuditResult | undefined;
  if (params.captureMacroAudit && (scene.macroBrush || (scene.arrivalWaves && scene.arrivalWaves.length > 0))) {
    const m0 = params.macroResult0;
    const isochrone =
      scene.arrivalWaves && scene.arrivalWaves.length > 0
        ? renderArrivalIsochroneVisual(
            scene.canvas.width,
            scene.canvas.height,
            scene.arrivalWaves,
            scene.macroBrush,
            cam0X,
            cam0Y,
          )
        : undefined;
    macroAudit = {
      maxRadiusPx: (scene.macroBrush?.maxRadiusTiles ?? 0) * scene.canvas.tileSize,
      sparseChangedPixels: m0?.sparseChangedPixels ?? 0,
      sparseChangedCells: m0?.sparseChangedCells ?? 0,
      chunkHashes: m0?.chunkHashes ?? {},
      dirtyChunks: m0?.dirtyChunks ?? [],
      waveSchedules: params.waveSchedules,
      sparseOverlay: m0?.sparseOverlay ?? new PixelBuffer(scene.canvas.width, scene.canvas.height),
      causeMapVisual: m0?.causeMapVisual ?? new PixelBuffer(scene.canvas.width, scene.canvas.height),
      ...(isochrone ? { isochroneVisual: isochrone } : {}),
    };
  }

  return {
    ...(valueAudit ? { valueAudit } : {}),
    ...(macroAudit ? { macroAudit } : {}),
  };
}
