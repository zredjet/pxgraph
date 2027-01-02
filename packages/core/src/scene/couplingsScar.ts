// D3: シーン接点作画の傷・痕跡（scar）および共通カラー・クロップ・アンカーヘルパー。

import { darkenColor } from "../graph/color";
import { hashInts } from "../graph/hash";
import type { Rgba } from "../graph/types";
import { PixelBuffer } from "../render/buffer";
import { extractEmissiveMap, extractSpecularMap } from "../render/channels";
import { generateNormalMap } from "../render/normal";
import { evalSceneTrack } from "./lighting";
import type {
  CompiledImmersionCoupling,
  CompiledScarCoupling,
  CompiledSceneCoupling,
  LoadedSceneAsset,
  SceneCouplingAuditEntry,
} from "./types";

export interface CouplingDrawCommand {
  entityId: string;
  sortZ: number;
  sortY: number;
  order: number;
  entityOrder: number;
  overWater: boolean;
  dx: number;
  dy: number;
  flipX: boolean;
  albedo: PixelBuffer;
  normal: PixelBuffer;
  emissive: PixelBuffer;
  specular: PixelBuffer;
  /** immersion 等で水面反射上書きから保護したい画素マスク（幅×高さ） */
  protectWaterMask?: Uint8Array;
}

const TAU = Math.PI * 2;

export interface CouplingEntityDraw {
  id: string;
  order: number;
  sortZ: number;
  sortY: number;
  dx: number;
  dy: number;
  flipX: boolean;
  af: number;
  overWater: boolean;
  asset: LoadedSceneAsset;
  albedo: PixelBuffer;
  normal: PixelBuffer;
  emissive: PixelBuffer;
  specular: PixelBuffer;
}

export function blendRgb(dst: Uint8Array, p4: number, col: Rgba, w: number): void {
  dst[p4] = Math.round(dst[p4]! * (1 - w) + col[0] * w);
  dst[p4 + 1] = Math.round(dst[p4 + 1]! * (1 - w) + col[1] * w);
  dst[p4 + 2] = Math.round(dst[p4 + 2]! * (1 - w) + col[2] * w);
}

export function resolveEntityWorldAnchor(ent: CouplingEntityDraw, socketName?: string): [number, number] {
  const sw = ent.albedo.width;
  const sh = ent.albedo.height;
  if (socketName && ent.asset.render.socketsData) {
    const fData = ent.asset.render.socketsData.frames[ent.af];
    const sock = fData?.sockets[socketName];
    if (sock) {
      const lx = ent.flipX ? sw - 1 - sock.x : sock.x;
      return [Math.round(ent.dx + lx), Math.round(ent.dy + sock.y)];
    }
  }
  return [Math.round(ent.dx + sw * 0.5), Math.round(ent.dy + sh * 0.85)];
}

export function cropRegion(buf: PixelBuffer, x0: number, y0: number, cw: number, ch: number): PixelBuffer {
  const out = new PixelBuffer(cw, ch);
  for (let y = 0; y < ch; y++) {
    const sy = y0 + y;
    if (sy < 0 || sy >= buf.height) continue;
    for (let x = 0; x < cw; x++) {
      const sx = x0 + x;
      if (sx < 0 || sx >= buf.width) continue;
      const sp = (sy * buf.width + sx) * 4;
      const dp = (y * cw + x) * 4;
      out.rgba[dp] = buf.rgba[sp]!;
      out.rgba[dp + 1] = buf.rgba[sp + 1]!;
      out.rgba[dp + 2] = buf.rgba[sp + 2]!;
      out.rgba[dp + 3] = buf.rgba[sp + 3]!;
    }
  }
  return out;
}

