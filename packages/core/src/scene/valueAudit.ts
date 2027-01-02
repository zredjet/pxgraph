// E2: 4 階調ノタン変換＆空間バリュー階層監査・違反ヒートマップ生成ヘルパー。
// エンティティ所有権マスクと地形マスクを分離してサンプリングし、maxAgainstContrast / allowTempContrast を検証する。

import { rgbToOklch } from "../graph/color";
import type { Issue, Rgba } from "../graph/types";
import { PixelBuffer } from "../render/buffer";
import type {
  CompiledScene,
  ComposeSceneOptions,
  ComposedSceneResult,
  SceneAssetLoader,
  SceneNumberTrack,
} from "./types";
import type {
  CompiledValueDirector,
  CompiledValueZone,
  ValueDirectorAuditResult,
  ValueDirectorRole,
  ValueHierarchyViolation,
  ValueWalkShimmerResult,
} from "./value-types";

const NOTAN_PALETTE: readonly Rgba[] = [
  [24, 22, 34, 255],
  [82, 86, 104, 255],
  [162, 168, 184, 255],
  [238, 240, 244, 255],
];

const ZONE_VISUAL_COLORS: readonly Rgba[] = [
  [66, 135, 245, 255],
  [245, 166, 66, 255],
  [92, 214, 141, 255],
  [196, 114, 245, 255],
  [245, 96, 128, 255],
  [96, 224, 232, 255],
];

/** 4 階調ノタン変換（V1..V4）を生成する。 */
export function renderNotanFrame(src: PixelBuffer): PixelBuffer {
  const out = new PixelBuffer(src.width, src.height);
  for (let i = 0; i < src.width * src.height; i++) {
    const p4 = i * 4;
    if (src.rgba[p4 + 3]! === 0) continue;
    const [L] = rgbToOklch(src.rgba[p4]!, src.rgba[p4 + 1]!, src.rgba[p4 + 2]!);
    const band = L < 0.32 ? 0 : L < 0.54 ? 1 : L < 0.76 ? 2 : 3;
    const c = NOTAN_PALETTE[band]!;
    out.rgba[p4] = c[0];
    out.rgba[p4 + 1] = c[1];
    out.rgba[p4 + 2] = c[2];
    out.rgba[p4 + 3] = 255;
  }
  return out;
}

interface RoleAccumulator {
  sumL: number;
  sumWarmth: number;
  count: number;
  minL: number;
  maxL: number;
}

