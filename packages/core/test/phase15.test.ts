import { describe, expect, it } from "vitest";
import {
  BUILTIN_FONT_NAMES,
  compileGraphText,
  critiqueRender,
  decomposeImageToGraph,
  exportBitmapFont,
  renderGraph,
  type DecodedImage,
} from "../src/index";

describe("Phase 15 core: Critique v3, Decompose, Pixel Font & i18n Locales", () => {
  it("critiqueRender detects 1px pixel crawl hotspots, non-monotonic ramps, and passes clean animations", () => {
    // 1. Intentional 1px pop-in flicker on frame 1 at (14, 2) + non-monotonic ramp
    const defectiveText = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 4, fps: 8, loop: true },
      params: { bodyCol: { type: "color", value: "#48a868" } },
      palette: {
        badRamp: ["#e8f0d8", "#306040", "#90d080"],
        ink: "#181425",
      },
      nodes: {
        body: { type: "draw.ellipse", x: 3, y: 4, w: 10, h: 9, ramp: "@badRamp" },
        lined: { type: "pixel.outline", in: "body", mode: "solid", color: "@ink" },
        flicker: {
          type: "pixel.patch",
          in: "lined",
          perFrame: {
            "1": [[14, 2, "#ff4080"]],
          },
        },
        out: { type: "output.sheet", in: "flicker" },
      },
    });
    const cBad = compileGraphText(defectiveText);
    expect(cBad.graph).toBeDefined();
    const rBad = renderGraph(cBad.graph!);
    const repBad = critiqueRender(cBad.graph!, rBad, cBad.issues);

    // Must detect the exact 1px pop-in flicker on frame 1 around (14, 2)
    expect(repBad.temporal.crawlCount).toBeGreaterThanOrEqual(1);
    expect(repBad.temporal.crawlHits.some((h) => h.frame === 1 && h.x === 14 && h.y === 2)).toBe(true);
    expect(repBad.findings.some((f) => f.code === "C_PIXEL_CRAWL")).toBe(true);
    // Must detect non-monotonic OKLCH lightness ramp
    const badRampRep = repBad.paletteHarmony.ramps.find((r) => r.name === "badRamp");
    expect(badRampRep?.status).toBe("non_monotonic");
    expect(repBad.findings.some((f) => f.code === "C_RAMP_ORDER")).toBe(true);

    // 2. Clean OKLCH animated sprite achieves S-grade with 0 crawl hits & determinism
    const cleanText = JSON.stringify({
      version: 1,
      canvas: { size: [20, 20], frames: 4, fps: 8, loop: true },
      params: { baseCol: { type: "color", value: "#40b878" } },
      palette: {
        slime: "oklchRamp($baseCol, 4)",
        ink: "#181425",
      },
      nodes: {
        body: {
          type: "draw.ellipse",
          x: 4,
          y: "6 + round(sin(t * TAU))",
          w: 12,
          h: 10,
          ramp: "@slime",
          profile: "dome",
        },
        shaded: { type: "pixel.shade", in: "body", light: [-0.7, -0.7] },
        lined: { type: "pixel.outline", in: "shaded", mode: "solid", color: "@ink" },
        out: { type: "output.sheet", in: "lined" },
      },
    });
    const cClean = compileGraphText(cleanText);
    expect(cClean.graph).toBeDefined();
    const rClean = renderGraph(cClean.graph!);
    const repA = critiqueRender(cClean.graph!, rClean, cClean.issues);
    const repB = critiqueRender(cClean.graph!, rClean, cClean.issues);
    expect(repA).toEqual(repB);
    expect(repA.temporal.crawlCount).toBe(0);
    expect(repA.grade).toBe("S");
    expect(repA.craftScore).toBeGreaterThanOrEqual(95);
    expect(repA.paletteHarmony.ramps[0]?.status).toBe("good");
  });

  it("decomposeImageToGraph extracts outline, dropShadow, oklchRamp, geometric primitives, and supports live recoloring", () => {
    // Render a synthetic 24x24 shaded orb with solid outline + ground drop shadow
    const srcGraph = JSON.stringify({
      version: 1,
      canvas: { size: [24, 24], frames: 1, fps: 1, loop: false, anchor: [12, 20] },
      params: { orbCol: { type: "color", value: "#d84858" } },
      palette: { orb: "oklchRamp($orbCol, 4)", ink: "#181425" },
      nodes: {
        ball: { type: "draw.ellipse", x: 5, y: 4, w: 14, h: 14, ramp: "@orb", profile: "dome" },
        shaded: { type: "pixel.shade", in: "ball", light: [-0.7, -0.7] },
        lined: { type: "pixel.outline", in: "shaded", mode: "solid", color: "@ink" },
        shadowed: { type: "pixel.dropShadow", in: "lined", mode: "ground", color: "#08061480", groundY: 20, heightPx: 3 },
        out: { type: "output.sheet", in: "shadowed" },
      },
    });
    const compiledSrc = compileGraphText(srcGraph);
    expect(compiledSrc.graph).toBeDefined();
    const renderedSrc = renderGraph(compiledSrc.graph!);
    const srcBuf = renderedSrc.frames[0]!;
    const decoded: DecodedImage = { width: srcBuf.width, height: srcBuf.height, rgba: new Uint8Array(srcBuf.rgba) };

    const decA = decomposeImageToGraph(decoded, { name: "ruby-orb", maxRamps: 4 });
    const decB = decomposeImageToGraph(decoded, { name: "ruby-orb", maxRamps: 4 });
    // 0-byte determinism
    expect(decA.graphText).toBe(decB.graphText);

    // Structural verification: extracted outline, dropShadow, OKLCH ramp, and geometric ellipse primitive!
    expect(decA.stats.hasOutline).toBe(true);
    expect(decA.stats.hasDropShadow).toBe(true);
    expect(decA.stats.extractedRamps).toBeGreaterThanOrEqual(1);
    expect(decA.stats.primitiveNodes).toBeGreaterThanOrEqual(1);
    expect(decA.stats.silhouetteIou).toBeGreaterThanOrEqual(0.85);
    expect(decA.graphText).toContain("oklchRamp($color0");
    expect(decA.graphText).toContain("pixel.outline");
    expect(decA.graphText).toContain("pixel.dropShadow");
    expect(decA.graphText).toContain("draw.ellipse");

    // Generated graph compiles cleanly with zero errors and zero warnings
    const recompiled = compileGraphText(decA.graphText);
    expect(recompiled.graph).toBeDefined();
    expect(recompiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    expect(recompiled.issues.filter((i) => i.severity === "warning")).toHaveLength(0);

    // Parametric recolor actually changes rendered pixels when overriding $color0
    const origRender = renderGraph(recompiled.graph!).frames[0]!;
    const recoloredComp = compileGraphText(decA.graphText, {
      overrides: new Map([["color0", "#38b878"]]),
    });
    expect(recoloredComp.graph).toBeDefined();
    const recoloredRender = renderGraph(recoloredComp.graph!).frames[0]!;
    let diffPixels = 0;
    for (let i = 0; i < origRender.rgba.length; i += 4) {
      if (
        origRender.rgba[i] !== recoloredRender.rgba[i] ||
        origRender.rgba[i + 1] !== recoloredRender.rgba[i + 1] ||
        origRender.rgba[i + 2] !== recoloredRender.rgba[i + 2]
      ) {
        diffPixels++;
      }
    }
    expect(diffPixels).toBeGreaterThan(40);
  });

  it("exportBitmapFont deterministically exports all built-in fonts including jp7 kana & RPG icons to BMFont/Godot/Unity/Web", () => {
    for (const fontName of BUILTIN_FONT_NAMES) {
      const a = exportBitmapFont({
        font: fontName,
        outlineColor: [24, 20, 37, 255],
      });
      const b = exportBitmapFont({
        font: fontName,
        outlineColor: [24, 20, 37, 255],
      });
      // 0-byte deterministic across runs
      expect(a.bmfontText).toBe(b.bmfontText);
      expect(a.godotImportText).toBe(b.godotImportText);
      expect(a.unityMetaText).toBe(b.unityMetaText);
      expect(Buffer.from(a.atlas.rgba).equals(Buffer.from(b.atlas.rgba))).toBe(true);

      // Valid BMFont descriptor
      expect(a.bmfontText).toContain(`chars count=${a.glyphs.length}`);
      expect(a.bmfontText).toContain(`file="${a.name}.png"`);
      expect(a.godotImportText).toContain('importer="font_data_bmfont"');
      expect(a.unityMetaText).toContain("filterMode: 0");
      expect(a.webFontData.version).toBe(1);
    }

    // jp7 includes hiragana, katakana, dakuten, and RPG icons
    const jp = exportBitmapFont({ font: "jp7" });
    expect(jp.glyphs.length).toBeGreaterThan(220);
    expect(jp.webFontData.glyphs["あ"]).toBeDefined();
    expect(jp.webFontData.glyphs["が"]).toBeDefined();
    expect(jp.webFontData.glyphs["ポ"]).toBeDefined();
    expect(jp.webFontData.glyphs["♥"]).toBeDefined();
    expect(jp.webFontData.glyphs["⚔"]).toBeDefined();
    expect(jp.webFontData.shortcodes["{heart}"]).toBe("♥");
  });

  it("supports multi-language locales, @i18n.* & {{i18n.*}} substitution, external localeStrings, and E_LOCALE validation", () => {
    const graphText = JSON.stringify({
      version: 1,
      locales: {
        ja: { title: "ぼうけん", tag: "ゆうしゃ" },
        en: { title: "QUEST", tag: "HERO" },
      },
      canvas: { size: [72, 24], frames: 1, fps: 1, loop: false },
      params: { tint: { type: "color", value: "#fff4d6" } },
      palette: { ink: "#181425" },
      nodes: {
        t1: { type: "draw.text", text: "@i18n.title", x: 4, y: 3, font: "jp7", color: "$tint", outlineColor: "@ink" },
        t2: { type: "draw.text", text: "{star}{{i18n.tag}}!", x: 4, y: 13, font: "jp7", color: "$tint", outlineColor: "@ink" },
        comp: { type: "composite.layers", layers: [{ in: "t1" }, { in: "t2" }] },
        out: { type: "output.sheet", in: "comp" },
      },
    });

    const jaComp = compileGraphText(graphText, { locale: "ja" });
    const enComp = compileGraphText(graphText, { locale: "en" });
    expect(jaComp.graph?.activeLocale).toBe("ja");
    expect(enComp.graph?.activeLocale).toBe("en");
    const jaImg = renderGraph(jaComp.graph!).frames[0]!;
    const enImg = renderGraph(enComp.graph!).frames[0]!;
    // Rendered output differs between locales
    expect(Buffer.from(jaImg.rgba).equals(Buffer.from(enImg.rgba))).toBe(false);

    // External localeStrings override works
    const customComp = compileGraphText(graphText, {
      locale: "en",
      localeStrings: { title: "BOSS!", tag: "KNIGHT" },
    });
    expect(customComp.graph).toBeDefined();
    const customImg = renderGraph(customComp.graph!).frames[0]!;
    expect(Buffer.from(customImg.rgba).equals(Buffer.from(enImg.rgba))).toBe(false);

    // Unknown locale produces helpful E_LOCALE error with suggestion
    const badLocale = compileGraphText(graphText, { locale: "jp" });
    expect(badLocale.graph).toBeUndefined();
    expect(badLocale.issues.some((i) => i.code === "E_LOCALE")).toBe(true);

    // Missing i18n key produces E_LOCALE error
    const missingKeyText = graphText.replace("@i18n.title", "@i18n.nonexistent");
    const badKey = compileGraphText(missingKeyText, { locale: "en" });
    expect(badKey.graph).toBeUndefined();
    expect(badKey.issues.some((i) => i.code === "E_LOCALE")).toBe(true);
  });
});
