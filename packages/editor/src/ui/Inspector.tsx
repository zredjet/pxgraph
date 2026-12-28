// グラフ画面の右インスペクタ。ノード定義（NODE_MAP）から入力・パラメータ欄を自動生成する（設計の柱 4）。

import {
  ALL_NODES,
  LAYER_BLEND_MODES,
  NODE_MAP,
  addLayer,
  connectInput,
  moveLayer,
  removeLayer,
  removeNode,
  renameNode,
  replaceNodeType,
  setLayerField,
  setNodeDisabled,
  setNodeValue,
  type JsonValue,
  type LayerBlendMode,
  type ParamDef,
} from "@pxgraph/core";
import { useEffect, useState } from "react";
import { Badge, Button, Switch } from "../aizome/components";
import type { GraphModel, RawNodeInfo } from "../model/graph";
import type { EditOp } from "../sync/document";
import { CopyIcon, PlusIcon, TrashIcon } from "./icons";

export interface InspectorProps {
  model: GraphModel;
  node: RawNodeInfo | null;
  editable: boolean;
  onEdit: (op: EditOp) => void;
  onSelectNode: (id: string | null) => void;
  onDuplicate: (id: string) => void;
}

const LAYER_MODES: readonly LayerBlendMode[] = LAYER_BLEND_MODES;

function isSimpleNumber(v: JsonValue | undefined): v is number {
  return typeof v === "number";
}

