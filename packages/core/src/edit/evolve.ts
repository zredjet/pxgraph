// Phase 34: 決定的パラメータ変異エンジン（CLI `pxgraph evolve`・MCP `px_evolve`・GUI 共通コア）。
// Node 非依存の純粋 TypeScript。同じグラフ・seed・mutate・count なら常に 100% 同一の候補列を返す。

import { formatHexColor, hslToRgb, parseHexColor, rgbToHsl } from "../graph/color";
import type { CompiledParamDef, JsonObject, JsonValue, Rgba } from "../graph/types";

function isObject(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 決定的 32 ビットハッシュ（0〜1 の浮動小数）。 */
export function evolveDetRand(seed: number, a: number, b: number): number {
  let x = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(a + 1, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return (x >>> 8) / 16777216;
}

export interface MutableParamSpec {
  name: string;
  kind: "number" | "int" | "color";
  value: number | string;
  min?: number;
  max?: number;
}

export interface EvolveCandidateSpec {
  id: string;
  overrides: Record<string, JsonValue>;
}

/** コンパイル済み `CompiledGraph.params`（extends / style 継承・min/max 統合済み）から変異可能パラメータを抽出する。 */
export function collectMutableParamsFromCompiled(
  params: ReadonlyMap<string, CompiledParamDef>,
): MutableParamSpec[] {
  const specs: MutableParamSpec[] = [];
  for (const def of params.values()) {
    if ((def.type === "int" || def.type === "number") && typeof def.value === "number" && Number.isFinite(def.value)) {
      specs.push({
        name: def.name,
        kind: def.type,
        value: def.value,
        ...(def.min !== undefined && Number.isFinite(def.min) ? { min: def.min } : {}),
        ...(def.max !== undefined && Number.isFinite(def.max) ? { max: def.max } : {}),
      });
    } else if (def.type === "color" && Array.isArray(def.value)) {
      specs.push({
        name: def.name,
        kind: "color",
        value: formatHexColor(def.value as Rgba),
      });
    }
  }
  return specs;
}

/** グラフ JSON のトップレベル `params` から自動変異できる数値・整数・色パラメータを抽出する。 */
export function collectMutableParams(root: JsonValue): MutableParamSpec[] {
  if (!isObject(root) || !isObject(root.params)) return [];
  const specs: MutableParamSpec[] = [];
  for (const [name, raw] of Object.entries(root.params)) {
    if (typeof raw === "number" && Number.isFinite(raw)) {
      specs.push({ name, kind: Number.isInteger(raw) ? "int" : "number", value: raw });
    } else if (typeof raw === "string" && parseHexColor(raw)) {
      specs.push({ name, kind: "color", value: raw });
    } else if (isObject(raw)) {
      const val = raw.value;
      const type = raw.type;
      if ((type === "int" || type === "number") && typeof val === "number" && Number.isFinite(val)) {
        specs.push({
          name,
          kind: type,
          value: val,
          ...(typeof raw.min === "number" && Number.isFinite(raw.min) ? { min: raw.min } : {}),
          ...(typeof raw.max === "number" && Number.isFinite(raw.max) ? { max: raw.max } : {}),
        });
      } else if (type === "color" && typeof val === "string" && parseHexColor(val)) {
        specs.push({ name, kind: "color", value: val });
      }
    }
  }
  return specs;
}

/** 指定候補番号の決定的パラメータ上書きマップを生成する。複数色には共通色相シフトを掛けて調和を保つ。 */
export function mutateParamOverrides(
  specs: readonly MutableParamSpec[],
  seed: number,
  candidateIndex: number,
  mutate: number,
): Record<string, JsonValue> {
  const safeMutate = Number.isFinite(mutate) ? Math.max(0.01, Math.min(1, mutate)) : 0.3;
  const safeSeed = Number.isFinite(seed) ? Math.trunc(seed) : 1;
  const sharedHueDeltaDeg = (evolveDetRand(safeSeed, candidateIndex, 999) - 0.5) * 2 * safeMutate * 234;
  const overrides: Record<string, JsonValue> = {};
  specs.forEach((spec, pi) => {
    const r = evolveDetRand(safeSeed, candidateIndex, pi);
    if (spec.kind === "color" && typeof spec.value === "string") {
      const parsed = parseHexColor(spec.value);
      if (!parsed) return;
      const [h, s, l] = rgbToHsl(parsed[0], parsed[1], parsed[2]);
      const localHueDeg = (r - 0.5) * 28 * safeMutate;
      const nextH = (((h + sharedHueDeltaDeg + localHueDeg) % 360) + 360) % 360;
      const sDelta = (evolveDetRand(safeSeed, candidateIndex, pi + 200) - 0.5) * 0.25 * safeMutate;
      const lDelta = (evolveDetRand(safeSeed, candidateIndex, pi + 400) - 0.5) * 0.16 * safeMutate;
      const nextS = s > 0.05 ? Math.max(0.12, Math.min(1, s + sDelta)) : s;
      const nextL = Math.max(0.14, Math.min(0.88, l + lDelta));
      const [rr, gg, bb] = hslToRgb(nextH, nextS, nextL);
      overrides[spec.name] = formatHexColor([rr, gg, bb, parsed[3]]);
    } else if ((spec.kind === "number" || spec.kind === "int") && typeof spec.value === "number" && Number.isFinite(spec.value)) {
      const defaultLo =
        spec.kind === "int"
          ? spec.value >= 0
            ? Math.max(0, Math.floor(Math.min(spec.value - 2, spec.value * 0.5)))
            : Math.floor(Math.min(spec.value - 2, spec.value * 1.5))
          : spec.value >= 0
            ? spec.value * 0.5
            : spec.value * 1.5;
      const defaultHi =
        spec.kind === "int"
          ? Math.ceil(Math.max(spec.value + 2, spec.value > 0 ? spec.value * 1.5 : spec.value === 0 ? 4 : spec.value * 0.5))
          : spec.value > 0
            ? spec.value * 1.5
            : spec.value === 0
              ? 1
              : spec.value * 0.5;
      let lo = spec.min ?? defaultLo;
      let hi = spec.max ?? defaultHi;
      if (lo > hi) {
        if (spec.min !== undefined && spec.max === undefined) hi = Math.max(spec.min, spec.value);
        else if (spec.max !== undefined && spec.min === undefined) lo = Math.min(spec.max, spec.value);
        else [lo, hi] = [hi, lo];
      }
      if (spec.kind === "int") {
        const intLo = Math.ceil(lo);
        const intHi = Math.floor(hi);
        const effectiveLo = intLo <= intHi ? intLo : Math.round(lo);
        const effectiveHi = intLo <= intHi ? intHi : Math.round(lo);
        const span = Math.max(2, effectiveHi - effectiveLo);
        let delta = Math.round((r - 0.5) * 2 * safeMutate * span);
        if (delta === 0 && effectiveHi > effectiveLo && r !== 0.5) {
          delta = r > 0.5 ? 1 : -1;
        }
        overrides[spec.name] = Math.max(effectiveLo, Math.min(effectiveHi, Math.round(spec.value) + delta));
      } else {
        const span = Math.max(1e-4, hi - lo);
        let next = spec.value + (r - 0.5) * 2 * safeMutate * span;
        next = Math.max(lo, Math.min(hi, next));
        next = Math.round(next * 1000) / 1000;
        next = Math.max(lo, Math.min(hi, next));
        overrides[spec.name] = next;
      }
    }
  });
  return overrides;
}

/** 変異候補を `count` 件決定的に生成する（`v1`..`v<count>`）。 */
export function generateEvolveCandidates(
  root: JsonValue,
  options: { count: number; mutate: number; seed: number },
): EvolveCandidateSpec[] {
  const specs = collectMutableParams(root);
  if (specs.length === 0) return [];
  const rawCount = Number.isFinite(options.count) ? Math.trunc(options.count) : 6;
  const count = Math.max(1, Math.min(24, rawCount));
  const out: EvolveCandidateSpec[] = [];
  for (let i = 1; i <= count; i++) {
    out.push({
      id: `v${i}`,
      overrides: mutateParamOverrides(specs, options.seed, i, options.mutate),
    });
  }
  return out;
}
