// `pxgraph build` の RPG ツクール MZ 11 ターゲット種別の出力事前予約（書き込み前衝突検証）。

import {
  RPGMAKER_SHEET_KINDS,
  compileGraphText,
  resolveRpgMakerChar8FileName,
  resolveVariantNameTemplate,
  validateRpgMakerFileStem,
  type ImageLoader,
} from "@pxgraph/core";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { normalizePathKey } from "../../build-cache";
import type { BuildTarget } from "../../build-types";
import { makeGraphLoader, makeStyleLoader } from "../../loaders";
import { decodePng } from "../../png";
import { predictRpgMakerEnemyOutputPaths, predictRpgMakerWeaponOutputPaths } from "./tier4";

function stripExt(filePath: string): string {
  const base = basename(filePath);
  if (base.endsWith(".px.json")) return base.slice(0, -".px.json".length);
  if (base.endsWith(".json")) return base.slice(0, -".json".length);
  return base;
}

function makeLocalImageLoader(graphPath: string): ImageLoader {
  const baseDir = dirname(resolve(graphPath));
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (!existsSync(full)) return { error: `ファイルが見つかりません（${full}）` };
    try {
      return decodePng(readFileSync(full));
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
}

export interface RpgMakerReserveContext {
  readonly effReportDir?: string;
  readonly effNoContact: boolean;
  readonly protectedInputKeys: ReadonlySet<string>;
  readonly reservedOutputs: ReadonlyMap<string, string>;
  readonly patchedMzDbPaths: Set<string>;
  readonly patchedMzSheetSlots: Set<string>;
  /** 暗黙 ID と明示 ID の衝突も事前検知するための MZ Tilesets.json シミュレート名前配列。 */
  readonly simulatedMzDbNames?: Map<string, Array<string | null>>;
  readonly reserveOutput: (absPath: string, owner: string, baseOwner?: string) => void;
}

function loadSimulatedMzDbNames(dbPath: string, dbKey: string, store: Map<string, Array<string | null>>): Array<string | null> {
  const cached = store.get(dbKey);
  if (cached) return cached;
  const names: Array<string | null> = [null];
  if (existsSync(dbPath)) {
    try {
      const parsed = JSON.parse(readFileSync(dbPath, "utf8")) as unknown;
      if (Array.isArray(parsed)) {
        for (let i = 1; i < parsed.length; i++) {
          const item = parsed[i];
          if (item && typeof item === "object" && !Array.isArray(item) && typeof (item as { name?: unknown }).name === "string") {
            names.push((item as { name: string }).name);
          } else {
            names.push(null);
          }
        }
      }
    } catch {
      // 破損 DB の厳密エラーは実行フェーズの patchMzTilesetsJson に委ねる
    }
  }
  store.set(dbKey, names);
  return names;
}

function resolveSimulatedMzTilesetId(
  dbPath: string,
  dbKey: string,
  stem: string,
  explicitId: number | undefined,
  store: Map<string, Array<string | null>> | undefined,
): string {
  if (!store) return explicitId !== undefined ? `id:${explicitId}` : `name:${stem}`;
  const names = loadSimulatedMzDbNames(dbPath, dbKey, store);
  let targetId: number;
  if (explicitId !== undefined) {
    targetId = explicitId;
    while (names.length <= targetId) names.push(null);
    if (names[targetId] === null) names[targetId] = stem;
  } else {
    const matches: number[] = [];
    for (let i = 1; i < names.length; i++) {
      if (names[i] === stem) matches.push(i);
    }
    if (matches.length === 1) {
      targetId = matches[0]!;
    } else if (matches.length > 1) {
      return `name:${stem}`;
    } else {
      targetId = names.length;
      names.push(stem);
    }
  }
  return `id:${targetId}`;
}

/** 対象が RPG Maker 系ターゲットであれば書き込み前の出力パスをすべて予約し true を返す。 */
export function reserveRpgMakerTargetOutputs(t: BuildTarget, ctx: RpgMakerReserveContext): boolean {
  const metaDir = ctx.effReportDir ?? t.out;
  const writeContact = !ctx.effNoContact;

  if (t.kind === "rpgmaker-tileset") {
    const stem = validateRpgMakerFileStem(t.atlas || t.name, `targets[${t.name}].atlas`);
    const declaredKinds = RPGMAKER_SHEET_KINDS.filter((k) => {
      const list = t.sheets?.[k];
      return Array.isArray(list) && list.length > 0;
    });
    for (const k of declaredKinds) {
      ctx.reserveOutput(join(t.out, `${stem}_${k}.png`), t.name);
      if (t.hd2dChannels) {
        ctx.reserveOutput(join(t.out, `${stem}_${k}.normal.png`), t.name);
        ctx.reserveOutput(join(t.out, `${stem}_${k}.emissive.png`), t.name);
        ctx.reserveOutput(join(t.out, `${stem}_${k}.specular.png`), t.name);
        if (writeContact) ctx.reserveOutput(join(metaDir, `${stem}_${k}.hd2d.contact.png`), t.name);
      }
      ctx.reserveOutput(join(metaDir, `${stem}_${k}.rpgmaker.json`), t.name);
      if (writeContact) {
        ctx.reserveOutput(join(metaDir, `${stem}_${k}.sim.contact.png`), t.name);
        ctx.reserveOutput(join(metaDir, `${stem}_${k}.sim.contact.light.png`), t.name);
      }
    }
    if (t.tilesetJson || t.patchMzProject) {
      ctx.reserveOutput(join(metaDir, `${stem}.tileset.json`), t.name);
    }
    if (t.patchMzProject) {
      const dbPath = join(resolve(t.patchMzProject), "data", "Tilesets.json");
      const dbKey = normalizePathKey(dbPath);
      if (ctx.protectedInputKeys.has(dbKey)) {
        throw new Error(`ターゲット "${t.name}": パッチ対象 "${dbPath}" が設定ファイルまたは入力ファイルと衝突しています。`);
      }
      const existingOwner = ctx.reservedOutputs.get(dbKey);
      if (existingOwner) {
        throw new Error(
          `ターゲット "${t.name}": MZ データベース "${dbPath}" が別出力（"${existingOwner}"）と衝突しています。manifest / codegen 出力先を変更してください。`,
        );
      }
      ctx.patchedMzDbPaths.add(dbKey);
      const idTag = resolveSimulatedMzTilesetId(dbPath, dbKey, stem, t.tilesetId, ctx.simulatedMzDbNames);
      for (const k of declaredKinds) {
        const slotKey = `${dbKey}|${idTag}|${k}`;
        if (ctx.patchedMzSheetSlots.has(slotKey)) {
          throw new Error(
            `ターゲット "${t.name}": 同一 MZ データベース（${dbPath}）の同一タイルセット（${idTag}）・シート ${k} に対するパッチが複数ターゲット間で衝突しています。`,
          );
        }
        ctx.patchedMzSheetSlots.add(slotKey);
      }
    }
    return true;
  }

  if (t.kind === "rpgmaker-window") {
    const stem = validateRpgMakerFileStem(t.atlas || "Window", `targets[${t.name}].atlas`);
    ctx.reserveOutput(join(t.out, `${stem}.png`), t.name);
    ctx.reserveOutput(join(metaDir, `${stem}.window.json`), t.name);
    if (writeContact) {
      ctx.reserveOutput(join(metaDir, `${stem}.contact.png`), t.name);
      ctx.reserveOutput(join(metaDir, `${stem}.contact.light.png`), t.name);
    }
    return true;
  }

  if (t.kind === "rpgmaker-icons") {
    const stem = validateRpgMakerFileStem(t.atlas || "IconSet", `targets[${t.name}].atlas`);
    ctx.reserveOutput(join(t.out, `${stem}.png`), t.name);
    ctx.reserveOutput(join(metaDir, `${stem}.iconset.json`), t.name);
    if (writeContact) {
      ctx.reserveOutput(join(metaDir, `${stem}.contact.png`), t.name);
      ctx.reserveOutput(join(metaDir, `${stem}.contact.light.png`), t.name);
    }
    return true;
  }

  if (t.kind === "rpgmaker-faces") {
    const stem = validateRpgMakerFileStem(t.atlas || "Faces", `targets[${t.name}].atlas`);
    ctx.reserveOutput(join(t.out, `${stem}.png`), t.name);
    ctx.reserveOutput(join(metaDir, `${stem}.faces.json`), t.name);
    if (writeContact) {
      ctx.reserveOutput(join(metaDir, `${stem}.contact.png`), t.name);
      ctx.reserveOutput(join(metaDir, `${stem}.contact.light.png`), t.name);
    }
    return true;
  }

  if (t.kind === "rpgmaker-characters") {
    const pngName = resolveRpgMakerChar8FileName(t.atlas || "Actors", Boolean(t.rpgObject || t.rpgObjectAnimation));
    const baseStem = pngName.replace(/^!/, "").replace(/\.png$/i, "");
    const chStem = pngName.replace(/\.png$/i, "");
    ctx.reserveOutput(join(t.out, pngName), t.name);
    if (t.hd2dChannels) {
      ctx.reserveOutput(join(t.out, `${chStem}.normal.png`), t.name);
      ctx.reserveOutput(join(t.out, `${chStem}.emissive.png`), t.name);
      ctx.reserveOutput(join(t.out, `${chStem}.specular.png`), t.name);
      if (writeContact) ctx.reserveOutput(join(metaDir, `${baseStem}.hd2d.contact.png`), t.name);
    }
    ctx.reserveOutput(join(metaDir, `${baseStem}.rpgmaker.json`), t.name);
    if (writeContact) {
      ctx.reserveOutput(join(metaDir, `${baseStem}.sim.contact.png`), t.name);
      ctx.reserveOutput(join(metaDir, `${baseStem}.sim.contact.light.png`), t.name);
    }
    return true;
  }

  if (t.kind === "rpgmaker-sv-actor") {
    const baseStem = validateRpgMakerFileStem(
      t.atlas || (t.svConfig?.file ? stripExt(t.svConfig.file) : "Actor1_1"),
      `targets[${t.name}].atlas`,
    );
    let vList: Array<string | undefined> | null = null;
    if (t.svConfig?.variants && t.svConfig.variants.length > 0) {
      vList = [...t.svConfig.variants];
    } else if (t.svConfig?.allVariants && t.svConfig.file && existsSync(t.svConfig.file)) {
      try {
        const probe = compileGraphText(readFileSync(t.svConfig.file, "utf8"), {
          loadImage: makeLocalImageLoader(t.svConfig.file),
          loadStyle: makeStyleLoader(t.svConfig.file),
          loadGraph: makeGraphLoader(t.svConfig.file),
          basePath: resolve(t.svConfig.file),
        });
        if (probe.graph && probe.graph.variants.size > 0) {
          vList = [...probe.graph.variants.keys()];
        }
      } catch {
        vList = null;
      }
    } else if (!t.svConfig?.allVariants) {
      vList = [t.svConfig?.variant];
    }
    if (vList) {
      vList.forEach((vName, vIdx) => {
        const stem = validateRpgMakerFileStem(
          resolveVariantNameTemplate(t.svConfig?.nameTemplate, {
            atlas: baseStem,
            name: baseStem,
            ...(vName ? { variant: vName } : {}),
            index: vIdx,
            total: vList!.length,
          }),
          `targets[${t.name}].nameTemplate`,
        );
        ctx.reserveOutput(join(t.out, `${stem}.png`), t.name);
        ctx.reserveOutput(join(metaDir, `${stem}.sv_actor.json`), t.name);
        if (writeContact) {
          ctx.reserveOutput(join(metaDir, `${stem}.contact.png`), t.name);
          ctx.reserveOutput(join(metaDir, `${stem}.contact.light.png`), t.name);
        }
        if (t.hd2dChannels) {
          ctx.reserveOutput(join(t.out, `${stem}.normal.png`), t.name);
          ctx.reserveOutput(join(t.out, `${stem}.emissive.png`), t.name);
          ctx.reserveOutput(join(t.out, `${stem}.specular.png`), t.name);
          if (writeContact) ctx.reserveOutput(join(metaDir, `${stem}.hd2d.contact.png`), t.name);
        }
      });
    }
    return true;
  }

  if (t.kind === "rpgmaker-states" || t.kind === "rpgmaker-balloon") {
    const defStem = t.kind === "rpgmaker-states" ? "States" : "Balloon";
    const ext = t.kind === "rpgmaker-states" ? "states" : "balloon";
    const stem = validateRpgMakerFileStem(t.atlas || defStem, `targets[${t.name}].atlas`);
    ctx.reserveOutput(join(t.out, `${stem}.png`), t.name);
    ctx.reserveOutput(join(metaDir, `${stem}.${ext}.json`), t.name);
    if (writeContact) {
      ctx.reserveOutput(join(metaDir, `${stem}.contact.png`), t.name);
      ctx.reserveOutput(join(metaDir, `${stem}.contact.light.png`), t.name);
    }
    return true;
  }

  if (t.kind === "rpgmaker-battleback" && t.battlebackConfig) {
    const stem = validateRpgMakerFileStem(t.atlas || stripExt(t.battlebackConfig.file), `targets[${t.name}].atlas`);
    ctx.reserveOutput(join(t.out, `${stem}.png`), t.name);
    ctx.reserveOutput(join(metaDir, `${stem}.battleback.json`), t.name);
    if (writeContact) {
      ctx.reserveOutput(join(metaDir, `${stem}.contact.png`), t.name);
      ctx.reserveOutput(join(metaDir, `${stem}.contact.light.png`), t.name);
    }
    if (t.hd2dChannels) {
      ctx.reserveOutput(join(t.out, `${stem}.normal.png`), t.name);
      ctx.reserveOutput(join(t.out, `${stem}.emissive.png`), t.name);
      ctx.reserveOutput(join(t.out, `${stem}.specular.png`), t.name);
      if (writeContact) ctx.reserveOutput(join(metaDir, `${stem}.hd2d.contact.png`), t.name);
    }
    return true;
  }

  if (t.kind === "rpgmaker-weapons") {
    for (const p of predictRpgMakerWeaponOutputPaths(
      t.atlas || "Weapons",
      t.out,
      t.weaponEntries ?? [],
      t.allVariants,
      Boolean(t.hd2dChannels),
      { ...(ctx.effReportDir ? { reportDir: ctx.effReportDir } : {}), noContact: ctx.effNoContact },
    )) {
      ctx.reserveOutput(p, t.name);
    }
    return true;
  }

  if (t.kind === "rpgmaker-enemies") {
    for (const p of predictRpgMakerEnemyOutputPaths(
      t.atlas,
      t.enemyView ?? "front",
      t.out,
      t.enemyEntries ?? [],
      t.allVariants,
      Boolean(t.hd2dChannels),
      { ...(ctx.effReportDir ? { reportDir: ctx.effReportDir } : {}), noContact: ctx.effNoContact },
    )) {
      ctx.reserveOutput(p, t.name);
    }
    return true;
  }

  return false;
}
