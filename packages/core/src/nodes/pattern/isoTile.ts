import { hash01, posMod } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

function drawIsoDiamond(
  out: PixelBuffer,
  cx: number,
  topY: number,
  halfSteps: number,
  thickness: number,
  opts: {
    topCol: Rgba;
    topRampId: number;
    sideLeftCol: Rgba;
    sideRightCol: Rgba;
    sideRampId: number;
    grooveColor: Rgba | null;
    style: "flat" | "checker" | "stone" | "grass";
    tileSeed: number;
    roughness: number;
  },
): void {
  const w = out.width;
  const h = out.height;
  const s = halfSteps;
  const { topCol, topRampId, sideLeftCol, sideRightCol, sideRampId, grooveColor, style, tileSeed, roughness } = opts;

  const colBot = new Map<number, number>();
  const minX = cx - 2 * s - 1;
  const maxX = cx + 2 * s;
  const maxY = topY + 2 * s;

  for (let y = topY; y < maxY; y++) {
    const y0 = y - topY + 0.5;
    for (let x = minX; x <= maxX; x++) {
      const x0 = x - cx + 0.5;
      const u = (2 * y0 + x0) * 0.25;
      const v = (2 * y0 - x0) * 0.25;
      if (u < 0 || u > s || v < 0 || v > s) continue;

      const prev = colBot.get(x);
      if (prev === undefined || y > prev) colBot.set(x, y);

      if (x < 0 || x >= w || y < 0 || y >= h) continue;
      const isEdge = u < 0.45 || v < 0.45 || u > s - 0.45 || v > s - 0.45;
      if (grooveColor && isEdge) {
        out.setPixel(x, y, grooveColor, 0, 96, 1, false);
        continue;
      }

      const n = hash01(x + tileSeed * 19, y + tileSeed * 13, tileSeed);
      let hv = 185 + (1 - (u + v) / (2 * s)) * 22;
      if (style === "stone") {
        // 石畳の自然な目地＆丸み
        const edgeDist = Math.min(u, v, s - u, s - v);
        hv = 152 + Math.min(1, edgeDist / 1.8) * 52 + (n - 0.5) * 26 * roughness;
      } else if (style === "grass") {
        // 草の穂の微細凹凸
        const blade = hash01(x + tileSeed * 7, Math.floor(y / 2) + tileSeed * 11, tileSeed);
        hv = 165 + blade * 46 * Math.max(0.3, roughness) + (n - 0.5) * 18;
      } else {
        hv += (n - 0.5) * 16 * roughness;
      }
      out.setPixel(x, y, topCol, topRampId, Math.max(100, Math.min(248, Math.round(hv))), 3, false);
    }
  }

  if (thickness > 0) {
    for (const [x, yBot] of colBot) {
      const isLeft = x < cx;
      const col = isLeft ? sideLeftCol : sideRightCol;
      const baseH = isLeft ? 150 : 102;
      for (let dz = 1; dz <= thickness; dz++) {
        const y = yBot + dz;
        if (x < 0 || x >= w || y < 0 || y >= h) continue;
        const n = (hash01(x + tileSeed * 31, y + tileSeed * 5, tileSeed) - 0.5) * 18 * roughness;
        const hv = Math.max(60, Math.min(200, Math.round(baseH + (1 - dz / thickness) * 14 + n)));
        out.setPixel(x, y, col, sideRampId, hv, isLeft ? 2 : 1, false);
      }
    }
  }
}

