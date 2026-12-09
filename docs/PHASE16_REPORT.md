# Phase 16 検証レポート — Scene & Node Studio（GUI v3）× Live HMR & Playground × レトロ実機 ROM バイナリ出力

日付: 2026-12-07

## 1. 実装した機能

1. **レトロ実機 ROM バイナリ＆携帯機書き出し（`exportRomBinary` / `pxgraph export-rom` / MCP `px_export_rom`）**
   - 純粋 CPU・0 バイト決定的ハードウェアエンコーダ（`packages/core/src/render/romExport.ts`）＋ハードウェア比較シート（`packages/cli/src/rom.ts`）：
     - **NES（`--target nes`）**: 8×8 2bpp プレーナ `.chr`（16B/tile）＋2C02 64 色ハードウェアマスターパレット `.pal`（4B）＋タイルマップ `.map.bin`。
     - **Game Boy（`--target gb`）**: 8×8 2bpp インタリーブ `.2bpp`（16B/tile）＋DMG 4 階調 `.pal`＋`.map.bin`。
     - **SNES（`--target snes`）**: 8×8 4bpp プレーナ `.4bpp`（32B/tile）＋15-bit BGR555 リトルエンディアン `.pal`（32B）＋左右/上下反転ビット付き 16-bit BG タイルマップ `.map.bin`。
     - **GBA（`--target gba`）**: 8×8 4bpp リニアパック `.4bpp`（32B/tile）＋15-bit BGR555 `.pal`（32B）＋16-bit スクリーンブロック `.map.bin`。
     - **PICO-8（`--target pico8`）**: 公式 16 色パレット量子化・128×128 `__gfx__`＋即プレビュー実行可能な `__lua__` 付き実カートリッジ `.p8`。
     - **Playdate 1-bit（`--target playdate`）**: Bayer 4×4 秩序ディザ / 閾値切替の 1bpp パックバイナリ `.1bit.bin`（画像＋アルファマスク 2 プレーン）＋Playdate SDK 向け C ヘッダ `.playdate.h`＋1-bit LCD プレビュー PNG。
   - 書き出した**実バイナリ自身から逆デコードした `decoded` バッファ**を `*.rom.contact.png`（単機）および `*.all-roms.contact.png`（`--target all` 全 6 実機一覧比較）として可視化し、ビットプレーン・BGR555・ディザ・重複排除の正確性を視覚実証。
   - **MCP サーバー v2 拡張**: ツール数を 16 → **17 ツール**（`SERVER_INFO.version: "0.16.0"`）へ拡張し、`px_export_rom` を追加。

2. **Live HMR 開発サーバー（`pxgraph dev` + `@pxgraph/runtime` `PxHotReload`）& 静的自己完結 Web プレイグラウンド（`pxgraph playground`）**
   - **`@pxgraph/runtime` `PxHotReload`（`packages/runtime/src/hmr.ts`）**: ゼロ依存 SSE（`/__px_hmr`）ホットリロードクライアント。`asset-updated` 受信時にキャッシュバスティング付きでシート・法線・自発光・光沢テクスチャを自動再読込し、ページリロードなしで実行中ゲームへ即時反映。
   - **`pxgraph dev`（`packages/cli/src/dev.ts`）**: `127.0.0.1` 限定 HTTP + SSE サーバー。`*.px.json` 保存検知時に該当アセットのみ数十 ms で再描画し、内蔵 Live HMR Studio ダッシュボードおよび外部ローカルゲームへ配信。
   - **`pxgraph playground`（`packages/cli/src/playground.ts` + `playground-entry.ts` → `playground-core.js`）**: ブラウザ向け CPU レンダラ IIFE バンドル＋指定アセット群（`style` / `extends` 親グラフ含む）を **1 本の HTML ファイル（約 539 KB）** へインライン同梱。`file://` 直開き・外部通信ゼロの完全オフライン環境で、`params` スライダ/カラー編集・時代ルック切替・JSON 直接編集・品質スコア＆AI 職人批評 v3・1x/シルエット/明度/3×3 タイル・PNG 保存が動作。

