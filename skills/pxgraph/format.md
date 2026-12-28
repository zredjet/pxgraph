# pxgraph グラフファイル形式（`*.px.json`）

JSON 形式（UTF-8、コメント不可、末尾カンマ不可、キー重複不可）。

## トップレベル構造

```json
{
  "version": 1,
  "description": "説明文",
  "canvas": { "size": [16, 16], "frames": 1, "fps": 8, "loop": false, "tile": false },
  "palette": {
    "ink": "#181425",
    "steel": "ramp($baseColor, 4, 15, -15, 0.22, 0.85)"
  },
  "params": {
    "baseColor": { "type": "color", "value": "#8b9bb4", "label": "基本色" }
  },
  "vars": {
    "bob": "round(sin(t * TAU) * 2)"
  },
  "nodes": {
    "body": { "type": "draw.ellipse", "x": 3, "y": "3 + $bob", "w": 10, "h": 10, "ramp": "@steel" },
    "shaded": { "type": "pixel.shade", "in": "body" },
    "lined": { "type": "pixel.outline", "in": "shaded", "mode": "selective", "snapToPalette": true, "color": "@ink" },
    "out": { "type": "output.sheet", "in": "lined" }
  }
}
```

| キー | 必須 | 内容 |
|---|---|---|
| `version` | ○ | 常に `1` |
| `description` | | 素材の説明文字列 |
| `canvas` | ○ | キャンバス設定 |
| `palette` | | 名前付き単色および明暗ランプ |
| `params` | | 調整用パラメータ（定数） |
| `vars` | | フレームごとに評価される名前付き中間数値式（`$名前` で参照） |
| `nodes` | ○ | ノード辞書（ID は `[a-z][a-zA-Z0-9_]*`） |
| `layout` | | GUI 用の位置情報（AI は書かない） |

## `canvas`

| キー | 既定 | 内容 |
|---|---|---|
| `size` | 必須 | `[幅, 高さ]`（各 1〜512 の整数 px） |
| `frames` | `1` | フレーム数（1〜128 の整数） |
| `fps` | `8` | 再生速度メタデータ（1〜60） |
| `frameDurations` | なし | フレーム別再生時間（ms、10〜60000 の整数配列、長さ === `frames`）。GIF / `.aseprite` / Godot 4 / `preview` へ伝播 |
| `loop` | `false` | `true` で `t = frame / frames`、`false` で `t = frame / (frames - 1)` |
| `tile` | `false` | `true` でシームレスタイル扱い（3×3 確認シート＋境界継ぎ目診断） |
| `anchor` | `[floor(w/2), h-1]` | 基準点 `[x, y]`（px） |
| `allowSemiAlpha` | `false` | `true` で `W_SEMI_ALPHA` 警告を抑制（半透明含む既存 PNG 加工時など） |

## `palette`

- 単色: `"#181425"`, `"darken($c, 0.5)"` → ノードから `"@ink"` で参照。
- ランプ配列（暗 → 明の 2 色以上）: `["#3a4466", "#5a6988", "#8b9bb4", "#c0cbdc"]`
- ランプ生成式: `"ramp(基準色, 段数2..8 [, 影色相度, 明色相度, 最暗明度0..1, 最明明度0..1])"`
- 参照方法:
  - `ramp` パラメータには `"@steel"`
  - `color` パラメータには `"@steel[0]"`（最暗）〜 `"@steel[3]"`、または負数 `"@steel[-1]"`（最明）
- 注意: `palette` 内では `$params` と定数色式のみ使える（`t`/`frame` や他 `@palette` は不可）。

## `params` と `vars`

- `params`: 短縮形（`8`, `0.5`, `true`, `[4, 4]`, `"#e43b44"`）または詳細形 `{ "type": "int|number|bool|vec2|color", "value": ..., "min"?, "max"?, "label"? }`。値は定数。
- `vars`: 数値、数値式文字列、または `tween` / `keys` オブジェクト。宣言順に評価され、前の `vars`・`$params`・`t`・`frame`・`frames`・`w`・`h` を参照できる。ノードからは `$変数名` で参照する（`params` と同名不可）。

## 値の型と式・アニメーション

- **座標系**: 左上 `[0, 0]`、右 `+x`、下 `+y` の整数 px。
- **数値式**（`int`/`number`/`vec2` 要素/`points` 座標/`pixels` および `perFrame` 内の座標で使用可）:
  - 変数: `t`, `frame`, `frames`, `w`, `h`, `$param`, `$var`
  - 定数: `PI`, `TAU`
  - 演算子: `+ - * / %`、単項 `-`、括弧 `(...)`
  - 関数: `floor`, `ceil`, `round`, `abs`, `sign`, `min`, `max`, `clamp`, `sin`, `cos`, `fract`, `mod`, `lerp`, `step`, `pingpong`, `hash(a[, b[, c]])`
- **色式**（引用符なしで `#rrggbb` を書く）:
  - `darken(c, amt)`, `lighten(c, amt)`, `hue(c, deg)`, `saturate(c, factor)`, `mix(c1, c2, ratio)`, `alpha(c, a)`
  - 透明は `"transparent"` または `"#00000000"`。
