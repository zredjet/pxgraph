// E5: 世界内タイポグラフィ＆台詞・文字芝居エンジン（純粋 TS・完全決定論・nodes 非依存）。
// ネスト・エスケープ対応の意味タグ [beatId]...[/] パーサ、声パラメータ整数字形変形、
// 1x ネイティブ 8x8 ピクセル距離誤読ガード、全文字完全監査・表面チャンネル出力を提供する。

import {
  DIALOGUE_SURFACE_STYLE_TO_MATERIAL,
  type CompiledDialogueBeat,
  type DialogueAuditData,
  type DialogueBeatSpan,
  type DialogueMisreadEvent,
  type DialogueMode,
  type DialogueSurfaceStyle,
  type DialogueVoice,
} from "../graph/dialogue-types";
import { hashInts } from "../graph/hash";
import { SHADE_MATERIAL_TO_ID } from "../graph/surface-types";
import type { Rgba } from "../graph/types";
import { PixelBuffer, pickRampTone } from "./buffer";
import {
  buildFontMaskBank,
  deformGlyphMask1x,
  deformGlyphWithMisreadGuard,
  glyphToMask8x8,
  type FontMaskBank,
  type GlyphLookupFn,
  type RawBitmapGlyph,
} from "./dialogueGuard";

export {
  buildFontMaskBank,
  deformGlyphMask1x,
  deformGlyphWithMisreadGuard,
  glyphToMask8x8,
  type FontMaskBank,
  type GlyphLookupFn,
  type RawBitmapGlyph,
};

/** `draw.text` / `jpFont.ts` を 0 バイト不変に保ったまま `draw.dialogue` 専用に追加する補助記号グリフ。 */
export const DIALOGUE_EXTRA_GLYPHS: Readonly<Record<string, RawBitmapGlyph>> = {
  "…": { rows: [".......", ".......", ".......", ".......", ".......", "#..#..#", "......."], w: 7, h: 7 },
  "〜": { rows: [".......", ".......", ".##....", "#..#..#", "....##.", ".......", "......."], w: 7, h: 7 },
  "—": { rows: [".......", ".......", ".......", "#######", ".......", ".......", "......."], w: 7, h: 7 },
  "『": { rows: ["#####..", "#......", "#..##..", "#..#...", "#..#...", ".......", "......."], w: 7, h: 7 },
  "』": { rows: [".......", ".......", "...#..#", "...#..#", "..##..#", "......#", "..#####"], w: 7, h: 7 },
};

export interface ParsedDialogueChar {
  readonly char: string;
  readonly beatId: string;
  readonly voice: DialogueVoice;
  readonly force: number;
  readonly tremble: number;
  readonly appearFrame: number;
  readonly eyeEmotion?: string;
  readonly actorPart?: string;
}

export interface ParsedDialogueTimeline {
  readonly plainText: string;
  readonly chars: readonly ParsedDialogueChar[];
  readonly beatSpans: readonly DialogueBeatSpan[];
}

const VALID_BEAT_ID_RE = /^[a-zA-Z0-9_-]+$/;

