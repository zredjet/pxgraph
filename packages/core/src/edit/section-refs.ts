// トップレベル参照セクション（parallax / slots / hitboxes / drawings / contacts / transitions）の
// CST ピン留め収集とリネーム置換を 1 か所に集約するヘルパー。

import { findMember, valueOf, type CstNode, type CstObject } from "./cst";

export interface SectionTextEdit {
  start: number;
  end: number;
  insert: string;
}

function stringAt(text: string, node: CstNode | undefined): string | undefined {
  if (node?.kind !== "string") return undefined;
  const v = valueOf(text, node);
  return typeof v === "string" ? v : undefined;
}

function sectionOf(root: CstObject, key: string): CstObject | undefined {
  const val = findMember(root, key)?.value;
  return val?.kind === "object" ? val : undefined;
}

/** `parallax` / `slots` / `hitboxes` / `drawings` / `contacts` / `transitions` から参照されるノード ID を収集する。 */
export function collectSectionPinnedNodesFromRoot(text: string, root: CstObject): Set<string> {
  const pinned = new Set<string>();
  const plM = findMember(root, "parallax")?.value;
  if (plM?.kind === "array") {
    for (const item of plM.items) {
      if (item.kind === "object") {
        const n = stringAt(text, findMember(item, "node")?.value);
        if (n) pinned.add(n);
      }
    }
  }
  const slM = sectionOf(root, "slots");
  if (slM) {
    for (const m of slM.members) {
      if (m.value.kind === "string") pinned.add(valueOf(text, m.value) as string);
      else if (m.value.kind === "object") {
        const n = stringAt(text, findMember(m.value, "node")?.value);
        if (n) pinned.add(n);
      }
    }
  }
  const hbM = sectionOf(root, "hitboxes");
  if (hbM) {
    for (const m of hbM.members) {
      if (m.value.kind === "object") {
        const n = stringAt(text, findMember(m.value, "node")?.value);
        if (n) pinned.add(n);
      }
    }
  }
  const drM = sectionOf(root, "drawings");
  if (drM) {
    for (const partM of drM.members) {
      if (partM.value.kind !== "object") continue;
      for (const varM of partM.value.members) {
        if (varM.value.kind === "string") {
          const n = stringAt(text, varM.value);
          if (n) pinned.add(n);
        } else if (varM.value.kind === "object") {
          const n = stringAt(text, findMember(varM.value, "node")?.value);
          if (n) pinned.add(n);
        }
      }
    }
  }
  const ctM = sectionOf(root, "contacts");
  if (ctM) {
    for (const m of ctM.members) {
      if (m.value.kind !== "object") continue;
      const n = stringAt(text, findMember(m.value, "node")?.value);
      if (n) pinned.add(n);
      const comp = stringAt(text, findMember(m.value, "composite")?.value);
      if (comp) pinned.add(comp);
    }
  }
  const trM = sectionOf(root, "transitions");
  if (trM) {
    const hubs = sectionOf(trM, "hubs");
    if (hubs) {
      for (const hm of hubs.members) {
        if (hm.value.kind === "object") {
          const n = stringAt(text, findMember(hm.value, "node")?.value);
          if (n) pinned.add(n);
        }
      }
    }
  }
  const hmM = sectionOf(root, "harmony");
  if (hmM) {
    const presets = sectionOf(hmM, "presets");
    if (presets) {
      for (const pm of presets.members) {
        if (pm.value.kind !== "object") continue;
        const sds = sectionOf(pm.value, "specialDrawings");
        if (!sds) continue;
        for (const sdm of sds.members) {
          if (sdm.value.kind === "object") {
            const n = stringAt(text, findMember(sdm.value, "node")?.value);
            if (n) pinned.add(n);
          }
        }
      }
    }
  }
  return pinned;
}

/** `renameNode` 時にトップレベル参照セクション内のノード ID 参照をすべてリネームする編集リストを返す。 */
export function collectRenameSectionEdits(
  text: string,
  root: CstObject,
  oldId: string,
  newId: string,
): SectionTextEdit[] {
  const edits: SectionTextEdit[] = [];
  const pushIfMatch = (node: CstNode | undefined): void => {
    if (node && stringAt(text, node) === oldId) {
      edits.push({ start: node.start, end: node.end, insert: JSON.stringify(newId) });
    }
  };

  const groups = sectionOf(root, "groups");
  if (groups) {
    for (const gm of groups.members) {
      if (gm.value.kind !== "object") continue;
      const gNodes = findMember(gm.value, "nodes")?.value;
      if (gNodes?.kind === "array") {
        for (const item of gNodes.items) pushIfMatch(item);
      }
    }
  }
  const slots = sectionOf(root, "slots");
  if (slots) {
    for (const sm of slots.members) {
      if (sm.value.kind === "string") pushIfMatch(sm.value);
      else if (sm.value.kind === "object") pushIfMatch(findMember(sm.value, "node")?.value);
    }
  }
  const hitboxes = sectionOf(root, "hitboxes");
  if (hitboxes) {
    for (const hm of hitboxes.members) {
      if (hm.value.kind === "object") pushIfMatch(findMember(hm.value, "node")?.value);
    }
  }
  const parallaxVal = findMember(root, "parallax")?.value;
  if (parallaxVal?.kind === "array") {
    for (const item of parallaxVal.items) {
      if (item.kind === "object") pushIfMatch(findMember(item, "node")?.value);
    }
  }
  const drawings = sectionOf(root, "drawings");
  if (drawings) {
    for (const pm of drawings.members) {
      if (pm.value.kind !== "object") continue;
      for (const vm of pm.value.members) {
        if (vm.value.kind === "string") pushIfMatch(vm.value);
        else if (vm.value.kind === "object") pushIfMatch(findMember(vm.value, "node")?.value);
      }
    }
  }
  const contacts = sectionOf(root, "contacts");
  if (contacts) {
    for (const cm of contacts.members) {
      if (cm.value.kind !== "object") continue;
      pushIfMatch(findMember(cm.value, "node")?.value);
      pushIfMatch(findMember(cm.value, "composite")?.value);
      pushIfMatch(findMember(cm.value, "zAnchor")?.value);
      const mems = findMember(cm.value, "members")?.value;
      if (mems?.kind === "array") {
        for (const item of mems.items) pushIfMatch(item);
      }
    }
  }
  const transitions = sectionOf(root, "transitions");
  if (transitions) {
    const hubs = sectionOf(transitions, "hubs");
    if (hubs) {
      for (const hm of hubs.members) {
        if (hm.value.kind === "object") pushIfMatch(findMember(hm.value, "node")?.value);
      }
    }
  }
  const harmony = sectionOf(root, "harmony");
  if (harmony) {
    const presets = sectionOf(harmony, "presets");
    if (presets) {
      for (const pm of presets.members) {
        if (pm.value.kind !== "object") continue;
        const sds = sectionOf(pm.value, "specialDrawings");
        if (!sds) continue;
        for (const sdm of sds.members) {
          if (sdm.value.kind === "object") pushIfMatch(findMember(sdm.value, "node")?.value);
        }
      }
    }
  }
  return edits;
}
