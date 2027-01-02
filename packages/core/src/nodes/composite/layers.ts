import { collectPaletteOpaqueColors, nearestColor } from "../../graph/color";
import type { CompiledPalette, LayerBlendMode, Rgba } from "../../graph/types";
import { ditherThreshold, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p, type ResolvedLayerEntry } from "../define";
import { rotatePixelBuffer } from "../xform/rotsprite";

export interface CompositeLayerTracker {
  onWrite?: (layerIndex: number, dIdx: number, prevAlpha: number) => void;
  onClear?: (dIdx: number) => void;
}

function clampByte(n: number): number {
  return n <= 0 ? 0 : n >= 255 ? 255 : Math.round(n);
}

function blendChannel(mode: "multiply" | "screen" | "add" | "overlay" | "softLight", a: number, b: number): number {
  if (mode === "multiply") return a * b;
  if (mode === "screen") return 1 - (1 - a) * (1 - b);
  if (mode === "add") return Math.min(1, a + b);
  if (mode === "overlay") return a < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
  // softLight (Pegtop smooth formula)
  return (1 - 2 * b) * a * a + 2 * b * a;
}

function isColorBlendMode(
  mode: LayerBlendMode,
): mode is "multiply" | "screen" | "add" | "overlay" | "softLight" {
  return (
    mode === "multiply" ||
    mode === "screen" ||
    mode === "add" ||
    mode === "overlay" ||
    mode === "softLight"
  );
}

export default defineNode({
  type: "composite.layers",
  summary:
    "複数のパーツを順番に重ねる（先頭が奥、末尾が手前）。基本合成（normal/subtract/mask/replace/behind/heightAdd/maxHeight）に加え、Aseprite 級ブレンド（multiply/screen/add/overlay/softLight/clip）＋レイヤー別 opacity・ディザ（blueNoise 等）・パレットスナップで半透明ゼロのまま多彩な光影・紋様合成ができる。",
  inputs: {},
  params: {
    layers: p.layers({
      doc: 'レイヤーの配列。ノード ID 文字列か { "in": "id", "mode": "normal|subtract|mask|replace|behind|heightAdd|maxHeight|multiply|screen|add|overlay|softLight|clip", "offset": [dx, dy], "bone": "ボーン名", "visible": true, "opacity": 1, "dither": "none|blueNoise|bayer4|...", "snapToPalette": false } を並べる',
    }),
    snapToPalette: p.bool({
      default: false,
      doc: "true にすると全ブレンドレイヤーの出力色を既存グラフパレット内の最近傍色へスナップし、色数膨張を防ぐ。",
    }),
  },
  example: {
    layers: [
      "handle",
      "blade",
      { in: "bladePattern", mode: "clip", opacity: 0.9 },
      { in: "shadowWash", mode: "multiply", opacity: 0.5, dither: "blueNoise" },
      { in: "energyGlow", mode: "add", opacity: 0.75 },
    ],
    snapToPalette: true,
  },
  execute(ctx) {
    return compositeResolvedLayers(
      ctx.canvas.width,
      ctx.canvas.height,
      ctx.layers(),
      ctx.palette,
      ctx.bool("snapToPalette"),
      ctx.recordSurface,
    );
  },
});

