// `pxgraph mcp` — ネイティブ Stdio JSON-RPC 2.0 MCP サーバー（Phase 8）。
// 外部依存ゼロ。AI エージェント（Claude Code / Antigravity / Cursor / Codex 等）へ
// 確認シート画像（base64 PNG）＋構造化 JSON 診断・品質スコアを直接インライン返却する。

import {
  ALL_NODES,
  DITHER_MODES,
  LOOK_PRESETS,
  NODE_MAP,
  PALETTE_PRESETS,
  PIXELIZE_BG_MODES,
  PIXELIZE_SAMPLE_MODES,
  PIXELIZE_STABILIZE_MODES,
  PROMPT_ASSET_KINDS,
  RPGMAKER_ICON_SIZES,
  RPGMAKER_SHEET_KINDS,
  RPGMAKER_TILE_SIZES,
  RPGMAKER_WINDOW_PATTERNS,
  RPGMAKER_WINDOW_THEMES,
  VALID_DIRECTIONS,
  VALID_LIGHTING_PRESETS,
  VALID_RETRO_HARDWARES,
  VALID_ROM_TARGETS,
  buildNanoBananaPromptPack,
  compileGraphText,
  compileSceneText,
  composeScene,
  critiqueRender,
  decomposeImageToGraph,
  exportRomBinary,
  formatNodeDetail,
  formatNodesList,
  formatNodesMarkdown,
  isDirection4,
  isLookPreset,
  isRetroHardwareId,
  isRomTarget,
  isRpgMakerIconSize,
  isRpgMakerSheetKind,
  isRpgMakerTileSize,
  isRpgMakerWindowPattern,
  isRpgMakerWindowTheme,
  isSceneLightingPreset,
  optimizeVramTiles,
  packSheet,
  parseJson,
  patchJsonPath,
  recolorGraphText,
  renderGraph,
  scoreRender,
  suggest,
  validateRetroHardware,
  type DitherMode,
  type ImageLoader,
  type JsonValue,
  type LookPreset,
  type NodeDef,
  type PixelBuffer,
  type PixelizeBgMode,
  type PixelizeSampleMode,
  type PixelizeStabilizeMode,
  type PromptAssetKind,
  type RpgMakerBattlebackFit,
  type RpgMakerBattlebackLayer,
  type RpgMakerEnemyView,
  type RpgMakerIconSize,
  type RpgMakerObjectAnimation,
  type RpgMakerSheetKind,
  type RpgMakerWindowPattern,
  type RpgMakerWindowTheme,
  type SceneAssetLoader,
  type SceneLightingPreset,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CODEGEN_TARGETS, defaultCodegenFileName, generateCatalogCode, type CodegenTarget } from "./codegen";
import { runCompareJob, type CompareMode } from "./compare";
import { buildComparisonSheet, buildContactSheet, buildDiffSheet, type ComparisonRowEntry, type SheetTheme } from "./contact";
import { buildCritiqueContactSheet } from "./critique";
import { buildDecomposeComparisonSheet } from "./decompose";
import { runEvolveJob } from "./evolve";
import { runLintJob } from "./lint";
import {
  EXPORT_FORMATS,
  detectPixelMetadata,
  writeEngineExport,
  type ExportAssetSheet,
  type ExportClipSpec,
  type ExportFormat,
} from "./export";
import { convertFxToPxGraph } from "./fxbridge";
import { tracePngToGraph } from "./import";
import { buildIngestComparisonSheet, extractStylePaletteHexes, runIngest } from "./ingest";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { buildVramContactSheet, loadInputAsBuffer } from "./optimize";
import { decodePng, encodePng } from "./png";
import { buildRomContactSheet } from "./rom";
import {
  parseRpgMakerSheetEntries,
  renderRpgMaker4DirFrames,
  runRpgMakerTilesetJob,
  type RpgMakerTilesetConfigEntry,
} from "./rpgmaker";
import {
  parseRpgMakerCharEntries,
  parseRpgMakerFaceEntries,
  parseRpgMakerIconEntries,
  runRpgMakerCharsJob,
  runRpgMakerFacesJob,
  runRpgMakerIconsJob,
} from "./rpgmaker-sheets";
import { runRpgMakerSvActorJob, runRpgMakerWindowJob } from "./rpgmaker-tier3";
import {
  parseRpgMakerEnemyEntries,
  parseRpgMakerRowAnimEntries,
  parseRpgMakerWeaponEntries,
  runRpgMakerBattlebackJob,
  runRpgMakerEnemiesJob,
  runRpgMakerRowAnimJob,
  runRpgMakerWeaponsJob,
} from "./rpgmaker-tier4";
import { analyzeWorld, buildWorldLineupSheet } from "./world";

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

type McpContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: "image/png" };

interface ToolResult {
  content: McpContent[];
  isError?: boolean;
}

const SERVER_INFO = {
  name: "pxgraph",
  version: "0.34.0",
};

