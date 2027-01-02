// E5: 世界内フキダシ上辺とシーン天候（雨・雪）の整数ピクセル衝突跳ね返り（dialogueWeather）。
// lighting.ts (1094/1094 上限) に 1 行も足さず、RGB / LUT 両経路の applySceneWeather 直後から呼び出す。

import { hashInts } from "../graph/hash";
import type { Rgba } from "../graph/types";
import { PixelBuffer } from "../render/buffer";
import type { CompiledSceneWeather } from "./types";

/**
 * エンティティ描画順にフキダシ画面マスクを更新する。
 * `dialogue_bubble` を持つエンティティのフキダシ領域（内包テキスト含む）を 1 とし、
 * それ以外の不透明エンティティ画素が前面へ重なった場合は 0 で上書きして遮蔽を正しく反映する。
 */
export function recordDialogueBubbleMask(
  mask: Uint8Array,
  sceneW: number,
  sceneH: number,
  src: PixelBuffer,
  dx: number,
  dy: number,
  flipX: boolean,
): void {
  let hasBubblePart = false;
  const bubblePids = new Set<number>();
  if (src.partNames && src.partId) {
    for (const [pid, name] of src.partNames) {
      if (name === "dialogue_bubble") {
        hasBubblePart = true;
        bubblePids.add(pid);
      }
    }
    // フキダシ本体を持つエンティティに限り、内包テキスト画素も同フキダシ領域として一体保持
    if (hasBubblePart) {
      for (const [pid, name] of src.partNames) {
        if (name === "dialogue_text") bubblePids.add(pid);
      }
    }
  }

  const sw = src.width;
  const sh = src.height;
  for (let ly = 0; ly < sh; ly++) {
    const ty = dy + ly;
    if (ty < 0 || ty >= sceneH) continue;
    for (let lx = 0; lx < sw; lx++) {
      const tx = dx + lx;
      if (tx < 0 || tx >= sceneW) continue;
      const sx = flipX ? sw - 1 - lx : lx;
      const sIdx = ly * sw + sx;
      if (src.rgba[sIdx * 4 + 3]! === 0) continue;
      const dstIdx = ty * sceneW + tx;
      if (hasBubblePart && src.partId && bubblePids.has(src.partId[sIdx]!)) {
        mask[dstIdx] = 1;
      } else {
        // 前面の非フキダシ不透明画素で遮蔽された領域をクリア
        mask[dstIdx] = 0;
      }
    }
  }
}

/**
 * `weather.interactWithDialogue === true` 時、世界内フキダシの上辺（上が空で自身がフキダシの 1px 縁）へ
 * 雨粒の 1px 跳ね返りしぶき、または雪の積もりドットを完全決定論で整数描画する（HUD は対象外）。
 */
export function applyDialogueWeatherInteraction(
  frame: PixelBuffer,
  dialogueMask: Uint8Array | null,
  weather: CompiledSceneWeather,
  frameIndex: number,
): PixelBuffer {
  if (!dialogueMask || !weather.interactWithDialogue || weather.count <= 0) return frame;
  if (weather.mode !== "rain" && weather.mode !== "snow") return frame;

  const w = frame.width;
  const h = frame.height;
  const topEdges: Array<[number, number]> = [];
  for (let y = 1; y < h; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (dialogueMask[idx] === 1 && dialogueMask[idx - w] === 0) {
        topEdges.push([x, y]);
      }
    }
  }
  if (topEdges.length === 0) return frame;

  const out = frame.clone();
  const splashCol: Rgba =
    weather.mode === "snow"
      ? [236, 244, 255, 255]
      : weather.color ?? ([196, 230, 255, 255] as const);

  if (weather.mode === "snow") {
    for (const [ex, ey] of topEdges) {
      const py = ey - 1;
      if (dialogueMask[py * w + ex] !== 0) continue;
      const hVal = (hashInts(weather.seed, ex, ey, 19) >>> 0) / 4294967296;
      if (hVal < 0.65) {
        const p4 = (py * w + ex) * 4;
        out.rgba[p4] = splashCol[0];
        out.rgba[p4 + 1] = splashCol[1];
        out.rgba[p4 + 2] = splashCol[2];
        out.rgba[p4 + 3] = 255;
      }
    }
    return out;
  }

  // 雨: フレームごとに上辺の数箇所で 1px V 字しぶきが跳ねる（他フキダシ上には上描きしない）
  const splashCount = Math.max(1, Math.min(topEdges.length, Math.ceil(topEdges.length / 6)));
  for (let s = 0; s < splashCount; s++) {
    const pick = (hashInts(weather.seed, frameIndex, s, 37) >>> 0) % topEdges.length;
    const [ex, ey] = topEdges[pick]!;
    const pts: Array<[number, number]> = [
      [ex, ey - 1],
      [ex - 1, ey - 2],
      [ex + 1, ey - 2],
    ];
    for (const [px, py] of pts) {
      if (px < 0 || px >= w || py < 0 || py >= h) continue;
      if (dialogueMask[py * w + px] !== 0) continue;
      const p4 = (py * w + px) * 4;
      out.rgba[p4] = splashCol[0];
      out.rgba[p4 + 1] = splashCol[1];
      out.rgba[p4 + 2] = splashCol[2];
      out.rgba[p4 + 3] = 255;
    }
  }
  return out;
}
