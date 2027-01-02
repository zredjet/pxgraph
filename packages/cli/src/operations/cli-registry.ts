// CLI サブコマンド単一レジストリ（全 56 コマンド＋別名 pixelize・HELP 生成・O(1) Map ディスパッチ）。

import { cmdBuild } from "../build";
import { cmdCiDiff } from "../cidiff";
import { cmdClean } from "../clean";
import { cmdDiff, cmdInfo, cmdMotions, cmdNew, cmdNodes, cmdSet, cmdValidate } from "../commands/basic";
import { cmdPart } from "../commands/part";
import { cmdAnalyze, cmdAudit, cmdFix, cmdRecolor, cmdScore } from "../commands/quality";
import { cmdRender } from "../commands/render";
import { cmdCompare } from "../compare";
import { cmdCompose } from "../compose";
import { cmdCritique } from "../critique";
import { cmdDecompose } from "../decompose";
import { cmdDev } from "../dev";
import { cmdEditor } from "../editor/cmd";
import { cmdEvolve } from "../evolve";
import { cmdRpgMakerChars, cmdRpgMakerFaces, cmdRpgMakerIcons } from "../features/rpgmaker/sheets";
import { cmdRpgMakerSvActor, cmdRpgMakerWindow } from "../features/rpgmaker/tier3";
import {
  cmdRpgMakerBalloon,
  cmdRpgMakerBattleback,
  cmdRpgMakerEnemies,
  cmdRpgMakerStates,
  cmdRpgMakerWeapons,
} from "../features/rpgmaker/tier4";
import { cmdRpgMakerTiles } from "../features/rpgmaker/tiles";
import { cmdFont } from "../font";
import { cmdHarmony } from "../harmony";
import { cmdImportFx, cmdSyncTokens } from "../fxbridge";
import { cmdImportAseprite, cmdTrace } from "../import";
import { cmdImportRef, cmdIngest } from "../ingest";
import { cmdLint } from "../lint";
import { cmdMcp } from "../mcp";
import { cmdOptimizeTiles } from "../optimize";
import { cmdPack } from "../pack";
import { cmdPlayground } from "../playground";
import { cmdPresets } from "../presets";
import { cmdPreview } from "../preview";
import { cmdPrompt } from "../prompt";
import { cmdRedline } from "../redline";
import { cmdExportRom } from "../rom";
import { cmdTransitions } from "../transitions";
import { cmdWardrobe } from "../wardrobe";
import { cmdCheckWorld } from "../world";
import { defineCliCommand, type CliCommandSpec } from "./define";

const RENDER_OPTIONS_HELP = `render オプション:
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
  --show-provenance        表面解決（surface / pixel.resolve）の決定由来確認シート（*.provenance.contact.png）を出力する
  --show-proxy             draw.proxyRig の 8 方向ターンテーブル＆矛盾ヒートマップ診断シート（*.proxy.contact.png）を出力する
  --show-fracture          vfx.fractureEngrave の破片 ID マップ＆5 段階進行シート（*.fracture.contact.png）を出力する
  --show-dialogue          draw.dialogue の台詞・誤読ガード・多言語確認シート（*.dialogue.contact.png / *.dialogue.json）を出力する
  --check-a11y             色覚多様性（P/D/T 型＋明度対比）確認シート（*.a11y.contact.png）と視認性統計を出力する
  --locale <lang>          多言語 UI グラフのロケールを選択して描画する（例: --locale en）
  --locale-file <json>     外部ロケール辞書 JSON（{ "ja": {...}, "en": {...} } または単一辞書）を読み込む
  --all-locales            全ロケールを一括描画し、横並び比較シート（*.locales.contact.png）を生成する
  --strict                 描画警告が 1 件でもあれば終了コード 1 で終了する`;

