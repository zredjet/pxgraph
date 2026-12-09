# Phase 26 検証レポート: 表現力マスター拡張 III (2/4) — 紋様レリーフ × 2D 空間屈折 × 光学色収差・ホログラム

日付: 2026-12-09  
対象: `pxgraph` Phase 26（全 **99 ノード**、既存 65 基準画像 0 バイト完全後方互換＋新規 2 基準画像＝計 **67 基準画像**、全 **62 プリセット**）

---

## 1. 実装した機能

### 1.1 新ノード `pattern.ornament`（対称彫刻レリーフ＆紋様ジェネレータ、97 番目）
- **対象ファイル**: `packages/core/src/nodes/pattern/ornament.ts`
- **仕様**:
  - 6 種スタイル（`filigree` バロック金唐草 / `gothic` 尖頭トレーサリー＆クローバー窓 / `celtic` 上下交差ケルト組み紐 / `circuit` 45° 斜め配線＋発光ビアの SF 回路 / `damask` 王室ダマスク織 / `runic` 古代ルーン文字帯）× 5 種対称軸（`none` / `x` / `xy` / `radial4` / `radial8`）。
  - SDF 距離場に基づく立体ベベル `heightMap`・解析 3D 法線 `normalOverride`・外周彫刻額縁（`border`）・HD-2D 自発光（`emissive`）を 1 ノードで同時出力。`composite.layers` v2 の `clip` や `heightAdd` と組んで盾・鎧・扉・聖堂柱へ瞬時に彫刻できる。

### 1.2 新ノード `xform.displace`（ピクセル規律 2D 空間屈折＆歪みジェネレータ、98 番目）
- **対象ファイル**: `packages/core/src/nodes/xform/displace.ts`
- **仕様**:
  - 6 種モード（`heatHaze` 上昇陽炎 / `shockwave` 同心円衝撃波レンズ波輪 / `waterRefract` 水中コースティクス屈折 / `vortex` 次元ポータル渦巻き / `noiseWarp` 有機空間歪み / `map` 任意入力 `map` の高さ・輝度勾配屈折）。
  - 3×3 多数決スーパーサンプリングにより、半透明画素ゼロ・新色ゼロ・全チャンネル（`rampId` / `heightMap` / `emissiveMap` / `specularMap` / `normalOverride`）を完全保持しつつ、完全ループする空間屈折・衝撃波アニメーションを実現。

### 1.3 新ノード `pixel.chromatic`（光学色収差・レンズフリンジ・ホログラム・グリッチ FX、99 番目）
- **対象ファイル**: `packages/core/src/nodes/pixel/chromatic.ts`
- **仕様**:
  - 4 種モード（`aberration` 方向指定 RGB チャンネル分離 / `radial` 外周強調レンズ収差 / `hologram` リン光＋水平走査線＋周期明滅 / `glitch` 水平ブロック帯ランダムずれ＆R/C フリンジ）。
  - `preserveAlpha: true` による輪郭膨張抑止・`snapToPalette: true`＋10 種ディザによる厳格パレットロック・`emissive` 指定による HD-2D 自発光出力に対応。

---

## 2. 代表作・視覚検証結果

全 3 種の標本ボード（`ornament-6styles.png` / `displace-6modes.png` / `chromatic-4modes.png`）および代表作 2 種を暗背景・明背景・HD-2D 4 チャンネル・バリアント確認シートおよびアニメーション GIF で目視検証した。

| 代表作 | サイズ / F | `score` | `--strict` 警告 | 職人批評 v3 | 色数 / 半透明 / 孤立 / 二重線 | 主な使用技法 |
|---|---|---|---|---|---|---|
| `examples/baroque-aegis-filigree.px.json` | 56×56 / 6F | **100/100 (S)** | **0** | **97/100 (S)** (`crawl: 6`, `面積変動: 0%`, `1x: 80`, `OKLCH: 100`) | 18 色 / 0 / 0 / 0 | `pattern.ornament`（`filigree` 8 方向放射金唐草彫刻＋立体 3D 法線）を `composite.layers` `clip` で `draw.sdf` 騎士盾へ彫刻＋`pixel.shade` v2 金属/ベルベット異材質＋`pixel.crease`＋`xform.subpixel` v2 浮遊呼吸＋`pixel.bloom`＋`pixel.rimlight`（`crimson` / `obsidian` バリアント） |
| `examples/cyber-holo-portal.px.json` | 64×64 / 8F | **100/100 (S)** | **0** | **95/100 (S)** (`crawl: 44`, `面積変動: 0%`, `1x: 80`, `OKLCH: 100`) | 12 色 / 0 / 0 / 0 | `pattern.ornament`（`circuit` 発光回路フレームを `clip` 彫刻）＋`vfx.rune` 六芒星回転魔方陣＋`xform.displace`（`vortex` 次元渦巻き＋`shockwave` 衝撃波レンズ 2 段直列屈折）＋`pixel.chromatic`（`hologram` 走査線＆RGB 収差・`snapToPalette: true`）＋`pixel.bloom`＋`pixel.rimlight`（`neonPink` / `matrix` バリアント） |

---

## 3. テスト・後方互換性・同期確認

- `pnpm docs:nodes`: 全 **99 ノード**を `docs/NODES.md` へ自動生成確認。
- `pnpm skill:sync`: 全 **58 レシピ**＋全 **62 プリセット**を `skills/pxgraph/` へ同期確認。
- `pnpm test`: 全 **47 ファイル / 161 テスト 100% 合格**。
  - 既存 65 基準画像との **0 バイト完全後方互換**を確認（＋新規 2 基準画像＝計 **67 基準画像**）。
  - `samples/` 全 **62 プリセット**監査 0 エラー確認。
  - `packages/core/test/phase26.test.ts` および `packages/cli/test/phase26.test.ts` がすべて通過。
