// MCP AI 連携・シーン検査・静的解析・探索ツール群
// (px_ingest / px_prompt_pack / px_scene_inspect / px_compare / px_lint / px_evolve)。

import {
  DITHER_MODES,
  LOOK_PRESETS,
  PALETTE_PRESETS,
  PIXELIZE_BG_MODES,
  PIXELIZE_SAMPLE_MODES,
  PIXELIZE_STABILIZE_MODES,
  PROMPT_ASSET_KINDS,
  VALID_DIRECTIONS,
  VALID_LIGHTING_PRESETS,
  buildNanoBananaPromptPack,
  compileGraphText,
  compileSceneText,
  composeScene,
  isDirection4,
  isLookPreset,
  isSceneLightingPreset,
  packSheet,
  renderGraph,
  type Direction4,
  type DitherMode,
  type LookPreset,
  type PixelizeBgMode,
  type PixelizeSampleMode,
  type PixelizeStabilizeMode,
  type PromptAssetKind,
  type SceneLightingPreset,
} from "@pxgraph/core";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runCompareJob, type CompareMode } from "../../compare";
import { makeSceneAssetLoader } from "../../compose";
import { runEvolveJob } from "../../evolve";
import { buildIngestComparisonSheet, extractStylePaletteHexes, runIngest } from "../../ingest";
import { runLintJob } from "../../lint";
import { makeGraphLoader, makeStyleLoader } from "../../loaders";
import { decodePng, encodePng } from "../../png";
import { runTransitionsJob } from "../../transitions";
import { defineMcpTool, errResult, makeImageLoader, stripExt, type McpContent, type McpToolSpec } from "../define";

