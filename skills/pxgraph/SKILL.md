---
name: pxgraph
description: 2D ゲーム用のピクセルアート素材（アイテムアイコン、キャラクター・モンスターのアニメーションスプライト、シームレス背景タイル、既存ドット絵の加工）を pxgraph のノードグラフ（*.px.json）で作成・編集するときに使う。グラフ記述・検証・確認シートの視覚確認と反復修正の手順およびレシピを収める。
---

# pxgraph でピクセルアート素材を作る

pxgraph は、単一の JSON ノードグラフ（`*.px.json`）から、純粋 CPU 整数グリッドレンダラで決定論的にピクセルアート（PNG / スプライトシート / アニメーション GIF / 連番 PNG）を描き出すツールです。

あなたの仕事は、**描画した確認シート（暗背景・明背景の両方）を自分の目で見て、説明なしで題材が分かるドット絵になるまで修正する**ことです。`validate` や `render` が通っただけでは終わりではありません。

このフォルダにあるもの:

| ファイル | 内容 |
|---|---|
| `SKILL.md` | コマンド、制作手順、ドット絵の組み方、失敗と修正方法（このファイル） |
| `format.md` | `*.px.json` の完全な書き方（`canvas`, `palette`, `params`, `vars`, 値・式・アニメ、検証コード）。**書く前に読む** |
| `recipes/*.px.json` | そのまま描画できる 67 種のレシピ（＋共有スタイル `pxgraph.style.json`。世界内タイポグラフィ＆台詞文字芝居・出自逆追跡赤入れ＆ハーモニー決め絵決闘士・部位ローカル表面解決＆アクション中断遷移戦乙女・多視点プロキシ＆2D チート逆算ターンテーブルセンチネル・伏線破壊＆リング再編成レリック盾・アイテム・キャラ・スーパーノヴァ聖炎オーラ聖騎士＆アーケード 2D 級 4 段階ピクセル爆発・オーロラ天空浮遊城砦＆発光キノコ幻想森・バロック金唐草イージス盾＆サイバーホログラムポータル・熾天使エクスプレッシブポートレート＆紅蓮竜王翼展開・回転魔方陣＆極太アルカナビーム・二次追従揺れ＆0.25px サブピクセル呼吸戦乙女・ゴシック薔薇窓大聖堂＆桜池聖域・ピン駆動布ドレープ＆異方性ヘア光沢ポートレート・多層雪山連峰＆花ツタ展望・Aseprite 級ブレンド＆光学ブルーム＆2 方向リムライト・材質ミックス＆ウェザリング・内部線画＆芸術ディザ・2D SDF 彫刻盾＆3D ボクセルメカ・不死鳥斬撃＆燃焼消滅 VFX・天空城＆積乱雲・継承パーティ・4方向RPG冒険者・Sprite Stacking宝箱・Verlet物理旗＆流体フラスコ・タイル・UI・日本語HUD・多言語RPG会話UI・大型ボス・VFX・崖島オートタイル・2:1アイソメ城塔・4層パララックス背景） |
| `presets/*.px.json` | 7 カテゴリ（`item` / `char` / `prop` / `tile` / `ui` / `vfx` / `bg`）67 種のキュレーション済みプリセット集（`pxgraph presets list` / `copy`） |
| `parts/common.px.json` | 共通再利用部品ライブラリ（`pxgraph part list` / `import`） |

---

## コマンド

`pxgraph` リポジトリ内では `pnpm pxgraph <コマンド>`、他リポジトリからは `node <pxgraph>/packages/cli/dist/pxgraph.js <コマンド>` を呼びます（以下 `pxgraph` と表記）。

