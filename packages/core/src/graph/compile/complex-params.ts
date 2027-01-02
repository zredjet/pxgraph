// 構造化パラメータ（layers / events / voxelShapes / sdfShapes / pixels）のコンパイラ。

import { ExprError, compileColorExpr, type PaletteTypeLookup, type ParamTypeLookup } from "../expr";
import { suggest } from "../suggest";
import type {
  CompiledEventDef,
  CompiledLayerSpec,
  CompiledPixelPatchItem,
  CompiledRamp,
  CompiledRigBone,
  CompiledSdfShape,
  CompiledVoxelShape,
  JsonPrimitive,
  JsonValue,
  LayerBlendMode,
  LayerDitherMode,
  Point2D,
  Rgba,
  SdfOp,
  SdfPrimitiveKind,
  ValueResolver,
  Vec2,
  VoxelPatternKind,
  VoxelPrimitiveKind,
} from "../types";
import { compileAnimated, compileBoolValue, compileNumAtom, compileVec2Value, compileVec3Value } from "./atoms";
import {
  EVENT_KEYS,
  LAYER_DITHER_MODES,
  LAYER_MODES,
  SDF_KINDS,
  SDF_OPS,
  SDF_SHAPE_KEYS,
  VOXEL_KINDS,
  VOXEL_PATTERNS,
  VOXEL_SHAPE_KEYS,
  emitExprWarnings,
  isObj,
  type CompileIssueFn,
} from "./constants";

