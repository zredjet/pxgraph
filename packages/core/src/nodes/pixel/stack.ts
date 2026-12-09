// Phase 14: `pixel.stack` — Sprite Stacking スライスシート生成＆擬似 3D 積層プレビュー。
// `draw.voxel` と同じ 3D 形状定義を水平スライス群へ展開し、
// mode="slices" では @pxgraph/runtime `PxSpriteStack` 直結のスライスシートを、
// mode="preview" では整数回転＋縦積み積層による Sprite Stacking ピクセルアートを描画する。

import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";
import { pointInsidePreparedShape, prepareVoxelShapes } from "../draw/voxel";

const DEG2RAD = Math.PI / 180;

export default defineNode({
  type: "pixel.stack",
  summary: "3D 形状を水平スライス展開（Sprite Stacking スライスシート出力 / 積層 3D 回転プレビュー）。",
  inputs: {},
  params: {
    voxels: p.voxelShapes({
      default: [{ kind: "box", pos: [0, 0, 0], size: [12, 8, 12], ramp: "@base" }],
      doc: "スライス対象の 3D プリミティブ配列（draw.voxel と同一形式）。",
    }),
    mode: p.enum({ default: "preview", options: ["preview", "slices"] as const, doc: "preview: 積層3D回転表示、slices: PxSpriteStack用水平スライスシート出力。" }),
    slices: p.int({ default: 12, min: 4, max: 32, hardMin: 2, hardMax: 64, animatable: false, doc: "高さ方向のスライス層数。" }),
    sliceSize: p.int({ default: 16, min: 8, max: 64, hardMin: 4, hardMax: 128, animatable: false, doc: "1 スライスあたりのサイズ（px）。" }),
    yMin: p.number({ default: -6, min: -64, max: 64, doc: "スライス開始 Y 座標（下端）。" }),
    yMax: p.number({ default: 6, min: -64, max: 64, doc: "スライス終了 Y 座標（上端）。" }),
    yaw: p.number({ default: 30, min: -720, max: 720, doc: "preview 時の水平回転角（度）。\"t * 360\" で連続回転。" }),
    layerStep: p.number({ default: 1.0, min: 0.5, max: 3.0, doc: "preview 時の 1 層ごとの縦積み上げ量（px）。" }),
    squashY: p.number({ default: 0.62, min: 0.35, max: 1.0, doc: "preview 時の俯瞰 Y 圧縮率（0.55〜0.75 が見下ろし最適）。" }),
    center: p.vec2({ default: [-1, -1], doc: "preview 時の底面中心 [cx, cy]（負値で自動中央配置）。" }),
    ramp: p.ramp({ default: "", doc: "形状側で ramp/color 省略時の既定ランプ。" }),
    color: p.color({ default: "#c0cbdc", optional: true, doc: "ランプ未指定時の既定色。" }),
  },
  example: {
    voxels: [
      { kind: "box", pos: [0, -2, 0], size: [14, 7, 10], ramp: "@wood" },
      { kind: "cylinder", pos: [0, 3, 0], size: [14, 5, 10], rot: [0, 0, 90], ramp: "@wood" },
    ],
    mode: "preview",
    slices: 12,
    sliceSize: 18,
    yaw: "t * 360",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);
    const shapes = ctx.voxelShapes("voxels");
    if (shapes.length === 0) return out;

    const prepared = prepareVoxelShapes(shapes);
    const mode = ctx.enumVal("mode") as "preview" | "slices";
    const slices = Math.max(2, ctx.int("slices"));
    const sliceSize = Math.max(4, ctx.int("sliceSize"));
    const yMin = ctx.number("yMin");
    const yMax = ctx.number("yMax");
    const yawRad = ctx.number("yaw") * DEG2RAD;
    const layerStep = Math.max(0.25, ctx.number("layerStep"));
    const squashY = Math.max(0.25, Math.min(1, ctx.number("squashY")));
    const cVec = ctx.vec2("center");
    const defaultRamp = ctx.ramp("ramp");
    const defaultColor = ctx.color("color") ?? ([192, 203, 220, 255] as const);

    const sampleLayerPoint = (
      wx: number,
      wy: number,
      wz: number,
      layerRatio: number,
    ): { color: Rgba; normal: readonly [number, number, number]; emissive: number; specular: number; layerTag: number } | null => {
      // CSG: subtract に含まれていたら空
      for (const prep of prepared) {
        if (prep.shape.subtract && pointInsidePreparedShape([wx, wy, wz], prep).inside) {
          return null;
        }
      }
      // 後ろに定義された加算形状を優先
      for (let i = prepared.length - 1; i >= 0; i--) {
        const prep = prepared[i]!;
        if (prep.shape.subtract) continue;
        const hit = pointInsidePreparedShape([wx, wy, wz], prep);
        if (!hit.inside) continue;
        const sh = prep.shape;
        const ramp = sh.ramp ?? defaultRamp.ramp;
        let col: Rgba;
        if (ramp && ramp.colors.length > 0) {
          // 上層ほど明るく、さらに左上光源方向を軽く加味してパレット内スナップ
          const ndotl = Math.max(0, Math.min(1, 0.38 + hit.normal[0] * -0.25 + hit.normal[1] * 0.35 + hit.normal[2] * 0.25));
          const shade = Math.max(0, Math.min(1, layerRatio * 0.52 + ndotl * 0.48));
          const idx = Math.max(0, Math.min(ramp.colors.length - 1, Math.round(shade * (ramp.colors.length - 1))));
          col = ramp.colors[idx]!;
        } else {
          col = sh.color ?? defaultColor;
        }
        return { color: col, normal: hit.normal, emissive: sh.emissive, specular: sh.specular, layerTag: prep.index + 1 };
      }
      return null;
    };

    if (mode === "slices") {
      // PxSpriteStack 用水平スライスシートをグリッド配置で書き出す（左→右、上→下、スライス 0 が底面）
      const cols = Math.max(1, Math.floor(w / sliceSize));
      const half = sliceSize * 0.5;
      for (let s = 0; s < slices; s++) {
        const colIdx = s % cols;
        const rowIdx = Math.floor(s / cols);
        const ox = colIdx * sliceSize;
        const oy = rowIdx * sliceSize;
        if (oy + sliceSize > h) break;
        const ratio = slices <= 1 ? 1 : s / (slices - 1);
        const wy = yMin + (yMax - yMin) * ratio;
        for (let sz = 0; sz < sliceSize; sz++) {
          const wz = sz + 0.5 - half;
          for (let sx = 0; sx < sliceSize; sx++) {
            const wx = sx + 0.5 - half;
            const res = sampleLayerPoint(wx, wy, wz, ratio);
            if (!res) continue;
            const px = ox + sx;
            const py = oy + sz;
            out.setPixel(px, py, res.color, 0, Math.round(64 + ratio * 180), res.layerTag);
            const pIdx = py * w + px;
            if (res.emissive > 0) out.emissiveMap[pIdx] = res.emissive;
            if (res.specular > 0) out.specularMap[pIdx] = res.specular;
          }
        }
      }
      out.cellSize = sliceSize;
      return out;
    }

    // mode === "preview": 下層から上層へ整数回転投影で積み上げる正統派 Sprite Stacking
    const cx = cVec[0] < 0 ? w * 0.5 : cVec[0];
    const baseCy = cVec[1] < 0 ? h * 0.5 + ((slices - 1) * layerStep) * 0.48 : cVec[1];
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const half = sliceSize * 0.5;

    for (let s = 0; s < slices; s++) {
      const ratio = slices <= 1 ? 1 : s / (slices - 1);
      const wy = yMin + (yMax - yMin) * ratio;
      const layerY = baseCy - s * layerStep;
      const heightVal = Math.round(72 + ratio * 176);

      // 逆写像（各画面ピクセルから回転済みスライス平面をサンプリングするため穴あきゼロ！）
      const yStart = Math.max(0, Math.floor(layerY - half * squashY - 2));
      const yEnd = Math.min(h - 1, Math.ceil(layerY + half * squashY + 2));
      const xStart = Math.max(0, Math.floor(cx - half * 1.45 - 2));
      const xEnd = Math.min(w - 1, Math.ceil(cx + half * 1.45 + 2));

      for (let py = yStart; py <= yEnd; py++) {
        const dz = (py + 0.5 - layerY) / squashY;
        for (let px = xStart; px <= xEnd; px++) {
          const dx = px + 0.5 - cx;
          // 逆回転でスライスローカル (wx, wz) へ変換
          const wx = dx * cosY + dz * sinY;
          const wz = -dx * sinY + dz * cosY;
          if (Math.abs(wx) > half || Math.abs(wz) > half) continue;
          const res = sampleLayerPoint(wx, wy, wz, ratio);
          if (!res) continue;
          out.setPixel(px, py, res.color, 0, heightVal, res.layerTag);
          // 回転後法線をビュー空間へ合わせて記録
          const rnx = res.normal[0] * cosY - res.normal[2] * sinY;
          const rnz = res.normal[0] * sinY + res.normal[2] * cosY;
          out.setNormalOverride(px, py, rnx, res.normal[1], Math.max(0.25, rnz * 0.6 + 0.4));
          const pIdx = py * w + px;
          if (res.emissive > 0) out.emissiveMap[pIdx] = res.emissive;
          if (res.specular > 0) out.specularMap[pIdx] = res.specular;
        }
      }
    }

    return out;
  },
});
