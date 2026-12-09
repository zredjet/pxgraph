# Phase 10 検証レポート — 姉妹ツール `fxgraph` 連携 & Unity / RPG ツクール書き出し & `demo-game` v2

実施日: 2026-12-06

## 1. 実装サマリー

Phase 10（ロードマップ最終フェーズ）では、姉妹ツール `fxgraph` との VFX＆カラートークン双方向ブリッジ、Unity URP 2D＋C# / RPG ツクール MZ・MV 書き出し、および Phase 5〜10 の全機能を総動員した実機プレイアブル `demo-game` v2 を実装・検証した。

### A. 姉妹ツール `fxgraph` ピクセル化 VFX ブリッジ & カラートークン同期 (`packages/cli/src/fxbridge.ts`)
- **`pxgraph import-fx <file.fx.json|sheet.png>`**:
  - `fxgraph` の `output.spritesheet` レイアウト仕様（`columns`, `paddingPx`, `marginPx`, `extrudePx`, `scale`）を完全再現してフレームを切り出し、兄弟 `expected/<name>.sheet.png` 自動検出 / `--sheet <png>` / `--render-fx`（姉妹 CLI ライブ描画）または純粋 `*.fx.json` メタデータ変換に対応。
  - **乗算済みアルファ平均ダウンサンプリング**＋**硬 2 値アルファしきい値（半透明画素ゼロ）**＋**Bayer 4×4 / 2×2 秩序ディザ**＋**`--style pxgraph.style.json` / `--palette` / 代表色スナップ**＋**末尾透明フレーム自動トリミング**＋**高輝度部限定 HD-2D Emissive（`pixel.glow` `minLuminance: 0.56`）** を適用し、編集可能な `*.px.json` へ決定的に変換する。
  - 姉妹リポジトリの実例 `fxgraph/examples/slash.fx.json`（32×32 6F 4色）および `explosion.fx.json`（32×32 8F 6色）を取り込み、どちらも **警告 0・孤立 0・二重角 0・半透明 0・HD-2D Emissive 生成** を確認した。
- **`pxgraph sync-tokens <pxgraph.style.json>`**:
  - `--export <tokens.json>`: `pxgraph.style.json` の式・ランプを `@pxgraph/core` 経由で完全解決した統合カラートークン JSON を出力。
  - `--to-fx <target.fx.json> [--map k=token,...] [--write]` / `--from-fx <source.fx.json> [--write]`: `patchJsonPath` による **CST 最小差分** で `pxgraph.style.json` ⇔ `*.fx.json` 間の色パラメータを双方向同期（未編集行は 1 バイトも変わらない）。

### B. Unity URP 2D + C# `PxCatalog.cs` & RPG ツクール MZ/MV 書き出し (`export.ts` / `codegen.ts` / `pack.ts` / `build.ts`)
- **`--format unity`（Unity URP 2D ネイティブ）**:
  - SHA-256 ベースの **完全決定的 32 桁 GUID** と 63bit `internalID` を生成し、Point フィルタ（`filterMode: 0`）・無圧縮（`textureCompression: 0`）・Multiple スプライト（`spriteMode: 2`）・Unity 下端原点（Y-up）座標・9-slice `border`・`secondaryTextures`（`_NormalMap` / `_EmissionMap` / `_MaskTex`）を自動紐付けした `*.png.meta` YAML および補助メタ `.normal/.emissive/.specular.png.meta`、`*.unity.json` を書き出す。
- **`--codegen cs`（Unity C# カタログ）**:
  - 外部依存ゼロ・型付き C# クラス（`namespace PxGraph` / `PxCatalog` / `PxAssetMeta` / `PxClipSpec` / `TryGet`）を生成（`PxCatalog.cs` / `<Atlas>Catalog.cs`）。
- **`--format rpgmaker`（RPG ツクール MZ / MV ネイティブ）**:
  - マルチフレーム／マルチクリップキャラクターから `$<name>.png`（単体キャラ接頭辞 `$` 付き 3 列 × 4 行歩行シート：下・左・右・上、横向きは自動左右反転、`[左歩, ニュートラル立ち(中央列), 右歩]` 構成）と `<name>.rpgmaker.json` を自動生成。タイル・UI・単枚プロップも適切なフォルダ分類付きで書き出す。
- **`pxgraph pack` / `build` の HD-2D 4 チャンネル＆モジュラー／パララックス拡張**:
  - `runPack` が `normal` に加えて `emissive` / `specular` 同期メガアトラスを自動生成（対応素材がある場合のみ出力し、既存 Phase 4 テストとの完全互換を維持）。
  - `pxgraph.config.json` の `export` ターゲットで `"splitSlots": true` および `"exportParallax": true` をサポート。

