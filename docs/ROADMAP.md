# pxgraph ロードマップ

フェーズは順番に進める。各フェーズは「完了条件」を満たし、人間が確認してから次へ進む。
仕様は `docs/SPEC.md`。

| Phase | 作るもの | 完了条件 |
|---|---|---|
| 0 検証 | グラフ形式、CPU 整数レンダラ、最小ノード 14 種、CLI | AI が確認シートを見ながら、アイテム・キャラアニメ・シームレスタイルを使えるドット絵まで自力で直せる |
| 1 コアと CLI | ノード約 35 種、式・色式、画像加工、スキル一式 | GUI なしで AI がレシピにない題材 3 種を納品できる |
| 2 エディタ | GUI エディタ（CST 書き戻し・軽量 1px タッチアップ） | AI が作った素材を人間が GUI で開いて調整・1px 補正でき、無関係な差分が出ない |
| 3 表現力・量産 | 部品（`parts`）、マルチクリップ、オートタイル/9-slice、品質採点 | 複数クリップを持つキャラ、オートタイルセット、バリアントが作れ、決定性テストが通る |
| 4 ゲーム連携 | Godot 4 / Phaser / PixiJS / Aseprite 出力、`--watch`、`pack`、プリセット集 | ゲーム開発の中で「依頼する、出る、直す、反映される」が一続きで回る |

---

## Phase 0 検証

最大のリスクは「この方式（ノードグラフ＋パレット＋局所グリッド/パッチ）で、AI が説明なしで分かる見栄えのするドット絵を自力で直せるか」。GUI を作る前に確認する。

### 作業

1. リポジトリの骨組み。pnpm workspaces、TypeScript strict、esbuild、Vitest。
2. `graph` 部分。JSON パーサ、型、パレット＆ランプ解決、値と式の解決（`$` 参照、`@` パレット参照、tween、keys、イージング、式）、検証、評価順。SPEC 2〜6 章、12 章。
3. ノード定義の仕組みと `pxgraph nodes`。SPEC 7 章、10.3。
4. 純粋 TS CPU 整数グリッドレンダラ（`PixelBuffer`: RGBA + `rampId` + `heightMap`）とドット絵診断（孤立ドット、二重線、半透明混入、タイル継ぎ目、ループ継ぎ目）。SPEC 9 章、11 章。
5. `pxgraph render`。PNG 書き出し、多面確認シート（1x / 拡大 / 座標グリッド / シルエット / 3×3 タイル、暗・明背景）、統計と警告。SPEC 10.2、11 章。
6. Phase 0 最小ノード 13 種と `output.sheet`。SPEC 8.1。
7. 基本見本グラフ（`examples/gem.px.json` 等）、基準画像、決定性テスト。SPEC 13 章。
8. 下の「検証の手順」を実施し、`docs/PHASE0_REPORT.md` を書く。

### 検証の手順

実装が終わったら、実装を見ていない別の AI セッション（サブエージェント）3 つに並行して次を行わせる。

1. `docs/SPEC.md` の 2〜5 章と `pxgraph nodes` の出力だけを手がかりに、次の 3 題を新しく書く。色やサイズ等の調整値は `params` / `palette` に出す。
   - **アイテム**: `examples/sword.px.json`（16×16、1 フレーム。鉄の剣）
   - **キャラアニメ**: `examples/slime.px.json`（24×24、6 フレーム・ループ。跳ねるスライム）
   - **シームレスタイル**: `examples/brick-wall.px.json`（16×16、1 フレーム・`tile: true`。石レンガの壁）
2. それぞれについて、`validate`、`render`、確認シート（暗・明）を画像確認、修正を繰り返す。上限は各 8 回。
3. 各回について「画像から何を読み取ったか」「何を変えたか」を 1〜2 行で記録する。
4. `docs/PHASE0_REPORT.md` に次を書く。
   - それぞれ何回で止めたか、最終の確認シートのパス
   - 今のノードでは表現しにくかったこと、欲しかったノードやパラメータ
   - 確認シート（1x / 拡大 / グリッド / シルエット / 3×3 タイル）、統計、警告のうち、修正判断に役立ったものと役立たなかったもの
   - 検証エラーの修正方法（hint）だけで直せたか
   - `render` 1 回の所要時間
5. 人間に報告し、判定を待つ。Phase 1 には進まない。

### 完了条件

- [x] `pnpm test` が通る。（3 ファイル 17 テスト、全 14 ノード網羅・基準画像一致含む）
- [x] 同じグラフを 2 回描画して、全出力ファイルがバイト単位で一致する。（全 6 サンプルで確認済み）
- [x] `render` 1 回が 1 秒以内（実測 22〜76ms）。
- [x] 鉄の剣、跳ねるスライム、石レンガの壁が、説明なしでそれと分かりドット絵として使える（人間が判定）。2026-12-06 に人間が OK と判定。
- [x] `docs/PHASE0_REPORT.md` がある。

### 判定後の進め方

| 原因 | 対処 |
|---|---|
| 語彙が足りない | 足りないノード・プロファイルを Phase 1 の先頭に入れる |
| 見えていない（確認シートから問題を読み取れない） | 倍率、座標グリッド、シルエット、3×3 タイル、警告基準を見直す |
| 形式が書きにくい（同じ間違いを繰り返す） | グラフ形式やエラー・修正方法を見直す。設計の柱に関わる変更は人間へ確認する |

---

## Phase 1 コアと CLI

- Phase 0 の報告で挙がったノード・機能を最優先で追加する。
- 語彙拡充（計 30〜35 種目安）: `draw.bezier`、`draw.capsule`、`draw.floodFill`、`pattern.checker`、`pattern.wood`、`pattern.foliage`、`xform.rotsprite`、`xform.squash`、`pixel.dither`、`pixel.aa`、`pixel.inline`、`pixel.cleanup`、`pixel.dropShadow`、`pixel.paletteSwap`、`image.load`、`output.gif`、`output.sequence`、`output.apng`。
- `pxgraph new`（`item` / `char` / `tile` / `sprite` テンプレート）、`pxgraph set`、`pxgraph diff`、`pxgraph info`。
- スキル一式（`skills/pxgraph/`：`SKILL.md`、`format.md`、`recipes/*.px.json`）。
- `docs/NODES.md` の自動生成。

### 完了条件

- [x] 新しいセッションの AI が、スキルと `pxgraph nodes` だけでレシピにない題材 3 種（アイテム・キャラ/モンスター・タイル）を作れる。（黄金の鍵・浮遊するおばけ・ゆらめく水面タイル。2026-12-06 に人間が OK と判定。`docs/PHASE1_REPORT.md`）
- [x] 既存ドット絵 PNG を読み込み、色替え・輪郭付与・アニメ化をして書き出せる。（`examples/sprite-hit.px.json`・`sprite-bounce.px.json`・`swing-sword.px.json`）
- [x] 全ノードに `examples/` のグラフと基準画像がある。（全 32 ノードを 15 グラフで 100% 網羅、決定性＆基準画像テスト通過）

---

## Phase 2 エディタ

- `pxgraph editor <file|dir>`（127.0.0.1 限定・外部通信ゼロ）。
- 画面非依存コア（`packages/core/src/edit`）：CST 最小差分書き戻し、編集操作、自動配置。
- GUI（`packages/editor`：React 19 + React Flow + Aizome デザインシステム）。
- 調整画面（1x / 拡大 / シルエット / 3×3 タイル同時プレビュー、`params` / `palette` 編集、再生・スロー・オニオンスキン）。
- グラフ画面（ライブドットサムネイル・配線・インスペクタ）。
- 軽量ピクセルタッチアップ（ペン・消しゴム・スポイト → `pixel.patch` へ CST 書き戻し）。

### 完了条件

- [x] AI が作った `*.px.json` を開き、`params`・`palette`・ノード・配線・`pixel.patch` を編集できる。（2026-12-06 に人間が OK と判定。`docs/PHASE2_REPORT.md`）
- [x] エディタを開いたまま AI がファイルを編集すると、3 秒以内に画面へ反映される。（実測 1 秒未満で SSE 反映を確認済み）
- [x] エディタ保存時に未編集行の差分が出ず、AI が続きを編集できる。（全 15 サンプル CST ラウンドトリップ＆Undo 0 バイト差を確認済み）

---

## Phase 3 表現力・アニメーション・量産

- 部品化（`parts`）と `pxgraph part list/import`。
- マルチクリップ＆多方向（`clips`：`idle` / `walk` / `attack` / `hit`、`down` / `side` / `up`）。
- オートタイル（16 枚 / 47 枚）および 9-slice UI 生成。
- グラフ内 `variants`、`--all-variants`、`--sweep`。
- `pxgraph recolor`、`pxgraph score`、`pxgraph fix`、`pxgraph analyze`、`pxgraph audit`。
- 高さマップからの 2D 法線マップ同期出力（`output.*.normal`）。

### 完了条件

- [x] 複数クリップを持つキャラクター、オートタイルセット、色/装備バリアントが `examples/` に揃い、人間が確認する。（`knight-clips.px.json`・`grass-autotile.px.json`・`dungeon-autotile16.px.json`・`ui-panel.px.json`。2026-12-06 に人間が OK と判定。`docs/PHASE3_REPORT.md`）
- [x] すべての機能で決定性テストが通る。（6 ファイル 31 テスト、全 34 ノード網羅・19 基準画像一致・マルチクリップ/法線マップ決定性確認済み）

---

## Phase 4 ゲーム連携 & プリセット集

