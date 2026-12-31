// Phase 15: `pxgraph decompose <image.png>` — 構造化リバースエンジニアリング CLI & 比較確認シート生成。

import {
  DITHER_MODES,
  PALETTE_PRESETS,
  PIXELIZE_BG_MODES,
  PixelBuffer,
  compileGraphText,
  decomposeImageToGraph,
  formatHexColor,
  oklchToRgb,
  pixelizeImage,
  renderGraph,
  rgbToOklch,
  type CompiledGraph,
  type DecodedImage,
  type DecomposeResult,
  type DitherMode,
  type PixelizeBgMode,
  type Rgba,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { SheetCanvas, THEMES } from "./contact";
import { extractCharaPaletteFromFile } from "./ingest";
import { decodePng, encodePng } from "./png";

const EMERALD: Rgba = [72, 214, 148, 255];
const CYAN: Rgba = [72, 232, 255, 255];
const AMBER: Rgba = [245, 190, 72, 255];

function stripPngExt(filePath: string): string {
  const b = basename(filePath);
  if (b.endsWith(".sheet.png")) return b.slice(0, -".sheet.png".length);
  if (b.endsWith(".png")) return b.slice(0, -".png".length);
  return b;
}

function decodedToBuffer(img: DecodedImage): PixelBuffer {
  const buf = new PixelBuffer(img.width, img.height);
  buf.rgba.set(img.rgba);
  return buf;
}

/** 比較シート用に color0 の色相を +135° 回したリカラー色を作ってパラメトリック性を視覚実証する。 */
function computeDemoRecolorHex(graph: CompiledGraph): { paramName: string; hex: string } | null {
  const p = graph.params.get("color0");
  if (!p || p.type !== "color") return null;
  const rgba = p.value as Rgba;
  const [L, C, H] = rgbToOklch(rgba[0], rgba[1], rgba[2]);
  const newC = Math.max(0.11, C);
  const newH = (H + 135) % 360;
  const [r, g, b] = oklchToRgb(Math.max(0.42, Math.min(0.75, L)), newC, newH);
  return { paramName: "color0", hex: formatHexColor([r, g, b, 255]) };
}

/**
 * ORIGINAL PNG vs DECOMPOSED RE-RENDER vs PARAMETRIC RECOLOR の 3 面比較シートを生成する。
 */
export function buildDecomposeComparisonSheet(
  original: DecodedImage,
  decomposed: DecomposeResult,
  title: string,
): { width: number; height: number; rgba: Uint8Array } {
  const theme = THEMES.dark;
  const w = original.width;
  const h = original.height;
  const origBuf = decodedToBuffer(original);

  const compiled = compileGraphText(decomposed.graphText);
  const reRenderBuf = compiled.graph ? renderGraph(compiled.graph).frames[0]! : origBuf;

  let recolorBuf = reRenderBuf;
  let recolorLabel = "RECOLORED";
  if (compiled.graph) {
    const demo = computeDemoRecolorHex(compiled.graph);
    if (demo) {
      const rec = compileGraphText(decomposed.graphText, {
        overrides: new Map([[demo.paramName, demo.hex]]),
      });
      if (rec.graph) {
        recolorBuf = renderGraph(rec.graph).frames[0]!;
        recolorLabel = `SET ${demo.paramName.toUpperCase()}=${demo.hex.toUpperCase()}`;
      }
    }
  }

  const zoom = Math.max(2, Math.min(8, Math.floor(128 / Math.max(w, h))));
  const cellW = Math.max(96, w * zoom);
  const cellH = Math.max(76, h * zoom);
  const pad = 14;
  const gap = 14;
  const headerH = 34;
  const labelH = 14;
  const swatchRowH = 26;

  const totalW = Math.max(pad * 2 + cellW * 3 + gap * 2, 460);
  const totalH = pad * 2 + headerH + labelH + cellH + gap + swatchRowH;

  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  const st = decomposed.stats;

  // Header
  sc.drawText(pad, pad, `${title.toUpperCase()}  DECOMPOSE`, theme.text, 2);
  const iouPct = Math.round(st.silhouetteIou * 100);
  const accPct = Math.round(st.pixelAccuracy * 100);
  const badgeCol = iouPct >= 90 ? EMERALD : iouPct >= 75 ? CYAN : AMBER;
  const badge = `IOU:${iouPct}%  ACC:${accPct}%`;
  const badgeW = badge.length * 4 + 10;
  sc.fillRect(totalW - pad - badgeW, pad, badgeW, 12, theme.panelBg);
  sc.strokeRect(totalW - pad - badgeW, pad, badgeW, 12, badgeCol);
  sc.drawText(totalW - pad - badgeW + 5, pad + 3, badge, badgeCol, 1);

  sc.drawText(
    pad,
    pad + 18,
    `SIZE:${w}X${h}  RAMPS:${st.extractedRamps}  PRIMS:${st.primitiveNodes}  GRIDS:${st.gridNodes}  OUTLINE:${st.hasOutline ? "YES" : "NO"}  SHADOW:${st.hasDropShadow ? "YES" : "NO"}`,
    theme.subText,
    1,
  );

  // 3 Comparison Panels
  const panels: readonly { label: string; buf: PixelBuffer; accent: Rgba }[] = [
    { label: "1. ORIGINAL PNG", buf: origBuf, accent: theme.border },
    { label: "2. DECOMPOSED RE-RENDER", buf: reRenderBuf, accent: EMERALD },
    { label: `3. ${recolorLabel}`, buf: recolorBuf, accent: CYAN },
  ];

  const rowY = pad + headerH;
  const panelBoxY = rowY + labelH;
  for (let i = 0; i < panels.length; i++) {
    const p = panels[i]!;
    const px = pad + i * (cellW + gap);
    sc.drawText(px, rowY + 2, p.label, i === 2 ? CYAN : theme.subText, 1);
    sc.fillChecker(px, panelBoxY, cellW, cellH, Math.max(4, zoom * 2), theme.checkerA, theme.checkerB);
    const ox = px + Math.floor((cellW - w * zoom) / 2);
    const oy = panelBoxY + Math.floor((cellH - h * zoom) / 2);
    sc.blitScaled(p.buf, ox, oy, zoom);
    sc.strokeRect(px, panelBoxY, cellW, cellH, p.accent);
  }

  // Bottom OKLCH Ramp Swatches Bar
  const swY = panelBoxY + cellH + gap;
  sc.fillRect(pad, swY, totalW - pad * 2, swatchRowH, theme.panelBg);
  sc.strokeRect(pad, swY, totalW - pad * 2, swatchRowH, theme.border);
  let sx = pad + 8;
  sc.drawText(sx, swY + 10, "OKLCH RAMPS:", theme.subText, 1);
  sx += 56;
  if (compiled.graph) {
    for (const rName of decomposed.rampNames) {
      const ramp = compiled.graph.palette.ramps.get(rName);
      if (!ramp) continue;
      sc.drawText(sx, swY + 4, rName.toUpperCase(), theme.text, 1);
      let cx = sx;
      for (const c of ramp.colors) {
        sc.fillRect(cx, swY + 12, 10, 10, c);
        sc.strokeRect(cx, swY + 12, 10, 10, theme.border);
        cx += 11;
      }
      sx = Math.max(cx + 10, sx + 48);
      if (sx > totalW - pad - 40) break;
    }
  }

  return { width: totalW, height: totalH, rgba: sc.rgba };
}

export function cmdDecompose(args: string[]): number {
  let inputPng: string | undefined;
  let outFile: string | undefined;
  let previewDir: string | undefined;
  let maxRamps = 4;
  let detectOutline = true;
  let detectDropShadow = true;
  let fitPrimitives = true;
  let tile = false;
  let jsonOut = false;
  // Phase 29: 高解像度 AI 画像（Nano Banana 3 等）向け前処理スナップオプション
  let snapSize: [number, number] | "auto" | undefined;
  let removeBg: PixelizeBgMode | undefined;
  let palettePreset: string | undefined;
  let fromChara: string | undefined;
  let maxColors = 0;
  let dither: DitherMode = "none";

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out" || a === "-o") outFile = args[++i];
    else if (a === "--preview") previewDir = args[++i];
    else if (a === "--max-ramps") {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 6) {
        process.stderr.write("ERROR [E_CLI] --max-ramps: 1〜6 の整数を指定してください。\n  修正方法: --max-ramps 4\n");
        return 1;
      }
      maxRamps = n;
    } else if (a === "--snap") {
      const raw = (args[++i] ?? "").trim();
      if (raw === "auto") {
        snapSize = "auto";
      } else {
        const m = raw.match(/^(\d+)x(\d+)$/i);
        if (!m) {
          process.stderr.write("ERROR [E_CLI] --snap は WxH または auto を指定してください（例: --snap 32x32）。\n");
          return 1;
        }
        snapSize = [Number(m[1]), Number(m[2])];
      }
    } else if (a === "--remove-bg") {
      const v = args[++i] ?? "";
      if (!(PIXELIZE_BG_MODES as readonly string[]).includes(v)) {
        process.stderr.write(`ERROR [E_CLI] --remove-bg は ${PIXELIZE_BG_MODES.join(" | ")} を指定してください。\n`);
        return 1;
      }
      removeBg = v as PixelizeBgMode;
    } else if (a === "--palette") {
      const v = (args[++i] ?? "").toLowerCase();
      if (!PALETTE_PRESETS[v]) {
        process.stderr.write(`ERROR [E_CLI] 未知のパレット "${v}" です。候補: ${Object.keys(PALETTE_PRESETS).join(", ")}\n`);
        return 1;
      }
      palettePreset = v;
    } else if (a === "--from-chara") {
      fromChara = args[++i];
    } else if (a === "--max-colors" || a === "--colors") {
      maxColors = Math.max(2, Math.min(64, Math.round(Number(args[++i] ?? 16))));
    } else if (a === "--dither") {
      const v = args[++i] ?? "";
      if (!(DITHER_MODES as readonly string[]).includes(v)) {
        process.stderr.write(`ERROR [E_CLI] --dither は ${DITHER_MODES.join(" | ")} を指定してください。\n`);
        return 1;
      }
      dither = v as DitherMode;
    } else if (a === "--no-outline") detectOutline = false;
    else if (a === "--no-shadow") detectDropShadow = false;
    else if (a === "--no-primitives") fitPrimitives = false;
    else if (a === "--tile") tile = true;
    else if (a === "--json") jsonOut = true;
    else if (!a.startsWith("-") && !inputPng) inputPng = a;
    else {
      process.stderr.write(
        `ERROR [E_CLI] decompose: 不明なオプション "${a}" です。\n  修正方法: pxgraph decompose <image.png> [--snap 32x32|auto] [--remove-bg auto] [--palette endesga32] [--from-chara hero.chara.json] [--out <file.px.json>] [--preview <dir>] [--max-ramps 4] [--json]\n`,
      );
      return 1;
    }
  }

  if (!inputPng) {
    process.stderr.write("ERROR [E_CLI] decompose: 入力 PNG ファイルを指定してください。\n  修正方法: pxgraph decompose sprite.png --out sprite.px.json\n");
    return 1;
  }
  const absIn = resolve(inputPng);
  if (!existsSync(absIn)) {
    process.stderr.write(`ERROR [E_IO] ${inputPng}: ファイルが見つかりません。\n  修正方法: パスを確認する。\n`);
    return 1;
  }

  let decoded: DecodedImage;
  try {
    decoded = decodePng(readFileSync(absIn));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`ERROR [E_PNG] ${inputPng}: PNG の読み込みに失敗しました（${msg}）。\n  修正方法: 非インターレース PNG を指定する。\n`);
    return 1;
  }

  let charaHexes: readonly string[] | undefined;
  if (fromChara) {
    try {
      charaHexes = extractCharaPaletteFromFile(fromChara).paletteHexes;
    } catch (err) {
      process.stderr.write(
        `ERROR [E_CHARA] decompose --from-chara: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 有効な charagraph ファイル（*.chara.json）のパスを指定する。\n`,
      );
      return 1;
    }
  }

  if (snapSize || removeBg || palettePreset || charaHexes || maxColors > 0) {
    const pix = pixelizeImage(decoded, {
      ...(Array.isArray(snapSize) ? { targetWidth: snapSize[0], targetHeight: snapSize[1] } : {}),
      removeBg: removeBg ?? "auto",
      ...(charaHexes ? { paletteHexes: charaHexes } : palettePreset ? { palettePreset } : {}),
      ...(maxColors > 0 ? { maxColors } : {}),
      dither,
      cleanOrphans: true,
    });
    const snapped = pix.frames[0]!;
    decoded = { width: snapped.width, height: snapped.height, rgba: new Uint8Array(snapped.rgba) };
  }

  const stem = stripPngExt(absIn);
  const result = decomposeImageToGraph(decoded, {
    name: stem,
    maxRamps,
    detectOutline,
    detectDropShadow,
    fitPrimitives,
    tile,
  });

  const targetOut = outFile ? resolve(outFile) : resolve(dirname(absIn), `${stem}.decomposed.px.json`);
  mkdirSync(dirname(targetOut), { recursive: true });
  writeFileSync(targetOut, result.graphText, "utf8");

  let previewPath: string | undefined;
  if (previewDir) {
    mkdirSync(previewDir, { recursive: true });
    const sheet = buildDecomposeComparisonSheet(decoded, result, stem);
    previewPath = join(previewDir, `${stem}.decompose.contact.png`);
    writeFileSync(previewPath, encodePng(sheet.width, sheet.height, sheet.rgba));
  }

  if (jsonOut) {
    process.stdout.write(
      JSON.stringify(
        {
          input: absIn,
          outFile: targetOut,
          ...(previewPath ? { previewPath } : {}),
          stats: result.stats,
          paramNames: result.paramNames,
          rampNames: result.rampNames,
        },
        null,
        2,
      ) + "\n",
    );
  } else {
    const st = result.stats;
    process.stdout.write(`構造化リバースエンジニアリング完了: ${targetOut}\n`);
    process.stdout.write(
      `  サイズ: ${st.width}x${st.height} / 元色数: ${st.originalColors} → OKLCH ランプ: ${st.extractedRamps} 本 (${result.rampNames.join(", ")})\n`,
    );
    process.stdout.write(
      `  構造ノード: プリミティブ ${st.primitiveNodes} 個 + 細部グリッド ${st.gridNodes} 個 / 輪郭分離: ${st.hasOutline ? `あり (${st.outlineHex})` : "なし"} / 接地影分離: ${st.hasDropShadow ? "あり" : "なし"}\n`,
    );
    process.stdout.write(
      `  再現精度: シルエット IoU ${Math.round(st.silhouetteIou * 100)}% / 画素一致率 ${Math.round(st.pixelAccuracy * 100)}% / 平均色差 ΔE ${st.meanDeltaE}\n`,
    );
    process.stdout.write(
      `  編集可能パラメータ: ${result.paramNames.map((p) => `$${p}`).join(", ")}\n`,
    );
    if (previewPath) {
      process.stdout.write(`  比較確認シート: ${previewPath}\n`);
    }
  }

  return 0;
}
