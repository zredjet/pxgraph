// R2: 色面単位の「パレット LUT 段照明」（Cluster-Level Palette LUT Step Lighting）。
// 純粋 TS・完全決定論。共有マスターパレット（2..255 色）× 光源ファミリ別整数 LUT により、
// 影の濁り・小色面分断・パレット色数爆発・外部エンジン乖離を同時解消する。

import { PixelBuffer } from "../render/buffer";
import { evalSceneTrack, SCENE_LIGHTING_PRESETS } from "./lighting";
import {
  buildCompiledLutTable,
  findNearestRgbIdx,
  quantizeBand,
  resolveDefaultFamilyForPreset,
  type SceneOwnershipBuffer,
} from "./lutTable";
import type {
  CompiledSceneLighting,
  ComposedSceneLutData,
  SceneLightingPreset,
} from "./types";

export {
  buildCompiledLutTable,
  createSceneOwnershipBuffer,
  resolveMasterLutPalette,
  snapBufferToMasterPalette,
  type CompiledLutRuntimeTable,
  type SceneOwnershipBuffer,
} from "./lutTable";

const TAU = Math.PI * 2;
const DEG2RAD = Math.PI / 180;
const DX4 = [1, -1, 0, 0] as const;
const DY4 = [0, 0, 1, -1] as const;

import type { ValueLutZoneBuffers } from "./valueDirector";

export interface SceneLutFrameInput {
  albedo: PixelBuffer;
  normal: PixelBuffer;
  emissive: PixelBuffer;
  specular: PixelBuffer;
  ownership: SceneOwnershipBuffer;
  t: number;
  cameraX: number;
  cameraY: number;
  /** E2: オプトインの空間バリューゾーン調律（未指定時は 0 バイト不変）。 */
  valueZone?: ValueLutZoneBuffers;
}

/**
 * 全フレーム一括で R2 色面単位パレット LUT 段照明を適用する（2 パスループ・ヒステリシス対応）。
 */
