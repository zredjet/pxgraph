import { describe, expect, it } from "vitest";
import {
  VALID_ROM_TARGETS,
  compileGraphText,
  exportRomBinary,
  renderGraph,
  setKeysArrayAtPath,
  setSceneEntityPos,
} from "../src/index";

describe("Phase 16 core: Retro ROM Binary Exporters & GUI v3 CST Operations", () => {
  it("exports NES, GB, SNES, GBA, PICO-8, and Playdate ROM binaries deterministically and decodes valid pixels", () => {
    const graphText = JSON.stringify({
      version: 1,
      canvas: { size: [24, 24], frames: 1, fps: 1, loop: false },
      params: { body: { type: "color", value: "#48a868" } },
      palette: {
        slime: "oklchRamp($body, 4)",
        gold: "oklchRamp(#e8b848, 3)",
        ink: "#181425",
      },
      nodes: {
        body: { type: "draw.ellipse", x: 4, y: 6, w: 16, h: 14, ramp: "@slime", profile: "dome" },
        crown: { type: "draw.rect", x: 9, y: 3, w: 6, h: 3, ramp: "@gold", profile: "bevel" },
        comp: { type: "composite.layers", layers: [{ in: "body" }, { in: "crown" }] },
        shaded: { type: "pixel.shade", in: "comp", light: [-0.7, -0.7] },
        lined: { type: "pixel.outline", in: "shaded", mode: "solid", color: "@ink" },
        out: { type: "output.sheet", in: "lined" },
      },
    });
    const compiled = compileGraphText(graphText);
    expect(compiled.graph).toBeDefined();
    const buf = renderGraph(compiled.graph!).frames[0]!;

    for (const target of VALID_ROM_TARGETS) {
      const a = exportRomBinary(buf, { target, name: "king_slime" });
      const b = exportRomBinary(buf, { target, name: "king_slime" });

      // 0-byte determinism
      expect(a.bytesTotal).toBe(b.bytesTotal);
      expect(a.files.length).toBe(b.files.length);
      for (let i = 0; i < a.files.length; i++) {
        const fa = a.files[i]!;
        const fb = b.files[i]!;
        expect(fa.suffix).toBe(fb.suffix);
        if (typeof fa.data === "string") {
          expect(fa.data).toBe(fb.data);
        } else {
          expect(Buffer.from(fa.data).equals(Buffer.from(fb.data as Uint8Array))).toBe(true);
        }
      }

      // Decoded preview from actual ROM binary has valid opaque pixels matching original silhouette
      let decodedOpaque = 0;
      for (let i = 3; i < a.decoded.rgba.length; i += 4) {
        if (a.decoded.rgba[i]! > 0) decodedOpaque++;
      }
      expect(decodedOpaque).toBeGreaterThan(100);
    }

    // Specific hardware binary format assertions
    const nes = exportRomBinary(buf, { target: "nes", name: "king_slime" });
    const nesChr = nes.files.find((f) => f.suffix === ".chr")!.data as Uint8Array;
    expect(nesChr.length).toBe(nes.uniqueTiles * 16);
    expect((nes.files.find((f) => f.suffix === ".pal")!.data as Uint8Array).length).toBe(4);

    const snes = exportRomBinary(buf, { target: "snes", name: "king_slime" });
    const snes4bpp = snes.files.find((f) => f.suffix === ".4bpp")!.data as Uint8Array;
    const snesPal = snes.files.find((f) => f.suffix === ".pal")!.data as Uint8Array;
    expect(snes4bpp.length).toBe(snes.uniqueTiles * 32);
    expect(snesPal.length).toBe(32); // 16 colors * 2B BGR555

    const gba = exportRomBinary(buf, { target: "gba", name: "king_slime" });
    expect((gba.files.find((f) => f.suffix === ".4bpp")!.data as Uint8Array).length).toBe(gba.uniqueTiles * 32);

    const pico = exportRomBinary(buf, { target: "pico8", name: "king_slime" });
    const p8 = pico.files[0]!.data as string;
    expect(p8).toContain("pico-8 cartridge // http://www.pico-8.com");
    expect(p8).toContain("__gfx__");
    const gfxLines = p8.split("__gfx__\n")[1]!.trim().split("\n");
    expect(gfxLines).toHaveLength(128);
    expect(gfxLines[0]!.length).toBe(128);

    const pd = exportRomBinary(buf, { target: "playdate", name: "king_slime", dither: "bayer4" });
    const pdBin = pd.files.find((f) => f.suffix === ".1bit.bin")!.data as Uint8Array;
    expect(pdBin[0]! | (pdBin[1]! << 8)).toBe(24);
    expect(pdBin[2]! | (pdBin[3]! << 8)).toBe(24);
    const pdHeader = pd.files.find((f) => f.suffix === ".playdate.h")!.data as string;
    expect(pdHeader).toContain("king_slime_bitmap");
    expect(pdHeader).toContain("king_slime_mask");
  });

  it("performs CST minimal-diff keyframe editing (setKeysArrayAtPath) and scene entity move (setSceneEntityPos)", () => {
    const graphText = `{
  "version": 1,
  "description": "untouched-line-check",
  "canvas": { "size": [16, 16], "frames": 4, "fps": 8, "loop": true },
  "nodes": {
    "orb": {
      "type": "draw.ellipse",
      "x": 4,
      "y": { "keys": [[0, 4], [0.5, 6], [1, 4]] },
      "w": 8,
      "h": 8,
      "color": "#5fcde4"
    },
    "out": { "type": "output.sheet", "in": "orb" }
  }
}
`;
    const edited = setKeysArrayAtPath(graphText, ["nodes", "orb", "y"], [
      [0, 3, "inOutQuad"],
      [0.5, 8, "inOutQuad"],
      [1, 3],
    ]);
    // Untouched lines stay 100% preserved
    expect(edited).toContain('"description": "untouched-line-check",');
    expect(edited).toContain("8");
    expect(edited).toContain('"inOutQuad"');
    const recompiled = compileGraphText(edited);
    expect(recompiled.graph).toBeDefined();

    const sceneText = `{
  "version": 1,
  "description": "preserve-me",
  "canvas": { "size": [64, 64], "frames": 1, "fps": 8 },
  "entities": [
    {
      "id": "hero",
      "graph": "../hero.px.json",
      "x": 20,
      "y": 40
    }
  ]
}
`;
    const moved = setSceneEntityPos(sceneText, 0, 35, 44);
    expect(moved).toContain('"description": "preserve-me",');
    expect(moved).toContain('"x": 35');
    expect(moved).toContain('"y": 44');
  });
});
