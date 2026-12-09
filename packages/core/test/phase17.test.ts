import { describe, expect, it } from "vitest";
import {
  ALL_NODES,
  SHADE_MATERIALS,
  WEATHER_MODES,
  WEATHER_TEXTURES,
  compileGraphText,
  renderGraph,
} from "../src/index";

function countUniqueOpaqueColors(rgba: Uint8Array): number {
  const set = new Set<number>();
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3]! === 0) continue;
    set.add((rgba[i]! << 16) | (rgba[i + 1]! << 8) | rgba[i + 2]!);
  }
  return set.size;
}

function bufferHash(bytes: Uint8Array): number {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

describe("Phase 17 Core: pixel.shade v2 (1-pass materials, 8 materials, normal bounce & point light) & pixel.weather", () => {
  it("supports all 8 shade materials, per-ramp materials map, normal-aware bounce & point light, and validates rampEnumMap errors", () => {
    expect(ALL_NODES.length).toBeGreaterThanOrEqual(73);
    expect(SHADE_MATERIALS).toEqual(["matte", "metal", "gem", "cloth", "skin", "chrome", "velvet", "iridescent"]);

    // 1. 全 8 材質で異なる明暗・スペキュラ特性が 0 バイト決定的に生成される
    const hashes = new Map<string, number>();
    const specAverages = new Map<string, number>();
    for (const mat of SHADE_MATERIALS) {
      const text = JSON.stringify({
        version: 1,
        canvas: { size: [24, 24], frames: 1, fps: 1, loop: false },
        palette: {
          body: "oklchRamp(#6c98c4, 4)",
        },
        nodes: {
          orb: { type: "draw.ellipse", x: 3, y: 3, w: 18, h: 18, ramp: "@body", profile: "dome" },
          shaded: { type: "pixel.shade", in: "orb", material: mat, ao: 0.2 },
          out: { type: "output.sheet", in: "shaded", specular: true },
        },
      });
      const compiled = compileGraphText(text);
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const resA = renderGraph(compiled.graph!);
      const resB = renderGraph(compiled.graph!);
      const bufA = resA.frames[0]!;
      const bufB = resB.frames[0]!;
      expect(bufA.rgba).toEqual(bufB.rgba);
      expect(bufA.specularMap).toEqual(bufB.specularMap);

      hashes.set(mat, bufferHash(bufA.rgba));
      let specSum = 0;
      let opq = 0;
      for (let i = 0; i < bufA.width * bufA.height; i++) {
        if (bufA.rgba[i * 4 + 3]! > 0) {
          specSum += bufA.specularMap[i]!;
          opq++;
        }
      }
      specAverages.set(mat, specSum / Math.max(1, opq));
    }

    // chrome は velvet/cloth より遥かに高スペキュラで、各新材質が matte と区別される
    expect(specAverages.get("chrome")!).toBeGreaterThan(220);
    expect(specAverages.get("velvet")!).toBeLessThan(40);
    expect(hashes.get("chrome")).not.toBe(hashes.get("matte"));
    expect(hashes.get("velvet")).not.toBe(hashes.get("matte"));
    expect(hashes.get("skin")).not.toBe(hashes.get("matte"));
    expect(hashes.get("iridescent")).not.toBe(hashes.get("matte"));

    // 2. 1 パス内でのランプ別マテリアルマップ（materials）と法線連動点光源・カラーバウンス
    const multiText = JSON.stringify({
      version: 1,
      canvas: { size: [32, 24], frames: 1, fps: 1, loop: false },
      palette: {
        steel: "oklchRamp(#9cb6cc, 4)",
        cape: "oklchRamp(#a82e4a, 4)",
        fire: "oklchRamp(#ff7a28, 4)",
      },
      nodes: {
        leftOrb: { type: "draw.ellipse", x: 2, y: 4, w: 12, h: 16, ramp: "@steel", profile: "dome", height: 220 },
        rightOrb: { type: "draw.ellipse", x: 16, y: 4, w: 12, h: 16, ramp: "@cape", profile: "dome", height: 220 },
        merged: { type: "composite.layers", layers: ["leftOrb", "rightOrb"] },
        shaded: {
          type: "pixel.shade",
          in: "merged",
          material: "matte",
          materials: { "@steel": "chrome", "@cape": "velvet" },
          bounceDir: [0, 1],
          bounceColor: "@fire[1]",
          bounceStrength: 0.45,
          pointLight: [28, 12],
          pointZ: 6,
          pointRadius: 20,
          pointColor: "@fire[3]",
          pointStrength: 1.2,
          snapLightsToPalette: true,
        },
        out: { type: "output.sheet", in: "shaded", specular: true },
      },
    });
    const multiCompiled = compileGraphText(multiText);
    expect(multiCompiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const multiBuf = renderGraph(multiCompiled.graph!).frames[0]!;
    // 左（chrome）のスペキュラが高く、右（velvet）のスペキュラが低い
    const leftSpec = multiBuf.specularMap[12 * 32 + 8]!;
    const rightSpec = multiBuf.specularMap[12 * 32 + 22]!;
    expect(leftSpec).toBeGreaterThan(200);
    expect(rightSpec).toBeLessThan(80);
    // snapLightsToPalette により色数がパレット内に収まる
    expect(countUniqueOpaqueColors(multiBuf.rgba)).toBeLessThanOrEqual(16);

    // 3. rampEnumMap のバリデーションエラー（未定義ランプ・未知材質）
    const badText = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 1, loop: false },
      palette: { steel: "oklchRamp(#9cb6cc, 4)" },
      nodes: {
        box: { type: "draw.rect", x: 2, y: 2, w: 12, h: 12, ramp: "@steel" },
        shaded: {
          type: "pixel.shade",
          in: "box",
          materials: { "@steeel": "chrome", "@steel": "chromee" },
        },
        out: { type: "output.sheet", in: "shaded" },
      },
    });
    const badCompiled = compileGraphText(badText);
    const errs = badCompiled.issues.filter((i) => i.severity === "error");
    expect(errs.length).toBeGreaterThanOrEqual(2);
    expect(errs.some((e) => e.hint?.includes("@steel"))).toBe(true);
    expect(errs.some((e) => e.hint?.includes("chrome"))).toBe(true);
  });

  it("applies all 5 pixel.weather modes & 5 microTex textures deterministically with maskRamp and silhouette preservation", () => {
    expect(WEATHER_MODES).toEqual(["wear", "accumulate", "grime", "cracks", "microTex"]);
    expect(WEATHER_TEXTURES).toEqual(["hammered", "stipple", "fur", "scales", "grain"]);

    // ベース画像: 左半分=@stone、右半分=@armor、中央に非ランプ明示色の目（保護確認）
    const makeGraph = (weatherNode: Record<string, unknown>) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [32, 32], frames: 1, fps: 1, loop: false },
        palette: {
          stone: "oklchRamp(#727a88, 4)",
          armor: "oklchRamp(#9bb6cc, 4)",
          moss: "oklchRamp(#569c46, 4)",
          eye: "#ff2266",
        },
        nodes: {
          stoneBlock: { type: "draw.rect", x: 3, y: 6, w: 13, h: 20, radius: 2, ramp: "@stone", profile: "bevel", height: 200 },
          armorBlock: { type: "draw.rect", x: 16, y: 6, w: 13, h: 20, radius: 2, ramp: "@armor", profile: "dome", height: 215 },
          eyeDot: { type: "draw.rect", x: 8, y: 12, w: 2, h: 2, color: "@eye", height: 250 },
          merged: { type: "composite.layers", layers: ["stoneBlock", "armorBlock", "eyeDot"] },
          shaded: { type: "pixel.shade", in: "merged", materials: { "@stone": "matte", "@armor": "chrome" } },
          weathered: { type: "pixel.weather", in: "shaded", ...weatherNode },
          out: { type: "output.sheet", in: "weathered" },
        },
      });

    // ベース（amount=0 で未改変）
    const baseBuf = renderGraph(compileGraphText(makeGraph({ mode: "wear", amount: 0 })).graph!).frames[0]!;

    const cases: Array<Record<string, unknown>> = [
      { mode: "wear", maskRamp: "@armor", amount: 0.75, seed: 3 },
      { mode: "accumulate", maskRamp: "@stone", ramp: "@moss", amount: 0.85, thickness: 3, drip: 0.6, seed: 7 },
      { mode: "grime", maskRamp: "@stone", amount: 0.75, thickness: 2, bottomBias: 0.85, seed: 11 },
      { mode: "cracks", maskRamp: "@stone", amount: 0.75, thickness: 2, highlightEdge: true, seed: 13 },
      ...WEATHER_TEXTURES.map((tex) => ({ mode: "microTex", texture: tex, maskRamp: "@stone", amount: 0.7, seed: 19 })),
    ];

    for (const cfg of cases) {
      const compiled = compileGraphText(makeGraph(cfg));
      expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
      const bufA = renderGraph(compiled.graph!).frames[0]!;
      const bufB = renderGraph(compiled.graph!).frames[0]!;

      // 0 バイト決定性
      expect(bufA.rgba).toEqual(bufB.rgba);

      let changedInTarget = 0;
      let changedOutsideMask = 0;
      for (let y = 0; y < 32; y++) {
        for (let x = 0; x < 32; x++) {
          const idx = y * 32 + x;
          const p4 = idx * 4;
          // シルエット完全一致 & 半透明ゼロ
          expect(bufA.rgba[p4 + 3]).toBe(baseBuf.rgba[p4 + 3]);
          expect(bufA.rgba[p4 + 3] === 0 || bufA.rgba[p4 + 3] === 255).toBe(true);

          const diff =
            bufA.rgba[p4] !== baseBuf.rgba[p4] ||
            bufA.rgba[p4 + 1] !== baseBuf.rgba[p4 + 1] ||
            bufA.rgba[p4 + 2] !== baseBuf.rgba[p4 + 2];
          if (diff) {
            const targetIsArmor = cfg.maskRamp === "@armor";
            if ((targetIsArmor && x >= 16) || (!targetIsArmor && x < 16)) changedInTarget++;
            else changedOutsideMask++;
          }
        }
      }
      // 明示色（目）保護
      const eyeIdx = (12 * 32 + 8) * 4;
      expect([bufA.rgba[eyeIdx], bufA.rgba[eyeIdx + 1], bufA.rgba[eyeIdx + 2]]).toEqual([255, 34, 102]);
      // maskRamp 内のみ変化し、対象外ランプは 0px 変化
      expect(changedInTarget, `expected weathering change for ${JSON.stringify(cfg)}`).toBeGreaterThan(0);
      expect(changedOutsideMask, `maskRamp leaked for ${JSON.stringify(cfg)}`).toBe(0);
    }
  });
});
