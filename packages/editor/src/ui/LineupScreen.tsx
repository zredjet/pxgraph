// Phase 13: マルチアセット 1:1 並置キャンバス（Lineup Screen）。
// フォルダ内の複数 *.px.json を共通接地ライン上に実寸 1:1 比率で並べて比較し、クリックでそのまま編集へ切り替えられる。

import type { LineupAssetItem } from "@pxgraph/core";
import { useEffect, useRef, useState } from "react";
import { Badge, Button } from "../aizome/components";
import type { PreviewBg } from "../model/canvas";
import { decodeBase64Rgba } from "../model/graph";

export interface LineupScreenProps {
  items: readonly LineupAssetItem[];
  loading: boolean;
  activeFile: string;
  bg: PreviewBg;
  onBgChange: (bg: PreviewBg) => void;
  onRefresh: () => void;
  onSelectFile: (file: string) => void;
}

function AssetSpriteCanvas({ item, zoom }: { item: LineupAssetItem; zoom: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    cv.width = item.width;
    cv.height = item.height;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const dec = decodeBase64Rgba(item.width, item.height, item.rgba);
    const img = ctx.createImageData(item.width, item.height);
    img.data.set(dec.rgba);
    ctx.putImageData(img, 0, 0);
  }, [item]);

  return (
    <canvas
      ref={ref}
      className="px-pixel-canvas"
      style={{ width: `${item.width * zoom}px`, height: `${item.height * zoom}px` }}
    />
  );
}

export function LineupScreen({
  items,
  loading,
  activeFile,
  bg,
  onBgChange,
  onRefresh,
  onSelectFile,
}: LineupScreenProps) {
  const [zoom, setZoom] = useState(3);
  const [showGround, setShowGround] = useState(true);

  const maxAnchorY = Math.max(16, ...items.map((it) => it.anchor[1] || it.height));
  const maxBelow = Math.max(4, ...items.map((it) => Math.max(0, it.height - (it.anchor[1] || it.height))));
  const stageHeight = (maxAnchorY + maxBelow) * zoom + 24;

  return (
    <div className="px-lineup" data-testid="lineup-screen">
      <div className="px-head">
        <span className="px-caption" style={{ fontWeight: 600 }}>
          マルチアセット 1:1 並置キャンバス（{items.length} 素材・共通接地ライン比較）
        </span>
        <div className="px-grow" />
        <button
          type="button"
          className="px-toggle-btn"
          aria-pressed={showGround}
          onClick={() => setShowGround((v) => !v)}
        >
          接地ライン
        </button>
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
        <div className="px-segment" role="group" aria-label="拡大倍率">
          {[1, 2, 3, 4].map((z) => (
            <button key={z} type="button" aria-pressed={zoom === z} onClick={() => setZoom(z)}>
              {z}x
            </button>
          ))}
        </div>
        <Button size="sm" variant="secondary" onClick={onRefresh} disabled={loading}>
          {loading ? "更新中…" : "再読み込み"}
        </Button>
      </div>

      <div className="px-lineup__stage" data-bg={bg}>
        {loading && items.length === 0 ? (
          <p className="px-empty">フォルダ内のアセットを読み込んでいます…</p>
        ) : items.length === 0 ? (
          <p className="px-empty">並置できる *.px.json 素材が見つかりません。</p>
        ) : (
          <div className="px-lineup__row" style={{ minHeight: `${stageHeight}px` }}>
            {showGround && (
              <div
                className="px-lineup__ground"
                style={{ top: `${maxAnchorY * zoom + 12}px` }}
                aria-hidden="true"
              />
            )}
            {items.map((item) => {
              const anchorY = item.anchor[1] || item.height;
              const padTop = (maxAnchorY - anchorY) * zoom + 12;
              const isCurrent = item.file === activeFile;
              return (
                <button
                  key={item.file}
                  type="button"
                  className={`px-lineup__card${isCurrent ? " is-active" : ""}`}
                  onClick={() => onSelectFile(item.file)}
                  data-testid={`lineup-card-${item.file}`}
                  title={`${item.file} を開いて編集`}
                >
                  <div className="px-lineup__sprite" style={{ paddingTop: `${padTop}px`, minHeight: `${stageHeight - 16}px` }}>
                    <AssetSpriteCanvas item={item} zoom={zoom} />
                  </div>
                  <div className="px-lineup__meta">
                    <span className="px-mono px-lineup__name">{item.file.replace(/\.px\.json$/, "")}</span>
                    <span className="px-caption">
                      {item.width}×{item.height} · {item.frames}F · {item.colors}色
                    </span>
                    <Badge tone={item.score >= 90 ? "success" : item.score >= 75 ? "primary" : "warning"}>
                      {item.score}{item.grade}
                    </Badge>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
