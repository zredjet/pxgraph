# Phase 29 検証レポート: Nano Banana 3 ハイブリッド基盤 × AI 画像整数ドット絵コンパイラ × HD-2D 自動法線

日付: 2026-12-09  
対象: `pxgraph` Phase 29（全 **106 ノード**［`pixel.autoNormal` 追加］、既存 71 基準画像 0 バイト完全後方互換＋新規 1 基準画像＝計 **72 基準画像**、全 **67 プリセット**、MCP サーバー v3 **全 20 ツール**、Nano Banana 3＆姉妹ツール `charagraph` パレット統一ブリッジ）

---

## 1. 実装した機能

### 1.1 純粋 TS AI 画像 → 整数ドット絵コンパイラ（`packages/core/src/render/pixelize.ts`）
- **自動グリッド周期検出（`detectPixelGrid`）**: X/Y 勾配エネルギーの ±1px ミクセル揺らぎ許容ピーク評価＋高調波（2×/3×）折りたたみにより、高解像度 AI 生成画像（Nano Banana 3 等）から論理ドット幅を正確に自動推定。適応グリッドカットで非均一ミクセルのドリフトを吸収する。
- **スマート背景除去＆半透明フリンジ浄化（`removeBackgroundAndFringe`）**:
  - ネイティブ透過 PNG の半透明ハローを硬質 2 値化（半透明ゼロ保証）。
  - 単色・クロマキー（純緑/マゼンタ＋クロマ上に落ちた半透明暗影＆スピル抑制）・AI 偽市松模様背景を自動検出してフラッドフィル除去。
- **マルチフレーム自動スライス＆足元アンカー安定化（`stabilizeSpriteFrames`）**: 1×N / R×C スプライトシートからフレームを切り出し、全コマの足元ベースライン（`foot`）または重心（`center`）を共通アンカーへ整数整列してジッターを解消。
- **OKLCH パレットロック量子化＆高品質ドット仕上げ**: `endesga32`/`pico8`/`sweetie16` 等プリセット・`pxgraph.style.json`・`charagraph`（`--from-chara`）の OKLCH 5 色 `AnimeRamp` パレット・または OKLab k-means++ 自動減色＋秩序ディザ＋孤立 1px 掃除＋アスペクト比維持（`fitMode: "contain"`）・余白トリム・1px 選択的アウトライン（`--selout`）・ジャギー整理（`--clean-jaggies`）・2 パストロイダルシームレス化（`--tileable`）に対応。
- **レイヤー分解一括取り込み（`buildIngestedLayersGraph` / `--layers --scene`）**: Nano Banana 3 の分解レイヤー PNG 群を 1 つの `composite.layers` 構造 `*.px.json` またはパララックス `*.scene.px.json` へ自動統合。

### 1.2 コアノード拡張（105 → 106 ノード・既存 0 バイト完全後方互換）
- **`image.load` v2**（`packages/core/src/nodes/image/load.ts`）: オプトインの `pixelize` / `targetSize` / `sampleMode` / `removeBg` / `alphaThreshold` / `paletteLock` / `maxColors` / `dither` / `cleanOrphans` / `stabilize` を追加（既定値では既存実装と 0 バイト完全一致）。高解像度 AI 生 PNG を非破壊にスナップしながら後段の `pixel.autoNormal` / `vfx.aura` / `pixel.rimlight` / `pixel.bloom` へ流し込める。
- **新ノード `pixel.autoNormal`（106 番目）**（`packages/core/src/nodes/pixel/autoNormal.ts`）: Felzenszwalb-Huttenlocher $O(W \times H)$ 厳密ユークリッド内側距離場（SDF 膨張）＋明度マイクロ凹凸から、4 モード（`hybrid` / `inflated` / `bevel` / `luma`）で HD-2D 3D 法線マップ（`normalOverride`）と高輝度/高彩度ベースの自動自発光（`emissiveMap`）・光沢（`specularMap`）を生成する。