| コマンド | すること |
|---|---|
| `pxgraph nodes` | 利用可能な全 110 ノードの一覧。**最初に必ず実行する** |
| `pxgraph nodes <type> [<type>...]` | ノードの入力・パラメータ・使用例を確認（複数並べて 1 回で読める） |
| `pxgraph nodes --all` | 全ノードの詳細を 1 回で出力 |
| `pxgraph new <file> [--template item\|char\|tile\|sprite] [--image <png>] [--size WxH] [--frames N]` | そのまま描画できるテンプレートを作成 |
| `pxgraph validate <file>` | 構文・型・範囲・参照・画像読み込みを高速検証 |
| `pxgraph info <file> [--json \| --mermaid]` | 構造・ノード評価順・params/vars/palette を確認 |
| `pxgraph set <file> <k>=<v>...` | `params` や `canvas.*` を未編集行を保ったまま安全に書き換え |
| `pxgraph diff <before> <after>` / `<file> --set k=v` | 変更前後のピクセル差分ヒートマップシート（`diff.contact.png`）を出力 |
| `pxgraph render <file>` | 描画し、成果物と暗/明確認シート・統計を `out/<名前>/` へ出力（所要数十 ms） |
| `pxgraph render <file> --node <id>` | 途中のノード出力だけを確認シートとして描く |
| `pxgraph render <file> --set k=v` | `params` を一時上書きして確認（ファイルは変更しない） |
| `pxgraph render <file> --grid-frame <n>` | 複数フレームアニメで座標グリッド拡大するコマ番号を指定（既定 0） |
| `pxgraph render <file> --show-anchor` | 拡大パネルに `canvas.anchor` の十字印を重ねる |
| `pxgraph render <file> --show-value` | 明度グレースケール（`VALUE`）パネルを追加する |
| `pxgraph render <file> --look <preset>` / `--all-looks` | 時代別ルック変換（`fc` / `gb` / `snes` / `hd2d` / `pico8` / `sweetie16`）を適用・5 時代比較シートを出力 |
| `pxgraph render <file> --split-slots` | `slots` 定義から部位別シート PNG・JSON・スロット比較シートを分割書き出し |
| `pxgraph render <file> --show-sockets` | `sockets` / `hitboxes` のフレーム別 JSON（`*.sockets.json`）と色分け確認シートを出力 |
| `pxgraph render <file> --show-provenance` | R1 表面解決（`surface` / `pixel.resolve`）の決定由来比較シート（`*.provenance.contact.png`）を出力 |
| `pxgraph render <file> --show-proxy` | D1 `draw.proxyRig` の 8 方向ターンテーブル＆矛盾ヒートマップ診断シート（`*.proxy.contact.png`）を出力 |
| `pxgraph render <file> --show-fracture` | D2 `vfx.fractureEngrave` の破片 ID マップ＆5 段階進行シート（`*.fracture.contact.png`）を出力 |
| `pxgraph render <file> --show-dialogue` | E5 `draw.dialogue` の台詞・誤読ガード・多言語確認シート（`*.dialogue.contact.png` / `*.dialogue.json`）を出力 |
| `pxgraph redline <file> [--verify] [--apply <id>] [--reject 1,3] [--out <dir>]` | E1 `pixel.patch` 差分の 3 層出自逆追跡・上流優先赤入れ提案・6 境界確認シート・回帰ピン検証・CST 書戻しを実行 |
| `pxgraph harmony <file> [--preset <name>] [--clip <name>] [--stress] [--out <dir>]` | E4 `harmony.presets` から合成前レイヤー多時刻再構成・特別作画・5 段階ティア判定・剥離復帰付き決め絵を書き出し |
| `pxgraph transitions <file> [--out <dir>] [--top 12] [--strict] [--json]` | R3 全クリップ中断遷移の跳躍コスト監査・比較シート・ハブ/スメアアトラス・ランタイム遷移マニフェストを出力 |
| `pxgraph render <file> --strict` | 警告が 1 件でもあれば終了コード 1 |
| `pxgraph render <file> --format aseprite-bin [--all-clips]` | 実レイヤー・タグ・パレット・クリップ別 FPS を保持したネイティブ `.aseprite` バイナリを書き出す（`import-aseprite` と 0px 往復） |
| `pxgraph render <file> --direction <down\|right\|up\|left>` / `--all-directions` | 4 方向 RPG キャラクターの向き別描画・4 方向比較シート・RPG ツクール実 4 方向 3×4 シートを出力 |
| `pxgraph render <file> --locale <lang>` / `--all-locales` / `--locale-file <json>` | `locales` / `@i18n.*` 多言語 UI グラフのロケール切替描画＆多言語比較シート（`*.locales.contact.png`）を出力 |
| `pxgraph critique <file> [--out <dir>] [--clip <name>] [--direction <dir>] [--json]` | AI 職人批評エンジン v3（時間軸ピクセルクロール・体積保存・モーションアーク・1x 4背景視認性・OKLCH 色相シフト診断＋`*.critique.contact.png` 生成） |
| `pxgraph decompose <png> [--snap WxH\|auto] [--from-chara <hero.chara.json>] [--out <file>] [--preview <dir>] [--max-ramps N]` | 既存 PNG を輪郭/影分離＋`oklchRamp($colorN, ...)`＋楕円/矩形プリミティブ当てはめ済みのパラメトリック `*.px.json` へ構造化逆コンパイル＋3 面比較シート生成 |
| `pxgraph import-ref <nb3.png> [-o <file.px.json>] [--size 32x32\|auto] [--colors 16] [--selout] [--clean-jaggies] [--tileable] [--from-chara <hero.chara.json>] [--hd2d\|--no-hd2d]` | Nano Banana 3 コンセプト/プロップ/タイル PNG をアスペクト比維持・余白トリミング・1px 選択的アウトライン・ジャギー整理・姉妹 `charagraph` パレット統一・HD-2D 自動法線付きの編集可能 `*.px.json` へ変換 |
| `pxgraph ingest <png\|dir...> [--size WxH] [--grid CxR] [--stabilize foot] [--from-chara <hero.chara.json>] [--selout] [--clean-jaggies] [--tileable] [--layers] [--scene] [-o <file.px.json>]` | 高解像度 AI 画像・スプライトシート・分解レイヤー群を自動グリッド検出（ミクセル除去）・足元安定化・OKLCH パレットロック・HD-2D 自動法線付きの決定的 `*.px.json` へコンパイル（別名 `pixelize`） |
| `pxgraph prompt <subject\|file.px.json> [--size WxH] [--frames N] [--palette <preset>] [--from-chara <hero.chara.json>] [--out <dir>]` | Nano Banana 3 向け厳密 HEX パレット（`charagraph` パレット統一対応）＆参照シート付きプロンプトパックを生成 |
| `pxgraph recolor <file> [--palette <name> \| --from-chara <hero.chara.json>] [--out <file> \| --write]` | 組み込みパレットまたは姉妹 `charagraph` の OKLCH `AnimeRamp` パレットへ CST 最小差分でリカラー |
| `pxgraph font <3x5\|5x7\|8x8\|jp7> --out <dir> [--format bmfont,godot,unity,web] [--outline #181425]` | 内蔵ピクセルフォント（日本語かな＋RPG アイコン含む）から BMFont `.fnt` / Godot 4 / Unity `.png.meta` / Web JSON＋標本シートを 0 バイト決定的に書き出す |
| `pxgraph export-rom <file> --target nes\|gb\|snes\|gba\|pico8\|playdate\|all --out <dir>` | レトロ実機 ROM バイナリ（`.chr` / `.2bpp` / `.4bpp`+BGR555 `.pal` / `.p8` / Playdate 1-bit）と実バイナリ逆デコード比較シートを出力 |
| `pxgraph dev <dir\|file> [--port 4174]` | `127.0.0.1` Live HMR 開発サーバー（SSE `/__px_hmr`・`@pxgraph/runtime` `PxHotReload` 連携）を起動 |
| `pxgraph playground <files...> --out <file.html>` | CPU レンダラ内蔵・外部通信ゼロの単一 HTML オフライン静的プレイグラウンドを生成 |
| `pxgraph motions` | 共通モーションライブラリ 9 種（`idle_breathe` / `walk_rpg4` / `run_dash` / `slash_combo3` / `cast_spell` / `hurt` / `death` / `walk_4dir` / `attack_4dir`）を一覧 |
| `pxgraph wardrobe <files...> --out <dir> [--directions] [--format unity]` | 継承キャラ職種×クリップ・4 方向マトリクス確認シート＆Unity `SpriteLibraryAsset` を一括生成 |
| `pxgraph compose <scene.px.json> [--out <dir>] [--time-of-day] [--audit-value] [--audit-macro] [--palette-lock <name>] [--export-tiled\|--export-ldtk]` | 宣言的 2D シーン v4（47 枚オートタイル自動解決＋HD-2D 4ch/LUT 照明＋`valueDirector` バリュー予算＆Detail-LOD＋`macroBrush`/`arrivalWaves` 大筆到達ウェーブ＋`couplings[]` 接点作画＋前景パララックス・フレーミング層 `foreground`＋ゴッドレイ＋天空稲妻＋足元コンタクト AO 影＋カメラ振動＋色収差＋水面反射＋天候＆`weather.interactWithDialogue` 台詞雨粒飛沫＋パレットロック＋Tiled/LDtk 往復）を合成 |
| `pxgraph optimize-tiles <file> [--hardware gb\|nes\|snes\|gba] [--out <dir>] [--strict]` | 実機レトロ制約チェック＋4 方向反転不変 VRAM タイル圧縮（最小 VRAM PNG・タイルマップ JSON・C ヘッダ `.vram.h`・違反ヒートマップ） |
| `pxgraph ci-diff <beforeDir> <afterDir> \| --base <git-ref> [--out <dir>] [--md <file>] [--strict]` | Git PR 向け複数アセット視覚差分ボード PNG・PR コメント Markdown・リグレッション検出 |
| `pxgraph check-world <dir> [--out <dir>] [--style <file>]` | フォルダ横断で光源・輪郭・共有スタイル一貫性を検査し、1:1 実寸比並べ比較シートを生成 |
| `pxgraph trace <png> [--out <file>] [--frames N]` | 既存 PNG / 横並びストリップを編集可能な `*.px.json` へ逆変換 |
| `pxgraph import-aseprite <file.aseprite> [--out <file>]` | `.aseprite` バイナリ（レイヤー合成・パレット・フレーム・タグ→`clips`）を `*.px.json` へ取り込む |
| `pxgraph rpgmaker-tiles` | RPG ツクール MZ 48px タイルセット（A1〜A5/B〜E）・`blob47`/`wall16` 変換・継ぎ目シミュレーション・`data/Tilesets.json` 通行フラグ生成＆`--patch-mz-project` 非破壊パッチ |
| `pxgraph rpgmaker-chars` | 最大 8 体の 4 方向キャラまたは `!` オブジェクト（`step4` 宝箱/扉含む）を MZ 12×8 シートへ結合 |
| `pxgraph rpgmaker-icons` | `img/system/IconSet.png`（16 列固定・既定 32px・index 0 透過保護・`--base` 非破壊追記）へパッキング |
| `pxgraph rpgmaker-faces` | `img/faces/`（4×2 = 576×288 @ 144px）へ表情クリップ/バリアント展開付きでパッキング |
| `pxgraph rpgmaker-window` | `img/system/Window.png`（192×192・6 テーマまたは `draw.nineSlice` 直接変換・WCAG コントラスト検査）を生成 |
| `pxgraph rpgmaker-sv-actor` | `img/sv_actors/`（9×6 列優先・18 モーション × 3 コマ・自動クリップ割当＆補完）を生成 |
| `pxgraph rpgmaker-weapons` | `img/system/Weapons1~3.png`（576×384・96×64 セル・3 コマ × 12 武器/ページ自動分割）を生成 |
| `pxgraph rpgmaker-states` / `rpgmaker-balloon` | `img/system/States.png`（8 列 × N 行 @ 96px） / `Balloon.png`（8 列 × N 行 @ 48px）を生成・`--base` 非破壊追記 |
| `pxgraph rpgmaker-enemies` | `img/enemies/`・`img/sv_enemies/` 敵キャラ（余白トリム・厳密整数拡大・足元影・SV 反転・共通ベースライン確認シート）を生成 |
| `pxgraph rpgmaker-battleback` | `img/battlebacks1/2/`（既定 1000×740・816×624 安全枠付き、`*.px.json` ＆ `*.scene.px.json` 両対応）を生成 |
| `pxgraph lint <file>` / `clean <file> [--write]` | 静的品質・構造リント（未使用ノード・部品抽出候補等）および安全自動掃除（CST 最小差分） |
| `pxgraph part list\|import\|extract` | 再利用部品（`parts`）の一覧・取込・部分グラフの CST 部品抽出（`--nodes` / `--auto`、0px 等価検証付き） |
| `pxgraph compare <files...>` / `evolve <file>` | 複数グラフ/バリアントの並列比較シート生成・シード決定的パラメータ変異探索 |
| `pxgraph build [--no-cache\|--clean-cache]` | `pxgraph.config.json` の一括ビルド（SHA-256 増分キャッシュ `.pxgraph-cache.json` 付き） |
| `pxgraph editor <file\|dir>` | ローカル GUI エディタ v4（調整・グラフ・並置 1:1・シーン［エンティティ/オートタイル塗り/光源ドラッグ］・取込スタジオ・全 16 形式マルチエンジン書き出し） |
| `pxgraph mcp` | ネイティブ Stdio MCP サーバー v5（全 33 ツール: 既存 20 ツール＋RPG ツクール MZ 7 ツール＋`px_compare` / `px_lint` / `px_evolve` / `px_transitions` / `px_redline` / `px_harmony`＋3 リソース） |

