// Phase 12: `pxgraph wardrobe` — キャラクター継承＆モジュラースロット着せ替えマトリクス一括量産。
// 確認シート（暗・明）、統合スプライトシート、JSON カタログ、および Unity SpriteLibraryAsset (.spriteLib + .meta) を決定的に生成する。

import {
  PixelBuffer,
  RPGMAKER_CHAR8_MAX_SLOTS,
  RPGMAKER_TILE_SIZES,
  VALID_DIRECTIONS,
  assembleRpgMakerCharacterSheet8,
  compileGraphText,
  isRpgMakerTileSize,
  packSheet,
  parseJson,
  renderGraph,
  resolveRpgMakerChar8FileName,
  scoreRender,
  type CompiledGraph,
  type Direction4,
  type ImageLoader,
  type JsonObject,
  type JsonValue,
  type RenderedSlot,
  type RpgMakerChar8SlotInput,
  type RpgMakerTileSize,
} from "@pxgraph/core";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { SheetCanvas, THEMES, type SheetTheme } from "./contact";
import { formatIssues } from "./format";
import { isAssetGraphFile, makeGraphLoader, makeStyleLoader } from "./loaders";
import { decodePng, encodePng } from "./png";
import { renderRpgMaker4DirFrames, selectRpgMakerWalkClip } from "./features/rpgmaker/tiles";
import { buildRpgMakerChar8ContactSheet, renderRpgMakerDirectionalClips } from "./features/rpgmaker/sheets";

