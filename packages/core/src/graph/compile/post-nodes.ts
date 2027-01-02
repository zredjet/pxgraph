// ノード後段セクション（parallax / slots / sockets / events.socket / hitboxes / 到達性・未使用警告 / groups / numericChecks）。
// 診断メッセージの出力順は従来の単一ファイル版と 1 件も変わらない順序で実行する。

import { parseHexColor } from "../color";
import type { ParamTypeLookup } from "../expr";
import { buildAllFrameContexts } from "../rig";
import { suggest } from "../suggest";
import type { CompiledContactDef, CompiledTransitionsConfig } from "../surface-types";
import type {
  CompiledCanvas,
  CompiledClipDef,
  CompiledEventDef,
  CompiledGroupDef,
  CompiledHitboxDef,
  CompiledMotionSpec,
  CompiledNode,
  CompiledPalette,
  CompiledParallaxLayer,
  CompiledParamDef,
  CompiledPartInstance,
  CompiledRamp,
  CompiledRigBone,
  CompiledSlotDef,
  CompiledSocketDef,
  CompiledVarDef,
  HitboxKind,
  Issue,
  JsonObject,
  Rgba,
  ValueResolver,
  Vec2,
} from "../types";
import { compileTransitionsAndPostCheck } from "./transitions-compile";
import { compileBoolValue, compileNumAtom, compileVec2Value } from "./atoms";
import {
  GROUP_KEYS,
  HITBOX_KEYS,
  HITBOX_KINDS,
  IDENT_RE,
  PARALLAX_KEYS,
  SLOT_OBJ_KEYS,
  SOCKET_KEYS,
  VARIANT_NAME_RE,
  isObj,
  type CompileIssueFn,
} from "./constants";
import { evalVarsForFrame } from "./eval-utils";
import { getNodeDeps, type NumericCheckEntry } from "./nodes";

export interface PostNodeInput {
  rootVal: JsonObject;
  rawNodesObj: JsonObject;
  nodeIds: ReadonlySet<string>;
  partInstances: ReadonlyMap<string, CompiledPartInstance>;
  compiledNodes: ReadonlyMap<string, CompiledNode>;
  outputNodes: readonly string[];
  clips: ReadonlyMap<string, CompiledClipDef>;
  contacts: ReadonlyMap<string, CompiledContactDef>;
  actionRigNodes: ReadonlySet<string>;
  harmonyNodes?: ReadonlySet<string>;
  canvas: CompiledCanvas;
  params: ReadonlyMap<string, CompiledParamDef>;
  paramValues: ReadonlyMap<string, number | boolean | Vec2 | Rgba>;
  styleProvidedParams: ReadonlySet<string>;
  styleProvidedPalette: ReadonlySet<string>;
  extendsChain: readonly string[];
  ownParamKeys: ReadonlySet<string>;
  ownVarKeys: ReadonlySet<string>;
  ownPaletteKeys: ReadonlySet<string>;
  vars: ReadonlyMap<string, CompiledVarDef>;
  varOrder: readonly string[];
  rig: ReadonlyMap<string, CompiledRigBone>;
  rigOrder: readonly string[];
  activeMotion: CompiledMotionSpec | undefined;
  activeEvents: readonly CompiledEventDef[];
  palette: CompiledPalette;
  paletteColors: ReadonlyMap<string, Rgba>;
  paletteRamps: ReadonlyMap<string, CompiledRamp>;
  fullParamLookup: ParamTypeLookup;
  usedParams: Set<string>;
  usedVars: Set<string>;
  usedPalette: ReadonlySet<string>;
  numericChecks: readonly NumericCheckEntry[];
  issues: readonly Issue[];
  error: CompileIssueFn;
  warn: CompileIssueFn;
}

export interface PostNodeResult {
  parallax: CompiledParallaxLayer[];
  slots: CompiledSlotDef[];
  sockets: CompiledSocketDef[];
  hitboxes: CompiledHitboxDef[];
  groups: Map<string, CompiledGroupDef>;
  transitions?: CompiledTransitionsConfig;
}

