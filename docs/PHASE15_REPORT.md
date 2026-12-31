# Phase 15 検証レポート — AI 職人批評エンジン v3 & 構造化リバースエンジニアリング & ピクセルフォント＆多言語 UI パイプライン

日付: 2026-12-07

## 1. 実装した機能

1. **AI 職人批評エンジン v3（`critiqueRender` / `pxgraph critique` / `pxgraph score --critique` / MCP `px_critique`）**
   - **コア実装（`packages/core/src/render/critique.ts` + `color.ts` OKLab `rgbToOklab` / `oklabDeltaE`）**:
     - **時間軸ピクセルクロール／1F 孤立ちらつき検出**: 連続フレーム `(f-1, f, f+1)` で `cPrev ≈ cNext` かつ `cCurr` だけ突出する画素を検査し、剛体 ±1px 並進補償と 4/8 近傍連結フィルタで自然な歩行・回転移動を除外しつつ、真の孤立 1px ポップイン／孤立ピンホール／孤立色ちらつきを `(frame, x, y, kind, deltaE)` 単位でピンポイント特定。
     - **体積保存＆重心モーションアーク解析**: 全フレームの不透明面積推移（最小・最大・変動幅％）・重心 `(cx, cy)` 軌跡・加速度ジャーク由来の滑らかさ（0..100）・接地足元 `footY` ブレ量を算出。
     - **1x 実寸視認性解析**: 輪郭境界の輝度コントラスト比、等周コンパクト性、1x 表示で埋もれやすい低コントラスト孤立内部ドット数（`microDetailRiskPx`）を定量化。
     - **OKLCH ランプ調和診断**: 実描画されたランプを優先抽出し、OKLCH 明度 `L` 単調性、隣接トーン OKLab 最小/平均 ΔE、暖寒色相シフト量（`hueShiftDeg`）、黄・肌系シャドウの緑濁り検出を実行。
   - **視覚診断コンタクトシート（`packages/cli/src/critique.ts` → `*.critique.contact.png`）**:
     - フレームストリップ上の **Magenta ピクセルクロールマーカ**＋**Cyan 重心（COM）マーカ**、**COM モーションアーク軌跡ポリライン＋接地ライン**、**1x 実寸 4 背景視認性ラボ**（`SLATE` / `FOREST` / `SAND` / `NOIR`＋シルエット＋明度）、**OKLCH ランプ明度分布バー＆ΔE ステータス**を 1 枚に統合出力。

2. **構造化リバースエンジニアリング（`decomposeImageToGraph` / `pxgraph decompose` / MCP `px_decompose`）**
   - **純粋 CPU 構造化逆コンパイル（`packages/core/src/render/decompose.ts`）**:
     - Step 1: 半透明接地影の自動検出・分離（`pixel.dropShadow`）。
     - Step 2: 外周 60% 以上を占める均一 1px 暗輪郭の自動検出・分離（`pixel.outline` `mode: "solid"`＋`palette.ink` / `params.inkColor`）。
     - Step 3: OKLCH 色相・彩度距離に基づく決定的凝集クラスタリングと面積加重ベース色選択により、最大 6 本の `oklchRamp($colorN, count, shadowHue, lightHue, darkL, lightL)` と `params.colorN` を自動生成。
     - Step 4: ランプ別連結成分に対して `draw.ellipse`（標準・しずく・スライム底）および `draw.rect`（`radius: 0..2`）を実ラスタ IoU 当てはめ（≥ 0.87 でパラメトリック図形＋`pixel.shade` 化）。複雑有機部や微細アクセントはクロップ済み `draw.grid` で `@rampN[tone]` 参照とし、全パーツが `$colorN` の変更に連動して OKLCH 色替え可能。
     - Step 5: 生成グラフをインメモリ再コンパイル・再描画してシルエット IoU・画素一致率・平均 OKLab ΔE を自動計測。
   - **3 面比較確認シート（`packages/cli/src/decompose.ts` → `*.decompose.contact.png`）**:
     - `1. ORIGINAL PNG` vs `2. DECOMPOSED RE-RENDER` vs `3. SET COLOR0=...`（OKLCH +135° ライブ色替え実証）＋抽出 OKLCH ランプ見本帯を 1 枚で視覚確認可能。

