# Phase 9 完了レポート — キャラ量産・HD-2D マルチチャンネル・自然/建築ノード拡充

実施日: 2026-12-06

## 1. 実装サマリー

Phase 9 では、本格的な 2D アクション / HD-2D RPG 制作に直結する 4 本柱を実装しました（全 52 → **58 ノード**、全 35 基準画像、全 30 プリセット）。

### A. 親子ボーンリグ v2（`rig` 拡張）
- **実装**: `packages/core/src/graph/rig.ts`（`buildAllFrameContexts`）, `compile.ts`, `nodes/composite/layers.ts`
- **回転継承（`angle` / `pivot`）**: 親ボーンの回転角が子ボーンのオフセット位置と回転角へ自動継承され、`composite.layers` で `bone` 指定時に RotSprite 回転（`rotateWithBone`）も連動（角度 0 では Phase 6 と 0 バイト一致）。
- **2 ボーン解析 IK（`ik: { target, len1, len2, bend? }`）**: 余弦定理による決定的解析 IK。親ジョイントから目標座標へ関節（肘・膝）と先端角を厳密計算し、子ボーン（手・足先）がターゲットへ精密到達する。
- **ループ対応バネ遅延追従（`spring: { stiffness, damping }`）**: ループアニメでは 2 周期ウォームアップしてから最終 1 周期を記録することで、マント・髪・尻尾などの揺れ遅れが F0 と最終フレームで継ぎ目ゼロにつながる。

### B. モジュラー着せ替え `--split-slots` ＆ 自動ソケット／ヒットボックス（`*.sockets.json`）
- **モジュラー着せ替え（トップレベル `slots` + `--split-slots`）**: 1 つの共通リグ＆アニメから `cape` / `body` / `armor` / `weapon` 等の部位を独立シート PNG（Normal / Emissive / Specular 同期出力含む）・`*.slots.json`・一覧比較シート `*.slots.contact.png` へ一括分割出力。
- **自動ソケット＆ヒットボックス（トップレベル `sockets` / `hitboxes` + `--show-sockets`）**: ボーン追従ソケット・明示ソケット、およびノードの不透明領域からフレーム自動抽出する `hitbox` / `hurtbox` / `collider`（`visible` 式による攻撃アクティブフレーム限定対応）を `*.sockets.json` と色分けオーバーレイシート `*.sockets.contact.png` へ出力。

### C. HD-2D マルチチャンネル出力（`*.emissive.png` / `*.specular.png`）
- **実装**: `PixelBuffer.emissiveMap` / `specularMap`、`packages/core/src/render/channels.ts`、`output.sheet` / `output.sequence`（`emissive: true` / `specular: true`）
- `pixel.shade`（材質別光沢）・`pixel.glow`・`vfx.flame`・`draw.crystal`・`pixel.reflect`・`vfx.waterfall`・`draw.roof` が自動で光沢・自発光チャンネルを書き込み、全 `xform.*` / `composite.layers` / `pixel.dropShadow` を通じて伝播。
- Albedo / Normal / Emissive / Specular を 1 枚で確認できる `*.channels.contact.png` を出力し、`pxgraph editor` のリアルタイム `2Dライト` も自発光とスペキュラ光沢を即時反映。

### D. 新ノード 6 種（全 58 ノード）
1. `xform.shear`: 整数スキャンラインせん断・傾き変形（ダッシュ前傾・強風たなびき・半透明ゼロ）
2. `pixel.reflect`: 水面・濡れ床・氷鏡へのリップル＆秩序ディザ減衰映り込み（完全ループ・高スペキュラ）
3. `vfx.waterfall`: 縦筋スクロール・落ち口白波・滝つぼ泡＋2px 飛沫の完全シームレスループ滝
4. `draw.ribbon`: テーパー・重力たるみ・進行波・ヒダ高さマップ付きの布帯／旗／鎖／尻尾
5. `draw.crystal`: 鋭い 3 面ファセット・稜線ハイライト・自発光コア付きの多面体結晶クラスター
6. `draw.roof`: 切妻・寄棟・反り破風・2:1 アイソメ対応の瓦／シングル／わらぶき／スレート屋根

---

## 2. 代表作 4 種の品質スコア＆視覚検証で発見・修正した点

| 代表作 (`examples/`) | サイズ・F | スコア・ランク | 警告 | 検証した主な機能 |
|---|---:|---:|---:|---|
| `modular-hero.px.json` | 36×36・6F | **100 / 100 (S)** | 0 | `rig` v2（回転継承＋2ボーンIK腕＋バネ遅延マント）・`draw.ribbon`・`xform.shear`・4 スロット分割・ソケット＆ヒットボックス・HD-2D 3ch |
| `crystal-shrine.px.json` | 48×48・6F | **100 / 100 (S)** | 0 | `draw.crystal`・`pixel.reflect` 水面映り込み・`pixel.glow`・HD-2D 3ch |
| `waterfall-cliff.px.json` | 48×48・6F | **100 / 100 (S)** | 0 | `vfx.waterfall` 完全ループ滝・`pattern.stone`・HD-2D Normal/Specular |
| `rpg-cottage.px.json` | 48×48・4F | **100 / 100 (S)** | 0 | `draw.roof` 瓦寄棟屋根・光る窓 `pixel.glow`・煙突煙・HD-2D 3ch |

### 視覚検証で発見・修正した不具合
1. **`pixel.dropShadow` 通過後に `emissiveMap` / `specularMap` が消える不具合を発見・根治**:
   - `rpg-cottage.channels.contact.png` の初回目視確認で `EMISSIVE` が空になっていることを発見。原因が `pixel.dropShadow` の画素コピー時に `emissiveMap` / `specularMap` を転写していなかった点と特定し、`dropShadow`・`squash`・`subpixel`・`tile`・`afterimage`・`smear` の全 6 ノードを一括修正した。再確認では窓の黄金ブルームと屋根瓦のスペキュラ差が鮮明に出力された。
2. **`rpg-cottage` の右窓位置ずれ＆煙上端接触**:
   - 初回確認シートで右窓が壁から 2px はみ出していた点と煙が `y=0` に触れていた点を修正し、0 警告・100/S を達成。
3. **`modular-hero` の肌色・マント輪郭・キャンバス余白調整**:
   - 32×32 でマント左端と剣先が `W_CLIPPED` に触れていた点と肌ランプの赤みを 36×36＋明示肌ランプ＋`cloth` マントへ調整し、0 警告・100/S を達成。

---

## 3. 自動テスト・回帰検証結果

- `pnpm build`（esbuild + strict TypeScript 型チェック、`any` ゼロ）: **合格**
- `pnpm test`: **全 14 テストファイル / 70 テスト合格**
  - 新規追加 `packages/core/test/phase9.test.ts`（5 テスト）：全 58 ノード登録、`rig` v2 回転継承・2ボーンIK・バネ遅延、`slots`/`sockets`/`hitboxes`、HD-2D チャンネル伝播、新ノード 6 種決定性
  - 新規追加 `packages/cli/test/phase9.test.ts`（2 テスト）：`--split-slots`・`--show-sockets`・`*.sockets.json`・HD-2D 3ch の 0 バイト決定性、`samples/` 全 30 プリセット監査（0 エラー）
  - 既存＋新規全 35 ベースライン（`examples/expected/`）: **0 バイト一致（回帰ゼロ）**
- `docs/NODES.md`（全 58 ノード）再生成・`skills/pxgraph/`（26 レシピ＋30 プリセット）同期済み。
