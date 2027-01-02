// 数値・真偽値・アニメーション（tween / keys）・Vec2・Vec3 コンパイラ。

import { EASING_NAMES, applyEasing, isEasingName, type EasingName } from "../easing";
import { ExprError, compileNumExpr, type ParamTypeLookup } from "../expr";
import { suggest } from "../suggest";
import type { JsonValue, ValueResolver, Vec2, Vec3 } from "../types";
import { IDENT_RE, emitExprWarnings, isObj, type CompileIssueFn } from "./constants";

export function compileNumAtom(
  raw: JsonValue,
  path: string,
  allowTime: boolean,
  paramLookup: ParamTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  error: CompileIssueFn,
): ValueResolver<number> {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return () => raw;
  }
  if (typeof raw === "string") {
    try {
      const ce = compileNumExpr(raw, paramLookup, allowTime);
      emitExprWarnings(ce.warnings, path, paramLookup);
      for (const p of ce.usedParams) {
        if (p.startsWith("var:")) usedVars.add(p.slice(4));
        else usedParams.add(p);
      }
      return ce.eval;
    } catch (e) {
      const ee = e instanceof ExprError ? e : new ExprError(String(e));
      error("E_EXPR", path, ee.message, ee.hint);
      return () => 0;
    }
  }
  error("E_TYPE", path, "数値または式文字列が必要です。", '例: 8 または "$size + 2"');
  return () => 0;
}

export function compileBoolValue(
  raw: JsonValue | undefined,
  defaultVal: boolean,
  path: string,
  animatable: boolean,
  paramLookup: ParamTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  error: CompileIssueFn,
): ValueResolver<boolean> {
  if (raw === undefined) return () => defaultVal;
  if (typeof raw === "boolean") return () => raw;
  if (typeof raw === "string") {
    if (raw.startsWith("$") && IDENT_RE.test(raw.slice(1))) {
      const name = raw.slice(1);
      const pt = paramLookup.getParamType(name);
      if (pt === "bool") {
        usedParams.add(name);
        return (ctx) => ctx.params.get(name) as boolean;
      }
    }
    try {
      const ce = compileNumExpr(raw, paramLookup, animatable);
      emitExprWarnings(ce.warnings, path, paramLookup);
      for (const p of ce.usedParams) {
        if (p.startsWith("var:")) usedVars.add(p.slice(4));
        else usedParams.add(p);
      }
      return (ctx) => ce.eval(ctx) !== 0;
    } catch (e) {
      const ee = e instanceof ExprError ? e : new ExprError(String(e));
      error("E_EXPR", path, ee.message, ee.hint);
      return () => defaultVal;
    }
  }
  if (isObj(raw) && "keys" in raw) {
    return compileAnimated<boolean>(
      raw,
      path,
      animatable,
      (v, subPath) => {
        if (typeof v !== "boolean") {
          error("E_TYPE", subPath, "bool のキー値は true / false で書きます。");
          return () => false;
        }
        return () => v;
      },
      (a, b, u) => (u >= 1 ? b : a),
      paramLookup,
      usedParams,
      usedVars,
      error,
    );
  }
  error("E_TYPE", path, "真偽値（true / false）または keys が必要です。", "true または false を書く。");
  return () => defaultVal;
}

