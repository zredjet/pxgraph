// Wave 4: 表現力強化 6 機能向けビジュアル診断確認シートビルダー群。
// - R1: Provenance（決定由来マップ）比較シート
// - D1: ProxyRig 8方向ターンテーブル＆矛盾ヒートマップシート
// - D2: FractureEngrave 破片 ID マップ＆5段階進行シート
// - R2: パレット LUT（パレット × ファミリ × バンド）マトリクスシート
// - D3: Couplings 4x BEFORE / AFTER / SEAM 接点監査シート

import {
  PixelBuffer,
  PROVENANCE_COLORS,
  type ComposedSceneLutData,
  type DialogueAuditData,
  type FractureAuditData,
  type ProxyRigAuditData,
  type RenderResult,
  type Rgba,
  type SceneCouplingAuditEntry,
} from "@pxgraph/core";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildDialogueAuditSheet, emitDialogueAuditOutputs } from "./contact-dialogue";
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

function pickScale(w: number, h: number): number {
  const m = Math.max(w, h);
  if (m <= 24) return 4;
  if (m <= 48) return 3;
  if (m <= 96) return 2;
  return 1;
}

/** R1: 上段=最終描画、下段=決定由来カラーマップ（Provenance）の比較シートを生成する。 */
export function buildProvenanceSheet(
  frames: readonly PixelBuffer[],
  provenanceFrames: readonly PixelBuffer[],
): PixelBuffer {
  const n = Math.min(frames.length, provenanceFrames.length, 8);
  const w = frames[0]?.width ?? 16;
  const h = frames[0]?.height ?? 16;
  const scale = pickScale(w, h);
  const cw = w * scale;
  const ch = h * scale;
  const pad = 8;
  const legendH = 12;
  const outW = pad + n * (cw + pad);
  const outH = pad + ch + pad + ch + pad + legendH + pad;
  const out = new PixelBuffer(outW, outH);
  fillRect(out, 0, 0, outW, outH, [18, 20, 28, 255]);

  for (let i = 0; i < n; i++) {
    const x0 = pad + i * (cw + pad);
    fillRect(out, x0, pad, cw, ch, [32, 36, 48, 255]);
    drawScaled(out, frames[i]!, x0, pad, scale);

    const y1 = pad + ch + pad;
    fillRect(out, x0, y1, cw, ch, [24, 26, 36, 255]);
    drawScaled(out, provenanceFrames[i]!, x0, y1, scale);
  }

  // Provenance 凡例スウォッチ帯（@pxgraph/core の PROVENANCE_COLORS を単一ソースとして使用）
  const swatchColors = PROVENANCE_COLORS;
  const ly = pad + ch + pad + ch + pad;
  const sw = Math.max(4, Math.floor((outW - pad * 2) / swatchColors.length) - 2);
  for (let si = 0; si < swatchColors.length; si++) {
    fillRect(out, pad + si * (sw + 2), ly, sw, legendH, swatchColors[si]!);
  }
  return out;
}

/** D1: 8 方向ターンテーブル + 矛盾ヒートマップ診断シートを生成する。 */
export function buildProxyDiagnosticSheet(audits: readonly ProxyRigAuditData[]): PixelBuffer {
  const first = audits[0];
  if (!first || first.turnaroundFrames.length === 0) return new PixelBuffer(32, 32);
  const w = first.turnaroundFrames[0]!.width;
  const h = first.turnaroundFrames[0]!.height;
  const scale = pickScale(w, h);
  const cw = w * scale;
  const ch = h * scale;
  const pad = 8;
  const cols = first.turnaroundFrames.length + 1; // 8 angles + heatmap
  const outW = pad + cols * (cw + pad);
  const outH = pad + audits.length * (ch + pad);
  const out = new PixelBuffer(outW, outH);
  fillRect(out, 0, 0, outW, outH, [18, 20, 30, 255]);

  for (let ri = 0; ri < audits.length; ri++) {
    const a = audits[ri]!;
    const y0 = pad + ri * (ch + pad);
    for (let ci = 0; ci < a.turnaroundFrames.length; ci++) {
      const x0 = pad + ci * (cw + pad);
      fillRect(out, x0, y0, cw, ch, [32, 36, 50, 255]);
      drawScaled(out, a.turnaroundFrames[ci]!, x0, y0, scale);
    }
    const hx = pad + a.turnaroundFrames.length * (cw + pad);
    fillRect(out, hx, y0, cw, ch, [24, 20, 34, 255]);
    drawScaled(out, a.contradictionHeatmap, hx, y0, scale);
  }
  return out;
}

