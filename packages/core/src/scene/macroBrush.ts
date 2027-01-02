// E3: 形成履歴を持つ広域大筆背景（Macro Terrain History Engine）。
// 各タイルマップ層ごとのピクセル整合 R_max 打ち切り BFS、"<tilemap>:<cx>,<cy>" ハロー＋全設定ハッシュ、
// 欠損凍結チャンク検知、およびスパース差分出力を提供する。

import { darkenColor, mixColor } from "../graph/color";
import { hashInts } from "../graph/hash";
import type { Issue, Rgba } from "../graph/types";
import { PixelBuffer } from "../render/buffer";
import type {
  CompiledMacroBrush,
  CompiledMacroGuide,
  MacroDirtyChunk,
} from "./macro-types";
import type { ResolvedTilemapLayer } from "./types";

const CAUSE_COLORS: readonly Rgba[] = [
  [0, 0, 0, 0],
  [214, 152, 86, 255],
  [76, 166, 232, 255],
  [184, 146, 108, 255],
  [92, 198, 114, 255],
  [214, 118, 212, 255],
];

const MAX_LAYER_GRID_CELLS = 4_000_000;

function hashToUnit(h: number): number {
  return (h >>> 0) / 4294967296;
}

function fnv1aHex(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** 点 (wx, wy) から折れ線ガイドまでの最短ユークリッド距離と、ガイド始点からの投影距離を返す。 */
export function pointToPolylineDistance(
  wx: number,
  wy: number,
  pts: readonly (readonly [number, number])[],
): { dist: number; along: number; totalLen: number } {
  let bestDist = Infinity;
  let bestAlong = 0;
  let accLen = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i]!;
    const [bx, by] = pts[i + 1]!;
    const dx = bx - ax;
    const dy = by - ay;
    const segLen2 = dx * dx + dy * dy;
    const segLen = Math.sqrt(segLen2);
    const t = segLen2 > 0 ? Math.max(0, Math.min(1, ((wx - ax) * dx + (wy - ay) * dy) / segLen2)) : 0;
    const px = ax + dx * t;
    const py = ay + dy * t;
    const d = Math.hypot(wx - px, wy - py);
    if (d < bestDist) {
      bestDist = d;
      bestAlong = accLen + segLen * t;
    }
    accLen += segLen;
  }
  return { dist: bestDist, along: bestAlong, totalLen: accLen };
}

interface LayerTileGrid {
  readonly name: string;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly pad: number;
  readonly cols: number;
  readonly rows: number;
  readonly occ: Uint8Array;
  readonly distToEdge: Uint8Array;
  readonly dropFromTopEdge: Uint8Array;
}

/** 単一タイルマップ層に対するピクセル整合・R_max 打ち切りローカル占有グリッドを構築する。 */
function buildLayerTileGrid(
  rtm: ResolvedTilemapLayer,
  maxRadiusTiles: number,
  issues: Issue[],
): LayerTileGrid | null {
  const pad = maxRadiusTiles + 1;
  const cols = rtm.cols + pad * 2;
  const rows = rtm.rows + pad * 2;
  const total = cols * rows;
  if (total <= 0 || total > MAX_LAYER_GRID_CELLS) {
    issues.push({
      severity: "error",
      code: "E_SCENE",
      path: `macroBrush`,
      message: `タイルマップ "${rtm.name}" のローカルグリッド (${cols}x${rows}) が上限 ${MAX_LAYER_GRID_CELLS} セルを超えています。`,
      hint: "tilemaps のサイズまたは macroBrush.maxRadiusTiles を小さくしてください。",
    });
    return null;
  }

  const occ = new Uint8Array(total);
  for (const cell of rtm.cells) {
    const gx = cell.col + pad;
    const gy = cell.row + pad;
    if (gx >= 0 && gx < cols && gy >= 0 && gy < rows) {
      occ[gy * cols + gx] = 1;
    }
  }

  // 上限 maxRadiusTiles で打ち切る完全局所 4 近傍 BFS（maxRadiusTiles+1 セル以上離れた変化は絶対波及しない）
  const cap = maxRadiusTiles + 1;
  const distToEdge = new Uint8Array(total).fill(cap);
  const queue = new Int32Array(total);
  let qh = 0;
  let qt = 0;
  for (let i = 0; i < total; i++) {
    if (occ[i] === 0) {
      distToEdge[i] = 0;
      queue[qt++] = i;
    }
  }
  while (qh < qt) {
    const cur = queue[qh++]!;
    const cd = distToEdge[cur]!;
    if (cd >= maxRadiusTiles) continue;
    const cx = cur % cols;
    const cy = (cur - cx) / cols;
    const nd = cd + 1;
    if (cx > 0 && distToEdge[cur - 1]! > nd) {
      distToEdge[cur - 1] = nd;
      queue[qt++] = cur - 1;
    }
    if (cx + 1 < cols && distToEdge[cur + 1]! > nd) {
      distToEdge[cur + 1] = nd;
      queue[qt++] = cur + 1;
    }
    if (cy > 0 && distToEdge[cur - cols]! > nd) {
      distToEdge[cur - cols] = nd;
      queue[qt++] = cur - cols;
    }
    if (cy + 1 < rows && distToEdge[cur + cols]! > nd) {
      distToEdge[cur + cols] = nd;
      queue[qt++] = cur + cols;
    }
  }

  // 上端境界からの垂直滴下距離（厳格に maxRadiusTiles で打ち切る）
  const dropFromTopEdge = new Uint8Array(total).fill(cap);
  for (let c = 0; c < cols; c++) {
    for (let r = 1; r < rows; r++) {
      const idx = r * cols + c;
      if (occ[idx] === 0) continue;
      if (occ[idx - cols] === 0) {
        dropFromTopEdge[idx] = 1;
      } else {
        const above = dropFromTopEdge[idx - cols]!;
        if (above <= maxRadiusTiles) dropFromTopEdge[idx] = Math.min(cap, above + 1);
      }
    }
  }

  return {
    name: rtm.name,
    offsetX: rtm.offsetX,
    offsetY: rtm.offsetY,
    pad,
    cols,
    rows,
    occ,
    distToEdge,
    dropFromTopEdge,
  };
}

