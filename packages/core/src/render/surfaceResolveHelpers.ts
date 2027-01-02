// R1: 部位ローカル表面解決の幾何・パレット・由来可視化ヘルパー。
import { colorLuma, darkenColor, lightenColor } from "../graph/color";
import {
  ID_TO_SHADE_MATERIAL,
  PROVENANCE_CODE,
  PROVENANCE_LABELS,
  type CompiledMaterialGrammar,
  type CompiledSurfaceConfig,
  type ProvenanceCode,
} from "../graph/surface-types";
import type { CompiledPalette, Rgba } from "../graph/types";
import { FLAG_SHADOW, PixelBuffer } from "./buffer";

export interface PixelProvenanceInfo {
  code: ProvenanceCode;
  label: string;
  partId: number;
  partName?: string;
  material?: string;
  rampStep: number;
}

export const PROVENANCE_COLORS: readonly Rgba[] = [
  [70, 78, 96, 255],    // 0: base (slate)
  [255, 224, 64, 255],  // 1: featureLock (gold)
  [255, 80, 180, 255],  // 2: userLock (magenta)
  [72, 180, 255, 255],  // 3: clusterMerged (sky)
  [84, 232, 148, 255],  // 4: jaggyFixed (mint)
  [255, 160, 64, 255],  // 5: selout (orange)
  [164, 112, 255, 255], // 6: innerLine (violet)
  [255, 72, 72, 255],   // 7: gapPreserved (crimson)
  [96, 244, 244, 255],  // 8: acceptableShape (cyan)
  [148, 200, 96, 255],  // 9: temporalHold (olive)
  [192, 132, 88, 255],  // 10: styleBreakup (ochre)
];

export const DX4 = [1, -1, 0, 0] as const;
export const DY4 = [0, 0, 1, -1] as const;
export const DX8 = [1, 1, 0, -1, -1, -1, 0, 1] as const;
export const DY8 = [0, 1, 1, 1, 0, -1, -1, -1] as const;

export interface PartBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
  count: number;
}

export function packRgb(r: number, g: number, b: number): number {
  return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
}

export function computePartBBoxes(buf: PixelBuffer): Map<number, PartBBox> {
  const map = new Map<number, PartBBox>();
  const w = buf.width;
  const h = buf.height;
  const pIds = buf.partId;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (buf.rgba[idx * 4 + 3]! === 0 || (buf.flags[idx]! & FLAG_SHADOW) !== 0) continue;
      const pid = pIds ? pIds[idx]! : buf.layerId[idx]!;
      let box = map.get(pid);
      if (!box) {
        box = { minX: x, minY: y, maxX: x, maxY: y, cx: x, cy: y, count: 1 };
        map.set(pid, box);
      } else {
        if (x < box.minX) box.minX = x;
        if (y < box.minY) box.minY = y;
        if (x > box.maxX) box.maxX = x;
        if (y > box.maxY) box.maxY = y;
        box.cx += x;
        box.cy += y;
        box.count++;
      }
    }
  }
  for (const box of map.values()) {
    box.cx /= Math.max(1, box.count);
    box.cy /= Math.max(1, box.count);
  }
  return map;
}

export function buildNameToPartIds(buf: PixelBuffer): Map<string, number[]> {
  const out = new Map<string, number[]>();
  if (buf.partNames) {
    for (const [id, name] of buf.partNames) {
      const list = out.get(name) ?? [];
      list.push(id);
      out.set(name, list);
    }
  }
  return out;
}

export function isCheckerDitherPixel(
  buf: PixelBuffer,
  x: number,
  y: number,
  pid: number,
  mat: number,
  snapRgba: Uint8Array = buf.rgba,
): boolean {
  const w = buf.width;
  const h = buf.height;
  if (x <= 0 || x >= w - 1 || y <= 0 || y >= h - 1) return false;
  const idx = y * w + x;
  const c0 = packRgb(snapRgba[idx * 4]!, snapRgba[idx * 4 + 1]!, snapRgba[idx * 4 + 2]!);
  const pidAt = (i: number) => (buf.partId ? buf.partId[i]! : buf.layerId[i]!);
  const matAt = (i: number) => (buf.materialId ? buf.materialId[i]! : 0);

  let diagSame = 0;
  let orthoOther = -1;
  let orthoSameOther = 0;
  for (let d = 0; d < 4; d++) {
    const ni = (y + DY4[d]!) * w + (x + DX4[d]!);
    if (snapRgba[ni * 4 + 3]! === 0 || pidAt(ni) !== pid || matAt(ni) !== mat) return false;
    const nc = packRgb(snapRgba[ni * 4]!, snapRgba[ni * 4 + 1]!, snapRgba[ni * 4 + 2]!);
    if (nc === c0) return false;
    if (orthoOther < 0) orthoOther = nc;
    if (nc === orthoOther) orthoSameOther++;
  }
  if (orthoSameOther < 3) return false;
  const diags = [
    (y - 1) * w + (x - 1),
    (y - 1) * w + (x + 1),
    (y + 1) * w + (x - 1),
    (y + 1) * w + (x + 1),
  ];
  for (const di of diags) {
    if (snapRgba[di * 4 + 3]! === 0 || pidAt(di) !== pid) continue;
    if (packRgb(snapRgba[di * 4]!, snapRgba[di * 4 + 1]!, snapRgba[di * 4 + 2]!) === c0) diagSame++;
  }
  return diagSame >= 2;
}

