# Phase 3 報告（表現力・アニメーション・量産）

2026-12-06。ROADMAP「Phase 3 表現力・アニメーション・量産」の作業を終え、同日に人間から Phase 3 完了の OK 判定を得た。

## 1. 完了条件の検証結果

| 完了条件（ROADMAP） | 状況 | 検証内容 |
|---|---|---|
| 複数クリップを持つキャラクター、オートタイルセット、色/装備バリアントが `examples/` に揃い、人間が確認する | **済（2026-12-06 人間 OK）** | `knight-clips.px.json`（6 クリップ・4 バリアント・2 部品・法線マップ、スコア 100/S）、`grass-autotile.px.json`（47 枚ブロブ・4 バイオーム・法線マップ）、`dungeon-autotile16.px.json`（16 枚・3 バリアント）、`ui-panel.px.json`（9-slice UI・4 バリアント・法線マップ、スコア 100/S） |
| すべての機能で決定性テストが通る | **済** | `pnpm test`: **6 ファイル 31 テスト全通過（6.43s）**。全 34 ノード網羅・19 基準画像一致・`--all-clips` 統合シート＆統合法線マップの 2 回連続バイト一致を確認 |

---

## 2. 実装したもの

### 部品化（`parts`）と `pxgraph part list / import`

- グラフ内トップレベル `parts.<name>` で再利用サブグラフを定義し、`nodes` から `type: "part.<name>"` で呼び出せる（`packages/core/src/graph/parts.ts`）。入れ子・部品内 `output.*` は `E_PART`、未使用部品は `W_UNUSED_PART`。
- 共通部品ライブラリ `skills/pxgraph/parts/common.px.json`（`blingSparkle`・`outlineClean`・`groundShadow`・`pixelEyes`）を同梱。
- `pxgraph part list [<file>]` / `pxgraph part import <target> <partName> [--from <source>]`（CST 最小差分取り込み）。

### マルチクリップ＆多方向（`clips`）

- 数値式に比較・分岐関数（`eq`, `neq`, `lt`, `lte`, `gt`, `gte`, `if`, `select`, `sqrt`, `pow`）と `bool` パラメータ参照を追加し、`composite.layers` や `draw.grid` の `visible` に数値式（例: `"eq($dir, 0)"`）を書けるようにした。
- トップレベル `clips.<name>`（`frames`, `fps`, `loop`, `anchor`, `params`, `description`）を実装。
- `pxgraph render --clip <name>` / `--all-clips`（全クリップ書き出し＋統合シート `*.clips.sheet.png`・`*.clips.sheet.json`・統合法線マップ `*.clips.normal.png`・一覧確認シート `*.clips.contact.png`）。

### オートタイル（16 枚 / 47 枚）＆ 9-slice UI 生成

- `pattern.autotile`: 4 方向 16 枚（`bitmask16`, 4×4）および 8 方向ブロブ 47 枚（`blob47`, 12×4、Godot/RPG 標準ビットマスク表 `AUTOTILE_16_MASKS` / `AUTOTILE_47_MASKS` を公開）・単体（`single`）を一括生成。高さマップ付きで `pixel.shade`・2D 法線マップと連動。
- `draw.nineSlice`: RPG ウィンドウ・ボタン枠（角スタイル `square`/`chamfer`/`round`/`ornate`・ベベル `raised`/`inset`/`flat`・四隅リベット・内外 1px 輪郭）。
- 全ノード数は **34 種**（`pnpm docs:nodes` で `docs/NODES.md` へ反映済み）。

### バリアント（`variants`）・`--all-variants`・`--sweep`

- トップレベル `variants.<name>` で色や装備トグルの組み合わせを定義（優先順: `--set` > `--variant` > `--clip` > `params` 既定値）。
- `pxgraph render --variant <name>` / `--all-variants`（全バリアント書き出し＋横並び比較シート）/ `--sweep <param>=<v1>,<v2>,...`。

### 高さマップからの 2D 法線マップ同期出力（`output.*.normal`）

- `packages/core/src/render/normal.ts`: `PixelBuffer.heightMap` から 3×3 Sobel 勾配で決定的なタンジェント空間 2D 法線マップ（`+X` 右・`+Y` 上・`+Z` 手前、影フラグ除外）を生成。
- `output.sheet` / `output.sequence` に `normal: true`, `normalStrength` を追加し、`*.normal.png` と `*.normal.contact.png` を同時出力。

### 品質・量産 CLI ＆ GUI 連携

- `pxgraph score <file>`（0〜100 点・S〜D ランク・5 カテゴリ採点＋改善ヒント）
- `pxgraph analyze <image.png>`（既存 PNG の色分布・孤立/二重線診断・推奨 `palette` JSON 抽出）
- `pxgraph recolor <file> --palette pico8|sweetie16|gameboy|endesga32|nes|apollo | --hue/--sat/--light`（CST 最小差分リカラー）
- `pxgraph fix <file> [--prune-unused] [--write]`（孤立/二重線への `pixel.cleanup` 自動挿入・未使用定義整理）
- `pxgraph audit <dir> [--strict] [--json]`（フォルダ一括検証・採点・色数集計。`examples/` 全 22 ファイルでエラー 0・平均スコア 97/100）
- GUI 調整画面（`TuneScreen.tsx`）に `クリップ`・`バリアント` 切替セレクタおよび `法線` プレビュー切替トグルを追加。
- `skills/pxgraph/`（`SKILL.md`、`format.md`、`parts/common.px.json`、10 レシピ）を更新済み。
