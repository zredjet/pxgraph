import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PixelBuffer,
  analyzeHd2dChannels,
  compileGraphText,
  critiqueRender,
  lintGraphText,
  renderGraph,
} from "@pxgraph/core";
import { cmdBuild } from "../src/build";
import { cmdCritique } from "../src/critique";
import { runLintJob } from "../src/lint";
import { makeGraphLoader, makeStyleLoader } from "../src/loaders";
import { decodePng } from "../src/png";
import { cmdRpgMakerSvActor } from "../src/features/rpgmaker/tier3";

const REPO_ROOT = resolve(__dirname, "../../..");
const EXAMPLES = join(REPO_ROOT, "examples");

const tmpDirs: string[] = [];
function makeTmpDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Phase 39 (#5): static expression validation (clamp / lerp / div-by-zero)", () => {
  it("warns on inverted clamp(const, const, expr), reversed clamp(x, max, min), out-of-range lerp, and / 0", () => {
    const graphJson = JSON.stringify({
      version: 1,
      canvas: { size: [24, 24], frames: 4, fps: 8, loop: true },
      palette: { ink: "#ffffff" },
      params: {
        spd: { type: "number", value: 2 },
      },
      vars: {
        badClampOrder: "clamp(4, 24, 12 + sin(t * TAU) * 8)",
        badClampRange: "clamp(frame * 4, 20, 4)",
        badClampDegenerate: "clamp(frame, 8, 8)",
        badLerp: "lerp(0, 10, 2)",
        badDivZero: "$spd / 0",
        goodClamp: "clamp(12 + sin(t * TAU) * 8, 4, 24)",
      },
      nodes: {
        dot: {
          type: "draw.ellipse",
          x: "$goodClamp",
          y: 8,
          w: 6,
          h: 6,
          color: "@ink",
        },
        out: { type: "output.sheet", in: "dot" },
      },
    });

    const compiled = compileGraphText(graphJson);
    expect(compiled.graph).toBeDefined();
    const codes = compiled.issues.filter((i) => i.severity === "warning").map((i) => i.code);
    expect(codes).toContain("W_EXPR_CLAMP_ORDER");
    expect(codes).toContain("W_EXPR_CLAMP_RANGE");
    expect(codes).toContain("W_EXPR_LERP_RANGE");
    expect(codes).toContain("W_EXPR_DIV_ZERO");

    // Ensure valid clamp produced zero warnings on vars.goodClamp
    const goodWarnings = compiled.issues.filter((i) => i.path.includes("goodClamp"));
    expect(goodWarnings).toHaveLength(0);

    // Also surfaced through lintGraphText and CLI runLintJob
    const lint = lintGraphText(graphJson);
    const lintCodes = lint.issues.map((i) => i.code);
    expect(lintCodes).toContain("W_EXPR_CLAMP_ORDER");
    expect(lintCodes).toContain("W_EXPR_DIV_ZERO");

    const dir = makeTmpDir("pxgraph-p39-expr-");
    const filePath = join(dir, "bad-expr.px.json");
    writeFileSync(filePath, graphJson, "utf8");
    const job = runLintJob([filePath], true);
    expect(job.ok).toBe(false);
    expect(job.totalWarnings).toBeGreaterThanOrEqual(4);
  });
});

