// `pxgraph render` の一括比較・書き出しモード群
// （--all-locales / --all-looks / --sweep / --all-variants / --all-directions / --all-clips）。

import {
  VALID_DIRECTIONS,
  compileGraphText,
  packSheet,
  renderGraph,
  type Direction4,
  type EvaluatedEvent,
  type LookPreset,
  type PixelBuffer,
} from "@pxgraph/core";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { buildComparisonSheet, type ComparisonRowEntry } from "../contact";
import { emitDialogueAuditOutputs } from "../contact-dialogue";
import { detectPixelMetadata, type ExportAssetSheet, type ExportClipSpec } from "../export";
import { renderRpgMaker4DirFrames } from "../features/rpgmaker/tiles";
import { formatIssues } from "../format";
import { encodeGif } from "../gif";
import { encodePng } from "../png";
import { emitRenderEngineOutputs, type RenderBatchContext } from "./render-shared";

/** 一括比較・展開モード（--all-locales / --all-looks / --sweep / --all-variants / --all-directions / --all-clips）を処理する。該当しない場合は null。 */
export function runRenderBatchModes(ctx: RenderBatchContext): number | null {
  const {
    opts,
    text,
    rawJson,
    name,
    absFile,
    resolvedOut,
    resolvedStyleOverride,
    resolvedImageOverride,
    startedAt,
    baseLoad,
    baseStyleLoad,
    baseGraphLoad,
    externalLocales,
    flatExternalLocaleStrings,
  } = ctx;
  const {
    file,
    overrides,
    clipName,
    allClips,
    direction,
    allDirections,
    variantName,
    allVariants,
    sweepRaw,
    lookOverride,
    allLooks,
    locale,
    allLocales,
    showDialogue,
    strict,
    formats,
    manifest,
    codegen,
    codegenOut,
    rpgTileSize,
    rpgScale,
    rpgObject,
    rpgObjectAnimation,
    rpgWindow,
  } = opts;

  if (allLocales) {
    const probe = compileGraphText(text, {
      loadImage: baseLoad,
      loadStyle: baseStyleLoad,
      loadGraph: baseGraphLoad,
      basePath: absFile,
      ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
      ...(lookOverride ? { lookOverride } : {}),
      ...(overrides.size > 0 ? { overrides } : {}),
      ...(clipName ? { clip: clipName } : {}),
      ...(direction ? { direction } : {}),
      ...(variantName ? { variant: variantName } : {}),
      ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
      ...(flatExternalLocaleStrings ? { localeStrings: flatExternalLocaleStrings } : {}),
    });
    const langSet = new Set<string>();
    if (probe.graph?.locales) {
      for (const l of probe.graph.locales.keys()) langSet.add(l);
    }
    for (const l of externalLocales.keys()) langSet.add(l);
    const langList = [...langSet];
    if (langList.length === 0) {
      process.stderr.write(
        'ERROR [E_LOCALE] --all-locales: ロケールが定義されていません。\n  修正方法: グラフに "locales": { "ja": {...}, "en": {...} } を定義するか --locale-file を指定する。\n',
      );
      return 1;
    }

    const rows: ComparisonRowEntry[] = [];
    for (const lang of langList) {
      const c = compileGraphText(text, {
        loadImage: baseLoad,
        loadStyle: baseStyleLoad,
        loadGraph: baseGraphLoad,
        basePath: absFile,
        locale: lang,
        ...(externalLocales.has(lang)
          ? { localeStrings: externalLocales.get(lang) }
          : flatExternalLocaleStrings
            ? { localeStrings: flatExternalLocaleStrings }
            : {}),
        ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
        ...(lookOverride ? { lookOverride } : {}),
        ...(overrides.size > 0 ? { overrides } : {}),
        ...(clipName ? { clip: clipName } : {}),
        ...(direction ? { direction } : {}),
        ...(variantName ? { variant: variantName } : {}),
        ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
      });
      if (!c.graph) {
        process.stderr.write(formatIssues(c.issues) + "\n");
        return 1;
      }
      const r = renderGraph(c.graph, undefined, showDialogue ? { captureAudits: true } : undefined);
      if (r.redlineReport?.errors.length) {
        process.stderr.write(formatIssues([...r.redlineReport.errors]) + "\n");
        return 1;
      }
      if (showDialogue) emitDialogueAuditOutputs(r, resolvedOut, `${name}.${lang}`);
      writeFileSync(join(resolvedOut, `${name}.${lang}.sheet.png`), encodePng(r.sheet.buffer.width, r.sheet.buffer.height, r.sheet.buffer.rgba));
      rows.push({ label: `LOCALE ${lang.toUpperCase()}`, frames: r.frames });
    }
    const dark = buildComparisonSheet(rows, "dark", `LOCALES ${name}`);
    const light = buildComparisonSheet(rows, "light", `LOCALES ${name}`);
    const darkPath = join(resolvedOut, `${name}.locales.contact.png`);
    const lightPath = join(resolvedOut, `${name}.locales.contact.light.png`);
    writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
    writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
    process.stdout.write(`全 ${langList.length} ロケール (${langList.join(", ")}) を書き出しました: ${resolvedOut}\n`);
    process.stdout.write(`多言語比較シート(暗): ${darkPath}\n多言語比較シート(明): ${lightPath}\n所要時間: ${Date.now() - startedAt}ms\n`);
    return 0;
  }

  if (allLooks) {
    const looks: readonly LookPreset[] = ["none", "fc", "gb", "snes", "hd2d"];
    const rows: ComparisonRowEntry[] = [];
    for (const lk of looks) {
      const c = compileGraphText(text, {
        loadImage: baseLoad,
        loadStyle: baseStyleLoad,
        loadGraph: baseGraphLoad,
        basePath: absFile,
        lookOverride: lk,
        ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
        ...(overrides.size > 0 ? { overrides } : {}),
        ...(clipName ? { clip: clipName } : {}),
        ...(variantName ? { variant: variantName } : {}),
        ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
      });
      if (!c.graph) {
        process.stderr.write(formatIssues(c.issues) + "\n");
        return 1;
      }
      const r = renderGraph(c.graph, undefined, showDialogue ? { captureAudits: true } : undefined);
      if (r.redlineReport?.errors.length) {
        process.stderr.write(formatIssues([...r.redlineReport.errors]) + "\n");
        return 1;
      }
      if (showDialogue) emitDialogueAuditOutputs(r, resolvedOut, `${name}.${lk}`);
      const label = lk === "none" ? `ORIGINAL (${r.diagnostics.totalColors}C)` : `${lk.toUpperCase()} (${r.diagnostics.totalColors}C)`;
      rows.push({ label, frames: r.frames });
    }
    const dark = buildComparisonSheet(rows, "dark", `ERA LOOKS ${name}`);
    const light = buildComparisonSheet(rows, "light", `ERA LOOKS ${name}`);
    const darkPath = join(resolvedOut, `${name}.looks.contact.png`);
    const lightPath = join(resolvedOut, `${name}.looks.contact.light.png`);
    writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
    writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
    process.stdout.write(`時代別ルック比較シート(暗): ${darkPath}\n時代別ルック比較シート(明): ${lightPath}\n所要時間: ${Date.now() - startedAt}ms\n`);
    return 0;
  }

  if (sweepRaw) {
    const eq = sweepRaw.indexOf("=");
    const paramKey = sweepRaw.slice(0, eq);
    const values = sweepRaw
      .slice(eq + 1)
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (values.length === 0) {
      process.stderr.write("ERROR [E_CLI] --sweep: 1 つ以上の値をカンマ区切りで指定してください。\n  修正方法: --sweep bladeWidth=2,3,4\n");
      return 1;
    }
    const rows: ComparisonRowEntry[] = [];
    for (const v of values) {
      const ov = new Map(overrides);
      ov.set(paramKey, v);
      const c = compileGraphText(text, {
        loadImage: baseLoad,
        loadStyle: baseStyleLoad,
        loadGraph: baseGraphLoad,
        basePath: absFile,
        ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
        ...(lookOverride ? { lookOverride } : {}),
        overrides: ov,
        ...(clipName ? { clip: clipName } : {}),
        ...(variantName ? { variant: variantName } : {}),
        ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
      });
      if (!c.graph) {
        process.stderr.write(formatIssues(c.issues) + "\n");
        return 1;
      }
      const r = renderGraph(c.graph, undefined, showDialogue ? { captureAudits: true } : undefined);
      if (r.redlineReport?.errors.length) {
        process.stderr.write(formatIssues([...r.redlineReport.errors]) + "\n");
        return 1;
      }
      rows.push({ label: `${paramKey}=${v}`, frames: r.frames });
    }
    const dark = buildComparisonSheet(rows, "dark", `SWEEP ${name} (${paramKey})`);
    const light = buildComparisonSheet(rows, "light", `SWEEP ${name} (${paramKey})`);
    const darkPath = join(resolvedOut, `${name}.sweep.contact.png`);
    const lightPath = join(resolvedOut, `${name}.sweep.contact.light.png`);
    writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
    writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
    process.stdout.write(`スウィープ比較シート(暗): ${darkPath}\nスウィープ比較シート(明): ${lightPath}\n所要時間: ${Date.now() - startedAt}ms\n`);
    return 0;
  }

  if (allVariants) {
    const probe = compileGraphText(text, {
      loadImage: baseLoad,
      loadStyle: baseStyleLoad,
      loadGraph: baseGraphLoad,
      basePath: absFile,
      ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
      ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
    });
    if (!probe.graph) {
      process.stderr.write(formatIssues(probe.issues) + "\n");
      return 1;
    }
    if (probe.graph.variants.size === 0) {
      process.stderr.write("ERROR [E_VARIANT] --all-variants: グラフに variants が定義されていません。\n  修正方法: トップレベルに \"variants\": { ... } を定義する。\n");
      return 1;
    }
    const rows: ComparisonRowEntry[] = [];
    const variantManifest: Record<string, unknown> = {};
    let allVariantWarnings = 0;
    for (const vName of probe.graph.variants.keys()) {
      const c = compileGraphText(text, {
        loadImage: baseLoad,
        loadStyle: baseStyleLoad,
        loadGraph: baseGraphLoad,
        basePath: absFile,
        ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
        ...(lookOverride ? { lookOverride } : {}),
        variant: vName,
        ...(clipName ? { clip: clipName } : {}),
        ...(overrides.size > 0 ? { overrides } : {}),
        ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
      });
      if (!c.graph) {
        process.stderr.write(formatIssues(c.issues) + "\n");
        return 1;
      }
      const r = renderGraph(c.graph, undefined, showDialogue ? { captureAudits: true } : undefined);
      if (r.redlineReport?.errors.length) {
        process.stderr.write(formatIssues([...r.redlineReport.errors]) + "\n");
        return 1;
      }
      const vDir = join(resolvedOut, "variants", vName);
      mkdirSync(vDir, { recursive: true });
      if (showDialogue) emitDialogueAuditOutputs(r, vDir, `${name}_${vName}`);
      const vPng = encodePng(r.sheet.buffer.width, r.sheet.buffer.height, r.sheet.buffer.rgba);
      writeFileSync(join(vDir, `${name}_${vName}.sheet.png`), vPng);
      let vNormalPng: Uint8Array | undefined;
      if (r.sheet.normal && r.sheet.normalBuffer) {
        vNormalPng = encodePng(r.sheet.normalBuffer.width, r.sheet.normalBuffer.height, r.sheet.normalBuffer.rgba);
        writeFileSync(join(vDir, `${name}_${vName}.normal.png`), vNormalPng);
      }
      if (formats.length > 0 || manifest || codegen) {
        const extraMeta = detectPixelMetadata(c.graph, rawJson);
        let vDir4: ReturnType<typeof renderRpgMaker4DirFrames> = null;
        if (formats.includes("rpgmaker") && !rpgWindow && !extraMeta.autotile && !extraMeta.nineSlice && !c.graph.canvas.tile) {
          try {
            vDir4 = renderRpgMaker4DirFrames(text, absFile, c.graph, {
              variant: vName,
              ...(clipName ? { clip: clipName } : {}),
              ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
              ...(lookOverride ? { lookOverride } : {}),
              ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
              ...(overrides.size > 0 ? { overrides } : {}),
            });
          } catch (err) {
            process.stderr.write(
              `ERROR [E_RPGMAKER] render (--all-variants:${vName}): ${err instanceof Error ? err.message : String(err)}\n  修正方法: directions とクリップ設定を確認する。\n`,
            );
            return 1;
          }
        }
        const vExportSheet: ExportAssetSheet = {
          name: `${name}_${vName}`,
          source: basename(file),
          png: vPng,
          ...(vNormalPng ? { normalPng: vNormalPng } : {}),
          width: r.sheet.buffer.width,
          height: r.sheet.buffer.height,
          frameWidth: c.graph.canvas.width * r.sheet.scale,
          frameHeight: c.graph.canvas.height * r.sheet.scale,
          scale: r.sheet.scale,
          fps: c.graph.canvas.fps,
          ...(c.graph.canvas.frameDurations ? { frameDurations: c.graph.canvas.frameDurations } : {}),
          loop: c.graph.canvas.loop,
          tile: c.graph.canvas.tile,
          anchorPx: [c.graph.canvas.anchor[0] * r.sheet.scale, c.graph.canvas.anchor[1] * r.sheet.scale],
          rects: r.sheet.rects,
          rawFrames: r.frames,
          ...(extraMeta.autotile ? { autotile: extraMeta.autotile } : {}),
          ...(extraMeta.nineSlice ? { nineSlice: extraMeta.nineSlice } : {}),
          ...(vDir4 && vDir4.events.length > 0 ? { events: vDir4.events } : r.events && r.events.length > 0 ? { events: r.events } : {}),
          ...(vDir4 ? { rpgMakerDirFrames: vDir4.frames, ...(vDir4.clipUsed ? { rpgClipUsed: vDir4.clipUsed } : {}) } : {}),
          ...(rpgTileSize ? { rpgTileSize } : {}),
          ...(rpgScale !== undefined ? { rpgScale } : {}),
          ...(rpgObject ? { rpgObject: true } : {}),
          ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
          ...(rpgWindow ? { rpgWindow: true } : {}),
        };
        const emitRes = emitRenderEngineOutputs(vExportSheet, vDir, formats, manifest, codegen, codegenOut);
        if (!emitRes.ok) return 1;
        allVariantWarnings += emitRes.warnings.length;
      }
      allVariantWarnings += r.diagnostics.warnings.length;
      rows.push({ label: `${vName} (${r.diagnostics.totalColors}C)`, frames: r.frames });
      variantManifest[vName] = { colors: r.diagnostics.totalColors, warnings: r.diagnostics.warnings.length };
    }
    const dark = buildComparisonSheet(rows, "dark", `VARIANTS ${name}`);
    const light = buildComparisonSheet(rows, "light", `VARIANTS ${name}`);
    const darkPath = join(resolvedOut, `${name}.variants.contact.png`);
    const lightPath = join(resolvedOut, `${name}.variants.contact.light.png`);
    writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
    writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
    writeFileSync(join(resolvedOut, `${name}.variants.json`), JSON.stringify(variantManifest, null, 2) + "\n", "utf8");
    process.stdout.write(`全 ${rows.length} バリアントを書き出しました: ${join(resolvedOut, "variants")}\n`);
    process.stdout.write(`比較シート(暗): ${darkPath}\n比較シート(明): ${lightPath}\n所要時間: ${Date.now() - startedAt}ms\n`);
    if (strict && allVariantWarnings > 0) {
      process.stderr.write(`ERROR [E_STRICT] render (--all-variants): --strict により ${allVariantWarnings} 件の警告で終了しました。\n  修正方法: 出力された WARN を解消するか --strict を外す。\n`);
      return 1;
    }
    return 0;
  }

  if (allDirections) {
    const probe = compileGraphText(text, {
      loadImage: baseLoad,
      loadStyle: baseStyleLoad,
      loadGraph: baseGraphLoad,
      basePath: absFile,
      ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
      ...(clipName ? { clip: clipName } : {}),
      ...(variantName ? { variant: variantName } : {}),
      ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
    });
    if (!probe.graph) {
      process.stderr.write(formatIssues(probe.issues) + "\n");
      return 1;
    }
    const dirList: readonly Direction4[] = probe.graph.directions && probe.graph.directions.length > 0 ? probe.graph.directions : VALID_DIRECTIONS;
    const rows: ComparisonRowEntry[] = [];
    const allFrames: PixelBuffer[] = [];
    const clipSpecs: ExportClipSpec[] = [];
    const rpgFrames: Partial<Record<Direction4, PixelBuffer[]>> = {};
    const allEvents: EvaluatedEvent[] = [];
    let scale = 1;
    let padPx = 0;
    let allDirWarnings = 0;

    for (const dir of dirList) {
      const c = compileGraphText(text, {
        loadImage: baseLoad,
        loadStyle: baseStyleLoad,
        loadGraph: baseGraphLoad,
        basePath: absFile,
        direction: dir,
        ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
        ...(lookOverride ? { lookOverride } : {}),
        ...(clipName ? { clip: clipName } : {}),
        ...(variantName ? { variant: variantName } : {}),
        ...(overrides.size > 0 ? { overrides } : {}),
        ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
      });
      if (!c.graph) {
        process.stderr.write(formatIssues(c.issues) + "\n");
        return 1;
      }
      const r = renderGraph(c.graph, undefined, showDialogue ? { captureAudits: true } : undefined);
      if (r.redlineReport?.errors.length) {
        process.stderr.write(formatIssues([...r.redlineReport.errors]) + "\n");
        return 1;
      }
      allDirWarnings += c.issues.filter((i) => i.severity === "warning").length + r.diagnostics.warnings.length;
      scale = r.sheet.scale;
      padPx = r.sheet.paddingPx;
      const dDir = join(resolvedOut, "directions", dir);
      mkdirSync(dDir, { recursive: true });
      if (showDialogue) emitDialogueAuditOutputs(r, dDir, `${name}_${dir}`);
      writeFileSync(join(dDir, `${name}_${dir}.sheet.png`), encodePng(r.sheet.buffer.width, r.sheet.buffer.height, r.sheet.buffer.rgba));
      if (r.gif) {
        writeFileSync(
          join(dDir, `${name}_${dir}.gif`),
          encodeGif(r.frames, c.graph.canvas.fps, r.gif.scale, r.gif.bg, c.graph.canvas.loop, c.graph.canvas.frameDurations),
        );
      }
      const startFrame = allFrames.length;
      allFrames.push(...r.frames);
      rpgFrames[dir] = r.frames;
      const tagName = clipName ? `${clipName}_${dir}` : dir;
      clipSpecs.push({
        name: tagName,
        from: startFrame,
        to: allFrames.length - 1,
        fps: c.graph.canvas.fps,
        loop: c.graph.canvas.loop,
        ...(c.graph.canvas.frameDurations ? { frameDurations: c.graph.canvas.frameDurations } : {}),
      });
      if (r.events) {
        for (const ev of r.events) allEvents.push({ ...ev, frame: startFrame + ev.frame });
      }
      rows.push({ label: `${dir.toUpperCase()} (${r.frames.length}F)`, frames: r.frames });
    }

    const packedAll = packSheet(allFrames, 0, padPx, scale);
    const mergedPng = encodePng(packedAll.buffer.width, packedAll.buffer.height, packedAll.buffer.rgba);
    const mergedPath = join(resolvedOut, `${name}.directions.sheet.png`);
    writeFileSync(mergedPath, mergedPng);

    if (formats.length > 0 || manifest || codegen) {
      const extraMeta = detectPixelMetadata(probe.graph, rawJson);
      const isTileOrUi = Boolean(rpgWindow || extraMeta.autotile || extraMeta.nineSlice || probe.graph.canvas.tile);
      const anyDirDur = clipSpecs.some((cl) => cl.frameDurations !== undefined);
      const flatDirDurations = anyDirDur
        ? clipSpecs.flatMap((cl) => {
            const count = cl.to - cl.from + 1;
            const fallbackMs = Math.max(10, Math.round(1000 / Math.max(1, cl.fps)));
            return Array.from({ length: count }, (_, idx) => cl.frameDurations?.[idx] ?? fallbackMs);
          })
        : undefined;
      const exportSheet: ExportAssetSheet = {
        name,
        source: basename(file),
        png: mergedPng,
        width: packedAll.buffer.width,
        height: packedAll.buffer.height,
        frameWidth: probe.graph.canvas.width * scale,
        frameHeight: probe.graph.canvas.height * scale,
        scale,
        fps: probe.graph.canvas.fps,
        ...(flatDirDurations && flatDirDurations.length === packedAll.rects.length ? { frameDurations: flatDirDurations } : {}),
        loop: probe.graph.canvas.loop,
        tile: probe.graph.canvas.tile,
        anchorPx: [probe.graph.canvas.anchor[0] * scale, probe.graph.canvas.anchor[1] * scale],
        rects: packedAll.rects,
        clips: clipSpecs,
        rawFrames: allFrames,
        ...(extraMeta.autotile ? { autotile: extraMeta.autotile } : {}),
        ...(extraMeta.nineSlice ? { nineSlice: extraMeta.nineSlice } : {}),
        ...(allEvents.length > 0 ? { events: allEvents } : {}),
        ...(!isTileOrUi ? { rpgMakerDirFrames: rpgFrames } : {}),
        ...(clipName ? { rpgClipUsed: clipName } : {}),
        ...(rpgTileSize ? { rpgTileSize } : {}),
        ...(rpgScale !== undefined ? { rpgScale } : {}),
        ...(rpgObject ? { rpgObject: true } : {}),
        ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
        ...(rpgWindow ? { rpgWindow: true } : {}),
      };
      const emitRes = emitRenderEngineOutputs(exportSheet, resolvedOut, formats, manifest, codegen, codegenOut);
      if (!emitRes.ok) return 1;
      allDirWarnings += emitRes.warnings.length;
    }

    const dark = buildComparisonSheet(rows, "dark", `DIRECTIONS ${name}${clipName ? ` (${clipName})` : ""}`);
    const light = buildComparisonSheet(rows, "light", `DIRECTIONS ${name}${clipName ? ` (${clipName})` : ""}`);
    const darkPath = join(resolvedOut, `${name}.directions.contact.png`);
    const lightPath = join(resolvedOut, `${name}.directions.contact.light.png`);
    writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
    writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
    process.stdout.write(`全 ${dirList.length} 方向を書き出しました: ${mergedPath}\n`);
    process.stdout.write(`確認シート(暗): ${darkPath}\n確認シート(明): ${lightPath}\n所要時間: ${Date.now() - startedAt}ms\n`);
    if (strict && allDirWarnings > 0) return 1;
    return 0;
  }

  if (allClips) {
    const probe = compileGraphText(text, {
      loadImage: baseLoad,
      loadStyle: baseStyleLoad,
      loadGraph: baseGraphLoad,
      basePath: absFile,
      ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
      ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
    });
    if (!probe.graph) {
      process.stderr.write(formatIssues(probe.issues) + "\n");
      return 1;
    }
    if (probe.graph.clips.size === 0) {
      process.stderr.write("ERROR [E_CLIP] --all-clips: グラフに clips が定義されていません。\n  修正方法: トップレベルに \"clips\": { ... } を定義する。\n");
      return 1;
    }
    const rows: ComparisonRowEntry[] = [];
    const allAlbedoFrames: PixelBuffer[] = [];
    const allNormalFrames: PixelBuffer[] = [];
    const allSlotFrames = new Map<string, { z: number; frames: PixelBuffer[] }>();
    const clipsMeta: Record<
      string,
      {
        frames: number;
        fps: number;
        frameDurations?: readonly number[];
        loop: boolean;
        startFrame: number;
        rects: [number, number, number, number][];
      }
    > = {};
    let hasAnyNormal = false;
    let scale = 1;
    let padPx = 0;
    let allClipWarnings = 0;

    for (const [cName, cDef] of probe.graph.clips) {
      const c = compileGraphText(text, {
        loadImage: baseLoad,
        loadStyle: baseStyleLoad,
        loadGraph: baseGraphLoad,
        basePath: absFile,
        ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
        ...(lookOverride ? { lookOverride } : {}),
        clip: cName,
        ...(variantName ? { variant: variantName } : {}),
        ...(overrides.size > 0 ? { overrides } : {}),
        ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
      });
      if (!c.graph) {
        process.stderr.write(formatIssues(c.issues) + "\n");
        return 1;
      }
      const r = renderGraph(c.graph, undefined, showDialogue ? { captureAudits: true } : undefined);
      if (r.redlineReport?.errors.length) {
        process.stderr.write(formatIssues([...r.redlineReport.errors]) + "\n");
        return 1;
      }
      allClipWarnings += c.issues.filter((i) => i.severity === "warning").length + r.diagnostics.warnings.length;
      scale = r.sheet.scale;
      padPx = r.sheet.paddingPx;
      const cDir = join(resolvedOut, "clips", cName);
      mkdirSync(cDir, { recursive: true });
      if (showDialogue) emitDialogueAuditOutputs(r, cDir, `${name}_${cName}`);
      writeFileSync(join(cDir, `${name}_${cName}.sheet.png`), encodePng(r.sheet.buffer.width, r.sheet.buffer.height, r.sheet.buffer.rgba));
      if (r.gif) {
        writeFileSync(
          join(cDir, `${name}_${cName}.gif`),
          encodeGif(r.frames, c.graph.canvas.fps, r.gif.scale, r.gif.bg, c.graph.canvas.loop, c.graph.canvas.frameDurations),
        );
      }
      if (r.sheet.normal && r.sheet.normalBuffer && r.normalFrames) {
        hasAnyNormal = true;
        writeFileSync(join(cDir, `${name}_${cName}.normal.png`), encodePng(r.sheet.normalBuffer.width, r.sheet.normalBuffer.height, r.sheet.normalBuffer.rgba));
        allNormalFrames.push(...r.normalFrames);
      }
      if (r.slots && r.slots.length > 0) {
        for (const sl of r.slots) {
          let entry = allSlotFrames.get(sl.name);
          if (!entry) {
            entry = { z: sl.z, frames: [] };
            allSlotFrames.set(sl.name, entry);
          }
          entry.frames.push(...sl.frames);
        }
      }
      const startFrame = allAlbedoFrames.length;
      allAlbedoFrames.push(...r.frames);
      clipsMeta[cName] = {
        frames: cDef.frames,
        fps: cDef.fps,
        ...(c.graph.canvas.frameDurations ? { frameDurations: c.graph.canvas.frameDurations } : {}),
        loop: cDef.loop,
        startFrame,
        rects: [],
      };
      rows.push({ label: `${cName} ${cDef.frames}F ${cDef.fps}FPS${cDef.loop ? " LOOP" : ""}`, frames: r.frames });
    }

    const packedAll = packSheet(allAlbedoFrames, 0, padPx, scale);
    const clipSpecs: ExportClipSpec[] = [];
    for (const [cName, entry] of Object.entries(clipsMeta)) {
      entry.rects = packedAll.rects.slice(entry.startFrame, entry.startFrame + entry.frames);
      clipSpecs.push({
        name: cName,
        from: entry.startFrame,
        to: entry.startFrame + entry.frames - 1,
        fps: entry.fps,
        loop: entry.loop,
        ...(entry.frameDurations ? { frameDurations: entry.frameDurations } : {}),
      });
    }
    const anyClipDur = clipSpecs.some((cl) => cl.frameDurations !== undefined);
    const flatClipDurations = anyClipDur
      ? clipSpecs.flatMap((cl) => {
          const count = cl.to - cl.from + 1;
          const fallbackMs = Math.max(10, Math.round(1000 / Math.max(1, cl.fps)));
          return Array.from({ length: count }, (_, idx) => cl.frameDurations?.[idx] ?? fallbackMs);
        })
      : undefined;
    const mergedPng = encodePng(packedAll.buffer.width, packedAll.buffer.height, packedAll.buffer.rgba);
    const mergedSheetPath = join(resolvedOut, `${name}.clips.sheet.png`);
    const mergedMetaPath = join(resolvedOut, `${name}.clips.sheet.json`);
    writeFileSync(mergedSheetPath, mergedPng);
    writeFileSync(
      mergedMetaPath,
      JSON.stringify(
        {
          name,
          size: [probe.graph.canvas.width, probe.graph.canvas.height],
          anchor: probe.graph.canvas.anchor,
          scale,
          sheetSize: [packedAll.buffer.width, packedAll.buffer.height],
          clips: clipsMeta,
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    let mergedNormalPng: Uint8Array | undefined;
    if (hasAnyNormal && allNormalFrames.length === allAlbedoFrames.length) {
      const packedNorm = packSheet(allNormalFrames, 0, padPx, scale);
      mergedNormalPng = encodePng(packedNorm.buffer.width, packedNorm.buffer.height, packedNorm.buffer.rgba);
      writeFileSync(join(resolvedOut, `${name}.clips.normal.png`), mergedNormalPng);
    }

    if (formats.length > 0 || manifest || codegen) {
      const extraMeta = detectPixelMetadata(probe.graph, rawJson);
      const clipLocaleStrings =
        locale && externalLocales.has(locale) ? externalLocales.get(locale) : flatExternalLocaleStrings;
      let dir4Result: ReturnType<typeof renderRpgMaker4DirFrames> = null;
      if (formats.includes("rpgmaker") && !rpgWindow && !extraMeta.autotile && !extraMeta.nineSlice && !probe.graph.canvas.tile) {
        try {
          dir4Result = renderRpgMaker4DirFrames(text, absFile, probe.graph, {
            ...(variantName ? { variant: variantName } : {}),
            ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
            ...(lookOverride ? { lookOverride } : {}),
            ...(locale ? { locale } : {}),
            ...(clipLocaleStrings ? { localeStrings: clipLocaleStrings } : {}),
            ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
            ...(overrides.size > 0 ? { overrides } : {}),
          });
        } catch (err) {
          process.stderr.write(
            `ERROR [E_RPGMAKER] render (--all-clips): ${err instanceof Error ? err.message : String(err)}\n  修正方法: directions とクリップ設定を確認する。\n`,
          );
          return 1;
        }
        if (dir4Result) allClipWarnings += dir4Result.warnings.length;
      }
      const aseLayers =
        allSlotFrames.size > 0
          ? [...allSlotFrames.entries()].sort(([, a], [, b]) => a.z - b.z).map(([sName, entry]) => ({ name: sName, frames: entry.frames }))
          : undefined;
      const exportSheet: ExportAssetSheet = {
        name,
        source: basename(file),
        png: mergedPng,
        ...(mergedNormalPng ? { normalPng: mergedNormalPng } : {}),
        width: packedAll.buffer.width,
        height: packedAll.buffer.height,
        frameWidth: probe.graph.canvas.width * scale,
        frameHeight: probe.graph.canvas.height * scale,
        scale,
        fps: probe.graph.canvas.fps,
        ...(flatClipDurations && flatClipDurations.length === packedAll.rects.length ? { frameDurations: flatClipDurations } : {}),
        loop: probe.graph.canvas.loop,
        tile: probe.graph.canvas.tile,
        anchorPx: [probe.graph.canvas.anchor[0] * scale, probe.graph.canvas.anchor[1] * scale],
        rects: packedAll.rects,
        clips: clipSpecs,
        rawFrames: allAlbedoFrames,
        ...(extraMeta.autotile ? { autotile: extraMeta.autotile } : {}),
        ...(extraMeta.nineSlice ? { nineSlice: extraMeta.nineSlice } : {}),
        ...(dir4Result && dir4Result.events.length > 0 ? { events: dir4Result.events } : {}),
        ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
        ...(rpgTileSize ? { rpgTileSize } : {}),
        ...(rpgScale !== undefined ? { rpgScale } : {}),
        ...(rpgObject ? { rpgObject: true } : {}),
        ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
        ...(rpgWindow ? { rpgWindow: true } : {}),
        ...(aseLayers ? { asepriteLayers: aseLayers } : {}),
      };
      const emitRes = emitRenderEngineOutputs(exportSheet, resolvedOut, formats, manifest, codegen, codegenOut);
      if (!emitRes.ok) return 1;
      allClipWarnings += emitRes.warnings.length;
    }

    const dark = buildComparisonSheet(rows, "dark", `CLIPS ${name}`);
    const light = buildComparisonSheet(rows, "light", `CLIPS ${name}`);
    const darkPath = join(resolvedOut, `${name}.clips.contact.png`);
    const lightPath = join(resolvedOut, `${name}.clips.contact.light.png`);
    writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
    writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
    process.stdout.write(`全 ${rows.length} クリップを書き出しました: ${mergedSheetPath}\n`);
    process.stdout.write(`確認シート(暗): ${darkPath}\n確認シート(明): ${lightPath}\n所要時間: ${Date.now() - startedAt}ms\n`);
    if (strict && allClipWarnings > 0) return 1;
    return 0;
  }

  return null;
}
