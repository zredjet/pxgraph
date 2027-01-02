# pxgraph ノード一覧

このファイルは `pnpm docs:nodes` でノード定義から自動生成されます。手で編集しないでください。

全 110 種。

## `draw.rect`

整数ピクセルの矩形を描く。角丸（radius）・枠線（stroke）・高さプロファイル（profile）に対応。箱・剣の鍔・体・ブロック・UI 枠に使う

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `x` | int | `2` | 左上の X 座標（px） |
| `y` | int | `2` | 左上の Y 座標（px） |
| `w` | int (制限 0..) | `8` | 幅（px）。0 のときは何も描かない |
| `h` | int (制限 0..) | `8` | 高さ（px）。0 のときは何も描かない |
| `radius` | int (制限 0.., 目安 0..16) | `0` | 角丸の切り落とし半径（px）。1 で 4 隅の 1px を落とす |
| `color` | color | `"#ffffff"` | 塗り色（ramp 未指定時に使用。pixel.shade の対象外） |
| `ramp` | ramp | `""` | パレットランプ参照（例: "@steel"）。指定すると pixel.shade でこのランプの陰影が付く |
| `tone` | number (制限 0..1, 目安 0..1) | `0.65` | ramp 指定時の初期明度位置（0=最暗、1=最明） |
| `stroke` | color | `""` | 枠線の色（省略すると枠線なし。明示色として塗られる） |
| `strokeWidth` | int (制限 1.., 目安 1..4) | `1` | 枠線の太さ（px） |
| `profile` | enum ("flat" | "bevel" | "dome" | "ridge" | "cylinderH" | "cylinderV") | `"bevel"` | pixel.shade 用の高さ形状。bevel は角落とし、dome は丸み、flat は均一 |
| `bevelPx` | int (制限 1.., 目安 1..16) | `2` | profile=bevel 時の斜面の幅（px） |
| `height` | int (制限 1..255, 目安 1..255) | `180` | 基準の高さ（1〜255）。高いパーツが上に乗る |
| `wrap` | bool | `false` | true にするとキャンバス端からはみ出た部分を反対側へ折り返す（タイル向け） |

### 例

```json
{
  "type": "draw.rect",
  "x": 3,
  "y": 4,
  "w": 10,
  "h": 6,
  "radius": 1,
  "ramp": "@gold",
  "profile": "bevel"
}
```

## `draw.ellipse`

バウンディングボックス [x, y, w, h] で対称なドット絵の円・楕円を描く。偶数幅でも中央ズレしない。スライムの体・頭・ポーション瓶・盾・宝石に使う

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `x` | int | `2` | 外接矩形の左上 X 座標（px） |
| `y` | int | `2` | 外接矩形の左上 Y 座標（px） |
| `w` | int (制限 0..) | `12` | 横幅（px）。偶数・奇数どちらも左右対称に描かれる |
| `h` | int (制限 0..) | `12` | 縦幅（px）。偶数・奇数どちらも上下対称に描かれる |
| `taperTop` | number (制限 -0.9..0.9, 目安 -0.8..0.8) | `0` | 上側の先細り率（0=標準楕円、0.3〜0.6=スライム・しずく・炎、負値=逆しずく） |
| `flatBottom` | number (制限 0..0.8, 目安 0..0.5) | `0` | 底面の平らさ（0=丸底、0.2〜0.35=接地したスライムやドーム底） |
| `hollow` | bool | `false` | true にすると 1px の中抜きリング（輪郭線のみ）になる |
| `color` | color | `"#ffffff"` | 塗り色（ramp 未指定時に使用。pixel.shade の対象外） |
| `ramp` | ramp | `""` | パレットランプ参照（例: "@slime"）。指定すると pixel.shade で立体陰影が付く |
| `tone` | number (制限 0..1, 目安 0..1) | `0.65` | ramp 指定時の初期明度位置（0=最暗、1=最明） |
| `profile` | enum ("dome" | "flat" | "bevel" | "ridge" | "cylinderH" | "cylinderV") | `"dome"` | pixel.shade 用の高さ形状。既定の dome で自然な球体・しずくの丸みになる |
| `bevelPx` | int (制限 1.., 目安 1..16) | `2` | profile=bevel 時の斜面の幅（px） |
| `height` | int (制限 1..255, 目安 1..255) | `200` | 基準の高さ（1〜255） |
| `wrap` | bool | `false` | true にするとキャンバス端を反対側へ折り返す |

### 例

```json
{
  "type": "draw.ellipse",
  "x": 4,
  "y": 8,
  "w": 16,
  "h": 12,
  "ramp": "@slime",
  "profile": "dome"
}
```

## `draw.line`

ブレゼンハム 1px 線分または太さ付きカプセル線を描く。剣の刃・柄・手足・杖・斜めパーツに使う。width>=2 で profile=ridge にすると刃の中央に稜線が付く

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `from` | vec2 | `[2,13]` | 始点 [x, y]（整数 px） |
| `to` | vec2 | `[13,2]` | 終点 [x, y]（整数 px） |
| `width` | int (制限 1.., 目安 1..16) | `1` | 太さ（px）。1 はブレゼンハム 1px 線、2 以上は丸端または角端の太線 |
| `widthEnd` | int (制限 0.., 目安 0..16) | `0` | 終点側の太さ（px）。0 は始点と同じ太さ。1 以上を指定すると先細り・広がりになる |
| `cap` | enum ("round" | "flat") | `"round"` | width>=2 の端点形状。round は丸端、flat は切り落とし |
| `color` | color | `"#ffffff"` | 塗り色（ramp 未指定時に使用） |
| `ramp` | ramp | `""` | パレットランプ参照（例: "@steel"）。指定すると pixel.shade で陰影が付く |
| `tone` | number (制限 0..1, 目安 0..1) | `0.65` | ramp 指定時の初期明度位置 |
| `profile` | enum ("ridge" | "cylinderH" | "flat" | "bevel" | "dome" | "cylinderV") | `"ridge"` | 高さ形状。ridge は中心軸が最も高い稜線（剣の刃向け）、dome/cylinder は丸み、flat は均一 |
| `height` | int (制限 1..255, 目安 1..255) | `190` | 基準の高さ（1〜255） |
| `wrap` | bool | `false` | true にするとキャンバス端を折り返す |

### 例

```json
{
  "type": "draw.line",
  "from": [
    4,
    11
  ],
  "to": [
    12,
    3
  ],
  "width": 3,
  "ramp": "@steel",
  "profile": "ridge"
}
```

## `draw.polygon`

3 点以上の頂点 [x, y] で囲まれた多角形を整数グリッドで塗りつぶす。宝石・剣先・屋根・マント・岩・盾・結晶に使う

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `points` | points | `[[8,2],[13,6],[11,13],[5,13],[3,6]]` | 頂点 [x, y] の配列（3 点以上。各座標に式を書ける） |
| `color` | color | `"#ffffff"` | 塗り色（ramp 未指定時に使用） |
| `ramp` | ramp | `""` | パレットランプ参照（例: "@gem"）。指定すると pixel.shade で陰影が付く |
| `tone` | number (制限 0..1, 目安 0..1) | `0.65` | ramp 指定時の初期明度位置 |
| `profile` | enum ("bevel" | "flat" | "dome" | "ridge" | "cylinderH" | "cylinderV") | `"bevel"` | 高さ形状。bevel は多面体/結晶向け、dome は丸み、ridge は中央稜線 |
| `bevelPx` | int (制限 1.., 目安 1..16) | `2` | profile=bevel 時の斜面の幅（px） |
| `height` | int (制限 1..255, 目安 1..255) | `190` | 基準の高さ（1〜255） |
| `wrap` | bool | `false` | true にするとキャンバス端を折り返す |

### 例

```json
{
  "type": "draw.polygon",
  "points": [
    [
      8,
      2
    ],
    [
      13,
      6
    ],
    [
      11,
      13
    ],
    [
      5,
      13
    ],
    [
      3,
      6
    ]
  ],
  "ramp": "@gem",
  "profile": "bevel"
}
```

## `draw.bezier`

2 次ベジェ曲線（p0-p1-p2）をピクセルパーフェクト 1px または太さ・先細り付きで描く。尻尾・角・鎌の刃・つる草・マント・髪の毛束に使う

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `p0` | vec2 | `[2,13]` | 始点 [x, y]（px） |
| `p1` | vec2 | `[6,2]` | 制御点 [x, y]（px） |
| `p2` | vec2 | `[13,5]` | 終点 [x, y]（px） |
| `width` | int (制限 1.., 目安 1..12) | `1` | 始点の太さ（px） |
| `widthEnd` | int (制限 0.., 目安 0..12) | `0` | 終点の太さ（px）。0 のときは width と同じ |
| `color` | color | `"#ffffff"` | 塗り色（ramp 未指定時に使用） |
| `ramp` | ramp | `""` | パレットランプ参照。指定すると pixel.shade の対象になる |
| `tone` | number (制限 0..1, 目安 0..1) | `0.65` | ramp 指定時の初期明度位置 |
| `profile` | enum ("ridge" | "dome" | "flat" | "bevel" | "cylinderH" | "cylinderV") | `"ridge"` | 高さ形状 |
| `height` | int (制限 1..255, 目安 1..255) | `190` | 基準の高さ（1〜255） |
| `wrap` | bool | `false` | true にするとキャンバス端を折り返す |

### 例

```json
{
  "type": "draw.bezier",
  "p0": [
    3,
    13
  ],
  "p1": [
    5,
    3
  ],
  "p2": [
    13,
    4
  ],
  "width": 3,
  "widthEnd": 1,
  "ramp": "@steel",
  "profile": "ridge"
}
```

## `draw.capsule`

始点半径 rStart と終点半径 rEnd を持つ丸端テーパーカプセルを描く。手足・棍棒・幹・尻尾・首・触手に使う

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `from` | vec2 | `[6,12]` | 始点 [x, y]（px） |
| `to` | vec2 | `[10,4]` | 終点 [x, y]（px） |
| `rStart` | number (制限 0.4.., 目安 0.5..16) | `2.5` | 始点側の半径（px） |
| `rEnd` | number (制限 0.4.., 目安 0.5..16) | `1.5` | 終点側の半径（px） |
| `color` | color | `"#ffffff"` | 塗り色（ramp 未指定時に使用） |
| `ramp` | ramp | `""` | パレットランプ参照。指定すると pixel.shade の対象になる |
| `tone` | number (制限 0..1, 目安 0..1) | `0.65` | ramp 指定時の初期明度位置 |
| `profile` | enum ("dome" | "ridge" | "bevel" | "flat" | "cylinderH" | "cylinderV") | `"dome"` | 高さ形状。dome で丸い手足・幹、ridge で鋭い角や刃 |
| `height` | int (制限 1..255, 目安 1..255) | `190` | 基準の高さ（1〜255） |
| `wrap` | bool | `false` | true にするとキャンバス端を折り返す |

### 例

```json
{
  "type": "draw.capsule",
  "from": [
    8,
    13
  ],
  "to": [
    8,
    4
  ],
  "rStart": 2.5,
  "rEnd": 1.5,
  "ramp": "@wood",
  "profile": "dome"
}
```

## `draw.path`

Catmull-Rom スプライン曲線による有機シルエット塗りつぶし（closed=true）または太さテーパー付きの有機ストローク（closed=false）を描く。マント・ドラゴンの翼・角・尻尾・髪・枝・大型キャラ造形に使う

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `points` | points | `[[16,4],[26,12],[23,25],[10,26],[6,14]]` | 制御点 [x, y] の配列（3 点以上推奨。各座標に式を書ける） |
| `closed` | bool | `true` | true で閉じた有機シルエットを塗りつぶし、false で開いたテーパー曲線ストロークを描く |
| `tension` | number (制限 0..1, 目安 0..1) | `0.5` | 曲線の丸み（0=直線ポリゴン、0.5=自然な Catmull-Rom 曲線、0.8〜1.0=大きく丸い曲線） |
| `width` | number (制限 1..48, 目安 1..24) | `3` | closed=false 時の始点太さ（px） |
| `widthMid` | number (制限 0..48, 目安 0..24) | `0` | closed=false 時の中央太さ（px。0 なら始点→終点の線形補間、>0 で葉や翼のように中央が膨らむ） |
| `widthEnd` | number (制限 0..48, 目安 0..24) | `0` | closed=false 時の終点太さ（px。0 なら width と同じ、1 で尻尾や角のように先細り） |
| `color` | color | `"#ffffff"` | 塗り色（ramp 未指定時に使用） |
| `ramp` | ramp | `""` | パレットランプ参照（例: "@cloak"）。指定すると pixel.shade で立体陰影が付く |
| `tone` | number (制限 0..1, 目安 0..1) | `0.65` | ramp 指定時の初期明度位置 |
| `profile` | enum ("dome" | "ridge" | "bevel" | "flat" | "cylinderH" | "cylinderV") | `"dome"` | 高さ形状。closed=true の dome/ridge は実際の有機輪郭からの内側距離場で自然な立体感を作る |
| `bevelPx` | int (制限 1.., 目安 1..16) | `3` | profile=bevel 時の斜面幅（px） |
| `height` | int (制限 1..255, 目安 1..255) | `195` | 基準の高さ（1〜255） |
| `wrap` | bool | `false` | true にするとキャンバス端を折り返す |

### 例

```json
{
  "type": "draw.path",
  "points": [
    [
      8,
      28
    ],
    [
      14,
      14
    ],
    [
      24,
      8
    ],
    [
      30,
      14
    ],
    [
      22,
      24
    ]
  ],
  "closed": true,
  "tension": 0.5,
  "ramp": "@cloak",
  "profile": "dome"
}
```

## `draw.metaball`

複数の球（メタボール）を滑らかな距離場で融合し、有機的なシルエットと自然な 3D 表面高さマップを一括生成する。炎・雲・樹冠・モンスター体幹・スライム・煙に最適

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `points` | points | `[[12,18],[18,16],[15,11]]` | メタボール中心座標 [x, y] の配列（各座標に式を書ける） |
| `radius` | number (制限 1..64, 目安 1.5..32) | `6` | 始点（または共通）のメタボール半径（px） |
| `radiusEnd` | number (制限 0..64, 目安 0..32) | `0` | 終点側の半径（px。0 ならすべて radius と同じ。炎・尻尾・首から胴体などへ自動テーパー可能） |
| `radiusJitter` | number (制限 0..0.8, 目安 0..0.6) | `0` | 各球の半径の決定的ランダム揺らぎ（0〜0.6。雲や樹冠を自然に見せる） |
| `threshold` | number (制限 0.1..5, 目安 0.4..2.5) | `1` | 融合しきい値（下げると太く強くくっつき、上げると細く締まる） |
| `smoothness` | number (制限 1..5, 目安 1.2..3.5) | `2` | 距離場の減衰指数（2.0 が標準的な柔らかい融合、大きいほど球が独立しやすい） |
| `color` | color | `"#ffffff"` | 塗り色（ramp 未指定時に使用） |
| `ramp` | ramp | `""` | パレットランプ参照（例: "@leaf"）。指定すると有機的な高さに沿って pixel.shade が掛かる |
| `tone` | number (制限 0..1, 目安 0..1) | `0.65` | ramp 指定時の初期明度位置 |
| `profile` | enum ("dome" | "ridge" | "flat") | `"dome"` | 高さ形状。dome は距離場から連続 3D 球面高さを算出する |
| `height` | int (制限 1..255, 目安 1..255) | `210` | 頂点の高さ（1〜255） |
| `seed` | int (目安 0..9999) | `1` | radiusJitter 用シード |
| `wrap` | bool | `false` | true にするとキャンバス端を折り返す |

### 例

```json
{
  "type": "draw.metaball",
  "points": [
    [
      16,
      22
    ],
    [
      12,
      17
    ],
    [
      20,
      17
    ],
    [
      16,
      12
    ]
  ],
  "radius": 6,
  "threshold": 1,
  "ramp": "@leaf"
}
```

## `draw.sdf`

2D 距離場（SDF）で複数プリミティブ（circle/box/roundedBox/capsule/polygon/ring/star/crescent）を滑らか融合（smoothUnion）・彫り込み減算（subtract/smoothSubtract）・積（intersect）・中空殻（onion）・境界ノイズ変位で合成し、段差ゼロの連続高さマップと厳密解析法線（normalOverride）を同時出力する

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `shapes` | sdfShapes | `[{"kind":"circle","pos":[16,16],"r":8},{"kind":"circle","op":"smoothUnion","smoothK":3,"pos":[23,16],"r":6}]` | 2D SDF 形状配列（kind: circle|box|roundedBox|capsule|polygon|ring|star|crescent, op: union|smoothUnion|subtract|smoothSubtract|intersect, smoothK, pos, to, size, r, r2, angle, points, spikes, cutOffset, onion, ramp） |
| `onion` | number (制限 0..32, 目安 0..12) | `0` | 合成後の最終形状を中空殻（枠）にする厚み（px。0 で塗りつぶし） |
| `noiseAmp` | number (制限 0..16, 目安 0..6) | `0` | 輪郭の有機ノイズ変位量（px。0.6〜2.0 で岩肌・溶岩・雲・苔の自然な揺らぎが出る） |
| `noiseFreq` | number (制限 0.01..4, 目安 0.05..1.5) | `0.25` | 境界ノイズの空間周波数 |
| `seed` | int (目安 0..9999) | `1` | 境界ノイズ用シード |
| `color` | color | `"#ffffff"` | 塗り色（ramp 未指定時に使用） |
| `ramp` | ramp | `""` | 既定のパレットランプ参照（例: "@armor"）。各 shape の ramp で部位別に上書き可能 |
| `tone` | number (制限 0..1, 目安 0..1) | `0.65` | ramp 指定時の初期明度位置 |
| `profile` | enum ("dome" | "bevel" | "ridge" | "flat") | `"dome"` | 解析的距離場からの 3D 高さ＆法線形状（dome=滑らかな球面肉付け / bevel=彫刻ベベル / ridge=稜線 / flat=平坦） |
| `bevelPx` | number (制限 0.5..64, 目安 0.5..24) | `5` | 外周から頂点高さへ立ち上がる丸み・斜面の幅（px） |
| `height` | int (制限 1..255, 目安 1..255) | `215` | 頂点の基準高さ（1〜255） |
| `writeNormal` | bool | `true` | true（既定）にすると連続 SDF 勾配から厳密解析法線（normalOverride）を書き込み、後段 pixel.shade v2 で段差・バンディングゼロの立体陰影になる |

### 例

```json
{
  "type": "draw.sdf",
  "shapes": [
    {
      "kind": "roundedBox",
      "pos": [
        24,
        24
      ],
      "size": [
        26,
        30
      ],
      "r2": 6
    },
    {
      "kind": "circle",
      "op": "smoothUnion",
      "smoothK": 4,
      "pos": [
        24,
        37
      ],
      "r": 7
    },
    {
      "kind": "star",
      "op": "smoothSubtract",
      "smoothK": 1.2,
      "pos": [
        24,
        22
      ],
      "r": 7,
      "r2": 3,
      "spikes": 5
    }
  ],
  "ramp": "@armor",
  "profile": "dome",
  "bevelPx": 6
}
```

## `draw.arc`

角度範囲と両端テーパー付きの円弧・楕円弧・三日月・リング・扇形を描く。剣の斬撃スラッシュ、三日月、魔法陣、アーチ、UI ゲージに使う

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `cx` | number | `16` | 中心 X 座標（px） |
| `cy` | number | `16` | 中心 Y 座標（px） |
| `rx` | number (制限 1..256, 目安 1..128) | `11` | 横半径（px） |
| `ry` | number (制限 1..256, 目安 1..128) | `11` | 縦半径（px） |
| `startAngle` | number (目安 -360..360) | `-60` | 開始角度（度。0=右、90=下、-90=上） |
| `endAngle` | number (目安 -360..720) | `120` | 終了角度（度。startAngle より大きいと時計回り） |
| `thickness` | number (制限 1..64, 目安 1..32) | `4` | 弧の最大太さ（px） |
| `taperStart` | number (制限 0..1, 目安 0..1) | `0.8` | 始点側の先細り率（0=角切り、1=先端 0px の三日月） |
| `taperEnd` | number (制限 0..1, 目安 0..1) | `0.8` | 終点側の先細り率（0=角切り、1=先端 0px の三日月） |
| `filled` | bool | `false` | true にすると中心から弧まで扇形に塗りつぶす |
| `color` | color | `"#ffffff"` | 塗り色（ramp 未指定時に使用） |
| `ramp` | ramp | `""` | パレットランプ参照（例: "@magic"）。指定すると pixel.shade で陰影が付く |
| `tone` | number (制限 0..1, 目安 0..1) | `0.7` | ramp 指定時の初期明度位置 |
| `profile` | enum ("ridge" | "dome" | "bevel" | "flat" | "cylinderH" | "cylinderV") | `"ridge"` | 高さ形状（ridge で三日月・刃の稜線が出る） |
| `height` | int (制限 1..255, 目安 1..255) | `205` | 基準の高さ（1〜255） |
| `wrap` | bool | `false` | true にするとキャンバス端を折り返す |

### 例

```json
{
  "type": "draw.arc",
  "cx": 16,
  "cy": 16,
  "rx": 12,
  "ry": 12,
  "startAngle": -75,
  "endAngle": 95,
  "thickness": 5,
  "taperStart": 1,
  "taperEnd": 1,
  "ramp": "@steel",
  "profile": "ridge"
}
```

## `draw.gradient`

パレットランプと秩序ディザ（Bayer / 市松）によるドット絵グラデーションを描く。空・夕焼け・オーラ・水面深さ・背景パネルのベースに使う

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("linear" | "radial" | "diamond") | `"linear"` | グラデーション形状（linear=直線 / radial=円形放射 / diamond=ひし形放射） |
| `from` | vec2 | `[0,0]` | 開始座標 [x, y]（radial/diamond では中心座標） |
| `to` | vec2 | `[0,32]` | 終了座標 [x, y]（radial/diamond では外縁座標） |
| `ramp` | ramp | `""` | パレットランプ参照（例: "@sky"）。指定するとランプの各色をディザで滑らかに繋ぐ |
| `colorA` | color | `"#262b44"` | ramp 未指定時の開始色 |
| `colorB` | color | `"#feae34"` | ramp 未指定時の終了色 |
| `steps` | int (制限 2..32, 目安 2..16) | `4` | ramp 未指定時の色段階数 |
| `dither` | enum ("none" | "checker" | "bayer2" | "bayer4") | `"bayer4"` | 色境界に掛けるドット絵ディザ（bayer4 は滑らか、checker はレトロ 16-bit 風） |
| `ditherSpread` | number (制限 0..1, 目安 0..1) | `0.7` | ディザ帯の幅（0〜1） |
| `height` | int (制限 1..255, 目安 1..255) | `128` | 高さ値（1〜255） |
| `reverse` | bool | `false` | true にするとグラデーション方向を反転する |

### 例

```json
{
  "type": "draw.gradient",
  "mode": "linear",
  "from": [
    0,
    0
  ],
  "to": [
    0,
    32
  ],
  "ramp": "@sky",
  "dither": "bayer4"
}
```

## `draw.tree`

32×32〜64×64 向けのプロシージャル RPG 樹木・大樹・茂みプロップを一括生成する。根張り・樹皮筋入り幹・枝・多層葉クラスターに加え、木漏れ日クラスター（dapple）・葉房ごとの位相差風そよぎループ（swayAmp）・桜花/木の実アクセント（blossomColor）・葉房 3D 球塊法線（writeNormal）に対応。

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `cx` | int | `24` | 幹の中心 X 座標（px） |
| `baseY` | int | `44` | 根元の Y 座標（px） |
| `trunkW` | int (制限 1..48, 目安 2..24) | `7` | 幹の太さ（px） |
| `trunkH` | int (制限 2..128, 目安 4..64) | `18` | 幹の高さ（px） |
| `rootFlare` | number (制限 0..2, 目安 0..1.5) | `0.65` | 根元の広がり具合 |
| `canopyW` | int (制限 4..128, 目安 8..96) | `32` | 樹冠の横幅（px） |
| `canopyH` | int (制限 4..128, 目安 8..96) | `24` | 樹冠の縦幅（px） |
| `clusters` | int (制限 1..24, 目安 3..16) | `7` | 葉の房クラスター数 |
| `leafDetail` | number (制限 0..1, 目安 0..1) | `0.45` | 葉縁の有機的なギザつき・葉群ディテール量 |
| `dapple` | number (制限 0..1, 目安 0..1) | `0` | 樹冠内の木漏れ日ハイライトクラスター強度（0=既存互換オフ、0.4〜0.85 で柔らかな木漏れ日塊を追加） |
| `swayAmp` | number (制限 0..12, 目安 0..5) | `0` | 葉房ごとの位相差付きシームレス風そよぎ振幅（px。0=静止既存互換、0.8〜2.0 で自然な枝葉そよぎ） |
| `blossomColor` | color | `""` | 桜花・紅葉・木の実アクセントの色（blossomDensity > 0 と併用） |
| `blossomDensity` | number (制限 0..1, 目安 0..1) | `0` | 樹冠に咲かせる花／果実クラスターの密度（0=オフ、0.35〜0.8 で華やかな桜大樹や実りの樹） |
| `blossomEmissive` | int (制限 0..255, 目安 0..255) | `0` | 花／果実アクセントの HD-2D 自発光強度（0=非発光） |
| `writeNormal` | bool | `false` | true にすると葉房の 3D 球塊法線と幹の円柱法線を normalOverride へ書き込み、pixel.shade v2 や HD-2D 法線を滑らかにする |
| `trunkRamp` | ramp | `""` | 幹・枝の明暗ランプ（例: "@bark"） |
| `leafRamp` | ramp | `""` | 葉の明暗ランプ（例: "@leaf"） |
| `trunkColor` | color | `"#6e4730"` | trunkRamp 未指定時の幹色 |
| `leafColor` | color | `"#3d8c40"` | leafRamp 未指定時の葉色 |
| `seed` | int (目安 0..9999) | `7` | 樹形・葉房配置の決定的シード |

### 例

```json
{
  "type": "draw.tree",
  "cx": 24,
  "baseY": 44,
  "trunkW": 7,
  "trunkH": 18,
  "canopyW": 32,
  "canopyH": 24,
  "clusters": 7,
  "dapple": 0.6,
  "swayAmp": 1.2,
  "blossomColor": "#ffd6ea",
  "blossomDensity": 0.55,
  "writeNormal": true,
  "trunkRamp": "@bark",
  "leafRamp": "@leaf",
  "seed": 7
}
```

## `draw.cloud`

ボリューメトリック積乱雲（cumulus）・たなびく層雲（stratus）・嵐雲（storm）を描くプロシージャル雲ノード。球塊 3D 法線による上面暖ハイライト・丸いモコモコ陰影・平らな寒色底面・横スクロール完全ループ・芸術ディザ対応。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（空グラデーション等。省略時は透明キャンバスへ雲のみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("cumulus" | "stratus" | "storm") | `"cumulus"` | 雲の造形スタイル（cumulus=入道雲・積乱雲 / stratus=たなびく層雲 / storm=重厚な嵐雲）。 |
| `cx` | number (制限 -1..1024, 目安 -1..512) | `-1` | 雲の中心 X（負値でキャンバス中央）。 |
| `cy` | number (制限 -1..1024, 目安 -1..512) | `-1` | 雲の中心 Y（負値でキャンバス中央）。 |
| `width` | int (制限 6..1024, 目安 8..512) | `48` | 雲の横幅（px）。 |
| `height` | int (制限 4..512, 目安 6..256) | `22` | 雲の高さ（px）。 |
| `puffs` | int (制限 2..48, 目安 3..24) | `8` | モコモコ球塊（パフ）の個数。 |
| `flatBottom` | number (制限 0..1, 目安 0..1) | `0.78` | 底面の平らさ（0=全周丸い、0.7〜0.9=積乱雲らしい平らな底面）。 |
| `light` | vec2 | `[-0.55,-0.85]` | 太陽光方向 [lx, ly]（左上が既定）。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"blueNoise"` | 雲の階調境界ディザ方式（blueNoise で格子感ゼロの柔らかな雲肌）。 |
| `scroll` | number (制限 -16..16, 目安 -4..4) | `0` | 1 ループ（t=0..1）あたりの横スクロール周期数（整数値でキャンバス幅を完全シームレスループ）。 |
| `ramp` | ramp | `""` | 雲の明暗ランプ（寒色底影→白中調→暖ハイライト頂。省略時はスタイル既定）。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 球塊配置の決定論シード。 |

### 例

```json
{
  "type": "draw.cloud",
  "style": "cumulus",
  "cx": 48,
  "cy": 26,
  "width": 56,
  "height": 26,
  "puffs": 9,
  "dither": "blueNoise",
  "ramp": "@cloud"
}
```

## `draw.mountain`

決定論的リッジ造形による多層アルプス・岩峰・メサ・火山連峰ジェネレータ。山頂から蛇行して降りる尾根稜線で太陽光側と影側を鮮明に分け、雪線・岩肌ディザ・横スクロール完全ループ・実 3D 法線マップ（normalOverride）を 1 ノードで描画する。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（空グラデーション・遠景雲等。省略時は透明キャンバスへ山脈のみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("alpine" | "craggy" | "mesa" | "volcanic") | `"alpine"` | 山脈の地形スタイル（alpine=鋭い雪山連峰 / craggy=険しいファンタジー岩峰 / mesa=階段状の断崖台地 / volcanic=裾野の広い成層火山）。 |
| `baseY` | int (制限 -1..1024, 目安 -1..512) | `-1` | 山麓の底辺 Y 座標（負値でキャンバス最下端）。 |
| `peakHeight` | int (制限 4..512, 目安 8..256) | `34` | 底辺から主峰山頂までの最大高さ（px）。 |
| `ridges` | int (制限 1..6, 目安 1..4) | `2` | 奥から手前へ重なる山脈の層数（2〜3 で遠近感のある連峰）。 |
| `peaks` | int (制限 1..24, 目安 1..10) | `3` | キャンバス幅あたりの主峰数。 |
| `jaggedness` | number (制限 0..1, 目安 0..1) | `0.45` | 稜線と岩肌の険しさ・ギザつき度合い（0=滑らか、0.4〜0.7=絵画的岩峰）。 |
| `snowLine` | number (制限 0..1.2, 目安 0.15..1.1) | `0.62` | 雪が積もる標高割合（0..1。1.0 以上で冠雪なし。日向・尾根筋へ自然に雪が垂れ下がる）。 |
| `light` | vec2 | `[-0.72,-0.68]` | 太陽光方向 [lx, ly]（既定 [-0.72, -0.68] で左斜面が明るく右斜面が深い影に落ちる）。 |
| `ramp` | ramp | `""` | 山肌岩盤の明暗ランプ（省略時は既定の青灰アルプス岩ランプ）。 |
| `snowRamp` | ramp | `""` | 冠雪部分の明暗ランプ（影雪の氷青→日向雪の白。省略時は既定の 3 段雪ランプ）。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"blueNoise"` | 岩肌・雪線境界のディザ方式（blueNoise で自然な岩粒表現）。 |
| `scroll` | number (制限 -16..16, 目安 -4..4) | `0` | 1 ループ（t=0..1）あたりの横スクロール周期数（整数値で完全シームレスループ）。 |
| `tile` | bool | `false` | true にすると左右端がシームレスに折り返す連続山脈にする。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 峰配置と尾根形状の決定論シード。 |