/** 許容形辞書の行をトークン列へ分解（空白区切り・連結 "+1-1.." の両形式対応）。 */
export function tokenizeShapeRow(row: string): string[] {
  const trimmed = row.trim();
  if (trimmed.length === 0) return [];
  if (/\s/.test(trimmed)) return trimmed.split(/\s+/);
  return trimmed.match(/[+-]\d+|\S/g) ?? [];
}

/** 画素 (x, y) を削除しても同部位の 8 連結が分断されないか検査する（3x3 近傍の遷移数チェック）。 */
export function isSafeToRemoveWithoutDisconnect(
  buf: PixelBuffer,
  x: number,
  y: number,
  targetPid: number,
): boolean {
  const w = buf.width;
  const h = buf.height;
  const pidAt = (nx: number, ny: number): boolean => {
    if (nx < 0 || nx >= w || ny < 0 || ny >= h) return false;
    const ni = ny * w + nx;
    if (buf.rgba[ni * 4 + 3]! === 0) return false;
    const p = buf.partId ? buf.partId[ni]! : buf.layerId[ni]!;
    return p === targetPid;
  };
  let ringCount = 0;
  const ring = new Uint8Array(8);
  for (let d = 0; d < 8; d++) {
    const on = pidAt(x + DX8[d]!, y + DY8[d]!) ? 1 : 0;
    ring[d] = on;
    ringCount += on;
  }
  if (ringCount <= 1) return false;
  let transitions = 0;
  for (let d = 0; d < 8; d++) {
    if (ring[d] === 0 && ring[(d + 1) & 7] === 1) transitions++;
  }
  return transitions <= 1;
}

export function resolveRelativeRampColor(
  buf: PixelBuffer,
  idx: number,
  token: string,
  palette: CompiledPalette,
): { rgba: Rgba; nextStep: number } | null {
  if (token === "." || token === " ") return null;
  const p4 = idx * 4;
  const baseR = buf.rgba[p4]!;
  const baseG = buf.rgba[p4 + 1]!;
  const baseB = buf.rgba[p4 + 2]!;
  const baseA = buf.rgba[p4 + 3]!;
  if (baseA === 0) return null;

  const curStoredStep = buf.rampStep ? buf.rampStep[idx]! : 0;
  if (token === "0") return { rgba: [baseR, baseG, baseB, 255], nextStep: curStoredStep };
  const shiftMatch = /^([+-]\d+)$/.exec(token);
  if (shiftMatch) {
    const delta = parseInt(shiftMatch[1]!, 10);
    const rid = buf.rampId[idx]!;
    const ramp = rid > 0 ? palette.rampsById[rid] : undefined;
    if (ramp && ramp.colors.length >= 2) {
      let curStep = curStoredStep > 0 ? curStoredStep - 1 : -1;
      if (curStep < 0) {
        let bestD = Infinity;
        for (let ci = 0; ci < ramp.colors.length; ci++) {
          const c = ramp.colors[ci]!;
          const d = (c[0] - baseR) ** 2 + (c[1] - baseG) ** 2 + (c[2] - baseB) ** 2;
          if (d < bestD) {
            bestD = d;
            curStep = ci;
          }
        }
      }
      const nextStep = Math.max(0, Math.min(ramp.colors.length - 1, curStep + delta));
      const c = ramp.colors[nextStep]!;
      return { rgba: [c[0], c[1], c[2], 255], nextStep: nextStep + 1 };
    }
    const amt = Math.min(0.65, Math.abs(delta) * 0.22);
    const rgba =
      delta > 0
        ? lightenColor([baseR, baseG, baseB, 255], amt)
        : darkenColor([baseR, baseG, baseB, 255], amt);
    return { rgba, nextStep: curStoredStep };
  }
  return null;
}