/** `<tilemap>:<cx>,<cy>` チャンク＋`R_max` ハロー＋全出力影響設定ハッシュを計算しドリフトを検知する。 */
export function computeMacroChunkHashes(
  tilemaps: readonly ResolvedTilemapLayer[],
  macro: CompiledMacroBrush,
  tileSize: number,
  issues: Issue[],
): { chunkHashes: Record<string, string>; dirtyChunks: MacroDirtyChunk[] } {
  const chunkHashes: Record<string, string> = {};
  const dirtyChunks: MacroDirtyChunk[] = [];
  const cs = macro.chunkSizeTiles;
  const rMax = macro.maxRadiusTiles;
  const cfgSig = JSON.stringify({
    seed: macro.seed,
    rMax,
    chunkSizeTiles: cs,
    sparseOutput: macro.sparseOutput,
    densityZones: macro.densityZones.map((d) => [d.id, d.rect, d.mode]),
    guides: macro.guides.map((g) => [g.id, g.kind, g.points, g.widthPx, g.strength, g.color ?? null]),
    history: macro.history.map((h) => [
      h.id,
      h.kind,
      h.tilemaps ?? null,
      h.guideId ?? null,
      h.strength,
      h.tiltDeg,
      h.color ?? null,
      h.darkColor ?? null,
    ]),
  });

  for (const rtm of tilemaps) {
    const cellMap = new Map<string, string>();
    for (const c of rtm.cells) cellMap.set(`${c.col},${c.row}`, `${c.tileset}:${c.tileIndex}`);
    const chunksX = Math.max(1, Math.ceil(rtm.cols / cs));
    const chunksY = Math.max(1, Math.ceil(rtm.rows / cs));
    for (let cy = 0; cy < chunksY; cy++) {
      for (let cx = 0; cx < chunksX; cx++) {
        const key = `${rtm.name}:${cx},${cy}`;
        const parts: string[] = [key, `${rtm.offsetX},${rtm.offsetY}`, `${tileSize}`, cfgSig];
        // R_max ハローを含めてハッシュ化することで境界外編集も確実にドリフト検知
        for (let rr = cy * cs - rMax; rr < (cy + 1) * cs + rMax; rr++) {
          for (let cc = cx * cs - rMax; cc < (cx + 1) * cs + rMax; cc++) {
            const v = cellMap.get(`${cc},${rr}`);
            if (v) parts.push(`${cc},${rr}=${v}`);
          }
        }
        const actualHash = fnv1aHex(parts.join("|"));
        chunkHashes[key] = actualHash;
        const expectedHash = macro.frozenChunks.get(key);
        if (expectedHash !== undefined && expectedHash !== actualHash) {
          dirtyChunks.push({ key, expectedHash, actualHash });
          issues.push({
            severity: "warning",
            code: "W_MACRO_FROZEN_CHUNK_DIRTY",
            path: `macroBrush.frozenChunks.${key}`,
            message: `凍結チャンク "${key}" のトポロジ・設定・または R_max ハローが変更されました（期待=${expectedHash} / 実際=${actualHash}）。`,
            hint: "意図した編集であれば frozenChunks のハッシュを更新してください。",
          });
        }
      }
    }
  }

  // 存在しない（改名・縮小された）凍結チャンクも欠損ドリフトとして検知
  for (const [fKey, expectedHash] of macro.frozenChunks) {
    if (!(fKey in chunkHashes)) {
      dirtyChunks.push({ key: fKey, expectedHash, actualHash: "<missing>" });
      issues.push({
        severity: "warning",
        code: "W_MACRO_FROZEN_CHUNK_DIRTY",
        path: `macroBrush.frozenChunks.${fKey}`,
        message: `凍結チャンク "${fKey}" が現在のタイルマップに存在しません（期待=${expectedHash} / 実際=<missing>）。`,
        hint: "タイルマップの改名・縮小に合わせて frozenChunks を更新してください。",
      });
    }
  }

  return { chunkHashes, dirtyChunks };
}

