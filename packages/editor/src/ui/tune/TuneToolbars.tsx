// 調整画面の上部ツールバー・サブバー・AI差分バー・A/B比較バー・4方向ストリップ。

import { LOOK_PRESETS, type Direction4, type LookPreset, type PixelBuffer } from "@pxgraph/core";
import { Badge, Button } from "../../aizome/components";
import type { PreviewBg } from "../../model/canvas";
import type { GraphModel, PaletteChip } from "../../model/graph";
import type { PenColor, TuneAction, TuneState } from "../../model/tune-state";
import {
  BucketIcon,
  CursorIcon,
  EraserIcon,
  EyedropperIcon,
  LightIcon,
  MirrorIcon,
  PenIcon,
} from "../icons";
import { DIR_LABELS, LOOK_LABELS, SmallPixelCanvas } from "./TuneShared";

export interface TuneToolbarsProps {
  model: GraphModel;
  editable: boolean;
  tune: TuneState;
  dispatch: (action: TuneAction) => void;
  penColor: PenColor;
  framesCount: number;
  hasNormalFrames: boolean;
  critiqueSummary: { grade: string; craftScore: number } | null;
  bg: PreviewBg;
  onBgChange: (bg: PreviewBg) => void;
  effectiveZoom: number;
  activeClip: string;
  onClipChange: (clip: string) => void;
  activeVariant: string;
  onVariantChange: (variant: string) => void;
  activeDirection: Direction4 | "";
  onDirectionChange: (dir: Direction4 | "") => void;
  activeLook: LookPreset;
  onLookChange: (look: LookPreset) => void;
  trailingPatchId: string | null;
  hasExternalBefore: boolean;
  diffPixelCount: number;
  onRevertExternal: () => void;
  onDismissExternalDiff: () => void;
  hasAbSnapshot: boolean;
  abDiffCount: number;
  onToggleAb: () => void;
  onPinAbSnapshot: () => void;
  dir4Previews: ReadonlyArray<{ dir: Direction4; buf: PixelBuffer | null }>;
}

