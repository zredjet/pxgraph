// pxgraph CLI 本体（SPEC 10 章）。

import {
  ALL_NODES,
  LOOK_PRESETS,
  MOTION_PRESETS,
  NODE_MAP,
  RPGMAKER_TILE_SIZES,
  VALID_DIRECTIONS,
  compileGraphText,
  formatNodeDetail,
  formatNodesList,
  formatNodesMarkdown,
  formatPaletteSummary,
  isDirection4,
  isLookPreset,
  isRpgMakerTileSize,
  packSheet,
  parseJson,
  patchJsonPath,
  renderGraph,
  suggest,
} from "@pxgraph/core";
import type { CompileOptions, Direction4, EvaluatedEvent, ImageLoader, JsonValue, LookPreset, NodeDef, PixelBuffer, RpgMakerObjectAnimation, RpgMakerTileSize } from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { cmdBuild } from "./build";
import { cmdCiDiff } from "./cidiff";
import { cmdCompose } from "./compose";
import { cmdCritique } from "./critique";
import { cmdDecompose } from "./decompose";
import { cmdDev } from "./dev";
import { cmdFont } from "./font";
import { makeGraphLoader, makeStyleLoader } from "./loaders";
import { cmdOptimizeTiles } from "./optimize";
import { cmdPlayground } from "./playground";
import { cmdExportRom } from "./rom";
import { cmdRpgMakerTiles, renderRpgMaker4DirFrames } from "./rpgmaker";
import { cmdRpgMakerChars, cmdRpgMakerFaces, cmdRpgMakerIcons } from "./rpgmaker-sheets";
import { cmdWardrobe } from "./wardrobe";
import {
  CODEGEN_TARGETS,
  defaultCodegenFileName,
  generateCatalogCode,
  type CodegenTarget,
} from "./codegen";
import {
  buildA11ySheet,
  buildChannelsPreviewSheet,
  buildComparisonSheet,
  buildContactSheet,
  buildDiffSheet,
  buildNormalPreviewSheet,
  buildSocketsOverlaySheet,
  type ComparisonRowEntry,
} from "./contact";
import { cmdEditor } from "./editor/cmd";
import {
  EXPORT_FORMATS,
  buildManifestJson,
  detectPixelMetadata,
  findGodotProject,
  writeEngineExport,
  type ExportAssetSheet,
  type ExportClipSpec,
  type ExportFormat,
  type ExportManifestEntry,
} from "./export";
import { formatDiagnosticsTable, formatIssues } from "./format";
import { cmdImportFx, cmdSyncTokens } from "./fxbridge";
import { encodeGif } from "./gif";
import { cmdImportAseprite, cmdTrace } from "./import";
import { cmdImportRef, cmdIngest } from "./ingest";
import { cmdMcp } from "./mcp";
import { cmdPack } from "./pack";
import { cmdAnalyze, cmdAudit, cmdFix, cmdPart, cmdRecolor, cmdScore } from "./phase3";
import { decodePng, encodePng, scaleNearestRgba } from "./png";
import { cmdPresets } from "./presets";
import { cmdPreview } from "./preview";
import { cmdClean } from "./clean";
import { cmdCompare } from "./compare";
import { cmdEvolve } from "./evolve";
import { cmdLint } from "./lint";
import { cmdPrompt } from "./prompt";
import { cmdRpgMakerSvActor, cmdRpgMakerWindow } from "./rpgmaker-tier3";
import {
  cmdRpgMakerBalloon,
  cmdRpgMakerBattleback,
  cmdRpgMakerEnemies,
  cmdRpgMakerStates,
  cmdRpgMakerWeapons,
} from "./rpgmaker-tier4";
import { cmdCheckWorld } from "./world";

const HELP = `pxgraph - ピクセルアート用ノードグラフ CLI

使い方:
  pxgraph nodes [type...] [--all] [--markdown]
      利用可能なノード一覧・詳細・docs/NODES.md 用 Markdown を表示する。
  pxgraph new <file> [--template item|char|tile|sprite] [--image <png>] [--size WxH] [--frames N]
      ひな形グラフファイル（*.px.json）を作成する。
  pxgraph presets [list [--category item|char|tile|ui] [--json] | copy <name> <dest>]
      カテゴリ別サンプルプリセットを一覧表示・プロジェクトへコピーする。
  pxgraph validate <file>
      グラフファイルを構文・型・範囲・参照・画像読み込みまで検証する。
  pxgraph info <file> [--json | --mermaid]
      構造・ノード数・params/vars/palette/parts/clips/variants・Mermaid 図を表示する。
  pxgraph set <file> <k>=<v>...
      params や canvas.*（canvas.size=24x24 等）を未編集行を保ったまま安全に書き換える。
  pxgraph diff <before> <after> [--out <dir>]
  pxgraph diff <file> --set <k>=<v>... [--out <dir>]
      2 つのグラフまたは --set 前後の視覚差分シート（diff.contact.png）と統計（diff.json）を出力する。
  pxgraph render <file> [オプション]
      グラフを描画し、成果物（sheet / normal / gif / sequence / エンジン別形式）・確認シート（暗/明）・統計を出力する。
  pxgraph pack <inputs...> --out <dir> [--name <atlas>] [--format texturepacker|godot|aseprite|unity|rpgmaker|sheet] [--dedupe] [--padding <px>] [--pot] [--tile-size 48] [--scale <N>] [--all-clips] [--all-variants] [--manifest <file>] [--codegen ts|gd|cs] [--report-dir <dir>] [--no-contact]
      複数グラフを 1 枚のメガアトラスへ決定的パッキングする（重複排除・法線/自発光/光沢同期・カタログ生成・RPG ツクール B シート対応）。
  pxgraph build [pxgraph.config.json] [--target <name>] [--report-dir <dir>] [--no-contact] [--strict] [--no-cache] [--clean-cache] [--watch]
      プロジェクト設定ファイルに従って複数ターゲット（export / pack / image / rpgmaker-*）を SHA-256 増分キャッシュ付きで一括ビルドする（reportDir・noContact・hd2dManifest 対応）。
  pxgraph compare <files|dirs...> --out <grid.png> [--mode peak|strip] [--all-variants] [--all-looks] [--all-directions] [--cols N] [--scale N] [--json]
      複数グラフ・バリアント・時代ルック・4 方向を 1 枚の決定的比較グリッド PNG（暗＋明）＋ JSON へ並置出力する。
  pxgraph lint <files|dirs...> [--strict] [--json]
      コンパイル検証・式関数の静的検証（clamp/lerp/0 除算）・未使用要素・直書き色・レイヤー遮蔽・ループ非周期式・disabled ノード・自動パーツ化候補を静的解析する。
  pxgraph clean <files|dirs...> [--write] [--no-layout] [--no-groups] [--no-palette] [--json]
      未使用ノード・未使用 params / palette・孤立 layout / groups 参照を CST 最小差分で安全に掃除する（既定はドライラン）。
  pxgraph evolve <file> [--count N] [--mutate 0.3] [--seed 1] [--save-variants K] [--out <dir>] [--json]
      params を決定的に変異させ score + critique 自動採点ランキング＆比較シート生成・上位案 variants 保存を行う。
  pxgraph rpgmaker-tiles (--sheet A1|A2|A3|A4|A5|B|C|D|E <files...> | --config <file.json>) [--tile-size 48] [--name <prefix>] [--out <dir>] [--report-dir <dir>] [--no-contact] [--scale <N>] [--align bottom-center|center|top-left] [--all-variants] [--hd2d-channels] [--tileset-json] [--tileset-id <N>] [--tileset-mode 0|1] [--tileset-note <text>] [--patch-mz-project <dir>] [--init-db] [--water <f>] [--shore <f>] [--waterfall <f>] [--pair <top>:<wall>] [--top <f>] [--wall <f>] [--strict] [--json]
      RPG ツクール MZ 規格（既定 48px）のタイルセットシート（A1〜A5・B〜E）と MZ 実機オートタイル結合シミュレーション確認シート、および data/Tilesets.json 通行フラグ・非破壊パッチを生成する。
  pxgraph rpgmaker-chars (<files...> | --config <file.json>) [--name <sheet>] [--out <dir>] [--report-dir <dir>] [--no-contact] [--object] [--object-anim loop|step4] [--tile-size 48] [--scale <N>] [--clip <name>] [--all-variants] [--hd2d-channels] [--look <era>] [--strict] [--json]
      最大 8 体のキャラクター（または '!' 付きオブジェクト）を RPG ツクール MZ 標準 8 キャラシート（12×8 コマ）へ結合する。
  pxgraph rpgmaker-icons (<files...> | --config <file.json>) [--name IconSet] [--out <dir>] [--report-dir <dir>] [--no-contact] [--icon-size 32] [--base <IconSet.png>] [--allow-overwrite] [--no-reserve-zero] [--start-index <N>] [--scale <N>] [--align center|bottom-center|top-left] [--all-variants] [--look <era>] [--strict] [--json]
      アイコン素材群を RPG ツクール MZ の IconSet.png（横 16 列固定・既定 32px）へ整数拡大パッキングし、番号付き確認シートと対応 JSON を出力する（既存 IconSet 追記対応）。
  pxgraph rpgmaker-faces (<files...> | --config <file.json>) [--name <sheet>] [--out <dir>] [--report-dir <dir>] [--no-contact] [--face-size 144] [--scale <N>] [--align bottom-center|center|top-left] [--bg #RRGGBB] [--clip <name>] [--all-clips] [--all-variants] [--frame <N>] [--look <era>] [--strict] [--json]
      最大 8 枠の顔グラフィックを RPG ツクール MZ の img/faces/ 規格（4×2 = 576×288px @ 144px）へ整数拡大パッキングし、メッセージ枠プレビュー付き確認シートを出力する。
  pxgraph rpgmaker-window [<frame.px.json>] [--theme classic|ornate|parchment|stone|crimson|cyber] [--pixel-scale 1|2|3] [--pattern none|dots|diag|checker|grid|weave|<file>] [--frame <file>] [--bg <file>] [--cursor <file>] [--pause <file>] [--bg-top #RRGGBB] [--bg-bottom #RRGGBB] [--text-color N=#RRGGBB] [--variant <v>] [--name Window] [--out <dir>] [--report-dir <dir>] [--no-contact] [--config <file.json>] [--strict] [--json]
      RPG ツクール MZ の img/system/Window.png（192×192px ウィンドウスキン）を生成し、実機メッセージ／コマンドウィンドウのシミュレーション確認シートを出力する。
  pxgraph rpgmaker-sv-actor [<actor.px.json>] [--name Actor1_1] [--cell-size 64] [--scale <N>] [--direction left|right|down|up] [--flip-x] [--motion <name>=<clip|file>]... [--variant <v>] [--variants v1,v2] [--all-variants] [--name-template <tpl>] [--hd2d-channels] [--out <dir>] [--report-dir <dir>] [--no-contact] [--config <file.json>] [--strict] [--json]
      RPG ツクール MZ の img/sv_actors/ サイドビュー戦闘キャラ（9×6 = 18 モーション × 3 コマ、列優先レイアウト）を自動クリップ割当＆補完で生成する。
  pxgraph rpgmaker-weapons <files...> [--name Weapons] [--out <dir>] [--report-dir <dir>] [--no-contact] [--cell-size 96x64] [--scale <N>] [--align center|bottom-center|top-left] [--flip-x] [--all-variants] [--hd2d-channels] [--strict] [--json]
      RPG ツクール MZ の img/system/Weapons1~3.png（576×384、96×64 セル、3 コマ × 12 武器/ページ）を生成する。
  pxgraph rpgmaker-states <files...> [--name States] [--out <dir>] [--report-dir <dir>] [--no-contact] [--cell-size 96] [--rows <N>] [--base <States.png>] [--allow-overwrite-base] [--scale <N>] [--all-variants] [--strict] [--json]
      RPG ツクール MZ の img/system/States.png（8 列 × N 行 @ 96×96）を生成・既存追記する。
  pxgraph rpgmaker-balloon <files...> [--name Balloon] [--out <dir>] [--report-dir <dir>] [--no-contact] [--cell-size 48] [--rows <N>] [--base <Balloon.png>] [--allow-overwrite-base] [--scale <N>] [--all-variants] [--strict] [--json]
      RPG ツクール MZ の img/system/Balloon.png（8 列 × N 行 @ 48×48）を生成・既存追記する。
  pxgraph rpgmaker-enemies <files...> [--view front|sv] [--name <sheet>] [--out <dir>] [--report-dir <dir>] [--no-contact] [--screen-size WxH] [--scale <N>] [--target-height <px>] [--no-trim] [--pad <px>] [--flip-x] [--shadow] [--all-variants] [--hd2d-channels] [--strict] [--json]
      RPG ツクール MZ の img/enemies/・img/sv_enemies/ 敵キャラ PNG と共通足元ライン確認シートを生成する。
  pxgraph rpgmaker-battleback <file.px.json|scene.px.json> [--layer 1|2] [--name <stem>] [--out <dir>] [--report-dir <dir>] [--no-contact] [--size 1000x740] [--screen-size WxH] [--scale <N>] [--fit cover|contain|tile] [--bg #RRGGBB] [--preset day|sunset|twilight|midnight] [--hd2d-channels] [--strict] [--json]
      RPG ツクール MZ の img/battlebacks1/・battlebacks2/（既定 1000×740 / 16:9 ワイド対応、安全枠確認シート付き）を厳密整数拡大で生成する。
  pxgraph preview <inputs...> [--out <file.html>] [--title <text>]
      外部通信ゼロの自己完結 HTML ギャラリー＋インタラクティブタイル確認画面を生成する。
  pxgraph editor <file|dir> [--port <n>] [--no-open]
      ローカル GUI エディタを起動する（127.0.0.1 限定・CST 最小差分書き戻し・1px タッチアップ対応）。
  pxgraph part list [<file>] [--json] | import <target> <partName> [--from <source>] | extract <file> [partName] (--nodes id1,id2 | --auto) [--label <表示名>] [--write] [--json]
      再利用部品（parts）の一覧表示・CST 最小差分取り込み・既存ノード群の部品抽出を行う。
  pxgraph score <file> [--clip <name>] [--variant <name>] [--critique] [--json]
      ピクセルアート品質スコア（0〜100 点・S〜D ランク）と改善ヒントを表示する（--critique で v3 職人批評併記）。
  pxgraph critique <file> [--out <dir>] [--clip <name>] [--direction <dir>] [--hd2d-channels] [--json] [--strict]
      AI 職人批評エンジン v3（時間軸ピクセルクロール・体積保存・モーションアーク・1x 視認性・OKLCH 色相シフト・HD-2D 4ch 品質診断＋診断シート生成）。
  pxgraph decompose <image.png> [--snap WxH|auto] [--remove-bg auto|chroma|checker] [--palette <preset>] [--from-chara <hero.chara.json>] [--out <file.px.json>] [--preview <dir>] [--max-ramps <n>] [--json]
      既存ドット絵 PNG（または高解像度 AI 生成画像）を輪郭分離・接地影分離・OKLCH ランプ化・幾何プリミティブ当てはめ済みの編集可能な *.px.json へ逆コンパイルする。
  pxgraph ingest <png|dir...> [--size WxH] [--grid CxR] [--stabilize foot|center] [--remove-bg auto|chroma|checker] [--palette <preset>] [--style <style.json>] [--from-chara <hero.chara.json>] [--selout] [--clean-jaggies] [--tileable] [--fit contain|stretch] [--layers] [--scene] [-o|--out <file.px.json>] [--preview <dir>] [--json]
      Nano Banana 3 等の高解像度 AI 画像・スプライトシート・分解レイヤー群を自動グリッド検出（ミクセル除去）・足元安定化・OKLCH パレットロック・HD-2D 自動法線付きの決定的 *.px.json へコンパイルする（別名: pixelize）。
  pxgraph import-ref <nb3.png> [-o|--out <file.px.json>] [--size 32x32|auto] [--colors <4..24>] [--selout] [--clean-jaggies] [--tileable] [--hd2d|--no-hd2d] [--from-chara <hero.chara.json>] [--palette <preset>] [--style <style.json>] [--preview <dir>] [--json]
      Nano Banana 3 コンセプト/プロップ/タイル PNG をアスペクト比維持・余白トリミング・1px 選択的アウトライン・ジャギー整理・姉妹 charagraph パレット統一・HD-2D 自動法線付きの編集可能 *.px.json へ変換する。
  pxgraph prompt <subject|file.px.json> [--size WxH] [--frames N] [--kind sprite|sheet|portrait|tile|layers|background] [--palette <preset>] [--style <style.json>] [--from-chara <hero.chara.json>] [--model gemini-nano-banana-3] [--out <dir>] [--generate] [--auto-ingest] [--json]
      Nano Banana 3 向け厳密 HEX パレット＆参照シート付きプロンプトパックを生成する（--generate 指定かつ GEMINI_API_KEY 設定時のみ API 直接生成に対応）。
  pxgraph font <3x5|5x7|8x8|jp7> [--out <dir>] [--format bmfont,godot,unity,web] [--color #ffffff] [--outline #181425] [--shadow #0b0d14] [--scale 1] [--chars "..."] [--json]
      内蔵ピクセルフォント（3x5 / 5x7 / 8x8 / jp7 日本語かな＋RPGアイコン）から BMFont (.fnt) / Godot 4 / Unity / Web アトラス＆標本シートを書き出す。
  pxgraph export-rom <file.px.json|scene.px.json|image.png> --target nes|gb|snes|gba|pico8|playdate|all [--out <dir>] [--no-dedupe] [--dither bayer4|threshold] [--json]
      レトロ実機 ROM バイナリ（NES .chr / GB .2bpp / SNES・GBA .4bpp+.pal BGR555 / PICO-8 .p8 / Playdate 1-bit）と実バイナリ逆デコード検証シートを出力する。
  pxgraph dev <dir|file.px.json> [--port 4174]
      Live HMR 開発サーバー（127.0.0.1・SSE /__px_hmr・@pxgraph/runtime PxHotReload 連携）を起動し、保存即時にブラウザゲームへ反映する。
  pxgraph playground <files...|dir> --out <file.html> [--title <text>]
      外部通信ゼロ・バックエンド不要の単一 HTML 静的インタラクティブプレイグラウンド（CPU レンダラ内蔵）を生成する。
  pxgraph analyze <image.png> [--json]
      既存ドット絵 PNG の色分布・孤立ドット・推奨 palette 定義案を解析する。
  pxgraph recolor <file> [--palette <name> | --from-chara <hero.chara.json>] [--hue <deg>] [--sat <d>] [--light <d>] [--out <file> | --write]
      組み込みパレット（pico8 / sweetie16 / gameboy / endesga32 / nes / apollo）・姉妹 charagraph キャラクターパレット・HSL 調整でリカラーする。
  pxgraph fix <file> [--prune-unused] [--write]
      孤立ドット・二重線・未使用定義などの機械的に直せる問題を CST 最小差分で自動修正する。
  pxgraph audit <dir> [--strict] [--json]
      フォルダ配下の全 *.px.json を一括検証・採点・色数集計する。
  pxgraph check-world <dir> [--out <dir>] [--style <file>] [--json] [--strict]
      プロジェクト横断で光源・輪郭・共有スタイル一貫性を検査し、1:1 スケール比較シートを生成する。
  pxgraph trace <image.png> [--out <file.px.json>] [--frames <n>] [--fps <n>] [--max-colors <n>] [--tile]
      既存のドット絵 PNG / 横並びストリップを編集可能な *.px.json へ逆変換する。
  pxgraph import-aseprite <file.aseprite> [--out <file.px.json>] [--max-colors <n>] [--tile]
      Aseprite バイナリ（.ase / .aseprite）からレイヤー合成・パレット・フレーム・タグ由来 clips を *.px.json へ取り込む。
  pxgraph import-fx <file.fx.json|sheet.png> [--out <file.px.json>] [--sheet <png>] [--size WxH] [--frames N] [--style <style.json>] [--palette <name>] [--dither bayer4|bayer2|none] [--outline <color>] [--render-fx]
      姉妹ツール fxgraph の VFX グラフ/シートを半透明ゼロ・秩序ディザ・HD-2D Emissive 付き *.px.json へピクセル化取り込みする。
  pxgraph sync-tokens <pxgraph.style.json> [--export <tokens.json>] [--to-fx <target.fx.json>] [--from-fx <source.fx.json>] [--map k=token,...] [--write]
      pxgraph.style.json と fxgraph (*.fx.json) のカラートークンを CST 最小差分で双方向同期・JSON 書き出しする。
  pxgraph motions [--json]
      共通モーションライブラリ（idle_breathe / walk_rpg4 / run_dash / slash_combo3 / cast_spell / hurt / death）の一覧を表示する。
  pxgraph wardrobe <files...|dir|config.wardrobe.px.json> [--out <dir>] [--clips c1,c2] [--variants v1,v2] [--format unity|rpgmaker|json] [--tile-size 48] [--rpg-scale N] [--object] [--scale N]
      キャラクター継承ファミリーやモジュラースロットの着せ替えマトリクス確認シート・統合シート・Unity SpriteLibraryAsset・RPG ツクール 8 キャラシートを一括生成する。
  pxgraph compose <file.scene.px.json> [--out <dir>] [--preset day|sunset|twilight|midnight] [--time-of-day] [--look era] [--export-tiled <dir>] [--export-ldtk <dir>]
  pxgraph compose --from-tiled <map.tmj> | --from-ldtk <world.ldtk> --out <file.scene.px.json>
      宣言的 2D シーン／マップ（47枚オートタイル・Yソート・パララックス・HD-2D 4ch照明・HUD）を合成し、Tiled / LDtk と双方向連携する。
  pxgraph optimize-tiles <file.px.json|scene.px.json|image.png> [--hardware gb|nes|snes|gba] [--cell 8|16] [--no-flip] [--out <dir>] [--strict] [--json]
      実機レトロハード制約（8x8 色数・属性ブロック・VRAM タイル上限）を検証し、4 方向反転対称で重複排除した最小 VRAM タイルシート・タイルマップ・C ヘッダを出力する。
  pxgraph ci-diff <beforeDir> <afterDir> [--out <dir>] [--md <report.md>] [--strict] [--json]
  pxgraph ci-diff --base <git-ref> [--head <git-ref>] [--dir <dir>] [--out <dir>] [--md <report.md>]
      Git PR や 2 フォルダ間の全 *.px.json 視覚差分ボード・スコア増減・PR レビュー用 Markdown を自動生成する。
  pxgraph mcp
      AI エージェント向けネイティブ Stdio JSON-RPC 2.0 MCP v5 サーバー（全 30 ツール＋3 リソース）を起動する。

render オプション:
  --out <dir>              出力先フォルダ（既定: out/<ファイル名>/）
  --format <fmt[,fmt...]>  ゲームエンジン別書き出し（sheet / texturepacker / godot / aseprite / aseprite-bin / unity / rpgmaker）
  --rpg-tile-size <px>     --format rpgmaker 時の目標 MZ タイルサイズ（16 / 24 / 32 / 48、オートタイル時は既定 48）
  --rpg-scale <N>          --format rpgmaker 時の明示整数拡大倍率（1〜16）
  --rpg-object             --format rpgmaker 時に '!$' プレフィックス（扉・宝箱・炎等の 6px ずらし無効オブジェクト）を付与する
  --rpg-object-anim <mode> --rpg-object 時の単一方向アニメ方式（loop / step4=扉・宝箱の 4 段階開閉）
  --rpg-window             --format rpgmaker 時に draw.nineSlice 等から 192×192 の MZ Window.png を直接生成する
  --manifest <file>        統合アセットマニフェスト JSON を書き出す
  --codegen ts|gd|cs       型付きカタログコード（TypeScript / GDScript / Unity C#）を書き出す
  --codegen-out <file>     カタログコードの出力先パス
  --watch                  ファイル変更を監視して自動再描画する
  --node <id>              途中ノードの出力だけを確認シートとして描く（複数指定可）
  --set <k>=<v>            params を一時上書きして描く（ファイルは変えない。複数指定可）
  --clip <name>            clips から指定クリップを選んで描く
  --all-clips              clips の全クリップを書き出し、一覧確認シートと統合シートを生成する
  --variant <name>         variants から指定バリアントを選んで描く
  --all-variants           variants の全バリアントを書き出し、比較確認シートを生成する
  --sweep <k>=<v1>,<v2>..  1 パラメータを複数値で並べて比較シートを生成する
  --image <png>            image.load が読む PNG パスを一時差し替える
  --grid-frame <n>         複数フレーム時に座標グリッド表示するフレーム番号（既定: 0）
  --show-anchor            拡大パネルに canvas.anchor の十字印を重ねる
  --show-value             確認シートに明度グレースケール（VALUE）パネルを追加する
  --style <file>           共有スタイル JSON（pxgraph.style.json）を一時適用・差し替えする
  --look <preset>          時代別ルック変換（none / fc / gb / snes / hd2d / pico8 / sweetie16）を適用する
  --all-looks              原画・FC・GB・SNES・HD-2D の 5 時代比較シートを生成する
  --split-slots            トップレベル slots 定義を部位別 PNG・JSON・スロット比較シートへ分割書き出しする
  --show-sockets           ソケット・ヒットボックス確認シート（*.sockets.contact.png）と *.sockets.json を出力する
  --check-a11y             色覚多様性（P/D/T 型＋明度対比）確認シート（*.a11y.contact.png）と視認性統計を出力する
  --locale <lang>          多言語 UI グラフのロケールを選択して描画する（例: --locale en）
  --locale-file <json>     外部ロケール辞書 JSON（{ "ja": {...}, "en": {...} } または単一辞書）を読み込む
  --all-locales            全ロケールを一括描画し、横並び比較シート（*.locales.contact.png）を生成する
  --strict                 描画警告が 1 件でもあれば終了コード 1 で終了する
`;