`render` が出す確認画像（**必ず両方 Read で開いて見る**）:
- `<名前>.contact.png`（暗背景）
- `<名前>.contact.light.png`（明背景）

---

## 制作手順

1. **語彙を確認する**: `pxgraph nodes` を実行し、使うノードは `pxgraph nodes <type>...` で詳細を読む。パラメータ名を記憶で書かない。
2. **形式を確認する**: `format.md` を読む。
3. **近いレシピを参考にする**: `recipes/` の構造を確認する（直接丸ごとコピーせず、題材に合わせて設計する）。
4. **最小構成から書く**: `pxgraph new` でテンプレートを作るか新規作成し、まずは「主役シルエット＋基本ランプ＋`pixel.shade`＋`pixel.outline`」の小さいグラフから始める。
5. **検証する**: `pxgraph validate <file>`。エラー・警告には修正方法が付く。
6. **描画して見る**: `pxgraph render <file>` を実行し、暗・明の両確認シートを画像として開く。
7. **言葉にして修正する**: 画像から読み取った問題（例: 「1x で柄が短剣に見える」「3×3 で斜め縞が出る」「F4 で影と体がくっつく」）を 1〜2 行で言葉にしてから、修正する箇所を 1〜3 点に絞って修正し、6 へ戻る。
8. **仕上げを確認する**: 末尾の「納品前チェック」を 1 つずつ確認し、`--set` で色やサイズ変更に追従するかも確認する。

描画は **1 回 25〜70ms** です。考え込むより描いて確認する方が圧倒的に速く正確です。
直しても改善しないことが 2 回続いたら、小手先のパッチではなく**シルエット形状やノード構成そのもの**を見直します。

---

## 確認シートの見方

1. **`SILHOUETTE`（シルエット）**: 単色シルエットだけで何の題材か一瞬で読めるか？ 左右対称やプロポーション、アニメの体積保存・跳躍放物線・接地影の分離を最初に見る。
2. **`1X` / `1X STRIP` / `1X 3X3`（実寸）**: ゲーム画面上の実際の大きさで、目・口・輝き・刃と鍔の境界が潰れず意図どおりに読めるか？ 拡大図で綺麗でも 1x で「口が鼻に見える」「模様がうるさい」ことは多い。
3. **`Nx` 拡大（暗背景 & 明背景）**: 暗背景で影側が沈みすぎて消えていないか、明背景で輪郭が黒浮き・ハイライトが白飛びしていないか確認する。
4. **`GRID`（座標グリッド）**: 1px 単位の位置ズレ・欠け・接触を座標 `(x, y)` で正確に特定し、元図形や `pixel.patch` を修正する。
5. **`3X3 TILE`（タイル素材）**: 継ぎ目だけでなく、斜め縞・黒穴の連結・意図しない顔状の反復パターン（パレイドリア）が出ていないか確認する。
6. **`PALETTE` 帯と統計**: 色数が膨れすぎていないか、ほぼ同色の重複がないか、`orphans` / `doubles` / `edge` / `タイル継ぎ目` / `ループ継ぎ目` を確認する。

---

## ドット絵の組み方（定石）

基本パイプラインは次の 4 段階です:

```text
パーツ造形 (draw.* / pattern.* / xform.*)
  → 合成 (composite.layers)
  → 統一ライティング (pixel.shade [+ pixel.inline / pixel.aa])
  → 輪郭・影・1px仕上げ (pixel.outline → pixel.dropShadow → pixel.patch)
```

### 1. パレットとランプ（最重要）
- **色数を絞る**: 16×16 アイコン・タイルは **5〜14 色**、24×24 キャラは **8〜18 色** を目安にする。
- **ランプ指定画素 vs 明示色画素**:
  - `draw.*` / `pattern.*` に `ramp: "@steel"` を指定すると、その画素は `pixel.shade` で統一光源（`light: [-1, -1]`）に沿ってランプ内から自動陰影される。
  - `color: "@ink"` や `color: "#ffffff"` のように `ramp` なしで描いた画素（目・ハイライト・目地・ベルト等）は **`pixel.shade` で一切上書きされず保護される**。
- **`ramp()` の暗部調整**: `ramp($color, 4)` で最暗色が暗すぎて暗背景に沈むときは、第 5・第 6 引数で明度レンジを指定する（例: `"ramp($bodyColor, 4, 16, -16, 0.22, 0.85)"`）か、色式配列で 4 色を組む。
- **色相シフトの原則**: 影側は青紫方向、明部は黄方向へ 10〜20° 寄せると濁らず締まる。

### 2. シルエットとパーツ造形
- **偶数サイズ対称**: `draw.ellipse` / `draw.rect` は `[x, y, w, h]` 指定なので偶数幅でも中央ズレしない。スライムやしずく型は `draw.ellipse` の `taperTop`（0.3〜0.5）と `flatBottom`（0.2〜0.35）で 1 ノード生成できる。
- **対称コピー**: 盾・正面キャラ・斜め剣は半分だけ描いて `xform.mirror`（`axis: "x"` や斜め剣用 `"diag2"`）を使う。
- **細部スタンプ**: 目・口・鍵穴・紋章は `draw.grid` で 1px 単位に配置する。`visible`（`keys` 対応）を使えば「通常目」「閉じ目」「開口」のコマ別切替も簡潔に書ける。
- **凹凸バンプ**: 石や草の質感は `pattern.noise` を `composite.layers` の `mode: "heightAdd"` で合成してから `pixel.shade` を通すと、ベースの色・ランプを保ったまま表面に凹凸が乗る。

