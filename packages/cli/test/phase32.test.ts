import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleMcpRequest } from "../src/mcp";
import { decodePng, encodePng } from "../src/png";

const ROOT = resolve(import.meta.dirname, "../../..");
const CLI = join(ROOT, "packages/cli/dist/pxgraph.js");
const EXAMPLES = join(ROOT, "examples");

function runCli(args: string[], allowFail = false): { status: number; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const status = res.status ?? 1;
  const stdout = res.stdout ?? "";
  const stderr = res.stderr ?? "";
  if (status !== 0 && !allowFail) {
    throw new Error(`CLI failed (${args.join(" ")}): ${stderr || stdout || String(res.error ?? status)}`);
  }
  return { status, stdout, stderr };
}

function makeSolidPng(w: number, h: number, rgba: readonly [number, number, number, number]): Uint8Array {
  const buf = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = rgba[0];
    buf[i * 4 + 1] = rgba[1];
    buf[i * 4 + 2] = rgba[2];
    buf[i * 4 + 3] = rgba[3];
  }
  return encodePng(w, h, buf);
}

/** 真ん中フレームのみ範囲外描画（W_EMPTY）になる 3F グラフ（T11 診断伝播検証用）。 */
function makeEmptyMidFrameGraph(): string {
  return JSON.stringify(
    {
      version: 1,
      canvas: { size: [16, 16], frames: 3, fps: 6, loop: true },
      palette: { c: "#60a8f0" },
      clips: {
        walk: { frames: 3, fps: 6, loop: true },
      },
      nodes: {
        box: {
          type: "draw.rect",
          x: "if(eq(frame, 1), 40, 2)",
          y: 2,
          w: 10,
          h: 10,
          color: "@c",
        },
        out: { type: "output.sheet", in: "box" },
      },
    },
    null,
    2,
  );
}

/** 方向付き非 nineSlice グラフ（build rpgWindow + rpgClip の T14 検証用）。 */
function makeDirColoredGraph(): string {
  return JSON.stringify(
    {
      version: 1,
      canvas: { size: [16, 16], frames: 2, fps: 6, loop: true },
      directions: ["left", "right"],
      params: { isWalk: { type: "int", value: 0, min: 0, max: 1 } },
      clips: {
        walk: { frames: 2, fps: 6, loop: true, params: { isWalk: 1 } },
      },
      palette: {
        red: "#d83030",
        green: "#30c850",
      },
      nodes: {
        r: { type: "draw.rect", x: 0, y: 0, w: "16 * (1 - $isWalk)", h: 16, color: "@red" },
        g: { type: "draw.rect", x: 0, y: 0, w: "16 * $isWalk", h: 16, color: "@green" },
        comp: { type: "composite.layers", layers: [{ in: "r" }, { in: "g" }] },
        out: { type: "output.sheet", in: "comp" },
      },
    },
    null,
    2,
  );
}