- エンジン別書き出し（Godot 4 `SpriteFrames` / `TileSet`、TexturePacker JSON（Phaser/PixiJS）、Aseprite JSON、`sheet`、`--manifest`、`--codegen ts|gd`）。
- `render --watch`、`pxgraph pack`（メガアトラス化・`--dedupe`）、`pxgraph build`（`pxgraph.config.json`）、`pxgraph preview`（自己完結 HTML ギャラリー＆タイル確認画面）。
- サンプル集（`samples/`：4 カテゴリ 14 素材）と `pxgraph presets`・スキル同梱プリセット集（`pnpm skill:sync`）。
- 確認用プレイアブル 2D RPG ミニゲーム（`demo-game/`）での実機検証。

### 完了条件

- [x] ゲームのリポジトリ（`demo-game/`）で AI / CLI による素材ビルドから、ゲーム内での表示・マルチクリップ再生・47 枚オートタイル配置・9-slice HUD・2D 法線ライティングまでが一続きで動く。（`docs/PHASE4_REPORT.md`・Playwright E2E ＋実機画像確認済み）
- [x] 人間が `pxgraph editor` GUI で直した内容（CST 1 行差分書き戻し）が、`pxgraph build` 再書き出しでゲーム内ピクセルへ即座に反映される。（2026-12-06 に人間が OK と判定。`docs/PHASE4_REPORT.md`）


---

## Phase 5 表現力向上：質感・ライティング・有機造形

- `pixel.shade` 強化（Pixel AO / リムライト / 材質プリセット `matte`/`metal`/`gem`/`cloth` / スペキュラ）。
- 新ノード 8 種（全 42 種）:
  - 質感・光: `pixel.glow`（ディザ/バンド/ソフト発光ハロー）、`draw.gradient`（パレット＆ディザグラデーション）
  - 有機造形: `draw.path`（Catmull-Rom スプライン閉曲線塗りつぶし＆テーパー線）、`draw.metaball`（有機距離場融合）、`draw.arc`（斬撃弧・三日月・リング）、`draw.tree`（プロシージャル大樹・茂み）
  - 自然・素材パターン: `pattern.stone`（シームレスボロノイ自然岩・石畳）、`pattern.weave`（布織り・鎖帷子・鱗・瓦）
- 確認シート `VALUE`（明度グレースケール）パネル（`--show-value` / 大型スプライト対応）と `pxgraph score` v2（ジャギー・バンディング診断）。

### 完了条件

- [x] 32×32〜64×64 を含む代表作 4 種（`runeblade.px.json` 32×32 4F、`ancient-tree.px.json` 48×48、`cave-stone.px.json` 32×32 tile、`wyvern-boss.px.json` 64×48 4F）がすべて **100/100 (S)・警告 0** を達成し、2026-12-06 に人間が OK と判定（`docs/PHASE5_REPORT.md`）。
- [x] 全 42 ノードが `examples/`（23 グラフ）で網羅され、決定性テスト（0 バイト差）・基準画像テスト・`pnpm test`（8 ファイル 41 テスト）がすべて通る。

---

## Phase 6 動き・揺れ・ピクセル VFX

- `xform.wave`（アンカー固定・遅れ位相付きの揺れものシームレスループ）＆`xform.subpixel`（明度シフトによる 0.5px 微振動・呼吸運動）。
- `vfx.smear`（直線・円弧の斬撃スミア＆スピードライン）＆`vfx.afterimage`（マルチフレーム残像・ループ折り返し対応）。
- `vfx.flame`（完全ループの焚き火・松明・魔法炎）＆`vfx.particles`（爆発・回復キラキラ・雨雪・周回オーブ・ヒットスパークの完全ループパーティクル）。
- トップレベル `rig`（簡易親子ボーン階層追従、`composite.layers` の `bone` 指定＋`$rig_<bone>_x` / `$rig_<bone>_y` 変数）。

### 完了条件

- [x] 斬撃スミア＋残像＆親子リグのアクション騎士（`dash-slash-knight.px.json` 95/S）、完全ループ焚き火（`campfire-vfx.px.json` 100/S）、爆発 VFX（`explosion-vfx.px.json` 100/S）、はためく軍旗（`waving-banner.px.json` 100/S）の代表作 4 種が警告 0・S ランクを達成し、2026-12-06 に人間が OK と判定（`docs/PHASE6_REPORT.md`）。
- [x] 全 48 ノードが `examples/`（27 グラフ）で網羅され、決定性テスト（0 バイト差）・基準画像テスト・`pnpm test`（9 ファイル 49 テスト）がすべて通る。

---

## Phase 7 世界観・環境・アートディレクション

- 崖付き・2 地形ブレンドオートタイル（`pattern.autotile` 強化）、2:1 アイソメトリック（`draw.isoBox` / `pattern.isoTile`）、視差スクロール多層背景（トップレベル `parallax`）、ピクセルタイポグラフィ（`draw.text`）。
- プロジェクト共通スタイル（`pxgraph.style.json` / トップレベル `style`）＆時代別ルック変換（`pixel.look` / `--look fc|gb|snes|hd2d|pico8|sweetie16` / `--all-looks`）。
- `pxgraph preview` でのリアルタイム 2D 法線ライトのプレビュー＆パララックス背景実演。

### 完了条件

- [x] 崖・岸辺ブレンドオートタイル（`cliff-island-autotile.px.json` 85/A）、2:1 アイソメ建築（`iso-castle-block.px.json` 100/S）、視差 4 層背景（`parallax-horizon.px.json` 100/S）、RPG 看板＆波打ち文字（`rpg-sign-banner.px.json` 100/S）および `pxgraph preview`（2D 法線ライト＋パララックス実演）を 2026-12-06 に人間が OK と判定（`docs/PHASE7_REPORT.md`）。
- [x] 全 52 ノードが `examples/`（31 グラフ）で網羅され、決定性テスト（0 バイト差）・基準画像テスト・`pnpm test`（11 ファイル 58 テスト）がすべて通る。

---

## Phase 8 AI-First 次世代体験 & GUI 協業進化

- **ネイティブ MCP サーバー (`pxgraph mcp`)**: Stdio JSON-RPC 2.0 準拠。`px_nodes` / `px_validate` / `px_render`（暗・明確認シート PNG をマルチモーダル応答へ直接返却）/ `px_score` / `px_set` / `px_diff` / `px_check_world`＋MCP リソース（`SKILL.md` / `format.md` / `NODES.md`）。
- **プロジェクト横断「世界観・比率」一括検査 (`pxgraph check-world <dir>`)**: 全素材を 1:1 実寸スケールで共通接地ライン上に並べた `world-lineup.contact.png`（暗/明）生成＋パレット逸脱・光源方向・輪郭方針統一性レポート。
- **既存アセット逆取り込み (`pxgraph trace` / `pxgraph import-aseprite`)**: PNG や `.aseprite` バイナリ（レイヤー・セル・タグ・パレット）を編集可能な `*.px.json` へ決定的変換。
- **GUI エディタ協業進化 (`pxgraph editor`)**: 共有スタイル配信、AI 外部編集（SSE）の視覚 Diff レビューバー＆差分ハイライト・ワンクリック差し戻し、調整画面内でのリアルタイム `2Dライト`・時代別ルック（`FC/GB/SNES/HD-2D`）・タッチアップへのバケツ塗りつぶし＆左右対称ミラーペン追加。

### 完了条件

- [x] `pxgraph mcp`・`pxgraph check-world`・`pxgraph trace` / `import-aseprite`・GUI エディタ協業進化を Playwright E2E＋視覚確認し、2026-12-06 に人間が OK 判定（`docs/PHASE8_REPORT.md`、12 ファイル 63 テスト全合格）。

---

## Phase 9 キャラ量産・HD-2D 表現・自然/建築ノード拡充

- `rig` v2（回転継承 `angle`/`pivot`・2 ボーン解析 IK `ik`・ループ対応バネ遅延追従 `spring`・`composite.layers` ボーン回転継承）。
- 着せ替えパーツ分離書き出し（トップレベル `slots`＋`--split-slots`）＆自動ソケット／ヒットボックス出力（トップレベル `sockets` / `hitboxes`・`*.sockets.json`・`--show-sockets`）。
- マルチチャンネル HD-2D 出力（`output.*.emissive` / `specular` → `*.emissive.png` / `*.specular.png` / `*.channels.contact.png`、GUI 2D ライト連動）。
- 新ノード 6 種（全 58 種）: `pixel.reflect`（水面反射）、`vfx.waterfall`（完全ループ滝）、`draw.ribbon`（なびくマント/鎖/リボン）、`draw.crystal`（多面体結晶）、`draw.roof`（瓦/シングル/わら/スレート屋根）、`xform.shear`（整数せん断）。

### 完了条件

- [x] 代表作 4 種（`modular-hero` 36×36 6F、`crystal-shrine` 48×48 6F、`waterfall-cliff` 48×48 6F、`rpg-cottage` 48×48 4F）がすべて **100/100 (S)・警告 0** を達成し、スロット分割・ソケット/ヒットボックス・HD-2D 3 チャンネル出力を確認。2026-12-06 に人間が OK 判定（`docs/PHASE9_REPORT.md`）。
- [x] 全 58 ノードが `examples/`（35 グラフ・35 基準画像）で網羅され、`samples/` 全 30 プリセット監査 0 エラー・`pnpm test`（14 ファイル 70 テスト）がすべて通る。

---

## Phase 10 姉妹ツール `fxgraph` 連携 & エコシステム統合 & `demo-game` v2

