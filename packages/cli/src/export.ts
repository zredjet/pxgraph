// ゲームエンジン別書き出し（Phase 4 / Phase 10）。
// Godot 4 (SpriteFrames .tres / TileSet .tres)、TexturePacker JSON (Phaser / PixiJS)、
// Aseprite JSON、Unity URP 2D (.meta YAML + .unity.json)、RPG ツクール MZ/MV ($*.png + .rpgmaker.json)、
// 標準 sheet.json、および統合マニフェストを生成する。
// すべての出力は完全決定的（時刻・乱数を使わない）。

import {
  AUTOTILE_16_MASKS,
  AUTOTILE_47_MASKS,
  PixelBuffer,
  analyzeHd2dChannels,
  assembleRpgMakerWindowSkin,
  bakeNormalOverrideIfNeeded,
  convertToRpgFloorBlock,
  convertToRpgWallBlock,
  copyPixelMeta,
  extractHd2dChannels,
  isRpgMakerTileSize,
  pickRpgMakerThreeSteps,
  resolveRpgMakerScale,
  scalePixelBufferNearest,
  simulateRpgFloorAutotileMap,
  simulateRpgWallAutotileMap,
  type CompiledGraph,
  type Direction4,
  type EvalContext,
  type EvaluatedEvent,
  type JsonValue,
  type Rgba,
  type RpgMakerObjectAnimation,
  type RpgMakerTileSize,
  type Vec2,
} from "@pxgraph/core";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { encodeAsepriteBinary, type AsepriteExportLayer } from "./aseprite-bin";
import { SheetCanvas, THEMES, buildHd2dChannelsContactSheet, type SheetTheme } from "./contact";
import { decodePng, encodePng } from "./png";