/** D2: 破片 ID カラーマップ + 5 段階進行スナップショット診断シートを生成する。 */
export function buildFractureDiagnosticSheet(audits: readonly FractureAuditData[]): PixelBuffer {
  const first = audits[0];
  if (!first || first.stageFrames.length === 0) return new PixelBuffer(32, 32);
  const w = first.idMapBuffer.width;
  const h = first.idMapBuffer.height;
  const scale = pickScale(w, h);
  const cw = w * scale;
  const ch = h * scale;
  const pad = 8;
  const cols = 1 + first.stageFrames.length; // idMap + 5 stages
  const outW = pad + cols * (cw + pad);
  const outH = pad + audits.length * (ch + pad);
  const out = new PixelBuffer(outW, outH);
  fillRect(out, 0, 0, outW, outH, [16, 18, 28, 255]);

  for (let ri = 0; ri < audits.length; ri++) {
    const a = audits[ri]!;
    const y0 = pad + ri * (ch + pad);
    fillRect(out, pad, y0, cw, ch, [24, 24, 34, 255]);
    drawScaled(out, a.idMapBuffer, pad, y0, scale);
    for (let si = 0; si < a.stageFrames.length; si++) {
      const x0 = pad + (si + 1) * (cw + pad);
      fillRect(out, x0, y0, cw, ch, [30, 34, 46, 255]);
      drawScaled(out, a.stageFrames[si]!, x0, y0, scale);
    }
  }
  return out;
}

/** R2: パレット LUT（パレット × ファミリ × バンド）マトリクス確認シートを生成する。 */
export function buildLutMatrixSheet(lut: ComposedSceneLutData): PixelBuffer {
  const pSize = lut.palette.length;
  const fCount = lut.families.length;
  const bCount = lut.bands.length;
  const cellW = pSize <= 32 ? 8 : pSize <= 64 ? 5 : 3;
  const cellH = 8;
  const pad = 8;
  const famGap = 6;
  const outW = pad * 2 + pSize * cellW;
  const outH = pad * 2 + cellH + famGap + fCount * (bCount * cellH + famGap);
  const out = new PixelBuffer(outW, outH);
  fillRect(out, 0, 0, outW, outH, [16, 18, 26, 255]);

  // 最上段: 共有マスターパレット帯
  for (let bi = 0; bi < pSize; bi++) {
    fillRect(out, pad + bi * cellW, pad, cellW, cellH, lut.palette[bi]!);
  }
  // 下段: ファミリごとのバンド行
  let curY = pad + cellH + famGap;
  for (let fi = 0; fi < fCount; fi++) {
    for (let step = 0; step < bCount; step++) {
      const ty = fi * bCount + step;
      for (let bi = 0; bi < pSize; bi++) {
        const sp = (ty * pSize + bi) * 4;
        const col: Rgba = [
          lut.lutTexture.rgba[sp]!,
          lut.lutTexture.rgba[sp + 1]!,
          lut.lutTexture.rgba[sp + 2]!,
          255,
        ];
        fillRect(out, pad + bi * cellW, curY + step * cellH, cellW, cellH, col);
      }
    }
    curY += bCount * cellH + famGap;
  }
  return out;
}

/** D3: 接点監査クロップを 4x 拡大した BEFORE | AFTER | SEAM MASK ストリップシートを生成する。 */
export function buildCouplingsAuditSheet(audits: readonly SceneCouplingAuditEntry[]): PixelBuffer {
  const rows = audits.slice(0, 12);
  if (rows.length === 0) return new PixelBuffer(32, 32);
  const scale = 4;
  const pad = 8;
  let maxCw = 16;
  let totalH = pad;
  for (const r of rows) {
    maxCw = Math.max(maxCw, r.beforeCrop.width * scale);
    totalH += Math.max(16, r.beforeCrop.height * scale) + pad;
  }
  const outW = pad + (maxCw + pad) * 3;
  const out = new PixelBuffer(outW, totalH);
  fillRect(out, 0, 0, outW, totalH, [18, 20, 28, 255]);

  let y0 = pad;
  for (const r of rows) {
    const ch = Math.max(16, r.beforeCrop.height * scale);
    const xB = pad;
    const xA = pad + maxCw + pad;
    const xS = pad + (maxCw + pad) * 2;
    fillRect(out, xB, y0, maxCw, ch, [32, 36, 48, 255]);
    fillRect(out, xA, y0, maxCw, ch, [32, 36, 48, 255]);
    fillRect(out, xS, y0, maxCw, ch, [24, 24, 34, 255]);
    drawScaled(out, r.beforeCrop, xB, y0, scale);
    drawScaled(out, r.afterCrop, xA, y0, scale);
    drawScaled(out, r.seamMaskCrop, xS, y0, scale);
    y0 += ch + pad;
  }
  return out;
}

export interface ExpressiveRenderOutputs {
  provenanceContactPath?: string;
  proxyContactPath?: string;
  fractureContactPath?: string;
  dialogueContactPath?: string;
  dialogueJsonPath?: string;
}