### 例

```json
{
  "type": "draw.mountain",
  "style": "alpine",
  "peakHeight": 36,
  "ridges": 2,
  "peaks": 3,
  "snowLine": 0.58,
  "dither": "blueNoise",
  "ramp": "@mountain",
  "snowRamp": "@snow"
}
```

## `draw.vine`

カテナリー懸垂線（hanging）・壁面這い上がり（climbing）・垂下カーテン（drape）に沿って有機的な葉塊クラスター・小花／光る蕾・シームレス風揺れループを描くプロシージャルツタノード。孤立 1px ゼロの絵画的リーフ造形＋実法線出力対応。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（石壁・アーチ・崖等。省略時は透明キャンバスへツタのみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("hanging" | "climbing" | "drape") | `"hanging"` | ツタの生え方（hanging=2点間のカテナリー垂れ下がり / climbing=壁を這い上がる蔦 / drape=上辺から垂れ下がる複数ツル）。 |
| `from` | vec2 | `[6,8]` | 始点アンカー [x, y]（hanging/drape では左端、climbing では根元）。 |
| `to` | vec2 | `[42,10]` | 終点アンカー [x, y]（hanging/drape では右端、climbing では先端）。 |
| `sag` | number (制限 0..256, 目安 0..96) | `10` | 垂れ下がり深さ（hanging=懸垂のたわみ px / climbing=蛇行振れ幅 px / drape=垂下ツルの基準長さ px）。 |
| `strands` | int (制限 1..24, 目安 1..10) | `2` | ツルの本数（hanging=重ねガーランド本数 / drape=垂下ツル本数 / climbing=主幹＋側枝数）。 |
| `thickness` | int (制限 1..8, 目安 1..4) | `1` | ツルの茎の太さ（px）。 |
| `leafDensity` | number (制限 0..1, 目安 0..1) | `0.72` | 葉塊クラスターの密度（0=茎のみ、0.6〜0.85=豊かな葉群）。 |
| `leafSize` | int (制限 1..10, 目安 1..6) | `3` | 葉クラスターの基準半径（px。2〜3 で塊感のあるドット絵リーフ）。 |
| `flowerColor` | color | `""` | 小花や光る蕾のアクセント色（省略時は花なし）。 |
| `flowerDensity` | number (制限 0..1, 目安 0..1) | `0.3` | flowerColor 指定時の花クラスター出現率（0..1）。 |
| `flowerEmissive` | int (制限 0..255, 目安 0..255) | `0` | 小花／ランタン蕾の HD-2D 自発光強度（0=非発光、180〜255 で pixel.bloom 連動発光）。 |
| `sway` | number (制限 0..32, 目安 0..10) | `1.5` | 風揺れの最大振幅（px。固定端は動かず完全シームレスループする）。 |
| `light` | vec2 | `[-0.6,-0.8]` | 葉塊の明暗を付ける太陽光方向 [lx, ly]。 |
| `stemRamp` | ramp | `""` | 茎の明暗ランプ（省略時は既定の暗オリーブ茎ランプ）。 |
| `leafRamp` | ramp | `""` | 葉塊の明暗ランプ（省略時は既定の 4 段深緑リーフランプ）。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 葉配置と揺らぎの決定論シード。 |

### 例

```json
{
  "type": "draw.vine",
  "mode": "hanging",
  "from": [
    6,
    8
  ],
  "to": [
    58,
    10
  ],
  "sag": 12,
  "strands": 2,
  "leafSize": 3,
  "flowerColor": "#ff9cc4",
  "sway": 1.8
}
```

## `draw.drape`

肩留め・吊り環などのピン座標（pins）から重力方向へ放射する布ドレープ皺を、連続 heightMap と厳密 3D 法線（normalOverride）付きでスカルプト生成する。後段 pixel.shade v2（velvet/cloth）へ渡すだけで手描き名作級の立体マント・カーテン・垂れ幕・マフラーになる。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（省略時は透明キャンバスへ布のみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("cape" | "curtain" | "banner" | "scarf") | `"cape"` | 布の形状スタイル（cape=裾広がりのマント・クローク / curtain=縦ひだのカーテン / banner=先細り・燕尾の垂れ幕 / scarf=横へなびくマフラー）。 |
| `pins` | points | `[[16,10],[40,10]]` | 布を上端で固定するピン留め座標 [x, y] の配列（2 点以上推奨。式・アニメ対応）。 |
| `length` | int (制限 4..512, 目安 6..256) | `34` | ピン留めラインから裾までの垂下長さ（px）。 |
| `flare` | number (制限 -0.9..3, 目安 -0.6..1.5) | `0.35` | 裾の広がり率（正値でマントのように広がり、負値で旗のように先細る）。 |
| `folds` | int (制限 1..24, 目安 1..14) | `5` | ピンから放射する立体ひだ（プリーツ）の本数。 |
| `foldDepth` | number (制限 0..2.5, 目安 0.05..1.5) | `0.78` | ひだの立体起伏の深さ（heightMap と 3D 法線勾配の強さ）。 |
| `wind` | number (制限 -64..64, 目安 -20..20) | `0` | 風による裾の横なびきオフセット（px。正で右、負で左）。 |
| `waveAmp` | number (制限 0..24, 目安 0..8) | `1.5` | 完全シームレスループする布の波打ち振幅（px）。 |
| `waveSpeed` | number (制限 0..12, 目安 0..4) | `1` | 1 ループ（t=0..1）あたりの波の進行周期数（整数値で完全ループ）。 |
| `trimColor` | color | `""` | 裾に沿う装飾トリム帯の色（例: 金縁。省略時はトリムなし）。 |
| `trimWidth` | int (制限 1..16, 目安 1..6) | `2` | 裾トリム帯の幅（px）。 |
| `ramp` | ramp | `""` | 布の明暗ランプ（指定すると rampId を保持し後段 pixel.shade v2 の velvet/cloth でさらに立体化できる）。 |
| `preShade` | bool | `true` | true にすると単体でも立体的に見えるよう 3D ひだ法線で初期陰影を塗る（rampId/normalOverride はそのまま保持）。 |
| `light` | vec2 | `[-0.6,-0.8]` | preShade=true 時の初期光源方向 [lx, ly]。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"none"` | preShade=true 時の階調ディザ方式。 |
| `writeNormal` | bool | `true` | true（既定）で連続ひだ高さ場の解析 3D 法線を normalOverride へ書き込み、pixel.shade v2 と HD-2D 法線マップを滑らかにする。 |
| `height` | int (制限 1..255, 目安 1..255) | `205` | 基準高さ（1〜255）。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | ひだの微細揺らぎシード。 |

### 例

```json
{
  "type": "draw.drape",
  "style": "cape",
  "pins": [
    [
      16,
      12
    ],
    [
      40,
      12
    ]
  ],
  "length": 36,
  "flare": 0.42,
  "folds": 6,
  "foldDepth": 0.85,
  "waveAmp": 1.5,
  "trimColor": "#f0c864",
  "ramp": "@cape"
}
```

## `draw.arch`

ゴシック尖頭アーチ（gothicArch）・ステンドグラスのバラ窓（roseWindow・emissive 発光対応）・縦溝フルーティング石柱（pillar）・城壁狭間（battlement）・槍先錬鉄柵（fence）を立体 heightMap ＆解析 3D 法線（normalOverride）付きで生成する聖堂建築ノード。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（壁面・背景・別建築パーツ等。省略時は透明キャンバスへ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("gothicArch" | "roseWindow" | "pillar" | "battlement" | "fence") | `"gothicArch"` | 建築ディテール種別（gothicArch=尖頭アーチ＆要石 / roseWindow=放射鉛桟＆ステンドグラス / pillar=柱頭・縦溝石柱・台座 / battlement=城壁狭間＆石積み / fence=槍先錬鉄柵＆渦巻き装飾）。 |
| `x` | int | `8` | 外接矩形の左上 X 座標（px）。 |
| `y` | int | `6` | 外接矩形の左上 Y 座標（px）。 |
| `w` | int (制限 6..512, 目安 8..256) | `48` | 幅（px）。 |
| `h` | int (制限 6..512, 目安 8..256) | `52` | 高さ（px）。 |
| `archThickness` | int (制限 1..32, 目安 2..16) | `5` | アーチ石枠・バラ窓外環・石柱軸の基準厚み（px）。 |
| `spokes` | int (制限 2..24, 目安 3..16) | `8` | 反復数（roseWindow=放射鉛桟数 / pillar=縦溝フルーティング数 / battlement=胸壁の凹凸数 / fence=槍先柵の本数）。 |
| `pointedness` | number (制限 0..1, 目安 0..1) | `0.55` | gothicArch の尖頭度合い（0=半円ロマネスク、0.45〜0.7=優美なゴシック尖頭アーチ）。 |
| `fillInterior` | bool | `true` | true にすると gothicArch の奥壁シャドウや roseWindow のステンドグラス色面を塗りつぶす。 |
| `ramp` | ramp | `""` | 石材または錬鉄の明暗ランプ（省略時は既定のゴシック石／錬鉄ランプ）。 |
| `glassColorA` | color | `"#3d96ff"` | roseWindow ステンドグラス主色（青系推奨）。 |
| `glassColorB` | color | `"#e8487e"` | roseWindow ステンドグラス副色（紅紫系推奨）。 |
| `glassColorC` | color | `"#ffd254"` | roseWindow 中心メダリオン＆外縁宝石色（黄金系推奨）。 |
| `glassEmissive` | int (制限 0..255, 目安 0..255) | `215` | roseWindow ステンドグラスの HD-2D 自発光強度（0=非発光、180〜255 で pixel.bloom と連動発光）。 |
| `backColor` | color | `"#161428"` | gothicArch / battlement 狭間の奥壁シャドウ色。 |
| `preShade` | bool | `true` | true にすると単体でも彫刻的な立体陰影を描画（rampId / normalOverride は保持し後段 pixel.shade v2 とシームレス連携）。 |
| `light` | vec2 | `[-0.65,-0.76]` | preShade=true 時の光源方向 [lx, ly]。 |
| `writeNormal` | bool | `true` | true（既定）で石枠・柱・錬鉄の解析 3D 法線を normalOverride へ書き込む。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 石目・目地微調整の決定論シード。 |

### 例

```json
{
  "type": "draw.arch",
  "style": "roseWindow",
  "x": 12,
  "y": 8,
  "w": 40,
  "h": 40,
  "spokes": 8,
  "ramp": "@stone",
  "glassColorA": "#3d96ff",
  "glassColorB": "#e8487e",
  "glassColorC": "#ffd254",
  "glassEmissive": 220
}
```

## `draw.water`

岸辺の白波フォーム帯・完全ループの水平ピクセル水紋＆きらめき・浮き蓮葉＆睡蓮・深度グラデーション・高 Specular / 法線マップを一括生成する動的ピクセル水面ノード（pond / topDown / side 対応）。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（地面・岸辺・風景等。省略時は透明キャンバスへ水面のみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("pond" | "topDown" | "side") | `"pond"` | 水面の表現形式（pond=有機的な楕円池＋全周岸辺フォーム / topDown=見下ろし角丸水面＋岸辺白波 / side=横視点の波打つ水面断面＋水中光条）。 |
| `x` | int | `6` | 水面の左上 X 座標（px）。 |
| `y` | int | `28` | 水面の左上 Y 座標（px）。 |
| `w` | int (制限 6..1024, 目安 8..512) | `52` | 水面の幅（px）。 |
| `h` | int (制限 4..512, 目安 6..256) | `28` | 水面の高さ（px）。 |
| `foamWidth` | number (制限 0..16, 目安 0..8) | `2` | 岸辺または水面表層の白波フォーム帯の幅（px。0 で白波なし）。 |
| `waveSpeed` | number (制限 0..12, 目安 0..4) | `1` | 1 ループ（t=0..1）あたりの波紋・きらめき周期数（整数値で完全シームレスループ）。 |
| `waveScale` | number (制限 0.25..6, 目安 0.4..3) | `1` | 水紋ストロークの間隔・密度スケール。 |
| `glint` | number (制限 0..1, 目安 0..1) | `0.65` | 水面のきらめき・水平ハイライト水紋の強さ（0..1）。 |
| `lilies` | int (制限 0..24, 目安 0..12) | `3` | 水面に浮かぶ蓮の葉クラスターの数（0 でなし。一部に睡蓮の小花を添える）。 |
| `ramp` | ramp | `""` | 深部→浅瀬の水色ランプ（省略時は既定の 4 段 RPG 水色ランプ）。 |
| `foamColor` | color | `"#eef8ff"` | 岸辺フォームおよびきらめきハイライトの色。 |
| `lilyRamp` | ramp | `""` | 浮かぶ蓮の葉の緑ランプ（省略時は既定の 3 段蓮葉ランプ）。 |
| `lotusColor` | color | `"#ffa6cc"` | 蓮の葉に乗る睡蓮の花の色（省略時は葉のみ）。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"blueNoise"` | 水深グラデーションのディザ方式。 |
| `specular` | int (制限 0..255, 目安 0..255) | `215` | 水面の HD-2D Specular（光沢）強度。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 岸辺形状・水紋・蓮葉配置の決定論シード。 |

### 例

```json
{
  "type": "draw.water",
  "mode": "pond",
  "x": 6,
  "y": 30,
  "w": 52,
  "h": 26,
  "foamWidth": 2,
  "glint": 0.7,
  "lilies": 3,
  "ramp": "@water"
}
```

## `draw.eye`

RPG ポートレート・キャラクター用の表現豊かな瞳・上まつ毛・眉・キャッチライト・頬紅（anime / pixel / fierce / serpent / glowing × 7 感情＋視線 lookDir＋両目対称 pair＋自発光魔眼）を半透明ゼロで描く。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（顔パーツ等の上へ直接重ねられる） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("anime" | "pixel" | "fierce" | "serpent" | "glowing") | `"anime"` | 瞳スタイル（anime=多段虹彩＆二重ハイライト / pixel=小型キャラ向け 2〜3px / fierce=鋭い戦士の吊り目 / serpent=縦スリット竜・魔族眼 / glowing=自発光精霊・魔眼）。 |
| `emotion` | enum ("neutral" | "happy" | "angry" | "sad" | "surprised" | "wink" | "closed") | `"neutral"` | 表情プリセット（neutral / happy / angry / sad / surprised / wink / closed）。 |
| `x` | int (制限 -128..1024, 目安 0..512) | `28` | 中心 X（pair=true 時は両目の中央、false 時は単眼中心）。 |
| `y` | int (制限 -128..1024, 目安 0..512) | `22` | 瞳の中心 Y（px）。 |
| `eyeW` | int (制限 2..48, 目安 2..20) | `6` | 片目の横幅（px。pixel は 2〜3、anime ポートレートは 5〜8 が最適）。 |
| `eyeH` | int (制限 2..40, 目安 2..16) | `5` | 片目の縦高さ（px）。 |
| `pair` | bool | `true` | true で左右対称に両目と眉を自動配置、false で単眼のみ描く。 |
| `spacing` | int (制限 0..256, 目安 1..40) | `6` | pair=true 時の左右の内目頭の間隔（px）。 |
| `lookDir` | vec2 | `[0,0]` | 視線オフセット [dx, dy]（-1..1 推奨。アニメ式で左右に視線を動かせる）。 |
| `irisRamp` | ramp | `""` | 虹彩の暗→中→明ランプ（省略時は既定の蒼色宝石虹彩）。 |
| `lashColor` | color | `"#161028"` | 上まつ毛・瞳孔・眉の濃いインク色。 |
| `scleraColor` | color | `"#f4f4fc"` | 白目（強膜）の色。 |
| `highlightColor` | color | `"#ffffff"` | 瞳キャッチライト（光沢ハイライト）の色。 |
| `browOffset` | int (制限 0..24, 目安 0..8) | `2` | 上まつ毛から眉までの距離（px。0 で眉なし）。 |
| `blushColor` | color | `""` | 任意の頬紅カラー（指定すると両目の外下に 2px 頬紅を描く）。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `0` | HD-2D 自発光強度（glowing/serpent 魔眼・竜眼で pixel.bloom 連動）。 |
| `height` | int (制限 1..255, 目安 1..255) | `244` | 高さマップ基準値（顔パーツより手前を推奨）。 |

### 例

```json
{
  "type": "draw.eye",
  "style": "anime",
  "emotion": "neutral",
  "x": 28,
  "y": 22,
  "eyeW": 6,
  "eyeH": 5,
  "pair": true,
  "spacing": 6,
  "lookDir": [
    0,
    0
  ],
  "irisRamp": "@gem",
  "lashColor": "@ink"
}
```

## `draw.hair`

分け目付き前髪（bangs）・ポニーテール（ponytail）・ツインテール（twinTails）・ロング流し髪（flowing）・英雄ツンツン髪（spiky）・編み込み三つ編み（braid）を、テーパー毛束・接線 3D 法線（normalOverride）・完全ループ風揺れ付きで造形する。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（顔や頭部の上／背後へ合成する） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("bangs" | "ponytail" | "twinTails" | "flowing" | "spiky" | "braid") | `"bangs"` | 髪型スタイル（bangs / ponytail / twinTails / flowing / spiky / braid）。 |
| `cx` | number (制限 -128..1024, 目安 0..512) | `28` | 頭頂／結び目の中心 X（px）。 |
| `cy` | number (制限 -128..1024, 目安 0..512) | `14` | 頭頂／結び目の基準 Y（px）。 |
| `width` | number (制限 2..512, 目安 4..128) | `20` | 全体の横広がり幅（px）。 |
| `length` | number (制限 2..512, 目安 4..128) | `18` | 毛束のドロップ長さ／伸び（px）。 |
| `strands` | int (制限 2..24, 目安 2..12) | `5` | 造形する毛束・房の本数。 |
| `parting` | number (制限 -0.9..0.9, 目安 -0.6..0.6) | `0.12` | 前髪分け目の偏り（0=中央、正=右寄り、負=左寄り）。 |
| `curl` | number (制限 -2..2, 目安 -1..1) | `0.28` | 毛束のうねり・反り具合（正で外巻き、負で内巻き）。 |
| `swayAmp` | number (制限 0..24, 目安 0..8) | `1.2` | 風による毛先のシームレス揺れ振幅（px）。 |
| `swayCycles` | int (制限 0..12, 目安 0..4) | `1` | 1 ループ（t=0..1）あたりの揺れ周期数。 |
| `ramp` | ramp | `""` | 髪のパレットランプ（pixel.shade・pixel.stylize 異方性光沢と連動）。 |
| `height` | int (制限 1..255, 目安 1..255) | `230` | 高さマップ基準値。 |
| `writeNormal` | bool | `true` | 毛束の接線円筒 3D 法線を normalOverride へ書き出す。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 毛束長・房配置の決定論シード。 |

### 例

```json
{
  "type": "draw.hair",
  "style": "bangs",
  "cx": 28,
  "cy": 14,
  "width": 20,
  "length": 16,
  "strands": 5,
  "swayAmp": 1.2,
  "ramp": "@hair"
}
```

## `draw.wing`

多層天使・戦乙女羽根（feathered）・関節骨＋凹弧皮膜の竜翼（dragon）・透けディザ翅脈の妖精翅（fairy）・装甲フィン＋エネルギー刃の機械翼（mech）を左右対称 pair・羽ばたき完全ループ・3D 法線 normalOverride・自発光付きで描く。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（省略時は透明キャンバスへ翼のみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("feathered" | "dragon" | "fairy" | "mech") | `"feathered"` | 翼スタイル（feathered=多層羽根 / dragon=骨関節＋皮膜 / fairy=透けディザ妖精翅 / mech=装甲＋エネルギー刃）。 |
| `cx` | number (制限 -128..1024, 目安 0..512) | `32` | 翼の付け根（背中中央）X 座標（px）。 |
| `cy` | number (制限 -128..1024, 目安 0..512) | `28` | 翼の付け根（背中中央）Y 座標（px）。 |
| `span` | number (制限 6..256, 目安 8..96) | `24` | 片翼の横張り出し半径（px）。 |
| `wingHeight` | number (制限 4..256, 目安 6..96) | `22` | 翼の縦高さ（px）。 |
| `pair` | bool | `true` | true で cx を軸に左右一対の翼を同時生成、false で片翼のみ生成。 |
| `side` | enum ("right" | "left") | `"right"` | pair=false 時の張り出し向き（right / left）。 |
| `feathers` | int (制限 3..16, 目安 3..10) | `6` | 初列風切羽／竜翼指骨／機械フィンの本数。 |
| `spread` | number (制限 0.25..1.6, 目安 0.4..1.3) | `1` | 翼の開き具合（0.5=たたみ気味、1.0=雄大に広げた状態）。 |
| `flapAmp` | number (制限 0..65, 目安 0..40) | `14` | 羽ばたき角度振幅（度。0 で静止、10〜20 で優雅な羽ばたきループ）。 |
| `flapCycles` | int (制限 0..12, 目安 0..4) | `1` | 1 ループ（t=0..1）あたりの羽ばたき回数。 |
| `ramp` | ramp | `""` | 主羽根／翼膜／装甲のパレットランプ（pixel.shade と連動）。 |
| `secondaryRamp` | ramp | `""` | 竜翼の骨関節・妖精翅脈・機械エネルギー刃用の第 2 ランプ（省略時は主ランプ）。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `0` | HD-2D 自発光強度（fairy 翅脈・mech 刃・光翼で pixel.bloom 連動）。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"blueNoise"` | fairy 透け翅やディザ質感に使うドット絵ディザ方式。 |
| `height` | int (制限 1..255, 目安 1..255) | `168` | 高さマップ基準値（胴体より背後に置くなら 150〜175）。 |
| `writeNormal` | bool | `true` | 羽軸・翼膜凹面・装甲ベベルの解析 3D 法線を normalOverride へ書き出す。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 微細揺らぎの決定論シード。 |

### 例

```json
{
  "type": "draw.wing",
  "style": "feathered",
  "cx": 32,
  "cy": 28,
  "span": 24,
  "wingHeight": 22,
  "pair": true,
  "feathers": 6,
  "flapAmp": 14,
  "ramp": "@wing"
}
```

## `draw.sky`

星空・天の川（starryNight）・うねる極光カーテン（aurora）・皆既日食コロナ（eclipse）・帯状夕焼け（sunset）・幻想星雲（nebula）を、月齢・太陽・横シームレス（tile）・完全ループ・HD-2D 自発光（emissiveMap）付きで描く天球背景ジェネレータ。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（省略時は透明キャンバスへ新規描画） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("starryNight" | "aurora" | "eclipse" | "sunset" | "nebula") | `"aurora"` | 天球スタイル（starryNight / aurora / eclipse / sunset / nebula）。 |
| `x` | int (制限 -128..1024, 目安 0..512) | `0` | 描画領域の左上 X（px）。 |
| `y` | int (制限 -128..1024, 目安 0..512) | `0` | 描画領域の左上 Y（px）。 |
| `w` | int (制限 -1..1024, 目安 -1..512) | `-1` | 描画領域の幅（負値でキャンバス全幅）。 |
| `h` | int (制限 -1..1024, 目安 -1..512) | `-1` | 描画領域の高さ（負値でキャンバス全高）。 |
| `skyRamp` | ramp | `""` | 天頂（暗）→地平線（明）の空グラデーションランプ（省略時はスタイル既定）。 |
| `accentRamp` | ramp | `""` | オーロラ・天の川・日食コロナ・夕焼け霞・星雲ガスの強調ランプ（省略時はスタイル既定）。 |
| `celestial` | bool | `true` | 月・日食・夕日などの天体を描くか。 |
| `celestialX` | int (制限 -64..1024, 目安 -1..512) | `-1` | 天体の中心 X（負値でスタイル最適位置）。 |
| `celestialY` | int (制限 -64..1024, 目安 -1..512) | `-1` | 天体の中心 Y（負値でスタイル最適位置）。 |
| `celestialRadius` | int (制限 2..128, 目安 3..40) | `7` | 月・太陽・日食ディスクの半径（px）。 |
| `moonPhase` | number (制限 -1..1, 目安 -1..1) | `0.45` | 月齢（1.0=満月クレーター、0.45=三日月、-0.45=逆三日月、0=新月）。starryNight / aurora / nebula で有効。 |
| `celestialColor` | color | `""` | 天体本体・コロナの主色（省略時はスタイル既定）。 |
| `stars` | number (制限 0..1, 目安 0..1) | `0.65` | 星空・瞬く十字星の密度（0..1）。 |
| `twinkle` | bool | `true` | ループアニメーション t に合わせて十字星を滑らかに瞬かせる。 |
| `auroraBands` | int (制限 1..8, 目安 1..5) | `2` | aurora スタイル時の極光カーテン本数。 |
| `auroraSpeed` | int (制限 0..8, 目安 0..4) | `1` | オーロラ・星雲・コロナ揺らぎの 1 ループあたり整数周期数。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"bayer4"` | 空グラデーション・オーロラ・星雲境界のディザ方式。 |
| `tile` | bool | `true` | 横方向に継ぎ目なくシームレスループさせる（パララックス背景向け）。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `195` | 天体・オーロラ・星・星雲コアの HD-2D 自発光強度。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 星配置・星雲・オーロラ形状の決定論シード。 |

### 例

```json
{
  "type": "draw.sky",
  "style": "aurora",
  "celestial": true,
  "moonPhase": 0.45,
  "auroraBands": 2,
  "stars": 0.7,
  "dither": "bayer4",
  "tile": true
}
```

## `draw.rock`

天空浮遊島（floatingIsland）・層理岩崖（cliff）・面取り多面体巨石（boulder）・洞窟鍾乳石/石筍（stalactite）・六角柱状節理（basalt）を、鋭利な面取り解析 3D 法線（normalOverride）と草/苔/雪の天板付きで造形する地質・岩塊ジェネレータ。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（省略時は透明キャンバスへ岩塊のみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("floatingIsland" | "cliff" | "boulder" | "stalactite" | "basalt") | `"floatingIsland"` | 岩・地形スタイル（floatingIsland / cliff / boulder / stalactite / basalt）。 |
| `direction` | enum ("both" | "down" | "up") | `"both"` | stalactite 時の向き（both=天井鍾乳石＋床石筍 / down=天井からのみ / up=床からのみ）。 |
| `x` | int (制限 -64..1024, 目安 -1..512) | `-1` | 描画領域の左上 X（負値で自動中央余白配置）。 |
| `y` | int (制限 -64..1024, 目安 -1..512) | `-1` | 描画領域の左上 Y（負値で自動中央余白配置）。 |
| `w` | int (制限 -1..1024, 目安 -1..512) | `-1` | 描画領域の幅（負値で自動算出）。 |
| `h` | int (制限 -1..1024, 目安 -1..512) | `-1` | 描画領域の高さ（負値で自動算出）。 |
| `ramp` | ramp | `""` | 岩盤本体のパレットランプ（pixel.shade 対象）。 |
| `capRamp` | ramp | `""` | 天板の草・苔・雪ランプ（capThickness > 0 で描画）。 |
| `capThickness` | int (制限 0..32, 目安 0..16) | `4` | 天板の草・苔・雪の厚み（px。0 で天板なし）。 |
| `strata` | number (制限 0..1, 目安 0..1) | `0.55` | 水平地層・段差ファセットの強調度（0..1）。 |
| `roots` | bool | `true` | floatingIsland 時に垂れ下がる根と浮遊塊小石（2×2 以上）を添える。 |
| `cracks` | number (制限 0..1, 目安 0..1) | `0.35` | 岩面ファセット境界のひび割れ・節理溝の深さ（0..1）。 |
| `bobAmp` | number (制限 0..16, 目安 0..6) | `0` | floatingIsland 等の周期上下浮遊振幅（px。0 で静止）。 |
| `height` | int (制限 1..255, 目安 1..255) | `204` | 岩塊中央の基準高さマップ値。 |
| `writeNormal` | bool | `true` | 鋭利な面取りファセット 3D 法線を normalOverride へ書き出す。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 岩盤形状・ファセット分割の決定論シード。 |

### 例

```json
{
  "type": "draw.rock",
  "style": "floatingIsland",
  "capThickness": 5,
  "strata": 0.6,
  "roots": true,
  "cracks": 0.35
}
```

## `draw.flora`