function resolveDensityMultiplier(macro: CompiledMacroBrush, wx: number, wy: number): number {
  let mul = 1.0;
  for (const dz of macro.densityZones) {
    const [rx, ry, rw, rh] = dz.rect;
    if (wx >= rx && wx < rx + rw && wy >= ry && wy < ry + rh) {
      if (dz.mode === "rest") mul = 0.25;
      else if (dz.mode === "corridor") mul = 0.55;
      else if (dz.mode === "boundary") mul = 1.15;
      else mul = 1.35; // focal
    }
  }
  return mul;
}

export interface MacroBrushApplyResult {
  readonly sparseOverlay: PixelBuffer;
  readonly causeMapVisual: PixelBuffer;
  readonly sparseChangedPixels: number;
  readonly sparseChangedCells: number;
  readonly chunkHashes: Record<string, string>;
  readonly dirtyChunks: MacroDirtyChunk[];
}

/**
 * タイルマップ合成直後のワールド座標バッファへ形成履歴を適用する。
 * 各タイルマップ層のピクセル整合ローカルグリッド（R_max 打ち切り）と tileOwnerMap により、
 * 非タイル整合オフセット・多層重なり・空/パララックス画素への誤波及を完全に排除する。
 */
export function applySceneMacroBrush(
  albedo: PixelBuffer,
  normal: PixelBuffer,
  emissive: PixelBuffer,
  tilemaps: readonly ResolvedTilemapLayer[],
  macro: CompiledMacroBrush,
  camX: number,
  camY: number,
  tileSize: number,
  issues: Issue[],
  tileOwnerMap?: Int16Array,
  captureAudit = false,
): MacroBrushApplyResult {
  const w = albedo.width;
  const h = albedo.height;
  const sparseOverlay = new PixelBuffer(w, h);
  const causeMapVisual = new PixelBuffer(w, h);
  const { chunkHashes, dirtyChunks } = computeMacroChunkHashes(tilemaps, macro, tileSize, issues);
  if (macro.history.length === 0 || tilemaps.length === 0) {
    return {
      sparseOverlay,
      causeMapVisual,
      sparseChangedPixels: 0,
      sparseChangedCells: 0,
      chunkHashes,
      dirtyChunks,
    };
  }

  const layerGrids: Array<LayerTileGrid | null> = tilemaps.map((rtm) =>
    buildLayerTileGrid(rtm, macro.maxRadiusTiles, issues),
  );
  const guidesById = new Map<string, CompiledMacroGuide>();
  for (const g of macro.guides) guidesById.set(g.id, g);

  const srcA = albedo.clone();
  const changedCells = new Set<string>();
  const writeSparse = macro.sparseOutput;
  const writeCause = captureAudit || macro.sparseOutput;
  let sparseChangedPixels = 0;

  for (let y = 0; y < h; y++) {
    const wy = y + camY;
    for (let x = 0; x < w; x++) {
      const wx = x + camX;
      const idx = y * w + x;
      const p4 = idx * 4;
      if (srcA.rgba[p4 + 3]! === 0) continue;
      // 空・パララックス（normal alpha === 0）と自発光画素を保護
      if (normal.rgba[p4 + 3]! === 0) continue;
      if (
        emissive.rgba[p4 + 3]! > 0 &&
        (emissive.rgba[p4]! > 12 || emissive.rgba[p4 + 1]! > 12 || emissive.rgba[p4 + 2]! > 12)
      ) {
        continue;
      }

      // 最前面タイルマップ層の特定（tileOwnerMap があれば厳密参照、なければ z 降順にローカルグリッド一致探索）
      let ownerIdx = tileOwnerMap ? tileOwnerMap[idx]! : -1;
      if (!tileOwnerMap) {
        for (let li = layerGrids.length - 1; li >= 0; li--) {
          const lg = layerGrids[li];
          if (!lg) continue;
          const gc = Math.floor((wx - lg.offsetX) / tileSize) + lg.pad;
          const gr = Math.floor((wy - lg.offsetY) / tileSize) + lg.pad;
          if (gc >= 0 && gc < lg.cols && gr >= 0 && gr < lg.rows && lg.occ[gr * lg.cols + gc] === 1) {
            ownerIdx = li;
            break;
          }
        }
      }
      if (ownerIdx < 0 || ownerIdx >= layerGrids.length) continue;
      const lg = layerGrids[ownerIdx];
      if (!lg) continue;

      const gc = Math.floor((wx - lg.offsetX) / tileSize) + lg.pad;
      const gr = Math.floor((wy - lg.offsetY) / tileSize) + lg.pad;
      if (gc < 0 || gc >= lg.cols || gr < 0 || gr >= lg.rows) continue;
      const gIdx = gr * lg.cols + gc;
      if (lg.occ[gIdx] === 0) continue;

      const edgeDistTiles = lg.distToEdge[gIdx]!;
      const topDropTiles = lg.dropFromTopEdge[gIdx]!;
      const densMul = resolveDensityMultiplier(macro, wx, wy);

      let curRgba: Rgba = [srcA.rgba[p4]!, srcA.rgba[p4 + 1]!, srcA.rgba[p4 + 2]!, 255];
      let lastCause = 0;

      for (const step of macro.history) {
        if (step.tilemaps && step.tilemaps.length > 0 && !step.tilemaps.includes(lg.name)) {
          continue;
        }
        const guide = step.guideId ? guidesById.get(step.guideId) : undefined;
        const guideMul = guide ? guide.strength : 1;
        const effStr = Math.min(1.25, step.strength * densMul * guideMul);
        if (effStr <= 0.02) continue;

        if (step.kind === "strata") {
          const rad = (step.tiltDeg * Math.PI) / 180;
          const phase = wx * Math.sin(rad) + wy * Math.cos(rad);
          const fault = (hashToUnit(hashInts(macro.seed, Math.floor(wx / (tileSize * 2)), 11)) - 0.5) * 4;
          const band = Math.floor((phase + fault) / 6);
          const isLine = Math.abs(((phase + fault) % 6 + 6) % 6) < 1.15;
          const stepTone = step.color ?? guide?.color;
          if (isLine && edgeDistTiles >= 1) {
            const targetCol = step.darkColor ?? darkenColor(curRgba, 0.28 * Math.min(1, effStr));
            const tMix = Math.min(0.65, effStr * (edgeDistTiles <= macro.maxRadiusTiles ? 0.8 : 0.55));
            curRgba = mixColor(curRgba, targetCol, tMix);
            lastCause = step.index;
          } else if (
            (band & 1) === 0 &&
            stepTone &&
            hashToUnit(hashInts(macro.seed, wx >> 1, wy >> 1, 17)) < effStr * 0.45
          ) {
            curRgba = mixColor(curRgba, stepTone, Math.min(0.5, effStr * 0.28));
            lastCause = step.index;
          }
        } else if (step.kind === "rainDrain") {
          let hit = false;
          let rainStr = 0;
          if (guide) {
            const gd = pointToPolylineDistance(wx, wy, guide.points);
            const maxW = Math.min(guide.widthPx, macro.maxRadiusTiles * tileSize);
            if (gd.dist <= maxW * 0.5 && topDropTiles <= macro.maxRadiusTiles) {
              hit = true;
              rainStr = (1 - gd.dist / Math.max(1, maxW * 0.5)) * effStr;
            }
          } else if (topDropTiles >= 1 && topDropTiles <= macro.maxRadiusTiles) {
            const colNoise = hashToUnit(hashInts(macro.seed, wx >> 1, 31));
            if (colNoise > 0.72) {
              hit = true;
              rainStr = (1 - (topDropTiles - 1) / Math.max(1, macro.maxRadiusTiles)) * effStr;
            }
          }
          if (hit && rainStr > 0.08) {
            const stain = step.color ?? guide?.color ?? ([48, 66, 72, 255] as const);
            curRgba = mixColor(curRgba, stain, Math.min(0.58, rainStr * 0.55));
            lastCause = step.index;
          }
        } else if (step.kind === "footTraffic") {
          if (guide) {
            const gd = pointToPolylineDistance(wx, wy, guide.points);
            const hw = Math.min(guide.widthPx, macro.maxRadiusTiles * tileSize) * 0.5;
            if (gd.dist <= hw) {
              const wear = (1 - gd.dist / Math.max(1, hw)) * effStr;
              const dirt = step.color ?? guide.color ?? ([132, 108, 86, 255] as const);
              if (hashToUnit(hashInts(macro.seed, wx, wy, 43)) < wear * 0.85) {
                curRgba = mixColor(curRgba, dirt, Math.min(0.55, wear * 0.5));
                lastCause = step.index;
              }
            }
          }
        } else if (step.kind === "overgrowth") {
          if (edgeDistTiles >= 1 && edgeDistTiles <= macro.maxRadiusTiles) {
            const decay = 1 - (edgeDistTiles - 1) / Math.max(1, macro.maxRadiusTiles);
            const n = hashToUnit(hashInts(macro.seed, wx >> 1, wy >> 1, 59));
            if (n < decay * effStr * 0.65) {
              const moss = step.color ?? guide?.color ?? ([58, 114, 66, 255] as const);
              curRgba = mixColor(curRgba, moss, Math.min(0.68, decay * effStr * 0.7));
              lastCause = step.index;
            }
          }
        } else if (step.kind === "ornamentBand") {
          if (guide) {
            const gd = pointToPolylineDistance(wx, wy, guide.points);
            if (gd.dist <= Math.min(guide.widthPx, macro.maxRadiusTiles * tileSize) * 0.5 && edgeDistTiles >= 1) {
              if ((Math.floor(gd.along / 4) & 1) === 0) {
                const bandCol = step.color ?? guide.color ?? ([196, 174, 128, 255] as const);
                curRgba = mixColor(curRgba, bandCol, Math.min(0.7, effStr * 0.55));
                lastCause = step.index;
              }
            }
          }
        }
      }

      if (
        lastCause > 0 &&
        (curRgba[0] !== srcA.rgba[p4] || curRgba[1] !== srcA.rgba[p4 + 1] || curRgba[2] !== srcA.rgba[p4 + 2])
      ) {
        albedo.rgba[p4] = curRgba[0];
        albedo.rgba[p4 + 1] = curRgba[1];
        albedo.rgba[p4 + 2] = curRgba[2];
        normal.rgba[p4 + 1] = Math.max(40, Math.min(230, normal.rgba[p4 + 1]! - 4));
        if (writeSparse) {
          sparseOverlay.rgba[p4] = curRgba[0];
          sparseOverlay.rgba[p4 + 1] = curRgba[1];
          sparseOverlay.rgba[p4 + 2] = curRgba[2];
          sparseOverlay.rgba[p4 + 3] = 255;
        }
        if (writeCause) {
          const cc = CAUSE_COLORS[1 + ((lastCause - 1) % (CAUSE_COLORS.length - 1))]!;
          causeMapVisual.rgba[p4] = cc[0];
          causeMapVisual.rgba[p4 + 1] = cc[1];
          causeMapVisual.rgba[p4 + 2] = cc[2];
          causeMapVisual.rgba[p4 + 3] = 255;
        }
        sparseChangedPixels++;
        changedCells.add(`${lg.name}:${Math.floor((wx - lg.offsetX) / tileSize)},${Math.floor((wy - lg.offsetY) / tileSize)}`);
      }
    }
  }

  return {
    sparseOverlay,
    causeMapVisual,
    sparseChangedPixels,
    sparseChangedCells: changedCells.size,
    chunkHashes,
    dirtyChunks,
  };
}

/** 2 つのスパース差分オーバーレイ間の最大変更距離（編集点からのチェビシェフ距離 px）を計測する。 */
export function measureMacroMaxRipplePx(
  overlayA: PixelBuffer,
  overlayB: PixelBuffer,
  editCenterX: number,
  editCenterY: number,
): number {
  const w = Math.min(overlayA.width, overlayB.width);
  const h = Math.min(overlayA.height, overlayB.height);
  let maxDist = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p4 = (y * w + x) * 4;
      if (
        overlayA.rgba[p4] !== overlayB.rgba[p4] ||
        overlayA.rgba[p4 + 1] !== overlayB.rgba[p4 + 1] ||
        overlayA.rgba[p4 + 2] !== overlayB.rgba[p4 + 2] ||
        overlayA.rgba[p4 + 3] !== overlayB.rgba[p4 + 3]
      ) {
        const d = Math.max(Math.abs(x - editCenterX), Math.abs(y - editCenterY));
        if (d > maxDist) maxDist = d;
      }
    }
  }
  return maxDist;
}
