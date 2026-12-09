# Phase 25 検証レポート: 表現力マスター拡張 III (1/4) — キャラクター生命造形＆ポートレート表現

日付: 2026-12-09  
対象: `pxgraph` Phase 25（全 **96 ノード**、既存 63 基準画像 0 バイト完全後方互換＋新規 2 基準画像＝計 **65 基準画像**、全 **60 プリセット**）

---

## 1. 実装した機能

### 1.1 新ノード `draw.eye`（RPG ポートレート＆キャラ用 瞳・眉・視線・まばたきジェネレータ、94 番目）
- **対象ファイル**: `packages/core/src/nodes/draw/eye.ts`
- **仕様**:
  - 5 種スタイル（`anime` 多段虹彩＆二重キャッチライト / `pixel` 小型 2〜3px 瞳 / `fierce` 鋭い戦士の吊り目 / `serpent` 縦スリット竜・魔族眼 / `glowing` 自発光精霊・魔眼）× 7 種感情プリセット（`neutral` / `happy` / `angry` / `sad` / `surprised` / `wink` / `closed`）。
  - 左右両目自動対称配置（`pair` / `spacing`）、アニメ式対応の視線追跡（`lookDir: [dx, dy]`）、感情連動の眉角度（`browOffset`）、頬紅（`blushColor`）、および HD-2D `emissiveMap` 自発光（魔眼・竜眼で `pixel.bloom` 連動）を 1 ノードに統合。明示色（`rampId = 0`）で描画するため後段 `pixel.shade` で瞳が潰されない。

### 1.2 新ノード `draw.hair`（流れる毛束＆連続接線 3D 法線のレイヤー髪造形ジェネレータ、95 番目）
- **対象ファイル**: `packages/core/src/nodes/draw/hair.ts`
- **仕様**:
  - 6 種スタイル（`bangs` 分け目付き前髪束 / `ponytail` 結び目細→中腹膨らみ→尖り毛先の躍動ポニーテール / `twinTails` 左右ツインテール / `flowing` 一体感あるロング流し髪 / `spiky` 英雄ツンツン髪 / `braid` 交互編み込み三つ編み＋タッセル）を実装。
  - 根元→中腹→鋭い毛先の 3 段テーパーベジェ毛束をローカル深度 Z で自然重ねし、連続接線 3D 円筒法線（`normalOverride`）を書き出すことで `pixel.shade` v2・`pixel.stylize` 異方性光沢帯と完全連動。シームレス風揺れループ（`swayAmp` / `swayCycles`）対応。

### 1.3 新ノード `draw.wing`（多層羽根・竜膜翼・妖精翅・機械翼ジェネレータ、96 番目）
- **対象ファイル**: `packages/core/src/nodes/draw/wing.ts`
- **仕様**:
  - 4 種スタイル（`feathered` 初列/次列/雨覆 3 層天使・戦乙女羽根 / `dragon` 高アーチ翼腕骨・手首鉤爪・凹弧スキャロップ皮膜の竜翼 / `fairy` 2 葉玉虫ディザシマー＆自発光翅脈の妖精翅 / `mech` 装甲バインダー＆鋭角発光エネルギーブレード機械翼）を実装。
  - 左右対称一括生成（`pair: true`）、羽端追従遅れ付き羽ばたき完全ループ（`flapAmp` / `flapCycles`）、解析 3D 法線（`normalOverride`）、および `emissiveMap` 発光を完備。

---

## 2. 代表作・視覚検証結果

全 3 種の標本ボード（`eye-emotions-styles.png` / `hair-6styles.png` / `wing-4styles.png`）および代表作 2 種を暗背景・明背景・HD-2D 4 チャンネル・バリアント確認シートおよびアニメーション GIF で目視検証した。

| 代表作 | サイズ / F | `score` | `--strict` 警告 | 職人批評 v3 | 色数 / 半透明 / 孤立 / 二重線 | 主な使用技法 |
|---|---|---|---|---|---|---|
| `examples/seraph-portrait-expressive.px.json` | 64×64 / 8F | **100/100 (S)** | **0** | **94/100 (S)** (`crawl: 51`, `面積変動: 2.5%`, `1x: 80`, `OKLCH: 100`) | 31 色 / 0 / 0 / 0 | `draw.eye`（左右視線移動＋F6 まばたき）＋`draw.hair`（`flowing` 背面＋`bangs` 前髪）＋`draw.wing`（多層羽ばたき天使翼）＋`draw.drape`＋`pixel.stylize`＋`pixel.bloom`＋`pixel.rimlight`（`moonlight` / `crimson` バリアント） |
| `examples/crimson-dragon-wings.px.json` | 64×64 / 8F | **100/100 (S)** | **0** | **96/100 (S)** (`crawl: 16`, `面積変動: 2.2%`, `1x: 80`, `OKLCH: 100`) | 23 色 / 0 / 0 / 0 | `draw.wing`（凹弧皮膜＆鉤爪付き竜翼羽ばたき）＋`draw.eye`（`serpent` 縦スリット自発光竜眼）＋`draw.sdf` 竜頭・双角＋`pixel.weather` 鱗微細質感＋`pixel.bloom`＋`pixel.rimlight`（`frostwyrm` / `abyssal` バリアント） |

### 視覚検証から得た改善フィードバック（実修正済み）
1. **`draw.hair` 塊シルエットの全面ブラッシュアップ**: 初回標本で `ponytail` の均一太さ・`flowing` の縦割れ・`spiky` の放射ピン状が目立ったため、3 段幅プロファイル（`rStart -> rMid -> rEnd`）と背面一体ボリューム層を導入。アニメ／JRPG らしい豊かな面シルエットと自然な毛先割れを実現した。
2. **`draw.wing` `dragon` 広大アーチ化＆`fairy` 内部ノイズ根絶**: 初回標本で `dragon` 付け根膜が縦に垂れ指骨が密集していた点、および `fairy` の透明穴に `pixel.outline` が黒点を打った点を修正。高アーチ手首＆細鋭指骨により象徴的な広大竜膜翼となり、`fairy` は内部穴抜きを廃してディザ玉虫シマーへ切替えて黒点ゼロを達成した。
3. **`draw.eye` `happy` アーチ連続化＆`seraph-portrait-expressive` パレット整理**: 笑顔アーチの段差を連結補完し、`seraph-portrait-expressive` のランプ段数を 34 色→31 色へ整理して **100/100 (S)**・**職人批評 v3 94/100 (S)** を達成した。

---

## 3. テスト・後方互換性・同期確認

- `pnpm docs:nodes`: 全 **96 ノード**を `docs/NODES.md` へ自動生成確認。
- `pnpm skill:sync`: 全 **56 レシピ**＋全 **60 プリセット**を `skills/pxgraph/` へ同期確認。
- `pnpm test`: 全 **45 ファイル / 157 テスト 100% 合格**。
  - 既存 63 基準画像との **0 バイト完全後方互換**を確認（＋新規 2 基準画像＝計 **65 基準画像**）。
  - `samples/` 全 **60 プリセット**監査 0 エラー確認。
  - `packages/core/test/phase25.test.ts` および `packages/cli/test/phase25.test.ts` がすべて通過。
