import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  AUTO_NORMAL_MODES,
  buildNanoBananaPromptPack,
  compileGraphText,
  detectPixelGrid,
  extractCharaGraphPalette,
  generateNormalMap,
  pixelizeImage,
  renderGraph,
  type DecodedImage,
} from "../src/index";

function makeSyntheticHiResSprite(
  logicalW: number,
  logicalH: number,
  scale: number,
  opts: { bg?: "transparent" | "chroma" | "checker"; jitterX?: number; jitterY?: number; addBlur?: boolean } = {},
): DecodedImage {
  const bg = opts.bg ?? "transparent";
  const jx = opts.jitterX ?? 0;
  const jy = opts.jitterY ?? 0;
  const w = logicalW * scale;
  const h = logicalH * scale;
  const rgba = new Uint8Array(w * h * 4);

  const logicalColor = (lx: number, ly: number): [number, number, number, number] => {
    const cx = logicalW / 2;
    const cy = logicalH / 2;
    const dx = (lx - cx + 0.5) / (logicalW * 0.34);
    const dy = (ly - cy + 0.5) / (logicalH * 0.36);
    const d2 = dx * dx + dy * dy;
    if (d2 > 1.0) return [0, 0, 0, 0];
    if (d2 > 0.78) return [24, 20, 37, 255]; // dark outline
    if (dx < -0.15 && dy < -0.15) return [255, 245, 180, 255]; // bright highlight
    if (dy > 0.35) return [40, 82, 165, 255]; // lower armor
    return [72, 178, 232, 255]; // mid body
  };

  for (let y = 0; y < h; y++) {
    const ly = Math.floor(y / scale) - jy;
    for (let x = 0; x < w; x++) {
      const lx = Math.floor(x / scale) - jx;
      const p = (y * w + x) * 4;
      const [r, g, b, a] =
        lx >= 0 && ly >= 0 && lx < logicalW && ly < logicalH ? logicalColor(lx, ly) : [0, 0, 0, 0];
      rgba[p] = r;
      rgba[p + 1] = g;
      rgba[p + 2] = b;
      rgba[p + 3] = a;
    }
  }

  let cur = rgba;
  if (opts.addBlur) {
    const blurred = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let sa = 0;
        let wt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = Math.max(0, Math.min(h - 1, y + dy));
          for (let dx = -1; dx <= 1; dx++) {
            const nx = Math.max(0, Math.min(w - 1, x + dx));
            const k = dx === 0 && dy === 0 ? 4 : 1;
            const np = (ny * w + nx) * 4;
            const na = cur[np + 3]!;
            sr += cur[np]! * na * k;
            sg += cur[np + 1]! * na * k;
            sb += cur[np + 2]! * na * k;
            sa += na * k;
            wt += k;
          }
        }
        const p = (y * w + x) * 4;
        blurred[p + 3] = Math.round(sa / wt);
        if (sa > 0) {
          blurred[p] = Math.round(sr / sa);
          blurred[p + 1] = Math.round(sg / sa);
          blurred[p + 2] = Math.round(sb / sa);
        }
      }
    }
    cur = blurred;
  }

  if (bg === "chroma" || bg === "checker") {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const a = cur[p + 3]! / 255;
        let br = 0;
        let bgc = 255;
        let bb = 0;
        if (bg === "checker") {
          const chk = ((Math.floor(x / 8) + Math.floor(y / 8)) & 1) === 0;
          br = bgc = bb = chk ? 210 : 162;
        }
        cur[p] = Math.round(cur[p]! * a + br * (1 - a));
        cur[p + 1] = Math.round(cur[p + 1]! * a + bgc * (1 - a));
        cur[p + 2] = Math.round(cur[p + 2]! * a + bb * (1 - a));
        cur[p + 3] = 255;
      }
    }
  }

  return { width: w, height: h, rgba: cur };
}