export function getMaterialGrammar(
  config: CompiledSurfaceConfig,
  matId: number,
  partName: string | undefined,
): CompiledMaterialGrammar | undefined {
  if (!config.grammar) return undefined;
  const matName = ID_TO_SHADE_MATERIAL[matId];
  if (partName && config.grammar.materials.has(partName)) return config.grammar.materials.get(partName);
  if (matName && config.grammar.materials.has(matName)) return config.grammar.materials.get(matName);
  return undefined;
}

/** 決定由来コード（Provenance）を視覚検査用のカラーマップ PixelBuffer へ変換する。 */
export function renderProvenanceVisual(buf: PixelBuffer): PixelBuffer {
  const out = new PixelBuffer(buf.width, buf.height);
  const prov = buf.provenance;
  const total = buf.width * buf.height;
  for (let i = 0; i < total; i++) {
    const code = prov ? prov[i]! : 0;
    const isGap = code === PROVENANCE_CODE.GAP_PRESERVED;
    if (buf.rgba[i * 4 + 3]! === 0 && !isGap) continue;
    const col = PROVENANCE_COLORS[code] ?? PROVENANCE_COLORS[0]!;
    const p4 = i * 4;
    out.rgba[p4] = col[0];
    out.rgba[p4 + 1] = col[1];
    out.rgba[p4 + 2] = col[2];
    out.rgba[p4 + 3] = 255;
  }
  return out;
}

/** GUI ホバー・診断用：任意座標 (x, y) のピクセル決定由来と部位・材質・段情報を返す。 */
export function getPixelProvenance(buf: PixelBuffer, x: number, y: number): PixelProvenanceInfo | null {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= buf.width || iy < 0 || iy >= buf.height) return null;
  const idx = iy * buf.width + ix;
  const code = (buf.provenance ? buf.provenance[idx]! : 0) as ProvenanceCode;
  if (buf.rgba[idx * 4 + 3]! === 0 && code !== PROVENANCE_CODE.GAP_PRESERVED) return null;
  const partId = buf.partId ? buf.partId[idx]! : buf.layerId[idx]!;
  const matId = buf.materialId ? buf.materialId[idx]! : 0;
  const partName = buf.partNames?.get(partId);
  const material = ID_TO_SHADE_MATERIAL[matId];
  return {
    code,
    label: PROVENANCE_LABELS[code] ?? "base",
    partId,
    ...(partName ? { partName } : {}),
    ...(material ? { material } : {}),
    rampStep: buf.rampStep ? buf.rampStep[idx]! : 0,
  };
}

