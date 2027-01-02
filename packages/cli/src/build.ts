// `pxgraph build [pxgraph.config.json]` — プロジェクト設定による一括アセットビルド（Phase 4）。
// 複数の export / pack / image / rpgmaker-* ターゲットを SHA-256 増分キャッシュ付きで一括実行し、
// --watch でファイル変更を検知して自動再ビルドする。

import {
  GENERIC_IMAGE_MAX_DIM,
  LOOK_PRESETS,
  RPGMAKER_TILE_SIZES,
  VALID_GENERIC_IMAGE_FITS,
  VALID_LIGHTING_PRESETS,
  isLookPreset,
  isRpgMakerTileSize,
  isSceneLightingPreset,
  parseJson,
  parseRpgMakerHexColor,
  type GenericImageFit,
  type JsonObject,
  type JsonValue,
  type LookPreset,
  type RpgMakerCellAlign,
  type RpgMakerObjectAnimation,
  type RpgMakerTileSize,
  type SceneLightingPreset,
} from "@pxgraph/core";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import {
  BUILD_CACHE_FILENAME,
  clearBuildCache,
  collectTransitiveFileDeps,
  computeTargetInputHash,
  isTargetCacheValid,
  loadBuildCache,
  nearestExistingDir,
  normalizePathKey,
  saveBuildCache,
  sha256File,
  type BuildCacheHd2dAsset,
} from "./build-cache";
import { buildAndWriteHd2dManifest, runExportTarget } from "./build-export";
import {
  RPGMAKER_BUILD_KINDS,
  isRpgMakerBuildKind,
  type BuildConfig,
  type BuildTarget,
  type BuildTargetKind,
  type ExecuteBuildOptions,
  type Hd2dManifestConfig,
} from "./build-types";
import {
  CODEGEN_TARGETS,
  defaultCodegenFileName,
  generateCatalogCode,
  type CodegenTarget,
} from "./codegen";
import {
  EXPORT_FORMATS,
  buildManifestJson,
  findGodotProject,
  type ExportFormat,
  type ExportManifestEntry,
} from "./export";
import { collectRpgMakerTargetInputs, parseRpgMakerTargetFields } from "./features/rpgmaker/build-parse";
import { reserveRpgMakerTargetOutputs } from "./features/rpgmaker/build-predict";
import { runRpgMakerBuildTarget } from "./features/rpgmaker/build-run";
import {
  collectImageInputPaths,
  parseImageEntries,
  predictImageOutputPaths,
  runImageJob,
  type ImageEntryConfig,
} from "./image-target";
import { expandGraphPaths } from "./loaders";
import { runPack } from "./pack";

const HD2D_CHANNEL_KINDS = new Set<string>([
  "image",
  "rpgmaker-tileset",
  "rpgmaker-characters",
  "rpgmaker-sv-actor",
  "rpgmaker-weapons",
  "rpgmaker-enemies",
  "rpgmaker-battleback",
]);

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function collectTargetInputs(t: BuildTarget): string[] {
  if (t.kind === "image" && t.imageEntries) return collectImageInputPaths(t.imageEntries);
  const rpgInputs = collectRpgMakerTargetInputs(t);
  if (rpgInputs) return rpgInputs;
  return t.inputs;
}

function formatManifestDataRel(targetOut: string, jsonPath: string): string {
  return relative(resolve(targetOut), resolve(jsonPath)).replace(/\\/g, "/");
}

