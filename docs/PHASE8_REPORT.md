# Phase 8 完了レポート — AI ファースト次世代体験＆GUI 協業アップデート

実施日: 2026-12-06

## 1. 実装サマリー

Phase 8 では、AI エージェント（CLI / MCP）と人間（ローカル GUI エディタ）の協業体験および既存プロジェクトへの導入性を一気に引き上げる 4 本柱を実装しました。

### A. ネイティブ Stdio JSON-RPC 2.0 MCP サーバー（`pxgraph mcp`）
- **実装**: `packages/cli/src/mcp.ts`（外部依存ゼロ・純粋 TypeScript）
- **トランスポート**: MCP 2024-11-05 標準の改行区切り JSON-RPC と LSP 互換 `Content-Length` ヘッダ方式の両方を自動判別して応答。
- **7 ツール**:
  - `px_nodes`: ノード一覧・詳細仕様
  - `px_validate`: ファイル／インライン JSON の構文・型・範囲・参照・共有スタイル検証
  - `px_render`: 描画＋多面確認シート PNG（暗/明）を **base64 インライン `image` コンテンツブロック** として返却し、同時に診断・品質スコア JSON を返却（`node` / `set` / `clip` / `variant` / `look` / `showValue` / `showAnchor` / `theme` / `outDir` 対応）
  - `px_score`: 0〜100 点・S〜D ランク採点と改善ヒント
  - `px_set`: CST 最小差分更新＋再検証付き安全保存（失敗時ロールバック）
  - `px_diff`: 2 ファイルまたは `set` 変更前後の視覚差分シート PNG（インライン）＋差分統計 JSON
  - `px_check_world`: フォルダ横断の世界観一貫性レポート JSON ＋ 1:1 スケール並べ比較シート PNG（インライン）
- **3 リソース**: `pxgraph://skill`（`SKILL.md`）、`pxgraph://format`（`format.md`）、`pxgraph://nodes`（全 52 ノード自動生成カタログ）。

### B. プロジェクト横断チェッカー＆1:1 スケール比較シート（`pxgraph check-world <dir>`）
- **実装**: `packages/cli/src/world.ts`
- **一貫性検査**: 最頻光源方向からの逸脱（`W_WORLD_LIGHT`）、輪郭方針の差異（`W_WORLD_OUTLINE`）、共有スタイル `pxgraph.style.json` パレット準拠率低下（`W_WORLD_PALETTE`）を検出し、`--strict` で CI ゲート化可能。
- **1:1 実寸比比較シート（`world-lineup.contact.png` / `.light.png`）**: `CHAR` / `PROP` / `ITEM` / `VFX` / `UI` / `TILE` / `BG` のカテゴリ行ごとに共通 3x 実寸比＋共通接地ラインで全素材を横並び出力（大型オートタイルシートは `1X` / `2X` 明記で一覧性を維持）。
- **実測（`samples/` 全 26 素材）**: 平均スコア **98/100**、標準光源 `[-1,-1]`、標準輪郭 `selective/conn4`。実際に光源方向が異なる 2 素材（`tile-water-animated`, `vfx-campfire-loop` の `[0,-1]`）を自動検出。

### C. 既存アセット逆取り込み（`pxgraph trace` / `pxgraph import-aseprite`）
- **実装**: `packages/cli/src/import.ts`（純粋 TS＋Node 標準 `zlib` のみ）
- **`pxgraph trace <image.png>`**: 単体 PNG および横並びアニメーションストリップ（`--frames N`）を知覚輝度順パレット＋編集可能な `draw.grid` グラフへ決定的逆変換（`examples/assets/gem.png` 16×16・7 色を 1 ピクセル誤差ゼロで可逆変換確認）。
- **`pxgraph import-aseprite <file.aseprite>`**: `.ase` / `.aseprite` 公式バイナリ仕様（128B ヘッダ・Layer `0x2004`・Cel `0x2005`［raw / linked / zlib 圧縮・8/16/32bit］・Palette `0x2019`・Tags `0x2018`）を自前実装し、可視レイヤー合成済みフレーム＋タグ由来の `clips` 付き `*.px.json` へ変換。

