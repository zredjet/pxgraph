# Phase 1 報告

2026-12-06。ROADMAP「Phase 1 コアと CLI」の作業を終え、同日に人間から Phase 1 完了の OK 判定を得た。

## 1. 結論

目標は「GUI なしで AI がスキルと CLI だけでピクセルアート素材を納品できること、および既存ドット絵 PNG の加工ができること」。

実装を見ていない新しい 3 つの AI サブエージェントに、自己完結スキル（`skills/pxgraph/`）と `pxgraph` CLI だけを渡し、レシピにない 3 題（**黄金の鍵・浮遊するおばけ・ゆらめく水面タイル**）を作らせた。
3 名とも上限 8 回以内（6 回・5 回・7 回）で、**エラー 0・警告 0（`--strict` 通過）・パレット 6〜8 色・色替え `--set` 追従**まで仕上げた。`render` 所要時間は 25〜47ms。

| 完了条件（ROADMAP） | 状況 |
|---|---|
| 新しいセッションの AI が、スキルと `pxgraph nodes` だけでレシピにない題材 3 種（アイテム・キャラ/モンスター・タイル）を作れる | **済（2026-12-06 人間 OK）**（黄金の鍵・浮遊するおばけ・ゆらめく水面タイル） |
| 既存ドット絵 PNG を読み込み、色替え・輪郭付与・アニメ化をして書き出せる | 済。`examples/sprite-hit.px.json`・`examples/sprite-bounce.px.json`・`examples/swing-sword.px.json` |
| 全ノードに `examples/` のグラフと基準画像がある | 済。全 32 ノードを 15 個の `examples/*.px.json` が 100% 網羅し、基準画像回帰＆決定性テストを通過 |
| `pnpm test` が通る | 済。3 ファイル 18 テスト（型検査・CST 書き戻し・全 32 ノード網羅・GIF/連番・15 サンプル決定性＆基準画像一致）。所要 3.7 秒 |

---

## 2. Phase 0 報告の優先 5 項目への対応

| Phase 0 で挙がった課題 | Phase 1 での対応 |
|---|---|
| 中間変数（`vars`）＆`keys` 内式 | トップレベル `vars`（宣言順フレーム評価、`tween`/`keys`/式対応）および `keys` 値内の `$param`/`$var` 式を追加 |
| ノード／レイヤー単位の `visible` | `composite.layers` の各エントリおよび `draw.grid` に `visible`（bool / `keys` 対応）を追加 |
| `ramp()` 明度レンジ＆`selective` 色数抑制 | `ramp(c, count, sh, lh, darkL, lightL)` 第 5/6 引数追加、`pixel.outline` に `snapToPalette` と `tipCorners` を追加 |
| 高さ加算合成・有機プリミティブ・45° 対称 | `composite.layers` に `behind`/`heightAdd`/`maxHeight`、`draw.ellipse` に `taperTop`/`flatBottom`、`draw.line` に `widthEnd`、`xform.mirror` に `diag1`/`diag2`、`pattern.brick` に `chip` を追加 |
| 確認シート・誤警告抑止 | `canvas.allowSemiAlpha`、`pixel.dropShadow` の `FLAG_SHADOW`（`W_SEMI_ALPHA`/`W_DOUBLE_OUTLINE` 誤警告除外）、単フレームタイル `1X 3X3` 表示、アニメタイル全コマ `3X3 TILE PER FRAME` 表示を実装 |

Phase 0 の 6 サンプルは 1 行も変えずに既存の基準画像と 0 バイト差で一致し続けている。

---

## 3. 追加したもの

### ノード（14 種 → 32 種）

- **描画**: `draw.bezier`, `draw.capsule`, `draw.floodFill`
- **模様**: `pattern.checker`, `pattern.wood`, `pattern.foliage`
- **画像**: `image.load`（外部 PNG・スプライトシート読み込み・`cell` コマ制御・`quantizeRamp`）
- **変換**: `xform.rotsprite`（4× Scale2x ベース RotSprite 回転）, `xform.squash`（体積保存スクワッシュ＆ストレッチ）, `xform.tile`
- **仕上げ**: `pixel.dither`, `pixel.aa`（コーナー限定ドット絵 AA）, `pixel.inline`, `pixel.cleanup`, `pixel.dropShadow`, `pixel.paletteSwap`
- **出力**: `output.gif`（外部依存ゼロの決定的 GIF89a エンコーダ）, `output.sequence`（連番 PNG）

全 32 ノードの仕様は `pnpm docs:nodes` で `docs/NODES.md` へ自動生成している。

### CLI & コア

- `pxgraph new <file> [--template item|char|tile|sprite] [--image <png>] [--size WxH] [--frames N]`
- `pxgraph set <file> <k>=<v>...`（`packages/core/src/edit/cst.ts` の CST 最小差分書き戻し。未編集行は 1 バイトも変えず、元に戻すと完全一致）
- `pxgraph info <file> [--json | --mermaid]`
- `pxgraph diff <before> <after>` / `<file> --set k=v...`（BEFORE / AFTER / DIFF ヒートマップシート＋`diff.json`）
- `pxgraph render` の複数出力同時書き出し（`output.sheet` + `output.gif` + `output.sequence`）および `--image` 差し替え
- 外部依存ゼロの完全 PNG デコーダ（非インターレース カラータイプ 0/2/3/4/6、1/2/4/8/16bit）

