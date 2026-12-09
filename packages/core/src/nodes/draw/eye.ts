// Phase 25: draw.eye — RPG ポートレート＆キャラ向け表現豊かな瞳・眉・視線・まばたきジェネレータ。
// 5 スタイル（anime / pixel / fierce / serpent / glowing）× 7 感情（neutral / happy / angry / sad / surprised / wink / closed）。
// 半透明ゼロ・孤立 1px 最小・視線追跡（lookDir）・両目自動対称（pair）・HD-2D emissiveMap 発光に対応。

import { darkenColor, lightenColor, mixColor } from "../../graph/color";
import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const EYE_STYLES = ["anime", "pixel", "fierce", "serpent", "glowing"] as const;
export type EyeStyle = (typeof EYE_STYLES)[number];

export const EYE_EMOTIONS = ["neutral", "happy", "angry", "sad", "surprised", "wink", "closed"] as const;
export type EyeEmotion = (typeof EYE_EMOTIONS)[number];

const DEFAULT_IRIS_RAMP: readonly Rgba[] = [
  [26, 72, 168, 255],
  [54, 158, 242, 255],
  [144, 234, 255, 255],
];

export default defineNode({
  type: "draw.eye",
  summary:
    "RPG ポートレート・キャラクター用の表現豊かな瞳・上まつ毛・眉・キャッチライト・頬紅（anime / pixel / fierce / serpent / glowing × 7 感情＋視線 lookDir＋両目対称 pair＋自発光魔眼）を半透明ゼロで描く。",
  inputs: {
    in: { optional: true, doc: "任意の下地（顔パーツ等の上へ直接重ねられる）" },
  },
  params: {
    style: p.enum({
      default: "anime",
      options: EYE_STYLES,
      doc: "瞳スタイル（anime=多段虹彩＆二重ハイライト / pixel=小型キャラ向け 2〜3px / fierce=鋭い戦士の吊り目 / serpent=縦スリット竜・魔族眼 / glowing=自発光精霊・魔眼）。",
    }),
    emotion: p.enum({
      default: "neutral",
      options: EYE_EMOTIONS,
      doc: "表情プリセット（neutral / happy / angry / sad / surprised / wink / closed）。",
    }),
    x: p.int({ default: 28, min: 0, max: 512, hardMin: -128, hardMax: 1024, doc: "中心 X（pair=true 時は両目の中央、false 時は単眼中心）。" }),
    y: p.int({ default: 22, min: 0, max: 512, hardMin: -128, hardMax: 1024, doc: "瞳の中心 Y（px）。" }),
    eyeW: p.int({ default: 6, min: 2, max: 20, hardMin: 2, hardMax: 48, doc: "片目の横幅（px。pixel は 2〜3、anime ポートレートは 5〜8 が最適）。" }),
    eyeH: p.int({ default: 5, min: 2, max: 16, hardMin: 2, hardMax: 40, doc: "片目の縦高さ（px）。" }),
    pair: p.bool({ default: true, doc: "true で左右対称に両目と眉を自動配置、false で単眼のみ描く。" }),
    spacing: p.int({ default: 6, min: 1, max: 40, hardMin: 0, hardMax: 256, doc: "pair=true 時の左右の内目頭の間隔（px）。" }),
    lookDir: p.vec2({
      default: [0, 0],
      doc: "視線オフセット [dx, dy]（-1..1 推奨。アニメ式で左右に視線を動かせる）。",
    }),
    irisRamp: p.ramp({ default: "", doc: "虹彩の暗→中→明ランプ（省略時は既定の蒼色宝石虹彩）。" }),
    lashColor: p.color({ default: "#161028", doc: "上まつ毛・瞳孔・眉の濃いインク色。" }),
    scleraColor: p.color({ default: "#f4f4fc", doc: "白目（強膜）の色。" }),
    highlightColor: p.color({ default: "#ffffff", doc: "瞳キャッチライト（光沢ハイライト）の色。" }),
    browOffset: p.int({ default: 2, min: 0, max: 8, hardMin: 0, hardMax: 24, doc: "上まつ毛から眉までの距離（px。0 で眉なし）。" }),
    blushColor: p.color({ default: "", optional: true, doc: "任意の頬紅カラー（指定すると両目の外下に 2px 頬紅を描く）。" }),
    emissive: p.int({ default: 0, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "HD-2D 自発光強度（glowing/serpent 魔眼・竜眼で pixel.bloom 連動）。" }),
    height: p.int({ default: 244, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "高さマップ基準値（顔パーツより手前を推奨）。" }),
  },
  example: {
    style: "anime",
    emotion: "neutral",
    x: 28,
    y: 22,
    eyeW: 6,
    eyeH: 5,
    pair: true,
    spacing: 6,
    lookDir: [0, 0],
    irisRamp: "@gem",
    lashColor: "@ink",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const style = ctx.enumVal("style") as EyeStyle;
    const emotion = ctx.enumVal("emotion") as EyeEmotion;
    const cx = ctx.int("x");
    const cy = ctx.int("y");
    const eyeW = Math.max(2, ctx.int("eyeW"));
    const eyeH = Math.max(2, ctx.int("eyeH"));
    const pair = ctx.bool("pair");
    const spacing = Math.max(0, ctx.int("spacing"));
    const look = ctx.vec2("lookDir");
    const irisRes = ctx.ramp("irisRamp");
    const lashCol: Rgba = ctx.color("lashColor") ?? [22, 16, 40, 255];
    const scleraCol: Rgba = ctx.color("scleraColor") ?? [244, 244, 252, 255];
    const hiCol: Rgba = ctx.color("highlightColor") ?? [255, 255, 255, 255];
    const browOffset = Math.max(0, ctx.int("browOffset"));
    const blushCol = ctx.color("blushColor");
    const emissiveRaw = Math.max(0, Math.min(255, ctx.int("emissive")));
    const effEmissive = style === "glowing" ? Math.max(emissiveRaw, 220) : emissiveRaw;
    const zHeight = Math.max(1, Math.min(255, ctx.int("height")));

    const irisCols: readonly Rgba[] =
      irisRes.ramp && irisRes.ramp.colors.length >= 2 ? irisRes.ramp.colors : DEFAULT_IRIS_RAMP;
    const irisDark = irisCols[0]!;
    const irisMid = irisCols[Math.floor((irisCols.length - 1) * 0.55)]!;
    const irisBright = irisCols[irisCols.length - 1]!;
    const scleraShade = mixColor(scleraCol, darkenColor(irisDark, 0.1), 0.24);
    const browCol = mixColor(lashCol, irisDark, 0.2);
    const lashSoft = lightenColor(lashCol, 0.12);

    // 明示色画素（rampId=0）として描き、後段 pixel.shade で瞳が潰されないようにする
    const put = (px: number, py: number, col: Rgba, em = 0, spec = 0): void => {
      const ix = Math.round(px);
      const iy = Math.round(py);
      if (ix < 0 || ix >= w || iy < 0 || iy >= h) return;
      const idx = iy * w + ix;
      out.setPixel(ix, iy, [col[0], col[1], col[2], 255], 0, zHeight, 4);
      if (em > 0) out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, em);
      if (spec > 0) out.specularMap[idx] = Math.max(out.specularMap[idx]!, spec);
    };

    const drawSingleEye = (ecx: number, ecy: number, side: -1 | 1): void => {
      // side = -1 が画面左目、+1 が画面右目（外側方向 = side）
      const halfW = eyeW * 0.5;
      const halfH = eyeH * 0.5;
      const x0 = Math.round(ecx - halfW);
      const x1 = x0 + eyeW - 1;
      const y0 = Math.round(ecy - halfH);
      const y1 = y0 + eyeH - 1;

      const isClosed = emotion === "closed" || (emotion === "wink" && side === 1);
      const isHappy = emotion === "happy";

      // 1. 眉の描画（browOffset > 0 のとき）
      if (browOffset > 0 && style !== "pixel") {
        const browBaseY = y0 - browOffset - (emotion === "surprised" ? 1 : 0);
        for (let dx = 0; dx < eyeW; dx++) {
          const u = eyeW <= 1 ? 0.5 : dx / (eyeW - 1); // 0=左端, 1=右端
          // innerU: 0=内目頭側, 1=外目尻側
          const innerU = side === -1 ? 1 - u : u;
          let dy = 0;
          if (emotion === "angry" || style === "fierce" || style === "serpent") {
            dy = Math.round((0.55 - innerU) * 1.6);
          } else if (emotion === "sad") {
            dy = Math.round((innerU - 0.5) * 1.6);
          } else if (emotion === "surprised" || emotion === "happy") {
            dy = -Math.round(Math.sin(u * Math.PI) * 1.1);
          } else {
            dy = innerU < 0.2 || innerU > 0.85 ? 0 : -1;
            if (eyeW <= 4) dy = 0;
          }
          put(x0 + dx, browBaseY + dy, browCol);
        }
      }

      // 2. 閉じ目／笑顔アーチ目（段差のない滑らか連結カーブ）
      if (isClosed || isHappy) {
        let prevY = -999;
        for (let dx = 0; dx < eyeW; dx++) {
          const u = eyeW <= 1 ? 0.5 : dx / (eyeW - 1);
          const arch = Math.sin(u * Math.PI);
          const py = isHappy
            ? Math.round(ecy + 0.6 - arch * Math.min(1.6, Math.max(1, halfH * 0.58)))
            : Math.round(ecy + 0.4 + arch * Math.min(0.9, halfH * 0.3));
          put(x0 + dx, py, lashCol);
          if (prevY !== -999 && Math.abs(py - prevY) > 1) {
            put(x0 + dx, Math.round((py + prevY) * 0.5), lashCol);
          }
          prevY = py;
        }
        // 閉じ目でも頬紅があれば描く
        if (blushCol) {
          const bx = side === -1 ? x0 : x1 - 1;
          put(bx, y1 + 1, blushCol);
          put(bx + 1, y1 + 1, blushCol);
        }
        return;
      }

      // 3. 小型ドットキャラ用 pixel スタイル（2〜3px）
      if (style === "pixel" || (eyeW <= 3 && eyeH <= 3)) {
        const shiftX = Math.max(-1, Math.min(1, Math.round(look[0])));
        for (let py = y0; py <= y1; py++) {
          for (let px = x0; px <= x1; px++) {
            const topRow = py === y0;
            const botRow = py === y1;
            const hiColPos = px === Math.max(x0, Math.min(x1, x0 + (shiftX > 0 ? 1 : 0)));
            if (topRow && hiColPos) {
              put(px, py, hiCol, effEmissive > 0 ? 255 : 0, 220);
            } else if (botRow) {
              put(px, py, irisBright, effEmissive, 150);
            } else {
              put(px, py, lashCol, Math.round(effEmissive * 0.5));
            }
          }
        }
        if (blushCol) {
          const bx = side === -1 ? x0 - 1 : x1 + 1;
          put(bx, y1 + 1, blushCol);
        }
        return;
      }

      // 4. 表現豊かな中〜大型瞳（anime / fierce / serpent / glowing）
      const effH = emotion === "surprised" ? Math.min(eyeH + 1, eyeH + 1) : style === "fierce" ? Math.max(3, eyeH - 1) : eyeH;
      const ey0 = Math.round(ecy - effH * 0.5);
      const ey1 = ey0 + effH - 1;

      const maxShiftX = Math.max(0.5, eyeW * 0.2);
      const maxShiftY = Math.max(0.4, effH * 0.16);
      const irisCx = ecx + Math.max(-1, Math.min(1, look[0])) * maxShiftX;
      const irisCy = ecy + Math.max(-1, Math.min(1, look[1])) * maxShiftY;
      const irisRx = Math.max(1.3, eyeW * (style === "serpent" ? 0.38 : 0.34));
      const irisRy = Math.max(1.4, effH * 0.44);

      // 4a. 白目＆虹彩・瞳孔塗り
      for (let py = ey0; py <= ey1; py++) {
        const v = effH <= 1 ? 0.5 : (py - ey0) / (effH - 1); // 0=上端, 1=下端
        for (let px = x0; px <= x1; px++) {
          const u = eyeW <= 1 ? 0.5 : (px - x0) / (eyeW - 1);
          const innerU = side === -1 ? 1 - u : u; // 0=目頭, 1=目尻

          // 感情・スタイルによる上まぶた斜めライン切り落とし
          let lidCut = 0;
          if (emotion === "angry" || style === "fierce") {
            lidCut = (1 - innerU) * 0.32;
          } else if (emotion === "sad") {
            lidCut = innerU * 0.28;
          }
          if (v < lidCut) continue;

          // 角丸クリッピング（上下四隅の 1px を落として自然なアーモンド形）
          const atCorner = (px === x0 || px === x1) && (py === ey0 || py === ey1);
          if (atCorner && eyeW >= 5 && effH >= 4) continue;

          // 上端 1px は上まつ毛ライン
          if (py === ey0 || (v - lidCut < 0.22 && py <= ey0 + 1)) {
            put(px, py, lashCol);
            continue;
          }

          // 虹彩判定
          const ndx = (px + 0.5 - irisCx) / irisRx;
          const ndy = (py + 0.5 - irisCy) / irisRy;
          const dIris = Math.hypot(ndx, ndy);

          if (style === "glowing") {
            const gCol = dIris < 0.55 ? hiCol : dIris < 1.05 ? irisBright : irisMid;
            put(px, py, gCol, effEmissive, 210);
          } else if (style === "serpent") {
            // 竜・魔族眼：虹彩全体が鋭く輝き、中央に縦長スリット瞳孔
            const inSlit = Math.abs(px + 0.5 - irisCx) <= Math.max(0.55, eyeW * 0.09) && Math.abs(ndy) < 0.88;
            if (inSlit) {
              put(px, py, lashCol, Math.round(effEmissive * 0.2), 160);
            } else if (dIris <= 1.25) {
              const sCol = v < 0.4 ? irisMid : v > 0.72 ? irisBright : irisBright;
              put(px, py, sCol, effEmissive > 0 ? effEmissive : 150, 190);
            } else {
              put(px, py, irisDark, Math.round(effEmissive * 0.45));
            }
          } else if (dIris <= 1.05) {
            // anime / fierce：上側暗虹彩 → 中央瞳孔 → 下側三日月ハイライト
            const inPupil = dIris < 0.46 && v > 0.28 && v < 0.78;
            if (inPupil) {
              put(px, py, lashCol, 0, 140);
            } else if (v >= 0.68) {
              put(px, py, irisBright, effEmissive, 180);
            } else if (v <= 0.42) {
              put(px, py, irisDark, Math.round(effEmissive * 0.55), 120);
            } else {
              put(px, py, irisMid, Math.round(effEmissive * 0.8), 150);
            }
          } else {
            // 白目（上端直下 1 行はまつ毛の落ち影でわずかに暗く）
            const inShadowBand = py <= ey0 + 1;
            put(px, py, inShadowBand ? scleraShade : scleraCol, 0, 80);
          }
        }
      }

      // 4b. 外目尻のまつ毛アクセント（1px の繊細な跳ね上げ）
      if (eyeW >= 5) {
        const outerX = side === -1 ? x0 : x1;
        put(outerX, ey0 + 1, lashSoft);
      }

      // 4c. 鮮烈なキャッチライト（左上主光沢＋右下の微小反射点）
      if (style !== "glowing") {
        const hiX = Math.max(x0 + 1, Math.min(x1 - 1, Math.round(irisCx - irisRx * 0.38)));
        const hiY = Math.max(ey0 + 1, Math.min(ey1 - 1, Math.round(irisCy - irisRy * 0.26)));
        put(hiX, hiY, hiCol, effEmissive > 0 ? 255 : 0, 250);
        if (eyeW >= 7 && effH >= 5 && style === "anime") {
          const hi2X = Math.max(x0 + 1, Math.min(x1 - 1, Math.round(irisCx + irisRx * 0.42)));
          const hi2Y = Math.max(ey0 + 1, Math.min(ey1, Math.round(irisCy + irisRy * 0.42)));
          put(hi2X, hi2Y, hiCol, effEmissive > 0 ? 210 : 0, 220);
        }
      }

      // 4d. 任意の頬紅（外下 2×1px）
      if (blushCol) {
        const bx = side === -1 ? x0 : x1 - 1;
        put(bx, ey1 + 1, blushCol);
        put(bx + 1, ey1 + 1, blushCol);
      }
    };

    if (pair) {
      const offset = Math.round((spacing + eyeW) * 0.5);
      drawSingleEye(cx - offset, cy, -1);
      drawSingleEye(cx + offset, cy, 1);
    } else {
      drawSingleEye(cx, cy, -1);
    }

    return out;
  },
});
