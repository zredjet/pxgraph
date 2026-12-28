// Phase 36: GUI Ingest Studio（AI 生成 PNG → 整数グリッドドット絵 + HD-2D pixel.autoNormal 対話変換スタジオ）。
// ブラウザ Canvas2D で元画像をデコードし、@pxgraph/core の純粋 TS pixelizeImage / buildIngestedGraph / renderGraph で
// サーバー往復ゼロのリアルタイム変換・2D 法線ライト確認を行い、新規 *.px.json 保存または現在グラフへ挿入する。

import {
  AUTO_NORMAL_MODES,
  PIXELIZE_BG_MODES,
  PIXELIZE_FIT_MODES,
  PIXELIZE_SAMPLE_MODES,
  PixelBuffer,
  buildIngestedGraph,
  compileGraphText,
  pixelizeImage,
  renderGraph,
  scoreRender,
  setNodeValue,
  type AutoNormalMode,
  type DecodedImage,
  type DitherMode,
  type IngestSaveResponse,
  type PixelizeBgMode,
  type PixelizeFitMode,
  type PixelizeSampleMode,
} from "@pxgraph/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Badge, Button, Switch } from "../aizome/components";
import { blitBufferToCanvas, blitNormalLitToCanvas, type PreviewBg } from "../model/canvas";
import { encodeBytesBase64 } from "../model/graph";
import type { Transport } from "../sync/transport";
import { DownloadIcon, PlusIcon, SunIcon } from "./icons";

export interface IngestScreenProps {
  transport: Transport;
  editable: boolean;
  currentFile: string;
  currentRevision: string | null;
  canInsertIntoGraph: boolean;
  bg: PreviewBg;
  onFilesChanged: (files: readonly string[]) => void;
  onOpenSavedFile: (fileName: string) => Promise<boolean>;
  onInsertIntoGraph: (opts: {
    expectedFile: string;
    expectedRevision: string | null;
    imageRelPath: string;
    imageData: DecodedImage;
    autoNormal: boolean;
    autoNormalMode: AutoNormalMode;
    normalDepth: number;
  }) => boolean;
}

const PALETTE_OPTIONS = [
  { value: "auto", label: "自動 OKLCH 減色 (auto)" },
  { value: "endesga32", label: "ENDESGA 32" },
  { value: "pico8", label: "PICO-8 (16色)" },
  { value: "sweetie16", label: "Sweetie 16" },
  { value: "gameboy", label: "Game Boy (4階調)" },
  { value: "nes", label: "NES" },
  { value: "apollo", label: "Apollo" },
  { value: "none", label: "減色なし (none)" },
] as const;

const DITHER_OPTIONS: ReadonlyArray<{ value: DitherMode; label: string }> = [
  { value: "none", label: "なし" },
  { value: "bayer2", label: "Bayer 2×2" },
  { value: "bayer4", label: "Bayer 4×4" },
  { value: "blueNoise", label: "Blue Noise" },
];

const SIZE_PRESETS = [0, 16, 24, 32, 48, 64] as const;
const MAX_UPLOAD_DIM = 2048;

function sanitizeStem(raw: string): string {
  const base = raw
    .replace(/\.[a-zA-Z0-9]+$/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^[^a-zA-Z0-9]+/, "")
    .slice(0, 64);
  return base || "ingested-sprite";
}

