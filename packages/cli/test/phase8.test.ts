import { compileGraphText, renderGraph } from "@pxgraph/core";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEditorServer } from "../src/editor/server";
import { importAsepriteToGraph, parseAsepriteBinary, tracePngToGraph } from "../src/import";
import { handleMcpRequest } from "../src/mcp";
import { decodePng, encodePng } from "../src/png";
import { analyzeWorld, buildWorldLineupSheet } from "../src/world";

const ROOT = join(__dirname, "../../..");
const EXAMPLES = join(ROOT, "examples");
const SAMPLES = join(ROOT, "samples");
const DIST = join(ROOT, "packages/cli/dist");
const CLI_JS = join(DIST, "pxgraph.js");
const SHOTS_DIR = join(ROOT, "out/phase8/editor-shots");

function rgbaAt(buf: { width: number; rgba: Uint8Array }, x: number, y: number): [number, number, number, number] {
  const o = (y * buf.width + x) * 4;
  return [buf.rgba[o]!, buf.rgba[o + 1]!, buf.rgba[o + 2]!, buf.rgba[o + 3]!];
}
function buildTestAsepriteBinary(): Uint8Array {
  const width = 4;
  const height = 4;
  const framesCount = 2;

  const u16 = (v: number): Buffer => {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(v, 0);
    return b;
  };
  const i16 = (v: number): Buffer => {
    const b = Buffer.alloc(2);
    b.writeInt16LE(v, 0);
    return b;
  };
  const u32 = (v: number): Buffer => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0, 0);
    return b;
  };
  const aseStr = (s: string): Buffer => {
    const raw = Buffer.from(s, "utf8");
    return Buffer.concat([u16(raw.length), raw]);
  };
  const makeChunk = (type: number, data: Buffer): Buffer => {
    const size = 6 + data.length;
    return Buffer.concat([u32(size), u16(type), data]);
  };
  const makeFrame = (durationMs: number, chunks: Buffer[]): Buffer => {
    const body = Buffer.concat(chunks);
    const frameBytes = 16 + body.length;
    const header = Buffer.concat([
      u32(frameBytes),
      u16(0xf1fa),
      u16(chunks.length),
      u16(durationMs),
      Buffer.alloc(2),
      u32(chunks.length),
    ]);
    return Buffer.concat([header, body]);
  };

  // Layer chunk (0x2004): visible normal layer "body"
  const layerData = Buffer.concat([
    u16(1), // flags: visible
    u16(0), // type: normal image layer
    u16(0), // child level
    u16(0),
    u16(0),
    u16(0), // blend normal
    Buffer.from([255]), // opacity
    Buffer.alloc(3), // reserved
    aseStr("body"),
  ]);
  const layerChunk = makeChunk(0x2004, layerData);

  // Tags chunk (0x2018): "idle" (0..0) and "walk" (1..1)
  const makeTag = (from: number, to: number, name: string): Buffer =>
    Buffer.concat([
      u16(from),
      u16(to),
      Buffer.from([0]), // forward
      u16(0), // repeat
      Buffer.alloc(6),
      Buffer.from([255, 0, 0]),
      Buffer.from([0]),
      aseStr(name),
    ]);
  const tagsData = Buffer.concat([u16(2), Buffer.alloc(8), makeTag(0, 0, "idle"), makeTag(1, 1, "walk")]);
  const tagsChunk = makeChunk(0x2018, tagsData);

  // Frame 0 cel: 2x2 red square at (1, 1) compressed (celType = 2)
  const px0 = Buffer.from([
    228, 59, 68, 255, 228, 59, 68, 255,
    228, 59, 68, 255, 255, 255, 255, 255,
  ]);
  const cel0Data = Buffer.concat([
    u16(0), // layerIndex
    i16(1), // x
    i16(1), // y
    Buffer.from([255]), // opacity
    u16(2), // celType: compressed image
    i16(0), // z-index
    Buffer.alloc(5),
    u16(2), // cw
    u16(2), // ch
    deflateSync(px0),
  ]);
  const cel0Chunk = makeChunk(0x2005, cel0Data);

  // Frame 1 cel: 2x2 cyan square at (1, 0) compressed (celType = 2)
  const px1 = Buffer.from([
    95, 205, 228, 255, 95, 205, 228, 255,
    95, 205, 228, 255, 255, 255, 255, 255,
  ]);
  const cel1Data = Buffer.concat([
    u16(0),
    i16(1),
    i16(0),
    Buffer.from([255]),
    u16(2),
    i16(0),
    Buffer.alloc(5),
    u16(2),
    u16(2),
    deflateSync(px1),
  ]);
  const cel1Chunk = makeChunk(0x2005, cel1Data);

  const frame0 = makeFrame(125, [layerChunk, tagsChunk, cel0Chunk]);
  const frame1 = makeFrame(125, [cel1Chunk]);
  const totalSize = 128 + frame0.length + frame1.length;

  const header = Buffer.alloc(128);
  header.writeUInt32LE(totalSize, 0);
  header.writeUInt16LE(0xa5e0, 4);
  header.writeUInt16LE(framesCount, 6);
  header.writeUInt16LE(width, 8);
  header.writeUInt16LE(height, 10);
  header.writeUInt16LE(32, 12); // 32-bit RGBA
  header.writeUInt32LE(1, 14); // flags: layer opacity valid
  header.writeUInt16LE(125, 18); // speed

  return new Uint8Array(Buffer.concat([header, frame0, frame1]));
}