/** 複数コマンドを共有シーン座標 BBox 上へ合成（BEFORE/AFTER 監査クロップ用）。 */
export function compositeIntoBbox(
  items: ReadonlyArray<{ buf: PixelBuffer; dx: number; dy: number; flipX: boolean }>,
  x0: number,
  y0: number,
  w: number,
  h: number,
): PixelBuffer {
  const out = new PixelBuffer(Math.max(1, w), Math.max(1, h));
  for (const it of items) {
    const sw = it.buf.width;
    const sh = it.buf.height;
    for (let y = 0; y < sh; y++) {
      const ty = it.dy + y - y0;
      if (ty < 0 || ty >= out.height) continue;
      for (let x = 0; x < sw; x++) {
        const sx = it.flipX ? sw - 1 - x : x;
        const sp = (y * sw + sx) * 4;
        if (it.buf.rgba[sp + 3]! === 0) continue;
        const tx = it.dx + x - x0;
        if (tx < 0 || tx >= out.width) continue;
        const dp = (ty * out.width + tx) * 4;
        out.rgba[dp] = it.buf.rgba[sp]!;
        out.rgba[dp + 1] = it.buf.rgba[sp + 1]!;
        out.rgba[dp + 2] = it.buf.rgba[sp + 2]!;
        out.rgba[dp + 3] = it.buf.rgba[sp + 3]!;
      }
    }
  }
  return out;
}

/** 部位別マスク抽出（slots は不足 4ch をスロット自身から生成、未知 partKey は空を返す）。 */
export function extractPartBuffers(
  ent: CouplingEntityDraw,
  partKey: string,
  consumedMask?: Uint8Array,
): { albedo: PixelBuffer; normal: PixelBuffer; emissive: PixelBuffer; specular: PixelBuffer } {
  const w = ent.albedo.width;
  const h = ent.albedo.height;
  const slot = ent.asset.render.slots?.find((s) => s.name === partKey);
  if (slot && slot.frames.length > 0) {
    const sf = ent.af % slot.frames.length;
    const sA = slot.frames[sf]!;
    if (consumedMask && sA.width === w && sA.height === h) {
      for (let i = 0; i < w * h; i++) {
        if (sA.rgba[i * 4 + 3]! > 0) consumedMask[i] = 1;
      }
    }
    return {
      albedo: sA.clone(),
      normal: slot.normalFrames?.[sf]?.clone() ?? generateNormalMap(sA),
      emissive: slot.emissiveFrames?.[sf]?.clone() ?? extractEmissiveMap(sA),
      specular: slot.specularFrames?.[sf]?.clone() ?? extractSpecularMap(sA),
    };
  }
  const pA = new PixelBuffer(w, h);
  const pN = new PixelBuffer(w, h);
  const pE = new PixelBuffer(w, h);
  const pS = new PixelBuffer(w, h);
  const targetPids = new Set<number>();
  if (ent.albedo.partNames) {
    for (const [id, name] of ent.albedo.partNames) {
      if (name === partKey) targetPids.add(id);
    }
  }
  if (targetPids.size === 0) {
    return { albedo: pA, normal: pN, emissive: pE, specular: pS };
  }
  for (let i = 0; i < w * h; i++) {
    const p4 = i * 4;
    if (ent.albedo.rgba[p4 + 3]! === 0) continue;
    const pid = ent.albedo.partId ? ent.albedo.partId[i]! : ent.albedo.layerId[i]!;
    if (!targetPids.has(pid)) continue;
    if (consumedMask) consumedMask[i] = 1;
    pA.copyPixelFullFrom(ent.albedo, i, i);
    for (let k = 0; k < 4; k++) {
      pN.rgba[p4 + k] = ent.normal.rgba[p4 + k]!;
      pE.rgba[p4 + k] = ent.emissive.rgba[p4 + k]!;
      pS.rgba[p4 + k] = ent.specular.rgba[p4 + k]!;
    }
  }
  return { albedo: pA, normal: pN, emissive: pE, specular: pS };
}

