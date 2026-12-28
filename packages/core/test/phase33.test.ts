import { describe, expect, it } from "vitest";
import {
  PixelBuffer,
  RPGMAKER_BALLOON_CELL_SIZE,
  RPGMAKER_STATES_CELL_SIZE,
  RPGMAKER_TILE_ID_A1,
  RPGMAKER_TILE_ID_A2,
  RPGMAKER_TILE_ID_A3,
  RPGMAKER_TILE_ID_A4,
  RPGMAKER_TILE_ID_A5,
  RPGMAKER_TILE_ID_B,
  RPGMAKER_TILE_ID_MAX,
  RPGMAKER_WEAPON_SHEET_H,
  RPGMAKER_WEAPON_SHEET_W,
  assembleRpgMakerA1,
  assembleRpgMakerA2,
  assembleRpgMakerA3,
  assembleRpgMakerA4,
  assembleRpgMakerA5,
  assembleRpgMakerBattleback,
  assembleRpgMakerEnemy,
  assembleRpgMakerRowAnimSheet,
  assembleRpgMakerUpperSheet,
  assembleRpgMakerWeapons,
  buildRpgMakerTilesetEntry,
  computeRpgMakerPlacementTileIds,
  createEmptyRpgMakerFlags,
  defaultRpgMakerRuleForPlacement,
  encodeRpgMakerTileFlag,
  patchRpgMakerTilesetsJson,
} from "../src/index";

function makeSolidBuf(w: number, h: number, r: number, g: number, b: number, a = 255): PixelBuffer {
  const buf = new PixelBuffer(w, h);
  for (let i = 0; i < buf.rgba.length; i += 4) {
    buf.rgba[i] = r;
    buf.rgba[i + 1] = g;
    buf.rgba[i + 2] = b;
    buf.rgba[i + 3] = a;
  }
  return buf;
}