### 3. 輪郭と 1px 仕上げ
- **選択的アウトライン（sel-out）**: `pixel.outline` は `mode: "selective"`, `connectivity: 4` が基本。色数を抑えたいときは **`snapToPalette: true`** を付ける。剣先などの 45° 尖端を補完したいときは `tipCorners: true` を使う。
- **端切れ（`W_CLIPPED`）対策**: 非タイル素材で 1px 余白を保ちたい場合、本体を `[1..w-2, 1..h-2]` よりさらに 1px 内側（`outside` 輪郭が `1..w-2` に収まる範囲）へ配置するか、`placement: "inside"` を使う。
- **接地影**: キャラの足元影は `pixel.dropShadow`（`mode: "ground"`）を使う。キャラの浮上に合わせて影が自動縮小し、`W_SEMI_ALPHA` や `W_DOUBLE_OUTLINE` の誤警告も出ない。
- **最終 1px 補正**: ハイライトの白点 1〜2px や輪郭の微調整は `pixel.patch` で行う（`GRID` で座標を読み取って指定する）。ただし形状パラメータに追従しなくなるため、`pixel.patch` は最小限にとどめる。

### 4. アニメーションのコツ
- **中間変数 `vars` を活用する**: 複数パーツ（体・目・頬・ハイライト・腕）が連動する動き（跳躍 `lift`、歩行 `bob`/`stepL`/`stepR`）はトップレベルの `vars` に切り出し、各ノードから `"$bob"` 等で参照する。
- **整数スナップと離散コマ**: ドット絵の 4〜8 コマアニメは `step` イージングの `keys` や `round(...)` 式で明快にコマを決めるとブレない。
- **体積保存の弾み**: 静止絵やキャラ全体に弾みを付けるときは `xform.squash` が 1 ノードで効く。武器振り回転は `xform.rotsprite`＋`pixel.cleanup` を使う。
- **確認用 GIF も同時出力**: `output.sheet` に加えて `output.gif`（`scale: 4`）を同じ `in` へつなぐと動きも即確認できる。

### 5. シームレスタイル（`canvas.tile: true`）のコツ
- `pattern.brick` / `pattern.wood` / `pattern.foliage` / `pattern.noise`（`tile: true`）や `draw.rect`（`wrap: true`）を使う。
- **境界色差（`W_TILE_SEAM`）の罠**: 模様自体は周期的でも、暗目地が `y=15`・最明ベベルが `y=0` に重なると `W_TILE_SEAM` が跳ねる。`offset: [2, 2]` のように 1〜2px ずらして境界を石や板の中央へ通すと自然に馴染む。
- 16×16 タイルでは、目立つアクセント（花・濃い暗点・欠け）を偏らせると 3×3 でグリッド縞や顔模様になる。必ず **`3X3 TILE` と `1X 3X3`** を目で確認する。

### 6. 既存ドット絵の加工（`image.load`）
- `image.load` の `file` はグラフファイルからの相対パス。スプライトシートは `cellCols`/`cellRows` と `cell: "frame"` でコマ再生できる。
- `pixel.paletteSwap`（`map` / `toRamp` / `hueShift` / `flash`）＋`pixel.outline`＋`xform.squash` / `xform.rotsprite` を組み合わせると、色違い敵・被弾点滅・揺れ・回転アニメを元絵を壊さず量産できる。
- 読み込み元 PNG に意図的な半透明影が含まれる場合は `canvas.allowSemiAlpha: true` を設定する。

---

## レシピ一覧（`recipes/`）

| レシピ | 種類 | サイズ | 主な技法 |
|---|---|---|---|
| `sword.px.json` | 武器アイコン | 16×16, 1F | 斜め刃（`ridge`）・`draw.grid` 鍔・`selective` 輪郭・光沢パッチ |
| `potion.px.json` | アイテムアイコン | 16×16, 1F | `draw.ellipse`（`dome`）・多素材ランプ（液/ガラス/コルク） |
| `chest.px.json` | プロップ | 16×16, 1F | `pattern.wood` のマスク合成・金帯・鍵穴・`snapToPalette` |
| `slime.px.json` | モンスターアニメ | 24×24, 6F | `vars`・`taperTop`/`flatBottom` 楕円・`visible` 表情切替・`pixel.dropShadow`・GIF |
| `hero.px.json` | 人型歩行アニメ | 24×24, 4F | `vars`・`draw.capsule` 手足・接地影・GIF |
| `brick-wall.px.json` | シームレス壁タイル | 16×16, tile | 3 段石積み・`subtract` 角欠け・菱形スタッガー・10 色パレット |
| `grass-tile.px.json` | シームレス地面タイル | 16×16, tile | `pattern.foliage`・`pattern.noise` の `heightAdd` バンプ・5 色パレット |

---

## よくある失敗と修正方法

| 症状 | 原因と修正方法 |
|---|---|
| 暗背景でパーツの影側が消える | `ramp()` 最暗色が低すぎる → `ramp(c, 4, 15, -15, 0.22, 0.84)` のように第 5 引数 `darkL` を上げるか色式配列で調整 |
| 白・淡色キャラに `ramp()` を使うと影が原色っぽく濃くなる | 高明度淡色は HSL 彩度増幅が強く効く → `mix(darken(...), #474d82, 0.35)` のような 4 色配列で淡い影を作る |
| 1〜2px の細い金属軸が白と暗茶に 2 極化する | 外縁の高さ勾配が強すぎる → `pixel.shade` の `strength` を `0.45〜0.6` へ下げ、`castShadow: false` にする |
| `maxHeight` で重ねた影側の腕・裾だけ白く光る | 独立 `dome` が左上光を拾う → 影側パーツの `height` を光源側より段階的に下げる（例: 200 → 145） |
| 16×16 なのに 20 色以上に増える | `pixel.outline` の `selective` が新色を増殖させている → 多ランプ時は `snapToPalette: true` を付ける（単一ランプなら `false` でも自然な 2〜3 色増で収まる） |
| 3×3 タイルで横縞・斜め縞・顔模様が出る | 周期が規則的すぎる／高コントラスト点が孤立している → スタッガー配置を見直し、目立つ暗点を周囲トーンへ近づける |
| キャラと影が接触して台座に見える | 空中フレームの浮上量が 1px 足りない → `lift` を 1px 上げて `SILHOUETTE` で隙間を確認 |
| `E_EXPR` で引用符エラーが出る | 色式内で `#rrggbb` を `"..."` で囲んでいる → `mix($c, #ffffff, 0.2)` のように引用符なしで書く |
| `--set` で別色相へ変えると明暗差が潰れる | 特定色相向けに組んだ `darken(hue(...))` は別色相で知覚輝度が偏りやすい → 色替え前提のランプは `ramp($c, count, sh, lh, darkL, lightL)` を使う |

---

## 納品前チェック

- [ ] `pxgraph validate <file>` がエラー 0・警告 0 で通る
- [ ] `pxgraph render <file>` の暗背景・明背景の両確認シートを Read で確認した
- [ ] 1x 実寸とシルエットだけで説明なしに題材が分かる
- [ ] タイル素材なら `3X3 TILE` で継ぎ目・縞・不自然な反復がない
- [ ] 意図しない警告（`W_CLIPPED`, `W_ORPHAN_PIXEL`, `W_DOUBLE_OUTLINE`, `W_SEMI_ALPHA`, `W_TILE_SEAM`, `W_LOOP_SEAM`）がない
- [ ] 主要な色・サイズ等は `params` と `palette` に出ており、`--set` で色変更しても破綻しない


---

## Phase 3 の量産・品質コマンド