export const CLI_COMMANDS: readonly CliCommandSpec[] = [
  defineCliCommand({
    name: "nodes",
    usages: ["pxgraph nodes [type...] [--all] [--markdown]"],
    summary: "利用可能なノード一覧・詳細・docs/NODES.md 用 Markdown を表示する。",
    run: cmdNodes,
  }),
  defineCliCommand({
    name: "new",
    usages: ["pxgraph new <file> [--template item|char|tile|sprite] [--image <png>] [--size WxH] [--frames N]"],
    summary: "テンプレートグラフファイル（*.px.json）を作成する。",
    run: cmdNew,
  }),
  defineCliCommand({
    name: "presets",
    usages: ["pxgraph presets [list [--category item|char|tile|ui] [--json] | copy <name> <dest>]"],
    summary: "カテゴリ別サンプルプリセットを一覧表示・プロジェクトへコピーする。",
    run: cmdPresets,
  }),
  defineCliCommand({
    name: "validate",
    usages: ["pxgraph validate <file>"],
    summary: "グラフファイルを構文・型・範囲・参照・画像読み込みまで検証する。",
    run: cmdValidate,
  }),
  defineCliCommand({
    name: "info",
    usages: ["pxgraph info <file> [--json | --mermaid]"],
    summary: "構造・ノード数・params/vars/palette/parts/clips/variants・Mermaid 図を表示する。",
    run: cmdInfo,
  }),
  defineCliCommand({
    name: "set",
    usages: ["pxgraph set <file> <k>=<v>..."],
    summary: "params や canvas.*（canvas.size=24x24 等）を未編集行を保ったまま安全に書き換える。",
    run: cmdSet,
  }),
  defineCliCommand({
    name: "diff",
    usages: [
      "pxgraph diff <before> <after> [--out <dir>]",
      "pxgraph diff <file> --set <k>=<v>... [--out <dir>]",
    ],
    summary: "2 つのグラフまたは --set 前後の視覚差分シート（diff.contact.png）と統計（diff.json）を出力する。",
    run: cmdDiff,
  }),
  defineCliCommand({
    name: "render",
    usages: ["pxgraph render <file> [オプション]"],
    summary: "グラフを描画し、成果物（sheet / normal / gif / sequence / エンジン別形式）・確認シート（暗/明）・統計を出力する。",
    run: cmdRender,
  }),
  defineCliCommand({
    name: "pack",
    usages: ["pxgraph pack <inputs...> --out <dir> [--name <atlas>] [--format texturepacker|godot|aseprite|unity|rpgmaker|sheet] [--dedupe] [--padding <px>] [--pot] [--tile-size 48] [--scale <N>] [--all-clips] [--all-variants] [--manifest <file>] [--codegen ts|gd|cs] [--report-dir <dir>] [--no-contact]"],
    summary: "複数グラフを 1 枚のメガアトラスへ決定的パッキングする（重複排除・法線/自発光/光沢同期・カタログ生成・RPG ツクール B シート対応）。",
    run: cmdPack,
  }),
  defineCliCommand({
    name: "build",
    usages: ["pxgraph build [pxgraph.config.json] [--target <name>] [--report-dir <dir>] [--no-contact] [--strict] [--no-cache] [--clean-cache] [--watch]"],
    summary: "プロジェクト設定ファイルに従って複数ターゲット（export / pack / image / rpgmaker-*）を SHA-256 増分キャッシュ付きで一括ビルドする（reportDir・noContact・hd2dManifest 対応）。",
    run: cmdBuild,
  }),
  defineCliCommand({
    name: "compare",
    usages: ["pxgraph compare <files|dirs...> --out <grid.png> [--mode peak|strip] [--all-variants] [--all-looks] [--all-directions] [--cols N] [--scale N] [--json]"],
    summary: "複数グラフ・バリアント・時代ルック・4 方向を 1 枚の決定的比較グリッド PNG（暗＋明）＋ JSON へ並置出力する。",
    run: cmdCompare,
  }),
  defineCliCommand({
    name: "lint",
    usages: ["pxgraph lint <files|dirs...> [--strict] [--json]"],
    summary: "コンパイル検証・式関数の静的検証（clamp/lerp/0 除算）・未使用要素・直書き色・レイヤー遮蔽・ループ非周期式・disabled ノード・自動パーツ化候補を静的解析する。",
    run: cmdLint,
  }),
  defineCliCommand({
    name: "clean",
    usages: ["pxgraph clean <files|dirs...> [--write] [--no-layout] [--no-groups] [--no-palette] [--json]"],
    summary: "未使用ノード・未使用 params / palette・孤立 layout / groups 参照を CST 最小差分で安全に掃除する（既定はドライラン）。",
    run: cmdClean,
  }),
  defineCliCommand({
    name: "evolve",
    usages: ["pxgraph evolve <file> [--count N] [--mutate 0.3] [--seed 1] [--save-variants K] [--out <dir>] [--json]"],
    summary: "params を決定的に変異させ score + critique 自動採点ランキング＆比較シート生成・上位案 variants 保存を行う。",
    run: cmdEvolve,
  }),
  defineCliCommand({
    name: "rpgmaker-tiles",
    usages: ["pxgraph rpgmaker-tiles (--sheet A1|A2|A3|A4|A5|B|C|D|E <files...> | --config <file.json>) [--tile-size 48] [--name <prefix>] [--out <dir>] [--report-dir <dir>] [--no-contact] [--scale <N>] [--align bottom-center|center|top-left] [--all-variants] [--hd2d-channels] [--tileset-json] [--tileset-id <N>] [--tileset-mode 0|1] [--tileset-note <text>] [--patch-mz-project <dir>] [--init-db] [--water <f>] [--shore <f>] [--waterfall <f>] [--pair <top>:<wall>] [--top <f>] [--wall <f>] [--strict] [--json]"],
    summary: "RPG ツクール MZ 規格（既定 48px）のタイルセットシート（A1〜A5・B〜E）と MZ 実機オートタイル結合シミュレーション確認シート、および data/Tilesets.json 通行フラグ・非破壊パッチを生成する。",
    run: cmdRpgMakerTiles,
  }),
  defineCliCommand({
    name: "rpgmaker-chars",
    usages: ["pxgraph rpgmaker-chars (<files...> | --config <file.json>) [--name <sheet>] [--out <dir>] [--report-dir <dir>] [--no-contact] [--object] [--object-anim loop|step4] [--tile-size 48] [--scale <N>] [--clip <name>] [--all-variants] [--hd2d-channels] [--look <era>] [--strict] [--json]"],
    summary: "最大 8 体のキャラクター（または '!' 付きオブジェクト）を RPG ツクール MZ 標準 8 キャラシート（12×8 コマ）へ結合する。",
    run: cmdRpgMakerChars,
  }),
  defineCliCommand({
    name: "rpgmaker-icons",
    usages: ["pxgraph rpgmaker-icons (<files...> | --config <file.json>) [--name IconSet] [--out <dir>] [--report-dir <dir>] [--no-contact] [--icon-size 32] [--base <IconSet.png>] [--allow-overwrite] [--no-reserve-zero] [--start-index <N>] [--scale <N>] [--align center|bottom-center|top-left] [--all-variants] [--look <era>] [--strict] [--json]"],
    summary: "アイコン素材群を RPG ツクール MZ の IconSet.png（横 16 列固定・既定 32px）へ整数拡大パッキングし、番号付き確認シートと対応 JSON を出力する（既存 IconSet 追記対応）。",
    run: cmdRpgMakerIcons,
  }),
  defineCliCommand({
    name: "rpgmaker-faces",
    usages: ["pxgraph rpgmaker-faces (<files...> | --config <file.json>) [--name <sheet>] [--out <dir>] [--report-dir <dir>] [--no-contact] [--face-size 144] [--scale <N>] [--align bottom-center|center|top-left] [--bg #RRGGBB] [--clip <name>] [--all-clips] [--all-variants] [--frame <N>] [--look <era>] [--strict] [--json]"],
    summary: "最大 8 枠の顔グラフィックを RPG ツクール MZ の img/faces/ 規格（4×2 = 576×288px @ 144px）へ整数拡大パッキングし、メッセージ枠プレビュー付き確認シートを出力する。",
    run: cmdRpgMakerFaces,
  }),
  defineCliCommand({
    name: "rpgmaker-window",
    usages: ["pxgraph rpgmaker-window [<frame.px.json>] [--theme classic|ornate|parchment|stone|crimson|cyber] [--pixel-scale 1|2|3] [--pattern none|dots|diag|checker|grid|weave|<file>] [--frame <file>] [--bg <file>] [--cursor <file>] [--pause <file>] [--bg-top #RRGGBB] [--bg-bottom #RRGGBB] [--text-color N=#RRGGBB] [--variant <v>] [--name Window] [--out <dir>] [--report-dir <dir>] [--no-contact] [--config <file.json>] [--strict] [--json]"],
    summary: "RPG ツクール MZ の img/system/Window.png（192×192px ウィンドウスキン）を生成し、実機メッセージ／コマンドウィンドウのシミュレーション確認シートを出力する。",
    run: cmdRpgMakerWindow,
  }),
  defineCliCommand({
    name: "rpgmaker-sv-actor",
    usages: ["pxgraph rpgmaker-sv-actor [<actor.px.json>] [--name Actor1_1] [--cell-size 64] [--scale <N>] [--direction left|right|down|up] [--flip-x] [--motion <name>=<clip|file>]... [--variant <v>] [--variants v1,v2] [--all-variants] [--name-template <tpl>] [--hd2d-channels] [--out <dir>] [--report-dir <dir>] [--no-contact] [--config <file.json>] [--strict] [--json]"],
    summary: "RPG ツクール MZ の img/sv_actors/ サイドビュー戦闘キャラ（9×6 = 18 モーション × 3 コマ、列優先レイアウト）を自動クリップ割当＆補完で生成する。",
    run: cmdRpgMakerSvActor,
  }),
  defineCliCommand({
    name: "rpgmaker-weapons",
    usages: ["pxgraph rpgmaker-weapons <files...> [--name Weapons] [--out <dir>] [--report-dir <dir>] [--no-contact] [--cell-size 96x64] [--scale <N>] [--align center|bottom-center|top-left] [--flip-x] [--all-variants] [--hd2d-channels] [--strict] [--json]"],
    summary: "RPG ツクール MZ の img/system/Weapons1~3.png（576×384、96×64 セル、3 コマ × 12 武器/ページ）を生成する。",
    run: cmdRpgMakerWeapons,
  }),
  defineCliCommand({
    name: "rpgmaker-states",
    usages: ["pxgraph rpgmaker-states <files...> [--name States] [--out <dir>] [--report-dir <dir>] [--no-contact] [--cell-size 96] [--rows <N>] [--base <States.png>] [--allow-overwrite-base] [--scale <N>] [--all-variants] [--strict] [--json]"],
    summary: "RPG ツクール MZ の img/system/States.png（8 列 × N 行 @ 96×96）を生成・既存追記する。",
    run: cmdRpgMakerStates,
  }),
  defineCliCommand({
    name: "rpgmaker-balloon",
    usages: ["pxgraph rpgmaker-balloon <files...> [--name Balloon] [--out <dir>] [--report-dir <dir>] [--no-contact] [--cell-size 48] [--rows <N>] [--base <Balloon.png>] [--allow-overwrite-base] [--scale <N>] [--all-variants] [--strict] [--json]"],
    summary: "RPG ツクール MZ の img/system/Balloon.png（8 列 × N 行 @ 48×48）を生成・既存追記する。",
    run: cmdRpgMakerBalloon,
  }),
  defineCliCommand({
    name: "rpgmaker-enemies",
    usages: ["pxgraph rpgmaker-enemies <files...> [--view front|sv] [--name <sheet>] [--out <dir>] [--report-dir <dir>] [--no-contact] [--screen-size WxH] [--scale <N>] [--target-height <px>] [--no-trim] [--pad <px>] [--flip-x] [--shadow] [--all-variants] [--hd2d-channels] [--strict] [--json]"],
    summary: "RPG ツクール MZ の img/enemies/・img/sv_enemies/ 敵キャラ PNG と共通足元ライン確認シートを生成する。",
    run: cmdRpgMakerEnemies,
  }),
  defineCliCommand({
    name: "rpgmaker-battleback",
    usages: ["pxgraph rpgmaker-battleback <file.px.json|scene.px.json> [--layer 1|2] [--name <stem>] [--out <dir>] [--report-dir <dir>] [--no-contact] [--size 1000x740] [--screen-size WxH] [--scale <N>] [--fit cover|contain|tile] [--bg #RRGGBB] [--preset day|sunset|twilight|midnight] [--hd2d-channels] [--strict] [--json]"],
    summary: "RPG ツクール MZ の img/battlebacks1/・battlebacks2/（既定 1000×740 / 16:9 ワイド対応、安全枠確認シート付き）を厳密整数拡大で生成する。",
    run: cmdRpgMakerBattleback,
  }),
  defineCliCommand({
    name: "preview",
    usages: ["pxgraph preview <inputs...> [--out <file.html>] [--title <text>]"],
    summary: "外部通信ゼロの自己完結 HTML ギャラリー＋インタラクティブタイル確認画面を生成する。",
    run: cmdPreview,
  }),
  defineCliCommand({
    name: "editor",
    usages: ["pxgraph editor <file|dir> [--port <n>] [--no-open]"],
    summary: "ローカル GUI エディタを起動する（127.0.0.1 限定・CST 最小差分書き戻し・1px タッチアップ対応）。",
    run: cmdEditor,
  }),
  defineCliCommand({
    name: "part",
    usages: ["pxgraph part list [<file>] [--json] | import <target> <partName> [--from <source>] | extract <file> [partName] (--nodes id1,id2 | --auto) [--label <表示名>] [--write] [--json]"],
    summary: "再利用部品（parts）の一覧表示・CST 最小差分取り込み・既存ノード群の部品抽出を行う。",
    run: cmdPart,
  }),
  defineCliCommand({
    name: "score",
    usages: ["pxgraph score <file> [--clip <name>] [--variant <name>] [--critique] [--json]"],
    summary: "ピクセルアート品質スコア（0〜100 点・S〜D ランク）と改善ヒントを表示する（--critique で v3 職人批評併記）。",
    run: cmdScore,
  }),
  defineCliCommand({
    name: "critique",
    usages: ["pxgraph critique <file> [--out <dir>] [--clip <name>] [--direction <dir>] [--hd2d-channels] [--json] [--strict]"],
    summary: "AI 職人批評エンジン v3（時間軸ピクセルクロール・体積保存・モーションアーク・1x 視認性・OKLCH 色相シフト・HD-2D 4ch 品質診断＋診断シート生成）。",
    run: cmdCritique,
  }),
  defineCliCommand({
    name: "decompose",
    usages: ["pxgraph decompose <image.png> [--snap WxH|auto] [--remove-bg auto|chroma|checker] [--palette <preset>] [--from-chara <hero.chara.json>] [--out <file.px.json>] [--preview <dir>] [--max-ramps <n>] [--json]"],
    summary: "既存ドット絵 PNG（または高解像度 AI 生成画像）を輪郭分離・接地影分離・OKLCH ランプ化・幾何プリミティブ当てはめ済みの編集可能な *.px.json へ逆コンパイルする。",
    run: cmdDecompose,
  }),
  defineCliCommand({
    name: "ingest",
    aliases: ["pixelize"],
    usages: ["pxgraph ingest <png|dir...> [--size WxH] [--grid CxR] [--stabilize foot|center] [--remove-bg auto|chroma|checker] [--palette <preset>] [--style <style.json>] [--from-chara <hero.chara.json>] [--selout] [--clean-jaggies] [--tileable] [--fit contain|stretch] [--layers] [--scene] [-o|--out <file.px.json>] [--preview <dir>] [--json]"],
    summary: "Nano Banana 3 等の高解像度 AI 画像・スプライトシート・分解レイヤー群を自動グリッド検出（ミクセル除去）・足元安定化・OKLCH パレットロック・HD-2D 自動法線付きの決定的 *.px.json へコンパイルする（別名: pixelize）。",
    run: cmdIngest,
  }),
  defineCliCommand({
    name: "import-ref",
    usages: ["pxgraph import-ref <nb3.png> [-o|--out <file.px.json>] [--size 32x32|auto] [--colors <4..24>] [--selout] [--clean-jaggies] [--tileable] [--hd2d|--no-hd2d] [--from-chara <hero.chara.json>] [--palette <preset>] [--style <style.json>] [--preview <dir>] [--json]"],
    summary: "Nano Banana 3 コンセプト/プロップ/タイル PNG をアスペクト比維持・余白トリミング・1px 選択的アウトライン・ジャギー整理・姉妹 charagraph パレット統一・HD-2D 自動法線付きの編集可能 *.px.json へ変換する。",
    run: cmdImportRef,
  }),
  defineCliCommand({
    name: "prompt",
    usages: ["pxgraph prompt <subject|file.px.json> [--size WxH] [--frames N] [--kind sprite|sheet|portrait|tile|layers|background] [--palette <preset>] [--style <style.json>] [--from-chara <hero.chara.json>] [--model gemini-nano-banana-3] [--out <dir>] [--generate] [--auto-ingest] [--json]"],
    summary: "Nano Banana 3 向け厳密 HEX パレット＆参照シート付きプロンプトパックを生成する（--generate 指定かつ GEMINI_API_KEY 設定時のみ API 直接生成に対応）。",
    run: cmdPrompt,
  }),
  defineCliCommand({
    name: "font",
    usages: ["pxgraph font <3x5|5x7|8x8|jp7> [--out <dir>] [--format bmfont,godot,unity,web] [--color #ffffff] [--outline #181425] [--shadow #0b0d14] [--scale 1] [--chars \"...\"] [--json]"],
    summary: "内蔵ピクセルフォント（3x5 / 5x7 / 8x8 / jp7 日本語かな＋RPGアイコン）から BMFont (.fnt) / Godot 4 / Unity / Web アトラス＆標本シートを書き出す。",
    run: cmdFont,
  }),
  defineCliCommand({
    name: "export-rom",
    usages: ["pxgraph export-rom <file.px.json|scene.px.json|image.png> --target nes|gb|snes|gba|pico8|playdate|all [--out <dir>] [--no-dedupe] [--dither bayer4|threshold] [--json]"],
    summary: "レトロ実機 ROM バイナリ（NES .chr / GB .2bpp / SNES・GBA .4bpp+.pal BGR555 / PICO-8 .p8 / Playdate 1-bit）と実バイナリ逆デコード検証シートを出力する。",
    run: cmdExportRom,
  }),
  defineCliCommand({
    name: "dev",
    usages: ["pxgraph dev <dir|file.px.json> [--port 4174]"],
    summary: "Live HMR 開発サーバー（127.0.0.1・SSE /__px_hmr・@pxgraph/runtime PxHotReload 連携）を起動し、保存即時にブラウザゲームへ反映する。",
    run: cmdDev,
  }),
  defineCliCommand({
    name: "playground",
    usages: ["pxgraph playground <files...|dir> --out <file.html> [--title <text>]"],
    summary: "外部通信ゼロ・バックエンド不要の単一 HTML 静的インタラクティブプレイグラウンド（CPU レンダラ内蔵）を生成する。",
    run: cmdPlayground,
  }),
  defineCliCommand({
    name: "analyze",
    usages: ["pxgraph analyze <image.png> [--json]"],
    summary: "既存ドット絵 PNG の色分布・孤立ドット・推奨 palette 定義案を解析する。",
    run: cmdAnalyze,
  }),
  defineCliCommand({
    name: "recolor",
    usages: ["pxgraph recolor <file> [--palette <name> | --from-chara <hero.chara.json>] [--hue <deg>] [--sat <d>] [--light <d>] [--out <file> | --write]"],
    summary: "組み込みパレット（pico8 / sweetie16 / gameboy / endesga32 / nes / apollo）・姉妹 charagraph キャラクターパレット・HSL 調整でリカラーする。",
    run: cmdRecolor,
  }),
  defineCliCommand({
    name: "fix",
    usages: ["pxgraph fix <file> [--prune-unused] [--write]"],
    summary: "孤立ドット・二重線・未使用定義などの機械的に直せる問題を CST 最小差分で自動修正する。",
    run: cmdFix,
  }),
  defineCliCommand({
    name: "audit",
    usages: ["pxgraph audit <dir> [--strict] [--json]"],
    summary: "フォルダ配下の全 *.px.json を一括検証・採点・色数集計する。",
    run: cmdAudit,
  }),
  defineCliCommand({
    name: "check-world",
    usages: ["pxgraph check-world <dir> [--out <dir>] [--style <file>] [--json] [--strict]"],
    summary: "プロジェクト横断で光源・輪郭・共有スタイル一貫性を検査し、1:1 スケール比較シートを生成する。",
    run: cmdCheckWorld,
  }),
  defineCliCommand({
    name: "trace",
    usages: ["pxgraph trace <image.png> [--out <file.px.json>] [--frames <n>] [--fps <n>] [--max-colors <n>] [--tile]"],
    summary: "既存のドット絵 PNG / 横並びストリップを編集可能な *.px.json へ逆変換する。",
    run: cmdTrace,
  }),
  defineCliCommand({
    name: "import-aseprite",
    usages: ["pxgraph import-aseprite <file.aseprite> [--out <file.px.json>] [--max-colors <n>] [--tile]"],
    summary: "Aseprite バイナリ（.ase / .aseprite）からレイヤー合成・パレット・フレーム・タグ由来 clips を *.px.json へ取り込む。",
    run: cmdImportAseprite,
  }),
  defineCliCommand({
    name: "import-fx",
    usages: ["pxgraph import-fx <file.fx.json|sheet.png> [--out <file.px.json>] [--sheet <png>] [--size WxH] [--frames N] [--style <style.json>] [--palette <name>] [--dither bayer4|bayer2|none] [--outline <color>] [--render-fx]"],
    summary: "姉妹ツール fxgraph の VFX グラフ/シートを半透明ゼロ・秩序ディザ・HD-2D Emissive 付き *.px.json へピクセル化取り込みする。",
    run: cmdImportFx,
  }),
  defineCliCommand({
    name: "sync-tokens",
    usages: ["pxgraph sync-tokens <pxgraph.style.json> [--export <tokens.json>] [--to-fx <target.fx.json>] [--from-fx <source.fx.json>] [--map k=token,...] [--write]"],
    summary: "pxgraph.style.json と fxgraph (*.fx.json) のカラートークンを CST 最小差分で双方向同期・JSON 書き出しする。",
    run: cmdSyncTokens,
  }),
  defineCliCommand({
    name: "motions",
    usages: ["pxgraph motions [--json]"],
    summary: "共通モーションライブラリ（idle_breathe / walk_rpg4 / run_dash / slash_combo3 / cast_spell / hurt / death）の一覧を表示する。",
    run: cmdMotions,
  }),
  defineCliCommand({
    name: "wardrobe",
    usages: ["pxgraph wardrobe <files...|dir|config.wardrobe.px.json> [--out <dir>] [--clips c1,c2] [--variants v1,v2] [--format unity|rpgmaker|json] [--tile-size 48] [--rpg-scale N] [--object] [--scale N]"],
    summary: "キャラクター継承ファミリーやモジュラースロットの着せ替えマトリクス確認シート・統合シート・Unity SpriteLibraryAsset・RPG ツクール 8 キャラシートを一括生成する。",
    run: cmdWardrobe,
  }),
  defineCliCommand({
    name: "compose",
    usages: [
      "pxgraph compose <file.scene.px.json> [--out <dir>] [--preset day|sunset|twilight|midnight] [--time-of-day] [--look era] [--audit-value] [--audit-macro] [--export-tiled <dir>] [--export-ldtk <dir>]",
      "pxgraph compose --from-tiled <map.tmj> | --from-ldtk <world.ldtk> --out <file.scene.px.json>",
    ],
    summary: "宣言的 2D シーン／マップ（47枚オートタイル・Yソート・パララックス・HD-2D 4ch照明・バリュー予算＆大筆到達ウェーブ・HUD）を合成し、Tiled / LDtk と双方向連携する。",
    run: cmdCompose,
  }),
  defineCliCommand({
    name: "optimize-tiles",
    usages: ["pxgraph optimize-tiles <file.px.json|scene.px.json|image.png> [--hardware gb|nes|snes|gba] [--cell 8|16] [--no-flip] [--out <dir>] [--strict] [--json]"],
    summary: "実機レトロハード制約（8x8 色数・属性ブロック・VRAM タイル上限）を検証し、4 方向反転対称で重複排除した最小 VRAM タイルシート・タイルマップ・C ヘッダを出力する。",
    run: cmdOptimizeTiles,
  }),
  defineCliCommand({
    name: "ci-diff",
    usages: [
      "pxgraph ci-diff <beforeDir> <afterDir> [--out <dir>] [--md <report.md>] [--strict] [--json]",
      "pxgraph ci-diff --base <git-ref> [--head <git-ref>] [--dir <dir>] [--out <dir>] [--md <report.md>]",
    ],
    summary: "Git PR や 2 フォルダ間の全 *.px.json 視覚差分ボード・スコア増減・PR レビュー用 Markdown を自動生成する。",
    run: cmdCiDiff,
  }),
  defineCliCommand({
    name: "transitions",
    usages: [
      "pxgraph transitions <file.px.json> [--out <dir>] [--top 12] [--variant <v>] [--direction <d>] [--style <f>] [--look <p>] [--strict] [--json]",
    ],
    summary: "全クリップ中断遷移のシルエット・重心・ソケット跳躍コストを監査し、比較シート・ハブ/スメアアトラス・ランタイム遷移マニフェストを出力する。",
    run: cmdTransitions,
  }),
  defineCliCommand({
    name: "redline",
    usages: [
      "pxgraph redline <file.px.json> [--out <dir>] [--style <style.json>] [--verify] [--apply <proposalId>] [--write-style <style.json>] [--reject 1,3] [--json]",
    ],
    summary: "pixel.patch の手直し差分を 3 層（tone/silhouette/surfaceGrammar）へ出自逆追跡し、上流赤入れ提案・6 境界確認シート・回帰ピン検証・CST 書戻しを行う。",
    run: cmdRedline,
  }),
  defineCliCommand({
    name: "harmony",
    usages: [
      "pxgraph harmony <file.px.json> [--preset <name>] [--clip <name>] [--stress] [--out <dir>] [--json]",
    ],
    summary: "harmony.presets から合成前レイヤー多時刻再構成・特別作画・5 段階ティア判定・剥離復帰付きの決め絵シート・GIF・確認シートを生成する。",
    run: cmdHarmony,
  }),
  defineCliCommand({
    name: "mcp",
    usages: ["pxgraph mcp"],
    summary: "AI エージェント向けネイティブ Stdio JSON-RPC 2.0 MCP v5 サーバー（全 33 ツール＋3 リソース）を起動する。",
    run: () => cmdMcp(),
  }),
];

