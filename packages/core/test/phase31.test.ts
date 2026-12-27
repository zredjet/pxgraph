import { describe, expect, it } from "vitest";
import {
  PixelBuffer,
  RPGMAKER_CHAR8_COLS,
  RPGMAKER_CHAR8_MAX_SLOTS,
  RPGMAKER_CHAR8_ROWS,
  RPGMAKER_FACE_DEFAULT_SIZE,
  RPGMAKER_ICON_COLS,
  assembleRpgMakerCharacterSheet8,
  assembleRpgMakerFaces,
  assembleRpgMakerIconSet,
  parseRpgMakerHexColor,
  pickRpgMakerThreeSteps,
  resolveRpgMakerChar8FileName,
  validateRpgMakerFileStem,
} from "../src/index";

function makeSolid(w: number, h: number, rgba: readonly [number, number, number, number]): PixelBuffer {
  const buf = new PixelBuffer(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      buf.setPixel(x, y, rgba, 0, 128, 1, false);
    }
  }
  return buf;
}

/** 左半分と右半分で色が異なる非対称フレームを生成する（水平反転検証用）。 */
function makeAsymmetric(
  w: number,
  h: number,
  leftRgba: readonly [number, number, number, number],
  rightRgba: readonly [number, number, number, number],
): PixelBuffer {
  const buf = new PixelBuffer(w, h);
  const mid = Math.floor(w / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      buf.setPixel(x, y, x < mid ? leftRgba : rightRgba, 0, 128, 1, false);
    }
  }
  return buf;
}

function getPx(buf: PixelBuffer, x: number, y: number): [number, number, number, number] {
  const p = (y * buf.width + x) * 4;
  return [buf.rgba[p]!, buf.rgba[p + 1]!, buf.rgba[p + 2]!, buf.rgba[p + 3]!];
}

