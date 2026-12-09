import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { compileGraphText, compileSceneText, renderGraph } from "@pxgraph/core";
import { cmdDecompose } from "../src/decompose";
import { cmdIngest, runIngest } from "../src/ingest";
import { handleMcpRequest } from "../src/mcp";
import { encodePng } from "../src/png";
import { cmdPrompt } from "../src/prompt";

const ROOT = resolve(__dirname, "../../..");

function makeHiResPngBytes(logicalW: number, logicalH: number, scale: number, tint: [number, number, number]): Uint8Array {
  const w = logicalW * scale;
  const h = logicalH * scale;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ly = Math.floor(y / scale);
    for (let x = 0; x < w; x++) {
      const lx = Math.floor(x / scale);
      const dx = (lx - logicalW / 2 + 0.5) / (logicalW * 0.35);
      const dy = (ly - logicalH / 2 + 0.5) / (logicalH * 0.35);
      if (dx * dx + dy * dy <= 1.0) {
        const p = (y * w + x) * 4;
        rgba[p] = tint[0];
        rgba[p + 1] = tint[1];
        rgba[p + 2] = tint[2];
        rgba[p + 3] = 255;
      }
    }
  }
  return encodePng(w, h, rgba);
}

describe("Phase 29 CLI & MCP v3: ingest, prompt, decompose --snap, MCP 20 tools", () => {
  it("runs pxgraph ingest (single, multi-layer + parallax scene) and decompose --snap end-to-end", () => {
    const dir = join(tmpdir(), `pxgraph-p29-cli-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    try {
      const rawPng = resolve(ROOT, "examples/assets/ai-paladin-raw.png");
      const outGraph = join(dir, "paladin-ingested.px.json");
      const previewDir = join(dir, "preview");

      const code = cmdIngest([
        rawPng,
        "--palette",
        "endesga32",
        "--auto-normal",
        "--out",
        outGraph,
        "--preview",
        previewDir,
      ]);
      expect(code).toBe(0);
      expect(existsSync(outGraph)).toBe(true);
      expect(existsSync(join(previewDir, "ai-paladin-raw.ingest.contact.png"))).toBe(true);

      const compiled = compileGraphText(readFileSync(outGraph, "utf8"));
      expect(compiled.graph).toBeTruthy();
      expect(compiled.graph!.canvas.width).toBe(40);
      expect(compiled.graph!.canvas.height).toBe(40);
      const rendered = renderGraph(compiled.graph!);
      expect(rendered.normalFrames?.length).toBe(1);

      // Multi-layer Nano Banana 3 decomposition -> composite.layers + parallax scene
      const layer1 = join(dir, "01-sky.png");
      const layer2 = join(dir, "02-island.png");
      const layer3 = join(dir, "03-hero.png");
      writeFileSync(layer1, makeHiResPngBytes(24, 24, 4, [52, 88, 168]));
      writeFileSync(layer2, makeHiResPngBytes(24, 24, 4, [96, 152, 82]));
      writeFileSync(layer3, makeHiResPngBytes(24, 24, 4, [242, 184, 72]));

      const layerOut = join(dir, "layers.px.json");
      const layerRes = runIngest({
        inputs: [layer1, layer2, layer3],
        outFile: layerOut,
        size: [24, 24],
        layersMode: true,
        emitScene: true,
      });
      expect(layerRes.layerCount).toBe(3);
      expect(existsSync(layerOut)).toBe(true);
      expect(layerRes.sceneFile && existsSync(layerRes.sceneFile)).toBe(true);
      const sc = compileSceneText(readFileSync(layerRes.sceneFile!, "utf8"));
      expect(sc.scene).toBeTruthy();

      // decompose v2 with --snap on high-res raw PNG
      const decOut = join(dir, "decomposed.px.json");
      const decCode = cmdDecompose([rawPng, "--snap", "24x24", "--palette", "sweetie16", "--out", decOut]);
      expect(decCode).toBe(0);
      expect(existsSync(decOut)).toBe(true);
      const decComp = compileGraphText(readFileSync(decOut, "utf8"));
      expect(decComp.graph!.canvas.width).toBe(24);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("generates offline Nano Banana 3 prompt packs with 4x reference PNG via pxgraph prompt", async () => {
    const dir = join(tmpdir(), `pxgraph-p29-prompt-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    try {
      const refGraph = resolve(ROOT, "examples/supernova-aura-paladin.px.json");
      const code = await cmdPrompt([refGraph, "--frames", "4", "--kind", "sheet", "--out", dir]);
      expect(code).toBe(0);
      expect(existsSync(join(dir, "supernova-aura-paladin.prompt.txt"))).toBe(true);
      expect(existsSync(join(dir, "supernova-aura-paladin.prompt.json"))).toBe(true);
      expect(existsSync(join(dir, "supernova-aura-paladin.ref.png"))).toBe(true);
      const pack = JSON.parse(readFileSync(join(dir, "supernova-aura-paladin.prompt.json"), "utf8")) as {
        model: string;
        paletteHexes: string[];
        prompt: string;
      };
      expect(pack.model).toBe("gemini-nano-banana-3");
      expect(pack.paletteHexes.length).toBeGreaterThan(6);
      expect(pack.prompt).toContain("64x64");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exposes 20 tools in MCP v3 including px_ingest, px_prompt_pack, and px_scene_inspect", () => {
    const listResp = handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const tools = ((listResp?.result as { tools: Array<{ name: string }> }).tools).map((t) => t.name);
    expect(tools.length).toBeGreaterThanOrEqual(20);
    expect(tools).toContain("px_ingest");
    expect(tools).toContain("px_prompt_pack");
    expect(tools).toContain("px_scene_inspect");

    const dir = join(tmpdir(), `pxgraph-p29-mcp-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    try {
      // px_ingest returns inline comparison PNG + JSON stats
      const ingestResp = handleMcpRequest({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "px_ingest",
          arguments: {
            inputs: [resolve(ROOT, "examples/assets/ai-paladin-raw.png")],
            outFile: join(dir, "mcp-paladin.px.json"),
            palette: "endesga32",
          },
        },
      });
      const ingestContent = (ingestResp?.result as { content: Array<{ type: string; text?: string; data?: string }> }).content;
      expect(ingestContent.some((c) => c.type === "image" && Boolean(c.data))).toBe(true);
      const ingestMeta = JSON.parse(ingestContent.find((c) => c.type === "text")!.text!) as { ok: boolean; score: number };
      expect(ingestMeta.ok).toBe(true);
      expect(ingestMeta.score).toBeGreaterThanOrEqual(85);

      // px_prompt_pack returns inline ref PNG + exact HEX pack
      const promptResp = handleMcpRequest({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "px_prompt_pack",
          arguments: { file: resolve(ROOT, "examples/hybrid-ai-knight-aura.px.json"), frames: 6 },
        },
      });
      const promptContent = (promptResp?.result as { content: Array<{ type: string; text?: string; data?: string }> }).content;
      expect(promptContent.some((c) => c.type === "image" && Boolean(c.data))).toBe(true);

      // px_scene_inspect returns v4 scene summary + inline rendered PNG
      const sceneResp = handleMcpRequest({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "px_scene_inspect",
          arguments: { file: resolve(ROOT, "examples/scenes/aurora-sky-sanctum.scene.px.json") },
        },
      });
      const sceneContent = (sceneResp?.result as { content: Array<{ type: string; text?: string; data?: string }> }).content;
      expect(sceneContent.some((c) => c.type === "image" && Boolean(c.data))).toBe(true);
      const sceneSummary = JSON.parse(sceneContent.find((c) => c.type === "text")!.text!) as {
        ok: boolean;
        foregroundCount: number;
        atmosphere: { godrays: boolean };
      };
      expect(sceneSummary.ok).toBe(true);
      expect(sceneSummary.foregroundCount).toBeGreaterThan(0);
      expect(sceneSummary.atmosphere.godrays).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