### C. プレイアブル `demo-game` v2（HD-2D 総合実機デモ）
- `demo-game/pxgraph.config.json` を 7 ターゲット（`web-atlas` / `v2-world` / `v2-modular` / `godot-export` / `aseprite-export` / `unity-export` / `rpgmaker-export`）へ拡張し、全ターゲット一括ビルド **~670ms** を達成。
- `demo-game/index.html`（320×192 内部解像度・外部通信ゼロ）へ Phase 5〜10 の全要素を統合：
  - 4 時間帯 × 4 層パララックス地平線背景（`parallax-horizon`）
  - 47 枚ブロブオートタイル聖域島＋アニメ水面＋9-slice RPG HUD
  - Phase 5〜9 ランドマーク群（苔崖の滝、瓦屋根コテージ、水鏡クリスタル祭壇、2:1 アイソメ監視塔、揺れる大樹、焚き火）
  - モジュラー着せ替え勇者（`cape` / `body` / `armor` / `weapon` 4 スロット動的重ね描き・3 色鎧＋マント/魔剣 ON・OFF 即時切替）
  - 姉妹ツール `fxgraph` から取り込んだ斬撃（`Space`）＆爆発（`E`）VFX
  - 3 光源（松明＋焚き火＋クリスタル祭壇）による 4 チャンネル HD-2D リアルタイム 2D 照明（Normal + Emissive クロスブルーム + Blinn-Phong Specular）
  - 時代別ルック即時切替（`Original` / `HD-2D` / `SNES` / `FC` / `GB`）

---

## 2. 視覚検証で発見・改善したポイント

テスト通過後にすべての出力シートと実機 Chromium スクリーンショットを目視確認し、以下 4 点を改善した：

1. **`import-fx` 末尾透明フレームの自動トリミング**: `slash.fx.json` / `explosion.fx.json` は最終フレームがフェードアウト透明のため初回取り込みで `W_EMPTY` が発生した。末尾の不透明画素 `< 4` フレームをトリミングしてから均等サンプリングすることで全コマに鮮明な動きを残し警告 0 を達成。
2. **`import-fx` の暗色煙への不要グロー抑止 & パレット上限厳守**: 初回の `fx-explosion` では `minLuminance: 0.22` のため暗茶色の煙の外周にも黄色の 1px ハロー点が付着し、`--style` 指定時に `--max-colors 6` を超える 15 色が選ばれていた。`minLuminance: 0.56` と頻度上位 `maxColors` 絞り込み＋未使用パレット自動除去により、熱い炎（F0〜F5）だけが発光し暗煙（F6〜F7）は完全にマットになる美しい HD-2D Emissive 分離を実現した。
3. **RPG ツクール 3×4 歩行シートの中央列ニュートラル立ち配置**: 初回の `$knight-clips.png` を目視したところ、Col 0 と Col 1 が似た立ちポーズになっていた。RPG ツクール標準の歩行パターン `[0, 1, 2, 1]` に合わせ、`[左歩(Col0), ニュートラル立ち(Col1), 右歩(Col2)]` を選ぶように修正し、4 方向すべて理想的な歩行シートになった。
4. **`demo-game` v2 の滝上端と地平線境界のライティング段差解消**: 初回の `demo-v2-hd2d-night.png` 目視で、滝の苔上部 6px が地平線空帯（`y < 48`）へ掛かることで明るさの段差が生じていた。滝の基準 Y を `84 -> 90` へ調整して水際へぴたりと揃え、段差を完全に解消した。

---

## 3. 検証結果

- **ビルド＆型検査**: `pnpm build` エラー 0
- **全テストスイート**: `pnpm test` — **15 テストファイル / 73 テスト全合格（~13.7s）**
  - Phase 0〜9 の全既存テスト（35 基準画像・58 ノード決定性・30 プリセット監査・Phase 4 GUI→ゲームライブ反映 E2E・Phase 8 MCP/GUI E2E・Phase 9 モジュラー/HD-2D）にリグレッションなし
  - `packages/cli/test/phase10.test.ts`（3 テスト）: `import-fx`（`slash` / `explosion` / メタデータフォールバック）＋`sync-tokens` CST 最小差分、Unity URP 2D（`.meta` + `PxCatalog.cs`）＆RPG ツクール（`$*.png` 3×4）0 バイト決定性、`demo-game` v2 7 ターゲットビルド＋Playwright Chromium 実機 3 シーン撮影・0 エラー・外部通信 0
- **生成確認画像 (`out/phase10/`)**:
  - `out/phase10/fx-slash/fx-slash-imported.contact.png` / `fx-slash-imported.channels.contact.png`
  - `out/phase10/fx-explosion/fx-explosion-imported.contact.png` / `fx-explosion-imported.channels.contact.png`
  - `out/phase10/$knight-clips.png`
  - `out/phase10/demo-v2-day.png` / `demo-v2-hd2d-night.png` / `demo-v2-gb-look.png`
