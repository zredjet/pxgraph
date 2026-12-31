// Phase 12: `pxgraph compose` — 宣言的 2D シーン／マップ合成（`*.scene.px.json`）＆ Tiled (.tmj) / LDtk (.ldtk) 双方向連携。

import {
  LOOK_PRESETS,
  PixelBuffer,
  VALID_LIGHTING_PRESETS,
  compileGraphText,
  compileSceneText,
  composeScene,
  createSceneChannelCache,
  isLookPreset,
  isSceneLightingPreset,
  parseJson,
  renderGraph,
  type CompiledScene,
  type ComposedSceneResult,
  type ImageLoader,
  type JsonObject,
  type JsonValue,
  type LookPreset,
  type SceneAssetLoader,
  type SceneLightingPreset,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { SheetCanvas, THEMES } from "./contact";
import { formatIssues } from "./format";
import { encodeGif } from "./gif";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { decodePng, encodePng } from "./png";

function makeImageLoader(
  graphFilePath: string,
  imageCache?: Map<string, ReturnType<ImageLoader>>,
): ImageLoader {
  const baseDir = dirname(resolve(graphFilePath));
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    const cached = imageCache?.get(full);
    if (cached) return cached;
    if (!existsSync(full)) {
      const err = { error: `ファイルが見つかりません（${full}）` };
      imageCache?.set(full, err);
      return err;
    }
    try {
      const decoded = decodePng(readFileSync(full));
      imageCache?.set(full, decoded);
      return decoded;
    } catch (err) {
      const res = { error: err instanceof Error ? err.message : String(err) };
      imageCache?.set(full, res);
      return res;
    }
  };
}

function stripSceneExt(file: string): string {
  return basename(file).replace(/\.scene\.px\.json$/, "").replace(/\.px\.json$/, "").replace(/\.json$/, "");
}

