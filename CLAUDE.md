# pxgraph

2D ゲーム用のピクセルアート素材（アイテム、キャラクター、アニメーション、タイルセット、UI パーツ）を、ノードグラフで作るツール。
AI（CLI 経由）と人間（GUI エディタ経由）が、同じグラフファイル（`*.px.json`）を編集する。

- 仕様: `docs/SPEC.md`。形式、パレット、ノード、CLI、診断の定義は、ここの記述を正式とする。実装や仕様判断の前に読む
- 進め方と完了条件: `docs/ROADMAP.md`
- ノードの一覧: `docs/NODES.md`（ノード定義から生成する）

## 現在のフェーズ

**Phase 42（商業レベル表現力 II 5 大強化・全 110 ノード / CLI 56 コマンド / MCP 33 ツール：E1 出自逆追跡・多層赤入れコンパイラ `redlines`/`pxgraph.style.json corrections[]`/`pxgraph redline`/`px_redline`/`critique` 赤入れ監査統合、E2 空間バリュー予算＆構造省略ディレクター `valueDirector`/`Detail-LOD`/`outlinePolicy`/4 階調ノタン＆0px 歩行シマー監査/`compose --audit-value`/`applyPxDiscreteOutlineRgba`、E3 形成履歴を持つ広域大筆背景＆到達時刻ウェーブ `macroBrush`/`arrivalWaves[]`/`R_max` 厳密局所化＆ハローチャンクハッシュ/`compose --audit-macro`、E4 時間再構成・特別作画つきハーモニー静止融解決め絵エンジン `harmony.presets`/合成前レイヤー多時刻再構成/特別作画/5 段階フォールバック＆ストレス監査/`pxgraph harmony`/`px_harmony`/`PxHarmonyPlayer`、E5 世界内タイポグラフィ＆台詞・文字芝居エンジン `draw.dialogue`［110 番目ノード］/意味ビートタグ `[beat]...[/]` 翻訳パリティ検証/1× 誤読ガード/`weather.interactWithDialogue`/`render --show-dialogue`/`PxDialogueActor`）** 実装・検証済み。
Phase 0〜41 は完了済み（`docs/PHASE0_REPORT.md`〜`PHASE29_REPORT.md` / `docs/SPEC.md` 末尾決定記録参照）。

フェーズが進んだらこの節を書き換える。

## 設計の柱

次の 6 つは変えない。変える必要が出たら、実装する前に人間へ確認する。

1. グラフファイル（`*.px.json`）を唯一の正式なデータとする。AI も GUI もこのファイルを読み書きするだけで、ほかに状態を持たない。
2. AI が結果を見られる。`render` は 1x 実寸・高倍率拡大・座標グリッド・シルエット（タイル時は 3×3 敷き詰め）を含む確認シート PNG（暗背景・明背景）を必ず出力する。
3. 決定的である。同じグラフなら OS・CPU を問わず、出力は 1 バイトも変わらない。
4. ノード定義は 1 か所。検証、ノード一覧、将来の GUI インスペクタはすべてノード定義から生成する。
5. 調整用の値は `params` と `palette` に出す。人間が後から修正するときは、まず `params` と `palette` の操作で済むようにする。
6. ピクセル規律を守る。純粋 CPU 整数グリッドで描画し、既定ではアンチエイリアス・ミクセル・意図しない半透明を発生させない。

## 構成

| 場所 | 役割 | 制約 |
|---|---|---|
| `packages/core/src/graph` | グラフの型、JSON パース、パレット・値・式の解決、検証、評価順 | 純粋な TypeScript。Node でもブラウザでも動く |
| `packages/core/src/render` | CPU 整数グリッドレンダラ（`PixelBuffer`）、ドット絵診断 | 純粋な TypeScript。Node でもブラウザでも動く |
| `packages/core/src/edit` | CST 最小差分書き戻し、編集操作、1px タッチアップ、自動配置 | 純粋な TypeScript。Node でもブラウザでも動く |
| `packages/core/src/nodes` | ノード定義（1 ノード 1 ファイル） | 定義の形式は SPEC 7 章 |
| `packages/core/src/features` | ドメイン拡張（RPG ツクール MZ タイル・キャラ・Tier3/4 アセンブラ） | 純粋な TypeScript。`graph`/`render` 層から参照不可 |
| `packages/cli` | `pxgraph` コマンド（`commands/`・`operations/`・`features/`）、PNG/GIF、確認シート、MCP、エディタサーバー | Node の API を使う。`render` にブラウザは不要 |
| `packages/editor` | GUI エディタ（React 19 + React Flow + Aizome デザインシステム） | ブラウザ向け。`packages/cli/dist/editor.js` にバンドル |
| `packages/runtime` | `@pxgraph/runtime` ゼロ依存 HD-2D ブラウザランタイム（WebGL2 + Canvas2D） | ブラウザ向け。ESM + IIFE（`packages/runtime/dist/`） |
| `examples/` | サンプルのグラフと基準画像 | ノードごとに最低 1 つ |