- **マルチクリップ・バリアント・比較**: `pxgraph render <file> --all-clips` / `--all-variants` / `--sweep <k>=v1,v2,...`
- **共通部品の再利用**: `pxgraph part list` → `pxgraph part import <file> <partName>`
- **オートタイル & 9-slice**: `recipes/grass-autotile.px.json`（47 枚ブロブ）、`recipes/ui-panel.px.json`（9-slice UI）、`recipes/knight-clips.px.json`（6 クリップ＋4 バリアント＋法線マップ）を参考にする
- **品質採点・解析・自動修正・リカラー・一括監査**:
  - `pxgraph score <file>`（0〜100 点・S〜D ランクと改善ヒント）
  - `pxgraph analyze <image.png>`（既存 PNG から色分布と推奨 `palette` を抽出）
  - `pxgraph recolor <file> --palette pico8|sweetie16|gameboy|endesga32|nes|apollo`
  - `pxgraph fix <file> [--prune-unused] [--write]`
  - `pxgraph audit <dir> [--strict]`


---

## Phase 4 のゲーム連携・プリセットコマンド

- **プリセット利用**:
  - `pxgraph presets list [--category item|char|tile|ui]`
  - `pxgraph presets copy <name> <dest.px.json>`
- **ゲームエンジン別書き出し**:
  - `pxgraph render <file> [--all-clips] --format godot|texturepacker|aseprite|sheet [--manifest <file>] [--codegen ts|gd] [--watch]`
  - Godot 4 出力は `SpriteFrames (.tres)` に加えて、タイル／オートタイル時は `terrains_peering_bit` 付きの `TileSet (.tileset.tres)` を自動生成し、法線マップあり時は `CanvasTexture`＋`texture_filter = 1` でペアリングする。
- **メガアトラス化（重複フレーム排除・法線同期）**:
  - `pxgraph pack <dir> --out <outDir> --name <atlas> --format texturepacker --dedupe --all-clips --padding 1 --manifest <file> --codegen ts`
- **設定ファイル一括ビルド & 監視**:
  - `pxgraph build [pxgraph.config.json] [--target <name>] [--strict] [--watch]`
- **自己完結オフライン HTML ギャラリー & インタラクティブタイル確認**:
  - `pxgraph preview <dir> --out <gallery.html> [--title <text>]`


---

## Phase 5 の質感・有機造形・大型スプライト技法

- **材質＆立体感シェーディング（`pixel.shade`）**:
  - 金属・宝石・布には `material: "metal" | "gem" | "cloth"` と `specular` を使い分ける。
  - 32×32〜64×64 の多パーツ素材や自然岩・大樹では `ao: 0.4〜0.6`, `aoRadius: 2` で接合部・凹みを締め、`rimStrength: 0.35〜0.7`（既定 `rimSilhouetteOnly: true`, `rimSnapToPalette: true`）で暗背景に映える逆光リムを入れる。
- **半透明ゼロのドット発光（`pixel.glow`）**:
  - ルーン・目・炎核だけを `mask` 入力で指定し、`mode: "dither"`, `ramp: "@magic"`, `snapToPalette: true`, `cleanOrphans: true` で半透明ゼロ・孤立ゼロの美しい発光ハローと照り返しを描く。
- **有機造形＆自然パターン（32×32〜64×64）**:
  - 翼・マント・角・尻尾・大型シルエット: `draw.path`（閉曲線は凹形状でも正確な内側距離場ドームを生成）
  - 体幹・炎・雲・岩塊: `draw.metaball`（滑らかな距離場融合＋連続 3D 表面高さ）
  - 斬撃弧・三日月・リング: `draw.arc`（`taperStart`/`taperEnd`）
  - 鱗・鎖帷子・布・瓦: `pattern.weave`（`composite.layers` の `mode: "heightAdd"` で体表バンプにも重ねられる）
  - 自然岩・石畳: `pattern.stone`（シームレスボロノイ＋石別 `layerId` で自動 AO）
  - 樹木プロップ: `draw.tree`（根張り・樹皮筋・多層葉房）
  - パレットディザグラデーション: `draw.gradient`（翼膜や空へ `mask` 合成して使う）
- **明度グループ確認**: `pxgraph render <file> --show-value` で確認シートに `VALUE` グレースケールパネルを追加し、明部・中明度・暗部のまとまりを確認する。

---

## Phase 6 の動き・揺れ・ピクセル VFX・親子リグ技法

- **揺れものシームレスループ（`xform.wave`）**: マント・旗・髪・草を `anchor: "left" | "right" | "top" | "bottom"` で付け根を固定しつつ位相遅れ波で揺らす。`rampId` / `heightMap` を保持するため、`xform.wave` の後に `pixel.shade` を通すと波のうねりに沿って陰影も自然に追従する。
- **サブピクセル微振動（`xform.subpixel`）**: 待機呼吸や紋章のわずかな揺らぎを `dy: "sin(t * TAU) * 0.45"` のように端数指定し、半透明ゼロ・パレット厳守のままエッジの明度段を 1 段動かして滑らかな 0.5px 運動を表現する。
- **アクション斬撃スミア＆マルチフレーム残像（`vfx.smear` + `vfx.afterimage`）**:
  - 回転させた武器へ `vfx.smear`（`mode: "arc"`, `angle: "$smearSweep"`, `ditherTail: true`）を掛け、攻撃フレームだけ大きな円弧軌跡を描く。
  - `vfx.afterimage` は過去フレームを `inputAtFrame` で取得し、`offsetPerStep: [-3, 0]` と `wrapLoop: "auto"` でループアニメの先頭フレームにも滑らかに残像をつなげる。
- **完全ループ炎＆パーティクル（`vfx.flame` + `vfx.particles`）**:
  - `vfx.flame` は周期三角関数のみで炎の舌と 2px 火の粉を生成するためループ継ぎ目が最小。`pixel.glow` と併用する場合は炎の多段温度グラデーションを保てるよう `innerBoost: 0` にする。
  - `vfx.particles` は `burst` / `rise` / `rain` / `snow` / `orbit` / `sparkle` の 6 プリセット × `dot` / `plus` / `diamond` / `streak` / `puff` の 5 形状。色相シフト付きランプは `ramp($fireColor, 4)` のように自動色相シフトを使うとオレンジ炎・青炎・紫炎・緑炎の全バリアントが濁らず美しく展開する。
- **親子ボーンリグ（`rig`）**: `root -> torso -> head / handR` のように親子オフセットを定義し、`composite.layers` の `"bone": "handR"` や式中の `$rig_handR_x` でパーツを連動させる。6 コマのループアニメでは `t = f / 6`（`0, 0.16, 0.33, 0.50, 0.66, 0.83`）に合わせて `keys` の時刻を切ると全コマ狙い通りのポーズになる。

---

## Phase 7 の世界観・環境・アートディレクション技法

- **崖付き＆2 地形ブレンドオートタイル（`pattern.autotile`）**: `cliffHeight: 4〜6`, `cliffRamp: "@cliff"`, `blendMode: "shore" | "dither"`, `underRamp: "@water"` を指定すると、47 枚ブロブ全体の南側崖＋波打ち際/砂浜ブレンドを 1 ノードで生成できる。
- **2:1 アイソメトリック（`draw.isoBox` / `pattern.isoTile`）**: `pattern.isoTile`（`mode: "single"` で浮島スラブ、`mode: "grid"` で戦場タイル床）の上へ `draw.isoBox` を積み上げると、ジャギーゼロの 2:1 階段構造と正確な 2D 法線マップが自動生成される。
- **ピクセル文字（`draw.text`）**: 内蔵 `3x5` / `5x7` / `8x8` フォント＋`ramp` 縦グラデ＋`outlineColor`＋`waveAmp` で看板・ダメージ数字・UI 見出しを描ける。
- **共有スタイル＆時代別ルック**: `"style": "./pxgraph.style.json"` でマスターパレットと `defaults.shade` / `defaults.outline` を複数素材間で統一し、`pixel.look` ノードまたは `pxgraph render <file> --look fc|gb|snes|hd2d` / `--all-looks` で世代別アートディレクションを即時検証できる。
- **視差スクロール多層背景（`parallax`）**: トップレベル `"parallax": [{ "node": "layerSky", "name": "sky", "speed": 0.08 }, ...]` を宣言すると `render` が層別 PNG・マニフェスト・層一覧確認シートを書き出し、`pxgraph preview` の **パララックス実演タブ** および **2Dライトのプレビュー** でそのまま実機検証できる。