export function TuneToolbars({
  model,
  editable,
  tune,
  dispatch,
  penColor,
  framesCount,
  hasNormalFrames,
  critiqueSummary,
  bg,
  onBgChange,
  effectiveZoom,
  activeClip,
  onClipChange,
  activeVariant,
  onVariantChange,
  activeDirection,
  onDirectionChange,
  activeLook,
  onLookChange,
  trailingPatchId,
  hasExternalBefore,
  diffPixelCount,
  onRevertExternal,
  onDismissExternalDiff,
  hasAbSnapshot,
  abDiffCount,
  onToggleAb,
  onPinAbSnapshot,
  dir4Previews,
}: TuneToolbarsProps) {
  return (
    <>
      {/* 上段ツールバー: 表示切替・背景・倍率 */}
      <div className="px-head">
        <div className="px-segment" role="group" aria-label="タッチアップツール">
          <button
            type="button"
            aria-pressed={tune.tool === "inspect"}
            onClick={() => dispatch({ type: "setTool", tool: "inspect" })}
            title="確認ツール (V)"
            data-testid="tool-inspect"
          >
            <CursorIcon size={14} /> 確認
          </button>
          <button
            type="button"
            aria-pressed={tune.tool === "pen"}
            onClick={() => dispatch({ type: "setTool", tool: "pen" })}
            title="1px ペン (P) → pixel.patch"
            data-testid="tool-pen"
          >
            <PenIcon size={14} /> ペン
          </button>
          <button
            type="button"
            aria-pressed={tune.tool === "bucket"}
            onClick={() => dispatch({ type: "setTool", tool: "bucket" })}
            title="バケツ塗りつぶし (F) → pixel.patch"
            data-testid="tool-bucket"
          >
            <BucketIcon size={14} /> バケツ
          </button>
          <button
            type="button"
            aria-pressed={tune.tool === "eraser"}
            onClick={() => dispatch({ type: "setTool", tool: "eraser" })}
            title="1px 消しゴム (E) → pixel.patch"
            data-testid="tool-eraser"
          >
            <EraserIcon size={14} /> 消しゴム
          </button>
          <button
            type="button"
            aria-pressed={tune.tool === "eyedropper"}
            onClick={() => dispatch({ type: "setTool", tool: "eyedropper" })}
            title="スポイト (I / 右クリック / Alt+クリック)"
            data-testid="tool-eyedropper"
          >
            <EyedropperIcon size={14} /> スポイト
          </button>
        </div>

        <button
          type="button"
          className="px-toggle-btn"
          aria-pressed={tune.mirrorX}
          onClick={() => dispatch({ type: "toggleMirrorX" })}
          title="左右対称ミラー描画 (M)"
          data-testid="btn-mirror-x"
        >
          <MirrorIcon size={14} /> 対称
        </button>

        <div className="px-grow" />

        <button
          type="button"
          className="px-toggle-btn"
          aria-pressed={tune.light2d}
          onClick={() => dispatch({ type: "toggleLight2d" })}
          title="マウス追従 2D 法線ライトプレビュー (L)"
          data-testid="btn-2d-light"
        >
          <LightIcon size={14} /> 2Dライト
        </button>

        <button
          type="button"
          className="px-toggle-btn"
          aria-pressed={tune.showGizmos}
          onClick={() => dispatch({ type: "toggleGizmos" })}
          title="リグ・IK・ソケット・ヒットボックス・基準点ギズモ直接編集 (K)"
          data-testid="btn-gizmos"
        >
          ギズモ
        </button>

        <button
          type="button"
          className="px-toggle-btn"
          aria-pressed={tune.showGrid}
          onClick={() => dispatch({ type: "toggleGrid" })}
          title="ピクセルグリッド (G)"
        >
          グリッド
        </button>
        <button
          type="button"
          className="px-toggle-btn"
          aria-pressed={tune.showSilhouette}
          onClick={() => dispatch({ type: "toggleSilhouette" })}
        >
          シルエット
        </button>
        {hasNormalFrames && (
          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={tune.showNormal}
            onClick={() => dispatch({ type: "toggleNormal" })}
            data-testid="toggle-normal"
          >
            法線
          </button>
        )}
        <button
          type="button"
          className="px-toggle-btn"
          aria-pressed={tune.showTile3x3}
          onClick={() => dispatch({ type: "toggleTile3x3" })}
          data-testid="toggle-tile3x3"
        >
          3×3
        </button>
        <button
          type="button"
          className="px-toggle-btn"
          aria-pressed={tune.showAnchor}
          onClick={() => dispatch({ type: "toggleAnchor" })}
        >
          基準点
        </button>
        <button
          type="button"
          className="px-toggle-btn"
          aria-pressed={tune.abEnabled}
          onClick={onToggleAb}
          title="左右スワイプ A/B 比較モード"
          data-testid="toggle-ab-swipe"
        >
          A/B 比較
        </button>
        {framesCount > 1 && (
          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={tune.showOnion}
            onClick={() => dispatch({ type: "toggleOnion" })}
          >
            オニオン
          </button>
        )}
        {critiqueSummary && (
          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={tune.showCritiqueOverlay}
            onClick={() => dispatch({ type: "toggleCritiqueOverlay" })}
            title="職人批評 v3: ピクセルクロール等の指摘座標をキャンバスへ重ねて表示"
            data-testid="toggle-critique-overlay"
          >
            批評 {critiqueSummary.grade} ({critiqueSummary.craftScore})
          </button>
        )}

        <div className="px-segment" role="group" aria-label="背景">
          <button type="button" aria-pressed={bg === "dark"} onClick={() => onBgChange("dark")}>
            暗
          </button>
          <button type="button" aria-pressed={bg === "light"} onClick={() => onBgChange("light")}>
            明
          </button>
          <button type="button" aria-pressed={bg === "checker"} onClick={() => onBgChange("checker")}>
            市松
          </button>
        </div>

        <select
          className="px-select-sm"
          aria-label="表示倍率"
          value={tune.zoomMode}
          onChange={(e) => dispatch({ type: "setZoomMode", zoom: Number(e.target.value) })}
        >
          <option value={0}>自動 ({effectiveZoom}x)</option>
          <option value={4}>4x</option>
          <option value={8}>8x</option>
          <option value={12}>12x</option>
          <option value={16}>16x</option>
          <option value={24}>24x</option>
        </select>
      </div>

      {/* サブバー: 1px ペンのアクティブ色 & クイックパレットチップ */}
      <div className="px-subbar">
        <div className="px-pen-color">
          <span className="px-caption">1px 色:</span>
          <label className="px-pen-swatch" style={{ backgroundColor: penColor.hex }} title="自由色を選択">
            <input
              type="color"
              value={penColor.hex.slice(0, 7)}
              onChange={(e) => dispatch({ type: "setPenColor", token: e.target.value, hex: e.target.value })}
              aria-label="1px ペンの色"
            />
          </label>
          <span className="px-caption px-mono" data-testid="pen-token">
            {penColor.token}
          </span>
        </div>

        {model.paletteChips.length > 0 && (
          <div className="px-chip-strip" role="group" aria-label="パレットクイック選択">
            {model.paletteChips.map((chip: PaletteChip) => (
              <button
                key={chip.token}
                type="button"
                className="px-chip"
                style={{ backgroundColor: chip.hex }}
                aria-pressed={penColor.token === chip.token}
                title={`${chip.label} (${chip.hex})`}
                onClick={() => {
                  dispatch({ type: "setPenColor", token: chip.token, hex: chip.hex });
                  if (tune.tool === "inspect" || tune.tool === "eraser") dispatch({ type: "setTool", tool: "pen" });
                }}
              />
            ))}
          </div>
        )}

        <div className="px-grow" />
        {model.directions.length > 0 && (
          <div className="px-row" style={{ gap: 4 }} data-testid="dir-selector">
            <div className="px-segment" role="group" aria-label="4 方向切替">
              {model.directions.map((d) => {
                const isActive = (activeDirection || model.directions[0]) === d;
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => onDirectionChange(d)}
                    data-testid={`dir-btn-${d}`}
                  >
                    {DIR_LABELS[d]}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="px-toggle-btn"
              aria-pressed={tune.showDir4Strip}
              onClick={() => dispatch({ type: "toggleDir4Strip" })}
              data-testid="toggle-dir4-strip"
              title="4 方向を並べて同時確認"
            >
              4方向一覧
            </button>
          </div>
        )}
        {model.clipNames.length > 0 && (
          <label className="px-row" style={{ gap: 4 }}>
            <span className="px-caption">クリップ:</span>
            <select
              className="px-select-sm px-mono"
              value={model.clipNames.includes(activeClip) ? activeClip : ""}
              onChange={(e) => onClipChange(e.target.value)}
              data-testid="select-clip"
            >
              <option value="">（既定）</option>
              {model.clipNames.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        )}
        {model.variantNames.length > 0 && (
          <label className="px-row" style={{ gap: 4 }}>
            <span className="px-caption">バリアント:</span>
            <select
              className="px-select-sm px-mono"
              value={model.variantNames.includes(activeVariant) ? activeVariant : ""}
              onChange={(e) => onVariantChange(e.target.value)}
              data-testid="select-variant"
            >
              <option value="">（既定）</option>
              {model.variantNames.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="px-row" style={{ gap: 4 }}>
          <span className="px-caption">ルック:</span>
          <select
            className="px-select-sm"
            aria-label="時代別ルック"
            value={activeLook}
            onChange={(e) => onLookChange(e.target.value as LookPreset)}
            data-testid="select-look"
          >
            {LOOK_PRESETS.map((lk) => (
              <option key={lk} value={lk}>
                {LOOK_LABELS[lk]}
              </option>
            ))}
          </select>
        </label>
        <span className="px-caption px-mono" data-testid="patch-target">
          {trailingPatchId
            ? `補正先: nodes.${trailingPatchId}`
            : "補正先: 初回描画時に nodes.touch (pixel.patch) を自動挿入"}
        </span>
      </div>

      {/* AI 外部編集レビューバー */}
      {hasExternalBefore && (
        <div className="px-diff-bar" data-testid="ai-diff-bar">
          <span className="px-diff-bar__title">AI / 外部編集を検出</span>
          <Badge tone="primary">
            <span data-testid="ai-diff-count">差分 {diffPixelCount} px</span>
          </Badge>
          <div className="px-segment" role="group" aria-label="差分表示切替">
            <button
              type="button"
              aria-pressed={tune.diffMode === "none"}
              onClick={() => dispatch({ type: "setDiffMode", mode: "none" })}
              data-testid="btn-diff-after"
            >
              変更後
            </button>
            <button
              type="button"
              aria-pressed={tune.diffMode === "highlight"}
              onClick={() => dispatch({ type: "setDiffMode", mode: tune.diffMode === "highlight" ? "none" : "highlight" })}
              data-testid="btn-diff-highlight"
            >
              差分ハイライト
            </button>
            <button
              type="button"
              aria-pressed={tune.diffMode === "before"}
              onClick={() => dispatch({ type: "setDiffMode", mode: tune.diffMode === "before" ? "none" : "before" })}
              data-testid="btn-diff-before"
            >
              変更前を表示
            </button>
          </div>
          <div className="px-grow" />
          <Button size="sm" variant="secondary" onClick={onRevertExternal} disabled={!editable} data-testid="btn-diff-revert">
            外部変更を元に戻す
          </Button>
          <Button size="sm" variant="ghost" onClick={onDismissExternalDiff} data-testid="btn-diff-dismiss">
            確認済み
          </Button>
        </div>
      )}

      {/* Phase 16: 左右スワイプ A/B 比較バー */}
      {tune.abEnabled && hasAbSnapshot && (
        <div className="px-ab-bar" data-testid="ab-swipe-bar">
          <span className="px-ab-bar__tag">左: {tune.abSnapshotLabel}</span>
          <span className="px-ab-bar__tag px-ab-bar__tag--b">右: 現在 B ({LOOK_LABELS[activeLook]})</span>
          <Badge tone={abDiffCount > 0 ? "primary" : "neutral"}>
            <span data-testid="ab-diff-count">差分 {abDiffCount} px</span>
          </Badge>
          <input
            type="range"
            className="px-slider"
            min={0}
            max={100}
            value={tune.abSwipe}
            onChange={(e) => dispatch({ type: "setAbSwipe", swipe: Number(e.target.value) })}
            aria-label="A/B スワイプ位置"
            data-testid="ab-swipe-slider"
            style={{ maxWidth: 160 }}
          />
          <span className="px-caption px-mono">{tune.abSwipe}%</span>
          <div className="px-grow" />
          <Button size="sm" variant="secondary" onClick={onPinAbSnapshot} data-testid="ab-pin-a">
            現在を A に固定
          </Button>
        </div>
      )}

      {/* Phase 35: 4 方向プレビューストリップ */}
      {tune.showDir4Strip && dir4Previews.length > 0 && (
        <div className="px-dir4-strip" data-testid="dir4-strip">
          {dir4Previews.map(({ dir, buf }) => {
            const isCur = (activeDirection || model.directions[0]) === dir;
            return (
              <button
                key={dir}
                type="button"
                className={`px-dir4-card${isCur ? " is-active" : ""}`}
                onClick={() => onDirectionChange(dir)}
                data-testid={`dir4-card-${dir}`}
              >
                <div className={`px-dir4-card__box px-bg-${bg}`}>
                  {buf ? (
                    <SmallPixelCanvas
                      buffer={buf}
                      scale={Math.max(1, Math.min(3, Math.floor(48 / Math.max(buf.width, buf.height, 1))))}
                    />
                  ) : (
                    <span>—</span>
                  )}
                </div>
                <span className="px-caption px-mono">{DIR_LABELS[dir]}</span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
