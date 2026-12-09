# Phase 6 検証レポート：動き・揺れ・ピクセル VFX・親子リグ

実施日: 2026-12-06

## 1. 実装した機能一覧

### エンジン基盤の拡張
1. **時間軸マルチフレーム参照 (`ctx.inputAtFrame(name, frameOffset, wrapLoop?)`)**
   - [define.ts](../packages/core/src/nodes/define.ts) / [engine.ts](../packages/core/src/render/engine.ts)
   - `renderGraph` をノード単位トポロジカル順×全フレームキャッシュ評価へ拡張し、過去／未来フレームのバッファを参照可能にした。
   - GUI エディタ用の単フレーム全ノード評価 `renderFrameAllNodes` も同一の時間軸参照を解決し、CLI と 0 バイト一致する。
2. **簡易親子ボーンリグ (トップレベル `rig`)**
   - [types.ts](../packages/core/src/graph/types.ts) / [compile.ts](../packages/core/src/graph/compile.ts) / [layers.ts](../packages/core/src/nodes/composite/layers.ts) / [main.ts](../packages/cli/src/main.ts)
   - `rig.<bone> = { parent?, offset: [dx, dy] }` による親子階層オフセットの自動累積。
   - `composite.layers` の各エントリに `"bone": "<name>"` を指定するだけでボーン追従合成でき、同時に `$rig_<bone>_x` / `$rig_<bone>_y` 変数を自動注入（未使用でも `W_UNUSED_PARAM` を出さない）。
   - 未知の親ボーン／未知の `bone` 名を `E_RIG`、循環ボーン参照を `E_CYCLE` でコンパイル時検出。`pxgraph info` にも `rig` 一覧を表示。

### 新ノード 6 種（全 42 種 → **全 48 種**）
| カテゴリ | ノード | 主な役割 |
|---|---|---|
| `xform` | `xform.wave` | アンカー固定（`top`/`bottom`/`left`/`right`/`none`）＆遅れ位相によるシームレス揺れループ。`rampId`/`heightMap` を保持し下流 `pixel.shade` と連携 |
| `xform` | `xform.subpixel` | 1px 未満の端数移動（`dx`/`dy`）をエッジ画素のランプ 1 段シフトへ変換（半透明ゼロ・パレット厳守の微振動・呼吸表現） |
| `vfx` | `vfx.smear` | `mode: "arc"`（円弧斬撃スミア）／`mode: "linear"`（直線ダッシュスミア）。Bayer ディザ尾部消散＋孤立ドット自動除去 |
| `vfx` | `vfx.afterimage` | `inputAtFrame` を使ったマルチフレーム残像（`dither`/`solid`/`alpha`、`offsetPerStep`、`wrapLoop: "auto"|"true"|"false"`）。残像トーンは主役を食わない中明度帯（0.10..0.55）へ自動配置 |
| `vfx` | `vfx.flame` | 周期三角関数のみで炎の舌・上昇うねり・2px 火の粉を計算する完全シームレスループ炎 |
| `vfx` | `vfx.particles` | 6 プリセット（`burst`/`rise`/`rain`/`snow`/`orbit`/`sparkle`）× 5 形状（`dot`/`plus`/`diamond`/`streak`/`puff`）の完全決定的パーティクル |

- **GUI エディタ対応**: [GraphScreen.tsx](../packages/editor/src/ui/GraphScreen.tsx) に `エフェクト (vfx)` カテゴリ（`#ff6b35`）を追加。

---

## 2. 代表作 4 種の品質・診断結果