function stripExt(filePath: string): string {
  const base = basename(filePath);
  if (base.endsWith(".px.json")) return base.slice(0, -".px.json".length);
  if (base.endsWith(".json")) return base.slice(0, -".json".length);
  return base;
}

function makeImageLoader(graphPath: string): ImageLoader {
  const baseDir = dirname(resolve(graphPath));
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (!existsSync(full)) {
      return { error: `ファイルが見つかりません（${full}）` };
    }
    try {
      return decodePng(readFileSync(full));
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
}

function cmdNodes(args: string[]): number {
  if (args.includes("--markdown")) {
    process.stdout.write(formatNodesMarkdown() + "\n");
    return 0;
  }
  if (args.includes("--all")) {
    process.stdout.write(formatNodeDetail(ALL_NODES) + "\n");
    return 0;
  }
  const names = args.filter((a) => !a.startsWith("-"));
  if (names.length === 0) {
    process.stdout.write(formatNodesList() + "\n");
    return 0;
  }
  const found: NodeDef[] = [];
  for (const name of names) {
    const def = NODE_MAP.get(name);
    if (!def) {
      const cand = suggest(name, NODE_MAP.keys());
      process.stderr.write(`ERROR [E_NODE_TYPE] nodes: 未知のノード種類 "${name}" です。\n`);
      process.stderr.write(`  直し方: ${cand ? `"${cand}" の打ち間違いですか？` : "pxgraph nodes で一覧を確認する。"}\n`);
      return 1;
    }
    found.push(def);
  }
  process.stdout.write(formatNodeDetail(found) + "\n");
  return 0;
}

function cmdNew(args: string[]): number {
  let file: string | undefined;
  let template: "item" | "char" | "tile" | "sprite" = "item";
  let imagePath: string | undefined;
  let size: [number, number] | undefined;
  let frames: number | undefined;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--template") {
      const t = args[++i];
      if (t !== "item" && t !== "char" && t !== "tile" && t !== "sprite") {
        process.stderr.write('ERROR [E_CLI] --template: item / char / tile / sprite のいずれかを指定してください。\n  直し方: --template char\n');
        return 1;
      }
      template = t;
    } else if (a === "--image") {
      imagePath = args[++i];
      template = "sprite";
    } else if (a === "--size") {
      const raw = args[++i] ?? "";
      const m = raw.match(/^(\d+)x(\d+)$/i);
      if (!m) {
        process.stderr.write('ERROR [E_CLI] --size: 16x16 のように WxH で指定してください。\n  直し方: --size 24x24\n');
        return 1;
      }
      size = [Number(m[1]), Number(m[2])];
    } else if (a === "--frames") {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 128) {
        process.stderr.write("ERROR [E_CLI] --frames: 1〜128 の整数を指定してください。\n  直し方: --frames 6\n");
        return 1;
      }
      frames = n;
    } else if (!a.startsWith("-") && !file) {
      file = a;
    } else {
      process.stderr.write(`ERROR [E_CLI] new: 不明または余分な引数 "${a}" です。\n  直し方: pxgraph new out/my-item.px.json --template item\n`);
      return 1;
    }
  }

  if (!file) {
    process.stderr.write("ERROR [E_CLI] new: 出力先ファイルパスを指定してください。\n  直し方: pxgraph new out/item.px.json\n");
    return 1;
  }

  const resolvedFile = resolve(file);
  mkdirSync(dirname(resolvedFile), { recursive: true });

  let doc: Record<string, unknown>;
  if (template === "tile") {
    const [w, h] = size ?? [16, 16];
    doc = {
      version: 1,
      description: `${w}x${h} シームレスタイルひな形`,
      canvas: { size: [w, h], frames: frames ?? 1, fps: 8, loop: (frames ?? 1) > 1, tile: true },
      palette: {
        mortar: "#222034",
        base: "ramp($baseColor, 4)",
      },
      params: {
        baseColor: { type: "color", value: "#8a6d5c", label: "基本色" },
        seed: { type: "int", value: 1, min: 1, max: 999, label: "シード" },
      },
      nodes: {
        bricks: {
          type: "pattern.brick",
          brickW: Math.max(4, Math.floor(w / 2)),
          brickH: Math.max(4, Math.floor(h / 4)),
          mortar: 1,
          stagger: 0.5,
          bevel: 1,
          jitter: 0.25,
          ramp: "@base",
          mortarColor: "@mortar",
          offset: [2, 2],
          seed: "$seed",
        },
        shaded: { type: "pixel.shade", in: "bricks", light: [-1, -1], ambient: 0.58 },
        out: { type: "output.sheet", in: "shaded" },
      },
    };
  } else if (template === "char") {
    const [w, h] = size ?? [24, 24];
    const f = frames ?? 6;
    doc = {
      version: 1,
      description: `${w}x${h} キャラクターアニメひな形`,
      canvas: { size: [w, h], frames: f, fps: 8, loop: true, tile: false, anchor: [Math.floor(w / 2), h - 3] },
      palette: {
        ink: "#181425",
        body: "ramp($bodyColor, 4)",
      },
      params: {
        bodyColor: { type: "color", value: "#5fcde4", label: "体色" },
      },
      vars: {
        bob: "round(sin(t * TAU) * 2)",
      },
      nodes: {
        body: {
          type: "draw.ellipse",
          x: Math.floor(w * 0.2),
          y: `${Math.floor(h * 0.35)} + $bob`,
          w: Math.floor(w * 0.6),
          h: Math.floor(h * 0.5),
          taperTop: 0.35,
          flatBottom: 0.25,
          ramp: "@body",
          profile: "dome",
        },
        eyes: {
          type: "draw.grid",
          x: Math.floor(w / 2) - 3,
          y: `${Math.floor(h * 0.55)} + $bob`,
          rows: ["kw..kw", "kk..kk"],
          legend: { k: "@ink", w: "#ffffff" },
        },
        merged: { type: "composite.layers", layers: ["body", "eyes"] },
        shaded: { type: "pixel.shade", in: "merged", light: [-1, -1] },
        lined: { type: "pixel.outline", in: "shaded", mode: "selective", connectivity: 4, color: "@ink" },
        shadowed: { type: "pixel.dropShadow", in: "lined", mode: "ground" },
        out: { type: "output.sheet", in: "shadowed" },
        gif: { type: "output.gif", in: "shadowed", scale: 4 },
      },
    };
  } else if (template === "sprite") {
    let w = size?.[0] ?? 16;
    let h = size?.[1] ?? 16;
    let relImg = imagePath ?? "assets/sprite.png";
    if (imagePath) {
      const fullImg = resolve(imagePath);
      if (existsSync(fullImg)) {
        try {
          const decoded = decodePng(readFileSync(fullImg));
          if (!size) {
            w = decoded.width + 4;
            h = decoded.height + 4;
          }
          relImg = relative(dirname(resolvedFile), fullImg).replace(/\\/g, "/");
        } catch {
          // 読み込み失敗時はそのままパスを書く
        }
      }
    }
    doc = {
      version: 1,
      description: "既存ドット絵スプライトの加工ひな形（輪郭・被弾フラッシュ）",
      canvas: { size: [w, h], frames: frames ?? 4, fps: 8, loop: false, tile: false },
      palette: {
        outline: "$outlineColor",
      },
      params: {
        outlineColor: { type: "color", value: "#ffffff", label: "縁取りの色" },
        hueShift: { type: "number", value: 0, min: -180, max: 180, label: "色相回転" },
      },
      nodes: {
        src: { type: "image.load", file: relImg, center: true },
        recolor: {
          type: "pixel.paletteSwap",
          in: "src",
          hueShift: "$hueShift",
          flash: { keys: [[0, 0], [0.33, 0.9], [1, 0]] },
        },
        lined: { type: "pixel.outline", in: "recolor", mode: "solid", connectivity: 4, color: "@outline" },
        out: { type: "output.sheet", in: "lined" },
      },
    };
  } else {
    const [w, h] = size ?? [16, 16];
    doc = {
      version: 1,
      description: `${w}x${h} アイテムアイコンひな形`,
      canvas: { size: [w, h], frames: frames ?? 1, fps: 8, loop: false, tile: false },
      palette: {
        ink: "#181425",
        main: "ramp($mainColor, 4)",
      },
      params: {
        mainColor: { type: "color", value: "#e43b44", label: "主役の色" },
      },
      nodes: {
        body: {
          type: "draw.ellipse",
          x: 3,
          y: 3,
          w: Math.max(4, w - 6),
          h: Math.max(4, h - 6),
          ramp: "@main",
          profile: "dome",
        },
        shaded: { type: "pixel.shade", in: "body", light: [-1, -1] },
        lined: { type: "pixel.outline", in: "shaded", mode: "selective", connectivity: 4, color: "@ink" },
        out: { type: "output.sheet", in: "lined" },
      },
    };
  }

  writeFileSync(resolvedFile, JSON.stringify(doc, null, 2) + "\n", "utf8");
  process.stdout.write(`作成しました: ${resolvedFile}\n`);
  return 0;
}

