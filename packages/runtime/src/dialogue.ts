// E5 ゼロ依存ランタイム: 意味ビート同期・整数字形変形・アクセシビリティ切替付き台詞プレイヤー `PxDialogueActor`。
// Core の parseDialogueBeatTimeline / hashInts と完全一致のタイムライン・ハッシュを外部依存ゼロで実装する。

export type PxDialogueVoice =
  | "neutral"
  | "shout"
  | "tremble"
  | "whisper"
  | "dying"
  | "mechanical"
  | "oracle";

export interface PxDialogueBeatDef {
  readonly id: string;
  readonly startFrame: number;
  readonly durationFrames: number;
  readonly pauseFrames?: number;
  readonly voice?: PxDialogueVoice;
  readonly force?: number;
  readonly tremble?: number;
  readonly eyeEmotion?: string;
  readonly actorPart?: string;
}

export interface PxDialogueGlyphBitmap {
  readonly w: number;
  readonly h: number;
  readonly rows: readonly string[];
}

export interface PxDialogueActorOptions {
  readonly text: string;
  readonly fps?: number;
  readonly totalFrames?: number;
  readonly breath?: number;
  readonly voice?: PxDialogueVoice;
  readonly force?: number;
  readonly tremble?: number;
  readonly accessibilityPlain?: boolean;
  readonly beats?: readonly PxDialogueBeatDef[];
  readonly onBeat?: (
    beatId: string,
    meta: { voice: PxDialogueVoice; eyeEmotion?: string; actorPart?: string; frame: number },
  ) => void;
}

export interface PxDialogueVisibleChar {
  readonly char: string;
  readonly beatId: string;
  readonly voice: PxDialogueVoice;
  readonly force: number;
  readonly tremble: number;
  readonly index: number;
}

const VALID_BEAT_ID_RE = /^[a-zA-Z0-9_-]+$/;