/** ブラウザ内でデモ用の 128×128 アンチエイリアス魔法クリスタル画像を決定的に合成する（オフライン即体験用）。 */
function buildDemoCrystalImage(): { name: string; image: DecodedImage } {
  const size = 128;
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4;
      // 明るいチェッカー風ライト背景（removeBg=auto で自動抜ける確認用）
      rgba[p] = 242;
      rgba[p + 1] = 244;
      rgba[p + 2] = 248;
      rgba[p + 3] = 255;

      const nx = (x - 64) / 36;
      const ny = (y - 62) / 48;
      const diamond = Math.abs(nx) + Math.abs(ny);
      if (diamond <= 1.0) {
        // 滑らかなグラデーション＋左上ハイライト＋右影（AI生成画像特有のグラデ＆アンチエイリアスを再現）
        const facet = nx < 0 ? (ny < 0 ? 1.18 : 0.88) : ny < 0 ? 0.96 : 0.64;
        const rim = Math.max(0, 1 - diamond) * 0.35;
        const r = Math.min(255, Math.round((78 + 90 * rim) * facet));
        const g = Math.min(255, Math.round((196 + 55 * rim) * facet));
        const b = Math.min(255, Math.round((244 + 12 * rim) * facet));
        // 中央コアに高輝度発光ハイライト（pixel.autoNormal の autoEmissive を発火させる）
        const core = Math.hypot(nx + 0.14, ny + 0.18);
        if (core < 0.28) {
          const t = 1 - core / 0.28;
          rgba[p] = Math.min(255, Math.round(r + (255 - r) * t * 0.85));
          rgba[p + 1] = Math.min(255, Math.round(g + (250 - g) * t * 0.85));
          rgba[p + 2] = Math.min(255, Math.round(b + (255 - b) * t * 0.9));
        } else {
          rgba[p] = r;
          rgba[p + 1] = g;
          rgba[p + 2] = b;
        }
        rgba[p + 3] = 255;
      } else if (diamond <= 1.07) {
        // 境界アンチエイリアス（半透明フリンジ浄化テスト用）
        const blend = (1.07 - diamond) / 0.07;
        rgba[p] = Math.round(242 * (1 - blend) + 36 * blend);
        rgba[p + 1] = Math.round(244 * (1 - blend) + 52 * blend);
        rgba[p + 2] = Math.round(248 * (1 - blend) + 92 * blend);
        rgba[p + 3] = 255;
      }
    }
  }
  return { name: "demo-crystal", image: { width: size, height: size, rgba } };
}

