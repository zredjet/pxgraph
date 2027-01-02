import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cmdBuild } from "../src/build";
import { dispatchCli } from "../src/main";
import { handleMcpRequest, type JsonRpcRequest } from "../src/mcp";
import { CLI_COMMANDS, CLI_COMMAND_MAP, CLI_COMMAND_NAMES, formatCliHelp } from "../src/operations/cli-registry";
import { MCP_TOOLS, MCP_TOOL_MAP, MCP_TOOL_ORDER, getMcpToolDefinitions } from "../src/operations/mcp-registry";
import { encodePng } from "../src/png";
// @ts-expect-error -- ESM 同期スクリプトを直接検証する
import { syncSkillAssets } from "../../../scripts/sync-skill.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const EXAMPLES = join(REPO_ROOT, "examples");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function hashFile(p: string): string {
  return createHash("sha256").update(readFileSync(p)).digest("hex");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("operations registries (CLI & MCP single source) & tri-review regressions", () => {
  it("registers all 56 CLI commands + pixelize alias and dispatches --help / unknown suggestion", async () => {
    expect(CLI_COMMANDS.length).toBe(56);
    expect(CLI_COMMAND_NAMES.length).toBe(57);
    expect(CLI_COMMAND_MAP.get("pixelize")).toBe(CLI_COMMAND_MAP.get("ingest"));

    const help = formatCliHelp();
    expect(help.startsWith("pxgraph - ピクセルアート用ノードグラフ CLI\n")).toBe(true);
    expect(help.endsWith("\n")).toBe(true);
    for (const cmd of CLI_COMMANDS) {
      expect(help).toContain(`  pxgraph ${cmd.name}`);
      expect(help).toContain(`      ${cmd.summary}`);
    }

    // dispatchCli 実行テスト（--help と未知コマンドのサジェスト）
    let out = "";
    let err = "";
    const origOut = process.stdout.write.bind(process.stdout);
    const origErr = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((c: string | Uint8Array) => {
      out += typeof c === "string" ? c : Buffer.from(c).toString("utf8");
      return true;
    }) as typeof process.stdout.write;
    process.stderr.write = ((c: string | Uint8Array) => {
      err += typeof c === "string" ? c : Buffer.from(c).toString("utf8");
      return true;
    }) as typeof process.stderr.write;
    try {
      expect(await dispatchCli(["--help"])).toBe(0);
      expect(out).toBe(help);
      expect(await dispatchCli(["rndr"])).toBe(1);
      expect(err).toContain("render");
    } finally {
      process.stdout.write = origOut;
      process.stderr.write = origErr;
    }
  });

  it("registers all 33 MCP tools in exact order and survives malformed JSON-RPC requests without crashing", () => {
    expect(MCP_TOOLS.length).toBe(33);
    expect(MCP_TOOL_MAP.size).toBe(33);
    expect(MCP_TOOLS.map((t) => t.name)).toEqual([...MCP_TOOL_ORDER]);
    expect(getMcpToolDefinitions().map((t) => t.name)).toEqual([...MCP_TOOL_ORDER]);

    const initResp = handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize" });
    expect((initResp?.result as { serverInfo?: { name: string; version: string } })?.serverInfo).toEqual({
      name: "pxgraph",
      version: "0.34.0",
    });
    expect(handleMcpRequest({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();

    // 不正 JSON-RPC リクエスト（method 欠落・null・配列）で例外送出せず -32600 を返す
    const noMethod = handleMcpRequest({ jsonrpc: "2.0", id: 5 } as unknown as JsonRpcRequest);
    expect(noMethod?.error?.code).toBe(-32600);
    expect(noMethod?.id).toBe(5);
    expect(handleMcpRequest(null as unknown as JsonRpcRequest)?.error?.code).toBe(-32600);
    expect(handleMcpRequest([] as unknown as JsonRpcRequest)?.error?.code).toBe(-32600);

    // ライブ stdio サーバーへ不正リクエスト＋正常 ping を連続送信してもクラッシュせず両方応答する
    const cliDist = join(REPO_ROOT, "packages/cli/dist/pxgraph.js");
    if (existsSync(cliDist)) {
      const input =
        JSON.stringify({ jsonrpc: "2.0", id: 5 }) +
        "\n" +
        JSON.stringify({ jsonrpc: "2.0", id: 6, method: "ping" }) +
        "\n";
      const proc = spawnSync(process.execPath, [cliDist, "mcp"], {
        cwd: tmpdir(),
        input,
        encoding: "utf8",
      });
      expect(proc.status).toBe(0);
      const lines = proc.stdout.trim().split("\n").map((l) => JSON.parse(l) as { id: number; error?: { code: number }; result?: unknown });
      expect(lines.length).toBe(2);
      expect(lines[0]).toMatchObject({ id: 5, error: { code: -32600 } });
      expect(lines[1]).toMatchObject({ id: 6, result: {} });
    }
  });

  it("handles px_recolor HSL shifts, px_render part nodes, px_ingest directory input, and px_export allClips HD-2D sidecars", () => {
    const dir = makeTempDir("pxgraph-mcp-reg-");

    // 1. px_recolor: hue/sat/light が反映され、不正グラフでは outFile を作成しない
    const recOut = join(dir, "gem-recolored.px.json");
    const recResp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "px_recolor", arguments: { file: join(EXAMPLES, "gem.px.json"), hue: 120, outFile: recOut } },
    });
    const recResult = recResp?.result as { isError?: boolean; content: Array<{ type: string; text?: string }> };
    expect(recResult.isError).toBeUndefined();
    const recMeta = JSON.parse(recResult.content.find((c) => c.type === "text")!.text!) as { changedCount: number };
    expect(recMeta.changedCount).toBeGreaterThan(0);
    expect(existsSync(recOut)).toBe(true);

    const badGraph = join(dir, "bad.px.json");
    writeFileSync(badGraph, JSON.stringify({ version: 1, canvas: { size: [8, 8] }, palette: { c: "#ff0000" }, nodes: {} }), "utf8");
    const badOut = join(dir, "should-not-exist.px.json");
    const badResp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "px_recolor", arguments: { file: badGraph, hue: 90, outFile: badOut } },
    });
    expect((badResp?.result as { isError?: boolean }).isError).toBe(true);
    expect(existsSync(badOut)).toBe(false);

    // 2. px_render: part.* インスタンスノード ID を受け入れる
    const partGraph = join(dir, "part.px.json");
    writeFileSync(
      partGraph,
      JSON.stringify({
        version: 1,
        canvas: { size: [8, 8] },
        parts: {
          box: {
            nodes: { r: { type: "draw.rect", x: 1, y: 1, w: 4, h: 4, color: "#ff0000" } },
            out: "r",
          },
        },
        nodes: {
          inst: { type: "part.box" },
          out: { type: "output.sheet", in: "inst" },
        },
      }),
      "utf8",
    );
    const partRender = handleMcpRequest({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: { name: "px_render", arguments: { file: partGraph, node: "inst" } },
    });
    expect((partRender?.result as { isError?: boolean }).isError).toBeUndefined();

    // 3. px_ingest: ディレクトリ入力で EISDIR にならず成功する
    const pngDir = join(dir, "pngs");
    mkdirSync(pngDir, { recursive: true });
    const rgba = new Uint8Array(4 * 4 * 4).fill(255);
    writeFileSync(join(pngDir, "01_a.png"), encodePng(4, 4, rgba));
    const ingestOut = join(dir, "ingested.px.json");
    const ingestResp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: { name: "px_ingest", arguments: { inputs: [pngDir], outFile: ingestOut } },
    });
    expect((ingestResp?.result as { isError?: boolean }).isError).toBeUndefined();
    expect(existsSync(ingestOut)).toBe(true);

    // 4. px_export allClips: HD-2D サイドカー（normal/emissive）とイベントを保持し、不正 codegen を拒否する
    const hd2dClipGraph = join(dir, "hd2d-clips.px.json");
    writeFileSync(
      hd2dClipGraph,
      JSON.stringify({
        version: 1,
        canvas: { size: [8, 8], frames: 2, fps: 8 },
        palette: { g: ["#224466", "#5588aa", "#88ccff", "#ffffff"] },
        clips: {
          idle: { frames: 2, fps: 8, loop: true },
          walk: { frames: 2, fps: 10, loop: true, events: [{ frame: 1, name: "step" }] },
        },
        nodes: {
          b: { type: "draw.rect", x: 1, y: 1, w: 6, h: 6, ramp: "@g" },
          s: { type: "pixel.shade", in: "b" },
          g: { type: "pixel.glow", in: "s", color: "#88ccff", radius: 1 },
          out: { type: "output.sheet", in: "g", normal: true, emissive: true },
        },
      }),
      "utf8",
    );
    const expOut = join(dir, "exp-hd2d");
    const expResp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 14,
      method: "tools/call",
      params: { name: "px_export", arguments: { file: hd2dClipGraph, format: "sheet", outDir: expOut, allClips: true } },
    });
    const expRes = expResp?.result as { isError?: boolean; content: Array<{ text?: string }> };
    expect(expRes.isError).toBeUndefined();
    const expMeta = JSON.parse(expRes.content[0]!.text!) as { files: string[] };
    expect(expMeta.files.some((f) => f.endsWith(".normal.png"))).toBe(true);
    expect(expMeta.files.some((f) => f.endsWith(".emissive.png"))).toBe(true);

    const badCodegen = handleMcpRequest({
      jsonrpc: "2.0",
      id: 15,
      method: "tools/call",
      params: { name: "px_export", arguments: { file: hd2dClipGraph, format: "sheet", outDir: expOut, codegen: "rust" } },
    });
    expect((badCodegen?.result as { isError?: boolean }).isError).toBe(true);
  });

  it("rejects mixed implicit + explicit Tilesets.json slot collisions in build preflight and resolves nested extends in image targets", async () => {
    const dir = makeTempDir("pxgraph-build-reg-");
    // 1. 暗黙 ID (Town -> 1) と明示 ID (Other, tilesetId: 1) の Tilesets.json 衝突を書き込み前に拒否する
    const colCfg = join(dir, "collision.config.json");
    writeFileSync(
      colCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "t1",
            kind: "rpgmaker-tileset",
            atlas: "Town",
            out: "./img/tilesets",
            patchMzProject: ".",
            initMzDb: true,
            sheets: { A3: [join(EXAMPLES, "rpg-dungeon-wall.px.json")] },
          },
          {
            name: "t2",
            kind: "rpgmaker-tileset",
            atlas: "Other",
            out: "./img/tilesets",
            patchMzProject: ".",
            initMzDb: true,
            tilesetId: 1,
            sheets: { A3: [join(EXAMPLES, "rpg-dungeon-wall.px.json")] },
          },
        ],
      }),
      "utf8",
    );
    const code = await cmdBuild([colCfg, "--no-cache"]);
    expect(code).toBe(1);
    expect(existsSync(join(dir, "data", "Tilesets.json"))).toBe(false);

    // 2. kind: "image" がネストした相対 extends (a -> sub/b -> ./c) を正しく解決する
    mkdirSync(join(dir, "sub"), { recursive: true });
    writeFileSync(
      join(dir, "sub", "c.px.json"),
      JSON.stringify({
        version: 1,
        canvas: { size: [8, 8] },
        nodes: {
          r: { type: "draw.rect", x: 1, y: 1, w: 6, h: 6, color: "#00ff00" },
          out: { type: "output.sheet", in: "r" },
        },
      }),
      "utf8",
    );
    writeFileSync(join(dir, "sub", "b.px.json"), JSON.stringify({ version: 1, extends: "./c.px.json" }), "utf8");
    writeFileSync(join(dir, "a.px.json"), JSON.stringify({ version: 1, extends: "./sub/b.px.json" }), "utf8");
    const imgCfg = join(dir, "img.config.json");
    writeFileSync(
      imgCfg,
      JSON.stringify({
        version: 1,
        targets: [{ name: "nestedImg", kind: "image", out: "./out-img", entries: [{ file: "./a.px.json" }] }],
      }),
      "utf8",
    );
    expect(await cmdBuild([imgCfg, "--no-cache"])).toBe(0);
    expect(existsSync(join(dir, "out-img", "a.png"))).toBe(true);
  });

  it("runs `sync-all.mjs --check` strictly read-only and sync-skill rejects symlink overwrites & empty-samples stale presets", () => {
    const nodesMdPath = join(REPO_ROOT, "docs/NODES.md");
    const recipesDir = join(REPO_ROOT, "skills/pxgraph/recipes");
    const presetsDir = join(REPO_ROOT, "skills/pxgraph/presets");
    const beforeHashes = new Map<string, string>();
    beforeHashes.set(nodesMdPath, hashFile(nodesMdPath));
    for (const f of readdirSync(recipesDir)) beforeHashes.set(join(recipesDir, f), hashFile(join(recipesDir, f)));
    for (const f of readdirSync(presetsDir)) beforeHashes.set(join(presetsDir, f), hashFile(join(presetsDir, f)));

    const stdout = execFileSync(process.execPath, [join(REPO_ROOT, "scripts/sync-all.mjs"), "--check"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(stdout).toContain("sync-all: OK (check)");
    for (const [p, h] of beforeHashes) {
      expect(hashFile(p)).toBe(h);
    }

    // シンボリックリンク越しの上書き防止と空 samples での stale 検知を隔離フォルダで検証
    const iso = makeTempDir("pxgraph-sync-iso-");
    mkdirSync(join(iso, "examples"), { recursive: true });
    mkdirSync(join(iso, "samples"), { recursive: true });
    mkdirSync(join(iso, "skills/pxgraph/recipes"), { recursive: true });
    mkdirSync(join(iso, "skills/pxgraph/presets"), { recursive: true });
    for (const f of readdirSync(join(REPO_ROOT, "examples"))) {
      if (f.endsWith(".px.json") || f === "pxgraph.style.json") {
        writeFileSync(join(iso, "examples", f), readFileSync(join(REPO_ROOT, "examples", f)));
      }
    }
    // 1. 空の samples/ に対して presets/ に古いファイルが残っていれば --check が STALE を検出する
    writeFileSync(join(iso, "skills/pxgraph/presets/stale.px.json"), "{}", "utf8");
    // 2. recipes/sword.px.json が外部ファイルへのシンボリックリンクなら --check が拒否し、sync はリンク先を上書きしない
    const externalVictim = join(iso, "victim.txt");
    writeFileSync(externalVictim, "DO_NOT_OVERWRITE", "utf8");
    symlinkSync(externalVictim, join(iso, "skills/pxgraph/recipes/sword.px.json"));

    const chk = syncSkillAssets(iso, { check: true, quiet: true });
    expect(chk.ok).toBe(false);
    expect(chk.diffs.some((d: string) => d.includes("STALE skills/pxgraph/presets/stale.px.json"))).toBe(true);
    expect(chk.diffs.some((d: string) => d.includes("SYMLINK_OR_NONFILE skills/pxgraph/recipes/sword.px.json"))).toBe(true);

    syncSkillAssets(iso, { check: false, quiet: true });
    expect(readFileSync(externalVictim, "utf8")).toBe("DO_NOT_OVERWRITE");
    expect(existsSync(join(iso, "skills/pxgraph/presets/stale.px.json"))).toBe(false);
    expect(syncSkillAssets(iso, { check: true, quiet: true }).ok).toBe(true);
  });
});
