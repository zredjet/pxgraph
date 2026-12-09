import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleMcpRequest } from "../src/mcp";

const REPO_ROOT = resolve(__dirname, "../../..");
const CLI_ENTRY = join(REPO_ROOT, "packages/cli/dist/pxgraph.js");
const RUNTIME_ENTRY = join(REPO_ROOT, "packages/runtime/dist/index.js");
const EXAMPLES = join(REPO_ROOT, "examples");
const CAPTURE_DIR = process.env.PX_PHASE15_CAPTURE_DIR;

function runCli(args: string[]): { status: number; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI_ENTRY, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  return { status: res.status ?? 1, stdout: res.stdout, stderr: res.stderr };
}

describe("Phase 15 CLI + MCP + PxBitmapFont Browser E2E", () => {
  let workDir: string;
  let browser: Browser | undefined;

  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-p15-"));
    if (CAPTURE_DIR) mkdirSync(CAPTURE_DIR, { recursive: true });
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
    rmSync(workDir, { recursive: true, force: true });
  });

  it("runs critique CLI, score --critique, decompose CLI, font CLI, and render --all-locales deterministically", () => {
    // 1. critique CLI + score --critique
    const critOut = join(workDir, "crit");
    const critRes = runCli(["critique", "examples/hero-base.px.json", "--clip", "walk", "--out", critOut, "--json"]);
    expect(critRes.status).toBe(0);
    const critJson = JSON.parse(critRes.stdout) as { craftScore: number; grade: string; sheetPath: string };
    expect(critJson.craftScore).toBeGreaterThanOrEqual(92);
    expect(critJson.grade).toBe("S");
    expect(existsSync(critJson.sheetPath)).toBe(true);

    const scoreRes = runCli(["score", "examples/rpg-dialogue-i18n.px.json", "--critique", "--json"]);
    expect(scoreRes.status).toBe(0);
    const scoreJson = JSON.parse(scoreRes.stdout) as { total: number; critique?: { craftScore: number; grade: string } };
    expect(scoreJson.total).toBe(100);
    expect(scoreJson.critique?.craftScore).toBe(100);
    expect(scoreJson.critique?.grade).toBe("S");

    // 2. decompose CLI (render shield-fill -> decompose -> re-render + parametric --set)
    const srcOut = join(workDir, "src");
    expect(runCli(["render", "examples/shield-fill.px.json", "--out", srcOut]).status).toBe(0);
    const decOut = join(workDir, "dec");
    const decGraph = join(decOut, "shield-fill.decomposed.px.json");
    const decRes = runCli([
      "decompose",
      join(srcOut, "shield-fill.sheet.png"),
      "--out",
      decGraph,
      "--preview",
      decOut,
      "--json",
    ]);
    expect(decRes.status).toBe(0);
    const decJson = JSON.parse(decRes.stdout) as {
      stats: { hasOutline: boolean; silhouetteIou: number; pixelAccuracy: number; extractedRamps: number };
      paramNames: string[];
      previewPath: string;
    };
    expect(decJson.stats.hasOutline).toBe(true);
    expect(decJson.stats.silhouetteIou).toBeGreaterThanOrEqual(0.95);
    expect(decJson.stats.pixelAccuracy).toBeGreaterThanOrEqual(0.95);
    expect(decJson.paramNames).toContain("color0");
    expect(existsSync(decJson.previewPath)).toBe(true);
    // Validate & render the decomposed graph with parametric recolor
    expect(runCli(["validate", decGraph]).status).toBe(0);
    expect(
      runCli(["render", decGraph, "--set", "color0=#38b878", "--out", join(workDir, "dec-recolor")]).status,
    ).toBe(0);

    // 3. font CLI (0-byte deterministic BMFont + Godot + Unity + Web + Specimen PNG)
    const fontA = join(workDir, "font-a");
    const fontB = join(workDir, "font-b");
    const fResA = runCli(["font", "jp7", "--out", fontA, "--outline", "#181425", "--json"]);
    const fResB = runCli(["font", "jp7", "--out", fontB, "--outline", "#181425", "--json"]);
    expect(fResA.status).toBe(0);
    expect(fResB.status).toBe(0);
    const fMeta = JSON.parse(fResA.stdout) as { glyphCount: number; atlasWidth: number; atlasHeight: number };
    expect(fMeta.glyphCount).toBeGreaterThan(220);
    for (const rel of [
      "pxfont-jp7.png",
      "pxfont-jp7.fnt",
      "pxfont-jp7.fnt.import",
      "pxfont-jp7.png.meta",
      "pxfont-jp7.font.json",
      "pxfont-jp7.font.contact.png",
    ]) {
      expect(existsSync(join(fontA, rel))).toBe(true);
      expect(readFileSync(join(fontA, rel)).equals(readFileSync(join(fontB, rel)))).toBe(true);
    }

    // 4. Multi-language render (--all-locales + --locale + --locale-file + --strict)
    const i18nOut = join(workDir, "i18n");
    expect(runCli(["render", "examples/rpg-dialogue-i18n.px.json", "--out", i18nOut, "--strict"]).status).toBe(0);
    expect(runCli(["render", "examples/rpg-dialogue-i18n.px.json", "--all-locales", "--out", i18nOut]).status).toBe(0);
    expect(existsSync(join(i18nOut, "rpg-dialogue-i18n.ja.sheet.png"))).toBe(true);
    expect(existsSync(join(i18nOut, "rpg-dialogue-i18n.en.sheet.png"))).toBe(true);
    expect(existsSync(join(i18nOut, "rpg-dialogue-i18n.locales.contact.png"))).toBe(true);
    expect(
      readFileSync(join(i18nOut, "rpg-dialogue-i18n.ja.sheet.png")).equals(
        readFileSync(join(i18nOut, "rpg-dialogue-i18n.en.sheet.png")),
      ),
    ).toBe(false);

    // External --locale-file support
    const extLocPath = join(workDir, "custom-locales.json");
    writeFileSync(
      extLocPath,
      JSON.stringify({
        de: {
          speaker: "{star}HELD ARIA",
          line1: "DU FANDST DAS",
          line2: "SCHWERT! {sword}",
          reward: "{coin} 500G  {heart} MAX",
        },
      }),
      "utf8",
    );
    expect(
      runCli([
        "render",
        "examples/rpg-dialogue-i18n.px.json",
        "--locale-file",
        extLocPath,
        "--locale",
        "de",
        "--out",
        join(workDir, "i18n-de"),
      ]).status,
    ).toBe(0);
  });

  it("exposes 16 MCP tools including px_critique, px_decompose, and px_render locale support", () => {
    const listRes = handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" }) as {
      result: { tools: Array<{ name: string }> };
    };
    const names = listRes.result.tools.map((t) => t.name);
    expect(names.length).toBeGreaterThanOrEqual(16);
    expect(names).toEqual(expect.arrayContaining(["px_critique", "px_decompose"]));

    // px_critique returns inline critique sheet PNG + structured JSON
    const critRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "px_critique", arguments: { file: join(EXAMPLES, "voxel-tank.px.json") } },
    }) as { result: { isError?: boolean; content: Array<{ type: string; data?: string; text?: string }> } };
    expect(critRes.result.isError).toBeUndefined();
    expect(critRes.result.content.some((c) => c.type === "image" && (c.data?.length ?? 0) > 200)).toBe(true);
    const critPayload = JSON.parse(critRes.result.content.find((c) => c.type === "text")!.text!) as {
      ok: boolean;
      craftScore: number;
      grade: string;
    };
    expect(critPayload.ok).toBe(true);
    expect(critPayload.craftScore).toBeGreaterThanOrEqual(92);

    // px_decompose returns 3-panel comparison PNG + graphText + stats
    const srcOut = join(workDir, "mcp-src");
    expect(runCli(["render", "examples/potion.px.json", "--out", srcOut]).status).toBe(0);
    const decFile = join(workDir, "mcp-potion.decomposed.px.json");
    const decRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "px_decompose", arguments: { image: join(srcOut, "potion.sheet.png"), outFile: decFile } },
    }) as { result: { isError?: boolean; content: Array<{ type: string; data?: string; text?: string }> } };
    expect(decRes.result.isError).toBeUndefined();
    expect(decRes.result.content.some((c) => c.type === "image" && (c.data?.length ?? 0) > 200)).toBe(true);
    expect(existsSync(decFile)).toBe(true);
    const decPayload = JSON.parse(decRes.result.content.find((c) => c.type === "text")!.text!) as {
      ok: boolean;
      stats: { silhouetteIou: number; extractedRamps: number };
    };
    expect(decPayload.ok).toBe(true);
    expect(decPayload.stats.silhouetteIou).toBeGreaterThanOrEqual(0.9);

    // px_render with locale="en"
    const locRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "px_render", arguments: { file: join(EXAMPLES, "rpg-dialogue-i18n.px.json"), locale: "en" } },
    }) as { result: { isError?: boolean; content: Array<{ type: string; data?: string }> } };
    expect(locRes.result.isError).toBeUndefined();
    expect(locRes.result.content.some((c) => c.type === "image" && (c.data?.length ?? 0) > 200)).toBe(true);
  });

  it("renders exported jp7 & 5x7 fonts live in Chromium via @pxgraph/runtime PxBitmapFont", async () => {
    const rtDir = join(workDir, "runtime-font");
    mkdirSync(rtDir, { recursive: true });
    expect(runCli(["font", "jp7", "--out", rtDir, "--outline", "#181425", "--shadow", "#0b0d14"]).status).toBe(0);
    expect(runCli(["font", "5x7", "--out", rtDir, "--color", "#ffffff"]).status).toBe(0);

    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; background: #101320; color: #e8ecf5; font-family: monospace; padding: 14px; }
  h3 { margin: 0 0 10px; font-size: 13px; color: #8fe8c4; letter-spacing: 0.06em; }
  canvas { display: block; image-rendering: pixelated; border: 1px solid #3c4664; background: #161a2b; }
</style>
</head>
<body>
  <h3>@pxgraph/runtime — PxBitmapFont (jp7 JA + RPG Icons + Typewriter + Tint)</h3>
  <canvas id="c" width="540" height="230"></canvas>
  <script type="module">
    import { PxBitmapFont } from "/runtime/index.js";
    const loadImg = (url) => new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = url;
    });
    const [jpData, jpImg, enData, enImg] = await Promise.all([
      fetch("/assets/pxfont-jp7.font.json").then(r => r.json()),
      loadImg("/assets/pxfont-jp7.png"),
      fetch("/assets/pxfont-5x7.font.json").then(r => r.json()),
      loadImg("/assets/pxfont-5x7.png"),
    ]);

    const jpFont = new PxBitmapFont(jpData, jpImg);
    const enFont = new PxBitmapFont(enData, enImg);

    const canvas = document.getElementById("c");
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;

    // RPG Dialogue Frame 1: Japanese jp7 with icons
    ctx.fillStyle = "#19223d";
    ctx.fillRect(14, 14, 512, 92);
    ctx.strokeStyle = "#d8a645";
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 14, 512, 92);

    jpFont.draw(ctx, "{star} ゆうしゃ アリア   {heart} HP 99/99   {coin} 1280G", 28, 26, { scale: 2 });
    jpFont.draw(ctx, "でんせつの つるぎ を てにいれた！ {sword}", 28, 54, { scale: 2 });
    jpFont.draw(ctx, "{shield} まもる   {potion} どうぐ   {key} たから", 28, 80, { scale: 2 });

    // RPG Dialogue Frame 2: English 5x7 with gold/cyan tint & typewriter maxChars
    ctx.fillStyle = "#1d1b30";
    ctx.fillRect(14, 120, 512, 96);
    ctx.strokeStyle = "#5aa8e8";
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 120, 512, 96);

    enFont.draw(ctx, "QUEST COMPLETE!  +2500 EXP", 270, 134, { scale: 2, align: "center", tint: "#ffe07d" });
    enFont.draw(ctx, "TYPEWRITER REVEAL: YOU FOUND THE SACRED BLADE!", 28, 162, { scale: 2, maxChars: 28, tint: "#9fd4ff" });
    enFont.draw(ctx, "ALIGN RIGHT -> LV.18", 512, 188, { scale: 2, align: "right", tint: "#72e6a8" });

    const m = jpFont.measure("{heart} ゆうしゃ");
    const pix = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let bright = 0;
    for (let i = 0; i < pix.length; i += 4) {
      if (pix[i] > 160 || pix[i + 1] > 160 || pix[i + 2] > 160) bright++;
    }
    window.__FONT_E2E__ = { ok: m.width > 40 && m.height >= 7 && bright > 2000, measure: m, bright };
  </script>