const commandMap = new Map<string, CliCommandSpec>();
const commandNames: string[] = [];
for (const spec of CLI_COMMANDS) {
  if (commandMap.has(spec.name)) {
    throw new Error(`CLI コマンド "${spec.name}" が重複登録されています。`);
  }
  commandMap.set(spec.name, spec);
  commandNames.push(spec.name);
  for (const alias of spec.aliases ?? []) {
    if (commandMap.has(alias)) {
      throw new Error(`CLI コマンド別名 "${alias}" が重複登録されています。`);
    }
    commandMap.set(alias, spec);
    commandNames.push(alias);
  }
}

export const CLI_COMMAND_MAP: ReadonlyMap<string, CliCommandSpec> = commandMap;
export const CLI_COMMAND_NAMES: readonly string[] = commandNames;

export function formatCliHelp(): string {
  const lines: string[] = [
    "pxgraph - ピクセルアート用ノードグラフ CLI",
    "",
    "使い方:",
  ];
  for (const spec of CLI_COMMANDS) {
    for (const usage of spec.usages) {
      lines.push(`  ${usage}`);
    }
    lines.push(`      ${spec.summary}`);
  }
  lines.push("");
  lines.push(RENDER_OPTIONS_HELP);
  return lines.join("\n") + "\n";
}