export const AI_ANALYSIS_MCP_TOOLS: readonly McpToolSpec[] = [
  defineMcpTool({
    name: "px_ingest",
    description:
      "Nano Banana 3 等の高解像度 AI 生成画像・スプライトシート・分解レイヤー群を自動グリッド検出（ミクセル除去）・スマート背景浄化・足元安定化・OKLCH パレットロック・HD-2D 自動法線付きの決定的 *.px.json へコンパイルし、3 面比較確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["inputs"],
      properties: {
        inputs: { type: "array", items: { type: "string" }, description: "入力 PNG ファイルまたはディレクトリのパス配列" },
        outFile: { type: "string", description: "書き出し先 *.px.json パス" },
        width: { type: "integer", description: "出力幅（省略時は自動グリッド検出）" },
        height: { type: "integer", description: "出力高さ（省略時は自動グリッド検出）" },
        cellCols: { type: "integer", description: "スプライトシート横コマ数（既定 1）" },
        cellRows: { type: "integer", description: "スプライトシート縦コマ数（既定 1）" },
        sampleMode: { type: "string", enum: [...PIXELIZE_SAMPLE_MODES], description: "サンプリング方式（既定 edgeAware）" },
        removeBg: { type: "string", enum: [...PIXELIZE_BG_MODES], description: "背景自動除去（既定 auto）" },
        palette: { type: "string", enum: Object.keys(PALETTE_PRESETS), description: "パレットロックプリセット" },
        styleFile: { type: "string", description: "厳密 HEX パレットを抽出する pxgraph.style.json パス" },
        maxColors: { type: "integer", description: "OKLCH 自動減色上限（2..64）" },
        dither: { type: "string", enum: [...DITHER_MODES], description: "量子化ディザ方式" },
        stabilize: { type: "string", enum: [...PIXELIZE_STABILIZE_MODES], description: "マルチフレーム位置安定化（foot / center / none）" },
        mode: { type: "string", enum: ["embed", "link"], description: "embed=draw.grid埋め込み / link=image.load参照（既定 embed）" },
        layers: { type: "boolean", description: "複数 PNG を分解レイヤーとして統合するか" },
        autoNormal: { type: "boolean", description: "pixel.autoNormal を自動接続するか（既定 true）" },
        addOutline: { type: "boolean", description: "選択的アウトラインを追加するか（既定 false）" },
      },
    },
    run(args) {
      const rawInputs = Array.isArray(args.inputs) ? args.inputs.map((x) => String(x)) : [];
      if (rawInputs.length === 0) {
        return errResult("ERROR [E_CLI] px_ingest: inputs 配列に PNG パスを 1 件以上指定してください。");
      }
      const width = typeof args.width === "number" && args.width > 0 ? Math.round(args.width) : 0;
      const height = typeof args.height === "number" && args.height > 0 ? Math.round(args.height) : 0;
      const cellCols = typeof args.cellCols === "number" && args.cellCols >= 1 ? Math.round(args.cellCols) : 1;
      const cellRows = typeof args.cellRows === "number" && args.cellRows >= 1 ? Math.round(args.cellRows) : 1;
      const outFile = typeof args.outFile === "string" && args.outFile.trim() ? args.outFile.trim() : undefined;
      const sampleMode =
        typeof args.sampleMode === "string" && (PIXELIZE_SAMPLE_MODES as readonly string[]).includes(args.sampleMode)
          ? (args.sampleMode as PixelizeSampleMode)
          : "edgeAware";
      const removeBg =
        typeof args.removeBg === "string" && (PIXELIZE_BG_MODES as readonly string[]).includes(args.removeBg)
          ? (args.removeBg as PixelizeBgMode)
          : "auto";
      const palettePreset = typeof args.palette === "string" && PALETTE_PRESETS[args.palette] ? args.palette : undefined;
      const styleFile = typeof args.styleFile === "string" ? args.styleFile : undefined;
      const maxColors = typeof args.maxColors === "number" && args.maxColors >= 2 ? Math.round(args.maxColors) : 0;
      const dither =
        typeof args.dither === "string" && (DITHER_MODES as readonly string[]).includes(args.dither)
          ? (args.dither as DitherMode)
          : "none";
      const stabilize =
        typeof args.stabilize === "string" && (PIXELIZE_STABILIZE_MODES as readonly string[]).includes(args.stabilize)
          ? (args.stabilize as PixelizeStabilizeMode)
          : undefined;
      const mode = args.mode === "link" ? "link" : "embed";

      try {
        const res = runIngest({
          inputs: rawInputs,
          ...(outFile ? { outFile } : {}),
          ...(width > 0 && height > 0 ? { size: [width, height] } : {}),
          ...(cellCols > 1 || cellRows > 1 ? { grid: [cellCols, cellRows] } : {}),
          sampleMode,
          removeBg,
          ...(palettePreset ? { palettePreset } : {}),
          ...(styleFile ? { styleFile } : {}),
          ...(maxColors > 0 ? { maxColors } : {}),
          dither,
          ...(stabilize ? { stabilize } : {}),
          mode,
          layersMode: Boolean(args.layers),
          autoNormal: args.autoNormal !== false,
          addOutline: Boolean(args.addOutline),
        });
        const rawDecoded = decodePng(readFileSync(res.firstInputPngPath));
        const compiledCheck = compileGraphText(res.graphText, { loadImage: makeImageLoader(res.outFile) });
        const firstFrames = compiledCheck.graph ? renderGraph(compiledCheck.graph).frames : [];
        const sheet = buildIngestComparisonSheet(
          rawDecoded,
          { frames: firstFrames, paletteHexes: res.paletteHexes, stats: res.stats },
          res.graphText,
          stripExt(res.outFile),
          res.outFile,
        );
        const png = encodePng(sheet.width, sheet.height, sheet.rgba);
        return {
          content: [
            { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: true,
                  outFile: res.outFile,
                  score: res.score,
                  grade: res.grade,
                  layerCount: res.layerCount,
                  paletteHexes: res.paletteHexes,
                  stats: res.stats,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return errResult(`ERROR [E_INGEST] ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }),

  defineMcpTool({
    name: "px_prompt_pack",
    description:
      "Nano Banana 3 向け厳密 HEX パレット＆技術仕様付きプロンプトパックを生成する。既存 *.px.json 指定時は参照シート PNG（base64）もインライン返却する。",
    inputSchema: {
      type: "object",
      properties: {
        subject: { type: "string", description: "生成したい題材の説明" },
        file: { type: "string", description: "参照用 *.px.json パス（サイズ・パレット・参照画像を自動継承）" },
        styleFile: { type: "string", description: "マスタ HEX パレットを取得する pxgraph.style.json パス" },
        kind: { type: "string", enum: [...PROMPT_ASSET_KINDS], description: "アセット種別" },
        width: { type: "integer", description: "ターゲット解像度幅（既定 48）" },
        height: { type: "integer", description: "ターゲット解像度高さ（既定 48）" },
        frames: { type: "integer", description: "アニメーションコマ数（既定 1）" },
        palette: { type: "string", enum: Object.keys(PALETTE_PRESETS), description: "使用する組み込みパレット名" },
        model: { type: "string", description: "対象モデル ID（既定 gemini-nano-banana-3）" },
        background: { type: "string", enum: ["transparent", "chroma"], description: "背景指定（既定 transparent）" },
        decomposeLayers: { type: "boolean", description: "レイヤー分解用プロンプトにするか" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : undefined;
      const styleFile = typeof args.styleFile === "string" ? args.styleFile : undefined;
      let refGraph = undefined;
      let refPngB64: string | undefined;

      if (file) {
        if (!existsSync(file)) return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);
        const compiled = compileGraphText(readFileSync(file, "utf8"), {
          basePath: resolve(file),
          loadImage: makeImageLoader(file),
          loadStyle: makeStyleLoader(file),
          loadGraph: makeGraphLoader(file),
        });
        if (!compiled.graph) return errResult(`ERROR [E_COMPILE] ${file} のコンパイルに失敗しました。`);
        refGraph = compiled.graph;
        const rendered = renderGraph(refGraph);
        const packed = packSheet(rendered.frames, 0, 0, 4);
        refPngB64 = Buffer.from(encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba)).toString("base64");
      }

      let styleHexes: string[] | undefined;
      if (styleFile) {
        try {
          styleHexes = extractStylePaletteHexes(styleFile);
        } catch (err) {
          return errResult(`ERROR [E_STYLE] ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      const width = typeof args.width === "number" && args.width >= 8 ? Math.round(args.width) : undefined;
      const height = typeof args.height === "number" && args.height >= 8 ? Math.round(args.height) : undefined;
      const kind =
        typeof args.kind === "string" && (PROMPT_ASSET_KINDS as readonly string[]).includes(args.kind)
          ? (args.kind as PromptAssetKind)
          : undefined;

      const pack = buildNanoBananaPromptPack({
        ...(typeof args.subject === "string" ? { subject: args.subject } : {}),
        ...(kind ? { kind } : {}),
        ...(width && height ? { size: [width, height] } : {}),
        ...(typeof args.frames === "number" && args.frames >= 1 ? { frames: Math.round(args.frames) } : {}),
        ...(typeof args.model === "string" ? { model: args.model } : {}),
        ...(styleHexes ? { paletteHexes: styleHexes } : {}),
        ...(typeof args.palette === "string" ? { palettePreset: args.palette } : {}),
        background: args.background === "chroma" ? "chroma" : "transparent",
        decomposeLayers: Boolean(args.decomposeLayers),
        ...(refGraph ? { referenceGraph: refGraph } : {}),
      });

      const content: McpContent[] = [];
      if (refPngB64) content.push({ type: "image", mimeType: "image/png", data: refPngB64 });
      content.push({ type: "text", text: JSON.stringify({ ok: true, ...pack }, null, 2) });
      return { content };
    },
  }),

  defineMcpTool({
    name: "px_scene_inspect",
    description:
      "宣言的 2D シーン（*.scene.px.json）の v4 構成（パララックス・前景・タイルマップ・エンティティ・光源・天候・ゴッドレイ・パレットロック）を詳細診断し、任意でプレビュー PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "*.scene.px.json パス" },
        renderPreview: { type: "boolean", description: "true で先頭フレームの合成 PNG をインライン返却（既定 true）" },
        preset: { type: "string", enum: [...VALID_LIGHTING_PRESETS], description: "時間帯プリセット上書き" },
        paletteLock: { type: "string", enum: Object.keys(PALETTE_PRESETS), description: "パレットロック上書き" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      if (!file) return errResult("ERROR [E_CLI] px_scene_inspect: file を指定してください。");
      if (!existsSync(file)) return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);
      const absScene = resolve(file);
      const compiled = compileSceneText(readFileSync(absScene, "utf8"));
      if (!compiled.scene) return errResult(`ERROR [E_SCENE] ${JSON.stringify(compiled.issues)}`);
      const sc = compiled.scene;
      const summary = {
        ok: true,
        file: absScene,
        canvas: sc.canvas,
        parallaxCount: sc.parallax ? 1 : 0,
        foregroundCount: sc.foreground?.length ?? 0,
        tilemapsCount: sc.tilemaps.length,
        entities: sc.entities.map((e, idx) => ({ index: idx, id: e.id, graph: e.graph, x: e.x, y: e.y })),
        lighting: {
          preset: sc.lighting?.preset ?? "day",
          lightsCount: sc.lighting?.lights.length ?? 0,
          contactShadows: Boolean(sc.lighting?.contactShadows),
          castShadows: Boolean(sc.lighting?.castShadows),
          paletteLock: sc.lighting?.paletteLock ?? null,
        },
        atmosphere: {
          godrays: Boolean(sc.atmosphere?.godrays),
          parallaxFog: Boolean(sc.atmosphere?.parallaxFog),
          waterReflection: Boolean(sc.waterReflection),
        },
        weather: sc.weather ? { mode: sc.weather.mode, lightning: Boolean(sc.weather.lightning) } : null,
        chromatic: sc.chromatic ?? null,
        issues: compiled.issues,
      };

      const content: McpContent[] = [];
      if (args.renderPreview !== false) {
        const loader = makeSceneAssetLoader(absScene);
        const preset = typeof args.preset === "string" && isSceneLightingPreset(args.preset) ? (args.preset as SceneLightingPreset) : undefined;
        const paletteLock = typeof args.paletteLock === "string" && PALETTE_PRESETS[args.paletteLock] ? args.paletteLock : undefined;
        const composed = composeScene(sc, loader, {
          ...(preset ? { lightingPresetOverride: preset } : {}),
          ...(paletteLock ? { paletteLockOverride: paletteLock } : {}),
        });
        if (composed.frames.length > 0) {
          const f0 = composed.frames[0]!;
          const png = encodePng(f0.width, f0.height, f0.rgba);
          content.push({ type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") });
        }
      }
      content.push({ type: "text", text: JSON.stringify(summary, null, 2) });
      return { content };
    },
  }),

  defineMcpTool({
    name: "px_compare",
    description:
      "複数グラフ（およびバリアント・時代ルック・4 方向）を 1 枚の決定的比較グリッド PNG（暗＋明）＋ メタ JSON として並置生成し、画像と採点一覧を返す。",
    inputSchema: {
      type: "object",
      required: ["inputs", "outPath"],
      properties: {
        inputs: { type: "array", items: { type: "string" }, description: "比較する *.px.json ファイルまたはフォルダの配列" },
        outPath: { type: "string", description: "出力 PNG パス（例: out/compare.png）" },
        mode: { type: "string", enum: ["peak", "strip"], description: "peak=代表フレームグリッド / strip=4コマ横並び" },
        allVariants: { type: "boolean" },
        allLooks: { type: "boolean" },
        allDirections: { type: "boolean" },
        cols: { type: "integer", description: "列数（1〜16）" },
        scale: { type: "integer", description: "整数拡大倍率（1〜8）" },
      },
    },
    run(args) {
      const allowed = new Set(["inputs", "outPath", "mode", "allVariants", "allLooks", "allDirections", "cols", "scale"]);
      for (const k of Object.keys(args)) {
        if (!allowed.has(k)) {
          return errResult(`ERROR [E_CLI] px_compare: 未知の引数 "${k}" です（許可キー: ${[...allowed].join(", ")}）。`);
        }
      }
      if (!Array.isArray(args.inputs) || args.inputs.length === 0 || !args.inputs.every((x): x is string => typeof x === "string" && x.trim().length > 0)) {
        return errResult("ERROR [E_CLI] px_compare: inputs は 1 件以上のパス文字列配列で指定してください。");
      }
      if (typeof args.outPath !== "string" || args.outPath.trim() === "") {
        return errResult("ERROR [E_CLI] px_compare: outPath は空でない出力 PNG パスで指定してください。");
      }
      if (args.mode !== undefined && args.mode !== "peak" && args.mode !== "strip") {
        return errResult(`ERROR [E_CLI] px_compare: mode (${String(args.mode)}) は peak または strip で指定してください。`);
      }
      for (const bk of ["allVariants", "allLooks", "allDirections"] as const) {
        if (args[bk] !== undefined && typeof args[bk] !== "boolean") {
          return errResult(`ERROR [E_CLI] px_compare: ${bk} は boolean で指定してください。`);
        }
      }
      if (args.cols !== undefined && (typeof args.cols !== "number" || !Number.isInteger(args.cols) || args.cols < 1 || args.cols > 16)) {
        return errResult("ERROR [E_CLI] px_compare: cols は 1〜16 の整数で指定してください。");
      }
      if (args.scale !== undefined && (typeof args.scale !== "number" || !Number.isInteger(args.scale) || args.scale < 1 || args.scale > 8)) {
        return errResult("ERROR [E_CLI] px_compare: scale は 1〜8 の整数で指定してください。");
      }
      try {
        const res = runCompareJob({
          inputs: args.inputs,
          outPath: args.outPath.trim(),
          ...(args.mode ? { mode: args.mode as CompareMode } : {}),
          allVariants: args.allVariants === true,
          allLooks: args.allLooks === true,
          allDirections: args.allDirections === true,
          ...(args.cols !== undefined ? { cols: args.cols } : {}),
          ...(args.scale !== undefined ? { scale: args.scale } : {}),
        });
        const content: McpContent[] = [];
        if (existsSync(res.out)) {
          content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.out).toString("base64") });
        }
        content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
        return { content };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_compare: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }),

  defineMcpTool({
    name: "px_lint",
    description:
      "グラフ群の静的リント（コンパイル検証・未使用要素・直書き色・ループ非周期式・disabled ノード・自動パーツ化候補）を実行し、構造化診断 JSON を返す。",
    inputSchema: {
      type: "object",
      required: ["inputs"],
      properties: {
        inputs: { type: "array", items: { type: "string" }, description: "解析する *.px.json ファイルまたはフォルダの配列" },
        strict: { type: "boolean", description: "true で警告もエラー扱いにする" },
      },
    },
    run(args) {
      const allowed = new Set(["inputs", "strict"]);
      for (const k of Object.keys(args)) {
        if (!allowed.has(k)) {
          return errResult(`ERROR [E_CLI] px_lint: 未知の引数 "${k}" です（許可キー: inputs, strict）。`);
        }
      }
      if (!Array.isArray(args.inputs) || args.inputs.length === 0 || !args.inputs.every((x): x is string => typeof x === "string" && x.trim().length > 0)) {
        return errResult("ERROR [E_CLI] px_lint: inputs は 1 件以上のパス文字列配列で指定してください。");
      }
      if (args.strict !== undefined && typeof args.strict !== "boolean") {
        return errResult("ERROR [E_CLI] px_lint: strict は boolean で指定してください。");
      }
      try {
        const res = runLintJob(args.inputs, args.strict === true);
        return {
          content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          ...(res.ok ? {} : { isError: true }),
        };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_lint: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }),

  defineMcpTool({
    name: "px_evolve",
    description:
      "グラフの params を決定的に変異させ、score + critique 自動採点ランキング＆比較シート PNG（暗＋明）を返す（任意で上位案を variants へ保存）。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "対象 *.px.json パス" },
        count: { type: "integer", description: "生成候補数（1〜24、既定 6）" },
        mutate: { type: "number", description: "変異幅（0.05〜1.0、既定 0.3）" },
        seed: { type: "integer", description: "決定シード（既定 1）" },
        saveVariants: { type: "integer", description: "上位 K 案を variants へ CST 保存（0〜count、既定 0）" },
        outDir: { type: "string", description: "出力先フォルダ" },
      },
    },
    run(args) {
      const allowed = new Set(["file", "count", "mutate", "seed", "saveVariants", "outDir"]);
      for (const k of Object.keys(args)) {
        if (!allowed.has(k)) {
          return errResult(`ERROR [E_CLI] px_evolve: 未知の引数 "${k}" です（許可キー: ${[...allowed].join(", ")}）。`);
        }
      }
      if (typeof args.file !== "string" || args.file.trim() === "") {
        return errResult("ERROR [E_CLI] px_evolve: file を指定してください。");
      }
      if (args.count !== undefined && (typeof args.count !== "number" || !Number.isInteger(args.count) || args.count < 1 || args.count > 24)) {
        return errResult("ERROR [E_CLI] px_evolve: count は 1〜24 の整数で指定してください。");
      }
      if (args.mutate !== undefined && (typeof args.mutate !== "number" || !Number.isFinite(args.mutate) || args.mutate <= 0 || args.mutate > 1)) {
        return errResult("ERROR [E_CLI] px_evolve: mutate は 0 より大きく 1 以下の数値で指定してください。");
      }
      if (args.seed !== undefined && (typeof args.seed !== "number" || !Number.isInteger(args.seed))) {
        return errResult("ERROR [E_CLI] px_evolve: seed は整数で指定してください。");
      }
      if (args.saveVariants !== undefined && (typeof args.saveVariants !== "number" || !Number.isInteger(args.saveVariants) || args.saveVariants < 0)) {
        return errResult("ERROR [E_CLI] px_evolve: saveVariants は 0 以上の整数で指定してください。");
      }
      if (args.outDir !== undefined && (typeof args.outDir !== "string" || args.outDir.trim() === "")) {
        return errResult("ERROR [E_CLI] px_evolve: outDir は空でないパス文字列で指定してください。");
      }
      try {
        const res = runEvolveJob({
          file: args.file.trim(),
          ...(args.count !== undefined ? { count: args.count } : {}),
          ...(args.mutate !== undefined ? { mutate: args.mutate } : {}),
          ...(args.seed !== undefined ? { seed: args.seed } : {}),
          ...(args.saveVariants !== undefined ? { saveVariants: args.saveVariants } : {}),
          ...(args.outDir !== undefined ? { outDir: args.outDir.trim() } : {}),
        });
        const content: McpContent[] = [];
        if (existsSync(res.contactSheet)) {
          content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactSheet).toString("base64") });
        }
        content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
        return { content };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_evolve: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }),

  defineMcpTool({
    name: "px_transitions",
    description:
      "全クリップ中断遷移のシルエット跳躍・重心移動・ソケット反転を監査し、ワースト遷移比較シート PNG（base64）・ハブ/スメアアトラス・ランタイム遷移マニフェスト JSON を返す。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "対象 *.px.json パス" },
        outDir: { type: "string", description: "指定時のみ監査シート・アトラス・マニフェストを書き出す出力先フォルダ" },
        top: { type: "integer", description: "監査シートに並べるワースト遷移件数（1〜64、既定 12）" },
        variant: { type: "string", description: "バリアント名" },
        direction: { type: "string", enum: [...VALID_DIRECTIONS], description: "向き指定" },
        style: { type: "string", description: "共有スタイルファイルパス" },
        look: { type: "string", enum: [...LOOK_PRESETS], description: "時代ルック上書き" },
        strict: { type: "boolean", description: "true で未カバー高コスト遷移がある場合にエラー終了" },
      },
    },
    run(args) {
      const allowed = new Set(["file", "outDir", "top", "variant", "direction", "style", "look", "strict"]);
      for (const k of Object.keys(args)) {
        if (!allowed.has(k)) {
          return errResult(`ERROR [E_CLI] px_transitions: 未知の引数 "${k}" です（許可キー: ${[...allowed].join(", ")}）。`);
        }
      }
      if (typeof args.file !== "string" || args.file.trim() === "") {
        return errResult("ERROR [E_CLI] px_transitions: file を指定してください。");
      }
      if (args.outDir !== undefined && (typeof args.outDir !== "string" || args.outDir.trim() === "")) {
        return errResult("ERROR [E_CLI] px_transitions: outDir は非空の文字列で指定してください。");
      }
      if (args.top !== undefined && (typeof args.top !== "number" || !Number.isInteger(args.top) || args.top < 1 || args.top > 64)) {
        return errResult(`ERROR [E_CLI] px_transitions: top は 1〜64 の整数で指定してください（指定値: ${String(args.top)}）。`);
      }
      if (args.variant !== undefined && (typeof args.variant !== "string" || args.variant.trim() === "")) {
        return errResult("ERROR [E_CLI] px_transitions: variant は非空の文字列で指定してください。");
      }
      if (args.direction !== undefined && (typeof args.direction !== "string" || !isDirection4(args.direction))) {
        return errResult(`ERROR [E_CLI] px_transitions: 未対応の direction "${String(args.direction)}" です（指定可能: ${VALID_DIRECTIONS.join(", ")}）。`);
      }
      if (args.style !== undefined && (typeof args.style !== "string" || args.style.trim() === "")) {
        return errResult("ERROR [E_CLI] px_transitions: style は非空の文字列で指定してください。");
      }
      if (args.look !== undefined && (typeof args.look !== "string" || !isLookPreset(args.look))) {
        return errResult(`ERROR [E_CLI] px_transitions: 未対応の look "${String(args.look)}" です（指定可能: ${LOOK_PRESETS.join(", ")}）。`);
      }
      if (args.strict !== undefined && typeof args.strict !== "boolean") {
        return errResult("ERROR [E_CLI] px_transitions: strict は boolean で指定してください。");
      }
      const outDir = typeof args.outDir === "string" ? args.outDir.trim() : undefined;
      try {
        const res = runTransitionsJob({
          file: args.file.trim(),
          ...(outDir ? { outDir } : {}),
          writeOutputs: Boolean(outDir),
          ...(typeof args.top === "number" ? { top: args.top } : {}),
          ...(typeof args.variant === "string" ? { variant: args.variant.trim() } : {}),
          ...(typeof args.direction === "string" ? { direction: args.direction as Direction4 } : {}),
          ...(typeof args.style === "string" ? { style: args.style.trim() } : {}),
          ...(typeof args.look === "string" ? { look: args.look as LookPreset } : {}),
          strict: args.strict === true,
        });
        const { contactSheetPng, ...publicRes } = res;
        const content: McpContent[] = [];
        if (contactSheetPng) {
          content.push({ type: "image", mimeType: "image/png", data: Buffer.from(contactSheetPng).toString("base64") });
        }
        content.push({ type: "text", text: JSON.stringify(publicRes, null, 2) });
        return { content, ...(res.ok ? {} : { isError: true }) };
      } catch (err) {
        return errResult(`ERROR [E_TRANSITION] ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }),
];
