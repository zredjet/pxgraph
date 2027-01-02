// D3: 「接点作画＆相互干渉エンジン」（Scene Couplings: immersion / yielding / interleave / scar）。
// 純粋 TS・完全決定論。キャッシュ済みアセットは一切変更せずコピーオンライトで 4ch（albedo/normal/emissive/specular）
// 同期合成と fgMask 保護を行い、要求時のみクロップ済み BEFORE/AFTER/SEAM 監査データを記録する。

import { PixelBuffer } from "../render/buffer";
import {
  applyImmersionToCommand,
  applyScarTo4Ch,
  applyTilemapScars,
  blendRgb,
  compositeIntoBbox,
  evalScarPixel,
  extractPartBuffers,
  extractResidualBuffers,
  resolveEntityWorldAnchor,
  type CouplingDrawCommand,
  type CouplingEntityDraw,
} from "./couplingsScar";
import type {
  CompiledInterleaveCoupling,
  CompiledSceneCoupling,
  CompiledYieldingCoupling,
  SceneCouplingAuditEntry,
} from "./types";

export { applyTilemapScars, type CouplingDrawCommand, type CouplingEntityDraw };

function splitYieldingProp(
  actor: CouplingEntityDraw,
  prop: CouplingEntityDraw,
  c: CompiledYieldingCoupling,
): {
  overlapped: boolean;
  backCmd?: CouplingDrawCommand;
  frontCmd?: CouplingDrawCommand;
  afterCrop?: PixelBuffer;
  seamMask?: PixelBuffer;
  affected: number;
} {
  const w = prop.albedo.width;
  const h = prop.albedo.height;
  const aw = actor.albedo.width;
  const ah = actor.albedo.height;
  // 2D 近接/重なり判定（上下または左右に大きく離れたアクターでは草を割らず、Z 順も維持する）
  const marginX = Math.max(4, c.pushPx);
  const overlapX = actor.dx + aw + marginX > prop.dx && actor.dx - marginX < prop.dx + w;
  const overlapY = actor.dy + ah > prop.dy && actor.dy < prop.dy + h;
  if (!overlapX || !overlapY) {
    return { overlapped: false, affected: 0 };
  }

  const bA = new PixelBuffer(w, h);
  const bN = new PixelBuffer(w, h);
  const bE = new PixelBuffer(w, h);
  const bS = new PixelBuffer(w, h);
  const fA = new PixelBuffer(w, h);
  const fN = new PixelBuffer(w, h);
  const fE = new PixelBuffer(w, h);
  const fS = new PixelBuffer(w, h);
  const seamMask = new PixelBuffer(w, h);

  const actorCx = actor.dx + aw * 0.5;
  const splitY = Math.round(h * 0.5 + c.splitYOffset);
  const stiffFactor = 1 / Math.max(0.25, c.stiffness);
  let affected = 0;

  for (let ly = 0; ly < h; ly++) {
    const isFront = ly >= splitY;
    const heightFactor = Math.max(0, 1 - ly / Math.max(1, h));
    for (let lx = 0; lx < w; lx++) {
      const sIdx = ly * w + lx;
      const sp = sIdx * 4;
      if (prop.albedo.rgba[sp + 3]! === 0) continue;
      // prop.flipX を考慮した実画面座標で距離と押し分け方向を算出
      const wx = prop.dx + (prop.flipX ? w - 1 - lx : lx);
      const distX = wx - actorCx;
      const near = Math.max(0, 1 - Math.abs(distX) / Math.max(6, aw));
      const dir = distX >= 0 ? 1 : -1;
      const push = Math.round(dir * c.pushPx * near * heightFactor * stiffFactor);
      const tx = lx + (prop.flipX ? -push : push);
      if (tx < 0 || tx >= w) continue;
      const dIdx = ly * w + tx;
      const dp = dIdx * 4;

      const tA = isFront ? fA : bA;
      const tN = isFront ? fN : bN;
      const tE = isFront ? fE : bE;
      const tS = isFront ? fS : bS;
      tA.copyPixelFullFrom(prop.albedo, sIdx, dIdx);
      for (let k = 0; k < 4; k++) {
        tN.rgba[dp + k] = prop.normal.rgba[sp + k]!;
        tE.rgba[dp + k] = prop.emissive.rgba[sp + k]!;
        tS.rgba[dp + k] = prop.specular.rgba[sp + k]!;
      }
      if (isFront && c.frontTint) blendRgb(tA.rgba, dp, c.frontTint, 0.25);
      if (push !== 0 || isFront) {
        affected++;
        seamMask.rgba[dp] = isFront ? 128 : 64;
        seamMask.rgba[dp + 1] = isFront ? 240 : 180;
        seamMask.rgba[dp + 2] = 96;
        seamMask.rgba[dp + 3] = 255;
      }
    }
  }

  const backCmd: CouplingDrawCommand = {
    entityId: prop.id,
    sortZ: actor.sortZ,
    sortY: actor.sortY - 0.5,
    order: prop.order,
    entityOrder: prop.order,
    overWater: prop.overWater,
    dx: prop.dx,
    dy: prop.dy,
    flipX: prop.flipX,
    albedo: bA,
    normal: bN,
    emissive: bE,
    specular: bS,
  };
  const frontCmd: CouplingDrawCommand = {
    entityId: prop.id,
    sortZ: actor.sortZ,
    sortY: actor.sortY + 0.5,
    order: prop.order + 0.5,
    entityOrder: prop.order,
    overWater: prop.overWater,
    dx: prop.dx,
    dy: prop.dy,
    flipX: prop.flipX,
    albedo: fA,
    normal: fN,
    emissive: fE,
    specular: fS,
  };
  const afterCrop = compositeIntoBbox(
    [
      { buf: bA, dx: 0, dy: 0, flipX: false },
      { buf: fA, dx: 0, dy: 0, flipX: false },
    ],
    0,
    0,
    w,
    h,
  );
  return { overlapped: true, backCmd, frontCmd, afterCrop, seamMask, affected };
}

