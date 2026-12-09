# Phase 18 検証レポート — 共有 1px 内部線画 × 芸術ディザ × スロープ AA（表現力マスター拡張 2/4）

日付: 2026-12-07

## 1. 実装した機能

1. **新ノード `pixel.crease`（共有 1px 内部線画・セルアウトシーム、全 74 ノード）**
   - `packages/core/src/nodes/pixel/crease.ts` — 合成後の `layerId` 重なり境界および同一レイヤー内の急崖（2 階差分チェックで滑らかなベベル斜面・剣の稜線での誤反応を完全防止）を検出し、**低い側／奥側の 1px だけ**へ光源連動セルアウト内部線画を描画。
   - パーツ別 `pixel.outline` で起きる 2px 二重太りや手前パーツの痩せを構造的に防止。4 モード（`selective` / `rampDark`［色数ゼロ増］/ `darken` / `solid`）・`shadowSideOnly`・`cleanDoubles`・`snapToPalette`・`preserveEmissive`・`preserveExplicit` 完備。

2. **アーティスティック・ディザリング拡張（`buffer.ts` 共通ディザエンジン ＋ `pixel.dither` v2 ＋ `pixel.shade` v2）**
   - `packages/core/src/render/buffer.ts` へ全 9 アクティブパターン（既存 `bayer2` / `bayer4` / `checker` ＋新規 **Ulichney Void-and-Cluster 16×16 `blueNoise`** / **`hatch45`** / **`hatch135`** / **`crosshatch`** / **`halftone`** / **`scanline`**）の共通 `ditherThreshold` 関数を搭載（既存パターンは 0 バイト完全後方互換）。
   - `pixel.dither` v2（`packages/core/src/nodes/pixel/dither.ts`）へ **`edgeOnly` / `edgeWidth`（広いクラスター内部を汚さずトーン境界帯だけに網掛けする職人仕上げ）** と `maskRamp`・`preserveEmissive` を追加。
   - `pixel.shade` v2（`packages/core/src/nodes/pixel/shade.ts`）の `dither` パラメータも全 10 オプション（`none` + 9 パターン）へ拡張。

3. **スロープ長比例 AA ＆ ジャギー自動整形（`pixel.aa` v2）**
   - `packages/core/src/nodes/pixel/aa.ts` へ既存 `mode: "corner"`（0 バイト互換）に加え、`mode: "slope"`（水平・垂直ラン長 2..maxSpan を解析し、3:1〜6:1 緩斜面の段差両端へ長さ比例の 1〜2px グラデーション中間色を配置）、`mode: "silhouette"`（外周階段の背景馴染ませ・半透明ゼロ維持）、`mode: "all"`、および `cleanJaggies`（孤立 1px 突起ジャギーの安全整形）を追加。

---

## 2. 代表作と視覚検証・反復改善ログ

1. **`pixel.crease` 急崖 vs 連続ベベル斜面の視覚発見＆アルゴリズム改善**:
   - 初回レンダリングの目視検査で、`gothic-cathedral-knight` の斜め大剣（`profile: "ridge"`）や `engraved-relic` の外枠ベベル（`bevelPx: 5`）のように滑らかに傾斜する同一レイヤー内斜面へ `heightThreshold` が連続反応する課題を検出。
   - `crease.ts` へ反対側隣接高さとの 2 階差分判定（平坦部からの急崖のみ検出、連続斜面を除外）と既定値 `48` を導入したところ、大剣のクローム光沢・古銅メダリオンの丸みが完全に復活しつつ、パーツ重なり部だけに厳密 1px の彫金シームが入る理想的な仕上がりとなった。
2. **`examples/gothic-cathedral-knight.px.json`（48×56 4F、`moonlit` / `gilded` バリアント付き）**:
   - 共有 1px 内部線画 `pixel.crease` ＋ `blueNoise` 鎧陰影 ＋ `crosshatch`（`edgeOnly: true`）ゴシックマント ＋ `pixel.aa mode:"slope"` 緩斜面大剣＆マント。**100/100 (S)・`--strict` 警告 0・職人批評 v3 96/100 (S)・19 色**。
3. **`examples/engraved-relic.px.json`（48×48、`woodcut` / `crimson` バリアント付き）**:
   - `crosshatch` 銅版画奥面 ＋ `blueNoise` 古銅額縁 ＋ `pixel.crease` 1px 彫金線 ＋ `pixel.aa mode:"all"`。**100/100 (S)・`--strict` 警告 0・職人批評 v3 97/100 (S)・17 色**。`woodcut` バリアントでは *Obra Dinn* 風の版画表現を 1 パラメータ組で再現。

---

## 3. テスト・品質検証結果

| 項目 | 結果 |
|---|---|
| `pnpm build`（esbuild 5 バンドル＋4 パッケージ厳格型検査） | **0 エラー** |
| `pnpm test`（全スイート＋Phase 18 コア＆CLI テスト＋決定性＋Playwright E2E） | **31 ファイル / 124 テスト 100% 通過** |
| `examples/` 基準画像回帰テスト | **既存 49 基準画像 0 バイト完全一致 ＋ 新規 2 作追加（計 51/51）** |
| `samples/` 全プリセット監査 | **全 46 プリセット 0 エラー**（`char-gothic-cathedral-knight` / `item-engraved-relic` 追加） |
| ノード定義・スキル同期 | **全 74 ノード**（`docs/NODES.md` 自動生成、`skills/pxgraph/` 42 レシピ / 46 プリセット同期済み） |
