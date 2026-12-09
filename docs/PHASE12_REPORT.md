# Phase 12 検証レポート — ワールド＆キャラ量産基盤（World & Wardrobe Pipeline）

実施日: 2026-12-07

## 1. 実装サマリー

Phase 12 では「単体素材ツールから世界・マップ・量産スタジオ基盤へ（方向 B）」として、キャラクター継承（`extends`）・共通モーションライブラリ・着せ替えマトリクス量産（`pxgraph wardrobe`）、および宣言的 2D シーン／マップ合成（`*.scene.px.json` + `pxgraph compose` + Tiled / LDtk 双方向連携）を実装した。

### A. キャラクター継承（`extends`）＆共通モーションライブラリ & `pxgraph wardrobe`
- **トップレベル `extends`（`packages/core/src/graph/extends.ts`, `compile.ts`, `packages/cli/src/loaders.ts`）**:
  - `"extends": "./hero-base.px.json"`（単一またはミックスイン配列）で親グラフを再帰的に読み込み、決定的にディープマージする。
  - `params` の短縮値上書き（親の `type`/`min`/`max`/`label` を自動保持）、`nodes` の同型フィールド単位パッチ上書き、`null` 値による親キーの明示削除、循環継承（`E_EXTENDS_CYCLE`）・欠落（`E_EXTENDS_LOAD`）の 4 要素日本語エラーに対応。
  - `validate` / `info` / `render` / `set` / `diff` / `score` / `audit` / `recolor` / `fix` / `pack` / `build` / `preview` / `check-world` / `mcp` / `editor` / `presets copy`（親グラフ自動同梱コピー）まで全パイプラインで透過的に動作する。
- **共通モーションライブラリ（`packages/core/src/graph/motions.ts`, `rig.ts`）**:
  - 標準ボーン名（`root` / `torso` / `head` / `shoulderR` / `elbowR` / `handR` / `legL` / `legR` / `capeAnchor` / `weapon` 等）向けの決定的モーション 7 種（`idle_breathe` / `walk_rpg4` / `run_dash` / `slash_combo3` / `cast_spell` / `hurt` / `death`）を実装。
  - トップレベル `motion` または `clips.<name>.motion` で指定でき、FK 位置・回転・2 ボーン IK ターゲットへ自動合成されるほか、`$motion_bob` / `$motion_stride` / `$motion_swing` / `$motion_cast` / `$motion_phase` 組み込み変数も自動注入される。
  - `pxgraph motions [--json]` で一覧・対応ボーンを確認できる。
- **着せ替えマトリクス一括量産（`packages/cli/src/wardrobe.ts` / `pxgraph wardrobe`）**:
  - 複数 `extends` キャラ群の **職種 × クリップ（`idle`/`walk`/`attack`/`cast`）** マトリクスおよび単一モジュラーキャラの **バリアント × スロット構成（`FULL`/`NO_CAPE`/`NO_ARMOR`/`NO_WEAPON`/`BASE_ONLY`）** マトリクスの両モードに対応。
  - ラベル付き暗/明確認シート（`*.contact.png` / `*.contact.light.png`）・均一セル統合シート（`*.sheet.png`）・JSON カタログに加え、`--format unity` で決定的 GUID 連動の **Unity 2D Animation `SpriteLibraryAsset`（`*.spriteLib` + `*.spriteLib.meta` + `*.sheet.png.meta`）** を書き出す。

### B. 宣言的 2D シーン／マップ合成（`*.scene.px.json` + `pxgraph compose` + Tiled / LDtk 双方向連携）
- **純粋 TS CPU シーンコンポーザ（`packages/core/src/scene/{types,autotileResolve,lighting,compose}.ts`）**:
  - 4 層パララックス背景、ASCII マップグリッドからの 16 枚 / 47 枚オートタイル自動解決（`AUTOTILE_47_MASKS` 単一の正を共有）、複数 `*.px.json` の自動 Y ソート＆移動トラック＆`flipX`（法線マップ X 反転連動）、スクリーン空間 HUD オーバーレイを 1 パスで完全決定的に合成する。
  - 全タイル＆エンティティの Albedo / Normal / Emissive / Specular 4 チャンネルを統合し、4 時間帯プリセット（`day` / `sunset` / `twilight` / `midnight`）＋複数フリッカー付き 2D 点光源＋Blinn-Phong スペキュラ＋クロスブルームを純粋 CPU で計算する。