/** 抽出されなかった残り部位（省略された cape 等）を欠落防止用の残余バッファとして抽出する。 */
export function extractResidualBuffers(
  ent: CouplingEntityDraw,
  consumedMask: Uint8Array,
): { albedo: PixelBuffer; normal: PixelBuffer; emissive: PixelBuffer; specular: PixelBuffer; count: number } {
  const w = ent.albedo.width;
  const h = ent.albedo.height;
  const pA = new PixelBuffer(w, h);
  const pN = new PixelBuffer(w, h);
  const pE = new PixelBuffer(w, h);
  const pS = new PixelBuffer(w, h);
  let count = 0;
  for (let i = 0; i < w * h; i++) {
    const p4 = i * 4;
    if (ent.albedo.rgba[p4 + 3]! === 0 || consumedMask[i]) continue;
    count++;
    pA.copyPixelFullFrom(ent.albedo, i, i);
    for (let k = 0; k < 4; k++) {
      pN.rgba[p4 + k] = ent.normal.rgba[p4 + k]!;
      pE.rgba[p4 + k] = ent.emissive.rgba[p4 + k]!;
      pS.rgba[p4 + k] = ent.specular.rgba[p4 + k]!;
    }
  }
  return { albedo: pA, normal: pN, emissive: pE, specular: pS, count };
}

/** immersion（4ch 水面屈折・メニスカス・rippleWidth 波紋・fgMask 保護）を 1 コマンドへ適用する。 */
export function applyImmersionToCommand(
  base: CouplingDrawCommand,
  c: CompiledImmersionCoupling,
  t: number,
  camY: number,
): { cmd: CouplingDrawCommand; seamMask: PixelBuffer; affected: number } {
  const w = base.albedo.width;
  const h = base.albedo.height;
  const oA = new PixelBuffer(w, h);
  const oN = new PixelBuffer(w, h);
  const oE = new PixelBuffer(w, h);
  const oS = new PixelBuffer(w, h);
  const seamMask = new PixelBuffer(w, h);
  const protect = new Uint8Array(w * h);
  const surfaceScreenY = Math.round(evalSceneTrack(c.surfaceY, t)) - camY;
  const localSurfY = surfaceScreenY - base.dy;
  let affected = 0;

  let surfMinX = w;
  let surfMaxX = -1;
  if (localSurfY >= 0 && localSurfY < h) {
    for (let lx = 0; lx < w; lx++) {
      if (base.albedo.rgba[(localSurfY * w + lx) * 4 + 3]! > 0) {
        if (lx < surfMinX) surfMinX = lx;
        if (lx > surfMaxX) surfMaxX = lx;
      }
    }
  }

  for (let ly = 0; ly < h; ly++) {
    const below = ly - localSurfY;
    const rawShift = Math.sin(ly * c.refractFreq + t * TAU + c.seed) * c.refractAmp;
    const waveShift = below > 0 ? Math.round(base.flipX ? -rawShift : rawShift) : 0;
    for (let lx = 0; lx < w; lx++) {
      const sx = lx - waveShift;
      if (sx < 0 || sx >= w) continue;
      const sIdx = ly * w + sx;
      const sp = sIdx * 4;
      if (base.albedo.rgba[sp + 3]! === 0) continue;

      const dIdx = ly * w + lx;
      const dp = dIdx * 4;
      oA.copyPixelFullFrom(base.albedo, sIdx, dIdx);
      for (let k = 0; k < 4; k++) {
        oN.rgba[dp + k] = base.normal.rgba[sp + k]!;
        oE.rgba[dp + k] = base.emissive.rgba[sp + k]!;
        oS.rgba[dp + k] = base.specular.rgba[sp + k]!;
      }

      if (c.rippleWidth > 0 && below >= 0 && below < c.rippleWidth) {
        const wMeniscus = below === 0 ? 0.78 : Math.max(0.18, 0.52 * (1 - below / c.rippleWidth));
        blendRgb(oA.rgba, dp, c.meniscusColor, wMeniscus);
        const specVal = below === 0 ? 220 : 168;
        oS.rgba[dp] = Math.max(oS.rgba[dp]!, specVal);
        oS.rgba[dp + 1] = Math.max(oS.rgba[dp + 1]!, specVal);
        oS.rgba[dp + 2] = Math.max(oS.rgba[dp + 2]!, specVal);
        oS.rgba[dp + 3] = 255;
        protect[dIdx] = 1;
        affected++;
        seamMask.rgba[dp] = 84;
        seamMask.rgba[dp + 1] = 240;
        seamMask.rgba[dp + 2] = 255;
        seamMask.rgba[dp + 3] = 255;
      } else if (below > 0) {
        const depthT = Math.min(1, below / Math.max(1, c.depth));
        blendRgb(oA.rgba, dp, c.submergeTint, 0.28 + depthT * 0.42);
        protect[dIdx] = 1;
        affected++;
        seamMask.rgba[dp] = 56;
        seamMask.rgba[dp + 1] = 148;
        seamMask.rgba[dp + 2] = 255;
        seamMask.rgba[dp + 3] = 255;
      }
    }
  }

  if (c.rippleWidth >= 2 && localSurfY >= 0 && localSurfY < h && surfMaxX >= surfMinX) {
    const wing = c.rippleWidth - 1;
    const pulse = Math.round(Math.sin(t * TAU + c.seed) * 0.5 + 0.5);
    for (let d = 1; d <= wing; d++) {
      if ((d + pulse) % 2 !== 0 && d > 1) continue;
      for (const lx of [surfMinX - d, surfMaxX + d]) {
        if (lx < 0 || lx >= w) continue;
        const dIdx = localSurfY * w + lx;
        const dp = dIdx * 4;
        if (oA.rgba[dp + 3]! > 0) continue;
        oA.rgba[dp] = c.meniscusColor[0];
        oA.rgba[dp + 1] = c.meniscusColor[1];
        oA.rgba[dp + 2] = c.meniscusColor[2];
        oA.rgba[dp + 3] = 255;
        oN.rgba[dp] = 128;
        oN.rgba[dp + 1] = 128;
        oN.rgba[dp + 2] = 255;
        oN.rgba[dp + 3] = 255;
        oS.rgba[dp] = 200;
        oS.rgba[dp + 1] = 200;
        oS.rgba[dp + 2] = 200;
        oS.rgba[dp + 3] = 255;
        protect[dIdx] = 1;
        affected++;
        seamMask.rgba[dp] = 128;
        seamMask.rgba[dp + 1] = 248;
        seamMask.rgba[dp + 2] = 255;
        seamMask.rgba[dp + 3] = 255;
      }
    }
  }

  return {
    cmd: {
      ...base,
      overWater: true,
      albedo: oA,
      normal: oN,
      emissive: oE,
      specular: oS,
      protectWaterMask: protect,
    },
    seamMask,
    affected,
  };
}

