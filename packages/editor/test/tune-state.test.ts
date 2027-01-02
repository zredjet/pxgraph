import { compileGraphText, PixelBuffer, renderGraph } from "@pxgraph/core";
import { describe, expect, it } from "vitest";
import {
  bresenhamLine,
  buildFloodFillEditOp,
  buildGizmoEditOp,
  computeFloodFillEdits,
  computePlaybackDelayMs,
  createIdleStrokeBuffer,
  createInitialTuneState,
  extendStrokeBuffer,
  finalizeStrokeEditOp,
  reduceTuneState,
  replayTuneActions,
  resolvePenColor,
  type TuneAction,
} from "../src/model/tune-state";

const BASE_GRAPH = JSON.stringify(
  {
    version: 1,
    canvas: { size: [8, 8], anchor: [4, 7] },
    palette: { ink: "#112233" },
    rig: {
      root: { offset: [4, 6] },
      hand: { parent: "root", offset: [2, -2], ik: { target: [6, 3], len1: 3, len2: 3 } },
    },
    sockets: {
      weapon: { bone: "hand", offset: [1, 0] },
    },
    hitboxes: {
      body: { kind: "hurtbox", rect: [2, 2, 4, 4] },
    },
    nodes: {
      bg: { type: "draw.rect", x: 0, y: 0, w: 8, h: 8, color: "@ink" },
      out: { type: "output.sheet", in: "bg" },
    },
  },
  null,
  2,
);

