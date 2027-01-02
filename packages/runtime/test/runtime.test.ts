import { describe, expect, it } from "vitest";
import {
  applyPxLook,
  PxBitmapFont,
  PxModularSprite,
  PxParallaxStage,
  PxSpriteStack,
  type PxBitmapFontData,
  type PxImageSource,
  type PxLookPreset,
} from "../src/index";

interface DrawCall {
  op: string;
  args: unknown[];
}

function createFakeCtx() {
  const calls: DrawCall[] = [];
  const ctx = {
    imageSmoothingEnabled: true,
    fillStyle: "",
    save: () => calls.push({ op: "save", args: [] }),
    restore: () => calls.push({ op: "restore", args: [] }),
    translate: (x: number, y: number) => calls.push({ op: "translate", args: [x, y] }),
    scale: (x: number, y: number) => calls.push({ op: "scale", args: [x, y] }),
    rotate: (rad: number) => calls.push({ op: "rotate", args: [rad] }),
    beginPath: () => calls.push({ op: "beginPath", args: [] }),
    ellipse: (...args: unknown[]) => calls.push({ op: "ellipse", args }),
    fill: () => calls.push({ op: "fill", args: [] }),
    drawImage: (...args: unknown[]) => calls.push({ op: "drawImage", args }),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

function fakeImage(width: number, height: number, tag: string): PxImageSource {
  return { width, height, naturalWidth: width, naturalHeight: height, tag } as unknown as PxImageSource;
}

function makeImageData(width: number, height: number, pixels: readonly number[]): ImageData {
  return {
    width,
    height,
    colorSpace: "srgb",
    data: new Uint8ClampedArray(pixels),
  } as ImageData;
}

describe("@pxgraph/runtime", () => {
  it("applyPxLook が全 7 プリセットを仕様通り変換し、透明ピクセルを保持する", () => {
    const raw = [
      // (0,0) 透明ピクセル（不変）
      12, 34, 56, 0,
      // (1,0) 暗色
      20, 30, 40, 255,
      // (0,1) 中間緑
      123, 180, 77, 255,
      // (1,1) 明色
      245, 220, 190, 255,
    ];

    const presets: PxLookPreset[] = ["none", "snes", "hd2d", "gb", "fc", "pico8", "sweetie16"];
    for (const preset of presets) {
      const a = applyPxLook(makeImageData(2, 2, raw), preset);
      const b = applyPxLook(makeImageData(2, 2, raw), preset);
      expect([...a.data]).toEqual([...b.data]);
      expect([...a.data.slice(0, 4)]).toEqual([12, 34, 56, 0]);
    }

    // none: 完全無変更
    expect([...applyPxLook(makeImageData(2, 2, raw), "none").data]).toEqual(raw);

    // snes: 厳密 RGB555 量子化（(v >> 3) * 255 / 31）
    const snesOut = [...applyPxLook(makeImageData(2, 2, raw), "snes").data];
    expect(snesOut).toEqual([12, 34, 56, 0, 16, 25, 41, 255, 123, 181, 74, 255, 247, 222, 189, 255]);

    // hd2d: S 字コントラスト + 暗部ネイビー / 明部ウォームティント（無変更でないこと）
    const hd2dOut = [...applyPxLook(makeImageData(2, 2, raw), "hd2d").data];
    expect(hd2dOut).not.toEqual(raw);
    expect(hd2dOut[4]!).toBeLessThan(20); // 暗部 R 引き締め
    expect(hd2dOut[6]!).toBeGreaterThan(40); // 暗部ネイビーティント B 上昇
    expect(hd2dOut[12]!).toBeGreaterThan(245); // 明部ウォームティント R 上昇

    // gb / fc / pico8 / sweetie16: それぞれの固定パレットへ量子化され、原画から変化する
    const expectedPalettes: Record<"gb" | "fc" | "pico8" | "sweetie16", ReadonlySet<string>> = {
      gb: new Set(["15,56,15", "48,98,48", "139,172,15", "155,188,15"]),
      fc: new Set([
        "15,15,15", "255,255,255", "124,124,124", "188,188,188",
        "0,0,252", "0,120,248", "60,188,252", "164,228,252",
        "168,0,32", "228,0,88", "248,56,0", "248,120,88",
        "252,160,68", "248,216,120", "0,168,0", "0,184,0",
        "184,248,24", "0,136,136", "104,68,252", "216,0,204",
      ]),
      pico8: new Set([
        "0,0,0", "29,43,83", "126,37,83", "0,135,81",
        "171,82,54", "95,87,79", "194,195,199", "255,241,232",
        "255,0,77", "255,163,0", "255,236,39", "0,228,54",
        "41,173,255", "131,118,156", "255,119,168", "255,204,170",
      ]),
      sweetie16: new Set([
        "26,28,44", "93,39,93", "177,62,83", "239,125,87",
        "255,205,117", "167,240,112", "56,183,100", "37,113,121",
        "41,54,111", "59,93,201", "65,166,246", "115,239,247",
        "244,244,244", "148,176,194", "86,108,134", "51,60,87",
      ]),
    };
    for (const preset of ["gb", "fc", "pico8", "sweetie16"] as const) {
      const out = applyPxLook(makeImageData(2, 2, raw), preset);
      expect([...out.data]).not.toEqual(raw);
      for (let i = 4; i < out.data.length; i += 4) {
        expect(expectedPalettes[preset].has(`${out.data[i]},${out.data[i + 1]},${out.data[i + 2]}`)).toBe(true);
      }
    }
  });

  it("PxBitmapFont がショートコード展開・複数行計測・align・maxChars 描画を行う", () => {
    const data: PxBitmapFontData = {
      version: 1,
      name: "test-5x7",
      font: "5x7",
      image: "test.png",
      glyphHeight: 7,
      lineHeight: 9,
      base: 7,
      letterSpacing: 1,
      scale: 1,
      atlasWidth: 32,
      atlasHeight: 16,
      shortcodes: { "{heart}": "♥" },
      glyphs: {
        A: { codePoint: 65, x: 0, y: 0, w: 5, h: 7, xoffset: 0, yoffset: 0, xadvance: 6 },
        B: { codePoint: 66, x: 6, y: 0, w: 5, h: 7, xoffset: 0, yoffset: 0, xadvance: 6 },
        "♥": { codePoint: 0x2665, x: 12, y: 0, w: 5, h: 7, xoffset: 0, yoffset: 0, xadvance: 7 },
        "?": { codePoint: 63, x: 18, y: 0, w: 5, h: 7, xoffset: 0, yoffset: 0, xadvance: 6 },
        " ": { codePoint: 32, x: 0, y: 0, w: 0, h: 0, xoffset: 0, yoffset: 0, xadvance: 4 },
      },
    };
    const img = fakeImage(32, 16, "font");
    const font = new PxBitmapFont(data, img);

    expect(font.expandShortcodes("a{heart}b")).toBe("a♥b");
    expect(font.measure("a{heart}b\nA", { scale: 2 })).toEqual({ width: 38, height: 32 });

    const { ctx, calls } = createFakeCtx();
    ctx.imageSmoothingEnabled = true;
    font.draw(ctx, "A{heart}B", 100.4, 10.6, { align: "right", scale: 2, maxChars: 2 });
    const draws = calls.filter((c) => c.op === "drawImage");
    expect(draws.length).toBe(2);
    expect(draws[0]!.args.slice(5)).toEqual([62, 11, 10, 14]);
    expect(draws[1]!.args.slice(5)).toEqual([74, 11, 10, 14]);
    expect(ctx.imageSmoothingEnabled).toBe(true);
  });

  it("PxParallaxStage が正負カメラ位置でシームレス水平タイル描画する", () => {
    const img = fakeImage(16, 8, "bg");
    const stage = new PxParallaxStage([{ name: "bg", image: img, speed: 0.5, y: 2 }]);
    const { ctx, calls } = createFakeCtx();

    stage.draw(ctx, -10, 40, 4, 2);
    const draws = calls.filter((c) => c.op === "drawImage");
    expect(draws.map((d) => [d.args[1], d.args[2], d.args[3], d.args[4]])).toEqual([
      [-22, 12, 32, 16],
      [10, 12, 32, 16],
    ]);
    expect(calls[0]!.op).toBe("save");
    expect(calls[calls.length - 1]!.op).toBe("restore");
  });

  it("PxSpriteStack がスライス行列・各スライス積層平行移動・回転・影オプションを厳密に発行する", () => {
    const img = fakeImage(32, 32, "stack");
    const stack = new PxSpriteStack({ image: img, sliceSize: 16, slices: 3 });
    expect(stack.columns).toBe(2);

    const { ctx, calls } = createFakeCtx();
    stack.draw(ctx, 50, 60, 90, { scale: 2, layerSpacing: 1, shadow: false });
    expect(calls.some((c) => c.op === "ellipse")).toBe(false);
    const draws = calls.filter((c) => c.op === "drawImage");
    expect(draws.length).toBe(3);
    expect(draws.map((d) => [d.args[1], d.args[2]])).toEqual([
      [0, 0],
      [16, 0],
      [0, 16],
    ]);
    // 各スライスの積層 Y 移動（60, 58, 56）と 90 度回転（PI/2）を検証
    const translates = calls.filter((c) => c.op === "translate").map((c) => c.args);
    expect(translates).toEqual([
      [50, 60],
      [50, 58],
      [50, 56],
    ]);
    const rotates = calls.filter((c) => c.op === "rotate").map((c) => c.args[0] as number);
    expect(rotates.length).toBe(3);
    for (const r of rotates) expect(r).toBeCloseTo(Math.PI / 2, 6);
  });

  it("PxModularSprite が z 順描画・flipX・装備差替・ソケット反転・フレームイベント重複抑止を行う", () => {
    const bodyImg = fakeImage(32, 16, "body");
    const capeImg = fakeImage(32, 16, "cape");
    const swordImg = fakeImage(32, 16, "sword");
    const magicSwordImg = fakeImage(32, 16, "magicSword");

    const sprite = new PxModularSprite({
      frameWidth: 16,
      frameHeight: 16,
      frames: 2,
      slots: [
        { name: "weapon", z: 20, image: swordImg },
        { name: "cape", z: 0, image: capeImg },
        { name: "body", z: 10, image: bodyImg },
      ],
      sockets: {
        size: [16, 16],
        anchor: [8, 16],
        frames: [
          {
            frame: 0,
            sockets: { hand: { x: 12, y: 8, relX: 4, relY: -2, angle: 30 } },
            hitboxes: { hurt: { kind: "hurtbox", rect: [4, 2, 8, 12] } },
          },
          {
            frame: 1,
            sockets: { hand: { x: 14, y: 7, relX: 6, relY: -3, angle: 45 } },
            hitboxes: { hurt: { kind: "hurtbox", rect: [4, 2, 8, 12] } },
          },
        ],
      },
      events: [{ frame: 1, name: "slash", socket: "hand", params: { dmg: 10 } }],
    });

    sprite.swapSlot("weapon", magicSwordImg);
    sprite.setSlotVisible("cape", false);
    const { ctx, calls } = createFakeCtx();
    sprite.draw(ctx, 100, 100, 1, { scale: 2, flipX: true, anchor: "bottom-center" });
    const draws = calls.filter((c) => c.op === "drawImage");
    expect(draws.map((d) => d.args[0])).toEqual([bodyImg, magicSwordImg]);
    expect(calls.some((c) => c.op === "scale" && c.args[0] === -1)).toBe(true);

    expect(sprite.getSocket("hand", 0, true)).toEqual({
      x: 4,
      y: 8,
      relX: -4,
      relY: -2,
      angle: -30,
    });
    expect(sprite.getHitbox("hurt", -1)?.rect).toEqual([4, 2, 8, 12]);

    const received: string[] = [];
    const off = sprite.onEvent((ev) => received.push(`${ev.name}@${ev.worldX},${ev.worldY}`));
    const f1 = sprite.dispatchFrameEvents(1, 100, 100, { scale: 2, flipX: false });
    expect(f1.length).toBe(1);
    expect(f1[0]!.worldX).toBe(112);
    expect(f1[0]!.worldY).toBe(82);
    expect(sprite.dispatchFrameEvents(1, 100, 100, { scale: 2 })).toEqual([]);
    expect(sprite.dispatchFrameEvents(1, 100, 100, { scale: 2, dedupe: false }).length).toBe(1);
    off();
    sprite.setEvents([{ frame: 0, name: "step", pos: [3, 15] }]);
    const f0 = sprite.dispatchFrameEvents(0, 100, 100, { scale: 1, flipX: true, anchor: "top-left" });
    expect(f0[0]!.worldX).toBe(100 + (16 - 3));
    expect(f0[0]!.worldY).toBe(115);
    expect(received.length).toBe(2);
  });
});
