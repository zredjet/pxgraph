// Phase 35: GUI エンジン別書き出しモーダル（Aizome Dialog）。
// ブラウザ即ダウンロード（PNG / GIF）と、ワークスペース内へのゲームエンジン別一括書き出しを統合する。

import type { Direction4, EditorEngineFormat, EngineExportResponse, LookPreset } from "@pxgraph/core";
import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Dialog, Switch } from "../aizome/components";
import type { GraphModel } from "../model/graph";
import type { Transport } from "../sync/transport";
import { DownloadIcon } from "./icons";

export interface EngineExportModalProps {
  open: boolean;
  onClose: () => void;
  fileName: string;
  model: GraphModel;
  transport: Transport;
  syncStatus: "synced" | "saving" | "offline";
  syncBeforeExport: () => Promise<{ name: string; revision: string }>;
  activeClip: string;
  activeVariant: string;
  activeDirection: Direction4 | "";
  activeLook: LookPreset;
  onQuickDownload: (kind: "sheet" | "gif") => Promise<void>;
}

const FORMAT_GROUPS: Array<{
  group: string;
  items: Array<{ value: EditorEngineFormat; label: string; desc: string }>;
}> = [
  {
    group: "汎用 / Web",
    items: [
      { value: "sheet", label: "PNG + sheet.json", desc: "スプライトシート PNG + 標準メタ JSON" },
      { value: "gif", label: "GIF アニメーション", desc: "frameDurations 対応 GIF89a" },
      { value: "texturepacker", label: "TexturePacker (Phaser / PixiJS)", desc: "Hash JSON + 4ch 補助マップ" },
    ],
  },
  {
    group: "主要ゲームエンジン / ツール",
    items: [
      { value: "unity", label: "Unity URP 2D (.meta + 4ch)", desc: "決定的 GUID .meta + Secondary Textures" },
      { value: "godot", label: "Godot 4 (.tres + TileSet)", desc: "SpriteFrames / TileSet .tres + CanvasTexture" },
      { value: "aseprite", label: "Aseprite JSON", desc: "frameTags + フレーム別 duration (ms)" },
      { value: "aseprite-bin", label: ".aseprite バイナリ (実レイヤー)", desc: "slots 実レイヤー・タグ・パレット保持" },
    ],
  },
  {
    group: "RPG ツクール MZ / MV",
    items: [
      { value: "rpgmaker", label: "歩行キャラ / !$ オブジェクト / タイル", desc: "4 方向 3x4 歩行・!$ 扉/宝箱・48px タイル" },
      { value: "rpgmaker-window", label: "Window.png (192x192)", desc: "9-slice ウィンドウスキン + 確認シート" },
      { value: "rpgmaker-sv-actor", label: "SV 戦闘アクター (576x384)", desc: "18 モーション 9x6 サイドビューシート" },
    ],
  },
  {
    group: "レトロ実機 ROM バイナリ",
    items: [
      { value: "rom-nes", label: "NES / FC (.chr + .pal)", desc: "2bpp 8x8 パターンテーブル" },
      { value: "rom-gb", label: "GameBoy (.2bpp + .pal)", desc: "DMG 4 階調 2bpp タイル" },
      { value: "rom-snes", label: "SNES / SFC (.4bpp + .pal)", desc: "4bpp 16 色 + BGR555 パレット" },
      { value: "rom-gba", label: "GBA (.4bpp + .pal)", desc: "4bpp リニア + BGR555 パレット" },
      { value: "rom-pico8", label: "PICO-8 (.p8)", desc: "__gfx__ 16 色カートリッジ" },
      { value: "rom-playdate", label: "Playdate (.1bit.bin + .h)", desc: "1bit MSB パック + C ヘッダ" },
    ],
  },
];