describe("tune-state pure model", () => {
  it("各キーボードショートカットが個別の中間状態を確実に遷移させ、100 ステップ決定リプレイも一致する", () => {
    // 各ショートカットを 1 回ずつ適用して中間状態の変化を明示検証（無効化変異を確実に検出）
    let s = createInitialTuneState();
    s = reduceTuneState(s, { type: "handleShortcutKey", key: "p", hasMultipleFrames: true });
    expect(s.tool).toBe("pen");
    s = reduceTuneState(s, { type: "handleShortcutKey", key: "f", hasMultipleFrames: true });
    expect(s.tool).toBe("bucket");
    s = reduceTuneState(s, { type: "handleShortcutKey", key: "e", hasMultipleFrames: true });
    expect(s.tool).toBe("eraser");
    s = reduceTuneState(s, { type: "handleShortcutKey", key: "i", hasMultipleFrames: true });
    expect(s.tool).toBe("eyedropper");
    s = reduceTuneState(s, { type: "handleShortcutKey", key: "v", hasMultipleFrames: true });
    expect(s.tool).toBe("inspect");
    s = reduceTuneState(s, { type: "handleShortcutKey", key: "m", hasMultipleFrames: true });
    expect(s.mirrorX).toBe(true);
    s = reduceTuneState(s, { type: "handleShortcutKey", key: "l", hasMultipleFrames: true });
    expect(s.light2d).toBe(true);
    s = reduceTuneState(s, { type: "handleShortcutKey", key: "k", hasMultipleFrames: true });
    expect(s.showGizmos).toBe(true);
    s = reduceTuneState(s, { type: "handleShortcutKey", key: "g", hasMultipleFrames: true });
    expect(s.showGrid).toBe(false);
    s = reduceTuneState(s, { type: "handleShortcutKey", key: " ", hasMultipleFrames: true });
    expect(s.playing).toBe(true);
    // 単一フレームでは Space で再生状態が変わらない
    const singleFrame = reduceTuneState(createInitialTuneState(), { type: "handleShortcutKey", key: " ", hasMultipleFrames: false });
    expect(singleFrame.playing).toBe(false);

    // 奇数回のトグルを含む 100 ステップ決定性リプレイ
    const actions: TuneAction[] = [];
    const keys = ["p", "m", "l", "k", "g", "f", "e", "i", "v", " "];
    for (let i = 0; i < 70; i++) {
      actions.push({ type: "handleShortcutKey", key: keys[i % keys.length]!, hasMultipleFrames: true });
    }
    actions.push(
      { type: "handleShortcutKey", key: "m", hasMultipleFrames: true },
      { type: "handleShortcutKey", key: "l", hasMultipleFrames: true },
      { type: "handleShortcutKey", key: "k", hasMultipleFrames: true },
      { type: "handleShortcutKey", key: "g", hasMultipleFrames: true },
      { type: "handleShortcutKey", key: "p", hasMultipleFrames: true },
      { type: "toggleSilhouette" },
      { type: "toggleNormal" },
      { type: "toggleAnchor" },
      { type: "toggleOnion" },
      { type: "toggleCritiqueOverlay" },
      { type: "toggleDir4Strip" },
      { type: "setLightPos", pos: [1.5, -0.4] },
      { type: "setDiffMode", mode: "highlight" },
      { type: "syncCanvasTile", tile: true },
      { type: "toggleTile3x3" },
      { type: "syncCanvasTile", tile: true },
      { type: "setZoomMode", zoom: 12 },
      { type: "setSpeed", speed: 2 },
      { type: "setAbEnabled", enabled: true, label: "固定 A (原画)" },
      { type: "setAbSwipe", swipe: 140 },
      { type: "setAbSnapshotLabel", label: "固定 A (SNES)" },
      { type: "setDopesheetSel", sel: { trackLabel: "vars.bob", frameIdx: 2 } },
      { type: "setPenColor", token: "@ink", hex: "#112233" },
      { type: "setPlaying", playing: false },
      { type: "toggleAnchor" },
      { type: "toggleAnchor" },
      { type: "toggleOnion" },
      { type: "toggleOnion" },
      { type: "setZoomMode", zoom: 8 },
      { type: "setSpeed", speed: 1.5 },
    );
    expect(actions.length).toBe(100);

    const run1 = replayTuneActions(createInitialTuneState(), actions);
    const run2 = replayTuneActions(createInitialTuneState(), actions);
    expect(run1).toEqual(run2);
    // 奇数回トグルの最終状態を検証（ショートカットが機能している証拠）
    expect(run1.mirrorX).toBe(false); // 7 + 1 = 8
    expect(run1.showGrid).toBe(true); // true -> 8回反転 -> true
    expect(run1.tool).toBe("pen");
    expect(run1.showSilhouette).toBe(true);
    expect(run1.showNormal).toBe(true);
    expect(run1.lightPos).toEqual([1, 0]);
    expect(run1.showTile3x3).toBe(false);
    expect(run1.lastAutoTile).toBe(true);
    expect(run1.abSwipe).toBe(100);

    const afterTileFlip = reduceTuneState(run1, { type: "syncCanvasTile", tile: false });
    expect(afterTileFlip.showTile3x3).toBe(false);
    expect(afterTileFlip.lastAutoTile).toBe(false);
  });

  it("resolvePenColor は存在するパレットへ追従し、欠落トークンは安全なリテラル hex へフォールバックする", () => {
    const s = reduceTuneState(createInitialTuneState(), {
      type: "setPenColor",
      token: "@ink",
      hex: "#112233",
    });
    expect(resolvePenColor(s, [{ token: "@ink", hex: "#445566", label: "@ink" }])).toEqual({
      token: "@ink",
      hex: "#445566",
    });
    // 別ファイル切替等で @ink が消えたときは、未定義トークンを書き込まないようリテラル hex を返す
    expect(resolvePenColor(s, [])).toEqual({ token: "#112233", hex: "#112233" });

    const lit = reduceTuneState(s, { type: "setPenColor", token: "#abcdef", hex: "#abcdef" });
    expect(resolvePenColor(lit, [{ token: "@ink", hex: "#000000", label: "@ink" }])).toEqual({
      token: "#abcdef",
      hex: "#abcdef",
    });
  });

  it("computePlaybackDelayMs は frameDurations・倍率・16ms 下限を守る", () => {
    expect(computePlaybackDelayMs(8, undefined, 0, 1)).toBe(125);
    expect(computePlaybackDelayMs(8, [250, 50], 0, 2)).toBe(125);
    expect(computePlaybackDelayMs(60, [20], 0, 4)).toBe(16);
    expect(computePlaybackDelayMs(10, undefined, 0, 0)).toBe(2000);
  });

  it("ストローク補間＋対称描画＋CST ラウンドトリップで最終点まで取りこぼさず反映する", () => {
    expect(bresenhamLine(1, 1, 3, 2)).toEqual([
      [1, 1],
      [2, 1],
      [3, 2],
    ]);

    const stroke = createIdleStrokeBuffer();
    stroke.active = true;
    stroke.mode = "pen";
    const pen = { token: "#ff0000", hex: "#ff0000" };

    const r1 = extendStrokeBuffer(stroke, [1, 1], 8, 8, true, pen);
    expect(r1.changed).toBe(true);
    const r2 = extendStrokeBuffer(stroke, [2, 3], 8, 8, true, pen);
    expect(r2.changed).toBe(true);

    const op = finalizeStrokeEditOp(stroke, 0);
    expect(op).not.toBeNull();
    expect(stroke.active).toBe(false);
    expect(stroke.map.size).toBe(0);

    const nextText = op!.apply(BASE_GRAPH);
    const compiled = compileGraphText(nextText);
    expect(compiled.graph).toBeDefined();
    const frame = renderGraph(compiled.graph!).frames[0]!;
    for (const [x, y] of [
      [1, 1],
      [2, 3],
      [6, 1],
      [5, 3],
    ] as const) {
      const o = (y * 8 + x) * 4;
      expect([frame.rgba[o], frame.rgba[o + 1], frame.rgba[o + 2], frame.rgba[o + 3]]).toEqual([255, 0, 0, 255]);
    }
  });

  it("computeFloodFillEdits は左右非対称バッファの mirrorX 塗りつぶしを独立色領域で処理する", () => {
    const buf = new PixelBuffer(6, 2);
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 6; x++) {
        const o = (y * 6 + x) * 4;
        const c = x < 3 ? [255, 0, 0, 255] : [0, 0, 255, 255];
        buf.rgba[o] = c[0]!;
        buf.rgba[o + 1] = c[1]!;
        buf.rgba[o + 2] = c[2]!;
        buf.rgba[o + 3] = c[3]!;
      }
    }
    const edits = computeFloodFillEdits(buf, 0, 0, true, "#00ff00");
    expect(edits.length).toBe(12);

    const op = buildFloodFillEditOp(buf, 0, 0, false, "#00ff00", 0);
    expect(op?.label).toBe("塗りつぶし（6 px）");
  });

  it("buildGizmoEditOp は 5 種別すべて初期値と異なる座標へ CST 書き戻しでき再コンパイルできる", () => {
    const anchorOp = buildGizmoEditOp({ kind: "anchor", name: "anchor", x: 3, y: 6 })!;
    expect(anchorOp.mergeKey).toBe("gizmo:anchor");
    expect(JSON.parse(anchorOp.apply(BASE_GRAPH)).canvas.anchor).toEqual([3, 6]);

    const boneOp = buildGizmoEditOp({ kind: "bone", name: "hand", x: 7, y: 5, parentX: 4, parentY: 6 })!;
    expect(boneOp.mergeKey).toBe("gizmo:bone:hand");
    expect(JSON.parse(boneOp.apply(BASE_GRAPH)).rig.hand.offset).toEqual([3, -1]);

    const ikOp = buildGizmoEditOp({ kind: "ik", name: "hand", x: 5, y: 2 })!;
    expect(ikOp.mergeKey).toBe("gizmo:ik:hand");
    expect(JSON.parse(ikOp.apply(BASE_GRAPH)).rig.hand.ik.target).toEqual([5, 2]);

    // 初期値 [1, 0] とは異なる相対差分 [3, 2] へ移動して実際に書き換わったことを検証する（bone 付きソケットは offset を更新）
    const socketOp = buildGizmoEditOp({ kind: "socket", name: "weapon", x: 9, y: 6, parentX: 6, parentY: 4 })!;
    expect(socketOp.mergeKey).toBe("gizmo:socket:weapon");
    const afterSocket = socketOp.apply(BASE_GRAPH);
    expect(JSON.parse(afterSocket).sockets.weapon.offset).toEqual([3, 2]);
    expect(compileGraphText(afterSocket).graph).toBeDefined();

    const hbOp = buildGizmoEditOp({ kind: "hitbox", name: "body", x: 1, y: 3, origRect: [2, 2, 4, 4] })!;
    expect(hbOp.mergeKey).toBe("gizmo:hitbox:body");
    expect(JSON.parse(hbOp.apply(BASE_GRAPH)).hitboxes.body.rect).toEqual([1, 3, 4, 4]);
  });
});
