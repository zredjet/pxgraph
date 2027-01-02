// R3: アクション作画リグ（drawings / contacts / clips.poses / transitions）の検証・コンパイル。
// parts 展開後・トポロジカルソート前に呼び出し、partInstances ID 解決と依存エッジ注入を行う。

import { suggest } from "../suggest";
import type {
  ClipPoseImpactMode,
  CompiledClipPose,
  CompiledContactDef,
  CompiledDrawingVariant,
} from "../surface-types";
import type {
  CompiledClipDef,
  CompiledNode,
  CompiledPartInstance,
  CompiledRigBone,
  JsonObject,
  JsonValue,
  Vec2,
} from "../types";
import { VARIANT_NAME_RE, isObj, type CompileIssueFn } from "./constants";

const DRAWING_OBJ_KEYS = new Set(["node", "pivot", "basePivot"]);
const CONTACT_KEYS = new Set(["composite", "members", "node", "zAnchor", "replaceMode", "anchors", "maxDrift"]);
const CONTACT_ANCHOR_KEYS = new Set(["primary", "secondary", "targetBone", "targetSocket"]);
const POSE_KEYS = new Set(["id", "frames", "use", "contacts", "cadence", "impact", "spacing"]);
const IMPACT_MODES = new Set<ClipPoseImpactMode>(["none", "invert", "bw", "flash"]);

export interface CompiledActionRigPreSort {
  drawings: Map<string, Map<string, CompiledDrawingVariant>>;
  contacts: Map<string, CompiledContactDef>;
  /** composite.layers ノード ID -> 差し替え・接触作画で参照する追加依存ノード ID 列 */
  extraDeps: Map<string, string[]>;
  /** drawings / contacts から参照される全ノード ID（到達性保護用） */
  referencedNodes: Set<string>;
}

function resolveNodeRef(
  rawId: string,
  nodeIds: ReadonlySet<string>,
  partInstances: ReadonlyMap<string, CompiledPartInstance>,
): string | null {
  const mapped = partInstances.get(rawId)?.outNodeId ?? rawId;
  return nodeIds.has(mapped) ? mapped : null;
}

function parseOptVec2(raw: JsonValue | undefined, path: string, error: CompileIssueFn): Vec2 | undefined {
  if (raw === undefined) return undefined;
  if (
    Array.isArray(raw) &&
    raw.length === 2 &&
    typeof raw[0] === "number" &&
    Number.isFinite(raw[0]) &&
    typeof raw[1] === "number" &&
    Number.isFinite(raw[1])
  ) {
    return [raw[0], raw[1]];
  }
  error("E_TYPE", path, `${path} は数値 2 個の配列 [x, y] で書きます。`);
  return undefined;
}

