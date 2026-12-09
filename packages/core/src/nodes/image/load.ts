import { collectPaletteOpaqueColors, colorLuma, formatHexColor } from "../../graph/color";
import { posMod } from "../../graph/hash";
import { DITHER_MODES, PixelBuffer, type DitherMode } from "../../render/buffer";
import {
  PIXELIZE_BG_MODES,
  PIXELIZE_PALETTE_MODES,
  PIXELIZE_SAMPLE_MODES,
  PIXELIZE_STABILIZE_MODES,
  pixelizeImage,
  type PixelizeBgMode,
  type PixelizePaletteMode,
  type PixelizeResult,
  type PixelizeSampleMode,
  type PixelizeStabilizeMode,
} from "../../render/pixelize";
import { defineNode, p } from "../define";

const pixelizeCache = new WeakMap<Uint8Array, Map<string, PixelizeResult>>();

function getCachedPixelize(imgRgba: Uint8Array, key: string, compute: () => PixelizeResult): PixelizeResult {
  let inner = pixelizeCache.get(imgRgba);
  if (!inner) {
    inner = new Map<string, PixelizeResult>();
    pixelizeCache.set(imgRgba, inner);
  }
  const hit = inner.get(key);
  if (hit) return hit;
  const val = compute();
  if (inner.size > 16) inner.clear();
  inner.set(key, val);
  return val;
}