function makeSceneAssetLoader(sceneFilePath: string): SceneAssetLoader {
  const baseDir = dirname(resolve(sceneFilePath));
  const assetCache = new Map<string, ReturnType<SceneAssetLoader>>();
  const imageCache = new Map<string, ReturnType<ImageLoader>>();
  return (req) => {
    const full = isAbsolute(req.graph) ? req.graph : resolve(baseDir, req.graph);
    const styleOverride = req.style ? (isAbsolute(req.style) ? req.style : resolve(baseDir, req.style)) : undefined;
    const setEntries = req.set
      ? Object.entries(req.set).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      : null;
    const cacheKey = JSON.stringify([
      full,
      req.clip ?? null,
      req.variant ?? null,
      setEntries && setEntries.length > 0 ? setEntries : null,
      styleOverride ?? null,
    ]);
    const cached = assetCache.get(cacheKey);
    if (cached) return cached;

    if (!existsSync(full)) {
      const err = { error: `ファイルが見つかりません（${full}）` };
      assetCache.set(cacheKey, err);
      return err;
    }
    const text = readFileSync(full, "utf8");
    const overrides = req.set ? new Map(Object.entries(req.set)) : undefined;
    const compiled = compileGraphText(text, {
      loadImage: makeImageLoader(full, imageCache),
      loadStyle: makeStyleLoader(full),
      loadGraph: makeGraphLoader(full),
      basePath: full,
      ...(req.clip ? { clip: req.clip } : {}),
      ...(req.variant ? { variant: req.variant } : {}),
      ...(overrides && overrides.size > 0 ? { overrides } : {}),
      ...(styleOverride ? { styleOverride } : {}),
    });
    if (!compiled.graph) {
      const err = { error: formatIssues(compiled.issues) };
      assetCache.set(cacheKey, err);
      return err;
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
    assetCache.set(cacheKey, loaded);
    return loaded;
  };
}

/** シーン確認シート（上段 2x 最終合成 + 下段 1x 最終 / 無照明 / 法線 / 自発光）を生成する。 */
function buildSceneContactSheet(result: ComposedSceneResult, title: string, presetLabel: string): SheetCanvas {
  const th = THEMES.dark;
  const w = result.width;
  const h = result.height;
  const zoom = w <= 200 ? 3 : 2;
  const pad = 12;
  const headerH = 26;
  const labelH = 14;
  const gap = 8;

  // 下段 4 パネル（各パネル 1x だが、幅が 2x メインに収まらない場合は 2x2 配置にする）
  const mainW = w * zoom;
  const mainH = h * zoom;
  const miniCols = mainW >= w * 4 + gap * 3 ? 4 : 2;
  const miniRows = Math.ceil(4 / miniCols);
  const contentW = Math.max(mainW, miniCols * w + (miniCols - 1) * gap);
  const totalW = pad * 2 + contentW;
  const totalH =
    pad * 2 +
    headerH +
    labelH +
    mainH +
    gap +
    miniRows * (labelH + h) +
    (miniRows - 1) * gap +
    18;

  const canvas = new SheetCanvas(totalW, totalH, th.bg);
  canvas.drawText(pad, pad + 4, title, th.text, 2);

  // メインパネル（2x/3x 最終合成）
  const mainY = pad + headerH;
  canvas.drawText(pad, mainY + 2, `FINAL ${zoom}X (${presetLabel})`, th.subText, 1);
  canvas.strokeRect(pad - 1, mainY + labelH - 1, mainW + 2, mainH + 2, th.border);
  canvas.blitScaled(result.frames[0]!, pad, mainY + labelH, zoom);

  // 補助 4 パネル
  const panels: Array<{ label: string; buf: PixelBuffer }> = [
    { label: "1X FINAL", buf: result.frames[0]! },
    { label: "1X UNLIT ALBEDO", buf: result.unlitFrames[0]! },
    { label: "1X NORMAL MAP", buf: result.normalFrames[0]! },
    { label: "1X EMISSIVE", buf: result.emissiveFrames[0]! },
  ];

  const miniY0 = mainY + labelH + mainH + gap;
  for (let i = 0; i < panels.length; i++) {
    const col = i % miniCols;
    const row = Math.floor(i / miniCols);
    const px = pad + col * (w + gap);
    const py = miniY0 + row * (labelH + h + gap);
    canvas.drawText(px, py + 2, panels[i]!.label, th.subText, 1);
    canvas.fillRect(px, py + labelH, w, h, [12, 14, 20, 255]);
    canvas.strokeRect(px - 1, py + labelH - 1, w + 2, h + 2, th.border);
    canvas.blitScaled(panels[i]!.buf, px, py + labelH, 1);
  }

  // 統計フッター
  const foot = `${result.stats.width}X${result.stats.height} ${result.stats.frames}F  TILES:${result.stats.tileCount}  ENTITIES:${result.stats.entityCount}  LIGHTS:${result.stats.lightCount}  COLORS:${result.stats.uniqueColors}`;
  canvas.drawText(pad, totalH - pad - 8, foot, th.subText, 1);

  return canvas;
}

/** 4 時間帯比較シート（DAY / SUNSET / TWILIGHT / MIDNIGHT 2×2）を生成する。 */
function buildTimeOfDaySheet(
  items: readonly { preset: SceneLightingPreset; frame: PixelBuffer }[],
  title: string,
): SheetCanvas {
  const th = THEMES.dark;
  const w = items[0]!.frame.width;
  const h = items[0]!.frame.height;
  const pad = 12;
  const headerH = 26;
  const labelH = 14;
  const gap = 10;

  const totalW = pad * 2 + w * 2 + gap;
  const totalH = pad * 2 + headerH + (labelH + h) * 2 + gap;
  const canvas = new SheetCanvas(totalW, totalH, th.bg);
  canvas.drawText(pad, pad + 4, title, th.text, 2);

  for (let i = 0; i < items.length; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const px = pad + col * (w + gap);
    const py = pad + headerH + row * (labelH + h + gap);
    canvas.drawText(px, py + 2, items[i]!.preset.toUpperCase(), th.text, 1);
    canvas.strokeRect(px - 1, py + labelH - 1, w + 2, h + 2, th.border);
    canvas.blitScaled(items[i]!.frame, px, py + labelH, 1);
  }
  return canvas;
}

// ============================================================================
// Tiled (.tmj + .tsj) 書き出し & 逆取り込み
// ============================================================================

function exportTiledProject(
  scene: CompiledScene,
  result: ComposedSceneResult,
  sceneName: string,
  outDir: string,
  sceneDir: string,
): { tmjPath: string; tsjPaths: string[] } {
  mkdirSync(outDir, { recursive: true });
  const tileSize = scene.canvas.tileSize;
  const tsjPaths: string[] = [];

  // 1. 各タイルセットの PNG と .tsj を書き出し、firstgid を割り当て
  let nextGid = 1;
  const tilesetGidStart = new Map<string, number>();
  const tmjTilesets: Array<{ firstgid: number; source: string }> = [];

  for (const [tsName, tsDef] of scene.tilesets) {
    // キャッシュ済みのアセットを取得
    let sheetBuf: PixelBuffer | undefined;
    for (const asset of result.loadedAssets.values()) {
      const targetFull = isAbsolute(tsDef.graph) ? tsDef.graph : resolve(sceneDir, tsDef.graph);
      if (asset.graphPath === targetFull) {
        sheetBuf = asset.render.frames[0];
        break;
      }
    }
    if (!sheetBuf) continue;
    const pngName = `${tsName}.png`;
    const tsjName = `${tsName}.tsj`;
    writeFileSync(join(outDir, pngName), encodePng(sheetBuf.width, sheetBuf.height, sheetBuf.rgba));

    const columns = Math.max(1, Math.floor(sheetBuf.width / tileSize));
    const rows = Math.max(1, Math.floor(sheetBuf.height / tileSize));
    const tilecount = columns * rows;

    const tsjObj = {
      columns,
      image: pngName,
      imageheight: sheetBuf.height,
      imagewidth: sheetBuf.width,
      margin: 0,
      name: tsName,
      spacing: 0,
      tilecount,
      tiledversion: "1.10.2",
      tileheight: tileSize,
      tilewidth: tileSize,
      type: "tileset",
      version: "1.10",
      properties: [
        { name: "pxgraph", type: "string", value: tsDef.graph },
        { name: "mode", type: "string", value: tsDef.mode },
      ],
    };
    const tsjPath = join(outDir, tsjName);
    writeFileSync(tsjPath, JSON.stringify(tsjObj, null, 2) + "\n", "utf8");
    tsjPaths.push(tsjPath);

    tilesetGidStart.set(tsName, nextGid);
    tmjTilesets.push({ firstgid: nextGid, source: tsjName });
    nextGid += tilecount;
  }

  // 2. マップグリッド全体の列数・行数算出
  const mapCols = Math.max(
    Math.ceil(scene.canvas.width / tileSize),
    ...result.resolvedTilemaps.map((tm) => tm.cols),
  );
  const mapRows = Math.max(
    Math.ceil(scene.canvas.height / tileSize),
    ...result.resolvedTilemaps.map((tm) => tm.rows),
  );

  // 3. タイルレイヤー構築
  let nextLayerId = 1;
  const layers: unknown[] = [];
  for (const tm of result.resolvedTilemaps) {
    const data = new Array<number>(mapCols * mapRows).fill(0);
    for (const cell of tm.cells) {
      const startGid = tilesetGidStart.get(cell.tileset);
      if (startGid === undefined) continue;
      if (cell.col >= 0 && cell.col < mapCols && cell.row >= 0 && cell.row < mapRows) {
        data[cell.row * mapCols + cell.col] = startGid + cell.tileIndex;
      }
    }
    layers.push({
      id: nextLayerId++,
      name: tm.name,
      type: "tilelayer",
      width: mapCols,
      height: mapRows,
      x: 0,
      y: 0,
      offsetx: tm.offsetX,
      offsety: tm.offsetY,
      opacity: 1,
      visible: true,
      data,
    });
  }

  // 4. エンティティ用 objectgroup 構築
  let nextObjId = 1;
  const entityObjs = result.resolvedEntities.map((e) => ({
    id: nextObjId++,
    name: e.id,
    type: "pxgraph_entity",
    x: e.x,
    y: e.y,
    width: e.width,
    height: e.height,
    rotation: 0,
    visible: true,
    properties: [
      { name: "graph", type: "string", value: e.graph },
      { name: "anchor", type: "string", value: e.anchor },
      ...(e.clip ? [{ name: "clip", type: "string", value: e.clip }] : []),
      ...(e.variant ? [{ name: "variant", type: "string", value: e.variant }] : []),
      ...(e.flipX ? [{ name: "flipX", type: "bool", value: true }] : []),
    ],
  }));
  layers.push({
    id: nextLayerId++,
    name: "entities",
    type: "objectgroup",
    draworder: "topdown",
    opacity: 1,
    visible: true,
    x: 0,
    y: 0,
    objects: entityObjs,
  });

  const tmjObj = {
    compressionlevel: -1,
    height: mapRows,
    infinite: false,
    layers,
    nextlayerid: nextLayerId,
    nextobjectid: nextObjId,
    orientation: "orthogonal",
    renderorder: "right-down",
    tiledversion: "1.10.2",
    tileheight: tileSize,
    tilesets: tmjTilesets,
    tilewidth: tileSize,
    type: "map",
    version: "1.10",
    width: mapCols,
    properties: [
      { name: "pxgraph_lighting_preset", type: "string", value: scene.lighting.preset },
      ...(scene.parallax ? [{ name: "pxgraph_parallax", type: "string", value: scene.parallax.graph }] : []),
    ],
  };
  const tmjPath = join(outDir, `${sceneName}.tmj`);
  writeFileSync(tmjPath, JSON.stringify(tmjObj, null, 2) + "\n", "utf8");
  return { tmjPath, tsjPaths };
}

// ============================================================================
// LDtk (1.5.3 .ldtk) 書き出し & 逆取り込み
// ============================================================================

function exportLdtkProject(
  scene: CompiledScene,
  result: ComposedSceneResult,
  sceneName: string,
  outDir: string,
  sceneDir: string,
): { ldtkPath: string } {
  mkdirSync(outDir, { recursive: true });
  const tileSize = scene.canvas.tileSize;

  let uid = 1;
  const tilesetUids = new Map<string, { uid: number; cols: number; relPath: string }>();
  const ldtkTilesets: unknown[] = [];

  for (const [tsName, tsDef] of scene.tilesets) {
    let sheetBuf: PixelBuffer | undefined;
    for (const asset of result.loadedAssets.values()) {
      const targetFull = isAbsolute(tsDef.graph) ? tsDef.graph : resolve(sceneDir, tsDef.graph);
      if (asset.graphPath === targetFull) {
        sheetBuf = asset.render.frames[0];
        break;
      }
    }
    if (!sheetBuf) continue;
    const pngName = `${tsName}.png`;
    writeFileSync(join(outDir, pngName), encodePng(sheetBuf.width, sheetBuf.height, sheetBuf.rgba));
    const tsUid = uid++;
    const cWid = Math.max(1, Math.floor(sheetBuf.width / tileSize));
    const cHei = Math.max(1, Math.floor(sheetBuf.height / tileSize));
    tilesetUids.set(tsName, { uid: tsUid, cols: cWid, relPath: pngName });
    ldtkTilesets.push({
      identifier: tsName,
      uid: tsUid,
      relPath: pngName,
      pxWid: sheetBuf.width,
      pxHei: sheetBuf.height,
      tileGridSize: tileSize,
      spacing: 0,
      padding: 0,
      __cWid: cWid,
      __cHei: cHei,
      customData: [{ tileId: 0, data: JSON.stringify({ pxgraph: tsDef.graph, mode: tsDef.mode }) }],
    });
  }

  const layerDefs: unknown[] = [];
  const layerInstances: unknown[] = [];
  const mapCols = Math.max(Math.ceil(scene.canvas.width / tileSize), ...result.resolvedTilemaps.map((tm) => tm.cols));
  const mapRows = Math.max(Math.ceil(scene.canvas.height / tileSize), ...result.resolvedTilemaps.map((tm) => tm.rows));

  // エンティティレイヤー（LDtk は先頭が最前面）
  const entLayerUid = uid++;
  layerDefs.push({
    identifier: "Entities",
    type: "Entities",
    uid: entLayerUid,
    gridSize: tileSize,
  });
  layerInstances.push({
    __identifier: "Entities",
    __type: "Entities",
    __cWid: mapCols,
    __cHei: mapRows,
    __gridSize: tileSize,
    __pxTotalOffsetX: 0,
    __pxTotalOffsetY: 0,
    layerDefUid: entLayerUid,
    gridTiles: [],
    entityInstances: result.resolvedEntities.map((e, idx) => ({
      __identifier: e.id,
      __grid: [Math.floor(e.x / tileSize), Math.floor(e.y / tileSize)],
      __pivot: e.anchor === "bottom-center" ? [0.5, 1] : e.anchor === "center" ? [0.5, 0.5] : [0, 0],
      iid: `ent_${idx}_${e.id}`,
      width: e.width,
      height: e.height,
      px: [e.x, e.y],
      fieldInstances: [
        { __identifier: "graph", __type: "String", __value: e.graph },
        { __identifier: "anchor", __type: "String", __value: e.anchor },
        ...(e.clip ? [{ __identifier: "clip", __type: "String", __value: e.clip }] : []),
        ...(e.variant ? [{ __identifier: "variant", __type: "String", __value: e.variant }] : []),
        ...(e.flipX ? [{ __identifier: "flipX", __type: "Bool", __value: true }] : []),
      ],
    })),
  });

  // タイルレイヤー（前面→背面順）
  for (let i = result.resolvedTilemaps.length - 1; i >= 0; i--) {
    const tm = result.resolvedTilemaps[i]!;
    const layerUid = uid++;
    const primaryTs = tm.cells[0]?.tileset;
    const primaryInfo = primaryTs ? tilesetUids.get(primaryTs) : undefined;
    layerDefs.push({
      identifier: tm.name,
      type: "Tiles",
      uid: layerUid,
      gridSize: tileSize,
      tilesetDefUid: primaryInfo?.uid ?? null,
    });
    layerInstances.push({
      __identifier: tm.name,
      __type: "Tiles",
      __cWid: mapCols,
      __cHei: mapRows,
      __gridSize: tileSize,
      __tilesetDefUid: primaryInfo?.uid ?? null,
      __tilesetRelPath: primaryInfo?.relPath ?? null,
      __pxTotalOffsetX: tm.offsetX,
      __pxTotalOffsetY: tm.offsetY,
      layerDefUid: layerUid,
      gridTiles: tm.cells.map((cell) => {
        const info = tilesetUids.get(cell.tileset);
        const cols = info?.cols ?? 1;
        const sx = (cell.tileIndex % cols) * tileSize;
        const sy = Math.floor(cell.tileIndex / cols) * tileSize;
        return {
          px: [cell.col * tileSize, cell.row * tileSize],
          src: [sx, sy],
          f: 0,
          t: cell.tileIndex,
          d: [cell.row * mapCols + cell.col],
          a: 1,
        };
      }),
      entityInstances: [],
    });
  }

  const ldtkObj = {
    jsonVersion: "1.5.3",
    worldLayout: "Free",
    defaultGridSize: tileSize,
    bgColor: "#181c34",
    defs: {
      layers: layerDefs,
      entities: [],
      tilesets: ldtkTilesets,
    },
    levels: [
      {
        identifier: sceneName,
        uid: uid++,
        worldX: 0,
        worldY: 0,
        pxWid: scene.canvas.width,
        pxHei: scene.canvas.height,
        layerInstances,
      },
    ],
  };

  const ldtkPath = join(outDir, `${sceneName}.ldtk`);
  writeFileSync(ldtkPath, JSON.stringify(ldtkObj, null, 2) + "\n", "utf8");
  return { ldtkPath };
}

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Tiled (.tmj) から `*.scene.px.json` を逆生成する。 */
function importFromTiled(tmjPath: string, outPath: string, tilesetMap: ReadonlyMap<string, string>): number {
  const absTmj = resolve(tmjPath);
  if (!existsSync(absTmj)) {
    process.stderr.write(`ERROR [E_IO] ${tmjPath}: Tiled ファイルが見つかりません。\n`);
    return 1;
  }
  const parsed = parseJson(readFileSync(absTmj, "utf8"));
  if (!isObj(parsed.value)) {
    process.stderr.write(`ERROR [E_SCENE] ${tmjPath}: Tiled JSON の構文が不正です。\n`);
    return 1;
  }
  const root = parsed.value;
  const tmjDir = dirname(absTmj);
  const outDir = dirname(resolve(outPath));
  const tileSize = typeof root.tilewidth === "number" ? root.tilewidth : 16;
  const mapW = typeof root.width === "number" ? root.width : 20;
  const mapH = typeof root.height === "number" ? root.height : 12;

  const tsEntries: Array<{ name: string; firstgid: number; graph: string; mode: string; char: string }> = [];
  const legendChars = ["#", "~", "=", "+", "*", "%", "@", "&", "A", "B", "C", "D"];
  const rawTilesets = Array.isArray(root.tilesets) ? root.tilesets : [];

  for (let i = 0; i < rawTilesets.length; i++) {
    const rts = rawTilesets[i];
    if (!isObj(rts)) continue;
    const firstgid = typeof rts.firstgid === "number" ? rts.firstgid : 1;
    let tsObj: JsonObject = rts;
    if (typeof rts.source === "string") {
      const fullTsj = resolve(tmjDir, rts.source);
      if (existsSync(fullTsj)) {
        const p = parseJson(readFileSync(fullTsj, "utf8"));
        if (isObj(p.value)) tsObj = p.value;
      }
    }
    const name = typeof tsObj.name === "string" ? tsObj.name : `tileset_${i}`;
    let graphPath = tilesetMap.get(name);
    let mode = "single";
    if (Array.isArray(tsObj.properties)) {
      for (const prop of tsObj.properties) {
        if (!isObj(prop)) continue;
        if (prop.name === "pxgraph" && typeof prop.value === "string" && !graphPath) {
          graphPath = prop.value;
        }
        if (prop.name === "mode" && typeof prop.value === "string") {
          mode = prop.value;
        }
      }
    }
    if (!graphPath) {
      graphPath = `./${name}.px.json`;
    } else if (isAbsolute(graphPath)) {
      graphPath = relative(outDir, graphPath).replace(/\\/g, "/");
    }
    tsEntries.push({ name, firstgid, graph: graphPath, mode, char: legendChars[i % legendChars.length]! });
  }
  tsEntries.sort((a, b) => b.firstgid - a.firstgid);

  const tilesetsOut: Record<string, unknown> = {};
  for (const ts of tsEntries) {
    tilesetsOut[ts.name] = { graph: ts.graph, mode: ts.mode };
  }

  const tilemapsOut: unknown[] = [];
  const entitiesOut: unknown[] = [];
  const rawLayers = Array.isArray(root.layers) ? root.layers : [];

  for (let li = 0; li < rawLayers.length; li++) {
    const layer = rawLayers[li];
    if (!isObj(layer)) continue;
    if (layer.type === "tilelayer" && Array.isArray(layer.data)) {
      const lw = typeof layer.width === "number" ? layer.width : mapW;
      const lh = typeof layer.height === "number" ? layer.height : mapH;
      const legend: Record<string, string | null> = { ".": null };
      const rows: string[] = [];
      for (let r = 0; r < lh; r++) {
        let rowStr = "";
        for (let c = 0; c < lw; c++) {
          const gid = Number(layer.data[r * lw + c] ?? 0) & 0x1fffffff;
          if (gid === 0) {
            rowStr += ".";
            continue;
          }
          const matched = tsEntries.find((t) => gid >= t.firstgid);
          if (matched) {
            legend[matched.char] = matched.name;
            rowStr += matched.char;
          } else {
            rowStr += ".";
          }
        }
        rows.push(rowStr);
      }
      tilemapsOut.push({
        name: typeof layer.name === "string" ? layer.name : `layer_${li}`,
        offset: [typeof layer.offsetx === "number" ? layer.offsetx : 0, typeof layer.offsety === "number" ? layer.offsety : 0],
        z: li,
        legend,
        rows,
      });
    } else if (layer.type === "objectgroup" && Array.isArray(layer.objects)) {
      for (const obj of layer.objects) {
        if (!isObj(obj)) continue;
        const props = new Map<string, JsonValue>();
        if (Array.isArray(obj.properties)) {
          for (const pr of obj.properties) {
            if (isObj(pr) && typeof pr.name === "string" && pr.value !== undefined) props.set(pr.name, pr.value);
          }
        }
        const graph = typeof props.get("graph") === "string" ? (props.get("graph") as string) : undefined;
        if (!graph) continue;
        entitiesOut.push({
          id: typeof obj.name === "string" && obj.name ? obj.name : `entity_${entitiesOut.length}`,
          graph,
          x: typeof obj.x === "number" ? Math.round(obj.x) : 0,
          y: typeof obj.y === "number" ? Math.round(obj.y) : 0,
          anchor: typeof props.get("anchor") === "string" ? props.get("anchor") : "bottom-center",
          ...(typeof props.get("clip") === "string" ? { clip: props.get("clip") } : {}),
          ...(typeof props.get("variant") === "string" ? { variant: props.get("variant") } : {}),
          ...(props.get("flipX") === true ? { flipX: true } : {}),
        });
      }
    }
  }

  const sceneDoc = {
    version: 1,
    description: `Imported from Tiled (${basename(absTmj)})`,
    canvas: { size: [mapW * tileSize, mapH * tileSize], frames: 1, fps: 8, loop: true },
    tileSize,
    tilesets: tilesetsOut,
    tilemaps: tilemapsOut,
    entities: entitiesOut,
    lighting: { enabled: true, preset: "day" },
  };
  const jsonText = JSON.stringify(sceneDoc, null, 2) + "\n";
  const check = compileSceneText(jsonText);
  if (!check.scene) {
    process.stderr.write(`ERROR [E_SCENE] Tiled 取り込み後の検証に失敗しました:\n${formatIssues(check.issues)}\n`);
    return 1;
  }
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outPath), jsonText, "utf8");
  process.stdout.write(`Tiled マップからシーンを生成しました: ${resolve(outPath)} (${tilemapsOut.length} レイヤー, ${entitiesOut.length} エンティティ)\n`);
  return 0;
}

