// Phase 26: pattern.ornament — 対称バロック・ゴシック・ケルト・回路・ダマスク・ルーン彫刻レリーフジェネレータ。
// 6 スタイル × 5 対称軸 × 立体ベベル heightMap × 解析 3D 法線 normalOverride × 任意 emissiveMap。
// composite.layers v2 の clip / heightAdd と組んで盾・鎧・扉・聖堂柱へ 1 ノードで彫刻できる。

import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const ORNAMENT_STYLES = ["filigree", "gothic", "celtic", "circuit", "damask", "runic"] as const;
export type OrnamentStyle = (typeof ORNAMENT_STYLES)[number];

export const ORNAMENT_SYMMETRIES = ["none", "x", "xy", "radial4", "radial8"] as const;
export type OrnamentSymmetry = (typeof ORNAMENT_SYMMETRIES)[number];

const DEFAULT_GOLD_RAMP: readonly Rgba[] = [
  [84, 52, 24, 255],
  [164, 114, 42, 255],
  [226, 178, 76, 255],
  [255, 240, 176, 255],
];

function encodeNormalByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
}

function sdSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / Math.max(1e-6, bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function sdBox(px: number, py: number, hx: number, hy: number): number {
  const dx = Math.abs(px) - hx;
  const dy = Math.abs(py) - hy;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0);
}

