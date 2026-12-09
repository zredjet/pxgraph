import { describe, expect, it } from "vitest";
import {
  AA_MODES,
  ACTIVE_DITHER_MODES,
  ALL_NODES,
  CREASE_MODES,
  DITHER_MODES,
  compileGraphText,
  ditherThreshold,
  renderGraph,
} from "../src/index";

function hashBytes(bytes: Uint8Array): number {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

describe("Phase 18 Core: pixel.crease, artistic dithering (blueNoise/hatch/crosshatch/halftone/scanline + edgeOnly), and pixel.aa v2 (slope/silhouette/cleanJaggies)", () => {
  it("draws strictly 1px shared interior seams via pixel.crease without double-thickening or corrupting smooth bevels", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(74);
    expect(CREASE_MODES).toEqual(["selective", "rampDark", "darken", "solid"]);

    // 2 パーツ重なり: 奥の矩形（layer 1）の上に手前の矩形（layer 2）を重ねる
    const makeGraph = (creaseCfg: Record<string, unknown>) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [24, 24], frames: 1, fps: 1, loop: false },
        palette: {
          back: "oklchRamp(#6c84a4, 4)",
          front: "oklchRamp(#d8a64c, 4)",
          ink: "#141020",
        },
        nodes: {
          backPart: { type: "draw.rect", x: 3, y: 3, w: 18, h: 18, ramp: "@back", profile: "flat", height: 160 },
          frontPart: { type: "draw.rect", x: 8, y: 8, w: 8, h: 8, ramp: "@front", profile: "bevel", bevelPx: 2, height: 220 },
          merged: { type: "composite.layers", layers: ["backPart", "frontPart"] },
          shaded: { type: "pixel.shade", in: "merged", castShadow: false },
          creased: { type: "pixel.crease", in: "shaded", ...creaseCfg },
          out: { type: "output.sheet", in: "creased" },
        },
      });

    const baseBuf = renderGraph(
      compileGraphText(makeGraph({ layerSeam: false, heightThreshold: 0 })).graph!,
    ).frames[0]!;

    for (const mode of CREASE_MODES) {
      const compiled = compileGraphText(makeGraph({ mode, color: "@ink", layerSeam: true, heightThreshold: 48, snapToPalette: mode !== "solid" }));
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const bufA = renderGraph(compiled.graph!).frames[0]!;
      const bufB = renderGraph(compiled.graph!).frames[0]!;
      expect(bufA.rgba).toEqual(bufB.rgba);

      // 手前矩形（x: 8..15, y: 8..15）の内側は一切削られず、周囲 1px（x=7 / x=16 / y=7 / y=16）の奥側だけにシームが乗る
      let frontChanged = 0;
      let seamChanged = 0;
      let farChanged = 0;
      for (let y = 0; y < 24; y++) {
        for (let x = 0; x < 24; x++) {
          const p4 = (y * 24 + x) * 4;
          const diff =
            bufA.rgba[p4] !== baseBuf.rgba[p4] ||
            bufA.rgba[p4 + 1] !== baseBuf.rgba[p4 + 1] ||
            bufA.rgba[p4 + 2] !== baseBuf.rgba[p4 + 2];
          if (!diff) continue;
          const inFront = x >= 8 && x <= 15 && y >= 8 && y <= 15;
          const onSeamRing =
            ((x === 7 || x === 16) && y >= 8 && y <= 15) ||
            ((y === 7 || y === 16) && x >= 8 && x <= 15);
          if (inFront) frontChanged++;
          else if (onSeamRing) seamChanged++;
          else farChanged++;
        }
      }
      expect(frontChanged, `mode=${mode} must not eat into foreground part`).toBe(0);
      expect(seamChanged, `mode=${mode} should draw 1px shared seam ring`).toBeGreaterThanOrEqual(24);
      expect(farChanged, `mode=${mode} must not thicken to 2px`).toBe(0);
    }

    // shadowSideOnly=true では影側（下・右）にだけシームが入り、上・左は開く
    const shadowOnlyBuf = renderGraph(
      compileGraphText(makeGraph({ mode: "solid", color: "@ink", light: [-1, -1], shadowSideOnly: true })).graph!,
    ).frames[0]!;
    const topMid = (7 * 24 + 11) * 4; // 上側（光側）
    const botMid = (16 * 24 + 11) * 4; // 下側（影側）
    expect(shadowOnlyBuf.rgba[topMid]).toBe(baseBuf.rgba[topMid]);
    expect(shadowOnlyBuf.rgba[botMid]).toBe(0x14);
  });

  it("supports all 9 artistic dither modes in pixel.shade and pixel.dither (including edgeOnly cluster protection)", () => {
    expect(DITHER_MODES).toHaveLength(10);
    expect(ACTIVE_DITHER_MODES).toHaveLength(9);

    // 共通ディザしきい値が [-0.55, 0.55] に収まること
    for (const m of DITHER_MODES) {
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const v = ditherThreshold(m, x, y);
          expect(v).toBeGreaterThanOrEqual(-0.55);
          expect(v).toBeLessThanOrEqual(0.55);
        }
      }
    }

    // pixel.shade で全 9 アクティブモードが互いに異なる決定的出力を生む
    const hashes = new Set<number>();
    for (const m of ACTIVE_DITHER_MODES) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [28, 28], frames: 1, fps: 1, loop: false },
        palette: { stone: "oklchRamp(#7a92b0, 4)" },
        nodes: {
          orb: { type: "draw.ellipse", x: 2, y: 2, w: 24, h: 24, ramp: "@stone", profile: "dome" },
          shaded: { type: "pixel.shade", in: "orb", dither: m, ditherSpread: 0.7 },
          out: { type: "output.sheet", in: "shaded" },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const bufA = renderGraph(compiled.graph!).frames[0]!;
      const bufB = renderGraph(compiled.graph!).frames[0]!;
      expect(bufA.rgba).toEqual(bufB.rgba);
      hashes.add(hashBytes(bufA.rgba));
    }
    expect(hashes.size).toBe(ACTIVE_DITHER_MODES.length);

    // pixel.dither edgeOnly=true は広い単色クラスター内部を汚さず境界帯だけをディザする
    const makeEdgeGraph = (outIn: string) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 1, loop: false },
        palette: { stone: "oklchRamp(#7a92b0, 4)" },
        nodes: {
          orb: { type: "draw.ellipse", x: 2, y: 2, w: 28, h: 28, ramp: "@stone", profile: "dome" },
          shaded: { type: "pixel.shade", in: "orb", dither: "none" },
          edgeDither: { type: "pixel.dither", in: "shaded", mode: "crosshatch", edgeOnly: true, edgeWidth: 2, strength: 0.9 },
          out: { type: "output.sheet", in: outIn },
        },
      });
    const baseShaded = renderGraph(compileGraphText(makeEdgeGraph("shaded")).graph!).frames[0]!;
    const edged = renderGraph(compileGraphText(makeEdgeGraph("edgeDither")).graph!).frames[0]!;
    let diffCnt = 0;
    for (let i = 0; i < baseShaded.rgba.length; i += 4) {
      if (baseShaded.rgba[i] !== edged.rgba[i] || baseShaded.rgba[i + 1] !== edged.rgba[i + 1]) diffCnt++;
    }
    expect(diffCnt).toBeGreaterThan(0);
    expect(diffCnt).toBeLessThan(350); // 全面ではなく境界帯に限定
  });

  it("supports pixel.aa v2 slope, silhouette, all modes and cleanJaggies with zero semi-alpha", () => {
    expect(AA_MODES).toEqual(["corner", "slope", "silhouette", "all"]);

    // 緩やかな斜めポリゴン（3:1〜4:1 スロープを含む）
    const makeAaGraph = (aaCfg: Record<string, unknown>) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 1, loop: false },
        palette: {
          steel: "oklchRamp(#8ea4be, 4)",
          cloak: "oklchRamp(#9e2c48, 4)",
          ink: "#141020",
        },
        nodes: {
          bg: { type: "draw.rect", x: 2, y: 2, w: 28, h: 28, ramp: "@cloak", profile: "flat", height: 150 },
          blade: {
            type: "draw.polygon",
            points: [
              [4, 22],
              [28, 12],
              [28, 22],
              [4, 28],
            ],
            ramp: "@steel",
            profile: "flat",
            height: 220,
          },
          merged: { type: "composite.layers", layers: ["bg", "blade"] },
          aa: { type: "pixel.aa", in: "merged", ...aaCfg },
          out: { type: "output.sheet", in: "aa" },
        },
      });

    const raw = renderGraph(compileGraphText(makeAaGraph({ mode: "corner", threshold: 200 })).graph!).frames[0]!;
    const slopeBuf = renderGraph(compileGraphText(makeAaGraph({ mode: "slope", strength: 0.55, maxSpan: 8, cleanJaggies: true, snapToPalette: true })).graph!).frames[0]!;

    let slopeChanged = 0;
    for (let i = 0; i < raw.rgba.length; i += 4) {
      expect(slopeBuf.rgba[i + 3] === 0 || slopeBuf.rgba[i + 3] === 255).toBe(true);
      if (raw.rgba[i] !== slopeBuf.rgba[i] || raw.rgba[i + 1] !== slopeBuf.rgba[i + 1]) slopeChanged++;
    }
    expect(slopeChanged).toBeGreaterThan(4);

    // silhouette モード: 透明に接する外周斜め階段のみ背景色へ馴染み、半透明ゼロ
    const makeSilGraph = (outIn: string) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [28, 28], frames: 1, fps: 1, loop: false },
        palette: { steel: "oklchRamp(#98b0cc, 4)", ink: "#141020" },
        nodes: {
          tri: { type: "draw.polygon", points: [[3, 22], [25, 13], [25, 24], [3, 24]], ramp: "@steel", profile: "flat" },
          aa: { type: "pixel.aa", in: "tri", mode: "silhouette", bgColor: "@ink", strength: 0.6, maxSpan: 8, snapToPalette: true },
          out: { type: "output.sheet", in: outIn },
        },
      });
    const silRaw = renderGraph(compileGraphText(makeSilGraph("tri")).graph!).frames[0]!;
    const silAa = renderGraph(compileGraphText(makeSilGraph("aa")).graph!).frames[0]!;
    let silDiff = 0;
    for (let i = 0; i < silRaw.rgba.length; i += 4) {
      expect(silAa.rgba[i + 3]).toBe(silRaw.rgba[i + 3]); // シルエット形状・不透明性は完全維持
      if (silRaw.rgba[i] !== silAa.rgba[i] || silRaw.rgba[i + 1] !== silAa.rgba[i + 1]) silDiff++;
    }
    expect(silDiff).toBeGreaterThan(0);
  });
});