/** 2 パス成分別時間軸ヒステリシス（元フレーム基準・同材質/同ランプ厳守・輪郭/発光保護）。 */
export function stabilizeSequenceTemporal(frames: PixelBuffer[], config: CompiledSurfaceConfig): void {
  const n = frames.length;
  if (n <= 1 || !config.temporal.enabled || config.temporal.hysteresis <= 0.001) return;
  const hyst = config.temporal.hysteresis;
  const dynamicSet = new Set(config.temporal.dynamicParts);
  const passes = config.temporal.loop ? 2 : 1;
  // Pass 2 でヒステリシスが累積ドリフトしないよう時間軸安定化前の元色・元明度を保持する
  const origRgba = frames.map((fr) => new Uint8Array(fr.rgba));
  const origRamp = frames.map((fr) => new Uint16Array(fr.rampId));
  const origMat = frames.map((fr) => new Uint8Array(fr.materialId!));
  const origBoxes = frames.map((fr) => computePartBBoxes(fr));

  for (let pass = 0; pass < passes; pass++) {
    for (let f = 0; f < n; f++) {
      if (pass === 0 && f === 0) continue;
      const prevF = (f - 1 + n) % n;
      const prev = frames[prevF]!;
      const cur = frames[f]!;
      const curOrig = origRgba[f]!;
      const curOrigRamp = origRamp[f]!;
      const curOrigMat = origMat[f]!;
      const w = cur.width;
      const h = cur.height;
      const curPids = cur.partId!;
      const prevPids = prev.partId!;
      const prevMats = prev.materialId!;
      const curProv = cur.provenance!;
      const prevProv = prev.provenance!;
      const pidNames = cur.partNames ?? new Map<number, string>();

      const prevBoxes = origBoxes[prevF]!;
      const curBoxes = origBoxes[f]!;

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          const p4 = idx * 4;
          if (curOrig[p4 + 3]! === 0 || (cur.flags[idx]! & FLAG_SHADOW) !== 0) continue;
          const pc = curProv[idx]!;
          if (
            pc === PROVENANCE_CODE.USER_LOCK ||
            pc === PROVENANCE_CODE.FEATURE_LOCK ||
            pc === PROVENANCE_CODE.ACCEPTABLE_SHAPE ||
            pc === PROVENANCE_CODE.SELOUT ||
            pc === PROVENANCE_CODE.INNER_LINE ||
            pc === PROVENANCE_CODE.GAP_PRESERVED
          ) {
            continue;
          }
          if (cur.emissiveMap[idx]! > 0 || cur.specularMap[idx]! >= 160) continue;
          const pid = curPids[idx]!;
          const pName = pidNames.get(pid);
          if (pName && dynamicSet.has(pName)) continue;
          const mg = getMaterialGrammar(config, curOrigMat[idx]!, pName);
          if (mg?.dynamicTemporal) continue;

          const cb = curBoxes.get(pid);
          const pb = prevBoxes.get(pid);
          if (!cb || !pb) continue;
          const px = Math.round(x - cb.cx + pb.cx);
          const py = Math.round(y - cb.cy + pb.cy);
          if (px < 0 || px >= w || py < 0 || py >= h) continue;
          const pIdx = py * w + px;
          const pp4 = pIdx * 4;
          if (prev.rgba[pp4 + 3]! === 0 || prevPids[pIdx]! !== pid) continue;
          if (prevMats[pIdx]! !== curOrigMat[idx]!) continue;
          if (prev.emissiveMap[pIdx]! > 0 || prev.specularMap[pIdx]! >= 160) continue;
          const ppc = prevProv[pIdx]!;
          if (ppc === PROVENANCE_CODE.SELOUT || ppc === PROVENANCE_CODE.INNER_LINE) continue;

          // ランプ ID 不一致または異色相の誤吸着を防止
          const cRid = curOrigRamp[idx]!;
          const pRid = prev.rampId[pIdx]!;
          if (cRid !== pRid) continue;
          if (cRid === 0) {
            const dr = Math.abs(curOrig[p4]! - prev.rgba[pp4]!);
            const dg = Math.abs(curOrig[p4 + 1]! - prev.rgba[pp4 + 1]!);
            const db = Math.abs(curOrig[p4 + 2]! - prev.rgba[pp4 + 2]!);
            if (Math.max(dr, dg, db) > hyst * 255 + 24) continue;
          }

          const origLum = colorLuma([curOrig[p4]!, curOrig[p4 + 1]!, curOrig[p4 + 2]!, 255]);
          const prevLum = colorLuma([prev.rgba[pp4]!, prev.rgba[pp4 + 1]!, prev.rgba[pp4 + 2]!, 255]);
          const diff = Math.abs(origLum - prevLum);
          if (diff > 0.001 && diff <= hyst) {
            cur.rgba[p4] = prev.rgba[pp4]!;
            cur.rgba[p4 + 1] = prev.rgba[pp4 + 1]!;
            cur.rgba[p4 + 2] = prev.rgba[pp4 + 2]!;
            cur.rampId[idx] = prev.rampId[pIdx]!;
            if (cur.rampStep && prev.rampStep) cur.rampStep[idx] = prev.rampStep[pIdx]!;
            curProv[idx] = PROVENANCE_CODE.TEMPORAL_HOLD;
          }
        }
      }
    }
  }
}