- **姉妹ツール `fxgraph` ブリッジ & 共通カラートークン同期**:
  - `pxgraph import-fx <file.fx.json|sheet.png>` — `fxgraph` の VFX グラフ/スプライトシートを乗算済みアルファ平均・2 値アルファ（半透明ゼロ）・Bayer 秩序ディザ・共有スタイル/プリセットスナップ・HD-2D Emissive 付き `*.px.json` へ決定的変換。
  - `pxgraph sync-tokens <pxgraph.style.json>` — 統合トークン JSON 書き出し（`--export`）＆`pxgraph.style.json` ⇔ `*.fx.json` 間の CST 最小差分双方向同期（`--to-fx` / `--from-fx` / `--map`）。
- **Unity URP 2D + C# `PxCatalog.cs` & RPG ツクール MZ/MV 書き出し**:
  - `--format unity` — 決定的 SHA-256 GUID・Point フィルタ（`filterMode: 0`）・無圧縮・Y-up Multiple Sprite 切り出し・`_NormalMap` / `_EmissionMap` / `_MaskTex` Secondary Textures 紐付け済みの `*.png.meta` YAML と `*.unity.json`。
  - `--codegen cs` — Unity 向け型付き C# カタログ（`PxCatalog.cs` / `<Atlas>Catalog.cs`）。
  - `--format rpgmaker` — RPG ツクール MZ/MV ネイティブ 3×4 単体歩行シート（`$<name>.png`、`[左歩, ニュートラル立ち, 右歩]` 自動構成＋横方向自動反転）＆`<name>.rpgmaker.json`。
  - `pxgraph pack` / `build` での HD-2D 4 チャンネル同期パック（`world.{png,normal.png,emissive.png,specular.png}`）および `splitSlots` / `exportParallax` 設定対応。
- **プレイアブル `demo-game` v2（HD-2D 総合実機デモ）**:
  - Phase 5〜10 の全機能（4 層時間帯パララックス背景、47 枚オートタイル聖域島、瓦屋根コテージ・苔崖の滝・水鏡クリスタル祭壇・2:1 アイソメ監視塔・大樹・焚き火、モジュラー着せ替え勇者リアルタイム装備切替、`fxgraph` 取込の斬撃/爆発 VFX、3 光源 HD-2D 4 チャンネル照明、時代別ルック即時切替［Original/HD-2D/SNES/FC/GB］）を 1 本のゼロ外部通信 HTML5 Canvas ゲームへ統合。

### 完了条件

- [x] `pxgraph import-fx`（`slash.fx.json` / `explosion.fx.json` 実取込・警告 0・半透明 0・Emissive 生成）と `pxgraph sync-tokens`（CST 最小差分同期）が動作し視覚確認済み。
- [x] Unity URP 2D（`.meta` + `PxCatalog.cs`）および RPG ツクール MZ/MV（`$*.png` 3×4）が 0 バイト決定性テストを通過し視覚確認済み。
- [x] `demo-game` v2 の 7 ターゲット一括ビルド（Web / HD-2D World / Modular+Parallax / Godot 4 / Aseprite / Unity / RPG Maker）＋Playwright Chromium 実機 E2E（Day / HD-2D Night / GB Look 3 シーン撮影）および全 15 テストファイル 73 テストが 100% 通過。2026-12-07 に人間が OK 判定（`docs/PHASE10_REPORT.md`）。

---

## Phase 11 職人品質のピクセル表現 v3

- **OKLCH 知覚均等カラーランプ & 色覚多様性チェッカー**:
  - パレット式 `oklchRamp(base, count[, shadowHue, lightHue, darkL, lightL])`（肌色・黄色が影で濁らず、青紫も均等に抜ける OKLab/OKLCH ランプ生成）。
  - `pxgraph render --check-a11y` による色覚シミュレーション（D 型 / P 型 / T 型 / 明度グレースケール）確認シート（`*.a11y.contact.png`）＆WCAG コントラスト比・色覚衝突診断。
- **新ノード 10 種（全 68 種）＋ `draw.text` 日本語かな＆RPG アイコン対応**:
  - 職人仕上げ: `pixel.castShadow`（高さマップ連動の斜光投影影＆レイキャスト自己影）、`pixel.clusterShade`（クラスター塗り統合＆アンチバンディング＆内部ジャギー緩和）
  - 高度環境＆魔法 VFX: `vfx.lightning`（中点変位分岐稲妻）、`vfx.smoke`（セル調クラスター雲煙）、`vfx.ripple`（楕円水面波紋＆水しぶきクラウン）、`pixel.caustics`（シームレスボロノイ水底コースティクス）、`vfx.godray`（秩序ディザ斜め光条）
  - 日本語ドット文字 & RPG UI: `draw.text` の `jp7`（7×7 ひらがな・カタカナ・濁音/半濁音自動合成＋`{heart}/{sword}/{shield}/{coin}/{star}/{gem}` アイコン）、`draw.progressBar`（目盛り＆シマー HP/MP ゲージ）、`draw.iconFrame`（レア度装飾額縁＆時計回りクールダウンワイプ）、`draw.cursor`（RPG 選択矢印・指差し・ブラケット・照準）。

### 完了条件

- [x] 代表作 4 種（`rpg-portrait-heroine` 48×48 4 クリップ、`storm-obelisk` 48×48 6F、`fountain-plaza` 48×48 6F、`rpg-hud-jp` 96×48 6F）がすべて **100/100 (S)・警告 0（`--strict`）・`--check-a11y` PASS** を達成し、2026-12-07 に人間が OK 判定（`docs/PHASE11_REPORT.md`）。
- [x] 全 68 ノードが `examples/`（39 グラフ・39 基準画像）で網羅され、`samples/` 全 34 プリセット監査 0 エラー・`pnpm test`（17 ファイル 79 テスト）がすべて通る。

---

## Phase 12 ワールド＆キャラ量産基盤

- **キャラクター継承（`extends`）＆共通モーションライブラリ & `pxgraph wardrobe`**:
  - トップレベル `extends` による親グラフ継承（パラメータ短縮上書き・ノード部分マージ・`null` 削除・循環/欠落検出、`presets copy` の親自動コピー対応）。
  - 共通モーションライブラリ 7 種（`idle_breathe` / `walk_rpg4` / `run_dash` / `slash_combo3` / `cast_spell` / `hurt` / `death`、`pxgraph motions`）のトップレベル／クリップ指定と標準ボーン自動合成＆`$motion_*` 変数注入。
  - `pxgraph wardrobe` による職種×クリップおよびバリアント×スロット構成マトリクス確認シート・統合シート・Unity 2D Animation `SpriteLibraryAsset`（`*.spriteLib`＋`.meta`）一括書き出し。
- **宣言的 2D シーン／マップ合成（`*.scene.px.json` + `pxgraph compose` + Tiled / LDtk 双方向連携）**:
  - 純粋 CPU エンジンによる 4 層パララックス・16/47 枚オートタイル自動解決・Y ソート＆移動エンティティ・HD-2D 4 チャンネルライティング（`day` / `sunset` / `twilight` / `midnight` ＋ 2D 点光源＋ブルーム）・スクリーン空間 HUD の一括合成（PNG / カットシーン GIF / 多面確認シート / `--time-of-day` 4 時間帯比較シート）。
  - Tiled（`.tmj` / `.tsj`）および LDtk（`.ldtk`）への書き出し（`--export-tiled` / `--export-ldtk`）と逆取り込み（`--from-tiled` / `--from-ldtk`）の双方向往復連携。

### 完了条件

- [x] 継承キャラ 3 職業（`hero-base` / `hero-mage` / `hero-rogue`）がすべて **100/100 (S)・警告 0（`--strict`）**、着せ替えマトリクス（3×4 パーティ 12 パターン・3×5 スロット 15 パターン＋Unity `SpriteLibraryAsset`）および宣言的 2D シーン（`examples/scenes/sanctuary-village.scene.px.json` 320×192 6F・4 時間帯・Tiled/LDtk 双方向往復）を 2026-12-07 に人間が OK 判定（`docs/PHASE12_REPORT.md`）。
- [x] `examples/` 42 基準画像一致、`samples/` 全 37 プリセット監査 0 エラー、`pnpm test`（19 ファイル 86 テスト）がすべて通る。

---

## Phase 13 スタジオ完全往復 & ランタイム SDK

- **ネイティブ `.aseprite` バイナリ書き出し（`--format aseprite-bin`）＆完全往復**: 実レイヤー（`slots` / `parallax` + 必要時 `Composite`）・フレームタグ（`clips`＋クリップ別 FPS）・パレット・zlib 圧縮セルを外部ツール不要で決定的出力し、`pxgraph import-aseprite` と 0px 誤差で完全往復。
- **Git PR 視覚差分 CI（`pxgraph ci-diff`）**: ディレクトリ比較および `--base <git-ref>` に対応し、変更アセット統合ボード PNG（`ci-diff.contact.png`）・PR コメント用 Markdown（`--md`）・`--strict` リグレッション検出を提供。
- **実機レトロハード制約バリデータ & VRAM タイル最適化（`pxgraph optimize-tiles`）**: `gb` / `nes`（16×16 属性ブロック含む）/ `snes` / `gba` 制約検査、4 方向反転不変 VRAM 圧縮（0px 復元誤差）、16bit ビットパック C ヘッダ（`.vram.h`）＆違反ヒートマップ確認シート生成。
- **ゼロ依存ブラウザ HD-2D ランタイム SDK（`@pxgraph/runtime`）**: WebGL2 4ch フラグメントシェーダ＋Canvas2D 自動フォールバック（`PxHD2DRenderer`）、`PxModularSprite`、`PxParallaxStage`、`applyPxLook`（ESM + IIFE 同梱）。
- **ネイティブ MCP サーバー v2（`pxgraph mcp`）**: 7 → **14 ツール**へ拡張（`px_sweep` / `px_recolor` / `px_export` / `px_trace` / `px_import_fx` / `px_compose` / `px_optimize_tiles` 追加）。
- **GUI エディタ v2（`pxgraph editor`）**: リグ／IK／ソケット／ヒットボックス／基準点のインタラクティブ `ギズモ` 直接ドラッグ＋CST 最小差分書き戻し、前後 2 色オニオンスキン、ドープシート、`extends` 親グラフ継承読み込み、マルチアセット `並置 1:1` キャンバス（`GET /api/lineup`）。

