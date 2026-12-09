# Phase 24 検証レポート: 表現力マスター拡張 II (4/4・完結) — 魔法陣＆ビーム VFX・二次追従揺れ＆サブピクセル v2・シネマティック 2D シーン Engine v3

日付: 2026-12-09  
対象: `pxgraph` Phase 24（全 **93 ノード**、既存 61 基準画像 0 バイト完全後方互換＋新規 2 基準画像＝計 **63 基準画像**、全 **58 プリセット**）

---

## 1. 実装した機能

### 1.1 新ノード `vfx.rune`（回転する幾何学魔方陣・古代ルーン円環、91 番目）
- **対象ファイル**: `packages/core/src/nodes/vfx/rune.ts`
- **仕様**:
  - 4 種スタイルを 1 ノードに統合:
    - **`arcane`**: 二重同心ルーン環＋逆回転内接星型多角形（`points`: 3〜16 頂点）＋頂点ノードオーブ。
    - **`celestial`**: 日月軌道破線リング＋4 方位羅針盤スパイク＋回転する衛星 2 球＋中央ダイヤモンド。
    - **`hex`**: 逆回転する 2 つの錬金術正三角形（六芒星）＋内接環＋6 頂点オーブ。
    - **`seal`**: 重厚な三重同心封印陣＋放射軸＋破線リング。
  - 外環回転（`spin`）と内環逆回転（`innerSpin`）の整数周期完全シームレスループ、2.5D 接地楕円パース圧縮（`squashY: 0.15..1.0`）、脈動輝度（`pulse`）、孤立 1px ゼロの 2〜3px 連結ルーン刻み、半透明ゼロ、HD-2D `emissiveMap` 自動書き込み（`pixel.bloom` 連動）を完備。

### 1.2 新ノード `vfx.beam`（極太エネルギービーム・螺旋光線・高圧雷撃、92 番目）
- **対象ファイル**: `packages/core/src/nodes/vfx/beam.ts`
- **仕様**:
  - 4 種スタイル（`plasma` 波打つ魔力砲 / `laser` 鋭利直進レーザー / `arcane` 二重螺旋巻き付き光線 / `lightning` 離散ジグザグ高圧雷撃）を実装。
  - 白熱インナーコア（`coreRatio`）＋進行波うねり（`waveAmp` / `speed` 完全ループ）＋発射元収束オーブ＆4 芒フレア（`flareRadius`）＋着弾点スパークバースト（`impactRadius`）＋10 種ディザ外縁ゲート（半透明ゼロ）＋高強度 `emissiveMap` を 1 ノードで描く。

### 1.3 新ノード `xform.sway`（根元ピン留めの二次物理揺れ・風なびき・フォロースルー追従、93 番目）
- **対象ファイル**: `packages/core/src/nodes/xform/sway.ts`
- **仕様**:
  - `pin: "top" | "bottom" | "left" | "right"` の任意固定辺（`pinCoord` 負値時は不透明バウンディングボックス自動検出）から自由端へ向かって `u^stiffness` の鞭しなりカーブと遅延位相（`waveLag`）で揺れを伝搬させる。
  - `phase`（例: 体 0.0 / 髪 0.12 / マント 0.22）で複数パーツ間の生きたフォロースルー追従を表現。振り子弧引き上げ（長さ保存）＋3×3 多数決スーパーサンプリングにより半透明ゼロ・新色ゼロで `rampId` / `heightMap` / `emissiveMap` / `specularMap` / `normalOverride` を完全保持する。

### 1.4 `xform.subpixel` v2（0.25px 内部明度境界呼吸 `lumaBand` ＋輪郭線保護 `preserveOutline` — 0 バイト互換）
- **対象ファイル**: `packages/core/src/nodes/xform/subpixel.ts`
- **仕様**:
  - 既定 `mode: "edge"`, `preserveOutline: false` は既存グラフと 0 バイト完全一致を維持しつつ、`normalOverride` 伝搬を補強。
  - 新規 **`mode: "lumaBand"`** はシルエット外縁だけでなく内部ランプ明度段の境界も進行方向へ補間し、端数 `0.12..0.28` では市松 50% 間引きの 0.25px 呼吸、`0.28..0.50` では 0.5px 滑らか呼吸を半透明ゼロ・パレット厳守で実現する。
  - **`preserveOutline: true`** で最外周 1px の暗い輪郭線をロックし、輪郭を滲ませず内部ハイライトだけを上品に呼吸させられる。

### 1.5 シネマティック 2D シーン合成エンジン v3（`packages/core/src/scene/`）
- **指向性スポットライト＆ボリュームコーン光条**: `lighting.lights[]` に `angle`（アニメトラック対応）・`cone`・`softness`・`volumetric` を追加。灯台サーチライトの回転光条や聖堂バラ窓の斜光ゴッドレイが地形・エンティティ・遠景空・水面反転映り込みまで貫通する。
- **シーン内蔵シームレス天候（`weather`）**: `rain` / `snow` / `fireflies` / `petals` / `embers` / `dustMotes` の 6 モードをシーン定義だけで完全ループ描画。`rain` かつ `waterReflection` 有効時は水面上に拡大する楕円リップル波紋を自動発生する（`waterRipples: true`）。
- **パララックス深度別フォグ（`atmosphere.parallaxFog`）**: パララックス各層のスクロール速度（深度）に応じて遠景層ほど深くフォグへ溶け込ませる。
- **シーン全体 OKLCH ムードグレーディング（`grade`）＆四隅ビネット（`vignette`）**: `applySceneLighting` から `emissiveMap` を後段へ保持伝搬し、自発光を保護したまま `applyGradeToBuffer` ＋ `applySceneVignette` を決定的に適用（`--palette-lock` とも完全連携）。