function ParamRow({
  nodeId,
  name,
  def,
  rawVal,
  paletteTokens,
  rampNames,
  editable,
  onEdit,
}: {
  nodeId: string;
  name: string;
  def: ParamDef;
  rawVal: JsonValue | undefined;
  paletteTokens: readonly string[];
  rampNames: readonly string[];
  editable: boolean;
  onEdit: (op: EditOp) => void;
}) {
  const isSet = rawVal !== undefined;
  const set = (value: JsonValue | undefined, mergeKey?: string) => {
    onEdit({
      label: `${nodeId}.${name} を変更`,
      node: nodeId,
      ...(mergeKey ? { mergeKey } : {}),
      apply: (src) => setNodeValue(src, nodeId, name, value),
    });
  };

  if (def.kind === "layers") return null;

  const header = (
    <div className="px-field__head">
      <div>
        <span className="px-field__label">{name}</span>{" "}
        <span className="px-field__key">{def.kind}</span>
      </div>
      {isSet && (
        <button
          type="button"
          className="px-caption"
          style={{ border: 0, background: "transparent", cursor: "pointer", padding: 0 }}
          disabled={!editable}
          onClick={() => set(undefined)}
          title="既定値へ戻す"
        >
          戻す
        </button>
      )}
    </div>
  );

  // int / number（数値のときはスライダー＋入力、式や tween/keys のときはテキスト入力）
  if (def.kind === "int" || def.kind === "number") {
    const isComplex = isSet && !isSimpleNumber(rawVal);
    if (isComplex) {
      const str = typeof rawVal === "string" ? rawVal : JSON.stringify(rawVal);
      return (
        <div className="px-field">
          {header}
          <input
            className="px-text-input px-text-input--mono"
            defaultValue={str}
            key={`${nodeId}:${name}:${str}`}
            disabled={!editable}
            onBlur={(e) => {
              const t = e.target.value.trim();
              if (!t) return set(undefined);
              if (/^-?\d+(?:\.\d+)?$/.test(t)) return set(Number(t));
              if (t.startsWith("{") || t.startsWith("[")) {
                try {
                  return set(JSON.parse(t) as JsonValue);
                } catch {
                  return;
                }
              }
              set(t);
            }}
          />
          <span className="px-caption">{def.doc}</span>
        </div>
      );
    }
    const val = isSimpleNumber(rawVal) ? rawVal : def.default;
    const step = def.kind === "int" ? 1 : 0.05;
    return (
      <div className="px-field">
        {header}
        <div className="px-row">
          {def.min !== undefined && def.max !== undefined && (
            <input
              type="range"
              className="px-slider"
              min={def.min}
              max={def.max}
              step={step}
              value={val}
              disabled={!editable}
              onChange={(e) => {
                const next = def.kind === "int" ? Math.round(Number(e.target.value)) : Number(e.target.value);
                set(next, `node:${nodeId}:${name}`);
              }}
            />
          )}
          <input
            type="number"
            className="px-num-input"
            step={step}
            value={val}
            disabled={!editable}
            aria-label={`${nodeId}.${name}`}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (!Number.isFinite(v)) return;
              set(def.kind === "int" ? Math.round(v) : v, `node:${nodeId}:${name}`);
            }}
          />
        </div>
        <span className="px-caption">{def.doc}</span>
      </div>
    );
  }

  if (def.kind === "bool") {
    const isExpr = isSet && typeof rawVal !== "boolean";
    if (isExpr) {
      const str = typeof rawVal === "string" ? rawVal : JSON.stringify(rawVal);
      return (
        <div className="px-field">
          {header}
          <input
            className="px-text-input px-text-input--mono"
            defaultValue={str}
            key={`${nodeId}:${name}:${str}`}
            disabled={!editable}
            onBlur={(e) => {
              const t = e.target.value.trim();
              if (t === "true") set(true);
              else if (t === "false") set(false);
              else if (t) set(t);
            }}
          />
        </div>
      );
    }
    const checked = typeof rawVal === "boolean" ? rawVal : def.default;
    return (
      <div className="px-field">
        <Switch label={name} description={def.doc} checked={checked} disabled={!editable} onChange={(next) => set(next)} />
      </div>
    );
  }

  if (def.kind === "enum") {
    const val = rawVal !== undefined ? rawVal : def.default;
    return (
      <div className="px-field">
        {header}
        <select
          className="px-select-sm"
          value={String(val)}
          disabled={!editable}
          aria-label={`${nodeId}.${name}`}
          onChange={(e) => {
            const match = def.options.find((v) => String(v) === e.target.value);
            if (match !== undefined) set(match);
          }}
        >
          {def.options.map((v) => (
            <option key={String(v)} value={String(v)}>
              {String(v)}
            </option>
          ))}
        </select>
        <span className="px-caption">{def.doc}</span>
      </div>
    );
  }

  if (def.kind === "vec2") {
    const arr = Array.isArray(rawVal) && rawVal.length === 2 ? rawVal : def.default;
    const simple = typeof arr[0] === "number" && typeof arr[1] === "number";
    if (simple) {
      return (
        <div className="px-field">
          {header}
          <div className="px-row">
            <span className="px-caption">X</span>
            <input
              type="number"
              className="px-num-input"
              value={arr[0] as number}
              disabled={!editable}
              onChange={(e) => {
                const x = Number(e.target.value);
                if (Number.isFinite(x)) set([x, arr[1] as number], `node:${nodeId}:${name}`);
              }}
            />
            <span className="px-caption">Y</span>
            <input
              type="number"
              className="px-num-input"
              value={arr[1] as number}
              disabled={!editable}
              onChange={(e) => {
                const y = Number(e.target.value);
                if (Number.isFinite(y)) set([arr[0] as number, y], `node:${nodeId}:${name}`);
              }}
            />
          </div>
          <span className="px-caption">{def.doc}</span>
        </div>
      );
    }
  }

  if (def.kind === "color") {
    const str = typeof rawVal === "string" ? rawVal : def.default ?? "";
    const isHex = /^#[0-9a-fA-F]{6}/.test(str);
    return (
      <div className="px-field">
        {header}
        <div className="px-row">
          <label className="px-pen-swatch" style={{ backgroundColor: isHex ? str.slice(0, 7) : "#666666" }}>
            <input
              type="color"
              value={isHex ? str.slice(0, 7) : "#888888"}
              disabled={!editable}
              onChange={(e) => set(e.target.value, `node:${nodeId}:${name}`)}
            />
          </label>
          <input
            className="px-text-input px-text-input--mono"
            list={`pal-${nodeId}-${name}`}
            defaultValue={str}
            key={`${nodeId}:${name}:${str}`}
            placeholder="#rrggbb / @palette"
            disabled={!editable}
            onBlur={(e) => {
              const t = e.target.value.trim();
              if (!t) set(undefined);
              else if (t !== str) set(t);
            }}
          />
          <datalist id={`pal-${nodeId}-${name}`}>
            {paletteTokens.map((tok) => (
              <option key={tok} value={tok} />
            ))}
          </datalist>
        </div>
        <span className="px-caption">{def.doc}</span>
      </div>
    );
  }

  if (def.kind === "ramp") {
    const str = typeof rawVal === "string" ? rawVal : rawVal !== undefined ? JSON.stringify(rawVal) : "";
    return (
      <div className="px-field">
        {header}
        <div className="px-row">
          <select
            className="px-select-sm"
            style={{ flex: 1 }}
            value={rampNames.includes(str) ? str : ""}
            disabled={!editable}
            onChange={(e) => {
              if (e.target.value) set(e.target.value);
            }}
          >
            <option value="">（ランプを選択 / 手入力）</option>
            {rampNames.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
        <input
          className="px-text-input px-text-input--mono"
          defaultValue={str}
          key={`${nodeId}:${name}:${str}`}
          placeholder="@ramp または ramp($c, 4)"
          disabled={!editable}
          onBlur={(e) => {
            const t = e.target.value.trim();
            if (!t) set(undefined);
            else if (t.startsWith("[")) {
              try {
                set(JSON.parse(t) as JsonValue);
              } catch {
                // ignore
              }
            } else if (t !== str) {
              set(t);
            }
          }}
        />
        <span className="px-caption">{def.doc}</span>
      </div>
    );
  }

  if (def.kind === "string") {
    const str = typeof rawVal === "string" ? rawVal : def.default;
    return (
      <div className="px-field">
        {header}
        <input
          className="px-text-input px-text-input--mono"
          defaultValue={str}
          key={`${nodeId}:${name}:${str}`}
          disabled={!editable}
          onBlur={(e) => {
            const t = e.target.value;
            if (t !== str) set(t);
          }}
        />
        <span className="px-caption">{def.doc}</span>
      </div>
    );
  }

  if (def.kind === "file") {
    const str = typeof rawVal === "string" ? rawVal : "";
    return (
      <div className="px-field">
        {header}
        <input
          className="px-text-input px-text-input--mono"
          defaultValue={str}
          key={`${nodeId}:${name}:${str}`}
          disabled={!editable}
          onBlur={(e) => {
            const t = e.target.value.trim();
            if (t && t !== str) set(t);
          }}
        />
        <span className="px-caption">{def.doc}</span>
      </div>
    );
  }

  if (def.kind === "gridRows") {
    const rows = Array.isArray(rawVal) ? rawVal.filter((x): x is string => typeof x === "string") : [];
    const joined = rows.join("\n");
    return (
      <div className="px-field">
        {header}
        <textarea
          className="px-textarea"
          defaultValue={joined}
          key={`${nodeId}:${name}:${joined}`}
          disabled={!editable}
          onBlur={(e) => {
            const lines = e.target.value
              .split(/\r?\n/)
              .map((l) => l.trimEnd())
              .filter((l) => l.length > 0);
            if (lines.length > 0 && lines.join("\n") !== joined) {
              set(lines);
            }
          }}
        />
        <span className="px-caption">{def.doc}</span>
      </div>
    );
  }

  // points / legend / pixels / perFramePixels / colorMap / complex vec2 → JSON 編集欄
  const jsonText = rawVal !== undefined ? JSON.stringify(rawVal) : "";
  return (
    <div className="px-field">
      {header}
      <textarea
        className="px-textarea"
        defaultValue={jsonText}
        key={`${nodeId}:${name}:${jsonText}`}
        placeholder="JSON 値"
        disabled={!editable}
        onBlur={(e) => {
          const t = e.target.value.trim();
          if (!t) return set(undefined);
          try {
            const parsed = JSON.parse(t) as JsonValue;
            if (JSON.stringify(parsed) !== jsonText) set(parsed);
          } catch {
            // 構文エラー中は無視
          }
        }}
      />
      <span className="px-caption">{def.doc}</span>
    </div>
  );
}