export function compileLayersParam(
  raw: JsonValue | undefined,
  path: string,
  nodeIds: ReadonlySet<string>,
  rig: ReadonlyMap<string, CompiledRigBone>,
  paramLookup: ParamTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  error: CompileIssueFn,
): CompiledLayerSpec[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    error("E_TYPE", path, "layers には 1 つ以上のノード ID 配列が必要です。", '例: "layers": ["body", "eyes"]');
    return [];
  }
  const out: CompiledLayerSpec[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]!;
    const itemPath = `${path}[${i}]`;
    if (typeof item === "string") {
      if (!nodeIds.has(item)) {
        const cand = suggest(item, nodeIds);
        error("E_REF", itemPath, `存在しないノード "${item}" へ接続しています。`, cand ? `"${cand}" の打ち間違いですか？` : `定義済みノード: ${[...nodeIds].join(", ")}`);
        continue;
      }
      out.push({ in: item, mode: "normal", offset: () => [0, 0], visible: () => true });
    } else if (isObj(item)) {
      const allowed = new Set([
        "in",
        "part",
        "mode",
        "offset",
        "bone",
        "rotateWithBone",
        "pivot",
        "visible",
        "opacity",
        "dither",
        "snapToPalette",
      ]);
      for (const k of Object.keys(item)) {
        if (!allowed.has(k)) {
          const cand = suggest(k, allowed);
          error(
            "E_UNKNOWN_KEY",
            `${itemPath}.${k}`,
            `レイヤー指定に未知のキー "${k}" があります。`,
            cand ? `"${cand}" の打ち間違いですか？` : `使えるキー: ${[...allowed].join(", ")}`,
          );
        }
      }
      if (typeof item.in !== "string" || !nodeIds.has(item.in)) {
        const cand = typeof item.in === "string" ? suggest(item.in, nodeIds) : null;
        error("E_REF", `${itemPath}.in`, `レイヤーの接続先 "${String(item.in)}" が存在しません。`, cand ? `"${cand}" の打ち間違いですか？` : "有効なノード ID を指定する。");
        continue;
      }
      let mode: LayerBlendMode = "normal";
      if (item.mode !== undefined) {
        if (typeof item.mode !== "string" || !LAYER_MODES.has(item.mode as LayerBlendMode)) {
          error("E_TYPE", `${itemPath}.mode`, `未知の合成モード "${String(item.mode)}" です。`, `${[...LAYER_MODES].join(" / ")} のいずれかを指定する。`);
        } else {
          mode = item.mode as LayerBlendMode;
        }
      }
      let boneName: string | undefined;
      if (item.bone !== undefined) {
        if (typeof item.bone !== "string" || !rig.has(item.bone)) {
          const cand = typeof item.bone === "string" ? suggest(item.bone, rig.keys()) : null;
          error(
            "E_RIG",
            `${itemPath}.bone`,
            `存在しないボーン "${String(item.bone)}" を参照しています。`,
            cand ? `"${cand}" の打ち間違いですか？` : `定義済み rig ボーン: ${[...rig.keys()].join(", ") || "(なし)"}`,
          );
        } else {
          boneName = item.bone;
          usedVars.add(`rig_${boneName}_x`);
          usedVars.add(`rig_${boneName}_y`);
          usedVars.add(`rig_${boneName}_angle`);
        }
      }
      let localOffsetFn: ValueResolver<Vec2> = () => [0, 0];
      if (item.offset !== undefined) {
        localOffsetFn = compileVec2Value(item.offset, `${itemPath}.offset`, true, paramLookup, usedParams, usedVars, error);
      }
      const rotateWithBone = item.rotateWithBone !== false;
      let layerPivotFn: ValueResolver<Vec2> | undefined;
      if (item.pivot !== undefined) {
        layerPivotFn = compileVec2Value(item.pivot, `${itemPath}.pivot`, true, paramLookup, usedParams, usedVars, error);
      }
      const offsetFn: ValueResolver<Vec2> = boneName
        ? (ctx) => {
            const [ox, oy] = localOffsetFn(ctx);
            const bx = ctx.vars.get(`rig_${boneName}_x`) ?? 0;
            const by = ctx.vars.get(`rig_${boneName}_y`) ?? 0;
            return [ox + bx, oy + by];
          }
        : localOffsetFn;
      const angleFn: ValueResolver<number> | undefined =
        boneName && rotateWithBone ? (ctx) => ctx.vars.get(`rig_${boneName}_angle`) ?? 0 : undefined;
      const pivotFn: ValueResolver<Vec2> | undefined = layerPivotFn ?? (boneName ? rig.get(boneName)?.pivot : undefined);
      const visibleFn = compileBoolValue(item.visible, true, `${itemPath}.visible`, true, paramLookup, usedParams, usedVars, error);
      let opacityFn: ValueResolver<number> | undefined;
      if (item.opacity !== undefined) {
        opacityFn = compileNumAtom(item.opacity, `${itemPath}.opacity`, true, paramLookup, usedParams, usedVars, error);
      }
      let dither: LayerDitherMode | undefined;
      if (item.dither !== undefined) {
        if (typeof item.dither !== "string" || !LAYER_DITHER_MODES.has(item.dither as LayerDitherMode)) {
          error(
            "E_TYPE",
            `${itemPath}.dither`,
            `未知のレイヤーディザ "${String(item.dither)}" です。`,
            `${[...LAYER_DITHER_MODES].join(" / ")} のいずれかを指定する。`,
          );
        } else {
          dither = item.dither as LayerDitherMode;
        }
      }
      let snapToPalette: boolean | undefined;
      if (item.snapToPalette !== undefined) {
        if (typeof item.snapToPalette !== "boolean") {
          error("E_TYPE", `${itemPath}.snapToPalette`, "layers[].snapToPalette は true / false で書きます。");
        } else {
          snapToPalette = item.snapToPalette;
        }
      }
      let partName: string | undefined;
      if (item.part !== undefined) {
        if (typeof item.part !== "string" || item.part.trim() === "") {
          error("E_TYPE", `${itemPath}.part`, "layers[].part は空でない部位名文字列で書きます。");
        } else {
          partName = item.part.trim();
        }
      }
      out.push({
        in: item.in,
        ...(partName ? { part: partName } : {}),
        mode,
        offset: offsetFn,
        visible: visibleFn,
        ...(angleFn ? { angle: angleFn } : {}),
        ...(pivotFn ? { pivot: pivotFn } : {}),
        ...(opacityFn ? { opacity: opacityFn } : {}),
        ...(dither ? { dither } : {}),
        ...(snapToPalette !== undefined ? { snapToPalette } : {}),
      });
    } else {
      error("E_TYPE", itemPath, 'layers の要素はノード ID 文字列か { "in": "id", "mode": ..., "bone": ..., "visible": ... } で書きます。');
    }
  }
  return out;
}

