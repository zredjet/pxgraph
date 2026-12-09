# Phase 4 検証レポート（ゲーム連携・メガアトラス・プリセット集・実機デモ検証）

実施日: 2026-12-06

## 1. 実装した機能一覧

| 項目 | ファイル | 内容 |
|---|---|---|
| エンジン別書き出し | `packages/cli/src/export.ts` | `render --format sheet\|texturepacker\|godot\|aseprite`（複数同時指定可）。Godot 4 `SpriteFrames (.tres)`・`TileSet (.tileset.tres)`（16/47 枚 `terrains_peering_bit`・`CanvasTexture` 法線ペア・`texture_filter = 1`・`project.godot` 自動検出）、TexturePacker JSON（Phaser/PixiJS `animations` + `normal_map`）、Aseprite JSON（`frameTags` + 9-slice `slices`）、統合 `--manifest` |
| 型付きカタログ生成 | `packages/cli/src/codegen.ts` | `--codegen ts\|gd`（TypeScript `PX_CATALOG` / GDScript `class_name PxCatalog`）。完全決定的 |
| メガアトラス化 | `packages/cli/src/pack.ts` | `pxgraph pack` — 決定的シェルフパッキング、`--dedupe`（SHA-256 同一フレーム重複排除）、法線マップ同期アトラス（`*.normal.png`）、`--padding`、`--pot`、`--max-size`、`--all-clips`、`--all-variants` |
| プロジェクト一括ビルド & 監視 | `packages/cli/src/build.ts`, `packages/cli/src/main.ts` | `pxgraph build [pxgraph.config.json] [--target] [--strict] [--watch]` および `pxgraph render --watch`（`fs.watch`＋ポーリングフォールバック） |
| 自己完結 HTML ギャラリー | `packages/cli/src/preview.ts` | `pxgraph preview` — 外部通信ゼロ（strict CSP・base64 data URI 埋め込み）。一覧再生・検索・背景切替（暗/明/市松）・クリップ切替・法線表示・品質スコアバッジ・インタラクティブ 12×8 **タイル確認**（47/16 枚オートタイル自動連結ペイント） |
| キュレーション済みプリセット集 | `samples/` (14 素材), `packages/cli/src/presets.ts`, `scripts/sync-skill.mjs` | `item` (5) / `char` (3) / `tile` (4) / `ui` (2) の全 14 素材（平均品質スコア **98/100**、エラー 0）。`pxgraph presets list/copy`＋`skills/pxgraph/presets/` 自動同期 |
| プレイアブル 2D RPG デモ | `demo-game/` | 7 素材の `pxgraph.config.json`（Web メガアトラス / Godot 4 / Aseprite の 3 ターゲット一括ビルド）＋ HTML5 Canvas 2D プレイアブル RPG（47 枚ブロブオートタイル島・4F アニメ水面・6 クリップ騎士操作・スライム・剣・9-slice HUD＋拍動ハート・2D リアルタイム法線ライティング） |
| オートタイル境界にじみ修正 | `packages/core/src/render/{buffer,normal}.ts`, `packages/core/src/nodes/{pattern/autotile,pixel/shade}.ts` | 実機デモの目視確認で発見した「`pixel.shade` / `generateNormalMap` が 192×64 シート内の隣接オートタイルセル端を跨いでサンプリングし格子線が出る問題」を、`PixelBuffer.cellSize` 境界クランプで根本解決 |

## 2. ビルド・自動テスト・監査結果

- **ビルド & 厳格型検査 (`pnpm build`)**: 0 エラー（`core` / `cli` / `editor` 全パッケージ）
- **全自動テスト (`pnpm test`)**: **7 ファイル 36 / 36 テスト通過**（所要 6.44 秒）
  - `packages/cli/test/phase4.test.ts`（5 テスト）:
    1. Godot 4（`SpriteFrames` + 47 枚 `TileSet`）・TexturePacker・Aseprite（9-slice 含む）・`--manifest`・`--codegen ts|gd` の全出力 **0 バイト差決定性検証**
    2. `pxgraph pack --dedupe`（7 素材 48 フレーム → 31 ユニークフレームへ重複排除、194×174 メガアトラス＋同期法線アトラス、0 バイト差決定性）
    3. `pxgraph presets list/copy` および `pxgraph audit samples/`（14 素材すべてエラー 0・平均スコア **98/100**）
    4. `pxgraph preview samples/` の Playwright Chromium 検証（外部通信 0・コンソール/ページエラー 0・14 カード描画・タイル確認タブでの 47 枚オートタイル連結描画）
    5. **一気通貫 E2E 検証**: `pxgraph build demo-game/pxgraph.config.json`（3 ターゲット 162ms）→ Chromium でプレイアブル RPG 表示＆2D 法線ライティング確認 → `pxgraph editor` GUI で `knight.px.json` の `armorColor` をエメラルドグリーン（`#28d868`）へ編集（CST **1 行差分** 書き戻し確認）→ `pxgraph build` 再実行 → ゲーム再読込で騎士の鎧がリアルタイムにエメラルドグリーンへ変化したことをピクセルサンプリング＆スクリーンショットで確認

## 3. 実機目視確認で発見・改善した点

1. **オートタイル内部の格子状継ぎ目（実機デモで発見）**:
   - 原因: `grass-autotile.px.json`（192×64）に対して `pixel.shade` と `generateNormalMap` が 16×16 セル境界を跨いで隣タイルの外周輪郭（高さ 56）をサンプルしていたため、ゲーム内で内部タイルを並べると 1px の明暗格子線が現れていた。
   - 修正: `pattern.autotile` 出力時に `PixelBuffer.cellSize = tileSize` を設定し、`pixel.shade` と `generateNormalMap` の近傍参照をセル内へクランプ。実機デモ（フラット・2D 法線ライティング両方）および `preview` タイル確認画面で継ぎ目が完全に消え、シームレスな草原島になった。
2. **`detectPixelMetadata` の `$param` 式解決**:
   - `ui-panel.px.json` の `"slice": "$slice"` が生の数値リテラルでないため既定値 `5` に落ちていた問題を、`EvalContext`（frame 0）で解決するよう修正。Aseprite `slices` および `demo-game` の 9-slice HUD が正確に `slice = 6` を受け取るようになった。
3. **`pack` マニフェストのクリップ範囲正規化**:
   - メガアトラス用 `game.manifest.json` のアセット別 `clips` 範囲をアセットローカル 0 始まりに統一（`game.atlas.json` の `animations` と完全整合）。
4. **`ui-heart-hud.px.json` の左右対称化**:
   - 初回確認シート目視で上段くぼみが 1px 非対称だった点を修正し、完全対称・品質スコア **100/100 (S)** を達成。

## 4. 完了条件チェック

- [x] ゲームのリポジトリ（`demo-game/`）で素材ビルドからゲーム内表示・マルチクリップ再生・47 枚オートタイル配置・9-slice HUD・2D 法線ライティングまでが一続きで動く。
- [x] 人間が `pxgraph editor` GUI で直した内容（CST 最小差分）が、`pxgraph build` 再書き出しでゲームへ即座に反映される。
- [x] エンジン別書き出し・メガアトラス・カタログ生成を含む全機能が完全決定的（0 バイト差）で、`pnpm test`（7 ファイル 36 テスト）が全通過する。