export const EXPORT_FORMATS = ["sheet", "texturepacker", "godot", "aseprite", "aseprite-bin", "unity", "rpgmaker"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export interface ExportClipSpec {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  readonly fps: number;
  readonly loop: boolean;
  readonly frameDurations?: readonly number[];
}

export interface ExportAutotileSpec {
  readonly layout: "bitmask16" | "blob47" | "wall16";
  readonly tileSize: number;
  readonly columns: number;
  readonly rows: number;
  readonly masks: readonly number[];
  readonly cliffHeight?: number;
  readonly borderPx?: number;
}

export interface ExportNineSliceSpec {
  readonly slice: number;
  readonly borderPx: number;
  readonly rimPx: number;
  readonly width: number;
  readonly height: number;
}

export interface ExportAssetSheet {
  readonly name: string;
  readonly source: string;
  readonly png: Uint8Array;
  readonly normalPng?: Uint8Array;
  readonly emissivePng?: Uint8Array;
  readonly specularPng?: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly scale: number;
  readonly fps: number;
  /** Phase 34: 各フレームの再生時間（ms、長さ === rects.length）。省略時は fps 均等。 */
  readonly frameDurations?: readonly number[];
  readonly loop: boolean;
  readonly tile: boolean;
  /** ピクセル座標での基準点 [x, y]。 */
  readonly anchorPx: readonly [number, number];
  /** フレームごとの [x, y, w, h]（シート上）。 */
  readonly rects: readonly (readonly [number, number, number, number])[];
  /** フレームごとのフレーム名（省略時は <name>_00...）。 */
  readonly frameNames?: readonly string[];
  readonly deduped?: boolean;
  readonly clips?: readonly ExportClipSpec[];
  readonly autotile?: ExportAutotileSpec;
  readonly nineSlice?: ExportNineSliceSpec;
  /** Phase 13: `--format aseprite-bin` 用に実レイヤー（slots 等）を保持して書き出す場合のレイヤー一覧。 */
  readonly asepriteLayers?: readonly AsepriteExportLayer[];
  /** Phase 14: アニメーションフレームイベント一覧（ソケット座標付き）。 */
  readonly events?: readonly EvaluatedEvent[];
  /** Phase 14: RPG ツクール 3x4 歩行シート用の実 4 方向フレーム（down/left/right/up）。 */
  readonly rpgMakerDirFrames?: Readonly<Partial<Record<Direction4, readonly PixelBuffer[]>>>;
  /** Phase 30: RPG ツクール MZ 目標タイルサイズ（16/24/32/48、タイル時は既定 48）。 */
  readonly rpgTileSize?: RpgMakerTileSize;
  /** Phase 30: RPG ツクール書き出し時の明示整数拡大倍率（キャラ 32→64 等）。 */
  readonly rpgScale?: number;
  /** Phase 30: RPG ツクール 4 方向書き出し時に選択されたクリップ名。 */
  readonly rpgClipUsed?: string;
  /** Phase 31: `!$` オブジェクトキャラ（扉・宝箱・炎等、6px 上シフト＆茂み半透明無効）として書き出すか。 */
  readonly rpgObject?: boolean;
  /** Phase 31: `!$` オブジェクト単一方向時の行割当方式（loop=全行アニメ / step4=MZ 扉・宝箱 4 段階開閉）。 */
  readonly rpgObjectAnimation?: RpgMakerObjectAnimation;
  /** Phase 32: `draw.nineSlice` グラフから 192×192 の MZ `Window.png` を直接生成するか。 */
  readonly rpgWindow?: boolean;
  /** Phase 30: スケール・パディング適用前の生論理フレーム（output.sheet.scale / padding から独立した変換用）。 */
  readonly rawFrames?: readonly PixelBuffer[];
  /** Phase 37: RPG ツクール `$*.png` 単体キャラ書き出し時に 4ch HD-2D サイドカー（.normal/.emissive/.specular.png）を同時出力するか。 */
  readonly hd2dChannels?: boolean;
  /** Phase 39/40: グラフ単位の lintIgnore（HD-2D 4ch 監査警告の抑止用）。 */
  readonly lintIgnore?: readonly string[];
}

export interface ExportManifestEntry {
  readonly name: string;
  readonly source: string;
  readonly image: string;
  readonly normalImage?: string;
  readonly emissiveImage?: string;
  readonly specularImage?: string;
  readonly data: string;
  readonly tileset?: string;
  readonly size: readonly [number, number];
  readonly frameSize: readonly [number, number];
  readonly frames: number;
  readonly fps: number;
  readonly frameDurations?: readonly number[];
  readonly loop: boolean;
  readonly tile: boolean;
  readonly anchor: readonly [number, number];
  readonly clips?: readonly ExportClipSpec[];
  readonly autotile?: {
    readonly layout: "bitmask16" | "blob47" | "wall16";
    readonly tileSize: number;
    readonly columns: number;
    readonly rows: number;
  };
  readonly nineSlice?: ExportNineSliceSpec;
}

function godotFloat(v: number): string {
  return Number.isInteger(v) ? `${v}.0` : String(v);
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

export function defaultFrameNames(name: string, count: number): string[] {
  const digits = count >= 100 ? 3 : 2;
  return Array.from({ length: count }, (_, i) => `${name}_${String(i).padStart(digits, "0")}`);
}

/** 出力先から上位へ project.godot を探し、res:// パスを解決する。 */
export function findGodotProject(dir: string): { root: string; resDir: string } | null {
  let cur = resolve(dir);
  for (;;) {
    if (existsSync(join(cur, "project.godot"))) {
      const rel = relative(cur, resolve(dir)).split(sep).filter(Boolean).join("/");
      return { root: cur, resDir: rel ? `res://${rel}` : "res://" };
    }
    const parent = dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

function joinRes(resDir: string | null, file: string): string {
  const base = resDir ?? "res://";
  return `${base.endsWith("/") ? base : `${base}/`}${file}`;
}

/** グラフの出力ノードから到達可能な pattern.autotile / draw.nineSlice からエンジン連携メタ情報を自動検出する。 */
export function detectPixelMetadata(
  graph: CompiledGraph,
  _rawJson?: JsonValue,
): { autotile?: ExportAutotileSpec; nineSlice?: ExportNineSliceSpec } {
  const out: { autotile?: ExportAutotileSpec; nineSlice?: ExportNineSliceSpec } = {};
  const paramMap = new Map<string, number | boolean | Vec2 | Rgba>();
  for (const [k, pDef] of graph.params) {
    if (typeof pDef.value === "number" || typeof pDef.value === "boolean" || Array.isArray(pDef.value)) {
      paramMap.set(k, pDef.value);
    }
  }
  const varsMap = new Map<string, number>();
  const ctx: EvalContext = {
    t: 0,
    frame: 0,
    frames: graph.canvas.frames,
    w: graph.canvas.width,
    h: graph.canvas.height,
    params: paramMap,
    vars: varsMap,
    palette: graph.palette,
  };
  for (const vName of graph.varOrder) {
    const vDef = graph.vars.get(vName);
    if (vDef) varsMap.set(vName, vDef.eval(ctx));
  }

  // 出力ノードから逆方向 BFS で到達可能なノードのみを対象とし、未接続の死ノードによる誤上書きを防ぐ
  const reachable = new Set<string>();
  const queue: string[] = [...graph.outputs];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    const node = graph.nodes.get(id);
    if (!node) continue;
    for (const srcId of node.inputs.values()) {
      if (!reachable.has(srcId)) queue.push(srcId);
    }
    if (node.layers) {
      for (const layer of node.layers) {
        if (!reachable.has(layer.in)) queue.push(layer.in);
      }
    }
  }
  const inspectIds = reachable.size > 0 ? graph.order.filter((id) => reachable.has(id)) : [...graph.nodes.keys()];

  for (const id of inspectIds) {
    const compiled = graph.nodes.get(id);
    if (!compiled || compiled.disabled) continue;
    if (compiled.type === "pattern.autotile") {
      const layoutVal = compiled.params.get("layout")?.(ctx);
      const layout =
        layoutVal === "blob47"
          ? "blob47"
          : layoutVal === "wall16"
            ? "wall16"
            : layoutVal === "single"
              ? "single"
              : "bitmask16";
      if (layout === "bitmask16" || layout === "blob47" || layout === "wall16") {
        const tsVal = compiled.params.get("tileSize")?.(ctx);
        const tileSize = typeof tsVal === "number" ? Math.round(tsVal) : 16;
        const chVal = compiled.params.get("cliffHeight")?.(ctx);
        const cliffHeight = typeof chVal === "number" ? Math.round(chVal) : 0;
        const bpVal = compiled.params.get("borderPx")?.(ctx);
        const borderPx = typeof bpVal === "number" ? Math.round(bpVal) : 2;
        out.autotile = {
          layout,
          tileSize,
          columns: layout === "blob47" ? 12 : 4,
          rows: 4,
          masks: layout === "blob47" ? AUTOTILE_47_MASKS : AUTOTILE_16_MASKS,
          ...(cliffHeight > 0 ? { cliffHeight } : {}),
          borderPx,
        };
      }
    } else if (compiled.type === "draw.nineSlice") {
      const sliceVal = compiled.params.get("slice")?.(ctx);
      const borderVal = compiled.params.get("borderPx")?.(ctx);
      const outlineVal = compiled.params.get("outlineColor")?.(ctx);
      const innerVal = compiled.params.get("innerOutlineColor")?.(ctx);
      const slice = typeof sliceVal === "number" ? Math.round(sliceVal) : 5;
      const borderPx = typeof borderVal === "number" ? Math.round(borderVal) : 2;
      const hasOutline = Array.isArray(outlineVal) || (typeof outlineVal === "string" && outlineVal.trim().length > 0);
      const hasInnerOutline = Array.isArray(innerVal) || (typeof innerVal === "string" && innerVal.trim().length > 0);
      const rimPx = borderPx + (hasOutline ? 1 : 0) + (hasInnerOutline ? 1 : 0);
      out.nineSlice = {
        slice,
        borderPx,
        rimPx,
        width: graph.canvas.width,
        height: graph.canvas.height,
      };
    }
  }
  return out;
}

export interface ExportAuxMaps {
  readonly emissive?: string;
  readonly specular?: string;
}

/** 標準 `<name>.sheet.json` を生成する。 */
export function buildSheetJson(
  sheet: ExportAssetSheet,
  imageName: string,
  normalImageName?: string,
  auxMaps?: ExportAuxMaps,
): string {
  const obj: Record<string, unknown> = {
    name: sheet.name,
    source: sheet.source,
    image: imageName,
    ...(normalImageName ? { normalImage: normalImageName } : {}),
    ...(auxMaps?.emissive ? { emissiveImage: auxMaps.emissive } : {}),
    ...(auxMaps?.specular ? { specularImage: auxMaps.specular } : {}),
    size: [sheet.frameWidth, sheet.frameHeight],
    sheetSize: [sheet.width, sheet.height],
    frames: sheet.rects.length,
    fps: sheet.fps,
    ...(sheet.frameDurations && sheet.frameDurations.length === sheet.rects.length
      ? { frameDurations: sheet.frameDurations }
      : {}),
    loop: sheet.loop,
    tile: sheet.tile,
    anchor: [sheet.anchorPx[0], sheet.anchorPx[1]],
    scale: sheet.scale,
    ...(sheet.deduped ? { deduped: true } : {}),
    ...(sheet.clips && sheet.clips.length > 0 ? { clips: sheet.clips } : {}),
    ...(sheet.autotile
      ? {
          autotile: {
            layout: sheet.autotile.layout,
            tileSize: sheet.autotile.tileSize,
            columns: sheet.autotile.columns,
            rows: sheet.autotile.rows,
            masks: sheet.autotile.masks,
          },
        }
      : {}),
    ...(sheet.nineSlice ? { nineSlice: sheet.nineSlice } : {}),
    ...(sheet.events && sheet.events.length > 0 ? { events: sheet.events } : {}),
    rects: sheet.rects,
  };
  return JSON.stringify(obj, null, 2) + "\n";
}

/** TexturePacker JSON (Hash) — Phaser `load.atlas` / PixiJS `Assets.load` 互換。 */
export function buildTexturePackerJson(
  sheet: ExportAssetSheet,
  imageName: string,
  normalImageName?: string,
  auxMaps?: ExportAuxMaps,
): string {
  const names = sheet.frameNames ?? defaultFrameNames(sheet.name, sheet.rects.length);
  const pivotX = round4(sheet.anchorPx[0] / Math.max(1, sheet.frameWidth));
  const pivotY = round4(sheet.anchorPx[1] / Math.max(1, sheet.frameHeight));

  const framesObj: Record<string, unknown> = {};
  sheet.rects.forEach(([x, y, w, h], idx) => {
    framesObj[names[idx]!] = {
      frame: { x, y, w, h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w, h },
      sourceSize: { w, h },
      pivot: { x: pivotX, y: pivotY },
    };
  });

  const animations: Record<string, string[]> = {};
  if (sheet.clips && sheet.clips.length > 0) {
    for (const clip of sheet.clips) {
      animations[clip.name] = names.slice(clip.from, clip.to + 1);
    }
  } else {
    animations[sheet.name] = [...names];
  }

  const doc = {
    frames: framesObj,
    animations,
    meta: {
      app: "pxgraph",
      version: "1.0",
      image: imageName,
      ...(normalImageName ? { normal_map: normalImageName } : {}),
      ...(auxMaps?.emissive ? { emissive_map: auxMaps.emissive } : {}),
      ...(auxMaps?.specular ? { specular_map: auxMaps.specular } : {}),
      format: "RGBA8888",
      size: { w: sheet.width, h: sheet.height },
      scale: "1",
      pxgraph: {
        source: sheet.source,
        fps: sheet.fps,
        ...(sheet.frameDurations && sheet.frameDurations.length === sheet.rects.length
          ? { frameDurations: sheet.frameDurations }
          : {}),
        loop: sheet.loop,
        tile: sheet.tile,
        anchor: [sheet.anchorPx[0], sheet.anchorPx[1]],
        ...(sheet.autotile
          ? {
              autotile: {
                layout: sheet.autotile.layout,
                tileSize: sheet.autotile.tileSize,
                columns: sheet.autotile.columns,
                rows: sheet.autotile.rows,
              },
            }
          : {}),
        ...(sheet.nineSlice ? { nineSlice: sheet.nineSlice } : {}),
      },
    },
  };
  return JSON.stringify(doc, null, 2) + "\n";
}

/** Aseprite JSON (Hash) — Unity / Godot Aseprite Importer / Phaser 互換。 */
export function buildAsepriteJson(
  sheet: ExportAssetSheet,
  imageName: string,
  normalImageName?: string,
  auxMaps?: ExportAuxMaps,
): string {
  const names = sheet.frameNames ?? defaultFrameNames(sheet.name, sheet.rects.length);
  const frameMs = Math.max(1, Math.round(1000 / Math.max(1, sheet.fps)));

  const framesObj: Record<string, unknown> = {};
  sheet.rects.forEach(([x, y, w, h], idx) => {
    // 明示 frameDurations > クリップごとの frameDurations / fps > 既定 fps の優先順
    let dur = frameMs;
    if (sheet.frameDurations && sheet.frameDurations[idx] !== undefined) {
      dur = Math.max(1, Math.round(sheet.frameDurations[idx]!));
    } else if (sheet.clips) {
      const hit = sheet.clips.find((c) => idx >= c.from && idx <= c.to);
      if (hit) {
        const localIdx = idx - hit.from;
        if (hit.frameDurations && hit.frameDurations[localIdx] !== undefined) {
          dur = Math.max(1, Math.round(hit.frameDurations[localIdx]!));
        } else {
          dur = Math.max(1, Math.round(1000 / Math.max(1, hit.fps)));
        }
      }
    }
    framesObj[names[idx]!] = {
      frame: { x, y, w, h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w, h },
      sourceSize: { w, h },
      duration: dur,
    };
  });

  const frameTags =
    sheet.clips && sheet.clips.length > 0
      ? sheet.clips.map((c) => ({
          name: c.name,
          from: c.from,
          to: c.to,
          direction: "forward",
          ...(c.loop ? {} : { repeat: "1" }),
        }))
      : [
          {
            name: sheet.name,
            from: 0,
            to: Math.max(0, sheet.rects.length - 1),
            direction: "forward",
            ...(sheet.loop ? {} : { repeat: "1" }),
          },
        ];

  const sliceKey: Record<string, unknown> = {
    frame: 0,
    bounds: { x: 0, y: 0, w: sheet.frameWidth, h: sheet.frameHeight },
    pivot: { x: Math.round(sheet.anchorPx[0]), y: Math.round(sheet.anchorPx[1]) },
  };
  if (sheet.nineSlice) {
    const s = sheet.nineSlice.slice;
    sliceKey.center = {
      x: s,
      y: s,
      w: Math.max(1, sheet.frameWidth - s * 2),
      h: Math.max(1, sheet.frameHeight - s * 2),
    };
  }

  const doc = {
    frames: framesObj,
    meta: {
      app: "pxgraph",
      version: "1.0",
      image: imageName,
      format: "RGBA8888",
      size: { w: sheet.width, h: sheet.height },
      scale: "1",
      frameTags,
      slices: [{ name: sheet.name, color: "#5fcde4ff", keys: [sliceKey] }],
      pxgraph: {
        source: sheet.source,
        ...(normalImageName ? { normalImage: normalImageName } : {}),
        ...(auxMaps?.emissive ? { emissiveImage: auxMaps.emissive } : {}),
        ...(auxMaps?.specular ? { specularImage: auxMaps.specular } : {}),
        fps: sheet.fps,
        loop: sheet.loop,
        tile: sheet.tile,
        anchor: [sheet.anchorPx[0], sheet.anchorPx[1]],
      },
    },
  };
  return JSON.stringify(doc, null, 2) + "\n";
}

/** Godot 4 SpriteFrames (.tres) — AnimatedSprite2D へ直接ドロップ可能。法線マップ時は CanvasTexture を自動生成。 */
export function buildGodotSpriteFramesTres(
  sheet: ExportAssetSheet,
  imagePath: string,
  normalImagePath?: string,
): string {
  const extLines = [`[ext_resource type="Texture2D" path=${JSON.stringify(imagePath)} id="1_sheet"]`];
  const subs: string[] = [];
  let atlasRef = 'ExtResource("1_sheet")';

  if (normalImagePath) {
    extLines.push(`[ext_resource type="Texture2D" path=${JSON.stringify(normalImagePath)} id="2_normal"]`);
    subs.push(
      [
        `[sub_resource type="CanvasTexture" id="CanvasTexture_1"]`,
        `diffuse_texture = ExtResource("1_sheet")`,
        `normal_texture = ExtResource("2_normal")`,
        `texture_filter = 1`,
        "",
      ].join("\n"),
    );
    atlasRef = 'SubResource("CanvasTexture_1")';
  }

  const ids = sheet.rects.map((_, idx) => `AtlasTexture_${idx + 1}`);
  sheet.rects.forEach(([x, y, w, h], idx) => {
    subs.push(
      [
        `[sub_resource type="AtlasTexture" id="${ids[idx]}"]`,
        `atlas = ${atlasRef}`,
        `region = Rect2(${x}, ${y}, ${w}, ${h})`,
        "",
      ].join("\n"),
    );
  });

  const baseMs = 1000 / Math.max(1, sheet.fps);
  const makeFrameEntry = (id: string, idx: number, fpsForClip: number, clipDurMs?: number): string => {
    const durMs = clipDurMs ?? sheet.frameDurations?.[idx];
    const rel = durMs !== undefined ? round4(durMs / (1000 / Math.max(1, fpsForClip))) : 1;
    return `{\n"duration": ${godotFloat(rel)},\n"texture": SubResource("${id}")\n}`;
  };
  const animBlocks: string[] = [];
  if (sheet.clips && sheet.clips.length > 0) {
    for (const clip of sheet.clips) {
      const slice: string[] = [];
      for (let i = clip.from; i <= clip.to && i < ids.length; i++) {
        slice.push(makeFrameEntry(ids[i]!, i, clip.fps, clip.frameDurations?.[i - clip.from]));
      }
      animBlocks.push(
        `{\n"frames": [${slice.join(", ")}],\n"loop": ${clip.loop ? "true" : "false"},\n"name": &${JSON.stringify(clip.name)},\n"speed": ${godotFloat(clip.fps)}\n}`,
      );
    }
  } else {
    const frameEntries = ids.map((id, idx) =>
      sheet.frameDurations?.[idx] !== undefined
        ? `{\n"duration": ${godotFloat(round4(sheet.frameDurations[idx]! / baseMs))},\n"texture": SubResource("${id}")\n}`
        : `{\n"duration": 1.0,\n"texture": SubResource("${id}")\n}`,
    );
    animBlocks.push(
      `{\n"frames": [${frameEntries.join(", ")}],\n"loop": ${sheet.loop ? "true" : "false"},\n"name": &"default",\n"speed": ${godotFloat(sheet.fps)}\n}`,
    );
  }

  const offsetX = round4(sheet.frameWidth / 2 - sheet.anchorPx[0]);
  const offsetY = round4(sheet.frameHeight / 2 - sheet.anchorPx[1]);

  return [
    `[gd_resource type="SpriteFrames" format=3]`,
    "",
    ...extLines,
    "",
    ...subs,
    "[resource]",
    `animations = [${animBlocks.join(", ")}]`,
    `metadata/pxgraph_source = ${JSON.stringify(sheet.source)}`,
    `metadata/pxgraph_anchor = Vector2(${godotFloat(sheet.anchorPx[0])}, ${godotFloat(sheet.anchorPx[1])})`,
    `metadata/pxgraph_offset = Vector2(${godotFloat(offsetX)}, ${godotFloat(offsetY)})`,
    "",
  ].join("\n");
}

/** Godot 4 TileSet (.tres) — pattern.autotile (16/47枚) および tile: true タイル用。Terrain peering bit 付き。 */
export function buildGodotTileSetTres(
  sheet: ExportAssetSheet,
  imagePath: string,
  normalImagePath?: string,
): string {
  const auto = sheet.autotile;
  const tileSize = auto ? auto.tileSize * sheet.scale : sheet.frameWidth;
  const extLines = [`[ext_resource type="Texture2D" path=${JSON.stringify(imagePath)} id="1_tiles"]`];
  const subs: string[] = [];
  let texRef = 'ExtResource("1_tiles")';

  if (normalImagePath) {
    extLines.push(`[ext_resource type="Texture2D" path=${JSON.stringify(normalImagePath)} id="2_normal"]`);
    subs.push(
      [
        `[sub_resource type="CanvasTexture" id="CanvasTexture_1"]`,
        `diffuse_texture = ExtResource("1_tiles")`,
        `normal_texture = ExtResource("2_normal")`,
        `texture_filter = 1`,
        "",
      ].join("\n"),
    );
    texRef = 'SubResource("CanvasTexture_1")';
  }

  const atlasLines = [
    `[sub_resource type="TileSetAtlasSource" id="TileSetAtlasSource_1"]`,
    `texture = ${texRef}`,
    `texture_region_size = Vector2i(${tileSize}, ${tileSize})`,
  ];

  if (auto) {
    auto.masks.forEach((mask, idx) => {
      const col = idx % auto.columns;
      const row = Math.floor(idx / auto.columns);
      const prefix = `${col}:${row}/0`;
      atlasLines.push(`${prefix} = 0`);
      atlasLines.push(`${prefix}/terrain_set = 0`);
      atlasLines.push(`${prefix}/terrain = 0`);
      if ((mask & 1) !== 0) atlasLines.push(`${prefix}/terrains_peering_bit/top_side = 0`);
      if ((mask & 4) !== 0) atlasLines.push(`${prefix}/terrains_peering_bit/right_side = 0`);
      if ((mask & 16) !== 0) atlasLines.push(`${prefix}/terrains_peering_bit/bottom_side = 0`);
      if ((mask & 64) !== 0) atlasLines.push(`${prefix}/terrains_peering_bit/left_side = 0`);
      if (auto.layout === "blob47") {
        if ((mask & 2) !== 0) atlasLines.push(`${prefix}/terrains_peering_bit/top_right_corner = 0`);
        if ((mask & 8) !== 0) atlasLines.push(`${prefix}/terrains_peering_bit/bottom_right_corner = 0`);
        if ((mask & 32) !== 0) atlasLines.push(`${prefix}/terrains_peering_bit/bottom_left_corner = 0`);
        if ((mask & 128) !== 0) atlasLines.push(`${prefix}/terrains_peering_bit/top_left_corner = 0`);
      }
    });
  } else {
    // 通常タイル（単体または複数フレームアニメタイル）
    atlasLines.push(`0:0/0 = 0`);
    if (sheet.rects.length > 1) {
      atlasLines.push(`0:0/animation_columns = ${sheet.rects.length}`);
      atlasLines.push(`0:0/animation_speed = ${godotFloat(sheet.fps)}`);
      const baseTileMs = 1000 / Math.max(1, sheet.fps);
      for (let i = 0; i < sheet.rects.length; i++) {
        const durMs = sheet.frameDurations?.[i];
        const rel = durMs !== undefined ? round4(durMs / baseTileMs) : 1;
        atlasLines.push(`0:0/animation_frame_${i}/duration = ${godotFloat(rel)}`);
      }
    }
  }
  atlasLines.push("");
  subs.push(atlasLines.join("\n"));

  const resourceLines = [
    "[resource]",
    `tile_size = Vector2i(${tileSize}, ${tileSize})`,
    ...(auto
      ? [
          `terrain_set_0/mode = ${auto.layout === "blob47" ? 0 : 2}`,
          `terrain_set_0/terrain_0/name = ${JSON.stringify(sheet.name)}`,
          `terrain_set_0/terrain_0/color = Color(0.37, 0.80, 0.89, 1)`,
        ]
      : []),
    `sources/0 = SubResource("TileSetAtlasSource_1")`,
    "",
  ];

  return [`[gd_resource type="TileSet" format=3]`, "", ...extLines, "", ...subs, ...resourceLines].join("\n");
}

// ============================================================
// Unity URP 2D (.meta TextureImporter YAML + .unity.json) — Phase 10
// ============================================================

export function unityGuid(seed: string): string {
  return createHash("sha256").update(`pxgraph-unity-guid:v1:${seed}`).digest("hex").slice(0, 32);
}

function unityInternalId(seed: string): string {
  const buf = createHash("sha256").update(`pxgraph-unity-id:v1:${seed}`).digest();
  // 正の 63bit 整数 ID（Unity Sprite internalID 互換、完全決定的）
  const hi = (buf.readUInt32BE(0) & 0x7fffffff) >>> 0;
  const lo = buf.readUInt32BE(4) >>> 0;
  const val = (BigInt(hi) << 32n) | BigInt(lo);
  return (val === 0n ? 1n : val).toString(10);
}

export interface UnitySecondaryTex {
  readonly shaderProp: "_NormalMap" | "_EmissionMap" | "_MaskTex";
  readonly fileName: string;
  readonly guid: string;
}

/** Unity URP 2D 補助テクスチャ（Normal / Emissive / Specular）用の .meta YAML を生成する。 */
export function buildUnityAuxiliaryMeta(fileName: string, kind: "normal" | "emissive" | "specular"): string {
  const guid = unityGuid(fileName);
  const textureType = kind === "normal" ? 1 : 0;
  const sRGB = kind === "emissive" ? 1 : 0;
  return [
    "fileFormatVersion: 2",
    `guid: ${guid}`,
    "TextureImporter:",
    "  internalIDToNameTable: []",
    "  externalObjects: {}",
    "  serializedVersion: 12",
    "  mipmaps:",
    "    mipMapMode: 0",
    "    enableMipMap: 0",
    `    sRGBTexture: ${sRGB}`,
    "    linearTexture: 0",
    "    fadeOut: 0",
    "  textureShape: 1",
    "  textureSettings:",
    "    serializedVersion: 2",
    "    filterMode: 0",
    "    aniso: 0",
    "    mipBias: 0",
    "    wrapU: 1",
    "    wrapV: 1",
    "    wrapW: 1",
    "  textureCompression: 0",
    "  compressionQuality: 50",
    "  crunchedCompression: 0",
    `  textureType: ${textureType}`,
    "  alphaIsTransparency: 1",
    "  userData: generated by pxgraph",
    "",
  ].join("\n");
}

/** Unity URP 2D Sprite Sheet 用の `.png.meta` YAML を生成する（Point フィルタ / 無圧縮 / Multiple / Secondary Textures）。 */
export function buildUnityTextureMeta(
  sheet: ExportAssetSheet,
  imageName: string,
  secondaryTextures: readonly UnitySecondaryTex[] = [],
): string {
  const guid = unityGuid(imageName);
  const names = sheet.frameNames ?? defaultFrameNames(sheet.name, sheet.rects.length);
  const ppu = sheet.autotile ? sheet.autotile.tileSize * sheet.scale : sheet.frameWidth <= 32 ? 16 : 32;
  const pivotX = round4(sheet.anchorPx[0] / Math.max(1, sheet.frameWidth));
  // Unity は下端が Y=0（Y-up）
  const pivotY = round4(1 - sheet.anchorPx[1] / Math.max(1, sheet.frameHeight));
  const b = sheet.nineSlice ? sheet.nineSlice.slice * sheet.scale : 0;

  const idTableLines: string[] = [];
  const spriteBlocks: string[] = [];

  sheet.rects.forEach(([x, y, w, h], idx) => {
    const spName = names[idx]!;
    const internalId = unityInternalId(`${imageName}:${spName}:${idx}`);
    const spriteId = unityGuid(`${imageName}:sprite:${spName}:${idx}`);
    const unityY = Math.max(0, sheet.height - (y + h));
    idTableLines.push(`  - first:`, `      213: ${internalId}`, `    second: ${spName}`);
    spriteBlocks.push(
      [
        "    - serializedVersion: 2",
        `      name: ${spName}`,
        "      rect:",
        "        serializedVersion: 2",
        `        x: ${x}`,
        `        y: ${unityY}`,
        `        width: ${w}`,
        `        height: ${h}`,
        "      alignment: 9",
        `      pivot: {x: ${pivotX}, y: ${pivotY}}`,
        `      border: {x: ${b}, y: ${b}, z: ${b}, w: ${b}}`,
        "      outline: []",
        "      physicsShape: []",
        "      tessellationDetail: 0",
        "      bones: []",
        `      spriteID: ${spriteId}`,
        `      internalID: ${internalId}`,
        "      vertices: []",
        "      indices: ",
        "      edges: []",
        "      weights: []",
      ].join("\n"),
    );
  });

  const secondaryLines =
    secondaryTextures.length === 0
      ? ["    secondaryTextures: []"]
      : [
          "    secondaryTextures:",
          ...secondaryTextures.flatMap((st) => [
            `    - name: ${st.shaderProp}`,
            `      texture: {fileID: 2800000, guid: ${st.guid}, type: 3}`,
          ]),
        ];

  return [
    "fileFormatVersion: 2",
    `guid: ${guid}`,
    "TextureImporter:",
    idTableLines.length > 0 ? "  internalIDToNameTable:" : "  internalIDToNameTable: []",
    ...idTableLines,
    "  externalObjects: {}",
    "  serializedVersion: 12",
    "  mipmaps:",
    "    mipMapMode: 0",
    "    enableMipMap: 0",
    "    sRGBTexture: 1",
    "    linearTexture: 0",
    "    fadeOut: 0",
    "  textureShape: 1",
    "  textureSettings:",
    "    serializedVersion: 2",
    "    filterMode: 0",
    "    aniso: 0",
    "    mipBias: 0",
    `    wrapU: ${sheet.tile ? 0 : 1}`,
    `    wrapV: ${sheet.tile ? 0 : 1}`,
    "    wrapW: 1",
    "  textureCompression: 0",
    "  compressionQuality: 50",
    "  crunchedCompression: 0",
    "  spriteMode: 2",
    `  spritePixelsPerUnit: ${ppu}`,
    "  spriteBorder: {x: 0, y: 0, z: 0, w: 0}",
    "  spritePivot: {x: 0.5, y: 0.5}",
    "  spriteMeshType: 0",
    "  alphaIsTransparency: 1",
    "  textureType: 8",
    "  spriteSheet:",
    "    serializedVersion: 2",
    "    sprites:",
    ...spriteBlocks,
    ...secondaryLines,
    "  userData: generated by pxgraph (URP 2D Point/Uncompressed)",
    "",
  ].join("\n");
}

/** Unity URP 2D 向け補助メタデータ（`<name>.unity.json`）を生成する。 */
export function buildUnityJson(
  sheet: ExportAssetSheet,
  imageName: string,
  secondaryTextures: readonly UnitySecondaryTex[] = [],
): string {
  const names = sheet.frameNames ?? defaultFrameNames(sheet.name, sheet.rects.length);
  const ppu = sheet.autotile ? sheet.autotile.tileSize * sheet.scale : sheet.frameWidth <= 32 ? 16 : 32;
  const pivotX = round4(sheet.anchorPx[0] / Math.max(1, sheet.frameWidth));
  const pivotY = round4(1 - sheet.anchorPx[1] / Math.max(1, sheet.frameHeight));

  const doc = {
    version: 1,
    generator: "pxgraph",
    pipeline: "Unity URP 2D",
    name: sheet.name,
    source: sheet.source,
    image: imageName,
    guid: unityGuid(imageName),
    pixelsPerUnit: ppu,
    filterMode: "Point",
    compression: "None",
    sheetSize: [sheet.width, sheet.height],
    frameSize: [sheet.frameWidth, sheet.frameHeight],
    pivot: [pivotX, pivotY],
    fps: sheet.fps,
    loop: sheet.loop,
    tile: sheet.tile,
    secondaryTextures: secondaryTextures.map((s) => ({
      name: s.shaderProp,
      file: s.fileName,
      guid: s.guid,
    })),
    sprites: sheet.rects.map(([x, y, w, h], idx) => ({
      name: names[idx]!,
      rect: { x, y: Math.max(0, sheet.height - (y + h)), width: w, height: h },
      pivot: { x: pivotX, y: pivotY },
    })),
    ...(sheet.clips && sheet.clips.length > 0 ? { clips: sheet.clips } : {}),
    ...(sheet.autotile
      ? {
          autotile: {
            layout: sheet.autotile.layout,
            tileSize: sheet.autotile.tileSize,
            columns: sheet.autotile.columns,
            rows: sheet.autotile.rows,
          },
        }
      : {}),
    ...(sheet.nineSlice ? { nineSlice: sheet.nineSlice } : {}),
    ...(sheet.events && sheet.events.length > 0 ? { events: sheet.events } : {}),
  };
  return JSON.stringify(doc, null, 2) + "\n";
}

// ============================================================
// RPG ツクール MZ / MV ネイティブ書き出し ($*.png + .rpgmaker.json) — Phase 10
// ============================================================

function blitRectFromRgba(
  srcRgba: Uint8Array,
  srcW: number,
  sx: number,
  sy: number,
  w: number,
  h: number,
  dstRgba: Uint8Array,
  dstW: number,
  dx: number,
  dy: number,
  flipX: boolean,
): void {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const rx = flipX ? w - 1 - x : x;
      const sp = ((sy + y) * srcW + (sx + rx)) * 4;
      const dp = ((dy + y) * dstW + (dx + x)) * 4;
      dstRgba[dp] = srcRgba[sp] ?? 0;
      dstRgba[dp + 1] = srcRgba[sp + 1] ?? 0;
      dstRgba[dp + 2] = srcRgba[sp + 2] ?? 0;
      dstRgba[dp + 3] = srcRgba[sp + 3] ?? 0;
    }
  }
}

function blitBufferToPixelBuffer(
  src: PixelBuffer,
  sx: number,
  sy: number,
  w: number,
  h: number,
  dst: PixelBuffer,
  dx: number,
  dy: number,
  flipX: boolean,
): void {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const rx = flipX ? w - 1 - x : x;
      const si = (sy + y) * src.width + (sx + rx);
      const di = (dy + y) * dst.width + (dx + x);
      const sp = si * 4;
      const dp = di * 4;
      dst.rgba[dp] = src.rgba[sp] ?? 0;
      dst.rgba[dp + 1] = src.rgba[sp + 1] ?? 0;
      dst.rgba[dp + 2] = src.rgba[sp + 2] ?? 0;
      dst.rgba[dp + 3] = src.rgba[sp + 3] ?? 0;
      copyPixelMeta(src, si, dst, di, flipX);
    }
  }
}

