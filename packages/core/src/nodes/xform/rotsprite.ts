import { PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

function eqPixel(buf: PixelBuffer, a: number, b: number): boolean {
  const pa = a * 4;
  const pb = b * 4;
  return (
    buf.rgba[pa] === buf.rgba[pb] &&
    buf.rgba[pa + 1] === buf.rgba[pb + 1] &&
    buf.rgba[pa + 2] === buf.rgba[pb + 2] &&
    buf.rgba[pa + 3] === buf.rgba[pb + 3]
  );
}

/** Scale2x (EPX) によりドット絵の斜め線を保ったまま 2 倍拡大する（RotSprite の中核）。 */
function scale2x(src: PixelBuffer): PixelBuffer {
  const w = src.width;
  const h = src.height;
  const out = new PixelBuffer(w * 2, h * 2);

  const idxOf = (x: number, y: number): number => {
    const cx = Math.max(0, Math.min(w - 1, x));
    const cy = Math.max(0, Math.min(h - 1, y));
    return cy * w + cx;
  };

  const copyTo = (sIdx: number, dx: number, dy: number) => {
    const dIdx = dy * out.width + dx;
    const sp = sIdx * 4;
    const dp = dIdx * 4;
    out.rgba[dp] = src.rgba[sp]!;
    out.rgba[dp + 1] = src.rgba[sp + 1]!;
    out.rgba[dp + 2] = src.rgba[sp + 2]!;
    out.rgba[dp + 3] = src.rgba[sp + 3]!;
    out.rampId[dIdx] = src.rampId[sIdx]!;
    out.heightMap[dIdx] = src.heightMap[sIdx]!;
    out.layerId[dIdx] = src.layerId[sIdx]!;
    out.flags[dIdx] = src.flags[sIdx]!;
    out.emissiveMap[dIdx] = src.emissiveMap[sIdx]!;
    out.specularMap[dIdx] = src.specularMap[sIdx]!;
    out.copySurfaceMetaFrom(src, sIdx, dIdx);
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = idxOf(x, y);
      const a = idxOf(x, y - 1);
      const b = idxOf(x + 1, y);
      const c = idxOf(x - 1, y);
      const d = idxOf(x, y + 1);

      const ab = eqPixel(src, a, b);
      const ac = eqPixel(src, a, c);
      const bd = eqPixel(src, b, d);
      const cd = eqPixel(src, c, d);
      const ad = eqPixel(src, a, d);
      const bc = eqPixel(src, b, c);

      let p0 = p;
      let p1 = p;
      let p2 = p;
      let p3 = p;
      if (!ad && !bc) {
        if (ac) p0 = a;
        if (ab) p1 = b;
        if (cd) p2 = c;
        if (bd) p3 = d;
      }
      copyTo(p0, x * 2, y * 2);
      copyTo(p1, x * 2 + 1, y * 2);
      copyTo(p2, x * 2, y * 2 + 1);
      copyTo(p3, x * 2 + 1, y * 2 + 1);
    }
  }
  return out;
}

/** RotSprite 方式（4x Scale2x → 任意角回転 → 縮小）でバッファを回転する共有ヘルパー。 */
export function rotatePixelBuffer(
  src: PixelBuffer,
  angleDeg: number,
  pivXRaw = -1,
  pivYRaw = -1,
  ox = 0,
  oy = 0,
): PixelBuffer {
  const normDeg = ((angleDeg % 360) + 360) % 360;
  if (Math.abs(normDeg) < 1e-4 && ox === 0 && oy === 0) {
    return src.clone();
  }

  const w = src.width;
  const h = src.height;
  const pivX = pivXRaw < 0 ? (w - 1) / 2 : pivXRaw;
  const pivY = pivYRaw < 0 ? (h - 1) / 2 : pivYRaw;

  const up = scale2x(scale2x(src));
  const factor = 4;
  const rad = (-angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  const out = new PixelBuffer(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const lx = x - ox - pivX;
      const ly = y - oy - pivY;
      const rx = lx * cosA - ly * sinA + pivX;
      const ry = lx * sinA + ly * cosA + pivY;

      const ux = Math.round((rx + 0.5) * factor - 0.5);
      const uy = Math.round((ry + 0.5) * factor - 0.5);
      if (ux < 0 || ux >= up.width || uy < 0 || uy >= up.height) continue;

      const sIdx = uy * up.width + ux;
      const sp = sIdx * 4;
      const a = up.rgba[sp + 3]!;
      if (a === 0) continue;

      const dIdx = y * w + x;
      const dp = dIdx * 4;
      out.rgba[dp] = up.rgba[sp]!;
      out.rgba[dp + 1] = up.rgba[sp + 1]!;
      out.rgba[dp + 2] = up.rgba[sp + 2]!;
      out.rgba[dp + 3] = a;
      out.rampId[dIdx] = up.rampId[sIdx]!;
      out.heightMap[dIdx] = up.heightMap[sIdx]!;
      out.layerId[dIdx] = up.layerId[sIdx]!;
      out.flags[dIdx] = up.flags[sIdx]!;
      out.emissiveMap[dIdx] = up.emissiveMap[sIdx]!;
      out.specularMap[dIdx] = up.specularMap[sIdx]!;
      out.copySurfaceMetaFrom(up, sIdx, dIdx);
    }
  }
  out.copyPartNamesFrom(src);
  return out;
}

export default defineNode({
  type: "xform.rotsprite",
  summary: "RotSprite 方式（Scale2x 多段拡大 -> 任意角回転 -> クリーン縮小）で、ドット絵の線を潰さず任意角度へ回転する。武器振り・傾く頭・斜めアイコンに使う",
  inputs: {
    in: { doc: "回転する入力画像" },
  },
  params: {
    angle: p.number({ default: 0, min: -360, max: 360, doc: "時計回りの回転角（度）。アニメーションで武器振りや揺れを作れる" }),
    pivot: p.vec2({ default: [-1, -1], doc: "回転の中心 [px, py]。[-1, -1] のときはキャンバス中央" }),
    offset: p.vec2({ default: [0, 0], doc: "回転後の平行移動 [dx, dy]（px）" }),
  },
  example: { in: "sword", angle: { from: -30, to: 30, ease: "inOutQuad" }, pivot: [8, 12] },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const angleDeg = ctx.number("angle");
    const [oxRaw, oyRaw] = ctx.vec2("offset");
    const [pivXRaw, pivYRaw] = ctx.vec2("pivot");
    return rotatePixelBuffer(src, angleDeg, pivXRaw, pivYRaw, Math.round(oxRaw), Math.round(oyRaw));
  },
});
