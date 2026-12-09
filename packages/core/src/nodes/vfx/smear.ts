import type { Rgba } from "../../graph/types";
import { BAYER_4X4, FLAG_SHADOW, PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "vfx.smear",
  summary:
    "攻撃・ダッシュ時の高速モーションスミア（軌道引き伸ばし）を生成する。mode=arc で支点回りの本格アクション斬撃スミア、mode=linear で直線ダッシュスミアを半透明ゼロのドット絵規律で描ける",
  inputs: {
    in: { doc: "スミアを発生させる入力画像（武器・キャラ等）" },
  },
  params: {
    mode: p.enum({
      default: "arc",
      options: ["arc", "linear"],
      doc: "arc=pivot 中心の円弧斬撃スミア / linear=dir 方向への直線ダッシュスミア",
    }),
    dir: p.vec2({ default: [-7, 0], doc: "mode=linear 時のスミア尾部の方向と長さ [dx, dy]（px）" }),
    pivot: p.vec2({ default: [12, 14], doc: "mode=arc 時の回転中心座標 [x, y]（px）" }),
    angle: p.number({
      default: -70,
      min: -240,
      max: 240,
      hardMin: -360,
      hardMax: 360,
      doc: "mode=arc 時のスミア尾部の掃引角（度。負で反時計回り、正で時計回り）",
    }),
    steps: p.int({
      default: 12,
      min: 2,
      max: 32,
      hardMin: 2,
      hardMax: 64,
      doc: "スミア軌道のサンプル分割数",
    }),
    ramp: p.ramp({
      doc: 'スミア尾部に割り当てるパレットランプ（例: "@slash"）。先頭側が明るく尾部側が暗く遷移する',
    }),
    color: p.color({ default: "", optional: true, doc: "ramp 未指定時のスミア尾部単色（省略時は元画素の色を使用）" }),
    ditherTail: p.bool({
      default: true,
      doc: "true にすると尾部先端を Bayer ディザで滑らかに消散させる（半透明ゼロ）",
    }),
    keepSource: p.bool({
      default: true,
      doc: "true にすると元の入力画像を最前面へ鮮明に重ねる",
    }),
    cleanOrphans: p.bool({
      default: true,
      doc: "true にするとディザ尾部端の孤立 1px ドットを自動除去する",
    }),
  },
  example: {
    in: "sword",
    mode: "arc",
    pivot: [12, 16],
    angle: -75,
    ramp: "@slash",
    ditherTail: true,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const out = new PixelBuffer(w, h);

    const mode = ctx.enumVal("mode") as "arc" | "linear";
    const [dirX, dirY] = ctx.vec2("dir");
    const [pivX, pivY] = ctx.vec2("pivot");
    const angleDeg = ctx.number("angle");
    const steps = ctx.int("steps");
    const rampVal = ctx.ramp("ramp");
    const tintColor = ctx.color("color");
    const ditherTail = ctx.bool("ditherTail");
    const keepSource = ctx.bool("keepSource");
    const cleanOrphans = ctx.bool("cleanOrphans");

    const active =
      mode === "linear" ? Math.hypot(dirX, dirY) >= 0.5 : Math.abs(angleDeg) >= 1.0;

    if (!active) {
      return keepSource ? src.clone() : out;
    }

    const smearMask = new Uint8Array(w * h);

    // 尾部（step = steps）から先頭側（step = 1）へ順に描画して先頭側を上書き優先にする
    for (let s = steps; s >= 1; s--) {
      const u = s / steps; // 1 = 尾部端, 0 = 元画像直近
      const rad = ((angleDeg * u) * Math.PI) / 180;
      const cosA = Math.cos(rad);
      const sinA = Math.sin(rad);
      const offX = dirX * u;
      const offY = dirY * u;
      const tone = Math.max(0, Math.min(1, 1 - u * 0.92));

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const sIdx = y * w + x;
          const sp = sIdx * 4;
          const a = src.rgba[sp + 3]!;
          if (a === 0 || (src.flags[sIdx]! & FLAG_SHADOW) !== 0) continue;

          let dx: number;
          let dy: number;
          if (mode === "linear") {
            dx = Math.round(x + offX);
            dy = Math.round(y + offY);
          } else {
            const rx = x - pivX;
            const ry = y - pivY;
            dx = Math.round(pivX + rx * cosA - ry * sinA);
            dy = Math.round(pivY + rx * sinA + ry * cosA);
          }
          if (dx < 0 || dx >= w || dy < 0 || dy >= h) continue;

          if (ditherTail && u > 0.48) {
            const fade = 1 - (u - 0.48) / 0.58;
            const thresh = BAYER_4X4[((dy & 3) << 2) | (dx & 3)]!;
            if (fade <= thresh) continue;
          }

          let col: Rgba;
          if (rampVal.ramp && rampVal.ramp.colors.length > 0) {
            col = pickRampTone(rampVal.ramp.colors, tone);
          } else if (tintColor && tintColor[3] > 0) {
            col = tintColor;
          } else {
            col = [src.rgba[sp]!, src.rgba[sp + 1]!, src.rgba[sp + 2]!, 255];
          }

          const dIdx = dy * w + dx;
          const dp = dIdx * 4;
          out.rgba[dp] = col[0];
          out.rgba[dp + 1] = col[1];
          out.rgba[dp + 2] = col[2];
          out.rgba[dp + 3] = 255;
          out.rampId[dIdx] = 0;
          out.heightMap[dIdx] = Math.max(40, Math.round(140 * (1 - u * 0.6)));
          out.layerId[dIdx] = 1;
          smearMask[dIdx] = 1;
        }
      }
    }

    if (keepSource) {
      for (let i = 0; i < w * h; i++) {
        const p4 = i * 4;
        const a = src.rgba[p4 + 3]!;
        if (a === 0) continue;
        out.rgba[p4] = src.rgba[p4]!;
        out.rgba[p4 + 1] = src.rgba[p4 + 1]!;
        out.rgba[p4 + 2] = src.rgba[p4 + 2]!;
        out.rgba[p4 + 3] = a;
        out.rampId[i] = src.rampId[i]!;
        out.heightMap[i] = src.heightMap[i]!;
        out.layerId[i] = src.layerId[i]!;
        out.flags[i] = src.flags[i]!;
        out.emissiveMap[i] = src.emissiveMap[i]!;
        out.specularMap[i] = src.specularMap[i]!;
        smearMask[i] = 0;
      }
    }

    if (cleanOrphans) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (smearMask[idx] !== 1) continue;
          let nb = 0;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              if (ox === 0 && oy === 0) continue;
              const nx = x + ox;
              const ny = y + oy;
              if (nx >= 0 && nx < w && ny >= 0 && ny < h && out.rgba[(ny * w + nx) * 4 + 3]! > 0) nb++;
            }
          }
          if (nb === 0) out.clearPixel(x, y);
        }
      }
    }

    return out;
  },
});