### 完了条件

- [x] `.aseprite` バイナリ 0 バイト決定性＆0px 往復、`optimize-tiles`（SNES PASS -83.9%・NES 違反ヒートマップ・C ヘッダ）、`ci-diff`（統合ボード PNG＋PR Markdown＋`--strict`）、MCP v2 全 14 ツール、`@pxgraph/runtime` WebGL2/Canvas2D 実ブラウザ E2E、GUI エディタ v2（ギズモ CST 書き戻し＋2 色オニオンスキン＋`並置 1:1`＋`extends`）を 2026-12-07 に人間が確認・完了（`docs/PHASE13_REPORT.md`）。
- [x] 全 4 パッケージ（`core` / `cli` / `editor` / `runtime`）ビルド＆厳格型検査 0 エラー、`pnpm test`（21 ファイル 96 テスト）がすべて通る。

---

## Phase 14 立体ピクセル × 4 方向 RPG 量産 × 物理モーション & Events

- **純粋 CPU 3D ボクセル投影 & スプライトスタック（`draw.voxel` / `pixel.stack` + `PxSpriteStack`）**: 5 種の 3D プリミティブ＋CSG 減算＋実 3D 法線マップ（`PixelBuffer.normalOverride`）による 360° ターンテーブル投影と、Sprite Stacking スライスシート出力・`@pxgraph/runtime` `PxSpriteStack` リアルタイム 360° 回転描画。
- **4 方向 RPG キャラクター量産フレームワーク**: トップレベル `directions`・組み込み方向変数 8 種（`dirIndex`/`dirX`/`dirY`/`isDown`/`isRight`/`isUp`/`isLeft`/`isSide`）・共通モーション 2 種追加（`walk_4dir`/`attack_4dir`、計 9 種）・`--direction`/`--all-directions`・`wardrobe --directions`・RPG ツクール実 4 方向 3×4 歩行シート直接生成・MCP `px_render` 向き指定。
- **決定的物理＆流体ノード（`vfx.cloth` / `vfx.liquid`）＆フレームイベント（`events`）**: 完全ループ Verlet 物理の布旗/マント/鎖/ロープ、容器マスククリップ付き流体（ポーション/溶岩/水面/スライム）、およびソケット座標解決付きアニメーションフレームイベント（`*.events.json` / `*.unity.json` / `PxModularSprite` イベント発火）。

### 完了条件

- [x] 代表作 4 種（`voxel-tank` 40×40 8F、`voxel-chest-stack` 32×32 8F、`hero-4dir` 32×32 4 方向×3 クリップ、`alchemy-flask-banner` 48×48 6F）がすべて **100/100 (S)・警告 0（`--strict`）**、および `wardrobe --directions` 12/12 全 100S・Chromium `PxSpriteStack` ＆イベント発火 E2E を 2026-12-07 に人間が OK 判定（`docs/PHASE14_REPORT.md`）。
- [x] 全 **72 ノード**が `examples/`（46 グラフ・46 基準画像）で網羅され、`samples/` 全 **41 プリセット**監査 0 エラー、`pnpm test`（23 ファイル 104 テスト）がすべて通る。

---

## Phase 15 AI 職人批評エンジン v3 & 構造化リバースエンジニアリング & ピクセルフォント

- **時間軸＆職人品質批評エンジン v3（`pxgraph critique` / `score --critique` / MCP `px_critique`）**: 剛体並進補償付き孤立 1px ピクセルクロール／ちらつき検出（座標 `(frame, x, y)` 特定）、体積保存・重心モーションアーク＆接地安定性解析、1x 実寸視認性（4 背景チップ＋シルエット/明度対比）、OKLCH ランプ単調性・最小 ΔE・色相シフト診断、および視覚診断シート PNG（`*.critique.contact.png`）出力。
- **構造化リバースエンジニアリング（`pxgraph decompose <png>` / MCP `px_decompose`）**: 既存ドット絵 PNG から半透明落ち影（`pixel.dropShadow`）・均一 1px 暗輪郭（`pixel.outline mode:"solid"`）・OKLCH 知覚クラスタリング（`oklchRamp($colorN, ...)`）・幾何プリミティブ当てはめ（`draw.ellipse` / `draw.rect`＋`pixel.shade`）・有機細部グリッド（`@rampN[i]` 参照）を自動分解し、元画 vs 再現 vs `--set color0=...` ライブ色替えの 3 面比較シート（`*.decompose.contact.png`）でパラメトリック編集性を視覚実証。
- **ピクセルフォント＆多言語 UI パイプライン（`pxgraph font` / `locales` / `--locale` / `--all-locales` / `@pxgraph/runtime` `PxBitmapFont`）**: 内蔵 4 フォント（`3x5` / `5x7` / `8x8` / `jp7` 日本語かな＋濁音/半濁音＋RPG アイコン 259 文字）から BMFont（`.fnt`）・Godot 4（`.fnt.import`）・Unity（`.png.meta` 決定的 GUID）・Web JSON（`*.font.json`）＋標本シート（`*.font.contact.png`）を 0 バイト決定的に書き出し。`@pxgraph/runtime` `PxBitmapFont` によるブラウザ実機描画（日本語・RPG アイコン・タイプライター送り・色ティント）と、`locales` / `@i18n.*` / `{{i18n.*}}` による多言語 RPG UI 量産（`examples/rpg-dialogue-i18n.px.json` 100/100 S・`--all-locales` 比較シート）を完備。
- **MCP サーバー v2 拡張**: 14 → **16 ツール**（`px_critique` / `px_decompose` 追加、`px_render` に `locale` 引数追加）。

### 完了条件

- [x] `critique` 視覚診断シート、`decompose` 3 面比較シート、`font` 標本シート、多言語 UI 代表作 `examples/rpg-dialogue-i18n.px.json`（100/100 S・職人批評 100/100 S）、および `@pxgraph/runtime` `PxBitmapFont` 実 Chromium E2E を 2026-12-07 に人間が OK 判定（`docs/PHASE15_REPORT.md`）。
- [x] `examples/` 全 **47 グラフ・47 基準画像**一致、`samples/` 全 **42 プリセット**監査 0 エラー、MCP 全 16 ツール検証済み、`pnpm test`（25 ファイル 111 テスト）がすべて通る。

---

## Phase 16 Scene & Node Studio（GUI v3）× Live HMR × 実機 ROM 出力

- **GUI エディタ v3（`pxgraph editor`）**: ライブ 2D シーンエディタ（`シーン` タブ・4 時間帯ライティング・エンティティピン移動 CST 書き戻し `setSceneEntityPos`）・ノードカード中間サムネイル＆画素テレメトリ＆フレーム送り・インタラクティブドープシートキー直接編集（`setKeysArrayAtPath` CST）・左右スワイプ A/B 比較モード（排他クリップ分割線＋差分画素カウンタ）。
- **Live HMR 開発サーバー（`pxgraph dev`＋`@pxgraph/runtime` `PxHotReload`）＆静的 Web プレイグラウンド（`pxgraph playground`）**: `127.0.0.1` SSE `/__px_hmr` で保存即時にリロードなしでゲームテクスチャをホットリロード、および CPU レンダラ内蔵の単一 HTML 静的プレイグラウンド（外部通信ゼロ・`file://` 完全オフライン動作）を出力。
- **レトロ実機 ROM バイナリ＆携帯機書き出し（`pxgraph export-rom` / MCP `px_export_rom`）**: NES（`.chr`/`.pal`）・Game Boy（`.2bpp`/`.pal`）・SNES（`.4bpp`/BGR555 `.pal`）・GBA（`.4bpp`/BGR555 `.pal`）・PICO-8（`.p8`）・Playdate 1-bit（`.1bit.bin`/`.playdate.h`）の 0 バイト決定的出力＋実バイナリ逆デコード比較シート（`--target all` 対応）、MCP 計 **17 ツール**。

### 完了条件

- [x] 全 6 実機 ROM バイナリ 0 バイト決定性＆実バイナリ逆デコード比較シート、`pxgraph dev`＋`PxHotReload` リロードなし HMR E2E、`pxgraph playground` `file://` オフライン CPU 描画 E2E、GUI エディタ v3（シーンタブ CST 移動・A/B スワイプ比較・ドープシートキー CST 編集・グラフ中間サムネイル）の実 Chromium E2E スクリーンショットを視覚確認済み（`docs/PHASE16_REPORT.md`）。
- [x] 全 5 バンドル＋4 パッケージ型検査 0 エラー、MCP 全 **17 ツール**検証済み、`pnpm test`（27 ファイル 117 テスト）がすべて通る。

---

## Phase 17 表現力マスター拡張 (1/4): 材質ミックス × 法線バウンス × 表面ウェザリング

- **`pixel.shade` v2（1 パス部位別マテリアル × 新材質 4 種 × 法線連動カラーバウンス＆局所点光源）**:
  - 新パラメータ型 `rampEnumMap` によるランプ別材質マップ `materials`（1 パス内で共通 AO・落ち影を保ったまま部位別にシェーディング）と、新材質 4 種（`skin` SSS / `chrome` 2 段環境反射 / `velvet` 起毛逆光 / `iridescent` 玉虫色、全 8 材質）を追加。
  - 法線連動カラーバウンス（`bounceDir`/`bounceColor`/`bounceStrength`）・法線連動局所点光源（`pointLight`/`pointZ`/`pointRadius`/`pointColor`/`pointStrength`）・`snapLightsToPalette`・`normalOverride` 優先参照を統合。
