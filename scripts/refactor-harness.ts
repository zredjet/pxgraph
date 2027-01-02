// 新旧並列バイト一致オラクルの実行ハーネス（Stage 1-2）。
// scripts/refactor-verify.mjs が base 側と work 側の双方へ同一ソースとして注入・バンドルする。
// すべてのインポートは esbuild プラグインで各サイドの <sideRoot> 配下へ厳格にエイリアスされる。

import {
  ALL_NODES,
  compileGraphText,
  compileSceneText,
  composeScene,
  packSheet,
  renderGraph,
  scoreRender,
  type CompiledGraph,
  type CompileOptions,
  type Direction4,
  type ImageLoader,
  type Issue,
  type JsonValue,
  type PixelBuffer,
  type SceneAssetLoader,
} from "@pxgraph/core";
// @ts-expect-error -- esbuild プラグインで各サイドの packages/cli/src/png.ts へ解決する
import { decodePng, encodePng } from "__PX_CLI_PNG__";
// @ts-expect-error -- esbuild プラグインで各サイドの packages/cli/src/gif.ts へ解決する
import { encodeGif } from "__PX_CLI_GIF__";
// @ts-expect-error -- esbuild プラグインで各サイドの packages/cli/src/contact.ts へ解決する
import { buildContactSheet, buildDiffSheet } from "__PX_CLI_CONTACT__";
// @ts-expect-error -- esbuild プラグインで各サイドの packages/cli/src/loaders.ts へ解決する
import { makeGraphLoader, makeStyleLoader } from "__PX_CLI_LOADERS__";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

export interface HarnessCaseInput {
  id: string;
  kind: "asset" | "scene" | "synthetic-render" | "synthetic-compile";
  filePath?: string;
  text?: string;
  clip?: string;
  variant?: string;
  direction?: Direction4;
  locale?: string;
  overrides?: Record<string, string>;
  includeContactAndGif?: boolean;
  expectSuccess?: boolean;
  expectFail?: boolean;
  nodeType?: string;
}

export interface HarnessCaseResult {
  id: string;
  kind: HarnessCaseInput["kind"];
  ok: boolean;
  nodeType?: string;
  issuesJson: string;
  metadataJson?: string;
  diagnosticsJson?: string;
  scoreJson?: string;
  framesSha256?: string;
  unlitSha256?: string;
  normalSha256?: string;
  emissiveSha256?: string;
  specularSha256?: string;
  sheetPngSha256?: string;
  sheetMetaJson?: string;
  eventsJson?: string;
  socketsDataJson?: string;
  slotsJson?: string;
  parallaxJson?: string;
  gifSpecJson?: string;
  sequenceSpecJson?: string;
  contactDarkSha256?: string;
  contactLightSha256?: string;
  gifSha256?: string;
  firstFrameWidth?: number;
  firstFrameHeight?: number;
  frameCount?: number;
}

export type SelfTestMutationKind = "pixel" | "issue" | "diagnostic" | "metadata";

export interface SchemaNodeInfo {
  type: string;
  inputs: Record<string, { optional?: boolean }>;
  params: Record<
    string,
    {
      kind: string;
      default?: JsonValue;
      min?: number;
      max?: number;
      hardMin?: number;
      hardMax?: number;
      options?: readonly (string | number)[];
      minPoints?: number;
    }
  >;
  example: Record<string, JsonValue>;
}

function sha256Bytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function hashSingleBuffer(b: PixelBuffer | undefined): string | null {
  if (!b) return null;
  const h = createHash("sha256");
  h.update(`${b.width}x${b.height}:cell=${b.cellSize ?? 0}:rgba:`);
  h.update(b.rgba);
  if (b.rampId) {
    h.update(":rampId:");
    h.update(new Uint8Array(b.rampId.buffer, b.rampId.byteOffset, b.rampId.byteLength));
  }
  if (b.heightMap) {
    h.update(":heightMap:");
    h.update(b.heightMap);
  }
  if (b.layerId) {
    h.update(":layerId:");
    h.update(new Uint8Array(b.layerId.buffer, b.layerId.byteOffset, b.layerId.byteLength));
  }
  if (b.flags) {
    h.update(":flags:");
    h.update(b.flags);
  }
  if (b.emissiveMap) {
    h.update(":emissiveMap:");
    h.update(b.emissiveMap);
  }
  if (b.specularMap) {
    h.update(":specularMap:");
    h.update(b.specularMap);
  }
  if (b.normalOverride) {
    h.update(":normalOverride:");
    h.update(b.normalOverride);
  }
  if (b.partId) {
    h.update(":partId:");
    h.update(new Uint8Array(b.partId.buffer, b.partId.byteOffset, b.partId.byteLength));
  }
  if (b.materialId) {
    h.update(":materialId:");
    h.update(b.materialId);
  }
  if (b.provenance) {
    h.update(":provenance:");
    h.update(b.provenance);
  }
  return h.digest("hex");
}

