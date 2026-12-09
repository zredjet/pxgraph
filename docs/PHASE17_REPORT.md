# Phase 17 検証レポート — 材質ミックス × 法線バウンス × 表面ウェザリング（表現力マスター拡張 1/4）

日付: 2026-12-07

## 1. 実装した機能

1. **`pixel.shade` v2（1 パス部位別マテリアル × 新材質 4 種 × 法線連動カラーバウンス＆局所点光源）**
   - **新規パラメータ型 `rampEnumMap`（`packages/core/src/nodes/define.ts` / `compile.ts` / `engine.ts` / `registry.ts`）**: `materials: { "@armor": "chrome", "@cape": "velvet", "@gem": "gem", "@skin": "skin", "@plume": "iridescent" }` のように 1 パス内でランプごとに別材質を割り当て可能（未定義ランプ・未知材質へのスペル候補付きコンパイル時検証完備）。
   - **新材質 4 種追加（全 8 材質 — 既存 `matte` / `metal` / `gem` / `cloth` は 0 バイト完全後方互換）**:
     - `skin`: 柔らかいラップ拡散＋OKLCH ターミネータ帯の温かみ SSS（1 ランプ最大 1 色で色数膨張を抑制）。
     - `chrome`: 空の明帯＋鋭い地平暗帯＋地面照り返しの 2 段環境反射＋鏡面スペキュラ（HD-2D `specularMap` 235）。
     - `velvet`: 深い芯影＋視線斜め（外周・ひだ稜線）で起毛が立ち上がるフレネル反射（`specularMap` 26）。
     - `iridescent`: 角度離散バンド（最暗影 `ci=0` 安定・中明〜明部の傾斜面 ±44° OKLCH 色相シフト）による玉虫色・魔法甲殻（`specularMap` 220）。
   - **法線連動カラーバウンス & 局所点光源**:
     - `bounceDir` / `bounceColor` / `bounceStrength`（地面反射・環境照り返し）および `pointLight`（式・アニメ対応）/ `pointZ` / `pointRadius` / `pointColor` / `pointStrength`（松明・魔力コア・炎剣の局所照り返し）を表面法線内積に基づき正しい向きの面だけへ適用。`snapLightsToPalette`（既定 `true`）でパレット規律と色数上限を厳守。
     - `src.normalOverride`（`draw.voxel` 等が供給した厳密 3D 法線）の優先参照へ統合。

2. **新ノード `pixel.weather`（法線・曲率・AO 駆動のウェザリング＆自然堆積＆微細質感、全 73 ノード）**
   - `packages/core/src/nodes/pixel/weather.ts` — 純粋 CPU・0 バイト決定的・半透明ゼロ・シルエット＆明示色（目・輪郭）＆自発光（`emissiveMap`）厳密保護。
   - 5 モード搭載:
     - `wear`: 凸エッジ・上左稜線への塗装剥げ・金属擦れハイライト（コヒーレント 2px ストリーク＋`specularMap` 上昇）。
     - `accumulate`: 上向き面・段差棚への雪・苔・砂の自動堆積（頂点ハイライト・下面影の 3D 陰影＋有機垂れ下がり `drip`）。
     - `grime`: 凹み（AO）・パーツ接合部・足元（`bottomBias`）への錆・汚れ・湿り気。
     - `cracks`: 2×2 塊回避付きの分岐 1px ランダムウォークひび割れ＋光側 1px ベベルハイライト＋`heightMap` 彫り込み。
     - `microTex`: 5 種の表面微細質感（`hammered` 鍛造ハンマー目 / `stipple` 石肌点描 / `fur` 毛並み / `scales` 鱗 / `grain` 木目・革繊維）。
   - `maskRamp` による対象ランプ限定適用、および `ramp`/`color` 省略時の既存ランプ内段シフト（色数ゼロ増）に対応。

---

## 2. 代表作と視覚検証・反復改善ログ

1. **`examples/ancient-golem.px.json`（48×48 4F、`volcanic` / `glacier` バリアント付き）**:
   - `pixel.shade` v2（`@stone: matte`, `@armor: chrome`, `@gold: metal`, `@core: gem` ＋ 脈動する胸コア点光源＆苔床バウンス）＋ `pixel.weather` 4 段連携（`cracks` / `stipple` / `accumulate` 苔堆積 / `wear` 金属擦れ / `grime` 足元汚れ）。
   - 初回確認シート目視後、前腕を外側へ 1px 広げて脇の抜けを作り V 字シルエットを強化、接地影を `dither: false` へ整え **100/100 (S)・`--strict` 警告 0・職人批評 v3 97/100 (S)・21 色** を達成。
   - Before（旧 `matte` 単一材質・ウェザリングなし）との `pxgraph diff`（差分 2,283/9,216 画素）でも、クローム肩当て・苔堆積・石ひび割れ・コア照り返しによる圧倒的な密度向上を実証。
2. **`examples/ember-paladin.px.json`（40×40 6F、`frost` / `abyss` バリアント付き）**:
   - 1 パス内で **6 材質同時ミックス**（`@armor: chrome` / `@cape: velvet` / `@skin: skin` / `@gem: gem` / `@plume: iridescent` / `@gold: metal`）＋ 揺らめく炎剣の法線連動点光源＋`pixel.weather` 鍛造ハンマー目＆エッジ摩耗。
   - 初回確認シート目視で (a) 炎の白飛びと F5 上端クリップ、(b) ディザ接地影端の孤立ドット、(c) 色数 33 色（目安 32 色）を検出し、炎幅・温度ランプ・接地影・`@eyeDark → @ink` 統合を修正して **100/100 (S)・`--strict` 警告 0・職人批評 v3 97/100 (S)・29 色** を達成。HD-2D `SPECULAR` マップでも鋼/宝玉/玉虫羽（高光沢）・肌（中光沢）・ビロードマント（極マット）の自動 PBR 分離を確認済み。

---

## 3. テスト・品質検証結果

| 項目 | 結果 |
|---|---|
| `pnpm build`（esbuild 5 バンドル＋4 パッケージ厳格型検査） | **0 エラー** |
| `pnpm test`（全スイート＋Phase 17 コア＆CLI テスト＋決定性＋Playwright E2E） | **全テスト 100% 通過** |
| `examples/` 基準画像回帰テスト | **既存 47 基準画像 0 バイト完全一致 ＋ 新規 2 作追加（計 49/49）** |
| `samples/` 全プリセット監査 | **全 44 プリセット 0 エラー**（`char-ancient-golem` / `char-ember-paladin` 追加） |
| ノード定義・スキル同期 | **全 73 ノード**（`docs/NODES.md` 自動生成、`skills/pxgraph/` 40 レシピ / 44 プリセット同期済み） |