---

## Phase 8〜10 の AI 協業・HD-2D・モジュラー量産・エンジン＆姉妹ツール連携

- **ネイティブ MCP サーバー**: `pxgraph mcp`（Stdio JSON-RPC 2.0）。確認シート PNG をインライン返却する `px_render` や `px_check_world` を含む 7 ツール＋3 リソースを提供。
- **プロジェクト横断世界観チェック & 逆取り込み**:
  - `pxgraph check-world <dir> [--out <dir>]` で 1:1 実寸スケール比較シート（`world-lineup.contact.png`）＋光源/輪郭/スタイル統一性レポートを生成。
  - `pxgraph trace <png>` / `pxgraph import-aseprite <file.aseprite>` で既存ドット絵や Aseprite バイナリを編集可能な `*.px.json` へ変換。
- **モジュラー着せ替え・ソケット・HD-2D 3 チャンネル（Phase 9）**:
  - `rig` v2（`angle` / `pivot` / `ik` / `spring`）、トップレベル `slots`（`--split-slots`）、`sockets` / `hitboxes`（`*.sockets.json`・`--show-sockets`）、`output.sheet` の `normal` / `emissive` / `specular` 同期出力に対応。
  - 新規 6 ノード: `xform.shear`、`pixel.reflect`、`vfx.waterfall`、`draw.ribbon`、`draw.crystal`、`draw.roof`（全 58 ノード）。
- **姉妹ツール `fxgraph` 連携 & Unity / RPG ツクール書き出し（Phase 10）**:
  - `pxgraph import-fx <file.fx.json|sheet.png> [--size 32x32] [--frames 6] [--style pxgraph.style.json] [--dither bayer4] [--out <file.px.json>]` — `fxgraph` の高解像度 VFX を半透明ゼロ・秩序ディザ・HD-2D Emissive 付き `*.px.json` へピクセル化取り込み。
  - `pxgraph sync-tokens <pxgraph.style.json> [--export tokens.json] [--to-fx target.fx.json] [--from-fx src.fx.json] [--map k=token,...] [--write]` — `pxgraph.style.json` と `fxgraph` 間の CST 最小差分双方向カラートークン同期。
  - `--format unity --codegen cs`（Unity URP 2D 決定的 `.meta` YAML＋Secondary Textures＋`PxCatalog.cs`）および `--format rpgmaker`（RPG ツクール MZ/MV `$*.png` 3×4 歩行シート＋`.rpgmaker.json`）。
- **職人品質のピクセル表現 v3（Phase 11・全 68 ノード）**:
  - **OKLCH 知覚均等ランプ**: 肌・黄・青が影で濁らない `oklchRamp($color, 4[, shadowHue, lightHue, darkL, lightL])`（例: 肌は `darkL: 0.64` で柔らかな桃色影）。
  - **色覚多様性＆コントラスト検証**: `pxgraph render <file> --check-a11y` で P/D/T 型シミュレーション＋明度グレースケール確認シート（`*.a11y.contact.png`）と WCAG 対比比を出力。
  - **クラスター塗り＆実投影影**: `pixel.clusterShade` で 1〜2px 細粒陰影とバンディングを面へ統合、`pixel.castShadow` で高さマップ連動の斜光投影影＆レイキャスト自己影を生成。
  - **高度環境 VFX**: `vfx.lightning`（分岐稲妻）、`vfx.smoke`（セル調雲煙）、`vfx.ripple`（楕円波紋＆しぶき）、`pixel.caustics`（シームレス水底コースティクス）、`vfx.godray`（秩序ディザ斜め光条）。
  - **日本語ドット文字 & RPG UI**: `draw.text` の `font: "jp7"` でひらがな・カタカナ・濁音/半濁音＋`{heart}/{sword}/{shield}/{coin}/{star}/{gem}` を描画し、`draw.progressBar` / `draw.iconFrame` / `draw.cursor` で完成度高い RPG ステータス HUD やポートレート額縁を組める。
- **ワールド＆キャラ量産基盤（Phase 12）**:
  - **グラフ継承（`extends`）**: `"extends": "./hero-base.px.json"` で素体・リグ・クリップ・ソケット・ヒットボックスを継承し、色（`params` 短縮上書き）・装備ノード（部分マージや `null` 削除）だけ差し替えて別職業キャラを 60〜70 行で量産できる。
  - **共通モーションライブラリ（`motion` / `pxgraph motions`）**: `idle_breathe` / `walk_rpg4` / `run_dash` / `slash_combo3` / `cast_spell` / `hurt` / `death` の 7 種をトップレベルまたは `clips.<name>.motion` に指定し、標準ボーンと `$motion_bob`/`$motion_stride`/`$motion_swing`/`$motion_cast` を連動させる。
  - **着せ替えマトリクス量産（`pxgraph wardrobe`）**: 複数継承キャラの職種×クリップや単体モジュラーキャラのバリアント×スロット構成を一括描画し、確認シート・統合シート・Unity `SpriteLibraryAsset`（`--format unity`）を出力する。
  - **宣言的 2D シーン合成（`*.scene.px.json` / `pxgraph compose`）**: パララックス・ASCII 47 枚オートタイル・Y ソート移動エンティティ・HD-2D 4 チャンネル照明（`--time-of-day`）・HUD を 1 枚の完成画面 PNG / カットシーン GIF へ合成し、Tiled（`.tmj`）および LDtk（`.ldtk`）と双方向連携できる。
- **表現力マスター拡張 II — Aseprite 級ブレンド・光学ブルーム・指向性リムライト（Phase 21・全 84 ノード）**:
  - **`composite.layers` v2**: `multiply` / `screen` / `add` / `overlay` / `softLight` / `clip`（下層不透明シルエット厳密クリッピング）に加え、レイヤー別 `opacity`（アニメ可能）・`dither: "blueNoise"`（半透明ゼロ透過）・`snapToPalette` で紋様・影のせ・透過光・発光エネルギーを自在に重ねられる（`recipes/neon-cyber-blade.px.json` / `recipes/stained-relic-lantern.px.json`）。
  - **`pixel.bloom`**: `source: "emissive" | "luma" | "both"` からガウスハロー＆4 芒スターグレア（`starLength`, `starAngle`）を単体グラフ内で放射。`snapToPalette: true` + `cleanOrphans: true` で色数と孤立ドットを抑えつつ HD-2D `emissiveMap` も伝搬する。
  - **`pixel.rimlight`**: 逆光方向 `light: [lx, ly]` に沿って外周 1〜2px へ鋭いリムライトを付与（`skipOutline`, `softenOutline`, `maskRamp`）。`pixel.bloom` の後段に 2 方向直列（例: シアン×マゼンタ、月光×ランタン）で置くと暗背景から鮮烈に立体分離する。
