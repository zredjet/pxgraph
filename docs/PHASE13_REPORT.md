# Phase 13 検証レポート — スタジオ完全往復 & ランタイム SDK

- **完了日**: 2026-12-07
- **対象スコープ**: `phase11_proposal.md` ロードマップ最終フェーズ（方向性 C + D）
  1. ネイティブ `.aseprite` バイナリ書き出し（`--format aseprite-bin`）と `pxgraph import-aseprite` による完全往復（0px 誤差・実レイヤー／タグ／パレット／クリップ別 FPS 保持）
  2. Git PR 視覚差分 CI（`pxgraph ci-diff` — ディレクトリ比較＆`--base <git-ref>`・Before/After/Diff 統合ボード PNG・PR コメント用 Markdown レポート・`--strict` リグレッション検出）
  3. 実機レトロハード制約バリデータ（`gb` / `nes` / `snes` / `gba`）＆ 4 方向反転不変 VRAM タイル最適化（`pxgraph optimize-tiles` — 最小 VRAM タイルシート・タイルマップ JSON・16bit ビットパック C ヘッダ `.vram.h`・違反ヒートマップ確認シート）
  4. ゼロ依存ブラウザ HD-2D ランタイム SDK（`@pxgraph/runtime` — `PxHD2DRenderer` WebGL2 4ch フラグメントシェーダ＋Canvas2D 自動フォールバック、`PxModularSprite`、`PxParallaxStage`、`applyPxLook`）
  5. ネイティブ MCP サーバー v2（`pxgraph mcp` — 7 → **14 ツール**、全制作パイプラインをインライン PNG＋JSON で完結）
  6. GUI エディタ v2（`pxgraph editor` — リグ／IK／ソケット／ヒットボックス／基準点 `ギズモ` 直接ドラッグ＋CST 最小差分書き戻し、前後 2 色オニオンスキン、ドープシートトラック、`extends` 親グラフ継承読み込み、マルチアセット `並置 1:1` キャンバス）

---

## 1. 実装サマリー

### 1.1 ネイティブ `.aseprite` バイナリ書き出し＆完全往復（`packages/cli/src/aseprite-bin.ts`）
- Aseprite 公式バイナリ仕様（Header `0xA5E0` / Frame `0xF1FA` / Palette `0x2019` / Layer `0x2004` / Tags `0x2018` / zlib Compressed Cel `0x2005`）に完全準拠した純粋 TypeScript エンコーダを外部ツールゼロで実装。
- `slots` / `parallax` を実レイヤーチャンクとして出力しつつ、後段パス（全体 `pixel.shade`・`xform.shear`・`pixel.dropShadow` 等）がある場合は編集用個別レイヤーを非表示で保持し最前面に `"Composite"` レイヤーを自動配置することで、Aseprite 上でのレイヤー編集性と `pxgraph import-aseprite` 往復時の **0px 完全一致**を両立。
- クリップごとのフレーム継続時間（`durationsMs`）をバイナリへ書き込み、`import-aseprite` 側でもタグごとの FPS を復元するよう強化。

### 1.2 Git PR 視覚差分 CI（`packages/cli/src/cidiff.ts` / `pxgraph ci-diff`）
- `<beforeDir> <afterDir>` 比較に加え、Git リポジトリ上での `--base <git-ref>`（`git show` 経由）に対応。
- 全変更アセット（`ADDED` / `MODIFIED` / `DELETED`）の 1 枚統合ビジュアルボード PNG（`ci-diff.contact.png`）、個別差分シート（`diffs/*.diff.contact.png`）、GitHub PR コメント貼付用 Markdown（`--md`）、および JSON レポート（`--json`）を出力。
- スコア低下・警告増加・コンパイルエラーを自動検出し、`--strict` 指定時は終了コード 1 で CI ゲートをブロック。