- **`tween`**: `{ "from": A, "to": B, "ease"?: "linear", "start"?: 0, "end"?: 1 }`
- **`keys`**: `{ "keys": [[時刻0..1, 値, ease?], ...] }`（2 点以上、値に `$param` / `$var` 式可。`bool` も `keys` 可）
- **イージング**: `linear`, `step`, `inQuad`, `outQuad`, `inOutQuad`, `inCubic`, `outCubic`, `inOutCubic`

## 出力ノード

1 つのグラフに `output.sheet` / `output.gif` / `output.sequence` をそれぞれ最大 1 つずつ置ける（複数置くときはすべて同じ最終ノードを `in` につなぐ）。

## ランプと `pixel.shade` の規則

- `ramp` パラメータを付けて描いた画素はランプ ID と高さプロファイル（`flat`/`dome`/`bevel`/`ridge`/`cylinderH`/`cylinderV`）を持ち、`pixel.shade` で統一光源の陰影が付く。
- `color` のみで描いた画素（目・ハイライト・目地等）は `pixel.shade` の対象外として保護される。


## Phase 3 拡張（parts・clips・variants・オートタイル・9-slice・法線マップ）

- **比較・分岐式**: `eq(a, b)`, `neq(a, b)`, `lt`, `lte`, `gt`, `gte`, `if(cond, a, b)`, `select(idx, v0, v1, ...)`, `sqrt`, `pow` が数値式と `visible` 式で使える。
- **部品化 (`parts`)**: グラフ内トップレベル `parts.<名前>` に `{ label?, comment?, inputs?, params?, nodes, out }` を定義し、`nodes` から `type: "part.<名前>"` で再利用できる（入れ子・部品内 `output.*` は不可）。共通部品は `skills/pxgraph/parts/common.px.json` にあり、`pxgraph part list` / `pxgraph part import <target> <partName>` で取り込める。
- **マルチクリップ (`clips`)**: `clips.<名前>` に `{ frames?, fps?, loop?, anchor?, params?, description? }` を定義。`render --clip <name>` または `render --all-clips` で一括書き出し＋統合シート＆一覧確認シートを生成。
- **バリアント (`variants`)**: `variants.<名前>` に `{ "<param>": 値 }` を定義。`render --variant <name>` / `--all-variants` / `--sweep <param>=v1,v2,...` で量産・横並び比較できる。
- **オートタイル / 9-slice**: `pattern.autotile`（16 枚 4 方向 `bitmask16` / 47 枚 8 方向ブロブ `blob47`）、`draw.nineSlice`（RPG UI ウィンドウ枠）。
- **2D 法線マップ同期出力**: `output.sheet` / `output.sequence` に `"normal": true, "normalStrength": 2.2` を指定すると、高さマップから 2D タンジェント空間法線マップ（`*.normal.png`）を同時出力する。
- **親子ボーンリグ（トップレベル `rig`）**:
  - `"rig": { "root": { "offset": ["round($dashX)", "$bobY"] }, "torso": { "parent": "root", "offset": [0, 0] }, "handR": { "parent": "torso", "offset": [2, 0] } }` のように親子階層を定義する。
  - 各ボーンの累積座標は `$rig_<bone>_x` / `$rig_<bone>_y` として式から参照でき、`composite.layers` の各要素に `{ "in": "swordSmear", "bone": "handR" }` と書くと自動追従する。未知ボーンは `E_RIG`、循環参照は `E_CYCLE`。
- **プロジェクト共通スタイル（トップレベル `style` / `look`）**:
  - `"style": "./pxgraph.style.json"` を指定すると、共通 `palette`・`params`・`defaults.shade` / `defaults.outline`・`look` を継承する（グラフ固有の定義が常に優先）。
  - `"look": "fc" | "gb" | "snes" | "hd2d" | "pico8" | "sweetie16"` で時代別ルック変換を指定できる（CLI `--look` で上書き可）。
- **視差多層背景（トップレベル `parallax`）**:
  - `"parallax": [{ "node": "layerSky", "name": "sky", "speed": 0.08 }, ...]` を定義すると、各層 PNG（`layers/`）・`*.parallax.json`・`pxgraph preview` パララックス実演に自動連携する。
- **Phase 34 拡張（`frameDurations`・`disabled`・`groups`）**:
  - **`canvas.frameDurations` / `clips.<name>.frameDurations`**: 各フレームの再生時間（ms、10〜60000 の整数配列、長さ === `frames`）。ホールドフレーム・ヒットストップ等の変則タイミングを GIF / `.aseprite` / Godot 4 / Aseprite JSON / `preview` へ正確に書き出す。
  - **ノード `disabled: true`**: `output.*` 以外の任意ノードを非破壊バイパスする（入力ありノードは `in` / 先頭入力 / 先頭レイヤーを素通し、ソースノードは透明フレームを出力）。
  - **トップレベル `groups`**: `{ "<groupId>": { "label": "表示名", "color"?: "#rrggbb", "nodes": ["a", "b"], "collapsed"?: false } }`。`pxgraph info --mermaid` で `subgraph` 出力され、GUI エディタで折りたたみ可能なフレームとして扱える。
