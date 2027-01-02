// 調整画面の下部タイムライン（再生バー・フレームストリップ・frameDurations 編集・ドープシート）。

import { EASING_NAMES, setFrameDurations, setKeysArrayAtPath, type JsonValue, type PixelBuffer } from "@pxgraph/core";
import { useState } from "react";
import { Button } from "../../aizome/components";
import type { PreviewBg } from "../../model/canvas";
import type { DopesheetSelection } from "../../model/tune-state";
import type { EditOp } from "../../sync/document";
import { PauseIcon, PlayIcon, StepBackIcon, StepForwardIcon } from "../icons";
import { DurationInput, FrameThumb, type DopesheetTrack } from "./TuneShared";

export interface TuneTimelineBarProps {
  frames: readonly PixelBuffer[];
  safeFrame: number;
  fps: number;
  loop: boolean;
  frameDurations?: readonly number[];
  playing: boolean;
  speed: number;
  bg: PreviewBg;
  editable: boolean;
  activeClip: string;
  canEditLocalFrameDurations: boolean;
  dopesheetTracks: readonly DopesheetTrack[];
  dopesheetSel: DopesheetSelection | null;
  onFrameChange: (frame: number) => void;
  onSetPlaying: (playing: boolean) => void;
  onTogglePlaying: () => void;
  onSetSpeed: (speed: number) => void;
  onSelectDopesheet: (sel: DopesheetSelection | null) => void;
  onEdit: (op: EditOp) => void;
}

