# pxgraph 仕様

読み手は実装者および検証者。Phase 0 の範囲を詳しく書き、Phase 1 以降は概要にとどめる。
「決定」と書いた項目は変えない。それ以外の細部は実装時に決めてよく、決めたら末尾「決定の記録」に追記する。

---

## 1. 範囲

作るもの:

- ピクセルアート用ノードグラフのファイル形式（`*.px.json`）
- グラフを評価してピクセルアートを描画・診断するコア（純粋 TypeScript CPU 整数グリッドレンダラ）
- CLI（`nodes`、`validate`、`render`）
- Phase 1 以降: スキル（`skills/pxgraph/`）、GUI エディタ（Phase 2）、部品・マルチクリップ・オートタイル（Phase 3）、ゲームエンジン連携（Phase 4）

作らないもの:

- ゲームエンジン内でのリアルタイム実行（出力は焼き込んだ PNG / スプライトシート / タイルセット）
- 3D、動画、音声
- フル機能のペイントソフト（GUI では `pixel.patch` による軽量 1px 補正のみ）

---

## 2. グラフファイル

拡張子は `.px.json`、文字コードは UTF-8、内容は JSON（コメント不可、末尾カンマ不可、キー重複不可）。

### 2.1 全体

16×16 の宝石アイコンの例（`examples/gem.px.json`）。

```json
{
  "version": 1,
  "description": "16x16 の多面体ルビーアイコン",
  "canvas": { "size": [16, 16], "frames": 1, "fps": 8, "loop": false, "tile": false },
  "palette": {
    "ink": "#181425",
    "gem": "ramp($gemColor, 4)"
  },
  "params": {
    "gemColor": { "type": "color", "value": "#e43b44", "label": "宝石の色" }
  },
  "nodes": {
    "body": {
      "type": "draw.polygon",
      "points": [[8, 2], [13, 6], [11, 13], [5, 13], [3, 6]],
      "ramp": "@gem",
      "profile": "bevel",
      "bevelPx": 2
    },
    "shaded": { "type": "pixel.shade", "in": "body", "light": [-1, -1] },
    "lined":  { "type": "pixel.outline", "in": "shaded", "mode": "selective", "connectivity": 4, "color": "@ink" },
    "shine":  { "type": "pixel.patch", "in": "lined", "pixels": [[6, 5, "#ffffff"], [7, 4, "@gem[3]"]] },
    "out":    { "type": "output.sheet", "in": "shine" }
  }
}
```

| キー | 必須 | 内容 |
|---|---|---|
| `version` | ○ | 形式のバージョン。現在は `1` |
| `description` | | 素材の説明。評価には使わない |
| `canvas` | ○ | 2.2 |
| `palette` | | 2.3。名前付き単色および明暗ランプ |
| `params` | | 2.4。調整用の値（定数） |
| `vars` | | 2.4b。フレームごとに評価される名前付き中間数値式（Phase 1） |
| `nodes` | ○ | 2.5。ノード定義 |
| `layout` | | 2.6。GUI 上のノード位置。CLI は無視する |

### 2.2 canvas

| キー | 既定 | 内容 |
|---|---|---|
| `size` | 必須 | `[幅, 高さ]`（整数 px）。各 `1〜512` |
| `frames` | `1` | フレーム数。`1〜128` の整数 |
| `fps` | `8` | `1〜60` の数値。アニメーション速度のメタデータ（描画結果には影響しない） |
| `loop` | `false` | ループアニメなら `true`。時間の進み方が変わる（4 章） |
| `tile` | `false` | シームレスタイル素材なら `true`。確認シートに 3×3 敷き詰めを出し、境界継ぎ目を検査する |
| `anchor` | `[floor(w/2), h-1]` | 配置基準点 `[x, y]`（ピクセル座標）。キャラは足元中央、アイテムは中心など |
| `allowSemiAlpha` | `false` | `true` にすると `W_SEMI_ALPHA` 警告を抑制する（Phase 1） |

`size` と `frames` の組み合わせで、書き出すスプライトシートの長辺が `4096px` を超える場合はエラー（`E_CANVAS`）。

### 2.3 palette

素材全体で共有する色・明暗ランプの辞書。名前は `[a-z][a-zA-Z0-9_]*`。

```json
{
  "palette": {
    "ink":   "#181425",
    "steel": ["#3a4466", "#5a6988", "#8b9bb4", "#c0cbdc"],
    "gold":  "ramp($accentColor, 4)",
    "dark":  "darken($accentColor, 0.5)"
  }
}
```

- **単色エントリ**: 色文字列（`#rgb` / `#rgba` / `#rrggbb` / `#rrggbbaa`）または色式（`"$name"`、`darken(...)` 等）。ノードからは `"@ink"` で参照する。
- **ランプエントリ**: 2 色以上の色（または色式）の配列（**暗い色 → 明るい色 の昇順**）、またはランプ生成式 `"ramp($color, count)"` / `"ramp($color, count, shadowShift, lightShift)"`。
  - `ramp(baseColor, count)` は `count`（2〜8 の整数）段階の、ドット絵らしい色相シフト付き明暗ランプを自動生成する（影側を青紫へ、ハイライト側を黄方向へ寄せる）。
  - ノードの `ramp` パラメータからは `"@steel"` のように参照する。
  - ノードの `color` パラメータからは `"@steel[0]"`（最暗）〜 `"@steel[3]"`（最明）のようにインデックス参照できる（負数 `-1` は最明、`-2` は上から 2 番目）。
- `palette` の定義内では `$params` と定数色式を使えるが、時間変数（`t` / `frame`）や他の `@palette` の循環参照は使えない。

### 2.4 params

グラフ全体で使う調整値。ノードのパラメータや `palette` から `"$名前"` で参照する。

```json
{
  "params": {
    "bladeLen": { "type": "int", "value": 9, "min": 6, "max": 12, "label": "刃の長さ" },
    "baseColor": { "type": "color", "value": "#5fcde4", "label": "基本色" },
    "seed": 7
  }
}
```

- 短い書き方は値だけを書く（整数は `int`、小数は `number`、`#` 始まりは `color`、2 要素配列は `vec2`、真偽値は `bool`）。
- 長い書き方は `type` と `value` が必須。`min`・`max`・`label` は任意。値が `min`〜`max` 外なら警告（`W_RANGE`）。
- 使える型は `int`、`number`、`bool`、`vec2`、`color`。
- 名前は `[a-z][a-zA-Z0-9_]*`。
- `params` の値は定数であり、アニメーション・式・他パラメータ参照は書けない。

### 2.5 nodes

ノード ID をキー、ノードオブジェクトを値とする辞書。

- ID は `[a-z][a-zA-Z0-9_]*`。役割が分かる名前（`blade`、`body`、`shaded`、`lined` 等）を付ける。
- `type` は必須（8 章）。
- `comment` は任意（意図を書く文字列、評価に使わない）。
- 定義にないキーはエラー（`E_UNKNOWN_KEY`）。
- 省略したパラメータは既定値になる。
- 循環は不可（`E_CYCLE`）。
- 出力ノード（`output.` で始まる型）は 1 つ以上（同じ種類は 1 つまで）。

### 2.6 layout

GUI が書くノード位置。CLI は無視し、未知のノード ID が残っていてもエラーにしない。

---

## 3. 値の書き方

### 3.1 型

| 型 | 書き方 | 例 |
|---|---|---|
| `int` | 整数、式、tween、keys（評価後に `Math.round` で整数化） | `8`、`"$w - 2"`、`{ "keys": [[0, 10], [0.5, 8], [1, 10]] }` |
| `number` | 数値、式、tween、keys | `0.5`、`"$scale * 0.8"` |
| `bool` | 真偽値、または `keys`（ステップ補間） | `true`、`{ "keys": [[0, true], [0.5, false]] }` |
| `vec2` | `[x, y]`（各要素に式可）、tween、keys | `[8, 12]`、`["8 + round(sin(t * TAU) * 2)", 10]` |
| `color` | `#rgb` / `#rgba` / `#rrggbb` / `#rrggbbaa`、`@name`、`@ramp[i]`、`$param`、色式、`"transparent"` | `"#e43b44"`、`"@ink"`、`"@steel[3]"`、`"darken($baseColor, 0.4)"` |
| `ramp` | `@rampName`、色/色式の配列（2 色以上）、`"ramp(...)"`、または `""`（ランプなし） | `"@steel"`、`["#222034", "#5b6ee1", "#cbdbfc"]` |
| `enum` | 選択肢文字列 | `"selective"` |
| `points` | 頂点 `[x, y]` の配列（3 点以上、各座標に数値・式可） | `[[8, 2], [13, 6], [8, 13], [3, 6]]` |
| `gridRows` | 等幅文字列の配列（1 行以上、各行同じ文字数） | `["..oo..", ".o##o.", "..oo.."]` |
| `legend` | 1 文字キー → 色または `@ramp` / `@ramp[i]` の辞書（`.` と半角空白は既定で透明） | `{ "o": "@ink", "#": "@slime", "w": "#ffffff" }` |
| `pixels` | `[x, y, color]` の配列（`color` に `null` または `"transparent"` で消去。`x`/`y` に式可） | `[[6, 5, "#ffffff"], [7, 4, "@gem[3]"]]` |
| `layers` | ノード ID 文字列、または `{ "in": "id", "mode"?: ..., "offset"?: [dx, dy] }` の配列 | `["body", "eyes", { "in": "notch", "mode": "subtract" }]` |
| `image` | 接続元ノード ID の文字列 | `"shaded"` |

### 3.2 パラメータ参照とパレット参照

- `$名前`: `params` の値を参照する。数値・整数・vec2 要素・色・式のどこでも使える。
- `@名前`: `palette` の単色またはランプを参照する。
- `@名前[i]`: `palette` のランプから `i` 番目の色を取り出す（`0` が最暗、`-1` が最明）。範囲外はエラー（`E_PALETTE`）。

### 3.3 アニメーション（tween / keys）

`int`、`number`、`vec2`、`color` のアニメーション可能パラメータには、定数の代わりに `tween` または `keys` を書ける（`bool` は `keys` 可）。

- **tween**: `{ "from": A, "to": B, "ease"?: "linear", "start"?: 0, "end"?: 1 }`
- **keys**: `{ "keys": [[時刻, 値, ease?], ...] }`（時刻は `0〜1` の昇順、2 点以上。`int` は補間後に四捨五入、`step` イージングでフレーム単位の離散切替ができる）
- **イージング**: `linear`、`step`、`inQuad`、`outQuad`、`inOutQuad`、`inCubic`、`outCubic`、`inOutCubic`

### 3.4 数値式

数値・整数を書く場所に文字列として書ける。

- 変数: `t`（正規化時刻 `0..1`）、`frame`（整数フレーム番号 `0..frames-1`）、`frames`（総フレーム数）、`w`（キャンバス幅）、`h`（キャンバス高さ）、`$param`
- 定数: `PI`、`TAU`
- 演算子: `+`、`-`、`*`、`/`、`%`、単項 `-`、括弧 `(...)`
- 関数: `floor`、`ceil`、`round`、`abs`、`sign`、`min`、`max`、`clamp`、`sin`、`cos`、`fract`、`mod`、`lerp`、`step`、`pingpong`、`hash`（決定的ハッシュ `hash(a)` / `hash(a, b)` → `0..1`）

### 3.5 色式とランプ生成式

色を書く場所に次の式を書ける:

- `darken(c, amount)` / `lighten(c, amount)`（`amount`: `0..1`）
- `hue(c, deg)`（色相回転、度数）
- `saturate(c, factor)`（彩度倍率、`0..3`）
- `mix(c1, c2, ratio)`（線形補間）
- `alpha(c, a)`（アルファ設定 `0..1`）

ランプを書く場所（`palette` または `ramp` パラメータ）に次を書ける:

- `ramp(baseColor, count)` — `count`（`2..8` の整数）段階の色相シフト付き明暗ランプを自動生成する。
- `ramp(baseColor, count, shadowHueDeg, lightHueDeg)` — 影・明部の色相シフト角度（度）を明示指定する。

---

## 4. 時間

フレーム `frame`（`0 .. frames - 1`）に対する正規化時刻 `t`:

