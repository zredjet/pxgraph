// Phase 27: draw.flora（102 番目ノード）— 草むら・野花・発光キノコ群生・シダ・水辺ガマ＆葦・海底サンゴジェネレータ。
// 孤立 1px ゼロの面クラスター造形・根元固定の完全シームレス風揺れループ・解析 3D 法線 normalOverride・HD-2D 自発光 emissiveMap 完備。

import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const FLORA_STYLES = ["grass", "flowers", "mushrooms", "fern", "reeds", "coral"] as const;
export type FloraStyle = (typeof FLORA_STYLES)[number];

const TAU = Math.PI * 2;

const DEFAULT_BODY_RAMPS: Record<FloraStyle, readonly Rgba[]> = {
  grass: [
    [22, 62, 46, 255],
    [46, 118, 66, 255],
    [92, 178, 86, 255],
    [164, 224, 120, 255],
  ],
  flowers: [
    [24, 66, 48, 255],
    [48, 122, 68, 255],
    [94, 176, 88, 255],
    [154, 218, 118, 255],
  ],
  mushrooms: [
    [68, 70, 96, 255],
    [122, 130, 158, 255],
    [186, 198, 222, 255],
    [234, 242, 252, 255],
  ],
  fern: [
    [18, 56, 44, 255],
    [38, 108, 64, 255],
    [76, 166, 86, 255],
    [138, 216, 116, 255],
  ],
  reeds: [
    [28, 66, 44, 255],
    [56, 118, 62, 255],
    [104, 168, 82, 255],
    [166, 208, 112, 255],
  ],
  coral: [
    [118, 28, 66, 255],
    [186, 52, 92, 255],
    [236, 104, 118, 255],
    [255, 178, 158, 255],
  ],
};

const DEFAULT_ACCENT_RAMPS: Record<FloraStyle, readonly Rgba[]> = {
  grass: [
    [72, 148, 72, 255],
    [134, 204, 98, 255],
    [206, 242, 142, 255],
  ],
  flowers: [
    [146, 38, 88, 255],
    [224, 78, 134, 255],
    [255, 154, 192, 255],
    [255, 226, 238, 255],
  ],
  mushrooms: [
    [32, 96, 168, 255],
    [48, 178, 232, 255],
    [114, 238, 255, 255],
    [224, 255, 255, 255],
  ],
  fern: [
    [56, 138, 74, 255],
    [112, 196, 98, 255],
    [184, 238, 138, 255],
  ],
  reeds: [
    [66, 36, 24, 255],
    [114, 62, 36, 255],
    [164, 96, 54, 255],
    [212, 148, 92, 255],
  ],
  coral: [
    [164, 48, 128, 255],
    [232, 96, 172, 255],
    [255, 178, 214, 255],
    [255, 236, 246, 255],
  ],
};

const DEFAULT_SPOT_COLORS: Record<FloraStyle, Rgba> = {
  grass: [216, 248, 156, 255],
  flowers: [255, 232, 108, 255],
  mushrooms: [236, 255, 255, 255],
  fern: [188, 242, 146, 255],
  reeds: [224, 184, 118, 255],
  coral: [255, 244, 178, 255],
};

function encodeNormalByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
}