export function TuneTimelineBar({
  frames,
  safeFrame,
  fps,
  loop,
  frameDurations,
  playing,
  speed,
  bg,
  editable,
  activeClip,
  canEditLocalFrameDurations,
  dopesheetTracks,
  dopesheetSel,
  onFrameChange,
  onSetPlaying,
  onTogglePlaying,
  onSetSpeed,
  onSelectDopesheet,
  onEdit,
}: TuneTimelineBarProps) {
  const [dopesheetDraftVal, setDopesheetDraftVal] = useState("");

  if (frames.length <= 1) return null;

  const defaultMs = Math.round(1000 / Math.max(1, fps));
  const canEditDur = editable && !activeClip && canEditLocalFrameDurations;

  return (
    <>
      <div className="px-transport">
        <div className="px-transport__buttons">
          <Button
            size="sm"
            variant="ghost"
            className="az-btn--icon"
            aria-label="前のフレーム"
            onClick={() => {
              onSetPlaying(false);
              onFrameChange((safeFrame - 1 + frames.length) % frames.length);
            }}
          >
            <StepBackIcon size={15} />
          </Button>
          <Button
            size="sm"
            variant={playing ? "primary" : "secondary"}
            className="az-btn--icon"
            aria-label={playing ? "一時停止" : "再生"}
            onClick={onTogglePlaying}
          >
            {playing ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="az-btn--icon"
            aria-label="次のフレーム"
            onClick={() => {
              onSetPlaying(false);
              onFrameChange((safeFrame + 1) % frames.length);
            }}
          >
            <StepForwardIcon size={15} />
          </Button>
        </div>

        <span className="px-caption px-mono">
          {safeFrame + 1} / {frames.length} ({fps} fps{loop ? " loop" : ""})
        </span>

        <div className="px-grow" />

        <div className="px-segment" role="group" aria-label="再生速度">
          {[0.25, 0.5, 1, 2].map((s) => (
            <button key={s} type="button" aria-pressed={speed === s} onClick={() => onSetSpeed(s)}>
              {s}x
            </button>
          ))}
        </div>
      </div>

      <div className="px-film">
        {frames.map((buf, idx) => {
          const durMs = frameDurations?.[idx] ?? defaultMs;
          return (
            <FrameThumb
              key={idx}
              buffer={buf}
              index={idx}
              durationMs={durMs}
              current={idx === safeFrame}
              bg={bg}
              onClick={() => {
                onSetPlaying(false);
                onFrameChange(idx);
              }}
            />
          );
        })}
      </div>

      {/* Phase 35: フレーム別再生時間 (frameDurations) インライン編集バー */}
      <div className="px-dur-bar" data-testid="frame-durations-bar">
        <span className="px-caption">フレーム時間 (ms):</span>
        <div className="px-dur-bar__inputs">
          {frames.map((_, idx) => {
            const curMs = frameDurations?.[idx] ?? defaultMs;
            return (
              <DurationInput
                key={idx}
                index={idx}
                value={curMs}
                disabled={!canEditDur}
                onCommit={(v) => {
                  const baseArr = frames.map((__, j) => frameDurations?.[j] ?? defaultMs);
                  baseArr[idx] = v;
                  try {
                    onEdit({
                      label: `F${idx} の表示時間を ${v}ms へ変更`,
                      mergeKey: `frameDurations:${idx}`,
                      apply: (src) => setFrameDurations(src, baseArr),
                    });
                  } catch {
                    // CST 制約エラー時は変更しない
                  }
                }}
              />
            );
          })}
        </div>
        {frameDurations && canEditDur && (
          <Button
            size="sm"
            variant="ghost"
            data-testid="frame-dur-reset"
            onClick={() => {
              try {
                onEdit({
                  label: "frameDurations を均等 FPS へ戻す",
                  apply: (src) => setFrameDurations(src, undefined),
                });
              } catch {
                // ignore
              }
            }}
          >
            均等に戻す
          </Button>
        )}
        {activeClip && <span className="px-caption">※ クリップ選択中は表示のみ</span>}
        {!activeClip && !canEditLocalFrameDurations && (
          <span className="px-caption">※ 継承元の canvas のため表示のみ</span>
        )}
      </div>

      {dopesheetTracks.length > 0 && (
        <div className="px-dopesheet" data-testid="dopesheet">
          {dopesheetTracks.map((tr) => (
            <div key={tr.label} className="px-dopesheet__row">
              <span className="px-dopesheet__label px-mono">{tr.label}</span>
              <div className="px-dopesheet__lane">
                {frames.map((_, fi) => {
                  const t = frames.length <= 1 ? 0 : loop ? fi / frames.length : fi / (frames.length - 1);
                  const matchIdx = tr.keys.findIndex(
                    (k) => Math.abs(k.at - t) <= 0.5 / Math.max(1, frames.length),
                  );
                  const hasKey = matchIdx >= 0;
                  const isSel = dopesheetSel?.trackLabel === tr.label && dopesheetSel.frameIdx === fi;
                  return (
                    <button
                      key={fi}
                      type="button"
                      className={`px-dopesheet__cell${fi === safeFrame ? " is-active" : ""}${isSel ? " is-selected" : ""}`}
                      data-testid={`dopesheet-cell-${tr.label}-${fi}`}
                      onClick={() => {
                        onSetPlaying(false);
                        onFrameChange(fi);
                        onSelectDopesheet({ trackLabel: tr.label, frameIdx: fi });
                        const curVal = hasKey ? tr.keys[matchIdx]!.value : tr.keys[0]?.value ?? 0;
                        setDopesheetDraftVal(typeof curVal === "string" ? curVal : JSON.stringify(curVal));
                      }}
                      title={`${tr.label} F${fi}`}
                    >
                      {hasKey && <span className="px-dopesheet__diamond" />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {(() => {
            if (!dopesheetSel) return null;
            const tr = dopesheetTracks.find((x) => x.label === dopesheetSel.trackLabel);
            if (!tr) return null;
            const fi = dopesheetSel.frameIdx;
            const t = Math.round(
              (frames.length <= 1 ? 0 : loop ? fi / frames.length : fi / (frames.length - 1)) * 1000,
            ) / 1000;
            const matchIdx = tr.keys.findIndex(
              (k) => Math.abs(k.at - t) <= 0.5 / Math.max(1, frames.length),
            );
            const existing = matchIdx >= 0 ? tr.keys[matchIdx]! : null;
            const parseDraft = (raw: string): JsonValue => {
              const s = raw.trim();
              if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
              if (s === "true") return true;
              if (s === "false") return false;
              if (s.startsWith("[") && s.endsWith("]")) {
                try {
                  return JSON.parse(s) as JsonValue;
                } catch {
                  return s;
                }
              }
              return s;
            };
            const toJsonKeys = (list: typeof tr.keys): JsonValue[] =>
              list.map((k) => (k.ease && k.ease !== "linear" ? [k.at, k.value, k.ease] : [k.at, k.value]));
            return (
              <div className="px-dopesheet-editor" data-testid="dopesheet-key-editor">
                <span className="px-mono px-caption">
                  {tr.label} @ F{fi} (t={t})
                </span>
                <input
                  type="text"
                  className="px-text-input px-text-input--mono"
                  style={{ width: 96 }}
                  value={dopesheetDraftVal}
                  disabled={!editable}
                  aria-label="キー値"
                  data-testid="dopesheet-value-input"
                  onChange={(e) => setDopesheetDraftVal(e.target.value)}
                />
                <select
                  className="px-select-sm"
                  value={existing?.ease ?? "linear"}
                  disabled={!editable || !existing}
                  aria-label="イージング"
                  onChange={(e) => {
                    if (!existing) return;
                    const next = tr.keys.map((k, i) =>
                      i === matchIdx ? { ...k, ease: e.target.value } : k,
                    );
                    onEdit({
                      label: `${tr.label} キーのイージングを変更`,
                      apply: (src) => setKeysArrayAtPath(src, tr.path, toJsonKeys(next)),
                    });
                  }}
                >
                  {EASING_NAMES.map((en) => (
                    <option key={en} value={en}>
                      {en}
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!editable}
                  data-testid={existing ? "dopesheet-save-key" : "dopesheet-add-key"}
                  onClick={() => {
                    const val = parseDraft(dopesheetDraftVal);
                    const next = existing
                      ? tr.keys.map((k, i) => (i === matchIdx ? { ...k, value: val } : k))
                      : [...tr.keys, { at: t, value: val }];
                    onEdit({
                      label: existing ? `${tr.label} F${fi} キーを更新` : `${tr.label} F${fi} へキー追加`,
                      apply: (src) => setKeysArrayAtPath(src, tr.path, toJsonKeys(next)),
                    });
                  }}
                >
                  {existing ? "キー更新" : "+ キー追加"}
                </Button>
                {existing && tr.keys.length > 2 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!editable}
                    data-testid="dopesheet-del-key"
                    onClick={() => {
                      const next = tr.keys.filter((_, i) => i !== matchIdx);
                      onEdit({
                        label: `${tr.label} F${fi} キーを削除`,
                        apply: (src) => setKeysArrayAtPath(src, tr.path, toJsonKeys(next)),
                      });
                    }}
                  >
                    削除
                  </Button>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </>
  );
}
