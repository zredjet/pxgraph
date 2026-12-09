import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../..");
const EXAMPLES = join(ROOT, "examples");
const SAMPLES = join(ROOT, "samples");
const CLI_JS = join(ROOT, "packages/cli/dist/pxgraph.js");

function runCli(args: string[]): string {
  return execFileSync(process.execPath, [CLI_JS, ...args], { encoding: "utf8" });
}

describe("Phase 9 CLI: --split-slots, --show-sockets, HD-2D channels & 30-preset audit", () => {
  let workDir: string;

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-phase9-cli-"));
  });

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("exports modular slots, sockets/hitboxes JSON & overlay, and HD-2D multi-channel maps deterministically", () => {
    const out1 = join(workDir, "hero1");
    const out2 = join(workDir, "hero2");
    const heroFile = join(EXAMPLES, "modular-hero.px.json");

    runCli(["render", heroFile, "--split-slots", "--show-sockets", "--out", out1]);
    runCli(["render", heroFile, "--split-slots", "--show-sockets", "--out", out2]);

    // 1. HD-2D 3 チャンネル出力 + 確認シート
    for (const fname of [
      "modular-hero.sheet.png",
      "modular-hero.normal.png",
      "modular-hero.emissive.png",
      "modular-hero.specular.png",
      "modular-hero.channels.contact.png",
      "modular-hero.slots.json",
      "modular-hero.slots.contact.png",
      "modular-hero.sockets.json",
      "modular-hero.sockets.contact.png",
    ]) {
      const p1 = join(out1, fname);
      const p2 = join(out2, fname);
      expect(existsSync(p1), `missing ${fname}`).toBe(true);
      // 完全決定的 0 バイト一致
      expect(readFileSync(p1)).toEqual(readFileSync(p2));
    }

    // 2. スロット別 PNG（4 スロット × Albedo/Normal/Emissive/Specular）
    const slotsMeta = JSON.parse(readFileSync(join(out1, "modular-hero.slots.json"), "utf8")) as {
      slots: Array<{ name: string; z: number; sheet: string; normal?: string; emissive?: string; specular?: string }>;
    };
    expect(slotsMeta.slots.map((s) => s.name)).toEqual(["cape", "body", "armor", "weapon"]);
    for (const sl of slotsMeta.slots) {
      expect(existsSync(join(out1, sl.sheet))).toBe(true);
      expect(existsSync(join(out1, sl.normal!))).toBe(true);
      expect(existsSync(join(out1, sl.emissive!))).toBe(true);
      expect(existsSync(join(out1, sl.specular!))).toBe(true);
    }

    // 3. ソケット＆ヒットボックス JSON 検証
    const sockJson = JSON.parse(readFileSync(join(out1, "modular-hero.sockets.json"), "utf8")) as {
      anchor: [number, number];
      frames: Array<{
        frame: number;
        sockets: Record<string, { x: number; y: number; angle: number }>;
        hitboxes: Record<string, { kind: string; rect: [number, number, number, number] | null }>;
      }>;
    };
    expect(sockJson.frames).toHaveLength(6);
    expect(sockJson.frames[0]!.sockets.handR).toBeDefined();
    expect(sockJson.frames[0]!.hitboxes.hurt?.rect).not.toBeNull();
    // attack ヒットボックスはフレーム 1..3 のみ有効
    expect(sockJson.frames[0]!.hitboxes.attack?.rect).toBeNull();
    expect(sockJson.frames[1]!.hitboxes.attack?.rect).not.toBeNull();
    expect(sockJson.frames[2]!.hitboxes.attack?.rect).not.toBeNull();
    expect(sockJson.frames[3]!.hitboxes.attack?.rect).not.toBeNull();
    expect(sockJson.frames[4]!.hitboxes.attack?.rect).toBeNull();

    // 4. info --json が slots / sockets / hitboxes を含む
    const infoOut = JSON.parse(runCli(["info", heroFile, "--json"])) as {
      slots: Array<{ name: string }>;
      sockets: string[];
      hitboxes: Array<{ name: string }>;
    };
    expect(infoOut.slots.map((s) => s.name)).toEqual(["cape", "body", "armor", "weapon"]);
    expect(infoOut.sockets).toContain("handR");
    expect(infoOut.hitboxes.map((h) => h.name)).toContain("attack");
  });

  it("audits all 30 curated presets in samples/ with 0 errors and high average score", () => {
    const auditJson = JSON.parse(runCli(["audit", SAMPLES, "--json"])) as {
      count: number;
      avgScore: number;
      totalErrors: number;
    };
    expect(auditJson.count).toBeGreaterThanOrEqual(30);
    expect(auditJson.totalErrors).toBe(0);
    expect(auditJson.avgScore).toBeGreaterThanOrEqual(96);
  });
});
