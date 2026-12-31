# Phase 7 検証レポート：世界観・環境・アートディレクション

実施日: 2026-12-06

## 1. 実装した機能一覧

### 環境・遠近感・タイポグラフィ
1. **`pattern.autotile` 強化（崖・段差＆2 地形ブレンド）**
   - [autotile.ts](../packages/core/src/nodes/pattern/autotile.ts)
   - `cliffHeight`（南側露出辺の地層岩壁＋垂れ草オーバーハング影）、`cliffRamp` / `cliffColor`、`blendMode: "none" | "dither" | "shore"`、`underRamp` / `underColor`、`foamColor` を追加。
   - 既定値（`cliffHeight: 0, blendMode: "none"`）では既存オートタイル基準画像と 0 バイト一致。
2. **新ノード 4 種（全 48 種 → 全 52 種）**
   - **`draw.isoBox`** ([isoBox.ts](../packages/core/src/nodes/draw/isoBox.ts)): 純粋 2:1 アイソメトリック（等角投影）ブロック・建築。天面・左壁・右壁別ランプ、垂れ草/屋根リップ（`topLip`）、稜線ハイライト（`innerEdge`）、面別 `layerId`＋高さマップで `pixel.shade`・2D 法線マップと連動。
   - **`pattern.isoTile`** ([isoTile.ts](../packages/core/src/nodes/pattern/isoTile.ts)): 2:1 アイソメ地面ダイヤタイル（`mode: "single"` 浮島スラブ / `mode: "grid"` 全面敷き詰め、`flat`/`checker`/`stone`/`grass`）。
   - **`draw.text`** ([text.ts](../packages/core/src/nodes/draw/text.ts)): 内蔵ビットマップフォント（`3x5` / `5x7` / `8x8`）による外部フォント不要・完全決定的なピクセル文字描画。ランプ縦グラデ・1px 縁取り・ドロップ影・文字別波打ちアニメ（`waveAmp`/`waveFreq`）に対応。
   - **`pixel.look`** ([look.ts](../packages/core/src/nodes/pixel/look.ts)): 時代別・ハード別アートディレクションルック変換（`none` / `fc` / `gb` / `snes` / `hd2d` / `pico8` / `sweetie16`）。CLI の `--look` / `--all-looks` とも単一実装（`applyLookToBuffer`）を共有。
   - `StringParam`（`p.string`）をコア・コンパイラ・GUI インスペクタ（[Inspector.tsx](../packages/editor/src/ui/Inspector.tsx)）へ統合。

### 統一アートディレクション・視差多層・`pxgraph preview` 強化
3. **プロジェクト共通スタイル (`pxgraph.style.json` / トップレベル `style`)**
   - [style.ts](../packages/core/src/graph/style.ts) / [compile.ts](../packages/core/src/graph/compile.ts) / [loaders.ts](../packages/cli/src/loaders.ts)
   - 複数グラフからマスターパレット（`palette`）、共通 `params`、`defaults.shade` / `defaults.outline`、既定 `look` を継承。グラフ固有の定義が優先し、スタイル由来の未使用色・パラメータでは誤警告を出さない。欠損・不正時は `E_STYLE`。
   - `pxgraph presets copy` は参照している `pxgraph.style.json` も自動で同伴コピーする。
4. **視差スクロール多層背景（トップレベル `parallax`）**
   - `parallax: [{ "node": "<id>", "name"?: "...", "speed": 0.25 }, ...]` を検証（未知ノードは `E_PARALLAX`）し、`pxgraph render` で各層 PNG（`layers/00_*.png`）、`<name>.parallax.json`、および層一覧確認シート（`<name>.parallax.contact.png`）を同時出力。
5. **CLI 時代別ルック＆`pxgraph preview` 強化**
   - `pxgraph render --style <file> --look <preset> --all-looks`（原画 / FC / GB / SNES / HD-2D の 5 時代比較シート生成）。
   - [preview.ts](../packages/cli/src/preview.ts): 外部通信ゼロの単一 HTML 内に **リアルタイム 2D 法線ライトのプレビュー**（`2Dライト` トグル＋マウス追従／自動旋回トーチ光源のタンジェント法線＋Blinn-Phong ライティング）および **インタラクティブ パララックス実演タブ**（整数ドット拡大・速度スライダー・ドラッグカメラ・層別 ON/OFF）を追加。

---

## 2. 代表作 4 種の品質・診断結果

共通スタイル [examples/pxgraph.style.json](../examples/pxgraph.style.json)（`fantasy-16bit`）を全 4 作で共有し、世界観の一貫性を検証した。

