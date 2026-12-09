// Phase 27: draw.sky（記念すべき 100 番目ノード）— 天球・星空・天の川・月・日食・オーロラ・夕焼け・星雲ジェネレータ。
// 5 スタイル × 横シームレス tile 対応 × 月齢/太陽/コロナ × 完全ループ極光＆星瞬き × HD-2D emissiveMap 自動出力。

import { hash01, posMod } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { DITHER_MODES, ditherThreshold, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const SKY_STYLES = ["starryNight", "aurora", "eclipse", "sunset", "nebula"] as const;
export type SkyStyle = (typeof SKY_STYLES)[number];

const TAU = Math.PI * 2;

const DEFAULT_SKY_RAMPS: Record<SkyStyle, readonly Rgba[]> = {
  starryNight: [
    [10, 12, 30, 255],
    [18, 24, 54, 255],
    [30, 44, 86, 255],
    [52, 74, 122, 255],
  ],
  aurora: [
    [8, 12, 28, 255],
    [14, 26, 52, 255],
    [22, 46, 78, 255],
    [38, 70, 102, 255],
  ],
  eclipse: [
    [10, 8, 22, 255],
    [26, 16, 42, 255],
    [58, 28, 56, 255],
    [104, 48, 62, 255],
  ],
  sunset: [
    [34, 26, 72, 255],
    [98, 44, 96, 255],
    [194, 78, 92, 255],
    [244, 146, 86, 255],
    [255, 214, 128, 255],
  ],
  nebula: [
    [9, 8, 24, 255],
    [20, 14, 46, 255],
    [34, 22, 68, 255],
    [48, 32, 92, 255],
  ],
};

const DEFAULT_ACCENT_RAMPS: Record<SkyStyle, readonly Rgba[]> = {
  starryNight: [
    [34, 48, 92, 255],
    [58, 80, 134, 255],
    [98, 128, 186, 255],
    [168, 198, 238, 255],
  ],
  aurora: [
    [28, 118, 118, 255],
    [56, 224, 168, 255],
    [118, 248, 214, 255],
    [162, 118, 238, 255],
  ],
  eclipse: [
    [148, 62, 46, 255],
    [226, 128, 60, 255],
    [255, 204, 112, 255],
    [255, 248, 224, 255],
  ],
  sunset: [
    [172, 68, 94, 255],
    [234, 122, 94, 255],
    [255, 192, 114, 255],
    [255, 240, 184, 255],
  ],
  nebula: [
    [98, 36, 134, 255],
    [186, 66, 162, 255],
    [72, 188, 234, 255],
    [214, 242, 255, 255],
  ],
};

const DEFAULT_CELESTIAL_COLORS: Record<SkyStyle, Rgba> = {
  starryNight: [248, 244, 220, 255],
  aurora: [236, 246, 255, 255],
  eclipse: [255, 244, 204, 255],
  sunset: [255, 234, 156, 255],
  nebula: [238, 248, 255, 255],
};

function valueNoise2DPeriodic(x: number, y: number, periodX: number, seed: number): number {
  const px = periodX > 0 ? posMod(x, periodX) : x;
  const xi = Math.floor(px);
  const yi = Math.floor(y);
  const fx = px - xi;
  const fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = periodX > 0 ? posMod(xi, periodX) : xi;
  const x1 = periodX > 0 ? posMod(xi + 1, periodX) : xi + 1;
  const n00 = hash01(x0, yi, seed, 19);
  const n10 = hash01(x1, yi, seed, 19);
  const n01 = hash01(x0, yi + 1, seed, 19);
  const n11 = hash01(x1, yi + 1, seed, 19);
  const a = n00 + (n10 - n00) * ux;
  const b = n01 + (n11 - n01) * ux;
  return a + (b - a) * uy;
}

function fbmPeriodic(x: number, y: number, basePeriodX: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.55;
  let norm = 0;
  let freq = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise2DPeriodic(x * freq, y * freq, basePeriodX > 0 ? basePeriodX * freq : 0, seed + o * 73);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return norm > 0 ? sum / norm : 0.5;
}

function sampleRampDithered(
  ramp: readonly Rgba[],
  value: number,
  x: number,
  y: number,
  dither: DitherMode,
): Rgba {
  const n = ramp.length;
  if (n <= 1) return ramp[0]!;
  const clamped = Math.max(0, Math.min(1, value));
  const scaled = clamped * (n - 1);
  const lo = Math.min(n - 2, Math.floor(scaled));
  const frac = scaled - lo;
  const thr = dither === "none" ? 0.5 : ditherThreshold(dither, x, y);
  return ramp[frac > thr ? lo + 1 : lo]!;
}

export default defineNode({
  type: "draw.sky",
  summary:
    "星空・天の川（starryNight）・うねる極光カーテン（aurora）・皆既日食コロナ（eclipse）・帯状夕焼け（sunset）・幻想星雲（nebula）を、月齢・太陽・横シームレス（tile）・完全ループ・HD-2D 自発光（emissiveMap）付きで描く天球背景ジェネレータ。",
  inputs: {
    in: { optional: true, doc: "任意の下地（省略時は透明キャンバスへ新規描画）" },
  },
  params: {
    style: p.enum({
      default: "aurora",
      options: SKY_STYLES,
      doc: "天球スタイル（starryNight / aurora / eclipse / sunset / nebula）。",
    }),
    x: p.int({ default: 0, min: 0, max: 512, hardMin: -128, hardMax: 1024, doc: "描画領域の左上 X（px）。" }),
    y: p.int({ default: 0, min: 0, max: 512, hardMin: -128, hardMax: 1024, doc: "描画領域の左上 Y（px）。" }),
    w: p.int({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "描画領域の幅（負値でキャンバス全幅）。" }),
    h: p.int({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "描画領域の高さ（負値でキャンバス全高）。" }),
    skyRamp: p.ramp({ default: "", doc: "天頂（暗）→地平線（明）の空グラデーションランプ（省略時はスタイル既定）。" }),
    accentRamp: p.ramp({ default: "", doc: "オーロラ・天の川・日食コロナ・夕焼け霞・星雲ガスの強調ランプ（省略時はスタイル既定）。" }),
    celestial: p.bool({ default: true, doc: "月・日食・夕日などの天体を描くか。" }),
    celestialX: p.int({ default: -1, min: -1, max: 512, hardMin: -64, hardMax: 1024, doc: "天体の中心 X（負値でスタイル最適位置）。" }),
    celestialY: p.int({ default: -1, min: -1, max: 512, hardMin: -64, hardMax: 1024, doc: "天体の中心 Y（負値でスタイル最適位置）。" }),
    celestialRadius: p.int({ default: 7, min: 3, max: 40, hardMin: 2, hardMax: 128, doc: "月・太陽・日食ディスクの半径（px）。" }),
    moonPhase: p.number({
      default: 0.45,
      min: -1,
      max: 1,
      hardMin: -1,
      hardMax: 1,
      doc: "月齢（1.0=満月クレーター、0.45=三日月、-0.45=逆三日月、0=新月）。starryNight / aurora / nebula で有効。",
    }),
    celestialColor: p.color({ default: "", optional: true, doc: "天体本体・コロナの主色（省略時はスタイル既定）。" }),
    stars: p.number({ default: 0.65, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "星空・瞬く十字星の密度（0..1）。" }),
    twinkle: p.bool({ default: true, doc: "ループアニメーション t に合わせて十字星を滑らかに瞬かせる。" }),
    auroraBands: p.int({ default: 2, min: 1, max: 5, hardMin: 1, hardMax: 8, doc: "aurora スタイル時の極光カーテン本数。" }),
    auroraSpeed: p.int({ default: 1, min: 0, max: 4, hardMin: 0, hardMax: 8, doc: "オーロラ・星雲・コロナ揺らぎの 1 ループあたり整数周期数。" }),
    dither: p.enum({
      default: "bayer4",
      options: DITHER_MODES,
      doc: "空グラデーション・オーロラ・星雲境界のディザ方式。",
    }),
    tile: p.bool({ default: true, doc: "横方向に継ぎ目なくシームレスループさせる（パララックス背景向け）。" }),
    emissive: p.int({ default: 195, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "天体・オーロラ・星・星雲コアの HD-2D 自発光強度。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "星配置・星雲・オーロラ形状の決定論シード。" }),
  },
  example: {
    style: "aurora",
    celestial: true,
    moonPhase: 0.45,
    auroraBands: 2,
    stars: 0.7,
    dither: "bayer4",
    tile: true,
  },
  execute(ctx) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const src = ctx.input("in");
    const out = src ? src.clone() : new PixelBuffer(cw, ch);

    const style = ctx.enumVal("style") as SkyStyle;
    const x0 = Math.max(0, ctx.int("x"));
    const y0 = Math.max(0, ctx.int("y"));
    const rw = ctx.int("w") < 0 ? cw - x0 : Math.min(cw - x0, ctx.int("w"));
    const rh = ctx.int("h") < 0 ? ch - y0 : Math.min(ch - y0, ctx.int("h"));
    if (rw <= 0 || rh <= 0) return out;

    const skyRampRes = ctx.ramp("skyRamp");
    const skyRamp: readonly Rgba[] =
      skyRampRes.ramp && skyRampRes.ramp.colors.length >= 2 ? skyRampRes.ramp.colors : DEFAULT_SKY_RAMPS[style];
    const accRampRes = ctx.ramp("accentRamp");
    const accRamp: readonly Rgba[] =
      accRampRes.ramp && accRampRes.ramp.colors.length >= 2 ? accRampRes.ramp.colors : DEFAULT_ACCENT_RAMPS[style];

    const showCelestial = ctx.bool("celestial");
    const rawCx = ctx.int("celestialX");
    const rawCy = ctx.int("celestialY");
    const cRad = Math.max(2, ctx.int("celestialRadius"));
    const moonPhase = ctx.number("moonPhase");
    const cCol = ctx.color("celestialColor") ?? DEFAULT_CELESTIAL_COLORS[style];
    const starDensity = Math.max(0, Math.min(1, ctx.number("stars")));
    const twinkle = ctx.bool("twinkle");
    const auroraBands = Math.max(1, ctx.int("auroraBands"));
    const auroraSpeed = Math.max(0, ctx.int("auroraSpeed"));
    const dither = ctx.enumVal("dither") as DitherMode;
    const tile = ctx.bool("tile");
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const seed = ctx.int("seed");

    const ph = ctx.evalCtx.t * auroraSpeed * TAU;
    const cx =
      rawCx >= 0
        ? rawCx
        : style === "eclipse" || style === "sunset"
          ? x0 + Math.round(rw * 0.5)
          : x0 + Math.round(rw * 0.76);
    const cy =
      rawCy >= 0
        ? rawCy
        : style === "sunset"
          ? y0 + Math.round(rh * 0.68)
          : style === "eclipse"
            ? y0 + Math.round(rh * 0.4)
            : y0 + Math.round(rh * 0.26);

    const periodX = tile ? 8 : 0;
    const invW = 1 / Math.max(1, rw);
    const invH = 1 / Math.max(1, rh);

    // 1. ベース空グラデーション + 天の川 / オーロラ / 星雲 / 夕焼け霞 / 日食コロナ
    for (let py = y0; py < y0 + rh; py++) {
      const ly = py - y0;
      const v = ly * invH;
      for (let px = x0; px < x0 + rw; px++) {
        const lx = px - x0;
        const u = lx * invW;
        const idx = py * cw + px;
        const thr = dither === "none" ? 0.5 : ditherThreshold(dither, px, py);

        // 垂直ベース空色
        let col = sampleRampDithered(skyRamp, Math.pow(v, style === "sunset" ? 1.15 : 1.35), px, py, dither);
        let em = 0;

        if (style === "starryNight") {
          // 繊細に斜め横断する天の川（淡い星塵クラウド＋暗黒リフト）
          const diag = tile
            ? Math.sin((u - v * 0.55) * TAU + 0.9) * 0.5 + 0.5
            : 1 - Math.min(1, Math.abs(v - (0.72 - u * 0.45)) * 2.8);
          const n = fbmPeriodic(u * 8, v * 5, periodX, 3, seed + 11);
          const rift = fbmPeriodic(u * 12 + 2.3, v * 8, tile ? 12 : 0, 2, seed + 47);
          const mw = Math.max(0, Math.pow(diag, 2.6) * (0.35 + 0.85 * n - 0.32 * rift) - 0.24);
          if (mw > 0.08 && mw * 1.15 > thr) {
            const acc = sampleRampDithered(accRamp, Math.min(0.88, mw * 1.15), px, py, dither);
            col = acc;
            em = Math.round(emissiveVal * Math.min(0.32, mw * 0.45));
          }
        } else if (style === "aurora") {
          // 複数層のうねる極光カーテン（縦筋フルート＋下端濃密・上方紫霞）
          let bestStrength = 0;
          let bestHeightFrac = 0;
          for (let b = 0; b < auroraBands; b++) {
            const bFrac = auroraBands === 1 ? 0.5 : b / (auroraBands - 1);
            const freq1 = b + 1;
            const freq2 = b + 2;
            const wavePhase = ph + b * 2.1 + seed * 0.7;
            const baseV =
              0.44 +
              bFrac * 0.14 +
              Math.sin(u * TAU * freq1 + wavePhase) * 0.09 +
              Math.cos(u * TAU * freq2 - wavePhase * 0.5) * 0.04;
            const curtainH = 0.34 + 0.07 * Math.sin(u * TAU * freq2 + wavePhase);
            if (v <= baseV + 0.02 && v >= baseV - curtainH) {
              const hFrac = Math.max(0, Math.min(1, (baseV - v) / curtainH));
              const flute =
                0.48 +
                0.52 *
                  Math.sin(
                    u * TAU * (8 + b * 4) + Math.sin(u * TAU * freq1 + wavePhase) * 2.4 + ph * (b % 2 === 0 ? 1 : -1),
                  );
              const edgeEnv = v > baseV ? Math.max(0, 1 - (v - baseV) / 0.02) : Math.pow(1 - hFrac, 0.92);
              const st = edgeEnv * (0.42 + 0.58 * flute) * (1 - bFrac * 0.22);
              if (st > bestStrength) {
                bestStrength = st;
                bestHeightFrac = hFrac;
              }
            }
          }
          if (bestStrength > 0.16 && bestStrength * 1.08 > thr) {
            const rampPos = Math.min(1, bestHeightFrac * 0.96 + (1 - bestStrength) * 0.12);
            col = sampleRampDithered(accRamp, rampPos, px, py, dither);
            em = Math.round(emissiveVal * Math.min(1, bestStrength * 1.1));
          }
        } else if (style === "nebula") {
          // 渦巻く宇宙星雲ガス＋暗黒塵レーン
          const warpX = fbmPeriodic(u * 4, v * 4, tile ? 4 : 0, 2, seed + 5) * 1.4;
          const warpY = fbmPeriodic(u * 4 + 3.1, v * 4 + 1.7, tile ? 4 : 0, 2, seed + 17) * 1.4;
          const swirl = ph > 0 ? Math.sin(ph) * 0.15 : 0;
          const gas = fbmPeriodic(u * 6 + warpX + swirl, v * 5 + warpY, tile ? 6 : 0, 3, seed + 31);
          const dust = fbmPeriodic(u * 8 - warpY, v * 7 + warpX, tile ? 8 : 0, 2, seed + 59);
          const bandMask = 1 - Math.abs(v - 0.5) * 1.15;
          const neb = Math.max(0, (gas * 1.25 - dust * 0.42) * Math.max(0.25, bandMask) - 0.18);
          if (neb > 0.1 && neb * 1.65 > thr) {
            col = sampleRampDithered(accRamp, Math.min(1, neb * 1.85), px, py, dither);
            em = Math.round(emissiveVal * Math.min(0.9, neb * 1.35));
          }
        } else if (style === "sunset") {
          // 地平線付近の水平薄雲＆太陽の黄金霞ストライプ
          const dxS = px - cx;
          const dyS = (py - cy) * 1.5;
          const sunGlow = Math.max(0, 1 - Math.hypot(dxS, dyS) / Math.max(10, cRad * 3.8));
          const streak = fbmPeriodic(u * 6 + (ph / TAU) * 2, v * 14, tile ? 6 : 0, 2, seed + 7);
          const hazeBand = v > 0.52 && v < 0.92 ? (1 - Math.abs(v - 0.72) / 0.2) * streak : 0;
          const glow = Math.max(sunGlow * 0.72, hazeBand * 0.85);
          if (glow > 0.22 && glow * 1.25 > thr) {
            col = sampleRampDithered(accRamp, Math.min(1, glow * 1.15), px, py, dither);
            em = Math.round(emissiveVal * Math.min(0.65, glow * 0.75));
          }
        } else if (style === "eclipse") {
          // 皆既日食の放射コロナ＆横長赤道ストリーマー翼
          const dx = px - cx;
          const dy = py - cy;
          const d = Math.hypot(dx, dy);
          if (d > cRad * 0.85) {
            const ang = Math.atan2(dy, dx);
            const eqWing = Math.pow(Math.abs(Math.cos(ang + 0.1)), 3);
            const rays =
              0.48 +
              0.34 * eqWing +
              0.14 * Math.sin(ang * 8 + ph) +
              0.1 * Math.cos(ang * 14 - ph);
            const maxCorona = cRad * (1.85 + 2.2 * eqWing);
            const falloff = Math.max(0, 1 - (d - cRad) / Math.max(4, maxCorona - cRad));
            const corona = falloff * falloff * (0.52 + 0.65 * rays);
            if (corona > 0.08 && corona * 1.45 > thr) {
              col = sampleRampDithered(accRamp, Math.min(1, corona * 1.35), px, py, dither);
              em = Math.round(emissiveVal * Math.min(1, corona * 1.4));
            }
          }
        }

        out.setPixel(px, py, col, 0, 20, 0);
        if (em > 0) out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, Math.min(255, em));
      }
    }

    // 2. 星空（瞬く十字星＋背景微星 — 全面塗りつぶし空の上なので孤立点警告 0）
    if (starDensity > 0 && style !== "sunset") {
      const starMult = style === "eclipse" ? 0.55 : style === "nebula" ? 1.15 : 1.0;
      const cell = 7;
      const gxCount = Math.max(2, Math.floor(rw / cell));
      const gyCount = Math.max(2, Math.floor(rh / cell));
      const starBright: Rgba = [252, 252, 255, 255];
      const starSoft: Rgba = accRamp[accRamp.length - 1] ?? [210, 228, 255, 255];
      const starDim: Rgba = accRamp[Math.max(0, accRamp.length - 2)] ?? [142, 168, 220, 255];

      for (let gy = 0; gy < gyCount; gy++) {
        for (let gx = 0; gx < gxCount; gx++) {
          const h0 = hash01(gx, gy, seed, 83);
          if (h0 > starDensity * 0.72 * starMult) continue;
          const sx = x0 + Math.min(rw - 1, gx * cell + Math.floor(hash01(gx, gy, seed, 89) * cell));
          const sy = y0 + Math.min(rh - 1, gy * cell + Math.floor(hash01(gx, gy, seed, 97) * cell));
          // 地平線付近は薄くする
          const vy = (sy - y0) * invH;
          if (vy > 0.88 && hash01(gx, gy, seed, 101) > 0.35) continue;
          // 日食ディスク内部には星を描かない
          if (showCelestial && Math.hypot(sx - cx, sy - cy) < cRad + 1.5) continue;

          const starPhase = hash01(gx, gy, seed, 107) * TAU;
          const tw = twinkle ? 0.5 + 0.5 * Math.sin(ctx.evalCtx.t * TAU + starPhase) : 0.8;
          const isHeroStar = hash01(gx, gy, seed, 113) < 0.24;

          if (isHeroStar) {
            const pIdx = sy * cw + sx;
            out.setPixel(sx, sy, starBright, 0, 30, 0);
            out.emissiveMap[pIdx] = Math.max(out.emissiveMap[pIdx]!, emissiveVal);
            // 瞬きに応じて 4 方向クロス光芒を伸縮
            if (tw > 0.42) {
              const armCol = tw > 0.78 ? starSoft : starDim;
              const armEm = Math.round(emissiveVal * (tw > 0.78 ? 0.75 : 0.45));
              const dirs: readonly [number, number][] = [
                [-1, 0],
                [1, 0],
                [0, -1],
                [0, 1],
              ];
              for (const [dx, dy] of dirs) {
                const nx = tile ? x0 + posMod(sx - x0 + dx, rw) : sx + dx;
                const ny = sy + dy;
                if (nx >= x0 && nx < x0 + rw && ny >= y0 && ny < y0 + rh) {
                  out.setPixel(nx, ny, armCol, 0, 28, 0);
                  const nIdx = ny * cw + nx;
                  out.emissiveMap[nIdx] = Math.max(out.emissiveMap[nIdx]!, armEm);
                }
              }
            }
          } else {
            const col = tw > 0.65 ? starSoft : starDim;
            out.setPixel(sx, sy, col, 0, 24, 0);
            const pIdx = sy * cw + sx;
            out.emissiveMap[pIdx] = Math.max(out.emissiveMap[pIdx]!, Math.round(emissiveVal * (0.4 + 0.35 * tw)));
          }
        }
      }
    }

    // 3. 天体描画（月齢クレーター満月/三日月・皆既日食＆ダイヤモンドリング・レトロ帯付き夕日）
    if (showCelestial) {
      const moonShadowCol: Rgba = [
        Math.round(cCol[0] * 0.74),
        Math.round(cCol[1] * 0.76),
        Math.round(cCol[2] * 0.84),
        255,
      ];
      const moonCoreCol: Rgba = [
        Math.min(255, Math.round(cCol[0] * 1.06)),
        Math.min(255, Math.round(cCol[1] * 1.04)),
        Math.min(255, Math.round(cCol[2] * 1.02)),
        255,
      ];
      const haloR = cRad + 3;
      const minY = Math.max(y0, cy - haloR - 2);
      const maxY = Math.min(y0 + rh - 1, cy + haloR + 2);
      const minX = Math.max(x0, cx - haloR - 2);
      const maxX = Math.min(x0 + rw - 1, cx + haloR + 2);

      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const dx = px - cx;
          const dy = py - cy;
          const d = Math.hypot(dx, dy);
          const idx = py * cw + px;
          const thr = dither === "none" ? 0.5 : ditherThreshold(dither, px, py);

          if (style === "eclipse") {
            // 漆黒の月本体＋極細黄金コロナリング＋右上ダイヤモンドリング閃光＆十字グレア
            if (d <= cRad - 0.6) {
              const umbra: Rgba = [8, 6, 18, 255];
              out.setPixel(px, py, umbra, 0, 40, 0);
              out.emissiveMap[idx] = 0;
            } else if (d <= cRad + 1.1) {
              out.setPixel(px, py, moonCoreCol, 0, 45, 0);
              out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, Math.min(255, emissiveVal + 45));
            }
            const drX = Math.round(cx + cRad * 0.72);
            const drY = Math.round(cy - cRad * 0.68);
            const ddx = Math.abs(px - drX);
            const ddy = Math.abs(py - drY);
            if (Math.hypot(ddx, ddy) <= 1.6 || (ddx === 0 && ddy <= 4) || (ddy === 0 && ddx <= 4)) {
              out.setPixel(px, py, [255, 255, 248, 255], 0, 50, 0);
              out.emissiveMap[idx] = 255;
            }
          } else if (style === "sunset") {
            if (d <= cRad) {
              const vSun = (dy + cRad) / Math.max(1, cRad * 2);
              const isCut = vSun > 0.58 && (py - cy) % 3 === 0;
              if (!isCut) {
                const sunCol =
                  vSun < 0.45
                    ? moonCoreCol
                    : sampleRampDithered(accRamp, Math.max(0.2, 1 - vSun * 0.85), px, py, dither);
                out.setPixel(px, py, sunCol, 0, 42, 0);
                out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, emissiveVal);
              }
            }
          } else {
            // 月（starryNight / aurora / nebula）
            const absP = Math.abs(moonPhase);
            const shiftX = (moonPhase >= 0 ? -1 : 1) * cRad * (0.25 + absP * 1.15);
            const shiftY = -cRad * 0.16;
            const inShadowCut = absP < 0.96 && Math.hypot(dx - shiftX, dy - shiftY) < cRad * 0.92;
            if (d <= cRad) {
              if (!inShadowCut) {
                const crater =
                  Math.hypot(dx + cRad * 0.25, dy - cRad * 0.18) < cRad * 0.24 ||
                  Math.hypot(dx - cRad * 0.28, dy + cRad * 0.26) < cRad * 0.18;
                const rimLight = dx * -0.5 + dy * -0.6 > cRad * 0.2;
                const col = crater ? moonShadowCol : rimLight ? moonCoreCol : cCol;
                out.setPixel(px, py, col, 0, 44, 0);
                out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, emissiveVal);
              }
            } else if (d <= haloR && !inShadowCut && style === "starryNight") {
              // 光っている月側だけに控えめな柔らかい月暈を添える
              const hFade = (1 - (d - cRad) / Math.max(1, haloR - cRad)) * 0.34;
              if (hFade > thr) {
                const hCol = skyRamp[skyRamp.length - 1] ?? cCol;
                out.setPixel(px, py, hCol, 0, 26, 0);
                out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, Math.round(emissiveVal * 0.3));
              }
            }
          }
        }
      }
    }

    return out;
  },
});