/** 空間バリュー監査レポート・ノタン・違反ヒートマップ・ゾーン図・警告を構築する。 */
export function evaluateValueDirectorAudit(
  finalFrames: readonly PixelBuffer[],
  director: CompiledValueDirector,
  entityBoxes: ReadonlyArray<{ id: string; role: ValueDirectorRole; dx: number; dy: number; w: number; h: number }>,
  camX: number,
  camY: number,
  tileSize: number,
  lodModifiedPixels: number,
  walkShimmer: ValueWalkShimmerResult | undefined,
  outlineClassFrames: PixelBuffer[] | undefined,
  issues: Issue[],
  resolveZoneAt: (
    director: CompiledValueDirector,
    wx: number,
    wy: number,
    tileSize: number,
    layer: "parallax" | "tilemap" | "foreground",
  ) => CompiledValueZone | undefined,
  entityOwnerMask0?: Int16Array,
  terrainMask0?: Uint8Array,
): ValueDirectorAuditResult {
  const f0 = finalFrames[0]!;
  const w = f0.width;
  const h = f0.height;
  const zoneAcc = new Map<string, RoleAccumulator>();
  const roleAcc = new Map<ValueDirectorRole, RoleAccumulator>();
  const zoneMapVisual = new PixelBuffer(w, h);
  const violationHeatmap = f0.clone();

  const pushAcc = (map: Map<string, RoleAccumulator>, key: string, L: number, warmth: number) => {
    const a = map.get(key);
    if (a) {
      a.sumL += L;
      a.sumWarmth += warmth;
      a.count++;
      if (L < a.minL) a.minL = L;
      if (L > a.maxL) a.maxL = L;
    } else {
      map.set(key, { sumL: L, sumWarmth: warmth, count: 1, minL: L, maxL: L });
    }
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p4 = idx * 4;
      if (f0.rgba[p4 + 3]! === 0) continue;
      const r = f0.rgba[p4]!;
      const g = f0.rgba[p4 + 1]!;
      const b = f0.rgba[p4 + 2]!;
      const [L] = rgbToOklch(r, g, b);
      const warmth = (r - b) / 255;

      const ownerIdx = entityOwnerMask0 ? entityOwnerMask0[idx]! : -1;
      if (ownerIdx >= 0) {
        const eb = entityBoxes[ownerIdx];
        if (eb) pushAcc(roleAcc as unknown as Map<string, RoleAccumulator>, eb.role, L, warmth);
        continue;
      }

      const layerKind: "tilemap" | "parallax" = !terrainMask0 || terrainMask0[idx]! > 0 ? "tilemap" : "parallax";
      const z =
        resolveZoneAt(director, x + camX, y + camY, tileSize, layerKind) ??
        (layerKind === "parallax" ? resolveZoneAt(director, x + camX, y + camY, tileSize, "tilemap") : undefined);
      if (z) {
        pushAcc(zoneAcc, z.id, L, warmth);
        pushAcc(roleAcc as unknown as Map<string, RoleAccumulator>, z.role, L, warmth);
        const vc = ZONE_VISUAL_COLORS[(z.zoneIndex - 1) % ZONE_VISUAL_COLORS.length]!;
        zoneMapVisual.rgba[p4] = vc[0];
        zoneMapVisual.rgba[p4 + 1] = vc[1];
        zoneMapVisual.rgba[p4 + 2] = vc[2];
        zoneMapVisual.rgba[p4 + 3] = 255;
      }
    }
  }

  // マスク未供給時のみ BBox フォールバック
  if (!entityOwnerMask0) {
    for (const eb of entityBoxes) {
      const x0 = Math.max(0, eb.dx);
      const y0 = Math.max(0, eb.dy);
      const x1 = Math.min(w, eb.dx + eb.w);
      const y1 = Math.min(h, eb.dy + eb.h);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const p4 = (y * w + x) * 4;
          if (f0.rgba[p4 + 3]! === 0) continue;
          const r = f0.rgba[p4]!;
          const g = f0.rgba[p4 + 1]!;
          const b = f0.rgba[p4 + 2]!;
          pushAcc(roleAcc as unknown as Map<string, RoleAccumulator>, eb.role, rgbToOklch(r, g, b)[0], (r - b) / 255);
        }
      }
    }
  }

  const zoneMeanL: Record<string, number> = {};
  for (const [k, v] of zoneAcc) zoneMeanL[k] = Math.round((v.sumL / v.count) * 1000) / 1000;
  const roleMeanL: Record<string, number> = {};
  for (const [k, v] of roleAcc) roleMeanL[k] = Math.round((v.sumL / v.count) * 1000) / 1000;

  const violations: ValueHierarchyViolation[] = [];
  const failedRoles = new Set<ValueDirectorRole>();
  for (const rule of director.hierarchy) {
    const sAcc = roleAcc.get(rule.subject);
    const aAcc = roleAcc.get(rule.against);
    if (!sAcc || !aAcc) continue;
    const sL = sAcc.sumL / sAcc.count;
    const aL = aAcc.sumL / aAcc.count;
    const deltaL = Math.abs(sL - aL);
    const tempDelta = Math.abs(sAcc.sumWarmth / sAcc.count - aAcc.sumWarmth / aAcc.count);
    const againstSpread = aAcc.maxL - aAcc.minL;
    const lumaOk = deltaL >= rule.minDeltaL || (rule.allowTempContrast && deltaL >= rule.minDeltaL * 0.7 && tempDelta >= 0.22);
    const spreadOk = rule.maxAgainstContrast === undefined || againstSpread <= rule.maxAgainstContrast;
    const satisfied = lumaOk && spreadOk;
    const prescription = satisfied
      ? undefined
      : !spreadOk
        ? `"${rule.against}" ゾーン内の明度幅 (${againstSpread.toFixed(2)}) が上限 ${rule.maxAgainstContrast} を超えています。detailLod を下げて背景コントラストを圧縮してください。`
        : sL >= aL
          ? `"${rule.against}" ゾーンの valueBand を 1 段下げるか、"${rule.subject}" に明るいリム／ハイライトを追加してください。`
          : `"${rule.against}" ゾーンの valueBand を 1 段上げるか、"${rule.subject}" に暗いシルエット／マントを追加してください。`;
    violations.push({
      subject: rule.subject,
      against: rule.against,
      actualDeltaL: Math.round(deltaL * 1000) / 1000,
      requiredDeltaL: rule.minDeltaL,
      satisfied,
      ...(prescription ? { prescription } : {}),
    });
    if (!satisfied) {
      failedRoles.add(rule.subject);
      issues.push({
        severity: "warning",
        code: "W_VALUE_BUDGET_UNSATISFIED",
        path: "valueDirector.hierarchy",
        message: `役割 "${rule.subject}" と "${rule.against}" のバリュー階層要件を満たしていません（ΔL=${deltaL.toFixed(3)} / 必要=${rule.minDeltaL}）。`,
        hint: prescription,
      });
    }
  }

  for (const eb of entityBoxes) {
    if (!failedRoles.has(eb.role)) continue;
    if (eb.dx + eb.w <= 0 || eb.dx >= w || eb.dy + eb.h <= 0 || eb.dy >= h) continue;
    const x0 = Math.max(0, eb.dx);
    const y0 = Math.max(0, eb.dy);
    const x1 = Math.min(w - 1, eb.dx + eb.w - 1);
    const y1 = Math.min(h - 1, eb.dy + eb.h - 1);
    const paintRed = (px: number, py: number) => {
      const p4 = (py * w + px) * 4;
      violationHeatmap.rgba[p4] = 255;
      violationHeatmap.rgba[p4 + 1] = 48;
      violationHeatmap.rgba[p4 + 2] = 64;
      violationHeatmap.rgba[p4 + 3] = 255;
    };
    for (let x = x0; x <= x1; x++) {
      paintRed(x, y0);
      paintRed(x, y1);
    }
    for (let y = y0; y <= y1; y++) {
      paintRed(x0, y);
      paintRed(x1, y);
    }
  }

  return {
    zoneMeanL,
    roleMeanL,
    violations,
    lodModifiedPixels,
    ...(walkShimmer ? { walkShimmer } : {}),
    notanFrames: finalFrames.map((fr) => renderNotanFrame(fr)),
    violationHeatmap,
    zoneMapVisual,
    ...(outlineClassFrames && outlineClassFrames.length > 0 ? { outlineClassFrames } : {}),
  };
}

