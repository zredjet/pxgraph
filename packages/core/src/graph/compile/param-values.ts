// ノード各パラメータ値の型別コンパイラ。

import type { ParamDef, ResolvedPixelPatch, ResolvedRampValue, ResolvedSdfShape, ResolvedVoxelShape } from "../../nodes/define";
import { mixColor, parseHexColor } from "../color";
import { ExprError, compileColorExpr, compileRampExpr, type PaletteTypeLookup, type ParamTypeLookup } from "../expr";
import { suggest } from "../suggest";
import type {
  CompiledColorMapEntry,
  CompiledLegendEntry,
  CompiledPalette,
  CompiledPixelPatchItem,
  CompiledRamp,
  EvalContext,
  JsonValue,
  Point2D,
  Rgba,
  ValueResolver,
} from "../types";
import { compileAnimated, compileBoolValue, compileNumAtom, compileVec2Value } from "./atoms";
import { compilePixelList, compileSdfShapesList, compileVoxelShapesList } from "./complex-params";
import { emitExprWarnings, isObj, type CompileIssueFn } from "./constants";
import { compileDialogueBeatsParam } from "./dialogue-params";

export function compileParamValue(
  raw: JsonValue | undefined,
  def: ParamDef,
  path: string,
  paramLookup: ParamTypeLookup,
  paletteLookup: PaletteTypeLookup,
  palette: CompiledPalette,
  addRamp: (name: string, colors: readonly Rgba[]) => CompiledRamp,
  usedParams: Set<string>,
  usedVars: Set<string>,
  usedPalette: Set<string>,
  error: CompileIssueFn,
  _warn: CompileIssueFn,
  activeLocaleMap?: ReadonlyMap<string, string>,
): ValueResolver<unknown> {
  switch (def.kind) {
    case "int": {
      if (raw === undefined) return () => def.default;
      const fn = compileAnimated<number>(
        raw,
        path,
        def.animatable,
        (v, subPath, allowTime) => compileNumAtom(v, subPath, allowTime, paramLookup, usedParams, usedVars, error),
        (a, b, u) => a + (b - a) * u,
        paramLookup,
        usedParams,
        usedVars,
        error,
      );
      return (ctx) => Math.round(fn(ctx));
    }
    case "number": {
      if (raw === undefined) return () => def.default;
      return compileAnimated<number>(
        raw,
        path,
        def.animatable,
        (v, subPath, allowTime) => compileNumAtom(v, subPath, allowTime, paramLookup, usedParams, usedVars, error),
        (a, b, u) => a + (b - a) * u,
        paramLookup,
        usedParams,
        usedVars,
        error,
      );
    }
    case "bool":
      return compileBoolValue(raw, def.default, path, def.animatable, paramLookup, usedParams, usedVars, error);
    case "vec2": {
      if (raw === undefined) return () => def.default;
      return compileVec2Value(raw, path, def.animatable, paramLookup, usedParams, usedVars, error);
    }
    case "enum": {
      if (raw === undefined) return () => def.default;
      if (def.options.includes(raw as string | number)) {
        return () => raw;
      }
      const optStrings = def.options.map((o) => String(o));
      const cand = typeof raw === "string" || typeof raw === "number" ? suggest(String(raw), optStrings) : null;
      error(
        "E_TYPE",
        path,
        `値 ${JSON.stringify(raw)} は選択肢にありません。`,
        cand ? `${JSON.stringify(def.options[optStrings.indexOf(cand)])} の打ち間違いですか？選択肢: ${def.options.map((o) => JSON.stringify(o)).join(", ")}` : `選択肢: ${def.options.map((o) => JSON.stringify(o)).join(", ")}`,
      );
      return () => def.default;
    }
    case "color": {
      const effective = raw === undefined ? def.default : raw;
      if (effective === "" || effective === null) {
        if (def.optional || effective === "") return () => null;
      }
      const parseColorAtom = (v: JsonValue, subPath: string, allowTime: boolean): ValueResolver<Rgba | null> => {
        if (v === null || v === "") return () => null;
        if (typeof v !== "string") {
          error("E_TYPE", subPath, '色は "#rrggbb"、"@名前"、"$名前"、色式などの文字列で書きます。');
          return () => [255, 255, 255, 255];
        }
        try {
          const ce = compileColorExpr(v, paramLookup, paletteLookup, allowTime);
          emitExprWarnings(ce.warnings, subPath, paramLookup);
          for (const p of ce.usedParams) {
            if (p.startsWith("var:")) usedVars.add(p.slice(4));
            else usedParams.add(p);
          }
          for (const pl of ce.usedPalette) usedPalette.add(pl);
          return ce.eval;
        } catch (e) {
          const ee = e instanceof ExprError ? e : new ExprError(String(e));
          error("E_EXPR", subPath, ee.message, ee.hint);
          return () => [255, 255, 255, 255];
        }
      };
      return compileAnimated<Rgba | null>(
        effective,
        path,
        def.animatable,
        parseColorAtom,
        (a, b, u) => (a && b ? mixColor(a, b, u) : u < 0.5 ? a : b),
        paramLookup,
        usedParams,
        usedVars,
        error,
      );
    }
    case "ramp": {
      if (raw === undefined || raw === "") {
        return (): ResolvedRampValue => ({ rampId: 0, ramp: null });
      }
      if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (trimmed.startsWith("@")) {
          const rName = trimmed.slice(1);
          const ramp = palette.ramps.get(rName);
          if (!ramp) {
            const isColor = palette.colors.has(rName);
            const cand = suggest(rName, palette.ramps.keys());
            error(
              "E_PALETTE",
              path,
              isColor ? `"@${rName}" は単色でありランプではありません。` : `未定義のランプ "@${rName}" です。`,
              cand ? `"@${cand}" の打ち間違いですか？` : `palette に 2 色以上の配列または ramp(...) として "${rName}" を定義する。`,
            );
            return (): ResolvedRampValue => ({ rampId: 0, ramp: null });
          }
          usedPalette.add(rName);
          return (): ResolvedRampValue => ({ rampId: ramp.id, ramp });
        }
        if (trimmed.startsWith("ramp(") || trimmed.startsWith("oklchRamp(") || trimmed.startsWith("bridgeRamp(")) {
          try {
            const re = compileRampExpr(trimmed, paramLookup, paletteLookup, false);
            emitExprWarnings(re.warnings, path, paramLookup);
            for (const p of re.usedParams) {
              if (p.startsWith("var:")) usedVars.add(p.slice(4));
              else usedParams.add(p);
            }
            for (const pl of re.usedPalette) usedPalette.add(pl);
            let cached: CompiledRamp | null = null;
            return (ctx): ResolvedRampValue => {
              if (!cached) {
                cached = addRamp(`__inline_${path}`, re.eval(ctx));
              }
              return { rampId: cached.id, ramp: cached };
            };
          } catch (e) {
            const ee = e instanceof ExprError ? e : new ExprError(String(e));
            error("E_EXPR", path, ee.message, ee.hint);
            return (): ResolvedRampValue => ({ rampId: 0, ramp: null });
          }
        }
        error("E_PALETTE", path, `ramp の指定 "${raw}" が不正です。`, '"@ランプ名"、色配列（2 色以上）、または "ramp($color, 4)" で書く。');
        return (): ResolvedRampValue => ({ rampId: 0, ramp: null });
      }
      if (Array.isArray(raw)) {
        if (raw.length < 2) {
          error("E_PALETTE", path, "ランプ配列には 2 色以上必要です。", "暗い色から明るい色の順に 2 色以上並べる。");
          return (): ResolvedRampValue => ({ rampId: 0, ramp: null });
        }
        const fns: Array<(ctx: EvalContext) => Rgba> = [];
        for (let i = 0; i < raw.length; i++) {
          const item = raw[i];
          if (typeof item !== "string") {
            error("E_PALETTE", `${path}[${i}]`, "ランプの各色は文字列で書きます。");
            continue;
          }
          try {
            const ce = compileColorExpr(item, paramLookup, paletteLookup, false);
            emitExprWarnings(ce.warnings, `${path}[${i}]`, paramLookup);
            for (const p of ce.usedParams) {
              if (p.startsWith("var:")) usedVars.add(p.slice(4));
              else usedParams.add(p);
            }
            for (const pl of ce.usedPalette) usedPalette.add(pl);
            fns.push(ce.eval);
          } catch (e) {
            const ee = e instanceof ExprError ? e : new ExprError(String(e));
            error("E_EXPR", `${path}[${i}]`, ee.message, ee.hint);
          }
        }
        let cached: CompiledRamp | null = null;
        return (ctx): ResolvedRampValue => {
          if (!cached) {
            cached = addRamp(`__arr_${path}`, fns.map((f) => f(ctx)));
          }
          return { rampId: cached.id, ramp: cached };
        };
      }
      error("E_TYPE", path, 'ramp は "@名前"、色配列、または "ramp(...)" で書きます。');
      return (): ResolvedRampValue => ({ rampId: 0, ramp: null });
    }
    case "points": {
      const src = raw === undefined ? (def.default as unknown as JsonValue) : raw;
      const minPts = def.minPoints ?? 3;
      if (!Array.isArray(src) || src.length < minPts) {
        error(
          "E_TYPE",
          path,
          `points には ${minPts} 点以上の [x, y] 配列が必要です。`,
          minPts <= 2 ? "例: [[16, 10], [40, 10]]" : "例: [[8, 2], [13, 6], [8, 13], [3, 6]]",
        );
        return () => [];
      }
      const ptFns: Array<ValueResolver<Point2D>> = [];
      for (let i = 0; i < src.length; i++) {
        const pt = src[i];
        const ptPath = `${path}[${i}]`;
        if (!Array.isArray(pt) || pt.length !== 2) {
          error("E_TYPE", ptPath, "頂点は [x, y] の 2 要素配列で書きます。");
          continue;
        }
        const xFn = compileNumAtom(pt[0]!, `${ptPath}[0]`, true, paramLookup, usedParams, usedVars, error);
        const yFn = compileNumAtom(pt[1]!, `${ptPath}[1]`, true, paramLookup, usedParams, usedVars, error);
        ptFns.push((ctx) => ({ x: Math.round(xFn(ctx)), y: Math.round(yFn(ctx)) }));
      }
      return (ctx) => ptFns.map((f) => f(ctx));
    }
    case "gridRows": {
      const src = raw === undefined ? (def.default as unknown as JsonValue) : raw;
      if (!Array.isArray(src) || src.length === 0) {
        error("E_TYPE", path, "rows には 1 行以上の文字列配列が必要です。", '例: ["..oo..", ".o##o.", "..oo.."]');
        return () => [];
      }
      const rows: string[] = [];
      let expectedLen = -1;
      for (let i = 0; i < src.length; i++) {
        const r = src[i];
        if (typeof r !== "string" || r.length === 0) {
          error("E_TYPE", `${path}[${i}]`, "rows の各要素は 1 文字以上の文字列で書きます。");
          continue;
        }
        if (expectedLen === -1) expectedLen = r.length;
        else if (r.length !== expectedLen) {
          error("E_TYPE", `${path}[${i}]`, `行 ${i} の文字数（${r.length}）が先頭行（${expectedLen}）と合いません。`, `全行を ${expectedLen} 文字にそろえる。`);
        }
        rows.push(r);
      }
      return () => rows;
    }
    case "legend": {
      const src = raw === undefined ? (def.default as unknown as JsonValue) : raw;
      if (!isObj(src)) {
        error("E_TYPE", path, 'legend は { "文字": "色または @ランプ" } のオブジェクトで書きます。');
        return () => new Map<string, CompiledLegendEntry>();
      }
      const entryFns = new Map<string, ValueResolver<CompiledLegendEntry>>();
      for (const [ch, val] of Object.entries(src)) {
        const ePath = `${path}.${ch}`;
        if (ch.length !== 1) {
          error("E_TYPE", ePath, `legend のキー "${ch}" は 1 文字にしてください。`, '半角 1 文字のキーを使う（例: "k", "w", "#"）。');
          continue;
        }
        if (typeof val !== "string") {
          error("E_TYPE", ePath, "legend の値は色または @ランプの文字列で書きます。");
          continue;
        }
        const trimmed = val.trim();
        if (trimmed.startsWith("@") && !trimmed.includes("[") && palette.ramps.has(trimmed.slice(1))) {
          const rName = trimmed.slice(1);
          usedPalette.add(rName);
          const ramp = palette.ramps.get(rName)!;
          entryFns.set(ch, () => ({ color: ramp.colors[Math.floor(ramp.colors.length / 2)]!, rampId: ramp.id }));
        } else {
          try {
            const ce = compileColorExpr(trimmed, paramLookup, paletteLookup, true);
            emitExprWarnings(ce.warnings, ePath, paramLookup);
            for (const p of ce.usedParams) {
              if (p.startsWith("var:")) usedVars.add(p.slice(4));
              else usedParams.add(p);
            }
            for (const pl of ce.usedPalette) usedPalette.add(pl);
            entryFns.set(ch, (ctx) => ({ color: ce.eval(ctx), rampId: 0 }));
          } catch (e) {
            const ee = e instanceof ExprError ? e : new ExprError(String(e));
            error("E_EXPR", ePath, ee.message, ee.hint);
          }
        }
      }
      return (ctx) => {
        const m = new Map<string, CompiledLegendEntry>();
        for (const [k, fn] of entryFns) m.set(k, fn(ctx));
        return m;
      };
    }
    case "colorMap": {
      const src = raw === undefined ? (def.default as unknown as JsonValue) : raw;
      if (!isObj(src)) {
        error("E_TYPE", path, 'map は { "#旧色": "#新色" } のオブジェクトで書きます。');
        return () => [];
      }
      const entryFns: Array<ValueResolver<CompiledColorMapEntry>> = [];
      for (const [k, v] of Object.entries(src)) {
        const ePath = `${path}.${k}`;
        const fromCol = parseHexColor(k);
        if (!fromCol) {
          error("E_TYPE", ePath, `map のキー "${k}" は #rrggbb 形式で書きます。`);
          continue;
        }
        if (typeof v !== "string") {
          error("E_TYPE", ePath, "map の置換先の色は文字列で書きます。");
          continue;
        }
        try {
          const ce = compileColorExpr(v, paramLookup, paletteLookup, true);
          emitExprWarnings(ce.warnings, ePath, paramLookup);
          for (const p of ce.usedParams) {
            if (p.startsWith("var:")) usedVars.add(p.slice(4));
            else usedParams.add(p);
          }
          for (const pl of ce.usedPalette) usedPalette.add(pl);
          entryFns.push((ctx) => ({ from: fromCol, to: ce.eval(ctx) }));
        } catch (e) {
          const ee = e instanceof ExprError ? e : new ExprError(String(e));
          error("E_EXPR", ePath, ee.message, ee.hint);
        }
      }
      return (ctx) => entryFns.map((f) => f(ctx));
    }
    case "pixels": {
      if (raw === undefined) return () => [];
      const items = compilePixelList(raw, path, paramLookup, paletteLookup, usedParams, usedVars, usedPalette, error);
      return (ctx): ResolvedPixelPatch[] =>
        items.map((it) => ({
          x: Math.round(it.x(ctx)),
          y: Math.round(it.y(ctx)),
          color: it.color(ctx),
          rampId: it.rampId,
        }));
    }
    case "perFramePixels": {
      if (raw === undefined) return () => new Map<number, readonly CompiledPixelPatchItem[]>();
      if (!isObj(raw)) {
        error("E_TYPE", path, 'perFrame は { "0": [[x, y, color], ...] } のオブジェクトで書きます。');
        return () => new Map<number, readonly CompiledPixelPatchItem[]>();
      }
      const map = new Map<number, readonly CompiledPixelPatchItem[]>();
      for (const [frameKey, listVal] of Object.entries(raw)) {
        if (!/^\d+$/.test(frameKey)) {
          error("E_TYPE", `${path}.${frameKey}`, `フレーム番号キー "${frameKey}" は 0 以上の整数文字列で書きます。`);
          continue;
        }
        const fNum = Number(frameKey);
        map.set(fNum, compilePixelList(listVal, `${path}.${frameKey}`, paramLookup, paletteLookup, usedParams, usedVars, usedPalette, error));
      }
      return () => map;
    }
    case "string": {
      if (raw === undefined) return () => def.default;
      if (typeof raw !== "string") {
        error("E_TYPE", path, `文字列を指定してください（実際: ${JSON.stringify(raw)}）。`, '例: "LEVEL UP!"');
        return () => def.default;
      }
      const lookupKey = (key: string): string => {
        if (activeLocaleMap && activeLocaleMap.has(key)) {
          return activeLocaleMap.get(key)!;
        }
        const keys = activeLocaleMap ? [...activeLocaleMap.keys()] : [];
        const cand = suggest(key, keys);
        error(
          "E_LOCALE",
          path,
          `未定義のローカライズキー "${key}" を参照しています。`,
          cand
            ? `"${cand}" の打ち間違いですか？`
            : keys.length > 0
              ? `利用可能キー: ${keys.join(", ")}`
              : 'トップレベルの "locales" にキーを追加するか --locale-file を指定する。',
        );
        return key;
      };
      if (raw.startsWith("@i18n.")) {
        const key = raw.slice("@i18n.".length).trim();
        const resolved = lookupKey(key);
        return () => resolved;
      }
      if (raw.includes("{{i18n.")) {
        const resolved = raw.replace(/\{\{i18n\.([a-zA-Z0-9_.-]+)\}\}/g, (_m, key: string) => lookupKey(key));
        return () => resolved;
      }
      return () => raw;
    }
    case "voxelShapes": {
      if (raw === undefined) return () => [];
      const items = compileVoxelShapesList(raw, path, paramLookup, paletteLookup, usedParams, usedVars, usedPalette, error);
      return (ctx): ResolvedVoxelShape[] =>
        items.map((it) => {
          const realRamp = it.ramp ? (ctx.palette.ramps.get(it.ramp.name) ?? null) : null;
          return {
            kind: it.kind,
            pos: it.pos(ctx),
            size: it.size(ctx),
            rot: it.rot(ctx),
            rampId: realRamp?.id ?? 0,
            ramp: realRamp,
            color: it.color(ctx),
            emissive: it.emissive,
            specular: it.specular,
            subtract: it.subtract,
            pattern: it.pattern,
            patternScale: it.patternScale,
          };
        });
    }
    case "sdfShapes": {
      if (raw === undefined) return () => [];
      const items = compileSdfShapesList(raw, path, paramLookup, paletteLookup, usedParams, usedVars, usedPalette, error);
      return (ctx): ResolvedSdfShape[] =>
        items.map((it) => {
          const realRamp = it.ramp ? (ctx.palette.ramps.get(it.ramp.name) ?? null) : null;
          return {
            kind: it.kind,
            op: it.op,
            smoothK: it.smoothK(ctx),
            pos: it.pos(ctx),
            to: it.to(ctx),
            size: it.size(ctx),
            r: it.r(ctx),
            r2: it.r2(ctx),
            angle: it.angle(ctx),
            ...(it.points ? { points: it.points.map((fn) => fn(ctx)) } : {}),
            spikes: it.spikes,
            cutOffset: it.cutOffset(ctx),
            onion: it.onion(ctx),
            rampId: realRamp?.id ?? 0,
            ramp: realRamp,
          };
        });
    }
    case "rampEnumMap": {
      if (raw === undefined) return () => new Map<number, string>();
      if (!isObj(raw)) {
        error("E_TYPE", path, 'マップは { "@ランプ名": "値" } のオブジェクトで書きます。');
        return () => new Map<number, string>();
      }
      const pairs: Array<readonly [string, string]> = [];
      for (const [k, v] of Object.entries(raw)) {
        const ePath = `${path}.${k}`;
        const trimmedKey = k.trim();
        if (!trimmedKey.startsWith("@") || trimmedKey.length < 2) {
          error("E_PALETTE", ePath, `キー "${k}" は "@ランプ名" 形式で書きます。`, '例: { "@steel": "chrome", "@cape": "velvet" }');
          continue;
        }
        const rName = trimmedKey.slice(1);
        const ramp = palette.ramps.get(rName);
        if (!ramp) {
          const cand = suggest(rName, [...palette.ramps.keys()]);
          const isColor = palette.colors.has(rName);
          error(
            "E_PALETTE",
            ePath,
            isColor ? `"@${rName}" は単色でありランプではありません。` : `未定義のランプ "@${rName}" です。`,
            cand ? `"@${cand}" の打ち間違いですか？` : `palette に 2 色以上のランプとして "${rName}" を定義する。`,
          );
          continue;
        }
        if (typeof v !== "string" || !def.options.includes(v)) {
          const cand = typeof v === "string" ? suggest(v, def.options) : undefined;
          error(
            "E_TYPE",
            ePath,
            `値 "${String(v)}" は許可されていません。`,
            cand ? `"${cand}" の打ち間違いですか？ 候補: ${def.options.join(" | ")}` : `候補: ${def.options.join(" | ")}`,
          );
          continue;
        }
        usedPalette.add(rName);
        pairs.push([rName, v]);
      }
      return (ctx) => {
        const map = new Map<number, string>();
        for (const [rName, val] of pairs) {
          const r = ctx.palette.ramps.get(rName);
          if (r) map.set(r.id, val);
        }
        return map;
      };
    }
    case "dialogueBeats": {
      const beats = compileDialogueBeatsParam(raw, path, error);
      return () => beats;
    }
    case "layers":
    case "file":
      return () => [];
  }
}