export function compileAnimated<T>(
  raw: JsonValue,
  path: string,
  animatable: boolean,
  parseSingle: (v: JsonValue, subPath: string, allowTime: boolean) => ValueResolver<T>,
  lerpVal: (a: T, b: T, u: number) => T,
  paramLookup: ParamTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  error: CompileIssueFn,
): ValueResolver<T> {
  if (isObj(raw)) {
    if (!animatable) {
      error("E_TYPE", path, "このパラメータはアニメーション（tween / keys）に対応していません。", "定数または定数式で書く。");
      return parseSingle(0, path, false);
    }
    if ("keys" in raw) {
      if (!Array.isArray(raw.keys) || raw.keys.length < 2) {
        error("E_TYPE", `${path}.keys`, "keys は 2 点以上の [時刻, 値, ease?] 配列で書きます。", '例: { "keys": [[0, 10], [0.5, 8], [1, 10]] }');
        return parseSingle(0, path, false);
      }
      const keyItems: Array<{ timeFn: ValueResolver<number>; valFn: ValueResolver<T>; ease: EasingName }> = [];
      let prevStaticTime = -Infinity;
      for (let i = 0; i < raw.keys.length; i++) {
        const entry = raw.keys[i];
        const kPath = `${path}.keys[${i}]`;
        if (!Array.isArray(entry) || (entry.length !== 2 && entry.length !== 3)) {
          error("E_TYPE", kPath, "keys の各要素は [時刻, 値] または [時刻, 値, ease] で書きます。");
          continue;
        }
        const timeFn = compileNumAtom(entry[0]!, `${kPath}[0]`, false, paramLookup, usedParams, usedVars, error);
        if (typeof entry[0] === "number") {
          if (entry[0] < 0 || entry[0] > 1) {
            error("E_TYPE", `${kPath}[0]`, `時刻 ${entry[0]} は 0〜1 の範囲で書きます。`);
          } else if (entry[0] < prevStaticTime) {
            error("E_TYPE", `${kPath}[0]`, `時刻 ${entry[0]} が前のキー（${prevStaticTime}）より戻っています。`, "時刻は昇順に並べる。");
          }
          prevStaticTime = entry[0];
        }
        // Phase 1: keys の値に $params や $vars を含む式も書ける
        const valFn = parseSingle(entry[1]!, `${kPath}[1]`, true);
        let ease: EasingName = "linear";
        if (entry.length === 3) {
          if (typeof entry[2] !== "string" || !isEasingName(entry[2])) {
            const cand = typeof entry[2] === "string" ? suggest(entry[2], EASING_NAMES) : null;
            error("E_TYPE", `${kPath}[2]`, `未知のイージング "${String(entry[2])}" です。`, cand ? `"${cand}" の打ち間違いですか？` : `使えるイージング: ${EASING_NAMES.join(", ")}`);
          } else {
            ease = entry[2];
          }
        }
        keyItems.push({ timeFn, valFn, ease });
      }
      if (keyItems.length < 2) return parseSingle(0, path, false);
      return (ctx) => {
        const t = ctx.t;
        const firstT = keyItems[0]!.timeFn(ctx);
        if (t <= firstT) return keyItems[0]!.valFn(ctx);
        for (let i = 0; i < keyItems.length - 1; i++) {
          const t0 = keyItems[i]!.timeFn(ctx);
          const t1 = keyItems[i + 1]!.timeFn(ctx);
          if (t <= t1 || i === keyItems.length - 2) {
            if (t1 <= t0) return keyItems[i + 1]!.valFn(ctx);
            const u = applyEasing(keyItems[i]!.ease, (t - t0) / (t1 - t0));
            return lerpVal(keyItems[i]!.valFn(ctx), keyItems[i + 1]!.valFn(ctx), u);
          }
        }
        return keyItems[keyItems.length - 1]!.valFn(ctx);
      };
    }

    if ("from" in raw || "to" in raw) {
      if (raw.from === undefined || raw.to === undefined) {
        error("E_TYPE", path, 'tween には "from" と "to" の両方が必要です。', '{ "from": 0, "to": 4, "ease": "outQuad" } のように書く。');
        return parseSingle(0, path, false);
      }
      const allowedTween = new Set(["from", "to", "ease", "start", "end"]);
      for (const k of Object.keys(raw)) {
        if (!allowedTween.has(k)) {
          const cand = suggest(k, allowedTween);
          error("E_UNKNOWN_KEY", `${path}.${k}`, `tween に未知のキー "${k}" があります。`, cand ? `"${cand}" の打ち間違いですか？` : "使えるキー: from, to, ease, start, end");
        }
      }
      const fromFn = parseSingle(raw.from, `${path}.from`, false);
      const toFn = parseSingle(raw.to, `${path}.to`, false);
      const startFn = raw.start !== undefined ? compileNumAtom(raw.start, `${path}.start`, false, paramLookup, usedParams, usedVars, error) : () => 0;
      const endFn = raw.end !== undefined ? compileNumAtom(raw.end, `${path}.end`, false, paramLookup, usedParams, usedVars, error) : () => 1;
      let ease: EasingName = "linear";
      if (raw.ease !== undefined) {
        if (typeof raw.ease !== "string" || !isEasingName(raw.ease)) {
          const cand = typeof raw.ease === "string" ? suggest(raw.ease, EASING_NAMES) : null;
          error("E_TYPE", `${path}.ease`, `未知のイージング "${String(raw.ease)}" です。`, cand ? `"${cand}" の打ち間違いですか？` : `使えるイージング: ${EASING_NAMES.join(", ")}`);
        } else {
          ease = raw.ease;
        }
      }
      return (ctx) => {
        const s = startFn(ctx);
        const e = endFn(ctx);
        const rawU = e <= s ? (ctx.t >= e ? 1 : 0) : (ctx.t - s) / (e - s);
        const u = applyEasing(ease, rawU);
        return lerpVal(fromFn(ctx), toFn(ctx), u);
      };
    }
  }
  return parseSingle(raw, path, animatable);
}

