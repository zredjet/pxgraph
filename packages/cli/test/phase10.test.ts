import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodePng } from "../src/png";

const ROOT = join(__dirname, "../../..");
const CLI = join(ROOT, "packages/cli/dist/pxgraph.js");
const EXAMPLES = join(ROOT, "examples");
const DEMO_GAME = join(ROOT, "demo-game");
const FXGRAPH_EXAMPLES = resolve(ROOT, "../fxgraph/examples");
const SHOT_DIR = join(ROOT, "out/phase10");

function runCli(args: string[], cwd = ROOT): string {
  return execFileSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf8",
  });
}

function listFilesRecursive(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...listFilesRecursive(full, rel));
    else out.push(rel);
  }
  return out;
}

function startStaticServer(rootDir: string): Promise<{ server: Server; url: string }> {
  const MIME: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
  };
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      const cleanPath = (req.url ?? "/").split("?")[0] ?? "/";
      const rel = cleanPath === "/" ? "index.html" : cleanPath.replace(/^\/+/, "");
      const full = resolve(rootDir, rel);
      if (!full.startsWith(resolve(rootDir)) || !existsSync(full) || statSync(full).isDirectory()) {
        res.statusCode = 404;
        res.end("Not found");
        return;
      }
      res.setHeader("Content-Type", MIME[extname(full)] ?? "application/octet-stream");
      res.setHeader("Cache-Control", "no-store");
      res.end(readFileSync(full));
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("failed to bind static server"));
        return;
      }
      resolvePromise({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

describe("Phase 10: fxgraph Bridge, Unity URP 2D + C#, RPG Maker MZ/MV & Playable demo-game v2", () => {
  let workDir: string;
  let browser: Browser;

  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-phase10-test-"));
    mkdirSync(SHOT_DIR, { recursive: true });
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
    rmSync(workDir, { recursive: true, force: true });
  });

  it("imports fxgraph VFX into zero-semi-alpha HD-2D px.json and syncs color tokens with CST minimal diff", () => {
    const stylePath = join(EXAMPLES, "pxgraph.style.json");
    const fxSlashSrc = join(FXGRAPH_EXAMPLES, "slash.fx.json");
    const fxBoomSrc = join(FXGRAPH_EXAMPLES, "explosion.fx.json");
    const hasSiblingFx = existsSync(fxSlashSrc) && existsSync(fxBoomSrc);

    // 1. 姉妹ツール fxgraph の実例からのピクセル化取込（存在する場合）
    if (hasSiblingFx) {
      const outSlashPx = join(SHOT_DIR, "fx-slash-imported.px.json");
      const outBoomPx = join(SHOT_DIR, "fx-explosion-imported.px.json");

      runCli([
        "import-fx",
        fxSlashSrc,
        "--size",
        "32x32",
        "--frames",
        "6",
        "--max-colors",
        "5",
        "--style",
        stylePath,
        "--out",
        outSlashPx,
      ]);
      runCli([
        "import-fx",
        fxBoomSrc,
        "--size",
        "32x32",
        "--frames",
        "8",
        "--max-colors",
        "6",
        "--style",
        stylePath,
        "--out",
        outBoomPx,
      ]);

      const slashOutDir = join(SHOT_DIR, "fx-slash");
      const boomOutDir = join(SHOT_DIR, "fx-explosion");
      runCli(["render", outSlashPx, "--out", slashOutDir, "--strict"]);
      runCli(["render", outBoomPx, "--out", boomOutDir, "--strict"]);

      // 半透明画素ゼロ & Emissive マップ生成を確認
      const boomPng = decodePng(readFileSync(join(boomOutDir, "fx-explosion-imported.sheet.png")));
      let semiAlpha = 0;
      for (let i = 3; i < boomPng.rgba.length; i += 4) {
        const a = boomPng.rgba[i]!;
        if (a > 0 && a < 255) semiAlpha++;
      }
      expect(semiAlpha).toBe(0);

      const boomEm = decodePng(readFileSync(join(boomOutDir, "fx-explosion-imported.emissive.png")));
      let emPixels = 0;
      for (let i = 3; i < boomEm.rgba.length; i += 4) {
        if (boomEm.rgba[i]! > 0) emPixels++;
      }
      expect(emPixels).toBeGreaterThan(20);
    }

    // 2. シート PNG が無い純粋 *.fx.json メタデータ変換フォールバックも動作する
    const standaloneFx = join(workDir, "magic-burst.fx.json");
    writeFileSync(
      standaloneFx,
      JSON.stringify(
        {
          version: 1,
          description: "テスト魔法バースト",
          canvas: { size: [64, 64], frames: 6, fps: 12, loop: false },
          params: {
            fireColor: { type: "color", value: "#ff5500", label: "炎" },
            coreColor: { type: "color", value: "#ffee88", label: "芯" },
          },
          nodes: {
            out: { type: "output.spritesheet", in: "fx" },
          },
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    const metaPx = join(workDir, "magic-burst.px.json");
    runCli(["import-fx", standaloneFx, "--size", "24x24", "--out", metaPx]);
    runCli(["validate", metaPx]);

    // 3. `sync-tokens`: 統合トークン JSON 書き出し + CST 最小差分同期（--to-fx）
    const tokensOut = join(workDir, "color-tokens.json");
    const fxCopy = join(workDir, "sync-target.fx.json");
    const originalFx = [
      "{",
      '  "version": 1,',
      '  "description": "CST 最小差分テスト",',
      '  "canvas": { "size": [64, 64], "frames": 8, "fps": 12 },',
      '  "params": {',
      '    "fireColor": { "type": "color", "value": "#ff1100", "label": "炎" },',
      '    "coreColor": { "type": "color", "value": "#ffffcc", "label": "芯" },',
      '    "strength": { "type": "number", "value": 1.5 }',
      "  },",
      '  "nodes": {}',
      "}",
      "",
    ].join("\n");
    writeFileSync(fxCopy, originalFx, "utf8");

    runCli([
      "sync-tokens",
      stylePath,
      "--export",
      tokensOut,
      "--to-fx",
      fxCopy,
      "--map",
      "fireColor=glow[1],coreColor=glow[3]",
      "--write",
    ]);

    const exportedTokens = JSON.parse(readFileSync(tokensOut, "utf8")) as {
      style: string;
      colors: Record<string, string>;
      ramps: Record<string, string[]>;
      flatPalette: string[];
    };
    expect(exportedTokens.style).toBe("fantasy-16bit");
    expect(exportedTokens.colors.ink).toBe("#181425");
    expect(exportedTokens.ramps.glow?.length).toBe(4);
    expect(exportedTokens.flatPalette.length).toBeGreaterThanOrEqual(20);

    const syncedFx = readFileSync(fxCopy, "utf8");
    const origLines = originalFx.split("\n");
    const nextLines = syncedFx.split("\n");
    const changedLines = nextLines.filter((l, i) => l !== origLines[i]);
    // CST 最小差分: color 2 行だけ変更され、他の行は 1 バイトも変わらない
    expect(changedLines.length).toBe(2);
    expect(syncedFx).toContain('"fireColor": { "type": "color", "value": "#f79c34"');
    expect(syncedFx).toContain('"coreColor": { "type": "color", "value": "#fffbe0"');
    expect(syncedFx).toContain('"strength": { "type": "number", "value": 1.5 }');
  });

  it("exports Unity URP 2D (.meta YAML + C# PxCatalog.cs) and RPG Maker MZ/MV ($*.png 3x4) with 0-byte determinism", () => {
    const uA = join(workDir, "unityA");
    const uB = join(workDir, "unityB");
    for (const out of [uA, uB]) {
      runCli(["render", join(EXAMPLES, "modular-hero.px.json"), "--out", out, "--format", "unity", "--codegen", "cs"]);
    }

    const metaYaml = readFileSync(join(uA, "modular-hero.sheet.png.meta"), "utf8");
    expect(metaYaml).toContain("TextureImporter:");
    expect(metaYaml).toContain("filterMode: 0");
    expect(metaYaml).toContain("textureCompression: 0");
    expect(metaYaml).toContain("spriteMode: 2");
    expect(metaYaml).toContain("name: _NormalMap");
    expect(metaYaml).toContain("name: _EmissionMap");
    expect(metaYaml).toContain("name: _MaskTex");

    const csCode = readFileSync(join(uA, "PxCatalog.cs"), "utf8");
    expect(csCode).toContain("namespace PxGraph");
    expect(csCode).toContain('public const string MODULAR_HERO = "modular-hero";');
    expect(csCode).toContain('normalImage: "modular-hero.normal.png"');
    expect(csCode).toContain('emissiveImage: "modular-hero.emissive.png"');
    expect(csCode).toContain('specularImage: "modular-hero.specular.png"');

    // Unity 書き出し 0-byte 決定性チェック
    const uFilesA = listFilesRecursive(uA);
    expect(uFilesA).toEqual(listFilesRecursive(uB));
    for (const rel of uFilesA) {
      expect(Buffer.compare(readFileSync(join(uA, rel)), readFileSync(join(uB, rel)))).toBe(0);
    }

    // RPG ツクール MZ/MV ($*.png 3x4 歩行チップ + .rpgmaker.json) 0-byte 決定性チェック
    const rA = join(workDir, "rpgA");
    const rB = join(workDir, "rpgB");
    for (const out of [rA, rB]) {
      runCli(["render", join(EXAMPLES, "knight-clips.px.json"), "--all-clips", "--out", out, "--format", "rpgmaker"]);
    }
    const rpgPngPath = join(rA, "$knight-clips.png");
    expect(existsSync(rpgPngPath)).toBe(true);
    const decodedRpg = decodePng(readFileSync(rpgPngPath));
    // 24x24 * (3 cols x 4 rows) = 72x96
    expect(decodedRpg.width).toBe(72);
    expect(decodedRpg.height).toBe(96);

    const rpgMeta = JSON.parse(readFileSync(join(rA, "knight-clips.rpgmaker.json"), "utf8")) as {
      kind: string;
      singleCharacterPrefix: boolean;
      grid: [number, number];
      walkPattern: number[];
    };
    expect(rpgMeta.kind).toBe("character");
    expect(rpgMeta.singleCharacterPrefix).toBe(true);
    expect(rpgMeta.grid).toEqual([3, 4]);
    expect(rpgMeta.walkPattern).toEqual([0, 1, 2, 1]);

    const rFilesA = listFilesRecursive(rA);
    expect(rFilesA).toEqual(listFilesRecursive(rB));
    for (const rel of rFilesA) {
      expect(Buffer.compare(readFileSync(join(rA, rel)), readFileSync(join(rB, rel)))).toBe(0);
    }

    // 確認用コピーを out/phase10 に保存
    cpSync(rpgPngPath, join(SHOT_DIR, "$knight-clips.png"));
  });

  it("builds demo-game v2 across all 7 targets and verifies HD-2D lighting, modular slots, parallax, fxgraph VFX & Era Looks in Chromium", async () => {
    // 1. demo-game v2 一括ビルド
    runCli(["build", join(DEMO_GAME, "pxgraph.config.json")]);
    expect(existsSync(join(DEMO_GAME, "assets/built/game.png"))).toBe(true);
    expect(existsSync(join(DEMO_GAME, "assets/built-v2/world.png"))).toBe(true);
    expect(existsSync(join(DEMO_GAME, "assets/built-v2/world.normal.png"))).toBe(true);
    expect(existsSync(join(DEMO_GAME, "assets/built-v2/world.emissive.png"))).toBe(true);
    expect(existsSync(join(DEMO_GAME, "assets/built-v2/world.specular.png"))).toBe(true);
    expect(existsSync(join(DEMO_GAME, "assets/built-v2/extras/slots/modular-hero_paladin_cape.sheet.png"))).toBe(true);
    expect(existsSync(join(DEMO_GAME, "assets/built-v2/extras/layers/parallax-horizon_twilight_00_sky.png"))).toBe(true);
    expect(existsSync(join(DEMO_GAME, "assets/unity/PxCatalog.cs"))).toBe(true);
    expect(existsSync(join(DEMO_GAME, "assets/unity/modular-hero.sheet.png.meta"))).toBe(true);
    expect(existsSync(join(DEMO_GAME, "assets/rpgmaker/$knight.png"))).toBe(true);
    expect(existsSync(join(DEMO_GAME, "assets/rpgmaker/$modular-hero.png"))).toBe(true);

    // 2. Playwright Chromium で demo-game v2 実機起動・操作・3シーン撮影
    const { server, url } = await startStaticServer(DEMO_GAME);
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const externalReqs: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    page.on("request", (req) => {
      const u = req.url();
      if (!u.startsWith(url) && !u.startsWith("data:")) externalReqs.push(u);
    });

    interface PxGameV2Api {
      setLighting(on: boolean): void;
      setTimeOfDay(tod: string): void;
      setEraLook(look: string): void;
      setHeroLoadout(opts: { armor?: string; cape?: boolean; weapon?: boolean }): void;
      triggerSlashAt(frameMsOffset?: number): void;
      freezeAt(ms: number): void;
      sampleInternalPixel(x: number, y: number): [number, number, number, number];
      getAtlasInfo(): {
        assetCount: number;
        v2AssetCount: number;
        v2HasEmissive: boolean;
        v2HasSpecular: boolean;
        parallaxTimes: string[];
        heroVariants: string[];
      };
    }

    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(
        () => Boolean((globalThis as unknown as { __PXGAME_READY__?: boolean }).__PXGAME_READY__),
        { timeout: 10000 },
      );

      const info = await page.evaluate(() => {
        const api = (globalThis as unknown as { __PXGAME_API__: PxGameV2Api }).__PXGAME_API__;
        api.freezeAt(250);
        return api.getAtlasInfo();
      });

      expect(info.assetCount).toBe(7);
      expect(info.v2AssetCount).toBe(10);
      expect(info.v2HasEmissive).toBe(true);
      expect(info.v2HasSpecular).toBe(true);
      expect(info.parallaxTimes.length).toBe(4);
      expect(info.heroVariants.length).toBe(3);

      // シーン1: Daylight + 原画 + Emerald 勇者装備
      const pxDay = await page.evaluate(() => {
        const api = (globalThis as unknown as { __PXGAME_API__: PxGameV2Api }).__PXGAME_API__;
        api.setLighting(false);
        api.setEraLook("none");
        api.setTimeOfDay("daylight");
        api.setHeroLoadout({ armor: "emerald", cape: true, weapon: true });
        return api.sampleInternalPixel(160, 110);
      });
      await page.waitForTimeout(80);
      await page.screenshot({ path: join(SHOT_DIR, "demo-v2-day.png") });

      // シーン2: HD-2D 4チャンネル深夜ライティング + fxgraph 斬撃＆爆発 VFX 発動
      const pxNight = await page.evaluate(() => {
        const api = (globalThis as unknown as { __PXGAME_API__: PxGameV2Api }).__PXGAME_API__;
        api.setTimeOfDay("midnight");
        api.setEraLook("hd2d");
        api.setHeroLoadout({ armor: "paladin", cape: true, weapon: true });
        api.triggerSlashAt(100);
        return api.sampleInternalPixel(160, 110);
      });
      await page.waitForTimeout(80);
      await page.screenshot({ path: join(SHOT_DIR, "demo-v2-hd2d-night.png") });

      // シーン3: Game Boy 4色ルック + 影鎧(マントOFF)着せ替え
      const pxGb = await page.evaluate(() => {
        const api = (globalThis as unknown as { __PXGAME_API__: PxGameV2Api }).__PXGAME_API__;
        api.setLighting(false);
        api.setTimeOfDay("sunset");
        api.setHeroLoadout({ armor: "shadow", cape: false, weapon: true });
        api.setEraLook("gb");
        return api.sampleInternalPixel(160, 110);
      });
      await page.waitForTimeout(80);
      await page.screenshot({ path: join(SHOT_DIR, "demo-v2-gb-look.png") });

      // 3 シーンでピクセル出力が確実に変化していることを検証
      expect(pxDay).not.toEqual(pxNight);
      expect(pxDay).not.toEqual(pxGb);
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(externalReqs).toEqual([]);
    } finally {
      await page.close();
      await new Promise<void>((res) => server.close(() => res()));
    }
  }, 30000);
});
