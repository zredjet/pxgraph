// vars・rig（親子ボーン階層＋IK＋バネ）・palette のコンパイル。

import { ExprError, compileColorExpr, compileNumExpr, compileRampExpr, type PaletteTypeLookup, type ParamTypeLookup } from "../expr";
import { evalMotionVars } from "../motions";
import type { ParsedStyleFile } from "../style";
import { suggest } from "../suggest";
import type {
  CompiledCanvas,
  CompiledMotionSpec,
  CompiledPalette,
  CompiledParamDef,
  CompiledRamp,
  CompiledRigBone,
  CompiledRigIk,
  CompiledRigSpring,
  CompiledVarDef,
  Direction4,
  EvalContext,
  JsonObject,
  Rgba,
  ValueResolver,
  Vec2,
} from "../types";
import { compileAnimated, compileNumAtom, compileVec2Value } from "./atoms";
import {
  IDENT_RE,
  RIG_BONE_KEYS,
  RIG_IK_KEYS,
  RIG_SPRING_KEYS,
  emitExprWarnings,
  isObj,
  type CompileIssueFn,
} from "./constants";
import { evalVarsForFrame } from "./eval-utils";

export interface CompiledVarsRigPalette {
  vars: Map<string, CompiledVarDef>;
  varOrder: string[];
  rig: Map<string, CompiledRigBone>;
  rigOrder: string[];
  palette: CompiledPalette;
  paletteColors: Map<string, Rgba>;
  paletteRamps: Map<string, CompiledRamp>;
  styleProvidedPalette: Set<string>;
  addRamp: (name: string, colors: readonly Rgba[]) => CompiledRamp;
  fullParamLookup: ParamTypeLookup;
  paletteLookup: PaletteTypeLookup;
}