function parseBuildConfig(configPath: string): BuildConfig {
  const abs = resolve(configPath);
  if (!existsSync(abs)) {
    throw new Error(`設定ファイル "${configPath}" が見つかりません。pxgraph.config.json を作成してください。`);
  }
  const parsed = parseJson(readFileSync(abs, "utf8"));
  if (!parsed.value || !isObj(parsed.value)) {
    throw new Error(`${configPath}: JSON オブジェクトで書いてください。`);
  }
  const root = parsed.value;
  if (root.version !== 1) {
    throw new Error(`${configPath}: "version": 1 が必要です。`);
  }
  if (!Array.isArray(root.targets) || root.targets.length === 0) {
    throw new Error(`${configPath}: targets に 1 つ以上のビルドターゲットを書いてください。`);
  }
  const baseDir = dirname(abs);

  let topReportDir: string | undefined;
  if (root.reportDir !== undefined) {
    if (typeof root.reportDir !== "string" || !root.reportDir.trim()) {
      throw new Error(`${configPath}: reportDir は空でないディレクトリパスで指定してください。`);
    }
    topReportDir = resolve(baseDir, root.reportDir.trim());
  }
  let topNoContact: boolean | undefined;
  if (root.noContact !== undefined) {
    if (typeof root.noContact !== "boolean") throw new Error(`${configPath}: noContact は true / false で指定してください。`);
    topNoContact = root.noContact;
  } else if (root.contact !== undefined) {
    if (typeof root.contact !== "boolean") throw new Error(`${configPath}: contact は true / false で指定してください。`);
    topNoContact = !root.contact;
  }

  const parseScreenDim = (val: JsonValue | undefined, label: string): number | undefined => {
    if (val === undefined) return undefined;
    if (typeof val !== "number" || !Number.isInteger(val) || val < 64 || val > 4096) {
      throw new Error(`${label} は 64〜4096 の整数で指定してください。`);
    }
    return val;
  };
  let topScreenWidth: number | undefined;
  let topScreenHeight: number | undefined;
  if (isObj(root.rpgmaker)) {
    topScreenWidth = parseScreenDim(root.rpgmaker.screenWidth, `${configPath}.rpgmaker.screenWidth`);
    topScreenHeight = parseScreenDim(root.rpgmaker.screenHeight, `${configPath}.rpgmaker.screenHeight`);
  }
  if (root.screenWidth !== undefined) topScreenWidth = parseScreenDim(root.screenWidth, `${configPath}.screenWidth`);
  if (root.screenHeight !== undefined) topScreenHeight = parseScreenDim(root.screenHeight, `${configPath}.screenHeight`);

  let hd2dManifest: Hd2dManifestConfig | undefined;
  if (root.hd2dManifest !== undefined && root.hd2dManifest !== false) {
    if (typeof root.hd2dManifest === "string") {
      if (!root.hd2dManifest.trim()) throw new Error(`${configPath}.hd2dManifest には空でない出力パスを指定してください。`);
      hd2dManifest = { out: resolve(baseDir, root.hd2dManifest.trim()), baseDir, keyFormat: "path" };
    } else if (isObj(root.hd2dManifest)) {
      if (typeof root.hd2dManifest.out !== "string" || !root.hd2dManifest.out.trim()) {
        throw new Error(`${configPath}.hd2dManifest.out には出力ファイルパスを指定してください。`);
      }
      const mBase =
        root.hd2dManifest.baseDir !== undefined
          ? (() => {
              if (typeof root.hd2dManifest.baseDir !== "string" || !root.hd2dManifest.baseDir.trim()) {
                throw new Error(`${configPath}.hd2dManifest.baseDir は空でないディレクトリパスで指定してください。`);
              }
              return resolve(baseDir, root.hd2dManifest.baseDir.trim());
            })()
          : baseDir;
      let keyFormat: "path" | "stem" = "path";
      if (root.hd2dManifest.keyFormat !== undefined) {
        if (root.hd2dManifest.keyFormat !== "path" && root.hd2dManifest.keyFormat !== "stem") {
          throw new Error(`${configPath}.hd2dManifest.keyFormat は "path" または "stem" で指定してください。`);
        }
        keyFormat = root.hd2dManifest.keyFormat;
      }
      hd2dManifest = { out: resolve(baseDir, root.hd2dManifest.out.trim()), baseDir: mBase, keyFormat };
    } else {
      throw new Error(`${configPath}.hd2dManifest はパス文字列または { out, baseDir?, keyFormat? } で指定してください。`);
    }
  }

  const targets: BuildTarget[] = root.targets.map((raw, idx) => {
    if (!isObj(raw)) throw new Error(`targets[${idx}] はオブジェクトで書きます。`);
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : `target-${idx + 1}`;
    let kind: BuildTargetKind = "export";
    if (raw.kind !== undefined) {
      if (raw.kind !== "pack" && raw.kind !== "export" && raw.kind !== "image" && (typeof raw.kind !== "string" || !isRpgMakerBuildKind(raw.kind))) {
        throw new Error(
          `targets[${idx}].kind "${String(raw.kind)}" は無効です（export / pack / image / ${RPGMAKER_BUILD_KINDS.join(" / ")} のいずれかを指定してください）。`,
        );
      }
      kind = raw.kind as BuildTargetKind;
    }
    if (typeof raw.out !== "string" || !raw.out.trim()) {
      throw new Error(`targets[${idx}].out に出力フォルダを書いてください。`);
    }

    let targetReportDir: string | undefined;
    if (raw.reportDir !== undefined) {
      if (typeof raw.reportDir !== "string" || !raw.reportDir.trim()) {
        throw new Error(`targets[${idx}].reportDir は空でないディレクトリパスで指定してください。`);
      }
      targetReportDir = resolve(baseDir, raw.reportDir.trim());
    }
    let targetNoContact: boolean | undefined;
    if (raw.noContact !== undefined) {
      if (typeof raw.noContact !== "boolean") throw new Error(`targets[${idx}].noContact は true / false で指定してください。`);
      targetNoContact = raw.noContact;
    } else if (raw.contact !== undefined) {
      if (typeof raw.contact !== "boolean") throw new Error(`targets[${idx}].contact は true / false で指定してください。`);
      targetNoContact = !raw.contact;
    }
    const targetScreenWidth = parseScreenDim(raw.screenWidth, `targets[${idx}].screenWidth`);
    const targetScreenHeight = parseScreenDim(raw.screenHeight, `targets[${idx}].screenHeight`);

    let tileSize: RpgMakerTileSize | undefined;
    if (raw.tileSize !== undefined) {
      if (typeof raw.tileSize !== "number" || !isRpgMakerTileSize(raw.tileSize)) {
        throw new Error(
          `targets[${idx}].tileSize (${String(raw.tileSize)}) は ${RPGMAKER_TILE_SIZES.join(" / ")} のいずれかを指定してください。`,
        );
      }
      tileSize = raw.tileSize;
    }
    let scale: number | undefined;
    if (raw.scale !== undefined) {
      if (typeof raw.scale !== "number" || !Number.isInteger(raw.scale) || raw.scale < 1 || raw.scale > 16) {
        throw new Error(`targets[${idx}].scale (${String(raw.scale)}) は 1〜16 の整数で指定してください。`);
      }
      scale = raw.scale;
    }
    const rpgClip =
      typeof raw.rpgClip === "string" && raw.rpgClip.trim()
        ? raw.rpgClip.trim()
        : typeof raw.clip === "string" && raw.clip.trim()
          ? raw.clip.trim()
          : undefined;
    const rawRpgObj = raw.rpgObject !== undefined ? raw.rpgObject : raw.object;
    if (rawRpgObj !== undefined && typeof rawRpgObj !== "boolean") {
      throw new Error(`targets[${idx}].object / rpgObject は true / false で指定してください。`);
    }
    let rpgObjectAnimation: RpgMakerObjectAnimation | undefined;
    const rawObjAnim = raw.rpgObjectAnimation ?? raw.objectAnimation;
    if (rawObjAnim !== undefined) {
      if (rawObjAnim !== "loop" && rawObjAnim !== "step4") {
        throw new Error(`targets[${idx}].objectAnimation "${String(rawObjAnim)}" は無効です（loop / step4 を指定してください）。`);
      }
      rpgObjectAnimation = rawObjAnim;
    }
    if (rpgObjectAnimation !== undefined && rawRpgObj === false) {
      throw new Error(`targets[${idx}]: object/rpgObject: false と objectAnimation: "${rpgObjectAnimation}" は同時に指定できません。`);
    }
    if (raw.allVariants !== undefined && typeof raw.allVariants !== "boolean") {
      throw new Error(`targets[${idx}].allVariants は true / false で指定してください。`);
    }
    const allVariantsFlag = raw.allVariants === true;
    const rpgObject = rawRpgObj === true || rpgObjectAnimation !== undefined;
    if (raw.rpgWindow !== undefined && typeof raw.rpgWindow !== "boolean") {
      throw new Error(`targets[${idx}].rpgWindow は true / false で指定してください。`);
    }
    const rpgWindow = raw.rpgWindow === true;
    let align: RpgMakerCellAlign | undefined;
    if (raw.align !== undefined) {
      if (raw.align !== "center" && raw.align !== "bottom-center" && raw.align !== "top-left") {
        throw new Error(`targets[${idx}].align "${String(raw.align)}" は無効です（center / bottom-center / top-left）。`);
      }
      align = raw.align;
    }

    let rpgFields: Partial<BuildTarget> = {};
    let imageFields: Partial<BuildTarget> = {};
    let inputs: string[] = [];

    if (isRpgMakerBuildKind(kind)) {
      const parsedRpg = parseRpgMakerTargetFields(kind, raw, idx, baseDir, { tileSize, scale, align, allVariantsFlag });
      if (parsedRpg.tileSize !== undefined) tileSize = parsedRpg.tileSize;
      rpgFields = parsedRpg;
    } else if (kind === "image") {
      let imageEntries: ImageEntryConfig[] | undefined;
      let imageWidth: number | undefined;
      let imageHeight: number | undefined;
      let imageFit: GenericImageFit | undefined;
      let bgColor: string | undefined;
      let trim: boolean | undefined;
      let padPx: number | undefined;
      let flipX: boolean | undefined;
      let imageScenePreset: SceneLightingPreset | undefined;
      let imageLook: LookPreset | undefined;
      let imageVariants: string[] | undefined;
      let imageNameTemplate: string | undefined;
      if (raw.width !== undefined) {
        if (typeof raw.width !== "number" || !Number.isInteger(raw.width) || raw.width < 1 || raw.width > GENERIC_IMAGE_MAX_DIM) {
          throw new Error(`targets[${idx}].width は 1〜${GENERIC_IMAGE_MAX_DIM} の整数で指定してください。`);
        }
        imageWidth = raw.width;
      }
      if (raw.height !== undefined) {
        if (typeof raw.height !== "number" || !Number.isInteger(raw.height) || raw.height < 1 || raw.height > GENERIC_IMAGE_MAX_DIM) {
          throw new Error(`targets[${idx}].height は 1〜${GENERIC_IMAGE_MAX_DIM} の整数で指定してください。`);
        }
        imageHeight = raw.height;
      }
      if (raw.fit !== undefined) {
        if (typeof raw.fit !== "string" || !(VALID_GENERIC_IMAGE_FITS as readonly string[]).includes(raw.fit)) {
          throw new Error(`targets[${idx}].fit は ${VALID_GENERIC_IMAGE_FITS.join(" / ")} のいずれかを指定してください。`);
        }
        imageFit = raw.fit as GenericImageFit;
      }
      if (raw.bgColor !== undefined) {
        if (typeof raw.bgColor !== "string" || !parseRpgMakerHexColor(raw.bgColor)) {
          throw new Error(`targets[${idx}].bgColor "${String(raw.bgColor)}" は #RRGGBB または #RRGGBBAA 形式で指定してください。`);
        }
        bgColor = raw.bgColor;
      }
      if (raw.trim !== undefined) {
        if (typeof raw.trim !== "boolean") throw new Error(`targets[${idx}].trim は true / false で指定してください。`);
        trim = raw.trim;
      }
      if (raw.padPx !== undefined) {
        if (typeof raw.padPx !== "number" || !Number.isInteger(raw.padPx) || raw.padPx < 0 || raw.padPx > 256) {
          throw new Error(`targets[${idx}].padPx は 0〜256 の整数で指定してください。`);
        }
        padPx = raw.padPx;
      }
      if (raw.flipX !== undefined) {
        if (typeof raw.flipX !== "boolean") throw new Error(`targets[${idx}].flipX は true / false で指定してください。`);
        flipX = raw.flipX;
      }
      if (raw.scenePreset !== undefined) {
        if (typeof raw.scenePreset !== "string" || !isSceneLightingPreset(raw.scenePreset)) {
          throw new Error(`targets[${idx}].scenePreset "${String(raw.scenePreset)}" は無効です（${VALID_LIGHTING_PRESETS.join(" / ")}）。`);
        }
        imageScenePreset = raw.scenePreset;
      }
      if (raw.look !== undefined) {
        if (typeof raw.look !== "string" || !isLookPreset(raw.look)) {
          throw new Error(`targets[${idx}].look "${String(raw.look)}" は無効です（${LOOK_PRESETS.join(" / ")}）。`);
        }
        imageLook = raw.look;
      }
      if (raw.variants !== undefined) {
        if (!Array.isArray(raw.variants) || raw.variants.length === 0 || !raw.variants.every((x) => typeof x === "string" && x.trim().length > 0)) {
          throw new Error(`targets[${idx}].variants は 1 件以上の非空文字列配列で指定してください。`);
        }
        imageVariants = (raw.variants as string[]).map((s) => s.trim());
        const seenImgV = new Set<string>();
        for (const v of imageVariants) {
          if (seenImgV.has(v)) throw new Error(`targets[${idx}].variants: バリアント "${v}" が重複指定されています。`);
          seenImgV.add(v);
        }
      }
      if (typeof raw.variant === "string" && raw.variant.trim() && imageVariants) {
        throw new Error(`targets[${idx}]: variant と variants は同時に指定できません。`);
      }
      if (raw.nameTemplate !== undefined) {
        if (typeof raw.nameTemplate !== "string" || !raw.nameTemplate.trim()) {
          throw new Error(`targets[${idx}].nameTemplate は空でない文字列で指定してください。`);
        }
        imageNameTemplate = raw.nameTemplate.trim();
      }
      if (raw.entries !== undefined || raw.inputs !== undefined) {
        imageEntries = parseImageEntries((raw.entries ?? raw.inputs)!, baseDir, `targets[${idx}].entries`);
      } else if (typeof raw.file === "string" && raw.file.trim()) {
        const entryName =
          typeof raw.atlas === "string" && raw.atlas.trim()
            ? raw.atlas.trim()
            : typeof raw.outputName === "string" && raw.outputName.trim()
              ? raw.outputName.trim()
              : undefined;
        let singleFrame: number | undefined;
        if (raw.frame !== undefined) {
          if (typeof raw.frame !== "number" || !Number.isInteger(raw.frame) || raw.frame < 0) {
            throw new Error(`targets[${idx}].frame は 0 以上の整数で指定してください。`);
          }
          singleFrame = raw.frame;
        }
        imageEntries = [
          {
            file: resolve(baseDir, raw.file.trim()),
            ...(entryName ? { name: entryName } : {}),
            ...(typeof raw.clip === "string" && raw.clip.trim() ? { clip: raw.clip.trim() } : {}),
            ...(typeof raw.variant === "string" && raw.variant.trim() ? { variant: raw.variant.trim() } : {}),
            ...(singleFrame !== undefined ? { frame: singleFrame } : {}),
          },
        ];
      } else {
        throw new Error(`targets[${idx}] (kind="image") には "entries" / "inputs" または "file" を指定してください。`);
      }
      imageFields = {
        ...(imageEntries ? { imageEntries } : {}),
        ...(imageWidth !== undefined ? { imageWidth } : {}),
        ...(imageHeight !== undefined ? { imageHeight } : {}),
        ...(imageFit ? { imageFit } : {}),
        ...(bgColor ? { bgColor } : {}),
        ...(trim !== undefined ? { trim } : {}),
        ...(padPx !== undefined ? { padPx } : {}),
        ...(flipX !== undefined ? { flipX } : {}),
        ...(imageScenePreset ? { imageScenePreset } : {}),
        ...(imageLook ? { imageLook } : {}),
        ...(imageVariants ? { imageVariants } : {}),
        ...(imageNameTemplate ? { imageNameTemplate } : {}),
      };
    } else {
      if (!Array.isArray(raw.inputs) || raw.inputs.length === 0 || !raw.inputs.every((x): x is string => typeof x === "string")) {
        throw new Error(`targets[${idx}].inputs にはパスの配列を書いてください。`);
      }
      inputs = raw.inputs.map((p) => resolve(baseDir, p));
    }

    if (raw.hd2dChannels !== undefined && typeof raw.hd2dChannels !== "boolean") {
      throw new Error(`targets[${idx}].hd2dChannels は true / false で指定してください。`);
    }
    const hd2dChannels = raw.hd2dChannels === true;
    const isRpgKind = isRpgMakerBuildKind(kind);
    const fmt =
      typeof raw.format === "string" && (EXPORT_FORMATS as readonly string[]).includes(raw.format)
        ? (raw.format as ExportFormat)
        : kind === "pack"
          ? "texturepacker"
          : isRpgKind
            ? "rpgmaker"
            : "sheet";
    if (hd2dChannels && !HD2D_CHANNEL_KINDS.has(kind) && !(kind === "export" && fmt === "rpgmaker")) {
      throw new Error(
        `targets[${idx}]: hd2dChannels: true は kind="${kind}" (format="${fmt}") では使用できません（対応: ${[...HD2D_CHANNEL_KINDS].join(", ")}, export+rpgmaker）。`,
      );
    }
    if (hd2dChannels && kind === "export" && raw.rpgWindow === true) {
      throw new Error(`targets[${idx}]: hd2dChannels: true は rpgWindow: true と併用できません。`);
    }
    if (rpgWindow && fmt !== "rpgmaker") {
      throw new Error(`targets[${idx}]: rpgWindow: true は format: "rpgmaker" と併用してください。`);
    }
    if (rpgWindow && scale !== undefined && scale > 8) {
      throw new Error(`targets[${idx}]: rpgWindow: true 時の scale (${scale}) は 1〜8 の整数を指定してください。`);
    }
    const cg =
      typeof raw.codegen === "string" && (CODEGEN_TARGETS as readonly string[]).includes(raw.codegen)
        ? (raw.codegen as CodegenTarget)
        : null;
    const defaultAtlas =
      kind === "rpgmaker-icons"
        ? "IconSet"
        : kind === "rpgmaker-window"
          ? "Window"
          : kind === "rpgmaker-weapons"
            ? "Weapons"
            : kind === "rpgmaker-states"
              ? "States"
              : kind === "rpgmaker-balloon"
                ? "Balloon"
                : name;
    return {
      ...rpgFields,
      ...imageFields,
      name,
      kind,
      inputs,
      out: resolve(baseDir, raw.out),
      ...(targetReportDir ? { reportDir: targetReportDir } : {}),
      ...(targetNoContact !== undefined ? { noContact: targetNoContact } : {}),
      ...(targetScreenWidth !== undefined ? { screenWidth: targetScreenWidth } : {}),
      ...(targetScreenHeight !== undefined ? { screenHeight: targetScreenHeight } : {}),
      format: fmt,
      atlas: typeof raw.atlas === "string" && raw.atlas.trim() ? raw.atlas.trim() : defaultAtlas,
      dedupe: raw.dedupe === true,
      padding: typeof raw.padding === "number" ? Math.max(0, Math.round(raw.padding)) : 1,
      powerOfTwo: raw.powerOfTwo === true,
      maxSize: typeof raw.maxSize === "number" ? Math.max(64, Math.min(4096, Math.round(raw.maxSize))) : 2048,
      allClips: raw.allClips === true,
      allVariants: allVariantsFlag,
      splitSlots: raw.splitSlots === true,
      exportParallax: raw.exportParallax === true,
      manifest: typeof raw.manifest === "string" ? raw.manifest : undefined,
      codegen: cg,
      codegenOut: typeof raw.codegenOut === "string" ? raw.codegenOut : undefined,
      ...(tileSize !== undefined ? { tileSize } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(rpgClip ? { rpgClip } : {}),
      ...(rpgObject ? { rpgObject: true } : {}),
      ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
      ...(rpgWindow ? { rpgWindow: true } : {}),
      ...(hd2dChannels ? { hd2dChannels: true } : {}),
      ...(align ? { align } : {}),
    };
  });

  const seenTargetNames = new Set<string>();
  for (const t of targets) {
    if (seenTargetNames.has(t.name)) {
      throw new Error(`${configPath}: ターゲット名 "${t.name}" が重複しています。各ターゲットに一意な name を付けてください。`);
    }
    seenTargetNames.add(t.name);
  }
  return {
    configPath: abs,
    baseDir,
    ...(topReportDir ? { reportDir: topReportDir } : {}),
    ...(topNoContact !== undefined ? { noContact: topNoContact } : {}),
    ...(topScreenWidth !== undefined ? { screenWidth: topScreenWidth } : {}),
    ...(topScreenHeight !== undefined ? { screenHeight: topScreenHeight } : {}),
    ...(hd2dManifest ? { hd2dManifest } : {}),
    targets,
  };
}

function buildReportSubdirMap(targets: readonly BuildTarget[]): Map<string, string> {
  const baseByTarget = new Map<string, { cleaned: string; needsHash: boolean }>();
  const foldedCounts = new Map<string, number>();
  for (const t of targets) {
    const cleaned = t.name.replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "");
    const base = cleaned || "target";
    const needsHash = base !== t.name;
    baseByTarget.set(t.name, { cleaned: base, needsHash });
    const fk = base.toLowerCase();
    foldedCounts.set(fk, (foldedCounts.get(fk) ?? 0) + 1);
  }
  const out = new Map<string, string>();
  for (const t of targets) {
    const info = baseByTarget.get(t.name)!;
    const collides = (foldedCounts.get(info.cleaned.toLowerCase()) ?? 0) > 1;
    if (info.needsHash || collides) {
      const hash = createHash("sha256").update(t.name).digest("hex").slice(0, 8);
      out.set(t.name, `${info.cleaned}_${hash}`);
    } else {
      out.set(t.name, info.cleaned);
    }
  }
  return out;
}