export function EngineExportModal({
  open,
  onClose,
  fileName,
  model,
  transport,
  syncStatus,
  syncBeforeExport,
  activeClip,
  activeVariant,
  activeDirection,
  activeLook,
  onQuickDownload,
}: EngineExportModalProps) {
  const stem = fileName.replace(/\.px\.json$/, "").replace(/\.json$/, "") || "sprite";
  const [format, setFormat] = useState<EditorEngineFormat>("unity");
  const [outDir, setOutDir] = useState(`out/${stem}`);
  const [allClips, setAllClips] = useState(false);
  const [scale, setScale] = useState<number>(4);
  const [rpgTileSize, setRpgTileSize] = useState<16 | 24 | 32 | 48>(48);
  const [rpgObject, setRpgObject] = useState(false);
  const [rpgObjectAnimation, setRpgObjectAnimation] = useState<"loop" | "step4">("loop");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<EngineExportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    reqIdRef.current += 1;
    setBusy(false);
    if (open) {
      setOutDir(`out/${stem}`);
      setResult(null);
      setError(null);
    }
  }, [open, stem]);

  const activeMeta = FORMAT_GROUPS.flatMap((g) => g.items).find((i) => i.value === format);
  const hasClips = model.clipNames.length > 0;
  const isRpg = format === "rpgmaker";
  const isGif = format === "gif";
  const supportsAllClips =
    hasClips &&
    (format === "sheet" ||
      format === "unity" ||
      format === "godot" ||
      format === "aseprite" ||
      format === "aseprite-bin" ||
      format === "texturepacker");
  const effectiveAllClips = supportsAllClips && allClips;
  const supportsClipBadge = format !== "rpgmaker-window" && format !== "rpgmaker-sv-actor";
  const supportsDirectionBadge = format !== "rpgmaker-window";

  const handleQuickDownload = async (kind: "sheet" | "gif") => {
    setError(null);
    try {
      await onQuickDownload(kind);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleEngineExport = async () => {
    if (!transport.exportEngine) return;
    const reqId = ++reqIdRef.current;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const snap = await syncBeforeExport();
      if (reqId !== reqIdRef.current) return;
      const res = await transport.exportEngine({
        format,
        outDir: outDir.trim() || `out/${stem}`,
        expectedFile: snap.name,
        expectedRevision: snap.revision,
        ...(supportsClipBadge && activeClip && !effectiveAllClips ? { clip: activeClip } : {}),
        ...(activeVariant ? { variant: activeVariant } : {}),
        ...(supportsDirectionBadge && activeDirection ? { direction: activeDirection } : {}),
        ...(activeLook !== "none" ? { look: activeLook } : {}),
        ...(effectiveAllClips ? { allClips: true } : {}),
        ...(isGif ? { scale } : {}),
        ...(isRpg ? { rpgTileSize, ...(rpgObject ? { rpgObject: true, rpgObjectAnimation } : {}) } : {}),
      });
      if (reqId !== reqIdRef.current) return;
      setResult(res);
    } catch (err) {
      if (reqId !== reqIdRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqId === reqIdRef.current) setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={`書き出し — ${fileName}`}>
      <div className="px-export-modal" data-testid="engine-export-modal">
        {/* クイックダウンロード */}
        <div className="px-export-section">
          <div className="px-field__head">
            <span className="px-field__label">クイックダウンロード（ブラウザ保存）</span>
            <span className="px-caption">1 ファイル即保存</span>
          </div>
          <div className="px-row">
            <Button
              size="sm"
              variant="secondary"
              disabled={!model.render}
              onClick={() => void handleQuickDownload("sheet")}
              data-testid="export-quick-png"
            >
              <DownloadIcon size={13} /> PNG スプライトシート (1x)
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!model.render}
              onClick={() => void handleQuickDownload("gif")}
              data-testid="export-quick-gif"
            >
              <DownloadIcon size={13} /> GIF アニメーション (4x)
            </Button>
          </div>
        </div>

        {/* エンジン別一括書き出し */}
        <div className="px-export-section">
          <div className="px-field__head">
            <span className="px-field__label">ゲームエンジン別書き出し（ワークスペース出力）</span>
            <div className="px-row" style={{ gap: 4 }}>
              {supportsClipBadge && activeClip && !effectiveAllClips && <Badge tone="neutral">clip: {activeClip}</Badge>}
              {activeVariant && <Badge tone="neutral">var: {activeVariant}</Badge>}
              {supportsDirectionBadge && activeDirection && <Badge tone="neutral">dir: {activeDirection}</Badge>}
              {activeLook !== "none" && <Badge tone="primary">look: {activeLook}</Badge>}
            </div>
          </div>

          <div className="px-field">
            <span className="px-field__label">出力フォーマット</span>
            <select
              className="px-select-sm"
              value={format}
              onChange={(e) => {
                reqIdRef.current += 1;
                setBusy(false);
                setFormat(e.target.value as EditorEngineFormat);
                setResult(null);
                setError(null);
              }}
              aria-label="出力フォーマット"
              data-testid="export-format-select"
            >
              {FORMAT_GROUPS.map((grp) => (
                <optgroup key={grp.group} label={grp.group}>
                  {grp.items.map((it) => (
                    <option key={it.value} value={it.value}>
                      {it.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {activeMeta && <span className="px-caption">{activeMeta.desc}</span>}
          </div>

          <div className="px-field">
            <span className="px-field__label">出力先フォルダ（作業フォルダ内の相対パス）</span>
            <input
              className="px-text-input px-text-input--mono"
              value={outDir}
              onChange={(e) => setOutDir(e.target.value)}
              placeholder={`out/${stem}`}
              aria-label="出力先フォルダ"
              data-testid="export-outdir-input"
            />
          </div>

          {supportsAllClips && (
            <Switch
              label={`全クリップを統合して書き出す（${model.clipNames.length} クリップ）`}
              checked={allClips}
              onChange={setAllClips}
            />
          )}

          {isGif && (
            <div className="px-row">
              <span className="px-field__label">GIF 拡大倍率</span>
              <select
                className="px-select-sm"
                value={scale}
                onChange={(e) => setScale(Number(e.target.value))}
                aria-label="GIF 拡大倍率"
              >
                {[1, 2, 3, 4, 6, 8].map((s) => (
                  <option key={s} value={s}>
                    {s}x
                  </option>
                ))}
              </select>
            </div>
          )}

          {isRpg && (
            <div className="px-export-opts">
              <div className="px-row">
                <span className="px-field__label">タイルサイズ</span>
                <select
                  className="px-select-sm"
                  value={rpgTileSize}
                  onChange={(e) => setRpgTileSize(Number(e.target.value) as 16 | 24 | 32 | 48)}
                  aria-label="RPG ツクール タイルサイズ"
                >
                  {[48, 32, 24, 16].map((ts) => (
                    <option key={ts} value={ts}>
                      {ts}px {ts === 48 ? "(MZ 標準)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <Switch
                label="!$ オブジェクトキャラ（扉・宝箱・炎など、6px 上シフト無し）"
                checked={rpgObject}
                onChange={setRpgObject}
              />
              {rpgObject && (
                <div className="px-row">
                  <span className="px-field__label">単一方向アニメ方式</span>
                  <select
                    className="px-select-sm"
                    value={rpgObjectAnimation}
                    onChange={(e) => setRpgObjectAnimation(e.target.value as "loop" | "step4")}
                  >
                    <option value="loop">loop（全行ループ）</option>
                    <option value="step4">step4（4 段階開閉）</option>
                  </select>
                </div>
              )}
            </div>
          )}

          <div className="px-row" style={{ justifyContent: "flex-end", marginTop: 4 }}>
            <Button
              size="sm"
              variant="primary"
              disabled={!model.render || busy || syncStatus === "offline" || !transport.exportEngine}
              onClick={() => void handleEngineExport()}
              data-testid="export-engine-run"
            >
              <DownloadIcon size={14} /> {busy ? "書き出し中…" : syncStatus === "offline" ? "オフラインのため不可" : "ワークスペースへ書き出し"}
            </Button>
          </div>

          {error && (
            <Alert tone="danger" title="書き出しに失敗しました">
              <span data-testid="export-engine-error">{error}</span>
            </Alert>
          )}

          {result && (
            <Alert tone="info" title={`書き出し完了: ${result.outDir}/ (${result.files.length} ファイル)`}>
              <div className="px-export-files px-mono" data-testid="export-engine-result">
                {result.files.map((f) => (
                  <div key={f}>{f}</div>
                ))}
                {result.warnings.length > 0 && (
                  <div style={{ marginTop: 6, color: "var(--warning)" }}>
                    警告: {result.warnings.join(" / ")}
                  </div>
                )}
              </div>
            </Alert>
          )}
        </div>
      </div>
    </Dialog>
  );
}