describe("Phase 32 CLI: RPG Maker MZ Tier 3 (Window.png, sv_actors, Build, Export --rpg-window, MCP)", () => {
  let workDir: string;
  let emptyMidPath: string;
  let dirColoredPath: string;

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-phase32-"));
    emptyMidPath = join(workDir, "empty-mid.px.json");
    writeFileSync(emptyMidPath, makeEmptyMidFrameGraph(), "utf8");
    dirColoredPath = join(workDir, "dir-colored.px.json");
    writeFileSync(dirColoredPath, makeDirColoredGraph(), "utf8");
  });

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("generates Window.png via rpgmaker-window (themes, ui-panel conversion, CLI/config override, indirect input guard, validation)", () => {
    // 1. ornate テーマ 0-byte 決定性 + 暗/明コンタクトシート + メタ JSON
    const outA = join(workDir, "win-a");
    const outB = join(workDir, "win-b");
    for (const out of [outA, outB]) {
      expect(runCli(["rpgmaker-window", "--theme", "ornate", "--strict", "--out", out]).status).toBe(0);
    }
    const pngA = readFileSync(join(outA, "Window.png"));
    const pngB = readFileSync(join(outB, "Window.png"));
    expect(Buffer.compare(pngA, pngB)).toBe(0);
    const dec = decodePng(pngA);
    expect([dec.width, dec.height]).toEqual([192, 192]);
    expect(existsSync(join(outA, "Window.contact.png"))).toBe(true);
    expect(existsSync(join(outA, "Window.contact.light.png"))).toBe(true);
    const meta = JSON.parse(readFileSync(join(outA, "Window.window.json"), "utf8")) as {
      kind: string;
      textColors: string[];
      normalTextContrast: number;
    };
    expect(meta.kind).toBe("windowskin");
    expect(meta.textColors.length).toBe(32);
    expect(meta.normalTextContrast).toBeGreaterThanOrEqual(4.5);

    // 2. examples/ui-panel.px.json 変換（outline あり rimPx 自動計算 & パネル背景抽出）
    const panelOut = join(workDir, "win-panel");
    expect(
      runCli([
        "rpgmaker-window",
        "--frame",
        join(EXAMPLES, "ui-panel.px.json"),
        "--variant",
        "classicBlue",
        "--strict",
        "--out",
        panelOut,
      ]).status,
    ).toBe(0);
    const pDec = decodePng(readFileSync(join(panelOut, "Window.png")));
    expect([pDec.width, pDec.height]).toEqual([192, 192]);
    // 中央矢印空洞の中心 (144,48) は透過
    expect(pDec.rgba[(48 * 192 + 144) * 4 + 3]).toBe(0);

    // 3. T12: --config に patternFile がある状態で CLI --pattern none を指定すると patternFile がクリアされ (0,96) が透過になること
    const whiteTilePath = join(workDir, "TILE.PNG");
    writeFileSync(whiteTilePath, makeSolidPng(4, 4, [255, 255, 255, 255]));
    const winCfgPath = join(workDir, "win.config.json");
    const winCfgOut = join(workDir, "win-cfg-override");
    writeFileSync(
      winCfgPath,
      JSON.stringify({
        name: "WinOverride",
        out: winCfgOut,
        theme: "classic",
        patternFile: whiteTilePath,
      }),
      "utf8",
    );
    expect(runCli(["rpgmaker-window", "--config", winCfgPath, "--pattern", "none", "--strict"]).status).toBe(0);
    const ovDec = decodePng(readFileSync(join(winCfgOut, "WinOverride.png")));
    // pattern 象限 (0, 96) が完全透過になっていること（白タイルが残っていないこと）
    expect(ovDec.rgba[(96 * 192 + 0) * 4 + 3]).toBe(0);

    // T12: 大文字 .PNG を --pattern で直接指定できること
    const upperOut = join(workDir, "win-upper-pat");
    expect(runCli(["rpgmaker-window", "--pattern", whiteTilePath, "--out", upperOut]).status).toBe(0);
    const upDec = decodePng(readFileSync(join(upperOut, "Window.png")));
    expect(upDec.rgba[(96 * 192 + 0) * 4 + 3]).toBe(255);

    // T12: 未知キー・不正 --bg-opacity / --text-color を拒否すること
    const badKeyCfg = join(workDir, "bad-win-key.json");
    writeFileSync(badKeyCfg, JSON.stringify({ theme: "classic", patternAlhpa: 20 }), "utf8");
    const badKeyRes = runCli(["rpgmaker-window", "--config", badKeyCfg], true);
    expect(badKeyRes.status).toBe(1);
    expect(badKeyRes.stderr).toContain("patternAlpha");

    expect(runCli(["rpgmaker-window", "--bg-opacity", " ", "--out", upperOut], true).status).toBe(1);
    expect(runCli(["rpgmaker-window", "--text-color", " =#ff0000", "--out", upperOut], true).status).toBe(1);

    // 4. T10: 間接 image.load 参照 PNG（Window.png）を上書きしようとする出力を拒否すること
    const indirectDir = join(workDir, "indirect-protect");
    mkdirSync(indirectDir, { recursive: true });
    const srcPng = join(indirectDir, "Window.png");
    const origBytes = makeSolidPng(16, 16, [40, 80, 160, 255]);
    writeFileSync(srcPng, origBytes);
    const loaderGraph = join(indirectDir, "loader.px.json");
    writeFileSync(
      loaderGraph,
      JSON.stringify({
        version: 1,
        canvas: { size: [16, 16], frames: 1, fps: 8 },
        nodes: {
          img: { type: "image.load", path: "./Window.png" },
          out: { type: "output.sheet", in: "img" },
        },
      }),
      "utf8",
    );
    const overwriteRes = runCli(["rpgmaker-window", "--frame", loaderGraph, "--name", "Window", "--out", indirectDir], true);
    expect(overwriteRes.status).toBe(1);
    expect(overwriteRes.stderr).toContain("ERROR [E_RPGMAKER]");
    // 元の 16x16 Window.png が破壊されていないこと
    expect(Buffer.compare(readFileSync(srcPng), origBytes)).toBe(0);
  });

  it("packs 9x6 SV actors via rpgmaker-sv-actor with 18/18 strict showcase, all-variants, diagnostics, and edge-case validation", () => {
    // 1. examples/rpg-sv-hero.px.json -> 576x384 @ 64px, explicit 18/18, fallback 0, --strict 通過, 0-byte 決定性
    const svA = join(workDir, "sv-a");
    const svB = join(workDir, "sv-b");
    for (const out of [svA, svB]) {
      expect(
        runCli([
          "rpgmaker-sv-actor",
          join(EXAMPLES, "rpg-sv-hero.px.json"),
          "--cell-size",
          "64",
          "--name",
          "Hero_SV",
          "--strict",
          "--out",
          out,
        ]).status,
      ).toBe(0);
    }
    const pngA = readFileSync(join(svA, "Hero_SV.png"));
    const pngB = readFileSync(join(svB, "Hero_SV.png"));
    expect(Buffer.compare(pngA, pngB)).toBe(0);
    const dec = decodePng(pngA);
    expect([dec.width, dec.height]).toEqual([576, 384]);
    expect(existsSync(join(svA, "Hero_SV.contact.png"))).toBe(true);
    expect(existsSync(join(svA, "Hero_SV.contact.light.png"))).toBe(true);
    const meta = JSON.parse(readFileSync(join(svA, "Hero_SV.sv_actor.json"), "utf8")) as {
      explicitCount: number;
      fallbackCount: number;
      placements: Array<{ motion: string; loop: boolean }>;
    };
    expect(meta.explicitCount).toBe(18);
    expect(meta.fallbackCount).toBe(0);
    expect(meta.placements.find((p) => p.motion === "dead")?.loop).toBe(true);

    // 2. --all-variants が 3 バリアントすべてを生成し、config 側 variant を CLI --all-variants で上書きできること
    const svCfg = join(workDir, "sv.config.json");
    const svAllOut = join(workDir, "sv-all-variants");
    writeFileSync(
      svCfg,
      JSON.stringify({
        name: "PartyHero",
        file: join(EXAMPLES, "rpg-sv-hero.px.json"),
        cellSize: 64,
        variant: "paladin",
        out: svAllOut,
      }),
      "utf8",
    );
    expect(runCli(["rpgmaker-sv-actor", "--config", svCfg, "--all-variants", "--strict"]).status).toBe(0);
    for (const v of ["knight", "paladin", "shadow"]) {
      expect(existsSync(join(svAllOut, `PartyHero_${v}.png`))).toBe(true);
    }

    // 3. T12: motions-only + 存在しない --variant / --all-variants を拒否、PNG への clip 指定も拒否
    const missingVarRes = runCli(
      ["rpgmaker-sv-actor", "--motion", `walk=${join(EXAMPLES, "rpg-sv-hero.px.json")}`, "--variant", "missing", "--out", join(workDir, "sv-badv")],
      true,
    );
    expect(missingVarRes.status).toBe(1);
    expect(missingVarRes.stderr).toContain("ERROR [E_RPGMAKER]");

    const noBaseAllVar = runCli(
      ["rpgmaker-sv-actor", "--motion", `walk=${join(EXAMPLES, "rpg-sv-hero.px.json")}`, "--all-variants", "--out", join(workDir, "sv-badav")],
      true,
    );
    expect(noBaseAllVar.status).toBe(1);

    const pngUpper = join(workDir, "DEAD.PNG");
    writeFileSync(pngUpper, makeSolidPng(16, 16, [200, 50, 50, 255]));
    const pngClipCfg = join(workDir, "sv-png-clip.json");
    writeFileSync(
      pngClipCfg,
      JSON.stringify({
        name: "PngClipBad",
        out: join(workDir, "sv-png-bad"),
        motions: { dead: { file: pngUpper, clip: "nonexistent" } },
      }),
      "utf8",
    );
    expect(runCli(["rpgmaker-sv-actor", "--config", pngClipCfg], true).status).toBe(1);

    // 大文字 DEAD.PNG を文字列 --motion でファイルとして正しく読み込み、細長セル 1x64 でも確認シートが壊れず生成されること (T12/T13)
    const tinyPng = join(workDir, "TINY.PNG");
    writeFileSync(tinyPng, makeSolidPng(1, 1, [255, 255, 255, 255]));
    const narrowOut = join(workDir, "sv-narrow");
    expect(
      runCli(["rpgmaker-sv-actor", "--motion", `dead=${tinyPng}`, "--cell-size", "1x64", "--scale", "1", "--out", narrowOut]).status,
    ).toBe(0);
    expect(existsSync(join(narrowOut, "Actor1_1.contact.png"))).toBe(true);

    // 4. T11: 真ん中フレームが空（W_EMPTY）のグラフは --strict で確実に失敗すること
    const emptyStrict = runCli(["rpgmaker-sv-actor", emptyMidPath, "--strict", "--out", join(workDir, "sv-empty")], true);
    expect(emptyStrict.status).toBe(1);
    expect(emptyStrict.stderr).toContain("ERROR [E_STRICT]");
  });

  it("supports render --rpg-window and MCP px_export rpgWindow with clean manifest and validation", () => {
    const rwOut = join(workDir, "render-win");
    expect(
      runCli([
        "render",
        join(EXAMPLES, "ui-panel.px.json"),
        "--format",
        "rpgmaker",
        "--rpg-window",
        "--manifest",
        "win.manifest.json",
        "--strict",
        "--out",
        rwOut,
      ]).status,
    ).toBe(0);
    const dec = decodePng(readFileSync(join(rwOut, "ui-panel.png")));
    expect([dec.width, dec.height]).toEqual([192, 192]);
    const man = JSON.parse(readFileSync(join(rwOut, "win.manifest.json"), "utf8")) as {
      assets: Array<{ anchor: [number, number]; fps: number; loop: boolean; nineSlice?: unknown }>;
    };
    // T9: Windowskin マニフェストに元の nineSlice や sprite anchor が残留しないこと
    expect(man.assets[0]!.anchor).toEqual([0, 0]);
    expect(man.assets[0]!.fps).toBe(1);
    expect(man.assets[0]!.loop).toBe(false);
    expect(man.assets[0]!.nineSlice).toBeUndefined();

    // T15: --rpg-window 単独（--format rpgmaker なし）や --rpg-scale 9 を拒否すること
    expect(runCli(["render", join(EXAMPLES, "ui-panel.px.json"), "--rpg-window", "--out", rwOut], true).status).toBe(1);
    expect(
      runCli(["render", join(EXAMPLES, "ui-panel.px.json"), "--format", "rpgmaker", "--rpg-window", "--rpg-scale", "9", "--out", rwOut], true)
        .status,
    ).toBe(1);

    // MCP px_export (rpgWindow: true)
    const mcpOut = join(workDir, "mcp-win");
    const mcpOk = handleMcpRequest({
      jsonrpc: "2.0",
      id: 3201,
      method: "tools/call",
      params: {
        name: "px_export",
        arguments: {
          file: join(EXAMPLES, "ui-panel.px.json"),
          format: "rpgmaker",
          outDir: mcpOut,
          rpgWindow: true,
        },
      },
    }) as { result?: { isError?: boolean } };
    expect(mcpOk.result?.isError).not.toBe(true);
    const mcpDec = decodePng(readFileSync(join(mcpOut, "ui-panel.png")));
    expect([mcpDec.width, mcpDec.height]).toEqual([192, 192]);

    const mcpBadFmt = handleMcpRequest({
      jsonrpc: "2.0",
      id: 3202,
      method: "tools/call",
      params: {
        name: "px_export",
        arguments: {
          file: join(EXAMPLES, "ui-panel.px.json"),
          format: "sheet",
          outDir: mcpOut,
          rpgWindow: true,
        },
      },
    }) as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
    expect(mcpBadFmt.result?.isError).toBe(true);
    expect(mcpBadFmt.result?.content?.[0]?.text ?? "").toContain("ERROR [E_CLI]");
  });

  it("builds Tier 3 targets in pxgraph build with determinism, rpgWindow+rpgClip fix, and cross-target / manifest collision guards", () => {
    const projDir = join(workDir, "mz-tier3-build");
    mkdirSync(projDir, { recursive: true });
    const cfgPath = join(projDir, "pxgraph.config.json");
    writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          version: 1,
          targets: [
            {
              name: "mz-window",
              kind: "rpgmaker-window",
              atlas: "Window",
              out: "img/system",
              theme: "ornate",
              frame: join(EXAMPLES, "ui-panel.px.json"),
              variant: "classicBlue",
              manifest: "window.manifest.json",
              codegen: "ts",
            },
            {
              name: "mz-sv",
              kind: "rpgmaker-sv-actor",
              atlas: "Hero",
              out: "img/sv_actors",
              file: join(EXAMPLES, "rpg-sv-hero.px.json"),
              cellSize: 64,
              allVariants: true,
              manifest: "sv.manifest.json",
              codegen: "ts",
            },
            {
              name: "mz-win-clip",
              kind: "export",
              inputs: [dirColoredPath],
              out: "img/system-clip",
              format: "rpgmaker",
              rpgWindow: true,
              rpgClip: "walk",
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );

    expect(runCli(["build", cfgPath]).status).toBe(0);
    const snapWin = readFileSync(join(projDir, "img/system/Window.png"));
    const snapSv = readFileSync(join(projDir, "img/sv_actors/Hero_knight.png"));
    expect(existsSync(join(projDir, "img/system/Window.catalog.ts"))).toBe(true);
    expect(existsSync(join(projDir, "img/sv_actors/Hero.catalog.ts"))).toBe(true);

    // T14: rpgWindow + rpgClip="walk" が 4 方向キャラ分岐に妨げられず緑の walk クリップを正しく反映すること
    const clipWinDec = decodePng(readFileSync(join(projDir, "img/system-clip/dir-colored.png")));
    // 背景 (48,48) が緑 (#30c850) であること（赤 #d83030 ではないこと）
    expect(clipWinDec.rgba[(48 * 192 + 48) * 4 + 1]).toBeGreaterThan(150);
    expect(clipWinDec.rgba[(48 * 192 + 48) * 4]).toBeLessThan(80);

    // 2 回目ビルド 0-byte 決定性
    expect(runCli(["build", cfgPath]).status).toBe(0);
    expect(Buffer.compare(snapWin, readFileSync(join(projDir, "img/system/Window.png")))).toBe(0);
    expect(Buffer.compare(snapSv, readFileSync(join(projDir, "img/sv_actors/Hero_knight.png")))).toBe(0);

    // T14: manifest が設定ファイル自身を上書きしようとする構成を拒否すること
    const selfManDir = join(workDir, "build-self-manifest");
    mkdirSync(selfManDir, { recursive: true });
    const selfCfg = join(selfManDir, "cfg.json");
    const selfCfgText = JSON.stringify({
      version: 1,
      targets: [
        { name: "w", kind: "rpgmaker-window", out: "out", manifest: "../cfg.json" },
      ],
    });
    writeFileSync(selfCfg, selfCfgText, "utf8");
    expect(runCli(["build", selfCfg], true).status).toBe(1);
    expect(readFileSync(selfCfg, "utf8")).toBe(selfCfgText);

    // T14: 2 つの rpgmaker-window ターゲットが同じ Window.png へ衝突する構成を拒否すること
    const dupWinCfg = join(selfManDir, "dup-win.json");
    writeFileSync(
      dupWinCfg,
      JSON.stringify({
        version: 1,
        targets: [
          { name: "a", kind: "rpgmaker-window", out: "out", theme: "classic" },
          { name: "b", kind: "rpgmaker-window", out: "out", theme: "ornate" },
        ],
      }),
      "utf8",
    );
    expect(runCli(["build", dupWinCfg], true).status).toBe(1);

    // T14: "allVariants": "true" の文字列指定を拒否すること
    const badBoolCfg = join(selfManDir, "bad-bool.json");
    writeFileSync(
      badBoolCfg,
      JSON.stringify({
        version: 1,
        targets: [
          { name: "sv", kind: "rpgmaker-sv-actor", out: "out", file: join(EXAMPLES, "rpg-sv-hero.px.json"), allVariants: "true" },
        ],
      }),
      "utf8",
    );
    expect(runCli(["build", badBoolCfg], true).status).toBe(1);
  });
});
