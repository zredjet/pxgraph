# Phase 2 報告（GUI エディタ）

2026-12-06。ROADMAP「Phase 2 エディタ」の作業を終え、同日に人間から Phase 2 完了の OK 判定を得た。

## 1. 完了条件の検証結果

| 完了条件（ROADMAP） | 状況 | 検証方法 |
|---|---|---|
| AI が作った `*.px.json` を開き、`params`・`palette`・ノード・配線・`pixel.patch` を編集できる | **済（2026-12-06 人間 OK）** | 単体テスト `packages/core/test/edit.test.ts`（6 テスト）＋ Playwright Chromium 実機 E2E `packages/cli/test/editor.test.ts` |
| エディタを開いたまま AI がファイルを編集すると、3 秒以内に画面へ反映される | **済** | E2E でディスク上の `sword.px.json` を直接書き換え、SSE 経由で画面の `params.bladeColor` と外部変更バナーが 3 秒以内（実測 1 秒未満）に更新されることを確認 |
| エディタ保存時に未編集行の差分が出ず、AI が続きを編集できる | **済** | 全 15 サンプルに対する CST ラウンドトリップ検証および E2E での 1 行差分・Undo 完全バイト復元（0 バイト差）を確認 |
| 127.0.0.1 限定・外部通信ゼロ | **済** | サーバーの Host/Origin 検査（403）、厳格な CSP、および E2E での全リクエスト監視（外部 URL リクエスト 0 件、コンソール/ページエラー 0 件）を確認 |

テスト結果: `pnpm test` — **5 ファイル 26 テスト全通過（4.44s）**、strict 型検査（`core` / `cli` / `editor`）エラー 0 件。

---

## 2. 実装したもの

### 画面非依存コア（`packages/core/src/edit/`・`packages/core/src/editor-api.ts`）

- `cst.ts` / `patch.ts`: 変更箇所の文字範囲だけを書き換える最小差分 JSON CST パーサ＆パッチャー（`pxgraph set` とも共有）。
- `ops.ts`: `params`・`palette`・`canvas`・`description`・ノード追加/削除/改名/複製・`inputs` 接続（循環検査つき）・`composite.layers`（追加/削除/並び替え/モード変更）・`layout` の純粋 `text -> text` 操作。
- **軽量 1px タッチアップ操作（`applyPixelTouchUp`）**:
  - 出力ノード（`output.*`）の直前に `pixel.patch` ノードがあればそのまま再利用（例: `sword.px.json` の `polish`）。なければ `nodes.touch`（`pixel.patch`）を自動挿入し、**すべての出力ノード**（`output.sheet` / `output.gif` 等）の `in` をまとめて張り替える。
  - 単フレームでは `pixels`、複数フレームでは `perFrame[frame]` に座標ごとの `[x, y, color | null]` を重複排除しつつ最小差分で書き込む。
  - パレットチップ選択時は `"@ink"` / `"@steel[2]"` の参照トークンのまま記録するため、後から `params` / `--set` で色替えしても 1px 補正が追従する。
- `layout.ts`: 乱数・時刻を使わない決定的な左→右トポロジカル自動配置（固定 `layout` 座標を尊重）。
- `renderFrameAllNodes`: グラフ画面の全ノードサムネイルを 1 パスで高速生成。

### ローカルエディタサーバー & CLI（`packages/cli/src/editor/`）

- `pxgraph editor <file|dir> [--port <n>] [--no-open]`
- `127.0.0.1` のみバインド、Host/Origin チェック、厳格な CSP（外部通信遮断）。
- 同フォルダ内 `*.px.json` のファイル切替（`/api/switch`）、`image.load` 用 PNG デコード配信（`/api/image/:key`）、SSE 変更通知（`/api/events`：`fs.watch` + 500ms ポーリング）、PNG シート / GIF 書き出し（`/api/export`）。

### GUI エディタ（`packages/editor/`）

- `fxgraph` から **Aizome デザインシステム**（`tokens.json`・`components.css`・`components.tsx`・未改変 IBM Plex Sans JP / Mono `.woff2`＋SIL OFL 1.1 ライセンス文）を取り込み、暗テーマ（既定）/ 明テーマ切替に対応。
- **調整画面（`TuneScreen.tsx`）**:
  - 拡大プレビュー（整数倍率ニアレスト、`image-rendering: pixelated`）、座標グリッド（4px 補助線）、シルエット、3×3 タイル敷き詰め（タイル素材時は自動 ON）、基準点、オニオンスキン、暗/明/市松背景、右下 1x 実寸カード、座標・色・診断バー。
  - **軽量 1px タッチアップ**: 確認（V）/ ペン（P）/ 消しゴム（E）/ スポイト（I / 右クリック / Alt+クリック）、Bresenham 線補間ドラッグ描画、1 ストローク = 1 Undo。
  - 複数フレーム時の再生・スロー（0.25x〜2x）・フレームサムネイルストリップ。
  - 右パネル: `params`・`palette`・`canvas` のライブ編集。
- **グラフ画面（`GraphScreen.tsx`・`Inspector.tsx`）**:
  - React Flow 上で全ノードにライブドットサムネイルを表示、カテゴリ色、接続配線、上流/下流ハイライト、外部変更ノードの `変更` バッジ、`+ ノードを追加`（全 32 ノード定義から自動生成）、自動整列、全体表示、選択ノードのフローティングプレビュー、ノード定義自動生成インスペクタ（`composite.layers` エディタ含む）。