describe("Phase 39 (#6): pattern.noise threshold/mask & L_LAYER_OCCLUDED lint", () => {
  it("supports threshold (binary alpha, no semi-alpha) and mask input while preserving threshold=0 default", () => {
    const baseSpec = {
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 1 },
      palette: {
        a: "#223344",
        stone: ["#223344", "#6688aa", "#aaccff"],
      },
      nodes: {
        shape: { type: "draw.ellipse", x: 3, y: 3, w: 10, h: 10, color: "@a" },
        noiseOpaque: { type: "pattern.noise", ramp: "@stone", scale: 2, seed: 42 },
        noiseThresh: { type: "pattern.noise", ramp: "@stone", scale: 2, seed: 42, threshold: 0.55 },
        noiseMasked: {
          type: "pattern.noise",
          mask: "shape",
          ramp: "@stone",
          scale: 2,
          seed: 42,
        },
        out: { type: "output.sheet", in: "noiseOpaque" },
      },
    };

    // 1) Default threshold=0 without mask fills 100% of pixels
    const cOpaque = compileGraphText(JSON.stringify(baseSpec));
    expect(cOpaque.graph).toBeDefined();
    const rOpaque = renderGraph(cOpaque.graph!);
    const bufOpaque = rOpaque.frames[0]!;
    let opaqueCount = 0;
    for (let i = 3; i < bufOpaque.rgba.length; i += 4) {
      if (bufOpaque.rgba[i] === 255) opaqueCount++;
    }
    expect(opaqueCount).toBe(16 * 16);

    // 2) threshold=0.55 creates crisp transparent holes with strictly 0 or 255 alpha (Pillar #6)
    const specThresh = { ...baseSpec, nodes: { ...baseSpec.nodes, out: { type: "output.sheet", in: "noiseThresh" } } };
    const cThresh = compileGraphText(JSON.stringify(specThresh));
    expect(cThresh.graph).toBeDefined();
    const rThresh = renderGraph(cThresh.graph!);
    const bufThresh = rThresh.frames[0]!;
    let tOpaque = 0;
    let tTrans = 0;
    let tSemi = 0;
    for (let i = 3; i < bufThresh.rgba.length; i += 4) {
      const a = bufThresh.rgba[i]!;
      if (a === 255) tOpaque++;
      else if (a === 0) tTrans++;
      else tSemi++;
    }
    expect(tSemi).toBe(0);
    expect(tOpaque).toBeGreaterThan(0);
    expect(tTrans).toBeGreaterThan(0);

    // 3) mask input restricts noise strictly to mask silhouette
    const specMasked = { ...baseSpec, nodes: { ...baseSpec.nodes, out: { type: "output.sheet", in: "noiseMasked" } } };
    const cMasked = compileGraphText(JSON.stringify(specMasked));
    expect(cMasked.graph).toBeDefined();
    const rMasked = renderGraph(cMasked.graph!);
    const bufMasked = rMasked.frames[0]!;
    // Corner (0,0) is outside circle(8,8,r=5) so must stay transparent
    expect(bufMasked.rgba[(0 * bufMasked.width + 0) * 4 + 3]).toBe(0);
    // Center (8,8) is inside circle so must be opaque
    expect(bufMasked.rgba[(8 * bufMasked.width + 8) * 4 + 3]).toBe(255);
  });

  it("emits L_LAYER_OCCLUDED when opaque pattern.noise covers a lower layer with normal opacity=1, and stays quiet when mitigated", () => {
    const makeGraph = (noiseExtra: Record<string, unknown>, layerExtra: Record<string, unknown> = {}) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 1 },
        palette: { bg: "#1a2b3c", grain: ["#334455", "#556677"] },
        nodes: {
          base: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "@bg" },
          noise: { type: "pattern.noise", ramp: "@grain", scale: 2, seed: 1, ...noiseExtra },
          comp: {
            type: "composite.layers",
            layers: [{ in: "base" }, { in: "noise", ...layerExtra }],
          },
          out: { type: "output.sheet", in: "comp" },
        },
      });

    // Opaque pattern.noise above base with normal blend + opacity 1 -> warns L_LAYER_OCCLUDED
    const bad = lintGraphText(makeGraph({}));
    expect(bad.issues.some((i) => i.code === "L_LAYER_OCCLUDED")).toBe(true);

    // Mitigated by threshold > 0
    expect(lintGraphText(makeGraph({ threshold: 0.4 })).issues.some((i) => i.code === "L_LAYER_OCCLUDED")).toBe(false);
    // Mitigated by mask
    expect(lintGraphText(makeGraph({ mask: "base" })).issues.some((i) => i.code === "L_LAYER_OCCLUDED")).toBe(false);
    // Mitigated by blend mode != normal
    expect(lintGraphText(makeGraph({}, { mode: "overlay" })).issues.some((i) => i.code === "L_LAYER_OCCLUDED")).toBe(false);
    // Mitigated by opacity < 1
    expect(lintGraphText(makeGraph({}, { opacity: 0.5 })).issues.some((i) => i.code === "L_LAYER_OCCLUDED")).toBe(false);
  });
});

