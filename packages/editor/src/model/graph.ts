// グラフ本文の解析・コンパイル・フレーム描画・パレット/ノード情報抽出。

import {
  NODE_MAP,
  autoLayout,
  compileGraphText,
  formatHexColor,
  parseJson,
  renderFrameAllNodes,
  renderGraph,
  type CompiledGraph,
  type DecodedImage,
  type Direction4,
  type Issue,
  type JsonObject,
  type JsonValue,
  type LookPreset,
  type PixelBuffer,
  type RenderResult,
} from "@pxgraph/core";

export interface PaletteChip {
  /** `"@ink"` や `"@gem[2]"` のように pixel.patch や色欄へそのまま書けるトークン。 */
  token: string;
  /** 解決済みの #rrggbb(aa) 色。 */
  hex: string;
  label: string;
}

export interface RawPaletteItem {
  name: string;
  kind: "color" | "rampArray" | "rampExpr";
  raw: JsonValue;
  resolvedHexes: string[];
}

export interface RawNodeInfo {
  id: string;
  type: string;
  raw: JsonObject;
  disabled: boolean;
  inputs: Record<string, string>;
  layers: Array<{
    index: number;
    in: string;
    mode: string;
    offset?: JsonValue;
    visible?: JsonValue;
  }>;
}

export interface RawGroupInfo {
  id: string;
  label: string;
  color?: string;
  nodes: string[];
  collapsed: boolean;
}

export interface GraphModel {
  raw: JsonObject | null;
  description: string;
  compiled: CompiledGraph | null;
  compileIssues: Issue[];
  render: RenderResult | null;
  clipNames: string[];
  variantNames: string[];
  directions: Direction4[];
  groups: RawGroupInfo[];
  parts: string[];
  /** 部品名 -> 宣言された入力ポート名配列（コンパイル失敗時も raw / extends からフォールバック解決）。 */
  partInputs: Record<string, string[]>;
  /** ローカル JSON 自身に `canvas.frames` が定義されているか（または非継承グラフか）。 */
  canEditLocalFrameDurations: boolean;
  /** 表示中の全ノード（JSON 記述順）。 */
  rawNodes: RawNodeInfo[];
  /** `layout` に固定された座標 + 自動配置座標。 */
  positions: Record<string, [number, number]>;
  paletteItems: RawPaletteItem[];
  paletteChips: PaletteChip[];
}

function asObj(v: JsonValue | undefined): JsonObject | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? v : null;
}

/** ベース64 エンコードされた RGBA8888 をブラウザで Uint8Array へ戻す。 */
export function decodeBase64Rgba(width: number, height: number, b64: string): DecodedImage {
  const bin = atob(b64);
  const rgba = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) rgba[i] = bin.charCodeAt(i);
  return { width, height, rgba };
}