function cmdValidate(args: string[]): number {
  const file = args.find((a) => !a.startsWith("-"));
  if (!file) {
    process.stderr.write("ERROR [E_CLI] validate: グラフファイルのパスを指定してください。\n  直し方: pxgraph validate <file.px.json>\n");
    return 1;
  }
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    process.stderr.write(`ERROR [E_IO] ${file}: ファイルを読み込めません（${err instanceof Error ? err.message : String(err)}）。\n  直し方: パスが存在するか確認する。\n`);
    return 1;
  }
  const result = compileGraphText(text, { loadImage: makeImageLoader(file), loadStyle: makeStyleLoader(file), loadGraph: makeGraphLoader(file), basePath: resolve(file) });
  if (result.issues.length > 0) {
    const stream = result.issues.some((i) => i.severity === "error") ? process.stderr : process.stdout;
    stream.write(formatIssues(result.issues) + "\n");
  }
  if (!result.graph) return 1;
  const warnings = result.issues.filter((i) => i.severity === "warning").length;
  process.stdout.write(
    `OK: ${file} (${result.graph.canvas.width}x${result.graph.canvas.height}, ${result.graph.canvas.frames}F, ${result.graph.nodes.size} ノード${warnings > 0 ? `, 警告 ${warnings} 件` : ""})\n`,
  );
  return 0;
}

function cmdInfo(args: string[]): number {
  const asJson = args.includes("--json");
  const asMermaid = args.includes("--mermaid");
  const file = args.find((a) => !a.startsWith("-"));
  if (!file) {
    process.stderr.write("ERROR [E_CLI] info: グラフファイルを指定してください。\n  直し方: pxgraph info examples/gem.px.json\n");
    return 1;
  }
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    process.stderr.write(`ERROR [E_IO] ${file}: ファイルを読み込めません（${err instanceof Error ? err.message : String(err)}）。\n  直し方: パスが存在するか確認する。\n`);
    return 1;
  }
  const compiled = compileGraphText(text, { loadImage: makeImageLoader(file), loadStyle: makeStyleLoader(file), loadGraph: makeGraphLoader(file), basePath: resolve(file) });
  if (!compiled.graph) {
    process.stderr.write(formatIssues(compiled.issues) + "\n");
    return 1;
  }
  const g = compiled.graph;

  if (asMermaid) {
    const lines = ["flowchart LR"];
    const groupedIds = new Set<string>();
    const escapeLabel = (s: string) => s.replace(/"/g, "'");
    if (g.groups && g.groups.size > 0) {
      for (const [gId, grp] of g.groups) {
        const members: string[] = [];
        for (const nid of grp.nodes) {
          const partInst = g.partInstances.get(nid);
          if (partInst) {
            for (const innerId of partInst.innerNodeIds) {
              if (g.nodes.has(innerId) && !groupedIds.has(innerId) && !members.includes(innerId)) {
                members.push(innerId);
              }
            }
          } else if (g.nodes.has(nid) && !groupedIds.has(nid) && !members.includes(nid)) {
            members.push(nid);
          }
        }
        if (members.length === 0) continue;
        lines.push(`  subgraph ${gId}["${escapeLabel(grp.label)}"]`);
        for (const nid of members) {
          const node = g.nodes.get(nid)!;
          lines.push(`    ${nid}["${nid} (${node.type})${node.disabled ? " [OFF]" : ""}"]`);
          groupedIds.add(nid);
        }
        lines.push("  end");
      }
    }
    for (const [id, node] of g.nodes) {
      if (groupedIds.has(id)) continue;
      lines.push(`  ${id}["${id} (${node.type})${node.disabled ? " [OFF]" : ""}"]`);
    }
    for (const [id, node] of g.nodes) {
      for (const src of node.inputs.values()) lines.push(`  ${src} --> ${id}`);
      if (node.layers) {
        for (const l of node.layers) lines.push(`  ${l.in} -->|${l.mode}| ${id}`);
      }
    }
    process.stdout.write(lines.join("\n") + "\n");
    return 0;
  }

  const infoObj = {
    file,
    description: g.description ?? "",
    ...(g.extendsChain && g.extendsChain.length > 0 ? { extends: g.extendsChain } : {}),
    ...(g.stylePath ? { style: g.stylePath, ...(g.styleName ? { styleName: g.styleName } : {}) } : {}),
    ...(g.look ? { look: g.look } : {}),
    ...(g.motion ? { motion: g.motion } : {}),
    parallax: g.parallax,
    canvas: g.canvas,
    nodeCount: g.nodes.size,
    outputs: g.outputs,
    params: [...g.params.values()].map((p) => ({ name: p.name, type: p.type, value: p.rawValue, min: p.min, max: p.max, label: p.label })),
    vars: [...g.varOrder].filter((v) => !v.startsWith("rig_") && !v.startsWith("motion_")),
    rig: [...g.rig.keys()],
    slots: g.slots.map((s) => ({ name: s.name, node: s.node, z: s.z })),
    sockets: g.sockets.map((s) => s.name),
    hitboxes: g.hitboxes.map((h) => ({ name: h.name, kind: h.kind, ...(h.node ? { node: h.node } : {}) })),
    parts: [...g.parts.keys()],
    ...(g.groups && g.groups.size > 0
      ? { groups: [...g.groups.values()].map((gr) => ({ id: gr.id, label: gr.label, nodes: gr.nodes, ...(gr.color ? { color: gr.color } : {}), ...(gr.collapsed ? { collapsed: true } : {}) })) }
      : {}),
    clips: [...g.clips.keys()],
    variants: [...g.variants.keys()],
    palette: formatPaletteSummary(g.palette),
    order: g.order,
  };

  if (asJson) {
    process.stdout.write(JSON.stringify(infoObj, null, 2) + "\n");
    return 0;
  }

  process.stdout.write(`ファイル: ${file}\n`);
  if (g.description) process.stdout.write(`説明: ${g.description}\n`);
  if (g.extendsChain && g.extendsChain.length > 0) process.stdout.write(`extends: ${g.extendsChain.join(" -> ")}\n`);
  if (g.motion) process.stdout.write(`motion: ${g.motion.preset} (intensity=${g.motion.intensity}, facing=${g.motion.facing})\n`);
  process.stdout.write(
    `キャンバス: ${g.canvas.width}x${g.canvas.height} | ${g.canvas.frames}F @ ${g.canvas.fps}fps${g.canvas.loop ? " (loop)" : ""}${g.canvas.tile ? " (tile)" : ""}\n`,
  );
  process.stdout.write(`ノード数: ${g.nodes.size} | 出力: ${g.outputs.join(", ")}\n`);
  process.stdout.write(`評価順: ${g.order.join(" -> ")}\n`);
  if (g.params.size > 0) process.stdout.write(`params: ${[...g.params.keys()].join(", ")}\n`);
  const userVars = g.varOrder.filter((v) => !v.startsWith("rig_") && !v.startsWith("motion_"));
  if (userVars.length > 0) process.stdout.write(`vars: ${userVars.join(", ")}\n`);
  if (g.rig.size > 0) process.stdout.write(`rig: ${[...g.rig.keys()].join(", ")}\n`);
  if (g.slots.length > 0) process.stdout.write(`slots: ${g.slots.map((s) => `${s.name}(z=${s.z})`).join(", ")}\n`);
  if (g.sockets.length > 0) process.stdout.write(`sockets: ${g.sockets.map((s) => s.name).join(", ")}\n`);
  if (g.hitboxes.length > 0) process.stdout.write(`hitboxes: ${g.hitboxes.map((h) => `${h.name}(${h.kind})`).join(", ")}\n`);
  if (g.stylePath) process.stdout.write(`style: ${g.stylePath}${g.styleName ? ` (${g.styleName})` : ""}\n`);
  if (g.look) process.stdout.write(`look: ${g.look}\n`);
  if (g.parallax.length > 0) {
    process.stdout.write(`parallax: ${g.parallax.map((pl) => `${pl.name}(${pl.speed})`).join(", ")}\n`);
  }
  if (g.parts.size > 0) process.stdout.write(`parts: ${[...g.parts.keys()].join(", ")}\n`);
  if (g.clips.size > 0) process.stdout.write(`clips: ${[...g.clips.keys()].join(", ")}\n`);
  if (g.variants.size > 0) process.stdout.write(`variants: ${[...g.variants.keys()].join(", ")}\n`);
  const palNames = [...g.palette.colors.keys(), ...g.palette.ramps.keys()];
  if (palNames.length > 0) {
    process.stdout.write(`palette: ${palNames.join(", ")}\n`);
  }
  return 0;
}

function parseSetLiteral(raw: string): JsonValue {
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

function cmdSet(args: string[]): number {
  const file = args[0];
  const pairs = args.slice(1);
  if (!file || pairs.length === 0) {
    process.stderr.write("ERROR [E_CLI] set: ファイルと 1 つ以上の 名前=値 を指定してください。\n  直し方: pxgraph set out/gem.px.json gemColor=#38b764 canvas.frames=4\n");
    return 1;
  }
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    process.stderr.write(`ERROR [E_IO] ${file}: ファイルを読み込めません（${err instanceof Error ? err.message : String(err)}）。\n  直し方: パスが存在するか確認する。\n`);
    return 1;
  }

  const initial = compileGraphText(text, { loadImage: makeImageLoader(file), loadStyle: makeStyleLoader(file), loadGraph: makeGraphLoader(file), basePath: resolve(file) });
  if (!initial.graph) {
    process.stderr.write(formatIssues(initial.issues) + "\n");
    return 1;
  }

  let updated = text;
  const parsedRoot = JSON.parse(text) as Record<string, unknown>;
  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    if (eq <= 0) {
      process.stderr.write(`ERROR [E_CLI] set: "${pair}" は 名前=値 の形式で指定してください。\n  直し方: gemColor=#38b764 のように書く。\n`);
      return 1;
    }
    const key = pair.slice(0, eq);
    const valRaw = pair.slice(eq + 1);
    const val = parseSetLiteral(valRaw);

    if (key.startsWith("canvas.")) {
      const sub = key.slice("canvas.".length);
      updated = patchJsonPath(updated, ["canvas", sub], val);
    } else if (initial.graph.params.has(key)) {
      const rawParams = parsedRoot.params as Record<string, unknown>;
      const isLong = typeof rawParams?.[key] === "object" && rawParams[key] !== null && !Array.isArray(rawParams[key]);
      updated = patchJsonPath(updated, isLong ? ["params", key, "value"] : ["params", key], val);
    } else {
      const cand = suggest(key, [...initial.graph.params.keys(), "canvas.size", "canvas.frames", "canvas.fps", "canvas.loop", "canvas.tile"]);
      process.stderr.write(`ERROR [E_PARAM] set: パラメータ "${key}" は存在しません。\n  直し方: ${cand ? `"${cand}" の打ち間違いですか？` : "params に定義された名前か canvas.* を指定する。"}\n`);
      return 1;
    }
  }

  const recheck = compileGraphText(updated, { loadImage: makeImageLoader(file), loadStyle: makeStyleLoader(file), loadGraph: makeGraphLoader(file), basePath: resolve(file) });
  if (!recheck.graph) {
    process.stderr.write("書き換え後の検証に失敗したためファイルは変更していません:\n");
    process.stderr.write(formatIssues(recheck.issues) + "\n");
    return 1;
  }

  writeFileSync(file, updated, "utf8");
  process.stdout.write(`更新しました: ${file} (${pairs.join(", ")})\n`);
  return 0;
}

