import { darkenColor, lightenColor } from "../../graph/color";
import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { DITHER_MODES, ditherThreshold, PixelBuffer, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export const WATER_MODES = ["pond", "topDown", "side"] as const;
export type WaterMode = (typeof WATER_MODES)[number];

const DEFAULT_WATER_RAMP: readonly Rgba[] = [
  [22, 54, 108, 255],
  [36, 94, 158, 255],
  [64, 148, 196, 255],
  [124, 206, 228, 255],
];

const DEFAULT_LILY_RAMP: readonly Rgba[] = [
  [26, 78, 48, 255],
  [54, 134, 68, 255],
  [114, 188, 92, 255],
];

export default defineNode({
  type: "draw.water",
  summary:
    "岸辺の白波フォーム帯・完全ループの水平ピクセル水紋＆きらめき・浮き蓮葉＆睡蓮・深度グラデーション・高 Specular / 法線マップを一括生成する動的ピクセル水面ノード（pond / topDown / side 対応）。",
  inputs: {
    in: { optional: true, doc: "任意の下地（地面・岸辺・風景等。省略時は透明キャンバスへ水面のみ描く）" },
  },
  params: {
    mode: p.enum({
      default: "pond",
      options: WATER_MODES,
      doc: "水面の表現形式（pond=有機的な楕円池＋全周岸辺フォーム / topDown=見下ろし角丸水面＋岸辺白波 / side=横視点の波打つ水面断面＋水中光条）。",
    }),
    x: p.int({ default: 6, doc: "水面の左上 X 座標（px）。" }),
    y: p.int({ default: 28, doc: "水面の左上 Y 座標（px）。" }),
    w: p.int({ default: 52, min: 8, max: 512, hardMin: 6, hardMax: 1024, doc: "水面の幅（px）。" }),
    h: p.int({ default: 28, min: 6, max: 256, hardMin: 4, hardMax: 512, doc: "水面の高さ（px）。" }),
    foamWidth: p.number({
      default: 2.0,
      min: 0,
      max: 8,
      hardMin: 0,
      hardMax: 16,
      doc: "岸辺または水面表層の白波フォーム帯の幅（px。0 で白波なし）。",
    }),
    waveSpeed: p.number({
      default: 1,
      min: 0,
      max: 4,
      hardMin: 0,
      hardMax: 12,
      doc: "1 ループ（t=0..1）あたりの波紋・きらめき周期数（整数値で完全シームレスループ）。",
    }),
    waveScale: p.number({
      default: 1.0,
      min: 0.4,
      max: 3.0,
      hardMin: 0.25,
      hardMax: 6.0,
      doc: "水紋ストロークの間隔・密度スケール。",
    }),
    glint: p.number({
      default: 0.65,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "水面のきらめき・水平ハイライト水紋の強さ（0..1）。",
    }),
    lilies: p.int({
      default: 3,
      min: 0,
      max: 12,
      hardMin: 0,
      hardMax: 24,
      doc: "水面に浮かぶ蓮の葉クラスターの数（0 でなし。一部に睡蓮の小花を添える）。",
    }),
    ramp: p.ramp({
      default: "",
      doc: "深部→浅瀬の水色ランプ（省略時は既定の 4 段 RPG 水色ランプ）。",
    }),
    foamColor: p.color({
      default: "#eef8ff",
      optional: true,
      doc: "岸辺フォームおよびきらめきハイライトの色。",
    }),
    lilyRamp: p.ramp({
      default: "",
      doc: "浮かぶ蓮の葉の緑ランプ（省略時は既定の 3 段蓮葉ランプ）。",
    }),
    lotusColor: p.color({
      default: "#ffa6cc",
      optional: true,
      doc: "蓮の葉に乗る睡蓮の花の色（省略時は葉のみ）。",
    }),
    dither: p.enum({
      default: "blueNoise",
      options: DITHER_MODES,
      doc: "水深グラデーションのディザ方式。",
    }),
    specular: p.int({
      default: 215,
      min: 0,
      max: 255,
      hardMin: 0,
      hardMax: 255,
      doc: "水面の HD-2D Specular（光沢）強度。",
    }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "岸辺形状・水紋・蓮葉配置の決定論シード。" }),
  },
  example: {
    mode: "pond",
    x: 6,
    y: 30,
    w: 52,
    h: 26,
    foamWidth: 2.0,
    glint: 0.7,
    lilies: 3,
    ramp: "@water",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(cw, ch);

    const mode = ctx.enumVal("mode") as WaterMode;
    const x0 = ctx.int("x");
    const y0 = ctx.int("y");
    const w = Math.max(6, ctx.int("w"));
    const h = Math.max(4, ctx.int("h"));
    const foamW = Math.max(0, ctx.number("foamWidth"));
    const waveSpeed = ctx.number("waveSpeed");
    const waveScale = Math.max(0.25, ctx.number("waveScale"));
    const glint = Math.max(0, Math.min(1, ctx.number("glint")));
    const lilies = Math.max(0, ctx.int("lilies"));
    const rampRes = ctx.ramp("ramp");
    const foamCol = ctx.color("foamColor") ?? ([238, 248, 255, 255] as const);
    const lilyRampRes = ctx.ramp("lilyRamp");
    const lotusCol = ctx.color("lotusColor");
    const ditherMode = ctx.enumVal("dither") as DitherMode;
    const specVal = Math.max(0, Math.min(255, ctx.int("specular")));
    const seed = ctx.int("seed");

    const waterRamp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : DEFAULT_WATER_RAMP;
    const lilyRamp: readonly Rgba[] =
      lilyRampRes.ramp && lilyRampRes.ramp.colors.length >= 2 ? lilyRampRes.ramp.colors : DEFAULT_LILY_RAMP;
    const waterRampId = rampRes.rampId;
    const lilyRampId = lilyRampRes.rampId;

    const tauT = ctx.evalCtx.t * Math.PI * 2 * Math.max(1, Math.round(waveSpeed || 1));
    const animActive = waveSpeed > 0.001;
    const phaseT = animActive ? tauT : 0;

    const cx = x0 + w * 0.5;
    const cy = y0 + h * 0.5;
    const rx = Math.max(3, w * 0.5);
    const ry = Math.max(2, h * 0.5);

    // 各ピクセルが水面の内側か & 岸辺からの内側距離 (edgeDist >= 0) を判定
    const insideMask = new Uint8Array(cw * ch);
    const edgeDistMap = new Float32Array(cw * ch);

    for (let py = Math.max(0, y0 - 2); py < Math.min(ch, y0 + h + 2); py++) {
      for (let px = Math.max(0, x0 - 1); px < Math.min(cw, x0 + w + 1); px++) {
        let inside = false;
        let edgeDist = 0;

        if (mode === "pond") {
          const dx = (px + 0.5 - cx) / rx;
          const dy = (py + 0.5 - cy) / ry;
          const ang = Math.atan2(dy, dx);
          // 穏やかな有機うねりを持つ池の輪郭
          const lobe =
            1.0 +
            Math.sin(ang * 3 + seed * 1.1) * 0.06 +
            Math.cos(ang * 5 - seed * 0.7) * 0.035;
          const d = Math.hypot(dx, dy);
          if (d <= lobe) {
            inside = true;
            edgeDist = (lobe - d) * Math.min(rx, ry);
          }
        } else if (mode === "topDown") {
          const cornerR = Math.min(4, Math.min(w, h) * 0.18);
          const lx = Math.max(0, Math.abs(px + 0.5 - cx) - (rx - cornerR));
          const ly = Math.max(0, Math.abs(py + 0.5 - cy) - (ry - cornerR));
          const dCorner = Math.hypot(lx, ly);
          if (px >= x0 && px < x0 + w && py >= y0 && py < y0 + h && dCorner <= cornerR + 0.1) {
            inside = true;
            const dBox = Math.min(px + 0.5 - x0, x0 + w - (px + 0.5), py + 0.5 - y0, y0 + h - (py + 0.5));
            edgeDist = Math.min(dBox, cornerR - dCorner + 0.5);
          }
        } else {
          // side: 正弦波でうねる横視点の水面
          if (px >= x0 && px < x0 + w && py < y0 + h) {
            const waveY =
              y0 +
              1.6 +
              Math.sin((px - x0) * 0.24 * waveScale + phaseT) * 1.3 +
              Math.cos((px - x0) * 0.13 * waveScale - phaseT) * 0.65;
            if (py + 0.5 >= waveY) {
              inside = true;
              edgeDist = py + 0.5 - waveY;
            }
          }
        }

        if (!inside) continue;
        const idx = py * cw + px;
        insideMask[idx] = 1;
        edgeDistMap[idx] = edgeDist;

        // 1. 深度トーン（岸辺・表層ほど明るく浅く、中央・深部ほど深く濃い）
        let shallowFactor: number;
        if (mode === "side") {
          shallowFactor = Math.max(0, 1 - edgeDist / Math.max(4, h * 0.85));
          // 水中の差し込み光条（コースティクス風の縦帯）
          const ray = Math.sin((px - x0) * 0.34 + edgeDist * 0.18 + phaseT) * 0.5 + 0.5;
          shallowFactor = Math.min(1, shallowFactor + Math.pow(ray, 4) * 0.26 * shallowFactor);
        } else {
          const maxDepthDist = Math.max(3, Math.min(rx, ry) * 0.52);
          // 少し上側ほど浅瀬の光を受けやすく、中央は落ち着いた深い青へ
          const yBias = (1 - (py - y0) / Math.max(1, h)) * 0.14;
          const depthT = Math.min(1, edgeDist / maxDepthDist);
          shallowFactor = Math.max(0, Math.min(1, Math.pow(1 - depthT * 0.9, 1.2) + yBias));
        }

        // 岸辺フォーム帯判定（呼吸する寄せては返すさざ波）
        const lapWave = Math.sin((px * 0.38 + py * 0.27) * waveScale + phaseT) * 0.65;
        const effFoam = foamW > 0.05 ? foamW + lapWave : 0;
        const isFoam =
          foamW > 0.05 &&
          (mode === "side"
            ? edgeDist <= Math.max(1.0, foamW * 0.72 + lapWave * 0.3)
            : edgeDist <= effFoam && (edgeDist <= Math.max(0.85, foamW * 0.45) || hash01(px, py, seed, 31) < 0.72));

        // 水平ピクセル水紋の波法線
        const rippleWave = Math.sin((py * 0.85 + Math.sin(px * 0.15 + seed) * 1.4) * waveScale - phaseT);
        const nx = Math.cos(px * 0.32 + phaseT) * 0.16;
        const ny = rippleWave * 0.24;
        const nz = 0.96;

        if (isFoam) {
          out.setPixel(px, py, [foamCol[0], foamCol[1], foamCol[2], 255], 0, 180, 2);
          out.specularMap[idx] = Math.max(out.specularMap[idx]!, Math.min(255, specVal + 20));
          out.setNormalOverride(px, py, nx, ny, nz);
        } else {
          const d = ditherThreshold(ditherMode, px, py) * (0.85 / Math.max(2, waterRamp.length));
          const rIdx = Math.max(
            0,
            Math.min(waterRamp.length - 1, Math.round((shallowFactor + d) * (waterRamp.length - 1))),
          );
          const col = waterRamp[rIdx]!;
          out.setPixel(px, py, [col[0], col[1], col[2], 255], waterRampId, 148, 1);
          out.specularMap[idx] = Math.max(out.specularMap[idx]!, specVal);
          out.setNormalOverride(px, py, nx, ny, nz);
        }
      }
    }

    // 2. 手描き風 3〜6px 水平水紋ハイライト＆きらめき（glint > 0）
    if (glint > 0.01) {
      const rippleCount = Math.max(4, Math.round(((w * h) / 68) * glint * waveScale));
      const highlightCol = waterRamp[waterRamp.length - 1]!;
      for (let i = 0; i < rippleCount; i++) {
        const baseRx = x0 + 3 + hash01(i, seed, 41) * Math.max(2, w - 6);
        const baseRy = y0 + 2 + hash01(i, seed, 42) * Math.max(2, h - 4);
        const phase = hash01(i, seed, 43) * Math.PI * 2;
        const driftX = Math.round(Math.sin(phaseT + phase) * 2.2);
        const shimmer = 0.5 + 0.5 * Math.sin(phaseT + phase * 1.3);
        const px0 = Math.round(baseRx) + driftX;
        const py = Math.round(baseRy);
        if (py < 0 || py >= ch) continue;

        const strokeLen = 2 + Math.round(shimmer * 3.5);
        const isBrightSpark = shimmer > 0.74 && hash01(i, seed, 44) < glint;
        const col = isBrightSpark ? foamCol : highlightCol;

        for (let ox = 0; ox < strokeLen; ox++) {
          const px = px0 + ox;
          if (px < 0 || px >= cw) continue;
          const idx = py * cw + px;
          if (insideMask[idx] !== 1) continue;
          if (edgeDistMap[idx]! < foamW + 1.1) continue;
          out.setPixel(px, py, [col[0], col[1], col[2], 255], 0, 170, 2);
          out.specularMap[idx] = 255;
          if (isBrightSpark && ox === Math.floor(strokeLen * 0.5)) {
            out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, 150);
          }
        }
      }
    }

    // 3. 浮かぶ蓮の葉＆睡蓮クラスター（pond / topDown のみ、または side 表層浮遊）
    if (lilies > 0 && mode !== "side") {
      const deepWater = darkenColor(waterRamp[0]!, 0.25);
      for (let i = 0; i < lilies; i++) {
        const ang = hash01(i, seed, 71) * Math.PI * 2;
        const distFrac = 0.2 + hash01(i, seed, 72) * 0.48;
        const bobPhase = hash01(i, seed, 73) * Math.PI * 2;
        const bobX = Math.round(Math.sin(phaseT + bobPhase) * 0.7);
        const bobY = Math.round(Math.cos(phaseT + bobPhase) * 0.5);
        const lcx = Math.round(cx + Math.cos(ang) * rx * distFrac) + bobX;
        const lcy = Math.round(cy + Math.sin(ang) * ry * distFrac) + bobY;
        const padRx = 2.6 + hash01(i, seed, 74) * 1.4;
        const padRy = Math.max(1.8, padRx * 0.68);
        const notchAngle = hash01(i, seed, 75) * Math.PI * 2;

        // 水面内側チェック
        if (lcx < 2 || lcx >= cw - 2 || lcy < 2 || lcy >= ch - 2) continue;
        if (insideMask[lcy * cw + lcx] !== 1 || edgeDistMap[lcy * cw + lcx]! < foamW + 1.0) continue;

        // 葉の下 1px の水面落ち影
        for (let oy = -Math.ceil(padRy); oy <= Math.ceil(padRy) + 1; oy++) {
          for (let ox = -Math.ceil(padRx); ox <= Math.ceil(padRx); ox++) {
            const px = lcx + ox;
            const py = lcy + oy + 1;
            if (px < 0 || px >= cw || py < 0 || py >= ch) continue;
            if (insideMask[py * cw + px] !== 1) continue;
            const d2 = (ox / padRx) ** 2 + (oy / padRy) ** 2;
            if (d2 <= 1.0) {
              out.setPixel(px, py, [deepWater[0], deepWater[1], deepWater[2], 255], 0, 145, 2);
            }
          }
        }

        // 切り欠き付き蓮葉本体
        for (let oy = -Math.ceil(padRy); oy <= Math.ceil(padRy); oy++) {
          for (let ox = -Math.ceil(padRx); ox <= Math.ceil(padRx); ox++) {
            const px = lcx + ox;
            const py = lcy + oy;
            if (px < 0 || px >= cw || py < 0 || py >= ch) continue;
            if (insideMask[py * cw + px] !== 1) continue;
            const d2 = (ox / padRx) ** 2 + (oy / padRy) ** 2;
            if (d2 > 1.0) continue;
            const pAng = Math.atan2(oy, ox);
            const angDiff = Math.abs(Math.atan2(Math.sin(pAng - notchAngle), Math.cos(pAng - notchAngle)));
            if (angDiff < 0.34 && d2 > 0.12) continue; // 蓮の葉らしい V 字切り欠き
            const lit = Math.max(0, Math.min(1, 0.55 - (ox / padRx) * 0.25 - (oy / padRy) * 0.35));
            const rIdx = Math.max(0, Math.min(lilyRamp.length - 1, Math.round(lit * (lilyRamp.length - 1))));
            const c = lilyRamp[rIdx]!;
            out.setPixel(px, py, [c[0], c[1], c[2], 255], lilyRampId, 186, 3);
            out.setNormalOverride(px, py, (ox / padRx) * 0.2, (oy / padRy) * 0.2, 0.96);
          }
        }

        // 2 枚に 1 枚ほど睡蓮の小花を添える
        if (lotusCol && lotusCol[3] > 0 && i % 2 === 0) {
          const tipCol = lightenColor(lotusCol, 0.28);
          const pts: readonly [number, number, Rgba][] = [
            [0, -1, tipCol],
            [-1, 0, lotusCol],
            [0, 0, tipCol],
            [1, 0, lotusCol],
          ];
          for (const [ox, oy, c] of pts) {
            const px = lcx + ox;
            const py = lcy + oy;
            if (px < 0 || px >= cw || py < 0 || py >= ch) continue;
            out.setPixel(px, py, [c[0], c[1], c[2], 255], 0, 206, 4);
            out.emissiveMap[py * cw + px] = Math.max(out.emissiveMap[py * cw + px]!, 90);
          }
        }
      }
    }

    return out;
  },
});