/** `pxgraph render` / MCP `px_render` 向けの表現力診断シート書き出しヘルパー。 */
export function emitRenderExpressiveDiagnostics(
  res: RenderResult,
  flags: { showProvenance?: boolean; showProxy?: boolean; showFracture?: boolean; showDialogue?: boolean },
  resolvedOut: string,
  prefix: string,
): ExpressiveRenderOutputs {
  const out: ExpressiveRenderOutputs = {};
  if (flags.showProvenance && res.provenanceFrames && res.provenanceFrames.length > 0) {
    const sheet = buildProvenanceSheet(res.frames, res.provenanceFrames);
    const p = join(resolvedOut, `${prefix}.provenance.contact.png`);
    writeFileSync(p, encodePng(sheet.width, sheet.height, sheet.rgba));
    out.provenanceContactPath = p;
  }
  if (flags.showProxy && res.proxyAudits && res.proxyAudits.length > 0) {
    const sheet = buildProxyDiagnosticSheet(res.proxyAudits as readonly ProxyRigAuditData[]);
    const p = join(resolvedOut, `${prefix}.proxy.contact.png`);
    writeFileSync(p, encodePng(sheet.width, sheet.height, sheet.rgba));
    out.proxyContactPath = p;
  }
  if (flags.showFracture && res.fractureAudits && res.fractureAudits.length > 0) {
    const sheet = buildFractureDiagnosticSheet(res.fractureAudits as readonly FractureAuditData[]);
    const p = join(resolvedOut, `${prefix}.fracture.contact.png`);
    writeFileSync(p, encodePng(sheet.width, sheet.height, sheet.rgba));
    out.fractureContactPath = p;
  }
  if (flags.showDialogue) {
    Object.assign(out, emitDialogueAuditOutputs(res, resolvedOut, prefix));
  }
  return out;
}

/** `pxgraph render` 向け：表現力診断シートを書き出して標準出力へログ表示する。 */
export function emitAndLogRenderExpressiveDiagnostics(
  res: RenderResult,
  flags: { showProvenance?: boolean; showProxy?: boolean; showFracture?: boolean; showDialogue?: boolean },
  resolvedOut: string,
  prefix: string,
  scopeLabel?: string,
): void {
  if (!flags.showProvenance && !flags.showProxy && !flags.showFracture && !flags.showDialogue) return;
  const diagOut = emitRenderExpressiveDiagnostics(res, flags, resolvedOut, prefix);
  const ctx = scopeLabel ? `ノード "${scopeLabel}"` : "このグラフ";
  if (diagOut.provenanceContactPath) process.stdout.write(`由来確認シート: ${diagOut.provenanceContactPath}\n`);
  else if (flags.showProvenance) process.stdout.write(`注記: ${ctx}には表面解決（surface / pixel.resolve）由来データがありません。\n`);
  if (diagOut.proxyContactPath) process.stdout.write(`プロキシ診断シート: ${diagOut.proxyContactPath}\n`);
  else if (flags.showProxy) process.stdout.write(`注記: ${ctx}には draw.proxyRig 診断データがありません。\n`);
  if (diagOut.fractureContactPath) process.stdout.write(`破断進行シート: ${diagOut.fractureContactPath}\n`);
  else if (flags.showFracture) process.stdout.write(`注記: ${ctx}には vfx.fractureEngrave 診断データがありません。\n`);
  if (diagOut.dialogueContactPath) {
    process.stdout.write(`台詞確認シート: ${diagOut.dialogueContactPath}\n`);
    if (diagOut.dialogueJsonPath) process.stdout.write(`台詞監査 JSON: ${diagOut.dialogueJsonPath}\n`);
  } else if (flags.showDialogue) {
    process.stdout.write(`注記: ${ctx}には draw.dialogue 診断データがありません。\n`);
  }
}

/** MCP `px_render` 向け：要求された表現力診断シート PNG を base64 配列として生成する。 */
export function buildMcpExpressiveDiagnosticPngs(
  res: RenderResult,
  flags: { showProvenance?: boolean; showProxy?: boolean; showFracture?: boolean; showDialogue?: boolean },
  outDir?: string,
  baseName?: string,
): Array<{ kind: "provenance" | "proxy" | "fracture" | "dialogue"; png: Uint8Array; path?: string }> {
  const list: Array<{ kind: "provenance" | "proxy" | "fracture" | "dialogue"; png: Uint8Array; path?: string }> = [];
  const pushBuf = (kind: "provenance" | "proxy" | "fracture" | "dialogue", buf: PixelBuffer) => {
    const png = encodePng(buf.width, buf.height, buf.rgba);
    let path: string | undefined;
    if (outDir && baseName) {
      path = join(outDir, `${baseName}.${kind}.contact.png`);
      writeFileSync(path, png);
    }
    list.push({ kind, png, ...(path ? { path } : {}) });
  };
  if (flags.showProvenance && res.provenanceFrames?.length) {
    pushBuf("provenance", buildProvenanceSheet(res.frames, res.provenanceFrames));
  }
  if (flags.showProxy && res.proxyAudits?.length) {
    pushBuf("proxy", buildProxyDiagnosticSheet(res.proxyAudits as readonly ProxyRigAuditData[]));
  }
  if (flags.showFracture && res.fractureAudits?.length) {
    pushBuf("fracture", buildFractureDiagnosticSheet(res.fractureAudits as readonly FractureAuditData[]));
  }
  if (flags.showDialogue && res.dialogueAudits?.length) {
    pushBuf("dialogue", buildDialogueAuditSheet(res.frames, res.dialogueAudits as readonly DialogueAuditData[]));
  }
  return list;
}