function buildHd2dSidecarExtraFiles(
  pngName: string,
  buf: PixelBuffer,
  options?: { readonly noContact?: boolean; readonly lintIgnore?: readonly string[] },
): {
  extraFiles: Array<{ readonly name: string; readonly bytes: Uint8Array; readonly role: "sidecar" | "contact" }>;
  hd2dChannels: { normal: string; emissive: string; specular: string };
  hd2dContactName?: string;
  auditWarnings: string[];
  hasEmissivePixels: boolean;
} {
  const ch = extractHd2dChannels(buf);
  const audit = analyzeHd2dChannels(buf, ch.normal, ch.emissive, ch.specular, {
    ...(options?.lintIgnore ? { lintIgnore: options.lintIgnore } : {}),
  });
  const normalName = pngName.replace(/\.png$/i, ".normal.png");
  const emissiveName = pngName.replace(/\.png$/i, ".emissive.png");
  const specularName = pngName.replace(/\.png$/i, ".specular.png");
  const extraFiles: Array<{ readonly name: string; readonly bytes: Uint8Array; readonly role: "sidecar" | "contact" }> = [
    { name: normalName, bytes: encodePng(ch.normal.width, ch.normal.height, ch.normal.rgba), role: "sidecar" },
    { name: emissiveName, bytes: encodePng(ch.emissive.width, ch.emissive.height, ch.emissive.rgba), role: "sidecar" },
    { name: specularName, bytes: encodePng(ch.specular.width, ch.specular.height, ch.specular.rgba), role: "sidecar" },
  ];
  let hd2dContactName: string | undefined;
  if (!options?.noContact) {
    hd2dContactName = pngName.replace(/\.png$/i, ".hd2d.contact.png");
    const { sheet: hd2dSheet } = buildHd2dChannelsContactSheet(buf, ch, pngName, "dark", audit);
    extraFiles.push({
      name: hd2dContactName,
      bytes: encodePng(hd2dSheet.width, hd2dSheet.height, hd2dSheet.rgba),
      role: "contact",
    });
  }
  return {
    extraFiles,
    hd2dChannels: { normal: normalName, emissive: emissiveName, specular: specularName },
    ...(hd2dContactName ? { hd2dContactName } : {}),
    auditWarnings: audit.warnings.map((w) => `${w.code}: ${w.message}`),
    hasEmissivePixels: audit.emissivePixels > 0,
  };
}

