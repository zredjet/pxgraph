import { describe, expect, it } from "vitest";
import { applyPxLutLightingCpu, PxLutLightingRenderer } from "../src/lutLighting";

describe("@pxgraph/runtime PxLutLighting CPU & Renderer", () => {
  const paletteSize = 4;
  const familyCount = 2;
  const bandCount = 3;

  // LUT texture: width = paletteSize (4), height = familyCount * bandCount (6)
  // Row y = fam * bandCount + band, Col x = baseIdx -> unique deterministic color
  function makeTestLutTexture(): Uint8Array {
    const tex = new Uint8Array(paletteSize * familyCount * bandCount * 4);
    for (let fam = 0; fam < familyCount; fam++) {
      for (let band = 0; band < bandCount; band++) {
        for (let base = 0; base < paletteSize; base++) {
          const y = fam * bandCount + band;
          const p = (y * paletteSize + base) * 4;
          tex[p] = 20 + base * 50;
          tex[p + 1] = 30 + band * 70;
          tex[p + 2] = 40 + fam * 120;
          tex[p + 3] = 255;
        }
      }
    }
    return tex;
  }

  it("maps indexed RGBA pixels through the integer LUT deterministically and respects alpha=0", () => {
    const lutTex = makeTestLutTexture();
    // 2x1 image: pixel0=(base=2, fam=1, band=2, a=255), pixel1=(transparent)
    const indexed = new Uint8Array([
      2, 1, 2, 255,
      1, 0, 1, 0,
    ]);
    const out = applyPxLutLightingCpu(indexed, lutTex, 2, 1, {
      paletteSize,
      familyCount,
      bandCount,
    });
    // base=2 -> R=120, band=2 -> G=170, fam=1 -> B=160
    expect([...out.slice(0, 4)]).toEqual([120, 170, 160, 255]);
    expect([...out.slice(4, 8)]).toEqual([0, 0, 0, 0]);
  });

  it("supports runtime bandOffset clamping and familyOverride without palette drift", () => {
    const lutTex = makeTestLutTexture();
    const indexed = new Uint8Array([1, 0, 1, 255]);

    const darker = applyPxLutLightingCpu(indexed, lutTex, 1, 1, {
      paletteSize,
      familyCount,
      bandCount,
      bandOffset: -5, // clamps to band=0
    });
    expect([...darker]).toEqual([70, 30, 40, 255]);

    const torchOverride = applyPxLutLightingCpu(indexed, lutTex, 1, 1, {
      paletteSize,
      familyCount,
      bandCount,
      bandOffset: 5, // clamps to band=2
      familyOverride: 1,
    });
    expect([...torchOverride]).toEqual([70, 170, 160, 255]);
  });

  it("falls back cleanly to Canvas2D renderer when WebGL2 is unavailable", () => {
    const lutTex = makeTestLutTexture();
    const indexed = new Uint8Array([3, 1, 0, 255]);
    let drawnData: Uint8ClampedArray | null = null;
    const fakeCanvas = {
      width: 1,
      height: 1,
      getContext(kind: string) {
        if (kind === "webgl2") return null;
        if (kind === "2d") {
          return {
            imageSmoothingEnabled: true,
            createImageData(w: number, h: number) {
              return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
            },
            putImageData(img: { data: Uint8ClampedArray }) {
              drawnData = new Uint8ClampedArray(img.data);
            },
          };
        }
        return null;
      },
    } as unknown as HTMLCanvasElement;

    const renderer = new PxLutLightingRenderer({
      canvas: fakeCanvas,
      paletteSize,
      familyCount,
      bandCount,
    });
    expect(renderer.backend).toBe("canvas2d");
    renderer.render(indexed, lutTex, 1, 1);
    expect(drawnData).not.toBeNull();
    expect([...drawnData!]).toEqual([170, 30, 160, 255]);
    renderer.dispose();
  });

  it("regression: preserves emissive identity row (G=255) immune to overrides, normalizes fractional overrides, and cleans up partial WebGL2 init failures", () => {
    // 1. LUT texture with extra identity row at y = familyCount * bandCount (=6)
    const baseTex = makeTestLutTexture();
    const withIdRow = new Uint8Array((familyCount * bandCount + 1) * paletteSize * 4);
    withIdRow.set(baseTex);
    const idRowY = familyCount * bandCount;
    for (let base = 0; base < paletteSize; base++) {
      const p = (idRowY * paletteSize + base) * 4;
      withIdRow[p] = 250;
      withIdRow[p + 1] = 100 + base * 20;
      withIdRow[p + 2] = 10;
      withIdRow[p + 3] = 255;
    }
    // 2x2 image with one emissive sentinel pixel (G=255) and fractional familyOverride=0.7 / bandOffset=1.6
    const indexed2x2 = new Uint8Array([
      2, 255, 0, 255,   // emissive base=2 -> [250, 140, 10, 255] even with overrides
      1, 0, 0, 255,     // normal base=1, famOverride=floor(0.7)=0, band=0+round(1.6)=2 -> [70, 170, 40, 255]
      0, 0, 0, 0,       // transparent
      3, 1, 2, 255,     // normal base=3, famOverride=0, band=clamp(2+2)=2 -> [170, 170, 40, 255]
    ]);
    const out = applyPxLutLightingCpu(indexed2x2, withIdRow, 2, 2, {
      paletteSize,
      familyCount,
      bandCount,
      familyOverride: 0.7,
      bandOffset: 1.6,
    });
    expect([...out.slice(0, 4)]).toEqual([250, 140, 10, 255]);
    expect([...out.slice(4, 8)]).toEqual([70, 170, 40, 255]);
    expect([...out.slice(8, 12)]).toEqual([0, 0, 0, 0]);
    expect([...out.slice(12, 16)]).toEqual([170, 170, 40, 255]);

    // 2. WebGL2 partial init failure deletes compiled shader & program without leaking
    let deletedShaders = 0;
    let deletedPrograms = 0;
    let deletedTextures = 0;
    let texCount = 0;
    const mockGl = {
      VERTEX_SHADER: 1,
      FRAGMENT_SHADER: 2,
      COMPILE_STATUS: 3,
      LINK_STATUS: 4,
      TEXTURE_2D: 5,
      TEXTURE_MIN_FILTER: 6,
      TEXTURE_MAG_FILTER: 7,
      TEXTURE_WRAP_S: 8,
      TEXTURE_WRAP_T: 9,
      NEAREST: 10,
      CLAMP_TO_EDGE: 11,
      createShader: () => ({}),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      deleteShader: () => {
        deletedShaders++;
      },
      createProgram: () => ({}),
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      deleteProgram: () => {
        deletedPrograms++;
      },
      createTexture: () => (texCount++ === 0 ? {} : null), // 2nd texture fails!
      bindTexture: () => {},
      texParameteri: () => {},
      deleteTexture: () => {
        deletedTextures++;
      },
    };
    const fakeCanvas = {
      width: 1,
      height: 1,
      getContext: (kind: string) => (kind === "webgl2" ? mockGl : null),
    } as unknown as HTMLCanvasElement;
    const rFail = new PxLutLightingRenderer({ canvas: fakeCanvas, paletteSize, familyCount, bandCount });
    expect(rFail.backend).toBe("canvas2d");
    expect(deletedShaders).toBe(2);
    expect(deletedPrograms).toBe(1);
    expect(deletedTextures).toBe(1);
  });
});
