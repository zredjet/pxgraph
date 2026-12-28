// Phase 16 + Phase 36: GUI ライブ 2D シーンエディタ（Scene Studio）。
// *.scene.px.json をライブ合成プレビューし、時間帯ライティング・時代ルックに加えて、
// 3 つの直接編集モードを提供する：
// 1. エンティティ移動（ドラッグ / 数値直接編集 → PUT /api/scene/entity）
// 2. タイル直接ペイント（オートタイル47/16 セルクリック＆ドラッグ塗り → PUT /api/scene/tile）
// 3. 光源ドラッグ（HD-2D 点光源ピン直接ドラッグ / 数値編集 → PUT /api/scene/light）

import {
  LOOK_PRESETS,
  type LookPreset,
  type SceneEntitySummary,
  type SceneFileEntry,
  type SceneLightSummary,
  type SceneRenderResponse,
  type SceneTilemapSummary,
} from "@pxgraph/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Badge, Button } from "../aizome/components";
import type { Transport } from "../sync/transport";
import { PauseIcon, PlayIcon, SunIcon } from "./icons";

type LightingPreset = "day" | "sunset" | "twilight" | "midnight";
type SceneTool = "entity" | "tile" | "light";

const PRESET_OPTIONS: readonly { id: LightingPreset; label: string }[] = [
  { id: "day", label: "昼 (day)" },
  { id: "sunset", label: "夕暮 (sunset)" },
  { id: "twilight", label: "黄昏 (twilight)" },
  { id: "midnight", label: "深夜 (midnight)" },
];

export interface SceneScreenProps {
  transport: Transport;
}

