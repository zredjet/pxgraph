// Phase 13: `pxgraph optimize-tiles` — 実機レトロハード制約検証（GB / NES / SNES / GBA）＆
// 4 方向反転対称 VRAM タイル重複排除（最小 VRAM PNG + タイルマップ JSON + C ヘッダ + 確認シート）。

import {
  PixelBuffer,
  VALID_RETRO_HARDWARES,
  compileGraphText,
  compileSceneText,
  composeScene,
  isRetroHardwareId,
  optimizeVramTiles,
  renderGraph,
  validateRetroHardware,
  type ImageLoader,
  type RetroHardwareId,
  type RetroValidationReport,
  type SceneAssetLoader,
  type VramOptimizeResult,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { SheetCanvas, THEMES } from "./contact";
import { formatIssues } from "./format";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { decodePng, encodePng } from "./png";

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

function makeSceneAssetLoader(scenePath: string): SceneAssetLoader {
  const baseDir = dirname(resolve(scenePath));
  return (req) => {
    const full = isAbsolute(req.graph) ? req.graph : resolve(baseDir, req.graph);
    if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
    const text = readFileSync(full, "utf8");
    const overrides = req.set ? new Map(Object.entries(req.set)) : undefined;
    const compiled = compileGraphText(text, {
      loadImage: makeImageLoader(full),
      loadStyle: makeStyleLoader(full),
      loadGraph: makeGraphLoader(full),
      basePath: full,
      ...(req.clip ? { clip: req.clip } : {}),
      ...(req.variant ? { variant: req.variant } : {}),
      ...(overrides && overrides.size > 0 ? { overrides } : {}),
    });
    if (!compiled.graph) return { error: formatIssues(compiled.issues) };
    const render = renderGraph(compiled.graph);
    return {
      graphPath: full,
      width: compiled.graph.canvas.width,
      height: compiled.graph.canvas.height,
      frames: compiled.graph.canvas.frames,
      fps: compiled.graph.canvas.fps,
      loop: compiled.graph.canvas.loop,
      anchor: compiled.graph.canvas.anchor,
      render,
    };
  };
}

function stripName(file: string): string {
  return basename(file)
    .replace(/\.scene\.px\.json$/, "")
    .replace(/\.px\.json$/, "")
    .replace(/\.png$/i, "")
    .replace(/\.json$/i, "");
}

/** オリジナル・ハード制約ヒートマップ・最小 VRAM タイルシートを並べた確認シートを生成する。 */
export function buildVramContactSheet(
  src: PixelBuffer,
  vram: VramOptimizeResult,
  retro: RetroValidationReport | undefined,
  title: string,
): SheetCanvas {
  const th = THEMES.dark;
  const pad = 12;
  const headerH = 26;
  const labelH = 14;
  const gap = 12;
  const zoom = src.width <= 96 && src.height <= 96 ? 3 : src.width <= 200 ? 2 : 1;
  const vramZoom = vram.atlas.width <= 128 ? Math.max(2, zoom) : 1;

  const leftLabel = retro
    ? `SOURCE + ${retro.hardware.toUpperCase()} CHECK (${retro.ok ? "PASS" : `${retro.violations.length} VIOLATIONS`})`
    : `SOURCE (${src.width}X${src.height})`;
  const rightLabel = `VRAM TILES: ${vram.uniqueCount}/${vram.totalCells} (-${vram.savedPercent}%, FLIPS:${vram.flipMatches})`;
  const footerText = `CELL:${vram.cellSize}X${vram.cellSize}  GRID:${vram.cols}X${vram.rows}  UNIQUE:${vram.uniqueCount}  SAVED:${vram.savedCount} (${vram.savedPercent}%)  RECON_ERR:${vram.reconstructionErrors}`;

  const leftW = Math.max(src.width * zoom, leftLabel.length * 4 + 4);
  const leftImgW = src.width * zoom;
  const leftH = src.height * zoom;
  const rightImgW = vram.atlas.width * vramZoom;
  const rightW = Math.max(120, rightImgW, rightLabel.length * 4 + 4);
  const rightH = vram.atlas.height * vramZoom;
  const panelH = Math.max(leftH, rightH);

  const minContentW = Math.max(title.length * 8, footerText.length * 4);
  const totalW = Math.max(pad * 2 + leftW + gap + rightW, pad * 2 + minContentW);
  const totalH = pad * 2 + headerH + labelH + panelH + 22;
  const canvas = new SheetCanvas(totalW, totalH, th.bg);

  canvas.drawText(pad, pad + 4, title, th.text, 2);

  // 左: オリジナル +（ハード指定時は違反セルを赤枠ハイライト）
  const y0 = pad + headerH;
  canvas.drawText(pad, y0 + 2, leftLabel, retro && !retro.ok ? [255, 128, 128, 255] : th.subText, 1);
  canvas.fillChecker(pad, y0 + labelH, leftImgW, leftH, Math.max(4, zoom * 2), th.checkerA, th.checkerB);
  canvas.strokeRect(pad - 1, y0 + labelH - 1, leftImgW + 2, leftH + 2, th.border);
  canvas.blitScaled(src, pad, y0 + labelH, zoom);

  if (retro) {
    for (const v of retro.violations) {
      if (v.tx === undefined || v.ty === undefined || !v.blockSize) continue;
      const rx = pad + v.tx * v.blockSize * zoom;
      const ry = y0 + labelH + v.ty * v.blockSize * zoom;
      const rw = Math.min(leftImgW - v.tx * v.blockSize * zoom, v.blockSize * zoom);
      const rh = Math.min(leftH - v.ty * v.blockSize * zoom, v.blockSize * zoom);
      const col = v.kind === "TILE_COLOR_LIMIT" ? ([255, 72, 92, 110] as const) : ([255, 196, 64, 90] as const);
      canvas.fillRect(rx, ry, rw, rh, col);
      canvas.strokeRect(rx, ry, rw, rh, v.kind === "TILE_COLOR_LIMIT" ? [255, 96, 112, 255] : [255, 210, 88, 255]);
    }
  }

  // 右: 重複排除済みユニーク VRAM タイルシート
  const rx0 = pad + leftW + gap;
  canvas.drawText(rx0, y0 + 2, rightLabel, th.subText, 1);
  canvas.fillChecker(rx0, y0 + labelH, rightImgW, rightH, Math.max(4, vramZoom * 2), th.checkerA, th.checkerB);
  canvas.strokeRect(rx0 - 1, y0 + labelH - 1, rightImgW + 2, rightH + 2, th.border);
  canvas.blitScaled(vram.atlas, rx0, y0 + labelH, vramZoom);

  // フッター統計
  const foot = `CELL:${vram.cellSize}X${vram.cellSize}  GRID:${vram.cols}X${vram.rows}  UNIQUE:${vram.uniqueCount}  SAVED:${vram.savedCount} (${vram.savedPercent}%)  RECON_ERR:${vram.reconstructionErrors}`;
  canvas.drawText(pad, totalH - pad - 8, foot, th.subText, 1);

  return canvas;
}

function buildCHeader(name: string, vram: VramOptimizeResult): string {
  const sym = name.replace(/[^a-zA-Z0-9_]/g, "_").toUpperCase();
  // ビットパック形式: bit0..11 = tileIndex, bit14 = flipX, bit15 = flipY (GB/NES/SNES/GBA 共通で扱いやすい 16bit マップ)
  const entries = vram.map.map((m) => {
    const val = (m.tile & 0x0fff) | (m.flipX ? 0x4000 : 0) | (m.flipY ? 0x8000 : 0);
    return `0x${val.toString(16).padStart(4, "0")}`;
  });
  const lines: string[] = [
    `/* Auto-generated by pxgraph optimize-tiles (deterministic) */`,
    `#pragma once`,
    `#include <stdint.h>`,
    ``,
    `#define ${sym}_CELL_SIZE ${vram.cellSize}`,
    `#define ${sym}_MAP_COLS ${vram.cols}`,
    `#define ${sym}_MAP_ROWS ${vram.rows}`,
    `#define ${sym}_UNIQUE_TILES ${vram.uniqueCount}`,
    `#define ${sym}_FLIP_X_BIT 0x4000`,
    `#define ${sym}_FLIP_Y_BIT 0x8000`,
    ``,
    `static const uint16_t ${sym}_TILEMAP[${vram.map.length}] = {`,
  ];
  for (let i = 0; i < entries.length; i += vram.cols) {
    lines.push("  " + entries.slice(i, i + vram.cols).join(", ") + (i + vram.cols < entries.length ? "," : ""));
  }
  lines.push("};", "");
  return lines.join("\n");
}

export function loadInputAsBuffer(file: string, look?: string): { buf: PixelBuffer; name: string } | { error: string } {
  const abs = resolve(file);
  if (!existsSync(abs)) return { error: `ファイルが見つかりません（${file}）` };
  const name = stripName(abs);

  if (abs.toLowerCase().endsWith(".png")) {
    const decoded = decodePng(readFileSync(abs));
    const buf = new PixelBuffer(decoded.width, decoded.height);
    buf.rgba.set(decoded.rgba);
    return { buf, name };
  }

  if (abs.endsWith(".scene.px.json")) {
    const compiled = compileSceneText(readFileSync(abs, "utf8"));
    if (!compiled.scene) return { error: formatIssues(compiled.issues) };
    const res = composeScene(compiled.scene, makeSceneAssetLoader(abs));
    if (res.issues.some((i) => i.severity === "error")) return { error: formatIssues(res.issues) };
    return { buf: res.frames[0]!, name };
  }

  const text = readFileSync(abs, "utf8");
  const compiled = compileGraphText(text, {
    loadImage: makeImageLoader(abs),
    loadStyle: makeStyleLoader(abs),
    loadGraph: makeGraphLoader(abs),
    basePath: abs,
    ...(look === "fc" || look === "gb" || look === "snes" ? { lookOverride: look } : {}),
  });
  if (!compiled.graph) return { error: formatIssues(compiled.issues) };
  const res = renderGraph(compiled.graph);
  return { buf: res.frames[0]!, name };
}

export function cmdOptimizeTiles(args: string[]): number {
  let file: string | undefined;
  let outDir: string | undefined;
  let hardware: RetroHardwareId | undefined;
  let cellSize = 8;
  let allowFlip = true;
  let strict = false;
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") {
      outDir = args[++i];
    } else if (a === "--hardware" || a === "--hw") {
      const val = args[++i];
      if (!isRetroHardwareId(val)) {
        process.stderr.write(
          `ERROR [E_CLI] --hardware: 未対応のレトロハード "${String(val)}" です。\n  修正方法: ${VALID_RETRO_HARDWARES.join(" / ")} から選ぶ。\n`,
        );
        return 1;
      }
      hardware = val;
    } else if (a === "--cell") {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 4 || n > 32) {
        process.stderr.write("ERROR [E_CLI] --cell: 4〜32 の整数（既定 8、または 16）を指定してください。\n");
        return 1;
      }
      cellSize = n;
    } else if (a === "--no-flip") {
      allowFlip = false;
    } else if (a === "--strict") {
      strict = true;
    } else if (a === "--json") {
      asJson = true;
    } else if (!a.startsWith("-")) {
      file = a;
    } else {
      process.stderr.write(
        `ERROR [E_CLI] optimize-tiles: 不明なオプション "${a}" です。\n  修正方法: pxgraph optimize-tiles <file.px.json|scene.px.json|image.png> [--hardware gb|nes|snes|gba] [--cell 8|16] [--out <dir>]\n`,
      );
      return 1;
    }
  }

  if (!file) {
    process.stderr.write(
      "ERROR [E_CLI] optimize-tiles: 対象ファイル（*.px.json / *.scene.px.json / *.png）を指定してください。\n" +
        "  修正方法: pxgraph optimize-tiles examples/cliff-island-autotile.px.json --hardware snes --out out/vram\n",
    );
    return 1;
  }

  const startedAt = Date.now();
  const loaded = loadInputAsBuffer(file);
  if ("error" in loaded) {
    process.stderr.write(`ERROR [E_OPTIMIZE] ${file}: ${loaded.error}\n`);
    return 1;
  }

  const { buf, name } = loaded;
  const vram = optimizeVramTiles(buf, { cellSize, allowFlipX: allowFlip, allowFlipY: allowFlip });
  const retro = hardware ? validateRetroHardware(buf, hardware) : undefined;

  const resolvedOut = resolve(outDir ?? join("out", `${name}-vram`));
  mkdirSync(resolvedOut, { recursive: true });

  const vramPngPath = join(resolvedOut, `${name}.vram.png`);
  const mapJsonPath = join(resolvedOut, `${name}.tilemap.json`);
  const headerPath = join(resolvedOut, `${name}.vram.h`);
  const contactPath = join(resolvedOut, `${name}.vram.contact.png`);

  writeFileSync(vramPngPath, encodePng(vram.atlas.width, vram.atlas.height, vram.atlas.rgba));
  writeFileSync(
    mapJsonPath,
    JSON.stringify(
      {
        version: 1,
        source: basename(file),
        size: [buf.width, buf.height],
        cellSize: vram.cellSize,
        grid: [vram.cols, vram.rows],
        totalCells: vram.totalCells,
        uniqueTiles: vram.uniqueCount,
        savedTiles: vram.savedCount,
        savedPercent: vram.savedPercent,
        flipMatches: vram.flipMatches,
        reconstructionErrors: vram.reconstructionErrors,
        vramImage: `${name}.vram.png`,
        vramSize: [vram.atlas.width, vram.atlas.height],
        ...(retro ? { hardwareValidation: retro } : {}),
        tilemap: vram.map,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  writeFileSync(headerPath, buildCHeader(name, vram), "utf8");

  const contact = buildVramContactSheet(buf, vram, retro, `VRAM OPTIMIZER: ${name.toUpperCase()}`);
  writeFileSync(contactPath, encodePng(contact.width, contact.height, contact.rgba));

  const payload = {
    ok: retro ? retro.ok : true,
    name,
    cellSize: vram.cellSize,
    totalCells: vram.totalCells,
    uniqueTiles: vram.uniqueCount,
    savedTiles: vram.savedCount,
    savedPercent: vram.savedPercent,
    flipMatches: vram.flipMatches,
    reconstructionErrors: vram.reconstructionErrors,
    ...(retro ? { hardware: retro } : {}),
    outputs: {
      vramPng: vramPngPath,
      tilemapJson: mapJsonPath,
      cHeader: headerPath,
      contact: contactPath,
    },
    elapsedMs: Date.now() - startedAt,
  };

  if (asJson) {
    process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
  } else {
    process.stdout.write(
      `VRAM タイル最適化完了: ${name} (${buf.width}x${buf.height}, ${vram.cellSize}x${vram.cellSize} セル)\n` +
        `  全セル: ${vram.totalCells} -> ユニーク VRAM: ${vram.uniqueCount} (削減 ${vram.savedCount} タイル / -${vram.savedPercent}%, 反転一致: ${vram.flipMatches}, 復元誤差: ${vram.reconstructionErrors}px)\n` +
        (retro
          ? `  実機制約 (${retro.profile.label}): ${retro.ok ? "PASS" : `FAIL (${retro.violations.length} 件違反)`} | 総色数:${retro.globalColors}/${retro.profile.maxGlobalColors} | 最大セル色数:${retro.maxColorsInAnyTile}/${retro.profile.maxOpaqueColorsPerTile} | VRAM:${retro.uniqueVramTiles}/${retro.profile.maxVramTiles}\n`
          : "") +
        `VRAM タイルシート: ${vramPngPath}\n` +
        `タイルマップ JSON: ${mapJsonPath}\n` +
        `C ヘッダ: ${headerPath}\n` +
        `確認シート: ${contactPath}\n` +
        `所要時間: ${Date.now() - startedAt}ms\n`,
    );
  }

  if (strict && retro && !retro.ok) return 1;
  return 0;
}
