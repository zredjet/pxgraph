import { collectPaletteOpaqueColors, colorDistSq, mixColor, nearestColor } from "../../graph/color";
import type { Rgba } from "../../graph/types";
import { FLAG_SHADOW, type PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const AA_MODES = ["corner", "slope", "silhouette", "all"] as const;
export type AaMode = (typeof AA_MODES)[number];

export default defineNode({
  type: "pixel.aa",
  summary:
    "ドット絵専用のピクセル規律アンチエイリアス。corner（L 字内角 1px）、slope（緩斜面 2:1〜6:1 のスパン長比例グラデーション AA）、silhouette（外周斜め階段の背景調和 AA）、all に対応し、cleanJaggies で曲線上の不揃い飛び出しも自動整形できる",
  inputs: {
    in: { doc: "ジャギーを和らげる入力画像" },
  },
  params: {
    mode: p.enum({
      default: "corner",
      options: AA_MODES,
      doc: "corner=従来の L 字内角 1px AA / slope=緩斜面ラン長比例 AA（マント・剣・屋根向け） / silhouette=外周シルエット階段の背景馴染ませ（半透明ゼロ） / all=slope＋silhouette",
    }),
    strength: p.number({
      default: 0.45,
      min: 0.1,
      max: 0.85,
      hardMin: 0.05,
      hardMax: 0.95,
      doc: "角・階段に置く中間色のブレンド比（大きいほど隣接色・背景色に近づく）",
    }),
    threshold: p.int({
      default: 40,
      min: 10,
      max: 200,
      hardMin: 1,
      doc: "色境界とみなす色差のしきい値",
    }),
    maxSpan: p.int({
      default: 6,
      min: 2,
      max: 12,
      hardMin: 2,
      hardMax: 24,
      doc: "mode=slope / silhouette / all でスロープ AA 対象とする階段ランの最大長さ（px）",
    }),
    bgColor: p.color({
      default: "#181425",
      doc: "mode=silhouette / all で外周斜め階段を馴染ませる想定背景色（半透明を使わず不透明中間色へスナップ）",
    }),
    cleanJaggies: p.bool({
      default: false,
      doc: "true にすると AA 前に内部色境界の孤立 1px 飛び出しジャギー（3 方向を同色に囲まれた 1px 突起）を安全整形する",
    }),
    preserveExplicit: p.bool({
      default: true,
      doc: "mode=slope / cleanJaggies 時、明示色画素（rampId=0: 目・輪郭等）を保護する",
    }),
    snapToPalette: p.bool({
      default: true,
      doc: "true にすると生成した中間色を既存 palette 内の最も近い色へ丸め、色数を増やさない",
    }),
  },
  example: { in: "shaded", mode: "slope", strength: 0.5, cleanJaggies: true, snapToPalette: true },
  execute(ctx) {
    const srcInput = ctx.requireInput("in");
    const w = srcInput.width;
    const h = srcInput.height;
    const mode = ctx.enumVal("mode") as AaMode;
    const strength = ctx.number("strength");
    const thSq = ctx.int("threshold") * ctx.int("threshold") * 9;
    const maxSpan = ctx.int("maxSpan");
    const bgColor: Rgba = ctx.color("bgColor") ?? [24, 20, 37, 255];
    const cleanJaggies = ctx.bool("cleanJaggies");
    const preserveExplicit = ctx.bool("preserveExplicit");
    const snap = ctx.bool("snapToPalette");
    const pool = snap ? collectPaletteOpaqueColors(ctx.palette) : [];

    // 1. 任意の内部ジャギー整形（3 近傍が同一色かつ同一レイヤーの 1px 突起を安全に引っ込める）
    const src: PixelBuffer = srcInput.clone();
    if (cleanJaggies) {
      const cleaned = new Uint8Array(src.rgba);
      const DIRS4: readonly [number, number][] = [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          const p4 = idx * 4;
          if (src.rgba[p4 + 3]! < 255) continue;
          if ((src.flags[idx]! & FLAG_SHADOW) !== 0) continue;
          if (preserveExplicit && src.rampId[idx]! === 0) continue;
          const c0: Rgba = [src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!, 255];
          const lid = src.layerId[idx]!;
          const rid = src.rampId[idx]!;

          let matchColor: Rgba | null = null;
          let matchCount = 0;
          let sameSelf = 0;
          const nbCols: Rgba[] = [];
          for (const [dx, dy] of DIRS4) {
            const ni = (y + dy) * w + (x + dx);
            const np = ni * 4;
            if (src.rgba[np + 3]! < 255 || src.layerId[ni]! !== lid || src.rampId[ni]! !== rid) continue;
            const nc: Rgba = [src.rgba[np]!, src.rgba[np + 1]!, src.rgba[np + 2]!, 255];
            if (colorDistSq(c0, nc) < thSq * 0.25) sameSelf++;
            else nbCols.push(nc);
          }
          if (sameSelf <= 1 && nbCols.length >= 3) {
            for (const cand of nbCols) {
              let cnt = 0;
              for (const other of nbCols) {
                if (colorDistSq(cand, other) < thSq * 0.25) cnt++;
              }
              if (cnt >= 3) {
                matchColor = cand;
                matchCount = cnt;
                break;
              }
            }
          }
          if (matchColor && matchCount >= 3) {
            cleaned[p4] = matchColor[0];
            cleaned[p4 + 1] = matchColor[1];
            cleaned[p4 + 2] = matchColor[2];
          }
        }
      }
      src.rgba.set(cleaned);
    }

    const out = src.clone();

    const get = (x: number, y: number): Rgba | null => {
      if (x < 0 || x >= w || y < 0 || y >= h) return null;
      const p4 = (y * w + x) * 4;
      const a = src.rgba[p4 + 3]!;
      if (a === 0) return null;
      return [src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!, a];
    };

    const same = (a: Rgba | null, b: Rgba | null): boolean => {
      if (!a || !b) return false;
      return colorDistSq(a, b) < thSq * 0.25;
    };

    const writeBlend = (x: number, y: number, c0: Rgba, target: Rgba, ratio: number): void => {
      const mixed = mixColor(c0, target, ratio);
      const finalCol = snap && pool.length > 0 ? nearestColor(mixed, pool) : mixed;
      const p4 = (y * w + x) * 4;
      out.rgba[p4] = finalCol[0];
      out.rgba[p4 + 1] = finalCol[1];
      out.rgba[p4 + 2] = finalCol[2];
    };

    // 2. mode === "corner": 既存 1px L 字内角 AA（0 バイト完全後方互換）
    if (mode === "corner") {
      const corners: readonly [[number, number], [number, number], [number, number], [number, number]][] = [
        [[-1, 0], [0, -1], [1, 0], [0, 1]],
        [[1, 0], [0, -1], [-1, 0], [0, 1]],
        [[-1, 0], [0, 1], [1, 0], [0, -1]],
        [[1, 0], [0, 1], [-1, 0], [0, -1]],
      ];

      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const c0 = get(x, y);
          if (!c0 || c0[3] < 255) continue;
          for (const [[ax, ay], [bx, by], [ox, oy], [px, py]] of corners) {
            const ca = get(x + ax, y + ay);
            const cb = get(x + bx, y + by);
            const co = get(x + ox, y + oy);
            const cp = get(x + px, y + py);
            if (!ca || !cb || !co || !cp) continue;
            if (same(ca, cb) && same(c0, co) && same(c0, cp) && colorDistSq(c0, ca) >= thSq) {
              const extA = get(x + ax - bx, y + ay - by);
              const extB = get(x + bx - ax, y + by - ay);
              if (same(extA, ca) || same(extB, cb)) {
                writeBlend(x, y, c0, ca, strength);
                break;
              }
            }
          }
        }
      }
      return out;
    }

    const canEditInternal = (x: number, y: number): boolean => {
      const idx = y * w + x;
      if (src.rgba[idx * 4 + 3]! < 255) return false;
      if ((src.flags[idx]! & FLAG_SHADOW) !== 0) return false;
      if (preserveExplicit && src.rampId[idx]! === 0) return false;
      return true;
    };

    // 3. mode === "slope" | "all": スロープ長比例グラデーション AA（水平＆垂直ラン解析）
    if (mode === "slope" || mode === "all") {
      // 水平ラン走査（上下のコントラスト境界を検出）
      for (const side of [-1, 1] as const) {
        for (let y = 1; y < h - 1; y++) {
          let x = 1;
          while (x < w - 1) {
            const c0 = get(x, y);
            const n0 = get(x, y + side);
            if (!c0 || c0[3] < 255 || !n0 || n0[3] < 255 || colorDistSq(c0, n0) < thSq) {
              x++;
              continue;
            }
            let x1 = x;
            while (x1 + 1 < w - 1) {
              const cn = get(x1 + 1, y);
              const nn = get(x1 + 1, y + side);
              if (!cn || !nn || !same(cn, c0) || !same(nn, n0)) break;
              x1++;
            }
            const runLen = x1 - x + 1;
            if (runLen >= 2 && runLen <= maxSpan) {
              // 左端が階段の折れ目か（左隣が n0 色かつ反対側が c0 色の厚みあり）
              const stepLeft = same(get(x - 1, y), n0) && same(get(x, y - side), c0);
              const stepRight = same(get(x1 + 1, y), n0) && same(get(x1, y - side), c0);
              const aaCount = runLen >= 4 ? 2 : 1;

              if (stepLeft && !stepRight) {
                for (let k = 0; k < aaCount && x + k <= x1; k++) {
                  if (!canEditInternal(x + k, y)) continue;
                  const ratio = k === 0 ? strength * 0.72 : strength * 0.36;
                  writeBlend(x + k, y, c0, n0, ratio);
                }
              } else if (stepRight && !stepLeft) {
                for (let k = 0; k < aaCount && x1 - k >= x; k++) {
                  if (!canEditInternal(x1 - k, y)) continue;
                  const ratio = k === 0 ? strength * 0.72 : strength * 0.36;
                  writeBlend(x1 - k, y, c0, n0, ratio);
                }
              }
            }
            x = x1 + 1;
          }
        }
      }

      // 垂直ラン走査（左右のコントラスト境界を検出）
      for (const side of [-1, 1] as const) {
        for (let x = 1; x < w - 1; x++) {
          let y = 1;
          while (y < h - 1) {
            const c0 = get(x, y);
            const n0 = get(x + side, y);
            if (!c0 || c0[3] < 255 || !n0 || n0[3] < 255 || colorDistSq(c0, n0) < thSq) {
              y++;
              continue;
            }
            let y1 = y;
            while (y1 + 1 < h - 1) {
              const cn = get(x, y1 + 1);
              const nn = get(x + side, y1 + 1);
              if (!cn || !nn || !same(cn, c0) || !same(nn, n0)) break;
              y1++;
            }
            const runLen = y1 - y + 1;
            if (runLen >= 2 && runLen <= maxSpan) {
              const stepTop = same(get(x, y - 1), n0) && same(get(x - side, y), c0);
              const stepBot = same(get(x, y1 + 1), n0) && same(get(x - side, y1), c0);
              const aaCount = runLen >= 4 ? 2 : 1;

              if (stepTop && !stepBot) {
                for (let k = 0; k < aaCount && y + k <= y1; k++) {
                  if (!canEditInternal(x, y + k)) continue;
                  const ratio = k === 0 ? strength * 0.72 : strength * 0.36;
                  writeBlend(x, y + k, c0, n0, ratio);
                }
              } else if (stepBot && !stepTop) {
                for (let k = 0; k < aaCount && y1 - k >= y; k++) {
                  if (!canEditInternal(x, y1 - k)) continue;
                  const ratio = k === 0 ? strength * 0.72 : strength * 0.36;
                  writeBlend(x, y1 - k, c0, n0, ratio);
                }
              }
            }
            y = y1 + 1;
          }
        }
      }
    }

    // 4. mode === "silhouette" | "all": 外周シルエット階段の背景馴染ませ AA（半透明ゼロ・不透明維持）
    if (mode === "silhouette" || mode === "all") {
      const isTrans = (x: number, y: number): boolean =>
        x < 0 || x >= w || y < 0 || y >= h || src.rgba[(y * w + x) * 4 + 3]! === 0;
      const isSolid = (x: number, y: number): boolean =>
        x >= 0 && x < w && y >= 0 && y < h && src.rgba[(y * w + x) * 4 + 3]! === 255 && (src.flags[y * w + x]! & FLAG_SHADOW) === 0;

      // 水平外周階段
      for (const side of [-1, 1] as const) {
        for (let y = 0; y < h; y++) {
          let x = 0;
          while (x < w) {
            if (!isSolid(x, y) || !isTrans(x, y + side)) {
              x++;
              continue;
            }
            let x1 = x;
            while (x1 + 1 < w && isSolid(x1 + 1, y) && isTrans(x1 + 1, y + side)) x1++;
            const runLen = x1 - x + 1;
            if (runLen >= 2 && runLen <= maxSpan) {
              const openLeft = isTrans(x - 1, y) && isSolid(x, y - side);
              const openRight = isTrans(x1 + 1, y) && isSolid(x1, y - side);
              if (openLeft && !openRight) {
                const c0 = get(x, y);
                if (c0 && colorDistSq(c0, bgColor) >= thSq) writeBlend(x, y, c0, bgColor, strength * 0.6);
              } else if (openRight && !openLeft) {
                const c0 = get(x1, y);
                if (c0 && colorDistSq(c0, bgColor) >= thSq) writeBlend(x1, y, c0, bgColor, strength * 0.6);
              }
            }
            x = x1 + 1;
          }
        }
      }

      // 垂直外周階段
      for (const side of [-1, 1] as const) {
        for (let x = 0; x < w; x++) {
          let y = 0;
          while (y < h) {
            if (!isSolid(x, y) || !isTrans(x + side, y)) {
              y++;
              continue;
            }
            let y1 = y;
            while (y1 + 1 < h && isSolid(x, y1 + 1) && isTrans(x + side, y1 + 1)) y1++;
            const runLen = y1 - y + 1;
            if (runLen >= 2 && runLen <= maxSpan) {
              const openTop = isTrans(x, y - 1) && isSolid(x - side, y);
              const openBot = isTrans(x, y1 + 1) && isSolid(x - side, y1);
              if (openTop && !openBot) {
                const c0 = get(x, y);
                if (c0 && colorDistSq(c0, bgColor) >= thSq) writeBlend(x, y, c0, bgColor, strength * 0.6);
              } else if (openBot && !openTop) {
                const c0 = get(x, y1);
                if (c0 && colorDistSq(c0, bgColor) >= thSq) writeBlend(x, y1, c0, bgColor, strength * 0.6);
              }
            }
            y = y1 + 1;
          }
        }
      }
    }

    return out;
  },
});