export default defineNode({
  type: "pattern.isoTile",
  summary:
    "2:1 アイソメトリック（等角投影）の地面ダイヤタイルを生成する。単体スラブ（single）または全面敷き詰めグリッド（grid）に対応し、チェッカー・石畳・草原の床をジャギーゼロで描ける",
  inputs: {},
  params: {
    mode: p.enum({
      default: "single",
      options: ["single", "grid"] as const,
      doc: "single=キャンバス中央の単体 2:1 ダイヤタイル / grid=キャンバス全体を 2:1 ダイヤ格子で敷き詰め",
    }),
    tileW: p.int({ default: 32, min: 8, max: 96, hardMin: 8, hardMax: 128, animatable: false, doc: "ダイヤ 1 枚の横幅（px、4 の倍数推奨。高さは自動で tileW/2）" }),
    thickness: p.int({ default: 0, min: 0, max: 24, hardMin: 0, hardMax: 64, doc: "mode=single 時の床スラブ側面厚み（px。0 で平らな地面タイル）" }),
    style: p.enum({
      default: "stone",
      options: ["flat", "checker", "stone", "grass"] as const,
      doc: "床の質感スタイル（flat / checker / stone / grass）",
    }),
    ramp: p.ramp({ doc: '主タイルの明暗ランプ（例: "@stone" / "@grass"）' }),
    altRamp: p.ramp({ doc: 'style=checker 時の交互タイルランプ（省略時は ramp を使用）' }),
    sideRamp: p.ramp({ doc: 'thickness > 0 時のスラブ側面ランプ（省略時は ramp を使用）' }),
    color: p.color({ default: "#7b849b", optional: true, doc: "ramp 未指定時のタイル単色" }),
    altColor: p.color({ default: "#5b647a", optional: true, doc: "altRamp 未指定時の交互タイル色" }),
    grooveColor: p.color({ default: "", optional: true, doc: "省略可。タイル境界の 1px 目地・線色" }),
    roughness: p.number({ default: 0.4, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "表面の高さ微揺らぎ" }),
    offset: p.vec2({ default: [0, 0], doc: "描画位置オフセット [dx, dy]" }),
    seed: p.int({ default: 1, min: 0, max: 9999, animatable: false, doc: "テクスチャ揺らぎの決定的シード" }),
  },
  example: {
    mode: "single",
    tileW: 32,
    thickness: 4,
    style: "stone",
    ramp: "@stone",
    grooveColor: "@ink",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const mode = ctx.enumVal("mode") as "single" | "grid";
    const tileW = Math.max(8, ctx.int("tileW"));
    const halfSteps = Math.max(2, Math.round(tileW / 4));
    const thickness = ctx.int("thickness");
    const style = ctx.enumVal("style") as "flat" | "checker" | "stone" | "grass";
    const roughness = ctx.number("roughness");
    const [offX, offY] = ctx.vec2("offset");
    const seed = ctx.int("seed");

    const rampVal = ctx.ramp("ramp");
    const altRampVal = ctx.ramp("altRamp");
    const sideRampVal = ctx.ramp("sideRamp");
    const colParam = ctx.color("color") ?? ([123, 132, 155, 255] as const);
    const altColParam = ctx.color("altColor") ?? ([91, 100, 122, 255] as const);
    const grooveColor = ctx.color("grooveColor");

    const topColA: Rgba = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, 0.62) : colParam;
    const topRampIdA = rampVal.rampId;
    const topColB: Rgba = altRampVal.ramp
      ? pickRampTone(altRampVal.ramp.colors, 0.45)
      : rampVal.ramp
        ? pickRampTone(rampVal.ramp.colors, 0.42)
        : altColParam;
    const topRampIdB = altRampVal.rampId !== 0 ? altRampVal.rampId : topRampIdA;

    const sideRampId = sideRampVal.rampId !== 0 ? sideRampVal.rampId : topRampIdA;
    const sideLeftCol: Rgba = sideRampVal.ramp
      ? pickRampTone(sideRampVal.ramp.colors, 0.48)
      : rampVal.ramp
        ? pickRampTone(rampVal.ramp.colors, 0.46)
        : altColParam;
    const sideRightCol: Rgba = sideRampVal.ramp
      ? pickRampTone(sideRampVal.ramp.colors, 0.24)
      : rampVal.ramp
        ? pickRampTone(rampVal.ramp.colors, 0.24)
        : altColParam;

    if (mode === "single") {
      const cx = Math.floor(w / 2) + Math.round(offX);
      const topY = Math.floor((h - (halfSteps * 2 + thickness)) / 2) + Math.round(offY);
      drawIsoDiamond(out, cx, topY, halfSteps, thickness, {
        topCol: topColA,
        topRampId: topRampIdA,
        sideLeftCol,
        sideRightCol,
        sideRampId,
        grooveColor,
        style,
        tileSeed: seed,
        roughness,
      });
      return out;
    }

    // mode === "grid": 2:1 ダイヤ格子でキャンバス全面をシームレス敷き詰め
    const stepW = halfSteps * 4;
    const stepH = halfSteps * 2;
    const cols = Math.ceil(w / stepW) + 2;
    const rows = Math.ceil(h / (stepH / 2)) + 3;
    const baseOffX = posMod(Math.round(offX), stepW);
    const baseOffY = posMod(Math.round(offY), stepH);

    for (let gy = -2; gy <= rows; gy++) {
      const shiftX = (gy & 1) !== 0 ? halfSteps * 2 : 0;
      const topY = gy * halfSteps + baseOffY;
      for (let gx = -2; gx <= cols; gx++) {
        const cx = gx * stepW + shiftX + baseOffX;
        const isAlt = style === "checker" && ((gx + gy) & 1) !== 0;
        const tileSeed = seed + (gx + 17) * 31 + (gy + 11) * 53;
        drawIsoDiamond(out, cx, topY, halfSteps, 0, {
          topCol: isAlt ? topColB : topColA,
          topRampId: isAlt ? topRampIdB : topRampIdA,
          sideLeftCol,
          sideRightCol,
          sideRampId,
          grooveColor,
          style,
          tileSeed,
          roughness,
        });
      }
    }

    return out;
  },
});