言語は TypeScript（strict）、パッケージ管理は pnpm workspaces、テストは Vitest。

## コマンド

```sh
pnpm install
pnpm build                                       # バンドル（esbuild）と 6 プロジェクト型検査を並列実行
pnpm build:watch                                 # esbuild 増分ウォッチビルド（CLI / GUI エディタ開発用）
pnpm typecheck                                   # 6 プロジェクト並列型検査（core/cli/editor/runtime + test）
pnpm arch:check                                  # 循環依存・層境界・決定性・ファイルサイズ・ラチェット静的検査
pnpm sync                                        # docs/NODES.md と skills/pxgraph/{recipes,presets} を一括同期
pnpm sync --check                                # 生成物および README.md / SKILL.md のドリフト検査（読み取り専用）
pnpm refactor:verify --base <commit>             # base コミット対作業ツリーの 0 バイト差分オラクル検証
pnpm test                                        # 静的検査、差分ビルド、並列型検査、全テスト（決定性＋E2E 含む）
pnpm test:core                                   # コア・エディタ・ランタイム純粋ユニットテストのみ（最速）
pnpm test:cli                                    # ブラウザ不要の CLI テストのみ
pnpm test:fast                                   # Chromium E2E を除くコア＋CLI 全テスト（開発ループ用）
pnpm test:e2e                                    # 共有 Chromium による Playwright E2E テストのみ
pnpm test:watch                                  # コア純粋ユニットテストの Vitest ウォッチモード
UPDATE_EXPECTED=1 pnpm test                      # 基準画像（examples/expected/）を作り直す
pnpm docs:nodes                                  # docs/NODES.md を作り直す
pnpm pxgraph nodes                               # ノード一覧
pnpm pxgraph nodes draw.ellipse pixel.shade      # 1〜複数ノードの詳細
pnpm pxgraph validate examples/gem.px.json       # 高速検証
pnpm pxgraph render examples/gem.px.json         # out/gem/ にスプライトシート・確認シート・統計を出力
pnpm pxgraph render examples/gem.px.json --node shaded     # 途中ノードの出力を描く
pnpm pxgraph render examples/gem.px.json --set gemColor=#38b764  # params を一時上書きして描く
pnpm pxgraph editor examples/sword.px.json       # ローカル GUI エディタを起動（127.0.0.1）
```

## 作業のルール

- 描画に関わる変更をしたら `render` を実行し、出力された確認シート PNG（暗背景・明背景の両方）を画像として開いて確認する。テストが通っただけでは完了にしない。
- ノードを追加・変更するときは、定義ファイル、`examples/` のグラフ、テストをまとめて更新する。`docs/NODES.md` は生成物なので手で編集しない（`pnpm docs:nodes`）。
- 仕様と実装が食い違ったら、どちらを正しいとするか決め、同じ変更の中で `docs/SPEC.md` を修正する。理由を SPEC 末尾の「決定の記録」に 1 行追加する。
- 現在のフェーズにない機能は作らない。必要だと思ったら提案にとどめる。

## 規約

- `any` を使わない。型で表せない箇所は理由をコメントに書く。
- ノードの実装で `Math.random`、`Date`、`performance.now` を使わない。乱数は `seed` から整数ハッシュで作る（SPEC 6 章）。
- CLI のエラーは「コード（英語の定数）、場所、メッセージ（日本語）、修正方法」の 4 点を出す（SPEC 10 章）。
