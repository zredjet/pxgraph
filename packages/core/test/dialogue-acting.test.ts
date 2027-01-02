import {
  ALL_NODES,
  DIALOGUE_EXTRA_GLYPHS,
  SHADE_MATERIALS,
  buildFontMaskBank,
  compileGraphText,
  compileSceneText,
  composeScene,
  deformGlyphWithMisreadGuard,
  getFontGlyph,
  listFontChars,
  renderGraph,
  type DialogueAuditData,
  type SceneAssetLoader,
} from "../src/index";
import { describe, expect, it } from "vitest";

describe("E5: Diegetic Pixel Typography & Dialogue Acting Engine (Node #110)", () => {
  it("registers Node #110 draw.dialogue while keeping SHADE_MATERIALS strictly at 8 values", () => {
    expect(ALL_NODES.length).toBe(110);
    expect(ALL_NODES.some((n) => n.type === "draw.dialogue")).toBe(true);
    expect(SHADE_MATERIALS.length).toBe(8);
  });

  it("renders jp7 kana + DIALOGUE_EXTRA_GLYPHS with 0 missing glyphs, tracks Kanji missingGlyphs, and flags cross-locale beat mismatches", () => {
    const graphDoc = {
      version: 1,
      canvas: { size: [96, 40], frames: 4, fps: 8, loop: false },
      palette: {
        ivory: ["#8b9bb4", "#c0cbdc", "#ffffff"],
        bg: "#14101e",
        gold: "#feae34",
      },
      locales: {
        ja: { line: "[hesitation]……[/][command]かえれ。[/]" },
        en: { line: "[hesitation]...[/]" }, // "command" ビート欠落 -> W_LOCALE_BEAT_MISMATCH
      },
      nodes: {
        talk: {
          type: "draw.dialogue",
          text: "@i18n.line",
          x: 48,
          y: 12,
          font: "jp7",
          mode: "bubble",
          surfaceStyle: "stone",
          ramp: "@ivory",
          bubbleColor: "@bg",
          outlineColor: "@gold",
          reveal: 1,
          beats: [
            { id: "hesitation", startFrame: 0, durationFrames: 2, voice: "tremble", tremble: 0.6 },
            { id: "command", startFrame: 2, durationFrames: 2, voice: "shout", force: 0.8 },
          ],
        },
        weathered: {
          type: "pixel.weather",
          in: "talk",
          mode: "wear",
          amount: 0.35,
          seed: 3,
        },
        out: { type: "output.sheet", in: "weathered", normal: true },
      },
    };

    const c = compileGraphText(JSON.stringify(graphDoc), { locale: "ja" });
    expect(c.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(c.issues.some((i) => i.code === "W_LOCALE_BEAT_MISMATCH")).toBe(true);
    expect(c.graph).toBeDefined();
    // partIdTable に dialogue_bubble / dialogue_text が衝突なく予約されていること
    expect(c.graph!.partIdTable?.get("dialogue_bubble")).toBeDefined();
    expect(c.graph!.partIdTable?.get("dialogue_text")).toBeDefined();
    expect(c.graph!.partIdTable?.get("dialogue_bubble")).not.toBe(c.graph!.partIdTable?.get("dialogue_text"));

    const r = renderGraph(c.graph!, undefined, { captureAudits: true });
    const audits = (r.dialogueAudits ?? []) as readonly DialogueAuditData[];
    expect(audits.length).toBe(1);
    expect(audits[0]!.missingGlyphs).toEqual([]);
    expect(audits[0]!.plainText).toBe("……かえれ。");
    expect(audits[0]!.contrastRatio).toBeGreaterThan(10);
    expect(audits[0]!.bubbleBounds).toBeDefined();

    // 未対応の漢字は missingGlyphs に記録される
    const kanjiGraph = {
      ...graphDoc,
      locales: undefined,
      nodes: {
        talk: { type: "draw.dialogue", text: "剣のきおく", x: 48, y: 12, font: "jp7", mode: "bubble", reveal: 1 },
        out: { type: "output.sheet", in: "talk" },
      },
    };
    const ck = compileGraphText(JSON.stringify(kanjiGraph));
    const rk = renderGraph(ck.graph!, undefined, { captureAudits: true });
    const kAudits = (rk.dialogueAudits ?? []) as readonly DialogueAuditData[];
    expect(kAudits[0]!.missingGlyphs).toContain("剣");
  });

  it("protects distinct lookalike glyphs with 1x misread guard while skipping identical-bitmap pairs like へ/ヘ", () => {
    const allChars = listFontChars("jp7");
    const lookup = (ch: string) => ({
      glyph: DIALOGUE_EXTRA_GLYPHS[ch] ?? getFontGlyph("jp7", ch),
      missing: false,
    });
    const bank = buildFontMaskBank("jp7", allChars, lookup);

    // 同一ビットマップペア へ / ヘ は誤読ガードが無限拒否しない（距離 0 ペアをスキップ）
    const heGlyph = getFontGlyph("jp7", "へ");
    const heRes = deformGlyphWithMisreadGuard(heGlyph, "へ", "jp7", "shout", 0.85, 0, true, false, bank);
    expect(heRes.misreadEvent?.confusedWith).not.toBe("ヘ");

    // ッ の強変形は 1x 距離チェックにより安全側へステップバックされる
    const tsuGlyph = getFontGlyph("jp7", "ッ");
    const tsuRes = deformGlyphWithMisreadGuard(tsuGlyph, "ッ", "jp7", "shout", 0.9, 0, true, false, bank);
    expect(tsuRes.misreadEvent).toBeDefined();
    expect(tsuRes.misreadEvent!.steppedBackTo).toBeLessThan(0.9);
  });

  it("interacts deterministically with scene weather.interactWithDialogue in both RGB and LUT lighting modes", () => {
    const bubbleGraph = JSON.stringify({
      version: 1,
      canvas: { size: [48, 24], frames: 2, fps: 8, loop: true },
      nodes: {
        b: {
          type: "draw.dialogue",
          text: "かえれ。",
          x: 24,
          y: 8,
          font: "jp7",
          mode: "bubble",
          bubbleColor: "#14101e",
          outlineColor: "#feae34",
          reveal: 1,
        },
        out: { type: "output.sheet", in: "b" },
      },
    });
    const loader: SceneAssetLoader = () => {
      const c = compileGraphText(bubbleGraph);
      const r = renderGraph(c.graph!);
      return {
        graphPath: "bubble.px.json",
        width: 48,
        height: 24,
        frames: 2,
        fps: 8,
        loop: true,
        anchor: [24, 12],
        render: r,
      };
    };

    const makeScene = (mode: "rgb" | "lut", interact: boolean) => ({
      version: 1,
      canvas: { size: [64, 48], frames: 2, fps: 8, loop: true },
      tileSize: 16,
      background: "#181425",
      tilesets: {},
      tilemaps: [],
      entities: [{ id: "speech", graph: "bubble.px.json", x: 32, y: 24, anchor: "center", z: 10, castShadow: false }],
      weather: {
        type: "rain",
        intensity: 0.9,
        wind: -0.2,
        color: "#a8d8ff",
        seed: 5,
        interactWithDialogue: interact,
      },
      lighting:
        mode === "lut"
          ? {
              enabled: true,
              mode: "lut",
              preset: "midnight",
              lut: {
                palette: "endesga32",
                bands: [0.16, 0.36, 0.56, 0.76, 0.92],
                skyFamily: "moon",
                families: {
                  moon: { tint: "#5a6988", shadowColor: "#181425", highlightColor: "#c0cbdc", maxShift: 2 },
                },
                lockFinal: true,
              },
            }
          : { enabled: true, mode: "rgb", preset: "midnight" },
    });

    for (const mode of ["rgb", "lut"] as const) {
      const rOff = composeScene(compileSceneText(JSON.stringify(makeScene(mode, false))).scene!, loader);
      const rOn = composeScene(compileSceneText(JSON.stringify(makeScene(mode, true))).scene!, loader);
      let diffs = 0;
      for (let i = 0; i < rOff.frames[0]!.rgba.length; i += 4) {
        if (
          rOff.frames[0]!.rgba[i] !== rOn.frames[0]!.rgba[i] ||
          rOff.frames[0]!.rgba[i + 1] !== rOn.frames[0]!.rgba[i + 1] ||
          rOff.frames[0]!.rgba[i + 2] !== rOn.frames[0]!.rgba[i + 2]
        ) {
          diffs++;
        }
      }
      expect(diffs).toBeGreaterThan(0);
    }
  });

  it("regressions: detects late-beat missingGlyphs with W_DIALOGUE_MISSING_GLYPH, keeps bubble rampId=0, handles nested/escaped tags, and skips non-dialogue locale parity false positives", () => {
    // 1. 後続フレームのビートに潜む未収録漢字もフレーム 0 監査と W_DIALOGUE_MISSING_GLYPH で検知される
    const lateMissingDoc = {
      version: 1,
      canvas: { size: [96, 40], frames: 6, fps: 8 },
      palette: { ivory: ["#8b9bb4", "#ffffff"], bg: "#14101e", gold: "#feae34" },
      nodes: {
        talk: {
          type: "draw.dialogue",
          text: "[b1]かえれ[/][b2]剣[/]",
          x: 48,
          y: 12,
          font: "jp7",
          mode: "bubble",
          ramp: "@ivory",
          bubbleColor: "@bg",
          outlineColor: "@gold",
          reveal: 1,
          beats: [
            { id: "b1", startFrame: 0, durationFrames: 2 },
            { id: "b2", startFrame: 4, durationFrames: 2 },
          ],
        },
        out: { type: "output.sheet", in: "talk" },
      },
    };
    const cLate = compileGraphText(JSON.stringify(lateMissingDoc));
    const rLate = renderGraph(cLate.graph!, undefined, { captureAudits: true });
    const aLate = (rLate.dialogueAudits ?? []) as readonly DialogueAuditData[];
    expect(aLate[0]!.missingGlyphs).toContain("剣");
    expect(rLate.diagnostics.warnings.some((w) => w.code === "W_DIALOGUE_MISSING_GLYPH")).toBe(true);

    // フキダシ背景画素は文字の rampId を汚染せず rampId === 0 を維持すること
    const f0 = rLate.frames[0]!;
    const bubblePid = cLate.graph!.partIdTable!.get("dialogue_bubble")!;
    let bubblePx = 0;
    let bubbleLeakedRamp = 0;
    for (let i = 0; i < f0.width * f0.height; i++) {
      if (f0.partId && f0.partId[i] === bubblePid) {
        bubblePx++;
        if (f0.rampId[i] !== 0) bubbleLeakedRamp++;
      }
    }
    expect(bubblePx).toBeGreaterThan(0);
    expect(bubbleLeakedRamp).toBe(0);

    // 2. 閉じ忘れビートタグはコンパイルエラー、エスケープ \[OK\] とネストは正常通過
    const unclosed = {
      version: 1,
      canvas: { size: [64, 32] },
      nodes: {
        t: { type: "draw.dialogue", text: "[open]hello", x: 32, y: 10, font: "5x7" },
        out: { type: "output.sheet", in: "t" },
      },
    };
    expect(compileGraphText(JSON.stringify(unclosed)).issues.some((i) => i.severity === "error")).toBe(true);

    const escaped = {
      version: 1,
      canvas: { size: [64, 32] },
      nodes: {
        t: { type: "draw.dialogue", text: "\\[Lv1\\] [a]A[b]B[/]C[/]", x: 32, y: 10, font: "5x7" },
        out: { type: "output.sheet", in: "t" },
      },
    };
    const cEsc = compileGraphText(JSON.stringify(escaped));
    expect(cEsc.issues.filter((i) => i.severity === "error")).toEqual([]);
    const rEsc = renderGraph(cEsc.graph!, undefined, { captureAudits: true });
    expect(((rEsc.dialogueAudits ?? [])[0] as DialogueAuditData).plainText).toBe("[Lv1] ABC");

    // 3. draw.dialogue を含まないグラフの locales に [Lv1] があっても W_LOCALE_BEAT_MISMATCH を誤発報しない
    const nonDialogue = {
      version: 1,
      canvas: { size: [48, 24] },
      locales: { ja: { label: "[Lv1] ゆうしゃ" }, en: { label: "Hero" } },
      nodes: {
        txt: { type: "draw.text", text: "@i18n.label", x: 4, y: 4, font: "jp7" },
        out: { type: "output.sheet", in: "txt" },
      },
    };
    const cNon = compileGraphText(JSON.stringify(nonDialogue), { locale: "ja" });
    expect(cNon.issues.some((i) => i.code === "W_LOCALE_BEAT_MISMATCH")).toBe(false);
  });
});