草むら（grass）・野花クラスター（flowers）・幻想発光キノコ群生（mushrooms）・広がるシダ葉（fern）・水辺のガマ＆葦（reeds）・海底サンゴ礁（coral）を、孤立 1px ゼロ・完全ループ風揺れ・解析 3D 法線（normalOverride）・HD-2D 自発光（emissiveMap）付きで描く生態系ボタニカル生成ノード。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（省略時は透明キャンバスへ植物クラスターのみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("grass" | "flowers" | "mushrooms" | "fern" | "reeds" | "coral") | `"mushrooms"` | 植物・生態系スタイル（grass / flowers / mushrooms / fern / reeds / coral）。 |
| `x` | int (制限 -64..1024, 目安 0..512) | `0` | 配置領域の左上 X（px）。 |
| `y` | int (制限 -64..1024, 目安 0..512) | `0` | 配置領域の左上 Y（px）。 |
| `w` | int (制限 -1..1024, 目安 -1..512) | `-1` | 配置領域の幅（負値でキャンバス全幅）。 |
| `h` | int (制限 -1..1024, 目安 -1..512) | `-1` | 配置領域の高さ（負値でキャンバス全高）。 |
| `ramp` | ramp | `""` | 茎・草葉・サンゴ幹の主パレットランプ。 |
| `accentRamp` | ramp | `""` | 花弁・キノコ傘・ガマ穂・サンゴ先端の強調ランプ。 |
| `spotColor` | color | `""` | キノコ発光斑点・花芯・サンゴポリプの明示色（pixel.shade 保護）。 |
| `count` | int (制限 1..48, 目安 1..24) | `5` | 主役のキノコ・花・シダ葉・葦・サンゴ枝の本数。 |
| `density` | number (制限 0.1..1, 目安 0.2..1) | `0.78` | 葉・草塊・小葉の密度（0..1）。 |
| `swayAmp` | number (制限 0..16, 目安 0..6) | `1.4` | 根元固定の周期風揺れ・水流揺れ振幅（px）。 |
| `swayCycles` | int (制限 1..8, 目安 1..4) | `1` | 1 ループ内の整数揺れ周期数。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `0` | HD-2D 自発光強度（mushrooms 傘＆斑点・flowers 花芯・coral 先端へ自動付与）。 |
| `height` | int (制限 1..255, 目安 1..255) | `196` | 植物クラスターの基準高さマップ値。 |
| `writeNormal` | bool | `true` | 傘ドーム・葉面・サンゴ枝の解析 3D 法線を normalOverride へ書き出す。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 配置・高さ・曲がり具合の決定論シード。 |

### 例

```json
{
  "type": "draw.flora",
  "style": "mushrooms",
  "count": 5,
  "swayAmp": 1.2,
  "emissive": 220,
  "seed": 3
}
```

## `draw.isoBox`

ジャギーなしの純粋 2:1 アイソメトリック（等角投影）ブロック・建物・地形キューブを描く。天面・左壁・右壁それぞれに別ランプと 3D 高さマップを割り当て、pixel.shade・2D 法線マップと自然に連動する

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `cx` | number | `24` | 天面ひし形の上端頂点 X 座標（px） |
| `topY` | number | `8` | 天面ひし形の上端頂点 Y 座標（px） |
| `sizeX` | int (制限 1..128, 目安 1..48) | `7` | 右下方向のアイソメ幅（1 単位 = 横 2px・縦 1px） |
| `sizeY` | int (制限 1..128, 目安 1..48) | `7` | 左下方向のアイソメ奥行（1 単位 = 横 2px・縦 1px） |
| `heightZ` | int (制限 0..256, 目安 0..96) | `12` | 壁面の垂直高さ（px。0 で薄い天面タイルのみ） |
| `topLip` | int (制限 0..16, 目安 0..6) | `0` | 壁面上端へ垂れ下がる天板・草・屋根リップの厚み（px） |
| `topRamp` | ramp | `""` | 天面の明暗ランプ（例: "@grass" / "@stone"） |
| `leftRamp` | ramp | `""` | 左前面壁の明暗ランプ（省略時は topRamp を使用） |
| `rightRamp` | ramp | `""` | 右前面壁の明暗ランプ（省略時は leftRamp を使用） |
| `topColor` | color | `"#6abe30"` | topRamp 未指定時の天面色 |
| `leftColor` | color | `"#8a5a3c"` | leftRamp 未指定時の左壁色 |
| `rightColor` | color | `"#5b3928"` | rightRamp 未指定時の右壁色 |
| `innerEdge` | bool | `true` | true にすると天面と正面稜線の 1px ハイライトエッジを際立たせる |
| `outlineColor` | color | `""` | 省略可。ブロック外周 1px の縁取り色 |
| `roughness` | number (制限 0..1, 目安 0..1) | `0.25` | 表面の高さ微揺らぎ（0 でフラット幾何学） |
| `seed` | int (目安 0..9999) | `1` | 表面揺らぎの決定的シード |

### 例

```json
{
  "type": "draw.isoBox",
  "cx": 24,
  "topY": 8,
  "sizeX": 7,
  "sizeY": 7,
  "heightZ": 12,
  "topLip": 2,
  "topRamp": "@grass",
  "leftRamp": "@stone",
  "rightRamp": "@stone",
  "outlineColor": "@ink"
}
```

## `draw.text`

内蔵ビットマップフォント（3x5 / 5x7 / 8x8 / jp7 日本語かな＋RPGアイコン）でピクセル文字・看板・ダメージ数字・UI ラベルを描画する。ランプ縦グラデ・1px 縁取り・ドロップ影・波打ちアニメを外部フォント不要＆完全決定的で生成できる

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `text` | string | `"PXGRAPH"` | 描画するテキスト（\n で改行可。jp7 / 5x7 ではひらがな・カタカナ・{heart}/{sword}/{shield}/{coin}/{star}/{gem} アイコンも使用可） |
| `x` | number | `4` | 描画基準 X 座標（align=center なら中央、right なら右端） |
| `y` | number | `4` | 描画基準上端 Y 座標（px） |
| `font` | enum ("3x5" | "5x7" | "8x8" | "jp7") | `"5x7"` | 内蔵ドットフォント（3x5=極小ダメージ数字 / 5x7=RPG標準英数 / 8x8=太字見出し / jp7=日本語かな＋RPGアイコン＋英数混在） |
| `scale` | int (制限 1..8, 目安 1..4) | `1` | 整数拡大倍率（1〜4） |
| `align` | enum ("left" | "center" | "right") | `"left"` | 水平揃え（left / center / right） |
| `letterSpacing` | int (制限 0..12, 目安 0..6) | `1` | 文字間隔（px、scale 適用前） |
| `lineHeight` | int (制限 0..24, 目安 0..12) | `2` | 行間（px、scale 適用前） |
| `ramp` | ramp | `""` | 文字の縦グラデーションに使うランプ（例: "@gold"）。省略時は color 単色 |
| `color` | color | `"#fff4d6"` | ramp 未指定時の文字色 |
| `outlineColor` | color | `""` | 省略可。文字外周 1px の縁取り色（例: "@ink"） |
| `shadowColor` | color | `""` | 省略可。文字のドロップ影色 |
| `shadowOffset` | vec2 | `[1,1]` | shadowColor のずらし量 [dx, dy] |
| `waveAmp` | number (制限 0..12, 目安 0..4) | `0` | 1 文字ずつ上下に弾む波アニメ振幅（px、0 で静止） |
| `waveFreq` | number (制限 0.05..8, 目安 0.1..3) | `0.7` | 波アニメの文字間位相差 |

### 例

```json
{
  "type": "draw.text",
  "text": "INN",
  "x": 32,
  "y": 8,
  "font": "5x7",
  "align": "center",
  "ramp": "@gold",
  "outlineColor": "@ink"
}
```

## `draw.dialogue`

声の演技（怒声・震え・瀕死・機械・神託）と翻訳耐性ビートタグ [beat]...[/]・1x ピクセル距離誤読ガード・遅延表面チャンネル出力を備えた世界内タイポグラフィ＆フキダシ／擬音／ダメージ数字ノード。

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `text` | string | `"[hesitation]……[/][command]かえれ。[/]"` | 描画テキスト（@i18n.* / {{i18n.*}} / {heart} アイコン / [beatId]...[/] 意味ビートタグ対応） |
| `x` | number | `32` | 基準 X 座標（px） |
| `y` | number | `12` | 基準 Y 座標（px） |
| `font` | enum ("3x5" | "5x7" | "8x8" | "jp7") | `"jp7"` | 内蔵ビットマップフォント（3x5 / 5x7 / 8x8 / jp7）。jp7 はかな・英数・記号・RPG アイコン対応。 |
| `mode` | enum ("bubble" | "inscribed" | "onomatopoeia" | "damage") | `"bubble"` | bubble=フキダシ付き台詞 / inscribed=石碑・看板刻印 / onomatopoeia=擬音 / damage=ダメージ数字 |
| `voice` | enum ("neutral" | "shout" | "tremble" | "whisper" | "dying" | "mechanical" | "oracle") | `"neutral"` | 声の演技スタイル（neutral / shout / tremble / whisper / dying / mechanical / oracle） |
| `force` | number (制限 0..1, 目安 0..1) | `0.65` | 字形変形の強さ（0..1） |
| `tremble` | number (制限 0..1, 目安 0..1) | `0` | 整数 1px 震え強さ（0..1） |
| `breath` | number (制限 0..1, 目安 0..1) | `0.25` | 間・余白の取り方（0..1） |
| `reveal` | number (制限 0..1, 目安 0..1) | `1` | タイプライター出現進行度（0..1） |
| `scale` | int (制限 1..6, 目安 1..4) | `1` | 整数拡大倍率 |
| `align` | enum ("left" | "center" | "right") | `"center"` | 行揃え |
| `letterSpacing` | int (制限 0..8, 目安 0..4) | `1` | 文字間（px） |
| `lineHeight` | int (制限 0..16, 目安 0..8) | `2` | 行間（px） |
| `surfaceStyle` | enum ("matte" | "stone" | "metal" | "cloth" | "gem" | "velvet") | `"matte"` | 遅延表面チャンネルの材質表現（matte / stone / metal / cloth / gem / velvet）。stone は matte 材質＋彫刻高さへ安全マッピング。 |
| `color` | color | `"#f4f4f4"` | 文字色（ramp 未指定時） |
| `ramp` | ramp | `""` | 省略可。文字へ適用するパレットランプ（rampId も書き込むため pixel.weather / pixel.shade と直結） |
| `bubbleColor` | color | `"#181425"` | bubble / inscribed 時の背景色 |
| `outlineColor` | color | `"#feae34"` | フキダシ枠線または擬音縁取り色 |
| `emissive` | number (制限 0..1, 目安 0..1) | `0` | 文字の HD-2D 自発光強度（0..1） |
| `speakerPos` | vec2 | `[-1,-1]` | フキダシ尻尾を向ける話者座標 [x, y]（負値で尻尾なし） |
| `avoidPos` | vec2 | `[-1,-1]` | 顔・武器など回避したい矩形の左上 [x, y]（負値で無効） |
| `avoidSize` | vec2 | `[0,0]` | 回避矩形のサイズ [w, h]（0 で無効） |
| `accessibilityPlain` | bool | `false` | true にすると全字形変形・震えを解除し可読最優先の通常字形で描画する |
| `misreadGuard` | bool | `true` | true で 1x ビットマップ距離による誤読ガード（ソ/ン・ば/ぱ・0/O 等）を有効化 |
| `beats` | dialogueBeats | `[]` | 意味ビート配列（例: [{ "id": "hesitation", "startFrame": 0, "durationFrames": 3, "voice": "tremble" }]） |

### 例

```json
{
  "type": "draw.dialogue",
  "text": "[hesitation]……[/][command]かえれ。[/]",
  "x": 32,
  "y": 12,
  "font": "jp7",
  "mode": "bubble",
  "voice": "shout",
  "force": 0.7,
  "beats": [
    {
      "id": "hesitation",
      "startFrame": 0,
      "durationFrames": 3,
      "voice": "tremble",
      "tremble": 0.6
    },
    {
      "id": "command",
      "startFrame": 3,
      "durationFrames": 3,
      "voice": "shout",
      "force": 0.8
    }
  ]
}
```

## `draw.ribbon`

2 点間をなびくリボン・マフラー・マント・旗帯・尻尾・鎖を 1 ノードで描く。幅のテーパー・重力たるみ・完全ループの波動とドーム高さマップを持ち、後段 pixel.shade で布のヒダ陰影が自然に出る

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `from` | vec2 | `[10,12]` | 固定端の座標 [x, y]（px。付け根なので揺れ幅 0） |
| `to` | vec2 | `[28,16]` | 先端の目標座標 [x, y]（px） |
| `widthStart` | number (制限 1..64, 目安 1..32) | `4` | 付け根側の太さ（px） |
| `widthEnd` | number (制限 0.5..64, 目安 0.5..32) | `2` | 先端側の太さ（px） |
| `waveAmp` | number (制限 0..32, 目安 0..16) | `2.4` | 波動の揺れ幅（px） |
| `waveFreq` | number (制限 0.1..16, 目安 0.2..6) | `1.5` | 帯の全長に含まれる波の数 |
| `cycles` | int (制限 -8..8, 目安 0..4) | `1` | 1 ループ（t=0..1）あたりの進行波サイクル数（整数で完全ループ） |
| `phase` | number (目安 0..1) | `0` | 初期位相（0..1） |
| `sag` | number (制限 -64..64, 目安 -16..16) | `2` | 重力による中央のたるみ量（px。負で上向きアーチ） |
| `style` | enum ("cloth" | "banner" | "chain" | "tail") | `"cloth"` | cloth=滑らかな布帯 / banner=先端 V 字ツバメ尾カット / chain=鎖リンク連続 / tail=先細り尻尾 |
| `color` | color | `"#d95763"` | 基本色（ramp 未指定時に使用） |
| `ramp` | ramp | `""` | パレットランプ（例: "@cape"）。指定すると pixel.shade でヒダと立体感が自動陰影される |
| `edgeColor` | color | `""` | 省略可。帯の上下縁に 1px の装飾トリム（金縁など）を入れる色 |
| `height` | int (制限 1..255, 目安 1..255) | `185` | 基準表面高さ（1..255） |

### 例

```json
{
  "type": "draw.ribbon",
  "from": [
    10,
    12
  ],
  "to": [
    28,
    15
  ],
  "widthStart": 5,
  "widthEnd": 3,
  "waveAmp": 2.2,
  "cycles": 1,
  "style": "banner",
  "ramp": "@cape"
}
```

## `draw.crystal`

多面体クリスタル・魔法鉱石クラスターを生成する。鋭い 3 面ファセット・稜線ハイライト・高い法線高さマップ・高光沢スペキュラマップに加え、glowCore で内部自発光（*.emissive.png）も出力できる

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `cx` | number | `16` | クラスターの底中心 X 座標（px） |
| `baseY` | number | `28` | クラスターの底辺 Y 座標（px） |
| `count` | int (制限 1..12, 目安 1..7) | `3` | 結晶の柱の本数（中央主柱＋左右の脇柱） |
| `height` | int (制限 4..192, 目安 6..96) | `18` | 中央主柱の高さ（px） |
| `width` | int (制限 3..64, 目安 3..32) | `8` | 中央主柱の太さ（px） |
| `spread` | number (制限 0..3, 目安 0..1.8) | `0.75` | 脇柱の広がり・傾き具合 |
| `ramp` | ramp | `""` | 結晶のパレットランプ（深色 → 主色 → 明色 → 鋭い白反射。例: "@crystal"） |
| `glowCore` | number (制限 0..1, 目安 0..1) | `0.65` | 結晶中心部の自発光強度（HD-2D *.emissive.png へ出力。0 で非発光） |
| `seed` | int (目安 0..9999) | `5` | 脇柱の傾き・サイズ変化シード |

### 例

```json
{
  "type": "draw.crystal",
  "cx": 16,
  "baseY": 28,
  "count": 3,
  "height": 18,
  "width": 8,
  "ramp": "@crystal",
  "glowCore": 0.75
}
```

## `draw.roof`

RPG 建築用の瓦・シングル・わらぶき・スレート屋根を 1 ノードで描く。切妻（gable）・寄棟（hip）・反り破風（pagoda）・2:1 アイソメ（iso）に対応し、段差瓦の高さマップにより pixel.shade と 2D 法線マップが立体的に効く

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `x` | int | `4` | 屋根の左端 X 座標（px） |
| `y` | int | `4` | 屋根の上端（棟）Y 座標（px） |
| `w` | int (制限 6..256, 目安 8..192) | `40` | 屋根の全幅（px） |
| `h` | int (制限 4..192, 目安 5..96) | `18` | 屋根の高さ（px） |
| `style` | enum ("tile" | "shingle" | "thatch" | "slate") | `"tile"` | tile=丸瓦・洋瓦 / shingle=互い違い木板シングル / thatch=わらぶき束 / slate=石板スレート |
| `shape` | enum ("gable" | "hip" | "pagoda" | "iso") | `"hip"` | gable=三角切妻屋根 / hip=台形寄棟屋根 / pagoda=反り軒の和風・東洋屋根 / iso=2:1 アイソメ三角屋根 |
| `ramp` | ramp | `""` | 屋根材のパレットランプ（例: "@roof"）。pixel.shade と連動 |
| `trimRamp` | ramp | `""` | 棟木・破風板・軒枠のパレットランプ（例: "@wood"）。省略時は trimColor / 既定木色 |
| `trimColor` | color | `""` | 棟木・軒トリムの単色指定（trimRamp 未指定時） |
| `rowH` | int (制限 2..16, 目安 2..8) | `3` | 瓦・シングルの 1 段の縦ピッチ（px） |
| `ridgeHeight` | int (制限 0..12, 目安 0..6) | `2` | 頂上の棟キャップの厚み（px。0 でなし） |
| `seed` | int (目安 0..9999) | `3` | 瓦・わらの微妙なばらつきシード |

### 例

```json
{
  "type": "draw.roof",
  "x": 4,
  "y": 4,
  "w": 40,
  "h": 18,
  "style": "tile",
  "shape": "hip",
  "ramp": "@roof",
  "trimRamp": "@wood"
}
```

## `draw.grid`

1 文字キーの文字列グリッドで局所ピクセルスタンプを描く。目・口・紋章・剣の鍔・細部パーツを 1px 単位で正確に置きたいときに使う

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `x` | int | `0` | 配置先の左上 X 座標（px）。アニメーションで動かせる |
| `y` | int | `0` | 配置先の左上 Y 座標（px）。アニメーションで動かせる |
| `rows` | gridRows | `["..##..",".#ww#.","..##.."]` | 等幅文字列の配列。'.' と半角空白は既定で透明 |
| `legend` | legend | `{"#":"#181425","w":"#ffffff"}` | 1 文字キー -> 色（"#rrggbb", "@ink", "@ramp[2]"）またはランプ（"@ramp"）の辞書。ランプ指定文字は pixel.shade の対象になる |
| `tone` | number (制限 0..1, 目安 0..1) | `0.65` | legend にランプを指定した文字の初期明度位置 |
| `profile` | enum ("flat" | "dome" | "bevel" | "ridge" | "cylinderH" | "cylinderV") | `"flat"` | 高さプロファイル（legend にランプ指定がある場合に pixel.shade で効く） |
| `bevelPx` | int (制限 1.., 目安 1..16) | `1` | profile=bevel 時の斜面幅（px） |
| `height` | int (制限 1..255, 目安 1..255) | `210` | 基準の高さ（1〜255） |
| `visible` | bool | `true` | false にすると何も描かない。keys と組み合わせて表情のコマ別切替に使える |
| `wrap` | bool | `false` | true にするとキャンバス端を折り返す |

### 例

```json
{
  "type": "draw.grid",
  "x": 8,
  "y": 12,
  "rows": [
    "kw..kw",
    "kk..kk"
  ],
  "legend": {
    "k": "@ink",
    "w": "#ffffff"
  }
}
```

## `draw.floodFill`

入力画像の指定座標 at=[x, y] から同じ色・透明の連結領域を 4 近傍で塗りつぶす。輪郭線で囲った内側を一括塗りするときに使う

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 塗りつぶす元の画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `at` | vec2 | `[8,8]` | 塗り始めの座標 [x, y]（整数 px） |
| `color` | color | `"#ffffff"` | 塗り色（ramp 未指定時に使用） |
| `ramp` | ramp | `""` | パレットランプ参照。指定すると塗った領域が pixel.shade の対象になる |
| `tone` | number (制限 0..1, 目安 0..1) | `0.65` | ramp 指定時の初期明度位置 |
| `height` | int (制限 1..255, 目安 1..255) | `170` | 塗った領域の高さ（1〜255） |
| `dome` | bool | `false` | true にすると境界からの距離に応じてドーム状の高さ勾配を付ける |

### 例

```json
{
  "type": "draw.floodFill",
  "in": "wireframe",
  "at": [
    8,
    8
  ],
  "ramp": "@steel",
  "dome": true
}
```

## `draw.nineSlice`

9-slice UI パネル・ウィンドウ・ボタン枠を整数グリッドで生成する。角スタイル・ベベル・縁取り・四隅リベットに対応

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `x` | int (目安 0..512) | `0` | 左上 X 座標（px） |
| `y` | int (目安 0..512) | `0` | 左上 Y 座標（px） |
| `w` | int (制限 0.., 目安 0..512) | `0` | 幅（px）。0 のときキャンバス幅いっぱい |
| `h` | int (制限 0.., 目安 0..512) | `0` | 高さ（px）。0 のときキャンバス高さいっぱい |
| `slice` | int (制限 2..64, 目安 2..24) | `5` | 9-slice の四隅マージン（px）。角装飾のサイズ基準 |
| `borderPx` | int (制限 1..32, 目安 1..12) | `2` | 外枠リムの太さ（px） |
| `cornerStyle` | enum ("square" | "chamfer" | "round" | "ornate") | `"chamfer"` | 角の形状（square: 直角、chamfer: 1px 面取り、round: 2px 角丸、ornate: 装飾角＋リベット） |
| `bevelStyle` | enum ("raised" | "inset" | "flat") | `"raised"` | 高さマップの立体方向（raised: 枠が盛り上がる、inset: 内側が凹む、flat: 平坦） |
| `frameRamp` | ramp | `""` | 外枠リムの明暗ランプ（"@gold" 等） |
| `fillRamp` | ramp | `""` | 内側パネルの明暗ランプ（"@panel" 等。省略時は fillColor または frameRamp） |
| `frameColor` | color | `"#c0cbdc"` | frameRamp 未指定時の外枠単色 |
| `fillColor` | color | `"#262b44"` | 内側パネルの単色（fillRamp 指定時はそちらを優先） |
| `outlineColor` | color | `""` | 最外周 1px の縁取り色（"@ink" 等） |
| `innerOutlineColor` | color | `""` | 外枠と内側の境界 1px 線色（"@ink" 等） |
| `rivetColor` | color | `""` | cornerStyle=ornate 時に四隅へ打つリベット色（省略時はハイライト扱い） |

### 例

```json
{
  "type": "draw.nineSlice",
  "slice": 6,
  "borderPx": 3,
  "cornerStyle": "ornate",
  "bevelStyle": "raised",
  "frameRamp": "@gold",
  "fillRamp": "@panel",
  "outlineColor": "@ink",
  "innerOutlineColor": "@ink"
}
```

## `draw.progressBar`

RPG 用の HP / MP / EXP / ボスゲージバーを描く。ベベル枠・背景溝・ランプ塗り・均等目盛り（segments）・斜めに走る光沢シマー（shimmer）を 1 ノードで生成する

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `x` | int | `4` | 左端 X 座標（px） |
| `y` | int | `4` | 上端 Y 座標（px） |
| `w` | int (制限 6..512, 目安 8..256) | `44` | バー全体の幅（px） |
| `h` | int (制限 4..64, 目安 4..32) | `8` | バー全体の高さ（px） |
| `value` | number (制限 0..1, 目安 0..1) | `0.78` | ゲージの充填率（0.0〜1.0、キーフレームアニメ可） |
| `segments` | int (制限 0..32, 目安 0..16) | `0` | 目盛り区切り数（0 で区切りなし、4〜10 で分割ゲージ） |
| `style` | enum ("classic" | "bevel" | "crystal") | `"bevel"` | classic=簡潔な 1px 枠 / bevel=立体金属枠＋ハイライト / crystal=宝石調丸角ゲージ |
| `fillRamp` | ramp | `""` | 充填バーのランプ（例: "@hp" / "@mp"）。省略時は fillColor 単色 |
| `fillColor` | color | `"#e43b44"` | fillRamp 未指定時の充填色 |
| `bgColor` | color | `"#201a30"` | ゲージ背景（空き溝）の色 |
| `frameColor` | color | `"#c8d4e8"` | 外枠のハイライト色 |
| `outlineColor` | color | `"#181425"` | 最外周 1px 輪郭色 |
| `shimmer` | bool | `true` | true にするとフレーム時間 t に合わせて斜めの光沢帯が走る |

### 例

```json
{
  "type": "draw.progressBar",
  "x": 6,
  "y": 8,
  "w": 44,
  "h": 8,
  "value": 0.78,
  "segments": 5,
  "style": "bevel",
  "fillRamp": "@hp",
  "shimmer": true
}
```

## `draw.iconFrame`

RPG のアイテム枠・スキル枠・対話ポートレート額縁を描く。装飾スタイル（ornate/stone/wood/crystal）・レア度カラー・時計回りクールダウンワイプ・選択時ハイライト閃光を 1 ノードで生成する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 省略可。指定すると枠の内側へアイコンやポートレート画像を自動で合成し、クールダウンワイプを前面に掛ける |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `x` | int | `2` | 左端 X 座標（px） |
| `y` | int | `2` | 上端 Y 座標（px） |
| `w` | int (制限 8..256, 目安 10..128) | `24` | 枠全体の幅（px） |
| `h` | int (制限 8..256, 目安 10..128) | `24` | 枠全体の高さ（px） |
| `style` | enum ("ornate" | "stone" | "wood" | "crystal") | `"ornate"` | ornate=四隅リベット＆角飾り付きRPG額縁 / stone=石彫り枠 / wood=木枠 / crystal=魔法結晶枠 |
| `rarity` | enum ("common" | "uncommon" | "rare" | "epic" | "legendary") | `"legendary"` | frameRamp 未指定時のレア度配色 |
| `frameRamp` | ramp | `""` | 枠の明暗ランプ（省略時は rarity の自動配色） |
| `bgColor` | color | `"#1b1d33"` | 枠内側の背景色 |
| `outlineColor` | color | `"#120f1e"` | 最外周 1px 輪郭色 |
| `cooldown` | number (制限 0..1, 目安 0..1) | `0` | スキルクールダウン残量（0=使用可、0.01〜1.0=時計回りの市松ディザ暗幕） |
| `selected` | bool | `false` | true にすると四隅に選択中のキラめきハイライトを点灯する |

### 例

```json
{
  "type": "draw.iconFrame",
  "x": 4,
  "y": 4,
  "w": 24,
  "h": 24,
  "style": "ornate",
  "rarity": "legendary",
  "cooldown": 0.35,
  "selected": true
}
```

## `draw.cursor`

RPG コマンド選択用の矢印・指差しポインタ・四隅ブラケット・照準レティクルを描く。整数ドット単位の軽快な往復バウンス（bob）アニメーション付き

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `x` | int | `4` | 基準 X 座標（px） |
| `y` | int | `4` | 基準 Y 座標（px） |
| `style` | enum ("arrow" | "hand" | "brackets" | "reticle") | `"arrow"` | arrow=王道右向き三角 / hand=指差しグラブ / brackets=四隅選択枠 / reticle=ターゲティング照準 |
| `size` | int (制限 6..96, 目安 7..48) | `12` | brackets モード時の枠サイズ（px） |
| `bob` | number (制限 0..12, 目安 0..4) | `1.2` | 周期アニメーションの振幅（px、0 で静止） |
| `ramp` | ramp | `""` | カーソルの明暗ランプ（例: "@gold"） |
| `color` | color | `"#ffe46b"` | ramp 未指定時の色 |
| `outlineColor` | color | `"#181425"` | 外周 1px 輪郭色 |

### 例

```json
{
  "type": "draw.cursor",
  "x": 6,
  "y": 12,
  "style": "arrow",
  "bob": 1.2,
  "ramp": "@gold",
  "outlineColor": "@ink"
}
```

## `draw.voxel`

