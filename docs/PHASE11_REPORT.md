# Phase 11 検証レポート — 職人品質のピクセル表現 v3（Pixel Craft Mastery）

実施日: 2026-12-07

## 1. 実装サマリー

Phase 11 では「表現力の極致（方向 A）」として、OKLCH 知覚均等カラー科学、色覚多様性チェック、職人仕上げ 2 ノード、高度環境・魔法 VFX 5 ノード、および日本語ドット文字＆RPG UI 3 ノード（計 10 新ノード・全 68 ノード）を実装した。

### A. OKLCH 知覚均等カラーランプ & 色覚多様性チェッカー
- **`oklchRamp(base, count[, shadowHue, lightHue, darkL, lightL])`** (`packages/core/src/graph/color.ts`, `expr.ts`, `compile.ts`):
  - Björn Ottosson OKLab/OKLCH 変換＋二分探索 sRGB ガモットクランプを純粋 TS で実装。
  - 肌色・黄色系（OKLCH 45°〜115°）は影を暖赤方向（35°）へ自動シフトするため従来の HSL で起きがちな泥臭い黄土色化を防ぎ、青〜紫系も均等な明度ステップで美しく展開する。
- **`pxgraph render --check-a11y`** (`packages/core/src/render/a11y.ts`, `packages/cli/src/contact.ts`, `main.ts`):
  - Viénot/Machado リニア RGB 行列による 2 型（D 型）・1 型（P 型）・3 型（T 型）色覚シミュレーションと明度グレースケール（VALUE）を並べた確認シート `*.a11y.contact.png` を生成。
  - WCAG 相対輝度コントラスト比・明度レンジ・D/P 型での色衝突ペア数を定量診断し `PASS / CAUTION` 判定を表示する。

### B. 職人仕上げ 2 ノード + 高度環境/魔法 VFX 5 ノード + RPG UI 3 ノード + `draw.text` 日本語かな
1. **`pixel.castShadow`** (`packages/core/src/nodes/pixel/castShadow.ts`): 光源方向と高さマップから地面への斜光シルエット投影影（`ground`）・高さマップレイマーチ自己影（`self`）・両方（`both`）を整数グリッド生成。
2. **`pixel.clusterShade`** (`packages/core/src/nodes/pixel/clusterShade.ts`): 同一ランプ内の 1〜2px 細粒陰影を隣接最頻トーンへ吸収し、輪郭並走バンディングと内部ジャギーを整理（輪郭・目・装飾は `rampId === 0` で厳密保護）。
3. **`pixel.caustics`** (`packages/core/src/nodes/pixel/caustics.ts`): 周期ボロノイによるシームレス水底コースティクス光網（HD-2D `specularMap`/`emissiveMap` 自動反映）。
4. **`vfx.lightning`** (`packages/core/src/nodes/vfx/lightning.ts`): 中点変位フラクタルによる整数分岐稲妻・電撃アーク（フレームフリッカー＋白熱コア `emissiveMap: 255`）。
5. **`vfx.smoke`** (`packages/core/src/nodes/vfx/smoke.ts`): セル調クラスター雲煙・湯気・たなびく煙（完全ループ＆ワンショット対応・マット立体高さマップ付き）。
6. **`vfx.ripple`** (`packages/core/src/nodes/vfx/ripple.ts`): 楕円水面波紋リング（終盤は半透明ゼロの破線ドット消滅）＋放物線水しぶきクラウン＋高光沢 `specularMap`。
7. **`vfx.godray`** (`packages/core/src/nodes/vfx/godray.ts`): 斜めに差し込む秩序ディザ（Bayer4/Bayer2/Checker）光条＋周期シマー＋ソフト `emissiveMap`。
8. **`draw.text` `jp7` 日本語かな＆RPG アイコン対応** (`packages/core/src/nodes/draw/jpFont.ts`, `text.ts`): 外部フォントゼロで 7×7 ひらがな 46 字・カタカナ 46 字・小書き仮名・濁音/半濁音自動合成・記号＋RPG アイコン（`{heart}`/`{sword}`/`{shield}`/`{coin}`/`{star}`/`{gem}`/`{potion}`/`{key}`）をプロポーショナル混在描画（既存 `3x5`/`5x7`/`8x8` ASCII と 0 バイト互換）。
9. **`draw.progressBar`** (`packages/core/src/nodes/draw/progressBar.ts`): `classic`/`bevel`/`crystal` の RPG HP/MP ゲージ＋均等目盛り＋斜めシマー光沢アニメーション。
10. **`draw.iconFrame`** (`packages/core/src/nodes/draw/iconFrame.ts`): `ornate`/`stone`/`wood`/`crystal` 額縁＋5 段階レア度配色＋時計回り市松クールダウンワイプ＋選択時角ハイライト閃光。
11. **`draw.cursor`** (`packages/core/src/nodes/draw/cursor.ts`): `arrow`/`hand`/`brackets`/`reticle` RPG 選択カーソル＆周期バウンスアニメ。

