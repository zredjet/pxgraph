// E4 CLI: `pxgraph harmony <graph.px.json>` — 時間再構成・特別作画つきハーモニー静止融解の書き出し＆監査。

import {
  compileGraphText,
  packSheet,
  PixelBuffer,
  renderGraphHarmonyPreset,
  type HarmonyRenderResult,
  type Rgba,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { encodeGif } from "./gif";
import { formatIssues } from "./format";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { makeImageLoader, stripExt } from "./operations/define";
import { encodePng } from "./png";

function fillRect(dst: PixelBuffer, x0: number, y0: number, w: number, h: number, col: Rgba): void {
  for (let y = y0; y < y0 + h; y++) {
    if (y < 0 || y >= dst.height) continue;
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || x >= dst.width) continue;
      const p = (y * dst.width + x) * 4;
      dst.rgba[p] = col[0];
      dst.rgba[p + 1] = col[1];
      dst.rgba[p + 2] = col[2];
      dst.rgba[p + 3] = col[3];
    }
  }
}

function drawScaled(dst: PixelBuffer, src: PixelBuffer, ox: number, oy: number, scale: number): void {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const sp = (y * src.width + x) * 4;
      if (src.rgba[sp + 3]! === 0) continue;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const dx = ox + x * scale + sx;
          const dy = oy + y * scale + sy;
          if (dx < 0 || dx >= dst.width || dy < 0 || dy >= dst.height) continue;
          const dp = (dy * dst.width + dx) * 4;
          dst.rgba[dp] = src.rgba[sp]!;
          dst.rgba[dp + 1] = src.rgba[sp + 1]!;
          dst.rgba[dp + 2] = src.rgba[sp + 2]!;
          dst.rgba[dp + 3] = 255;
        }
      }
    }
  }
}

/** E4 確認シート: 上段 5 面（Raw Anchor / Time-Recomposed / Source-Offset / Special Redraw / Harmony Hold）+ 下段（任意 Stress 5 ティア）。 */
export function buildHarmonyContactSheet(res: HarmonyRenderResult): PixelBuffer {
  const w = res.rawAnchor.width;
  const h = res.rawAnchor.height;
  const scale = Math.max(w, h) <= 32 ? 4 : Math.max(w, h) <= 64 ? 3 : 2;
  const cw = w * scale;
  const ch = h * scale;
  const pad = 8;
  const topPanels = [
    res.rawAnchor,
    res.recomposed,
    res.sourceOffsetVisual,
    res.specialRedrawn,
    res.harmonyHold,
  ];
  const stress = res.stressCases ?? [];
  const cols = Math.max(topPanels.length, stress.length);
  const rows = stress.length > 0 ? 2 : 1;
  const outW = pad + cols * (cw + pad);
  const outH = pad + rows * (ch + pad);
  const out = new PixelBuffer(outW, outH);
  fillRect(out, 0, 0, outW, outH, [18, 20, 28, 255]);

  for (let i = 0; i < topPanels.length; i++) {
    const x0 = pad + i * (cw + pad);
    fillRect(out, x0, pad, cw, ch, [30, 34, 46, 255]);
    drawScaled(out, topPanels[i]!, x0, pad, scale);
  }
  if (stress.length > 0) {
    const y1 = pad + ch + pad;
    for (let i = 0; i < stress.length; i++) {
      const x0 = pad + i * (cw + pad);
      fillRect(out, x0, y1, cw, ch, [24, 26, 36, 255]);
      drawScaled(out, stress[i]!.preview, x0, y1, scale);
    }
  }
  return out;
}