function buildInterleaveCommands(
  a: CouplingEntityDraw,
  b: CouplingEntityDraw,
  c: CompiledInterleaveCoupling,
): {
  cmds: CouplingDrawCommand[];
  bbox: readonly [number, number, number, number];
  beforeCrop: PixelBuffer;
  afterCrop: PixelBuffer;
  seamMask: PixelBuffer;
  affected: number;
} {
  const baseZ = Math.max(a.sortZ, b.sortZ);
  const baseY = Math.max(a.sortY, b.sortY) + 0.001;
  const baseOrder = Math.min(a.order, b.order);
  const x0 = Math.min(a.dx, b.dx);
  const y0 = Math.min(a.dy, b.dy);
  const x1 = Math.max(a.dx + a.albedo.width, b.dx + b.albedo.width);
  const y1 = Math.max(a.dy + a.albedo.height, b.dy + b.albedo.height);
  const uw = Math.max(1, x1 - x0);
  const uh = Math.max(1, y1 - y0);
  const seamMask = new PixelBuffer(uw, uh);

  const usedA = new Uint8Array(a.albedo.width * a.albedo.height);
  const usedB = new Uint8Array(b.albedo.width * b.albedo.height);
  const rawLayers: Array<{
    ent: CouplingEntityDraw;
    extracted: { albedo: PixelBuffer; normal: PixelBuffer; emissive: PixelBuffer; specular: PixelBuffer };
  }> = [];

  for (let oi = 0; oi < c.order.length; oi++) {
    const token = c.order[oi]!;
    const dot = token.indexOf(".");
    const entId = dot > 0 ? token.slice(0, dot) : token;
    const partName = dot > 0 ? token.slice(dot + 1) : "";
    const ent = entId === a.id ? a : entId === b.id ? b : undefined;
    if (!ent) continue;
    const usedMask = ent.id === a.id ? usedA : usedB;
    const extracted = partName
      ? extractPartBuffers(ent, partName, usedMask)
      : (() => {
          usedMask.fill(1);
          return {
            albedo: ent.albedo.clone(),
            normal: ent.normal.clone(),
            emissive: ent.emissive.clone(),
            specular: ent.specular.clone(),
          };
        })();
    rawLayers.push({ ent, extracted });
  }

  // order に列挙されなかった残余部位（例: grabbed.cape）を背面側へ保持し、消失を防ぐ
  const resA = extractResidualBuffers(a, usedA);
  const resB = extractResidualBuffers(b, usedB);
  const orderedEntries: Array<{
    ent: CouplingEntityDraw;
    extracted: { albedo: PixelBuffer; normal: PixelBuffer; emissive: PixelBuffer; specular: PixelBuffer };
    isResidual: boolean;
  }> = [];
  if (resA.count > 0) orderedEntries.push({ ent: a, extracted: resA, isResidual: true });
  if (resB.count > 0) orderedEntries.push({ ent: b, extracted: resB, isResidual: true });
  for (const rl of rawLayers) orderedEntries.push({ ...rl, isResidual: false });

  // 相手アクターの先行シルエット（画面空間）を追跡し、実重なり領域にのみ creaseShadow / indentPx を適用
  const seenScreenByEnt = new Map<string, Uint8Array>([
    [a.id, new Uint8Array(uw * uh)],
    [b.id, new Uint8Array(uw * uh)],
  ]);
  const cmds: CouplingDrawCommand[] = [];
  let affected = 0;

  for (let idx = 0; idx < orderedEntries.length; idx++) {
    const { ent, extracted, isResidual } = orderedEntries[idx]!;
    const otherId = ent.id === a.id ? b.id : a.id;
    const otherMask = seenScreenByEnt.get(otherId)!;
    const selfMask = seenScreenByEnt.get(ent.id)!;
    const w = extracted.albedo.width;
    const h = extracted.albedo.height;

    if (!isResidual && (c.creaseShadow || c.indentPx > 0)) {
      // 相手シルエットと実重なり・隣接する画素にのみ接触影＆凹みを刻む
      const srcSnap = c.indentPx > 0 ? extracted.albedo.clone() : null;
      for (let y = 0; y < h; y++) {
        const uy = ent.dy + y - y0;
        if (uy < 0 || uy >= uh) continue;
        for (let x = 0; x < w; x++) {
          const sx = ent.flipX ? w - 1 - x : x;
          const pIdx = y * w + sx;
          const p4 = pIdx * 4;
          if (extracted.albedo.rgba[p4 + 3]! === 0) continue;
          const ux = ent.dx + x - x0;
          if (ux < 0 || ux >= uw) continue;
          const uIdx = uy * uw + ux;
          const overlapsOther = otherMask[uIdx] === 1;
          const touchesOther =
            overlapsOther ||
            (ux > 0 && otherMask[uIdx - 1] === 1) ||
            (ux + 1 < uw && otherMask[uIdx + 1] === 1) ||
            (uy > 0 && otherMask[uIdx - uw] === 1) ||
            (uy + 1 < uh && otherMask[uIdx + uw] === 1);
          if (!touchesOther) continue;

          if (c.creaseShadow) {
            const screenLeftEmpty = x === 0 || (srcSnap ?? extracted.albedo).rgba[(y * w + (ent.flipX ? w - x : x - 1)) * 4 + 3]! === 0;
            const screenTopEmpty = y === 0 || (srcSnap ?? extracted.albedo).rgba[((y - 1) * w + sx) * 4 + 3]! === 0;
            if (overlapsOther || screenLeftEmpty || screenTopEmpty) {
              const weight = overlapsOther && (screenLeftEmpty || screenTopEmpty) ? 0.56 : 0.34;
              blendRgb(extracted.albedo.rgba, p4, c.shadowColor, weight);
              affected++;
              const sp = uIdx * 4;
              seamMask.rgba[sp] = 255;
              seamMask.rgba[sp + 1] = 200;
              seamMask.rgba[sp + 2] = 64;
              seamMask.rgba[sp + 3] = 255;
            }
          }
          if (c.indentPx > 0 && overlapsOther) {
            // indentPx に応じた法線凹み傾斜で食い込み表現を付与（兄弟パーツを引き裂かない）
            if (extracted.normal.rgba[p4 + 3]! > 0) {
              extracted.normal.rgba[p4 + 1] = Math.max(16, extracted.normal.rgba[p4 + 1]! - c.indentPx * 18);
            }
            affected++;
          }
        }
      }
    }

    // 自アクターの画面空間占有を更新
    for (let y = 0; y < h; y++) {
      const uy = ent.dy + y - y0;
      if (uy < 0 || uy >= uh) continue;
      for (let x = 0; x < w; x++) {
        const sx = ent.flipX ? w - 1 - x : x;
        if (extracted.albedo.rgba[(y * w + sx) * 4 + 3]! === 0) continue;
        const ux = ent.dx + x - x0;
        if (ux >= 0 && ux < uw) selfMask[uy * uw + ux] = 1;
      }
    }

    cmds.push({
      entityId: ent.id,
      sortZ: baseZ,
      sortY: baseY,
      order: baseOrder + idx * 0.001,
      entityOrder: ent.order,
      overWater: ent.overWater,
      dx: ent.dx,
      dy: ent.dy,
      flipX: ent.flipX,
      albedo: extracted.albedo,
      normal: extracted.normal,
      emissive: extracted.emissive,
      specular: extracted.specular,
    });
  }

  const beforeCrop = compositeIntoBbox(
    [
      { buf: a.albedo, dx: a.dx, dy: a.dy, flipX: a.flipX },
      { buf: b.albedo, dx: b.dx, dy: b.dy, flipX: b.flipX },
    ],
    x0,
    y0,
    uw,
    uh,
  );
  const afterCrop = compositeIntoBbox(
    cmds.map((cm) => ({ buf: cm.albedo, dx: cm.dx, dy: cm.dy, flipX: cm.flipX })),
    x0,
    y0,
    uw,
    uh,
  );
  return { cmds, bbox: [x0, y0, uw, uh], beforeCrop, afterCrop, seamMask, affected };
}