### D. GUI エディタ協業アップデート（`pxgraph editor`）
- **共有スタイル同期**（`packages/core/src/editor-api.ts`, `packages/cli/src/editor/server.ts`, `packages/editor/src/model/graph.ts`）: `GraphResponse.styles` 経由で `pxgraph.style.json` を配信・ファイル監視。`iso-castle-block.px.json` 等の共有スタイル参照グラフがエラー 0 で開け、スタイル由来のパレットも 1px クイック選択チップに並ぶ。
- **AI 外部編集レビューバー**（`packages/editor/src/sync/document.ts`, `canvas.ts`, `TuneScreen.tsx`）: SSE 経由で外部（AI 等）の変更を検知するとステージ上部にレビューバーが自動出現。差分画素数（例: `差分 159 px`）・**差分ハイライト**（マゼンタ／琥珀オーバーレイ）・**変更前を表示**・**外部変更を元に戻す**（ワンクリック復元＆Undo 可能）・**確認済み**を提供。
- **リアルタイム 2D 法線ライト（`2Dライト`）**: `output.sheet.normal` 出力またはオンザフライ `generateNormalMap` を用い、拡大・1x 双方のプレビューでマウス追従トーチ光源をリアルタイム照光。
- **時代別ルック切替（`ルック`）**: 編集画面から原画 / FC / GameBoy / SNES / HD-2D / PICO-8 / Sweetie16 を即時プレビュー。
- **タッチアップ強化**: 4 連結 **バケツ塗りつぶし**（1 ステップ Undo 可能な CST 書き戻し）および **左右対称ミラー描画（`対称`）**（中央対称軸ガイド表示＋ペン／消しゴム／バケツ連動）。

---

## 2. 視覚検証で発見・修正した点

1. **`world-lineup.contact.png` のラベル途切れとオートタイル倍率バランス**:
   - 初回確認で長い名前（`DASH-SLASH-KNI`, `RUNEBLADE-MAGI`, `PARALLAX-HORIZ`）が 14 文字制限で 1〜2 文字欠けており、64×64 オートタイルが 3x 表示で周囲タイルより過大だった。
   - ラベル上限を 18 文字へ広げ、全展開オートタイルを `1X`（幅>96px）/ `2X`（幅≤96px）に統一してキャプションへ倍率バッジを明記したことで、全 26 素材の名称とサイズ比が一目で読める状態になった。
2. **ライブ Chromium GUI スクリーンショット 3 種の目視検証**:
   - `editor-2d-light.png`: 共有スタイル読み込み「問題なし」・黄金トーチレティクル追従・1x 実寸カード連動のリアルタイム 2D 陰影を確認。
   - `editor-look-gb.png`: GameBoy 4 色（診断バー `色数 4色`）への即時変換とレイアウト崩れゼロを確認。
   - `editor-ai-diff.png`: 外部 AI 編集（`roofColor` 変更）を SSE 検知し、屋根・旗の厳密 159px のみがマゼンタ強調されること・ワンクリック復元で元ファイルへ戻ることまで確認。

---

## 3. 自動テスト・回帰検証結果

- `pnpm build`（esbuild + strict TypeScript 型チェック、`any` ゼロ）: **合格**
- `pnpm test`: **全 12 テストファイル / 63 テスト合格（11.40s）**
  - 新規追加 `packages/cli/test/phase8.test.ts`（5 テスト）:
    1. MCP JSON-RPC 2.0 ユニットテスト（7 ツール＋3 リソース・インライン PNG マジックヘッダ検証）
    2. `pxgraph mcp` 実子プロセス Stdio テスト（改行区切り＋`Content-Length` 併用）
    3. `pxgraph check-world`（26 素材ラインナップ＋光源不一致 `W_WORLD_LIGHT` 検出）
    4. `pxgraph trace`（単体 PNG 可逆変換＋2F ストリップ）＆ `pxgraph import-aseprite`（実バイナリ `.aseprite` zlib 圧縮 Cel＋Tags→`clips`）
    5. Playwright Chromium GUI エディタ E2E（共有スタイル・2D ライト・GameBoy ルック・左右対称ミラーペン・バケツ塗りつぶし・AI SSE 視覚差分レビュー＆ワンクリック復元）
  - 既存全 31 ベースライン（`examples/expected/`）: **0 バイト一致（回帰ゼロ）**
  - `pxgraph audit samples/`: **26 素材 / 0 エラー / 平均 98/100**