/** 部位先端 (sharpPoint) の幅を maxTipWidth 以内へ連結性・ロック保護付きでトリミングする。 */
export function applySharpPointRule(
  out: PixelBuffer,
  pid: number,
  bb: PartBBox,
  tipDir: "top" | "bottom" | "left" | "right" | "auto",
  maxW: number,
  locked: Uint8Array,
): void {
  const w = out.width;
  const pIds = out.partId!;
  const prov = out.provenance!;

  const collectSide = (side: "top" | "bottom" | "left" | "right"): Array<{ x: number; y: number; coord: number }> => {
    const pts: Array<{ x: number; y: number; coord: number }> = [];
    if (side === "left" || side === "right") {
      const col = side === "right" ? bb.maxX : bb.minX;
      for (let y = bb.minY; y <= bb.maxY; y++) {
        const idx = y * w + col;
        if (out.rgba[idx * 4 + 3]! > 0 && (out.flags[idx]! & FLAG_SHADOW) === 0 && pIds[idx]! === pid) {
          pts.push({ x: col, y, coord: y });
        }
      }
    } else {
      const row = side === "bottom" ? bb.maxY : bb.minY;
      for (let x = bb.minX; x <= bb.maxX; x++) {
        const idx = row * w + x;
        if (out.rgba[idx * 4 + 3]! > 0 && (out.flags[idx]! & FLAG_SHADOW) === 0 && pIds[idx]! === pid) {
          pts.push({ x, y: row, coord: x });
        }
      }
    }
    return pts;
  };

  let effDir: "top" | "bottom" | "left" | "right" = tipDir === "auto" ? "top" : tipDir;
  let pts = collectSide(effDir);
  if (tipDir === "auto") {
    const sides: readonly ("top" | "right" | "bottom" | "left")[] = ["top", "right", "bottom", "left"];
    let bestLen = Infinity;
    for (const s of sides) {
      const cand = collectSide(s);
      if (cand.length > 0 && cand.length < bestLen) {
        bestLen = cand.length;
        effDir = s;
        pts = cand;
      }
    }
  }
  if (pts.length === 0) return;

  // 先端実画素の中央から最も近い maxW 画素を保持対象としてロックし、余剰を安全削除
  const midCoord = pts.reduce((acc, p) => acc + p.coord, 0) / pts.length;
  const ranked = [...pts].sort(
    (a, b) => Math.abs(a.coord - midCoord) - Math.abs(b.coord - midCoord) || a.coord - b.coord,
  );
  const keepSet = new Set<number>();
  for (let i = 0; i < Math.min(maxW, ranked.length); i++) {
    const kp = ranked[i]!;
    const idx = kp.y * w + kp.x;
    keepSet.add(idx);
    locked[idx] = 1;
    if (prov[idx]! === PROVENANCE_CODE.BASE) prov[idx] = PROVENANCE_CODE.FEATURE_LOCK;
  }
  if (pts.length > maxW) {
    for (let i = maxW; i < ranked.length; i++) {
      const rp = ranked[i]!;
      const idx = rp.y * w + rp.x;
      if (keepSet.has(idx) || locked[idx]) continue;
      if (isSafeToRemoveWithoutDisconnect(out, rp.x, rp.y, pid)) {
        out.clearPixel(rp.x, rp.y);
        if (out.normalOverride) {
          out.normalOverride[idx * 4] = 0;
          out.normalOverride[idx * 4 + 1] = 0;
          out.normalOverride[idx * 4 + 2] = 0;
          out.normalOverride[idx * 4 + 3] = 0;
        }
        locked[idx] = 0;
      }
    }
  }
}

/** openGap: keepSet からの BFS 距離場に基づき 1..minWidth px を逐次連結性検査付きで彫刻する。 */
export function applyOpenGapRule(
  out: PixelBuffer,
  keepSet: ReadonlySet<number>,
  carveSet: ReadonlySet<number>,
  minWidth: number,
  locked: Uint8Array,
): number {
  const w = out.width;
  const h = out.height;
  const total = w * h;
  const pIds = out.partId!;
  const prov = out.provenance!;

  const dist = new Int16Array(total).fill(-1);
  const q = new Int32Array(total);
  let qh = 0;
  let qt = 0;
  for (let i = 0; i < total; i++) {
    if (out.rgba[i * 4 + 3]! > 0 && (out.flags[i]! & FLAG_SHADOW) === 0 && keepSet.has(pIds[i]!)) {
      dist[i] = 0;
      q[qt++] = i;
    }
  }
  while (qh < qt) {
    const cur = q[qh++]!;
    const cd = dist[cur]!;
    if (cd >= minWidth) continue;
    const cx = cur % w;
    const cy = (cur - cx) / w;
    for (let d = 0; d < 4; d++) {
      const nx = cx + DX4[d]!;
      const ny = cy + DY4[d]!;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const ni = ny * w + nx;
      if (dist[ni]! >= 0) continue;
      dist[ni] = cd + 1;
      q[qt++] = ni;
    }
  }

  let unsatisfied = 0;
  for (let layerDist = 1; layerDist <= minWidth; layerDist++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (dist[idx]! !== layerDist) continue;
        if (out.rgba[idx * 4 + 3]! === 0 || (out.flags[idx]! & FLAG_SHADOW) !== 0) continue;
        if (!carveSet.has(pIds[idx]!)) continue;
        const pid = pIds[idx]!;
        if (locked[idx] || !isSafeToRemoveWithoutDisconnect(out, x, y, pid)) {
          unsatisfied++;
          continue;
        }
        out.clearPixel(x, y);
        if (out.normalOverride) {
          out.normalOverride[idx * 4] = 0;
          out.normalOverride[idx * 4 + 1] = 0;
          out.normalOverride[idx * 4 + 2] = 0;
          out.normalOverride[idx * 4 + 3] = 0;
        }
        prov[idx] = PROVENANCE_CODE.GAP_PRESERVED;
      }
    }
  }
  return unsatisfied;
}