- **新ノード `pixel.weather`（法線・曲率・AO 駆動ウェザリング＆自然堆積＆微細質感、全 73 ノード）**:
  - `wear`（凸エッジ摩耗）・`accumulate`（上面への雪・苔・砂堆積＋垂れ `drip`）・`grime`（凹み/接合部/足元汚れ）・`cracks`（分岐 1px ひび割れ＋ベベルハイライト）・`microTex`（`hammered`/`stipple`/`fur`/`scales`/`grain`）を `maskRamp`・シルエット/明示色/自発光保護付きで決定的に付与。

### 完了条件

- [x] 代表作 2 種（`ancient-golem` 48×48 4F、`ember-paladin` 40×40 6F）がともに **100/100 (S)・`--strict` 警告 0・職人批評 v3 97/100 (S)** を達成し、2026-12-07 に人間が OK 判定（`docs/PHASE17_REPORT.md`）。
- [x] 全 **73 ノード**が `examples/`（既存 47 基準画像 0 バイト一致＋新規 2 作＝計 49 基準画像）で網羅され、`samples/` 全 **44 プリセット**監査 0 エラー、`pnpm test`（29 ファイル 120 テスト）がすべて通る。

---

## Phase 18 表現力マスター拡張 (2/4): 共有 1px 内部線画 × 芸術ディザ × スロープ AA

- **新ノード `pixel.crease`（共有 1px 内部線画・セルアウトシーム、全 74 ノード）**: 合成後のパーツ重なり（`layerId`）および平坦部からの急崖（連続ベベル除外の 2 階差分検出）の奥側 1px だけに光源連動セルアウト内部線を引く（2px 二重太り防止・`selective`/`rampDark`/`darken`/`solid`・`shadowSideOnly`・`cleanDoubles`）。
- **アーティスティック・ディザ拡張（共通 `ditherThreshold` ＋ `pixel.dither` v2 ＋ `pixel.shade` v2）**: 既存 Bayer/市松に加え、Ulichney Void-and-Cluster 16×16 **`blueNoise`**・**`hatch45`**・**`hatch135`**・**`crosshatch`**・**`halftone`**・**`scanline`**（計 9 パターン）を追加。`pixel.dither` にクラスター保護の **`edgeOnly` / `edgeWidth`** と `maskRamp` を搭載。
- **スロープ長比例 AA ＆ ジャギー整形（`pixel.aa` v2）**: 既存 `corner`（0 バイト互換）に加え、`slope`（緩斜面ラン長 2..maxSpan 比例の 1〜2px グラデーション AA）・`silhouette`（外周階段の背景馴染ませ・半透明ゼロ）・`all`・`cleanJaggies` を追加。

### 完了条件

- [x] 代表作 2 種（`gothic-cathedral-knight` 48×56 4F、`engraved-relic` 48×48）がともに **100/100 (S)・`--strict` 警告 0・職人批評 v3 96〜97/100 (S)** を達成し、2026-12-07 に人間が OK 判定（`docs/PHASE18_REPORT.md`）。
- [x] 全 **74 ノード**が `examples/`（既存 49 基準画像 0 バイト一致＋新規 2 作＝計 51 基準画像）で網羅され、`samples/` 全 **46 プリセット**監査 0 エラー、`pnpm test`（31 ファイル 124 テスト）がすべて通る。

---

## Phase 19 表現力マスター拡張 (3/4): 2D ブーリアン SDF × 2.5D パース/曲げ × 3D ボクセル質感 v2

- **新ノード `draw.sdf`（2D ブーリアン＆滑らか融合 SDF、全 75 → 76 ノード）**: 8 種プリミティブ（`circle`/`box`/`roundedBox`/`capsule`/`polygon`/`ring`/`star`/`crescent`）× 5 種演算（`union`/`smoothUnion`/`subtract`/`smoothSubtract`/`intersect`）＋ `onion` 中空殻＋境界ノイズ変位＋連続 SDF 勾配からの厳密解析法線（`normalOverride`）出力。
- **新ノード `xform.deform`（ピクセル規律 2.5D パース・曲線曲げ・膨張・ケージ変形）**: 3×3 多数決スーパーサンプリングで半透明ゼロ・メタデータ保持の `bend` / `perspective`（`turnY`/`turnX`＋実 3D 法線回転追従）/ `bulge` / `cage`（4 隅 2D Newton-Raphson 逆写像）。
- **`draw.voxel` v2（3D ローカル UV 模様 × 3D レイキャスト自己影 × 3D 接合部 AO）**: 6 種 3D UV 模様（`panel`/`rivets`/`stripes`/`checker`/`brick`/`vent`）・二次レイ自己影（`castShadows`）・半球 6 方向 3D AO（`ao`）・全 10 種ディザ対応（既存グラフ 0 バイト互換）。

### 完了条件

- [x] 代表作 2 種（`dragon-crest-shield` 48×48 6F、`voxel-mech-walker` 48×48 8F）がともに **100/100 (S)・`--strict` 警告 0・職人批評 v3 96〜99/100 (S)** を達成し、2026-12-07 に人間が OK 判定（`docs/PHASE19_REPORT.md`）。
- [x] 全 **76 ノード**が `examples/`（既存 51 基準画像 0 バイト一致＋新規 2 作＝計 53 基準画像）で網羅され、`samples/` 全 **48 プリセット**監査 0 エラー、`pnpm test`（33 ファイル 128 テスト）がすべて通る。

---

## Phase 20 表現力マスター拡張 (4/4・完結): ドラマチック VFX × 色彩設計 × シネマティック 2D シーン

- **色相ブリッジ調和パレット式 `bridgeRamp()`**: 異なる素材の暗部・明部を共通の影／光源アンカー色へ OKLCH 最短色相角で収束させ、1 枚の絵全体の色彩統一感を生み出す（`palette` 内の先行 `@anchor` 逐次参照にも対応）。
- **アクション＆状態変化 VFX 新ノード 3 種（`vfx.dissolve` / `vfx.slash` / `vfx.impact`）**: 6 モード消滅・侵食（`burn`/`shatter`/`teleport`/`freeze`/`petrify`/`glitch`）・単体三日月斬撃エネルギー波・4 モード衝撃波＆十字星スパーク（すべて半透明ゼロ＆`emissiveMap` 発光対応）。
- **空・大気・天候新ノード 2 種（`draw.cloud` / `vfx.weather`）**: 3D 球塊法線＋`normalOverride` 出力の積乱雲／層雲／嵐雲（横スクロール完全ループ）と、完全シームレスループの雨＋水ハネ／雪／発光蛍／舞い散る花びら。
- **OKLCH ムードグレーディング（`pixel.grade`、全 82 ノード）**: 3 帯域連続 OKLCH カラールックアップ＋8 種シネマティックムードプリセット＋`snapPalette` ＆ 10 種ディザ量子化。
- **シネマティック 2D シーン合成エンジン v2（`compose` / `lighting` v2）**: 太陽／月方向連動エンティティ地面投影影（`lighting.castShadows`）・シーン全体の水面自動反転映り込みプレーン（`waterReflection`）・大気遠近法フォグ＆シームレス雲影ゴボ（`atmosphere`）・パレットロック HD-2D 照明（`lighting.paletteLock` / `--palette-lock`）。

### 完了条件

- [x] 代表作 3 種（`phoenix-slash-dissolve` 48×48 8F、`sky-citadel-clouds` 96×64 6F、`examples/scenes/moonlit-lake-shrine.scene.px.json` 320×192 6F）がすべて **100/100 (S)・`--strict` 警告 0・職人批評 v3 94〜96/100 (S)** を達成し、2026-12-07 に人間が OK 判定（`docs/PHASE20_REPORT.md`）。
- [x] 全 **82 ノード**が `examples/`（既存 53 基準画像 0 バイト一致＋新規 2 作＝計 55 基準画像）で網羅され、`samples/` 全 **50 プリセット**監査 0 エラー、`pnpm test`（35 ファイル 134 テスト）がすべて通る。

---

## Phase 21 表現力マスター拡張 II (1/4): Aseprite 級レイヤー合成 × 光学ブルーム × 指向性リムライト

- **`composite.layers` v2（Aseprite 級 6 新ブレンドモード × アニメ可能 `opacity` × ディザゲート × パレットスナップ）**: 既存 7 モード（0 バイト互換）に加え、`multiply` / `screen` / `add` / `overlay` / `softLight` / `clip`（下層不透明シルエット厳密クリッピング）の計 13 モードを搭載。レイヤー別 `opacity`・`dither`（`blueNoise` 等 10 種で半透明ゼロ透過）・`snapToPalette` に対応。
- **新ノード `pixel.bloom`（光学ブルームハロー＆4 芒スターグレア、83 番目）**: `emissive` / `luma` / `both` ソースからガウス径方向ハロー＋局所極大 4 芒スター光芒（`starLength` / `starAngle`）を放射。`insideOnly`・10 種ディザ・`snapToPalette`・`cleanOrphans` で半透明ゼロ・孤立ゼロのまま HD-2D `emissiveMap` も伝搬。
- **新ノード `pixel.rimlight`（指向性シルエットリムライト、全 84 ノード）**: 5×5 Sobel 外向き法線から指定逆光方向の外周 1〜2px へ鋭いリムハイライトを付与（`skipOutline` / `softenOutline` / `maskRamp` / `emissive` / `snapToPalette`、2 方向デュアル逆光対応）。