- `frames === 1`: `t = 0`
- `loop === false` かつ `frames > 1`: `t = frame / (frames - 1)`（先頭 `0.0`、末尾 `1.0`）
- `loop === true` かつ `frames > 1`: `t = frame / frames`（末尾の次が `1.0 = 0.0` に戻る）

---

## 5. 座標、ピクセル規律、高さ＆ランプの仕組み

- **座標系**: 原点 `[0, 0]` が左上。右が `+x`（`0 .. w - 1`）、下が `+y`（`0 .. h - 1`）。
- **整数グリッド**: すべての `draw.*` はアンチエイリアスなしの整数ピクセルとして描画される。`draw.rect` と `draw.ellipse` は左上 `(x, y)` とサイズ `(w, h)` で指定するため、偶数幅（例: `w: 10, h: 8`）の円・楕円も中央揃えで崩れず描ける。
- **ランプと `pixel.shade` のルール（重要）**:
  - `draw.*` / `pattern.*` で **`ramp` を指定して描いた画素** は、そのランプ ID と疑似高さ（`profile`: `flat` / `dome` / `bevel` / `ridge` / `cylinderH` / `cylinderV`）を保持する。
  - 逆に **`color` だけを指定して描いた画素**（例: `draw.grid` の目や白ハイライト）はランプ ID を持たない（`0`）。
  - 後段の **`pixel.shade`** は、**ランプ ID を持つ画素だけ** に統一光源の陰影を適用してランプ内の色（`0 .. len-1`）へ割り当て、**ランプ ID のない画素（明示色）はそのまま保護する**。
  - これにより、「体・頭・剣を別ノードで `ramp`＋`profile` 付きで描き、目やハイライトを `color` 指定で重ねて `composite.layers` でまとめ、最後に 1 回 `pixel.shade` → `pixel.outline` を通す」だけで、全体で光源が揃い、かつ目が潰れないドット絵が作れる。

---

## 6. 評価と決定性

- `Math.random`、`Date`、`performance.now` は一切使わない（決定）。
- 乱数は 32 ビット整数ハッシュ（`hashInt(seed, x, y, salt)`）のみで生成する。
- 全ノードは純粋関数として `PixelBuffer` を新しく返却し、入力バッファを破壊しない。
- 同じグラフファイルを 2 回描画した結果（PNG、JSON、確認シート、統計）は、OS・CPU を問わず 1 バイトも変わらない。

---

## 7. ノード定義

ノード定義は `packages/core/src/nodes/<category>/<name>.ts` に 1 ノード 1 ファイルで置き、`packages/core/src/nodes/registry.ts` に登録する（決定）。

各ノード定義は次を持つ:

- `type`: `"<category>.<name>"`
- `summary`: 1〜2 文の日本語要約（いつ使うか、どう効くか）
- `inputs`: 入力ポート定義（`image` 参照、`optional` フラグ、`doc`）
- `params`: パラメータ定義（型、既定値、`min`/`max`/`hardMin`/`hardMax`、選択肢、`animatable`、`doc`）
- `example`: `pxgraph nodes <type>` に表示する実用的な使用例
- `execute(ctx)`: `PixelBuffer` を生成して返す純粋実行関数

検証、`pxgraph nodes`、`docs/NODES.md`、将来の GUI インスペクタはすべてこの定義から生成する（設計の柱 4）。

---

## 8. ノードカタログ

### 8.1 Phase 0 ノード（14 種）

| カテゴリ | 型 | 役割 |
|---|---|---|
| `draw` | `draw.rect` | 整数矩形（角丸 `radius`・枠線 `stroke`・高さ `profile`・`wrap` 対応） |
| `draw` | `draw.ellipse` | バウンディングボックス `[x, y, w, h]` 指定の中点楕円/円（偶数サイズ対応・`hollow`・`profile`・`wrap`） |
| `draw` | `draw.line` | Bresenham 1px 線分または丸端カプセル線（`from`, `to`, `width`, `profile`, `wrap`） |
| `draw` | `draw.polygon` | 整数スキャンライン塗りつぶし多角形（`points`, `profile`, `wrap`） |
| `draw` | `draw.grid` | 局所 ASCII/1文字キー文字列グリッド（目・紋章・細部スタンプ、`x`, `y`, `rows`, `legend`, `profile`, `wrap`） |
| `pattern` | `pattern.noise` | 決定的・シームレス対応ドットノイズ（`scale`, `density`, `mode`, `ramp`, `seed`, `tile`） |
| `pattern` | `pattern.brick` | シームレス対応レンガ・石積みパターン（`brickW`, `brickH`, `mortar`, `stagger`, `bevel`, `jitter`, `ramp`, `mortarColor`, `seed`） |
| `xform` | `xform.transform` | 整数移動 `offset`・左右/上下反転・90 度回転・整数/ニアレスト拡大縮小（`scaleX`, `scaleY`, `pivot`）・シームレスラップ `wrap` |
| `xform` | `xform.mirror` | 左右・上下対称合成（`axis`: `x`/`y`/`both`、`side`: `left`/`right`/`top`/`bottom`、`center`） |
| `pixel` | `pixel.shade` | 疑似高さ＋シルエット法線＋統一光源＋ランプ陰影（`light`, `ambient`, `strength`, `dither`: `none`/`bayer2`/`bayer4`, `castShadow`, `ramp`） |
| `pixel` | `pixel.outline` | 4 近傍/8 近傍 1px アウトライン（`mode`: `solid`/`selective`/`darken`、`connectivity`: `4`/`8`、`placement`: `outside`/`inside`、`color`、`cleanDoubles`） |
| `pixel` | `pixel.patch` | 最終 1px 座標オーバーライド（`pixels`: `[[x, y, color], ...]`、`perFrame` マップ対応） |
| `composite` | `composite.layers` | 複数レイヤー合成（`layers`: 文字列または `{ in, mode, offset }`。`mode`: `normal`/`subtract`/`mask`/`replace`） |
| `output` | `output.sheet` | PNG / スプライトシート出力（`in`, `columns`, `paddingPx`, `scale`） |

### 8.2 Phase 1 ノード（追加 18 種・計 32 種）

全 32 ノードの詳細パラメータ仕様は `pnpm docs:nodes` で生成する `docs/NODES.md` を正とする。

| カテゴリ | 型 | 役割 |
|---|---|---|
| `draw` | `draw.bezier` | 2 次ベジェ曲線（1px / 太さ・先細り対応） |
| `draw` | `draw.capsule` | 始点/終点半径付き丸端テーパーカプセル（手足・幹・棍棒） |
| `draw` | `draw.floodFill` | 指定座標からの 4 近傍塗りつぶし（ドーム高さ付与可） |
| `pattern` | `pattern.checker` | 市松・ダイヤ・横/縦/斜めストライプ |
| `pattern` | `pattern.wood` | シームレス木目・板張り模様 |
| `pattern` | `pattern.foliage` | シームレス草束（`tuft`）・葉クラスター（`canopy`） |
| `image` | `image.load` | 既存ドット絵 PNG / スプライトシート読み込み（`cellCols`/`cellRows`/`cell`/`quantizeRamp`） |
| `xform` | `xform.rotsprite` | Scale2x 多段拡大＋任意角回転＋クリーン縮小（RotSprite） |
| `xform` | `xform.squash` | 体積保存スクワッシュ＆ストレッチ |
| `xform` | `xform.tile` | 任意周期・互い違い配置でのタイル反復 |
| `pixel` | `pixel.dither` | Bayer 2×2 / 4×4 / 市松ディザ量子化 |
| `pixel` | `pixel.aa` | コーナー限定ドット絵アンチエイリアス（パレットスナップ対応） |
| `pixel` | `pixel.inline` | 光源側 1px 内側ハイライトリム |
| `pixel` | `pixel.cleanup` | 孤立ドット・外周 L 字二重角の自動整理 |
| `pixel` | `pixel.dropShadow` | 足元接地楕円影（浮上自動縮小）・オフセット落ち影（`FLAG_SHADOW` 付与） |
| `pixel` | `pixel.paletteSwap` | 色マップ置換・ランプ塗り替え・色相/彩度・被弾白フラッシュ |
| `output` | `output.gif` | 外部依存ゼロの決定的アニメーション GIF89a 出力 |
| `output` | `output.sequence` | 1 フレーム 1 枚の連番 PNG 出力 |

---

## 9. CPU 整数グリッドレンダラ

`PixelBuffer` の内部構造（純粋 TypeScript・`packages/core/src/render/buffer.ts`）:

- `width: number`、`height: number`
- `rgba: Uint8Array`（`width * height * 4`、ストレートアルファ 8 ビット RGBA）
- `rampId: Uint16Array`（`width * height`、`0` = ランプなし、`1..N` = 解決済みランプ表の 1 始まりインデックス）
- `heightMap: Uint8Array`（`width * height`、`0..255` の表面高さ。`pixel.shade` で法線勾配を計算する）
- `layerId: Uint16Array`（`width * height`、合成時のパーツ識別 ID。`castShadow` やパーツ境界判定に利用）

レンダリング手順:

1. `compileGraph` で検証・トポロジカルソート・ランプ表構築を 1 回行う。
2. 各フレーム `frame = 0 .. frames - 1` について、評価順に従い全ノードのパラメータを解決し、`execute(ctx)` を実行して `PixelBuffer` を得る。
3. 出力ノード（`output.sheet`）が全フレームをスプライトシート `PixelBuffer` へ並べ、PNG エンコードとメタ JSON を生成する。

---

## 10. CLI

コマンド名は `pxgraph`（リポジトリ内では `pnpm pxgraph <command>`）。

### 10.1 エラー・警告の表示形式

すべてのエラー・警告は次の 4 点を必ず出力する（決定）:

```text
ERROR [E_UNKNOWN_KEY] nodes.blade: 不明なパラメータ "len" があります。
  直し方: "length" の打ち間違いですか？使えるキー: from, to, width, color, ramp, tone, profile, height, wrap, comment
```

### 10.2 `pxgraph validate <file>`

グラフを構文・型・範囲・参照検証する。エラーがあれば終了コード 1、警告のみまたは問題なければ終了コード 0。

### 10.3 `pxgraph nodes [type...]`

- 引数なし: 全ノードのカテゴリ別一覧と 1 行要約。
- 型名を 1 つ以上指定: 各ノードの入力、パラメータ（型・既定値・範囲・説明）、使用例を表示。共通の書き方注記は末尾に 1 回だけ出す。
- `--all`: 全ノードの詳細。
- `--markdown`: `docs/NODES.md` 用の Markdown を出力。

### 10.4 `pxgraph render <file>`

オプション:

- `--out <dir>`: 出力先フォルダ（既定: `out/<ファイル名ベース>/`）
- `--node <id>`: 途中のノードの出力だけを確認シートとして描く（複数指定可。成果物シートは書き出さない）
- `--set <name>=<value>`: `params` を一時的に上書きして描く（ファイルは変更しない。複数指定可。成果物シートは書き出さない）
- `--grid-frame <n>`: 複数フレーム時に座標グリッド拡大する対象フレーム番号（既定: `0`）
- `--show-anchor`: 拡大パネルに `canvas.anchor` の十字印を重ねる
- `--strict`: 描画警告が 1 件でもあれば終了コード 1

---

## 11. 出力ファイル・確認シート・診断警告

### 11.1 出力ファイル（`out/<name>/`）

- `<name>.sheet.png`: 成果物 PNG（1 フレームなら単体画像、複数フレームならスプライトシート）
- `<name>.sheet.json`: メタデータ（`size`, `frames`, `fps`, `loop`, `tile`, `anchor`, `scale`, `rects`, `palette`）
- `<name>.contact.png`: 暗背景の多面確認シート PNG（**AI が必ず画像確認する対象**）
- `<name>.contact.light.png`: 明背景の多面確認シート PNG
- `<name>.stats.json`: フレーム別統計・使用色一覧・診断警告の JSON

### 11.2 確認シートのレイアウト

外部フォントに依存しない内蔵ビットマップフォント（3×5 / 5×7）でラベル・フレーム番号・座標ルーラーを描く。

