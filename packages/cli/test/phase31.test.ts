import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleMcpRequest } from "../src/mcp";
import { decodePng } from "../src/png";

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

function sliceRowRgba(
  dec: { width: number; height: number; rgba: Uint8Array },
  x0: number,
  y0: number,
  w: number,
  h: number,
): Buffer {
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    const srcOff = ((y0 + y) * dec.width + x0) * 4;
    out.set(dec.rgba.subarray(srcOff, srcOff + w * 4), y * w * 4);
  }
  return out;
}

/** output.sheet に scale: 2, paddingPx: 1 を持つ 16x16・4F オブジェクトグラフを生成する（P5 二重拡大防止検証用）。 */
function makeScaledObjectGraph(): string {
  return JSON.stringify(
    {
      version: 1,
      canvas: { size: [16, 16], frames: 4, fps: 4, loop: false },
      palette: {
        body: ["#3a2216", "#7a4424", "#b8763e", "#f0c869"],
      },
      nodes: {
        box: { type: "draw.rect", x: 2, y: "8 - frame", w: 12, h: "6 + frame", color: "@body[1]" },
        lid: { type: "draw.rect", x: 2, y: "6 - frame", w: 12, h: 2, color: "@body[3]" },
        comp: { type: "composite.layers", layers: [{ in: "box" }, { in: "lid" }] },
        out: { type: "output.sheet", in: "comp", scale: 2, paddingPx: 1 },
      },
    },
    null,
    2,
  );
}

/** 2 クリップ（open / alt）を持つ 16x16 オブジェクトグラフを生成する（P11 step4 + --all-clips 単一クリップ分離検証用）。 */
function makeMultiClipObjectGraph(): string {
  return JSON.stringify(
    {
      version: 1,
      canvas: { size: [16, 16], frames: 4, fps: 4, loop: false },
      params: {
        isAlt: { type: "int", value: 0, min: 0, max: 1 },
      },
      clips: {
        open: { frames: 4, fps: 4, loop: false, params: { isAlt: 0 } },
        alt: { frames: 4, fps: 4, loop: false, params: { isAlt: 1 } },
      },
      palette: {
        red: "#d83838",
        blue: "#3868d8",
      },
      nodes: {
        redBox: {
          type: "draw.rect",
          x: 2,
          y: "8 - frame",
          w: "12 * (1 - $isAlt)",
          h: 6,
          color: "@red",
        },
        blueBox: {
          type: "draw.rect",
          x: 2,
          y: "8 - frame",
          w: "12 * $isAlt",
          h: 6,
          color: "@blue",
        },
        comp: {
          type: "composite.layers",
          layers: [{ in: "redBox" }, { in: "blueBox" }],
        },
        out: { type: "output.sheet", in: "comp" },
      },
    },
    null,
    2,
  );
}

/** 4 方向 + 装備スロットを持つモジュラーキャラグラフを生成する（P7 wardrobe Mode A 4 方向検証用）。 */
function makeModular4DirGraph(): string {
  return JSON.stringify(
    {
      version: 1,
      canvas: { size: [16, 16], frames: 2, fps: 4, loop: true },
      directions: ["down", "left", "right", "up"],
      slots: {
        body: { node: "base", z: 0 },
        head: { node: "hat", z: 1 },
      },
      palette: {
        body: "#4477cc",
        hat: "#eecc33",
      },
      nodes: {
        base: {
          type: "draw.rect",
          x: "4 + dirX",
          y: "4 + dirY",
          w: 8,
          h: 10,
          color: "@body",
        },
        hat: {
          type: "draw.rect",
          x: "4 + dirX",
          y: 1,
          w: 8,
          h: 3,
          color: "@hat",
        },
        comp: {
          type: "composite.layers",
          layers: [{ in: "base" }, { in: "hat" }],
        },
        out: { type: "output.sheet", in: "comp" },
      },
    },
    null,
    2,
  );
}