export default defineNode({
  type: "pattern.ornament",
  summary:
    "バロック金唐草（filigree）・ゴシックトレーサリー（gothic）・ケルト組み紐（celtic）・SF 発光回路（circuit）・王室ダマスク（damask）・古代ルーン刻印（runic）を 5 種対称軸・立体ベベル heightMap・解析 3D 法線 normalOverride 付きで描く彫刻レリーフ生成ノード。",
  inputs: {
    in: { optional: true, doc: "任意の下地（省略時は透明キャンバスへレリーフのみ描き、composite.layers の clip/heightAdd に流せる）" },
  },
  params: {
    style: p.enum({
      default: "filigree",
      options: ORNAMENT_STYLES,
      doc: "紋様スタイル（filigree / gothic / celtic / circuit / damask / runic）。",
    }),
    symmetry: p.enum({
      default: "xy",
      options: ORNAMENT_SYMMETRIES,
      doc: "対称軸（none=全面タイル / x=左右対称 / xy=上下左右 4 分割対称 / radial4=4 方向放射対称 / radial8=8 方向紋章ロゼット対称）。",
    }),
    x: p.int({ default: 0, min: 0, max: 512, hardMin: -128, hardMax: 1024, doc: "描画領域の左上 X（px）。" }),
    y: p.int({ default: 0, min: 0, max: 512, hardMin: -128, hardMax: 1024, doc: "描画領域の左上 Y（px）。" }),
    w: p.int({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "描画領域の幅（負値でキャンバス全幅）。" }),
    h: p.int({ default: -1, min: -1, max: 512, hardMin: -1, hardMax: 1024, doc: "描画領域の高さ（負値でキャンバス全高）。" }),
    scale: p.number({ default: 14, min: 6, max: 48, hardMin: 4, hardMax: 128, doc: "1 紋様モジュールの基準サイズ（px）。" }),
    thickness: p.number({ default: 1.45, min: 0.7, max: 4.0, hardMin: 0.5, hardMax: 8.0, doc: "唐草・配線・組み紐の線幅半径（px）。" }),
    density: p.number({ default: 0.72, min: 0.2, max: 1.0, hardMin: 0.1, hardMax: 1.0, doc: "細部装飾・配線・ルーンの充填密度（0..1）。" }),
    border: p.bool({ default: true, doc: "true にすると描画領域の外周へ彫刻ベベル額縁を同時に描く。" }),
    ramp: p.ramp({ default: "", doc: "彫刻レリーフのパレットランプ（省略時は既定のアンティーク金ランプ）。" }),
    bgColor: p.color({ default: "", optional: true, doc: "任意の背景塗り色（省略時は透明出力で clip/heightAdd 合成に最適）。" }),
    emissive: p.int({ default: 0, min: 0, max: 255, hardMin: 0, hardMax: 255, doc: "HD-2D 自発光強度（circuit 発光配線・runic 古代刻印で pixel.bloom 連動）。" }),
    height: p.int({ default: 224, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "レリーフ頂上の高さマップ基準値。" }),
    writeNormal: p.bool({ default: true, doc: "彫刻ベベル斜面の解析 3D 法線を normalOverride へ書き出す。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "回路配線・ルーン記号配置の決定論シード。" }),
  },
  example: {
    style: "filigree",
    symmetry: "radial8",
    scale: 14,
    thickness: 1.4,
    border: true,
    ramp: "@gold",
  },
  execute(ctx) {
    const base = ctx.input("in");
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(cw, ch);

    const style = ctx.enumVal("style") as OrnamentStyle;
    const symmetry = ctx.enumVal("symmetry") as OrnamentSymmetry;
    const x0 = Math.max(0, ctx.int("x"));
    const y0 = Math.max(0, ctx.int("y"));
    const rawW = ctx.int("w");
    const rawH = ctx.int("h");
    const rw = rawW < 0 ? cw - x0 : Math.min(cw - x0, rawW);
    const rh = rawH < 0 ? ch - y0 : Math.min(ch - y0, rawH);
    if (rw <= 0 || rh <= 0) return out;

    const scale = Math.max(4, ctx.number("scale"));
    const thick = Math.max(0.5, ctx.number("thickness"));
    const density = Math.max(0.1, Math.min(1, ctx.number("density")));
    const border = ctx.bool("border");
    const rampRes = ctx.ramp("ramp");
    const bgCol = ctx.color("bgColor");
    const emissiveVal = Math.max(0, Math.min(255, ctx.int("emissive")));
    const baseH = Math.max(1, Math.min(255, ctx.int("height")));
    const writeNormal = ctx.bool("writeNormal");
    const seed = ctx.int("seed");

    const ramp: readonly Rgba[] =
      rampRes.ramp && rampRes.ramp.colors.length >= 2 ? rampRes.ramp.colors : DEFAULT_GOLD_RAMP;
    const rId = rampRes.rampId;
    const dstNorm = writeNormal ? out.ensureNormalOverride() : null;

    const cx = x0 + rw * 0.5;
    const cy = y0 + rh * 0.5;
    const halfW = rw * 0.5;
    const halfH = rh * 0.5;

    // 対称空間への射影（入力はキャンバス連続座標）
    const foldCoords = (fx: number, fy: number): readonly [number, number] => {
      let lx = fx - cx;
      let ly = fy - cy;
      if (symmetry === "none") return [fx - x0, fy - y0];
      if (symmetry === "x") {
        lx = Math.abs(lx);
        return [lx, ly];
      }
      if (symmetry === "xy") {
        lx = Math.abs(lx);
        ly = Math.abs(ly);
        return [lx, ly];
      }
      if (symmetry === "radial4") {
        // 4 方向回転対称（90° ごとに第 1 象限へ回転射影：xy 鏡映や radial8 鏡映と明確に異なる 4 回転紋章対称）
        if (lx >= 0 && ly >= 0) return [lx, ly];
        if (lx < 0 && ly >= 0) return [ly, -lx];
        if (lx < 0 && ly < 0) return [-lx, -ly];
        return [-ly, lx];
      }
      // radial8: 極座標の 1/8 セクター（0..PI/4）へ折り畳む
      const r = Math.hypot(lx, ly);
      let ang = Math.atan2(ly, lx);
      if (ang < 0) ang += Math.PI * 2;
      const sector = Math.PI / 4;
      let localA = ang % sector;
      if (Math.floor(ang / sector) % 2 === 1) localA = sector - localA;
      return [Math.cos(localA) * r, Math.sin(localA) * r];
    };

    // 連続距離場（負値 = レリーフ内部、0 = 境界、正値 = 外側）＋ overUnder（ケルト上下織り高さ補正）
    const evalRelief = (fx: number, fy: number): { d: number; weaveBoost: number } => {
      const [ux, uy] = foldCoords(fx, fy);
      let d = 999;
      let weaveBoost = 0;

      if (style === "filigree") {
        // 中心ロゼット＋外周へ向かって渦巻く S 字バロック唐草スクロール＋葉蕾ダイヤ
        const r = Math.hypot(ux, uy);
        const s = scale;
        // 中央ロゼット輪＆中心宝玉ダイヤ
        d = Math.min(d, Math.abs(r - s * 0.36) - thick * 0.85);
        d = Math.min(d, Math.abs(ux) + Math.abs(uy) - s * 0.22);
        // 放射スクロール弧（各象限に巻く 2 段の唐草カール）
        const c1x = s * 0.72;
        const c1y = s * 0.36;
        const dArc1 = Math.abs(Math.hypot(ux - c1x, uy - c1y) - s * 0.38) - thick * 0.82;
        d = Math.min(d, dArc1);
        if (density > 0.45) {
          const c2x = s * 1.18;
          const c2y = s * 0.84;
          const dArc2 = Math.abs(Math.hypot(ux - c2x, uy - c2y) - s * 0.34) - thick * 0.78;
          d = Math.min(d, dArc2);
          // 唐草を結ぶ優雅な対角茎ライン
          d = Math.min(d, sdSegment(ux, uy, s * 0.28, s * 0.14, s * 1.35, s * 0.92) - thick * 0.75);
        }
        // 軸上のフルール・ド・リス蕾
        d = Math.min(d, Math.hypot(ux - s * 0.92, uy) - thick * 1.15);
        d = Math.min(d, Math.hypot(ux, uy - s * 0.92) - thick * 1.15);
      } else if (style === "gothic") {
        // ゴシック尖頭トレーサリー・四葉クォーターフォイル＋縦マリオン
        const s = scale;
        const mx = ((ux % s) + s) % s - s * 0.5;
        const my = ((uy % s) + s) % s - s * 0.5;
        // 2 中心尖頭アーチ輪郭
        const shift = s * 0.34;
        const rad = s * 0.68;
        const dArchL = Math.abs(Math.hypot(mx + shift, my - s * 0.12) - rad);
        const dArchR = Math.abs(Math.hypot(mx - shift, my - s * 0.12) - rad);
        const dArch = Math.max(dArchL, dArchR) - thick * 0.85;
        // 内接四葉（クォーターフォイル）ロゼット
        const qR = s * 0.22;
        const dQ = Math.min(
          Math.abs(Math.hypot(mx - qR * 0.75, my) - qR),
          Math.abs(Math.hypot(mx + qR * 0.75, my) - qR),
          Math.abs(Math.hypot(mx, my - qR * 0.75) - qR),
          Math.abs(Math.hypot(mx, my + qR * 0.75) - qR),
        ) - thick * 0.7;
        // 垂直マリオン柱
        const dCol = Math.abs(Math.abs(mx) - s * 0.46) - thick * 0.7;
        d = Math.min(dArch, dCol);
        if (density > 0.4) d = Math.min(d, dQ);
      } else if (style === "celtic") {
        // 交互に上下をくぐる斜めケルト組み紐ノット
        const s = Math.max(6, scale * 0.85);
        const a = (ux + uy) / s;
        const b = (ux - uy) / s;
        const fa = Math.abs(((a % 1) + 1) % 1 - 0.5) * s;
        const fb = Math.abs(((b % 1) + 1) % 1 - 0.5) * s;
        const bandW = thick * 1.15;
        const dA = fa - bandW;
        const dB = fb - bandW;
        const ia = Math.floor(a + 0.5);
        const ib = Math.floor(b + 0.5);
        const aOnTop = ((ia + ib) & 1) === 0;
        // 交差部で下側になる紐へ 1px のアンダー溝を彫って立体編み込みを表現
        if (dA < 0 && dB < 0) {
          d = Math.min(dA, dB);
          weaveBoost = aOnTop ? (dA < dB ? 10 : -14) : (dB < dA ? 10 : -14);
        } else {
          d = Math.min(dA, dB);
        }
        // 外縁ノット折り返しリング
        const ringD = Math.abs(Math.hypot(ux, uy) - s * 0.95) - thick * 0.8;
        if (density > 0.6) d = Math.min(d, ringD);
      } else if (style === "circuit") {
        // SF 基板の 90°/45° 配線トレース＋円形ビアパッド
        const cell = Math.max(5, Math.round(scale * 0.58));
        const gx = Math.floor(ux / cell);
        const gy = Math.floor(uy / cell);
        const lx = ux - (gx + 0.5) * cell;
        const ly = uy - (gy + 0.5) * cell;
        const h1 = hash01(gx, gy, seed, 13);
        const h2 = hash01(gx, gy, seed, 29);
        const half = cell * 0.5;
        const tr = thick * 0.72;
        if (h1 < density) {
          // 決定論的配線トポロジ（直進・L字・45度折れ・T分岐）
          const kind = Math.floor(h2 * 4);
          if (kind === 0) {
            d = Math.min(d, sdSegment(lx, ly, -half, 0, half, 0) - tr);
          } else if (kind === 1) {
            d = Math.min(d, sdSegment(lx, ly, 0, -half, 0, half) - tr);
          } else if (kind === 2) {
            d = Math.min(d, sdSegment(lx, ly, -half, 0, 0, 0) - tr);
            d = Math.min(d, sdSegment(lx, ly, 0, 0, half, half) - tr);
          } else {
            d = Math.min(d, sdSegment(lx, ly, -half, -half, 0, 0) - tr);
            d = Math.min(d, sdSegment(lx, ly, 0, 0, 0, half) - tr);
          }
          // 端子ビアパッド（中抜き円）
          if (h1 < density * 0.55) {
            const padR = Math.max(1.5, cell * 0.24);
            d = Math.min(d, Math.abs(Math.hypot(lx, ly) - padR) - tr * 0.7);
          }
        }
      } else if (style === "damask") {
        // 王室オジー曲線（波打つ菱形格子）＋中央アカンサス葉紋章
        const s = scale;
        const px = ((ux % s) + s) % s - s * 0.5;
        const py = ((uy % s) + s) % s - s * 0.5;
        const ogeeX = Math.cos((py / s) * Math.PI * 2) * (s * 0.22);
        const dOgee = Math.abs(Math.abs(px) - (s * 0.28 + ogeeX)) - thick * 0.78;
        // 中央の優美な葉型メダリオン
        const leaf1 = Math.hypot(px / 0.65, py / 1.15) - s * 0.22 * density;
        const leaf2 = Math.hypot((Math.abs(px) - s * 0.14) / 0.7, (py + s * 0.08) / 0.65) - s * 0.14 * density;
        d = Math.min(dOgee, leaf1, leaf2);
      } else {
        // runic: 構造化された古代ルーン文字グリフ帯（孤立点ゼロの直線＋斜線刻印）
        const cell = Math.max(6, Math.round(scale * 0.62));
        const gx = Math.floor(ux / cell);
        const gy = Math.floor(uy / cell);
        const lx = ux - (gx + 0.5) * cell;
        const ly = uy - (gy + 0.5) * cell;
        const half = cell * 0.34;
        const tr = thick * 0.65;
        const active = hash01(gx, gy, seed, 41) < density + 0.15;
        if (active) {
          const kind = Math.floor(hash01(gx, gy, seed, 53) * 5);
          // 共通の縦主軸（古代ルーン文字の骨格）
          d = Math.min(d, sdSegment(lx, ly, 0, -half, 0, half) - tr);
          if (kind === 0) {
            // フェフ／アンスズ型：右上2枝
            d = Math.min(d, sdSegment(lx, ly, 0, -half * 0.7, half, -half * 0.1) - tr);
            d = Math.min(d, sdSegment(lx, ly, 0, 0, half, half * 0.5) - tr);
          } else if (kind === 1) {
            // アルギズ型：Y字3又
            d = Math.min(d, sdSegment(lx, ly, 0, -half * 0.1, -half, -half) - tr);
            d = Math.min(d, sdSegment(lx, ly, 0, -half * 0.1, half, -half) - tr);
          } else if (kind === 2) {
            // ダイヤ刻印型（イングワズ）
            d = Math.min(d, Math.abs(Math.abs(lx) + Math.abs(ly) - half * 0.95) - tr);
          } else if (kind === 3) {
            // クロス／ナウディズ型
            d = Math.min(d, sdSegment(lx, ly, -half, -half * 0.4, half, half * 0.4) - tr);
            d = Math.min(d, sdSegment(lx, ly, -half * 0.7, half * 0.6, half * 0.7, -half * 0.6) - tr);
          } else {
            // ティアワズ矢型
            d = Math.min(d, sdSegment(lx, ly, 0, -half, -half * 0.85, -half * 0.1) - tr);
            d = Math.min(d, sdSegment(lx, ly, 0, -half, half * 0.85, -half * 0.1) - tr);
          }
        }
      }

      // 任意の額縁ベベル枠
      if (border) {
        const bx = fx - cx;
        const by = fy - cy;
        const frameOuter = sdBox(bx, by, Math.max(2, halfW - 1.5), Math.max(2, halfH - 1.5));
        const frameBand = Math.abs(frameOuter) - thick * 0.95;
        d = Math.min(d, frameBand);
      }

      return { d, weaveBoost };
    };

    const bevelSpan = Math.max(1.2, thick * 1.4);

    for (let py = y0; py < y0 + rh; py++) {
      for (let px = x0; px < x0 + rw; px++) {
        const fx = px + 0.5;
        const fy = py + 0.5;
        const res = evalRelief(fx, fy);

        if (res.d > 0) {
          if (bgCol) {
            out.setPixel(px, py, [bgCol[0], bgCol[1], bgCol[2], 255], 0, Math.max(1, baseH - 40), 1);
          }
          continue;
        }

        // レリーフ内部：SDF 勾配から厳密な 3D ベベル法線と段差高さを算出
        const eps = 0.65;
        const gx = (evalRelief(fx + eps, fy).d - evalRelief(fx - eps, fy).d) / (2 * eps);
        const gy = (evalRelief(fx, fy + eps).d - evalRelief(fx, fy - eps).d) / (2 * eps);
        const depthIn = Math.min(1, -res.d / bevelSpan);
        const slope = Math.sqrt(Math.max(0.05, 1 - depthIn * 0.75));
        const gLen = Math.hypot(gx, gy) || 1;
        const nx = (gx / gLen) * slope * 0.85;
        const ny = (gy / gLen) * slope * 0.85;
        const nz = Math.sqrt(Math.max(0.15, 1 - nx * nx - ny * ny));

        // 初期レリーフ陰影（左上光源 [-0.6, -0.7, 0.4]）
        const ndl = Math.max(0, nx * -0.6 + ny * -0.7 + nz * 0.4);
        const tone = Math.max(0, Math.min(1, 0.25 + ndl * 0.58 + depthIn * 0.22 + res.weaveBoost * 0.015));
        const cIdx = Math.max(0, Math.min(ramp.length - 1, Math.round(tone * (ramp.length - 1))));
        const col = ramp[cIdx]!;
        const hVal = Math.max(1, Math.min(255, Math.round(baseH - 18 + depthIn * 24 + res.weaveBoost)));

        const idx = py * cw + px;
        out.setPixel(px, py, [col[0], col[1], col[2], 255], rId, hVal, 6);
        out.specularMap[idx] = Math.max(out.specularMap[idx]!, Math.round(135 + depthIn * 95));
        if (emissiveVal > 0) {
          out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, Math.round(emissiveVal * (0.65 + 0.35 * depthIn)));
        }
        if (dstNorm) {
          const dp = idx * 4;
          dstNorm[dp] = encodeNormalByte(nx);
          dstNorm[dp + 1] = encodeNormalByte(ny);
          dstNorm[dp + 2] = encodeNormalByte(nz);
          dstNorm[dp + 3] = 255;
        }
      }
    }

    return out;
  },
});