- **単フレーム・通常素材 (`frames === 1, tile === false`)**:
  1. `1x`（実寸）
  2. `Nx`（高倍率ニアレスト拡大、グリッドなし。16px→8x、24px→6x、32px→4x 等）
  3. `GRID`（座標グリッド＋ 4px ごとの X/Y 目盛り付き高倍率拡大）
  4. `SILHOUETTE`（単色塗りつぶしシルエット）
- **単フレーム・タイル素材 (`frames === 1, tile === true`)**:
  1. `1x`（単体実寸）
  2. `Nx`（単体高倍率拡大）
  3. `3x3 TILE`（3×3 シームレス敷き詰め拡大）
  4. `GRID`（単体座標グリッド付き拡大）
- **複数フレーム素材 (`frames > 1`)**:
  1. 上段: 全フレーム高倍率拡大（左上にフレーム番号）
  2. 中段: 全フレームシルエット
  3. 下段: `1x` 全フレーム並び ＋ `GRID (F<n>)` 指定フレームの座標グリッド拡大（タイル時は `3x3 TILE` も併記）

### 11.3 統計とドット絵診断警告

| 統計 / 警告コード | 意味 |
|---|---|
| `opaque` / `coverage` | 不透明（`a > 0`）画素数と全体比 |
| `colors` | 使用している固有不透明色数 |
| `bbox` | 描画範囲 `x0,y0-x1,y1`（終端排他） |
| `W_EMPTY` | 不透明画素が 0（何も描かれていない） |
| `W_CLIPPED` | `tile: false` で、キャンバス最外周 1px に絵が触れて端切れの恐れがある（意図したフルブリード時は参考情報） |
| `W_SEMI_ALPHA` | `1 <= a <= 254` の半透明画素が存在する（件数と先頭座標を表示） |
| `W_ORPHAN_PIXEL` | 周囲 8 近傍に不透明画素が 0 個の孤立 1px ドットが存在する（座標一覧を表示） |
| `W_DOUBLE_OUTLINE` | 外周輪郭に 2×2 の L 字だぶつき（二重線）候補が多数存在する（座標例を表示） |
| `W_TILE_SEAM` | `tile: true` で、左右端または上下端の境界色差が内部平均色差を大きく上回る（継ぎ目が目立つ） |
| `W_LOOP_SEAM` | `loop: true` かつ複数フレームで、最終→先頭フレームの変化量が隣り合うフレームの変化量を大きく上回る |

---

## 12. 検証コード

| コード | 重大度 | 内容 |
|---|---|---|
| `E_PARSE` | error | JSON 構文誤り（コメント、末尾カンマ、単一引用符、キー重複含む） |
| `E_SCHEMA` | error | 必須キー欠落、ルート型不正、バージョン不一致 |
| `E_CANVAS` | error | `canvas` のサイズ・フレーム数・fps・シート上限不正 |
| `E_PALETTE` | error | パレット定義・参照・ランプインデックス不正 |
| `E_PARAM` | error | `params` 定義不正、型不一致、未定義 `$param` 参照 |
| `E_EXPR` | error | 数値式・色式・ランプ式の構文または評価エラー |
| `E_NODE_TYPE` | error | 未知のノード `type`（近い候補を提示） |
| `E_UNKNOWN_KEY` | error | ノードまたはトップレベルの未知キー（近い候補または一覧を提示） |
| `E_TYPE` | error | パラメータ・入力の型不正、範囲外（`hardMin`/`hardMax`） |
| `E_REF` | error | 存在しないノード ID への接続 |
| `E_CYCLE` | error | ノード間の循環参照 |
| `E_OUTPUT` | error | 出力ノードがない、または同種出力ノードの重複 |
| `W_RANGE` | warning | 推奨範囲（`min`/`max`）外の値 |
| `W_PARAM_RANGE` | warning | `params` を `min`/`max` の端にしたときにエラーが起きる |
| `W_UNUSED_PARAM` | warning | どこからも参照されていない `params` |
| `W_UNUSED_PALETTE` | warning | どこからも参照されていない `palette` エントリ |
| `W_UNREACHABLE` | warning | 出力ノードへつながっていないノード |

---

## 13. テスト

- 単体テスト（Vitest）: JSON パーサ、式・色式・ランプ生成、検証（全エラー・警告コード）、各ノード描画、ドット絵診断。
- 決定性テスト: `examples/` の全グラフを 2 回描画し、`sheet.png`・`sheet.json`・`contact.png`・`contact.light.png` がバイト単位で一致することを確認する。
- 基準画像回帰テスト: `examples/` の全グラフの描画結果と `examples/expected/<name>.sheet.png` が完全一致（0 バイト差）することを確認する（`UPDATE_EXPECTED=1 pnpm test` で基準画像を更新）。
- 全ノード網羅テスト: 登録されているすべてのノード型が `examples/` のいずれかのグラフで使用されていることを確認する。

---

## 14. GUI エディタ（Phase 2）

### 14.1 構成と安全性

- コマンド: `pxgraph editor <file|dir> [--port <n>] [--no-open]`
- ローカルサーバー（`packages/cli/src/editor/server.ts`）は `127.0.0.1` のみにバインドし、`Host` / `Origin` 検査と厳格な `Content-Security-Policy`（外部 URL 通信ゼロ）を強制する。
- フォント（IBM Plex Sans JP / IBM Plex Mono、SIL Open Font License 1.1）は未改変の `.woff2` と `IBMPlex-LICENSE.txt` をバンドルに同梱し、ローカルサーバーからのみ配信する。
- 編集コア（`packages/core/src/edit/`）は DOM・Node 非依存の純粋 `text -> text` CST 最小差分パッチャーとして実装し、未編集行を 1 バイトも変えずに `*.px.json` へアトミック書き戻しを行う。
- 外部（AI の CLI 操作等）によるファイル変更は `fs.watch`＋500ms ポーリングから SSE（`/api/events`）で通知され、3 秒以内（通常 1 秒未満）に GUI へ自動反映・変更箇所通知を行う。
- 画面は Aizome デザインシステム（暗テーマ既定・明テーマ切替）を採用し、**調整画面**（拡大プレビュー・1x 実寸・グリッド・シルエット・3×3 タイル・オニオンスキン・再生・`params`/`palette`/`canvas` 編集・拡大プレビュー上の軽量 1px タッチアップ → 末尾 `pixel.patch` への CST 書き戻し）と **グラフ画面**（React Flow・全ノードのライブドットサムネイル・配線・ノード定義自動生成インスペクタ）を切り替えて使う。

---

## 15. 表現力・量産機能（Phase 3）

- **部品化（`parts`）**: グラフ内 `parts.<name>` にサブグラフを定義し、`type: "part.<name>"` で再利用する（展開後のノード ID は `<instance>.<inner>`。入れ子・内部 `output.*` は `E_PART`）。共通部品ライブラリ `skills/pxgraph/parts/common.px.json` から `pxgraph part list` / `pxgraph part import` で CST 最小差分取り込みが可能。
- **マルチクリップ（`clips`）**: `clips.<name>` に `frames`・`fps`・`loop`・`anchor`・`params` を定義し、`render --clip <name>` および `--all-clips`（統合シート `<name>.clips.sheet.png`・`*.clips.sheet.json`・一覧確認シート）で一括書き出しする。
- **バリアント（`variants`）＆スウィープ**: `variants.<name>` のパラメータ組を `--variant <name>` / `--all-variants` で書き出し、`--sweep <param>=v1,v2,...` で 1 軸比較シートを生成する。優先順位は `--set` > `--variant` > `--clip` > `params` 既定値。
- **オートタイル＆9-slice**: `pattern.autotile`（16 枚 4 方向 `bitmask16`・47 枚 8 方向ブロブ `blob47`・単体 `single`）および `draw.nineSlice`（角スタイル `square`/`chamfer`/`round`/`ornate`・ベベル `raised`/`inset`/`flat`）を追加。
- **2D 法線マップ同期出力**: `output.sheet` / `output.sequence` に `normal: true`・`normalStrength` を指定すると、`PixelBuffer.heightMap` から 3×3 Sobel 勾配でタンジェント空間法線マップ（`+X` 右・`+Y` 上・`+Z` 手前）を生成し、`*.normal.png` および確認シートを同時書き出しする。
- **品質・量産 CLI**: `pxgraph score`（0〜100 点・S〜D ランク）、`pxgraph analyze`（PNG 解析＋推奨パレット）、`pxgraph recolor`（定番パレット集・HSL 調整の CST 書き換え）、`pxgraph fix`（孤立/二重線への `pixel.cleanup` 自動挿入・未使用定義整理）、`pxgraph audit`（フォルダ一括監査）。

---

## 16. ゲーム連携・メガアトラス・プリセット集（Phase 4）

- **エンジン別書き出し（`render --format <fmt[,fmt...]>`）**:
  - `sheet`: 標準 `<name>.sheet.png` + `<name>.sheet.json`（`clips` / `autotile` / `nineSlice` メタ付き）
  - `texturepacker`: Phaser `load.atlas` / PixiJS `Assets.load` 互換の `<name>.atlas.json`（`frames`, `animations`, `meta.normal_map`）
  - `godot`: Godot 4 `SpriteFrames` (`<name>.tres`。`texture_filter = 1`・法線あり時は `CanvasTexture` でペアリング、`project.godot` 自動検出による `res://` 解決) ＋ タイル／オートタイル時は `TileSet` (`<name>.tileset.tres`。`bitmask16` / `blob47` の全 `terrains_peering_bit/*` とアニメタイル設定を出力)
  - `aseprite`: Aseprite JSON (`<name>.aseprite.json`。`meta.frameTags`・9-slice `meta.slices`・法線参照を出力)
- **マニフェスト & 型付きカタログ生成**: `--manifest <file>`（全アセット統合 JSON）および `--codegen ts|gd`（TypeScript `PX_CATALOG` / GDScript `class_name PxCatalog`）。すべて時刻・乱数を含まず完全決定的。
- **メガアトラスパッキング（`pxgraph pack`）**: 複数グラフを 1 枚の決定的シェルフパッキング画像へ統合。`--dedupe` による SHA-256 同一フレーム重複排除、法線マップ同期アトラス（`<atlas>.normal.png`）、`--padding`、`--pot`、`--max-size`、`--all-clips`、`--all-variants` に対応。
- **プロジェクト一括ビルド & 監視（`pxgraph build [pxgraph.config.json]` / `render --watch`）**: `version: 1` の `pxgraph.config.json` に複数の `export` / `pack` ターゲットを定義し一括生成。`--watch` でファイル変更（`*.px.json` / `*.png`）を検知して自動再生成する。
- **自己完結 HTML ギャラリー（`pxgraph preview`）**: 外部通信ゼロ（`default-src 'none'; img-src data:`）の単一 HTML を生成。全素材の検索・背景切替（暗/明/市松）・クリップ切替・法線表示・品質スコア表示に加え、インタラクティブな 12×8 **タイル確認**（47 枚／16 枚オートタイル自動連結ペイント）を備える。
- **プリセット集（`samples/` + `pxgraph presets`）**: `item` / `char` / `tile` / `ui` の 4 カテゴリ 14 素材を `samples/` に整備し、`skills/pxgraph/presets/` へ同期。`pxgraph presets list` / `copy` で即座に流用できる。
- **オートタイルセル境界クランプ（`PixelBuffer.cellSize`）**: `pattern.autotile`（`bitmask16` / `blob47`）出力バッファへ `cellSize = tileSize` を付与し、`pixel.shade` および `generateNormalMap` の近傍サンプリングをセル境界でクランプすることで、ゲーム内で隣接タイルを敷き詰めた際の境界にじみ（格子状の明暗線）を完全に防ぐ。

---

## 17. 表現力向上：質感・ライティング・有機造形（Phase 5）

- **`pixel.shade` のマテリアル＆立体感強化**:
  - `material`（`matte` / `metal` / `gem` / `cloth`）による材質別反射モデル（金属ハイライト帯＋反射・宝石鏡面＆透過コースティクス・布ラップ拡散）。
  - **Pixel AO（`ao`, `aoRadius`）**: `heightMap` の凹みおよび `layerId` 接合部を自動暗化。
  - **リムライト（`rimStrength`, `rimLight`, `rimColor`, `rimSnapToPalette`, `rimSilhouetteOnly`）**: 外周シルエットの逆光エッジに環境光/魔法光を入れ、パレットスナップで色数膨張を防ぐ。
  - **スペキュラ（`specular`, `specularPower`）**: 任意の材質への追加ハイライト。