export function compileVec2Value(
  raw: JsonValue,
  path: string,
  animatable: boolean,
  paramLookup: ParamTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  error: CompileIssueFn,
): ValueResolver<Vec2> {
  return compileAnimated<Vec2>(
    raw,
    path,
    animatable,
    (v, subPath, allowTime) => {
      if (typeof v === "string" && v.startsWith("$")) {
        const name = v.slice(1);
        const pt = paramLookup.getParamType(name);
        if (!pt) {
          const cand = suggest(name, paramLookup.allParamNames());
          error("E_PARAM", subPath, `未定義のパラメータ "${v}" を参照しています。`, cand ? `"$${cand}" の打ち間違いですか？` : undefined);
          return () => [0, 0];
        }
        if (pt !== "vec2") {
          error("E_TYPE", subPath, `パラメータ "${v}" は ${pt} 型なので vec2 の場所には使えません。`);
          return () => [0, 0];
        }
        usedParams.add(name);
        return (ctx) => ctx.params.get(name) as Vec2;
      }
      if (!Array.isArray(v) || v.length !== 2) {
        error("E_TYPE", subPath, "vec2 は [x, y] の 2 要素配列で書きます。", '例: [8, 10] または ["$x + 1", 10]');
        return () => [0, 0];
      }
      const xFn = compileNumAtom(v[0]!, `${subPath}[0]`, allowTime, paramLookup, usedParams, usedVars, error);
      const yFn = compileNumAtom(v[1]!, `${subPath}[1]`, allowTime, paramLookup, usedParams, usedVars, error);
      return (ctx) => [xFn(ctx), yFn(ctx)];
    },
    (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u],
    paramLookup,
    usedParams,
    usedVars,
    error,
  );
}

export function compileVec3Value(
  raw: JsonValue | undefined,
  fallback: Vec3,
  path: string,
  paramLookup: ParamTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  error: CompileIssueFn,
): ValueResolver<Vec3> {
  if (raw === undefined) return () => fallback;
  if (!Array.isArray(raw) || raw.length !== 3) {
    error("E_TYPE", path, "3D ベクトルは [x, y, z] の 3 要素配列で書きます。");
    return () => fallback;
  }
  const fx = compileNumAtom(raw[0]!, `${path}[0]`, true, paramLookup, usedParams, usedVars, error);
  const fy = compileNumAtom(raw[1]!, `${path}[1]`, true, paramLookup, usedParams, usedVars, error);
  const fz = compileNumAtom(raw[2]!, `${path}[2]`, true, paramLookup, usedParams, usedVars, error);
  return (ctx) => [fx(ctx), fy(ctx), fz(ctx)];
}