const TOOL_DEFINITIONS = [
  {
    name: "px_nodes",
    description:
      "利用可能な pxgraph ノード一覧、または指定ノード種類の詳細仕様・パラメータ一覧・使用例を返す。",
    inputSchema: {
      type: "object",
      properties: {
        types: {
          type: "array",
          items: { type: "string" },
          description: "詳細を見たいノード種類（例: ['draw.capsule', 'pixel.shade']）。省略時は全ノード一覧。",
        },
      },
    },
  },
  {
    name: "px_validate",
    description:
      "*.px.json ファイルまたはインライン JSON テキストを構文・型・範囲・参照・共有スタイルまで検証し、構造化レポートを返す。",
    inputSchema: {
      type: "object",
      properties: {
        file: { type: "string", description: "検証する *.px.json ファイルパス" },
        text: { type: "string", description: "直接検証する JSON テキスト（file の代わりに指定可能）" },
      },
    },
  },
  {
    name: "px_render",
    description:
      "*.px.json を描画し、多面確認シート PNG（base64 インライン画像）と診断・品質スコア JSON を一括返却する。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "描画する *.px.json ファイルパス" },
        node: { type: "string", description: "途中ノードの出力だけを確認するノード ID（省略時は最終出力）" },
        set: {
          type: "object",
          additionalProperties: { type: ["string", "number", "boolean"] },
          description: "params を一時上書きするマップ（ファイルは書き換えない）",
        },
        clip: { type: "string", description: "描画する clip 名" },
        direction: {
          type: "string",
          enum: [...VALID_DIRECTIONS],
          description: "4 方向キャラクターの向き（down / right / up / left）",
        },
        variant: { type: "string", description: "描画する variant 名" },
        locale: { type: "string", description: "多言語 UI グラフのロケール名（例: 'ja' / 'en'）" },
        look: {
          type: "string",
          enum: [...LOOK_PRESETS],
          description: "時代別ルック変換（none / fc / gb / snes / hd2d / pico8 / sweetie16）",
        },
        showValue: { type: "boolean", description: "明度グレースケール（VALUE）パネルを追加するか" },
        showAnchor: { type: "boolean", description: "canvas.anchor 十字印を重ねるか" },
        theme: {
          type: "string",
          enum: ["dark", "light", "both"],
          description: "返却する確認シート背景テーマ（既定: dark）",
        },
        outDir: { type: "string", description: "指定時は確認シート PNG をディスクにも書き出す" },
      },
    },
  },
  {
    name: "px_score",
    description:
      "*.px.json のピクセルアート品質スコア（0〜100 点・S〜D ランク）と 5 項目の内訳・改善ヒントを返す。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "採点する *.px.json ファイルパス" },
        clip: { type: "string", description: "対象 clip 名" },
        variant: { type: "string", description: "対象 variant 名" },
      },
    },
  },
  {
    name: "px_set",
    description:
      "CST 最小差分編集で *.px.json の params または canvas.*（canvas.size / canvas.frames 等）を安全に書き換え、再検証してから保存する。",
    inputSchema: {
      type: "object",
      required: ["file", "changes"],
      properties: {
        file: { type: "string", description: "書き換える *.px.json ファイルパス" },
        changes: {
          type: "object",
          description: "キー（param 名または canvas.*）と新しい値のマップ",
        },
      },
    },
  },
  {
    name: "px_diff",
    description:
      "2 つのグラフファイル、または 1 ファイル＋set 変更前後の視覚差分シート PNG（base64）と差分画素統計を返す。",
    inputSchema: {
      type: "object",
      required: ["before"],
      properties: {
        before: { type: "string", description: "比較元の *.px.json ファイルパス" },
        after: { type: "string", description: "比較先の *.px.json ファイルパス（set 併用時は省略可）" },
        set: {
          type: "object",
          additionalProperties: { type: ["string", "number", "boolean"] },
          description: "比較先へ適用する params 一時上書き",
        },
      },
    },
  },
  {
    name: "px_check_world",
    description:
      "フォルダ配下の全 *.px.json を横断検証し、光源・輪郭・共有スタイル準拠レポート JSON と 1:1 スケール並べ比較シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["dir"],
      properties: {
        dir: { type: "string", description: "検査するフォルダ（例: samples/ や examples/）" },
        style: { type: "string", description: "基準となる pxgraph.style.json パス（省略時は自動検出）" },
        theme: {
          type: "string",
          enum: ["dark", "light"],
          description: "並べ比較シート背景テーマ（既定: dark）",
        },
      },
    },
  },
  {
    name: "px_sweep",
    description: "1 つのパラメータを複数値で並べて描画し、比較確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["file", "param", "values"],
      properties: {
        file: { type: "string", description: "対象の *.px.json ファイルパス" },
        param: { type: "string", description: "スウィープする params 名" },
        values: { type: "array", items: { type: ["string", "number", "boolean"] }, description: "比較する値の配列" },
        theme: { type: "string", enum: ["dark", "light"] },
      },
    },
  },
  {
    name: "px_recolor",
    description: "組み込みパレット（pico8 / sweetie16 / gameboy / endesga32 / nes / apollo）や HSL シフトでリカラーし、確認シート PNG を返す。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "対象の *.px.json ファイルパス" },
        palette: { type: "string", enum: Object.keys(PALETTE_PRESETS), description: "組み込みパレット名" },
        hue: { type: "number", description: "色相シフト（度）" },
        sat: { type: "number", description: "彩度シフト（-1..1）" },
        light: { type: "number", description: "明度シフト（-1..1）" },
        outFile: { type: "string", description: "指定時は変換後 *.px.json を保存する" },
      },
    },
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
      },
    },
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
    name: "px_rpgmaker_tiles",
    description:
      "RPG ツクール MZ 48px タイルセット（A1〜A5・B〜E）を一括生成し、実機オートタイル継ぎ目検証シート PNG（base64）と任意の data/Tilesets.json 通行フラグ・MZ プロジェクト非破壊パッチを返す。",
    inputSchema: {
      type: "object",
      required: ["sheets", "outDir"],
      properties: {
        name: { type: "string", description: "出力シート接頭辞（既定 Tileset）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        tileSize: { type: "number", enum: [...RPGMAKER_TILE_SIZES], description: "目標タイルサイズ（既定 48）" },
        scale: { type: "integer", description: "B〜E 既定整数拡大倍率（1〜16）" },
        allVariants: { type: "boolean", description: "バリアント全展開するか" },
        sheets: {
          type: "object",
          description: "シート種別（A1〜A5/B〜E）ごとのエントリ配列マップ（各エントリに flags 通行ルール指定可）",
        },
        tilesetJson: { type: "boolean", description: "true で <name>.tileset.json を出力する" },
        tilesetId: { type: "integer", description: "data/Tilesets.json ターゲット ID（1〜9999）" },
        tilesetMode: { type: "integer", enum: [0, 1], description: "0=フィールド / 1=エリア（既定 1）" },
        tilesetNote: { type: "string", description: "MZ タイルセットのメモ欄" },
        patchMzProject: { type: "string", description: "既存 MZ プロジェクトルート（data/Tilesets.json を非破壊更新）" },
        initMzDb: { type: "boolean", description: "patchMzProject 先に data/Tilesets.json が未存在のとき新規作成を許可" },
      },
    },
  },
  {
    name: "px_rpgmaker_chars",
    description:
      "最大 8 体の 4 方向キャラまたは '!' オブジェクト（step4 宝箱/扉含む）を RPG ツクール MZ 12×8 シートへ結合し、確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["entries", "outDir"],
      properties: {
        name: { type: "string", description: "出力シート名（既定 Actors）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        entries: { type: "array", description: "ファイルパスまたはエントリ設定の配列（最大 8 件）" },
        object: { type: "boolean", description: "true で '!' オブジェクトシートとして出力" },
        objectAnimation: { type: "string", enum: ["loop", "step4"], description: "オブジェクトアニメ方式" },
        tileSize: { type: "number", enum: [...RPGMAKER_TILE_SIZES], description: "目標タイルサイズ（既定 48）" },
        scale: { type: "integer", description: "整数拡大倍率（1〜16）" },
        clip: { type: "string", description: "優先クリップ名" },
        allVariants: { type: "boolean" },
      },
    },
  },
  {
    name: "px_rpgmaker_icons",
    description:
      "アイコン群を RPG ツクール MZ img/system/IconSet.png（16 列固定・既定 32px・index 0 透過保護・--base 非破壊追記対応）へパッキングし、番号付き確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["entries", "outDir"],
      properties: {
        name: { type: "string", description: "出力名（既定 IconSet）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        entries: { type: "array", description: "アイコンファイルパスまたはエントリ定義の配列" },
        iconSize: { type: "number", enum: [...RPGMAKER_ICON_SIZES], description: "アイコンサイズ（既定 32）" },
        basePngPath: { type: "string", description: "追記元の既存 IconSet.png パス" },
        allowOverwriteBase: { type: "boolean" },
        reserveZero: { type: "boolean" },
        startIndex: { type: "integer" },
        scale: { type: "integer" },
        allVariants: { type: "boolean" },
      },
    },
  },
  {
    name: "px_rpgmaker_faces",
    description:
      "最大 8 枠の顔グラフィックを RPG ツクール MZ img/faces/（4×2 = 576×288 @ 144px）へパッキングし、メッセージ枠プレビュー確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["entries", "outDir"],
      properties: {
        name: { type: "string", description: "出力名（既定 Faces）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        entries: { type: "array", description: "ポートレートパスまたはエントリ定義の配列" },
        faceSize: { type: "integer", description: "1 枠サイズ（既定 144）" },
        scale: { type: "integer" },
        bgColor: { type: "string", description: "背景塗りつぶし色 #RRGGBB" },
        allClips: { type: "boolean" },
        allVariants: { type: "boolean" },
      },
    },
  },
  {
    name: "px_rpgmaker_window",
    description:
      "RPG ツクール MZ img/system/Window.png（192×192px）を 6 テーマまたは draw.nineSlice から生成し、実機ウィンドウプレビュー確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["outDir"],
      properties: {
        name: { type: "string", description: "出力名（既定 Window）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        theme: { type: "string", enum: [...RPGMAKER_WINDOW_THEMES], description: "テーマ名" },
        frameFile: { type: "string", description: "枠取り込み元 draw.nineSlice *.px.json パス" },
        pattern: { type: "string", enum: [...RPGMAKER_WINDOW_PATTERNS], description: "背景タイル模様" },
        pixelScale: { type: "integer", enum: [1, 2, 3], description: "ドット拡大倍率" },
        variant: { type: "string" },
      },
    },
  },
  {
    name: "px_rpgmaker_sv_actor",
    description:
      "RPG ツクール MZ img/sv_actors/（9×6 列優先・18 モーション × 3 コマ）を自動クリップ割当＆補完で生成し、確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["file", "outDir"],
      properties: {
        file: { type: "string", description: "対象キャラクター *.px.json パス" },
        name: { type: "string", description: "出力名（既定 Actor1_1）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        cellSize: { type: "integer", description: "セルサイズ（既定 64）" },
        scale: { type: "integer" },
        direction: { type: "string", enum: [...VALID_DIRECTIONS] },
        flipX: { type: "boolean" },
        variant: { type: "string" },
        allVariants: { type: "boolean" },
      },
    },
  },
  {
    name: "px_rpgmaker_tier4",
    description:
      "RPG ツクール MZ Tier 4 素材（weapons / states / balloon / enemies / battleback）を生成し、確認シート PNG（base64）とメタ JSON を返す。",
    inputSchema: {
      type: "object",
      required: ["kind", "outDir"],
      properties: {
        kind: { type: "string", enum: ["weapons", "states", "balloon", "enemies", "battleback"] },
        name: { type: "string", description: "出力名（省略時は規格既定名）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        entries: { type: "array", description: "weapons / states / balloon / enemies 用の入力パス・設定配列" },
        file: { type: "string", description: "battleback 用の *.px.json または *.scene.px.json パス" },
        view: { type: "string", enum: ["front", "sv"], description: "enemies 用（front=img/enemies/, sv=img/sv_enemies/）" },
        layer: { type: "integer", enum: [1, 2], description: "battleback 用（1=床, 2=壁/遠景）" },
        fit: { type: "string", enum: ["cover", "contain", "tile"], description: "battleback フィット方式" },
        scenePreset: { type: "string", enum: [...VALID_LIGHTING_PRESETS], description: "battleback がシーン時の時間帯プリセット" },
        basePngPath: { type: "string", description: "states / balloon 非破壊追記用の既存 PNG パス" },
        allowOverwriteBase: { type: "boolean" },
        scale: { type: "integer" },
        flipX: { type: "boolean" },
        shadow: { type: "boolean" },
        allVariants: { type: "boolean" },
      },
    },
  },
  {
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
  },
  {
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
  },
  {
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
  },
] as const;

const RESOURCE_DEFINITIONS = [
  {
    uri: "pxgraph://skill",
    name: "pxgraph AI Skill Guide",
    description: "pxgraph を使ったピクセルアート制作ワークフロー・設計指針・品質基準（SKILL.md）",
    mimeType: "text/markdown",
  },
  {
    uri: "pxgraph://format",
    name: "pxgraph File Format Reference",
    description: "*.px.json フォーマット完全リファレンス（canvas / palette / params / vars / rig / style / clips / variants / extends / motion）",
    mimeType: "text/markdown",
  },
  {
    uri: "pxgraph://nodes",
    name: "pxgraph Nodes Catalog",
    description: `全 ${ALL_NODES.length} ノードの入力・パラメータ・説明カタログ（自動生成）`,
    mimeType: "text/markdown",
  },
] as const;

