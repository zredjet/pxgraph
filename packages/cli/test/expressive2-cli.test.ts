import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cmdRender } from "../src/commands/render";
import { cmdCompose } from "../src/compose";
import { cmdCritique } from "../src/critique";
import { cmdHarmony } from "../src/harmony";
import { handleMcpRequest } from "../src/mcp";
import { cmdRedline } from "../src/redline";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const EXAMPLES = join(REPO_ROOT, "examples");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Phase 42 CLI & MCP End-to-End Integration (E1-E5)", () => {
  it("E1 CLI: pxgraph redline analyzes, verifies, exits non-zero on conflict/regression without --strict, and writes back CST with --apply", async () => {
    const dir = makeTempDir("pxgraph-e1-cli-");
    const duelistCopy = join(dir, "duelist.px.json");
    writeFileSync(duelistCopy, readFileSync(join(EXAMPLES, "redline-harmony-duelist.px.json"), "utf8"), "utf8");

    const outDir = join(dir, "out");
    expect(await cmdRedline([duelistCopy, "--out", outDir])).toBe(0);
    expect(existsSync(join(outDir, "duelist.redline.contact.png"))).toBe(true);
    const report = JSON.parse(readFileSync(join(outDir, "duelist.redline.json"), "utf8")) as {
      proposals: Array<{ id: string }>;
      patchNodeIds: string[];
    };
    expect(report.proposals.length).toBeGreaterThan(0);

    // --verify が PASS すること
    expect(await cmdRedline([duelistCopy, "--verify"])).toBe(0);

    // --apply で CST 書戻し＋昇格済み画素 [21, 7] の選択的剪定が成功すること
    const applyTarget = report.proposals[0]!.id;
    expect(await cmdRedline([duelistCopy, "--apply", applyTarget, "--out", outDir])).toBe(0);
    const updatedText = readFileSync(duelistCopy, "utf8");
    expect(updatedText).toContain("redline_tone_helm_");
    expect(updatedText).not.toContain("[21, 7,");
    expect(await cmdRedline([duelistCopy, "--verify"])).toBe(0);

    // 回帰ピン失敗グラフは --strict なしでも redline --verify と render 両方で終了コード 1 を返す
    const failingGraph = join(dir, "pin-fail.px.json");
    writeFileSync(
      failingGraph,
      JSON.stringify({
        version: 1,
        canvas: { size: [8, 8] },
        redlines: {
          corrections: [
            {
              id: "bad_pin",
              scope: "frame-pin",
              match: { frame: 0, relPos: [2, 2] },
              action: { kind: "setColor", color: "#ff0000" },
              goldenPins: [{ frame: 0, x: 2, y: 2, expected: "#00ff00" }],
            },
          ],
        },
        nodes: {
          r: { type: "draw.rect", x: 1, y: 1, w: 6, h: 6, color: "#445566" },
          out: { type: "output.sheet", in: "r" },
        },
      }),
      "utf8",
    );
    expect(await cmdRedline([failingGraph, "--verify"])).toBe(1);
    expect(await cmdRender([failingGraph, "--out", join(dir, "fail-out")])).toBe(1);
    expect(cmdCritique([failingGraph, "--json"])).toBe(0);
  });

  it("E4 CLI: pxgraph harmony --stress generates sheet, gif, contact, and manifest covering all 5 tiers", async () => {
    const dir = makeTempDir("pxgraph-e4-cli-");
    const outDir = join(dir, "harmony");
    expect(
      await cmdHarmony([
        join(EXAMPLES, "redline-harmony-duelist.px.json"),
        "--preset",
        "finisher",
        "--clip",
        "finisher",
        "--stress",
        "--out",
        outDir,
      ]),
    ).toBe(0);
    expect(existsSync(join(outDir, "redline-harmony-duelist.finisher.harmony.sheet.png"))).toBe(true);
    expect(existsSync(join(outDir, "redline-harmony-duelist.finisher.harmony.contact.png"))).toBe(true);
    const manifest = JSON.parse(
      readFileSync(join(outDir, "redline-harmony-duelist.finisher.harmony.json"), "utf8"),
    ) as { tier: string; stressTiers: Record<string, string> };
    expect(manifest.tier).toBe("fullHarmony");
    expect(new Set(Object.values(manifest.stressTiers)).size).toBe(5);
  });

  it("E2/E3/E5 CLI: compose --audit-value --audit-macro & render --show-dialogue write all diagnostic artifacts", async () => {
    const dir = makeTempDir("pxgraph-e235-cli-");
    const sceneOut = join(dir, "scene");
    expect(
      cmdCompose([
        join(EXAMPLES, "scenes/citadel-director-wave.scene.px.json"),
        "--out",
        sceneOut,
        "--audit-value",
        "--audit-macro",
      ]),
    ).toBe(0);
    expect(existsSync(join(sceneOut, "citadel-director-wave.value.contact.png"))).toBe(true);
    expect(existsSync(join(sceneOut, "citadel-director-wave.value.json"))).toBe(true);
    expect(existsSync(join(sceneOut, "citadel-director-wave.macro.contact.png"))).toBe(true);
    expect(existsSync(join(sceneOut, "citadel-director-wave.macro.json"))).toBe(true);

    const dlgOut = join(dir, "dlg");
    expect(await cmdRender([join(EXAMPLES, "dialogue-acting-blade.px.json"), "--out", dlgOut, "--show-dialogue"])).toBe(0);
    expect(existsSync(join(dlgOut, "dialogue-acting-blade.dialogue.contact.png"))).toBe(true);
    expect(existsSync(join(dlgOut, "dialogue-acting-blade.dialogue.json"))).toBe(true);
  });

  it("MCP tools: px_redline, px_harmony, px_render(showDialogue), and px_compose(auditValue, auditMacro) return images & structured JSON", () => {
    const rRedline = handleMcpRequest({
      jsonrpc: "2.0",
      id: 101,
      method: "tools/call",
      params: { name: "px_redline", arguments: { file: join(EXAMPLES, "redline-harmony-duelist.px.json") } },
    });
    const resRedline = rRedline?.result as { isError?: boolean; content: Array<{ type: string; text?: string }> };
    expect(resRedline.isError).toBeUndefined();
    expect(resRedline.content.some((c) => c.type === "image")).toBe(true);

    const rHarmony = handleMcpRequest({
      jsonrpc: "2.0",
      id: 102,
      method: "tools/call",
      params: {
        name: "px_harmony",
        arguments: { file: join(EXAMPLES, "redline-harmony-duelist.px.json"), preset: "finisher", clip: "finisher", stress: true },
      },
    });
    const resHarmony = rHarmony?.result as { isError?: boolean; content: Array<{ type: string; text?: string }> };
    expect(resHarmony.isError).toBeUndefined();
    expect(resHarmony.content.some((c) => c.type === "image")).toBe(true);
    const hPayload = JSON.parse(resHarmony.content.find((c) => c.type === "text")!.text!) as {
      tier: string;
      stressTiers: Record<string, string>;
    };
    expect(hPayload.tier).toBe("fullHarmony");
    expect(Object.keys(hPayload.stressTiers).length).toBe(5);

    const rRender = handleMcpRequest({
      jsonrpc: "2.0",
      id: 103,
      method: "tools/call",
      params: { name: "px_render", arguments: { file: join(EXAMPLES, "dialogue-acting-blade.px.json"), showDialogue: true } },
    });
    const resRender = rRender?.result as { isError?: boolean; content: Array<{ type: string }> };
    expect(resRender.isError).toBeUndefined();
    expect(resRender.content.filter((c) => c.type === "image").length).toBeGreaterThanOrEqual(2);

    const rCompose = handleMcpRequest({
      jsonrpc: "2.0",
      id: 104,
      method: "tools/call",
      params: {
        name: "px_compose",
        arguments: {
          file: join(EXAMPLES, "scenes/citadel-director-wave.scene.px.json"),
          auditValue: true,
          auditMacro: true,
        },
      },
    });
    const resCompose = rCompose?.result as { isError?: boolean; content: Array<{ type: string; text?: string }> };
    expect(resCompose.isError).toBeUndefined();
    expect(resCompose.content.filter((c) => c.type === "image").length).toBeGreaterThanOrEqual(4);
    const cPayload = JSON.parse(resCompose.content.find((c) => c.type === "text")!.text!) as {
      valueAuditSummary: { walkShimmer: { passed: boolean } };
      macroAuditSummary: { sparseChangedPixels: number };
    };
    expect(cPayload.valueAuditSummary.walkShimmer.passed).toBe(true);
    expect(cPayload.macroAuditSummary.sparseChangedPixels).toBeGreaterThan(0);
  });

  it("regressions: strict CLI/MCP arg validation, clip-scoped goldenPin verification, batch redline gating, and MCP dialogueAudits/outDir JSON", async () => {
    const dir = makeTempDir("pxgraph-e-reg-");
    const duelistPath = join(EXAMPLES, "redline-harmony-duelist.px.json");

    // 1. CLI 不正オプション・未知プリセット・矛盾フラグを非 0 終了で拒否（未捕捉例外なし）
    expect(await cmdRedline([duelistPath, "--verify", "--apply", "p1"])).toBe(1);
    expect(await cmdRedline([duelistPath, "--apply", "prop_tone_grammar", "--reject", "abc"])).toBe(1);
    expect(await cmdRedline([duelistPath, "--out"])).toBe(1);
    expect(await cmdHarmony([duelistPath, "--preset", "nonexistent_preset"])).toBe(1);
    expect(await cmdHarmony([duelistPath, "--out"])).toBe(1);
    expect(cmdCompose([join(EXAMPLES, "scenes/citadel-director-wave.scene.px.json"), "--scale", "9"])).toBe(1);

    // 2. 非既定クリップ (attack) に失敗する goldenPin を持つグラフを redline --verify / px_redline(verify) / render --all-clips が全捕捉
    const clipPinFail = join(dir, "clip-pin-fail.px.json");
    writeFileSync(
      clipPinFail,
      JSON.stringify({
        version: 1,
        canvas: { size: [8, 8], frames: 2 },
        clips: {
          idle: { frames: 2, fps: 8, loop: true },
          attack: { frames: 2, fps: 8, loop: true },
        },
        redlines: {
          corrections: [
            {
              id: "atk_pin",
              scope: "frame-pin",
              match: { clip: "attack", frame: 0, relPos: [2, 2] },
              action: { kind: "setColor", color: "#ff0000" },
              goldenPins: [{ clip: "attack", frame: 0, x: 2, y: 2, expected: "#00ff00" }],
            },
          ],
        },
        nodes: {
          r: { type: "draw.rect", x: 1, y: 1, w: 6, h: 6, color: "#445566" },
          out: { type: "output.sheet", in: "r" },
        },
      }),
      "utf8",
    );
    expect(await cmdRedline([clipPinFail, "--verify"])).toBe(1);
    expect(await cmdRender([clipPinFail, "--all-clips", "--out", join(dir, "clips-fail")])).toBe(1);
    const mcpVerify = handleMcpRequest({
      jsonrpc: "2.0",
      id: 201,
      method: "tools/call",
      params: { name: "px_redline", arguments: { file: clipPinFail, verify: true } },
    });
    expect((mcpVerify?.result as { isError?: boolean }).isError).toBe(true);

    // 3. px_redline(outDir) は PNG と JSON の双方を書き出す・エラー時は書き出さない
    const mcpRedOut = join(dir, "mcp-red-out");
    const mcpRedOk = handleMcpRequest({
      jsonrpc: "2.0",
      id: 202,
      method: "tools/call",
      params: { name: "px_redline", arguments: { file: duelistPath, outDir: mcpRedOut } },
    });
    expect((mcpRedOk?.result as { isError?: boolean }).isError).toBeUndefined();
    expect(existsSync(join(mcpRedOut, "redline-harmony-duelist.redline.contact.png"))).toBe(true);
    expect(existsSync(join(mcpRedOut, "redline-harmony-duelist.redline.json"))).toBe(true);

    // 4. px_render(showDialogue: true) の JSON に dialogueAudits が含まれ、非 boolean 引数は拒否される
    const mcpDlg = handleMcpRequest({
      jsonrpc: "2.0",
      id: 203,
      method: "tools/call",
      params: { name: "px_render", arguments: { file: join(EXAMPLES, "dialogue-acting-blade.px.json"), showDialogue: true } },
    });
    const dlgText = (mcpDlg?.result as { content: Array<{ type: string; text?: string }> }).content.find((c) => c.type === "text")!.text!;
    const dlgJson = JSON.parse(dlgText) as { dialogueAudits?: unknown[] };
    expect(dlgJson.dialogueAudits?.length).toBeGreaterThan(0);

    const mcpBadBool = handleMcpRequest({
      jsonrpc: "2.0",
      id: 204,
      method: "tools/call",
      params: { name: "px_compose", arguments: { file: join(EXAMPLES, "scenes/citadel-director-wave.scene.px.json"), auditValue: "yes" } },
    });
    expect((mcpBadBool?.result as { isError?: boolean }).isError).toBe(true);

    const mcpBadPreset = handleMcpRequest({
      jsonrpc: "2.0",
      id: 205,
      method: "tools/call",
      params: { name: "px_harmony", arguments: { file: duelistPath, preset: "missing" } },
    });
    expect((mcpBadPreset?.result as { isError?: boolean }).isError).toBe(true);
  });
});