/** 途中入力（空文字・負号）と Escape キャンセルを安全に扱う数値入力（単一コミット経路）。 */
function CoordInput({
  label,
  value,
  testId,
  onCommit,
}: {
  label: string;
  value: number;
  testId: string;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const timerRef = useRef<number | null>(null);
  const skipBlurRef = useRef(false);
  const lastCommittedRef = useRef(value);

  useEffect(() => {
    lastCommittedRef.current = value;
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const cancelTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const commitValue = (raw: string) => {
    cancelTimer();
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed === "-") {
      setDraft(String(lastCommittedRef.current));
      return;
    }
    const n = Math.round(Number(trimmed));
    if (!Number.isFinite(n)) {
      setDraft(String(lastCommittedRef.current));
      return;
    }
    setDraft(String(n));
    if (n !== lastCommittedRef.current) {
      lastCommittedRef.current = n;
      onCommit(n);
    }
  };

  return (
    <label className="px-row" style={{ gap: 4 }}>
      <span className="px-caption">{label}</span>
      <input
        type="number"
        className="px-num-input"
        value={draft}
        data-testid={testId}
        onFocus={() => {
          skipBlurRef.current = false;
          setFocused(true);
        }}
        onChange={(e) => {
          const nextRaw = e.target.value;
          setDraft(nextRaw);
          cancelTimer();
          const trimmed = nextRaw.trim();
          if (trimmed !== "" && trimmed !== "-") {
            const n = Math.round(Number(trimmed));
            if (Number.isFinite(n)) {
              timerRef.current = window.setTimeout(() => {
                timerRef.current = null;
                if (n !== lastCommittedRef.current) {
                  lastCommittedRef.current = n;
                  onCommit(n);
                }
              }, 80);
            }
          }
        }}
        onBlur={(e) => {
          setFocused(false);
          if (skipBlurRef.current) {
            skipBlurRef.current = false;
            return;
          }
          commitValue(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            skipBlurRef.current = true;
            commitValue((e.target as HTMLInputElement).value);
            (e.target as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancelTimer();
            skipBlurRef.current = true;
            setDraft(String(lastCommittedRef.current));
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
    </label>
  );
}

/** タイルマップの legend から消しゴム文字を解決する（null 値を持つキーを優先、"." が地形に割り当てられていれば無効）。 */
function resolveEraserChar(tm: SceneTilemapSummary | null): string | null {
  if (!tm) return null;
  for (const [ch, val] of Object.entries(tm.legend)) {
    if (val === null) return ch;
  }
  if (!("." in tm.legend)) return ".";
  return null;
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

  // Phase 36: 3 ツールモード（エンティティ / タイル塗り / 光源）
  const [tool, setTool] = useState<SceneTool>("entity");
  const [selectedEntity, setSelectedEntity] = useState<number | null>(null);
  const [selectedLight, setSelectedLight] = useState<number | null>(null);
  // selectedTilemap は z ソート後の添字ではなく元 JSON の sourceIndex (`tm.index`) を保持する
  const [selectedTilemap, setSelectedTilemap] = useState<number>(0);
  const [brushChar, setBrushChar] = useState<string>("#");
  const [showPins, setShowPins] = useState(true);

  const [dragEntity, setDragEntity] = useState<{
    file: string;
    index: number;
    startX: number;
    startY: number;
    x: number;
    y: number;
    downClientX: number;
    downClientY: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
    pointerId: number;
  } | null>(null);
  const [dragLight, setDragLight] = useState<{
    file: string;
    index: number;
    startX: number;
    startY: number;
    x: number;
    y: number;
    downClientX: number;
    downClientY: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
    pointerId: number;
  } | null>(null);
  const [hoverTile, setHoverTile] = useState<{ tx: number; ty: number } | null>(null);
  const [paintingStroke, setPaintingStroke] = useState<{
    file: string;
    tilemapIndex: number;
    ch: string;
    pointerId: number;
  } | null>(null);
  const [pendingTileEdits, setPendingTileEdits] = useState<Map<string, { tx: number; ty: number; ch: string }>>(() => new Map());

  const pendingTileEditsRef = useRef<Map<string, { tx: number; ty: number; ch: string }>>(new Map());
  const stageRef = useRef<HTMLDivElement>(null);
  const reqIdRef = useRef(0);
  const lastSceneFileRef = useRef<string>("");
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const latestCoordsRef = useRef<{
    entities: Map<number, { x: number; y: number }>;
    lights: Map<number, { x: number; y: number }>;
  }>({ entities: new Map(), lights: new Map() });

  const clearInteractions = useCallback(() => {
    setDragEntity(null);
    setDragLight(null);
    setPaintingStroke(null);
    pendingTileEditsRef.current = new Map();
    setPendingTileEdits(new Map());
  }, []);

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

  const syncCoordCache = useCallback((res: SceneRenderResponse) => {
    latestCoordsRef.current.entities = new Map(res.entities.map((e) => [e.index, { x: e.x, y: e.y }]));
    latestCoordsRef.current.lights = new Map(res.lights.map((l) => [l.index, { x: l.x, y: l.y }]));
  }, []);

  const applySceneData = useCallback(
    (res: SceneRenderResponse, isFileSwitch: boolean) => {
      setData(res);
      syncCoordCache(res);
      setTool((cur) => {
        if (cur === "tile" && res.tilemaps.length === 0) return "entity";
        if (cur === "light" && res.lights.length === 0) return "entity";
        return cur;
      });
      if (isFileSwitch) {
        setFrame(0);
        if (res.tilemaps.length > 0) {
          const prefTm = res.tilemaps[res.tilemaps.length - 1]!;
          setSelectedTilemap(prefTm.index);
          const nonEmpty = Object.entries(prefTm.legend).find(([, v]) => v !== null)?.[0];
          if (nonEmpty) setBrushChar(nonEmpty);
        }
      } else {
        setSelectedTilemap((prev) => {
          if (res.tilemaps.length === 0) return 0;
          return res.tilemaps.some((tm) => tm.index === prev) ? prev : res.tilemaps[res.tilemaps.length - 1]!.index;
        });
      }
    },
    [syncCoordCache],
  );

  const refreshScene = useCallback(
    async (file: string, p: LightingPreset, l: LookPreset) => {
      if (!file || !transport.renderScene) return;
      const isFileSwitch = file !== lastSceneFileRef.current;
      if (isFileSwitch) {
        lastSceneFileRef.current = file;
        clearInteractions();
        setData(null);
      }
      const reqId = ++reqIdRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await transport.renderScene({ file, preset: p, look: l });
        if (reqId !== reqIdRef.current) return;
        applySceneData(res, isFileSwitch);
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqId === reqIdRef.current) setLoading(false);
      }
    },
    [transport, applySceneData, clearInteractions],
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

  const activeTilemap: SceneTilemapSummary | null =
    data ? (data.tilemaps.find((tm) => tm.index === selectedTilemap) ?? data.tilemaps[0] ?? null) : null;
  const eraserChar = resolveEraserChar(activeTilemap);

  // タイルマップ切替時に brushChar が legend に無ければ最初の有効ブラシへ合わせる
  useEffect(() => {
    if (!activeTilemap) return;
    const allowed = new Set<string>(Object.keys(activeTilemap.legend));
    if (eraserChar !== null) allowed.add(eraserChar);
    if (!allowed.has(brushChar)) {
      const firstValid = Object.entries(activeTilemap.legend).find(([, v]) => v !== null)?.[0] ?? eraserChar ?? "";
      if (firstValid) setBrushChar(firstValid);
    }
  }, [activeTilemap, brushChar, eraserChar]);

  const enqueueMutation = (fn: () => Promise<void>) => {
    writeQueueRef.current = writeQueueRef.current.then(fn, fn);
  };

  const commitMoveEntity = (targetFile: string, index: number, nextX: number | null, nextY: number | null) => {
    if (!transport.moveSceneEntity || !data || data.file !== targetFile) return;
    const prev = latestCoordsRef.current.entities.get(index);
    const rx = Math.round(nextX ?? prev?.x ?? 0);
    const ry = Math.round(nextY ?? prev?.y ?? 0);
    latestCoordsRef.current.entities.set(index, { x: rx, y: ry });
    setData((cur) =>
      cur && cur.file === targetFile
        ? { ...cur, entities: cur.entities.map((e) => (e.index === index ? { ...e, x: rx, y: ry } : e)) }
        : cur,
    );

    enqueueMutation(async () => {
      if (!transport.moveSceneEntity) return;
      const reqId = ++reqIdRef.current;
      setLoading(true);
      setError(null);
      try {
        const next = await transport.moveSceneEntity({
          file: targetFile,
          entityIndex: index,
          x: rx,
          y: ry,
          preset,
          look,
        });
        if (reqId === reqIdRef.current && targetFile === lastSceneFileRef.current) {
          applySceneData(next, false);
        }
      } catch (err) {
        if (reqId === reqIdRef.current) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqId === reqIdRef.current) setLoading(false);
      }
    });
  };

  const commitMoveLight = (targetFile: string, index: number, nextX: number | null, nextY: number | null) => {
    if (!transport.moveSceneLight || !data || data.file !== targetFile) return;
    const prev = latestCoordsRef.current.lights.get(index);
    const rx = Math.round(nextX ?? prev?.x ?? 0);
    const ry = Math.round(nextY ?? prev?.y ?? 0);
    latestCoordsRef.current.lights.set(index, { x: rx, y: ry });
    setData((cur) =>
      cur && cur.file === targetFile
        ? { ...cur, lights: cur.lights.map((lt) => (lt.index === index ? { ...lt, x: rx, y: ry } : lt)) }
        : cur,
    );

    enqueueMutation(async () => {
      if (!transport.moveSceneLight) return;
      const reqId = ++reqIdRef.current;
      setLoading(true);
      setError(null);
      try {
        const next = await transport.moveSceneLight({
          file: targetFile,
          lightIndex: index,
          x: rx,
          y: ry,
          preset,
          look,
        });
        if (reqId === reqIdRef.current && targetFile === lastSceneFileRef.current) {
          applySceneData(next, false);
        }
      } catch (err) {
        if (reqId === reqIdRef.current) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqId === reqIdRef.current) setLoading(false);
      }
    });
  };

  const commitTileStroke = (targetFile: string, tilemapIndex: number, edits: ReadonlyArray<{ tx: number; ty: number; ch: string }>) => {
    if (!transport.paintSceneTile || !data || data.file !== targetFile || edits.length === 0) return;
    enqueueMutation(async () => {
      if (!transport.paintSceneTile) return;
      const reqId = ++reqIdRef.current;
      setLoading(true);
      setError(null);
      try {
        let lastRes: SceneRenderResponse | null = null;
        // 256 セル上限に合わせて安全にチャンク分割送信
        for (let offset = 0; offset < edits.length; offset += 256) {
          const chunk = edits.slice(offset, offset + 256);
          lastRes = await transport.paintSceneTile({
            file: targetFile,
            tilemapIndex,
            edits: chunk,
            preset,
            look,
          });
        }
        if (lastRes && reqId === reqIdRef.current && targetFile === lastSceneFileRef.current) {
          applySceneData(lastRes, false);
        }
      } catch (err) {
        if (reqId === reqIdRef.current) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqId === reqIdRef.current) setLoading(false);
      }
    });
  };

  const curFrameIdx = data && data.frames.length > 0 ? frame % data.frames.length : 0;
  const camOffset = data?.camera?.[curFrameIdx] ?? [0, 0];
  const camX = camOffset[0];
  const camY = camOffset[1];

  const clientToWorldPx = (clientX: number, clientY: number): [number, number] | null => {
    if (!stageRef.current || !data) return null;
    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const screenX = ((clientX - rect.left) / rect.width) * data.width;
    const screenY = ((clientY - rect.top) / rect.height) * data.height;
    return [Math.round(screenX + camX), Math.round(screenY + camY)];
  };

  const clientToTileCell = (clientX: number, clientY: number): { tx: number; ty: number } | null => {
    if (!data || !activeTilemap || !stageRef.current) return null;
    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const worldX = ((clientX - rect.left) / rect.width) * data.width + camX;
    const worldY = ((clientY - rect.top) / rect.height) * data.height + camY;
    const ts = Math.max(1, data.tileSize);
    const tx = Math.floor((worldX - activeTilemap.offsetX) / ts);
    const ty = Math.floor((worldY - activeTilemap.offsetY) / ts);
    if (ty < 0 || ty >= activeTilemap.rows.length) return null;
    const rowLen = activeTilemap.rows[ty]?.length ?? 0;
    if (tx < 0 || tx >= rowLen) return null;
    return { tx, ty };
  };

  const recordTileEdit = (cell: { tx: number; ty: number }, ch: string) => {
    const next = new Map(pendingTileEditsRef.current);
    next.set(`${cell.tx},${cell.ty}`, { tx: cell.tx, ty: cell.ty, ch });
    pendingTileEditsRef.current = next;
    setPendingTileEdits(next);
  };

  const activeEntity: SceneEntitySummary | null =
    data && selectedEntity !== null ? (data.entities[selectedEntity] ?? null) : null;
  const activeLight: SceneLightSummary | null =
    data && selectedLight !== null ? (data.lights[selectedLight] ?? null) : null;

  const zoom = data ? Math.max(1, Math.min(3, Math.floor(640 / Math.max(1, data.width)))) : 2;
  const tmRows = activeTilemap?.rows.length ?? 0;
  const tmMaxCols = activeTilemap ? activeTilemap.rows.reduce((m, r) => Math.max(m, r.length), 0) : 0;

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
                clearInteractions();
                setSelectedEntity(null);
                setSelectedLight(null);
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

          {/* Phase 36: 3 ツール切替（エンティティ移動 / タイル直接ペイント / 光源ドラッグ） */}
          <div className="px-segment" role="group" aria-label="シーン編集ツール">
            <button
              type="button"
              aria-pressed={tool === "entity"}
              onClick={() => {
                clearInteractions();
                setTool("entity");
              }}
              data-testid="scene-tool-entity"
            >
              エンティティ
            </button>
            <button
              type="button"
              aria-pressed={tool === "tile"}
              onClick={() => {
                clearInteractions();
                setTool("tile");
              }}
              disabled={!data || data.tilemaps.length === 0}
              data-testid="scene-tool-tile"
            >
              タイル塗り
            </button>
            <button
              type="button"
              aria-pressed={tool === "light"}
              onClick={() => {
                clearInteractions();
                setTool("light");
              }}
              disabled={!data || data.lights.length === 0}
              data-testid="scene-tool-light"
            >
              <SunIcon size={13} /> 光源
            </button>
          </div>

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
            ピン表示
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
                F{curFrameIdx + 1}/{data.frames.length}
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

        {/* 編集エラーはステージを消さず上部に閉じられるバナーとして表示 */}
        {error && data && (
          <div style={{ padding: "6px 12px" }}>
            <Alert tone="danger" title="シーン操作エラー" onClose={() => setError(null)}>
              <span data-testid="scene-error-banner">{error}</span>
            </Alert>
          </div>
        )}

        {/* Phase 36: タイル直接ペイント選択バー */}
        {tool === "tile" && data && activeTilemap && (
          <div className="px-scene-tilebar" data-testid="scene-tile-bar">
            <label className="px-row" style={{ gap: 6 }}>
              <span className="px-caption">対象レイヤー:</span>
              <select
                className="px-select-sm px-mono"
                value={activeTilemap.index}
                onChange={(e) => setSelectedTilemap(Number(e.target.value))}
                data-testid="scene-tilemap-select"
              >
                {data.tilemaps.map((tm) => (
                  <option key={`${tm.name}-${tm.index}`} value={tm.index}>
                    {tm.name} (z={tm.z}, {tm.rows.reduce((m, r) => Math.max(m, r.length), 0)}×{tm.rows.length})
                  </option>
                ))}
              </select>
            </label>
            <span className="px-caption">ブラシ:</span>
            <div className="px-row" style={{ gap: 4 }}>
              {Object.entries(activeTilemap.legend).map(([ch, tsName]) => {
                const isErase = tsName === null;
                const testSuffix = isErase ? "erase" : ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    className="px-toggle-btn px-mono"
                    aria-pressed={brushChar === ch}
                    onClick={() => setBrushChar(ch)}
                    data-testid={`scene-tile-brush-${testSuffix}`}
                  >
                    {isErase ? `消しゴム (${ch})` : `${ch}: ${tsName}`}
                  </button>
                );
              })}
              {eraserChar !== null && !(eraserChar in activeTilemap.legend) && (
                <button
                  type="button"
                  className="px-toggle-btn px-mono"
                  aria-pressed={brushChar === eraserChar}
                  onClick={() => setBrushChar(eraserChar)}
                  data-testid="scene-tile-brush-erase"
                >
                  消しゴム ({eraserChar})
                </button>
              )}
            </div>
            <div className="px-grow" />
            <span className="px-caption px-mono">
              {hoverTile ? `セル (${hoverTile.tx}, ${hoverTile.ty})` : "クリック/ドラッグで 47 枚オートタイル自動結合"}
            </span>
          </div>
        )}

        <div className="px-view" data-bg="dark">
          {error && !data ? (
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
                cursor: tool === "tile" ? "crosshair" : "default",
              }}
              onPointerDown={(e) => {
                if (tool === "tile" && activeTilemap && data.file === selectedFile) {
                  if (e.button !== 0 && e.button !== 2) return;
                  const ch = e.button === 2 ? eraserChar : brushChar;
                  if (!ch) return;
                  const cell = clientToTileCell(e.clientX, e.clientY);
                  if (!cell) return;
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // synthetic mouse events in tests may not support capture
                  }
                  setPaintingStroke({
                    file: data.file,
                    tilemapIndex: activeTilemap.index,
                    ch,
                    pointerId: e.pointerId,
                  });
                  recordTileEdit(cell, ch);
                }
              }}
              onPointerMove={(e) => {
                if (dragEntity) {
                  if (e.buttons === 0) {
                    const { file: df, index, startX, startY, x, y, moved } = dragEntity;
                    setDragEntity(null);
                    if (moved && (x !== startX || y !== startY)) commitMoveEntity(df, index, x, y);
                    return;
                  }
                  if (!dragEntity.moved && Math.hypot(e.clientX - dragEntity.downClientX, e.clientY - dragEntity.downClientY) < 2) {
                    return;
                  }
                  const pt = clientToWorldPx(e.clientX, e.clientY);
                  if (pt) {
                    setDragEntity({
                      ...dragEntity,
                      moved: true,
                      x: pt[0] + dragEntity.offsetX,
                      y: pt[1] + dragEntity.offsetY,
                    });
                  }
                  return;
                }
                if (dragLight) {
                  if (e.buttons === 0) {
                    const { file: df, index, startX, startY, x, y, moved } = dragLight;
                    setDragLight(null);
                    if (moved && (x !== startX || y !== startY)) commitMoveLight(df, index, x, y);
                    return;
                  }
                  if (!dragLight.moved && Math.hypot(e.clientX - dragLight.downClientX, e.clientY - dragLight.downClientY) < 2) {
                    return;
                  }
                  const pt = clientToWorldPx(e.clientX, e.clientY);
                  if (pt) {
                    setDragLight({
                      ...dragLight,
                      moved: true,
                      x: pt[0] + dragLight.offsetX,
                      y: pt[1] + dragLight.offsetY,
                    });
                  }
                  return;
                }
                if (tool === "tile") {
                  const cell = clientToTileCell(e.clientX, e.clientY);
                  setHoverTile(cell);
                  if (paintingStroke && cell) {
                    if (e.buttons === 0) {
                      const edits = [...pendingTileEditsRef.current.values()];
                      const st = paintingStroke;
                      setPaintingStroke(null);
                      pendingTileEditsRef.current = new Map();
                      setPendingTileEdits(new Map());
                      if (edits.length > 0) commitTileStroke(st.file, st.tilemapIndex, edits);
                      return;
                    }
                    recordTileEdit(cell, paintingStroke.ch);
                  }
                }
              }}
              onPointerUp={(e) => {
                if (dragEntity) {
                  const { file: df, index, startX, startY, moved, offsetX, offsetY } = dragEntity;
                  setDragEntity(null);
                  if (moved) {
                    const pt = clientToWorldPx(e.clientX, e.clientY);
                    const fx = pt ? pt[0] + offsetX : dragEntity.x;
                    const fy = pt ? pt[1] + offsetY : dragEntity.y;
                    if (fx !== startX || fy !== startY) commitMoveEntity(df, index, fx, fy);
                  }
                  return;
                }
                if (dragLight) {
                  const { file: df, index, startX, startY, moved, offsetX, offsetY } = dragLight;
                  setDragLight(null);
                  if (moved) {
                    const pt = clientToWorldPx(e.clientX, e.clientY);
                    const fx = pt ? pt[0] + offsetX : dragLight.x;
                    const fy = pt ? pt[1] + offsetY : dragLight.y;
                    if (fx !== startX || fy !== startY) commitMoveLight(df, index, fx, fy);
                  }
                  return;
                }
                if (paintingStroke) {
                  const st = paintingStroke;
                  const cell = clientToTileCell(e.clientX, e.clientY);
                  if (cell) recordTileEdit(cell, st.ch);
                  const edits = [...pendingTileEditsRef.current.values()];
                  setPaintingStroke(null);
                  pendingTileEditsRef.current = new Map();
                  setPendingTileEdits(new Map());
                  if (edits.length > 0) commitTileStroke(st.file, st.tilemapIndex, edits);
                }
              }}
              onPointerCancel={clearInteractions}
              onLostPointerCapture={clearInteractions}
              onPointerLeave={() => setHoverTile(null)}
              onContextMenu={(e) => {
                if (tool === "tile") e.preventDefault();
              }}
            >
              <img
                src={data.frames[curFrameIdx]}
                alt={data.file}
                className="px-pixel-canvas"
                style={{ width: "100%", height: "100%", display: "block", userSelect: "none", pointerEvents: "none" }}
                draggable={false}
              />

              <svg
                className="px-overlay-svg"
                viewBox={`0 0 ${data.width} ${data.height}`}
                preserveAspectRatio="none"
              >
                {/* タイル塗りモード: カメラ座標補正済みオートタイルグリッド＆ホバー／塗り中ハイライト */}
                {tool === "tile" && activeTilemap && tmMaxCols > 0 && tmRows > 0 && (
                  <g data-testid="scene-tile-grid">
                    <rect
                      x={activeTilemap.offsetX - camX}
                      y={activeTilemap.offsetY - camY}
                      width={tmMaxCols * data.tileSize}
                      height={tmRows * data.tileSize}
                      fill="none"
                      stroke="#5fcde4"
                      strokeOpacity={0.55}
                      strokeWidth={0.8}
                    />
                    {Array.from({ length: tmMaxCols - 1 }, (_, i) => (
                      <line
                        key={`gx-${i}`}
                        x1={activeTilemap.offsetX - camX + (i + 1) * data.tileSize}
                        y1={activeTilemap.offsetY - camY}
                        x2={activeTilemap.offsetX - camX + (i + 1) * data.tileSize}
                        y2={activeTilemap.offsetY - camY + tmRows * data.tileSize}
                        stroke="#5fcde4"
                        strokeOpacity={0.22}
                        strokeWidth={0.5}
                      />
                    ))}
                    {Array.from({ length: tmRows - 1 }, (_, i) => (
                      <line
                        key={`gy-${i}`}
                        x1={activeTilemap.offsetX - camX}
                        y1={activeTilemap.offsetY - camY + (i + 1) * data.tileSize}
                        x2={activeTilemap.offsetX - camX + tmMaxCols * data.tileSize}
                        y2={activeTilemap.offsetY - camY + (i + 1) * data.tileSize}
                        stroke="#5fcde4"
                        strokeOpacity={0.22}
                        strokeWidth={0.5}
                      />
                    ))}
                    {[...pendingTileEdits.values()].map((ed) => (
                      <rect
                        key={`pend-${ed.tx}-${ed.ty}`}
                        x={activeTilemap.offsetX - camX + ed.tx * data.tileSize}
                        y={activeTilemap.offsetY - camY + ed.ty * data.tileSize}
                        width={data.tileSize}
                        height={data.tileSize}
                        fill={ed.ch === eraserChar ? "#ff5a6e" : "#48e898"}
                        fillOpacity={0.35}
                        stroke={ed.ch === eraserChar ? "#ff5a6e" : "#48e898"}
                        strokeWidth={0.9}
                      />
                    ))}
                    {hoverTile && (
                      <rect
                        x={activeTilemap.offsetX - camX + hoverTile.tx * data.tileSize}
                        y={activeTilemap.offsetY - camY + hoverTile.ty * data.tileSize}
                        width={data.tileSize}
                        height={data.tileSize}
                        fill="#ffffff"
                        fillOpacity={0.14}
                        stroke="#ffffff"
                        strokeWidth={1}
                      />
                    )}
                  </g>
                )}

                {/* エンティティピン（カメラ座標補正済み） */}
                {showPins && tool !== "tile" && (
                  <g>
                    {data.entities.map((ent) => {
                      const isDrag = dragEntity?.index === ent.index;
                      const wx = isDrag ? dragEntity.x : ent.x;
                      const wy = isDrag ? dragEntity.y : ent.y;
                      const sx = wx - camX;
                      const sy = wy - camY;
                      const isSel = selectedEntity === ent.index;
                      const activeMode = tool === "entity";
                      return (
                        <g key={`${ent.id}-${ent.index}`} opacity={activeMode ? 1 : 0.45}>
                          <circle
                            cx={sx}
                            cy={sy}
                            r={isSel && activeMode ? 5 : 3.5}
                            fill={isSel && activeMode ? "#5fcde4" : "#feae34"}
                            stroke="#10131d"
                            strokeWidth={1.2}
                            style={{ pointerEvents: activeMode ? "auto" : "none", cursor: "grab" }}
                            data-testid={`scene-entity-pin-${ent.id}`}
                            onPointerDown={(ev) => {
                              if (!activeMode || ev.button !== 0 || data.file !== selectedFile) return;
                              ev.stopPropagation();
                              try {
                                stageRef.current?.setPointerCapture(ev.pointerId);
                              } catch {
                                // ignore synthetic events
                              }
                              setSelectedEntity(ent.index);
                              const downPt = clientToWorldPx(ev.clientX, ev.clientY);
                              setDragEntity({
                                file: data.file,
                                index: ent.index,
                                startX: ent.x,
                                startY: ent.y,
                                x: ent.x,
                                y: ent.y,
                                downClientX: ev.clientX,
                                downClientY: ev.clientY,
                                offsetX: downPt ? ent.x - downPt[0] : 0,
                                offsetY: downPt ? ent.y - downPt[1] : 0,
                                moved: false,
                                pointerId: ev.pointerId,
                              });
                            }}
                          />
                          {isSel && activeMode && (
                            <text
                              x={sx + 6}
                              y={sy - 4}
                              fill="#ffffff"
                              fontSize={7}
                              fontFamily="monospace"
                              stroke="#0f121b"
                              strokeWidth={1.5}
                              paintOrder="stroke"
                            >
                              {ent.id} ({wx},{wy})
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* Phase 36: HD-2D 点光源ピン＆減衰リング（カメラ座標補正済み） */}
                {(showPins || tool === "light") && tool !== "tile" && (
                  <g data-testid="scene-lights-layer">
                    {data.lights.map((lt) => {
                      const isDrag = dragLight?.index === lt.index;
                      const wx = isDrag ? dragLight.x : lt.x;
                      const wy = isDrag ? dragLight.y : lt.y;
                      const sx = wx - camX;
                      const sy = wy - camY;
                      const isSel = selectedLight === lt.index;
                      const activeMode = tool === "light";
                      return (
                        <g key={`${lt.id}-${lt.index}`} opacity={activeMode ? 1 : 0.5}>
                          {(activeMode || isSel) && (
                            <circle
                              cx={sx}
                              cy={sy}
                              r={lt.radius}
                              fill="none"
                              stroke={lt.color}
                              strokeOpacity={isSel ? 0.55 : 0.22}
                              strokeWidth={isSel ? 1 : 0.6}
                              strokeDasharray="3 2"
                            />
                          )}
                          <circle
                            cx={sx}
                            cy={sy}
                            r={isSel && activeMode ? 5.2 : 3.8}
                            fill={lt.color}
                            stroke="#ffffff"
                            strokeWidth={isSel ? 1.5 : 1}
                            style={{ pointerEvents: activeMode ? "auto" : "none", cursor: "grab" }}
                            data-testid={`scene-light-pin-${lt.id}`}
                            onPointerDown={(ev) => {
                              if (!activeMode || ev.button !== 0 || data.file !== selectedFile) return;
                              ev.stopPropagation();
                              try {
                                stageRef.current?.setPointerCapture(ev.pointerId);
                              } catch {
                                // ignore synthetic events
                              }
                              setSelectedLight(lt.index);
                              const downPt = clientToWorldPx(ev.clientX, ev.clientY);
                              setDragLight({
                                file: data.file,
                                index: lt.index,
                                startX: lt.x,
                                startY: lt.y,
                                x: lt.x,
                                y: lt.y,
                                downClientX: ev.clientX,
                                downClientY: ev.clientY,
                                offsetX: downPt ? lt.x - downPt[0] : 0,
                                offsetY: downPt ? lt.y - downPt[1] : 0,
                                moved: false,
                                pointerId: ev.pointerId,
                              });
                            }}
                          />
                          {isSel && activeMode && (
                            <text
                              x={sx + 6}
                              y={sy - 4}
                              fill={lt.color}
                              fontSize={7}
                              fontFamily="monospace"
                              stroke="#0f121b"
                              strokeWidth={1.5}
                              paintOrder="stroke"
                            >
                              {lt.id} ({wx},{wy})
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>
                )}
              </svg>
            </div>
          )}
        </div>
      </div>

      {/* 右サイドバー: ツール別一覧 & CST 座標編集 */}
      <aside className="px-side">
        {tool === "tile" ? (
          <section data-testid="scene-tile-inspector">
            <div className="px-sec__head">
              <span className="px-sec__toggle">
                タイルマップ ({data?.tilemaps.length ?? 0})
              </span>
            </div>
            <div className="px-sec__body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {activeTilemap ? (
                <>
                  <div className="px-caption px-mono">
                    {activeTilemap.name} · tileSize={data?.tileSize}px · offset=({activeTilemap.offsetX}, {activeTilemap.offsetY})
                  </div>
                  <p className="px-caption">
                    キャンバス上のマスをクリックまたはドラッグすると `tilemaps[{activeTilemap.index}].rows` を CST 最小差分で更新し、
                    47 枚オートタイル境界を即時再合成します{eraserChar ? `（右クリックで消しゴム "${eraserChar}"）` : ""}。
                  </p>
                  <div className="px-scene-rows px-mono" data-testid="scene-tile-rows-preview">
                    {activeTilemap.rows.map((r, ri) => (
                      <div key={ri}>
                        <span className="px-caption" style={{ marginRight: 6 }}>
                          {String(ri).padStart(2, "0")}
                        </span>
                        {r}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="px-caption">タイルマップがありません。</p>
              )}
            </div>
          </section>
        ) : tool === "light" ? (
          <>
            <section>
              <div className="px-sec__head">
                <span className="px-sec__toggle">HD-2D 点光源 ({data?.lights.length ?? 0})</span>
              </div>
              <div className="px-sec__body">
                {!data || data.lights.length === 0 ? (
                  <p className="px-caption">点光源はありません。</p>
                ) : (
                  <div className="px-scene-list">
                    {data.lights.map((lt) => (
                      <button
                        key={`${lt.id}-${lt.index}`}
                        type="button"
                        className={`px-scene-item${selectedLight === lt.index ? " is-selected" : ""}`}
                        onClick={() => setSelectedLight(lt.index)}
                        data-testid={`scene-light-row-${lt.id}`}
                      >
                        <span className="px-row" style={{ gap: 6 }}>
                          <span className="px-node__cat" style={{ backgroundColor: lt.color }} />
                          <span className="px-mono">{lt.id}</span>
                        </span>
                        <span className="px-caption px-mono">
                          ({lt.x}, {lt.y}) r={lt.radius}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {activeLight && data && (
              <section data-testid="scene-light-inspector">
                <div className="px-sec__head">
                  <span className="px-sec__toggle">光源座標: {activeLight.id}</span>
                </div>
                <div className="px-sec__body">
                  <div className="px-caption px-mono" style={{ marginBottom: 8 }}>
                    color {activeLight.color} · radius {activeLight.radius} · intensity {activeLight.intensity}
                    {(activeLight.animatedX || activeLight.animatedY) && " · アニメ平行移動"}
                  </div>
                  <div className="px-row" style={{ gap: 8 }}>
                    <CoordInput
                      key={`${data.file}:light:${activeLight.index}:x`}
                      label="X"
                      value={activeLight.x}
                      testId="scene-light-x"
                      onCommit={(nx) => commitMoveLight(data.file, activeLight.index, nx, null)}
                    />
                    <CoordInput
                      key={`${data.file}:light:${activeLight.index}:y`}
                      label="Y"
                      value={activeLight.y}
                      testId="scene-light-y"
                      onCommit={(ny) => commitMoveLight(data.file, activeLight.index, null, ny)}
                    />
                  </div>
                  <p className="px-caption" style={{ marginTop: 8 }}>
                    ステージ上の光源ピンをドラッグ、または X/Y を確定すると CST 最小差分で {selectedFile} へ保存され HD-2D 照明が即時再合成されます。
                  </p>
                </div>
              </section>
            )}
          </>
        ) : (
          <>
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

            {activeEntity && data && (
              <section data-testid="scene-entity-inspector">
                <div className="px-sec__head">
                  <span className="px-sec__toggle">座標編集: {activeEntity.id}</span>
                </div>
                <div className="px-sec__body">
                  <div className="px-caption px-mono" style={{ marginBottom: 8 }}>
                    {activeEntity.graph}
                    {(activeEntity.animatedX || activeEntity.animatedY) && " · アニメ平行移動"}
                  </div>
                  <div className="px-row" style={{ gap: 8 }}>
                    <CoordInput
                      key={`${data.file}:ent:${activeEntity.index}:x`}
                      label="X"
                      value={activeEntity.x}
                      testId="scene-entity-x"
                      onCommit={(nx) => commitMoveEntity(data.file, activeEntity.index, nx, null)}
                    />
                    <CoordInput
                      key={`${data.file}:ent:${activeEntity.index}:y`}
                      label="Y"
                      value={activeEntity.y}
                      testId="scene-entity-y"
                      onCommit={(ny) => commitMoveEntity(data.file, activeEntity.index, null, ny)}
                    />
                  </div>
                  <p className="px-caption" style={{ marginTop: 8 }}>
                    ステージ上の黄色ピンをドラッグ、または X/Y を変更すると CST 最小差分で {selectedFile} へ保存され即時再合成されます。
                  </p>
                </div>
              </section>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