function hashBuffers(buffers: readonly (PixelBuffer | undefined)[] | undefined): string | undefined {
  if (!buffers || buffers.length === 0) return undefined;
  const h = createHash("sha256");
  let anyPresent = false;
  for (let i = 0; i < buffers.length; i++) {
    const digest = hashSingleBuffer(buffers[i]);
    if (!digest) {
      h.update(`frame:${i}:none;`);
      continue;
    }
    anyPresent = true;
    h.update(`frame:${i}:${digest};`);
  }
  return anyPresent ? h.digest("hex") : undefined;
}

function normalizeText(s: string | undefined, fixtureRoot: string): string | undefined {
  if (s === undefined) return undefined;
  const normRoot = resolve(fixtureRoot).replace(/\\/g, "/");
  return s.replace(/\\/g, "/").split(normRoot).join("<REPO>");
}

function normalizeIssues(issues: readonly Issue[], fixtureRoot: string): string {
  return JSON.stringify(
    issues.map((i) => ({
      severity: i.severity,
      code: i.code,
      path: i.path,
      message: normalizeText(i.message, fixtureRoot),
      hint: normalizeText(i.hint, fixtureRoot),
    })),
  );
}

function buildInMemorySamplePng(): { width: number; height: number; rgba: Uint8Array } {
  const w = 4;
  const h = 4;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      rgba[idx] = border ? 24 : 95;
      rgba[idx + 1] = border ? 20 : 205;
      rgba[idx + 2] = border ? 37 : 228;
      rgba[idx + 3] = 255;
    }
  }
  return { width: w, height: h, rgba };
}

