import type { HeightProfile } from "../../graph/types";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const PROFILES: readonly HeightProfile[] = ["ridge", "dome", "bevel", "flat", "cylinderH", "cylinderV"];

export default defineNode({
  type: "draw.arc",
  summary:
    "角度範囲と両端テーパー付きの円弧・楕円弧・三日月・リング・扇形を描く。剣の斬撃スラッシュ、三日月、魔法陣、アーチ、UI ゲージに使う",
  inputs: {},
  params: {
    cx: p.number({ default: 16, doc: "中心 X 座標（px）" }),
    cy: p.number({ default: 16, doc: "中心 Y 座標（px）" }),
    rx: p.number({ default: 11, min: 1, max: 128, hardMin: 1, hardMax: 256, doc: "横半径（px）" }),
    ry: p.number({ default: 11, min: 1, max: 128, hardMin: 1, hardMax: 256, doc: "縦半径（px）" }),
    startAngle: p.number({ default: -60, min: -360, max: 360, doc: "開始角度（度。0=右、90=下、-90=上）" }),
    endAngle: p.number({ default: 120, min: -360, max: 720, doc: "終了角度（度。startAngle より大きいと時計回り）" }),
    thickness: p.number({ default: 4, min: 1, max: 32, hardMin: 1, hardMax: 64, doc: "弧の最大太さ（px）" }),
    taperStart: p.number({
      default: 0.8,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "始点側の先細り率（0=角切り、1=先端 0px の三日月）",
    }),
    taperEnd: p.number({
      default: 0.8,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "終点側の先細り率（0=角切り、1=先端 0px の三日月）",
    }),
    filled: p.bool({ default: false, doc: "true にすると中心から弧まで扇形に塗りつぶす" }),
    color: p.color({ default: "#ffffff", doc: "塗り色（ramp 未指定時に使用）" }),
    ramp: p.ramp({ doc: 'パレットランプ参照（例: "@magic"）。指定すると pixel.shade で陰影が付く' }),
    tone: p.number({ default: 0.7, min: 0, max: 1, hardMin: 0, hardMax: 1, doc: "ramp 指定時の初期明度位置" }),
    profile: p.enum({ default: "ridge", options: PROFILES, doc: "高さ形状（ridge で三日月・刃の稜線が出る）" }),
    height: p.int({ default: 205, min: 1, max: 255, hardMin: 1, hardMax: 255, doc: "基準の高さ（1〜255）" }),
    wrap: p.bool({ default: false, doc: "true にするとキャンバス端を折り返す" }),
  },
  example: {
    cx: 16,
    cy: 16,
    rx: 12,
    ry: 12,
    startAngle: -75,
    endAngle: 95,
    thickness: 5,
    taperStart: 1,
    taperEnd: 1,
    ramp: "@steel",
    profile: "ridge",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const buf = new PixelBuffer(w, h);

    const cx = ctx.number("cx");
    const cy = ctx.number("cy");
    const rx = Math.max(1, ctx.number("rx"));
    const ry = Math.max(1, ctx.number("ry"));
    const startDeg = ctx.number("startAngle");
    const endDeg = ctx.number("endAngle");
    const thickness = Math.max(1, ctx.number("thickness"));
    const taperStart = ctx.number("taperStart");
    const taperEnd = ctx.number("taperEnd");
    const filled = ctx.bool("filled");
    const rampVal = ctx.ramp("ramp");
    const tone = ctx.number("tone");
    const fillColor = rampVal.ramp ? pickRampTone(rampVal.ramp.colors, tone) : (ctx.color("color") ?? [255, 255, 255, 255]);
    if (fillColor[3] === 0) return buf;

    const profile = ctx.enumVal("profile") as HeightProfile;
    const baseHeight = ctx.int("height");
    const wrap = ctx.bool("wrap");

    const spanDeg = endDeg - startDeg;
    if (Math.abs(spanDeg) < 0.1) return buf;
    const isFull = Math.abs(spanDeg) >= 359.5;
    const dir = spanDeg >= 0 ? 1 : -1;
    const absSpan = Math.min(360, Math.abs(spanDeg));

    const avgR = (rx + ry) * 0.5;
    const pad = Math.ceil(thickness * 0.5) + 2;
    const minX = wrap ? Math.floor(cx - rx - pad) : Math.max(0, Math.floor(cx - rx - pad));
    const maxX = wrap ? Math.ceil(cx + rx + pad) : Math.min(w - 1, Math.ceil(cx + rx + pad));
    const minY = wrap ? Math.floor(cy - ry - pad) : Math.max(0, Math.floor(cy - ry - pad));
    const maxY = wrap ? Math.ceil(cy + ry + pad) : Math.min(h - 1, Math.ceil(cy + ry + pad));

    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const dx = px - cx;
        const dy = py - cy;
        const nx = dx / rx;
        const ny = dy / ry;
        const er = Math.hypot(nx, ny);
        if (er > 1 + (thickness * 0.5 + 1) / Math.min(rx, ry)) continue;

        let u = 0.5;
        if (!isFull) {
          const deg = (Math.atan2(ny, nx) * 180) / Math.PI;
          let rel = (deg - startDeg) * dir;
          rel = ((rel % 360) + 360) % 360;
          if (rel > absSpan) continue;
          u = rel / absSpan;
        }

        if (filled) {
          if (er > 1.0) continue;
          const hv =
            profile === "flat"
              ? baseHeight
              : Math.round(baseHeight * (0.25 + 0.75 * Math.sqrt(Math.max(0, 1 - er * er))));
          buf.setPixel(px, py, fillColor, rampVal.rampId, hv, 1, wrap);
          continue;
        }

        // 始点・終点テーパー曲線（sin ベースで尖端が綺麗に締まる）
        let taper = 1;
        if (!isFull) {
          if (u < 0.5 && taperStart > 0) {
            const s = Math.sin(u * Math.PI);
            taper *= 1 - taperStart + taperStart * s;
          } else if (u >= 0.5 && taperEnd > 0) {
            const s = Math.sin(u * Math.PI);
            taper *= 1 - taperEnd + taperEnd * s;
          }
        }
        const halfT = Math.max(0.58, thickness * 0.5 * taper);
        const radialPx = Math.abs(er - 1) * avgR;
        if (radialPx > halfT) continue;

        const norm = radialPx / Math.max(0.5, halfT);
        let hv: number;
        if (profile === "flat") {
          hv = baseHeight;
        } else if (profile === "dome" || profile === "cylinderH" || profile === "cylinderV") {
          hv = Math.round(baseHeight * (0.25 + 0.75 * Math.sqrt(Math.max(0, 1 - norm * norm))));
        } else {
          // ridge / bevel
          hv = Math.round(baseHeight * (0.22 + 0.78 * Math.max(0, 1 - norm)));
        }
        buf.setPixel(px, py, fillColor, rampVal.rampId, Math.max(1, Math.min(255, hv)), 1, wrap);
      }
    }
    return buf;
  },
});
