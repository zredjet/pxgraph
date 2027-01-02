// E5 CLI: `pxgraph render --show-dialogue` 向け台詞・誤読ガード・多言語確認シート＆JSON 出力。

import { PixelBuffer, type DialogueAuditData, type RenderResult, type Rgba } from "@pxgraph/core";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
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

/** E5 台詞確認シート: 最大 6 枚の均等サンプリングフレーム（暗・明背景ペア）＋全ノード集約ビート帯スウォッチ。 */
export function buildDialogueAuditSheet(
  frames: readonly PixelBuffer[],
  audits: readonly DialogueAuditData[],
): PixelBuffer {
  const n = Math.min(frames.length, 6);
  const sampleIndices: number[] = [];
  if (n > 0) {
    for (let i = 0; i < n; i++) {
      const idx = n === 1 ? 0 : Math.round((i * (frames.length - 1)) / (n - 1));
      sampleIndices.push(idx);
    }
  }
  const w = frames[0]?.width ?? 32;
  const h = frames[0]?.height ?? 32;
  const scale = Math.max(w, h) <= 48 ? 3 : 2;
  const cw = w * scale;
  const ch = h * scale;
  const pad = 8;
  const outW = pad + Math.max(1, n) * (cw + pad);
  const outH = pad + ch * 2 + pad * 2 + 12 + pad;
  const out = new PixelBuffer(outW, outH);
  fillRect(out, 0, 0, outW, outH, [18, 20, 28, 255]);

  for (let i = 0; i < sampleIndices.length; i++) {
    const fr = frames[sampleIndices[i]!]!;
    const x0 = pad + i * (cw + pad);
    fillRect(out, x0, pad, cw, ch, [24, 28, 40, 255]);
    drawScaled(out, fr, x0, pad, scale);
    const y1 = pad + ch + pad;
    fillRect(out, x0, y1, cw, ch, [218, 222, 232, 255]);
    drawScaled(out, fr, x0, y1, scale);
  }

  // 下端: 全 dialogue ノード集約ステータス帯（赤=欠落グリフあり、黄=誤読ガード介入あり、緑=良好）
  const ly = pad + ch * 2 + pad * 2;
  const hasMissing = audits.some((a) => a.missingGlyphs.length > 0);
  const hasMisread = audits.some((a) => a.misreadEvents.length > 0);
  const barCol: Rgba =
    audits.length === 0
      ? [120, 128, 144, 255]
      : hasMissing
        ? [240, 72, 86, 255]
        : hasMisread
          ? [248, 196, 72, 255]
          : [92, 214, 141, 255];
  fillRect(out, pad, ly, outW - pad * 2, 12, barCol);
  return out;
}

export function emitDialogueAuditOutputs(
  res: RenderResult,
  resolvedOut: string,
  prefix: string,
): { dialogueContactPath?: string; dialogueJsonPath?: string } {
  const audits = res.dialogueAudits as readonly DialogueAuditData[] | undefined;
  if (!audits || audits.length === 0) return {};
  const sheet = buildDialogueAuditSheet(res.frames, audits);
  const dialogueContactPath = join(resolvedOut, `${prefix}.dialogue.contact.png`);
  writeFileSync(dialogueContactPath, encodePng(sheet.width, sheet.height, sheet.rgba));
  const dialogueJsonPath = join(resolvedOut, `${prefix}.dialogue.json`);
  writeFileSync(dialogueJsonPath, JSON.stringify({ version: 1, audits }, null, 2) + "\n", "utf8");
  return { dialogueContactPath, dialogueJsonPath };
}
