# Phase 20 検証レポート — ドラマチック VFX × 色彩設計 × シネマティック 2D シーン（表現力マスター拡張 4/4・完結）

日付: 2026-12-07

## 1. 実装した機能

1. **OKLCH 色相ブリッジ調和パレット式 `bridgeRamp()`（`graph/color.ts` / `graph/expr.ts` / `graph/compile.ts`）**
   - `bridgeRamp(base, count, shadowAnchor, lightAnchor[, darkL[, lightL]])`: 異なる素材色（葉・石・屋根・金属・花びら等）の暗部を共通の影アンカー色へ、明部を共通の光源アンカー色へ OKLCH 最短色相角で滑らかに収束させ、絵画的な統一パレットを生成。
   - `palette` セクション内で先行定義した `@shadowAnchor` / `@lightAnchor` を参照する逐次パレット解決（`progressivePaletteLookup`）にも対応。

2. **アクション＆状態変化 VFX 新ノード 3 種（全 76 → 79 ノード）**
   - **`vfx.dissolve`**（`packages/core/src/nodes/vfx/dissolve.ts`）: `progress` (`0..1`)・5 進行方向（`bottomUp`/`topDown`/`centerOut`/`edgeIn`/`noise`）で `burn`（発光エンバー縁＋立ち昇る 2px 火の粉）・`shatter`（ドット破片飛散＋重力）・`teleport`（走査線転送ビーム）・`freeze`（陰影保持の氷結侵食＋霜縁）・`petrify`（陰影保持の石化侵食）・`glitch`（水平スライス変位＋色収差）を実行。
   - **`vfx.slash`**（`packages/core/src/nodes/vfx/slash.ts`）: 武器画像不要の三日月斬撃エネルギー波（楕円軌道 `rx`/`ry`・刃先ハイライト芯・テーパー曲線・内側千切れ高速線・接線方向 2px 火花・`emissiveMap` 発光）。
   - **`vfx.impact`**（`packages/core/src/nodes/vfx/impact.ts`）: 4 モード（`burst` / `ring` / `star` / `hitstop`）・接地楕円圧縮 `squashY`・アストロイド十字星・拡散衝撃波リング・放射集中線・`emissiveMap` 発光。

3. **空・大気・シームレス天候新ノード 2 種（全 79 → 81 ノード）**
   - **`draw.cloud`**（`packages/core/src/nodes/draw/cloud.ts`）: `cumulus`（積乱雲）・`stratus`（たなびく層雲）・`storm`（嵐雲）を球塊 3D 法線＋マクロドーム法線で立体描画。平底寒色影・上面暖キャッチライト・`blueNoise` 等 10 種ディザ・整数周期 `scroll` 横スクロール完全ループ・実 3D 法線マップ（`normalOverride`）出力。
   - **`vfx.weather`**（`packages/core/src/nodes/vfx/weather.ts`）: 整数周期ラップで完全シームレスループする 4 種天候（`rain` 斜め雨筋＋地面水ハネ王冠、`snow` 遠近 2 層ゆらぎ雪、`fireflies` リサージュ軌道発光蛍＋`emissiveMap`、`petals` 反転フラッター花びら／落ち葉）。

4. **色彩設計・OKLCH ムードグレーディング新ノード（全 81 → 82 ノード）**
   - **`pixel.grade`**（`packages/core/src/nodes/pixel/grade.ts`）: 3 帯域（シャドウ／中間調／ハイライト）連続 OKLCH カラールックアップ＋彩度・コントラスト・明度・色相シフト＋8 種シネマティックムードプリセット（`goldenHour` / `moonlight` / `underwater` / `inferno` / `toxic` / `sepia` / `cyberpunk` / `dreamy`）＋`snapPalette`（`graph`/`pico8`/`sweetie16`/`endesga32`/`apollo`/`gameboy`/`nes`）＆ 10 種ディザ＋`preserveEmissive`。