### 1.3 実機レトロ制約チェック & VRAM タイル最適化（`packages/core/src/render/retro.ts` / `packages/cli/src/optimize.ts`）
- **ハードプロファイル 4 種**: `gb`（Game Boy DMG: 4 色・384 VRAM）、`nes`（Famicom: 全体 13 色・8×8 セル 3 色・16×16 属性ブロック 3 色・256 VRAM）、`snes`（Super Famicom 4bpp: 128 色・セル 15 色・1024 VRAM）、`gba`（4bpp: 256 色・セル 15 色・1024 VRAM）。
- **4 方向反転不変 VRAM 圧縮（`optimizeVramTiles`）**: 通常・水平反転・垂直反転・XY 反転を正規化して最小 VRAM タイルセットを生成し、復元誤差を自動自己検証（常に `0px`）。
- **出力物**: `<name>.vram.png`・`<name>.tilemap.json`・実機 C 開発用 16bit ビットパック `<name>.vram.h`（bit0..11=tile, bit14=flipX, bit15=flipY）・違反ヒートマップ付き確認シート `<name>.vram.contact.png`。

### 1.4 `@pxgraph/runtime` 軽量 HD-2D ブラウザランタイム（`packages/runtime/`）
- 外部依存ゼロ。ESM（`packages/runtime/dist/index.js`）とブラウザ直接読み込み用 IIFE（`packages/runtime/dist/pxgraph-runtime.iife.js`・グローバル `PxRuntime`）の両方を `pnpm build` で自動バンドル。
- **`PxHD2DRenderer`**: WebGL2 フラグメントシェーダによる 4 チャンネル（Albedo / Normal / Emissive / Specular）＋最大 16 点光源＋時間帯プリセット（`day` / `sunset` / `twilight` / `midnight`）＋自発光ブルームを GPU で描画。非対応環境や時代別ルック適用時は同一アルゴリズムの Canvas2D CPU パスへ自動フォールバック。
- **`PxModularSprite`**: `slots` の Z 順合成・リアルタイム着脱（`setSlotVisible` / `swapSlot`）・`flipX` 対応・`sockets` / `hitboxes` フレーム座標取得。
- **`PxParallaxStage`**: 視差多層背景の無限水平ループ描画。
- **`applyPxLook`**: `gb` / `fc` / `snes` / `pico8` / `sweetie16` / `hd2d` 時代別ルック適用。

### 1.5 ネイティブ MCP サーバー v2（`packages/cli/src/mcp.ts`）
- 既存 7 ツールに加え、`px_sweep`・`px_recolor`・`px_export`・`px_trace`・`px_import_fx`・`px_compose`・`px_optimize_tiles` の 7 ツールを追加（計 **14 ツール**、`serverInfo.version: "0.13.0"`）。
- 全視覚系ツールが確認シートまたは合成画像（base64 PNG）＋構造化 JSON をインライン返却し、AI エージェントが MCP だけで生成→調整→量産→シーン合成→VRAM 最適化→書き出しまで完走可能に。

### 1.6 GUI エディタ v2（`packages/editor/` + `packages/cli/src/editor/server.ts` + `packages/core/src/edit/ops.ts`）
- **インタラクティブ `ギズモ` 直接編集（キー `K`）**: リグ親子ボーン（シアン）・2 ボーン IK ターゲット（金ダイヤ）・ソケット（緑十字）・ヒットボックス矩形（赤/シアン/金破線）・基準点 `anchor`（赤ピン）をステージ上で直接ドラッグし、`setRigBoneOffset` / `setRigIkTarget` / `setSocketPos` / `setHitboxRect` / `setCanvasField` で **1〜2 行の CST 最小差分**として `*.px.json` へ書き戻し。
- **前後 2 色オニオンスキン & ドープシート**: 前コマ（シアン）＋次コマ（ローズ）の 2 色残像と、`keys` アニメーションのタイムライントラック表示を追加。
- **`extends` 親グラフ継承読み込み**: サーバー側 `GET /api/graph` が親グラフ群（`extendsGraphs`）を自動収集して配信し、継承子グラフ（`hero-mage.px.json` 等）もエディタ上で警告・エラー 0 で即時描画・編集可能に。
- **マルチアセット `並置 1:1` キャンバス（`GET /api/lineup` + `LineupScreen.tsx`）**: フォルダ内の複数 `*.px.json` を共通接地ライン（`接地ライン`）上で実寸 1:1 比率・品質スコアバッジ付きで一覧比較し、カードクリックでそのまま編集へ切り替え。

---

## 2. 視覚確認と検証結果