/** Uint8Array を base64 文字列へ変換する（書き出し API 用）。 */
export function encodeBytesBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function buildGraphModel(
  text: string,
  decodedImages: ReadonlyMap<string, DecodedImage>,
  options?: {
    clip?: string;
    variant?: string;
    direction?: Direction4;
    styles?: Readonly<Record<string, string>>;
    extendsGraphs?: Readonly<Record<string, string>>;
    look?: LookPreset;
  },
): GraphModel {
  const parsed = parseJson(text);
  const raw = asObj(parsed.value);
  const description = typeof raw?.description === "string" ? raw.description : "";

  const compiledRes = compileGraphText(text, {
    loadImage: (relPath) => {
      const hit = decodedImages.get(relPath);
      return hit ?? { error: `画像 "${relPath}" を読み込み中または見つかりません。` };
    },
    loadStyle: (relPath) => {
      const hit = options?.styles?.[relPath];
      return hit !== undefined ? hit : { error: `共有スタイル "${relPath}" を読み込み中または見つかりません。` };
    },
    loadGraph: (relPath) => {
      const hit = options?.extendsGraphs?.[relPath];
      return hit !== undefined
        ? { text: hit, resolvedPath: relPath }
        : { error: `親グラフ "${relPath}" を読み込み中または見つかりません。` };
    },
    ...(options?.clip ? { clip: options.clip } : {}),
    ...(options?.variant ? { variant: options.variant } : {}),
    ...(options?.direction ? { direction: options.direction } : {}),
    ...(options?.look && options.look !== "none" ? { lookOverride: options.look } : {}),
  });

  const compiled = compiledRes.graph ?? null;
  const clipNames = compiled ? [...compiled.clips.keys()] : Object.keys(asObj(raw?.clips) ?? {});
  const variantNames = compiled ? [...compiled.variants.keys()] : Object.keys(asObj(raw?.variants) ?? {});
  const directions: Direction4[] = compiled?.directions ? [...compiled.directions] : [];
  const parts: string[] = compiled ? [...compiled.parts.keys()] : Object.keys(asObj(raw?.parts) ?? {});
  const groups: RawGroupInfo[] = [];
  const rawGroupsObj = asObj(raw?.groups);
  if (rawGroupsObj) {
    for (const [gid, gv] of Object.entries(rawGroupsObj)) {
      const go = asObj(gv);
      if (!go) continue;
      groups.push({
        id: gid,
        label: typeof go.label === "string" && go.label.trim() ? go.label.trim() : gid,
        ...(typeof go.color === "string" && go.color.trim() ? { color: go.color.trim() } : {}),
        nodes: Array.isArray(go.nodes) ? go.nodes.filter((x): x is string => typeof x === "string") : [],
        collapsed: go.collapsed === true,
      });
    }
  } else if (compiled?.groups) {
    for (const grp of compiled.groups.values()) {
      groups.push({
        id: grp.id,
        label: grp.label,
        ...(grp.color ? { color: grp.color } : {}),
        nodes: [...grp.nodes],
        collapsed: grp.collapsed === true,
      });
    }
  }
  let render: RenderResult | null = null;
  if (compiled) {
    try {
      render = renderGraph(compiled);
    } catch {
      render = null;
    }
  }

  // コンパイル失敗時にも part.* ノードの入力ポートを見失わないよう、raw parts と extendsGraphs から入力宣言を解決する
  const partInputs: Record<string, string[]> = {};
  const collectPartsInputs = (obj: JsonObject | null) => {
    const po = asObj(obj?.parts);
    if (!po) return;
    for (const [pName, pVal] of Object.entries(po)) {
      const pObj = asObj(pVal);
      if (!pObj) continue;
      if (Array.isArray(pObj.inputs)) {
        partInputs[pName] = pObj.inputs.filter((k): k is string => typeof k === "string");
      } else if (!(pName in partInputs)) {
        partInputs[pName] = [];
      }
    }
  };
  if (options?.extendsGraphs) {
    for (const extText of Object.values(options.extendsGraphs)) {
      const extParsed = parseJson(extText);
      collectPartsInputs(asObj(extParsed.value));
    }
  }
  collectPartsInputs(raw);
  if (compiled) {
    for (const [pName, pDef] of compiled.parts) {
      partInputs[pName] = [...pDef.inputs];
    }
  }
  const hasExtends = typeof raw?.extends === "string" && raw.extends.trim().length > 0;
  const rawCanvasObj = asObj(raw?.canvas);
  const localFramesVal = typeof rawCanvasObj?.frames === "number" ? rawCanvasObj.frames : null;
  const compiledFramesVal = compiled?.canvas.frames ?? null;
  const canEditLocalFrameDurations =
    !hasExtends || (rawCanvasObj !== null && localFramesVal !== null && (compiledFramesVal === null || localFramesVal === compiledFramesVal));

  const rawNodesObj = asObj(raw?.nodes);
  const rawNodes: RawNodeInfo[] = [];
  if (rawNodesObj) {
    for (const [id, v] of Object.entries(rawNodesObj)) {
      const obj = asObj(v);
      if (!obj) continue;
      const type = typeof obj.type === "string" ? obj.type : "";
      const def = NODE_MAP.get(type);
      const inputs: Record<string, string> = {};
      if (def) {
        for (const inKey of Object.keys(def.inputs)) {
          if (typeof obj[inKey] === "string") inputs[inKey] = obj[inKey] as string;
        }
      } else if (type.startsWith("part.")) {
        const declared = partInputs[type.slice("part.".length)] ?? [];
        for (const inKey of declared) {
          if (typeof obj[inKey] === "string") inputs[inKey] = obj[inKey] as string;
        }
      }
      const layers: RawNodeInfo["layers"] = [];
      if (Array.isArray(obj.layers)) {
        obj.layers.forEach((item, index) => {
          if (typeof item === "string") {
            layers.push({ index, in: item, mode: "normal" });
          } else {
            const lo = asObj(item);
            if (lo && typeof lo.in === "string") {
              layers.push({
                index,
                in: lo.in,
                mode: typeof lo.mode === "string" ? lo.mode : "normal",
                offset: lo.offset,
                visible: lo.visible,
              });
            }
          }
        });
      }
      rawNodes.push({ id, type, raw: obj, disabled: obj.disabled === true, inputs, layers });
    }
  }

  const rawLayout = asObj(raw?.layout);
  const fixed: Record<string, [number, number]> = {};
  if (rawLayout) {
    for (const [id, v] of Object.entries(rawLayout)) {
      if (Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "number") {
        fixed[id] = [v[0], v[1]];
      }
    }
  }
  const positions = autoLayout(
    rawNodes.map((n) => ({
      id: n.id,
      inputs: [...Object.values(n.inputs), ...n.layers.map((l) => l.in)],
    })),
    fixed,
  );

  const paletteItems: RawPaletteItem[] = [];
  const paletteChips: PaletteChip[] = [];
  const seenPalNames = new Set<string>();
  const rawPal = asObj(raw?.palette);
  if (rawPal) {
    for (const [name, val] of Object.entries(rawPal)) {
      seenPalNames.add(name);
      if (Array.isArray(val)) {
        const ramp = compiled?.palette.ramps.get(name);
        const resolvedHexes = ramp
          ? ramp.colors.map((c) => formatHexColor(c))
          : val.filter((x): x is string => typeof x === "string");
        paletteItems.push({ name, kind: "rampArray", raw: val, resolvedHexes });
        resolvedHexes.forEach((hex, idx) => {
          paletteChips.push({ token: `@${name}[${idx}]`, hex, label: `@${name}[${idx}]` });
        });
      } else if (typeof val === "string") {
        const trimmed = val.trim();
        const isRampExpr =
          trimmed.startsWith("ramp(") || trimmed.startsWith("oklchRamp(") || trimmed.startsWith("bridgeRamp(");
        if (isRampExpr) {
          const ramp = compiled?.palette.ramps.get(name);
          const resolvedHexes = ramp ? ramp.colors.map((c) => formatHexColor(c)) : [];
          paletteItems.push({ name, kind: "rampExpr", raw: val, resolvedHexes });
          resolvedHexes.forEach((hex, idx) => {
            paletteChips.push({ token: `@${name}[${idx}]`, hex, label: `@${name}[${idx}]` });
          });
        } else {
          const col = compiled?.palette.colors.get(name);
          const hex = col ? formatHexColor(col) : val.startsWith("#") ? val : "#888888";
          paletteItems.push({ name, kind: "color", raw: val, resolvedHexes: [hex] });
          paletteChips.push({ token: `@${name}`, hex, label: `@${name}` });
        }
      }
    }
  }
  // 共有スタイル（pxgraph.style.json）から継承されたパレットもクイック選択チップへ追加
  if (compiled) {
    for (const [name, col] of compiled.palette.colors) {
      if (seenPalNames.has(name)) continue;
      const hex = formatHexColor(col);
      paletteChips.push({ token: `@${name}`, hex, label: `@${name} (style)` });
    }
    for (const [name, ramp] of compiled.palette.ramps) {
      if (seenPalNames.has(name)) continue;
      ramp.colors.forEach((c, idx) => {
        const hex = formatHexColor(c);
        paletteChips.push({ token: `@${name}[${idx}]`, hex, label: `@${name}[${idx}] (style)` });
      });
    }
  }

  return {
    raw,
    description,
    compiled,
    compileIssues: compiledRes.issues,
    render,
    clipNames,
    variantNames,
    directions,
    groups,
    parts,
    partInputs,
    canEditLocalFrameDurations,
    rawNodes,
    positions,
    paletteItems,
    paletteChips,
  };
}

/** グラフ画面用に 1 フレーム分の全ノード出力バッファを 1 パスで取得する。 */
export function renderNodeThumbnails(compiled: CompiledGraph | null, frame: number): Map<string, PixelBuffer> {
  if (!compiled) return new Map();
  try {
    return renderFrameAllNodes(compiled, frame);
  } catch {
    return new Map();
  }
}

export function nodeCategory(type: string): string {
  const dot = type.indexOf(".");
  return dot > 0 ? type.slice(0, dot) : "other";
}
