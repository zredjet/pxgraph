# Phase 21 検証レポート: 表現力マスター拡張 II (1/4) — Aseprite 級レイヤー合成・光学ブルーム・指向性リムライト

日付: 2026-12-07  
対象: `pxgraph` Phase 21（全 **84 ノード**、既存 55 基準画像 0 バイト完全後方互換＋新規 2 基準画像＝計 **57 基準画像**、全 **52 プリセット**）

---

## 1. 実装した機能

### 1.1 `composite.layers` v2（Aseprite 級 6 新ブレンドモード × アニメ可能 `opacity` × ディザゲート × パレットスナップ）
- **対象ファイル**: `packages/core/src/graph/types.ts`, `packages/core/src/nodes/define.ts`, `packages/core/src/graph/compile.ts`, `packages/core/src/render/engine.ts`, `packages/core/src/nodes/composite/layers.ts`
- **追加モード（全 13 モード）**:
  - 既存 7 モード（`normal` / `subtract` / `mask` / `replace` / `behind` / `heightAdd` / `maxHeight`）を 0 バイト完全後方互換で維持。
  - 新規 6 モードを追加: **`multiply`**（影のせ・陰影深掘り）、**`screen`**（柔らかい光重ね）、**`add`**（エネルギー加算発光）、**`overlay`**（硬調コントラスト強調）、**`softLight`**（Pegtop 滑らか質感なじませ）、**`clip`**（下層不透明シルエット内へ厳密クリッピング上塗り・1px もはみ出さない）。
- **ピクセル規律厳守の追加属性**:
  - レイヤー別 **`opacity`**（`0..1`、式・アニメ対応）、**`dither`**（`none` / `blueNoise` / `bayer4` 等 10 種ディザゲートで半透明ゼロのまま滑らかな透過合成）、**`snapToPalette`**（ノード共通＆レイヤー別指定で既存パレット内へ最近傍スナップし色数膨張を防止）。

### 1.2 新ノード `pixel.bloom`（光学ブルームハロー＆4 芒スターグレア、83 番目）
- **対象ファイル**: `packages/core/src/nodes/pixel/bloom.ts`
- **仕様**:
  - `emissiveMap`（`source: "emissive"`）・輝度閾値（`source: "luma"`）・両方（`source: "both"`）からガウス径方向ブルームハローと、局所極大点からの 4 芒スターグレア（`starLength`, `starAngle`）を単体グラフ内で放射。
  - 既存不透明面へのソフト回り込み光（減衰・ラップ係数調整により金属や暗部のコントラストを白飛びさせず保持）と、透明領域への外周ハロー（`insideOnly: true` でシルエット固定も可能）を両立。
  - `dither: "blueNoise"`（10 種対応）＋`snapToPalette: true`＋`cleanOrphans: true` により、**半透明ゼロ・孤立 1px ゼロ**でパレット規律を保ちつつ `emissiveMap` も HD-2D 出力へ伝搬する。

### 1.3 新ノード `pixel.rimlight`（指向性シルエットリムライト、84 番目）
- **対象ファイル**: `packages/core/src/nodes/pixel/rimlight.ts`
- **仕様**:
  - 5×5 Sobel 勾配から外向きシルエット法線を算出し、指定逆光方向 `light: [lx, ly]` を向く外周 `rimWidth`（1〜2px）のエッジへ鋭いリムハイライトを付与。
  - 暗い最外周輪郭を自動判定して 1px 内側本体へリムを乗せる `skipOutline: true` と、強逆光側の輪郭線自体をリム色寄りへ柔らかく起こす `softenOutline: true` を両立。
  - 2 ノード直列（例: 右上シアン＋左下マゼンタ、左上冷月光＋左下暖ランタン）の**デュアル逆光**、`maskRamp` による部位限定、`emissive` 出力、`snapToPalette` にすべて対応。

---

## 2. 代表作・視覚検証結果

全代表作および標本ボード（`blend-6modes.png` / `blade-progression.png`）を暗背景・明背景・HD-2D 4 チャンネル・バリアント確認シートおよびアニメーション GIF で目視確認した。

| 代表作 | サイズ / F | `score` | `--strict` 警告 | 職人批評 v3 | 色数 / 半透明 / 孤立 / 二重線 | 主な使用技法 |
|---|---|---|---|---|---|---|
| `examples/neon-cyber-blade.px.json` | 48×48 / 6F | **100/100 (S)** | **0** | **99/100 (S)** (`crawl: 1`, `面積変動: 0.3%`, `1x: 92`, `OKLCH: 100`) | 12 色 / 0 / 0 / 0 | `clip` 刃紋回路＋`multiply` 暗部締め＋`add` 脈動エネルギー＋`pixel.bloom` 十字光芒＋シアン×マゼンタ 2 方向 `pixel.rimlight`（`crimson`/`emerald` バリアント） |
| `examples/stained-relic-lantern.px.json` | 48×48 / 6F | **100/100 (S)** | **0** | **97/100 (S)** (`crawl: 5`, `面積変動: 0.2%`, `OKLCH: 100`) | 15 色 / 0 / 0 / 0 | `multiply` ステンド格子影＋`clip` ガラス内 `vfx.flame`＋`pixel.shade` 内蔵点光源＋`screen` 脈動光暈（`blueNoise`）＋`pixel.bloom` 暖色ハロー＆十字光芒＋左上月光 `pixel.rimlight`（`softenOutline: true`、`amethyst`/`emerald` バリアント） |

### 視覚検証から得た改善フィードバック（実修正済み）
1. **初回 `pixel.bloom` の白飛び＆端切れ修正**: 初期係数では `source: "both"` の高輝度金属まで強く回り込み、暗クロームのコントラスト低下および上端スター光芒の `W_CLIPPED` が発生した。`bloom.ts` の面内回り込み係数を抑えつつ（`0.42 → 0.22`、`wrap 0.72 → 0.54`）、代表作を `source: "emissive"`＋`tint` 指定＆`pixel.rimlight` を `pixel.bloom` 後段に配置することで、暗クロームの締まり・鮮やかな発光光芒・2 方向リムの立体分離が両立し、両作とも **100/100 (S)・警告 0・職人批評 97〜99/100 (S)** に到達した。
2. **斜めスター光の孤立ドット抑止**: `starAngle: 45` の斜め先端に 1px 孤立点が出たため、`neon-cyber-blade` では `starAngle: 0`（正十字光芒）を採用し孤立 0・1x 視認性 92 を達成した。

---

## 3. テスト・後方互換性・同期確認

- `pnpm docs:nodes`: 全 **84 ノード**を `docs/NODES.md` へ自動生成確認。
- `pnpm skill:sync`: 全 **48 レシピ**＋全 **52 プリセット**を `skills/pxgraph/` へ同期確認。
- `pnpm test`: 全 **37 ファイル / 138 テスト 100% 合格**。
  - 既存 55 基準画像との **0 バイト完全後方互換**を確認（＋新規 2 基準画像＝計 **57 基準画像**）。
  - `samples/` 全 **52 プリセット**監査 0 エラー確認。
  - `packages/core/test/phase21.test.ts`（全 13 ブレンドモード・`clip` 非逸脱・アニメ `opacity`＋`blueNoise`＋`snapToPalette`、`pixel.bloom` 3 ソース・スター光芒・`insideOnly`、`pixel.rimlight` 逆方向重心反転・`softenOutline`・`maskRamp`）および `packages/cli/test/phase21.test.ts`（2 代表作の `--strict`・100/100 S・職人批評 S・バリアント・HD-2D 4ch 0 バイト決定性・`pxgraph nodes`）がすべて通過。