describe("Phase 39 (#7): rpgmaker-sv-actor variants & nameTemplate", () => {
  it("emits selected variants with custom nameTemplate via CLI and pxgraph build", async () => {
    const dir = makeTmpDir("pxgraph-p39-sv-tpl-");
    const cliOut = join(dir, "cli_sv");

    expect(
      cmdRpgMakerSvActor([
        join(EXAMPLES, "rpg-sv-hero.px.json"),
        "--name",
        "Party",
        "--cell-size",
        "64",
        "--variants",
        "knight,paladin",
        "--name-template",
        "HD2D_Actor{index1}_{variant}",
        "--out",
        cliOut,
        "--no-contact",
      ]),
    ).toBe(0);

    expect(existsSync(join(cliOut, "HD2D_Actor1_knight.png"))).toBe(true);
    expect(existsSync(join(cliOut, "HD2D_Actor2_paladin.png"))).toBe(true);
    expect(existsSync(join(cliOut, "HD2D_Actor3_shadow.png"))).toBe(false);
    const png1 = decodePng(readFileSync(join(cliOut, "HD2D_Actor1_knight.png")));
    expect([png1.width, png1.height]).toEqual([576, 384]);

    // Reject unknown variant & invalid template placeholder
    expect(
      cmdRpgMakerSvActor([
        join(EXAMPLES, "rpg-sv-hero.px.json"),
        "--variants",
        "knight,nonexistent",
        "--out",
        cliOut,
      ]),
    ).toBe(1);
    expect(
      cmdRpgMakerSvActor([
        join(EXAMPLES, "rpg-sv-hero.px.json"),
        "--variants",
        "knight,paladin",
        "--name-template",
        "HD2D_{unknownVar}",
        "--out",
        cliOut,
      ]),
    ).toBe(1);

    // Build config with variants + nameTemplate + warm cache + hd2dManifest
    const cfgPath = join(dir, "pxgraph.config.json");
    writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          version: 1,
          reportDir: "./reports",
          noContact: true,
          hd2dManifest: "./data/HD2DManifest.json",
          targets: [
            {
              name: "party_sv",
              kind: "rpgmaker-sv-actor",
              atlas: "Hero",
              out: "./img/sv_actors",
              file: join(EXAMPLES, "rpg-sv-hero.px.json"),
              variants: ["knight", "shadow"],
              nameTemplate: "HD2D_{variant}",
              hd2dChannels: true,
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );
    expect(await cmdBuild([cfgPath])).toBe(0);
    expect(existsSync(join(dir, "img/sv_actors/HD2D_knight.png"))).toBe(true);
    expect(existsSync(join(dir, "img/sv_actors/HD2D_knight.normal.png"))).toBe(true);
    expect(existsSync(join(dir, "img/sv_actors/HD2D_shadow.png"))).toBe(true);
    expect(existsSync(join(dir, "img/sv_actors/HD2D_shadow.normal.png"))).toBe(true);
    // Warm cache second run succeeds and keeps manifest intact
    expect(await cmdBuild([cfgPath])).toBe(0);
    const man = JSON.parse(readFileSync(join(dir, "data/HD2DManifest.json"), "utf8")) as {
      assets: Record<string, unknown>;
    };
    expect(Object.keys(man.assets).sort()).toEqual([
      "img/sv_actors/HD2D_knight",
      "img/sv_actors/HD2D_shadow",
    ]);
  });
});

describe("Phase 39 (#8): canvas.allowEdges / allowBottomEdge & lintIgnore", () => {
  it("suppresses only allowed edges for W_CLIPPED while still catching unallowed edges", () => {
    const makeTouchingGraph = (canvasExtra: Record<string, unknown>, rect: { x: number; y: number; w: number; h: number }) =>
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 1, ...canvasExtra },
        palette: { body: "#cc6644" },
        nodes: {
          body: { type: "draw.rect", ...rect, color: "@body" },
          out: { type: "output.sheet", in: "body" },
        },
      });

    // Foot touching y=15 (bottom edge) WITHOUT allowBottomEdge -> warns W_CLIPPED
    const rDefault = renderGraph(compileGraphText(makeTouchingGraph({}, { x: 4, y: 8, w: 8, h: 8 })).graph!);
    expect(rDefault.diagnostics.warnings.some((w) => w.code === "W_CLIPPED")).toBe(true);

    // Foot touching y=15 WITH allowBottomEdge: true -> NO W_CLIPPED
    const rBottomOk = renderGraph(
      compileGraphText(makeTouchingGraph({ allowBottomEdge: true }, { x: 4, y: 8, w: 8, h: 8 })).graph!,
    );
    expect(rBottomOk.diagnostics.warnings.some((w) => w.code === "W_CLIPPED")).toBe(false);

    // Weapon touching top y=0 WITH allowBottomEdge: true -> STILL warns W_CLIPPED (top is not allowed!)
    const rTopStillWarns = renderGraph(
      compileGraphText(makeTouchingGraph({ allowBottomEdge: true }, { x: 4, y: 0, w: 8, h: 8 })).graph!,
    );
    expect(rTopStillWarns.diagnostics.warnings.some((w) => w.code === "W_CLIPPED" && w.message.includes("top"))).toBe(true);

    // Weapon touching top y=0 WITH allowEdges: ["top"] -> NO W_CLIPPED
    const rTopOk = renderGraph(
      compileGraphText(makeTouchingGraph({ allowEdges: ["top"] }, { x: 4, y: 0, w: 8, h: 8 })).graph!,
    );
    expect(rTopOk.diagnostics.warnings.some((w) => w.code === "W_CLIPPED")).toBe(false);
  });

  it("supports graph-level lintIgnore, inheritance via extends, and rejects E_* or unknown codes", () => {
    // 1) lintIgnore suppresses W_CLIPPED and W_EXPR_DIV_ZERO
    const suppressed = JSON.stringify({
      version: 1,
      lintIgnore: ["W_CLIPPED", "W_EXPR_DIV_ZERO"],
      canvas: { size: [16, 16], frames: 1, fps: 1 },
      palette: { body: "#cc6644" },
      vars: { z: "1 / 0" },
      nodes: {
        body: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "@body" },
        out: { type: "output.sheet", in: "body" },
      },
    });
    const comp = compileGraphText(suppressed);
    expect(comp.graph).toBeDefined();
    expect(comp.issues.some((i) => i.code === "W_EXPR_DIV_ZERO")).toBe(false);
    const ren = renderGraph(comp.graph!);
    expect(ren.diagnostics.warnings.some((w) => w.code === "W_CLIPPED")).toBe(false);

    // 2) Rejects E_* error code suppression
    const badErrorCode = compileGraphText(
      JSON.stringify({
        version: 1,
        lintIgnore: ["E_SCHEMA"],
        canvas: { size: [16, 16], frames: 1, fps: 1 },
        palette: { body: "#cc6644" },
        nodes: {
          body: { type: "draw.rect", x: 4, y: 4, w: 8, h: 8, color: "@body" },
          out: { type: "output.sheet", in: "body" },
        },
      }),
    );
    expect(badErrorCode.graph).toBeUndefined();
    expect(badErrorCode.issues.some((i) => i.severity === "error" && i.path === "lintIgnore[0]")).toBe(true);

    // 3) Rejects unknown code with typo suggestion
    const typoCode = compileGraphText(
      JSON.stringify({
        version: 1,
        lintIgnore: ["W_CLIPED"],
        canvas: { size: [16, 16], frames: 1, fps: 1 },
        palette: { body: "#cc6644" },
        nodes: {
          body: { type: "draw.rect", x: 4, y: 4, w: 8, h: 8, color: "@body" },
          out: { type: "output.sheet", in: "body" },
        },
      }),
    );
    expect(typoCode.graph).toBeUndefined();
    expect(typoCode.issues.some((i) => i.hint?.includes("W_CLIPPED"))).toBe(true);

    // 4) Inherits lintIgnore via extends
    const dir = makeTmpDir("pxgraph-p39-extends-");
    const parentPath = join(dir, "base.px.json");
    const childPath = join(dir, "child.px.json");
    writeFileSync(
      parentPath,
      JSON.stringify({
        version: 1,
        lintIgnore: ["W_CLIPPED"],
        canvas: { size: [16, 16], frames: 1, fps: 1 },
        palette: { body: "#cc6644" },
        nodes: {
          body: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "@body" },
          out: { type: "output.sheet", in: "body" },
        },
      }),
      "utf8",
    );
    writeFileSync(
      childPath,
      JSON.stringify({
        version: 1,
        extends: "./base.px.json",
        nodes: {},
      }),
      "utf8",
    );
    const childComp = compileGraphText(readFileSync(childPath, "utf8"), {
      basePath: childPath,
      loadGraph: (rel) => {
        const full = resolve(dir, rel);
        return existsSync(full) ? { text: readFileSync(full, "utf8"), resolvedPath: full } : { error: "not found" };
      },
    });
    expect(childComp.graph).toBeDefined();
    expect(childComp.graph!.lintIgnore).toContain("W_CLIPPED");
    expect(renderGraph(childComp.graph!).diagnostics.warnings.some((w) => w.code === "W_CLIPPED")).toBe(false);
  });
});