- **絵画的ピクセル造形・布ドレープ・多層連峰・有機ツタ（Phase 22・全 88 ノード）**:
  - **`draw.mountain`**: `alpine` / `craggy` / `mesa` / `volcanic` の 4 スタイル・多層連峰（`ridges`）・蛇行尾根による明暗分割・冠雪（`snowLine`）・横スクロール完全ループ・実 3D 法線出力（`recipes/alpine-vine-overlook.px.json`）。
  - **`draw.vine`**: `hanging`（2 点間カテナリー）・`climbing`（壁登り）・`drape`（複数垂下ツル）の 3 モードで孤立点ゼロの葉塊クラスター・花/発光蕾・ピン留め風揺れループを生成。
  - **`draw.drape`**: 2 点以上の `pins` 駆動で `cape` / `curtain` / `banner` / `scarf` の立体放射ひだと厳密 3D 法線（`normalOverride`）を生成し、`pixel.shade` v2（`velvet` / `cloth`）で名作級の布皺に仕上げる（`recipes/valkyrie-cape-portrait.px.json`）。
  - **`pixel.stylize`**: 2〜3px クラスター単位の手描き境界崩し（`edgeRoughness` / `toneBreakup`）と、`maskRamp` 限定の毛束ノッチ付き異方性光沢帯（`anisoSheen`・天使の輪・HD-2D `specularMap` 自動連動）を付与する。
- **聖堂建築・動的岸辺水景・樹木 v2（Phase 23・全 90 ノード）**:
  - **`draw.arch`**: `gothicArch`（2 中心尖頭アーチ＆要石）・`roseWindow`（放射鉛桟＆自発光ステンドグラス）・`pillar`（縦溝フルーティング石柱）・`battlement`（城壁狭間）・`fence`（槍先錬鉄柵）の 5 スタイルを解析 3D 法線付きで生成（`recipes/cathedral-rose-sanctum.px.json`）。
  - **`draw.water`**: `pond` / `topDown` / `side` の 3 モードで呼吸する岸辺白波フォーム帯・手描き水平ピクセル水紋＆きらめき・切り欠き蓮葉＆睡蓮・波法線・高 `specularMap` を完全ループ生成（`recipes/sakura-pond-shrine.px.json`）。
  - **`draw.tree` v2**: 既存 0 バイト互換を保ったまま、木漏れ日クラスター（`dapple`）・葉房ごとの位相差そよぎループ（`swayAmp`）・桜花/果実アクセント（`blossomColor`/`blossomDensity`/`blossomEmissive`）・3D 球塊法線（`writeNormal`）に対応。
- **魔法陣＆ビーム VFX・二次追従揺れ・サブピクセル v2・シーン Engine v3（Phase 24・全 93 ノード）**:
  - **`vfx.rune`**: `arcane` / `celestial` / `hex` / `seal` の 4 スタイル・外環/内環逆回転完全ループ・`squashY` 2.5D 接地パース・半透明ゼロ・HD-2D `emissiveMap` 発光（`recipes/arcane-summon-beam.px.json`）。
  - **`vfx.beam`**: `plasma` / `laser` / `arcane`（二重螺旋） / `lightning` の 4 スタイル・白熱コア・進行波ループ・発射元オーブ＆4 芒フレア・着弾バースト・`emissiveMap` 発光。
  - **`xform.sway`**: 4 辺ピン留め（`top`/`bottom`/`left`/`right`）＋`stiffness` しなり曲線＋`waveLag` 遅延波＋パーツ間フォロースルー位相差 `phase`（髪 `0.12`・マント `0.22` 等）で二次物理揺れを半透明ゼロ・全チャンネル＆`normalOverride` 保持のまま付与（`recipes/breathing-valkyrie-subpixel.px.json`）。
  - **`xform.subpixel` v2**: `mode: "lumaBand"`＋`preserveOutline: true` により外周輪郭をロックしたまま内部明度境界とシルエットを 0.25px 単位で滑らかに呼吸させる。
  - **シネマティック 2D シーン Engine v3**: `lighting.lights[]` の指向性スポットライト＆ボリューム光条（`angle`/`cone`/`softness`/`volumetric`）、内蔵 6 種シームレス天候＆雨天水面自動波紋（`weather`）、パララックス深度別フォグ（`atmosphere.parallaxFog`）、シーン全体 OKLCH グレーディング（`grade`）、四隅ビネット（`vignette`）を宣言的に合成できる（`examples/scenes/stormy-cathedral-harbor.scene.px.json`）。
- **キャラクター生命造形＆ポートレート表現（Phase 25・全 96 ノード）**:
  - **`draw.eye`**: `anime` / `pixel` / `fierce` / `serpent` / `glowing` × 7 感情（`neutral`/`happy`/`angry`/`sad`/`surprised`/`wink`/`closed`）・両目自動対称 `pair`・視線追跡 `lookDir`・頬紅・`emissiveMap` 自発光で生きた表情を 1 ノードで描く（`recipes/seraph-portrait-expressive.px.json`）。
  - **`draw.hair`**: `bangs` / `ponytail` / `twinTails` / `flowing` / `spiky` / `braid` の 6 スタイルを 3 段テーパー毛束＋連続接線 3D 円筒法線（`normalOverride`）＋風揺れループで造形し、`pixel.stylize` 異方性光沢帯と直結する。
  - **`draw.wing`**: `feathered`（多層天使・戦乙女羽根）/ `dragon`（鉤爪＆凹弧皮膜竜翼）/ `fairy`（玉虫シマー妖精翅）/ `mech`（エネルギー刃機械翼）を左右対称 `pair`・羽ばたき完全ループ・解析 3D 法線付きで生成（`recipes/crimson-dragon-wings.px.json`）。
- **紋様レリーフ × 2D 空間屈折 × 光学色収差・ホログラム（Phase 26・全 99 ノード）**:
  - **`pattern.ornament`**: `filigree` / `gothic` / `celtic` / `circuit` / `damask` / `runic` の 6 スタイル × 5 対称軸（`none`/`x`/`xy`/`radial4`/`radial8`）・SDF 立体ベベル `heightMap`・解析 3D 法線 `normalOverride`・外周額縁 `border`・HD-2D 自発光 `emissive` を 1 ノードで生成。`composite.layers` の `clip` や `heightAdd` と組んで盾・鎧・扉へ瞬時に彫刻できる（`recipes/baroque-aegis-filigree.px.json`）。
  - **`xform.displace`**: `heatHaze` / `shockwave` / `waterRefract` / `vortex` / `noiseWarp` / `map`（任意勾配マップ入力）を 3×3 多数決スーパーサンプリングで半透明ゼロ・新色ゼロ・全メタデータ＆`normalOverride` 完全保持のまま適用。
  - **`pixel.chromatic`**: `aberration`（方向 RGB 収差）/ `radial`（外周レンズ収差）/ `hologram`（リン光＆走査線明滅）/ `glitch`（水平ブロックずれ＆R/C フリンジ）を `preserveAlpha`・`snapToPalette`・10 種ディザ・`emissive` 連動で適用する（`recipes/cyber-holo-portal.px.json`）。
- **天球オーロラ × 岩崖・浮遊島 × 生態系ボタニカル（Phase 27・全 102 ノード・100 ノード突破）**:
  - **`draw.sky`**（100 番目ノード）: `starryNight` / `aurora` / `eclipse` / `sunset` / `nebula` の 5 スタイル・月齢 `moonPhase`・横シームレス `tile: true`・完全ループ極光＆星瞬き・HD-2D `emissiveMap` 自動出力（`recipes/aurora-floating-citadel.px.json`）。
  - **`draw.rock`**: `floatingIsland` / `cliff` / `boulder` / `stalactite` / `basalt` の 5 スタイルを鋭利切子面の解析 3D 法線 `normalOverride` と草/苔/雪天板 `capRamp` 付きで造形。
  - **`draw.flora`**: `grass` / `flowers` / `mushrooms` / `fern` / `reeds` / `coral` の 6 スタイルを孤立 1px ゼロ面クラスター・完全ループ風揺れ `swayAmp`・解析 3D 法線・`emissiveMap` 自発光で生成（`recipes/bioluminescent-mushroom-grove.px.json`）。