export function compilePostNodeSections(input: PostNodeInput): PostNodeResult {
  const {
    rootVal,
    rawNodesObj,
    nodeIds,
    partInstances,
    compiledNodes,
    outputNodes,
    clips,
    contacts,
    actionRigNodes,
    harmonyNodes,
    canvas,
    params,
    paramValues,
    styleProvidedParams,
    styleProvidedPalette,
    extendsChain,
    ownParamKeys,
    ownVarKeys,
    ownPaletteKeys,
    vars,
    varOrder,
    rig,
    rigOrder,
    activeMotion,
    activeEvents,
    palette,
    paletteColors,
    paletteRamps,
    fullParamLookup,
    usedParams,
    usedVars,
    usedPalette,
    numericChecks,
    issues,
    error,
    warn,
  } = input;

  // Phase 7: parallax（視差スクロール多層背景メタデータ）
  const parallax: CompiledParallaxLayer[] = [];
  if (rootVal.parallax !== undefined) {
    if (!Array.isArray(rootVal.parallax)) {
      error("E_PARALLAX", "parallax", '"parallax" は [{ "node": "...", "speed": 0.2 }, ...] の配列で書きます。', '例: "parallax": [{ "node": "sky", "speed": 0.1 }, { "node": "hills", "speed": 0.5 }]');
    } else {
      for (let i = 0; i < rootVal.parallax.length; i++) {
        const entry = rootVal.parallax[i];
        const ePath = `parallax[${i}]`;
        if (!isObj(entry)) {
          error("E_PARALLAX", ePath, "各パララックスレイヤーはオブジェクトで書きます。");
          continue;
        }
        for (const k of Object.keys(entry)) {
          if (!PARALLAX_KEYS.has(k)) {
            error("E_UNKNOWN_KEY", `${ePath}.${k}`, `parallax エントリに未知のキー "${k}" があります。`, "使えるキー: node, name, speed");
          }
        }
        if (typeof entry.node !== "string" || !nodeIds.has(entry.node)) {
          const cand = typeof entry.node === "string" ? suggest(entry.node, nodeIds) : undefined;
          error(
            "E_PARALLAX",
            `${ePath}.node`,
            `パララックスレイヤーが未定義ノード ${JSON.stringify(entry.node)} を参照しています。`,
            cand ? `"${cand}" の打ち間違いですか？` : `定義済みノード: ${[...nodeIds].join(", ")}`,
          );
          continue;
        }
        const speed = entry.speed === undefined ? 1 : entry.speed;
        if (typeof speed !== "number" || !Number.isFinite(speed) || speed < 0 || speed > 10) {
          error("E_PARALLAX", `${ePath}.speed`, "speed は 0〜10 の数値で書きます。", "遠景は 0.05〜0.2、中景は 0.4〜0.6、近景は 1.0 が目安。");
          continue;
        }
        const lName = typeof entry.name === "string" && entry.name.trim() !== "" ? entry.name.trim() : entry.node;
        parallax.push({ node: entry.node, name: lName, speed });
      }
    }
  }

  // Phase 9: slots（モジュラー着せ替え分割書き出し用スロット定義）
  const slots: CompiledSlotDef[] = [];
  if (rootVal.slots !== undefined) {
    if (!isObj(rootVal.slots)) {
      error("E_SLOT", "slots", '"slots" は { "body": "nodeId", "weapon": { "node": "swordNode", "z": 2 } } のオブジェクトで書きます。');
    } else {
      let autoZ = 0;
      for (const [sName, rawS] of Object.entries(rootVal.slots)) {
        const sPath = `slots.${sName}`;
        if (!VARIANT_NAME_RE.test(sName)) {
          error("E_SLOT", sPath, `スロット名 "${sName}" が命名規則に合いません。`, "英数字・_・- の名前にする。");
          continue;
        }
        if (typeof rawS === "string") {
          if (!nodeIds.has(rawS)) {
            const cand = suggest(rawS, nodeIds);
            error("E_SLOT", sPath, `スロット "${sName}" が未定義ノード "${rawS}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : `定義済みノード: ${[...nodeIds].join(", ")}`);
            continue;
          }
          slots.push({ name: sName, node: rawS, z: autoZ++ });
        } else if (isObj(rawS)) {
          for (const k of Object.keys(rawS)) {
            if (!SLOT_OBJ_KEYS.has(k)) {
              error("E_UNKNOWN_KEY", `${sPath}.${k}`, `slots.${sName} に未知のキー "${k}" があります。`, "使えるキー: node, z");
            }
          }
          if (typeof rawS.node !== "string" || !nodeIds.has(rawS.node)) {
            const cand = typeof rawS.node === "string" ? suggest(rawS.node, nodeIds) : null;
            error("E_SLOT", `${sPath}.node`, `スロット "${sName}" が未定義ノード "${String(rawS.node)}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
            continue;
          }
          const z = rawS.z === undefined ? autoZ++ : Number(rawS.z);
          if (!Number.isFinite(z)) {
            error("E_SLOT", `${sPath}.z`, "z は数値で書きます。");
            continue;
          }
          slots.push({ name: sName, node: rawS.node, z });
        } else {
          error("E_SLOT", sPath, `slots.${sName} はノード ID 文字列か { "node": "...", "z"?: 0 } で書きます。`);
        }
      }
      slots.sort((a, b) => a.z - b.z);
    }
  }

  // Phase 9: sockets（装備装着点・弾発射口・目線などの自動ソケット定義）
  const sockets: CompiledSocketDef[] = [];
  if (rootVal.sockets !== undefined) {
    if (!isObj(rootVal.sockets)) {
      error("E_SOCKET", "sockets", '"sockets" は { "handR": { "bone": "hand", "offset": [0, 0] }, "muzzle": { "pos": [18, 10] } } のオブジェクトで書きます。');
    } else {
      for (const [kName, rawK] of Object.entries(rootVal.sockets)) {
        const kPath = `sockets.${kName}`;
        if (!VARIANT_NAME_RE.test(kName)) {
          error("E_SOCKET", kPath, `ソケット名 "${kName}" が命名規則に合いません。`);
          continue;
        }
        if (!isObj(rawK)) {
          error("E_SOCKET", kPath, `sockets.${kName} はオブジェクトで書きます。`);
          continue;
        }
        for (const k of Object.keys(rawK)) {
          if (!SOCKET_KEYS.has(k)) {
            error("E_UNKNOWN_KEY", `${kPath}.${k}`, `sockets.${kName} に未知のキー "${k}" があります。`, "使えるキー: bone, pos, offset, angle");
          }
        }
        let boneName: string | undefined;
        if (rawK.bone !== undefined) {
          if (typeof rawK.bone !== "string" || !rig.has(rawK.bone)) {
            const cand = typeof rawK.bone === "string" ? suggest(rawK.bone, rig.keys()) : null;
            error("E_RIG", `${kPath}.bone`, `ソケット "${kName}" が未定義ボーン "${String(rawK.bone)}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
            continue;
          }
          boneName = rawK.bone;
        }
        const angleExtraFn: ValueResolver<number> =
          rawK.angle !== undefined
            ? compileNumAtom(rawK.angle, `${kPath}.angle`, true, fullParamLookup, usedParams, usedVars, error)
            : () => 0;

        if (boneName) {
          const offFn: ValueResolver<Vec2> =
            rawK.offset !== undefined
              ? compileVec2Value(rawK.offset, `${kPath}.offset`, true, fullParamLookup, usedParams, usedVars, error)
              : rawK.pos !== undefined
                ? compileVec2Value(rawK.pos, `${kPath}.pos`, true, fullParamLookup, usedParams, usedVars, error)
                : () => [0, 0];
          sockets.push({
            name: kName,
            bone: boneName,
            pos: (ctx) => {
              const [ox, oy] = offFn(ctx);
              const bx = ctx.vars.get(`rig_${boneName}_x`) ?? 0;
              const by = ctx.vars.get(`rig_${boneName}_y`) ?? 0;
              return [bx + ox, by + oy];
            },
            angle: (ctx) => (ctx.vars.get(`rig_${boneName}_angle`) ?? 0) + angleExtraFn(ctx),
          });
        } else if (rawK.pos !== undefined) {
          const posFn = compileVec2Value(rawK.pos, `${kPath}.pos`, true, fullParamLookup, usedParams, usedVars, error);
          sockets.push({ name: kName, pos: posFn, angle: angleExtraFn });
        } else {
          error("E_SOCKET", kPath, `sockets.${kName} には bone または pos のいずれかが必須です。`);
        }
      }
    }
  }

  // Phase 14: events の socket 参照検証（sockets 解決後に実施）
  const socketNames = new Set(sockets.map((s) => s.name));
  for (let ei = 0; ei < activeEvents.length; ei++) {
    const ev = activeEvents[ei]!;
    if (ev.socket && !socketNames.has(ev.socket)) {
      const cand = suggest(ev.socket, socketNames);
      error(
        "E_EVENT",
        `events[${ei}].socket`,
        `イベント "${ev.name}" が未定義のソケット "${ev.socket}" を参照しています。`,
        cand ? `"${cand}" の打ち間違いですか？` : `定義済み sockets: ${[...socketNames].join(", ") || "(なし)"}`,
      );
    }
  }

  // Phase 9: hitboxes（攻撃判定・やられ判定・当たり判定の自動 AABB 抽出）
  const hitboxes: CompiledHitboxDef[] = [];
  if (rootVal.hitboxes !== undefined) {
    if (!isObj(rootVal.hitboxes)) {
      error("E_HITBOX", "hitboxes", '"hitboxes" は { "hurt": { "node": "body", "kind": "hurtbox" }, "attack": { "node": "slash", "kind": "hitbox" } } で書きます。');
    } else {
      for (const [hName, rawH] of Object.entries(rootVal.hitboxes)) {
        const hPath = `hitboxes.${hName}`;
        if (!VARIANT_NAME_RE.test(hName)) {
          error("E_HITBOX", hPath, `ヒットボックス名 "${hName}" が命名規則に合いません。`);
          continue;
        }
        if (!isObj(rawH)) {
          error("E_HITBOX", hPath, `hitboxes.${hName} はオブジェクトで書きます。`);
          continue;
        }
        for (const k of Object.keys(rawH)) {
          if (!HITBOX_KEYS.has(k)) {
            error("E_UNKNOWN_KEY", `${hPath}.${k}`, `hitboxes.${hName} に未知のキー "${k}" があります。`, "使えるキー: kind, node, pad, rect, visible");
          }
        }
        let kind: HitboxKind = "hitbox";
        if (rawH.kind !== undefined) {
          if (typeof rawH.kind !== "string" || !HITBOX_KINDS.has(rawH.kind as HitboxKind)) {
            error("E_HITBOX", `${hPath}.kind`, `kind は hitbox / hurtbox / collider のいずれかで書きます。`);
          } else {
            kind = rawH.kind as HitboxKind;
          }
        }
        const pad = rawH.pad === undefined ? 0 : Number(rawH.pad);
        if (!Number.isFinite(pad)) {
          error("E_HITBOX", `${hPath}.pad`, "pad は数値で書きます。");
        }
        const visibleFn = compileBoolValue(rawH.visible, true, `${hPath}.visible`, true, fullParamLookup, usedParams, usedVars, error);

        if (rawH.node !== undefined) {
          if (typeof rawH.node !== "string" || !nodeIds.has(rawH.node)) {
            const cand = typeof rawH.node === "string" ? suggest(rawH.node, nodeIds) : null;
            error("E_HITBOX", `${hPath}.node`, `ヒットボックス "${hName}" が未定義ノード "${String(rawH.node)}" を参照しています。`, cand ? `"${cand}" の打ち間違いですか？` : undefined);
            continue;
          }
          hitboxes.push({ name: hName, kind, node: rawH.node, pad: Number.isFinite(pad) ? Math.round(pad) : 0, visible: visibleFn });
        } else if (rawH.rect !== undefined) {
          if (!Array.isArray(rawH.rect) || rawH.rect.length !== 4) {
            error("E_HITBOX", `${hPath}.rect`, "rect は [x, y, w, h] の 4 要素配列で書きます。");
            continue;
          }
          const rx = compileNumAtom(rawH.rect[0]!, `${hPath}.rect[0]`, true, fullParamLookup, usedParams, usedVars, error);
          const ry = compileNumAtom(rawH.rect[1]!, `${hPath}.rect[1]`, true, fullParamLookup, usedParams, usedVars, error);
          const rw = compileNumAtom(rawH.rect[2]!, `${hPath}.rect[2]`, true, fullParamLookup, usedParams, usedVars, error);
          const rh = compileNumAtom(rawH.rect[3]!, `${hPath}.rect[3]`, true, fullParamLookup, usedParams, usedVars, error);
          hitboxes.push({ name: hName, kind, pad: Number.isFinite(pad) ? Math.round(pad) : 0, rect: [rx, ry, rw, rh], visible: visibleFn });
        } else {
          error("E_HITBOX", hPath, `hitboxes.${hName} には node または rect のいずれかが必須です。`);
        }
      }
    }
  }

  // R3: contacts.targetSocket 検証 & transitions（hubs / rules / carry）コンパイル
  const { transitions, hubNodes } = compileTransitionsAndPostCheck(
    rootVal.transitions,
    contacts,
    nodeIds,
    partInstances,
    clips,
    slots,
    sockets,
    error,
  );

  // 到達性警告（parallax / slots / hitboxes / drawings / contacts / transitions.hubs からの参照も含む）
  if (outputNodes.length > 0) {
    const reachable = new Set<string>();
    const markReach = (id: string) => {
      if (reachable.has(id)) return;
      reachable.add(id);
      const node = compiledNodes.get(id);
      if (!node) return;
      for (const dep of getNodeDeps(node)) markReach(dep);
    };
    for (const outId of outputNodes) markReach(outId);
    for (const pl of parallax) markReach(pl.node);
    for (const sl of slots) markReach(sl.node);
    for (const hb of hitboxes) {
      if (hb.node) markReach(hb.node);
    }
    for (const nid of actionRigNodes) markReach(nid);
    for (const nid of hubNodes) markReach(nid);
    if (harmonyNodes) {
      for (const nid of harmonyNodes) markReach(nid);
    }
    for (const id of compiledNodes.keys()) {
      if (!reachable.has(id)) {
        warn("W_UNREACHABLE", `nodes.${id}`, `ノード "${id}" は出力ノードにつながっていません。`, "不要なら消すか、合成ノード・出力ノードへつなぐ。");
      }
    }
  }

  // 未使用 params / vars / palette 警告
  for (const name of params.keys()) {
    if (styleProvidedParams.has(name)) continue;
    if (extendsChain.length > 0 && !ownParamKeys.has(name)) continue;
    if (!usedParams.has(name)) {
      warn("W_UNUSED_PARAM", `params.${name}`, `パラメータ "$${name}" はどこからも参照されていません。`, "ノードや palette / vars から使うか、不要なら消す。");
    }
  }
  for (const name of vars.keys()) {
    if (name.startsWith("rig_") || name.startsWith("motion_")) continue;
    if (extendsChain.length > 0 && !ownVarKeys.has(name)) continue;
    if (!usedVars.has(name)) {
      warn("W_UNUSED_PARAM", `vars.${name}`, `変数 "$${name}" はどこからも参照されていません。`, "ノードから使うか、不要なら消す。");
    }
  }
  for (const name of [...paletteColors.keys(), ...paletteRamps.keys()]) {
    if (styleProvidedPalette.has(name)) continue;
    if (extendsChain.length > 0 && !ownPaletteKeys.has(name)) continue;
    if (!usedPalette.has(name)) {
      warn("W_UNUSED_PALETTE", `palette.${name}`, `パレット "@${name}" はどこからも参照されていません。`, "ノードから使うか、不要なら消す。");
    }
  }

  // Phase 34: トップレベル groups（視覚グルーピング・折りたたみ・Mermaid subgraph）
  const groups = new Map<string, CompiledGroupDef>();
  const rawTopNodeIds = new Set(Object.keys(rawNodesObj));
  if (rootVal.groups !== undefined) {
    if (!isObj(rootVal.groups)) {
      error("E_GROUP", "groups", '"groups" は { "body": { "label": "胴体", "nodes": ["torso", "cape"] } } のオブジェクトで書きます。');
    } else {
      for (const [gId, rawG] of Object.entries(rootVal.groups)) {
        const gPath = `groups.${gId}`;
        if (!IDENT_RE.test(gId)) {
          error("E_GROUP", gPath, `グループ ID "${gId}" が命名規則に合いません。`, "英小文字で始まり英数字と _ だけの ID にする。");
          continue;
        }
        if (!isObj(rawG)) {
          error("E_GROUP", gPath, `groups.${gId} はオブジェクトで書きます。`);
          continue;
        }
        for (const k of Object.keys(rawG)) {
          if (!GROUP_KEYS.has(k)) {
            const cand = suggest(k, GROUP_KEYS);
            error("E_UNKNOWN_KEY", `${gPath}.${k}`, `groups.${gId} に未知のキー "${k}" があります。`, cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...GROUP_KEYS].join(", ")}`);
          }
        }
        if (typeof rawG.label !== "string" || rawG.label.trim() === "") {
          error("E_GROUP", `${gPath}.label`, `groups.${gId}.label は空でない文字列で書きます。`);
          continue;
        }
        let color: string | undefined;
        if (rawG.color !== undefined) {
          if (typeof rawG.color !== "string" || !parseHexColor(rawG.color)) {
            error("E_GROUP", `${gPath}.color`, `groups.${gId}.color は "#rrggbb" 等の有効な色文字列で書きます。`);
          } else {
            color = rawG.color;
          }
        }
        let collapsed: boolean | undefined;
        if (rawG.collapsed !== undefined) {
          if (typeof rawG.collapsed !== "boolean") {
            error("E_GROUP", `${gPath}.collapsed`, `groups.${gId}.collapsed は真偽値（true / false）で書きます。`);
          } else if (rawG.collapsed) {
            collapsed = true;
          }
        }
        if (!Array.isArray(rawG.nodes) || !rawG.nodes.every((n) => typeof n === "string")) {
          error("E_GROUP", `${gPath}.nodes`, `groups.${gId}.nodes はノード ID（文字列）の配列で書きます。`);
          continue;
        }
        const gNodes: string[] = [];
        for (let ni = 0; ni < rawG.nodes.length; ni++) {
          const nid = rawG.nodes[ni] as string;
          if (!rawTopNodeIds.has(nid) && !nodeIds.has(nid)) {
            warn("W_GROUP_NODE", `${gPath}.nodes[${ni}]`, `グループ "${gId}" が存在しないノード "${nid}" を参照しています。`, "`pxgraph clean --write` で孤立参照を掃除できます。");
          } else if (!gNodes.includes(nid)) {
            gNodes.push(nid);
          }
        }
        groups.set(gId, {
          id: gId,
          label: rawG.label,
          ...(color ? { color } : {}),
          nodes: gNodes,
          ...(collapsed ? { collapsed: true } : {}),
        });
      }
    }
  }

  // 全フレーム・パラメータ境界の数値範囲検査
  const hasErrorsSoFar = issues.some((i) => i.severity === "error");
  if (!hasErrorsSoFar) {
    const solvedCtxs = buildAllFrameContexts(canvas, paramValues, palette, vars, varOrder, rig, rigOrder, activeMotion);
    for (const check of numericChecks) {
      const def = check.def;
      if (def.kind !== "int" && def.kind !== "number") continue;
      let hardFail = false;
      let softFail = false;
      for (let f = 0; f < canvas.frames; f++) {
        const val = check.resolver(solvedCtxs[f]!);
        if (!Number.isFinite(val)) {
          error("E_EXPR", check.path, `フレーム ${f} で値が有限数になりません。`, "0 除算などがないか確認する。");
          hardFail = true;
          break;
        }
        if (def.hardMin !== undefined && val < def.hardMin) {
          error("E_TYPE", check.path, `値 ${val} が下限 ${def.hardMin} 未満です（フレーム ${f}）。`, `${def.hardMin} 以上にする。`);
          hardFail = true;
          break;
        }
        if (def.hardMax !== undefined && val > def.hardMax) {
          error("E_TYPE", check.path, `値 ${val} が上限 ${def.hardMax} を超えています（フレーム ${f}）。`, `${def.hardMax} 以下にする。`);
          hardFail = true;
          break;
        }
        if (!softFail && ((def.min !== undefined && val < def.min) || (def.max !== undefined && val > def.max))) {
          warn(
            "W_RANGE",
            check.path,
            `値 ${val} が推奨範囲 ${def.min ?? ""}..${def.max ?? ""} の外です（フレーム ${f}）。`,
            "意図した値でなければ推奨範囲内に戻す。",
          );
          softFail = true;
        }
      }
      if (!hardFail && (def.hardMin !== undefined || def.hardMax !== undefined)) {
        for (const pDef of params.values()) {
          if (pDef.type !== "int" && pDef.type !== "number") continue;
          for (const bound of [pDef.min, pDef.max]) {
            if (bound === undefined) continue;
            const testParams = new Map(paramValues);
            testParams.set(pDef.name, bound);
            const testVal = check.resolver(evalVarsForFrame(canvas, testParams, palette, vars, varOrder, 0));
            if (
              (def.hardMin !== undefined && testVal < def.hardMin) ||
              (def.hardMax !== undefined && testVal > def.hardMax)
            ) {
              warn(
                "W_PARAM_RANGE",
                check.path,
                `params.${pDef.name} を ${bound} にすると値が ${testVal} になり許容範囲（${def.hardMin ?? ""}..${def.hardMax ?? ""}）を外れます。`,
                `params.${pDef.name} の min/max を狭めるか式に max/clamp を入れる。`,
              );
              break;
            }
          }
        }
      }
    }
  }

  return { parallax, slots, sockets, hitboxes, groups, ...(transitions ? { transitions } : {}) };
}
