// R1: トップレベル `surface` 設定と `pxgraph.style.json` の `resolveGrammar` パース・検証・コンパイル。

import { parseHexColor } from "../color";
import { suggest } from "../suggest";
import type {
  CompiledAcceptableCandidate,
  CompiledAcceptableShape,
  CompiledMaterialGrammar,
  CompiledResolveGrammar,
  CompiledSurfaceConfig,
  CompiledSurfaceFeature,
  CompiledSurfaceLock,
  CompiledSurfaceShapeRule,
  ResolveContourMode,
  ResolveEdgeStyle,
  ResolveInnerLineMode,
  TipDirection,
} from "../surface-types";
import type { CompiledClipDef, CompiledPalette, JsonObject, JsonValue, Rgba, Vec2 } from "../types";
import { isObj, type CompileIssueFn } from "./constants";

const VALID_CONTOUR_MODES = new Set<ResolveContourMode>(["selout", "noOutline", "occlusionInkOnly", "uniform"]);
const VALID_EDGE_STYLES = new Set<ResolveEdgeStyle>(["hardCluster", "tangentDither", "organicBreakup", "inkReserve"]);
const VALID_INNER_LINES = new Set<ResolveInnerLineMode>(["none", "depthGap", "partBoundary"]);
const VALID_TIP_DIRS = new Set<TipDirection>(["top", "bottom", "left", "right", "auto"]);

const GRAMMAR_KEYS = new Set(["contour", "defaultEdge", "materials"]);
const MAT_GRAMMAR_KEYS = new Set(["edge", "minCluster", "maxJagged", "darkReserveRatio", "dynamicTemporal"]);
const SURFACE_KEYS = new Set([
  "enabled",
  "minCluster",
  "contour",
  "features",
  "shapeRules",
  "acceptableShapes",
  "locks",
  "restAreas",
  "restFactor",
  "grammar",
  "temporal",
]);

