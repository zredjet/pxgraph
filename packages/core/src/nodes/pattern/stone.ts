import { hash01, posMod } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "pattern.stone",
  summary:
    "シームレス対応のボロノイ自然岩・石畳・洞窟壁パターンを生成する。不規則な石塊・欠けたベベル・石ごとの高さムラと目地を持ち、pixel.shade(ao) や法線マップと相性抜群",
  inputs: {},
  params: {
    cellsX: p.int({ default: 3, min: 1, max: 16, hardMin: 1, hardMax: 32, animatable: false, doc: "横方向の石の数" }),
    cellsY: p.int({ default: 3, min: 1, max: 16, hardMin: 1, hardMax: 32, animatable: false, doc: "縦方向の石の数" }),
    mortar: p.number({
      default: 0.9,
      min: 0,
      max: 4,
      hardMin: 0,
      hardMax: 8,
      doc: "石の隙間の目地幅（px。0 で目地なし、0.8〜1.4 で 1px 亀裂）",
    }),
    bevel: p.number({
      default: 2.2,
      min: 0.5,
      max: 8,
      hardMin: 0.2,
      hardMax: 16,
      doc: "石の縁の丸み・面取り幅（px）",
    }),
    jitter: p.number({
      default: 0.3,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "石ごとの高さ・明暗のばらつき",
    }),
    irregularity: p.number({
      default: 0.72,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "石の形・配置の不規則さ（0 で格子状、0.7〜0.9 で自然石）",
    }),
    roughness: p.number({
      default: 0.35,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "石表面のざらつき・欠けの有機揺らぎ",
    }),
    ramp: p.ramp({ doc: '石の明暗ランプ（例: "@stone"）' }),
    color: p.color({ default: "#7b8296", optional: true, doc: "ramp 未指定時の単色" }),
    mortarColor: p.color({ default: "#222034", optional: true, doc: "目地・亀裂の色（ramp 対象外として保護される）" }),
    offset: p.vec2({ default: [0, 0], doc: "全体の平行移動オフセット [dx, dy]" }),
    tile: p.enum({
      default: "auto",
      options: ["auto", "true", "false"],
      doc: "シームレス折り返し（auto は canvas.tile に追従）",
    }),
    seed: p.int({ default: 1, min: 0, max: 9999, animatable: false, doc: "石配置の決定的乱数シード" }),
  },
  example: {
    cellsX: 3,
    cellsY: 3,
    mortar: 1.0,
    bevel: 2.2,
    jitter: 0.3,
    ramp: "@stone",
    mortarColor: "@mortar",
    seed: 5,
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const cellsX = ctx.int("cellsX");
    const cellsY = ctx.int("cellsY");
    const mortar = ctx.number("mortar");
    const bevel = ctx.number("bevel");
    const jitter = ctx.number("jitter");
    const irregularity = ctx.number("irregularity");
    const roughness = ctx.number("roughness");
    const rampVal = ctx.ramp("ramp");
    const fallbackColor = ctx.color("color") ?? ([123, 130, 150, 255] as const);
    const mortarColor = ctx.color("mortarColor");
    const [ox, oy] = ctx.vec2("offset");
    const tileMode = ctx.enumVal("tile");
    const tile = tileMode === "auto" ? ctx.canvas.tile : tileMode === "true";
    const seed = ctx.int("seed");

    const cellW = w / cellsX;
    const cellH = h / cellsY;
    const baseFill: Rgba = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, 0.58) : fallbackColor;

    // 各セルの特徴点位置（ローカル 0..1）を事前計算
    const featurePoint = (gx: number, gy: number): { fx: number; fy: number; id: number; hBias: number } => {
      const wx = tile ? posMod(gx, cellsX) : gx;
      const wy = tile ? posMod(gy, cellsY) : gy;
      const rx = hash01(wx * 13 + 5, wy * 29 + 7, seed);
      const ry = hash01(wx * 37 + 11, wy * 17 + 3, seed + 101);
      const hb = hash01(wx * 23 + 19, wy * 41 + 13, seed + 211);
      const margin = (1 - irregularity * 0.72) * 0.5;
      const span = 1 - margin * 2;
      const fx = (gx + margin + rx * span) * cellW;
      const fy = (gy + margin + ry * span) * cellH;
      const id = (posMod(wx, 64) * 64 + posMod(wy, 64)) % 1000;
      return { fx, fy, id, hBias: (hb - 0.5) * 2 };
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sx = tile ? posMod(x - ox, w) : x - ox;
        const sy = tile ? posMod(y - oy, h) : y - oy;
        const gx0 = Math.floor(sx / cellW);
        const gy0 = Math.floor(sy / cellH);

        let d1 = Infinity;
        let d2 = Infinity;
        let nearestId = 1;
        let nearestBias = 0;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const fp = featurePoint(gx0 + dx, gy0 + dy);
            const d = Math.hypot(sx - fp.fx, sy - fp.fy);
            if (d < d1) {
              d2 = d1;
              d1 = d;
              nearestId = fp.id;
              nearestBias = fp.hBias;
            } else if (d < d2) {
              d2 = d;
            }
          }
        }

        // 表面の有機的なざらつき（タイル境界でも連続）
        const nx = tile ? posMod(x, w) : x;
        const ny = tile ? posMod(y, h) : y;
        const grit = (hash01(nx, ny, seed + 307) - 0.5) * 2;
        const edgeDist = (d2 - d1) * 0.5 + grit * roughness * 0.45;

        if (mortar > 0 && edgeDist < mortar) {
          if (mortarColor && mortarColor[3] > 0) {
            out.setPixel(x, y, mortarColor, 0, 44, 1, false);
          }
          continue;
        }

        const innerDist = Math.max(0, edgeDist - mortar);
        const bev = Math.min(1, (innerDist + 0.4) / Math.max(0.5, bevel));
        const dome = Math.sqrt(Math.max(0, bev * (2 - bev)));
        const hVal = Math.max(
          70,
          Math.min(250, Math.round(112 + dome * 102 + nearestBias * jitter * 44 + grit * roughness * 24)),
        );
        const col = rampVal.ramp
          ? pickRampTone(rampVal.ramp.colors, Math.max(0, Math.min(1, 0.42 + dome * 0.35 + nearestBias * jitter * 0.2)))
          : baseFill;
        // 石ごとに別 layerId を割り当てて pixel.shade(ao) で亀裂に自然な AO を入れる
        out.setPixel(x, y, col, rampVal.rampId, hVal, 10 + (nearestId % 200), false);
      }
    }

    return out;
  },
});
