import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleMcpRequest } from "../src/mcp";
import { allSettledOrThrow, runCliAsync } from "./helpers/run-cli";

const ROOT = join(__dirname, "../../..");
const EXAMPLES = join(ROOT, "examples");
const SAMPLES = join(ROOT, "samples");
const CLI = join(ROOT, "packages/cli/dist/pxgraph.js");
const RUNTIME_IIFE = join(ROOT, "packages/runtime/dist/pxgraph-runtime.iife.js");
const CAPTURE_DIR = process.env.CAPTURE_PHASE14_SHOTS ? join(ROOT, "out/phase14") : null;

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

describe("Phase 14 CLI & Runtime E2E: Voxel, Sprite Stack, 4-Dir RPG, Events & PxSpriteStack", () => {
  let workDir: string;
  let browser: Browser;

  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-phase14-"));
    if (CAPTURE_DIR) mkdirSync(CAPTURE_DIR, { recursive: true });
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
    rmSync(workDir, { recursive: true, force: true });
  });

  it("renders all 4 Phase 14 showcases with 100/100 S, --strict 0 warnings, 0-byte determinism, and passes 41-preset audit", async () => {
    const [auditRaw] = await allSettledOrThrow([
      runCliAsync(["audit", SAMPLES, "--json"]),
      ...(["voxel-tank", "voxel-chest-stack", "hero-4dir", "alchemy-flask-banner"] as const).map(async (name) => {
        const full = join(EXAMPLES, `${name}.px.json`);
        const outA = join(workDir, `${name}-a`);
        const outB = join(workDir, `${name}-b`);
        const [, , scRaw] = await allSettledOrThrow([
          runCliAsync(["render", full, "--out", outA, "--strict"], { poolGroup: "detA" }),
          runCliAsync(["render", full, "--out", outB, "--strict"], { poolGroup: "detB" }),
          runCliAsync(["score", full, "--json"]),
        ] as const);
        expect(readFileSync(join(outA, `${name}.sheet.png`)).equals(readFileSync(join(outB, `${name}.sheet.png`)))).toBe(true);

        const sc = JSON.parse(scRaw) as { total: number; grade: string };
        expect(sc.total).toBe(100);
        expect(sc.grade).toBe("S");
      }),
    ] as const);

    const audit = JSON.parse(auditRaw) as {
      count: number;
      totalErrors: number;
      avgScore: number;
    };
    expect(audit.count).toBeGreaterThanOrEqual(41);
    expect(audit.totalErrors).toBe(0);
    expect(audit.avgScore).toBeGreaterThanOrEqual(96);
  });

  it("exports 4-dir RPG Maker native 3x4 sheet, wardrobe --directions (12/12 100S), frame events JSON/Unity, and MCP direction", async () => {
    const dirOutA = join(workDir, "dir-a");
    const dirOutB = join(workDir, "dir-b");
    const atkOut = join(workDir, "atk-events");
    const wdOut = join(workDir, "wardrobe-4dir");

    const [, , , wdStdout] = await allSettledOrThrow([
      runCliAsync(["render", "examples/hero-4dir.px.json", "--clip", "walk", "--all-directions", "--format", "rpgmaker", "--out", dirOutA], { poolGroup: "detA" }),
      runCliAsync(["render", "examples/hero-4dir.px.json", "--clip", "walk", "--all-directions", "--format", "rpgmaker", "--out", dirOutB], { poolGroup: "detB" }),
      runCliAsync(["render", "examples/hero-4dir.px.json", "--clip", "attack", "--direction", "right", "--format", "sheet,unity", "--out", atkOut]),
      runCliAsync(["wardrobe", "examples/hero-4dir.px.json", "--directions", "--out", wdOut, "--json"]),
    ] as const);

    expect(readFileSync(join(dirOutA, "$hero-4dir.png")).equals(readFileSync(join(dirOutB, "$hero-4dir.png")))).toBe(true);
    const rpgMeta = JSON.parse(readFileSync(join(dirOutA, "hero-4dir.rpgmaker.json"), "utf8")) as {
      native4Dir: boolean;
      rows: Array<{ direction: string; flipX: boolean }>;
    };
    expect(rpgMeta.native4Dir).toBe(true);
    expect(rpgMeta.rows.map((r) => r.direction)).toEqual(["down", "left", "right", "up"]);
    expect(rpgMeta.rows.every((r) => r.flipX === false)).toBe(true);
    expect(existsSync(join(dirOutA, "hero-4dir.directions.contact.png"))).toBe(true);

    // Attack clip events exported into .events.json, .sheet.json, and .unity.json
    const evDoc = JSON.parse(readFileSync(join(atkOut, "hero-4dir.events.json"), "utf8")) as {
      direction: string;
      events: Array<{ frame: number; name: string; pos?: [number, number] }>;
    };
    expect(evDoc.direction).toBe("right");
    expect(evDoc.events.map((e) => e.name)).toEqual(["sfx_slash", "fx_spawn", "hitstop"]);
    expect(evDoc.events.find((e) => e.name === "sfx_slash")?.pos).toBeDefined();

    const unityDoc = JSON.parse(readFileSync(join(atkOut, "hero-4dir.unity.json"), "utf8")) as {
      events?: Array<{ name: string }>;
    };
    expect(unityDoc.events?.length).toBe(3);

    // Wardrobe --directions 4x3 = 12 patterns all 100S
    const wdJson = JSON.parse(wdStdout) as { rows: number; cols: number; entries: number };
    expect(wdJson.rows).toBe(4);
    expect(wdJson.cols).toBe(3);
    expect(wdJson.entries).toBe(12);
    const wdCat = JSON.parse(readFileSync(join(wdOut, "hero-4dir-wardrobe.json"), "utf8")) as {
      entries: Array<{ score: number; grade: string }>;
    };
    expect(wdCat.entries.length).toBe(12);
    expect(wdCat.entries.every((e) => e.score === 100 && e.grade === "S")).toBe(true);

    // MCP px_render supports direction + returns events
    const mcpRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 42,
      method: "tools/call",
      params: { name: "px_render", arguments: { file: join(EXAMPLES, "hero-4dir.px.json"), clip: "attack", direction: "up" } },
    }) as { result: { isError?: boolean; content: Array<{ type: string; text?: string }> } };
    expect(mcpRes.result.isError).toBeUndefined();
    expect(mcpRes.result.content.some((c) => c.type === "image")).toBe(true);
    const mcpText = JSON.parse(mcpRes.result.content.find((c) => c.type === "text")!.text!) as {
      direction: string;
      events: Array<{ name: string }>;
    };
    expect(mcpText.direction).toBe("up");
    expect(mcpText.events.length).toBe(3);
  });

  it("renders PxSpriteStack 360-degree stacked chest & PxModularSprite frame event dispatch in Chromium", async () => {
    const rtDir = join(workDir, "runtime-p14");
    mkdirSync(rtDir, { recursive: true });

    // Generate a 12-slice Sprite Stacking chest sheet using pixel.stack (mode="slices")
    const origChest = JSON.parse(readFileSync(join(EXAMPLES, "voxel-chest-stack.px.json"), "utf8")) as {
      palette: Record<string, unknown>;
      params: Record<string, unknown>;
      nodes: { chestStack: Record<string, unknown> };
    };
    const slicesDoc = {
      version: 1,
      style: "./pxgraph.style.json",
      canvas: { size: [72, 54], frames: 1, fps: 8, loop: false },
      palette: origChest.palette,
      params: origChest.params,
      nodes: {
        chestStack: { ...origChest.nodes.chestStack, mode: "slices", yaw: 0 },
        out: { type: "output.sheet", in: "chestStack" },
      },
    };
    const slicesGraph = join(rtDir, "chest-slices.px.json");
    copyFileSync(join(EXAMPLES, "pxgraph.style.json"), join(rtDir, "pxgraph.style.json"));
    writeFileSync(slicesGraph, JSON.stringify(slicesDoc, null, 2), "utf8");
    const sliceRun = runCli(["render", slicesGraph, "--out", rtDir]);
    expect(sliceRun.status, sliceRun.stderr).toBe(0);

    // Also render hero-base slots + hero-4dir attack events for event-dispatch showcase
    expect(runCli(["render", "examples/hero-base.px.json", "--split-slots", "--out", rtDir]).status).toBe(0);
    expect(runCli(["render", "examples/hero-4dir.px.json", "--clip", "attack", "--direction", "right", "--out", rtDir]).status).toBe(0);
    copyFileSync(RUNTIME_IIFE, join(rtDir, "pxgraph-runtime.iife.js"));

    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 18px; background: #10131c; color: #e6ecf8; font-family: monospace; }
  h1 { margin: 0 0 12px; font-size: 16px; color: #8ad8ff; }
  .grid { display: grid; grid-template-columns: 1.35fr 1fr; gap: 14px; }
  .card { background: #181d2a; border: 1px solid #303a52; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
  .title { font-size: 12px; color: #9cb2d6; }
  canvas { image-rendering: pixelated; border: 1px solid #2b344a; background: #0d1018; }
  .meta { font-size: 11px; color: #7ae6a8; }
</style>
</head>
<body>
  <h1>@pxgraph/runtime Phase 14 — PxSpriteStack 360° &amp; Frame Event Dispatch</h1>
  <div class="grid">
    <div class="card">
      <div class="title">1. PxSpriteStack (12 slices @ 0° / 35° / 95° / 160° / 235° real-time Canvas2D)</div>
      <canvas id="stack-cv" width="440" height="170" style="width:440px;height:170px;"></canvas>
      <div id="meta-stack" class="meta"></div>
    </div>
    <div class="card">
      <div class="title">2. PxModularSprite Frame Events (sfx_slash / fx_spawn / hitstop @ socket)</div>
      <canvas id="ev-cv" width="280" height="170" style="width:280px;height:170px;"></canvas>
      <div id="meta-ev" class="meta"></div>
    </div>
  </div>
  <script src="/pxgraph-runtime.iife.js"></script>
  <script>
    function loadImg(url) {
      return new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = () => rej(new Error("load fail: " + url));
        img.src = url;
      });
    }
    window.__runP14 = async () => {
      const [sliceImg, cape, body, armor, weapon, sockets, evDoc] = await Promise.all([
        loadImg("/chest-slices.sheet.png"),
        loadImg("/slots/cape.sheet.png"),
        loadImg("/slots/body.sheet.png"),
        loadImg("/slots/armor.sheet.png"),
        loadImg("/slots/weapon.sheet.png"),
        fetch("/hero-base.sockets.json").then((r) => r.json()),
        fetch("/hero-4dir.events.json").then((r) => r.json()),
      ]);

      // 1. PxSpriteStack 5 angles + source slice strip inset
      const scv = document.getElementById("stack-cv");
      const sctx = scv.getContext("2d");
      sctx.fillStyle = "#121624";
      sctx.fillRect(0, 0, scv.width, scv.height);

      const stack = new PxRuntime.PxSpriteStack({ image: sliceImg, sliceSize: 18, slices: 12, columns: 4 });
      const angles = [0, 35, 95, 160, 235];
      angles.forEach((ang, i) => {
        const cx = 48 + i * 84;
        stack.draw(sctx, cx, 118, ang, { scale: 2.5, layerSpacing: 1.0, squashY: 0.62 });
        sctx.fillStyle = "#9cb2d6";
        sctx.font = "11px monospace";
        sctx.fillText(ang + "deg", cx - 16, 152);
      });
      document.getElementById("meta-stack").textContent = "PxSpriteStack · slices=12 · 5 angles rendered";

      // 2. PxModularSprite event dispatch
      const ecv = document.getElementById("ev-cv");
      const ectx = ecv.getContext("2d");
      ectx.fillStyle = "#121624";
      ectx.fillRect(0, 0, ecv.width, ecv.height);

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
        events: evDoc.events,
      });

      const firedLog = [];
      hero.onEvent((ev) => {
        firedLog.push(ev);
        if (ev.worldX !== undefined && ev.worldY !== undefined) {
          ectx.strokeStyle = ev.name === "fx_spawn" ? "#ffe066" : "#58e0f8";
          ectx.lineWidth = 2;
          ectx.beginPath();
          ectx.arc(ev.worldX, ev.worldY, ev.name === "fx_spawn" ? 12 : 7, 0, Math.PI * 2);
          ectx.stroke();
        }
      });

      for (let f = 0; f < 4; f++) {
        const wx = 44 + f * 64;
        const wy = 130;
        hero.draw(ectx, wx, wy, f, { scale: 2, flipX: false });
        hero.dispatchFrameEvents(f, wx, wy, { scale: 2, flipX: false });
        ectx.fillStyle = "#9cb2d6";
        ectx.font = "11px monospace";
        ectx.fillText("F" + f, wx - 6, 152);
      }

      document.getElementById("meta-ev").textContent = "events fired: " + firedLog.map((e) => e.name + "@F" + e.frame).join(", ");

      // Pixel check
      const d = sctx.getImageData(0, 0, scv.width, scv.height).data;
      let nonBg = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] !== 18 || d[i + 1] !== 22 || d[i + 2] !== 36) nonBg++;
      }
      return { nonBg, fired: firedLog };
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

    const page = await browser.newPage({ viewport: { width: 840, height: 355 } });
    const consoleErrors: string[] = [];
    page.on("pageerror", (e) => consoleErrors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text());
    });
    try {
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
      const res = (await page.evaluate(() => (globalThis as unknown as { __runP14: () => Promise<unknown> }).__runP14())) as {
        nonBg: number;
        fired: Array<{ name: string; frame: number; worldX?: number; worldY?: number }>;
      };
      expect(res.nonBg).toBeGreaterThan(3000);
      expect(res.fired.map((e) => e.name)).toEqual(["sfx_slash", "fx_spawn", "hitstop"]);
      expect(res.fired.find((e) => e.name === "fx_spawn")?.worldX).toBeDefined();
      expect(consoleErrors).toEqual([]);

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "runtime-stack-events.png") });
      }
    } finally {
      await page.close();
      await new Promise<void>((ok) => srv.close(() => ok()));
    }
  });
});