export function parseEventsList(
  raw: JsonValue,
  path: string,
  maxFrames: number,
  error: CompileIssueFn,
): CompiledEventDef[] {
  if (!Array.isArray(raw)) {
    error("E_EVENT", path, 'events は [{ "frame": 2, "name": "sfx_slash", "socket"?: "handR" }] の配列で書きます。');
    return [];
  }
  const out: CompiledEventDef[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const ePath = `${path}[${i}]`;
    if (!isObj(item)) {
      error("E_EVENT", ePath, "各イベントはオブジェクトで書きます。");
      continue;
    }
    for (const k of Object.keys(item)) {
      if (!EVENT_KEYS.has(k)) {
        error("E_UNKNOWN_KEY", `${ePath}.${k}`, `イベントに未知のキー "${k}" があります。`, "使えるキー: frame, name, socket, params");
      }
    }
    if (typeof item.frame !== "number" || !Number.isInteger(item.frame) || item.frame < 0 || item.frame >= Math.max(1, maxFrames)) {
      error("E_EVENT", `${ePath}.frame`, `frame は 0〜${Math.max(0, maxFrames - 1)} の整数で指定してください。`);
      continue;
    }
    if (typeof item.name !== "string" || item.name.trim().length === 0) {
      error("E_EVENT", `${ePath}.name`, "イベント名 name は非空文字列で指定してください。", '例: "sfx_slash", "footstep", "hitstop"');
      continue;
    }
    let socket: string | undefined;
    if (item.socket !== undefined) {
      if (typeof item.socket !== "string" || item.socket.trim().length === 0) {
        error("E_EVENT", `${ePath}.socket`, "socket はソケット名文字列で指定してください。");
      } else {
        socket = item.socket.trim();
      }
    }
    let evParams: Record<string, JsonPrimitive> | undefined;
    if (item.params !== undefined) {
      if (!isObj(item.params)) {
        error("E_EVENT", `${ePath}.params`, "events.*.params はキーとプリミティブ値のオブジェクトで書きます。");
      } else {
        evParams = {};
        for (const [pk, pv] of Object.entries(item.params)) {
          if (pv === null || typeof pv === "string" || typeof pv === "number" || typeof pv === "boolean") {
            evParams[pk] = pv;
          } else {
            error("E_EVENT", `${ePath}.params.${pk}`, "イベントパラメータ値は数値・文字列・真偽値・null で書きます。");
          }
        }
      }
    }
    out.push({
      frame: item.frame,
      name: item.name.trim(),
      ...(socket ? { socket } : {}),
      ...(evParams ? { params: evParams } : {}),
    });
  }
  out.sort((a, b) => a.frame - b.frame || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return out;
}

export function compileVoxelShapesList(
  raw: JsonValue,
  path: string,
  paramLookup: ParamTypeLookup,
  paletteLookup: PaletteTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  usedPalette: Set<string>,
  error: CompileIssueFn,
): CompiledVoxelShape[] {
  if (!Array.isArray(raw)) {
    error("E_TYPE", path, 'voxels は [{ "kind": "box", "pos": [0,0,0], "size": [10,6,14], "ramp": "@armor" }] の配列で書きます。');
    return [];
  }
  const out: CompiledVoxelShape[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const sPath = `${path}[${i}]`;
    if (!isObj(item)) {
      error("E_TYPE", sPath, "各 3D 形状はオブジェクトで書きます。");
      continue;
    }
    for (const k of Object.keys(item)) {
      if (!VOXEL_SHAPE_KEYS.has(k)) {
        error("E_UNKNOWN_KEY", `${sPath}.${k}`, `3D 形状に未知のキー "${k}" があります。`, `使えるキー: ${[...VOXEL_SHAPE_KEYS].join(", ")}`);
      }
    }
    const kindRaw = item.kind ?? "box";
    if (typeof kindRaw !== "string" || !VOXEL_KINDS.has(kindRaw as VoxelPrimitiveKind)) {
      error("E_TYPE", `${sPath}.kind`, `未知の 3D 形状種別 ${JSON.stringify(kindRaw)} です。`, `指定可能: ${[...VOXEL_KINDS].join(", ")}`);
      continue;
    }
    const kind = kindRaw as VoxelPrimitiveKind;
    const posFn = compileVec3Value(item.pos, [0, 0, 0], `${sPath}.pos`, paramLookup, usedParams, usedVars, error);
    const sizeFn = compileVec3Value(item.size, [8, 8, 8], `${sPath}.size`, paramLookup, usedParams, usedVars, error);
    const rotFn = compileVec3Value(item.rot, [0, 0, 0], `${sPath}.rot`, paramLookup, usedParams, usedVars, error);

    const rampId = 0;
    let rampObj: CompiledRamp | null = null;
    if (item.ramp !== undefined) {
      if (typeof item.ramp !== "string" || !item.ramp.startsWith("@")) {
        error("E_TYPE", `${sPath}.ramp`, 'ramp は "@armor" のように @ 付きパレットランプ名で書きます。');
      } else {
        const rName = item.ramp.slice(1);
        const rKind = paletteLookup.getPaletteKind(rName);
        if (rKind !== "ramp") {
          const cand = suggest(rName, paletteLookup.allPaletteNames());
          error("E_PALETTE", `${sPath}.ramp`, `ランプ "@${rName}" が palette に定義されていません。`, cand ? `"@${cand}" ですか？` : undefined);
        } else {
          usedPalette.add(rName);
          rampObj = { id: 0, name: rName, colors: [] };
        }
      }
    }

    let colorFn: ValueResolver<Rgba | null> = () => null;
    if (item.color !== undefined && item.color !== null) {
      if (typeof item.color !== "string") {
        error("E_TYPE", `${sPath}.color`, 'color は "#rrggbb" や "@ink" 等の色文字列で書きます。');
      } else {
        try {
          const ce = compileColorExpr(item.color, paramLookup, paletteLookup, true);
          emitExprWarnings(ce.warnings, `${sPath}.color`, paramLookup);
          for (const p of ce.usedParams) {
            if (p.startsWith("var:")) usedVars.add(p.slice(4));
            else usedParams.add(p);
          }
          for (const pl of ce.usedPalette) usedPalette.add(pl);
          colorFn = ce.eval;
        } catch (e) {
          const ee = e instanceof ExprError ? e : new ExprError(String(e));
          error("E_EXPR", `${sPath}.color`, ee.message, ee.hint);
        }
      }
    }

    const emissive = typeof item.emissive === "number" && Number.isFinite(item.emissive) ? Math.max(0, Math.min(255, Math.round(item.emissive))) : 0;
    const specular = typeof item.specular === "number" && Number.isFinite(item.specular) ? Math.max(0, Math.min(255, Math.round(item.specular))) : 0;
    const subtract = item.subtract === true;

    let pattern: VoxelPatternKind = "none";
    if (item.pattern !== undefined) {
      if (typeof item.pattern !== "string" || !VOXEL_PATTERNS.has(item.pattern as VoxelPatternKind)) {
        const cand = typeof item.pattern === "string" ? suggest(item.pattern, VOXEL_PATTERNS) : null;
        error(
          "E_TYPE",
          `${sPath}.pattern`,
          `未知の 3D 表面パターン ${JSON.stringify(item.pattern)} です。`,
          cand ? `"${cand}" ですか？ 候補: ${[...VOXEL_PATTERNS].join(" | ")}` : `候補: ${[...VOXEL_PATTERNS].join(" | ")}`,
        );
      } else {
        pattern = item.pattern as VoxelPatternKind;
      }
    }
    const patternScale =
      typeof item.patternScale === "number" && Number.isFinite(item.patternScale) && item.patternScale > 0
        ? Math.max(0.25, Math.min(6, item.patternScale))
        : 1;

    out.push({
      kind,
      pos: posFn,
      size: sizeFn,
      rot: rotFn,
      rampId,
      ramp: rampObj,
      color: colorFn,
      emissive,
      specular,
      subtract,
      pattern,
      patternScale,
    });
  }
  return out;
}

export function compileSdfShapesList(
  raw: JsonValue,
  path: string,
  paramLookup: ParamTypeLookup,
  paletteLookup: PaletteTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  usedPalette: Set<string>,
  error: CompileIssueFn,
): CompiledSdfShape[] {
  if (!Array.isArray(raw)) {
    error("E_TYPE", path, 'shapes は [{ "kind": "circle", "pos": [16, 16], "r": 8 }] の配列で書きます。');
    return [];
  }
  const numOr = (val: JsonValue | undefined, fallback: number, subPath: string): ValueResolver<number> => {
    if (val === undefined) return () => fallback;
    return compileAnimated<number>(
      val,
      subPath,
      true,
      (v, sp, allowTime) => compileNumAtom(v, sp, allowTime, paramLookup, usedParams, usedVars, error),
      (a, b, u) => a + (b - a) * u,
      paramLookup,
      usedParams,
      usedVars,
      error,
    );
  };
  const vec2Or = (val: JsonValue | undefined, fallback: Vec2, subPath: string): ValueResolver<Vec2> => {
    if (val === undefined) return () => fallback;
    return compileVec2Value(val, subPath, true, paramLookup, usedParams, usedVars, error);
  };

  const out: CompiledSdfShape[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const sPath = `${path}[${i}]`;
    if (!isObj(item)) {
      error("E_TYPE", sPath, "各 SDF 形状はオブジェクトで書きます。");
      continue;
    }
    for (const k of Object.keys(item)) {
      if (!SDF_SHAPE_KEYS.has(k)) {
        error("E_UNKNOWN_KEY", `${sPath}.${k}`, `SDF 形状に未知のキー "${k}" があります。`, `使えるキー: ${[...SDF_SHAPE_KEYS].join(", ")}`);
      }
    }
    const kindRaw = item.kind ?? "circle";
    if (typeof kindRaw !== "string" || !SDF_KINDS.has(kindRaw as SdfPrimitiveKind)) {
      const cand = typeof kindRaw === "string" ? suggest(kindRaw, SDF_KINDS) : null;
      error(
        "E_TYPE",
        `${sPath}.kind`,
        `未知の SDF 形状種別 ${JSON.stringify(kindRaw)} です。`,
        cand ? `"${cand}" ですか？ 候補: ${[...SDF_KINDS].join(" | ")}` : `候補: ${[...SDF_KINDS].join(" | ")}`,
      );
      continue;
    }
    const kind = kindRaw as SdfPrimitiveKind;

    const opRaw = item.op ?? "union";
    let op: SdfOp = "union";
    if (typeof opRaw !== "string" || !SDF_OPS.has(opRaw as SdfOp)) {
      const cand = typeof opRaw === "string" ? suggest(opRaw, SDF_OPS) : null;
      error(
        "E_TYPE",
        `${sPath}.op`,
        `未知の SDF 演算子 ${JSON.stringify(opRaw)} です。`,
        cand ? `"${cand}" ですか？ 候補: ${[...SDF_OPS].join(" | ")}` : `候補: ${[...SDF_OPS].join(" | ")}`,
      );
    } else {
      op = opRaw as SdfOp;
    }

    const smoothK = numOr(item.smoothK, 2.5, `${sPath}.smoothK`);
    const pos = vec2Or(item.pos, [16, 16], `${sPath}.pos`);
    const to = vec2Or(item.to, [24, 16], `${sPath}.to`);
    const size = vec2Or(item.size, [10, 10], `${sPath}.size`);
    const r = numOr(item.r, 6, `${sPath}.r`);
    const r2 = numOr(item.r2, 2.5, `${sPath}.r2`);
    const angle = numOr(item.angle, 0, `${sPath}.angle`);
    const cutOffset = vec2Or(item.cutOffset, [3, -2], `${sPath}.cutOffset`);
    const onion = numOr(item.onion, 0, `${sPath}.onion`);
    const spikes =
      typeof item.spikes === "number" && Number.isFinite(item.spikes) ? Math.max(3, Math.min(12, Math.round(item.spikes))) : 5;

    let points: ValueResolver<Point2D>[] | undefined;
    if (item.points !== undefined) {
      if (!Array.isArray(item.points) || item.points.length < 3) {
        error("E_TYPE", `${sPath}.points`, "polygon の points には 3 点以上の [x, y] 配列が必要です。");
      } else {
        points = [];
        for (let pi = 0; pi < item.points.length; pi++) {
          const pt = item.points[pi];
          const ptPath = `${sPath}.points[${pi}]`;
          if (!Array.isArray(pt) || pt.length !== 2) {
            error("E_TYPE", ptPath, "各頂点は [x, y] の 2 要素配列で書きます。");
            continue;
          }
          const xFn = compileNumAtom(pt[0]!, `${ptPath}[0]`, true, paramLookup, usedParams, usedVars, error);
          const yFn = compileNumAtom(pt[1]!, `${ptPath}[1]`, true, paramLookup, usedParams, usedVars, error);
          points.push((ctx) => ({ x: xFn(ctx), y: yFn(ctx) }));
        }
      }
    }

    let rampObj: CompiledRamp | null = null;
    if (item.ramp !== undefined && item.ramp !== "") {
      if (typeof item.ramp !== "string" || !item.ramp.startsWith("@")) {
        error("E_TYPE", `${sPath}.ramp`, 'ramp は "@gold" のように @ 付きパレットランプ名で書きます。');
      } else {
        const rName = item.ramp.slice(1);
        if (paletteLookup.getPaletteKind(rName) !== "ramp") {
          const cand = suggest(rName, paletteLookup.allPaletteNames());
          error("E_PALETTE", `${sPath}.ramp`, `ランプ "@${rName}" が palette に定義されていません。`, cand ? `"@${cand}" ですか？` : undefined);
        } else {
          usedPalette.add(rName);
          rampObj = { id: 0, name: rName, colors: [] };
        }
      }
    }

    out.push({
      kind,
      op,
      smoothK,
      pos,
      to,
      size,
      r,
      r2,
      angle,
      ...(points ? { points } : {}),
      spikes,
      cutOffset,
      onion,
      ramp: rampObj,
    });
  }
  return out;
}

export function compilePixelList(
  raw: JsonValue,
  path: string,
  paramLookup: ParamTypeLookup,
  paletteLookup: PaletteTypeLookup,
  usedParams: Set<string>,
  usedVars: Set<string>,
  usedPalette: Set<string>,
  error: CompileIssueFn,
): CompiledPixelPatchItem[] {
  if (!Array.isArray(raw)) {
    error("E_TYPE", path, "pixels は [[x, y, color], ...] の配列で書きます。");
    return [];
  }
  const out: CompiledPixelPatchItem[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    const ePath = `${path}[${i}]`;
    if (!Array.isArray(entry) || entry.length !== 3) {
      error("E_TYPE", ePath, "各画素指定は [x, y, color] の 3 要素配列で書きます（消去は color に null）。");
      continue;
    }
    const xFn = compileNumAtom(entry[0]!, `${ePath}[0]`, true, paramLookup, usedParams, usedVars, error);
    const yFn = compileNumAtom(entry[1]!, `${ePath}[1]`, true, paramLookup, usedParams, usedVars, error);
    const cRaw = entry[2];
    let cFn: ValueResolver<Rgba | null>;
    if (cRaw === null || cRaw === "transparent") {
      cFn = () => null;
    } else if (typeof cRaw === "string") {
      try {
        const ce = compileColorExpr(cRaw, paramLookup, paletteLookup, true);
        emitExprWarnings(ce.warnings, `${ePath}[2]`, paramLookup);
        for (const p of ce.usedParams) {
          if (p.startsWith("var:")) usedVars.add(p.slice(4));
          else usedParams.add(p);
        }
        for (const pl of ce.usedPalette) usedPalette.add(pl);
        cFn = ce.eval;
      } catch (e) {
        const ee = e instanceof ExprError ? e : new ExprError(String(e));
        error("E_EXPR", `${ePath}[2]`, ee.message, ee.hint);
        continue;
      }
    } else {
      error("E_TYPE", `${ePath}[2]`, '色は文字列（"#ffffff", "@ink", "@ramp[2]"）または null（消去）で書きます。');
      continue;
    }
    out.push({ x: xFn, y: yFn, color: cFn, rampId: 0 });
  }
  return out;
}
