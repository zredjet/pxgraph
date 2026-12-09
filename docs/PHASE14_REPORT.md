# Phase 14 検証レポート — 立体ピクセル × 4 方向 RPG 量産 × 物理モーション & Events

- **完了日**: 2026-12-07
- **対象スコープ**: 承認済み `phase14_proposal.md` 案 1 の第 1 フェーズ（Phase 14）
  1. 純粋 CPU 宣言的 3D ボクセル／プリミティブ投影（`draw.voxel`）＆ Sprite Stacking（`pixel.stack` + `@pxgraph/runtime` `PxSpriteStack`）
  2. 4 方向 RPG キャラクター量産フレームワーク（`directions`・組み込み方向変数 8 種・`walk_4dir` / `attack_4dir`・`--direction` / `--all-directions`・`wardrobe --directions`・RPG ツクールネイティブ 4 方向 3×4 シート・MCP `direction` 対応）
  3. 決定的・完全ループ物理＆流体ノード（`vfx.cloth` Verlet 物理の布旗/マント/鎖/ロープ・`vfx.liquid` 容器マスククリップ付き流体/魔法薬/溶岩/水面）
  4. アニメーションフレームイベント（トップレベル／クリップ `events`・ソケット座標自動解決・`*.events.json` / `*.sheet.json` / `*.unity.json` 書き出し・`@pxgraph/runtime` `PxModularSprite` イベント発火）

---

## 1. 実装サマリー

### 1.1 新ノード 4 種（全 68 → **72 ノード**）
- **`draw.voxel`**（`packages/core/src/nodes/draw/voxel.ts`）:
  - 5 種の 3D プリミティブ（`box` / `sphere` / `cylinder` / `cone` / `pyramid`）と CSG 減算（`subtract: true`）を解析的レイ・プリミティブ交差で純粋 CPU 整数グリッド投影。
  - `PixelBuffer.normalOverride`（遅延確保・既存ノード 0 バイト互換）へ厳密なビュー空間 3D 法線を書き込み、`generateNormalMap` が Sobel 近似ではなく実 3D 法線マップを出力。
  - `yaw: "t * 360"` で 360° ターンテーブル回転を 0 バイト決定性・穴あきゼロ・半透明ゼロで生成。
- **`pixel.stack`**（`packages/core/src/nodes/pixel/stack.ts`）:
  - `draw.voxel` と同じ 3D プリミティブ定義を Y 軸方向へ水平スライス。
  - `mode: "preview"` で逆写像による穴あきゼロの Sprite Stacking 積層 3D 回転表示、`mode: "slices"` で `@pxgraph/runtime` `PxSpriteStack` 直結の水平スライスシート（`cellSize` 付き）を出力。
- **`vfx.cloth`**（`packages/core/src/nodes/vfx/cloth.ts`）:
  - 2 周分ウォームアップ＋最終周サンプリングの決定的 Verlet 物理シミュレーションにより、`banner` / `cape` / `chain` / `rope` の風揺れ・重力・燕尾（`swallowtail`）・金縁取りを完全シームレスループで描画。
- **`vfx.liquid`**（`packages/core/src/nodes/vfx/liquid.ts`）:
  - 任意の容器マスク（`mask` 入力）の内側へクリップ描画する 2D 流体ノード。`potion` / `lava` / `water` / `slime` スタイル・調和波・メニスカス泡帯・ループ上昇気泡・溶岩自発光亀裂（`emissiveMap`）・跳ね飛沫粒に対応。

### 1.2 4 方向 RPG キャラクター量産 & フレームイベント
- **方向組み込み変数（`packages/core/src/graph/expr.ts`）**: `dirIndex` / `dirX` / `dirY` / `isDown` / `isRight` / `isUp` / `isLeft` / `isSide` を追加し、1 つの `*.px.json` で 4 方向の造形・パーツ前後順・アニメーションを簡潔に記述可能に。
- **共通モーションライブラリ拡張（全 7 → 9 種）**: `walk_4dir`（正背面は上下交互足踏み、横向きは前後ストライド自動適応）および `attack_4dir`（向きに応じた振り下ろし／突き上げ／なぎ払い）を追加。
- **CLI & エクスポート**:
  - `pxgraph render --direction <down|right|up|left>` / `--all-directions`（方向別シート＋統合シート＋4 方向比較確認シート暗/明）
  - `--format rpgmaker` が複数 `directions` 定義を検出したとき、左右反転フォールバックではなく本物の 4 方向実フレームから 3×4 歩行シート（`$*.png`・`native4Dir: true`）を生成
  - `pxgraph wardrobe --directions` で 4 方向 × クリップのマトリクス確認シートを一括量産
  - `events`（`{ frame, name, socket?, params? }`）を検証・ソケット座標自動解決し、`*.events.json` / `*.sheet.json` / `*.unity.json` および MCP `px_render` 応答へ統合
