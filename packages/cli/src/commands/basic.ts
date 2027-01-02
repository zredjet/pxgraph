// 基本 CLI コマンド群（nodes / new / validate / info / set / diff / motions）。

import {
  ALL_NODES,
  MOTION_PRESETS,
  NODE_MAP,
  compileGraphText,
  formatNodeDetail,
  formatNodesList,
  formatNodesMarkdown,
  formatPaletteSummary,
  patchJsonPath,
  renderGraph,
  suggest,
  type ImageLoader,
  type JsonValue,
  type NodeDef,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { buildDiffSheet } from "../contact";
import { formatIssues } from "../format";
import { makeGraphLoader, makeStyleLoader } from "../loaders";
import { decodePng, encodePng } from "../png";

function stripExt(filePath: string): string {
  const base = basename(filePath);
  if (base.endsWith(".px.json")) return base.slice(0, -".px.json".length);
  if (base.endsWith(".json")) return base.slice(0, -".json".length);
  return base;
}

function makeImageLoader(graphPath: string): ImageLoader {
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

export function cmdNodes(args: string[]): number {
  if (args.includes("--markdown")) {
    process.stdout.write(formatNodesMarkdown() + "\n");
    return 0;
  }
  if (args.includes("--all")) {
    process.stdout.write(formatNodeDetail(ALL_NODES) + "\n");
    return 0;
  }
  const names = args.filter((a) => !a.startsWith("-"));
  if (names.length === 0) {
    process.stdout.write(formatNodesList() + "\n");
    return 0;
  }
  const found: NodeDef[] = [];
  for (const name of names) {
    const def = NODE_MAP.get(name);
    if (!def) {
      const cand = suggest(name, NODE_MAP.keys());
      process.stderr.write(`ERROR [E_NODE_TYPE] nodes: 未知のノード種類 "${name}" です。\n`);
      process.stderr.write(`  修正方法: ${cand ? `"${cand}" の打ち間違いですか？` : "pxgraph nodes で一覧を確認する。"}\n`);
      return 1;
    }
    found.push(def);
  }
  process.stdout.write(formatNodeDetail(found) + "\n");
  return 0;
}

export function cmdNew(args: string[]): number {
  let file: string | undefined;
  let template: "item" | "char" | "tile" | "sprite" = "item";
  let imagePath: string | undefined;
  let size: [number, number] | undefined;
  let frames: number | undefined;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--template") {
      const t = args[++i];
      if (t !== "item" && t !== "char" && t !== "tile" && t !== "sprite") {
        process.stderr.write('ERROR [E_CLI] --template: item / char / tile / sprite のいずれかを指定してください。\n  修正方法: --template char\n');
        return 1;
      }
      template = t;
    } else if (a === "--image") {
      imagePath = args[++i];
      template = "sprite";
    } else if (a === "--size") {
      const raw = args[++i] ?? "";
      const m = raw.match(/^(\d+)x(\d+)$/i);
      if (!m) {
        process.stderr.write('ERROR [E_CLI] --size: 16x16 のように WxH で指定してください。\n  修正方法: --size 24x24\n');
        return 1;
      }
      size = [Number(m[1]), Number(m[2])];
    } else if (a === "--frames") {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 128) {
        process.stderr.write("ERROR [E_CLI] --frames: 1〜128 の整数を指定してください。\n  修正方法: --frames 6\n");
        return 1;
      }
      frames = n;
    } else if (!a.startsWith("-") && !file) {
      file = a;
    } else {
      process.stderr.write(`ERROR [E_CLI] new: 不明または余分な引数 "${a}" です。\n  修正方法: pxgraph new out/my-item.px.json --template item\n`);
      return 1;
    }
  }

  if (!file) {
    process.stderr.write("ERROR [E_CLI] new: 出力先ファイルパスを指定してください。\n  修正方法: pxgraph new out/item.px.json\n");
    return 1;
  }

  const resolvedFile = resolve(file);
  mkdirSync(dirname(resolvedFile), { recursive: true });

  let doc: Record<string, unknown>;
  if (template === "tile") {
    const [w, h] = size ?? [16, 16];
    doc = {
      version: 1,
      description: `${w}x${h} シームレスタイルテンプレート`,
      canvas: { size: [w, h], frames: frames ?? 1, fps: 8, loop: (frames ?? 1) > 1, tile: true },
      palette: { mortar: "#222034", base: "ramp($baseColor, 4)" },
      params: {
        baseColor: { type: "color", value: "#8a6d5c", label: "基本色" },
        seed: { type: "int", value: 1, min: 1, max: 999, label: "シード" },
      },
      nodes: {
        bricks: {
          type: "pattern.brick",
          brickW: Math.max(4, Math.floor(w / 2)),
          brickH: Math.max(4, Math.floor(h / 4)),
          mortar: 1,
          stagger: 0.5,
          bevel: 1,
          jitter: 0.25,
          ramp: "@base",
          mortarColor: "@mortar",
          offset: [2, 2],
          seed: "$seed",
        },
        shaded: { type: "pixel.shade", in: "bricks", light: [-1, -1], ambient: 0.58 },
        out: { type: "output.sheet", in: "shaded" },
      },
    };
  } else if (template === "char") {
    const [w, h] = size ?? [24, 24];
    const f = frames ?? 6;
    doc = {
      version: 1,
      description: `${w}x${h} キャラクターアニメテンプレート`,
      canvas: { size: [w, h], frames: f, fps: 8, loop: true, tile: false, anchor: [Math.floor(w / 2), h - 3] },
      palette: { ink: "#181425", body: "ramp($bodyColor, 4)" },
      params: { bodyColor: { type: "color", value: "#5fcde4", label: "体色" } },
      vars: { bob: "round(sin(t * TAU) * 2)" },
      nodes: {
        body: {
          type: "draw.ellipse",
          x: Math.floor(w * 0.2),
          y: `${Math.floor(h * 0.35)} + $bob`,
          w: Math.floor(w * 0.6),
          h: Math.floor(h * 0.5),
          taperTop: 0.35,
          flatBottom: 0.25,
          ramp: "@body",
          profile: "dome",
        },
        eyes: {
          type: "draw.grid",
          x: Math.floor(w / 2) - 3,
          y: `${Math.floor(h * 0.55)} + $bob`,
          rows: ["kw..kw", "kk..kk"],
          legend: { k: "@ink", w: "#ffffff" },
        },
        merged: { type: "composite.layers", layers: ["body", "eyes"] },
        shaded: { type: "pixel.shade", in: "merged", light: [-1, -1] },
        lined: { type: "pixel.outline", in: "shaded", mode: "selective", connectivity: 4, color: "@ink" },
        shadowed: { type: "pixel.dropShadow", in: "lined", mode: "ground" },
        out: { type: "output.sheet", in: "shadowed" },
        gif: { type: "output.gif", in: "shadowed", scale: 4 },
      },
    };
  } else if (template === "sprite") {
    let w = size?.[0] ?? 16;
    let h = size?.[1] ?? 16;
    let relImg = imagePath ?? "assets/sprite.png";
    if (imagePath) {
      const fullImg = resolve(imagePath);
      if (existsSync(fullImg)) {
        try {
          const decoded = decodePng(readFileSync(fullImg));
          if (!size) {
            w = decoded.width + 4;
            h = decoded.height + 4;
          }
          relImg = relative(dirname(resolvedFile), fullImg).replace(/\\/g, "/");
        } catch {
          // 読み込み失敗時はそのままパスを書く
        }
      }
    }
    doc = {
      version: 1,
      description: "既存ドット絵スプライトの加工テンプレート（輪郭・被弾フラッシュ）",
      canvas: { size: [w, h], frames: frames ?? 4, fps: 8, loop: false, tile: false },
      palette: { outline: "$outlineColor" },
      params: {
        outlineColor: { type: "color", value: "#ffffff", label: "縁取りの色" },
        hueShift: { type: "number", value: 0, min: -180, max: 180, label: "色相回転" },
      },
      nodes: {
        src: { type: "image.load", file: relImg, center: true },
        recolor: {
          type: "pixel.paletteSwap",
          in: "src",
          hueShift: "$hueShift",
          flash: { keys: [[0, 0], [0.33, 0.9], [1, 0]] },
        },
        lined: { type: "pixel.outline", in: "recolor", mode: "solid", connectivity: 4, color: "@outline" },
        out: { type: "output.sheet", in: "lined" },
      },
    };
  } else {
    const [w, h] = size ?? [16, 16];
    doc = {
      version: 1,
      description: `${w}x${h} アイテムアイコンテンプレート`,
      canvas: { size: [w, h], frames: frames ?? 1, fps: 8, loop: false, tile: false },
      palette: { ink: "#181425", main: "ramp($mainColor, 4)" },
      params: { mainColor: { type: "color", value: "#e43b44", label: "主役の色" } },
      nodes: {
        body: {
          type: "draw.ellipse",
          x: 3,
          y: 3,
          w: Math.max(4, w - 6),
          h: Math.max(4, h - 6),
          ramp: "@main",
          profile: "dome",
        },
        shaded: { type: "pixel.shade", in: "body", light: [-1, -1] },
        lined: { type: "pixel.outline", in: "shaded", mode: "selective", connectivity: 4, color: "@ink" },
        out: { type: "output.sheet", in: "lined" },
      },
    };
  }

  writeFileSync(resolvedFile, JSON.stringify(doc, null, 2) + "\n", "utf8");
  process.stdout.write(`作成しました: ${resolvedFile}\n`);
  return 0;
}