export function evalScarPixel(c: CompiledScarCoupling, dx: number, dy: number, r: number): number {
  const dist = Math.hypot(dx, dy);
  if (dist > r) return 0;
  if (c.style === "cut") {
    const lineDist = Math.abs(dx * 0.7 - dy * 0.7);
    return lineDist <= Math.max(0.8, c.depth * 1.4) ? 1 - dist / (r + 1) : 0;
  }
  if (c.style === "footprint") {
    const ux = dx / Math.max(1, r);
    const uy = dy / Math.max(1, r * 0.55);
    return ux * ux + uy * uy <= 1 ? 0.85 : 0;
  }
  const noise = (hashInts(c.seed, dx + 512, dy + 512) >>> 0) / 4294967296;
  const falloff = 1 - dist / Math.max(1, r);
  return falloff + (noise - 0.5) * 0.25 > 0.18 ? Math.min(1, falloff * 1.2) : 0;
}

export function applyScarTo4Ch(
  c: CompiledScarCoupling,
  weight: number,
  p4: number,
  albedo: PixelBuffer,
  normal: PixelBuffer,
  emissive: PixelBuffer,
  specular: PixelBuffer,
): void {
  const w = Math.max(0, Math.min(1, weight * c.depth));
  if (c.style === "wet") {
    const dark = darkenColor([albedo.rgba[p4]!, albedo.rgba[p4 + 1]!, albedo.rgba[p4 + 2]!, 255], w * 0.32);
    albedo.rgba[p4] = dark[0];
    albedo.rgba[p4 + 1] = dark[1];
    albedo.rgba[p4 + 2] = dark[2];
    const specBoost = Math.min(255, Math.max(specular.rgba[p4]!, Math.round(140 + w * 115)));
    specular.rgba[p4] = specBoost;
    specular.rgba[p4 + 1] = specBoost;
    specular.rgba[p4 + 2] = specBoost;
    specular.rgba[p4 + 3] = 255;
  } else if (c.style === "scorch") {
    blendRgb(albedo.rgba, p4, [28, 22, 26, 255], Math.min(0.85, w * 0.9));
    if (c.emissive && weight > 0.55) {
      blendRgb(albedo.rgba, p4, c.emissive, 0.7);
      emissive.rgba[p4] = c.emissive[0];
      emissive.rgba[p4 + 1] = c.emissive[1];
      emissive.rgba[p4 + 2] = c.emissive[2];
      emissive.rgba[p4 + 3] = 255;
    }
  } else {
    const dark = darkenColor([albedo.rgba[p4]!, albedo.rgba[p4 + 1]!, albedo.rgba[p4 + 2]!, 255], Math.min(0.75, w * 0.6));
    albedo.rgba[p4] = dark[0];
    albedo.rgba[p4 + 1] = dark[1];
    albedo.rgba[p4 + 2] = dark[2];
    if (normal.rgba[p4 + 3]! > 0) {
      normal.rgba[p4 + 1] = Math.max(16, normal.rgba[p4 + 1]! - Math.round(w * 42));
    }
    if (c.emissive && weight > 0.6) {
      emissive.rgba[p4] = c.emissive[0];
      emissive.rgba[p4 + 1] = c.emissive[1];
      emissive.rgba[p4 + 2] = c.emissive[2];
      emissive.rgba[p4 + 3] = 255;
    }
  }
}

