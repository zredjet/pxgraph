// 静的自己完結 Web プレイグラウンド（`pxgraph playground`）用のブラウザ内蔵コアエントリ。
// esbuild IIFE (globalName: "PxPlaygroundCore") として単一 HTML へインライン埋め込みされる。

export {
  LOOK_PRESETS,
  compileGraphText,
  critiqueRender,
  formatHexColor,
  packSheet,
  renderGraph,
  scoreRender,
  setGraphParamValue,
} from "@pxgraph/core";