3. **ピクセルフォント＆多言語 UI パイプライン（`exportBitmapFont` / `pxgraph font` / `locales` / `@pxgraph/runtime` `PxBitmapFont`）**
   - **内蔵フォント 4 フォント一括書き出し（`packages/core/src/render/fontExport.ts`・`packages/cli/src/font.ts`）**:
     - `3x5` / `5x7`（81 文字、`>`/`<` 追加） / `8x8` / `jp7`（259 文字: ASCII＋ひらがな・カタカナ・濁音/半濁音・小書き仮名＋RPG アイコン 8 種）を 0 バイト決定的にパッキング。
     - **AngelCode BMFont（`.fnt`）**・**Godot 4（`.fnt.import` Nearest `FontFile`）**・**Unity（`.png.meta` 決定的 GUID / `filterMode: 0` Point）**・**Web JSON（`*.font.json`）**＋書き出し済みメトリクス自身で再描画検証した **標本シート（`*.font.contact.png`）** を出力。
   - **`@pxgraph/runtime` `PxBitmapFont`（`packages/runtime/src/font.ts`）**:
     - ゼロ依存 Canvas2D 整数ドット描画クラス。`*.font.json` + `*.png` をそのまま読み込み、`{heart}`/`{sword}`/`{coin}` 等ショートコード展開、`measure()`、中央/右揃え、`maxChars`（RPG タイプライター会話送り）、`tint` 色替えに対応。
   - **多言語 UI ローカライズ（`locales` / `@i18n.*` / `{{i18n.*}}` / `--locale` / `--locale-file` / `--all-locales`）**:
     - トップレベル `locales` 辞書（`extends` 継承マージ対応）と外部 JSON 辞書注入に対応。未定義ロケール・未定義キーは候補提示付き `E_LOCALE` エラーを出力。
     - `pxgraph render --all-locales` で全ロケール個別シート＋横並び比較シート（`*.locales.contact.png`）を一括生成。
     - 新規代表作 `examples/rpg-dialogue-i18n.px.json`（144×56 4F・JA/EN 多言語 RPG 会話ウィンドウ、**100/100 S**・職人批評 **100/100 S**・`--strict` 警告 0）を追加し、`samples/ui-rpg-dialogue-i18n.px.json`（全 **42 プリセット**）および `skills/pxgraph/recipes/`（全 **38 レシピ**）へ同期。

4. **ネイティブ MCP サーバー v2 拡張（`packages/cli/src/mcp.ts`）**
   - ツール数を 14 → **16 ツール**（`SERVER_INFO.version: "0.15.0"`）へ拡張：`px_critique`（診断シート PNG＋構造化批評 JSON）・`px_decompose`（3 面比較シート PNG＋グラフテキスト＋任意書き戻し）を追加し、`px_render` へ `locale` 引数を追加。

---

## 2. 視覚検証と反復改善ログ

1. **`critique` ピクセルクロール誤検知の排除と実描画ランプ優先化**:
   - 初回実行で `hero-base.walk` が 142 件、`voxel-tank` が 211 件のクロールを誤検出し、共有スタイル由来の未使用ランプ（`sky` / `mountain`）が上位表示された。
   - 剛体 ±1px 並進補償＋孤立突起（`opaqueCurr4 <= 1`）／孤立ピンホール（`opaqueCurr4 >= 3`）／孤立色ちらつき判定へ改良し、実描画画素ヒット数順にランプをソートした結果、`hero-base.walk` **98/100 (S)**（`ARMOR`/`CAPE`/`SKIN`/`ACCENT`/`WEAPON`/`WOOD` 表示）、`voxel-tank` **99/100 (S)**（`TREAD`/`METAL`/`HULL`/`LAMP` 表示）、かつ合成 1px ちらつき `(F1, 14, 2)` を 100% 捕捉。
2. **`decompose` 色相クラスタ分離と `pixel.outline` モード修正**:
   - 初回 `potion` 逆コンパイルで赤ポーション液（H≈22°）と茶コルク（H≈55°）が 1 ランプへ結合し、また `shield-fill` で `pixel.outline` が既定の `mode: "selective"` となり左上輪郭が青変した。
   - 色相統合閾値 25°・彩度差 0.085・面積加重ベース色選択・均一輪郭閾値 60%・`mode: "solid"` 明示へ改良した結果、`shield-fill` は **IoU 100% / 画素一致率 100% / 平均 ΔE 0.016 / 輪郭分離あり**、`potion` は **IoU 100% / 画素一致率 90% / 楕円プリミティブ 1 個抽出 / エメラルド色替え実証**、`sword`・`recipe-chest` は **IoU 100% / 画素一致率 100% / ΔE 0.024〜0.029** を達成。
3. **`PxBitmapFont` ライブ Chromium E2E の視覚確認と `>` / `<` グリフ追加**:
   - 初回ブラウザ E2E スクリーンショットで `ALIGN RIGHT -> LV.18` の `>` が未収録のため `?` にフォールバックした箇所と下枠 6px 切れを目視発見。`FONT_5X7` / `FONT_3X5` へ対称 `<` / `>` グリフを追加し、ビューポートを `572x300` へ拡張して全文字・全枠線がピクセルパーフェクトに表示されることを確認。

---

## 3. テスト・品質検証結果

| 項目 | 結果 |
|---|---|
| `pnpm build`（esbuild + 4 パッケージ厳格型検査） | **0 エラー** |
| `pnpm test`（全スイート＋決定性＋Chromium E2E） | **25 ファイル / 111 テスト 100% 通過** |
| `examples/` 基準画像回帰テスト | **全 47 グラフ・47 基準画像 0 バイト一致** |
| `samples/` 全プリセット一括監査 | **全 42 プリセット 0 エラー** |
| `examples/rpg-dialogue-i18n.px.json` 品質＆職人批評 | **品質 100/100 (S)・職人批評 100/100 (S)・`--strict` 警告 0** |
| MCP サーバー v2 | **全 16 ツール＋3 リソース動作確認済み** |
| `skills/pxgraph/` 同期 | **38 レシピ / 42 プリセット同期済み** |
