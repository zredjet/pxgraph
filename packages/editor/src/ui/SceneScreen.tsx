// Phase 16: GUI v3 ライブ 2D シーンエディタ（Scene Studio）。
// *.scene.px.json をライブ合成プレビューし、時間帯ライティング・時代ルック・
// エンティティ座標のドラッグ / 数値直接編集（CST 最小差分書き戻し）を提供する。

import {
  LOOK_PRESETS,
  type LookPreset,
  type SceneEntitySummary,
  type SceneFileEntry,
  type SceneRenderResponse,
} from "@pxgraph/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button } from "../aizome/components";
import type { Transport } from "../sync/transport";
import { PauseIcon, PlayIcon } from "./icons";

type LightingPreset = "day" | "sunset" | "twilight" | "midnight";

const PRESET_OPTIONS: readonly { id: LightingPreset; label: string }[] = [
  { id: "day", label: "昼 (day)" },
  { id: "sunset", label: "夕暮 (sunset)" },
  { id: "twilight", label: "黄昏 (twilight)" },
  { id: "midnight", label: "深夜 (midnight)" },
];

export interface SceneScreenProps {
  transport: Transport;
}

export function SceneScreen({ transport }: SceneScreenProps) {
  const [scenes, setScenes] = useState<SceneFileEntry[]>([]);
  const [selectedFile, setSelectedFile] = useState<string>("");
  const [preset, setPreset] = useState<LightingPreset>("day");
  const [look, setLook] = useState<LookPreset>("none");
  const [data, setData] = useState<SceneRenderResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [selectedEntity, setSelectedEntity] = useState<number | null>(null);
  const [showPins, setShowPins] = useState(true);
  const [dragState, setDragState] = useState<{ index: number; x: number; y: number } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const loadList = useCallback(async () => {
    if (!transport.listScenes) return;
    try {
      const res = await transport.listScenes();
      setScenes(res.scenes);
      if (res.scenes.length > 0 && !selectedFile) {
        setSelectedFile(res.scenes[0]!.file);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [transport, selectedFile]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const refreshScene = useCallback(
    async (file: string, p: LightingPreset, l: LookPreset) => {
      if (!file || !transport.renderScene) return;
      setLoading(true);
      setError(null);
      try {
        const res = await transport.renderScene({ file, preset: p, look: l });
        setData(res);
        setFrame(0);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [transport],
  );

  useEffect(() => {
    if (selectedFile) void refreshScene(selectedFile, preset, look);
  }, [selectedFile, preset, look, refreshScene]);

  useEffect(() => {
    if (!playing || !data || data.frames.length <= 1) return;
    const ms = Math.max(40, Math.round(1000 / Math.max(1, data.fps)));
    const id = window.setInterval(() => {
      setFrame((f) => (f + 1) % data.frames.length);
    }, ms);
    return () => window.clearInterval(id);
  }, [playing, data]);

  const commitMove = async (index: number, x: number, y: number) => {
    if (!selectedFile || !transport.moveSceneEntity) return;
    setLoading(true);
    setError(null);
    try {
      const next = await transport.moveSceneEntity({
        file: selectedFile,
        entityIndex: index,
        x: Math.round(x),
        y: Math.round(y),
        preset,
        look,
      });
      setData(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const clientToScenePx = (clientX: number, clientY: number): [number, number] | null => {
    if (!stageRef.current || !data) return null;
    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const sx = Math.round(((clientX - rect.left) / rect.width) * data.width);
    const sy = Math.round(((clientY - rect.top) / rect.height) * data.height);
    return [Math.max(0, Math.min(data.width, sx)), Math.max(0, Math.min(data.height, sy))];
  };

  const activeEntity: SceneEntitySummary | null =
    data && selectedEntity !== null ? (data.entities[selectedEntity] ?? null) : null;

  const zoom = data ? Math.max(1, Math.min(3, Math.floor(640 / Math.max(1, data.width)))) : 2;

  return (
    <div className="px-scene" data-testid="scene-studio">
      <div className="px-stage">
        <div className="px-head">
          <label className="px-row" style={{ gap: 6 }}>
            <span className="px-caption">シーン:</span>
            <select
              className="px-select-sm px-mono"
              value={selectedFile}
              onChange={(e) => {
                setSelectedEntity(null);
                setSelectedFile(e.target.value);
              }}
              data-testid="scene-select"
            >
              {scenes.length === 0 && <option value="">（*.scene.px.json なし）</option>}
              {scenes.map((s) => (
                <option key={s.file} value={s.file}>
                  {s.file}
                </option>
              ))}
            </select>
          </label>

          <div className="px-segment" role="group" aria-label="時間帯ライティング">
            {PRESET_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={preset === opt.id}
                onClick={() => setPreset(opt.id)}
                data-testid={`scene-preset-${opt.id}`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="px-row" style={{ gap: 4 }}>
            <span className="px-caption">ルック:</span>
            <select
              className="px-select-sm"
              value={look}
              onChange={(e) => setLook(e.target.value as LookPreset)}
              data-testid="scene-look"
            >
              {LOOK_PRESETS.map((lk) => (
                <option key={lk} value={lk}>
                  {lk}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className="px-toggle-btn"
            aria-pressed={showPins}
            onClick={() => setShowPins((v) => !v)}
            data-testid="scene-toggle-pins"
          >
            エンティティピン
          </button>

          {data && data.frames.length > 1 && (
            <Button
              size="sm"
              variant={playing ? "primary" : "secondary"}
              onClick={() => setPlaying((v) => !v)}
              data-testid="scene-play-btn"
            >
              {playing ? <PauseIcon size={13} /> : <PlayIcon size={13} />}
              <span style={{ marginLeft: 4 }}>
                F{(frame % data.frames.length) + 1}/{data.frames.length}
              </span>
            </Button>
          )}

          <div className="px-grow" />
          {data && (
            <Badge tone="neutral">
              {data.width}×{data.height} • {data.entities.length}体 • {data.lightsCount}光源 • {data.renderMs}ms
            </Badge>
          )}
        </div>

        <div className="px-view" data-bg="dark">
          {error ? (
            <p className="px-empty">シーンエラー: {error}</p>
          ) : scenes.length === 0 ? (
            <p className="px-empty">
              このフォルダまたは scenes/ サブフォルダに *.scene.px.json が見つかりません。
            </p>
          ) : !data ? (
            <p className="px-empty">{loading ? "シーンを合成中…" : "シーンを選択してください。"}</p>
          ) : (
            <div
              ref={stageRef}
              className="px-canvas-frame"
              data-testid="scene-stage"
              style={{
                width: `${data.width * zoom}px`,
                height: `${data.height * zoom}px`,
                position: "relative",
              }}
              onPointerMove={(e) => {
                if (!dragState) return;
                const pt = clientToScenePx(e.clientX, e.clientY);
                if (pt) setDragState({ ...dragState, x: pt[0], y: pt[1] });
              }}
              onPointerUp={() => {
                if (!dragState) return;
                const { index, x, y } = dragState;
                setDragState(null);
                void commitMove(index, x, y);
              }}
            >
              <img
                src={data.frames[frame % data.frames.length]}
                alt={data.file}
                className="px-pixel-canvas"
                style={{ width: "100%", height: "100%", display: "block", userSelect: "none", pointerEvents: "none" }}
                draggable={false}
              />
              {showPins && (
                <svg
                  className="px-overlay-svg"
                  viewBox={`0 0 ${data.width} ${data.height}`}
                  preserveAspectRatio="none"
                >
                  {data.entities.map((ent) => {
                    const isDrag = dragState?.index === ent.index;
                    const px = isDrag ? dragState.x : ent.x;
                    const py = isDrag ? dragState.y : ent.y;
                    const isSel = selectedEntity === ent.index;
                    return (
                      <g key={`${ent.id}-${ent.index}`}>
                        <circle
                          cx={px}
                          cy={py}
                          r={isSel ? 5 : 3.5}
                          fill={isSel ? "#5fcde4" : "#feae34"}
                          stroke="#10131d"
                          strokeWidth={1.2}
                          style={{ pointerEvents: "auto", cursor: "grab" }}
                          data-testid={`scene-entity-pin-${ent.id}`}
                          onPointerDown={(ev) => {
                            ev.stopPropagation();
                            setSelectedEntity(ent.index);
                            setDragState({ index: ent.index, x: ent.x, y: ent.y });
                          }}
                        />
                        {isSel && (
                          <text
                            x={px + 6}
                            y={py - 4}
                            fill="#ffffff"
                            fontSize={7}
                            fontFamily="monospace"
                            stroke="#0f121b"
                            strokeWidth={1.5}
                            paintOrder="stroke"
                          >
                            {ent.id} ({px},{py})
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 右サイドバー: シーンエンティティ一覧 & 座標直接編集 */}
      <aside className="px-side">
        <section>
          <div className="px-sec__head">
            <span className="px-sec__toggle">
              配置エンティティ ({data?.entities.length ?? 0})
            </span>
          </div>
          <div className="px-sec__body">
            {!data || data.entities.length === 0 ? (
              <p className="px-caption">エンティティはありません。</p>
            ) : (
              <div className="px-scene-list">
                {data.entities.map((ent) => (
                  <button
                    key={`${ent.id}-${ent.index}`}
                    type="button"
                    className={`px-scene-item${selectedEntity === ent.index ? " is-selected" : ""}`}
                    onClick={() => setSelectedEntity(ent.index)}
                    data-testid={`scene-entity-row-${ent.id}`}
                  >
                    <span className="px-mono">{ent.id}</span>
                    <span className="px-caption px-mono">
                      ({ent.x}, {ent.y})
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        {activeEntity && (
          <section data-testid="scene-entity-inspector">
            <div className="px-sec__head">
              <span className="px-sec__toggle">座標編集: {activeEntity.id}</span>
            </div>
            <div className="px-sec__body">
              <div className="px-caption px-mono" style={{ marginBottom: 8 }}>
                {activeEntity.graph}
              </div>
              <div className="px-row" style={{ gap: 8 }}>
                <label className="px-row" style={{ gap: 4 }}>
                  <span className="px-caption">X</span>
                  <input
                    type="number"
                    className="px-num-input"
                    value={activeEntity.x}
                    data-testid="scene-entity-x"
                    onChange={(e) => {
                      const nx = Number(e.target.value);
                      if (Number.isFinite(nx)) void commitMove(activeEntity.index, nx, activeEntity.y);
                    }}
                  />
                </label>
                <label className="px-row" style={{ gap: 4 }}>
                  <span className="px-caption">Y</span>
                  <input
                    type="number"
                    className="px-num-input"
                    value={activeEntity.y}
                    data-testid="scene-entity-y"
                    onChange={(e) => {
                      const ny = Number(e.target.value);
                      if (Number.isFinite(ny)) void commitMove(activeEntity.index, activeEntity.x, ny);
                    }}
                  />
                </label>
              </div>
              <p className="px-caption" style={{ marginTop: 8 }}>
                ステージ上の黄色ピンをドラッグ、または X/Y を変更すると CST 最小差分で {selectedFile} へ保存され即時再合成されます。
              </p>
            </div>
          </section>
        )}
      </aside>
    </div>
  );
}