### 1.3 新 CLI コマンド・姉妹ツール連携・MCP サーバー v3（17 → 20 ツール）
- **`pxgraph ingest`（別名 `pixelize`）** & **`pxgraph import-ref`**（`packages/cli/src/ingest.ts`）: 単体・スプライトシート・分解レイヤー群を 3 面比較確認シート（`*.ingest.contact.png`: RAW AI INPUT / SNAPPED PIXEL ART / HD-2D AUTO NORMAL）付きで `*.px.json` へコンパイル。
- **`pxgraph prompt`**（`packages/cli/src/prompt.ts`・`packages/core/src/render/promptPack.ts`）: `*.px.json` や `pxgraph.style.json` / `*.chara.json` から厳密 HEX パレット＆4x 参照シート PNG 付きの Nano Banana 3 プロンプトパックを完全オフライン生成（`--generate` 明示指定かつ `GEMINI_API_KEY` 設定時のみ Gemini Interactions API へ直接リクエスト＋`--auto-ingest` 連結可能）。
- **`pxgraph decompose` v2**（`packages/cli/src/decompose.ts`）: `--snap WxH|auto`・`--remove-bg`・`--palette`・`--from-chara` を統合し、高解像度 AI 画像から直接パラメトリック分解可能に。
- **`charagraph` パレット統一ブリッジ**（`packages/core/src/graph/charaPalette.ts`）: `--from-chara <hero.chara.json>` で OKLCH `AnimeRamp` 5 色パレットを抽出し、`ingest` / `import-ref` / `decompose` / `recolor` / `prompt` 全体でパレットを統一。
- **MCP サーバー v3（全 20 ツール）**（`packages/cli/src/mcp.ts`）: `px_ingest`・`px_prompt_pack`・`px_scene_inspect` を追加（比較シート・参照シート・シーン合成 PNG をすべて base64 インライン返却）。

---

## 2. 視覚検証＆代表作結果

4 種の検証ボード（透過カットアウト / 4F クロマキー＋足元ブレ安定化 / 偽市松模様除去 / `pixel.autoNormal` 4 モード比較）および代表作 `examples/hybrid-ai-knight-aura.px.json` を暗背景・明背景・HD-2D 4 チャンネル・バリアント・GIF で目視確認した。

| 検証対象 | 入力 → 出力 | `score` | `--strict` 警告 | 主な確認項目 |
|---|---|---:|---:|---|
| 透過カットアウト（ミクセル＋半透明フリンジ） | `320×320 (9,498色, 半透明3,384px)` → `40×40 (17色, 半透明0)` | **93/100 (S)** | **0** | `8×8` ピッチ完全自動検出、Endesga32 ロック、HD-2D 自動法線 |
| 4F クロマキー＋足元ジッターシート | `768×192 (7,537色)` → `24×24 4F (16色)` | **95/100 (S)** | **0** | クロマ緑＆緑暗影完全除去、全 4 コマ足元ベースライン完全整列 |
| 偽市松模様背景カットアウト | `192×192 (3,648色)` → `24×24 (9色)` | **95/100 (S)** | **0** | 偽灰白チェッカー完全除去、`8×8` ピッチ自動検出、Sweetie16 ロック |
| `examples/hybrid-ai-knight-aura.px.json` | `320×320` 生 PNG → `64×64 6F` ハイブリッド聖騎士（25 色） | **100/100 (S)** | **0** | `image.load` v2＋`pixel.autoNormal`＋`vfx.aura`＋`vfx.trail` 2.5D ラップ＋`pixel.rimlight`＋`pixel.bloom`（職人批評 v3 **92/100 S**・`frost`/`crimson` バリアント） |

---

## 3. テスト・同期・後方互換性確認

- `pnpm docs:nodes`: 全 **106 ノード**を `docs/NODES.md` へ自動生成確認。
- `pnpm skill:sync`: 全 **62 レシピ**＋全 **67 プリセット**を `skills/pxgraph/` へ同期確認。
- `pxgraph audit samples/`: 全 **67 プリセット** 0 エラー（平均 99/100）。
- `pnpm test`: 全 **53 ファイル / 178 テスト 100% 合格**。既存 71 基準画像＋新規 1 基準画像（計 **72 基準画像**）および既存 4 シーンの 0 バイト完全後方互換を確認。