- **`@pxgraph/runtime` 拡張**:
  - `PxSpriteStack`（`packages/runtime/src/stack.ts`）: スライスシートを Canvas2D 上で任意角度 360° リアルタイム積層描画。
  - `PxModularSprite`（`packages/runtime/src/modular.ts`）: `setEvents` / `onEvent` / `dispatchFrameEvents` によるソケットワールド座標付きフレームイベント発火。

---

## 2. 代表作 4 種と視覚確認結果

| 代表作 | サイズ / 構成 | スコア / ランク | `--strict` | 主な検証結果 |
|---|---|---|---|---|
| `examples/voxel-tank.px.json` | 40×40, 8F ループ, HD-2D 3ch | **100 / 100 (S)** | PASS (0 警告) | `draw.voxel` 360° 回転・CSG 減算ハッチ＆砲口・実 3D 法線マップ・発光ヘッドライト 2 灯・金属スペキュラ |
| `examples/voxel-chest-stack.px.json` | 32×32, 8F ループ, HD-2D 3ch | **100 / 100 (S)** | PASS (0 警告) | `pixel.stack` 12 層アーチ宝箱回転＆`slices` 出力＋Chromium `PxSpriteStack` 5 角度実機描画確認 |
| `examples/hero-4dir.px.json` | 32×32, 4 方向 × 3 クリップ, Events | **100 / 100 (S)**（12/12 全 100S） | PASS (0 警告) | 1 ファイル 4 方向完全対称・`wardrobe --directions` 12/12 100S・RPG ツクール実 4 方向 `$hero-4dir.png`・`events` 3 種解決 |
| `examples/alchemy-flask-banner.px.json` | 48×48, 6F ループ, HD-2D 3ch | **100 / 100 (S)** | PASS (0 警告) | `vfx.cloth`（燕尾旗＋鎖）＆ `vfx.liquid`（フラスコ内マスククリップ魔法薬・上昇気泡・発光） |

### 視覚確認で検出し改善した項目
1. **`voxel-chest-stack` 蓋上部の金帯突起**: 初回レンダリングで単一ボックス金帯が丸蓋より角張って突き出たため、下部ボックス＋上部円柱バンドへ分割しアーチ蓋に完全密着させた。
2. **`alchemy-flask-banner` のシルエット分離**: 旗先端と鎖の間隔を詰めすぎないよう旗長 19→16px・フラスコ群を +1px 右寄せして明確なネガティブスペースを確保。
3. **`hero-4dir` 左向き対称性＆色数最適化**: 左向き（`left`）の背面マント・羽根位置を完全左右対称式へ直し、ランプ色数を調整することで 4 方向 × 3 クリップ全 12 パターンすべて **100/100 S**（24 色以内）を達成。

---

## 3. 自動テスト結果

```text
pnpm test (node scripts/build.mjs && node scripts/typecheck.mjs && vitest run)
Test Files  23 passed (23)
     Tests  104 passed (104)
  Duration  19.23s
```

- 新規追加テスト:
  - `packages/core/test/phase14.test.ts`（5 テスト: 全 72 ノード＆9 モーション登録、`draw.voxel` 5 プリミティブ＋CSG 減算＋実 3D 法線＋0 バイト決定性、`pixel.stack` `slices`/`preview`、`vfx.cloth`＆マスク厳守 `vfx.liquid`、`hero-4dir` 4 方向差異＆`events` ソケット解決・`E_EVENT` 検証）
  - `packages/cli/test/phase14.test.ts`（3 テスト: 代表作 4 本 100/100 S・`--strict`・0 バイト決定性＆全 41 プリセット監査、`--all-directions` RPG ツクール実 4 方向＋`wardrobe --directions` 12/12 100S＋`events` JSON/Unity＋MCP `direction`、Chromium Playwright `@pxgraph/runtime` `PxSpriteStack` 5 角度＆`PxModularSprite` イベント発火 E2E）
- 既存全フェーズ（Phase 0〜13）・全 **46 基準画像**・全 **41 プリセット**にリグレッションなし。
