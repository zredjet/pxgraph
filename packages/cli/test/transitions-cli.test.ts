import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cmdRender } from "../src/commands/render";
import { cmdCompose } from "../src/compose";
import { handleMcpRequest } from "../src/mcp";
import { cmdTransitions } from "../src/transitions";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("R3 CLI `transitions`, MCP `px_transitions`, and expressive diagnostics", () => {
  it("generates contact sheet, per-pair hub/smear atlas sheet, and manifest JSON via CLI and MCP without disk pollution", () => {
    const dir = mkdtempSync(join(tmpdir(), "pxgraph-transitions-cli-"));
    tempDirs.push(dir);
    const graphFile = join(dir, "fighter.px.json");
    writeFileSync(
      graphFile,
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 2, fps: 10 },
        clips: {
          idle: { frames: 2, fps: 8, loop: true },
          attack: { frames: 2, fps: 12, loop: false },
        },
        transitions: {
          hubs: {
            ready: { clip: "idle", frame: 0 },
          },
          rules: [
            { from: "attack", to: "idle", via: "ready", frames: 1, logic: "immediate" },
            { from: "idle", to: "attack", via: "smearOnly", frames: 1, logic: "immediate" },
          ],
        },
        nodes: {
          a: { type: "draw.rect", x: "2 + frame * 3", y: 4, w: 6, h: 8, color: "#5fcde4" },
          out: { type: "output.sheet", in: "a" },
        },
      }),
      "utf8",
    );

    const outDir = join(dir, "out-cli");
    const code = cmdTransitions([graphFile, "--out", outDir, "--strict"]);
    expect(code).toBe(0);
    expect(existsSync(join(outDir, "fighter.transitions.contact.png"))).toBe(true);
    expect(existsSync(join(outDir, "fighter.transitions.sheet.png"))).toBe(true);
    expect(existsSync(join(outDir, "fighter.transitions.json"))).toBe(true);
    const manifest = JSON.parse(readFileSync(join(outDir, "fighter.transitions.json"), "utf8")) as {
      version: number;
      hubs: unknown[];
      rules: unknown[];
    };
    expect(manifest.version).toBe(1);
    expect(manifest.hubs.length).toBeGreaterThanOrEqual(3); // 1 hub + 2 per-pair smears
    expect(manifest.rules.length).toBe(3); // 1 hub rule + 2 concrete per-pair smear rules

    // MCP without outDir must NOT write to disk and must return contactSheetPath: null + inline PNG image
    const respNoDisk = handleMcpRequest({
      jsonrpc: "2.0",
      id: 76,
      method: "tools/call",
      params: { name: "px_transitions", arguments: { file: graphFile, strict: true } },
    });
    const resNoDisk = respNoDisk?.result as { isError?: boolean; content: Array<{ type: string; text?: string }> };
    expect(resNoDisk.isError).toBeUndefined();
    expect(resNoDisk.content.some((c) => c.type === "image")).toBe(true);
    const payloadNoDisk = JSON.parse(resNoDisk.content.find((c) => c.type === "text")!.text!) as {
      contactSheetPath: string | null;
      coveredPairs: number;
      totalPairs: number;
    };
    expect(payloadNoDisk.contactSheetPath).toBeNull();
    expect(payloadNoDisk.totalPairs).toBe(4);
    expect(payloadNoDisk.coveredPairs).toBe(4);

    // MCP with explicit outDir writes files
    const outMcp = join(dir, "out-mcp");
    const resp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 77,
      method: "tools/call",
      params: { name: "px_transitions", arguments: { file: graphFile, outDir: outMcp, strict: true } },
    });
    const res = resp?.result as { isError?: boolean; content: Array<{ type: string; text?: string }> };
    expect(res.isError).toBeUndefined();
    expect(existsSync(join(outMcp, "fighter.transitions.json"))).toBe(true);
  });

  it("regression: enforces --strict failure, rejects invalid CLI/MCP flags, emits --node expressive diagnostics, and writes runtime-ready lut.json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pxgraph-expressive-cli-"));
    tempDirs.push(dir);

    // 1. Uncovered high-cost transition fails --strict in both CLI and MCP
    const badFighter = join(dir, "uncovered.px.json");
    writeFileSync(
      badFighter,
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 10 },
        clips: {
          left: { frames: 1, params: { px: 0 } },
          right: { frames: 1, params: { px: 10 } },
        },
        params: { px: 0 },
        nodes: {
          r: { type: "draw.rect", x: "$px", y: 2, w: 6, h: 12, color: "#feae34" },
          out: { type: "output.sheet", in: "r" },
        },
      }),
      "utf8",
    );
    expect(cmdTransitions([badFighter, "--out", join(dir, "strict-out"), "--strict"])).toBe(1);
    const mcpStrict = handleMcpRequest({
      jsonrpc: "2.0",
      id: 78,
      method: "tools/call",
      params: { name: "px_transitions", arguments: { file: badFighter, strict: true } },
    })?.result as { isError?: boolean };
    expect(mcpStrict.isError).toBe(true);

    // 2. CLI rejects malformed flags (--out --strict, --top abc, --direction bogus, --look bogus)
    expect(cmdTransitions([badFighter, "--out", "--strict"])).toBe(1);
    expect(cmdTransitions([badFighter, "--top", "abc"])).toBe(1);
    expect(cmdTransitions([badFighter, "--top", "0"])).toBe(1);
    expect(cmdTransitions([badFighter, "--direction", "diagonal"])).toBe(1);
    expect(cmdTransitions([badFighter, "--look", "bogus"])).toBe(1);

    // MCP rejects invalid enums in px_transitions and px_render
    const mcpBadLook = handleMcpRequest({
      jsonrpc: "2.0",
      id: 79,
      method: "tools/call",
      params: { name: "px_transitions", arguments: { file: badFighter, look: "bogus" } },
    })?.result as { isError?: boolean };
    expect(mcpBadLook.isError).toBe(true);

    const mcpBadDir = handleMcpRequest({
      jsonrpc: "2.0",
      id: 80,
      method: "tools/call",
      params: { name: "px_render", arguments: { file: badFighter, direction: "diagonal" } },
    })?.result as { isError?: boolean };
    expect(mcpBadDir.isError).toBe(true);

    // 3. CLI render --node supports --show-provenance (standalone pixel.resolve) and --show-proxy
    const resolveFile = join(dir, "standalone-resolve.px.json");
    writeFileSync(
      resolveFile,
      JSON.stringify({
        version: 1,
        canvas: { size: [12, 12] },
        nodes: {
          a: { type: "draw.rect", x: 2, y: 2, w: 8, h: 8, color: "#5fcde4" },
          res: { type: "pixel.resolve", in: "a", contourMode: "selout" },
          out: { type: "output.sheet", in: "res" },
        },
      }),
      "utf8",
    );
    const renderOut = join(dir, "render-out");
    expect(await cmdRender([resolveFile, "--out", renderOut, "--node", "res", "--show-provenance"])).toBe(0);
    expect(existsSync(join(renderOut, "standalone-resolve.node.res.provenance.contact.png"))).toBe(true);

    // 4. compose LUT sidecar exports familyCount, bandCount, identityRow, frameSize, rects & MCP respects captureCouplings: false
    const tileFile = join(dir, "tile.px.json");
    writeFileSync(
      tileFile,
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16] },
        nodes: {
          r: { type: "draw.rect", x: 0, y: 0, w: 16, h: 16, color: "#3a4466", height: 120 },
          out: { type: "output.sheet", in: "r" },
        },
      }),
      "utf8",
    );
    const sceneFile = join(dir, "lut-test.scene.px.json");
    writeFileSync(
      sceneFile,
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 2, fps: 8, tileSize: 16 },
        tilesets: { g: { graph: "tile.px.json", mode: "single" } },
        tilemaps: [{ name: "m", z: 0, legend: { "#": "g" }, rows: ["#"] }],
        entities: [{ id: "e1", graph: "tile.px.json", x: 8, y: 12, anchor: "bottom-center" }],
        lighting: { enabled: true, mode: "lut", preset: "midnight", lut: { palette: ["#181425", "#3a4466", "#8b9bb4", "#feae34"] } },
        couplings: [{ type: "immersion", id: "imm1", entity: "e1", surfaceY: 8, depth: 4 }],
      }),
      "utf8",
    );
    const composeOut = join(dir, "compose-out");
    expect(cmdCompose([sceneFile, "--out", composeOut])).toBe(0);
    const lutJson = JSON.parse(readFileSync(join(composeOut, "lut-test.lut.json"), "utf8")) as {
      paletteSize: number;
      familyCount: number;
      bandCount: number;
      identityRow: number | null;
      frameSize: number[];
      rects: number[][];
    };
    expect(lutJson.paletteSize).toBe(4);
    expect(lutJson.familyCount).toBe(3);
    expect(lutJson.bandCount).toBe(5);
    expect(lutJson.identityRow).toBe(15);
    expect(lutJson.frameSize).toEqual([16, 16]);
    expect(lutJson.rects.length).toBe(2);

    const mcpNoCouplings = handleMcpRequest({
      jsonrpc: "2.0",
      id: 81,
      method: "tools/call",
      params: { name: "px_compose", arguments: { file: sceneFile, captureCouplings: false } },
    })?.result as { isError?: boolean; content: Array<{ type: string; text?: string }> };
    expect(mcpNoCouplings.isError).toBeUndefined();
    const mcpPayload = JSON.parse(mcpNoCouplings.content.find((c) => c.type === "text")!.text!) as {
      couplingAuditsCount?: number;
    };
    expect(mcpPayload.couplingAuditsCount).toBeUndefined();
  });
});
