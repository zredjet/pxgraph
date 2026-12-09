# pxgraph Demo RPG v2 (HD-2D)

`pxgraph` の Phase 0〜10 全機能（`pxgraph build` / HD-2D 4 チャンネルメガアトラス / モジュラー着せ替えスロット / 4 層時間帯パララックス / 姉妹ツール `fxgraph` ブリッジ VFX / リアルタイム 3 光源 2D 照明 / 時代別ルック即時切替 / Unity URP 2D・Godot 4・RPG ツクール・Aseprite 一括書き出し / GUI 編集→再ビルド反映）を実機確認できるプレイアブル 2D RPG デモです。

## 構成

- `pxgraph.config.json` — 7 ターゲット一括ビルド設定:
  - `web-atlas`: コア 7 素材（`assets/src`）→ `assets/built/game.{png,normal.png,atlas.json,manifest.json,catalog.ts}`
  - `v2-world`: HD-2D 拡張 10 素材（`assets/v2`、`fxgraph` 取込 VFX 含む）→ `assets/built-v2/world.{png,normal.png,emissive.png,specular.png,atlas.json,catalog.ts}`
  - `v2-modular`: モジュラー着せ替え勇者（3 バリアント × 4 スロット）＆4 層パララックス背景（4 時間帯）→ `assets/built-v2/extras/{slots,layers}/`
  - `godot-export`: Godot 4 `SpriteFrames (.tres)` / `TileSet (.tileset.tres)` / `px_catalog.gd`
  - `aseprite-export`: Aseprite JSON（`frameTags` + 9-slice `slices`）
  - `unity-export`: Unity URP 2D 決定的 `.meta` YAML（Secondary Textures 紐付け済み）＋C# `PxCatalog.cs`
  - `rpgmaker-export`: RPG ツクール MZ/MV `$knight.png` / `$modular-hero.png`（3×4 歩行シート）＋`.rpgmaker.json`
- `index.html` — 外部通信ゼロ・純粋 HTML5 Canvas 2D のプレイアブル HD-2D RPG デモ v2

## ビルドと起動

```bash
# 全 7 ターゲットを一括ビルド（~670ms）
node ../packages/cli/dist/pxgraph.js build pxgraph.config.json

# GUI エディタで素材を調整（保存すると *.px.json が CST 最小差分で更新される）
node ../packages/cli/dist/pxgraph.js editor assets/src/knight.px.json

# 監視ビルド（GUI 保存のたびに自動で全ターゲット再生成）
node ../packages/cli/dist/pxgraph.js build pxgraph.config.json --watch
```

`demo-game/` を任意の静的サーバー（例: `python3 -m http.server 8000`）で配信して `http://127.0.0.1:8000/` を開くと遊べます。
操作: `WASD`/矢印キー移動、`Space` fxgraph 斬撃 VFX、`E` fxgraph 爆発 VFX、`H` 被弾、`L` HD-2D 4 チャンネル照明切替、上部プルダウンで時間帯（昼/夕暮/黄昏/深夜）・時代別ルック（原画/HD-2D/SNES/FC/GB）・モジュラー勇者装備（鎧色・マント・魔剣）を即時切替。