describe("Phase 40 (#9): 4ch HD-2D contact sheet & quality audit", () => {
  it("detects W_HD2D_EMISSIVE_FLOOD, W_HD2D_EMISSIVE_LEAK, and C_HD2D_FLAT_NORMAL accurately", () => {
    const w = 16;
    const h = 16;
    const albedo = new PixelBuffer(w, h);
    const normal = new PixelBuffer(w, h);
    const emissive = new PixelBuffer(w, h);
    const specular = new PixelBuffer(w, h);

    // 8x8 opaque sprite centered at (4..11, 4..11)
    for (let y = 4; y < 12; y++) {
      for (let x = 4; x < 12; x++) {
        albedo.setPixel(x, y, [180, 120, 90, 255]);
        normal.setPixel(x, y, [128, 128, 255, 255]); // flat normal!
        emissive.setPixel(x, y, [255, 220, 120, 255]); // 100% emissive flood!
        specular.setPixel(x, y, [200, 200, 200, 255]);
      }
    }
    // Emissive leak outside opaque albedo at (0,0)
    emissive.setPixel(0, 0, [255, 0, 255, 255]);

    const audit = analyzeHd2dChannels(albedo, normal, emissive, specular);
    expect(audit.emissiveRatio).toBeCloseTo(1, 2);
    expect(audit.emissiveAlphaLeakPixels).toBe(1);
    expect(audit.normalVarianceRatio).toBeCloseTo(0, 2);
    const codes = audit.warnings.map((wItem) => wItem.code);
    expect(codes).toContain("W_HD2D_EMISSIVE_FLOOD");
    expect(codes).toContain("W_HD2D_EMISSIVE_LEAK");

    // Flat normal finding is emitted by critiqueRender when output has normal: true and uniform flat surface
    const flatGraph = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 1, tile: true },
      palette: { flat: "#8899aa" },
      nodes: {
        box: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "@flat", profile: "flat" },
        out: { type: "output.sheet", in: "box", normal: true },
      },
    });
    const flatComp = compileGraphText(flatGraph);
    expect(flatComp.graph).toBeDefined();
    const flatCrit = critiqueRender(flatComp.graph!, renderGraph(flatComp.graph!));
    expect(flatCrit.findings.some((f) => f.code === "C_HD2D_FLAT_NORMAL")).toBe(true);
  });

  it("populates critiqueRender().hd2d and emits deterministic *.hd2d.contact.png via pxgraph critique --hd2d-channels", () => {
    const dir = makeTmpDir("pxgraph-p40-critique-");
    const outA = join(dir, "runA");
    const outB = join(dir, "runB");

    // 1) Core critiqueRender on a glowing HD-2D asset (crystal-shrine)
    const crystalPath = join(EXAMPLES, "crystal-shrine.px.json");
    const srcText = readFileSync(crystalPath, "utf8");
    const comp = compileGraphText(srcText, {
      basePath: crystalPath,
      loadStyle: makeStyleLoader(crystalPath),
      loadGraph: makeGraphLoader(crystalPath),
    });
    expect(comp.graph).toBeDefined();
    const ren = renderGraph(comp.graph!);
    const crit = critiqueRender(comp.graph!, ren);
    expect(crit.hd2d).toBeDefined();
    expect(crit.hd2d!.albedoOpaquePixels).toBeGreaterThan(0);
    expect(crit.hd2d!.emissivePixels).toBeGreaterThan(0);

    // 2) CLI `pxgraph critique --hd2d-channels --out <dir>` generates deterministic *.hd2d.contact.png
    expect(
      cmdCritique([crystalPath, "--hd2d-channels", "--out", outA]),
    ).toBe(0);
    expect(
      cmdCritique([crystalPath, "--hd2d-channels", "--out", outB]),
    ).toBe(0);

    const sheetA = join(outA, "crystal-shrine.hd2d.contact.png");
    const sheetB = join(outB, "crystal-shrine.hd2d.contact.png");
    expect(existsSync(sheetA)).toBe(true);
    expect(readFileSync(sheetA).equals(readFileSync(sheetB))).toBe(true);
    const decoded = decodePng(readFileSync(sheetA));
    expect(decoded.width).toBeGreaterThan(200);
    expect(decoded.height).toBeGreaterThan(150);

    // 3) lintIgnore suppresses W_HD2D_EMISSIVE_FLOOD in critiqueRender
    const floodGraph = JSON.stringify({
      version: 1,
      lintIgnore: ["W_HD2D_EMISSIVE_FLOOD"],
      canvas: { size: [16, 16], frames: 1, fps: 1 },
      palette: { glow: "#ffee44" },
      nodes: {
        box: { type: "draw.rect", x: 3, y: 3, w: 10, h: 10, color: "@glow" },
        em: { type: "pixel.glow", in: "box", color: "@glow", radius: 1, intensity: 1.0 },
        out: { type: "output.sheet", in: "em", emissive: true },
      },
    });
    const floodComp = compileGraphText(floodGraph);
    expect(floodComp.graph).toBeDefined();
    const floodCrit = critiqueRender(floodComp.graph!, renderGraph(floodComp.graph!));
    expect(floodCrit.hd2d).toBeDefined();
    expect(floodCrit.hd2d!.emissiveRatio).toBeGreaterThanOrEqual(0.65);
    expect(floodCrit.findings.some((f) => f.code === "W_HD2D_EMISSIVE_FLOOD")).toBe(false);
  });
});
