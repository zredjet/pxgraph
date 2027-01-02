// `pxgraph render` の共通オプション型・引数パーサ・エンジン書き出しヘルパ。

import {
  LOOK_PRESETS,
  RPGMAKER_TILE_SIZES,
  VALID_DIRECTIONS,
  isDirection4,
  isLookPreset,
  isRpgMakerTileSize,
  suggest,
  type Direction4,
  type GraphLoader,
  type ImageLoader,
  type JsonValue,
  type LookPreset,
  type RpgMakerObjectAnimation,
  type RpgMakerTileSize,
  type StyleLoader,
} from "@pxgraph/core";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { CODEGEN_TARGETS, defaultCodegenFileName, generateCatalogCode, type CodegenTarget } from "../codegen";
import {
  EXPORT_FORMATS,
  buildManifestJson,
  findGodotProject,
  writeEngineExport,
  type ExportAssetSheet,
  type ExportFormat,
  type ExportManifestEntry,
} from "../export";

export interface RenderCliOptions {
  file: string;
  outDir?: string;
  targetNodes: string[];
  overrides: Map<string, string>;
  imageOverride?: string;
  clipName?: string;
  allClips: boolean;
  direction?: Direction4;
  allDirections: boolean;
  variantName?: string;
  allVariants: boolean;
  sweepRaw?: string;
  gridFrame: number;
  showAnchor: boolean;
  showValue: boolean;
  styleOverride?: string;
  lookOverride?: LookPreset;
  allLooks: boolean;
  splitSlots: boolean;
  showSockets: boolean;
  showProvenance: boolean;
  showProxy: boolean;
  showFracture: boolean;
  showDialogue: boolean;
  checkA11y: boolean;
  locale?: string;
  localeFile?: string;
  allLocales: boolean;
  strict: boolean;
  formats: ExportFormat[];
  manifest?: string;
  codegen: CodegenTarget | null;
  codegenOut?: string;
  rpgTileSize?: RpgMakerTileSize;
  rpgScale?: number;
  rpgObject?: boolean;
  rpgObjectAnimation?: RpgMakerObjectAnimation;
  rpgWindow?: boolean;
}

export interface RenderBatchContext {
  readonly opts: RenderCliOptions;
  readonly text: string;
  readonly rawJson: JsonValue | undefined;
  readonly name: string;
  readonly absFile: string;
  readonly resolvedOut: string;
  readonly resolvedStyleOverride?: string;
  readonly resolvedImageOverride?: string;
  readonly startedAt: number;
  readonly baseLoad: ImageLoader;
  readonly baseStyleLoad: StyleLoader;
  readonly baseGraphLoad: GraphLoader;
  readonly externalLocales: ReadonlyMap<string, Record<string, string>>;
  readonly flatExternalLocaleStrings?: Record<string, string>;
}

export function emitRenderEngineOutputs(
  sheet: ExportAssetSheet,
  resolvedOut: string,
  formats: readonly ExportFormat[],
  manifest: string | undefined,
  codegen: CodegenTarget | null,
  codegenOut: string | undefined,
): { ok: true; warnings: string[] } | { ok: false } {
  const effectiveFormats: readonly ExportFormat[] =
    formats.length > 0 ? formats : manifest || codegen ? ["sheet"] : [];
  if (effectiveFormats.length === 0) return { ok: true, warnings: [] };

  let primaryEntry: ExportManifestEntry | null = null;
  let primaryFormat: ExportFormat = effectiveFormats[0]!;
  const allWarnings: string[] = [];
  for (const fmt of effectiveFormats) {
    let out: ReturnType<typeof writeEngineExport>;
    try {
      out = writeEngineExport(sheet, resolvedOut, fmt);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code = fmt === "rpgmaker" ? "E_RPGMAKER" : "E_EXPORT";
      const hint =
        fmt === "rpgmaker"
          ? "ソースタイルサイズ（16/24/48px）または --rpg-tile-size の指定を見直す。"
          : "出力先パスとグラフ設定を確認する。";
      process.stderr.write(`ERROR [${code}] render (${fmt}): ${msg}\n  修正方法: ${hint}\n`);
      return { ok: false };
    }
    if (!primaryEntry) {
      primaryEntry = out.entry;
      primaryFormat = fmt;
    }
    process.stdout.write(`書き出し(${fmt}): ${out.files.map((f) => join(resolvedOut, f)).join(", ")}\n`);
    if (out.warnings && out.warnings.length > 0) {
      for (const w of out.warnings) {
        process.stdout.write(`WARN [W_EXPORT] ${fmt}: ${w}\n`);
        allWarnings.push(w);
      }
    }
  }

  if (primaryEntry && manifest) {
    const mPath = isAbsolute(manifest) ? manifest : join(resolvedOut, manifest);
    mkdirSync(dirname(mPath), { recursive: true });
    writeFileSync(mPath, buildManifestJson([primaryEntry], primaryFormat), "utf8");
    process.stdout.write(`マニフェスト: ${mPath}\n`);
  }

  if (primaryEntry && codegen) {
    const cgPath = codegenOut
      ? isAbsolute(codegenOut)
        ? codegenOut
        : join(resolvedOut, codegenOut)
      : join(resolvedOut, defaultCodegenFileName(codegen));
    mkdirSync(dirname(cgPath), { recursive: true });
    const resDir = codegen === "gd" ? (findGodotProject(resolvedOut)?.resDir ?? null) : null;
    writeFileSync(cgPath, generateCatalogCode(codegen, [primaryEntry], { format: primaryFormat, resDir }), "utf8");
    process.stdout.write(`カタログ(${codegen}): ${cgPath}\n`);
  }
  return { ok: true, warnings: allWarnings };
}