純粋 CPU 宣言的 3D ボクセル／プリミティブ投影（任意角度ターンテーブル・CSG 減算・3D ローカル UV 模様［panel/rivets/stripes/checker/brick/vent］・3D レイキャスト自己影・3D 接合部 AO・実 3D 法線マップ出力）。

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `voxels` | voxelShapes | `[{"kind":"box","pos":[0,0,0],"size":[12,8,12],"ramp":"@base"}]` | 3D プリミティブ配列（kind: box|sphere|cylinder|cone|pyramid, pos, size, rot, ramp, color, emissive, specular, subtract, pattern: none|panel|rivets|stripes|checker|brick|vent, patternScale）。 |
| `center` | vec2 | `[-1,-1]` | 投影中心 [cx, cy]（負値でキャンバス中央）。 |
| `yaw` | number (目安 -720..720) | `32` | 水平回転角（度）。"t * 360" で 360° ターンテーブル。 |
| `pitch` | number (目安 -85..85) | `28` | 俯瞰角（度）。26.5〜35 が見下ろしドット絵向き。 |
| `roll` | number (目安 -180..180) | `0` | ロール回転角（度）。 |
| `scale` | number (制限 0.1..8, 目安 0.25..4) | `1` | 1 ボクセル単位あたりの描画倍率。 |
| `projection` | enum ("ortho" | "persp") | `"ortho"` | 投影方式（ortho: 正投影、persp: 弱パース投影）。 |
| `light` | vec2 | `[-0.65,-0.8]` | 主光源の 2D 方向 [lx, ly]（手前 +Z 成分を自動合成）。 |
| `ambient` | number (目安 0..0.85) | `0.3` | 環境光の底上げ強度。 |
| `bevel` | number (目安 0..0.6) | `0.16` | ボックスや円柱の角・稜線へのエッジハイライト強度。 |
| `castShadows` | bool | `false` | true にすると 3D 光源方向へ二次レイを飛ばし、砲塔→車体や頭部→胴体などの正確な 3D 自己影を落とす。 |
| `shadowStrength` | number (制限 0..1, 目安 0.05..0.8) | `0.34` | castShadows=true 時の 3D 自己影の暗さ。 |
| `ao` | number (制限 0..1, 目安 0..1) | `0` | 3D 接合部アンビエントオクルージョンの強さ（0=無効。0.4〜0.7 でメカ・建築の接合部が締まる）。 |
| `aoRadius` | number (制限 0.25..12, 目安 0.5..6) | `2` | 3D AO の探索半径（ボクセル単位）。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"none"` | ランプ段差のディザリング方式（bayer2/bayer4/blueNoise/crosshatch 等全 10 種対応）。 |
| `ramp` | ramp | `""` | 形状側で ramp/color を省略したときの既定ランプ。 |
| `color` | color | `"#9badb7"` | ランプ未指定時の既定色。 |
| `autoShade` | bool | `true` | true で実 3D 法線によりランプ内へ自動陰影（false で後段 pixel.shade へ委ねる）。 |

### 例

```json
{
  "type": "draw.voxel",
  "voxels": [
    {
      "kind": "box",
      "pos": [
        0,
        -2,
        0
      ],
      "size": [
        16,
        6,
        12
      ],
      "ramp": "@armor"
    },
    {
      "kind": "cylinder",
      "pos": [
        0,
        3,
        0
      ],
      "size": [
        10,
        5,
        10
      ],
      "ramp": "@armor"
    },
    {
      "kind": "box",
      "pos": [
        7,
        3,
        0
      ],
      "size": [
        10,
        2,
        2
      ],
      "ramp": "@steel"
    }
  ],
  "yaw": "t * 360",
  "pitch": 28
}
```

## `draw.proxyRig`

正面 (front)・横 (side)・任意の斜め (q34)／背面 (back) の 2D ドット絵から 3D プロキシハルと『2D の嘘（チート残差）』を逆算構築し、任意の yaw / pitch 角度を逆投影レイマーチで穴ゼロ＆3D 法線付きで描画する。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `front` | ○ | 正面（yaw=0°）の 2D ドット絵入力ノード。 |
| `side` | ○ | 横向き（yaw=+90°）の 2D ドット絵入力ノード。 |
| `q34` |  | 任意の 3/4 斜め視点（yaw=+45°）。ハル彫刻と 2D チート残差の逆算に使う。 |
| `back` |  | 任意の背面（yaw=180°）。背面視の X 反転整合と逆サンプリングに使う。 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `yaw` | number (目安 -360..360) | `0` | 水平回転角（度）。0=正面、45=斜め3/4、90=横、180=背面。アニメ式（例: "t * 360"）で 360° ターンテーブルを生成できる。 |
| `pitch` | number (制限 -45..45, 目安 -35..35) | `0` | 俯瞰・煽り角（度）。既定 0。 |
| `sideFacing` | enum ("right" | "left") | `"right"` | 横視点入力 (side) が向いている方向（right=+90°、left=-90°）。 |
| `cheatWindow` | number (制限 0..20, 目安 0..20) | `18` | q34 の 2D チート残差を適用する角度幅（±度、最大 20°）。 |
| `cheatStrength` | number (制限 0..1, 目安 0..1) | `0.85` | 2D チート残差の反映強度（0..1）。 |
| `preserveExactViews` | bool | `true` | true で 0° / 45° / 90° / 180° の基準角付近は元の手描き 2D 入力を 1px 完全一致で返す。 |
| `outlineSnap` | bool | `true` | true で回転時の 1px 孤立欠けを自動補修して輪郭連続性を保つ。 |

### 例

```json
{
  "type": "draw.proxyRig",
  "front": "heroFront",
  "side": "heroSide",
  "q34": "heroQ34",
  "yaw": "round(t * 360)",
  "pitch": 0,
  "preserveExactViews": true
}
```

## `pattern.noise`

決定的・シームレス対応のドットノイズ模様を作る。既定 mode=value（threshold=0）はキャンバス全面を不透明で塗る。下層レイヤーへ質感だけ重ねたい場合は mode=speckle、threshold>0、mask 入力、または composite.layers の overlay/softLight/clip＋opacity/dither を併用する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `mask` |  | 任意マスク入力。接続するとマスクが不透明な画素（alpha > 0）の範囲だけにノイズを生成する |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("value" | "speckle" | "dither") | `"value"` | value は滑らかなタイル対応値ノイズ（threshold=0 では全面不透明塗り）、speckle は density 確率で散る粒（透明抜き）、dither は Bayer ディザ（透明抜き） |
| `scale` | int (制限 1.., 目安 1..32) | `2` | ノイズ格子の大きさ（px）。1 で 1px ごと、2〜4 で塊のある模様になる |
| `density` | number (制限 0..1, 目安 0..1) | `0.25` | mode=speckle で粒を置く確率（0〜1）、mode=dither の濃さ |
| `threshold` | number (制限 0..1, 目安 0..1) | `0` | mode=value 時の透明抜きしきい値（0〜1）。0（既定）は全面不透明塗り、>0 でノイズ値が threshold 未満の画素を透明にして下層を透かせる |
| `contrast` | number (制限 0.1.., 目安 0.2..3) | `1` | 明暗のコントラスト（mode=value） |
| `color` | color | `"#ffffff"` | 塗り色（mode=speckle または ramp 未指定時に使用） |
| `ramp` | ramp | `""` | パレットランプ参照。mode=value ではノイズ値をランプ段階へ割り当て、pixel.shade でも利用できる |
| `heightMin` | int (制限 1..255, 目安 1..255) | `80` | ノイズ 0 に対応する高さ |
| `heightMax` | int (制限 1..255, 目安 1..255) | `210` | ノイズ 1 に対応する高さ |
| `offset` | vec2 | `[0,0]` | 模様のずらし [x, y]（px） |
| `tile` | bool | `true` | true にするとキャンバス端で継ぎ目なくループする |
| `seed` | int | `1` | 乱数シード（整数） |

### 例

```json
{
  "type": "pattern.noise",
  "mode": "speckle",
  "scale": 1,
  "density": 0.18,
  "color": "@brick[0]",
  "seed": 4
}
```

## `pattern.brick`

シームレス対応のレンガ・石積みタイル模様を描く。目地・互い違い・石ごとの色/高さばらつき・斜面ベベルを 1 ノードで作れ、pixel.shade と組み合わせると立体的な壁になる

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `brickW` | int (制限 2.., 目安 3..64) | `8` | レンガ 1 個の幅（目地込み、px）。キャンバス幅の約数にするとシームレスになる |
| `brickH` | int (制限 2.., 目安 3..64) | `4` | レンガ 1 個の高さ（目地込み、px）。キャンバス高さの約数にするとシームレスになる |
| `mortar` | int (制限 0.., 目安 0..4) | `1` | 目地の太さ（px）。0 で目地なし |
| `stagger` | number (制限 0..1, 目安 0..1) | `0.5` | 奇数段の横ずらし比（0.5 で半個分ずれるレンガ積み） |
| `bevel` | int (制限 0.., 目安 0..4) | `1` | レンガ縁の斜面幅（px）。pixel.shade で上・左にハイライト、下・右に影が付く |
| `jitter` | number (制限 0..1, 目安 0..1) | `0.25` | レンガ 1 個ごとの明るさ・高さのばらつき |
| `roughness` | number (制限 0..1, 目安 0..1) | `0.15` | レンガ表面の細かい凹凸ざらつき（高さへのノイズ） |
| `chip` | number (制限 0..1, 目安 0..1) | `0` | 石の四隅をランダムに 1px 欠けさせる確率（0=角張ったレンガ、0.3〜0.6=手積み石壁） |
| `ramp` | ramp | `""` | レンガ本体のパレットランプ（例: "@brick"）。pixel.shade で立体陰影が付く |
| `color` | color | `"#9e6b52"` | ramp 未指定時のレンガ色 |
| `mortarColor` | color | `"#222034"` | 目地の色（明示色として描かれ、pixel.shade で潰れない） |
| `offset` | vec2 | `[0,0]` | 全体の位置ずらし [x, y]（px） |
| `seed` | int | `1` | 乱数シード（整数） |

### 例

```json
{
  "type": "pattern.brick",
  "brickW": 8,
  "brickH": 4,
  "mortar": 1,
  "stagger": 0.5,
  "bevel": 1,
  "jitter": 0.25,
  "ramp": "@brick",
  "mortarColor": "@mortar",
  "seed": 3
}
```

## `pattern.stone`

シームレス対応のボロノイ自然岩・石畳・洞窟壁パターンを生成する。不規則な石塊・欠けたベベル・石ごとの高さムラと目地を持ち、pixel.shade(ao) や法線マップと相性抜群

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `cellsX` | int (制限 1..32, 目安 1..16) | `3` | 横方向の石の数 |
| `cellsY` | int (制限 1..32, 目安 1..16) | `3` | 縦方向の石の数 |
| `mortar` | number (制限 0..8, 目安 0..4) | `0.9` | 石の隙間の目地幅（px。0 で目地なし、0.8〜1.4 で 1px 亀裂） |
| `bevel` | number (制限 0.2..16, 目安 0.5..8) | `2.2` | 石の縁の丸み・面取り幅（px） |
| `jitter` | number (制限 0..1, 目安 0..1) | `0.3` | 石ごとの高さ・明暗のばらつき |
| `irregularity` | number (制限 0..1, 目安 0..1) | `0.72` | 石の形・配置の不規則さ（0 で格子状、0.7〜0.9 で自然石） |
| `roughness` | number (制限 0..1, 目安 0..1) | `0.35` | 石表面のざらつき・欠けの有機揺らぎ |
| `ramp` | ramp | `""` | 石の明暗ランプ（例: "@stone"） |
| `color` | color | `"#7b8296"` | ramp 未指定時の単色 |
| `mortarColor` | color | `"#222034"` | 目地・亀裂の色（ramp 対象外として保護される） |
| `offset` | vec2 | `[0,0]` | 全体の平行移動オフセット [dx, dy] |
| `tile` | enum ("auto" | "true" | "false") | `"auto"` | シームレス折り返し（auto は canvas.tile に追従） |
| `seed` | int (目安 0..9999) | `1` | 石配置の決定的乱数シード |

### 例

```json
{
  "type": "pattern.stone",
  "cellsX": 3,
  "cellsY": 3,
  "mortar": 1,
  "bevel": 2.2,
  "jitter": 0.3,
  "ramp": "@stone",
  "mortarColor": "@mortar",
  "seed": 5
}
```

## `pattern.weave`

布織り（linen）・鎖帷子（chainmail）・竜/魚の鱗（scales）・屋根瓦（shingles）・綾織り（diagonal）の質感パターンを生成する。単体タイルにも composite.layers(mode="heightAdd") の凹凸バンプにも使える

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("linen" | "chainmail" | "scales" | "shingles" | "diagonal") | `"scales"` | 模様の種類（linen=布 / chainmail=鎖帷子 / scales=鱗 / shingles=瓦 / diagonal=綾織り） |
| `scale` | int (制限 2..32, 目安 2..16) | `4` | 1 モジュール（1 枚の鱗・1 輪の鎖・1 織り目）の大きさ（px） |
| `depth` | number (制限 0..1.5, 目安 0.1..1) | `0.75` | 高さマップの凹凸強度（heightAdd 合成時にもそのまま効く） |
| `ramp` | ramp | `""` | パレットランプ参照（例: "@scale"）。指定すると pixel.shade で立体陰影が付く |
| `color` | color | `"#68829e"` | ramp 未指定時の基本色 |
| `accentColor` | color | `""` | 省略可。鎖の隙間・瓦の溝・織り目の交差溝に置く暗色 |
| `offset` | vec2 | `[0,0]` | 模様の平行移動オフセット [dx, dy] |
| `seed` | int (目安 0..9999) | `1` | 微細な個体差揺らぎ用シード |

### 例

```json
{
  "type": "pattern.weave",
  "style": "scales",
  "scale": 5,
  "depth": 0.8,
  "ramp": "@dragon"
}
```

## `pattern.checker`

シームレスな市松・ダイヤ・縞・斜めストライプ模様を描く。ダンジョン床タイル・布地・屋根瓦・金属の光沢帯マスクに使う

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("checker" | "diamond" | "stripeH" | "stripeV" | "diag") | `"checker"` | checker=市松、diamond=ひし形、stripeH=横縞、stripeV=縦縞、diag=45 度斜め縞 |
| `cellW` | int (制限 1.., 目安 1..64) | `4` | セルの幅または帯の周期（px） |
| `cellH` | int (制限 1.., 目安 1..64) | `4` | セルの高さ（px） |
| `colorA` | color | `"#8b9bb4"` | 模様 A の色（transparent で透過） |
| `colorB` | color | `"#5a6988"` | 模様 B の色（transparent で透過） |
| `rampA` | ramp | `""` | 模様 A にランプを割り当てる場合に指定 |
| `rampB` | ramp | `""` | 模様 B にランプを割り当てる場合に指定 |
| `bevel` | bool | `false` | true にすると各市松セルの縁にわずかなベベル高さを付ける |
| `offset` | vec2 | `[0,0]` | 模様のずらし [x, y]（px） |

### 例

```json
{
  "type": "pattern.checker",
  "mode": "checker",
  "cellW": 8,
  "cellH": 8,
  "rampA": "@tileLight",
  "rampB": "@tileDark",
  "bevel": true
}
```

## `pattern.wood`

シームレス対応の木目・板張り模様を描く。床タイル・宝箱・木箱・ドア・盾・柵に使う

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `plankSize` | int (制限 2.., 目安 3..32) | `4` | 板 1 枚の幅（目地込み、px）。キャンバス辺の約数にするとシームレスになる |
| `mortar` | int (制限 0.., 目安 0..2) | `1` | 板と板の隙間の太さ（px） |
| `direction` | enum ("h" | "v") | `"h"` | h は横板、v は縦板 |
| `grain` | number (制限 0..1, 目安 0..1) | `0.45` | 木目筋の強さ（0〜1） |
| `joints` | bool | `true` | true にすると板の長手方向にも継ぎ目を入れる |
| `ramp` | ramp | `""` | 木材のパレットランプ（例: "@wood"）。pixel.shade で自然な陰影が付く |
| `color` | color | `"#9c6340"` | ramp 未指定時の木材色 |
| `mortarColor` | color | `"#2b1b1c"` | 板の隙間色（明示色として保護される） |
| `offset` | vec2 | `[0,0]` | 全体の位置ずらし [x, y]（px） |
| `seed` | int | `1` | 乱数シード（整数） |

### 例

```json
{
  "type": "pattern.wood",
  "plankSize": 4,
  "mortar": 1,
  "direction": "h",
  "grain": 0.45,
  "ramp": "@wood",
  "mortarColor": "@ink",
  "seed": 5
}
```

## `pattern.foliage`

シームレス対応の葉クラスター・草むら・苔模様を描く。草原タイル・木冠・茂み・ダンジョンの苔に使う

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `clusters` | int (制限 1.., 目安 1..64) | `12` | 葉・草の塊（クラスター）の個数 |
| `leafSize` | int (制限 2.., 目安 2..12) | `4` | 1 クラスターの基準幅（px） |
| `style` | enum ("tuft" | "canopy") | `"tuft"` | tuft は草原の草束、canopy は丸い葉の茂み・樹冠 |
| `ramp` | ramp | `""` | 葉・草のパレットランプ（例: "@grass"） |
| `bgColor` | color | `""` | 下地の地面/影色（省略すると透明背景にクラスターだけを描く） |
| `tile` | bool | `true` | true にするとキャンバス端を折り返してシームレスにする |
| `seed` | int | `1` | 乱数シード（整数） |

### 例

```json
{
  "type": "pattern.foliage",
  "clusters": 14,
  "leafSize": 4,
  "style": "tuft",
  "ramp": "@grass",
  "bgColor": "@grass[1]",
  "tile": true,
  "seed": 3
}
```

## `pattern.ornament`

バロック金唐草（filigree）・ゴシックトレーサリー（gothic）・ケルト組み紐（celtic）・SF 発光回路（circuit）・王室ダマスク（damask）・古代ルーン刻印（runic）を 5 種対称軸・立体ベベル heightMap・解析 3D 法線 normalOverride 付きで描く彫刻レリーフ生成ノード。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（省略時は透明キャンバスへレリーフのみ描き、composite.layers の clip/heightAdd に流せる） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("filigree" | "gothic" | "celtic" | "circuit" | "damask" | "runic") | `"filigree"` | 紋様スタイル（filigree / gothic / celtic / circuit / damask / runic）。 |
| `symmetry` | enum ("none" | "x" | "xy" | "radial4" | "radial8") | `"xy"` | 対称軸（none=全面タイル / x=左右対称 / xy=上下左右 4 分割対称 / radial4=4 方向放射対称 / radial8=8 方向紋章ロゼット対称）。 |
| `x` | int (制限 -128..1024, 目安 0..512) | `0` | 描画領域の左上 X（px）。 |
| `y` | int (制限 -128..1024, 目安 0..512) | `0` | 描画領域の左上 Y（px）。 |
| `w` | int (制限 -1..1024, 目安 -1..512) | `-1` | 描画領域の幅（負値でキャンバス全幅）。 |
| `h` | int (制限 -1..1024, 目安 -1..512) | `-1` | 描画領域の高さ（負値でキャンバス全高）。 |
| `scale` | number (制限 4..128, 目安 6..48) | `14` | 1 紋様モジュールの基準サイズ（px）。 |
| `thickness` | number (制限 0.5..8, 目安 0.7..4) | `1.45` | 唐草・配線・組み紐の線幅半径（px）。 |
| `density` | number (制限 0.1..1, 目安 0.2..1) | `0.72` | 細部装飾・配線・ルーンの充填密度（0..1）。 |
| `border` | bool | `true` | true にすると描画領域の外周へ彫刻ベベル額縁を同時に描く。 |
| `ramp` | ramp | `""` | 彫刻レリーフのパレットランプ（省略時は既定のアンティーク金ランプ）。 |
| `bgColor` | color | `""` | 任意の背景塗り色（省略時は透明出力で clip/heightAdd 合成に最適）。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `0` | HD-2D 自発光強度（circuit 発光配線・runic 古代刻印で pixel.bloom 連動）。 |
| `height` | int (制限 1..255, 目安 1..255) | `224` | レリーフ頂上の高さマップ基準値。 |
| `writeNormal` | bool | `true` | 彫刻ベベル斜面の解析 3D 法線を normalOverride へ書き出す。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 回路配線・ルーン記号配置の決定論シード。 |

### 例

```json
{
  "type": "pattern.ornament",
  "style": "filigree",
  "symmetry": "radial8",
  "scale": 14,
  "thickness": 1.4,
  "border": true,
  "ramp": "@gold"
}
```

## `pattern.autotile`

16 枚（4 方向）・47 枚（8 方向ブロブ）・wall16（RPG 縦壁/崖 16 枚）のオートタイルセットを一括生成する。崖・段差壁面（cliffHeight）や 2 地形ブレンド（dither / shore）にも対応し、高さマップで pixel.shade / 法線マップと連動する

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `layout` | enum ("bitmask16" | "blob47" | "wall16" | "single") | `"bitmask16"` | bitmask16（4×4=16枚）、blob47（12×4=47枚・Godot/RPG 標準）、wall16（4×4=16枚・RPG A3/A4 壁・崖専用）、single（mask 指定の単体 1 枚） |
| `wallStyle` | enum ("cliff" | "brick" | "wood" | "plaster") | `"cliff"` | layout=wall16 時の壁面スタイル（cliff=岩崖地層 / brick=石積みレンガ / wood=木板張り / plaster=漆喰＋梁） |
| `tileSize` | int (制限 6..64, 目安 8..64) | `16` | 1 タイルの大きさ（px）。bitmask16 は 4×4、blob47 は 12×4 タイルを並べる |
| `mask` | int (制限 0..255, 目安 0..255) | `255` | layout=single 時の 8 方向ビットマスク（N=1, NE=2, E=4, SE=8, S=16, SW=32, W=64, NW=128） |
| `borderPx` | int (制限 1..16, 目安 1..8) | `2` | 左右・下・内角の縁の太さ（px） |
| `topLipPx` | int (制限 1..16, 目安 1..10) | `3` | 上辺（北側露出辺）の縁・草リップの厚み（px） |
| `bevel` | int (制限 0..16, 目安 0..6) | `2` | 縁の立体ベベル幅（px） |
| `roughness` | number (制限 0..1, 目安 0..1) | `0.35` | 縁リップと地肌の有機的な揺らぎ（0 で直線・幾何学的） |
| `roundCorners` | bool | `true` | true にすると外角 1px を丸めて自然なドット絵タイルにする |
| `fillRamp` | ramp | `""` | 内部地肌の明暗ランプ（"@dirt" 等） |
| `edgeRamp` | ramp | `""` | 露出縁・上辺リップの明暗ランプ（"@grass" 等。省略時は fillRamp を使用） |
| `fillColor` | color | `"#7a5842"` | fillRamp 未指定時の単色 |
| `edgeColor` | color | `""` | edgeRamp 未指定時の単色 |
| `outlineColor` | color | `""` | 外周 1px の縁取り色（"@ink" 等。省略すると輪郭なし） |
| `cliffHeight` | int (制限 0..32, 目安 0..16) | `0` | 南側露出辺に生成する崖・段差壁面の高さ（px、0 で崖なし） |
| `cliffRamp` | ramp | `""` | 崖壁面の明暗ランプ（"@cliff" 等。省略時は fillRamp を流用） |
| `cliffColor` | color | `""` | cliffRamp 未指定時の崖壁面色 |
| `blendMode` | enum ("none" | "dither" | "shore") | `"none"` | 外縁の 2 地形ブレンド（none=透明切り抜き / dither=Bayer ディザ境界 / shore=岸辺・波打ち際） |
| `underRamp` | ramp | `""` | blendMode 有効時に外縁へ露出させる下地地形のランプ（"@water" / "@sand" 等） |
| `underColor` | color | `""` | underRamp 未指定時の下地地形単色 |
| `foamColor` | color | `""` | blendMode=shore 時の波打ち際ハイライト色（省略時は underRamp 最明段） |
| `seed` | int (目安 0..9999) | `1` | テクスチャ揺らぎの決定的乱数シード |

### 例

```json
{
  "type": "pattern.autotile",
  "layout": "bitmask16",
  "tileSize": 16,
  "borderPx": 2,
  "topLipPx": 3,
  "cliffHeight": 5,
  "fillRamp": "@grass",
  "edgeRamp": "@grass",
  "cliffRamp": "@cliff",
  "outlineColor": "@ink"
}
```

## `pattern.isoTile`

2:1 アイソメトリック（等角投影）の地面ダイヤタイルを生成する。単体スラブ（single）または全面敷き詰めグリッド（grid）に対応し、チェッカー・石畳・草原の床をジャギーゼロで描ける

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("single" | "grid") | `"single"` | single=キャンバス中央の単体 2:1 ダイヤタイル / grid=キャンバス全体を 2:1 ダイヤ格子で敷き詰め |
| `tileW` | int (制限 8..128, 目安 8..96) | `32` | ダイヤ 1 枚の横幅（px、4 の倍数推奨。高さは自動で tileW/2） |
| `thickness` | int (制限 0..64, 目安 0..24) | `0` | mode=single 時の床スラブ側面厚み（px。0 で平らな地面タイル） |
| `style` | enum ("flat" | "checker" | "stone" | "grass") | `"stone"` | 床の質感スタイル（flat / checker / stone / grass） |
| `ramp` | ramp | `""` | 主タイルの明暗ランプ（例: "@stone" / "@grass"） |
| `altRamp` | ramp | `""` | style=checker 時の交互タイルランプ（省略時は ramp を使用） |
| `sideRamp` | ramp | `""` | thickness > 0 時のスラブ側面ランプ（省略時は ramp を使用） |
| `color` | color | `"#7b849b"` | ramp 未指定時のタイル単色 |
| `altColor` | color | `"#5b647a"` | altRamp 未指定時の交互タイル色 |
| `grooveColor` | color | `""` | 省略可。タイル境界の 1px 目地・線色 |
| `roughness` | number (制限 0..1, 目安 0..1) | `0.4` | 表面の高さ微揺らぎ |
| `offset` | vec2 | `[0,0]` | 描画位置オフセット [dx, dy] |
| `seed` | int (目安 0..9999) | `1` | テクスチャ揺らぎの決定的シード |

### 例

```json
{
  "type": "pattern.isoTile",
  "mode": "single",
  "tileW": 32,
  "thickness": 4,
  "style": "stone",
  "ramp": "@stone",
  "grooveColor": "@ink"
}
```

## `image.load`

既存のドット絵 PNG や高解像度 AI 生成画像（Nano Banana 3 等）を読み込む。pixelize=true で自動グリッドスナップ・背景透過除去・OKLCH パレットロック・マルチフレーム足元安定化を非破壊適用できる

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `file` | file | `""` | 読み込む PNG 画像のパス（グラフファイルからの相対パス。例: "assets/hero.png"） |
| `cellCols` | int (制限 1.., 目安 1..64) | `1` | スプライトシートの横コマ数（単体画像は 1） |
| `cellRows` | int (制限 1.., 目安 1..64) | `1` | スプライトシートの縦コマ数（単体画像は 1） |
| `cell` | int (制限 0..) | `0` | 読み込むコマ番号（0 始まり。式 "frame" で連番再生できる） |
| `offset` | vec2 | `[0,0]` | 配置位置のずらし [dx, dy]（px） |
| `center` | bool | `true` | true にすると画像をキャンバス中央へ自動配置する（false は左上 [0,0] 基準） |
| `quantizeRamp` | ramp | `""` | 省略可。指定すると読み込んだ画像を輝度順でこのランプへ変換し、pixel.shade の対象にできる |
| `pixelize` | bool | `false` | Phase 29: true にすると高解像度 AI 画像（Nano Banana 3 等）を自動グリッド検出でミクセルゼロの整数ドット絵へスナップする |
| `targetSize` | vec2 | `[0,0]` | Phase 29: pixelize=true 時の変換先サイズ [w, h]（[0,0] はキャンバスサイズへ自動適合） |
| `sampleMode` | enum ("edgeAware" | "mode" | "medoid") | `"edgeAware"` | Phase 29: セル代表色抽出（edgeAware=輪郭鮮明 / mode=最頻色 / medoid=OKLab中央色） |
| `removeBg` | enum ("none" | "auto" | "chroma" | "checker") | `"none"` | Phase 29: 背景自動除去＆半透明フリンジ浄化（none / auto / chroma / checker） |
| `alphaThreshold` | int (制限 1..254, 目安 1..254) | `128` | Phase 29: 半透明フリンジ 2 値化閾値（1..254） |
| `paletteLock` | enum ("none" | "auto" | "graph" | "pico8" | "sweetie16" | "gameboy" | "endesga32" | "nes" | "apollo") | `"none"` | Phase 29: 取り込みパレットロック（none / graph=グラフパレット / endesga32 / pico8 / sweetie16 / gameboy / nes / apollo / auto） |
| `maxColors` | int (制限 0..64, 目安 0..64) | `0` | Phase 29: 0 で無制限、>0 で OKLCH k-means++ 自動減色（paletteLock=none/auto 時） |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"none"` | Phase 29: パレット量子化時の秩序ディザ |
| `cleanOrphans` | bool | `false` | Phase 29: true で孤立 1px ノイズを自動掃除する |
| `stabilize` | enum ("none" | "foot" | "center") | `"none"` | Phase 29: スプライトシートのコマ間ブレを足元（foot）または重心（center）で自動整数安定化する |

### 例

```json
{
  "type": "image.load",
  "file": "assets/hero.png",
  "offset": [
    0,
    0
  ],
  "center": true
}
```

## `xform.transform`

入力画像を整数グリッド上で移動（offset）・反転・90 度回転・ニアレスト拡大縮小（スクワッシュ＆ストレッチ）する。wrap=true でタイルスクロールも可能

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 変換する入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `offset` | vec2 | `[0,0]` | 移動量 [dx, dy]（px。四捨五入して整数スナップ） |
| `flipX` | bool | `false` | 左右反転 |
| `flipY` | bool | `false` | 上下反転 |
| `rotate90` | enum (0 | 90 | 180 | 270) | `0` | 時計回りの 90 度単位回転（0 / 90 / 180 / 270。ミクセルが一切出ない） |
| `scaleX` | number (制限 0.1..8, 目安 0.25..4) | `1` | 横倍率（ニアレストネイバー） |
| `scaleY` | number (制限 0.1..8, 目安 0.25..4) | `1` | 縦倍率（ニアレストネイバー） |
| `pivot` | vec2 | `[-1,-1]` | 反転・回転・拡大縮小の基準点 [px, py]。[-1, -1] のときはキャンバス中央 |
| `wrap` | bool | `false` | true にすると端からはみ出た画素を反対側へ折り返す（シームレスタイル移動向け） |

### 例

```json
{
  "type": "xform.transform",
  "in": "body",
  "offset": [
    0,
    -2
  ],
  "scaleX": 0.9,
  "scaleY": 1.15,
  "pivot": [
    12,
    20
  ]
}
```

## `xform.mirror`

片側だけ描いた絵を左右・上下に対称コピーする。正面キャラ・鎧・盾・宝石・剣など左右対称のドット絵を半分の手間で正確に作れる

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 対称コピーする入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `axis` | enum ("x" | "y" | "both" | "diag1" | "diag2") | `"x"` | 対称軸。x は左右、y は上下、both は 4 象限、diag1 は左上-右下対角（y=x）、diag2 は右上-左下対角（斜め剣・槍向け） |
| `source` | enum ("leftTop" | "rightBottom") | `"leftTop"` | どちら側を反対側へコピーするか。leftTop は左->右 / 上->下（diag は上側）、rightBottom は逆側 |
| `center` | vec2 | `[-1,-1]` | 対称軸の中心 [cx, cy]（px）。[-1, -1] はキャンバス中央。diag1 は (x-cx, y-cy) <-> (y-cy, x-cx)、diag2 は (x, y) -> (cx+cy-y, cx+cy-x) で反転する |