export function applySceneLutLightingFrames(
  frameInputs: readonly SceneLutFrameInput[],
  lighting: CompiledSceneLighting,
  opts: {
    presetOverride?: SceneLightingPreset;
    paletteOverride?: string | readonly string[];
    loop: boolean;
  },
): { frames: PixelBuffer[]; lutData: ComposedSceneLutData } {
  const rawLutCfg = lighting.lut!;
  const lutCfg =
    opts.paletteOverride !== undefined && opts.paletteOverride !== "snes" && opts.paletteOverride !== "rgb555"
      ? { ...rawLutCfg, palette: opts.paletteOverride }
      : rawLutCfg;
  const preset = opts.presetOverride ?? lighting.preset;
  const defaults = SCENE_LIGHTING_PRESETS[preset];
  const unlitList = frameInputs.map((fi) => fi.albedo);
  const lutTable = buildCompiledLutTable(lutCfg, unlitList);

  const pSize = lutTable.palette.length;
  const bandCount = lutTable.bands.length;
  const defaultFamilyIdx = resolveDefaultFamilyForPreset(preset, lutCfg, lutTable);
  const skyFamilyIdx =
    lutCfg.skyFamily && lutTable.familyIndexMap.has(lutCfg.skyFamily)
      ? lutTable.familyIndexMap.get(lutCfg.skyFamily)!
      : defaultFamilyIdx;

  const amb = lighting.ambient ?? defaults.ambient;
  const ambEnergy = amb[0] * 0.299 + amb[1] * 0.587 + amb[2] * 0.114;
  const rawSun = lighting.sunDir ?? defaults.sunDir;
  const sunLen = Math.hypot(rawSun[0], rawSun[1], rawSun[2]) || 1;
  const sdx = rawSun[0] / sunLen;
  const sdy = rawSun[1] / sunLen;
  const sdz = rawSun[2] / sunLen;
  const sunCol = lighting.sunColor ?? defaults.sunColor;
  const sunInt = lighting.sunIntensity ?? defaults.sunIntensity;
  const sunLuma = (sunCol[0] * 0.299 + sunCol[1] * 0.587 + sunCol[2] * 0.114) * sunInt;

  let prevOwnerFamily = new Map<string, number>();
  const passes = opts.loop && frameInputs.length > 1 ? 2 : 1;
  const famCount = lutTable.familyNames.length;

  let finalFrames: PixelBuffer[] = [];
  let indexedFrames: PixelBuffer[] = [];

  for (let pass = 0; pass < passes; pass++) {
    finalFrames = [];
    indexedFrames = [];

    for (let f = 0; f < frameInputs.length; f++) {
      const fin = frameInputs[f]!;
      const { albedo, normal, emissive, specular, ownership, t, cameraX, cameraY, valueZone } = fin;
      const w = albedo.width;
      const h = albedo.height;
      const total = w * h;

      // 1. アクティブ光源リスト（カメラ空間＋ファミリ番号解決）
      const activeLights = lighting.lights.map((lt) => {
        const wx = evalSceneTrack(lt.x, t) - cameraX;
        const wy = evalSceneTrack(lt.y, t) - cameraY;
        const flick =
          lt.flicker > 0
            ? 1 + Math.sin((t + lt.phase) * TAU * 2) * 0.55 * lt.flicker + Math.cos((t + lt.phase) * TAU * 3) * 0.45 * lt.flicker
            : 1;
        const effInt = Math.max(0, lt.intensity * defaults.lightBoost * flick);
        const hasCone = lt.cone !== undefined && lt.cone > 0 && lt.cone < 359;
        const angleRad = (lt.angle ? evalSceneTrack(lt.angle, t) : 0) * DEG2RAD;
        const halfConeRad = hasCone ? Math.max(2, Math.min(179, lt.cone! * 0.5)) * DEG2RAD : Math.PI;
        const soft = Math.max(0.05, Math.min(1, lt.softness ?? 0.35));
        const famIdx =
          lt.family && lutTable.familyIndexMap.has(lt.family)
            ? lutTable.familyIndexMap.get(lt.family)!
            : defaultFamilyIdx;
        return {
          x: wx,
          y: wy,
          z: lt.z,
          radius: Math.max(1, lt.radius),
          intensity: effInt,
          luma: (lt.color[0] * 0.299 + lt.color[1] * 0.587 + lt.color[2] * 0.114) / 255,
          hasCone,
          dirX: Math.cos(angleRad),
          dirY: Math.sin(angleRad),
          outerCos: Math.cos(halfConeRad),
          innerCos: Math.cos(halfConeRad * Math.max(0.05, 1 - soft)),
          famIdx,
        };
      });

      // 2. マスターパレット索引化＋画素別光量・全ファミリ寄与算出
      const baseIdxArr = new Uint8Array(total);
      const pxEnergy = new Float32Array(total);
      const pxDomFam = new Uint8Array(total);
      const pxDomWeight = new Float32Array(total);
      const pxFamScores = new Float32Array(total * famCount);
      const famScores = new Float32Array(famCount);

      const probeCfg = lutCfg.bounceProbe;
      const probeEnabled = Boolean(probeCfg?.enabled && probeCfg.strength > 0.001 && probeCfg.maxStepShift > 0);
      const probeCell = Math.max(4, probeCfg?.cellSize ?? 8);
      const probeSum = new Map<string, { e: number; n: number }>();

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          const p4 = idx * 4;
          if (albedo.rgba[p4 + 3]! === 0) continue;

          const bIdx = findNearestRgbIdx(albedo.rgba[p4]!, albedo.rgba[p4 + 1]!, albedo.rgba[p4 + 2]!, lutTable.palette);
          baseIdxArr[idx] = bIdx;

          const na = normal.rgba[p4 + 3]!;
          if (na === 0) {
            pxEnergy[idx] = Math.max(0, Math.min(1, ambEnergy * 0.9 + 0.15));
            pxDomFam[idx] = skyFamilyIdx;
            pxDomWeight[idx] = 1;
            pxFamScores[idx * famCount + skyFamilyIdx] = 1;
            continue;
          }

          const nx = normal.rgba[p4]! / 127.5 - 1;
          const ny = -(normal.rgba[p4 + 1]! / 127.5 - 1);
          const nz = Math.max(0.05, normal.rgba[p4 + 2]! / 127.5 - 1);
          const nLen = Math.hypot(nx, ny, nz) || 1;
          const nnx = nx / nLen;
          const nny = ny / nLen;
          const nnz = nz / nLen;

          famScores.fill(0);
          const sunDot = Math.max(0, nnx * sdx + nny * sdy + nnz * sdz);
          const baseLight = ambEnergy * 0.72 + (0.35 + 0.65 * sunDot) * sunLuma;
          let totalE = baseLight;
          famScores[defaultFamilyIdx] = baseLight;

          const specStr = specular.rgba[p4 + 3]! > 0 ? specular.rgba[p4]! / 255 : 0.1;

          for (let li = 0; li < activeLights.length; li++) {
            const lt = activeLights[li]!;
            const dx = lt.x - x;
            const dy = lt.y - y;
            const dist2D = Math.hypot(dx, dy);
            if (dist2D >= lt.radius) continue;
            let coneMask = 1;
            if (lt.hasCone && dist2D >= 1.2) {
              const cosAng = ((-dx) * lt.dirX + (-dy) * lt.dirY) / dist2D;
              if (cosAng <= lt.outerCos) continue;
              if (cosAng < lt.innerCos) {
                const u = (cosAng - lt.outerCos) / Math.max(1e-5, lt.innerCos - lt.outerCos);
                coneMask = u * u * (3 - 2 * u);
              }
            }
            const att = 1 - dist2D / lt.radius;
            const falloff = att * att * lt.intensity * coneMask;
            const d3 = Math.hypot(dx, dy, lt.z) || 1;
            const ndl = lutCfg.normalSplit ? Math.max(0, (nnx * dx + nny * dy + nnz * lt.z) / d3) : 0.7;
            const contrib = (0.28 + 0.72 * ndl) * falloff * Math.max(0.35, lt.luma);
            const specAdd = specStr > 0.25 && ndl > 0.5 ? (ndl - 0.5) * specStr * falloff * 0.4 : 0;
            totalE += contrib + specAdd;
            famScores[lt.famIdx] = famScores[lt.famIdx]! + contrib * 1.35;
          }

          let bestF = defaultFamilyIdx;
          let bestW = -1;
          const baseOff = idx * famCount;
          for (let fi = 0; fi < famCount; fi++) {
            const sc = famScores[fi]!;
            pxFamScores[baseOff + fi] = sc;
            if (sc > bestW) {
              bestW = sc;
              bestF = fi;
            }
          }
          pxEnergy[idx] = totalE;
          pxDomFam[idx] = bestF;
          pxDomWeight[idx] = bestW;

          if (probeEnabled && ownership.isEntityMask[idx]! === 0) {
            const wx = Math.floor((x + cameraX) / probeCell);
            const wy = Math.floor((y + cameraY) / probeCell);
            const pk = `${wx},${wy}`;
            const cur = probeSum.get(pk);
            if (cur) {
              cur.e += totalE;
              cur.n++;
            } else {
              probeSum.set(pk, { e: totalE, n: 1 });
            }
          }
        }
      }

      // 3. 色面単位クラスタ検出 & wholeShiftMax 一体移動（フレーム内ヒステリシス読み取り専用化・bounceProbe 一体適用）
      const out = new PixelBuffer(w, h);
      const idxBuf = new PixelBuffer(w, h);
      const visited = new Uint8Array(total);
      const queue = new Int32Array(total);
      const resolvedBand = new Uint8Array(total);
      const resolvedFam = new Uint8Array(total);
      const wholeMax = Math.max(0, lutCfg.wholeShiftMax);
      const curOwnerVotes = new Map<string, Int32Array>();
      const recordOwnerVote = (key: string, fam: number, count: number): void => {
        let arr = curOwnerVotes.get(key);
        if (!arr) {
          arr = new Int32Array(famCount);
          curOwnerVotes.set(key, arr);
        }
        arr[fam] = arr[fam]! + count;
      };

      const sampleBounceShift = (x: number, y: number): number => {
        if (!probeEnabled || !probeCfg) return 0;
        const wx = Math.floor((x + cameraX) / probeCell);
        const wy = Math.floor((y + cameraY) / probeCell);
        const cell = probeSum.get(`${wx},${wy}`);
        if (!cell || cell.n <= 0) return 0;
        const avgBounce = (cell.e / cell.n) * probeCfg.strength;
        if (avgBounce <= 0.35) return 0;
        return Math.min(probeCfg.maxStepShift, Math.round(avgBounce * probeCfg.maxStepShift));
      };

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const start = y * w + x;
          if (visited[start] || albedo.rgba[start * 4 + 3]! === 0) continue;

          const own = ownership.ownerId[start]!;
          const part = ownership.scenePartId[start]!;
          const bIdx = baseIdxArr[start]!;
          const isSky = normal.rgba[start * 4 + 3]! === 0;
          const vZone = valueZone && ownership.isEntityMask[start]! === 0 ? valueZone.zoneId[start]! : 0;

          let qh = 0;
          let qt = 0;
          queue[qt++] = start;
          visited[start] = 1;
          const members: number[] = [];
          while (qh < qt) {
            const cur = queue[qh++]!;
            members.push(cur);
            const cx = cur % w;
            const cy = (cur - cx) / w;
            for (let d = 0; d < 4; d++) {
              const nx = cx + DX4[d]!;
              const ny = cy + DY4[d]!;
              if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
              const ni = ny * w + nx;
              if (visited[ni] || albedo.rgba[ni * 4 + 3]! === 0) continue;
              if (
                ownership.ownerId[ni]! !== own ||
                ownership.scenePartId[ni]! !== part ||
                baseIdxArr[ni]! !== bIdx ||
                (normal.rgba[ni * 4 + 3]! === 0) !== isSky ||
                (valueZone && ownership.isEntityMask[ni]! === 0 ? valueZone.zoneId[ni]! : 0) !== vZone
              ) {
                continue;
              }
              visited[ni] = 1;
              queue[qt++] = ni;
            }
          }

          const ownerKey = `${own}:${part}`;
          const prevFam = prevOwnerFamily.get(ownerKey);

          if (!isSky && wholeMax > 0 && members.length <= wholeMax) {
            let eSum = 0;
            const famVotes = new Float32Array(famCount);
            let shadowedCount = 0;
            let bounceShiftSum = 0;
            let bounceEligible = 0;
            for (const mi of members) {
              eSum += pxEnergy[mi]!;
              const bOff = mi * famCount;
              for (let fi = 0; fi < famCount; fi++) {
                famVotes[fi] = famVotes[fi]! + pxFamScores[bOff + fi]!;
              }
              if (ownership.shadowMask[mi]! > 0) shadowedCount++;
              if (probeEnabled && ownership.isEntityMask[mi]! > 0 && ownership.excludeBounceMask[mi]! === 0) {
                const mx = mi % w;
                const my = (mi - mx) / w;
                bounceShiftSum += sampleBounceShift(mx, my);
                bounceEligible++;
              }
            }
            const avgE = eSum / members.length;
            let bestF = defaultFamilyIdx;
            let bestV = -1;
            for (let fi = 0; fi < famCount; fi++) {
              if (famVotes[fi]! > bestV) {
                bestV = famVotes[fi]!;
                bestF = fi;
              }
            }
            if (prevFam !== undefined && prevFam !== bestF) {
              const prevV = famVotes[prevFam] ?? 0;
              if (prevV > 0 && bestV - prevV < lutCfg.familyHysteresis * members.length) bestF = prevFam;
            }
            let band = quantizeBand(avgE, lutTable.bands);
            if (shadowedCount * 2 >= members.length) band = Math.max(0, band - 1);
            if (bounceEligible > 0 && bounceShiftSum > 0) {
              const clusterShift = Math.round(bounceShiftSum / bounceEligible);
              band = Math.min(bandCount - 1, band + clusterShift);
            }
            const naturalFam = bestF;
            if (valueZone && vZone > 0) {
              const zOff = valueZone.bandOffset[start]!;
              if (zOff !== 0) band = Math.max(0, Math.min(bandCount - 1, band + zOff));
              const zFam = valueZone.familyOverride[start]!;
              if (zFam >= 0 && zFam < famCount) bestF = zFam;
            }
            for (const mi of members) {
              resolvedBand[mi] = band;
              resolvedFam[mi] = bestF;
            }
            // ヒステリシス投票はゾーン強制上書き前の自然照明ファミリで記録し、ゾーン外への滲みを防止
            recordOwnerVote(ownerKey, naturalFam, members.length);
          } else {
            for (const mi of members) {
              let fam = pxDomFam[mi]!;
              if (prevFam !== undefined && fam !== prevFam) {
                const prevScore = pxFamScores[mi * famCount + prevFam]!;
                if (prevScore > 0 && pxDomWeight[mi]! - prevScore < lutCfg.familyHysteresis) {
                  fam = prevFam;
                }
              }
              let band = quantizeBand(pxEnergy[mi]!, lutTable.bands);
              if (ownership.shadowMask[mi]! > 0) band = Math.max(0, band - 1);
              if (probeEnabled && ownership.isEntityMask[mi]! > 0 && ownership.excludeBounceMask[mi]! === 0) {
                const mx = mi % w;
                const my = (mi - mx) / w;
                band = Math.min(bandCount - 1, band + sampleBounceShift(mx, my));
              }
              const naturalFam = fam;
              if (valueZone && ownership.isEntityMask[mi]! === 0 && valueZone.zoneId[mi]! > 0) {
                const zOff = valueZone.bandOffset[mi]!;
                if (zOff !== 0) band = Math.max(0, Math.min(bandCount - 1, band + zOff));
                const zFam = valueZone.familyOverride[mi]!;
                if (zFam >= 0 && zFam < famCount) fam = zFam;
              }
              resolvedBand[mi] = band;
              resolvedFam[mi] = fam;
              if (!isSky) recordOwnerVote(ownerKey, naturalFam, 1);
            }
          }
        }
      }

      // 次フレーム用の支配ファミリをフレーム末尾で一括確定（フレーム内走査順依存を根絶）
      const nextOwnerFamily = new Map<string, number>();
      for (const [key, votes] of curOwnerVotes) {
        let domF = defaultFamilyIdx;
        let domC = -1;
        for (let fi = 0; fi < famCount; fi++) {
          if (votes[fi]! > domC) {
            domC = votes[fi]!;
            domF = fi;
          }
        }
        nextOwnerFamily.set(key, domF);
      }
      prevOwnerFamily = nextOwnerFamily;

      // 4. LUT 確定描画 + 索引バッファ出力（自発光は G=255 アイデンティティ行へエンコードしランタイム 1px 一致）
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          const p4 = idx * 4;
          const a = albedo.rgba[p4 + 3]!;
          if (a === 0) continue;

          const bIdx = baseIdxArr[idx]!;
          const fam = resolvedFam[idx]!;
          const band = resolvedBand[idx]!;
          const emA = emissive.rgba[p4 + 3]!;
          const emMax = emA > 32 ? Math.max(emissive.rgba[p4]!, emissive.rgba[p4 + 1]!, emissive.rgba[p4 + 2]!) : 0;

          let outPalIdx: number;
          let idxR = bIdx;
          let idxG = fam;
          let idxB = band;
          if (emMax > 12) {
            outPalIdx = findNearestRgbIdx(emissive.rgba[p4]!, emissive.rgba[p4 + 1]!, emissive.rgba[p4 + 2]!, lutTable.palette);
            idxR = outPalIdx;
            idxG = 255; // アイデンティティ行センチネル（runtime で familyOverride / bandOffset の影響を受けない）
            idxB = bandCount - 1;
          } else {
            outPalIdx = lutTable.table[(fam * pSize + bIdx) * bandCount + band]!;
          }

          const outCol = lutTable.palette[outPalIdx]!;
          out.rgba[p4] = outCol[0];
          out.rgba[p4 + 1] = outCol[1];
          out.rgba[p4 + 2] = outCol[2];
          out.rgba[p4 + 3] = 255;
          out.emissiveMap[idx] = emA > 0 ? Math.max(emissive.rgba[p4]!, emissive.rgba[p4 + 1]!, emissive.rgba[p4 + 2]!) : 0;

          idxBuf.rgba[p4] = idxR;
          idxBuf.rgba[p4 + 1] = idxG;
          idxBuf.rgba[p4 + 2] = idxB;
          idxBuf.rgba[p4 + 3] = 255;
        }
      }

      finalFrames.push(out);
      indexedFrames.push(idxBuf);
    }
  }

  return {
    frames: finalFrames,
    lutData: {
      palette: lutTable.palette,
      paletteHex: lutTable.paletteHex,
      families: lutTable.familyNames,
      bands: lutTable.bands,
      lutTexture: lutTable.lutTexture,
      indexedFrames,
    },
  };
}