### 完了条件

- [x] 代表作 2 種（`neon-cyber-blade` 48×48 6F、`stained-relic-lantern` 48×48 6F）がともに **100/100 (S)・`--strict` 警告 0・職人批評 v3 97〜99/100 (S)** を達成し、2026-12-08 に人間が OK 判定（`docs/PHASE21_REPORT.md`）。
- [x] 全 **84 ノード**が `examples/`（既存 55 基準画像 0 バイト一致＋新規 2 作＝計 57 基準画像）で網羅され、`samples/` 全 **52 プリセット**監査 0 エラー、`pnpm test`（37 ファイル 138 テスト）がすべて通る。

---

## Phase 22 表現力マスター拡張 II (2/4): 絵画的ピクセル造形 × 布ドレープ × 自然風景

- **新ノード `draw.mountain`（多層アルプス・岩峰・メサ・火山連峰、85 番目）**: 4 スタイル（`alpine` / `craggy` / `mesa` / `volcanic`）・多層連峰（`ridges`）・蛇行尾根による太陽光/影の鋭い立体分割・標高＆陰影連動冠雪（`snowLine`）・横スクロール完全ループ・実 3D 法線（`normalOverride`）。
- **新ノード `draw.vine`（カテナリー垂れ下がり・壁登り・垂下カーテン有機ツタ、86 番目）**: 3 モード（`hanging` / `climbing` / `drape`）・孤立 1px ゼロの葉塊クラスター・小花＆自発光蕾（`flowerColor` / `flowerEmissive`）・ピン留め完全ループ風揺れ（`sway`）。
- **新ノード `draw.drape`（ピン留め点駆動の布ドレープ皺スカルプト、87 番目）**: 4 スタイル（`cape` / `curtain` / `banner` / `scarf`）・2 点以上 `pins` 駆動の立体放射ひだ＋解析 3D 法線（`normalOverride`）＋裾トリム帯＋完全ループ波打ち（後段 `pixel.shade` v2 `velvet`/`cloth` と直結）。
- **新ノード `pixel.stylize`（手描き筆触クラスター崩し＆異方性光沢帯、全 88 ノード）**: 2〜3px クラスター単位のシルエット揺らぎ（`edgeRoughness`）＆トーン境界筆触崩し（`toneBreakup`）＋髪・シルクのアーチ＆毛束ノッチ付き異方性光沢帯（`anisoSheen`・`maskRamp`・`specularMap` 連動）。

### 完了条件

- [x] 代表作 2 種（`valkyrie-cape-portrait` 56×56 6F、`alpine-vine-overlook` 96×64 6F）がともに **100/100 (S)・`--strict` 警告 0・職人批評 v3 96〜97/100 (S)** を達成し、2026-12-08 に人間が OK 判定（`docs/PHASE22_REPORT.md`）。
- [x] 全 **88 ノード**が `examples/`（既存 57 基準画像 0 バイト一致＋新規 2 作＝計 59 基準画像）で網羅され、`samples/` 全 **54 プリセット**監査 0 エラー、`pnpm test`（39 ファイル 143 テスト）がすべて通る。

---

## Phase 23 表現力マスター拡張 II (3/4): 聖堂建築 × 動的岸辺水景 × 樹木 v2

- **新ノード `draw.arch`（ゴシック建築＆ステンドグラス＆石柱＆城壁＆錬鉄柵、89 番目）**: 5 スタイル（`gothicArch` / `roseWindow` / `pillar` / `battlement` / `fence`）を立体 `heightMap`＋解析 3D 法線（`normalOverride`）＋ステンドグラス `emissiveMap` 自発光付きで生成。
- **新ノード `draw.water`（動的岸辺ピクセル水面、全 90 ノード）**: 3 モード（`pond` / `topDown` / `side`）で呼吸する岸辺白波フォーム帯・手描き水平ピクセル水紋＆きらめき・切り欠き蓮葉＆睡蓮・波法線・高 `specularMap` を完全ループ生成。
- **`draw.tree` v2（0 バイト完全後方互換拡張）**: 樹冠木漏れ日クラスター（`dapple`）・葉房ごとの位相差付き風そよぎループ（`swayAmp`）・桜花/木の実クラスター（`blossomColor` / `blossomDensity` / `blossomEmissive`）・3D 球塊法線（`writeNormal`）をオプトイン追加。

### 完了条件

- [x] 代表作 2 種（`cathedral-rose-sanctum` 64×64 6F、`sakura-pond-shrine` 64×64 6F）がともに **100/100 (S)・`--strict` 警告 0・職人批評 v3 94〜97/100 (S)** を達成し、2026-12-08 に人間が OK 判定（`docs/PHASE23_REPORT.md`）。
- [x] 全 **90 ノード**が `examples/`（既存 59 基準画像 0 バイト一致＋新規 2 作＝計 61 基準画像）で網羅され、`samples/` 全 **56 プリセット**監査 0 エラー、`pnpm test`（41 ファイル 147 テスト）がすべて通る。

---

## Phase 24 表現力マスター拡張 II (4/4・完結): 魔法陣＆ビーム VFX × 二次揺れ＆サブピクセル v2 × シーン Engine v3

- **新ノード `vfx.rune`（幾何学魔方陣・古代ルーン円環、91 番目）**: 4 スタイル（`arcane` / `celestial` / `hex` / `seal`）・外環/内環逆回転完全ループ・2.5D 接地楕円パース（`squashY`）・脈動・半透明ゼロ・HD-2D `emissiveMap` 発光。
- **新ノード `vfx.beam`（極太エネルギービーム・螺旋光線・雷撃、92 番目）**: 4 スタイル（`plasma` / `laser` / `arcane` / `lightning`）・白熱コア＋進行波うねり＋発射元オーブ＆4 芒フレア＋着弾スパークバースト＋10 種ディザ外縁ゲート＋`emissiveMap`。
- **新ノード `xform.sway`（根元ピン留め二次物理揺れ・フォロースルー追従、全 93 ノード）**: 4 辺ピン留め（`top`/`bottom`/`left`/`right`）・`u^stiffness` 鞭しなり・遅延位相（`waveLag`）＆パーツ間フォロースルー位相（`phase`）・3×3 多数決スーパーサンプリングで半透明ゼロ・全チャンネル＆`normalOverride` 完全保持。
- **`xform.subpixel` v2（0 バイト完全後方互換拡張）**: 0.25px 内部明度境界呼吸モード（`mode: "lumaBand"`）および最外周 1px 輪郭線ロック（`preserveOutline`）＋`normalOverride` 伝搬を追加。
- **シネマティック 2D シーン合成エンジン v3（`compose` / `lighting` v3）**: 指向性スポットライト＆ボリュームコーン光条（`angle` トラック対応 / `cone` / `softness` / `volumetric`）・シーン内蔵 6 種シームレス天候＆雨天水面自動波紋（`weather`）・パララックス深度別フォグ（`atmosphere.parallaxFog`）・シーン全体 OKLCH ムードグレーディング（`grade`）・四隅ビネット（`vignette`）。

### 完了条件

- [x] 代表作 3 種（`arcane-summon-beam` 64×64 8F、`breathing-valkyrie-subpixel` 48×48 8F、`examples/scenes/stormy-cathedral-harbor.scene.px.json` 320×192 6F）がすべて **100/100 (S)・`--strict` 警告 0・職人批評 v3 97/100 (S)** および Endesga32 29 色パレットロックを達成し、2026-12-09 に人間が OK 判定（`docs/PHASE24_REPORT.md`）。
- [x] 全 **93 ノード**が `examples/`（既存 61 基準画像 0 バイト一致＋新規 2 作＝計 63 基準画像）で網羅され、`samples/` 全 **58 プリセット**監査 0 エラー、`pnpm test`（43 ファイル 153 テスト）がすべて通る。

---

## Phase 25 表現力マスター拡張 III (1/4): キャラクター生命造形＆ポートレート表現（完了・人間 OK 済み）

- **新ノード `draw.eye`（表現豊かな瞳・眉・視線・まばたき、94 番目）**: 5 スタイル（`anime` / `pixel` / `fierce` / `serpent` / `glowing`）× 7 感情（`neutral` / `happy` / `angry` / `sad` / `surprised` / `wink` / `closed`）＋両目自動対称 `pair`＋視線追跡 `lookDir`＋頬紅＋`emissiveMap` 自発光。
- **新ノード `draw.hair`（流れる毛束＆接線 3D 法線レイヤー髪、95 番目）**: 6 スタイル（`bangs` / `ponytail` / `twinTails` / `flowing` / `spiky` / `braid`）・3 段テーパーベジェ毛束＋連続接線 3D 円筒法線（`normalOverride`）＋シームレス風揺れループ（`swayAmp`）。
- **新ノード `draw.wing`（多層羽根・竜膜翼・妖精翅・機械翼、全 96 ノード）**: 4 スタイル（`feathered` / `dragon` / `fairy` / `mech`）・左右対称 `pair`・羽端追従遅れ付き羽ばたき完全ループ（`flapAmp`）・解析 3D 法線 `normalOverride`・`emissiveMap` 発光。

### 完了条件

- [x] 代表作 2 種（`seraph-portrait-expressive` 64×64 8F、`crimson-dragon-wings` 64×64 8F）がともに **100/100 (S)・`--strict` 警告 0・職人批評 v3 94〜96/100 (S)** を達成し、2026-12-09 に人間が OK 判定（`docs/PHASE25_REPORT.md`）。
- [x] 全 **96 ノード**が `examples/`（既存 63 基準画像 0 バイト一致＋新規 2 作＝計 65 基準画像）で網羅され、`samples/` 全 **60 プリセット**監査 0 エラー、`pnpm test`（45 ファイル 157 テスト）がすべて通る。