### 例

```json
{
  "type": "xform.mirror",
  "in": "halfShield",
  "axis": "x",
  "source": "leftTop"
}
```

## `xform.rotsprite`

RotSprite 方式（Scale2x 多段拡大 -> 任意角回転 -> クリーン縮小）で、ドット絵の線を潰さず任意角度へ回転する。武器振り・傾く頭・斜めアイコンに使う

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 回転する入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `angle` | number (目安 -360..360) | `0` | 時計回りの回転角（度）。アニメーションで武器振りや揺れを作れる |
| `pivot` | vec2 | `[-1,-1]` | 回転の中心 [px, py]。[-1, -1] のときはキャンバス中央 |
| `offset` | vec2 | `[0,0]` | 回転後の平行移動 [dx, dy]（px） |

### 例

```json
{
  "type": "xform.rotsprite",
  "in": "sword",
  "angle": {
    "from": -30,
    "to": 30,
    "ease": "inOutQuad"
  },
  "pivot": [
    8,
    12
  ]
}
```

## `xform.shear`

入力画像を整数グリッド上で水平・垂直にせん断（傾き変形）する。ダッシュの前傾・強風でのたなびき・斜め床への投影・アニメーションの予備動作に使う（半透明・にじみゼロ）

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 傾ける入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `shearX` | number (制限 -4..4, 目安 -1.5..1.5) | `0` | 水平せん断率（縦 1px ごとに横へずらす量。正の値で上が右へ傾く［anchor=bottom 時］） |
| `shearY` | number (制限 -4..4, 目安 -1.5..1.5) | `0` | 垂直せん断率（横 1px ごとに縦へずらす量） |
| `anchor` | enum ("bottom" | "top" | "center" | "left" | "right") | `"bottom"` | 動かさずに固定する基準位置（ダッシュ前傾は bottom、吊り下げ物は top） |
| `anchorPos` | int (制限 -1..512, 目安 -1..256) | `-1` | 固定軸の明示座標（px。-1 で不透明領域の端・中央から自動算出） |
| `wrap` | bool | `false` | true にすると端からはみ出た画素を反対側へ折り返す |

### 例

```json
{
  "type": "xform.shear",
  "in": "knight",
  "shearX": 0.25,
  "anchor": "bottom"
}
```

## `xform.deform`

ピクセル規律を守った 2.5D パース＆3D フリップ回転（perspective）・曲線しなり（bend）・膨張/くびれ（bulge）・4 隅自由ケージ（cage）変形。3×3 多数決スーパーサンプリングで半透明ゼロ・パレット厳守・法線＆高さマップを保持する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 変形する入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("bend" | "perspective" | "bulge" | "cage") | `"bend"` | bend=円弧曲げ（弓・尻尾・剣・大樹のしなり） / perspective=2.5D 台形パース＆3D Y/X 軸フリップ回転 / bulge=中心膨張・くびれ / cage=4 隅オフセットによる自由バイリニア変形 |
| `axis` | enum ("y" | "x") | `"y"` | mode=bend 時の主軸（y=縦長の木・塔・剣を左右へしならせる / x=横長の橋・翼・刃を上下へ反らせる） |
| `angle` | number (制限 -360..360, 目安 -180..180) | `24` | mode=bend 時の曲げ角（度。0 で無変形、正負で左右・上下にしなる） |
| `turnY` | number (制限 -86..86, 目安 -82..82) | `0` | mode=perspective 時の 2.5D Y 軸回転角（度。盾・コイン・紋章の 3D ターン演出に使う） |
| `turnX` | number (制限 -86..86, 目安 -82..82) | `0` | mode=perspective 時の 2.5D X 軸あおり／見下ろし傾き角（度） |
| `tiltX` | number (制限 -0.92..0.92, 目安 -0.8..0.8) | `0` | mode=perspective 時の横台形パース（正で上辺が狭く奥へ倒れる、負で下辺が狭くなる） |
| `tiltY` | number (制限 -0.92..0.92, 目安 -0.8..0.8) | `0` | mode=perspective 時の縦台形パース（正で右辺が手前へ大きく張り出す突き出しパース） |
| `perspDepth` | number (制限 0..1.5, 目安 0..0.85) | `0.28` | mode=perspective 時、turnY / turnX 回転に連動する遠近キーストーンの強さ |
| `strength` | number (制限 -1.5..2, 目安 -0.9..1.2) | `0.35` | mode=bulge 時の膨張（正）またはくびれ（負）の強さ |
| `radius` | number (制限 1..256, 目安 2..128) | `16` | mode=bulge 時の影響半径（px） |
| `pivot` | vec2 | `[-1,-1]` | 変形の中心基準点 [cx, cy]（負値で不透明バウンディングボックス中央を自動算出） |
| `tl` | vec2 | `[0,0]` | mode=cage 時の左上隅オフセット [dx, dy]（px） |
| `tr` | vec2 | `[0,0]` | mode=cage 時の右上隅オフセット [dx, dy]（px） |
| `br` | vec2 | `[0,0]` | mode=cage 時の右下隅オフセット [dx, dy]（px） |
| `bl` | vec2 | `[0,0]` | mode=cage 時の左下隅オフセット [dx, dy]（px） |

### 例

```json
{
  "type": "xform.deform",
  "in": "shield",
  "mode": "perspective",
  "turnY": "sin(t * TAU) * 38",
  "perspDepth": 0.32
}
```

## `xform.displace`

陽炎（heatHaze）・同心円衝撃波レンズ（shockwave）・水中コースティクス屈折（waterRefract）・次元ポータル渦巻き（vortex）・有機空間歪み（noiseWarp）・任意マップ勾配屈折（map）を 3×3 多数決スーパーサンプリングで半透明ゼロ・パレット厳守のまま適用する。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 2D 空間屈折・歪みを適用する入力画像 |
| `map` |  | mode=map 時に屈折勾配ソースとして参照する高さ／輝度マップ画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("heatHaze" | "shockwave" | "waterRefract" | "vortex" | "noiseWarp" | "map") | `"shockwave"` | 屈折・歪みモード（heatHaze / shockwave / waterRefract / vortex / noiseWarp / map）。 |
| `cx` | number (制限 -1..1024, 目安 -1..512) | `-1` | shockwave / vortex の中心 X（負値でキャンバス中央）。 |
| `cy` | number (制限 -1..1024, 目安 -1..512) | `-1` | shockwave / vortex の中心 Y（負値でキャンバス中央）。 |
| `strength` | number (制限 -48..48, 目安 -16..16) | `3.2` | 最大屈折・変位量（px。vortex では回転強度）。 |
| `radius` | number (制限 2..512, 目安 3..256) | `22` | shockwave の最大到達半径・vortex の渦影響半径（px）。 |
| `ringWidth` | number (制限 1..128, 目安 1.5..32) | `6` | shockwave レンズ波輪の厚み（px）。 |
| `progress` | number (制限 0..1, 目安 0..1) | `0.55` | shockwave の広がり進行度（0..1。"t" 式と連動して拡散衝撃波アニメになる）。 |
| `scale` | number (制限 2..128, 目安 3..64) | `10` | heatHaze / waterRefract / noiseWarp の空間波長（px）。 |
| `speed` | number (制限 0..16, 目安 0..6) | `1` | 1 ループ（t=0..1）あたりの波位相周期数（整数値で完全シームレスループ）。 |
| `preserveAlpha` | bool | `false` | true にすると元の不透明シルエット内部だけを屈折させ、外周輪郭を崩さない。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | noiseWarp の決定論シード。 |

### 例

```json
{
  "type": "xform.displace",
  "in": "portal",
  "mode": "vortex",
  "strength": 3.5,
  "radius": 24,
  "speed": 1
}
```

## `xform.squash`

体積を保ったまま足元（anchor）基準で縦横に潰す・伸ばす（スクワッシュ＆ストレッチ）。1 ノードでスライム・キャラの弾み・着地・呼吸アニメを作れる

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 変形する入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `amount` | number (制限 -0.8..0.85, 目安 -0.5..0.6) | `0` | 正値で縦に潰れて横へ広がり（着地・溜め）、負値で縦に伸びて横が細くなる（ジャンプ上昇） |
| `anchor` | vec2 | `[-1,-1]` | 変形の固定点 [ax, ay]（px）。[-1, -1] のときは canvas.anchor（既定は足元中央） |
| `offset` | vec2 | `[0,0]` | 変形後の追加移動 [dx, dy]（px。ジャンプ浮上など） |
| `preserveVolume` | bool | `true` | true のとき縦倍率に合わせて横倍率を反比例させ体積を保つ |

### 例

```json
{
  "type": "xform.squash",
  "in": "slime",
  "amount": {
    "keys": [
      [
        0,
        0
      ],
      [
        0.25,
        0.28
      ],
      [
        0.55,
        -0.25
      ],
      [
        1,
        0
      ]
    ]
  },
  "offset": [
    0,
    "round(-4 * sin(t * PI))"
  ]
}
```

## `xform.tile`

入力画像の左上 [0..stepX-1, 0..stepY-1] を stepX × stepY 間隔でキャンバス全面へ繰り返し並べる（ramp ID と高さマップも保持するため後段 pixel.shade をそのまま通せる）。瓦・鱗・波紋・装飾帯のシームレスタイルに使う

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 繰り返す元画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `stepX` | int (制限 1.., 目安 1..128) | `8` | 横方向の繰り返し周期（px） |
| `stepY` | int (制限 1.., 目安 1..128) | `8` | 縦方向の繰り返し周期（px） |
| `staggerX` | int (目安 -64..64) | `0` | 奇数段ごとの横ずらし（px）。レンガや鱗・波紋の互い違い配置に使う |
| `offset` | vec2 | `[0,0]` | 全体の位置ずらし [dx, dy]（px。アニメで水面やベルトを流せる） |

### 例

```json
{
  "type": "xform.tile",
  "in": "waveStamp",
  "stepX": 8,
  "stepY": 4,
  "staggerX": 4,
  "offset": [
    "round(t * 8)",
    0
  ]
}
```

## `xform.wave`

固定アンカーからの遅れ位相付きで、マント・長髪・旗・草・水面・炎・おばけの裾を 1 ノードで滑らかに揺らす。cycles を整数にすると完全シームレスループになり、rampId/heightMap も保持するため後段 pixel.shade と連動する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 揺らす入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `axis` | enum ("x" | "y") | `"x"` | 揺れの方向（x=横波：マント・髪・草・水面、y=縦波：はためく旗・翼・リボン） |
| `amplitude` | number (制限 0..32, 目安 0..12) | `2` | 最大揺れ幅（px） |
| `wavelength` | number (制限 2..256, 目安 3..96) | `16` | 波の波長（px）。小さいほど細かい波、大きいほどゆったりしたうねり |
| `cycles` | number (制限 -16..16, 目安 -4..4) | `1` | 1 ループ（t=0..1）で進む波の周期数。整数（1, 2, -1 等）で完全シームレスループになる |
| `phase` | number (制限 -10..10, 目安 0..1) | `0` | 初期位相（0〜1） |
| `anchor` | enum ("none" | "top" | "bottom" | "left" | "right") | `"top"` | 揺れ幅 0px で固定する端（top=マント/髪、bottom=草/木、left=旗、none=水面全体） |
| `anchorPos` | int (制限 -1..512, 目安 -1..256) | `-1` | 固定端の明示座標（px。-1 なら不透明領域の端から自動算出） |
| `falloff` | number (制限 0.2..5, 目安 0.4..3) | `1.2` | 固定端から先端への揺れ増幅カーブ（1=線形、1.5=付け根がしっかり固定され先端が大きく揺れる） |
| `wrap` | enum ("auto" | "true" | "false") | `"auto"` | 端を折り返すか（auto は canvas.tile に追従。シームレス水面タイル向け） |

### 例

```json
{
  "type": "xform.wave",
  "in": "cape",
  "axis": "x",
  "amplitude": 2.5,
  "wavelength": 14,
  "cycles": 1,
  "anchor": "top"
}
```

## `xform.sway`

任意レイヤーへ根元ピン留め（top/bottom/left/right）の二次物理揺れ・風なびき・フォロースルー追従しなりを付与する。3×3 多数決スーパーサンプリングで半透明ゼロ・パレット厳守・法線＆高さマップを完全保持（ポニーテール・マント裾・提灯・翼・木枝に最適）。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 揺れ・追従しなりを適用する入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `pin` | enum ("top" | "bottom" | "left" | "right") | `"top"` | 固定する根元辺（top=髪・マント・提灯 / bottom=草木・羽飾り / left=旗・リボン左固定 / right=右固定）。 |
| `amplitude` | number (制限 -48..48, 目安 -16..16) | `2.8` | 自由端（先端）の最大揺れ振幅（px。cycles=0 時は直接オフセットとして使える）。 |
| `wind` | number (制限 -64..64, 目安 -20..20) | `0` | 一定方向への風なびきバイアス（px。正で右／下、負で左／上へしなやかに傾く）。 |
| `cycles` | number (制限 0..12, 目安 0..4) | `1` | 1 ループ（t=0..1）あたりの往復揺れ周期数（整数値で完全ループ。0 で静的／式制御モード）。 |
| `phase` | number (制限 -4..4, 目安 -1..1) | `0` | フォロースルー位相遅れ（0..1。例: 体=0、髪=0.12、マント=0.22 で生きた追従運動）。 |
| `stiffness` | number (制限 0.25..6, 目安 0.5..4) | `1.7` | しなりカーブ指数 u^stiffness（1.0=剛体振り子、1.6〜2.2=自然な髪・布の鞭しなり、3.0=先端のみ柔らかく揺れる）。 |
| `waveLag` | number (制限 0..3, 目安 0..1.5) | `0.35` | 根元から先端へ伝わる遅延位相量（>0 で先端が根元より遅れて追従し、布・髪の有機感が出る）。 |
| `pinCoord` | int (制限 -1..1024, 目安 -1..512) | `-1` | 根元の明示座標（負値で不透明バウンディングボックスの根元端を自動検出）。 |

### 例

```json
{
  "type": "xform.sway",
  "in": "ponytail",
  "pin": "top",
  "amplitude": 2.5,
  "wind": 1.2,
  "cycles": 1,
  "phase": 0.14,
  "stiffness": 1.8,
  "waveLag": 0.4
}
```

## `xform.subpixel`

小数移動量（dx, dy）の端数に応じて進行方向エッジ（edge）または内部明度境界を含む 0.25px 単位（lumaBand）のパレット明暗段をずらし、1px 未満の滑らかな呼吸・微振動（サブピクセルアニメーション）を半透明ゼロで表現する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | サブピクセル移動を掛ける入力画像（pixel.shade 後推奨） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("edge" | "lumaBand") | `"edge"` | サブピクセル方式（edge=既存互換の外縁明暗シフト / lumaBand=シルエット＆内部明度境界の両方を 0.25px 単位で滑らか補間する職人呼吸モード）。 |
| `dx` | number (制限 -64..64, 目安 -8..8) | `0` | 小数対応の横移動量（px。例: "sin(t * TAU) * 0.6"） |
| `dy` | number (制限 -64..64, 目安 -8..8) | `0` | 小数対応の縦移動量（px。例: "sin(t * TAU) * 0.5"） |
| `threshold` | number (制限 0.01..0.49, 目安 0.05..0.49) | `0.25` | 端数（|frac|）がこの値以上のときエッジ明暗シフトを発動する（lumaBand 時は 0.12 以上で 0.25px 段階補間も発動） |
| `shiftSteps` | int (制限 1..3, 目安 1..2) | `1` | ランプ上でずらす段数（1 が自然な 0.5px 呼吸） |
| `preserveOutline` | bool | `false` | true にすると最外周 1px の暗い輪郭線画素を保護し、輪郭を滲ませず内部のハイライトとシルエットだけを滑らかに呼吸させる。 |

### 例

```json
{
  "type": "xform.subpixel",
  "in": "shaded",
  "mode": "lumaBand",
  "dy": "sin(t * TAU) * 0.55",
  "threshold": 0.2,
  "shiftSteps": 1,
  "preserveOutline": true
}
```

## `pixel.shade`

高さプロファイルと統一光源からドット絵の明暗を計算し、各パーツのパレットランプ（ramp）へ割り当てる。1 パス内のランプ別材質マップ（matte/metal/gem/cloth/skin/chrome/velvet/iridescent）・Pixel AO・リムライト・法線連動カラーバウンス・局所点光源・スペキュラに対応し、ramp を持たない明示色画素はそのまま保護する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 陰影を付ける入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `light` | vec2 | `[-1,-1]` | 光源の向き [lx, ly]。[-1, -1] が左上光源（ドット絵の王道） |
| `ambient` | number (制限 0..1, 目安 0..1) | `0.52` | 基本の明るさ（0〜1）。上げると全体的に明るく、下げると影が広くなる |
| `strength` | number (制限 0..5, 目安 0..3) | `1` | 陰影コントラストの強さ |
| `material` | enum ("matte" | "metal" | "gem" | "cloth" | "skin" | "chrome" | "velvet" | "iridescent") | `"matte"` | 既定の材質シェーディング（matte=標準 / metal=金属 / gem=宝石 / cloth=布 / skin=血色SSS肌 / chrome=空・地平・地面の環境反射鋼 / velvet=起毛逆光布 / iridescent=角度色相シフト玉虫色） |
| `materials` | map<@ramp, "matte" | "metal" | "gem" | "cloth" | "skin" | "chrome" | "velvet" | "iridescent"> | `{}` | ランプ別の材質上書きマップ（例: { "@armor": "chrome", "@cape": "velvet", "@gem": "gem", "@skin": "skin" }）。1 パス内でパーツ間の AO・落ち影を保ったまま部位別に質感シェーディングできる |
| `specular` | number (制限 0..2, 目安 0..1) | `0` | 追加スペキュラ反射の強さ（0=なし。metal/gem/chrome 以外でも艶を出したいときに指定） |
| `specularPower` | number (制限 1..64, 目安 2..32) | `8` | スペキュラの鋭さ（値が大きいほどハイライト点が小さくなる） |
| `ao` | number (制限 0..1, 目安 0..1) | `0` | Pixel AO（パーツ接合部・凹みの自動陰影の強さ。0.3〜0.6 で大型キャラや岩・樹木の立体感が締まる） |
| `aoRadius` | int (制限 1..4, 目安 1..3) | `1` | Pixel AO の探索半径（px）。16〜24px は 1、32〜64px は 2 が目安 |
| `rimStrength` | number (制限 0..1, 目安 0..1) | `0` | リムライト（逆光エッジ光）の強さ（0=なし。0.4〜0.8 で暗背景でのシルエットが映える） |
| `rimLight` | vec2 | `[1,1]` | リムライトの向き [rx, ry]。既定 [1, 1] は左上主光源の反対側（右下エッジ）を照らす |
| `rimColor` | color | `""` | リムライトの色（省略時は画素自身のランプ最明段へ寄せるため色数が増えない。冷色/魔法色を入れると強い空気感が出る） |
| `rimSnapToPalette` | bool | `true` | true にすると rimColor 合成後の色を既存パレットまたは rimColor の近い色へスナップし、色数膨張を防ぐ |
| `rimSilhouetteOnly` | bool | `true` | true（既定）にすると外周シルエット端だけにリムライトを適用し、内部パーツ境界の不要な白筋を防ぐ |
| `bounceDir` | vec2 | `[0,1]` | 法線連動カラーバウンス光（地面反射・横からの環境光等）の向き [bx, by]。既定 [0, 1] は下向き面への地面照り返し |
| `bounceColor` | color | `""` | 法線連動カラーバウンス光の色（空文字なら無効。例: 草原の緑・溶岩の橙・空の青） |
| `bounceStrength` | number (制限 0..1.5, 目安 0..1) | `0` | 法線連動カラーバウンスの強さ（0=無効。0.35〜0.75 で正しい向きの面だけに自然な環境照り返しが入る） |
| `pointLight` | vec2 | `[0,0]` | 法線連動・局所点光源の 2D 座標 [px, py]（松明・魔法コア・発光刃の位置。式やアニメ対応） |
| `pointZ` | number (制限 1..128, 目安 2..48) | `10` | 局所点光源の仮想高さ Z（小さいほど光源を向いた近い面だけが鋭く照らされる） |
| `pointRadius` | number (制限 1..256, 目安 4..128) | `24` | 局所点光源の到達半径（px） |
| `pointColor` | color | `""` | 局所点光源の色（省略時は画素自身のランプ明度を押し上げるため色数が増えない） |
| `pointStrength` | number (制限 0..3, 目安 0..2) | `0` | 法線連動・局所点光源の強さ（0=無効） |
| `snapLightsToPalette` | bool | `true` | true にすると bounceColor / pointColor 合成後の色を既存パレットまたは光源色の近い色へスナップし、色数膨張を防ぐ |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"none"` | 明暗の境界に掛けるディザ（bayer2/bayer4/checker/blueNoise=有機点描/hatch45・hatch135=斜線版画/crosshatch=クロスハッチ/halftone=網点/scanline=横線） |
| `ditherSpread` | number (制限 0..1, 目安 0..1) | `0.45` | ディザを掛ける境界帯の幅（0〜1） |
| `castShadow` | bool | `true` | true にすると手前・高いパーツから隣り合う低いパーツへ 1px の落ち影を落とす |
| `ramp` | ramp | `""` | 省略可。入力画素がランプを持たない場合に代わりに使うフォールバックランプ |
| `wrap` | enum ("auto" | "true" | "false") | `"auto"` | 端の高さ参照を折り返すか。auto は canvas.tile に追従する |

### 例

```json
{
  "type": "pixel.shade",
  "in": "merged",
  "light": [
    -1,
    -1
  ],
  "ambient": 0.52,
  "strength": 1,
  "material": "matte",
  "materials": {
    "@armor": "chrome",
    "@cape": "velvet",
    "@gem": "gem"
  },
  "ao": 0.35,
  "rimStrength": 0.5
}
```

## `pixel.clusterShade`

pixel.shade 後の陰影をドット絵らしい大きな面（クラスター）へ統合し、1〜2px の細かな陰影ノイズ・輪郭沿いバンディング・内部ジャギーを整理する。外周シルエット・輪郭線・目などの非ランプ画素は厳密に保護する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | クラスター整理する入力画像（pixel.shade 後・pixel.outline 前後どちらでも使用可） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `minCluster` | int (制限 1..16, 目安 1..8) | `3` | 同一ランプ内でこの画素数未満の極小陰影クラスターを周囲の最頻トーンへ吸収する（3 で 1〜2px の細粒を統合） |
| `antiBanding` | bool | `true` | true にすると輪郭線直下で 1px 幅に並走するバンディング（枕塗り段差）を緩和する |
| `smoothJaggies` | bool | `true` | true にするとクラスター境界の 1px 飛び出し（内部ジャギー）を周囲色へ馴染ませる |
| `preserveEmissive` | bool | `true` | true にすると自発光（emissiveMap > 0）画素を保護する |
| `passes` | int (制限 1..5, 目安 1..3) | `1` | 整理パスの反復回数（1〜2 が推奨） |

### 例

```json
{
  "type": "pixel.clusterShade",
  "in": "shaded",
  "minCluster": 3,
  "antiBanding": true,
  "smoothJaggies": true,
  "passes": 1
}
```

## `pixel.stylize`

幾何図形の直線・楕円境界やトーン境界に有機的な手描きクラスター揺らぎ（edgeRoughness / toneBreakup）を与えつつ、髪・シルク・ブラッシュ金属の曲線に沿う異方性光沢帯（anisoSheen・天使の輪／毛束ノッチ）を自動付与する絵画仕上げノード。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 絵画仕上げ・異方性光沢を適用する入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `edgeRoughness` | number (制限 0..1, 目安 0..1) | `0.25` | シルエット外縁に 2〜3px 塊の有機的な手描き揺らぎを加える強さ（0=輪郭維持、0.2〜0.5=石・布・髪の自然な崩し）。 |
| `toneBreakup` | number (制限 0..1, 目安 0..1) | `0.35` | 内部の機械的な階調境界を 2〜3px の筆触クラスターへ崩す強さ（0=無効）。 |
| `clusterScale` | number (制限 1..16, 目安 1.2..8) | `2.6` | 筆触クラスター揺らぎの空間スケール（px。2.2〜3.5 で孤立ドットのない手描き筆致）。 |
| `anisoSheen` | number (制限 0..1, 目安 0..1) | `0` | 髪・シルク・金属の異方性光沢帯（天使の輪・弧状ハイライト）の強さ（0=無効、0.7〜1.0 で鮮明な光沢帯）。 |
| `sheenCenter` | vec2 | `[-1,-1]` | 異方性光沢帯の基準中心 [cx, cy]（負値で対象領域 / maskRamp の重心へ自動配置）。 |
| `sheenOffset` | number (制限 -1.5..1.5, 目安 -0.8..0.8) | `-0.18` | 光沢帯の縦オフセット比（-0.15〜-0.25 で頭頂やや下の髪に自然な天使の輪が乗る）。 |
| `sheenAngle` | number (目安 -180..180) | `-14` | 異方性光沢帯の傾き角（度）。 |
| `sheenWidth` | number (制限 0.5..24, 目安 1..10) | `2.6` | 異方性光沢帯の基準太さ（px）。 |
| `sheenArc` | number (制限 -2..2, 目安 -1..1) | `0.36` | 光沢帯のアーチ湾曲率（正値で上向きアーチ、負値で下向きアーチ）。 |
| `sheenStrands` | number (制限 0..1, 目安 0..1) | `0.65` | 光沢帯を毛束・繊維状のノッチへ区切る強さ（0=滑らかな帯、0.5〜0.85=手描きドット絵らしい毛束ハイライト）。 |
| `sheenColor` | color | `""` | 異方性光沢の色（省略時は画素自身のランプ最明段または自動明化色を使用）。 |
| `maskRamp` | ramp | `""` | 特定ランプの部位（例: @hair / @silk）だけに効果を限定したい場合に指定（省略時は全体）。 |
| `preserveOutline` | bool | `true` | true にすると最外周 1px の暗い輪郭線画素を保護する。 |
| `cleanOrphans` | bool | `true` | true にすると崩し後に生じた孤立 1px ドットを自動掃除する。 |
| `snapToPalette` | bool | `true` | true にすると光沢合成後の色を既存グラフパレット内へスナップして色数膨張を防ぐ。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 筆触揺らぎと毛束パターンの決定論シード。 |

### 例

```json
{
  "type": "pixel.stylize",
  "in": "shaded",
  "maskRamp": "@hair",
  "edgeRoughness": 0.15,
  "toneBreakup": 0.45,
  "anisoSheen": 0.9,
  "sheenArc": 0.4,
  "sheenStrands": 0.72
}
```

## `pixel.weather`

高さマップ・曲率・パーツ接合部（AO）を解析し、凸エッジの塗装剥げ／金属擦れ（wear）、上向き面への雪・苔・砂の自動堆積（accumulate）、凹み・足元の錆・汚れ（grime）、分岐ひび割れ（cracks）、鍛造ハンマー目・鱗・毛並み等の微細質感（microTex）を形状に沿って自動付与する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | ウェザリングを施す入力画像（pixel.shade 後・pixel.outline 前が推奨） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("wear" | "accumulate" | "grime" | "cracks" | "microTex") | `"wear"` | wear=凸エッジ摩耗・金属擦れ / accumulate=上向き面への雪・苔・砂堆積 / grime=凹み・接合部・足元の汚れ・錆 / cracks=分岐1pxひび割れ / microTex=鍛造目・点描・毛並み・鱗・木目 |
| `texture` | enum ("hammered" | "stipple" | "fur" | "scales" | "grain") | `"hammered"` | mode=microTex 時に使う表面パターン（hammered=鍛造ハンマー目 / stipple=石肌点描 / fur=毛並み / scales=鱗 / grain=繊維・木目） |
| `maskRamp` | ramp | `""` | 省略可。指定するとこのパレットランプの画素だけに限定適用する（例: "@stone" や "@armor" だけを対象にする） |
| `ramp` | ramp | `""` | 堆積・苔・雪・錆・擦れに使うパレットランプ（例: "@moss", "@snow", "@rust"）。省略時は元画素自身のランプ段を上下させて色数ゼロ増で表現する |
| `color` | color | `""` | ramp 未指定時の明示色（省略時は元画素のランプ明暗段シフトを使う） |
| `amount` | number (制限 0..1, 目安 0..1) | `0.55` | ウェザリングの密度・被覆量（0〜1） |
| `thickness` | int (制限 1..12, 目安 1..6) | `2` | accumulate の積もり厚み / grime の広がり / cracks の亀裂本数と長さスケール（px） |
| `drip` | number (制限 0..1, 目安 0..1) | `0.35` | accumulate 時、縁から下へ有機的に垂れ下がる苔・雪ツララの度合い（0〜1） |
| `highlightEdge` | bool | `true` | true にすると cracks の光側縁に 1px ベベルハイライト、accumulate の上縁に明るい頂点ハイライトを自動付与する |
| `bottomBias` | number (制限 0..1, 目安 0..1) | `0.4` | grime 時、下部・接地側へ汚れや湿り気を集中させる度合い（0=凹み・接合部のみ、1=足元重視） |
| `seed` | int (目安 0..9999) | `1` | 決定的ランダムシード |
| `preserveEmissive` | bool | `true` | true にすると自発光（emissiveMap > 0）画素を保護する |

### 例

```json
{
  "type": "pixel.weather",
  "in": "shaded",
  "mode": "accumulate",
  "maskRamp": "@stone",
  "ramp": "@moss",
  "amount": 0.65,
  "thickness": 2,
  "drip": 0.4,
  "seed": 7
}
```

## `pixel.glow`

ピクセル規律を守ったドット発光・魔法オーラ・ブルームを生成する。mask 入力でルーンや目・刃だけを発光でき、dither / banded モードなら半透明ゼロで美しい発光ハローを描ける

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 発光を乗せるベース画像（mask 未指定時はこの画像自体が発光元） |
| `mask` |  | 省略可。指定すると mask の不透明画素だけを発光元にし、in の上へ発光ハローと照り返しを重ねる |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `color` | color | `"#73eff7"` | 発光色（ramp 未指定時に使用。空文字にすると発光元画素の色を引き継ぐ） |
| `ramp` | ramp | `""` | 発光ハローの色を割り当てるパレットランプ（例: "@magic"）。指定するとパレット内の色だけで発光を描く |
| `radius` | int (制限 1..24, 目安 1..12) | `3` | 発光の広がり半径（px） |
| `intensity` | number (制限 0..4, 目安 0.1..2) | `0.9` | 発光の強さ・ハローの密度 |
| `mode` | enum ("dither" | "banded" | "soft") | `"dither"` | dither=完全不透明の秩序ディザ発光（推奨・半透明ゼロ）/ banded=不透明の段差オーラ / soft=半透明ブルーム（allowSemiAlpha向け） |
| `ditherMatrix` | enum ("bayer4" | "bayer2" | "checker") | `"bayer4"` | mode=dither 時に使うディザ行列 |
| `minLuminance` | number (制限 0..1, 目安 0..1) | `0` | mask 未指定時、この輝度（0〜1）以上の画素だけを発光対象にする（0 で全不透明画素、0.75 でハイライトだけ自動ブルーム） |
| `innerBoost` | number (制限 0..1, 目安 0..1) | `0.35` | 発光コア画素自体を白/最明段へ持ち上げる強さ（0 で元のまま） |
| `surfaceTint` | number (制限 0..1, 目安 0..1) | `0.35` | 発光元以外の既存不透明画素（鎧・柄など）へ乗せる光の照り返し強さ |
| `haloOnly` | bool | `false` | true にすると元の絵を除き発光ハローだけを出力する |
| `cleanOrphans` | bool | `true` | true にすると mode=dither 最外周の孤立 1px ドットを自動整理して清潔に保つ |
| `snapToPalette` | bool | `true` | true にすると surfaceTint の照り返し色を既存パレット内の近い色へスナップし、パレット色数の膨張を防ぐ |

### 例

```json
{
  "type": "pixel.glow",
  "in": "shaded",
  "mask": "magicRunes",
  "ramp": "@magic",
  "radius": 3,
  "mode": "dither",
  "intensity": 0.9
}
```

## `pixel.bloom`

単体グラフ内で emissiveMap（または高輝度閾値）から光学ブルームハロー＆4 芒スターグレア（十字光芒）を放射する。blueNoise 等 10 種ディザ＋snapToPalette により半透明ゼロ・パレット規律厳守のまま鮮烈な発光演出を実現する。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 光学ブルームを適用する入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `source` | enum ("emissive" | "luma" | "both") | `"emissive"` | 発光ソース（emissive=emissiveMap 画素のみ / luma=明度閾値以上の画素 / both=両方）。 |
| `threshold` | number (制限 0.05..1, 目安 0.2..0.98) | `0.78` | source が luma / both のとき発光とみなす輝度閾値（0..1）。 |
| `radius` | int (制限 1..32, 目安 1..16) | `5` | ブルームハローの広がり半径（px）。 |
| `intensity` | number (制限 0..4, 目安 0.05..2) | `0.85` | ブルーム発光強度（不透明面への回り込み光と外周ハロー密度）。 |
| `starLength` | int (制限 0..48, 目安 0..20) | `0` | 4 芒スターグレア（十字光芒）の最大長さ（px。0 でオフ、5〜12 で宝石・刃先・ランタンの鋭い光芒）。 |
| `starAngle` | number (目安 -180..180) | `0` | 4 芒スターグレアの回転角（度。0=十字、45=X 字）。 |
| `tint` | color | `""` | ブルーム色味の上書き（省略時は各発光画素の元色をそのまま放射）。 |
| `insideOnly` | bool | `false` | true にすると既存不透明画素の内部だけへ光を回り込ませ、透明領域へシルエットを広げない。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"blueNoise"` | 外周ハロー境界およびスナップ時のドット絵ディザ方式（半透明ゼロで美しい光減衰）。 |
| `snapToPalette` | bool | `true` | true にするとブルーム後の色を既存グラフパレット内の最近傍色へスナップし色数膨張を防ぐ。 |
| `cleanOrphans` | bool | `true` | true にすると透明領域へ追加した外周ディザ端の孤立 1px ドットを自動掃除する。 |

