import { hash01, posMod } from "../../graph/hash";
import type { Rgba } from "../../graph/types";
import { PixelBuffer, pickRampTone } from "../../render/buffer";
import { defineNode, p } from "../define";

const TAU = Math.PI * 2;

export default defineNode({
  type: "vfx.particles",
  summary:
    "パレット準拠・完全決定的なドット絵パーティクルを生成する。爆発（burst）・上昇回復/煙（rise）・雨（rain）・雪（snow）・周回魔法オーブ（orbit）・十字きらめき（sparkle）の 6 プリセットを備え、loop=true で継ぎ目ゼロのシームレスループになる",
  inputs: {},
  params: {
    preset: p.enum({
      default: "burst",
      options: ["burst", "rise", "rain", "snow", "orbit", "sparkle"],
      doc: "動きのプリセット（burst=爆発/ヒットスパーク / rise=上昇粒子・煙 / rain=雨 / snow=雪 / orbit=周回オーブ / sparkle=十字きらめき）",
    }),
    origin: p.vec2({ default: [16, 16], doc: "発生中心 [x, y]（式で $rig_handR_x 等にも追従可能）" }),
    spread: p.vec2({ default: [11, 11], doc: "拡散・発生範囲 [rx, ry]（px）" }),
    count: p.int({ default: 10, min: 1, max: 48, hardMin: 1, hardMax: 96, animatable: false, doc: "パーティクル個数" }),
    size: p.int({ default: 2, min: 1, max: 8, hardMin: 1, hardMax: 16, doc: "最大粒子サイズ（px）" }),
    shape: p.enum({
      default: "plus",
      options: ["dot", "plus", "diamond", "streak", "puff"],
      doc: "粒子形状（dot=点 / plus=十字きらめき / diamond=ひし形 / streak=速度すじ / puff=爆発・煙の塊）",
    }),
    gravity: p.number({ default: 0, min: -24, max: 24, hardMin: -64, hardMax: 64, doc: "上下加速度（正で落下、負で上昇）" }),
    loop: p.enum({
      default: "auto",
      options: ["auto", "true", "false"],
      doc: "シームレスループ（auto は canvas.loop に追従。burst 単発爆発は false 推奨）",
    }),
    ramp: p.ramp({
      doc: '寿命（生成→最盛→消滅）に沿って割り当てるパレットランプ（例: "@spark"）。省略時は color 単色',
    }),
    color: p.color({ default: "#fff280", doc: "ramp 未指定時の粒子色" }),
    outlineColor: p.color({ default: "", optional: true, doc: "省略可。puff 爆発・煙の外周 1px 縁取り色" }),
    seed: p.int({ default: 1, min: 0, max: 9999, animatable: false, doc: "粒子配置・速度の決定的シード" }),
  },
  example: {
    preset: "burst",
    origin: [16, 16],
    spread: [12, 12],
    count: 10,
    size: 3,
    shape: "puff",
    ramp: "@fire",
  },
  execute(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const out = new PixelBuffer(w, h);

    const preset = ctx.enumVal("preset") as "burst" | "rise" | "rain" | "snow" | "orbit" | "sparkle";
    const [ox, oy] = ctx.vec2("origin");
    const [spX, spY] = ctx.vec2("spread");
    const count = ctx.int("count");
    const maxSize = ctx.int("size");
    const shape = ctx.enumVal("shape") as "dot" | "plus" | "diamond" | "streak" | "puff";
    const gravity = ctx.number("gravity");
    const loopMode = ctx.enumVal("loop");
    const isLoop = loopMode === "auto" ? ctx.canvas.loop : loopMode === "true";
    const rampVal = ctx.ramp("ramp");
    const singleCol = ctx.color("color") ?? ([255, 242, 128, 255] as const);
    const outlineColor = ctx.color("outlineColor");
    const seed = ctx.int("seed");
    const t = ctx.evalCtx.t;

    const pickCol = (lifeTone: number): Rgba =>
      rampVal.ramp && rampVal.ramp.colors.length > 0
        ? pickRampTone(rampVal.ramp.colors, Math.max(0, Math.min(1, lifeTone)))
        : singleCol;

    const plotSafe = (x: number, y: number, col: Rgba, hv: number, layerId = 1) => {
      const ix = Math.round(x);
      const iy = Math.round(y);
      if (ix < 0 || ix >= w || iy < 0 || iy >= h) return;
      out.setPixel(ix, iy, col, rampVal.rampId, hv, layerId, false);
    };

    const drawParticle = (
      cx: number,
      cy: number,
      r: number,
      vx: number,
      vy: number,
      col: Rgba,
      coreCol: Rgba,
      layerId: number,
    ) => {
      if (r < 0.45) return;
      const ir = Math.max(1, Math.round(r));
      if (shape === "dot") {
        if (ir <= 1) {
          plotSafe(cx, cy, col, 220, layerId);
        } else {
          const half = Math.floor(ir / 2);
          for (let dy = -half; dy < ir - half; dy++) {
            for (let dx = -half; dx < ir - half; dx++) {
              plotSafe(cx + dx, cy + dy, col, 220, layerId);
            }
          }
        }
      } else if (shape === "plus") {
        plotSafe(cx, cy, coreCol, 240, layerId);
        for (let k = 1; k <= ir; k++) {
          plotSafe(cx - k, cy, col, 200, layerId);
          plotSafe(cx + k, cy, col, 200, layerId);
          plotSafe(cx, cy - k, col, 200, layerId);
          plotSafe(cx, cy + k, col, 200, layerId);
        }
      } else if (shape === "diamond") {
        for (let dy = -ir; dy <= ir; dy++) {
          for (let dx = -ir; dx <= ir; dx++) {
            const md = Math.abs(dx) + Math.abs(dy);
            if (md <= ir) {
              const hv = Math.round(130 + (1 - md / Math.max(1, ir)) * 115);
              plotSafe(cx + dx, cy + dy, md === 0 ? coreCol : col, hv, layerId);
            }
          }
        }
      } else if (shape === "streak") {
        const vLen = Math.hypot(vx, vy) || 1;
        const ux = vx / vLen;
        const uy = vy / vLen;
        const len = Math.max(2, ir + 1);
        out.drawBresenhamLine(cx, cy, cx - ux * len, cy - uy * len, (px, py, stepIdx) => {
          plotSafe(px, py, stepIdx === 0 ? coreCol : col, stepIdx === 0 ? 240 : 185, layerId);
        });
      } else {
        // puff: 丸い爆発/煙クラウド（3D ドーム高さ付き）
        const rad = Math.max(1, r);
        const ceilR = Math.ceil(rad);
        for (let dy = -ceilR; dy <= ceilR; dy++) {
          for (let dx = -ceilR; dx <= ceilR; dx++) {
            const d = Math.hypot(dx, dy);
            if (d > rad + 0.15) continue;
            const norm = d / Math.max(0.5, rad);
            const dome = Math.sqrt(Math.max(0, 1 - norm * norm));
            const hv = Math.max(90, Math.min(250, Math.round(115 + dome * 130)));
            plotSafe(cx + dx, cy + dy, norm < 0.45 ? coreCol : col, hv, layerId);
          }
        }
      }
    };

    for (let i = 0; i < count; i++) {
      const r1 = hash01(i * 17 + 1, seed * 7 + 3, seed);
      const r2 = hash01(i * 31 + 5, seed * 11 + 9, seed);
      const r3 = hash01(i * 47 + 13, seed * 19 + 17, seed);
      const r4 = hash01(i * 61 + 23, seed * 29 + 7, seed);

      let age: number;
      if (preset === "orbit") {
        age = posMod(t + i / count, 1);
      } else if (isLoop) {
        age = posMod(t + r1, 1);
      } else {
        const delay = r1 * 0.18;
        if (t < delay) continue;
        age = Math.min(1, (t - delay) / Math.max(0.2, 1 - delay));
      }

      let px = ox;
      let py = oy;
      let vx = 0;
      let vy = 0;
      let sizeFactor = 1;
      let lifeTone = 1 - age;

      if (preset === "burst") {
        // 放射状爆発（最初速く、外縁で減速して霧散）
        const ang = (i / count) * TAU + (r2 - 0.5) * (TAU / Math.max(3, count)) * 0.7;
        const speed = 0.55 + r3 * 0.55;
        const easeOut = 1 - (1 - age) * (1 - age);
        vx = Math.cos(ang) * spX * speed;
        vy = Math.sin(ang) * spY * speed;
        px = ox + vx * easeOut;
        py = oy + vy * easeOut + 0.5 * gravity * age * age;
        sizeFactor = isLoop
          ? Math.sin(Math.min(1, age * 1.1) * Math.PI)
          : Math.sin((0.12 + age * 0.78) * Math.PI);
        lifeTone = Math.max(0, 1 - age * 0.96);
      } else if (preset === "rise") {
        // ふわふわ上昇（回復・焚き火煙・魔法オーラ）
        const sx = (r2 - 0.5) * 2 * spX;
        const sway = Math.sin(age * TAU + r3 * TAU) * Math.max(1, spX * 0.22);
        px = ox + sx + sway;
        py = oy + spY * 0.5 - age * spY * 1.8 + 0.5 * gravity * age * age;
        vx = Math.cos(age * TAU + r3 * TAU) * 2;
        vy = -spY;
        sizeFactor = Math.sin(age * Math.PI);
        lifeTone = Math.sin(age * Math.PI) * 0.8 + (1 - age) * 0.25;
      } else if (preset === "rain") {
        // 斜め降下シームレス雨
        const sx = ox + (r2 - 0.5) * 2 * spX;
        const driftX = -spX * 0.35;
        px = ox + posMod(sx - ox + driftX * age + spX, Math.max(1, spX * 2)) - spX;
        py = oy - spY + age * spY * 2;
        vx = driftX;
        vy = spY * 2;
        sizeFactor = 0.8 + r3 * 0.35;
        lifeTone = 0.55 + r4 * 0.45;
      } else if (preset === "snow") {
        // ゆらゆら舞い落ちる雪
        const sx = (r2 - 0.5) * 2 * spX;
        const sway = Math.sin(age * TAU + r3 * TAU) * Math.max(1.5, spX * 0.18);
        px = ox + sx + sway;
        py = oy - spY + age * spY * 2;
        vx = Math.cos(age * TAU + r3 * TAU);
        vy = spY;
        sizeFactor = 0.6 + r4 * 0.5;
        lifeTone = 0.65 + r3 * 0.35;
      } else if (preset === "orbit") {
        // 楕円軌道の周回魔法オーブ（奥・手前で大きさと明るさ変化）
        const ang = age * TAU;
        px = ox + Math.cos(ang) * spX;
        py = oy + Math.sin(ang) * spY;
        vx = -Math.sin(ang) * spX;
        vy = Math.cos(ang) * spY;
        const depth = (Math.sin(ang) + 1) * 0.5; // 0=奥, 1=手前
        sizeFactor = 0.55 + depth * 0.55;
        lifeTone = 0.35 + depth * 0.65;
      } else {
        // sparkle: 定位置付近で十字きらめきが順繰りに明滅
        px = ox + (r2 - 0.5) * 2 * spX;
        py = oy + (r3 - 0.5) * 2 * spY;
        const flash = Math.sin(age * Math.PI);
        sizeFactor = flash > 0.25 ? flash : 0;
        lifeTone = flash;
      }

      const radius = maxSize * sizeFactor * (0.72 + r4 * 0.35);
      const col = pickCol(lifeTone);
      const coreCol = pickCol(Math.min(1, lifeTone + 0.3));
      drawParticle(px, py, radius, vx, vy, col, coreCol, 2 + (i % 64));
    }

    // 任意の 1px 外周縁取り（puff 爆発・煙向け）
    if (outlineColor && outlineColor[3] > 0) {
      const solid = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) {
        if (out.rgba[i * 4 + 3]! > 0) solid[i] = 1;
      }
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (solid[idx] === 1) continue;
          const touches =
            (x > 0 && solid[idx - 1] === 1) ||
            (x + 1 < w && solid[idx + 1] === 1) ||
            (y > 0 && solid[idx - w] === 1) ||
            (y + 1 < h && solid[idx + w] === 1);
          if (touches) out.setPixel(x, y, outlineColor, 0, 56, 1, false);
        }
      }
    }

    return out;
  },
});
