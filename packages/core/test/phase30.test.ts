import { describe, expect, it } from "vitest";
import {
  AUTOTILE_16_MASKS,
  AUTOTILE_47_MASKS,
  AUTOTILE_WALL_STYLES,
  PixelBuffer,
  RPGMAKER_A1_SLOTS,
  RPGMAKER_FLOOR_TABLE,
  RPGMAKER_WALL_TABLE,
  RPGMAKER_WATERFALL_TABLE,
  assembleRpgMakerA1,
  assembleRpgMakerA2,
  assembleRpgMakerA3,
  assembleRpgMakerA4,
  assembleRpgMakerA5,
  assembleRpgMakerUpperSheet,
  compileGraphText,
  convertFramesToRpgWaterfallBlock,
  convertToRpgFloorBlock,
  convertToRpgWallBlock,
  renderGraph,
  renderRpgFloorTile,
  resolveRpgMakerScale,
  rpgFloorShapeFromMask,
  rpgWallShapeFromMask,
  rpgWaterfallShapeFromMask,
  scalePixelBufferNearest,
  simulateRpgFloorAutotileMap,
  simulateRpgWallAutotileMap,
  simulateRpgWaterfallMap,
  type HalfTileCoord,
} from "../src/index";

const BIT_N = 1;
const BIT_NE = 2;
const BIT_E = 4;
const BIT_SE = 8;
const BIT_S = 16;
const BIT_SW = 32;
const BIT_W = 64;
const BIT_NW = 128;

function makeSolidBuffer(w: number, h: number, rgba: readonly [number, number, number, number]): PixelBuffer {
  const b = new PixelBuffer(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      b.setPixel(x, y, rgba, 0, 128, 1, false);
    }
  }
  return b;
}

/** 16 種すべてのハーフタイル象限に一意な識別色パターンを塗った合成 blob47（192×64, tileSize=16）を構築する。 */
function makeSyntheticBlob47(): PixelBuffer {
  const tileSize = 16;
  const half = 8;
  const buf = new PixelBuffer(12 * tileSize, 4 * tileSize);

  const paintQuad = (
    tx: number,
    ty: number,
    ox: number,
    oy: number,
    quadId: number,
  ): void => {
    for (let ly = 0; ly < half; ly++) {
      for (let lx = 0; lx < half; lx++) {
        // 象限 ID と局所座標 (lx, ly) の両方を色へエンコードし、象限入れ替えや反転を 1px 単位で検知可能にする
        const r = (quadId * 13 + 20) & 255;
        const g = (lx * 28 + 16) & 255;
        const b = (ly * 28 + 16) & 255;
        buf.setPixel(tx + ox + lx, ty + oy + ly, [r, g, b, 255], 0, 128, 1, false);
      }
    }
  };

  for (let i = 0; i < AUTOTILE_47_MASKS.length; i++) {
    const m = AUTOTILE_47_MASKS[i]!;
    const tx = (i % 12) * tileSize;
    const ty = Math.floor(i / 12) * tileSize;
    const n = (m & BIT_N) !== 0;
    const e = (m & BIT_E) !== 0;
    const s = (m & BIT_S) !== 0;
    const w = (m & BIT_W) !== 0;
    const nw = n && w && (m & BIT_NW) !== 0;
    const ne = n && e && (m & BIT_NE) !== 0;
    const se = s && e && (m & BIT_SE) !== 0;
    const sw = s && w && (m & BIT_SW) !== 0;

    // 4 象限それぞれのクラス ID（0..19 の一意な識別子）
    const tlId = !w && !n ? 1 : !w ? 2 : !n ? 3 : nw ? 4 : 5;
    const trId = !e && !n ? 6 : !e ? 7 : !n ? 8 : ne ? 9 : 10;
    const blId = !w && !s ? 11 : !w ? 12 : !s ? 13 : sw ? 14 : 15;
    const brId = !e && !s ? 16 : !e ? 17 : !s ? 18 : se ? 19 : 20;

    paintQuad(tx, ty, 0, 0, tlId);
    paintQuad(tx, ty, half, 0, trId);
    paintQuad(tx, ty, 0, half, blId);
    paintQuad(tx, ty, half, half, brId);
  }
  return buf;
}

