// Phase 11: pixel.castShadow — 高さマップ連動の 2D レイキャスト投影影 & セルフシャドウ。
// 夕暮れの長い斜光影や、建物の屋根・大樹・岩の凹凸に落ちる正確な方向付き投影影を純粋 CPU 整数グリッドで生成する。

import { colorDistSq } from "../../graph/color";
import { posMod } from "../../graph/hash";
import { BAYER_4X4, FLAG_SHADOW, PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

function findClosestRampIdx(colors: readonly (readonly [number, number, number, number])[], r: number, g: number, b: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < colors.length; i++) {
    const c = colors[i]!;
    const d = colorDistSq([r, g, b, 255], [c[0], c[1], c[2], 255]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export default defineNode({
  type: "pixel.castShadow",
  summary:
    "光源方向と高さマップから、地面へ斜めに伸びる実シルエット投影影（ground）および凹凸間のレイキャスト自己影（self）を描く。夕暮れの長い影や建築・樹木の立体的な落ち影を整数グリッドで再現する",
  inputs: {
    in: { doc: "投影影を付ける入力画像" },
  },
  params: {
    mode: p.enum({
      default: "ground",
      options: ["ground", "self", "both"] as const,
      doc: "ground=地面への斜光シルエット投影影 / self=高さマップのレイキャスト自己影 / both=両方同時",
    }),
    light: p.vec2({
      default: [-1, -1],
      doc: "光源方向ベクトル [lx, ly]（例: [-1, -1] は左上からの光 → 右下へ影が伸びる）",
    }),
    elevation: p.number({
      default: 0.9,
      min: 0.25,
      max: 2.5,
      hardMin: 0.15,
      hardMax: 4,
      doc: "光源の仰角係数（小さいほど夕暮れのように影が長く伸びる）",
    }),
    squashY: p.number({
      default: 0.42,
      min: 0.1,
      max: 1.0,
      hardMin: 0.05,
      hardMax: 1.5,
      doc: "ground モード時、地面投影影の縦圧縮比（2.5D 見下ろしパース）",
    }),
    groundY: p.int({
      default: -1,
      doc: "接地ライン Y 座標（px）。-1 のときは不透明画素の最下端を自動検出する",
    }),
    color: p.color({
      default: "#08061480",
      doc: "地面投影影の色（半透明色でも dither 併用不透明色でも可）",
    }),
    dither: p.enum({
      default: "none",
      options: ["none", "checker", "bayer4"] as const,
      doc: "地面投影影のディザパターン（checker / bayer4 なら完全不透明 1bit 透過影になる）",
    }),
    selfRaySteps: p.int({
      default: 8,
      min: 2,
      max: 24,
      hardMin: 1,
      hardMax: 48,
      doc: "self / both モード時の高さマップレイマーチ探索距離（px）",
    }),
    selfDarken: p.number({
      default: 0.35,
      min: 0.1,
      max: 0.8,
      hardMin: 0.05,
      hardMax: 1,
      doc: "self / both モード時、自己影領域を暗くする強さ（ランプ画素は 1 段下へスナップ）",
    }),
  },
  example: {
    in: "lined",
    mode: "both",
    light: [-1, -0.7],
    elevation: 0.85,
    squashY: 0.4,
    color: "#08061480",
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const out = new PixelBuffer(w, h);

    const mode = ctx.enumVal("mode") as "ground" | "self" | "both";
    const [lxRaw, lyRaw] = ctx.vec2("light");
    const lLen = Math.hypot(lxRaw, lyRaw) || 1;
    const lx = lxRaw / lLen;
    const ly = lyRaw / lLen;
    // 影が伸びる方向（光源の反対側）
    const sxDir = -lx;
    const syDir = -ly;
    const elevation = ctx.number("elevation");
    const squashY = ctx.number("squashY");
    const groundYParam = ctx.int("groundY");
    const shadowCol = ctx.color("color") ?? ([8, 6, 20, 128] as const);
    const dither = ctx.enumVal("dither") as "none" | "checker" | "bayer4";
    const selfRaySteps = ctx.int("selfRaySteps");
    const selfDarken = ctx.number("selfDarken");

    // 最下端（接地 Y）自動検出
    let autoGroundY = -1;
    for (let y = h - 1; y >= 0 && autoGroundY < 0; y--) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (src.rgba[idx * 4 + 3]! > 0 && (src.flags[idx]! & FLAG_SHADOW) === 0) {
          autoGroundY = y;
          break;
        }
      }
    }
    const groundY = groundYParam >= 0 ? groundYParam : autoGroundY >= 0 ? autoGroundY : Math.round(ctx.canvas.anchor[1]);

    // 1. ground / both: 接地ライン基準の斜光シルエット投影影を背後に描く
    if (mode === "ground" || mode === "both") {
      const lengthScale = 1 / Math.max(0.2, elevation);
      const shadowMask = new Uint8Array(w * h);

      for (let y = 0; y < h; y++) {
        if (y > groundY) continue;
        const heightAboveGround = groundY - y;
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (src.rgba[idx * 4 + 3]! < 128 || (src.flags[idx]! & FLAG_SHADOW) !== 0) continue;
          const px = Math.round(x + sxDir * heightAboveGround * lengthScale * 0.68);
          const py = Math.round(groundY + syDir * heightAboveGround * lengthScale * squashY * 0.55);
          if (px >= 0 && px < w && py >= 0 && py < h) {
            shadowMask[py * w + px] = 1;
          }
        }
      }

      // 投影で生じた 1px の隙間を水平/垂直補間して滑らかな影シルエットにする
      const filled = new Uint8Array(shadowMask);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          if (shadowMask[idx] === 1) continue;
          const lr = shadowMask[idx - 1] === 1 && shadowMask[idx + 1] === 1;
          const tb = shadowMask[idx - w] === 1 && shadowMask[idx + w] === 1;
          if (lr || tb) filled[idx] = 1;
        }
      }

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (filled[y * w + x] !== 1) continue;
          if (dither === "checker" && posMod(x + y, 2) !== 0) continue;
          if (dither === "bayer4" && BAYER_4X4[(y & 3) * 4 + (x & 3)]! >= 0.56) continue;
          const col =
            dither === "none" ? shadowCol : ([shadowCol[0], shadowCol[1], shadowCol[2], 255] as const);
          out.setPixel(x, y, col, 0, 8, 0, false, FLAG_SHADOW);
        }
      }
    }

    // 2. 元画像を載せつつ、self / both のときは高さマップレイマーチで自己影を適用
    const doSelf = mode === "self" || mode === "both";
    const slopePerPx = Math.max(4, elevation * 22);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        const a = src.rgba[p4 + 3]!;
        if (a === 0) continue;

        let r = src.rgba[p4]!;
        let g = src.rgba[p4 + 1]!;
        let b = src.rgba[p4 + 2]!;
        const flags = src.flags[idx]!;
        const rid = src.rampId[idx]!;
        const hv = src.heightMap[idx]!;
        const em = src.emissiveMap[idx]!;
        const sp = src.specularMap[idx]!;

        if (doSelf && a === 255 && (flags & FLAG_SHADOW) === 0 && rid > 0 && em === 0) {
          let occluded = false;
          for (let step = 1; step <= selfRaySteps; step++) {
            const rx = Math.round(x + lx * step);
            const ry = Math.round(y + ly * step);
            if (rx < 0 || rx >= w || ry < 0 || ry >= h) break;
            const rIdx = ry * w + rx;
            if (src.rgba[rIdx * 4 + 3]! < 128 || (src.flags[rIdx]! & FLAG_SHADOW) !== 0) continue;
            const rh = src.heightMap[rIdx]!;
            if (rh > hv + slopePerPx * step) {
              occluded = true;
              break;
            }
          }
          if (occluded) {
            const ramp = rid > 0 ? ctx.evalCtx.palette.rampsById[rid] : undefined;
            if (ramp && ramp.colors.length >= 2) {
              const curIdx = findClosestRampIdx(ramp.colors, r, g, b);
              const nextIdx = Math.max(0, curIdx - 1);
              const nextCol = ramp.colors[nextIdx]!;
              r = nextCol[0];
              g = nextCol[1];
              b = nextCol[2];
            } else {
              const k = 1 - selfDarken;
              r = Math.round(r * k);
              g = Math.round(g * k);
              b = Math.round(b * k);
            }
          }
        }

        if (a === 255 || out.rgba[p4 + 3]! === 0) {
          out.rgba[p4] = r;
          out.rgba[p4 + 1] = g;
          out.rgba[p4 + 2] = b;
          out.rgba[p4 + 3] = a;
          out.rampId[idx] = rid;
          out.heightMap[idx] = hv;
          out.layerId[idx] = src.layerId[idx]!;
          out.flags[idx] = flags;
          out.emissiveMap[idx] = em;
          out.specularMap[idx] = sp;
          out.copySurfaceMetaFrom(src, idx, idx);
        } else {
          const fa = a / 255;
          const ba = out.rgba[p4 + 3]! / 255;
          const outA = fa + ba * (1 - fa);
          out.rgba[p4] = Math.round((r * fa + out.rgba[p4]! * ba * (1 - fa)) / outA);
          out.rgba[p4 + 1] = Math.round((g * fa + out.rgba[p4 + 1]! * ba * (1 - fa)) / outA);
          out.rgba[p4 + 2] = Math.round((b * fa + out.rgba[p4 + 2]! * ba * (1 - fa)) / outA);
          out.rgba[p4 + 3] = Math.round(outA * 255);
          out.flags[idx] = flags;
          out.emissiveMap[idx] = em;
          out.specularMap[idx] = sp;
          out.copySurfaceMetaFrom(src, idx, idx);
        }
      }
    }

    out.copyPartNamesFrom(src);
    return out;
  },
});
