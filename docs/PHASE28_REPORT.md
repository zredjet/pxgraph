# Phase 28 検証レポート: 表現力マスター拡張 III (4/4・完結) — 超絶アクション VFX × シネマティック 2D シーン Engine v4

日付: 2026-12-09  
対象: `pxgraph` Phase 28（全 **105 ノード**［Expressive Mastery III 完結］、既存 69 基準画像 0 バイト完全後方互換＋新規 2 基準画像＝計 **71 基準画像**、全 **66 プリセット**、シネマティック 2D シーン Engine v4）

---

## 1. 実装した機能

### 1.1 新ノード `vfx.aura`（シルエット密着パワーアップオーラ＆結界ジェネレータ、103 番目）
- **対象ファイル**: `packages/core/src/nodes/vfx/aura.ts`
- **仕様**:
  - 5 種スタイル（`kiFlame` 鋭く立ち上がる上昇気炎 / `barrier` スリム外殻＆ハニカム格子の六角結界 / `sacred` 回転 8 芒星＆黄金後光輪 / `shadow` 闇波動 / `electric` 帯電スパーク放電）。
  - 入力スプライト `in` のユークリッド距離場から輪郭へ自動密着し、前後 Z 分離周回オーブ（`orbitOrbs`・2×2 以上で孤立点ゼロ）、手前包み込みオーバーレイ（`frontOverlay`）、半透明ゼロ秩序ディザ、および HD-2D `emissiveMap` 自発光を完備。入力スプライトの全チャンネル＆`normalOverride` を完全保持する。

### 1.2 新ノード `vfx.explosion`（アーケード 2D 級 4 段階ピクセル爆発コレオグラフィ、104 番目）
- **対象ファイル**: `packages/core/src/nodes/vfx/explosion.ts`
- **仕様**:
  - 4 種スタイル（`fireball` 王道炎爆破 / `plasma` 電撃プラズマ爆散 / `holy` 黄金聖光爆発 / `smokePlume` 重厚黒煙メイン爆風）。
  - 進行度 `progress`（既定 `t` 自動連動）に沿って、**Stage 1 白閃光＆8 芒グレア＆衝撃波リング → Stage 2 立体入道炎球（4 段階球塊シェーディング）＆飛散火花筋 → Stage 3 影面付き黒煙膨張＆内部残燼内照 → Stage 4 内側三日月くり抜き＆秩序ディザ崩壊** を 1 ノードで描画。球塊 3D 法線（`normalOverride`）と温度連動 `emissiveMap` を同時出力。

### 1.3 新ノード `vfx.trail`（エネルギーリボン・彗星・スパーク・2.5D 周回軌跡、105 番目）
- **対象ファイル**: `packages/core/src/nodes/vfx/trail.ts`
- **仕様**:
  - 4 種スタイル（`ribbon` Catmull-Rom 曲線光リボン / `comet` 彗星ヘッド＆2×2 星塵 / `spark` 帯電スパーク軌跡 / `ribbonArc` 2.5D 傾斜周回オーラ帯）。
  - `zHalf: "all" | "front" | "back"` により 2.5D 周回リボンをキャラクターの背後と手前へ分離ラップでき、先端白熱コア＆4 芒スターグレア（`headGlow`）・秩序ディザ尾消散・ループ/ワンショット両対応・`emissiveMap` を完備。