---

## Phase 26 表現力マスター拡張 III (2/4): 紋様レリーフ × 2D 空間屈折 × 光学色収差・ホログラム（完了・人間 OK 済み）

- **新ノード `pattern.ornament`（対称彫刻レリーフ＆紋様、97 番目）**: 6 スタイル（`filigree` / `gothic` / `celtic` / `circuit` / `damask` / `runic`）× 5 対称軸（`none` / `x` / `xy` / `radial4` / `radial8`）・SDF 立体ベベル `heightMap`・解析 3D 法線 `normalOverride`・外周額縁 `border`・HD-2D 自発光 `emissive`。
- **新ノード `xform.displace`（ピクセル規律 2D 空間屈折＆歪み、98 番目）**: 6 モード（`heatHaze` / `shockwave` / `waterRefract` / `vortex` / `noiseWarp` / `map`）・3×3 多数決スーパーサンプリングで半透明ゼロ・新色ゼロ・全メタデータ＆`normalOverride` 完全保持・完全ループ対応。
- **新ノード `pixel.chromatic`（光学色収差・ホログラム・グリッチ FX、全 99 ノード）**: 4 モード（`aberration` / `radial` / `hologram` / `glitch`）・`preserveAlpha`・`snapToPalette`＋10 種ディザ・`emissive` 自発光連動。

### 完了条件

- [x] 代表作 2 種（`baroque-aegis-filigree` 56×56 6F、`cyber-holo-portal` 64×64 8F）がともに **100/100 (S)・`--strict` 警告 0・職人批評 v3 95〜97/100 (S)** を達成し、2026-12-09 に人間が OK 判定（`docs/PHASE26_REPORT.md`）。
- [x] 全 **99 ノード**が `examples/`（既存 65 基準画像 0 バイト一致＋新規 2 作＝計 67 基準画像）で網羅され、`samples/` 全 **62 プリセット**監査 0 エラー、`pnpm test`（47 ファイル 161 テスト）がすべて通る。

---

## Phase 27 表現力マスター拡張 III (3/4): 天球オーロラ × 岩崖・浮遊島 × 生態系ボタニカル（100 ノード突破・完了・人間 OK 済み）

- **新ノード `draw.sky`（記念すべき 100 番目 — 天球・星空・月・日食・オーロラ・星雲）**: 5 スタイル（`starryNight` / `aurora` / `eclipse` / `sunset` / `nebula`）・月齢制御 `moonPhase`・横シームレス `tile`・完全ループ極光＆星瞬き・HD-2D `emissiveMap` 自動出力。
- **新ノード `draw.rock`（天空浮遊島・層理岩崖・多面体巨石・鍾乳石・六角柱状節理、101 番目）**: 5 スタイル（`floatingIsland` / `cliff` / `boulder` / `stalactite` / `basalt`）・鋭利な面取り切子面解析 3D 法線 `normalOverride`・草/苔/雪天板 `capRamp`。
- **新ノード `draw.flora`（草むら・野花・発光キノコ群生・シダ・水辺ガマ＆葦・海底サンゴ、全 102 ノード）**: 6 スタイル（`grass` / `flowers` / `mushrooms` / `fern` / `reeds` / `coral`）・孤立 1px ゼロ面クラスター・完全ループ風揺れ `swayAmp`・解析 3D 法線 `normalOverride`・`emissiveMap` 自発光。

### 完了条件

- [x] 代表作 2 種（`aurora-floating-citadel` 96×64 6F、`bioluminescent-mushroom-grove` 64×64 6F）がともに **100/100 (S)・`--strict` 警告 0・職人批評 v3 95/100 (S)** を達成し、2026-12-09 に人間が OK 判定（`docs/PHASE27_REPORT.md`）。
- [x] 全 **102 ノード**が `examples/`（既存 67 基準画像 0 バイト一致＋新規 2 作＝計 69 基準画像）で網羅され、`samples/` 全 **64 プリセット**監査 0 エラー、`pnpm test`（49 ファイル 165 テスト）がすべて通る。

---

## Phase 28 表現力マスター拡張 III (4/4・完結): 超絶アクション VFX × シネマティック 2D シーン Engine v4（完了・人間 OK 済み）

- **新ノード `vfx.aura`（シルエット密着オーラ＆結界、103 番目）**: 5 スタイル（`kiFlame` / `barrier` / `sacred` / `shadow` / `electric`）・前後 Z 分離周回オーブ・前面オーバーレイ・半透明ゼロ・`emissiveMap` ＆入力 `normalOverride` 保持。
- **新ノード `vfx.explosion`（アーケード 2D 級 4 段階ピクセル爆発コレオグラフィ、104 番目）**: 4 スタイル（`fireball` / `plasma` / `holy` / `smokePlume`）・白閃光→立体入道炎球＆火花→黒煙膨張＆内照→三日月ディザ崩壊・球塊 3D 法線 `normalOverride` ＆温度連動 `emissiveMap`。
- **新ノード `vfx.trail`（エネルギーリボン＆軌跡、全 105 ノード）**: 4 スタイル（`ribbon` / `comet` / `spark` / `ribbonArc`）・`zHalf` 前後 Z 分離ラップ・先端白熱＆4 芒スターグレア・秩序ディザ尾消散・ループ/ワンショット両対応。
- **シネマティック 2D シーン合成エンジン v4（`compose` / `lighting` v4）**: 前景パララックス・フレーミング層（`foreground[]`）・シーン横断ゴッドレイ（`atmosphere.godrays`）・決定論的雷鳴フラッシュ＆天空稲妻（`weather.lightning`）・足元コンタクト AO 影（`lighting.contactShadows`）・カメラ振動（`camera.shake`）・シーン光学色収差（`chromatic`）。

### 完了条件

- [x] 代表作 3 種（`supernova-aura-paladin` 64×64 8F、`arcade-pixel-explosion` 64×64 8F、`examples/scenes/aurora-sky-sanctum.scene.px.json` 320×192 6F）がすべて **100/100 (S)・`--strict` 警告 0・職人批評 v3 94〜97/100 (S)** および Endesga32 28 色パレットロックを達成（`docs/PHASE28_REPORT.md`）。
- [x] 全 **105 ノード**が `examples/`（既存 69 基準画像 0 バイト一致＋新規 2 作＝計 71 基準画像）で網羅され、`samples/` 全 **66 プリセット**監査 0 エラー、`pnpm test`（51 ファイル 171 テスト）がすべて通る。

---

## Phase 29 Hybrid Pixel Studio & UX 刷新 (1/4): Nano Banana 3 ハイブリッド基盤 × AI 画像整数ドット絵コンパイラ（完了確認中）

- **純粋 TS ミクセル除去・整数グリッド復元エンジン（`packages/core/src/render/pixelize.ts`）**: 勾配エネルギー自己相関＋高調波折りたたみによる自動グリッド周期検出・透過フリンジ＆クロマキー＆偽市松模様背景除去・マルチフレーム足元アンカー安定化・OKLCH パレットロック量子化・アスペクト比維持＆選択的アウトライン＆2 パストロイダルシームレス化・分解レイヤー統合。
- **コアノード拡張（全 106 ノード）**: `image.load` v2（非破壊 AI 画像スナップ・パレットロック・フレーム安定化、0 バイト互換）および新ノード **`pixel.autoNormal`**（106 番目: 厳密ユークリッド SDF 膨張＋明度マイクロ凹凸による HD-2D 3D 法線＆自動自発光/光沢生成）。
- **新 CLI ＆ 姉妹ツール連携 ＆ MCP v3（全 20 ツール）**: `pxgraph ingest` / `import-ref` / `prompt` / `decompose --snap`・`charagraph` OKLCH AnimeRamp パレット統一ブリッジ（`--from-chara`）・MCP ツール `px_ingest` / `px_prompt_pack` / `px_scene_inspect`。

### 完了条件

- [x] 透過カットアウト・4F クロマキー足元ブレ・偽市松模様背景・`pixel.autoNormal` 4 モード標本、および代表作 `examples/hybrid-ai-knight-aura.px.json`（**100/100 S**・`--strict` 警告 0・職人批評 v3 **92/100 S**）を視覚検証（`docs/PHASE29_REPORT.md`）。
- [x] 全 **106 ノード**・全 **72 基準画像**（既存 71 基準画像 0 バイト一致）・全 **67 プリセット**監査 0 エラー・MCP v3 全 **20 ツール**・`pnpm test`（53 ファイル 178 テスト）がすべて通る。

---

## Phase 30〜33 RPG ツクール MZ 48px フル規格完結 & `data/Tilesets.json` 自動生成・パッチ（完了）

- **Phase 30**: MZ 48px A1〜A5/B〜E タイルセットパッカー（`pxgraph rpgmaker-tiles`・`blob47`/`wall16`・継ぎ目実機シミュレータ・4 方向歩行 `build`）。
- **Phase 31**: Tier 2 規格（`rpgmaker-chars` `!`/`!$` オブジェクト＆8 体まとめ＆`step4` 開閉、`rpgmaker-icons` `IconSet.png` 非破壊追記、`rpgmaker-faces` 4×2 顔グラ）。
- **Phase 32**: Tier 3 規格（`rpgmaker-window` 192×192 `Window.png` 6 テーマ＆`draw.nineSlice` 直接変換＆WCAG 検査、`rpgmaker-sv-actor` 9×6 18 モーション戦闘アクター）。
- **Phase 33**: Tier 4 規格（`rpgmaker-weapons` `Weapons1~3.png`・`rpgmaker-states`・`rpgmaker-balloon`・`rpgmaker-enemies`・`rpgmaker-battleback`）、`data/Tilesets.json` 8192 通行フラグ生成＆原子的 `--patch-mz-project`、MCP v4 全 27 ツール統合。