| 対象 | 検証内容・実測結果 |
|---|---|
| `.aseprite` バイナリ往復（`hero-base.px.json`） | `--all-clips --format aseprite-bin`（0 バイト決定性・5 レイヤー・4 タグ・24F）→ `import-aseprite` → 再描画で **全 24 フレーム 0px 誤差**＆クリップ別 FPS（6/8/12/8）復元を目視＆自動テストで確認 |
| `pxgraph optimize-tiles`（SNES） | `cliff-island-autotile.px.json`（192×64）: 192 セル → **31 ユニーク VRAM（-83.9% 削減・復元誤差 0px）**、SNES 制約 **PASS**（総色 11/128・最大セル 10/15・VRAM 31/1024）、0 バイト決定性＋C ヘッダ出力確認 |
| `pxgraph optimize-tiles`（NES） | `dungeon-autotile16.px.json`（64×64）: 64 セル → **12 ユニーク VRAM（-81.3% 削減・復元誤差 0px）**、NES 8×8 セル＆16×16 属性ブロック違反ヒートマップ可視化および `--strict` 終了コード 1 を確認 |
| `pxgraph ci-diff` | 変更 2・追加 1・削除 1・未変更 1 の 5 素材比較で `ci-diff.contact.png`（BEFORE/AFTER/DIFF 色分け）＋PR Markdown 表＋`--strict` リグレッション検出を確認 |
| `@pxgraph/runtime` Playwright Chromium E2E | `backend=webgl2` 4ch 2 光源 HD-2D 照明（`rpg-cottage`）、`PxModularSprite` 4 スロット着脱＆反転＆ソケット座標取得（`hero-base`）、`PxParallaxStage` 4 層スクロール＋Game Boy DMG ルック適用を実ブラウザ撮影で確認 |
| GUI エディタ v2 Playwright Chromium E2E | `hero-base.px.json` にて `ギズモ` 5 種ハンドル表示＋2 色オニオンスキン＋`anchor` ドラッグの CST 1〜2 行差分書き戻し、`並置 1:1` キャンバス 5 素材接地整列、および `hero-mage.px.json`（`extends` 継承子グラフ）への切替＆`問題なし` 描画を実ブラウザ撮影で確認 |

### 視覚確認で見つかり修正した項目
1. **Aseprite 往復時の後段シェーディング差分**: `hero-base.px.json` の個別スロットには後段の全体 `pixel.shade` / `xform.shear` / `pixel.dropShadow` が含まれずベルト色が暗くなる現象を確認 → 単純合成が最終出力と異なる場合は個別スロットを非表示編集レイヤーとして保持しつつ最前面に可視 `"Composite"` レイヤーを自動付与し、さらに `import-aseprite` にタグ別 FPS 復元を追加して 0px 誤差の完全往復を実現。
2. **確認シートの 3×5 ビットマップフォント欠字＆ヘッダ幅**: `vram.contact.png` と `ci-diff.contact.png` で `%` / `>` の欠字と右パネルヘッダ切れを確認 → `FONT_3X5` に `%` / `>` / `<` グリフを追加し、`buildVramContactSheet` の最小幅計算にヘッダ・フッター文字幅を反映。
3. **MCP `px_recolor` の相対パス解決**: 出力先 `--out` が別ディレクトリの場合に元グラフの `style` / `extends` 相対参照解決が失敗する不具合をテストで発見し、元 `file` 基準でローダーを構成するよう修正。

---

## 3. 自動テスト結果

```text
pnpm test (node scripts/build.mjs && node scripts/typecheck.mjs && vitest run)
Test Files  21 passed (21)
     Tests  96 passed (96)
  Duration  17.76s
```

- 新規追加テスト:
  - `packages/core/test/phase13.test.ts`（4 テスト: 4 方向反転不変 VRAM 圧縮＆0px 復元誤差、GB/NES/SNES/GBA 制約チェック、SNES オートタイル圧縮、リグ／IK／ソケット／ヒットボックス CST 最小差分編集）
  - `packages/cli/test/phase13.test.ts`（6 テスト: `.aseprite` バイナリ 0 バイト決定性＆0px 往復、`optimize-tiles` 決定性＆C ヘッダ＆`--strict`、`ci-diff`＆PR Markdown＆`--strict`、MCP v2 全 14 ツール、`@pxgraph/runtime` Playwright Chromium WebGL2 E2E、GUI エディタ v2 ギズモドラッグ CST 書き戻し＆`並置 1:1`＆`extends` Playwright Chromium E2E）
- 既存全フェーズ（Phase 0〜12）および全 42 基準画像テスト・全 37 プリセット監査・全 68 ノード網羅テストにリグレッションなし。
