// CLI `compose` 用の確認シート・4 時間帯比較シートビルダー。

import type { ComposedSceneResult, PixelBuffer, SceneLightingPreset } from "@pxgraph/core";
import { SheetCanvas, THEMES } from "./contact";

/** シーン確認シート（上段 2x 最終合成 + 下段 1x 最終 / 無照明 / 法線 / 自発光）を生成する。 */
export function buildSceneContactSheet(
  result: ComposedSceneResult,
  title: string,
  presetLabel: string,
): SheetCanvas {
  const th = THEMES.dark;
  const w = result.width;
  const h = result.height;
  const zoom = w <= 200 ? 3 : 2;
  const pad = 12;
  const headerH = 26;
  const labelH = 14;
  const gap = 8;

  // 下段 4 パネル（各パネル 1x だが、幅が 2x メインに収まらない場合は 2x2 配置にする）
  const mainW = w * zoom;
  const mainH = h * zoom;
  const miniCols = mainW >= w * 4 + gap * 3 ? 4 : 2;
  const miniRows = Math.ceil(4 / miniCols);
  const contentW = Math.max(mainW, miniCols * w + (miniCols - 1) * gap);
  const totalW = pad * 2 + contentW;
  const totalH =
    pad * 2 +
    headerH +
    labelH +
    mainH +
    gap +
    miniRows * (labelH + h) +
    (miniRows - 1) * gap +
    18;

  const canvas = new SheetCanvas(totalW, totalH, th.bg);
  canvas.drawText(pad, pad + 4, title, th.text, 2);

  // メインパネル（2x/3x 最終合成）
  const mainY = pad + headerH;
  canvas.drawText(pad, mainY + 2, `FINAL ${zoom}X (${presetLabel})`, th.subText, 1);
  canvas.strokeRect(pad - 1, mainY + labelH - 1, mainW + 2, mainH + 2, th.border);
  canvas.blitScaled(result.frames[0]!, pad, mainY + labelH, zoom);

  // 補助 4 パネル
  const panels: Array<{ label: string; buf: PixelBuffer }> = [
    { label: "1X FINAL", buf: result.frames[0]! },
    { label: "1X UNLIT ALBEDO", buf: result.unlitFrames[0]! },
    { label: "1X NORMAL MAP", buf: result.normalFrames[0]! },
    { label: "1X EMISSIVE", buf: result.emissiveFrames[0]! },
  ];

  const miniY0 = mainY + labelH + mainH + gap;
  for (let i = 0; i < panels.length; i++) {
    const col = i % miniCols;
    const row = Math.floor(i / miniCols);
    const px = pad + col * (w + gap);
    const py = miniY0 + row * (labelH + h + gap);
    canvas.drawText(px, py + 2, panels[i]!.label, th.subText, 1);
    canvas.fillRect(px, py + labelH, w, h, [12, 14, 20, 255]);
    canvas.strokeRect(px - 1, py + labelH - 1, w + 2, h + 2, th.border);
    canvas.blitScaled(panels[i]!.buf, px, py + labelH, 1);
  }

  // 統計フッター
  const foot = `${result.stats.width}X${result.stats.height} ${result.stats.frames}F  TILES:${result.stats.tileCount}  ENTITIES:${result.stats.entityCount}  LIGHTS:${result.stats.lightCount}  COLORS:${result.stats.uniqueColors}`;
  canvas.drawText(pad, totalH - pad - 8, foot, th.subText, 1);

  return canvas;
}

/** 4 時間帯比較シート（DAY / SUNSET / TWILIGHT / MIDNIGHT 2×2）を生成する。 */
export function buildTimeOfDaySheet(
  items: readonly { preset: SceneLightingPreset; frame: PixelBuffer }[],
  title: string,
): SheetCanvas {
  const th = THEMES.dark;
  const w = items[0]!.frame.width;
  const h = items[0]!.frame.height;
  const pad = 12;
  const headerH = 26;
  const labelH = 14;
  const gap = 10;

  const totalW = pad * 2 + w * 2 + gap;
  const totalH = pad * 2 + headerH + (labelH + h) * 2 + gap;
  const canvas = new SheetCanvas(totalW, totalH, th.bg);
  canvas.drawText(pad, pad + 4, title, th.text, 2);

  for (let i = 0; i < items.length; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const px = pad + col * (w + gap);
    const py = pad + headerH + row * (labelH + h + gap);
    canvas.drawText(px, py + 2, items[i]!.preset.toUpperCase(), th.text, 1);
    canvas.strokeRect(px - 1, py + labelH - 1, w + 2, h + 2, th.border);
    canvas.blitScaled(items[i]!.frame, px, py + labelH, 1);
  }
  return canvas;
}
