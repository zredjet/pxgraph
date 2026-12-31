import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEditorServer } from "../src/editor/server";

const ROOT = join(__dirname, "../../..");
const EXAMPLES = join(ROOT, "examples");
const DIST = join(ROOT, "packages/cli/dist");
const CAPTURE_DIR = process.env.CAPTURE_EDITOR_SHOTS ? join(ROOT, "out/editor-shots") : null;

describe("pxgraph editor server & GUI E2E", () => {
  let workDir: string;
  let browser: Browser;

  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-editor-test-"));
    copyFileSync(join(EXAMPLES, "sword.px.json"), join(workDir, "sword.px.json"));
    copyFileSync(join(EXAMPLES, "recipe-slime.px.json"), join(workDir, "recipe-slime.px.json"));
    copyFileSync(join(EXAMPLES, "brick-wall.px.json"), join(workDir, "brick-wall.px.json"));
    copyFileSync(join(EXAMPLES, "sprite-hit.px.json"), join(workDir, "sprite-hit.px.json"));
    cpSync(join(EXAMPLES, "assets"), join(workDir, "assets"), { recursive: true });
    if (CAPTURE_DIR) mkdirSync(CAPTURE_DIR, { recursive: true });
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
    rmSync(workDir, { recursive: true, force: true });
  });

  it("enforces local-only security, CSP, atomic PUT, 409 conflict, file switch, and export", async () => {
    const file = join(workDir, "sword.px.json");
    const server = await startEditorServer({ file, port: 0, bundleDir: DIST });
    try {
      // 1. HTML + CSP ヘッダ
      const htmlRes = await fetch(server.url);
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get("content-security-policy")).toContain("default-src 'self'");

      // 2. バンドル・フォント・ライセンス文配信
      const jsRes = await fetch(`${server.url}editor.js`);
      expect(jsRes.status).toBe(200);
      const cssRes = await fetch(`${server.url}editor.css`);
      expect(cssRes.status).toBe(200);
      const fontRes = await fetch(`${server.url}IBMPlexMono-Regular.woff2`);
      expect(fontRes.status).toBe(200);
      const licRes = await fetch(`${server.url}IBMPlex-LICENSE.txt`);
      expect(licRes.status).toBe(200);

      // 3. 外部 Origin からの書き込み拒否（403）
      const badOrigin = await fetch(`${server.url}api/graph`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
        body: JSON.stringify({ text: "{}", baseRevision: "x" }),
      });
      expect(badOrigin.status).toBe(403);

      // 4. GET /api/graph + 壊れた JSON 拒否（422）+ 古いリビジョン競合（409）
      const gRes = await fetch(`${server.url}api/graph`);
      const graph = (await gRes.json()) as { name: string; text: string; revision: string; files: string[] };
      expect(graph.name).toBe("sword.px.json");
      expect(graph.files).toContain("brick-wall.px.json");

      const badJson = await fetch(`${server.url}api/graph`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "{ invalid", baseRevision: graph.revision }),
      });
      expect(badJson.status).toBe(422);

      const stale = await fetch(`${server.url}api/graph`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: graph.text, baseRevision: "stale-rev" }),
      });
      expect(stale.status).toBe(409);

      // 5. ファイル切替（POST /api/switch）→ image.load 含む sprite-hit.px.json
      const swRes = await fetch(`${server.url}api/switch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: "sprite-hit.px.json" }),
      });
      expect(swRes.status).toBe(200);
      const swGraph = (await swRes.json()) as { name: string; images: Record<string, { key?: string }> };
      expect(swGraph.name).toBe("sprite-hit.px.json");
      const firstImg = Object.values(swGraph.images)[0];
      expect(firstImg?.key).toBeTruthy();
      const imgDataRes = await fetch(`${server.url}api/image/${firstImg!.key}`);
      expect(imgDataRes.status).toBe(200);

      // 6. Export API (PNG & GIF)
      const rgba16 = Buffer.alloc(4 * 4 * 4, 200).toString("base64");
      const pngExp = await fetch(`${server.url}api/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "sheet", width: 4, height: 4, fps: 8, loop: false, scale: 1, frames: [rgba16] }),
      });
      expect(pngExp.status).toBe(200);
      expect(pngExp.headers.get("content-type")).toBe("image/png");

      const gifExp = await fetch(`${server.url}api/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "gif", width: 4, height: 4, fps: 8, loop: true, scale: 2, frames: [rgba16] }),
      });
      expect(gifExp.status).toBe(200);
      expect(gifExp.headers.get("content-type")).toBe("image/gif");
    } finally {
      await server.close();
    }
  });

  it("edits params, palette, 1px touch-up, graph nodes, undoes cleanly, and reflects external AI edits within 3s", async () => {
    const swordFile = join(workDir, "sword.px.json");
    const originalSword = readFileSync(swordFile, "utf8");
    const server = await startEditorServer({ file: swordFile, port: 0, bundleDir: DIST });

    const page = await browser.newPage({ viewport: { width: 1360, height: 840 } });
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const externalRequests: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("request", (req) => {
      const url = req.url();
      if (!url.startsWith(server.url) && !url.startsWith("data:") && !url.startsWith("blob:")) {
        externalRequests.push(url);
      }
    });

    try {
      await page.goto(server.url, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="pixel-stage"]');
      await page.locator('[data-testid="sync-status"]', { hasText: "同期済み" }).waitFor();

      // 初期調整画面のスクリーンショット（暗テーマ）
      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "tune-sword-dark.png") });
      }

      // 1. params 編集 → CST 書き戻し（未編集行に差分なし）→ Undo でバイト完全復元
      const bladeWidthInput = page.locator('[data-testid="param-num-bladeWidth"]');
      const beforeVal = await bladeWidthInput.inputValue();
      const nextVal = String(Number(beforeVal) + 1);
      await bladeWidthInput.fill(nextVal);
      await page.locator('[data-testid="sync-status"]', { hasText: "同期済み" }).waitFor();
      await page.waitForTimeout(120);
      const afterParamText = readFileSync(swordFile, "utf8");
      expect(afterParamText).not.toBe(originalSword);
      expect(JSON.parse(afterParamText).params.bladeWidth.value).toBe(Number(nextVal));
      // 変更行が 1 行だけであることを確認
      const origLines = originalSword.split("\n");
      const newLines = afterParamText.split("\n");
      expect(newLines.filter((l, i) => l !== origLines[i]).length).toBe(1);

      // Undo で元ファイルと 1 バイトも違わず戻る
      await page.click('[data-testid="btn-undo"]');
      await page.waitForTimeout(150);
      expect(readFileSync(swordFile, "utf8")).toBe(originalSword);

      // 2. 拡大プレビュー上で軽量 1px タッチアップ → pixel.patch へ CST 書き戻し → Undo で完全復元
      await page.click('[data-testid="tool-pen"]');
      const stage = page.locator('[data-testid="pixel-stage"]');
      const box = await stage.boundingBox();
      expect(box).not.toBeNull();
      // 座標 (2, 2) 付近をクリックして 1px 打つ
      await page.mouse.click(box!.x + box!.width * 0.15, box!.y + box!.height * 0.15);
      await page.waitForTimeout(200);
      const afterTouchText = readFileSync(swordFile, "utf8");
      expect(afterTouchText).not.toBe(originalSword);
      expect(JSON.parse(afterTouchText).nodes.polish.pixels.length).toBe(
        JSON.parse(originalSword).nodes.polish.pixels.length + 1,
      );

      await page.click('[data-testid="btn-undo"]');
      await page.waitForTimeout(180);
      expect(readFileSync(swordFile, "utf8")).toBe(originalSword);

      // 3. 外部（AI CLI）からのファイル書き換えが 3 秒以内に画面へ反映される
      const externalEdited = originalSword.replace('"value": "#8ea8c7"', '"value": "#38b764"');
      expect(externalEdited).not.toBe(originalSword);
      const t0 = Date.now();
      writeFileSync(swordFile, externalEdited, "utf8");
      await page.waitForSelector('[data-testid="notice-external"]', { timeout: 3000 });
      const elapsed = Date.now() - t0;
      expect(elapsed).toBeLessThan(3000);
      const hexVal = await page.locator('[data-testid="param-hex-bladeColor"]').inputValue();
      expect(hexVal.toLowerCase()).toBe("#38b764");

      // 戻してグラフ画面も確認
      writeFileSync(swordFile, originalSword, "utf8");
      await page.waitForTimeout(300);

      // 4. グラフ画面: ノード・サムネイル表示・ノード選択・ノード追加 → Undo
      await page.click('[data-testid="tab-graph"]');
      await page.waitForSelector('[data-testid="flow-node-out"]');
      await page.click('[data-testid="flow-node-lined"]');
      await page.waitForSelector('[data-testid="graph-inspector"]');
      await page.waitForTimeout(250);

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "graph-sword-dark.png") });
      }

      // ノード追加メニューから pixel.cleanup を追加 → ファイルへ反映 → Undo で完全復元
      await page.click('[data-testid="graph-add-node-btn"]');
      await page.waitForSelector('[data-testid="graph-add-node-menu"]');
      await page.locator('[data-testid="graph-add-node-menu"] button', { hasText: "pixel.cleanup" }).click();
      await page.waitForTimeout(200);
      expect(readFileSync(swordFile, "utf8")).toContain('"pixel.cleanup"');
      await page.click('[data-testid="btn-undo"]');
      await page.waitForTimeout(180);
      expect(readFileSync(swordFile, "utf8")).toBe(originalSword);

      // 5. スクリーンショット撮影: スライム（アニメ＋フィルムストリップ）・レンガ壁（3x3 タイル）・ライトテーマ
      if (CAPTURE_DIR) {
        await page.click('[data-testid="tab-tune"]');
        await page.click('[data-testid="file-switcher"]');
        await page.locator('.px-menu button', { hasText: "recipe-slime.px.json" }).click();
        await page.waitForTimeout(300);
        await page.screenshot({ path: join(CAPTURE_DIR, "tune-slime-dark.png") });

        await page.click('[data-testid="file-switcher"]');
        await page.locator('.px-menu button', { hasText: "brick-wall.px.json" }).click();
        await page.waitForTimeout(300);
        await page.screenshot({ path: join(CAPTURE_DIR, "tune-brick-tile-dark.png") });

        await page.click('[data-testid="btn-theme"]');
        await page.waitForTimeout(200);
        await page.screenshot({ path: join(CAPTURE_DIR, "tune-brick-tile-light.png") });
      }

      // 6. 外部通信ゼロ & コンソール/ページエラーゼロを検証
      expect(externalRequests).toEqual([]);
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await page.close();
      await server.close();
    }
  });
});
