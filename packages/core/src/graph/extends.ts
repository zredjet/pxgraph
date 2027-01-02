// Phase 12: グラフ継承（トップレベル `extends`）の解決と決定的ディープマージ。
// 純粋 TS（Node fs 非依存）。親グラフの読み込みは CompileOptions.loadGraph 経由で行う。

import { parseJson } from "./json";
import type { CompileOptions, JsonArray, JsonObject, JsonValue } from "./types";

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function cloneJson<T extends JsonValue>(v: T): T {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((item) => cloneJson(item)) as unknown as T;
  const out: JsonObject = {};
  for (const [k, val] of Object.entries(v)) {
    out[k] = cloneJson(val);
  }
  return out as T;
}

/** 辞書セクション（キー単位マージ、`null` で親キー削除）。 */
const DICT_SECTIONS = new Set([
  "palette",
  "vars",
  "contacts",
  "slots",
  "sockets",
  "hitboxes",
  "variants",
  "parts",
  "groups",
]);

/** 2 階層マージする辞書セクション（オブジェクト同士はフィールド単位マージ）。 */
const NESTED_DICT_SECTIONS = new Set(["rig", "drawings", "clips", "variants", "slots", "sockets", "hitboxes", "locales"]);

/**
 * `params` エントリの賢い継承マージ。
 * 親が `{ type: "color", value: "#aaa", label: "鎧" }` のとき、
 * 子が `"#4466bb"`（省略形）または `{ "value": "#4466bb" }` と書けば
 * `type` / `min` / `max` / `label` を自動継承する。
 */
function mergeParamEntry(parentVal: JsonValue | undefined, childVal: JsonValue): JsonValue {
  if (isObj(parentVal)) {
    if (isObj(childVal)) {
      const merged: JsonObject = { ...cloneJson(parentVal) };
      for (const [k, v] of Object.entries(childVal)) {
        if (v === null) delete merged[k];
        else merged[k] = cloneJson(v);
      }
      return merged;
    }
    // 親が長形式オブジェクトで子が短縮リテラル（値だけ上書き）
    const merged: JsonObject = { ...cloneJson(parentVal), value: cloneJson(childVal) };
    return merged;
  }
  return cloneJson(childVal);
}

/**
 * `nodes` エントリの賢い継承マージ。
 * 親と同じノード ID に対して子が `type` 省略または同じ `type` を指定した場合は
 * フィールド単位の部分上書き（`null` で個別パラメータ削除）。
 * 異なる `type` を指定した場合はノード定義を丸ごと置換する。
 */
function mergeNodeEntry(parentVal: JsonValue | undefined, childVal: JsonValue): JsonValue {
  if (isObj(parentVal) && isObj(childVal)) {
    const pType = typeof parentVal.type === "string" ? parentVal.type : undefined;
    const cType = typeof childVal.type === "string" ? childVal.type : undefined;
    if (cType === undefined || cType === pType) {
      const merged: JsonObject = { ...cloneJson(parentVal) };
      for (const [k, v] of Object.entries(childVal)) {
        if (v === null) delete merged[k];
        else merged[k] = cloneJson(v);
      }
      return merged;
    }
  }
  return cloneJson(childVal);
}

/**
 * 親グラフオブジェクトと子グラフオブジェクトを規則に従って決定的にマージする。
 */
