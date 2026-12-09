// Phase 28: vfx.explosion（104 番目ノード）— アーケード 2D 級 4 段階ピクセル爆発コレオグラフィジェネレータ。
// 白閃光→立体入道炎球＆飛散火花→影面付き黒煙膨張＆ディザ崩壊→残燼を 1 ノードで描画。球塊 3D 法線 normalOverride ＆温度連動 emissiveMap 完備。

import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { DITHER_MODES, ditherThreshold, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const EXPLOSION_STYLES = ["fireball", "plasma", "holy", "smokePlume"] as const;
export type ExplosionStyle = (typeof EXPLOSION_STYLES)[number];

const TAU = Math.PI * 2;

const DEFAULT_FIRE_RAMPS: Record<ExplosionStyle, readonly Rgba[]> = {
  fireball: [
    [146, 30, 26, 255],
    [228, 92, 24, 255],
    [255, 198, 56, 255],
    [255, 252, 218, 255],
  ],
  plasma: [
    [76, 30, 146, 255],
    [164, 54, 224, 255],
    [72, 218, 255, 255],
    [238, 254, 255, 255],
  ],
  holy: [
    [164, 108, 34, 255],
    [240, 184, 68, 255],
    [255, 238, 152, 255],
    [255, 255, 244, 255],
  ],
  smokePlume: [
    [118, 44, 28, 255],
    [198, 98, 36, 255],
    [248, 186, 86, 255],
    [255, 238, 188, 255],
  ],
};

const DEFAULT_SMOKE_RAMPS: Record<ExplosionStyle, readonly Rgba[]> = {
  fireball: [
    [28, 22, 38, 255],
    [58, 46, 66, 255],
    [104, 86, 98, 255],
    [166, 142, 142, 255],
  ],
  plasma: [
    [20, 18, 44, 255],
    [46, 40, 88, 255],
    [88, 86, 146, 255],
    [152, 166, 214, 255],
  ],
  holy: [
    [48, 42, 68, 255],
    [96, 88, 118, 255],
    [162, 154, 178, 255],
    [230, 226, 236, 255],
  ],
  smokePlume: [
    [24, 24, 34, 255],
    [56, 56, 70, 255],
    [106, 106, 120, 255],
    [172, 170, 182, 255],
  ],
};

function encodeNormalByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
}

function easeOutCubic(x: number): number {
  const u = Math.max(0, Math.min(1, x));
  return 1 - (1 - u) * (1 - u) * (1 - u);
}

interface PuffSpec {
  ang: number;
  distFrac: number;
  radFrac: number;
  rise: number;
  z: number;
  coolDelay: number;
}