### スキル一式（`skills/pxgraph/`）

- `SKILL.md`: 制作手順、確認シートの見方、ドット絵定石、アニメーション・タイル・既存 PNG 加工の手順、よくある失敗と修正方法
- `format.md`: `*.px.json` 形式の自己完結リファレンス
- `recipes/*.px.json`: 7 種のレシピ（`sword`, `potion`, `chest`, `slime`, `hero`, `brick-wall`, `grass-tile`）。`pnpm skill:sync` で `examples/` から自動同期。

---

## 4. ブラインド検証（レシピにない 3 題）

### 方法

実装を見ていない 3 つの独立サブエージェントに、`skills/pxgraph/` と CLI の出力のみを渡して並行実施（上限 8 回）。`packages/`、`examples/`、`docs/`、`scripts/` は閲覧禁止。

### 結果サマリ

| 項目 | 黄金の鍵（アイテム） | 浮遊するおばけ（モンスターアニメ） | ゆらめく水面（アニメタイル） |
|---|---|---|---|
| グラフ | `examples/verification/key.px.json` | `examples/verification/ghost.px.json` | `examples/verification/water-tile.px.json` |
| 止めた回数 | **6** / 8 | **5** / 8 | **7** / 8 |
| キャンバス | 16×16, 1F | 24×24, 6F, 8fps, `loop: true` | 16×16, 4F, 6fps, `loop: true`, `tile: true` |
| 使用色数 | **8 色** | **8 色** | **6 色** |
| `validate` / `render --strict` | エラー 0 / 警告 0 | エラー 0 / 警告 0 | エラー 0 / 警告 0 |
| 色替え `--set` 検証 | 済（銀の鍵 `#a8bcd4`、8 色・警告 0） | 済（ミント＆ピンク＋`floatAmp=2`、8 色・警告 0） | 済（毒沼紫 `#7a3ca8`、6 色・警告 0） |
| `render` 所要時間 | **23〜25ms** | **39〜47ms** | **30〜41ms** |
| 出力ファイル | `sheet.png` | `sheet.png` + `gif` | `sheet.png` + `gif` |

### 確認した絵の品質（実装者による視覚確認）

- **黄金の鍵**: 8 色に引き締まった温かみのある金とブロンズ sel-out。1x 実寸でも持ち手の 2×2 穴・カラー・軸・分離した 2 本の歯が一目で判読でき、銀の鍵への色替えも自然。
- **浮遊するおばけ**: 8 色の淡い白〜ラベンダー陰影。3 房の裾が 120° 位相で波打ち、両腕が遅れて揺れ、口が開閉し、足元の接地影が浮上に合わせて縮小する。明暗両背景とも破綻なし。
- **ゆらめく水面タイル**: 6 色の爽やかな水面。左右継ぎ目 `1.1` / 上下 `7.73`（内部平均 `14.3`）、ループ継ぎ目 `7.58`（隣接平均 `7.7`）と数値・目視とも完全シームレス。毒沼パープルへの色替えも 6 階調が鮮明に維持。

---

## 5. 検証から見えた改善と、直後に反映したもの

1. **アニメタイル確認シートの Row 2 改善**（水面検証の指摘）: 全面不透明な複数フレームタイルでは `SILHOUETTE` が単色四角になるため、`canvas.tile === true` の複数フレーム時は Row 2 を **`3X3 TILE PER FRAME`**（全コマの 3×3 敷き詰め）へ自動切替するよう `packages/cli/src/contact.ts` を改修し、再描画して確認済み。
2. **スキルとノード説明の補強**:
   - 白・淡色キャラに対する `ramp()` の HSL 彩度膨張と色式配列による回避策（おばけ検証）
   - 1〜2px 細幅金属軸での `pixel.shade` 勾配飽和対策（`strength: 0.45〜0.6`, `castShadow: false`）（鍵検証）
   - `maxHeight` 合成時の影側サブパーツの `height` 傾斜（おばけ検証）
   - `--set` 色替え耐性を高める `ramp(..., darkL, lightL)` の活用指針（水面検証）
   - `xform.tile` の `ramp`/`heightMap` 保持、`xform.mirror` の `diag1`/`diag2` 変換式、`perFrame` 内の `$var` 式対応を明記（`pnpm docs:nodes` 反映済み）

---

## 6. Phase 2（GUI エディタ）への引き継ぎ事項

- `packages/core/src/edit/cst.ts` に最小差分 JSON CST パッチャーの土台を実装済み。Phase 2 ではこれを拡張してノード追加・削除・配線・`pixel.patch` 画素編集の操作群（`ops.ts`）と自動配置（`layout.ts`）を整備する。
- 純粋 TS CPU レンダラは 1 描画あたり 25〜50ms で動作するため、ブラウザ上の `<canvas>` でも 60fps 相当のライブプレビューと 1px タッチアップがスムーズに動く見通し。
- Phase 2 着手時は、`fxgraph` と同様にまず **GUI 画面の設計（調整画面・グラフ画面・軽量 1px パッチ編集の配置と操作）** を人間と合意してから実装に入る。