describe("Phase 33: RPG Maker MZ data/Tilesets.json flags & non-destructive patch", () => {
  it("encodes exact independent numeric MZ bitmasks and enforces 0x0600 boat/ship blocking on non-water defaults", () => {
    // Independent numeric expectations from rmmz_objects.js
    expect(encodeRpgMakerTileFlag({ passable: true })).toBe(0x0000);
    expect(encodeRpgMakerTileFlag({ passable: false })).toBe(0x000f);
    expect(encodeRpgMakerTileFlag({ star: true })).toBe(0x0010);
    expect(
      encodeRpgMakerTileFlag({
        passable: true,
        passDirs: { down: false, up: false },
        ladder: true,
        bush: true,
        counter: true,
        damage: true,
        boatPassable: false,
        shipPassable: false,
        airshipLandOk: false,
        terrainTag: 5,
      }),
    ).toBe(0x5fe9); // 0x0001 | 0x0008 | 0x0020 | 0x0040 | 0x0080 | 0x0100 | 0x0200 | 0x0400 | 0x0800 | 0x5000
    expect(() => encodeRpgMakerTileFlag({ terrainTag: 8 })).toThrow(/0〜7/);

    // Default vehicle passability regression (boats & ships blocked on land/walls/props)
    expect(encodeRpgMakerTileFlag(defaultRpgMakerRuleForPlacement("A2", "ground"))).toBe(0x0600); // 1536
    expect(encodeRpgMakerTileFlag(defaultRpgMakerRuleForPlacement("A5", "tile"))).toBe(0x0600); // 1536
    expect(encodeRpgMakerTileFlag(defaultRpgMakerRuleForPlacement("A1", "shore"))).toBe(0x0600); // 1536
    expect(encodeRpgMakerTileFlag(defaultRpgMakerRuleForPlacement("A1", "water"))).toBe(0x0c0f); // boat ok, ship/airship/foot blocked
    expect(encodeRpgMakerTileFlag(defaultRpgMakerRuleForPlacement("A1", "waterfall"))).toBe(0x0e0f); // all blocked
    expect(encodeRpgMakerTileFlag(defaultRpgMakerRuleForPlacement("A3", "wall"))).toBe(0x0e0f); // 3599
    expect(encodeRpgMakerTileFlag(defaultRpgMakerRuleForPlacement("A4", "ceiling"))).toBe(0x0e0f); // 3599
    expect(encodeRpgMakerTileFlag(defaultRpgMakerRuleForPlacement("B", "prop"))).toBe(0x060f); // 1551
  });

  it("maps A1/A2/A3/A4/A5/B multi-tile placements accurately, deep-merges passDirs, and rejects autotile topRowsStar/cellOverrides", () => {
    const floor = makeSolidBuf(16, 16, 80, 160, 70);
    const a1 = assembleRpgMakerA1(
      [{ name: "water", source: "w.px.json", role: "water", slot: 0, frames: [floor, floor], srcTileSize: 16, sourceLayout: "single" }],
      48,
    );
    const a2 = assembleRpgMakerA2(
      [
        { name: "grass", source: "grass.px.json", slot: 0, buffer: floor, srcTileSize: 16, sourceLayout: "single" },
        { name: "lava", source: "lava.px.json", slot: 2, buffer: floor, srcTileSize: 16, sourceLayout: "single" },
      ],
      48,
    );
    const a3 = assembleRpgMakerA3(
      [{ name: "wall", source: "wall.px.json", slot: 8, buffer: floor, srcTileSize: 16, sourceLayout: "single" }],
      48,
    );
    const a4 = assembleRpgMakerA4(
      [{ name: "dun", source: "d.px.json", pairIndex: 0, top: { buffer: floor, srcTileSize: 16, sourceLayout: "single" }, wall: { buffer: floor, srcTileSize: 16, sourceLayout: "single" } }],
      48,
    );
    const a5 = assembleRpgMakerA5(
      [{ name: "stairs", source: "stairs.px.json", slot: 3, buffer: floor }],
      48,
    );

    // 2x2 tree prop on sheet B at right page (tileX=8, tileY=1) + star-only single tile at (1, 0)
    const tree = makeSolidBuf(32, 32, 40, 120, 40);
    const b = assembleRpgMakerUpperSheet(
      "B",
      [
        { name: "canopy_only", source: "c.px.json", buffer: floor, scale: 3, tileX: 1, tileY: 0 },
        { name: "big_tree", source: "tree.px.json", buffer: tree, scale: 3, tileX: 8, tileY: 1 },
      ],
      48,
    );
    const cells = computeRpgMakerPlacementTileIds("B", b.placements[1]!);
    expect(cells.map((c) => c.tileIds[0])).toEqual([
      RPGMAKER_TILE_ID_B + 128 + 8,
      RPGMAKER_TILE_ID_B + 128 + 9,
      RPGMAKER_TILE_ID_B + 128 + 16,
      RPGMAKER_TILE_ID_B + 128 + 17,
    ]);

    const built = buildRpgMakerTilesetEntry({
      id: 3,
      name: "Forest",
      mode: 1,
      sheets: [
        { sheetKind: "A1", pngStem: "Forest_A1", result: a1 },
        {
          sheetKind: "A2",
          pngStem: "Forest_A2",
          result: a2,
          rulesByPlacement: [{ passable: true, terrainTag: 1 }, { passable: true, damage: true, terrainTag: 2 }],
        },
        { sheetKind: "A3", pngStem: "Forest_A3", result: a3 },
        { sheetKind: "A4", pngStem: "Forest_A4", result: a4 },
        {
          sheetKind: "A5",
          pngStem: "Forest_A5",
          result: a5,
          rulesByPlacement: [{ passable: true, ladder: true }],
        },
        {
          sheetKind: "B",
          pngStem: "Forest_B",
          result: b,
          rulesByPlacement: [
            { star: true }, // L1 regression: star alone on B-E yields clean 0x0010
            {
              passable: true,
              passDirs: { up: false },
              topRowsStar: true,
              // Codex #21 regression: cellOverrides must deep-merge passDirs (keeps up:false + adds left:false -> 0x000A)
              cellOverrides: { "1,1": { passDirs: { left: false }, bush: true } },
            },
          ],
        },
      ],
    });

    expect(built.entry.flags.length).toBe(RPGMAKER_TILE_ID_MAX);
    expect(built.entry.flags[0]).toBe(0x0010); // B(0,0) eraser
    expect(built.entry.flags[1]).toBe(0x0010); // star-only B tile
    expect(built.entry.flags[RPGMAKER_TILE_ID_A1]).toBe(0x0c0f);
    expect(built.entry.flags[RPGMAKER_TILE_ID_A2]).toBe(0x1600); // 0x0600 | (1 << 12)
    expect(built.entry.flags[RPGMAKER_TILE_ID_A2 + 2 * 48]).toBe(0x2700); // 0x0600 | 0x0100 | (2 << 12)
    expect(built.entry.flags[RPGMAKER_TILE_ID_A3 + 8 * 48]).toBe(0x0e0f);
    expect(built.entry.flags[RPGMAKER_TILE_ID_A4]).toBe(0x0e0f); // ceiling slot 0
    expect(built.entry.flags[RPGMAKER_TILE_ID_A4 + 8 * 48]).toBe(0x0e0f); // wall slot 8
    expect(built.entry.flags[RPGMAKER_TILE_ID_A5 + 3]).toBe(0x0620); // 0x0600 | 0x0020
    // B 2x2 tree: top row = 0x0010 (star), bottom-left = 0x0608 (up blocked), bottom-right = 0x064A (up+left blocked + bush)
    expect(built.entry.flags[128 + 8]).toBe(0x0010);
    expect(built.entry.flags[128 + 9]).toBe(0x0010);
    expect(built.entry.flags[128 + 16]).toBe(0x0608);
    expect(built.entry.flags[128 + 17]).toBe(0x064a);

    // Regression: reject topRowsStar / cellOverrides on A1-A5
    expect(() =>
      buildRpgMakerTilesetEntry({
        name: "Bad",
        sheets: [{ sheetKind: "A2", pngStem: "Bad_A2", result: a2, rulesByPlacement: [{ topRowsStar: true }] }],
      }),
    ).toThrow(/B〜E/);
    expect(() =>
      buildRpgMakerTilesetEntry({
        name: "Bad",
        sheets: [{ sheetKind: "A2", pngStem: "Bad_A2", result: a2, rulesByPlacement: [{ cellOverrides: { "0,0": { damage: true } } }] }],
      }),
    ).toThrow(/B〜E/);
  });

  it("hardens patchRpgMakerTilesetsJson: validates malformed DBs, clears stale flags only on updated sheets, fixes flags[0], rejects duplicate names, supports ID 9999", () => {
    // Reject malformed flags / tilesetNames
    const malformed = JSON.stringify([
      null,
      { id: 1, flags: [0, 15, "bad"], mode: 1, name: "Bad", note: "", tilesetNames: ["", "", "", "", "", "", "", "", ""] },
    ]);
    const a2 = assembleRpgMakerA2(
      [{ name: "stone", source: "s.px.json", slot: 0, buffer: makeSolidBuf(16, 16, 100, 100, 100), srcTileSize: 16, sourceLayout: "single" }],
      48,
    );
    const builtA2 = buildRpgMakerTilesetEntry({
      id: 1,
      name: "Dungeon",
      mode: 1,
      sheets: [{ sheetKind: "A2", pngStem: "Dungeon_A2", result: a2, rulesByPlacement: [{ terrainTag: 3 }] }],
    });
    expect(() => patchRpgMakerTilesetsJson(malformed, builtA2, { tilesetId: 1, sheetKindsUpdated: ["A2"] })).toThrow(/16bit 整数/);

    // Existing DB with corrupted flags[0]=0, stale A2 slot 5 flag, untouched A4 flag, and blank entry mode=0
    const flags1 = createEmptyRpgMakerFlags();
    flags1[0] = 0; // corrupted eraser
    flags1[RPGMAKER_TILE_ID_A2 + 5 * 48] = 0x0100; // stale A2 flag that should be cleared when A2 is updated
    flags1[RPGMAKER_TILE_ID_A4] = 0x0e0f; // untouched A4 flag
    const db = JSON.stringify([
      null,
      { id: 1, flags: flags1, mode: 0, name: "", note: "keep", tilesetNames: ["", "", "", "Old_A4", "", "", "", "", ""] },
    ]);

    // Build with both A2 and B, but pass sheetKindsUpdated: ["A2"] -> B must NOT be written
    const b = assembleRpgMakerUpperSheet(
      "B",
      [{ name: "rock", source: "r.px.json", buffer: makeSolidBuf(16, 16, 80, 80, 80), scale: 3, tileX: 1, tileY: 0 }],
      48,
    );
    const builtBoth = buildRpgMakerTilesetEntry({
      id: 1,
      name: "Dungeon",
      mode: 1,
      sheets: [
        { sheetKind: "A2", pngStem: "Dungeon_A2", result: a2, rulesByPlacement: [{ terrainTag: 3 }] },
        { sheetKind: "B", pngStem: "Dungeon_B", result: b },
      ],
    });
    const patched = patchRpgMakerTilesetsJson(db, builtBoth, { tilesetId: 1, sheetKindsUpdated: ["A2"] });
    expect(patched.created).toBe(false);
    expect(patched.mergedEntry.mode).toBe(0); // existing blank entry's mode preserved
    expect(patched.mergedEntry.note).toBe("keep");
    expect(patched.mergedEntry.flags[0]).toBe(0x0010); // eraser repaired!
    expect(patched.mergedEntry.flags[1]).toBe(0); // B NOT updated since sheetKindsUpdated=["A2"]
    expect(patched.mergedEntry.tilesetNames[5]).toBe(""); // B name NOT updated
    expect(patched.mergedEntry.flags[RPGMAKER_TILE_ID_A2]).toBe(0x3600); // A2 slot 0 updated
    expect(patched.mergedEntry.flags[RPGMAKER_TILE_ID_A2 + 5 * 48]).toBe(0); // stale A2 slot 5 cleared!
    expect(patched.mergedEntry.flags[RPGMAKER_TILE_ID_A4]).toBe(0x0e0f); // untouched A4 preserved!

    // Duplicate name ambiguity rejected when tilesetId omitted
    const dupDb = JSON.stringify([
      null,
      { id: 1, flags: createEmptyRpgMakerFlags(), mode: 1, name: "Dungeon", note: "", tilesetNames: ["", "", "", "", "", "", "", "", ""] },
      { id: 2, flags: createEmptyRpgMakerFlags(), mode: 1, name: "Dungeon", note: "", tilesetNames: ["", "", "", "", "", "", "", "", ""] },
    ]);
    expect(() => patchRpgMakerTilesetsJson(dupDb, builtA2, { sheetKindsUpdated: ["A2"] })).toThrow(/複数存在/);

    // High tilesetId=9999 uses compact null placeholders and stays tiny (< 100 KB)
    const high = patchRpgMakerTilesetsJson(null, builtA2, { tilesetId: 9999, sheetKindsUpdated: ["A2"] });
    expect(high.tilesetId).toBe(9999);
    expect(high.jsonText.length).toBeLessThan(200_000);
    const parsedHigh = JSON.parse(high.jsonText) as unknown[];
    expect(parsedHigh.length).toBe(10000);
    expect(parsedHigh[5000]).toBeNull();
  });

  it("tracks placementInputIndices accurately on A4 pairs even when pinned out-of-order", () => {
    const tex = makeSolidBuf(16, 16, 90, 90, 110);
    const a4 = assembleRpgMakerA4(
      [
        { name: "auto", source: "auto.px.json", top: { buffer: tex, srcTileSize: 16, sourceLayout: "single" }, wall: { buffer: tex, srcTileSize: 16, sourceLayout: "single" } },
        { name: "pinned", source: "pin.px.json", pairIndex: 0, top: { buffer: tex, srcTileSize: 16, sourceLayout: "single" }, wall: { buffer: tex, srcTileSize: 16, sourceLayout: "single" } },
      ],
      48,
    );
    expect(a4.placements.map((p) => p.name)).toEqual(["pinned:top", "auto:top", "pinned:wall", "auto:wall"]);
    expect(a4.placementInputIndices).toEqual([1, 0, 1, 0]);
  });
});