export function parseRenderCliArgs(
  args: readonly string[],
): { ok: true; opts: RenderCliOptions; watchMode: boolean } | { ok: false; code: number } {
  let file: string | undefined;
  let outDir: string | undefined;
  const targetNodes: string[] = [];
  const overrides = new Map<string, string>();
  let imageOverride: string | undefined;
  let clipName: string | undefined;
  let allClips = false;
  let direction: Direction4 | undefined;
  let allDirections = false;
  let variantName: string | undefined;
  let allVariants = false;
  let sweepRaw: string | undefined;
  let gridFrame = 0;
  let showAnchor = false;
  let showValue = false;
  let styleOverride: string | undefined;
  let lookOverride: LookPreset | undefined;
  let allLooks = false;
  let splitSlots = false;
  let showSockets = false;
  let showProvenance = false;
  let showProxy = false;
  let showFracture = false;
  let showDialogue = false;
  let checkA11y = false;
  let locale: string | undefined;
  let localeFile: string | undefined;
  let allLocales = false;
  let strict = false;
  const formats: ExportFormat[] = [];
  let manifest: string | undefined;
  let codegen: CodegenTarget | null = null;
  let codegenOut: string | undefined;
  let rpgTileSize: RpgMakerTileSize | undefined;
  let rpgScale: number | undefined;
  let rpgObject = false;
  let rpgObjectAnimation: RpgMakerObjectAnimation | undefined;
  let rpgWindow = false;
  let watchMode = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") {
      const v = args[++i];
      if (!v || v.startsWith("-")) {
        process.stderr.write("ERROR [E_CLI] --out: 出力先フォルダを指定してください。\n  修正方法: --out out/my-dir\n");
        return { ok: false, code: 1 };
      }
      outDir = v;
    } else if (a === "--format") {
      const raw = args[++i] ?? "";
      const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
      if (parts.length === 0) {
        process.stderr.write(`ERROR [E_CLI] --format: 書き出し形式を指定してください。\n  修正方法: --format ${EXPORT_FORMATS.join(" | ")}\n`);
        return { ok: false, code: 1 };
      }
      for (const f of parts) {
        if (!(EXPORT_FORMATS as readonly string[]).includes(f)) {
          const cand = suggest(f, EXPORT_FORMATS);
          process.stderr.write(
            `ERROR [E_CLI] --format: 未知の書き出し形式 "${f}" です。\n  修正方法: ${cand ? `--format ${cand}` : `使える形式: ${EXPORT_FORMATS.join(", ")}`}\n`,
          );
          return { ok: false, code: 1 };
        }
        if (!formats.includes(f as ExportFormat)) formats.push(f as ExportFormat);
      }
    } else if (a === "--manifest") {
      manifest = args[++i];
      if (!manifest) {
        process.stderr.write("ERROR [E_CLI] --manifest: マニフェスト JSON のファイル名を指定してください。\n  修正方法: --manifest manifest.json\n");
        return { ok: false, code: 1 };
      }
    } else if (a === "--codegen") {
      const cg = args[++i];
      if (!cg || !(CODEGEN_TARGETS as readonly string[]).includes(cg)) {
        process.stderr.write('ERROR [E_CLI] --codegen: ts / gd / cs のいずれかを指定してください。\n  修正方法: --codegen ts\n');
        return { ok: false, code: 1 };
      }
      codegen = cg as CodegenTarget;
    } else if (a === "--codegen-out") {
      codegenOut = args[++i];
      if (!codegenOut) {
        process.stderr.write("ERROR [E_CLI] --codegen-out: 出力先ファイルパスを指定してください。\n  修正方法: --codegen-out catalog.ts\n");
        return { ok: false, code: 1 };
      }
    } else if (a === "--rpg-tile-size") {
      const raw = args[++i];
      const n = raw && !raw.startsWith("-") ? Number(raw) : NaN;
      if (!raw || raw.startsWith("-") || !isRpgMakerTileSize(n)) {
        process.stderr.write(
          `ERROR [E_CLI] --rpg-tile-size: "${raw ?? ""}" は RPG ツクール MZ で使えません。\n  修正方法: ${RPGMAKER_TILE_SIZES.join(" / ")} のいずれかを指定する（既定 48）。\n`,
        );
        return { ok: false, code: 1 };
      }
      rpgTileSize = n;
    } else if (a === "--rpg-scale") {
      const raw = args[++i];
      const n = raw && !raw.startsWith("-") ? Number(raw) : NaN;
      if (!raw || raw.startsWith("-") || !Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write(`ERROR [E_CLI] --rpg-scale: "${raw ?? ""}" は無効です（1〜16 の整数）。\n  修正方法: --rpg-scale 2\n`);
        return { ok: false, code: 1 };
      }
      rpgScale = n;
    } else if (a === "--rpg-object") {
      rpgObject = true;
    } else if (a === "--rpg-object-anim") {
      const raw = args[++i];
      if (!raw || raw.startsWith("-") || (raw !== "loop" && raw !== "step4")) {
        process.stderr.write(`ERROR [E_CLI] --rpg-object-anim: "${raw ?? ""}" は無効です。\n  修正方法: loop または step4 を指定する。\n`);
        return { ok: false, code: 1 };
      }
      rpgObjectAnimation = raw;
      rpgObject = true;
    } else if (a === "--rpg-window") {
      rpgWindow = true;
    } else if (a === "--watch") {
      watchMode = true;
    } else if (a === "--node") {
      const id = args[++i];
      if (!id) {
        process.stderr.write("ERROR [E_CLI] --node: ノード ID を指定してください。\n  修正方法: --node shaded\n");
        return { ok: false, code: 1 };
      }
      targetNodes.push(id);
    } else if (a === "--set") {
      const pair = args[++i];
      if (!pair || !pair.includes("=")) {
        process.stderr.write("ERROR [E_CLI] --set: 名前=値 の形式で指定してください。\n  修正方法: --set gemColor=#38b764\n");
        return { ok: false, code: 1 };
      }
      const eq = pair.indexOf("=");
      overrides.set(pair.slice(0, eq), pair.slice(eq + 1));
    } else if (a === "--clip") {
      clipName = args[++i];
      if (!clipName) {
        process.stderr.write("ERROR [E_CLI] --clip: クリップ名を指定してください。\n  修正方法: --clip walk_down\n");
        return { ok: false, code: 1 };
      }
    } else if (a === "--all-clips") {
      allClips = true;
    } else if (a === "--direction") {
      const raw = args[++i];
      if (!raw || !isDirection4(raw)) {
        process.stderr.write(`ERROR [E_CLI] --direction: 未対応の向き "${raw ?? ""}" です。\n  修正方法: 指定可能: ${VALID_DIRECTIONS.join(", ")}\n`);
        return { ok: false, code: 1 };
      }
      direction = raw;
    } else if (a === "--all-directions") {
      allDirections = true;
    } else if (a === "--variant") {
      variantName = args[++i];
      if (!variantName) {
        process.stderr.write("ERROR [E_CLI] --variant: バリアント名を指定してください。\n  修正方法: --variant gold\n");
        return { ok: false, code: 1 };
      }
    } else if (a === "--all-variants") {
      allVariants = true;
    } else if (a === "--sweep") {
      sweepRaw = args[++i];
      if (!sweepRaw || !sweepRaw.includes("=")) {
        process.stderr.write("ERROR [E_CLI] --sweep: 名前=値1,値2,... の形式で指定してください。\n  修正方法: --sweep bladeWidth=2,3,4\n");
        return { ok: false, code: 1 };
      }
    } else if (a === "--image") {
      imageOverride = args[++i];
      if (!imageOverride) {
        process.stderr.write("ERROR [E_CLI] --image: PNG ファイルパスを指定してください。\n  修正方法: --image assets/hero.png\n");
        return { ok: false, code: 1 };
      }
    } else if (a === "--grid-frame") {
      const raw = args[++i];
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0) {
        process.stderr.write("ERROR [E_CLI] --grid-frame: 0 以上の整数を指定してください。\n  修正方法: --grid-frame 2\n");
        return { ok: false, code: 1 };
      }
      gridFrame = n;
    } else if (a === "--show-anchor") {
      showAnchor = true;
    } else if (a === "--show-value") {
      showValue = true;
    } else if (a === "--style") {
      styleOverride = args[++i];
      if (!styleOverride) {
        process.stderr.write("ERROR [E_CLI] --style: スタイル JSON ファイルパスを指定してください。\n  修正方法: --style pxgraph.style.json\n");
        return { ok: false, code: 1 };
      }
    } else if (a === "--look") {
      const raw = args[++i];
      if (!raw || !isLookPreset(raw)) {
        process.stderr.write(`ERROR [E_CLI] --look: 未対応のルック "${raw ?? ""}" です。\n  修正方法: 指定可能: ${LOOK_PRESETS.join(", ")}\n`);
        return { ok: false, code: 1 };
      }
      lookOverride = raw;
    } else if (a === "--all-looks") {
      allLooks = true;
    } else if (a === "--split-slots") {
      splitSlots = true;
    } else if (a === "--show-sockets") {
      showSockets = true;
    } else if (a === "--show-provenance") {
      showProvenance = true;
    } else if (a === "--show-proxy") {
      showProxy = true;
    } else if (a === "--show-fracture") {
      showFracture = true;
    } else if (a === "--show-dialogue") {
      showDialogue = true;
    } else if (a === "--check-a11y") {
      checkA11y = true;
    } else if (a === "--locale") {
      locale = args[++i];
      if (!locale) {
        process.stderr.write("ERROR [E_CLI] --locale: ロケール名を指定してください。\n  修正方法: --locale en\n");
        return { ok: false, code: 1 };
      }
    } else if (a === "--locale-file") {
      localeFile = args[++i];
      if (!localeFile) {
        process.stderr.write("ERROR [E_CLI] --locale-file: ロケール JSON ファイルパスを指定してください。\n  修正方法: --locale-file locales.json\n");
        return { ok: false, code: 1 };
      }
    } else if (a === "--all-locales") {
      allLocales = true;
    } else if (a === "--strict") {
      strict = true;
    } else if (a.startsWith("-")) {
      process.stderr.write(`ERROR [E_CLI] render: 不明なオプション "${a}" です。\n  修正方法: pxgraph --help でオプションを確認する。\n`);
      return { ok: false, code: 1 };
    } else if (!file) {
      file = a;
    } else {
      process.stderr.write(`ERROR [E_CLI] render: 余分な引数 "${a}" があります。\n  修正方法: グラフファイルは 1 つ指定する。\n`);
      return { ok: false, code: 1 };
    }
  }

  if (!file) {
    process.stderr.write("ERROR [E_CLI] render: グラフファイルのパスを指定してください。\n  修正方法: pxgraph render <file.px.json>\n");
    return { ok: false, code: 1 };
  }
  if (rpgWindow && !formats.includes("rpgmaker")) {
    process.stderr.write(
      "ERROR [E_CLI] --rpg-window: --format rpgmaker と併用してください。\n  修正方法: --format rpgmaker --rpg-window を指定する。\n",
    );
    return { ok: false, code: 1 };
  }
  if (rpgWindow && rpgScale !== undefined && rpgScale > 8) {
    process.stderr.write(
      `ERROR [E_CLI] --rpg-scale: --rpg-window 指定時は 1〜8 の整数を指定してください（指定値: ${rpgScale}）。\n  修正方法: --rpg-scale 4 等の 1〜8 の整数を指定する。\n`,
    );
    return { ok: false, code: 1 };
  }

  return {
    ok: true,
    watchMode,
    opts: {
      file,
      outDir,
      targetNodes,
      overrides,
      imageOverride,
      clipName,
      allClips,
      direction,
      allDirections,
      variantName,
      allVariants,
      sweepRaw,
      gridFrame,
      showAnchor,
      showValue,
      styleOverride,
      lookOverride,
      allLooks,
      splitSlots,
      showSockets,
      showProvenance,
      showProxy,
      showFracture,
      showDialogue,
      checkA11y,
      locale,
      localeFile,
      allLocales,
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
    },
  };
}
