import { describe, expect, it } from "vitest";
import {
  PixelBuffer,
  RPGMAKER_SV_COLS,
  RPGMAKER_SV_MOTIONS,
  RPGMAKER_SV_ROWS,
  RPGMAKER_WINDOW_SIZE,
  RPGMAKER_WINDOW_THEMES,
  assembleRpgMakerSvActor,
  assembleRpgMakerWindowSkin,
  pickRpgMakerSvThreeFrames,
  resolveRpgMakerSvMotionAlias,
  simulateRpgMakerWindowPreview,
  type RpgMakerSvMotionInput,
  type RpgMakerSvMotionName,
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

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace(/^#/, "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

describe("Phase 32 Core: RPG Maker MZ Tier 3 (Window.png 192x192 & sv_actors 9x6)", () => {
  it("generates all 6 Window.png themes deterministically at exact rmmz_core.js / ColorManager coordinates", () => {
    for (const theme of RPGMAKER_WINDOW_THEMES) {
      const a = assembleRpgMakerWindowSkin({ theme });
      const b = assembleRpgMakerWindowSkin({ theme });
      expect([a.buffer.width, a.buffer.height]).toEqual([RPGMAKER_WINDOW_SIZE, RPGMAKER_WINDOW_SIZE]);
      expect(Buffer.compare(Buffer.from(a.buffer.rgba), Buffer.from(b.buffer.rgba))).toBe(0);
      expect(a.textColors.length).toBe(32);
      expect(a.warnings).toEqual([]);
      expect(a.normalTextContrast).toBeGreaterThanOrEqual(4.5);

      // ColorManager.textColor(n) の 32 色中心ピクセル (96+(n%8)*12+6, 144+floor(n/8)*12+6) が完全一致
      for (let n = 0; n < 32; n++) {
        const px = 96 + (n % 8) * 12 + 6;
        const py = 144 + Math.floor(n / 8) * 12 + 6;
        const [r, g, bCh, alpha] = getPx(a.buffer, px, py);
        expect([r, g, bCh]).toEqual(hexToRgb(a.textColors[n]!));
        expect(alpha).toBe(255);
      }

      // 4 方向スクロール矢印が中央空洞 (120,24,48,48) 内の正規領域に存在し、中央 (144,48) は透過
      expect(getPx(a.buffer, 144, 48)[3]).toBe(0);
      const countRegionOpaque = (x0: number, y0: number, w: number, h: number): number => {
        let c = 0;
        for (let y = y0; y < y0 + h; y++) {
          for (let x = x0; x < x0 + w; x++) {
            if (getPx(a.buffer, x, y)[3] > 0) c++;
          }
        }
        return c;
      };
      expect(countRegionOpaque(132, 24, 24, 12)).toBeGreaterThan(0); // up
      expect(countRegionOpaque(132, 60, 24, 12)).toBeGreaterThan(0); // down
      expect(countRegionOpaque(120, 36, 12, 24)).toBeGreaterThan(0); // left
      expect(countRegionOpaque(156, 36, 12, 24)).toBeGreaterThan(0); // right
      expect(countRegionOpaque(96, 96, 48, 48)).toBeGreaterThan(0); // cursor
      expect(countRegionOpaque(144, 96, 24, 24)).toBeGreaterThan(0); // pause F0
      expect(countRegionOpaque(168, 120, 24, 24)).toBeGreaterThan(0); // pause F3
    }

    // T6: parchment テーマの MP コスト (23) や能力上昇 (24) が明るい背景でも読みやすい暗色へ調整済みであること
    const parch = assembleRpgMakerWindowSkin({ theme: "parchment" });
    expect(parch.textColors[0]).toBe("#24160e");
    expect(parch.textColors[23]).not.toBe("#40c0f0");
    expect(parch.textColors[24]).not.toBe("#80ff80");
  });

  it("handles custom Window.png frames, ornate corners, rimPx validation, OOM guards, small-asset clamping, and pattern-aware contrast", () => {
    // T3: draw.nineSlice 風フレーム（rim=2px 枠 + 内側緑パネル + 角装飾金ピクセル）で:
    //  1) 内側パネル色が自動サンプリングされ枠線色を踏まないこと
    //  2) rimPx より内側のパネル塗りが透過化され、かつ角の金装飾ピクセルが保持されること
    const panel = makeSolid(24, 24, [24, 60, 110, 255]); // パネル背景色: 濃青
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 24; x++) {
        const d = Math.min(x, 23 - x, y, 23 - y);
        if (d < 2) panel.setPixel(x, y, [210, 170, 70, 255], 0, 128, 1, false); // 2px 金枠
      }
    }
    // 角装飾 (x=2, y=2) を明るい金色で打つ（rim=2 の内側だが slice=6 内）
    panel.setPixel(2, 2, [255, 235, 130, 255], 0, 128, 1, false);

    const winPanel = assembleRpgMakerWindowSkin({
      frameBuffer: panel,
      frameSlice: 6,
      frameRimPx: 2,
      frameScale: 2,
    });
    // 自動サンプリングされた背景 (0,0,96,96) は濃青パネル色であり金枠色ではないこと
    expect(getPx(winPanel.buffer, 48, 48)).toEqual([24, 60, 110, 255]);
    // 角装飾 (2,2)*2 -> (96+4, 4) が保持されていること
    expect(getPx(winPanel.buffer, 96 + 4, 4)).toEqual([255, 235, 130, 255]);
    // 枠リム内側 (rimPx=4 -> x=96+8, y=8) のパネル塗りは透過化されていること
    expect(getPx(winPanel.buffer, 96 + 8, 8)[3]).toBe(0);

    // T3: 不正 frameRimPx（0 / 負数 / 小数 / 25）を拒否
    for (const badRim of [0, -1, 2.5, 25]) {
      expect(() => assembleRpgMakerWindowSkin({ frameBuffer: panel, frameSlice: 6, frameRimPx: badRim })).toThrow();
    }

    // T4: 巨大 patternBuffer は拡大前に即座に拒否されること
    const hugePat = new PixelBuffer(100, 100);
    expect(() => assembleRpgMakerWindowSkin({ patternBuffer: hugePat, patternScale: 8 })).toThrow(/96x96/);

    // T5: 極小カスタムパーツ（4x4 カーソル / 2x2 ポーズサイン / 8x8 中空フレーム）でも autoScale が 8 以下にクランプされ成功すること
    const tinyCursor = makeSolid(4, 4, [255, 255, 255, 200]);
    const tinyPause = makeSolid(2, 2, [255, 220, 60, 255]);
    const hollow8 = new PixelBuffer(8, 8);
    for (let i = 0; i < 8; i++) {
      hollow8.setPixel(i, 0, [200, 180, 120, 255], 0, 128, 1, false);
      hollow8.setPixel(i, 7, [200, 180, 120, 255], 0, 128, 1, false);
      hollow8.setPixel(0, i, [200, 180, 120, 255], 0, 128, 1, false);
      hollow8.setPixel(7, i, [200, 180, 120, 255], 0, 128, 1, false);
    }
    const tinyRes = assembleRpgMakerWindowSkin({
      frameBuffer: hollow8,
      cursorBuffer: tinyCursor,
      pauseFrames: [tinyPause, tinyPause, tinyPause, tinyPause, tinyPause],
    });
    expect(tinyRes.buffer.width).toBe(192);
    // 非 48x48 カーソルと 5 枚ポーズサインの警告が出ること
    expect(tinyRes.warnings.some((w) => w.includes("48x48"))).toBe(true);
    expect(tinyRes.warnings.some((w) => w.includes("先頭 4 フレーム"))).toBe(true);

    // T6: 白不透明 patternBuffer を暗背景へ重ねた場合、パターン合成後の実効コントラストで低コントラスト警告が出ること
    const whiteTile = makeSolid(4, 4, [255, 255, 255, 255]);
    const whitePatRes = assembleRpgMakerWindowSkin({ theme: "classic", patternBuffer: whiteTile });
    expect(whitePatRes.normalTextContrast).toBeLessThan(4.5);
    expect(whitePatRes.warnings.some((w) => w.includes("コントラスト比"))).toBe(true);

    // bgOpacity=0 + pattern=none では低不透明度警告が出ること
    const clearBgRes = assembleRpgMakerWindowSkin({ theme: "classic", bgOpacity: 0, pattern: "none" });
    expect(clearBgRes.warnings.some((w) => w.includes("不透明度が非常に低い"))).toBe(true);

    // T6: textColors の空文字列・空白・16進文字列キーを拒否すること
    for (const badKey of ["", " ", "0x10", "32", "-1"]) {
      const badObj = Object.create(null) as Record<string, [number, number, number, number]>;
      badObj[badKey] = [255, 0, 0, 255];
      expect(() => assembleRpgMakerWindowSkin({ textColors: badObj as unknown as Record<number, [number, number, number, number]> })).toThrow();
    }
  });

  it("simulates MZ Window preview with proportional frame edge stretching, cursor above frame, and dimension/bounds guards", () => {
    // T7: フレーム上辺の先頭 1px (120,0) のみを赤にし、144x96 プレビュー（innerW=96 = 48*2）で
    // 比例伸縮により X=24,25 が赤・X=72 が非赤になること（%48 タイリングではないこと）
    const skin = assembleRpgMakerWindowSkin({ theme: "classic" }).buffer;
    skin.setPixel(120, 0, [255, 0, 0, 255], 0, 128, 1, false);
    const preview = simulateRpgMakerWindowPreview(skin, 144, 96, {
      cursorRect: [-10, 30, 40, 40],
      showArrows: true,
      pauseFrame: 0,
    });
    expect(getPx(preview, 24, 0).slice(0, 3)).toEqual([255, 0, 0]);
    expect(getPx(preview, 25, 0).slice(0, 3)).toEqual([255, 0, 0]);
    expect(getPx(preview, 72, 0).slice(0, 3)).not.toEqual([255, 0, 0]);
    // カーソルがフレーム左辺 (x=2, y=40) の上へ合成されること（MZ レイヤー順一致）
    const noCursor = simulateRpgMakerWindowPreview(skin, 144, 96);
    expect(getPx(preview, 2, 40)).not.toEqual(getPx(noCursor, 2, 40));

    // 8192 超・非有限・負サイズを拒否
    expect(() => simulateRpgMakerWindowPreview(skin, 8193, 96)).toThrow();
    expect(() => simulateRpgMakerWindowPreview(skin, 144, 96, { cursorRect: [0, 0, Infinity, 20] })).toThrow();
    expect(() => simulateRpgMakerWindowPreview(skin, 144, 96, { cursorRect: [0, 0, -5, 20] })).toThrow();
  });

  it("assembles 9x6 SV actor sheets in exact column-major order with T1 dead.loop=true, T2 loop sampling, T8 escape flip & per-frame empty check", () => {
    // T1: MZ Sprite_Actor.MOTIONS.dead は index=17, loop=true
    expect(RPGMAKER_SV_MOTIONS.length).toBe(18);
    const deadSpec = RPGMAKER_SV_MOTIONS.find((m) => m.name === "dead")!;
    expect(deadSpec.index).toBe(17);
    expect(deadSpec.strip).toBe(2);
    expect(deadSpec.row).toBe(5);
    expect(deadSpec.loop).toBe(true);

    // T2: 4F ループは [0, 1, 2]（ピンポン 0->1->2->1 で全相再生）、4F ワンショットは [0, 1, 3]
    expect(pickRpgMakerSvThreeFrames(1, true)).toEqual([0, 0, 0]);
    expect(pickRpgMakerSvThreeFrames(2, true)).toEqual([0, 1, 0]);
    expect(pickRpgMakerSvThreeFrames(2, false)).toEqual([0, 1, 1]);
    expect(pickRpgMakerSvThreeFrames(3, true)).toEqual([0, 1, 2]);
    expect(pickRpgMakerSvThreeFrames(4, true)).toEqual([0, 1, 2]);
    expect(pickRpgMakerSvThreeFrames(4, false)).toEqual([0, 1, 3]);
    expect(pickRpgMakerSvThreeFrames(6, true)).toEqual([0, 1, 3]);

    expect(resolveRpgMakerSvMotionAlias("idle")).toBe("wait");
    expect(resolveRpgMakerSvMotionAlias("attack")).toBe("swing");
    expect(resolveRpgMakerSvMotionAlias("ko")).toBe("dead");
    expect(resolveRpgMakerSvMotionAlias("unknown_xyz")).toBeNull();

    // 1. 全 18 モーションへ一意色を与えて列優先 (cx = floor(i/6)*3 + p, cy = i%6) を 1px 精度検証
    const allMotions: Partial<Record<RpgMakerSvMotionName, RpgMakerSvMotionInput>> = {};
    for (const spec of RPGMAKER_SV_MOTIONS) {
      const r = (spec.index * 11 + 20) & 255;
      allMotions[spec.name] = {
        source: "hero.px.json",
        clipUsed: spec.name,
        frames: [
          makeSolid(16, 16, [r, 40, 200, 255]),
          makeSolid(16, 16, [r, 120, 200, 255]),
          makeSolid(16, 16, [r, 200, 200, 255]),
        ],
      };
    }
    const fullA = assembleRpgMakerSvActor(allMotions, { cellSize: 32 });
    const fullB = assembleRpgMakerSvActor(allMotions, { cellSize: 32 });
    expect([fullA.buffer.width, fullA.buffer.height]).toEqual([32 * RPGMAKER_SV_COLS, 32 * RPGMAKER_SV_ROWS]);
    expect(Buffer.compare(Buffer.from(fullA.buffer.rgba), Buffer.from(fullB.buffer.rgba))).toBe(0);
    expect(fullA.explicitCount).toBe(18);
    expect(fullA.fallbackCount).toBe(0);
    expect(fullA.warnings).toEqual([]);

    for (const spec of RPGMAKER_SV_MOTIONS) {
      const expectedR = (spec.index * 11 + 20) & 255;
      for (let pat = 0; pat < 3; pat++) {
        const cx = Math.floor(spec.index / 6) * 3 + pat;
        const cy = spec.index % 6;
        const expectedG = pat === 0 ? 40 : pat === 1 ? 120 : 200;
        expect(getPx(fullA.buffer, cx * 32 + 16, cy * 32 + 16)).toEqual([expectedR, expectedG, 200, 255]);
      }
    }

    // 2. T8: wait のみ指定したとき escape フォールバックも自動で水平反転されること
    const asym = makeAsymmetric(16, 16, [255, 0, 0, 255], [0, 0, 255, 255]);
    const waitOnly = assembleRpgMakerSvActor({ wait: { source: "a.px.json", frames: [asym] } });
    const waitPl = waitOnly.placements.find((p) => p.motion === "wait")!;
    const escPl = waitOnly.placements.find((p) => p.motion === "escape")!;
    expect(waitPl.flipX).toBe(false);
    expect(escPl.flipX).toBe(true);
    // wait (strip 0, row 1 -> x=0..15, y=16..31) の左端は赤、escape (strip 2, row 0 -> x=96..111, y=0..15) は反転し左端が青
    expect(getPx(waitOnly.buffer, 0, 16)).toEqual([255, 0, 0, 255]);
    expect(getPx(waitOnly.buffer, 96, 0)).toEqual([0, 0, 255, 255]);

    // 3. T8: 中央フレームのみ空（完全透明）でも個別フレーム検査で警告が出ること & align 文言が一致すること
    const blank = new PixelBuffer(16, 16);
    const partialEmpty = assembleRpgMakerSvActor(
      { walk: { source: "e.px.json", frames: [asym, blank, asym] } },
      { cellSize: 24, align: "center" },
    );
    expect(partialEmpty.warnings.some((w) => w.includes("パターン 1") && w.includes("完全透明"))).toBe(true);
    expect(partialEmpty.warnings.some((w) => w.includes("中央配置"))).toBe(true);

    // 4. 異常系（空入力・8192 超）
    expect(() => assembleRpgMakerSvActor({})).toThrow();
    expect(() =>
      assembleRpgMakerSvActor({ wait: { source: "x", frames: [makeSolid(100, 100, [255, 0, 0, 255])] } }, { scale: 10 }),
    ).toThrow(/8192/);
  });
});
