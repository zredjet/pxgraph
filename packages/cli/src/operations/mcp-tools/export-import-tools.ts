// MCP 書き出し・取り込み・シーン合成・レトロ/批評ツール群
// (px_export / px_trace / px_import_fx / px_compose / px_optimize_tiles / px_critique / px_decompose / px_export_rom)。

import {
  LOOK_PRESETS,
  VALID_DIRECTIONS,
  VALID_LIGHTING_PRESETS,
  VALID_RETRO_HARDWARES,
  VALID_ROM_TARGETS,
  attachRedlineCritique,
  compileGraphText,
  compileSceneText,
  composeScene,
  critiqueRender,
  decomposeImageToGraph,
  exportRomBinary,
  isDirection4,
  isLookPreset,
  isRetroHardwareId,
  isRomTarget,
  isSceneLightingPreset,
  optimizeVramTiles,
  packSheet,
  parseJson,
  renderGraph,
  validateRetroHardware,
  type EvaluatedEvent,
  type LookPreset,
  type PixelBuffer,
  type SceneLightingPreset,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { CODEGEN_TARGETS, defaultCodegenFileName, generateCatalogCode, type CodegenTarget } from "../../codegen";
import { makeSceneAssetLoader } from "../../compose";
import { buildMacroAuditSheet, buildValueAuditSheet, emitComposeDirectorAudits } from "../../compose-director";
import { emitComposeExpressiveOutputs } from "../../compose-expressive";
import { buildContactSheet } from "../../contact";
import { buildCouplingsAuditSheet, buildLutMatrixSheet } from "../../contact-expressive";
import { buildCritiqueContactSheet } from "../../critique";
import { buildDecomposeComparisonSheet } from "../../decompose";
import {
  EXPORT_FORMATS,
  detectPixelMetadata,
  findGodotProject,
  writeEngineExport,
  type ExportAssetSheet,
  type ExportClipSpec,
  type ExportFormat,
} from "../../export";
import { renderRpgMaker4DirFrames } from "../../features/rpgmaker/tiles";
import { convertFxToPxGraph } from "../../fxbridge";
import { tracePngToGraph } from "../../import";
import { makeGraphLoader, makeStyleLoader } from "../../loaders";
import { buildVramContactSheet, loadInputAsBuffer } from "../../optimize";
import { decodePng, encodePng } from "../../png";
import { buildRomContactSheet } from "../../rom";
import { defineMcpTool, errResult, makeImageLoader, stripExt, type McpContent, type McpToolSpec } from "../define";

export const EXPORT_IMPORT_MCP_TOOLS: readonly McpToolSpec[] = [
  defineMcpTool({
    name: "px_export",
    description: "*.px.json をゲームエンジン形式（unity / godot / rpgmaker / texturepacker / aseprite / aseprite-bin / sheet）へ書き出し、任意の型付きカタログ（ts / gd / cs）も生成する。",
    inputSchema: {
      type: "object",
      required: ["file", "format", "outDir"],
      properties: {
        file: { type: "string" },
        format: { type: "string", enum: [...EXPORT_FORMATS] },
        outDir: { type: "string" },
        allClips: { type: "boolean", description: "true で全 clips を統合書き出し" },
        codegen: { type: "string", enum: [...CODEGEN_TARGETS] },
        rpgTileSize: { type: "number", enum: [16, 24, 32, 48], description: "RPG ツクール MZ 目標タイルサイズ（16/24/32/48）" },
        rpgScale: { type: "number", description: "RPG ツクール明示整数拡大倍率（1〜16）" },
        rpgObject: { type: "boolean", description: "true で RPG ツクール '!$' オブジェクトキャラとして出力" },
        rpgObjectAnimation: { type: "string", enum: ["loop", "step4"], description: "rpgObject 時の単一方向アニメ方式（loop / step4）" },
        rpgWindow: { type: "boolean", description: "true で draw.nineSlice 等から RPG ツクール MZ Window.png（192x192）を生成" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      const fmt = typeof args.format === "string" ? (args.format as ExportFormat) : "sheet";
      const outDir = typeof args.outDir === "string" ? resolve(args.outDir) : "";
      if (!file || !existsSync(file) || !outDir) return errResult("ERROR [E_CLI] px_export: file / format / outDir を指定してください。");
      if (!(EXPORT_FORMATS as readonly string[]).includes(fmt)) return errResult(`ERROR [E_CLI] px_export: 未対応フォーマット "${fmt}"`);
      mkdirSync(outDir, { recursive: true });

      const text = readFileSync(file, "utf8");
      const rawJson = parseJson(text).value;
      const baseOpts = { loadImage: makeImageLoader(file), loadStyle: makeStyleLoader(file), loadGraph: makeGraphLoader(file), basePath: resolve(file) };
      const probe = compileGraphText(text, baseOpts);
      if (!probe.graph) return errResult(JSON.stringify({ ok: false, issues: probe.issues }, null, 2));

      const allClips = Boolean(args.allClips) && probe.graph.clips.size > 0;
      const meta = detectPixelMetadata(probe.graph, rawJson);
      const assetName = stripExt(file);
      let rpgTileSize: 16 | 24 | 32 | 48 | undefined;
      if (args.rpgTileSize !== undefined) {
        if (args.rpgTileSize !== 16 && args.rpgTileSize !== 24 && args.rpgTileSize !== 32 && args.rpgTileSize !== 48) {
          return errResult(
            `ERROR [E_CLI] px_export.rpgTileSize: "${String(args.rpgTileSize)}" は RPG ツクール MZ で使えません。\n  修正方法: 16 / 24 / 32 / 48 のいずれかを指定する。`,
          );
        }
        rpgTileSize = args.rpgTileSize;
      }
      let rpgScale: number | undefined;
      if (args.rpgScale !== undefined) {
        if (typeof args.rpgScale !== "number" || !Number.isInteger(args.rpgScale) || args.rpgScale < 1 || args.rpgScale > 16) {
          return errResult(
            `ERROR [E_CLI] px_export.rpgScale: "${String(args.rpgScale)}" は無効です（1〜16 の整数）。\n  修正方法: 1〜16 の整数を指定する。`,
          );
        }
        rpgScale = args.rpgScale;
      }
      if (args.rpgObject !== undefined && typeof args.rpgObject !== "boolean") {
        return errResult(
          `ERROR [E_CLI] px_export.rpgObject: 真偽値（true / false）で指定してください。\n  修正方法: rpgObject に true または false を渡す。`,
        );
      }
      let rpgObjectAnimation: "loop" | "step4" | undefined;
      if (args.rpgObjectAnimation !== undefined) {
        if (args.rpgObjectAnimation !== "loop" && args.rpgObjectAnimation !== "step4") {
          return errResult(
            `ERROR [E_CLI] px_export.rpgObjectAnimation: "${String(args.rpgObjectAnimation)}" は無効です。\n  修正方法: "loop" または "step4" を指定する。`,
          );
        }
        rpgObjectAnimation = args.rpgObjectAnimation;
      }
      if (rpgObjectAnimation !== undefined && args.rpgObject === false) {
        return errResult(
          `ERROR [E_CLI] px_export: rpgObject=false と rpgObjectAnimation="${rpgObjectAnimation}" は同時に指定できません。\n  修正方法: rpgObject を true にするか省略する。`,
        );
      }
      const rpgObject = args.rpgObject === true || rpgObjectAnimation !== undefined;
      if (args.rpgWindow !== undefined && typeof args.rpgWindow !== "boolean") {
        return errResult(
          `ERROR [E_CLI] px_export.rpgWindow: 真偽値（true / false）で指定してください。\n  修正方法: rpgWindow に true または false を渡す。`,
        );
      }
      const rpgWindow = args.rpgWindow === true;
      if (rpgWindow && fmt !== "rpgmaker") {
        return errResult(
          `ERROR [E_CLI] px_export: rpgWindow=true は format="rpgmaker" と併用してください。\n  修正方法: format に "rpgmaker" を指定する。`,
        );
      }
      if (rpgWindow && rpgScale !== undefined && rpgScale > 8) {
        return errResult(
          `ERROR [E_CLI] px_export.rpgScale: rpgWindow=true 時は 1〜8 の整数を指定してください（指定値: ${rpgScale}）。\n  修正方法: rpgScale に 1〜8 の整数を指定する。`,
        );
      }
      let dir4Result: ReturnType<typeof renderRpgMaker4DirFrames> = null;
      if (fmt === "rpgmaker" && !rpgWindow && !meta.autotile && !meta.nineSlice && !probe.graph.canvas.tile) {
        try {
          dir4Result = renderRpgMaker4DirFrames(text, resolve(file), probe.graph);
        } catch (err) {
          return errResult(
            `ERROR [E_RPGMAKER] px_export: ${err instanceof Error ? err.message : String(err)}\n  修正方法: directions とクリップ定義を確認する。`,
          );
        }
      }
      let sheet: ExportAssetSheet;

      if (allClips) {
        const frames: PixelBuffer[] = [];
        const normalFrames: PixelBuffer[] = [];
        const emissiveFrames: PixelBuffer[] = [];
        const specularFrames: PixelBuffer[] = [];
        let hasNormal = false;
        let hasEmissive = false;
        let hasSpecular = false;
        let scale = 1;
        let padPx = 0;
        const clips: ExportClipSpec[] = [];
        const mergedEvents: EvaluatedEvent[] = [];
        const slotMap = new Map<string, { z: number; frames: PixelBuffer[] }>();
        for (const [cName, cDef] of probe.graph.clips) {
          const cc = compileGraphText(text, { ...baseOpts, clip: cName });
          if (!cc.graph) return errResult(JSON.stringify({ ok: false, clip: cName, issues: cc.issues }, null, 2));
          const rr = renderGraph(cc.graph);
          scale = rr.sheet.scale;
          padPx = rr.sheet.paddingPx;
          const from = frames.length;
          frames.push(...rr.frames);
          if (rr.sheet.normal && rr.normalFrames) {
            hasNormal = true;
            normalFrames.push(...rr.normalFrames);
          }
          if (rr.sheet.emissive && rr.emissiveFrames) {
            hasEmissive = true;
            emissiveFrames.push(...rr.emissiveFrames);
          }
          if (rr.sheet.specular && rr.specularFrames) {
            hasSpecular = true;
            specularFrames.push(...rr.specularFrames);
          }
          for (const ev of rr.events ?? []) {
            mergedEvents.push({ ...ev, frame: ev.frame + from });
          }
          clips.push({
            name: cName,
            from,
            to: frames.length - 1,
            fps: cDef.fps,
            loop: cDef.loop,
            ...(cc.graph.canvas.frameDurations ? { frameDurations: cc.graph.canvas.frameDurations } : {}),
          });
          for (const sl of rr.slots ?? []) {
            let e = slotMap.get(sl.name);
            if (!e) {
              e = { z: sl.z, frames: [] };
              slotMap.set(sl.name, e);
            }
            e.frames.push(...sl.frames);
          }
        }
        const anyClipDur = clips.some((cl) => cl.frameDurations !== undefined);
        const flatDurations = anyClipDur
          ? clips.flatMap((cl) => {
              const count = cl.to - cl.from + 1;
              const fallbackMs = Math.max(10, Math.round(1000 / Math.max(1, cl.fps)));
              return Array.from({ length: count }, (_, idx) => cl.frameDurations?.[idx] ?? fallbackMs);
            })
          : undefined;
        const packed = packSheet(frames, 0, padPx, scale);
        const normalPng =
          hasNormal && normalFrames.length === frames.length
            ? (() => {
                const pn = packSheet(normalFrames, 0, padPx, scale);
                return encodePng(pn.buffer.width, pn.buffer.height, pn.buffer.rgba);
              })()
            : undefined;
        const emissivePng =
          hasEmissive && emissiveFrames.length === frames.length
            ? (() => {
                const pe = packSheet(emissiveFrames, 0, padPx, scale);
                return encodePng(pe.buffer.width, pe.buffer.height, pe.buffer.rgba);
              })()
            : undefined;
        const specularPng =
          hasSpecular && specularFrames.length === frames.length
            ? (() => {
                const ps = packSheet(specularFrames, 0, padPx, scale);
                return encodePng(ps.buffer.width, ps.buffer.height, ps.buffer.rgba);
              })()
            : undefined;
        const effectiveEvents = dir4Result ? dir4Result.events : mergedEvents;
        sheet = {
          name: assetName,
          source: basename(file),
          png: encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba),
          ...(normalPng ? { normalPng } : {}),
          ...(emissivePng ? { emissivePng } : {}),
          ...(specularPng ? { specularPng } : {}),
          width: packed.buffer.width,
          height: packed.buffer.height,
          frameWidth: probe.graph.canvas.width * scale,
          frameHeight: probe.graph.canvas.height * scale,
          scale,
          fps: probe.graph.canvas.fps,
          ...(flatDurations && flatDurations.length === packed.rects.length ? { frameDurations: flatDurations } : {}),
          loop: probe.graph.canvas.loop,
          tile: probe.graph.canvas.tile,
          anchorPx: [probe.graph.canvas.anchor[0] * scale, probe.graph.canvas.anchor[1] * scale],
          rects: packed.rects,
          clips,
          rawFrames: frames,
          ...meta,
          ...(effectiveEvents.length > 0 ? { events: effectiveEvents } : {}),
          ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
          ...(rpgTileSize ? { rpgTileSize } : {}),
          ...(rpgScale !== undefined ? { rpgScale } : {}),
          ...(rpgObject ? { rpgObject: true } : {}),
          ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
          ...(rpgWindow ? { rpgWindow: true } : {}),
          ...(slotMap.size > 0
            ? { asepriteLayers: [...slotMap.entries()].sort(([, a], [, b]) => a.z - b.z).map(([sn, e]) => ({ name: sn, frames: e.frames })) }
            : {}),
        };
      } else {
        const r = renderGraph(probe.graph);
        const effectiveEvents = dir4Result ? dir4Result.events : r.events;
        sheet = {
          name: assetName,
          source: basename(file),
          png: encodePng(r.sheet.buffer.width, r.sheet.buffer.height, r.sheet.buffer.rgba),
          ...(r.sheet.normal && r.sheet.normalBuffer ? { normalPng: encodePng(r.sheet.normalBuffer.width, r.sheet.normalBuffer.height, r.sheet.normalBuffer.rgba) } : {}),
          ...(r.sheet.emissive && r.sheet.emissiveBuffer ? { emissivePng: encodePng(r.sheet.emissiveBuffer.width, r.sheet.emissiveBuffer.height, r.sheet.emissiveBuffer.rgba) } : {}),
          ...(r.sheet.specular && r.sheet.specularBuffer ? { specularPng: encodePng(r.sheet.specularBuffer.width, r.sheet.specularBuffer.height, r.sheet.specularBuffer.rgba) } : {}),
          width: r.sheet.buffer.width,
          height: r.sheet.buffer.height,
          frameWidth: probe.graph.canvas.width * r.sheet.scale,
          frameHeight: probe.graph.canvas.height * r.sheet.scale,
          scale: r.sheet.scale,
          fps: probe.graph.canvas.fps,
          ...(probe.graph.canvas.frameDurations ? { frameDurations: probe.graph.canvas.frameDurations } : {}),
          loop: probe.graph.canvas.loop,
          tile: probe.graph.canvas.tile,
          anchorPx: [probe.graph.canvas.anchor[0] * r.sheet.scale, probe.graph.canvas.anchor[1] * r.sheet.scale],
          rects: r.sheet.rects,
          rawFrames: r.frames,
          ...meta,
          ...(effectiveEvents && effectiveEvents.length > 0 ? { events: effectiveEvents } : {}),
          ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
          ...(rpgTileSize ? { rpgTileSize } : {}),
          ...(rpgScale !== undefined ? { rpgScale } : {}),
          ...(rpgObject ? { rpgObject: true } : {}),
          ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
          ...(rpgWindow ? { rpgWindow: true } : {}),
          ...(r.slots && r.slots.length > 0
            ? { asepriteLayers: [...r.slots].sort((a, b) => a.z - b.z).map((s) => ({ name: s.name, frames: s.frames })) }
            : {}),
        };
      }

      if (args.codegen !== undefined) {
        if (typeof args.codegen !== "string" || !(CODEGEN_TARGETS as readonly string[]).includes(args.codegen)) {
          return errResult(`ERROR [E_CLI] px_export: codegen "${String(args.codegen)}" は無効です（${CODEGEN_TARGETS.join(" / ")}）。`);
        }
      }
      let exported: ReturnType<typeof writeEngineExport>;
      try {
        exported = writeEngineExport(sheet, outDir, fmt);
      } catch (err) {
        const errCode = fmt === "rpgmaker" ? "E_RPGMAKER" : "E_EXPORT";
        return errResult(
          `ERROR [${errCode}] px_export (${fmt}): ${err instanceof Error ? err.message : String(err)}\n  修正方法: グラフの寸法・フォーマットオプションを確認する。`,
        );
      }
      let codegenFile: string | undefined;
      if (typeof args.codegen === "string") {
        const target = args.codegen as CodegenTarget;
        const resDir = target === "gd" ? (findGodotProject(outDir)?.resDir ?? null) : null;
        const code = generateCatalogCode(target, [exported.entry], { format: fmt, resDir });
        codegenFile = defaultCodegenFileName(target);
        writeFileSync(join(outDir, codegenFile), code, "utf8");
      }
      const allWarnings = [...(dir4Result?.warnings ?? []), ...(exported.warnings ?? [])];
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                format: fmt,
                outDir,
                files: exported.files,
                ...(allWarnings.length > 0 ? { warnings: allWarnings } : {}),
                ...(codegenFile ? { codegenFile } : {}),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  }),

  defineMcpTool({
    name: "px_trace",
    description: "既存ドット絵 PNG を編集可能な *.px.json へ逆変換し、確認シート PNG を返す。",
    inputSchema: {
      type: "object",
      required: ["pngFile"],
      properties: {
        pngFile: { type: "string" },
        outFile: { type: "string" },
        frames: { type: "integer" },
        fps: { type: "number" },
        maxColors: { type: "integer" },
        tile: { type: "boolean" },
      },
    },
    run(args) {
      const pngFile = typeof args.pngFile === "string" ? args.pngFile : "";
      if (!pngFile || !existsSync(pngFile)) return errResult(`ERROR [E_IO] px_trace: PNG ファイル "${pngFile}" が見つかりません。`);
      const graphText = tracePngToGraph(readFileSync(pngFile), {
        ...(typeof args.frames === "number" ? { frames: args.frames } : {}),
        ...(typeof args.fps === "number" ? { fps: args.fps } : {}),
        ...(typeof args.maxColors === "number" ? { maxColors: args.maxColors } : {}),
        ...(typeof args.tile === "boolean" ? { tile: args.tile } : {}),
        name: basename(pngFile, ".png"),
      });
      const outFile = typeof args.outFile === "string" && args.outFile.length > 0 ? resolve(args.outFile) : undefined;
      if (outFile) {
        mkdirSync(dirname(outFile), { recursive: true });
        writeFileSync(outFile, graphText, "utf8");
      }
      const c = compileGraphText(graphText);
      if (!c.graph) return errResult(JSON.stringify({ ok: false, issues: c.issues }, null, 2));
      const r = renderGraph(c.graph);
      const sheet = buildContactSheet(r.frames, c.graph.canvas, { theme: "dark", allColorsHex: r.diagnostics.allColorsHex, title: `TRACE ${basename(pngFile)}` });
      return {
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from(encodePng(sheet.width, sheet.height, sheet.rgba)).toString("base64") },
          { type: "text", text: JSON.stringify({ ok: true, pngFile, outFile: outFile ?? null, canvas: c.graph.canvas, colors: r.diagnostics.totalColors }, null, 2) },
        ],
      };
    },
  }),

  defineMcpTool({
    name: "px_import_fx",
    description: "姉妹ツール fxgraph の *.fx.json / シート PNG を半透明ゼロ・秩序ディザ・HD-2D Emissive 付き *.px.json へ取り込む。",
    inputSchema: {
      type: "object",
      required: ["input"],
      properties: {
        input: { type: "string", description: "*.fx.json またはシート PNG パス" },
        outFile: { type: "string" },
        size: { type: "string", description: "出力サイズ（例: 32x32）" },
        frames: { type: "integer" },
        style: { type: "string", description: "スナップする pxgraph.style.json パス" },
      },
    },
    run(args) {
      const input = typeof args.input === "string" ? args.input : "";
      if (!input || !existsSync(input)) return errResult(`ERROR [E_IO] px_import_fx: 入力 "${input}" が見つかりません。`);
      let targetW: number | undefined;
      let targetH: number | undefined;
      if (typeof args.size === "string") {
        const m = args.size.match(/^(\d+)x(\d+)$/i);
        if (m) {
          targetW = Number(m[1]);
          targetH = Number(m[2]);
        }
      }
      const outFile = typeof args.outFile === "string" && args.outFile.length > 0 ? resolve(args.outFile) : undefined;
      const conv = convertFxToPxGraph(input, {
        ...(targetW && targetH ? { size: [targetW, targetH] as [number, number] } : {}),
        ...(typeof args.frames === "number" ? { frames: args.frames } : {}),
        ...(typeof args.style === "string" && args.style ? { stylePath: args.style } : {}),
        ...(outFile ? { outFile } : {}),
      });
      if (outFile) {
        mkdirSync(dirname(outFile), { recursive: true });
        writeFileSync(outFile, conv.graphText, "utf8");
      }
      const refPath = outFile ?? input;
      const c = compileGraphText(conv.graphText, { loadStyle: makeStyleLoader(refPath) });
      if (!c.graph) return errResult(JSON.stringify({ ok: false, issues: c.issues }, null, 2));
      const r = renderGraph(c.graph);
      const sheet = buildContactSheet(r.frames, c.graph.canvas, { theme: "dark", allColorsHex: r.diagnostics.allColorsHex, title: `IMPORT-FX ${basename(input)}` });
      return {
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from(encodePng(sheet.width, sheet.height, sheet.rgba)).toString("base64") },
          {
            type: "text",
            text: JSON.stringify(
              { ok: true, input, outFile: outFile ?? null, width: conv.width, height: conv.height, frames: conv.frames, colors: conv.colors, mode: conv.mode },
              null,
              2,
            ),
          },
        ],
      };
    },
  }),

  defineMcpTool({
    name: "px_compose",
    description: "宣言的 2D シーン（*.scene.px.json）を合成し、HD-2D 完成シーン PNG（base64）と統計を返す。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "*.scene.px.json パス" },
        preset: { type: "string", enum: [...VALID_LIGHTING_PRESETS], description: "時間帯プリセット上書き（day/sunset/twilight/midnight）" },
        look: { type: "string", enum: [...LOOK_PRESETS] },
        outDir: { type: "string" },
        captureCouplings: { type: "boolean", description: "D3 couplings 接点監査クロップを収集するか" },
        auditValue: { type: "boolean", description: "E2 valueDirector バリュー監査シート＆JSON を生成するか" },
        auditMacro: { type: "boolean", description: "E3 macroBrush / arrivalWaves 大筆監査シート＆JSON を生成するか" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      if (!file || !existsSync(file)) return errResult(`ERROR [E_IO] px_compose: シーンファイル "${file}" が見つかりません。`);
      const compiled = compileSceneText(readFileSync(file, "utf8"));
      if (!compiled.scene) return errResult(JSON.stringify({ ok: false, issues: compiled.issues }, null, 2));
      if (args.preset !== undefined && (typeof args.preset !== "string" || !isSceneLightingPreset(args.preset))) {
        return errResult(`ERROR [E_CLI] px_compose: 未対応の preset "${String(args.preset)}" です（指定可能: ${VALID_LIGHTING_PRESETS.join(", ")}）。`);
      }
      if (args.look !== undefined && (typeof args.look !== "string" || !isLookPreset(args.look))) {
        return errResult(`ERROR [E_CLI] px_compose: 未対応の look "${String(args.look)}" です（指定可能: ${LOOK_PRESETS.join(", ")}）。`);
      }
      if (args.captureCouplings !== undefined && typeof args.captureCouplings !== "boolean") {
        return errResult("ERROR [E_CLI] px_compose: captureCouplings は boolean で指定してください。");
      }
      if (args.auditValue !== undefined && typeof args.auditValue !== "boolean") {
        return errResult("ERROR [E_CLI] px_compose: auditValue は boolean で指定してください。");
      }
      if (args.auditMacro !== undefined && typeof args.auditMacro !== "boolean") {
        return errResult("ERROR [E_CLI] px_compose: auditMacro は boolean で指定してください。");
      }
      const presetOverride: SceneLightingPreset | undefined = typeof args.preset === "string" ? args.preset : undefined;
      const lookOverride: LookPreset | undefined = typeof args.look === "string" ? args.look : undefined;
      const captureCouplings =
        args.captureCouplings !== undefined
          ? args.captureCouplings
          : Boolean(compiled.scene.couplings && compiled.scene.couplings.length > 0);
      const auditValue = Boolean(args.auditValue);
      const auditMacro = Boolean(args.auditMacro);

      const loader = makeSceneAssetLoader(file);
      const res = composeScene(compiled.scene, loader, {
        ...(presetOverride ? { lightingPresetOverride: presetOverride } : {}),
        ...(lookOverride ? { lookOverride } : {}),
        captureCouplingAudits: captureCouplings,
        captureValueAudit: auditValue,
        captureMacroAudit: auditMacro,
      });
      if (res.issues.some((i) => i.severity === "error")) return errResult(JSON.stringify({ ok: false, issues: res.issues }, null, 2));
      const png = encodePng(res.width, res.height, res.frames[0]!.rgba);
      let expressiveOut: ReturnType<typeof emitComposeExpressiveOutputs> | undefined;
      let directorOut: ReturnType<typeof emitComposeDirectorAudits> | undefined;
      const content: McpContent[] = [{ type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") }];
      if (typeof args.outDir === "string" && args.outDir.length > 0) {
        const od = resolve(args.outDir);
        mkdirSync(od, { recursive: true });
        const sName = stripExt(file).replace(/\.scene$/, "");
        writeFileSync(join(od, `${sName}.png`), png);
        expressiveOut = emitComposeExpressiveOutputs(res, od, sName);
        directorOut = emitComposeDirectorAudits(res, od, sName);
      } else {
        if (res.lutData) {
          const mat = buildLutMatrixSheet(res.lutData);
          content.push({ type: "image", mimeType: "image/png", data: Buffer.from(encodePng(mat.width, mat.height, mat.rgba)).toString("base64") });
        }
        if (captureCouplings && res.couplingAudits && res.couplingAudits.length > 0) {
          const cs = buildCouplingsAuditSheet(res.couplingAudits);
          content.push({ type: "image", mimeType: "image/png", data: Buffer.from(encodePng(cs.width, cs.height, cs.rgba)).toString("base64") });
        }
        const vs = auditValue ? buildValueAuditSheet(res) : null;
        if (vs) content.push({ type: "image", mimeType: "image/png", data: Buffer.from(encodePng(vs.width, vs.height, vs.rgba)).toString("base64") });
        const ms = auditMacro ? buildMacroAuditSheet(res) : null;
        if (ms) content.push({ type: "image", mimeType: "image/png", data: Buffer.from(encodePng(ms.width, ms.height, ms.rgba)).toString("base64") });
      }
      const effectivePreset = compiled.scene.lighting.enabled
        ? (presetOverride ?? compiled.scene.lighting.preset)
        : "unlit";
      content.push({
        type: "text",
        text: JSON.stringify(
          {
            ok: true,
            file,
            preset: effectivePreset,
            stats: res.stats,
            ...(res.lutData ? { lut: { paletteSize: res.lutData.palette.length, families: res.lutData.families, bands: res.lutData.bands } } : {}),
            ...(res.couplingAudits ? { couplingAuditsCount: res.couplingAudits.length } : {}),
            ...(res.valueAudit ? { valueAuditSummary: { violations: res.valueAudit.violations.length, lodModifiedPixels: res.valueAudit.lodModifiedPixels, walkShimmer: res.valueAudit.walkShimmer ?? null } } : {}),
            ...(res.macroAudit ? { macroAuditSummary: { sparseChangedPixels: res.macroAudit.sparseChangedPixels, dirtyChunks: res.macroAudit.dirtyChunks.length, waveCount: res.macroAudit.waveSchedules.length } } : {}),
            ...(expressiveOut && Object.keys(expressiveOut).length > 0 ? { expressiveOutputs: expressiveOut } : {}),
            ...(directorOut && Object.keys(directorOut).length > 0 ? { directorOutputs: directorOut } : {}),
          },
          null,
          2,
        ),
      });
      return { content };
    },
  }),

  defineMcpTool({
    name: "px_optimize_tiles",
    description: "実機レトロハード制約（gb / nes / snes / gba）を検証し、4 方向反転対称で VRAM タイル重複排除した確認シート PNG と統計を返す。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "*.px.json / *.scene.px.json / *.png パス" },
        hardware: { type: "string", enum: [...VALID_RETRO_HARDWARES] },
        cellSize: { type: "integer", description: "タイルセルサイズ（既定 8）" },
        allowFlip: { type: "boolean", description: "左右/上下反転対称を有効にするか（既定 true）" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      if (!file || !existsSync(file)) return errResult(`ERROR [E_IO] px_optimize_tiles: ファイル "${file}" が見つかりません。`);
      const loaded = loadInputAsBuffer(file);
      if ("error" in loaded) return errResult(`ERROR [E_OPTIMIZE] ${loaded.error}`);
      const cellSize = typeof args.cellSize === "number" ? args.cellSize : 8;
      const allowFlip = args.allowFlip !== false;
      const hw = typeof args.hardware === "string" && isRetroHardwareId(args.hardware) ? args.hardware : undefined;

      const vram = optimizeVramTiles(loaded.buf, { cellSize, allowFlipX: allowFlip, allowFlipY: allowFlip });
      const retro = hw ? validateRetroHardware(loaded.buf, hw) : undefined;
      const sheet = buildVramContactSheet(loaded.buf, vram, retro, `VRAM ${loaded.name.toUpperCase()}`);
      const png = encodePng(sheet.width, sheet.height, sheet.rgba);
      return {
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: retro ? retro.ok : true,
                name: loaded.name,
                totalCells: vram.totalCells,
                uniqueTiles: vram.uniqueCount,
                savedTiles: vram.savedCount,
                savedPercent: vram.savedPercent,
                flipMatches: vram.flipMatches,
                reconstructionErrors: vram.reconstructionErrors,
                ...(retro ? { hardware: retro } : {}),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  }),

  defineMcpTool({
    name: "px_critique",
    description:
      "AI 職人批評エンジン v3 を実行し、時間軸ピクセルクロール・体積保存・モーションアーク・1x 視認性・OKLCH 色相シフトの視覚診断シート PNG（base64）と構造化レポートを返す。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "批評する *.px.json ファイルパス" },
        clip: { type: "string", description: "対象 clip 名" },
        variant: { type: "string", description: "対象 variant 名" },
        direction: { type: "string", enum: [...VALID_DIRECTIONS], description: "4 方向キャラクターの向き" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      if (!file) return errResult("ERROR [E_CLI] px_critique: file を指定してください。");
      if (!existsSync(file)) return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);
      const clip = typeof args.clip === "string" && args.clip.length > 0 ? args.clip : undefined;
      const variant = typeof args.variant === "string" && args.variant.length > 0 ? args.variant : undefined;
      const direction = typeof args.direction === "string" && isDirection4(args.direction) ? args.direction : undefined;

      const absFile = resolve(file);
      const compiled = compileGraphText(readFileSync(absFile, "utf8"), {
        loadImage: makeImageLoader(absFile),
        loadStyle: makeStyleLoader(absFile),
        loadGraph: makeGraphLoader(absFile),
        basePath: absFile,
        assetId: stripExt(absFile),
        ...(clip ? { clip } : {}),
        ...(variant ? { variant } : {}),
        ...(direction ? { direction } : {}),
      });
      if (!compiled.graph) return errResult(JSON.stringify({ ok: false, file, issues: compiled.issues }, null, 2));
      const res = renderGraph(compiled.graph);
      const report = attachRedlineCritique(critiqueRender(compiled.graph, res, compiled.issues), compiled.graph, res);
      const stem = [stripExt(absFile), clip, variant, direction].filter(Boolean).join("-");
      const sheet = buildCritiqueContactSheet(compiled.graph, res.frames, report, stem);
      const png = encodePng(sheet.width, sheet.height, sheet.rgba);
      return {
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
          { type: "text", text: JSON.stringify({ ok: true, file: absFile, ...report }, null, 2) },
        ],
      };
    },
  }),

  defineMcpTool({
    name: "px_decompose",
    description:
      "既存ドット絵 PNG を輪郭分離・接地影分離・OKLCH ランプ化・幾何プリミティブ当てはめ済みの構造化 *.px.json へ逆コンパイルし、3 面比較シート PNG（元画 vs 再現 vs リカラー）と統計を返す。",
    inputSchema: {
      type: "object",
      required: ["image"],
      properties: {
        image: { type: "string", description: "逆コンパイルする PNG ファイルパス" },
        outFile: { type: "string", description: "生成した *.px.json の書き出し先パス（省略時は返却のみ）" },
        maxRamps: { type: "integer", description: "抽出する最大 OKLCH ランプ数（1〜6、既定 4）" },
        tile: { type: "boolean", description: "タイル画像として扱うか（既定 false）" },
      },
    },
    run(args) {
      const imagePath = typeof args.image === "string" ? args.image : "";
      if (!imagePath) return errResult("ERROR [E_CLI] px_decompose: image パスを指定してください。");
      if (!existsSync(imagePath)) return errResult(`ERROR [E_IO] ${imagePath}: 画像ファイルが見つかりません。`);
      const outFile = typeof args.outFile === "string" && args.outFile.length > 0 ? resolve(args.outFile) : undefined;
      const maxRamps = typeof args.maxRamps === "number" ? Math.max(1, Math.min(6, Math.round(args.maxRamps))) : 4;
      const tile = Boolean(args.tile);

      const absImg = resolve(imagePath);
      const decoded = decodePng(readFileSync(absImg));
      const stem = basename(absImg).replace(/\.png$/i, "");
      const dec = decomposeImageToGraph(decoded, { name: stem, maxRamps, tile });
      if (outFile) {
        mkdirSync(dirname(outFile), { recursive: true });
        writeFileSync(outFile, dec.graphText, "utf8");
      }
      const sheet = buildDecomposeComparisonSheet(decoded, dec, stem);
      const png = encodePng(sheet.width, sheet.height, sheet.rgba);
      return {
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                image: absImg,
                ...(outFile ? { outFile } : {}),
                stats: dec.stats,
                paramNames: dec.paramNames,
                rampNames: dec.rampNames,
                graphText: dec.graphText,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  }),

  defineMcpTool({
    name: "px_export_rom",
    description:
      "レトロ実機 ROM バイナリ（NES .chr / GB .2bpp / SNES・GBA .4bpp+.pal BGR555 / PICO-8 .p8 / Playdate 1-bit）を生成し、実バイナリ逆デコード比較シート PNG（base64）とサイズ統計を返す。",
    inputSchema: {
      type: "object",
      required: ["file", "target"],
      properties: {
        file: { type: "string", description: "*.px.json / *.scene.px.json / *.png パス" },
        target: { type: "string", enum: [...VALID_ROM_TARGETS], description: "書き出し対象ハードウェア" },
        outDir: { type: "string", description: "実バイナリファイルの書き出し先フォルダ（省略時は検証とプレビュー返却のみ）" },
        dedupe: { type: "boolean", description: "8x8 タイル重複排除を行うか（既定 true）" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      const targetRaw = typeof args.target === "string" ? args.target : "";
      if (!file) return errResult("ERROR [E_CLI] px_export_rom: file を指定してください。");
      if (!isRomTarget(targetRaw)) {
        return errResult(`ERROR [E_CLI] px_export_rom: 未対応の target "${targetRaw}" です（指定可能: ${VALID_ROM_TARGETS.join(", ")}）。`);
      }
      const loaded = loadInputAsBuffer(file);
      if ("error" in loaded) return errResult(`ERROR [E_IO] ${file}: ${loaded.error}`);
      const dedupe = args.dedupe !== false;
      const rom = exportRomBinary(loaded.buf, { target: targetRaw, name: loaded.name, dedupe });
      const outDir = typeof args.outDir === "string" && args.outDir.length > 0 ? resolve(args.outDir) : undefined;
      const writtenFiles: string[] = [];
      if (outDir) {
        mkdirSync(outDir, { recursive: true });
        for (const f of rom.files) {
          const full = join(outDir, `${loaded.name}${f.suffix}`);
          if (typeof f.data === "string") writeFileSync(full, f.data, "utf8");
          else writeFileSync(full, f.data);
          writtenFiles.push(full);
        }
      }
      const sheet = buildRomContactSheet(loaded.buf, rom, loaded.name);
      const png = encodePng(sheet.width, sheet.height, sheet.rgba);
      return {
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                name: loaded.name,
                target: rom.target,
                tilesX: rom.tilesX,
                tilesY: rom.tilesY,
                totalTiles: rom.totalTiles,
                uniqueTiles: rom.uniqueTiles,
                bytesTotal: rom.bytesTotal,
                summary: rom.summary,
                ...(writtenFiles.length > 0 ? { files: writtenFiles } : {}),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  }),
];