export function cmdValidate(args: string[]): number {
  const file = args.find((a) => !a.startsWith("-"));
  if (!file) {
    process.stderr.write("ERROR [E_CLI] validate: グラフファイルのパスを指定してください。\n  修正方法: pxgraph validate <file.px.json>\n");
    return 1;
  }
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    process.stderr.write(`ERROR [E_IO] ${file}: ファイルを読み込めません（${err instanceof Error ? err.message : String(err)}）。\n  修正方法: パスが存在するか確認する。\n`);
    return 1;
  }
  const result = compileGraphText(text, {
    loadImage: makeImageLoader(file),
    loadStyle: makeStyleLoader(file),
    loadGraph: makeGraphLoader(file),
    basePath: resolve(file),
  });
  if (result.issues.length > 0) {
    const stream = result.issues.some((i) => i.severity === "error") ? process.stderr : process.stdout;
    stream.write(formatIssues(result.issues) + "\n");
  }
  if (!result.graph) return 1;
  const warnings = result.issues.filter((i) => i.severity === "warning").length;
  process.stdout.write(
    `OK: ${file} (${result.graph.canvas.width}x${result.graph.canvas.height}, ${result.graph.canvas.frames}F, ${result.graph.nodes.size} ノード${warnings > 0 ? `, 警告 ${warnings} 件` : ""})\n`,
  );
  return 0;
}