/** composite.layers の合成コア。通常評価と E4 ハーモニー多時刻再構成で完全同一のブレンド・回転・マスク意味論を共有する。 */
export function compositeResolvedLayers(
  w: number,
  h: number,
  entries: readonly ResolvedLayerEntry[],
  palette: CompiledPalette,
  globalSnap: boolean,
  recSurface: boolean,
  tracker?: CompositeLayerTracker,
): PixelBuffer {
    const out = new PixelBuffer(w, h);
    let snapPool: readonly Rgba[] | null = null;
    const getSnapPool = (): readonly Rgba[] => {
      if (!snapPool) snapPool = collectPaletteOpaqueColors(palette);
      return snapPool;
    };

    const writeSurfaceForPixel = (
      srcBuf: PixelBuffer,
      sIdx: number,
      dIdx: number,
      entryPartId: number,
      entryPartName: string,
      sx: number,
      sy: number,
      minX: number,
      minY: number,
      spanX: number,
      spanY: number,
    ): void => {
      if (!recSurface && !srcBuf.hasSurfaceChannels()) return;
      out.copySurfaceMetaFrom(srcBuf, sIdx, dIdx);
      if (recSurface) {
        out.ensureSurfaceChannels();
        if (out.partId![dIdx]! === 0 && entryPartId > 0) {
          out.partId![dIdx] = entryPartId;
          out.partNames!.set(entryPartId, entryPartName);
        }
        if (out.surfaceU![dIdx]! === 0 && out.surfaceV![dIdx]! === 0) {
          out.surfaceU![dIdx] = Math.max(1, Math.min(65535, Math.round(((sx - minX) / spanX) * 65534) + 1));
          out.surfaceV![dIdx] = Math.max(1, Math.min(65535, Math.round(((sy - minY) / spanY) * 65534) + 1));
        }
      }
    };

    for (let li = 0; li < entries.length; li++) {
      const entry = entries[li]!;
      if (!entry.visible) continue;
      const effOp = entry.opacity === undefined ? 1 : Math.max(0, Math.min(1, entry.opacity));
      if (effOp <= 0.0001) continue;

      const ang = entry.angle ?? 0;
      const src =
        Math.abs(ang) >= 0.5
          ? rotatePixelBuffer(entry.buffer, ang, entry.pivot?.[0] ?? -1, entry.pivot?.[1] ?? -1)
          : entry.buffer;
      const dx = Math.round(entry.offset[0]);
      const dy = Math.round(entry.offset[1]);
      const layerTag = entry.layerTag ?? li + 1;
      const entryPartName = entry.part ?? entry.sourceId;
      const entryPartId = entry.partId ?? layerTag;
      let srcMinX = src.width;
      let srcMaxX = -1;
      let srcMinY = src.height;
      let srcMaxY = -1;
      if (recSurface) {
        for (let y0 = 0; y0 < src.height; y0++) {
          for (let x0 = 0; x0 < src.width; x0++) {
            if (src.rgba[(y0 * src.width + x0) * 4 + 3]! > 0) {
              if (x0 < srcMinX) srcMinX = x0;
              if (x0 > srcMaxX) srcMaxX = x0;
              if (y0 < srcMinY) srcMinY = y0;
              if (y0 > srcMaxY) srcMaxY = y0;
            }
          }
        }
      }
      const srcSpanX = Math.max(1, srcMaxX - srcMinX);
      const srcSpanY = Math.max(1, srcMaxY - srcMinY);
      const ditherMode: DitherMode = (entry.dither ?? "none") as DitherMode;
      const doSnap = entry.snapToPalette ?? globalSnap;

      if (entry.mode === "mask") {
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const sx = x - dx;
            const sy = y - dy;
            const keep =
              sx >= 0 && sx < src.width && sy >= 0 && sy < src.height && src.rgba[(sy * src.width + sx) * 4 + 3]! > 0;
            if (!keep) {
              out.clearPixel(x, y);
              tracker?.onClear?.(y * w + x);
            }
          }
        }
        continue;
      }

      const isBlend = isColorBlendMode(entry.mode);
      const isClip = entry.mode === "clip";

      for (let y = 0; y < h; y++) {
        const sy = y - dy;
        if (sy < 0 || sy >= src.height) continue;
        for (let x = 0; x < w; x++) {
          const sx = x - dx;
          if (sx < 0 || sx >= src.width) continue;
          const sIdx = sy * src.width + sx;
          const sp = sIdx * 4;
          const sa = src.rgba[sp + 3]!;
          if (sa === 0) continue;

          const dIdx = y * w + x;
          const dp = dIdx * 4;
          const da = out.rgba[dp + 3]!;

          if (entry.mode === "subtract") {
            out.clearPixel(x, y);
            tracker?.onClear?.(dIdx);
            continue;
          }
          if (entry.mode === "replace" && da === 0) {
            continue;
          }
          if (entry.mode === "heightAdd") {
            if (da === 0) continue;
            const delta = src.heightMap[sIdx]! - 128;
            out.heightMap[dIdx] = Math.max(1, Math.min(255, out.heightMap[dIdx]! + delta));
            continue;
          }
          if (entry.mode === "maxHeight") {
            if (da === 0 || src.heightMap[sIdx]! > out.heightMap[dIdx]!) {
              out.rgba[dp] = src.rgba[sp]!;
              out.rgba[dp + 1] = src.rgba[sp + 1]!;
              out.rgba[dp + 2] = src.rgba[sp + 2]!;
              out.rgba[dp + 3] = sa;
              out.rampId[dIdx] = src.rampId[sIdx]!;
              out.heightMap[dIdx] = src.heightMap[sIdx]!;
              out.layerId[dIdx] = src.layerId[sIdx]! > 1 ? src.layerId[sIdx]! : layerTag;
              out.flags[dIdx] = src.flags[sIdx]!;
              out.emissiveMap[dIdx] = src.emissiveMap[sIdx]!;
              out.specularMap[dIdx] = src.specularMap[sIdx]!;
              writeSurfaceForPixel(src, sIdx, dIdx, entryPartId, entryPartName, sx, sy, srcMinX, srcMinY, srcSpanX, srcSpanY);
              tracker?.onWrite?.(li, dIdx, da);
              if (src.normalOverride && src.normalOverride[sp + 3]! > 0) {
                const no = out.ensureNormalOverride();
                no[dp] = src.normalOverride[sp]!;
                no[dp + 1] = src.normalOverride[sp + 1]!;
                no[dp + 2] = src.normalOverride[sp + 2]!;
                no[dp + 3] = src.normalOverride[sp + 3]!;
              } else if (out.normalOverride) {
                out.normalOverride[dp + 3] = 0;
              }
            }
            continue;
          }
          if (entry.mode === "behind") {
            if (da === 255) continue;
            if (da === 0) {
              out.rgba[dp] = src.rgba[sp]!;
              out.rgba[dp + 1] = src.rgba[sp + 1]!;
              out.rgba[dp + 2] = src.rgba[sp + 2]!;
              out.rgba[dp + 3] = sa;
              out.rampId[dIdx] = src.rampId[sIdx]!;
              out.heightMap[dIdx] = src.heightMap[sIdx]!;
              out.layerId[dIdx] = src.layerId[sIdx]! > 1 ? src.layerId[sIdx]! : layerTag;
              out.flags[dIdx] = src.flags[sIdx]!;
              out.emissiveMap[dIdx] = src.emissiveMap[sIdx]!;
              out.specularMap[dIdx] = src.specularMap[sIdx]!;
              writeSurfaceForPixel(src, sIdx, dIdx, entryPartId, entryPartName, sx, sy, srcMinX, srcMinY, srcSpanX, srcSpanY);
              tracker?.onWrite?.(li, dIdx, da);
              if (src.normalOverride && src.normalOverride[sp + 3]! > 0) {
                const no = out.ensureNormalOverride();
                no[dp] = src.normalOverride[sp]!;
                no[dp + 1] = src.normalOverride[sp + 1]!;
                no[dp + 2] = src.normalOverride[sp + 2]!;
                no[dp + 3] = src.normalOverride[sp + 3]!;
              }
            } else {
              const fa = da / 255;
              const ba = sa / 255;
              const outA = fa + ba * (1 - fa);
              if (outA > 0) {
                out.rgba[dp] = Math.round((out.rgba[dp]! * fa + src.rgba[sp]! * ba * (1 - fa)) / outA);
                out.rgba[dp + 1] = Math.round((out.rgba[dp + 1]! * fa + src.rgba[sp + 1]! * ba * (1 - fa)) / outA);
                out.rgba[dp + 2] = Math.round((out.rgba[dp + 2]! * fa + src.rgba[sp + 2]! * ba * (1 - fa)) / outA);
                out.rgba[dp + 3] = Math.round(outA * 255);
              }
            }
            continue;
          }

          // Phase 21: clip（直下レイヤーの不透明シルエット内へクリッピング合成）
          if (isClip) {
            if (da === 0) continue;
            if (ditherMode !== "none" && effOp < 0.999) {
              const thresh = ditherThreshold(ditherMode, x, y) + 0.5;
              if (effOp <= thresh) continue;
            }
            const mixW = ditherMode !== "none" ? 1 : effOp * (sa / 255);
            let r = clampByte(out.rgba[dp]! * (1 - mixW) + src.rgba[sp]! * mixW);
            let g = clampByte(out.rgba[dp + 1]! * (1 - mixW) + src.rgba[sp + 1]! * mixW);
            let b = clampByte(out.rgba[dp + 2]! * (1 - mixW) + src.rgba[sp + 2]! * mixW);
            if (doSnap) {
              const pool = getSnapPool();
              if (pool.length > 0) {
                const sn = nearestColor([r, g, b, 255], pool);
                r = sn[0];
                g = sn[1];
                b = sn[2];
              }
            }
            out.rgba[dp] = r;
            out.rgba[dp + 1] = g;
            out.rgba[dp + 2] = b;
            out.rgba[dp + 3] = da;
            if (mixW >= 0.999 && !doSnap) {
              out.rampId[dIdx] = src.rampId[sIdx]!;
            } else {
              out.rampId[dIdx] = 0;
            }
            if (src.heightMap[sIdx]! !== 128) out.heightMap[dIdx] = src.heightMap[sIdx]!;
            if (src.emissiveMap[sIdx]! > out.emissiveMap[dIdx]!) out.emissiveMap[dIdx] = src.emissiveMap[sIdx]!;
            if (src.specularMap[sIdx]! > out.specularMap[dIdx]!) out.specularMap[dIdx] = src.specularMap[sIdx]!;
            tracker?.onWrite?.(li, dIdx, da);
            continue;
          }

          // Phase 21: Aseprite 級カラーブレンド（multiply / screen / add / overlay / softLight）
          if (isBlend) {
            if (da === 0) {
              // multiply / overlay / softLight は下層がない透明部には描かない
              if (entry.mode === "multiply" || entry.mode === "overlay" || entry.mode === "softLight") continue;
              // add / screen は不透明画素またはディザゲート経由で半透明ゼロのまま発光を描く
              if (effOp < 0.999) {
                const thresh = ditherMode !== "none" ? ditherThreshold(ditherMode, x, y) + 0.5 : 0.5;
                if (effOp <= thresh) continue;
              }
              let r = src.rgba[sp]!;
              let g = src.rgba[sp + 1]!;
              let b = src.rgba[sp + 2]!;
              if (doSnap) {
                const pool = getSnapPool();
                if (pool.length > 0) {
                  const sn = nearestColor([r, g, b, 255], pool);
                  r = sn[0];
                  g = sn[1];
                  b = sn[2];
                }
              }
              out.rgba[dp] = r;
              out.rgba[dp + 1] = g;
              out.rgba[dp + 2] = b;
              out.rgba[dp + 3] = 255;
              out.rampId[dIdx] = 0;
              out.heightMap[dIdx] = src.heightMap[sIdx]!;
              out.layerId[dIdx] = src.layerId[sIdx]! > 1 ? src.layerId[sIdx]! : layerTag;
              out.emissiveMap[dIdx] = Math.max(out.emissiveMap[dIdx]!, src.emissiveMap[sIdx]!);
              out.specularMap[dIdx] = Math.max(out.specularMap[dIdx]!, src.specularMap[sIdx]!);
              writeSurfaceForPixel(src, sIdx, dIdx, entryPartId, entryPartName, sx, sy, srcMinX, srcMinY, srcSpanX, srcSpanY);
              tracker?.onWrite?.(li, dIdx, da);
              continue;
            }

            const aR = out.rgba[dp]! / 255;
            const aG = out.rgba[dp + 1]! / 255;
            const aB = out.rgba[dp + 2]! / 255;
            const bR = src.rgba[sp]! / 255;
            const bG = src.rgba[sp + 1]! / 255;
            const bB = src.rgba[sp + 2]! / 255;

            const blendMode = entry.mode as "multiply" | "screen" | "add" | "overlay" | "softLight";
            const blR = blendChannel(blendMode, aR, bR);
            const blG = blendChannel(blendMode, aG, bG);
            const blB = blendChannel(blendMode, aB, bB);

            let mixW = effOp * (sa / 255);
            if (ditherMode !== "none") {
              const d = ditherThreshold(ditherMode, x, y);
              if (doSnap) {
                mixW = Math.max(0, Math.min(1, mixW + d * 0.35));
              } else {
                // 非スナップ＋ディザ指定時はディザ密度で部分ブレンドし色数膨張を抑える
                if (mixW <= d + 0.5) continue;
                mixW = 1;
              }
            }

            let r = clampByte((aR * (1 - mixW) + blR * mixW) * 255);
            let g = clampByte((aG * (1 - mixW) + blG * mixW) * 255);
            let b = clampByte((aB * (1 - mixW) + blB * mixW) * 255);

            if (doSnap) {
              const pool = getSnapPool();
              if (pool.length > 0) {
                if (ditherMode !== "none") {
                  const spread = ditherThreshold(ditherMode, x, y) * 18;
                  const sn = nearestColor([clampByte(r + spread), clampByte(g + spread), clampByte(b + spread), 255], pool);
                  r = sn[0];
                  g = sn[1];
                  b = sn[2];
                } else {
                  const sn = nearestColor([r, g, b, 255], pool);
                  r = sn[0];
                  g = sn[1];
                  b = sn[2];
                }
              }
            }

            out.rgba[dp] = r;
            out.rgba[dp + 1] = g;
            out.rgba[dp + 2] = b;
            out.rgba[dp + 3] = da;
            out.rampId[dIdx] = 0;
            if (blendMode === "add" || blendMode === "screen") {
              out.emissiveMap[dIdx] = Math.max(out.emissiveMap[dIdx]!, src.emissiveMap[sIdx]!);
            }
            tracker?.onWrite?.(li, dIdx, da);
            continue;
          }

          // normal / replace（effOp < 1 または dither 指定時のディザ部分合成にも対応しつつ、既定は従来と 0 バイト完全一致）
          if (effOp < 0.999) {
            if (ditherMode !== "none") {
              const thresh = ditherThreshold(ditherMode, x, y) + 0.5;
              if (effOp <= thresh) continue;
            } else if (da > 0) {
              const mixW = effOp * (sa / 255);
              let r = clampByte(out.rgba[dp]! * (1 - mixW) + src.rgba[sp]! * mixW);
              let g = clampByte(out.rgba[dp + 1]! * (1 - mixW) + src.rgba[sp + 1]! * mixW);
              let b = clampByte(out.rgba[dp + 2]! * (1 - mixW) + src.rgba[sp + 2]! * mixW);
              if (doSnap) {
                const pool = getSnapPool();
                if (pool.length > 0) {
                  const sn = nearestColor([r, g, b, 255], pool);
                  r = sn[0];
                  g = sn[1];
                  b = sn[2];
                }
              }
              out.rgba[dp] = r;
              out.rgba[dp + 1] = g;
              out.rgba[dp + 2] = b;
              out.rgba[dp + 3] = da;
              out.rampId[dIdx] = 0;
              tracker?.onWrite?.(li, dIdx, da);
              continue;
            }
          }

          if (sa === 255 || da === 0) {
            out.rgba[dp] = src.rgba[sp]!;
            out.rgba[dp + 1] = src.rgba[sp + 1]!;
            out.rgba[dp + 2] = src.rgba[sp + 2]!;
            out.rgba[dp + 3] = sa;
            out.rampId[dIdx] = src.rampId[sIdx]!;
            out.heightMap[dIdx] = src.heightMap[sIdx]!;
            out.layerId[dIdx] = src.layerId[sIdx]! > 1 ? src.layerId[sIdx]! : layerTag;
            out.flags[dIdx] = src.flags[sIdx]!;
            out.emissiveMap[dIdx] = src.emissiveMap[sIdx]!;
            out.specularMap[dIdx] = src.specularMap[sIdx]!;
            writeSurfaceForPixel(src, sIdx, dIdx, entryPartId, entryPartName, sx, sy, srcMinX, srcMinY, srcSpanX, srcSpanY);
            tracker?.onWrite?.(li, dIdx, da);
            if (src.normalOverride && src.normalOverride[sp + 3]! > 0) {
              const no = out.ensureNormalOverride();
              no[dp] = src.normalOverride[sp]!;
              no[dp + 1] = src.normalOverride[sp + 1]!;
              no[dp + 2] = src.normalOverride[sp + 2]!;
              no[dp + 3] = src.normalOverride[sp + 3]!;
            } else if (out.normalOverride) {
              out.normalOverride[dp + 3] = 0;
            }
          } else {
            const df = da / 255;
            const fa = sa / 255;
            const outA = fa + df * (1 - fa);
            if (outA > 0) {
              out.rgba[dp] = Math.round((src.rgba[sp]! * fa + out.rgba[dp]! * df * (1 - fa)) / outA);
              out.rgba[dp + 1] = Math.round((src.rgba[sp + 1]! * fa + out.rgba[dp + 1]! * df * (1 - fa)) / outA);
              out.rgba[dp + 2] = Math.round((src.rgba[sp + 2]! * fa + out.rgba[dp + 2]! * df * (1 - fa)) / outA);
              out.rgba[dp + 3] = Math.round(outA * 255);
              tracker?.onWrite?.(li, dIdx, da);
            }
          }
        }
      }
      out.copyPartNamesFrom(src);
    }
    return out;
}