function checkUnknown(obj: JsonObject, allowed: ReadonlySet<string>, path: string, error: CompileIssueFn): void {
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

/**
 * Step 4b: parts 展開・ノードコンパイル直後、トポロジカルソート直前に呼び出す。
 * drawings / contacts / clips.poses を解決し、composite.layers への依存エッジを返す。
 */
export function compileActionRigPreSort(
  rootVal: JsonObject,
  nodeIds: ReadonlySet<string>,
  partInstances: ReadonlyMap<string, CompiledPartInstance>,
  compiledNodes: ReadonlyMap<string, CompiledNode>,
  rig: ReadonlyMap<string, CompiledRigBone>,
  clips: Map<string, CompiledClipDef>,
  error: CompileIssueFn,
): CompiledActionRigPreSort {
  const drawings = new Map<string, Map<string, CompiledDrawingVariant>>();
  const contacts = new Map<string, CompiledContactDef>();
  const extraDeps = new Map<string, string[]>();
  const referencedNodes = new Set<string>();

  // 1. drawings
  if (rootVal.drawings !== undefined) {
    if (!isObj(rootVal.drawings)) {
      error("E_TYPE", "drawings", '"drawings" は { "<部位名>": { "<バリアント名>": "<ノードID>" | { "node": "..." } } } で書きます。');
    } else {
      for (const [partName, rawVariants] of Object.entries(rootVal.drawings)) {
        const pPath = `drawings.${partName}`;
        if (!VARIANT_NAME_RE.test(partName)) {
          error("E_SCHEMA", pPath, `部位名 "${partName}" が命名規則に合いません。`);
          continue;
        }
        if (!isObj(rawVariants)) {
          error("E_TYPE", pPath, `${pPath} はバリアント辞書オブジェクトで書きます。`);
          continue;
        }
        const vMap = new Map<string, CompiledDrawingVariant>();
        for (const [vName, rawV] of Object.entries(rawVariants)) {
          const vPath = `${pPath}.${vName}`;
          if (!VARIANT_NAME_RE.test(vName)) {
            error("E_SCHEMA", vPath, `バリアント名 "${vName}" が命名規則に合いません。`);
            continue;
          }
          if (typeof rawV === "string") {
            const resolved = resolveNodeRef(rawV, nodeIds, partInstances);
            if (!resolved) {
              const cand = suggest(rawV, nodeIds);
              error("E_REF", vPath, `drawings.${partName}.${vName} が存在しないノード "${rawV}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
              continue;
            }
            vMap.set(vName, { name: vName, node: resolved });
            referencedNodes.add(resolved);
          } else if (isObj(rawV)) {
            checkUnknown(rawV, DRAWING_OBJ_KEYS, vPath, error);
            if (typeof rawV.node !== "string") {
              error("E_REF", `${vPath}.node`, `${vPath} に必須キー "node" がありません。`);
              continue;
            }
            const resolved = resolveNodeRef(rawV.node, nodeIds, partInstances);
            if (!resolved) {
              const cand = suggest(rawV.node, nodeIds);
              error("E_REF", `${vPath}.node`, `drawings.${partName}.${vName} が存在しないノード "${rawV.node}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
              continue;
            }
            const pivot = parseOptVec2(rawV.pivot, `${vPath}.pivot`, error);
            const basePivot = parseOptVec2(rawV.basePivot, `${vPath}.basePivot`, error);
            vMap.set(vName, {
              name: vName,
              node: resolved,
              ...(pivot ? { pivot } : {}),
              ...(basePivot ? { basePivot } : {}),
            });
            referencedNodes.add(resolved);
          } else {
            error("E_TYPE", vPath, `${vPath} はノード ID 文字列または { "node": "..." } で書きます。`);
          }
        }
        drawings.set(partName, vMap);
      }
    }
  }

  // 2. contacts
  if (rootVal.contacts !== undefined) {
    if (!isObj(rootVal.contacts)) {
      error("E_TYPE", "contacts", '"contacts" はオブジェクトで書きます。');
    } else {
      for (const [cId, rawC] of Object.entries(rootVal.contacts)) {
        const cPath = `contacts.${cId}`;
        if (!VARIANT_NAME_RE.test(cId)) {
          error("E_SCHEMA", cPath, `接触作画 ID "${cId}" が命名規則に合いません。`);
          continue;
        }
        if (!isObj(rawC)) {
          error("E_TYPE", cPath, `${cPath} はオブジェクトで書きます。`);
          continue;
        }
        checkUnknown(rawC, CONTACT_KEYS, cPath, error);

        let compositeId: string | undefined;
        if (rawC.composite !== undefined) {
          if (typeof rawC.composite !== "string") {
            error("E_TYPE", `${cPath}.composite`, "composite はノード ID 文字列で書きます。");
          } else {
            const resolved = resolveNodeRef(rawC.composite, nodeIds, partInstances);
            if (!resolved) {
              error("E_REF", `${cPath}.composite`, `存在しないノード "${rawC.composite}" を参照しています。`);
            } else if (compiledNodes.get(resolved)?.type !== "composite.layers") {
              error("E_TYPE", `${cPath}.composite`, `contact.composite "${rawC.composite}" は composite.layers ノードである必要があります。`);
            } else {
              compositeId = resolved;
              referencedNodes.add(resolved);
            }
          }
        }

        const members: string[] = [];
        if (!Array.isArray(rawC.members) || rawC.members.length === 0 || !rawC.members.every((m) => typeof m === "string" && m.trim() !== "")) {
          error("E_TYPE", `${cPath}.members`, `${cPath}.members は 1 件以上の部位名（文字列）配列で書きます。`);
          continue;
        } else {
          for (const m of rawC.members) {
            const rawM = m as string;
            // part.* インスタンス ID がそのまま書かれた場合は展開後出力ノード ID と一致するよう正規化
            const instOut = partInstances.get(rawM)?.outNodeId;
            members.push(instOut ?? rawM);
          }
        }

        if (typeof rawC.node !== "string") {
          error("E_REF", `${cPath}.node`, `${cPath} に必須キー "node" がありません。`);
          continue;
        }
        const resolvedNode = resolveNodeRef(rawC.node, nodeIds, partInstances);
        if (!resolvedNode) {
          const cand = suggest(rawC.node, nodeIds);
          error("E_REF", `${cPath}.node`, `contacts.${cId} が存在しないノード "${rawC.node}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
          continue;
        }
        referencedNodes.add(resolvedNode);

        let zAnchor: string | undefined;
        if (rawC.zAnchor !== undefined) {
          const rawZa = typeof rawC.zAnchor === "string" ? rawC.zAnchor : "";
          const normZa = partInstances.get(rawZa)?.outNodeId ?? rawZa;
          if (typeof rawC.zAnchor !== "string" || !members.includes(normZa)) {
            error("E_REF", `${cPath}.zAnchor`, `zAnchor "${String(rawC.zAnchor)}" は members に含まれる必要があります。`);
          } else {
            zAnchor = normZa;
          }
        }

        const replaceMode: "override" | "mask" = rawC.replaceMode === "mask" ? "mask" : "override";
        if (rawC.replaceMode !== undefined && rawC.replaceMode !== "override" && rawC.replaceMode !== "mask") {
          error("E_TYPE", `${cPath}.replaceMode`, 'replaceMode は "override" または "mask" で書きます。');
        }

        let primary: Vec2 = [0, 0];
        let secondary: Vec2 | undefined;
        let targetBone: string | undefined;
        let targetSocket: string | undefined;
        if (rawC.anchors !== undefined) {
          if (!isObj(rawC.anchors)) {
            error("E_TYPE", `${cPath}.anchors`, "anchors はオブジェクトで書きます。");
          } else {
            checkUnknown(rawC.anchors, CONTACT_ANCHOR_KEYS, `${cPath}.anchors`, error);
            if (rawC.anchors.primary !== undefined) {
              const pv = parseOptVec2(rawC.anchors.primary, `${cPath}.anchors.primary`, error);
              if (pv) primary = pv;
            }
            secondary = parseOptVec2(rawC.anchors.secondary, `${cPath}.anchors.secondary`, error);
            if (rawC.anchors.targetBone !== undefined) {
              if (typeof rawC.anchors.targetBone !== "string" || !rig.has(rawC.anchors.targetBone)) {
                error("E_RIG", `${cPath}.anchors.targetBone`, `未定義のボーン "${String(rawC.anchors.targetBone)}" を参照しています。`);
              } else {
                targetBone = rawC.anchors.targetBone;
              }
            }
            if (rawC.anchors.targetSocket !== undefined) {
              if (typeof rawC.anchors.targetSocket !== "string" || rawC.anchors.targetSocket.trim() === "") {
                error("E_TYPE", `${cPath}.anchors.targetSocket`, "targetSocket はソケット名文字列で書きます。");
              } else {
                targetSocket = rawC.anchors.targetSocket;
              }
            }
          }
        }

        let maxDrift = 1.5;
        if (rawC.maxDrift !== undefined) {
          if (typeof rawC.maxDrift !== "number" || !Number.isFinite(rawC.maxDrift) || rawC.maxDrift < 0) {
            error("E_TYPE", `${cPath}.maxDrift`, "maxDrift は 0 以上の数値で書きます。");
          } else {
            maxDrift = rawC.maxDrift;
          }
        }

        contacts.set(cId, {
          id: cId,
          ...(compositeId ? { composite: compositeId } : {}),
          members,
          node: resolvedNode,
          ...(zAnchor ? { zAnchor } : {}),
          replaceMode,
          anchors: {
            primary,
            ...(secondary ? { secondary } : {}),
            ...(targetBone ? { targetBone } : {}),
            ...(targetSocket ? { targetSocket } : {}),
          },
          maxDrift,
        });
      }
    }
  }

  // 3. clips.*.poses
  if (isObj(rootVal.clips)) {
    for (const [cName, rawC] of Object.entries(rootVal.clips)) {
      const clipDef = clips.get(cName);
      if (!clipDef || !isObj(rawC) || rawC.poses === undefined) continue;
      const posesPath = `clips.${cName}.poses`;
      if (!Array.isArray(rawC.poses)) {
        error("E_CLIP", posesPath, `${posesPath} はポーズ定義の配列で書きます。`);
        continue;
      }
      const compiledPoses: CompiledClipPose[] = [];
      let cursor = 0;
      for (let pi = 0; pi < rawC.poses.length; pi++) {
        const rawP = rawC.poses[pi];
        const pPath = `${posesPath}[${pi}]`;
        if (!isObj(rawP)) {
          error("E_CLIP", pPath, "各ポーズはオブジェクトで書きます。");
          continue;
        }
        checkUnknown(rawP, POSE_KEYS, pPath, error);
        const id = typeof rawP.id === "string" && rawP.id.trim() !== "" ? rawP.id.trim() : `pose_${pi}`;
        const frames = rawP.frames;
        if (typeof frames !== "number" || !Number.isInteger(frames) || frames < 1) {
          error("E_POSE_FRAMES", `${pPath}.frames`, "poses[].frames は 1 以上の整数で書きます。");
          continue;
        }

        const use = new Map<string, string>();
        if (rawP.use !== undefined) {
          if (!isObj(rawP.use)) {
            error("E_TYPE", `${pPath}.use`, "use は { <部位名>: <バリアント名> } で書きます。");
          } else {
            for (const [partName, vName] of Object.entries(rawP.use)) {
              if (typeof vName !== "string") {
                error("E_TYPE", `${pPath}.use.${partName}`, "バリアント名は文字列で書きます。");
                continue;
              }
              const partMap = drawings.get(partName);
              if (!partMap) {
                error("E_DRAWING_REF", `${pPath}.use.${partName}`, `drawings に部位 "${partName}" が定義されていません。`);
                continue;
              }
              if (!partMap.has(vName)) {
                const cand = suggest(vName, partMap.keys());
                error("E_DRAWING_REF", `${pPath}.use.${partName}`, `drawings.${partName} にバリアント "${vName}" がありません。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
                continue;
              }
              use.set(partName, vName);
            }
          }
        }

        const activeContacts: string[] = [];
        const claimedMembers = new Map<string, string>();
        if (rawP.contacts !== undefined) {
          if (!Array.isArray(rawP.contacts) || !rawP.contacts.every((x) => typeof x === "string")) {
            error("E_TYPE", `${pPath}.contacts`, "poses[].contacts は contact ID の配列で書きます。");
          } else {
            for (const cid of rawP.contacts as string[]) {
              const cDef = contacts.get(cid);
              if (!cDef) {
                const cand = suggest(cid, contacts.keys());
                error("E_CONTACT_REF", `${pPath}.contacts`, `未定義の contact "${cid}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
                continue;
              }
              let conflict = false;
              for (const m of cDef.members) {
                const owner = claimedMembers.get(m);
                if (owner && owner !== cid) {
                  error("E_CONTACT_CONFLICT", `${pPath}.contacts`, `contact "${cid}" と "${owner}" が同じ部位 "${m}" を同時置換しています。`);
                  conflict = true;
                } else {
                  claimedMembers.set(m, cid);
                }
              }
              if (!conflict && !activeContacts.includes(cid)) activeContacts.push(cid);
            }
          }
        }

        const cadence = new Map<string, number>();
        if (rawP.cadence !== undefined) {
          if (!isObj(rawP.cadence)) {
            error("E_TYPE", `${pPath}.cadence`, "cadence は { <部位名>: 1|2|3 } で書きます。");
          } else {
            for (const [partName, step] of Object.entries(rawP.cadence)) {
              if (typeof step !== "number" || !Number.isInteger(step) || step < 1 || step > 16) {
                error("E_TYPE", `${pPath}.cadence.${partName}`, "cadence のコマ周期は 1〜16 の整数で書きます。");
              } else {
                cadence.set(partName, step);
              }
            }
          }
        }

        let impact: ClipPoseImpactMode = "none";
        if (rawP.impact !== undefined) {
          if (typeof rawP.impact === "string" && IMPACT_MODES.has(rawP.impact as ClipPoseImpactMode)) {
            impact = rawP.impact as ClipPoseImpactMode;
          } else {
            error("E_TYPE", `${pPath}.impact`, `未知の impact "${String(rawP.impact)}" です。`, "指定可能: none, invert, bw, flash");
          }
        }

        let spacing: number[] | undefined;
        if (rawP.spacing !== undefined) {
          if (Array.isArray(rawP.spacing) && rawP.spacing.every((n) => typeof n === "number" && Number.isFinite(n))) {
            spacing = rawP.spacing as number[];
          } else {
            error("E_TYPE", `${pPath}.spacing`, "spacing は数値配列で書きます。");
          }
        }

        compiledPoses.push({
          id,
          startFrame: cursor,
          frames,
          use,
          contacts: activeContacts,
          cadence,
          impact,
          ...(spacing ? { spacing } : {}),
        });
        cursor += frames;
      }

      if (compiledPoses.length > 0 && cursor !== clipDef.frames) {
        error(
          "E_POSE_FRAMES",
          posesPath,
          `クリップ "${cName}" の poses 合計フレーム数 (${cursor}) が clips.${cName}.frames (${clipDef.frames}) と一致しません。`,
          `poses[].frames の合計が ${clipDef.frames} になるように揃える。`,
        );
      } else if (compiledPoses.length > 0) {
        clips.set(cName, { ...clipDef, poses: compiledPoses });
      }
    }
  }

  // 4. トポロジカル依存エッジの注入（part.* 逆引き対応＆composite 未指定時は最初に一致する 1 つへ確定）
  const outNodeToPartInst = new Map<string, string>();
  for (const [instId, inst] of partInstances) outNodeToPartInst.set(inst.outNodeId, instId);

  const compositeLayerInfo = new Map<string, Set<string>>();
  for (const [nodeId, node] of compiledNodes) {
    if (!node.layers || node.layers.length === 0) continue;
    const names = new Set<string>();
    for (const l of node.layers) {
      names.add(l.part ?? l.in);
      names.add(l.in);
      const instId = outNodeToPartInst.get(l.in);
      if (instId) names.add(instId);
    }
    compositeLayerInfo.set(nodeId, names);
  }

  // composite 省略時の既定先を「最初に members を含む composite.layers 1 つ」に固定（多重適用・誤循環防止）
  for (const [cid, c] of contacts) {
    if (c.composite) continue;
    for (const [nodeId, names] of compositeLayerInfo) {
      if (c.members.some((m) => names.has(m))) {
        contacts.set(cid, { ...c, composite: nodeId });
        break;
      }
    }
  }

  for (const [nodeId, node] of compiledNodes) {
    if (!node.layers || node.layers.length === 0) continue;
    const deps = new Set<string>();
    const names = compositeLayerInfo.get(nodeId)!;
    for (const l of node.layers) {
      const candidates = [l.part ?? l.in, l.in, outNodeToPartInst.get(l.in)].filter((s): s is string => Boolean(s));
      for (const k of candidates) {
        const variants = drawings.get(k);
        if (variants) {
          for (const v of variants.values()) deps.add(v.node);
        }
      }
    }
    for (const c of contacts.values()) {
      if (c.composite !== nodeId) continue;
      if (c.members.some((m) => names.has(m))) {
        deps.add(c.node);
      }
    }
    if (deps.size > 0) {
      extraDeps.set(nodeId, [...deps]);
    }
  }

  return { drawings, contacts, extraDeps, referencedNodes };
}
