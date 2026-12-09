// Phase 15: `@pxgraph/runtime` ゼロ依存ピクセルビットマップフォント描画クラス。
// `pxgraph font <3x5|5x7|8x8|jp7>` が書き出す *.font.json + *.png アトラスをそのまま Canvas2D へ整数ドット描画する。

import type { PxBitmapFontData, PxBitmapFontDrawOptions, PxBitmapFontGlyph, PxImageSource } from "./types";

export class PxBitmapFont {
  readonly data: PxBitmapFontData;
  readonly image: PxImageSource;
  private readonly tintCache = new Map<string, HTMLCanvasElement>();

  constructor(data: PxBitmapFontData, image: PxImageSource) {
    this.data = data;
    this.image = image;
  }

  /** ショートコード（{heart} / {sword} / {coin} 等）をフォント定義のアイコン文字へ展開する。 */
  expandShortcodes(text: string): string {
    const map = this.data.shortcodes;
    if (!map) return text;
    let out = text;
    for (const [code, sym] of Object.entries(map)) {
      if (out.includes(code)) out = out.split(code).join(sym);
    }
    return out;
  }

  private lookupGlyph(ch: string): PxBitmapFontGlyph | undefined {
    return (
      this.data.glyphs[ch] ??
      this.data.glyphs[ch.toUpperCase()] ??
      this.data.glyphs["?"] ??
      this.data.glyphs[" "]
    );
  }

  private resolveAtlas(tint?: string): PxImageSource {
    if (!tint || typeof document === "undefined") return this.image;
    const cached = this.tintCache.get(tint);
    if (cached) return cached;
    const c = document.createElement("canvas");
    c.width = this.data.atlasWidth;
    c.height = this.data.atlasHeight;
    const g = c.getContext("2d");
    if (!g) return this.image;
    g.imageSmoothingEnabled = false;
    g.drawImage(this.image, 0, 0);
    g.globalCompositeOperation = "source-in";
    g.fillStyle = tint;
    g.fillRect(0, 0, c.width, c.height);
    this.tintCache.set(tint, c);
    return c;
  }

  /** 複数行テキストの描画サイズ（px）を計測する。 */
  measure(
    rawText: string,
    opts: Pick<PxBitmapFontDrawOptions, "scale" | "extraSpacing" | "lineHeight"> = {},
  ): { width: number; height: number } {
    const scale = Math.max(1, Math.round(opts.scale ?? 1));
    const extraSpacing = Math.round(opts.extraSpacing ?? 0);
    const lineStep = Math.round((opts.lineHeight ?? this.data.lineHeight) * scale);
    const text = this.expandShortcodes(rawText);
    const lines = text.split("\n");
    let maxW = 0;

    for (const line of lines) {
      let w = 0;
      const chars = Array.from(line);
      for (let i = 0; i < chars.length; i++) {
        const glyph = this.lookupGlyph(chars[i]!);
        if (!glyph) continue;
        w += glyph.xadvance * scale + (i < chars.length - 1 ? extraSpacing * scale : 0);
      }
      if (w > maxW) maxW = w;
    }

    const totalH = lines.length === 0 ? 0 : (lines.length - 1) * lineStep + this.data.glyphHeight * scale;
    return { width: maxW, height: totalH };
  }

  /** Canvas2D へニアレストネイバー整数座標でドット文字を描画する。 */
  draw(
    ctx: CanvasRenderingContext2D,
    rawText: string,
    x: number,
    y: number,
    opts: PxBitmapFontDrawOptions = {},
  ): void {
    const scale = Math.max(1, Math.round(opts.scale ?? 1));
    const align = opts.align ?? "left";
    const extraSpacing = Math.round(opts.extraSpacing ?? 0);
    const lineStep = Math.round((opts.lineHeight ?? this.data.lineHeight) * scale);
    const maxChars = opts.maxChars;
    const atlas = this.resolveAtlas(opts.tint);

    const text = this.expandShortcodes(rawText);
    const lines = text.split("\n");

    const prevSmooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;

    let drawn = 0;
    const baseX = Math.round(x);
    const baseY = Math.round(y);

    for (let li = 0; li < lines.length; li++) {
      const chars = Array.from(lines[li]!);
      let lineW = 0;
      for (let i = 0; i < chars.length; i++) {
        const g = this.lookupGlyph(chars[i]!);
        if (!g) continue;
        lineW += g.xadvance * scale + (i < chars.length - 1 ? extraSpacing * scale : 0);
      }
      let cursorX =
        align === "center"
          ? baseX - Math.floor(lineW / 2)
          : align === "right"
            ? baseX - lineW
            : baseX;
      const lineY = baseY + li * lineStep;

      for (let i = 0; i < chars.length; i++) {
        if (maxChars !== undefined && drawn >= maxChars) {
          ctx.imageSmoothingEnabled = prevSmooth;
          return;
        }
        const g = this.lookupGlyph(chars[i]!);
        drawn++;
        if (!g) continue;
        if (g.w > 0 && g.h > 0) {
          ctx.drawImage(
            atlas,
            g.x,
            g.y,
            g.w,
            g.h,
            cursorX + g.xoffset * scale,
            lineY + g.yoffset * scale,
            g.w * scale,
            g.h * scale,
          );
        }
        cursorX += (g.xadvance + extraSpacing) * scale;
      }
    }

    ctx.imageSmoothingEnabled = prevSmooth;
  }
}