- **CLI `pxgraph compose` & Tiled / LDtk 双方向ブリッジ（`packages/cli/src/compose.ts`）**:
  - 静止画 PNG・動くカットシーン GIF・多面確認シート（2x Final / 1x Final / 1x Unlit / 1x Normal / 1x Emissive）・`--time-of-day` 4 時間帯比較シート（`*.tod.contact.png`）を一発生成。
  - `--export-tiled <dir>`（Tiled 1.10 `.tmj` + `.tsj` + タイルセット PNG + objectgroup）および `--export-ldtk <dir>`（LDtk 1.5.3 `.ldtk` + タイルセット PNG + `gridTiles`/`entityInstances`）を出力し、`--from-tiled` / `--from-ldtk` による `*.scene.px.json` への逆取り込み往復も確認済み。

---

## 2. 代表作・視覚確認・改善記録

| 代表作 | 種別・構成 | スコア / 品質 | 所要時間 |
|---|---|---|---|
| `examples/hero-base.px.json` | 40×40 6F 騎士ベース素体（4 clips・4 slots・3 variants・`oklchRamp`） | **100 / 100 (S)**・警告 0・孤立 0・二重角 0 | ~120ms |
| `examples/hero-mage.px.json` | 40×40 6F 魔道士（`extends: "./hero-base.px.json"`・68 行差分のみ） | **100 / 100 (S)**・警告 0・孤立 0・二重角 0 | ~117ms |
| `examples/hero-rogue.px.json` | 40×40 6F 盗賊（`extends: "./hero-base.px.json"`・69 行差分のみ） | **100 / 100 (S)**・警告 0・孤立 0・二重角 0 | ~118ms |
| `pxgraph wardrobe`（パーティ 3×4） | 3 職業 × 4 クリップ（`idle`/`walk`/`attack`/`cast`）＋Unity `SpriteLibraryAsset` | **全 12/12 パターン 100S**・0 バイト決定性 | ~227ms |
| `pxgraph wardrobe`（スロット 3×5） | 3 バリアント × 5 スロット構成（`FULL`〜`BASE_ONLY`）＋Unity `SpriteLibraryAsset` | **全 15/15 パターン 100S**・0 バイト決定性 | ~116ms |
| `examples/scenes/sanctuary-village.scene.px.json` | 320×192 6F HD-2D 村広場（4 層パララックス・47 枚オートタイル島・10 エンティティ・6 点光源・日本語 HUD） | 4 時間帯比較＋カットシーン GIF＋Tiled/LDtk 双方向往復確認済み | ~1.6s |

### 視覚確認で発見・改善したポイント
1. **`NO_ARMOR` / `BASE_ONLY` スロット構成の胴体素体補完**: 初回確認シートで `armor` スロットを外した際に胴体中央が抜けて見えたため、`hero-base.px.json` の `bodyRaw` へ `innerTorso` を追加し、防具非装着でも自然なベース素体として成立させた。
2. **魔道士 `attack` クリップの杖クランプ調整**: 初回マトリクスで `hero-mage` の `attack` のみ端近接により `97S` だったため、杖座標クランプを 1〜2px 内側へ調整し **全 12/12 パターン 100S** を達成。さらに `wardrobe` の `walk` 列で中歩フレーム（frame 1）を代表選択するよう改善し、`IDLE` と `WALK` の違いが一目で読めるようにした。
3. **HD-2D シーンの自発光ブルーム白飛び抑止**: 初回シーン合成の `TWILIGHT` / `MIDNIGHT` でクリスタル祭壇・コテージ窓・雷撃オベリスクのディテールがやや白飛び気味だったため、`lighting.ts` のブルーム係数と `sanctuary-village.scene.px.json` の `bloom: 0.62, bloomRadius: 2` を調整し、4 時間帯すべてで結晶の多面カットと窓格子がくっきり残るバランスへ仕上げた。

---

## 3. テスト・検証結果

- **基準画像 (`examples/expected/`)**: 39 → **42 基準画像**（既存 39 枚は 0 バイト無変更）
- **プリセット集 (`samples/`)**: 34 → **37 プリセット**（`pnpm skill:sync` で 33 レシピ / 37 プリセット同期済み・監査エラー 0）
- **全テスト (`pnpm test`)**: **19 ファイル / 86 テスト全合格**