/** LDtk (.ldtk) から `*.scene.px.json` を逆生成する。 */
function importFromLdtk(ldtkPath: string, outPath: string, levelName: string | undefined, tilesetMap: ReadonlyMap<string, string>): number {
  const absLdtk = resolve(ldtkPath);
  if (!existsSync(absLdtk)) {
    process.stderr.write(`ERROR [E_IO] ${ldtkPath}: LDtk ファイルが見つかりません。\n`);
    return 1;
  }
  const parsed = parseJson(readFileSync(absLdtk, "utf8"));
  if (!isObj(parsed.value)) {
    process.stderr.write(`ERROR [E_SCENE] ${ldtkPath}: LDtk JSON の構文が不正です。\n`);
    return 1;
  }
  const root = parsed.value;
  const outDir = dirname(resolve(outPath));
  const tileSize = typeof root.defaultGridSize === "number" ? root.defaultGridSize : 16;

  const tsByUid = new Map<number, { name: string; graph: string; mode: string; char: string }>();
  const legendChars = ["#", "~", "=", "+", "*", "%", "@", "&"];
  const defs = isObj(root.defs) ? root.defs : {};
  const rawTilesets = Array.isArray(defs.tilesets) ? defs.tilesets : [];
  for (let i = 0; i < rawTilesets.length; i++) {
    const rts = rawTilesets[i];
    if (!isObj(rts) || typeof rts.uid !== "number") continue;
    const name = typeof rts.identifier === "string" ? rts.identifier : `tileset_${i}`;
    let graph = tilesetMap.get(name);
    let mode = "single";
    if (Array.isArray(rts.customData)) {
      for (const cd of rts.customData) {
        if (isObj(cd) && typeof cd.data === "string") {
          const inner = parseJson(cd.data);
          if (isObj(inner.value)) {
            if (typeof inner.value.pxgraph === "string" && !graph) graph = inner.value.pxgraph;
            if (typeof inner.value.mode === "string") mode = inner.value.mode;
          }
        }
      }
    }
    if (!graph) graph = `./${name}.px.json`;
    else if (isAbsolute(graph)) graph = relative(outDir, graph).replace(/\\/g, "/");
    tsByUid.set(rts.uid, { name, graph, mode, char: legendChars[i % legendChars.length]! });
  }

  const levels = Array.isArray(root.levels) ? root.levels : [];
  const level =
    (levelName ? levels.find((lv) => isObj(lv) && lv.identifier === levelName) : levels[0]) ?? levels[0];
  if (!isObj(level)) {
    process.stderr.write(`ERROR [E_SCENE] ${ldtkPath}: レベルが見つかりません。\n`);
    return 1;
  }

  const pxWid = typeof level.pxWid === "number" ? level.pxWid : 320;
  const pxHei = typeof level.pxHei === "number" ? level.pxHei : 192;
  const rawLayerInsts = Array.isArray(level.layerInstances) ? level.layerInstances : [];

  const tilesetsOut: Record<string, unknown> = {};
  for (const ts of tsByUid.values()) {
    tilesetsOut[ts.name] = { graph: ts.graph, mode: ts.mode };
  }

  const tilemapsOut: unknown[] = [];
  const entitiesOut: unknown[] = [];

  // LDtk は layerInstances が前面→背面なので逆順で背面→前面へ積む
  for (let i = rawLayerInsts.length - 1; i >= 0; i--) {
    const li = rawLayerInsts[i];
    if (!isObj(li)) continue;
    const lType = li.__type;
    if ((lType === "Tiles" || lType === "AutoLayer") && Array.isArray(li.gridTiles)) {
      const tsUid = typeof li.__tilesetDefUid === "number" ? li.__tilesetDefUid : -1;
      const ts = tsByUid.get(tsUid);
      if (!ts) continue;
      const cols = typeof li.__cWid === "number" ? li.__cWid : Math.ceil(pxWid / tileSize);
      const rowsCount = typeof li.__cHei === "number" ? li.__cHei : Math.ceil(pxHei / tileSize);
      const grid: string[][] = Array.from({ length: rowsCount }, () => Array.from({ length: cols }, () => "."));
      const gs = typeof li.__gridSize === "number" ? li.__gridSize : tileSize;
      for (const gt of li.gridTiles) {
        if (!isObj(gt) || !Array.isArray(gt.px)) continue;
        const c = Math.floor(Number(gt.px[0] ?? 0) / gs);
        const r = Math.floor(Number(gt.px[1] ?? 0) / gs);
        if (r >= 0 && r < rowsCount && c >= 0 && c < cols) {
          grid[r]![c] = ts.char;
        }
      }
      tilemapsOut.push({
        name: typeof li.__identifier === "string" ? li.__identifier : `layer_${tilemapsOut.length}`,
        offset: [typeof li.__pxTotalOffsetX === "number" ? li.__pxTotalOffsetX : 0, typeof li.__pxTotalOffsetY === "number" ? li.__pxTotalOffsetY : 0],
        z: tilemapsOut.length,
        legend: { ".": null, [ts.char]: ts.name },
        rows: grid.map((r) => r.join("")),
      });
    } else if (lType === "Entities" && Array.isArray(li.entityInstances)) {
      for (const ei of li.entityInstances) {
        if (!isObj(ei) || !Array.isArray(ei.px)) continue;
        const fields = new Map<string, JsonValue>();
        if (Array.isArray(ei.fieldInstances)) {
          for (const fi of ei.fieldInstances) {
            if (isObj(fi) && typeof fi.__identifier === "string" && fi.__value !== undefined) {
              fields.set(fi.__identifier, fi.__value);
            }
          }
        }
        const graph = typeof fields.get("graph") === "string" ? (fields.get("graph") as string) : undefined;
        if (!graph) continue;
        entitiesOut.push({
          id: typeof ei.__identifier === "string" ? ei.__identifier : `entity_${entitiesOut.length}`,
          graph,
          x: Math.round(Number(ei.px[0] ?? 0)),
          y: Math.round(Number(ei.px[1] ?? 0)),
          anchor: typeof fields.get("anchor") === "string" ? fields.get("anchor") : "bottom-center",
          ...(typeof fields.get("clip") === "string" ? { clip: fields.get("clip") } : {}),
          ...(typeof fields.get("variant") === "string" ? { variant: fields.get("variant") } : {}),
          ...(fields.get("flipX") === true ? { flipX: true } : {}),
        });
      }
    }
  }

  const sceneDoc = {
    version: 1,
    description: `Imported from LDtk (${basename(absLdtk)} / ${String(level.identifier ?? "Level_0")})`,
    canvas: { size: [pxWid, pxHei], frames: 1, fps: 8, loop: true },
    tileSize,
    tilesets: tilesetsOut,
    tilemaps: tilemapsOut,
    entities: entitiesOut,
    lighting: { enabled: true, preset: "day" },
  };
  const jsonText = JSON.stringify(sceneDoc, null, 2) + "\n";
  const check = compileSceneText(jsonText);
  if (!check.scene) {
    process.stderr.write(`ERROR [E_SCENE] LDtk 取り込み後の検証に失敗しました:\n${formatIssues(check.issues)}\n`);
    return 1;
  }
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outPath), jsonText, "utf8");
  process.stdout.write(`LDtk ワールドからシーンを生成しました: ${resolve(outPath)} (${tilemapsOut.length} レイヤー, ${entitiesOut.length} エンティティ)\n`);
  return 0;
}

