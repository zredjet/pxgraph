// E2 / E3 CLI: `pxgraph compose --audit-value` / `--audit-macro` 監査確認シート＆JSON 出力ビルダー。

import { PixelBuffer, type ComposedSceneResult, type Rgba } from "@pxgraph/core";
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

function blitDirect(dst: PixelBuffer, src: PixelBuffer, ox: number, oy: number): void {
  for (let y = 0; y < src.height; y++) {
    const dy = oy + y;
    if (dy < 0 || dy >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const dx = ox + x;
      if (dx < 0 || dx >= dst.width) continue;
      const sp = (y * src.width + x) * 4;
      if (src.rgba[sp + 3]! === 0) continue;
      const dp = (dy * dst.width + dx) * 4;
      dst.rgba[dp] = src.rgba[sp]!;
      dst.rgba[dp + 1] = src.rgba[sp + 1]!;
      dst.rgba[dp + 2] = src.rgba[sp + 2]!;
      dst.rgba[dp + 3] = 255;
    }
  }
}

function build2x2Sheet(panels: readonly [PixelBuffer, PixelBuffer, PixelBuffer, PixelBuffer]): PixelBuffer {
  const pw = panels[0].width;
  const ph = panels[0].height;
  const pad = 8;
  const outW = pad * 3 + pw * 2;
  const outH = pad * 3 + ph * 2;
  const out = new PixelBuffer(outW, outH);
  fillRect(out, 0, 0, outW, outH, [16, 18, 26, 255]);
  const coords: Array<[number, number]> = [
    [pad, pad],
    [pad * 2 + pw, pad],
    [pad, pad * 2 + ph],
    [pad * 2 + pw, pad * 2 + ph],
  ];
  for (let i = 0; i < 4; i++) {
    const [ox, oy] = coords[i]!;
    fillRect(out, ox, oy, pw, ph, [26, 28, 38, 255]);
    blitDirect(out, panels[i]!, ox, oy);
  }
  return out;
}

export interface ComposeDirectorAuditOutputs {
  valueContact?: string;
  valueJson?: string;
  outlineClassPng?: string;
  macroContact?: string;
  macroJson?: string;
}

export function buildValueAuditSheet(result: ComposedSceneResult): PixelBuffer | null {
  const va = result.valueAudit;
  if (!va || !result.frames[0]) return null;
  const f0 = result.frames[0];
  const notan0 = va.notanFrames[0] ?? f0;
  return build2x2Sheet([f0, notan0, va.zoneMapVisual, va.violationHeatmap]);
}

export function buildMacroAuditSheet(result: ComposedSceneResult): PixelBuffer | null {
  const ma = result.macroAudit;
  if (!ma || !result.frames[0]) return null;
  const f0 = result.frames[0];
  const panel4 = ma.isochroneVisual ?? ma.sparseOverlay;
  return build2x2Sheet([f0, ma.causeMapVisual, ma.sparseOverlay, panel4]);
}

export function emitComposeDirectorAudits(
  result: ComposedSceneResult,
  resolvedOut: string,
  sceneName: string,
): ComposeDirectorAuditOutputs {
  const out: ComposeDirectorAuditOutputs = {};

  if (result.valueAudit) {
    const va = result.valueAudit;
    const sheet = buildValueAuditSheet(result)!;
    const vPng = join(resolvedOut, `${sceneName}.value.contact.png`);
    writeFileSync(vPng, encodePng(sheet.width, sheet.height, sheet.rgba));
    out.valueContact = vPng;

    const vJson = join(resolvedOut, `${sceneName}.value.json`);
    writeFileSync(
      vJson,
      JSON.stringify(
        {
          version: 1,
          zoneMeanL: va.zoneMeanL,
          roleMeanL: va.roleMeanL,
          lodModifiedPixels: va.lodModifiedPixels,
          violations: va.violations,
          ...(va.walkShimmer ? { walkShimmer: va.walkShimmer } : {}),
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    out.valueJson = vJson;

    if (va.outlineClassFrames && va.outlineClassFrames[0]) {
      const oc0 = va.outlineClassFrames[0]!;
      const ocPath = join(resolvedOut, `${sceneName}.outline-class.png`);
      writeFileSync(ocPath, encodePng(oc0.width, oc0.height, oc0.rgba));
      out.outlineClassPng = ocPath;
    }
  }

  if (result.macroAudit) {
    const ma = result.macroAudit;
    const sheet = buildMacroAuditSheet(result)!;
    const mPng = join(resolvedOut, `${sceneName}.macro.contact.png`);
    writeFileSync(mPng, encodePng(sheet.width, sheet.height, sheet.rgba));
    out.macroContact = mPng;

    const mJson = join(resolvedOut, `${sceneName}.macro.json`);
    writeFileSync(
      mJson,
      JSON.stringify(
        {
          version: 1,
          maxRadiusPx: ma.maxRadiusPx,
          sparseChangedPixels: ma.sparseChangedPixels,
          sparseChangedCells: ma.sparseChangedCells,
          chunkHashes: ma.chunkHashes,
          dirtyChunks: ma.dirtyChunks,
          waveSchedules: ma.waveSchedules,
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    out.macroJson = mJson;
  }

  return out;
}
