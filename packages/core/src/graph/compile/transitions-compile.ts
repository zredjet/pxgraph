// R3: contacts の targetSocket 参照検証およびトップレベル transitions（hubs / rules / carry）の検証・コンパイル。

import { suggest } from "../suggest";
import type {
  CompiledContactDef,
  CompiledTransitionHub,
  CompiledTransitionRule,
  CompiledTransitionsConfig,
  TransitionCarryMode,
} from "../surface-types";
import type {
  CompiledClipDef,
  CompiledPartInstance,
  CompiledSlotDef,
  CompiledSocketDef,
  JsonObject,
  JsonValue,
} from "../types";
import { IDENT_RE, VARIANT_NAME_RE, isObj, type CompileIssueFn } from "./constants";

const TRANSITION_KEYS = new Set(["hubs", "rules"]);
const HUB_KEYS = new Set(["clip", "frame", "node", "params"]);
const RULE_KEYS = new Set(["from", "to", "via", "frames", "logic", "preserve", "carry"]);
const CARRY_MODES = new Set<TransitionCarryMode>(["matchVelocity", "continue"]);

function resolveNodeRef(
  rawId: string,
  nodeIds: ReadonlySet<string>,
  partInstances: ReadonlyMap<string, CompiledPartInstance>,
): string | null {
  const mapped = partInstances.get(rawId)?.outNodeId ?? rawId;
  return nodeIds.has(mapped) ? mapped : null;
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

/** Step 5b: contacts の targetSocket 参照検証＆トップレベル transitions の検証・コンパイル。 */
export function compileTransitionsAndPostCheck(
  rawTransitions: JsonValue | undefined,
  contacts: ReadonlyMap<string, CompiledContactDef>,
  nodeIds: ReadonlySet<string>,
  partInstances: ReadonlyMap<string, CompiledPartInstance>,
  clips: ReadonlyMap<string, CompiledClipDef>,
  slots: readonly CompiledSlotDef[],
  sockets: readonly CompiledSocketDef[],
  error: CompileIssueFn,
): { transitions?: CompiledTransitionsConfig; hubNodes: Set<string> } {
  const hubNodes = new Set<string>();
  const socketNames = new Set(sockets.map((s) => s.name));
  const slotNames = new Set(slots.map((s) => s.name));

  for (const c of contacts.values()) {
    if (c.anchors.targetSocket && !socketNames.has(c.anchors.targetSocket)) {
      const cand = suggest(c.anchors.targetSocket, socketNames);
      error(
        "E_SOCKET",
        `contacts.${c.id}.anchors.targetSocket`,
        `contact "${c.id}" が未定義のソケット "${c.anchors.targetSocket}" を参照しています。`,
        cand ? `"${cand}" の打ち間違いですか？` : undefined,
      );
    }
  }

  if (rawTransitions === undefined) return { hubNodes };
  if (!isObj(rawTransitions)) {
    error("E_TYPE", "transitions", '"transitions" は { "hubs": { ... }, "rules": [ ... ] } で書きます。');
    return { hubNodes };
  }
  checkUnknown(rawTransitions, TRANSITION_KEYS, "transitions", error);

  const hubs = new Map<string, CompiledTransitionHub>();
  if (rawTransitions.hubs !== undefined) {
    if (!isObj(rawTransitions.hubs)) {
      error("E_TYPE", "transitions.hubs", '"transitions.hubs" はオブジェクトで書きます。');
    } else {
      for (const [hName, rawH] of Object.entries(rawTransitions.hubs)) {
        const hPath = `transitions.hubs.${hName}`;
        if (!VARIANT_NAME_RE.test(hName)) {
          error("E_SCHEMA", hPath, `ハブ名 "${hName}" が命名規則に合いません。`);
          continue;
        }
        if (!isObj(rawH)) {
          error("E_TYPE", hPath, `${hPath} はオブジェクトで書きます。`);
          continue;
        }
        checkUnknown(rawH, HUB_KEYS, hPath, error);
        const hasClip = rawH.clip !== undefined;
        const hasNode = rawH.node !== undefined;
        if (!hasClip && !hasNode) {
          error("E_TRANSITION", hPath, `ハブ "${hName}" には clip または node のいずれかが必須です。`);
          continue;
        }
        if (hasClip && hasNode) {
          error("E_TRANSITION", hPath, `ハブ "${hName}" に clip と node の両方を同時指定することはできません。`, "clip 参照または node 参照のどちらか一方のみを指定する。");
          continue;
        }
        let clipName: string | undefined;
        let frameNum: number | undefined;
        if (hasClip) {
          if (typeof rawH.clip !== "string" || !clips.has(rawH.clip)) {
            const cand = typeof rawH.clip === "string" ? suggest(rawH.clip, clips.keys()) : null;
            error("E_CLIP", `${hPath}.clip`, `ハブ "${hName}" が未定義のクリップ "${String(rawH.clip)}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
            continue;
          }
          clipName = rawH.clip;
          const clipFrames = clips.get(clipName)!.frames;
          const fRaw = rawH.frame ?? 0;
          if (typeof fRaw !== "number" || !Number.isInteger(fRaw) || fRaw < 0 || fRaw >= clipFrames) {
            error("E_TRANSITION", `${hPath}.frame`, `frame は 0〜${clipFrames - 1} の整数で書きます。`);
            continue;
          }
          frameNum = fRaw;
        }
        let nodeId: string | undefined;
        if (hasNode) {
          if (typeof rawH.node !== "string") {
            error("E_TYPE", `${hPath}.node`, "node はノード ID 文字列で書きます。");
            continue;
          }
          const resolved = resolveNodeRef(rawH.node, nodeIds, partInstances);
          if (!resolved) {
            const cand = suggest(rawH.node, nodeIds);
            error("E_REF", `${hPath}.node`, `ハブ "${hName}" が存在しないノード "${rawH.node}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
            continue;
          }
          nodeId = resolved;
          hubNodes.add(resolved);
        }
        let params: Map<string, JsonValue> | undefined;
        if (rawH.params !== undefined) {
          if (isObj(rawH.params)) params = new Map(Object.entries(rawH.params));
          else error("E_TYPE", `${hPath}.params`, "params はオブジェクトで書きます。");
        }
        hubs.set(hName, {
          name: hName,
          ...(clipName ? { clip: clipName, frame: frameNum ?? 0 } : {}),
          ...(nodeId ? { node: nodeId } : {}),
          ...(params ? { params } : {}),
        });
      }
    }
  }

  const rules: CompiledTransitionRule[] = [];
  if (rawTransitions.rules !== undefined) {
    if (!Array.isArray(rawTransitions.rules)) {
      error("E_TYPE", "transitions.rules", '"transitions.rules" はルールオブジェクトの配列で書きます。');
    } else {
      for (let ri = 0; ri < rawTransitions.rules.length; ri++) {
        const rawR = rawTransitions.rules[ri];
        const rPath = `transitions.rules[${ri}]`;
        if (!isObj(rawR)) {
          error("E_TYPE", rPath, "各ルールはオブジェクトで書きます。");
          continue;
        }
        checkUnknown(rawR, RULE_KEYS, rPath, error);
        if (typeof rawR.from !== "string" || typeof rawR.to !== "string") {
          error("E_TRANSITION", rPath, 'ルールには "from" と "to"（文字列）が必須です。');
          continue;
        }
        const fromMatch = /^([A-Za-z0-9_-]+|\*)(?:\[(\*|\d+(?:\.\.\d+)?)\])?$/.exec(rawR.from.trim());
        if (!fromMatch) {
          error("E_TRANSITION", `${rPath}.from`, `from "${rawR.from}" の書式が不正です。`, '例: "attack[1..3]" または "run" または "*"');
          continue;
        }
        const fromClip = fromMatch[1]!;
        if (fromClip !== "*" && !clips.has(fromClip)) {
          error("E_CLIP", `${rPath}.from`, `未定義のクリップ "${fromClip}" を参照しています。`);
          continue;
        }
        let fromFrameStart: number | undefined;
        let fromFrameEnd: number | undefined;
        if (fromMatch[2] && fromMatch[2] !== "*") {
          const parts = fromMatch[2].split("..");
          fromFrameStart = parseInt(parts[0]!, 10);
          fromFrameEnd = parts[1] !== undefined ? parseInt(parts[1]!, 10) : fromFrameStart;
          if (fromFrameEnd < fromFrameStart) {
            error("E_TRANSITION", `${rPath}.from`, `フレーム範囲 "${rawR.from}" は 開始 <= 終了 である必要があります。`);
            continue;
          }
          if (fromClip !== "*") {
            const maxF = clips.get(fromClip)!.frames;
            if (fromFrameStart < 0 || fromFrameEnd >= maxF) {
              error(
                "E_TRANSITION",
                `${rPath}.from`,
                `フレーム範囲 "${rawR.from}" がクリップ "${fromClip}" のフレーム数 (${maxF}, 0..${maxF - 1}) を超えています。`,
              );
              continue;
            }
          }
        }

        const toClip = rawR.to.trim();
        if (toClip !== "*" && !clips.has(toClip)) {
          error("E_CLIP", `${rPath}.to`, `未定義のクリップ "${toClip}" を参照しています。`);
          continue;
        }

        const via = typeof rawR.via === "string" && rawR.via.trim() !== "" ? rawR.via.trim() : "direct";
        if (via !== "direct" && via !== "smearOnly" && !hubs.has(via)) {
          const cand = suggest(via, [...hubs.keys(), "smearOnly", "direct"]);
          error("E_TRANSITION", `${rPath}.via`, `未知の中継先 "${via}" です。`, cand ? `"${cand}" の打ち間違いですか？` : "transitions.hubs の名前、または smearOnly / direct を指定する。");
          continue;
        }

        const frames = rawR.frames === undefined ? (via === "direct" ? 0 : 1) : Number(rawR.frames);
        if (!Number.isInteger(frames) || frames < 0 || frames > 6) {
          error("E_TRANSITION", `${rPath}.frames`, "frames は 0〜6 の整数で書きます。");
          continue;
        }

        const logic: "immediate" | "wait" = rawR.logic === "wait" ? "wait" : "immediate";
        if (rawR.logic !== undefined && rawR.logic !== "immediate" && rawR.logic !== "wait") {
          error("E_TRANSITION", `${rPath}.logic`, 'logic は "immediate" または "wait" で書きます。');
        }

        const preserve: string[] = [];
        if (Array.isArray(rawR.preserve)) {
          for (const p of rawR.preserve) {
            if (typeof p === "string" && p.trim() !== "") preserve.push(p.trim());
          }
        }

        const carry = new Map<string, TransitionCarryMode>();
        if (rawR.carry !== undefined) {
          if (!isObj(rawR.carry)) {
            error("E_TYPE", `${rPath}.carry`, 'carry は { "<slot名>": "matchVelocity" | "continue" } で書きます。');
          } else {
            for (const [sName, mode] of Object.entries(rawR.carry)) {
              if (!IDENT_RE.test(sName) && !VARIANT_NAME_RE.test(sName)) {
                error("E_SLOT", `${rPath}.carry.${sName}`, `スロット名 "${sName}" が不正です。`);
                continue;
              }
              if (!slotNames.has(sName)) {
                const cand = suggest(sName, slotNames);
                error(
                  "E_SLOT",
                  `${rPath}.carry.${sName}`,
                  `未定義のスロット "${sName}" を参照しています。`,
                  cand ? `"${cand}" の打ち間違いですか？` : slotNames.size === 0 ? "トップレベルに slots を定義してから carry で参照する。" : undefined,
                );
                continue;
              }
              if (typeof mode !== "string" || !CARRY_MODES.has(mode as TransitionCarryMode)) {
                error("E_TRANSITION", `${rPath}.carry.${sName}`, `未知の引き継ぎモード "${String(mode)}" です。`, "指定可能: matchVelocity, continue");
                continue;
              }
              carry.set(sName, mode as TransitionCarryMode);
            }
          }
        }

        rules.push({
          fromClip,
          ...(fromFrameStart !== undefined ? { fromFrameStart, fromFrameEnd } : {}),
          toClip,
          via,
          frames,
          logic,
          preserve,
          carry,
        });
      }
    }
  }

  return { transitions: { hubs, rules }, hubNodes };
}