- **新ノード 8 種（全 42 種）**:
  - `pixel.glow`（`dither` / `banded` / `soft` 発光ハロー、`mask` 部分発光、`surfaceTint`＋`snapToPalette`、`cleanOrphans` により半透明ゼロ・孤立ゼロのドット発光）
  - `draw.gradient`（`linear` / `radial` / `diamond`＋Bayer/市松ディザのパレットグラデーション）
  - `draw.path`（Catmull-Rom スプライン閉曲線塗りつぶし［内側距離場による凹形状ドーム対応］＆テーパー付き有機ストローク）
  - `draw.metaball`（距離場融合による有機シルエット＆連続 3D 表面高さ生成）
  - `draw.arc`（両端テーパー付き円弧・楕円弧・三日月・扇形）
  - `draw.tree`（32×32〜64×64 プロシージャル樹木・根張り・樹皮筋・多層葉クラスター）
  - `pattern.stone`（シームレス対応ボロノイ自然岩・石畳・石別 `layerId` による AO 対応）
  - `pattern.weave`（`linen` / `chainmail` / `scales` / `shingles` / `diagonal` の 5 種質感・`heightAdd` バンプ兼用）
- **確認シート＆診断 v2**:
  - `render --show-value`: 確認シートへ知覚明度グレースケール（`VALUE`）パネルを追加。
  - `FrameStats` へ `jaggies` / `valueContrast` / `bandingRatio` を追加し、`pxgraph score` v2 で明度グループ・ジャギー・ピローシェーディングの改善ヒントを提示。

---

## 18. 動き・揺れ・ピクセル VFX・親子リグ（Phase 6）

- **時間軸マルチフレーム参照（`ctx.inputAtFrame(name, frameOffset, wrapLoop?)`）**:
  - レンダラはノードのトポロジカル評価順に沿って全フレームをキャッシュ評価し、時間軸参照ノード（`vfx.afterimage` 等）が任意の上流ノードの過去／未来フレームを安全に参照できる。GUI エディタの単フレーム全ノード評価（`renderFrameAllNodes`）も同一の時間軸参照を解決し、CLI と 0 バイト一致する。
- **簡易親子ボーンリグ（トップレベル `rig`）**:
  - トップレベル `rig` に `{ "<bone>": { "parent"?: "<parentBone>", "offset": [dxExpr, dyExpr] } }` を定義する。未知の親ボーン／未知の `bone` 参照は `E_RIG`、ボーン循環参照は `E_CYCLE` でコンパイル時検出する。
  - 各フレームでルートからトポロジカルに累積オフセットを評価し、`rig_<bone>_x` / `rig_<bone>_y` 変数（`vars` / ノード式から `$rig_handR_x` 等で参照可能。未使用でも `W_UNUSED_PARAM` を出さない）を自動注入する。
  - `composite.layers` の各エントリに `"bone": "<boneName>"` を指定すると、そのボーンの累積オフセットを自動加算して合成できる。
- **新ノード 6 種（全 48 種）**:
  - `xform.wave`: アンカー固定（`top` / `bottom` / `left` / `right` / `none`）と `falloff` による位相遅れのシームレスループ揺れ（マント・旗・髪・草）。`rampId` / `heightMap` を保持し下流 `pixel.shade` と連携する。
  - `xform.subpixel`: 1px 未満の端数移動（`dx` / `dy`）をエッジ画素のランプ 1 段シフトへ変換し、半透明ゼロ・パレット厳守でドット絵の微振動・呼吸表現を行う。
  - `vfx.smear`: `mode: "arc"`（支点回りの円弧斬撃スミア）および `mode: "linear"`（直線ダッシュスミア）。Bayer ディザ尾部消散と `cleanOrphans` により半透明ゼロ・孤立ゼロ。
  - `vfx.afterimage`: `inputAtFrame` を用いたマルチフレーム残像。`dither` / `solid` / `alpha`、`offsetPerStep`、`wrapLoop`（`auto` / `true` / `false`）を備え、残像トーンは主役を食わない落ち着いた中明度帯（0.10..0.55）へ自動配置する。
  - `vfx.flame`: 周期三角関数のみで炎の舌・上昇うねり・2px 火の粉を計算する完全シームレスループ炎。
  - `vfx.particles`: 6 プリセット（`burst` / `rise` / `rain` / `snow` / `orbit` / `sparkle`）× 5 形状（`dot` / `plus` / `diamond` / `streak` / `puff`）の完全決定的パーティクル。`loop: "auto" | "true" | "false"` と `outlineColor` に対応。
- **GUI エディタ対応**: グラフ画面のノードカテゴリへ `エフェクト (vfx)`（`#ff6b35`）を追加。

---

## 19. 世界観・環境・アートディレクション（Phase 7）

- **崖付き・2 地形ブレンドオートタイル（`pattern.autotile` 強化）**:
  - `cliffHeight`（南側露出辺の崖・地層・垂れ草オーバーハング影）、`cliffRamp` / `cliffColor`、`blendMode: "none" | "dither" | "shore"`、`underRamp` / `underColor`、`foamColor` を追加。既定値（`cliffHeight: 0, blendMode: "none"`）では既存オートタイルと 0 バイト一致する。
- **新ノード 4 種（全 52 種）**:
  - `draw.isoBox`: 純粋 2:1 アイソメトリック（`u = (2*(dy+0.5)+(dx+0.5))/4`, `v = (2*(dy+0.5)-(dx+0.5))/4`）のジャギーゼロ 3D ブロック・建築。天面・左壁・右壁別ランプ、垂れ草/屋根リップ（`topLip`）、稜線強調（`innerEdge`）、面別 `layerId`＋高さマップで `pixel.shade`・2D 法線マップと連動。
  - `pattern.isoTile`: 2:1 アイソメ地面ダイヤタイル（`mode: "single" | "grid"`、床スラブ厚み `thickness`、`flat`/`checker`/`stone`/`grass` スタイル）。
  - `draw.text`: 内蔵ビットマップフォント（`3x5` / `5x7` / `8x8`）による外部フォント不要・完全決定的なピクセル文字描画。`scale`、`align`、ランプ縦グラデ、1px 縁取り、ドロップ影、波打ちアニメ（`waveAmp`/`waveFreq`）に対応。
  - `pixel.look`: 時代別・ハード別アートディレクションルック変換（`none` / `fc` / `gb` / `snes` / `hd2d` / `pico8` / `sweetie16`）。CLI の `--look <preset>`・`--all-looks`（5 時代比較シート）とも同一アルゴリズムを共有する。
- **プロジェクト共通スタイル（`pxgraph.style.json` / トップレベル `style`）**:
  - 複数グラフからマスターパレット（`palette`）、共通 `params`、ノード別既定値（`defaults.shade` / `defaults.outline`）、既定 `look` を参照できる。グラフ固有の定義が常に優先し、スタイル由来の未使用色・パラメータでは誤警告を出さない。欠損・不正時は `E_STYLE`。`pxgraph presets copy` は参照スタイルも自動同伴コピーする。
- **視差スクロール多層背景（トップレベル `parallax`）**:
  - `parallax: [{ "node": "<id>", "name"?: "...", "speed": 0.25 }, ...]` を定義すると（未知ノードは `E_PARALLAX`）、`pxgraph render` が各層 PNG（`layers/00_*.png`）、`<name>.parallax.json`、および層一覧確認シート（`<name>.parallax.contact.png`）を同時出力する。
- **`pxgraph preview` 強化**:
  - ギャラリー画面に **リアルタイム 2D 法線ライトのプレビュー**（`2Dライト` トグル＋マウス追従／自動旋回トーチ光源のタンジェント法線ライティング）を追加。
  - パララックス対応素材を整数ドット拡大で無限スクロール・ドラッグ操作・速度調整・層別 ON/OFF できる **パララックス実演タブ** を追加。

---

## 20. AI ファースト次世代体験＆GUI 協業強化（Phase 8）

- **ネイティブ Stdio JSON-RPC 2.0 MCP サーバー（`pxgraph mcp`）**:
  - 外部依存ゼロの純粋 TS MCP サーバー。改行区切り JSON-RPC（MCP 2024-11-05 標準 stdio）および `Content-Length` ヘッダ形式の両方を自動判別する。
  - **7 ツール**: `px_nodes` / `px_validate` / `px_render`（確認シート暗/明 PNG を base64 インライン画像＋構造化 JSON 診断・品質スコアで一括返却）/ `px_score` / `px_set`（CST 最小差分＋再検証付き保存）/ `px_diff`（差分シート PNG インライン返却）/ `px_check_world`（1:1 スケール比較シート PNG＋一貫性レポート JSON 返却）。
  - **3 リソース**: `pxgraph://skill`（`SKILL.md`）、`pxgraph://format`（`format.md`）、`pxgraph://nodes`（全 52 ノードカタログ自動生成）。
- **プロジェクト横断世界観チェッカー＆1:1 スケール比較シート（`pxgraph check-world <dir>`）**:
  - フォルダ配下の全 `*.px.json` をコンパイル・描画・解析し、最頻光源方向からの逸脱（`W_WORLD_LIGHT`）、輪郭方針の差異（`W_WORLD_OUTLINE`）、共有スタイル `pxgraph.style.json` 準拠率低下（`W_WORLD_PALETTE`）を報告する。
  - 全素材をカテゴリ行（`CHAR` / `PROP` / `ITEM` / `VFX` / `UI` / `TILE` / `BG`）ごとに **共通 3x 実寸比・共通接地ライン** で横並べした `world-lineup.contact.png`（暗/明）と `world-report.json` を出力する（大型オートタイルシートは一覧性維持のため `1X`/`2X` 明記）。`--strict` で警告時終了コード 1。
- **既存アセット逆取り込み（`pxgraph trace <png>` / `pxgraph import-aseprite <file.aseprite>`）**:
  - `pxgraph trace`: 単体 PNG または横並びスプライトストリップ（`--frames N`）を知覚輝度順パレット＋編集可能な `draw.grid` グラフへ決定的逆変換する（既定 48 色以内は 1 ピクセル誤差ゼロの可逆変換）。
  - `pxgraph import-aseprite`: 純粋 TS バイナリパーサ（ヘッダ・Layer `0x2004`・Cel `0x2005`［raw / linked / zlib 圧縮 8/16/32bit］・Palette `0x2019`・Tags `0x2018`）により、可視レイヤー合成済みフレーム＋Aseprite タグ由来の `clips` 付き `*.px.json` を外部ツール不要で生成する。
- **GUI エディタ協業アップデート（`pxgraph editor`）**:
  - **共有スタイル同期**: サーバーが参照中の `pxgraph.style.json` を `GraphResponse.styles` でブラウザへ配信・ファイル監視し、スタイル参照グラフのライブ編集およびスタイル由来のクイックパレットチップ選択に対応。
  - **AI 外部編集レビューバー**: SSE で外部編集（AI 編集など）を検知すると、変更前フレームとの差分画素数（`差分 N px`）・**差分ハイライト**（変更/追加画素をマゼンタ・削除画素を琥珀色で可視化）・**変更前を表示**・**外部変更を元に戻す**（ワンクリック復元＋Undo 可能）をステージ上部へ表示する。
  - **リアルタイム 2D 法線ライト (`2Dライト`)**: `output.sheet.normal` 有効時は法線マップを、未設定時は `generateNormalMap` をオンザフライ生成してマウス追従トーチ光源で 1x/拡大プレビューをリアルタイム照光する。
  - **時代別ルック即時切替 (`ルック`)**: 原画 / FC / GB / SNES / HD-2D / PICO-8 / Sweetie16 を編集画面から 1 クリックで試し見可能。
  - **タッチアップ強化**: 4 連結 **バケツ塗りつぶし**（1 ステップ Undo 可能な CST 書き戻し）および **左右対称ミラー描画 (`対称`)**（中心軸ガイド表示・ペン/消しゴム/バケツ連動）を追加。