/** Core (`graph/hash.ts`) と 1 ビット完全一致する決定論 32 ビット整数ハッシュ。 */
function mix32(x: number): number {
  let h = x | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function hashInts(a: number, b = 0, c = 0, d = 0): number {
  let h = mix32(a ^ 0x9e3779b9);
  h = mix32((h + Math.imul(b | 0, 0x85ebca6b)) | 0);
  h = mix32((h + Math.imul(c | 0, 0xc2b2ae35)) | 0);
  h = mix32((h + Math.imul(d | 0, 0x27d4eb2f)) | 0);
  return h >>> 0;
}

/** 意味ビート `[beatId]...[/]` を解析し、キャラ演技コールバック同期と整数ビットマップ描画を行うゼロ依存アクター。 */
export class PxDialogueActor {
  private readonly fps: number;
  private readonly chars: Array<{
    char: string;
    beatId: string;
    voice: PxDialogueVoice;
    force: number;
    tremble: number;
    appearFrame: number;
    eyeEmotion?: string;
    actorPart?: string;
  }> = [];
  private readonly scheduledBeats: Array<{
    beatId: string;
    startFrame: number;
    order: number;
    voice: PxDialogueVoice;
    eyeEmotion?: string;
    actorPart?: string;
  }> = [];
  private readonly beatMap = new Map<string, PxDialogueBeatDef>();
  private readonly onBeat?: PxDialogueActorOptions["onBeat"];
  private accessibilityPlain: boolean;
  private elapsedMs = 0;
  private currentFrame = 0;
  private firedBeats = new Set<string>();

  constructor(opts: PxDialogueActorOptions) {
    this.fps = opts.fps !== undefined && Number.isFinite(opts.fps) && opts.fps > 0 ? opts.fps : 12;
    this.accessibilityPlain = Boolean(opts.accessibilityPlain);
    this.onBeat = opts.onBeat;
    for (const b of opts.beats ?? []) this.beatMap.set(b.id, b);

    const defVoice = opts.voice ?? "neutral";
    const defForce = opts.force ?? 0.65;
    const defTremble = opts.tremble ?? 0;
    const breath = opts.breath !== undefined && Number.isFinite(opts.breath) ? Math.max(0, Math.min(1, opts.breath)) : 0.25;
    const totalFrames =
      opts.totalFrames !== undefined && Number.isFinite(opts.totalFrames) && opts.totalFrames >= 1
        ? Math.floor(opts.totalFrames)
        : 1000;

    // ネストスタック＋\[ / \] エスケープ対応パーサ（Core と完全一致）
    const segs: Array<{ beatId: string; text: string }> = [];
    const stack: string[] = ["default"];
    let buf = "";
    const flush = () => {
      if (buf.length > 0) {
        segs.push({ beatId: stack[stack.length - 1]!, text: buf });
        buf = "";
      }
    };
    let idx = 0;
    while (idx < opts.text.length) {
      const ch = opts.text[idx]!;
      if (ch === "\\" && idx + 1 < opts.text.length && (opts.text[idx + 1] === "[" || opts.text[idx + 1] === "]")) {
        buf += opts.text[idx + 1]!;
        idx += 2;
        continue;
      }
      if (ch === "[") {
        const close = opts.text.indexOf("]", idx + 1);
        if (close > idx + 1) {
          const token = opts.text.slice(idx + 1, close);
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

    let autoFrame = 0;
    const seenBeatSchedule = new Set<string>();
    let beatOrder = 0;
    for (const seg of segs) {
      const list = Array.from(seg.text);
      if (list.length === 0) continue;
      const b = this.beatMap.get(seg.beatId);
      const st = b ? b.startFrame : autoFrame;
      const dur = b ? b.durationFrames : Math.max(1, Math.min(totalFrames, Math.ceil(list.length * (0.5 + breath * 0.5))));
      const voice = b?.voice ?? defVoice;
      const force = b?.force ?? defForce;
      const tremble = b?.tremble ?? defTremble;
      if (!seenBeatSchedule.has(seg.beatId) && (seg.beatId !== "default" || seg.text.trim().length > 0)) {
        seenBeatSchedule.add(seg.beatId);
        this.scheduledBeats.push({
          beatId: seg.beatId,
          startFrame: st,
          order: beatOrder++,
          voice,
          ...(b?.eyeEmotion ? { eyeEmotion: b.eyeEmotion } : {}),
          ...(b?.actorPart ? { actorPart: b.actorPart } : {}),
        });
      }
      for (let i = 0; i < list.length; i++) {
        const frac = list.length <= 1 ? 0 : i / (list.length - 1);
        this.chars.push({
          char: list[i]!,
          beatId: seg.beatId,
          voice,
          force,
          tremble,
          appearFrame: st + Math.floor(frac * Math.max(0, dur - 1)),
          ...(b?.eyeEmotion ? { eyeEmotion: b.eyeEmotion } : {}),
          ...(b?.actorPart ? { actorPart: b.actorPart } : {}),
        });
      }
      autoFrame = Math.max(autoFrame, st + dur + (b?.pauseFrames ?? 0));
    }
    // 時系列順（startFrame 昇順、同フレームは宣言順）にコールバック発火順を確定
    this.scheduledBeats.sort((a, b) => a.startFrame - b.startFrame || a.order - b.order);
  }

  setAccessibilityPlain(plain: boolean): void {
    this.accessibilityPlain = plain;
  }

  reset(): void {
    this.elapsedMs = 0;
    this.currentFrame = 0;
    this.firedBeats.clear();
  }

  seekFrame(frame: number): readonly PxDialogueVisibleChar[] {
    if (!Number.isFinite(frame)) return this.getVisibleChars();
    const next = Math.max(0, Math.floor(frame));
    if (next < this.currentFrame) {
      this.firedBeats.clear();
    }
    this.currentFrame = next;
    this.elapsedMs = (this.currentFrame * 1000) / this.fps;
    this.dispatchBeatsUpTo(this.currentFrame);
    return this.getVisibleChars();
  }

  step(dtMs: number): readonly PxDialogueVisibleChar[] {
    if (!Number.isFinite(dtMs) || dtMs < 0) return this.getVisibleChars();
    this.elapsedMs += dtMs;
    this.currentFrame = Math.floor((this.elapsedMs * this.fps + 1e-6) / 1000);
    this.dispatchBeatsUpTo(this.currentFrame);
    return this.getVisibleChars();
  }

  private dispatchBeatsUpTo(frame: number): void {
    if (!this.onBeat) return;
    for (const sb of this.scheduledBeats) {
      if (sb.startFrame <= frame && !this.firedBeats.has(sb.beatId)) {
        this.firedBeats.add(sb.beatId);
        this.onBeat(sb.beatId, {
          voice: sb.voice,
          ...(sb.eyeEmotion ? { eyeEmotion: sb.eyeEmotion } : {}),
          ...(sb.actorPart ? { actorPart: sb.actorPart } : {}),
          frame,
        });
      }
    }
  }

  get plainText(): string {
    return this.chars.map((c) => c.char).join("");
  }

  getVisibleChars(): readonly PxDialogueVisibleChar[] {
    const out: PxDialogueVisibleChar[] = [];
    for (let i = 0; i < this.chars.length; i++) {
      const c = this.chars[i]!;
      if (c.appearFrame <= this.currentFrame) {
        out.push({
          char: c.char,
          beatId: c.beatId,
          voice: this.accessibilityPlain ? "neutral" : c.voice,
          force: this.accessibilityPlain ? 0 : c.force,
          tremble: this.accessibilityPlain ? 0 : c.tremble,
          index: i,
        });
      }
    }
    return out;
  }

  /** エクスポート済み 1x グリフマップを使って RGBA バッファへ整数描画する（改行対応・コア互換）。 */
  renderToRgba(
    width: number,
    height: number,
    x: number,
    y: number,
    glyphs: Readonly<Record<string, PxDialogueGlyphBitmap>>,
    color: readonly [number, number, number, number] = [244, 244, 244, 255],
    scale = 1,
    letterSpacing = 1,
    lineHeight = 2,
  ): Uint8ClampedArray {
    const rgba = new Uint8ClampedArray(width * height * 4);
    const visible = this.getVisibleChars();
    const startX = Math.round(x);
    let cx = startX;
    let cy = Math.round(y);
    const fallbackH = glyphs["A"]?.h ?? glyphs["?"]?.h ?? 7;

    for (const vc of visible) {
      if (vc.char === "\n") {
        cx = startX;
        cy += (fallbackH + lineHeight) * scale;
        continue;
      }
      const g = glyphs[vc.char] ?? glyphs["?"];
      if (!g) continue;
      const jx =
        !this.accessibilityPlain && vc.tremble >= 0.5
          ? (hashInts(this.currentFrame, vc.index, 13) % 3) - 1
          : 0;
      for (let ry = 0; ry < g.h; ry++) {
        const row = g.rows[ry] ?? "";
        for (let rx = 0; rx < g.w; rx++) {
          if (row[rx] !== "#") continue;
          const expandX = !this.accessibilityPlain && vc.voice === "shout" && vc.force >= 0.65 ? 1 : 0;
          for (let ex = 0; ex <= expandX; ex++) {
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) {
                const px = cx + jx + (rx + ex) * scale + sx;
                const py = cy + ry * scale + sy;
                if (px < 0 || px >= width || py < 0 || py >= height) continue;
                const p4 = (py * width + px) * 4;
                rgba[p4] = color[0];
                rgba[p4 + 1] = color[1];
                rgba[p4 + 2] = color[2];
                rgba[p4 + 3] = color[3];
              }
            }
          }
        }
      }
      cx += (g.w + letterSpacing) * scale;
    }
    return rgba;
  }
}