export function cmdInfo(args: string[]): number {
  const asJson = args.includes("--json");
  const asMermaid = args.includes("--mermaid");
  const file = args.find((a) => !a.startsWith("-"));
  if (!file) {
    process.stderr.write("ERROR [E_CLI] info: グラフファイルを指定してください。\n  修正方法: pxgraph info examples/gem.px.json\n");
    return 1;
  }
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    process.stderr.write(`ERROR [E_IO] ${file}: ファイルを読み込めません（${err instanceof Error ? err.message : String(err)}）。\n  修正方法: パスが存在するか確認する。\n`);
    return 1;
  }
  const compiled = compileGraphText(text, {
    loadImage: makeImageLoader(file),
    loadStyle: makeStyleLoader(file),
    loadGraph: makeGraphLoader(file),
    basePath: resolve(file),
  });
  if (!compiled.graph) {
    process.stderr.write(formatIssues(compiled.issues) + "\n");
    return 1;
  }
  const g = compiled.graph;

  if (asMermaid) {
    const lines = ["flowchart LR"];
    const groupedIds = new Set<string>();
    const escapeLabel = (s: string) => s.replace(/"/g, "'");
    if (g.groups && g.groups.size > 0) {
      for (const [gId, grp] of g.groups) {
        const members: string[] = [];
        for (const nid of grp.nodes) {
          const partInst = g.partInstances.get(nid);
          if (partInst) {
            for (const innerId of partInst.innerNodeIds) {
              if (g.nodes.has(innerId) && !groupedIds.has(innerId) && !members.includes(innerId)) {
                members.push(innerId);
              }
            }
          } else if (g.nodes.has(nid) && !groupedIds.has(nid) && !members.includes(nid)) {
            members.push(nid);
          }
        }
        if (members.length === 0) continue;
        lines.push(`  subgraph ${gId}["${escapeLabel(grp.label)}"]`);
        for (const nid of members) {
          const node = g.nodes.get(nid)!;
          lines.push(`    ${nid}["${nid} (${node.type})${node.disabled ? " [OFF]" : ""}"]`);
          groupedIds.add(nid);
        }
        lines.push("  end");
      }
    }
    for (const [id, node] of g.nodes) {
      if (groupedIds.has(id)) continue;
      lines.push(`  ${id}["${id} (${node.type})${node.disabled ? " [OFF]" : ""}"]`);
    }
    for (const [id, node] of g.nodes) {
      for (const src of node.inputs.values()) lines.push(`  ${src} --> ${id}`);
      if (node.layers) {
        for (const l of node.layers) lines.push(`  ${l.in} -->|${l.mode}| ${id}`);
      }
    }
    process.stdout.write(lines.join("\n") + "\n");
    return 0;
  }

  const infoObj = {
    file,
    description: g.description ?? "",
    ...(g.extendsChain && g.extendsChain.length > 0 ? { extends: g.extendsChain } : {}),
    ...(g.stylePath ? { style: g.stylePath, ...(g.styleName ? { styleName: g.styleName } : {}) } : {}),
    ...(g.look ? { look: g.look } : {}),
    ...(g.motion ? { motion: g.motion } : {}),
    parallax: g.parallax,
    canvas: g.canvas,
    nodeCount: g.nodes.size,
    outputs: g.outputs,
    params: [...g.params.values()].map((p) => ({
      name: p.name,
      type: p.type,
      value: p.rawValue,
      min: p.min,
      max: p.max,
      label: p.label,
    })),
    vars: [...g.varOrder].filter((v) => !v.startsWith("rig_") && !v.startsWith("motion_")),
    rig: [...g.rig.keys()],
    slots: g.slots.map((s) => ({ name: s.name, node: s.node, z: s.z })),
    sockets: g.sockets.map((s) => s.name),
    hitboxes: g.hitboxes.map((h) => ({ name: h.name, kind: h.kind, ...(h.node ? { node: h.node } : {}) })),
    parts: [...g.parts.keys()],
    ...(g.groups && g.groups.size > 0
      ? {
          groups: [...g.groups.values()].map((gr) => ({
            id: gr.id,
            label: gr.label,
            nodes: gr.nodes,
            ...(gr.color ? { color: gr.color } : {}),
            ...(gr.collapsed ? { collapsed: true } : {}),
          })),
        }
      : {}),
    clips: [...g.clips.keys()],
    variants: [...g.variants.keys()],
    palette: formatPaletteSummary(g.palette),
    order: g.order,
  };

  if (asJson) {
    process.stdout.write(JSON.stringify(infoObj, null, 2) + "\n");
    return 0;
  }

  process.stdout.write(`ファイル: ${file}\n`);
  if (g.description) process.stdout.write(`説明: ${g.description}\n`);
  if (g.extendsChain && g.extendsChain.length > 0) process.stdout.write(`extends: ${g.extendsChain.join(" -> ")}\n`);
  if (g.motion) process.stdout.write(`motion: ${g.motion.preset} (intensity=${g.motion.intensity}, facing=${g.motion.facing})\n`);
  process.stdout.write(
    `キャンバス: ${g.canvas.width}x${g.canvas.height} | ${g.canvas.frames}F @ ${g.canvas.fps}fps${g.canvas.loop ? " (loop)" : ""}${g.canvas.tile ? " (tile)" : ""}\n`,
  );
  process.stdout.write(`ノード数: ${g.nodes.size} | 出力: ${g.outputs.join(", ")}\n`);
  process.stdout.write(`評価順: ${g.order.join(" -> ")}\n`);
  if (g.params.size > 0) process.stdout.write(`params: ${[...g.params.keys()].join(", ")}\n`);
  const userVars = g.varOrder.filter((v) => !v.startsWith("rig_") && !v.startsWith("motion_"));
  if (userVars.length > 0) process.stdout.write(`vars: ${userVars.join(", ")}\n`);
  if (g.rig.size > 0) process.stdout.write(`rig: ${[...g.rig.keys()].join(", ")}\n`);
  if (g.slots.length > 0) process.stdout.write(`slots: ${g.slots.map((s) => `${s.name}(z=${s.z})`).join(", ")}\n`);
  if (g.sockets.length > 0) process.stdout.write(`sockets: ${g.sockets.map((s) => s.name).join(", ")}\n`);
  if (g.hitboxes.length > 0) process.stdout.write(`hitboxes: ${g.hitboxes.map((h) => `${h.name}(${h.kind})`).join(", ")}\n`);
  if (g.stylePath) process.stdout.write(`style: ${g.stylePath}${g.styleName ? ` (${g.styleName})` : ""}\n`);
  if (g.look) process.stdout.write(`look: ${g.look}\n`);
  if (g.parallax.length > 0) process.stdout.write(`parallax: ${g.parallax.map((pl) => `${pl.name}(${pl.speed})`).join(", ")}\n`);
  if (g.parts.size > 0) process.stdout.write(`parts: ${[...g.parts.keys()].join(", ")}\n`);
  if (g.clips.size > 0) process.stdout.write(`clips: ${[...g.clips.keys()].join(", ")}\n`);
  if (g.variants.size > 0) process.stdout.write(`variants: ${[...g.variants.keys()].join(", ")}\n`);
  const palNames = [...g.palette.colors.keys(), ...g.palette.ramps.keys()];
  if (palNames.length > 0) process.stdout.write(`palette: ${palNames.join(", ")}\n`);
  return 0;
}

