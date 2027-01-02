// E5: 世界内タイポグラフィ＆台詞・文字芝居エンジンの共有リーフ型。
// graph / nodes / render / scene から循環依存ゼロで参照できる。

import type { ShadeMaterial } from "./surface-types";
import type { Rgba } from "./types";

export const DIALOGUE_MODES = ["bubble", "inscribed", "onomatopoeia", "damage"] as const;
export type DialogueMode = (typeof DIALOGUE_MODES)[number];

export const DIALOGUE_VOICES = [
  "neutral",
  "shout",
  "tremble",
  "whisper",
  "dying",
  "mechanical",
  "oracle",
] as const;
export type DialogueVoice = (typeof DIALOGUE_VOICES)[number];

/** `SHADE_MATERIALS` (8 値) を変えずに `stone` 等を安全にマッピングする dialogue 専用表面スタイル。 */
export const DIALOGUE_SURFACE_STYLES = ["matte", "stone", "metal", "cloth", "gem", "velvet"] as const;
export type DialogueSurfaceStyle = (typeof DIALOGUE_SURFACE_STYLES)[number];

export const DIALOGUE_SURFACE_STYLE_TO_MATERIAL: Readonly<Record<DialogueSurfaceStyle, ShadeMaterial>> = {
  matte: "matte",
  stone: "matte",
  metal: "metal",
  cloth: "cloth",
  gem: "gem",
  velvet: "velvet",
};

export interface CompiledDialogueBeat {
  readonly id: string;
  readonly startFrame: number;
  readonly durationFrames: number;
  readonly voice?: DialogueVoice;
  readonly force?: number;
  readonly tremble?: number;
  readonly pauseFrames: number;
  readonly eyeEmotion?: string;
  readonly actorPart?: string;
}

export interface CompiledTypographyStyle {
  readonly defaultFont?: "3x5" | "5x7" | "8x8" | "jp7";
  readonly bubbleSurfaceStyle?: DialogueSurfaceStyle;
  readonly bubbleColor?: Rgba;
  readonly bubbleOutline?: Rgba;
  readonly misreadGuard?: boolean;
  readonly maxDeformPerScreen?: number;
}

export interface DialogueMisreadEvent {
  readonly char: string;
  readonly confusedWith: string;
  readonly originalDist: number;
  readonly deformedDist: number;
  readonly steppedBackTo: number;
}

export interface DialogueBeatSpan {
  readonly beatId: string;
  readonly text: string;
  readonly startChar: number;
  readonly endChar: number;
  readonly startFrame: number;
  readonly endFrame: number;
  readonly voice: DialogueVoice;
  readonly eyeEmotion?: string;
  readonly actorPart?: string;
}

export interface DialogueAuditData {
  readonly nodeId: string;
  readonly mode: DialogueMode;
  readonly font: "3x5" | "5x7" | "8x8" | "jp7";
  readonly voice: DialogueVoice;
  readonly plainText: string;
  readonly missingGlyphs: readonly string[];
  readonly misreadEvents: readonly DialogueMisreadEvent[];
  readonly beatSpans: readonly DialogueBeatSpan[];
  readonly contrastRatio: number;
  readonly bubbleBounds?: readonly [number, number, number, number];
  readonly accessibilityPlain: boolean;
}
