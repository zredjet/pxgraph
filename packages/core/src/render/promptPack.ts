// Phase 29: Nano Banana 3 向け最適化プロンプト＆厳密 HEX パレットパック生成（純粋 TS・完全オフライン対応）。
// CLI (`pxgraph prompt`)、MCP (`px_prompt_pack`)、GUI Editor v4 のすべてで共通利用できる。

import { collectPaletteOpaqueColors, colorLuma, formatHexColor } from "../graph/color";
import { PALETTE_PRESETS } from "../graph/palettes";
import type { CompiledGraph, Rgba } from "../graph/types";

export const PROMPT_ASSET_KINDS = ["sprite", "sheet", "portrait", "tile", "layers", "background"] as const;
export type PromptAssetKind = (typeof PROMPT_ASSET_KINDS)[number];

export const NANO_BANANA_MODELS = [
  "gemini-nano-banana-3",
  "gemini-nano-banana-2.1",
  "gemini-3-pro-image",
  "gemini-3.1-flash-lite-image",
] as const;
export type NanoBananaModel = (typeof NANO_BANANA_MODELS)[number];

export interface PromptPackOptions {
  /** 描きたい題材の説明（省略時は referenceGraph の description を利用）。 */
  subject?: string;
  /** アセット種別（既定: frames > 1 なら "sheet"、tile なら "tile"、それ以外は "sprite"）。 */
  kind?: PromptAssetKind;
  /** ターゲット整数ドット解像度 [w, h]（既定 [48, 48]）。 */
  size?: readonly [number, number];
  /** フレーム数（既定 1）。 */
  frames?: number;
  /** 対象モデル（既定 "gemini-nano-banana-3"）。 */
  model?: string;
  /** 厳密 HEX パレット（指定時は Nano Banana 3 の Exact HEX 制御指示へ埋め込む）。 */
  paletteHexes?: readonly string[];
  /** パレットプリセット名（paletteHexes 未指定時に使用）。 */
  palettePreset?: string;
  /** 背景モード: "transparent"（Nano Banana 3 ネイティブ透過推奨）または "chroma"（#00FF00）。 */
  background?: "transparent" | "chroma";
  /** Nano Banana 3 のレイヤー分解出力を要求するか。 */
  decomposeLayers?: boolean;
  /** 参照用 compiled graph（サイズ・パレット・説明を自動継承）。 */
  referenceGraph?: CompiledGraph;
  /** 参照画像ファイルパス（コマンド例へ埋め込み用）。 */
  referenceImagePath?: string;
  /** 出力 PNG パス（コマンド例へ埋め込み用）。 */
  outputImagePath?: string;
}

export interface PromptPackResult {
  model: string;
  kind: PromptAssetKind;
  subject: string;
  targetSize: [number, number];
  frames: number;
  paletteHexes: string[];
  prompt: string;
  negativeGuidance: string;
  recommendedGeminiCliCommand: string;
  recommendedIngestCommand: string;
  notes: string[];
}

function dedupeAndSortHexes(hexes: readonly string[]): string[] {
  const seen = new Set<string>();
  const list: Array<{ hex: string; luma: number }> = [];
  for (const h of hexes) {
    const norm = h.trim().toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(norm) || seen.has(norm)) continue;
    seen.add(norm);
    const r = parseInt(norm.slice(1, 3), 16);
    const g = parseInt(norm.slice(3, 5), 16);
    const b = parseInt(norm.slice(5, 7), 16);
    list.push({ hex: norm, luma: colorLuma([r, g, b, 255]) });
  }
  list.sort((a, b) => a.luma - b.luma);
  return list.map((x) => x.hex);
}

function extractGraphHexes(graph: CompiledGraph): string[] {
  const cols: Rgba[] = collectPaletteOpaqueColors(graph.palette);
  return dedupeAndSortHexes(cols.map((c) => formatHexColor([c[0], c[1], c[2], 255])));
}