function parseSetLiteral(raw: string): JsonValue {
  if (raw === "true") return true;
  if (raw === "false") return false;
  const sizeMatch = raw.match(/^(\d+)x(\d+)$/i);
  if (sizeMatch) return [Number(sizeMatch[1]), Number(sizeMatch[2])];
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  if (raw.startsWith("[") && raw.endsWith("]")) {
    try {
      return JSON.parse(raw) as JsonValue;
    } catch {
      return raw;
    }
  }
  return raw;
}

export function cmdSet(args: string[]): number {
  const file = args[0];
  const pairs = args.slice(1);
  if (!file || pairs.length === 0) {
    process.stderr.write("ERROR [E_CLI] set: ファイルと 1 つ以上の 名前=値 を指定してください。\n  修正方法: pxgraph set out/gem.px.json gemColor=#38b764 canvas.frames=4\n");
    return 1;
  }
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    process.stderr.write(`ERROR [E_IO] ${file}: ファイルを読み込めません（${err instanceof Error ? err.message : String(err)}）。\n  修正方法: パスが存在するか確認する。\n`);
    return 1;
  }

  const initial = compileGraphText(text, {
    loadImage: makeImageLoader(file),
    loadStyle: makeStyleLoader(file),
    loadGraph: makeGraphLoader(file),
    basePath: resolve(file),
  });
  if (!initial.graph) {
    process.stderr.write(formatIssues(initial.issues) + "\n");
    return 1;
  }

  let updated = text;
  const parsedRoot = JSON.parse(text) as Record<string, unknown>;
  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    if (eq <= 0) {
      process.stderr.write(`ERROR [E_CLI] set: "${pair}" は 名前=値 の形式で指定してください。\n  修正方法: gemColor=#38b764 のように書く。\n`);
      return 1;
    }
    const key = pair.slice(0, eq);
    const valRaw = pair.slice(eq + 1);
    const val = parseSetLiteral(valRaw);

    if (key.startsWith("canvas.")) {
      const sub = key.slice("canvas.".length);
      updated = patchJsonPath(updated, ["canvas", sub], val);
    } else if (initial.graph.params.has(key)) {
      const rawParams = parsedRoot.params as Record<string, unknown>;
      const isLong = typeof rawParams?.[key] === "object" && rawParams[key] !== null && !Array.isArray(rawParams[key]);
      updated = patchJsonPath(updated, isLong ? ["params", key, "value"] : ["params", key], val);
    } else {
      const cand = suggest(key, [
        ...initial.graph.params.keys(),
        "canvas.size",
        "canvas.frames",
        "canvas.fps",
        "canvas.loop",
        "canvas.tile",
      ]);
      process.stderr.write(`ERROR [E_PARAM] set: パラメータ "${key}" は存在しません。\n  修正方法: ${cand ? `"${cand}" の打ち間違いですか？` : "params に定義された名前か canvas.* を指定する。"}\n`);
      return 1;
    }
  }

  const recheck = compileGraphText(updated, {
    loadImage: makeImageLoader(file),
    loadStyle: makeStyleLoader(file),
    loadGraph: makeGraphLoader(file),
    basePath: resolve(file),
  });
  if (!recheck.graph) {
    process.stderr.write("書き換え後の検証に失敗したためファイルは変更していません:\n");
    process.stderr.write(formatIssues(recheck.issues) + "\n");
    return 1;
  }

  writeFileSync(file, updated, "utf8");
  process.stdout.write(`更新しました: ${file} (${pairs.join(", ")})\n`);
  return 0;
}

