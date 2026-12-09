// Phase 25: draw.wing — 多層羽根・竜膜翼・妖精翅・機械翼ジェネレータ。
// 4 スタイル（feathered / dragon / fairy / mech）× 左右対称 pair × 羽ばたき完全ループ × 解析 3D 法線 normalOverride × 自発光羽脈。

import type { Rgba } from "../../graph/types";
import { DITHER_MODES, ditherThreshold, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const WING_STYLES = ["feathered", "dragon", "fairy", "mech"] as const;
export type WingStyle = (typeof WING_STYLES)[number];

export const WING_SIDES = ["right", "left"] as const;
export type WingSide = (typeof WING_SIDES)[number];

const DEFAULT_WING_RAMP: readonly Rgba[] = [
  [124, 138, 174, 255],
  [184, 198, 224, 255],
  [230, 238, 250, 255],
  [255, 255, 255, 255],
];

const DEFAULT_SECONDARY_RAMP: readonly Rgba[] = [
  [78, 36, 52, 255],
  [148, 52, 66, 255],
  [208, 84, 92, 255],
  [248, 168, 148, 255],
];

const TAU = Math.PI * 2;
const DEG2RAD = Math.PI / 180;

function encodeNormalByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
}

export default defineNode({
  type: "draw.wing",
  summary:
    "多層天使・戦乙女羽根（feathered）・関節骨＋凹弧皮膜の竜翼（dragon）・透けディザ翅脈の妖精翅（fairy）・装甲フィン＋エネルギー刃の機械翼（mech）を左右対称 pair・羽ばたき完全ループ・3D 法線 normalOverride・自発光付きで描く。",
  inputs: {
    in: { optional: true, doc: "任意の下地（省略時は透明キャンバスへ翼のみ描く）" },
  },
  params: {
    style: p.enum({
      default: "feathered",
      options: WING_STYLES,
      doc: "翼スタイル（feathered=多層羽根 / dragon=骨関節＋皮膜 / fairy=透けディザ妖精翅 / mech=装甲＋エネルギー刃）。",
    }),
    cx: p.number({ default: 32, min: 0, max: 512, hardMin: -128, hardMax: 1024, doc: "翼の付け根（背中中央）X 座標（px）。" }),
    cy: p.number({ default: 28, min: 0, max: 512, hardMin: -128, hardMax: 1024, doc: "翼の付け根（背中中央）Y 座標（px）。" }),
    span: p.number({ default: 24, min: 8, max: 96, hardMin: 6, hardMax: 256, doc: "片翼の横張り出し半径（px）。" }),
    wingHeight: p.number({ default: 22, min: 6, max: 96, hardMin: 4, hardMax: 256, doc: "翼の縦高さ（px）。" }),
    pair: p.bool({ default: true, doc: "true で cx を軸に左右一対の翼を同時生成、false で片翼のみ生成。" }),
    side: p.enum({ default: "right", options: WING_SIDES, doc: "pair=false 時の張り出し向き（right / left）。" }),
    feathers: p.int({ default: 6, min: 3, max: 10, hardMin: 3, hardMax: 16, doc: "初列風切羽／竜翼指骨／機械フィンの本数。" }),
    spread: p.number({ default: 1.0, min: 0.4, max: 1.3, hardMin: 0.25, hardMax: 1.6, doc: "翼の開き具合（0.5=たたみ気味、1.0=雄大に広げた状態）。" }),
    flapAmp: p.number({ default: 14, min: 0, max: 40, hardMin: 0, hardMax: 65, doc: "羽ばたき角度振幅（度。0 で静止、10〜20 で優雅な羽ばたきループ）。" }),
    flapCycles: p.int({ default: 1, min: 0, max: 4, hardMin: 0, hardMax: 12, doc: "1 ループ（t=0..1）あたりの羽ばたき回数。" }),
    ramp: p.ramp({ default: "", doc: "主羽根／翼膜／装甲のパレットランプ（pixel.shade と連動）。" }),
    secondaryRamp: p.ramp({ default: "", doc: "竜翼の骨関節・妖精翅脈・機械エネルギー刃用の第 2 ランプ（省略時は主ランプ）。" }),
    emissive: p.int({ default: 0, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "HD-2D 自発光強度（fairy 翅脈・mech 刃・光翼で pixel.bloom 連動）。" }),
    dither: p.enum({ default: "blueNoise", options: DITHER_MODES, doc: "fairy 透け翅やディザ質感に使うドット絵ディザ方式。" }),
    height: p.int({ default: 168, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "高さマップ基準値（胴体より背後に置くなら 150〜175）。" }),
    writeNormal: p.bool({ default: true, doc: "羽軸・翼膜凹面・装甲ベベルの解析 3D 法線を normalOverride へ書き出す。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "微細揺らぎの決定論シード。" }),
  },
  example: {
    style: "feathered",
    cx: 32,
    cy: 28,
    span: 24,
    wingHeight: 22,
    pair: true,
    feathers: 6,
    flapAmp: 14,
    ramp: "@wing",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const style = ctx.enumVal("style") as WingStyle;
    const cx = ctx.number("cx");
    const cy = ctx.number("cy");
    const span = Math.max(6, ctx.number("span"));
    const wingH = Math.max(4, ctx.number("wingHeight"));
    const pair = ctx.bool("pair");
    const side = ctx.enumVal("side") as WingSide;
    const feathers = Math.max(3, ctx.int("feathers"));
    const spread = Math.max(0.25, ctx.number("spread"));
    const flapAmp = Math.max(0, ctx.number("flapAmp"));
    const flapCycles = Math.max(0, ctx.int("flapCycles"));
    const rampRes = ctx.ramp("ramp");
    const secRes = ctx.ramp("secondaryRamp");
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const ditherMode = ctx.enumVal("dither") as DitherMode;
    const baseH = Math.max(1, Math.min(255, ctx.int("height")));
    const writeNormal = ctx.bool("writeNormal");

    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : DEFAULT_WING_RAMP;
    const rId = rampRes.rampId;
    const secRamp: readonly Rgba[] =
      secRes.ramp && secRes.ramp.colors.length >= 2
        ? secRes.ramp.colors
        : style === "dragon"
          ? DEFAULT_SECONDARY_RAMP
          : ramp;
    const secRId = secRes.ramp ? secRes.rampId : rId;

    const t = ctx.evalCtx.t;
    const flapPhase = flapCycles > 0 ? t * TAU * flapCycles : 0;
    const flapRad = Math.sin(flapPhase) * flapAmp * DEG2RAD;
    // 翼先端のしなり追従遅れ（鳥・竜のリアルな翼端遅れ）
    const tipLagRad = Math.sin(flapPhase - 0.78) * flapAmp * 0.55 * DEG2RAD;

    const localZ = new Float32Array(w * h);
    const dstNorm = writeNormal ? out.ensureNormalOverride() : null;

    const plotWingPx = (
      px: number,
      py: number,
      zVal: number,
      nx: number,
      ny: number,
      nz: number,
      useRamp: readonly Rgba[],
      useRId: number,
      tone01: number,
      em = 0,
      spec = 0,
    ): void => {
      if (px < 0 || px >= w || py < 0 || py >= h) return;
      const idx = py * w + px;
      if (zVal < localZ[idx]!) return;
      localZ[idx] = zVal;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const unx = nx / nLen;
      const uny = ny / nLen;
      const unz = Math.max(0.1, nz / nLen);

      const cIdx = Math.max(0, Math.min(useRamp.length - 1, Math.round(Math.max(0, Math.min(1, tone01)) * (useRamp.length - 1))));
      const col = useRamp[cIdx]!;
      out.setPixel(px, py, [col[0], col[1], col[2], 255], useRId, Math.max(1, Math.min(255, Math.round(zVal))), 6);
      if (em > 0) out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, em);
      if (spec > 0) out.specularMap[idx] = Math.max(out.specularMap[idx]!, spec);
      if (dstNorm) {
        const dp = idx * 4;
        dstNorm[dp] = encodeNormalByte(unx);
        dstNorm[dp + 1] = encodeNormalByte(uny);
        dstNorm[dp + 2] = encodeNormalByte(unz);
        dstNorm[dp + 3] = 255;
      }
    };

    // 1 本の羽根／骨／機械ブレードをベジェ＋テーパー幅＋羽軸リッジ法線で描く
    const drawPlume = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      rStart: number,
      rMid: number,
      rEnd: number,
      bendPerp: number,
      zOff: number,
      useRamp: readonly Rgba[],
      useRId: number,
      em = 0,
      spec = 0,
      sharpBlade = false,
    ): void => {
      const dx0 = x1 - x0;
      const dy0 = y1 - y0;
      const plen = Math.max(1, Math.hypot(dx0, dy0));
      const ux = dx0 / plen;
      const uy = dy0 / plen;
      const pxN = -uy;
      const pyN = ux;
      const ctrlX = (x0 + x1) * 0.5 + pxN * bendPerp;
      const ctrlY = (y0 + y1) * 0.5 + pyN * bendPerp;

      const maxR = Math.max(rStart, rMid, rEnd) + 1.5;
      const minX = Math.max(0, Math.floor(Math.min(x0, ctrlX, x1) - maxR));
      const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, ctrlX, x1) + maxR));
      const minY = Math.max(0, Math.floor(Math.min(y0, ctrlY, y1) - maxR));
      const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, ctrlY, y1) + maxR));

      const steps = Math.max(12, Math.ceil(plen * 1.5));
      const sxArr = new Float32Array(steps + 1);
      const syArr = new Float32Array(steps + 1);
      const nxArr = new Float32Array(steps + 1);
      const nyArr = new Float32Array(steps + 1);
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const inv = 1 - u;
        sxArr[i] = inv * inv * x0 + 2 * inv * u * ctrlX + u * u * x1;
        syArr[i] = inv * inv * y0 + 2 * inv * u * ctrlY + u * u * y1;
        const tx = 2 * inv * (ctrlX - x0) + 2 * u * (x1 - ctrlX);
        const ty = 2 * inv * (ctrlY - y0) + 2 * u * (y1 - ctrlY);
        const tl = Math.hypot(tx, ty) || 1;
        nxArr[i] = -ty / tl;
        nyArr[i] = tx / tl;
      }

      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          let bestD2 = Infinity;
          let bestI = 0;
          for (let i = 0; i <= steps; i++) {
            const ddx = px + 0.5 - sxArr[i]!;
            const ddy = py + 0.5 - syArr[i]!;
            const d2 = ddx * ddx + ddy * ddy;
            if (d2 < bestD2) {
              bestD2 = d2;
              bestI = i;
            }
          }
          const u = bestI / steps;
          const rAt =
            u < 0.45
              ? rStart + (rMid - rStart) * (u / 0.45)
              : rMid + (rEnd - rMid) * ((u - 0.45) / 0.55);
          const d = Math.sqrt(bestD2);
          if (d > rAt) continue;

          const ddx = px + 0.5 - sxArr[bestI]!;
          const ddy = py + 0.5 - syArr[bestI]!;
          const signedS = (ddx * nxArr[bestI]! + ddy * nyArr[bestI]!) / Math.max(0.5, rAt);
          const sC = Math.max(-1, Math.min(1, signedS));
          const ridge = sharpBlade ? 1 - Math.abs(sC) : Math.sqrt(Math.max(0.05, 1 - sC * sC));

          const nx = nxArr[bestI]! * sC * 0.78;
          const ny = nyArr[bestI]! * sC * 0.78 - 0.22;
          const nz = ridge * 0.85 + 0.16;
          const zVal = baseH + zOff + ridge * 12 - u * 3;
          const ndl = Math.max(0, nx * -0.55 + ny * -0.7 + nz * 0.45);
          const tone = 0.24 + ndl * 0.62 + (sharpBlade ? (1 - Math.abs(sC)) * 0.22 : (1 - u) * 0.12);
          const emAt = em > 0 ? Math.round(em * (sharpBlade ? 0.65 + 0.35 * (1 - Math.abs(sC)) : 0.45 + 0.55 * u)) : 0;
          plotWingPx(px, py, zVal, nx, ny, nz, useRamp, useRId, tone, emAt, spec);
        }
      }
    };

    const drawHalfWing = (sgn: 1 | -1): void => {
      // 基準関節座標：付け根 (rx, ry) → 手首頂点 (wx, wy) → 翼先端 (tx, ty)
      const rx = cx + sgn * 1.5;
      const ry = cy;
      const wristAng = -0.58 * spread + flapRad * 0.85;
      const wristDist = span * 0.58 * spread;
      const wx = rx + sgn * Math.cos(wristAng) * wristDist;
      const wy = ry + Math.sin(wristAng) * wingH * 0.72;

      const tipAng = -0.32 * spread + flapRad + tipLagRad;
      const tipDist = span * 0.52 * spread;
      const tx = wx + sgn * Math.cos(tipAng) * tipDist;
      const ty = wy + Math.sin(tipAng) * wingH * 0.55;

      if (style === "feathered") {
        // 1. 最背面：大きく放射状に広がる初列・次列風切羽（外側から内側へ重ねる）
        for (let i = 0; i < feathers; i++) {
          const frac = feathers <= 1 ? 0 : i / (feathers - 1); // 0=最外側主羽, 1=最内側
          const ax = rx + (wx - rx) * (0.28 + 0.72 * (1 - frac));
          const ay = ry + (wy - ry) * (0.28 + 0.72 * (1 - frac)) + frac * 2.5;
          const fanAng = (0.04 + frac * 1.18) + (flapRad + tipLagRad * (1 - frac * 0.5)) * 0.7;
          const fLen = span * (0.58 - frac * 0.16) * (0.85 + 0.15 * spread);
          const bx = ax + sgn * Math.cos(fanAng) * fLen;
          const by = ay + Math.sin(fanAng) * Math.max(wingH * 0.88, fLen * 0.92);
          const plumeW = Math.max(1.8, (span / feathers) * 0.62);
          drawPlume(ax, ay, bx, by, plumeW * 0.8, plumeW * 0.95, 0.95, -sgn * 2.2, 2 + frac * 2.5, ramp, rId, emissiveVal, 45);
        }
        // 2. 中層：雨覆（中羽根列）— 付け根〜手首を覆う豊かなボリューム層
        const midCount = Math.max(3, feathers - 1);
        for (let i = 0; i < midCount; i++) {
          const frac = i / Math.max(1, midCount - 1);
          const ax = rx + (wx - rx) * (0.15 + 0.82 * (1 - frac));
          const ay = ry + (wy - ry) * (0.15 + 0.82 * (1 - frac));
          const midAng = (-0.06 + frac * 0.95) + flapRad * 0.75;
          const mLen = span * (0.36 - frac * 0.08);
          const bx = ax + sgn * Math.cos(midAng) * mLen;
          const by = ay + Math.sin(midAng) * wingH * 0.52;
          drawPlume(ax, ay, bx, by, 2.2, 2.5, 1.0, -sgn * 1.4, 8 + frac * 2, ramp, rId, Math.round(emissiveVal * 0.6), 60);
        }
        // 3. 最前面：翼の上縁リッジ（肩〜手首〜翼端の力強い骨格カーブ）
        drawPlume(rx, ry, wx, wy, 2.4, 2.7, 2.2, -sgn * 1.8, 16, secRamp, secRId, Math.round(emissiveVal * 0.4), 70);
        drawPlume(wx, wy, tx, ty, 2.2, 1.9, 1.0, -sgn * 1.2, 15, ramp, rId, emissiveVal, 75);
      } else if (style === "dragon") {
        // 雄大なアーチを描く竜翼：高く張り出す手首頂点＋大きく開く 4〜5 本の指骨＋広大な凹弧皮膜
        const dwx = rx + sgn * span * 0.54 * spread;
        const dwy = ry - wingH * 0.58 + Math.sin(flapRad) * wingH * 0.42;
        const dtx = rx + sgn * span * 1.06 * spread;
        const dty = ry - wingH * 0.34 + Math.sin(flapRad + tipLagRad) * wingH * 0.56;

        const ribCount = Math.max(3, Math.min(5, feathers - 2));
        const tips: { x: number; y: number }[] = [{ x: dtx, y: dty }];
        for (let i = 1; i <= ribCount; i++) {
          const frac = i / ribCount; // 0..1 外側→内側
          const tipX = rx + sgn * span * (0.94 - frac * 0.66) * spread;
          const tipY = ry + wingH * (0.14 + Math.sin(frac * Math.PI * 0.85) * 0.48) + Math.sin(flapRad) * wingH * 0.25;
          tips.push({ x: tipX, y: tipY });
        }
        // 胴体脇アンカー
        const hipX = rx + sgn * 1.5;
        const hipY = ry + wingH * 0.36;
        tips.push({ x: hipX, y: hipY });

        // 2. 各指骨間の広大な凹弧（スキャロップ）皮膜をスキャンライン塗り
        for (let seg = 0; seg < tips.length - 1; seg++) {
          const a = tips[seg]!;
          const b = tips[seg + 1]!;
          const px0 = seg === tips.length - 2 ? rx : dwx;
          const py0 = seg === tips.length - 2 ? ry : dwy;
          const minX = Math.max(0, Math.floor(Math.min(px0, a.x, b.x) - 1));
          const maxX = Math.min(w - 1, Math.ceil(Math.max(px0, a.x, b.x) + 1));
          const minY = Math.max(0, Math.floor(Math.min(py0, a.y, b.y) - 1));
          const maxY = Math.min(h - 1, Math.ceil(Math.max(py0, a.y, b.y) + 1));

          const midX = (a.x + b.x) * 0.5;
          const midY = (a.y + b.y) * 0.5;
          const pullX = midX + (px0 - midX) * 0.24;
          const pullY = midY + (py0 - midY) * 0.24;

          const denom = (a.y - b.y) * (px0 - b.x) + (b.x - a.x) * (py0 - b.y);
          if (Math.abs(denom) < 1e-3) continue;

          for (let py = minY; py <= maxY; py++) {
            for (let px = minX; px <= maxX; px++) {
              const w1 = ((a.y - b.y) * (px + 0.5 - b.x) + (b.x - a.x) * (py + 0.5 - b.y)) / denom;
              const w2 = ((b.y - py0) * (px + 0.5 - b.x) + (px0 - b.x) * (py + 0.5 - b.y)) / denom;
              const w3 = 1 - w1 - w2;
              if (w1 < 0 || w2 < 0 || w3 < 0) continue;

              const archFactor = 4 * w2 * w3;
              if (w1 < 0.25 * archFactor) continue;

              const nx = ((px + 0.5 - pullX) / Math.max(4, span * 0.38)) * -0.45;
              const ny = ((py + 0.5 - pullY) / Math.max(4, wingH * 0.38)) * -0.45 - 0.15;
              const nz = 0.86;
              const tone = 0.26 + w1 * 0.44 + (1 - archFactor) * 0.16;
              plotWingPx(px, py, baseH + 2 + w1 * 6, nx, ny, nz, ramp, rId, tone, Math.round(emissiveVal * 0.35), 40);
            }
          }
        }
        // 最内側の肩〜手首〜最内指骨の間の皮膜も隙なく埋める
        {
          const a = tips[tips.length - 2]!;
          const minX = Math.max(0, Math.floor(Math.min(rx, dwx, a.x) - 1));
          const maxX = Math.min(w - 1, Math.ceil(Math.max(rx, dwx, a.x) + 1));
          const minY = Math.max(0, Math.floor(Math.min(ry, dwy, a.y) - 1));
          const maxY = Math.min(h - 1, Math.ceil(Math.max(ry, dwy, a.y) + 1));
          const denom = (dwy - a.y) * (rx - a.x) + (a.x - dwx) * (ry - a.y);
          if (Math.abs(denom) >= 1e-3) {
            for (let py = minY; py <= maxY; py++) {
              for (let px = minX; px <= maxX; px++) {
                const w1 = ((dwy - a.y) * (px + 0.5 - a.x) + (a.x - dwx) * (py + 0.5 - a.y)) / denom;
                const w2 = ((a.y - ry) * (px + 0.5 - a.x) + (rx - a.x) * (py + 0.5 - a.y)) / denom;
                const w3 = 1 - w1 - w2;
                if (w1 < 0 || w2 < 0 || w3 < 0) continue;
                plotWingPx(px, py, baseH + 3 + w1 * 4, -sgn * 0.2, -0.25, 0.9, ramp, rId, 0.38 + w2 * 0.3, Math.round(emissiveVal * 0.35), 40);
              }
            }
          }
        }

        // 3. 頑丈な翼腕骨・手首鉤爪・シャープな指骨ストラット
        drawPlume(rx, ry, dwx, dwy, 1.9, 1.75, 1.55, -sgn * 1.4, 14, secRamp, secRId, 0, 120);
        drawPlume(dwx, dwy, dwx + sgn * 1.4, dwy - 4.2, 1.3, 0.9, 0.45, 0, 16, secRamp, secRId, 0, 160, true);
        for (let i = 0; i < tips.length - 1; i++) {
          const tip = tips[i]!;
          drawPlume(dwx, dwy, tip.x, tip.y, 0.95, 0.72, 0.55, -sgn * 0.7, 12 - i * 0.4, secRamp, secRId, Math.round(emissiveVal * 0.5), 115);
        }
      } else if (style === "fairy") {
        // 繊細な上翅＋下翅＋透明感ある玉虫ディザシマー＋自発光翅脈（穴抜け黒点ゼロの清潔造形）
        const lobes = [
          {
            cxL: rx + sgn * span * 0.52 * spread,
            cyL: ry - wingH * 0.28 + Math.sin(flapRad) * wingH * 0.4,
            rxL: span * 0.52 * spread,
            ryL: wingH * 0.36,
            rot: -sgn * (0.28 - flapRad * 0.7),
            zO: 8,
          },
          {
            cxL: rx + sgn * span * 0.38 * spread,
            cyL: ry + wingH * 0.28 + Math.sin(flapRad - 0.4) * wingH * 0.28,
            rxL: span * 0.36 * spread,
            ryL: wingH * 0.28,
            rot: sgn * (0.36 + flapRad * 0.5),
            zO: 4,
          },
        ];

        for (const lb of lobes) {
          const cosR = Math.cos(lb.rot);
          const sinR = Math.sin(lb.rot);
          const pad = Math.max(lb.rxL, lb.ryL) + 2;
          const minX = Math.max(0, Math.floor(lb.cxL - pad));
          const maxX = Math.min(w - 1, Math.ceil(lb.cxL + pad));
          const minY = Math.max(0, Math.floor(lb.cyL - pad));
          const maxY = Math.min(h - 1, Math.ceil(lb.cyL + pad));

          for (let py = minY; py <= maxY; py++) {
            for (let px = minX; px <= maxX; px++) {
              const ddx = px + 0.5 - lb.cxL;
              const ddy = py + 0.5 - lb.cyL;
              const lx = (ddx * cosR + ddy * sinR) / Math.max(1, lb.rxL);
              const ly = (-ddx * sinR + ddy * cosR) / Math.max(1, lb.ryL);
              const taper = 1 + lx * sgn * 0.16;
              const d = Math.hypot(lx, ly / Math.max(0.5, taper));
              if (d > 1.0) continue;

              const onRim = d > 0.84;
              const vein = Math.abs(Math.sin(Math.atan2(ly, lx * sgn + 0.9) * (feathers * 0.9))) < 0.14 && d > 0.24;
              const dth = ditherThreshold(ditherMode, px, py);
              const emEff = Math.max(emissiveVal, 165);
              const useR = onRim || vein ? secRamp : ramp;
              const useId = onRim || vein ? secRId : rId;
              const tone = onRim ? 0.96 : vein ? 0.84 : Math.max(0.12, Math.min(0.95, 0.34 + (1 - d) * 0.48 + dth * 0.22));
              plotWingPx(px, py, baseH + lb.zO + (1 - d) * 6, lx * 0.45, ly * 0.45, 0.88, useR, useId, tone, onRim || vein ? emEff : Math.round(emEff * 0.62), 205);
            }
          }
        }
      } else {
        // mech: 鋭角な装甲バインダー＋階段状に展開する発光エネルギーブレードフィン
        drawPlume(rx, ry, wx, wy, 2.8, 2.6, 2.0, 0, 16, ramp, rId, 0, 195, true);
        drawPlume(wx, wy, tx, ty, 2.0, 1.5, 0.8, 0, 15, ramp, rId, 0, 210, true);
        const bladeEm = Math.max(emissiveVal, 215);
        for (let i = 0; i < feathers; i++) {
          const frac = feathers <= 1 ? 0 : i / (feathers - 1);
          const ax = rx + (wx - rx) * (0.25 + 0.75 * (1 - frac));
          const ay = ry + (wy - ry) * (0.25 + 0.75 * (1 - frac)) + 1.5;
          const bAng = 0.08 + frac * 0.82 + flapRad * 0.55;
          const bLen = span * (0.64 - frac * 0.12) * spread;
          const bx = ax + sgn * Math.cos(bAng) * bLen;
          const by = ay + Math.sin(bAng) * Math.max(wingH * 0.78, bLen * 0.75);
          drawPlume(ax, ay, bx, by, 1.6, 1.9, 0.55, 0, 6 + frac * 2, secRamp, secRId, bladeEm, 230, true);
        }
      }
    };

    if (pair) {
      drawHalfWing(-1);
      drawHalfWing(1);
    } else {
      drawHalfWing(side === "right" ? 1 : -1);
    }

    return out;
  },
});
