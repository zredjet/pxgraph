// Phase 31: RPG ツクール MZ Tier 2 シートアセンブラ
// （8 キャラまとめシート 12×8・! / !$ オブジェクト・IconSet.png 16 列・img/faces/ 4×2 顔グラ）。
// 純粋な TypeScript（Node・ブラウザ両対応、外部依存ゼロ、完全決定的、厳密整数最近傍拡大のみ）。

import type { Direction4, Rgba } from "../graph/types";
import { PixelBuffer } from "./buffer";
import { bakeNormalOverrideIfNeeded, clearPixelMeta, copyPixelMeta } from "./channels";
import { scalePixelBufferNearest, type RpgMakerTileSize } from "./rpgmaker";

export const RPGMAKER_CHAR8_COLS = 4;
export const RPGMAKER_CHAR8_ROWS = 2;
export const RPGMAKER_CHAR8_MAX_SLOTS = 8;

export const RPGMAKER_ICON_COLS = 16;
export const RPGMAKER_ICON_SIZES = [16, 24, 32, 48] as const;
export type RpgMakerIconSize = (typeof RPGMAKER_ICON_SIZES)[number];

export const RPGMAKER_FACE_COLS = 4;
export const RPGMAKER_FACE_ROWS = 2;
export const RPGMAKER_FACE_MAX_SLOTS = 8;
export const RPGMAKER_FACE_DEFAULT_SIZE = 144;

export type RpgMakerObjectAnimation = "loop" | "step4";
export type RpgMakerCellAlign = "center" | "bottom-center" | "top-left";

export function isRpgMakerIconSize(n: number): n is RpgMakerIconSize {
  return n === 16 || n === 24 || n === 32 || n === 48;
}

/** `#RRGGBB` / `#RRGGBBAA` を RGBA 配列へパースする。 */
export function parseRpgMakerHexColor(hex: string): Rgba | null {
  const s = hex.trim();
  const m = s.match(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
  if (!m) return null;
  const raw = m[1]!;
  const r = parseInt(raw.slice(0, 2), 16);
  const g = parseInt(raw.slice(2, 4), 16);
  const b = parseInt(raw.slice(4, 6), 16);
  const a = raw.length === 8 ? parseInt(raw.slice(6, 8), 16) : 255;
  return [r, g, b, a];
}

/** 任意のフレーム数から RPG ツクール 3 コマ歩行（左足・ニュートラル中央・右足）の 3 インデックスを選ぶ。 */
export function pickRpgMakerThreeSteps(frameCount: number): readonly [number, number, number] {
  if (frameCount <= 1) return [0, 0, 0];
  if (frameCount === 2) return [1, 0, 1];
  if (frameCount === 3) return [0, 1, 2];
  const strideA = Math.max(1, Math.floor(frameCount / 4));
  const strideB = Math.min(frameCount - 1, Math.floor((frameCount * 3) / 4));
  return [strideA, 0, strideB];
}

/** 単一ファイル名（パス区切り・トラバーサル禁止）を検証する。 */
export function validateRpgMakerFileStem(rawName: string, label: string): string {
  const trimmed = rawName.trim().replace(/\.png$/i, "");
  if (!trimmed) {
    throw new Error(`${label} が空です。`);
  }
  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("..") || trimmed === ".") {
    throw new Error(`${label} "${rawName}" にパス区切り文字（/ \\）や ".." は使用できません。単一のファイル名を指定してください。`);
  }
  return trimmed;
}

/**
 * 8 キャラまとめシート（`$` なし）用ファイル名を検証・正規化する。
 * 先頭プレフィックス（`!` / `$` 連続部）に `$` が含まれると RPG ツクール MZ が単体 3×4 シートと誤認するため拒否する。
 */
export function resolveRpgMakerChar8FileName(baseName: string, objectFlag: boolean): string {
  const trimmed = validateRpgMakerFileStem(baseName, "8 キャラシートのファイル名（--name / atlas）");
  const m = trimmed.match(/^([!$]*)(.*)$/);
  const prefix = m ? m[1]! : "";
  const clean = m ? m[2]! : trimmed;
  if (prefix.includes("$")) {
    throw new Error(
      `8 キャラまとめシートのファイル名 "${baseName}" に "$" は付けられません（"$" 付きは MZ が単体 3×4 シートと認識します）。`,
    );
  }
  if (!clean) {
    throw new Error(`8 キャラシートのファイル名 "${baseName}" が空です。`);
  }
  const isObj = objectFlag || prefix.includes("!");
  return `${isObj ? "!" : ""}${clean}.png`;
}

function countOpaque(buf: PixelBuffer): number {
  let n = 0;
  for (let i = 3; i < buf.rgba.length; i += 4) {
    if (buf.rgba[i]! > 0) n++;
  }
  return n;
}