- **パワーアップ VFX × 4 段階立体爆発 × 軌道リボン × シーン Engine v4（Phase 28・全 105 ノード・Expressive Mastery III 完結）**:
  - **`vfx.aura`**: `kiFlame` / `barrier` / `sacred` / `shadow` / `electric` の 5 スタイルで被写体シルエット外周に密着するパワーアップオーラ・六角結界・Z 分離周回オーブ・前面薄皮ディザを半透明ゼロ＆`emissiveMap` 自動出力＋元キャラ `normalOverride` 完全保持で生成（`recipes/supernova-aura-paladin.px.json`）。
  - **`vfx.explosion`**: `fireball` / `plasma` / `holy` / `smokePlume` の 4 スタイルでアーケード 2D 級 4 段階立体爆発コレオグラフィ（閃光＋8 芒グレア＆衝撃波リング → 4 トーン立体火球＆飛散火花 → 陰影付き立ち昇る煙雲＆内燃赤熱 → 三日月状クラスター消散＆火の粉）を球面 3D 法線 `normalOverride`＆温度 `emissiveMap` 付きで生成（`recipes/arcade-pixel-explosion.px.json`）。
  - **`vfx.trail`**: `ribbon` / `comet` / `spark` / `ribbonArc` の 4 スタイルと `zHalf: "all" | "front" | "back"` で Catmull-Rom 軌道リボンや被写体周囲を 2.5D 楕円周回するエネルギー軌跡（先端 4 芒グレア＋秩序ディザ尾フェード＋`emissiveMap`）を生成。
  - **シネマティック 2D シーン Engine v4**: `foreground[]`（高視差シルエット前景フレーミング層）、`atmosphere.godrays`（水面反射連動のシーン横断ゴッドレイ）、`weather.lightning`（決定的ジグザグ天空稲妻＆環境光フラッシュ）、`lighting.contactShadows`（足元コンタクト AO 影）、`camera.shake`（決定的カメラ振動）、`chromatic`（シーン色収差）を 100% オプトイン（既存シーン 0 バイト互換）で宣言的に合成できる（`examples/scenes/aurora-sky-sanctum.scene.px.json`）。
- **Nano Banana 3 ハイブリッド基盤 × AI 画像整数ドット絵コンパイラ × HD-2D 自動法線（Phase 29・全 106 ノード・MCP v3 全 20 ツール）**:
  - **`image.load` v2**（`pixelize: true`, `targetSize`, `sampleMode`, `removeBg`, `paletteLock`, `maxColors`, `dither`, `cleanOrphans`, `stabilize`）: 高解像度 AI 生成画像やスプライトシートを非破壊でミクセル除去・背景透過浄化・OKLCH パレットロック・足元安定化しつつ後段ノードへ接続できる（`examples/hybrid-ai-knight-aura.px.json`）。
  - **`pixel.autoNormal`**（106 番目ノード）: `hybrid` / `inflated` / `bevel` / `luma` の 4 モードで厳密ユークリッド SDF 膨張＋明度マイクロ凹凸から HD-2D 3D 法線（`normalOverride`）と自動自発光（`emissiveMap`）・光沢（`specularMap`）を生成し、取り込みドット絵へ 2D 動的ライティング＆Scene Engine v4 照明を即座に乗せる。
  - **`pxgraph ingest` / `import-ref` / `prompt` / `--from-chara`**: Nano Banana 3 の透過 PNG・クロマキー・偽市松模様背景・マルチフレームシート・分解レイヤー群を 1 コマンドで決定的 `*.px.json` / パララックス `*.scene.px.json` へコンパイル。姉妹ツール `charagraph` の OKLCH 5 色 `AnimeRamp` パレット統一（`--from-chara`）や厳密 HEX パレット付きプロンプトパック生成にも対応。
- **RPG ツクール MZ 48px フルアセットパイプライン ＆ `data/Tilesets.json` 自動連携（Phase 30〜33・MCP v4 全 27 ツール）**:
  - **タイルセット & 通行フラグ自動化**: `pxgraph rpgmaker-tiles`（`build` `kind: "rpgmaker-tileset"`）で A1〜A5・B〜E シートと MZ 実機オートタイル結合確認シートを生成。各エントリの `flags`（`passable` / `passDirs` / `star` / `ladder` / `bush` / `counter` / `damage` / `terrainTag` / `topRowsStar` / `cellOverrides`）から `rmmz_core.js` / `rmmz_objects.js` 準拠の 8192 長 `flags` 配列を構築する。`--tileset-json` で単体エントリ `<name>.tileset.json` を書き出し、`--patch-mz-project <mzDir>`（未存在 DB の初期化時は `--init-db` 併用）で既存 `data/Tilesets.json` へ原子的に非破壊反映できる。
  - **歩行キャラ・オブジェクト・アイコン・顔グラ・ウィンドウ・SV 戦闘キャラ**: `rpgmaker-chars`（`!`/`!$` オブジェクト・`step4` 4 段階開閉・12×8 8 体シート）、`rpgmaker-icons`（`--base` 非破壊追記・index 0 透過保護）、`rpgmaker-faces`（4×2 枠 576×288 @ 144px）、`rpgmaker-window`（192×192 ウィンドウスキン・6 テーマ・`draw.nineSlice` 変換・`render --format rpgmaker --rpg-window`）、`rpgmaker-sv-actor`（9×6 列優先・18 モーション × 3 コマ）。
  - **Tier 4 残存 MZ 規格**: `rpgmaker-weapons`（`Weapons1~3.png` 576×384）、`rpgmaker-states`（`States.png` 8×N @ 96px）、`rpgmaker-balloon`（`Balloon.png` 8×N @ 48px）、`rpgmaker-enemies`（`img/enemies/`・`sv_enemies/`）、`rpgmaker-battleback`（`img/battlebacks1/2/` 1000×740、`*.scene.px.json` 直接変換対応）。全ターゲットは `pxgraph build` および MCP ツール（`px_rpgmaker_*`）から一気通貫で実行・確認シート画像検証できる。
- **グラフ言語＆CLI `fxgraph` パリティ拡張（Phase 34・MCP v5 全 30 ツール）**:
  - **グラフ拡張**: `canvas.frameDurations`（フレーム別再生時間 ms、`clips.*.frameDurations` 含む・GIF / `.aseprite` / Godot 4 / Aseprite JSON / `preview` 全伝播）、ノード単位 `disabled: true`（非破壊バイパス、`output.*` 不可）、トップレベル `groups`（視覚グルーピング・折りたたみ・`info --mermaid` `subgraph` 出力）。
  - **並列比較・静的リント・安全掃除・部品抽出・自動変異探索・増分ビルド**:
    - `pxgraph compare <files|dirs...> --out <grid.png> [--mode peak|strip] [--all-variants] [--all-looks] [--all-directions]`（MCP: `px_compare`）
    - `pxgraph lint <files|dirs...> [--strict] [--json]`（MCP: `px_lint`）
    - `pxgraph clean <files|dirs...> [--write] [--no-layout] [--no-groups] [--no-palette]`
    - `pxgraph part extract <file> [partName] (--nodes a,b,c | --auto) [--write]`
    - `pxgraph evolve <file> [--count N] [--mutate 0.3] [--seed 1] [--save-variants K] [--out <dir>]`（MCP: `px_evolve`）
    - `pxgraph build` SHA-256 増分キャッシュ（`.pxgraph-cache.json`・`--no-cache` / `--clean-cache`・推移的入力依存＆出力ハッシュ検証）。