function makeImageLoader(graphPath: string): ImageLoader {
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

function findRepoAsset(relPath: string): string | null {
  for (const prefix of ["../../../", "../../", "../../../../"]) {
    const candidate = fileURLToPath(new URL(prefix + relPath, import.meta.url));
    if (existsSync(candidate)) return candidate;
  }
  const cwdCandidate = resolve(relPath);
  return existsSync(cwdCandidate) ? cwdCandidate : null;
}

function stripExt(filePath: string): string {
  const base = basename(filePath);
  if (base.endsWith(".px.json")) return base.slice(0, -".px.json".length);
  if (base.endsWith(".json")) return base.slice(0, -".json".length);
  return base;
}

function parseSetValue(raw: unknown): JsonValue {
  if (typeof raw === "boolean" || typeof raw === "number") return raw;
  if (Array.isArray(raw)) return raw as JsonValue;
  if (typeof raw === "string") {
    if (raw === "true") return true;
    if (raw === "false") return false;
    const sizeMatch = raw.match(/^(\d+)x(\d+)$/i);
    if (sizeMatch) return [Number(sizeMatch[1]), Number(sizeMatch[2])];
    if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
    if (raw.startsWith("[") && raw.endsWith("]")) {
      try {
        return JSON.parse(raw) as JsonValue;
      } catch {
        return raw;
      }
    }
    return raw;
  }
  return String(raw);
}

function toOverridesMap(raw: unknown): Map<string, string> {
  const map = new Map<string, string>();
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v !== undefined && v !== null) map.set(k, String(v));
    }
  }
  return map;
}

