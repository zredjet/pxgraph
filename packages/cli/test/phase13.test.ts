import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { openE2EPage } from "./helpers/shared-browser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEditorServer } from "../src/editor/server";
import { parseAsepriteBinary } from "../src/import";
import { handleMcpRequest } from "../src/mcp";
import { decodePng } from "../src/png";

const ROOT = join(__dirname, "../../..");
const EXAMPLES = join(ROOT, "examples");
const DIST = join(ROOT, "packages/cli/dist");
const CLI = join(DIST, "pxgraph.js");
const RUNTIME_IIFE = join(ROOT, "packages/runtime/dist/pxgraph-runtime.iife.js");
const CAPTURE_DIR = process.env.CAPTURE_PHASE13_SHOTS ? join(ROOT, "out/phase13") : null;

function runCli(args: string[], cwd = ROOT): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    return { status: err.status ?? 1, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
  }
}

describe("Phase 13: Studio Full Round-Trip, CI Diff, Retro VRAM, MCP v2, Runtime SDK & Editor v2", () => {
  let workDir: string;
  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-phase13-"));
    if (CAPTURE_DIR) mkdirSync(CAPTURE_DIR, { recursive: true });
  });

  afterAll(async () => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("exports native .aseprite binary deterministically with layers/tags and round-trips with 0px diff", () => {
    const outA = join(workDir, "ase-a");
    const outB = join(workDir, "ase-b");
    const rA = runCli(["render", "examples/hero-base.px.json", "--all-clips", "--format", "aseprite-bin", "--out", outA]);
    const rB = runCli(["render", "examples/hero-base.px.json", "--all-clips", "--format", "aseprite-bin", "--out", outB]);
    expect(rA.status).toBe(0);
    expect(rB.status).toBe(0);

    const binA = readFileSync(join(outA, "hero-base.aseprite"));
    const binB = readFileSync(join(outB, "hero-base.aseprite"));
    expect(binA.length).toBeGreaterThan(256);
    // 0-byte determinism
    expect(binA.equals(binB)).toBe(true);

    // Binary structure: 4 modular slot layers + Composite layer, 4 clip tags, 24 frames
    const parsed = parseAsepriteBinary(binA);
    expect(parsed.width).toBe(40);
    expect(parsed.height).toBe(40);
    expect(parsed.frames).toBe(24);
    expect(parsed.layers.map((l) => l.name)).toEqual(["cape", "body", "armor", "weapon", "Composite"]);
    expect(parsed.tags.map((t) => t.name)).toEqual(["idle", "walk", "attack", "cast"]);

    // Full round-trip: import-aseprite -> render --all-clips -> pixel-exact match!
    const rtGraph = join(workDir, "ase-rt/roundtrip.px.json");
    const imp = runCli(["import-aseprite", join(outA, "hero-base.aseprite"), "--out", rtGraph]);
    expect(imp.status).toBe(0);
    const rtOut = join(workDir, "ase-rt-render");
    const ren = runCli(["render", rtGraph, "--all-clips", "--out", rtOut]);
    expect(ren.status).toBe(0);

    const origSheet = decodePng(readFileSync(join(outA, "hero-base.clips.sheet.png")));
    const rtSheet = decodePng(readFileSync(join(rtOut, "roundtrip.clips.sheet.png")));
    expect(rtSheet.width).toBe(origSheet.width);
    expect(rtSheet.height).toBe(origSheet.height);
    let diffPx = 0;
    for (let i = 0; i < origSheet.rgba.length; i += 4) {
      const oa = origSheet.rgba[i + 3]! >= 128 ? 255 : 0;
      const ra = rtSheet.rgba[i + 3]! >= 128 ? 255 : 0;
      if (oa !== ra) {
        diffPx++;
      } else if (
        oa > 0 &&
        (origSheet.rgba[i] !== rtSheet.rgba[i] ||
          origSheet.rgba[i + 1] !== rtSheet.rgba[i + 1] ||
          origSheet.rgba[i + 2] !== rtSheet.rgba[i + 2])
      ) {
        diffPx++;
      }
    }
    expect(diffPx).toBe(0);
  });

  it("runs pxgraph optimize-tiles deterministically with C header, heatmap, and --strict violation exit", () => {
    const out1 = join(workDir, "vram1");
    const out2 = join(workDir, "vram2");
    const r1 = runCli(["optimize-tiles", "examples/cliff-island-autotile.px.json", "--hardware", "snes", "--out", out1, "--json"]);
    const r2 = runCli(["optimize-tiles", "examples/cliff-island-autotile.px.json", "--hardware", "snes", "--out", out2, "--json"]);
    expect(r1.status).toBe(0);
    expect(r2.status).toBe(0);

    const report = JSON.parse(r1.stdout) as {
      ok: boolean;
      uniqueTiles: number;
      totalCells: number;
      savedPercent: number;
      reconstructionErrors: number;
      hardware: { ok: boolean; hardware: string };
    };
    expect(report.ok).toBe(true);
    expect(report.reconstructionErrors).toBe(0);
    expect(report.savedPercent).toBeGreaterThan(75);
    expect(report.hardware.ok).toBe(true);
    expect(report.hardware.hardware).toBe("snes");

    const vramPng1 = readFileSync(join(out1, "cliff-island-autotile.vram.png"));
    const vramPng2 = readFileSync(join(out2, "cliff-island-autotile.vram.png"));
    expect(vramPng1.equals(vramPng2)).toBe(true);

    const header1 = readFileSync(join(out1, "cliff-island-autotile.vram.h"), "utf8");
    const header2 = readFileSync(join(out2, "cliff-island-autotile.vram.h"), "utf8");
    expect(header1).toBe(header2);
    expect(header1).toContain("#pragma once");
    expect(header1).toContain("uint16_t");
    expect(existsSync(join(out1, "cliff-island-autotile.tilemap.json"))).toBe(true);
    expect(existsSync(join(out1, "cliff-island-autotile.vram.contact.png"))).toBe(true);

    // --strict fails when hardware rules are violated (e.g., 7-color tiles on NES 3-color limit)
    const nesStrict = runCli([
      "optimize-tiles",
      "examples/dungeon-autotile16.px.json",
      "--hardware",
      "nes",
      "--strict",
      "--out",
      join(workDir, "vram-nes-strict"),
    ]);
    expect(nesStrict.status).toBe(1);
  });

  it("runs pxgraph ci-diff for added/modified/deleted assets, generates PR Markdown + board PNG, and catches regressions", () => {
    const beforeDir = join(workDir, "ci-before");
    const afterDir = join(workDir, "ci-after");
    const diffOut = join(workDir, "ci-out");
    mkdirSync(beforeDir, { recursive: true });
    mkdirSync(afterDir, { recursive: true });

    copyFileSync(join(EXAMPLES, "pxgraph.style.json"), join(beforeDir, "pxgraph.style.json"));
    copyFileSync(join(EXAMPLES, "pxgraph.style.json"), join(afterDir, "pxgraph.style.json"));
    copyFileSync(join(EXAMPLES, "crystal-shrine.px.json"), join(beforeDir, "crystal-shrine.px.json"));
    copyFileSync(join(EXAMPLES, "crystal-shrine.px.json"), join(afterDir, "crystal-shrine.px.json"));
    copyFileSync(join(EXAMPLES, "rpg-cottage.px.json"), join(beforeDir, "rpg-cottage.px.json"));
    copyFileSync(join(EXAMPLES, "rpg-cottage.px.json"), join(afterDir, "rpg-cottage.px.json"));
    copyFileSync(join(EXAMPLES, "slime.px.json"), join(beforeDir, "slime.px.json"));
    copyFileSync(join(EXAMPLES, "storm-obelisk.px.json"), join(afterDir, "storm-obelisk.px.json"));

    const rec = runCli(["recolor", join(afterDir, "rpg-cottage.px.json"), "--hue", "45", "--write"]);
    expect(rec.status).toBe(0);

    const mdPath = join(diffOut, "pr-report.md");
    const res = runCli(["ci-diff", beforeDir, afterDir, "--out", diffOut, "--md", mdPath, "--json"]);
    expect(res.status).toBe(0);

    const rep = JSON.parse(res.stdout) as {
      ok: boolean;
      totalScanned: number;
      changedCount: number;
      regressionCount: number;
      assets: Array<{ file: string; status: string; changedPixels: number }>;
    };
    expect(rep.ok).toBe(true);
    expect(rep.totalScanned).toBe(4);
    expect(rep.changedCount).toBe(3); // modified + deleted + added
    expect(rep.regressionCount).toBe(0);
    expect(rep.assets.find((a) => a.file === "crystal-shrine.px.json")?.status).toBe("unchanged");
    expect(rep.assets.find((a) => a.file === "rpg-cottage.px.json")?.status).toBe("modified");
    expect(rep.assets.find((a) => a.file === "slime.px.json")?.status).toBe("deleted");
    expect(rep.assets.find((a) => a.file === "storm-obelisk.px.json")?.status).toBe("added");
    expect(existsSync(join(diffOut, "ci-diff.contact.png"))).toBe(true);

    const md = readFileSync(mdPath, "utf8");
    expect(md).toContain("MODIFIED");
    expect(md).toContain("ADDED");
    expect(md).toContain("DELETED");

    // Regression test with --strict: corrupt after graph so it errors
    writeFileSync(join(afterDir, "crystal-shrine.px.json"), "{ invalid json", "utf8");
    const strictRes = runCli(["ci-diff", beforeDir, afterDir, "--out", join(workDir, "ci-out-strict"), "--strict"]);
    expect(strictRes.status).toBe(1);
  });

  it("exposes all 14 MCP Server v2 tools and returns inline PNG + JSON for every new v2 tool", () => {
    const listRes = handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" }) as {
      result: { tools: Array<{ name: string }> };
    };
    const names = listRes.result.tools.map((t) => t.name);
    expect(names.length).toBeGreaterThanOrEqual(14);
    expect(names).toEqual(
      expect.arrayContaining([
        "px_sweep",
        "px_recolor",
        "px_export",
        "px_trace",
        "px_import_fx",
        "px_compose",
        "px_optimize_tiles",
      ]),
    );

    // 1. px_sweep
    const sweepRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "px_sweep", arguments: { file: join(EXAMPLES, "sword.px.json"), param: "bladeWidth", values: [2, 3, 4] } },
    }) as { result: { isError?: boolean; content: Array<{ type: string; data?: string; text?: string }> } };
    expect(sweepRes.result.isError).toBeUndefined();
    expect(sweepRes.result.content.some((c) => c.type === "image" && (c.data?.length ?? 0) > 100)).toBe(true);

    // 2. px_recolor
    const recolorOut = join(workDir, "mcp-recolor.px.json");
    const recRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "px_recolor", arguments: { file: join(EXAMPLES, "rpg-cottage.px.json"), hue: 60, outFile: recolorOut } },
    }) as { result: { isError?: boolean; content: Array<{ type: string; data?: string; text?: string }> } };
    expect(recRes.result.isError).toBeUndefined();
    expect(existsSync(recolorOut)).toBe(true);
    expect(recRes.result.content.some((c) => c.type === "image")).toBe(true);
    const recJson = JSON.parse(recRes.result.content.find((c) => c.type === "text")?.text ?? "{}") as { changedCount?: number };
    expect(recJson.changedCount).toBeGreaterThan(0);
    expect(readFileSync(recolorOut, "utf8")).not.toBe(readFileSync(join(EXAMPLES, "rpg-cottage.px.json"), "utf8"));

    // 3. px_export (aseprite-bin + ts codegen)
    const expDir = join(workDir, "mcp-export");
    const expRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "px_export",
        arguments: { file: join(EXAMPLES, "hero-base.px.json"), format: "aseprite-bin", outDir: expDir, allClips: true, codegen: "ts" },
      },
    }) as { result: { isError?: boolean; content: Array<{ type: string; text?: string }> } };
    expect(expRes.result.isError).toBeUndefined();
    expect(existsSync(join(expDir, "hero-base.aseprite"))).toBe(true);
    expect(existsSync(join(expDir, "pxgraph-catalog.ts"))).toBe(true);

    // 4. px_trace (render sword PNG first then trace)
    const traceSrcDir = join(workDir, "mcp-trace-src");
    expect(runCli(["render", "examples/sword.px.json", "--out", traceSrcDir]).status).toBe(0);
    const traceOut = join(workDir, "mcp-traced.px.json");
    const traceRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "px_trace", arguments: { pngFile: join(traceSrcDir, "sword.sheet.png"), outFile: traceOut } },
    }) as { result: { isError?: boolean; content: Array<{ type: string }> } };
    expect(traceRes.result.isError).toBeUndefined();
    expect(existsSync(traceOut)).toBe(true);
    expect(traceRes.result.content.some((c) => c.type === "image")).toBe(true);

    // 5. px_import_fx (uses PNG sheet input so it works standalone in any environment)
    const fxOut = join(workDir, "mcp-fx.px.json");
    const fxRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "px_import_fx", arguments: { input: join(traceSrcDir, "sword.sheet.png"), size: "24x24", frames: 1, outFile: fxOut } },
    }) as { result: { isError?: boolean; content: Array<{ type: string }> } };
    expect(fxRes.result.isError).toBeUndefined();
    expect(existsSync(fxOut)).toBe(true);
    expect(fxRes.result.content.some((c) => c.type === "image")).toBe(true);

    // 6. px_compose
    const compRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "px_compose", arguments: { file: join(EXAMPLES, "scenes/sanctuary-village.scene.px.json"), preset: "sunset" } },
    }) as { result: { isError?: boolean; content: Array<{ type: string }> } };
    expect(compRes.result.isError).toBeUndefined();
    expect(compRes.result.content.some((c) => c.type === "image")).toBe(true);

    // 7. px_optimize_tiles
    const optRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "px_optimize_tiles", arguments: { file: join(EXAMPLES, "cliff-island-autotile.px.json"), hardware: "snes" } },
    }) as { result: { isError?: boolean; content: Array<{ type: string; text?: string }> } };
    expect(optRes.result.isError).toBeUndefined();
    expect(optRes.result.content.some((c) => c.type === "image")).toBe(true);
    const optJson = JSON.parse(optRes.result.content.find((c) => c.type === "text")!.text!) as { hardware: { ok: boolean } };
    expect(optJson.hardware.ok).toBe(true);
  });

  it("renders real 4-channel HD-2D, PxModularSprite, PxParallaxStage & Look presets in Chromium via @pxgraph/runtime", async () => {
    const rtDir = join(workDir, "runtime-e2e");
    mkdirSync(rtDir, { recursive: true });
    expect(runCli(["render", "examples/rpg-cottage.px.json", "--out", rtDir]).status).toBe(0);
    expect(runCli(["render", "examples/hero-base.px.json", "--split-slots", "--out", rtDir]).status).toBe(0);
    expect(runCli(["render", "examples/parallax-horizon.px.json", "--out", rtDir]).status).toBe(0);
    copyFileSync(RUNTIME_IIFE, join(rtDir, "pxgraph-runtime.iife.js"));

    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 18px; background: #10131c; color: #e6ecf8; font-family: monospace; }
  h1 { margin: 0 0 12px; font-size: 16px; letter-spacing: 0.04em; color: #8ad8ff; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
  .card { background: #181d2a; border: 1px solid #303a52; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
  .title { font-size: 12px; color: #9cb2d6; }
  canvas { image-rendering: pixelated; border: 1px solid #2b344a; background: #0b0d14; }
  .meta { font-size: 11px; color: #7ae6a8; }
</style>
</head>
<body>
  <h1>@pxgraph/runtime — Zero-Dep HD-2D WebGL2 + Canvas2D SDK Showcase</h1>
  <div class="grid">
    <div class="card">
      <div class="title">1. PxHD2DRenderer (4ch Albedo/Normal/Emissive/Spec + Point Lights)</div>
      <canvas id="hd2d-gl" style="width:240px;height:240px;"></canvas>
      <div id="meta-hd2d" class="meta"></div>
    </div>
    <div class="card">
      <div class="title">2. PxModularSprite (Slots Z-Order + Live Toggle + Socket Pin)</div>
      <canvas id="mod-cv" width="120" height="80" style="width:240px;height:160px;"></canvas>
      <div id="meta-mod" class="meta"></div>
    </div>
    <div class="card">
      <div class="title">3. PxParallaxStage + Era Look Presets (Twilight -> Game Boy DMG)</div>
      <canvas id="par-cv" style="width:240px;height:108px;"></canvas>
      <canvas id="gb-cv" style="width:120px;height:120px;"></canvas>
      <div id="meta-par" class="meta"></div>
    </div>
  </div>
  <script src="/pxgraph-runtime.iife.js"></script>
  <script>
    function loadImg(url) {
      return new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = () => rej(new Error("Failed to load " + url));
        img.src = url;
      });
    }
    function cropFrame(img, fw, fh, frameIdx) {
      const c = document.createElement("canvas");
      c.width = fw; c.height = fh;
      const ctx = c.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, frameIdx * fw, 0, fw, fh, 0, 0, fw, fh);
      return c;
    }
    window.__runShowcase = async () => {
      const [sockets, parManifest] = await Promise.all([
        fetch("/hero-base.sockets.json").then((r) => r.json()),
        fetch("/parallax-horizon.parallax.json").then((r) => r.json()),
      ]);
      const [cotAlb, cotNrm, cotEmi, cotSpc, cape, body, armor, weapon] = await Promise.all([
        loadImg("/rpg-cottage.sheet.png"),
        loadImg("/rpg-cottage.normal.png"),
        loadImg("/rpg-cottage.emissive.png"),
        loadImg("/rpg-cottage.specular.png"),
        loadImg("/slots/cape.sheet.png"),
        loadImg("/slots/body.sheet.png"),
        loadImg("/slots/armor.sheet.png"),
        loadImg("/slots/weapon.sheet.png"),
      ]);
      const parLayers = await Promise.all(
        parManifest.layers.map(async (l) => ({
          name: l.name,
          speed: l.speed,
          image: cropFrame(await loadImg("/" + l.file), parManifest.size[0], parManifest.size[1], 0),
        }))
      );

      // 1. PxHD2DRenderer on 48x48 cottage frame 0 (WebGL2 preferred, Canvas2D fallback)
      const hdCanvas = document.getElementById("hd2d-gl");
      const hd = new PxRuntime.PxHD2DRenderer({ canvas: hdCanvas, width: 48, height: 48 });
      hd.render(
        {
          albedo: cropFrame(cotAlb, 48, 48, 0),
          normal: cropFrame(cotNrm, 48, 48, 0),
          emissive: cropFrame(cotEmi, 48, 48, 0),
          specular: cropFrame(cotSpc, 48, 48, 0),
        },
        {
          preset: "twilight",
          bloom: 0.85,
          lights: [
            { x: 35, y: 31, z: 6, radius: 28, color: "#ffba48", intensity: 1.5 },
            { x: 14, y: 12, z: 10, radius: 26, color: "#68c4ff", intensity: 0.9 },
          ],
        }
      );
      document.getElementById("meta-hd2d").textContent = "backend=" + hd.backend + " · 4ch · 2 lights";

      // 2. PxModularSprite: draw full gear on left, stripped cape+weapon on right, plus socket crosshair
      const modCv = document.getElementById("mod-cv");
      const mctx = modCv.getContext("2d");
      mctx.imageSmoothingEnabled = false;
      mctx.fillStyle = "#141824";
      mctx.fillRect(0, 0, 120, 80);
      const hero = new PxRuntime.PxModularSprite({
        frameWidth: 40,
        frameHeight: 40,
        frames: 6,
        slots: [
          { name: "cape", z: 0, image: cape },
          { name: "body", z: 1, image: body },
          { name: "armor", z: 2, image: armor },
          { name: "weapon", z: 3, image: weapon },
        ],
        sockets,
      });
      hero.draw(mctx, 32, 68, 1, { scale: 1, flipX: false });
      const hand = hero.getSocket("handR", 1, false);
      const beforeToggle = modCv.toDataURL();
      hero.setSlotVisible("cape", false);
      hero.setSlotVisible("weapon", false);
      hero.draw(mctx, 88, 68, 1, { scale: 1, flipX: true });
      const afterToggle = modCv.toDataURL();
      if (hand) {
        const sx = 32 - 20 + Math.round(hand.x);
        const sy = 68 - 40 + Math.round(hand.y);
        mctx.fillStyle = "#48e898";
        mctx.fillRect(sx - 2, sy, 5, 1);
        mctx.fillRect(sx, sy - 2, 1, 5);
      }
      document.getElementById("meta-mod").textContent = "slots=4 · handR=(" + (hand ? hand.x + "," + hand.y : "none") + ") · flipX=ok";

      // 3. PxParallaxStage + GB Look preset
      const parCv = document.getElementById("par-cv");
      parCv.width = parManifest.size[0];
      parCv.height = parManifest.size[1];
      const pctx = parCv.getContext("2d");
      const stage = new PxRuntime.PxParallaxStage(parLayers);
      stage.draw(pctx, 28, parCv.width, 0, 1);

      const gbCv = document.getElementById("gb-cv");
      const gbRenderer = new PxRuntime.PxHD2DRenderer({ canvas: gbCv, width: 48, height: 48, forceCpu: true });
      gbRenderer.render(
        { albedo: cropFrame(cotAlb, 48, 48, 0), normal: cropFrame(cotNrm, 48, 48, 0) },
        { preset: "day", look: "gb" }
      );
      document.getElementById("meta-par").textContent = "parallax=" + parLayers.length + " layers · look=gb DMG";

      // Verify non-empty rendered pixels
      const probe = document.createElement("canvas");
      probe.width = 48; probe.height = 48;
      const prCtx = probe.getContext("2d");
      prCtx.drawImage(hdCanvas, 0, 0);
      const data = prCtx.getImageData(0, 0, 48, 48).data;
      let litPixels = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0) litPixels++;

      return {
        backend: hd.backend,
        litPixels,
        handSocket: hand,
        slotToggleChanged: beforeToggle !== afterToggle,
      };
    };
  </script>
</body>
</html>`;
    writeFileSync(join(rtDir, "index.html"), html, "utf8");

    const mime: Record<string, string> = {
      ".html": "text/html; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".png": "image/png",
    };
    const srv = createServer((req, res) => {
      const pathPart = (req.url ?? "/").split("?")[0]!;
      const rel = pathPart === "/" ? "index.html" : pathPart.replace(/^\/+/, "");
      const full = resolve(rtDir, rel);
      if (!full.startsWith(rtDir) || !existsSync(full)) {
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      res.setHeader("Content-Type", mime[extname(full)] ?? "application/octet-stream");
      res.end(readFileSync(full));
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", () => ok()));
    const port = (srv.address() as { port: number }).port;

    let e2eRuntime: Awaited<ReturnType<typeof openE2EPage>> | null = null;
    try {
      e2eRuntime = await openE2EPage({ viewport: { width: 860, height: 420 } });
      const page = e2eRuntime.page;
      const consoleErrors: string[] = [];
      page.on("pageerror", (e) => consoleErrors.push(e.message));
      page.on("console", (m) => {
        if (m.type() === "error") consoleErrors.push(m.text());
      });
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
      const res = (await page.evaluate(() => (globalThis as unknown as { __runShowcase: () => Promise<unknown> }).__runShowcase())) as {
        backend: string;
        litPixels: number;
        handSocket: { x: number; y: number } | null;
        slotToggleChanged: boolean;
      };
      expect(["webgl2", "canvas2d"]).toContain(res.backend);
      expect(res.litPixels).toBeGreaterThan(400);
      expect(res.handSocket).toBeTruthy();
      expect(res.slotToggleChanged).toBe(true);
      expect(consoleErrors).toEqual([]);

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "runtime-demo.png") });
      }
    } finally {
      await e2eRuntime?.close();
      await new Promise<void>((ok) => srv.close(() => ok()));
    }
  });

  it("supports GUI Editor v2 gizmo drag CST writeback, dual-color onion skin, 1:1 lineup canvas, and extends inheritance", async () => {
    const edDir = join(workDir, "editor-v2");
    mkdirSync(edDir, { recursive: true });
    for (const f of [
      "pxgraph.style.json",
      "hero-base.px.json",
      "hero-mage.px.json",
      "hero-rogue.px.json",
      "rpg-cottage.px.json",
      "waving-banner.px.json",
    ]) {
      copyFileSync(join(EXAMPLES, f), join(edDir, f));
    }

    const heroFile = join(edDir, "hero-base.px.json");
    const server = await startEditorServer({ file: heroFile, port: 0, bundleDir: DIST });
    let e2eEditor: Awaited<ReturnType<typeof openE2EPage>> | null = null;
    const errors: string[] = [];

    try {
      e2eEditor = await openE2EPage({ viewport: { width: 1360, height: 860 } });
      const page = e2eEditor.page;
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(server.url, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-testid="btn-gizmos"]');

      // 1. Toggle Gizmos + Onion skin and verify rig/IK/socket/hitbox/anchor handles render
      await page.click('[data-testid="btn-gizmos"]');
      await page.waitForSelector('[data-testid="gizmos-overlay"]');
      expect(await page.locator('[data-testid="gizmo-bone-torso"]').isVisible()).toBe(true);
      expect(await page.locator('[data-testid="gizmo-ik-elbowR"]').isVisible()).toBe(true);
      expect(await page.locator('[data-testid="gizmo-socket-handR"]').isVisible()).toBe(true);
      expect(await page.locator('[data-testid="gizmo-hitbox-feet"]').isVisible()).toBe(true);
      expect(await page.locator('[data-testid="gizmo-anchor"]').isVisible()).toBe(true);

      // Enable Onion Skin too for screenshot visibility
      const onionBtn = page.getByRole("button", { name: "オニオン" });
      if (await onionBtn.isVisible()) await onionBtn.click();

      // Capture Gizmos + Dual-Color Onion Skin screenshot before drag
      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "editor-v2-gizmos.png") });
      }

      // 2. Drag anchor gizmo horizontally and verify minimal-diff CST writeback on disk
      const beforeDisk = readFileSync(heroFile, "utf8");
      const anchorBox = await page.locator('[data-testid="gizmo-anchor"]').boundingBox();
      expect(anchorBox).toBeTruthy();
      const cx = anchorBox!.x + anchorBox!.width / 2;
      const cy = anchorBox!.y + anchorBox!.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 28, cy - 12, { steps: 6 });
      await page.mouse.up();

      // Wait for debounced PUT writeback to sync to disk
      await page.waitForTimeout(550);
      const afterDisk = readFileSync(heroFile, "utf8");
      expect(afterDisk).not.toBe(beforeDisk);
      const beforeLines = beforeDisk.split("\n");
      const afterLines = afterDisk.split("\n");
      const changedLines = beforeLines.filter((l, i) => l !== afterLines[i]).length;
      expect(changedLines).toBeGreaterThanOrEqual(1);
      expect(changedLines).toBeLessThanOrEqual(2);

      // 3. Switch to 並置 1:1 Lineup Canvas tab and verify all 5 assets appear at 1:1 proportions
      await page.click('[data-testid="tab-lineup"]');
      await page.waitForSelector('[data-testid="lineup-screen"]');
      await page.waitForSelector('[data-testid="lineup-card-hero-mage.px.json"]');
      expect(await page.locator('[data-testid="lineup-card-hero-base.px.json"]').isVisible()).toBe(true);
      expect(await page.locator('[data-testid="lineup-card-hero-rogue.px.json"]').isVisible()).toBe(true);
      expect(await page.locator('[data-testid="lineup-card-rpg-cottage.px.json"]').isVisible()).toBe(true);

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "editor-v2-lineup.png") });
      }

      // 4. Click inherited child graph hero-mage.px.json -> verifies extendsGraphs loads & compiles cleanly with 0 errors
      await page.click('[data-testid="lineup-card-hero-mage.px.json"]');
      await page.waitForSelector('[data-testid="pixel-stage"]');
      await page.waitForTimeout(300);
      const badgeText = await page.locator('[data-testid="btn-issues"]').textContent();
      expect(badgeText).toContain("問題なし");
      expect(errors).toEqual([]);
    } finally {
      await e2eEditor?.close();
      await server.close();
    }
  });
});
