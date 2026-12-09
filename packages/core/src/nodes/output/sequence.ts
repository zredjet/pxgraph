import { defineNode, p } from "../define";

export default defineNode({
  type: "output.sequence",
  summary: "1 フレーム 1 枚の連番 PNG（<名前>_00.png, <名前>_01.png ...）を書き出す出力ノード",
  inputs: {
    in: { doc: "書き出す最終画像" },
  },
  params: {
    digits: p.int({ default: 2, min: 1, max: 6, hardMin: 1, hardMax: 6, animatable: false, doc: "連番の桁数（2 なら 00, 01...）" }),
    startIndex: p.int({ default: 0, min: 0, max: 1000, hardMin: 0, animatable: false, doc: "開始番号（0 または 1）" }),
    scale: p.int({ default: 1, min: 1, max: 16, hardMin: 1, hardMax: 16, animatable: false, doc: "連番 PNG の整数倍ニアレスト拡大" }),
    normal: p.bool({ default: false, animatable: false, doc: "true にすると各フレームの 2D 法線マップ（*_normal.png）も連番で書き出す" }),
    normalStrength: p.number({ default: 2.0, min: 0.2, max: 8.0, hardMin: 0.1, hardMax: 16.0, animatable: false, doc: "法線マップの凹凸強度（normal: true 時に有効）" }),
    emissive: p.bool({ default: false, animatable: false, doc: "true にすると各フレームの HD-2D 自発光マップ（*_emissive.png）も連番で書き出す" }),
    specular: p.bool({ default: false, animatable: false, doc: "true にすると各フレームの HD-2D スペキュラマップ（*_specular.png）も連番で書き出す" }),
  },
  example: { in: "lined", digits: 2, startIndex: 0, scale: 1 },
  execute(ctx) {
    return ctx.requireInput("in").clone();
  },
});