### 例

```json
{
  "type": "pixel.bloom",
  "in": "blade",
  "source": "emissive",
  "radius": 5,
  "intensity": 0.9,
  "starLength": 7,
  "dither": "blueNoise",
  "snapToPalette": true
}
```

## `pixel.rimlight`

シルエット外周 1〜2px のうち指定した逆光／第 2 光源方向を向くエッジだけに鋭いリムハイライトを付与し、暗背景からキャラ・武器・建築を立体分離する（明側輪郭柔化 softenOutline・ランプ限定 maskRamp・パレットスナップ対応）。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | リムライトを適用する入力画像（pixel.outline の後または前） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `light` | vec2 | `[0.85,-0.55]` | リムライト（逆光・第 2 光源）の 2D 方向 [lx, ly]（主光源 [-0.6, -0.8] の反対側 [0.85, -0.55] が定番）。 |
| `color` | color | `"#7cf0ff"` | リムハイライトの光色（例: 月光の冷シアン・炎の琥珀橙・魔法のマゼンタ）。 |
| `strength` | number (制限 0..1, 目安 0.05..1) | `0.8` | リム光のブレンド強度（1.0 で指定色そのまま、0.6〜0.85 で下地素材へ自然に馴染む）。 |
| `rimWidth` | int (制限 1..3, 目安 1..2) | `1` | リムハイライトの太さ（px。1px が最もシャープで名作ドット絵らしい）。 |
| `spread` | number (制限 0..0.98, 目安 0.05..0.9) | `0.34` | エッジ法線と光源方向の一致閾値（低いほど広範囲、高いほどエッジ先端のみ）。 |
| `skipOutline` | bool | `true` | true にすると最外周 1px の暗い輪郭線をスキップし、その 1px 内側の本体エッジへリム光を乗せる。 |
| `softenOutline` | bool | `false` | true にすると光が強く当たる側の外周輪郭線自体もリム色寄りへ柔らかく明るめにして、暗背景での立体分離を高める。 |
| `maskRamp` | ramp | `""` | 特定ランプの部位だけにリムライトを限定したい場合に指定（省略時は全体）。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `140` | リム画素へ書き込む HD-2D 自発光強度（0 で書き込まない）。 |
| `snapToPalette` | bool | `true` | true にすると既存グラフパレット内の近い色へスナップし色数膨張を防ぐ。 |

### 例

```json
{
  "type": "pixel.rimlight",
  "in": "outlined",
  "light": [
    0.85,
    -0.55
  ],
  "color": "#7cf0ff",
  "strength": 0.82,
  "rimWidth": 1,
  "skipOutline": true,
  "softenOutline": true
}
```

## `pixel.reflect`

水面・濡れ床・氷鏡への上下反転映り込みを生成する。正弦波リップル（完全シームレスループ対応）・距離ディザ減衰・水面色ティントを備え、HD-2D スペキュラマップへも高光沢を書き込む

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 映り込み元の画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `waterY` | int (制限 -1..512, 目安 -1..256) | `-1` | 水面の基準 Y 座標（px。-1 のときは入力画像の最下端を自動検出） |
| `gap` | int (制限 0..64, 目安 0..16) | `1` | 本体足元と映り込み開始位置のすき間（px） |
| `maxHeight` | int (制限 1..256, 目安 2..128) | `14` | 映り込みを描く最大縦幅（px） |
| `squashY` | number (制限 0.2..2, 目安 0.3..1.2) | `0.72` | 映り込みの縦圧縮率（0.6〜0.8 で自然な斜め俯瞰の水面圧縮になる） |
| `waveAmp` | number (制限 0..16, 目安 0..6) | `1.2` | 水面の横波リップル振幅（px） |
| `wavelength` | number (制限 2..128, 目安 2..32) | `6` | リップルの縦波長（px） |
| `cycles` | int (制限 -8..8, 目安 0..4) | `1` | 1 ループ（t=0..1）あたりの波進行サイクル数（整数で完全ループ） |
| `tintColor` | color | `"#2b5278"` | 水面の色味ティント（省略時は元色を暗めに落とす） |
| `tintStrength` | number (制限 0..1, 目安 0..1) | `0.45` | 水面色ティントの混ぜ具合（0..1） |
| `fade` | enum ("dither" | "solid" | "alpha") | `"dither"` | 減衰方式（dither=半透明ゼロの秩序ディザ減衰［推奨］ / solid=不透明 / alpha=半透明フェード） |
| `snapToPalette` | bool | `true` | true にするとティント後の色を既存パレット内の近い色へスナップし色数膨張を防ぐ |
| `composite` | bool | `true` | true のとき元の絵と映り込みを合成して返す（false は映り込み層のみ出力） |

### 例

```json
{
  "type": "pixel.reflect",
  "in": "hero",
  "gap": 1,
  "maxHeight": 12,
  "waveAmp": 1.2,
  "tintColor": "#2b5278",
  "fade": "dither"
}
```

## `pixel.caustics`

水底や泉に揺らぐボロノイ光網（コースティクス）をシームレス＆完全ループで生成する。in 入力へ重ねれば水面下の揺らめく光帯を半透明ゼロで描き、specularMap / emissiveMap へも自動反映する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 省略可。指定すると入力画像の不透明領域の上へコースティクス光網を重ねる |
| `mask` |  | 省略可。指定すると mask の不透明画素内だけにコースティクスを描く |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `cellsX` | int (制限 1..24, 目安 1..10) | `3` | 横方向のボロノイセル数（tile 時に整数周期） |
| `cellsY` | int (制限 1..24, 目安 1..10) | `3` | 縦方向のボロノイセル数 |
| `thickness` | number (制限 0.02..0.8, 目安 0.06..0.5) | `0.22` | 光網の太さ（ボロノイ境界幅） |
| `intensity` | number (制限 0..2, 目安 0.1..1.5) | `0.85` | コースティクスの明るさ・出現率 |
| `cycles` | int (制限 0..8, 目安 0..4) | `1` | ループ内の揺らぎ周期回数（0 で静止） |
| `dither` | bool | `true` | true にすると光網の縁を Bayer4 秩序ディザで滑らかに抜く（半透明ゼロ） |
| `ramp` | ramp | `""` | コースティクス色のパレットランプ（例: "@water"）。上位 2 段を使用 |
| `color` | color | `"#c8f6ff"` | ramp 未指定時のコースティクス光色 |
| `bgColor` | color | `""` | in 未指定時の背景色（省略時は透明） |
| `seed` | int (目安 0..9999) | `11` | シード値 |

### 例

```json
{
  "type": "pixel.caustics",
  "in": "waterBase",
  "cellsX": 3,
  "cellsY": 2,
  "thickness": 0.22,
  "cycles": 1,
  "ramp": "@water",
  "seed": 11
}
```

## `pixel.outline`

シルエットに 1px のドット絵アウトラインを付ける。mode=selective（セルアウト）は隣り合うパーツのランプ最暗色＋光源側/影側の強弱を自動選択して馴染ませる

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 輪郭を付ける入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("solid" | "selective" | "darken") | `"selective"` | solid は単色（color）、selective は隣接パーツのランプ最暗色を使った自然なセルアウト、darken は隣接画素を暗くした色 |
| `connectivity` | enum (4 | 8) | `4` | 4 は上下左右のみ（角が太くならずドット絵の標準）、8 は斜めも含む太めの輪郭 |
| `placement` | enum ("outside" | "inside") | `"outside"` | outside は外側に 1px 広げる、inside は絵の内縁 1px を輪郭色へ置き換える（16x16 いっぱいの絵で端切れを防げる） |
| `color` | color | `"#181425"` | 輪郭の基準色（solid ではそのまま使用、selective の影側ブレンドにも使う） |
| `darkenAmount` | number (制限 0..1, 目安 0.1..0.95) | `0.58` | mode=darken 時の暗さ（0〜1） |
| `light` | vec2 | `[-1,-1]` | mode=selective で光源側の輪郭を少し柔らかくし、影側を濃くするための光源方向 |
| `snapToPalette` | bool | `false` | true にすると selective / darken で生成した輪郭色を既存 palette 内の最も近い色へ丸め、色数増加を防ぐ |
| `tipCorners` | bool | `false` | connectivity=4 のとき、剣先など 45 度に尖った 1px 先端の対角 1px だけ輪郭を補完する |
| `cleanDoubles` | bool | `false` | true にすると外側輪郭にできた 2×2 の L 字二重角を整理する |

### 例

```json
{
  "type": "pixel.outline",
  "in": "shaded",
  "mode": "selective",
  "connectivity": 4,
  "placement": "outside",
  "color": "@ink"
}
```

## `pixel.crease`

合成後のパーツ境界（layerId 重なり）や高さ段差の奥側 1px だけに共有内部線画（セルアウトシーム）を引く。パーツ別に pixel.outline を掛けたときの 2px 二重太りを完全に防ぎ、鎧の継ぎ目・前髪・襟元・建築の梁を鮮明に分離する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 内部線画を引く入力画像（pixel.shade 後・pixel.outline 前が推奨） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("selective" | "rampDark" | "darken" | "solid") | `"selective"` | selective=隣接色＆光源方向に応じた自然なセルアウト線 / rampDark=画素自身のランプ最暗段のみ（色数ゼロ増） / darken=元色を暗くした色 / solid=単色 |
| `color` | color | `"#181425"` | 基準インキ色（solid で使用、selective の影側ブレンド先にも使用） |
| `light` | vec2 | `[-1,-1]` | 光源方向 [lx, ly]。mode=selective 時、光側の継ぎ目を柔らかく・影側の重なりを濃くする |
| `darkenAmount` | number (制限 0.05..0.95, 目安 0.1..0.9) | `0.5` | mode=darken 時の暗化量（0〜1） |
| `layerSeam` | bool | `true` | true にすると異なる layerId の重なり境界（手前パーツの直下 1px）に共有内部線を引く |
| `heightThreshold` | int (制限 0..255, 目安 0..160) | `48` | 同一レイヤー内でも隣接画素との急崖（斜面ではなく平坦部からの段差）がこの値以上なら 1px 段差シームを引く（0 で高さ段差検出オフ） |
| `rampSeam` | bool | `false` | true にすると同一レイヤー内で異なるランプ（@armor と @gold 等）が接する境界にも 1px シームを引く |
| `shadowSideOnly` | bool | `false` | true にすると光源から影になる側（重なりの下・右など）だけに内部線を引き、光側を明るく開ける |
| `minHeightDiff` | int (制限 -255..255, 目安 -255..64) | `-255` | layerSeam 時、手前レイヤーがこの高さ差以上のときだけシームを引く（既定 -255 はベベル端を含む全レイヤー重なりを対象。平面上の装飾デカールを除外したいときは 8〜16 に上げる） |
| `snapToPalette` | bool | `true` | true にすると生成した内部線色を既存パレット内の近い色へスナップし、色数増加を防ぐ |
| `cleanDoubles` | bool | `true` | true にすると斜め内部線にできた 2×2 の L 字二重太り角を整理して厳密 1px 幅を保つ |
| `preserveEmissive` | bool | `true` | true にすると自発光（emissiveMap > 0）画素を保護する |
| `preserveExplicit` | bool | `true` | true にすると明示色画素（rampId=0: 目・瞳ハイライト・既存輪郭）を上書きせず保護する |

### 例

```json
{
  "type": "pixel.crease",
  "in": "shaded",
  "mode": "selective",
  "color": "@ink",
  "layerSeam": true,
  "heightThreshold": 26,
  "snapToPalette": true
}
```

## `pixel.inline`

シルエットの内側エッジのうち光源側（既定は左上）に 1px のハイライトリム（インライン）を入れる。金属・宝石・ガラス・鎧の縁の輝きに使う

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 内側ハイライトを入れる入力画像（pixel.outline の前に置くと輪郭の内側へ綺麗に入る） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `light` | vec2 | `[-1,-1]` | ハイライトを入れる光源方向 [lx, ly] |
| `mode` | enum ("rampStep" | "lighten" | "solid") | `"rampStep"` | rampStep は元のランプ内で 1 段明るい色へ上げる、lighten は元色を明るくする、solid は指定 color で塗る |
| `color` | color | `"#ffffff"` | mode=solid 時の色、または mode=lighten のブレンド先 |
| `amount` | number (制限 0..1, 目安 0.05..1) | `0.45` | mode=lighten 時の明るさ上げ量 |

### 例

```json
{
  "type": "pixel.inline",
  "in": "shaded",
  "light": [
    -1,
    -1
  ],
  "mode": "rampStep"
}
```

## `pixel.dither`