describe("Phase 31 Core: RPG Maker MZ Tier 2 (8-Char Sheet, ! Object, IconSet, Faces)", () => {
  it("picks deterministic 3-step walk indices matching export.ts across frame counts", () => {
    expect(pickRpgMakerThreeSteps(0)).toEqual([0, 0, 0]);
    expect(pickRpgMakerThreeSteps(1)).toEqual([0, 0, 0]);
    expect(pickRpgMakerThreeSteps(2)).toEqual([1, 0, 1]);
    expect(pickRpgMakerThreeSteps(3)).toEqual([0, 1, 2]);
    expect(pickRpgMakerThreeSteps(4)).toEqual([1, 0, 3]);
    expect(pickRpgMakerThreeSteps(6)).toEqual([1, 0, 4]);
    expect(pickRpgMakerThreeSteps(8)).toEqual([2, 0, 6]);
  });

  it("validates file stems, rejects '$' prefixes (including !!$Foo) & path traversal, and parses hex colors", () => {
    expect(validateRpgMakerFileStem("Actors.png", "stem")).toBe("Actors");
    expect(resolveRpgMakerChar8FileName("Actors", false)).toBe("Actors.png");
    expect(resolveRpgMakerChar8FileName("Actors.png", false)).toBe("Actors.png");
    expect(resolveRpgMakerChar8FileName("Doors", true)).toBe("!Doors.png");
    // 先頭 '!' は objectFlag=false でも保持してオブジェクトシートとして扱う
    expect(resolveRpgMakerChar8FileName("!Doors", false)).toBe("!Doors.png");
    expect(resolveRpgMakerChar8FileName("!!Doors", false)).toBe("!Doors.png");

    // '$' 混入（単体シート誤認）とトラバーサルはすべて拒否
    for (const bad of ["$Hero", "!$Hero", "!!$Hero", "$$Hero", "../Actors", "sub/Actors", "sub\\Actors", "!", "", "   "]) {
      expect(() => resolveRpgMakerChar8FileName(bad, false)).toThrow();
    }
    expect(() => validateRpgMakerFileStem("../evil", "name")).toThrow();
    expect(() => validateRpgMakerFileStem("a/b", "name")).toThrow();
    expect(() => validateRpgMakerFileStem("a\\b", "name")).toThrow();

    expect(parseRpgMakerHexColor("#1a2b3c")).toEqual([0x1a, 0x2b, 0x3c, 255]);
    expect(parseRpgMakerHexColor(" #ff008880 ")).toEqual([255, 0, 136, 128]);
    expect(parseRpgMakerHexColor("#fff")).toBeNull();
    expect(parseRpgMakerHexColor("red")).toBeNull();
  });

  it("assembles 12x8 8-char sheet with 2-pass explicit slots, step4 precedence, object mirror suppression, and uniform padding", () => {
    const f0 = makeSolid(16, 16, [200, 40, 40, 255]);
    const f1 = makeSolid(16, 16, [40, 200, 40, 255]);
    const f2 = makeSolid(16, 16, [40, 40, 200, 255]);
    const f3 = makeSolid(16, 16, [220, 200, 40, 255]);
    const asym = makeAsymmetric(16, 16, [255, 0, 0, 255], [0, 0, 255, 255]);

    // 1. step4 は frames4Dir があっても 4 段階開閉（down 配列）を優先し、3 列同一コマで 4 行展開する
    const chestRes = assembleRpgMakerCharacterSheet8(
      [
        {
          name: "ChestAuto",
          source: "chest.px.json",
          frames4Dir: { down: [f0, f1, f2, f3], left: [f3], right: [f3], up: [f3] },
          objectAnimation: "step4",
        },
        {
          name: "ChestSlot5",
          source: "chest2.px.json",
          slot: 5,
          frames: [f0, f1, f2, f3],
          objectAnimation: "step4",
        },
      ],
      { object: true, tileSize: 48 },
    );

    expect(chestRes.objectCharacter).toBe(true);
    expect(chestRes.cellSize).toEqual([48, 48]);
    expect(chestRes.buffer.width).toBe(48 * RPGMAKER_CHAR8_COLS * 3);
    expect(chestRes.buffer.height).toBe(48 * RPGMAKER_CHAR8_ROWS * 4);
    expect(chestRes.placements.map((p) => p.slotIndex)).toEqual([0, 5]);
    expect(chestRes.placements[0]!.objectAnimation).toBe("step4");
    expect(chestRes.placements[0]!.scale).toBe(3);

    // スロット 0 の 4 行それぞれの中心ピクセルが f0, f1, f2, f3 に対応すること
    const expectedRowColors = [
      [200, 40, 40, 255],
      [40, 200, 40, 255],
      [40, 40, 200, 255],
      [220, 200, 40, 255],
    ];
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 3; col++) {
        expect(getPx(chestRes.buffer, col * 48 + 24, row * 48 + 24)).toEqual(expectedRowColors[row]);
      }
    }

    // 2. object: true では 1 方向 loop および部分 frames4Dir（right のみ）で left 行の水平反転を抑制する
    const objRes = assembleRpgMakerCharacterSheet8(
      [
        { name: "Torch", source: "torch.px.json", frames: [asym] },
        { name: "Sign", source: "sign.px.json", frames4Dir: { right: [asym] } },
      ],
      { object: true },
    );
    // Slot 0 (Torch) left 行 (row 1): 反転されないため左端が赤 [255,0,0,255]
    expect(getPx(objRes.buffer, 0, 16)).toEqual([255, 0, 0, 255]);
    expect(getPx(objRes.buffer, 15, 16)).toEqual([0, 0, 255, 255]);
    // Slot 1 (Sign, blockX = 48) left 行 (row 1): object: true のため反転されない
    expect(getPx(objRes.buffer, 48, 16)).toEqual([255, 0, 0, 255]);

    // 3. 非オブジェクト 1 方向キャラは left 行が水平反転され、objectAnimation は undefined
    const nonObjRes = assembleRpgMakerCharacterSheet8(
      [{ name: "Slime", source: "slime.px.json", frames: [asym] }],
      { object: false },
    );
    expect(nonObjRes.placements[0]!.objectAnimation).toBeUndefined();
    expect(getPx(nonObjRes.buffer, 0, 0)).toEqual([255, 0, 0, 255]); // down: 反転なし
    expect(getPx(nonObjRes.buffer, 0, 16)).toEqual([0, 0, 255, 255]); // left: 水平反転

    // 4. サイズ混在 + 空フレーム警告 + 0-byte 決定性
    const blank = new PixelBuffer(16, 16);
    const big = makeSolid(32, 32, [10, 120, 210, 255]);
    const mixedA = assembleRpgMakerCharacterSheet8([
      { name: "Small", source: "s.px.json", frames: [f0] },
      { name: "Big", source: "b.px.json", frames: [big] },
      { name: "Empty", source: "e.px.json", frames: [blank] },
    ]);
    const mixedB = assembleRpgMakerCharacterSheet8([
      { name: "Small", source: "s.px.json", frames: [f0] },
      { name: "Big", source: "b.px.json", frames: [big] },
      { name: "Empty", source: "e.px.json", frames: [blank] },
    ]);
    expect(Buffer.compare(Buffer.from(mixedA.buffer.rgba), Buffer.from(mixedB.buffer.rgba))).toBe(0);
    expect(mixedA.cellSize).toEqual([32, 32]);
    expect(mixedA.warnings.some((w) => w.includes("混在"))).toBe(true);
    expect(mixedA.warnings.some((w) => w.includes("完全透明"))).toBe(true);

    // 5. 異常系（空配列・9 体超過・重複スロット・cellSize 超過）
    expect(() => assembleRpgMakerCharacterSheet8([])).toThrow();
    const nine = Array.from({ length: RPGMAKER_CHAR8_MAX_SLOTS + 1 }, (_, i) => ({
      name: `c${i}`,
      source: `c${i}.px.json`,
      frames: [f0],
    }));
    expect(() => assembleRpgMakerCharacterSheet8(nine)).toThrow();
    expect(() =>
      assembleRpgMakerCharacterSheet8([
        { name: "a", source: "a", slot: 2, frames: [f0] },
        { name: "b", source: "b", slot: 2, frames: [f1] },
      ]),
    ).toThrow();
    expect(() =>
      assembleRpgMakerCharacterSheet8([{ name: "big", source: "big", frames: [big] }], { cellSize: [16, 16] }),
    ).toThrow();
  });

  it("assembles IconSet.png (16 cols), protects index 0, preserves baseSheet on auto-append, caps 4096px, and handles __proto__ & non-square", () => {
    const iconA = makeSolid(16, 16, [255, 80, 60, 255]);
    const iconB = makeSolid(16, 16, [60, 220, 120, 255]);
    const tallIcon = makeSolid(8, 16, [80, 140, 255, 255]); // 8x16 -> 2x = 16x32（非正方形でも非約数誤警告なし）

    // 1. 基本パック: index 0 透過保護、#1/#2/#3 へ配置、__proto__ 名でも安全
    const baseRes = assembleRpgMakerIconSet(
      [
        { name: "__proto__", source: "a.px.json", buffer: iconA },
        { name: "potion", source: "b.px.json", buffer: iconB },
        { name: "dagger", source: "t.px.json", buffer: tallIcon },
      ],
      { iconSize: 32 },
    );
    expect(baseRes.buffer.width).toBe(RPGMAKER_ICON_COLS * 32);
    expect(baseRes.buffer.height).toBe(32);
    expect(baseRes.rows).toBe(1);
    expect(baseRes.warnings).toEqual([]); // 非正方形 8x16 @ 32px で誤警告が出ないこと
    expect(baseRes.placements.map((p) => p.index)).toEqual([1, 2, 3]);
    expect(baseRes.indexByName["__proto__"]).toBe(1);
    expect(baseRes.indexByName["potion"]).toBe(2);
    expect(baseRes.indexByName["dagger"]).toBe(3);
    // index 0 は完全透過
    expect(getPx(baseRes.buffer, 16, 16)).toEqual([0, 0, 0, 0]);
    // index 1 は iconA (2x = 32x32)
    expect(getPx(baseRes.buffer, 32 + 16, 16)).toEqual([255, 80, 60, 255]);

    // 2. reserveZero 違反の拒否と reserveZero: false の許可
    expect(() => assembleRpgMakerIconSet([{ name: "z", source: "z", buffer: iconA, index: 0 }])).toThrow();
    expect(() => assembleRpgMakerIconSet([{ name: "z", source: "z", buffer: iconA }], { startIndex: 0 })).toThrow();
    const zeroOk = assembleRpgMakerIconSet([{ name: "z", source: "z", buffer: iconA }], {
      reserveZero: false,
      startIndex: 0,
    });
    expect(zeroOk.placements[0]!.index).toBe(0);
    expect(getPx(zeroOk.buffer, 16, 16)).toEqual([255, 80, 60, 255]);

    // 3. baseSheet 非破壊追記: allowOverwriteBase: true でも自動配置は既存占有セル (#1..#3) を必ずスキップし、明示 index のみ上書き許可
    const iconC = makeSolid(16, 16, [250, 220, 40, 255]);
    const iconD = makeSolid(16, 16, [180, 60, 240, 255]);
    const appended = assembleRpgMakerIconSet(
      [
        { name: "overwrite_2", source: "c.px.json", buffer: iconC, index: 2 },
        { name: "auto_skip", source: "d.px.json", buffer: iconD },
      ],
      {
        iconSize: 32,
        baseSheet: baseRes.buffer,
        startIndex: 1,
        allowOverwriteBase: true,
      },
    );
    // index 1 (#1) と #3 は baseSheet で占有済みなので auto_skip は #4 に配置される
    expect(appended.placements.find((p) => p.name === "overwrite_2")?.index).toBe(2);
    expect(appended.placements.find((p) => p.name === "auto_skip")?.index).toBe(4);
    // #1 の既存ピクセルがそのまま保持されていること
    expect(getPx(appended.buffer, 32 + 16, 16)).toEqual([255, 80, 60, 255]);
    // #2 は iconC で上書きされていること
    expect(getPx(appended.buffer, 64 + 16, 16)).toEqual([250, 220, 40, 255]);
    // #4 は iconD が入っていること
    expect(getPx(appended.buffer, 128 + 16, 16)).toEqual([180, 60, 240, 255]);

    // allowOverwriteBase: false では既存占有セルへの明示 index 上書きを拒否
    expect(() =>
      assembleRpgMakerIconSet([{ name: "clash", source: "c", buffer: iconC, index: 1 }], {
        iconSize: 32,
        baseSheet: baseRes.buffer,
        allowOverwriteBase: false,
      }),
    ).toThrow();

    // baseSheet のインデックス 0 が占有されている場合、reserveZero: true は拒否、false は許可
    expect(() =>
      assembleRpgMakerIconSet([{ name: "next", source: "n", buffer: iconC }], {
        iconSize: 32,
        baseSheet: zeroOk.buffer,
        reserveZero: true,
      }),
    ).toThrow();
    expect(() =>
      assembleRpgMakerIconSet([{ name: "next", source: "n", buffer: iconC }], {
        iconSize: 32,
        baseSheet: zeroOk.buffer,
        reserveZero: false,
      }),
    ).not.toThrow();

    // 4. 4096px 高さ上限（decodePng ラウンドトリップ保証: iconSize=32 -> maxRows=128 -> maxIndex=2047）
    expect(() =>
      assembleRpgMakerIconSet([{ name: "too_high", source: "h", buffer: iconA, index: 128 * 16 }], { iconSize: 32 }),
    ).toThrow();

    // 5. 非約数警告と縮小拒否・重複名警告
    const oddIcon = makeSolid(10, 10, [100, 100, 100, 255]);
    const oddRes = assembleRpgMakerIconSet(
      [
        { name: "dup", source: "1", buffer: oddIcon },
        { name: "dup", source: "2", buffer: oddIcon },
      ],
      { iconSize: 32 },
    );
    expect(oddRes.placements[0]!.scale).toBe(3);
    expect(oddRes.warnings.some((w) => w.includes("整数約数ではない"))).toBe(true);
    expect(oddRes.warnings.some((w) => w.includes("重複しています"))).toBe(true);
    expect(oddRes.indexByName["dup"]).toBe(1);

    const tooLarge = makeSolid(40, 40, [10, 10, 10, 255]);
    expect(() => assembleRpgMakerIconSet([{ name: "xl", source: "xl", buffer: tooLarge }], { iconSize: 32 })).toThrow();
  });

  it("assembles 4x2 Face sheet (576x288@144px) with exact integer scaling, straight-alpha bgColor compositing, and non-square check", () => {
    const face48 = makeSolid(48, 48, [200, 100, 50, 128]); // 半透明ポートレート（アルファ合成検証）
    const faceNonSq = makeSolid(72, 144, [40, 180, 90, 255]); // 72x144 -> 1x（非約数誤警告なし）

    const res = assembleRpgMakerFaces(
      [
        { name: "heroine_neutral", source: "h.px.json", buffer: face48 },
        { name: "tall_portrait", source: "t.px.json", buffer: faceNonSq, slot: 5 },
      ],
      { bgColor: [20, 40, 100, 255] },
    );

    expect(res.faceSize).toBe(RPGMAKER_FACE_DEFAULT_SIZE);
    expect(res.buffer.width).toBe(576);
    expect(res.buffer.height).toBe(288);
    // 非正方形 72x144 に対して「整数約数ではない」誤警告が出ないこと（1x/3x 混在警告のみ）
    expect(res.warnings.some((w) => w.includes("整数約数ではない"))).toBe(false);
    expect(res.warnings.some((w) => w.includes("暗黙の拡大倍率"))).toBe(true);
    expect(res.placements.map((p) => p.slotIndex)).toEqual([0, 5]);
    expect(res.placements[0]!.scale).toBe(3);
    expect(res.placements[1]!.scale).toBe(1);

    // ストレートアルファ合成検証: src=[200,100,50,128] over dst=[20,40,100,255]
    const sa = 128 / 255;
    const expectedR = Math.round(200 * sa + 20 * (1 - sa));
    const expectedG = Math.round(100 * sa + 40 * (1 - sa));
    const expectedB = Math.round(50 * sa + 100 * (1 - sa));
    expect(getPx(res.buffer, 72, 72)).toEqual([expectedR, expectedG, expectedB, 255]);

    // スロット 5 (col=1, row=1 -> x=144..287, y=144..287) の左余白は bgColor、中央は faceNonSq
    expect(getPx(res.buffer, 144 + 4, 144 + 72)).toEqual([20, 40, 100, 255]);
    expect(getPx(res.buffer, 144 + 72, 144 + 72)).toEqual([40, 180, 90, 255]);

    // 非約数 64x64 @ 144px は 2x=128x128 となり警告を発行
    const face64 = makeSolid(64, 64, [255, 255, 255, 255]);
    const warnRes = assembleRpgMakerFaces([{ name: "f64", source: "f64", buffer: face64 }]);
    expect(warnRes.placements[0]!.scale).toBe(2);
    expect(warnRes.warnings.some((w) => w.includes("整数約数ではない"))).toBe(true);

    // 異常系（9 枠超過・不正 faceSize・縮小要求）
    const nine = Array.from({ length: 9 }, (_, i) => ({ name: `f${i}`, source: `f${i}`, buffer: face48 }));
    expect(() => assembleRpgMakerFaces(nine)).toThrow();
    expect(() => assembleRpgMakerFaces([{ name: "a", source: "a", buffer: face48 }], { faceSize: 8 })).toThrow();
    const face200 = makeSolid(200, 200, [10, 20, 30, 255]);
    expect(() => assembleRpgMakerFaces([{ name: "big", source: "big", buffer: face200 }])).toThrow();
  });
});
