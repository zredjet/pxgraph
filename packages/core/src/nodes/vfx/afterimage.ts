import type { Rgba } from "../../graph/types";
import { BAYER_4X4, FLAG_SHADOW, PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "vfx.afterimage",
  temporal: true,
  summary:
    "過去フレーム（frame - 1, frame - 2...）からマルチフレーム残像を生成して現在フレームの背後に重ねる。ループアニメでは先頭フレームも末尾フレームから滑らかに残像がつながる",
  inputs: {
    in: { doc: "残像を引く入力アニメーション" },
  },
  params: {
    count: p.int({
      default: 2,
      min: 1,
      max: 6,
      hardMin: 1,
      hardMax: 12,
      animatable: false,
      doc: "何枚分の残像を背後に引くか",
    }),
    step: p.int({
      default: 1,
      min: 1,
      max: 4,
      hardMin: 1,
      hardMax: 8,
      animatable: false,
      doc: "何フレームおきに過去フレームをサンプリングするか",
    }),
    offsetPerStep: p.vec2({
      default: [0, 0],
      doc: "残像 1 枚ごとの追加ずらし量 [dx, dy]（例: [-4, 0] でその場走りアニメにも高速ダッシュ残像が付く）",
    }),
    ramp: p.ramp({
      doc: '残像を塗り替えるパレットランプ（例: "@ghost"）。新しい残像ほど明るく、古い残像ほど暗く塗る',
    }),
    color: p.color({
      default: "#5fcde4",
      optional: true,
      doc: "ramp 未指定時の残像色（空文字にすると元フレームの色をそのまま使う）",
    }),
    mode: p.enum({
      default: "dither",
      options: ["dither", "solid", "alpha"],
      doc: "dither=完全不透明のディザ減衰（推奨・半透明ゼロ）/ solid=ベタ塗り段差 / alpha=半透明フェード（allowSemiAlpha向け）",
    }),
    wrapLoop: p.enum({
      default: "auto",
      options: ["auto", "true", "false"],
      doc: "先頭フレームより前を末尾フレームから折り返すか（auto は canvas.loop に追従）",
    }),
    cleanOrphans: p.bool({
      default: true,
      doc: "true にすると mode=dither 残像の孤立 1px ドットを自動整理する",
    }),
  },
  example: {
    in: "knight",
    count: 2,
    offsetPerStep: [-4, 0],
    ramp: "@ghost",
    mode: "dither",
  },
  execute(ctx) {
    const cur = ctx.requireInput("in");
    const w = cur.width;
    const h = cur.height;
    const out = new PixelBuffer(w, h);

    const count = ctx.int("count");
    const step = ctx.int("step");
    const [offX, offY] = ctx.vec2("offsetPerStep");
    const rampVal = ctx.ramp("ramp");
    const tintColor = ctx.color("color");
    const mode = ctx.enumVal("mode") as "dither" | "solid" | "alpha";
    const wrapMode = ctx.enumVal("wrapLoop");
    const wrap = wrapMode === "auto" ? ctx.canvas.loop : wrapMode === "true";
    const cleanOrphans = ctx.bool("cleanOrphans");

    const ghostMask = new Uint8Array(w * h);

    // 古い残像（k = count）から新しい残像（k = 1）へ順に描画
    for (let k = count; k >= 1; k--) {
      const prev = ctx.inputAtFrame("in", -k * step, wrap);
      if (!prev) continue;
      const dx = Math.round(offX * k);
      const dy = Math.round(offY * k);
      const freshness = 1 - (k - 1) / Math.max(1, count); // 1=直前残像, 小さいほど古い
      // 残像は主役より一段落ち着いた中明度帯（0.10..0.55）へ割り当て、白飛びで主役を食わないようにする
      const tone = Math.max(0, Math.min(1, 0.1 + freshness * 0.45));

      for (let y = 0; y < h; y++) {
        const dstY = y + dy;
        if (dstY < 0 || dstY >= h) continue;
        for (let x = 0; x < w; x++) {
          const dstX = x + dx;
          if (dstX < 0 || dstX >= w) continue;
          const sIdx = y * w + x;
          const sp = sIdx * 4;
          const sa = prev.rgba[sp + 3]!;
          if (sa === 0 || (prev.flags[sIdx]! & FLAG_SHADOW) !== 0) continue;

          if (mode === "dither") {
            const density = 0.22 + freshness * 0.34;
            const thresh = BAYER_4X4[((dstY & 3) << 2) | (dstX & 3)]!;
            if (density <= thresh) continue;
          }

          let col: Rgba;
          if (rampVal.ramp && rampVal.ramp.colors.length > 0) {
            col = pickRampTone(rampVal.ramp.colors, tone);
          } else if (tintColor && tintColor[3] > 0) {
            const mult = 0.55 + freshness * 0.45;
            col = [
              Math.round(tintColor[0] * mult),
              Math.round(tintColor[1] * mult),
              Math.round(tintColor[2] * mult),
              255,
            ];
          } else {
            col = [prev.rgba[sp]!, prev.rgba[sp + 1]!, prev.rgba[sp + 2]!, 255];
          }

          const dIdx = dstY * w + dstX;
          const dp = dIdx * 4;
          const alpha = mode === "alpha" ? Math.max(32, Math.round((0.25 + freshness * 0.45) * 255)) : 255;
          out.rgba[dp] = col[0];
          out.rgba[dp + 1] = col[1];
          out.rgba[dp + 2] = col[2];
          out.rgba[dp + 3] = alpha;
          out.rampId[dIdx] = 0;
          out.heightMap[dIdx] = Math.max(24, Math.round(90 * freshness));
          out.layerId[dIdx] = 1;
          ghostMask[dIdx] = 1;
        }
      }
    }

    // 現在フレームを最前面へ鮮明に合成
    for (let i = 0; i < w * h; i++) {
      const p4 = i * 4;
      const a = cur.rgba[p4 + 3]!;
      if (a === 0) continue;
      const da = out.rgba[p4 + 3]!;
      if (a === 255 || da === 0) {
        out.rgba[p4] = cur.rgba[p4]!;
        out.rgba[p4 + 1] = cur.rgba[p4 + 1]!;
        out.rgba[p4 + 2] = cur.rgba[p4 + 2]!;
        out.rgba[p4 + 3] = a;
        out.rampId[i] = cur.rampId[i]!;
        out.heightMap[i] = cur.heightMap[i]!;
        out.layerId[i] = cur.layerId[i]!;
        out.flags[i] = cur.flags[i]!;
        out.emissiveMap[i] = cur.emissiveMap[i]!;
        out.specularMap[i] = cur.specularMap[i]!;
        ghostMask[i] = 0;
      } else {
        const fa = a / 255;
        const ba = da / 255;
        const outA = fa + ba * (1 - fa);
        if (outA > 0) {
          out.rgba[p4] = Math.round((cur.rgba[p4]! * fa + out.rgba[p4]! * ba * (1 - fa)) / outA);
          out.rgba[p4 + 1] = Math.round((cur.rgba[p4 + 1]! * fa + out.rgba[p4 + 1]! * ba * (1 - fa)) / outA);
          out.rgba[p4 + 2] = Math.round((cur.rgba[p4 + 2]! * fa + out.rgba[p4 + 2]! * ba * (1 - fa)) / outA);
          out.rgba[p4 + 3] = Math.round(outA * 255);
        }
      }
    }

    if (cleanOrphans && mode === "dither") {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (ghostMask[idx] !== 1) continue;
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