export function Inspector({ model, node, editable, onEdit, onSelectNode, onDuplicate }: InspectorProps) {
  const [renameErr, setRenameErr] = useState<string | null>(null);
  const [replaceErr, setReplaceErr] = useState<string | null>(null);

  useEffect(() => {
    setRenameErr(null);
    setReplaceErr(null);
  }, [node?.id]);

  if (!node) {
    return (
      <aside className="px-side px-side--inspector">
        <div className="px-head">
          <span className="px-field__label">インスペクタ</span>
        </div>
        <p className="px-empty">ノードをクリックすると、入力やパラメータをここで編集できます。</p>
      </aside>
    );
  }

  const def = NODE_MAP.get(node.type);
  const isOutput = node.type.startsWith("output.");
  const partInputNames = node.type.startsWith("part.")
    ? (model.partInputs[node.type.slice("part.".length)] ?? [])
    : [];
  const nonOutputNodes = model.rawNodes.filter((n) => n.id !== node.id && !n.type.startsWith("output."));
  const replaceableTypes = ALL_NODES.filter((d) => !d.type.startsWith("output."));
  const paletteTokens = model.paletteChips.map((c) => c.token);
  const rampNames = model.paletteItems
    .filter((p) => p.kind === "rampArray" || p.kind === "rampExpr")
    .map((p) => `@${p.name}`);

  return (
    <aside className="px-side px-side--inspector" data-testid="graph-inspector">
      <div className="px-head">
        <span className="px-field__label px-mono">{node.id}</span>
        <Badge tone="primary">{node.type}</Badge>
        <div className="px-grow" />
        {!isOutput && (
          <button
            type="button"
            className="px-icon-btn"
            title="ノードを複製"
            disabled={!editable}
            onClick={() => onDuplicate(node.id)}
          >
            <CopyIcon size={14} />
          </button>
        )}
        <button
          type="button"
          className="px-icon-btn"
          title="ノードを削除"
          disabled={!editable}
          onClick={() => {
            onEdit({
              label: `ノード "${node.id}" を削除`,
              node: node.id,
              apply: (src) => removeNode(src, node.id),
            });
            onSelectNode(null);
          }}
        >
          <TrashIcon size={14} />
        </button>
      </div>

      <div className="px-sec__body">
        {def && <p className="px-caption">{def.summary}</p>}

        {/* ID リネーム */}
        <div className="px-field">
          <span className="px-field__label">ノード ID</span>
          <input
            className="px-text-input px-text-input--mono"
            defaultValue={node.id}
            key={`id:${node.id}`}
            disabled={!editable}
            aria-label="ノード ID"
            onBlur={(e) => {
              const next = e.target.value.trim();
              setRenameErr(null);
              if (!next || next === node.id) return;
              try {
                onEdit({
                  label: `ノード "${node.id}" を "${next}" へ改名`,
                  apply: (src) => renameNode(src, node.id, next),
                });
                onSelectNode(next);
              } catch (err) {
                setRenameErr(err instanceof Error ? err.message : String(err));
              }
            }}
          />
          {renameErr && (
            <span className="px-caption" style={{ color: "var(--danger)" }}>
              {renameErr}
            </span>
          )}
        </div>

        {/* Phase 35: ノード非破壊バイパス (disabled) */}
        {!isOutput && (
          <div className="px-field" data-testid="inspector-disabled-toggle">
            <Switch
              label="バイパス (disabled / M キー)"
              description="ON にすると接続を保ったままこのノードを素通り（生成系は透明）にします"
              checked={node.disabled}
              disabled={!editable}
              onChange={(next) =>
                onEdit({
                  label: `ノード "${node.id}" を${next ? "バイパス" : "有効化"}`,
                  node: node.id,
                  apply: (src) => setNodeDisabled(src, node.id, next),
                })
              }
            />
          </div>
        )}

        {/* Phase 35: ノード種類差し替え (replaceNodeType) */}
        {!isOutput && (
          <div className="px-field">
            <span className="px-field__label">ノード種類を差し替え</span>
            <select
              className="px-select-sm px-mono"
              value={NODE_MAP.has(node.type) ? node.type : ""}
              disabled={!editable}
              aria-label="ノード種類を差し替え"
              data-testid="inspector-replace-type"
              onChange={(e) => {
                const nextType = e.target.value;
                setReplaceErr(null);
                if (!nextType || nextType === node.type) return;
                try {
                  onEdit({
                    label: `ノード "${node.id}" を ${nextType} へ差し替え`,
                    node: node.id,
                    apply: (src) => replaceNodeType(src, node.id, nextType),
                  });
                } catch (err) {
                  setReplaceErr(err instanceof Error ? err.message : String(err));
                }
              }}
            >
              {!NODE_MAP.has(node.type) && <option value="">{node.type}（部品インスタンス）</option>}
              {replaceableTypes.map((d) => (
                <option key={d.type} value={d.type}>
                  {d.type}
                </option>
              ))}
            </select>
            {replaceErr && (
              <span className="px-caption" style={{ color: "var(--danger)" }}>
                {replaceErr}
              </span>
            )}
          </div>
        )}

        {/* comment */}
        <div className="px-field">
          <span className="px-field__label">メモ (comment)</span>
          <input
            className="px-text-input"
            defaultValue={typeof node.raw.comment === "string" ? node.raw.comment : ""}
            key={`comment:${node.id}:${String(node.raw.comment ?? "")}`}
            placeholder="任意のメモ"
            disabled={!editable}
            onBlur={(e) => {
              const v = e.target.value.trim();
              const prev = typeof node.raw.comment === "string" ? node.raw.comment : "";
              if (v !== prev) {
                onEdit({
                  label: `${node.id}.comment を変更`,
                  node: node.id,
                  apply: (src) => setNodeValue(src, node.id, "comment", v || undefined),
                });
              }
            }}
          />
        </div>

        {/* 単一入力ポート（組み込みノード・part.* インスタンス両対応、コンパイル失敗時も raw 宣言から復旧可） */}
        {((def && Object.keys(def.inputs).length > 0) || partInputNames.length > 0) && (
          <div className="px-field">
            <span className="px-field__label">入力</span>
            {(def
              ? Object.entries(def.inputs).map(([inName, spec]) => ({ inName, required: !spec.optional }))
              : partInputNames.map((inName) => ({ inName, required: true }))
            ).map(({ inName, required }) => (
              <div key={inName} className="px-row">
                <span className="px-field__key" style={{ width: 52 }}>
                  {inName}
                  {required ? "*" : ""}
                </span>
                <select
                  className="px-select-sm"
                  style={{ flex: 1 }}
                  value={node.inputs[inName] ?? ""}
                  disabled={!editable}
                  aria-label={`入力 ${inName}`}
                  onChange={(e) => {
                    const srcId = e.target.value || null;
                    try {
                      onEdit({
                        label: `${node.id}.${inName} の接続を変更`,
                        node: node.id,
                        apply: (src) => connectInput(src, node.id, inName, srcId),
                      });
                    } catch {
                      // 循環接続などは拒否
                    }
                  }}
                >
                  <option value="">（未接続）</option>
                  {nonOutputNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.id} ({n.type})
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        )}

        {/* composite.layers のレイヤー合成エディタ */}
        {node.type === "composite.layers" && (
          <div className="px-field">
            <div className="px-field__head">
              <span className="px-field__label">レイヤー ({node.layers.length})</span>
              {nonOutputNodes.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!editable}
                  onClick={() => {
                    const candidate = nonOutputNodes[0]!.id;
                    try {
                      onEdit({
                        label: `${node.id} にレイヤーを追加`,
                        node: node.id,
                        apply: (src) => addLayer(src, node.id, candidate),
                      });
                    } catch {
                      // 循環などは無視
                    }
                  }}
                >
                  <PlusIcon size={13} /> 追加
                </Button>
              )}
            </div>
            {node.layers.map((layer) => (
              <div key={layer.index} className="px-layer-card">
                <div className="px-row">
                  <select
                    className="px-select-sm"
                    style={{ flex: 1 }}
                    value={layer.in}
                    disabled={!editable}
                    onChange={(e) => {
                      try {
                        onEdit({
                          label: `${node.id} レイヤー ${layer.index} の接続を変更`,
                          node: node.id,
                          apply: (src) => setLayerField(src, node.id, layer.index, "in", e.target.value),
                        });
                      } catch {
                        // ignore
                      }
                    }}
                  >
                    {nonOutputNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.id}
                      </option>
                    ))}
                  </select>
                  <select
                    className="px-select-sm"
                    value={layer.mode}
                    disabled={!editable}
                    data-testid="layer-blend-mode"
                    onChange={(e) =>
                      onEdit({
                        label: `${node.id} レイヤー ${layer.index} の合成モードを変更`,
                        node: node.id,
                        apply: (src) => setLayerField(src, node.id, layer.index, "mode", e.target.value),
                      })
                    }
                  >
                    {LAYER_MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="px-row">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!editable || layer.index === 0}
                    onClick={() =>
                      onEdit({
                        label: "レイヤーを上へ移動",
                        node: node.id,
                        apply: (src) => moveLayer(src, node.id, layer.index, layer.index - 1),
                      })
                    }
                  >
                    ↑
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!editable || layer.index === node.layers.length - 1}
                    onClick={() =>
                      onEdit({
                        label: "レイヤーを下へ移動",
                        node: node.id,
                        apply: (src) => moveLayer(src, node.id, layer.index, layer.index + 1),
                      })
                    }
                  >
                    ↓
                  </Button>
                  <div className="px-grow" />
                  <button
                    type="button"
                    className="px-icon-btn"
                    title="レイヤーを削除"
                    disabled={!editable}
                    onClick={() =>
                      onEdit({
                        label: `${node.id} レイヤー ${layer.index} を削除`,
                        node: node.id,
                        apply: (src) => removeLayer(src, node.id, layer.index),
                      })
                    }
                  >
                    <TrashIcon size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* パラメータ群 */}
        {def &&
          Object.entries(def.params).map(([pName, pDef]) => (
            <ParamRow
              key={pName}
              nodeId={node.id}
              name={pName}
              def={pDef}
              rawVal={node.raw[pName]}
              paletteTokens={paletteTokens}
              rampNames={rampNames}
              editable={editable}
              onEdit={onEdit}
            />
          ))}
      </div>
    </aside>
  );
}