describe("Phase 31 CLI: RPG Maker MZ Tier 2 (!$ Objects, 8-Char, IconSet, Faces, Build, Wardrobe, MCP)", () => {
  let workDir: string;
  let scaledObjPath: string;
  let multiClipObjPath: string;
  let modular4DirPath: string;

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-phase31-"));
    scaledObjPath = join(workDir, "scaled-obj.px.json");
    writeFileSync(scaledObjPath, makeScaledObjectGraph(), "utf8");
    multiClipObjPath = join(workDir, "multiclip-obj.px.json");
    writeFileSync(multiClipObjPath, makeMultiClipObjectGraph(), "utf8");
    modular4DirPath = join(workDir, "modular-4dir.px.json");
    writeFileSync(modular4DirPath, makeModular4DirGraph(), "utf8");
  });

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("exports !$ single objects with step4, auto-object from --rpg-object-anim, rawFrames (no double-scale), --all-clips, and --all-variants", () => {
    // 1. examples/rpg-chest-object.px.json -> !$rpg-chest-object.png (144x192 @ 48px, 4 distinct rows, 0-byte determinism)
    const outA = join(workDir, "chest-a");
    const outB = join(workDir, "chest-b");
    for (const out of [outA, outB]) {
      const r = runCli([
        "render",
        join(EXAMPLES, "rpg-chest-object.px.json"),
        "--format",
        "rpgmaker",
        "--rpg-object-anim",
        "step4",
        "--rpg-tile-size",
        "48",
        "--strict",
        "--out",
        out,
      ]);
      expect(r.status).toBe(0);
    }
    const pngA = readFileSync(join(outA, "!$rpg-chest-object.png"));
    const pngB = readFileSync(join(outB, "!$rpg-chest-object.png"));
    expect(Buffer.compare(pngA, pngB)).toBe(0);
    const dec = decodePng(pngA);
    expect([dec.width, dec.height]).toEqual([144, 192]);
    const meta = JSON.parse(readFileSync(join(outA, "rpg-chest-object.rpgmaker.json"), "utf8")) as {
      file: string;
      objectCharacter: boolean;
      objectAnimation: string;
      cellSize: [number, number];
      scale: number;
    };
    expect(meta.file).toBe("!$rpg-chest-object.png");
    expect(meta.objectCharacter).toBe(true);
    expect(meta.objectAnimation).toBe("step4");
    expect(meta.cellSize).toEqual([48, 48]);
    expect(meta.scale).toBe(3);

    // 4 行がそれぞれ異なる開閉段階になっていること（row 0 != row 3）
    const row0 = sliceRowRgba(dec, 0, 0, 48, 48);
    const row3 = sliceRowRgba(dec, 0, 144, 48, 48);
    expect(Buffer.compare(row0, row3)).not.toBe(0);

    // 2. P5: output.sheet scale: 2 + paddingPx: 1 でも論理 rawFrames から 48px (3x=144x192) へ二重拡大せずに変換されること
    const scOut = join(workDir, "scaled-obj-out");
    expect(
      runCli(["render", scaledObjPath, "--format", "rpgmaker", "--rpg-object-anim", "step4", "--rpg-tile-size", "48", "--out", scOut])
        .status,
    ).toBe(0);
    const scDec = decodePng(readFileSync(join(scOut, "!$scaled-obj.png")));
    expect([scDec.width, scDec.height]).toEqual([144, 192]);

    const sc3Out = join(workDir, "scaled-obj-3x");
    expect(
      runCli(["render", scaledObjPath, "--format", "rpgmaker", "--rpg-object-anim", "step4", "--rpg-scale", "3", "--out", sc3Out]).status,
    ).toBe(0);
    const sc3Dec = decodePng(readFileSync(join(sc3Out, "!$scaled-obj.png")));
    expect([sc3Dec.width, sc3Dec.height]).toEqual([144, 192]);

    // 3. P11: step4 + --all-clips は単一クリップ（open: 赤）のみから 4 段階を抽出し、他クリップ（alt: 青）を混ぜないこと
    const mcOut = join(workDir, "multiclip-step4");
    expect(
      runCli(["render", multiClipObjPath, "--all-clips", "--format", "rpgmaker", "--rpg-object-anim", "step4", "--out", mcOut]).status,
    ).toBe(0);
    const mcDec = decodePng(readFileSync(join(mcOut, "!$multiclip-obj.png")));
    // row 3 のフレームに青ピクセル (56,104,216) が混入していないこと
    const mcRow3 = sliceRowRgba(mcDec, 0, 48, 16, 16);
    let sawRed = false;
    let sawBlue = false;
    for (let i = 0; i < mcRow3.length; i += 4) {
      if (mcRow3[i + 3]! > 0) {
        if (mcRow3[i]! > 180 && mcRow3[i + 2]! < 80) sawRed = true;
        if (mcRow3[i + 2]! > 180 && mcRow3[i]! < 80) sawBlue = true;
      }
    }
    expect(sawRed).toBe(true);
    expect(sawBlue).toBe(false);

    // 4. P18d: render --all-variants --format rpgmaker --rpg-object-anim step4 が全バリアントの !$ PNG を書き出すこと
    const varOut = join(workDir, "chest-all-variants");
    expect(
      runCli([
        "render",
        join(EXAMPLES, "rpg-chest-object.px.json"),
        "--all-variants",
        "--format",
        "rpgmaker",
        "--rpg-object-anim",
        "step4",
        "--rpg-tile-size",
        "48",
        "--strict",
        "--out",
        varOut,
      ]).status,
    ).toBe(0);
    for (const v of ["wood", "silver", "cursed"]) {
      const p = join(varOut, "variants", v, `!$rpg-chest-object_${v}.png`);
      expect(existsSync(p)).toBe(true);
      const d = decodePng(readFileSync(p));
      expect([d.width, d.height]).toEqual([144, 192]);
    }

    // 5. P11: タイル素材に --rpg-object を付けた場合は警告を出力すること
    const tileObjOut = join(workDir, "tile-obj-warn");
    const tileObjRes = runCli([
      "render",
      join(EXAMPLES, "grass-autotile.px.json"),
      "--format",
      "rpgmaker",
      "--rpg-object",
      "--out",
      tileObjOut,
    ]);
    expect(tileObjRes.status).toBe(0);
    expect(tileObjRes.stdout + tileObjRes.stderr).toContain("rpgObject");
  });

  it("packs 8-char sheets via rpgmaker-chars with directional clip detection, ! auto-prefix, directory+slot sequential placement, and strict validation", () => {
    // 1. P8: hero-4dir + knight-clips -> knight-clips が方向別クリップ (walk_down/walk_side/walk_up) を検出して実 4 方向描画されること
    const partyOut = join(workDir, "party");
    expect(
      runCli([
        "rpgmaker-chars",
        join(EXAMPLES, "hero-4dir.px.json"),
        join(EXAMPLES, "knight-clips.px.json"),
        "--name",
        "Party",
        "--out",
        partyOut,
      ]).status,
    ).toBe(0);
    const partyDec = decodePng(readFileSync(join(partyOut, "Party.png")));
    expect([partyDec.width, partyDec.height]).toEqual([384, 256]);
    expect(existsSync(join(partyOut, "Party.sim.contact.png"))).toBe(true);
    expect(existsSync(join(partyOut, "Party.sim.contact.light.png"))).toBe(true);
    // Slot #1 (knight-clips, x=96..191) の down 行 (y=0..31) と up 行 (y=96..127) が明確に異なること
    const knightDown = sliceRowRgba(partyDec, 96, 0, 32, 32);
    const knightUp = sliceRowRgba(partyDec, 96, 96, 32, 32);
    expect(Buffer.compare(knightDown, knightUp)).not.toBe(0);

    // 2. P11: --object-anim step4 単体指定で '!' オブジェクトシートが自動有効化されること + --all-variants
    const chestOut = join(workDir, "chests");
    expect(
      runCli([
        "rpgmaker-chars",
        join(EXAMPLES, "rpg-chest-object.px.json"),
        "--object-anim",
        "step4",
        "--all-variants",
        "--tile-size",
        "48",
        "--name",
        "Chests",
        "--strict",
        "--out",
        chestOut,
      ]).status,
    ).toBe(0);
    expect(existsSync(join(chestOut, "!Chests.png"))).toBe(true);
    const chestDec = decodePng(readFileSync(join(chestOut, "!Chests.png")));
    expect([chestDec.width, chestDec.height]).toEqual([576, 384]);

    // 3. P3: ディレクトリ入力 + 明示 slot: 0 でも複数ファイルが連番配置され重複衝突しないこと
    const dirSrc = join(workDir, "chars-dir-src");
    mkdirSync(dirSrc, { recursive: true });
    writeFileSync(join(dirSrc, "a.px.json"), makeScaledObjectGraph(), "utf8");
    writeFileSync(join(dirSrc, "b.px.json"), makeScaledObjectGraph(), "utf8");
    const dirCfg = join(workDir, "chars-dir.json");
    const dirOut = join(workDir, "chars-dir-out");
    writeFileSync(
      dirCfg,
      JSON.stringify({
        name: "DirPack",
        out: dirOut,
        object: true,
        objectAnimation: "step4",
        entries: [{ file: dirSrc, slot: 2 }],
      }),
      "utf8",
    );
    expect(runCli(["rpgmaker-chars", "--config", dirCfg]).status).toBe(0);
    const dirMeta = JSON.parse(readFileSync(join(dirOut, "DirPack.rpgmaker.json"), "utf8")) as {
      placements: Array<{ slotIndex: number }>;
    };
    expect(dirMeta.placements.map((p) => p.slotIndex)).toEqual([2, 3]);

    // 4. P4 / P10 / P1 / P18g バリデーション群
    for (const badName of ["../Bad", "!!$Bad", "$Hero", "sub/Sheet"]) {
      const r = runCli(["rpgmaker-chars", join(EXAMPLES, "hero-4dir.px.json"), "--name", badName, "--out", partyOut], true);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("ERROR [E_RPGMAKER]");
    }

    // P10: "object": "false" 文字列を拒否
    const badBoolCfg = join(workDir, "bad-bool.json");
    writeFileSync(
      badBoolCfg,
      JSON.stringify({
        name: "BadBool",
        object: "false",
        entries: [{ file: join(EXAMPLES, "hero-4dir.px.json") }],
      }),
      "utf8",
    );
    expect(runCli(["rpgmaker-chars", "--config", badBoolCfg], true).status).toBe(1);

    // P1: 出力メタデータが --config 自身を上書きする構成を拒否
    const selfOverwriteDir = join(workDir, "self-overwrite-chars");
    mkdirSync(selfOverwriteDir, { recursive: true });
    const selfCfg = join(selfOverwriteDir, "Self.rpgmaker.json");
    writeFileSync(
      selfCfg,
      JSON.stringify({
        name: "Self",
        out: selfOverwriteDir,
        entries: [{ file: join(EXAMPLES, "hero-4dir.px.json") }],
      }),
      "utf8",
    );
    expect(runCli(["rpgmaker-chars", "--config", selfCfg], true).status).toBe(1);

    // P18g: --strict で警告あり時に ERROR [E_STRICT] を出力して終了コード 1
    const strictRes = runCli(
      [
        "rpgmaker-chars",
        join(EXAMPLES, "hero-4dir.px.json"),
        join(EXAMPLES, "knight-clips.px.json"),
        "--name",
        "StrictParty",
        "--strict",
        "--out",
        join(workDir, "strict-party"),
      ],
      true,
    );
    expect(strictRes.status).toBe(1);
    expect(strictRes.stderr).toContain("ERROR [E_STRICT]");
  });

  it("packs IconSet.png via rpgmaker-icons with --base non-destructive append, self-overwrite block, P2 precedence, P3 dir seq, and P18 warnings", () => {
    const icons = [
      join(EXAMPLES, "sword.px.json"),
      join(EXAMPLES, "potion.px.json"),
      join(EXAMPLES, "gem.px.json"),
      join(EXAMPLES, "shield-fill.px.json"),
      join(EXAMPLES, "recipe-chest.px.json"),
    ];
    const outA = join(workDir, "icons-a");
    const outB = join(workDir, "icons-b");
    for (const out of [outA, outB]) {
      expect(runCli(["rpgmaker-icons", ...icons, "--strict", "--out", out]).status).toBe(0);
    }
    const pngA = readFileSync(join(outA, "IconSet.png"));
    const pngB = readFileSync(join(outB, "IconSet.png"));
    expect(Buffer.compare(pngA, pngB)).toBe(0);
    const dec = decodePng(pngA);
    expect([dec.width, dec.height]).toEqual([512, 32]);
    expect(existsSync(join(outA, "IconSet.contact.png"))).toBe(true);
    expect(existsSync(join(outA, "IconSet.contact.light.png"))).toBe(true);
    const meta = JSON.parse(readFileSync(join(outA, "IconSet.iconset.json"), "utf8")) as {
      indexByName: Record<string, number>;
      placements: Array<{ index: number }>;
    };
    expect(meta.placements.map((p) => p.index)).toEqual([1, 2, 3, 4, 5]);
    expect(meta.indexByName["sword"]).toBe(1);

    // P1: --base === 出力 IconSet.png のインプレース自己上書きを拒否
    const selfAppend = runCli(
      ["rpgmaker-icons", join(EXAMPLES, "sword.px.json"), "--base", join(outA, "IconSet.png"), "--out", outA],
      true,
    );
    expect(selfAppend.status).toBe(1);
    expect(selfAppend.stderr).toContain("ERROR [E_RPGMAKER]");

    // 非破壊 --base 追記（別出力先）: 512x64 になり既存 1 行目の全ピクセルが完全一致する
    const outAppend = join(workDir, "icons-append");
    expect(
      runCli([
        "rpgmaker-icons",
        join(EXAMPLES, "sword.px.json"),
        "--base",
        join(outA, "IconSet.png"),
        "--out",
        outAppend,
      ]).status,
    ).toBe(0);
    const decApp = decodePng(readFileSync(join(outAppend, "IconSet.png")));
    expect([decApp.width, decApp.height]).toEqual([512, 64]);
    expect(Buffer.compare(sliceRowRgba(dec, 0, 0, 512, 32), sliceRowRgba(decApp, 0, 0, 512, 32))).toBe(0);
    const appMeta = JSON.parse(readFileSync(join(outAppend, "IconSet.iconset.json"), "utf8")) as {
      placements: Array<{ index: number }>;
    };
    expect(appMeta.placements[0]!.index).toBe(16);

    // P2: --config + --no-reserve-zero --start-index 0 の演算子優先順位修正が効き、実際に #0 へ配置されること
    const p2Cfg = join(workDir, "icons-p2.json");
    const p2Out = join(workDir, "icons-p2-out");
    writeFileSync(
      p2Cfg,
      JSON.stringify({
        out: p2Out,
        entries: [{ file: join(EXAMPLES, "sword.px.json"), name: "hero_blade" }],
      }),
      "utf8",
    );
    expect(runCli(["rpgmaker-icons", "--config", p2Cfg, "--no-reserve-zero", "--start-index", "0"]).status).toBe(0);
    const p2Meta = JSON.parse(readFileSync(join(p2Out, "IconSet.iconset.json"), "utf8")) as {
      placements: Array<{ index: number; name: string }>;
    };
    expect(p2Meta.placements[0]!.index).toBe(0);
    // P18c: 単一バリアント出力では明示 entry.name がそのまま保持されること
    expect(p2Meta.placements[0]!.name).toBe("hero_blade");

    // P3 + P18b: ディレクトリ入力 + 明示 index: 16 の連番配置と、範囲外 --frame 警告
    const iconDir = join(workDir, "icons-dir-src");
    mkdirSync(iconDir, { recursive: true });
    writeFileSync(join(iconDir, "i1.px.json"), readFileSync(join(EXAMPLES, "sword.px.json")));
    writeFileSync(join(iconDir, "i2.px.json"), readFileSync(join(EXAMPLES, "gem.px.json")));
    const dirIconCfg = join(workDir, "icons-dir.json");
    const dirIconOut = join(workDir, "icons-dir-out");
    writeFileSync(
      dirIconCfg,
      JSON.stringify({
        out: dirIconOut,
        entries: [{ file: iconDir, index: 16, frame: 99 }],
      }),
      "utf8",
    );
    const frameWarnRes = runCli(["rpgmaker-icons", "--config", dirIconCfg]);
    expect(frameWarnRes.status).toBe(0);
    expect(frameWarnRes.stderr).toContain("範囲外");
    const dirIconMeta = JSON.parse(readFileSync(join(dirIconOut, "IconSet.iconset.json"), "utf8")) as {
      placements: Array<{ index: number }>;
    };
    expect(dirIconMeta.placements.map((p) => p.index)).toEqual([16, 17]);
  });

  it("packs 4x2 Face sheets via rpgmaker-faces with bgColor, P13 allClips precedence, and P17 small faceSize contact sheet", () => {
    const outA = join(workDir, "faces-a");
    const outB = join(workDir, "faces-b");
    for (const out of [outA, outB]) {
      expect(
        runCli([
          "rpgmaker-faces",
          join(EXAMPLES, "rpg-portrait-heroine.px.json"),
          "--all-clips",
          "--bg",
          "#1a2240",
          "--name",
          "Heroine",
          "--strict",
          "--out",
          out,
        ]).status,
      ).toBe(0);
    }
    const pngA = readFileSync(join(outA, "Heroine.png"));
    const pngB = readFileSync(join(outB, "Heroine.png"));
    expect(Buffer.compare(pngA, pngB)).toBe(0);
    const dec = decodePng(pngA);
    expect([dec.width, dec.height]).toEqual([576, 288]);
    expect(existsSync(join(outA, "Heroine.contact.png"))).toBe(true);
    expect(existsSync(join(outA, "Heroine.contact.light.png"))).toBe(true);
    const meta = JSON.parse(readFileSync(join(outA, "Heroine.faces.json"), "utf8")) as {
      placements: Array<{ slotIndex: number; scale: number }>;
    };
    expect(meta.placements.length).toBeGreaterThanOrEqual(4);
    expect(meta.placements[0]!.scale).toBe(3);
    // 左上角 (0,0) が指定背景色 #1a2240 で塗られていること
    expect([dec.rgba[0], dec.rgba[1], dec.rgba[2], dec.rgba[3]]).toEqual([0x1a, 0x22, 0x40, 255]);

    // P13: config ルートに clip: "neutral" があっても CLI --all-clips や entry.allClips: true が優先されること
    const faceCfg = join(workDir, "faces-p13.json");
    const faceCfgOut = join(workDir, "faces-p13-out");
    writeFileSync(
      faceCfg,
      JSON.stringify({
        name: "P13Face",
        out: faceCfgOut,
        clip: "neutral",
        entries: [{ file: join(EXAMPLES, "rpg-portrait-heroine.px.json"), allClips: true }],
      }),
      "utf8",
    );
    expect(runCli(["rpgmaker-faces", "--config", faceCfg]).status).toBe(0);
    const p13Meta = JSON.parse(readFileSync(join(faceCfgOut, "P13Face.faces.json"), "utf8")) as {
      placements: Array<{ slotIndex: number }>;
    };
    expect(p13Meta.placements.length).toBeGreaterThanOrEqual(4);

    // P17b: 小 faceSize=32 + 明示 slot=3 でも確認シートのメッセージ枠が崩れず正常完了すること
    const smallFaceCfg = join(workDir, "faces-small.json");
    const smallFaceOut = join(workDir, "faces-small-out");
    writeFileSync(
      smallFaceCfg,
      JSON.stringify({
        name: "SmallFace",
        out: smallFaceOut,
        faceSize: 32,
        entries: [{ file: join(EXAMPLES, "sword.px.json"), slot: 3 }],
      }),
      "utf8",
    );
    expect(runCli(["rpgmaker-faces", "--config", smallFaceCfg]).status).toBe(0);
    expect(existsSync(join(smallFaceOut, "SmallFace.contact.png"))).toBe(true);
    expect(existsSync(join(smallFaceOut, "SmallFace.contact.light.png"))).toBe(true);
  });

  it("builds all MZ Tier 2 target kinds in unified pxgraph build with manifest, codegen, determinism, P5/P11/P12/P16/P18 fixes", () => {
    const projDir = join(workDir, "mz-tier2-build");
    mkdirSync(projDir, { recursive: true });
    const cfgPath = join(projDir, "pxgraph.config.json");
    writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          version: 1,
          targets: [
            {
              name: "mz-obj",
              kind: "export",
              inputs: [multiClipObjPath],
              out: "img/characters",
              format: "rpgmaker",
              clip: "open",
              tileSize: 48,
              rpgObjectAnimation: "step4",
              manifest: "obj.manifest.json",
            },
            {
              name: "mz-char8",
              kind: "rpgmaker-characters",
              atlas: "Chests",
              out: "img/characters",
              objectAnimation: "step4",
              tileSize: 48,
              allVariants: true,
              entries: [{ file: join(EXAMPLES, "rpg-chest-object.px.json") }],
              manifest: "char8.manifest.json",
              codegen: "ts",
            },
            {
              name: "mz-icons",
              kind: "rpgmaker-icons",
              out: "img/system",
              iconSize: 32,
              entries: [
                { file: join(EXAMPLES, "sword.px.json") },
                { file: join(EXAMPLES, "potion.px.json") },
                { file: multiClipObjPath, clip: "open" },
              ],
              manifest: "icons.manifest.json",
              codegen: "ts",
            },
            {
              name: "mz-faces",
              kind: "rpgmaker-faces",
              atlas: "Heroine",
              out: "img/faces",
              bgColor: "#141c30",
              allClips: true,
              entries: [{ file: join(EXAMPLES, "rpg-portrait-heroine.px.json") }],
              manifest: "faces.manifest.json",
              codegen: "ts",
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );

    expect(runCli(["build", cfgPath]).status).toBe(0);
    const snapChar8 = readFileSync(join(projDir, "img/characters/!Chests.png"));
    const snapIcons = readFileSync(join(projDir, "img/system/IconSet.png"));
    const snapFaces = readFileSync(join(projDir, "img/faces/Heroine.png"));
    const snapObj = readFileSync(join(projDir, "img/characters/!$multiclip-obj.png"));

    // 2 回目ビルドの 0-byte 決定性
    expect(runCli(["build", cfgPath]).status).toBe(0);
    expect(Buffer.compare(snapChar8, readFileSync(join(projDir, "img/characters/!Chests.png")))).toBe(0);
    expect(Buffer.compare(snapIcons, readFileSync(join(projDir, "img/system/IconSet.png")))).toBe(0);
    expect(Buffer.compare(snapFaces, readFileSync(join(projDir, "img/faces/Heroine.png")))).toBe(0);
    expect(Buffer.compare(snapObj, readFileSync(join(projDir, "img/characters/!$multiclip-obj.png")))).toBe(0);

    // P18e: manifest の frames がグリッド総枠数（96 / rows*16 / 8）で記録され、codegen .ts が出力されること
    const char8Man = JSON.parse(readFileSync(join(projDir, "img/characters/char8.manifest.json"), "utf8")) as {
      assets: Array<{ frames: number; image: string }>;
    };
    const iconsMan = JSON.parse(readFileSync(join(projDir, "img/system/icons.manifest.json"), "utf8")) as {
      assets: Array<{ frames: number; image: string }>;
    };
    const facesMan = JSON.parse(readFileSync(join(projDir, "img/faces/faces.manifest.json"), "utf8")) as {
      assets: Array<{ frames: number; image: string }>;
    };
    expect(char8Man.assets[0]!.frames).toBe(96);
    expect(iconsMan.assets[0]!.frames).toBe(16);
    expect(facesMan.assets[0]!.frames).toBe(8);
    // P16: 相対パスにバックスラッシュが含まれないこと
    expect(char8Man.assets[0]!.image).not.toContain("\\");
    expect(existsSync(join(projDir, "img/characters/Chests.catalog.ts"))).toBe(true);
    expect(existsSync(join(projDir, "img/system/IconSet.catalog.ts"))).toBe(true);
    expect(existsSync(join(projDir, "img/faces/Heroine.catalog.ts"))).toBe(true);

    // P5: 正規化後の出力名衝突（Chest.px.json + !Chest.px.json -> どちらも !$Chest.png）を拒否すること
    const collideDir = join(workDir, "build-collide");
    mkdirSync(collideDir, { recursive: true });
    const fPlain = join(collideDir, "Chest.px.json");
    const fBang = join(collideDir, "!Chest.px.json");
    writeFileSync(fPlain, makeScaledObjectGraph(), "utf8");
    writeFileSync(fBang, makeScaledObjectGraph(), "utf8");
    const collideCfg = join(collideDir, "pxgraph.config.json");
    writeFileSync(
      collideCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "dup-obj",
            kind: "export",
            inputs: [fPlain, fBang],
            out: "out",
            format: "rpgmaker",
            rpgObject: true,
          },
        ],
      }),
      "utf8",
    );
    const colRes = runCli(["build", collideCfg], true);
    expect(colRes.status).toBe(1);
    expect(colRes.stderr).toContain("衝突");

    // P11: rpgObject: false と rpgObjectAnimation: "step4" の矛盾を拒否すること
    const conflictCfg = join(collideDir, "conflict.config.json");
    writeFileSync(
      conflictCfg,
      JSON.stringify({
        version: 1,
        targets: [
          {
            name: "bad-obj",
            kind: "export",
            inputs: [fPlain],
            out: "out",
            format: "rpgmaker",
            rpgObject: false,
            rpgObjectAnimation: "step4",
          },
        ],
      }),
      "utf8",
    );
    expect(runCli(["build", conflictCfg], true).status).toBe(1);
  });

  it("exports RPG Maker 8-char sheets via wardrobe --format rpgmaker with pagination, Mode A 4-dir, heterogeneous --clips, and clean errors", () => {
    // 1. modular-hero (15 loadouts incl. BASE_ONLY) -> 2 ページ分割 (8 + 7)
    const modOut = join(workDir, "wardrobe-modular");
    expect(
      runCli([
        "wardrobe",
        join(EXAMPLES, "modular-hero.px.json"),
        "--format",
        "rpgmaker",
        "--name",
        "HeroWardrobe",
        "--out",
        modOut,
      ]).status,
    ).toBe(0);
    expect(existsSync(join(modOut, "HeroWardrobe.png"))).toBe(true);
    expect(existsSync(join(modOut, "HeroWardrobe_2.png"))).toBe(true);
    expect(existsSync(join(modOut, "HeroWardrobe.sim.contact.png"))).toBe(true);
    expect(existsSync(join(modOut, "HeroWardrobe.sim.contact.light.png"))).toBe(true);
    const modMeta1 = JSON.parse(readFileSync(join(modOut, "HeroWardrobe.rpgmaker.json"), "utf8")) as {
      placements: Array<{ name: string }>;
    };
    const modMeta2 = JSON.parse(readFileSync(join(modOut, "HeroWardrobe_2.rpgmaker.json"), "utf8")) as {
      placements: Array<{ name: string }>;
    };
    expect(modMeta1.placements.length).toBe(8);
    expect(modMeta2.placements.length).toBe(7);
    expect(modMeta1.placements.length + modMeta2.placements.length).toBe(15);
    const allSlotNames = [...modMeta1.placements, ...modMeta2.placements].map((p) => p.name);
    expect(allSlotNames.some((n) => n.toUpperCase().includes("BASE_ONLY"))).toBe(true);

    // 2. P7: Mode A モジュラー 4 方向キャラで native4Dir: true が維持されること
    const mod4Out = join(workDir, "wardrobe-mod4");
    expect(
      runCli(["wardrobe", modular4DirPath, "--format", "rpgmaker", "--name", "Mod4", "--out", mod4Out]).status,
    ).toBe(0);
    const mod4Meta = JSON.parse(readFileSync(join(mod4Out, "Mod4.rpgmaker.json"), "utf8")) as {
      placements: Array<{ native4Dir: boolean }>;
    };
    expect(mod4Meta.placements.length).toBeGreaterThanOrEqual(2);
    expect(mod4Meta.placements.every((p) => p.native4Dir === true)).toBe(true);

    // 3. P7: 異種クリップ名を持つ複数グラフ（hero-4dir + knight-clips）に --clips walk,walk_down を渡しても落ちないこと
    const hetOut = join(workDir, "wardrobe-het");
    expect(
      runCli([
        "wardrobe",
        join(EXAMPLES, "hero-4dir.px.json"),
        join(EXAMPLES, "knight-clips.px.json"),
        "--clips",
        "walk,walk_down",
        "--format",
        "rpgmaker",
        "--name",
        "HetParty",
        "--out",
        hetOut,
      ]).status,
    ).toBe(0);
    expect(existsSync(join(hetOut, "HetParty.png"))).toBe(true);

    // 4. P7: $ 付きファイル名入力は自動で安全な既定シート名へ正規化、明示 --name $Bad はファイル出力前に拒否、未知 --variants は構造化エラー
    const dollarFile = join(workDir, "$HeroInput.px.json");
    writeFileSync(dollarFile, makeScaledObjectGraph(), "utf8");
    const dollarOut = join(workDir, "wardrobe-dollar");
    expect(runCli(["wardrobe", dollarFile, "--format", "rpgmaker", "--out", dollarOut]).status).toBe(0);
    expect(existsSync(join(dollarOut, "HeroInput-wardrobe.png"))).toBe(true);

    const badNameOut = join(workDir, "wardrobe-bad-name");
    const badNameRes = runCli(
      ["wardrobe", join(EXAMPLES, "hero-4dir.px.json"), "--format", "rpgmaker", "--name", "$Illegal", "--out", badNameOut],
      true,
    );
    expect(badNameRes.status).toBe(1);
    expect(badNameRes.stderr).toContain("ERROR [E_RPGMAKER]");
    expect(existsSync(badNameOut)).toBe(false);

    const badVarRes = runCli(
      ["wardrobe", join(EXAMPLES, "rpg-chest-object.px.json"), "--format", "rpgmaker", "--variants", "nonexistent", "--out", join(workDir, "bad-var")],
      true,
    );
    expect(badVarRes.status).toBe(1);
    expect(badVarRes.stderr).toContain("ERROR [E_WARDROBE]");
    expect(badVarRes.stderr).toContain("修正方法:");
    expect(badVarRes.stderr).not.toContain("TypeError");
    expect(badVarRes.stderr).not.toContain("at packSheet");
  });

  it("supports rpgObject / rpgObjectAnimation in MCP px_export with auto-enable, conflict check, hints, and warnings", () => {
    const mcpOut = join(workDir, "mcp-chest");
    const resp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 3101,
      method: "tools/call",
      params: {
        name: "px_export",
        arguments: {
          file: join(EXAMPLES, "rpg-chest-object.px.json"),
          format: "rpgmaker",
          outDir: mcpOut,
          rpgTileSize: 48,
          rpgObjectAnimation: "step4",
        },
      },
    }) as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
    expect(resp.result?.isError).not.toBe(true);
    expect(existsSync(join(mcpOut, "!$rpg-chest-object.png"))).toBe(true);
    const dec = decodePng(readFileSync(join(mcpOut, "!$rpg-chest-object.png")));
    expect([dec.width, dec.height]).toEqual([144, 192]);

    // P11 / P18f: rpgObject: false + rpgObjectAnimation: "step4" の矛盾は E_RPGMAKER + 修正方法: で返す
    const conflictResp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 3102,
      method: "tools/call",
      params: {
        name: "px_export",
        arguments: {
          file: join(EXAMPLES, "rpg-chest-object.px.json"),
          format: "rpgmaker",
          outDir: mcpOut,
          rpgObject: false,
          rpgObjectAnimation: "step4",
        },
      },
    }) as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
    expect(conflictResp.result?.isError).toBe(true);
    const errText = conflictResp.result?.content?.[0]?.text ?? "";
    expect(errText).toContain("ERROR [E_CLI]");
    expect(errText).toContain("修正方法:");

    // P18f: 警告が発生するエクスポートで warnings 配列が JSON レスポンスに含まれること
    const warnOut = join(workDir, "mcp-warn");
    const warnResp = handleMcpRequest({
      jsonrpc: "2.0",
      id: 3103,
      method: "tools/call",
      params: {
        name: "px_export",
        arguments: {
          file: join(EXAMPLES, "grass-autotile.px.json"),
          format: "rpgmaker",
          outDir: warnOut,
          rpgObject: true,
        },
      },
    }) as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
    expect(warnResp.result?.isError).not.toBe(true);
    const parsed = JSON.parse(warnResp.result?.content?.[0]?.text ?? "{}") as { warnings?: string[] };
    expect(Array.isArray(parsed.warnings)).toBe(true);
    expect(parsed.warnings!.length).toBeGreaterThan(0);
  });
});