function makeFileImageLoader(graphPath: string): ImageLoader {
  const baseDir = dirname(resolve(graphPath));
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
    try {
      return decodePng(readFileSync(full));
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
}

function makeSyntheticImageLoader(): ImageLoader {
  const sample = buildInMemorySamplePng();
  return (relPath: string) => {
    if (relPath === "synthetic-sample.png" || relPath.endsWith(".png")) {
      return { width: sample.width, height: sample.height, rgba: new Uint8Array(sample.rgba) };
    }
    return { error: `ファイルが見つかりません（${relPath}）` };
  };
}

function makeSceneAssetLoader(scenePath: string, subAssetWarnings: Issue[]): SceneAssetLoader {
  const baseDir = dirname(resolve(scenePath));
  const cache = new Map<string, ReturnType<SceneAssetLoader>>();
  return (req) => {
    const full = isAbsolute(req.graph) ? req.graph : resolve(baseDir, req.graph);
    const styleOverride = req.style ? (isAbsolute(req.style) ? req.style : resolve(baseDir, req.style)) : undefined;
    const setEntries = req.set ? Object.entries(req.set).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : null;
    const key = JSON.stringify([full, req.clip ?? null, req.variant ?? null, setEntries, styleOverride ?? null]);
    const hit = cache.get(key);
    if (hit) return hit;
    if (!existsSync(full)) {
      const err = { error: `ファイルが見つかりません（${full}）` };
      cache.set(key, err);
      return err;
    }
    const text = readFileSync(full, "utf8");
    const overrides = req.set ? new Map(Object.entries(req.set)) : undefined;
    const compiled = compileGraphText(text, {
      loadImage: makeFileImageLoader(full),
      loadStyle: makeStyleLoader(full),
      loadGraph: makeGraphLoader(full),
      basePath: full,
      ...(req.clip ? { clip: req.clip } : {}),
      ...(req.variant ? { variant: req.variant } : {}),
      ...(overrides && overrides.size > 0 ? { overrides } : {}),
      ...(styleOverride ? { styleOverride } : {}),
    });
    if (!compiled.graph) {
      const err = { error: compiled.issues.map((i) => `${i.code}:${i.path}:${i.message}`).join(" | ") };
      cache.set(key, err);
      return err;
    }
    for (const iss of compiled.issues) {
      subAssetWarnings.push({
        ...iss,
        path: `${basename(full)}:${iss.path}`,
      });
    }
    const render = renderGraph(compiled.graph);
    const loaded: ReturnType<SceneAssetLoader> = {
      graphPath: full,
      width: compiled.graph.canvas.width,
      height: compiled.graph.canvas.height,
      frames: compiled.graph.canvas.frames,
      fps: compiled.graph.canvas.fps,
      loop: compiled.graph.canvas.loop,
      anchor: compiled.graph.canvas.anchor,
      render,
    };
    cache.set(key, loaded);
    return loaded;
  };
}

function sortedMapEntries<V>(map: ReadonlyMap<string, V> | undefined): Array<[string, V]> | null {
  if (!map) return null;
  return [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function serializeMetadata(graph: CompiledGraph, fixtureRoot: string, mutateMetadata = false): string {
  const clips = sortedMapEntries(graph.clips)?.map(([k, v]) => [
    k,
    {
      frames: v.frames,
      fps: v.fps,
      frameDurations: v.frameDurations ?? null,
      loop: v.loop,
      motion: v.motion ?? null,
      events: v.events ?? null,
      params: sortedMapEntries(v.params),
    },
  ]);
  const variants = sortedMapEntries(graph.variants)?.map(([k, v]) => [
    k,
    { name: v.name, params: sortedMapEntries(v.params) },
  ]);
  const locales = sortedMapEntries(graph.locales)?.map(([lang, dict]) => [lang, sortedMapEntries(dict)]);
  const groups = sortedMapEntries(graph.groups)?.map(([id, g]) => [id, g]);
  const params = sortedMapEntries(graph.params)?.map(([k, p]) => [
    k,
    {
      type: p.type,
      value: p.value,
      min: p.min ?? null,
      max: p.max ?? null,
      step: p.step ?? null,
      options: p.options ?? null,
      label: p.label ?? null,
    },
  ]);
  const outputs = graph.outputs.map((id) => ({ id, type: graph.nodes.get(id)?.type ?? null }));

  return JSON.stringify({
    canvas: {
      width: graph.canvas.width,
      height: graph.canvas.height,
      frames: graph.canvas.frames,
      fps: graph.canvas.fps,
      frameDurations: graph.canvas.frameDurations ?? null,
      loop: graph.canvas.loop,
      tile: graph.canvas.tile,
      anchor: graph.canvas.anchor,
      allowSemiAlpha: graph.canvas.allowSemiAlpha,
      allowEdges: graph.canvas.allowEdges ?? null,
    },
    extendsChain: (graph.extendsChain ?? []).map((p) => normalizeText(p, fixtureRoot)),
    styleName: graph.styleName ?? null,
    look: graph.look ?? null,
    motion: graph.motion ?? null,
    lintIgnore: mutateMetadata ? [...(graph.lintIgnore ?? []), "__MUTATION_SELFTEST__"] : (graph.lintIgnore ?? null),
    directions: graph.directions ?? null,
    activeDirection: graph.activeDirection ?? null,
    activeClip: graph.activeClip ?? null,
    activeVariant: graph.activeVariant ?? null,
    activeLocale: graph.activeLocale ?? null,
    params,
    varOrder: graph.varOrder,
    rigOrder: graph.rigOrder,
    order: graph.order,
    outputs,
    parts: [...graph.parts.keys()].sort(),
    partInstances: sortedMapEntries(graph.partInstances)?.map(([id, pi]) => [id, { partName: pi.partName, outNodeId: pi.outNodeId }]),
    clips,
    variants,
    locales,
    parallax: graph.parallax,
    slots: graph.slots,
    events: graph.events,
    sockets: graph.sockets.map((s) => ({ name: s.name, bone: s.bone ?? null })),
    hitboxes: graph.hitboxes.map((h) => ({ name: h.name, kind: h.kind, node: h.node ?? null, pad: h.pad })),
    groups,
  });
}

function runSingleCase(
  c: HarnessCaseInput,
  fixtureRoot: string,
  captureFramesForId?: string,
  mutation?: { kind: SelfTestMutationKind; targetId: string },
): { result: HarnessCaseResult; frames?: PixelBuffer[] } {
  if (c.kind === "scene") {
    const absPath = resolve(fixtureRoot, c.filePath!);
    const text = readFileSync(absPath, "utf8");
    const compiled = compileSceneText(text);
    const issuesJson = normalizeIssues(compiled.issues, fixtureRoot);
    if (!compiled.scene) {
      return { result: { id: c.id, kind: c.kind, ok: false, issuesJson } };
    }
    const subAssetWarnings: Issue[] = [];
    const composed = composeScene(compiled.scene, makeSceneAssetLoader(absPath, subAssetWarnings));
    const allIssues = [...compiled.issues, ...composed.issues, ...subAssetWarnings];
    const hasErr = [...compiled.issues, ...composed.issues].some((i) => i.severity === "error");
    const sheet = packSheet(composed.frames, composed.frames.length, 0, 1).buffer;
    return {
      result: {
        id: c.id,
        kind: c.kind,
        ok: !hasErr,
        issuesJson: normalizeIssues(allIssues, fixtureRoot),
        metadataJson: JSON.stringify({
          width: composed.width,
          height: composed.height,
          stats: composed.stats,
          cameraOffsets: composed.cameraOffsets ?? null,
          resolvedTilemaps: composed.resolvedTilemaps,
          resolvedEntities: composed.resolvedEntities.map((e) => ({
            ...e,
            graph: normalizeText(e.graph, fixtureRoot),
          })),
        }),
        framesSha256: hashBuffers(composed.frames),
        unlitSha256: hashBuffers(composed.unlitFrames),
        normalSha256: hashBuffers(composed.normalFrames),
        emissiveSha256: hashBuffers(composed.emissiveFrames),
        specularSha256: hashBuffers(composed.specularFrames),
        sheetPngSha256: sha256Bytes(encodePng(sheet.width, sheet.height, sheet.rgba)),
        firstFrameWidth: composed.width,
        firstFrameHeight: composed.height,
        frameCount: composed.frames.length,
      },
      ...(captureFramesForId === c.id ? { frames: composed.frames } : {}),
    };
  }

  const isSynth = c.kind === "synthetic-render" || c.kind === "synthetic-compile";
  const absPath = c.filePath ? resolve(fixtureRoot, c.filePath) : undefined;
  const text = c.text ?? readFileSync(absPath!, "utf8");
  const opts: CompileOptions = isSynth
    ? {
        loadImage: makeSyntheticImageLoader(),
        ...(c.clip ? { clip: c.clip } : {}),
        ...(c.variant ? { variant: c.variant } : {}),
        ...(c.direction ? { direction: c.direction } : {}),
        ...(c.locale ? { locale: c.locale } : {}),
        ...(c.overrides ? { overrides: new Map(Object.entries(c.overrides)) } : {}),
      }
    : {
        loadImage: makeFileImageLoader(absPath!),
        loadStyle: makeStyleLoader(absPath!),
        loadGraph: makeGraphLoader(absPath!),
        basePath: absPath!,
        ...(c.clip ? { clip: c.clip } : {}),
        ...(c.variant ? { variant: c.variant } : {}),
        ...(c.direction ? { direction: c.direction } : {}),
        ...(c.locale ? { locale: c.locale } : {}),
        ...(c.overrides ? { overrides: new Map(Object.entries(c.overrides)) } : {}),
      };

  const compiled = compileGraphText(text, opts);
  const issues = [...compiled.issues];
  if (mutation?.kind === "issue" && mutation.targetId === c.id) {
    issues.push({ severity: "warning", code: "W_MUTATION_SELFTEST", path: "", message: "injected issue mutation" });
  }
  const issuesJson = normalizeIssues(issues, fixtureRoot);

  if (c.kind === "synthetic-compile" || !compiled.graph) {
    return {
      result: {
        id: c.id,
        kind: c.kind,
        ok: Boolean(compiled.graph) && !issues.some((i) => i.severity === "error"),
        ...(c.nodeType ? { nodeType: c.nodeType } : {}),
        issuesJson,
      },
    };
  }

  const res = renderGraph(compiled.graph);
  if (mutation?.kind === "pixel" && mutation.targetId === c.id && res.frames[0]) {
    res.frames[0].rgba[0] = (res.frames[0].rgba[0]! + 1) & 0xff;
  }
  if (mutation?.kind === "diagnostic" && mutation.targetId === c.id) {
    res.diagnostics.warnings.push({
      severity: "warning",
      code: "W_DIAG_MUTATION_SELFTEST",
      path: "",
      message: "injected render diagnostic mutation",
    });
  }

  const sc = scoreRender(compiled.graph, res, issues);
  // 実際の res.sheet.buffer と出力仕様をハッシュする（独自の packSheet ではなく実出力を検証）
  const sheetBuf = res.sheet.buffer;
  const sheetPng = encodePng(sheetBuf.width, sheetBuf.height, sheetBuf.rgba);
  const sheetMetaJson = JSON.stringify({
    hasSheetOutput: res.hasSheetOutput,
    columns: res.sheet.columns,
    paddingPx: res.sheet.paddingPx,
    scale: res.sheet.scale,
    rects: res.sheet.rects,
    normal: res.sheet.normal,
    emissive: res.sheet.emissive,
    specular: res.sheet.specular,
    normalBufferSha: hashSingleBuffer(res.sheet.normalBuffer),
    emissiveBufferSha: hashSingleBuffer(res.sheet.emissiveBuffer),
    specularBufferSha: hashSingleBuffer(res.sheet.specularBuffer),
  });

  let contactDarkSha256: string | undefined;
  let contactLightSha256: string | undefined;
  let gifSha256: string | undefined;

  if (c.includeContactAndGif) {
    const title = c.filePath ? basename(c.filePath) : c.id;
    const dark = buildContactSheet(res.frames, compiled.graph.canvas, {
      theme: "dark",
      title,
      allColorsHex: res.diagnostics.allColorsHex,
    });
    const light = buildContactSheet(res.frames, compiled.graph.canvas, {
      theme: "light",
      title,
      allColorsHex: res.diagnostics.allColorsHex,
    });
    contactDarkSha256 = sha256Bytes(encodePng(dark.width, dark.height, dark.rgba));
    contactLightSha256 = sha256Bytes(encodePng(light.width, light.height, light.rgba));
    const gif = encodeGif(
      res.frames,
      compiled.graph.canvas.fps,
      res.gif?.scale ?? 2,
      res.gif?.bg ?? null,
      res.gif?.loop ?? compiled.graph.canvas.loop,
      compiled.graph.canvas.frameDurations,
    );
    gifSha256 = sha256Bytes(gif);
  }

  const normDiagnostics = {
    ...res.diagnostics,
    warnings: res.diagnostics.warnings.map((w) => ({
      ...w,
      message: normalizeText(w.message, fixtureRoot),
      hint: normalizeText(w.hint, fixtureRoot),
    })),
  };

  return {
    result: {
      id: c.id,
      kind: c.kind,
      ok: !issues.some((i) => i.severity === "error"),
      ...(c.nodeType ? { nodeType: c.nodeType } : {}),
      issuesJson,
      metadataJson: serializeMetadata(compiled.graph, fixtureRoot, mutation?.kind === "metadata" && mutation.targetId === c.id),
      diagnosticsJson: JSON.stringify(normDiagnostics),
      scoreJson: JSON.stringify(sc),
      framesSha256: hashBuffers(res.frames),
      normalSha256: hashBuffers(res.normalFrames),
      emissiveSha256: hashBuffers(res.emissiveFrames),
      specularSha256: hashBuffers(res.specularFrames),
      sheetPngSha256: sha256Bytes(sheetPng),
      sheetMetaJson,
      eventsJson: JSON.stringify(res.events ?? null),
      socketsDataJson: JSON.stringify(res.socketsData ?? null),
      slotsJson: JSON.stringify(
        (res.slots ?? []).map((s) => ({
          name: s.name,
          node: s.node,
          z: s.z,
          frames: hashBuffers(s.frames),
          normal: hashBuffers(s.normalFrames),
          emissive: hashBuffers(s.emissiveFrames),
          specular: hashBuffers(s.specularFrames),
        })),
      ),
      parallaxJson: JSON.stringify(
        (res.parallaxLayers ?? []).map((p) => ({
          name: p.name,
          node: p.node,
          speed: p.speed,
          frames: hashBuffers(p.frames),
        })),
      ),
      gifSpecJson: JSON.stringify(res.gif ?? null),
      sequenceSpecJson: JSON.stringify(res.sequence ?? null),
      ...(contactDarkSha256 ? { contactDarkSha256 } : {}),
      ...(contactLightSha256 ? { contactLightSha256 } : {}),
      ...(gifSha256 ? { gifSha256 } : {}),
      firstFrameWidth: res.frames[0]?.width ?? 0,
      firstFrameHeight: res.frames[0]?.height ?? 0,
      frameCount: res.frames.length,
    },
    ...(captureFramesForId === c.id ? { frames: res.frames } : {}),
  };
}

function isOracleAssetGraph(fileName: string): boolean {
  return (
    fileName.endsWith(".px.json") &&
    !fileName.endsWith(".scene.px.json") &&
    !fileName.endsWith(".wardrobe.px.json") &&
    fileName !== "pxgraph.style.json"
  );
}

function walkFixturesRecursive(dir: string, fixtureRoot: string, predicate: (name: string) => boolean, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFixturesRecursive(full, fixtureRoot, predicate, out);
    } else if (entry.isFile() && predicate(entry.name)) {
      out.push(relative(fixtureRoot, full).replace(/\\/g, "/"));
    }
  }
}

export function main() {
  const mode = process.argv[2];
  if (mode === "schema") {
    const schema: SchemaNodeInfo[] = ALL_NODES.map((n) => ({
      type: n.type,
      inputs: Object.fromEntries(Object.entries(n.inputs).map(([k, v]) => [k, { optional: v.optional }])),
      params: Object.fromEntries(
        Object.entries(n.params).map(([k, p]) => [
          k,
          {
            kind: p.kind,
            default: "default" in p ? (p.default as JsonValue) : undefined,
            min: "min" in p ? p.min : undefined,
            max: "max" in p ? p.max : undefined,
            hardMin: "hardMin" in p ? p.hardMin : undefined,
            hardMax: "hardMax" in p ? p.hardMax : undefined,
            options: "options" in p ? p.options : undefined,
            minPoints: "minPoints" in p ? p.minPoints : undefined,
          },
        ]),
      ),
      example: n.example,
    }));
    const outPath = process.argv[3]!;
    writeFileSync(outPath, JSON.stringify(schema), "utf8");
    return;
  }

  if (mode === "list-fixtures") {
    const fixtureRoot = process.argv[3]!;
    const outPath = process.argv[4]!;
    const assets: string[] = [];
    const scenes: string[] = [];
    walkFixturesRecursive(join(fixtureRoot, "examples"), fixtureRoot, isOracleAssetGraph, assets);
    walkFixturesRecursive(join(fixtureRoot, "samples"), fixtureRoot, isOracleAssetGraph, assets);
    walkFixturesRecursive(join(fixtureRoot, "examples/scenes"), fixtureRoot, (f) => f.endsWith(".scene.px.json"), scenes);
    assets.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    scenes.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    writeFileSync(outPath, JSON.stringify({ assets, scenes }), "utf8");
    return;
  }

  if (mode === "run") {
    const specPath = process.argv[3]!;
    const outPath = process.argv[4]!;
    const spec = JSON.parse(readFileSync(specPath, "utf8")) as {
      fixtureRoot: string;
      cases: HarnessCaseInput[];
      mutation?: { kind: SelfTestMutationKind; targetId: string };
    };
    const results: HarnessCaseResult[] = [];
    for (const c of spec.cases) {
      results.push(runSingleCase(c, spec.fixtureRoot, undefined, spec.mutation).result);
    }
    writeFileSync(outPath, JSON.stringify(results), "utf8");
    return;
  }

  if (mode === "dump-frames") {
    const specPath = process.argv[3]!;
    const outPath = process.argv[4]!;
    const spec = JSON.parse(readFileSync(specPath, "utf8")) as {
      fixtureRoot: string;
      caseInput: HarnessCaseInput;
    };
    const { frames } = runSingleCase(spec.caseInput, spec.fixtureRoot, spec.caseInput.id);
    const payload = (frames ?? []).map((f) => ({
      width: f.width,
      height: f.height,
      rgbaBase64: Buffer.from(f.rgba).toString("base64"),
    }));
    writeFileSync(outPath, JSON.stringify(payload), "utf8");
    return;
  }

  if (mode === "diff-sheet") {
    const beforePath = process.argv[3]!;
    const afterPath = process.argv[4]!;
    const label = process.argv[5]!;
    const outPng = process.argv[6]!;
    const decodeFrames = (p: string): PixelBuffer[] => {
      const arr = JSON.parse(readFileSync(p, "utf8")) as Array<{ width: number; height: number; rgbaBase64: string }>;
      return arr.map((f) => {
        const buf = new Uint8Array(Buffer.from(f.rgbaBase64, "base64"));
        return { width: f.width, height: f.height, rgba: buf } as PixelBuffer;
      });
    };
    const before = decodeFrames(beforePath);
    const after = decodeFrames(afterPath);
    const diffRes = buildDiffSheet(before, after, label);
    mkdirSync(dirname(outPng), { recursive: true });
    writeFileSync(outPng, encodePng(diffRes.sheet.width, diffRes.sheet.height, diffRes.sheet.rgba));
    return;
  }

  throw new Error(`Unknown harness mode: ${mode}`);
}

main();
