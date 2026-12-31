# Phase 5 検証レポート（表現力向上：質感・ライティング・有機造形＆大型スプライト）

実施日: 2026-12-06

## 1. 実装した機能一覧

### A. シェーディング＆質感強化
| 項目 | ファイル | 内容 |
|---|---|---|
| `pixel.shade` マテリアル＆立体感強化 | `packages/core/src/nodes/pixel/shade.ts` | `material`（`matte`/`metal`/`gem`/`cloth`）、**Pixel AO**（`ao`, `aoRadius` — `heightMap` 凹みと `layerId` 接合部の自動陰影）、**リムライト**（`rimStrength`, `rimLight`, `rimColor`, `rimSnapToPalette`, `rimSilhouetteOnly`）、`specular` / `specularPower` を追加。既定値は既存 19 基準画像と 0 バイト完全一致 |
| `pixel.glow`（ドット発光） | `packages/core/src/nodes/pixel/glow.ts` | `mask` 部分発光、`mode`: `dither`（完全不透明 Bayer4/Bayer2/市松）/ `banded` / `soft`、`surfaceTint`（周辺への照り返し）＋`snapToPalette`（パレット規律維持）、`cleanOrphans`（最外周孤立ドット自動整理） |
| `draw.gradient` | `packages/core/src/nodes/draw/gradient.ts` | `linear` / `radial` / `diamond` のパレットランプ＋秩序ディザグラデーション（翼膜・空・オーラのベース） |

### B. 有機造形＆大型スプライト対応
| 項目 | ファイル | 内容 |
|---|---|---|
| `draw.path` | `packages/core/src/nodes/draw/path.ts` | Catmull-Rom スプライン閉曲線塗りつぶし（2-pass 内側距離変換による凹形状有機ドーム対応）＆太さカーブ（`width`→`widthMid`→`widthEnd`）付き有機ストローク |
| `draw.metaball` | `packages/core/src/nodes/draw/metaball.ts` | 複数球の距離場融合（`radius`→`radiusEnd`・`radiusJitter`・`threshold`・`smoothness`）による有機シルエット＆連続 3D 表面高さ生成 |
| `draw.arc` | `packages/core/src/nodes/draw/arc.ts` | 角度範囲＋両端テーパー（`taperStart`/`taperEnd`）付き円弧・楕円弧・三日月・扇形 |
| `draw.tree` | `packages/core/src/nodes/draw/tree.ts` | 32×32〜64×64 プロシージャル樹木（根張り・樹皮筋入り幹・分岐枝・多層 `layerId` 葉クラスター） |
| `pattern.stone` | `packages/core/src/nodes/pattern/stone.ts` | シームレス周期ボロノイ自然岩・石畳・洞窟壁（石別 `layerId` で `pixel.shade(ao)` と連動） |
| `pattern.weave` | `packages/core/src/nodes/pattern/weave.ts` | 布織り（`linen`）・鎖帷子（`chainmail`）・鱗（`scales`）・屋根瓦（`shingles`）・綾織り（`diagonal`）。単体タイルと `heightAdd` バンプ兼用 |

### C. 確認シート＆品質診断 v2
| 項目 | ファイル | 内容 |
|---|---|---|
| `VALUE` 明度確認パネル | `packages/cli/src/contact.ts`, `packages/cli/src/main.ts` | `pxgraph render --show-value` で確認シートに知覚明度グレースケール（`VALUE`）パネルを追加 |
| 品質診断 v2 | `packages/core/src/render/diagnostics.ts`, `packages/core/src/render/score.ts` | `FrameStats` へ `jaggies` / `valueContrast` / `bandingRatio` を追加し、`pxgraph score` で明度グループ・ジャギー・ピローシェーディングの改善ヒントを提示 |

## 2. 代表作 4 種の制作・目視検証結果

全 4 作品を `pxgraph render --show-value`（暗/明背景）および `--all-variants`・`normal.contact.png` で目視確認し、反復修正しました。

| 作品 | サイズ・構成 | 色数 | スコア・警告 | 主な使用技術 |
|---|---|---|---|---|
| `examples/wyvern-boss.px.json` | 64×48, 4F ループ, 4 バリアント + 法線 | 19 色 | **100/100 (S)**・警告 0 | `draw.path`（翼・角・尻尾・頭）、`draw.metaball`（体幹・首）、`pattern.weave(scales)` `heightAdd`、`draw.gradient` 翼膜、`pixel.shade(ao, rim)`、`pixel.glow` 瞳・口元炎核 |
| `examples/ancient-tree.px.json` | 48×48, 1F, 4 季節バリアント + 法線 | 13 色 | **100/100 (S)**・警告 0 | `draw.tree`、`draw.metaball` 根元岩、`pixel.shade(cloth, ao, rim)`、`pixel.glow` 蛍火 |
| `examples/runeblade.px.json` | 32×32, 4F ループ, 4 バリアント + 法線 | 17 色 | **100/100 (S)**・警告 0 | `pixel.shade(metal, specular, ao, rimColor)`、`pixel.shade(gem)`、`draw.path` 鍔、`draw.arc` 魔法三日月弧、`pixel.glow` ディザ発光 |
| `examples/cave-stone.px.json` | 32×32, tile, 4 バリアント + 法線 | 9 色 | **100/100 (S)**・警告 0 | `pattern.stone` ボロノイ自然岩、`pattern.foliage` 苔、`pixel.shade(ao: 0.52, dither)` |

## 3. 目視検証で発見・反映したエンジン品質改善

1. **パレットスナップによる色数規律維持（`rimSnapToPalette` / `pixel.glow.snapToPalette`）**:
   - 初回の `runeblade` で `rimColor` と `surfaceTint` の線形補間により 58 色へ膨張した問題を検知し、両ノードにパレットスナップ（既定 `true`）を導入。58 色 → **17 色**へ引き締めつつ鮮やかなシアン照り返しを両立。
2. **リムライトの外周限定（`rimSilhouetteOnly: true` 既定）**:
   - 初回の `ancient-tree` と `wyvern-boss` で、内部の葉房や脚の重なり境界に不要な明るい縁取りが出た問題を検知し、外周シルエット端だけにリム光を適用する既定挙動へ改善。
3. **`draw.arc` 尖端の連続性確保**:
   - テーパー先端での 1px 途切れを防ぐため最小半幅フロアを調整し、細い三日月弧が全フレームで滑らかに繋がるよう改善。

## 4. テスト・監査結果

- **`pnpm build`**: 0 エラー（`core` / `cli` / `editor`）
- **`pnpm test`**: **8 ファイル 41 / 41 テスト通過（7.97 秒）**
  - 全 42 ノード網羅確認・全 23 基準画像（既存 19 枚＋新規 4 枚）**0 バイト差一致**・決定性テスト通過
- **`pxgraph audit samples/`**: **18 ファイル・エラー 0・平均スコア 98/100**（`skills/pxgraph/recipes/` 14 種・`presets/` 18 種へ同期済み）