export function mergeGraphObjects(parent: JsonObject, child: JsonObject): JsonObject {
  const out: JsonObject = cloneJson(parent);

  for (const [key, childVal] of Object.entries(child)) {
    if (key === "extends") continue;
    if (childVal === null) {
      delete out[key];
      continue;
    }

    if (key === "canvas") {
      if (isObj(out.canvas) && isObj(childVal)) {
        const mergedCanvas: JsonObject = { ...out.canvas };
        for (const [ck, cv] of Object.entries(childVal)) {
          if (cv === null) delete mergedCanvas[ck];
          else mergedCanvas[ck] = cloneJson(cv);
        }
        // 子が frames を変更して frameDurations を未指定のとき、長さ不整合の親 frameDurations を自動除去
        if (
          childVal.frames !== undefined &&
          childVal.frameDurations === undefined &&
          Array.isArray(mergedCanvas.frameDurations) &&
          typeof mergedCanvas.frames === "number" &&
          mergedCanvas.frameDurations.length !== mergedCanvas.frames
        ) {
          delete mergedCanvas.frameDurations;
        }
        // 子が allowEdges を明示上書きし allowBottomEdge を未指定のとき、親の allowBottomEdge を引き継がない
        if (childVal.allowEdges !== undefined && childVal.allowBottomEdge === undefined) {
          delete mergedCanvas.allowBottomEdge;
        }
        out.canvas = mergedCanvas;
      } else {
        out.canvas = cloneJson(childVal);
      }
      continue;
    }

    if (key === "params") {
      if (isObj(out.params) && isObj(childVal)) {
        const mergedParams: JsonObject = { ...out.params };
        for (const [pk, pv] of Object.entries(childVal)) {
          if (pv === null) {
            delete mergedParams[pk];
          } else {
            mergedParams[pk] = mergeParamEntry(mergedParams[pk], pv);
          }
        }
        out.params = mergedParams;
      } else {
        out.params = cloneJson(childVal);
      }
      continue;
    }

    if (key === "nodes") {
      if (isObj(out.nodes) && isObj(childVal)) {
        const mergedNodes: JsonObject = { ...out.nodes };
        for (const [nk, nv] of Object.entries(childVal)) {
          if (nv === null) {
            delete mergedNodes[nk];
          } else {
            mergedNodes[nk] = mergeNodeEntry(mergedNodes[nk], nv);
          }
        }
        out.nodes = mergedNodes;
      } else {
        out.nodes = cloneJson(childVal);
      }
      continue;
    }

    if (DICT_SECTIONS.has(key) || NESTED_DICT_SECTIONS.has(key)) {
      if (isObj(out[key]) && isObj(childVal)) {
        const mergedDict: JsonObject = { ...(out[key] as JsonObject) };
        const deepNested = NESTED_DICT_SECTIONS.has(key);
        for (const [dk, dv] of Object.entries(childVal)) {
          if (dv === null) {
            delete mergedDict[dk];
          } else if (deepNested && isObj(mergedDict[dk]) && isObj(dv)) {
            const sub: JsonObject = { ...(mergedDict[dk] as JsonObject) };
            for (const [sk, sv] of Object.entries(dv)) {
              if (sv === null) delete sub[sk];
              else if (sk === "params" && isObj(sub.params) && isObj(sv)) {
                const cp: JsonObject = { ...sub.params };
                for (const [pk, pv] of Object.entries(sv)) {
                  if (pv === null) delete cp[pk];
                  else cp[pk] = cloneJson(pv);
                }
                sub.params = cp;
              } else {
                sub[sk] = cloneJson(sv);
              }
            }
            // 子が clips.<name>.frames を変更して frameDurations を未指定なら、長さ不整合の親 frameDurations を除去
            if (
              key === "clips" &&
              dv.frames !== undefined &&
              dv.frameDurations === undefined &&
              Array.isArray(sub.frameDurations) &&
              typeof sub.frames === "number" &&
              sub.frameDurations.length !== sub.frames
            ) {
              delete sub.frameDurations;
            }
            // 子が clips.<name>.frames を変更して poses を未指定なら、長さ不整合の親 poses を除去
            if (key === "clips" && dv.frames !== undefined && dv.poses === undefined && Array.isArray(sub.poses)) {
              const sum = sub.poses.reduce(
                (acc: number, p) => acc + (isObj(p) && typeof p.frames === "number" ? Math.round(p.frames) : 0),
                0,
              );
              if (typeof sub.frames === "number" && sum !== sub.frames) {
                delete sub.poses;
              }
            }
            mergedDict[dk] = sub;
          } else {
            mergedDict[dk] = cloneJson(dv);
          }
        }
        out[key] = mergedDict;
      } else {
        out[key] = cloneJson(childVal);
      }
      continue;
    }

    if (key === "surface") {
      if (isObj(out.surface) && isObj(childVal)) {
        const mergedSurface: JsonObject = { ...out.surface };
        for (const [sk, sv] of Object.entries(childVal)) {
          if (sv === null) delete mergedSurface[sk];
          else if ((sk === "minCluster" || sk === "contour" || sk === "temporal" || sk === "grammar") && isObj(mergedSurface[sk]) && isObj(sv)) {
            const sub: JsonObject = { ...(mergedSurface[sk] as JsonObject) };
            for (const [k2, v2] of Object.entries(sv)) {
              if (v2 === null) {
                delete sub[k2];
              } else if (sk === "grammar" && k2 === "materials" && isObj(sub.materials) && isObj(v2)) {
                const mats: JsonObject = { ...(sub.materials as JsonObject) };
                for (const [mk, mv] of Object.entries(v2)) {
                  if (mv === null) delete mats[mk];
                  else if (isObj(mats[mk]) && isObj(mv)) {
                    const matObj: JsonObject = { ...(mats[mk] as JsonObject) };
                    for (const [fk, fv] of Object.entries(mv)) {
                      if (fv === null) delete matObj[fk];
                      else matObj[fk] = cloneJson(fv);
                    }
                    mats[mk] = matObj;
                  } else {
                    mats[mk] = cloneJson(mv);
                  }
                }
                sub.materials = mats;
              } else {
                sub[k2] = cloneJson(v2);
              }
            }
            mergedSurface[sk] = sub;
          } else {
            mergedSurface[sk] = cloneJson(sv);
          }
        }
        out.surface = mergedSurface;
      } else {
        out.surface = cloneJson(childVal);
      }
      continue;
    }

    if (key === "transitions") {
      if (isObj(out.transitions) && isObj(childVal)) {
        const mergedTr: JsonObject = { ...out.transitions };
        for (const [tk, tv] of Object.entries(childVal)) {
          if (tv === null) delete mergedTr[tk];
          else if (tk === "hubs" && isObj(mergedTr.hubs) && isObj(tv)) {
            const hubs: JsonObject = { ...(mergedTr.hubs as JsonObject) };
            for (const [hk, hv] of Object.entries(tv)) {
              if (hv === null) delete hubs[hk];
              else hubs[hk] = cloneJson(hv);
            }
            mergedTr.hubs = hubs;
          } else {
            mergedTr[tk] = cloneJson(tv);
          }
        }
        out.transitions = mergedTr;
      } else {
        out.transitions = cloneJson(childVal);
      }
      continue;
    }

    if (key === "redlines") {
      if (isObj(out.redlines) && isObj(childVal)) {
        const mergedRed: JsonObject = { ...out.redlines };
        for (const [rk, rv] of Object.entries(childVal)) {
          if (rk === "corrections") continue;
          if (rv === null) delete mergedRed[rk];
          else mergedRed[rk] = cloneJson(rv);
        }
        if (Array.isArray(out.redlines.corrections) && Array.isArray(childVal.corrections)) {
          // 親子間のみ id 単位上書きし、同一配列内の重複 id・不正要素は検証器へそのまま渡す
          const childIds = new Set<string>();
          for (const item of childVal.corrections) {
            if (isObj(item) && typeof item.id === "string") childIds.add(item.id);
          }
          const combined: JsonValue[] = [];
          for (const item of out.redlines.corrections) {
            if (isObj(item) && typeof item.id === "string" && childIds.has(item.id)) continue;
            combined.push(cloneJson(item));
          }
          for (const item of childVal.corrections) combined.push(cloneJson(item));
          mergedRed.corrections = combined;
        } else if (childVal.corrections !== undefined) {
          if (childVal.corrections === null) delete mergedRed.corrections;
          else mergedRed.corrections = cloneJson(childVal.corrections);
        }
        out.redlines = mergedRed;
      } else {
        out.redlines = cloneJson(childVal);
      }
      continue;
    }

    if (key === "harmony") {
      if (isObj(out.harmony) && isObj(childVal)) {
        const mergedH: JsonObject = { ...out.harmony };
        for (const [hk, hv] of Object.entries(childVal)) {
          if (hk === "presets") continue;
          if (hv === null) delete mergedH[hk];
          else mergedH[hk] = cloneJson(hv);
        }
        if (isObj(out.harmony.presets) && isObj(childVal.presets)) {
          const presets: JsonObject = { ...(out.harmony.presets as JsonObject) };
          for (const [pk, pv] of Object.entries(childVal.presets)) {
            if (pv === null) delete presets[pk];
            else presets[pk] = cloneJson(pv);
          }
          mergedH.presets = presets;
        } else if (childVal.presets !== undefined) {
          mergedH.presets = cloneJson(childVal.presets);
        }
        out.harmony = mergedH;
      } else {
        out.harmony = cloneJson(childVal);
      }
      continue;
    }

    if (key === "lintIgnore") {
      if (Array.isArray(out.lintIgnore) && Array.isArray(childVal)) {
        const merged = [...out.lintIgnore];
        for (const item of childVal) {
          if (!merged.some((existing) => existing === item)) {
            merged.push(cloneJson(item));
          }
        }
        out.lintIgnore = merged;
      } else {
        out.lintIgnore = cloneJson(childVal);
      }
      continue;
    }

    // スカラー・parallax・motion・layout 等は子で上書き
    out[key] = cloneJson(childVal);
  }

  // マージ後、null が残っている辞書エントリを念のため除去（親なしで子が null を書いた場合）
  for (const sec of ["params", "palette", "vars", "rig", "drawings", "contacts", "slots", "sockets", "hitboxes", "variants", "clips", "parts", "groups", "nodes"]) {
    const v = out[sec];
    if (isObj(v)) {
      for (const [k, entry] of Object.entries(v)) {
        if (entry === null) delete v[k];
      }
    }
  }

  return out;
}

