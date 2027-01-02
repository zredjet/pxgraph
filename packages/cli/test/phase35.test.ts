// Phase 35: pxgraph editor 大改修 Part 1 統合・セキュリティ・Playwright E2E テスト
// - POST /api/export-engine（Origin/Content-Type/パス境界/symlink/依存衝突拒否・Unity/Godot/Asepriteバイナリ/RPG Maker 4方向/ROM/GIF frameDurations）
// - EngineExportModal（GUI からワークスペースへのマルチエンジン書き出し）
// - TuneScreen（4方向セレクタ & 4方向並列ストリップ / live critique v3 + pixel-crawl SVG ハイライト + 4背景 1x チップ / frameDurations インライン編集 CST 反映）
// - GraphScreen（検索可能ノードパレット / エッジ上クリック挿入 / バイパスボタン & M キー / 13 ブレンドモード & replaceNodeType / groups 作成・折りたたみ・展開 / GUI 部品化 part extract）

import { LAYER_BLEND_MODES } from "@pxgraph/core";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openE2EPage } from "./helpers/shared-browser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEditorServer } from "../src/editor/server";

const ROOT = join(__dirname, "../../..");
const EXAMPLES = join(ROOT, "examples");
const DIST = join(ROOT, "packages/cli/dist");
const CAPTURE_DIR = process.env.PX_PHASE35_CAPTURE_DIR ? join(ROOT, process.env.PX_PHASE35_CAPTURE_DIR) : null;

function readGifFrameDelaysMs(buf: Uint8Array): number[] {
  const delays: number[] = [];
  for (let i = 0; i + 7 < buf.length; i++) {
    // Graphic Control Extension: 0x21 0xF9 0x04 <packed> <delayLo> <delayHi> <transIdx> 0x00
    if (buf[i] === 0x21 && buf[i + 1] === 0xf9 && buf[i + 2] === 0x04 && buf[i + 7] === 0x00) {
      const cs = buf[i + 4]! | (buf[i + 5]! << 8);
      delays.push(cs * 10);
      i += 7;
    }
  }
  return delays;
}