---

## 21. キャラ量産・HD-2D マルチチャンネル・自然/建築ノード拡充（Phase 9）

- **親子ボーンリグ v2（`rig` 拡張）**:
  - 各ボーンに `angle`（ローカル回転角・度）、`pivot`（回転中心）、`ik: { target, len1, len2, bend? }`（余弦定理による 2 ボーン解析 IK）、`spring: { stiffness, damping }`（ループ時は 2 周期ウォームアップで継ぎ目ゼロの決定的バネ遅延追従）を追加。
  - `buildAllFrameContexts` で全フレームを一括解決し、`$rig_<bone>_x` / `$rig_<bone>_y` / `$rig_<bone>_angle`（IK 時は `$rig_<bone>_upper_angle`）を各フレームへ注入する。`composite.layers` は `bone` 指定時に回転継承（`rotateWithBone`・`pivot`）を RotSprite 回転で適用する（角度 0 では Phase 6 と 0 バイト一致）。
- **モジュラー着せ替え分割書き出し（トップレベル `slots` + `--split-slots`）**:
  - `"slots": { "cape": { "node": "capeSlot", "z": 0 }, ... }` を定義し、`render --split-slots` で `slots/<slot>.sheet.png`（および有効な normal/emissive/specular）・`<name>.slots.json`・部位比較確認シート `<name>.slots.contact.png` を出力する。未知ノードは `E_SLOT`。
- **自動ソケット＆ヒットボックス抽出（トップレベル `sockets` / `hitboxes` + `--show-sockets`）**:
  - `sockets`（ボーン追従または明示座標＋角度）および `hitboxes`（`hitbox` / `hurtbox` / `collider`、ノード不透明領域からの自動 AABB または明示 `rect`、`visible` によるアクティブフレーム制御）をフレーム別 JSON `<name>.sockets.json` として書き出す。`--show-sockets` で色分けオーバーレイ確認シート `<name>.sockets.contact.png` も生成する。未知ノードは `E_HITBOX`、不正定義は `E_SOCKET`。
- **HD-2D マルチチャンネル出力（`output.*.emissive` / `output.*.specular`）**:
  - `PixelBuffer` に `emissiveMap` / `specularMap`（各画素 0..255）を追加し、全 `xform.*` / `composite.layers` / `pixel.dropShadow` を通じて伝播する。`pixel.shade`（材質別光沢）・`pixel.glow`・`vfx.flame`・`draw.crystal`・`pixel.reflect`・`vfx.waterfall`・`draw.roof` が自動でチャンネルを書き込む。
  - `output.sheet` / `output.sequence` に `emissive: true` / `specular: true` を指定すると `<name>.emissive.png` / `<name>.specular.png` および 4 チャンネル比較シート `<name>.channels.contact.png` を同時出力する。GUI エディタの `2Dライト` でもリアルタイムにスペキュラ光沢と自発光を反映する。
- **新ノード 6 種（全 58 種）**:
  - `xform.shear`（整数スキャンラインせん断・傾き変形）
  - `pixel.reflect`（水面・氷鏡へのリップル＆ディザ減衰映り込み）
  - `vfx.waterfall`（完全シームレスループ滝・白波・2px 飛沫）
  - `draw.ribbon`（なびく布・旗・マフラー・鎖・尻尾）
  - `draw.crystal`（多面体クリスタル・鉱石クラスター・自発光コア）
  - `draw.roof`（切妻・寄棟・反り破風・2:1 アイソメ対応の瓦/シングル/わら/スレート屋根）

---

## 22. 決定の記録

