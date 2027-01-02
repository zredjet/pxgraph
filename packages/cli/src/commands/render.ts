// `pxgraph render` コマンド本体（単一グラフ描画・--watch）。

import {
  compileGraphText,
  formatPaletteSummary,
  packSheet,
  parseJson,
  renderGraph,
  suggest,
  type CompileOptions,
  type JsonValue,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  buildA11ySheet,
  buildChannelsPreviewSheet,
  buildComparisonSheet,
  buildContactSheet,
  buildNormalPreviewSheet,
  buildSocketsOverlaySheet,
  type ComparisonRowEntry,
} from "../contact";
import { emitAndLogRenderExpressiveDiagnostics } from "../contact-expressive";
import { detectPixelMetadata, type ExportAssetSheet } from "../export";
import { renderRpgMaker4DirFrames } from "../features/rpgmaker/tiles";
import { formatDiagnosticsTable, formatIssues } from "../format";
import { encodeGif } from "../gif";
import { makeGraphLoader, makeStyleLoader } from "../loaders";
import { makeImageLoader, stripExt } from "../operations/define";
import { encodePng, scaleNearestRgba } from "../png";
import { runRenderBatchModes } from "./render-modes";
import { emitRenderEngineOutputs, parseRenderCliArgs, type RenderCliOptions } from "./render-shared";

