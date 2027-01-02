// E2: シーン `valueDirector` セクションの厳格検証・コンパイラ。

import { checkKeys, isObj, type CompileIssueFn } from "../graph/compile/constants";
import type { JsonObject, JsonValue } from "../graph/types";
import {
  VALUE_DIRECTOR_ROLES,
  VALUE_OUTLINE_ZONES,
  VALUE_TARGET_LAYERS,
  VALUE_TEMPERATURES,
  type CompiledValueDirector,
  type CompiledValueHierarchyRule,
  type CompiledValueOutlinePolicy,
  type CompiledValueZone,
  type CompiledWalkShimmerAuditConfig,
  type ValueDirectorRole,
  type ValueOutlineZone,
  type ValueTargetLayer,
  type ValueTemperature,
} from "./value-types";

const DIRECTOR_KEYS = new Set([
  "enabled",
  "zones",
  "hierarchy",
  "roleAssignments",
  "outlinePolicy",
  "walkShimmerAudit",
]);
const ZONE_KEYS = new Set([
  "id",
  "rect",
  "tileRows",
  "targetLayer",
  "role",
  "valueBand",
  "temperature",
  "lutFamily",
  "detailLod",
  "outlineZone",
]);
const HIERARCHY_KEYS = new Set(["subject", "against", "minDeltaL", "allowTempContrast", "maxAgainstContrast"]);
const OUTLINE_POLICY_KEYS = new Set([
  "coreParts",
  "bodyInLostZone",
  "crowdRadiusPx",
  "crowdMode",
  "leaderIds",
]);
const WALK_AUDIT_KEYS = new Set(["entityId", "steps", "dxPerStep"]);

const ROLE_SET = new Set<string>(VALUE_DIRECTOR_ROLES);
const TEMP_SET = new Set<string>(VALUE_TEMPERATURES);
const OUTLINE_ZONE_SET = new Set<string>(VALUE_OUTLINE_ZONES);
const LAYER_SET = new Set<string>(VALUE_TARGET_LAYERS);
const LOST_MODE_SET = new Set(["hide", "darken", "normal"]);
const CROWD_MODE_SET = new Set(["merge", "normal"]);

