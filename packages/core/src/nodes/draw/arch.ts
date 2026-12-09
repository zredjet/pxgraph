import { darkenColor, lightenColor } from "../../graph/color";
import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const ARCH_STYLES = ["gothicArch", "roseWindow", "pillar", "battlement", "fence"] as const;
export type ArchStyle = (typeof ARCH_STYLES)[number];

const DEFAULT_STONE_RAMP: readonly Rgba[] = [
  [44, 46, 66, 255],
  [82, 86, 108, 255],
  [134, 138, 156, 255],
  [196, 198, 208, 255],
];

const DEFAULT_IRON_RAMP: readonly Rgba[] = [
  [24, 24, 38, 255],
  [52, 56, 78, 255],
  [96, 104, 130, 255],
  [154, 166, 192, 255],
];

export default defineNode({
  type: "draw.arch",
  summary:
    "ゴシック尖頭アーチ（gothicArch）・ステンドグラスのバラ窓（roseWindow・emissive 発光対応）・縦溝フルーティング石柱（pillar）・城壁狭間（battlement）・槍先錬鉄柵（fence）を立体 heightMap ＆解析 3D 法線（normalOverride）付きで生成する聖堂建築ノード。",
  inputs: {
    in: { optional: true, doc: "任意の下地（壁面・背景・別建築パーツ等。省略時は透明キャンバスへ描く）" },
  },
  params: {
    style: p.enum({
      default: "gothicArch",
      options: ARCH_STYLES,
      doc: "建築ディテール種別（gothicArch=尖頭アーチ＆要石 / roseWindow=放射鉛桟＆ステンドグラス / pillar=柱頭・縦溝石柱・台座 / battlement=城壁狭間＆石積み / fence=槍先錬鉄柵＆渦巻き装飾）。",
    }),
    x: p.int({ default: 8, doc: "外接矩形の左上 X 座標（px）。" }),
    y: p.int({ default: 6, doc: "外接矩形の左上 Y 座標（px）。" }),
    w: p.int({ default: 48, min: 8, max: 256, hardMin: 6, hardMax: 512, doc: "幅（px）。" }),
    h: p.int({ default: 52, min: 8, max: 256, hardMin: 6, hardMax: 512, doc: "高さ（px）。" }),
    archThickness: p.int({
      default: 5,
      min: 2,
      max: 16,
      hardMin: 1,
      hardMax: 32,
      doc: "アーチ石枠・バラ窓外環・石柱軸の基準厚み（px）。",
    }),
    spokes: p.int({
      default: 8,
      min: 3,
      max: 16,
      hardMin: 2,
      hardMax: 24,
      doc: "反復数（roseWindow=放射鉛桟数 / pillar=縦溝フルーティング数 / battlement=胸壁の凹凸数 / fence=槍先柵の本数）。",
    }),
    pointedness: p.number({
      default: 0.55,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "gothicArch の尖頭度合い（0=半円ロマネスク、0.45〜0.7=優美なゴシック尖頭アーチ）。",
    }),
    fillInterior: p.bool({
      default: true,
      doc: "true にすると gothicArch の奥壁シャドウや roseWindow のステンドグラス色面を塗りつぶす。",
    }),
    ramp: p.ramp({
      default: "",
      doc: "石材または錬鉄の明暗ランプ（省略時は既定のゴシック石／錬鉄ランプ）。",
    }),
    glassColorA: p.color({
      default: "#3d96ff",
      optional: true,
      doc: "roseWindow ステンドグラス主色（青系推奨）。",
    }),
    glassColorB: p.color({
      default: "#e8487e",
      optional: true,
      doc: "roseWindow ステンドグラス副色（紅紫系推奨）。",
    }),
    glassColorC: p.color({
      default: "#ffd254",
      optional: true,
      doc: "roseWindow 中心メダリオン＆外縁宝石色（黄金系推奨）。",
    }),
    glassEmissive: p.int({
      default: 215,
      min: 0,
      max: 255,
      hardMin: 0,
      hardMax: 255,
      doc: "roseWindow ステンドグラスの HD-2D 自発光強度（0=非発光、180〜255 で pixel.bloom と連動発光）。",
    }),
    backColor: p.color({
      default: "#161428",
      optional: true,
      doc: "gothicArch / battlement 狭間の奥壁シャドウ色。",
    }),
    preShade: p.bool({
      default: true,
      doc: "true にすると単体でも彫刻的な立体陰影を描画（rampId / normalOverride は保持し後段 pixel.shade v2 とシームレス連携）。",
    }),
    light: p.vec2({ default: [-0.65, -0.76], doc: "preShade=true 時の光源方向 [lx, ly]。" }),
    writeNormal: p.bool({
      default: true,
      animatable: false,
      doc: "true（既定）で石枠・柱・錬鉄の解析 3D 法線を normalOverride へ書き込む。",
    }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "石目・目地微調整の決定論シード。" }),
  },
  example: {
    style: "roseWindow",
    x: 12,
    y: 8,
    w: 40,
    h: 40,
    spokes: 8,
    ramp: "@stone",
    glassColorA: "#3d96ff",
    glassColorB: "#e8487e",
    glassColorC: "#ffd254",
    glassEmissive: 220,
  },
  execute(ctx) {
    const base = ctx.input("in");
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(cw, ch);

    const style = ctx.enumVal("style") as ArchStyle;
    const x0 = ctx.int("x");
    const y0 = ctx.int("y");
    const w = Math.max(6, ctx.int("w"));
    const h = Math.max(6, ctx.int("h"));
    const thick = Math.max(1, ctx.int("archThickness"));
    const spokes = Math.max(2, ctx.int("spokes"));
    const pointed = Math.max(0, Math.min(1, ctx.number("pointedness")));
    const fillInterior = ctx.bool("fillInterior");
    const rampRes = ctx.ramp("ramp");
    const glassA = ctx.color("glassColorA") ?? ([61, 150, 255, 255] as const);
    const glassB = ctx.color("glassColorB") ?? ([232, 72, 126, 255] as const);
    const glassC = ctx.color("glassColorC") ?? ([255, 210, 84, 255] as const);
    const glassEmissive = Math.max(0, Math.min(255, ctx.int("glassEmissive")));
    const backCol = ctx.color("backColor") ?? ([22, 20, 40, 255] as const);
    const preShade = ctx.bool("preShade");
    const lVec = ctx.vec2("light");
    const writeNormal = ctx.bool("writeNormal");
    const seed = ctx.int("seed");

    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2
        ? rampRes.ramp.colors
        : style === "fence"
          ? DEFAULT_IRON_RAMP
          : DEFAULT_STONE_RAMP;
    const rampId = rampRes.rampId;

    const lLen = Math.hypot(lVec[0], lVec[1], 0.55) || 1;
    const lx = lVec[0] / lLen;
    const ly = lVec[1] / lLen;
    const lz = 0.55 / lLen;

    const putStone = (
      px: number,
      py: number,
      nx0: number,
      ny0: number,
      nz0: number,
      heightVal: number,
      layerTag: number,
      seamDark = 0,
    ): void => {
      if (px < 0 || px >= cw || py < 0 || py >= ch) return;
      const nLen = Math.hypot(nx0, ny0, nz0) || 1;
      const nx = nx0 / nLen;
      const ny = ny0 / nLen;
      const nz = nz0 / nLen;
      let col: Rgba;
      if (preShade) {
        const ndotl = nx * lx + ny * ly + nz * lz;
        const lit = Math.max(0, Math.min(1, 0.45 + ndotl * 0.52 - seamDark));
        const rIdx = Math.max(0, Math.min(ramp.length - 1, Math.round(lit * (ramp.length - 1))));
        col = ramp[rIdx]!;
      } else {
        col = ramp[Math.floor(ramp.length * 0.5)]!;
      }
      const hv = Math.max(30, Math.min(252, Math.round(heightVal - seamDark * 48)));
      out.setPixel(px, py, [col[0], col[1], col[2], 255], rampId, hv, layerTag);
      if (writeNormal) out.setNormalOverride(px, py, nx, ny, nz);
    };

    const putExplicit = (
      px: number,
      py: number,
      col: Rgba,
      heightVal: number,
      layerTag: number,
      emissiveVal = 0,
      specVal = 0,
    ): void => {
      if (px < 0 || px >= cw || py < 0 || py >= ch) return;
      out.setPixel(px, py, [col[0], col[1], col[2], 255], 0, heightVal, layerTag);
      if (emissiveVal > 0) {
        out.emissiveMap[py * cw + px] = Math.max(out.emissiveMap[py * cw + px]!, emissiveVal);
      }
      if (specVal > 0) {
        out.specularMap[py * cw + px] = Math.max(out.specularMap[py * cw + px]!, specVal);
      }
    };

    const cx = x0 + w * 0.5;
    const cy = y0 + h * 0.5;

    if (style === "gothicArch") {
      // 2 中心尖頭オジーブアーチ（左右の円弧が y=y0 の頂点で厳密に尖頭交差する）
      const outerHalfW = w * 0.5;
      const innerHalfW = Math.max(2, outerHalfW - thick);
      // 尖頭頂点高さ archApexH = sqrt((halfW + s)^2 - s^2) = sqrt(halfW^2 + 2 * halfW * s)
      const maxApexH = Math.max(outerHalfW * 0.7, h * 0.56);
      const desiredShift = outerHalfW * (0.05 + pointed * 0.95);
      const maxShift = Math.max(0, (maxApexH * maxApexH - outerHalfW * outerHalfW) / Math.max(1, 2 * outerHalfW));
      const centerShift = Math.min(desiredShift, maxShift);
      const outerR = outerHalfW + centerShift;
      const innerR = Math.max(2, innerHalfW + centerShift);
      const archApexH = Math.sqrt(Math.max(1, outerR * outerR - centerShift * centerShift));
      const springY = y0 + archApexH;

      // アーチ曲線までの符号付き距離（外枠 <= 0、内空 <= 0）
      const archSdf = (px: number, py: number, rad: number, halfW: number): number => {
        if (py >= springY) {
          return Math.abs(px - cx) - halfW;
        }
        const sideSign = px >= cx ? 1 : -1;
        // 右側輪郭は左寄りの中心、左側輪郭は右寄りの中心から描く（尖頭アーチの幾何学）
        const arcCx = cx - sideSign * centerShift;
        return Math.hypot(px - arcCx, py - springY) - rad;
      };

      const plinthH = Math.max(3, Math.min(6, Math.round(h * 0.1)));
      for (let py = y0; py < y0 + h; py++) {
        for (let px = x0; px < x0 + w; px++) {
          const pxf = px + 0.5;
          const pyf = py + 0.5;
          const dOuter = archSdf(pxf, pyf, outerR, outerHalfW);
          if (dOuter > 0.35) continue;
          const dInner = archSdf(pxf, pyf, innerR, innerHalfW);

          if (dInner > 0) {
            // 石枠本体（アーチヴォルト＋要石＋柱脚台座）
            const u = Math.max(0, Math.min(1, dInner / Math.max(1, thick)));
            // 枠の中央が高く、外縁・内縁へ丸く落ちるモールディング断面
            const bevelSlope = (u - 0.5) * 2; // -1 at inner edge, +1 at outer edge
            const edgeSign = pxf >= cx ? 1 : -1;
            let nx0 = edgeSign * bevelSlope * 0.72;
            let ny0 = pyf < springY ? -0.45 * (1 - Math.abs(bevelSlope)) : 0;

            // 要石（キーストーン：頂点中央の少し飛び出た楔石）
            const inKeystone = pyf < springY && Math.abs(pxf - cx) <= Math.max(2.2, thick * 0.55) && dInner <= thick + 0.6;
            // 台座（最下部の段付き張り出し）
            const inPlinth = py >= y0 + h - plinthH;

            let seam = 0;
            if (inKeystone) {
              ny0 = -0.58;
              nx0 = ((pxf - cx) / Math.max(1.5, thick * 0.55)) * 0.5;
              if (Math.abs(Math.abs(pxf - cx) - Math.max(2.2, thick * 0.55)) < 0.75) seam = 0.28;
            } else if (pyf < springY) {
              // 放射状の楔石目地（voussoir seams）
              const ang = Math.atan2(pyf - springY, pxf - cx);
              const blockIdx = Math.floor(((ang + Math.PI) / Math.PI) * Math.max(7, spokes + 2));
              const frac = (((ang + Math.PI) / Math.PI) * Math.max(7, spokes + 2)) - blockIdx;
              if (frac < 0.11) seam = 0.25;
              const blockTint = (hash01(blockIdx, seed, 11) - 0.5) * 0.12;
              seam += blockTint;
            } else {
              // 左右石柱の水平目地
              const courseH = Math.max(4, Math.round(thick * 1.15));
              if ((py - springY) % courseH === 0) seam = 0.24;
              if (inPlinth) {
                ny0 = py === y0 + h - plinthH ? -0.75 : 0.1;
              }
            }

            // 内側シャドウ面取り（奥行き感）
            if (u < 0.24) seam += 0.14;
            const hv = (inKeystone ? 236 : inPlinth ? 228 : 210) - Math.abs(bevelSlope) * 38;
            putStone(px, py, nx0, ny0, 0.78, hv, inKeystone ? 3 : 2, seam);
          } else if (fillInterior) {
            // アーチ内側の奥壁シャドウ＋上部の微かな奥行きグラデーション
            const depthShade = Math.min(1, -dInner / Math.max(3, innerHalfW * 0.55));
            const innerCol = depthShade < 0.28 ? darkenColor(backCol, 0.22) : backCol;
            putExplicit(px, py, innerCol, 72, 1);
            if (writeNormal) out.setNormalOverride(px, py, 0, 0, 1);
          }
        }
      }
    } else if (style === "roseWindow") {
      // ゴシック大聖堂バラ窓（外環＋放射マリオン＋トレフォイル小尖頭＋自発光ステンドグラス）
      const radius = Math.min(w, h) * 0.5;
      const frameW = Math.max(2, Math.min(thick, radius * 0.28));
      const innerR = Math.max(3, radius - frameW);
      const midRingR = innerR * 0.44;
      const hubR = Math.max(2, innerR * 0.18);
      const spokeW = Math.max(0.85, Math.min(1.6, radius * 0.065));

      for (let py = y0; py < y0 + h; py++) {
        for (let px = x0; px < x0 + w; px++) {
          const dx = px + 0.5 - cx;
          const dy = py + 0.5 - cy;
          const dist = Math.hypot(dx, dy);
          if (dist > radius + 0.2) continue;

          const ang = Math.atan2(dy, dx);
          const angPos = ang < 0 ? ang + Math.PI * 2 : ang;
          const sectorSpan = (Math.PI * 2) / spokes;
          const sectorIdx = Math.floor(angPos / sectorSpan) % spokes;
          const sectorLocal = (angPos - sectorIdx * sectorSpan) / sectorSpan; // 0..1
          const distToSpoke = Math.abs(Math.sin(sectorLocal * Math.PI)) * dist * Math.sin(sectorSpan * 0.5);

          // 外周の尖頭花弁トレーサリー（各セクター外端に小アーチ）
          const cuspU = Math.abs(sectorLocal - 0.5) * 2;
          const cuspBoundary = innerR - (1 - cuspU * cuspU) * Math.max(1.2, innerR * 0.1);

          const onOuterFrame = dist >= innerR - 0.1;
          const onMidRing = Math.abs(dist - midRingR) <= spokeW * 0.78;
          const onHubRing = Math.abs(dist - hubR) <= spokeW * 0.72;
          const onSpoke = dist > hubR && dist < innerR && distToSpoke <= spokeW * 0.56;
          const onCusp = dist >= cuspBoundary && dist < innerR && Math.abs(dist - cuspBoundary) <= 1.05;

          if (onOuterFrame || onMidRing || onHubRing || onSpoke || onCusp) {
            const rx = dx / Math.max(0.5, dist);
            const ry = dy / Math.max(0.5, dist);
            let nx0 = rx * 0.45;
            let ny0 = ry * 0.45;
            let seam = 0;
            if (onOuterFrame) {
              const u = (dist - innerR) / Math.max(1, frameW);
              const s = (u - 0.5) * 2;
              nx0 = rx * s * 0.85;
              ny0 = ry * s * 0.85;
              // 外環の放射状石目地
              const jointFrac = (angPos / sectorSpan) - Math.floor(angPos / sectorSpan);
              if (jointFrac < 0.09) seam = 0.26;
            } else {
              // 鉛桟マリオンは少し奥まりつつくっきり立体
              seam = 0.08;
            }
            const hv = onOuterFrame ? 230 : 196;
            putStone(px, py, nx0, ny0, 0.78, hv, onOuterFrame ? 3 : 2, seam);
          } else if (fillInterior) {
            // 自発光ステンドグラス色区画
            let baseGlass: Rgba;
            if (dist < hubR) {
              baseGlass = glassC;
            } else if (dist < midRingR) {
              baseGlass = sectorIdx % 2 === 0 ? glassA : glassB;
            } else if (dist > cuspBoundary) {
              baseGlass = glassC;
            } else {
              baseGlass = sectorIdx % 2 === 0 ? glassB : glassA;
            }
            // 各ガラス片の中央ほど輝き、鉛桟近くが深く締まる宝石グラデーション
            const edgeGlow = Math.min(1, distToSpoke / Math.max(1.2, spokeW * 2.2));
            const cellCol =
              edgeGlow > 0.68 ? lightenColor(baseGlass, 0.24) : edgeGlow < 0.25 ? darkenColor(baseGlass, 0.22) : baseGlass;
            const em = glassEmissive > 0 ? Math.round(glassEmissive * (0.76 + 0.24 * edgeGlow)) : 0;
            putExplicit(px, py, cellCol, 148, 1, em, 190);
            if (writeNormal) out.setNormalOverride(px, py, 0, 0, 1);
          }
        }
      }
    } else if (style === "pillar") {
      // 柱頭（キャピタル）・縦溝フルーティング柱身・台座（ベース）
      const capH = Math.max(4, Math.min(12, Math.round(h * 0.18)));
      const baseH = Math.max(4, Math.min(12, Math.round(h * 0.16)));
      const shaftHalfW = Math.max(2, Math.min(w * 0.38, Math.max(thick * 0.8, w * 0.34)));
      const flutes = Math.max(3, Math.min(9, Math.round(spokes * 0.75)));

      for (let py = y0; py < y0 + h; py++) {
        const relY = py - y0;
        let halfW: number;
        let zone: "cap" | "shaft" | "base" = "shaft";
        let ny0 = 0;

        if (relY < capH) {
          zone = "cap";
          const u = relY / Math.max(1, capH - 1); // 0=上端アバカス, 1=首輪
          if (u < 0.34) {
            halfW = w * 0.5;
            ny0 = relY === 0 ? -0.82 : -0.15;
          } else if (u < 0.78) {
            const fu = (u - 0.34) / 0.44;
            halfW = w * 0.48 - fu * (w * 0.48 - shaftHalfW * 1.08);
            ny0 = 0.42;
          } else {
            halfW = shaftHalfW * 1.12;
            ny0 = -0.25;
          }
        } else if (relY >= h - baseH) {
          zone = "base";
          const u = (relY - (h - baseH)) / Math.max(1, baseH - 1);
          if (u < 0.35) {
            halfW = shaftHalfW * 1.18;
            ny0 = -0.45;
          } else {
            halfW = w * 0.48;
            ny0 = u < 0.55 ? -0.35 : 0.1;
          }
        } else {
          halfW = shaftHalfW;
        }

        const sx0 = Math.max(x0, Math.floor(cx - halfW));
        const sx1 = Math.min(x0 + w - 1, Math.ceil(cx + halfW - 1));
        for (let px = sx0; px <= sx1; px++) {
          const uX = (px + 0.5 - cx) / Math.max(1, halfW); // -1..1
          if (Math.abs(uX) > 1.02) continue;
          const cylZ = Math.sqrt(Math.max(0.12, 1 - uX * uX * 0.92));

          let nx0 = uX * 0.88;
          let seam = 0;
          let hv = Math.round(138 + cylZ * 88);

          if (zone === "shaft") {
            // 縦溝フルーティング（凹凸縦筋のリアルな 3D 円柱法線）
            const flutePhase = (uX * 0.5 + 0.5) * flutes * Math.PI * 2;
            const fluteSlope = Math.sin(flutePhase) * 0.36;
            const fluteDepth = Math.cos(flutePhase);
            nx0 += fluteSlope;
            hv += Math.round(fluteDepth * 14);
            // 水平の石胴ドラム継ぎ目
            const drumStep = Math.max(7, Math.round((h - capH - baseH) / 3));
            if ((relY - capH) > 2 && (relY - capH) % drumStep === 0) seam = 0.24;
          } else if (zone === "cap") {
            hv += 16;
            if (relY === Math.floor(capH * 0.34) || relY === Math.floor(capH * 0.78)) seam = 0.24;
          } else {
            hv += 10;
            if (relY === h - baseH + Math.floor(baseH * 0.35)) seam = 0.22;
          }

          putStone(px, py, nx0, ny0, Math.max(0.28, cylZ), hv, zone === "shaft" ? 1 : 2, seam);
        }
      }
    } else if (style === "battlement") {
      // 城壁胸壁（マーロン凹凸＋石積み＋狭間銃眼）
      const merlonH = Math.max(4, Math.min(14, Math.round(h * 0.28)));
      const slotPeriod = w / Math.max(2, spokes);
      const courseH = Math.max(4, Math.round(thick * 1.1));

      for (let py = y0; py < y0 + h; py++) {
        const relY = py - y0;
        const inTop = relY < merlonH;
        const rowIdx = Math.floor(Math.max(0, relY - merlonH) / courseH);
        const blockW = Math.max(6, Math.round(slotPeriod * 0.85));

        for (let px = x0; px < x0 + w; px++) {
          const relX = px - x0;
          const periodPos = (relX % slotPeriod) / slotPeriod; // 0..1
          const merlonIdx = Math.floor(relX / slotPeriod);
          if (inTop && periodPos > 0.62) continue; // 胸壁の狭間切り欠き

          // 銃眼スリット（壁面中央の細い縦穴）
          const inSlit =
            !inTop &&
            relY >= merlonH + Math.round((h - merlonH) * 0.22) &&
            relY <= merlonH + Math.round((h - merlonH) * 0.68) &&
            Math.abs(periodPos - 0.31) * slotPeriod <= 0.85;
          if (inSlit) {
            if (fillInterior) putExplicit(px, py, backCol, 65, 1);
            continue;
          }

          let nx0 = 0;
          let ny0 = 0;
          let seam = 0;
          let hv = 196;

          if (inTop) {
            // マーロン上端の笠石ベベル
            if (relY <= 1) {
              ny0 = -0.82;
              hv = 232;
            } else if (periodPos < 0.08) {
              nx0 = -0.7;
            } else if (periodPos > 0.54) {
              nx0 = 0.7;
            }
            if (relY === 2) seam = 0.2;
          } else {
            // 互い違いのアシュラー石積み目地
            const stagger = (rowIdx % 2) * Math.floor(blockW * 0.5);
            const bx = (relX + stagger) % blockW;
            const by = (relY - merlonH) % courseH;
            if (by === 0 || bx === 0) seam = 0.26;
            else if (by === 1) ny0 = -0.45;
            else if (by === courseH - 1) ny0 = 0.42;
            if (bx === 1) nx0 = -0.35;
            else if (bx === blockW - 1) nx0 = 0.35;
            const blockVar = (hash01(merlonIdx + Math.floor((relX + stagger) / blockW), rowIdx, seed) - 0.5) * 0.12;
            seam += blockVar;
            if (relY === merlonH) ny0 = -0.68;
          }

          putStone(px, py, nx0, ny0, 0.82, hv, inTop ? 2 : 1, seam);
        }
      }
    } else {
      // fence: 槍先付きゴシック錬鉄柵＋上下横桟＋装飾リング渦巻き
      const barCount = Math.max(3, spokes);
      const spacing = w / barCount;
      const spearH = Math.max(5, Math.min(11, Math.round(h * 0.22)));
      const topRailY = y0 + spearH + 2;
      const midRailY = y0 + spearH + Math.max(6, Math.round(h * 0.22));
      const botRailY = y0 + h - 3;
      const barW = Math.max(1, Math.min(3, Math.round(thick * 0.4)));

      // 上中下の水平横桟
      const rails = [topRailY, midRailY, botRailY];
      for (const ry of rails) {
        for (let oy = 0; oy < Math.max(2, barW); oy++) {
          const py = ry + oy;
          for (let px = x0; px < x0 + w; px++) {
            putStone(px, py, 0, oy === 0 ? -0.65 : 0.45, 0.72, 188, 1, 0);
          }
        }
      }

      // 槍先付き縦柵と上段の装飾リング
      for (let i = 0; i < barCount; i++) {
        const bx = Math.round(x0 + (i + 0.5) * spacing);
        // 縦軸
        for (let py = y0 + spearH; py < y0 + h; py++) {
          for (let ox = -Math.floor((barW - 1) * 0.5); ox <= Math.ceil((barW - 1) * 0.5); ox++) {
            const nx0 = barW === 1 ? -0.25 : ox < 0 ? -0.6 : ox > 0 ? 0.6 : 0;
            putStone(bx + ox, py, nx0, 0, 0.78, 212, 2, 0);
          }
        }
        // ひし形・フルール・ド・リス風の槍先フィニアル
        for (let sy = 0; sy <= spearH; sy++) {
          const u = sy / Math.max(1, spearH);
          const halfSpear = u < 0.65 ? (u / 0.65) * Math.max(1.8, spacing * 0.22) : ((1 - u) / 0.35) * Math.max(1.8, spacing * 0.22);
          const py = y0 + sy;
          const rInt = Math.floor(halfSpear);
          for (let ox = -rInt; ox <= rInt; ox++) {
            const nx0 = rInt > 0 ? (ox / rInt) * 0.75 : 0;
            putStone(bx + ox, py, nx0, -0.35, 0.72, 238, 3, 0);
          }
        }
        // 横桟間の装飾リング
        if (i < barCount - 1) {
          const ringCx = x0 + (i + 1) * spacing;
          const ringCy = (topRailY + midRailY) * 0.5 + 0.5;
          const ringR = Math.max(2, Math.min(spacing * 0.36, (midRailY - topRailY) * 0.44));
          for (let py = Math.floor(ringCy - ringR - 1); py <= Math.ceil(ringCy + ringR + 1); py++) {
            for (let px = Math.floor(ringCx - ringR - 1); px <= Math.ceil(ringCx + ringR + 1); px++) {
              const d = Math.hypot(px + 0.5 - ringCx, py + 0.5 - ringCy);
              if (Math.abs(d - ringR) <= 0.72) {
                const nx0 = (px + 0.5 - ringCx) / Math.max(0.5, ringR);
                const ny0 = (py + 0.5 - ringCy) / Math.max(0.5, ringR);
                putStone(px, py, nx0 * 0.6, ny0 * 0.6, 0.75, 198, 2, 0);
              }
            }
          }
        }
      }
    }

    return out;
  },
});
