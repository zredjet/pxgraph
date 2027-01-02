// フレーム時刻・変数評価コンテキスト・パレット要約（循環回避用リーフモジュール）。

import { formatHexColor } from "../color";
import type {
  CompiledCanvas,
  CompiledPalette,
  CompiledVarDef,
  Direction4,
  EvalContext,
  Rgba,
  Vec2,
} from "../types";

export function frameTime(frame: number, frames: number, loop: boolean): number {
  if (frames <= 1) return 0;
  return loop ? frame / frames : frame / (frames - 1);
}

export function evalVarsForFrame(
  canvas: CompiledCanvas,
  paramMap: ReadonlyMap<string, number | boolean | Vec2 | Rgba>,
  palette: CompiledPalette,
  vars: ReadonlyMap<string, CompiledVarDef>,
  varOrder: readonly string[],
  frame: number,
  direction?: Direction4,
): EvalContext {
  const varValues = new Map<string, number>();
  const ctx: EvalContext = {
    t: frameTime(frame, canvas.frames, canvas.loop),
    frame,
    frames: canvas.frames,
    w: canvas.width,
    h: canvas.height,
    ...(direction ? { direction } : {}),
    params: paramMap,
    vars: varValues,
    palette,
  };
  for (const name of varOrder) {
    const def = vars.get(name);
    if (def) varValues.set(name, def.eval(ctx));
  }
  return ctx;
}

export function formatPaletteSummary(palette: CompiledPalette): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of palette.colors) out[k] = formatHexColor(v);
  for (const [k, v] of palette.ramps) out[k] = v.colors.map(formatHexColor);
  return out;
}
