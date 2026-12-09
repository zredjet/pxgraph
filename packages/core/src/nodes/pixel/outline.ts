import { collectPaletteOpaqueColors, darkenForOutline, mixColor, nearestColor } from "../../graph/color";
import type { Rgba } from "../../graph/types";
import { defineNode, p } from "../define";

const OFFSETS_4: readonly [number, number][] = [
  [0, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
];

const OFFSETS_8: readonly [number, number][] = [
  [0, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
];

export default defineNode({
  type: "pixel.outline",
  summary: "シルエットに 1px のドット絵アウトラインを付ける。mode=selective（セルアウト）は隣り合うパーツのランプ最暗色＋光源側/影側の強弱を自動選択して馴染ませる",
  inputs: {
    in: { doc: "輪郭を付ける入力画像" },
  },
  params: {
    mode: p.enum({
      default: "selective",
      options: ["solid", "selective", "darken"],
      doc: "solid は単色（color）、selective は隣接パーツのランプ最暗色を使った自然なセルアウト、darken は隣接画素を暗くした色",
    }),
    connectivity: p.enum({
      default: 4,
      options: [4, 8],
      doc: "4 は上下左右のみ（角が太くならずドット絵の標準）、8 は斜めも含む太めの輪郭",
    }),
    placement: p.enum({
      default: "outside",
      options: ["outside", "inside"],
      doc: "outside は外側に 1px 広げる、inside は絵の内縁 1px を輪郭色へ置き換える（16x16 いっぱいの絵で端切れを防げる）",
    }),
    color: p.color({ default: "#181425", doc: "輪郭の基準色（solid ではそのまま使用、selective の影側ブレンドにも使う）" }),
    darkenAmount: p.number({ default: 0.58, min: 0.1, max: 0.95, hardMin: 0, hardMax: 1, doc: "mode=darken 時の暗さ（0〜1）" }),
    light: p.vec2({ default: [-1, -1], doc: "mode=selective で光源側の輪郭を少し柔らかくし、影側を濃くするための光源方向" }),
    snapToPalette: p.bool({ default: false, doc: "true にすると selective / darken で生成した輪郭色を既存 palette 内の最も近い色へ丸め、色数増加を防ぐ" }),
    tipCorners: p.bool({ default: false, doc: "connectivity=4 のとき、剣先など 45 度に尖った 1px 先端の対角 1px だけ輪郭を補完する" }),
    cleanDoubles: p.bool({ default: false, doc: "true にすると外側輪郭にできた 2×2 の L 字二重角を整理する" }),
  },
  example: { in: "shaded", mode: "selective", connectivity: 4, placement: "outside", color: "@ink" },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const out = src.clone();

    const mode = ctx.enumVal("mode");
    const conn = ctx.enumVal("connectivity");
    const placement = ctx.enumVal("placement");
    const baseColor: Rgba = ctx.color("color") ?? [24, 20, 37, 255];
    const darkenAmount = ctx.number("darkenAmount");
    const [lx, ly] = ctx.vec2("light");
    const snapToPalette = ctx.bool("snapToPalette");
    const tipCorners = ctx.bool("tipCorners");
    const cleanDoubles = ctx.bool("cleanDoubles");
    const offsets = conn === 8 ? OFFSETS_8 : OFFSETS_4;
    const palettePool = snapToPalette ? collectPaletteOpaqueColors(ctx.palette) : [];

    const finishColor = (c: Rgba): Rgba => (snapToPalette && palettePool.length > 0 ? nearestColor(c, palettePool) : c);

    const pickOutlineColor = (nIdx: number, dirToInteriorX: number, dirToInteriorY: number): Rgba => {
      if (mode === "solid") return baseColor;
      const np = nIdx * 4;
      const nRgba: Rgba = [src.rgba[np]!, src.rgba[np + 1]!, src.rgba[np + 2]!, 255];
      if (mode === "darken") {
        return finishColor(darkenForOutline(nRgba, darkenAmount));
      }
      // selective (sel-out): 隣接パーツのランプ最暗色をベースにし、影側の輪郭ほど baseColor に寄せて締める
      const rId = src.rampId[nIdx]!;
      const ramp = rId > 0 ? ctx.palette.rampsById[rId] : undefined;
      const baseSel = ramp && ramp.colors.length > 0 ? darkenForOutline(ramp.colors[0]!, 0.28) : darkenForOutline(nRgba, 0.55);
      // 輪郭画素から見て内側の方向が光源方向と逆（つまり輪郭が光源側にある）なら柔らかめ、影側なら濃くする
      const litSide = dirToInteriorX * lx + dirToInteriorY * ly < 0;
      return finishColor(litSide ? mixColor(baseSel, baseColor, 0.22) : mixColor(baseSel, baseColor, 0.65));
    };

    if (placement === "inside") {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (src.rgba[idx * 4 + 3]! === 0) continue;
          let touchesTransparent = false;
          let oxSum = 0;
          let oySum = 0;
          for (const [ox, oy] of offsets) {
            const nx = x + ox;
            const ny = y + oy;
            if (nx < 0 || nx >= w || ny < 0 || ny >= h || src.rgba[(ny * w + nx) * 4 + 3]! === 0) {
              touchesTransparent = true;
              oxSum -= ox;
              oySum -= oy;
            }
          }
          if (!touchesTransparent) continue;
          const col = pickOutlineColor(idx, oxSum, oySum);
          out.setPixel(x, y, col, 0, Math.max(1, src.heightMap[idx]! >> 1), 1, false);
        }
      }
      return out;
    }

    // outside 配置
    const outlineMask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (src.rgba[idx * 4 + 3]! > 0) continue;
        let foundIdx = -1;
        let dirX = 0;
        let dirY = 0;
        for (const [ox, oy] of offsets) {
          const nx = x + ox;
          const ny = y + oy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const nIdx = ny * w + nx;
          if (src.rgba[nIdx * 4 + 3]! > 0) {
            if (foundIdx === -1) foundIdx = nIdx;
            dirX += ox;
            dirY += oy;
          }
        }
        if (foundIdx === -1) continue;
        outlineMask[idx] = 1;
        const col = pickOutlineColor(foundIdx, dirX, dirY);
        out.setPixel(x, y, col, 0, 20, 1, false);
      }
    }

    // 鋭角先端の 1px 補完（connectivity=4 で対角 1 マス先に孤立先端があり、その両隣がすでに輪郭画素のとき）
    if (tipCorners && conn === 4) {
      const diagPairs: readonly [[number, number], [number, number], [number, number]][] = [
        [[-1, 1], [-1, 0], [0, 1]],
        [[1, 1], [1, 0], [0, 1]],
        [[-1, -1], [-1, 0], [0, -1]],
        [[1, -1], [1, 0], [0, -1]],
      ];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (src.rgba[idx * 4 + 3]! > 0 || outlineMask[idx] === 1) continue;
          for (const [[dx, dy], [ax, ay], [bx, by]] of diagPairs) {
            const tx = x + dx;
            const ty = y + dy;
            if (tx < 0 || tx >= w || ty < 0 || ty >= h) continue;
            const tIdx = ty * w + tx;
            if (src.rgba[tIdx * 4 + 3]! === 0) continue;
            // 先端画素 (tx, ty) が外向き 2 方向（-dx, 0）と（0, -dy）ともに透明で尖っているか
            const lx1 = tx - dx;
            const ly1 = ty;
            const lx2 = tx;
            const ly2 = ty - dy;
            const t1 = lx1 < 0 || lx1 >= w || src.rgba[(ly1 * w + lx1) * 4 + 3]! === 0;
            const t2 = ly2 < 0 || ly2 >= h || src.rgba[(ly2 * w + lx2) * 4 + 3]! === 0;
            const aOk = x + ax >= 0 && x + ax < w && y + ay >= 0 && y + ay < h && outlineMask[(y + ay) * w + (x + ax)] === 1;
            const bOk = x + bx >= 0 && x + bx < w && y + by >= 0 && y + by < h && outlineMask[(y + by) * w + (x + bx)] === 1;
            if (t1 && t2 && aOk && bOk) {
              // さらに反対側の 2 方向のうち少なくとも一方が透明なら本当の尖端（凹角ではない）
              const opp1 = tx + dx >= 0 && tx + dx < w && src.rgba[(ty * w + (tx + dx)) * 4 + 3]! > 0;
              const opp2 = ty + dy >= 0 && ty + dy < h && src.rgba[((ty + dy) * w + tx) * 4 + 3]! > 0;
              if (!opp1 || !opp2) {
                const col = pickOutlineColor(tIdx, dx, dy);
                out.setPixel(x, y, col, 0, 20, 1, false);
                outlineMask[idx] = 1;
                break;
              }
            }
          }
        }
      }
    }

    // 任意の二重角整理（外側輪郭同士が L 字の角で余計に 1px はみ出す箇所を削る）
    if (cleanDoubles) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (outlineMask[idx] !== 1) continue;
          // 4 近傍に元画像が 0 個で、かつ上下左右に輪郭が直交 2 個ある純粋な角画素なら削る
          let src4 = 0;
          for (const [ox, oy] of OFFSETS_4) {
            const nx = x + ox;
            const ny = y + oy;
            if (nx >= 0 && nx < w && ny >= 0 && ny < h && src.rgba[(ny * w + nx) * 4 + 3]! > 0) src4++;
          }
          if (src4 > 0) continue;
          const l = x > 0 && outlineMask[y * w + (x - 1)] === 1;
          const r = x + 1 < w && outlineMask[y * w + (x + 1)] === 1;
          const u = y > 0 && outlineMask[(y - 1) * w + x] === 1;
          const d = y + 1 < h && outlineMask[(y + 1) * w + x] === 1;
          if ((l || r) && (u || d)) {
            out.clearPixel(x, y);
            outlineMask[idx] = 0;
          }
        }
      }
    }

    return out;
  },
});
