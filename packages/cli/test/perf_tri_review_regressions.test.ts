import {
  PixelBuffer,
  applyGradeToBuffer,
  compileGraphText,
  compileSceneText,
  composeScene,
  createSceneChannelCache,
  renderGraph,
  type LoadedSceneAsset,
} from "@pxgraph/core";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cmdCompose } from "../src/compose";
import { encodeGif } from "../src/gif";
import {
  EXAMPLES_DIR,
  REPO_ROOT,
  allSettledOrThrow,
  runCliAsync,
  runCliSubprocess,
  shutdownCliWorkers,
} from "./helpers/run-cli";

const tempDirs: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Performance Optimization Tri-Review Regressions", () => {
  it("grade.ts: clears rampId=0 on cache hits so downstream pixel.shade and selective outline stay 0-byte equivalent", () => {
    // 1. Direct PixelBuffer unit check: identical repeated pixels must all have rampId cleared to 0
    const buf = new PixelBuffer(4, 1);
    for (let x = 0; x < 4; x++) {
      buf.setPixel(x, 0, [200, 80, 60, 255], 1);
    }
    const graded = applyGradeToBuffer(buf, { preset: "moonlight", strength: 1 });
    expect(Array.from(graded.rampId)).toEqual([0, 0, 0, 0]);

    // 2. Full graph check: ramp-filled shape -> pixel.grade -> pixel.shade + selective pixel.outline
    // Every interior pixel of the same pre-grade color must receive identical graded + shaded + outlined RGB
    const graphJson = JSON.stringify({
      version: 1,
      canvas: { size: [16, 16], frames: 1, fps: 8, loop: false, tile: false },
      palette: {
        ink: "#181425",
        body: ["#3a1e2e", "#8a2846", "#d84c56", "#ff9680"],
      },
      nodes: {
        shape: { type: "draw.rect", x: 3, y: 3, w: 10, h: 10, ramp: "@body" },
        graded: { type: "pixel.grade", in: "shape", preset: "moonlight", strength: 1 },
        shaded: { type: "pixel.shade", in: "graded", light: [-1, -1] },
        outlined: { type: "pixel.outline", in: "shaded", mode: "selective", connectivity: 4, color: "@ink" },
        out: { type: "output.sheet", in: "outlined" },
      },
    });
    const compiled = compileGraphText(graphJson);
    expect(compiled.issues).toEqual([]);
    const rendered = renderGraph(compiled.graph!);
    const frame = rendered.frames[0]!;
    // All interior pixels of the uniform rect (x in 4..11, y in 4..11) must share identical RGBA (no 1px rampId anomaly at (3,3)/(4,4))
    const refIdx = (5 * 16 + 5) * 4;
    const refRgb = [frame.rgba[refIdx], frame.rgba[refIdx + 1], frame.rgba[refIdx + 2], frame.rgba[refIdx + 3]];
    for (let y = 5; y <= 10; y++) {
      for (let x = 5; x <= 10; x++) {
        const p = (y * 16 + x) * 4;
        expect([frame.rgba[p], frame.rgba[p + 1], frame.rgba[p + 2], frame.rgba[p + 3]]).toEqual(refRgb);
      }
    }
    // All outer border pixels along the top edge (x in 4..11, y=2) must share identical outline color
    const topRef = (2 * 16 + 5) * 4;
    const topRgb = [frame.rgba[topRef], frame.rgba[topRef + 1], frame.rgba[topRef + 2], frame.rgba[topRef + 3]];
    for (let x = 4; x <= 11; x++) {
      const p = (2 * 16 + x) * 4;
      expect([frame.rgba[p], frame.rgba[p + 1], frame.rgba[p + 2], frame.rgba[p + 3]]).toEqual(topRgb);
    }
  });

  it("scene/compose.ts: recomputes derived channels when caller mutates asset without session channelCache, and shares safely with explicit channelCache", () => {
    const sceneText = JSON.stringify({
      version: 1,
      canvas: { size: [32, 32], frames: 1, fps: 8, loop: false, tileSize: 16 },
      lighting: { enabled: false },
      entities: [{ id: "e1", graph: "a.px.json", x: 0, y: 0, anchor: "top-left" }],
    });
    const compiled = compileSceneText(sceneText);
    expect(compiled.scene).toBeDefined();

    const frame = new PixelBuffer(2, 2);
    frame.setPixel(0, 0, [255, 0, 0, 255]);
    const asset: LoadedSceneAsset = {
      graphPath: "/virtual/a.px.json",
      width: 2,
      height: 2,
      frames: 1,
      fps: 8,
      loop: false,
      anchor: [0, 0],
      render: {
        frames: [frame],
        sheet: {
          nodeId: "out",
          buffer: frame,
          scale: 1,
          paddingPx: 0,
          columns: 1,
          rects: [[0, 0, 2, 2]],
          normal: false,
          normalStrength: 1.8,
          emissive: false,
          specular: false,
        },
        hasSheetOutput: true,
        diagnostics: { frames: [], totalColors: 1, allColorsHex: ["#ff0000"], warnings: [] },
      },
    };

    const r1 = composeScene(compiled.scene!, () => asset);
    expect(r1.emissiveFrames[0]!.rgba[3]).toBe(0);

    // Mutate source buffer's emissiveMap on the same LoadedSceneAsset object
    frame.emissiveMap[0] = 255;
    const r2 = composeScene(compiled.scene!, () => asset);
    expect(Array.from(r2.emissiveFrames[0]!.rgba.subarray(0, 4))).toEqual([255, 0, 0, 255]);

    // Explicit opt-in session channelCache still produces identical output on immutable assets
    const sessionCache = createSceneChannelCache();
    const r3 = composeScene(compiled.scene!, () => asset, { channelCache: sessionCache });
    const r4 = composeScene(compiled.scene!, () => asset, { channelCache: sessionCache });
    expect(Buffer.from(r3.frames[0]!.rgba).equals(Buffer.from(r4.frames[0]!.rgba))).toBe(true);
    expect(Array.from(r4.emissiveFrames[0]!.rgba.subarray(0, 4))).toEqual([255, 0, 0, 255]);
  });

  it("compose.ts: structured cache key prevents delimiter collision between set params (borderPx=2&slice=6)", () => {
    const tmp = makeTmp("pxgraph-tri-compose-key-");
    const uiPanel = join(EXAMPLES_DIR, "ui-panel.px.json");
    // 2 通りのパス表記で同一実ファイルを指しつつ、区切り文字を含む不正値でキャッシュ衝突が起きないことを検証
    const uiPanelAlt = `${EXAMPLES_DIR}/./ui-panel.px.json`;
    const scenePath = join(tmp, "collide.scene.px.json");
    writeFileSync(
      scenePath,
      JSON.stringify({
        version: 1,
        canvas: { size: [64, 64], frames: 1, fps: 8, loop: false, tileSize: 16 },
        entities: [
          { id: "valid", graph: uiPanel, x: 0, y: 0, anchor: "top-left", set: { borderPx: 2, slice: 6 } },
          { id: "invalid", graph: uiPanelAlt, x: 16, y: 0, anchor: "top-left", set: { borderPx: "2&slice=6" } },
        ],
      }),
      "utf8",
    );
    const outDir = join(tmp, "out");
    const code = cmdCompose([scenePath, "--out", outDir]);
    expect(code).toBe(1);
  });

  it("gif.ts: handles non-integer scales and heterogeneous frame dimensions via fallback cleanly", () => {
    const f1 = new PixelBuffer(2, 2);
    f1.setPixel(0, 0, [255, 0, 0, 255]);
    f1.setPixel(1, 1, [0, 255, 0, 255]);
    const fracGif = encodeGif([f1], 8, 1.5, null, true);
    expect(fracGif.subarray(0, 6).toString("latin1")).toBe("GIF89a");

    const f2 = new PixelBuffer(1, 4);
    f2.setPixel(0, 0, [0, 0, 255, 255]);
    const heteroGif = encodeGif([f1, f2], 8, 2, [10, 10, 10, 255], true);
    expect(heteroGif.subarray(0, 6).toString("latin1")).toBe("GIF89a");
  });

  it("run-cli.ts & main.ts: enforces timeout/maxBuffer, shuts down queued pools without respawning, and never truncates large piped CLI output", async () => {
    // 1. maxBuffer enforcement
    await expect(runCliAsync(["nodes"], { maxBuffer: 16 })).rejects.toThrow(/maxBuffer/);

    // 2. timeout enforcement
    await expect(runCliAsync(["audit", EXAMPLES_DIR, "--json"], { timeout: 1, poolGroup: "timeoutTest" })).rejects.toThrow(
      /timed out/,
    );
    shutdownCliWorkers("timeoutTest");

    // 3. shutdown() rejects ALL queued jobs and does not respawn replacement workers
    const grp = "shutdownQueueTest";
    const jobs = Array.from({ length: 6 }, () => runCliAsync(["nodes"], { poolGroup: grp }));
    shutdownCliWorkers(grp);
    const settled = await Promise.allSettled(jobs);
    expect(settled.every((r) => r.status === "rejected")).toBe(true);

    // 4. Standalone piped CLI output > 64KB (nodes --markdown) is NOT truncated by process.exitCode
    const [subOut, workerOut] = await allSettledOrThrow([
      runCliSubprocess(["nodes", "--markdown"]),
      runCliAsync(["nodes", "--markdown"]),
    ] as const);
    expect(Buffer.byteLength(subOut, "utf8")).toBeGreaterThan(150_000);
    expect(subOut).toBe(workerOut);

    // 5. build.mjs mode stamp exists and reflects production mode after normal build
    const stampPath = join(REPO_ROOT, "packages/cli/dist/.build-mode");
    expect(existsSync(stampPath)).toBe(true);
    expect(readFileSync(stampPath, "utf8").trim()).toBe("prod");
  });
});