export async function cmdHarmony(args: string[]): Promise<number> {
  let file: string | undefined;
  let presetName: string | undefined;
  let clipName: string | undefined;
  let outDir: string | undefined;
  let includeStress = false;
  let asJson = false;

  const takeValue = (idx: number, flag: string): string | null => {
    const v = args[idx];
    if (v === undefined || v.startsWith("-")) {
      process.stderr.write(`ERROR [E_CLI] harmony: ${flag} には値を指定してください。\n`);
      return null;
    }
    return v;
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--preset") {
      const v = takeValue(++i, a);
      if (v === null) return 1;
      presetName = v;
    } else if (a === "--clip") {
      const v = takeValue(++i, a);
      if (v === null) return 1;
      clipName = v;
    } else if (a === "--out") {
      const v = takeValue(++i, a);
      if (v === null) return 1;
      outDir = v;
    } else if (a === "--stress") includeStress = true;
    else if (a === "--json") asJson = true;
    else if (!a.startsWith("-")) file = a;
    else {
      process.stderr.write(`ERROR [E_CLI] harmony: 不明なオプション "${a}" です。\n  修正方法: pxgraph harmony <file.px.json> [--preset <name>] [--clip <name>] [--stress] [--out <dir>]\n`);
      return 1;
    }
  }

  if (!file || !existsSync(file)) {
    process.stderr.write(`ERROR [E_IO] harmony: ファイル "${file ?? ""}" が見つかりません。\n`);
    return 1;
  }

  const absFile = resolve(file);
  const text = readFileSync(absFile, "utf8");
  const compiled = compileGraphText(text, {
    loadImage: makeImageLoader(absFile),
    loadStyle: makeStyleLoader(absFile),
    loadGraph: makeGraphLoader(absFile),
    basePath: absFile,
    ...(clipName ? { clip: clipName } : {}),
  });
  if (!compiled.graph) {
    process.stderr.write(formatIssues(compiled.issues) + "\n");
    return 1;
  }
  if (!compiled.graph.harmony || compiled.graph.harmony.presets.size === 0) {
    process.stderr.write(`ERROR [E_HARMONY] ${file}: トップレベル "harmony.presets" が定義されていません。\n  修正方法: グラフに harmony.presets を追加してください。\n`);
    return 1;
  }
  if (presetName !== undefined && !compiled.graph.harmony.presets.has(presetName)) {
    const avail = [...compiled.graph.harmony.presets.keys()].join(", ");
    process.stderr.write(`ERROR [E_HARMONY] ${file}: プリセット "${presetName}" が見つかりません。\n  修正方法: 利用可能なプリセット: ${avail}\n`);
    return 1;
  }

  const res = renderGraphHarmonyPreset(compiled.graph, presetName, { includeStressAudit: includeStress });
  const preset = compiled.graph.harmony.presets.get(res.presetId)!;
  const name = stripExt(absFile);
  const resolvedOut = resolve(outDir ?? join("out", `${name}-harmony`));
  mkdirSync(resolvedOut, { recursive: true });

  const packed = packSheet([...res.frames], 0, 0, 1);
  const sheetPath = join(resolvedOut, `${name}.${res.presetId}.harmony.sheet.png`);
  writeFileSync(sheetPath, encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba));

  let gifPath: string | undefined;
  if (res.frames.length > 1) {
    gifPath = join(resolvedOut, `${name}.${res.presetId}.harmony.gif`);
    writeFileSync(gifPath, encodeGif([...res.frames], compiled.graph.canvas.fps, 3, [18, 20, 28, 255], true));
  }

  const contact = buildHarmonyContactSheet(res);
  const contactPath = join(resolvedOut, `${name}.${res.presetId}.harmony.contact.png`);
  writeFileSync(contactPath, encodePng(contact.width, contact.height, contact.rgba));

  const manifest = {
    version: 1,
    presetId: res.presetId,
    anchorFrame: res.anchorFrame,
    tier: res.tier,
    strokeAngleDeg: res.strokeAngleDeg,
    chosenOffsets: res.chosenOffsets,
    metrics: res.metrics,
    fps: compiled.graph.canvas.fps,
    enterFrames: preset.enterFrames,
    holdFrames: preset.holdFrames,
    exitFrames: preset.exitFrames,
    thresholds: preset.thresholds,
    frames: res.frames.length,
    rects: packed.rects,
    ...(res.stressCases ? { stressTiers: Object.fromEntries(res.stressCases.map((s) => [s.name, s.tier])) } : {}),
  };
  const jsonPath = join(resolvedOut, `${name}.${res.presetId}.harmony.json`);
  writeFileSync(jsonPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  if (asJson) {
    process.stdout.write(JSON.stringify({ ok: true, ...manifest, sheetPath, ...(gifPath ? { gifPath } : {}), contactPath, jsonPath }, null, 2) + "\n");
  } else {
    process.stdout.write(
      `ハーモニー決め絵を生成しました: ${name}.${res.presetId} (tier=${res.tier}, anchor=F${res.anchorFrame}, angle=${res.strokeAngleDeg}°, ${res.frames.length}F)\n` +
        `シート: ${sheetPath}\n確認シート: ${contactPath}\nマニフェスト: ${jsonPath}\n`,
    );
  }
  return 0;
}