function checkUnknownKeys(
  obj: JsonObject,
  allowed: ReadonlySet<string>,
  path: string,
  error: CompileIssueFn,
): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) {
      const cand = suggest(k, allowed);
      error(
        "E_UNKNOWN_KEY",
        `${path}.${k}`,
        `${path} に未知のキー "${k}" があります。`,
        cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...allowed].join(", ")}`,
      );
    }
  }
}

export function parseResolveGrammarObject(
  raw: JsonValue,
  path: string,
  error: CompileIssueFn,
): CompiledResolveGrammar | undefined {
  if (!isObj(raw)) {
    error("E_SURFACE", path, `"${path}" はオブジェクトで書きます。`);
    return undefined;
  }
  checkUnknownKeys(raw, GRAMMAR_KEYS, path, error);

  let contour: ResolveContourMode | undefined;
  if (raw.contour !== undefined) {
    if (typeof raw.contour === "string" && VALID_CONTOUR_MODES.has(raw.contour as ResolveContourMode)) {
      contour = raw.contour as ResolveContourMode;
    } else {
      error("E_SURFACE", `${path}.contour`, `未知の contour "${String(raw.contour)}" です。`, `指定可能: ${[...VALID_CONTOUR_MODES].join(", ")}`);
    }
  }

  let defaultEdge: ResolveEdgeStyle | undefined;
  if (raw.defaultEdge !== undefined) {
    if (typeof raw.defaultEdge === "string" && VALID_EDGE_STYLES.has(raw.defaultEdge as ResolveEdgeStyle)) {
      defaultEdge = raw.defaultEdge as ResolveEdgeStyle;
    } else {
      error("E_SURFACE", `${path}.defaultEdge`, `未知の defaultEdge "${String(raw.defaultEdge)}" です。`, `指定可能: ${[...VALID_EDGE_STYLES].join(", ")}`);
    }
  }

  const materials = new Map<string, CompiledMaterialGrammar>();
  if (raw.materials !== undefined) {
    if (!isObj(raw.materials)) {
      error("E_SURFACE", `${path}.materials`, '"materials" は素材名 -> 文法オブジェクトで書きます。');
    } else {
      for (const [matName, rawMat] of Object.entries(raw.materials)) {
        const mp = `${path}.materials.${matName}`;
        if (!isObj(rawMat)) {
          error("E_SURFACE", mp, "素材文法はオブジェクトで書きます。");
          continue;
        }
        checkUnknownKeys(rawMat, MAT_GRAMMAR_KEYS, mp, error);
        const mg: CompiledMaterialGrammar = {};
        if (rawMat.edge !== undefined) {
          if (typeof rawMat.edge === "string" && VALID_EDGE_STYLES.has(rawMat.edge as ResolveEdgeStyle)) {
            mg.edge = rawMat.edge as ResolveEdgeStyle;
          } else {
            error("E_SURFACE", `${mp}.edge`, `未知の edge "${String(rawMat.edge)}" です。`);
          }
        }
        if (rawMat.minCluster !== undefined) {
          if (typeof rawMat.minCluster === "number" && Number.isFinite(rawMat.minCluster)) {
            mg.minCluster = Math.max(1, Math.min(32, Math.round(rawMat.minCluster)));
          } else {
            error("E_SURFACE", `${mp}.minCluster`, "minCluster は有限数値で書きます。");
          }
        }
        if (rawMat.maxJagged !== undefined) {
          if (typeof rawMat.maxJagged === "number" && Number.isFinite(rawMat.maxJagged)) {
            mg.maxJagged = Math.max(0, Math.min(8, Math.round(rawMat.maxJagged)));
          } else {
            error("E_SURFACE", `${mp}.maxJagged`, "maxJagged は有限数値で書きます。");
          }
        }
        if (rawMat.darkReserveRatio !== undefined) {
          if (typeof rawMat.darkReserveRatio === "number" && Number.isFinite(rawMat.darkReserveRatio)) {
            mg.darkReserveRatio = Math.max(0, Math.min(0.9, rawMat.darkReserveRatio));
          } else {
            error("E_SURFACE", `${mp}.darkReserveRatio`, "darkReserveRatio は有限数値で書きます。");
          }
        }
        if (rawMat.dynamicTemporal !== undefined) {
          if (typeof rawMat.dynamicTemporal === "boolean") {
            mg.dynamicTemporal = rawMat.dynamicTemporal;
          } else {
            error("E_SURFACE", `${mp}.dynamicTemporal`, "dynamicTemporal は boolean で書きます。");
          }
        }
        materials.set(matName, mg);
      }
    }
  }

  return {
    ...(contour ? { contour } : {}),
    ...(defaultEdge ? { defaultEdge } : {}),
    materials,
  };
}

export function mergeResolveGrammars(
  base: CompiledResolveGrammar | undefined,
  override: CompiledResolveGrammar | undefined,
): CompiledResolveGrammar | undefined {
  if (!base) return override;
  if (!override) return base;
  const mats = new Map<string, CompiledMaterialGrammar>(base.materials);
  for (const [k, v] of override.materials) {
    const prev = mats.get(k);
    mats.set(k, prev ? { ...prev, ...v } : { ...v });
  }
  return {
    ...(override.contour ?? base.contour ? { contour: override.contour ?? base.contour } : {}),
    ...(override.defaultEdge ?? base.defaultEdge ? { defaultEdge: override.defaultEdge ?? base.defaultEdge } : {}),
    materials: mats,
  };
}

function resolveColorRef(raw: string, palette: CompiledPalette, usedPalette?: Set<string>): Rgba | null {
  if (raw.startsWith("@")) {
    const name = raw.slice(1);
    const col = palette.colors.get(name);
    if (col) {
      usedPalette?.add(name);
      return col;
    }
    const ramp = palette.ramps.get(name);
    if (ramp && ramp.colors.length > 0) {
      usedPalette?.add(name);
      return ramp.colors[0]!;
    }
    return null;
  }
  return parseHexColor(raw);
}

export function compileSurfaceSection(
  raw: JsonValue | undefined,
  palette: CompiledPalette,
  styleGrammar: CompiledResolveGrammar | undefined,
  defaultLoop: boolean,
  error: CompileIssueFn,
  usedPalette?: Set<string>,
  clips?: ReadonlyMap<string, CompiledClipDef>,
): CompiledSurfaceConfig | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw)) {
    error("E_SURFACE", "surface", '"surface" はオブジェクトで書きます。', '例: "surface": { "enabled": true, "minCluster": { "default": 3 } }');
    return undefined;
  }
  checkUnknownKeys(raw, SURFACE_KEYS, "surface", error);

  let enabled = true;
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled === "boolean") enabled = raw.enabled;
    else error("E_SURFACE", "surface.enabled", '"surface.enabled" は boolean で書きます。');
  }

  // ローカル grammar を先にマージしてから contourMode の既定値へ反映する
  const localGrammar = raw.grammar !== undefined ? parseResolveGrammarObject(raw.grammar, "surface.grammar", error) : undefined;
  const grammar = mergeResolveGrammars(styleGrammar, localGrammar);

  let minClusterDefault = 3;
  const minClusterByPart = new Map<string, number>();
  if (raw.minCluster !== undefined) {
    if (typeof raw.minCluster === "number" && Number.isFinite(raw.minCluster)) {
      minClusterDefault = Math.max(1, Math.min(32, Math.round(raw.minCluster)));
    } else if (isObj(raw.minCluster)) {
      for (const [k, v] of Object.entries(raw.minCluster)) {
        if (typeof v !== "number" || !Number.isFinite(v)) {
          error("E_SURFACE", `surface.minCluster.${k}`, "minCluster の値は数値で書きます。");
          continue;
        }
        const n = Math.max(1, Math.min(32, Math.round(v)));
        if (k === "default") minClusterDefault = n;
        else minClusterByPart.set(k, n);
      }
    } else {
      error("E_SURFACE", "surface.minCluster", '"minCluster" は整数または { "default": 3, "face": 1 } で書きます。');
    }
  }

  let contourMode: ResolveContourMode = grammar?.contour ?? "selout";
  let innerLine: ResolveInnerLineMode = "depthGap";
  let depthGap = 48;
  let light: Vec2 = [-1, -1];
  let outlineColor: Rgba | undefined;
  if (raw.contour !== undefined) {
    if (!isObj(raw.contour)) {
      error("E_SURFACE", "surface.contour", '"surface.contour" はオブジェクトで書きます。');
    } else {
      const ck = new Set(["mode", "innerLine", "depthGap", "light", "color"]);
      checkUnknownKeys(raw.contour, ck, "surface.contour", error);
      if (raw.contour.mode !== undefined) {
        if (typeof raw.contour.mode === "string" && VALID_CONTOUR_MODES.has(raw.contour.mode as ResolveContourMode)) {
          contourMode = raw.contour.mode as ResolveContourMode;
        } else {
          error("E_SURFACE", "surface.contour.mode", `未知の contour.mode "${String(raw.contour.mode)}" です。`);
        }
      }
      if (raw.contour.innerLine !== undefined) {
        if (typeof raw.contour.innerLine === "string" && VALID_INNER_LINES.has(raw.contour.innerLine as ResolveInnerLineMode)) {
          innerLine = raw.contour.innerLine as ResolveInnerLineMode;
        } else {
          error("E_SURFACE", "surface.contour.innerLine", `未知の innerLine "${String(raw.contour.innerLine)}" です。`);
        }
      }
      if (raw.contour.depthGap !== undefined) {
        if (typeof raw.contour.depthGap === "number" && Number.isFinite(raw.contour.depthGap)) {
          depthGap = Math.max(8, Math.min(240, Math.round(raw.contour.depthGap)));
        } else {
          error("E_SURFACE", "surface.contour.depthGap", "depthGap は有限数値で書きます。");
        }
      }
      if (raw.contour.light !== undefined) {
        if (
          Array.isArray(raw.contour.light) &&
          raw.contour.light.length === 2 &&
          raw.contour.light.every((n) => typeof n === "number" && Number.isFinite(n))
        ) {
          light = [raw.contour.light[0] as number, raw.contour.light[1] as number];
        } else {
          error("E_SURFACE", "surface.contour.light", "light は [lx, ly] の数値配列で書きます。");
        }
      }
      if (raw.contour.color !== undefined) {
        if (typeof raw.contour.color === "string") {
          const c = resolveColorRef(raw.contour.color, palette, usedPalette);
          if (!c) error("E_SURFACE", "surface.contour.color", `色 "${raw.contour.color}" が解決できません。`);
          else outlineColor = c;
        } else {
          error("E_SURFACE", "surface.contour.color", 'contour.color は "#rrggbb" または "@パレット名" で書きます。');
        }
      }
    }
  }

  const features: CompiledSurfaceFeature[] = [];
  if (raw.features !== undefined) {
    if (!Array.isArray(raw.features)) {
      error("E_SURFACE", "surface.features", '"surface.features" は配列で書きます。');
    } else {
      const fk = new Set(["id", "part", "minSize", "keepContinuous", "priority"]);
      for (let i = 0; i < raw.features.length; i++) {
        const item = raw.features[i];
        const fp = `surface.features[${i}]`;
        if (!isObj(item) || typeof item.id !== "string" || typeof item.part !== "string") {
          error("E_SURFACE", fp, 'features の各要素は { "id": "...", "part": "..." } で書きます。');
          continue;
        }
        checkUnknownKeys(item, fk, fp, error);
        const minSize: readonly [number, number] =
          Array.isArray(item.minSize) && item.minSize.length === 2 && item.minSize.every((n) => typeof n === "number")
            ? [Math.max(1, Math.round(item.minSize[0] as number)), Math.max(1, Math.round(item.minSize[1] as number))]
            : [1, 1];
        features.push({
          id: item.id,
          part: item.part,
          minSize,
          keepContinuous: item.keepContinuous === true,
          priority: typeof item.priority === "number" ? Math.round(item.priority) : 50,
        });
      }
    }
  }

  const shapeRules: CompiledSurfaceShapeRule[] = [];
  if (raw.shapeRules !== undefined) {
    if (!Array.isArray(raw.shapeRules)) {
      error("E_SURFACE", "surface.shapeRules", '"surface.shapeRules" は配列で書きます。');
    } else {
      const rk = new Set(["id", "preserve", "between", "minWidth", "protectPart", "part", "tipDir", "maxTipWidth", "when"]);
      for (let i = 0; i < raw.shapeRules.length; i++) {
        const item = raw.shapeRules[i];
        const rp = `surface.shapeRules[${i}]`;
        if (!isObj(item) || typeof item.id !== "string" || (item.preserve !== "openGap" && item.preserve !== "sharpPoint")) {
          error("E_SURFACE", rp, 'shapeRules の各要素は { "id": "...", "preserve": "openGap" | "sharpPoint" } で書きます。');
          continue;
        }
        checkUnknownKeys(item, rk, rp, error);
        let when: string[] | undefined;
        if (item.when !== undefined) {
          if (Array.isArray(item.when) && item.when.every((w) => typeof w === "string")) {
            when = item.when as string[];
            if (clips && clips.size > 0) {
              for (const cn of when) {
                if (!clips.has(cn)) {
                  error("E_SURFACE", `${rp}.when`, `存在しないクリップ "${cn}" が when に指定されています。`);
                }
              }
            }
          } else {
            error("E_SURFACE", `${rp}.when`, '"when" はクリップ名の文字列配列で書きます。');
          }
        }
        if (item.preserve === "openGap") {
          if (!Array.isArray(item.between) || item.between.length !== 2 || !item.between.every((b) => typeof b === "string")) {
            error("E_SURFACE", `${rp}.between`, 'openGap ルールは "between": ["partA", "partB"] が必須です。');
            continue;
          }
          const b0 = item.between[0] as string;
          const b1 = item.between[1] as string;
          let protectPart: string | undefined;
          if (item.protectPart !== undefined) {
            if (typeof item.protectPart === "string" && (item.protectPart === b0 || item.protectPart === b1)) {
              protectPart = item.protectPart;
            } else {
              error(
                "E_SURFACE",
                `${rp}.protectPart`,
                `protectPart "${String(item.protectPart)}" は between ("${b0}" または "${b1}") のいずれかを指定してください。`,
              );
            }
          }
          shapeRules.push({
            id: item.id,
            preserve: "openGap",
            between: [b0, b1],
            minWidth:
              typeof item.minWidth === "number" && Number.isFinite(item.minWidth)
                ? Math.max(1, Math.min(3, Math.round(item.minWidth)))
                : 1,
            ...(protectPart ? { protectPart } : {}),
            ...(when ? { when } : {}),
          });
        } else {
          if (typeof item.part !== "string") {
            error("E_SURFACE", `${rp}.part`, 'sharpPoint ルールは "part": "部位名" が必須です。');
            continue;
          }
          let tipDir: TipDirection = "auto";
          if (item.tipDir !== undefined) {
            if (typeof item.tipDir === "string" && VALID_TIP_DIRS.has(item.tipDir as TipDirection)) {
              tipDir = item.tipDir as TipDirection;
            } else {
              error("E_SURFACE", `${rp}.tipDir`, `未知の tipDir "${String(item.tipDir)}" です。`);
            }
          }
          shapeRules.push({
            id: item.id,
            preserve: "sharpPoint",
            part: item.part,
            tipDir,
            maxTipWidth: typeof item.maxTipWidth === "number" ? Math.max(1, Math.min(4, Math.round(item.maxTipWidth))) : 1,
            ...(when ? { when } : {}),
          });
        }
      }
    }
  }

  const acceptableShapes: CompiledAcceptableShape[] = [];
  if (raw.acceptableShapes !== undefined) {
    if (!Array.isArray(raw.acceptableShapes)) {
      error("E_SURFACE", "surface.acceptableShapes", '"surface.acceptableShapes" は配列で書きます。');
    } else {
      const ak = new Set(["id", "part", "anchor", "absolute", "candidates"]);
      const candK = new Set(["intent", "minLight", "maxLight", "rows"]);
      for (let i = 0; i < raw.acceptableShapes.length; i++) {
        const item = raw.acceptableShapes[i];
        const ap = `surface.acceptableShapes[${i}]`;
        if (!isObj(item) || typeof item.id !== "string" || typeof item.part !== "string" || !Array.isArray(item.candidates)) {
          error("E_SURFACE", ap, 'acceptableShapes は { "id", "part", "anchor": [dx,dy], "candidates": [...] } で書きます。');
          continue;
        }
        checkUnknownKeys(item, ak, ap, error);
        const anchor: Vec2 =
          Array.isArray(item.anchor) && item.anchor.length === 2 && item.anchor.every((n) => typeof n === "number")
            ? [Math.round(item.anchor[0] as number), Math.round(item.anchor[1] as number)]
            : [0, 0];
        const cands: CompiledAcceptableCandidate[] = [];
        for (let ci = 0; ci < item.candidates.length; ci++) {
          const c = item.candidates[ci];
          const cp = `${ap}.candidates[${ci}]`;
          if (!isObj(c) || !Array.isArray(c.rows) || !c.rows.every((r) => typeof r === "string")) {
            error("E_SURFACE", cp, 'candidates の各要素は { "intent": "...", "rows": ["...", ...] } で書きます。');
            continue;
          }
          checkUnknownKeys(c, candK, cp, error);
          cands.push({
            intent: typeof c.intent === "string" ? c.intent : `cand_${ci}`,
            minLight: typeof c.minLight === "number" ? c.minLight : 0,
            maxLight: typeof c.maxLight === "number" ? c.maxLight : 1,
            rows: c.rows as string[],
          });
        }
        if (cands.length > 0) {
          acceptableShapes.push({
            id: item.id,
            part: item.part,
            anchor,
            ...(item.absolute === true ? { absolute: true } : {}),
            candidates: cands,
          });
        }
      }
    }
  }

  const locks: CompiledSurfaceLock[] = [];
  if (raw.locks !== undefined) {
    if (!Array.isArray(raw.locks)) {
      error("E_SURFACE", "surface.locks", '"surface.locks" は [[x, y], ...] または [{ "part": "...", "at": [dx, dy] }] で書きます。');
    } else {
      const lockKeys = new Set(["part", "at"]);
      for (let i = 0; i < raw.locks.length; i++) {
        const item = raw.locks[i];
        const lp = `surface.locks[${i}]`;
        if (
          Array.isArray(item) &&
          item.length === 2 &&
          typeof item[0] === "number" &&
          typeof item[1] === "number" &&
          Number.isFinite(item[0]) &&
          Number.isFinite(item[1])
        ) {
          locks.push({ x: Math.round(item[0]), y: Math.round(item[1]) });
        } else if (
          isObj(item) &&
          Array.isArray(item.at) &&
          item.at.length === 2 &&
          typeof item.at[0] === "number" &&
          typeof item.at[1] === "number" &&
          Number.isFinite(item.at[0]) &&
          Number.isFinite(item.at[1])
        ) {
          checkUnknownKeys(item, lockKeys, lp, error);
          if (item.part !== undefined && typeof item.part !== "string") {
            error("E_SURFACE", `${lp}.part`, "locks[].part は文字列で書きます。");
            continue;
          }
          locks.push({
            x: Math.round(item.at[0]),
            y: Math.round(item.at[1]),
            ...(typeof item.part === "string" ? { part: item.part } : {}),
          });
        } else {
          error("E_SURFACE", lp, 'locks 要素は [x, y] または { "part": "...", "at": [dx, dy] } で書きます。');
        }
      }
    }
  }

  const restAreas: string[] = [];
  if (raw.restAreas !== undefined) {
    if (Array.isArray(raw.restAreas) && raw.restAreas.every((r) => typeof r === "string")) {
      for (const r of raw.restAreas) restAreas.push(r as string);
    } else {
      error("E_SURFACE", "surface.restAreas", '"surface.restAreas" は部位名の文字列配列で書きます。');
    }
  }
  const restFactor =
    typeof raw.restFactor === "number" && Number.isFinite(raw.restFactor)
      ? Math.max(1, Math.min(4, raw.restFactor))
      : 1.5;

  let temporalEnabled = true;
  let hysteresis = 0.14;
  let loop = defaultLoop;
  const dynamicParts: string[] = [];
  if (raw.temporal !== undefined) {
    if (!isObj(raw.temporal)) {
      error("E_SURFACE", "surface.temporal", '"surface.temporal" はオブジェクトで書きます。');
    } else {
      const tk = new Set(["enabled", "hysteresis", "loop", "dynamicParts"]);
      checkUnknownKeys(raw.temporal, tk, "surface.temporal", error);
      if (raw.temporal.enabled !== undefined) {
        if (typeof raw.temporal.enabled === "boolean") temporalEnabled = raw.temporal.enabled;
        else error("E_SURFACE", "surface.temporal.enabled", "temporal.enabled は boolean で書きます。");
      }
      if (raw.temporal.hysteresis !== undefined) {
        if (typeof raw.temporal.hysteresis === "number" && Number.isFinite(raw.temporal.hysteresis)) {
          hysteresis = Math.max(0, Math.min(0.6, raw.temporal.hysteresis));
        } else {
          error("E_SURFACE", "surface.temporal.hysteresis", "temporal.hysteresis は有限数値で書きます。");
        }
      }
      if (raw.temporal.loop !== undefined) {
        if (typeof raw.temporal.loop === "boolean") loop = raw.temporal.loop;
        else error("E_SURFACE", "surface.temporal.loop", "temporal.loop は boolean で書きます。");
      }
      if (raw.temporal.dynamicParts !== undefined) {
        if (Array.isArray(raw.temporal.dynamicParts) && raw.temporal.dynamicParts.every((dp) => typeof dp === "string")) {
          for (const dp of raw.temporal.dynamicParts) dynamicParts.push(dp as string);
        } else {
          error("E_SURFACE", "surface.temporal.dynamicParts", "temporal.dynamicParts は文字列配列で書きます。");
        }
      }
    }
  }

  return {
    enabled,
    minClusterDefault,
    minClusterByPart,
    contourMode,
    innerLine,
    depthGap,
    light,
    ...(outlineColor ? { outlineColor } : {}),
    features,
    shapeRules,
    acceptableShapes,
    locks,
    restAreas,
    restFactor,
    ...(grammar ? { grammar } : {}),
    temporal: {
      enabled: temporalEnabled,
      hysteresis,
      loop,
      dynamicParts,
    },
  };
}