3. **Scene & Node Studio（GUI エディタ v3 — `packages/editor` + `packages/cli/src/editor/server.ts`）**
   - **ライブ 2D シーンエディタ（`シーン` タブ / `SceneScreen.tsx` + `GET /api/scenes` / `POST /api/scene/render` / `PUT /api/scene/entity`）**: `*.scene.px.json` をライブ合成し、4 時間帯ライティング（`day` / `sunset` / `twilight` / `midnight`）・時代ルック・アニメーション再生・エンティティピンのドラッグ＆数値直接編集（`setSceneEntityPos` CST 最小差分書き戻し）を実現。
   - **左右スワイプ A/B 比較モード（`TuneScreen.tsx`）**: `A/B 比較` で現在フレームを Snapshot A として固定し、ドラッグ可能なシアン分割線＋スライダで **左 = 固定 A（原画等） / 右 = 現在 B（編集後・ルック変更後）** を排他クリップ比較＆差分画素数をリアルタイム表示。
   - **ドープシートキー直接編集（`TuneScreen.tsx` + `setKeysArrayAtPath` CST）**: 実グラフのタプル `keys`（`[[at, value, ease?], ...]`）を自動抽出し、セルクリックで値・イージング（全 8 種 `EASING_NAMES`）の更新・キー追加・削除を CST 最小差分でファイルへ書き戻し。
   - **ノードカード中間サムネイル強化（`GraphScreen.tsx`）**: 全ノードカードに背景連動チェック盤付き中間レンダリングサムネイル＋画素数/色数テレメトリ表示＋グラフ画面内フレーム送りバーを搭載。

---

## 2. 視覚検証と反復改善ログ

1. **実機 ROM 6 プラットフォーム比較シート（`hero-base` / `voxel-tank` / `rpg-cottage`）**:
   - `rpg-cottage` SNES ROM（1032B、29/36 ユニークタイル、15 色 BGR555）は原画と視覚的にほぼ同一、`hero-base`・`voxel-tank` も NES（269〜317B）・GB DMG 4 階調・SNES/GBA 4bpp・PICO-8 `.p8`・Playdate 1-bit Bayer4 がすべて実バイナリ逆デコードで鮮明に再現されることを目視確認。
2. **Dopesheet `keys` 形式の完全整合**:
   - 初回テストでグラフ仕様のタプル形式 `[[at, value, ease?], ...]` とオブジェクト形式の差異を自動検出。`setKeysArrayAtPath` と `TuneScreen.tsx` の両方を `pxgraph` 正式タプル形式＋全 8 イージング（`EASING_NAMES`）へ統一し、全既存アニメグラフでキー直接編集が動くよう改善。
3. **実 Chromium E2E 5 画面の目視ポリッシュ**:
   - 初回 5 枚の E2E スクリーンショットを精査し、(a) `dev` ヘッダバッジ折り返し防止（`white-space: nowrap`）、(b) A/B スワイプ比較の右キャンバス排他クリップ（シルエット移動時もゴーストゼロ）、(c) `SceneScreen` ツールバーを `.px-head` 単一行スタジオバーへ整形する 3 点を即座に修正・再撮影して確認完了。

---

## 3. テスト・品質検証結果

| 項目 | 結果 |
|---|---|
| `pnpm build`（esbuild 5 バンドル＋4 パッケージ厳格型検査） | **0 エラー** |
| `pnpm test`（全スイート＋決定性＋Playwright 実 Chromium E2E 4 シナリオ） | **27 ファイル / 117 テスト 100% 通過** |
| `examples/` 基準画像回帰テスト | **全 47 グラフ・47 基準画像 0 バイト一致** |
| `samples/` 全プリセット一括監査 | **全 42 プリセット 0 エラー** |
| レトロ実機 ROM バイナリ書き出し | **全 6 実機（NES / GB / SNES / GBA / PICO-8 / Playdate）0 バイト決定性＆実バイナリ逆デコード検証済み** |
| MCP サーバー v2 | **全 17 ツール＋3 リソース動作確認済み** |
