// pxgraph エディタ本体（上部バー・テーマ切替・同期通知・調整/グラフ画面切替・書き出し）。

import {
  addNode,
  connectInput,
  setNodeValue,
  type DecodedImage,
  type Direction4,
  type LineupAssetItem,
  type LookPreset,
} from "@pxgraph/core";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Alert, Badge, Dialog } from "../aizome/components";
import { AsyncRequestGate } from "../model/async-guard";
import type { PreviewBg } from "../model/canvas";
import { buildGraphModel, decodeBase64Rgba, encodeBytesBase64 } from "../model/graph";
import { DocumentStore } from "../sync/document";
import { httpTransport } from "../sync/transport";
import { EngineExportModal } from "./EngineExportModal";
import { GraphScreen } from "./GraphScreen";
import { IngestScreen } from "./IngestScreen";
import { LineupScreen } from "./LineupScreen";
import { SceneScreen } from "./SceneScreen";
import { TuneScreen } from "./TuneScreen";
import { ChevronDownIcon, DownloadIcon, MoonIcon, RedoIcon, SunIcon, UndoIcon } from "./icons";

type Mode = "tune" | "graph" | "lineup" | "scene" | "ingest";
type Theme = "dark" | "light";

export function App() {
  const transport = useMemo(() => httpTransport(), []);
  const store = useMemo(() => new DocumentStore(transport), [transport]);
  const doc = useSyncExternalStore(store.subscribe, store.getState);

  const [mode, setMode] = useState<Mode>("tune");
  const [theme, setTheme] = useState<Theme>("dark");
  const [frame, setFrame] = useState(0);
  const [bg, setBg] = useState<PreviewBg>("dark");
  const [activeClip, setActiveClip] = useState<string>("");
  const [activeVariant, setActiveVariant] = useState<string>("");
  const [activeDirection, setActiveDirection] = useState<Direction4 | "">("");
  const [activeLook, setActiveLook] = useState<LookPreset>("none");
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [decodedImages, setDecodedImages] = useState<Map<string, DecodedImage>>(() => new Map());
  const [lineupItems, setLineupItems] = useState<LineupAssetItem[]>([]);
  const [lineupLoading, setLineupLoading] = useState(false);
  const lineupGate = useMemo(() => new AsyncRequestGate(), []);

  const loadLineup = useCallback(async () => {
    if (!transport.lineup) return;
    const token = lineupGate.begin();
    setLineupLoading(true);
    try {
      const res = await transport.lineup();
      if (!lineupGate.isCurrent(token)) return;
      setLineupItems(res.items);
    } catch {
      // ignore
    } finally {
      if (lineupGate.isCurrent(token)) {
        setLineupLoading(false);
      }
    }
  }, [transport, lineupGate]);

  useEffect(() => {
    if (mode !== "lineup") {
      lineupGate.invalidate();
      setLineupLoading(false);
    }
  }, [mode, lineupGate]);

  useEffect(() => {
    if (mode === "lineup" && doc.sync === "synced") void loadLineup();
  }, [mode, doc.name, doc.revision, doc.sync, loadLineup]);

  useEffect(() => {
    return () => lineupGate.invalidate();
  }, [lineupGate]);

  useEffect(() => {
    void store.start();
    return () => store.stop();
  }, [store]);

  useEffect(() => {
    if (theme === "light") document.documentElement.setAttribute("data-theme", "light");
    else document.documentElement.removeAttribute("data-theme");
  }, [theme]);

  // image.load が使う PNG データをサーバーから取得してキャッシュ
  useEffect(() => {
    let cancelled = false;
    const entries = Object.entries(doc.images);
    if (entries.length === 0) {
      setDecodedImages((prev) => (prev.size === 0 ? prev : new Map()));
      return;
    }
    const loadAll = async () => {
      const next = new Map<string, DecodedImage>();
      for (const [relPath, entry] of entries) {
        if ("key" in entry) {
          try {
            const encoded = await transport.image(entry.key);
            if (!cancelled) next.set(relPath, decodeBase64Rgba(encoded.width, encoded.height, encoded.data));
          } catch {
            // 読み込みエラーは compile 側で表示される
          }
        }
      }
      if (!cancelled) setDecodedImages(next);
    };
    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [doc.images, transport]);

  // Undo / Redo キーボードショートカット
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        store.undo();
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        e.preventDefault();
        store.redo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [store]);

  const model = useMemo(
    () =>
      buildGraphModel(doc.text, decodedImages, {
        styles: doc.styles,
        extendsGraphs: doc.extendsGraphs,
        look: activeLook,
        ...(activeClip ? { clip: activeClip } : {}),
        ...(activeVariant ? { variant: activeVariant } : {}),
        ...(activeDirection ? { direction: activeDirection } : {}),
      }),
    [doc.text, doc.styles, doc.extendsGraphs, decodedImages, activeClip, activeVariant, activeDirection, activeLook],
  );

  const externalBeforeModel = useMemo(
    () =>
      doc.externalBeforeText !== null
        ? buildGraphModel(doc.externalBeforeText, decodedImages, {
            styles: doc.styles,
            extendsGraphs: doc.extendsGraphs,
            look: activeLook,
            ...(activeClip ? { clip: activeClip } : {}),
            ...(activeVariant ? { variant: activeVariant } : {}),
            ...(activeDirection ? { direction: activeDirection } : {}),
          })
        : null,
    [doc.externalBeforeText, doc.styles, doc.extendsGraphs, decodedImages, activeClip, activeVariant, activeDirection, activeLook],
  );

  // フレーム数減少時に frame をクランプ & 無効になった方向選択を自動リセット
  useEffect(() => {
    const maxF = Math.max(0, (model.compiled?.canvas.frames ?? 1) - 1);
    if (frame > maxF) setFrame(0);
  }, [model.compiled?.canvas.frames, frame]);

  useEffect(() => {
    if (activeDirection && !model.directions.includes(activeDirection)) {
      setActiveDirection("");
    }
  }, [activeDirection, model.directions]);

  const allIssues = useMemo(
    () => [...model.compileIssues, ...(model.render?.diagnostics.warnings ?? [])],
    [model.compileIssues, model.render?.diagnostics.warnings],
  );
  const errorCount = allIssues.filter((i) => i.severity === "error").length;
  const warnCount = allIssues.filter((i) => i.severity === "warning").length;

  useEffect(() => {
    if (!fileMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFileMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fileMenuOpen]);

  const handleExport = async (kind: "sheet" | "gif") => {
    if (!model.compiled || !model.render || !transport.exportFile) return;
    const blob = await transport.exportFile({
      kind,
      width: model.compiled.canvas.width,
      height: model.compiled.canvas.height,
      fps: model.compiled.canvas.fps,
      ...(model.compiled.canvas.frameDurations ? { frameDurations: model.compiled.canvas.frameDurations } : {}),
      loop: model.compiled.canvas.loop,
      scale: kind === "gif" ? 4 : 1,
      frames: model.render.frames.map((f) => encodeBytesBase64(f.rgba)),
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const base = doc.name.replace(/\.px\.json$/, "") || "sprite";
    a.href = url;
    a.download = kind === "gif" ? `${base}.gif` : `${base}.sheet.png`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="px-app">
      {/* 上部バー */}
      <header className="px-bar">
        <span className="px-bar__name">pxgraph</span>

        <div className="px-bar__tabs" role="group" aria-label="画面切替">
          <button
            type="button"
            className="px-bar__tab"
            aria-pressed={mode === "tune"}
            onClick={() => setMode("tune")}
            data-testid="tab-tune"
          >
            調整
          </button>
          <button
            type="button"
            className="px-bar__tab"
            aria-pressed={mode === "graph"}
            onClick={() => setMode("graph")}
            data-testid="tab-graph"
          >
            グラフ
          </button>
          <button
            type="button"
            className="px-bar__tab"
            aria-pressed={mode === "lineup"}
            onClick={() => setMode("lineup")}
            data-testid="tab-lineup"
          >
            並置 1:1
          </button>
          <button
            type="button"
            className="px-bar__tab"
            aria-pressed={mode === "scene"}
            onClick={() => setMode("scene")}
            data-testid="tab-scene"
          >
            シーン
          </button>
          <button
            type="button"
            className="px-bar__tab"
            aria-pressed={mode === "ingest"}
            onClick={() => setMode("ingest")}
            data-testid="tab-ingest"
          >
            取込
          </button>
        </div>

        <span className="px-bar__rule" />

        {/* ファイル名 / 切り替えメニュー */}
        <div className="px-bar__file-wrap">
          {doc.files.length > 1 ? (
            <>
              <button
                type="button"
                className="px-bar__file-btn"
                onClick={() => setFileMenuOpen((v) => !v)}
                aria-expanded={fileMenuOpen}
                data-testid="file-switcher"
              >
                <span>{doc.name || "読み込み中…"}</span>
                <ChevronDownIcon size={13} />
              </button>
              {fileMenuOpen && (
                <div className="px-menu">
                  {doc.files.map((fname) => (
                    <button
                      key={fname}
                      type="button"
                      className="px-menu__item px-mono"
                      aria-current={fname === doc.name ? "true" : undefined}
                      onClick={() => {
                        setFileMenuOpen(false);
                        setActiveClip("");
                        setActiveVariant("");
                        setActiveDirection("");
                        setFrame(0);
                        void store.switchFile(fname);
                      }}
                    >
                      {fname}
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <span className="px-bar__file">{doc.name || "読み込み中…"}</span>
          )}
        </div>

        {model.description && <span className="px-bar__desc">{model.description}</span>}

        <div className="px-grow" />

        {/* Undo / Redo */}
        <div className="px-bar__group">
          <button
            type="button"
            className="px-bar__icon"
            disabled={!doc.canUndo || !doc.editable}
            onClick={() => store.undo()}
            title="元に戻す (Cmd/Ctrl+Z)"
            aria-label="元に戻す"
            data-testid="btn-undo"
          >
            <UndoIcon size={16} />
          </button>
          <button
            type="button"
            className="px-bar__icon"
            disabled={!doc.canRedo || !doc.editable}
            onClick={() => store.redo()}
            title="やり直す (Cmd/Ctrl+Shift+Z)"
            aria-label="やり直す"
            data-testid="btn-redo"
          >
            <RedoIcon size={16} />
          </button>
        </div>

        {/* 検証・診断バッジ */}
        <button
          type="button"
          className="px-bar__btn px-bar__btn--bare"
          onClick={() => setIssuesOpen(true)}
          data-testid="btn-issues"
        >
          {errorCount > 0 ? (
            <Badge tone="danger">エラー {errorCount}</Badge>
          ) : warnCount > 0 ? (
            <Badge tone="warning">警告 {warnCount}</Badge>
          ) : (
            <Badge tone="success">問題なし</Badge>
          )}
        </button>

        {/* 書き出しモーダル */}
        <button
          type="button"
          className="px-bar__btn"
          disabled={!model.render}
          onClick={() => setExportModalOpen(true)}
          data-testid="btn-open-export"
        >
          <DownloadIcon size={14} /> 書き出し
        </button>

        {/* 同期状態 */}
        <span className="px-bar__status" data-testid="sync-status">
          <span
            className={`px-bar__dot${
              doc.sync === "saving" ? " px-bar__dot--saving" : doc.sync === "offline" ? " px-bar__dot--offline" : ""
            }`}
          />
          {doc.sync === "synced" ? "同期済み" : doc.sync === "saving" ? "保存中…" : "接続切れ"}
        </span>

        {/* テーマ切替 */}
        <button
          type="button"
          className="px-bar__icon"
          onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          title={theme === "dark" ? "明るいテーマへ切り替え" : "暗いテーマへ切り替え"}
          aria-label="テーマを切り替え"
          data-testid="btn-theme"
        >
          {theme === "dark" ? <SunIcon size={16} /> : <MoonIcon size={16} />}
        </button>
      </header>

      {/* 外部変更・競合・構文エラーバナー */}
      {(doc.notices.length > 0 || doc.broken || doc.phase === "missing" || doc.phase === "unreachable") && (
        <div className="px-banners">
          {doc.phase === "unreachable" && (
            <Alert tone="danger" title="エディタサーバーに接続できません">
              ターミナルで `pxgraph editor` が起動しているか確認してください。
            </Alert>
          )}
          {doc.phase === "missing" && (
            <Alert tone="danger" title="ファイルが見つかりません">
              {doc.path} が移動または削除されました。
            </Alert>
          )}
          {doc.broken && (
            <Alert tone="danger" title={`JSON 構文エラー（${doc.broken.line}行 ${doc.broken.column}列）`}>
              ファイルを JSON として読める状態に直すと自動的に編集を再開できます。
            </Alert>
          )}
          {doc.notices.map((notice) => (
            <Alert
              key={notice.id}
              tone={notice.kind === "external" ? "info" : notice.kind === "conflict" ? "warning" : "danger"}
              title={
                notice.kind === "external"
                  ? "外部で変更され、画面へ反映しました"
                  : notice.kind === "conflict"
                    ? "外部変更と競合しました"
                    : notice.title
              }
              onClose={() => store.dismissNotice(notice.id)}
            >
              <span data-testid={`notice-${notice.kind}`}>{notice.lines.join(" / ")}</span>
            </Alert>
          ))}
        </div>
      )}

      {/* メイン画面 */}
      {doc.phase === "loading" ? (
        <p className="px-empty">グラフを読み込んでいます…</p>
      ) : mode === "tune" ? (
        <TuneScreen
          model={model}
          text={doc.text}
          editable={doc.editable}
          frame={frame}
          onFrameChange={setFrame}
          bg={bg}
          onBgChange={setBg}
          activeClip={activeClip}
          onClipChange={(c) => {
            setActiveClip(c);
            setFrame(0);
          }}
          activeVariant={activeVariant}
          onVariantChange={setActiveVariant}
          activeDirection={activeDirection}
          onDirectionChange={(d) => {
            setActiveDirection(d);
            setFrame(0);
          }}
          activeLook={activeLook}
          onLookChange={setActiveLook}
          decodedImages={decodedImages}
          styles={doc.styles}
          extendsGraphs={doc.extendsGraphs}
          externalBeforeFrames={externalBeforeModel?.render?.frames ?? null}
          onRevertExternal={() => store.revertExternal()}
          onDismissExternalDiff={() => store.dismissExternalDiff()}
          onEdit={(op) => store.edit(op)}
        />
      ) : mode === "graph" ? (
        <GraphScreen
          model={model}
          text={doc.text}
          editable={doc.editable}
          frame={frame}
          onFrameChange={setFrame}
          bg={bg}
          changedNodes={doc.changedNodes}
          decodedImages={decodedImages}
          styles={doc.styles}
          extendsGraphs={doc.extendsGraphs}
          onEdit={(op) => store.edit(op)}
        />
      ) : mode === "scene" ? (
        <SceneScreen transport={transport} />
      ) : mode === "ingest" ? (
        <IngestScreen
          transport={transport}
          editable={doc.editable}
          currentFile={doc.name}
          currentRevision={doc.revision}
          canInsertIntoGraph={Boolean(model.raw && model.raw.nodes && typeof model.raw.nodes === "object" && !Array.isArray(model.raw.nodes))}
          bg={bg}
          onFilesChanged={(files) => store.updateFiles(files)}
          onOpenSavedFile={async (savedFile) => {
            const ok = await store.switchFile(savedFile);
            if (!ok) return false;
            setActiveClip("");
            setActiveVariant("");
            setActiveDirection("");
            setFrame(0);
            setMode("tune");
            return true;
          }}
          onInsertIntoGraph={({ expectedFile, expectedRevision, imageRelPath, imageData, autoNormal: withAutoNormal, autoNormalMode, normalDepth }) => {
            const latest = store.getState();
            if (latest.name !== expectedFile || latest.revision !== expectedRevision || !latest.editable) {
              return false;
            }
            // 一時的な E_IMAGE フラッシュを防ぐため、保存直後の PNG バッファをローカルキャッシュへ即時注入
            setDecodedImages((prev) => {
              const next = new Map(prev);
              next.set(imageRelPath, imageData);
              return next;
            });
            store.edit({
              label: `取込画像 "${imageRelPath}" をグラフへ挿入`,
              apply: (src) => {
                const imgRes = addNode(src, "image.load");
                let cur = setNodeValue(imgRes.text, imgRes.id, "file", imageRelPath);
                if (withAutoNormal) {
                  const nrmRes = addNode(cur, "pixel.autoNormal");
                  cur = connectInput(nrmRes.text, nrmRes.id, "in", imgRes.id);
                  cur = setNodeValue(cur, nrmRes.id, "mode", autoNormalMode);
                  cur = setNodeValue(cur, nrmRes.id, "depth", Number(normalDepth.toFixed(2)));
                }
                return cur;
              },
            });
            setMode("graph");
            return true;
          }}
        />
      ) : (
        <LineupScreen
          items={lineupItems}
          loading={lineupLoading}
          activeFile={doc.name}
          bg={bg}
          onBgChange={setBg}
          onRefresh={() => void loadLineup()}
          onSelectFile={(f) => {
            if (f !== doc.name) {
              setActiveClip("");
              setActiveVariant("");
              setActiveDirection("");
              setFrame(0);
              void store.switchFile(f);
            }
            setMode("tune");
          }}
        />
      )}

      {/* Phase 35: エンジン別書き出しモーダル */}
      <EngineExportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        fileName={doc.name}
        model={model}
        transport={transport}
        syncStatus={doc.sync}
        syncBeforeExport={() => store.syncBeforeExport()}
        activeClip={activeClip}
        activeVariant={activeVariant}
        activeDirection={activeDirection}
        activeLook={activeLook}
        onQuickDownload={handleExport}
      />

      {/* 検証・診断詳細ダイアログ */}
      <Dialog
        open={issuesOpen}
        onClose={() => setIssuesOpen(false)}
        title={`検証・診断結果（エラー ${errorCount} / 警告 ${warnCount}）`}
      >
        {allIssues.length === 0 ? (
          <p className="px-caption">エラーも警告もありません。</p>
        ) : (
          <div className="px-issue-list">
            {allIssues.map((issue, idx) => (
              <div key={idx} className="px-issue-row">
                <div>
                  <Badge tone={issue.severity === "error" ? "danger" : "warning"}>{issue.code}</Badge>{" "}
                  <span className="px-mono">{issue.path}</span>
                </div>
                <div style={{ marginTop: 4 }}>{issue.message}</div>
                {issue.hint && (
                  <div className="px-caption" style={{ marginTop: 2 }}>
                    修正方法: {issue.hint}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Dialog>
    </div>
  );
}