/** ブラウザ File オブジェクトを Canvas2D 経由で DecodedImage へデコードする（大きすぎる画像は安全縮小）。 */
async function decodeBrowserImageFile(file: File): Promise<DecodedImage> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolveImg, rejectImg) => {
      const el = new Image();
      el.onload = () => resolveImg(el);
      el.onerror = () => rejectImg(new Error("画像を読み込めませんでした（PNG / WebP / JPEG に対応しています）。"));
      el.src = url;
    });
    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    if (natW <= 0 || natH <= 0) throw new Error("画像サイズが不正です。");
    const scale = Math.min(1, MAX_UPLOAD_DIM / Math.max(natW, natH));
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas2D コンテキストを初期化できませんでした。");
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    return { width: w, height: h, rgba: new Uint8Array(data.data) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function PixelPreviewCanvas({
  buffer,
  normalBuf,
  use2dLight,
  lightPos,
  displaySize,
  onLightMove,
  testId,
}: {
  buffer: PixelBuffer;
  normalBuf?: PixelBuffer | null;
  use2dLight?: boolean;
  lightPos?: { x: number; y: number };
  displaySize: number;
  onLightMove?: (nx: number, ny: number) => void;
  testId?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const scale = Math.max(1, Math.floor(displaySize / Math.max(buffer.width, buffer.height, 1)));
  const wPx = buffer.width * scale;
  const hPx = buffer.height * scale;

  useEffect(() => {
    if (!ref.current) return;
    if (use2dLight && normalBuf && lightPos) {
      blitNormalLitToCanvas(ref.current, buffer, normalBuf, lightPos.x, lightPos.y);
    } else {
      blitBufferToCanvas(ref.current, buffer);
    }
  }, [buffer, normalBuf, use2dLight, lightPos]);

  return (
    <div
      style={{ position: "relative", width: `${wPx}px`, height: `${hPx}px` }}
      onPointerMove={(e) => {
        if (!use2dLight || !onLightMove) return;
        const rect = e.currentTarget.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        onLightMove(
          Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
          Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
        );
      }}
    >
      <canvas
        ref={ref}
        className="px-pixel-canvas"
        style={{ width: `${wPx}px`, height: `${hPx}px`, display: "block", cursor: use2dLight ? "crosshair" : "default" }}
        data-testid={testId}
      />
      {use2dLight && lightPos && (
        <div
          className="px-light-dot"
          style={{
            left: `${lightPos.x * 100}%`,
            top: `${lightPos.y * 100}%`,
          }}
        />
      )}
    </div>
  );
}

export function IngestScreen({
  transport,
  editable,
  currentFile,
  currentRevision,
  canInsertIntoGraph,
  bg,
  onFilesChanged,
  onOpenSavedFile,
  onInsertIntoGraph,
}: IngestScreenProps) {
  const [sourceImage, setSourceImage] = useState<DecodedImage | null>(null);
  const [sourceName, setSourceName] = useState<string>("");
  const [assetName, setAssetName] = useState<string>("ingested-sprite");
  const [dragActive, setDragActive] = useState(false);

  // pixelize パラメータ
  const [targetWidth, setTargetWidth] = useState<number>(32);
  const [targetHeight, setTargetHeight] = useState<number>(32);
  const [fitMode, setFitMode] = useState<PixelizeFitMode>("contain");
  const [sampleMode, setSampleMode] = useState<PixelizeSampleMode>("edgeAware");
  const [removeBg, setRemoveBg] = useState<PixelizeBgMode>("auto");
  const [bgTolerance, setBgTolerance] = useState<number>(28);
  const [palettePreset, setPalettePreset] = useState<string>("auto");
  const [maxColors, setMaxColors] = useState<number>(16);
  const [dither, setDither] = useState<DitherMode>("none");
  const [cleanOrphans, setCleanOrphans] = useState<boolean>(true);
  const [tileable, setTileable] = useState<boolean>(false);

  // 仕上げ & HD-2D pixel.autoNormal パラメータ
  const [addOutline, setAddOutline] = useState<boolean>(true);
  const [cleanJaggies, setCleanJaggies] = useState<boolean>(true);
  const [autoNormal, setAutoNormal] = useState<boolean>(true);
  const [autoNormalMode, setAutoNormalMode] = useState<AutoNormalMode>("hybrid");
  const [normalDepth, setNormalDepth] = useState<number>(1.6);

  // 2D ポイントライト実機プレビュー
  const [use2dLight, setUse2dLight] = useState<boolean>(true);
  const [lightPos, setLightPos] = useState<{ x: number; y: number }>({ x: 0.3, y: 0.25 });

  // 保存モード & 結果状態
  const [saveMode, setSaveMode] = useState<"embed" | "link">("embed");
  const [overwrite, setOverwrite] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [saveResult, setSaveResult] = useState<IngestSaveResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const rawCanvasRef = useRef<HTMLCanvasElement>(null);
  const actualCanvasRef = useRef<HTMLCanvasElement>(null);
  const loadSeqRef = useRef(0);

  const handleFileSelected = useCallback(async (file: File) => {
    const seq = ++loadSeqRef.current;
    setError(null);
    setSaveResult(null);
    try {
      const decoded = await decodeBrowserImageFile(file);
      if (seq !== loadSeqRef.current) return;
      setSourceImage(decoded);
      setSourceName(file.name);
      setAssetName(sanitizeStem(file.name));
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleLoadDemo = () => {
    loadSeqRef.current += 1;
    setError(null);
    setSaveResult(null);
    const demo = buildDemoCrystalImage();
    setSourceImage(demo.image);
    setSourceName(`${demo.name}.png (デモ合成)`);
    setAssetName(demo.name);
  };

  // 元画像プレビュー Canvas 描画
  useEffect(() => {
    const el = rawCanvasRef.current;
    if (!el || !sourceImage) return;
    el.width = sourceImage.width;
    el.height = sourceImage.height;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const imgData = ctx.createImageData(sourceImage.width, sourceImage.height);
    imgData.data.set(sourceImage.rgba);
    ctx.putImageData(imgData, 0, 0);
  }, [sourceImage]);

  // 1. 純粋 TS pixelizeImage ライブ変換
  const pixelized = useMemo(() => {
    if (!sourceImage) return null;
    try {
      return pixelizeImage(sourceImage, {
        ...(targetWidth > 0 ? { targetWidth } : {}),
        ...(targetHeight > 0 ? { targetHeight } : {}),
        fitMode,
        sampleMode,
        removeBg,
        bgTolerance,
        palettePreset,
        ...(palettePreset === "auto" ? { maxColors } : {}),
        dither,
        cleanOrphans,
        tileable,
        marginPx: addOutline && fitMode === "contain" && !tileable ? 1 : 0,
      });
    } catch {
      return null;
    }
  }, [
    sourceImage,
    targetWidth,
    targetHeight,
    fitMode,
    sampleMode,
    removeBg,
    bgTolerance,
    palettePreset,
    maxColors,
    dither,
    cleanOrphans,
    tileable,
    addOutline,
  ]);

  const exceedsEmbedLimit = saveMode === "embed" && (pixelized?.paletteHexes.length ?? 0) > 82;

  // 2. 生成 *.px.json テキスト構築 & ブラウザ内コンパイル＋HD-2D 法線マップ描画
  const previewBuild = useMemo(() => {
    if (!pixelized || pixelized.frames.length === 0) return null;
    const frame0 = pixelized.frames[0]!;
    if (exceedsEmbedLimit) {
      return { graphText: null, finalBuf: frame0, normalBuf: null, score: null };
    }
    const safeName = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(assetName.trim()) ? assetName.trim() : "ingested-sprite";
    try {
      let graphText = buildIngestedGraph(pixelized, {
        name: safeName,
        mode: saveMode,
        ...(saveMode === "link" ? { sourceFileRel: `./assets/${safeName}.png`, prePixelized: true } : {}),
        sampleMode,
        removeBg,
        paletteLock: palettePreset,
        ...(palettePreset === "auto" ? { maxColors } : {}),
        dither,
        autoNormal,
        addOutline,
        cleanJaggies,
        hd2d: autoNormal,
        tile: tileable,
      });
      if (autoNormal) {
        try {
          graphText = setNodeValue(graphText, "hd2d", "mode", autoNormalMode);
          graphText = setNodeValue(graphText, "hd2d", "depth", Number(normalDepth.toFixed(2)));
        } catch {
          // ノード名が異なる場合は既定値を使用
        }
      }
      const compiled = compileGraphText(graphText, {
        loadImage: () => ({ width: frame0.width, height: frame0.height, rgba: frame0.rgba }),
      });
      if (!compiled.graph) {
        return { graphText, finalBuf: frame0, normalBuf: null, score: null };
      }
      const rendered = renderGraph(compiled.graph);
      const score = scoreRender(compiled.graph, rendered, compiled.issues);
      return {
        graphText,
        finalBuf: rendered.frames[0] ?? frame0,
        normalBuf: rendered.normalFrames?.[0] ?? null,
        score,
      };
    } catch {
      return null;
    }
  }, [
    pixelized,
    exceedsEmbedLimit,
    assetName,
    saveMode,
    sampleMode,
    removeBg,
    palettePreset,
    maxColors,
    dither,
    autoNormal,
    autoNormalMode,
    normalDepth,
    addOutline,
    cleanJaggies,
    tileable,
  ]);

  // 1x 実寸プレビュー描画
  useEffect(() => {
    if (actualCanvasRef.current && previewBuild?.finalBuf) {
      blitBufferToCanvas(actualCanvasRef.current, previewBuild.finalBuf);
    }
  }, [previewBuild?.finalBuf]);

  const nameValid = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(assetName.trim());

  const handleSaveNew = async () => {
    if (!transport.saveIngest || !pixelized || !previewBuild?.graphText || !nameValid || exceedsEmbedLimit) return;
    setBusy(true);
    setError(null);
    setSaveResult(null);
    try {
      const cleanName = assetName.trim();
      const frame0 = pixelized.frames[0]!;
      const res = await transport.saveIngest({
        name: cleanName,
        mode: saveMode,
        graphText: previewBuild.graphText,
        ...(saveMode === "link"
          ? {
              image: {
                width: frame0.width,
                height: frame0.height,
                rgbaBase64: encodeBytesBase64(frame0.rgba),
              },
            }
          : {}),
        overwrite,
      });
      setSaveResult(res);
      onFilesChanged(res.files);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleInsertCurrent = async () => {
    if (!transport.saveIngest || !pixelized || !nameValid || !editable || !canInsertIntoGraph) return;
    const expectedFile = currentFile;
    const expectedRevision = currentRevision;
    setBusy(true);
    setError(null);
    setSaveResult(null);
    try {
      const cleanName = assetName.trim();
      const frame0 = pixelized.frames[0]!;
      const res = await transport.saveIngest({
        name: cleanName,
        mode: "asset-only",
        image: {
          width: frame0.width,
          height: frame0.height,
          rgbaBase64: encodeBytesBase64(frame0.rgba),
        },
        overwrite,
      });
      setSaveResult(res);
      onFilesChanged(res.files);
      if (res.imagePath) {
        const inserted = onInsertIntoGraph({
          expectedFile,
          expectedRevision,
          imageRelPath: `./${res.imagePath}`,
          imageData: { width: frame0.width, height: frame0.height, rgba: new Uint8Array(frame0.rgba) },
          autoNormal,
          autoNormalMode,
          normalDepth,
        });
        if (!inserted) {
          setError("保存中に開いているファイルまたはリビジョンが切り替わったため、グラフへの自動挿入を中止しました（PNG は保存済みです）。");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="px-main px-ingest" data-testid="ingest-studio">
      {/* 左＆中央ステージ: ドロップゾーン + 3 面リアルタイム変換プレビュー */}
      <div className="px-stage">
        <div className="px-head">
          <Button size="sm" variant="secondary" onClick={() => fileInputRef.current?.click()} data-testid="ingest-pick-btn">
            <PlusIcon size={14} /> 画像を選択 (PNG/WebP/JPEG)
          </Button>
          <Button size="sm" variant="ghost" onClick={handleLoadDemo} data-testid="ingest-load-demo">
            デモ画像を読込
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/webp,image/jpeg"
            style={{ display: "none" }}
            data-testid="ingest-file-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFileSelected(f);
              e.target.value = "";
            }}
          />

          {previewBuild?.normalBuf && (
            <button
              type="button"
              className="px-toggle-btn"
              aria-pressed={use2dLight}
              onClick={() => setUse2dLight((v) => !v)}
              data-testid="ingest-toggle-2d-light"
            >
              <SunIcon size={14} /> 2D ライト確認
            </button>
          )}

          <div className="px-grow" />
          {pixelized && (
            <div className="px-row" style={{ gap: 6 }}>
              <Badge tone="neutral">
                {pixelized.stats.sourceWidth}×{pixelized.stats.sourceHeight} → {pixelized.stats.targetWidth}×{pixelized.stats.targetHeight}
              </Badge>
              <Badge tone="neutral">
                検出ピッチ {pixelized.stats.detectedPitchX}×{pixelized.stats.detectedPitchY}px (信頼度 {Math.round(pixelized.stats.gridConfidence * 100)}%)
              </Badge>
              <Badge tone="neutral">{pixelized.stats.outputColors} 色</Badge>
              {previewBuild?.score && (
                <Badge tone={previewBuild.score.total >= 90 ? "success" : "primary"}>
                  <span data-testid="ingest-score-badge">
                    品質 {previewBuild.score.grade} · {previewBuild.score.total}
                  </span>
                </Badge>
              )}
            </div>
          )}
        </div>

        <div
          className={`px-ingest-stage${dragActive ? " is-drag" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const f = e.dataTransfer.files?.[0];
            if (f) void handleFileSelected(f);
          }}
        >
          {!sourceImage ? (
            <div className="px-ingest-dropzone" data-testid="ingest-dropzone">
              <div className="px-ingest-dropzone__title">AI 生成 PNG / 参考画像をここへドラッグ＆ドロップ</div>
              <p className="px-caption">
                Nano Banana 3 などの高解像度 AI 画像を自動グリッド検出・背景除去・OKLCH 減色・`pixel.autoNormal`（HD-2D 法線＆自発光）で
                即編集可能な `*.px.json` へ変換します。変換プレビューはすべてブラウザ内で完結します。
              </p>
              <div className="px-row" style={{ gap: 8, marginTop: 8 }}>
                <Button size="sm" variant="primary" onClick={() => fileInputRef.current?.click()}>
                  画像ファイルを選択
                </Button>
                <Button size="sm" variant="secondary" onClick={handleLoadDemo}>
                  デモ用クリスタルで試す
                </Button>
              </div>
            </div>
          ) : (
            <div className="px-ingest-grid" data-testid="ingest-preview-grid">
              {/* Panel 1: 元画像 */}
              <div className="px-ingest-card">
                <div className="px-ingest-card__head">
                  <span className="px-field__label">1. 元画像 (Raw)</span>
                  <span className="px-caption px-mono">
                    {sourceName} ({sourceImage.width}×{sourceImage.height})
                  </span>
                </div>
                <div className={`px-ingest-card__view px-bg-${bg}`}>
                  <canvas
                    ref={rawCanvasRef}
                    style={{ maxWidth: 220, maxHeight: 220, objectFit: "contain", display: "block" }}
                  />
                </div>
              </div>

              {/* Panel 2: ドット絵変換結果（2D ライト対応） */}
              <div className="px-ingest-card">
                <div className="px-ingest-card__head">
                  <span className="px-field__label">
                    2. 変換結果 {use2dLight && previewBuild?.normalBuf ? "（2D ライト適用中・マウスで移動）" : ""}
                  </span>
                  {pixelized && (
                    <span className="px-caption px-mono">
                      背景: {pixelized.stats.bgDetected} / 半透明除去: {pixelized.stats.semiAlphaRemoved}px
                    </span>
                  )}
                </div>
                <div className={`px-ingest-card__view px-bg-${bg}`}>
                  {previewBuild?.finalBuf ? (
                    <PixelPreviewCanvas
                      buffer={previewBuild.finalBuf}
                      normalBuf={previewBuild.normalBuf}
                      use2dLight={use2dLight && Boolean(previewBuild.normalBuf)}
                      lightPos={lightPos}
                      displaySize={220}
                      onLightMove={(nx, ny) => setLightPos({ x: nx, y: ny })}
                      testId="ingest-result-canvas"
                    />
                  ) : (
                    <span className="px-caption">変換中…</span>
                  )}
                </div>
                {previewBuild?.finalBuf && (
                  <div className="px-ingest-card__foot">
                    <span className="px-caption">1x 実寸:</span>
                    <div className={`px-ingest-1x px-bg-${bg}`}>
                      <canvas
                        ref={actualCanvasRef}
                        className="px-pixel-canvas"
                        style={{ width: `${previewBuild.finalBuf.width}px`, height: `${previewBuild.finalBuf.height}px` }}
                      />
                    </div>
                    <span className="px-caption px-mono">
                      {previewBuild.finalBuf.width}×{previewBuild.finalBuf.height}
                    </span>
                  </div>
                )}
              </div>

              {/* Panel 3: HD-2D 自動法線マップ */}
              <div className="px-ingest-card">
                <div className="px-ingest-card__head">
                  <span className="px-field__label">3. HD-2D 自動法線 (pixel.autoNormal)</span>
                  <span className="px-caption px-mono">
                    {autoNormal ? `${autoNormalMode} · depth ${normalDepth.toFixed(1)}` : "OFF"}
                  </span>
                </div>
                <div className={`px-ingest-card__view px-bg-${bg}`}>
                  {autoNormal && previewBuild?.normalBuf ? (
                    <PixelPreviewCanvas
                      buffer={previewBuild.normalBuf}
                      displaySize={220}
                      testId="ingest-normal-canvas"
                    />
                  ) : (
                    <span className="px-caption">pixel.autoNormal が無効です</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 右サイドバー: パラメータ調整 & 保存アクション */}
      <aside className="px-side">
        <div className="px-sec__head">
          <span className="px-sec__toggle">変換設定 (pixelize & autoNormal)</span>
        </div>
        <div className="px-sec__body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {/* 出力解像度 */}
          <div className="px-field">
            <span className="px-field__label">出力サイズ（0 で自動グリッド推定）</span>
            <div className="px-row" style={{ gap: 4, flexWrap: "wrap" }}>
              {SIZE_PRESETS.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  className="px-toggle-btn"
                  aria-pressed={targetWidth === sz && targetHeight === sz}
                  onClick={() => {
                    setTargetWidth(sz);
                    setTargetHeight(sz);
                  }}
                  data-testid={`ingest-size-${sz}`}
                >
                  {sz === 0 ? "自動" : `${sz}px`}
                </button>
              ))}
            </div>
            <div className="px-row" style={{ gap: 8, marginTop: 4 }}>
              <label className="px-row" style={{ gap: 4 }}>
                <span className="px-caption">幅</span>
                <input
                  type="number"
                  className="px-num-input"
                  min={0}
                  max={256}
                  value={targetWidth}
                  onChange={(e) => setTargetWidth(Math.max(0, Math.min(256, Math.round(Number(e.target.value) || 0))))}
                  data-testid="ingest-width-input"
                />
              </label>
              <label className="px-row" style={{ gap: 4 }}>
                <span className="px-caption">高</span>
                <input
                  type="number"
                  className="px-num-input"
                  min={0}
                  max={256}
                  value={targetHeight}
                  onChange={(e) => setTargetHeight(Math.max(0, Math.min(256, Math.round(Number(e.target.value) || 0))))}
                  data-testid="ingest-height-input"
                />
              </label>
            </div>
          </div>

          <div className="px-row" style={{ gap: 8 }}>
            <label className="px-field" style={{ flex: 1 }}>
              <span className="px-field__label">サンプリング</span>
              <select
                className="px-select-sm"
                value={sampleMode}
                onChange={(e) => setSampleMode(e.target.value as PixelizeSampleMode)}
                data-testid="ingest-sample-mode"
              >
                {PIXELIZE_SAMPLE_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="px-field" style={{ flex: 1 }}>
              <span className="px-field__label">収め方</span>
              <select
                className="px-select-sm"
                value={fitMode}
                onChange={(e) => setFitMode(e.target.value as PixelizeFitMode)}
              >
                {PIXELIZE_FIT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* 背景除去 */}
          <div className="px-row" style={{ gap: 8 }}>
            <label className="px-field" style={{ flex: 1 }}>
              <span className="px-field__label">背景除去</span>
              <select
                className="px-select-sm"
                value={removeBg}
                onChange={(e) => setRemoveBg(e.target.value as PixelizeBgMode)}
                data-testid="ingest-bg-mode"
              >
                {PIXELIZE_BG_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="px-field" style={{ flex: 1 }}>
              <span className="px-field__label">背景許容 ({bgTolerance})</span>
              <input
                type="range"
                min={8}
                max={80}
                value={bgTolerance}
                onChange={(e) => setBgTolerance(Number(e.target.value))}
              />
            </label>
          </div>

          {/* パレット＆ディザ */}
          <div className="px-field">
            <span className="px-field__label">パレット量子化</span>
            <select
              className="px-select-sm"
              value={palettePreset}
              onChange={(e) => setPalettePreset(e.target.value)}
              data-testid="ingest-palette-select"
            >
              {PALETTE_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="px-row" style={{ gap: 8 }}>
            {palettePreset === "auto" && (
              <label className="px-field" style={{ flex: 1 }}>
                <span className="px-field__label">最大色数 ({maxColors})</span>
                <input
                  type="range"
                  min={2}
                  max={32}
                  value={maxColors}
                  onChange={(e) => setMaxColors(Number(e.target.value))}
                />
              </label>
            )}
            <label className="px-field" style={{ flex: 1 }}>
              <span className="px-field__label">ディザ</span>
              <select className="px-select-sm" value={dither} onChange={(e) => setDither(e.target.value as DitherMode)}>
                {DITHER_OPTIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <Switch label="孤立 1px ノイズ自動除去" checked={cleanOrphans} onChange={setCleanOrphans} />
          <Switch label="選択的アウトライン付与 (--selout)" checked={addOutline} onChange={setAddOutline} />
          <Switch label="ジャギー＆L字二重角整理" checked={cleanJaggies} onChange={setCleanJaggies} />
          <Switch label="シームレスタイル折り返し (--tileable)" checked={tileable} onChange={setTileable} />

          {/* HD-2D pixel.autoNormal */}
          <div className="px-export-opts">
            <Switch
              label="HD-2D 自動法線 & 自発光 (pixel.autoNormal)"
              checked={autoNormal}
              onChange={setAutoNormal}
              data-testid="ingest-auto-normal-switch"
            />
            {autoNormal && (
              <div className="px-row" style={{ gap: 8 }}>
                <label className="px-field" style={{ flex: 1 }}>
                  <span className="px-field__label">法線モード</span>
                  <select
                    className="px-select-sm"
                    value={autoNormalMode}
                    onChange={(e) => setAutoNormalMode(e.target.value as AutoNormalMode)}
                    data-testid="ingest-normal-mode"
                  >
                    {AUTO_NORMAL_MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="px-field" style={{ flex: 1 }}>
                  <span className="px-field__label">立体勾配 ({normalDepth.toFixed(1)})</span>
                  <input
                    type="range"
                    min={0.4}
                    max={3.5}
                    step={0.1}
                    value={normalDepth}
                    onChange={(e) => setNormalDepth(Number(e.target.value))}
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {/* 保存＆挿入アクション */}
        <div className="px-sec__head">
          <span className="px-sec__toggle">ワークスペースへ保存 / 挿入</span>
        </div>
        <div className="px-sec__body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="px-field">
            <span className="px-field__label">アセット名（英数字・-_）</span>
            <input
              className="px-text-input px-text-input--mono"
              value={assetName}
              onChange={(e) => setAssetName(e.target.value)}
              placeholder="magic-crystal"
              data-testid="ingest-name-input"
            />
            {!nameValid && (
              <span className="px-caption" style={{ color: "var(--danger)" }}>
                英数字で始まり、英数字・ハイフン・アンダースコアのみ（最大64文字）にしてください。
              </span>
            )}
          </div>

          <div className="px-field">
            <span className="px-field__label">グラフ保存形式</span>
            <select
              className="px-select-sm"
              value={saveMode}
              onChange={(e) => setSaveMode(e.target.value as "embed" | "link")}
              data-testid="ingest-save-mode"
            >
              <option value="embed">draw.grid 埋め込み（単一 *.px.json）</option>
              <option value="link">assets/*.png + image.load（非破壊リンク）</option>
            </select>
          </div>

          <Switch label="既存ファイルの上書きを許可する" checked={overwrite} onChange={setOverwrite} />

          {exceedsEmbedLimit && (
            <Alert tone="warning" title="embed 形式の色数上限（82色）超過">
              <span data-testid="ingest-embed-limit-warn">
                現在 {pixelized?.paletteHexes.length} 色あるため draw.grid 埋め込みは保存できません。パレット減色を有効にするか link 形式へ切り替えてください。
              </span>
            </Alert>
          )}

          <Button
            size="sm"
            variant="primary"
            disabled={!previewBuild?.graphText || !nameValid || exceedsEmbedLimit || busy || !transport.saveIngest}
            onClick={() => void handleSaveNew()}
            data-testid="ingest-save-new"
          >
            <DownloadIcon size={14} /> {busy ? "保存中…" : `新規 ${assetName.trim() || "asset"}.px.json を保存`}
          </Button>

          <Button
            size="sm"
            variant="secondary"
            disabled={!pixelized || !nameValid || !editable || !canInsertIntoGraph || busy || !transport.saveIngest}
            onClick={() => void handleInsertCurrent()}
            data-testid="ingest-insert-current"
          >
            <PlusIcon size={14} /> 現在のグラフ ({currentFile || "未選択"}) へ挿入
          </Button>

          {error && (
            <Alert tone="danger" title="取り込み保存エラー">
              <span data-testid="ingest-error">{error}</span>
            </Alert>
          )}

          {saveResult && (
            <Alert tone="info" title="保存しました">
              <div data-testid="ingest-save-result" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div className="px-mono">
                  {saveResult.file ?? saveResult.imagePath}
                  {saveResult.file && saveResult.imagePath ? ` + ${saveResult.imagePath}` : ""}
                </div>
                {saveResult.file && (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => void onOpenSavedFile(saveResult.file!)}
                    data-testid="ingest-open-saved"
                  >
                    保存したグラフを開く
                  </Button>
                )}
              </div>
            </Alert>
          )}
        </div>
      </aside>
    </div>
  );
}
