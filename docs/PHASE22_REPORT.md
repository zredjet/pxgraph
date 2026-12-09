# Phase 22 検証レポート: 表現力マスター拡張 II (2/4) — 絵画的ピクセル造形・布ドレープ・多層連峰・有機ツタ

日付: 2026-12-08  
対象: `pxgraph` Phase 22（全 **88 ノード**、既存 57 基準画像 0 バイト完全後方互換＋新規 2 基準画像＝計 **59 基準画像**、全 **54 プリセット**）

---

## 1. 実装した機能

### 1.1 新ノード `draw.mountain`（多層アルプス・岩峰・メサ・火山連峰、85 番目）
- **対象ファイル**: `packages/core/src/nodes/draw/mountain.ts`
- **仕様**:
  - 4 種地形スタイル（`alpine` / `craggy` / `mesa` / `volcanic`）と多層連峰（`ridges: 1..4`）・主峰数（`peaks`）・険しさ（`jaggedness`）を決定論的に生成。
  - 山頂から裾野へ蛇行する主尾根スパインと副稜線リブにより、太陽光側（左斜面）と影側（右斜面）の鋭い立体分割を実現。標高・尾根・陰影に応じた冠雪（`snowLine` / `snowRamp`）、10 種ディザ（`blueNoise` 既定）、整数周回完全ループ横スクロール（`scroll` / `tile`）、実 3D 法線（`normalOverride`）を 1 ノードで出力する。

### 1.2 新ノード `draw.vine`（カテナリー垂れ下がり・壁登り・垂下カーテン有機ツタ、86 番目）
- **対象ファイル**: `packages/core/src/nodes/draw/vine.ts`
- **仕様**:
  - `mode: "hanging"`（2 点間カテナリー懸垂線）・`"climbing"`（壁面這い上がり）・`"drape"`（上辺からの複数垂下ツル）の 3 モードを実装。
  - 孤立 1px を生まない塊感のある 2〜3 枚複合リーフクラスター、5px 十字花／光る蕾（`flowerColor` / `flowerDensity` / `flowerEmissive`）、固定端ピン留め付きの完全シームレス風揺れループ（`sway`）、および葉塊 3D 法線出力を備える。

### 1.3 新ノード `draw.drape`（ピン留め点駆動の布ドレープ皺スカルプト、87 番目）
- **対象ファイル**: `packages/core/src/nodes/draw/drape.ts`（＋`define.ts` / `compile.ts` で `p.points` にオプトイン `minPoints?: number` を追加し 2 点肩留め指定に対応・既存ノードは既定 3 点のまま完全互換）
- **仕様**:
  - `style: "cape"` / `"curtain"` / `"banner"` / `"scarf"` の 4 形状と、ピン座標配列（`pins`）・垂下長（`length`）・裾広がり（`flare`）・ひだ数（`folds`）・起伏深さ（`foldDepth`）・風なびき（`wind`）・完全ループ波打ち（`waveAmp` / `waveSpeed`）・裾トリム帯（`trimColor` / `trimWidth`）を搭載。
  - 連続ひだ高さ場の解析勾配から厳密な 3D 法線（`normalOverride`）と `heightMap` を書き出し、後段 `pixel.shade` v2（`velvet` / `cloth`）へ渡すだけで名作ドット絵級の立体布皺になる。

### 1.4 新ノード `pixel.stylize`（手描き筆触クラスター崩し＆異方性光沢帯、88 番目）
- **対象ファイル**: `packages/core/src/nodes/pixel/stylize.ts`
- **仕様**:
  - 空間相関ノイズによる 2〜3px クラスター単位のシルエット有機揺らぎ（`edgeRoughness`）と内部トーン境界の筆触崩し（`toneBreakup` / `clusterScale`）により、幾何図形特有のベクター感・のっぺり感を払拭。
  - 髪・シルク・ブラッシュ金属の曲線に沿う**異方性光沢帯（`anisoSheen`）**は、アーチ湾曲（`sheenArc`）＋毛束ノッチ分割（`sheenStrands`）＋`maskRamp` 限定＋HD-2D `specularMap` 自動出力を備え、RPG ポートレートの天使の輪をパレット規律厳守のまま自動生成する。

---

## 2. 代表作・視覚検証結果