function runRenderOnce(opts: RenderCliOptions): number {
  const {
    file,
    outDir,
    targetNodes,
    overrides,
    imageOverride,
    clipName,
    direction,
    variantName,
    gridFrame,
    showAnchor,
    showValue,
    styleOverride,
    lookOverride,
    splitSlots, showSockets, showProvenance, showProxy, showFracture, showDialogue, checkA11y,
    locale,
    localeFile,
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

  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    process.stderr.write(`ERROR [E_IO] ${file}: ファイルを読み込めません（${err instanceof Error ? err.message : String(err)}）。\n  修正方法: パスが存在するか確認する。\n`);
    return 1;
  }

  const startedAt = Date.now();
  const name = stripExt(file);
  const resolvedOut = resolve(outDir ?? join("out", name));
  mkdirSync(resolvedOut, { recursive: true });
  const baseLoad = makeImageLoader(file);
  const baseStyleLoad = makeStyleLoader(file);
  const baseGraphLoad = makeGraphLoader(file);
  const absFile = resolve(file);
  const resolvedStyleOverride = styleOverride ? resolve(styleOverride) : undefined;
  const resolvedImageOverride = imageOverride ? resolve(imageOverride) : undefined;
  const rawJson = parseJson(text).value;

  const externalLocales = new Map<string, Record<string, string>>();
  let flatExternalLocaleStrings: Record<string, string> | undefined;
  if (localeFile) {
    const absLoc = resolve(localeFile);
    if (!existsSync(absLoc)) {
      process.stderr.write(`ERROR [E_IO] --locale-file: ファイルが見つかりません（${localeFile}）。\n  修正方法: JSON ファイルのパスを確認する。\n`);
      return 1;
    }
    const parsedLoc = parseJson(readFileSync(absLoc, "utf8"));
    if (!parsedLoc.value || typeof parsedLoc.value !== "object" || Array.isArray(parsedLoc.value)) {
      process.stderr.write(`ERROR [E_LOCALE] --locale-file: JSON オブジェクトを指定してください。\n  修正方法: { "ja": { "title": "..." }, "en": { "title": "..." } } の形式で書く。\n`);
      return 1;
    }
    const vals = Object.entries(parsedLoc.value as Record<string, JsonValue>);
    const isNested = vals.some(([, v]) => typeof v === "object" && v !== null && !Array.isArray(v));
    if (isNested) {
      for (const [lang, rawDict] of vals) {
        if (typeof rawDict === "object" && rawDict !== null && !Array.isArray(rawDict)) {
          const d: Record<string, string> = {};
          for (const [k, v] of Object.entries(rawDict)) {
            if (typeof v === "string") d[k] = v;
          }
          externalLocales.set(lang, d);
        }
      }
    } else {
      flatExternalLocaleStrings = {};
      for (const [k, v] of vals) {
        if (typeof v === "string") flatExternalLocaleStrings[k] = v;
      }
    }
  }

  const batchResult = runRenderBatchModes({
    opts,
    text,
    rawJson,
    name,
    absFile,
    resolvedOut,
    ...(resolvedStyleOverride ? { resolvedStyleOverride } : {}),
    ...(resolvedImageOverride ? { resolvedImageOverride } : {}),
    startedAt,
    baseLoad,
    baseStyleLoad,
    baseGraphLoad,
    externalLocales,
    ...(flatExternalLocaleStrings ? { flatExternalLocaleStrings } : {}),
  });
  if (batchResult !== null) return batchResult;

  const activeLocaleStrings =
    locale && externalLocales.has(locale)
      ? externalLocales.get(locale)
      : flatExternalLocaleStrings ?? (externalLocales.size > 0 ? externalLocales.values().next().value : undefined);

  const compileOpts: CompileOptions = {
    loadImage: baseLoad,
    loadStyle: baseStyleLoad,
    loadGraph: baseGraphLoad,
    basePath: absFile,
    assetId: name,
    ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
    ...(lookOverride ? { lookOverride } : {}),
    ...(overrides.size > 0 ? { overrides } : {}),
    ...(clipName ? { clip: clipName } : {}),
    ...(direction ? { direction } : {}),
    ...(variantName ? { variant: variantName } : {}),
    ...(locale ? { locale } : {}),
    ...(activeLocaleStrings ? { localeStrings: activeLocaleStrings } : {}),
    ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
  };
  const compiled = compileGraphText(text, compileOpts);
  if (compiled.issues.length > 0) {
    const stream = compiled.issues.some((i) => i.severity === "error") ? process.stderr : process.stdout;
    stream.write(formatIssues(compiled.issues) + "\n");
  }
  if (!compiled.graph) return 1;

  const graph = compiled.graph;

  if (targetNodes.length > 0) {
    if (graph.redlines && graph.redlines.corrections.length > 0) {
      const fullCheck = renderGraph(graph);
      if (fullCheck.redlineReport?.errors.length) {
        process.stderr.write(formatIssues([...fullCheck.redlineReport.errors]) + "\n");
        return 1;
      }
    }
    for (const nodeId of targetNodes) {
      if (!graph.nodes.has(nodeId) && !graph.partInstances.has(nodeId)) {
        const cand = suggest(nodeId, [...graph.nodes.keys(), ...graph.partInstances.keys()]);
        process.stderr.write(
          `ERROR [E_REF] --node ${nodeId}: グラフにノード "${nodeId}" は存在しません。\n  修正方法: ${cand ? `"${cand}" の打ち間違いですか？` : `定義済みノード: ${[...graph.nodes.keys()].join(", ")}`}\n`,
        );
        return 1;
      }
      const res = renderGraph(graph, nodeId, showProxy || showFracture || showDialogue ? { captureAudits: true } : undefined);
      const dark = buildContactSheet(res.frames, graph.canvas, {
        theme: "dark",
        gridFrame,
        showAnchor,
        showValue,
        allColorsHex: res.diagnostics.allColorsHex,
        title: `${name} NODE:${nodeId}`,
      });
      const light = buildContactSheet(res.frames, graph.canvas, {
        theme: "light",
        gridFrame,
        showAnchor,
        showValue,
        allColorsHex: res.diagnostics.allColorsHex,
        title: `${name} NODE:${nodeId}`,
      });
      const darkPath = join(resolvedOut, `${name}.node.${nodeId}.contact.png`);
      const lightPath = join(resolvedOut, `${name}.node.${nodeId}.contact.light.png`);
      writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
      writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
      emitAndLogRenderExpressiveDiagnostics(res, { showProvenance, showProxy, showFracture, showDialogue }, resolvedOut, `${name}.node.${nodeId}`, nodeId);
      process.stdout.write(`--- node: ${nodeId} ---\n`);
      process.stdout.write(formatDiagnosticsTable(res.diagnostics, graph.canvas) + "\n");
      if (res.diagnostics.warnings.length > 0) process.stdout.write(formatIssues(res.diagnostics.warnings) + "\n");
      process.stdout.write(`確認シート(暗): ${darkPath}\n確認シート(明): ${lightPath}\n`);
    }
    return 0;
  }

  const res = renderGraph(graph, undefined, showProxy || showFracture || showDialogue ? { captureAudits: true } : undefined);
  if (res.redlineReport?.errors.length) {
    process.stderr.write(formatIssues([...res.redlineReport.errors]) + "\n");
    return 1;
  }
  const isSetPreview = overrides.size > 0;
  const prefix = isSetPreview ? `${name}.set` : name;

  const dark = buildContactSheet(res.frames, graph.canvas, {
    theme: "dark",
    gridFrame,
    showAnchor,
    showValue,
    allColorsHex: res.diagnostics.allColorsHex,
    title: `${name} ${graph.canvas.width}X${graph.canvas.height}${graph.canvas.frames > 1 ? ` ${graph.canvas.frames}F` : ""}${graph.canvas.tile ? " TILE" : ""}`,
  });
  const light = buildContactSheet(res.frames, graph.canvas, {
    theme: "light",
    gridFrame,
    showAnchor,
    showValue,
    allColorsHex: res.diagnostics.allColorsHex,
    title: `${name} ${graph.canvas.width}X${graph.canvas.height}${graph.canvas.frames > 1 ? ` ${graph.canvas.frames}F` : ""}${graph.canvas.tile ? " TILE" : ""}`,
  });

  const darkPath = join(resolvedOut, `${prefix}.contact.png`);
  const lightPath = join(resolvedOut, `${prefix}.contact.light.png`);
  writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
  writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));

  if (!isSetPreview) {
    if (res.hasSheetOutput) {
      const sheetPng = encodePng(res.sheet.buffer.width, res.sheet.buffer.height, res.sheet.buffer.rgba);
      const sheetPngPath = join(resolvedOut, `${name}.sheet.png`);
      const sheetJsonPath = join(resolvedOut, `${name}.sheet.json`);
      writeFileSync(sheetPngPath, sheetPng);
      const meta = {
        name,
        size: [graph.canvas.width, graph.canvas.height],
        frames: graph.canvas.frames,
        fps: graph.canvas.fps,
        ...(graph.canvas.frameDurations ? { frameDurations: graph.canvas.frameDurations } : {}),
        loop: graph.canvas.loop,
        tile: graph.canvas.tile,
        anchor: graph.canvas.anchor,
        scale: res.sheet.scale,
        sheetSize: [res.sheet.buffer.width, res.sheet.buffer.height],
        rects: res.sheet.rects,
        palette: formatPaletteSummary(graph.palette),
      };
      writeFileSync(sheetJsonPath, JSON.stringify(meta, null, 2) + "\n", "utf8");
      process.stdout.write(`成果物(sheet): ${sheetPngPath}\n`);

      let normalPng: Uint8Array | undefined;
      if (res.sheet.normal && res.sheet.normalBuffer && res.normalFrames) {
        const normalPngPath = join(resolvedOut, `${name}.normal.png`);
        normalPng = encodePng(res.sheet.normalBuffer.width, res.sheet.normalBuffer.height, res.sheet.normalBuffer.rgba);
        writeFileSync(normalPngPath, normalPng);
        const normPreview = buildNormalPreviewSheet(res.frames, res.normalFrames, "dark", `NORMAL ${name}`);
        writeFileSync(join(resolvedOut, `${name}.normal.contact.png`), encodePng(normPreview.width, normPreview.height, normPreview.rgba));
        process.stdout.write(`成果物(normal): ${normalPngPath}\n`);
      }

      let emissivePng: Uint8Array | undefined;
      if (res.sheet.emissive && res.sheet.emissiveBuffer) {
        const emPath = join(resolvedOut, `${name}.emissive.png`);
        emissivePng = encodePng(res.sheet.emissiveBuffer.width, res.sheet.emissiveBuffer.height, res.sheet.emissiveBuffer.rgba);
        writeFileSync(emPath, emissivePng);
        process.stdout.write(`成果物(emissive): ${emPath}\n`);
      }
      let specularPng: Uint8Array | undefined;
      if (res.sheet.specular && res.sheet.specularBuffer) {
        const spPath = join(resolvedOut, `${name}.specular.png`);
        specularPng = encodePng(res.sheet.specularBuffer.width, res.sheet.specularBuffer.height, res.sheet.specularBuffer.rgba);
        writeFileSync(spPath, specularPng);
        process.stdout.write(`成果物(specular): ${spPath}\n`);
      }
      if (res.emissiveFrames || res.specularFrames) {
        const chSheet = buildChannelsPreviewSheet(
          res.frames,
          {
            ...(res.normalFrames ? { normal: res.normalFrames } : {}),
            ...(res.emissiveFrames ? { emissive: res.emissiveFrames } : {}),
            ...(res.specularFrames ? { specular: res.specularFrames } : {}),
          },
          "dark",
          `HD-2D CHANNELS ${name}`,
        );
        const chPath = join(resolvedOut, `${name}.channels.contact.png`);
        writeFileSync(chPath, encodePng(chSheet.width, chSheet.height, chSheet.rgba));
        process.stdout.write(`マルチチャンネル確認シート: ${chPath}\n`);
      }

      let exportExtraWarnings = 0;
      if (formats.length > 0 || manifest || codegen) {
        const extraMeta = detectPixelMetadata(graph, rawJson);
        let dir4Result: ReturnType<typeof renderRpgMaker4DirFrames> = null;
        if (formats.includes("rpgmaker") && !rpgWindow && !extraMeta.autotile && !extraMeta.nineSlice && !graph.canvas.tile) {
          try {
            dir4Result = renderRpgMaker4DirFrames(text, absFile, graph, {
              ...(variantName ? { variant: variantName } : {}),
              ...(clipName ? { clip: clipName } : {}),
              ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
              ...(lookOverride ? { lookOverride } : {}),
              ...(locale ? { locale } : {}),
              ...(activeLocaleStrings ? { localeStrings: activeLocaleStrings } : {}),
              ...(resolvedImageOverride ? { imageOverride: resolvedImageOverride } : {}),
              ...(overrides.size > 0 ? { overrides } : {}),
            });
          } catch (err) {
            process.stderr.write(
              `ERROR [E_RPGMAKER] render: ${err instanceof Error ? err.message : String(err)}\n  修正方法: directions とクリップ設定を確認する。\n`,
            );
            return 1;
          }
          if (dir4Result) exportExtraWarnings += dir4Result.warnings.length;
        }
        const effectiveEvents = dir4Result ? dir4Result.events : res.events;
        const exportSheet: ExportAssetSheet = {
          name,
          source: basename(file),
          png: sheetPng,
          ...(normalPng ? { normalPng } : {}),
          ...(emissivePng ? { emissivePng } : {}),
          ...(specularPng ? { specularPng } : {}),
          width: res.sheet.buffer.width,
          height: res.sheet.buffer.height,
          frameWidth: graph.canvas.width * res.sheet.scale,
          frameHeight: graph.canvas.height * res.sheet.scale,
          scale: res.sheet.scale,
          fps: graph.canvas.fps,
          ...(graph.canvas.frameDurations ? { frameDurations: graph.canvas.frameDurations } : {}),
          loop: graph.canvas.loop,
          tile: graph.canvas.tile,
          anchorPx: [graph.canvas.anchor[0] * res.sheet.scale, graph.canvas.anchor[1] * res.sheet.scale],
          rects: res.sheet.rects,
          rawFrames: res.frames,
          ...(extraMeta.autotile ? { autotile: extraMeta.autotile } : {}),
          ...(extraMeta.nineSlice ? { nineSlice: extraMeta.nineSlice } : {}),
          ...(effectiveEvents && effectiveEvents.length > 0 ? { events: effectiveEvents } : {}),
          ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
          ...(rpgTileSize ? { rpgTileSize } : {}),
          ...(rpgScale !== undefined ? { rpgScale } : {}),
          ...(rpgObject ? { rpgObject: true } : {}),
          ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
          ...(rpgWindow ? { rpgWindow: true } : {}),
          ...(res.slots && res.slots.length > 0
            ? { asepriteLayers: [...res.slots].sort((a, b) => a.z - b.z).map((s) => ({ name: s.name, frames: s.frames })) }
            : res.parallaxLayers && res.parallaxLayers.length > 0
              ? { asepriteLayers: res.parallaxLayers.map((pl) => ({ name: pl.name, frames: pl.frames })) }
              : {}),
        };
        const emitRes = emitRenderEngineOutputs(exportSheet, resolvedOut, formats, manifest, codegen, codegenOut);
        if (!emitRes.ok) return 1;
        exportExtraWarnings += emitRes.warnings.length;
      }
      if (strict && exportExtraWarnings > 0) return 1;
    }

    if (res.gif) {
      const gifPath = join(resolvedOut, `${name}.gif`);
      const gifBuf = encodeGif(res.frames, graph.canvas.fps, res.gif.scale, res.gif.bg, res.gif.loop, graph.canvas.frameDurations);
      writeFileSync(gifPath, gifBuf);
      process.stdout.write(`成果物(gif): ${gifPath}\n`);
    }

    if (res.sequence) {
      const seqDir = join(resolvedOut, "frames");
      mkdirSync(seqDir, { recursive: true });
      for (let i = 0; i < res.frames.length; i++) {
        const f = res.frames[i]!;
        const scaled = scaleNearestRgba(f.rgba, f.width, f.height, res.sequence.scale);
        const num = String(res.sequence.startIndex + i).padStart(res.sequence.digits, "0");
        writeFileSync(join(seqDir, `${name}_${num}.png`), encodePng(scaled.width, scaled.height, scaled.rgba));
        if (res.sequence.normal && res.normalFrames?.[i]) {
          const nf = res.normalFrames[i]!;
          const nScaled = scaleNearestRgba(nf.rgba, nf.width, nf.height, res.sequence.scale);
          writeFileSync(join(seqDir, `${name}_${num}_normal.png`), encodePng(nScaled.width, nScaled.height, nScaled.rgba));
        }
        if (res.sequence.emissive && res.emissiveFrames?.[i]) {
          const ef = res.emissiveFrames[i]!;
          const eScaled = scaleNearestRgba(ef.rgba, ef.width, ef.height, res.sequence.scale);
          writeFileSync(join(seqDir, `${name}_${num}_emissive.png`), encodePng(eScaled.width, eScaled.height, eScaled.rgba));
        }
        if (res.sequence.specular && res.specularFrames?.[i]) {
          const sf = res.specularFrames[i]!;
          const sScaled = scaleNearestRgba(sf.rgba, sf.width, sf.height, res.sequence.scale);
          writeFileSync(join(seqDir, `${name}_${num}_specular.png`), encodePng(sScaled.width, sScaled.height, sScaled.rgba));
        }
      }
      process.stdout.write(`成果物(sequence): ${seqDir} (${res.frames.length} 枚)\n`);
    }

    if (res.parallaxLayers && res.parallaxLayers.length > 0) {
      const layersDir = join(resolvedOut, "layers");
      mkdirSync(layersDir, { recursive: true });
      const manifestLayers: Array<{ index: number; name: string; node: string; speed: number; file: string }> = [];
      const layerRows: ComparisonRowEntry[] = [];
      for (let i = 0; i < res.parallaxLayers.length; i++) {
        const pl = res.parallaxLayers[i]!;
        const packedL = packSheet(pl.frames, 0, 0, res.sheet.scale);
        const fName = `${String(i).padStart(2, "0")}_${pl.name}.png`;
        writeFileSync(join(layersDir, fName), encodePng(packedL.buffer.width, packedL.buffer.height, packedL.buffer.rgba));
        manifestLayers.push({ index: i, name: pl.name, node: pl.node, speed: pl.speed, file: `layers/${fName}` });
        layerRows.push({ label: `L${i} ${pl.name} (x${pl.speed})`, frames: pl.frames });
      }
      layerRows.push({ label: "COMBINED", frames: res.frames });
      const pDark = buildComparisonSheet(layerRows, "dark", `PARALLAX ${name}`);
      writeFileSync(join(resolvedOut, `${name}.parallax.contact.png`), encodePng(pDark.width, pDark.height, pDark.rgba));
      writeFileSync(
        join(resolvedOut, `${name}.parallax.json`),
        JSON.stringify(
          { name, size: [graph.canvas.width, graph.canvas.height], frames: graph.canvas.frames, fps: graph.canvas.fps, layers: manifestLayers },
          null,
          2,
        ) + "\n",
        "utf8",
      );
      process.stdout.write(`成果物(parallax): ${layersDir} (${res.parallaxLayers.length} 層)\n`);
    }

    if (res.slots && res.slots.length > 0 && splitSlots) {
      const slotsDir = join(resolvedOut, "slots");
      mkdirSync(slotsDir, { recursive: true });
      const slotManifest: Array<{ name: string; node: string; z: number; sheet: string; normal?: string; emissive?: string; specular?: string }> = [];
      const slotRows: ComparisonRowEntry[] = [];
      for (const sl of res.slots) {
        const packedS = packSheet(sl.frames, res.sheet.columns, res.sheet.paddingPx, res.sheet.scale);
        const fName = `${sl.name}.sheet.png`;
        writeFileSync(join(slotsDir, fName), encodePng(packedS.buffer.width, packedS.buffer.height, packedS.buffer.rgba));
        const entry: (typeof slotManifest)[number] = { name: sl.name, node: sl.node, z: sl.z, sheet: `slots/${fName}` };
        if (sl.normalFrames) {
          const packedN = packSheet(sl.normalFrames, res.sheet.columns, res.sheet.paddingPx, res.sheet.scale);
          const nfName = `${sl.name}.normal.png`;
          writeFileSync(join(slotsDir, nfName), encodePng(packedN.buffer.width, packedN.buffer.height, packedN.buffer.rgba));
          entry.normal = `slots/${nfName}`;
        }
        if (sl.emissiveFrames) {
          const packedE = packSheet(sl.emissiveFrames, res.sheet.columns, res.sheet.paddingPx, res.sheet.scale);
          const efName = `${sl.name}.emissive.png`;
          writeFileSync(join(slotsDir, efName), encodePng(packedE.buffer.width, packedE.buffer.height, packedE.buffer.rgba));
          entry.emissive = `slots/${efName}`;
        }
        if (sl.specularFrames) {
          const packedSp = packSheet(sl.specularFrames, res.sheet.columns, res.sheet.paddingPx, res.sheet.scale);
          const spfName = `${sl.name}.specular.png`;
          writeFileSync(join(slotsDir, spfName), encodePng(packedSp.buffer.width, packedSp.buffer.height, packedSp.buffer.rgba));
          entry.specular = `slots/${spfName}`;
        }
        slotManifest.push(entry);
        slotRows.push({ label: `Z${sl.z} ${sl.name}`, frames: sl.frames });
      }
      slotRows.push({ label: "COMBINED", frames: res.frames });
      const sSheet = buildComparisonSheet(slotRows, "dark", `MODULAR SLOTS ${name}`);
      const sContactPath = join(resolvedOut, `${name}.slots.contact.png`);
      writeFileSync(sContactPath, encodePng(sSheet.width, sSheet.height, sSheet.rgba));
      writeFileSync(
        join(resolvedOut, `${name}.slots.json`),
        JSON.stringify(
          { name, size: [graph.canvas.width, graph.canvas.height], frames: graph.canvas.frames, fps: graph.canvas.fps, anchor: graph.canvas.anchor, slots: slotManifest },
          null,
          2,
        ) + "\n",
        "utf8",
      );
      process.stdout.write(`成果物(slots): ${slotsDir} (${res.slots.length} スロット) / ${sContactPath}\n`);
    }

    if (res.socketsData && (graph.sockets.length > 0 || graph.hitboxes.length > 0 || showSockets)) {
      const sockJsonPath = join(resolvedOut, `${name}.sockets.json`);
      writeFileSync(sockJsonPath, JSON.stringify({ name, ...res.socketsData }, null, 2) + "\n", "utf8");
      process.stdout.write(`成果物(sockets): ${sockJsonPath}\n`);
      if (showSockets) {
        const sockSheet = buildSocketsOverlaySheet(res.frames, res.socketsData, "dark", `SOCKETS & HITBOXES ${name}`);
        const sockPngPath = join(resolvedOut, `${name}.sockets.contact.png`);
        writeFileSync(sockPngPath, encodePng(sockSheet.width, sockSheet.height, sockSheet.rgba));
        process.stdout.write(`ソケット確認シート: ${sockPngPath}\n`);
      }
    }

    if (res.events && res.events.length > 0) {
      const evJsonPath = join(resolvedOut, `${name}.events.json`);
      writeFileSync(
        evJsonPath,
        JSON.stringify(
          {
            name,
            ...(graph.activeClip ? { clip: graph.activeClip } : {}),
            ...(graph.activeDirection ? { direction: graph.activeDirection } : {}),
            frames: graph.canvas.frames,
            fps: graph.canvas.fps,
            events: res.events,
          },
          null,
          2,
        ) + "\n",
        "utf8",
      );
      process.stdout.write(`成果物(events): ${evJsonPath} (${res.events.length} 件)\n`);
    }

    writeFileSync(join(resolvedOut, `${name}.stats.json`), JSON.stringify(res.diagnostics, null, 2) + "\n", "utf8");
  }

  emitAndLogRenderExpressiveDiagnostics(res, { showProvenance, showProxy, showFracture, showDialogue }, resolvedOut, prefix);

  if (checkA11y) {
    const { sheet: a11ySheet, summary } = buildA11ySheet(res.frames, "dark", `A11Y VISION ${name}`);
    const a11yPath = join(resolvedOut, `${prefix}.a11y.contact.png`);
    writeFileSync(a11yPath, encodePng(a11ySheet.width, a11ySheet.height, a11ySheet.rgba));
    process.stdout.write(
      `色覚確認シート: ${a11yPath} (コントラスト比 ${summary.wcagContrastRatio}:1, D型衝突:${summary.deutanConfusions}, P型衝突:${summary.protanConfusions}, 判定:${summary.verdict})\n`,
    );
  }

  const elapsedMs = Date.now() - startedAt;
  process.stdout.write(formatDiagnosticsTable(res.diagnostics, graph.canvas) + "\n");
  if (res.diagnostics.warnings.length > 0) process.stdout.write(formatIssues(res.diagnostics.warnings) + "\n");
  process.stdout.write(`確認シート(暗): ${darkPath}\n確認シート(明): ${lightPath}\n所要時間: ${elapsedMs}ms\n`);

  if (strict && (res.diagnostics.warnings.length > 0 || compiled.issues.length > 0)) return 1;
  return 0;
}

