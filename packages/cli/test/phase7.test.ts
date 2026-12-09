import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../..");
const CLI = join(ROOT, "packages/cli/dist/pxgraph.js");
const EXAMPLES = join(ROOT, "examples");
const SAMPLES = join(ROOT, "samples");
const SHOT_DIR = join(ROOT, "out/phase7/preview-shots");

function runCli(args: string[]): string {
  return execFileSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd: ROOT });
}

describe("Phase 7 CLI & Preview E2E: Era Looks, Parallax Layers, Shared Style Presets, 2D Light & Parallax Stage", () => {
  let workDir: string;
  let browser: Browser;

  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-phase7-test-"));
    mkdirSync(SHOT_DIR, { recursive: true });
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
    rmSync(workDir, { recursive: true, force: true });
  });

  it("renders --look, --all-looks, parallax layers manifest, and auto-copies pxgraph.style.json via presets copy", () => {
    // 1. --all-looks 5-era comparison
    const lookDir = join(workDir, "looks");
    const lookOut = runCli(["render", join(EXAMPLES, "iso-castle-block.px.json"), "--all-looks", "--out", lookDir]);
    expect(lookOut).toContain("時代別ルック比較シート(暗)");
    expect(existsSync(join(lookDir, "iso-castle-block.looks.contact.png"))).toBe(true);

    // 2. --look gb forces <= 4 colors deterministically
    const gbDir = join(workDir, "gb");
    runCli(["render", join(EXAMPLES, "iso-castle-block.px.json"), "--look", "gb", "--out", gbDir]);
    const stats = JSON.parse(readFileSync(join(gbDir, "iso-castle-block.stats.json"), "utf8")) as { totalColors: number };
    expect(stats.totalColors).toBeLessThanOrEqual(4);

    // 3. Parallax layer export + parallax.json + parallax.contact.png
    const parDir = join(workDir, "par");
    runCli(["render", join(EXAMPLES, "parallax-horizon.px.json"), "--out", parDir]);
    const parMeta = JSON.parse(readFileSync(join(parDir, "parallax-horizon.parallax.json"), "utf8")) as {
      layers: Array<{ name: string; speed: number; file: string }>;
    };
    expect(parMeta.layers.map((l) => l.name)).toEqual(["sky", "mountains", "midground", "foreground"]);
    for (const l of parMeta.layers) {
      expect(existsSync(join(parDir, l.file))).toBe(true);
    }
    expect(existsSync(join(parDir, "parallax-horizon.parallax.contact.png"))).toBe(true);

    // 4. presets copy auto-copies referenced pxgraph.style.json so copied preset works standalone
    const copiedDir = join(workDir, "standalone");
    const copiedFile = join(copiedDir, "my-tower.px.json");
    runCli(["presets", "copy", "prop-iso-watchtower", copiedFile]);
    expect(existsSync(copiedFile)).toBe(true);
    expect(existsSync(join(copiedDir, "pxgraph.style.json"))).toBe(true);
    expect(runCli(["validate", copiedFile])).toContain("OK:");
  });

  it("verifies realtime 2D Normal Light, Parallax Stage, and Cliff-Island Autotile Tester in pxgraph preview (Chromium E2E)", async () => {
    const htmlPath = join(workDir, "gallery.html");
    runCli(["preview", SAMPLES, "--out", htmlPath, "--title", "pxgraph Phase 7 Preview"]);
    expect(existsSync(htmlPath)).toBe(true);

    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`file://${htmlPath}`);
    await page.waitForTimeout(400);

    // 1. 2Dライト モード ON -> 検索で法線マップ付き代表作（iso-watchtower / wyvern / knight / campfire）を並べて確認
    await page.fill("#search", "iso-watchtower");
    await page.click("#btn-light");
    await page.waitForTimeout(350);
    expect(await page.getAttribute("#btn-light", "aria-pressed")).toBe("true");
    // マウスをカード上へ動かしてリアルタイム 2D ライト照射を確認
    const stageBox = await page.locator(".card:not([hidden]) .stage canvas").first().boundingBox();
    expect(stageBox).not.toBeNull();
    await page.mouse.move(stageBox!.x + stageBox!.width * 0.35, stageBox!.y + stageBox!.height * 0.3);
    await page.waitForTimeout(250);
    await page.fill("#search", "");
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOT_DIR, "preview-2d-light.png") });

    // 2. パララックス背景実演タブ
    await page.click("#tab-parallax");
    await page.waitForTimeout(450);
    expect(await page.getAttribute("#tab-parallax", "aria-pressed")).toBe("true");
    const pCanvas = page.locator("#parallax-canvas");
    const pW = await pCanvas.evaluate((el) => (el as unknown as { width: number }).width);
    expect(pW).toBeGreaterThanOrEqual(640);
    // 全 4 層のチェックボックスが存在すること
    expect(await page.locator("#parallax-layers input[type='checkbox']").count()).toBe(4);
    await page.screenshot({ path: join(SHOT_DIR, "preview-parallax-stage.png") });

    // 3. タイル確認タブで cliff-island47 崖＋波打ち際オートタイル島を確認
    await page.click("#tab-tiles");
    await page.waitForTimeout(300);
    const cliffIdx = await page.locator("#tile-select option").evaluateAll((opts) => {
      const list = opts as unknown as Array<{ value: string; textContent: string | null }>;
      const idx = list.findIndex((o) => (o.textContent ?? "").includes("cliff-island47"));
      return idx >= 0 ? list[idx]!.value : "0";
    });
    await page.selectOption("#tile-select", cliffIdx);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOT_DIR, "preview-cliff-autotile.png") });

    await page.close();
    expect(errors).toEqual([]);
  });
});