export function compileSceneValueDirector(
  raw: JsonValue | undefined,
  entityIds: ReadonlySet<string>,
  error: CompileIssueFn,
): CompiledValueDirector | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw)) {
    error("E_SCENE", "valueDirector", "valueDirector はオブジェクトで書きます。");
    return undefined;
  }
  checkKeys(raw as JsonObject, DIRECTOR_KEYS, "valueDirector", error);

  let enabled = true;
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== "boolean") error("E_SCENE", "valueDirector.enabled", "enabled は真偽値で書きます。");
    else enabled = raw.enabled;
  }

  const zones: CompiledValueZone[] = [];
  const seenZoneIds = new Set<string>();
  if (raw.zones !== undefined) {
    if (!Array.isArray(raw.zones)) {
      error("E_SCENE", "valueDirector.zones", "zones は配列で書きます。");
    } else {
      for (let i = 0; i < raw.zones.length; i++) {
        const z = raw.zones[i];
        const zp = `valueDirector.zones[${i}]`;
        if (!isObj(z)) {
          error("E_SCENE", zp, "zone 要素はオブジェクトで書きます。");
          continue;
        }
        checkKeys(z, ZONE_KEYS, zp, error);
        if (typeof z.id !== "string" || !z.id.trim()) {
          error("E_SCENE", `${zp}.id`, "zone.id は空でない文字列で書きます。");
          continue;
        }
        if (seenZoneIds.has(z.id)) {
          error("E_SCENE", `${zp}.id`, `zone.id "${z.id}" が重複しています。`);
          continue;
        }
        seenZoneIds.add(z.id);

        let rect: readonly [number, number, number, number] | undefined;
        if (z.rect !== undefined) {
          if (
            !Array.isArray(z.rect) ||
            z.rect.length !== 4 ||
            z.rect.some((n) => typeof n !== "number" || !Number.isFinite(n)) ||
            (z.rect[2] as number) <= 0 ||
            (z.rect[3] as number) <= 0
          ) {
            error("E_SCENE", `${zp}.rect`, "rect は [x, y, w, h]（w > 0, h > 0）で書きます。");
          } else {
            rect = [
              Math.round(z.rect[0] as number),
              Math.round(z.rect[1] as number),
              Math.round(z.rect[2] as number),
              Math.round(z.rect[3] as number),
            ];
          }
        }
        let tileRows: readonly [number, number] | undefined;
        if (z.tileRows !== undefined) {
          if (
            !Array.isArray(z.tileRows) ||
            z.tileRows.length !== 2 ||
            typeof z.tileRows[0] !== "number" ||
            typeof z.tileRows[1] !== "number" ||
            !Number.isInteger(z.tileRows[0]) ||
            !Number.isInteger(z.tileRows[1]) ||
            z.tileRows[0] < 0 ||
            z.tileRows[1] < z.tileRows[0]
          ) {
            error("E_SCENE", `${zp}.tileRows`, "tileRows は [rowStart, rowEnd] (0 <= start <= end) の整数配列で書きます。");
          } else {
            tileRows = [z.tileRows[0], z.tileRows[1]];
          }
        }
        let targetLayer: ValueTargetLayer | undefined;
        if (z.targetLayer !== undefined) {
          if (typeof z.targetLayer !== "string" || !LAYER_SET.has(z.targetLayer)) {
            error("E_SCENE", `${zp}.targetLayer`, `targetLayer は ${VALUE_TARGET_LAYERS.join(" / ")} のいずれかです。`);
          } else targetLayer = z.targetLayer as ValueTargetLayer;
        }
        if (!rect && !tileRows && !targetLayer) {
          error("E_SCENE", zp, "zone には rect / tileRows / targetLayer のいずれかを指定してください。");
        }

        let role: ValueDirectorRole = "walkable";
        if (typeof z.role !== "string" || !ROLE_SET.has(z.role)) {
          error("E_SCENE", `${zp}.role`, `role は ${VALUE_DIRECTOR_ROLES.join(" / ")} のいずれかです。`);
        } else role = z.role as ValueDirectorRole;

        let valueBand: 1 | 2 | 3 | 4 = 2;
        if (typeof z.valueBand !== "number" || !Number.isInteger(z.valueBand) || z.valueBand < 1 || z.valueBand > 4) {
          error("E_SCENE", `${zp}.valueBand`, "valueBand は 4 階調ノタンに対応する 1..4 の整数で書きます。");
        } else valueBand = z.valueBand as 1 | 2 | 3 | 4;

        let temperature: ValueTemperature = "neutral";
        if (z.temperature !== undefined) {
          if (typeof z.temperature !== "string" || !TEMP_SET.has(z.temperature)) {
            error("E_SCENE", `${zp}.temperature`, `temperature は ${VALUE_TEMPERATURES.join(" / ")} のいずれかです。`);
          } else temperature = z.temperature as ValueTemperature;
        }

        let lutFamily: string | undefined;
        if (z.lutFamily !== undefined) {
          if (typeof z.lutFamily !== "string" || !z.lutFamily.trim()) {
            error("E_SCENE", `${zp}.lutFamily`, "lutFamily は空でない文字列で書きます。");
          } else lutFamily = z.lutFamily;
        }

        let detailLod: 0 | 1 | 2 | 3 = 3;
        if (z.detailLod !== undefined) {
          if (typeof z.detailLod !== "number" || !Number.isInteger(z.detailLod) || z.detailLod < 0 || z.detailLod > 3) {
            error("E_SCENE", `${zp}.detailLod`, "detailLod は 0..3 の整数で書きます。");
          } else detailLod = z.detailLod as 0 | 1 | 2 | 3;
        }

        let outlineZone: ValueOutlineZone = "normal";
        if (z.outlineZone !== undefined) {
          if (typeof z.outlineZone !== "string" || !OUTLINE_ZONE_SET.has(z.outlineZone)) {
            error("E_SCENE", `${zp}.outlineZone`, `outlineZone は ${VALUE_OUTLINE_ZONES.join(" / ")} のいずれかです。`);
          } else outlineZone = z.outlineZone as ValueOutlineZone;
        }

        zones.push({
          id: z.id,
          zoneIndex: zones.length + 1,
          ...(rect ? { rect } : {}),
          ...(tileRows ? { tileRows } : {}),
          ...(targetLayer ? { targetLayer } : {}),
          role,
          valueBand,
          temperature,
          ...(lutFamily ? { lutFamily } : {}),
          detailLod,
          outlineZone,
        });
      }
    }
  }

  const hierarchy: CompiledValueHierarchyRule[] = [];
  if (raw.hierarchy !== undefined) {
    if (!Array.isArray(raw.hierarchy)) {
      error("E_SCENE", "valueDirector.hierarchy", "hierarchy は配列で書きます。");
    } else {
      for (let i = 0; i < raw.hierarchy.length; i++) {
        const h = raw.hierarchy[i];
        const hp = `valueDirector.hierarchy[${i}]`;
        if (!isObj(h)) {
          error("E_SCENE", hp, "hierarchy 要素はオブジェクトで書きます。");
          continue;
        }
        checkKeys(h, HIERARCHY_KEYS, hp, error);
        if (typeof h.subject !== "string" || !ROLE_SET.has(h.subject)) {
          error("E_SCENE", `${hp}.subject`, `subject は ${VALUE_DIRECTOR_ROLES.join(" / ")} のいずれかです。`);
          continue;
        }
        if (typeof h.against !== "string" || !ROLE_SET.has(h.against)) {
          error("E_SCENE", `${hp}.against`, `against は ${VALUE_DIRECTOR_ROLES.join(" / ")} のいずれかです。`);
          continue;
        }
        if (typeof h.minDeltaL !== "number" || !Number.isFinite(h.minDeltaL) || h.minDeltaL <= 0 || h.minDeltaL > 1) {
          error("E_SCENE", `${hp}.minDeltaL`, "minDeltaL は 0 < minDeltaL <= 1 の数値で書きます。");
          continue;
        }
        const allowTempContrast = h.allowTempContrast === true;
        let maxAgainstContrast: number | undefined;
        if (h.maxAgainstContrast !== undefined) {
          if (typeof h.maxAgainstContrast !== "number" || !Number.isFinite(h.maxAgainstContrast) || h.maxAgainstContrast <= 0 || h.maxAgainstContrast > 1) {
            error("E_SCENE", `${hp}.maxAgainstContrast`, "maxAgainstContrast は 0..1 の数値で書きます。");
          } else maxAgainstContrast = h.maxAgainstContrast;
        }
        hierarchy.push({
          subject: h.subject as ValueDirectorRole,
          against: h.against as ValueDirectorRole,
          minDeltaL: h.minDeltaL,
          allowTempContrast,
          ...(maxAgainstContrast !== undefined ? { maxAgainstContrast } : {}),
        });
      }
    }
  }

  const roleAssignments = new Map<string, ValueDirectorRole>();
  if (raw.roleAssignments !== undefined) {
    if (!isObj(raw.roleAssignments)) {
      error("E_SCENE", "valueDirector.roleAssignments", "roleAssignments は { entityId: role } オブジェクトで書きます。");
    } else {
      for (const [eid, rVal] of Object.entries(raw.roleAssignments)) {
        if (!entityIds.has(eid)) {
          error("E_SCENE", `valueDirector.roleAssignments.${eid}`, `エンティティ "${eid}" が存在しません。`);
          continue;
        }
        if (typeof rVal !== "string" || !ROLE_SET.has(rVal)) {
          error("E_SCENE", `valueDirector.roleAssignments.${eid}`, `role は ${VALUE_DIRECTOR_ROLES.join(" / ")} のいずれかです。`);
          continue;
        }
        roleAssignments.set(eid, rVal as ValueDirectorRole);
      }
    }
  }

  let outlinePolicy: CompiledValueOutlinePolicy | undefined;
  if (raw.outlinePolicy !== undefined) {
    if (!isObj(raw.outlinePolicy)) {
      error("E_SCENE", "valueDirector.outlinePolicy", "outlinePolicy はオブジェクトで書きます。");
    } else {
      checkKeys(raw.outlinePolicy, OUTLINE_POLICY_KEYS, "valueDirector.outlinePolicy", error);
      const coreParts =
        Array.isArray(raw.outlinePolicy.coreParts) && raw.outlinePolicy.coreParts.every((s) => typeof s === "string")
          ? (raw.outlinePolicy.coreParts as string[])
          : ["eye", "face", "head", "blade", "weapon"];
      const bodyInLostZone =
        typeof raw.outlinePolicy.bodyInLostZone === "string" && LOST_MODE_SET.has(raw.outlinePolicy.bodyInLostZone)
          ? (raw.outlinePolicy.bodyInLostZone as "hide" | "darken" | "normal")
          : "darken";
      if (raw.outlinePolicy.bodyInLostZone !== undefined && !LOST_MODE_SET.has(String(raw.outlinePolicy.bodyInLostZone))) {
        error("E_SCENE", "valueDirector.outlinePolicy.bodyInLostZone", "hide / darken / normal のいずれかを指定してください。");
      }
      let crowdRadiusPx = 20;
      if (raw.outlinePolicy.crowdRadiusPx !== undefined) {
        if (typeof raw.outlinePolicy.crowdRadiusPx !== "number" || !Number.isFinite(raw.outlinePolicy.crowdRadiusPx) || raw.outlinePolicy.crowdRadiusPx < 0) {
          error("E_SCENE", "valueDirector.outlinePolicy.crowdRadiusPx", "crowdRadiusPx は 0 以上の有限数値で書きます。");
        } else crowdRadiusPx = Math.round(raw.outlinePolicy.crowdRadiusPx);
      }
      const crowdMode =
        typeof raw.outlinePolicy.crowdMode === "string" && CROWD_MODE_SET.has(raw.outlinePolicy.crowdMode)
          ? (raw.outlinePolicy.crowdMode as "merge" | "normal")
          : "normal";
      if (raw.outlinePolicy.crowdMode !== undefined && !CROWD_MODE_SET.has(String(raw.outlinePolicy.crowdMode))) {
        error("E_SCENE", "valueDirector.outlinePolicy.crowdMode", "merge / normal のいずれかを指定してください。");
      }
      const leaderIds: string[] = [];
      if (raw.outlinePolicy.leaderIds !== undefined) {
        if (!Array.isArray(raw.outlinePolicy.leaderIds)) {
          error("E_SCENE", "valueDirector.outlinePolicy.leaderIds", "leaderIds はエンティティ ID の文字列配列で書きます。");
        } else {
          for (let li = 0; li < raw.outlinePolicy.leaderIds.length; li++) {
            const lid = raw.outlinePolicy.leaderIds[li];
            if (typeof lid !== "string" || !entityIds.has(lid)) {
              error("E_SCENE", `valueDirector.outlinePolicy.leaderIds[${li}]`, `エンティティ "${String(lid)}" がシーンに存在しません。`);
            } else leaderIds.push(lid);
          }
        }
      }
      outlinePolicy = { coreParts, bodyInLostZone, crowdRadiusPx, crowdMode, leaderIds };
    }
  }

  let walkShimmerAudit: CompiledWalkShimmerAuditConfig | undefined;
  if (raw.walkShimmerAudit !== undefined) {
    if (!isObj(raw.walkShimmerAudit)) {
      error("E_SCENE", "valueDirector.walkShimmerAudit", "walkShimmerAudit はオブジェクトで書きます。");
    } else {
      checkKeys(raw.walkShimmerAudit, WALK_AUDIT_KEYS, "valueDirector.walkShimmerAudit", error);
      let entityId: string | undefined;
      if (raw.walkShimmerAudit.entityId !== undefined) {
        if (typeof raw.walkShimmerAudit.entityId !== "string" || !entityIds.has(raw.walkShimmerAudit.entityId)) {
          error("E_SCENE", "valueDirector.walkShimmerAudit.entityId", `エンティティ "${String(raw.walkShimmerAudit.entityId)}" が存在しません。`);
        } else entityId = raw.walkShimmerAudit.entityId;
      }
      let steps = 6;
      if (raw.walkShimmerAudit.steps !== undefined) {
        if (typeof raw.walkShimmerAudit.steps !== "number" || !Number.isInteger(raw.walkShimmerAudit.steps) || raw.walkShimmerAudit.steps < 1 || raw.walkShimmerAudit.steps > 32) {
          error("E_SCENE", "valueDirector.walkShimmerAudit.steps", "steps は 1..32 の整数で書きます。");
        } else steps = raw.walkShimmerAudit.steps;
      }
      let dxPerStep = 1;
      if (raw.walkShimmerAudit.dxPerStep !== undefined) {
        if (typeof raw.walkShimmerAudit.dxPerStep !== "number" || !Number.isInteger(raw.walkShimmerAudit.dxPerStep) || raw.walkShimmerAudit.dxPerStep === 0 || Math.abs(raw.walkShimmerAudit.dxPerStep) > 4) {
          error("E_SCENE", "valueDirector.walkShimmerAudit.dxPerStep", "dxPerStep は -4..4 の 0 でない整数で書きます。");
        } else dxPerStep = raw.walkShimmerAudit.dxPerStep;
      }
      walkShimmerAudit = { ...(entityId ? { entityId } : {}), steps, dxPerStep };
    }
  }

  return {
    enabled,
    zones,
    hierarchy,
    roleAssignments,
    ...(outlinePolicy ? { outlinePolicy } : {}),
    ...(walkShimmerAudit ? { walkShimmerAudit } : {}),
  };
}
