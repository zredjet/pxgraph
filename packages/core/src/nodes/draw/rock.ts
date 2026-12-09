// Phase 27: draw.rock（101 番目ノード）— 天空浮遊島・層理岩崖・多面体巨石・鍾乳石・六角柱状節理ジェネレータ。
// 鋭利な面取りファセット解析 3D 法線（normalOverride）＋苔/草/雪天板＋浮遊島根＆塊小石（孤立 1px ゼロ）を 1 ノードで描画。

import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const ROCK_STYLES = ["floatingIsland", "cliff", "boulder", "stalactite", "basalt"] as const;
export type RockStyle = (typeof ROCK_STYLES)[number];

export const ROCK_DIRECTIONS = ["both", "down", "up"] as const;
export type RockDirection = (typeof ROCK_DIRECTIONS)[number];

const TAU = Math.PI * 2;

const DEFAULT_ROCK_RAMP: readonly Rgba[] = [
  [36, 38, 56, 255],
  [68, 72, 94, 255],
  [112, 118, 138, 255],
  [164, 170, 186, 255],
];

const DEFAULT_CAP_RAMP: readonly Rgba[] = [
  [32, 74, 54, 255],
  [58, 128, 72, 255],
  [104, 182, 94, 255],
  [168, 224, 132, 255],
];

function encodeNormalByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
}

function valueNoise1D(x: number, seed: number): number {
  const xi = Math.floor(x);
  const f = x - xi;
  const u = f * f * (3 - 2 * f);
  const a = hash01(xi, seed, 37);
  const b = hash01(xi + 1, seed, 37);
  return a + (b - a) * u;
}

interface FacetSeed {
  x: number;
  y: number;
  nx: number;
  ny: number;
  nz: number;
  toneBias: number;
}

function buildFacetSeeds(x0: number, y0: number, rw: number, rh: number, count: number, seed: number): FacetSeed[] {
  const list: FacetSeed[] = [];
  for (let i = 0; i < count; i++) {
    const fx = x0 + (0.1 + 0.8 * hash01(i, seed, 11)) * rw;
    const fy = y0 + (0.1 + 0.8 * hash01(i, seed, 17)) * rh;
    // 左上側ほど左向き法線、右下側ほど右向き法線を基本にしつつ各ファセット固有の面取り傾きを付与
    const baseNx = ((fx - (x0 + rw * 0.5)) / Math.max(1, rw * 0.5)) * 0.65 + (hash01(i, seed, 23) - 0.5) * 0.72;
    const baseNy = ((fy - (y0 + rh * 0.5)) / Math.max(1, rh * 0.5)) * 0.48 + (hash01(i, seed, 29) - 0.5) * 0.65;
    const len2 = baseNx * baseNx + baseNy * baseNy;
    const scale = len2 > 0.76 ? Math.sqrt(0.76 / len2) : 1;
    const nx = baseNx * scale;
    const ny = baseNy * scale;
    const nz = Math.sqrt(Math.max(0.24, 1 - nx * nx - ny * ny));
    list.push({ x: fx, y: fy, nx, ny, nz, toneBias: (hash01(i, seed, 31) - 0.5) * 0.24 });
  }
  return list;
}

