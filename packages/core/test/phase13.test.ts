import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PixelBuffer,
  RETRO_HARDWARE_PROFILES,
  compileGraphText,
  optimizeVramTiles,
  renderGraph,
  setHitboxRect,
  setRigBoneOffset,
  setRigIkTarget,
  setSocketPos,
  validateRetroHardware,
} from "../src/index";

const EXAMPLES = join(__dirname, "../../../examples");

function paintTile8(buf: PixelBuffer, tx: number, ty: number, pattern: readonly string[], colors: Record<string, [number, number, number, number]>): void {
  for (let y = 0; y < 8; y++) {
    const row = pattern[y] ?? "........";
    for (let x = 0; x < 8; x++) {
      const ch = row[x] ?? ".";
      const col = colors[ch];
      if (!col) continue;
      const p = ((ty * 8 + y) * buf.width + (tx * 8 + x)) * 4;
      buf.rgba[p] = col[0];
      buf.rgba[p + 1] = col[1];
      buf.rgba[p + 2] = col[2];
      buf.rgba[p + 3] = col[3];
    }
  }
}

describe("Phase 13: Retro Hardware Validator & VRAM Tile Optimizer", () => {
  it("deduplicates identical and 4-way flipped 8x8 tiles with 0-pixel reconstruction error", () => {
    // 4×1 tiles (32×8): original, flipX, flipY, flipXY of an asymmetric L-arrow tile
    const base = [
      "AA......",
      "A.A.....",
      "A..B....",
      "A...B...",
      "AAAA....",
      "........",
      "........",
      "........",
    ];
    const flipX = base.map((r) => [...r].reverse().join(""));
    const flipY = [...base].reverse();
    const flipXY = [...flipX].reverse();
    const pal: Record<string, [number, number, number, number]> = {
      A: [48, 98, 48, 255],
      B: [139, 172, 15, 255],
    };

    const buf = new PixelBuffer(32, 8);
    paintTile8(buf, 0, 0, base, pal);
    paintTile8(buf, 1, 0, flipX, pal);
    paintTile8(buf, 2, 0, flipY, pal);
    paintTile8(buf, 3, 0, flipXY, pal);

    const opt = optimizeVramTiles(buf, { cellSize: 8, allowFlipX: true, allowFlipY: true });
    expect(opt.totalCells).toBe(4);
    expect(opt.uniqueCount).toBe(1);
    expect(opt.savedCount).toBe(3);
    expect(opt.flipMatches).toBe(3);
    expect(opt.reconstructionErrors).toBe(0);
    expect(opt.map[0]).toMatchObject({ tile: 0, flipX: false, flipY: false });
    expect(opt.map[1]).toMatchObject({ tile: 0, flipX: true, flipY: false });
    expect(opt.map[2]).toMatchObject({ tile: 0, flipX: false, flipY: true });
    expect(opt.map[3]).toMatchObject({ tile: 0, flipX: true, flipY: true });

    // Without flip dedup, all 4 tiles are distinct
    const noFlip = optimizeVramTiles(buf, { cellSize: 8, allowFlipX: false, allowFlipY: false });
    expect(noFlip.uniqueCount).toBe(4);
    expect(noFlip.flipMatches).toBe(0);
    expect(noFlip.reconstructionErrors).toBe(0);

    // Deterministic output
    const opt2 = optimizeVramTiles(buf, { cellSize: 8, allowFlipX: true, allowFlipY: true });
    expect(Buffer.from(opt.atlas.rgba).equals(Buffer.from(opt2.atlas.rgba))).toBe(true);
    expect(opt.map).toEqual(opt2.map);
  });

  it("validates GB / NES / SNES / GBA hardware constraints accurately (including NES 16x16 attribute blocks)", () => {
    expect(Object.keys(RETRO_HARDWARE_PROFILES)).toEqual(["gb", "nes", "snes", "gba"]);

    // 16×16 buffer with 3 opaque colors: passes GB (<=4), NES (<=3 per 8x8 and <=3 per 16x16 attr block), SNES, GBA
    const okBuf = new PixelBuffer(16, 16);
    const c1: [number, number, number, number] = [15, 56, 15, 255];
    const c2: [number, number, number, number] = [48, 98, 48, 255];
    const c3: [number, number, number, number] = [139, 172, 15, 255];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const col = (x + y) % 3 === 0 ? c1 : (x + y) % 3 === 1 ? c2 : c3;
        const p = (y * 16 + x) * 4;
        okBuf.rgba[p] = col[0];
        okBuf.rgba[p + 1] = col[1];
        okBuf.rgba[p + 2] = col[2];
        okBuf.rgba[p + 3] = col[3];
      }
    }
    for (const hw of ["gb", "nes", "snes", "gba"] as const) {
      const rep = validateRetroHardware(okBuf, hw);
      expect(rep.ok).toBe(true);
      expect(rep.violations).toHaveLength(0);
    }

    // Add a 4th & 5th distinct color in one quadrant -> fails GB (>4) and NES (>3 per tile & >3 per 16x16 attr block), still passes SNES & GBA
    const failBuf = new PixelBuffer(16, 16);
    failBuf.rgba.set(okBuf.rgba);
    const c4: [number, number, number, number] = [155, 188, 15, 255];
    const c5: [number, number, number, number] = [240, 248, 220, 255];
    failBuf.rgba.set(c4, (0 * 16 + 0) * 4);
    failBuf.rgba.set(c5, (0 * 16 + 1) * 4);

    const gbRep = validateRetroHardware(failBuf, "gb");
    expect(gbRep.ok).toBe(false);
    expect(gbRep.violations.some((v) => v.kind === "GLOBAL_COLOR_LIMIT" || v.kind === "TILE_COLOR_LIMIT")).toBe(true);

    const nesRep = validateRetroHardware(failBuf, "nes");
    expect(nesRep.ok).toBe(false);
    expect(nesRep.violations.some((v) => v.kind === "ATTR_BLOCK_COLOR_LIMIT")).toBe(true);

    expect(validateRetroHardware(failBuf, "snes").ok).toBe(true);
    expect(validateRetroHardware(failBuf, "gba").ok).toBe(true);
  });

  it("compresses cliff-island-autotile.px.json by >75% and passes SNES checks", () => {
    const src = readFileSync(join(EXAMPLES, "cliff-island-autotile.px.json"), "utf8");
    const styleText = readFileSync(join(EXAMPLES, "pxgraph.style.json"), "utf8");
    const c = compileGraphText(src, { loadStyle: () => styleText });
    expect(c.graph).toBeTruthy();
    const r = renderGraph(c.graph!);
    const vram = optimizeVramTiles(r.frames[0]!, { cellSize: 8, allowFlipX: true, allowFlipY: true });
    const snes = validateRetroHardware(r.frames[0]!, "snes");
    expect(vram.savedPercent).toBeGreaterThan(75);
    expect(vram.reconstructionErrors).toBe(0);
    expect(snes.ok).toBe(true);
  });
});

