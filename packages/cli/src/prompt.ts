// Phase 29: `pxgraph prompt <subject|file.px.json>`
// Nano Banana 3 向け厳密 HEX パレット＆参照シート付きプロンプトパック生成 CLI。
// デフォルト完全オフライン（外部通信ゼロ）。`--generate` 明示指定かつ `GEMINI_API_KEY` 設定時のみ
// Gemini Interactions API へ直接リクエストし、さらに `--auto-ingest` でそのまま整数ドット絵化まで繋げられる。

import {
  PALETTE_PRESETS,
  PROMPT_ASSET_KINDS,
  buildNanoBananaPromptPack,
  compileGraphText,
  packSheet,
  renderGraph,
  type CompiledGraph,
  type PromptAssetKind,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { extractCharaPaletteFromFile, extractStylePaletteHexes, runIngest } from "./ingest";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { decodePng, encodePng } from "./png";

function parseWxH(raw: string): [number, number] | null {
  const m = raw.trim().match(/^(\d+)x(\d+)$/i);
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 8 || h < 8) return null;
  return [w, h];
}

interface GeminiInteractionImageResp {
  output_image?: { data?: string; mime_type?: string };
  steps?: Array<{
    type?: string;
    content?: Array<{ type?: string; data?: string; mime_type?: string; text?: string }>;
  }>;
  error?: { message?: string };
}