function cmdDiff(args: string[]): number {
  const files: string[] = [];
  const overrides = new Map<string, string>();
  let outDir: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") {
      outDir = args[++i];
    } else if (a === "--set") {
      const pair = args[++i];
      if (!pair || !pair.includes("=")) {
        process.stderr.write("ERROR [E_CLI] --set: 名前=値 の形式で指定してください。\n  直し方: --set gemColor=#38b764\n");
        return 1;
      }
      const eq = pair.indexOf("=");
      overrides.set(pair.slice(0, eq), pair.slice(eq + 1));
    } else if (!a.startsWith("-")) {
      files.push(a);
    } else {
      process.stderr.write(`ERROR [E_CLI] diff: 不明なオプション "${a}" です。\n`);
      return 1;
    }
  }

  if (files.length === 0 || files.length > 2 || (files.length === 1 && overrides.size === 0)) {
    process.stderr.write("ERROR [E_CLI] diff: 2 つのファイル、または 1 ファイル＋--set を指定してください。\n  直し方: pxgraph diff a.px.json b.px.json または pxgraph diff a.px.json --set color=#38b764\n");
    return 1;
  }

  const beforeFile = files[0]!;
  const afterFile = files[1] ?? beforeFile;
  const beforeText = readFileSync(beforeFile, "utf8");
  const afterText = files[1] ? readFileSync(afterFile, "utf8") : beforeText;

  const c1 = compileGraphText(beforeText, { loadImage: makeImageLoader(beforeFile), loadStyle: makeStyleLoader(beforeFile), loadGraph: makeGraphLoader(beforeFile), basePath: resolve(beforeFile) });
  if (!c1.graph) {
    process.stderr.write(formatIssues(c1.issues) + "\n");
    return 1;
  }
  const c2 = compileGraphText(afterText, {
    loadImage: makeImageLoader(afterFile),
    loadStyle: makeStyleLoader(afterFile),
    loadGraph: makeGraphLoader(afterFile),
    basePath: resolve(afterFile),
    ...(overrides.size > 0 ? { overrides } : {}),
  });
  if (!c2.graph) {
    process.stderr.write(formatIssues(c2.issues) + "\n");
    return 1;
  }

  const r1 = renderGraph(c1.graph);
  const r2 = renderGraph(c2.graph);
  const name = stripExt(beforeFile);
  const resolvedOut = resolve(outDir ?? join("out", `${name}-diff`));
  mkdirSync(resolvedOut, { recursive: true });

  const diff = buildDiffSheet(r1.frames, r2.frames, `DIFF ${name}`);
  const pngPath = join(resolvedOut, "diff.contact.png");
  const jsonPath = join(resolvedOut, "diff.json");
  writeFileSync(pngPath, encodePng(diff.sheet.width, diff.sheet.height, diff.sheet.rgba));
  writeFileSync(
    jsonPath,
    JSON.stringify(
      {
        before: beforeFile,
        after: afterFile,
        overrides: Object.fromEntries(overrides),
        changedFrames: diff.changedFrames,
        changedPixels: diff.changedPixels,
        totalPixels: diff.totalPixels,
        changedRatio: Number((diff.changedPixels / Math.max(1, diff.totalPixels)).toFixed(4)),
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  process.stdout.write(`差分画素: ${diff.changedPixels}/${diff.totalPixels} (${diff.changedFrames} フレーム変化)\n`);
  process.stdout.write(`差分シート: ${pngPath}\n差分統計: ${jsonPath}\n`);
  return 0;
}

interface RenderCliOptions {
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

function emitRenderEngineOutputs(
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
      process.stderr.write(`ERROR [${code}] render (${fmt}): ${msg}\n  直し方: ${hint}\n`);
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
    writeFileSync(
      cgPath,
      generateCatalogCode(codegen, [primaryEntry], { format: primaryFormat, resDir }),
      "utf8",
    );
    process.stdout.write(`カタログ(${codegen}): ${cgPath}\n`);
  }
  return { ok: true, warnings: allWarnings };
}

function runRenderOnce(opts: RenderCliOptions): number {
  const {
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
  } = opts;

  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    process.stderr.write(`ERROR [E_IO] ${file}: ファイルを読み込めません（${err instanceof Error ? err.message : String(err)}）。\n  直し方: パスが存在するか確認する。\n`);
    return 1;
  }

  const startedAt = Date.now();
  const name = stripExt(file);
  const resolvedOut = resolve(outDir ?? join("out", name));
  mkdirSync(resolvedOut, { recursive: true });
  const baseLoad = makeImageLoader(file);
  const baseStyleLoad = makeStyleLoader(file);
  const baseGraphLoad = makeGraphLoader(file);
  const absFile = resolve(file);
  const resolvedStyleOverride = styleOverride ? resolve(styleOverride) : undefined;
  const rawJson = parseJson(text).value;

  // Phase 15: --locale-file 読み込み（{ "ja": {...}, "en": {...} } または単一辞書）
  const externalLocales = new Map<string, Record<string, string>>();
  let flatExternalLocaleStrings: Record<string, string> | undefined;
  if (localeFile) {
    const absLoc = resolve(localeFile);
    if (!existsSync(absLoc)) {
      process.stderr.write(`ERROR [E_IO] --locale-file: ファイルが見つかりません（${localeFile}）。\n  直し方: JSON ファイルのパスを確認する。\n`);
      return 1;
    }
    const parsedLoc = parseJson(readFileSync(absLoc, "utf8"));
    if (!parsedLoc.value || typeof parsedLoc.value !== "object" || Array.isArray(parsedLoc.value)) {
      process.stderr.write(`ERROR [E_LOCALE] --locale-file: JSON オブジェクトを指定してください。\n  直し方: { "ja": { "title": "..." }, "en": { "title": "..." } } の形式で書く。\n`);
      return 1;
    }
    const vals = Object.entries(parsedLoc.value as Record<string, JsonValue>);
    const isNested = vals.some(([, v]) => typeof v === "object" && v !== null && !Array.isArray(v));
    if (isNested) {
      for (const [lang, rawDict] of vals) {
        if (typeof rawDict === "object" && rawDict !== null && !Array.isArray(rawDict)) {
          const d: Record<string, string> = {};
          for (const [k, v] of Object.entries(rawDict)) {
            if (typeof v === "string") d[k] = v;
          }
          externalLocales.set(lang, d);
        }
      }
    } else {
      flatExternalLocaleStrings = {};
      for (const [k, v] of vals) {
        if (typeof v === "string") flatExternalLocaleStrings[k] = v;
      }
    }
  }

  // Phase 15: --all-locales（全ロケール一括書き出し＋多言語比較シート生成）
  if (allLocales) {
    const probe = compileGraphText(text, {
      loadImage: baseLoad,
      loadStyle: baseStyleLoad,
      loadGraph: baseGraphLoad,
      basePath: absFile,
      ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
      ...(lookOverride ? { lookOverride } : {}),
      ...(overrides.size > 0 ? { overrides } : {}),
      ...(clipName ? { clip: clipName } : {}),
      ...(direction ? { direction } : {}),
      ...(variantName ? { variant: variantName } : {}),
      ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
      ...(flatExternalLocaleStrings ? { localeStrings: flatExternalLocaleStrings } : {}),
    });
    const langSet = new Set<string>();
    if (probe.graph?.locales) {
      for (const l of probe.graph.locales.keys()) langSet.add(l);
    }
    for (const l of externalLocales.keys()) langSet.add(l);
    const langList = [...langSet];
    if (langList.length === 0) {
      process.stderr.write(
        'ERROR [E_LOCALE] --all-locales: ロケールが定義されていません。\n  直し方: グラフに "locales": { "ja": {...}, "en": {...} } を定義するか --locale-file を指定する。\n',
      );
      return 1;
    }

    const rows: ComparisonRowEntry[] = [];
    for (const lang of langList) {
      const c = compileGraphText(text, {
        loadImage: baseLoad,
        loadStyle: baseStyleLoad,
        loadGraph: baseGraphLoad,
        basePath: absFile,
        locale: lang,
        ...(externalLocales.has(lang)
          ? { localeStrings: externalLocales.get(lang) }
          : flatExternalLocaleStrings
            ? { localeStrings: flatExternalLocaleStrings }
            : {}),
        ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
        ...(lookOverride ? { lookOverride } : {}),
        ...(overrides.size > 0 ? { overrides } : {}),
        ...(clipName ? { clip: clipName } : {}),
        ...(direction ? { direction } : {}),
        ...(variantName ? { variant: variantName } : {}),
        ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
      });
      if (!c.graph) {
        process.stderr.write(formatIssues(c.issues) + "\n");
        return 1;
      }
      const r = renderGraph(c.graph);
      const locSheetPath = join(resolvedOut, `${name}.${lang}.sheet.png`);
      writeFileSync(locSheetPath, encodePng(r.sheet.buffer.width, r.sheet.buffer.height, r.sheet.buffer.rgba));
      rows.push({ label: `LOCALE ${lang.toUpperCase()}`, frames: r.frames });
    }
    const dark = buildComparisonSheet(rows, "dark", `LOCALES ${name}`);
    const light = buildComparisonSheet(rows, "light", `LOCALES ${name}`);
    const darkPath = join(resolvedOut, `${name}.locales.contact.png`);
    const lightPath = join(resolvedOut, `${name}.locales.contact.light.png`);
    writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
    writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
    process.stdout.write(`全 ${langList.length} ロケール (${langList.join(", ")}) を書き出しました: ${resolvedOut}\n`);
    process.stdout.write(`多言語比較シート(暗): ${darkPath}\n多言語比較シート(明): ${lightPath}\n所要時間: ${Date.now() - startedAt}ms\n`);
    return 0;
  }

  // Phase 7: --all-looks（時代別ルック 5 種比較シート: original / fc / gb / snes / hd2d）
  if (allLooks) {
    const looks: readonly LookPreset[] = ["none", "fc", "gb", "snes", "hd2d"];
    const rows: ComparisonRowEntry[] = [];
    for (const lk of looks) {
      const c = compileGraphText(text, {
        loadImage: baseLoad,
        loadStyle: baseStyleLoad,
        loadGraph: baseGraphLoad,
        basePath: absFile,
        lookOverride: lk,
        ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
        ...(overrides.size > 0 ? { overrides } : {}),
        ...(clipName ? { clip: clipName } : {}),
        ...(variantName ? { variant: variantName } : {}),
        ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
      });
      if (!c.graph) {
        process.stderr.write(formatIssues(c.issues) + "\n");
        return 1;
      }
      const r = renderGraph(c.graph);
      const label = lk === "none" ? `ORIGINAL (${r.diagnostics.totalColors}C)` : `${lk.toUpperCase()} (${r.diagnostics.totalColors}C)`;
      rows.push({ label, frames: r.frames });
    }
    const dark = buildComparisonSheet(rows, "dark", `ERA LOOKS ${name}`);
    const light = buildComparisonSheet(rows, "light", `ERA LOOKS ${name}`);
    const darkPath = join(resolvedOut, `${name}.looks.contact.png`);
    const lightPath = join(resolvedOut, `${name}.looks.contact.light.png`);
    writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
    writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
    process.stdout.write(`時代別ルック比較シート(暗): ${darkPath}\n時代別ルック比較シート(明): ${lightPath}\n所要時間: ${Date.now() - startedAt}ms\n`);
    return 0;
  }

  // Phase 3: --sweep <param>=v1,v2,...
  if (sweepRaw) {
    const eq = sweepRaw.indexOf("=");
    const paramKey = sweepRaw.slice(0, eq);
    const values = sweepRaw
      .slice(eq + 1)
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (values.length === 0) {
      process.stderr.write("ERROR [E_CLI] --sweep: 1 つ以上の値をカンマ区切りで指定してください。\n  直し方: --sweep bladeWidth=2,3,4\n");
      return 1;
    }
    const rows: ComparisonRowEntry[] = [];
    for (const v of values) {
      const ov = new Map(overrides);
      ov.set(paramKey, v);
      const c = compileGraphText(text, {
        loadImage: baseLoad,
        loadStyle: baseStyleLoad,
        loadGraph: baseGraphLoad,
        basePath: absFile,
        ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
        ...(lookOverride ? { lookOverride } : {}),
        overrides: ov,
        ...(clipName ? { clip: clipName } : {}),
        ...(variantName ? { variant: variantName } : {}),
        ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
      });
      if (!c.graph) {
        process.stderr.write(formatIssues(c.issues) + "\n");
        return 1;
      }
      const r = renderGraph(c.graph);
      rows.push({ label: `${paramKey}=${v}`, frames: r.frames });
    }
    const dark = buildComparisonSheet(rows, "dark", `SWEEP ${name} (${paramKey})`);
    const light = buildComparisonSheet(rows, "light", `SWEEP ${name} (${paramKey})`);
    const darkPath = join(resolvedOut, `${name}.sweep.contact.png`);
    const lightPath = join(resolvedOut, `${name}.sweep.contact.light.png`);
    writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
    writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
    process.stdout.write(`スウィープ比較シート(暗): ${darkPath}\nスウィープ比較シート(明): ${lightPath}\n所要時間: ${Date.now() - startedAt}ms\n`);
    return 0;
  }

  // Phase 3: --all-variants
  if (allVariants) {
    const probe = compileGraphText(text, {
      loadImage: baseLoad,
      loadStyle: baseStyleLoad,
      loadGraph: baseGraphLoad,
      basePath: absFile,
      ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
      ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
    });
    if (!probe.graph) {
      process.stderr.write(formatIssues(probe.issues) + "\n");
      return 1;
    }
    if (probe.graph.variants.size === 0) {
      process.stderr.write("ERROR [E_VARIANT] --all-variants: グラフに variants が定義されていません。\n  直し方: トップレベルに \"variants\": { ... } を定義する。\n");
      return 1;
    }
    const rows: ComparisonRowEntry[] = [];
    const variantManifest: Record<string, unknown> = {};
    let allVariantWarnings = 0;
    for (const vName of probe.graph.variants.keys()) {
      const c = compileGraphText(text, {
        loadImage: baseLoad,
        loadStyle: baseStyleLoad,
        loadGraph: baseGraphLoad,
        basePath: absFile,
        ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
        ...(lookOverride ? { lookOverride } : {}),
        variant: vName,
        ...(clipName ? { clip: clipName } : {}),
        ...(overrides.size > 0 ? { overrides } : {}),
        ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
      });
      if (!c.graph) {
        process.stderr.write(formatIssues(c.issues) + "\n");
        return 1;
      }
      const r = renderGraph(c.graph);
      const vDir = join(resolvedOut, "variants", vName);
      mkdirSync(vDir, { recursive: true });
      const vPng = encodePng(r.sheet.buffer.width, r.sheet.buffer.height, r.sheet.buffer.rgba);
      writeFileSync(join(vDir, `${name}_${vName}.sheet.png`), vPng);
      let vNormalPng: Uint8Array | undefined;
      if (r.sheet.normal && r.sheet.normalBuffer) {
        vNormalPng = encodePng(r.sheet.normalBuffer.width, r.sheet.normalBuffer.height, r.sheet.normalBuffer.rgba);
        writeFileSync(join(vDir, `${name}_${vName}.normal.png`), vNormalPng);
      }
      if (formats.length > 0 || manifest || codegen) {
        const extraMeta = detectPixelMetadata(c.graph, rawJson);
        let vDir4: ReturnType<typeof renderRpgMaker4DirFrames> = null;
        if (formats.includes("rpgmaker") && !rpgWindow && !extraMeta.autotile && !extraMeta.nineSlice && !c.graph.canvas.tile) {
          try {
            vDir4 = renderRpgMaker4DirFrames(text, absFile, c.graph, {
              variant: vName,
              ...(clipName ? { clip: clipName } : {}),
              ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
              ...(lookOverride ? { lookOverride } : {}),
              ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
              ...(overrides.size > 0 ? { overrides } : {}),
            });
          } catch (err) {
            process.stderr.write(
              `ERROR [E_RPGMAKER] render (--all-variants:${vName}): ${err instanceof Error ? err.message : String(err)}\n  直し方: directions とクリップ設定を確認する。\n`,
            );
            return 1;
          }
        }
        const vExportSheet: ExportAssetSheet = {
          name: `${name}_${vName}`,
          source: basename(file),
          png: vPng,
          ...(vNormalPng ? { normalPng: vNormalPng } : {}),
          width: r.sheet.buffer.width,
          height: r.sheet.buffer.height,
          frameWidth: c.graph.canvas.width * r.sheet.scale,
          frameHeight: c.graph.canvas.height * r.sheet.scale,
          scale: r.sheet.scale,
          fps: c.graph.canvas.fps,
          ...(c.graph.canvas.frameDurations ? { frameDurations: c.graph.canvas.frameDurations } : {}),
          loop: c.graph.canvas.loop,
          tile: c.graph.canvas.tile,
          anchorPx: [c.graph.canvas.anchor[0] * r.sheet.scale, c.graph.canvas.anchor[1] * r.sheet.scale],
          rects: r.sheet.rects,
          rawFrames: r.frames,
          ...(extraMeta.autotile ? { autotile: extraMeta.autotile } : {}),
          ...(extraMeta.nineSlice ? { nineSlice: extraMeta.nineSlice } : {}),
          ...(vDir4 && vDir4.events.length > 0 ? { events: vDir4.events } : r.events && r.events.length > 0 ? { events: r.events } : {}),
          ...(vDir4 ? { rpgMakerDirFrames: vDir4.frames, ...(vDir4.clipUsed ? { rpgClipUsed: vDir4.clipUsed } : {}) } : {}),
          ...(rpgTileSize ? { rpgTileSize } : {}),
          ...(rpgScale !== undefined ? { rpgScale } : {}),
          ...(rpgObject ? { rpgObject: true } : {}),
          ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
          ...(rpgWindow ? { rpgWindow: true } : {}),
        };
        const emitRes = emitRenderEngineOutputs(vExportSheet, vDir, formats, manifest, codegen, codegenOut);
        if (!emitRes.ok) return 1;
        allVariantWarnings += emitRes.warnings.length;
      }
      allVariantWarnings += r.diagnostics.warnings.length;
      rows.push({ label: `${vName} (${r.diagnostics.totalColors}C)`, frames: r.frames });
      variantManifest[vName] = { colors: r.diagnostics.totalColors, warnings: r.diagnostics.warnings.length };
    }
    const dark = buildComparisonSheet(rows, "dark", `VARIANTS ${name}`);
    const light = buildComparisonSheet(rows, "light", `VARIANTS ${name}`);
    const darkPath = join(resolvedOut, `${name}.variants.contact.png`);
    const lightPath = join(resolvedOut, `${name}.variants.contact.light.png`);
    writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
    writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
    writeFileSync(join(resolvedOut, `${name}.variants.json`), JSON.stringify(variantManifest, null, 2) + "\n", "utf8");
    process.stdout.write(`全 ${rows.length} バリアントを書き出しました: ${join(resolvedOut, "variants")}\n`);
    process.stdout.write(`比較シート(暗): ${darkPath}\n比較シート(明): ${lightPath}\n所要時間: ${Date.now() - startedAt}ms\n`);
    if (strict && allVariantWarnings > 0) {
      process.stderr.write(`ERROR [E_STRICT] render (--all-variants): --strict により ${allVariantWarnings} 件の警告で終了しました。\n  直し方: 出力された WARN を解消するか --strict を外す。\n`);
      return 1;
    }
    return 0;
  }

  // Phase 14: --all-directions（4 方向一括描画・比較シート・RPG ツクールネイティブ 4 方向出力）
  if (allDirections) {
    const probe = compileGraphText(text, {
      loadImage: baseLoad,
      loadStyle: baseStyleLoad,
      loadGraph: baseGraphLoad,
      basePath: absFile,
      ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
      ...(clipName ? { clip: clipName } : {}),
      ...(variantName ? { variant: variantName } : {}),
      ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
    });
    if (!probe.graph) {
      process.stderr.write(formatIssues(probe.issues) + "\n");
      return 1;
    }
    const dirList: readonly Direction4[] = probe.graph.directions && probe.graph.directions.length > 0 ? probe.graph.directions : VALID_DIRECTIONS;
    const rows: ComparisonRowEntry[] = [];
    const allFrames: PixelBuffer[] = [];
    const clipSpecs: ExportClipSpec[] = [];
    const rpgFrames: Partial<Record<Direction4, PixelBuffer[]>> = {};
    const allEvents: EvaluatedEvent[] = [];
    let scale = 1;
    let padPx = 0;

    let allDirWarnings = 0;

    for (const dir of dirList) {
      const c = compileGraphText(text, {
        loadImage: baseLoad,
        loadStyle: baseStyleLoad,
        loadGraph: baseGraphLoad,
        basePath: absFile,
        direction: dir,
        ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
        ...(lookOverride ? { lookOverride } : {}),
        ...(clipName ? { clip: clipName } : {}),
        ...(variantName ? { variant: variantName } : {}),
        ...(overrides.size > 0 ? { overrides } : {}),
        ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
      });
      if (!c.graph) {
        process.stderr.write(formatIssues(c.issues) + "\n");
        return 1;
      }
      const r = renderGraph(c.graph);
      allDirWarnings += c.issues.filter((i) => i.severity === "warning").length + r.diagnostics.warnings.length;
      scale = r.sheet.scale;
      padPx = r.sheet.paddingPx;
      const dDir = join(resolvedOut, "directions", dir);
      mkdirSync(dDir, { recursive: true });
      writeFileSync(join(dDir, `${name}_${dir}.sheet.png`), encodePng(r.sheet.buffer.width, r.sheet.buffer.height, r.sheet.buffer.rgba));
      if (r.gif) {
        writeFileSync(
          join(dDir, `${name}_${dir}.gif`),
          encodeGif(r.frames, c.graph.canvas.fps, r.gif.scale, r.gif.bg, c.graph.canvas.loop, c.graph.canvas.frameDurations),
        );
      }
      const startFrame = allFrames.length;
      allFrames.push(...r.frames);
      rpgFrames[dir] = r.frames;
      const tagName = clipName ? `${clipName}_${dir}` : dir;
      clipSpecs.push({
        name: tagName,
        from: startFrame,
        to: allFrames.length - 1,
        fps: c.graph.canvas.fps,
        loop: c.graph.canvas.loop,
        ...(c.graph.canvas.frameDurations ? { frameDurations: c.graph.canvas.frameDurations } : {}),
      });
      if (r.events) {
        for (const ev of r.events) {
          allEvents.push({ ...ev, frame: startFrame + ev.frame });
        }
      }
      rows.push({ label: `${dir.toUpperCase()} (${r.frames.length}F)`, frames: r.frames });
    }

    const packedAll = packSheet(allFrames, 0, padPx, scale);
    const mergedPng = encodePng(packedAll.buffer.width, packedAll.buffer.height, packedAll.buffer.rgba);
    const mergedPath = join(resolvedOut, `${name}.directions.sheet.png`);
    writeFileSync(mergedPath, mergedPng);

    if (formats.length > 0 || manifest || codegen) {
      const extraMeta = detectPixelMetadata(probe.graph, rawJson);
      const isTileOrUi = Boolean(rpgWindow || extraMeta.autotile || extraMeta.nineSlice || probe.graph.canvas.tile);
      const anyDirDur = clipSpecs.some((cl) => cl.frameDurations !== undefined);
      const flatDirDurations = anyDirDur
        ? clipSpecs.flatMap((cl) => {
            const count = cl.to - cl.from + 1;
            const fallbackMs = Math.max(10, Math.round(1000 / Math.max(1, cl.fps)));
            return Array.from({ length: count }, (_, idx) => cl.frameDurations?.[idx] ?? fallbackMs);
          })
        : undefined;
      const exportSheet: ExportAssetSheet = {
        name,
        source: basename(file),
        png: mergedPng,
        width: packedAll.buffer.width,
        height: packedAll.buffer.height,
        frameWidth: probe.graph.canvas.width * scale,
        frameHeight: probe.graph.canvas.height * scale,
        scale,
        fps: probe.graph.canvas.fps,
        ...(flatDirDurations && flatDirDurations.length === packedAll.rects.length ? { frameDurations: flatDirDurations } : {}),
        loop: probe.graph.canvas.loop,
        tile: probe.graph.canvas.tile,
        anchorPx: [probe.graph.canvas.anchor[0] * scale, probe.graph.canvas.anchor[1] * scale],
        rects: packedAll.rects,
        clips: clipSpecs,
        rawFrames: allFrames,
        ...(extraMeta.autotile ? { autotile: extraMeta.autotile } : {}),
        ...(extraMeta.nineSlice ? { nineSlice: extraMeta.nineSlice } : {}),
        ...(allEvents.length > 0 ? { events: allEvents } : {}),
        ...(!isTileOrUi ? { rpgMakerDirFrames: rpgFrames } : {}),
        ...(clipName ? { rpgClipUsed: clipName } : {}),
        ...(rpgTileSize ? { rpgTileSize } : {}),
        ...(rpgScale !== undefined ? { rpgScale } : {}),
        ...(rpgObject ? { rpgObject: true } : {}),
        ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
        ...(rpgWindow ? { rpgWindow: true } : {}),
      };
      const emitRes = emitRenderEngineOutputs(exportSheet, resolvedOut, formats, manifest, codegen, codegenOut);
      if (!emitRes.ok) return 1;
      allDirWarnings += emitRes.warnings.length;
    }

    const dark = buildComparisonSheet(rows, "dark", `DIRECTIONS ${name}${clipName ? ` (${clipName})` : ""}`);
    const light = buildComparisonSheet(rows, "light", `DIRECTIONS ${name}${clipName ? ` (${clipName})` : ""}`);
    const darkPath = join(resolvedOut, `${name}.directions.contact.png`);
    const lightPath = join(resolvedOut, `${name}.directions.contact.light.png`);
    writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
    writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
    process.stdout.write(`全 ${dirList.length} 方向を書き出しました: ${mergedPath}\n`);
    process.stdout.write(`確認シート(暗): ${darkPath}\n確認シート(明): ${lightPath}\n所要時間: ${Date.now() - startedAt}ms\n`);
    if (strict && allDirWarnings > 0) return 1;
    return 0;
  }

  // Phase 3: --all-clips
  if (allClips) {
    const probe = compileGraphText(text, {
      loadImage: baseLoad,
      loadStyle: baseStyleLoad,
      loadGraph: baseGraphLoad,
      basePath: absFile,
      ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
      ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
    });
    if (!probe.graph) {
      process.stderr.write(formatIssues(probe.issues) + "\n");
      return 1;
    }
    if (probe.graph.clips.size === 0) {
      process.stderr.write("ERROR [E_CLIP] --all-clips: グラフに clips が定義されていません。\n  直し方: トップレベルに \"clips\": { ... } を定義する。\n");
      return 1;
    }
    const rows: ComparisonRowEntry[] = [];
    const allAlbedoFrames: PixelBuffer[] = [];
    const allNormalFrames: PixelBuffer[] = [];
    const allSlotFrames = new Map<string, { z: number; frames: PixelBuffer[] }>();
    const clipsMeta: Record<
      string,
      {
        frames: number;
        fps: number;
        frameDurations?: readonly number[];
        loop: boolean;
        startFrame: number;
        rects: [number, number, number, number][];
      }
    > = {};
    let hasAnyNormal = false;
    let scale = 1;
    let padPx = 0;

    let allClipWarnings = 0;

    for (const [cName, cDef] of probe.graph.clips) {
      const c = compileGraphText(text, {
        loadImage: baseLoad,
        loadStyle: baseStyleLoad,
        loadGraph: baseGraphLoad,
        basePath: absFile,
        ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
        ...(lookOverride ? { lookOverride } : {}),
        clip: cName,
        ...(variantName ? { variant: variantName } : {}),
        ...(overrides.size > 0 ? { overrides } : {}),
        ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
      });
      if (!c.graph) {
        process.stderr.write(formatIssues(c.issues) + "\n");
        return 1;
      }
      const r = renderGraph(c.graph);
      allClipWarnings += c.issues.filter((i) => i.severity === "warning").length + r.diagnostics.warnings.length;
      scale = r.sheet.scale;
      padPx = r.sheet.paddingPx;
      const cDir = join(resolvedOut, "clips", cName);
      mkdirSync(cDir, { recursive: true });
      writeFileSync(join(cDir, `${name}_${cName}.sheet.png`), encodePng(r.sheet.buffer.width, r.sheet.buffer.height, r.sheet.buffer.rgba));
      if (r.gif) {
        writeFileSync(
          join(cDir, `${name}_${cName}.gif`),
          encodeGif(r.frames, c.graph.canvas.fps, r.gif.scale, r.gif.bg, c.graph.canvas.loop, c.graph.canvas.frameDurations),
        );
      }
      if (r.sheet.normal && r.sheet.normalBuffer && r.normalFrames) {
        hasAnyNormal = true;
        writeFileSync(join(cDir, `${name}_${cName}.normal.png`), encodePng(r.sheet.normalBuffer.width, r.sheet.normalBuffer.height, r.sheet.normalBuffer.rgba));
        allNormalFrames.push(...r.normalFrames);
      }
      if (r.slots && r.slots.length > 0) {
        for (const sl of r.slots) {
          let entry = allSlotFrames.get(sl.name);
          if (!entry) {
            entry = { z: sl.z, frames: [] };
            allSlotFrames.set(sl.name, entry);
          }
          entry.frames.push(...sl.frames);
        }
      }
      const startFrame = allAlbedoFrames.length;
      allAlbedoFrames.push(...r.frames);
      clipsMeta[cName] = {
        frames: cDef.frames,
        fps: cDef.fps,
        ...(c.graph.canvas.frameDurations ? { frameDurations: c.graph.canvas.frameDurations } : {}),
        loop: cDef.loop,
        startFrame,
        rects: [],
      };
      rows.push({ label: `${cName} ${cDef.frames}F ${cDef.fps}FPS${cDef.loop ? " LOOP" : ""}`, frames: r.frames });
    }

    // 統合マルチクリップスプライトシート（横 1 列 or クリップ長基準）
    const packedAll = packSheet(allAlbedoFrames, 0, padPx, scale);
    const clipSpecs: ExportClipSpec[] = [];
    for (const [cName, entry] of Object.entries(clipsMeta)) {
      entry.rects = packedAll.rects.slice(entry.startFrame, entry.startFrame + entry.frames);
      clipSpecs.push({
        name: cName,
        from: entry.startFrame,
        to: entry.startFrame + entry.frames - 1,
        fps: entry.fps,
        loop: entry.loop,
        ...(entry.frameDurations ? { frameDurations: entry.frameDurations } : {}),
      });
    }
    const anyClipDur = clipSpecs.some((cl) => cl.frameDurations !== undefined);
    const flatClipDurations = anyClipDur
      ? clipSpecs.flatMap((cl) => {
          const count = cl.to - cl.from + 1;
          const fallbackMs = Math.max(10, Math.round(1000 / Math.max(1, cl.fps)));
          return Array.from({ length: count }, (_, idx) => cl.frameDurations?.[idx] ?? fallbackMs);
        })
      : undefined;
    const mergedPng = encodePng(packedAll.buffer.width, packedAll.buffer.height, packedAll.buffer.rgba);
    const mergedSheetPath = join(resolvedOut, `${name}.clips.sheet.png`);
    const mergedMetaPath = join(resolvedOut, `${name}.clips.sheet.json`);
    writeFileSync(mergedSheetPath, mergedPng);
    writeFileSync(
      mergedMetaPath,
      JSON.stringify(
        {
          name,
          size: [probe.graph.canvas.width, probe.graph.canvas.height],
          anchor: probe.graph.canvas.anchor,
          scale,
          sheetSize: [packedAll.buffer.width, packedAll.buffer.height],
          clips: clipsMeta,
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    let mergedNormalPng: Uint8Array | undefined;
    if (hasAnyNormal && allNormalFrames.length === allAlbedoFrames.length) {
      const packedNorm = packSheet(allNormalFrames, 0, padPx, scale);
      mergedNormalPng = encodePng(packedNorm.buffer.width, packedNorm.buffer.height, packedNorm.buffer.rgba);
      writeFileSync(join(resolvedOut, `${name}.clips.normal.png`), mergedNormalPng);
    }

    if (formats.length > 0 || manifest || codegen) {
      const extraMeta = detectPixelMetadata(probe.graph, rawJson);
      const clipLocaleStrings =
        locale && externalLocales.has(locale) ? externalLocales.get(locale) : flatExternalLocaleStrings;
      let dir4Result: ReturnType<typeof renderRpgMaker4DirFrames> = null;
      if (formats.includes("rpgmaker") && !rpgWindow && !extraMeta.autotile && !extraMeta.nineSlice && !probe.graph.canvas.tile) {
        try {
          dir4Result = renderRpgMaker4DirFrames(text, absFile, probe.graph, {
            ...(variantName ? { variant: variantName } : {}),
            ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
            ...(lookOverride ? { lookOverride } : {}),
            ...(locale ? { locale } : {}),
            ...(clipLocaleStrings ? { localeStrings: clipLocaleStrings } : {}),
            ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
            ...(overrides.size > 0 ? { overrides } : {}),
          });
        } catch (err) {
          process.stderr.write(
            `ERROR [E_RPGMAKER] render (--all-clips): ${err instanceof Error ? err.message : String(err)}\n  直し方: directions とクリップ設定を確認する。\n`,
          );
          return 1;
        }
        if (dir4Result) allClipWarnings += dir4Result.warnings.length;
      }
      const aseLayers =
        allSlotFrames.size > 0
          ? [...allSlotFrames.entries()]
              .sort(([, a], [, b]) => a.z - b.z)
              .map(([sName, entry]) => ({ name: sName, frames: entry.frames }))
          : undefined;
      const exportSheet: ExportAssetSheet = {
        name,
        source: basename(file),
        png: mergedPng,
        ...(mergedNormalPng ? { normalPng: mergedNormalPng } : {}),
        width: packedAll.buffer.width,
        height: packedAll.buffer.height,
        frameWidth: probe.graph.canvas.width * scale,
        frameHeight: probe.graph.canvas.height * scale,
        scale,
        fps: probe.graph.canvas.fps,
        ...(flatClipDurations && flatClipDurations.length === packedAll.rects.length ? { frameDurations: flatClipDurations } : {}),
        loop: probe.graph.canvas.loop,
        tile: probe.graph.canvas.tile,
        anchorPx: [probe.graph.canvas.anchor[0] * scale, probe.graph.canvas.anchor[1] * scale],
        rects: packedAll.rects,
        clips: clipSpecs,
        rawFrames: allAlbedoFrames,
        ...(extraMeta.autotile ? { autotile: extraMeta.autotile } : {}),
        ...(extraMeta.nineSlice ? { nineSlice: extraMeta.nineSlice } : {}),
        ...(dir4Result && dir4Result.events.length > 0 ? { events: dir4Result.events } : {}),
        ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
        ...(rpgTileSize ? { rpgTileSize } : {}),
        ...(rpgScale !== undefined ? { rpgScale } : {}),
        ...(rpgObject ? { rpgObject: true } : {}),
        ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
        ...(rpgWindow ? { rpgWindow: true } : {}),
        ...(aseLayers ? { asepriteLayers: aseLayers } : {}),
      };
      const emitRes = emitRenderEngineOutputs(exportSheet, resolvedOut, formats, manifest, codegen, codegenOut);
      if (!emitRes.ok) return 1;
      allClipWarnings += emitRes.warnings.length;
    }

    const dark = buildComparisonSheet(rows, "dark", `CLIPS ${name}`);
    const light = buildComparisonSheet(rows, "light", `CLIPS ${name}`);
    const darkPath = join(resolvedOut, `${name}.clips.contact.png`);
    const lightPath = join(resolvedOut, `${name}.clips.contact.light.png`);
    writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
    writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
    process.stdout.write(`全 ${rows.length} クリップを書き出しました: ${mergedSheetPath}\n`);
    process.stdout.write(`確認シート(暗): ${darkPath}\n確認シート(明): ${lightPath}\n所要時間: ${Date.now() - startedAt}ms\n`);
    if (strict && allClipWarnings > 0) return 1;
    return 0;
  }

  const activeLocaleStrings =
    locale && externalLocales.has(locale)
      ? externalLocales.get(locale)
      : flatExternalLocaleStrings ?? (externalLocales.size > 0 ? externalLocales.values().next().value : undefined);

  const compileOpts: CompileOptions = {
    loadImage: baseLoad,
    loadStyle: baseStyleLoad,
    loadGraph: baseGraphLoad,
    basePath: absFile,
    ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
    ...(lookOverride ? { lookOverride } : {}),
    ...(overrides.size > 0 ? { overrides } : {}),
    ...(clipName ? { clip: clipName } : {}),
    ...(direction ? { direction } : {}),
    ...(variantName ? { variant: variantName } : {}),
    ...(locale ? { locale } : {}),
    ...(activeLocaleStrings ? { localeStrings: activeLocaleStrings } : {}),
    ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
  };
  const compiled = compileGraphText(text, compileOpts);
  if (compiled.issues.length > 0) {
    const stream = compiled.issues.some((i) => i.severity === "error") ? process.stderr : process.stdout;
    stream.write(formatIssues(compiled.issues) + "\n");
  }
  if (!compiled.graph) return 1;

  const graph = compiled.graph;

  if (targetNodes.length > 0) {
    for (const nodeId of targetNodes) {
      if (!graph.nodes.has(nodeId) && !graph.partInstances.has(nodeId)) {
        const cand = suggest(nodeId, [...graph.nodes.keys(), ...graph.partInstances.keys()]);
        process.stderr.write(
          `ERROR [E_REF] --node ${nodeId}: グラフにノード "${nodeId}" は存在しません。\n  直し方: ${cand ? `"${cand}" の打ち間違いですか？` : `定義済みノード: ${[...graph.nodes.keys()].join(", ")}`}\n`,
        );
        return 1;
      }
      const res = renderGraph(graph, nodeId);
      const dark = buildContactSheet(res.frames, graph.canvas, {
        theme: "dark",
        gridFrame,
        showAnchor,
        showValue,
        allColorsHex: res.diagnostics.allColorsHex,
        title: `${name} NODE:${nodeId}`,
      });
      const light = buildContactSheet(res.frames, graph.canvas, {
        theme: "light",
        gridFrame,
        showAnchor,
        showValue,
        allColorsHex: res.diagnostics.allColorsHex,
        title: `${name} NODE:${nodeId}`,
      });
      const darkPath = join(resolvedOut, `${name}.node.${nodeId}.contact.png`);
      const lightPath = join(resolvedOut, `${name}.node.${nodeId}.contact.light.png`);
      writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
      writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));
      process.stdout.write(`--- node: ${nodeId} ---\n`);
      process.stdout.write(formatDiagnosticsTable(res.diagnostics, graph.canvas) + "\n");
      if (res.diagnostics.warnings.length > 0) {
        process.stdout.write(formatIssues(res.diagnostics.warnings) + "\n");
      }
      process.stdout.write(`確認シート(暗): ${darkPath}\n確認シート(明): ${lightPath}\n`);
    }
    return 0;
  }

  const res = renderGraph(graph);
  const isSetPreview = overrides.size > 0;
  const prefix = isSetPreview ? `${name}.set` : name;

  const dark = buildContactSheet(res.frames, graph.canvas, {
    theme: "dark",
    gridFrame,
    showAnchor,
    showValue,
    allColorsHex: res.diagnostics.allColorsHex,
    title: `${name} ${graph.canvas.width}X${graph.canvas.height}${graph.canvas.frames > 1 ? ` ${graph.canvas.frames}F` : ""}${graph.canvas.tile ? " TILE" : ""}`,
  });
  const light = buildContactSheet(res.frames, graph.canvas, {
    theme: "light",
    gridFrame,
    showAnchor,
    showValue,
    allColorsHex: res.diagnostics.allColorsHex,
    title: `${name} ${graph.canvas.width}X${graph.canvas.height}${graph.canvas.frames > 1 ? ` ${graph.canvas.frames}F` : ""}${graph.canvas.tile ? " TILE" : ""}`,
  });

  const darkPath = join(resolvedOut, `${prefix}.contact.png`);
  const lightPath = join(resolvedOut, `${prefix}.contact.light.png`);
  writeFileSync(darkPath, encodePng(dark.width, dark.height, dark.rgba));
  writeFileSync(lightPath, encodePng(light.width, light.height, light.rgba));

  if (!isSetPreview) {
    if (res.hasSheetOutput) {
      const sheetPng = encodePng(res.sheet.buffer.width, res.sheet.buffer.height, res.sheet.buffer.rgba);
      const sheetPngPath = join(resolvedOut, `${name}.sheet.png`);
      const sheetJsonPath = join(resolvedOut, `${name}.sheet.json`);
      writeFileSync(sheetPngPath, sheetPng);
      const meta = {
        name,
        size: [graph.canvas.width, graph.canvas.height],
        frames: graph.canvas.frames,
        fps: graph.canvas.fps,
        ...(graph.canvas.frameDurations ? { frameDurations: graph.canvas.frameDurations } : {}),
        loop: graph.canvas.loop,
        tile: graph.canvas.tile,
        anchor: graph.canvas.anchor,
        scale: res.sheet.scale,
        sheetSize: [res.sheet.buffer.width, res.sheet.buffer.height],
        rects: res.sheet.rects,
        palette: formatPaletteSummary(graph.palette),
      };
      writeFileSync(sheetJsonPath, JSON.stringify(meta, null, 2) + "\n", "utf8");
      process.stdout.write(`成果物(sheet): ${sheetPngPath}\n`);

      let normalPng: Uint8Array | undefined;
      if (res.sheet.normal && res.sheet.normalBuffer && res.normalFrames) {
        const normalPngPath = join(resolvedOut, `${name}.normal.png`);
        normalPng = encodePng(res.sheet.normalBuffer.width, res.sheet.normalBuffer.height, res.sheet.normalBuffer.rgba);
        writeFileSync(normalPngPath, normalPng);
        const normPreview = buildNormalPreviewSheet(res.frames, res.normalFrames, "dark", `NORMAL ${name}`);
        writeFileSync(join(resolvedOut, `${name}.normal.contact.png`), encodePng(normPreview.width, normPreview.height, normPreview.rgba));
        process.stdout.write(`成果物(normal): ${normalPngPath}\n`);
      }

      // Phase 9: HD-2D Emissive / Specular マルチチャンネル書き出し
      let emissivePng: Uint8Array | undefined;
      if (res.sheet.emissive && res.sheet.emissiveBuffer) {
        const emPath = join(resolvedOut, `${name}.emissive.png`);
        emissivePng = encodePng(res.sheet.emissiveBuffer.width, res.sheet.emissiveBuffer.height, res.sheet.emissiveBuffer.rgba);
        writeFileSync(emPath, emissivePng);
        process.stdout.write(`成果物(emissive): ${emPath}\n`);
      }
      let specularPng: Uint8Array | undefined;
      if (res.sheet.specular && res.sheet.specularBuffer) {
        const spPath = join(resolvedOut, `${name}.specular.png`);
        specularPng = encodePng(res.sheet.specularBuffer.width, res.sheet.specularBuffer.height, res.sheet.specularBuffer.rgba);
        writeFileSync(spPath, specularPng);
        process.stdout.write(`成果物(specular): ${spPath}\n`);
      }
      if (res.emissiveFrames || res.specularFrames) {
        const chSheet = buildChannelsPreviewSheet(
          res.frames,
          {
            ...(res.normalFrames ? { normal: res.normalFrames } : {}),
            ...(res.emissiveFrames ? { emissive: res.emissiveFrames } : {}),
            ...(res.specularFrames ? { specular: res.specularFrames } : {}),
          },
          "dark",
          `HD-2D CHANNELS ${name}`,
        );
        const chPath = join(resolvedOut, `${name}.channels.contact.png`);
        writeFileSync(chPath, encodePng(chSheet.width, chSheet.height, chSheet.rgba));
        process.stdout.write(`マルチチャンネル確認シート: ${chPath}\n`);
      }

      let exportExtraWarnings = 0;
      if (formats.length > 0 || manifest || codegen) {
        const extraMeta = detectPixelMetadata(graph, rawJson);
        let dir4Result: ReturnType<typeof renderRpgMaker4DirFrames> = null;
        if (formats.includes("rpgmaker") && !rpgWindow && !extraMeta.autotile && !extraMeta.nineSlice && !graph.canvas.tile) {
          try {
            dir4Result = renderRpgMaker4DirFrames(text, absFile, graph, {
              ...(variantName ? { variant: variantName } : {}),
              ...(clipName ? { clip: clipName } : {}),
              ...(resolvedStyleOverride ? { styleOverride: resolvedStyleOverride } : {}),
              ...(lookOverride ? { lookOverride } : {}),
              ...(locale ? { locale } : {}),
              ...(activeLocaleStrings ? { localeStrings: activeLocaleStrings } : {}),
              ...(imageOverride ? { imageOverride: resolve(imageOverride) } : {}),
              ...(overrides.size > 0 ? { overrides } : {}),
            });
          } catch (err) {
            process.stderr.write(
              `ERROR [E_RPGMAKER] render: ${err instanceof Error ? err.message : String(err)}\n  直し方: directions とクリップ設定を確認する。\n`,
            );
            return 1;
          }
          if (dir4Result) exportExtraWarnings += dir4Result.warnings.length;
        }
        const effectiveEvents = dir4Result ? dir4Result.events : res.events;
        const exportSheet: ExportAssetSheet = {
          name,
          source: basename(file),
          png: sheetPng,
          ...(normalPng ? { normalPng } : {}),
          ...(emissivePng ? { emissivePng } : {}),
          ...(specularPng ? { specularPng } : {}),
          width: res.sheet.buffer.width,
          height: res.sheet.buffer.height,
          frameWidth: graph.canvas.width * res.sheet.scale,
          frameHeight: graph.canvas.height * res.sheet.scale,
          scale: res.sheet.scale,
          fps: graph.canvas.fps,
          ...(graph.canvas.frameDurations ? { frameDurations: graph.canvas.frameDurations } : {}),
          loop: graph.canvas.loop,
          tile: graph.canvas.tile,
          anchorPx: [graph.canvas.anchor[0] * res.sheet.scale, graph.canvas.anchor[1] * res.sheet.scale],
          rects: res.sheet.rects,
          rawFrames: res.frames,
          ...(extraMeta.autotile ? { autotile: extraMeta.autotile } : {}),
          ...(extraMeta.nineSlice ? { nineSlice: extraMeta.nineSlice } : {}),
          ...(effectiveEvents && effectiveEvents.length > 0 ? { events: effectiveEvents } : {}),
          ...(dir4Result ? { rpgMakerDirFrames: dir4Result.frames, ...(dir4Result.clipUsed ? { rpgClipUsed: dir4Result.clipUsed } : {}) } : {}),
          ...(rpgTileSize ? { rpgTileSize } : {}),
          ...(rpgScale !== undefined ? { rpgScale } : {}),
          ...(rpgObject ? { rpgObject: true } : {}),
          ...(rpgObjectAnimation ? { rpgObjectAnimation } : {}),
          ...(rpgWindow ? { rpgWindow: true } : {}),
          ...(res.slots && res.slots.length > 0
            ? {
                asepriteLayers: [...res.slots]
                  .sort((a, b) => a.z - b.z)
                  .map((s) => ({ name: s.name, frames: s.frames })),
              }
            : res.parallaxLayers && res.parallaxLayers.length > 0
              ? {
                  asepriteLayers: res.parallaxLayers.map((pl) => ({ name: pl.name, frames: pl.frames })),
                }
              : {}),
        };
        const emitRes = emitRenderEngineOutputs(exportSheet, resolvedOut, formats, manifest, codegen, codegenOut);
        if (!emitRes.ok) return 1;
        exportExtraWarnings += emitRes.warnings.length;
      }
      if (strict && exportExtraWarnings > 0) {
        return 1;
      }
    }

    if (res.gif) {
      const gifPath = join(resolvedOut, `${name}.gif`);
      const gifBuf = encodeGif(
        res.frames,
        graph.canvas.fps,
        res.gif.scale,
        res.gif.bg,
        res.gif.loop,
        graph.canvas.frameDurations,
      );
      writeFileSync(gifPath, gifBuf);
      process.stdout.write(`成果物(gif): ${gifPath}\n`);
    }

    if (res.sequence) {
      const seqDir = join(resolvedOut, "frames");
      mkdirSync(seqDir, { recursive: true });
      for (let i = 0; i < res.frames.length; i++) {
        const f = res.frames[i]!;
        const scaled = scaleNearestRgba(f.rgba, f.width, f.height, res.sequence.scale);
        const num = String(res.sequence.startIndex + i).padStart(res.sequence.digits, "0");
        writeFileSync(join(seqDir, `${name}_${num}.png`), encodePng(scaled.width, scaled.height, scaled.rgba));
        if (res.sequence.normal && res.normalFrames?.[i]) {
          const nf = res.normalFrames[i]!;
          const nScaled = scaleNearestRgba(nf.rgba, nf.width, nf.height, res.sequence.scale);
          writeFileSync(join(seqDir, `${name}_${num}_normal.png`), encodePng(nScaled.width, nScaled.height, nScaled.rgba));
        }
        if (res.sequence.emissive && res.emissiveFrames?.[i]) {
          const ef = res.emissiveFrames[i]!;
          const eScaled = scaleNearestRgba(ef.rgba, ef.width, ef.height, res.sequence.scale);
          writeFileSync(join(seqDir, `${name}_${num}_emissive.png`), encodePng(eScaled.width, eScaled.height, eScaled.rgba));
        }
        if (res.sequence.specular && res.specularFrames?.[i]) {
          const sf = res.specularFrames[i]!;
          const sScaled = scaleNearestRgba(sf.rgba, sf.width, sf.height, res.sequence.scale);
          writeFileSync(join(seqDir, `${name}_${num}_specular.png`), encodePng(sScaled.width, sScaled.height, sScaled.rgba));
        }
      }
      process.stdout.write(`成果物(sequence): ${seqDir} (${res.frames.length} 枚)\n`);
    }

    // Phase 7: パララックス多層レイヤー書き出し
    if (res.parallaxLayers && res.parallaxLayers.length > 0) {
      const layersDir = join(resolvedOut, "layers");
      mkdirSync(layersDir, { recursive: true });
      const manifestLayers: Array<{ index: number; name: string; node: string; speed: number; file: string }> = [];
      const layerRows: ComparisonRowEntry[] = [];
      for (let i = 0; i < res.parallaxLayers.length; i++) {
        const pl = res.parallaxLayers[i]!;
        const packedL = packSheet(pl.frames, 0, 0, res.sheet.scale);
        const fName = `${String(i).padStart(2, "0")}_${pl.name}.png`;
        writeFileSync(join(layersDir, fName), encodePng(packedL.buffer.width, packedL.buffer.height, packedL.buffer.rgba));
        manifestLayers.push({ index: i, name: pl.name, node: pl.node, speed: pl.speed, file: `layers/${fName}` });
        layerRows.push({ label: `L${i} ${pl.name} (x${pl.speed})`, frames: pl.frames });
      }
      layerRows.push({ label: "COMBINED", frames: res.frames });
      const pDark = buildComparisonSheet(layerRows, "dark", `PARALLAX ${name}`);
      writeFileSync(join(resolvedOut, `${name}.parallax.contact.png`), encodePng(pDark.width, pDark.height, pDark.rgba));
      writeFileSync(
        join(resolvedOut, `${name}.parallax.json`),
        JSON.stringify(
          {
            name,
            size: [graph.canvas.width, graph.canvas.height],
            frames: graph.canvas.frames,
            fps: graph.canvas.fps,
            layers: manifestLayers,
          },
          null,
          2,
        ) + "\n",
        "utf8",
      );
      process.stdout.write(`成果物(parallax): ${layersDir} (${res.parallaxLayers.length} 層)\n`);
    }

    // Phase 9: モジュラー着せ替えスロット分割書き出し（--split-slots または slots 定義あり時）
    if (res.slots && res.slots.length > 0 && splitSlots) {
      const slotsDir = join(resolvedOut, "slots");
      mkdirSync(slotsDir, { recursive: true });
      const slotManifest: Array<{
        name: string;
        node: string;
        z: number;
        sheet: string;
        normal?: string;
        emissive?: string;
        specular?: string;
      }> = [];
      const slotRows: ComparisonRowEntry[] = [];
      for (const sl of res.slots) {
        const packedS = packSheet(sl.frames, res.sheet.columns, res.sheet.paddingPx, res.sheet.scale);
        const fName = `${sl.name}.sheet.png`;
        writeFileSync(join(slotsDir, fName), encodePng(packedS.buffer.width, packedS.buffer.height, packedS.buffer.rgba));
        const entry: (typeof slotManifest)[number] = {
          name: sl.name,
          node: sl.node,
          z: sl.z,
          sheet: `slots/${fName}`,
        };
        if (sl.normalFrames) {
          const packedN = packSheet(sl.normalFrames, res.sheet.columns, res.sheet.paddingPx, res.sheet.scale);
          const nfName = `${sl.name}.normal.png`;
          writeFileSync(join(slotsDir, nfName), encodePng(packedN.buffer.width, packedN.buffer.height, packedN.buffer.rgba));
          entry.normal = `slots/${nfName}`;
        }
        if (sl.emissiveFrames) {
          const packedE = packSheet(sl.emissiveFrames, res.sheet.columns, res.sheet.paddingPx, res.sheet.scale);
          const efName = `${sl.name}.emissive.png`;
          writeFileSync(join(slotsDir, efName), encodePng(packedE.buffer.width, packedE.buffer.height, packedE.buffer.rgba));
          entry.emissive = `slots/${efName}`;
        }
        if (sl.specularFrames) {
          const packedSp = packSheet(sl.specularFrames, res.sheet.columns, res.sheet.paddingPx, res.sheet.scale);
          const spfName = `${sl.name}.specular.png`;
          writeFileSync(join(slotsDir, spfName), encodePng(packedSp.buffer.width, packedSp.buffer.height, packedSp.buffer.rgba));
          entry.specular = `slots/${spfName}`;
        }
        slotManifest.push(entry);
        slotRows.push({ label: `Z${sl.z} ${sl.name}`, frames: sl.frames });
      }
      slotRows.push({ label: "COMBINED", frames: res.frames });
      const sSheet = buildComparisonSheet(slotRows, "dark", `MODULAR SLOTS ${name}`);
      const sContactPath = join(resolvedOut, `${name}.slots.contact.png`);
      writeFileSync(sContactPath, encodePng(sSheet.width, sSheet.height, sSheet.rgba));
      const sJsonPath = join(resolvedOut, `${name}.slots.json`);
      writeFileSync(
        sJsonPath,
        JSON.stringify(
          {
            name,
            size: [graph.canvas.width, graph.canvas.height],
            frames: graph.canvas.frames,
            fps: graph.canvas.fps,
            anchor: graph.canvas.anchor,
            slots: slotManifest,
          },
          null,
          2,
        ) + "\n",
        "utf8",
      );
      process.stdout.write(`成果物(slots): ${slotsDir} (${res.slots.length} スロット) / ${sContactPath}\n`);
    }

    // Phase 9: 自動ソケット＆ヒットボックス JSON ＋ オーバーレイ確認シート
    if (res.socketsData && (graph.sockets.length > 0 || graph.hitboxes.length > 0 || showSockets)) {
      const sockJsonPath = join(resolvedOut, `${name}.sockets.json`);
      writeFileSync(sockJsonPath, JSON.stringify({ name, ...res.socketsData }, null, 2) + "\n", "utf8");
      process.stdout.write(`成果物(sockets): ${sockJsonPath}\n`);
      if (showSockets) {
        const sockSheet = buildSocketsOverlaySheet(res.frames, res.socketsData, "dark", `SOCKETS & HITBOXES ${name}`);
        const sockPngPath = join(resolvedOut, `${name}.sockets.contact.png`);
        writeFileSync(sockPngPath, encodePng(sockSheet.width, sockSheet.height, sockSheet.rgba));
        process.stdout.write(`ソケット確認シート: ${sockPngPath}\n`);
      }
    }

    // Phase 14: アニメーションフレームイベント JSON 書き出し
    if (res.events && res.events.length > 0) {
      const evJsonPath = join(resolvedOut, `${name}.events.json`);
      writeFileSync(
        evJsonPath,
        JSON.stringify(
          {
            name,
            ...(graph.activeClip ? { clip: graph.activeClip } : {}),
            ...(graph.activeDirection ? { direction: graph.activeDirection } : {}),
            frames: graph.canvas.frames,
            fps: graph.canvas.fps,
            events: res.events,
          },
          null,
          2,
        ) + "\n",
        "utf8",
      );
      process.stdout.write(`成果物(events): ${evJsonPath} (${res.events.length} 件)\n`);
    }

    const statsJsonPath = join(resolvedOut, `${name}.stats.json`);
    writeFileSync(statsJsonPath, JSON.stringify(res.diagnostics, null, 2) + "\n", "utf8");
  }

  // Phase 11: 色覚多様性 & 明度対比チェック（--check-a11y）
  if (checkA11y) {
    const { sheet: a11ySheet, summary } = buildA11ySheet(res.frames, "dark", `A11Y VISION ${name}`);
    const a11yPath = join(resolvedOut, `${prefix}.a11y.contact.png`);
    writeFileSync(a11yPath, encodePng(a11ySheet.width, a11ySheet.height, a11ySheet.rgba));
    process.stdout.write(
      `色覚確認シート: ${a11yPath} (コントラスト比 ${summary.wcagContrastRatio}:1, D型衝突:${summary.deutanConfusions}, P型衝突:${summary.protanConfusions}, 判定:${summary.verdict})\n`,
    );
  }

  const elapsedMs = Date.now() - startedAt;
  process.stdout.write(formatDiagnosticsTable(res.diagnostics, graph.canvas) + "\n");
  if (res.diagnostics.warnings.length > 0) {
    process.stdout.write(formatIssues(res.diagnostics.warnings) + "\n");
  }
  process.stdout.write(`確認シート(暗): ${darkPath}\n確認シート(明): ${lightPath}\n所要時間: ${elapsedMs}ms\n`);

  if (strict && (res.diagnostics.warnings.length > 0 || compiled.issues.length > 0)) {
    return 1;
  }
  return 0;
}

async function cmdRender(args: string[]): Promise<number> {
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
        process.stderr.write("ERROR [E_CLI] --out: 出力先フォルダを指定してください。\n  直し方: --out out/my-dir\n");
        return 1;
      }
      outDir = v;
    } else if (a === "--format") {
      const raw = args[++i] ?? "";
      const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
      if (parts.length === 0) {
        process.stderr.write(`ERROR [E_CLI] --format: 書き出し形式を指定してください。\n  直し方: --format ${EXPORT_FORMATS.join(" | ")}\n`);
        return 1;
      }
      for (const f of parts) {
        if (!(EXPORT_FORMATS as readonly string[]).includes(f)) {
          const cand = suggest(f, EXPORT_FORMATS);
          process.stderr.write(
            `ERROR [E_CLI] --format: 未知の書き出し形式 "${f}" です。\n  直し方: ${cand ? `--format ${cand}` : `使える形式: ${EXPORT_FORMATS.join(", ")}`}\n`,
          );
          return 1;
        }
        if (!formats.includes(f as ExportFormat)) formats.push(f as ExportFormat);
      }
    } else if (a === "--manifest") {
      manifest = args[++i];
      if (!manifest) {
        process.stderr.write("ERROR [E_CLI] --manifest: マニフェスト JSON のファイル名を指定してください。\n  直し方: --manifest manifest.json\n");
        return 1;
      }
    } else if (a === "--codegen") {
      const cg = args[++i];
      if (!cg || !(CODEGEN_TARGETS as readonly string[]).includes(cg)) {
        process.stderr.write('ERROR [E_CLI] --codegen: ts / gd / cs のいずれかを指定してください。\n  直し方: --codegen ts\n');
        return 1;
      }
      codegen = cg as CodegenTarget;
    } else if (a === "--codegen-out") {
      codegenOut = args[++i];
      if (!codegenOut) {
        process.stderr.write("ERROR [E_CLI] --codegen-out: 出力先ファイルパスを指定してください。\n  直し方: --codegen-out catalog.ts\n");
        return 1;
      }
    } else if (a === "--rpg-tile-size") {
      const raw = args[++i];
      const n = raw && !raw.startsWith("-") ? Number(raw) : NaN;
      if (!raw || raw.startsWith("-") || !isRpgMakerTileSize(n)) {
        process.stderr.write(
          `ERROR [E_CLI] --rpg-tile-size: "${raw ?? ""}" は RPG ツクール MZ で使えません。\n  直し方: ${RPGMAKER_TILE_SIZES.join(" / ")} のいずれかを指定する（既定 48）。\n`,
        );
        return 1;
      }
      rpgTileSize = n;
    } else if (a === "--rpg-scale") {
      const raw = args[++i];
      const n = raw && !raw.startsWith("-") ? Number(raw) : NaN;
      if (!raw || raw.startsWith("-") || !Number.isInteger(n) || n < 1 || n > 16) {
        process.stderr.write(`ERROR [E_CLI] --rpg-scale: "${raw ?? ""}" は無効です（1〜16 の整数）。\n  直し方: --rpg-scale 2\n`);
        return 1;
      }
      rpgScale = n;
    } else if (a === "--rpg-object") {
      rpgObject = true;
    } else if (a === "--rpg-object-anim") {
      const raw = args[++i];
      if (!raw || raw.startsWith("-") || (raw !== "loop" && raw !== "step4")) {
        process.stderr.write(`ERROR [E_CLI] --rpg-object-anim: "${raw ?? ""}" は無効です。\n  直し方: loop または step4 を指定する。\n`);
        return 1;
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
        process.stderr.write("ERROR [E_CLI] --node: ノード ID を指定してください。\n  直し方: --node shaded\n");
        return 1;
      }
      targetNodes.push(id);
    } else if (a === "--set") {
      const pair = args[++i];
      if (!pair || !pair.includes("=")) {
        process.stderr.write("ERROR [E_CLI] --set: 名前=値 の形式で指定してください。\n  直し方: --set gemColor=#38b764\n");
        return 1;
      }
      const eq = pair.indexOf("=");
      overrides.set(pair.slice(0, eq), pair.slice(eq + 1));
    } else if (a === "--clip") {
      clipName = args[++i];
      if (!clipName) {
        process.stderr.write("ERROR [E_CLI] --clip: クリップ名を指定してください。\n  直し方: --clip walk_down\n");
        return 1;
      }
    } else if (a === "--all-clips") {
      allClips = true;
    } else if (a === "--direction") {
      const raw = args[++i];
      if (!raw || !isDirection4(raw)) {
        process.stderr.write(`ERROR [E_CLI] --direction: 未対応の向き "${raw ?? ""}" です。\n  直し方: 指定可能: ${VALID_DIRECTIONS.join(", ")}\n`);
        return 1;
      }
      direction = raw;
    } else if (a === "--all-directions") {
      allDirections = true;
    } else if (a === "--variant") {
      variantName = args[++i];
      if (!variantName) {
        process.stderr.write("ERROR [E_CLI] --variant: バリアント名を指定してください。\n  直し方: --variant gold\n");
        return 1;
      }
    } else if (a === "--all-variants") {
      allVariants = true;
    } else if (a === "--sweep") {
      sweepRaw = args[++i];
      if (!sweepRaw || !sweepRaw.includes("=")) {
        process.stderr.write("ERROR [E_CLI] --sweep: 名前=値1,値2,... の形式で指定してください。\n  直し方: --sweep bladeWidth=2,3,4\n");
        return 1;
      }
    } else if (a === "--image") {
      imageOverride = args[++i];
      if (!imageOverride) {
        process.stderr.write("ERROR [E_CLI] --image: PNG ファイルパスを指定してください。\n  直し方: --image assets/hero.png\n");
        return 1;
      }
    } else if (a === "--grid-frame") {
      const raw = args[++i];
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0) {
        process.stderr.write("ERROR [E_CLI] --grid-frame: 0 以上の整数を指定してください。\n  直し方: --grid-frame 2\n");
        return 1;
      }
      gridFrame = n;
    } else if (a === "--show-anchor") {
      showAnchor = true;
    } else if (a === "--show-value") {
      showValue = true;
    } else if (a === "--style") {
      styleOverride = args[++i];
      if (!styleOverride) {
        process.stderr.write("ERROR [E_CLI] --style: スタイル JSON ファイルパスを指定してください。\n  直し方: --style pxgraph.style.json\n");
        return 1;
      }
    } else if (a === "--look") {
      const raw = args[++i];
      if (!raw || !isLookPreset(raw)) {
        process.stderr.write(`ERROR [E_CLI] --look: 未対応のルック "${raw ?? ""}" です。\n  直し方: 指定可能: ${LOOK_PRESETS.join(", ")}\n`);
        return 1;
      }
      lookOverride = raw;
    } else if (a === "--all-looks") {
      allLooks = true;
    } else if (a === "--split-slots") {
      splitSlots = true;
    } else if (a === "--show-sockets") {
      showSockets = true;
    } else if (a === "--check-a11y") {
      checkA11y = true;
    } else if (a === "--locale") {
      locale = args[++i];
      if (!locale) {
        process.stderr.write("ERROR [E_CLI] --locale: ロケール名を指定してください。\n  直し方: --locale en\n");
        return 1;
      }
    } else if (a === "--locale-file") {
      localeFile = args[++i];
      if (!localeFile) {
        process.stderr.write("ERROR [E_CLI] --locale-file: ロケール JSON ファイルパスを指定してください。\n  直し方: --locale-file locales.json\n");
        return 1;
      }
    } else if (a === "--all-locales") {
      allLocales = true;
    } else if (a === "--strict") {
      strict = true;
    } else if (a.startsWith("-")) {
      process.stderr.write(`ERROR [E_CLI] render: 不明なオプション "${a}" です。\n  直し方: pxgraph --help でオプションを確認する。\n`);
      return 1;
    } else if (!file) {
      file = a;
    } else {
      process.stderr.write(`ERROR [E_CLI] render: 余分な引数 "${a}" があります。\n  直し方: グラフファイルは 1 つ指定する。\n`);
      return 1;
    }
  }

  if (!file) {
    process.stderr.write("ERROR [E_CLI] render: グラフファイルのパスを指定してください。\n  直し方: pxgraph render <file.px.json>\n");
    return 1;
  }
  if (rpgWindow && !formats.includes("rpgmaker")) {
    process.stderr.write(
      "ERROR [E_CLI] --rpg-window: --format rpgmaker と併用してください。\n  直し方: --format rpgmaker --rpg-window を指定する。\n",
    );
    return 1;
  }
  if (rpgWindow && rpgScale !== undefined && rpgScale > 8) {
    process.stderr.write(
      `ERROR [E_CLI] --rpg-scale: --rpg-window 指定時は 1〜8 の整数を指定してください（指定値: ${rpgScale}）。\n  直し方: --rpg-scale 4 等の 1〜8 の整数を指定する。\n`,
    );
    return 1;
  }

  const opts: RenderCliOptions = {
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
  };

  const firstCode = runRenderOnce(opts);
  if (!watchMode) return firstCode;

  const absFile = resolve(file);
  const watchDir = dirname(absFile);
  const targetBase = basename(absFile);
  let lastMtime = existsSync(absFile) ? statSync(absFile).mtimeMs : 0;
  let timer: NodeJS.Timeout | undefined;
  const trigger = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        if (existsSync(absFile)) lastMtime = statSync(absFile).mtimeMs;
        process.stdout.write(`\n[watch] 再描画: ${file}\n`);
        runRenderOnce(opts);
      } catch (err) {
        process.stderr.write(`ERROR [E_WATCH] ${err instanceof Error ? err.message : String(err)}\n`);
      }
    }, 80);
  };

  process.stdout.write(`監視モード開始: ${file}（Ctrl+C で終了）...\n`);
  let watcher: FSWatcher | null = null;
  try {
    watcher = watch(watchDir, (_ev, fname) => {
      if (!fname || fname === targetBase || fname.endsWith(".png")) trigger();
    });
  } catch {
    // ポーリングにフォールバック
  }
  const poll = setInterval(() => {
    try {
      if (existsSync(absFile)) {
        const m = statSync(absFile).mtimeMs;
        if (m !== lastMtime) {
          lastMtime = m;
          trigger();
        }
      }
    } catch {
      // ignore
    }
  }, 500);

  await new Promise<void>((done) => {
    const stop = () => {
      clearTimeout(timer);
      clearInterval(poll);
      watcher?.close();
      done();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return 0;
}

function cmdMotions(args: string[]): number {
  const asJson = args.includes("--json");
  if (asJson) {
    process.stdout.write(JSON.stringify(MOTION_PRESETS, null, 2) + "\n");
    return 0;
  }
  process.stdout.write(`共通モーションライブラリ（全 ${MOTION_PRESETS.length} 種）:\n`);
  for (const m of MOTION_PRESETS) {
    process.stdout.write(
      `  ${m.name.padEnd(14)} ${m.label} (${m.defaultFrames}F @ ${m.defaultFps}fps${m.defaultLoop ? " loop" : ""})\n` +
        `    ${m.description}\n` +
        `    対応ボーン: ${m.affectedBones.join(", ")}\n`,
    );
  }
  return 0;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd || cmd === "-h" || cmd === "--help") {
    process.stdout.write(HELP);
    process.exit(0);
  }
  let code = 0;
  if (cmd === "nodes") code = cmdNodes(args.slice(1));
  else if (cmd === "new") code = cmdNew(args.slice(1));
  else if (cmd === "presets") code = cmdPresets(args.slice(1));
  else if (cmd === "validate") code = cmdValidate(args.slice(1));
  else if (cmd === "info") code = cmdInfo(args.slice(1));
  else if (cmd === "set") code = cmdSet(args.slice(1));
  else if (cmd === "diff") code = cmdDiff(args.slice(1));
  else if (cmd === "render") code = await cmdRender(args.slice(1));
  else if (cmd === "pack") code = cmdPack(args.slice(1));
  else if (cmd === "build") code = await cmdBuild(args.slice(1));
  else if (cmd === "compare") code = cmdCompare(args.slice(1));
  else if (cmd === "lint") code = cmdLint(args.slice(1));
  else if (cmd === "clean") code = cmdClean(args.slice(1));
  else if (cmd === "evolve") code = cmdEvolve(args.slice(1));
  else if (cmd === "rpgmaker-tiles") code = cmdRpgMakerTiles(args.slice(1));
  else if (cmd === "rpgmaker-chars") code = cmdRpgMakerChars(args.slice(1));
  else if (cmd === "rpgmaker-icons") code = cmdRpgMakerIcons(args.slice(1));
  else if (cmd === "rpgmaker-faces") code = cmdRpgMakerFaces(args.slice(1));
  else if (cmd === "rpgmaker-window") code = cmdRpgMakerWindow(args.slice(1));
  else if (cmd === "rpgmaker-sv-actor") code = cmdRpgMakerSvActor(args.slice(1));
  else if (cmd === "rpgmaker-weapons") code = cmdRpgMakerWeapons(args.slice(1));
  else if (cmd === "rpgmaker-states") code = cmdRpgMakerStates(args.slice(1));
  else if (cmd === "rpgmaker-balloon") code = cmdRpgMakerBalloon(args.slice(1));
  else if (cmd === "rpgmaker-enemies") code = cmdRpgMakerEnemies(args.slice(1));
  else if (cmd === "rpgmaker-battleback") code = cmdRpgMakerBattleback(args.slice(1));
  else if (cmd === "preview") code = cmdPreview(args.slice(1));
  else if (cmd === "editor") code = await cmdEditor(args.slice(1));
  else if (cmd === "part") code = cmdPart(args.slice(1));
  else if (cmd === "score") code = cmdScore(args.slice(1));
  else if (cmd === "critique") code = cmdCritique(args.slice(1));
  else if (cmd === "decompose") code = cmdDecompose(args.slice(1));
  else if (cmd === "ingest" || cmd === "pixelize") code = cmdIngest(args.slice(1));
  else if (cmd === "import-ref") code = cmdImportRef(args.slice(1));
  else if (cmd === "prompt") code = await cmdPrompt(args.slice(1));
  else if (cmd === "font") code = cmdFont(args.slice(1));
  else if (cmd === "export-rom") code = cmdExportRom(args.slice(1));
  else if (cmd === "dev") code = await cmdDev(args.slice(1));
  else if (cmd === "playground") code = cmdPlayground(args.slice(1));
  else if (cmd === "analyze") code = cmdAnalyze(args.slice(1));
  else if (cmd === "recolor") code = cmdRecolor(args.slice(1));
  else if (cmd === "fix") code = cmdFix(args.slice(1));
  else if (cmd === "audit") code = cmdAudit(args.slice(1));
  else if (cmd === "check-world") code = cmdCheckWorld(args.slice(1));
  else if (cmd === "trace") code = cmdTrace(args.slice(1));
  else if (cmd === "import-aseprite") code = cmdImportAseprite(args.slice(1));
  else if (cmd === "import-fx") code = cmdImportFx(args.slice(1));
  else if (cmd === "sync-tokens") code = cmdSyncTokens(args.slice(1));
  else if (cmd === "motions") code = cmdMotions(args.slice(1));
  else if (cmd === "wardrobe") code = cmdWardrobe(args.slice(1));
  else if (cmd === "compose") code = cmdCompose(args.slice(1));
  else if (cmd === "optimize-tiles") code = cmdOptimizeTiles(args.slice(1));
  else if (cmd === "ci-diff") code = cmdCiDiff(args.slice(1));
  else if (cmd === "mcp") code = await cmdMcp();
  else {
    const cand = suggest(cmd, [
      "nodes",
      "new",
      "presets",
      "validate",
      "info",
      "set",
      "diff",
      "render",
      "pack",
      "build",
      "compare",
      "lint",
      "clean",
      "evolve",
      "rpgmaker-tiles",
      "rpgmaker-chars",
      "rpgmaker-icons",
      "rpgmaker-faces",
      "rpgmaker-window",
      "rpgmaker-sv-actor",
      "rpgmaker-weapons",
      "rpgmaker-states",
      "rpgmaker-balloon",
      "rpgmaker-enemies",
      "rpgmaker-battleback",
      "preview",
      "editor",
      "part",
      "score",
      "critique",
      "decompose",
      "ingest",
      "pixelize",
      "import-ref",
      "prompt",
      "font",
      "export-rom",
      "dev",
      "playground",
      "analyze",
      "recolor",
      "fix",
      "audit",
      "check-world",
      "trace",
      "import-aseprite",
      "import-fx",
      "sync-tokens",
      "motions",
      "wardrobe",
      "compose",
      "optimize-tiles",
      "ci-diff",
      "mcp",
    ]);
    process.stderr.write(`ERROR [E_CLI] 未知のコマンド "${cmd}" です。\n  直し方: ${cand ? `"${cand}" の打ち間違いですか？` : "pxgraph --help でコマンド一覧を確認する。"}\n`);
    code = 1;
  }
  process.exit(code);
}

void main();