### 1.4 シネマティック 2D シーン合成エンジン v4（`compose` / `lighting` v4）
- **対象ファイル**: `packages/core/src/scene/types.ts`、`packages/core/src/scene/lighting.ts`、`packages/core/src/scene/compose.ts`
- **仕様（全機能オプトイン・既存シーン 0 バイト完全後方互換）**:
  - **前景パララックス・フレーミング層（`foreground[]`）**: エンティティ・照明・天候より手前をカメラより高速（`scrollSpeed > 1.0`）で横切る前景フレーミング層（任意ダークシルエット化 `silhouetteColor` / `silhouetteStrength`）により、遠景→中景→前景の 3 層シネマティック奥行きを実現。
  - **シーン横断ボリューメトリック・ゴッドレイ（`atmosphere.godrays`）**: 時間帯連動カラーで斜めに降り注ぐ光条柱を合成（`waterReflection` より前段で走るため水面へも自動映り込み）。
  - **決定論的雷鳴フラッシュ＆天空稲妻（`weather.lightning`）**: 指定フレームでギザギザ分岐稲妻を描き、シーン全体を一瞬照らすフラッシュ演出。
  - **足元コンタクト AO 楕円影（`lighting.contactShadows`）**: 全エンティティ足元へ接地密着 AO 影を自動付与。
  - **決定論的カメラ振動（`camera.shake`）** ＆ **シーン光学色収差（`chromatic`）**。

---

## 2. 代表作・視覚検証結果

全 3 種の標本ボード（`aura-5styles.png` / `explosion-4stages.png` / `trail-4styles.png`）および代表作 3 種を暗背景・明背景・HD-2D 4 チャンネル・バリアント・4 時間帯・Endesga32 パレットロック・GIF で目視検証した。

| 代表作 | サイズ / F | `score` | `--strict` 警告 | 職人批評 v3 | 色数 / 半透明 / 孤立 / 二重線 | 主な使用技法 |
|---|---|---|---|---|---|---|
| `examples/supernova-aura-paladin.px.json` | 64×64 / 8F | **100/100 (S)** | **0** | **94/100 (S)** (`crawl: 87`, `面積変動: 2.8%`, `1x: 95`, `OKLCH: 100`) | 21 色 / 0 / 0 / 0 | `vfx.aura`（`kiFlame` 黄金聖炎オーラ＆周回オーブ）＋`vfx.trail`（`ribbonArc` `zHalf: "back"/"front"` 2.5D 前後ラップ聖光リボン）＋`draw.wing` 光翼＋`draw.drape` 聖マント＋`draw.eye`＋`pixel.bloom`＋`pixel.rimlight`（`azure` / `eclipse` バリアント） |
| `examples/arcade-pixel-explosion.px.json` | 64×64 / 8F | **100/100 (S)** | **0** | **97/100 (S)** (`crawl: 27`, `面積変動: 31.3%`, `1x: 95`, `OKLCH: 100`) | 11 色 / 0 / 0 / 0 | `vfx.explosion` 4 段階立体爆発コレオグラフィ（球塊 3D 法線＆温度連動発光）＋`xform.displace` 衝撃波レンズ屈折＋`pixel.chromatic` 起爆インパクト色収差＋`pixel.bloom`（`plasma` / `holy` バリアント） |
| `examples/scenes/aurora-sky-sanctum.scene.px.json` | 320×192 / 6F | Scene v4 | **0** | — | Endesga32 ロック時 **28 色**（`<= 32`） | `draw.sky` 極光天球パララックス＋`draw.rock` 浮遊島群＋`draw.flora` 発光キノコ聖域＋`supernova-aura-paladin`＋`foreground` 前景石柱＆垂れツタ 3 層奥行き＋`atmosphere.godrays` 斜め極光ゴッドレイ＋`lighting.contactShadows`＋指向性スポット＋`weather: fireflies`＋`waterReflection`＋`grade`＋`vignette`＋`chromatic`（4 時間帯＆`--palette-lock endesga32`） |

---

## 3. テスト・後方互換性・同期確認

- `pnpm docs:nodes`: 全 **105 ノード**を `docs/NODES.md` へ自動生成確認。
- `pnpm skill:sync`: 全 **62 レシピ**＋全 **66 プリセット**を `skills/pxgraph/` へ同期確認。
- `pnpm test`: 全 **51 ファイル / 171 テスト 100% 合格**。
  - 既存 69 基準画像および既存 3 シーンとの **0 バイト完全後方互換**を確認（＋新規 2 基準画像＝計 **71 基準画像**）。
  - `samples/` 全 **66 プリセット**監査 0 エラー確認。
  - `packages/core/test/phase28.test.ts` および `packages/cli/test/phase28.test.ts` がすべて通過。