describe("Phase 35: pxgraph editor Overhaul Part 1", () => {
  let workDir: string;
  let outsideDir: string;

  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-p35-work-"));
    outsideDir = mkdtempSync(join(tmpdir(), "pxgraph-p35-outside-"));
    copyFileSync(join(EXAMPLES, "sword.px.json"), join(workDir, "sword.px.json"));
    copyFileSync(join(EXAMPLES, "hero-4dir.px.json"), join(workDir, "hero-4dir.px.json"));
    copyFileSync(join(EXAMPLES, "pxgraph.style.json"), join(workDir, "pxgraph.style.json"));
    copyFileSync(join(EXAMPLES, "sprite-hit.px.json"), join(workDir, "sprite-hit.px.json"));
    cpSync(join(EXAMPLES, "assets"), join(workDir, "assets"), { recursive: true });

    // pixel-crawl 発生 & frameDurations を持つ検証用アニメフィクスチャ
    const crawlFixture = {
      version: 1,
      description: "Phase 35 critique & frameDurations 検証用フィクスチャ",
      canvas: {
        size: [16, 16],
        frames: 4,
        fps: 8,
        frameDurations: [180, 90, 180, 90],
        loop: true,
        tile: false,
        anchor: [8, 14],
      },
      palette: {
        ink: "#181425",
        body: ["#3b5dc9", "#41a6f6", "#73eff7"],
        flick: "#feae34",
      },
      nodes: {
        body: {
          type: "draw.ellipse",
          x: 3,
          y: 3,
          w: 10,
          h: 10,
          ramp: "@body",
        },
        // フレーム 1 だけ中央の 1px が別色へ点滅 → pixel-crawl (color_flicker) を確実に検出させる
        spark: {
          type: "draw.rect",
          x: 8,
          y: 8,
          w: 1,
          h: "if(eq(frame, 1), 1, 0)",
          color: "@flick",
        },
        lined: {
          type: "pixel.outline",
          in: "body",
          color: "@ink",
        },
        merged: {
          type: "composite.layers",
          layers: ["lined", "spark"],
        },
        out: {
          type: "output.sheet",
          in: "merged",
        },
      },
    };
    writeFileSync(join(workDir, "crawl-dur.px.json"), JSON.stringify(crawlFixture, null, 2) + "\n", "utf8");

    // ワークスペース外への symlink、dangling symlink、出力先内のファイル symlink を作成（セキュリティ検証用）
    symlinkSync(outsideDir, join(workDir, "escape-link"));
    symlinkSync(join(outsideDir, "does-not-exist"), join(workDir, "dangling-link"));
    const victimFile = join(outsideDir, "victim.txt");
    writeFileSync(victimFile, "SENTINEL_UNTOUCHED", "utf8");
    mkdirSync(join(workDir, "out-sym-file"), { recursive: true });
    symlinkSync(victimFile, join(workDir, "out-sym-file", "crawl-dur.sheet.png"));
    mkdirSync(join(workDir, "out-sym-unity"), { recursive: true });
    symlinkSync(victimFile, join(workDir, "out-sym-unity", "crawl-dur.sheet.png.meta"));
    mkdirSync(join(workDir, "out-sym-input"), { recursive: true });
    symlinkSync(join(workDir, "crawl-dur.px.json"), join(workDir, "out-sym-input", "crawl-dur.sheet.png"));

    if (CAPTURE_DIR) mkdirSync(CAPTURE_DIR, { recursive: true });
  });

  afterAll(async () => {
    rmSync(workDir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  });

  it("enforces strict security boundaries and exports Unity/Godot/Aseprite/RPGMaker/ROM/GIF via /api/export-engine", async () => {
    const file = join(workDir, "crawl-dur.px.json");
    const server = await startEditorServer({ file, port: 0, bundleDir: DIST });
    try {
      // 1. 外部 Origin 拒否（403）
      const badOrigin = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://evil.example" },
        body: JSON.stringify({ format: "unity", outDir: "out-bad" }),
      });
      expect(badOrigin.status).toBe(403);

      // 2. 不正 Content-Type 拒否（415、application/json-invalid 含む）
      for (const badHeader of ["text/plain", "application/json-invalid"]) {
        const badCt = await fetch(`${server.url}api/export-engine`, {
          method: "POST",
          headers: { "Content-Type": badHeader },
          body: JSON.stringify({ format: "unity", outDir: "out-bad" }),
        });
        expect(badCt.status, `Content-Type=${badHeader} must be rejected`).toBe(415);
      }

      // 3. 絶対パス拒否（400）、パストラバーサル / ルート "." / symlink 脱出 / dangling symlink を拒否（403）
      const absRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "unity", outDir: "/tmp/escape-px" }),
      });
      expect(absRes.status).toBe(400);

      for (const badOut of ["../escape", ".", "./", "escape-link", "escape-link/sub", "dangling-link", "dangling-link/sub"]) {
        const r = await fetch(`${server.url}api/export-engine`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ format: "unity", outDir: badOut }),
        });
        expect(r.status, `outDir=${badOut} must be rejected`).toBe(403);
      }

      // 3b. 出力ディレクトリ内の既存ファイル symlink（外部ファイル／入力ファイル宛）を 403 拒否し無傷を保証
      const originalCrawlText = readFileSync(file, "utf8");
      const symSheetRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "sheet", outDir: "out-sym-file" }),
      });
      expect(symSheetRes.status).toBe(403);
      expect(readFileSync(join(outsideDir, "victim.txt"), "utf8")).toBe("SENTINEL_UNTOUCHED");

      const symUnityRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "unity", outDir: "out-sym-unity" }),
      });
      expect(symUnityRes.status).toBe(403);
      expect(readFileSync(join(outsideDir, "victim.txt"), "utf8")).toBe("SENTINEL_UNTOUCHED");

      const symInputRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "sheet", outDir: "out-sym-input" }),
      });
      expect(symInputRes.status).toBe(403);
      expect(readFileSync(file, "utf8")).toBe(originalCrawlText);

      // 3c. 兄弟グラフ（sprite-hit.px.json）の依存 assets/ フォルダへの書き出しも 403 保護
      const siblingDepRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "sheet", outDir: "assets" }),
      });
      expect(siblingDepRes.status).toBe(403);

      // 3d. expectedFile / expectedRevision 不一致時は 409 Conflict を返す
      const staleFileRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "sheet", outDir: "out-stale", expectedFile: "other.px.json" }),
      });
      expect(staleFileRes.status).toBe(409);

      const staleRevRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "sheet", outDir: "out-stale", expectedRevision: "stale-rev" }),
      });
      expect(staleRevRes.status).toBe(409);

      // 3e. 過大な GIF メモリ要求は 422 で事前遮断（POST /api/export）
      const hugeGifRes = await fetch(`${server.url}api/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "gif",
          width: 512,
          height: 512,
          fps: 8,
          loop: true,
          scale: 16,
          frames: [Buffer.alloc(512 * 512 * 4).toString("base64")],
        }),
      });
      expect(hugeGifRes.status).toBe(422);

      // 4. 未知のフォーマット拒否（400）
      const badFmt = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "unknown-fmt", outDir: "out-u" }),
      });
      expect(badFmt.status).toBe(400);

      // 5. GIF 書き出し（frameDurations [180, 90, 180, 90] が実バイナリに保持されること）
      const gifRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "gif", outDir: "out-gif", scale: 2 }),
      });
      expect(gifRes.status).toBe(200);
      const gifBody = (await gifRes.json()) as { files: string[]; outDir: string };
      expect(gifBody.files).toEqual(["crawl-dur.gif"]);
      const gifBytes = new Uint8Array(readFileSync(join(workDir, "out-gif", "crawl-dur.gif")));
      expect(readGifFrameDelaysMs(gifBytes)).toEqual([180, 90, 180, 90]);

      // 6. POST /api/export でも frameDurations を尊重すること
      const dlGifRes = await fetch(`${server.url}api/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "gif",
          width: 4,
          height: 4,
          fps: 8,
          loop: true,
          scale: 1,
          frameDurations: [210, 70],
          frames: [
            Buffer.from(new Uint8Array(4 * 4 * 4).fill(255)).toString("base64"),
            Buffer.from(new Uint8Array(4 * 4 * 4).fill(128)).toString("base64"),
          ],
        }),
      });
      expect(dlGifRes.status).toBe(200);
      const dlBytes = new Uint8Array(await dlGifRes.arrayBuffer());
      expect(readGifFrameDelaysMs(dlBytes)).toEqual([210, 70]);

      // 7. Unity / Godot / Aseprite バイナリ / ROM SNES 書き出し成功
      const unityRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "unity", outDir: "out-api-unity" }),
      });
      expect(unityRes.status).toBe(200);
      const unityBody = (await unityRes.json()) as { files: string[] };
      expect(unityBody.files.some((f) => f.endsWith(".png"))).toBe(true);
      expect(unityBody.files.some((f) => f.endsWith(".png.meta"))).toBe(true);

      const godotRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "godot", outDir: "out-api-godot" }),
      });
      expect(godotRes.status).toBe(200);
      const godotBody = (await godotRes.json()) as { files: string[] };
      expect(godotBody.files.some((f) => f.endsWith(".tres"))).toBe(true);

      const aseRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "aseprite-bin", outDir: "out-api-ase" }),
      });
      expect(aseRes.status).toBe(200);
      const aseBody = (await aseRes.json()) as { files: string[] };
      const aseName = aseBody.files.find((f) => f.endsWith(".aseprite"));
      expect(aseName).toBeDefined();
      const aseBytes = readFileSync(join(workDir, "out-api-ase", aseName!));
      // Aseprite magic word 0xA5E0 at offset 4 (LE: 0xE0, 0xA5)
      expect(aseBytes[4]).toBe(0xe0);
      expect(aseBytes[5]).toBe(0xa5);

      const romRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "rom-snes", outDir: "out-api-snes" }),
      });
      expect(romRes.status).toBe(200);
      const romBody = (await romRes.json()) as { files: string[] };
      expect(romBody.files.some((f) => f.endsWith(".4bpp"))).toBe(true);
      expect(romBody.files.some((f) => f.endsWith(".pal"))).toBe(true);

      // 8. 4方向キャラ（hero-4dir.px.json）へ切替えて RPG Maker MZ 4方向シート書き出し
      const swHero = await fetch(`${server.url}api/switch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: "hero-4dir.px.json" }),
      });
      expect(swHero.status).toBe(200);
      const rmRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "rpgmaker", outDir: "out-api-rpgmaker" }),
      });
      expect(rmRes.status).toBe(200);
      const rmBody = (await rmRes.json()) as { files: string[] };
      expect(rmBody.files.some((f) => f.includes("$hero-4dir") && f.endsWith(".png"))).toBe(true);

      // 8b. rpgmaker + allClips の未対応組み合わせは 400 拒否
      const rmAllClipsBad = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "rpgmaker", outDir: "out-api-rm-bad", allClips: true }),
      });
      expect(rmAllClipsBad.status).toBe(400);

      // 8c. sheet + allClips がイベント配列（フレームオフセット済み）を欠落なく出力すること
      const allClipsRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "sheet", outDir: "out-api-allclips", allClips: true }),
      });
      expect(allClipsRes.status).toBe(200);
      const allClipsMeta = JSON.parse(readFileSync(join(workDir, "out-api-allclips", "hero-4dir.sheet.json"), "utf8")) as {
        clips?: Array<{ name: string; from: number; to: number }>;
        events?: Array<{ frame: number; name: string }>;
      };
      expect(allClipsMeta.clips?.length).toBeGreaterThanOrEqual(3);
      expect(allClipsMeta.events?.length ?? 0).toBeGreaterThanOrEqual(4);
      expect(allClipsMeta.events?.some((ev) => ev.name === "sfx_slash" && ev.frame >= 8)).toBe(true);

      // 8d. rpgmaker-window & rpgmaker-sv-actor（source パスがワークスペース相対でホストパス漏洩なし）
      const winRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "rpgmaker-window", outDir: "out-api-window" }),
      });
      expect(winRes.status).toBe(200);
      const winJson = readFileSync(join(workDir, "out-api-window", "hero-4dir.window.json"), "utf8");
      expect(winJson).not.toContain("..");

      const svRes = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "rpgmaker-sv-actor", outDir: "out-api-sv", direction: "right" }),
      });
      expect(svRes.status).toBe(200);
      const svJson = readFileSync(join(workDir, "out-api-sv", "hero-4dir.sv_actor.json"), "utf8");
      expect(svJson).not.toContain("..");

      // 9. image.load 依存リソースディレクトリとの衝突拒否（sprite-hit.px.json は assets/ を参照）
      const swSprite = await fetch(`${server.url}api/switch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: "sprite-hit.px.json" }),
      });
      expect(swSprite.status).toBe(200);
      const depCollision = await fetch(`${server.url}api/export-engine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "sheet", outDir: "assets" }),
      });
      expect(depCollision.status).toBe(403);
    } finally {
      await server.close();
    }
  });

  it("drives EngineExportModal, TuneScreen (4-dir/critique/frameDurations), and GraphScreen (palette/edge-insert/bypass/groups/part-extract) in Chromium", async () => {
    const heroFile = join(workDir, "hero-4dir.px.json");
    const crawlFile = join(workDir, "crawl-dur.px.json");
    const swordFile = join(workDir, "sword.px.json");
    const originalSword = readFileSync(swordFile, "utf8");
    const server = await startEditorServer({ file: heroFile, port: 0, bundleDir: DIST });
    let e2e: Awaited<ReturnType<typeof openE2EPage>> | null = null;
    const externalRequests: string[] = [];
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    try {
      e2e = await openE2EPage({ viewport: { width: 1280, height: 820 } });
      const page = e2e.page;
      page.on("request", (req) => {
        const u = req.url();
        if (!u.startsWith("http://127.0.0.1:") && !u.startsWith("data:") && !u.startsWith("blob:")) {
          externalRequests.push(u);
        }
      });
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
      page.on("pageerror", (err) => pageErrors.push(err.message));

      await page.goto(server.url, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-testid="pixel-stage"]');

      // --- A. TuneScreen: 4方向セレクタ & 4方向並列ストリップ ---
      await page.waitForSelector('[data-testid="dir-selector"]');
      await page.click('[data-testid="dir-btn-right"]');
      expect(await page.getAttribute('[data-testid="dir-btn-right"]', "aria-pressed")).toBe("true");

      await page.click('[data-testid="toggle-dir4-strip"]');
      await page.waitForSelector('[data-testid="dir4-strip"]');
      for (const d of ["down", "left", "right", "up"]) {
        expect(await page.locator(`[data-testid="dir4-card-${d}"]`).isVisible()).toBe(true);
      }

      // 職人批評パネルを開いて 4背景 1x 実寸チップを検証
      await page.locator(".px-sec__toggle", { hasText: "職人批評" }).click();
      await page.waitForSelector('[data-testid="critique-section"]');
      await page.waitForSelector('[data-testid="critique-4bg-chips"]');
      expect(await page.locator('[data-testid="critique-4bg-chips"] canvas').count()).toBe(4);

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "p35-tune-hero4dir-dark.png") });
        await page.click('[data-testid="btn-theme"]');
        await page.waitForTimeout(200);
        await page.screenshot({ path: join(CAPTURE_DIR, "p35-tune-hero4dir-light.png") });
        await page.click('[data-testid="btn-theme"]');
        await page.waitForTimeout(150);
      }

      // --- B. EngineExportModal: GUI からワークスペースへマルチエンジン書き出し ---
      await page.click('[data-testid="btn-open-export"]');
      await page.waitForSelector('[data-testid="engine-export-modal"]');
      await page.selectOption('[data-testid="export-format-select"]', "rpgmaker");
      await page.fill('[data-testid="export-outdir-input"]', "out-gui-mz");
      await page.click('[data-testid="export-engine-run"]');
      await page.waitForSelector('[data-testid="export-engine-result"]');
      expect(existsSync(join(workDir, "out-gui-mz"))).toBe(true);

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "p35-export-modal-dark.png") });
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);

      // --- C. TuneScreen: pixel-crawl SVG ハイライト & frameDurations インライン編集 ---
      await page.click('[data-testid="file-switcher"]');
      await page.locator(".px-menu button", { hasText: "crawl-dur.px.json" }).click();
      await page.waitForSelector('[data-testid="frame-durations-bar"]');

      // フレーム 1 へ切替えて批評オーバーレイ ON → crawl hit rect が SVG 上に出ることを確認
      const filmThumbs = page.locator(".px-film button");
      await filmThumbs.nth(1).click();
      await page.waitForTimeout(150);
      await page.click('[data-testid="toggle-critique-overlay"]');
      await page.waitForSelector('[data-testid="critique-crawl-hit"]');
      expect(await page.locator('[data-testid="critique-crawl-hit"]').count()).toBeGreaterThan(0);

      // frameDurations[0] を 180 -> 250 へ「1 文字ずつキーボード手入力」して途中値 < 10 でも弾かれず CST 書戻しされることを検証
      const dur0 = page.locator('[data-testid="frame-dur-input-0"]');
      await dur0.click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Backspace");
      await dur0.pressSequentially("250");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(250);
      const updatedCrawl = JSON.parse(readFileSync(crawlFile, "utf8")) as {
        canvas: { frameDurations: number[] };
      };
      expect(updatedCrawl.canvas.frameDurations).toEqual([250, 90, 180, 90]);

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "p35-tune-critique-dark.png") });
      }

      // --- D. GraphScreen: パレット検索 / エッジ挿入 / バイパス & M キー / 13 ブレンド / replaceNodeType / グループ化 / 部品化 ---
      await page.click('[data-testid="file-switcher"]');
      await page.locator(".px-menu button", { hasText: "sword.px.json" }).click();
      await page.waitForTimeout(200);
      await page.click('[data-testid="tab-graph"]');
      await page.waitForSelector('[data-testid="flow-node-lined"]');

      // 1. 検索可能ノードパレットを開いて xform.mirror を検索＆追加 → Undo
      await page.click('[data-testid="graph-add-node-btn"]');
      await page.waitForSelector('[data-testid="node-palette"]');
      await page.fill('[data-testid="node-palette-search"]', "mirror");
      await page.click('[data-testid="palette-node-xform.mirror"]');
      await page.waitForTimeout(200);
      expect(readFileSync(swordFile, "utf8")).toContain('"xform.mirror"');
      await page.click('[data-testid="btn-undo"]');
      await page.waitForTimeout(180);
      expect(readFileSync(swordFile, "utf8")).toBe(originalSword);
      await page.fill('[data-testid="node-palette-search"]', "");

      // 2. Inspector の 13 ブレンドモード確認（merged ノードを選択、専用 data-testid で厳密一致検証）
      await page.click('[data-testid="flow-node-merged"]');
      await page.waitForSelector('[data-testid="graph-inspector"]');
      const blendOptions = await page
        .locator('[data-testid="layer-blend-mode"]')
        .first()
        .locator("option")
        .allTextContents();
      expect(blendOptions).toEqual([...LAYER_BLEND_MODES]);

      // 2b. モーダルが開いている間は M キーが背後ノードを変更しないこと
      await page.click('[data-testid="flow-node-lined"]');
      await page.click('[data-testid="btn-open-export"]');
      await page.waitForSelector('[data-testid="engine-export-modal"]');
      await page.keyboard.press("m");
      await page.waitForTimeout(150);
      expect(readFileSync(swordFile, "utf8")).not.toContain('"disabled": true');
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);

      // 2c. 複数ノード同時削除（grip + blade）が merged.layers の無関係レイヤー（pommel / guard）を壊さないこと → Undo
      await page.click('[data-testid="flow-node-grip"]');
      await page.keyboard.down("Shift");
      await page.click('[data-testid="flow-node-blade"]');
      await page.keyboard.up("Shift");
      await page.waitForTimeout(150);
      await page.keyboard.press("Backspace");
      await page.waitForTimeout(250);
      const afterMultiDel = JSON.parse(readFileSync(swordFile, "utf8")) as {
        nodes: { merged?: { layers?: unknown[] } };
      };
      expect(afterMultiDel.nodes.merged?.layers).toEqual(["pommel", "guard"]);
      await page.click('[data-testid="btn-undo"]');
      await page.waitForTimeout(180);
      await page.click('[data-testid="btn-undo"]');
      await page.waitForTimeout(180);
      expect(readFileSync(swordFile, "utf8")).toBe(originalSword);

      // 3. per-node ヘッダのバイパスボタン + M キーでトグル
      await page.click('[data-testid="node-bypass-lined"]');
      await page.waitForTimeout(200);
      expect(readFileSync(swordFile, "utf8")).toContain('"disabled": true');
      expect(await page.locator('[data-testid="flow-node-lined"]').getAttribute("class")).toContain("px-node--disabled");

      // lined を選択して M キーでバイパス解除
      await page.click('[data-testid="flow-node-lined"]');
      await page.waitForSelector('[data-testid="inspector-disabled-toggle"]');
      await page.keyboard.press("m");
      await page.waitForTimeout(200);
      expect(readFileSync(swordFile, "utf8")).not.toContain('"disabled": true');

      // 4. Inspector の replaceNodeType で pixel.outline -> xform.mirror へ置換 → Undo
      await page.waitForSelector('[data-testid="inspector-replace-type"]');
      await page.selectOption('[data-testid="inspector-replace-type"]', "xform.mirror");
      await page.waitForTimeout(200);
      expect(readFileSync(swordFile, "utf8")).toContain('"type": "xform.mirror"');
      await page.click('[data-testid="btn-undo"]');
      await page.waitForTimeout(180);
      expect(readFileSync(swordFile, "utf8")).toBe(originalSword);

      // 5. エッジをクリック → エッジ挿入バーから xform.mirror を直列挿入 → Undo
      const edgePath = page.locator(".react-flow__edge-interaction").first();
      await edgePath.click({ force: true });
      await page.waitForSelector('[data-testid="edge-insert-bar"]');
      await page.click('[data-testid="edge-insert-xform.mirror"]');
      await page.waitForTimeout(200);
      expect(readFileSync(swordFile, "utf8")).toContain('"xform.mirror"');
      await page.click('[data-testid="btn-undo"]');
      await page.waitForTimeout(180);
      expect(readFileSync(swordFile, "utf8")).toBe(originalSword);

      // 6. 複数ノード選択（shaded + lined）→ グループ化 → 折りたたみ → 展開
      await page.click('[data-testid="flow-node-shaded"]');
      await page.keyboard.down("Shift");
      await page.click('[data-testid="flow-node-lined"]');
      await page.keyboard.up("Shift");
      await page.waitForTimeout(150);

      await page.click('[data-testid="btn-group-selected"]');
      await page.waitForSelector('[data-testid="group-create-popover"]');
      await page.fill('[data-testid="group-label-input"]', "仕上げ");
      await page.click('[data-testid="group-create-submit"]');
      await page.waitForSelector('[data-testid="group-frame-group1"]');
      const afterGroupJson = JSON.parse(readFileSync(swordFile, "utf8")) as {
        groups?: Record<string, { label: string; nodes: string[] }>;
      };
      expect(afterGroupJson.groups?.group1?.label).toBe("仕上げ");
      expect([...(afterGroupJson.groups?.group1?.nodes ?? [])].sort()).toEqual(["lined", "shaded"]);

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "p35-graph-dark.png") });
        await page.click('[data-testid="btn-theme"]');
        await page.waitForTimeout(200);
        await page.screenshot({ path: join(CAPTURE_DIR, "p35-graph-light.png") });
        await page.click('[data-testid="btn-theme"]');
        await page.waitForTimeout(150);
      }

      // グループ折りたたみ → 選択解除済みのため M キーで隠しノードがバイパスされないこと → 展開
      await page.click('[data-testid="group-collapse-group1"]');
      await page.waitForSelector('[data-testid="group-collapsed-group1"]');
      expect(await page.locator('[data-testid="flow-node-shaded"]').count()).toBe(0);
      await page.keyboard.press("m");
      await page.waitForTimeout(150);
      expect(readFileSync(swordFile, "utf8")).not.toContain('"disabled": true');
      await page.click('[data-testid="group-expand-group1"]');
      await page.waitForSelector('[data-testid="group-frame-group1"]');
      await page.waitForSelector('[data-testid="flow-node-shaded"]');

      // 7. GUI 部品化（shaded + lined を選択 → part.finishFx へ抽出）＆必須入力切断後の再接続復旧検証
      await page.click('[data-testid="flow-node-shaded"]');
      await page.keyboard.down("Shift");
      await page.click('[data-testid="flow-node-lined"]');
      await page.keyboard.up("Shift");
      await page.waitForTimeout(150);

      await page.click('[data-testid="btn-extract-part"]');
      await page.waitForSelector('[data-testid="part-extract-popover"]');
      await page.fill('[data-testid="part-name-input"]', "finishFx");
      await page.click('[data-testid="part-extract-submit"]');
      await page.waitForTimeout(250);
      const afterPart = readFileSync(swordFile, "utf8");
      expect(afterPart).toContain('"parts"');
      expect(afterPart).toContain('"part.finishFx"');

      // part.finishFx の必須入力 merged を切断（コンパイルエラー状態）→ raw parts フォールバックで入力 select が消えず再接続できること
      const partInputSel = page.locator('[data-testid="graph-inspector"] select[aria-label="入力 merged"]');
      await partInputSel.waitFor({ state: "visible" });
      await partInputSel.selectOption("");
      await page.waitForTimeout(200);
      expect(await partInputSel.isVisible()).toBe(true);
      await partInputSel.selectOption("merged");
      await page.waitForTimeout(200);
      expect(readFileSync(swordFile, "utf8")).toContain('"merged": "merged"');

      // 外部通信ゼロ & コンソール/ページエラーゼロ
      expect(externalRequests).toEqual([]);
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await e2e?.close();
      await server.close();
    }
  }, 60_000);
});