5. **シネマティック 2D シーン合成エンジン v2（`scene/types.ts` / `scene/lighting.ts` / `scene/compose.ts` / `cli/src/compose.ts`）**
   - **太陽／月方向連動エンティティ投影影（`lighting.castShadows: true`）**: 時間帯プリセット（`day`/`sunset`/`twilight`/`midnight`）の `sunDir` に応じて全地上エンティティが統一角度・長さで地面影を投影（`entity.castShadow: false` で個別除外可）。
   - **シーン全体の水面自動反転映り込みプレーン（`waterReflection`）**: 指定 Y 以下の水域へ、ライティング・ブルーム・大気適用後の空・雲・社・木・キャラ・焚き火・発光蛍まで**シーン丸ごとリップル反転映り込み**＆発光シマーきらめき（`entity.overWater: true` で前景保護）。
   - **大気遠近法フォグ＆シームレス雲影ゴボ（`atmosphere`）**: 遠景フォグ／低地霧（`fogStartY`/`fogEndY`）＋周期ノイズによるシームレス横スクロール雲影ゴボ（`cloudShadow`）。
   - **パレットロック HD-2D 照明（`lighting.paletteLock` / CLI `--palette-lock`）**: HD-2D 4ch 照明・ブルーム・水面映り込み・フォグ合成後でも Endesga 32 / Apollo / Sweetie 16 / PICO-8 / SNES RGB555 等の指定パレットへ `blueNoise` 等ディザ付きで厳密ロック可能。
   - 既存 `sanctuary-village.scene.px.json` 等はすべてオプトイン既定オフにより **0 バイト完全後方互換**。GUI エディタ `シーン` タブでも即時プレビュー対応。

---

## 2. 代表作と視覚検証ログ

1. **`examples/phoenix-slash-dissolve.px.json`（48×48 8F、`frost` / `void` バリアント付き）**:
   - `draw.sdf` 彫刻紋章＋`bridgeRamp` パレット → `vfx.dissolve mode:"burn"` → `vfx.slash` → `vfx.impact mode:"burst"` → `pixel.cleanup`。
   - **100/100 (S)・`--strict` 警告 0・職人批評 v3 96/100 (S)・1x 視認性 95/100・OKLCH 100/100・13 色**。6 種ディザ/状態変化標本（`burn`/`shatter`/`teleport`/`freeze`/`petrify`/`glitch`）も目視確認済み。
2. **`examples/sky-citadel-clouds.px.json`（96×64 6F、`goldenHour` / `moonlight` / `dreamy` バリアント付き）**:
   - `bridgeRamp()` 統一調和パレット＋`draw.cloud`（`stratus` ループ＆`cumulus` モコモコ雲）＋浮遊天空城＋`vfx.weather mode:"petals"`＋`pixel.grade`＋角丸ビネットカード枠。
   - **100/100 (S)・`--strict` 警告 0・職人批評 v3 94/100 (S)・OKLCH 100/100・25 色**。8 種 OKLCH ムード標本（`goldenHour`〜`dreamy`）も目視確認済み。
3. **`examples/scenes/moonlit-lake-shrine.scene.px.json`（320×192 6F）**:
   - 4 層パララックス＋`draw.cloud` 夜雲＋47 枚オートタイル湖畔半島＋Phase 17〜18 代表作（Ancient Golem / Ember Paladin / Gothic Cathedral Knight）＆水晶聖堂・双子篝火・`vfx.weather mode:"fireflies"` 発光蛍。
   - `waterReflection` 水面自動反転映り込み・`lighting.castShadows` 太陽/月連動影・`atmosphere` 遠景フォグ＆雲影ゴボ・4 時間帯比較（`--time-of-day`）・`--palette-lock endesga32`（24,048 色 → **厳密 32 色**ロック）のすべてを目視確認済み。

---

## 3. テスト・品質検証結果

| 項目 | 結果 |
|---|---|
| `pnpm build`（esbuild 5 バンドル＋4 パッケージ厳格型検査） | **0 エラー** |
| `pnpm test`（全スイート＋Phase 20 コア＆CLI テスト＋決定性＋Playwright E2E） | **35 ファイル / 134 テスト 100% 通過** |
| `examples/` 基準画像回帰テスト | **既存 53 基準画像 0 バイト完全一致 ＋ 新規 2 作追加（計 55/55）** |
| `samples/` 全プリセット監査 | **全 50 プリセット 0 エラー**（`vfx-phoenix-slash-dissolve` / `bg-sky-citadel-clouds` 追加） |
| ノード定義・スキル同期 | **全 82 ノード**（`docs/NODES.md` 自動生成、`skills/pxgraph/` **46 レシピ / 50 プリセット** 同期完了） |
