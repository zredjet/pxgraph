import { posMod } from "../../graph/hash";
import { FLAG_SHADOW, PixelBuffer } from "../../render/buffer";
import { defineNode, p } from "../define";

export default defineNode({
  type: "pixel.dropShadow",
  summary: "キャラ足元の丸い接地影（mode=ground）またはアイコンの落ち影（mode=offset）を自動で背後に敷く。半透明色を使っても意図的な影として認識され W_SEMI_ALPHA 警告を出さない",
  inputs: {
    in: { doc: "影を付ける入力画像" },
  },
  params: {
    mode: p.enum({ default: "ground", options: ["ground", "offset"], doc: "ground は足元の楕円接地影（キャラが跳ねると自動縮小）、offset はシルエットをずらしたドロップシャドウ" }),
    color: p.color({ default: "#08061480", doc: "影の色（半透明 #08061480 でも dither=true の不透明色でも可）" }),
    dither: p.bool({ default: false, doc: "true にすると市松ディザの不透明影（完全 1bit 透過向け）になる" }),
    groundY: p.int({ default: -1, doc: "mode=ground 時の接地 Y 座標（px）。-1 のときは canvas.anchor[1]" }),
    widthScale: p.number({ default: 0.72, min: 0.1, max: 1.5, hardMin: 0.05, hardMax: 2, doc: "mode=ground 時の影の幅倍率（キャラ幅に対する比）" }),
    heightPx: p.int({ default: 3, min: 1, max: 12, hardMin: 1, doc: "mode=ground 時の影の縦厚み（px）" }),
    offset: p.vec2({ default: [1, 2], doc: "mode=offset 時の影のずれ [dx, dy]（px）" }),
  },
  example: { in: "lined", mode: "ground", color: "#08061480", groundY: 21, widthScale: 0.72, heightPx: 3 },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const out = new PixelBuffer(w, h);
    const mode = ctx.enumVal("mode");
    const shadowCol = ctx.color("color") ?? [8, 6, 20, 128];
    const dither = ctx.bool("dither");
    const groundYRaw = ctx.int("groundY");
    const groundY = groundYRaw < 0 ? Math.round(ctx.canvas.anchor[1]) : groundYRaw;
    const widthScale = ctx.number("widthScale");
    const heightPx = ctx.int("heightPx");
    const [oxRaw, oyRaw] = ctx.vec2("offset");
    const ox = Math.round(oxRaw);
    const oy = Math.round(oyRaw);

    const plotShadow = (x: number, y: number) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return;
      if (dither && posMod(x + y, 2) !== 0) return;
      const col = dither ? ([shadowCol[0], shadowCol[1], shadowCol[2], 255] as const) : shadowCol;
      out.setPixel(x, y, col, 0, 10, 0, false, FLAG_SHADOW);
    };

    if (mode === "offset") {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (src.rgba[(y * w + x) * 4 + 3]! > 0) {
            plotShadow(x + ox, y + oy);
          }
        }
      }
    } else {
      // mode === "ground": 元画像のバウンディングボックスと地面との距離から楕円影を描く
      let minX = w;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (src.rgba[(y * w + x) * 4 + 3]! > 0) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX >= minX) {
        const lift = Math.max(0, groundY - maxY);
        const airShrink = Math.max(0.42, 1 - lift * 0.07);
        const sw = Math.max(2, Math.round((maxX - minX + 1) * widthScale * airShrink));
        const sh = Math.max(1, Math.round(heightPx * (lift > 2 ? 0.85 : 1)));
        const cx = (minX + maxX) / 2;
        const cy = groundY - (sh - 1) / 2;
        const rx = sw / 2;
        const ry = sh / 2;
        for (let y = Math.floor(cy - ry) - 1; y <= Math.ceil(cy + ry) + 1; y++) {
          for (let x = Math.floor(cx - rx) - 1; x <= Math.ceil(cx + rx) + 1; x++) {
            const dx = (x - cx) / Math.max(0.5, rx);
            const dy = (y - cy) / Math.max(0.5, ry);
            if (dx * dx + dy * dy <= 1.0) plotShadow(x, y);
          }
        }
      }
    }

    // 影の上に元画像を載せる
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        const a = src.rgba[p4 + 3]!;
        if (a === 0) continue;
        if (a === 255 || out.rgba[p4 + 3]! === 0) {
          out.rgba[p4] = src.rgba[p4]!;
          out.rgba[p4 + 1] = src.rgba[p4 + 1]!;
          out.rgba[p4 + 2] = src.rgba[p4 + 2]!;
          out.rgba[p4 + 3] = a;
          out.rampId[idx] = src.rampId[idx]!;
          out.heightMap[idx] = src.heightMap[idx]!;
          out.layerId[idx] = src.layerId[idx]!;
          out.flags[idx] = src.flags[idx]!;
          out.emissiveMap[idx] = src.emissiveMap[idx]!;
          out.specularMap[idx] = src.specularMap[idx]!;
          out.copySurfaceMetaFrom(src, idx, idx);
        } else {
          const fa = a / 255;
          const ba = out.rgba[p4 + 3]! / 255;
          const outA = fa + ba * (1 - fa);
          out.rgba[p4] = Math.round((src.rgba[p4]! * fa + out.rgba[p4]! * ba * (1 - fa)) / outA);
          out.rgba[p4 + 1] = Math.round((src.rgba[p4 + 1]! * fa + out.rgba[p4 + 1]! * ba * (1 - fa)) / outA);
          out.rgba[p4 + 2] = Math.round((src.rgba[p4 + 2]! * fa + out.rgba[p4 + 2]! * ba * (1 - fa)) / outA);
          out.rgba[p4 + 3] = Math.round(outA * 255);
          out.flags[idx] = src.flags[idx]!;
          out.emissiveMap[idx] = src.emissiveMap[idx]!;
          out.specularMap[idx] = src.specularMap[idx]!;
          out.copySurfaceMetaFrom(src, idx, idx);
        }
      }
    }
    out.copyPartNamesFrom(src);
    return out;
  },
});