function blitAligned(
  src: PixelBuffer,
  dst: PixelBuffer,
  cellX: number,
  cellY: number,
  cellW: number,
  cellH: number,
  align: RpgMakerCellAlign,
  flipX = false,
): void {
  const copyW = Math.min(cellW, src.width);
  const copyH = Math.min(cellH, src.height);
  const ox = align === "top-left" ? 0 : Math.floor((cellW - copyW) / 2);
  const oy =
    align === "top-left"
      ? 0
      : align === "center"
        ? Math.floor((cellH - copyH) / 2)
        : cellH - copyH;

  for (let y = 0; y < copyH; y++) {
    const dy = cellY + oy + y;
    if (dy < 0 || dy >= dst.height) continue;
    for (let x = 0; x < copyW; x++) {
      const dx = cellX + ox + x;
      if (dx < 0 || dx >= dst.width) continue;
      const sx = flipX ? copyW - 1 - x : x;
      const si = y * src.width + sx;
      const sp = si * 4;
      const sa = src.rgba[sp + 3]!;
      if (sa === 0) continue;
      const di = dy * dst.width + dx;
      const dp = di * 4;
      const prevDa = dst.rgba[dp + 3]!;
      if (sa === 255 || prevDa === 0) {
        dst.rgba[dp] = src.rgba[sp]!;
        dst.rgba[dp + 1] = src.rgba[sp + 1]!;
        dst.rgba[dp + 2] = src.rgba[sp + 2]!;
        dst.rgba[dp + 3] = sa;
      } else {
        // セル背景色（bgColor）上への正しいアルファ合成
        const da = prevDa / 255;
        const saF = sa / 255;
        const outA = saF + da * (1 - saF);
        dst.rgba[dp] = Math.round((src.rgba[sp]! * saF + dst.rgba[dp]! * da * (1 - saF)) / outA);
        dst.rgba[dp + 1] = Math.round((src.rgba[sp + 1]! * saF + dst.rgba[dp + 1]! * da * (1 - saF)) / outA);
        dst.rgba[dp + 2] = Math.round((src.rgba[sp + 2]! * saF + dst.rgba[dp + 2]! * da * (1 - saF)) / outA);
        dst.rgba[dp + 3] = Math.min(255, Math.round(outA * 255));
      }
      copyPixelMeta(src, si, dst, di, flipX, sa, prevDa);
    }
  }
}

function fillRectRgba(dst: PixelBuffer, rx: number, ry: number, rw: number, rh: number, rgba: Rgba): void {
  const [r, g, b, a] = rgba;
  if (a === 0) return;
  for (let y = ry; y < ry + rh; y++) {
    if (y < 0 || y >= dst.height) continue;
    for (let x = rx; x < rx + rw; x++) {
      if (x < 0 || x >= dst.width) continue;
      const p = (y * dst.width + x) * 4;
      dst.rgba[p] = r;
      dst.rgba[p + 1] = g;
      dst.rgba[p + 2] = b;
      dst.rgba[p + 3] = a;
    }
  }
}

// ---------------------------------------------------------------------------
// 1. RPG ツクール MZ 8 キャラまとめシート（12×8 コマ、最大 8 体）
// ---------------------------------------------------------------------------

export interface RpgMakerChar8SlotInput {
  readonly name: string;
  readonly source: string;
  /** 明示スロット番号（0..7）。省略時は空きスロットへ自動配置。 */
  readonly slot?: number;
  /** 明示整数倍率（1..16）。 */
  readonly scale?: number;
  /** 実 4 方向フレーム（down/left/right/up）。 */
  readonly frames4Dir?: Partial<Record<Direction4, readonly PixelBuffer[]>>;
  /** 単一方向フレーム（オブジェクトや 1 方向キャラ向け）。 */
  readonly frames?: readonly PixelBuffer[];
  /** 単一方向オブジェクト時の行割当方式（loop=全行アニメ / step4=MZ 扉・宝箱の 4 段階開閉）。 */
  readonly objectAnimation?: RpgMakerObjectAnimation;
  /** 使用したクリップ名（メタデータ記録用）。 */
  readonly clipUsed?: string;
}

export interface RpgMakerChar8Options {
  /** `!` オブジェクトシート（6px ずらし＆茂み半透明無効）として扱うか。 */
  readonly object?: boolean;
  /** オブジェクト単一方向時の既定アニメ方式（既定 "loop"）。 */
  readonly objectAnimation?: RpgMakerObjectAnimation;
  /** 目標タイルサイズ（16/24/32/48）。整数約数の場合のみ自動拡大（非約数はミクセル防止で 1x）。 */
  readonly tileSize?: RpgMakerTileSize;
  /** 全スロット共通の既定整数拡大倍率（1..16）。 */
  readonly scale?: number;
  /** 1 コマのセルサイズ `[w, h]` を明示固定する場合に指定。 */
  readonly cellSize?: readonly [number, number];
}

export interface RpgMakerChar8Placement {
  readonly name: string;
  readonly source: string;
  readonly slotIndex: number;
  readonly slotCol: number;
  readonly slotRow: number;
  readonly native4Dir: boolean;
  readonly objectAnimation?: RpgMakerObjectAnimation;
  readonly clipUsed?: string;
  readonly scale: number;
  readonly sourceCellSize: readonly [number, number];
  readonly pixelRect: readonly [number, number, number, number];
}

export interface RpgMakerChar8Result {
  readonly buffer: PixelBuffer;
  readonly cellSize: readonly [number, number];
  readonly objectCharacter: boolean;
  readonly placements: readonly RpgMakerChar8Placement[];
  readonly warnings: readonly string[];
}

const CHAR_DIR_ORDER: readonly Direction4[] = ["down", "left", "right", "up"];

interface PreparedCharSlot {
  readonly input: RpgMakerChar8SlotInput;
  readonly slotIndex: number;
  readonly native4Dir: boolean;
  readonly objectAnimation?: RpgMakerObjectAnimation;
  readonly scale: number;
  readonly explicitScale: boolean;
  readonly srcW: number;
  readonly srcH: number;
  readonly scaledW: number;
  readonly scaledH: number;
  readonly rows: readonly {
    readonly dir: Direction4;
    readonly frames: readonly [PixelBuffer, PixelBuffer, PixelBuffer];
    readonly flipX: boolean;
  }[];
}

/**
 * 最大 8 体のキャラクター（または `!` オブジェクト）を RPG ツクール MZ 標準の
 * 8 キャラシート（4 列 × 2 行 = 12×8 コマ、`$` なし）へ決定的に結合する。
 */