export default defineNode({
  type: "vfx.explosion",
  summary:
    "白閃光→立体入道炎球＆飛散火花→影面付き黒煙膨張＆秩序ディザ崩壊→残燼の 4 段階ピクセル爆発コレオグラフィ（fireball / plasma / holy / smokePlume）。球塊 3D 法線（normalOverride）＆温度連動 emissiveMap を同時出力する。",
  inputs: {
    in: { optional: true, doc: "任意の下地画像（省略時は透明キャンバスへ爆発のみ描く）" },
  },
  params: {
    style: p.enum({
      default: "fireball",
      options: EXPLOSION_STYLES,
      doc: "爆発スタイル（fireball=王道炎爆破 / plasma=電撃プラズマ爆散 / holy=黄金聖光爆発 / smokePlume=重厚黒煙メイン爆風）。",
    }),
    cx: p.int({ default: -1, min: -1, max: 512, hardMin: -64, hardMax: 1024, doc: "爆発中心 X（負値でキャンバス中央）。" }),
    cy: p.int({ default: -1, min: -1, max: 512, hardMin: -64, hardMax: 1024, doc: "爆発中心 Y（負値でキャンバス中央）。" }),
    radius: p.number({ default: 22, min: 6, max: 120, hardMin: 4, hardMax: 256, doc: "爆発ピーク時の最大半径（px）。" }),
    progress: p.number({
      default: -1,
      min: -1,
      max: 1,
      hardMin: -1,
      hardMax: 1,
      doc: "爆発進行度（0..1。負値でアニメ進行度 t を自動適用して全 4 段階コレオグラフィを再生）。",
    }),
    fireRamp: p.ramp({ default: "", doc: "炎・閃光の 4 段階温度ランプ（深紅→橙→黄→白熱）。省略時はスタイル既定。" }),
    smokeRamp: p.ramp({ default: "", doc: "爆煙の 4 段階陰影ランプ（暗影→灰煙→明煙）。省略時はスタイル既定。" }),
    sparks: p.int({ default: 8, min: 0, max: 16, hardMin: 0, hardMax: 32, doc: "放射状に飛散する 2〜4px 火花筋の本数。" }),
    shockRing: p.bool({ default: true, doc: "初期起爆フェーズに広がる鋭い衝撃波リングを描く。" }),
    dither: p.enum({ default: "bayer4", options: DITHER_MODES, doc: "崩壊フェーズの秩序ディザ方式（半透明ゼロ）。" }),
    emissive: p.int({ default: 245, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "炎球・閃光・火花の HD-2D 自発光強度。" }),
    writeNormal: p.bool({ default: true, doc: "入道炎球・爆煙の立体球塊 3D 法線を normalOverride へ書き出す。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "爆煙塊・火花角度の決定論シード。" }),
  },
  example: {
    style: "fireball",
    radius: 22,
    sparks: 8,
    shockRing: true,
    emissive: 245,
  },
  execute(ctx) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const src = ctx.input("in");
    const out = src ? src.clone() : new PixelBuffer(cw, ch);

    const style = ctx.enumVal("style") as ExplosionStyle;
    const rawCx = ctx.int("cx");
    const rawCy = ctx.int("cy");
    const cx = rawCx >= 0 ? rawCx : Math.round(cw * 0.5);
    const cy = rawCy >= 0 ? rawCy : Math.round(ch * 0.52);
    const maxR = Math.max(4, ctx.number("radius"));
    const rawProg = ctx.number("progress");
    const prog = Math.max(0, Math.min(1, rawProg >= 0 ? rawProg : ctx.evalCtx.t));

    const fireRes = ctx.ramp("fireRamp");
    const fireRamp: readonly Rgba[] =
      fireRes.ramp && fireRes.ramp.colors.length >= 2 ? fireRes.ramp.colors : DEFAULT_FIRE_RAMPS[style];
    const smokeRes = ctx.ramp("smokeRamp");
    const smokeRamp: readonly Rgba[] =
      smokeRes.ramp && smokeRes.ramp.colors.length >= 2 ? smokeRes.ramp.colors : DEFAULT_SMOKE_RAMPS[style];

    const sparkCount = Math.max(0, ctx.int("sparks"));
    const shockRing = ctx.bool("shockRing");
    const dither = ctx.enumVal("dither") as DitherMode;
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const writeNormal = ctx.bool("writeNormal");
    const seed = ctx.int("seed");

    const dstNorm = writeNormal ? out.ensureNormalOverride() : null;
    const depthBuf = new Float32Array(cw * ch).fill(-1e6);

    const pick = (ramp: readonly Rgba[], v: number): Rgba => {
      const idx = Math.max(0, Math.min(ramp.length - 1, Math.round(Math.max(0, Math.min(1, v)) * (ramp.length - 1))));
      return ramp[idx]!;
    };

    const plotVol = (
      px: number,
      py: number,
      z: number,
      col: Rgba,
      nx: number,
      ny: number,
      nz: number,
      hVal: number,
      emVal: number,
      layerId = 6,
    ): void => {
      if (px < 0 || px >= cw || py < 0 || py >= ch) return;
      const idx = py * cw + px;
      if (z < depthBuf[idx]!) return;
      depthBuf[idx] = z;
      out.setPixel(px, py, [col[0], col[1], col[2], 255], 0, Math.max(1, Math.min(255, Math.round(hVal))), layerId);
      if (emVal > 0) out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, Math.min(255, Math.round(emVal)));
      if (dstNorm) {
        const dp = idx * 4;
        dstNorm[dp] = encodeNormalByte(nx);
        dstNorm[dp + 1] = encodeNormalByte(ny);
        dstNorm[dp + 2] = encodeNormalByte(nz);
        dstNorm[dp + 3] = 255;
      }
    };

    // 11 個の立体入道雲・炎塊パフ構成（外周リング 7 + 内側コア 4）
    const puffs: PuffSpec[] = [];
    for (let i = 0; i < 7; i++) {
      const ang = (i / 7) * TAU + (hash01(i, seed, 11) - 0.5) * 0.45 - Math.PI * 0.5;
      puffs.push({
        ang,
        distFrac: 0.46 + 0.24 * hash01(i, seed, 17),
        radFrac: 0.34 + 0.14 * hash01(i, seed, 23),
        rise: 0.14 + 0.12 * hash01(i, seed, 29),
        z: 1.0 + (i % 3) * 0.4,
        coolDelay: 0.08 * hash01(i, seed, 31),
      });
    }
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * TAU + 0.4;
      puffs.push({
        ang,
        distFrac: i === 0 ? 0.04 : 0.22 + 0.1 * hash01(i, seed, 41),
        radFrac: i === 0 ? 0.48 : 0.36,
        rise: 0.08,
        z: 3.5 + i * 0.25,
        coolDelay: 0.16 + i * 0.03,
      });
    }

    // 1. 初期衝撃波リング（Stage 1-2 のみ: prog 0.04..0.38 で鋭く広がり消える）
    if (shockRing && prog >= 0.04 && prog <= 0.38) {
      const u = (prog - 0.04) / 0.34;
      const ringR = maxR * (0.42 + 0.66 * easeOutCubic(u));
      const ringW = Math.max(0.85, 1.55 * (1 - u * 0.6));
      const minY = Math.max(0, Math.floor(cy - ringR - ringW - 1));
      const maxY = Math.min(ch - 1, Math.ceil(cy + ringR + ringW + 1));
      const minX = Math.max(0, Math.floor(cx - ringR - ringW - 1));
      const maxX = Math.min(cw - 1, Math.ceil(cx + ringR + ringW + 1));
      const ringCol = pick(fireRamp, Math.max(0.42, 0.95 - u * 0.55));
      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const d = Math.hypot(px - cx, py - cy);
          const band = Math.abs(d - ringR);
          if (band <= ringW) {
            const thr = dither === "none" ? 0.5 : ditherThreshold(dither, px, py);
            const fade = (1 - band / ringW) * (1 - u * 0.65);
            if (fade > 0.38 || fade * 1.25 > thr) {
              plotVol(px, py, 0.2, ringCol, 0, 0, 1, 160, emissiveVal * (1 - u * 0.55), 4);
            }
          }
        }
      }
    }

    // 2. 放射飛散火花筋（Stage 1-3: 2〜4px 連続ストロークで孤立点ゼロ）
    if (sparkCount > 0 && prog >= 0.08 && prog <= 0.88) {
      const u = (prog - 0.08) / 0.8;
      const reach = easeOutCubic(u);
      for (let i = 0; i < sparkCount; i++) {
        const ang = (i / sparkCount) * TAU + (hash01(i, seed, 59) - 0.5) * 0.42;
        const speedMul = 0.72 + 0.42 * hash01(i, seed, 61);
        const headDist = maxR * (0.28 + 0.92 * reach * speedMul);
        const streakLen = Math.max(2, Math.round((4.5 - u * 2.5) * speedMul));
        const grav = u * u * maxR * 0.22;
        const colHead = pick(fireRamp, Math.max(0.45, 1 - u * 0.65));
        const colTail = pick(fireRamp, Math.max(0.1, 0.65 - u * 0.55));
        for (let s = 0; s < streakLen; s++) {
          const dS = headDist - s * 1.1;
          const sx = Math.round(cx + Math.cos(ang) * dS);
          const sy = Math.round(cy + Math.sin(ang) * dS + grav);
          const c = s === 0 ? colHead : colTail;
          plotVol(sx, sy, 0.6, c, Math.cos(ang) * 0.4, Math.sin(ang) * 0.4, 0.85, 175, emissiveVal * (1 - u * 0.55), 5);
        }
      }
    }

    // 3. 立体入道炎球＆爆煙パフ（Stage 1〜4 連続変形＋秩序ディザ崩壊）
    const expand = easeOutCubic(Math.min(1, prog * 1.45));
    const puffScale = prog < 0.14 ? 0.42 + (prog / 0.14) * 0.58 : 1.0 + Math.max(0, prog - 0.14) * 0.26;
    const smokeBias = style === "smokePlume" ? 0.34 : 0;

    for (let i = 0; i < puffs.length; i++) {
      const pf = puffs[i]!;
      const dist = maxR * pf.distFrac * expand;
      const risePx = prog * prog * maxR * pf.rise * 2.1;
      const pcx = cx + Math.cos(pf.ang) * dist;
      const pcy = cy + Math.sin(pf.ang) * dist - risePx;
      const pr = Math.max(2.5, maxR * pf.radFrac * puffScale * (prog > 0.75 ? 1 - (prog - 0.75) * 0.45 : 1));

      // パフのローカル温度（1.0=白熱閃光 → 0.5=橙炎 → 0.0=冷却黒煙）
      const temp = Math.max(0, Math.min(1, 1.08 - (prog + smokeBias - pf.coolDelay) * 1.55));
      // 崩壊浸食率（Stage 4: prog > 0.60 で内側から大きくえぐれ三日月状の塊煙へ崩壊）
      const erode = prog > 0.6 ? Math.min(0.92, (prog - 0.6) / 0.4) : 0;

      const minY = Math.max(0, Math.floor(pcy - pr - 1));
      const maxY = Math.min(ch - 1, Math.ceil(pcy + pr + 1));
      const minX = Math.max(0, Math.floor(pcx - pr - 1));
      const maxX = Math.min(cw - 1, Math.ceil(pcx + pr + 1));

      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const ux = (px - pcx) / pr;
          const uy = (py - pcy) / pr;
          const d2 = ux * ux + uy * uy;
          if (d2 > 1.0) continue;

          // 崩壊フェーズ：内側から三日月リング状にくり抜く（アーケード 2D 煙崩壊スタイル）
          if (erode > 0) {
            const cutX = ux - 0.18;
            const cutY = uy - 0.22;
            const innerHole = Math.hypot(cutX, cutY);
            if (innerHole < erode * 0.86) continue;
            const cellX = px >> 1;
            const cellY = py >> 1;
            const thr = dither === "none" ? 0.5 : ditherThreshold(dither, cellX, cellY);
            if (erode > 0.45 && (erode - 0.35) * 1.2 > thr + Math.sqrt(d2) * 0.35) continue;
          }

          const nx = ux * 0.86;
          const ny = uy * 0.86;
          const nz = Math.sqrt(Math.max(0.18, 1 - Math.min(0.88, d2 * 0.88)));
          const ndl = Math.max(0, nx * -0.58 + ny * -0.7 + nz * 0.44);

          // 中心方向からの内照（爆発中心が熱い間は煙の裏側をオレンジに照らす）
          const toCenterDist = Math.hypot(px - cx, py - cy) / Math.max(1, maxR);
          const innerHeat = Math.max(0, 1 - toCenterDist * 1.05) * Math.max(0, 1 - prog * 1.32);

          let col: Rgba;
          let em = 0;
          if (temp > 0.32 || innerHeat > 0.42) {
            // 炎球パフ：深紅外縁→橙中層→黄明部→白熱中心コアの 4 段階立体入道シェーディング
            const fireTone = Math.max(
              0.04,
              Math.min(1, temp * 0.48 + ndl * 0.42 + nz * 0.16 + innerHeat * 0.32 - (1 - nz) * 0.26),
            );
            col = pick(fireRamp, fireTone);
            em = emissiveVal * Math.min(1, 0.38 + fireTone * 0.68);
          } else {
            // 立体黒煙パフ：左上光源のボリューム陰影＋内部残燼の赤み
            const smokeTone = Math.max(0, Math.min(1, 0.08 + ndl * 0.88 + nz * 0.1));
            col = innerHeat > 0.22 ? pick(fireRamp, 0.22) : pick(smokeRamp, smokeTone);
            em = innerHeat > 0.22 ? emissiveVal * 0.48 : 0;
          }

          plotVol(px, py, pf.z + nz * 0.8, col, nx, ny, nz, 185 + nz * 60, em, 6);
        }
      }
    }

    // 4. Stage 1 起爆閃光コア＆8 芒テーパースターグレア（prog <= 0.22）
    if (prog <= 0.22) {
      const fEnv = 1 - prog / 0.22;
      const coreR = maxR * (0.24 + 0.28 * fEnv);
      const flareLen = Math.round(maxR * (0.68 + 0.45 * fEnv));
      const whiteHot = pick(fireRamp, 1.0);
      const flareMid = pick(fireRamp, 0.68);
      const flareEdge = pick(fireRamp, 0.28);
      for (let py = Math.max(0, Math.floor(cy - flareLen)); py <= Math.min(ch - 1, Math.ceil(cy + flareLen)); py++) {
        for (let px = Math.max(0, Math.floor(cx - flareLen)); px <= Math.min(cw - 1, Math.ceil(cx + flareLen)); px++) {
          const dx = px - cx;
          const dy = py - cy;
          const d = Math.hypot(dx, dy);
          if (d <= coreR) {
            const cFrac = 1 - d / Math.max(1, coreR);
            const cCol = cFrac > 0.38 ? whiteHot : cFrac > 0.16 ? flareMid : flareEdge;
            plotVol(px, py, 9.5, cCol, (dx / Math.max(1, coreR)) * 0.4, (dy / Math.max(1, coreR)) * 0.4, 0.9, 250, 255, 8);
          } else {
            const ax = Math.abs(dx);
            const ay = Math.abs(dy);
            const mainAxis = Math.min(ax, ay);
            const mainLen = Math.max(ax, ay);
            const diagDiff = Math.abs(ax - ay);
            const diagLen = (ax + ay) * 0.707;
            const mainTap = (1 - mainLen / Math.max(1, flareLen)) * 2.2;
            const diagTap = (1 - diagLen / Math.max(1, flareLen * 0.68)) * 1.4;
            if (mainLen <= flareLen && mainAxis <= mainTap) {
              const frac = 1 - mainLen / Math.max(1, flareLen);
              plotVol(px, py, 9.2, frac > 0.48 ? whiteHot : flareMid, 0, 0, 1, 245, emissiveVal, 8);
            } else if (diagLen <= flareLen * 0.68 && diagDiff <= diagTap) {
              plotVol(px, py, 9.1, flareMid, 0, 0, 1, 240, emissiveVal * 0.85, 8);
            }
          }
        }
      }
    }

    return out;
  },
});
