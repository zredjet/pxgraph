# pxgraph ノード一覧

このファイルは `pnpm docs:nodes` でノード定義から自動生成されます。手で編集しないでください。

全 106 種。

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
| `ramp` | ramp | `""` | パレットランプ（例: "@cape"）。指定すると pix