function shiftSceneTrack(track: SceneNumberTrack, delta: number): SceneNumberTrack {
  if (track.kind === "const") {
    return { kind: "const", constVal: (track.constVal ?? 0) + delta };
  }
  if (track.kind === "tween") {
    return {
      ...track,
      from: (track.from ?? 0) + delta,
      to: (track.to ?? 0) + delta,
    };
  }
  return {
    kind: "keys",
    keys: (track.keys ?? []).map((k) => ({ ...k, value: k.value + delta })),
  };
}

function markRectMask(mask: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number): void {
  const cx0 = Math.max(0, Math.floor(x0));
  const cy0 = Math.max(0, Math.floor(y0));
  const cx1 = Math.min(w - 1, Math.ceil(x1));
  const cy1 = Math.min(h - 1, Math.ceil(y1));
  for (let y = cy0; y <= cy1; y++) {
    for (let x = cx0; x <= cx1; x++) {
      mask[y * w + x] = 1;
    }
  }
}

/**
 * 固定カメラ・固定時刻 t=0 におけるエンティティ実マルチステップ歩行ちらつき監査。
 * 実際にエンティティを 1..steps 回 dxPerStep ずつ水平移動して再合成し、
 * ポスト LOD 静的背景差分 (staticPostLodDiffPixels) と移動領域外の最終照明済み差分 (litCompositeOutsidePixels) を実測する。
 */