export interface ResolveExtendsResult {
  merged: JsonObject;
  extendsChain: string[];
}

type ErrorReporter = (code: string, path: string, message: string, hint?: string) => void;

/**
 * トップレベル `extends`（文字列または文字列配列）を再帰的に解決し、
 * 継承元のチェーンと統合済みグラフ JSON オブジェクトを返す。
 */
export function resolveExtends(
  rootObj: JsonObject,
  options: CompileOptions | undefined,
  error: ErrorReporter,
): ResolveExtendsResult {
  const extendsChain: string[] = [];
  const visited = new Set<string>();
  if (options?.basePath) {
    visited.add(options.basePath);
  }

  function resolveRecursive(
    current: JsonObject,
    fromPath: string | undefined,
    depth: number,
  ): JsonObject {
    const rawExt = current.extends;
    if (rawExt === undefined) return current;

    if (depth > 16) {
      error(
        "E_EXTENDS_CYCLE",
        "extends",
        "extends の継承階層が深すぎます（上限 16 階層）。循環参照がないか確認してください。",
        "親グラフの extends チェーンを見直す。",
      );
      return current;
    }

    let targets: string[] = [];
    if (typeof rawExt === "string" && rawExt.trim() !== "") {
      targets = [rawExt.trim()];
    } else if (Array.isArray(rawExt) && rawExt.length > 0 && rawExt.every((x) => typeof x === "string" && x.trim() !== "")) {
      targets = (rawExt as JsonArray).map((x) => (x as string).trim());
    } else {
      error(
        "E_EXTENDS",
        "extends",
        '"extends" は親グラフファイルへの相対パス文字列、またはパス文字列の配列で書きます。',
        '例: "extends": "./hero-base.px.json"',
      );
      return current;
    }

    if (!options?.loadGraph) {
      error(
        "E_EXTENDS_LOAD",
        "extends",
        `親グラフ "${targets[0]}" を読み込むローダーが設定されていません。`,
        "CLI 経由で実行するか、CompileOptions.loadGraph を渡す。",
      );
      return current;
    }

    let baseAcc: JsonObject | undefined;
    for (let i = 0; i < targets.length; i++) {
      const rel = targets[i]!;
      const loaded = options.loadGraph(rel, fromPath);
      if ("error" in loaded) {
        error(
          "E_EXTENDS_LOAD",
          targets.length > 1 ? `extends[${i}]` : "extends",
          `親グラフ "${rel}" を読み込めません: ${loaded.error}`,
          "extends に指定した相対パスが正しいか確認する。",
        );
        continue;
      }
      const key = loaded.resolvedPath;
      if (visited.has(key)) {
        error(
          "E_EXTENDS_CYCLE",
          targets.length > 1 ? `extends[${i}]` : "extends",
          `循環継承を検出しました（"${rel}" -> ${key}）。`,
          "親グラフが自分自身や子グラフを extends していないか確認する。",
        );
        continue;
      }

      const parsed = parseJson(loaded.text);
      if (parsed.issues.length > 0 || !isObj(parsed.value)) {
        error(
          "E_EXTENDS_LOAD",
          targets.length > 1 ? `extends[${i}]` : "extends",
          `親グラフ "${rel}" の JSON 構文に誤りがあります（${parsed.issues[0]?.message ?? "ルートはオブジェクトである必要があります"}）。`,
          `まず親グラフ "${rel}" を pxgraph validate で検証する。`,
        );
        continue;
      }

      visited.add(key);
      const resolvedParent = resolveRecursive(parsed.value, key, depth + 1);
      visited.delete(key);

      extendsChain.push(rel);
      baseAcc = baseAcc ? mergeGraphObjects(baseAcc, resolvedParent) : resolvedParent;
    }

    if (!baseAcc) return current;
    return mergeGraphObjects(baseAcc, current);
  }

  const merged = resolveRecursive(rootObj, options?.basePath, 0);
  // 解決後は extends を除いたクリーンなオブジェクトを返す
  if ("extends" in merged) {
    const cleaned: JsonObject = { ...merged };
    delete cleaned.extends;
    return { merged: cleaned, extendsChain };
  }
  return { merged, extendsChain };
}