export function assembleRpgMakerCharacterSheet8(
  entries: readonly RpgMakerChar8SlotInput[],
  options: RpgMakerChar8Options = {},
): RpgMakerChar8Result {
  if (entries.length === 0) {
    throw new Error("8 キャラまとめシートの入力が 0 件です（1〜8 体を指定してください）。");
  }
  if (options.scale !== undefined && (!Number.isInteger(options.scale) || options.scale < 1 || options.scale > 16)) {
    throw new Error(`scale (${options.scale}) は 1〜16 の整数を指定してください。`);
  }
  if (options.cellSize !== undefined) {
    const [cw, ch] = options.cellSize;
    if (!Number.isInteger(cw) || !Number.isInteger(ch) || cw < 1 || ch < 1 || cw > 1024 || ch > 1024) {
      throw new Error(`cellSize ([${cw}, ${ch}]) は 1〜1024 の正の整数で指定してください。`);
    }
  }

  const warnings: string[] = [];
  const used = new Set<number>();

  // 2 パス配置: 明示スロット指定を先に確定し、自動配置と衝突させない
  const ordered = [
    ...entries.filter((e) => e.slot !== undefined),
    ...entries.filter((e) => e.slot === undefined),
  ];

  const prepared: PreparedCharSlot[] = [];

  for (const entry of ordered) {
    let slot = entry.slot;
    if (slot !== undefined) {
      if (!Number.isInteger(slot) || slot < 0 || slot >= RPGMAKER_CHAR8_MAX_SLOTS) {
        throw new Error(`8 キャラシートのスロット番号 ${slot} は範囲外です（0〜7 を指定してください）。`);
      }
      if (used.has(slot)) {
        throw new Error(`8 キャラシートのスロット ${slot} が重複しています（"${entry.name}"）。`);
      }
    } else {
      let auto = 0;
      while (auto < RPGMAKER_CHAR8_MAX_SLOTS && used.has(auto)) auto++;
      if (auto >= RPGMAKER_CHAR8_MAX_SLOTS) {
        throw new Error(`8 キャラシートの上限（8 体）を超えました（"${entry.name}"）。`);
      }
      slot = auto;
    }
    used.add(slot);

    const dirMap = entry.frames4Dir;
    const availDirs = dirMap
      ? CHAR_DIR_ORDER.filter((d) => {
          const arr = dirMap[d];
          return Boolean(arr && arr.length > 0);
        })
      : [];

    const explicitAnim = entry.objectAnimation ?? options.objectAnimation;
    let native4Dir = false;
    let usedObjAnim: RpgMakerObjectAnimation | undefined;
    const rows: Array<{ dir: Direction4; frames: [PixelBuffer, PixelBuffer, PixelBuffer]; flipX: boolean }> = [];

    if (explicitAnim === "step4") {
      // 明示 step4 指定時は 4 方向配列の有無にかかわらず 4 段階開閉（down=閉 / left=開1 / right=開2 / up=全開）を優先
      usedObjAnim = "step4";
      const arr =
        entry.frames && entry.frames.length > 0
          ? entry.frames
          : dirMap && availDirs.length > 0
            ? (dirMap.down && dirMap.down.length > 0 ? dirMap.down : dirMap[availDirs[0]!]!)
            : [];
      if (arr.length === 0) {
        throw new Error(`キャラクター "${entry.name}" のフレームが空です。`);
      }
      if (arr.length < 4) {
        warnings.push(
          `${entry.name}: step4 モード（扉・宝箱の 4 段階開閉）に対しフレーム数が ${arr.length} 枚のため、端フレームを補完しました。`,
        );
      }
      for (let ri = 0; ri < 4; ri++) {
        const idx = arr.length === 1 ? 0 : Math.min(arr.length - 1, Math.round((ri * (arr.length - 1)) / 3));
        const f = arr[idx]!;
        rows.push({ dir: CHAR_DIR_ORDER[ri]!, frames: [f, f, f], flipX: false });
      }
    } else if (availDirs.length > 0 && dirMap) {
      native4Dir = availDirs.length === 4;
      if (!native4Dir) {
        const missing = CHAR_DIR_ORDER.filter((d) => !availDirs.includes(d));
        warnings.push(
          `${entry.name}: directions に一部未定義の向き（${missing.join(", ")}）があるため、既存の向きから補完しました。`,
        );
      }
      const allowMirror = !options.object;
      const firstAvail = dirMap[availDirs[0]!]!;
      const downSrc = dirMap.down && dirMap.down.length > 0 ? dirMap.down : firstAvail;
      const leftSrc =
        dirMap.left && dirMap.left.length > 0
          ? { arr: dirMap.left, flipX: false }
          : dirMap.right && dirMap.right.length > 0
            ? { arr: dirMap.right, flipX: allowMirror }
            : { arr: downSrc, flipX: false };
      const rightSrc =
        dirMap.right && dirMap.right.length > 0
          ? { arr: dirMap.right, flipX: false }
          : dirMap.left && dirMap.left.length > 0
            ? { arr: dirMap.left, flipX: allowMirror }
            : { arr: downSrc, flipX: false };
      const upSrc = dirMap.up && dirMap.up.length > 0 ? dirMap.up : downSrc;

      const rowSpecs: readonly { dir: Direction4; arr: readonly PixelBuffer[]; flipX: boolean }[] = [
        { dir: "down", arr: downSrc, flipX: false },
        { dir: "left", arr: leftSrc.arr, flipX: leftSrc.flipX },
        { dir: "right", arr: rightSrc.arr, flipX: rightSrc.flipX },
        { dir: "up", arr: upSrc, flipX: false },
      ];
      for (const spec of rowSpecs) {
        const tri = pickRpgMakerThreeSteps(spec.arr.length);
        rows.push({
          dir: spec.dir,
          frames: [spec.arr[tri[0]]!, spec.arr[tri[1]]!, spec.arr[tri[2]]!],
          flipX: spec.flipX,
        });
      }
    } else if (entry.frames && entry.frames.length > 0) {
      if (options.object || explicitAnim !== undefined) {
        usedObjAnim = explicitAnim ?? "loop";
      }
      const arr = entry.frames;
      const tri = pickRpgMakerThreeSteps(arr.length);
      const f3: [PixelBuffer, PixelBuffer, PixelBuffer] = [arr[tri[0]]!, arr[tri[1]]!, arr[tri[2]]!];
      const mirrorLeft = !options.object;
      rows.push({ dir: "down", frames: f3, flipX: false });
      rows.push({ dir: "left", frames: f3, flipX: mirrorLeft });
      rows.push({ dir: "right", frames: f3, flipX: false });
      rows.push({ dir: "up", frames: f3, flipX: false });
    } else {
      throw new Error(`キャラクター "${entry.name}" のフレームが空です。`);
    }

    // ソース寸法の把握と空フレーム検査
    let srcW = 1;
    let srcH = 1;
    let totalOpaque = 0;
    for (const r of rows) {
      for (const fr of r.frames) {
        srcW = Math.max(srcW, fr.width);
        srcH = Math.max(srcH, fr.height);
        totalOpaque += countOpaque(fr);
      }
    }
    if (totalOpaque === 0) {
      warnings.push(`${entry.name}: 全フレームが完全透明（描画ピクセル 0）です。`);
    }

    const explicitScaleValue = entry.scale ?? options.scale;
    let scale = 1;
    let explicitScale = false;
    if (explicitScaleValue !== undefined) {
      if (!Number.isInteger(explicitScaleValue) || explicitScaleValue < 1 || explicitScaleValue > 16) {
        throw new Error(`${entry.name}: scale (${explicitScaleValue}) は 1〜16 の整数を指定してください。`);
      }
      scale = explicitScaleValue;
      explicitScale = true;
    } else if (options.tileSize !== undefined) {
      const baseUnit = Math.min(srcW, srcH);
      if (baseUnit > 0 && options.tileSize % baseUnit === 0) {
        const candidate = options.tileSize / baseUnit;
        if (candidate <= 16) {
          scale = candidate;
        }
      } else {
        warnings.push(
          `${entry.name}: セルサイズ ${srcW}x${srcH} は目標タイルサイズ ${options.tileSize}px の整数約数ではないため、ミクセル防止のため等倍（${srcW}x${srcH}）を維持しました。`,
        );
      }
    }

    prepared.push({
      input: entry,
      slotIndex: slot,
      native4Dir,
      ...(usedObjAnim ? { objectAnimation: usedObjAnim } : {}),
      scale,
      explicitScale,
      srcW,
      srcH,
      scaledW: srcW * scale,
      scaledH: srcH * scale,
      rows,
    });
  }

  // 統一セルサイズ（MZ 8 キャラシートは bitmap.width/12 × bitmap.height/8 均等分割）
  let cellW = options.cellSize ? options.cellSize[0] : 1;
  let cellH = options.cellSize ? options.cellSize[1] : 1;
  if (options.cellSize) {
    for (const p of prepared) {
      if (p.scaledW > cellW || p.scaledH > cellH) {
        throw new Error(
          `${p.input.name}: 拡大後サイズ（${p.scaledW}x${p.scaledH}）が指定 cellSize（${cellW}x${cellH}）を超過しています。`,
        );
      }
    }
  } else {
    for (const p of prepared) {
      cellW = Math.max(cellW, p.scaledW);
      cellH = Math.max(cellH, p.scaledH);
    }
  }

  const outW = cellW * RPGMAKER_CHAR8_COLS * 3;
  const outH = cellH * RPGMAKER_CHAR8_ROWS * 4;
  if (outW > 8192 || outH > 8192) {
    throw new Error(`8 キャラシートの出力寸法（${outW}x${outH}）が上限（8192px）を超えています。scale を見直してください。`);
  }

  const distinctSizes = new Set(prepared.map((p) => `${p.scaledW}x${p.scaledH}`));
  if (distinctSizes.size > 1) {
    warnings.push(
      `8 キャラシート内で拡大後サイズが異なるキャラが混在しています（${[...distinctSizes].join(", ")}）。MZ 均等分割に合わせ ${cellW}x${cellH} へ底辺中央揃えで統一しました。`,
    );
  }
  const implicitScales = new Set(prepared.filter((p) => !p.explicitScale).map((p) => p.scale));
  if (implicitScales.size > 1) {
    warnings.push(
      `暗黙の拡大倍率（${[...implicitScales].sort((a, b) => a - b).join("x / ")}x）がシート内で混在しています。ドット密度を揃えるには --scale を明示指定してください。`,
    );
  }

  const out = new PixelBuffer(outW, outH);
  const placements: RpgMakerChar8Placement[] = [];

  for (const p of prepared) {
    const slotCol = p.slotIndex % RPGMAKER_CHAR8_COLS;
    const slotRow = Math.floor(p.slotIndex / RPGMAKER_CHAR8_COLS);
    const blockX = slotCol * 3 * cellW;
    const blockY = slotRow * 4 * cellH;

    for (let ri = 0; ri < 4; ri++) {
      const rSpec = p.rows[ri]!;
      for (let ci = 0; ci < 3; ci++) {
        const rawFrame = bakeNormalOverrideIfNeeded(rSpec.frames[ci]!);
        const scaledFrame = p.scale === 1 ? rawFrame : scalePixelBufferNearest(rawFrame, p.scale);
        blitAligned(
          scaledFrame,
          out,
          blockX + ci * cellW,
          blockY + ri * cellH,
          cellW,
          cellH,
          "bottom-center",
          rSpec.flipX,
        );
      }
    }

    placements.push({
      name: p.input.name,
      source: p.input.source,
      slotIndex: p.slotIndex,
      slotCol,
      slotRow,
      native4Dir: p.native4Dir,
      ...(p.objectAnimation ? { objectAnimation: p.objectAnimation } : {}),
      ...(p.input.clipUsed ? { clipUsed: p.input.clipUsed } : {}),
      scale: p.scale,
      sourceCellSize: [p.srcW, p.srcH],
      pixelRect: [blockX, blockY, cellW * 3, cellH * 4],
    });
  }

  placements.sort((a, b) => a.slotIndex - b.slotIndex);
  return {
    buffer: out,
    cellSize: [cellW, cellH],
    objectCharacter: Boolean(options.object),
    placements,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 2. RPG ツクール MZ IconSet.png パッカー（横 16 列固定、既定 32×32 = 幅 512px）
// ---------------------------------------------------------------------------

export interface RpgMakerIconInput {
  readonly name: string;
  readonly source: string;
  readonly buffer: PixelBuffer;
  /** 明示アイコン番号（0 始まり）。省略時は startIndex 以降へ自動連番配置。 */
  readonly index?: number;
  /** 明示整数倍率（1..16）。省略時は iconSize に収まる最大整数倍率を自動選択。 */
  readonly scale?: number;
  readonly align?: RpgMakerCellAlign;
}

export interface RpgMakerIconSetOptions {
  /** 1 アイコンのセルサイズ（16/24/32/48、MZ 標準は 32）。 */
  readonly iconSize?: RpgMakerIconSize;
  /** true（既定）のときインデックス 0 を「アイコンなし（完全透過）」として予約保護する。 */
  readonly reserveZero?: boolean;
  /** 自動配置の開始インデックス。baseSheet 指定時は既定で既存末尾（baseRows * 16）。 */
  readonly startIndex?: number;
  /** 既存 IconSet.png への非破壊追記ベースバッファ（幅 = 16 * iconSize、高さ = iconSize の倍数）。 */
  readonly baseSheet?: PixelBuffer;
  /** true のとき明示 index で既存 baseSheet の占有セル上書きを許可する（既定 false）。 */
  readonly allowOverwriteBase?: boolean;
  readonly align?: RpgMakerCellAlign;
  readonly defaultScale?: number;
}

export interface RpgMakerIconPlacement {
  readonly name: string;
  readonly source: string;
  readonly index: number;
  readonly col: number;
  readonly row: number;
  readonly scale: number;
  readonly sourceSize: readonly [number, number];
  readonly pixelRect: readonly [number, number, number, number];
}

export interface RpgMakerIconSetResult {
  readonly buffer: PixelBuffer;
  readonly iconSize: RpgMakerIconSize;
  readonly columns: number;
  readonly rows: number;
  readonly baseRows: number;
  readonly placements: readonly RpgMakerIconPlacement[];
  readonly indexByName: Readonly<Record<string, number>>;
  readonly warnings: readonly string[];
}

function isGridCellOccupied(buf: PixelBuffer, col: number, row: number, cellSize: number): boolean {
  const ox = col * cellSize;
  const oy = row * cellSize;
  for (let y = oy; y < oy + cellSize; y++) {
    if (y >= buf.height) break;
    for (let x = ox; x < ox + cellSize; x++) {
      if (x >= buf.width) break;
      if (buf.rgba[(y * buf.width + x) * 4 + 3]! > 0) return true;
    }
  }
  return false;
}

/**
 * アイコン素材群を RPG ツクール MZ 標準の `IconSet.png`（横 16 列固定、既定 32×32px = 幅 512px）へ
 * 厳密整数倍で決定的にパックする。既存 `IconSet.png` への非破壊追記（`baseSheet`）にも対応。
 */
export function assembleRpgMakerIconSet(
  entries: readonly RpgMakerIconInput[],
  options: RpgMakerIconSetOptions = {},
): RpgMakerIconSetResult {
  const iconSize: RpgMakerIconSize = options.iconSize ?? 32;
  if (!isRpgMakerIconSize(iconSize)) {
    throw new Error(`iconSize (${iconSize}) は 16 / 24 / 32 / 48 のいずれかを指定してください（既定 32）。`);
  }
  if (
    options.defaultScale !== undefined &&
    (!Number.isInteger(options.defaultScale) || options.defaultScale < 1 || options.defaultScale > 16)
  ) {
    throw new Error(`scale (${options.defaultScale}) は 1〜16 の整数を指定してください。`);
  }

  const baseSheet = options.baseSheet;
  let baseRows = 0;
  if (baseSheet) {
    const expectedW = RPGMAKER_ICON_COLS * iconSize;
    if (baseSheet.width !== expectedW || baseSheet.height < iconSize || baseSheet.height % iconSize !== 0) {
      throw new Error(
        `既存 IconSet 画像の寸法（${baseSheet.width}x${baseSheet.height}）が規格（幅 ${expectedW}px、高さ ${iconSize}px の倍数）と一致しません。`,
      );
    }
    baseRows = baseSheet.height / iconSize;
  }

  if (entries.length === 0 && !baseSheet) {
    throw new Error("IconSet の入力アイコンが 0 件です（1 件以上指定してください）。");
  }

  const reserveZero = options.reserveZero ?? true;
  const allowOverwriteBase = options.allowOverwriteBase ?? false;
  const baseSlotCount = baseRows * RPGMAKER_ICON_COLS;
  // decodePng 上限（高さ 4096px）と整合させ、出力した IconSet を --base へ確実に再入力可能にする
  const maxRows = Math.floor(4096 / iconSize);
  const maxAllowedIndex = maxRows * RPGMAKER_ICON_COLS - 1;

  if (baseSheet && reserveZero && isGridCellOccupied(baseSheet, 0, 0, iconSize)) {
    throw new Error(
      `既存 IconSet のインデックス 0 に描画ピクセルが存在するため reserveZero: true と競合します。既存 0 番をそのまま保持して追記するには --no-reserve-zero（reserveZero: false）を指定してください。`,
    );
  }

  let startIndex: number;
  if (options.startIndex !== undefined) {
    if (!Number.isInteger(options.startIndex) || options.startIndex < 0) {
      throw new Error(`startIndex (${options.startIndex}) は 0 以上の整数を指定してください。`);
    }
    if (options.startIndex === 0 && reserveZero) {
      throw new Error(
        `startIndex=0 はインデックス 0 予約（reserveZero: true）と競合します。0 番から配置するには --no-reserve-zero（reserveZero: false）を指定してください。`,
      );
    }
    startIndex = options.startIndex;
  } else {
    startIndex = baseSheet ? baseSlotCount : reserveZero ? 1 : 0;
  }

  const warnings: string[] = [];
  const used = new Set<number>();
  const ordered = [
    ...entries.filter((e) => e.index !== undefined),
    ...entries.filter((e) => e.index === undefined),
  ];

  interface PreparedIcon {
    readonly input: RpgMakerIconInput;
    readonly index: number;
    readonly explicitIndex: boolean;
    readonly scale: number;
    readonly explicitScale: boolean;
  }
  const prepared: PreparedIcon[] = [];
  let maxIndex = baseSlotCount - 1;

  for (const entry of ordered) {
    let idx = entry.index;
    const isExplicitIndex = idx !== undefined;
    if (idx !== undefined) {
      if (!Number.isInteger(idx) || idx < 0) {
        throw new Error(`アイコン番号 ${idx} は 0 以上の整数を指定してください（"${entry.name}"）。`);
      }
      if (idx === 0 && reserveZero) {
        throw new Error(
          `アイコン番号 0 は RPG ツクール MZ の「アイコンなし（完全透過）」予約セルです（"${entry.name}"）。0 番へ配置するには --no-reserve-zero（reserveZero: false）を指定してください。`,
        );
      }
      if (used.has(idx)) {
        throw new Error(`アイコン番号 ${idx} が重複しています（"${entry.name}"）。`);
      }
      if (baseSheet && idx < baseSlotCount && !allowOverwriteBase) {
        const col = idx % RPGMAKER_ICON_COLS;
        const row = Math.floor(idx / RPGMAKER_ICON_COLS);
        if (isGridCellOccupied(baseSheet, col, row, iconSize)) {
          throw new Error(
            `アイコン番号 ${idx} は既存 IconSet の使用中セルです（"${entry.name}"）。末尾（${baseSlotCount} 以降）へ配置するか allowOverwriteBase: true を指定してください。`,
          );
        }
      }
    } else {
      // 自動配置では allowOverwriteBase: true でも既存 IconSet の占有セルを常にスキップし、非破壊を保証する
      let auto = startIndex;
      while (
        used.has(auto) ||
        (auto === 0 && reserveZero) ||
        (baseSheet &&
          auto < baseSlotCount &&
          isGridCellOccupied(baseSheet, auto % RPGMAKER_ICON_COLS, Math.floor(auto / RPGMAKER_ICON_COLS), iconSize))
      ) {
        auto++;
      }
      idx = auto;
    }

    if (idx > maxAllowedIndex) {
      throw new Error(
        `アイコン番号 ${idx} が上限（${maxAllowedIndex} = ${maxRows} 行・高さ ${maxRows * iconSize}px）を超えています（"${entry.name}"）。`,
      );
    }
    used.add(idx);
    maxIndex = Math.max(maxIndex, idx);

    const srcW = entry.buffer.width;
    const srcH = entry.buffer.height;
    const explicitScaleVal = entry.scale ?? options.defaultScale;
    let scale = 1;
    let explicitScale = false;

    if (explicitScaleVal !== undefined) {
      if (!Number.isInteger(explicitScaleVal) || explicitScaleVal < 1 || explicitScaleVal > 16) {
        throw new Error(`${entry.name}: scale (${explicitScaleVal}) は 1〜16 の整数を指定してください。`);
      }
      if (srcW * explicitScaleVal > iconSize || srcH * explicitScaleVal > iconSize) {
        throw new Error(
          `${entry.name}: 拡大後サイズ（${srcW * explicitScaleVal}x${srcH * explicitScaleVal}）がアイコンセルサイズ（${iconSize}x${iconSize}）を超過しています。`,
        );
      }
      scale = explicitScaleVal;
      explicitScale = true;
    } else {
      if (srcW > iconSize || srcH > iconSize) {
        throw new Error(
          `${entry.name}: アイコン原画サイズ（${srcW}x${srcH}）がアイコンセルサイズ（${iconSize}x${iconSize}）を超過しています（縮小はミクセルの原因になるため非対応です）。`,
        );
      }
      const maxDim = Math.max(srcW, srcH);
      scale = Math.min(16, Math.max(1, Math.floor(iconSize / maxDim)));
      if (maxDim * scale < iconSize) {
        warnings.push(
          `${entry.name}: ${srcW}x${srcH} は ${iconSize}px の整数約数ではないため、ミクセル防止で ${scale}x（${srcW * scale}x${srcH * scale}）にして余白付き中央配置しました。`,
        );
      }
    }

    if (countOpaque(entry.buffer) === 0) {
      warnings.push(`${entry.name}: アイコン画像が完全透明（描画ピクセル 0）です。`);
    }

    prepared.push({ input: entry, index: idx, explicitIndex: isExplicitIndex, scale, explicitScale });
  }

  const implicitScales = new Set(prepared.filter((p) => !p.explicitScale).map((p) => p.scale));
  if (implicitScales.size > 1) {
    warnings.push(
      `IconSet 内で暗黙の拡大倍率（${[...implicitScales].sort((a, b) => a - b).join("x / ")}x）が混在しています。ドット密度を統一するには原画サイズまたは --scale を揃えてください。`,
    );
  }

  const rows = Math.max(1, baseRows, maxIndex >= 0 ? Math.floor(maxIndex / RPGMAKER_ICON_COLS) + 1 : 1);
  const out = new PixelBuffer(RPGMAKER_ICON_COLS * iconSize, rows * iconSize);

  // 既存 IconSet を非破壊コピー
  if (baseSheet) {
    blitAligned(baseSheet, out, 0, 0, baseSheet.width, baseSheet.height, "top-left", false);
  }

  const placements: RpgMakerIconPlacement[] = [];
  const indexByName = Object.create(null) as Record<string, number>;
  const defaultAlign: RpgMakerCellAlign = options.align ?? "center";

  for (const p of prepared) {
    const col = p.index % RPGMAKER_ICON_COLS;
    const row = Math.floor(p.index / RPGMAKER_ICON_COLS);
    const px = col * iconSize;
    const py = row * iconSize;
    const scaled = p.scale === 1 ? p.input.buffer : scalePixelBufferNearest(p.input.buffer, p.scale);
    // 明示 index かつ上書き許可時のみ対象セルをクリア
    if (baseSheet && p.explicitIndex && p.index < baseSlotCount && allowOverwriteBase) {
      for (let y = py; y < py + iconSize; y++) {
        for (let x = px; x < px + iconSize; x++) {
          const di = y * out.width + x;
          const dp = di * 4;
          out.rgba[dp] = 0;
          out.rgba[dp + 1] = 0;
          out.rgba[dp + 2] = 0;
          out.rgba[dp + 3] = 0;
          clearPixelMeta(out, di);
        }
      }
    }
    blitAligned(scaled, out, px, py, iconSize, iconSize, p.input.align ?? defaultAlign, false);

    placements.push({
      name: p.input.name,
      source: p.input.source,
      index: p.index,
      col,
      row,
      scale: p.scale,
      sourceSize: [p.input.buffer.width, p.input.buffer.height],
      pixelRect: [px, py, iconSize, iconSize],
    });
  }

  placements.sort((a, b) => a.index - b.index);
  for (const pl of placements) {
    if (Object.prototype.hasOwnProperty.call(indexByName, pl.name)) {
      warnings.push(`IconSet 内でアイコン名 "${pl.name}" が重複しています（indexByName には最小番号 #${indexByName[pl.name]} を記録）。`);
    } else {
      indexByName[pl.name] = pl.index;
    }
  }

  return {
    buffer: out,
    iconSize,
    columns: RPGMAKER_ICON_COLS,
    rows,
    baseRows,
    placements,
    indexByName,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 3. RPG ツクール MZ 顔グラフィック パッカー（img/faces/: 4×2 = 576×288@144px）
// ---------------------------------------------------------------------------

export interface RpgMakerFaceSlotInput {
  readonly name: string;
  readonly source: string;
  readonly buffer: PixelBuffer;
  /** 明示スロット番号（0..7）。省略時は空きスロットへ自動配置。 */
  readonly slot?: number;
  /** 明示整数倍率（1..16）。省略時は faceSize に収まる最大整数倍率を自動選択。 */
  readonly scale?: number;
  readonly align?: RpgMakerCellAlign;
  /** 任意のスロット背景色（RGBA）。未指定時はシート共通の bgColor または透過。 */
  readonly bgColor?: Rgba;
}

export interface RpgMakerFacesOptions {
  /** 1 顔セルサイズ（MZ 標準は 144px → 全体 576×288px）。 */
  readonly faceSize?: number;
  readonly align?: RpgMakerCellAlign;
  readonly bgColor?: Rgba;
  readonly defaultScale?: number;
}

export interface RpgMakerFacePlacement {
  readonly name: string;
  readonly source: string;
  readonly slotIndex: number;
  readonly col: number;
  readonly row: number;
  readonly scale: number;
  readonly sourceSize: readonly [number, number];
  readonly pixelRect: readonly [number, number, number, number];
}

export interface RpgMakerFacesResult {
  readonly buffer: PixelBuffer;
  readonly faceSize: number;
  readonly columns: number;
  readonly rows: number;
  readonly placements: readonly RpgMakerFacePlacement[];
  readonly warnings: readonly string[];
}

/**
 * 最大 8 枚の顔グラフィック（表情バリアント・クリップ・複数キャラ）を
 * RPG ツクール MZ 標準の `img/faces/` 規格（4×2 = 576×288px @ 144px）へ決定的にパックする。
 */
export function assembleRpgMakerFaces(
  entries: readonly RpgMakerFaceSlotInput[],
  options: RpgMakerFacesOptions = {},
): RpgMakerFacesResult {
  if (entries.length === 0) {
    throw new Error("顔グラフィックシートの入力が 0 件です（1〜8 枚を指定してください）。");
  }
  const faceSize = options.faceSize ?? RPGMAKER_FACE_DEFAULT_SIZE;
  if (!Number.isInteger(faceSize) || faceSize < 16 || faceSize > 512) {
    throw new Error(`faceSize (${faceSize}) は 16〜512 の整数を指定してください（MZ 標準は 144）。`);
  }
  if (
    options.defaultScale !== undefined &&
    (!Number.isInteger(options.defaultScale) || options.defaultScale < 1 || options.defaultScale > 16)
  ) {
    throw new Error(`scale (${options.defaultScale}) は 1〜16 の整数を指定してください。`);
  }

  const warnings: string[] = [];
  if (faceSize !== RPGMAKER_FACE_DEFAULT_SIZE) {
    warnings.push(`faceSize=${faceSize}px は RPG ツクール MZ 標準（144px = 576x288）と異なります。システム設定の顔サイズと揃えてください。`);
  }

  const used = new Set<number>();
  const ordered = [
    ...entries.filter((e) => e.slot !== undefined),
    ...entries.filter((e) => e.slot === undefined),
  ];

  interface PreparedFace {
    readonly input: RpgMakerFaceSlotInput;
    readonly slotIndex: number;
    readonly scale: number;
    readonly explicitScale: boolean;
  }
  const prepared: PreparedFace[] = [];

  for (const entry of ordered) {
    let slot = entry.slot;
    if (slot !== undefined) {
      if (!Number.isInteger(slot) || slot < 0 || slot >= RPGMAKER_FACE_MAX_SLOTS) {
        throw new Error(`顔シートのスロット番号 ${slot} は範囲外です（0〜7 を指定してください）。`);
      }
      if (used.has(slot)) {
        throw new Error(`顔シートのスロット ${slot} が重複しています（"${entry.name}"）。`);
      }
    } else {
      let auto = 0;
      while (auto < RPGMAKER_FACE_MAX_SLOTS && used.has(auto)) auto++;
      if (auto >= RPGMAKER_FACE_MAX_SLOTS) {
        throw new Error(`顔シートの上限（8 枠 = 4×2）を超えました（"${entry.name}"）。`);
      }
      slot = auto;
    }
    used.add(slot);

    const srcW = entry.buffer.width;
    const srcH = entry.buffer.height;
    const explicitScaleVal = entry.scale ?? options.defaultScale;
    let scale = 1;
    let explicitScale = false;

    if (explicitScaleVal !== undefined) {
      if (!Number.isInteger(explicitScaleVal) || explicitScaleVal < 1 || explicitScaleVal > 16) {
        throw new Error(`${entry.name}: scale (${explicitScaleVal}) は 1〜16 の整数を指定してください。`);
      }
      if (srcW * explicitScaleVal > faceSize || srcH * explicitScaleVal > faceSize) {
        throw new Error(
          `${entry.name}: 拡大後サイズ（${srcW * explicitScaleVal}x${srcH * explicitScaleVal}）が顔セルサイズ（${faceSize}x${faceSize}）を超過しています。`,
        );
      }
      scale = explicitScaleVal;
      explicitScale = true;
    } else {
      if (srcW > faceSize || srcH > faceSize) {
        throw new Error(
          `${entry.name}: 原画サイズ（${srcW}x${srcH}）が顔セルサイズ（${faceSize}x${faceSize}）を超過しています（縮小はミクセルの原因になるため非対応です）。`,
        );
      }
      const maxDim = Math.max(srcW, srcH);
      scale = Math.min(16, Math.max(1, Math.floor(faceSize / maxDim)));
      if (maxDim * scale < faceSize) {
        warnings.push(
          `${entry.name}: ${srcW}x${srcH} は ${faceSize}px の整数約数ではないため、ミクセル防止で ${scale}x（${srcW * scale}x${srcH * scale}）にして余白付き配置しました。`,
        );
      }
    }

    if (countOpaque(entry.buffer) === 0) {
      warnings.push(`${entry.name}: 顔グラフィックが完全透明（描画ピクセル 0）です。`);
    }

    prepared.push({ input: entry, slotIndex: slot, scale, explicitScale });
  }

  const implicitScales = new Set(prepared.filter((p) => !p.explicitScale).map((p) => p.scale));
  if (implicitScales.size > 1) {
    warnings.push(
      `顔シート内で暗黙の拡大倍率（${[...implicitScales].sort((a, b) => a - b).join("x / ")}x）が混在しています。ドット密度を揃えるには --scale を明示指定してください。`,
    );
  }

  const out = new PixelBuffer(faceSize * RPGMAKER_FACE_COLS, faceSize * RPGMAKER_FACE_ROWS);
  const placements: RpgMakerFacePlacement[] = [];
  const defaultAlign: RpgMakerCellAlign = options.align ?? "bottom-center";

  for (const p of prepared) {
    const col = p.slotIndex % RPGMAKER_FACE_COLS;
    const row = Math.floor(p.slotIndex / RPGMAKER_FACE_COLS);
    const px = col * faceSize;
    const py = row * faceSize;
    const bg = p.input.bgColor ?? options.bgColor;
    if (bg) {
      fillRectRgba(out, px, py, faceSize, faceSize, bg);
    }
    const scaled = p.scale === 1 ? p.input.buffer : scalePixelBufferNearest(p.input.buffer, p.scale);
    blitAligned(scaled, out, px, py, faceSize, faceSize, p.input.align ?? defaultAlign, false);

    placements.push({
      name: p.input.name,
      source: p.input.source,
      slotIndex: p.slotIndex,
      col,
      row,
      scale: p.scale,
      sourceSize: [p.input.buffer.width, p.input.buffer.height],
      pixelRect: [px, py, faceSize, faceSize],
    });
  }

  placements.sort((a, b) => a.slotIndex - b.slotIndex);
  return {
    buffer: out,
    faceSize,
    columns: RPGMAKER_FACE_COLS,
    rows: RPGMAKER_FACE_ROWS,
    placements,
    warnings,
  };
}
