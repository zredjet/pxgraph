# Phase 19 検証レポート — 2D ブーリアン SDF × 2.5D パース/曲げ変形 × 3D ボクセル質感 v2（表現力マスター拡張 3/4）

日付: 2026-12-07

## 1. 実装した機能

1. **新ノード `draw.sdf`（2D ブーリアン＆滑らか融合 SDF 有機造形、全 75 → 76 ノード）**
   - `packages/core/src/nodes/draw/sdf.ts` ＋ 新パラメータ型 `sdfShapes`（`define.ts` / `compile.ts` / `engine.ts` / `types.ts`）。
   - **8 種の 2D プリミティブ**（`circle` / `box` / `roundedBox` / `capsule`［テーパー半径］/ `polygon` / `ring` / `star` / `crescent`）と **5 種の CSG 演算子**（`union` / `smoothUnion`［smin］/ `subtract` / `smoothSubtract`［smax］/ `intersect`）・中空殻（`onion`）・境界有機ノイズ変位（`noiseAmp`/`noiseFreq`）・形状別 `ramp` 上書きをサポート。
   - **厳密解析法線（`writeNormal: true` → `normalOverride`）**: 連続浮動小数 SDF 勾配から段差・バンディングゼロの 3D タンジェント法線と滑らかな `heightMap` を同時出力し、後段 `pixel.shade` v2 で彫刻・有機フォルムを滑らかに立体化。

2. **新ノード `xform.deform`（ピクセル規律 2.5D パース＆曲線曲げ／膨張／ケージ変形）**
   - `packages/core/src/nodes/xform/deform.ts` — 3×3 多数決スーパーサンプリングにより半透明ゼロ・新色ゼロで `rampId` / `heightMap` / `layerId` / `emissiveMap` / `specularMap` / `normalOverride` を保持。
   - 4 モード搭載: `bend`（軸指定の円弧しなり）、`perspective`（2.5D 台形パース `tiltX`/`tiltY` ＋ 3D Y/X 軸ターン回転 `turnY`/`turnX` ＋ 遠近キーストーン `perspDepth` ＋ `normalOverride` の実 3D 回転追従）、`bulge`（膨張・くびれ）、`cage`（4 隅オフセット `tl`/`tr`/`br`/`bl` の 2D Newton-Raphson バイリニア逆写像）。

3. **`draw.voxel` v2（3D ローカル UV 表面模様 × 3D レイキャスト自己影 × 3D 接合部 AO）**
   - `packages/core/src/nodes/draw/voxel.ts` — 既存グラフと 0 バイト完全後方互換を保ったまま、以下を追加：
     - **6 種の 3D ローカル UV 模様（`shape.pattern` / `patternScale`）**: `panel`（装甲パネル溝＋キャッチライト）・`rivets`（鋲）・`stripes`（斜め警戒縞）・`checker`・`brick`・`vent`（放熱ルーバースリット）。ヒット点を形状ローカル座標へ投影するため 360° 回転しても模様が立体面に完全追従。
     - **3D レイキャスト自己影（`castShadows` / `shadowStrength`）**: ヒット点から光源方向へ二次 CSG レイを飛ばしてパーツ間の正確な 3D 落ち影を生成。
     - **3D 接合部 AO（`ao` / `aoRadius`）**: 法線半球 6 方向プローブでパーツ接合部・凹みを立体的に締める。
     - 共通 10 種 `DITHER_MODES`（`blueNoise` / `crosshatch` 等）へ拡張。

---

## 2. 代表作と視覚検証ログ

1. **`examples/dragon-crest-shield.px.json`（48×48 6F、`emerald` / `obsidian` バリアント付き）**:
   - `draw.sdf` 4 層（盾外枠 `roundedBox`+`polygon` `smoothUnion`+上角 `smoothSubtract`、盾面、竜紋 `star`+`crescent`+`capsule`、中央宝玉）→ `xform.deform mode:"perspective"` 2.5D ターン回転 → `pixel.shade` v2（`chrome`/`velvet`/`metal`/`gem`＋`blueNoise`）→ `pixel.crease`。
   - **100/100 (S)・`--strict` 警告 0・職人批評 v3 99/100 (S)・1x 視認性 97/100・17 色**。HD-2D `NORMAL` マップでも SDF 解析法線が 2.5D ターンに合わせて滑らかに 3D 回転することを視覚確認済み。
2. **`examples/voxel-mech-walker.px.json`（48×48 8F、`desert` / `arctic` バリアント付き）**:
   - `draw.voxel` v2 による 360° ターンテーブル二足歩行メカ（`panel` 胸部＆盾、`rivets` 脚＆右肩、`stripes` 警戒左肩、`vent` 背面放熱パック＆弾倉、CSG 減算センサーバイザー発光＋`castShadows`＋`ao: 0.56`＋`blueNoise`）。
   - **100/100 (S)・`--strict` 警告 0・職人批評 v3 96/100 (S)・1x 視認性 89/100・16 色**。旧 `draw.voxel`（模様・3D 影・3D AO なし）との Before/After 比較（差分 2,230/18,432 画素）で、同一 16 色のまま 3D レイキャスト自己影（胴体→脚・腕への落ち影、発光バイザー除外）とローカル UV 模様による圧倒的なディテール密度向上を確認済み。

---

## 3. テスト・品質検証結果

| 項目 | 結果 |
|---|---|
| `pnpm build`（esbuild 5 バンドル＋4 パッケージ厳格型検査） | **0 エラー** |
| `pnpm test`（全スイート＋Phase 19 コア＆CLI テスト＋決定性＋Playwright E2E） | **33 ファイル / 128 テスト 100% 通過** |
| `examples/` 基準画像回帰テスト | **既存 51 基準画像 0 バイト完全一致 ＋ 新規 2 作追加（計 53/53）** |
| `samples/` 全プリセット監査 | **全 48 プリセット 0 エラー**（`item-dragon-crest-shield` / `prop-voxel-mech-walker` 追加） |
| ノード定義・スキル同期 | **全 76 ノード**（`docs/NODES.md` 自動生成、`skills/pxgraph/` 44 レシピ / 48 プリセット同期済み） |