/**
 * Phase B: エンティティ drawList を couplings[] に従ってコマンド変換・分割・4ch 変形し、
 * ソート済みの最終描画コマンド列を返す（元のキャッシュバッファは絶対に破壊しない）。
 */
export function resolveCoupledEntityCommands(
  entities: readonly CouplingEntityDraw[],
  couplings: readonly CompiledSceneCoupling[],
  frameIndex: number,
  t: number,
  camY: number,
  audits?: SceneCouplingAuditEntry[],
): CouplingDrawCommand[] {
  const byId = new Map<string, CouplingEntityDraw>();
  for (const e of entities) byId.set(e.id, e);

  // エンティティごとにコマンド配列を管理（yielding/interleave 後のコマンドへも immersion/scar を重ね掛け可能）
  const commandsByEntity = new Map<string, CouplingDrawCommand[]>();
  for (const e of entities) {
    commandsByEntity.set(e.id, [
      {
        entityId: e.id,
        sortZ: e.sortZ,
        sortY: e.sortY,
        order: e.order,
        entityOrder: e.order,
        overWater: e.overWater,
        dx: e.dx,
        dy: e.dy,
        flipX: e.flipX,
        albedo: e.albedo,
        normal: e.normal,
        emissive: e.emissive,
        specular: e.specular,
      },
    ]);
  }

  // 1. yielding（前後 2 コマンド Z 分割＋押し分け）
  for (const c of couplings) {
    if (c.type !== "yielding") continue;
    const actor = byId.get(c.actor);
    const prop = byId.get(c.prop);
    if (!actor || !prop) continue;
    const res = splitYieldingProp(actor, prop, c);
    if (!res.overlapped || !res.backCmd || !res.frontCmd) continue;
    commandsByEntity.set(prop.id, [res.backCmd, res.frontCmd]);
    if (audits && res.affected > 0 && res.afterCrop && res.seamMask) {
      audits.push({
        id: c.id,
        type: "yielding",
        frame: frameIndex,
        bbox: [prop.dx, prop.dy, prop.albedo.width, prop.albedo.height],
        affectedPixels: res.affected,
        beforeCrop: prop.albedo.clone(),
        afterCrop: res.afterCrop,
        seamMaskCrop: res.seamMask,
      });
    }
  }

  // 2. interleave（2 エンティティ部位交互合成）
  for (const c of couplings) {
    if (c.type !== "interleave") continue;
    const a = byId.get(c.actorA);
    const b = byId.get(c.actorB);
    if (!a || !b) continue;
    const res = buildInterleaveCommands(a, b, c);
    if (res.cmds.length > 0) {
      commandsByEntity.set(a.id, res.cmds.filter((cm) => cm.entityId === a.id));
      commandsByEntity.set(b.id, res.cmds.filter((cm) => cm.entityId === b.id));
      if (audits && res.affected > 0) {
        audits.push({
          id: c.id,
          type: "interleave",
          frame: frameIndex,
          bbox: res.bbox,
          affectedPixels: res.affected,
          beforeCrop: res.beforeCrop,
          afterCrop: res.afterCrop,
          seamMaskCrop: res.seamMask,
        });
      }
    }
  }

  // 3. immersion（4ch 水面屈折＋メニスカス＋rippleWidth＋fgMask 保護）
  for (const c of couplings) {
    if (c.type !== "immersion") continue;
    const list = commandsByEntity.get(c.entity);
    if (!list || list.length === 0) continue;
    const nextList: CouplingDrawCommand[] = [];
    let totalAff = 0;
    let firstBefore: PixelBuffer | null = null;
    let firstAfter: PixelBuffer | null = null;
    let firstSeam: PixelBuffer | null = null;
    for (const cm of list) {
      const { cmd, seamMask, affected } = applyImmersionToCommand(cm, c, t, camY);
      nextList.push(cmd);
      if (affected > 0 && !firstBefore) {
        firstBefore = cm.albedo.clone();
        firstAfter = cmd.albedo.clone();
        firstSeam = seamMask;
      }
      totalAff += affected;
    }
    commandsByEntity.set(c.entity, nextList);
    if (audits && totalAff > 0 && firstBefore && firstAfter && firstSeam) {
      const cm0 = nextList[0]!;
      audits.push({
        id: c.id,
        type: "immersion",
        frame: frameIndex,
        bbox: [cm0.dx, cm0.dy, cm0.albedo.width, cm0.albedo.height],
        affectedPixels: totalAff,
        beforeCrop: firstBefore,
        afterCrop: firstAfter,
        seamMaskCrop: firstSeam,
      });
    }
  }

  // 4. entity 対象 scar（対象エンティティの全コマンドのシルエット内限定 4ch 傷）
  for (const c of couplings) {
    if (c.type !== "scar" || c.target === "tilemap") continue;
    if (c.frames && (frameIndex < c.frames[0] || frameIndex > c.frames[1])) continue;
    const srcEnt = byId.get(c.source);
    const list = commandsByEntity.get(c.target);
    if (!srcEnt || !list || list.length === 0) continue;

    const [wx, wy] = resolveEntityWorldAnchor(srcEnt, c.socket);
    const r = Math.max(1, Math.round(c.radius));
    const nextList: CouplingDrawCommand[] = [];
    let totalAff = 0;
    let firstBefore: PixelBuffer | null = null;
    let firstAfter: PixelBuffer | null = null;
    let firstSeam: PixelBuffer | null = null;

    for (const base of list) {
      const cmd: CouplingDrawCommand = {
        ...base,
        albedo: base.albedo.clone(),
        normal: base.normal.clone(),
        emissive: base.emissive.clone(),
        specular: base.specular.clone(),
      };
      const lx0 = wx - cmd.dx;
      const ly0 = wy - cmd.dy;
      const beforeCrop: PixelBuffer | null = audits && !firstBefore ? cmd.albedo.clone() : null;
      const seamMask: PixelBuffer | null = audits && !firstSeam ? new PixelBuffer(cmd.albedo.width, cmd.albedo.height) : null;
      let affected = 0;

      for (let ly = 0; ly < cmd.albedo.height; ly++) {
        for (let lx = 0; lx < cmd.albedo.width; lx++) {
          const sx = cmd.flipX ? cmd.albedo.width - 1 - lx : lx;
          const idx = ly * cmd.albedo.width + sx;
          const p4 = idx * 4;
          if (cmd.albedo.rgba[p4 + 3]! === 0) continue;
          const hit = evalScarPixel(c, lx - lx0, ly - ly0, r);
          if (hit <= 0.01) continue;
          applyScarTo4Ch(c, hit, p4, cmd.albedo, cmd.normal, cmd.emissive, cmd.specular);
          affected++;
          if (seamMask) {
            seamMask.rgba[p4] = 255;
            seamMask.rgba[p4 + 1] = 84;
            seamMask.rgba[p4 + 2] = 84;
            seamMask.rgba[p4 + 3] = 255;
          }
        }
      }
      if (affected > 0 && beforeCrop && seamMask) {
        firstBefore = beforeCrop;
        firstAfter = cmd.albedo.clone();
        firstSeam = seamMask;
      }
      totalAff += affected;
      nextList.push(cmd);
    }
    commandsByEntity.set(c.target, nextList);
    if (audits && totalAff > 0 && firstBefore && firstAfter && firstSeam) {
      const cm0 = nextList[0]!;
      audits.push({
        id: c.id,
        type: "scar",
        frame: frameIndex,
        bbox: [cm0.dx, cm0.dy, cm0.albedo.width, cm0.albedo.height],
        affectedPixels: totalAff,
        beforeCrop: firstBefore,
        afterCrop: firstAfter,
        seamMaskCrop: firstSeam,
      });
    }
  }

  // 5. 全エンティティコマンドを統合して Z → Y → order ソート
  const allCmds: CouplingDrawCommand[] = [];
  for (const list of commandsByEntity.values()) {
    for (const cm of list) allCmds.push(cm);
  }
  allCmds.sort((a, b) => a.sortZ - b.sortZ || a.sortY - b.sortY || a.order - b.order);
  return allCmds;
}
