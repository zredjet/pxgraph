import { darkenColor, lightenColor } from "../../graph/color";
import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer, distToSegment, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

interface ClumpSpec {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  layerId: number;
  baseH: number;
  seedOffset: number;
}

export default defineNode({
  type: "draw.tree",
  summary:
    "32×32〜64×64 向けのプロシージャル RPG 樹木・大樹・茂みプロップを一括生成する。根張り・樹皮筋入り幹・枝・多層葉クラスターに加え、木漏れ日クラスター（dapple）・葉房ごとの位相差風そよぎループ（swayAmp）・桜花/木の実アクセント（blossomColor）・葉房 3D 球塊法線（writeNormal）に対応。",
  inputs: {},
  params: {
    cx: p.int({ default: 24, doc: "幹の中心 X 座標（px）" }),
    baseY: p.int({ default: 44, doc: "根元の Y 座標（px）" }),
    trunkW: p.int({ default: 7, min: 2, max: 24, hardMin: 1, hardMax: 48, doc: "幹の太さ（px）" }),
    trunkH: p.int({ default: 18, min: 4, max: 64, hardMin: 2, hardMax: 128, doc: "幹の高さ（px）" }),
    rootFlare: p.number({ default: 0.65, min: 0, max: 1.5, hardMin: 0, hardMax: 2, doc: "根元の広がり具合" }),
    canopyW: p.int({ default: 32, min: 8, max: 96, hardMin: 4, hardMax: 128, doc: "樹冠の横幅（px）" }),
    canopyH: p.int({ default: 24, min: 8, max: 96, hardMin: 4, hardMax: 128, doc: "樹冠の縦幅（px）" }),
    clusters: p.int({ default: 7, min: 3, max: 16, hardMin: 1, hardMax: 24, animatable: false, doc: "葉の房クラスター数" }),
    leafDetail: p.number({
      default: 0.45,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "葉縁の有機的なギザつき・葉群ディテール量",
    }),
    dapple: p.number({
      default: 0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "樹冠内の木漏れ日ハイライトクラスター強度（0=既存互換オフ、0.4〜0.85 で柔らかな木漏れ日塊を追加）",
    }),
    swayAmp: p.number({
      default: 0,
      min: 0,
      max: 5,
      hardMin: 0,
      hardMax: 12,
      doc: "葉房ごとの位相差付きシームレス風そよぎ振幅（px。0=静止既存互換、0.8〜2.0 で自然な枝葉そよぎ）",
    }),
    blossomColor: p.color({
      default: "",
      optional: true,
      doc: "桜花・紅葉・木の実アクセントの色（blossomDensity > 0 と併用）",
    }),
    blossomDensity: p.number({
      default: 0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "樹冠に咲かせる花／果実クラスターの密度（0=オフ、0.35〜0.8 で華やかな桜大樹や実りの樹）",
    }),
    blossomEmissive: p.int({
      default: 0,
      min: 0,
      max: 255,
      hardMin: 0,
      hardMax: 255,
      doc: "花／果実アクセントの HD-2D 自発光強度（0=非発光）",
    }),
    writeNormal: p.bool({
      default: false,
      animatable: false,
      doc: "true にすると葉房の 3D 球塊法線と幹の円柱法線を normalOverride へ書き込み、pixel.shade v2 や HD-2D 法線を滑らかにする",
    }),
    trunkRamp: p.ramp({ doc: '幹・枝の明暗ランプ（例: "@bark"）' }),
    leafRamp: p.ramp({ doc: '葉の明暗ランプ（例: "@leaf"）' }),
    trunkColor: p.color({ default: "#6e4730", optional: true, doc: "trunkRamp 未指定時の幹色" }),
    leafColor: p.color({ default: "#3d8c40", optional: true, doc: "leafRamp 未指定時の葉色" }),
    seed: p.int({ default: 7, min: 0, max: 9999, animatable: false, doc: "樹形・葉房配置の決定的シード" }),
  },
  example: {
    cx: 24,
    baseY: 44,
    trunkW: 7,
    trunkH: 18,
    canopyW: 32,
    canopyH: 24,
    clusters: 7,
    dapple: 0.6,
    swayAmp: 1.2,
    blossomColor: "#ffd6ea",
    blossomDensity: 0.55,
    writeNormal: true,
    trunkRamp: "@bark",
    leafRamp: "@leaf",
    seed: 7,
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const cx = ctx.int("cx");
    const baseY = ctx.int("baseY");
    const trunkW = ctx.int("trunkW");
    const trunkH = ctx.int("trunkH");
    const rootFlare = ctx.number("rootFlare");
    const canopyW = ctx.int("canopyW");
    const canopyH = ctx.int("canopyH");
    const clusters = ctx.int("clusters");
    const leafDetail = ctx.number("leafDetail");
    const dapple = Math.max(0, Math.min(1, ctx.number("dapple")));
    const swayAmp = Math.max(0, ctx.number("swayAmp"));
    const blossomCol = ctx.color("blossomColor");
    const blossomDensity = Math.max(0, Math.min(1, ctx.number("blossomDensity")));
    const blossomEmissive = Math.max(0, Math.min(255, ctx.int("blossomEmissive")));
    const writeNormal = ctx.bool("writeNormal");
    const trunkRampVal = ctx.ramp("trunkRamp");
    const leafRampVal = ctx.ramp("leafRamp");
    const trunkFallback = ctx.color("trunkColor") ?? ([110, 71, 48, 255] as const);
    const leafFallback = ctx.color("leafColor") ?? ([61, 140, 64, 255] as const);
    const seed = ctx.int("seed");

    const trunkColor: Rgba = trunkRampVal.ramp ? pickRampTone(trunkRampVal.ramp.colors, 0.5) : trunkFallback;
    const leafColor: Rgba = leafRampVal.ramp ? pickRampTone(leafRampVal.ramp.colors, 0.55) : leafFallback;
    const tauT = ctx.evalCtx.t * Math.PI * 2;

    const canopyCenterY = baseY - trunkH - Math.round(canopyH * 0.22);
    const canopyRx = canopyW * 0.5;
    const canopyRy = canopyH * 0.5;

    // 葉房クラスター群を構築（奥層 → 中層 → 手前/頂上層）
    const clumps: ClumpSpec[] = [];
    // 奥側の暗葉ベース（2〜3 房）
    const backCount = Math.max(2, Math.floor(clusters * 0.35));
    for (let i = 0; i < backCount; i++) {
      const ang = ((i + 0.5) / backCount) * Math.PI * 1.15 - Math.PI * 0.075;
      const ox = Math.cos(ang) * canopyRx * 0.52 * (i % 2 === 0 ? 1 : -1);
      const oy = canopyRy * 0.24 + (hash01(i * 11, seed, seed) - 0.5) * canopyRy * 0.25;
      clumps.push({
        cx: cx + ox,
        cy: canopyCenterY + oy,
        rx: canopyRx * (0.48 + hash01(i, 19, seed) * 0.14),
        ry: canopyRy * (0.44 + hash01(i, 29, seed) * 0.14),
        layerId: 2,
        baseH: 138,
        seedOffset: i * 31 + 17,
      });
    }

    // 中層・手前・頂上の豊かな葉房群
    const frontCount = Math.max(3, clusters);
    for (let i = 0; i < frontCount; i++) {
      let ox: number;
      let oy: number;
      let rxScale: number;
      let ryScale: number;
      let baseH: number;
      if (i === frontCount - 1) {
        // 頂上の主房（少し左上寄り）
        ox = (hash01(99, seed, seed) - 0.55) * canopyRx * 0.22;
        oy = -canopyRy * 0.42;
        rxScale = 0.56;
        ryScale = 0.48;
        baseH = 236;
      } else {
        const u = i / Math.max(1, frontCount - 1);
        const angle = -Math.PI * 0.88 + u * Math.PI * 1.76;
        const rad = 0.36 + hash01(i * 17 + 3, seed * 5, seed) * 0.24;
        ox = Math.cos(angle) * canopyRx * rad;
        oy = Math.sin(angle) * canopyRy * rad * 0.85 - canopyRy * 0.06;
        rxScale = 0.42 + hash01(i * 23, seed + 7, seed) * 0.18;
        ryScale = 0.38 + hash01(i * 37, seed + 13, seed) * 0.16;
        // 上部・左側ほど高さを持たせて光を受けやすくする
        baseH = Math.round(176 + (0.5 - oy / Math.max(1, canopyH)) * 52);
      }
      clumps.push({
        cx: cx + ox,
        cy: canopyCenterY + oy,
        rx: Math.max(3, canopyRx * rxScale),
        ry: Math.max(3, canopyRy * ryScale),
        layerId: 10 + i,
        baseH: Math.max(145, Math.min(245, baseH)),
        seedOffset: i * 47 + 53,
      });
    }

    // Phase 23: swayAmp > 0 のときだけ葉房ごとに位相差付き完全ループ風そよぎを適用（0 のときは既存と 0 バイト完全一致）
    if (swayAmp > 0.001) {
      for (const cl of clumps) {
        const phase = (cl.seedOffset * 0.37) % (Math.PI * 2);
        const heightWeight = cl.layerId === 2 ? 0.55 : Math.max(0.45, Math.min(1.15, (baseY - cl.cy) / Math.max(8, trunkH + canopyH * 0.7)));
        cl.cx += Math.sin(tauT + phase) * swayAmp * heightWeight;
        cl.cy += Math.cos(tauT + phase * 1.3) * swayAmp * 0.25 * heightWeight;
      }
    }

    const drawClump = (cl: ClumpSpec) => {
      const minX = Math.max(0, Math.floor(cl.cx - cl.rx - 2));
      const maxX = Math.min(w - 1, Math.ceil(cl.cx + cl.rx + 2));
      const minY = Math.max(0, Math.floor(cl.cy - cl.ry - 2));
      const maxY = Math.min(h - 1, Math.ceil(cl.cy + cl.ry + 2));
      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const nx = (px - cl.cx) / cl.rx;
          const ny = (py - cl.cy) / cl.ry;
          const d = Math.hypot(nx, ny);
          const ang = Math.atan2(ny, nx);
          // 角度に応じた柔らかい房波＋細かいドット葉縁
          const lobe = Math.sin(ang * 5 + cl.seedOffset) * 0.08 * leafDetail;
          const pixelEdge = (hash01(px + cl.seedOffset, py, seed) - 0.5) * 0.26 * leafDetail;
          const effR = 1 + lobe + pixelEdge;
          if (d > effR) continue;
          const norm = d / Math.max(0.2, effR);
          const dome = Math.sqrt(Math.max(0, 1 - norm * norm));
          const leafBump = (hash01(px * 3, py * 3, seed + cl.seedOffset) - 0.5) * 24 * leafDetail;

          let dappleBoost = 0;
          if (dapple > 0.001 && cl.layerId >= 10) {
            // 左上向きの 2〜3px 木漏れ日ポケット（高さと法線を軽く持ち上げる）
            const sunFacing = Math.max(0, (-nx * 0.65 - ny * 0.75 + 0.35) * dome);
            const pocket = Math.sin((px - cl.cx) * 0.85 + (py - cl.cy) * 0.55 + cl.seedOffset) * 0.5 + 0.5;
            if (sunFacing > 0.28 && pocket > 0.55) {
              dappleBoost = Math.round(dapple * sunFacing * pocket * 36);
            }
          }

          const hv = Math.max(60, Math.min(252, Math.round(cl.baseH * (0.38 + 0.62 * dome) + leafBump + dappleBoost)));
          out.setPixel(px, py, leafColor, leafRampVal.rampId, hv, cl.layerId, false);

          if (writeNormal) {
            // 個別葉房ドーム法線と樹冠全体マクロ法線をブレンドした 3D 球塊法線
            const mnx = Math.max(-1, Math.min(1, (px - cx) / Math.max(2, canopyRx)));
            const mny = Math.max(-1, Math.min(1, (py - canopyCenterY) / Math.max(2, canopyRy)));
            const fnx = nx * 0.58 + mnx * 0.42;
            const fny = ny * 0.58 + mny * 0.42 - (dappleBoost > 0 ? 0.16 : 0);
            const fnz = Math.max(0.22, dome * 0.78 + 0.28);
            const fl = Math.hypot(fnx, fny, fnz) || 1;
            out.setNormalOverride(px, py, fnx / fl, fny / fl, fnz / fl);
          }
        }
      }
    };

    // 1. 奥の葉房（layerId = 2）
    for (const cl of clumps) {
      if (cl.layerId === 2) drawClump(cl);
    }

    // 2. 根張り＋樹皮筋入り幹＋分岐枝（layerId = 5）
    const trunkTopY = baseY - trunkH;
    const minTY = Math.max(0, trunkTopY - 3);
    const maxTY = Math.min(h - 1, baseY + 1);
    for (let py = minTY; py <= maxTY; py++) {
      const u = Math.max(0, Math.min(1, (py - trunkTopY) / Math.max(1, trunkH))); // 0=上, 1=根元
      // わずかな自然なしなり
      const sway = Math.sin(u * Math.PI) * (hash01(1, seed, seed) - 0.5) * 2.2;
      const rootCurve = Math.pow(u, 2.4) * rootFlare * trunkW * 0.65;
      const topFlare = Math.pow(1 - u, 2.2) * trunkW * 0.22;
      const halfW = trunkW * 0.5 * (0.82 + 0.18 * u) + rootCurve + topFlare;
      const x0 = Math.max(0, Math.floor(cx + sway - halfW - 1));
      const x1 = Math.min(w - 1, Math.ceil(cx + sway + halfW + 1));
      for (let px = x0; px <= x1; px++) {
        const dx = px - (cx + sway);
        // 根元中央の小さな根割れ
        if (u > 0.88 && Math.abs(dx) < Math.max(0.8, trunkW * 0.15) && py >= baseY) continue;
        const normX = Math.abs(dx) / Math.max(0.5, halfW);
        if (normX > 1) continue;
        const cyl = Math.sqrt(Math.max(0, 1 - normX * normX));
        const barkRidge = Math.sin((px - cx) * 2.1 + hash01(px, Math.floor(py / 3), seed) * 1.4) * 14;
        const hv = Math.max(70, Math.min(220, Math.round(158 * (0.35 + 0.65 * cyl) + barkRidge)));
        out.setPixel(px, py, trunkColor, trunkRampVal.rampId, hv, 5, false);
        if (writeNormal) {
          const sx = dx / Math.max(0.5, halfW);
          const sl = Math.hypot(sx * 0.85, 0, Math.max(0.25, cyl)) || 1;
          out.setNormalOverride(px, py, (sx * 0.85) / sl, 0, Math.max(0.25, cyl) / sl);
        }
      }
    }

    // 左右 2 本の分岐枝（樹冠下端へ伸びる）
    const branchSpecs = [
      { ax: cx - 1, ay: trunkTopY + Math.round(trunkH * 0.28), bx: cx - Math.round(canopyRx * 0.45), by: trunkTopY - 2 },
      { ax: cx + 1, ay: trunkTopY + Math.round(trunkH * 0.22), bx: cx + Math.round(canopyRx * 0.42), by: trunkTopY - 3 },
    ];
    for (const br of branchSpecs) {
      const bx0 = Math.max(0, Math.min(br.ax, br.bx) - 3);
      const bx1 = Math.min(w - 1, Math.max(br.ax, br.bx) + 3);
      const by0 = Math.max(0, Math.min(br.ay, br.by) - 3);
      const by1 = Math.min(h - 1, Math.max(br.ay, br.by) + 3);
      for (let py = by0; py <= by1; py++) {
        for (let px = bx0; px <= bx1; px++) {
          const res = distToSegment(px, py, br.ax, br.ay, br.bx, br.by);
          const r = Math.max(0.8, (trunkW * 0.26) * (1 - res.t * 0.45));
          if (res.dist <= r) {
            const hv = Math.round(150 * (0.4 + 0.6 * Math.sqrt(Math.max(0, 1 - (res.dist / r) ** 2))));
            out.setPixel(px, py, trunkColor, trunkRampVal.rampId, hv, 5, false);
          }
        }
      }
    }

    // 3. 中層〜頂上の葉房群（layerId >= 10。奥から手前へ描画して自然な重なり＆落ち影を作る）
    const frontClumps = clumps.filter((c) => c.layerId >= 10).sort((a, b) => a.baseH - b.baseH);
    for (const cl of frontClumps) {
      drawClump(cl);
    }

    // 4. Phase 23: 桜花・木の実・紅葉クラスターアクセント（blossomDensity > 0 かつ blossomColor 指定時のみ）
    if (blossomDensity > 0.001 && blossomCol && blossomCol[3] > 0) {
      const hiBlossom = lightenColor(blossomCol, 0.24);
      const shBlossom = darkenColor(blossomCol, 0.22);
      for (const cl of frontClumps) {
        const count = Math.max(1, Math.round(blossomDensity * (cl.rx * cl.ry) * 0.065));
        for (let k = 0; k < count; k++) {
          const ang = hash01(k, cl.seedOffset, seed + 201) * Math.PI * 2;
          const rr = Math.sqrt(hash01(k, cl.seedOffset, seed + 202)) * 0.72;
          const bx = Math.round(cl.cx + Math.cos(ang) * cl.rx * rr);
          const by = Math.round(cl.cy + Math.sin(ang) * cl.ry * rr);
          if (bx < 1 || bx >= w - 1 || by < 1 || by >= h - 1) continue;
          if (out.rgba[(by * w + bx) * 4 + 3]! === 0) continue;

          // 孤立 1px ゼロの 3〜4px 小花房クラスター（葉房そよぎに完全追従）
          const clusterPts: readonly [number, number, Rgba][] = [
            [0, 0, hiBlossom],
            [1, 0, blossomCol],
            [0, 1, shBlossom],
          ];
          for (const [ox, oy, c] of clusterPts) {
            const px = bx + ox;
            const py = by + oy;
            if (px < 0 || px >= w || py < 0 || py >= h) continue;
            if (out.rgba[(py * w + px) * 4 + 3]! === 0) continue;
            out.setPixel(px, py, [c[0], c[1], c[2], 255], 0, 238, cl.layerId, false);
            if (blossomEmissive > 0) {
              out.emissiveMap[py * w + px] = Math.max(
                out.emissiveMap[py * w + px]!,
                ox === 0 && oy === 0 ? blossomEmissive : Math.round(blossomEmissive * 0.7),
              );
            }
          }
        }
      }
    }

    return out;
  },
});