export default defineNode({
  type: "draw.rock",
  summary:
    "天空浮遊島（floatingIsland）・層理岩崖（cliff）・面取り多面体巨石（boulder）・洞窟鍾乳石/石筍（stalactite）・六角柱状節理（basalt）を、鋭利な面取り解析 3D 法線（normalOverride）と草/苔/雪の天板付きで造形する地質・岩塊ジェネレータ。",
  inputs: {
    in: { optional: true, doc: "任意の下地（省略時は透明キャンバスへ岩塊のみ描く）" },
  },
  params: {
    style: p.enum({
      default: "floatingIsland",
      options: ROCK_STYLES,
      doc: "岩・地形スタイル（floatingIsland / cliff / boulder / stalactite / basalt）。",
    }),
    direction: p.enum({
      default: "both",
      options: ROCK_DIRECTIONS,
      doc: "stalactite 時の向き（both=天井鍾乳石＋床石筍 / down=天井からのみ / up=床からのみ）。",
    }),
    x: p.int({ default: -1, min: -1, max: 512, hardMin: -64, hardMax: 1024, doc: "描画領域の左上 X（負値で自動中央余白配置）。" }),
    y: p.int({ default: -1, min: -1, max: 512, hardMin: -64, hardMax: 1024, doc: "描画領域の左上 Y（負値で自動中央余白配置）。" }),
    w: p.int({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "描画領域の幅（負値で自動算出）。" }),
    h: p.int({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "描画領域の高さ（負値で自動算出）。" }),
    ramp: p.ramp({ default: "", doc: "岩盤本体のパレットランプ（pixel.shade 対象）。" }),
    capRamp: p.ramp({ default: "", doc: "天板の草・苔・雪ランプ（capThickness > 0 で描画）。" }),
    capThickness: p.int({ default: 4, min: 0, max: 16, hardMin: 0, hardMax: 32, doc: "天板の草・苔・雪の厚み（px。0 で天板なし）。" }),
    strata: p.number({ default: 0.55, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "水平地層・段差ファセットの強調度（0..1）。" }),
    roots: p.bool({ default: true, doc: "floatingIsland 時に垂れ下がる根と浮遊塊小石（2×2 以上）を添える。" }),
    cracks: p.number({ default: 0.35, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "岩面ファセット境界のひび割れ・節理溝の深さ（0..1）。" }),
    bobAmp: p.number({ default: 0, min: 0, max: 6, hardMin: 0, hardMax: 16, doc: "floatingIsland 等の周期上下浮遊振幅（px。0 で静止）。" }),
    height: p.int({ default: 204, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "岩塊中央の基準高さマップ値。" }),
    writeNormal: p.bool({ default: true, doc: "鋭利な面取りファセット 3D 法線を normalOverride へ書き出す。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "岩盤形状・ファセット分割の決定論シード。" }),
  },
  example: {
    style: "floatingIsland",
    capThickness: 5,
    strata: 0.6,
    roots: true,
    cracks: 0.35,
  },
  execute(ctx) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const src = ctx.input("in");
    const out = src ? src.clone() : new PixelBuffer(cw, ch);

    const style = ctx.enumVal("style") as RockStyle;
    const direction = ctx.enumVal("direction") as RockDirection;
    const rawX = ctx.int("x");
    const rawY = ctx.int("y");
    const rawW = ctx.int("w");
    const rawH = ctx.int("h");
    const bobAmp = ctx.number("bobAmp");
    const bobY = bobAmp > 0 ? Math.round(Math.sin(ctx.evalCtx.t * TAU) * bobAmp) : 0;

    const padX = style === "cliff" || style === "stalactite" || style === "basalt" ? 2 : Math.max(3, Math.round(cw * 0.08));
    const padY = style === "stalactite" ? 0 : Math.max(3, Math.round(ch * 0.08));
    const x0 = rawX >= 0 ? rawX : padX;
    const y0 = (rawY >= 0 ? rawY : padY) + bobY;
    const rw = rawW > 0 ? rawW : Math.max(12, cw - padX * 2);
    const rh = rawH > 0 ? rawH : Math.max(12, ch - padY * 2);

    const rockRampRes = ctx.ramp("ramp");
    const rockRamp: readonly Rgba[] =
      rockRampRes.ramp && rockRampRes.ramp.colors.length >= 2 ? rockRampRes.ramp.colors : DEFAULT_ROCK_RAMP;
    const rockRId = rockRampRes.rampId;

    const capRampRes = ctx.ramp("capRamp");
    const capRamp: readonly Rgba[] =
      capRampRes.ramp && capRampRes.ramp.colors.length >= 2 ? capRampRes.ramp.colors : DEFAULT_CAP_RAMP;
    const capRId = capRampRes.rampId;

    const capThick = Math.max(0, ctx.int("capThickness"));
    const strata = Math.max(0, Math.min(1, ctx.number("strata")));
    const roots = ctx.bool("roots");
    const cracks = Math.max(0, Math.min(1, ctx.number("cracks")));
    const baseH = ctx.int("height");
    const writeNormal = ctx.bool("writeNormal");
    const seed = ctx.int("seed");

    const dstNorm = writeNormal ? out.ensureNormalOverride() : null;
    const cx = x0 + rw * 0.5;
    const facets = buildFacetSeeds(x0, y0, rw, rh, style === "boulder" ? 10 : 14, seed);

    const writeRockPx = (
      px: number,
      py: number,
      nx: number,
      ny: number,
      nz: number,
      ramp: readonly Rgba[],
      rId: number,
      hVal: number,
      toneOffset = 0,
      specVal = 40,
      layerId = 4,
    ): void => {
      if (px < 0 || px >= cw || py < 0 || py >= ch) return;
      const ndl = Math.max(0, nx * -0.6 + ny * -0.7 + nz * 0.42);
      const tone = Math.max(0, Math.min(1, 0.14 + ndl * 0.8 + toneOffset));
      const cIdx = Math.max(0, Math.min(ramp.length - 1, Math.round(tone * (ramp.length - 1))));
      const col = ramp[cIdx]!;
      const idx = py * cw + px;
      out.setPixel(px, py, [col[0], col[1], col[2], 255], rId, Math.max(1, Math.min(255, Math.round(hVal))), layerId);
      out.specularMap[idx] = Math.max(out.specularMap[idx]!, specVal);
      if (dstNorm) {
        const dp = idx * 4;
        dstNorm[dp] = encodeNormalByte(nx);
        dstNorm[dp + 1] = encodeNormalByte(ny);
        dstNorm[dp + 2] = encodeNormalByte(nz);
        dstNorm[dp + 3] = 255;
      }
    };

    // Voronoi 最近傍・2番目近傍ファセット取得（鋭利な面取り＆クラック境界検出）
    const sampleFacet = (px: number, py: number): { f: FacetSeed; seamDist: number } => {
      let d1 = 1e9;
      let d2 = 1e9;
      let best = facets[0]!;
      for (let i = 0; i < facets.length; i++) {
        const f = facets[i]!;
        const dx = px - f.x;
        // 水平層理強調のため縦方向をやや圧縮して角張った板状ファセットを作る
        const dy = (py - f.y) * (1 + strata * 0.45);
        const d = Math.hypot(dx, dy);
        if (d < d1) {
          d2 = d1;
          d1 = d;
          best = f;
        } else if (d < d2) {
          d2 = d;
        }
      }
      return { f: best, seamDist: d2 - d1 };
    };

    if (style === "floatingIsland") {
      // 天空浮遊島：緩やかな草/雪天板＋段差のある逆三角岩盤＋垂れ下がる根＋2×2 浮遊小石
      const topBaseY = y0 + Math.max(3, Math.round(rh * 0.16));
      const tipY = y0 + Math.round(rh * 0.9);
      const halfW = rw * 0.49;

      for (let py = y0; py < y0 + rh; py++) {
        const vBody = (py - topBaseY) / Math.max(1, tipY - topBaseY);
        // 段差付き岩盤プロファイル（上は広く、途中で急角度の棚を作りながら先端へ収束）
        const stepQuant = Math.floor(Math.max(0, vBody) * 4.5) / 4.5;
        const taper =
          vBody <= 0
            ? 1
            : Math.max(0, 1 - Math.pow(vBody, 0.85) * 0.95 - strata * 0.08 * Math.sin(stepQuant * Math.PI * 5));
        const skew = (valueNoise1D(vBody * 4.2, seed + 5) - 0.5) * rw * 0.18 * Math.max(0, vBody);
        const edgeNoiseL = (valueNoise1D(py * 0.24, seed + 13) - 0.5) * 4.5;
        const edgeNoiseR = (valueNoise1D(py * 0.24, seed + 29) - 0.5) * 4.5;
        const leftX = cx + skew - halfW * taper + edgeNoiseL;
        const rightX = cx + skew + halfW * taper + edgeNoiseR;

        for (let px = x0; px < x0 + rw; px++) {
          const uX = (px - cx) / Math.max(1, halfW);
          const domeTop = topBaseY - Math.round(Math.max(0, 1 - uX * uX * 1.15) * Math.min(4, rh * 0.1));
          const capWave =
            capThick + Math.round(Math.sin(px * 0.55 + seed) * 1.3 + (valueNoise1D(px * 0.35, seed + 41) - 0.5) * 2.2);

          if (py < domeTop || py > tipY) continue;
          if (px < leftX || px > rightX) continue;

          // 上部天板（草・苔・雪）
          if (capThick > 0 && py <= domeTop + Math.max(1, capWave)) {
            const capV = (py - domeTop) / Math.max(1, capWave);
            const nx = uX * 0.35;
            const ny = -0.82 + capV * 0.45;
            const nz = Math.sqrt(Math.max(0.2, 1 - nx * nx - ny * ny));
            writeRockPx(px, py, nx, ny, nz, capRamp, capRId, baseH + 18 - capV * 8, 0.06, 32, 5);
            continue;
          }

          // 岩盤本体（3 大切子面＋Voronoi 面取りファセット＋水平段差層理）
          const { f, seamDist } = sampleFacet(px, py);
          const isCrack = cracks > 0.05 && seamDist < cracks * 1.1;
          const tier = Math.floor(vBody * 3.5);
          const strataBand = strata * ((py - topBaseY) % 6 === 0 ? -0.18 : 0.04);
          const uSide = (px - (cx + skew)) / Math.max(1, halfW * Math.max(0.2, taper));
          // 左斜光面・中央正面・右影面をはっきり切り分ける
          const macroNx = uSide < -0.22 ? -0.68 : uSide > 0.28 ? 0.72 : -0.05;
          const macroNy = tier % 2 === 0 ? -0.18 : 0.28;
          let nx = macroNx * 0.68 + f.nx * 0.36;
          let ny = macroNy * 0.52 + f.ny * 0.38;
          const len = Math.hypot(nx, ny);
          if (len > 0.9) {
            nx = (nx / len) * 0.9;
            ny = (ny / len) * 0.9;
          }
          const nz = Math.sqrt(Math.max(0.2, 1 - nx * nx - ny * ny));
          const toneOff = isCrack ? -0.34 : f.toneBias * 0.6 + strataBand - vBody * 0.1;
          const hVal = baseH - vBody * 24 + (isCrack ? -16 : (1 - Math.abs(uSide)) * 12);
          writeRockPx(px, py, nx, ny, nz, rockRamp, rockRId, hVal, toneOff, 46, 4);
        }
      }

      // 垂れ下がる根＆浮遊小石（すべて 2×2 以上の塊で孤立点ゼロ）
      if (roots) {
        const rootCount = 3;
        for (let r = 0; r < rootCount; r++) {
          const rx0 = Math.round(cx + (r - 1) * rw * 0.2 + (hash01(r, seed, 61) - 0.5) * 4);
          // 岩盤の下端を探して確実に連結させる
          let attachY = -1;
          for (let sy = y0 + rh - 1; sy >= y0; sy--) {
            if (rx0 >= 0 && rx0 < cw && sy >= 0 && sy < ch && out.rgba[(sy * cw + rx0) * 4 + 3]! > 0) {
              attachY = sy;
              break;
            }
          }
          if (attachY >= 0) {
            const len = Math.max(4, Math.round(rh * (0.12 + 0.08 * hash01(r, seed, 67))));
            for (let k = 0; k < len; k++) {
              const wy = attachY + k;
              const sway = Math.round(Math.sin(k * 0.55 + r * 1.7 + ctx.evalCtx.t * TAU) * 1.1);
              const wx = rx0 + sway;
              const wSpan = k < len * 0.55 ? 1 : 0;
              for (let dx = 0; dx <= wSpan; dx++) {
                writeRockPx(wx + dx, wy, -0.2, 0.3, 0.92, rockRamp, rockRId, baseH - 36, -0.25, 20, 3);
              }
            }
          }
        }
        // 左右に漂う 3×2 / 2×2 衛星小岩（孤立 1px ゼロ）
        const satSpecs: readonly [number, number, number, number][] = [
          [Math.round(x0 + rw * 0.14), Math.round(y0 + rh * 0.72), 3, 2],
          [Math.round(x0 + rw * 0.8), Math.round(y0 + rh * 0.66), 3, 3],
        ];
        for (let s = 0; s < satSpecs.length; s++) {
          const [sx, sy, sw, sh] = satSpecs[s]!;
          const sBob = bobAmp > 0 ? Math.round(Math.sin(ctx.evalCtx.t * TAU + s * 2.2) * Math.max(1, bobAmp * 0.7)) : 0;
          for (let dy = 0; dy < sh; dy++) {
            for (let dx = 0; dx < sw; dx++) {
              const nx = dx === 0 ? -0.55 : 0.45;
              const ny = dy === 0 ? -0.6 : 0.45;
              const nz = Math.sqrt(Math.max(0.2, 1 - nx * nx - ny * ny));
              writeRockPx(sx + dx, sy + dy + sBob, nx, ny, nz, rockRamp, rockRId, baseH - 22, 0, 40, 4);
            }
          }
        }
      }
    } else if (style === "cliff") {
      // 層理断崖壁（左または中央から迫り出す角張った段差断崖＋天板草）
      const topY = y0 + Math.max(2, Math.round(rh * 0.12));
      for (let py = topY; py < y0 + rh; py++) {
        const v = (py - topY) / Math.max(1, y0 + rh - topY);
        const shelf = Math.floor(v * 5) / 5;
        const ledgeOffset = Math.sin(shelf * Math.PI * 3.5 + seed) * rw * 0.1;
        const cliffRight = x0 + rw * (0.86 - v * 0.08) + ledgeOffset + (valueNoise1D(py * 0.25, seed + 19) - 0.5) * 4;
        const cliffLeft = x0 + Math.max(0, (valueNoise1D(py * 0.2, seed + 7) - 0.5) * 3);
        for (let px = Math.floor(cliffLeft); px <= Math.floor(cliffRight); px++) {
          if (px < x0 || px >= x0 + rw) continue;
          const capWave = capThick + Math.round((valueNoise1D(px * 0.3, seed + 31) - 0.5) * 2.4);
          if (capThick > 0 && py <= topY + capWave) {
            const capV = (py - topY) / Math.max(1, capWave);
            writeRockPx(px, py, -0.15, -0.82 + capV * 0.4, 0.55, capRamp, capRId, baseH + 16, 0.08, 28, 5);
            continue;
          }
          const { f, seamDist } = sampleFacet(px, py);
          const nearFace = px > cliffRight - Math.max(4, rw * 0.18);
          const isShelfLine = strata > 0.15 && (py - topY) % Math.max(5, Math.round(rh / 5)) === 0;
          const isCrack = (cracks > 0.05 && seamDist < cracks * 1.15) || isShelfLine;
          const nx = nearFace ? 0.65 : f.nx * 0.65;
          const ny = isShelfLine ? -0.6 : f.ny * 0.55;
          const nz = Math.sqrt(Math.max(0.2, 1 - nx * nx - ny * ny));
          writeRockPx(
            px,
            py,
            nx,
            ny,
            nz,
            rockRamp,
            rockRId,
            baseH + (nearFace ? -10 : 8) + (isCrack ? -16 : 0),
            isCrack ? -0.32 : f.toneBias + (nearFace ? -0.18 : 0.06),
            44,
            4,
          );
        }
      }
    } else if (style === "boulder") {
      // 角張った多面体巨石（平坦な底面＋非対称な切り立ち稜線＋鋭利な面取りファセット＋頂上苔）
      const bBot = y0 + Math.round(rh * 0.88);
      const bTop = y0 + Math.round(rh * 0.18);
      const bH = Math.max(8, bBot - bTop);
      // 6 頂点の角張った実ピクセル多角形（左肩高く・右斜面が鋭く落ち・底面がどっしり接地）
      const poly: readonly [number, number][] = [
        [x0 + rw * 0.14, bBot],
        [x0 + rw * 0.08, bTop + bH * 0.56],
        [x0 + rw * (0.28 + 0.08 * hash01(1, seed, 71)), bTop + bH * 0.06],
        [x0 + rw * (0.62 + 0.08 * hash01(2, seed, 71)), bTop + bH * 0.02],
        [x0 + rw * 0.88, bTop + bH * 0.42],
        [x0 + rw * 0.92, bBot - bH * 0.12],
        [x0 + rw * 0.82, bBot],
      ];
      const pointInPoly = (px: number, py: number): boolean => {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const xi = poly[i]![0];
          const yi = poly[i]![1];
          const xj = poly[j]![0];
          const yj = poly[j]![1];
          if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
            inside = !inside;
          }
        }
        return inside;
      };
      // 3 大面取り稜線（左光面・中央正面・右影面）で角張った巨石ファセットを鮮明にする
      const ridgeX = cx + (hash01(3, seed, 73) - 0.5) * rw * 0.16;
      const shelfY = bTop + bH * 0.44;
      for (let py = y0; py < y0 + rh; py++) {
        for (let px = x0; px < x0 + rw; px++) {
          if (!pointInPoly(px + 0.5, py + 0.5)) continue;
          const uY = (py - bTop) / bH;
          const { f, seamDist } = sampleFacet(px, py);
          // 頂上平坦部＆左肩に沿った苔ブランケット
          const mossEdge = bTop + capThick * 1.5 + Math.round((valueNoise1D(px * 0.32, seed + 83) - 0.5) * 3.5);
          if (capThick > 0 && py <= mossEdge && px < x0 + rw * 0.74) {
            const capV = Math.max(0, (py - bTop) / Math.max(1, mossEdge - bTop));
            writeRockPx(px, py, (px - cx) / Math.max(1, rw) * 0.45, -0.82 + capV * 0.35, 0.5, capRamp, capRId, baseH + 18, 0.08, 28, 5);
            continue;
          }
          const isCrack = cracks > 0.05 && seamDist < cracks * 1.1;
          // 大きな切子面法線＋Voronoi 微細ファセット
          const macroNx = px < ridgeX - 2 ? -0.62 : px > ridgeX + 4 ? 0.72 : -0.12;
          const macroNy = py < shelfY ? -0.45 : py > bBot - 4 ? 0.55 : 0.08;
          let nx = macroNx * 0.65 + f.nx * 0.45;
          let ny = macroNy * 0.6 + f.ny * 0.45;
          const len = Math.hypot(nx, ny);
          if (len > 0.92) {
            nx = (nx / len) * 0.92;
            ny = (ny / len) * 0.92;
          }
          const nz = Math.sqrt(Math.max(0.2, 1 - nx * nx - ny * ny));
          writeRockPx(
            px,
            py,
            nx,
            ny,
            nz,
            rockRamp,
            rockRId,
            baseH + (1 - uY) * 20 + (isCrack ? -16 : 0),
            isCrack ? -0.34 : f.toneBias * 0.8,
            52,
            4,
          );
        }
      }
    } else if (style === "stalactite") {
      // 洞窟鍾乳石・石筍（縦リブ＆湿潤ハイライト付きの鋭い鉱物スピア群）
      const spearCount = Math.max(3, Math.round(rw / 9));
      const drawSpears = (fromTop: boolean): void => {
        for (let i = 0; i < spearCount; i++) {
          const sx = x0 + Math.round(((i + 0.5) / spearCount) * rw + (hash01(i, seed + (fromTop ? 1 : 9), 13) - 0.5) * 3);
          const baseHalfW = Math.max(2.5, (rw / spearCount) * (0.45 + 0.25 * hash01(i, seed + (fromTop ? 2 : 10), 17)));
          const maxLen = Math.round(
            rh * (direction === "both" ? 0.36 : 0.76) * (0.55 + 0.55 * hash01(i, seed + (fromTop ? 3 : 11), 23)),
          );
          for (let step = 0; step < maxLen; step++) {
            const u = step / Math.max(1, maxLen - 1);
            const py = fromTop ? y0 + step : y0 + rh - 1 - step;
            // 段差のある鉱物テーパー（先端 1.1px 以上で孤立点ゼロ）
            const rib = 1 + strata * 0.16 * Math.sin(u * Math.PI * 5 + i);
            const curHalf = Math.max(0.85, baseHalfW * Math.pow(1 - u, 1.18) * rib);
            const minX = Math.max(x0, Math.floor(sx - curHalf));
            const maxX = Math.min(x0 + rw - 1, Math.ceil(sx + curHalf));
            for (let px = minX; px <= maxX; px++) {
              const relX = (px - sx) / Math.max(0.8, curHalf);
              if (Math.abs(relX) > 1) continue;
              // 縦フルート稜線法線（左側明・右側暗の鋭い鉱物柱）
              const nx = Math.max(-0.92, Math.min(0.92, relX * 0.88 + Math.sin(relX * Math.PI * 2) * 0.14));
              const ny = fromTop ? 0.28 * u : -0.28 * u;
              const nz = Math.sqrt(Math.max(0.2, 1 - nx * nx - ny * ny));
              const wetSpec = Math.abs(relX + 0.32) < 0.25 ? 165 : 70;
              writeRockPx(px, py, nx, ny, nz, rockRamp, rockRId, baseH - u * 24 + (1 - Math.abs(relX)) * 18, 0.04, wetSpec, 4);
            }
          }
        }
      };
      if (direction === "down" || direction === "both") drawSpears(true);
      if (direction === "up" || direction === "both") drawSpears(false);
    } else {
      // basalt: ジャイアンツ・コーズウェイ風 六角柱状節理（段違いの平頂石柱＋3面ファセット法線）
      const colW = Math.max(6, Math.round(rw / 6));
      const numCols = Math.max(3, Math.ceil(rw / colW) + 1);
      // 奥から手前へ 2 列重ねて立体テラス感を出す
      for (let row = 0; row < 2; row++) {
        for (let c = 0; c < numCols; c++) {
          const offset = row === 0 ? Math.round(colW * 0.5) : 0;
          const cxCol = x0 + c * colW + offset;
          const halfC = Math.max(3, Math.floor(colW * 0.52));
          const hFrac =
            (row === 0 ? 0.68 : 0.48) + 0.28 * hash01(c, seed + row * 19, 43) - Math.abs(c / numCols - 0.5) * 0.18;
          const topY = y0 + Math.max(2, Math.round(rh * (1 - Math.max(0.25, Math.min(0.92, hFrac)))));
          const capH = Math.max(2, Math.round(halfC * 0.55));
          const botY = y0 + rh - 1;

          for (let py = topY; py <= botY; py++) {
            for (let px = cxCol - halfC; px <= cxCol + halfC; px++) {
              if (px < x0 || px >= x0 + rw) continue;
              const relX = (px - cxCol) / Math.max(1, halfC);
              const absX = Math.abs(relX);
              // 六角平頂キャップ（菱形・六角パース）
              if (py < topY + capH) {
                const topV = (py - topY) / Math.max(1, capH);
                const hexCut = 1 - Math.abs(topV - 0.5) * 0.55;
                if (absX > hexCut) continue;
                const useCap = capThick > 0 && row === 1 && hash01(c, seed, 77) < 0.65;
                const rampUse = useCap ? capRamp : rockRamp;
                const rIdUse = useCap ? capRId : rockRId;
                writeRockPx(px, py, relX * 0.18, -0.88, 0.42, rampUse, rIdUse, baseH + 22 - row * 12, 0.14, 58, 5);
              } else {
                // 垂直 3 面ファセット（左斜め面・正面・右斜め面）
                const isJoint = absX > 0.88;
                const isHorizontalCrack = strata > 0.25 && (py - topY) % Math.max(7, colW + 2) === 0;
                const nx = relX < -0.38 ? -0.78 : relX > 0.38 ? 0.78 : 0.04;
                const ny = isHorizontalCrack ? -0.45 : 0.05;
                const nz = Math.sqrt(Math.max(0.25, 1 - nx * nx - ny * ny));
                const toneOff = isJoint || isHorizontalCrack ? -0.3 : row === 0 ? -0.1 : 0.02;
                writeRockPx(
                  px,
                  py,
                  nx,
                  ny,
                  nz,
                  rockRamp,
                  rockRId,
                  baseH + (row === 1 ? 8 : -8) - (isJoint ? 14 : 0),
                  toneOff,
                  48,
                  4,
                );
              }
            }
          }
        }
      }
    }

    return out;
  },
});