export function evaluateWalkShimmerAudit(
  scene: CompiledScene,
  staticBgBase: PixelBuffer,
  finalFrameBase: PixelBuffer,
  entityBoxes0: ReadonlyArray<{ id: string; role: ValueDirectorRole; dx: number; dy: number; w: number; h: number }>,
  loadAsset: SceneAssetLoader,
  baseOptions: ComposeSceneOptions | undefined,
  composeFn: (scene: CompiledScene, loadAsset: SceneAssetLoader, options?: ComposeSceneOptions) => ComposedSceneResult,
): ValueWalkShimmerResult | undefined {
  const walkCfg = scene.valueDirector?.walkShimmerAudit;
  const targetId = walkCfg?.entityId ?? entityBoxes0[0]?.id;
  if (!targetId) return undefined;
  const targetBox = entityBoxes0.find((b) => b.id === targetId);
  if (!targetBox) return undefined;

  const steps = walkCfg?.steps ?? 4;
  const dxPerStep = walkCfg?.dxPerStep ?? 1;
  const w = staticBgBase.width;
  const h = staticBgBase.height;

  const shadowLen = scene.lighting.shadowLength ?? 0.72;
  const shadowMarginX = scene.lighting.castShadows ? Math.ceil(targetBox.h * 0.72 * shadowLen) + 6 : scene.lighting.contactShadows ? 6 : 0;
  const shadowMarginY = scene.lighting.castShadows ? Math.ceil(targetBox.h * 0.45 * shadowLen) + 8 : scene.lighting.contactShadows ? 8 : 0;
  const bloomMargin = scene.lighting.enabled && scene.lighting.bloom > 0 ? Math.ceil(scene.lighting.bloomRadius) + 2 : 0;
  const bounceMargin =
    scene.lighting.enabled && scene.lighting.mode === "lut" && scene.lighting.lut?.bounceProbe?.enabled
      ? scene.lighting.lut.bounceProbe.cellSize + 2
      : 0;
  const lutClusterMargin =
    scene.lighting.enabled && scene.lighting.mode === "lut" && scene.lighting.lut
      ? Math.min(12, Math.max(0, scene.lighting.lut.wholeShiftMax))
      : 0;
  const padX = Math.max(shadowMarginX, bloomMargin, bounceMargin, lutClusterMargin) + 2;
  const padY = Math.max(shadowMarginY, bloomMargin, bounceMargin, lutClusterMargin) + 2;

  let maxStaticDiff = 0;
  let maxLitOutsideDiff = 0;

  // マルチフレーム＋ループ LUT シーンでは 2 パスヒステリシス差を排除するため、同じ 1 フレーム構成の step 0 基準を実測する
  let baseStaticBg = staticBgBase;
  let baseFinalFrame = finalFrameBase;
  if (scene.canvas.frames > 1) {
    const base1Scene: CompiledScene = { ...scene, canvas: { ...scene.canvas, frames: 1 } };
    let bStatic: PixelBuffer | undefined;
    const bRes = composeFn(base1Scene, loadAsset, {
      ...baseOptions,
      captureValueAudit: false,
      captureMacroAudit: false,
      captureCouplingAudits: false,
      _skipWalkShimmerAudit: true,
      _onStaticBgFrame0: (buf) => {
        bStatic = buf;
      },
    });
    if (bStatic) baseStaticBg = bStatic;
    if (bRes.frames[0]) baseFinalFrame = bRes.frames[0];
  }

  for (let step = 1; step <= steps; step++) {
    const shiftX = step * dxPerStep;
    const shiftedScene: CompiledScene = {
      ...scene,
      canvas: { ...scene.canvas, frames: 1 },
      entities: scene.entities.map((e) => (e.id === targetId ? { ...e, x: shiftSceneTrack(e.x, shiftX) } : e)),
    };
    let stepStaticBg: PixelBuffer | undefined;
    const stepRes = composeFn(shiftedScene, loadAsset, {
      ...baseOptions,
      captureValueAudit: false,
      captureMacroAudit: false,
      captureCouplingAudits: false,
      _skipWalkShimmerAudit: true,
      _onStaticBgFrame0: (buf) => {
        stepStaticBg = buf;
      },
    });

    if (stepStaticBg) {
      let sDiff = 0;
      const n = Math.min(baseStaticBg.rgba.length, stepStaticBg.rgba.length);
      for (let i = 0; i < n; i += 4) {
        if (
          baseStaticBg.rgba[i] !== stepStaticBg.rgba[i] ||
          baseStaticBg.rgba[i + 1] !== stepStaticBg.rgba[i + 1] ||
          baseStaticBg.rgba[i + 2] !== stepStaticBg.rgba[i + 2] ||
          baseStaticBg.rgba[i + 3] !== stepStaticBg.rgba[i + 3]
        ) {
          sDiff++;
        }
      }
      if (sDiff > maxStaticDiff) maxStaticDiff = sDiff;
    }

    const stepFinal = stepRes.frames[0];
    if (stepFinal) {
      const excl = new Uint8Array(w * h);
      markRectMask(excl, w, h, targetBox.dx - padX, targetBox.dy - padY, targetBox.dx + targetBox.w + padX, targetBox.dy + targetBox.h + padY);
      markRectMask(excl, w, h, targetBox.dx + shiftX - padX, targetBox.dy - padY, targetBox.dx + shiftX + targetBox.w + padX, targetBox.dy + targetBox.h + padY);
      if (scene.waterReflection) {
        const wr = scene.waterReflection;
        const wAmp = Math.ceil(wr.waveAmp) + 4;
        const minX = Math.min(targetBox.dx, targetBox.dx + shiftX) - wAmp - 2;
        const maxX = Math.max(targetBox.dx, targetBox.dx + shiftX) + targetBox.w + wAmp + 2;
        markRectMask(excl, w, h, minX, wr.y, maxX, wr.y + wr.height);
      }
      const pol = scene.valueDirector?.outlinePolicy;
      if (pol && pol.crowdMode === "merge" && pol.crowdRadiusPx > 0) {
        const cx0 = targetBox.dx + Math.floor(targetBox.w / 2);
        const cy0 = targetBox.dy + Math.floor(targetBox.h / 2);
        const cx1 = cx0 + shiftX;
        for (const other of entityBoxes0) {
          if (other.id === targetId) continue;
          const ox = other.dx + Math.floor(other.w / 2);
          const oy = other.dy + Math.floor(other.h / 2);
          const d0 = Math.hypot(ox - cx0, oy - cy0) <= pol.crowdRadiusPx;
          const d1 = Math.hypot(ox - cx1, oy - cy0) <= pol.crowdRadiusPx;
          if (d0 !== d1) {
            markRectMask(excl, w, h, other.dx - 2, other.dy - 2, other.dx + other.w + 2, other.dy + other.h + 2);
          }
        }
      }

      let oDiff = 0;
      for (let i = 0; i < w * h; i++) {
        if (excl[i] === 1) continue;
        const p4 = i * 4;
        if (
          baseFinalFrame.rgba[p4] !== stepFinal.rgba[p4] ||
          baseFinalFrame.rgba[p4 + 1] !== stepFinal.rgba[p4 + 1] ||
          baseFinalFrame.rgba[p4 + 2] !== stepFinal.rgba[p4 + 2] ||
          baseFinalFrame.rgba[p4 + 3] !== stepFinal.rgba[p4 + 3]
        ) {
          oDiff++;
        }
      }
      if (oDiff > maxLitOutsideDiff) maxLitOutsideDiff = oDiff;
    }
  }

  return {
    entityId: targetId,
    steps,
    staticPostLodDiffPixels: maxStaticDiff,
    litCompositeOutsidePixels: maxLitOutsideDiff,
    passed: maxStaticDiff === 0 && maxLitOutsideDiff === 0,
  };
}
