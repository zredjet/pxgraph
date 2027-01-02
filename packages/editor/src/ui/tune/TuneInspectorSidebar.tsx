// 調整画面の右サイドバー（params / palette / 職人批評 critique v3 / canvas 編集）。

import {
  addGraphParam,
  addPaletteEntry,
  formatHexColor,
  removeGraphParam,
  removePaletteEntry,
  setCanvasField,
  setDescription,
  setGraphParamValue,
  setPaletteEntry,
  setPaletteRampStop,
  type critiqueRender,
  type JsonValue,
  type PixelBuffer,
  type Rgba,
} from "@pxgraph/core";
import { useState } from "react";
import { Badge, Button, Switch } from "../../aizome/components";
import type { GraphModel } from "../../model/graph";
import type { EditOp } from "../../sync/document";
import { PenIcon, PlusIcon, TrashIcon } from "../icons";
import { CRITIQUE_4BG, Section, SmallPixelCanvas } from "./TuneShared";

type CritiqueReport = ReturnType<typeof critiqueRender>;

export interface TuneInspectorSidebarProps {
  model: GraphModel;
  editable: boolean;
  canvasInfo: {
    width: number;
    height: number;
    frames: number;
    fps: number;
    loop: boolean;
    tile: boolean;
    allowSemiAlpha: boolean;
  };
  albedoBuf: PixelBuffer | null;
  critique: CritiqueReport | null;
  currentCrawlHitsCount: number;
  showCritiqueOverlay: boolean;
  onSetCritiqueOverlay: (show: boolean) => void;
  onJumpToCritiqueFrame: (frame: number) => void;
  onSelectPenFromPalette: (token: string, hex: string) => void;
  onEdit: (op: EditOp) => void;
}

