# Phase 27 検証レポート: 表現力マスター拡張 III (3/4) — 天球オーロラ × 岩崖・浮遊島 × 生態系ボタニカル（100 ノード突破）

日付: 2026-12-09  
対象: `pxgraph` Phase 27（全 **102 ノード**［`draw.sky` で記念すべき 100 ノード突破］、既存 67 基準画像 0 バイト完全後方互換＋新規 2 基準画像＝計 **69 基準画像**、全 **64 プリセット**）

---

## 1. 実装した機能

### 1.1 新ノード `draw.sky`（記念すべき **100 番目** — 天球・星空・月・日食・オーロラ・星雲ジェネレータ）
- **対象ファイル**: `packages/core/src/nodes/draw/sky.ts`
- **仕様**:
  - 5 種スタイル（`starryNight` 淡い天の川＆瞬く十字星 / `aurora` 多層縦フルート極光カーテン / `eclipse` 漆黒月＋横長赤道コロナ翼＆ダイヤモンドリング閃光 / `sunset` レトロ大気スリット帯付き夕日＆夕焼け霞 / `nebula` 渦巻く宇宙星雲ガス＆暗黒塵レーン）。
  - 月齢制御（`moonPhase`: クレーター満月〜三日月〜逆三日月）、横シームレス（`tile: true` でそのままパララックス空層に直結）、完全ループ極光・星瞬き、および天体・オーロラ・星・コロナの HD-2D `emissiveMap` 自動出力を 1 ノードで完備。

### 1.2 新ノード `draw.rock`（天空浮遊島・層理岩崖・多面体巨石・鍾乳石・六角柱状節理ジェネレータ、101 番目）
- **対象ファイル**: `packages/core/src/nodes/draw/rock.ts`
- **仕様**:
  - 5 種スタイル（`floatingIsland` 草/雪天板＋段差逆三角岩盤＋垂れ下がる根＆2×2+ 浮遊衛星小岩 / `cliff` 層理断崖壁 / `boulder` 平坦底面＆角張り切子面の多面体巨石 / `stalactite` 天井鍾乳石・床石筍［`direction: "both" | "down" | "up"`］ / `basalt` 六角平頂＆3 面ファセット柱状節理）。
  - 大切子面＋Voronoi 面取りによる鋭利な解析 3D 法線（`normalOverride`）を書き出し、`pixel.shade` v2 で角張った地質陰影を生成。

### 1.3 新ノード `draw.flora`（草むら・野花・発光キノコ群生・シダ・水辺ガマ＆葦・海底サンゴジェネレータ、102 番目）
- **対象ファイル**: `packages/core/src/nodes/draw/flora.ts`
- **仕様**:
  - 6 種スタイル（`grass` 風波多層草むら / `flowers` 5 弁野花クラスター＆発光花芯 / `mushrooms` 背丈コントラスト＆深いベル傘＆発光ヒダ＆発光斑点の幻想キノコ群生 / `fern` 羽状抜け付きアーチシダ葉 / `reeds` 水辺葦＆茶色ビロードのガマ穂 / `coral` 再帰分岐＆丸先端ポリプの海底サンゴ）。
  - 孤立 1px ゼロの面クラスター造形・根元固定の完全ループ風揺れ（`swayAmp` / `swayCycles`）・立体 3D 法線（`normalOverride`）・HD-2D `emissiveMap` 発光を完備。

---

## 2. 代表作・視覚検証結果

全 3 種の標本ボード（`sky-5styles.png` / `rock-5styles.png` / `flora-6styles.png`）および代表作 2 種を暗背景・明背景・HD-2D 4 チャンネル・バリアント確認シートおよびアニメーション GIF で目視検証した。

| 代表作 | サイズ / F | `score` | `--strict` 警告 | 職人批評 v3 | 色数 / 半透明 / 孤立 / 二重線 | 主な使用技法 |
|---|---|---|---|---|---|---|
| `examples/aurora-floating-citadel.px.json` | 96×64 / 6F | **100/100 (S)** | **0** | **95/100 (S)** (`crawl: 19`, `面積変動: 0%`, `1x: 70`, `OKLCH: 100`) | 27 色 / 0 / 0 / 0 | `draw.sky`（`aurora` 2 層極光＆三日月星空）＋`draw.rock`（`floatingIsland` 浮遊島＆鋭利ファセット法線）＋`draw.arch` 城壁＋`draw.sdf` 尖塔＋`draw.flora` 崖草＋`vfx.waterfall` 落下滝＋`bridgeRamp`＋`pixel.bloom`＋`pixel.rimlight`（`crimson` / `winter` バリアント） |
| `examples/bioluminescent-mushroom-grove.px.json` | 64×64 / 6F | **100/100 (S)** | **0** | **95/100 (S)** (`crawl: 19`, `面積変動: 0%`, `1x: 70`, `OKLCH: 100`) | 24 色 / 0 / 0 / 0 | `draw.flora`（`mushrooms` 発光キノコ群生＋`fern` 揺れるシダ＋`flowers` 野花）＋`draw.rock`（`boulder` 苔むす角張り巨石）＋`draw.sky` 星夜森背景＋`vfx.weather` ホタル＋`pixel.bloom`＋`pixel.rimlight`（`amber` / `amethyst` バリアント） |

### 視覚検証から得た改善フィードバック（実修正済み）
1. **`draw.sky` 天の川＆月暈の繊細化と日食コロナ翼の強調**: 初回標本で天の川が白く主張しすぎ、三日月の暗側にも明るい暈が出ていた点を調整。天の川に暗黒塵リフトと淡い階調を与え、月暈を光側のみへ限定し、日食には横長赤道コロナ翼と 4 芒ダイヤモンドリング閃光を加えた。
2. **`draw.rock` `boulder` の角張り切子面化＆`floatingIsland` 大ファセット整理**: 初回標本で巨石が球状に見えた点を平坦底面＋7 頂点多角形＋3 大切子面法線へ刷新し、浮遊島も明暗の切子面がくっきり立つ地質表現へ磨き上げた。
3. **`draw.flora` `mushrooms` 構図＆`fern` 羽状抜け＆`coral` 先端ローブ整理**: キノコ群生を背丈差・曲がり柄・深いベル傘へ刷新し、シダは葉間隔を広げてブロッコリー化を解消、サンゴは分岐点のコブを廃して先端ローブのみ丸く膨らませた。

---

## 3. テスト・後方互換性・同期確認

- `pnpm docs:nodes`: 全 **102 ノード**を `docs/NODES.md` へ自動生成確認。
- `pnpm skill:sync`: 全 **60 レシピ**＋全 **64 プリセット**を `skills/pxgraph/` へ同期確認。
- `pnpm test`: 全 **49 ファイル / 165 テスト 100% 合格**。
  - 既存 67 基準画像との **0 バイト完全後方互換**を確認（＋新規 2 基準画像＝計 **69 基準画像**）。
  - `samples/` 全 **64 プリセット**監査 0 エラー確認。
  - `packages/core/test/phase27.test.ts` および `packages/cli/test/phase27.test.ts` がすべて通過。