- 2026-12-06: 描画エンジンは WebGL2 ではなく、純粋 TypeScript CPU 整数グリッドレンダラを採用（高速・完全環境非依存決定性・ドット絵アルゴリズム適合のため）。
- 2026-12-06: 手続き的ノード＋局所グリッド（`draw.grid`）＋1px 座標パッチ（`pixel.patch`）のハイブリッド表現を採用（AI の細部精度と Phase 2 GUI 軽量補正を単一 `*.px.json` で両立するため）。
- 2026-12-06: `draw.ellipse` は半径指定ではなくバウンディングボックス `[x, y, w, h]` 指定とし、偶数サイズ円・楕円の中心ズレを防ぐ。
- 2026-12-06: `pixel.shade` は `ramp` 指定画素のみ陰影適用し、明示 `color` 指定画素（目・白ハイライト等）を保護する規則とした。
- 2026-12-06: Phase 1 でトップレベル `vars`（フレーム評価中間式）、`keys` 内の式、`composite.layers` の `visible`/`behind`/`heightAdd`/`maxHeight`、`draw.ellipse` の `taperTop`/`flatBottom`、`xform.mirror` の 45° 対称（`diag1`/`diag2`）、`pixel.outline` の `snapToPalette`/`tipCorners`、`ramp()` 第 5/6 引数（明度レンジ）、`pixel.dropShadow` の `FLAG_SHADOW` による誤警告抑止を追加した。
- 2026-12-06: `pxgraph set` は CST 最小差分パッチャー（`packages/core/src/edit/cst.ts`）を採用し、未編集行を 1 バイトも変えずに書き換える仕様とした。
- 2026-12-06: Phase 2 GUI エディタに `fxgraph` 由来の Aizome デザインシステム（暗/明テーマ・IBM Plex フォント同梱）を取り込み、調整画面の拡大プレビュー上で使える軽量 1px タッチアップ（ペン・消しゴム・スポイト → 出力直前 `pixel.patch` へ CST 最小差分書き戻し、複数フレーム時は `perFrame[frame]`、パレット色選択時は `@name` / `@ramp[i]` トークンを保持）を実装した。
- 2026-12-06: Phase 3 で `parts`（AST 展開）・`clips`・`variants`・数値式比較/分岐（`eq`/`if`/`select` 等）＆`visible` 数値式対応、`pattern.autotile`（16/47 枚）、`draw.nineSlice`、`output.*.normal`（Sobel 2D タンジェント法線マップ）、および `part`/`score`/`analyze`/`recolor`/`fix`/`audit` CLI を実装した。
- 2026-12-06: Phase 4 で Godot 4（`SpriteFrames` + `TileSet`）・TexturePacker・Aseprite 書き出し、`--manifest` / `--codegen ts|gd`、`pack --dedupe`、`build`（`pxgraph.config.json`）、`preview`（自己完結 HTML ギャラリー＆タイル確認）、`presets`（14 素材）を実装し、`demo-game/` 実機検証で発見したオートタイル隣接セル境界の陰影/法線にじみを `PixelBuffer.cellSize` クランプで根本修正した。
- 2026-12-06: Phase 5 で `pixel.shade` 強化（`material`・Pixel AO・`rimSilhouetteOnly`・`rimSnapToPalette`・`specular`）、新ノード 8 種（`pixel.glow`・`draw.gradient`・`draw.path`・`draw.metaball`・`draw.arc`・`draw.tree`・`pattern.stone`・`pattern.weave`、全 42 種）、`--show-value` 明度確認パネル、および診断 v2（`jaggies`/`valueContrast`/`bandingRatio`）を実装した。リムライトと `pixel.glow` 照り返しはパレットスナップ既定オンとし、ピクセルアートのパレット規律を維持する設計とした。
- 2026-12-06: Phase 6 で時間軸参照 `inputAtFrame`、トップレベル `rig`（親子ボーン階層＋`composite.layers` の `bone` 指定＋`$rig_<bone>_x/y` 注入＋`E_RIG`/`E_CYCLE` 検出）、および新ノード 6 種（`xform.wave`・`xform.subpixel`・`vfx.smear`・`vfx.afterimage`・`vfx.flame`・`vfx.particles`、全 48 種）を実装した。視覚検証に基づき、`vfx.afterimage` のトーン帯域を中明度域（0.10..0.55）に抑えて主役シルエットとの干渉を防ぎ、`vfx.flame` の白熱コアを底中央へ収め、`vfx.particles` の非ループ `burst` で最終フレームが完全空（`W_EMPTY`）にならない消散カーブへ調整した。
- 2026-12-06: Phase 7 で崖・2 地形ブレンドオートタイル（`pattern.autotile` 強化）、新ノード 4 種（`draw.isoBox`・`pattern.isoTile`・`draw.text`・`pixel.look`、全 52 種）、`pxgraph.style.json` 共有スタイル、トップレベル `parallax` 多層書き出し、`--style`/`--look`/`--all-looks`、`pxgraph preview` のリアルタイム 2D 法線ライト＆パララックス実演を実装した。あわせて視覚確認で発見した大型アニメタイル（96×48 等）の確認シート Row 2 オーバーフローを 1/2 オフセット継ぎ目検査表示へ修正した。
- 2026-12-06: Phase 8 でネイティブ Stdio MCP サーバー（`pxgraph mcp`：7 ツール＋3 リソース・確認シート PNG インライン返却）、プロジェクト横断チェッカー（`pxgraph check-world`：1:1 実寸比比較シート＋光源/輪郭/スタイル逸脱検出）、PNG/Aseprite 逆取り込み（`pxgraph trace` / `pxgraph import-aseprite`）、および GUI エディタ協業強化（共有スタイル同期・AI SSE 視覚差分レビューバー＆ワンクリック復元・リアルタイム 2D 法線ライト・時代別ルック切替・バケツ塗りつぶし・左右対称ミラー描画）を実装した。
- 2026-12-06: Phase 9 で `rig` v2（回転継承・2 ボーン解析 IK・ループウォームアップ付き決定的バネ遅延）、モジュラー着せ替え `slots`（`--split-slots`）、自動 `sockets` / `hitboxes`（`*.sockets.json`・`--show-sockets`）、HD-2D マルチチャンネル（`*.emissive.png` / `*.specular.png` / `*.channels.contact.png`）、および新ノード 6 種（`xform.shear`・`pixel.reflect`・`vfx.waterfall`・`draw.ribbon`・`draw.crystal`・`draw.roof`、全 58 種）を実装した。視覚検証時に `pixel.dropShadow` 等で `emissiveMap`/`specularMap` が欠落する箇所を発見し、全 `xform.*`/`vfx.*`/`pixel.dropShadow` でのチャンネル伝播を徹底した。
- 2026-12-06: Phase 10 で姉妹ツール `fxgraph` ブリッジ（`pxgraph import-fx`・`pxgraph sync-tokens` による乗算済みアルファ縮小＋Bayer 秩序ディザ＋HD-2D Emissive 取込＆CST 最小差分カラートークン同期）、Unity URP 2D 書き出し（`--format unity` の決定的 SHA-256 GUID `.meta` YAML＋Secondary Textures `_NormalMap`/`_EmissionMap`/`_MaskTex`＋`--codegen cs` `PxCatalog.cs`）、RPG ツクール MZ/MV 書き出し（`--format rpgmaker` の `$*.png` 3×4 歩行シート自動生成＋`.rpgmaker.json`）、`pack`/`build` での HD-2D 4 チャンネル同期パックおよび `splitSlots`/`exportParallax` 設定対応、さらに Phase 5〜10 全機能を統合した `demo-game` v2 を実装した。視覚検証時に `import-fx` 末尾透明フレームのトリミング・暗色煙への不要グロー抑止（`minLuminance: 0.56`）、RPG ツクール中央列ニュートラル立ち配置、`demo-game` v2 の滝上端と地平線境界のライティング段差解消を反映した。
- 2026-12-07: Phase 11 で OKLCH 知覚均等ランプ式 `oklchRamp(...)`、色覚多様性＆明度対比チェッカー（`--check-a11y` → `*.a11y.contact.png`）、`draw.text` の日本語かな 7×7 ビットマップフォント（`jp7`・濁音/半濁音自動合成＋RPG アイコンショートコード）、および新ノード 10 種（`pixel.castShadow`・`pixel.clusterShade`・`pixel.caustics`・`vfx.lightning`・`vfx.smoke`・`vfx.ripple`・`vfx.godray`・`draw.progressBar`・`draw.iconFrame`・`draw.cursor`、全 68 種）を実装した。視覚検証時にポートレート肌 OKLCH 下限明度調整（`darkL: 0.64`）・噴水投影影の右端余白確保・日本語 HUD の 2px 外周余白と文字間隔調整を行い、代表作 4 種すべて 100/100 (S)・警告 0・`--check-a11y` PASS を達成した。
- 2026-12-07: Phase 12 でグラフ継承（トップレベル `extends`・パラメータ短縮上書き・ノード部分マージ・`null` 削除・循環/欠落検出）、共通モーションライブラリ 7 種（トップレベル／クリップ `motion`・標準ボーン自動合成・`$motion_*` 組み込み変数・`pxgraph motions`）、着せ替えマトリクス量産（`pxgraph wardrobe`・Unity 2D Animation `SpriteLibraryAsset` 書き出し）、および宣言的 2D シーン／マップ合成（`*.scene.px.json`・`packages/core/src/scene/` 純粋 CPU 4ch HD-2D 照明・47 枚オートタイル自動解決・`pxgraph compose`・Tiled `.tmj` / LDtk `.ldtk` 双方向連携）を実装した。視覚検証に基づき、モジュラー素体への `innerTorso` 補完、`wardrobe` 歩行列の中歩フレーム選択、HD-2D シーンの自発光ブルーム白飛び抑止を反映した。
- 2026-12-07: Phase 13 でスタジオ完全往復＆ランタイム SDK を実装した：ネイティブ `.aseprite` バイナリ書き出し（`--format aseprite-bin`・実レイヤー／クリップ別 FPS タグ／zlib 圧縮セル・後段パスあり時の `"Composite"` 自動付与による 0px 完全往復）、Git PR 視覚差分 CI（`pxgraph ci-diff`・`--base <git-ref>`・PR Markdown・`--strict`）、実機レトロハード制約検証（`gb`/`nes`/`snes`/`gba`）＆4 方向反転不変 VRAM タイル最適化（`pxgraph optimize-tiles`・16bit C ヘッダ `.vram.h`）、ゼロ依存 HD-2D ブラウザランタイム（`@pxgraph/runtime`・WebGL2 4ch シェーダ＋Canvas2D フォールバック）、MCP サーバー v2（全 14 ツール）、GUI エディタ v2（リグ／IK／ソケット／ヒットボックス／基準点 `ギズモ` 直接ドラッグ＋CST 最小差分書き戻し、2 色オニオンスキン、ドープシート、`extends` 継承読み込み、`並置 1:1` マルチアセットキャンバス）。
- 2026-12-07: Phase 14 で純粋 CPU 宣言的 3D ボクセル／プリミティブ投影＆Sprite Stacking（新ノード `draw.voxel`・`pixel.stack`・`PixelBuffer.normalOverride` 実 3D 法線マップ・`@pxgraph/runtime` `PxSpriteStack`）、4 方向 RPG キャラクター量産フレームワーク（トップレベル `directions`・組み込み方向変数 8 種・共通モーション `walk_4dir`/`attack_4dir` 追加計 9 種・`--direction`/`--all-directions`・`wardrobe --directions`・RPG ツクール実 4 方向 3×4 生成・MCP `px_render` 向き対応）、決定的完全ループ物理＆流体ノード（`vfx.cloth`・`vfx.liquid`、全 72 ノード）、およびソケット座標解決付きアニメーションフレームイベント（`events`・`*.events.json`/`*.unity.json`・`PxModularSprite` イベント発火）を実装した。
- 2026-12-07: Phase 15 で AI 職人批評エンジン v3（`critiqueRender`・`pxgraph critique`・`score --critique`・MCP `px_critique`・時間軸ピクセルクロール検出／体積・モーションアーク／1x 視認性／OKLCH ランプ調和診断＋診断シート PNG）、構造化リバースエンジニアリング（`decomposeImageToGraph`・`pxgraph decompose`・MCP `px_decompose`・輪郭/接地影分離・OKLCH ランプクラスタリング・楕円/矩形プリミティブ当てはめ・3 面比較シート）、およびピクセルフォント＆多言語 UI パイプライン（`exportBitmapFont`・`pxgraph font` BMFont/Godot/Unity/Web 書き出し・`@pxgraph/runtime` `PxBitmapFont`・トップレベル `locales` / `@i18n.*` / `{{i18n.*}}` / `--locale` / `--locale-file` / `--all-locales`、MCP 計 16 ツール）を実装した。
- 2026-12-07: Phase 16 でレトロ実機 ROM バイナリ書き出し（`exportRomBinary`・`pxgraph export-rom`・MCP `px_export_rom` 計 17 ツール — NES `.chr`/`.pal`・GB `.2bpp`・SNES/GBA `.4bpp`/BGR555 `.pal`・PICO-8 `.p8`・Playdate 1-bit `.1bit.bin`/`.playdate.h`＋実バイナリ逆デコード比較シート）、Live HMR 開発サーバー（`pxgraph dev`・SSE `/__px_hmr`・`@pxgraph/runtime` `PxHotReload`）、単一 HTML オフライン静的プレイグラウンド（`pxgraph playground`・`playground-core.js` インライン同梱）、および GUI エディタ v3（ライブ 2D シーンタブ `SceneScreen`・`setSceneEntityPos` CST・左右スワイプ A/B 比較・ドープシートタプルキー直接編集 `setKeysArrayAtPath` CST・ノードカード中間サムネイル＆画素テレメトリ）を実装した。
- 2026-12-07: Phase 17（表現力マスター拡張 1/4）でパラメータ型 `rampEnumMap` を追加し、`pixel.shade` v2（1 パス部位別材質マップ `materials`・新材質 4 種 `skin`/`chrome`/`velvet`/`iridescent`［全 8 材質］・法線連動カラーバウンス `bounceDir`/`bounceColor`/`bounceStrength`・法線連動局所点光源 `pointLight`/`pointZ`/`pointRadius`/`pointColor`/`pointStrength`・`snapLightsToPalette`・`normalOverride` 優先参照）および新ノード `pixel.weather`（`wear`/`accumulate`/`grime`/`cracks`/`microTex`［`hammered`/`stipple`/`fur`/`scales`/`grain`］・`maskRamp`・全 73 ノード）を実装した。既存 47 基準画像とは 0 バイト完全後方互換を維持。
- 2026-12-07: Phase 18（表現力マスター拡張 2/4）で新ノード `pixel.crease`（共有 1px 内部セルアウトシーム・2 階差分急崖検出・`selective`/`rampDark`/`darken`/`solid`・全 74 ノード）、共通芸術ディザ行列（16×16 Void-and-Cluster `blueNoise` / `hatch45` / `hatch135` / `crosshatch` / `halftone` / `scanline`・`pixel.dither` v2 `edgeOnly`/`maskRamp`・`pixel.shade` v2 全 10 ディザ統合）、および `pixel.aa` v2（`slope` スロープ長比例 AA・`silhouette` 外周馴染ませ・`all`・`cleanJaggies`）を実装した。既存 49 基準画像とは 0 バイト完全後方互換を維持。
- 2026-12-07: Phase 19（表現力マスター拡張 3/4）でパラメータ型 `sdfShapes` と新ノード `draw.sdf`（8 種プリミティブ×5 種 CSG 演算・`onion`・境界ノイズ・厳密解析法線 `normalOverride` 出力）、新ノード `xform.deform`（3×3 多数決スーパーサンプリングによる `bend`/`perspective`［実 3D 法線回転追従］/`bulge`/`cage`、全 76 ノード）、および `draw.voxel` v2（6 種 3D ローカル UV 模様 `panel`/`rivets`/`stripes`/`checker`/`brick`/`vent`・3D レイキャスト自己影 `castShadows`・3D 接合部 AO `ao`・全 10 種ディザ対応）を実装した。既存 51 基準画像とは 0 バイト完全後方互換を維持。
- 2026-12-07: Phase 20（表現力マスター拡張 4/4・完結）で OKLCH 色相ブリッジ調和パレット式 `bridgeRamp(base, count, shadowAnchor, lightAnchor[, darkL[, lightL]])`（＋逐次 `@palette` 参照）、新ノード 6 種（`vfx.dissolve` 6 モード / `vfx.slash` / `vfx.impact` 4 モード / `draw.cloud` 3 スタイル＋3D 法線 / `vfx.weather` 4 種シームレス天候 / `pixel.grade` 8 種 OKLCH ムード＋`snapPalette`、全 **82 ノード**）、およびシネマティック 2D シーン合成エンジン v2（`lighting.castShadows` 太陽連動地面投影影・`waterReflection` シーン水面自動反転映り込み・`atmosphere` 遠景フォグ＆雲影ゴボ・`lighting.paletteLock` / CLI `--palette-lock` パレットロック HD-2D 照明）を実装した。既存 53 基準画像とは 0 バイト完全後方互換を維持。
- 2026-12-07: Phase 21（表現力マスター拡張 II 1/4）で `composite.layers` v2（既存 7 モードに加え Aseprite 級 6 ブレンドモード `multiply`/`screen`/`add`/`overlay`/`softLight`/`clip`＋レイヤー別アニメ可能 `opacity`・10 種 `dither` ゲート・`snapToPalette`、全 13 モード）および新ノード 2 種（`pixel.bloom`: `emissive`/`luma`/`both` 光学ブルームハロー＆4 芒スターグレア、`pixel.rimlight`: 5×5 Sobel 指向性シルエットリムライト＋`skipOutline`/`softenOutline`/`maskRamp`、全 **84 ノード**）を実装した。既存 55 基準画像とは 0 バイト完全後方互換を維持。
- 2026-12-08: Phase 22（表現力マスター拡張 II 2/4）で新ノード 4 種（`draw.mountain`: 4 スタイル多層連峰＋蛇行尾根法線＋冠雪＋スクロール、`draw.vine`: 3 モード有機ツタ＋花／発光蕾＋風揺れループ、`draw.drape`: 4 スタイル・2 点以上 `pins` 駆動布ドレープ皺＋3D 法線、`pixel.stylize`: 2〜3px 手描き筆触クラスター崩し＋毛束ノッチ付き異方性光沢帯＆`specularMap` 連動、全 **88 ノード**）および `p.points` のオプトイン `minPoints`（既定 3）を実装した。既存 57 基準画像とは 0 バイト完全後方互換を維持。
- 2026-12-08: Phase 23（表現力マスター拡張 II 3/4）で新ノード 2 種（`draw.arch`: 5 スタイル `gothicArch`/`roseWindow`/`pillar`/`battlement`/`fence`＋解析 3D 法線＆ステンドグラス自発光、`draw.water`: 3 モード `pond`/`topDown`/`side` 岸辺白波フォーム＆水平水紋＆蓮葉・睡蓮＆高 `specularMap`、全 **90 ノード**）および `draw.tree` v2（オプトイン `dapple` / `swayAmp` / `blossomColor` / `blossomDensity` / `blossomEmissive` / `writeNormal`）を実装した。既存 59 基準画像とは 0 バイト完全後方互換を維持。
- 2026-12-09: Phase 24（表現力マスター拡張 II 4/4・完結）で新ノード 3 種（`vfx.rune`: 4 スタイル回転幾何学魔方陣＋`squashY` 2.5D パース＋`emissiveMap`、`vfx.beam`: 4 スタイル極太エネルギービーム＋発射元フレア＆着弾バースト＋`emissiveMap`、`xform.sway`: 4 辺ピン留め二次物理揺れ＆フォロースルー追従＋3×3 多数決スーパーサンプリング、全 **93 ノード**）、`xform.subpixel` v2（`mode: "edge"|"lumaBand"` 0.25px 内部明度境界呼吸＋`preserveOutline`＋`normalOverride` 伝搬）、およびシネマティック 2D シーン合成エンジン v3（指向性スポットライト＆ボリュームコーン光条 `angle`/`cone`/`softness`/`volumetric`・シーン内蔵 6 種シームレス天候＆雨天水面自動波紋 `weather`・パララックス深度別フォグ `atmosphere.parallaxFog`・シーン全体 OKLCH ムードグレーディング `grade`・四隅ビネット `vignette`）を実装した。既存 61 基準画像および既存シーンとは 0 バイト完全後方互換を維持。
- 2026-12-09: Phase 25（表現力マスター拡張 III 1/4）でキャラクター生命造形＆ポートレート表現の新ノード 3 種（`draw.eye`: 5 スタイル×7 感情＋両目自動対称 `pair`＋視線追跡 `lookDir`＋頬紅＋`emissiveMap`、`draw.hair`: 6 スタイル 3 段テーパー毛束＋接線 3D 円筒法線 `normalOverride`＋風揺れループ、`draw.wing`: 4 スタイル `feathered`/`dragon`/`fairy`/`mech`＋左右対称 `pair`＋羽ばたきループ＋解析 3D 法線 `normalOverride`＋自発光羽脈、全 **96 ノード**）を実装した。既存 63 基準画像とは 0 バイト完全後方互換を維持。
- 2026-12-09: Phase 26（表現力マスター拡張 III 2/4）で紋様レリーフ・2D 空間屈折・光学色収差の新ノード 3 種（`pattern.ornament`: 6 スタイル `filigree`/`gothic`/`celtic`/`circuit`/`damask`/`runic` × 5 対称軸＋SDF 立体ベベル `heightMap`＋解析 3D 法線 `normalOverride`＋`border`＋`emissive`、`xform.displace`: 6 モード `heatHaze`/`shockwave`/`waterRefract`/`vortex`/`noiseWarp`/`map`＋3×3 多数決スーパーサンプリングによる半透明ゼロ＆全メタデータ/`normalOverride` 保持、`pixel.chromatic`: 4 モード `aberration`/`radial`/`hologram`/`glitch`＋`preserveAlpha`/`snapToPalette`/10 種ディザ/`emissive`、全 **99 ノード**）を実装した。既存 65 基準画像とは 0 バイト完全後方互換を維持。
- 2026-12-09: Phase 27（表現力マスター拡張 III 3/4・100 ノード突破）で天球オーロラ・岩崖/浮遊島・生態系ボタニカルの新ノード 3 種（`draw.sky`［記念すべき 100 番目］: 5 スタイル `starryNight`/`aurora`/`eclipse`/`sunset`/`nebula`＋月齢 `moonPhase`＋横シームレス `tile`＋完全ループ＋`emissiveMap`、`draw.rock`: 5 スタイル `floatingIsland`/`cliff`/`boulder`/`stalactite`/`basalt`＋鋭利切子面 3D 法線 `normalOverride`＋草/苔/雪天板 `capRamp`、`draw.flora`: 6 スタイル `grass`/`flowers`/`mushrooms`/`fern`/`reeds`/`coral`＋孤立 1px ゼロ面クラスター＋完全ループ風揺れ `swayAmp`＋`normalOverride`＋`emissiveMap`、全 **102 ノード**）を実装した。既存 67 基準画像とは 0 バイト完全後方互換を維持。
- 2026-12-09: Phase 28（表現力マスター拡張 III 4/4・完結）で超絶アクション VFX 新ノード 3 種（`vfx.aura`: 5 スタイル `kiFlame`/`barrier`/`sacred`/`shadow`/`electric`＋シルエット自動密着＋前後 Z 分離周回オーブ＋前面オーバーレイ＋`emissiveMap`、`vfx.explosion`: 4 スタイル `fireball`/`plasma`/`holy`/`smokePlume`＋4 段階爆発コレオグラフィ＋球塊 3D 法線 `normalOverride`＋温度連動 `emissiveMap`、`vfx.trail`: 4 スタイル `ribbon`/`comet`/`spark`/`ribbonArc`＋`zHalf` 前後 Z 分割ラップ＋先端白熱スターグレア＋秩序ディザ尾消散、全 **105 ノード**）およびシネマティック 2D シーン合成エンジン v4（`foreground[]` 前景パララックス・フレーミング層・`atmosphere.godrays` シーン横断ボリューメトリックゴッドレイ・`weather.lightning` 決定論的雷鳴フラッシュ＆天空稲妻・`lighting.contactShadows` 足元接地 AO 影・`camera.shake` カメラ振動・`chromatic` シーン光学色収差）を実装した。既存 69 基準画像および既存シーンとは 0 バイト完全後方互換を維持。
- 2026-12-09: Phase 29（Nano Banana 3 インジェスト＆姉妹ツール `charagraph` パレット統一ブリッジ）で、`pixel.autoNormal`（106 番目ノード: 厳密ユークリッド SDF 膨張＋明度マイクロ凹凸＋自動自発光/光沢）・`image.load` v2（自動グリッド検出＆非破壊ピクセル化）・`pxgraph ingest` / `pxgraph import-ref`（アスペクト比維持 `fitMode: "contain"`・透過余白トリミング・安全余白 `marginPx`・1px OKLCH 選択的アウトライン `--selout`・ジャギー＆L字二重角整理 `--clean-jaggies`・2 パストロイダルシームレス合成 `--tileable`・HD-2D 自動法線 `--hd2d`）・`pxgraph prompt`・および姉妹ツール `charagraph`（`*.chara.json`）から OKLCH 5 色 `AnimeRamp` パレットを抽出して量子化・リカラー・プロンプトを完全統一する `--from-chara`（`extractCharaGraphPalette`、`import-ref`/`ingest`/`decompose`/`recolor`/`prompt` 全対応）を実装した。実 Nano Banana 3 素材（Astra 杖・魔女帽・ケープタイル）で暗/明両確認シートおよび `--strict` 警告 0（95/100 S）を視覚確認した。
- 2026-12-27: Phase 30（RPG ツクール MZ 48px タイルセット＆`build` 4 方向キャラ対応）で、`packages/core/src/render/rpgmaker.ts` に RPG ツクール MZ 公式 `FLOOR_AUTOTILE_TABLE`（48 形状）・`WALL_AUTOTILE_TABLE`（16 形状）・`WATERFALL_AUTOTILE_TABLE`（4 形状）および A1〜A5・B〜E フルシートアセンブラ（整数倍拡大強制によるミクセル防止、B シート `(0,0)` 透過予約、B〜E 左右 8 列ページ境界跨ぎ防止、実機結合シミュレータ）を実装し、`pattern.autotile` へ `layout: "wall16"`（`wallStyle: cliff|brick|wood|plaster`）を追加した。また CLI に `pxgraph rpgmaker-tiles`、`pxgraph build` の `kind: "rpgmaker-tileset"`、`render --rpg-tile-size`（オートタイルは既定 48px）、`pack --format rpgmaker`（MZ B シート）、および `build` / `render --all-clips` での `directions` 実 4 方向歩行書き出し（`walk` クリップ自動選択＋整数拡大）を実装し、暗/明シミュレーション確認シートで継ぎ目ゼロを視覚確認した。
- 2026-12-27: Phase 31（RPG ツクール MZ Tier 2: `!`/`!$` オブジェクト・8 キャラまとめシート・`IconSet.png`・`img/faces/`）で、`packages/core/src/render/rpgmakerTier2.ts` に `assembleRpgMakerCharacterSheet8`（4×2 体 = 12×8 コマ・均等セル自動統一・`!` プレフィックス・`$` 誤付与拒否・扉/宝箱向け `step4` 4 段階開閉）、`assembleRpgMakerIconSet`（横 16 列固定・既定 32px・インデックス 0 予約・既存 `IconSet.png` 非破壊追記）、`assembleRpgMakerFaces`（4×2 枠 = 576×288px @ 144px・厳密整数拡大＋非約数余白配置）を実装した。CLI に `rpgmaker-chars` / `rpgmaker-icons` / `rpgmaker-faces`、`render --rpg-object` / `--rpg-object-anim` / `--rpg-scale`、`build` の新ターゲット種別（`rpgmaker-characters` / `rpgmaker-icons` / `rpgmaker-faces`）、`wardrobe --format rpgmaker`（8 体自動ページ分割）、MCP `px_export` の MZ オプションを追加した。
- 2026-12-28: Phase 32（RPG ツクール MZ Tier 3: `img/system/Window.png` ウィンドウスキン & `img/sv_actors/` サイドビュー戦闘キャラ）で、`packages/core/src/render/rpgmakerTier3.ts` に `assembleRpgMakerWindowSkin`（192×192 固定規格、`rmmz_core.js` / `rmmz_managers.js` 座標完全準拠：背景(0,0,96,96)・模様(0,96,96,96)・9-slice 枠 m=24(96,0,96,96)・中央空洞内 4 方向矢印・カーソル m=4(96,96,48,48)・ポーズサイン 2×2(144,96,48,48)・32 文字色(96,144,96,48)、6 テーマ・`draw.nineSlice` 直接変換・WCAG コントラスト検査・実機プレビュー `simulateRpgMakerWindowPreview`）と `assembleRpgMakerSvActor`（9×6 列優先レイアウト `cx=floor(i/6)*3+p, cy=i%6`・18 モーション完全対応・クリップ名エイリアス自動割当・未定義モーション段階補完・左向き既定＆逃走反転・厳密整数拡大）を実装した。CLI に `rpgmaker-window` / `rpgmaker-sv-actor`、`render --rpg-window`、`build` の新ターゲット種別（`rpgmaker-window` / `rpgmaker-sv-actor`）、MCP `px_export.rpgWindow`、および 18 モーション対応サンプル `examples/rpg-sv-hero.px.json` を追加した。
- 2026-12-28: Phase 33（RPG ツクール MZ Tier 4 ＆ `data/Tilesets.json` 通行フラグ自動生成・原子的非破壊パッチ ＆ MCP v4 / AI スキル同期）で、`packages/core/src/render/rpgmakerTier4.ts` に `encodeRpgMakerTileFlag` / `defaultRpgMakerRuleForPlacement`（非水辺タイル既定 `0x0600` 船通行制限・B(0,0)=`0x0010` 保護）/ `buildRpgMakerTilesetEntry` / `patchRpgMakerTilesetsJson`（既存 DB 厳密検証・更新シート単位リセット・1 エントリ 1 行 MZ 形式・重複名拒否）、および Tier 4 アセンブラ 5 種（`assembleRpgMakerWeapons` 実配置ページのみ出力・`assembleRpgMakerRowAnimSheet` 4096px 上限＆`--base` 非破壊追記・`assembleRpgMakerEnemy` 1× 整数グリッド影＆事前サイズ検証・`assembleRpgMakerBattleback` 直接サンプリング＆Front/SV 視点別安全矩形）を実装した。CLI に `rpgmaker-weapons` / `rpgmaker-states` / `rpgmaker-balloon` / `rpgmaker-enemies` / `rpgmaker-battleback`、`rpgmaker-tiles --tileset-json/--patch-mz-project/--init-db`、`build` の全 5 ターゲット＆出力衝突予約・`manifest`/`codegen`・`--watch` DB/シーン依存追従、および MCP v4 全 27 ツール（7 RPG Maker ツール＋厳密引数検証）と `skills/pxgraph/SKILL.md` を追加・同期した。
- 2026-12-28: Phase 34（グラフ言語＆CLI `fxgraph` パリティ・増分ビルドキャッシュ・MCP v5）で、`canvas.frameDurations` / `clips.*.frameDurations`（ms 単位のフレーム別再生時間：GIF / `.aseprite` / Godot 4 / Aseprite JSON / `preview` 全伝播）、ノード単位 `disabled: true` 非破壊バイパス（部品インスタンス展開時含む）、トップレベル `groups`（`info --mermaid` `subgraph` 出力＆`extends` マージ対応）、純粋 TS 静的リント＆単一出口クラスタ提案（`lintGraphText` / `suggestPartClusters`）、決定的パラメータ変異コア（`collectMutableParams` / `mutateParamOverrides`）、および CST 最小差分編集操作 11 種（`setNodeDisabled` / `setFrameDurations` / `setGroup` / `removeGroup` / `setVariant` / `removeVariant` / `insertNodeOnEdge` / `replaceNodeType` / `cleanGraphCst` / `partPlan` / `extractPartCst`）を `@pxgraph/core` へ実装した。CLI に `compare` / `lint` / `clean` / `part extract` / `evolve`、`build` SHA-256 増分キャッシュ（`.pxgraph-cache.json`・`--no-cache` / `--clean-cache`）、および MCP v5（`px_compare` / `px_lint` / `px_evolve` 追加、全 30 ツール）を統合した。
- 2026-12-28: Phase 35（`pxgraph editor` 大改修 Part 1）で、エディタサーバーへ `POST /api/export-engine`（全 16 エンジン／ROM 形式対応、Origin・Content-Type・ワークスペース境界・symlink 脱出・依存ファイル衝突の厳格検証付き）および `POST /api/export` の `frameDurations` 伝播を追加し、GUI トップバーへ Aizome `Dialog`（Escape 閉じ対応）の `EngineExportModal` を統合した。調整画面（`TuneScreen`）に 4 方向切替＆4 方向並列ストリップ、ライブ `critiqueRender`（pixel-crawl SVG 座標ハイライト・4 サブスコア・4 背景 1x 実寸視認チップ・フレームジャンプ）、`frameDurations` 準拠タイマー＆インライン ms 編集バー（`setFrameDurations` CST 書戻し）および `.px-view` `ResizeObserver` 連動オートズームを実装した。グラフ画面（`GraphScreen`）に検索可能 106 ノード折りたたみパレット（クリック追加／D&D／エッジ上挿入）、クリック選択エッジ上クイック挿入バー（`insertNodeOnEdge`）、ノードヘッダ `ON/OFF` バイパスボタン＆`M` キー（`setNodeDisabled`）、`Inspector` の 13 ブレンドモード・`replaceNodeType`・`part.*` 入力対応、トップレベル `groups` のフレーム描画・作成・折りたたみ・展開（`setGroup` / `removeGroup`）、および GUI `部品化` ポップオーバー（`partPlan` 事前検証＆`extractPartCst`）を実装し、実 Chromium 暗/明両テーマで視覚確認した。
- 2026-12-28: Phase 36（`pxgraph editor` 大改修 Part 2）で、`packages/core/src/edit/ops.ts` へ `setSceneTileCell`（`tilemaps[i].rows[ty]` の 1 文字 CST 最小差分書換え＆凡例・境界検証）および `setSceneLightPos`（`lighting.lights[i]` の `x`/`y` CST 最小差分書換え＋`tween`/`keys` アニメ座標の平行移動保持、`setSceneEntityPos` 共通対応）を追加し、`CompiledSceneTilemap.sourceIndex` による z ソート前インデックス保持および `cameraOffsets` 出力、`buildIngestedGraph` の `prePixelized`（link モード二重ピクセル化防止）＆82 色上限検証を実装した。エディタサーバーへ `PUT /api/scene/tile`・`PUT /api/scene/light`・`POST /api/ingest/save`（Origin・厳密 Content-Type・親ディレクトリ含む symlink 遮断・409 非破壊上書き保護・外部ファイル参照遮断付き保存前コンパイル検証・原子的保存＆link 失敗時ロールバック付き）および `composeScene` への `lightingPresetOverride` 伝播修正を実装した。GUI に新タブ `取込`（`IngestScreen`: ブラウザ完結の AI 画像→`pixelizeImage`＋`pixel.autoNormal`＋2D ポイントライト実機確認→新規 `*.px.json` 保存＆ワンクリック開く／現グラフへ `image.load`+`pixel.autoNormal` 挿入）を追加し、`SceneScreen` に 3 ツール（エンティティ移動・47 枚オートタイル直接ペイント・HD-2D 点光源ドラッグ＆座標入力・カメラ座標補正・直列化キュー）を統合して、実 Chromium 暗/明両テーマで視覚確認した。
- 2026-12-28: Phase 37 で全 RPG Maker MZ エクスポータ（タイルセット / `!` 接頭辞保持キャラ / SV アクター / 武器 / エネミー地面影除外＆`--flip-x` 法線 X 反転 / 戦闘背景 / 単体 `export+rpgmaker`）へ同期 4ch サイドカー（`.normal.png` / `.emissive.png` / `.specular.png`）出力（`--hd2d-channels` / `hd2dChannels: true`）を実装し、`build` / `pack` / `export` / `rpgmaker-sv-actor` の出力衝突検証を強化した。
- 2026-12-28: Phase 38〜40（MZ 実戦量産フィードバック #1〜#9）で、MZ プロジェクト運用と DSL 静的検証・HD-2D 品質監査を一括強化した：(1) 全 `build` / `pack` / `export(rpgmaker)` / `rpgmaker-*` へ確認シート＆メタ JSON を分離出力する `reportDir` / `--report-dir` と確認シート抑制 `noContact` / `--no-contact`（`pxgraph render` の暗/明確認シート必須の柱は維持）を追加、(2) 汎用単体・UI・タイトル画像向け `kind: "image"`（既定 `trim: false, padPx: 0`・整数スケール・`width`/`height`/`fit`/`bgColor`・`.px.json`/`.scene.px.json`/`.png`・`variants`/`nameTemplate`・4ch サイドカー）を追加、(3) `rpgmaker-battleback` で 16:9 ワイド（1280×720 以上）の `1000x740` 誤警告を抑止し `screenWidth`/`screenHeight`（`--screen-size WxH` / `rpgmaker.{screenWidth,screenHeight}`）を導入、(4) `build` トップレベル `hd2dManifest`（POSIX 相対パス・`keyFormat: "path"|"stem"`・ウォームキャッシュ＆`--target` 部分ビルド安全マージ）を追加、(5) 式関数の静的検証（`W_EXPR_CLAMP_ORDER` / `W_EXPR_CLAMP_RANGE` / `W_EXPR_LERP_RANGE` / `W_EXPR_DIV_ZERO`）、(6) `pattern.noise` へ `threshold`（0..1 二値透過抜き）と任意 `mask` 入力ポート追加＆`composite.layers` 上の全面不透明遮蔽を検知する `L_LAYER_OCCLUDED` リント、(7) `rpgmaker-sv-actor` と `image` へ `variants`＋`nameTemplate`（`{atlas}/{name}/{variant}/{index}/{index1}`）、(8) `canvas.allowEdges` / `canvas.allowBottomEdge` による選択的 `W_CLIPPED` 除外とグラフ単位 `lintIgnore`（`E_*` 抑止禁止・`extends` 継承対応）、(9) 4ch 並置＋2D 点光源ブルーム合成＋定量品質監査カードの確認シート `*.hd2d.contact.png` および `analyzeHd2dChannels` / `critiqueRender` の 4ch 監査（`W_HD2D_EMISSIVE_FLOOD` / `W_HD2D_EMISSIVE_LEAK` / `C_HD2D_FLAT_NORMAL`、`pxgraph critique --hd2d-channels`）を実装した。
- 2027-01-02: Phase 41（商業レベル表現力 6 大強化・全 109 ノード / CLI 54 コマンド / MCP 31 ツール）で既存アセット 0 バイト互換を保ちつつ 6 系統の表現基盤を統合実装した：(R1) 遅延確保の部位表面チャンネル（`partId`/`materialId`/`rampStep(Uint16)`/`surfaceU,V(Uint16)`/`featureId`/`provenance`/`partNames`）を `layerId` 非破壊で分離し、トップレベル `surface`・`pixel.resolve`・`pxgraph.style.json resolveGrammar`・2 パス成分別時間軸ヒステリシス・`--show-provenance` を追加、(R2) `lighting.mode: "lut"` と `lighting.lut`（共有マスターパレット 2〜255 色・色面 `(ownerId, scenePartId, basePaletteIdx)` 一体シフト・法線受光面別ファミリ選択・ワールド空間 `bounceProbe`・2 パス所有権ヒステリシス・`*.lut.png`/`*.indexed.png`/`*.lut.json`/`*.lut.contact.png`・`@pxgraph/runtime PxLutLightingRenderer` WebGL2 `texelFetch` + Canvas2D フォールバック）を追加、(R3) `drawings`/`contacts`/`clips.poses`（`use`/`contacts`/`cadence`/`impact`・`E_POSE_FRAMES`/`E_CONTACT_CONFLICT`/`W_CONTACT_ANCHOR_DRIFT`）/`transitions`（`hubs`/`rules`/`carry`・`smearOnly` 自動生成）・`pxgraph transitions`・`px_transitions`・`@pxgraph/runtime PxTransitionPlayer` を parts 展開後・トポロジカルソート前依存エッジ注入＆到達性保護込みで実装、(D1) `draw.proxyRig`（`front`/`side`/`q34`/`back` からの 3D 交差ハル＋2D チート残差逆算・逆投影レイマーチ穴ゼロ描画・`+Y=上` 3D 法線出力・`--show-proxy`）を追加、(D2) `vfx.fractureEngrave`（フレーム 0 固定破片グラフ・`min(A,B)` 彫り込み線・RGBA+emissive 亀裂・逆変換サンプリング穴ゼロ回転・1 対 1 フォーメーション再編成・`--show-fracture`）を追加、(D3) シーン `couplings[]`（`immersion` 4ch 水面屈折＋メニスカス＋`fgMask` 保護、`yielding` 前後 2 コマンド Z 分割＋押し分け、`interleave` `slots`/`partId` 交互合成＋接触影、`scar` タイルマップ＆エンティティ 4ch 傷・`*.couplings.contact.png`）をキャッシュ非破壊の 3 フェーズ合成前インターセプトで統合した。
- 2027-01-02: Phase 42（商業レベル表現力 II 5 大強化・全 110 ノード / CLI 56 コマンド / MCP 33 ツール）で既存アセット 0 バイト互換および `SHADE_MATERIALS` 8 値厳守・`draw.text`/`jpFont.ts` 0 バイト不変を保ちつつ 5 系統を追加した：(E1) 出自逆追跡・多層赤入れコンパイラ（トップレベル `redlines` & `pxgraph.style.json corrections[]`/`redlineMaxRules`、表面解決ゲート分離による非破壊 `recordSurface`、反事実 3 層帰属 `tone`/`silhouette`/`surfaceGrammar`、境界 6 サンプル＆却下条件絞り込み、単一パス 4 階層スコープ解決、`E_REDLINE_CONFLICT` / `E_REDLINE_REGRESSION` の `--strict` 非依存エラー終了、CST 書戻し＋昇格済み `pixel.patch` 無効化、`pxgraph redline` / `px_redline` / `critique` 赤入れ監査統合）、(E2) 空間バリュー予算＆構造省略ディレクター（シーン `valueDirector`、ワールド座標固定 Detail-LOD 0..3 による albedo+normal+specular 同期＆`emissive > 12` 保護、LUT `valueZone` 連携、コピーオンライト離散パレット行 `outlinePolicy` ＆ゼロ依存ランタイム `applyPxDiscreteOutlineRgba`、4 階調ノタン＆0px 静的背景歩行シマー監査、`compose --audit-value`）、(E3) 形成履歴を持つ広域大筆背景＆到達時刻ウェーブ（シーン `macroBrush` の `R_max` 厳密局所化 BFS・`"tilemap:cx,cy"` ハローチャンクハッシュ＆ドリフト検知・疎差分オーバーレイ、`arrivalWaves[]` の静的 t=0 流れ距離逆算＆ループ折り返し＆`ambient` 手前停止、`compose --audit-macro`）、(E4) 時間再構成・特別作画つきハーモニー静止融解決め絵エンジン（グラフ/シーン共通 `harmony.presets`、合成前 `composite.layers` からの多時刻再構成＆`locks[]`、判別共用体 `specialDrawings`、Core↔Runtime 共通 5 段階フォールバック決定表、完全不透明整数版画スタイル＋`buildFracturePlan` 剥離復帰、5 ティアストレス監査、`pxgraph harmony` / `px_harmony` / `PxHarmonyPlayer`）、(E5) 世界内タイポグラフィ＆台詞・文字芝居エンジン（**110 番目ノード `draw.dialogue`**、`pxgraph.style.json typography`、翻訳耐性 `[beatId]...[/]` 意味タグ＆ロケール間パリティ警告 `W_LOCALE_BEAT_MISMATCH`、同一ビットマップ対を除外した 1× `8×8` 誤読ガード、`DIALOGUE_EXTRA_GLYPHS` による `…`/`〜`/`—`/`『`/`』` 対応、`partIdTable` `dialogue_bubble`/`dialogue_text` 予約、`DIALOGUE_SURFACE_STYLES` による `pixel.weather`/`vfx.fractureEngrave` 直結、シーン `weather.interactWithDialogue` 雨粒飛沫、`render --show-dialogue`、`PxDialogueActor`）。