function errResult(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

function callTool(name: string, args: Record<string, unknown>): ToolResult {
  if (name === "px_nodes") {
    const rawTypes = args.types;
    if (!Array.isArray(rawTypes) || rawTypes.length === 0) {
      return { content: [{ type: "text", text: formatNodesList() }] };
    }
    const defs: NodeDef[] = [];
    for (const item of rawTypes) {
      const t = String(item);
      const def = NODE_MAP.get(t);
      if (!def) {
        const cand = suggest(t, ALL_NODES.map((n) => n.type));
        return errResult(
          `ERROR [E_NODE_TYPE] 未知のノード種類 "${t}" です。${cand ? `修正方法: "${cand}" の打ち間違いですか？` : ""}`,
        );
      }
      defs.push(def);
    }
    return { content: [{ type: "text", text: formatNodeDetail(defs) }] };
  }

  if (name === "px_validate") {
    const file = typeof args.file === "string" ? args.file : undefined;
    const inlineText = typeof args.text === "string" ? args.text : undefined;
    if (!file && inlineText === undefined) {
      return errResult("ERROR [E_CLI] px_validate: file または text のどちらかを指定してください。");
    }
    let text: string;
    if (inlineText !== undefined) {
      text = inlineText;
    } else {
      if (!existsSync(file!)) {
        return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);
      }
      text = readFileSync(file!, "utf8");
    }
    const compiled = compileGraphText(text, {
      ...(file ? { loadImage: makeImageLoader(file), loadStyle: makeStyleLoader(file), loadGraph: makeGraphLoader(file), basePath: resolve(file) } : {}),
    });
    const payload = {
      ok: Boolean(compiled.graph),
      file: file ?? null,
      canvas: compiled.graph?.canvas ?? null,
      nodeCount: compiled.graph?.nodes.size ?? 0,
      issues: compiled.issues,
    };
    return {
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      ...(compiled.graph ? {} : { isError: true }),
    };
  }

  if (name === "px_render") {
    const file = typeof args.file === "string" ? args.file : "";
    if (!file) return errResult("ERROR [E_CLI] px_render: file を指定してください。");
    if (!existsSync(file)) return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);

    const nodeId = typeof args.node === "string" && args.node.length > 0 ? args.node : undefined;
    const overrides = toOverridesMap(args.set);
    const clip = typeof args.clip === "string" && args.clip.length > 0 ? args.clip : undefined;
    const direction = typeof args.direction === "string" && isDirection4(args.direction) ? args.direction : undefined;
    const variant = typeof args.variant === "string" && args.variant.length > 0 ? args.variant : undefined;
    const locale = typeof args.locale === "string" && args.locale.length > 0 ? args.locale : undefined;
    const lookRaw = typeof args.look === "string" ? args.look : undefined;
    let lookOverride: LookPreset | undefined;
    if (lookRaw !== undefined) {
      if (!isLookPreset(lookRaw)) {
        return errResult(`ERROR [E_CLI] px_render: 未対応の look "${lookRaw}" です（指定可能: ${LOOK_PRESETS.join(", ")}）。`);
      }
      lookOverride = lookRaw;
    }
    const showValue = Boolean(args.showValue);
    const showAnchor = Boolean(args.showAnchor);
    const themeOpt = args.theme === "light" || args.theme === "both" ? args.theme : "dark";
    const outDir = typeof args.outDir === "string" && args.outDir.length > 0 ? resolve(args.outDir) : undefined;

    const text = readFileSync(file, "utf8");
    const compiled = compileGraphText(text, {
      loadImage: makeImageLoader(file),
      loadStyle: makeStyleLoader(file),
      loadGraph: makeGraphLoader(file),
      basePath: resolve(file),
      ...(overrides.size > 0 ? { overrides } : {}),
      ...(clip ? { clip } : {}),
      ...(direction ? { direction } : {}),
      ...(variant ? { variant } : {}),
      ...(locale ? { locale } : {}),
      ...(lookOverride ? { lookOverride } : {}),
    });
    if (!compiled.graph) {
      return errResult(JSON.stringify({ ok: false, file, issues: compiled.issues }, null, 2));
    }
    if (nodeId && !compiled.graph.nodes.has(nodeId)) {
      const cand = suggest(nodeId, compiled.graph.nodes.keys());
      return errResult(
        `ERROR [E_NODE_REF] ノード "${nodeId}" が見つかりません。${cand ? `修正方法: "${cand}" の打ち間違いですか？` : ""}`,
      );
    }

    const res = renderGraph(compiled.graph, nodeId);
    const sc = scoreRender(compiled.graph, res, compiled.issues);
    const baseName = stripExt(file);
    const themes: SheetTheme[] = themeOpt === "both" ? ["dark", "light"] : [themeOpt];
    const content: McpContent[] = [];

    if (outDir) mkdirSync(outDir, { recursive: true });
    for (const th of themes) {
      const sheet = buildContactSheet(res.frames, compiled.graph.canvas, {
        theme: th,
        showAnchor,
        showValue,
        allColorsHex: res.diagnostics.allColorsHex,
        title: nodeId ? `${baseName} [${nodeId}]` : `${baseName}${clip ? `:${clip}` : ""}${variant ? ` (${variant})` : ""}`,
      });
      const png = encodePng(sheet.width, sheet.height, sheet.rgba);
      if (outDir) {
        const fname = th === "dark" ? `${baseName}.contact.png` : `${baseName}.contact.light.png`;
        writeFileSync(join(outDir, fname), png);
      }
      content.push({
        type: "image",
        mimeType: "image/png",
        data: Buffer.from(png).toString("base64"),
      });
    }

    content.push({
      type: "text",
      text: JSON.stringify(
        {
          ok: true,
          file,
          node: nodeId ?? null,
          clip: clip ?? null,
          direction: direction ?? compiled.graph.activeDirection ?? null,
          variant: variant ?? null,
          look: lookOverride ?? compiled.graph.look ?? "none",
          canvas: compiled.graph.canvas,
          diagnostics: res.diagnostics,
          score: sc,
          compileIssues: compiled.issues,
          ...(res.events && res.events.length > 0 ? { events: res.events } : {}),
          ...(outDir ? { outDir } : {}),
        },
        null,
        2,
      ),
    });
    return { content };
  }

  if (name === "px_score") {
    const file = typeof args.file === "string" ? args.file : "";
    if (!file) return errResult("ERROR [E_CLI] px_score: file を指定してください。");
    if (!existsSync(file)) return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);
    const clip = typeof args.clip === "string" && args.clip.length > 0 ? args.clip : undefined;
    const direction = typeof args.direction === "string" && isDirection4(args.direction) ? args.direction : undefined;
    const variant = typeof args.variant === "string" && args.variant.length > 0 ? args.variant : undefined;
    const compiled = compileGraphText(readFileSync(file, "utf8"), {
      loadImage: makeImageLoader(file),
      loadStyle: makeStyleLoader(file),
      loadGraph: makeGraphLoader(file),
      basePath: resolve(file),
      ...(clip ? { clip } : {}),
      ...(direction ? { direction } : {}),
      ...(variant ? { variant } : {}),
    });
    if (!compiled.graph) {
      return errResult(JSON.stringify({ ok: false, file, issues: compiled.issues }, null, 2));
    }
    const res = renderGraph(compiled.graph);
    const sc = scoreRender(compiled.graph, res, compiled.issues);
    return {
      content: [{ type: "text", text: JSON.stringify({ file, clip: clip ?? null, variant: variant ?? null, ...sc }, null, 2) }],
    };
  }

  if (name === "px_set") {
    const file = typeof args.file === "string" ? args.file : "";
    const changesObj = args.changes;
    if (!file || !changesObj || typeof changesObj !== "object" || Array.isArray(changesObj)) {
      return errResult("ERROR [E_CLI] px_set: file と changes オブジェクトを指定してください。");
    }
    if (!existsSync(file)) return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);
    const entries = Object.entries(changesObj as Record<string, unknown>);
    if (entries.length === 0) return errResult("ERROR [E_CLI] px_set: changes が空です。");

    const original = readFileSync(file, "utf8");
    const initial = compileGraphText(original, {
      loadImage: makeImageLoader(file),
      loadStyle: makeStyleLoader(file),
      loadGraph: makeGraphLoader(file),
      basePath: resolve(file),
    });
    if (!initial.graph) {
      return errResult(JSON.stringify({ ok: false, file, issues: initial.issues }, null, 2));
    }

    let updated = original;
    const parsedRoot = JSON.parse(original) as Record<string, unknown>;
    const applied: Record<string, JsonValue> = {};

    for (const [key, rawVal] of entries) {
      const val = parseSetValue(rawVal);
      if (key.startsWith("canvas.")) {
        const sub = key.slice("canvas.".length);
        updated = patchJsonPath(updated, ["canvas", sub], val);
        applied[key] = val;
      } else if (initial.graph.params.has(key)) {
        const rawParams = parsedRoot.params as Record<string, unknown>;
        const isLong = typeof rawParams?.[key] === "object" && rawParams[key] !== null && !Array.isArray(rawParams[key]);
        updated = patchJsonPath(updated, isLong ? ["params", key, "value"] : ["params", key], val);
        applied[key] = val;
      } else {
        const cand = suggest(key, [
          ...initial.graph.params.keys(),
          "canvas.size",
          "canvas.frames",
          "canvas.fps",
          "canvas.loop",
          "canvas.tile",
        ]);
        return errResult(
          `ERROR [E_PARAM] パラメータ "${key}" は存在しません。${cand ? `修正方法: "${cand}" の打ち間違いですか？` : ""}`,
        );
      }
    }

    const recheck = compileGraphText(updated, {
      loadImage: makeImageLoader(file),
      loadStyle: makeStyleLoader(file),
      loadGraph: makeGraphLoader(file),
      basePath: resolve(file),
    });
    if (!recheck.graph) {
      return errResult(
        JSON.stringify({ ok: false, message: "書き換え後の検証に失敗したためファイルは未変更です。", issues: recheck.issues }, null, 2),
      );
    }

    writeFileSync(file, updated, "utf8");
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ ok: true, file, applied, issues: recheck.issues }, null, 2),
        },
      ],
    };
  }

  if (name === "px_diff") {
    const before = typeof args.before === "string" ? args.before : "";
    const after = typeof args.after === "string" && args.after.length > 0 ? args.after : before;
    const overrides = toOverridesMap(args.set);
    if (!before) return errResult("ERROR [E_CLI] px_diff: before ファイルを指定してください。");
    if (!existsSync(before)) return errResult(`ERROR [E_IO] ${before}: ファイルが見つかりません。`);
    if (!existsSync(after)) return errResult(`ERROR [E_IO] ${after}: ファイルが見つかりません。`);
    if (after === before && overrides.size === 0) {
      return errResult("ERROR [E_CLI] px_diff: after ファイルか set 上書きのいずれかを指定してください。");
    }

    const c1 = compileGraphText(readFileSync(before, "utf8"), {
      loadImage: makeImageLoader(before),
      loadStyle: makeStyleLoader(before),
      loadGraph: makeGraphLoader(before),
      basePath: resolve(before),
    });
    if (!c1.graph) return errResult(JSON.stringify({ ok: false, file: before, issues: c1.issues }, null, 2));

    const c2 = compileGraphText(readFileSync(after, "utf8"), {
      loadImage: makeImageLoader(after),
      loadStyle: makeStyleLoader(after),
      loadGraph: makeGraphLoader(after),
      basePath: resolve(after),
      ...(overrides.size > 0 ? { overrides } : {}),
    });
    if (!c2.graph) return errResult(JSON.stringify({ ok: false, file: after, issues: c2.issues }, null, 2));

    const r1 = renderGraph(c1.graph);
    const r2 = renderGraph(c2.graph);
    const diff = buildDiffSheet(r1.frames, r2.frames, `DIFF ${stripExt(before)}`);
    const png = encodePng(diff.sheet.width, diff.sheet.height, diff.sheet.rgba);

    return {
      content: [
        { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
        {
          type: "text",
          text: JSON.stringify(
            {
              before,
              after,
              overrides: Object.fromEntries(overrides),
              changedFrames: diff.changedFrames,
              changedPixels: diff.changedPixels,
              totalPixels: diff.totalPixels,
              changedRatio: Number((diff.changedPixels / Math.max(1, diff.totalPixels)).toFixed(4)),
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  if (name === "px_check_world") {
    const dir = typeof args.dir === "string" ? args.dir : "";
    if (!dir) return errResult("ERROR [E_CLI] px_check_world: dir を指定してください。");
    if (!existsSync(dir)) return errResult(`ERROR [E_IO] ${dir}: 対象フォルダが見つかりません。`);
    const styleFile = typeof args.style === "string" && args.style.length > 0 ? args.style : undefined;
    const theme: SheetTheme = args.theme === "light" ? "light" : "dark";

    const { report, entries } = analyzeWorld(dir, { ...(styleFile ? { styleFile } : {}) });
    if (entries.length === 0) {
      return errResult(`ERROR [E_IO] ${dir}: 有効な *.px.json が見つかりません。`);
    }
    const lineup = buildWorldLineupSheet(entries, theme, `WORLD LINEUP (${entries.length} ASSETS)`);
    const png = encodePng(lineup.width, lineup.height, lineup.rgba);

    return {
      content: [
        { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
        { type: "text", text: JSON.stringify(report, null, 2) },
      ],
    };
  }

  // Phase 13 MCP v2 追加 7 ツール
  if (name === "px_sweep") {
    const file = typeof args.file === "string" ? args.file : "";
    const param = typeof args.param === "string" ? args.param : "";
    const values = Array.isArray(args.values) ? args.values.map((v) => String(v)) : [];
    if (!file || !param || values.length === 0) return errResult("ERROR [E_CLI] px_sweep: file / param / values を指定してください。");
    if (!existsSync(file)) return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);
    const theme: SheetTheme = args.theme === "light" ? "light" : "dark";
    const text = readFileSync(file, "utf8");
    const rows: ComparisonRowEntry[] = [];
    for (const v of values) {
      const c = compileGraphText(text, {
        loadImage: makeImageLoader(file),
        loadStyle: makeStyleLoader(file),
        loadGraph: makeGraphLoader(file),
        basePath: resolve(file),
        overrides: new Map([[param, v]]),
      });
      if (!c.graph) return errResult(JSON.stringify({ ok: false, param, value: v, issues: c.issues }, null, 2));
      const r = renderGraph(c.graph);
      rows.push({ label: `${param}=${v}`, frames: r.frames });
    }
    const sheet = buildComparisonSheet(rows, theme, `SWEEP ${stripExt(file)} (${param})`);
    const png = encodePng(sheet.width, sheet.height, sheet.rgba);
    return {
      content: [
        { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
        { type: "text", text: JSON.stringify({ ok: true, file, param, values }, null, 2) },
      ],
    };
  }

  if (name === "px_recolor") {
    const file = typeof args.file === "string" ? args.file : "";
    if (!file || !existsSync(file)) return errResult(`ERROR [E_IO] px_recolor: ファイル "${file}" が見つかりません。`);
    const original = readFileSync(file, "utf8");
    const res = recolorGraphText(original, {
      ...(typeof args.palette === "string" ? { palette: args.palette } : {}),
      ...(typeof args.hue === "number" ? { hueShift: args.hue } : {}),
      ...(typeof args.sat === "number" ? { satShift: args.sat } : {}),
      ...(typeof args.light === "number" ? { lightShift: args.light } : {}),
    });
    const outFile = typeof args.outFile === "string" && args.outFile.length > 0 ? resolve(args.outFile) : undefined;
    if (outFile) {
      mkdirSync(dirname(outFile), { recursive: true });
      writeFileSync(outFile, res.text, "utf8");
    }
    const c = compileGraphText(res.text, {
      loadImage: makeImageLoader(file),
      loadStyle: makeStyleLoader(file),
      loadGraph: makeGraphLoader(file),
      basePath: resolve(file),
    });
    if (!c.graph) return errResult(JSON.stringify({ ok: false, issues: c.issues }, null, 2));
    const r = renderGraph(c.graph);
    const sheet = buildContactSheet(r.frames, c.graph.canvas, { theme: "dark", allColorsHex: r.diagnostics.allColorsHex, title: `RECOLOR ${stripExt(file)}` });
    const png = encodePng(sheet.width, sheet.height, sheet.rgba);
    return {
      content: [
        { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
        { type: "text", text: JSON.stringify({ ok: true, file, outFile: outFile ?? null, changedCount: res.changes.length }, null, 2) },
      ],
    };
  }

  if (name === "px_export") {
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
      const clips: ExportClipSpec[] = [];
      const slotMap = new Map<string, { z: number; frames: PixelBuffer[] }>();
      for (const [cName, cDef] of probe.graph.clips) {
        const cc = compileGraphText(text, { ...baseOpts, clip: cName });
        if (!cc.graph) return errResult(JSON.stringify({ ok: false, clip: cName, issues: cc.issues }, null, 2));
        const rr = renderGraph(cc.graph);
        const from = frames.length;
        frames.push(...rr.frames);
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
      const packed = packSheet(frames, 0, 0, 1);
      sheet = {
        name: assetName,
        source: basename(file),
        png: encodePng(packed.buffer.width, packed.buffer.height, packed.buffer.rgba),
        width: packed.buffer.width,
        height: packed.buffer.height,
        frameWidth: probe.graph.canvas.width,
        frameHeight: probe.graph.canvas.height,
        scale: 1,
        fps: probe.graph.canvas.fps,
        ...(flatDurations && flatDurations.length === packed.rects.length ? { frameDurations: flatDurations } : {}),
        loop: probe.graph.canvas.loop,
        tile: probe.graph.canvas.tile,
        anchorPx: probe.graph.canvas.anchor,
        rects: packed.rects,
        clips,
        rawFrames: frames,
        ...meta,
        ...(dir4Result && dir4Result.events.length > 0 ? { events: dir4Result.events } : {}),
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
    if (typeof args.codegen === "string" && (CODEGEN_TARGETS as readonly string[]).includes(args.codegen)) {
      const target = args.codegen as CodegenTarget;
      const code = generateCatalogCode(target, [exported.entry], { format: fmt });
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
  }

  if (name === "px_trace") {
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
  }

  if (name === "px_import_fx") {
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
  }

  if (name === "px_compose") {
    const file = typeof args.file === "string" ? args.file : "";
    if (!file || !existsSync(file)) return errResult(`ERROR [E_IO] px_compose: シーンファイル "${file}" が見つかりません。`);
    const compiled = compileSceneText(readFileSync(file, "utf8"));
    if (!compiled.scene) return errResult(JSON.stringify({ ok: false, issues: compiled.issues }, null, 2));
    const presetOverride: SceneLightingPreset | undefined =
      typeof args.preset === "string" && isSceneLightingPreset(args.preset) ? args.preset : undefined;
    const lookOverride: LookPreset | undefined =
      typeof args.look === "string" && isLookPreset(args.look) ? args.look : undefined;

    const baseDir = dirname(resolve(file));
    const loader: SceneAssetLoader = (req) => {
      const full = isAbsolute(req.graph) ? req.graph : resolve(baseDir, req.graph);
      if (!existsSync(full)) return { error: `missing ${full}` };
      const overrides = req.set ? new Map(Object.entries(req.set)) : undefined;
      const cc = compileGraphText(readFileSync(full, "utf8"), {
        loadImage: makeImageLoader(full),
        loadStyle: makeStyleLoader(full),
        loadGraph: makeGraphLoader(full),
        basePath: full,
        ...(req.clip ? { clip: req.clip } : {}),
        ...(req.variant ? { variant: req.variant } : {}),
        ...(overrides && overrides.size > 0 ? { overrides } : {}),
      });
      if (!cc.graph) return { error: "compile failed" };
      const rr = renderGraph(cc.graph);
      return {
        graphPath: full,
        width: cc.graph.canvas.width,
        height: cc.graph.canvas.height,
        frames: cc.graph.canvas.frames,
        fps: cc.graph.canvas.fps,
        loop: cc.graph.canvas.loop,
        anchor: cc.graph.canvas.anchor,
        render: rr,
      };
    };

    const res = composeScene(compiled.scene, loader, {
      ...(presetOverride ? { lightingPresetOverride: presetOverride } : {}),
      ...(lookOverride ? { lookOverride } : {}),
    });
    if (res.issues.some((i) => i.severity === "error")) return errResult(JSON.stringify({ ok: false, issues: res.issues }, null, 2));
    const png = encodePng(res.width, res.height, res.frames[0]!.rgba);
    if (typeof args.outDir === "string" && args.outDir.length > 0) {
      const od = resolve(args.outDir);
      mkdirSync(od, { recursive: true });
      writeFileSync(join(od, `${stripExt(file)}.png`), png);
    }
    return {
      content: [
        { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
        { type: "text", text: JSON.stringify({ ok: true, file, preset: presetOverride ?? compiled.scene.lighting.preset, stats: res.stats }, null, 2) },
      ],
    };
  }

  if (name === "px_optimize_tiles") {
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
  }

  if (name === "px_critique") {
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
      ...(clip ? { clip } : {}),
      ...(variant ? { variant } : {}),
      ...(direction ? { direction } : {}),
    });
    if (!compiled.graph) {
      return errResult(JSON.stringify({ ok: false, file, issues: compiled.issues }, null, 2));
    }
    const res = renderGraph(compiled.graph);
    const report = critiqueRender(compiled.graph, res, compiled.issues);
    const stem = [stripExt(absFile), clip, variant, direction].filter(Boolean).join("-");
    const sheet = buildCritiqueContactSheet(compiled.graph, res.frames, report, stem);
    const png = encodePng(sheet.width, sheet.height, sheet.rgba);
    return {
      content: [
        { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
        { type: "text", text: JSON.stringify({ ok: true, file: absFile, ...report }, null, 2) },
      ],
    };
  }

  if (name === "px_decompose") {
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
  }

  if (name === "px_export_rom") {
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
  }

  if (name === "px_ingest") {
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
      const rawDecoded = decodePng(readFileSync(resolve(rawInputs[0]!)));
      const compiledCheck = compileGraphText(res.graphText, {
        loadImage: makeImageLoader(res.outFile),
      });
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
  }

  if (name === "px_prompt_pack") {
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
  }

  if (name === "px_scene_inspect") {
    const file = typeof args.file === "string" ? args.file : "";
    if (!file) return errResult("ERROR [E_CLI] px_scene_inspect: file を指定してください。");
    if (!existsSync(file)) return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);
    const absScene = resolve(file);
    const compiled = compileSceneText(readFileSync(absScene, "utf8"));
    if (!compiled.scene) {
      return errResult(`ERROR [E_SCENE] ${JSON.stringify(compiled.issues)}`);
    }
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
      const baseDir = dirname(absScene);
      const loader: SceneAssetLoader = (req) => {
        const full = isAbsolute(req.graph) ? req.graph : resolve(baseDir, req.graph);
        if (!existsSync(full)) return { error: `missing ${full}` };
        const overrides = req.set ? new Map(Object.entries(req.set)) : undefined;
        const cc = compileGraphText(readFileSync(full, "utf8"), {
          loadImage: makeImageLoader(full),
          loadStyle: makeStyleLoader(full),
          loadGraph: makeGraphLoader(full),
          basePath: full,
          ...(req.clip ? { clip: req.clip } : {}),
          ...(req.variant ? { variant: req.variant } : {}),
          ...(overrides && overrides.size > 0 ? { overrides } : {}),
        });
        if (!cc.graph) return { error: "compile failed" };
        const rr = renderGraph(cc.graph);
        return {
          graphPath: full,
          width: cc.graph.canvas.width,
          height: cc.graph.canvas.height,
          frames: cc.graph.canvas.frames,
          fps: cc.graph.canvas.fps,
          loop: cc.graph.canvas.loop,
          anchor: cc.graph.canvas.anchor,
          render: rr,
        };
      };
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
  }

  // Phase 33: MCP v4 RPG ツクール MZ 引数厳密バリデータ群（不正型・範囲外・未知 enum をサイレント無視せず E_CLI で即拒否）
  const readOptBool = (tool: string, key: string): { ok: true; value: boolean | undefined } | { ok: false; err: ToolResult } => {
    const v = args[key];
    if (v === undefined) return { ok: true, value: undefined };
    if (typeof v !== "boolean") return { ok: false, err: errResult(`ERROR [E_CLI] ${tool}: ${key} は true / false で指定してください。`) };
    return { ok: true, value: v };
  };
  const readOptInt = (
    tool: string,
    key: string,
    min: number,
    max: number,
  ): { ok: true; value: number | undefined } | { ok: false; err: ToolResult } => {
    const v = args[key];
    if (v === undefined) return { ok: true, value: undefined };
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
      return { ok: false, err: errResult(`ERROR [E_CLI] ${tool}: ${key} (${String(v)}) は ${min}〜${max} の整数で指定してください。`) };
    }
    return { ok: true, value: v };
  };
  const readOptStr = (
    tool: string,
    key: string,
    allowEmpty = false,
  ): { ok: true; value: string | undefined } | { ok: false; err: ToolResult } => {
    const v = args[key];
    if (v === undefined) return { ok: true, value: undefined };
    if (typeof v !== "string" || (!allowEmpty && !v.trim())) {
      return { ok: false, err: errResult(`ERROR [E_CLI] ${tool}: ${key} は${allowEmpty ? "" : "空でない"}文字列で指定してください。`) };
    }
    return { ok: true, value: allowEmpty ? v : v.trim() };
  };
  const checkAllowedKeys = (tool: string, allowed: ReadonlySet<string>): ToolResult | null => {
    for (const k of Object.keys(args)) {
      if (!allowed.has(k)) {
        return errResult(`ERROR [E_CLI] ${tool}: 未対応の引数 "${k}" が指定されました。`);
      }
    }
    return null;
  };

  if (name === "px_rpgmaker_tiles") {
    const outDirRes = readOptStr(name, "outDir");
    if (!outDirRes.ok) return outDirRes.err;
    if (!outDirRes.value) return errResult("ERROR [E_CLI] px_rpgmaker_tiles: outDir を指定してください。");
    if (!args.sheets || typeof args.sheets !== "object" || Array.isArray(args.sheets)) {
      return errResult("ERROR [E_CLI] px_rpgmaker_tiles: sheets オブジェクト（A1〜A5/B〜E）を指定してください。");
    }
    const nameRes = readOptStr(name, "name");
    if (!nameRes.ok) return nameRes.err;
    if (args.tileSize !== undefined && (typeof args.tileSize !== "number" || !isRpgMakerTileSize(args.tileSize))) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_tiles: tileSize (${String(args.tileSize)}) は ${RPGMAKER_TILE_SIZES.join(" / ")} のいずれかを指定してください。`);
    }
    const scaleRes = readOptInt(name, "scale", 1, 16);
    if (!scaleRes.ok) return scaleRes.err;
    const allVarRes = readOptBool(name, "allVariants");
    if (!allVarRes.ok) return allVarRes.err;
    const tilesetJsonRes = readOptBool(name, "tilesetJson");
    if (!tilesetJsonRes.ok) return tilesetJsonRes.err;
    const tilesetIdRes = readOptInt(name, "tilesetId", 1, 9999);
    if (!tilesetIdRes.ok) return tilesetIdRes.err;
    if (args.tilesetMode !== undefined && args.tilesetMode !== 0 && args.tilesetMode !== 1) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_tiles: tilesetMode (${String(args.tilesetMode)}) は 0 または 1 を指定してください。`);
    }
    const tilesetNoteRes = readOptStr(name, "tilesetNote", true);
    if (!tilesetNoteRes.ok) return tilesetNoteRes.err;
    const patchMzRes = readOptStr(name, "patchMzProject");
    if (!patchMzRes.ok) return patchMzRes.err;
    const initDbRes = readOptBool(name, "initMzDb");
    if (!initDbRes.ok) return initDbRes.err;

    const baseDir = process.cwd();
    const sheets: Partial<Record<RpgMakerSheetKind, RpgMakerTilesetConfigEntry[]>> = {};
    try {
      for (const [k, v] of Object.entries(args.sheets as Record<string, unknown>)) {
        const up = k.toUpperCase();
        if (!isRpgMakerSheetKind(up)) {
          return errResult(`ERROR [E_CLI] px_rpgmaker_tiles: 未知のシート種別 "${k}" です（${RPGMAKER_SHEET_KINDS.join(", ")}）。`);
        }
        if (sheets[up] !== undefined) {
          return errResult(`ERROR [E_CLI] px_rpgmaker_tiles: シート種別 "${up}" が重複指定されています。`);
        }
        sheets[up] = parseRpgMakerSheetEntries(v as JsonValue, baseDir, `sheets.${k}`, up);
      }
    } catch (err) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_tiles: ${err instanceof Error ? err.message : String(err)}`);
    }
    const tileSize = (args.tileSize as number | undefined) ?? 48;
    const tilesetMode = args.tilesetMode as 0 | 1 | undefined;
    try {
      const summary = runRpgMakerTilesetJob({
        name: nameRes.value ?? "Tileset",
        outDir: resolve(outDirRes.value),
        tileSize: tileSize as 16 | 24 | 32 | 48,
        ...(scaleRes.value !== undefined ? { defaultScale: scaleRes.value } : {}),
        defaultAllVariants: allVarRes.value === true,
        baseDir,
        sheets,
        ...(tilesetJsonRes.value === true ? { tilesetJson: true } : {}),
        ...(tilesetIdRes.value !== undefined ? { tilesetId: tilesetIdRes.value } : {}),
        ...(tilesetMode !== undefined ? { tilesetMode } : {}),
        ...(tilesetNoteRes.value !== undefined ? { tilesetNote: tilesetNoteRes.value } : {}),
        ...(patchMzRes.value ? { patchMzProject: resolve(patchMzRes.value) } : {}),
        ...(initDbRes.value === true ? { initMzDb: true } : {}),
      });
      const content: McpContent[] = [];
      for (const s of summary.sheets.slice(0, 3)) {
        if (s.simDark && existsSync(s.simDark)) {
          content.push({ type: "image", mimeType: "image/png", data: readFileSync(s.simDark).toString("base64") });
        }
      }
      content.push({ type: "text", text: JSON.stringify({ ok: true, ...summary }, null, 2) });
      return { content };
    } catch (err) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_tiles: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (name === "px_rpgmaker_chars") {
    const outDirRes = readOptStr(name, "outDir");
    if (!outDirRes.ok) return outDirRes.err;
    if (!outDirRes.value || !Array.isArray(args.entries)) {
      return errResult("ERROR [E_CLI] px_rpgmaker_chars: entries 配列と outDir を指定してください。");
    }
    const nameRes = readOptStr(name, "name");
    if (!nameRes.ok) return nameRes.err;
    const objRes = readOptBool(name, "object");
    if (!objRes.ok) return objRes.err;
    if (args.objectAnimation !== undefined && args.objectAnimation !== "loop" && args.objectAnimation !== "step4") {
      return errResult(`ERROR [E_CLI] px_rpgmaker_chars: objectAnimation (${String(args.objectAnimation)}) は loop / step4 を指定してください。`);
    }
    if (objRes.value === false && args.objectAnimation !== undefined) {
      return errResult("ERROR [E_CLI] px_rpgmaker_chars: object: false と objectAnimation は同時に指定できません。");
    }
    if (args.tileSize !== undefined && (typeof args.tileSize !== "number" || !isRpgMakerTileSize(args.tileSize))) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_chars: tileSize (${String(args.tileSize)}) は ${RPGMAKER_TILE_SIZES.join(" / ")} を指定してください。`);
    }
    const scaleRes = readOptInt(name, "scale", 1, 16);
    if (!scaleRes.ok) return scaleRes.err;
    const clipRes = readOptStr(name, "clip");
    if (!clipRes.ok) return clipRes.err;
    const allVarRes = readOptBool(name, "allVariants");
    if (!allVarRes.ok) return allVarRes.err;

    const baseDir = process.cwd();
    try {
      const entries = parseRpgMakerCharEntries(args.entries as JsonValue, baseDir, "entries");
      const res = runRpgMakerCharsJob({
        name: nameRes.value ?? "Actors",
        outDir: resolve(outDirRes.value),
        baseDir,
        entries,
        ...(objRes.value === true ? { object: true } : {}),
        ...(args.objectAnimation ? { objectAnimation: args.objectAnimation as RpgMakerObjectAnimation } : {}),
        ...(args.tileSize !== undefined ? { tileSize: args.tileSize as 16 | 24 | 32 | 48 } : {}),
        ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
        ...(clipRes.value ? { clip: clipRes.value } : {}),
        allVariants: allVarRes.value === true,
      });
      const content: McpContent[] = [];
      if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
        content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
      }
      content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
      return { content };
    } catch (err) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_chars: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (name === "px_rpgmaker_icons") {
    const outDirRes = readOptStr(name, "outDir");
    if (!outDirRes.ok) return outDirRes.err;
    if (!outDirRes.value || !Array.isArray(args.entries)) {
      return errResult("ERROR [E_CLI] px_rpgmaker_icons: entries 配列と outDir を指定してください。");
    }
    const nameRes = readOptStr(name, "name");
    if (!nameRes.ok) return nameRes.err;
    if (args.iconSize !== undefined && (typeof args.iconSize !== "number" || !isRpgMakerIconSize(args.iconSize))) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_icons: iconSize (${String(args.iconSize)}) は ${RPGMAKER_ICON_SIZES.join(" / ")} を指定してください。`);
    }
    const basePngRes = readOptStr(name, "basePngPath");
    if (!basePngRes.ok) return basePngRes.err;
    const overwriteRes = readOptBool(name, "allowOverwriteBase");
    if (!overwriteRes.ok) return overwriteRes.err;
    const reserveZeroRes = readOptBool(name, "reserveZero");
    if (!reserveZeroRes.ok) return reserveZeroRes.err;
    const startIdxRes = readOptInt(name, "startIndex", 0, 4095);
    if (!startIdxRes.ok) return startIdxRes.err;
    const scaleRes = readOptInt(name, "scale", 1, 16);
    if (!scaleRes.ok) return scaleRes.err;
    const allVarRes = readOptBool(name, "allVariants");
    if (!allVarRes.ok) return allVarRes.err;

    const baseDir = process.cwd();
    try {
      const entries = parseRpgMakerIconEntries(args.entries as JsonValue, baseDir, "entries");
      const res = runRpgMakerIconsJob({
        name: nameRes.value ?? "IconSet",
        outDir: resolve(outDirRes.value),
        baseDir,
        entries,
        ...(args.iconSize !== undefined ? { iconSize: args.iconSize as RpgMakerIconSize } : {}),
        ...(basePngRes.value ? { basePngPath: resolve(basePngRes.value) } : {}),
        ...(overwriteRes.value === true ? { allowOverwriteBase: true } : {}),
        ...(reserveZeroRes.value !== undefined ? { reserveZero: reserveZeroRes.value } : {}),
        ...(startIdxRes.value !== undefined ? { startIndex: startIdxRes.value } : {}),
        ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
        allVariants: allVarRes.value === true,
      });
      const content: McpContent[] = [];
      if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
        content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
      }
      content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
      return { content };
    } catch (err) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_icons: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (name === "px_rpgmaker_faces") {
    const outDirRes = readOptStr(name, "outDir");
    if (!outDirRes.ok) return outDirRes.err;
    if (!outDirRes.value || !Array.isArray(args.entries)) {
      return errResult("ERROR [E_CLI] px_rpgmaker_faces: entries 配列と outDir を指定してください。");
    }
    const nameRes = readOptStr(name, "name");
    if (!nameRes.ok) return nameRes.err;
    const faceSizeRes = readOptInt(name, "faceSize", 16, 512);
    if (!faceSizeRes.ok) return faceSizeRes.err;
    const scaleRes = readOptInt(name, "scale", 1, 16);
    if (!scaleRes.ok) return scaleRes.err;
    const bgRes = readOptStr(name, "bgColor");
    if (!bgRes.ok) return bgRes.err;
    const allClipsRes = readOptBool(name, "allClips");
    if (!allClipsRes.ok) return allClipsRes.err;
    const allVarRes = readOptBool(name, "allVariants");
    if (!allVarRes.ok) return allVarRes.err;

    const baseDir = process.cwd();
    try {
      const entries = parseRpgMakerFaceEntries(args.entries as JsonValue, baseDir, "entries");
      const res = runRpgMakerFacesJob({
        name: nameRes.value ?? "Faces",
        outDir: resolve(outDirRes.value),
        baseDir,
        entries,
        ...(faceSizeRes.value !== undefined ? { faceSize: faceSizeRes.value } : {}),
        ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
        ...(bgRes.value ? { bgColor: bgRes.value } : {}),
        allClips: allClipsRes.value === true,
        allVariants: allVarRes.value === true,
      });
      const content: McpContent[] = [];
      if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
        content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
      }
      content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
      return { content };
    } catch (err) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_faces: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (name === "px_rpgmaker_window") {
    const outDirRes = readOptStr(name, "outDir");
    if (!outDirRes.ok) return outDirRes.err;
    if (!outDirRes.value) return errResult("ERROR [E_CLI] px_rpgmaker_window: outDir を指定してください。");
    const nameRes = readOptStr(name, "name");
    if (!nameRes.ok) return nameRes.err;
    if (args.theme !== undefined && (typeof args.theme !== "string" || !isRpgMakerWindowTheme(args.theme))) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_window: theme (${String(args.theme)}) は ${RPGMAKER_WINDOW_THEMES.join(" / ")} を指定してください。`);
    }
    if (args.pattern !== undefined && (typeof args.pattern !== "string" || !isRpgMakerWindowPattern(args.pattern))) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_window: pattern (${String(args.pattern)}) は ${RPGMAKER_WINDOW_PATTERNS.join(" / ")} を指定してください。`);
    }
    if (args.pixelScale !== undefined && args.pixelScale !== 1 && args.pixelScale !== 2 && args.pixelScale !== 3) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_window: pixelScale (${String(args.pixelScale)}) は 1 / 2 / 3 の整数で指定してください。`);
    }
    const frameFileRes = readOptStr(name, "frameFile");
    if (!frameFileRes.ok) return frameFileRes.err;
    const varRes = readOptStr(name, "variant");
    if (!varRes.ok) return varRes.err;

    try {
      const res = runRpgMakerWindowJob({
        name: nameRes.value ?? "Window",
        outDir: resolve(outDirRes.value),
        baseDir: process.cwd(),
        ...(args.theme ? { theme: args.theme as RpgMakerWindowTheme } : {}),
        ...(frameFileRes.value ? { frameFile: resolve(frameFileRes.value) } : {}),
        ...(args.pattern ? { pattern: args.pattern as RpgMakerWindowPattern } : {}),
        ...(args.pixelScale !== undefined ? { pixelScale: args.pixelScale as 1 | 2 | 3 } : {}),
        ...(varRes.value ? { variant: varRes.value } : {}),
      });
      const content: McpContent[] = [];
      if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
        content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
      }
      content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
      return { content };
    } catch (err) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_window: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (name === "px_rpgmaker_sv_actor") {
    const fileRes = readOptStr(name, "file");
    if (!fileRes.ok) return fileRes.err;
    const outDirRes = readOptStr(name, "outDir");
    if (!outDirRes.ok) return outDirRes.err;
    if (!fileRes.value || !outDirRes.value) return errResult("ERROR [E_CLI] px_rpgmaker_sv_actor: file と outDir を指定してください。");
    const nameRes = readOptStr(name, "name");
    if (!nameRes.ok) return nameRes.err;
    const cellSizeRes = readOptInt(name, "cellSize", 16, 512);
    if (!cellSizeRes.ok) return cellSizeRes.err;
    const scaleRes = readOptInt(name, "scale", 1, 16);
    if (!scaleRes.ok) return scaleRes.err;
    if (args.direction !== undefined && (typeof args.direction !== "string" || !isDirection4(args.direction))) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_sv_actor: direction (${String(args.direction)}) は ${VALID_DIRECTIONS.join(" / ")} を指定してください。`);
    }
    const flipXRes = readOptBool(name, "flipX");
    if (!flipXRes.ok) return flipXRes.err;
    const varRes = readOptStr(name, "variant");
    if (!varRes.ok) return varRes.err;
    const allVarRes = readOptBool(name, "allVariants");
    if (!allVarRes.ok) return allVarRes.err;

    try {
      const res = runRpgMakerSvActorJob({
        file: resolve(fileRes.value),
        name: nameRes.value ?? "Actor1_1",
        outDir: resolve(outDirRes.value),
        baseDir: process.cwd(),
        ...(cellSizeRes.value !== undefined ? { cellSize: cellSizeRes.value } : {}),
        ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
        ...(args.direction ? { direction: args.direction as "down" | "left" | "right" | "up" } : {}),
        ...(flipXRes.value !== undefined ? { flipX: flipXRes.value } : {}),
        ...(varRes.value ? { variant: varRes.value } : {}),
        allVariants: allVarRes.value === true,
      });
      const content: McpContent[] = [];
      if (res.sheets[0]?.contactDarkPath && existsSync(res.sheets[0].contactDarkPath)) {
        content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.sheets[0].contactDarkPath).toString("base64") });
      }
      content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
      return { content };
    } catch (err) {
      return errResult(`ERROR [E_CLI] px_rpgmaker_sv_actor: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (name === "px_rpgmaker_tier4") {
    const kindRes = readOptStr(name, "kind");
    if (!kindRes.ok) return kindRes.err;
    const outDirRes = readOptStr(name, "outDir");
    if (!outDirRes.ok) return outDirRes.err;
    if (!kindRes.value || !outDirRes.value) return errResult("ERROR [E_CLI] px_rpgmaker_tier4: kind と outDir を指定してください。");
    const kind = kindRes.value;
    const nameRes = readOptStr(name, "name");
    if (!nameRes.ok) return nameRes.err;
    const scaleRes = readOptInt(name, "scale", 1, 16);
    if (!scaleRes.ok) return scaleRes.err;
    const flipXRes = readOptBool(name, "flipX");
    if (!flipXRes.ok) return flipXRes.err;
    const shadowRes = readOptBool(name, "shadow");
    if (!shadowRes.ok) return shadowRes.err;
    const allVarRes = readOptBool(name, "allVariants");
    if (!allVarRes.ok) return allVarRes.err;
    const overwriteRes = readOptBool(name, "allowOverwriteBase");
    if (!overwriteRes.ok) return overwriteRes.err;
    const basePngRes = readOptStr(name, "basePngPath");
    if (!basePngRes.ok) return basePngRes.err;

    const baseDir = process.cwd();
    const content: McpContent[] = [];

    if (kind === "weapons") {
      const badKey = checkAllowedKeys(
        "px_rpgmaker_tier4(weapons)",
        new Set(["kind", "name", "outDir", "entries", "scale", "flipX", "allVariants"]),
      );
      if (badKey) return badKey;
      if (!Array.isArray(args.entries)) return errResult("ERROR [E_CLI] px_rpgmaker_tier4(weapons): entries 配列を指定してください。");
      try {
        const res = runRpgMakerWeaponsJob({
          name: nameRes.value ?? "Weapons",
          outDir: resolve(outDirRes.value),
          baseDir,
          entries: parseRpgMakerWeaponEntries(args.entries as JsonValue, baseDir, "entries"),
          ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
          ...(flipXRes.value !== undefined ? { flipX: flipXRes.value } : {}),
          allVariants: allVarRes.value === true,
        });
        if (res.pages[0]?.contactDarkPath && existsSync(res.pages[0].contactDarkPath)) {
          content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.pages[0].contactDarkPath).toString("base64") });
        }
        content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
        return { content };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(weapons): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (kind === "states" || kind === "balloon") {
      const badKey = checkAllowedKeys(
        `px_rpgmaker_tier4(${kind})`,
        new Set(["kind", "name", "outDir", "entries", "basePngPath", "allowOverwriteBase", "scale", "allVariants"]),
      );
      if (badKey) return badKey;
      if (!Array.isArray(args.entries)) return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(${kind}): entries 配列を指定してください。`);
      try {
        const res = runRpgMakerRowAnimJob({
          kind,
          name: nameRes.value ?? (kind === "states" ? "States" : "Balloon"),
          outDir: resolve(outDirRes.value),
          baseDir,
          entries: parseRpgMakerRowAnimEntries(args.entries as JsonValue, baseDir, "entries"),
          ...(basePngRes.value ? { basePngPath: resolve(basePngRes.value) } : {}),
          ...(overwriteRes.value === true ? { allowOverwriteBase: true } : {}),
          ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
          allVariants: allVarRes.value === true,
        });
        if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
          content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
        }
        content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
        return { content };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(${kind}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (kind === "enemies") {
      const badKey = checkAllowedKeys(
        "px_rpgmaker_tier4(enemies)",
        new Set(["kind", "name", "outDir", "entries", "view", "scale", "flipX", "shadow", "allVariants"]),
      );
      if (badKey) return badKey;
      if (!Array.isArray(args.entries)) return errResult("ERROR [E_CLI] px_rpgmaker_tier4(enemies): entries 配列を指定してください。");
      if (args.view !== undefined && args.view !== "front" && args.view !== "sv") {
        return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(enemies): view (${String(args.view)}) は front または sv を指定してください。`);
      }
      const view: RpgMakerEnemyView = args.view === "sv" ? "sv" : "front";
      try {
        const res = runRpgMakerEnemiesJob({
          ...(nameRes.value ? { name: nameRes.value } : {}),
          outDir: resolve(outDirRes.value),
          baseDir,
          view,
          entries: parseRpgMakerEnemyEntries(args.entries as JsonValue, baseDir, "entries"),
          ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
          ...(flipXRes.value !== undefined ? { flipX: flipXRes.value } : {}),
          ...(shadowRes.value !== undefined ? { shadow: shadowRes.value } : {}),
          allVariants: allVarRes.value === true,
        });
        if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
          content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
        }
        content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
        return { content };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(enemies): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (kind === "battleback") {
      const badKey = checkAllowedKeys(
        "px_rpgmaker_tier4(battleback)",
        new Set(["kind", "name", "outDir", "file", "layer", "fit", "scenePreset", "scale"]),
      );
      if (badKey) return badKey;
      const fileRes = readOptStr(name, "file");
      if (!fileRes.ok) return fileRes.err;
      if (!fileRes.value) return errResult("ERROR [E_CLI] px_rpgmaker_tier4(battleback): file を指定してください。");
      if (args.layer !== undefined && args.layer !== 1 && args.layer !== 2) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(battleback): layer (${String(args.layer)}) は 1 または 2 を指定してください。`);
      }
      if (args.fit !== undefined && args.fit !== "cover" && args.fit !== "contain" && args.fit !== "tile") {
        return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(battleback): fit (${String(args.fit)}) は cover / contain / tile を指定してください。`);
      }
      if (args.scenePreset !== undefined && (typeof args.scenePreset !== "string" || !isSceneLightingPreset(args.scenePreset))) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(battleback): scenePreset (${String(args.scenePreset)}) は ${VALID_LIGHTING_PRESETS.join(" / ")} を指定してください。`);
      }
      const layer: RpgMakerBattlebackLayer = args.layer === 2 ? 2 : 1;
      const fit: RpgMakerBattlebackFit = (args.fit as RpgMakerBattlebackFit | undefined) ?? "cover";
      try {
        const res = runRpgMakerBattlebackJob({
          file: resolve(fileRes.value),
          ...(nameRes.value ? { name: nameRes.value } : {}),
          outDir: resolve(outDirRes.value),
          baseDir,
          layer,
          fit,
          ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
          ...(args.scenePreset ? { scenePreset: args.scenePreset as SceneLightingPreset } : {}),
        });
        if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
          content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
        }
        content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
        return { content };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(battleback): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return errResult(`ERROR [E_CLI] px_rpgmaker_tier4: 未知の kind "${kind}" です（weapons / states / balloon / enemies / battleback）。`);
  }

  if (name === "px_compare") {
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
  }

  if (name === "px_lint") {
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
  }

  if (name === "px_evolve") {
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
  }

  return errResult(`未知のツール "${name}" です。`);
}

function readResource(uri: string): { contents: Array<{ uri: string; mimeType: string; text: string }> } | null {
  if (uri === "pxgraph://nodes") {
    return { contents: [{ uri, mimeType: "text/markdown", text: formatNodesMarkdown() }] };
  }
  if (uri === "pxgraph://skill") {
    const p = findRepoAsset("skills/pxgraph/SKILL.md");
    if (!p) return null;
    return { contents: [{ uri, mimeType: "text/markdown", text: readFileSync(p, "utf8") }] };
  }
  if (uri === "pxgraph://format") {
    const p = findRepoAsset("skills/pxgraph/format.md");
    if (!p) return null;
    return { contents: [{ uri, mimeType: "text/markdown", text: readFileSync(p, "utf8") }] };
  }
  return null;
}

/** 単一の MCP JSON-RPC 2.0 リクエストを処理する（テストや stdio ループから共通利用）。 */
export function handleMcpRequest(req: JsonRpcRequest): JsonRpcResponse | null {
  const hasId = req.id !== undefined;
  const id = req.id ?? null;

  // 通知（id なし）にはレスポンスを返さない
  if (!hasId || req.method.startsWith("notifications/")) {
    return null;
  }

  if (req.method === "initialize") {
    const clientVersion =
      typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : "2024-11-05";
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: clientVersion,
        capabilities: {
          tools: {},
          resources: {},
        },
        serverInfo: SERVER_INFO,
      },
    };
  }

  if (req.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (req.method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: TOOL_DEFINITIONS } };
  }

  if (req.method === "tools/call") {
    const toolName = typeof req.params?.name === "string" ? req.params.name : "";
    const toolArgs =
      req.params?.arguments && typeof req.params.arguments === "object" && !Array.isArray(req.params.arguments)
        ? (req.params.arguments as Record<string, unknown>)
        : {};
    if (!toolName) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "tools/call には name が必要です。" },
      };
    }
    try {
      const result = callTool(toolName, toolArgs);
      return { jsonrpc: "2.0", id, result };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: errResult(`内部エラー: ${err instanceof Error ? err.message : String(err)}`),
      };
    }
  }

  if (req.method === "resources/list") {
    return { jsonrpc: "2.0", id, result: { resources: RESOURCE_DEFINITIONS } };
  }

  if (req.method === "resources/read") {
    const uri = typeof req.params?.uri === "string" ? req.params.uri : "";
    const data = readResource(uri);
    if (!data) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: `リソース "${uri}" が見つかりません。` },
      };
    }
    return { jsonrpc: "2.0", id, result: data };
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `未対応のメソッド "${req.method}" です。` },
  };
}

/**
 * `pxgraph mcp` — Stdio MCP サーバーを起動する。
 * 改行区切り JSON-RPC（MCP 標準 stdio）と Content-Length ヘッダ形式の両方を自動判別して応答する。
 */
export async function cmdMcp(): Promise<number> {
  return await new Promise<number>((resolveExit) => {
    let buffer = Buffer.alloc(0);

    const writeMessage = (resp: JsonRpcResponse, framed: boolean) => {
      const body = JSON.stringify(resp);
      if (framed) {
        const byteLen = Buffer.byteLength(body, "utf8");
        process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${body}`);
      } else {
        process.stdout.write(body + "\n");
      }
    };

    const dispatchRaw = (rawJson: string, framed: boolean) => {
      const trimmed = rawJson.trim();
      if (!trimmed) return;
      let parsed: JsonRpcRequest;
      try {
        parsed = JSON.parse(trimmed) as JsonRpcRequest;
      } catch (err) {
        writeMessage(
          {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: `JSON パースエラー: ${err instanceof Error ? err.message : String(err)}` },
          },
          framed,
        );
        return;
      }
      const resp = handleMcpRequest(parsed);
      if (resp) writeMessage(resp, framed);
    };

    const drain = () => {
      for (;;) {
        // 先頭の空白・改行をスキップ
        let start = 0;
        while (start < buffer.length && (buffer[start] === 0x0a || buffer[start] === 0x0d || buffer[start] === 0x20 || buffer[start] === 0x09)) {
          start++;
        }
        if (start > 0) buffer = buffer.subarray(start);
        if (buffer.length === 0) break;

        // Content-Length ヘッダ方式の判定
        const prefix = buffer.subarray(0, Math.min(32, buffer.length)).toString("ascii");
        if (prefix.toLowerCase().startsWith("content-length:")) {
          const sepIdx = buffer.indexOf("\r\n\r\n");
          if (sepIdx === -1) break;
          const headerText = buffer.subarray(0, sepIdx).toString("ascii");
          const m = headerText.match(/content-length:\s*(\d+)/i);
          if (!m) {
            buffer = buffer.subarray(sepIdx + 4);
            continue;
          }
          const len = Number(m[1]);
          const bodyStart = sepIdx + 4;
          if (buffer.length < bodyStart + len) break;
          const bodyStr = buffer.subarray(bodyStart, bodyStart + len).toString("utf8");
          buffer = buffer.subarray(bodyStart + len);
          dispatchRaw(bodyStr, true);
          continue;
        }

        // 改行区切り JSON-RPC（MCP 2024-11-05 標準）
        const nlIdx = buffer.indexOf(0x0a);
        if (nlIdx === -1) break;
        const line = buffer.subarray(0, nlIdx).toString("utf8");
        buffer = buffer.subarray(nlIdx + 1);
        dispatchRaw(line, false);
      }
    };

    process.stdin.on("data", (chunk: Buffer | string) => {
      const b = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      buffer = Buffer.concat([buffer, b]);
      drain();
    });

    process.stdin.on("end", () => {
      // 末尾改行なしメッセージも処理
      if (buffer.length > 0) {
        const rem = buffer.toString("utf8").trim();
        if (rem.startsWith("{")) dispatchRaw(rem, false);
      }
      resolveExit(0);
    });

    process.stdin.on("error", () => resolveExit(0));
  });
}