export function cmdCompose(args: string[]): number {
  let file: string | undefined;
  let outDir: string | undefined;
  let outFile: string | undefined;
  let presetOverride: SceneLightingPreset | undefined;
  let lookOverride: LookPreset | undefined;
  let paletteLockOverride: string | undefined;
  let timeOfDay = false;
  let noLight = false;
  let gifScale = 2;
  let exportTiledDir: string | undefined;
  let exportLdtkDir: string | undefined;
  let fromTiled: string | undefined;
  let fromLdtk: string | undefined;
  let ldtkLevel: string | undefined;
  const tilesetMap = new Map<string, string>();
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") {
      const val = args[++i];
      outDir = val;
      outFile = val;
    } else if (a === "--preset") {
      const val = args[++i];
      if (!isSceneLightingPreset(val)) {
        process.stderr.write(`ERROR [E_CLI] --preset: 未対応の時間帯 "${String(val)}" です。\n  修正方法: ${VALID_LIGHTING_PRESETS.join(" / ")} から選ぶ。\n`);
        return 1;
      }
      presetOverride = val;
    } else if (a === "--look") {
      const val = args[++i];
      if (!isLookPreset(val)) {
        process.stderr.write(`ERROR [E_CLI] --look: 未対応のルック "${String(val)}" です。\n  修正方法: ${LOOK_PRESETS.join(" / ")} から選ぶ。\n`);
        return 1;
      }
      lookOverride = val;
    } else if (a === "--palette-lock") {
      paletteLockOverride = args[++i];
    } else if (a === "--time-of-day") {
      timeOfDay = true;
    } else if (a === "--no-light") {
      noLight = true;
    } else if (a === "--scale") {
      const n = Number(args[++i]);
      if (Number.isInteger(n) && n >= 1 && n <= 4) gifScale = n;
    } else if (a === "--export-tiled") {
      exportTiledDir = args[++i];
    } else if (a === "--export-ldtk") {
      exportLdtkDir = args[++i];
    } else if (a === "--from-tiled") {
      fromTiled = args[++i];
    } else if (a === "--from-ldtk") {
      fromLdtk = args[++i];
    } else if (a === "--level") {
      ldtkLevel = args[++i];
    } else if (a === "--tileset-map") {
      const raw = args[++i] ?? "";
      for (const pair of raw.split(",")) {
        const eq = pair.indexOf("=");
        if (eq > 0) tilesetMap.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    } else if (a === "--json") {
      asJson = true;
    } else if (!a.startsWith("-")) {
      file = a;
    } else {
      process.stderr.write(
        `ERROR [E_CLI] compose: 不明なオプション "${a}" です。\n` +
          "  修正方法: pxgraph compose <file.scene.px.json> [--out <dir>] [--preset day|sunset|twilight|midnight] [--time-of-day] [--look snes|gb|fc] [--export-tiled <dir>] [--export-ldtk <dir>]\n",
      );
      return 1;
    }
  }

  // 逆方向取り込み（Tiled .tmj / LDtk .ldtk -> *.scene.px.json）
  if (fromTiled) {
    const dest = outFile ?? join("out", `${basename(fromTiled, ".tmj")}.scene.px.json`);
    return importFromTiled(fromTiled, dest, tilesetMap);
  }
  if (fromLdtk) {
    const dest = outFile ?? join("out", `${basename(fromLdtk, ".ldtk")}.scene.px.json`);
    return importFromLdtk(fromLdtk, dest, ldtkLevel, tilesetMap);
  }

  if (!file) {
    process.stderr.write(
      "ERROR [E_CLI] compose: シーンファイル（*.scene.px.json）または --from-tiled / --from-ldtk を指定してください。\n" +
        "  修正方法: pxgraph compose examples/scenes/sanctuary-village.scene.px.json --out out/scene --time-of-day\n",
    );
    return 1;
  }
  if (!existsSync(file)) {
    process.stderr.write(`ERROR [E_IO] ${file}: シーンファイルが見つかりません。\n`);
    return 1;
  }

  const startedAt = Date.now();
  const text = readFileSync(file, "utf8");
  const compiled = compileSceneText(text);
  if (!compiled.scene) {
    process.stderr.write(formatIssues(compiled.issues) + "\n");
    return 1;
  }
  const scene = compiled.scene;
  const sceneName = stripSceneExt(file);
  const resolvedOut = resolve(outDir ?? join("out", sceneName));
  mkdirSync(resolvedOut, { recursive: true });

  const loader = makeSceneAssetLoader(file);
  const channelCache = createSceneChannelCache();
  const result = composeScene(scene, loader, {
    ...(presetOverride ? { lightingPresetOverride: presetOverride } : {}),
    ...(lookOverride ? { lookOverride } : {}),
    ...(paletteLockOverride ? { paletteLockOverride } : {}),
    ...(noLight ? { lightingEnabledOverride: false } : {}),
    channelCache,
  });

  if (result.issues.some((i) => i.severity === "error")) {
    process.stderr.write(formatIssues(result.issues) + "\n");
    return 1;
  }

  const activePreset = noLight ? "unlit" : (presetOverride ?? (scene.lighting.enabled ? scene.lighting.preset : "unlit"));
  const pngPath = join(resolvedOut, `${sceneName}.png`);
  writeFileSync(pngPath, encodePng(result.width, result.height, result.frames[0]!.rgba));

  let gifPath: string | undefined;
  if (result.frames.length > 1) {
    gifPath = join(resolvedOut, `${sceneName}.gif`);
    const gifBytes = encodeGif(
      result.frames,
      scene.canvas.fps,
      gifScale,
      scene.background,
      scene.canvas.loop,
    );
    writeFileSync(gifPath, gifBytes);
  }

  const contact = buildSceneContactSheet(result, `SCENE: ${sceneName.toUpperCase()}`, activePreset.toUpperCase());
  const contactPath = join(resolvedOut, `${sceneName}.contact.png`);
  writeFileSync(contactPath, encodePng(contact.width, contact.height, contact.rgba));

  let todPath: string | undefined;
  if (timeOfDay) {
    const todItems: Array<{ preset: SceneLightingPreset; frame: PixelBuffer }> = [];
    for (const preset of VALID_LIGHTING_PRESETS) {
      const r = composeScene(
        { ...scene, canvas: { ...scene.canvas, frames: 1 } },
        loader,
        {
          lightingPresetOverride: preset,
          lightingEnabledOverride: true,
          ...(lookOverride ? { lookOverride } : {}),
          ...(paletteLockOverride ? { paletteLockOverride } : {}),
          channelCache,
        },
      );
      todItems.push({ preset, frame: r.frames[0]! });
    }
    const todSheet = buildTimeOfDaySheet(todItems, `TIME OF DAY: ${sceneName.toUpperCase()}`);
    todPath = join(resolvedOut, `${sceneName}.tod.contact.png`);
    writeFileSync(todPath, encodePng(todSheet.width, todSheet.height, todSheet.rgba));
  }

  let tiledRes: { tmjPath: string; tsjPaths: string[] } | undefined;
  if (exportTiledDir) {
    tiledRes = exportTiledProject(scene, result, sceneName, resolve(exportTiledDir), dirname(resolve(file)));
  }

  let ldtkRes: { ldtkPath: string } | undefined;
  if (exportLdtkDir) {
    ldtkRes = exportLdtkProject(scene, result, sceneName, resolve(exportLdtkDir), dirname(resolve(file)));
  }

  const statsPath = join(resolvedOut, `${sceneName}.scene.stats.json`);
  writeFileSync(statsPath, JSON.stringify({ ...result.stats, preset: activePreset }, null, 2) + "\n", "utf8");

  if (asJson) {
    process.stdout.write(
      JSON.stringify(
        {
          ok: true,
          scene: sceneName,
          preset: activePreset,
          stats: result.stats,
          outputs: {
            png: pngPath,
            ...(gifPath ? { gif: gifPath } : {}),
            contact: contactPath,
            ...(todPath ? { timeOfDayContact: todPath } : {}),
            ...(tiledRes ? { tiled: tiledRes.tmjPath } : {}),
            ...(ldtkRes ? { ldtk: ldtkRes.ldtkPath } : {}),
            stats: statsPath,
          },
          elapsedMs: Date.now() - startedAt,
        },
        null,
        2,
      ) + "\n",
    );
  } else {
    process.stdout.write(
      `シーンを合成しました: ${sceneName} (${result.stats.width}x${result.stats.height}, ${result.stats.frames}F, タイル ${result.stats.tileCount}, エンティティ ${result.stats.entityCount}, 光源 ${result.stats.lightCount}, ${result.stats.uniqueColors} 色)\n` +
        `静止画 PNG: ${pngPath}\n` +
        (gifPath ? `アニメ GIF: ${gifPath}\n` : "") +
        `確認シート: ${contactPath}\n` +
        (todPath ? `4 時間帯比較シート: ${todPath}\n` : "") +
        (tiledRes ? `Tiled マップ: ${tiledRes.tmjPath}\n` : "") +
        (ldtkRes ? `LDtk ワールド: ${ldtkRes.ldtkPath}\n` : "") +
        `所要時間: ${Date.now() - startedAt}ms\n`,
    );
  }
  return 0;
}