/** `[beatId]...[/]` 意味タグを決定論パース（ネストスタック＆ `\[` / `\]` エスケープ対応）。 */
export function parseDialogueBeatTimeline(
  rawText: string,
  beats: readonly CompiledDialogueBeat[],
  defaultVoice: DialogueVoice,
  defaultForce: number,
  defaultTremble: number,
  totalFrames: number,
  breath: number,
): ParsedDialogueTimeline {
  const beatById = new Map<string, CompiledDialogueBeat>();
  for (const b of beats) beatById.set(b.id, b);

  interface RawSeg {
    beatId: string;
    text: string;
  }
  const segs: RawSeg[] = [];
  const stack: string[] = ["default"];
  let buf = "";

  const flush = () => {
    if (buf.length > 0) {
      segs.push({ beatId: stack[stack.length - 1]!, text: buf });
      buf = "";
    }
  };

  let idx = 0;
  while (idx < rawText.length) {
    const ch = rawText[idx]!;
    if (ch === "\\" && idx + 1 < rawText.length && (rawText[idx + 1] === "[" || rawText[idx + 1] === "]")) {
      buf += rawText[idx + 1]!;
      idx += 2;
      continue;
    }
    if (ch === "[") {
      const close = rawText.indexOf("]", idx + 1);
      if (close > idx + 1) {
        const token = rawText.slice(idx + 1, close);
        if (token === "/") {
          flush();
          if (stack.length > 1) stack.pop();
          idx = close + 1;
          continue;
        }
        if (VALID_BEAT_ID_RE.test(token)) {
          flush();
          stack.push(token);
          idx = close + 1;
          continue;
        }
      }
    }
    buf += ch;
    idx++;
  }
  flush();

  const chars: ParsedDialogueChar[] = [];
  const beatSpans: DialogueBeatSpan[] = [];
  let plainText = "";
  let autoCursorFrame = 0;

  for (const seg of segs) {
    const segChars = Array.from(seg.text);
    if (segChars.length === 0) continue;
    const bDef = beatById.get(seg.beatId);
    const voice = bDef?.voice ?? defaultVoice;
    const force = bDef?.force ?? defaultForce;
    const tremble = bDef?.tremble ?? defaultTremble;
    const startFrame = bDef ? bDef.startFrame : autoCursorFrame;
    const dur = bDef ? bDef.durationFrames : Math.max(1, Math.min(totalFrames, Math.ceil(segChars.length * (0.5 + breath * 0.5))));
    const startChar = chars.length;

    for (let ci = 0; ci < segChars.length; ci++) {
      const ch = segChars[ci]!;
      const frac = segChars.length <= 1 ? 0 : ci / (segChars.length - 1);
      const appearFrame = startFrame + Math.floor(frac * Math.max(0, dur - 1));
      chars.push({
        char: ch,
        beatId: seg.beatId,
        voice,
        force,
        tremble,
        appearFrame,
        ...(bDef?.eyeEmotion ? { eyeEmotion: bDef.eyeEmotion } : {}),
        ...(bDef?.actorPart ? { actorPart: bDef.actorPart } : {}),
      });
    }
    plainText += seg.text;
    const endFrame = startFrame + dur + (bDef?.pauseFrames ?? 0);
    autoCursorFrame = Math.max(autoCursorFrame, endFrame);
    beatSpans.push({
      beatId: seg.beatId,
      text: seg.text,
      startChar,
      endChar: chars.length,
      startFrame,
      endFrame,
      voice,
      ...(bDef?.eyeEmotion ? { eyeEmotion: bDef.eyeEmotion } : {}),
      ...(bDef?.actorPart ? { actorPart: bDef.actorPart } : {}),
    });
  }

  return { plainText, chars, beatSpans };
}

