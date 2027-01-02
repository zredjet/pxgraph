import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { openE2EPage } from "./helpers/shared-browser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDevServer } from "../src/dev";
import { startEditorServer } from "../src/editor/server";
import { handleMcpRequest } from "../src/mcp";

const REPO_ROOT = resolve(__dirname, "../../..");
const CLI_ENTRY = join(REPO_ROOT, "packages/cli/dist/pxgraph.js");
const BUNDLE_DIR = join(REPO_ROOT, "packages/cli/dist");
const EXAMPLES = join(REPO_ROOT, "examples");
const CAPTURE_DIR = process.env.PX_PHASE16_CAPTURE_DIR;

function runCli(args: string[]): { status: number; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI_ENTRY, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  return { status: res.status ?? 1, stdout: res.stdout, stderr: res.stderr };
}

describe("Phase 16 CLI + MCP + Live HMR + Static Playground + GUI v3 E2E", () => {
  let workDir: string;
  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-p16-"));
    if (CAPTURE_DIR) mkdirSync(CAPTURE_DIR, { recursive: true });
  });

  afterAll(async () => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("exports all 6 retro ROM binaries deterministically via CLI and exposes 17 MCP tools including px_export_rom", () => {
    const outA = join(workDir, "rom-a");
    const outB = join(workDir, "rom-b");
    const rA = runCli(["export-rom", "examples/hero-base.px.json", "--target", "all", "--out", outA, "--json"]);
    const rB = runCli(["export-rom", "examples/hero-base.px.json", "--target", "all", "--out", outB, "--json"]);
    expect(rA.status).toBe(0);
    expect(rB.status).toBe(0);
    const meta = JSON.parse(rA.stdout) as { targets: Array<{ target: string; bytesTotal: number }> };
    expect(meta.targets.map((t) => t.target)).toEqual(["nes", "gb", "snes", "gba", "pico8", "playdate"]);

    for (const rel of [
      "hero-base.nes.chr",
      "hero-base.gb.2bpp",
      "hero-base.snes.4bpp",
      "hero-base.snes.pal",
      "hero-base.gba.4bpp",
      "hero-base.pico8.p8",
      "hero-base.playdate.1bit.bin",
      "hero-base.playdate.playdate.h",
      "hero-base.all-roms.contact.png",
    ]) {
      expect(existsSync(join(outA, rel))).toBe(true);
      expect(readFileSync(join(outA, rel)).equals(readFileSync(join(outB, rel)))).toBe(true);
    }

    // MCP v2+ exposes at least 17 tools including px_export_rom
    const listRes = handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" }) as {
      result: { tools: Array<{ name: string }> };
    };
    const names = listRes.result.tools.map((t) => t.name);
    expect(names.length).toBeGreaterThanOrEqual(17);
    expect(names).toContain("px_export_rom");

    const romMcpOut = join(workDir, "mcp-rom");
    const mcpRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "px_export_rom", arguments: { file: join(EXAMPLES, "rpg-cottage.px.json"), target: "snes", outDir: romMcpOut } },
    }) as { result: { isError?: boolean; content: Array<{ type: string; data?: string; text?: string }> } };
    expect(mcpRes.result.isError).toBeUndefined();
    expect(mcpRes.result.content.some((c) => c.type === "image" && (c.data?.length ?? 0) > 200)).toBe(true);
    expect(existsSync(join(romMcpOut, "rpg-cottage.4bpp"))).toBe(true);
    expect(existsSync(join(romMcpOut, "rpg-cottage.pal"))).toBe(true);
  });

  it("streams Live HMR updates via pxgraph dev + @pxgraph/runtime PxHotReload without reloading the browser page", async () => {
    const devDir = join(workDir, "dev-hmr");
    mkdirSync(devDir, { recursive: true });
    const swordPath = join(devDir, "sword.px.json");
    const gemPath = join(devDir, "gem.px.json");
    cpSync(join(EXAMPLES, "sword.px.json"), swordPath);
    cpSync(join(EXAMPLES, "gem.px.json"), gemPath);

    const server = await startDevServer({ target: devDir, port: 0 });
    let e2eDev: Awaited<ReturnType<typeof openE2EPage>> | undefined;
    try {
      e2eDev = await openE2EPage({ viewport: { width: 920, height: 520 } });
      const page = e2eDev.page;
      await page.goto(server.url, { waitUntil: "networkidle" });
      await page.waitForSelector('.card[data-asset="sword"]');
      // Wait for SSE LIVE HMR status
      await page.waitForFunction('Boolean(document.getElementById("status")?.textContent?.includes("LIVE HMR"))', {
        timeout: 8000,
      });

      // Mark page instance to prove zero full-page reload occurs
      await page.evaluate(() => {
        (globalThis as unknown as { __NO_RELOAD_TOKEN__?: string }).__NO_RELOAD_TOKEN__ = "alive";
      });

      // Modify sword.px.json on disk using pxgraph set
      const setRes = runCli(["set", swordPath, "bladeColor=#e85878"]);
      expect(setRes.status).toBe(0);

      // Wait for PxHotReload to receive asset-updated SSE event
      await page.waitForFunction(
        () => ((globalThis as unknown as { __PX_HMR_COUNT__?: number }).__PX_HMR_COUNT__ ?? 0) >= 1,
        { timeout: 8000 },
      );

      const hmrState = await page.evaluate(() => ({
        token: (globalThis as unknown as { __NO_RELOAD_TOKEN__?: string }).__NO_RELOAD_TOKEN__,
        count: (globalThis as unknown as { __PX_HMR_COUNT__?: number }).__PX_HMR_COUNT__,
        last: (globalThis as unknown as { __PX_HMR_LAST__?: { name: string } }).__PX_HMR_LAST__,
      }));
      expect(hmrState.token).toBe("alive");
      expect(hmrState.count).toBeGreaterThanOrEqual(1);
      expect(hmrState.last?.name).toBe("sword");

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "dev-hmr-live.png") });
      }
    } finally {
      await e2eDev?.close();
      await server.close();
    }
  });

  it("generates a zero-network single-file static playground HTML that compiles & edits assets offline in Chromium", async () => {
    const htmlPath = join(workDir, "playground.html");
    const res = runCli([
      "playground",
      "examples/hero-base.px.json",
      "examples/voxel-tank.px.json",
      "examples/rpg-dialogue-i18n.px.json",
      "examples/sword.px.json",
      "--out",
      htmlPath,
      "--title",
      "pxgraph Studio Playground",
    ]);
    expect(res.status).toBe(0);
    expect(existsSync(htmlPath)).toBe(true);

    const e2ePg = await openE2EPage({ viewport: { width: 1120, height: 680 } });
    const page = e2ePg.page;
    try {
    // Open directly via file:// with ZERO server and block any external network requests
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith("file://") || url.startsWith("data:")) return route.continue();
      return route.abort();
    });
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
    await page.waitForFunction(
      () => Boolean((globalThis as unknown as { __PX_PLAYGROUND_STATE__?: unknown }).__PX_PLAYGROUND_STATE__),
      { timeout: 10000 },
    );

    // Switch to voxel-tank & apply SNES era look
    await page.click('.rail-item[data-asset="voxel-tank"]');
    await page.selectOption("#selLook", "snes");
    await page.waitForFunction(
      () => {
        const st = (globalThis as unknown as { __PX_PLAYGROUND_STATE__?: { asset: string; look: string; score: number } })
          .__PX_PLAYGROUND_STATE__;
        return st?.asset === "voxel-tank" && st?.look === "snes";
      },
      { timeout: 5000 },
    );
    const st = await page.evaluate(
      () => (globalThis as unknown as { __PX_PLAYGROUND_STATE__: { asset: string; score: number; craftScore: number } }).__PX_PLAYGROUND_STATE__,
    );
    expect(st.asset).toBe("voxel-tank");
    expect(st.score).toBeGreaterThanOrEqual(90);
    expect(st.craftScore).toBeGreaterThanOrEqual(90);

    if (CAPTURE_DIR) {
      await page.screenshot({ path: join(CAPTURE_DIR, "playground-offline.png") });
    }
    } finally {
      await e2ePg.close();
    }
  });

  it("verifies GUI Editor v3 in Chromium: Scene Studio entity CST move, A/B Swipe, Dopesheet key edit & Graph thumbnails", async () => {
    // Copy examples directory subset + sanctuary-village scene into isolated temp workspace
    const studioDir = join(workDir, "studio");
    mkdirSync(join(studioDir, "scenes"), { recursive: true });
    mkdirSync(join(studioDir, "verification"), { recursive: true });
    for (const f of [
      "pxgraph.style.json",
      "hero-base.px.json",
      "hero-mage.px.json",
      "hero-rogue.px.json",
      "parallax-horizon.px.json",
      "cliff-island-autotile.px.json",
      "ancient-tree.px.json",
      "rpg-cottage.px.json",
      "storm-obelisk.px.json",
      "fountain-plaza.px.json",
      "campfire-vfx.px.json",
      "rpg-hud-jp.px.json",
      "knight-clips.px.json",
    ]) {
      cpSync(join(EXAMPLES, f), join(studioDir, f));
    }
    cpSync(join(EXAMPLES, "verification/water-tile.px.json"), join(studioDir, "verification/water-tile.px.json"));
    const sceneFile = join(studioDir, "scenes/sanctuary-village.scene.px.json");
    cpSync(join(EXAMPLES, "scenes/sanctuary-village.scene.px.json"), sceneFile);

    // Create a clean keyframed graph in studioDir to test Interactive Dopesheet Keyframe Edit + A/B Swipe
    const animFile = join(studioDir, "bounce-key-demo.px.json");
    writeFileSync(
      animFile,
      JSON.stringify(
        {
          version: 1,
          description: "GUI v3 Dopesheet & A/B Swipe Test",
          canvas: { size: [24, 24], frames: 4, fps: 6, loop: true },
          params: { mainCol: { type: "color", value: "#48b878", label: "本体色" } },
          palette: { body: "oklchRamp($mainCol, 4)", ink: "#181425" },
          nodes: {
            orb: {
              type: "draw.ellipse",
              x: 5,
              y: { keys: [[0, 8], [0.5, 4], [1, 8]] },
              w: 14,
              h: 12,
              ramp: "@body",
              profile: "dome",
            },
            shaded: { type: "pixel.shade", in: "orb", light: [-0.7, -0.7] },
            lined: { type: "pixel.outline", in: "shaded", mode: "solid", color: "@ink" },
            out: { type: "output.sheet", in: "lined" },
          },
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );

    const server = await startEditorServer({ file: animFile, port: 0, bundleDir: BUNDLE_DIR });
    let e2eStudio: Awaited<ReturnType<typeof openE2EPage>> | undefined;
    try {
      e2eStudio = await openE2EPage({ viewport: { width: 1280, height: 820 } });
      const page = e2eStudio.page;
      await page.goto(server.url, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-testid="pixel-stage"]');

      // 1. A/B Swipe Comparison: enable A/B (pins Original as A), then switch Look to Game Boy -> diff > 0
      await page.click('[data-testid="toggle-ab-swipe"]');
      await page.waitForSelector('[data-testid="ab-swipe-bar"]');
      await page.selectOption('[data-testid="select-look"]', "gb");
      await page.waitForFunction(
        '(() => { const t = document.querySelector(\'[data-testid="ab-diff-count"]\')?.textContent ?? ""; const m = t.match(/(\\d+)/); return m ? Number(m[1]) > 50 : false; })()',
        { timeout: 5000 },
      );

      // 2. Interactive Dopesheet Keyframe Edit: click track cell F2 (t=0.5), change value 4 -> 2, click save
      await page.click('[data-testid="dopesheet-cell-nodes.orb.y-2"]');
      await page.waitForSelector('[data-testid="dopesheet-key-editor"]');
      await page.fill('[data-testid="dopesheet-value-input"]', "2");
      await page.click('[data-testid="dopesheet-save-key"]');
      await page.waitForTimeout(300);

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "editor-v3-ab-dopesheet.png") });
      }
      // Verify CST writeback persisted the edited keyframe on disk
      const savedAnim = readFileSync(animFile, "utf8");
      expect(savedAnim).toContain('"description": "GUI v3 Dopesheet & A/B Swipe Test"');
      expect(savedAnim).toMatch(/0\.5[\s\S]{0,12}2/);

      // 3. Node Graph Studio v3: switch to グラフ tab, verify intermediate live thumbnails & pixel telemetry stats
      await page.click('[data-testid="tab-graph"]');
      await page.waitForSelector('[data-testid="node-thumb-orb"]');
      await page.waitForSelector('[data-testid="node-thumb-shaded"]');
      await page.waitForSelector('[data-testid="node-thumb-lined"]');
      await page.waitForTimeout(250);
      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "editor-v3-graph-thumbs.png") });
      }

      // 4. Live 2D Scene Studio v3: switch to シーン tab, change lighting preset to sunset, move fountain entity
      await page.click('[data-testid="tab-scene"]');
      await page.waitForSelector('[data-testid="scene-stage"]', { timeout: 15000 });
      await page.click('[data-testid="scene-preset-sunset"]');
      await page.waitForSelector('[data-testid="scene-entity-row-fountain"]');
      await page.click('[data-testid="scene-entity-row-fountain"]');
      await page.waitForSelector('[data-testid="scene-entity-x"]');
      await page.fill('[data-testid="scene-entity-x"]', "182");
      await page.waitForTimeout(600);

      const updatedScene = readFileSync(sceneFile, "utf8");
      expect(updatedScene).toContain('"x": 182');
      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "editor-v3-scene.png") });
      }
    } finally {
      await e2eStudio?.close();
      await server.close();
    }
  }, 45000);
});