function resolveTargetReportSettings(
  target: BuildTarget,
  config: BuildConfig,
  opts: ExecuteBuildOptions,
  subdirMap: ReadonlyMap<string, string>,
): { readonly reportDir?: string; readonly noContact: boolean } {
  const subdir = subdirMap.get(target.name) ?? "target";
  const reportDir = opts.reportDir
    ? join(resolve(opts.reportDir), subdir)
    : target.reportDir ?? (config.reportDir ? join(config.reportDir, subdir) : undefined);
  const noContact = opts.noContact === true ? true : (target.noContact ?? config.noContact ?? false);
  return { ...(reportDir ? { reportDir } : {}), noContact };
}

function expandTargetInputFilesForCache(target: BuildTarget): string[] {
  const raw = collectTargetInputs(target);
  const files: string[] = [];
  for (const p of raw) {
    if (existsSync(p) && statSync(p).isDirectory()) {
      files.push(...expandGraphPaths([p]));
    } else {
      files.push(p);
    }
  }
  return files;
}

function executeBuild(
  config: BuildConfig,
  targetFilters: ReadonlySet<string>,
  strict: boolean,
  opts: ExecuteBuildOptions = {},
): void {
  const t0 = Date.now();
  const useCache = opts.noCache !== true;
  const cachePath = resolve(join(config.baseDir, BUILD_CACHE_FILENAME));
  const cacheKey = normalizePathKey(cachePath);
  const reportSubdirMap = buildReportSubdirMap(config.targets);

  const active =
    targetFilters.size > 0 ? config.targets.filter((t) => targetFilters.has(t.name)) : config.targets;
  if (active.length === 0) {
    throw new Error(`指定されたターゲット（${[...targetFilters].join(", ")}）が見つかりません。`);
  }

  const protectedInputKeys = new Set<string>([normalizePathKey(config.configPath)]);
  for (const t of config.targets) {
    for (const inp of collectTargetInputs(t)) protectedInputKeys.add(normalizePathKey(inp));
    const expanded = expandTargetInputFilesForCache(t);
    for (const f of expanded) protectedInputKeys.add(normalizePathKey(f));
    for (const dep of collectTransitiveFileDeps(expanded)) protectedInputKeys.add(normalizePathKey(dep));
  }
  if ((useCache || opts.cleanCache) && protectedInputKeys.has(cacheKey)) {
    throw new Error(
      `キャッシュファイル "${cachePath}" が設定ファイルまたは入力ファイルと衝突しています。設定ファイル名を変えるか --no-cache を指定してください。`,
    );
  }

  const reservedOutputs = new Map<string, string>();
  const reservedByTarget = new Map<string, string[]>();
  const reservedParentKeys = new Map<string, string>();
  const reserveOutput = (absPath: string, owner: string, baseOwner = owner): void => {
    const abs = resolve(absPath);
    const key = normalizePathKey(abs);
    if (protectedInputKeys.has(key)) {
      throw new Error(
        `ターゲット "${owner}": 出力ファイル "${abs}" が設定ファイルまたは入力ファイル（依存画像・スタイル等を含む）と同一パスになるため上書きを拒否しました。`,
      );
    }
    if (key === cacheKey) {
      throw new Error(
        `ターゲット "${owner}": 出力ファイル "${abs}" がビルドキャッシュ（${BUILD_CACHE_FILENAME}）と衝突しています。出力先またはファイル名を変更してください。`,
      );
    }
    if (existsSync(abs) && statSync(abs).isDirectory()) {
      throw new Error(
        `ターゲット "${owner}": 出力先 "${abs}" に同名のディレクトリが存在するため書き込めません。ファイルパスまたは出力先を見直してください。`,
      );
    }
    const prev = reservedOutputs.get(key);
    if (prev) {
      throw new Error(
        `出力ファイル "${abs}" が複数ターゲット（"${prev}" と "${owner}"）または manifest/codegen/reportDir 間で衝突しています。atlas 名・out・reportDir を分けてください。`,
      );
    }
    const parentConflictOwner = reservedParentKeys.get(key);
    if (parentConflictOwner) {
      throw new Error(
        `出力ファイル "${abs}"（"${owner}"）が別出力（"${parentConflictOwner}"）の親ディレクトリと衝突しています。out / reportDir を見直してください。`,
      );
    }
    let anc = dirname(abs);
    for (;;) {
      const aKey = normalizePathKey(anc);
      const ancFileOwner = reservedOutputs.get(aKey);
      if (ancFileOwner) {
        throw new Error(
          `出力先 "${abs}"（"${owner}"）の親ディレクトリが別出力ファイル（"${ancFileOwner}"）と衝突しています。out / reportDir を見直してください。`,
        );
      }
      if (existsSync(anc)) {
        try {
          if (!statSync(anc).isDirectory()) {
            throw new Error(
              `ターゲット "${owner}": 出力先 "${abs}" の親パス "${anc}" が通常ファイルのためディレクトリを作成できません。`,
            );
          }
        } catch (err) {
          if (err instanceof Error && err.message.includes("親パス")) throw err;
        }
        break;
      }
      if (!reservedParentKeys.has(aKey)) reservedParentKeys.set(aKey, owner);
      const next = dirname(anc);
      if (next === anc) break;
      anc = next;
    }
    reservedOutputs.set(key, owner);
    const list = reservedByTarget.get(baseOwner) ?? [];
    list.push(abs);
    reservedByTarget.set(baseOwner, list);
  };

  const mzDbShareCount = new Map<string, number>();
  for (const t of config.targets) {
    if (t.patchMzProject) {
      const dbKey = normalizePathKey(join(resolve(t.patchMzProject), "data", "Tilesets.json"));
      mzDbShareCount.set(dbKey, (mzDbShareCount.get(dbKey) ?? 0) + 1);
    }
  }
  const patchedMzDbPaths = new Set<string>();
  const patchedMzSheetSlots = new Set<string>();
  const simulatedMzDbNames = new Map<string, Array<string | null>>();
  if (config.hd2dManifest) reserveOutput(config.hd2dManifest.out, "hd2dManifest", "__hd2dManifest__");

  for (const t of active) {
    const { reportDir: effReportDir, noContact: effNoContact } = resolveTargetReportSettings(t, config, opts, reportSubdirMap);
    if (t.manifest) reserveOutput(resolve(t.out, t.manifest), `${t.name}:manifest`, t.name);
    if (t.codegen) {
      const cgPath = t.codegenOut
        ? resolve(t.out, t.codegenOut)
        : join(t.out, defaultCodegenFileName(t.codegen, t.kind === "export" ? undefined : t.atlas));
      reserveOutput(cgPath, `${t.name}:codegen`, t.name);
    }
    if (t.kind === "image") {
      for (const p of predictImageOutputPaths(t.atlas || t.name, t.out, t.imageEntries ?? [], {
        ...(effReportDir ? { reportDir: effReportDir } : {}),
        noContact: effNoContact,
        ...(t.imageVariants ? { variants: t.imageVariants } : {}),
        allVariants: t.allVariants,
        ...(t.imageNameTemplate ? { nameTemplate: t.imageNameTemplate } : {}),
        hd2dChannels: Boolean(t.hd2dChannels),
      })) {
        reserveOutput(p, t.name);
      }
    } else {
      reserveRpgMakerTargetOutputs(t, {
        ...(effReportDir ? { effReportDir } : {}),
        effNoContact,
        protectedInputKeys,
        reservedOutputs,
        patchedMzDbPaths,
        patchedMzSheetSlots,
        simulatedMzDbNames,
        reserveOutput,
      });
    }
  }

  for (const dbKey of patchedMzDbPaths) {
    const owner = reservedOutputs.get(dbKey);
    if (owner) {
      throw new Error(
        `MZ データベースパスが別出力（"${owner}"）と衝突しています。manifest / codegen または出力先を分けてください。`,
      );
    }
  }

  if (opts.cleanCache) clearBuildCache(cachePath);
  const cache = useCache ? loadBuildCache(cachePath) : null;
  let cacheDirty = false;
  let cachedCount = 0;
  const hd2dAssetsByTarget = new Map<string, BuildCacheHd2dAsset[]>();

  try {
    for (const target of active) {
      const { reportDir: effReportDir, noContact: effNoContact } = resolveTargetReportSettings(target, config, opts, reportSubdirMap);
      const effScreenWidth = target.screenWidth ?? config.screenWidth;
      const effScreenHeight = target.screenHeight ?? config.screenHeight;
      const mzDbPath = target.patchMzProject ? join(resolve(target.patchMzProject), "data", "Tilesets.json") : undefined;
      const isSharedMzDb = mzDbPath !== undefined && (mzDbShareCount.get(normalizePathKey(mzDbPath)) ?? 0) > 1;
      const targetCacheEnabled = cache !== null && !isSharedMzDb;
      const godotProject = findGodotProject(target.out);
      const targetSig = {
        configFileName: basename(config.configPath),
        target,
        effectiveReportDir: effReportDir ?? null,
        effectiveNoContact: effNoContact,
        effectiveScreenWidth: effScreenWidth ?? null,
        effectiveScreenHeight: effScreenHeight ?? null,
        godotProject: godotProject ? { root: godotProject.root, resDir: godotProject.resDir } : null,
      };
      const inputHash = targetCacheEnabled
        ? computeTargetInputHash(targetSig, expandTargetInputFilesForCache(target), strict)
        : "";
      const cachedEntry = targetCacheEnabled ? cache.targets[target.name] : undefined;
      const cacheMetaOk = !config.hd2dManifest || Array.isArray(cachedEntry?.hd2dAssets);
      if (targetCacheEnabled && cacheMetaOk && isTargetCacheValid(cache, target.name, inputHash)) {
        const cachedOutputs = cachedEntry?.outputs;
        if (cachedOutputs) {
          const ownReserved = new Set((reservedByTarget.get(target.name) ?? []).map(normalizePathKey));
          const mzDbKey = mzDbPath ? normalizePathKey(mzDbPath) : "";
          for (const absOut of Object.keys(cachedOutputs)) {
            const k = normalizePathKey(absOut);
            if (ownReserved.has(k) || (mzDbKey && k === mzDbKey)) continue;
            reserveOutput(absOut, target.name);
          }
        }
        if (cachedEntry?.hd2dAssets && cachedEntry.hd2dAssets.length > 0) {
          hd2dAssetsByTarget.set(target.name, [...cachedEntry.hd2dAssets]);
        }
        cachedCount++;
        process.stdout.write(`[cached:${target.name}] 入力ハッシュ一致のためスキップ (${target.out})\n`);
        continue;
      }

      const targetWrittenFiles: string[] = [];
      const targetHd2dAssets: BuildCacheHd2dAsset[] = [];
      const recordWritten = (p: string | undefined): void => {
        if (p) targetWrittenFiles.push(resolve(p));
      };

      const rpgRes = runRpgMakerBuildTarget(target, {
        config,
        strict,
        ...(effReportDir ? { effReportDir } : {}),
        effNoContact,
        ...(effScreenWidth !== undefined ? { effScreenWidth } : {}),
        ...(effScreenHeight !== undefined ? { effScreenHeight } : {}),
        svAlreadyReserved: Boolean(reservedByTarget.get(target.name)?.some((p) => p.endsWith(".png"))),
        reserveOutput,
      });

      if (rpgRes) {
        targetWrittenFiles.push(...rpgRes.writtenFiles);
        targetHd2dAssets.push(...rpgRes.hd2dAssets);
      } else if (target.kind === "image") {
        const res = runImageJob({
          name: target.atlas || target.name,
          outDir: target.out,
          ...(effReportDir ? { reportDir: effReportDir } : {}),
          noContact: effNoContact,
          baseDir: config.baseDir,
          configFilePath: config.configPath,
          entries: target.imageEntries ?? [],
          ...(target.scale !== undefined ? { scale: target.scale } : {}),
          ...(target.imageWidth !== undefined ? { width: target.imageWidth } : {}),
          ...(target.imageHeight !== undefined ? { height: target.imageHeight } : {}),
          ...(target.imageFit ? { fit: target.imageFit } : {}),
          ...(target.align ? { align: target.align } : {}),
          ...(target.bgColor ? { bgColor: target.bgColor } : {}),
          ...(target.trim !== undefined ? { trim: target.trim } : {}),
          ...(target.padPx !== undefined ? { padPx: target.padPx } : {}),
          ...(target.flipX !== undefined ? { flipX: target.flipX } : {}),
          ...(target.imageScenePreset ? { scenePreset: target.imageScenePreset } : {}),
          ...(target.imageLook ? { lookOverride: target.imageLook } : {}),
          ...(target.imageVariants ? { variants: target.imageVariants } : {}),
          allVariants: target.allVariants,
          ...(target.imageNameTemplate ? { nameTemplate: target.imageNameTemplate } : {}),
          ...(target.hd2dChannels ? { hd2dChannels: true } : {}),
          strict,
        });
        for (const im of res.images) {
          recordWritten(im.pngPath);
          recordWritten(im.normalPngPath);
          recordWritten(im.emissivePngPath);
          recordWritten(im.specularPngPath);
          recordWritten(im.hd2dContactPath);
          if (im.normalPngPath) {
            targetHd2dAssets.push({
              albedo: im.pngPath,
              normal: im.normalPngPath,
              ...(im.emissivePngPath ? { emissive: im.emissivePngPath } : {}),
              ...(im.specularPngPath ? { specular: im.specularPngPath } : {}),
              ...(im.hasEmissivePixels !== undefined ? { hasEmissivePixels: im.hasEmissivePixels } : {}),
              width: im.width,
              height: im.height,
              kind: target.kind,
              target: target.name,
            });
          }
          process.stdout.write(
            `[image:${target.name}] ${basename(im.pngPath)} (${im.width}x${im.height}, ${im.scale}x, fit=${im.fit})\n`,
          );
        }
        recordWritten(res.jsonPath);
        recordWritten(res.contactDarkPath);
        recordWritten(res.contactLightPath);
        for (const w of res.warnings) process.stdout.write(`  WARN: ${w}\n`);
        if (target.manifest || target.codegen) {
          const imgEntries: ExportManifestEntry[] = res.images.map((im) => ({
            name: im.name,
            source: im.source,
            image: basename(im.pngPath),
            ...(im.normalPngPath ? { normalImage: basename(im.normalPngPath) } : {}),
            ...(im.emissivePngPath ? { emissiveImage: basename(im.emissivePngPath) } : {}),
            ...(im.specularPngPath ? { specularImage: basename(im.specularPngPath) } : {}),
            data: formatManifestDataRel(target.out, res.jsonPath),
            size: [im.width, im.height],
            frameSize: [im.width, im.height],
            frames: 1,
            fps: 1,
            loop: false,
            tile: im.fit === "tile",
            anchor: [Math.floor(im.width / 2), Math.floor(im.height / 2)],
          }));
          if (target.manifest) {
            const mPath = resolve(target.out, target.manifest);
            mkdirSync(dirname(mPath), { recursive: true });
            writeFileSync(mPath, buildManifestJson(imgEntries, target.format, target.atlas), "utf8");
            recordWritten(mPath);
          }
          if (target.codegen) {
            const gd = findGodotProject(target.out);
            const code = generateCatalogCode(target.codegen, imgEntries, {
              format: target.format,
              atlas: target.atlas,
              resDir: gd?.resDir ?? null,
            });
            const outCode = target.codegenOut
              ? resolve(target.out, target.codegenOut)
              : join(target.out, defaultCodegenFileName(target.codegen, target.atlas));
            mkdirSync(dirname(outCode), { recursive: true });
            writeFileSync(outCode, code, "utf8");
            recordWritten(outCode);
          }
        }
      } else if (target.kind === "pack") {
        const res = runPack({
          inputs: target.inputs,
          outDir: target.out,
          atlasName: target.atlas,
          format: target.format,
          dedupe: target.dedupe,
          padding: target.padding,
          powerOfTwo: target.powerOfTwo,
          maxSize: target.maxSize,
          allClips: target.allClips,
          allVariants: target.allVariants,
          manifest: target.manifest,
          codegen: target.codegen,
          codegenOut: target.codegenOut,
          baseDir: config.baseDir,
          ...(target.tileSize ? { rpgTileSize: target.tileSize } : {}),
          ...(target.scale !== undefined ? { rpgScale: target.scale } : {}),
          ...(effReportDir ? { reportDir: effReportDir } : {}),
          noContact: effNoContact,
          onPlannedFiles: (planned) => {
            for (const p of planned) reserveOutput(p, target.name);
          },
        });
        for (const wf of res.writtenFiles) recordWritten(wf);
        if (res.normalPng || res.emissivePng || res.specularPng) {
          targetHd2dAssets.push({
            albedo: res.atlasPng,
            ...(res.normalPng ? { normal: res.normalPng } : {}),
            ...(res.emissivePng ? { emissive: res.emissivePng } : {}),
            ...(res.specularPng ? { specular: res.specularPng } : {}),
            ...(res.hasEmissivePixels !== undefined ? { hasEmissivePixels: res.hasEmissivePixels } : {}),
            width: res.width,
            height: res.height,
            kind: target.kind,
            target: target.name,
          });
        }
        process.stdout.write(
          `[pack:${target.name}] ${res.assetCount} 素材 -> ${basename(res.atlasPng)} (${res.width}x${res.height}, ${res.uniqueFrames}/${res.totalFrames}F)\n`,
        );
      } else {
        const res = runExportTarget(
          target,
          config.baseDir,
          strict,
          (planned) => {
            for (const p of planned) reserveOutput(p, target.name);
          },
          { ...(effReportDir ? { reportDir: effReportDir } : {}), noContact: effNoContact },
        );
        for (const wf of res.writtenFiles) recordWritten(wf);
        targetHd2dAssets.push(...res.hd2dAssets);
        process.stdout.write(`[export:${target.name}] ${res.count} 素材 -> ${target.out} (${target.format})\n`);
      }

      if (targetHd2dAssets.length > 0) {
        hd2dAssetsByTarget.set(target.name, targetHd2dAssets);
      }

      if (targetCacheEnabled && cache) {
        const outputSet = new Set<string>([...(reservedByTarget.get(target.name) ?? []), ...targetWrittenFiles]);
        if (mzDbPath && existsSync(mzDbPath)) outputSet.add(resolve(mzDbPath));
        const hashedOutputs: Record<string, string> = {};
        let allHashed = true;
        for (const absOut of [...outputSet].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
          if (normalizePathKey(absOut) === cacheKey) continue;
          const h = sha256File(absOut);
          if (!h) {
            allHashed = false;
            break;
          }
          hashedOutputs[absOut] = h;
        }
        if (allHashed && Object.keys(hashedOutputs).length > 0) {
          cache.targets[target.name] = {
            inputHash,
            outputs: hashedOutputs,
            hd2dAssets: targetHd2dAssets,
          };
          cacheDirty = true;
        }
      }
    }

    if (config.hd2dManifest) {
      const activeNames = new Set(active.map((t) => t.name));
      const allConfigTargetNames = new Set(config.targets.map((t) => t.name));
      const manifestRes = buildAndWriteHd2dManifest(
        config.hd2dManifest,
        hd2dAssetsByTarget,
        activeNames,
        allConfigTargetNames,
        targetFilters.size > 0,
        cache,
      );
      process.stdout.write(
        `[hd2dManifest] ${config.hd2dManifest.out} (${manifestRes.count} 素材${manifestRes.changed ? "" : "・変更なし"})\n`,
      );
    }
  } finally {
    if (cache && (cacheDirty || opts.cleanCache)) {
      saveBuildCache(cachePath, cache);
    }
  }
  process.stdout.write(
    `ビルド完了 (${Date.now() - t0}ms${cachedCount > 0 ? `、キャッシュヒット ${cachedCount}/${active.length}` : ""})\n`,
  );
}