</body>
</html>`;
    writeFileSync(join(rtDir, "index.html"), html, "utf8");

    const mimeMap: Record<string, string> = {
      ".html": "text/html; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".png": "image/png",
    };
    const server = createServer((req, res) => {
      const urlPath = (req.url ?? "/").split("?")[0]!;
      let filePath = join(rtDir, "index.html");
      if (urlPath === "/runtime/index.js") filePath = RUNTIME_ENTRY;
      else if (urlPath.startsWith("/assets/")) filePath = join(rtDir, urlPath.slice("/assets/".length));
      if (!existsSync(filePath)) {
        res.statusCode = 404;
        res.end("Not found");
        return;
      }
      res.setHeader("Content-Type", mimeMap[extname(filePath)] ?? "application/octet-stream");
      res.end(readFileSync(filePath));
    });

    await new Promise<void>((res) => server.listen(0, "127.0.0.1", () => res()));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      const page = await browser!.newPage({ viewport: { width: 572, height: 300 } });
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
      await page.waitForFunction(
        () => Boolean((globalThis as unknown as { __FONT_E2E__?: unknown }).__FONT_E2E__),
        { timeout: 10000 },
      );
      const result = await page.evaluate(
        () =>
          (
            globalThis as unknown as {
              __FONT_E2E__: { ok: boolean; measure: { width: number; height: number }; bright: number };
            }
          ).__FONT_E2E__,
      );
      expect(result.ok).toBe(true);
      expect(result.measure.width).toBeGreaterThan(40);
      expect(result.bright).toBeGreaterThan(2000);
      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "runtime-bitmap-font.png") });
      }
      await page.close();
    } finally {
      server.close();
    }
  });
});