export default defineNode({
  type: "image.load",
  summary:
    "既存のドット絵 PNG や高解像度 AI 生成画像（Nano Banana 3 等）を読み込む。pixelize=true で自動グリッドスナップ・背景透過除去・OKLCH パレットロック・マルチフレーム足元安定化を非破壊適用できる",
  inputs: {},
  params: {
    file: p.file({ doc: "読み込む PNG 画像のパス（グラフファイルからの相対パス。例: \"assets/hero.png\"）" }),
    cellCols: p.int({ default: 1, min: 1, max: 64, hardMin: 1, animatable: false, doc: "スプライトシートの横コマ数（単体画像は 1）" }),
    cellRows: p.int({ default: 1, min: 1, max: 64, hardMin: 1, animatable: false, doc: "スプライトシートの縦コマ数（単体画像は 1）" }),
    cell: p.int({ default: 0, hardMin: 0, doc: "読み込むコマ番号（0 始まり。式 \"frame\" で連番再生できる）" }),
    offset: p.vec2({ default: [0, 0], doc: "配置位置のずらし [dx, dy]（px）" }),
    center: p.bool({ default: true, doc: "true にすると画像をキャンバス中央へ自動配置する（false は左上 [0,0] 基準）" }),
    quantizeRamp: p.ramp({ doc: "省略可。指定すると読み込んだ画像を輝度順でこのランプへ変換し、pixel.shade の対象にできる" }),
    pixelize: p.bool({
      default: false,
      animatable: false,
      doc: "Phase 29: true にすると高解像度 AI 画像（Nano Banana 3 等）を自動グリッド検出でミクセルゼロの整数ドット絵へスナップする",
    }),
    targetSize: p.vec2({
      default: [0, 0],
      animatable: false,
      doc: "Phase 29: pixelize=true 時の変換先サイズ [w, h]（[0,0] はキャンバスサイズへ自動適合）",
    }),
    sampleMode: p.enum({
      default: "edgeAware",
      options: PIXELIZE_SAMPLE_MODES,
      doc: "Phase 29: セル代表色抽出（edgeAware=輪郭鮮明 / mode=最頻色 / medoid=OKLab中央色）",
    }),
    removeBg: p.enum({
      default: "none",
      options: PIXELIZE_BG_MODES,
      doc: "Phase 29: 背景自動除去＆半透明フリンジ浄化（none / auto / chroma / checker）",
    }),
    alphaThreshold: p.int({
      default: 128,
      min: 1,
      max: 254,
      hardMin: 1,
      hardMax: 254,
      animatable: false,
      doc: "Phase 29: 半透明フリンジ 2 値化閾値（1..254）",
    }),
    paletteLock: p.enum({
      default: "none",
      options: PIXELIZE_PALETTE_MODES,
      doc: "Phase 29: 取り込みパレットロック（none / graph=グラフパレット / endesga32 / pico8 / sweetie16 / gameboy / nes / apollo / auto）",
    }),
    maxColors: p.int({
      default: 0,
      min: 0,
      max: 64,
      hardMin: 0,
      hardMax: 64,
      animatable: false,
      doc: "Phase 29: 0 で無制限、>0 で OKLCH k-means++ 自動減色（paletteLock=none/auto 時）",
    }),
    dither: p.enum({
      default: "none",
      options: DITHER_MODES,
      doc: "Phase 29: パレット量子化時の秩序ディザ",
    }),
    cleanOrphans: p.bool({
      default: false,
      animatable: false,
      doc: "Phase 29: true で孤立 1px ノイズを自動掃除する",
    }),
    stabilize: p.enum({
      default: "none",
      options: PIXELIZE_STABILIZE_MODES,
      doc: "Phase 29: スプライトシートのコマ間ブレを足元（foot）または重心（center）で自動整数安定化する",
    }),
  },
  example: { file: "assets/hero.png", offset: [0, 0], center: true },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);
    const img = ctx.image("file");
    if (!img) return out;

    const cols = Math.max(1, ctx.int("cellCols"));
    const rows = Math.max(1, ctx.int("cellRows"));
    const totalCells = cols * rows;
    const cellIdx = posMod(ctx.int("cell"), totalCells);
    const [oxRaw, oyRaw] = ctx.vec2("offset");
    const center = ctx.bool("center");
    const qRamp = ctx.ramp("quantizeRamp");

    const pixelize = ctx.bool("pixelize");
    const removeBg = ctx.enumVal("removeBg") as PixelizeBgMode;
    const paletteLock = ctx.enumVal("paletteLock") as PixelizePaletteMode;
    const maxColors = ctx.int("maxColors");
    const cleanOrphans = ctx.bool("cleanOrphans");
    const stabilize = ctx.enumVal("stabilize") as PixelizeStabilizeMode;

    const useV2 =
      pixelize ||
      removeBg !== "none" ||
      paletteLock !== "none" ||
      maxColors > 0 ||
      cleanOrphans ||
      stabilize !== "none";

    // Phase 29 オプトイン機能未使用時は既存コードと 0 バイト完全一致のパスを実行
    if (!useV2) {
      const cellW = Math.floor(img.width / cols);
      const cellH = Math.floor(img.height / rows);
      if (cellW <= 0 || cellH <= 0) return out;

      const srcX0 = (cellIdx % cols) * cellW;
      const srcY0 = Math.floor(cellIdx / cols) * cellH;
      const baseX = (center ? Math.floor((w - cellW) / 2) : 0) + Math.round(oxRaw);
      const baseY = (center ? Math.floor((h - cellH) / 2) : 0) + Math.round(oyRaw);

      for (let sy = 0; sy < cellH; sy++) {
        for (let sx = 0; sx < cellW; sx++) {
          const sp = ((srcY0 + sy) * img.width + (srcX0 + sx)) * 4;
          const a = img.rgba[sp + 3]!;
          if (a === 0) continue;
          let r = img.rgba[sp]!;
          let g = img.rgba[sp + 1]!;
          let b = img.rgba[sp + 2]!;
          let rId = 0;
          const hv = Math.max(40, Math.min(240, Math.round(colorLuma([r, g, b, a]) * 200 + 40)));
          if (qRamp.ramp && qRamp.ramp.colors.length >= 2) {
            const luma = colorLuma([r, g, b, a]);
            const ci = Math.min(
              qRamp.ramp.colors.length - 1,
              Math.max(0, Math.round(luma * (qRamp.ramp.colors.length - 1))),
            );
            const rc = qRamp.ramp.colors[ci]!;
            r = rc[0];
            g = rc[1];
            b = rc[2];
            rId = qRamp.rampId;
          }
          out.setPixel(baseX + sx, baseY + sy, [r, g, b, a], rId, hv, 1, false);
        }
      }
      return out;
    }

    // Phase 29 v2: 高解像度 AI 画像スナップ・背景浄化・パレットロック・フレーム安定化
    const [twRaw, thRaw] = ctx.vec2("targetSize");
    const sampleMode = ctx.enumVal("sampleMode") as PixelizeSampleMode;
    const alphaThreshold = ctx.int("alphaThreshold");
    const dither = ctx.enumVal("dither") as DitherMode;

    const rawCellW = Math.max(1, Math.floor(img.width / cols));
    const rawCellH = Math.max(1, Math.floor(img.height / rows));
    const targetWidth = pixelize
      ? twRaw > 0
        ? Math.round(twRaw)
        : w
      : rawCellW;
    const targetHeight = pixelize
      ? thRaw > 0
        ? Math.round(thRaw)
        : h
      : rawCellH;

    let paletteHexes: string[] | undefined;
    if (paletteLock === "graph") {
      const colsPal = collectPaletteOpaqueColors(ctx.palette);
      if (colsPal.length > 0) {
        paletteHexes = [...new Set(colsPal.map((c) => formatHexColor([c[0], c[1], c[2], 255])))];
      }
    }

    const cacheKey = [
      targetWidth,
      targetHeight,
      cols,
      rows,
      sampleMode,
      removeBg,
      alphaThreshold,
      paletteLock,
      paletteHexes ? paletteHexes.join(",") : "",
      maxColors,
      dither,
      cleanOrphans ? 1 : 0,
      stabilize,
    ].join("|");

    const processed = getCachedPixelize(img.rgba, cacheKey, () =>
      pixelizeImage(img, {
        targetWidth,
        targetHeight,
        cellCols: cols,
        cellRows: rows,
        sampleMode,
        removeBg,
        alphaThreshold,
        ...(paletteHexes ? { paletteHexes } : { palettePreset: paletteLock }),
        maxColors,
        dither,
        cleanOrphans,
        stabilize,
      }),
    );

    const frameBuf = processed.frames[cellIdx];
    if (!frameBuf) return out;

    const baseX = (center ? Math.floor((w - frameBuf.width) / 2) : 0) + Math.round(oxRaw);
    const baseY = (center ? Math.floor((h - frameBuf.height) / 2) : 0) + Math.round(oyRaw);

    for (let sy = 0; sy < frameBuf.height; sy++) {
      for (let sx = 0; sx < frameBuf.width; sx++) {
        const si = sy * frameBuf.width + sx;
        const sp = si * 4;
        const a = frameBuf.rgba[sp + 3]!;
        if (a === 0) continue;
        let r = frameBuf.rgba[sp]!;
        let g = frameBuf.rgba[sp + 1]!;
        let b = frameBuf.rgba[sp + 2]!;
        let rId = 0;
        const hv = frameBuf.heightMap[si]! || Math.max(40, Math.min(240, Math.round(colorLuma([r, g, b, a]) * 200 + 40)));
        if (qRamp.ramp && qRamp.ramp.colors.length >= 2) {
          const luma = colorLuma([r, g, b, a]);
          const ci = Math.min(
            qRamp.ramp.colors.length - 1,
            Math.max(0, Math.round(luma * (qRamp.ramp.colors.length - 1))),
          );
          const rc = qRamp.ramp.colors[ci]!;
          r = rc[0];
          g = rc[1];
          b = rc[2];
          rId = qRamp.rampId;
        }
        out.setPixel(baseX + sx, baseY + sy, [r, g, b, a], rId, hv, 1, false);
      }
    }
    return out;
  },
});