function pickThreeStepIndices(from: number, to: number): [number, number, number] {
  const len = Math.max(1, to - from + 1);
  const [a, b, c] = pickRpgMakerThreeSteps(len);
  return [from + a, from + b, from + c];
}

export interface RpgMakerExportBundle {
  readonly pngName: string;
  readonly pngBytes: Uint8Array;
  readonly jsonName: string;
  readonly jsonText: string;
  readonly width: number;
  readonly height: number;
  readonly cellSize: readonly [number, number];
  readonly frames: number;
  readonly warnings: readonly string[];
  readonly extraFiles?: ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array; readonly role?: "sidecar" | "contact" }>;
  readonly hasEmissivePixels?: boolean;
}

function cropFirstFrame(sheet: ExportAssetSheet): { buf: PixelBuffer; isRaw: boolean } {
  if (sheet.rawFrames && sheet.rawFrames.length > 0) {
    return { buf: sheet.rawFrames[0]!, isRaw: true };
  }
  const decoded = decodePng(sheet.png);
  const rect = sheet.rects[0];
  if (rect && (rect[0] !== 0 || rect[1] !== 0 || rect[2] !== decoded.width || rect[3] !== decoded.height)) {
    const [rx, ry, rw, rh] = rect;
    const cropped = new PixelBuffer(rw, rh);
    blitRectFromRgba(decoded.rgba, decoded.width, rx, ry, rw, rh, cropped.rgba, rw, 0, 0, false);
    return { buf: cropped, isRaw: false };
  }
  const full = new PixelBuffer(decoded.width, decoded.height);
  full.rgba.set(decoded.rgba);
  return { buf: full, isRaw: false };
}

function buildSingleAutotileSimPng(
  block: PixelBuffer,
  simBuf: PixelBuffer,
  title: string,
  tileSize: number,
  seamIssues: number,
  themeName: SheetTheme,
): Uint8Array {
  const theme = THEMES[themeName];
  const pad = 12;
  const gap = 14;
  const headerH = 30;
  const maxDim = Math.max(simBuf.width, simBuf.height);
  const simDiv = maxDim > 336 ? Math.ceil(maxDim / 336) : 1;
  const viewSim =
    simDiv > 1
      ? (() => {
          const w = Math.max(1, Math.floor(simBuf.width / simDiv));
          const h = Math.max(1, Math.floor(simBuf.height / simDiv));
          const out = new PixelBuffer(w, h);
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const sp = (Math.min(simBuf.height - 1, y * simDiv) * simBuf.width + Math.min(simBuf.width - 1, x * simDiv)) * 4;
              const dp = (y * w + x) * 4;
              out.rgba[dp] = simBuf.rgba[sp]!;
              out.rgba[dp + 1] = simBuf.rgba[sp + 1]!;
              out.rgba[dp + 2] = simBuf.rgba[sp + 2]!;
              out.rgba[dp + 3] = simBuf.rgba[sp + 3]!;
            }
          }
          return out;
        })()
      : simBuf;

  const totalW = Math.max(360, pad * 2 + block.width + gap + viewSim.width);
  const totalH = pad * 2 + headerH + 14 + Math.max(block.height, viewSim.height);
  const sc = new SheetCanvas(totalW, totalH, theme.bg);
  sc.drawText(pad, pad, `${title.toUpperCase()}  MZ ${tileSize}PX`, theme.text, 2);
  sc.drawText(pad, pad + 18, `BLOCK:${block.width}X${block.height}  SEAM:${seamIssues}`, theme.subText, 1);

  const rowY = pad + headerH;
  sc.drawText(pad, rowY, "1. MZ AUTOTILE BLOCK", theme.subText, 1);
  sc.fillChecker(pad, rowY + 12, block.width, block.height, 8, theme.checkerA, theme.checkerB);
  sc.blitScaled(block, pad, rowY + 12, 1);
  sc.strokeRect(pad, rowY + 12, block.width, block.height, theme.border);

  const simX = pad + block.width + gap;
  sc.drawText(simX, rowY, `2. MZ MAP SIMULATION${simDiv > 1 ? ` (1/${simDiv}X)` : ""}`, theme.subText, 1);
  sc.fillChecker(simX, rowY + 12, viewSim.width, viewSim.height, 8, theme.checkerA, theme.checkerB);
  sc.blitScaled(viewSim, simX, rowY + 12, 1);
  sc.strokeRect(simX, rowY + 12, viewSim.width, viewSim.height, theme.border);
  return encodePng(totalW, totalH, sc.rgba);
}