async function generateWithGeminiApi(
  model: string,
  prompt: string,
  apiKey: string,
  refImagePng?: Uint8Array,
): Promise<{ pngBytes: Uint8Array; mimeType: string }> {
  const inputBlocks: Array<Record<string, unknown>> = [{ type: "text", text: prompt }];
  if (refImagePng) {
    inputBlocks.push({
      type: "image",
      data: Buffer.from(refImagePng).toString("base64"),
      mime_type: "image/png",
    });
  }

  const resp = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey,
      "Content-Type": "application/json",
      "Api-Revision": "2026-05-20",
    },
    body: JSON.stringify({
      model,
      input: inputBlocks,
    }),
  });

  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Gemini API エラー (${resp.status}): ${body.slice(0, 300)}`);
  }
  const data = (await resp.json()) as GeminiInteractionImageResp;
  if (data.output_image?.data) {
    return {
      pngBytes: new Uint8Array(Buffer.from(data.output_image.data, "base64")),
      mimeType: data.output_image.mime_type ?? "image/png",
    };
  }
  if (Array.isArray(data.steps)) {
    for (let i = data.steps.length - 1; i >= 0; i--) {
      const content = data.steps[i]?.content;
      if (!Array.isArray(content)) continue;
      for (const part of content) {
        if (part.type === "image" && part.data) {
          return {
            pngBytes: new Uint8Array(Buffer.from(part.data, "base64")),
            mimeType: part.mime_type ?? "image/png",
          };
        }
      }
    }
  }
  throw new Error(data.error?.message ?? "応答から生成画像データが見つかりませんでした。");
}

export async function cmdPrompt(args: string[]): Promise<number> {
  let subjectOrFile: string | undefined;
  let subjectOverride: string | undefined;
  let kind: PromptAssetKind | undefined;
  let size: [number, number] | undefined;
  let frames: number | undefined;
  let model = "gemini-nano-banana-3";
  let palettePreset: string | undefined;
  let styleFile: string | undefined;
  let fromChara: string | undefined;
  let background: "transparent" | "chroma" = "transparent";
  let decomposeLayers = false;
  let outDir: string | undefined;
  let refOutDir: string | undefined;
  let doGenerate = false;
  let autoIngest = false;
  let jsonOut = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--subject") subjectOverride = args[++i];
    else if (a === "--kind") {
      const v = args[++i] ?? "";
      if (!(PROMPT_ASSET_KINDS as readonly string[]).includes(v)) {
        process.stderr.write(`ERROR [E_CLI] --kind は ${PROMPT_ASSET_KINDS.join(" | ")} のいずれかを指定してください。\n`);
        return 1;
      }
      kind = v as PromptAssetKind;
    } else if (a === "--size") {
      const p = parseWxH(args[++i] ?? "");
      if (!p) {
        process.stderr.write("ERROR [E_CLI] --size は WxH 形式で指定してください（例: --size 48x48）。\n");
        return 1;
      }
      size = p;
    } else if (a === "--frames") {
      frames = Math.max(1, Math.min(32, Math.round(Number(args[++i] ?? 1))));
    } else if (a === "--model" || a === "-m") {
      model = args[++i] ?? model;
    } else if (a === "--palette") {
      const v = (args[++i] ?? "").toLowerCase();
      if (!PALETTE_PRESETS[v]) {
        process.stderr.write(`ERROR [E_CLI] 未知のパレット "${v}" です。候補: ${Object.keys(PALETTE_PRESETS).join(", ")}\n`);
        return 1;
      }
      palettePreset = v;
    } else if (a === "--style") styleFile = args[++i];
    else if (a === "--from-chara") fromChara = args[++i];
    else if (a === "--bg") {
      const v = args[++i] ?? "";
      if (v !== "transparent" && v !== "chroma") {
        process.stderr.write("ERROR [E_CLI] --bg は transparent | chroma のいずれかを指定してください。\n");
        return 1;
      }
      background = v;
    } else if (a === "--layers") decomposeLayers = true;
    else if (a === "--out") outDir = args[++i];
    else if (a === "--ref-out") refOutDir = args[++i];
    else if (a === "--generate") doGenerate = true;
    else if (a === "--auto-ingest") {
      doGenerate = true;
      autoIngest = true;
    } else if (a === "--json") jsonOut = true;
    else if (!a.startsWith("-") && !subjectOrFile) subjectOrFile = a;
    else {
      process.stderr.write(
        `ERROR [E_CLI] prompt: 不明なオプション "${a}" です。\n  修正方法: pxgraph prompt "<題材>" [--size 48x48] [--frames 4] [--palette endesga32] [--style pxgraph.style.json] [--out out/prompt]\n`,
      );
      return 1;
    }
  }

  let referenceGraph: CompiledGraph | undefined;
  let refImagePath: string | undefined;
  let refImageBytes: Uint8Array | undefined;
  let stem = "nb3-asset";

  if (subjectOrFile && subjectOrFile.endsWith(".px.json") && existsSync(resolve(subjectOrFile))) {
    const abs = resolve(subjectOrFile);
    stem = basename(abs, ".px.json");
    const text = readFileSync(abs, "utf8");
    const compiled = compileGraphText(text, {
      basePath: abs,
      loadStyle: makeStyleLoader(abs),
      loadGraph: makeGraphLoader(abs),
      loadImage: (rel) => {
        const full = resolve(dirname(abs), rel);
        if (!existsSync(full)) return { error: `missing ${rel}` };
        return decodePng(readFileSync(full));
      },
    });
    if (!compiled.graph) {
      process.stderr.write(`ERROR [E_COMPILE] ${subjectOrFile} のコンパイルに失敗しました。\n`);
      return 1;
    }
    referenceGraph = compiled.graph;

    const refDir = refOutDir ?? outDir;
    if (refDir) {
      const rendered = renderGraph(referenceGraph);
      const packed = packSheet(rendered.frames, 0, 0, 4);
      refImageBytes = encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba);
      mkdirSync(refDir, { recursive: true });
      refImagePath = join(refDir, `${stem}.ref.png`);
      writeFileSync(refImagePath, refImageBytes);
    }
  }

  let styleHexes: string[] | undefined;
  if (fromChara) {
    try {
      styleHexes = [...extractCharaPaletteFromFile(fromChara).paletteHexes];
    } catch (err) {
      process.stderr.write(
        `ERROR [E_CHARA] prompt --from-chara: ${err instanceof Error ? err.message : String(err)}\n  修正方法: 有効な charagraph ファイル（*.chara.json）のパスを指定する。\n`,
      );
      return 1;
    }
  } else if (styleFile) {
    try {
      styleHexes = extractStylePaletteHexes(styleFile);
    } catch (err) {
      process.stderr.write(`ERROR [E_STYLE] ${err instanceof Error ? err.message : String(err)}\n`);
      return 1;
    }
  }

  const outImagePath = outDir ? join(outDir, `${stem}.nb3.png`) : undefined;
  const pack = buildNanoBananaPromptPack({
    ...(subjectOverride ? { subject: subjectOverride } : !referenceGraph && subjectOrFile ? { subject: subjectOrFile } : {}),
    ...(kind ? { kind } : {}),
    ...(size ? { size } : {}),
    ...(frames ? { frames } : {}),
    model,
    ...(styleHexes ? { paletteHexes: styleHexes } : {}),
    ...(palettePreset ? { palettePreset } : {}),
    background,
    decomposeLayers,
    ...(referenceGraph ? { referenceGraph } : {}),
    ...(refImagePath ? { referenceImagePath: refImagePath } : {}),
    ...(outImagePath ? { outputImagePath: outImagePath } : {}),
  });

  let promptTxtPath: string | undefined;
  let promptJsonPath: string | undefined;
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    promptTxtPath = join(outDir, `${stem}.prompt.txt`);
    promptJsonPath = join(outDir, `${stem}.prompt.json`);
    writeFileSync(promptTxtPath, pack.prompt + "\n\n" + pack.negativeGuidance + "\n", "utf8");
    writeFileSync(promptJsonPath, JSON.stringify(pack, null, 2) + "\n", "utf8");
  }

  let generatedPngPath: string | undefined;
  let ingestedGraphPath: string | undefined;

  if (doGenerate) {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      process.stderr.write(
        "ERROR [E_AUTH] --generate を使うには環境変数 GEMINI_API_KEY を設定してください。\n  修正方法: export GEMINI_API_KEY=... を設定するか、--generate を外してプロンプトパックだけ出力して外部ツール（Nano Banana 3 / gemini-api）へ渡してください。\n",
      );
      return 1;
    }
    try {
      const gen = await generateWithGeminiApi(pack.model, pack.prompt, apiKey, refImageBytes);
      const destDir = outDir ?? resolve("out/nb3");
      mkdirSync(destDir, { recursive: true });
      generatedPngPath = join(destDir, `${stem}.nb3.png`);
      writeFileSync(generatedPngPath, gen.pngBytes);

      if (autoIngest) {
        const ing = runIngest({
          inputs: [generatedPngPath],
          outFile: join(destDir, `${stem}.px.json`),
          previewDir: destDir,
          size: pack.targetSize,
          ...(pack.frames > 1 && pack.kind === "sheet" ? { grid: [pack.frames, 1], stabilize: "foot" } : {}),
          removeBg: background === "chroma" ? "chroma" : "auto",
          ...(palettePreset ? { palettePreset } : {}),
          ...(styleFile ? { styleFile } : {}),
          ...(fromChara ? { fromChara } : {}),
          autoNormal: true,
        });
        ingestedGraphPath = ing.outFile;
      }
    } catch (err) {
      process.stderr.write(`ERROR [E_GENERATE] ${err instanceof Error ? err.message : String(err)}\n`);
      return 1;
    }
  }

  if (jsonOut) {
    process.stdout.write(
      JSON.stringify(
        {
          ...pack,
          ...(refImagePath ? { referenceImagePath: refImagePath } : {}),
          ...(promptTxtPath ? { promptTxtPath } : {}),
          ...(promptJsonPath ? { promptJsonPath } : {}),
          ...(generatedPngPath ? { generatedPngPath } : {}),
          ...(ingestedGraphPath ? { ingestedGraphPath } : {}),
        },
        null,
        2,
      ) + "\n",
    );
  } else {
    process.stdout.write(`Nano Banana 3 プロンプトパック (${pack.model} / ${pack.kind} / ${pack.targetSize[0]}x${pack.targetSize[1]} ${pack.frames}F)\n`);
    process.stdout.write(`--- PROMPT ---\n${pack.prompt}\n\n${pack.negativeGuidance}\n--- END ---\n`);
    process.stdout.write(`推奨生成コマンド:\n  ${pack.recommendedGeminiCliCommand}\n`);
    process.stdout.write(`推奨インジェストコマンド:\n  ${pack.recommendedIngestCommand}\n`);
    if (refImagePath) process.stdout.write(`参照シート PNG: ${refImagePath}\n`);
    if (promptTxtPath) process.stdout.write(`保存先: ${promptTxtPath} / ${promptJsonPath}\n`);
    if (generatedPngPath) process.stdout.write(`生成 PNG: ${generatedPngPath}\n`);
    if (ingestedGraphPath) process.stdout.write(`自動インジェスト済みグラフ: ${ingestedGraphPath}\n`);
  }

  return 0;
}