describe("Phase 30 Core: RPG Maker MZ 48px Autotile Conversion, wall16 & Sheet Assemblers", () => {
  it("verifies RPGMAKER_FLOOR_TABLE & rpgFloorShapeFromMask across all 256 8-bit neighbor masks", () => {
    expect(RPGMAKER_FLOOR_TABLE.length).toBe(48);

    const expectedTL = (n: boolean, w: boolean, nw: boolean): HalfTileCoord => {
      if (!w && !n) return [0, 2];
      if (!w && n) return [0, 4];
      if (w && !n) return [2, 2];
      return nw ? [2, 4] : [2, 0];
    };
    const expectedTR = (n: boolean, e: boolean, ne: boolean): HalfTileCoord => {
      if (!e && !n) return [3, 2];
      if (!e && n) return [3, 4];
      if (e && !n) return [1, 2];
      return ne ? [1, 4] : [3, 0];
    };
    const expectedBL = (s: boolean, w: boolean, sw: boolean): HalfTileCoord => {
      if (!w && !s) return [0, 5];
      if (!w && s) return [0, 3];
      if (w && !s) return [2, 5];
      return sw ? [2, 3] : [2, 1];
    };
    const expectedBR = (s: boolean, e: boolean, se: boolean): HalfTileCoord => {
      if (!e && !s) return [3, 5];
      if (!e && s) return [3, 3];
      if (e && !s) return [1, 5];
      return se ? [1, 3] : [3, 1];
    };

    const seenShapes = new Set<number>();
    for (let mask = 0; mask < 256; mask++) {
      const n = (mask & BIT_N) !== 0;
      const e = (mask & BIT_E) !== 0;
      const s = (mask & BIT_S) !== 0;
      const w = (mask & BIT_W) !== 0;
      const nw = n && w && (mask & BIT_NW) !== 0;
      const ne = n && e && (mask & BIT_NE) !== 0;
      const se = s && e && (mask & BIT_SE) !== 0;
      const sw = s && w && (mask & BIT_SW) !== 0;

      const shape = rpgFloorShapeFromMask(mask);
      expect(shape).toBeGreaterThanOrEqual(0);
      expect(shape).toBeLessThanOrEqual(46);
      seenShapes.add(shape);

      const quad = RPGMAKER_FLOOR_TABLE[shape]!;
      expect(quad[0]).toEqual(expectedTL(n, w, nw));
      expect(quad[1]).toEqual(expectedTR(n, e, ne));
      expect(quad[2]).toEqual(expectedBL(s, w, sw));
      expect(quad[3]).toEqual(expectedBR(s, e, se));
    }
    expect(seenShapes.size).toBe(47);
  });

  it("verifies RPGMAKER_WALL_TABLE (16) and RPGMAKER_WATERFALL_TABLE (4) across all masks", () => {
    expect(RPGMAKER_WALL_TABLE.length).toBe(16);
    expect(RPGMAKER_WATERFALL_TABLE.length).toBe(4);

    const seenWall = new Set<number>();
    for (const m of AUTOTILE_16_MASKS) {
      const shape = rpgWallShapeFromMask(m);
      seenWall.add(shape);
      const quad = RPGMAKER_WALL_TABLE[shape]!;
      const n = (m & BIT_N) !== 0;
      const e = (m & BIT_E) !== 0;
      const s = (m & BIT_S) !== 0;
      const w = (m & BIT_W) !== 0;
      expect(quad[0]).toEqual(!w && !n ? [0, 0] : !w ? [0, 2] : !n ? [2, 0] : [2, 2]);
      expect(quad[1]).toEqual(!e && !n ? [3, 0] : !e ? [3, 2] : !n ? [1, 0] : [1, 2]);
      expect(quad[2]).toEqual(!w && !s ? [0, 3] : !w ? [0, 1] : !s ? [2, 3] : [2, 1]);
      expect(quad[3]).toEqual(!e && !s ? [3, 3] : !e ? [3, 1] : !s ? [1, 3] : [1, 1]);
    }
    expect(seenWall.size).toBe(16);

    expect(rpgWaterfallShapeFromMask(true, true)).toBe(0);
    expect(rpgWaterfallShapeFromMask(false, true)).toBe(1);
    expect(rpgWaterfallShapeFromMask(true, false)).toBe(2);
    expect(rpgWaterfallShapeFromMask(false, false)).toBe(3);
  });

  it("enforces exact integer scaling (no mixels), scale bounds, and metadata preservation", () => {
    expect(resolveRpgMakerScale(16, 48)).toEqual({ ok: true, scale: 3 });
    expect(resolveRpgMakerScale(24, 48)).toEqual({ ok: true, scale: 2 });
    expect(resolveRpgMakerScale(48, 48)).toEqual({ ok: true, scale: 1 });
    expect(resolveRpgMakerScale(16, 32)).toEqual({ ok: true, scale: 2 });

    const nonDiv = resolveRpgMakerScale(32, 48);
    expect(nonDiv.ok).toBe(false);
    if (!nonDiv.ok) expect(nonDiv.error).toContain("ミクセル");

    const odd = resolveRpgMakerScale(15, 48, true);
    expect(odd.ok).toBe(false);
    if (!odd.ok) expect(odd.error).toContain("奇数");

    // scalePixelBufferNearest が cellSize (src * scale) と normalOverride 等のメタデータを保持すること
    const src = new PixelBuffer(4, 4);
    src.cellSize = 2;
    src.setPixel(1, 2, [10, 20, 30, 255], 4, 200, 3, true);
    src.setNormalOverride(1, 2, 0.5, -0.25, 0.8);
    const srcIdx = 2 * 4 + 1;
    const scaled = scalePixelBufferNearest(src, 3);
    expect(scaled.width).toBe(12);
    expect(scaled.height).toBe(12);
    expect(scaled.cellSize).toBe(6);
    const idx = (2 * 3 + 1) * 12 + (1 * 3 + 2);
    expect(scaled.layerId[idx]).toBe(3);
    expect(scaled.heightMap[idx]).toBe(200);
    expect(scaled.rampId[idx]).toBe(4);
    expect(scaled.normalOverride).not.toBeNull();
    expect(scaled.normalOverride![idx * 4]).toBe(src.normalOverride![srcIdx * 4]);
    expect(scaled.normalOverride![idx * 4 + 1]).toBe(src.normalOverride![srcIdx * 4 + 1]);
    expect(scaled.normalOverride![idx * 4 + 2]).toBe(src.normalOverride![srcIdx * 4 + 2]);
    expect(scaled.normalOverride![idx * 4 + 3]).toBe(255);

    // 不正スケール（0 / 小数 / 17 超）の拒否
    expect(() => scalePixelBufferNearest(src, 0)).toThrow();
    expect(() => scalePixelBufferNearest(src, 1.5)).toThrow();
    expect(() => scalePixelBufferNearest(src, 17)).toThrow();
  });

  it("round-trips blob47 -> MZ 48px 2T×3T floor block with pixel-exact RGBA equality across all 47 shapes", () => {
    // 1. 合成 47 枚シートで全 47 形状の 1px 単位完全一致（RGBA 0-byte 差）を検証
    const synth = makeSyntheticBlob47();
    const synthConv = convertToRpgFloorBlock(synth, 16, 48, "blob47");
    expect(synthConv.warnings).toEqual([]);
    expect(synthConv.buffer.width).toBe(96);
    expect(synthConv.buffer.height).toBe(144);

    for (let i = 0; i < AUTOTILE_47_MASKS.length; i++) {
      const mask = AUTOTILE_47_MASKS[i]!;
      const tx = (i % 12) * 16;
      const ty = Math.floor(i / 12) * 16;
      const srcCell = new PixelBuffer(16, 16);
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const p = ((ty + y) * synth.width + (tx + x)) * 4;
          srcCell.setPixel(x, y, [synth.rgba[p]!, synth.rgba[p + 1]!, synth.rgba[p + 2]!, synth.rgba[p + 3]!], 0, 128, 1, false);
        }
      }
      const expected48 = scalePixelBufferNearest(srcCell, 3);
      const actual48 = new PixelBuffer(48, 48);
      renderRpgFloorTile(synthConv.buffer, 48, rpgFloorShapeFromMask(mask), actual48, 0, 0);
      expect(Buffer.compare(Buffer.from(actual48.rgba), Buffer.from(expected48.rgba))).toBe(0);
    }

    // 2. 実 pattern.autotile グラフでのゼロ継ぎ目確認
    const graphJson = JSON.stringify({
      version: 1,
      canvas: { size: [192, 64], frames: 1, fps: 8 },
      palette: {
        ink: "#181425",
        dirt: "ramp(#8a5a3c, 4)",
        grass: "ramp(#55a846, 4)",
      },
      nodes: {
        tiles: {
          type: "pattern.autotile",
          layout: "blob47",
          tileSize: 16,
          fillRamp: "@dirt",
          edgeRamp: "@grass",
          outlineColor: "@ink",
          seed: 7,
        },
        shaded: { type: "pixel.shade", in: "tiles", strength: 1.1 },
        out: { type: "output.sheet", in: "shaded" },
      },
    });
    const compiled = compileGraphText(graphJson);
    expect(compiled.graph).not.toBeNull();
    const rendered = renderGraph(compiled.graph!);
    const conv = convertToRpgFloorBlock(rendered.frames[0]!, 16, 48, "blob47");
    expect(conv.warnings).toEqual([]);
    const sim = simulateRpgFloorAutotileMap(conv.buffer, 48);
    expect(sim.buffer.width).toBe(7 * 48);
    expect(sim.buffer.height).toBe(5 * 48);
    expect(sim.seamIssues).toBe(0);

    // 非正方形 single 拒否 & cliffHeight + borderPx > tileSize/2 警告
    expect(() => convertToRpgFloorBlock(makeSolidBuffer(32, 16, [80, 120, 60, 255]), 16, 48, "single")).toThrow("正方形");
    const warnConv = convertToRpgFloorBlock(makeSolidBuffer(16, 16, [80, 120, 60, 255]), 16, 48, "single", {
      cliffHeight: 6,
      borderPx: 3,
    });
    expect(warnConv.warnings.length).toBeGreaterThan(0);
    expect(warnConv.warnings[0]).toContain("cliffHeight");
  });

  it("renders pattern.autotile wall16 in all 4 styles & multiple tileSizes (8/16/24/48) with periodic brick continuity", () => {
    for (const style of AUTOTILE_WALL_STYLES) {
      const graphJson = JSON.stringify({
        version: 1,
        canvas: { size: [64, 64], frames: 1, fps: 8 },
        palette: {
          ink: "#181425",
          wall: "ramp(#6b6e82, 4)",
          trim: "ramp(#8c92a8, 4)",
        },
        nodes: {
          w: {
            type: "pattern.autotile",
            layout: "wall16",
            wallStyle: style,
            tileSize: 16,
            fillRamp: "@wall",
            edgeRamp: "@trim",
            outlineColor: "@ink",
            seed: 5,
          },
          s: { type: "pixel.shade", in: "w", strength: 1.0 },
          out: { type: "output.sheet", in: "s" },
        },
      });
      const cA = compileGraphText(graphJson);
      const cB = compileGraphText(graphJson);
      expect(cA.graph).not.toBeNull();
      const rA = renderGraph(cA.graph!);
      const rB = renderGraph(cB.graph!);
      expect(Buffer.compare(Buffer.from(rA.frames[0]!.rgba), Buffer.from(rB.frames[0]!.rgba))).toBe(0);

      const conv = convertToRpgWallBlock(rA.frames[0]!, 16, 48, "wall16");
      expect(conv.buffer.width).toBe(96);
      expect(conv.buffer.height).toBe(96);
      const sim = simulateRpgWallAutotileMap(conv.buffer, 48);
      expect(sim.seamIssues).toBe(0);
    }

    // tileSize = 8 / 24 / 48 でも 8px コーニス溢れや目地崩れなく変換・シミュレートできること
    for (const ts of [8, 24, 48] as const) {
      const g = JSON.stringify({
        version: 1,
        canvas: { size: [ts * 4, ts * 4], frames: 1, fps: 8 },
        palette: { ink: "#181425", wall: "ramp(#6b6e82, 4)", trim: "ramp(#8c92a8, 4)" },
        nodes: {
          w: {
            type: "pattern.autotile",
            layout: "wall16",
            wallStyle: "brick",
            tileSize: ts,
            borderPx: 2,
            topLipPx: 4,
            fillRamp: "@wall",
            edgeRamp: "@trim",
            outlineColor: "@ink",
            seed: 3,
          },
          out: { type: "output.sheet", in: "w" },
        },
      });
      const c = compileGraphText(g);
      expect(c.graph).not.toBeNull();
      const r = renderGraph(c.graph!);
      const conv = convertToRpgWallBlock(r.frames[0]!, ts, 48, "wall16");
      expect(conv.buffer.width).toBe(96);
      expect(conv.buffer.height).toBe(96);
      const sim = simulateRpgWallAutotileMap(conv.buffer, 48);
      expect(sim.seamIssues).toBe(0);
    }

    // brick の水平周期ラップ検証: mask=15（全方向接続セル: row=3, col=3）の半段シフト行で
    // 左端 (lx=0) と右端 (lx=15) が同一レンガに属し、高さ・色が途切れず連続していること
    const brickGraph = JSON.stringify({
      version: 1,
      canvas: { size: [64, 64], frames: 1, fps: 8 },
      palette: { ink: "#181425", wall: "ramp(#6b6e82, 4)", trim: "ramp(#8c92a8, 4)" },
      nodes: {
        w: {
          type: "pattern.autotile",
          layout: "wall16",
          wallStyle: "brick",
          tileSize: 16,
          fillRamp: "@wall",
          edgeRamp: "@trim",
          outlineColor: "@ink",
          seed: 7,
        },
        out: { type: "output.sheet", in: "w" },
      },
    });
    const bc = compileGraphText(brickGraph);
    const br = renderGraph(bc.graph!);
    const buf = br.frames[0]!;
    // AUTOTILE_16_MASKS で全方向接続セル（mask=255）の位置を取得
    const fullIdx = AUTOTILE_16_MASKS.indexOf(255);
    expect(fullIdx).toBeGreaterThanOrEqual(0);
    const fx = (fullIdx % 4) * 16;
    const fy = Math.floor(fullIdx / 4) * 16;
    // courseH = 4 -> row 1 (y = 5, 6, 7) は半段シフトされ lx=0 と lx=15 が同じ跨ぎレンガ内（layerId=3 かつ高さ差 <= 4）
    const pLeft = (fy + 6) * buf.width + fx;
    const pRight = (fy + 6) * buf.width + (fx + 15);
    expect(buf.layerId[pLeft]).toBe(3);
    expect(buf.layerId[pRight]).toBe(3);
    expect(Math.abs(buf.heightMap[pLeft]! - buf.heightMap[pRight]!)).toBeLessThanOrEqual(4);
  });

  it("verifies A1 3-frame water/waterfall contents, A3 wall/roof routing, two-pass explicit slots, and strict A5/upper validation", () => {
    // A1 の 16 スロットが 16x12 = 192 タイルを重複ゼロ・隙間ゼロで完全被覆すること
    const grid = new Uint8Array(16 * 12);
    for (const slot of RPGMAKER_A1_SLOTS) {
      for (let y = slot.tileY; y < slot.tileY + slot.tileH; y++) {
        for (let x = slot.tileX; x < slot.tileX + slot.tileW; x++) {
          expect(grid[y * 16 + x]).toBe(0);
          grid[y * 16 + x] = 1;
        }
      }
    }
    expect(grid.every((v) => v === 1)).toBe(true);

    const water16 = [
      makeSolidBuffer(16, 16, [40, 110, 210, 255]),
      makeSolidBuffer(16, 16, [52, 126, 224, 255]),
      makeSolidBuffer(16, 16, [64, 142, 236, 255]),
    ];
    const fall16 = [
      makeSolidBuffer(16, 16, [90, 180, 240, 255]),
      makeSolidBuffer(16, 16, [110, 200, 250, 255]),
      makeSolidBuffer(16, 16, [130, 220, 255, 255]),
    ];
    const a1 = assembleRpgMakerA1(
      [
        { name: "ocean", source: "ocean.px.json", role: "water", frames: water16, srcTileSize: 16, sourceLayout: "single" },
        { name: "lily", source: "lily.px.json", role: "shore", frames: [water16[0]!], srcTileSize: 16, sourceLayout: "single" },
        { name: "falls", source: "falls.px.json", role: "waterfall", frames: fall16, srcTileSize: 16, sourceLayout: "single" },
      ],
      48,
    );
    expect(a1.buffer.width).toBe(768);
    expect(a1.buffer.height).toBe(576);
    expect(a1.placements.map((p) => p.slotIndex)).toEqual([0, 2, 5]);

    // A1 水アニメ 3 フレームが x = 0, 2T(96), 4T(192) に別色として配置されていること
    const pxAt = (buf: PixelBuffer, x: number, y: number): [number, number, number] => {
      const p = (y * buf.width + x) * 4;
      return [buf.rgba[p]!, buf.rgba[p + 1]!, buf.rgba[p + 2]!];
    };
    expect(pxAt(a1.buffer, 24, 24)).toEqual([40, 110, 210]);
    expect(pxAt(a1.buffer, 96 + 24, 24)).toEqual([52, 126, 224]);
    expect(pxAt(a1.buffer, 192 + 24, 24)).toEqual([64, 142, 236]);

    // A1 滝アニメ 3 フレームが slot 5 (tileX=14 -> px=672, tileY=0 -> py=0, 48, 96) に縦並びで配置されていること
    expect(pxAt(a1.buffer, 14 * 48 + 24, 24)).toEqual([90, 180, 240]);
    expect(pxAt(a1.buffer, 14 * 48 + 24, 48 + 24)).toEqual([110, 200, 250]);
    expect(pxAt(a1.buffer, 14 * 48 + 24, 96 + 24)).toEqual([130, 220, 255]);

    // frames 空配列は shore でもエラー
    expect(() =>
      assembleRpgMakerA1(
        [{ name: "empty", source: "e.px.json", role: "shore", frames: [], srcTileSize: 16, sourceLayout: "single" }],
        48,
      ),
    ).toThrow("フレームが空");

    // 2 パス配置: 自動スロットより後に明示 slot: 0 が来ても衝突せず、pinned=0 / auto=1 へ配置されること
    const a2TwoPass = assembleRpgMakerA2(
      [
        { name: "auto", source: "a.px.json", buffer: water16[0]!, srcTileSize: 16, sourceLayout: "single" },
        { name: "pinned", source: "p.px.json", slot: 0, buffer: water16[1]!, srcTileSize: 16, sourceLayout: "single" },
      ],
      48,
    );
    expect(a2TwoPass.placements.find((p) => p.name === "pinned")!.slotIndex).toBe(0);
    expect(a2TwoPass.placements.find((p) => p.name === "auto")!.slotIndex).toBe(1);

    // A3: wall16 は自動で壁行（奇数行: slot 8）へ、single は屋根行（偶数行: slot 0）へ配置されること
    const wall64 = makeSolidBuffer(64, 64, [100, 100, 120, 255]);
    const a3 = assembleRpgMakerA3(
      [
        { name: "wallA", source: "w.px.json", buffer: wall64, srcTileSize: 16, sourceLayout: "wall16" },
        { name: "roofA", source: "r.px.json", buffer: water16[0]!, srcTileSize: 16, sourceLayout: "single" },
      ],
      48,
    );
    expect(a3.buffer.width).toBe(768);
    expect(a3.buffer.height).toBe(384);
    const pRoof = a3.placements.find((p) => p.name === "roofA")!;
    const pWall = a3.placements.find((p) => p.name === "wallA")!;
    expect(pRoof.slotIndex).toBe(0);
    expect(pRoof.role).toBe("roof");
    expect(pWall.slotIndex).toBe(8);
    expect(pWall.role).toBe("wall");

    // A4 ペア 2 パス配置
    const a4 = assembleRpgMakerA4(
      [
        {
          name: "autoPair",
          source: "a.px.json",
          top: { buffer: water16[0]!, srcTileSize: 16, sourceLayout: "single" },
          wall: { buffer: water16[1]!, srcTileSize: 16, sourceLayout: "single" },
        },
        {
          name: "pinPair",
          source: "p.px.json",
          pairIndex: 0,
          top: { buffer: water16[2]!, srcTileSize: 16, sourceLayout: "single" },
          wall: { buffer: fall16[0]!, srcTileSize: 16, sourceLayout: "single" },
        },
      ],
      48,
    );
    expect(a4.buffer.width).toBe(768);
    expect(a4.buffer.height).toBe(720);
    expect(a4.placements.find((p) => p.name === "pinPair:top")!.tileX).toBe(0);
    expect(a4.placements.find((p) => p.name === "autoPair:top")!.tileX).toBe(2);

    // A5: 過小スケール（16x16 に scale=1 で 48px セルに隙間発生）と過大スケール (scale=100) を拒否すること
    const a5 = assembleRpgMakerA5([{ name: "stone", source: "stone.px.json", buffer: water16[0]! }], 48);
    expect(a5.buffer.width).toBe(384);
    expect(a5.buffer.height).toBe(768);
    expect(() =>
      assembleRpgMakerA5([{ name: "tiny", source: "t.px.json", buffer: water16[0]!, scale: 1 }], 48),
    ).toThrow("透過隙間");
    expect(() =>
      assembleRpgMakerA5([{ name: "huge", source: "h.px.json", buffer: water16[0]!, scale: 100 }], 48),
    ).toThrow("1〜16");
  });

  it("detects blank buffers, 2px transparent-margin gaps, A4 ceiling holes, and damaged waterfalls in seam checkers", () => {
    // 1. 完全透明（ブランク）ブロックは seamIssues > 0
    const blankFloor = new PixelBuffer(96, 144);
    expect(simulateRpgFloorAutotileMap(blankFloor, 48).seamIssues).toBeGreaterThan(0);

    const blankWall = new PixelBuffer(96, 96);
    expect(simulateRpgWallAutotileMap(blankWall, 48).seamIssues).toBeGreaterThan(0);

    // 2. 両辺に 2px 透過余白のあるタイル（両側透明の隙間になるケース）を検知すること
    const gapped16 = new PixelBuffer(16, 16);
    for (let y = 2; y < 14; y++) {
      for (let x = 2; x < 14; x++) {
        gapped16.setPixel(x, y, [120, 180, 90, 255], 0, 128, 1, false);
      }
    }
    const gappedFloor = convertToRpgFloorBlock(gapped16, 16, 48, "single");
    expect(simulateRpgFloorAutotileMap(gappedFloor.buffer, 48).seamIssues).toBeGreaterThan(0);

    // 3. A4 壁は健康でも天面が透明なら seamIssues > 0 になること
    const solidWall = convertToRpgWallBlock(makeSolidBuffer(16, 16, [90, 90, 110, 255]), 16, 48, "single").buffer;
    expect(simulateRpgWallAutotileMap(solidWall, 48).seamIssues).toBe(0);
    expect(simulateRpgWallAutotileMap(solidWall, 48, 0, 0, blankFloor, 0, 0).seamIssues).toBeGreaterThan(0);

    // 4. 滝シミュレータ: 全 3 フレーム完全不透明なら seamIssues=0、2 フレーム目が空・余白ありなら seamIssues > 0
    const wfGood = convertFramesToRpgWaterfallBlock(
      [
        makeSolidBuffer(16, 16, [60, 140, 230, 255]),
        makeSolidBuffer(16, 16, [70, 150, 240, 255]),
        makeSolidBuffer(16, 16, [80, 160, 250, 255]),
      ],
      16,
      48,
    );
    expect(simulateRpgWaterfallMap(wfGood.buffer, 48).seamIssues).toBe(0);

    const wfBrokenFrame = convertFramesToRpgWaterfallBlock(
      [
        makeSolidBuffer(16, 16, [60, 140, 230, 255]),
        new PixelBuffer(16, 16), // 2 フレーム目が空
        makeSolidBuffer(16, 16, [80, 160, 250, 255]),
      ],
      16,
      48,
    );
    expect(simulateRpgWaterfallMap(wfBrokenFrame.buffer, 48).seamIssues).toBeGreaterThan(0);

    const wfGapped = convertFramesToRpgWaterfallBlock([gapped16, gapped16, gapped16], 16, 48);
    expect(simulateRpgWaterfallMap(wfGapped.buffer, 48).seamIssues).toBeGreaterThan(0);
  });

  it("enforces Sheet B (0,0) reservation, page boundary, integer coords, and warns on mixed implicit scales", () => {
    const tile16 = makeSolidBuffer(16, 16, [220, 60, 80, 255]);
    const tile24 = makeSolidBuffer(24, 24, [80, 160, 220, 255]);
    const bigProp = makeSolidBuffer(96, 48, [60, 180, 90, 255]); // 2x1 tiles at 48px

    const bSheet = assembleRpgMakerUpperSheet(
      "B",
      [
        { name: "t1", source: "t1.px.json", buffer: tile16 },
        { name: "t2", source: "t2.px.json", buffer: tile16 },
        { name: "t3", source: "t3.px.json", buffer: tile16 },
        { name: "t4", source: "t4.px.json", buffer: tile16 },
        { name: "t5", source: "t5.px.json", buffer: tile16 },
        { name: "t6", source: "t6.px.json", buffer: tile16 },
        { name: "house", source: "house.px.json", buffer: bigProp, scale: 1 },
      ],
      48,
    );
    expect(bSheet.buffer.width).toBe(768);
    expect(bSheet.buffer.height).toBe(768);

    // (0, 0) タイル 48×48 が完全に透明であること
    let originOpaque = 0;
    for (let y = 0; y < 48; y++) {
      for (let x = 0; x < 48; x++) {
        if (bSheet.buffer.rgba[(y * bSheet.buffer.width + x) * 4 + 3]! > 0) originOpaque++;
      }
    }
    expect(originOpaque).toBe(0);
    expect(bSheet.placements[0]!.tileX).toBe(1);
    expect(bSheet.placements[0]!.tileY).toBe(0);

    const house = bSheet.placements.find((p) => p.name === "house")!;
    expect(house.tileX).toBe(0);
    expect(house.tileY).toBe(1);
    expect(house.page).toBe("left");

    expect(() =>
      assembleRpgMakerUpperSheet("B", [{ name: "bad", source: "b.px.json", buffer: tile16, tileX: 0, tileY: 0 }], 48),
    ).toThrow("(0, 0)");

    expect(() =>
      assembleRpgMakerUpperSheet("B", [{ name: "straddle", source: "s.px.json", buffer: bigProp, scale: 1, tileX: 7, tileY: 0 }], 48),
    ).toThrow("境界");

    // NaN / 小数タイル座標や過大スケールの拒否
    expect(() =>
      assembleRpgMakerUpperSheet("C", [{ name: "nan", source: "n.px.json", buffer: tile16, tileX: Number.NaN, tileY: 0 }], 48),
    ).toThrow("整数");
    expect(() =>
      assembleRpgMakerUpperSheet("C", [{ name: "frac", source: "f.px.json", buffer: tile16, tileX: 1.5, tileY: 0 }], 48),
    ).toThrow("整数");
    expect(() =>
      assembleRpgMakerUpperSheet("C", [{ name: "huge", source: "h.px.json", buffer: tile16, scale: 99 }], 48),
    ).toThrow("1〜16");

    // 暗黙スケール混在（16px->3x と 24px->2x）で texel 密度混在警告が出ること
    const mixed = assembleRpgMakerUpperSheet(
      "C",
      [
        { name: "s16", source: "a.px.json", buffer: tile16 },
        { name: "s24", source: "b.px.json", buffer: tile24 },
      ],
      48,
    );
    expect(mixed.placements[0]!.tileX).toBe(0);
    expect(mixed.warnings.some((w) => w.includes("倍率"))).toBe(true);
  });
});
