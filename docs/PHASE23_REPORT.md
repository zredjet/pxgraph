# Phase 23 検証レポート: 表現力マスター拡張 II (3/4) — 聖堂建築・動的岸辺水景・樹木 v2

日付: 2026-12-08  
対象: `pxgraph` Phase 23（全 **90 ノード**、既存 59 基準画像 0 バイト完全後方互換＋新規 2 基準画像＝計 **61 基準画像**、全 **56 プリセット**）

---

## 1. 実装した機能

### 1.1 新ノード `draw.arch`（ゴシック聖堂建築＆ステンドグラス＆石柱＆城壁＆錬鉄柵、89 番目）
- **対象ファイル**: `packages/core/src/nodes/draw/arch.ts`
- **仕様**:
  - 5 種建築スタイルを 1 ノードに統合:
    - **`gothicArch`**: 2 中心尖頭オジーブアーチ（頂点高さ厳密解決により `y = y0` に鋭い尖頭と要石キーストーンを形成）＋放射楔石目地＋柱脚台座＋奥壁シャドウ。
    - **`roseWindow`**: 外環石枠＋放射鉛桟マリオン＋外周尖頭トレフォイル＋3 色自発光ステンドグラス区画（`glassColorA`/`B`/`C`、`glassEmissive` で HD-2D `emissiveMap` ＆ `pixel.bloom` 連動）。
    - **`pillar`**: 段付き柱頭（アバカス＋エキヌス）＋縦溝フルーティング円柱身＋石胴ドラム継ぎ目＋台座。
    - **`battlement`**: 笠石付きマーロン凹凸＋互い違いアシュラー石積み＋狭間銃眼スリット。
    - **`fence`**: 上中下横桟＋ひし形槍先フィニアル付き錬鉄柵＋装飾リング。
  - 全スタイルで立体 `heightMap`・解析 3D 法線（`normalOverride`）を書き出し、`pixel.shade` v2・`pixel.weather`（ひび割れ/苔）・`pixel.bloom` とシームレスに連携する。

### 1.2 新ノード `draw.water`（動的岸辺ピクセル水面ジェネレータ、90 番目）
- **対象ファイル**: `packages/core/src/nodes/draw/water.ts`
- **仕様**:
  - `mode: "pond"`（有機楕円池＋全周岸辺フォーム）・`"topDown"`（見下ろし角丸水面＋岸辺白波）・`"side"`（正弦波でうねる横視点水面断面＋水中コースティクス光条）の 3 モードを実装。
  - 呼吸するように寄せては返す岸辺白波フォーム帯（`foamWidth`）、手描き風の 3〜6px 水平ピクセル水紋＆きらめき（`glint`・`waveSpeed` 完全ループ）、落ち影付き切り欠き蓮葉＆睡蓮（`lilies` / `lotusColor`）、波法線（`normalOverride`）、および高 `specularMap` を自動生成する。

### 1.3 `draw.tree` v2（木漏れ日・葉房そよぎ・桜花/果実・3D 球塊法線 — 0 バイト完全後方互換）
- **対象ファイル**: `packages/core/src/nodes/draw/tree.ts`
- **仕様**:
  - 既存パラメータの既定挙動を 1 ビットも変えず（`ancient-tree.px.json` 等既存 59 基準画像と 0 バイト一致）、4 種のオプトイン表現を追加:
    - `dapple`（樹冠左上向きの木漏れ日ポケット塊）
    - `swayAmp`（葉房ごとの位相差付きシームレス風そよぎループ、幹は固定）
    - `blossomColor` / `blossomDensity` / `blossomEmissive`（孤立 1px ゼロの 3px 桜花・紅葉・果実クラスター）
    - `writeNormal`（個別葉房ドーム法線＋樹冠マクロ法線ブレンドの 3D 球塊法線＋幹円柱法線）

---

## 2. 代表作・視覚検証結果

全 3 種の標本ボード（`arch-5styles.png` / `water-3modes.png` / `tree-v1-vs-v2.png`）および代表作 2 種を暗背景・明背景・HD-2D 4 チャンネル・バリアント確認シートおよびアニメーション GIF で目視検証した。

| 代表作 | サイズ / F | `score` | `--strict` 警告 | 職人批評 v3 | 色数 / 半透明 / 孤立 / 二重線 | 主な使用技法 |
|---|---|---|---|---|---|---|
| `examples/cathedral-rose-sanctum.px.json` | 64×64 / 6F | **100/100 (S)** | **0** | **97/100 (S)** (`crawl: 2`, `面積変動: 0%`, `1x: 80`, `OKLCH: 100`) | 19 色 / 0 / 0 / 0 | `draw.arch` 4 種競演（尖頭アーチ・自発光バラ窓・左右フルーテッド石柱・錬鉄柵）＋`pixel.weather` ひび割れ＋`draw.vine` 蔦＋`composite.layers` v2 `screen` 差し込み光＋`pixel.bloom`＋`pixel.rimlight`（`amethyst` / `crimson` バリアント） |
| `examples/sakura-pond-shrine.px.json` | 64×64 / 6F | **100/100 (S)** | **0** | **94/100 (S)** (`crawl: 42`, `面積変動: 0%`, `1x: 80`, `OKLCH: 100`) | 29 色 / 0 / 0 / 0 | `draw.tree` v2（木漏れ日・桜花・3D 球塊法線・葉房そよぎループ）＋`draw.water` 岸辺白波フォーム＆水平水紋＆睡蓮＋`draw.arch` 石灯籠柱＋`vfx.weather` 桜吹雪＋`bridgeRamp`（`autumn` / `moonlit` バリアント） |

### 視覚検証から得た改善フィードバック（実修正済み）
1. **`draw.arch` `gothicArch` 尖頭頂点の幾何学修正**: 初回標本で 2 中心円弧の交点（尖頭）が `y = y0` より上へ飛び出して平らに切れていた。`archApexH = sqrt(outerR^2 - centerShift^2)` から `springY = y0 + archApexH` を厳密算出するよう修正したことで、ゴシック大聖堂らしい鋭い尖頭アーチと頂点要石（キーストーン）が完璧に造形された。
2. **`draw.water` 深度カーブ＆`sakura-pond-shrine` 時間軸平滑化**: `topDown` 中央部のディザ粒を落ち着かせて深い青〜浅瀬の対比を明瞭にし、`sakura-pond-shrine` のそよぎ振幅・花びら枚数を最適化して職人批評 v3 を 92 → **94/100 (S)** へ引き上げた。

---

## 3. テスト・後方互換性・同期確認

- `pnpm docs:nodes`: 全 **90 ノード**を `docs/NODES.md` へ自動生成確認。
- `pnpm skill:sync`: 全 **52 レシピ**＋全 **56 プリセット**を `skills/pxgraph/` へ同期確認。
- `pnpm test`: 全 **41 ファイル / 147 テスト 100% 合格**。
  - 既存 59 基準画像（`ancient-tree.px.json` 含む）との **0 バイト完全後方互換**を確認（＋新規 2 基準画像＝計 **61 基準画像**）。
  - `samples/` 全 **56 プリセット**監査 0 エラー確認。
  - `packages/core/test/phase23.test.ts` および `packages/cli/test/phase23.test.ts` がすべて通過。