export async function cmdBuild(args: string[]): Promise<number> {
  let configPath = "pxgraph.config.json";
  const targetFilters = new Set<string>();
  let strict = false;
  let watchMode = false;
  let noCache = false;
  let cleanCache = false;
  let cliReportDir: string | undefined;
  let cliNoContact = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--target") {
      const t = args[++i];
      if (!t || t.startsWith("-")) {
        process.stderr.write("ERROR [E_CLI] --target: ターゲット名を指定してください。\n  修正方法: --target sprites\n");
        return 1;
      }
      targetFilters.add(t);
    } else if (a === "--report-dir") {
      const r = args[++i];
      if (!r || r.startsWith("-")) {
        process.stderr.write("ERROR [E_CLI] --report-dir: 確認シート・メタ JSON の分離出力先ディレクトリを指定してください。\n  修正方法: --report-dir assets/pxgraph/reports\n");
        return 1;
      }
      cliReportDir = r;
    } else if (a === "--no-contact") cliNoContact = true;
    else if (a === "--strict") strict = true;
    else if (a === "--watch") watchMode = true;
    else if (a === "--no-cache") noCache = true;
    else if (a === "--clean-cache") cleanCache = true;
    else if (a.startsWith("-")) {
      process.stderr.write(
        `ERROR [E_CLI] build: 未知のオプション "${a}" です。\n  修正方法: pxgraph build [pxgraph.config.json] [--target <name>] [--report-dir <dir>] [--no-contact] [--strict] [--watch] [--no-cache] [--clean-cache]\n`,
      );
      return 1;
    } else {
      configPath = a;
    }
  }

  let config: BuildConfig;
  const buildOpts: ExecuteBuildOptions = {
    noCache,
    cleanCache,
    ...(cliReportDir ? { reportDir: cliReportDir } : {}),
    ...(cliNoContact ? { noContact: true } : {}),
  };
  try {
    config = parseBuildConfig(configPath);
    executeBuild(config, targetFilters, strict, buildOpts);
  } catch (err) {
    process.stderr.write(`ERROR [E_BUILD] build: ${err instanceof Error ? err.message : String(err)}\n  修正方法: pxgraph.config.json の内容と入力パスを確認する。\n`);
    return 1;
  }

  if (!watchMode) return 0;

  process.stdout.write("監視モード開始（Ctrl+C で終了）...\n");
  const collectSubDirs = (rootDir: string, out: Set<string>): void => {
    out.add(rootDir);
    try {
      for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules") {
          collectSubDirs(join(rootDir, entry.name), out);
        }
      }
    } catch {
      // ignore unreadable dirs
    }
  };

  let watchedDirs = new Set<string>();
  let explicitInputFiles = new Set<string>();
  let outputDirs = new Set<string>();
  let generatedFiles = new Set<string>();
  const watcherMap = new Map<string, FSWatcher>();

  const computeWatchState = (cfg: BuildConfig) => {
    const dirs = new Set<string>([dirname(cfg.configPath)]);
    const inputs = new Set<string>([normalizePathKey(cfg.configPath)]);
    const outDirs = new Set<string>();
    const genFiles = new Set<string>();
    if (cfg.reportDir) outDirs.add(resolve(cfg.reportDir));
    if (cliReportDir) outDirs.add(resolve(cliReportDir));
    if (cfg.hd2dManifest) genFiles.add(normalizePathKey(cfg.hd2dManifest.out));
    for (const t of cfg.targets) {
      outDirs.add(resolve(t.out));
      if (t.reportDir) outDirs.add(resolve(t.reportDir));
      if (t.manifest) genFiles.add(normalizePathKey(resolve(t.out, t.manifest)));
      if (t.codegen) {
        const cgPath = t.codegenOut
          ? resolve(t.out, t.codegenOut)
          : join(t.out, defaultCodegenFileName(t.codegen, t.kind === "export" ? undefined : t.atlas));
        genFiles.add(normalizePathKey(cgPath));
      }
      if (t.patchMzProject) {
        genFiles.add(normalizePathKey(join(resolve(t.patchMzProject), "data", "Tilesets.json")));
      }
      const paths = collectTargetInputs(t);
      const entryFiles: string[] = [];
      for (const inp of paths) {
        const absInp = resolve(inp);
        if (existsSync(absInp)) {
          if (statSync(absInp).isDirectory()) {
            collectSubDirs(absInp, dirs);
            try {
              entryFiles.push(...expandGraphPaths([absInp]));
            } catch {
              // ignore unreadable dir
            }
          } else {
            inputs.add(normalizePathKey(absInp));
            dirs.add(dirname(absInp));
            entryFiles.push(absInp);
          }
        } else {
          const parent = nearestExistingDir(absInp);
          if (parent) dirs.add(parent);
        }
      }
      for (const dep of collectTransitiveFileDeps(entryFiles)) {
        inputs.add(normalizePathKey(dep));
        const watchDir = nearestExistingDir(dep);
        if (watchDir) dirs.add(watchDir);
      }
    }
    watchedDirs = dirs;
    explicitInputFiles = inputs;
    outputDirs = outDirs;
    generatedFiles = genFiles;
  };

  const isGeneratedOutputEvent = (dir: string, fileName: string): boolean => {
    const full = resolve(dir, fileName);
    const fullKey = normalizePathKey(full);
    if (generatedFiles.has(fullKey)) return true;
    if (explicitInputFiles.has(fullKey)) return false;
    const lower = fileName.toLowerCase();
    if (
      lower.endsWith(".rpgmaker.json") ||
      lower.endsWith(".iconset.json") ||
      lower.endsWith(".faces.json") ||
      lower.endsWith(".window.json") ||
      lower.endsWith(".sv_actor.json") ||
      lower.endsWith(".tileset.json") ||
      lower.endsWith(".weapons.json") ||
      lower.endsWith(".states.json") ||
      lower.endsWith(".balloon.json") ||
      lower.endsWith(".enemies.json") ||
      lower.endsWith(".battleback.json") ||
      lower.endsWith(".image.json") ||
      lower === BUILD_CACHE_FILENAME ||
      lower.includes(".pxtmp.") ||
      lower.includes(".sim.contact") ||
      lower.endsWith(".hd2d.contact.png") ||
      lower.endsWith(".contact.png") ||
      lower.endsWith(".contact.light.png") ||
      lower.endsWith(".manifest.json")
    ) {
      return true;
    }
    if (!lower.endsWith(".px.json")) {
      for (const od of outputDirs) {
        if (full === od || full.startsWith(`${od}/`) || full.startsWith(`${od}\\`)) {
          return true;
        }
      }
    }
    return false;
  };

  let timer: NodeJS.Timeout | undefined;
  let building = false;
  let pendingRebuild = false;

  const syncWatchers = () => {
    for (const [d, w] of watcherMap) {
      if (!watchedDirs.has(d)) {
        w.close();
        watcherMap.delete(d);
      }
    }
    for (const d of watchedDirs) {
      if (watcherMap.has(d)) continue;
      try {
        const w = watch(d, (_ev, name) => {
          if (!name) return;
          if (isGeneratedOutputEvent(d, name)) return;
          const lower = name.toLowerCase();
          if (
            explicitInputFiles.has(normalizePathKey(resolve(d, name))) ||
            lower.endsWith(".px.json") ||
            lower.endsWith(".json") ||
            lower.endsWith(".png")
          ) {
            trigger();
          }
        });
        watcherMap.set(d, w);
      } catch {
        // ignore
      }
    }
  };

  const runQueuedBuild = () => {
    if (building) {
      pendingRebuild = true;
      return;
    }
    building = true;
    pendingRebuild = false;
    try {
      config = parseBuildConfig(configPath);
      computeWatchState(config);
      syncWatchers();
      executeBuild(config, targetFilters, strict, {
        noCache,
        ...(cliReportDir ? { reportDir: cliReportDir } : {}),
        ...(cliNoContact ? { noContact: true } : {}),
      });
    } catch (err) {
      process.stderr.write(
        `ERROR [E_BUILD] build (--watch): ${err instanceof Error ? err.message : String(err)}\n  修正方法: pxgraph.config.json と変更したグラフファイルを確認する。\n`,
      );
    } finally {
      building = false;
      if (pendingRebuild) {
        pendingRebuild = false;
        timer = setTimeout(runQueuedBuild, 80);
      }
    }
  };

  const trigger = () => {
    if (building) {
      pendingRebuild = true;
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(runQueuedBuild, 80);
  };

  computeWatchState(config);
  syncWatchers();

  await new Promise<void>((done) => {
    const stop = () => {
      clearTimeout(timer);
      for (const w of watcherMap.values()) w.close();
      watcherMap.clear();
      done();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return 0;
}