function makeImageLoader(graphFilePath: string): ImageLoader {
  const baseDir = dirname(resolve(graphFilePath));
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

function deterministicGuid(seed: string): string {
  return createHash("sha256").update(`pxgraph-wardrobe-v1:${seed}`).digest("hex").slice(0, 32);
}

function deterministicInternalId(seed: string): number {
  const hex = createHash("sha256").update(`pxgraph-wardrobe-id:${seed}`).digest("hex").slice(0, 8);
  return 100000 + (parseInt(hex, 16) % 800000000);
}

function stripExt(file: string): string {
  return basename(file).replace(/\.wardrobe\.px\.json$/, "").replace(/\.px\.json$/, "").replace(/\.json$/, "");
}

function compositeSlots(slots: readonly RenderedSlot[], includeNames: ReadonlySet<string>, frameIdx: number, w: number, h: number): PixelBuffer {
  const out = new PixelBuffer(w, h);
  const sorted = [...slots].sort((a, b) => a.z - b.z);
  for (const sl of sorted) {
    if (!includeNames.has(sl.name)) continue;
    const src = sl.frames[frameIdx % sl.frames.length];
    if (!src) continue;
    for (let i = 0; i < w * h * 4; i += 4) {
      const sa = src.rgba[i + 3]!;
      if (sa === 0) continue;
      if (sa === 255 || out.rgba[i + 3]! === 0) {
        out.rgba[i] = src.rgba[i]!;
        out.rgba[i + 1] = src.rgba[i + 1]!;
        out.rgba[i + 2] = src.rgba[i + 2]!;
        out.rgba[i + 3] = sa;
      } else {
        const saF = sa / 255;
        const daF = out.rgba[i + 3]! / 255;
        const outA = saF + daF * (1 - saF);
        out.rgba[i] = Math.round((src.rgba[i]! * saF + out.rgba[i]! * daF * (1 - saF)) / outA);
        out.rgba[i + 1] = Math.round((src.rgba[i + 1]! * saF + out.rgba[i + 1]! * daF * (1 - saF)) / outA);
        out.rgba[i + 2] = Math.round((src.rgba[i + 2]! * saF + out.rgba[i + 2]! * daF * (1 - saF)) / outA);
        out.rgba[i + 3] = Math.min(255, Math.round(outA * 255));
      }
    }
  }
  return out;
}

interface WardrobeCell {
  rowLabel: string;
  colLabel: string;
  category: string;
  label: string;
  source: string;
  extendsChain: readonly string[];
  clip?: string;
  variant?: string;
  activeSlots?: readonly string[];
  frame: PixelBuffer;
  width: number;
  height: number;
  anchorY: number;
  colors: number;
  score: number;
  grade: string;
}

interface WardrobeConfigDoc {
  name?: string;
  characters?: string[];
  clips?: string[];
  variants?: string[];
  frame?: number;
  loadouts?: Array<{ name: string; includeSlots?: string[]; excludeSlots?: string[] }>;
}

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function buildWardrobeContactSheet(
  rows: readonly string[],
  cols: readonly string[],
  cells: ReadonlyMap<string, WardrobeCell>,
  themeName: SheetTheme,
  title: string,
  scale: number,
): SheetCanvas {
  const th = THEMES[themeName];
  let maxW = 16;
  let maxH = 16;
  for (const c of cells.values()) {
    maxW = Math.max(maxW, c.width);
    maxH = Math.max(maxH, c.height);
  }

  const pad = 12;
  const headerH = 26;
  const colHeaderH = 22;
  const rowLabelW = Math.max(88, rows.reduce((m, r) => Math.max(m, r.length * 8 + 18), 0));
  const cellW = Math.max(maxW * scale + 16, cols.reduce((m, c) => Math.max(m, c.length * 8 + 16), 0));
  const cellH = maxH * scale + 26;
  const gap = 6;

  const totalW = pad * 2 + rowLabelW + cols.length * cellW + Math.max(0, cols.length - 1) * gap;
  const totalH = pad * 2 + headerH + colHeaderH + rows.length * cellH + Math.max(0, rows.length - 1) * gap;

  const canvas = new SheetCanvas(totalW, totalH, th.bg);
  canvas.drawText(pad, pad + 4, title, th.text, 2);

  // 列ヘッダ
  const gridX0 = pad + rowLabelW;
  const gridY0 = pad + headerH + colHeaderH;
  for (let ci = 0; ci < cols.length; ci++) {
    const cx = gridX0 + ci * (cellW + gap);
    canvas.fillRect(cx, pad + headerH, cellW, colHeaderH - 4, th.panelBg);
    canvas.strokeRect(cx, pad + headerH, cellW, colHeaderH - 4, th.border);
    canvas.drawText(cx + 6, pad + headerH + 6, cols[ci]!, th.text, 1);
  }

  // 行とセル
  for (let ri = 0; ri < rows.length; ri++) {
    const ry = gridY0 + ri * (cellH + gap);
    // 行ラベル
    canvas.fillRect(pad, ry, rowLabelW - 6, cellH, th.panelBg);
    canvas.strokeRect(pad, ry, rowLabelW - 6, cellH, th.border);
    canvas.drawText(pad + 6, ry + Math.floor(cellH / 2) - 5, rows[ri]!, th.text, 1);

    for (let ci = 0; ci < cols.length; ci++) {
      const cx = gridX0 + ci * (cellW + gap);
      canvas.fillRect(cx, ry, cellW, cellH, th.panelBg);
      canvas.strokeRect(cx, ry, cellW, cellH, th.border);

      const cell = cells.get(`${ri}:${ci}`);
      if (!cell) continue;

      const boxX = cx + Math.floor((cellW - maxW * scale) / 2);
      const boxY = ry + 6;
      canvas.fillChecker(boxX, boxY, maxW * scale, maxH * scale, Math.max(4, scale * 2), th.checkerA, th.checkerB);

      // 接地ライン（下揃え）
      const drawX = boxX + Math.floor(((maxW - cell.width) * scale) / 2);
      const drawY = boxY + (maxH - cell.height) * scale;
      canvas.blitScaled(cell.frame, drawX, drawY, scale);

      // 左上に 1x 原寸インセット
      if (scale >= 3 && cell.width <= 40 && cell.height <= 40) {
        canvas.blitScaled(cell.frame, cx + 4, ry + 4, 1);
      }

      // 下部ステータスバー（色数・スコア）
      const info = `${cell.colors}C ${cell.score}${cell.grade}`;
      canvas.drawText(cx + 6, ry + cellH - 12, info, th.subText, 1);
    }
  }

  return canvas;
}

function buildUnitySpriteLibraryYaml(
  atlasName: string,
  sheetMetaGuid: string,
  entries: readonly { category: string; label: string; spriteInternalId: number }[],
): { spriteLibYaml: string; spriteLibMetaYaml: string } {
  const byCategory = new Map<string, { label: string; spriteInternalId: number }[]>();
  for (const e of entries) {
    let list = byCategory.get(e.category);
    if (!list) {
      list = [];
      byCategory.set(e.category, list);
    }
    list.push({ label: e.label, spriteInternalId: e.spriteInternalId });
  }

  const lines: string[] = [
    "%YAML 1.1",
    "%TAG !u! tag:unity3d.com,2011:",
    "--- !u!114 &11400000",
    "MonoBehaviour:",
    "  m_ObjectHideFlags: 0",
    "  m_CorrespondingSourceObject: {fileID: 0}",
    "  m_PrefabInstance: {fileID: 0}",
    "  m_PrefabAsset: {fileID: 0}",
    "  m_GameObject: {fileID: 0}",
    "  m_Enabled: 1",
    "  m_EditorHideFlags: 0",
    "  m_Script: {fileID: 11500000, guid: 5bf7c34a0dc4e6348bea04faa70406ee, type: 3}",
    `  m_Name: ${atlasName}`,
    "  m_EditorClassIdentifier: ",
    "  m_Labels:",
  ];

  for (const [cat, items] of byCategory) {
    lines.push(`  - m_Name: ${cat}`);
    lines.push(`    m_Hash: ${deterministicInternalId(`cat:${cat}`)}`);
    lines.push("    m_CategoryList:");
    for (const item of items) {
      lines.push(`    - m_Name: ${item.label}`);
      lines.push(`      m_Hash: ${deterministicInternalId(`lbl:${cat}:${item.label}`)}`);
      lines.push(`      m_Sprite: {fileID: ${item.spriteInternalId}, guid: ${sheetMetaGuid}, type: 3}`);
    }
  }

  const libGuid = deterministicGuid(`spriteLib:${atlasName}`);
  const spriteLibMetaYaml = [
    "fileFormatVersion: 2",
    `guid: ${libGuid}`,
    "NativeFormatImporter:",
    "  externalObjects: {}",
    "  mainObjectFileID: 11400000",
    "  userData: ",
    "  assetBundleName: ",
    "  assetBundleVariant: ",
    "",
  ].join("\n");

  return { spriteLibYaml: lines.join("\n") + "\n", spriteLibMetaYaml };
}

function buildWardrobeSheetMetaYaml(
  sheetFileName: string,
  sheetGuid: string,
  sheetHeight: number,
  sprites: readonly { name: string; internalId: number; rect: [number, number, number, number] }[],
): string {
  const idTableLines = sprites.map((s) => `      213:${s.internalId}: ${s.name}`);
  const spriteBlocks = sprites.map((s) => {
    const [x, y, w, h] = s.rect;
    const unityY = sheetHeight - y - h;
    return [
      `    - serializedVersion: 2`,
      `      name: ${s.name}`,
      `      rect:`,
      `        serializedVersion: 2`,
      `        x: ${x}`,
      `        y: ${unityY}`,
      `        width: ${w}`,
      `        height: ${h}`,
      `      alignment: 7`,
      `      pivot: {x: 0.5, y: 0}`,
      `      border: {x: 0, y: 0, z: 0, w: 0}`,
      `      outline: []`,
      `      physicsShape: []`,
      `      tessellationDetail: 0`,
      `      bones: []`,
      `      spriteID: ${deterministicGuid(`sprite:${sheetFileName}:${s.name}`)}`,
      `      internalID: ${s.internalId}`,
      `      vertices: []`,
      `      indices: `,
      `      edges: []`,
      `      weights: []`,
    ].join("\n");
  });

  return [
    "fileFormatVersion: 2",
    `guid: ${sheetGuid}`,
    "TextureImporter:",
    "  internalIDToNameTable:",
    ...idTableLines,
    "  externalObjects: {}",
    "  serializedVersion: 12",
    "  mipmaps:",
    "    mipMapMode: 0",
    "    enableMipMap: 0",
    "  textureType: 8",
    "  spriteMode: 2",
    "  spritePixelsToUnits: 16",
    "  filterMode: 0",
    "  textureCompression: 0",
    "  alphaIsTransparency: 1",
    "  spriteSheet:",
    "    serializedVersion: 2",
    "    sprites:",
    ...spriteBlocks,
    "  userData: ",
    "",
  ].join("\n");
}

function countOpaqueColors(buf: PixelBuffer): number {
  const s = new Set<number>();
  for (let i = 0; i < buf.rgba.length; i += 4) {
    if (buf.rgba[i + 3]! === 0) continue;
    s.add((buf.rgba[i]! << 16) | (buf.rgba[i + 1]! << 8) | buf.rgba[i + 2]!);
  }
  return s.size;
}

export function cmdWardrobe(args: string[]): number {
  const inputs: string[] = [];
  let outDir: string | undefined;
  let clipsFilter: string[] | undefined;
  let variantsFilter: string[] | undefined;
  const readOptVal = (nextIdx: number): string | null => {
    const v = args[nextIdx];
    return v && !v.startsWith("-") ? v : null;
  };

  let cliName: string | undefined;
  let format = "json";
  let scale = 3;
  let frameIndex = 0;
  let expandDirections = false;
  let rpgTileSize: RpgMakerTileSize | undefined;
  let rpgScale: number | undefined;
  let rpgObject = false;
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") {
      const v = readOptVal(++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --out: 出力フォルダを指定してください。\n  修正方法: --out out/wardrobe\n");
        return 1;
      }
      outDir = v;
    } else if (a === "--name") {
      const v = readOptVal(++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --name: シート名を指定してください。\n  修正方法: --name Party\n");
        return 1;
      }
      cliName = v;
    } else if (a === "--clips") {
      const v = readOptVal(++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --clips: クリップ名をカンマ区切りで指定してください。\n  修正方法: --clips idle,walk\n");
        return 1;
      }
      clipsFilter = v.split(",").map((s) => s.trim()).filter(Boolean);
    } else if (a === "--variants") {
      const v = readOptVal(++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --variants: バリアント名をカンマ区切りで指定してください。\n  修正方法: --variants v1,v2\n");
        return 1;
      }
      variantsFilter = v.split(",").map((s) => s.trim()).filter(Boolean);
    } else if (a === "--directions") {
      expandDirections = true;
    } else if (a === "--format") {
      const v = readOptVal(++i);
      if (!v) {
        process.stderr.write("ERROR [E_CLI] --format: 書き出し形式を指定してください。\n  修正方法: --format json|unity|rpgmaker\n");
        return 1;
      }
      format = v.toLowerCase();
      if (format !== "json" && format !== "unity" && format !== "rpgmaker") {
        process.stderr.write(`ERROR [E_CLI] --format: 未対応の形式 "${format}" です。\n  修正方法: json / unity / rpgmaker のいずれかを指定する。\n`);
        return 1;
      }
    } else if (a === "--tile-size") {
      const raw = readOptVal(++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !isRpgMakerTileSize(n)) {
        process.stderr.write(`ERROR [E_CLI] --tile-size: "${raw ?? ""}" は無効です。\n  修正方法: ${RPGMAKER_TILE_SIZES.join(" / ")} のいずれかを指定する。\n`);
        return 1;
      }
      rpgTileSize = n;
    } else if (a === "--rpg-scale") {
      const raw = readOptVal(++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write(`ERROR [E_CLI] --rpg-scale: "${raw ?? ""}" は無効です（1〜16 の整数）。\n  修正方法: --rpg-scale 2\n`);
        return 1;
      }
      rpgScale = n;
    } else if (a === "--object") {
      rpgObject = true;
    } else if (a === "--scale") {
      const raw = readOptVal(++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 1 || n > 8) {
        process.stderr.write(`ERROR [E_CLI] --scale: "${raw ?? ""}" は無効です（1〜8 の整数）。\n  修正方法: --scale 3\n`);
        return 1;
      }
      scale = n;
    } else if (a === "--frame") {
      const raw = readOptVal(++i);
      const n = raw ? Number(raw) : NaN;
      if (!raw || !Number.isInteger(n) || n < 0) {
        process.stderr.write(`ERROR [E_CLI] --frame: "${raw ?? ""}" は 0 以上の整数で指定してください。\n  修正方法: --frame 0\n`);
        return 1;
      }
      frameIndex = n;
    } else if (a === "--json") {
      asJson = true;
    } else if (!a.startsWith("-")) {
      inputs.push(a);
    } else {
      process.stderr.write(`ERROR [E_CLI] wardrobe: 不明なオプション "${a}" です。\n  修正方法: pxgraph wardrobe <files...|dir|config.wardrobe.px.json> [--out <dir>] [--clips idle,walk] [--variants v1,v2] [--format unity|rpgmaker|json]\n`);
      return 1;
    }
  }

  if (inputs.length === 0) {
    process.stderr.write(
      "ERROR [E_CLI] wardrobe: 対象の *.px.json ファイル、フォルダ、または *.wardrobe.px.json を指定してください。\n" +
        "  修正方法: pxgraph wardrobe examples/hero-base.px.json examples/hero-mage.px.json examples/hero-rogue.px.json --out out/wardrobe --format unity\n",
    );
    return 1;
  }

  // 入力解決（*.wardrobe.px.json 設定 / ディレクトリ / 複数 *.px.json）
  let configDoc: WardrobeConfigDoc | undefined;
  let configDir = process.cwd();
  const files: string[] = [];

  if (inputs.length === 1 && inputs[0]!.endsWith(".wardrobe.px.json")) {
    const cfgPath = resolve(inputs[0]!);
    if (!existsSync(cfgPath)) {
      process.stderr.write(`ERROR [E_IO] ${inputs[0]}: ファイルが見つかりません。\n`);
      return 1;
    }
    const parsed = parseJson(readFileSync(cfgPath, "utf8"));
    if (!isObj(parsed.value)) {
      process.stderr.write(`ERROR [E_SCHEMA] ${inputs[0]}: wardrobe 設定 JSON の構文が不正です。\n`);
      return 1;
    }
    configDir = dirname(cfgPath);
    const rv = parsed.value;
    configDoc = {
      ...(typeof rv.name === "string" ? { name: rv.name } : {}),
      ...(Array.isArray(rv.characters) ? { characters: rv.characters.filter((x): x is string => typeof x === "string") } : {}),
      ...(Array.isArray(rv.clips) ? { clips: rv.clips.filter((x): x is string => typeof x === "string") } : {}),
      ...(Array.isArray(rv.variants) ? { variants: rv.variants.filter((x): x is string => typeof x === "string") } : {}),
      ...(typeof rv.frame === "number" ? { frame: Math.max(0, Math.floor(rv.frame)) } : {}),
      ...(Array.isArray(rv.loadouts)
        ? {
            loadouts: rv.loadouts
              .filter((x): x is JsonObject => isObj(x) && typeof x.name === "string")
              .map((x) => ({
                name: x.name as string,
                ...(Array.isArray(x.includeSlots) ? { includeSlots: x.includeSlots.filter((s): s is string => typeof s === "string") } : {}),
                ...(Array.isArray(x.excludeSlots) ? { excludeSlots: x.excludeSlots.filter((s): s is string => typeof s === "string") } : {}),
              })),
          }
        : {}),
    };
    for (const c of configDoc.characters ?? []) {
      files.push(resolve(configDir, c));
    }
    if (configDoc.clips && !clipsFilter) clipsFilter = configDoc.clips;
    if (configDoc.variants && !variantsFilter) variantsFilter = configDoc.variants;
    if (configDoc.frame !== undefined) frameIndex = configDoc.frame;
  } else {
    for (const inp of inputs) {
      const abs = resolve(inp);
      if (!existsSync(abs)) {
        process.stderr.write(`ERROR [E_IO] ${inp}: ファイルまたはフォルダが見つかりません。\n`);
        return 1;
      }
      if (statSync(abs).isDirectory()) {
        for (const entry of readdirSync(abs).sort()) {
          if (isAssetGraphFile(entry)) files.push(join(abs, entry));
        }
      } else {
        files.push(abs);
      }
    }
  }

  if (files.length === 0) {
    process.stderr.write("ERROR [E_IO] wardrobe: 対象となる *.px.json が 1 件も見つかりません。\n");
    return 1;
  }

  const startedAt = Date.now();
  const derivedWardrobeName = files.length === 1 ? `${stripExt(files[0]!)}-wardrobe` : "wardrobe";
  const wardrobeName = cliName ?? configDoc?.name ?? derivedWardrobeName;
  const derivedRpgStem = derivedWardrobeName.replace(/^[!$]+/, "") || "wardrobe";
  const rpgBaseStem = cliName ?? configDoc?.name ?? derivedRpgStem;
  if (format === "rpgmaker") {
    try {
      resolveRpgMakerChar8FileName(rpgBaseStem, rpgObject);
    } catch (err) {
      process.stderr.write(
        `ERROR [E_RPGMAKER] wardrobe (--format rpgmaker): ${err instanceof Error ? err.message : String(err)}\n  修正方法: --name で '$' を含まないシート名を指定してください。\n`,
      );
      return 1;
    }
  }
  const resolvedOut = resolve(outDir ?? join("out", wardrobeName));

  // 各ファイルをプローブコンパイル
  const probes: Array<{ file: string; name: string; text: string; graph: CompiledGraph }> = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const c = compileGraphText(text, {
      loadImage: makeImageLoader(file),
      loadStyle: makeStyleLoader(file),
      loadGraph: makeGraphLoader(file),
      basePath: resolve(file),
    });
    if (!c.graph) {
      process.stderr.write(`ERROR [E_WARDROBE] ${file} のコンパイルに失敗しました:\n${formatIssues(c.issues)}\n`);
      return 1;
    }
    probes.push({ file, name: stripExt(file), text, graph: c.graph });
  }

  const rowLabels: string[] = [];
  const colLabels: string[] = [];
  const cells = new Map<string, WardrobeCell>();

  // モード C (Phase 14): `--directions` 指定時は 方向 × クリップ（複数キャラ時は キャラ:方向 × クリップ）マトリクス
  if (expandDirections) {
    const clipUnion: string[] = [];
    for (const p of probes) {
      for (const c of p.graph.clips.keys()) {
        if (!clipUnion.includes(c)) clipUnion.push(c);
      }
    }
    const cols: Array<string | undefined> =
      clipUnion.length > 0 ? (clipsFilter ?? clipUnion) : [undefined];
    for (const col of cols) colLabels.push(col ?? "DEFAULT");

    let ri = 0;
    for (const p of probes) {
      const dirs: readonly Direction4[] =
        p.graph.directions && p.graph.directions.length > 0 ? p.graph.directions : VALID_DIRECTIONS;
      for (const dir of dirs) {
        const rowLbl = probes.length === 1 ? dir.toUpperCase() : `${p.name}:${dir}`;
        rowLabels.push(rowLbl);
        for (let ci = 0; ci < cols.length; ci++) {
          const col = cols[ci];
          const hasClip = col !== undefined && p.graph.clips.has(col);
          if (col !== undefined && !hasClip) continue;
          const compiled = compileGraphText(p.text, {
            loadImage: makeImageLoader(p.file),
            loadStyle: makeStyleLoader(p.file),
            loadGraph: makeGraphLoader(p.file),
            basePath: resolve(p.file),
            direction: dir,
            ...(hasClip ? { clip: col } : {}),
          });
          if (!compiled.graph) continue;
          const res = renderGraph(compiled.graph);
          const sc = scoreRender(compiled.graph, res, compiled.issues);
          const pickIdx =
            frameIndex > 0
              ? frameIndex % res.frames.length
              : col && /attack|slash|hurt|death/i.test(col) && res.frames.length >= 4
                ? Math.min(res.frames.length - 1, Math.floor(res.frames.length * 0.5))
                : col && /walk|run|dash/i.test(col) && res.frames.length >= 4
                  ? 1
                  : 0;
          const frame = res.frames[pickIdx]!;
          cells.set(`${ri}:${ci}`, {
            rowLabel: rowLbl,
            colLabel: col ?? "DEFAULT",
            category: `${p.name}_${dir}`,
            label: (col ?? "default").toLowerCase(),
            source: relative(process.cwd(), p.file),
            extendsChain: compiled.graph.extendsChain ?? [],
            ...(hasClip ? { clip: col } : {}),
            frame,
            width: frame.width,
            height: frame.height,
            anchorY: compiled.graph.canvas.anchor[1],
            colors: countOpaqueColors(frame),
            score: sc.total,
            grade: sc.grade,
          });
        }
        ri++;
      }
    }
  } else if (probes.length === 1 && probes[0]!.graph.slots.length >= 2 && !clipsFilter) {
    const p = probes[0]!;
    const allSlotNames = p.graph.slots.map((s) => s.name);
    const vList: Array<string | undefined> =
      variantsFilter && variantsFilter.length > 0
        ? variantsFilter.filter((v) => p.graph.variants.has(v))
        : p.graph.variants.size > 0
          ? [...p.graph.variants.keys()]
          : [undefined];

    const loadouts: Array<{ name: string; active: string[] }> = configDoc?.loadouts
      ? configDoc.loadouts.map((lo) => {
          let active = lo.includeSlots ? allSlotNames.filter((s) => lo.includeSlots!.includes(s)) : [...allSlotNames];
          if (lo.excludeSlots) active = active.filter((s) => !lo.excludeSlots!.includes(s));
          return { name: lo.name, active };
        })
      : (() => {
          const list: Array<{ name: string; active: string[] }> = [{ name: "FULL", active: [...allSlotNames] }];
          for (const sl of allSlotNames) {
            if (sl === "body") continue;
            list.push({ name: `NO_${sl.toUpperCase()}`, active: allSlotNames.filter((s) => s !== sl) });
          }
          if (allSlotNames.includes("body")) {
            list.push({ name: "BASE_ONLY", active: ["body"] });
          }
          return list;
        })();

    for (const lo of loadouts) colLabels.push(lo.name);
    for (let ri = 0; ri < vList.length; ri++) {
      const vName = vList[ri];
      const rLabel = vName ?? p.name;
      rowLabels.push(rLabel);
      const compiled = compileGraphText(p.text, {
        loadImage: makeImageLoader(p.file),
        loadStyle: makeStyleLoader(p.file),
        loadGraph: makeGraphLoader(p.file),
        basePath: resolve(p.file),
        ...(vName ? { variant: vName } : {}),
      });
      if (!compiled.graph) continue;
      const res = renderGraph(compiled.graph);
      const sc = scoreRender(compiled.graph, res, compiled.issues);
      const slotList = res.slots ?? [];
      for (let ci = 0; ci < loadouts.length; ci++) {
        const lo = loadouts[ci]!;
        const frame =
          lo.active.length === allSlotNames.length
            ? res.frames[frameIndex % res.frames.length]!
            : compositeSlots(slotList, new Set(lo.active), frameIndex, compiled.graph.canvas.width, compiled.graph.canvas.height);
        cells.set(`${ri}:${ci}`, {
          rowLabel: rLabel,
          colLabel: lo.name,
          category: rLabel,
          label: lo.name.toLowerCase(),
          source: relative(process.cwd(), p.file),
          extendsChain: compiled.graph.extendsChain ?? [],
          ...(vName ? { variant: vName } : {}),
          activeSlots: lo.active,
          frame,
          width: frame.width,
          height: frame.height,
          anchorY: compiled.graph.canvas.anchor[1],
          colors: countOpaqueColors(frame),
          score: sc.total,
          grade: sc.grade,
        });
      }
    }
  } else {
    // モード B: 複数キャラ（extends ファミリー等）× Clips（または Variants）マトリクス
    const clipUnion: string[] = [];
    const variantUnion: string[] = [];
    for (const p of probes) {
      for (const c of p.graph.clips.keys()) {
        if (!clipUnion.includes(c)) clipUnion.push(c);
      }
      for (const v of p.graph.variants.keys()) {
        if (!variantUnion.includes(v)) variantUnion.push(v);
      }
    }

    const useVariants = Boolean(variantsFilter && variantsFilter.length > 0) || (clipUnion.length === 0 && variantUnion.length > 0);
    const cols: Array<string | undefined> = useVariants
      ? (variantsFilter ?? variantUnion)
      : clipUnion.length > 0
        ? (clipsFilter ?? clipUnion)
        : [undefined];

    for (const col of cols) colLabels.push(col ?? "DEFAULT");

    for (let ri = 0; ri < probes.length; ri++) {
      const p = probes[ri]!;
      rowLabels.push(p.name);
      for (let ci = 0; ci < cols.length; ci++) {
        const col = cols[ci];
        const hasClip = !useVariants && col !== undefined && p.graph.clips.has(col);
        const hasVar = useVariants && col !== undefined && p.graph.variants.has(col);
        if (col !== undefined && !hasClip && !hasVar) continue;

        const compiled = compileGraphText(p.text, {
          loadImage: makeImageLoader(p.file),
          loadStyle: makeStyleLoader(p.file),
          loadGraph: makeGraphLoader(p.file),
          basePath: resolve(p.file),
          ...(hasClip ? { clip: col } : {}),
          ...(hasVar ? { variant: col } : {}),
        });
        if (!compiled.graph) continue;
        const res = renderGraph(compiled.graph);
        const sc = scoreRender(compiled.graph, res, compiled.issues);
        // アクション系・歩行系クリップはポーズが最も映える代表フレームを選ぶ
        const pickIdx =
          frameIndex > 0
            ? frameIndex % res.frames.length
            : col && /attack|slash|hurt|death/i.test(col) && res.frames.length >= 4
              ? Math.min(res.frames.length - 1, Math.floor(res.frames.length * 0.5))
              : col && /walk|run|dash/i.test(col) && res.frames.length >= 4
                ? 1
                : 0;
        const frame = res.frames[pickIdx]!;
        cells.set(`${ri}:${ci}`, {
          rowLabel: p.name,
          colLabel: col ?? "DEFAULT",
          category: p.name,
          label: (col ?? "default").toLowerCase(),
          source: relative(process.cwd(), p.file),
          extendsChain: compiled.graph.extendsChain ?? [],
          ...(hasClip ? { clip: col } : {}),
          ...(hasVar ? { variant: col } : {}),
          frame,
          width: frame.width,
          height: frame.height,
          anchorY: compiled.graph.canvas.anchor[1],
          colors: countOpaqueColors(frame),
          score: sc.total,
          grade: sc.grade,
        });
      }
    }
  }

  if (cells.size === 0) {
    process.stderr.write(
      "ERROR [E_WARDROBE] wardrobe: 指定条件（--variants / --clips）に一致する描画セルが 0 件です。\n  修正方法: グラフ内の variants / clips 名を確認してください。\n",
    );
    return 1;
  }

  mkdirSync(resolvedOut, { recursive: true });

  // 1. 確認シート（暗・明）書き出し
  const title = `WARDROBE MATRIX: ${wardrobeName.toUpperCase()} (${rowLabels.length}X${colLabels.length})`;
  const darkSheet = buildWardrobeContactSheet(rowLabels, colLabels, cells, "dark", title, scale);
  const lightSheet = buildWardrobeContactSheet(rowLabels, colLabels, cells, "light", title, scale);
  const darkPath = join(resolvedOut, `${wardrobeName}.contact.png`);
  const lightPath = join(resolvedOut, `${wardrobeName}.contact.light.png`);
  writeFileSync(darkPath, encodePng(darkSheet.width, darkSheet.height, darkSheet.rgba));
  writeFileSync(lightPath, encodePng(lightSheet.width, lightSheet.height, lightSheet.rgba));

  // 2. 統合スプライトシート（全セルを均一サイズセルへパッキング）
  let cellMaxW = 1;
  let cellMaxH = 1;
  const orderedCells: WardrobeCell[] = [];
  for (let ri = 0; ri < rowLabels.length; ri++) {
    for (let ci = 0; ci < colLabels.length; ci++) {
      const c = cells.get(`${ri}:${ci}`);
      if (!c) continue;
      orderedCells.push(c);
      cellMaxW = Math.max(cellMaxW, c.width);
      cellMaxH = Math.max(cellMaxH, c.height);
    }
  }
  const normalizedFrames = orderedCells.map((c) => {
    if (c.width === cellMaxW && c.height === cellMaxH) return c.frame;
    const padded = new PixelBuffer(cellMaxW, cellMaxH);
    const ox = Math.floor((cellMaxW - c.width) / 2);
    const oy = cellMaxH - c.height;
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const sp = (y * c.width + x) * 4;
        const dp = ((oy + y) * cellMaxW + (ox + x)) * 4;
        padded.rgba[dp] = c.frame.rgba[sp]!;
        padded.rgba[dp + 1] = c.frame.rgba[sp + 1]!;
        padded.rgba[dp + 2] = c.frame.rgba[sp + 2]!;
        padded.rgba[dp + 3] = c.frame.rgba[sp + 3]!;
      }
    }
    return padded;
  });

  const packed = packSheet(normalizedFrames, colLabels.length, 0, 1);
  const sheetFileName = `${wardrobeName}.sheet.png`;
  const sheetPath = join(resolvedOut, sheetFileName);
  writeFileSync(sheetPath, encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba));

  // 3. JSON カタログ
  const entriesMeta = orderedCells.map((c, idx) => ({
    name: `${c.category}_${c.label}`,
    category: c.category,
    label: c.label,
    source: c.source,
    extendsChain: c.extendsChain,
    ...(c.clip ? { clip: c.clip } : {}),
    ...(c.variant ? { variant: c.variant } : {}),
    ...(c.activeSlots ? { activeSlots: c.activeSlots } : {}),
    rect: packed.rects[idx]!,
    colors: c.colors,
    score: c.score,
    grade: c.grade,
  }));

  const catalogObj = {
    version: 1,
    name: wardrobeName,
    rows: rowLabels,
    cols: colLabels,
    sheet: sheetFileName,
    sheetSize: [packed.buffer.width, packed.buffer.height],
    cellSize: [cellMaxW, cellMaxH],
    entries: entriesMeta,
  };
  const jsonPath = join(resolvedOut, `${wardrobeName}.json`);
  writeFileSync(jsonPath, JSON.stringify(catalogObj, null, 2) + "\n", "utf8");

  // 4. Unity SpriteLibraryAsset (.spriteLib + .spriteLib.meta + .sheet.png.meta)
  let unityLibPath: string | undefined;
  if (format === "unity") {
    const sheetGuid = deterministicGuid(`sheet:${sheetFileName}`);
    const unitySprites = entriesMeta.map((e) => ({
      name: e.name,
      category: e.category,
      label: e.label,
      rect: e.rect,
      internalId: deterministicInternalId(`${sheetFileName}:${e.name}`),
    }));
    const sheetMeta = buildWardrobeSheetMetaYaml(sheetFileName, sheetGuid, packed.buffer.height, unitySprites);
    writeFileSync(join(resolvedOut, `${sheetFileName}.meta`), sheetMeta, "utf8");

    const { spriteLibYaml, spriteLibMetaYaml } = buildUnitySpriteLibraryYaml(
      wardrobeName,
      sheetGuid,
      unitySprites.map((s) => ({ category: s.category, label: s.label, spriteInternalId: s.internalId })),
    );
    unityLibPath = join(resolvedOut, `${wardrobeName}.spriteLib`);
    writeFileSync(unityLibPath, spriteLibYaml, "utf8");
    writeFileSync(`${unityLibPath}.meta`, spriteLibMetaYaml, "utf8");
  }

  // 5. Phase 31: RPG ツクール MZ 8 キャラまとめシート書き出し（--format rpgmaker、8 体ごとに自動ページ分割）
  const rpgMakerOutputs: Array<{ png: string; json: string; contactDark: string; contactLight: string; slots: number; warnings: readonly string[] }> = [];
  const rpgAllWarnings: string[] = [];
  if (format === "rpgmaker") {
    try {
      const slotInputs: RpgMakerChar8SlotInput[] = [];
      const seenKeys = new Set<string>();

      const resolveClipForGraph = (g: CompiledGraph, label: string): string | undefined => {
        if (!clipsFilter || clipsFilter.length === 0) return undefined;
        // walk 系が clipsFilter に含まれグラフにもある場合は優先
        const walkMatch = clipsFilter.find((c) => /walk/i.test(c) && g.clips.has(c));
        if (walkMatch) return walkMatch;
        const firstMatch = clipsFilter.find((c) => g.clips.has(c));
        if (firstMatch) return firstMatch;
        rpgAllWarnings.push(`${label}: --clips (${clipsFilter.join(", ")}) に一致するクリップが無いため既定歩行クリップへフォールバックしました。`);
        return undefined;
      };

      const isModularMode = !expandDirections && probes.length === 1 && probes[0]!.graph.slots.length >= 2 && !clipsFilter;
      if (isModularMode) {
        const p = probes[0]!;
        const allSlotNames = p.graph.slots.map((s) => s.name);
        const vList: Array<string | undefined> =
          variantsFilter && variantsFilter.length > 0
            ? variantsFilter.filter((v) => p.graph.variants.has(v))
            : p.graph.variants.size > 0
              ? [...p.graph.variants.keys()]
              : [undefined];
        if (variantsFilter && variantsFilter.length > 0 && vList.length === 0) {
          throw new Error(`--variants (${variantsFilter.join(", ")}) に一致するバリアントが "${p.name}" に見つかりません。`);
        }
        const loadouts: Array<{ name: string; active: string[] }> = configDoc?.loadouts
          ? configDoc.loadouts.map((lo) => {
              let active = lo.includeSlots ? allSlotNames.filter((s) => lo.includeSlots!.includes(s)) : [...allSlotNames];
              if (lo.excludeSlots) active = active.filter((s) => !lo.excludeSlots!.includes(s));
              return { name: lo.name, active };
            })
          : (() => {
              const list: Array<{ name: string; active: string[] }> = [{ name: "full", active: [...allSlotNames] }];
              for (const sl of allSlotNames) {
                if (sl === "body") continue;
                list.push({ name: `no_${sl}`, active: allSlotNames.filter((s) => s !== sl) });
              }
              if (allSlotNames.includes("body")) {
                list.push({ name: "base_only", active: ["body"] });
              }
              return list;
            })();

        const chosenClip = selectRpgMakerWalkClip(p.graph, resolveClipForGraph(p.graph, p.name));
        const hasRealDirs = Boolean(p.graph.directions && p.graph.directions.length > 1);
        const relSrc = relative(process.cwd(), p.file).replace(/\\/g, "/");

        for (const vName of vList) {
          if (hasRealDirs && p.graph.directions) {
            const perDirSlots = new Map<Direction4, { frames: PixelBuffer[]; slots: readonly RenderedSlot[]; w: number; h: number }>();
            for (const dir of p.graph.directions) {
              const compiled = compileGraphText(p.text, {
                loadImage: makeImageLoader(p.file),
                loadStyle: makeStyleLoader(p.file),
                loadGraph: makeGraphLoader(p.file),
                basePath: resolve(p.file),
                direction: dir,
                ...(vName ? { variant: vName } : {}),
                ...(chosenClip ? { clip: chosenClip } : {}),
              });
              if (!compiled.graph) {
                throw new Error(`${p.file} (${vName ?? "default"}/${dir}) の検証失敗:\n${formatIssues(compiled.issues)}`);
              }
              for (const iss of compiled.issues) {
                if (iss.severity === "warning") rpgAllWarnings.push(`${p.name}[${dir}]: ${iss.code}: ${iss.message}`);
              }
              const r = renderGraph(compiled.graph);
              perDirSlots.set(dir, {
                frames: r.frames,
                slots: r.slots ?? [],
                w: compiled.graph.canvas.width,
                h: compiled.graph.canvas.height,
              });
            }
            for (const lo of loadouts) {
              const activeSet = new Set(lo.active);
              const frames4Dir: Partial<Record<Direction4, PixelBuffer[]>> = {};
              for (const [dir, data] of perDirSlots) {
                frames4Dir[dir] =
                  lo.active.length === allSlotNames.length
                    ? data.frames
                    : data.frames.map((_, fi) => compositeSlots(data.slots, activeSet, fi, data.w, data.h));
              }
              const slotName = [vName ?? p.name, lo.name].filter(Boolean).join("_");
              slotInputs.push({
                name: slotName,
                source: relSrc,
                frames4Dir,
                ...(chosenClip ? { clipUsed: chosenClip } : {}),
              });
            }
          } else {
            const compiled = compileGraphText(p.text, {
              loadImage: makeImageLoader(p.file),
              loadStyle: makeStyleLoader(p.file),
              loadGraph: makeGraphLoader(p.file),
              basePath: resolve(p.file),
              ...(vName ? { variant: vName } : {}),
              ...(chosenClip ? { clip: chosenClip } : {}),
            });
            if (!compiled.graph) {
              throw new Error(`${p.file} (${vName ?? "default"}) の検証失敗:\n${formatIssues(compiled.issues)}`);
            }
            const r = renderGraph(compiled.graph);
            const slotList = r.slots ?? [];
            for (const lo of loadouts) {
              const activeSet = new Set(lo.active);
              const compFrames =
                lo.active.length === allSlotNames.length
                  ? r.frames
                  : r.frames.map((_, fi) =>
                      compositeSlots(slotList, activeSet, fi, compiled.graph!.canvas.width, compiled.graph!.canvas.height),
                    );
              const slotName = [vName ?? p.name, lo.name].filter(Boolean).join("_");
              slotInputs.push({
                name: slotName,
                source: relSrc,
                frames: compFrames,
                ...(chosenClip ? { clipUsed: chosenClip } : {}),
              });
            }
          }
        }
      } else {
        const anyHasClips = probes.some((p) => p.graph.clips.size > 0);
        const anyHasVariants = probes.some((p) => p.graph.variants.size > 0);
        const matrixExpandsVariants =
          !expandDirections && (Boolean(variantsFilter && variantsFilter.length > 0) || (!anyHasClips && anyHasVariants));

        for (const p of probes) {
          const vList: Array<string | undefined> =
            variantsFilter && variantsFilter.length > 0
              ? variantsFilter.filter((v) => p.graph.variants.has(v))
              : matrixExpandsVariants && p.graph.variants.size > 0
                ? [...p.graph.variants.keys()]
                : [undefined];
          if (variantsFilter && variantsFilter.length > 0 && vList.length === 0) {
            rpgAllWarnings.push(`${p.name}: --variants (${variantsFilter.join(", ")}) に一致するバリアントがないためスキップしました。`);
            continue;
          }
          const relSrc = relative(process.cwd(), p.file).replace(/\\/g, "/");
          for (const vName of vList) {
            const key = `${p.file}::${vName ?? ""}`;
            if (seenKeys.has(key)) continue;
            seenKeys.add(key);
            const slotName = vName ? `${p.name}_${vName}` : p.name;
            const vCompile = vName
              ? compileGraphText(p.text, {
                  loadImage: makeImageLoader(p.file),
                  loadStyle: makeStyleLoader(p.file),
                  loadGraph: makeGraphLoader(p.file),
                  basePath: resolve(p.file),
                  variant: vName,
                })
              : { graph: p.graph, issues: [] as const };
            if (!vCompile.graph) {
              throw new Error(`${p.file} (${vName ?? "default"}) の検証失敗:\n${formatIssues(vCompile.issues)}`);
            }
            const vGraph = vCompile.graph;
            const graphClip = resolveClipForGraph(vGraph, slotName);

            if (vGraph.directions && vGraph.directions.length > 0) {
              const dir4 = renderRpgMaker4DirFrames(p.text, resolve(p.file), vGraph, {
                ...(vName ? { variant: vName } : {}),
                ...(graphClip ? { clip: graphClip } : {}),
              });
              if (dir4) {
                rpgAllWarnings.push(...dir4.warnings.map((w) => `${slotName}: ${w}`));
                slotInputs.push({
                  name: slotName,
                  source: relSrc,
                  frames4Dir: dir4.frames,
                  ...(dir4.clipUsed ? { clipUsed: dir4.clipUsed } : {}),
                });
                continue;
              }
            } else if (expandDirections) {
              // --directions 指定時は directions 配列未定義グラフも VALID_DIRECTIONS で 4 方向描画を試みる
              const chosenClip = selectRpgMakerWalkClip(vGraph, graphClip);
              const frames4Dir: Partial<Record<Direction4, PixelBuffer[]>> = {};
              for (const dir of VALID_DIRECTIONS) {
                const dc = compileGraphText(p.text, {
                  loadImage: makeImageLoader(p.file),
                  loadStyle: makeStyleLoader(p.file),
                  loadGraph: makeGraphLoader(p.file),
                  basePath: resolve(p.file),
                  direction: dir,
                  ...(vName ? { variant: vName } : {}),
                  ...(chosenClip ? { clip: chosenClip } : {}),
                });
                if (!dc.graph) {
                  throw new Error(`${p.file} (${dir}) の検証失敗:\n${formatIssues(dc.issues)}`);
                }
                frames4Dir[dir] = renderGraph(dc.graph).frames;
              }
              slotInputs.push({
                name: slotName,
                source: relSrc,
                frames4Dir,
                ...(chosenClip ? { clipUsed: chosenClip } : {}),
              });
              continue;
            }

            // 方向別クリップ（walk_down / walk_side / walk_up 等）の自動検出
            const dirClips =
              !rpgObject && !graphClip
                ? renderRpgMakerDirectionalClips(p.text, resolve(p.file), vGraph, { ...(vName ? { variant: vName } : {}) })
                : null;
            if (dirClips) {
              rpgAllWarnings.push(...dirClips.warnings.map((w) => `${slotName}: ${w}`));
              slotInputs.push({
                name: slotName,
                source: relSrc,
                frames4Dir: dirClips.frames,
                clipUsed: dirClips.clipUsed,
              });
              continue;
            }

            const chosenClip = selectRpgMakerWalkClip(vGraph, graphClip);
            const c = chosenClip
              ? compileGraphText(p.text, {
                  loadImage: makeImageLoader(p.file),
                  loadStyle: makeStyleLoader(p.file),
                  loadGraph: makeGraphLoader(p.file),
                  basePath: resolve(p.file),
                  ...(vName ? { variant: vName } : {}),
                  clip: chosenClip,
                })
              : { graph: vGraph, issues: [] as const };
            if (!c.graph) {
              throw new Error(`${p.file} (${chosenClip ?? "default"}) の検証失敗:\n${formatIssues(c.issues)}`);
            }
            const r = renderGraph(c.graph);
            slotInputs.push({
              name: slotName,
              source: relSrc,
              frames: r.frames,
              ...(chosenClip ? { clipUsed: chosenClip } : {}),
            });
          }
        }
      }

      if (slotInputs.length === 0) {
        throw new Error("RPG ツクール 8 キャラシートへ出力できるキャラクターが 0 件でした（--variants や入力ファイルを確認してください）。");
      }

      const totalPages = Math.ceil(slotInputs.length / RPGMAKER_CHAR8_MAX_SLOTS);
      for (let page = 0; page < totalPages; page++) {
        const chunk = slotInputs.slice(page * RPGMAKER_CHAR8_MAX_SLOTS, (page + 1) * RPGMAKER_CHAR8_MAX_SLOTS);
        if (chunk.length === 0) continue;
        const pageStem = page === 0 ? rpgBaseStem : `${rpgBaseStem}_${page + 1}`;
        const pngFileName = resolveRpgMakerChar8FileName(pageStem, rpgObject);
        const assembled = assembleRpgMakerCharacterSheet8(chunk, {
          ...(rpgObject ? { object: true } : {}),
          ...(rpgTileSize !== undefined ? { tileSize: rpgTileSize } : {}),
          ...(rpgScale !== undefined ? { scale: rpgScale } : {}),
        });
        const pageWarnings = [...rpgAllWarnings, ...assembled.warnings];
        const pngPath = join(resolvedOut, pngFileName);
        const cleanPageStem = pngFileName.replace(/^!+/, "").replace(/\.png$/i, "");
        const metaPath = join(resolvedOut, `${cleanPageStem}.rpgmaker.json`);
        const simDarkPath = join(resolvedOut, `${cleanPageStem}.sim.contact.png`);
        const simLightPath = join(resolvedOut, `${cleanPageStem}.sim.contact.light.png`);
        writeFileSync(pngPath, encodePng(assembled.buffer.width, assembled.buffer.height, assembled.buffer.rgba));
        const dBuf = buildRpgMakerChar8ContactSheet(assembled, pngFileName, "dark", pageWarnings);
        const lBuf = buildRpgMakerChar8ContactSheet(assembled, pngFileName, "light", pageWarnings);
        writeFileSync(simDarkPath, encodePng(dBuf.width, dBuf.height, dBuf.rgba));
        writeFileSync(simLightPath, encodePng(lBuf.width, lBuf.height, lBuf.rgba));
        writeFileSync(
          metaPath,
          JSON.stringify(
            {
              version: 1,
              generator: "pxgraph",
              engine: "RPG Maker MZ",
              kind: "character-sheet-8",
              folder: "img/characters/",
              file: pngFileName,
              singleCharacterPrefix: false,
              objectCharacter: assembled.objectCharacter,
              grid: [12, 8],
              characterGrid: [4, 2],
              sheetSize: [assembled.buffer.width, assembled.buffer.height],
              cellSize: assembled.cellSize,
              placements: assembled.placements,
              warnings: pageWarnings,
            },
            null,
            2,
          ) + "\n",
          "utf8",
        );
        rpgMakerOutputs.push({
          png: pngPath,
          json: metaPath,
          contactDark: simDarkPath,
          contactLight: simLightPath,
          slots: assembled.placements.length,
          warnings: pageWarnings,
        });
      }
    } catch (err) {
      process.stderr.write(
        `ERROR [E_RPGMAKER] wardrobe (--format rpgmaker): ${err instanceof Error ? err.message : String(err)}\n  修正方法: 入力グラフ・--clips・--variants・--name を確認してください。\n`,
      );
      return 1;
    }
  }

  if (asJson) {
    process.stdout.write(
      JSON.stringify(
        {
          ok: true,
          name: wardrobeName,
          rows: rowLabels.length,
          cols: colLabels.length,
          entries: entriesMeta.length,
          outputs: {
            contactDark: darkPath,
            contactLight: lightPath,
            sheet: sheetPath,
            catalog: jsonPath,
            ...(unityLibPath ? { unitySpriteLibrary: unityLibPath } : {}),
            ...(rpgMakerOutputs.length > 0 ? { rpgMakerSheets: rpgMakerOutputs } : {}),
          },
          ...(rpgMakerOutputs.length > 0
            ? { warnings: [...new Set(rpgMakerOutputs.flatMap((o) => o.warnings))] }
            : {}),
          elapsedMs: Date.now() - startedAt,
        },
        null,
        2,
      ) + "\n",
    );
  } else {
    process.stdout.write(
      `着せ替えマトリクスを生成しました: ${rowLabels.length} 行 × ${colLabels.length} 列（計 ${entriesMeta.length} パターン）\n` +
        `確認シート(暗): ${darkPath}\n` +
        `確認シート(明): ${lightPath}\n` +
        `統合シート: ${sheetPath}\n` +
        `カタログ JSON: ${jsonPath}\n` +
        (unityLibPath ? `Unity SpriteLibraryAsset: ${unityLibPath}\n` : "") +
        rpgMakerOutputs.map((o) => `RPG ツクール 8 キャラシート: ${o.png} (${o.slots}/8 体)\n`).join("") +
        `所要時間: ${Date.now() - startedAt}ms\n`,
    );
    const uniqueRpgWarns = [...new Set(rpgMakerOutputs.flatMap((o) => o.warnings))];
    for (const w of uniqueRpgWarns) {
      process.stderr.write(`WARN [W_RPGMAKER] ${w}\n`);
    }
  }
  return 0;
}
