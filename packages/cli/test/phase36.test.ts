// Phase 36: pxgraph editor 大改修 Part 2 統合・セキュリティ・Playwright E2E テスト
// - Core CST: setSceneTileCell / setSceneLightPos（最小差分・境界検査・凡例検証・エラー処理）
// - Server API: PUT /api/scene/tile, PUT /api/scene/light, POST /api/ingest/save（Origin / Content-Type / symlink / 409 上書き防止 / コンパイル事前検証）
// - Playwright E2E: Ingest Studio（PNG アップロード＆デモ読込 / 3 面ライブプレビュー＆pixel.autoNormal＆2D ライト / 新規 *.px.json 保存＆即開く / 現グラフへ image.load+autoNormal 挿入）
//   + Scene Studio（タイル直接ペイント→47枚オートタイル再合成 / HD-2D 点光源ドラッグ＆座標編集）

import {
  PixelBuffer,
  buildIngestedGraph,
  compileGraphText,
  pixelizeImage,
  renderGraph,
  setSceneEntityPos,
  setSceneLightPos,
  setSceneTileCell,
} from "@pxgraph/core";
import {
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
import { decodePng, encodePng } from "../src/png";

const ROOT = join(__dirname, "../../..");
const EXAMPLES = join(ROOT, "examples");
const DIST = join(ROOT, "packages/cli/dist");
const CAPTURE_DIR = process.env.PX_PHASE36_CAPTURE_DIR ? join(ROOT, process.env.PX_PHASE36_CAPTURE_DIR) : null;

describe("Phase 36: pxgraph editor Overhaul Part 2 (Ingest Studio & Scene Studio Tile/Light)", () => {
  let workDir: string;
  let outsideDir: string;
  let samplePngPath: string;

  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), "pxgraph-p36-work-"));
    outsideDir = mkdtempSync(join(tmpdir(), "pxgraph-p36-outside-"));
    // シーンが参照するアセット群をローカル作業ディレクトリへ複製（expected/ の基準 PNG 75 枚は不要なので除外）
    const expectedDir = join(EXAMPLES, "expected");
    cpSync(EXAMPLES, workDir, {
      recursive: true,
      filter: (src) => src !== expectedDir,
    });

    // アップロードテスト用の実 PNG ファイルを生成（32x32 ダイヤ形）
    const sz = 32;
    const rgba = new Uint8Array(sz * sz * 4);
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        const p = (y * sz + x) * 4;
        const d = Math.abs(x - 16) + Math.abs(y - 16);
        if (d <= 10) {
          rgba[p] = 240;
          rgba[p + 1] = 110;
          rgba[p + 2] = 68;
          rgba[p + 3] = 255;
        }
      }
    }
    samplePngPath = join(outsideDir, "upload-gem.png");
    writeFileSync(samplePngPath, encodePng(sz, sz, rgba));

    // セキュリティ検証用の外部センチネル＆symlink
    const victimFile = join(outsideDir, "victim.txt");
    writeFileSync(victimFile, "SENTINEL_P36", "utf8");
    symlinkSync(victimFile, join(workDir, "sym-graph.px.json"));
    mkdirSync(join(workDir, "assets"), { recursive: true });
    symlinkSync(victimFile, join(workDir, "assets", "sym-img.png"));
    symlinkSync(join(workDir, "scenes", "sanctuary-village.scene.px.json"), join(workDir, "scenes", "sym-link.scene.px.json"));

    if (CAPTURE_DIR) mkdirSync(CAPTURE_DIR, { recursive: true });
  });

  afterAll(async () => {
    rmSync(workDir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  });

  it("applies minimal CST diffs for setSceneTileCell and setSceneLightPos with strict validation", () => {
    const scenePath = join(workDir, "scenes", "sanctuary-village.scene.px.json");
    const orig = readFileSync(scenePath, "utf8");

    // 1. setSceneTileCell: tilemaps[1] (sanctuary_island) の row 0, col 0 を "." -> "#" へ最小差分変更
    const painted = setSceneTileCell(orig, 1, 0, 0, "#");
    const origLines = orig.split("\n");
    const paintedLines = painted.split("\n");
    expect(paintedLines.length).toBe(origLines.length);
    const diffLineIndices = origLines
      .map((l, i) => (l !== paintedLines[i] ? i : -1))
      .filter((i) => i >= 0);
    expect(diffLineIndices.length).toBe(1);
    expect(paintedLines[diffLineIndices[0]!]!).toContain('"#..................."');

    // no-op は完全に同一文字列を返す
    expect(setSceneTileCell(painted, 1, 0, 0, "#")).toBe(painted);

    // 範囲外・凡例未定義文字・複数文字は拒否
    expect(() => setSceneTileCell(orig, 99, 0, 0, "#")).toThrow();
    expect(() => setSceneTileCell(orig, 1, 99, 0, "#")).toThrow();
    expect(() => setSceneTileCell(orig, 1, 0, 99, "#")).toThrow();
    expect(() => setSceneTileCell(orig, 1, 0, 0, "Z")).toThrow();
    expect(() => setSceneTileCell(orig, 1, 0, 0, "##")).toThrow();

    // 2. setSceneLightPos: lighting.lights[0] の x, y を最小差分変更
    const litMoved = setSceneLightPos(orig, 0, 123.4, 88.6);
    const litParsed = JSON.parse(litMoved) as { lighting: { lights: Array<{ id: string; x: number; y: number; radius: number }> } };
    expect(litParsed.lighting.lights[0]!.id).toBe("campfire_light");
    expect(litParsed.lighting.lights[0]!.x).toBe(123);
    expect(litParsed.lighting.lights[0]!.y).toBe(89);
    expect(litParsed.lighting.lights[0]!.radius).toBe(68);
    expect(() => setSceneLightPos(orig, 99, 10, 10)).toThrow();
    expect(() => setSceneLightPos(orig, 0, Number.NaN, 10)).toThrow();

    // 3. /tri-review 回帰: アニメ座標（tween / keys）は壊さず差分平行移動＆無変更時は 0 バイト維持
    // hero_walker (entities[9]): x = { from: 136, to: 166, ease: "linear" }, y = 152
    const keepTweenX = setSceneEntityPos(orig, 9, 136, 158);
    expect(keepTweenX).toContain('"x": { "from": 136, "to": 166, "ease": "linear" }');
    expect((JSON.parse(keepTweenX) as { entities: Array<{ y: number }> }).entities[9]!.y).toBe(158);

    const shiftTweenX = setSceneEntityPos(orig, 9, 146, 152);
    const shiftParsed = JSON.parse(shiftTweenX) as {
      entities: Array<{ x: { from: number; to: number; ease: string }; y: number }>;
    };
    expect(shiftParsed.entities[9]!.x).toEqual({ from: 146, to: 176, ease: "linear" });
    expect(shiftParsed.entities[9]!.y).toBe(152);

    // keys 形式アニメ光源も全キーを平行移動し、無変更軸は 0 バイト維持
    const animLightScene = JSON.stringify(
      {
        version: 1,
        canvas: { size: [64, 64], frames: 4, fps: 8, loop: true },
        lighting: {
          enabled: true,
          lights: [
            {
              id: "orbit",
              x: { keys: [[0, 10], [3, 30]] },
              y: { from: 20, to: 40, ease: "linear" },
              radius: 24,
              color: "#ffffff",
            },
          ],
        },
      },
      null,
      2,
    );
    const shiftedLight = setSceneLightPos(animLightScene, 0, 15, 20);
    const shiftedLightParsed = JSON.parse(shiftedLight) as {
      lighting: { lights: Array<{ x: { keys: Array<[number, number]> }; y: { from: number; to: number; ease: string } }> };
    };
    expect(shiftedLightParsed.lighting.lights[0]!.x.keys).toEqual([
      [0, 15],
      [3, 35],
    ]);
    expect(shiftedLightParsed.lighting.lights[0]!.y).toEqual({ from: 20, to: 40, ease: "linear" });

    // 4. /tri-review 回帰: buildIngestedGraph の prePixelized（二重ピクセル化防止）＆82 色上限ガード
    const rgba2 = new Uint8Array(2 * 2 * 4);
    rgba2.set([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255]);
    const prePixResult = pixelizeImage(
      { width: 2, height: 2, rgba: rgba2 },
      { targetWidth: 2, targetHeight: 2, removeBg: "none", cleanOrphans: false },
    );
    const linkGraph = buildIngestedGraph(prePixResult, {
      name: "pre",
      mode: "link",
      sourceFileRel: "./assets/pre.png",
      prePixelized: true,
      autoNormal: true,
    });
    const linkParsed = JSON.parse(linkGraph) as { nodes: { sprite: Record<string, unknown> } };
    expect(linkParsed.nodes.sprite).toEqual({ type: "image.load", file: "./assets/pre.png", center: false });
    expect(linkParsed.nodes.sprite.pixelize).toBeUndefined();
    expect(linkParsed.nodes.sprite.removeBg).toBeUndefined();
    expect(linkParsed.nodes.sprite.cleanOrphans).toBeUndefined();

    const buf10 = new PixelBuffer(10, 10);
    const manyColors: string[] = [];
    for (let i = 0; i < 83; i++) {
      const r = (i * 3) & 0xff;
      const g = (i * 7) & 0xff;
      const b = (i * 11) & 0xff;
      buf10.rgba.set([r, g, b, 255], i * 4);
      manyColors.push(
        `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`,
      );
    }
    expect(() =>
      buildIngestedGraph(
        {
          frames: [buf10],
          paletteHexes: manyColors,
          stats: { ...prePixResult.stats, targetWidth: 10, targetHeight: 10, outputColors: 83 },
        },
        { name: "many", mode: "embed" },
      ),
    ).toThrow(/82/);
  });

  it("enforces security & validation on /api/scene/tile, /api/scene/light, and /api/ingest/save", async () => {
    const file = join(workDir, "sword.px.json");
    const server = await startEditorServer({ file, port: 0, bundleDir: DIST });
    try {
      // 1. Origin (403) & Content-Type (415) 検証（entity 含む全変更エンドポイント）
      for (const ep of [
        { method: "PUT", path: "api/scene/entity" },
        { method: "PUT", path: "api/scene/tile" },
        { method: "PUT", path: "api/scene/light" },
        { method: "POST", path: "api/ingest/save" },
      ]) {
        const badOrg = await fetch(`${server.url}${ep.path}`, {
          method: ep.method,
          headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
          body: "{}",
        });
        expect(badOrg.status, `${ep.path} bad origin`).toBe(403);

        const badCt = await fetch(`${server.url}${ep.path}`, {
          method: ep.method,
          headers: { "Content-Type": "application/json-invalid" },
          body: "{}",
        });
        expect(badCt.status, `${ep.path} bad content-type`).toBe(415);
      }

      // 2. /api/scene/tile: symlink シーンは 403、範囲外や未知文字は 422、正常ペイントは 200
      const symTile = await fetch(`${server.url}api/scene/tile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file: "scenes/sym-link.scene.px.json",
          tilemapIndex: 1,
          edits: [{ tx: 0, ty: 0, ch: "#" }],
        }),
      });
      expect(symTile.status).toBe(403);

      const badCharTile = await fetch(`${server.url}api/scene/tile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file: "scenes/sanctuary-village.scene.px.json",
          tilemapIndex: 1,
          edits: [{ tx: 0, ty: 0, ch: "Z" }],
        }),
      });
      expect(badCharTile.status).toBe(422);

      // 3. /api/scene/light: symlink シーン 403、NaN 等 400
      const symLight = await fetch(`${server.url}api/scene/light`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file: "scenes/sym-link.scene.px.json",
          lightIndex: 0,
          x: 10,
          y: 10,
        }),
      });
      expect(symLight.status).toBe(403);

      const badLightCoord = await fetch(`${server.url}api/scene/light`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file: "scenes/sanctuary-village.scene.px.json",
          lightIndex: 0,
          x: "not-a-number",
          y: 10,
        }),
      });
      expect(badLightCoord.status).toBe(400);

      // 3b. /tri-review 回帰: tilemaps の z 降順定義でも sourceIndex が保持され、誤レイヤー書き換えが起きないこと
      const zDescScenePath = join(workDir, "scenes", "z-desc.scene.px.json");
      const baseSceneObj = JSON.parse(
        readFileSync(join(workDir, "scenes", "sanctuary-village.scene.px.json"), "utf8"),
      ) as {
        tilemaps: Array<{ name: string; z: number; rows: string[] }>;
      };
      // tilemaps[0] = sanctuary_island (z: 5), tilemaps[1] = sea (z: 0) に逆順配置
      const zDescObj = {
        ...baseSceneObj,
        tilemaps: [
          { ...baseSceneObj.tilemaps[1]!, z: 5 },
          { ...baseSceneObj.tilemaps[0]!, z: 0 },
        ],
      };
      writeFileSync(zDescScenePath, JSON.stringify(zDescObj, null, 2), "utf8");
      const zDescRenderRes = await fetch(`${server.url}api/scene/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: "scenes/z-desc.scene.px.json", preset: "day" }),
      });
      expect(zDescRenderRes.status).toBe(200);
      const zDescRender = (await zDescRenderRes.json()) as {
        tilemaps: Array<{ name: string; index: number; z: number }>;
      };
      // 描画順は z 昇順（sea → sanctuary_island）だが、index は元 JSON 添字（sea=1, sanctuary_island=0）であること
      expect(zDescRender.tilemaps.map((t) => [t.name, t.index, t.z])).toEqual([
        ["sea", 1, 0],
        ["sanctuary_island", 0, 5],
      ]);
      // index=0 (sanctuary_island) の (0,0) を "#" へ塗ると、元 JSON の tilemaps[0] だけが変わり sea (tilemaps[1]) は無傷
      const zDescPaint = await fetch(`${server.url}api/scene/tile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file: "scenes/z-desc.scene.px.json",
          tilemapIndex: 0,
          edits: [{ tx: 0, ty: 0, ch: "#" }],
        }),
      });
      expect(zDescPaint.status).toBe(200);
      const zDescAfter = JSON.parse(readFileSync(zDescScenePath, "utf8")) as {
        tilemaps: Array<{ name: string; rows: string[] }>;
      };
      expect(zDescAfter.tilemaps[0]!.name).toBe("sanctuary_island");
      expect(zDescAfter.tilemaps[0]!.rows[0]![0]).toBe("#");
      expect(zDescAfter.tilemaps[1]!.name).toBe("sea");
      expect(zDescAfter.tilemaps[1]!.rows[0]![0]).toBe("~");

      // 3c. /tri-review 回帰: POST /api/scene/render の preset (day vs midnight) が実描画に反映されること
      const dayRes = await fetch(`${server.url}api/scene/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: "scenes/sanctuary-village.scene.px.json", preset: "day" }),
      });
      const midnightRes = await fetch(`${server.url}api/scene/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: "scenes/sanctuary-village.scene.px.json", preset: "midnight" }),
      });
      expect(dayRes.status).toBe(200);
      expect(midnightRes.status).toBe(200);
      const dayJson = (await dayRes.json()) as { frames: string[] };
      const midnightJson = (await midnightRes.json()) as { frames: string[] };
      expect(dayJson.frames[0]).not.toBe(midnightJson.frames[0]);

      // 4. /api/ingest/save: 不正名 400、symlink 403、構文エラーグラフ 422、上書き未許可 409、正常保存 200
      for (const badName of ["../escape", "sub/a", ".dotfile", "", "bad name"]) {
        const r = await fetch(`${server.url}api/ingest/save`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: badName, mode: "embed", graphText: "{}" }),
        });
        expect(r.status, `badName=${badName}`).toBe(400);
      }

      const validSimpleGraph = JSON.stringify(
        {
          version: 1,
          canvas: { size: [8, 8], frames: 1, fps: 8, loop: false, tile: false, anchor: [4, 7] },
          palette: { c0: "#ff5566" },
          nodes: {
            r: { type: "draw.rect", x: 1, y: 1, w: 6, h: 6, color: "@c0" },
            out: { type: "output.sheet", in: "r" },
          },
        },
        null,
        2,
      );

      // symlink への保存を 403 で拒否し外部ファイルを無傷に保つ
      const symGraphRes = await fetch(`${server.url}api/ingest/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "sym-graph", mode: "embed", graphText: validSimpleGraph, overwrite: true }),
      });
      expect(symGraphRes.status).toBe(403);
      expect(readFileSync(join(outsideDir, "victim.txt"), "utf8")).toBe("SENTINEL_P36");

      const rgba4 = Buffer.alloc(4 * 4 * 4, 255).toString("base64");
      const symImgRes = await fetch(`${server.url}api/ingest/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "sym-img",
          mode: "asset-only",
          image: { width: 4, height: 4, rgbaBase64: rgba4 },
          overwrite: true,
        }),
      });
      expect(symImgRes.status).toBe(403);
      expect(readFileSync(join(outsideDir, "victim.txt"), "utf8")).toBe("SENTINEL_P36");

      // 不正グラフ（コンパイルエラー）を 422 拒否し PNG も残さないこと
      const badGraphRes = await fetch(`${server.url}api/ingest/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "broken-ingest",
          mode: "link",
          graphText: '{"version": 1, "canvas": {"size": [8, 8]}, "nodes": {}}',
          image: { width: 4, height: 4, rgbaBase64: rgba4 },
        }),
      });
      expect(badGraphRes.status).toBe(422);
      expect(existsSync(join(workDir, "assets", "broken-ingest.png"))).toBe(false);

      // /tri-review 回帰: 外部ファイル参照（image.load / style / extends）および偽パス alias を 422 拒否し PNG を書かないこと
      const externalImgGraph = JSON.stringify({
        version: 1,
        canvas: { size: [4, 4], frames: 1, fps: 8, loop: false, tile: false, anchor: [2, 3] },
        nodes: {
          src: { type: "image.load", file: "../victim.png", center: false },
          out: { type: "output.sheet", in: "src" },
        },
      });
      const extImgRes = await fetch(`${server.url}api/ingest/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "ext-img-leak",
          mode: "link",
          graphText: externalImgGraph,
          image: { width: 4, height: 4, rgbaBase64: rgba4 },
        }),
      });
      expect(extImgRes.status).toBe(422);
      expect(existsSync(join(workDir, "assets", "ext-img-leak.png"))).toBe(false);

      const aliasImgGraph = JSON.stringify({
        version: 1,
        canvas: { size: [4, 4], frames: 1, fps: 8, loop: false, tile: false, anchor: [2, 3] },
        nodes: {
          src: { type: "image.load", file: "alias-only.png", center: false },
          out: { type: "output.sheet", in: "src" },
        },
      });
      const aliasImgRes = await fetch(`${server.url}api/ingest/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "alias-only",
          mode: "link",
          graphText: aliasImgGraph,
          image: { width: 4, height: 4, rgbaBase64: rgba4 },
        }),
      });
      expect(aliasImgRes.status).toBe(422);

      // /tri-review 回帰: 保存先 <name>.px.json が既存ディレクトリなら 400 拒否し PNG も残さないこと
      mkdirSync(join(workDir, "dir-collision.px.json"), { recursive: true });
      const dirCollisionGraph = JSON.stringify({
        version: 1,
        canvas: { size: [4, 4], frames: 1, fps: 8, loop: false, tile: false, anchor: [2, 3] },
        nodes: {
          src: { type: "image.load", file: "./assets/dir-collision.png", center: false },
          out: { type: "output.sheet", in: "src" },
        },
      });
      const dirCollisionRes = await fetch(`${server.url}api/ingest/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "dir-collision",
          mode: "link",
          graphText: dirCollisionGraph,
          image: { width: 4, height: 4, rgbaBase64: rgba4 },
          overwrite: true,
        }),
      });
      expect(dirCollisionRes.status).toBe(400);
      expect(existsSync(join(workDir, "assets", "dir-collision.png"))).toBe(false);

      // 正常保存（embed）→ 再保存は overwrite なしで 409 → overwrite: true で 200
      const okSave = await fetch(`${server.url}api/ingest/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "api-ingested", mode: "embed", graphText: validSimpleGraph }),
      });
      expect(okSave.status).toBe(200);
      expect(existsSync(join(workDir, "api-ingested.px.json"))).toBe(true);

      const dupSave = await fetch(`${server.url}api/ingest/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "api-ingested", mode: "embed", graphText: validSimpleGraph }),
      });
      expect(dupSave.status).toBe(409);

      const overwriteSave = await fetch(`${server.url}api/ingest/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "api-ingested", mode: "embed", graphText: validSimpleGraph, overwrite: true }),
      });
      expect(overwriteSave.status).toBe(200);
    } finally {
      await server.close();
    }

    // 5. /tri-review 回帰: symlink された scenes/ 親ディレクトリ経由のワークスペース外書込みを全エンドポイントで 403 拒否
    const symWs = mkdtempSync(join(tmpdir(), "pxgraph-p36-symws-"));
    const extScenesDir = join(outsideDir, "ext-scenes");
    mkdirSync(extScenesDir, { recursive: true });
    const extSceneFile = join(extScenesDir, "escape.scene.px.json");
    const origExtScene = readFileSync(join(workDir, "scenes", "sanctuary-village.scene.px.json"), "utf8");
    writeFileSync(extSceneFile, origExtScene, "utf8");
    writeFileSync(join(symWs, "dummy.px.json"), readFileSync(join(workDir, "sword.px.json"), "utf8"), "utf8");
    symlinkSync(extScenesDir, join(symWs, "scenes"));
    const symServer = await startEditorServer({ file: join(symWs, "dummy.px.json"), port: 0, bundleDir: DIST });
    try {
      const rEnt = await fetch(`${symServer.url}api/scene/entity`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: "scenes/escape.scene.px.json", entityIndex: 0, x: 1, y: 1 }),
      });
      const rTile = await fetch(`${symServer.url}api/scene/tile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file: "scenes/escape.scene.px.json",
          tilemapIndex: 1,
          edits: [{ tx: 0, ty: 0, ch: "#" }],
        }),
      });
      const rLight = await fetch(`${symServer.url}api/scene/light`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: "scenes/escape.scene.px.json", lightIndex: 0, x: 1, y: 1 }),
      });
      expect(rEnt.status).toBe(403);
      expect(rTile.status).toBe(403);
      expect(rLight.status).toBe(403);
      expect(readFileSync(extSceneFile, "utf8")).toBe(origExtScene);
    } finally {
      await symServer.close();
      rmSync(symWs, { recursive: true, force: true });
    }
  });

  it("drives Ingest Studio (upload/demo/autoNormal/save/insert) and Scene Studio (tile paint & light drag) in Chromium", async () => {
    const swordFile = join(workDir, "sword.px.json");
    const sceneFile = join(workDir, "scenes", "sanctuary-village.scene.px.json");
    const origSword = readFileSync(swordFile, "utf8");
    const server = await startEditorServer({ file: swordFile, port: 0, bundleDir: DIST });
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
      await page.waitForSelector('[data-testid="tab-ingest"]');

      // --- A. Ingest Studio: 実 PNG アップロード＆デモ読込 → 3 面プレビュー → 新規保存＆開く → 現グラフへ挿入 ---
      await page.click('[data-testid="tab-ingest"]');
      await page.waitForSelector('[data-testid="ingest-dropzone"]');

      // 1. 実 PNG ファイルアップロード（Canvas2D デコード→pixelize→autoNormal）
      await page.setInputFiles('[data-testid="ingest-file-input"]', samplePngPath);
      await page.waitForSelector('[data-testid="ingest-preview-grid"]');
      await page.waitForSelector('[data-testid="ingest-result-canvas"]');
      await page.waitForSelector('[data-testid="ingest-normal-canvas"]');
      expect(await page.locator('[data-testid="ingest-name-input"]').inputValue()).toBe("upload-gem");

      // 2. デモ用 128x128 クリスタル読込 → 法線モード切替 → 暗/明スクリーンショット
      await page.click('[data-testid="ingest-load-demo"]');
      await page.waitForSelector('[data-testid="ingest-score-badge"]');
      await page.selectOption('[data-testid="ingest-normal-mode"]', "inflated");
      await page.waitForTimeout(150);

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "p36-ingest-dark.png") });
        await page.click('[data-testid="btn-theme"]');
        await page.waitForTimeout(180);
        await page.screenshot({ path: join(CAPTURE_DIR, "p36-ingest-light.png") });
        await page.click('[data-testid="btn-theme"]');
        await page.waitForTimeout(150);
      }

      // 3. 新規 *.px.json 保存（link モード: assets/my-crystal.png + my-crystal.px.json）
      await page.fill('[data-testid="ingest-name-input"]', "my-crystal");
      await page.selectOption('[data-testid="ingest-save-mode"]', "link");
      await page.click('[data-testid="ingest-save-new"]');
      await page.waitForSelector('[data-testid="ingest-save-result"]');
      expect(existsSync(join(workDir, "my-crystal.px.json"))).toBe(true);
      expect(existsSync(join(workDir, "assets", "my-crystal.png"))).toBe(true);

      // 保存されたグラフが二重ピクセル化せず、実保存 PNG から正常に非空描画できること
      const savedCrystalText = readFileSync(join(workDir, "my-crystal.px.json"), "utf8");
      expect(savedCrystalText).toContain('"inflated"');
      expect(savedCrystalText).not.toContain('"pixelize": true');
      const savedCrystalPng = decodePng(readFileSync(join(workDir, "assets", "my-crystal.png")));
      const compiledCrystal = compileGraphText(savedCrystalText, {
        loadImage: (p) => (p === "./assets/my-crystal.png" ? savedCrystalPng : { error: `unexpected image: ${p}` }),
      });
      expect(compiledCrystal.graph).not.toBeNull();
      const renderedCrystal = renderGraph(compiledCrystal.graph!);
      let opaqueCount = 0;
      const rgba0 = renderedCrystal.frames[0]!.rgba;
      for (let i = 3; i < rgba0.length; i += 4) if (rgba0[i]! > 0) opaqueCount++;
      expect(opaqueCount).toBeGreaterThan(20);

      // /tri-review 回帰: 「開く」を押す前でもトップバーのファイル一覧に新規保存ファイルが即反映されていること
      await page.click('[data-testid="file-switcher"]');
      await page.locator(".px-menu").getByRole("button", { name: "my-crystal.px.json", exact: true }).waitFor();
      await page.keyboard.press("Escape");

      // 保存したグラフをワンクリックで開く → 調整画面へ遷移
      await page.click('[data-testid="ingest-open-saved"]');
      await page.locator('[data-testid="file-switcher"]', { hasText: "my-crystal.px.json" }).waitFor();
      await page.waitForSelector('[data-testid="pixel-stage"]');

      // 4. sword.px.json へ戻して、現在のグラフへ image.load + pixel.autoNormal を挿入
      await page.click('[data-testid="file-switcher"]');
      await page.locator(".px-menu").getByRole("button", { name: "sword.px.json", exact: true }).click();
      await page.waitForTimeout(200);
      await page.click('[data-testid="tab-ingest"]');
      await page.click('[data-testid="ingest-load-demo"]');
      await page.fill('[data-testid="ingest-name-input"]', "crystal-ref");
      await page.click('[data-testid="ingest-insert-current"]');
      await page.waitForSelector('[data-testid="flow-node-out"]');
      await page.waitForTimeout(250);
      expect(existsSync(join(workDir, "assets", "crystal-ref.png"))).toBe(true);
      const swordAfterInsert = readFileSync(swordFile, "utf8");
      expect(swordAfterInsert).toContain('"image.load"');
      expect(swordAfterInsert).toContain('"./assets/crystal-ref.png"');
      expect(swordAfterInsert).toContain('"pixel.autoNormal"');
      // 挿入を元に戻す
      writeFileSync(swordFile, origSword, "utf8");

      // --- B. Scene Studio: オートタイル直接ペイント & HD-2D 点光源ドラッグ ---
      await page.click('[data-testid="tab-scene"]');
      await page.waitForSelector('[data-testid="scene-stage"]');
      await page.selectOption('[data-testid="scene-select"]', "scenes/sanctuary-village.scene.px.json");
      await page.waitForTimeout(300);

      // 1. タイル塗りモードへ切替 → sanctuary_island の (0, 0) を "#" でクリックペイント
      await page.click('[data-testid="scene-tool-tile"]');
      await page.waitForSelector('[data-testid="scene-tile-grid"]');
      await page.click('[data-testid="scene-tile-brush-#"]');

      // sanctuary_island は offset=[0, 48], tileSize=16, canvas=320x192 → セル (0,0) の中心は (8, 56) px（正規化 8/320, 56/192）
      const stageBox = await page.locator('[data-testid="scene-stage"]').boundingBox();
      expect(stageBox).not.toBeNull();
      const cellX = stageBox!.x + (8 / 320) * stageBox!.width;
      const cellY = stageBox!.y + (56 / 192) * stageBox!.height;
      await page.mouse.move(cellX, cellY);
      await page.mouse.down();
      await page.mouse.up();
      await page.waitForTimeout(350);

      const sceneAfterTile = JSON.parse(readFileSync(sceneFile, "utf8")) as {
        tilemaps: Array<{ name: string; rows: string[] }>;
      };
      const islandMap = sceneAfterTile.tilemaps.find((t) => t.name === "sanctuary_island");
      expect(islandMap?.rows[0]?.[0]).toBe("#");

      // /tri-review 回帰: タイルモードで時間帯プリセットを切り替えても対象タイルマップ選択がリセットされないこと
      const tmBeforePreset = await page.locator('[data-testid="scene-tilemap-select"]').inputValue();
      await page.click('[data-testid="scene-preset-midnight"]');
      await page.waitForTimeout(300);
      expect(await page.locator('[data-testid="scene-tilemap-select"]').inputValue()).toBe(tmBeforePreset);
      await page.click('[data-testid="scene-preset-day"]');
      await page.waitForTimeout(250);

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "p36-scene-tile-dark.png") });
      }

      // 1b. /tri-review 回帰: アニメエンティティ hero_walker のピンを単純クリックしても tween が壊れないこと
      await page.click('[data-testid="scene-tool-entity"]');
      await page.waitForSelector('[data-testid="scene-entity-pin-hero_walker"]');
      const walkerBefore = readFileSync(sceneFile, "utf8");
      await page.locator('[data-testid="scene-entity-pin-hero_walker"]').click();
      await page.waitForTimeout(200);
      expect(readFileSync(sceneFile, "utf8")).toBe(walkerBefore);

      // 2. 光源モードへ切替 → 実ポインタドラッグ + Escape キャンセル + 連続 X/Y 編集直列化確認
      await page.click('[data-testid="scene-tool-light"]');
      await page.waitForSelector('[data-testid="scene-lights-layer"]');
      const lightPinBox = await page.locator('[data-testid="scene-light-pin-campfire_light"]').boundingBox();
      expect(lightPinBox).not.toBeNull();
      const lcx = lightPinBox!.x + lightPinBox!.width / 2;
      const lcy = lightPinBox!.y + lightPinBox!.height / 2;
      await page.mouse.move(lcx, lcy);
      await page.mouse.down();
      await page.mouse.move(lcx + 24, lcy + 12, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(350);
      const sceneAfterDrag = JSON.parse(readFileSync(sceneFile, "utf8")) as {
        lighting: { lights: Array<{ id: string; x: number; y: number }> };
      };
      expect(sceneAfterDrag.lighting.lights[0]!.x).toBeGreaterThan(74);
      expect(sceneAfterDrag.lighting.lights[0]!.y).toBeGreaterThan(128);

      await page.click('[data-testid="scene-light-row-campfire_light"]');
      await page.waitForSelector('[data-testid="scene-light-inspector"]');
      const lightX = page.locator('[data-testid="scene-light-x"]');
      const lightY = page.locator('[data-testid="scene-light-y"]');

      // Escape で編集中断するとディスクへ書かれないこと
      const xBeforeEsc = sceneAfterDrag.lighting.lights[0]!.x;
      await lightX.click();
      await page.keyboard.press("ControlOrMeta+a");
      await lightX.pressSequentially("299");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      const sceneAfterEsc = JSON.parse(readFileSync(sceneFile, "utf8")) as {
        lighting: { lights: Array<{ x: number; y: number }> };
      };
      expect(sceneAfterEsc.lighting.lights[0]!.x).toBe(xBeforeEsc);

      // 連続で X=128 → すぐ Y=118 と入力しても X が巻き戻されず両方反映されること
      await lightX.click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Backspace");
      await lightX.pressSequentially("128");
      await page.keyboard.press("Enter");
      await lightY.click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Backspace");
      await lightY.pressSequentially("118");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(450);

      const sceneAfterLight = JSON.parse(readFileSync(sceneFile, "utf8")) as {
        lighting: { lights: Array<{ id: string; x: number; y: number }> };
      };
      expect(sceneAfterLight.lighting.lights[0]!.x).toBe(128);
      expect(sceneAfterLight.lighting.lights[0]!.y).toBe(118);

      if (CAPTURE_DIR) {
        await page.screenshot({ path: join(CAPTURE_DIR, "p36-scene-light-dark.png") });
        await page.click('[data-testid="btn-theme"]');
        await page.waitForTimeout(180);
        await page.screenshot({ path: join(CAPTURE_DIR, "p36-scene-light-light.png") });
        await page.click('[data-testid="btn-theme"]');
        await page.waitForTimeout(150);
      }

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