/**
 * `pxgraph` のパレット・解像度・ゲーム仕様から Nano Banana 3 向け最適化プロンプトパックを構築する。
 */
export function buildNanoBananaPromptPack(opts: PromptPackOptions): PromptPackResult {
  const ref = opts.referenceGraph;
  const w = Math.max(8, Math.round(opts.size?.[0] ?? ref?.canvas.width ?? 48));
  const h = Math.max(8, Math.round(opts.size?.[1] ?? ref?.canvas.height ?? 48));
  const frames = Math.max(1, Math.round(opts.frames ?? ref?.canvas.frames ?? 1));
  const isTile = opts.kind === "tile" || (!opts.kind && Boolean(ref?.canvas.tile));
  const kind: PromptAssetKind =
    opts.kind ??
    (opts.decomposeLayers ? "layers" : isTile ? "tile" : frames > 1 ? "sheet" : "sprite");
  const model = opts.model?.trim() || "gemini-nano-banana-3";
  const bg = opts.background ?? "transparent";

  let paletteHexes: string[] = [];
  if (opts.paletteHexes && opts.paletteHexes.length > 0) {
    paletteHexes = dedupeAndSortHexes(opts.paletteHexes);
  } else if (ref) {
    paletteHexes = extractGraphHexes(ref);
  } else if (opts.palettePreset && PALETTE_PRESETS[opts.palettePreset.toLowerCase()]) {
    paletteHexes = dedupeAndSortHexes(PALETTE_PRESETS[opts.palettePreset.toLowerCase()]!);
  }

  const subject =
    opts.subject?.trim() ||
    ref?.description?.trim() ||
    "fantasy 16-bit RPG hero knight in dynamic combat stance";

  const lines: string[] = [];

  if (kind === "sheet") {
    lines.push(
      `Create a crisp 2D pixel-art game sprite sheet for: ${subject}.`,
      `Layout: ${frames} sequential animation frames arranged in a single horizontal row (${frames}x1 uniform grid, identical cell bounding boxes, shared flat ground baseline so the character's feet stay locked on the same Y coordinate across every frame).`,
    );
  } else if (kind === "tile") {
    lines.push(
      `Create a seamless 2D pixel-art tileable game texture for: ${subject}.`,
      `Layout: Top-down / orthographic tile that wraps seamlessly on both left-right and top-bottom edges with zero visible seams or border vignettes.`,
    );
  } else if (kind === "portrait") {
    lines.push(
      `Create an expressive 16-bit JRPG pixel-art character portrait bust for: ${subject}.`,
      `Composition: Clean readable silhouette centered with a 2-pixel breathing margin, vivid eyes, crisp cluster shading.`,
    );
  } else if (kind === "layers") {
    lines.push(
      `Create a 2D pixel-art game scene prepared for clean layer decomposition: ${subject}.`,
      `Layers: Separate clearly into distinct visual depth planes (1: distant sky/horizon, 2: midground architecture/terrain, 3: hero/focal subject, 4: foreground framing foliage/pillars) with crisp silhouette boundaries between planes.`,
    );
  } else if (kind === "background") {
    lines.push(
      `Create a 16-bit / HD-2D side-scrolling pixel-art game environment backdrop for: ${subject}.`,
      `Composition: Clear atmospheric depth planes, cohesive color clusters, clean horizontal readability.`,
    );
  } else {
    lines.push(
      `Create a crisp 2D pixel-art game sprite for: ${subject}.`,
      `Composition: Single centered subject with a clear iconic silhouette and 2-pixel outer margin.`,
    );
  }

  lines.push(
    `Technical Pixel-Art Spec:`,
    `- Target logical pixel resolution: ${w}x${h} pixels${frames > 1 && kind === "sheet" ? ` per frame (${w * frames}x${h} total strip)` : ""}.`,
    `- Uniform square pixel grid with zero mixels (every logical pixel must have identical size and align to one strict grid).`,
    `- Crisp hard pixel edges, NO anti-aliasing, NO blurry gradients, NO soft glow or bloom (pxgraph will add deterministic bloom, rim lighting, and HD-2D normal maps later).`,
    `- Consistent top-left directional lighting (light vector [-1, -1]) with cohesive pixel clusters and dark selective outlines.`,
  );

  if (bg === "transparent") {
    lines.push(
      `- Background: Pure transparent PNG cutout (alpha = 0 outside the subject; NO fake gray/white checkerboard pattern, NO soft drop shadow halo).`,
    );
  } else {
    lines.push(
      `- Background: Flat solid chroma-key green (#00FF00) with zero shading, zero noise, and hard un-antialiased edges against the sprite.`,
    );
  }

  if (paletteHexes.length > 0) {
    const shown = paletteHexes.slice(0, 24);
    lines.push(
      `- Strict Color Palette (use these exact HEX colors only): ${shown.join(", ")}.`,
    );
  }

  if (ref && opts.referenceImagePath) {
    lines.push(
      `- Reference Fidelity: Match the character proportions, silhouette language, lighting angle, and palette harmony of the attached reference sprite.`,
    );
  }

  const prompt = lines.join("\n");
  const negativeGuidance =
    "Avoid: mixels (mixed pixel sizes), anti-aliased fuzzy edges, soft radial airbrush glow, fake checkerboard background, drifting foot positions between frames, unrequested text/watermarks, and muddy low-contrast shading.";

  const outPng = opts.outputImagePath ?? "out/nb3-raw.png";
  const aspectRatio =
    kind === "sheet" && frames >= 4
      ? "16:9"
      : w > h * 1.4
        ? "16:9"
        : h > w * 1.4
          ? "9:16"
          : "1:1";

  const cliParts = [
    `gemini-api image`,
    JSON.stringify(prompt),
    `-m ${model}`,
    `--aspect-ratio ${aspectRatio}`,
    `--image-size 1K`,
  ];
  if (opts.referenceImagePath) {
    cliParts.push(`-i ${JSON.stringify(opts.referenceImagePath)}`);
  }
  cliParts.push(`--out ${JSON.stringify(outPng)}`);

  const ingestParts = [
    `pxgraph ingest ${JSON.stringify(outPng)}`,
    `--size ${w}x${h}`,
  ];
  if (frames > 1 && kind === "sheet") {
    ingestParts.push(`--grid ${frames}x1`, `--stabilize foot`);
  }
  if (bg === "chroma") {
    ingestParts.push(`--remove-bg chroma`);
  } else {
    ingestParts.push(`--remove-bg auto`);
  }
  if (opts.palettePreset && PALETTE_PRESETS[opts.palettePreset.toLowerCase()]) {
    ingestParts.push(`--palette ${opts.palettePreset.toLowerCase()}`);
  } else if (paletteHexes.length > 0 && paletteHexes.length <= 32) {
    ingestParts.push(`--max-colors ${paletteHexes.length}`);
  }
  ingestParts.push(`--auto-normal`, `--out out/ingested.px.json`, `--preview out/ingest-preview`);

  const notes = [
    "Nano Banana 3 の透過 PNG 出力および厳密 HEX 色指定に最適化したプロンプトです。",
    "ブルームやリムライト・ドロップシャドウは生成側でぼかさず、pxgraph 取り込み後に pixel.bloom / pixel.rimlight / pixel.autoNormal / vfx.aura で決定的に仕上げるのが高品質のコツです。",
  ];
  if (frames > 1 && kind === "sheet") {
    notes.push("生成したスプライトシートに ±数 px の足元ブレがあっても、pxgraph ingest --stabilize foot で自動的に整数整列されます。");
  }

  return {
    model,
    kind,
    subject,
    targetSize: [w, h],
    frames,
    paletteHexes,
    prompt,
    negativeGuidance,
    recommendedGeminiCliCommand: cliParts.join(" "),
    recommendedIngestCommand: ingestParts.join(" "),
    notes,
  };
}