---

## 2. 代表作 4 種の品質スコア・視覚確認・改善記録

| 代表作 (`examples/`) | 解像度 / フレーム | スコア | 警告 | 孤立 / 二重角 | `--check-a11y` | 主な使用機能 |
|---|---|---|---|---|---|---|
| `rpg-portrait-heroine.px.json` | 48×48 / 6F (4 clips, 3 variants) | **100 / 100 (S)** | 0 | 0 / 0 | 18.02:1 / D:0 P:0 **PASS** | `oklchRamp`, `pixel.clusterShade`, `draw.iconFrame`, 瞬き＆口パク＆喜怒哀楽 |
| `storm-obelisk.px.json` | 48×48 / 6F loop (3 variants) | **100 / 100 (S)** | 0 | 0 / 0 | 19.23:1 / D:0 P:0 **PASS** | `vfx.lightning`, `vfx.smoke`, `vfx.godray`, `pixel.castShadow(both)`, HD-2D 3ch |
| `fountain-plaza.px.json` | 48×48 / 6F loop (3 variants) | **100 / 100 (S)** | 0 | 0 / 0 | 15.8+:1 **PASS** | `pixel.caustics`, `vfx.ripple`, `pixel.castShadow(ground)`, `oklchRamp`, HD-2D 3ch |
| `rpg-hud-jp.px.json` | 96×48 / 6F loop | **100 / 100 (S)** | 0 | 0 / 0 | 18.00:1 / D:0 P:0 **PASS** | `draw.text(jp7)`, `draw.progressBar`, `draw.iconFrame(cooldown)`, `draw.cursor` |

### 視覚確認で発見・改善したポイント
1. **ポートレート肌 OKLCH 影明度調整**: 初回描画の目視で顎下の影が濃い茶色に落ちていたため、`oklchRamp($skinColor, 4, -18, 10, 0.64, 0.95)` と目元の柔らかなハイライト配置へ調整し、16-bit JRPG らしい瑞々しい表情へ刷新。
2. **噴水投影影の右端余白確保**: 初回描画で斜光投影影が `x=48` に 1px 触れて `W_CLIPPED` になったため、噴水を 2px 左へ寄せ仰角を微調整（`1.35 -> 1.55`）して警告 0・100/100 S を達成。
3. **日本語 HUD の外周余白と右端文字収まり**: 初回は `draw.nineSlice` が `0..96` いっぱいで `W_CLIPPED` が発生していたため、`x:2, y:2, w:92, h:44` で 2px の余白を確保し、`ゆうしゃ★LV12` の文字間隔を `0` にして金枠内へ綺麗に収めた。

---

## 3. テスト・検証結果

- **ノード数**: 58 → **68 ノード**（`docs/NODES.md` 自動生成済み）
- **基準画像**: 35 → **39 基準画像**（既存 35 枚は 1 バイトも無変更）
- **プリセット集 (`samples/`)**: 30 → **34 プリセット**（`pnpm skill:sync` で 30 レシピ / 34 プリセット同期済み・監査エラー 0）
- **全テスト (`pnpm test`)**: **17 ファイル / 79 テスト全合格**
