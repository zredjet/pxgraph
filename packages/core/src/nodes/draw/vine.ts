import { darkenColor, lightenColor } from "../../graph/color";
import { hash01 } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export const VINE_MODES = ["hanging", "climbing", "drape"] as const;
export type VineMode = (typeof VINE_MODES)[number];

const DEFAULT_STEM_RAMP: readonly Rgba[] = [
  [36, 46, 30, 255],
  [64, 82, 46, 255],
  [96, 118, 68, 255],
];

const DEFAULT_LEAF_RAMP: readonly Rgba[] = [
  [26, 56, 38, 255],
  [46, 102, 54, 255],
  [84, 152, 72, 255],
  [148, 206, 102, 255],
];

interface VineSample {
  x: number;
  y: number;
  u: number;
  tx: number;
  ty: number;
}

export default defineNode({
  type: "draw.vine",
  summary:
    "カテナリー懸垂線（hanging）・壁面這い上がり（climbing）・垂下カーテン（drape）に沿って有機的な葉塊クラスター・小花／光る蕾・シームレス風揺れループを描くプロシージャルツタノード。孤立 1px ゼロの絵画的リーフ造形＋実法線出力対応。",
  inputs: {
    in: { optional: true, doc: "任意の下地（石壁・アーチ・崖等。省略時は透明キャンバスへツタのみ描く）" },
  },
  params: {
    mode: p.enum({
      default: "hanging",
      options: VINE_MODES,
      doc: "ツタの生え方（hanging=2点間のカテナリー垂れ下がり / climbing=壁を這い上がる蔦 / drape=上辺から垂れ下がる複数ツル）。",
    }),
    from: p.vec2({ default: [6, 8], doc: "始点アンカー [x, y]（hanging/drape では左端、climbing では根元）。" }),
    to: p.vec2({ default: [42, 10], doc: "終点アンカー [x, y]（hanging/drape では右端、climbing では先端）。" }),
    sag: p.number({
      default: 10,
      min: 0,
      max: 96,
      hardMin: 0,
      hardMax: 256,
      doc: "垂れ下がり深さ（hanging=懸垂のたわみ px / climbing=蛇行振れ幅 px / drape=垂下ツルの基準長さ px）。",
    }),
    strands: p.int({
      default: 2,
      min: 1,
      max: 10,
      hardMin: 1,
      hardMax: 24,
      doc: "ツルの本数（hanging=重ねガーランド本数 / drape=垂下ツル本数 / climbing=主幹＋側枝数）。",
    }),
    thickness: p.int({
      default: 1,
      min: 1,
      max: 4,
      hardMin: 1,
      hardMax: 8,
      doc: "ツルの茎の太さ（px）。",
    }),
    leafDensity: p.number({
      default: 0.72,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "葉塊クラスターの密度（0=茎のみ、0.6〜0.85=豊かな葉群）。",
    }),
    leafSize: p.int({
      default: 3,
      min: 1,
      max: 6,
      hardMin: 1,
      hardMax: 10,
      doc: "葉クラスターの基準半径（px。2〜3 で塊感のあるドット絵リーフ）。",
    }),
    flowerColor: p.color({
      default: "",
      optional: true,
      doc: "小花や光る蕾のアクセント色（省略時は花なし）。",
    }),
    flowerDensity: p.number({
      default: 0.3,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "flowerColor 指定時の花クラスター出現率（0..1）。",
    }),
    flowerEmissive: p.int({
      default: 0,
      min: 0,
      max: 255,
      hardMin: 0,
      hardMax: 255,
      doc: "小花／ランタン蕾の HD-2D 自発光強度（0=非発光、180〜255 で pixel.bloom 連動発光）。",
    }),
    sway: p.number({
      default: 1.5,
      min: 0,
      max: 10,
      hardMin: 0,
      hardMax: 32,
      doc: "風揺れの最大振幅（px。固定端は動かず完全シームレスループする）。",
    }),
    light: p.vec2({ default: [-0.6, -0.8], doc: "葉塊の明暗を付ける太陽光方向 [lx, ly]。" }),
    stemRamp: p.ramp({ default: "", doc: "茎の明暗ランプ（省略時は既定の暗オリーブ茎ランプ）。" }),
    leafRamp: p.ramp({ default: "", doc: "葉塊の明暗ランプ（省略時は既定の 4 段深緑リーフランプ）。" }),
    seed: p.int({ default: 1, min: 0, max: 9999, hardMin: 0, hardMax: 999999, doc: "葉配置と揺らぎの決定論シード。" }),
  },
  example: {
    mode: "hanging",
    from: [6, 8],
    to: [58, 10],
    sag: 12,
    strands: 2,
    leafSize: 3,
    flowerColor: "#ff9cc4",
    sway: 1.8,
  },
  execute(ctx) {
    const base = ctx.input("in");
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = base ? base.clone() : new PixelBuffer(w, h);

    const mode = ctx.enumVal("mode") as VineMode;
    const pFrom = ctx.vec2("from");
    const pTo = ctx.vec2("to");
    const sag = Math.max(0, ctx.number("sag"));
    const strands = Math.max(1, ctx.int("strands"));
    const thickness = Math.max(1, ctx.int("thickness"));
    const leafDensity = Math.max(0, Math.min(1, ctx.number("leafDensity")));
    const leafSize = Math.max(1, ctx.int("leafSize"));
    const flowerCol = ctx.color("flowerColor");
    const flowerDensity = Math.max(0, Math.min(1, ctx.number("flowerDensity")));
    const flowerEmissive = Math.max(0, Math.min(255, ctx.int("flowerEmissive")));
    const sway = Math.max(0, ctx.number("sway"));
    const lVec = ctx.vec2("light");
    const stemRampRes = ctx.ramp("stemRamp");
    const leafRampRes = ctx.ramp("leafRamp");
    const seed = ctx.int("seed");

    const stemRamp: readonly Rgba[] =
      stemRampRes.ramp && stemRampRes.ramp.colors.length >= 2 ? stemRampRes.ramp.colors : DEFAULT_STEM_RAMP;
    const leafRamp: readonly Rgba[] =
      leafRampRes.ramp && leafRampRes.ramp.colors.length >= 2 ? leafRampRes.ramp.colors : DEFAULT_LEAF_RAMP;
    const stemRampId = stemRampRes.rampId;
    const leafRampId = leafRampRes.rampId;

    const lLen = Math.hypot(lVec[0], lVec[1], 0.5) || 1;
    const lx = lVec[0] / lLen;
    const ly = lVec[1] / lLen;
    const lz = 0.5 / lLen;

    const tauT = ctx.evalCtx.t * Math.PI * 2;

    const paintDisk = (
      cx: number,
      cy: number,
      rx: number,
      ry: number,
      ramp: readonly Rgba[],
      rampId: number,
      baseHeight: number,
      layerTag: number,
    ): void => {
      const x0 = Math.max(0, Math.floor(cx - rx - 0.5));
      const x1 = Math.min(w - 1, Math.ceil(cx + rx + 0.5));
      const y0 = Math.max(0, Math.floor(cy - ry - 0.5));
      const y1 = Math.min(h - 1, Math.ceil(cy + ry + 0.5));
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const dx = (px + 0.5 - cx) / Math.max(0.6, rx);
          const dy = (py + 0.5 - cy) / Math.max(0.6, ry);
          const d2 = dx * dx + dy * dy;
          if (d2 > 1.0) continue;
          const dome = Math.sqrt(Math.max(0, 1 - d2));
          const nx = dx * 0.8;
          const ny = dy * 0.8;
          const nz = Math.max(0.25, dome);
          const nLen = Math.hypot(nx, ny, nz) || 1;
          const nnx = nx / nLen;
          const nny = ny / nLen;
          const nnz = nz / nLen;
          const ndotl = nnx * lx + nny * ly + nnz * lz;
          const lit = Math.max(0, Math.min(1, 0.45 + ndotl * 0.58));
          const rIdx = Math.max(0, Math.min(ramp.length - 1, Math.round(lit * (ramp.length - 1))));
          const c = ramp[rIdx]!;
          const hv = Math.max(40, Math.min(250, Math.round(baseHeight * (0.55 + 0.45 * dome))));
          out.setPixel(px, py, [c[0], c[1], c[2], 255], rampId, hv, layerTag);
          out.setNormalOverride(px, py, nnx, nny, nnz);
        }
      }
    };

    const paintStemPoint = (x: number, y: number, layerTag: number): void => {
      const ix = Math.round(x);
      const iy = Math.round(y);
      const half = Math.floor((thickness - 1) * 0.5);
      for (let oy = -half; oy <= thickness - 1 - half; oy++) {
        for (let ox = -half; ox <= thickness - 1 - half; ox++) {
          const px = ix + ox;
          const py = iy + oy;
          if (px < 0 || px >= w || py < 0 || py >= h) continue;
          const isLit = ox * lx + oy * ly >= 0;
          const col = stemRamp[isLit ? Math.min(stemRamp.length - 1, 1) : 0]!;
          out.setPixel(px, py, [col[0], col[1], col[2], 255], stemRampId, 145, layerTag);
        }
      }
    };

    const drawStemSegment = (ax: number, ay: number, bx: number, by: number, layerTag: number): void => {
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 1.4));
      for (let s = 0; s <= steps; s++) {
        const f = s / steps;
        paintStemPoint(ax + (bx - ax) * f, ay + (by - ay) * f, layerTag);
      }
    };

    const paintFlowerCluster = (cx: number, cy: number, col: Rgba, layerTag: number): void => {
      const ix = Math.round(cx);
      const iy = Math.round(cy);
      const bright = lightenColor(col, 0.28);
      const shade = darkenColor(col, 0.25);
      // 孤立点ゼロのまとまりある 5px 十字花クラスター（中心ハイライト＋上下左右花弁）
      const offsets: readonly [number, number, Rgba][] = [
        [0, 0, bright],
        [-1, 0, col],
        [1, 0, shade],
        [0, -1, col],
        [0, 1, shade],
      ];
      for (const [ox, oy, c] of offsets) {
        const px = ix + ox;
        const py = iy + oy;
        if (px < 0 || px >= w || py < 0 || py >= h) continue;
        out.setPixel(px, py, [c[0], c[1], c[2], 255], 0, 224, layerTag);
        if (flowerEmissive > 0) {
          const em = ox === 0 && oy === 0 ? flowerEmissive : Math.round(flowerEmissive * 0.72);
          out.emissiveMap[py * w + px] = Math.max(out.emissiveMap[py * w + px]!, em);
        }
      }
    };

    // 各ストランドのサンプル曲線を構築
    const allStrands: Array<{ samples: VineSample[]; strandIdx: number }> = [];

    for (let s = 0; s < strands; s++) {
      const strandSeed = seed * 97 + s * 41 + 7;
      const phase = hash01(s, seed, 3) * Math.PI * 2;
      const samples: VineSample[] = [];

      if (mode === "hanging") {
        // 2 点間のカテナリー懸垂線（複数本時はたわみ深さを少しずつ変える）
        const strandSag = sag * (0.78 + 0.45 * (strands === 1 ? 0.5 : s / Math.max(1, strands - 1)));
        const spanLen = Math.hypot(pTo[0] - pFrom[0], pTo[1] - pFrom[1]);
        const steps = Math.max(10, Math.ceil((spanLen + strandSag * 2) * 0.9));
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const catenary = 4 * u * (1 - u); // 0 at ends, 1 at center
          const swayWeight = Math.sin(u * Math.PI);
          const swayX = Math.sin(tauT + phase + u * 1.4) * sway * swayWeight;
          const swayY = Math.cos(tauT + phase) * sway * 0.25 * swayWeight;
          const x = pFrom[0] + (pTo[0] - pFrom[0]) * u + swayX;
          const y = pFrom[1] + (pTo[1] - pFrom[1]) * u + strandSag * catenary + swayY;
          samples.push({ x, y, u, tx: 1, ty: 0 });
        }
      } else if (mode === "drape") {
        // 上辺 pFrom..pTo から垂れ下がる複数本の有機ツル
        const anchorU = strands === 1 ? 0.5 : (s + 0.35 + hash01(s, seed, 11) * 0.3) / strands;
        const ax = pFrom[0] + (pTo[0] - pFrom[0]) * anchorU;
        const ay = pFrom[1] + (pTo[1] - pFrom[1]) * anchorU;
        // 端ほど長く・中央はやや短めのアーチ状カーテン長 + 自然なランダム揺らぎ
        const edgeBoost = 0.72 + Math.abs(anchorU - 0.5) * 0.65;
        const len = Math.max(6, sag * edgeBoost * (0.75 + hash01(s, seed, 12) * 0.5));
        const steps = Math.max(8, Math.ceil(len * 0.9));
        const curlFreq = 1.4 + hash01(s, seed, 13) * 1.4;
        const curlAmp = 1.2 + hash01(s, seed, 14) * 2.2;
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const swayWeight = u * u;
          const curl = Math.sin(u * Math.PI * curlFreq + phase) * curlAmp * u;
          const windX = Math.sin(tauT + phase - u * 1.8) * sway * swayWeight;
          const x = ax + curl + windX;
          const y = ay + len * u;
          samples.push({ x, y, u, tx: 0, ty: 1 });
        }
      } else {
        // climbing: pFrom から pTo へ壁面を這い上がる蛇行蔦
        const dx0 = pTo[0] - pFrom[0];
        const dy0 = pTo[1] - pFrom[1];
        const dist = Math.max(4, Math.hypot(dx0, dy0));
        const perpX = -dy0 / dist;
        const perpY = dx0 / dist;
        const spread = strands === 1 ? 0 : (s / (strands - 1) - 0.5) * Math.max(4, sag * 0.7);
        const steps = Math.max(10, Math.ceil(dist * 0.9));
        const wiggleFreq = 2.0 + hash01(s, seed, 21) * 1.8;
        const wiggleAmp = Math.max(1.5, sag * 0.42) * (0.75 + hash01(s, seed, 22) * 0.5);
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const env = Math.sin(u * Math.PI);
          const wiggle = Math.sin(u * Math.PI * wiggleFreq + phase) * wiggleAmp * env;
          const wind = Math.sin(tauT + phase + u * 2.0) * sway * 0.45 * u;
          const x = pFrom[0] + dx0 * u + perpX * (spread * Math.min(1, u * 1.4) + wiggle + wind);
          const y = pFrom[1] + dy0 * u + perpY * (spread * Math.min(1, u * 1.4) + wiggle);
          samples.push({ x, y, u, tx: dx0 / dist, ty: dy0 / dist });
        }
      }

      // 接線ベクトル更新
      for (let i = 0; i < samples.length; i++) {
        const prev = samples[Math.max(0, i - 1)]!;
        const next = samples[Math.min(samples.length - 1, i + 1)]!;
        const ddx = next.x - prev.x;
        const ddy = next.y - prev.y;
        const dl = Math.hypot(ddx, ddy) || 1;
        samples[i]!.tx = ddx / dl;
        samples[i]!.ty = ddy / dl;
      }

      allStrands.push({ samples, strandIdx: strandSeed });
    }

    // パス 1: 茎をすべて先に描画
    for (let si = 0; si < allStrands.length; si++) {
      const { samples } = allStrands[si]!;
      const layerTag = si + 1;
      for (let i = 0; i < samples.length - 1; i++) {
        const a = samples[i]!;
        const b = samples[i + 1]!;
        drawStemSegment(a.x, a.y, b.x, b.y, layerTag);
      }
    }

    // パス 2: 葉塊クラスター（2〜3 枚のまとまりで絵画的シルエットを作る）
    const flowerSpots: Array<{ x: number; y: number; layerTag: number }> = [];
    for (let si = 0; si < allStrands.length; si++) {
      const { samples, strandIdx } = allStrands[si]!;
      const layerTag = si + 1;
      const stepDist = Math.max(1.8, leafSize * (1.28 - leafDensity * 0.58));
      let accDist = stepDist * 0.5;

      for (let i = 1; i < samples.length; i++) {
        const prev = samples[i - 1]!;
        const cur = samples[i]!;
        accDist += Math.hypot(cur.x - prev.x, cur.y - prev.y);
        if (accDist < stepDist) continue;
        accDist = 0;

        if (leafDensity <= 0.01) continue;
        const rPick = hash01(i, strandIdx, 41);
        if (rPick > 0.25 + leafDensity * 0.75) continue;

        const side = i % 2 === 0 ? 1 : -1;
        const nx = -cur.ty * side;
        const ny = cur.tx * side;
        // 先端付近は小さめの新芽葉にしてシルエットを繊細に締める
        const tipTaper = mode === "drape" ? 1 - cur.u * 0.42 : 0.78 + 0.28 * Math.sin(cur.u * Math.PI);
        const rad = Math.max(1.3, leafSize * (0.72 + hash01(i, strandIdx, 42) * 0.42) * tipTaper);
        const off = rad * 0.55;
        const lxC = cur.x + nx * off;
        const lyC = cur.y + ny * off;

        // メイン葉塊 + わずかにずらしたサブ葉塊で有機的なクラスター形状に
        paintDisk(lxC, lyC, rad, rad * 0.88, leafRamp, leafRampId, 195, layerTag);
        if (rad >= 2.2) {
          paintDisk(
            cur.x - nx * (off * 0.45),
            cur.y - ny * (off * 0.45) + 0.6,
            rad * 0.76,
            rad * 0.72,
            leafRamp,
            leafRampId,
            180,
            layerTag,
          );
        }

        if (flowerCol && flowerCol[3] > 0 && hash01(i, strandIdx, 53) < flowerDensity) {
          flowerSpots.push({ x: lxC, y: lyC, layerTag });
        }
      }
    }

    // パス 3: 小花／光る蕾を葉の上へ配置
    if (flowerCol && flowerCol[3] > 0) {
      for (const sp of flowerSpots) {
        paintFlowerCluster(sp.x, sp.y, flowerCol, sp.layerTag);
      }
    }

    return out;
  },
});