export function TuneInspectorSidebar({
  model,
  editable,
  canvasInfo,
  albedoBuf,
  critique,
  currentCrawlHitsCount,
  showCritiqueOverlay,
  onSetCritiqueOverlay,
  onJumpToCritiqueFrame,
  onSelectPenFromPalette,
  onEdit,
}: TuneInspectorSidebarProps) {
  const [addingParam, setAddingParam] = useState(false);
  const [newParamName, setNewParamName] = useState("");
  const [newParamType, setNewParamType] = useState<"int" | "number" | "color" | "bool">("int");
  const [addingPalette, setAddingPalette] = useState(false);
  const [newPalName, setNewPalName] = useState("");
  const [newPalKind, setNewPalKind] = useState<"color" | "ramp">("color");

  const paramEntries = model.compiled ? [...model.compiled.params.values()] : [];

  const handleAddParam = () => {
    const name = newParamName.trim();
    if (!name) return;
    const def: JsonValue =
      newParamType === "int"
        ? { type: "int", value: 1, min: 0, max: 16 }
        : newParamType === "number"
          ? { type: "number", value: 0.5, min: 0, max: 1 }
          : newParamType === "color"
            ? { type: "color", value: "#5fcde4" }
            : { type: "bool", value: false };
    try {
      onEdit({ label: `params.${name} を追加`, apply: (src) => addGraphParam(src, name, def) });
      setNewParamName("");
      setAddingParam(false);
    } catch {
      // 不正な名前は無視
    }
  };

  const handleAddPalette = () => {
    const name = newPalName.trim();
    if (!name) return;
    const val: JsonValue =
      newPalKind === "color" ? "#5fcde4" : ["#222034", "#3f3f74", "#5b6ee1", "#9badb7"];
    try {
      onEdit({ label: `palette.${name} を追加`, apply: (src) => addPaletteEntry(src, name, val) });
      setNewPalName("");
      setAddingPalette(false);
    } catch {
      // 不正な名前は無視
    }
  };

  return (
    <aside className="px-side">
      {/* params */}
      <Section
        title="調整 (params)"
        count={paramEntries.length}
        action={
          <button
            type="button"
            className="px-icon-btn"
            title="調整値を追加"
            disabled={!editable}
            onClick={() => setAddingParam((v) => !v)}
          >
            <PlusIcon size={15} />
          </button>
        }
      >
        {addingParam && (
          <div className="px-pal-item">
            <div className="px-row">
              <input
                className="px-text-input px-text-input--mono"
                placeholder="名前 (例: mainColor)"
                value={newParamName}
                onChange={(e) => setNewParamName(e.target.value)}
              />
              <select
                className="px-select-sm"
                value={newParamType}
                onChange={(e) => setNewParamType(e.target.value as "int" | "number" | "color" | "bool")}
              >
                <option value="int">int</option>
                <option value="number">number</option>
                <option value="color">color</option>
                <option value="bool">bool</option>
              </select>
              <Button size="sm" variant="primary" onClick={handleAddParam}>
                追加
              </Button>
            </div>
          </div>
        )}

        {paramEntries.length === 0 ? (
          <p className="px-caption">params はまだありません。</p>
        ) : (
          paramEntries.map((p) => {
            const title = p.label ? `${p.label}` : p.name;
            if (p.type === "int" || p.type === "number") {
              const num = typeof p.value === "number" ? p.value : 0;
              const min = p.min ?? 0;
              const max = p.max ?? (p.type === "int" ? Math.max(16, num * 2) : Math.max(1, num * 2));
              const step = p.type === "int" ? 1 : 0.05;
              return (
                <div key={p.name} className="px-field">
                  <div className="px-field__head">
                    <div>
                      <span className="px-field__label">{title}</span>{" "}
                      <span className="px-field__key">${p.name}</span>
                    </div>
                    <button
                      type="button"
                      className="px-icon-btn"
                      title={`${p.name} を削除`}
                      disabled={!editable}
                      onClick={() =>
                        onEdit({ label: `params.${p.name} を削除`, apply: (src) => removeGraphParam(src, p.name) })
                      }
                    >
                      <TrashIcon size={13} />
                    </button>
                  </div>
                  <div className="px-row">
                    <input
                      type="range"
                      className="px-slider"
                      min={min}
                      max={max}
                      step={step}
                      value={num}
                      disabled={!editable}
                      aria-label={p.name}
                      data-testid={`param-slider-${p.name}`}
                      onChange={(e) => {
                        const next = p.type === "int" ? Math.round(Number(e.target.value)) : Number(e.target.value);
                        onEdit({
                          label: `${title} を変更`,
                          mergeKey: `param:${p.name}`,
                          apply: (src) => setGraphParamValue(src, p.name, next),
                        });
                      }}
                    />
                    <input
                      type="number"
                      className="px-num-input"
                      step={step}
                      value={num}
                      disabled={!editable}
                      aria-label={`${p.name} 数値`}
                      data-testid={`param-num-${p.name}`}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (!Number.isFinite(v)) return;
                        const next = p.type === "int" ? Math.round(v) : v;
                        onEdit({
                          label: `${title} を変更`,
                          mergeKey: `param:${p.name}`,
                          apply: (src) => setGraphParamValue(src, p.name, next),
                        });
                      }}
                    />
                  </div>
                </div>
              );
            }

            if (p.type === "color") {
              const hex = Array.isArray(p.value) && p.value.length === 4 ? formatHexColor(p.value as Rgba) : "#ffffff";
              return (
                <div key={p.name} className="px-field">
                  <div className="px-field__head">
                    <div>
                      <span className="px-field__label">{title}</span>{" "}
                      <span className="px-field__key">${p.name}</span>
                    </div>
                    <button
                      type="button"
                      className="px-icon-btn"
                      title={`${p.name} を削除`}
                      disabled={!editable}
                      onClick={() =>
                        onEdit({ label: `params.${p.name} を削除`, apply: (src) => removeGraphParam(src, p.name) })
                      }
                    >
                      <TrashIcon size={13} />
                    </button>
                  </div>
                  <div className="px-row">
                    <label className="px-pen-swatch" style={{ backgroundColor: hex }}>
                      <input
                        type="color"
                        value={hex.slice(0, 7)}
                        disabled={!editable}
                        aria-label={`${p.name} 色`}
                        data-testid={`param-color-${p.name}`}
                        onChange={(e) =>
                          onEdit({
                            label: `${title} を変更`,
                            mergeKey: `param:${p.name}`,
                            apply: (src) => setGraphParamValue(src, p.name, e.target.value),
                          })
                        }
                      />
                    </label>
                    <input
                      className="px-text-input px-text-input--mono"
                      value={typeof p.rawValue === "string" ? p.rawValue : hex}
                      disabled={!editable}
                      aria-label={`${p.name} HEX`}
                      data-testid={`param-hex-${p.name}`}
                      onChange={(e) => {
                        const v = e.target.value.trim();
                        if (/^#[0-9a-fA-F]{3,8}$/.test(v)) {
                          onEdit({
                            label: `${title} を変更`,
                            mergeKey: `param:${p.name}`,
                            apply: (src) => setGraphParamValue(src, p.name, v),
                          });
                        }
                      }}
                    />
                  </div>
                </div>
              );
            }

            if (p.type === "bool") {
              return (
                <div key={p.name} className="px-field">
                  <div className="px-field__head">
                    <Switch
                      label={`${title} ($${p.name})`}
                      checked={p.value === true}
                      disabled={!editable}
                      onChange={(next) =>
                        onEdit({
                          label: `${title} を変更`,
                          apply: (src) => setGraphParamValue(src, p.name, next),
                        })
                      }
                    />
                  </div>
                </div>
              );
            }

            const vec = Array.isArray(p.value) ? [Number(p.value[0] ?? 0), Number(p.value[1] ?? 0)] : [0, 0];
            return (
              <div key={p.name} className="px-field">
                <div className="px-field__head">
                  <div>
                    <span className="px-field__label">{title}</span>{" "}
                    <span className="px-field__key">${p.name}</span>
                  </div>
                </div>
                <div className="px-row">
                  <span className="px-caption">X</span>
                  <input
                    type="number"
                    className="px-num-input"
                    value={vec[0]}
                    disabled={!editable}
                    onChange={(e) => {
                      const x = Number(e.target.value);
                      if (!Number.isFinite(x)) return;
                      onEdit({
                        label: `${title} を変更`,
                        mergeKey: `param:${p.name}`,
                        apply: (src) => setGraphParamValue(src, p.name, [x, vec[1]!]),
                      });
                    }}
                  />
                  <span className="px-caption">Y</span>
                  <input
                    type="number"
                    className="px-num-input"
                    value={vec[1]}
                    disabled={!editable}
                    onChange={(e) => {
                      const y = Number(e.target.value);
                      if (!Number.isFinite(y)) return;
                      onEdit({
                        label: `${title} を変更`,
                        mergeKey: `param:${p.name}`,
                        apply: (src) => setGraphParamValue(src, p.name, [vec[0]!, y]),
                      });
                    }}
                  />
                </div>
              </div>
            );
          })
        )}
      </Section>

      {/* palette */}
      <Section
        title="パレット (palette)"
        count={model.paletteItems.length}
        action={
          <button
            type="button"
            className="px-icon-btn"
            title="パレットを追加"
            disabled={!editable}
            onClick={() => setAddingPalette((v) => !v)}
          >
            <PlusIcon size={15} />
          </button>
        }
      >
        {addingPalette && (
          <div className="px-pal-item">
            <div className="px-row">
              <input
                className="px-text-input px-text-input--mono"
                placeholder="名前 (例: gold)"
                value={newPalName}
                onChange={(e) => setNewPalName(e.target.value)}
              />
              <select
                className="px-select-sm"
                value={newPalKind}
                onChange={(e) => setNewPalKind(e.target.value as "color" | "ramp")}
              >
                <option value="color">単色</option>
                <option value="ramp">ランプ</option>
              </select>
              <Button size="sm" variant="primary" onClick={handleAddPalette}>
                追加
              </Button>
            </div>
          </div>
        )}

        {model.paletteItems.length === 0 ? (
          <p className="px-caption">palette はまだありません。</p>
        ) : (
          model.paletteItems.map((item) => (
            <div key={item.name} className="px-pal-item">
              <div className="px-field__head">
                <span className="px-field__key">@{item.name}</span>
                <div className="px-row" style={{ gap: 4 }}>
                  <span className="px-caption">
                    {item.kind === "color"
                      ? "単色"
                      : item.kind === "rampExpr"
                        ? "自動ランプ"
                        : `${item.resolvedHexes.length}段`}
                  </span>
                  <button
                    type="button"
                    className="px-icon-btn"
                    title={`@${item.name} を削除`}
                    disabled={!editable}
                    onClick={() =>
                      onEdit({
                        label: `palette.${item.name} を削除`,
                        apply: (src) => removePaletteEntry(src, item.name),
                      })
                    }
                  >
                    <TrashIcon size={13} />
                  </button>
                </div>
              </div>

              {item.kind === "color" && (
                <div className="px-row">
                  <label
                    className="px-pen-swatch"
                    style={{ backgroundColor: item.resolvedHexes[0] ?? "#888888" }}
                    title="クリックで色を変更"
                  >
                    <input
                      type="color"
                      value={(item.resolvedHexes[0] ?? "#888888").slice(0, 7)}
                      disabled={!editable}
                      aria-label={`palette.${item.name} 色`}
                      data-testid={`palette-color-${item.name}`}
                      onChange={(e) =>
                        onEdit({
                          label: `palette.${item.name} を変更`,
                          mergeKey: `palette:${item.name}`,
                          apply: (src) => setPaletteEntry(src, item.name, e.target.value),
                        })
                      }
                    />
                  </label>
                  <input
                    className="px-text-input px-text-input--mono"
                    defaultValue={typeof item.raw === "string" ? item.raw : ""}
                    key={`${item.name}:${String(item.raw)}`}
                    disabled={!editable}
                    aria-label={`palette.${item.name} 値`}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v && v !== item.raw) {
                        onEdit({
                          label: `palette.${item.name} を変更`,
                          apply: (src) => setPaletteEntry(src, item.name, v),
                        });
                      }
                    }}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    title="1px ペンへセット"
                    onClick={() => onSelectPenFromPalette(`@${item.name}`, item.resolvedHexes[0] ?? "#ffffff")}
                  >
                    <PenIcon size={13} />
                  </Button>
                </div>
              )}

              {item.kind === "rampArray" && (
                <div className="px-pal-stops">
                  {item.resolvedHexes.map((hex, idx) => (
                    <div key={idx} className="px-pal-stop">
                      <label
                        className="px-pen-swatch"
                        style={{ width: 18, height: 18, backgroundColor: hex }}
                        title={`@${item.name}[${idx}] (${hex}) を編集`}
                      >
                        <input
                          type="color"
                          value={hex.slice(0, 7)}
                          disabled={!editable}
                          onChange={(e) =>
                            onEdit({
                              label: `palette.${item.name}[${idx}] を変更`,
                              mergeKey: `palette:${item.name}:${idx}`,
                              apply: (src) => setPaletteRampStop(src, item.name, idx, e.target.value),
                            })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        style={{
                          border: 0,
                          background: "transparent",
                          color: "inherit",
                          font: "inherit",
                          padding: 0,
                          cursor: "pointer",
                        }}
                        title={`@${item.name}[${idx}] を 1px ペンにセット`}
                        onClick={() => onSelectPenFromPalette(`@${item.name}[${idx}]`, hex)}
                      >
                        [{idx}]
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {item.kind === "rampExpr" && (
                <>
                  <div className="px-pal-stops">
                    {item.resolvedHexes.map((hex, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="px-pal-stop__btn"
                        style={{ backgroundColor: hex }}
                        title={`@${item.name}[${idx}] (${hex}) を 1px ペンにセット`}
                        onClick={() => onSelectPenFromPalette(`@${item.name}[${idx}]`, hex)}
                      />
                    ))}
                  </div>
                  <input
                    className="px-text-input px-text-input--mono"
                    defaultValue={typeof item.raw === "string" ? item.raw : ""}
                    key={`${item.name}:${String(item.raw)}`}
                    disabled={!editable}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v && v !== item.raw) {
                        onEdit({
                          label: `palette.${item.name} を変更`,
                          apply: (src) => setPaletteEntry(src, item.name, v),
                        });
                      }
                    }}
                  />
                </>
              )}
            </div>
          ))
        )}
      </Section>

      {/* Phase 35: 職人批評 (critique v3) & 4背景 1x 視認チェック */}
      {critique && (
        <Section
          title="職人批評 (critique v3)"
          count={critique.findings.length}
          defaultOpen={false}
          action={
            <Badge tone={critique.grade === "S" || critique.grade === "A" ? "success" : critique.grade === "B" ? "primary" : "warning"}>
              {critique.grade} · {critique.craftScore}
            </Badge>
          }
        >
          <div className="px-critique-panel" data-testid="critique-section">
            <div className="px-critique-scores">
              <div className="px-critique-stat">
                <span className="px-caption">時間軸</span>
                <span className="px-mono">{critique.temporal.score}</span>
              </div>
              <div className="px-critique-stat">
                <span className="px-caption">体積保存</span>
                <span className="px-mono">{critique.volume.score}</span>
              </div>
              <div className="px-critique-stat">
                <span className="px-caption">1x 視認</span>
                <span className="px-mono">{critique.legibility.score}</span>
              </div>
              <div className="px-critique-stat">
                <span className="px-caption">OKLCH</span>
                <span className="px-mono">{critique.paletteHarmony.score}</span>
              </div>
            </div>

            <div className="px-row">
              <Switch
                label={`クロール座標をキャンバスへ重ねる（全 ${critique.temporal.crawlCount} 件 / 現F ${currentCrawlHitsCount} 件）`}
                checked={showCritiqueOverlay}
                onChange={onSetCritiqueOverlay}
              />
            </div>

            {albedoBuf && (
              <div className="px-field">
                <span className="px-field__label">4 背景 1x 実寸視認チップ</span>
                <div className="px-critique-4bg" data-testid="critique-4bg-chips">
                  {CRITIQUE_4BG.map((bgItem) => (
                    <div key={bgItem.hex} className="px-critique-4bg__item">
                      <div className="px-critique-4bg__box" style={{ backgroundColor: bgItem.hex }}>
                        <SmallPixelCanvas buffer={albedoBuf} scale={1} />
                      </div>
                      <span className="px-caption">{bgItem.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {critique.findings.length === 0 ? (
              <p className="px-caption">指摘はありません（高品質です）。</p>
            ) : (
              <div className="px-critique-findings">
                {critique.findings.slice(0, 8).map((f, idx) => (
                  <div key={`${f.code}-${idx}`} className="px-critique-finding">
                    <div className="px-row" style={{ gap: 6 }}>
                      <Badge tone={f.severity === "issue" ? "danger" : f.severity === "warn" ? "warning" : "neutral"}>
                        {f.code}
                      </Badge>
                      {f.frame !== undefined && (
                        <Button size="sm" variant="ghost" onClick={() => onJumpToCritiqueFrame(f.frame!)}>
                          F{f.frame} へ移動
                        </Button>
                      )}
                    </div>
                    <span className="px-caption" style={{ color: "var(--text)" }}>
                      {f.message}
                    </span>
                    <span className="px-caption">改善: {f.hint}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Section>
      )}

      {/* canvas */}
      <Section title="キャンバス (canvas)" defaultOpen={false}>
        <div className="px-field">
          <span className="px-field__label">説明 (description)</span>
          <input
            className="px-text-input"
            defaultValue={model.description}
            key={model.description}
            disabled={!editable}
            onBlur={(e) => {
              if (e.target.value !== model.description) {
                onEdit({
                  label: "説明を変更",
                  apply: (src) => setDescription(src, e.target.value),
                });
              }
            }}
          />
        </div>

        <div className="px-field">
          <span className="px-field__label">サイズ (px)</span>
          <div className="px-row">
            <span className="px-caption">W</span>
            <input
              type="number"
              className="px-num-input"
              min={1}
              max={512}
              value={canvasInfo.width}
              disabled={!editable}
              onChange={(e) => {
                const w = Math.max(1, Math.min(512, Math.round(Number(e.target.value))));
                if (!Number.isFinite(w)) return;
                onEdit({
                  label: "canvas.size を変更",
                  mergeKey: "canvas:size",
                  apply: (src) => setCanvasField(src, "size", [w, canvasInfo.height]),
                });
              }}
            />
            <span className="px-caption">H</span>
            <input
              type="number"
              className="px-num-input"
              min={1}
              max={512}
              value={canvasInfo.height}
              disabled={!editable}
              onChange={(e) => {
                const h = Math.max(1, Math.min(512, Math.round(Number(e.target.value))));
                if (!Number.isFinite(h)) return;
                onEdit({
                  label: "canvas.size を変更",
                  mergeKey: "canvas:size",
                  apply: (src) => setCanvasField(src, "size", [canvasInfo.width, h]),
                });
              }}
            />
          </div>
        </div>

        <div className="px-row">
          <div className="px-field" style={{ flex: 1 }}>
            <span className="px-field__label">フレーム数</span>
            <input
              type="number"
              className="px-num-input"
              style={{ width: "100%" }}
              min={1}
              max={128}
              value={canvasInfo.frames}
              disabled={!editable}
              onChange={(e) => {
                const f = Math.max(1, Math.min(128, Math.round(Number(e.target.value))));
                if (!Number.isFinite(f)) return;
                onEdit({
                  label: "canvas.frames を変更",
                  apply: (src) => setCanvasField(src, "frames", f),
                });
              }}
            />
          </div>
          <div className="px-field" style={{ flex: 1 }}>
            <span className="px-field__label">FPS</span>
            <input
              type="number"
              className="px-num-input"
              style={{ width: "100%" }}
              min={1}
              max={60}
              value={canvasInfo.fps}
              disabled={!editable}
              onChange={(e) => {
                const fps = Math.max(1, Math.min(60, Number(e.target.value)));
                if (!Number.isFinite(fps)) return;
                onEdit({
                  label: "canvas.fps を変更",
                  apply: (src) => setCanvasField(src, "fps", fps),
                });
              }}
            />
          </div>
        </div>

        <Switch
          label="ループ (loop)"
          checked={canvasInfo.loop}
          disabled={!editable}
          onChange={(next) =>
            onEdit({ label: "canvas.loop を変更", apply: (src) => setCanvasField(src, "loop", next) })
          }
        />
        <Switch
          label="シームレスタイル (tile)"
          checked={canvasInfo.tile}
          disabled={!editable}
          onChange={(next) =>
            onEdit({ label: "canvas.tile を変更", apply: (src) => setCanvasField(src, "tile", next) })
          }
        />
        <Switch
          label="半透明を許可 (allowSemiAlpha)"
          checked={canvasInfo.allowSemiAlpha}
          disabled={!editable}
          onChange={(next) =>
            onEdit({
              label: "canvas.allowSemiAlpha を変更",
              apply: (src) => setCanvasField(src, "allowSemiAlpha", next),
            })
          }
        />
      </Section>
    </aside>
  );
}