/** Phase A: タイルマップ描画直後・エンティティ前に `target === "tilemap"` の scar を 4ch 同期適用する。 */
export function applyTilemapScars(
  couplings: readonly CompiledSceneCoupling[],
  frameIndex: number,
  entitiesById: ReadonlyMap<string, CouplingEntityDraw>,
  albedo: PixelBuffer,
  normal: PixelBuffer,
  emissive: PixelBuffer,
  specular: PixelBuffer,
  audits?: SceneCouplingAuditEntry[],
): void {
  for (const c of couplings) {
    if (c.type !== "scar" || c.target !== "tilemap") continue;
    if (c.frames && (frameIndex < c.frames[0] || frameIndex > c.frames[1])) continue;
    const srcEnt = entitiesById.get(c.source);
    if (!srcEnt) continue;
    const [cx, cy] = resolveEntityWorldAnchor(srcEnt, c.socket);
    const r = Math.max(1, Math.round(c.radius));
    const x0 = Math.max(0, cx - r - 2);
    const y0 = Math.max(0, cy - r - 2);
    const x1 = Math.min(albedo.width - 1, cx + r + 2);
    const y1 = Math.min(albedo.height - 1, cy + r + 2);
    if (x1 < x0 || y1 < y0) continue;

    const cw = x1 - x0 + 1;
    const ch = y1 - y0 + 1;
    const beforeCrop = audits ? cropRegion(albedo, x0, y0, cw, ch) : null;
    const seamCrop = audits ? new PixelBuffer(cw, ch) : null;
    let affected = 0;

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = y * albedo.width + x;
        const p4 = idx * 4;
        if (albedo.rgba[p4 + 3]! === 0 || normal.rgba[p4 + 3]! === 0) continue;
        const hit = evalScarPixel(c, x - cx, y - cy, r);
        if (hit <= 0.01) continue;
        applyScarTo4Ch(c, hit, p4, albedo, normal, emissive, specular);
        affected++;
        if (seamCrop) {
          const sp = ((y - y0) * cw + (x - x0)) * 4;
          seamCrop.rgba[sp] = 255;
          seamCrop.rgba[sp + 1] = 110;
          seamCrop.rgba[sp + 2] = 64;
          seamCrop.rgba[sp + 3] = 255;
        }
      }
    }
    if (audits && affected > 0 && beforeCrop && seamCrop) {
      audits.push({
        id: c.id,
        type: "scar",
        frame: frameIndex,
        bbox: [x0, y0, cw, ch],
        affectedPixels: affected,
        beforeCrop,
        afterCrop: cropRegion(albedo, x0, y0, cw, ch),
        seamMaskCrop: seamCrop,
      });
    }
  }
}
