// Wave 4: `pxgraph compose` / MCP `px_compose` 向けの R2 パレット LUT サイドカー＆D3 接点監査出力ヘルパー。

import { packSheet, type ComposedSceneResult } from "@pxgraph/core";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildCouplingsAuditSheet, buildLutMatrixSheet } from "./contact-expressive";
import { encodePng } from "./png";

export interface ComposeExpressiveOutputs {
  lutPng?: string;
  indexedPng?: string;
  lutJson?: string;
  lutContact?: string;
  couplingsContact?: string;
  couplingsJson?: string;
}

export function emitComposeExpressiveOutputs(
  result: ComposedSceneResult,
  resolvedOut: string,
  sceneName: string,
): ComposeExpressiveOutputs {
  const out: ComposeExpressiveOutputs = {};

  if (result.lutData) {
    const lut = result.lutData;
    const lutPng = join(resolvedOut, `${sceneName}.lut.png`);
    writeFileSync(lutPng, encodePng(lut.lutTexture.width, lut.lutTexture.height, lut.lutTexture.rgba));
    out.lutPng = lutPng;

    let indexedSheetSize: [number, number] | undefined;
    let indexedRects: ReadonlyArray<readonly [number, number, number, number]> | undefined;
    const frameW = lut.indexedFrames[0]?.width ?? result.width;
    const frameH = lut.indexedFrames[0]?.height ?? result.height;
    if (lut.indexedFrames.length > 0) {
      if (lut.indexedFrames.length === 1) {
        const single = lut.indexedFrames[0]!;
        indexedSheetSize = [single.width, single.height];
        indexedRects = [[0, 0, single.width, single.height]];
        const indexedPng = join(resolvedOut, `${sceneName}.indexed.png`);
        writeFileSync(indexedPng, encodePng(single.width, single.height, single.rgba));
        out.indexedPng = indexedPng;
      } else {
        const packed = packSheet(lut.indexedFrames, 0, 0, 1);
        indexedSheetSize = [packed.buffer.width, packed.buffer.height];
        indexedRects = packed.rects;
        const indexedPng = join(resolvedOut, `${sceneName}.indexed.png`);
        writeFileSync(indexedPng, encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba));
        out.indexedPng = indexedPng;
      }
    }

    const identityRow = lut.lutTexture.height > lut.families.length * lut.bands.length ? lut.families.length * lut.bands.length : null;
    const lutJson = join(resolvedOut, `${sceneName}.lut.json`);
    writeFileSync(
      lutJson,
      `${JSON.stringify(
        {
          version: 1,
          paletteSize: lut.palette.length,
          familyCount: lut.families.length,
          bandCount: lut.bands.length,
          identityRow,
          palette: lut.paletteHex,
          families: lut.families,
          bands: lut.bands,
          lutTextureSize: [lut.lutTexture.width, lut.lutTexture.height],
          frames: lut.indexedFrames.length,
          frameSize: [frameW, frameH],
          ...(indexedSheetSize ? { indexedSheetSize } : {}),
          ...(indexedRects ? { rects: indexedRects } : {}),
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    out.lutJson = lutJson;

    const matrix = buildLutMatrixSheet(lut);
    const lutContact = join(resolvedOut, `${sceneName}.lut.contact.png`);
    writeFileSync(lutContact, encodePng(matrix.width, matrix.height, matrix.rgba));
    out.lutContact = lutContact;
  }

  if (result.couplingAudits && result.couplingAudits.length > 0) {
    const cSheet = buildCouplingsAuditSheet(result.couplingAudits);
    const couplingsContact = join(resolvedOut, `${sceneName}.couplings.contact.png`);
    writeFileSync(couplingsContact, encodePng(cSheet.width, cSheet.height, cSheet.rgba));
    out.couplingsContact = couplingsContact;

    const couplingsJson = join(resolvedOut, `${sceneName}.couplings.json`);
    writeFileSync(
      couplingsJson,
      `${JSON.stringify(
        {
          version: 1,
          count: result.couplingAudits.length,
          audits: result.couplingAudits.map((a) => ({
            id: a.id,
            type: a.type,
            frame: a.frame,
            bbox: a.bbox,
            affectedPixels: a.affectedPixels,
          })),
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    out.couplingsJson = couplingsJson;
  }

  return out;
}
