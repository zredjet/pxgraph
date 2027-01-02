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
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { openE2EPage } from "./helpers/shared-browser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEditorServer } from "../src/editor/server";
import { allSettledOrThrow, runCliAsync } from "./helpers/run-cli";

const ROOT = join(__dirname, "../../..");
const CLI = join(ROOT, "packages/cli/dist/pxgraph.js");
const DIST = join(ROOT, "packages/cli/dist");
const EXAMPLES = join(ROOT, "examples");
const SAMPLES = join(ROOT, "samples");
const DEMO_GAME = join(ROOT, "demo-game");
const SHOT_DIR = join(ROOT, "out/phase4");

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

describe("Phase 4: Engine Exporters, Mega-Atlas Pack, Build, Preview, Presets & Demo Game E2E", () => {
  let workDir: string;
  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-phase4-test-"));
    mkdirSync(SHOT_DIR, { recursive: true });
  });

  afterAll(async () => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("exports Godot 4 (.tres + TileSet), TexturePacker, Aseprite, manifest, and TS/GD codegen with 0-byte determinism", async () => {
    const dirA = join(workDir, "expA");
    const dirB = join(workDir, "expB");
    const tileOut = join(workDir, "godot-tile");
    const uiOut = join(workDir, "ase-ui");

    // 1. Multi-clip knight (A/B 別ワーカー群) + Godot TileSet + Aseprite 9-slice を並列実行
    await allSettledOrThrow([
      ...(
        [
          [dirA, "detA"],
          [dirB, "detB"],
        ] as const
      ).map(async ([out, poolGroup]) => {
        await runCliAsync(
          [
            "render",
            join(EXAMPLES, "knight-clips.px.json"),
            "--all-clips",
            "--out",
            out,
            "--format",
            "godot,texturepacker,aseprite",
            "--manifest",
            "manifest.json",
            "--codegen",
            "ts",
          ],
          { poolGroup },
        );
        await runCliAsync(
          [
            "render",
            join(EXAMPLES, "knight-clips.px.json"),
            "--all-clips",
            "--out",
            out,
            "--format",
            "godot",
            "--codegen",
            "gd",
          ],
          { poolGroup },
        );
      }),
      runCliAsync(["render", join(EXAMPLES, "grass-autotile.px.json"), "--out", tileOut, "--format", "godot"]),
      runCliAsync(["render", join(EXAMPLES, "ui-panel.px.json"), "--out", uiOut, "--format", "aseprite"]),
    ] as const);

    // Godot 4 SpriteFrames + CanvasTexture normal map + nearest filter + all 6 clips
    const tres = readFileSync(join(dirA, "knight-clips.tres"), "utf8");
    expect(tres).toContain('[gd_resource type="SpriteFrames" format=3]');
    expect(tres).toContain('[sub_resource type="CanvasTexture" id="CanvasTexture_1"]');
    expect(tres).toContain('normal_texture = ExtResource("2_normal")');
    expect(tres).toContain("texture_filter = 1");
    for (const clip of ["idle_down", "walk_down", "walk_side", "walk_up", "attack_down", "hit_down"]) {
      expect(tres).toContain(`&"${clip}"`);
    }

    // TexturePacker JSON (Phaser / PixiJS)
    const tp = JSON.parse(readFileSync(join(dirA, "knight-clips.atlas.json"), "utf8")) as {
      frames: Record<string, unknown>;
      animations: Record<string, string[]>;
      meta: { normal_map?: string };
    };
    expect(Object.keys(tp.frames).length).toBe(29);
    expect(tp.animations.idle_down?.length).toBe(4);
    expect(tp.animations.walk_down?.length).toBe(6);
    expect(tp.meta.normal_map).toBe("knight-clips.normal.png");

    // Aseprite JSON (frameTags)
    const ase = JSON.parse(readFileSync(join(dirA, "knight-clips.aseprite.json"), "utf8")) as {
      meta: { frameTags: Array<{ name: string; from: number; to: number }> };
    };
    expect(ase.meta.frameTags.map((t) => t.name)).toEqual([
      "idle_down",
      "walk_down",
      "walk_side",
      "walk_up",
      "attack_down",
      "hit_down",
    ]);

    // Manifest + TS/GD codegen
    const manifest = JSON.parse(readFileSync(join(dirA, "manifest.json"), "utf8")) as {
      assets: Array<{ name: string; normalImage?: string; clips?: unknown[] }>;
    };
    expect(manifest.assets[0]?.name).toBe("knight-clips");
    expect(manifest.assets[0]?.normalImage).toBe("knight-clips.normal.png");
    expect(manifest.assets[0]?.clips?.length).toBe(6);
    expect(readFileSync(join(dirA, "pxgraph-catalog.ts"), "utf8")).toContain('export type PxAssetName = "knight-clips"');
    expect(readFileSync(join(dirA, "pxgraph_catalog.gd"), "utf8")).toContain("class_name PxCatalog");

    // 0-byte determinism across ALL generated files
    const filesA = listFilesRecursive(dirA);
    const filesB = listFilesRecursive(dirB);
    expect(filesA).toEqual(filesB);
    for (const rel of filesA) {
      expect(Buffer.compare(readFileSync(join(dirA, rel)), readFileSync(join(dirB, rel)))).toBe(0);
    }

    // 2. Godot 4 TileSet (.tileset.tres) with 47-tile blob peering bits
    const tileset = readFileSync(join(tileOut, "grass-autotile.tileset.tres"), "utf8");
    expect(tileset).toContain('[gd_resource type="TileSet" format=3]');
    expect(tileset).toContain("terrain_set_0/mode = 0");
    expect(tileset).toContain("terrains_peering_bit/top_right_corner = 0");
    expect(tileset).toContain("texture_filter = 1");

    // 3. Aseprite 9-slice metadata ($slice = 6 -> center { x: 6, y: 6, w: 36, h: 20 })
    const uiAse = JSON.parse(readFileSync(join(uiOut, "ui-panel.aseprite.json"), "utf8")) as {
      meta: { slices?: Array<{ keys: Array<{ center: { x: number; y: number; w: number; h: number } }> }> };
    };
    expect(uiAse.meta.slices?.[0]?.keys[0]?.center).toEqual({ x: 6, y: 6, w: 36, h: 20 });
  });

  it("packs multiple graphs into a deterministic deduplicated mega-atlas with paired normal map", async () => {
    const out1 = join(workDir, "pack1");
    const out2 = join(workDir, "pack2");
    const argsFor = (out: string) => [
      "pack",
      join(DEMO_GAME, "assets/src"),
      "--out",
      out,
      "--name",
      "mega",
      "--format",
      "texturepacker",
      "--dedupe",
      "--all-clips",
      "--padding",
      "1",
      "--manifest",
      "mega.manifest.json",
      "--codegen",
      "ts",
    ];
    const [log1] = await allSettledOrThrow([
      runCliAsync(argsFor(out1), { poolGroup: "detA" }),
      runCliAsync(argsFor(out2), { poolGroup: "detB" }),
    ] as const);

    expect(log1).toContain("重複排除:");
    // 48 total frames should deduplicate down to strictly fewer unique frames
    const match = log1.match(/重複排除: (\d+) -> (\d+)/);
    expect(match).not.toBeNull();
    expect(Number(match![2])).toBeLessThan(Number(match![1]));

    const files1 = listFilesRecursive(out1);
    expect(files1).toEqual([
      "mega.atlas.json",
      "mega.catalog.ts",
      "mega.manifest.json",
      "mega.normal.png",
      "mega.png",
    ]);
    for (const f of files1) {
      expect(Buffer.compare(readFileSync(join(out1, f)), readFileSync(join(out2, f)))).toBe(0);
    }
  });

  it("lists and copies curated presets and passes strict audit across all samples/", async () => {
    const copied = join(workDir, "copied-sword.px.json");
    const [presetsRaw, , auditRaw] = await allSettledOrThrow([
      runCliAsync(["presets", "list", "--json"]),
      runCliAsync(["presets", "copy", "item-sword-iron", copied]).then(async () => {
        expect(existsSync(copied)).toBe(true);
        await runCliAsync(["validate", copied]);
      }),
      runCliAsync(["audit", SAMPLES, "--json"]),
    ] as const);

    const presetsJson = JSON.parse(presetsRaw) as Array<{
      name: string;
      category: string;
    }>;
    expect(presetsJson.length).toBeGreaterThanOrEqual(14);
    const categories = new Set(presetsJson.map((p) => p.category));
    expect(categories.has("item")).toBe(true);
    expect(categories.has("char")).toBe(true);
    expect(categories.has("tile")).toBe(true);
    expect(categories.has("ui")).toBe(true);

    const audit = JSON.parse(auditRaw) as {
      count: number;
      avgScore: number;
      totalErrors: number;
      files: Array<{ file: string; errors: number; score: number }>;
    };
    expect(audit.count).toBeGreaterThanOrEqual(14);
    expect(audit.avgScore).toBeGreaterThanOrEqual(95);
    expect(audit.totalErrors).toBe(0);
    for (const f of audit.files) {
      expect(f.errors).toBe(0);
    }
  });

  it("generates a zero-external-network self-contained preview HTML gallery & interactive tile tester", async () => {
    const htmlPath = join(SHOT_DIR, "gallery.html");
    runCli(["preview", SAMPLES, "--out", htmlPath, "--title", "pxgraph Sample Gallery"]);
    expect(existsSync(htmlPath)).toBe(true);

    const e2eGallery = await openE2EPage({ viewport: { width: 1280, height: 860 } });
    const page = e2eGallery.page;
    const externalRequests: string[] = [];
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on("request", (req) => {
      const u = req.url();
      if (!u.startsWith("file://") && !u.startsWith("data:")) externalRequests.push(u);
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    try {
      await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".card");
      await page.waitForTimeout(350);

      const cardCount = await page.locator(".card").count();
      expect(cardCount).toBeGreaterThanOrEqual(14);
      await page.screenshot({ path: join(SHOT_DIR, "preview-gallery.png") });

      // タイル確認タブへ切替 → 試し塗り
      await page.click("#tab-tiles");
      await page.waitForSelector("#tile-canvas");
      await page.waitForTimeout(250);
      const box = await page.locator("#tile-canvas").boundingBox();
      expect(box).not.toBeNull();
      // 中央付近を数マスクリックしてオートタイル連結を確認
      await page.mouse.click(box!.x + box!.width * 0.25, box!.y + box!.height * 0.35);
      await page.mouse.click(box!.x + box!.width * 0.33, box!.y + box!.height * 0.35);
      await page.mouse.click(box!.x + box!.width * 0.25, box!.y + box!.height * 0.48);
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(SHOT_DIR, "preview-tile-tester.png") });

      expect(externalRequests).toEqual([]);
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await e2eGallery.close();
    }
  });

  it(
    "completes full pipeline E2E: build demo-game -> run in Chromium -> edit knight in GUI editor -> rebuild -> verify live reflection in game",
    async () => {
      const tempDemo = join(workDir, "demo-game-e2e");
      cpSync(DEMO_GAME, tempDemo, { recursive: true });
      const configPath = join(tempDemo, "pxgraph.config.json");
      const knightSrc = join(tempDemo, "assets/src/knight.px.json");
      const originalKnightText = readFileSync(knightSrc, "utf8");

      // 1. 初期ビルド
      runCli(["build", configPath]);
      expect(existsSync(join(tempDemo, "assets/built/game.png"))).toBe(true);
      expect(existsSync(join(tempDemo, "assets/built/game.normal.png"))).toBe(true);
      expect(existsSync(join(tempDemo, "assets/godot/grass-autotile.tileset.tres"))).toBe(true);
      expect(existsSync(join(tempDemo, "assets/godot/px_catalog.gd"))).toBe(true);
      expect(existsSync(join(tempDemo, "assets/aseprite/knight.aseprite.json"))).toBe(true);

      // 2. 静的配信してプレイアブルデモゲームを検証
      const { server: gameServer, url: gameUrl } = await startStaticServer(tempDemo);
      let e2eGame: Awaited<ReturnType<typeof openE2EPage>> | undefined;
      try {
        e2eGame = await openE2EPage({ viewport: { width: 900, height: 700 } });
        const gamePage = e2eGame.page;
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const externalReqs: string[] = [];

      gamePage.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
      gamePage.on("pageerror", (err) => pageErrors.push(String(err)));
      gamePage.on("request", (req) => {
        const u = req.url();
        if (!u.startsWith(gameUrl) && !u.startsWith("data:")) externalReqs.push(u);
      });

      interface PxGameApi {
        setLighting(on: boolean): void;
        freezeAt(ms: number): void;
        getKnightArmorSampleCoord(): { x: number; y: number };
        sampleInternalPixel(x: number, y: number): [number, number, number, number];
        getAtlasInfo(): { image: string; normal: string | null; assetCount: number; clipCount: number };
      }

      const sampleKnightGreenCount = async (): Promise<number> => {
        return gamePage.evaluate(() => {
          const g = globalThis as unknown as { __PXGAME_API__: PxGameApi };
          const api = g.__PXGAME_API__;
          const c = api.getKnightArmorSampleCoord();
          let greenCount = 0;
          for (let dy = -6; dy <= 4; dy++) {
            for (let dx = -5; dx <= 5; dx++) {
              const [r, gr, b] = api.sampleInternalPixel(c.x + dx, c.y + dy);
              if (gr > r + 40 && gr > b + 25) greenCount++;
            }
          }
          return greenCount;
        });
      };

        await gamePage.goto(gameUrl, { waitUntil: "domcontentloaded" });
        await gamePage.waitForFunction(
          () => Boolean((globalThis as unknown as { __PXGAME_READY__?: boolean }).__PXGAME_READY__),
          { timeout: 10000 },
        );

        const atlasInfo = await gamePage.evaluate(() => {
          const g = globalThis as unknown as { __PXGAME_API__: PxGameApi };
          g.__PXGAME_API__.freezeAt(0);
          return g.__PXGAME_API__.getAtlasInfo();
        });
        expect(atlasInfo.image).toBe("game.png");
        expect(atlasInfo.normal).toBe("game.normal.png");
        expect(atlasInfo.assetCount).toBe(7);
        expect(atlasInfo.clipCount).toBeGreaterThanOrEqual(12);

        const greenBefore = await sampleKnightGreenCount();
        expect(greenBefore).toBe(0);
        await gamePage.screenshot({ path: join(SHOT_DIR, "demo-game-before.png") });

        // 2D 法線ライティング ON スクリーンショット
        await gamePage.evaluate(() => {
          const g = globalThis as unknown as { __PXGAME_API__: PxGameApi };
          g.__PXGAME_API__.setLighting(true);
        });
        await gamePage.waitForTimeout(100);
        await gamePage.screenshot({ path: join(SHOT_DIR, "demo-game-lit.png") });
        await gamePage.evaluate(() => {
          const g = globalThis as unknown as { __PXGAME_API__: PxGameApi };
          g.__PXGAME_API__.setLighting(false);
        });

        // 3. pxgraph editor GUI で knight.px.json の鎧の色をエメラルドグリーン (#28d868) に編集 → CST 書き戻し
        const editorServer = await startEditorServer({ file: knightSrc, port: 0, bundleDir: DIST });
        let e2eEditor: Awaited<ReturnType<typeof openE2EPage>> | undefined;
        try {
          e2eEditor = await openE2EPage({ viewport: { width: 1280, height: 820 } });
          const editorPage = e2eEditor.page;
          await editorPage.goto(editorServer.url, { waitUntil: "domcontentloaded" });
          await editorPage.waitForSelector('[data-testid="param-hex-armorColor"]');
          const armorHex = editorPage.locator('[data-testid="param-hex-armorColor"]');
          await armorHex.fill("#28d868");
          await armorHex.press("Enter");
          await editorPage.locator('[data-testid="sync-status"]', { hasText: "同期済み" }).waitFor();
          await editorPage.waitForTimeout(200);

          const editedKnightText = readFileSync(knightSrc, "utf8");
          expect(editedKnightText).not.toBe(originalKnightText);
          expect(JSON.parse(editedKnightText).params.armorColor.value.toLowerCase()).toBe("#28d868");
          // CST 最小差分: 1行だけ変わっていることを検証
          const origLines = originalKnightText.split("\n");
          const nextLines = editedKnightText.split("\n");
          expect(nextLines.filter((l, i) => l !== origLines[i]).length).toBe(1);
        } finally {
          await e2eEditor?.close();
          await editorServer.close();
        }

        // 4. pxgraph build で再ビルド → ゲーム再読み込みでリアルタイム反映を検証
        runCli(["build", configPath]);
        await gamePage.reload({ waitUntil: "domcontentloaded" });
        await gamePage.waitForFunction(
          () => Boolean((globalThis as unknown as { __PXGAME_READY__?: boolean }).__PXGAME_READY__),
          { timeout: 10000 },
        );
        await gamePage.evaluate(() => {
          const g = globalThis as unknown as { __PXGAME_API__: PxGameApi };
          g.__PXGAME_API__.freezeAt(0);
        });

        const greenAfter = await sampleKnightGreenCount();
        expect(greenAfter).toBeGreaterThanOrEqual(15);
        await gamePage.screenshot({ path: join(SHOT_DIR, "demo-game-after-gui-edit.png") });

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
        expect(externalReqs).toEqual([]);
      } finally {
        await e2eGame?.close();
        await new Promise<void>((res) => gameServer.close(() => res()));
      }
    },
    30000,
  );
});