---

## 2. 代表作・視覚検証結果

全 3 種の標本ボード（`rune-4styles.png` / `beam-4styles.png` / `sway-subpixel-demo.png`）、代表スプライト 2 種（暗/明確認シート・HD-2D 4ch・バリアント・GIF）、およびシネマティック 2D シーン v3 代表作（HD-2D 夜景・4 時間帯比較・Endesga32 パレットロック・GIF）をすべて目視検証した。

| 代表作 | サイズ / F | `score` | `--strict` 警告 | 職人批評 v3 | 色数 / 半透明 / 孤立 / 二重線 | 主な使用技法 |
|---|---|---|---|---|---|---|
| `examples/arcane-summon-beam.px.json` | 64×64 / 8F | **100/100 (S)** | **0** | **97/100 (S)** (`crawl: 47`, `面積変動: 4.6%`, `1x: 100`, `OKLCH: 100`) | 15 色 / 0 / 0 / 0 | `vfx.rune`（2.5D 接地アルカナ魔方陣＋銃口天球ハロー）＋`vfx.beam`（二重螺旋アルカナ光線＆フレア＆着弾バースト）＋`pixel.bloom`＋`pixel.rimlight`（`solar` / `void` バリアント） |
| `examples/breathing-valkyrie-subpixel.px.json` | 48×48 / 8F | **100/100 (S)** | **0** | **97/100 (S)** (`crawl: 12`, `面積変動: 3.1%`, `1x: 80`, `OKLCH: 100`) | 27 色 / 0 / 0 / 0 | `xform.sway`（銀髪 `phase: 0.12`・マント `phase: 0.22` の二次追従揺れ）＋`xform.subpixel` v2（`lumaBand` 0.25px 呼吸＆`preserveOutline`）＋`draw.drape`＋`pixel.stylize`＋`pixel.bloom`＋`pixel.rimlight`（`frost` / `eclipse` バリアント） |
| `examples/scenes/stormy-cathedral-harbor.scene.px.json` | 320×192 / 6F | Scene v3 | 0 エラー | HD-2D / 4 TOD / Endesga32（29 色） | 240 タイル / 8 エンティティ / 5 光源 | 回転灯台サーチライト指向性コーン（`angle` キーアニメ＋`volumetric: 0.94`）＋聖堂バラ窓コーン光条＋`weather: rain` 豪雨＆水面自動波紋＋`waterReflection`＋`atmosphere.parallaxFog`＋`grade: moonlight`＋`vignette`＋`--palette-lock endesga32` |

### 視覚検証から得た改善フィードバック（実修正済み）
1. **`arcane-summon-beam` のブルーム＆召喚台座強化**: 初回描画で螺旋ピーク上のスターグレア突起と 3 個の孤立ドット（および明背景上での水色魔方陣コントラスト低下）を確認。`starLength: 0`・2 段クリーンアップ（二重線整理→孤立整理）・暗藍召喚パッド `runePad` を追加し、暗/明両背景で際立つ輪郭と **100/100 (S)・`--strict` 警告 0・職人批評 v3 97/100 (S)（1x: 100）** を達成した。
2. **`stormy-cathedral-harbor` のサーチライト構図最適化**: 初回合成で灯台直右に置いたビーム柱が灯台サーチライト光条と干渉し、騎士が聖堂アーチ端と重なっていた。配置間隔を再設計して灯台右の暗い夜海を開放し、黄金サーチライト光条が豪雨の港湾と水面反射を斜めに貫く映画的構図に仕上げた。

---

## 3. 表現力マスター拡張 II（Phase 21〜24）総括

| Phase | テーマ | 追加・強化機能 | ノード数 | 基準画像 | プリセット | 代表作スコア / 批評 v3 |
|---|---|---|---:|---:|---:|---|
| Phase 21 | ブレンド＆光演出 | `composite.layers` v2 (13 モード) / `pixel.bloom` / `pixel.rimlight` | 84 | 57 | 52 | **100/100 S** / **97〜99 S** |
| Phase 22 | 絵画造形＆布＆自然 | `draw.mountain` / `draw.vine` / `draw.drape` / `pixel.stylize` | 88 | 59 | 54 | **100/100 S** / **96〜97 S** |
| Phase 23 | 聖堂建築＆水景＆樹木 v2 | `draw.arch` / `draw.water` / `draw.tree` v2 | 90 | 61 | 56 | **100/100 S** / **94〜97 S** |
| **Phase 24** | **魔法 VFX・揺れ・Scene v3** | **`vfx.rune` / `vfx.beam` / `xform.sway` / `xform.subpixel` v2 / Scene Engine v3** | **93** | **63** | **58** | **100/100 S** / **97 S** |

---

## 4. テスト・後方互換性・同期確認

- `pnpm docs:nodes`: 全 **93 ノード**を `docs/NODES.md` へ自動生成確認。
- `pnpm skill:sync`: 全 **54 レシピ**＋全 **58 プリセット**を `skills/pxgraph/` へ同期確認。
- `pnpm test`: 全 **43 ファイル / 153 テスト 100% 合格**。
  - 既存 61 基準画像との **0 バイト完全後方互換**を確認（＋新規 2 基準画像＝計 **63 基準画像**）。
  - `samples/` 全 **58 プリセット**監査 0 エラー確認。
  - `packages/core/test/phase24.test.ts` および `packages/cli/test/phase24.test.ts` がすべて通過。