function srgbToLinear(c8: number): number {
  const v = c8 / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function relativeContrastRatio(fg: Rgba, bg: Rgba): number {
  const l1 = 0.2126 * srgbToLinear(fg[0]) + 0.7152 * srgbToLinear(fg[1]) + 0.0722 * srgbToLinear(fg[2]);
  const l2 = 0.2126 * srgbToLinear(bg[0]) + 0.7152 * srgbToLinear(bg[1]) + 0.0722 * srgbToLinear(bg[2]);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

export interface RenderDialogueInput {
  nodeId: string;
  width: number;
  height: number;
  frameIndex: number;
  totalFrames: number;
  rawText: string;
  font: "3x5" | "5x7" | "8x8" | "jp7";
  mode: DialogueMode;
  voice: DialogueVoice;
  force: number;
  tremble: number;
  breath: number;
  reveal: number;
  scale: number;
  x: number;
  y: number;
  align: "left" | "center" | "right";
  letterSpacing: number;
  lineHeight: number;
  surfaceStyle: DialogueSurfaceStyle;
  color: Rgba;
  rampId: number;
  rampColors: readonly Rgba[] | null;
  bubbleColor: Rgba;
  outlineColor: Rgba | null;
  emissive: number;
  speakerPos: readonly [number, number] | null;
  avoidPos: readonly [number, number] | null;
  avoidSize: readonly [number, number] | null;
  accessibilityPlain: boolean;
  misreadGuard: boolean;
  maxDeformPerScreen?: number;
  beats: readonly CompiledDialogueBeat[];
  partIdBubble: number;
  partIdText: number;
  recordSurface: boolean;
  allFontChars: readonly string[];
  lookupGlyph: GlyphLookupFn;
}

/** `draw.dialogue` の完全決定論レンダリング＆全文字監査データ生成。 */
export function renderDialogueBuffer(input: RenderDialogueInput): { buffer: PixelBuffer; audit: DialogueAuditData } {
  const out = new PixelBuffer(input.width, input.height);
  if (input.recordSurface) {
    out.ensureSurfaceChannels();
    out.partNames!.set(input.partIdBubble, "dialogue_bubble");
    out.partNames!.set(input.partIdText, "dialogue_text");
  }
  const matId = SHADE_MATERIAL_TO_ID[DIALOGUE_SURFACE_STYLE_TO_MATERIAL[input.surfaceStyle]];
  const stoneHeightBonus = input.surfaceStyle === "stone" ? 28 : 0;

  const tl = parseDialogueBeatTimeline(
    input.rawText,
    input.beats,
    input.voice,
    input.force,
    input.tremble,
    input.totalFrames,
    input.breath,
  );
  const bank = buildFontMaskBank(input.font, input.allFontChars, input.lookupGlyph);

  // 全文字に対して欠損グリフ・誤読ガード監査＆変形予算上限 (maxDeformPerScreen) を一貫評価
  const missingSet = new Set<string>();
  const misreadEvents: DialogueMisreadEvent[] = [];
  const preparedMasks: Array<{ glyph: RawBitmapGlyph; mask: Uint8Array; effectiveForce: number }> = [];
  let deformedCount = 0;
  let globalScanIdx = 0;
  for (let i = 0; i < tl.chars.length; i++) {
    const pc = tl.chars[i]!;
    if (pc.char === "\n") {
      preparedMasks.push({ glyph: { rows: [], w: 0, h: 0 }, mask: new Uint8Array(64), effectiveForce: 0 });
      continue;
    }
    const looked = input.lookupGlyph(pc.char);
    if (looked.missing) missingSet.add(pc.char);
    const wantsDeform = !input.accessibilityPlain && pc.voice !== "neutral" && pc.force > 0.05;
    const withinBudget = input.maxDeformPerScreen === undefined || deformedCount < input.maxDeformPerScreen;
    const effForce = wantsDeform && withinBudget ? pc.force : 0;
    if (effForce > 0.05) deformedCount++;
    const { mask, misreadEvent } = deformGlyphWithMisreadGuard(
      looked.glyph,
      pc.char,
      input.font,
      pc.voice,
      effForce,
      globalScanIdx,
      input.misreadGuard,
      input.accessibilityPlain,
      bank,
    );
    if (misreadEvent) misreadEvents.push(misreadEvent);
    preparedMasks.push({ glyph: looked.glyph, mask, effectiveForce: effForce });
    globalScanIdx++;
  }

  // 単調な可視判定: beats ありなら appearFrame と reveal の両方、なしなら reveal のみで制御
  const hasBeats = input.beats.length > 0;
  const clampedReveal = Math.max(0, Math.min(1, input.reveal));
  const maxRevealChars = Math.round(tl.chars.length * clampedReveal);

  // 全文レイアウト（フキダシ幅をタイプライター途中でガタつかせない）と可視文字フラグを同時構築
  interface LayoutChar {
    readonly pc: ParsedDialogueChar;
    readonly charIndex: number;
    readonly visible: boolean;
  }
  const fullLines: LayoutChar[][] = [[]];
  let visibleCharCount = 0;
  let activeHasShout = false;
  for (let i = 0; i < tl.chars.length; i++) {
    const pc = tl.chars[i]!;
    if (pc.char === "\n") {
      fullLines.push([]);
      continue;
    }
    const visible = hasBeats
      ? input.frameIndex >= pc.appearFrame && (clampedReveal >= 0.999 || i < maxRevealChars)
      : i < maxRevealChars;
    if (visible) {
      visibleCharCount++;
      if (pc.voice === "shout") activeHasShout = true;
    }
    fullLines[fullLines.length - 1]!.push({ pc, charIndex: i, visible });
  }

  const sampleH = input.lookupGlyph("A").glyph.h;
  const stepY = (sampleH + input.lineHeight) * input.scale;

  const fullLineWidths = fullLines.map((ln) => {
    if (ln.length === 0) return 0;
    let totalW = 0;
    for (let i = 0; i < ln.length; i++) {
      const prep = preparedMasks[ln[i]!.charIndex]!;
      totalW += prep.glyph.w * input.scale;
      if (i + 1 < ln.length) {
        const extraSp = ln[i]!.pc.voice === "dying" && !input.accessibilityPlain ? 1 : 0;
        totalW += (input.letterSpacing + extraSp) * input.scale;
      }
    }
    return totalW;
  });
  const blockW = Math.max(0, ...fullLineWidths);
  const blockH = Math.max(sampleH * input.scale, fullLines.length * stepY - input.lineHeight * input.scale);

  // avoidPos/avoidSize（整数化・上下＋左右フォールバック）で顔・武器回避
  let baseX = Math.round(input.x);
  let baseY = Math.round(input.y);
  const padX = input.mode === "bubble" ? 4 : input.mode === "inscribed" ? 3 : 0;
  const padY = input.mode === "bubble" ? 3 : input.mode === "inscribed" ? 2 : 0;
  let boxX =
    input.align === "center"
      ? baseX - Math.floor(blockW / 2) - padX
      : input.align === "right"
        ? baseX - blockW - padX
        : baseX - padX;
  let boxY = baseY - padY;
  const boxW = blockW + padX * 2;
  const boxH = blockH + padY * 2;

  if (input.avoidPos && input.avoidSize && input.avoidSize[0] > 0 && input.avoidSize[1] > 0) {
    const ax = Math.round(input.avoidPos[0]);
    const ay = Math.round(input.avoidPos[1]);
    const aw = Math.round(input.avoidSize[0]);
    const ah = Math.round(input.avoidSize[1]);
    const overlaps = boxX < ax + aw && boxX + boxW > ax && boxY < ay + ah && boxY + boxH > ay;
    if (overlaps) {
      const aboveY = ay - boxH - 2;
      const belowY = ay + ah + 2;
      const leftX = ax - boxW - 2;
      const rightX = ax + aw + 2;
      if (aboveY >= 1 && aboveY + boxH <= input.height) {
        baseY += aboveY - boxY;
        boxY = aboveY;
      } else if (belowY >= 0 && belowY + boxH <= input.height) {
        baseY += belowY - boxY;
        boxY = belowY;
      } else if (leftX >= 1 && leftX + boxW <= input.width) {
        baseX += leftX - boxX;
        boxX = leftX;
      } else if (rightX >= 0 && rightX + boxW <= input.width) {
        baseX += rightX - boxX;
        boxX = rightX;
      }
    }
  }

  // 1. フキダシ / 刻印プレート背景描画（フキダシは rampId=0 固定で文字ランプと分離）
  let bubbleBounds: readonly [number, number, number, number] | undefined;
  const shoutBubble = input.mode === "bubble" && !input.accessibilityPlain && (input.voice === "shout" || activeHasShout);
  if ((input.mode === "bubble" || input.mode === "inscribed") && visibleCharCount > 0 && blockW > 0) {
    bubbleBounds = [boxX, boxY, boxW, boxH];
    const x0 = Math.max(0, boxX);
    const y0 = Math.max(0, boxY);
    const x1 = Math.min(input.width - 1, boxX + boxW - 1);
    const y1 = Math.min(input.height - 1, boxY + boxH - 1);
    if (x0 <= x1 && y0 <= y1) {
      const stampBubblePx = (px: number, py: number, col: Rgba, hv: number) => {
        if (px < 0 || px >= input.width || py < 0 || py >= input.height) return;
        out.setPixel(px, py, col, 0, hv, 1, false);
        const idx = py * input.width + px;
        if (out.partId) out.partId[idx] = input.partIdBubble;
        if (out.materialId) out.materialId[idx] = matId;
      };

      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const isCorner = (px === boxX || px === boxX + boxW - 1) && (py === boxY || py === boxY + boxH - 1);
          if (isCorner && input.voice !== "mechanical") continue;
          const onLeft = px === boxX;
          const onRight = px === boxX + boxW - 1;
          const onTop = py === boxY;
          const onBottom = py === boxY + boxH - 1;
          const isBorder = onLeft || onRight || onTop || onBottom;
          const col = isBorder && input.outlineColor ? input.outlineColor : input.bubbleColor;
          const hv = (isBorder ? 140 : 120) + stoneHeightBonus;
          stampBubblePx(px, py, col, hv);

          // 怒声フキダシの外周 1px トゲを各辺の外向き法線方向へ張り出す
          if (shoutBubble && isBorder && !isCorner && ((px + py) & 3) === 0) {
            if (onTop) stampBubblePx(px, py - 1, col, hv);
            else if (onBottom) stampBubblePx(px, py + 1, col, hv);
            else if (onLeft) stampBubblePx(px - 1, py, col, hv);
            else if (onRight) stampBubblePx(px + 1, py, col, hv);
          }
        }
      }

      // 話者位置へ向かう 3px 尻尾
      if (input.mode === "bubble" && input.speakerPos) {
        const [sx, sy] = input.speakerPos;
        const innerLo = Math.min(x1, x0 + 2);
        const innerHi = Math.max(innerLo, x1 - 2);
        const tailX = Math.max(innerLo, Math.min(innerHi, Math.round(sx)));
        const dirY = sy >= boxY + boxH ? 1 : -1;
        const tailY0 = dirY > 0 ? y1 + 1 : y0 - 1;
        for (let step = 0; step < 3; step++) {
          const ty = tailY0 + dirY * step;
          const halfW = 1 - Math.floor(step / 2);
          for (let dx = -halfW; dx <= halfW; dx++) {
            const tx = tailX + dx;
            const isEdge = step === 2 || Math.abs(dx) === halfW;
            const col = isEdge && input.outlineColor ? input.outlineColor : input.bubbleColor;
            stampBubblePx(tx, ty, col, 130 + stoneHeightBonus);
          }
        }
      }
    }
  }

  // 2. 文字グリフ描画（安定行幅ベース＋可視文字のみ描画）
  const textMask = new Uint8Array(input.width * input.height);
  const textTone = new Float32Array(input.width * input.height);
  let globalCharIdx = 0;

  for (let li = 0; li < fullLines.length; li++) {
    const ln = fullLines[li]!;
    const lw = fullLineWidths[li]!;
    let cursorX =
      input.align === "center"
        ? baseX - Math.floor(lw / 2)
        : input.align === "right"
          ? baseX - lw
          : baseX;
    const lineY = baseY + li * stepY;

    for (let ci = 0; ci < ln.length; ci++) {
      const { pc, charIndex, visible } = ln[ci]!;
      const prep = preparedMasks[charIndex]!;
      if (visible) {
        const jx =
          !input.accessibilityPlain && pc.tremble > 0.05
            ? ((hashInts(input.frameIndex, globalCharIdx, 13) % 3) - 1) * (pc.tremble >= 0.5 ? 1 : 0)
            : 0;
        const jy =
          !input.accessibilityPlain && (pc.voice === "shout" || input.mode === "damage")
            ? Math.round(Math.sin((input.frameIndex + globalCharIdx) * 1.3) * (prep.effectiveForce >= 0.5 ? 1 : 0))
            : 0;

        const drawW = Math.min(8, prep.glyph.w + (pc.voice === "shout" && prep.effectiveForce > 0.05 ? 1 : 0));
        for (let ry = 0; ry < prep.glyph.h; ry++) {
          const vTone = prep.glyph.h <= 1 ? 1 : 1 - ry / (prep.glyph.h - 1);
          const rowTrembleX =
            !input.accessibilityPlain && pc.voice === "tremble" && pc.tremble >= 0.35
              ? ((hashInts(input.frameIndex, ry, globalCharIdx, 29) & 1) === 0 ? 0 : 1)
              : 0;
          for (let rx = 0; rx < drawW; rx++) {
            if (prep.mask[ry * 8 + rx] !== 1) continue;
            for (let sy = 0; sy < input.scale; sy++) {
              for (let sx = 0; sx < input.scale; sx++) {
                const px = cursorX + jx + rowTrembleX + rx * input.scale + sx;
                const py = lineY + jy + ry * input.scale + sy;
                if (px < 0 || px >= input.width || py < 0 || py >= input.height) continue;
                const idx = py * input.width + px;
                textMask[idx] = 1;
                textTone[idx] = vTone;
              }
            }
          }
        }
      }

      const extraSp = pc.voice === "dying" && !input.accessibilityPlain ? 1 : 0;
      cursorX += (prep.glyph.w + input.letterSpacing + extraSp) * input.scale;
      globalCharIdx++;
    }
  }

  // 文字縁取り（onomatopoeia / damage / outlineColor 指定時）
  if (input.outlineColor && input.mode !== "bubble" && input.mode !== "inscribed") {
    for (let y = 0; y < input.height; y++) {
      for (let x = 0; x < input.width; x++) {
        const idx = y * input.width + x;
        if (textMask[idx] === 1) continue;
        const touches =
          (x > 0 && textMask[idx - 1] === 1) ||
          (x + 1 < input.width && textMask[idx + 1] === 1) ||
          (y > 0 && textMask[idx - input.width] === 1) ||
          (y + 1 < input.height && textMask[idx + input.width] === 1);
        if (touches) {
          out.setPixel(x, y, input.outlineColor, input.rampId, 150 + stoneHeightBonus, 2, false);
          if (out.partId) out.partId[idx] = input.partIdText;
          if (out.materialId) out.materialId[idx] = matId;
          if (out.rampStep && input.rampId > 0) out.rampStep[idx] = 1;
        }
      }
    }
  }

  // 文字本体 + 表面チャンネル + 自発光
  for (let y = 0; y < input.height; y++) {
    for (let x = 0; x < input.width; x++) {
      const idx = y * input.width + x;
      if (textMask[idx] !== 1) continue;
      const tone = textTone[idx]!;
      let col = input.color;
      let step = 0;
      if (input.rampColors && input.rampColors.length > 0) {
        const tVal = 0.25 + tone * 0.75;
        col = pickRampTone(input.rampColors, tVal);
        step = Math.min(input.rampColors.length, Math.max(1, Math.round(tVal * (input.rampColors.length - 1)) + 1));
      }
      const hv = Math.min(255, Math.round(185 + tone * 50) + stoneHeightBonus);
      out.setPixel(x, y, col, input.rampId, hv, 3, false);
      if (out.partId) out.partId[idx] = input.partIdText;
      if (out.materialId) out.materialId[idx] = matId;
      if (out.rampStep && step > 0) out.rampStep[idx] = step;
      if (input.emissive > 0) {
        out.emissiveMap[idx] = Math.max(out.emissiveMap[idx]!, Math.round(255 * Math.min(1, input.emissive)));
      }
    }
  }

  const fgSample = input.rampColors && input.rampColors.length > 0 ? input.rampColors[input.rampColors.length - 1]! : input.color;
  const bgSample = input.mode === "bubble" || input.mode === "inscribed" ? input.bubbleColor : ([24, 20, 37, 255] as const);

  return {
    buffer: out,
    audit: {
      nodeId: input.nodeId,
      mode: input.mode,
      font: input.font,
      voice: input.voice,
      plainText: tl.plainText,
      missingGlyphs: [...missingSet],
      misreadEvents,
      beatSpans: tl.beatSpans,
      contrastRatio: relativeContrastRatio(fgSample, bgSample),
      ...(bubbleBounds ? { bubbleBounds } : {}),
      accessibilityPlain: input.accessibilityPlain,
    },
  };
}