export function compileVarsRigAndPalette(
  rootVal: JsonObject,
  canvas: CompiledCanvas,
  params: ReadonlyMap<string, CompiledParamDef>,
  paramValues: ReadonlyMap<string, number | boolean | Vec2 | Rgba>,
  parsedStyle: ParsedStyleFile | undefined,
  activeMotion: CompiledMotionSpec | undefined,
  hasAnyMotion: boolean,
  activeDirection: Direction4 | undefined,
  usedParams: Set<string>,
  usedVars: Set<string>,
  usedPalette: Set<string>,
  error: CompileIssueFn,
  warn: CompileIssueFn,
): CompiledVarsRigPalette {
  const vars = new Map<string, CompiledVarDef>();
  const varOrder: string[] = [];

  // Phase 12: 共通モーションが定義されているグラフでは $motion_* 組み込み変数を事前登録する
  if (hasAnyMotion) {
    for (const mKey of ["motion_phase", "motion_bob", "motion_stride", "motion_swing", "motion_cast"] as const) {
      vars.set(mKey, {
        name: mKey,
        eval: (ctx) => (activeMotion ? (evalMotionVars(activeMotion, ctx)[mKey] ?? 0) : mKey === "motion_phase" ? ctx.t : 0),
        usesTime: true,
      });
      varOrder.push(mKey);
    }
  }

  const paramOnlyLookup: ParamTypeLookup = {
    getParamType: (name) => params.get(name)?.type,
    allParamNames: () => params.keys(),
    reportWarning: warn,
  };

  if (rootVal.vars !== undefined) {
    if (!isObj(rootVal.vars)) {
      error("E_PARAM", "vars", '"vars" はオブジェクトで書きます。', '例: "vars": { "jumpY": "round(-$jump * sin(t * PI))" }');
    } else {
      for (const [name, raw] of Object.entries(rootVal.vars)) {
        const path = `vars.${name}`;
        if (!IDENT_RE.test(name)) {
          error("E_PARAM", path, `変数名 "${name}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの名前にする。");
          continue;
        }
        if (params.has(name)) {
          error("E_PARAM", path, `変数 "${name}" は params の名前と重複しています。`, "別の名前にする。");
          continue;
        }
        const varLookup: ParamTypeLookup = {
          getParamType: (n) => params.get(n)?.type,
          allParamNames: () => params.keys(),
          getVarInfo: (n) => {
            const v = vars.get(n);
            return v ? { usesTime: v.usesTime } : undefined;
          },
          allVarNames: () => vars.keys(),
          reportWarning: warn,
        };
        if (typeof raw === "number" && Number.isFinite(raw)) {
          vars.set(name, { name, eval: () => raw, usesTime: false });
          varOrder.push(name);
        } else if (typeof raw === "string") {
          try {
            const ce = compileNumExpr(raw, varLookup, true);
            emitExprWarnings(ce.warnings, path, varLookup);
            for (const p of ce.usedParams) {
              if (p.startsWith("var:")) usedVars.add(p.slice(4));
              else usedParams.add(p);
            }
            vars.set(name, { name, eval: ce.eval, usesTime: ce.usesTime });
            varOrder.push(name);
          } catch (e) {
            const ee = e instanceof ExprError ? e : new ExprError(String(e));
            error("E_EXPR", path, ee.message, ee.hint);
          }
        } else if (isObj(raw) && ("keys" in raw || "from" in raw)) {
          const fn = compileAnimated<number>(
            raw,
            path,
            true,
            (v, subPath, allowTime) => compileNumAtom(v, subPath, allowTime, varLookup, usedParams, usedVars, error),
            (a, b, u) => a + (b - a) * u,
            varLookup,
            usedParams,
            usedVars,
            error,
          );
          vars.set(name, { name, eval: fn, usesTime: true });
          varOrder.push(name);
        } else {
          error("E_TYPE", path, `vars.${name} は数値、式文字列、または tween / keys で書きます。`);
        }
      }
    }
  }

  // Phase 6 & 9: rig v2（親子ボーン階層＋回転継承＋2ボーン解析 IK＋バネ遅延追従）
  const rig = new Map<string, CompiledRigBone>();
  const rigOrder: string[] = [];
  if (rootVal.rig !== undefined) {
    if (!isObj(rootVal.rig)) {
      error("E_RIG", "rig", '"rig" はオブジェクトで書きます。', '例: "rig": { "root": { "offset": [0, "$bob"] }, "head": { "parent": "root", "offset": [0, -1], "angle": "sin(t*TAU)*6" } }');
    } else {
      const rawRigEntries = Object.entries(rootVal.rig);
      const boneNames = new Set(rawRigEntries.map(([k]) => k));
      const rawBones = new Map<string, CompiledRigBone>();
      const parentOf = new Map<string, string | undefined>();
      const rigLookup: ParamTypeLookup = {
        getParamType: (n) => params.get(n)?.type,
        allParamNames: () => params.keys(),
        getVarInfo: (n) => {
          const v = vars.get(n);
          return v ? { usesTime: v.usesTime } : undefined;
        },
        allVarNames: () => vars.keys(),
        reportWarning: warn,
      };

      for (const [bName, rawB] of rawRigEntries) {
        const bPath = `rig.${bName}`;
        if (!IDENT_RE.test(bName)) {
          error("E_RIG", bPath, `ボーン名 "${bName}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの名前にする。");
          continue;
        }
        if (!isObj(rawB)) {
          error("E_RIG", bPath, `rig.${bName} はオブジェクト（{ "parent"?: "...", "offset"?: [dx, dy], "angle"?: 0, "ik"?: ..., "spring"?: ... }）で書きます。`);
          continue;
        }
        for (const k of Object.keys(rawB)) {
          if (!RIG_BONE_KEYS.has(k)) {
            const cand = suggest(k, RIG_BONE_KEYS);
            error("E_UNKNOWN_KEY", `${bPath}.${k}`, `rig.${bName} に未知のキー "${k}" があります。`, cand ? `"${cand}" の打ち間違いですか？` : "使えるキー: parent, offset, angle, pivot, ik, spring");
          }
        }
        let parent: string | undefined;
        if (rawB.parent !== undefined) {
          if (typeof rawB.parent !== "string" || !boneNames.has(rawB.parent)) {
            const cand = typeof rawB.parent === "string" ? suggest(rawB.parent, boneNames) : null;
            error("E_RIG", `${bPath}.parent`, `親ボーン "${String(rawB.parent)}" が rig に存在しません。`, cand ? `"${cand}" の打ち間違いですか？` : `定義済みボーン: ${[...boneNames].join(", ")}`);
          } else {
            parent = rawB.parent;
          }
        }
        const offsetFn: ValueResolver<Vec2> =
          rawB.offset !== undefined
            ? compileVec2Value(rawB.offset, `${bPath}.offset`, true, rigLookup, usedParams, usedVars, error)
            : () => [0, 0];
        const angleFn: ValueResolver<number> =
          rawB.angle !== undefined
            ? compileAnimated<number>(
                rawB.angle,
                `${bPath}.angle`,
                true,
                (v, sp, at) => compileNumAtom(v, sp, at, rigLookup, usedParams, usedVars, error),
                (a, b, u) => a + (b - a) * u,
                rigLookup,
                usedParams,
                usedVars,
                error,
              )
            : () => 0;
        const pivotFn: ValueResolver<Vec2> | undefined =
          rawB.pivot !== undefined
            ? compileVec2Value(rawB.pivot, `${bPath}.pivot`, true, rigLookup, usedParams, usedVars, error)
            : undefined;

        let ik: CompiledRigIk | undefined;
        if (rawB.ik !== undefined) {
          if (!isObj(rawB.ik)) {
            error("E_RIG", `${bPath}.ik`, 'ik は { "target": [tx, ty], "len1": 6, "len2": 5, "bend"?: 1|-1 } で書きます。');
          } else {
            for (const k of Object.keys(rawB.ik)) {
              if (!RIG_IK_KEYS.has(k)) {
                error("E_UNKNOWN_KEY", `${bPath}.ik.${k}`, `ik に未知のキー "${k}" があります。`, "使えるキー: target, len1, len2, bend");
              }
            }
            if (rawB.ik.target === undefined || rawB.ik.len1 === undefined || rawB.ik.len2 === undefined) {
              error("E_RIG", `${bPath}.ik`, "ik には target / len1 / len2 が必須です。", '{ "target": [18, 16], "len1": 6, "len2": 5, "bend": 1 } のように書く。');
            } else {
              const targetFn = compileVec2Value(rawB.ik.target, `${bPath}.ik.target`, true, rigLookup, usedParams, usedVars, error);
              const len1Fn = compileNumAtom(rawB.ik.len1, `${bPath}.ik.len1`, true, rigLookup, usedParams, usedVars, error);
              const len2Fn = compileNumAtom(rawB.ik.len2, `${bPath}.ik.len2`, true, rigLookup, usedParams, usedVars, error);
              const bendFn =
                rawB.ik.bend !== undefined
                  ? compileNumAtom(rawB.ik.bend, `${bPath}.ik.bend`, true, rigLookup, usedParams, usedVars, error)
                  : () => 1;
              ik = { target: targetFn, len1: len1Fn, len2: len2Fn, bend: bendFn };
            }
          }
        }

        let spring: CompiledRigSpring | undefined;
        if (rawB.spring !== undefined) {
          if (!isObj(rawB.spring)) {
            error("E_RIG", `${bPath}.spring`, 'spring は { "stiffness": 0.35, "damping": 0.65 } で書きます。');
          } else {
            for (const k of Object.keys(rawB.spring)) {
              if (!RIG_SPRING_KEYS.has(k)) {
                error("E_UNKNOWN_KEY", `${bPath}.spring.${k}`, `spring に未知のキー "${k}" があります。`, "使えるキー: stiffness, damping");
              }
            }
            const stiffness = rawB.spring.stiffness === undefined ? 0.35 : Number(rawB.spring.stiffness);
            const damping = rawB.spring.damping === undefined ? 0.65 : Number(rawB.spring.damping);
            if (!Number.isFinite(stiffness) || stiffness < 0.05 || stiffness > 0.95) {
              error("E_RIG", `${bPath}.spring.stiffness`, "stiffness は 0.05〜0.95 の数値で書きます。");
            } else if (!Number.isFinite(damping) || damping < 0.05 || damping > 0.95) {
              error("E_RIG", `${bPath}.spring.damping`, "damping は 0.05〜0.95 の数値で書きます。");
            } else {
              spring = { stiffness, damping };
            }
          }
        }

        parentOf.set(bName, parent);
        rawBones.set(bName, {
          name: bName,
          ...(parent ? { parent } : {}),
          offset: offsetFn,
          angle: angleFn,
          ...(pivotFn ? { pivot: pivotFn } : {}),
          ...(ik ? { ik } : {}),
          ...(spring ? { spring } : {}),
        });
      }

      const visitState = new Map<string, 1 | 2>();
      const visitBone = (name: string): void => {
        const st = visitState.get(name);
        if (st === 2) return;
        if (st === 1) {
          error("E_CYCLE", `rig.${name}`, `rig の親子参照が循環しています（${name}）。`, "親ボーンの循環を切る。");
          return;
        }
        visitState.set(name, 1);
        const pName = parentOf.get(name);
        if (pName && rawBones.has(pName)) visitBone(pName);
        visitState.set(name, 2);
        rigOrder.push(name);
      };
      for (const bName of rawBones.keys()) visitBone(bName);

      for (const bName of rigOrder) {
        const bone = rawBones.get(bName)!;
        rig.set(bName, bone);
        const parent = bone.parent;
        const vx = `rig_${bName}_x`;
        const vy = `rig_${bName}_y`;
        const va = `rig_${bName}_angle`;
        const fallbackWorld = (ctx: EvalContext): [number, number, number] => {
          const [lx, ly] = bone.offset(ctx);
          const px = parent ? (ctx.vars.get(`rig_${parent}_x`) ?? 0) : 0;
          const py = parent ? (ctx.vars.get(`rig_${parent}_y`) ?? 0) : 0;
          const pa = parent ? (ctx.vars.get(`rig_${parent}_angle`) ?? 0) : 0;
          const la = bone.angle(ctx);
          if (Math.abs(pa) < 1e-6) return [px + lx, py + ly, pa + la];
          const rad = (pa * Math.PI) / 180;
          const c = Math.cos(rad);
          const s = Math.sin(rad);
          return [px + lx * c - ly * s, py + lx * s + ly * c, pa + la];
        };
        vars.set(vx, { name: vx, eval: (ctx) => fallbackWorld(ctx)[0], usesTime: true });
        vars.set(vy, { name: vy, eval: (ctx) => fallbackWorld(ctx)[1], usesTime: true });
        vars.set(va, { name: va, eval: (ctx) => fallbackWorld(ctx)[2], usesTime: true });
        varOrder.push(vx, vy, va);
        if (bone.ik) {
          const vua = `rig_${bName}_upper_angle`;
          vars.set(vua, { name: vua, eval: () => 0, usesTime: true });
          varOrder.push(vua);
        }
      }
    }
  }

  const fullParamLookup: ParamTypeLookup = {
    getParamType: (name) => params.get(name)?.type,
    allParamNames: () => params.keys(),
    getVarInfo: (name) => {
      const v = vars.get(name);
      return v ? { usesTime: v.usesTime } : undefined;
    },
    allVarNames: () => vars.keys(),
    reportWarning: warn,
  };

  // palette 構築
  const paletteColors = new Map<string, Rgba>();
  const paletteRamps = new Map<string, CompiledRamp>();
  const rampsById: CompiledRamp[] = [{ id: 0, name: "__none__", colors: [] }];
  const addRamp = (name: string, colors: readonly Rgba[]): CompiledRamp => {
    const id = rampsById.length;
    const entry: CompiledRamp = { id, name, colors };
    rampsById.push(entry);
    return entry;
  };

  const emptyPalette: CompiledPalette = { colors: paletteColors, ramps: paletteRamps, rampsById };
  const paletteEvalCtx = evalVarsForFrame(canvas, paramValues, emptyPalette, vars, varOrder, 0, activeDirection);

  const styleProvidedPalette = new Set<string>();
  let mergedRawPalette: JsonObject | undefined;
  if (parsedStyle && Object.keys(parsedStyle.palette).length > 0) {
    mergedRawPalette = { ...parsedStyle.palette };
    for (const k of Object.keys(parsedStyle.palette)) styleProvidedPalette.add(k);
  }
  if (rootVal.palette !== undefined) {
    if (!isObj(rootVal.palette)) {
      error("E_PALETTE", "palette", '"palette" はオブジェクトで書きます。', '例: "palette": { "ink": "#181425", "steel": ["#3a4466", "#8b9bb4", "#c0cbdc"] }');
    } else {
      mergedRawPalette = { ...(mergedRawPalette ?? {}), ...rootVal.palette };
      for (const k of Object.keys(rootVal.palette)) styleProvidedPalette.delete(k);
    }
  }

  if (mergedRawPalette !== undefined) {
    const progressivePaletteLookup: PaletteTypeLookup = {
      getPaletteKind: (k) => (paletteColors.has(k) ? "color" : paletteRamps.has(k) ? "ramp" : undefined),
      getRampLength: (k) => paletteRamps.get(k)?.colors.length,
      allPaletteNames: () => [...paletteColors.keys(), ...paletteRamps.keys()],
    };
    for (const [name, raw] of Object.entries(mergedRawPalette)) {
      const path = `palette.${name}`;
      if (!IDENT_RE.test(name)) {
        error("E_PALETTE", path, `パレット名 "${name}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの名前にする。");
        continue;
      }
      if (Array.isArray(raw)) {
        if (raw.length < 2) {
          error("E_PALETTE", path, "ランプ配列には 2 色以上必要です。", "暗い色から明るい色の順に 2 色以上並べる。");
          continue;
        }
        const cols: Rgba[] = [];
        let ok = true;
        for (let i = 0; i < raw.length; i++) {
          const item = raw[i];
          if (typeof item !== "string") {
            error("E_PALETTE", `${path}[${i}]`, "ランプの色は文字列で書きます。", '"#rrggbb" または色式を書く。');
            ok = false;
            continue;
          }
          try {
            const ce = compileColorExpr(item, paramOnlyLookup, progressivePaletteLookup, false);
            emitExprWarnings(ce.warnings, `${path}[${i}]`, paramOnlyLookup);
            for (const p of ce.usedParams) usedParams.add(p);
            for (const pl of ce.usedPalette) usedPalette.add(pl);
            cols.push(ce.eval(paletteEvalCtx));
          } catch (e) {
            const ee = e instanceof ExprError ? e : new ExprError(String(e));
            error("E_PALETTE", `${path}[${i}]`, ee.message, ee.hint);
            ok = false;
          }
        }
        if (ok) {
          paletteRamps.set(name, addRamp(name, cols));
        }
      } else if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (trimmed.startsWith("ramp(") || trimmed.startsWith("oklchRamp(") || trimmed.startsWith("bridgeRamp(")) {
          try {
            const re = compileRampExpr(trimmed, paramOnlyLookup, progressivePaletteLookup, false);
            emitExprWarnings(re.warnings, path, paramOnlyLookup);
            for (const p of re.usedParams) usedParams.add(p);
            for (const pl of re.usedPalette) usedPalette.add(pl);
            const cols = re.eval(paletteEvalCtx);
            paletteRamps.set(name, addRamp(name, cols));
          } catch (e) {
            const ee = e instanceof ExprError ? e : new ExprError(String(e));
            error("E_PALETTE", path, ee.message, ee.hint);
          }
        } else {
          try {
            const ce = compileColorExpr(trimmed, paramOnlyLookup, progressivePaletteLookup, false);
            emitExprWarnings(ce.warnings, path, paramOnlyLookup);
            for (const p of ce.usedParams) usedParams.add(p);
            for (const pl of ce.usedPalette) usedPalette.add(pl);
            paletteColors.set(name, ce.eval(paletteEvalCtx));
          } catch (e) {
            const ee = e instanceof ExprError ? e : new ExprError(String(e));
            error("E_PALETTE", path, ee.message, ee.hint);
          }
        }
      } else {
        error("E_PALETTE", path, `palette.${name} は色文字列、色配列（ランプ）、または "ramp(...)" 式で書きます。`, '例: "#181425" または ["#3a4466", "#8b9bb4", "#c0cbdc"]');
      }
    }
  }

  const palette: CompiledPalette = { colors: paletteColors, ramps: paletteRamps, rampsById };
  const paletteLookup: PaletteTypeLookup = {
    getPaletteKind: (name) => (paletteColors.has(name) ? "color" : paletteRamps.has(name) ? "ramp" : undefined),
    getRampLength: (name) => paletteRamps.get(name)?.colors.length,
    allPaletteNames: () => [...paletteColors.keys(), ...paletteRamps.keys()],
  };

  return {
    vars,
    varOrder,
    rig,
    rigOrder,
    palette,
    paletteColors,
    paletteRamps,
    styleProvidedPalette,
    addRamp,
    fullParamLookup,
    paletteLookup,
  };
}