| 代表作 | サイズ / F | 色数 | バリアント / ルック | 特殊出力 | 警告 | 品質スコア |
|---|---|---:|---|---|---:|---|
| [iso-castle-block.px.json](../examples/iso-castle-block.px.json) | 48×48 / 1F | 24 | 4 勢力 + 5 時代ルック | 2D 法線マップ | **0** | **100 / 100 (S)** |
| [parallax-horizon.px.json](../examples/parallax-horizon.px.json) | 96×48 / 4F loop tile | 17 | 4 時間帯 (`twilight`/`sunset`/`daylight`/`midnight`) | 4 層 PNG + `parallax.json` + GIF | **0** | **100 / 100 (S)** |
| [rpg-sign-banner.px.json](../examples/rpg-sign-banner.px.json) | 64×32 / 4F loop | 9 | 4 看板カラー (`oak`/`royal`/`crimson`/`jade`) | `pixel.look(snes)` + GIF | **0** | **100 / 100 (S)** |
| [cliff-island-autotile.px.json](../examples/cliff-island-autotile.px.json) | 192×64 / 47 枚 blob | 11 | 4 バイオーム (`meadow`/`autumn`/`frost`/`volcano`) | 2D 法線マップ | 2（全面タイル仕様） | **85 / 100 (A)** |

---

## 3. 視覚確認から発見・改善したポイント

1. **大型アニメタイル（96×48 等）の確認シート Row 2 オーバーフロー修正**
   - `parallax-horizon`（96×48・4F・`tile: true`）の初回確認シートを目視した際、Row 2 の `3x3` 縮小パネルが `fw * 3 > cellW` で隣接パネルへはみ出す不具合を発見。[contact.ts](../packages/cli/src/contact.ts) に `fits3x3` 判定を入れ、大型タイル時は **1/2 オフセット水平折り返し継ぎ目検査（`SEAM CHECK HALF-WRAP`）** を描画するよう修正した。
2. **`iso-castle-block` の窓・扉配置とパレイドリア回避**
   - 初回描画で左右窓＋正面角の扉が顔（`°o°`）に見えたため、木製アーチ扉を左面、暖かい発光窓 2 連を右面、屋根上へ金の旗竿と真紅の旗を配置し直し、タクティクス RPG 建築として自然な立体シルエットへ仕上げた。
3. **`parallax-horizon` 遠景城シルエットの洗練**
   - 中景の城（`distantKeep`）を 2 塔から中央尖塔＋左右小塔の 3 塔シルエットへ広げ、遠景のファンタジー城として 1x でも瞬時に読める形にした。
4. **`pixel.look` モジュール循環初期化の回避**
   - esbuild バンドル時に `look.ts -> palettes.ts -> ops.ts -> registry.ts -> look.ts` のトップレベル循環参照が発生したため、`getPresetPalette()` の遅延キャッシュ初期化へ改め、決定性を保ったまま安全に解消した。

---

## 4. テスト・監査・実機 E2E 結果

- **全テスト (`pnpm test`)**: **11 ファイル / 58 テスト全通過**
  - 新規 [packages/core/test/phase7.test.ts](../packages/core/test/phase7.test.ts)（7 テスト）：全 52 ノード登録、`pxgraph.style.json` 継承＆`E_STYLE`、`pattern.autotile` 崖＆2 地形ブレンド、`draw.isoBox` / `pattern.isoTile`、`draw.text`（3×5/5×7/8×8＋波アニメ）、`pixel.look` 全 7 プリセット（GB 4 色以下保証）、`parallax` 検証＆`E_PARALLAX`、代表作 4 種のスコア検証。
  - 新規 [packages/cli/test/phase7.test.ts](../packages/cli/test/phase7.test.ts)（2 テスト・Playwright Chromium E2E 含む）：`--look` / `--all-looks` / パララックス層出力 / `presets copy` スタイル同伴コピー、さらにオフライン `pxgraph preview` の **リアルタイム 2D 法線ライト (`2Dライト`)**・**パララックス実演タブ**・**崖付き 47 枚オートタイル島** を Chromium 実機で操作・検証しスクリーンショット目視確認済み。
  - **基準画像一致**: 既存 27 件（0 バイト変更なし）＋新規 4 件＝**全 31 基準画像 0 バイト一致**、全 52 ノード 100% 網羅。
- **プリセット＆スキル同期**: `samples/` 全 26 素材（`pxgraph audit samples/` **エラー 0・平均スコア 98/100**）。`pnpm docs:nodes`（52 ノード）・`pnpm skill:sync`（22 レシピ・26 プリセット＋`pxgraph.style.json` 同期）実行済み。