---

## Phase 34 グラフ言語＆CLI `fxgraph` パリティ・増分ビルドキャッシュ・MCP v5（完了）

- `canvas.frameDurations` / `clips.*.frameDurations`（ms 単位フレーム別再生時間：GIF / `.aseprite` / Godot 4 / Aseprite JSON / `preview` 全伝播）、ノード `disabled: true` 非破壊バイパス、トップレベル `groups`（Mermaid `subgraph`・`extends` 継承対応）。
- 静的 `lint`・`clean`・`part extract`（`partPlan`/`extractPartCst`＆0px 等価検証）・`compare`・`evolve`、`build` SHA-256 増分キャッシュ（`.pxgraph-cache.json`）、MCP v5 全 **30 ツール**。

---

## Phase 35〜36 `pxgraph editor` 大改修（Studio v4 完結・完了）

- **Phase 35（Part 1）**: マルチエンジン一括書き出しモーダル（`EngineExportModal`＋`POST /api/export-engine` 全 16 形式・ステージング原子公開＆symlink 遮断）、調整画面の 4 方向切替＆4 方向並列ストリップ・ライブ `critique` v3（pixel-crawl SVG 座標ハイライト＋4 背景 1x 実寸チップ）・`frameDurations` インライン編集、グラフ画面の検索可能 106 ノード折りたたみパレット・エッジ上挿入（`insertNodeOnEdge`）・ノードバイパス＆`M` キー・13 ブレンドモード＆`replaceNodeType`・折りたたみ可能 `groups`・GUI `部品化`。
- **Phase 36（Part 2）**: GUI Ingest Studio（`取込` タブ：ブラウザ完結 AI PNG → `pixelizeImage` ＋ `pixel.autoNormal` ＋ リアルタイム 2D ライト確認 → 新規 `*.px.json` 保存＆現グラフへ挿入）および Scene Studio 直接オートタイルペイント（`setSceneTileCell` / `PUT /api/scene/tile`）＆HD-2D 点光源ドラッグ（`setSceneLightPos` / `PUT /api/scene/light`）。

---

## Phase 37〜40 RPG ツクール MZ 実戦 HD-2D パイプライン・DSL 静的検証・4ch 品質監査（完了）

- **Phase 37**: 全 RPG Maker MZ エクスポータ（タイルセット・`!` キャラ・SV アクター・武器・エネミー・戦闘背景・単体 `export+rpgmaker`）の同期 4ch サイドカー（`.normal` / `.emissive` / `.specular`）出力と出力衝突検証強化。
- **Phase 38（MZ 運用構造改善 #1〜#4）**: `reportDir` / `--report-dir` ＆ `noContact` / `--no-contact` による `img/` クリーン分離、汎用単体画像ターゲット `kind: "image"`、16:9 ワイド戦闘背景（1280×720+）誤警告抑止＆`screenWidth`/`screenHeight`、統合 `hd2dManifest`（キャッシュ＆部分ビルド安全マージ対応）。
- **Phase 39（DSL・Lint・量産体験改善 #5〜#8）**: 式関数の静的検証（`W_EXPR_CLAMP_ORDER` / `W_EXPR_CLAMP_RANGE` / `W_EXPR_LERP_RANGE` / `W_EXPR_DIV_ZERO`）、`pattern.noise` の `threshold`＋`mask` 入力＆`L_LAYER_OCCLUDED` リント、`rpgmaker-sv-actor`/`image` の `variants`＋`nameTemplate`、`canvas.allowEdges`/`allowBottomEdge` ＆グラフ単位 `lintIgnore`。
- **Phase 40（HD-2D 4ch 品質確認 #9）**: 4ch 並置＋2D 点光源ブルーム合成＋定量品質監査カードの確認シート `*.hd2d.contact.png`、および `analyzeHd2dChannels` / `critiqueRender`（`pxgraph critique --hd2d-channels`）の 4ch 異常検知（`W_HD2D_EMISSIVE_FLOOD` / `W_HD2D_EMISSIVE_LEAK` / `C_HD2D_FLAT_NORMAL`）。

---

## Phase 41 商業レベル表現力 6 大強化（R1〜R3＋D1〜D3・全 109 ノード・MCP 31 ツール・完了）

- **R1 部位ローカル表面解決**: 遅延表面チャンネル（`partId`/`materialId`/`rampStep`/`surfaceU,V`/`featureId`/`provenance`/`partNames`）、トップレベル `surface`、`pxgraph.style.json` `resolveGrammar`、新ノード **`pixel.resolve`**（107 番目）、2 パス成分別時間軸ヒステリシス、`--show-provenance` 決定由来比較シート。
- **R2 色面単位パレット LUT 段照明**: シーン `lighting.mode: "lut"`・`lighting.lut`（共有マスターパレット 2〜255 色、色面クラスタ一体移動、法線別ファミリ選択、ワールド空間 `bounceProbe`、`*.lut.png`/`*.indexed.png`/`*.lut.json`/`*.lut.contact.png`）およびゼロ依存ランタイム `@pxgraph/runtime` `PxLutLightingRenderer`（WebGL2 `texelFetch` + Canvas2D フォールバック）。
- **R3 接触作画 × 操作中断遷移アクションリグ**: `drawings` / `contacts` / `clips.poses`（`use`/`contacts`/`cadence`/`impact`）/ `transitions`（`hubs`/`rules`/`carry`・`smearOnly` 自動生成）、CLI **`pxgraph transitions`**（全 54 コマンド）、MCP **`px_transitions`**（全 31 ツール）、ゼロ依存ランタイム `PxTransitionPlayer`。
- **D1 多視点プロキシ＆2D チート逆算**: 新ノード **`draw.proxyRig`**（108 番目、`front`/`side`/`q34`/`back` 交差ハル＋2D チート残差逆算・逆投影レイマーチ穴ゼロ描画・3D 法線出力・`--show-proxy` 8 方向＆矛盾ヒートマップ診断シート）。
- **D2 伏線破壊＆フォーメーション再編成**: 新ノード **`vfx.fractureEngrave`**（109 番目、フレーム 0 固定破片グラフ・彫り込み線＆発光亀裂・逆変換サンプリング穴ゼロ回転・1 対 1 フォーメーション配置・`--show-fracture` 5 段階診断シート）。
- **D3 シーン接点作画＆相互干渉エンジン**: シーン `couplings[]`（`immersion` 浸水屈折＆メニスカス＋`fgMask` 保護、`yielding` 前後 2 コマンド Z 分割押し分け、`interleave` 部位交互合成＆接触影、`scar` タイルマップ/エンティティ 4ch 傷・`*.couplings.contact.png`）。

---

## Phase 42 商業レベル表現力 II 5 大強化（E1〜E5・全 110 ノード・CLI 56 コマンド・MCP 33 ツール・完了）

- **E1 出自逆追跡・多層赤入れコンパイラ**: トップレベル `redlines` & `pxgraph.style.json corrections[]`/`redlineMaxRules`、反事実 3 層責任帰属（`tone`/`silhouette`/`surfaceGrammar`）、上流優先提案＆境界 6 サンプル、単一パス 4 階層スコープ解決・`E_REDLINE_CONFLICT`/`E_REDLINE_REGRESSION`、CST 書戻し＋昇格済み `pixel.patch` 無効化、CLI **`pxgraph redline`**・MCP **`px_redline`**・`critique` 赤入れ監査統合。
- **E2 空間バリュー予算＆構造省略ディレクター**: シーン `valueDirector`（4 階調ノタン V1..V4、ワールド座標固定 Detail-LOD 0..3・albedo+normal+specular 同期＆自発光保護、LUT `valueZone` 連携、コピーオンライト離散パレット行 `outlinePolicy` ＆ゼロ依存ランタイム `applyPxDiscreteOutlineRgba`、0px 歩行シマー監査、`compose --audit-value`）。
- **E3 形成履歴を持つ広域大筆背景＆到達時刻ウェーブ**: シーン `macroBrush`（`R_max` 厳密局所化 BFS・`"tilemap:cx,cy"` ハローチャンクハッシュ＆ドリフト検知・疎差分オーバーレイ）＆ `arrivalWaves[]`（静的 t=0 流れ距離逆算・ループ折り返し・`ambient` 手前停止・`compose --audit-macro`）。
- **E4 時間再構成・特別作画つきハーモニー静止融解決め絵エンジン**: グラフ/シーン共通 `harmony.presets`（合成前 `composite.layers` 多時刻再構成＆`locks[]`、判別共用体 `specialDrawings`、Core↔Runtime 共通 5 段階フォールバック決定表、完全不透明整数版画スタイル＋`buildFracturePlan` 剥離復帰、5 ティアストレス監査）、CLI **`pxgraph harmony`**・MCP **`px_harmony`**・ゼロ依存ランタイム `PxHarmonyPlayer`。
- **E5 世界内タイポグラフィ＆台詞・文字芝居エンジン**: 新ノード **`draw.dialogue`**（110 番目、`pxgraph.style.json typography`、翻訳耐性 `[beatId]...[/]` 意味タグ＆ロケール間パリティ警告 `W_LOCALE_BEAT_MISMATCH`、1× 誤読ガード、`DIALOGUE_EXTRA_GLYPHS`、`partIdTable` 予約、表面チャンネル出力＆`pixel.weather`/`vfx.fractureEngrave` 直結、シーン `weather.interactWithDialogue` 雨粒飛沫、`render --show-dialogue`、ゼロ依存ランタイム `PxDialogueActor`）。