describe("Phase 29: Nano Banana 3 hybrid pixelize, pixel.autoNormal, image.load v2, promptPack", () => {
  it("registers pixel.autoNormal (106th node total) and detects exact logical pixel grid + removes bg & semi-alpha deterministically", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(106);

    // 1. Transparent blurry high-res sprite (24x24 * 8 = 192x192)
    const raw = makeSyntheticHiResSprite(24, 24, 8, { bg: "transparent", addBlur: true });
    const grid = detectPixelGrid(raw);
    expect(grid.pitchX).toBe(8);
    expect(grid.pitchY).toBe(8);
    expect(grid.estimatedWidth).toBe(24);
    expect(grid.estimatedHeight).toBe(24);

    const res1 = pixelizeImage(raw, { palettePreset: "endesga32", removeBg: "auto" });
    const res2 = pixelizeImage(raw, { palettePreset: "endesga32", removeBg: "auto" });
    expect(res1.frames[0]!.rgba).toEqual(res2.frames[0]!.rgba); // 0-byte deterministic
    expect(res1.stats.targetWidth).toBe(24);
    expect(res1.stats.semiAlphaRemoved).toBeGreaterThan(0);

    // Strictly zero semi-alpha in snapped output
    let semi = 0;
    let opaque = 0;
    for (let i = 0; i < res1.frames[0]!.rgba.length; i += 4) {
      const a = res1.frames[0]!.rgba[i + 3]!;
      if (a > 0 && a < 255) semi++;
      if (a === 255) opaque++;
    }
    expect(semi).toBe(0);
    expect(opaque).toBeGreaterThan(80);

    // 2. Fake checkerboard & chroma-key green background removal
    const checkerImg = makeSyntheticHiResSprite(20, 20, 8, { bg: "checker", addBlur: true });
    const checkerRes = pixelizeImage(checkerImg, { removeBg: "auto" });
    expect(checkerRes.stats.bgDetected).toBe("checker");
    expect(checkerRes.frames[0]!.rgba[3]).toBe(0); // corner transparent

    const chromaImg = makeSyntheticHiResSprite(20, 20, 8, { bg: "chroma", addBlur: true });
    const chromaRes = pixelizeImage(chromaImg, { removeBg: "auto" });
    expect(chromaRes.stats.bgDetected).toBe("chroma");
    expect(chromaRes.frames[0]!.rgba[3]).toBe(0);
  });

  it("stabilizes jittery multi-frame sprite sheets to a locked foot baseline", () => {
    const jitters: Array<[number, number]> = [
      [2, -3],
      [-2, 2],
      [1, -1],
      [-1, 3],
    ];
    const cw = 24 * 6;
    const ch = 24 * 6;
    const sheetRgba = new Uint8Array(cw * 4 * ch * 4);
    for (let f = 0; f < 4; f++) {
      const cell = makeSyntheticHiResSprite(24, 24, 6, {
        bg: "chroma",
        jitterX: jitters[f]![0],
        jitterY: jitters[f]![1],
        addBlur: true,
      });
      for (let y = 0; y < ch; y++) {
        const srcOff = y * cw * 4;
        const dstOff = (y * (cw * 4) + f * cw) * 4;
        sheetRgba.set(cell.rgba.subarray(srcOff, srcOff + cw * 4), dstOff);
      }
    }
    const res = pixelizeImage(
      { width: cw * 4, height: ch, rgba: sheetRgba },
      { targetWidth: 24, targetHeight: 24, cellCols: 4, cellRows: 1, removeBg: "auto", stabilize: "foot", maxColors: 12 },
    );
    expect(res.frames.length).toBe(4);
    expect(res.paletteHexes.length).toBeLessThanOrEqual(12);

    const footYs = res.frames.map((buf) => {
      let maxY = -1;
      for (let y = 0; y < buf.height; y++) {
        for (let x = 0; x < buf.width; x++) {
          if (buf.rgba[(y * buf.width + x) * 4 + 3]! > 0 && y > maxY) maxY = y;
        }
      }
      return maxY;
    });
    // All 4 frames share the exact same foot baseline Y!
    expect(new Set(footYs).size).toBe(1);
  });

  it("executes pixel.autoNormal across all 4 modes and image.load v2 non-destructive pixelization", () => {
    const rawHiRes = makeSyntheticHiResSprite(24, 24, 6, { bg: "transparent", addBlur: true });

    const modeSignatures = new Set<string>();
    for (const mode of AUTO_NORMAL_MODES) {
      const graphJson = JSON.stringify({
        version: 1,
        canvas: { size: [24, 24], frames: 1, fps: 8, loop: false, tile: false },
        palette: { ink: "#181425", cyan: "#2ce8f5", light: "#fff5b4" },
        nodes: {
          loaded: {
            type: "image.load",
            file: "raw.png",
            pixelize: true,
            targetSize: [24, 24],
            removeBg: "auto",
            paletteLock: "endesga32",
            cleanOrphans: true,
          },
          hd2d: {
            type: "pixel.autoNormal",
            in: "loaded",
            mode,
            depth: 1.7,
            autoEmissive: true,
            emissiveLuma: 0.72,
            emissiveSat: 0.2,
            autoSpecular: true,
          },
          out: { type: "output.sheet", in: "hd2d", normal: true, emissive: true, specular: true },
        },
      });
      const comp = compileGraphText(graphJson, { loadImage: () => rawHiRes });
      expect(comp.graph).toBeTruthy();
      const r1 = renderGraph(comp.graph!);
      const r2 = renderGraph(comp.graph!);
      expect(r1.frames[0]!.rgba).toEqual(r2.frames[0]!.rgba);
      expect(r1.normalFrames?.[0]?.rgba).toEqual(r2.normalFrames?.[0]?.rgba);
      expect(r1.frames[0]!.normalOverride).not.toBeNull();

      // Verify non-flat normals, non-empty emissive & specular
      const nrm = generateNormalMap(r1.frames[0]!);
      let variedNormals = 0;
      let emCount = 0;
      let spCount = 0;
      for (let i = 0; i < r1.frames[0]!.width * r1.frames[0]!.height; i++) {
        const p = i * 4;
        if (nrm.rgba[p + 3]! > 0 && (Math.abs(nrm.rgba[p]! - 128) > 8 || Math.abs(nrm.rgba[p + 1]! - 128) > 8)) {
          variedNormals++;
        }
        if (r1.frames[0]!.emissiveMap[i]! > 0) emCount++;
        if (r1.frames[0]!.specularMap[i]! > 0) spCount++;
      }
      expect(variedNormals).toBeGreaterThan(20);
      expect(emCount).toBeGreaterThan(0);
      expect(spCount).toBeGreaterThan(0);
      modeSignatures.add(Buffer.from(nrm.rgba).toString("base64"));
    }
    expect(modeSignatures.size).toBe(AUTO_NORMAL_MODES.length);
  });

  it("builds exact-HEX Nano Banana 3 prompt packs from a compiled graph", () => {
    const graphJson = JSON.stringify({
      version: 1,
      description: "Cyber samurai sprite",
      canvas: { size: [48, 48], frames: 4, fps: 8, loop: true, tile: false },
      palette: { ink: "#181425", cyan: "#2ce8f5", gold: "#fee761" },
      nodes: {
        box: { type: "draw.rect", x: 10, y: 10, w: 28, h: 28, color: "@cyan" },
        out: { type: "output.sheet", in: "box" },
      },
    });
    const comp = compileGraphText(graphJson);
    const pack = buildNanoBananaPromptPack({
      referenceGraph: comp.graph!,
      model: "gemini-nano-banana-3",
      referenceImagePath: "out/ref.png",
    });
    expect(pack.kind).toBe("sheet");
    expect(pack.targetSize).toEqual([48, 48]);
    expect(pack.frames).toBe(4);
    expect(pack.paletteHexes).toContain("#181425");
    expect(pack.paletteHexes).toContain("#2CE8F5");
    expect(pack.paletteHexes).toContain("#FEE761");
    expect(pack.prompt).toContain("48x48");
    expect(pack.prompt).toContain("#2CE8F5");
    expect(pack.recommendedGeminiCliCommand).toContain("gemini-nano-banana-3");
    expect(pack.recommendedIngestCommand).toContain("--stabilize foot");

    // charagraph OKLCH AnimeRamp palette extraction & fitMode=contain + tileable
    const chara = extractCharaGraphPalette(
      JSON.stringify({
        name: "astra",
        palette: { skin: "#f4cbb6", hair: "#4a3b7a", cape: "#2c5ea8" },
      }),
    );
    expect(chara.paletteHexes.length).toBeGreaterThanOrEqual(10);
    const wideRaw = makeSyntheticHiResSprite(32, 16, 4, { bg: "transparent" });
    const contained = pixelizeImage(wideRaw, {
      targetWidth: 24,
      targetHeight: 24,
      fitMode: "contain",
      marginPx: 1,
      paletteHexes: chara.paletteHexes,
    });
    expect(contained.frames[0]!.width).toBe(24);
    expect(contained.frames[0]!.height).toBe(24);
  });
});