describe("Phase 13: CST Minimal-Diff Rig/IK/Socket/Hitbox Edit Ops", () => {
  it("edits rig bone offset, IK target, socket pos, and hitbox rect with minimal diff and clean recompile", () => {
    const src = readFileSync(join(EXAMPLES, "hero-base.px.json"), "utf8");
    const styleText = readFileSync(join(EXAMPLES, "pxgraph.style.json"), "utf8");
    const opts = { loadStyle: () => styleText };

    // 1. setRigBoneOffset on rig.torso
    const r1 = setRigBoneOffset(src, "torso", [21, 22]);
    expect(r1).toContain("[21, 22]");
    expect(countChangedLines(src, r1)).toBeLessThanOrEqual(2);
    expect(compileGraphText(r1, opts).graph).toBeTruthy();

    // 2. setRigIkTarget on rig.elbowR
    const r2 = setRigIkTarget(src, "elbowR", [29, 20]);
    expect(r2).toContain("[29, 20]");
    expect(countChangedLines(src, r2)).toBeLessThanOrEqual(2);
    expect(compileGraphText(r2, opts).graph).toBeTruthy();

    // 3. setSocketPos on sockets.handR
    const r3 = setSocketPos(src, "handR", [1, -2]);
    expect(r3).toContain("[1, -2]");
    expect(countChangedLines(src, r3)).toBeLessThanOrEqual(2);
    expect(compileGraphText(r3, opts).graph).toBeTruthy();

    // 4. setHitboxRect on hitboxes.feet
    const r4 = setHitboxRect(src, "feet", [15, 31, 8, 4]);
    expect(r4).toContain("[15, 31, 8, 4]");
    expect(countChangedLines(src, r4)).toBeLessThanOrEqual(2);
    expect(compileGraphText(r4, opts).graph).toBeTruthy();
  });
});

function countChangedLines(a: string, b: string): number {
  const la = a.split("\n");
  const lb = b.split("\n");
  const n = Math.max(la.length, lb.length);
  let diff = 0;
  for (let i = 0; i < n; i++) {
    if (la[i] !== lb[i]) diff++;
  }
  return diff;
}