入力画像を Bayer / 市松 / ブルーノイズ有機点描 / 45度・135度斜線ハッチング / クロスハッチ / ハーフトーン / スキャンラインの芸術ディザで指定ランプ（または元ランプ）へ量子化する。edgeOnly=true で広い面を汚さずトーン境界帯だけに網掛けできる

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | ディザを掛ける入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("bayer4" | "bayer2" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"bayer4"` | ディザ行列の種類（bayer4/bayer2/checker/blueNoise=有機点描/hatch45・hatch135=斜線版画/crosshatch=クロスハッチ/halftone=網点/scanline=横線） |
| `ramp` | ramp | `""` | 量子化先のパレットランプ。省略すると各画素が元々持つランプを使う |
| `maskRamp` | ramp | `""` | 省略可。指定するとこのパレットランプの画素だけにディザを限定適用する（例: "@cape" だけクロスハッチ） |
| `strength` | number (制限 0..2, 目安 0..1.5) | `0.7` | ディザの強さ（0 で純粋量子化、0.5〜1.0 で網掛け・ハッチング階調） |
| `edgeOnly` | bool | `false` | true にすると広いベタ面（クラスター内部）を一切汚さず、同一パーツ内のトーン変化境界（edgeWidth 以内）だけに美しいディザを配置する |
| `edgeWidth` | int (制限 1..12, 目安 1..6) | `2` | edgeOnly=true 時にディザを適用するトーン境界からの距離（px） |
| `preserveEmissive` | bool | `true` | true にすると自発光（emissiveMap > 0）画素を保護する（edgeOnly / maskRamp 使用時） |

### 例

```json
{
  "type": "pixel.dither",
  "in": "shaded",
  "mode": "blueNoise",
  "edgeOnly": true,
  "edgeWidth": 2,
  "strength": 0.75
}
```

## `pixel.aa`

ドット絵専用のピクセル規律アンチエイリアス。corner（L 字内角 1px）、slope（緩斜面 2:1〜6:1 のスパン長比例グラデーション AA）、silhouette（外周斜め階段の背景調和 AA）、all に対応し、cleanJaggies で曲線上の不揃い飛び出しも自動整形できる

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | ジャギーを和らげる入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("corner" | "slope" | "silhouette" | "all") | `"corner"` | corner=従来の L 字内角 1px AA / slope=緩斜面ラン長比例 AA（マント・剣・屋根向け） / silhouette=外周シルエット階段の背景馴染ませ（半透明ゼロ） / all=slope＋silhouette |
| `strength` | number (制限 0.05..0.95, 目安 0.1..0.85) | `0.45` | 角・階段に置く中間色のブレンド比（大きいほど隣接色・背景色に近づく） |
| `threshold` | int (制限 1.., 目安 10..200) | `40` | 色境界とみなす色差のしきい値 |
| `maxSpan` | int (制限 2..24, 目安 2..12) | `6` | mode=slope / silhouette / all でスロープ AA 対象とする階段ランの最大長さ（px） |
| `bgColor` | color | `"#181425"` | mode=silhouette / all で外周斜め階段を馴染ませる想定背景色（半透明を使わず不透明中間色へスナップ） |
| `cleanJaggies` | bool | `false` | true にすると AA 前に内部色境界の孤立 1px 飛び出しジャギー（3 方向を同色に囲まれた 1px 突起）を安全整形する |
| `preserveExplicit` | bool | `true` | mode=slope / cleanJaggies 時、明示色画素（rampId=0: 目・輪郭等）を保護する |
| `snapToPalette` | bool | `true` | true にすると生成した中間色を既存 palette 内の最も近い色へ丸め、色数を増やさない |

### 例

```json
{
  "type": "pixel.aa",
  "in": "shaded",
  "mode": "slope",
  "strength": 0.5,
  "cleanJaggies": true,
  "snapToPalette": true
}
```

## `pixel.cleanup`

周囲 8 近傍から孤立した 1px ノイズドットや、外周輪郭の L 字二重角（doubles）を自動で綺麗に整理する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 整理する入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `removeOrphans` | bool | `true` | true にすると周囲 8 近傍すべてが透明な孤立 1px ドットを消去する |
| `cleanDoubles` | bool | `true` | true にすると外周輪郭の不要な L 字二重角を削る |

### 例

```json
{
  "type": "pixel.cleanup",
  "in": "rotated",
  "removeOrphans": true,
  "cleanDoubles": true
}
```

## `pixel.dropShadow`

キャラ足元の丸い接地影（mode=ground）またはアイコンの落ち影（mode=offset）を自動で背後に敷く。半透明色を使っても意図的な影として認識され W_SEMI_ALPHA 警告を出さない

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 影を付ける入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("ground" | "offset") | `"ground"` | ground は足元の楕円接地影（キャラが跳ねると自動縮小）、offset はシルエットをずらしたドロップシャドウ |
| `color` | color | `"#08061480"` | 影の色（半透明 #08061480 でも dither=true の不透明色でも可） |
| `dither` | bool | `false` | true にすると市松ディザの不透明影（完全 1bit 透過向け）になる |
| `groundY` | int | `-1` | mode=ground 時の接地 Y 座標（px）。-1 のときは canvas.anchor[1] |
| `widthScale` | number (制限 0.05..2, 目安 0.1..1.5) | `0.72` | mode=ground 時の影の幅倍率（キャラ幅に対する比） |
| `heightPx` | int (制限 1.., 目安 1..12) | `3` | mode=ground 時の影の縦厚み（px） |
| `offset` | vec2 | `[1,2]` | mode=offset 時の影のずれ [dx, dy]（px） |

### 例

```json
{
  "type": "pixel.dropShadow",
  "in": "lined",
  "mode": "ground",
  "color": "#08061480",
  "groundY": 21,
  "widthScale": 0.72,
  "heightPx": 3
}
```

## `pixel.castShadow`

光源方向と高さマップから、地面へ斜めに伸びる実シルエット投影影（ground）および凹凸間のレイキャスト自己影（self）を描く。夕暮れの長い影や建築・樹木の立体的な落ち影を整数グリッドで再現する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 投影影を付ける入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("ground" | "self" | "both") | `"ground"` | ground=地面への斜光シルエット投影影 / self=高さマップのレイキャスト自己影 / both=両方同時 |
| `light` | vec2 | `[-1,-1]` | 光源方向ベクトル [lx, ly]（例: [-1, -1] は左上からの光 → 右下へ影が伸びる） |
| `elevation` | number (制限 0.15..4, 目安 0.25..2.5) | `0.9` | 光源の仰角係数（小さいほど夕暮れのように影が長く伸びる） |
| `squashY` | number (制限 0.05..1.5, 目安 0.1..1) | `0.42` | ground モード時、地面投影影の縦圧縮比（2.5D 見下ろしパース） |
| `groundY` | int | `-1` | 接地ライン Y 座標（px）。-1 のときは不透明画素の最下端を自動検出する |
| `color` | color | `"#08061480"` | 地面投影影の色（半透明色でも dither 併用不透明色でも可） |
| `dither` | enum ("none" | "checker" | "bayer4") | `"none"` | 地面投影影のディザパターン（checker / bayer4 なら完全不透明 1bit 透過影になる） |
| `selfRaySteps` | int (制限 1..48, 目安 2..24) | `8` | self / both モード時の高さマップレイマーチ探索距離（px） |
| `selfDarken` | number (制限 0.05..1, 目安 0.1..0.8) | `0.35` | self / both モード時、自己影領域を暗くする強さ（ランプ画素は 1 段下へスナップ） |

### 例

```json
{
  "type": "pixel.castShadow",
  "in": "lined",
  "mode": "both",
  "light": [
    -1,
    -0.7
  ],
  "elevation": 0.85,
  "squashY": 0.4,
  "color": "#08061480"
}
```

## `pixel.paletteSwap`

既存ドット絵や合成結果の色を、厳密な色置換マップ（map）・輝度ランプ割り当て（toRamp）・色相/彩度/明度調整（被弾白フラッシュ含む）で差し替える

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 色替えする入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `map` | colorMap | `{}` | 色の対応表（例: { "#e43b44": "#38b764", "#b2123b": "#257179" }）。tolerance 以内の一致色を置換する |
| `tolerance` | int (制限 0.., 目安 0..64) | `6` | map の色一致許容差（チャンネル差） |
| `toRamp` | ramp | `""` | 指定すると全不透明画素を輝度順でこのランプへ塗り替える（単色化・石化・凍結・モノクロ化に便利） |
| `hueShift` | number (目安 -180..180) | `0` | 色相回転（度）。色違い敵や装備の量産に使う |
| `saturation` | number (制限 0.., 目安 0..3) | `1` | 彩度倍率（0 でグレースケール） |
| `flash` | number (制限 -1..1, 目安 -1..1) | `0` | 正値で白フラッシュ（被弾演出 0->1）、負値で暗転 |
| `flashColor` | color | `"#ffffff"` | flash > 0 時に寄せる色（既定は白、毒なら緑・回復なら水色など） |

### 例

```json
{
  "type": "pixel.paletteSwap",
  "in": "sprite",
  "hueShift": 120,
  "flash": {
    "keys": [
      [
        0,
        0
      ],
      [
        0.5,
        0.85
      ],
      [
        1,
        0
      ]
    ]
  }
}
```

## `pixel.look`

時代別・ハード別のアートディレクションルック変換（8-bit FC / GB 4階調 / 16-bit SNES / モダン HD-2D / PICO-8 / Sweetie16）を適用する。同じグラフから複数世代のルックへ自在に展開できる

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | ルック変換を適用する入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `preset` | enum ("none" | "fc" | "gb" | "snes" | "hd2d" | "pico8" | "sweetie16") | `"snes"` | 時代別ルック（none=変換なし / fc=8-bit NES / gb=GB 4階調 / snes=16-bit RGB555 / hd2d=モダンHD-2D / pico8 / sweetie16） |
| `dither` | number (制限 0..1, 目安 0..1) | `0.22` | パレット量子化・4階調時の Bayer 2×2 ディザ強度（0 でベタ量子化） |
| `contrast` | number (制限 0.5..1.8, 目安 0.6..1.5) | `1` | 変換前のコントラスト倍率 |
| `warmth` | number (制限 -1..1, 目安 -0.6..0.6) | `0` | 色温度シフト（負で寒色・夜、正で暖色・夕焼け） |
| `strength` | number (制限 0..1, 目安 0..1) | `1` | ルック適用強度（0 で原画のまま、1 で 100% 適用） |

### 例

```json
{
  "type": "pixel.look",
  "in": "outlined",
  "preset": "hd2d",
  "dither": 0.2
}
```

## `pixel.grade`

OKLCH 知覚色空間でシャドウ／ハイライトのスプリットトーン・彩度・コントラスト・色相シフトおよび 8 種のシネマティックムードプリセット（goldenHour / moonlight / underwater / inferno / toxic / sepia / cyberpunk / dreamy）を適用するカラーグレーディングノード。snapPalette＋ディザでパレット規律を厳守。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | カラーグレーディングを適用する入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `preset` | enum ("custom" | "goldenHour" | "moonlight" | "underwater" | "inferno" | "toxic" | "sepia" | "cyberpunk" | "dreamy") | `"custom"` | ムードプリセット（custom / goldenHour / moonlight / underwater / inferno / toxic / sepia / cyberpunk / dreamy）。 |
| `shadowTint` | color | `"#1c2448"` | preset="custom" 時に暗部へ寄せるスプリットトーン色。 |
| `highlightTint` | color | `"#ffe6b4"` | preset="custom" 時に明部へ寄せるスプリットトーン色。 |
| `tintStrength` | number (制限 0..1, 目安 0..1) | `0.45` | preset="custom" 時のスプリットトーン強度（0..1）。 |
| `saturation` | number (制限 0..3, 目安 0..2) | `1` | OKLCH 彩度倍率（0=モノクロ、1=原画、>1=鮮やか）。 |
| `contrast` | number (制限 0.2..2.5, 目安 0.5..1.8) | `1` | OKLCH 明度コントラスト倍率。 |
| `brightness` | number (制限 -0.8..0.8, 目安 -0.35..0.35) | `0` | OKLCH 明度オフセット。 |
| `hueShift` | number (目安 -180..180) | `0` | 全体の色相回転角（度）。 |
| `strength` | number (制限 0..1, 目安 0..1) | `1` | グレーディング全体の適用率（0=原画、1=100%）。 |
| `snapPalette` | enum ("none" | "graph" | "pico8" | "sweetie16" | "endesga32" | "apollo" | "gameboy" | "nes") | `"none"` | グレード後のパレットスナップ先（none / graph=グラフ既存パレット / pico8 / sweetie16 / endesga32 / apollo / gameboy / nes）。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"none"` | snapPalette 有効時のディザ量子化方式（blueNoise / bayer4 等全 10 種対応）。 |
| `preserveEmissive` | bool | `true` | true にすると自発光画素（emissiveMap > 0）への暗色化・過度な色変調を緩和する。 |

### 例

```json
{
  "type": "pixel.grade",
  "in": "scene",
  "preset": "goldenHour",
  "strength": 0.85,
  "snapPalette": "none"
}
```

## `pixel.chromatic`

方向 RGB 色収差（aberration）・外周強調レンズ収差（radial）・SF ホログラム走査線＆明滅（hologram）・水平ブロックずれグリッチ（glitch）を半透明ゼロ・任意パレットスナップ付きで適用する光学ポスト FX ノード。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 光学色収差・ホログラム・グリッチを適用する入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("aberration" | "radial" | "hologram" | "glitch") | `"aberration"` | 光学 FX モード（aberration / radial / hologram / glitch）。 |
| `amount` | number (制限 0..24, 目安 0..8) | `1.5` | RGB チャンネル分離量またはグリッチ最大ずれ幅（px）。 |
| `angle` | number (目安 -180..180) | `0` | aberration モード時の色収差分離方向（度。0=左右分離、90=上下分離）。 |
| `strength` | number (制限 0..1, 目安 0..1) | `0.78` | 原画に対する色収差・ホログラムの合成強度（0..1）。 |
| `scanlines` | number (制限 0..1, 目安 0..1) | `0.42` | hologram / glitch モード時の水平走査線コントラスト強度（0..1）。 |
| `tint` | color | `"#5ce8ff"` | hologram モード時の発光リン光色（既定サイバーシアン）。 |
| `glitchBands` | int (制限 1..64, 目安 1..24) | `6` | glitch / hologram モード時の水平スキャン帯分割数。 |
| `speed` | int (制限 0..16, 目安 0..8) | `1` | 1 ループ（t=0..1）あたりの走査線・グリッチ遷移周期数。 |
| `preserveAlpha` | bool | `true` | true にすると元の不透明シルエット内部のみへ色収差を収め、外周輪郭シルエットを崩さない。 |
| `snapToPalette` | bool | `false` | true にするとグラフパレット内の近似色へディザ付きでスナップし色数膨張を抑える。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"blueNoise"` | snapToPalette 有効時のドット絵ディザ方式。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `0` | hologram や強い色収差エッジへ書き込む HD-2D 自発光強度。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | グリッチ帯位置の決定論シード。 |

### 例

```json
{
  "type": "pixel.chromatic",
  "in": "shaded",
  "mode": "hologram",
  "amount": 1.5,
  "strength": 0.85,
  "scanlines": 0.45,
  "tint": "#5ce8ff",
  "snapToPalette": true
}
```

## `pixel.autoNormal`

取り込み画像（Nano Banana 3 等）や一般スプライトから SDF 膨張＋明度凹凸で HD-2D 3D 法線マップ（normalOverride）・自発光（emissiveMap）・光沢（specularMap）を自動生成する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 入力スプライト |
| `mask` |  | 省略可。指定すると自発光（emissiveMap）の適用範囲をこのマスク内に限定する |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("hybrid" | "inflated" | "bevel" | "luma") | `"hybrid"` | 法線生成方式（hybrid=SDF球面膨張＋明度凹凸 / inflated=滑らか球面膨張 / bevel=角落とし / luma=明度凹凸のみ） |
| `depth` | number (制限 0.05..8, 目安 0.2..4) | `1.6` | 3D 法線の立体勾配強度 |
| `bevelRadius` | number (制限 1..64, 目安 1.5..24) | `6` | SDF 膨張が頂点へ達する半径（px） |
| `lumaWeight` | number (制限 0..1, 目安 0..1) | `0.4` | hybrid 時の明度マイクロ凹凸の寄与比率 |
| `smooth` | int (制限 0..4, 目安 0..3) | `1` | 高さ場の事前平滑化回数（0 でシャープ、1〜2 で滑らか） |
| `autoEmissive` | bool | `true` | 高輝度・高彩度アクセントから HD-2D 自発光マップ（emissiveMap）を自動抽出する |
| `emissiveLuma` | number (制限 0.1..1, 目安 0.3..0.98) | `0.78` | 自発光と判定する最小輝度（0..1） |
| `emissiveSat` | number (制限 0..1, 目安 0..1) | `0.32` | 自発光と判定する最小彩度（0..1。極白 >=0.93 は彩度無視） |
| `emissiveStrength` | number (制限 0..1, 目安 0..1) | `0.85` | 抽出する自発光の強さ |
| `autoSpecular` | bool | `true` | 明部ハイライトから HD-2D スペキュラ光沢（specularMap）を自動生成する |
| `specularStrength` | number (制限 0..1, 目安 0..1) | `0.6` | 抽出するスペキュラ光沢の強さ |
| `tile` | bool | `false` | true のとき上下左右シームレス折り返しで法線を計算する |

### 例

```json
{
  "type": "pixel.autoNormal",
  "in": "sprite",
  "mode": "hybrid",
  "depth": 1.6,
  "autoEmissive": true,
  "autoSpecular": true
}
```

## `pixel.patch`

指定した座標 [x, y] の画素を 1px 単位で上書きまたは消去する。確認シートの座標グリッドを見て細部を仕上げるときや、GUI の軽量 1px 補正に使う

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | ベース画像（省略すると透明キャンバスから開始） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `pixels` | pixels | `[]` | 全フレーム共通の 1px 補正リスト。[[x, y, "#ffffff"], [7, 4, "@gem[3]"], [3, 2, null]]（null または "transparent" で消去） |
| `perFrame` | perFramePixels | `{}` | フレーム番号ごとの 1px 補正辞書（例: { "2": [[10, 8, "#ffffff"]] }）。アニメーションの特定コマだけ直したいときに使う |
| `wrap` | bool | `false` | true にすると範囲外座標を折り返す |

### 例

```json
{
  "type": "pixel.patch",
  "in": "lined",
  "pixels": [
    [
      6,
      5,
      "#ffffff"
    ],
    [
      7,
      4,
      "@gem[3]"
    ]
  ]
}
```

## `pixel.stack`

3D 形状を水平スライス展開（Sprite Stacking スライスシート出力 / 積層 3D 回転プレビュー）。

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `voxels` | voxelShapes | `[{"kind":"box","pos":[0,0,0],"size":[12,8,12],"ramp":"@base"}]` | スライス対象の 3D プリミティブ配列（draw.voxel と同一形式）。 |
| `mode` | enum ("preview" | "slices") | `"preview"` | preview: 積層3D回転表示、slices: PxSpriteStack用水平スライスシート出力。 |
| `slices` | int (制限 2..64, 目安 4..32) | `12` | 高さ方向のスライス層数。 |
| `sliceSize` | int (制限 4..128, 目安 8..64) | `16` | 1 スライスあたりのサイズ（px）。 |
| `yMin` | number (目安 -64..64) | `-6` | スライス開始 Y 座標（下端）。 |
| `yMax` | number (目安 -64..64) | `6` | スライス終了 Y 座標（上端）。 |
| `yaw` | number (目安 -720..720) | `30` | preview 時の水平回転角（度）。"t * 360" で連続回転。 |
| `layerStep` | number (目安 0.5..3) | `1` | preview 時の 1 層ごとの縦積み上げ量（px）。 |
| `squashY` | number (目安 0.35..1) | `0.62` | preview 時の俯瞰 Y 圧縮率（0.55〜0.75 が見下ろし最適）。 |
| `center` | vec2 | `[-1,-1]` | preview 時の底面中心 [cx, cy]（負値で自動中央配置）。 |
| `ramp` | ramp | `""` | 形状側で ramp/color 省略時の既定ランプ。 |
| `color` | color | `"#c0cbdc"` | ランプ未指定時の既定色。 |

### 例

```json
{
  "type": "pixel.stack",
  "voxels": [
    {
      "kind": "box",
      "pos": [
        0,
        -2,
        0
      ],
      "size": [
        14,
        7,
        10
      ],
      "ramp": "@wood"
    },
    {
      "kind": "cylinder",
      "pos": [
        0,
        3,
        0
      ],
      "size": [
        14,
        5,
        10
      ],
      "rot": [
        0,
        0,
        90
      ],
      "ramp": "@wood"
    }
  ],
  "mode": "preview",
  "slices": 12,
  "sliceSize": 18,
  "yaw": "t * 360"
}
```

## `pixel.resolve`

部位ローカル表面解決を行う。部位・材質境界を越えない微小クラスタ統合、曲線対応の単調ジャギー整形、部位境界 2px での選択的輪郭・内部線、2 パス成分別時間軸ヒステリシスを一括適用し、グラフの surface 定義・共有スタイル resolveGrammar と連動する

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 表面解決を適用する入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `minCluster` | int (制限 1..32, 目安 1..12) | `3` | 同一部位・同一材質内で統合対象とする微小色クラスタの最小面積（px） |
| `contourMode` | enum ("selout" | "noOutline" | "occlusionInkOnly" | "uniform") | `"selout"` | 外周輪郭の解決モード（selout=光源連動選択輪郭 / noOutline=輪郭なし / occlusionInkOnly=影側のみ / uniform=均一輪郭） |
| `innerLine` | enum ("none" | "depthGap" | "partBoundary") | `"depthGap"` | 内部線の発生条件（none=なし / depthGap=高さ段差 / partBoundary=部位境界） |
| `depthGap` | int (制限 8..240, 目安 12..160) | `48` | innerLine=depthGap 時に内部線を引く高さマップ段差しきい値 |
| `light` | vec2 | `[-1,-1]` | 選択的輪郭の基準光源方向 [lx, ly] |
| `outlineColor` | color | `""` | 影側輪郭の明示色（省略時は各色の暗化色を自動算出） |
| `hysteresis` | number (制限 0..0.6, 目安 0..0.4) | `0.14` | 複数フレーム時の表面固定成分の明度ヒステリシスしきい値（0 で無効、発光・高光沢は自動除外） |
| `restFactor` | number (制限 1..4, 目安 1..3) | `1.5` | surface.restAreas 対象部位の minCluster 倍率 |
| `useGraphSurface` | bool | `true` | true のときグラフ最上位の surface（features / shapeRules / acceptableShapes / locks / restAreas）を継承する |

### 例

```json
{
  "type": "pixel.resolve",
  "in": "shaded",
  "minCluster": 3,
  "contourMode": "selout",
  "innerLine": "depthGap",
  "depthGap": 48,
  "hysteresis": 0.14
}
```

## `vfx.smear`

攻撃・ダッシュ時の高速モーションスミア（軌道引き伸ばし）を生成する。mode=arc で支点回りの本格アクション斬撃スミア、mode=linear で直線ダッシュスミアを半透明ゼロのドット絵規律で描ける

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | スミアを発生させる入力画像（武器・キャラ等） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("arc" | "linear") | `"arc"` | arc=pivot 中心の円弧斬撃スミア / linear=dir 方向への直線ダッシュスミア |
| `dir` | vec2 | `[-7,0]` | mode=linear 時のスミア尾部の方向と長さ [dx, dy]（px） |
| `pivot` | vec2 | `[12,14]` | mode=arc 時の回転中心座標 [x, y]（px） |
| `angle` | number (制限 -360..360, 目安 -240..240) | `-70` | mode=arc 時のスミア尾部の掃引角（度。負で反時計回り、正で時計回り） |
| `steps` | int (制限 2..64, 目安 2..32) | `12` | スミア軌道のサンプル分割数 |
| `ramp` | ramp | `""` | スミア尾部に割り当てるパレットランプ（例: "@slash"）。先頭側が明るく尾部側が暗く遷移する |
| `color` | color | `""` | ramp 未指定時のスミア尾部単色（省略時は元画素の色を使用） |
| `ditherTail` | bool | `true` | true にすると尾部先端を Bayer ディザで滑らかに消散させる（半透明ゼロ） |
| `keepSource` | bool | `true` | true にすると元の入力画像を最前面へ鮮明に重ねる |
| `cleanOrphans` | bool | `true` | true にするとディザ尾部端の孤立 1px ドットを自動除去する |

### 例

```json
{
  "type": "vfx.smear",
  "in": "sword",
  "mode": "arc",
  "pivot": [
    12,
    16
  ],
  "angle": -75,
  "ramp": "@slash",
  "ditherTail": true
}
```

## `vfx.afterimage`

過去フレーム（frame - 1, frame - 2...）からマルチフレーム残像を生成して現在フレームの背後に重ねる。ループアニメでは先頭フレームも末尾フレームから滑らかに残像がつながる

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 残像を引く入力アニメーション |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `count` | int (制限 1..12, 目安 1..6) | `2` | 何枚分の残像を背後に引くか |
| `step` | int (制限 1..8, 目安 1..4) | `1` | 何フレームおきに過去フレームをサンプリングするか |
| `offsetPerStep` | vec2 | `[0,0]` | 残像 1 枚ごとの追加ずらし量 [dx, dy]（例: [-4, 0] でその場走りアニメにも高速ダッシュ残像が付く） |
| `ramp` | ramp | `""` | 残像を塗り替えるパレットランプ（例: "@ghost"）。新しい残像ほど明るく、古い残像ほど暗く塗る |
| `color` | color | `"#5fcde4"` | ramp 未指定時の残像色（空文字にすると元フレームの色をそのまま使う） |
| `mode` | enum ("dither" | "solid" | "alpha") | `"dither"` | dither=完全不透明のディザ減衰（推奨・半透明ゼロ）/ solid=ベタ塗り段差 / alpha=半透明フェード（allowSemiAlpha向け） |
| `wrapLoop` | enum ("auto" | "true" | "false") | `"auto"` | 先頭フレームより前を末尾フレームから折り返すか（auto は canvas.loop に追従） |
| `cleanOrphans` | bool | `true` | true にすると mode=dither 残像の孤立 1px ドットを自動整理する |

### 例

```json
{
  "type": "vfx.afterimage",
  "in": "knight",
  "count": 2,
  "offsetPerStep": [
    -4,
    0
  ],
  "ramp": "@ghost",
  "mode": "dither"
}
```

## `vfx.flame`

完全シームレスループするドット絵の炎・松明・焚き火・魔法火柱を生成する。周期三角関数のみで上昇うねり・炎の舌・火の粉を計算するため F0 と最終フレームが滑らかにつながる

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `cx` | number | `16` | 炎の底中心 X 座標（px） |
| `baseY` | number | `26` | 炎の底辺 Y 座標（px） |
| `width` | number (制限 3..128, 目安 4..64) | `14` | 炎の底幅（px） |
| `height` | number (制限 3..128, 目安 4..96) | `20` | 炎の高さ（px） |
| `tongues` | int (制限 1..12, 目安 1..7) | `3` | 揺らめく炎の舌の本数 |
| `turbulence` | number (制限 0..1.5, 目安 0..1) | `0.55` | 上昇うねり・揺らぎの強さ |
| `cycles` | int (制限 1..8, 目安 1..4) | `1` | 1 ループ（t=0..1）あたりの上昇サイクル数（整数なので完全ループ） |
| `sparks` | int (制限 0..24, 目安 0..12) | `3` | 炎の上へ舞い上がる 2px 火の粉の本数（0 で火の粉なし） |
| `ramp` | ramp | `""` | 炎の温度ランプ（暗い外炎 → 橙 → 黄 → 白熱芯、4〜5 色。例: "@fire"）。省略時は標準の 4 色炎 |
| `outlineColor` | color | `""` | 省略可。炎外周の 1px 輪郭色 |
| `seed` | int (目安 0..9999) | `1` | 揺らぎ位相の決定的シード |

### 例

```json
{
  "type": "vfx.flame",
  "cx": 16,
  "baseY": 26,
  "width": 14,
  "height": 19,
  "tongues": 3,
  "sparks": 3,
  "ramp": "@fire"
}
```

## `vfx.particles`

パレット準拠・完全決定的なドット絵パーティクルを生成する。爆発（burst）・上昇回復/煙（rise）・雨（rain）・雪（snow）・周回魔法オーブ（orbit）・十字きらめき（sparkle）の 6 プリセットを備え、loop=true で継ぎ目ゼロのシームレスループになる

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `preset` | enum ("burst" | "rise" | "rain" | "snow" | "orbit" | "sparkle") | `"burst"` | 動きのプリセット（burst=爆発/ヒットスパーク / rise=上昇粒子・煙 / rain=雨 / snow=雪 / orbit=周回オーブ / sparkle=十字きらめき） |
| `origin` | vec2 | `[16,16]` | 発生中心 [x, y]（式で $rig_handR_x 等にも追従可能） |
| `spread` | vec2 | `[11,11]` | 拡散・発生範囲 [rx, ry]（px） |
| `count` | int (制限 1..96, 目安 1..48) | `10` | パーティクル個数 |
| `size` | int (制限 1..16, 目安 1..8) | `2` | 最大粒子サイズ（px） |
| `shape` | enum ("dot" | "plus" | "diamond" | "streak" | "puff") | `"plus"` | 粒子形状（dot=点 / plus=十字きらめき / diamond=ひし形 / streak=速度すじ / puff=爆発・煙の塊） |
| `gravity` | number (制限 -64..64, 目安 -24..24) | `0` | 上下加速度（正で落下、負で上昇） |
| `loop` | enum ("auto" | "true" | "false") | `"auto"` | シームレスループ（auto は canvas.loop に追従。burst 単発爆発は false 推奨） |
| `ramp` | ramp | `""` | 寿命（生成→最盛→消滅）に沿って割り当てるパレットランプ（例: "@spark"）。省略時は color 単色 |
| `color` | color | `"#fff280"` | ramp 未指定時の粒子色 |
| `outlineColor` | color | `""` | 省略可。puff 爆発・煙の外周 1px 縁取り色 |
| `seed` | int (目安 0..9999) | `1` | 粒子配置・速度の決定的シード |

### 例

```json
{
  "type": "vfx.particles",
  "preset": "burst",
  "origin": [
    16,
    16
  ],
  "spread": [
    12,
    12
  ],
  "count": 10,
  "size": 3,
  "shape": "puff",
  "ramp": "@fire"
}
```

## `vfx.waterfall`

完全シームレスループするピクセル滝・水流・白波・しぶきを生成する。縦筋スクロール・落ち口の白波・滝つぼの泡と跳ねる飛沫を 1 ノードで描き、高さマップ＋高光沢スペキュラマップも書き出す

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `x` | int | `8` | 滝の左端 X 座標（px） |
| `y` | int | `4` | 滝の落ち口 Y 座標（px） |
| `w` | int (制限 3..256, 目安 4..128) | `16` | 滝の幅（px） |
| `h` | int (制限 4..256, 目安 6..128) | `28` | 滝の高さ（px） |
| `ramp` | ramp | `""` | 水流のパレットランプ（濃青 → 青 → 水色 → 白波。例: "@water"）。省略時は既定の 4 色水ランプ |
| `foamColor` | color | `"#eefaff"` | 滝つぼの白波・飛沫の最明色 |
| `streams` | int (制限 1..32, 目安 1..16) | `4` | 水流の縦筋の本数 |
| `cycles` | int (制限 1..8, 目安 1..4) | `1` | 1 ループ（t=0..1）あたりのスクロール周期数（整数で完全ループ） |
| `splashHeight` | int (制限 0..32, 目安 0..16) | `5` | 滝つぼの白波・しぶきの高さ（px。0 でなし） |
| `edgeFoam` | bool | `true` | true のとき滝の左右端と落ち口へ白い水流ラインを入れる |
| `seed` | int (目安 0..9999) | `7` | 水流パターンの決定的シード |

### 例

```json
{
  "type": "vfx.waterfall",
  "x": 8,
  "y": 4,
  "w": 16,
  "h": 28,
  "ramp": "@water",
  "streams": 4,
  "cycles": 1,
  "splashHeight": 5
}
```

## `vfx.lightning`

中点変位フラクタルで分岐する整数ピクセル稲妻・雷撃アークを描く。フレームごとの決定的フリッカー・コア発光＆外周プラズマ・HD-2D Emissive 自動出力に対応

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `from` | vec2 | `[24,2]` | 稲妻の始点 [x, y]（px） |
| `to` | vec2 | `[24,44]` | 稲妻の終点 [x, y]（px） |
| `jitter` | number (制限 0..48, 目安 0..20) | `6.5` | ジグザグの振れ幅（px） |
| `subdivisions` | int (制限 1..6, 目安 1..5) | `3` | 分割段数（3=8 セグメントの鋭い折れ線） |
| `branches` | int (制限 0..16, 目安 0..8) | `3` | 幹から分岐する副稲妻の本数 |
| `thickness` | int (制限 1..5, 目安 1..3) | `1` | 主幹の太さ（1=鋭い 1px コア＋プラズマ縁、2=太い大雷撃） |
| `flickerStep` | int (制限 1..32, 目安 1..8) | `1` | 何フレームごとに稲妻形状を切り替えるか |
| `ramp` | ramp | `""` | 電撃カラーランプ（暗い外周プラズマ -> 明るい白コア。例: "@electric"） |
| `color` | color | `"#80f0ff"` | ramp 未指定時の稲妻色 |
| `outlineColor` | color | `""` | 省略可。稲妻外周 1px の縁取り色 |
| `seed` | int (目安 0..9999) | `7` | シード値 |

### 例

```json
{
  "type": "vfx.lightning",
  "from": [
    24,
    3
  ],
  "to": [
    24,
    42
  ],
  "jitter": 6,
  "branches": 3,
  "thickness": 1,
  "ramp": "@electric",
  "seed": 7
}
```

## `vfx.smoke`

複数の球形パフが融合しながら立ち昇るセル調ドット絵の煙・雲・蒸気を生成する。シームレスループとワンショット拡散の両方に対応し、立体高さマップ付きで pixel.shade とも自然に連携する

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `origin` | vec2 | `[24,34]` | 煙の発生中心 [x, y]（px） |
| `rise` | number (制限 -64..128, 目安 0..64) | `18` | 寿命中に上昇する距離（px） |
| `driftX` | number (制限 -64..64, 目安 -32..32) | `4` | 横風による流れ量（px） |
| `spread` | number (制限 0..64, 目安 0..32) | `6` | 発生位置の横揺らぎ幅（px） |
| `puffs` | int (制限 1..48, 目安 2..20) | `7` | 煙の塊（パフ）数 |
| `minRadius` | number (制限 0.8..24, 目安 1..10) | `2.2` | パフ最小半径（px） |
| `maxRadius` | number (制限 1..36, 目安 2..18) | `5.5` | パフ最大半径（px） |
| `style` | enum ("billow" | "wisp" | "steam") | `"billow"` | billow=もくもく積乱雲/爆発煙 / wisp=たなびく薄い煙 / steam=細く立ち昇る湯気 |
| `loop` | bool | `true` | true=完全シームレスループ、false=ワンショット発生〜消滅 |
| `ramp` | ramp | `""` | 煙の明暗ランプ（暗い底影 -> 明るい上面。例: "@smoke"） |
| `color` | color | `"#94a0b8"` | ramp 未指定時の煙色 |
| `outlineColor` | color | `""` | 省略可。煙外周 1px の輪郭色 |
| `seed` | int (目安 0..9999) | `13` | シード値 |

### 例

```json
{
  "type": "vfx.smoke",
  "origin": [
    24,
    34
  ],
  "rise": 18,
  "puffs": 7,
  "maxRadius": 5.5,
  "style": "billow",
  "loop": true,
  "ramp": "@stone",
  "seed": 13
}
```

## `vfx.ripple`

泉・噴水・雨の水面に広がる楕円波紋リングと跳ね上がるしぶき粒を完全ループで生成する。終盤のリングは破線ドットで自然に消え（半透明ゼロ）、高光沢 specularMap で HD-2D ライトにキラめく

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `center` | vec2 | `[24,28]` | 波紋の中心 [x, y]（px） |
| `maxRx` | number (制限 2..96, 目安 3..48) | `14` | 波紋の最大横半径（px） |
| `maxRy` | number (制限 1..64, 目安 2..32) | `7` | 波紋の最大縦半径（px、見下ろし楕円比） |
| `rings` | int (制限 1..12, 目安 1..6) | `3` | 同時に広がる同心リング数 |
| `splash` | bool | `true` | true にすると波紋発生時に中央から跳ね上がる水しぶき粒を描く |
| `splashHeight` | number (制限 1..32, 目安 2..18) | `6` | 水しぶきの跳ね上がり高さ（px） |
| `ramp` | ramp | `""` | 波紋の明暗ランプ（例: "@water"）。外へ広がるほど明度を落として自然に溶け込ませる |
| `color` | color | `"#c8f6ff"` | ramp 未指定時の波紋色 |
| `seed` | int (目安 0..9999) | `5` | シード値 |

### 例

```json
{
  "type": "vfx.ripple",
  "center": [
    24,
    28
  ],
  "maxRx": 14,
  "maxRy": 7,
  "rings": 3,
  "splash": true,
  "ramp": "@water",
  "seed": 5
}
```

## `vfx.godray`

森の木漏れ日・神殿の天窓・祭壇への祝福光など、斜めに差し込むドット絵ゴッドレイ光条を秩序ディザ（半透明ゼロ）で生成する。穏やかな揺らぎループと HD-2D Emissive ブルームに対応

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `origin` | vec2 | `[10,0]` | 光条の差し込み起点 [x, y]（px） |
| `angle` | number (目安 -180..180) | `68` | 光条の進行角度（度、0=右、90=真下、68=右下斜め） |
| `width` | number (制限 1..96, 目安 2..48) | `10` | 起点での光帯幅（px） |
| `spread` | number (制限 0..2, 目安 0..1.2) | `0.28` | 距離に応じた扇状の広がり係数 |
| `length` | number (制限 4..256, 目安 8..128) | `46` | 光条の届く長さ（px） |
| `rays` | int (制限 1..12, 目安 1..6) | `3` | 内部の光の筋（ストリーク）本数 |
| `density` | number (制限 0.05..1.5, 目安 0.1..1) | `0.52` | 秩序ディザの密度（0.35〜0.6 が透け感と存在感の好バランス） |
| `dither` | enum ("bayer4" | "bayer2" | "checker") | `"bayer4"` | 半透明ゼロで空気感を表現するディザパターン |
| `ramp` | ramp | `""` | 光条のパレットランプ（例: "@glow"） |
| `color` | color | `"#fff4c8"` | ramp 未指定時の光色 |
| `seed` | int (目安 0..9999) | `3` | シード値 |

### 例

```json
{
  "type": "vfx.godray",
  "origin": [
    12,
    0
  ],
  "angle": 66,
  "width": 10,
  "spread": 0.26,
  "length": 44,
  "rays": 3,
  "density": 0.5,
  "dither": "bayer4",
  "ramp": "@glow"
}
```

## `vfx.cloth`

決定的・完全ループ Verlet 物理シミュレーションによる旗・マント・鎖・ロープの風揺れ描画。

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `pinA` | vec2 | `[10,8]` | 固定端 A の座標 [x, y]（旗の上端・マント首元・鎖の吊り点）。 |
| `pinB` | vec2 | `[10,22]` | 固定端 B の座標 [x, y]（banner/cape の下側固定端。chain/rope では未使用）。 |
| `style` | enum ("banner" | "cape" | "chain" | "rope") | `"banner"` | 布旗（banner）・裾広がりマント（cape）・交互リング鎖（chain）・ロープ（rope）。 |
| `length` | number (制限 2..128, 目安 4..64) | `18` | 布の伸び長さ・鎖の全長（px）。 |
| `width` | number (制限 0.5..32, 目安 0.8..16) | `2.2` | chain/rope 時の太さ（px）、または banner 時の先端テーパー係数。 |
| `segments` | int (制限 3..32, 目安 4..20) | `9` | 物理シミュレーションの分割節数。 |
| `wind` | vec2 | `[1.8,-0.15]` | 定常風ベクトル [wx, wy]。 |
| `gust` | number (目安 0..4) | `1` | 周期的な突風の揺れ振幅。 |
| `gravity` | number (目安 0..3) | `0.55` | 下向き重力加速度。 |
| `stiffness` | number (目安 0.1..1) | `0.7` | 繊維の張り・制約剛性。 |
| `cycles` | int (制限 1..8, 目安 1..4) | `1` | 1 ループあたりの風波周期数。 |
| `swallowtail` | number (目安 0..0.5) | `0` | banner 先端の燕尾（V 字切り込み）深さ比率。 |
| `ramp` | ramp | `""` | 布・鎖のパレットランプ（pixel.shade 連動）。 |
| `color` | color | `"#c9384a"` | ランプ未指定時の単色。 |
| `trimColor` | color | `""` | banner/cape の上下縁取り飾り色（任意）。 |
| `height` | int (制限 1..255, 目安 1..255) | `185` | 基準高さ（波のうねりで自動変調）。 |
| `seed` | int (目安 0..9999) | `1` | 風の初期位相シード。 |

### 例

```json
{
  "type": "vfx.cloth",
  "pinA": [
    10,
    8
  ],
  "pinB": [
    10,
    22
  ],
  "style": "banner",
  "length": 20,
  "wind": [
    2,
    -0.1
  ],
  "gust": 1.1,
  "ramp": "@banner",
  "trimColor": "@gold[2]"
}
```

## `vfx.liquid`

完全ループ 2D 流体・液面（ポーション魔法薬・脈打つ溶岩・波打つ水面・スライム液。mask 容器クリップ対応）。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `mask` |  | 任意の容器マスク。指定時はマスクの不透明領域の内側だけに液体を描画する。 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `x` | int | `0` | 液体領域の左上 X（mask 未指定時、または手動範囲）。 |
| `y` | int | `0` | 液体領域の左上 Y。 |
| `w` | int (目安 0..512) | `0` | 液体領域の幅（0 で mask の BBox またはキャンバス全幅を自動使用）。 |
| `h` | int (目安 0..512) | `0` | 液体領域の高さ（0 で mask の BBox またはキャンバス全高を自動使用）。 |
| `level` | number (目安 0.05..0.98) | `0.65` | 下端からの液面充填率（0.05〜0.98）。 |
| `style` | enum ("potion" | "lava" | "water" | "slime") | `"potion"` | 流体スタイル（potion: 魔法薬＆気泡、lava: 溶岩亀裂＆発光、water: 清涼水面、slime: 粘性液）。 |
| `waveAmp` | number (目安 0..6) | `1.4` | 液面波の振幅（px）。 |
| `waveFreq` | number (目安 0.3..6) | `1.5` | 液面波の空間波数。 |
| `cycles` | int (制限 1..8, 目安 1..4) | `1` | 1 ループあたりの波周期数。 |
| `bubbles` | int (制限 0..48, 目安 0..24) | `6` | ループ上昇する気泡／溶岩粒の数。 |
| `splash` | number (目安 0..1) | `0.25` | 液面上の跳ね飛沫粒の出現率。 |
| `ramp` | ramp | `""` | 液体のパレットランプ（暗=底面〜明=液面・ハイライト）。 |
| `color` | color | `"#38b764"` | ランプ未指定時の単色。 |
| `foamColor` | color | `""` | 液面メニスカス／気泡のハイライト色（省略時はランプ最明色）。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `0` | HD-2D 自発光強度（溶岩や発光ポーション向け）。 |
| `dither` | enum ("none" | "bayer2" | "bayer4") | `"bayer2"` | 深さグラデーションの秩序ディザ方式。 |
| `height` | int (制限 1..255, 目安 1..255) | `190` | 液体表面の高さ値。 |
| `seed` | int (目安 0..9999) | `1` | 気泡・亀裂パターンのシード。 |

### 例

```json
{
  "type": "vfx.liquid",
  "mask": "flaskInner",
  "level": 0.68,
  "style": "potion",
  "waveAmp": 1.5,
  "bubbles": 6,
  "ramp": "@potion",
  "emissive": 140
}
```

## `vfx.dissolve`

進行度 progress (0..1) に応じて入力画像を燃焼消滅（burn）・ドット片飛散（shatter）・走査線転送（teleport）・氷結（freeze）・石化（petrify）・グリッチ崩壊（glitch）させるアクション＆状態変化 VFX ノード。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 状態変化・消滅させる入力画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("burn" | "shatter" | "teleport" | "freeze" | "petrify" | "glitch") | `"burn"` | 演出モード（burn=発光エンバー燃焼 / shatter=ドット破片飛散 / teleport=走査線転送 / freeze=氷結侵食 / petrify=石化侵食 / glitch=走査線グリッチ）。 |
| `progress` | number (制限 0..1, 目安 0..1) | `0.45` | 演出進行度（0=原画のまま、1=完全に消滅／侵食完了）。アニメ式 "t" で連続変化。 |
| `direction` | enum ("bottomUp" | "topDown" | "centerOut" | "edgeIn" | "noise") | `"bottomUp"` | 侵食・崩壊の進行方向（bottomUp / topDown / centerOut / edgeIn / noise）。 |
| `edgeWidth` | number (制限 0.01..0.6, 目安 0.02..0.4) | `0.14` | 燃焼・氷結・転送の境界発光エッジ幅（0..0.6）。 |
| `noiseScale` | number (制限 0.5..32, 目安 1..12) | `3.5` | 境界ノイズの粗さ（px。shatter では破片サイズに影響）。 |
| `scatterDist` | number (制限 0..64, 目安 0..32) | `10` | burn の立ち昇る火の粉、shatter の破片飛散、glitch のズレ幅（px）。 |
| `ramp` | ramp | `""` | 炎縁・氷・石・転送エネルギーに使うランプ（省略時はモード既定の調和ランプを自動使用）。 |
| `edgeColor` | color | `""` | 侵食境界の最も明るいハイライト芯色（省略時は各モードの ramp 最明色を自動使用）。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `240` | burn / teleport / glitch 発光縁の HD-2D 自発光強度（0..255）。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 決定論的ノイズ・破片シード。 |
| `snapToPalette` | bool | `false` | true にすると生成色を既存グラフパレット内の最近傍色へスナップする。 |

### 例

```json
{
  "type": "vfx.dissolve",
  "in": "hero",
  "mode": "burn",
  "progress": "t",
  "direction": "bottomUp",
  "edgeWidth": 0.16,
  "ramp": "@fire"
}
```

## `vfx.slash`

武器画像なしでも単体で描ける三日月斬撃エネルギー波 VFX。先端ハイライト芯・弧の太さカーブ・内側千切れ高速線・飛散火花・HD-2D 自発光（emissiveMap）を整数グリッドで決定的に描画する。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地画像（省略時は透明キャンバスへ斬撃波のみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `cx` | number (制限 -1..1024, 目安 -1..256) | `-1` | 斬撃中心 X（負値でキャンバス中央）。 |
| `cy` | number (制限 -1..1024, 目安 -1..256) | `-1` | 斬撃中心 Y（負値でキャンバス中央）。 |
| `rx` | number (制限 2..512, 目安 3..128) | `16` | 斬撃楕円の横半径（px）。 |
| `ry` | number (制限 2..512, 目安 3..128) | `14` | 斬撃楕円の縦半径（px。rx より小さくすると斜め俯瞰の横薙ぎに）。 |
| `startAngle` | number (目安 -360..360) | `-140` | 斬撃開始角（度。0=右、-90=上、180=左）。 |
| `sweep` | number (目安 -360..360) | `200` | 斬撃の掃引角（度。正=時計回り、負=反時計回り）。 |
| `progress` | number (制限 0..1, 目安 0..1) | `0.55` | 斬撃進行度（0=発生、0.45〜0.6=最大フル三日月、1=尾が千切れて消滅）。 |
| `thickness` | number (制限 1..64, 目安 1..28) | `6` | 三日月弧の最大太さ（px）。 |
| `taper` | number (制限 0..1, 目安 0..1) | `0.78` | 先端・尾の鋭い絞り込み度（0..1）。 |
| `streaks` | int (制限 0..16, 目安 0..8) | `3` | 内側に千切れて走る高速エネルギー線本数。 |
| `sparks` | int (制限 0..64, 目安 0..24) | `6` | 斬撃軌跡に沿って飛び散る火花ドット数。 |
| `ramp` | ramp | `""` | 斬撃エネルギーのカラーランプ（暗尾→主色→白熱芯）。 |
| `coreColor` | color | `"#fffbe6"` | 刃先外縁ハイライト芯の色。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `245` | 斬撃の HD-2D 自発光強度。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 千切れ・火花配置の決定的シード。 |

### 例

```json
{
  "type": "vfx.slash",
  "cx": 24,
  "cy": 24,
  "rx": 18,
  "ry": 15,
  "startAngle": -145,
  "sweep": 215,
  "progress": "t",
  "thickness": 7,
  "ramp": "@fire"
}
```

## `vfx.impact`

ヒットスパーク十字星・同心衝撃波リング・放射集中線バーストを描く打撃＆爆発インパクト VFX ノード（楕円接地リング squashY・HD-2D 自発光対応）。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地画像（省略時は透明キャンバスへインパクトのみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("burst" | "ring" | "star" | "hitstop") | `"burst"` | 演出モード（burst=十字星＋衝撃波リング＋放射針 / ring=同心衝撃波リング / star=鋭利ヒットスパーク星 / hitstop=フラッシュ集中線）。 |
| `cx` | number (制限 -1..1024, 目安 -1..256) | `-1` | 衝撃中心 X（負値でキャンバス中央）。 |
| `cy` | number (制限 -1..1024, 目安 -1..256) | `-1` | 衝撃中心 Y（負値でキャンバス中央）。 |
| `radius` | number (制限 2..512, 目安 3..128) | `16` | 最大展開半径（px）。 |
| `progress` | number (制限 0..1, 目安 0..1) | `0.42` | 展開進行度（0=閃光発生、0.35〜0.55=最大インパクト、1=拡散消滅）。 |
| `rays` | int (制限 2..48, 目安 4..24) | `8` | 放射スパーク・集中線本数。 |
| `ringThickness` | number (制限 0.8..24, 目安 1..10) | `2.2` | 衝撃波リングの最大太さ（px）。 |
| `squashY` | number (制限 0.2..2, 目安 0.25..1.5) | `1` | 縦潰し比（0.45〜0.6 で地面平行の衝撃波に）。 |
| `rotation` | number (目安 -360..360) | `0` | スパーク全体の回転角（度）。 |
| `ramp` | ramp | `""` | 衝撃波＆スパークのカラーランプ。 |
| `coreColor` | color | `"#ffffff"` | 中心フラッシュ芯色。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `250` | HD-2D 自発光強度。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 放射線の長さ・切れ目の決定論シード。 |

### 例

```json
{
  "type": "vfx.impact",
  "mode": "burst",
  "cx": 24,
  "cy": 24,
  "radius": 18,
  "progress": "t",
  "rays": 8,
  "ramp": "@fire"
}
```

## `vfx.weather`

完全シームレスループの天候パーティクル VFX（rain=斜め雨筋＋地面水ハネ / snow=遠近2層ゆらぎ雪 / fireflies=発光蛍＋emissiveMap / petals=舞い散る花びら・落ち葉）。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地画像（省略時は透明キャンバスへ天候粒子のみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `mode` | enum ("rain" | "snow" | "fireflies" | "petals") | `"rain"` | 天候種別（rain / snow / fireflies / petals）。 |
| `count` | int (制限 1..400, 目安 2..160) | `20` | 天候粒子の個数。 |
| `wind` | number (制限 -4..4, 目安 -2..2) | `0.35` | 横風（正で右流し、負で左流し）。 |
| `speed` | number (制限 0.25..8, 目安 0.25..4) | `1` | 1 ループあたりの落下・移動サイクル倍率（内部で整数周期化して完全シームレスループ保証）。 |
| `length` | int (制限 1..48, 目安 2..24) | `6` | rain 時の雨筋長さ（px）。 |
| `groundY` | int (制限 -1..1024, 目安 -1..512) | `-1` | rain 時の地面水ハネ発生 Y（負値でキャンバス下端付近を自動設定）。 |
| `ramp` | ramp | `""` | 粒子の遠近・明滅カラーランプ（省略時はモード既定色）。 |
| `color` | color | `""` | 単色で統一したい場合の指定色。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `235` | fireflies の HD-2D 自発光強度。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 粒子配置の決定論シード。 |

### 例

```json
{
  "type": "vfx.weather",
  "in": "bg",
  "mode": "petals",
  "count": 18,
  "wind": 0.5,
  "ramp": "@petal"
}
```

## `vfx.rune`

回転する幾何学魔方陣・古代ルーン円環（同心円・星型多角形・逆回転内環・古代ルーン刻み・頂点オーブ・地面パース squashY・HD-2D emissive 発光）を半透明ゼロ・完全シームレスループで描く神秘魔法 VFX ノード。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（省略時は透明キャンバスへ魔方陣のみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("arcane" | "celestial" | "hex" | "seal") | `"arcane"` | 魔方陣スタイル（arcane=二重ルーン環＋星型多角形 / celestial=日月軌道＋放射羅針盤 / hex=錬金術六芒星＋頂点オーブ / seal=重厚な古代封印円陣）。 |
| `cx` | number (制限 -1..1024, 目安 -1..512) | `-1` | 中心 X（負値でキャンバス中央）。 |
| `cy` | number (制限 -1..1024, 目安 -1..512) | `-1` | 中心 Y（負値でキャンバス中央）。 |
| `radius` | number (制限 4..512, 目安 6..256) | `22` | 外周円環の半径（px）。 |
| `points` | int (制限 3..16, 目安 3..12) | `6` | 内接星型・多角形の頂点数（5=五芒星、6=六芒星、8=八芒星）。 |
| `spin` | number (制限 -12..12, 目安 -4..4) | `1` | 1 ループ（t=0..1）あたりの外環回転数（整数値で完全シームレスループ）。 |
| `innerSpin` | number (制限 -12..12, 目安 -4..4) | `-1` | 1 ループ（t=0..1）あたりの内環・星型逆回転数（整数値で完全シームレスループ）。 |
| `squashY` | number (制限 0.15..1, 目安 0.2..1) | `1` | 縦の遠近圧縮率（1.0=真上正円、0.35〜0.55=キャラ足元へ 2.5D 接地した楕円パース魔方陣）。 |
| `pulse` | number (制限 0..1, 目安 0..1) | `0.35` | 魔力の脈動強度（0=一定、0.3〜0.7=光輝が周期的に脈打つ）。 |
| `ramp` | ramp | `""` | 魔法陣の発光色ランプ（省略時は既定の 4 段蒼白アルカナランプ）。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `235` | HD-2D 自発光強度（pixel.bloom と連動）。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | ルーン刻み模様の決定論シード。 |

### 例

```json
{
  "type": "vfx.rune",
  "style": "arcane",
  "radius": 24,
  "points": 6,
  "spin": 1,
  "innerSpin": -1,
  "squashY": 0.45,
  "ramp": "@magic"
}
```

## `vfx.beam`

白熱コア＋外縁プラズマうねり（plasma）・鋭利レーザー（laser）・二重螺旋（arcane）・高圧雷撃（lightning）と発射元オーブフレア＆着弾スパークを描く極太エネルギービーム VFX ノード（完全ループ・半透明ゼロ・HD-2D emissive 発光）。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地（省略時は透明キャンバスへビームのみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("plasma" | "laser" | "arcane" | "lightning") | `"plasma"` | ビーム表現（plasma=波打つ魔力砲 / laser=鋭利な直進レーザー / arcane=二重螺旋巻き付き光線 / lightning=ジグザグ高圧雷撃ビーム）。 |
| `from` | vec2 | `[10,32]` | 発射元座標 [x, y]（px）。 |
| `to` | vec2 | `[56,32]` | 着弾点座標 [x, y]（px）。 |
| `width` | number (制限 1..96, 目安 2..48) | `10` | ビーム全体の太さ（px）。 |
| `coreRatio` | number (制限 0.1..0.95, 目安 0.15..0.85) | `0.42` | 白熱インナーコアの太さ比率（0..1）。 |
| `waveAmp` | number (制限 0..24, 目安 0..10) | `1.8` | 外縁プラズマ波・螺旋・稲妻折れの振幅（px）。 |
| `speed` | number (制限 0..16, 目安 0..8) | `2` | 1 ループ（t=0..1）あたりのエネルギー進行波周期数（整数値で完全シームレスループ）。 |
| `flareRadius` | number (制限 0..64, 目安 0..28) | `7` | 発射元（from）の収束オーブ＆4 芒フレア半径（px。0 でなし）。 |
| `impactRadius` | number (制限 0..64, 目安 0..28) | `8` | 着弾点（to）の衝撃バースト半径（px。0 でなし）。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"blueNoise"` | 外縁オーラ減衰のドット絵ディザ方式。 |
| `ramp` | ramp | `""` | 外縁暗色→主ビーム→高輝度→白熱コアの 4 段ランプ（省略時は既定の蒼白ビーム）。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `250` | HD-2D 自発光強度。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 稲妻折れ・スパーク配置の決定論シード。 |

### 例

```json
{
  "type": "vfx.beam",
  "style": "arcane",
  "from": [
    12,
    34
  ],
  "to": [
    56,
    20
  ],
  "width": 10,
  "flareRadius": 7,
  "impactRadius": 8,
  "ramp": "@beam"
}
```

## `vfx.aura`

入力スプライトのシルエット輪郭へ自動密着して包み込むパワーアップオーラ＆結界（kiFlame=上昇気炎 / barrier=六角エネルギー結界 / sacred=後光＆聖光輪 / shadow=闇波動 / electric=帯電スパーク）。前後 Z 分離周回オーブ・半透明ゼロ・HD-2D 自発光（emissiveMap）対応。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | オーラ・結界で包み込む対象スプライト画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("kiFlame" | "barrier" | "sacred" | "shadow" | "electric") | `"kiFlame"` | オーラ種別（kiFlame / barrier / sacred / shadow / electric）。 |
| `ramp` | ramp | `""` | オーラ・結界の 4 段階エネルギーランプ（外縁暗→鮮明→白熱芯）。省略時はスタイル既定。 |
| `thickness` | int (制限 1..32, 目安 2..18) | `6` | シルエット外周へのオーラ広がり厚み（px）。 |
| `intensity` | number (制限 0..2, 目安 0.1..1.5) | `0.9` | オーラの勢い・炎の立ち上がり強度。 |
| `speed` | int (制限 0..8, 目安 0..4) | `1` | 1 ループあたりの揺らぎ・周回整数周期数。 |
| `orbitOrbs` | int (制限 0..16, 目安 0..8) | `3` | キャラの背後と手前を Z 分離して周回するエネルギー光球数（2×2 以上の塊で孤立点ゼロ）。 |
| `frontOverlay` | number (制限 0..1, 目安 0..1) | `0.36` | キャラ手前を横切る結界格子・気炎・帯電の重なり強度（0..1）。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"bayer4"` | オーラ外縁の秩序ディザ方式（半透明ゼロ規律）。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `235` | オーラ＆周回光球の HD-2D 自発光強度。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 気炎・稲妻・光球位相の決定論シード。 |

### 例

```json
{
  "type": "vfx.aura",
  "in": "hero",
  "style": "kiFlame",
  "thickness": 6,
  "orbitOrbs": 3,
  "emissive": 235
}
```

## `vfx.explosion`

白閃光→立体入道炎球＆飛散火花→影面付き黒煙膨張＆秩序ディザ崩壊→残燼の 4 段階ピクセル爆発コレオグラフィ（fireball / plasma / holy / smokePlume）。球塊 3D 法線（normalOverride）＆温度連動 emissiveMap を同時出力する。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地画像（省略時は透明キャンバスへ爆発のみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("fireball" | "plasma" | "holy" | "smokePlume") | `"fireball"` | 爆発スタイル（fireball=王道炎爆破 / plasma=電撃プラズマ爆散 / holy=黄金聖光爆発 / smokePlume=重厚黒煙メイン爆風）。 |
| `cx` | int (制限 -64..1024, 目安 -1..512) | `-1` | 爆発中心 X（負値でキャンバス中央）。 |
| `cy` | int (制限 -64..1024, 目安 -1..512) | `-1` | 爆発中心 Y（負値でキャンバス中央）。 |
| `radius` | number (制限 4..256, 目安 6..120) | `22` | 爆発ピーク時の最大半径（px）。 |
| `progress` | number (制限 -1..1, 目安 -1..1) | `-1` | 爆発進行度（0..1。負値でアニメ進行度 t を自動適用して全 4 段階コレオグラフィを再生）。 |
| `fireRamp` | ramp | `""` | 炎・閃光の 4 段階温度ランプ（深紅→橙→黄→白熱）。省略時はスタイル既定。 |
| `smokeRamp` | ramp | `""` | 爆煙の 4 段階陰影ランプ（暗影→灰煙→明煙）。省略時はスタイル既定。 |
| `sparks` | int (制限 0..32, 目安 0..16) | `8` | 放射状に飛散する 2〜4px 火花筋の本数。 |
| `shockRing` | bool | `true` | 初期起爆フェーズに広がる鋭い衝撃波リングを描く。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"bayer4"` | 崩壊フェーズの秩序ディザ方式（半透明ゼロ）。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `245` | 炎球・閃光・火花の HD-2D 自発光強度。 |
| `writeNormal` | bool | `true` | 入道炎球・爆煙の立体球塊 3D 法線を normalOverride へ書き出す。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | 爆煙塊・火花角度の決定論シード。 |

### 例

```json
{
  "type": "vfx.explosion",
  "style": "fireball",
  "radius": 22,
  "sparks": 8,
  "shockRing": true,
  "emissive": 245
}
```

## `vfx.trail`

軌道曲線・制御点または 2.5D 周回楕円に沿って先端白熱→尾ディザ消散する滑らかエネルギーリボン軌跡（ribbon / comet / spark / ribbonArc）。zHalf（all/front/back）によるキャラ前後ラップ・完全ループ＆ワンショット両対応・半透明ゼロ・emissiveMap 完備。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` |  | 任意の下地画像（省略時は透明キャンバスへ軌跡のみ描く） |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `style` | enum ("ribbon" | "comet" | "spark" | "ribbonArc") | `"ribbon"` | 軌跡スタイル（ribbon=滑らか光リボン / comet=彗星ヘッド＆星塵尾 / spark=帯電スパーク軌跡 / ribbonArc=2.5D 傾斜周回オーラ帯）。 |
| `points` | points | `[]` | 軌道制御点 [[x0,y0], [x1,y1], ...]（省略時はスタイル最適の S 字／斜め彗星／周回楕円を自動生成）。 |
| `cx` | int (制限 -64..1024, 目安 -1..512) | `-1` | 自動軌道（ribbonArc 等）の中心 X（負値でキャンバス中央）。 |
| `cy` | int (制限 -64..1024, 目安 -1..512) | `-1` | 自動軌道の中心 Y（負値でキャンバス中央）。 |
| `radius` | number (制限 2..512, 目安 4..200) | `20` | ribbonArc 自動周回軌道の横半径（px）。 |
| `squashY` | number (制限 0.1..1, 目安 0.15..1) | `0.44` | ribbonArc の 2.5D 縦つぶれ率（0.35〜0.55 で立体周回感）。 |
| `angle` | number (目安 -180..180) | `-18` | ribbonArc の傾き角（度）。 |
| `zHalf` | enum ("all" | "front" | "back") | `"all"` | ribbonArc 時の Z 分割描画（all=全周 / back=背後半分のみ / front=手前半分のみ。キャラを挟む 2 段合成に最適）。 |
| `width` | number (制限 0.8..48, 目安 1.2..20) | `4.2` | 先端付近の最大リボン幅（px）。 |
| `tailLength` | number (制限 0.05..1, 目安 0.15..1) | `0.72` | 軌道全体に対する可視テール長比率（0.15..1.0）。 |
| `progress` | number (制限 -1..1, 目安 -1..1) | `-1` | 先端の進行位置（0..1。負値でアニメ時刻 t に自動連動）。 |
| `loop` | bool | `true` | true のとき軌道終端と始端を繋いで完全シームレスループにする。 |
| `ramp` | ramp | `""` | 軌跡の 4 段階カラーランプ（尾暗→中明→白熱芯）。省略時はスタイル既定。 |
| `headGlow` | bool | `true` | 先端へ白熱コアと 4 芒スター閃光を添える。 |
| `dither` | enum ("none" | "bayer2" | "bayer4" | "checker" | "blueNoise" | "hatch45" | "hatch135" | "crosshatch" | "halftone" | "scanline") | `"bayer4"` | テール消散部の秩序ディザ方式（半透明ゼロ）。 |
| `emissive` | int (制限 0..255, 目安 0..255) | `240` | 軌跡の HD-2D 自発光強度。 |
| `seed` | int (制限 0..999999, 目安 0..9999) | `1` | スパーク揺らぎ・星塵の決定論シード。 |

### 例

```json
{
  "type": "vfx.trail",
  "style": "ribbonArc",
  "radius": 20,
  "squashY": 0.44,
  "angle": -18,
  "width": 4.2,
  "headGlow": true
}
```

## `vfx.fractureEngrave`

静止・待機状態の『彫り込み線／発光亀裂』がそのまま破壊時の破断面となり、フレーム 0 固定の破片グラフで穴ゼロ回転飛散・指定フォーメーション再編成まで一気通貫で行う伏線破壊ノード。

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 彫り線と破断対象となる入力画像ノード。 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `pieces` | int (制限 1..96, 目安 2..48) | `8` | 破片分割数（1..96、対象の不透明画素数へ自動安全クランプ）。 |
| `style` | enum ("voronoi" | "crystal" | "radial" | "brick" | "organic") | `"voronoi"` | 破断面の分割スタイル（voronoi / crystal / radial / brick / organic）。 |
| `progress` | number (制限 0..1, 目安 0..1) | `0` | 破壊進行度（0=彫り線のみ・1px 原画一致、0..1=飛散・フォーメーション再編成）。 |
| `engraveDepth` | number (制限 0..1, 目安 0..1) | `0.55` | 静止時の彫り込み線の暗さ・高さ溝の深さ（0..1）。 |
| `crackGlow` | number (制限 0..1, 目安 0..1) | `0` | 亀裂の発光強度（0..1）。RGBA と emissiveMap へ同時に書き込む。 |
| `crackColor` | color | `"#88eeff"` | 発光亀裂の色（#rrggbb / @パレット）。 |
| `formation` | enum ("scatter" | "ring" | "arc" | "vShape" | "wall" | "orbit") | `"scatter"` | 破壊後の破片目標フォーメーション（scatter / ring / arc / vShape / wall / orbit）。 |
| `spread` | number (制限 0..128, 目安 0..64) | `12` | 破片の展開距離（px）。 |
| `spin` | number (制限 -720..720, 目安 -360..360) | `45` | 破片ごとの最大回転角（度）。逆変換サンプリングにより 45° でも穴ゼロ。 |
| `negativeSpace` | enum ("none" | "center" | "top" | "bottom" | "left" | "right") | `"none"` | 破片が避けるネガティブスペース領域（none / center / top / bottom / left / right）。 |
| `seed` | int | `1` | 破片シードと回転方向の決定論シード。 |

### 例

```json
{
  "type": "vfx.fractureEngrave",
  "in": "shield",
  "pieces": 10,
  "style": "crystal",
  "progress": "max(0, (t - 0.3) / 0.7)",
  "engraveDepth": 0.6,
  "crackGlow": "min(1, t * 2)",
  "crackColor": "#88eeff",
  "formation": "ring",
  "spread": 14
}
```

## `composite.layers`

複数のパーツを順番に重ねる（先頭が奥、末尾が手前）。基本合成（normal/subtract/mask/replace/behind/heightAdd/maxHeight）に加え、Aseprite 級ブレンド（multiply/screen/add/overlay/softLight/clip）＋レイヤー別 opacity・ディザ（blueNoise 等）・パレットスナップで半透明ゼロのまま多彩な光影・紋様合成ができる。

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `layers` | layers | `[]` | レイヤーの配列。ノード ID 文字列か { "in": "id", "mode": "normal|subtract|mask|replace|behind|heightAdd|maxHeight|multiply|screen|add|overlay|softLight|clip", "offset": [dx, dy], "bone": "ボーン名", "visible": true, "opacity": 1, "dither": "none|blueNoise|bayer4|...", "snapToPalette": false } を並べる |
| `snapToPalette` | bool | `false` | true にすると全ブレンドレイヤーの出力色を既存グラフパレット内の最近傍色へスナップし、色数膨張を防ぐ。 |

### 例

```json
{
  "type": "composite.layers",
  "layers": [
    "handle",
    "blade",
    {
      "in": "bladePattern",
      "mode": "clip",
      "opacity": 0.9
    },
    {
      "in": "shadowWash",
      "mode": "multiply",
      "opacity": 0.5,
      "dither": "blueNoise"
    },
    {
      "in": "energyGlow",
      "mode": "add",
      "opacity": 0.75
    }
  ],
  "snapToPalette": true
}
```

## `output.sheet`

最終出力ノード。1 フレームなら単体 PNG、複数フレームならスプライトシート PNG とメタ JSON（*.sheet.json）を書き出す

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 書き出す最終画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `columns` | int (制限 0.., 目安 0..64) | `0` | スプライトシートの横並び列数。0 は横 1 列に並べる |
| `paddingPx` | int (制限 0.., 目安 0..32) | `0` | フレーム間の余白（px） |
| `scale` | int (制限 1..16, 目安 1..16) | `1` | 成果物 PNG の整数倍ニアレスト拡大（通常は 1） |
| `normal` | bool | `false` | true にすると高さマップから 2D 法線マップ（<名前>.normal.png）を同時書き出しする |
| `normalStrength` | number (制限 0.1..16, 目安 0.2..8) | `2` | 法線マップの凹凸強度（normal: true 時に有効） |
| `emissive` | bool | `false` | true にすると HD-2D 自発光マップ（<名前>.emissive.png）を同時書き出しする |
| `specular` | bool | `false` | true にすると HD-2D スペキュラマップ（<名前>.specular.png）を同時書き出しする |

### 例

```json
{
  "type": "output.sheet",
  "in": "lined",
  "scale": 1
}
```

## `output.gif`

アニメーション GIF（*.gif）を書き出す出力ノード。output.sheet と同じグラフ内に並べて同時に出力できる

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 書き出す最終画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `scale` | int (制限 1..16, 目安 1..16) | `4` | GIF の整数倍拡大（ドット絵の確認用には 4 倍が見やすい） |
| `bg` | color | `""` | 背景色（省略すると透過 GIF になる） |
| `loop` | bool | `true` | true で無限ループ GIF、false で 1 回再生 |

### 例

```json
{
  "type": "output.gif",
  "in": "lined",
  "scale": 4,
  "loop": true
}
```

## `output.sequence`

1 フレーム 1 枚の連番 PNG（<名前>_00.png, <名前>_01.png ...）を書き出す出力ノード

### 入力

| 名前 | 必須 | 説明 |
|---|---|---|
| `in` | ○ | 書き出す最終画像 |

### パラメータ

| 名前 | 型 | 既定 | 説明 |
|---|---|---|---|
| `digits` | int (制限 1..6, 目安 1..6) | `2` | 連番の桁数（2 なら 00, 01...） |
| `startIndex` | int (制限 0.., 目安 0..1000) | `0` | 開始番号（0 または 1） |
| `scale` | int (制限 1..16, 目安 1..16) | `1` | 連番 PNG の整数倍ニアレスト拡大 |
| `normal` | bool | `false` | true にすると各フレームの 2D 法線マップ（*_normal.png）も連番で書き出す |
| `normalStrength` | number (制限 0.1..16, 目安 0.2..8) | `2` | 法線マップの凹凸強度（normal: true 時に有効） |
| `emissive` | bool | `false` | true にすると各フレームの HD-2D 自発光マップ（*_emissive.png）も連番で書き出す |
| `specular` | bool | `false` | true にすると各フレームの HD-2D スペキュラマップ（*_specular.png）も連番で書き出す |

### 例

```json
{
  "type": "output.sequence",
  "in": "lined",
  "digits": 2,
  "startIndex": 0,
  "scale": 1
}
```