export function cmdDiff(args: string[]): number {
  const files: string[] = [];
  const overrides = new Map<string, string>();
  let outDir: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out") {
      outDir = args[++i];
    } else if (a === "--set") {
      const pair = args[++i];
      if (!pair || !pair.includes("=")) {
        process.stderr.write("ERROR [E_CLI] --set: 名前=値 の形式で指定してください。\n  修正方法: --set gemColor=#38b764\n");
        return 1;
      }
      const eq = pair.indexOf("=");
      overrides.set(pair.slice(0, eq), pair.slice(eq + 1));
    } else if (!a.startsWith("-")) {
      files.push(a);
    } else {
      process.stderr.write(`ERROR [E_CLI] diff: 不明なオプション "${a}" です。\n`);
      return 1;
    }
  }

  if (files.length === 0 || files.length > 2 || (files.length === 1 && overrides.size === 0)) {
    process.stderr.write("ERROR [E_CLI] diff: 2 つのファイル、または 1 ファイル＋--set を指定してください。\n  修正方法: pxgraph diff a.px.json b.px.json または pxgraph diff a.px.json --set color=#38b764\n");
    return 1;
  }

  const beforeFile = files[0]!;
  const afterFile = files[1] ?? beforeFile;
  const beforeText = readFileSync(beforeFile, "utf8");
  const afterText = files[1] ? readFileSync(afterFile, "utf8") : beforeText;

  const c1 = compileGraphText(beforeText, {
    loadImage: makeImageLoader(beforeFile),
    loadStyle: makeStyleLoader(beforeFile),
    loadGraph: makeGraphLoader(beforeFile),
    basePath: resolve(beforeFile),
  });
  if (!c1.graph) {
    process.stderr.write(formatIssues(c1.issues) + "\n");
    return 1;
  }
  const c2 = compileGraphText(afterText, {
    loadImage: makeImageLoader(afterFile),
    loadStyle: makeStyleLoader(afterFile),
    loadGraph: makeGraphLoader(afterFile),
    basePath: resolve(afterFile),
    ...(overrides.size > 0 ? { overrides } : {}),
  });
  if (!c2.graph) {
    process.stderr.write(formatIssues(c2.issues) + "\n");
    return 1;
  }

  const r1 = renderGraph(c1.graph);
  const r2 = renderGraph(c2.graph);
  const name = stripExt(beforeFile);
  const resolvedOut = resolve(outDir ?? join("out", `${name}-diff`));
  mkdirSync(resolvedOut, { recursive: true });

  const diff = buildDiffSheet(r1.frames, r2.frames, `DIFF ${name}`);
  const pngPath = join(resolvedOut, "diff.contact.png");
  const jsonPath = join(resolvedOut, "diff.json");
  writeFileSync(pngPath, encodePng(diff.sheet.width, diff.sheet.height, diff.sheet.rgba));
  writeFileSync(
    jsonPath,
    JSON.stringify(
      {
        before: beforeFile,
        after: afterFile,
        overrides: Object.fromEntries(overrides),
        changedFrames: diff.changedFrames,
        changedPixels: diff.changedPixels,
        totalPixels: diff.totalPixels,
        changedRatio: Number((diff.changedPixels / Math.max(1, diff.totalPixels)).toFixed(4)),
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  process.stdout.write(`差分画素: ${diff.changedPixels}/${diff.totalPixels} (${diff.changedFrames} フレーム変化)\n`);
  process.stdout.write(`差分シート: ${pngPath}\n差分統計: ${jsonPath}\n`);
  return 0;
}

export function cmdMotions(args: string[]): number {
  const asJson = args.includes("--json");
  if (asJson) {
    process.stdout.write(JSON.stringify(MOTION_PRESETS, null, 2) + "\n");
    return 0;
  }
  process.stdout.write(`共通モーションライブラリ（全 ${MOTION_PRESETS.length} 種）:\n`);
  for (const m of MOTION_PRESETS) {
    process.stdout.write(
      `  ${m.name.padEnd(14)} ${m.label} (${m.defaultFrames}F @ ${m.defaultFps}fps${m.defaultLoop ? " loop" : ""})\n` +
        `    ${m.description}\n` +
        `    対応ボーン: ${m.affectedBones.join(", ")}\n`,
    );
  }
  return 0;
}