export async function cmdRender(args: string[]): Promise<number> {
  const parsed = parseRenderCliArgs(args);
  if (!parsed.ok) return parsed.code;
  const { opts, watchMode } = parsed;
  const file = opts.file;

  const firstCode = runRenderOnce(opts);
  if (!watchMode) return firstCode;

  const absFile = resolve(file);
  const watchDir = dirname(absFile);
  const targetBase = basename(absFile);
  let lastMtime = existsSync(absFile) ? statSync(absFile).mtimeMs : 0;
  let timer: NodeJS.Timeout | undefined;
  const trigger = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        if (existsSync(absFile)) lastMtime = statSync(absFile).mtimeMs;
        process.stdout.write(`\n[watch] 再描画: ${file}\n`);
        runRenderOnce(opts);
      } catch (err) {
        process.stderr.write(`ERROR [E_WATCH] ${err instanceof Error ? err.message : String(err)}\n`);
      }
    }, 80);
  };

  process.stdout.write(`監視モード開始: ${file}（Ctrl+C で終了）...\n`);
  let watcher: FSWatcher | null = null;
  try {
    watcher = watch(watchDir, (_ev, fname) => {
      if (!fname || fname === targetBase || fname.endsWith(".png")) trigger();
    });
  } catch {
    // ポーリングにフォールバック
  }
  const poll = setInterval(() => {
    try {
      if (existsSync(absFile)) {
        const m = statSync(absFile).mtimeMs;
        if (m !== lastMtime) {
          lastMtime = m;
          trigger();
        }
      }
    } catch {
      // ignore
    }
  }, 500);

  await new Promise<void>((done) => {
    const stop = () => {
      clearTimeout(timer);
      clearInterval(poll);
      watcher?.close();
      done();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return 0;
}