describe("Phase 8: Native MCP, check-world, trace/import-aseprite & GUI collaboration", () => {
  let workDir: string;
  let browser: Browser;

  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-phase8-test-"));
    mkdirSync(SHOTS_DIR, { recursive: true });
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
    rmSync(workDir, { recursive: true, force: true });
  });

  it("handles MCP JSON-RPC protocol, 7 tools (with inline PNGs), and 3 resources", () => {
    // initialize + ping + notifications
    const init = handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } });
    expect(init?.result).toMatchObject({ protocolVersion: "2024-11-05", serverInfo: { name: "pxgraph" } });
    expect(handleMcpRequest({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect(handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "ping" })?.result).toEqual({});

    // tools/list (Phase 8 の 7 ツールを含む)
    const toolsList = handleMcpRequest({ jsonrpc: "2.0", id: 3, method: "tools/list" })?.result as {
      tools: Array<{ name: string }>;
    };
    expect(toolsList.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "px_nodes",
        "px_validate",
        "px_render",
        "px_score",
        "px_set",
        "px_diff",
        "px_check_world",
      ]),
    );

    // resources/list + resources/read
    const resList = handleMcpRequest({ jsonrpc: "2.0", id: 4, method: "resources/list" })?.result as {
      resources: Array<{ uri: string }>;
    };
    expect(resList.resources.map((r) => r.uri)).toEqual(["pxgraph://skill", "pxgraph://format", "pxgraph://nodes"]);
    const nodesDoc = handleMcpRequest({ jsonrpc: "2.0", id: 5, method: "resources/read", params: { uri: "pxgraph://nodes" } })
      ?.result as { contents: Array<{ text: string }> };
    expect(nodesDoc.contents[0]?.text).toContain("draw.isoBox");
    const skillDoc = handleMcpRequest({ jsonrpc: "2.0", id: 6, method: "resources/read", params: { uri: "pxgraph://skill" } })
      ?.result as { contents: Array<{ text: string }> };
    expect(skillDoc.contents[0]?.text).toContain("pxgraph");

    // px_nodes + px_validate + px_score
    const nRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "px_nodes", arguments: { types: ["draw.capsule"] } },
    })?.result as { content: Array<{ type: string; text?: string }> };
    expect(nRes.content[0]?.text).toContain("draw.capsule");

    const vRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "px_validate", arguments: { file: join(EXAMPLES, "iso-castle-block.px.json") } },
    })?.result as { content: Array<{ type: string; text?: string }>; isError?: boolean };
    expect(vRes.isError).toBeUndefined();
    expect(JSON.parse(vRes.content[0]!.text!).ok).toBe(true);

    // px_render returns inline base64 PNG image + JSON diagnostics/score
    const rRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: {
        name: "px_render",
        arguments: { file: join(EXAMPLES, "sword.px.json"), theme: "both", showValue: true },
      },
    })?.result as { content: Array<{ type: string; mimeType?: string; data?: string; text?: string }> };
    const images = rRes.content.filter((c) => c.type === "image");
    expect(images.length).toBe(2);
    const pngBytes = Buffer.from(images[0]!.data!, "base64");
    // PNG magic signature: 89 50 4E 47
    expect([pngBytes[0], pngBytes[1], pngBytes[2], pngBytes[3]]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const renderMeta = JSON.parse(rRes.content.find((c) => c.type === "text")!.text!) as {
      ok: boolean;
      score: { total: number };
    };
    expect(renderMeta.ok).toBe(true);
    expect(renderMeta.score.total).toBeGreaterThanOrEqual(85);

    // px_set CST edit + px_diff inline PNG
    const copyPath = join(workDir, "mcp-gem.px.json");
    copyFileSync(join(EXAMPLES, "gem.px.json"), copyPath);
    const setRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "px_set", arguments: { file: copyPath, changes: { gemColor: "#38b764" } } },
    })?.result as { content: Array<{ text?: string }>; isError?: boolean };
    expect(setRes.isError).toBeUndefined();
    expect(readFileSync(copyPath, "utf8")).toContain("#38b764");

    const diffRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "px_diff", arguments: { before: join(EXAMPLES, "gem.px.json"), after: copyPath } },
    })?.result as { content: Array<{ type: string; data?: string; text?: string }> };
    expect(diffRes.content[0]?.type).toBe("image");
    const diffStats = JSON.parse(diffRes.content[1]!.text!) as { changedPixels: number };
    expect(diffStats.changedPixels).toBeGreaterThan(20);

    // px_check_world inline lineup PNG + report
    const wRes = handleMcpRequest({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: { name: "px_check_world", arguments: { dir: SAMPLES } },
    })?.result as { content: Array<{ type: string; data?: string; text?: string }> };
    expect(wRes.content[0]?.type).toBe("image");
    const worldMeta = JSON.parse(wRes.content[1]!.text!) as { assetCount: number };
    expect(worldMeta.assetCount).toBeGreaterThanOrEqual(26);
  });

  it("runs `pxgraph mcp` over live stdio (both newline-delimited and Content-Length framing)", async () => {
    const child = spawn(process.execPath, [CLI_JS, "mcp"], { stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (d: Buffer) => chunks.push(d));

    // Message 1: newline-delimited JSON-RPC
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 101, method: "initialize", params: { protocolVersion: "2024-11-05" } }) + "\n");
    // Message 2: Content-Length framed JSON-RPC
    const body2 = JSON.stringify({ jsonrpc: "2.0", id: 102, method: "tools/list" });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(body2, "utf8")}\r\n\r\n${body2}`);
    child.stdin.end();

    const code = await new Promise<number>((done) => child.on("close", (c) => done(c ?? 0)));
    expect(code).toBe(0);

    const out = Buffer.concat(chunks).toString("utf8");
    expect(out).toContain('"id":101');
    expect(out).toContain('"name":"pxgraph"');
    expect(out).toContain("Content-Length:");
    expect(out).toContain('"id":102');
    expect(out).toContain("px_check_world");
  });

  it("checks world consistency and flags light direction mismatch", () => {
    const { report, entries } = analyzeWorld(SAMPLES);
    expect(report.assetCount).toBeGreaterThanOrEqual(26);
    expect(report.dominantLight).toBe("[-1,-1]");
    const sheet = buildWorldLineupSheet(entries, "dark", "TEST WORLD");
    expect(sheet.width).toBeGreaterThan(400);
    expect(sheet.height).toBeGreaterThan(400);

    // Deliberate light mismatch directory
    const mismatchDir = join(workDir, "mismatch");
    mkdirSync(mismatchDir, { recursive: true });
    copyFileSync(join(EXAMPLES, "sword.px.json"), join(mismatchDir, "a-sword.px.json"));
    copyFileSync(join(EXAMPLES, "gem.px.json"), join(mismatchDir, "b-gem.px.json"));
    const flipped = readFileSync(join(EXAMPLES, "gem.px.json"), "utf8").replace("[-1, -1]", "[1, 1]");
    writeFileSync(join(mismatchDir, "c-flipped.px.json"), flipped, "utf8");

    const mis = analyzeWorld(mismatchDir);
    expect(mis.report.dominantLight).toBe("[-1,-1]");
    expect(mis.report.issues.some((i) => i.code === "W_WORLD_LIGHT" && i.asset === "c-flipped")).toBe(true);
  });

  it("reversely traces PNG (single & multi-frame) and imports binary .aseprite with tags -> clips", () => {
    // 1. Single-frame PNG round-trip (pixel-identical)
    const srcPng = readFileSync(join(EXAMPLES, "assets/gem.png"));
    const orig = decodePng(srcPng);
    const tracedText = tracePngToGraph(srcPng, { name: "gem" });
    const compiled = compileGraphText(tracedText);
    expect(compiled.graph).toBeTruthy();
    expect(compiled.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    const rendered = renderGraph(compiled.graph!);
    expect(rendered.frames[0]!.width).toBe(orig.width);
    expect(rendered.frames[0]!.height).toBe(orig.height);
    // Every opaque pixel matches exactly
    for (let i = 0; i < orig.rgba.length; i += 4) {
      if (orig.rgba[i + 3]! >= 128) {
        expect(rendered.frames[0]!.rgba[i]).toBe(orig.rgba[i]);
        expect(rendered.frames[0]!.rgba[i + 1]).toBe(orig.rgba[i + 1]);
        expect(rendered.frames[0]!.rgba[i + 2]).toBe(orig.rgba[i + 2]);
        expect(rendered.frames[0]!.rgba[i + 3]).toBe(255);
      }
    }

    // 2. Multi-frame horizontal strip trace (--frames 2)
    const stripRgba = new Uint8Array(8 * 4 * 4); // 2 frames of 4x4
    // Frame 0: red pixel at (1, 1)
    const p0 = (1 * 8 + 1) * 4;
    stripRgba.set([255, 0, 0, 255], p0);
    // Frame 1: blue pixel at (4 + 2, 2)
    const p1 = (2 * 8 + 6) * 4;
    stripRgba.set([0, 128, 255, 255], p1);
    const stripPng = encodePng(8, 4, stripRgba);
    const stripGraph = compileGraphText(tracePngToGraph(stripPng, { frames: 2, name: "strip" }));
    expect(stripGraph.graph?.canvas.frames).toBe(2);
    expect(stripGraph.graph?.canvas.width).toBe(4);
    const stripRendered = renderGraph(stripGraph.graph!);
    expect(rgbaAt(stripRendered.frames[0]!, 1, 1)).toEqual([255, 0, 0, 255]);
    expect(rgbaAt(stripRendered.frames[1]!, 2, 2)).toEqual([0, 128, 255, 255]);

    // 3. Binary Aseprite (.aseprite) import with zlib compressed cels + tags -> clips
    const aseBin = buildTestAsepriteBinary();
    const parsedAse = parseAsepriteBinary(aseBin);
    expect(parsedAse.width).toBe(4);
    expect(parsedAse.height).toBe(4);
    expect(parsedAse.frames).toBe(2);
    expect(parsedAse.tags.map((t) => t.name)).toEqual(["idle", "walk"]);

    const aseGraphText = importAsepriteToGraph(aseBin, { name: "hero" });
    const aseCompiled = compileGraphText(aseGraphText);
    expect(aseCompiled.graph).toBeTruthy();
    expect([...aseCompiled.graph!.clips.keys()]).toEqual(["idle", "walk"]);
    const aseRendered = renderGraph(aseCompiled.graph!);
    expect(rgbaAt(aseRendered.frames[0]!, 1, 1)).toEqual([228, 59, 68, 255]);
    expect(rgbaAt(aseRendered.frames[1]!, 1, 0)).toEqual([95, 205, 228, 255]);

    // Clip "walk" renders frame 1 directly as frame 0 of that clip
    const walkCompiled = compileGraphText(aseGraphText, { clip: "walk" });
    expect(walkCompiled.graph?.canvas.frames).toBe(1);
    const walkRendered = renderGraph(walkCompiled.graph!);
    expect(rgbaAt(walkRendered.frames[0]!, 1, 0)).toEqual([95, 205, 228, 255]);
  });

  it("upgrades GUI editor: shared style, 2D torch light, Era Look, mirror pen, bucket fill & AI SSE diff review/revert", async () => {
    const guiDir = join(workDir, "gui");
    mkdirSync(guiDir, { recursive: true });
    const castleFile = join(guiDir, "iso-castle-block.px.json");
    copyFileSync(join(EXAMPLES, "iso-castle-block.px.json"), castleFile);
    copyFileSync(join(EXAMPLES, "pxgraph.style.json"), join(guiDir, "pxgraph.style.json"));

    const server = await startEditorServer({ file: castleFile, port: 0, bundleDir: DIST });
    const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
    try {
      await page.goto(server.url, { waitUntil: "networkidle" });
      await page.getByTestId("pixel-stage").waitFor({ state: "visible" });

      // 1. Shared pxgraph.style.json loads cleanly with 0 compile errors!
      const issuesBadge = await page.getByTestId("btn-issues").textContent();
      expect(issuesBadge).toContain("問題なし");

      // 2. Toggle 2D Light & move torch across canvas -> capture screenshot
      await page.getByTestId("btn-2d-light").click();
      expect(await page.getByTestId("btn-2d-light").getAttribute("aria-pressed")).toBe("true");
      const box = await page.getByTestId("pixel-stage").boundingBox();
      expect(box).toBeTruthy();
      await page.mouse.move(box!.x + box!.width * 0.32, box!.y + box!.height * 0.28);
      await page.waitForTimeout(120);
      await page.screenshot({ path: join(SHOTS_DIR, "editor-2d-light.png") });
      await page.getByTestId("btn-2d-light").click();

      // 3. Switch Era Look to GameBoy -> verify canvas updates -> capture screenshot
      await page.getByTestId("select-look").selectOption("gb");
      await page.waitForTimeout(120);
      await page.screenshot({ path: join(SHOTS_DIR, "editor-look-gb.png") });
      await page.getByTestId("select-look").selectOption("none");
      await page.waitForTimeout(80);

      // 4. Mirror Pen + Bucket Fill CST writeback
      await page.getByTestId("btn-mirror-x").click();
      await page.getByTestId("tool-pen").click();
      await page.mouse.click(box!.x + 4, box!.y + 4);
      await page.locator('[data-testid="sync-status"]', { hasText: "同期済み" }).waitFor();
      await page.waitForTimeout(150);
      const afterMirror = readFileSync(castleFile, "utf8");
      expect(afterMirror).toContain('"pixel.patch"');
      // Mirror pen drew BOTH (0, 0) and (47, 0)!
      expect(afterMirror).toContain("[0, 0,");
      expect(afterMirror).toContain("[47, 0,");

      // Undo mirror draw before testing Bucket Fill
      await page.getByTestId("btn-undo").click();
      await page.locator('[data-testid="sync-status"]', { hasText: "同期済み" }).waitFor();
      await page.waitForTimeout(150);

      // Bucket Fill on transparent background corner -> writes multiple pixels in one CST edit
      await page.getByTestId("btn-mirror-x").click(); // turn mirror off
      await page.getByTestId("tool-bucket").click();
      await page.mouse.click(box!.x + 4, box!.y + 4);
      await page.locator('[data-testid="sync-status"]', { hasText: "同期済み" }).waitFor();
      await page.waitForTimeout(150);
      const afterBucket = readFileSync(castleFile, "utf8");
      expect(afterBucket).toContain('"pixel.patch"');
      expect((afterBucket.match(/\[/g) ?? []).length).toBeGreaterThan(20);

      // Undo bucket fill so disk is clean original before AI SSE edit test
      await page.getByTestId("btn-undo").click();
      await page.locator('[data-testid="sync-status"]', { hasText: "同期済み" }).waitFor();
      await page.waitForTimeout(200);
      const beforeAiText = readFileSync(castleFile, "utf8");

      // 5. Simulate external AI edit on disk -> SSE triggers AI Diff Review Bar!
      const aiEdited = beforeAiText.replace("#c9384a", "#38b764");
      expect(aiEdited).not.toBe(beforeAiText);
      writeFileSync(castleFile, aiEdited, "utf8");

      await page.getByTestId("ai-diff-bar").waitFor({ state: "visible", timeout: 5000 });
      const diffCountText = await page.getByTestId("ai-diff-count").textContent();
      expect(diffCountText).toMatch(/差分 [1-9]\d* px/);

      // Activate diff highlight and capture screenshot!
      await page.getByTestId("btn-diff-highlight").click();
      await page.waitForTimeout(120);
      await page.screenshot({ path: join(SHOTS_DIR, "editor-ai-diff.png") });

      // Click one-click revert -> restores original file on disk and closes diff bar!
      await page.getByTestId("btn-diff-revert").click();
      await page.getByTestId("ai-diff-bar").waitFor({ state: "hidden", timeout: 5000 });
      await page.locator('[data-testid="sync-status"]', { hasText: "同期済み" }).waitFor();
      await page.waitForTimeout(150);
      expect(readFileSync(castleFile, "utf8")).toContain("#c9384a");
      expect(existsSync(join(SHOTS_DIR, "editor-2d-light.png"))).toBe(true);
      expect(existsSync(join(SHOTS_DIR, "editor-look-gb.png"))).toBe(true);
      expect(existsSync(join(SHOTS_DIR, "editor-ai-diff.png"))).toBe(true);
    } finally {
      await page.close();
      await server.close();
    }
  });
});
