# pxgraph

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.12-brightgreen.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6.svg)](https://www.typescriptlang.org/)
[![Nodes](https://img.shields.io/badge/Nodes-110-7c5cff.svg)](docs/NODES.md)

**AI（CLI / MCP）と人間（GUI エディタ）が同じ JSON ノードグラフ（`*.px.json`）を編集して、2D ゲーム用のピクセルアート素材を作るツール。**

> *A deterministic, integer-grid pixel-art node-graph tool for 2D games, designed for seamless collaboration between AI agents (CLI + MCP server + multi-panel visual inspection sheets + self-contained skill) and humans (local GUI editor with CST minimal-diff writeback, live 2D scene studio, and 1px touch-up) on a single `*.px.json` file.*

[作成例](#作成例) · [2D シーン合成 & HD-2D](#宣言的-2d-シーン合成--hd-2d-4-チャンネル) · [RPG ツクール MZ](#rpg-ツクール-mz-専用パイプライン48px-規格) · [主な特徴](#主な特徴) · [GUI エディタ & デモ](#gui-エディタ--静的プレイグラウンド--rpg-デモ) · [クイックスタート](#クイックスタート) · [AI 協業 & MCP](#ai-エージェントとの協業--mcp-サーバー) · [CLI リファレンス](#cli-リファレンス) · [ノード一覧](#ノードカテゴリ全-110-ノード) · [ライセンス](#ライセンス)

![pxgraph GUI エディタ（調整画面：1px タッチアップ・リアルタイム 2D ライト・4 方向切替・ライブ職人批評 v3・フレーム別時間編集・OKLCH パレット・問題なし診断バッジ）](docs/images/editor-tune.png)

---

## 作成例

すべて単一の `*.px.json` ファイルから、ヘッドレスブラウザ不要の純粋 TypeScript CPU 整数グリッドレンダラで決定的に生成（または高解像度 AI 画像を取り込み合成）した例です。

| 聖騎士オーラ | 表情ポートレート | ワイバーンボス |
| :---: | :---: | :---: |
| ![聖騎士オーラ](docs/images/px-supernova-paladin.gif) | ![表情ポートレート](docs/images/px-seraph-portrait.gif) | ![ワイバーンボス](docs/images/px-wyvern-boss.gif) |
| [`supernova-aura-paladin.px.json`](examples/supernova-aura-paladin.px.json)<br>`vfx.aura`・前後 Z ラップ軌道リボン・天使翼 | [`seraph-portrait-expressive.px.json`](examples/seraph-portrait-expressive.px.json)<br>`draw.eye`・流れる毛束 `draw.hair`・多層翼 | [`wyvern-boss.px.json`](examples/wyvern-boss.px.json)<br>骨格 `rig`・鱗ウェザリング・翼膜羽ばたき |

| 3D ボクセル戦車 | 魔方陣＆極太ビーム | 斬撃＆炎上崩壊 |
| :---: | :---: | :---: |
| ![3D ボクセル戦車](docs/images/px-voxel-tank.gif) | ![魔方陣＆極太ビーム](docs/images/px-arcane-beam.gif) | ![斬撃＆炎上崩壊](docs/images/px-phoenix-slash.gif) |
| [`voxel-tank.px.json`](examples/voxel-tank.px.json)<br>`draw.voxel` 純粋 CPU 3D 投影・360° 回転 | [`arcane-summon-beam.px.json`](examples/arcane-summon-beam.px.json)<br>`vfx.rune`・`vfx.beam`・`pixel.bloom` | [`phoenix-slash-dissolve.px.json`](examples/phoenix-slash-dissolve.px.json)<br>`vfx.slash`・`vfx.impact`・`vfx.dissolve` |

| オーロラ浮遊城 | 桜と睡蓮の池 | ゴシック聖堂バラ窓 |
| :---: | :---: | :---: |
| ![オーロラ浮遊城](docs/images/px-aurora-citadel.gif) | ![桜と睡蓮の池](docs/images/px-sakura-shrine.gif) | ![ゴシック聖堂バラ窓](docs/images/px-cathedral-rose.gif) |
| [`aurora-floating-citadel.px.json`](examples/aurora-floating-citadel.px.json)<br>`draw.sky` 極光・`draw.rock` 浮遊島・滝 | [`sakura-pond-shrine.px.json`](examples/sakura-pond-shrine.px.json)<br>`draw.tree` v2・動的岸辺水面 `draw.water` | [`cathedral-rose-sanctum.px.json`](examples/cathedral-rose-sanctum.px.json)<br>`draw.arch`・自発光ステンドグラス・ツタ |

| ホログラムポータル | 日本語 RPG HUD | AI 画像ハイブリッド聖騎士 |
| :---: | :---: | :---: |
| ![ホログラムポータル](docs/images/px-cyber-portal.gif) | ![日本語 RPG HUD](docs/images/px-rpg-hud-jp.gif) | ![AI 画像ハイブリッド聖騎士](docs/images/px-hybrid-knight.gif) |
| [`cyber-holo-portal.px.json`](examples/cyber-holo-portal.px.json)<br>`xform.displace` 屈折・`pixel.chromatic` | [`rpg-hud-jp.px.json`](examples/rpg-hud-jp.px.json)<br>内蔵 `jp7` 日本語かな・RPG ゲージ・カーソル | [`hybrid-ai-knight-aura.px.json`](examples/hybrid-ai-knight-aura.px.json)<br>`image.load` v2 整数スナップ・`pixel.autoNormal` |

このほか、[`samples/`](samples/) に **67 種** のプリセット、[`examples/`](examples/) に **80 種** のサンプルグラフと **6 種** の 2D シーン（[`examples/scenes/`](examples/scenes/)）、[`skills/pxgraph/recipes/`](skills/pxgraph/recipes/) に **67 種** のレシピを収録しています。

---

## 宣言的 2D シーン合成 & HD-2D 4 チャンネル

複数の `*.px.json` 素材を単一の `*.scene.px.json` に組み合わせて、47 枚オートタイル自動解決・Y ソート・多層パララックス・前景シルエット（`foreground`）・斜めゴッドレイ・水面自動反転映り込み・天候パーティクル・HD-2D 4 チャンネル照明（昼／夕暮／黄昏／深夜）を一括合成できます（Tiled `.tmj` / LDtk `.ldtk` 双方向連携対応）。

<p align="center">
  <img src="docs/images/scene-aurora-sanctum.gif" alt="宣言的 2D シーン合成の例（aurora-sky-sanctum.scene.px.json）" width="640">
  <br>
  <sub><a href="examples/scenes/aurora-sky-sanctum.scene.px.json"><code>aurora-sky-sanctum.scene.px.json</code></a> — オーロラ天球・浮遊島・発光キノコ・バラ窓・聖騎士・前景石柱・ゴッドレイ・水面反射・4 光源を <code>pxgraph compose</code> で決定的合成。</sub>
</p>

| 4 時間帯ライティング自動比較（`--time-of-day`） | HD-2D 4 チャンネル同期出力（Albedo / Normal / Emissive / Specular） |
| :---: | :---: |
| ![4 時間帯比較シート](docs/images/scene-aurora-tod.png) | ![HD-2D 4 チャンネル同期出力](docs/images/channels-hd2d.png) |
| `day` / `sunset` / `twilight` / `midnight` の 4 時間帯を 1 コマンドで比較 | 法線・自発光・光沢マップを同期生成し、Unity URP 2D・Godot 4・RPG ツクール MZ（4ch サイドカー＋統合 `hd2dManifest`）・`@pxgraph/runtime` へそのまま投入 |

<p align="center">
  <img src="docs/images/hd2d-audit-contact.png" alt="HD-2D 4ch 品質監査＆2D 点光源ブルーム合成プレビューシート（crystal-shrine.hd2d.contact.png）" width="640">
  <br>
  <sub><code>pxgraph critique --hd2d-channels</code> および <code>--hd2d-channels</code> ビルド時が出力する 6 パネル 4ch 監査シート（<code>*.hd2d.contact.png</code>）— Albedo / Normal / Emissive / Specular 並置・CPU 2D 点光源＋ブルーム合成プレビュー・発光過多／透明領域漏れ／平坦法線の自動品質監査。</sub>
</p>

---

## 主な特徴

- **単一 JSON ファイルが唯一の正（Single Source of Truth）**: グラフ・パレット・`params`・再利用部品（`parts`）・グラフ継承（`extends`）・4 方向 RPG 向き宣言（`directions`）・共通モーションライブラリ（`motion` 9 種）・フレームイベント（`events`）・親子ボーンリグ＆2 ボーン IK／バネ遅延（`rig`）・視差多層（`parallax`）・マルチクリップ（`clips`）・バリアント（`variants`）・多言語辞書（`locales`）・1px 微修正（`pixel.patch`）を 1 つの `*.px.json` に収めます。
- **純粋 TypeScript CPU 整数グリッドレンダラ（全 110 ノード・実行時外部依存ゼロ）**: ヘッドレスブラウザ不要で数十ミリ秒で描画でき、OS・CPU を問わず出力がバイト単位で完全に再現されます。既定では半透明・ミクセルを発生させないピクセル規律を保ちつつ、出自逆追跡・多層赤入れコンパイラ（`redlines` / `pxgraph redline`）・空間バリュー予算＆大筆到達ウェーブ（`valueDirector` / `macroBrush` / `arrivalWaves`）・ハーモニー静止融解決め絵（`harmony.presets` / `pxgraph harmony`）・世界内タイポグラフィ＆台詞文字芝居（`draw.dialogue`）・部位ローカル表面解決（`surface` / `pixel.resolve`）・多視点プロキシ＆2D チート逆算（`draw.proxyRig`）・伏線破壊（`vfx.fractureEngrave`）・アクション作画リグ＆操作中断遷移（`drawings` / `contacts` / `clips.poses` / `transitions`）・3D ボクセル投影（`draw.voxel`）・Sprite Stacking（`pixel.stack`）・2D ブーリアン SDF（`draw.sdf`）・Verlet 物理布＆鎖（`vfx.cloth`）・4 段階立体爆発（`vfx.explosion`）・オーラ＆前後 Z ラップ軌道リボン（`vfx.aura` / `vfx.trail`）・日本語かな＋RPG アイコン内蔵ドットフォント（`draw.text` `jp7`）まで 1 本のパイプラインで扱えます。
- **パレット＆OKLCH ランプ第一主義＋職人シェーディング**: OKLCH 知覚均等ランプ（`oklchRamp(...)`）・色相ブリッジ調和パレット（`bridgeRamp(...)`）・8 ムードカラーグレーディング（`pixel.grade`）・色覚多様性チェック（`--check-a11y`）・部位別 8 材質シェーディング（`pixel.shade` v2）・曲率／AO 駆動ウェザリング（`pixel.weather`）・1px 内部セルアウト線画（`pixel.crease`）・9 種芸術ディザ（`pixel.dither` v2）・時代別ルック変換（`--look fc|gb|snes|hd2d|pico8|sweetie16`）を内蔵します。
- **高解像度 AI 画像ハイブリッド取り込み & 構造化リバースエンジニアリング**: `pxgraph ingest` / `import-ref` / `prompt` により、高解像度 AI 生成画像（Nano Banana 3 等）・スプライトシート・分解レイヤー群を自動グリッド検出（ミクセル除去）・スマート背景除去・足元アンカー安定化・OKLCH パレットロック（`--from-chara` 姉妹ツール連携含む）・`pixel.autoNormal` 3D 自動法線付きの決定的 `*.px.json` へコンパイルできます。さらに `pxgraph decompose` で既存ドット絵 PNG を輪郭／影分離＋パラメトリック `oklchRamp` グラフへ逆コンパイル可能です。
- **ゲームエンジン即投入・RPG ツクール MZ 48px フル対応・実機 ROM バイナリ・Live HMR・`@pxgraph/runtime`**: Unity URP 2D（`.meta`＋`SpriteLibraryAsset`＋C# `PxCatalog.cs`）、Godot 4（`.tres` / `.tileset.tres`＋`px_catalog.gd`）、ネイティブ `.aseprite` バイナリ往復（`--format aseprite-bin` / `import-aseprite`）、Tiled / LDtk 双方向連携、**RPG ツクール MZ 48px 全規格＆4ch HD-2D サイドカー**（A1〜A5/B〜E タイルセット＆実機オートタイル検証・`$`/`!$`/`!` オブジェクト＆8 キャラシート・`IconSet.png` 非破壊追記・`img/faces/`・192×192 `Window.png`・9×6 `img/sv_actors/`・汎用静止画 `kind: "image"`・`reportDir`/`noContact` 分離出力・統合 `hd2dManifest`）、TexturePacker、メガアトラス（`pack --dedupe`）、レトロ実機 ROM バイナリ（`export-rom`：NES `.chr`・GB `.2bpp`・SNES/GBA `.4bpp`/BGR555 `.pal`・PICO-8 `.p8`・Playdate 1-bit）、BMFont 等フォント書き出し（`pxgraph font`）、Live HMR 開発サーバー（`pxgraph dev`）、ゼロ依存 HD-2D ブラウザランタイム `@pxgraph/runtime` を完備します。

---

## RPG ツクール MZ 専用パイプライン（48px 規格）

`pxgraph` の 16px / 24px / 32px / 48px グラフ資産を、**ミクセルゼロの厳密整数倍** で RPG ツクール MZ の各フォルダ規格へ直接パッキング＆実機シミュレーション検証できます。全エクスポータが **HD-2D 4ch サイドカー（`.normal` / `.emissive` / `.specular`）** に対応し、`pxgraph build` では `reportDir` / `noContact` による確認シート・メタ JSON の分離出力（MZ の `img/` をクリーンに維持）や、統合 `hd2dManifest` JSON 出力、SHA-256 増分キャッシュ＆`--watch` 自動再ビルドを一括運用できます。

| 出力先フォルダ | 規格・サイズ | コマンド / `build` ターゲット | 主な機能 |
| --- | --- | --- | --- |
| `img/tilesets/` | A1〜A5・B〜E（既定 48px、`768×576` 等） | `pxgraph rpgmaker-tiles`<br>`kind: "rpgmaker-tileset"` | `blob47`→2T×3T 床、`wall16`→2T×2T 壁、A1 水辺/滝アニメ、MZ 結合継ぎ目シミュレーション確認シート、4ch サイドカー |
| `img/characters/` | 単体 `$`/`!$` (3×4)・8 体まとめ (12×8) | `pxgraph rpgmaker-chars`<br>`render --format rpgmaker`<br>`wardrobe --format rpgmaker`<br>`kind: "rpgmaker-characters"` | 実 4 方向歩行、`!` / `!$` 6px ずらし無効オブジェクト（接頭辞保持 4ch サイドカー）、扉・宝箱 4 段階開閉（`step4`）、着せ替え 8 体自動ページ分割 |
| `img/system/` | `IconSet.png`（16 列固定・既定 32px = 幅 512px） | `pxgraph rpgmaker-icons`<br>`kind: "rpgmaker-icons"` | インデックス 0 透過予約、既存 `IconSet.png` への非破壊追記（`--base`）、番号付き確認シート＋`indexByName` JSON |
| `img/faces/` | 4×2 枠 = `576×288` @ 144px | `pxgraph rpgmaker-faces`<br>`kind: "rpgmaker-faces"` | `allClips` / `allVariants` 表情一括展開、`--bg` アルファ合成、MZ メッセージ枠プレビュー確認シート |
| `img/system/` | `Window.png`（`192×192` 固定） | `pxgraph rpgmaker-window`<br>`render --format rpgmaker --rpg-window`<br>`kind: "rpgmaker-window"` | 6 テーマ、`draw.nineSlice` 直接変換、4 方向矢印・9-slice カーソル・4F ポーズサイン・32 文字色、WCAG コントラスト検査＋実機ウィンドウ確認シート |
| `img/sv_actors/` | 9×6 = 18 モーション × 3 コマ（既定 64px = `576×384`） | `pxgraph rpgmaker-sv-actor`<br>`kind: "rpgmaker-sv-actor"` | 列優先 18 モーション完全対応、クリップ名エイリアス自動割当＆段階補完、左向き標準・逃走右反転、`variants`＋`nameTemplate` / `--all-variants` 一括命名展開、4ch サイドカー |
| `img/system/` | `Weapons1~3.png`（`576×384`）・`States.png`・`Balloon.png` | `pxgraph rpgmaker-weapons`<br>`pxgraph rpgmaker-states`<br>`pxgraph rpgmaker-balloon` | 96×64 武器 3 コマ × 12 種/ページ自動分割、96px ステート・48px フキダシの 8 列シート＆`--base` 非破壊追記、4ch サイドカー |
| `img/enemies/`<br>`img/battlebacks1~2/`<br>`data/Tilesets.json` | 敵キャラ・SV 敵・戦闘背景 (`1000×740` / `1280×720` ワイド対応)・通行フラグ DB | `pxgraph rpgmaker-enemies`<br>`pxgraph rpgmaker-battleback`<br>`rpgmaker-tiles --patch-mz-project` | 余白トリム＆1x 接地影（4ch 影除外・`--flip-x` 法線 X 反転）、Front/SV 安全枠＆`--screen-size` 指定付き戦闘背景（シーン対応）、8192 通行フラグ生成＆原子的 MZ プロジェクトパッチ |
| `img/titles1/`<br>`img/pictures/`<br>`img/system/` 等 | タイトル画面・GameOver・ButtonSet・汎用静止画・UI | `kind: "image"`（`pxgraph build`） | 既定 `trim: false, padPx: 0` の単体 PNG 書き出し、整数スケール、`width`/`height`/`fit`/`bgColor`、`.px.json`/`.scene.px.json`/`.png` 入力、`variants`＋`nameTemplate`、4ch サイドカー |

```sh
# タイルセット（A2 地面 / A3 壁 wall16 / 4ch サイドカー＋確認シートを reports/ へ分離）
pnpm pxgraph rpgmaker-tiles --sheet A2 examples/grass-autotile.px.json --all-variants --hd2d-channels --out out/mz/img/tilesets --report-dir out/mz/reports
pnpm pxgraph rpgmaker-tiles --sheet A3 examples/rpg-dungeon-wall.px.json --all-variants --out out/mz/img/tilesets --no-contact

# 宝箱 4 段階開閉（!$ 単体 / ! 8 体まとめ）＆パーティ 8 キャラシート
pnpm pxgraph render examples/rpg-chest-object.px.json --format rpgmaker --rpg-object-anim step4 --rpg-tile-size 48 --out out/mz/characters
pnpm pxgraph rpgmaker-chars examples/hero-4dir.px.json examples/knight-clips.px.json --name Party --out out/mz/characters

# IconSet.png / 顔グラ / Window.png / サイドビュー戦闘キャラ（variants＋nameTemplate 一括展開） / 1280x720 ワイド戦闘背景
pnpm pxgraph rpgmaker-icons examples/sword.px.json examples/potion.px.json examples/gem.px.json --out out/mz/system
pnpm pxgraph rpgmaker-faces examples/rpg-portrait-heroine.px.json --all-clips --name Heroine --out out/mz/faces
pnpm pxgraph rpgmaker-window --frame examples/ui-panel.px.json --variant classicBlue --out out/mz/system
pnpm pxgraph rpgmaker-sv-actor examples/rpg-sv-hero.px.json --cell-size 64 --variants knight,mage --name-template "HD2D_{variant}" --hd2d-channels --out out/mz/sv_actors --report-dir out/mz/reports
pnpm pxgraph rpgmaker-battleback examples/scenes/aurora-sky-sanctum.scene.px.json --size 1280x720 --screen-size 1280x720 --hd2d-channels --out out/mz/battlebacks1 --report-dir out/mz/reports
```

---

## GUI エディタ & 静的プレイグラウンド & RPG デモ

`pxgraph editor` はローカル専用サーバー（`127.0.0.1` 限定、外部通信ゼロ）を起動し、未編集行の書式を保ったまま CST 最小差分で `*.px.json` / `*.scene.px.json` へ書き戻します。AI 側の編集も SSE で即時反映され、ワンクリックで元に戻せます。

- **調整画面（Tune）**: 1px タッチアップ・リアルタイム 2D 法線ライト・4 方向切替＆4 方向並列ストリップ・ライブ `critique` v3（pixel-crawl SVG 座標ハイライト＆4 背景 1x 実寸視認チップ）・`frameDurations` インライン ms 編集・A/B 比較・ギズモ＆ドープシート。
- **グラフ画面（Graph）**: 検索可能 106 ノード折りたたみパレット（クリック＆D&D／エッジ上挿入）・ノード `disabled` バイパス＆`M` キー・13 ブレンドモード＆`replaceNodeType`・折りたたみ可能 `groups`・GUI `部品化`（`part extract`）・中間サムネイル＆画素テレメトリ。
- **シーン画面（Scene）**: 4 時間帯ライティング・エンティティ直接ドラッグ・**47 枚オートタイル直接ペイント**・**HD-2D 点光源ピン直接ドラッグ**（すべて CST 最小差分書戻し＆即時再合成）。
- **取込画面（Ingest Studio）**: AI 生成 PNG のドラッグ＆ドロップから、ブラウザ完結の自動グリッド検出・背景除去・OKLCH 減色・`pixel.autoNormal` 3D 法線＆2D ライト確認を経て、新規 `*.px.json` 保存または現在グラフへ挿入。
- **マルチエンジン書き出しモーダル**: Unity / Godot 4 / Aseprite バイナリ / RPG ツクール MZ（歩行・`Window.png`・SV アクター）/ 全 6 レトロ実機 ROM / GIF をワークスペースへ直接一括書き出し。

### ノードグラフ（106 ノード検索パレット・バイパス・グループ＆部品化・中間サムネイル）
左の折りたたみ可能な **106 ノード検索パレット**（クリック／D&D／選択エッジ上クイック挿入）からグラフを組み立て、全ノードの中間サムネイル・画素テレメトリ・`ON/OFF` バイパス（`M` キー）・折りたたみ `groups`・GUI `部品化`（`part extract`）・右インスペクタ（13 ブレンドモード・`replaceNodeType`）を 1 画面で操作できます。

![ノードグラフ画面（106 ノード検索パレット・バイパス・グループ＆部品化・draw.voxel 中間サムネイル・右インスペクタ）](docs/images/editor-graph.png)

### ライブ 2D シーンエディタ & マルチアセット 1:1 並置キャンバス
| ライブ 2D シーンエディタ（Scene Studio） | マルチアセット 1:1 並置キャンバス（Lineup） |
| :---: | :---: |
| ![ライブ 2D シーンエディタ](docs/images/editor-scene.png) | ![マルチアセット並置 1:1 キャンバス](docs/images/editor-lineup.png) |
| 4 時間帯ライティング・エンティティ移動・**47 枚オートタイル直接ペイント**・**HD-2D 点光源ピン直接ドラッグ**（すべて CST 最小差分書戻し） | フォルダ内の全素材を共通接地ライン・実寸比・品質ランク付きで一括比較 |

### AI 画像取込スタジオ（Ingest Studio）& マルチエンジン書き出しモーダル
| AI 画像取込スタジオ（Ingest Studio） | 全 16 形式マルチエンジン＆RPG ツクール MZ 書き出し |
| :---: | :---: |
| ![AI 画像取込スタジオ](docs/images/editor-ingest.png) | ![マルチエンジン書き出しモーダル](docs/images/editor-export.png) |
| PNG をドロップして自動グリッド検出・背景浄化・OKLCH 減色・`pixel.autoNormal`＋2D ライト確認からそのまま `*.px.json` 保存／現グラフへ挿入 | Unity / Godot 4 / Aseprite バイナリ / RPG ツクール MZ（歩行・`Window.png`・SV アクター）/ 全 6 レトロ実機 ROM をワークスペースへ原子的書き出し |

### 静的オフラインプレイグラウンド & プレイアブル HD-2D RPG デモ
| ゼロ依存単一 HTML 静的プレイグラウンド（`pxgraph playground`） | プレイアブル HD-2D 2D RPG デモ v2（[`demo-game/`](demo-game/)） |
| :---: | :---: |
| ![単一 HTML 静的プレイグラウンド](docs/images/editor-playground.png) | ![プレイアブル HD-2D RPG デモ v2](docs/images/demo-rpg-hd2d.png) |
| サーバー不要・外部通信ゼロの単一 HTML に CPU レンダラを同梱。`params` 編集・職人批評 v3・JSON 編集・PNG 保存が完結 | 4 チャンネル HD-2D 照明・モジュラー装備切替・4 層パララックス・時代別ルック切替・VFX 連携をブラウザで実機検証 |

---

## クイックスタート

### 動作要件 & セットアップ

- **Node.js** `>= 22.12` / **pnpm**（未導入の場合は `corepack enable pnpm`）

```sh
pnpm install
pnpm build
pnpm test
```

> 描画（`pxgraph render` / `compose` / `pack` / `build` 等）は純粋 TypeScript CPU レンダラで動作するため、**Chromium / Playwright のインストールは不要**です（GUI E2E テストを実行する場合のみ Playwright の Chromium を使用します）。

### よく使うワークフロー

```sh
# 1. ノード一覧（全 110 ノード）・プリセット一覧（67 種）を確認
pnpm pxgraph nodes
pnpm pxgraph presets list
pnpm pxgraph presets copy char-hybrid-ai-knight-aura out/my-knight.px.json

# 2. 描画する（out/supernova-aura-paladin/ にスプライトシート・GIF・HD-2D 4ch・確認シート・統計を出力）
pnpm pxgraph render examples/supernova-aura-paladin.px.json

# 3. ローカル GUI エディタで編集する（examples/ を試す場合は out/ へコピー推奨）
cp examples/supernova-aura-paladin.px.json out/try-paladin.px.json
pnpm pxgraph editor out/try-paladin.px.json

# 4. 宣言的 2D シーンを合成し、4 時間帯比較＋Tiled / LDtk 書き出しを行う
pnpm pxgraph compose examples/scenes/aurora-sky-sanctum.scene.px.json \
  --out out/scene --time-of-day --export-tiled out/tiled --export-ldtk out/ldtk

# 5. AI 職人批評 v3（＋HD-2D 4ch 監査シート）・品質スコア・一括監査・プロジェクト横断世界観チェック
pnpm pxgraph critique examples/hero-base.px.json --clip walk --out out/critique
pnpm pxgraph critique examples/crystal-shrine.px.json --hd2d-channels --out out/critique-hd2d
pnpm pxgraph score examples/knight-clips.px.json --critique
pnpm pxgraph audit samples/
pnpm pxgraph check-world samples/ --out out/world-check

# 6. 高解像度 AI 画像の整数ドット化＆HD-2D 自動法線 / 既存ドット絵の構造化逆コンパイル
pnpm pxgraph ingest examples/assets/ai-paladin-raw.png --palette endesga32 --auto-normal --out out/ingested.px.json --preview out/ingest
pnpm pxgraph decompose out/shield/shield-fill.sheet.png --out out/shield.px.json --preview out/decompose

# 7. ゲームエンジン書き出し・RPG ツクール MZ 48px・メガアトラス・レトロ実機 ROM・静的プレイグラウンド
pnpm pxgraph render examples/modular-hero.px.json --all-clips --format unity,godot,aseprite-bin --codegen cs
pnpm pxgraph render examples/hero-4dir.px.json --clip walk --all-directions --format rpgmaker --out out/hero-4dir
pnpm pxgraph rpgmaker-sv-actor examples/rpg-sv-hero.px.json --cell-size 64 --name Hero_SV --out out/sv_actors
pnpm pxgraph rpgmaker-window --frame examples/ui-panel.px.json --variant classicBlue --out out/system
pnpm pxgraph pack samples/ --out out/mega --format texturepacker --dedupe --all-clips --codegen ts
pnpm pxgraph export-rom examples/hero-base.px.json --target all --out out/rom-hero
pnpm pxgraph playground examples/supernova-aura-paladin.px.json examples/voxel-tank.px.json --out out/playground.html

# 8. AI エージェント向けネイティブ MCP サーバー v5（全 33 ツール）を起動
pnpm pxgraph mcp
```

---

## グラフファイルの例（`*.px.json`）

16×16 の多面体ルビーアイコン（[`examples/gem.px.json`](examples/gem.px.json)）の完全な定義です。色や寸法を `params` と `palette` に出しておくと、GUI・CLI `--set`・`recolor`・`variants` からそのまま調整でき、1px の最終仕上げも `pixel.patch` として非破壊に同居させられます。

```json
{
  "version": 1,
  "description": "16x16 の多面体ルビーアイコン",
  "canvas": { "size": [16, 16], "frames": 1, "fps": 8, "loop": false, "tile": false },
  "palette": {
    "ink": "#181425",
    "gem": "ramp($gemColor, 4)"
  },
  "params": {
    "gemColor": { "type": "color", "value": "#e43b44", "label": "宝石の色" }
  },
  "nodes": {
    "body": {
      "type": "draw.polygon",
      "points": [[8, 2], [13, 6], [11, 13], [5, 13], [3, 6]],
      "ramp": "@gem",
      "profile": "bevel",
      "bevelPx": 2
    },
    "shaded": { "type": "pixel.shade", "in": "body", "light": [-1, -1] },
    "lined":  { "type": "pixel.outline", "in": "shaded", "mode": "selective", "connectivity": 4, "color": "@ink" },
    "shine":  { "type": "pixel.patch", "in": "lined", "pixels": [[6, 5, "#ffffff"], [7, 4, "@gem[3]"]] },
    "out":    { "type": "output.sheet", "in": "shine" }
  }
}
```

---

## AI エージェントとの協業 & MCP サーバー

[`skills/pxgraph/`](skills/pxgraph/) には、手順書・形式リファレンス・67 種のプリセット・67 種のレシピが自己完結で収められています。また、`pnpm pxgraph mcp` は外部依存ゼロの Stdio JSON-RPC 2.0 **MCP サーバー v5（全 33 ツール＋3 リソース）** として動作し、確認シート・赤入れ解析・ハーモニー決め絵・職人批評・静的リント・並列比較・進化探索・分解・シーン合成・RPG ツクール MZ フル規格・VRAM 最適化・実機 ROM 書き出し結果を base64 PNG 付きで AI エージェントへ直接インライン返却します。

1. `pxgraph presets` / `pxgraph nodes` でプリセット・ノード仕様を確認（既存画像や AI 生成画像から始める場合は `pxgraph ingest` / `decompose` / `trace`）
2. `*.px.json` を編集し、`pxgraph validate` で高速検証
3. `pxgraph render` で 1x 実寸・拡大・座標グリッド・シルエット・パレットをまとめた確認シート PNG（暗／明）と統計を出力
4. `pxgraph critique`（職人批評 v3）・`score`・`diff`・`fix` で座標単位の反復改善
5. 仕上げたグラフを人間が `pxgraph editor` で 1px タッチアップ・シーン配置調整し、ゲームエンジンまたは実機 ROM 向けに書き出し

| `pxgraph render` 確認シート（座標グリッド・シルエット・1x 実寸・パレット） | `pxgraph critique` AI 職人批評 v3 診断シート（時間軸ちらつき・重心弧・4 背景視認性・OKLCH） |
| :---: | :---: |
| ![render が出力する確認シート PNG](docs/images/contact-paladin.png) | ![critique が出力する職人批評 v3 診断シート PNG](docs/images/critique-hero.png) |

---

## CLI リファレンス

詳細は `pnpm pxgraph --help` を参照してください。

### 作成・編集・描画・シーン合成
| コマンド | 概要 |
| --- | --- |
| `pxgraph nodes [type...]` | 全 110 ノードの一覧・パラメータ詳細・Markdown 仕様を表示 |
| `pxgraph new <file>` | テンプレートグラフ（`item` / `char` / `tile` / `sprite`）を作成 |
| `pxgraph presets [list\|copy]` | カテゴリ別プリセット（67 種）の一覧表示・コピー |
| `pxgraph validate <file>` | 構文・型・範囲・参照・画像読み込みを高速検証 |
| `pxgraph info <file>` | ノード構造・`params` / `palette` / `clips` / `variants`・Mermaid 図を表示 |
| `pxgraph set <file> <k>=<v>...` | `params` や `canvas.*` を CST 最小差分で安全に書き換え |
| `pxgraph render <file>` | 描画・確認シート（暗／明）・HD-2D 4ch・`--all-clips`・`--all-variants`・`--all-directions`・`--all-looks`・`--all-locales`・`--split-slots`・`--show-sockets`・`--show-provenance`・`--show-proxy`・`--show-fracture`・`--show-dialogue`・`--check-a11y`・エンジン書き出し（`--rpg-tile-size` / `--rpg-object` / `--rpg-object-anim` / `--rpg-window` 対応） |
| `pxgraph redline <file>` | `pixel.patch` 手直し差分の 3 層出自逆追跡（`tone`/`silhouette`/`surfaceGrammar`）・上流優先赤入れ提案・6 境界確認シート・`--verify` 回帰ピン検証・`--apply` CST 書戻し |
| `pxgraph harmony <file>` | `harmony.presets` から合成前レイヤー多時刻再構成・特別作画・5 段階ティア判定（`--stress`）・剥離復帰付き決め絵シート＆GIF＆確認シートを生成 |
| `pxgraph transitions <file>` | 全クリップ中断遷移のシルエット・重心・ソケット跳躍コスト監査・比較シート・ハブ/スメアアトラス・ランタイム遷移マニフェスト出力 |
| `pxgraph compose <scene.px.json>` | 宣言的 2D シーン合成（47 枚オートタイル・パララックス・HD-2D RGB / パレット LUT 段照明・`couplings[]` 接点作画・`valueDirector` バリュー予算＆LOD・`macroBrush`/`arrivalWaves` 大筆到達ウェーブ・`--audit-value`・`--audit-macro`・`--time-of-day`・Tiled / LDtk 双方向変換） |
| `pxgraph wardrobe <files...>` | 継承ファミリー／4 方向マトリクス着せ替え一括生成（Unity `SpriteLibraryAsset`・RPG ツクール 8 キャラシート自動ページ分割対応） |
| `pxgraph editor <file\|dir>` | ローカル GUI エディタ v4（調整・グラフ・並置 1:1・ライブ 2D シーン［タイル塗り＆光源移動］・取込スタジオ・全 16 形式マルチエンジン書き出し）を起動 |
| `pxgraph part list\|import\|extract` | 再利用部品（`parts`）の一覧表示・別ファイルからの取り込み・選択/自動クラスタの CST 部品抽出（0px 等価検証付き） |
| `pxgraph lint <file>` / `clean <file>` | 静的グラフ診断（未使用ノード・単一出口部品候補・冗長バイパス・`W_EXPR_*` 式引数静的検証・`L_LAYER_OCCLUDED` 全面遮蔽ノイズ検知・`lintIgnore` / `canvas.allowBottomEdge` 対応）＆安全自動掃除（CST 最小差分） |
| `pxgraph compare <files...>` / `evolve <file>` | 複数グラフ/バリアントの並列比較ボード＆シード決定的パラメータ変異探索ボード |
| `pxgraph motions` | 共通モーションライブラリ（`idle_breathe` / `walk_rpg4` / `slash_combo3` 等）の一覧を表示 |

### 取り込み・AI ハイブリッド・姉妹ツール連携
| コマンド | 概要 |
| --- | --- |
| `pxgraph ingest <png\|dir...>` | 高解像度 AI 画像・スプライトシート・分解レイヤー群を自動グリッド検出・背景浄化・足元安定化・OKLCH パレットロック・HD-2D 自動法線付きの `*.px.json` へコンパイル（別名 `pixelize`） |
| `pxgraph import-ref <png>` | コンセプト／プロップ／タイル PNG をアスペクト比維持・1px 選択的輪郭・ジャギー整理・`--from-chara` パレット統一付き `*.px.json` へ変換 |
| `pxgraph prompt <subject\|file>` | 厳密 HEX パレット＆4x 参照シート PNG 付き AI 生成プロンプトパックをオフライン出力（`--generate`＋`GEMINI_API_KEY` 時のみ API 連携） |
| `pxgraph decompose <png>` | 既存ドット絵／AI 画像を輪郭・影分離＋`oklchRamp`＋プリミティブ当てはめ済みの `*.px.json` へ構造化逆コンパイル |
| `pxgraph trace <png>` | 既存ドット絵 PNG／ストリップを編集可能な `*.px.json` へ逆変換 |
| `pxgraph import-aseprite <file>` | ネイティブ `.ase` / `.aseprite` バイナリからレイヤー・パレット・フレーム・タグを取り込み |
| `pxgraph import-fx <fx.json>` | 姉妹ツール `fxgraph` の VFX を半透明ゼロ・秩序ディザ・HD-2D Emissive 付き `*.px.json` へ取り込み |
| `pxgraph sync-tokens <style.json>` | `pxgraph.style.json` と `fxgraph` 間でカラートークンを CST 双方向同期 |

### 書き出し・実機 ROM・開発サーバー・品質監査・MCP
| コマンド | 概要 |
| --- | --- |
| `pxgraph pack <inputs...>` | 複数グラフを 1 枚のメガアトラスへ決定的パッキング（重複排除・HD-2D 同期・`--report-dir` / `--no-contact`・`--codegen ts\|gd\|cs`） |
| `pxgraph build [config.json]` | プロジェクト設定に従い複数ターゲット（`export` / `pack` / `image` / `rpgmaker-tileset` / `rpgmaker-characters` / `rpgmaker-icons` / `rpgmaker-faces` / `rpgmaker-window` / `rpgmaker-sv-actor` / `rpgmaker-weapons` / `rpgmaker-states` / `rpgmaker-balloon` / `rpgmaker-enemies` / `rpgmaker-battleback`）を SHA-256 増分キャッシュ付きで一括ビルド（`reportDir` / `noContact` / `hd2dManifest` / `rpgmaker.{screenWidth,screenHeight}`・`--watch` / `--strict` / `--no-cache` / `--clean-cache` 対応） |
| `pxgraph font <3x5\|5x7\|8x8\|jp7>` | 内蔵ドットフォントから BMFont (`.fnt`) / Godot 4 / Unity / Web アトラス＆標本シートを書き出し |
| `pxgraph export-rom <input>` | 実機レトロ ROM バイナリ（NES / GB / SNES / GBA / PICO-8 / Playdate）と逆デコード検証シートを書き出し |
| `pxgraph optimize-tiles <input>` | 実機ハード制約（8×8 色数・属性ブロック・VRAM 上限）検証と 4 方向反転 VRAM 重複排除＋C ヘッダ出力 |
| `pxgraph dev <dir\|file>` | Live HMR 開発サーバー（`127.0.0.1`・SSE・`@pxgraph/runtime` `PxHotReload` 連携）を起動 |
| `pxgraph playground <files...>` | 外部通信ゼロの単一 HTML 静的プレイグラウンド（CPU レンダラ内蔵）を生成 |
| `pxgraph preview <inputs...>` | 外部通信ゼロの単一 HTML ギャラリー＆タイル確認画面を生成 |
| `pxgraph critique <file>` | AI 職人批評エンジン v3（時間軸ちらつき・体積保存・モーションアーク・1x 4 背景視認性・OKLCH 調和・`--hd2d-channels` 4ch 品質監査＆`*.hd2d.contact.png` 出力） |
| `pxgraph score / diff / ci-diff` | 100 点品質採点・視覚差分シート・Git PR 視覚差分ボード＆Markdown レポート生成 |
| `pxgraph recolor / fix / analyze` | 組み込みパレット／`--from-chara`／HSL リカラー・孤立ドット／二重線自動修正・PNG 色解析 |
| `pxgraph audit / check-world` | フォルダ一括検証・採点と、プロジェクト横断の光源・輪郭・スタイル一貫性＋1:1 比較シート生成 |
| `pxgraph mcp` | AI エージェント向け Stdio JSON-RPC 2.0 MCP サーバー v5（全 33 ツール＋3 リソース）を起動 |

### RPG ツクール MZ（48px 規格・一括パッカー／全コマンド `--hd2d-channels`・`--report-dir`・`--no-contact` 対応）
| コマンド | 概要 |
| --- | --- |
| `pxgraph rpgmaker-tiles` | MZ 48px タイルセット（A1〜A5・B〜E）一括結合・`blob47`/`wall16` 変換・継ぎ目シミュレーション・`data/Tilesets.json` 8192 通行フラグ生成＆原子的パッチ（`--tileset-json` / `--patch-mz-project`） |
| `pxgraph rpgmaker-chars` | 最大 8 体の 4 方向キャラまたは `!` オブジェクト（`step4` 扉/宝箱含む・`!` 接頭辞保持 4ch サイドカー）を 12×8 シートへ結合 |
| `pxgraph rpgmaker-icons` | `IconSet.png`（16 列固定・既定 32px・index 0 保護）へパッキング・既存 `IconSet.png` 非破壊追記（`--base`） |
| `pxgraph rpgmaker-faces` | 最大 8 枠の顔グラ（`img/faces/` 4×2 = 576×288 @ 144px）を表情クリップ・バリアント展開付きでパッキング |
| `pxgraph rpgmaker-window` | `img/system/Window.png`（192×192）を 6 テーマまたは `draw.nineSlice` から生成し実機プレビュー確認シートを出力 |
| `pxgraph rpgmaker-sv-actor` | `img/sv_actors/`（9×6 列優先・18 モーション × 3 コマ）を自動クリップ割当＆段階補完で生成（`--variants`＋`--name-template` / `--all-variants` 対応） |
| `pxgraph rpgmaker-weapons` | `img/system/Weapons1~3.png`（576×384・96×64 武器 3 コマ × 12 種/ページ）を自動ページ分割出力 |
| `pxgraph rpgmaker-states` / `rpgmaker-balloon` | `img/system/States.png`（96px×8 列）・`Balloon.png`（48px×8 列）の生成＆既存ファイルへの非破壊追記（`--base`） |
| `pxgraph rpgmaker-enemies` / `rpgmaker-battleback` | `img/enemies/`・`img/sv_enemies/`（余白トリム＋1x 接地影・4ch 影除外・`--flip-x` 法線 X 反転）および `img/battlebacks1~2/`（`1000×740` / `1280×720` ワイド＆`--screen-size`・Front/SV 安全枠）を生成 |

---

## ノードカテゴリ（全 110 ノード）

| カテゴリ | 数 | ノード一覧 |
| --- | :---: | --- |
| `draw` | 38 | `arc`, `arch`, `bezier`, `capsule`, `cloud`, `crystal`, `cursor`, `dialogue`, `drape`, `ellipse`, `eye`, `floodFill`, `flora`, `gradient`, `grid`, `hair`, `iconFrame`, `isoBox`, `line`, `metaball`, `mountain`, `nineSlice`, `path`, `polygon`, `progressBar`, `proxyRig`, `rect`, `ribbon`, `rock`, `roof`, `sdf`, `sky`, `text`, `tree`, `vine`, `voxel`, `water`, `wing` |
| `pixel` | 25 | `aa`, `autoNormal`, `bloom`, `castShadow`, `caustics`, `chromatic`, `cleanup`, `clusterShade`, `crease`, `dither`, `dropShadow`, `glow`, `grade`, `inline`, `look`, `outline`, `paletteSwap`, `patch`, `reflect`, `resolve`, `rimlight`, `shade`, `stack`, `stylize`, `weather` |
| `vfx` | 21 | `afterimage`, `aura`, `beam`, `cloth`, `dissolve`, `explosion`, `flame`, `fractureEngrave`, `godray`, `impact`, `lightning`, `liquid`, `particles`, `ripple`, `rune`, `slash`, `smear`, `smoke`, `trail`, `waterfall`, `weather` |
| `xform` | 11 | `deform`, `displace`, `mirror`, `rotsprite`, `shear`, `squash`, `subpixel`, `sway`, `tile`, `transform`, `wave` |
| `pattern` | 10 | `autotile`, `brick`, `checker`, `foliage`, `isoTile`, `noise`, `ornament`, `stone`, `weave`, `wood` |
| `output` | 3 | `gif`, `sequence`, `sheet` |
| `composite` | 1 | `layers`（`over`/`multiply`/`screen`/`add`/`overlay`/`softLight`/`clip`＋`opacity`/`dither`/`snapToPalette`） |
| `image` | 1 | `load`（PNG 読み込み＋v2 整数グリッドスナップ・背景除去・OKLCH パレットロック・足元安定化） |

全ノードのパラメータ仕様と使用例は [`docs/NODES.md`](docs/NODES.md) にまとまっています。

---

## 開発コマンド & リポジトリ構成

```sh
pnpm build             # バンドル（CLI・GUI エディタ・ランタイム・プレイグラウンドコア）と型検査を並列実行
pnpm build:watch       # esbuild 増分ウォッチビルド（CLI / GUI エディタ開発用）
pnpm typecheck         # TypeScript 4 プロジェクト並列型検査
pnpm test              # 差分ビルド・並列型検査・全テスト（Vitest + 0 バイト決定性テスト + GUI E2E）
pnpm test:core         # コア純粋ユニットテストのみ（最速）
pnpm test:fast         # Chromium E2E を除くコア＋CLI 全テスト（開発中の高速確認用）
pnpm test:e2e          # Playwright Chromium E2E テストのみ
pnpm test:watch        # コア純粋ユニットテストの Vitest ウォッチモード
pnpm docs:nodes        # ノード定義から docs/NODES.md を再生成
pnpm skill:sync        # examples/ と samples/ を skills/pxgraph/ へ同期
```

```text
packages/
  core/       グラフ型・検証・式評価・OKLCH パレット・CST 編集・ノード定義（110 種）・CPU 整数レンダラ・シーン合成・ROM/フォント書き出し
  cli/        pxgraph コマンド本体・PNG/GIF/Aseprite バイナリ・確認シート・MCP サーバー v5（33 ツール）・Live HMR・エディタ用ローカルサーバー
  editor/     GUI エディタ v4（React 19 + React Flow + Aizome デザインシステム・Ingest Studio・Scene タイル/光源編集・16 形式書き出し）
  runtime/    @pxgraph/runtime ゼロ依存 HD-2D ブラウザランタイム（WebGL2 4ch + パレット LUT 段照明 + 操作中断遷移 + 離散輪郭/ハーモニー決め絵/台詞文字芝居プレイヤー + Canvas2D フォールバック・SpriteStack・BitmapFont・HotReload）
examples/     サンプルグラフ（80 種）・2D シーン（6 種）・回帰テスト用基準画像
samples/      カテゴリ別プリセット原本（67 種）
skills/       AI エージェントへそのまま持ち出せる自己完結スキル一式（skills/pxgraph/）
demo-game/    プレイアブル HD-2D 2D RPG デモ v2（外部通信ゼロ HTML5 Canvas）
docs/         仕様書（SPEC.md）・ノード一覧（NODES.md）・ロードマップ（ROADMAP.md）・スクリーンショット（images/）
```

### ドキュメント

- [仕様書 (`docs/SPEC.md`)](docs/SPEC.md)
- [ロードマップ (`docs/ROADMAP.md`)](docs/ROADMAP.md)
- [ノード一覧 (`docs/NODES.md`)](docs/NODES.md)
- [AI スキル (`skills/pxgraph/SKILL.md`)](skills/pxgraph/SKILL.md)
- [プレイアブル 2D RPG デモ (`demo-game/README.md`)](demo-game/README.md)

<details>
<summary>フェーズ別検証レポート（Phase 0〜29）</summary>

[Phase 0](docs/PHASE0_REPORT.md) / [Phase 1](docs/PHASE1_REPORT.md) / [Phase 2](docs/PHASE2_REPORT.md) / [Phase 3](docs/PHASE3_REPORT.md) / [Phase 4](docs/PHASE4_REPORT.md) / [Phase 5](docs/PHASE5_REPORT.md) / [Phase 6](docs/PHASE6_REPORT.md) / [Phase 7](docs/PHASE7_REPORT.md) / [Phase 8](docs/PHASE8_REPORT.md) / [Phase 9](docs/PHASE9_REPORT.md) / [Phase 10](docs/PHASE10_REPORT.md) / [Phase 11](docs/PHASE11_REPORT.md) / [Phase 12](docs/PHASE12_REPORT.md) / [Phase 13](docs/PHASE13_REPORT.md) / [Phase 14](docs/PHASE14_REPORT.md) / [Phase 15](docs/PHASE15_REPORT.md) / [Phase 16](docs/PHASE16_REPORT.md) / [Phase 17](docs/PHASE17_REPORT.md) / [Phase 18](docs/PHASE18_REPORT.md) / [Phase 19](docs/PHASE19_REPORT.md) / [Phase 20](docs/PHASE20_REPORT.md) / [Phase 21](docs/PHASE21_REPORT.md) / [Phase 22](docs/PHASE22_REPORT.md) / [Phase 23](docs/PHASE23_REPORT.md) / [Phase 24](docs/PHASE24_REPORT.md) / [Phase 25](docs/PHASE25_REPORT.md) / [Phase 26](docs/PHASE26_REPORT.md) / [Phase 27](docs/PHASE27_REPORT.md) / [Phase 28](docs/PHASE28_REPORT.md) / [Phase 29](docs/PHASE29_REPORT.md)

</details>

---

## ライセンス

- 本リポジトリのソースコード・ドキュメント・サンプルグラフ・内蔵ビットマップフォント（`3x5` / `5x7` / `8x8` / `jp7`）は **[MIT License](LICENSE)** のもとで公開されています。
- エディタの UI には再配布可能なデザインシステム **Aizome** を組み込んでいます。
- [`packages/editor/src/aizome/fonts/`](packages/editor/src/aizome/fonts/) に同梱している **IBM Plex Sans JP** および **IBM Plex Mono** のフォントファイルは **[SIL Open Font License 1.1](packages/editor/src/aizome/fonts/LICENSE.txt)**（Copyright © 2017 IBM Corp. with Reserved Font Name "Plex"）のライセンスに従い、無改変で同梱しています。
- 組み込みカラーパレットプリセット（`pico8` / `sweetie16` / `endesga32` / `apollo` / `gameboy` / `nes`）は定番の配色値をプリセットとして収録したものであり、各パレット制作者・コミュニティの設計に敬意を表します。
- 本ドキュメント内に記載されている各社名・製品名・ゲーム機名称・ファイル形式名称（Unity、Godot、Aseprite、Tiled、LDtk、RPG ツクール、PICO-8、Playdate、NES、Game Boy、SNES、GBA 等）は、それぞれ各社の商標または登録商標です。本プロジェクトはこれらの団体・企業と公式な提携関係にはありません。