/** RPG ツクール MZ/MV 向けに `$<name>.png`（3x4 歩行チップ）または MZ オートタイルブロック/タイル/ピクチャ PNG＋メタ JSON を構築する。 */
export function buildRpgMakerBundle(
  sheet: ExportAssetSheet,
  options?: { readonly noContact?: boolean },
): RpgMakerExportBundle {
  const hasDirFrames =
    sheet.rpgMakerDirFrames !== undefined &&
    Object.values(sheet.rpgMakerDirFrames).some((list) => list !== undefined && list.length > 0);
  const effectiveRpgObject = Boolean(sheet.rpgObject) || sheet.rpgObjectAnimation !== undefined;
  const isCharacter =
    !sheet.rpgWindow &&
    !sheet.tile &&
    !sheet.autotile &&
    !sheet.nineSlice &&
    (sheet.rects.length > 1 || hasDirFrames || effectiveRpgObject);
  const cleanCharBase = sheet.name.replace(/^[!$]+/, "");
  const charPrefix = effectiveRpgObject ? "!$" : "$";
  const jsonName = `${sheet.name}.rpgmaker.json`;
  const warnings: string[] = [];

  if (sheet.hd2dChannels && !isCharacter) {
    throw new Error(
      `buildRpgMakerBundle ("${sheet.name}"): hd2dChannels: true は単体キャラクター（$*.png / !$*.png）書き出し専用です。タイルセットや Window 等には対応コマンド（rpgmaker-tiles / rpgmaker-battleback 等）を使用してください。`,
    );
  }
  if (sheet.rpgWindow) {
    if (effectiveRpgObject) {
      warnings.push("rpgWindow 指定時は Window.png 変換を優先するため rpgObject 指定を無視しました。");
    }
    if (sheet.rects.length > 1) {
      warnings.push(
        `rpgWindow 変換では複数フレーム/クリップ（${sheet.rects.length} フレーム）の先頭フレーム（frame 0）のみを使用して Window.png を生成しました。`,
      );
    }
    if (sheet.rpgScale !== undefined && (!Number.isInteger(sheet.rpgScale) || sheet.rpgScale < 1 || sheet.rpgScale > 8)) {
      throw new Error(`rpgWindow 指定時の rpgScale (${sheet.rpgScale}) は 1〜8 の整数を指定してください。`);
    }
    const { buf: srcBuf, isRaw } = cropFirstFrame(sheet);
    const metaMul = isRaw ? 1 : Math.max(1, sheet.scale);
    const frameScale = sheet.rpgScale !== undefined ? sheet.rpgScale : undefined;
    const winRes = assembleRpgMakerWindowSkin({
      frameBuffer: srcBuf,
      ...(sheet.nineSlice
        ? {
            frameSlice: sheet.nineSlice.slice * metaMul,
            frameRimPx: Math.min(sheet.nineSlice.slice * metaMul, sheet.nineSlice.rimPx * metaMul),
          }
        : {}),
      ...(frameScale !== undefined ? { frameScale } : {}),
    });
    warnings.push(...winRes.warnings);
    const pngName = `${sheet.name}.png`;
    const pngBytes = encodePng(winRes.buffer.width, winRes.buffer.height, winRes.buffer.rgba);
    const doc = {
      version: 1,
      generator: "pxgraph",
      engine: "RPG Maker MZ",
      kind: "windowskin",
      folder: "img/system/",
      file: pngName,
      size: [winRes.buffer.width, winRes.buffer.height],
      theme: winRes.theme,
      pixelScale: winRes.pixelScale,
      normalTextContrast: winRes.normalTextContrast,
      textColors: winRes.textColors,
      ...(warnings.length > 0 ? { warnings } : {}),
      note: `RPG ツクール MZ の img/system/Window.png 規格（192x192）へ変換しました。MZ プロジェクトで使用する際は img/system/Window.png へリネーム配置するか、\`pxgraph rpgmaker-window --name Window\` を使用してください。`,
    };
    return {
      pngName,
      pngBytes,
      jsonName,
      jsonText: JSON.stringify(doc, null, 2) + "\n",
      width: winRes.buffer.width,
      height: winRes.buffer.height,
      cellSize: [winRes.buffer.width, winRes.buffer.height],
      frames: 1,
      warnings,
    };
  }

  if (effectiveRpgObject && !isCharacter) {
    warnings.push(
      `--rpg-object / rpgObject はキャラクター・オブジェクト用オプションのため、タイル／UI 素材（${sheet.name}）では無視されました。`,
    );
  }

  if (isCharacter) {
    if (!cleanCharBase) {
      throw new Error(`キャラクター名 "${sheet.name}" がプレフィックス（! / $）のみのため出力ファイル名を決定できません。`);
    }
    const maxSheetDim = 8192;

    // Phase 14 / 30 / 31: 実 4 方向フレーム（directions）が渡された場合
    if (hasDirFrames && sheet.rpgMakerDirFrames) {
      const dirOrder: readonly Direction4[] = ["down", "left", "right", "up"];
      const dirs = sheet.rpgMakerDirFrames;
      const missingDirs = dirOrder.filter((d) => !dirs[d] || dirs[d]!.length === 0);
      const isNative4Dir = missingDirs.length === 0;
      const isStep4 = effectiveRpgObject && sheet.rpgObjectAnimation === "step4";
      if (!isStep4 && !isNative4Dir) {
        warnings.push(
          `4 方向のうち未定義の向き（${missingDirs.join(", ")}）があるため、他方向${effectiveRpgObject ? "" : "または左右反転"}で補完しました（native4Dir=false）。`,
        );
      }

      const firstNonEmpty = dirOrder.map((d) => dirs[d]).find((l) => l && l.length > 0)!;
      const sampleFrame = firstNonEmpty[0]!;
      const rawW = sampleFrame.width;
      const rawH = sampleFrame.height;

      let frameScale = Math.max(1, sheet.scale);
      if (sheet.rpgScale !== undefined) {
        if (!Number.isInteger(sheet.rpgScale) || sheet.rpgScale < 1 || sheet.rpgScale > 16) {
          throw new Error(`rpgScale (${sheet.rpgScale}) は 1〜16 の整数を指定してください。`);
        }
        frameScale = sheet.rpgScale;
      } else if (sheet.rpgTileSize) {
        const baseUnit = Math.min(rawW, rawH);
        if (baseUnit > 0 && sheet.rpgTileSize % baseUnit === 0) {
          frameScale = sheet.rpgTileSize / baseUnit;
        } else {
          warnings.push(
            `キャラクターサイズ ${rawW}x${rawH} は目標タイルサイズ ${sheet.rpgTileSize}px の整数約数ではないため、ミクセル防止のため ${frameScale}x（${rawW * frameScale}x${rawH * frameScale}）を維持しました。拡大したい場合は scale を明示指定してください。`,
          );
        }
      }

      const cellW = rawW * frameScale;
      const cellH = rawH * frameScale;
      const outW = cellW * 3;
      const outH = cellH * 4;
      if (outW > maxSheetDim || outH > maxSheetDim) {
        throw new Error(`出力シート寸法（${outW}x${outH}）が上限（${maxSheetDim}px）を超えています。scale / rpgScale を見直してください。`);
      }
      const outBuf = new PixelBuffer(outW, outH);
      const rowSummary: Array<{ row: number; direction: string; frames: number[]; flipX: boolean }> = [];

      if (isStep4) {
        const stepSrc = dirs.down && dirs.down.length > 0 ? dirs.down : firstNonEmpty;
        if (stepSrc.length < 4) {
          warnings.push(`step4 モード（扉・宝箱の 4 段階開閉）に対しフレーム数が ${stepSrc.length} 枚のため、端フレームを補完しました。`);
        }
        dirOrder.forEach((dir, rowIdx) => {
          const idx = stepSrc.length <= 1 ? 0 : Math.min(stepSrc.length - 1, Math.round((rowIdx * (stepSrc.length - 1)) / 3));
          const tri: [number, number, number] = [idx, idx, idx];
          rowSummary.push({ row: rowIdx, direction: dir, frames: [...tri], flipX: false });
          const rawFb = stepSrc[idx] ?? stepSrc[0];
          if (!rawFb) return;
          const prepared = sheet.hd2dChannels ? bakeNormalOverrideIfNeeded(rawFb) : rawFb;
          const fb = frameScale > 1 ? scalePixelBufferNearest(prepared, frameScale) : prepared;
          const copyW = Math.min(cellW, fb.width);
          const copyH = Math.min(cellH, fb.height);
          const ox = Math.floor((cellW - copyW) / 2);
          const oy = cellH - copyH;
          for (let colIdx = 0; colIdx < 3; colIdx++) {
            blitBufferToPixelBuffer(fb, 0, 0, copyW, copyH, outBuf, colIdx * cellW + ox, rowIdx * cellH + oy, false);
          }
        });
      } else {
        const allowMirror = !effectiveRpgObject;
        dirOrder.forEach((dir, rowIdx) => {
          let list = dirs[dir];
          let flipX = false;
          if (!list || list.length === 0) {
            if (dir === "left" && dirs.right && dirs.right.length > 0) {
              list = dirs.right;
              flipX = allowMirror;
            } else if (dir === "right" && dirs.left && dirs.left.length > 0) {
              list = dirs.left;
              flipX = allowMirror;
            } else {
              list = dirs.down && dirs.down.length > 0 ? dirs.down : firstNonEmpty;
            }
          }
          const tri = pickThreeStepIndices(0, Math.max(0, list.length - 1));
          rowSummary.push({ row: rowIdx, direction: dir, frames: [...tri], flipX });
          tri.forEach((frameIdx, colIdx) => {
            const rawFb = list[frameIdx] ?? list[0];
            if (!rawFb) return;
            const prepared = sheet.hd2dChannels ? bakeNormalOverrideIfNeeded(rawFb) : rawFb;
            const fb = frameScale > 1 ? scalePixelBufferNearest(prepared, frameScale) : prepared;
            const copyW = Math.min(cellW, fb.width);
            const copyH = Math.min(cellH, fb.height);
            const ox = Math.floor((cellW - copyW) / 2);
            const oy = cellH - copyH;
            blitBufferToPixelBuffer(fb, 0, 0, copyW, copyH, outBuf, colIdx * cellW + ox, rowIdx * cellH + oy, flipX);
          });
        });
      }

      const pngName = `${charPrefix}${cleanCharBase}.png`;
      const pngBytes = encodePng(outW, outH, outBuf.rgba);
      const sidecars = sheet.hd2dChannels
        ? buildHd2dSidecarExtraFiles(pngName, outBuf, {
            noContact: options?.noContact,
            ...(sheet.lintIgnore ? { lintIgnore: sheet.lintIgnore } : {}),
          })
        : undefined;
      if (sidecars) warnings.push(...sidecars.auditWarnings);
      const doc = {
        version: 1,
        generator: "pxgraph",
        engine: "RPG Maker MZ / MV",
        kind: "character",
        native4Dir: isStep4 ? false : isNative4Dir,
        ...(effectiveRpgObject ? { objectCharacter: true, ...(sheet.rpgObjectAnimation ? { objectAnimation: sheet.rpgObjectAnimation } : {}) } : {}),
        ...(sheet.rpgClipUsed ? { clipUsed: sheet.rpgClipUsed } : {}),
        folder: "img/characters/",
        file: pngName,
        ...(sidecars
          ? {
              hd2dChannels: sidecars.hd2dChannels,
              ...(sidecars.hd2dContactName ? { hd2dContact: sidecars.hd2dContactName } : {}),
            }
          : {}),
        singleCharacterPrefix: true,
        grid: [3, 4],
        sheetSize: [outW, outH],
        cellSize: [cellW, cellH],
        scale: frameScale,
        walkPattern: [0, 1, 2, 1],
        rows: rowSummary,
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(sheet.events && sheet.events.length > 0 ? { events: sheet.events } : {}),
        note: effectiveRpgObject
          ? "ファイル先頭の '!$' により RPG ツクール MZ/MV が 3x4 単体オブジェクト（6px 上シフト無効・茂み半透明無効）として自動認識します。"
          : isNative4Dir
            ? "4 方向ネイティブ描画フレームから RPG ツクール MZ/MV 用 3x4 歩行キャラクターシートを直接生成しました。"
            : "一部未定義の向きを補完して RPG ツクール MZ/MV 用 3x4 歩行キャラクターシートを生成しました。",
      };
      return {
        pngName,
        pngBytes,
        jsonName,
        jsonText: JSON.stringify(doc, null, 2) + "\n",
        width: outW,
        height: outH,
        cellSize: [cellW, cellH],
        frames: 12,
        warnings,
        ...(sidecars ? { extraFiles: sidecars.extraFiles, hasEmissivePixels: sidecars.hasEmissivePixels } : {}),
      };
    }

    // 1 方向キャラ／!$ オブジェクト: rawFrames が揃っていれば output.sheet.scale / paddingPx から独立した論理フレームから変換
    const useRawFrames = Boolean(sheet.rawFrames && sheet.rawFrames.length === sheet.rects.length && sheet.rawFrames.length > 0);
    if (sheet.hd2dChannels && !useRawFrames) {
      throw new Error(
        `buildRpgMakerBundle ("${sheet.name}"): hd2dChannels: true には rawFrames（normal/emissive/specular メタデータ付き論理フレーム）が必要です。`,
      );
    }
    const rawCellW = useRawFrames ? sheet.rawFrames![0]!.width : sheet.frameWidth;
    const rawCellH = useRawFrames ? sheet.rawFrames![0]!.height : sheet.frameHeight;
    let totalScale = useRawFrames ? Math.max(1, sheet.scale) : 1;
    if (sheet.rpgScale !== undefined) {
      if (!Number.isInteger(sheet.rpgScale) || sheet.rpgScale < 1 || sheet.rpgScale > 16) {
        throw new Error(`rpgScale (${sheet.rpgScale}) は 1〜16 の整数を指定してください。`);
      }
      totalScale = sheet.rpgScale;
    } else if (sheet.rpgTileSize) {
      const baseUnit = Math.min(rawCellW, rawCellH);
      if (baseUnit > 0 && sheet.rpgTileSize % baseUnit === 0) {
        totalScale = sheet.rpgTileSize / baseUnit;
      } else {
        warnings.push(
          `キャラクターセルサイズ ${rawCellW}x${rawCellH} は目標タイルサイズ ${sheet.rpgTileSize}px の整数約数ではないため、ミクセル防止のため ${totalScale}x（${rawCellW * totalScale}x${rawCellH * totalScale}）を維持しました。`,
        );
      }
    }
    const cellW = rawCellW * totalScale;
    const cellH = rawCellH * totalScale;
    const outW = cellW * 3;
    const outH = cellH * 4;
    if (outW > maxSheetDim || outH > maxSheetDim) {
      throw new Error(`出力シート寸法（${outW}x${outH}）が上限（${maxSheetDim}px）を超えています。scale / rpgScale を見直してください。`);
    }
    const outBuf = new PixelBuffer(outW, outH);
    const decoded = useRawFrames ? null : decodePng(sheet.png);

    const blitSourceFrame = (frameIdx: number, colIdx: number, rowIdx: number, flipX: boolean): void => {
      if (useRawFrames) {
        const rawFb = sheet.rawFrames![frameIdx] ?? sheet.rawFrames![0];
        if (!rawFb) return;
        const prepared = sheet.hd2dChannels ? bakeNormalOverrideIfNeeded(rawFb) : rawFb;
        const fb = totalScale > 1 ? scalePixelBufferNearest(prepared, totalScale) : prepared;
        const copyW = Math.min(cellW, fb.width);
        const copyH = Math.min(cellH, fb.height);
        const ox = Math.floor((cellW - copyW) / 2);
        const oy = cellH - copyH;
        blitBufferToPixelBuffer(fb, 0, 0, copyW, copyH, outBuf, colIdx * cellW + ox, rowIdx * cellH + oy, flipX);
        return;
      }
      const rect = sheet.rects[frameIdx] ?? sheet.rects[0];
      if (!rect || !decoded) return;
      const [rx, ry, rw, rh] = rect;
      if (totalScale > 1) {
        const tmp = new PixelBuffer(rw, rh);
        blitRectFromRgba(decoded.rgba, decoded.width, rx, ry, rw, rh, tmp.rgba, rw, 0, 0, flipX);
        const scaled = scalePixelBufferNearest(tmp, totalScale);
        const copyW = Math.min(cellW, scaled.width);
        const copyH = Math.min(cellH, scaled.height);
        const ox = Math.floor((cellW - copyW) / 2);
        const oy = cellH - copyH;
        blitRectFromRgba(scaled.rgba, scaled.width, 0, 0, copyW, copyH, outBuf.rgba, outW, colIdx * cellW + ox, rowIdx * cellH + oy, false);
      } else {
        const copyW = Math.min(cellW, rw);
        const copyH = Math.min(cellH, rh);
        const ox = Math.floor((cellW - copyW) / 2);
        const oy = cellH - copyH;
        blitRectFromRgba(decoded.rgba, decoded.width, rx, ry, copyW, copyH, outBuf.rgba, outW, colIdx * cellW + ox, rowIdx * cellH + oy, flipX);
      }
    };

    const findClip = (patterns: readonly string[]): ExportClipSpec | undefined => {
      if (!sheet.clips) return undefined;
      for (const pat of patterns) {
        const hit = sheet.clips.find((c) => c.name.toLowerCase().includes(pat));
        if (hit) return hit;
      }
      return undefined;
    };

    const downClip = findClip(["walk_down", "down", "idle_down", "idle"]);
    const leftClip = findClip(["walk_left", "left"]);
    const rightClip = findClip(["walk_right", "right", "walk_side", "side"]);
    const upClip = findClip(["walk_up", "up"]);

    const fallbackRange: [number, number] = [0, Math.max(0, sheet.rects.length - 1)];
    const rowSpecs: Array<{ name: string; clip?: ExportClipSpec; flipX: boolean }> = [
      { name: "down", clip: downClip, flipX: false },
      { name: "left", clip: leftClip ?? rightClip, flipX: !leftClip && Boolean(rightClip) },
      { name: "right", clip: rightClip ?? leftClip, flipX: !rightClip && Boolean(leftClip) },
      { name: "up", clip: upClip ?? downClip, flipX: false },
    ];

    const rowSummary: Array<{ row: number; direction: string; frames: number[]; flipX: boolean }> = [];
    const objAnim: RpgMakerObjectAnimation | undefined = effectiveRpgObject ? (sheet.rpgObjectAnimation ?? "loop") : undefined;

    if (objAnim === "step4") {
      // allClips 統合時は無関係な複数クリップを混ぜず 1 クリップ範囲から 4 段階を抽出
      const stepClip =
        (sheet.rpgClipUsed ? sheet.clips?.find((c) => c.name === sheet.rpgClipUsed) : undefined) ??
        findClip(["open", "chest", "door", "activate"]) ??
        sheet.clips?.[0];
      const [sFrom, sTo] = stepClip ? [stepClip.from, stepClip.to] : fallbackRange;
      const total = Math.max(1, sTo - sFrom + 1);
      if (total < 4) {
        warnings.push(`step4 モード（扉・宝箱の 4 段階開閉）に対しフレーム数が ${total} 枚のため、端フレームを補完しました。`);
      }
      const dirNames = ["down", "left", "right", "up"] as const;
      dirNames.forEach((dirName, rowIdx) => {
        const idx = sFrom + (total === 1 ? 0 : Math.min(total - 1, Math.round((rowIdx * (total - 1)) / 3)));
        const tri: [number, number, number] = [idx, idx, idx];
        rowSummary.push({ row: rowIdx, direction: dirName, frames: [...tri], flipX: false });
        tri.forEach((frameIdx, colIdx) => {
          blitSourceFrame(frameIdx, colIdx, rowIdx, false);
        });
      });
    } else {
      rowSpecs.forEach((spec, rowIdx) => {
        const [from, to] = spec.clip ? [spec.clip.from, spec.clip.to] : fallbackRange;
        const tri = pickThreeStepIndices(from, to);
        const effFlipX = effectiveRpgObject ? false : spec.flipX;
        rowSummary.push({ row: rowIdx, direction: spec.name, frames: [...tri], flipX: effFlipX });
        tri.forEach((frameIdx, colIdx) => {
          blitSourceFrame(frameIdx, colIdx, rowIdx, effFlipX);
        });
      });
    }

    const reportedScale = useRawFrames ? totalScale : Math.max(1, sheet.scale) * totalScale;
    const pngName = `${charPrefix}${cleanCharBase}.png`;
    const pngBytes = encodePng(outW, outH, outBuf.rgba);
    const sidecars = sheet.hd2dChannels
      ? buildHd2dSidecarExtraFiles(pngName, outBuf, {
          noContact: options?.noContact,
          ...(sheet.lintIgnore ? { lintIgnore: sheet.lintIgnore } : {}),
        })
      : undefined;
    if (sidecars) warnings.push(...sidecars.auditWarnings);
    const doc = {
      version: 1,
      generator: "pxgraph",
      engine: "RPG Maker MZ / MV",
      kind: "character",
      ...(effectiveRpgObject ? { objectCharacter: true, objectAnimation: objAnim } : {}),
      folder: "img/characters/",
      file: pngName,
      ...(sidecars
        ? {
            hd2dChannels: sidecars.hd2dChannels,
            ...(sidecars.hd2dContactName ? { hd2dContact: sidecars.hd2dContactName } : {}),
          }
        : {}),
      singleCharacterPrefix: true,
      grid: [3, 4],
      sheetSize: [outW, outH],
      cellSize: [cellW, cellH],
      scale: reportedScale,
      walkPattern: [0, 1, 2, 1],
      rows: rowSummary,
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(sheet.events && sheet.events.length > 0 ? { events: sheet.events } : {}),
      note: effectiveRpgObject
        ? "ファイル先頭の '!$' により RPG ツクール MZ/MV が 3x4 単体オブジェクト（6px 上シフト無効・茂み半透明無効）として自動認識します。"
        : "ファイル先頭の '$' により RPG ツクール MZ/MV が 3x4 単体歩行キャラクターシートとして自動認識します。",
    };
    return {
      pngName,
      pngBytes,
      jsonName,
      jsonText: JSON.stringify(doc, null, 2) + "\n",
      width: outW,
      height: outH,
      cellSize: [cellW, cellH],
      frames: 12,
      warnings,
      ...(sidecars ? { extraFiles: sidecars.extraFiles, hasEmissivePixels: sidecars.hasEmissivePixels } : {}),
    };
  }

  // Phase 30: pattern.autotile を含む場合は RPG ツクール MZ 標準オートタイルブロック（48px 既定）へ直接変換
  if (sheet.autotile) {
    // rawFrames があれば output.sheet.scale / padding に影響されない論理フレームから直接変換
    const { buf: srcBuf, isRaw } = cropFirstFrame(sheet);
    const srcTileSize = isRaw ? sheet.autotile.tileSize : sheet.autotile.tileSize * Math.max(1, sheet.scale);
    const targetTileSize: RpgMakerTileSize =
      sheet.rpgTileSize ??
      (48 % srcTileSize === 0 && srcTileSize % 2 === 0
        ? 48
        : isRpgMakerTileSize(srcTileSize)
          ? srcTileSize
          : 48);

    const isWall = sheet.autotile.layout === "wall16";
    const conv = isWall
      ? convertToRpgWallBlock(srcBuf, srcTileSize, targetTileSize, "wall16")
      : convertToRpgFloorBlock(srcBuf, srcTileSize, targetTileSize, sheet.autotile.layout, {
          cliffHeight: sheet.autotile.cliffHeight,
          borderPx: sheet.autotile.borderPx,
        });

    warnings.push(...conv.warnings);

    const sim = isWall
      ? simulateRpgWallAutotileMap(conv.buffer, targetTileSize)
      : simulateRpgFloorAutotileMap(conv.buffer, targetTileSize);
    const pngName = `${sheet.name}.rpgmaker.png`;
    const writeAutoContact = !options?.noContact;
    const simDarkName = writeAutoContact ? `${sheet.name}.rpgmaker.sim.contact.png` : undefined;
    const simLightName = writeAutoContact ? `${sheet.name}.rpgmaker.sim.contact.light.png` : undefined;
    const pngBytes = encodePng(conv.buffer.width, conv.buffer.height, conv.buffer.rgba);
    const autoExtraFiles: Array<{ readonly name: string; readonly bytes: Uint8Array; readonly role: "sidecar" | "contact" }> = [];
    if (simDarkName && simLightName) {
      autoExtraFiles.push(
        { name: simDarkName, bytes: buildSingleAutotileSimPng(conv.buffer, sim.buffer, sheet.name, targetTileSize, sim.seamIssues, "dark"), role: "contact" },
        { name: simLightName, bytes: buildSingleAutotileSimPng(conv.buffer, sim.buffer, sheet.name, targetTileSize, sim.seamIssues, "light"), role: "contact" },
      );
    }

    const doc = {
      version: 1,
      generator: "pxgraph",
      engine: "RPG Maker MZ",
      kind: isWall ? "autotile-wall" : "autotile-floor",
      recommendedSheets: isWall ? ["A3", "A4"] : ["A2", "A4", "A1"],
      folder: "img/tilesets/",
      file: pngName,
      tileSize: targetTileSize,
      sourceTileSize: srcTileSize,
      scale: targetTileSize / srcTileSize,
      blockTiles: isWall ? [2, 2] : [2, 3],
      sheetSize: [conv.buffer.width, conv.buffer.height],
      seamIssues: sim.seamIssues,
      warnings,
      ...(simDarkName ? { simulationContactDark: simDarkName } : {}),
      ...(simLightName ? { simulationContactLight: simLightName } : {}),
      autotile: sheet.autotile,
      note: isWall
        ? "RPG ツクール MZ の A3/A4 壁・屋根オートタイル規格（2T×2T）へ自動変換しました。複数素材を 1 枚のフルシート（768x384 / 768x720）にまとめるには `pxgraph rpgmaker-tiles` を使用してください。"
        : "RPG ツクール MZ の A2/A4 地面オートタイル規格（2T×3T・4 分割ハーフタイル）へ自動変換しました。複数素材を 1 枚のフルシート（768x576）にまとめるには `pxgraph rpgmaker-tiles` を使用してください。",
    };
    return {
      pngName,
      pngBytes,
      jsonName,
      jsonText: JSON.stringify(doc, null, 2) + "\n",
      width: conv.buffer.width,
      height: conv.buffer.height,
      cellSize: [targetTileSize, targetTileSize],
      frames: 1,
      warnings,
      ...(autoExtraFiles.length > 0 ? { extraFiles: autoExtraFiles } : {}),
    };
  }

  // 単体タイル（tile: true）: 明示 rpgTileSize 指定時は厳密整数検証し、48px 等倍も含め一貫したメタデータを出力
  if (sheet.tile && sheet.rects.length === 1) {
    const { buf: srcBuf } = cropFirstFrame(sheet);
    const isSquare = srcBuf.width === srcBuf.height;
    let factor = 1;
    let resolvedTileSize: RpgMakerTileSize | undefined;

    if (sheet.rpgScale !== undefined) {
      if (!Number.isInteger(sheet.rpgScale) || sheet.rpgScale < 1 || sheet.rpgScale > 16) {
        throw new Error(`rpgScale (${sheet.rpgScale}) は 1〜16 の整数を指定してください。`);
      }
      factor = sheet.rpgScale;
    } else if (sheet.rpgTileSize !== undefined) {
      if (!isSquare) {
        throw new Error(
          `単体タイル "${sheet.name}"（${srcBuf.width}x${srcBuf.height}）は正方形ではないため、目標タイルサイズ ${sheet.rpgTileSize}px へ変換できません。`,
        );
      }
      const sc = resolveRpgMakerScale(srcBuf.width, sheet.rpgTileSize, false);
      if (!sc.ok) throw new Error(`${sc.error} ${sc.hint}`);
      factor = sc.scale;
      resolvedTileSize = sheet.rpgTileSize;
    } else if (isSquare && 48 % srcBuf.width === 0) {
      factor = 48 / srcBuf.width;
      resolvedTileSize = 48;
    }

    if (resolvedTileSize !== undefined || factor > 1) {
      const scaled = factor > 1 ? scalePixelBufferNearest(srcBuf, factor) : srcBuf;
      const pngName = `${sheet.name}.rpgmaker.png`;
      const doc = {
        version: 1,
        generator: "pxgraph",
        engine: "RPG Maker MZ",
        kind: "tileset",
        folder: "img/tilesets/",
        file: pngName,
        ...(resolvedTileSize ? { tileSize: resolvedTileSize } : {}),
        scale: factor,
        sheetSize: [scaled.width, scaled.height],
        cellSize: [scaled.width, scaled.height],
        frames: 1,
        note: `RPG ツクール MZ 向け${resolvedTileSize ? ` ${resolvedTileSize}px` : ""}（${factor}x）で書き出しました。A5 / B〜E フルシート化には \`pxgraph rpgmaker-tiles\` を使用してください。`,
      };
      return {
        pngName,
        pngBytes: encodePng(scaled.width, scaled.height, scaled.rgba),
        jsonName,
        jsonText: JSON.stringify(doc, null, 2) + "\n",
        width: scaled.width,
        height: scaled.height,
        cellSize: [scaled.width, scaled.height],
        frames: 1,
        warnings,
      };
    }
  }

  const kind = sheet.tile ? "tileset" : sheet.nineSlice ? "system" : "picture";
  const folder = kind === "tileset" ? "img/tilesets/" : kind === "system" ? "img/system/" : "img/pictures/";
  const pngName = `${sheet.name}.rpgmaker.png`;
  let outBytes = sheet.png;
  let outW = sheet.width;
  let outH = sheet.height;
  let outCellW = sheet.frameWidth;
  let outCellH = sheet.frameHeight;
  let outFrames = sheet.rects.length;
  if (sheet.rpgScale !== undefined && sheet.rpgScale > 1) {
    if (!Number.isInteger(sheet.rpgScale) || sheet.rpgScale > 16) {
      throw new Error(`rpgScale (${sheet.rpgScale}) は 1〜16 の整数を指定してください。`);
    }
    const { buf: srcBuf } = cropFirstFrame(sheet);
    if (srcBuf.width * sheet.rpgScale > 8192 || srcBuf.height * sheet.rpgScale > 8192) {
      throw new Error(`拡大後サイズ（${srcBuf.width * sheet.rpgScale}x${srcBuf.height * sheet.rpgScale}）が上限（8192px）を超えています。`);
    }
    if (sheet.rects.length > 1) {
      warnings.push(`アニメーション素材（${sheet.rects.length} フレーム）へ rpgScale を適用したため、代表フレーム 0（1 枚）のみを拡大出力しました。`);
    }
    const scaled = scalePixelBufferNearest(srcBuf, sheet.rpgScale);
    outBytes = encodePng(scaled.width, scaled.height, scaled.rgba);
    outW = scaled.width;
    outH = scaled.height;
    outCellW = scaled.width;
    outCellH = scaled.height;
    outFrames = 1;
  }
  const doc = {
    version: 1,
    generator: "pxgraph",
    engine: "RPG Maker MZ / MV",
    kind,
    folder,
    file: pngName,
    sheetSize: [outW, outH],
    cellSize: [outCellW, outCellH],
    frames: outFrames,
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(sheet.nineSlice ? { nineSlice: sheet.nineSlice } : {}),
    note:
      kind === "tileset"
        ? "RPG ツクール MZ の 48px タイル設定に合わせて配置してください。"
        : "RPG ツクール MZ/MV のピクチャ/システム画像として直接配置可能です。",
  };
  return {
    pngName,
    pngBytes: outBytes,
    jsonName,
    jsonText: JSON.stringify(doc, null, 2) + "\n",
    width: outW,
    height: outH,
    cellSize: [outCellW, outCellH],
    frames: outFrames,
    warnings,
  };
}