export default defineNode({
  type: "draw.flora",
  summary:
    "草むら（grass）・野花クラスター（flowers）・幻想発光キノコ群生（mushrooms）・広がるシダ葉（fern）・水辺のガマ＆葦（reeds）・海底サンゴ礁（coral）を、孤立 1px ゼロ・完全ループ風揺れ・解析 3D 法線（normalOverride）・HD-2D 自発光（emissiveMap）付きで描く生態系ボタニカル生成ノード。",
  inputs: {
    in: { optional: true, doc: "任意の下地（省略時は透明キャンバスへ植物クラスターのみ描く）" },
  },
  params: {
    style: p.enum({
      default: "mushrooms",
      options: FLORA_STYLES,
      doc: "植物・生態系スタイル（grass / flowers / mushrooms / fern / reeds / coral）。",
    }),
    x: p.int({ default: 0, min: 0, max: 512, hardMin: -64, hardMax: 1024, doc: "配置領域の左上 X（px）。" }),
    y: p.int({ default: 0, min: 0, max: 512, hardMin: -64, hardMax: 1024, doc: "配置領域の左上 Y（px）。" }),
    w: p.int({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "配置領域の幅（負値でキャンバス全幅）。" }),
    h: p.int({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "配置領域の高さ（負値でキャンバス全高）。" }),
    ramp: p.ramp({ default: "", doc: "茎・草葉・サンゴ幹の主パレットランプ。" }),
    accentRamp: p.ramp({ default: "", doc: "花弁・キノコ傘・ガマ穂・サンゴ先端の強調ランプ。" }),
    spotColor: p.color({ default: "", optional: true, doc: "キノコ発光斑点・花芯・サンゴポリプの明示色（pixel.shade 保護）。" }),
    count: p.int({ default: 5, min: 1, max: 24, hardMin: 1, hardMax: 48, doc: "主役のキノコ・花・シダ葉・葦・サンゴ枝の本数。" }),
    density: p.number({ default: 0.78, min: 0.2, max: 1.0, hardMin: 0.1, hardMax: 1.0, doc: "葉・草塊・小葉の密度（0..1）。" }),
    swayAmp: p.number({ default: 1.4, min: 0, max: 6, hardMin: 0, hardMax: 16, doc: "根元固定の周期風揺れ・水流揺れ振幅（px）。" }),
    swayCycles: p.int({ default: 1, min: 1, max: 4, hardMin: 1, hardMax: 8, doc: "1 ループ内の整数揺れ周期数。" }),
    emissive: p.int({ default: 0, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "HD-2D 自発光強度（mushrooms 傘＆斑点・flowers 花芯・coral 先端へ自動付与）。" }),
    height: p.int({ default: 196, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "植物クラスターの基準高さマップ値。" }),
    writeNormal: p.bool({ default: true, doc: "傘ドーム・葉面・サンゴ枝の解析 3D 法線を normalOverride へ書き出す。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "配置・高さ・曲がり具合の決定論シード。" }),
  },
  example: {
    style: "mushrooms",
    count: 5,
    swayAmp: 1.2,
    emissive: 220,
    seed: 3,
  },
  execute(ctx) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const src = ctx.input("in");
    const out = src ? src.clone() : new PixelBuffer(cw, ch);

    const style = ctx.enumVal("style") as FloraStyle;
    const x0 = Math.max(0, ctx.int("x"));
    const y0 = Math.max(0, ctx.int("y"));
    const rw = ctx.int("w") < 0 ? cw - x0 : Math.min(cw - x0, ctx.int("w"));
    const rh = ctx.int("h") < 0 ? ch - y0 : Math.min(ch - y0, ctx.int("h"));
    if (rw <= 2 || rh <= 2) return out;

    const bodyRes = ctx.ramp("ramp");
    const bodyRamp: readonly Rgba[] =
      bodyRes.ramp && bodyRes.ramp.colors.length >= 2 ? bodyRes.ramp.colors : DEFAULT_BODY_RAMPS[style];
    const bodyRId = bodyRes.rampId;

    const accRes = ctx.ramp("accentRamp");
    const accRamp: readonly Rgba[] =
      accRes.ramp && accRes.ramp.colors.length >= 2 ? accRes.ramp.colors : DEFAULT_ACCENT_RAMPS[style];
    const accRId = accRes.rampId;

    const spotCol: Rgba = ctx.color("spotColor") ?? DEFAULT_SPOT_COLORS[style];
    const count = Math.max(1, ctx.int("count"));
    const density = Math.max(0.1, Math.min(1, ctx.number("density")));
    const swayAmp = Math.max(0, ctx.number("swayAmp"));
    const swayCycles = Math.max(1, ctx.int("swayCycles"));
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const baseH = ctx.int("height");
    const writeNormal = ctx.bool("writeNormal");
    const seed = ctx.int("seed");

    const dstNorm = writeNormal ? out.ensureNormalOverride() : null;
    const depthBuf = new Float32Array(cw * ch).fill(-1e6);
    const phase = ctx.evalCtx.t * swayCycles * TAU;
    const baseY = y0 + rh - 2;

    const plotPx = (
      px: number,
      py: number,
      z: number,
      col: Rgba,
      rId: number,
      nx: number,
      ny: number,
      nz: number,
      hVal: number,
      emVal = 0,
      specVal = 36,
      layerId = 5,
    ): void => {
      const ix = Math.round(px);
      const iy = Math.round(py);
      if (ix < 0 || ix >= cw || iy < 0 || iy >= ch) return;
      const idx = iy * cw + ix;
      if (z < depthBuf[idx]!) return;
      depthBuf[idx] = z;
      out.setPixel(ix, iy, [col[0], col[1], col[2], 255], rId, Math.max(1, Math.min(255, Math.round(hVal))), layerId);
      if (specVal > 0) out.specularMap[idx] = Math.max(out.specularMap[idx]!, specVal);
      if (emVal > 0) out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, Math.min(255, Math.round(emVal)));
      if (dstNorm) {
        const dp = idx * 4;
        dstNorm[dp] = encodeNormalByte(nx);
        dstNorm[dp + 1] = encodeNormalByte(ny);
        dstNorm[dp + 2] = encodeNormalByte(nz);
        dstNorm[dp + 3] = 255;
      }
    };

    const shadeFromRamp = (ramp: readonly Rgba[], nx: number, ny: number, nz: number, bias = 0): Rgba => {
      const ndl = Math.max(0, nx * -0.58 + ny * -0.7 + nz * 0.42);
      const t = Math.max(0, Math.min(1, 0.16 + ndl * 0.78 + bias));
      return ramp[Math.max(0, Math.min(ramp.length - 1, Math.round(t * (ramp.length - 1))))]!;
    };

    // 太さ付き滑らか曲線ブラシ（孤立 1px ゼロ保証）
    const drawCurvedStem = (
      sx: number,
      sy: number,
      ex: number,
      ey: number,
      ctrlX: number,
      ctrlY: number,
      rStart: number,
      rEnd: number,
      z: number,
      ramp: readonly Rgba[],
      rId: number,
      emVal = 0,
      toneBias = 0,
    ): void => {
      const steps = Math.max(8, Math.ceil(Math.hypot(ex - sx, ey - sy) * 2.2));
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const iu = 1 - u;
        const cx = iu * iu * sx + 2 * iu * u * ctrlX + u * u * ex;
        const cy = iu * iu * sy + 2 * iu * u * ctrlY + u * u * ey;
        const rad = Math.max(0.6, rStart + (rEnd - rStart) * u);
        const minX = Math.floor(cx - rad - 0.5);
        const maxX = Math.ceil(cx + rad + 0.5);
        const minY = Math.floor(cy - rad - 0.5);
        const maxY = Math.ceil(cy + rad + 0.5);
        for (let py = minY; py <= maxY; py++) {
          for (let px = minX; px <= maxX; px++) {
            const dx = px - cx;
            const dy = py - cy;
            if (dx * dx + dy * dy <= rad * rad + 0.12) {
              const nx = Math.max(-0.85, Math.min(0.85, dx / Math.max(0.8, rad) * 0.75));
              const ny = Math.max(-0.85, Math.min(0.85, -0.35 + (dy / Math.max(0.8, rad)) * 0.35));
              const nz = Math.sqrt(Math.max(0.25, 1 - nx * nx - ny * ny));
              const col = shadeFromRamp(ramp, nx, ny, nz, toneBias + u * 0.18);
              plotPx(px, py, z + u * 0.1, col, rId, nx, ny, nz, baseH - 12 + u * 16, emVal, 38);
            }
          }
        }
      }
    };

    // 楕円球塊ブラシ（草塊土台・花弁・キノコ傘・サンゴ節）
    const drawDomeBlob = (
      cx: number,
      cy: number,
      rx: number,
      ry: number,
      z: number,
      ramp: readonly Rgba[],
      rId: number,
      emVal = 0,
      toneBias = 0,
      specVal = 48,
    ): void => {
      const minX = Math.floor(cx - rx - 0.5);
      const maxX = Math.ceil(cx + rx + 0.5);
      const minY = Math.floor(cy - ry - 0.5);
      const maxY = Math.ceil(cy + ry + 0.5);
      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const ux = (px - cx) / Math.max(0.8, rx);
          const uy = (py - cy) / Math.max(0.8, ry);
          const d2 = ux * ux + uy * uy;
          if (d2 > 1.02) continue;
          const nx = ux * 0.78;
          const ny = uy * 0.78;
          const nz = Math.sqrt(Math.max(0.2, 1 - Math.min(0.85, d2 * 0.85)));
          const col = shadeFromRamp(ramp, nx, ny, nz, toneBias);
          plotPx(px, py, z + nz * 0.5, col, rId, nx, ny, nz, baseH + nz * 22, emVal, specVal);
        }
      }
    };

    if (style === "grass") {
      // 多層草むら（奥・中・手前の 3 列で途切れなく繋がる草葉クラスター＋風波ウェーブ）
      const totalBlades = Math.max(8, Math.round(count * 3 * density));
      // 根元の一体感ある草土台クッション
      drawDomeBlob(x0 + rw * 0.5, baseY - 1, rw * 0.42, Math.max(2.5, rh * 0.14), 0.2, bodyRamp, bodyRId, 0, -0.18, 20);
      for (let i = 0; i < totalBlades; i++) {
        const layer = i % 3;
        const frac = totalBlades === 1 ? 0.5 : i / (totalBlades - 1);
        const bx = x0 + rw * (0.12 + 0.76 * frac) + (hash01(i, seed, 11) - 0.5) * 4;
        const by = baseY - (2 - layer);
        const bladeH = rh * (0.42 + 0.36 * hash01(i, seed, 17)) * (0.85 + layer * 0.12);
        const lean = (frac - 0.5) * rw * 0.24 + (hash01(i, seed, 23) - 0.5) * 6;
        const wind = Math.sin(phase - frac * 2.4 + layer * 0.5) * swayAmp * (0.75 + layer * 0.2);
        const tx = bx + lean + wind;
        const ty = Math.max(y0 + 2, by - bladeH);
        const ctrlX = bx + (lean + wind) * 0.35;
        const ctrlY = by - bladeH * 0.62;
        const useAccent = layer === 2 && hash01(i, seed, 29) < 0.35;
        drawCurvedStem(
          bx,
          by,
          tx,
          ty,
          ctrlX,
          ctrlY,
          Math.max(1.2, rw * 0.03),
          0.62,
          1 + layer * 2 + hash01(i, seed, 31) * 0.5,
          useAccent ? accRamp : bodyRamp,
          useAccent ? accRId : bodyRId,
          0,
          layer === 0 ? -0.18 : layer === 2 ? 0.1 : 0,
        );
      }
    } else if (style === "flowers") {
      // 緑葉クッション＋揺れる茎＋5 弁ピクセル花＆花芯
      const leafCount = Math.max(6, Math.round(count * 2 * density));
      drawDomeBlob(x0 + rw * 0.5, baseY - 2, rw * 0.38, Math.max(3, rh * 0.18), 0.5, bodyRamp, bodyRId, 0, -0.15, 24);
      for (let i = 0; i < leafCount; i++) {
        const frac = leafCount === 1 ? 0.5 : i / (leafCount - 1);
        const bx = x0 + rw * (0.18 + 0.64 * frac);
        const lH = rh * (0.28 + 0.2 * hash01(i, seed, 13));
        const lean = (frac - 0.5) * rw * 0.38;
        const wind = Math.sin(phase - frac * 2.0) * swayAmp * 0.6;
        drawCurvedStem(bx, baseY, bx + lean + wind, baseY - lH, bx + lean * 0.4, baseY - lH * 0.6, 1.35, 0.7, 1.2, bodyRamp, bodyRId);
      }
      for (let i = 0; i < count; i++) {
        const frac = count === 1 ? 0.5 : i / (count - 1);
        const bx = x0 + rw * (0.2 + 0.6 * frac) + (hash01(i, seed, 41) - 0.5) * 3;
        const stemH = rh * (0.44 + 0.32 * hash01(i, seed, 47));
        const lean = (frac - 0.5) * rw * 0.28 + (hash01(i, seed, 53) - 0.5) * 4;
        const wind = Math.sin(phase + i * 0.85) * swayAmp;
        const fx = bx + lean + wind;
        const fy = Math.max(y0 + 5, baseY - stemH);
        const zBase = 3 + i * 0.6;
        drawCurvedStem(bx, baseY, fx, fy, bx + (lean + wind) * 0.35, baseY - stemH * 0.55, 1.05, 0.75, zBase, bodyRamp, bodyRId);

        // 5 弁の花びらクラスター＋明るい花芯
        const petalR = Math.max(1.4, Math.min(3.0, Math.min(rw, rh) * (0.048 + 0.02 * hash01(i, seed, 59))));
        const ringR = petalR * 1.15;
        for (let pIdx = 0; pIdx < 5; pIdx++) {
          const ang = (pIdx / 5) * TAU - Math.PI * 0.5 + (hash01(i, seed, 61) - 0.5) * 0.4;
          const px = fx + Math.cos(ang) * ringR;
          const py = fy + Math.sin(ang) * ringR * 0.85;
          drawDomeBlob(px, py, petalR, petalR * 0.9, zBase + 1.2, accRamp, accRId, Math.round(emissiveVal * 0.45), 0.1, 60);
        }
        // 花芯（2×2 発光スタメン・明示色保護）
        for (let dy = 0; dy <= 1; dy++) {
          for (let dx = 0; dx <= 1; dx++) {
            plotPx(fx + dx - 0.5, fy + dy - 0.5, zBase + 2.5, spotCol, 0, -0.2, -0.5, 0.84, baseH + 26, emissiveVal, 110, 6);
          }
        }
      }
    } else if (style === "mushrooms") {
      // 幻想森の発光キノコ群生（背丈コントラスト＋優雅に曲がる柄＋深いベル傘＋発光ヒダ＋発光斑点）
      // 中央左に背の高い主役、右に中背の傾きキノコ、手前左右に可愛い小キノコを配置
      const layout: readonly { xFrac: number; hFrac: number; rFrac: number; lean: number; z: number }[] = [
        { xFrac: 0.42, hFrac: 0.68, rFrac: 0.24, lean: -0.05, z: 2.0 },
        { xFrac: 0.72, hFrac: 0.48, rFrac: 0.19, lean: 0.12, z: 3.2 },
        { xFrac: 0.20, hFrac: 0.36, rFrac: 0.16, lean: -0.11, z: 4.4 },
        { xFrac: 0.56, hFrac: 0.28, rFrac: 0.14, lean: 0.07, z: 5.5 },
      ];
      for (let i = 0; i < count; i++) {
        const preset = layout[i % layout.length]!;
        const extraJitter = i >= layout.length ? (hash01(i, seed, 23) - 0.5) * 0.28 : (hash01(i, seed, 23) - 0.5) * 0.06;
        const bx = x0 + rw * Math.max(0.16, Math.min(0.84, preset.xFrac + extraJitter));
        const stemH = rh * Math.max(0.22, Math.min(0.74, preset.hFrac * (0.9 + 0.18 * hash01(i, seed, 19))));
        const capRx = Math.max(4.5, Math.min(rw * 0.27, rw * preset.rFrac * (0.92 + 0.16 * hash01(i, seed, 29))));
        const capRy = Math.max(3.8, capRx * (0.68 + 0.12 * hash01(i, seed, 31)));
        const lean = preset.lean * rw;
        const z = preset.z + (i >= layout.length ? i * 0.2 : 0);

        const wind = Math.sin(phase + i * 1.15) * swayAmp * 0.72;
        const topX = bx + lean + wind;
        const topY = Math.max(y0 + capRy + 2, baseY - stemH);
        const ctrlX = bx + lean * 0.15 - (lean >= 0 ? 1.5 : -1.5);
        const ctrlY = baseY - stemH * 0.42;
        const stemW = Math.max(1.5, capRx * 0.23);

        // 1) 優雅にカーブする柄（根元がぷっくり太く傘下で引き締まる）
        drawCurvedStem(bx, baseY, topX, topY + capRy * 0.22, ctrlX, ctrlY, stemW * 1.28, stemW * 0.76, z, bodyRamp, bodyRId, Math.round(emissiveVal * 0.15), 0);

        // 2) 傘裏の発光ヒダ（下側扁平楕円）
        const gillY = topY + capRy * 0.28;
        const gillRx = capRx * 0.88;
        const gillRy = Math.max(1.6, capRy * 0.34);
        const gMinX = Math.floor(topX - gillRx - 0.5);
        const gMaxX = Math.ceil(topX + gillRx + 0.5);
        const gMinY = Math.floor(gillY - gillRy - 0.5);
        const gMaxY = Math.ceil(gillY + gillRy + 0.5);
        for (let py = gMinY; py <= gMaxY; py++) {
          for (let px = gMinX; px <= gMaxX; px++) {
            const ux = (px - topX) / Math.max(1, gillRx);
            const uy = (py - gillY) / Math.max(1, gillRy);
            if (ux * ux + uy * uy > 1) continue;
            const rib = Math.abs(px - Math.round(topX)) % 2 === 0 ? 0.14 : -0.14;
            const gillCol = shadeFromRamp(accRamp, ux * 0.3, 0.72, 0.62, 0.16 + rib);
            plotPx(px, py, z + 0.7, gillCol, accRId, ux * 0.3, 0.72, 0.62, baseH + 8, Math.round(emissiveVal * 0.9), 85, 5);
          }
        }

        // 3) ぷっくり深いベル型ドーム傘本体
        const cMinX = Math.floor(topX - capRx - 0.5);
        const cMaxX = Math.ceil(topX + capRx + 0.5);
        const cMinY = Math.floor(topY - capRy - 0.5);
        const cMaxY = Math.ceil(topY + capRy * 0.38);
        for (let py = cMinY; py <= cMaxY; py++) {
          for (let px = cMinX; px <= cMaxX; px++) {
            const ux = (px - topX) / Math.max(1, capRx);
            const uy = (py - topY) / Math.max(1, capRy);
            const bellX = ux / (1 + Math.max(0, uy) * 0.24);
            const d2 = bellX * bellX + uy * uy;
            if (d2 > 1.02) continue;
            if (uy > 0.22 + Math.cos(ux * Math.PI * 0.5) * 0.12) continue;
            const nx = Math.max(-0.88, Math.min(0.88, ux * 0.84));
            const ny = Math.max(-0.88, Math.min(0.88, uy * 0.8 - 0.18));
            const nz = Math.sqrt(Math.max(0.2, 1 - Math.min(0.88, nx * nx + ny * ny)));
            const capCol = shadeFromRamp(accRamp, nx, ny, nz, 0.06);
            const rimGlow = Math.max(0.38, 1 - Math.abs(uy) * 0.45);
            plotPx(px, py, z + 1.4 + nz * 0.4, capCol, accRId, nx, ny, nz, baseH + 26 + nz * 14, Math.round(emissiveVal * rimGlow), 120, 6);
          }
        }

        // 4) 傘上の発光斑点（2×2 / 2×1 明示色保護）
        const spotOffsets: readonly [number, number][] = [
          [-0.44, -0.34],
          [0.06, -0.58],
          [0.44, -0.22],
          [-0.12, -0.14],
        ];
        const numSpots = capRx >= 7 ? 4 : 2;
        for (let s = 0; s < numSpots; s++) {
          const [ox, oy] = spotOffsets[s]!;
          const sx = Math.round(topX + ox * capRx);
          const sy = Math.round(topY + oy * capRy);
          const big = s === 0 || s === 1;
          for (let dy = 0; dy <= (big && capRx >= 8 ? 1 : 0); dy++) {
            for (let dx = 0; dx <= (big ? 1 : 0); dx++) {
              plotPx(sx + dx, sy + dy, z + 2.4, spotCol, 0, ox * 0.6, oy * 0.6 - 0.2, 0.78, baseH + 38, emissiveVal, 155, 7);
            }
          }
        }
      }
    } else if (style === "fern") {
      // 放射状に優雅にアーチを描くシダ葉群（葉と葉の間にくっきり隙間を残した羽状複葉シルエット）
      const rootX = x0 + rw * 0.5;
      const frondCount = Math.max(3, Math.min(count, 5));
      for (let i = 0; i < frondCount; i++) {
        const frac = frondCount === 1 ? 0.5 : i / (frondCount - 1);
        const spread = (frac - 0.5) * 2; // -1..1
        const frondLen = rh * (0.68 + 0.18 * (1 - Math.abs(spread) * 0.7));
        const wind = Math.sin(phase + i * 0.75) * swayAmp;
        const endX = rootX + spread * rw * 0.44 + wind;
        const endY = Math.max(y0 + 3, baseY - frondLen * (0.9 - Math.abs(spread) * 0.34));
        const ctrlX = rootX + spread * rw * 0.2 + wind * 0.45;
        const ctrlY = baseY - frondLen * 0.94;
        const z = 1.5 + (1 - Math.abs(spread)) * 2;

        // 細く引き締まった主軸（rachis）
        drawCurvedStem(rootX, baseY, endX, endY, ctrlX, ctrlY, 0.95, 0.55, z, bodyRamp, bodyRId, 0, -0.1);

        // 間隔を空けて並ぶ羽状小葉（pinnae）— ブロッコリー化を防ぎシダ特有の羽根抜けを作る
        const pairs = Math.max(4, Math.min(7, Math.round(frondLen * 0.16)));
        for (let k = 1; k <= pairs; k++) {
          const u = 0.22 + (k / (pairs + 0.6)) * 0.72;
          const iu = 1 - u;
          const mx = iu * iu * rootX + 2 * iu * u * ctrlX + u * u * endX;
          const my = iu * iu * baseY + 2 * iu * u * ctrlY + u * u * endY;
          const tx = 2 * iu * (ctrlX - rootX) + 2 * u * (endX - ctrlX);
          const ty = 2 * iu * (ctrlY - baseY) + 2 * u * (endY - ctrlY);
          const tLen = Math.hypot(tx, ty) || 1;
          const perpX = -ty / tLen;
          const perpY = tx / tLen;
          const leafLen = Math.max(2.4, rw * 0.13 * Math.sin(u * Math.PI));
          for (const side of [-1, 1] as const) {
            const lx = mx + (perpX * side * 0.82 + (tx / tLen) * 0.44) * leafLen;
            const ly = my + (perpY * side * 0.82 + (ty / tLen) * 0.44) * leafLen;
            drawCurvedStem(
              mx,
              my,
              lx,
              ly,
              (mx + lx) * 0.5,
              (my + ly) * 0.5 - 0.4,
              0.72,
              0.55,
              z + 0.3,
              u > 0.62 ? accRamp : bodyRamp,
              u > 0.62 ? accRId : bodyRId,
              Math.round(emissiveVal * u * 0.4),
              side < 0 ? 0.1 : -0.06,
            );
          }
        }
      }
    } else if (style === "reeds") {
      // 水辺の葦ブレード＋象徴的な茶色ビロードのガマ穂（cattails）
      drawDomeBlob(x0 + rw * 0.5, baseY - 1, rw * 0.36, Math.max(2.5, rh * 0.12), 0.2, bodyRamp, bodyRId, 0, -0.2, 20);
      // まず背後の葦ブレードを多めに描く
      const bladeN = Math.max(6, Math.round(count * 2.2 * density));
      for (let i = 0; i < bladeN; i++) {
        const frac = bladeN === 1 ? 0.5 : i / (bladeN - 1);
        const bx = x0 + rw * (0.16 + 0.68 * frac);
        const bH = rh * (0.48 + 0.36 * hash01(i, seed, 17));
        const lean = (frac - 0.5) * rw * 0.26 + (hash01(i, seed, 19) - 0.5) * 4;
        const wind = Math.sin(phase - frac * 2.1) * swayAmp;
        drawCurvedStem(bx, baseY, bx + lean + wind, Math.max(y0 + 2, baseY - bH), bx + lean * 0.3, baseY - bH * 0.6, 1.15, 0.6, 1 + (i % 2) * 0.5, bodyRamp, bodyRId);
      }
      // 主役のガマ穂（cattails）
      const cattailN = Math.max(2, Math.min(count, 7));
      for (let i = 0; i < cattailN; i++) {
        const frac = cattailN === 1 ? 0.5 : i / (cattailN - 1);
        const bx = x0 + rw * (0.24 + 0.52 * frac) + (hash01(i, seed, 37) - 0.5) * 3;
        const stalkH = rh * (0.58 + 0.26 * hash01(i, seed, 41));
        const lean = (frac - 0.5) * rw * 0.16 + (hash01(i, seed, 43) - 0.5) * 3;
        const wind = Math.sin(phase + i * 0.9) * swayAmp * 0.9;
        const tipX = bx + lean + wind;
        const tipY = Math.max(y0 + 3, baseY - stalkH);
        const z = 3 + i * 0.4;
        drawCurvedStem(bx, baseY, tipX, tipY, bx + (lean + wind) * 0.3, baseY - stalkH * 0.5, 1.0, 0.72, z, bodyRamp, bodyRId);

        // ガマの茶色円柱穂（先端少し下に太いカプセル状）
        const headStart = 0.68;
        const headEnd = 0.91;
        const hSteps = Math.max(6, Math.round(stalkH * 0.35));
        const headR = Math.max(1.6, Math.min(2.8, rw * 0.048));
        for (let k = 0; k <= hSteps; k++) {
          const u = headStart + (k / hSteps) * (headEnd - headStart);
          const iu = 1 - u;
          const cx = iu * iu * bx + 2 * iu * u * (bx + (lean + wind) * 0.3) + u * u * tipX;
          const cy = iu * iu * baseY + 2 * iu * u * (baseY - stalkH * 0.5) + u * u * tipY;
          const capEnv = Math.sin(((k / hSteps) * 0.8 + 0.1) * Math.PI);
          const r = Math.max(1.0, headR * (0.75 + 0.3 * capEnv));
          drawDomeBlob(cx, cy, r, r * 0.9, z + 1.2, accRamp, accRId, 0, 0.04, 34);
        }
      }
    } else {
      // coral: 海底サンゴ礁（平らな根座から滑らかに枝分かれし、先端のみ丸く膨らむ有機鹿角サンゴ＋発光ポリプ）
      const rootX = x0 + rw * 0.5;
      drawDomeBlob(rootX, baseY - 1, Math.max(6, rw * 0.24), Math.max(2.2, rh * 0.07), 0.5, bodyRamp, bodyRId, 0, -0.18, 40);
      const drawBranch = (
        sx: number,
        sy: number,
        ang: number,
        len: number,
        rad: number,
        depth: number,
        branchIdx: number,
      ): void => {
        const wind = Math.sin(phase + branchIdx * 0.9 + depth) * swayAmp * (0.28 + depth * 0.25);
        const ex = sx + Math.cos(ang) * len + wind;
        const ey = Math.max(y0 + 3, sy + Math.sin(ang) * len);
        const ctrlX = (sx + ex) * 0.5 + (hash01(branchIdx, seed + depth * 7, 13) - 0.5) * 3;
        const ctrlY = (sy + ey) * 0.5;
        const isTip = depth >= 2;
        drawCurvedStem(
          sx,
          sy,
          ex,
          ey,
          ctrlX,
          ctrlY,
          rad,
          Math.max(1.25, rad * 0.8),
          1.5 + depth * 0.8,
          isTip ? accRamp : bodyRamp,
          isTip ? accRId : bodyRId,
          isTip ? Math.round(emissiveVal * 0.72) : Math.round(emissiveVal * 0.2),
          depth * 0.04,
        );
        // 先端枝のみ丸いサンゴ先端ローブ＋発光ポリプを描く（分岐点のコブ化を防止）
        if (isTip) {
          drawDomeBlob(
            ex,
            ey,
            Math.max(1.5, rad * 0.98),
            Math.max(1.5, rad * 0.98),
            2.2 + depth * 0.8,
            accRamp,
            accRId,
            Math.round(emissiveVal * 0.85),
            0.12,
            75,
          );
          if (hash01(branchIdx, seed, 61) < density) {
            plotPx(ex, ey, 4.5, spotCol, 0, -0.3, -0.5, 0.8, baseH + 30, emissiveVal, 120, 7);
          }
        }
        if (depth < 2 && len > 5) {
          const split = 0.44 + 0.14 * hash01(branchIdx, seed + depth, 29);
          drawBranch(ex, ey, ang - split, len * 0.68, Math.max(1.2, rad * 0.76), depth + 1, branchIdx * 2 + 1);
          drawBranch(ex, ey, ang + split, len * 0.68, Math.max(1.2, rad * 0.76), depth + 1, branchIdx * 2 + 2);
        }
      };

      const trunks = Math.max(2, Math.min(4, Math.round(count * 0.65)));
      for (let i = 0; i < trunks; i++) {
        const frac = trunks === 1 ? 0.5 : i / (trunks - 1);
        const sx = x0 + rw * (0.28 + 0.44 * frac);
        const baseAng = -Math.PI * 0.5 + (frac - 0.5) * 0.68;
        drawBranch(sx, baseY - 1, baseAng, rh * (0.34 + 0.08 * (1 - Math.abs(frac - 0.5) * 2)), Math.max(2.0, rw * 0.05), 0, i + 1);
      }
    }

    return out;
  },
});
