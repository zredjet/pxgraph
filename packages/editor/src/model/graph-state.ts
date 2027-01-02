// GraphScreen の純 TS 計算・フィルタ・編集命令ヘルパ（React Flow / DOM 非依存）。

import { NODE_MAP, parseJson, setGroup, setNodeDisabled, type JsonObject, type NodeDef } from "@pxgraph/core";
import type { EditOp } from "../sync/document";
import { nodeCategory, type RawGroupInfo, type RawNodeInfo } from "./graph";

/** 点 (px, py) から線分 (x1, y1)-(x2, y2) までの最短ユークリッド距離を返す。 */
export function pointToSegmentDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** 指定ノード種類が既存エッジ上へ直列挿入可能か（入力ポートを持ち出力ノードでないか）を判定する。 */
export function canInsertOnEdge(type: string): boolean {
  if (type.startsWith("output.")) return false;
  const def = NODE_MAP.get(type);
  return def !== undefined && Object.keys(def.inputs).length > 0;
}

/** 折りたたみグループに属するノードを除いた実在選択 ID 一覧へ正規化する。 */
export function computeSelectedLiveIds(
  rawSelectedIds: readonly string[],
  liveNodeIds: ReadonlySet<string>,
  collapsedMemberMap: ReadonlyMap<string, RawGroupInfo>,
): string[] {
  return rawSelectedIds.filter((id) => liveNodeIds.has(id) && !collapsedMemberMap.has(id));
}

/** ノードパレットの検索クエリによるフィルタリング＋カテゴリ別グループ化（ALL_NODES の順序を維持）。 */
export function groupPaletteNodes(
  allNodes: readonly NodeDef[],
  query: string,
): Array<[string, NodeDef[]]> {
  const q = query.trim().toLowerCase();
  const groups = new Map<string, NodeDef[]>();
  for (const def of allNodes) {
    if (q) {
      const hay = `${def.type} ${def.summary}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const cat = nodeCategory(def.type);
    const list = groups.get(cat) ?? [];
    list.push(def);
    groups.set(cat, list);
  }
  return [...groups.entries()];
}

/** ノードのバイパス（disabled）切替 CST EditOp を構築する（出力ノードは null）。 */
export function buildToggleBypassEditOp(node: Pick<RawNodeInfo, "id" | "type" | "disabled">): EditOp | null {
  if (node.type.startsWith("output.")) return null;
  const next = !node.disabled;
  return {
    label: `ノード "${node.id}" を${next ? "バイパス" : "有効化"}`,
    node: node.id,
    apply: (src) => setNodeDisabled(src, node.id, next),
  };
}

/** ノードグループの折りたたみ切替 CST EditOp を構築する（409 リベース時は最新グループ定義を読み直して collapsed だけ更新する）。 */
export function buildToggleGroupCollapseEditOp(group: RawGroupInfo): EditOp {
  const nextCollapsed = !group.collapsed;
  return {
    label: `グループ "${group.label}" を${group.collapsed ? "展開" : "折りたたみ"}`,
    apply: (src) => {
      const parsed = parseJson(src).value;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(`グループ "${group.id}" の対象グラフが不正です。`);
      }
      const rawGroups = (parsed as JsonObject).groups;
      const curRaw =
        rawGroups && typeof rawGroups === "object" && !Array.isArray(rawGroups)
          ? (rawGroups as JsonObject)[group.id]
          : undefined;
      if (!curRaw || typeof curRaw !== "object" || Array.isArray(curRaw)) {
        throw new Error(`グループ "${group.id}" は外部編集で削除されました。`);
      }
      const cur = curRaw as JsonObject;
      const label = typeof cur.label === "string" ? cur.label : group.label;
      const color = typeof cur.color === "string" ? cur.color : undefined;
      const nodes = Array.isArray(cur.nodes)
        ? cur.nodes.filter((n): n is string => typeof n === "string")
        : group.nodes;
      return setGroup(src, group.id, {
        label,
        ...(color ? { color } : {}),
        nodes,
        collapsed: nextCollapsed,
      });
    },
  };
}
