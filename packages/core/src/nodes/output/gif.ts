import { defineNode, p } from "../define";

export default defineNode({
  type: "output.gif",
  summary: "アニメーション GIF（*.gif）を書き出す出力ノード。output.sheet と同じグラフ内に並べて同時に出力できる",
  inputs: {
    in: { doc: "書き出す最終画像" },
  },
  params: {
    scale: p.int({ default: 4, min: 1, max: 16, hardMin: 1, hardMax: 16, animatable: false, doc: "GIF の整数倍拡大（ドット絵の確認用には 4 倍が見やすい）" }),
    bg: p.color({ default: "", optional: true, animatable: false, doc: "背景色（省略すると透過 GIF になる）" }),
    loop: p.bool({ default: true, animatable: false, doc: "true で無限ループ GIF、false で 1 回再生" }),
  },
  example: { in: "lined", scale: 4, loop: true },
  execute(ctx) {
    return ctx.requireInput("in").clone();
  },
});