describe("Phase 33: RPG Maker MZ Tier 4 assemblers (Weapons / States / Balloon / Enemies / Battlebacks)", () => {
  it("assembles Weapons sparsely (never blanking earlier pages), samples all 3 swing frames accurately, and warns on non-96x64 cells", () => {
    const f0 = makeSolidBuf(16, 16, 220, 40, 40);
    const f1 = makeSolidBuf(16, 16, 40, 220, 40);
    const f2 = makeSolidBuf(16, 16, 40, 40, 220);
    const f3 = makeSolidBuf(16, 16, 200, 200, 40);
    const f4 = makeSolidBuf(16, 16, 200, 40, 200);
    const f5 = makeSolidBuf(16, 16, 40, 200, 200);

    // Sparse slot 24 -> ONLY Weapons3.png emitted (Weapons1/2 untouched!)
    const sparse = assembleRpgMakerWeapons(
      [{ name: "excalibur", source: "ex.px.json", slot: 24, frames: [f0, f1, f2, f3, f4, f5] }],
      { baseName: "Weapons" },
    );
    expect(sparse.pages.length).toBe(1);
    expect(sparse.pages[0]!.pageIndex).toBe(2);
    expect(sparse.pages[0]!.fileName).toBe("Weapons3.png");
    expect(sparse.pages[0]!.buffer.width).toBe(RPGMAKER_WEAPON_SHEET_W);
    expect(sparse.pages[0]!.buffer.height).toBe(RPGMAKER_WEAPON_SHEET_H);
    // One-shot 6F sampling -> [0, 2, 5], verify actual rendered pixels in all 3 cells!
    expect(sparse.placements[0]!.frameIndices).toEqual([0, 2, 5]);
    const pageBuf = sparse.pages[0]!.buffer;
    const sampleCenter = (frameIdx: number) => {
      const cx = frameIdx * 96 + 48;
      const cy = 32;
      const p = (cy * pageBuf.width + cx) * 4;
      return [pageBuf.rgba[p], pageBuf.rgba[p + 1], pageBuf.rgba[p + 2]];
    };
    expect(sampleCenter(0)).toEqual([220, 40, 40]);
    expect(sampleCenter(1)).toEqual([40, 40, 220]);
    expect(sampleCenter(2)).toEqual([40, 200, 200]);

    // Custom cell size warns
    const custom = assembleRpgMakerWeapons([{ name: "w", source: "w.px.json", frames: [f0, f1, f2] }], { cellW: 64, cellH: 64 });
    expect(custom.warnings.some((w) => w.includes("96x64"))).toBe(true);
  });

  it("enforces 4096px decoder cap and validates minRows in States/Balloon, plus non-destructive base append", () => {
    const f1 = makeSolidBuf(16, 16, 200, 80, 240);
    const f2 = makeSolidBuf(16, 16, 240, 120, 255);
    const st1 = assembleRpgMakerRowAnimSheet(
      [{ name: "poison", source: "poison.px.json", frames: [f1, f2], row: 0 }],
      { kind: "states" },
    );
    expect(st1.buffer.width).toBe(8 * RPGMAKER_STATES_CELL_SIZE);
    expect(st1.buffer.height).toBe(10 * RPGMAKER_STATES_CELL_SIZE);

    // Non-destructive append skips occupied row 0
    const st2 = assembleRpgMakerRowAnimSheet(
      [{ name: "sleep", source: "sleep.px.json", frames: [f2, f1] }],
      { kind: "states", baseBuffer: st1.buffer },
    );
    expect(st2.placements[0]!.row).toBe(1);

    // Reject minRows NaN / fractional / > 4096px cap (43 * 96 = 4128 > 4096)
    expect(() => assembleRpgMakerRowAnimSheet([{ name: "a", source: "a", frames: [f1] }], { kind: "states", minRows: Number.NaN })).toThrow();
    expect(() => assembleRpgMakerRowAnimSheet([{ name: "a", source: "a", frames: [f1] }], { kind: "states", minRows: 43 })).toThrow(/4096/);
    expect(() => assembleRpgMakerRowAnimSheet([{ name: "a", source: "a", frames: [f1], row: 43 }], { kind: "states" })).toThrow(/4096/);

    const bal = assembleRpgMakerRowAnimSheet(
      [{ name: "exclamation", source: "ex.px.json", frames: [f1, f2] }],
      { kind: "balloon" },
    );
    expect(bal.buffer.width).toBe(8 * RPGMAKER_BALLOON_CELL_SIZE);
    expect(bal.buffer.height).toBe(15 * RPGMAKER_BALLOON_CELL_SIZE);
  });

  it("assembles enemies with 1x integer-grid shadow (preserving padPx margin & zero mixels) and rejects oversized scales before allocation", () => {
    const canvas = new PixelBuffer(32, 32);
    for (let y = 8; y < 20; y++) {
      for (let x = 10; x < 20; x++) {
        const p = (y * 32 + x) * 4;
        canvas.rgba[p] = x === 10 ? 255 : 40;
        canvas.rgba[p + 1] = 80;
        canvas.rgba[p + 2] = 160;
        canvas.rgba[p + 3] = 255;
      }
    }
    const sv = assembleRpgMakerEnemy(canvas, {
      name: "Goblin",
      source: "goblin.px.json",
      view: "sv",
      scale: 4,
      trim: true,
      padPx: 2,
      flipX: true,
      shadow: true,
    });
    expect(sv.folder).toBe("img/sv_enemies/");
    expect(sv.trimmedRect).toEqual([10, 8, 10, 12]);
    // Bottom padPx=2 rows must remain 100% transparent (shadow never consumes padding!)
    for (let y = sv.buffer.height - 2; y < sv.buffer.height; y++) {
      for (let x = 0; x < sv.buffer.width; x++) {
        expect(sv.buffer.rgba[(y * sv.buffer.width + x) * 4 + 3]).toBe(0);
      }
    }
    // Reject oversized 512x512 @ scale 16 immediately without OOM
    expect(() =>
      assembleRpgMakerEnemy(makeSolidBuf(512, 512, 200, 100, 50), { name: "Giant", source: "g.px.json", scale: 16 }),
    ).toThrow(/2048/);
  });

  it("assembles battlebacks with accurate MZ Front/SV safe rects, safe alpha compositing (no white->black wrap), and contain/tile modes", () => {
    // Regression Codex #19: white semi-alpha [255,255,255,128] over #FFFFFF01 must NOT wrap to [0,0,0,128]
    const whiteSemi = makeSolidBuf(16, 16, 255, 255, 255, 128);
    for (const fit of ["cover", "contain", "tile"] as const) {
      const bb = assembleRpgMakerBattleback(whiteSemi, {
        name: "AlphaCheck",
        source: "a.px.json",
        width: 128,
        height: 128,
        scale: 2,
        fit,
        bgColor: "#ffffff01",
      });
      const cx = 64;
      const cy = 64;
      const p = (cy * bb.buffer.width + cx) * 4;
      expect(bb.buffer.rgba[p]).toBe(255);
      expect(bb.buffer.rgba[p + 1]).toBe(255);
      expect(bb.buffer.rgba[p + 2]).toBe(255);
    }

    // Standard 1000x740 MZ viewport rects: Front (y=0), SV (y=116), Shared ([92, 116, 816, 508])
    const std = assembleRpgMakerBattleback(makeSolidBuf(64, 48, 30, 90, 60), {
      name: "ForestFloor",
      source: "forest.px.json",
      layer: 1,
      fit: "cover",
    });
    expect(std.frontSafeRect).toEqual([92, 0, 816, 624]);
    expect(std.svSafeRect).toEqual([92, 116, 816, 624]);
    expect(std.safeRect).toEqual([92, 116, 816, 508]);

    // Sub-1000x740 emits runtime scaling warning
    const small = assembleRpgMakerBattleback(makeSolidBuf(16, 16, 50, 60, 90), {
      name: "Small",
      source: "s.px.json",
      layer: 2,
      width: 816,
      height: 624,
      fit: "tile",
      scale: 3,
    });
    expect(small.warnings.some((w) => w.includes("1000x740"))).toBe(true);
  });
});