全 4 種の標本ボード（`mountain-4styles.png` / `vine-3modes.png` / `drape-4styles.png` / `stylize-progression.png`）および代表作 2 種を暗背景・明背景・HD-2D マルチチャンネル・バリアント確認シートおよびアニメーション GIF で目視検証した。

| 代表作 | サイズ / F | `score` | `--strict` 警告 | 職人批評 v3 | 色数 / 半透明 / 孤立 / 二重線 | 主な使用技法 |
|---|---|---|---|---|---|---|
| `examples/valkyrie-cape-portrait.px.json` | 56×56 / 6F | **100/100 (S)** | **0** | **97/100 (S)** (`crawl: 4`, `面積変動: 0.5%`, `OKLCH: 100`) | 28 色 / 0 / 0 / 0 | `draw.drape` 2 ピン駆動ベルベットマント皺＋`pixel.shade` v2 5 材質ミックス＋`pixel.stylize` 銀髪異方性光沢帯＆マント筆触崩し＋`pixel.bloom` 額冠星光＋`pixel.rimlight`（`frost` / `eclipse` バリアント） |
| `examples/alpine-vine-overlook.px.json` | 96×64 / 6F | **100/100 (S)** | **0** | **96/100 (S)** (`crawl: 7`, `面積変動: 0%`, `OKLCH: 100`) | 27 色 / 0 / 0 / 0 | `draw.mountain` 2 層アルプス雪山連峰＋`draw.vine` 全 3 モード（懸垂花アーチ・垂下ツル・壁登り蔦の風揺れループ）＋`pixel.stylize` 展望遺跡石積みの手描き崩し＋`draw.cloud`＋`bridgeRamp`（`alpenglow` / `moonlit` バリアント） |

### 視覚検証から得た改善フィードバック（実修正済み）
1. **`draw.drape` 裾ウェーブ＆`draw.mountain` 火山・メサ造形調整**: 初回標本で `cape`/`curtain` の裾の凹凸がやや鋭いギザ歯になり、`volcanic` 頂上が低め・`mesa` の縦縞が強めに見えた。`drape.ts` の裾振幅を優雅な 1px 曲波へ抑えつつ `scarf` を滑らかな斜め先端へ改善し、`mountain.ts` の `volcanic` 峰高カーブ（`pow(t, 1.32)`）と `mesa` 水平地層ステップを磨いたことで全 4 スタイルがひと目で識別可能になった。
2. **`valkyrie-cape-portrait` 顔の清潔さ＆端切れ解消**: 初回レンダリングで `pixel.crease` が目レイヤー周囲へ暗線を落とし、裾が `y = 56` に 1px 接触（`W_CLIPPED`）した。`eyesOpen`/`eyesBlink` を `pixel.crease` の後段へ合成しつつ `shadowSideOnly: true` とし、マント長を 23→20px へ詰めたことで、愛らしい RPG ポートレート表情と **100/100 (S)・警告 0・職人批評 97/100 (S)** を達成した。
3. **`alpine-vine-overlook` 構図開放＆色数最適化**: 上部石梁を左右の廃墟石柱へ開いて花ツタを繊細な 1 本アーチにし、雪山連峰を主役へ押し出すとともにベース色数を 35 → 27 色へ整理して **100/100 (S)・職人批評 96/100 (S)** へ引き上げた。

---

## 3. テスト・後方互換性・同期確認

- `pnpm docs:nodes`: 全 **88 ノード**を `docs/NODES.md` へ自動生成確認。
- `pnpm skill:sync`: 全 **50 レシピ**＋全 **54 プリセット**を `skills/pxgraph/` へ同期確認。
- `pnpm test`: 全 **39 ファイル / 143 テスト 100% 合格**。
  - 既存 57 基準画像との **0 バイト完全後方互換**を確認（＋新規 2 基準画像＝計 **59 基準画像**）。
  - `samples/` 全 **54 プリセット**監査 0 エラー確認。
  - `packages/core/test/phase22.test.ts`（`draw.mountain` 全 4 スタイル、`draw.vine` 全 3 モード、`draw.drape` 全 4 スタイル＋2 ピン対応＋`pixel.shade velvet`、`pixel.stylize` 筆触崩し＋`maskRamp` 限定異方性光沢＆`specularMap`）および `packages/cli/test/phase22.test.ts`（2 代表作の `--strict`・100/100 S・職人批評 S・バリアント・HD-2D 0 バイト決定性・`pxgraph nodes`）がすべて通過。