| 代表作 | サイズ / F | 色数 | バリアント | 法線 / GIF | ループ継ぎ目 | 警告 | 品質スコア |
|---|---|---:|---|---|---|---|---|
| [dash-slash-knight.px.json](../examples/dash-slash-knight.px.json) | 44×32 / 6F loop | 17 | 4 種 (`cyber`/`paladin`/`crimson`/`phantom`) | あり / あり | 45.69（隣接平均 55.48） | **0** | **95 / 100 (S)** |
| [campfire-vfx.px.json](../examples/campfire-vfx.px.json) | 32×32 / 6F loop | 13 | 4 種 (`campfire`/`soulfire`/`arcane`/`emerald`) | あり / あり | 9.36（隣接平均 8.15） | **0** | **100 / 100 (S)** |
| [explosion-vfx.px.json](../examples/explosion-vfx.px.json) | 32×32 / 6F 単発 | 9 | 4 種 (`fireball`/`plasma`/`poison`/`void`) | - / あり | 単発爆発 | **0** | **100 / 100 (S)** |
| [waving-banner.px.json](../examples/waving-banner.px.json) | 32×32 / 6F loop | 14 | 4 種 (`royal`/`crimson`/`forest`/`shadow`) | あり / あり | 15.32（隣接平均 15.82） | **0** | **100 / 100 (S)** |

---

## 3. 視覚確認から発見・改善したポイント

1. **炎・爆炎＋`pixel.glow` 併用時の白飛び防止**
   - 初回描画で `pixel.glow` の `innerBoost: 0.25` が `mask` 内の全画素をランプ最明色（白）で上書きしてしまい、`vfx.flame` と `firePuffs` の多段温度グラデーションが消失した。`innerBoost: 0` にし、さらに `vfx.flame` の白熱コアを底中央へ収めるよう係数調整したことで、深紅→橙→黄金→白熱芯の 4 段炎と石・薪への暖色照り返しが両立した。
2. **`ramp()` の色相シフト符号と自動色相シフトの活用**
   - 暖色炎で `shadowHueShift` に正の値（`+24`）を渡すと影が黄緑寄りに濁ることを実画から発見。自動色相シフト（`ramp($fireColor, 4)`）へ統一したところ、オレンジ炎・青炎・紫炎・緑炎の全バリアントで自然に締まったパレットが得られた。
3. **`vfx.afterimage` のトーン帯域とダッシュ軌跡の整合**
   - 残像の直前フレーム（`k=1`）がランプ最明色（白）になると主役シルエットと干渉して見づらかったため、残像トーンを中明度帯（`0.10..0.55`）へ抑えてディザ密度も整理。さらに 6F ループの `t = f / 6`（`0, 0.16, 0.33, 0.50, 0.66, 0.83`）に `keys` を厳密整合させることで、全フレームで残像が必ず進行方向の後方へ滑らかに流れるアクションになった。
4. **`vfx.particles` 非ループ `burst` の最終フレーム霧散カーブ**
   - 単発爆発の最終フレーム（`t = 1`）で `sin(age * π) == 0` となり完全空フレーム（`W_EMPTY`）になる問題を、非ループ時のみ `sin((0.12 + age * 0.78) * π)` の消散カーブへ改善。F0 の瞬発感と F5 の残り火・薄煙の霧散感を両立した。

---

## 4. テスト・監査・プリセット同期

- **全テスト (`pnpm test`)**: **9 ファイル / 49 テスト全通過（9.18s）**
  - 新規 [phase6.test.ts](../packages/core/test/phase6.test.ts)（8 テスト）：48 ノード登録、`rig` 累積＆`E_RIG`/`E_CYCLE`、`xform.wave`、`xform.subpixel`、`vfx.smear`（arc/linear）、`vfx.afterimage`（ループ/非ループ/`renderFrameAllNodes` 0 バイト一致）、`vfx.flame`、`vfx.particles`（全 6 プリセット×5 形状）、4 代表作の警告 0・S ランク検証。
  - **基準画像一致**: 既存 23 件（0 バイト変更なし）＋新規 4 件＝**全 27 基準画像 0 バイト一致**、全 48 ノード網羅。
- **プリセット＆スキル同期**: `samples/` に 4 プリセットを追加（全 22 素材、`pxgraph audit samples/` **エラー 0・平均スコア 98/100**）。`pnpm docs:nodes`・`pnpm skill:sync`（18 レシピ・22 プリセット同期）実行済み。