/** 指定フォーマットでファイルを書き出し、マニフェスト用エントリを返す。 */
export function writeEngineExport(
  sheet: ExportAssetSheet,
  outDir: string,
  format: ExportFormat,
  onPlannedFiles?: (absPaths: readonly string[]) => void,
  options?: { readonly reportDir?: string; readonly noContact?: boolean },
): {
  files: string[];
  writtenPaths: string[];
  entry: ExportManifestEntry;
  warnings?: readonly string[];
  hasEmissivePixels?: boolean;
} {
  const files: string[] = [];
  const writtenPaths: string[] = [];

  if (format === "rpgmaker") {
    const bundle = buildRpgMakerBundle(sheet, { noContact: options?.noContact });
    const metaDir = options?.reportDir ? resolve(options.reportDir) : resolve(outDir);
    const writeContact = !options?.noContact;
    const pngPath = resolve(join(outDir, bundle.pngName));
    const jsonPath = resolve(join(metaDir, bundle.jsonName));
    const dataRel = relative(resolve(outDir), jsonPath).replace(/\\/g, "/");
    const activeExtras: Array<{ name: string; bytes: Uint8Array; destPath: string }> = [];
    if (bundle.extraFiles) {
      for (const ef of bundle.extraFiles) {
        if (ef.role === "contact") {
          if (!writeContact) continue;
          activeExtras.push({ name: ef.name, bytes: ef.bytes, destPath: resolve(join(metaDir, ef.name)) });
        } else {
          activeExtras.push({ name: ef.name, bytes: ef.bytes, destPath: resolve(join(outDir, ef.name)) });
        }
      }
    }
    const planned = [pngPath, jsonPath, ...activeExtras.map((e) => e.destPath)];
    if (onPlannedFiles) onPlannedFiles(planned);
    mkdirSync(outDir, { recursive: true });
    mkdirSync(metaDir, { recursive: true });
    writeFileSync(pngPath, bundle.pngBytes);
    writeFileSync(jsonPath, bundle.jsonText, "utf8");
    files.push(bundle.pngName, bundle.jsonName);
    writtenPaths.push(pngPath, jsonPath);
    for (const ef of activeExtras) {
      writeFileSync(ef.destPath, ef.bytes);
      files.push(ef.name);
      writtenPaths.push(ef.destPath);
    }
    const scaleRatioX = sheet.frameWidth > 0 ? bundle.cellSize[0] / sheet.frameWidth : 1;
    const scaleRatioY = sheet.frameHeight > 0 ? bundle.cellSize[1] / sheet.frameHeight : 1;
    const sidecarNormal = bundle.extraFiles?.find((ef) => ef.name.endsWith(".normal.png"))?.name;
    const sidecarEmissive = bundle.extraFiles?.find((ef) => ef.name.endsWith(".emissive.png"))?.name;
    const sidecarSpecular = bundle.extraFiles?.find((ef) => ef.name.endsWith(".specular.png"))?.name;
    const entry: ExportManifestEntry = sheet.rpgWindow
      ? {
          name: sheet.name,
          source: sheet.source,
          image: bundle.pngName,
          data: dataRel,
          size: [bundle.width, bundle.height],
          frameSize: [bundle.cellSize[0], bundle.cellSize[1]],
          frames: 1,
          fps: 1,
          loop: false,
          tile: false,
          anchor: [0, 0],
        }
      : {
          name: sheet.name,
          source: sheet.source,
          image: bundle.pngName,
          ...(sidecarNormal ? { normalImage: sidecarNormal } : {}),
          ...(sidecarEmissive ? { emissiveImage: sidecarEmissive } : {}),
          ...(sidecarSpecular ? { specularImage: sidecarSpecular } : {}),
          data: dataRel,
          size: [bundle.width, bundle.height],
          frameSize: [bundle.cellSize[0], bundle.cellSize[1]],
          frames: bundle.frames,
          fps: sheet.fps,
          loop: sheet.loop,
          tile: sheet.tile || Boolean(sheet.autotile),
          anchor: [Math.round(sheet.anchorPx[0] * scaleRatioX), Math.round(sheet.anchorPx[1] * scaleRatioY)],
          ...(sheet.nineSlice ? { nineSlice: sheet.nineSlice } : {}),
        };
    return {
      files,
      writtenPaths,
      entry,
      ...(bundle.warnings.length > 0 ? { warnings: bundle.warnings } : {}),
      ...(bundle.hasEmissivePixels !== undefined ? { hasEmissivePixels: bundle.hasEmissivePixels } : {}),
    };
  }

  // Phase 13: ネイティブ `.aseprite` バイナリ書き出し（実レイヤー・フレームタグ・パレット付き・完全往復対応）
  if (format === "aseprite-bin") {
    // sheet.png から rects ごとに最終合成済み各フレームを切り出す
    const decoded = decodePng(sheet.png);
    const compositeFrames: PixelBuffer[] = sheet.rects.map(([rx, ry, rw, rh]) => {
      const fb = new PixelBuffer(rw, rh);
      for (let y = 0; y < rh; y++) {
        const srcOff = ((ry + y) * decoded.width + rx) * 4;
        fb.rgba.set(decoded.rgba.subarray(srcOff, srcOff + rw * 4), y * rw * 4);
      }
      return fb;
    });

    let layers: AsepriteExportLayer[];
    if (sheet.asepriteLayers && sheet.asepriteLayers.length > 0) {
      // 各スロット/視差レイヤーの単純合成が最終合成フレームと完全一致するか判定
      let exactMatch = true;
      for (let fi = 0; fi < compositeFrames.length && exactMatch; fi++) {
        const target = compositeFrames[fi]!;
        const acc = new Uint8Array(target.width * target.height * 4);
        for (const sl of sheet.asepriteLayers) {
          if (sl.visible === false) continue;
          const sf = sl.frames[fi];
          if (!sf || sf.width !== target.width || sf.height !== target.height) {
            exactMatch = false;
            break;
          }
          for (let p = 0; p < acc.length; p += 4) {
            if (sf.rgba[p + 3]! >= 128) {
              acc[p] = sf.rgba[p]!;
              acc[p + 1] = sf.rgba[p + 1]!;
              acc[p + 2] = sf.rgba[p + 2]!;
              acc[p + 3] = 255;
            }
          }
        }
        if (!exactMatch) break;
        for (let p = 0; p < acc.length; p += 4) {
          const ta = target.rgba[p + 3]! >= 128 ? 255 : 0;
          if (acc[p + 3] !== ta) {
            exactMatch = false;
            break;
          }
          if (ta > 0 && (acc[p] !== target.rgba[p] || acc[p + 1] !== target.rgba[p + 1] || acc[p + 2] !== target.rgba[p + 2])) {
            exactMatch = false;
            break;
          }
        }
      }
      if (exactMatch) {
        layers = sheet.asepriteLayers.map((l) => ({ ...l, visible: l.visible !== false }));
      } else {
        // 後段パス（shear / dropShadow / 全体 shade 等）がある場合は、個別レイヤーを編集用（非表示）として保持しつつ
        // 最前面に 0px 誤差で往復できる最終合成レイヤー "Composite" を可視配置する。
        layers = [
          ...sheet.asepriteLayers.map((l) => ({ ...l, visible: false })),
          { name: "Composite", visible: true, opacity: 255, frames: compositeFrames },
        ];
      }
    } else {
      layers = [{ name: "Sprite", visible: true, opacity: 255, frames: compositeFrames }];
    }

    const tags =
      sheet.clips && sheet.clips.length > 0
        ? sheet.clips.map((c) => ({ name: c.name, from: c.from, to: c.to, direction: 0 }))
        : undefined;
    const durationsMs =
      sheet.frameDurations && sheet.frameDurations.length === sheet.rects.length
        ? sheet.frameDurations
        : sheet.clips && sheet.clips.length > 0
          ? (() => {
              const durs = new Array<number>(sheet.rects.length).fill(Math.max(10, Math.round(1000 / Math.max(1, sheet.fps))));
              for (const c of sheet.clips) {
                const fallbackD = Math.max(10, Math.round(1000 / Math.max(1, c.fps)));
                for (let fi = c.from; fi <= c.to && fi < durs.length; fi++) {
                  durs[fi] = c.frameDurations?.[fi - c.from] ?? fallbackD;
                }
              }
              return durs;
            })()
          : undefined;

    const bin = encodeAsepriteBinary({
      width: sheet.frameWidth,
      height: sheet.frameHeight,
      fps: sheet.fps,
      ...(durationsMs ? { durationsMs } : {}),
      layers,
      ...(tags ? { tags } : {}),
    });
    const aseName = `${sheet.name}.aseprite`;
    const asePath = resolve(join(outDir, aseName));
    if (onPlannedFiles) onPlannedFiles([asePath]);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(asePath, bin);
    files.push(aseName);
    writtenPaths.push(asePath);

    const entry: ExportManifestEntry = {
      name: sheet.name,
      source: sheet.source,
      image: aseName,
      data: aseName,
      size: [sheet.frameWidth, sheet.frameHeight],
      frameSize: [sheet.frameWidth, sheet.frameHeight],
      frames: sheet.rects.length,
      fps: sheet.fps,
      ...(durationsMs && durationsMs.length === sheet.rects.length ? { frameDurations: durationsMs } : {}),
      loop: sheet.loop,
      tile: sheet.tile,
      anchor: [sheet.anchorPx[0], sheet.anchorPx[1]],
      ...(sheet.clips && sheet.clips.length > 0 ? { clips: sheet.clips } : {}),
      ...(sheet.nineSlice ? { nineSlice: sheet.nineSlice } : {}),
    };
    return { files, writtenPaths, entry };
  }

  const pngName = `${sheet.name}.sheet.png`;
  const normalName: string | undefined = sheet.normalPng ? `${sheet.name}.normal.png` : undefined;
  const emissiveName: string | undefined = sheet.emissivePng ? `${sheet.name}.emissive.png` : undefined;
  const specularName: string | undefined = sheet.specularPng ? `${sheet.name}.specular.png` : undefined;

  let dataName = `${sheet.name}.sheet.json`;
  let tilesetName: string | undefined;
  if (format === "texturepacker") dataName = `${sheet.name}.atlas.json`;
  else if (format === "aseprite") dataName = `${sheet.name}.aseprite.json`;
  else if (format === "godot") {
    dataName = `${sheet.name}.tres`;
    if (sheet.autotile || sheet.tile) tilesetName = `${sheet.name}.tileset.tres`;
  } else if (format === "unity") {
    dataName = `${sheet.name}.unity.json`;
  }

  if (onPlannedFiles) {
    const planned = [join(outDir, pngName), join(outDir, dataName)];
    if (normalName) planned.push(join(outDir, normalName));
    if (emissiveName) planned.push(join(outDir, emissiveName));
    if (specularName) planned.push(join(outDir, specularName));
    if (tilesetName) planned.push(join(outDir, tilesetName));
    if (format === "unity") {
      planned.push(join(outDir, `${pngName}.meta`));
      if (normalName) planned.push(join(outDir, `${normalName}.meta`));
      if (emissiveName) planned.push(join(outDir, `${emissiveName}.meta`));
      if (specularName) planned.push(join(outDir, `${specularName}.meta`));
    }
    onPlannedFiles(planned);
  }

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, pngName), sheet.png);
  files.push(pngName);

  if (sheet.normalPng && normalName) {
    writeFileSync(join(outDir, normalName), sheet.normalPng);
    files.push(normalName);
  }
  if (sheet.emissivePng && emissiveName) {
    writeFileSync(join(outDir, emissiveName), sheet.emissivePng);
    files.push(emissiveName);
  }
  if (sheet.specularPng && specularName) {
    writeFileSync(join(outDir, specularName), sheet.specularPng);
    files.push(specularName);
  }
  const auxMaps: ExportAuxMaps | undefined =
    emissiveName || specularName ? { ...(emissiveName ? { emissive: emissiveName } : {}), ...(specularName ? { specular: specularName } : {}) } : undefined;

  if (format === "sheet") {
    writeFileSync(join(outDir, dataName), buildSheetJson(sheet, pngName, normalName, auxMaps), "utf8");
    files.push(dataName);
  } else if (format === "texturepacker") {
    writeFileSync(join(outDir, dataName), buildTexturePackerJson(sheet, pngName, normalName, auxMaps), "utf8");
    files.push(dataName);
  } else if (format === "aseprite") {
    writeFileSync(join(outDir, dataName), buildAsepriteJson(sheet, pngName, normalName, auxMaps), "utf8");
    files.push(dataName);
  } else if (format === "godot") {
    const gd = findGodotProject(outDir);
    const imgRes = joinRes(gd?.resDir ?? null, pngName);
    const normRes = normalName ? joinRes(gd?.resDir ?? null, normalName) : undefined;
    writeFileSync(join(outDir, dataName), buildGodotSpriteFramesTres(sheet, imgRes, normRes), "utf8");
    files.push(dataName);

    if (tilesetName) {
      writeFileSync(join(outDir, tilesetName), buildGodotTileSetTres(sheet, imgRes, normRes), "utf8");
      files.push(tilesetName);
    }
  } else if (format === "unity") {
    const secondary: UnitySecondaryTex[] = [];
    if (normalName) {
      secondary.push({ shaderProp: "_NormalMap", fileName: normalName, guid: unityGuid(normalName) });
      const nmMeta = `${normalName}.meta`;
      writeFileSync(join(outDir, nmMeta), buildUnityAuxiliaryMeta(normalName, "normal"), "utf8");
      files.push(nmMeta);
    }
    if (emissiveName) {
      secondary.push({ shaderProp: "_EmissionMap", fileName: emissiveName, guid: unityGuid(emissiveName) });
      const emMeta = `${emissiveName}.meta`;
      writeFileSync(join(outDir, emMeta), buildUnityAuxiliaryMeta(emissiveName, "emissive"), "utf8");
      files.push(emMeta);
    }
    if (specularName) {
      secondary.push({ shaderProp: "_MaskTex", fileName: specularName, guid: unityGuid(specularName) });
      const spMeta = `${specularName}.meta`;
      writeFileSync(join(outDir, spMeta), buildUnityAuxiliaryMeta(specularName, "specular"), "utf8");
      files.push(spMeta);
    }
    const metaName = `${pngName}.meta`;
    writeFileSync(join(outDir, metaName), buildUnityTextureMeta(sheet, pngName, secondary), "utf8");
    files.push(metaName);

    writeFileSync(join(outDir, dataName), buildUnityJson(sheet, pngName, secondary), "utf8");
    files.push(dataName);
  }

  const entry: ExportManifestEntry = {
    name: sheet.name,
    source: sheet.source,
    image: pngName,
    ...(normalName ? { normalImage: normalName } : {}),
    ...(emissiveName ? { emissiveImage: emissiveName } : {}),
    ...(specularName ? { specularImage: specularName } : {}),
    data: dataName,
    ...(tilesetName ? { tileset: tilesetName } : {}),
    size: [sheet.width, sheet.height],
    frameSize: [sheet.frameWidth, sheet.frameHeight],
    frames: sheet.rects.length,
    fps: sheet.fps,
    ...(sheet.frameDurations && sheet.frameDurations.length === sheet.rects.length
      ? { frameDurations: sheet.frameDurations }
      : {}),
    loop: sheet.loop,
    tile: sheet.tile,
    anchor: [sheet.anchorPx[0], sheet.anchorPx[1]],
    ...(sheet.clips && sheet.clips.length > 0 ? { clips: sheet.clips } : {}),
    ...(sheet.autotile
      ? {
          autotile: {
            layout: sheet.autotile.layout,
            tileSize: sheet.autotile.tileSize,
            columns: sheet.autotile.columns,
            rows: sheet.autotile.rows,
          },
        }
      : {}),
    ...(sheet.nineSlice ? { nineSlice: sheet.nineSlice } : {}),
  };

  let hasEmissivePixels: boolean | undefined;
  if (sheet.emissivePng) {
    const decEm = decodePng(sheet.emissivePng);
    let foundGlow = false;
    for (let i = 0; i < decEm.rgba.length; i += 4) {
      if (decEm.rgba[i + 3]! > 0 && (decEm.rgba[i]! > 0 || decEm.rgba[i + 1]! > 0 || decEm.rgba[i + 2]! > 0)) {
        foundGlow = true;
        break;
      }
    }
    hasEmissivePixels = foundGlow;
  }

  return {
    files,
    writtenPaths: files.map((f) => resolve(outDir, f)),
    entry,
    ...(hasEmissivePixels !== undefined ? { hasEmissivePixels } : {}),
  };
}

export function buildManifestJson(entries: readonly ExportManifestEntry[], format: ExportFormat, atlas?: string): string {
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return (
    JSON.stringify(
      {
        version: 1,
        generator: "pxgraph",
        format,
        ...(atlas ? { atlas } : {}),
        assets: sorted,
      },
      null,
      2,
    ) + "\n"
  );
}
