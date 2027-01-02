// 調整画面（TuneScreen）の共有 UI パーツ・ラベル定義・補助型。

import type { Direction4, JsonValue, LookPreset, PixelBuffer } from "@pxgraph/core";
import { useEffect, useRef, useState } from "react";
import { blitBufferToCanvas, type PreviewBg } from "../../model/canvas";
import { ChevronDownIcon, ChevronRightIcon } from "../icons";

export const LOOK_LABELS: Record<LookPreset, string> = {
  none: "原画",
  fc: "FC / NES",
  gb: "GameBoy",
  snes: "SNES 16bit",
  hd2d: "HD-2D",
  pico8: "PICO-8",
  sweetie16: "Sweetie16",
};

export const DIR_LABELS: Record<Direction4, string> = {
  down: "↓ 下",
  right: "→ 右",
  up: "↑ 上",
  left: "← 左",
};

export const CRITIQUE_4BG: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: "#0e1118", label: "深夜" },
  { hex: "#2b3547", label: "夕方" },
  { hex: "#8a94a6", label: "曇天" },
  { hex: "#f0f2f7", label: "明背景" },
];

export interface GizmoData {
  bones: Array<{
    name: string;
    parent?: string;
    x: number;
    y: number;
    px?: number;
    py?: number;
    ikTarget?: [number, number];
  }>;
  sockets: Array<{
    name: string;
    x: number;
    y: number;
    bone?: string;
  }>;
  hitboxes: Array<{
    name: string;
    kind: string;
    rect: readonly [number, number, number, number];
  }>;
}

export interface DopesheetTrack {
  label: string;
  path: string[];
  times: number[];
  keys: Array<{ at: number; value: JsonValue; ease?: string }>;
}

export function Section({
  title,
  count,
  defaultOpen = true,
  action,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section>
      <div className="px-sec__head">
        <button type="button" className="px-sec__toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
          <span>{title}</span>
          {count !== undefined && <span className="px-caption">({count})</span>}
        </button>
        {action}
      </div>
      {open && <div className="px-sec__body">{children}</div>}
    </section>
  );
}

export function SmallPixelCanvas({ buffer, scale = 1 }: { buffer: PixelBuffer; scale?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) blitBufferToCanvas(ref.current, buffer);
  }, [buffer]);
  return (
    <canvas
      ref={ref}
      className="px-pixel-canvas"
      style={{ width: `${buffer.width * scale}px`, height: `${buffer.height * scale}px` }}
    />
  );
}

/** frameDurations 用のローカル下書き付き数値入力（途中入力 "2" -> "25" -> "250" を壊さず blur/Enter で確定）。 */
export function DurationInput({
  index,
  value,
  disabled,
  onCommit,
}: {
  index: number;
  value: number;
  disabled: boolean;
  onCommit: (nextMs: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setDraft(String(value));
      return;
    }
    const parsed = Math.round(Number(trimmed));
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.max(10, Math.min(60000, parsed));
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <label className="px-dur-chip">
      <span className="px-caption px-mono">F{index}</span>
      <input
        type="number"
        className="px-num-input px-dur-chip__input"
        min={10}
        max={60000}
        step={10}
        value={draft}
        disabled={disabled}
        aria-label={`フレーム ${index} の時間 (ms)`}
        data-testid={`frame-dur-input-${index}`}
        onFocus={() => setFocused(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          setFocused(false);
          commit(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit((e.target as HTMLInputElement).value);
            (e.target as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setDraft(String(value));
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
    </label>
  );
}

export function FrameThumb({
  buffer,
  index,
  durationMs,
  current,
  bg,
  onClick,
}: {
  buffer: PixelBuffer;
  index: number;
  durationMs?: number;
  current: boolean;
  bg: PreviewBg;
  onClick: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) blitBufferToCanvas(ref.current, buffer);
  }, [buffer]);
  return (
    <button
      type="button"
      className={`px-frame-btn px-bg-${bg}`}
      aria-current={current ? "true" : undefined}
      aria-label={`フレーム ${index + 1}`}
      onClick={onClick}
    >
      <canvas ref={ref} />
      <span className="px-frame-btn__idx">{index}</span>
      {durationMs !== undefined && <span className="px-frame-btn__ms">{durationMs}ms</span>}
    </button>
  );
}
