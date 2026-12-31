// `pxgraph presets` — キュレーション済みサンプルプリセット一覧・コピー（Phase 4）。

import { parseJson, suggest, type JsonObject, type JsonValue } from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isAssetGraphFile } from "./loaders";

interface PresetEntry {
  name: string;
  category: string;
  file: string;
  size: string;
  frames: number;
  clips: number;
  description: string;
}

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function findPresetsDir(): string | null {
  const candidates = [
    "../../../samples",
    "../../samples",
    "../../../../samples",
    "../../../skills/pxgraph/presets",
    "../../skills/pxgraph/presets",
    "../../../../skills/pxgraph/presets",
  ];
  for (const rel of candidates) {
    try {
      const p = fileURLToPath(new URL(rel, import.meta.url));
      if (existsSync(p) && statSync(p).isDirectory()) return p;
    } catch {
      // ignore
    }
  }
  for (const cwdRel of ["samples", "skills/pxgraph/presets"]) {
    const p = resolve(cwdRel);
    if (existsSync(p) && statSync(p).isDirectory()) return p;
  }
  return null;
}

function loadPresets(dir: string): PresetEntry[] {
  const files = readdirSync(dir)
    .filter((f) => isAssetGraphFile(f))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const out: PresetEntry[] = [];
  for (const f of files) {
    const name = f.slice(0, -".px.json".length);
    const dash = name.indexOf("-");
    const category = dash > 0 ? name.slice(0, dash) : "misc";
    const full = join(dir, f);
    let size = "?";
    let frames = 1;
    let clips = 0;
    let description = "";
    try {
      const parsed = parseJson(readFileSync(full, "utf8")).value;
      if (isObj(parsed)) {
        if (typeof parsed.description === "string") description = parsed.description;
        if (isObj(parsed.canvas)) {
          if (Array.isArray(parsed.canvas.size) && parsed.canvas.size.length === 2) {
            size = `${parsed.canvas.size[0]}x${parsed.canvas.size[1]}`;
          }
          if (typeof parsed.canvas.frames === "number") frames = parsed.canvas.frames;
        }
        if (isObj(parsed.clips)) clips = Object.keys(parsed.clips).length;
      }
    } catch {
      // ignore
    }
    out.push({ name, category, file: full, size, frames, clips, description });
  }
  return out;
}

export function cmdPresets(args: string[]): number {
  const dir = findPresetsDir();
  if (!dir) {
    process.stderr.write(
      "ERROR [E_IO] presets: サンプルプリセットフォルダ（samples/ または skills/pxgraph/presets/）が見つかりません。\n  修正方法: リポジトリルートで実行するか、pxgraph new を使用する。\n",
    );
    return 1;
  }

  const all = loadPresets(dir);
  const sub = args[0] && !args[0].startsWith("-") ? args[0] : "list";

  if (sub === "list") {
    const rest = args[0] === "list" ? args.slice(1) : args;
    let category: string | undefined;
    let asJson = false;
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i]!;
      if (a === "--category") category = rest[++i];
      else if (a === "--json") asJson = true;
      else {
        process.stderr.write(`ERROR [E_CLI] presets list: 不明な引数 "${a}" です。\n  修正方法: pxgraph presets list [--category item|char|tile|ui] [--json]\n`);
        return 1;
      }
    }
    const filtered = category ? all.filter((p) => p.category === category) : all;
    if (asJson) {
      process.stdout.write(
        JSON.stringify(
          filtered.map(({ file: _file, ...restEntry }) => restEntry),
          null,
          2,
        ) + "\n",
      );
      return 0;
    }
    if (filtered.length === 0) {
      process.stdout.write("一致するプリセットがありません。\n");
      return 0;
    }
    const nameW = Math.max(12, ...filtered.map((p) => p.name.length));
    process.stdout.write(`プリセット一覧 (${filtered.length} 件):\n`);
    for (const p of filtered) {
      const clipNote = p.clips > 0 ? ` (${p.clips} clips)` : "";
      process.stdout.write(
        `  ${p.name.padEnd(nameW)}  [${p.category.padEnd(4)}]  ${p.size.padEnd(7)} ${String(p.frames).padStart(2)}F${clipNote}  ${p.description}\n`,
      );
    }
    process.stdout.write("\nコピー例: pxgraph presets copy item-sword-iron assets/sword.px.json\n");
    return 0;
  }

  if (sub === "copy") {
    const name = args[1];
    const destArg = args[2];
    if (!name || !destArg) {
      process.stderr.write(
        "ERROR [E_CLI] presets copy: プリセット名とコピー先パスを指定してください。\n  修正方法: pxgraph presets copy item-sword-iron out/my-sword.px.json\n",
      );
      return 1;
    }
    const cleaned = name.endsWith(".px.json") ? name.slice(0, -".px.json".length) : name;
    const found = all.find((p) => p.name === cleaned);
    if (!found) {
      const cand = suggest(cleaned, all.map((p) => p.name));
      process.stderr.write(
        `ERROR [E_CLI] presets copy: プリセット "${name}" は見つかりません。\n  修正方法: ${cand ? `"${cand}" の打ち間違いですか？` : "pxgraph presets list で一覧を確認する。"}\n`,
      );
      return 1;
    }
    const resolvedDest =
      destArg.endsWith("/") || (existsSync(destArg) && statSync(destArg).isDirectory())
        ? resolve(destArg, `${found.name}.px.json`)
        : resolve(destArg);
    mkdirSync(dirname(resolvedDest), { recursive: true });
    const rawContent = readFileSync(found.file, "utf8");
    writeFileSync(resolvedDest, rawContent, "utf8");
    const parsedPreset = parseJson(rawContent).value;
    if (isObj(parsedPreset)) {
      if (typeof parsedPreset.style === "string" && parsedPreset.style.trim() !== "") {
        const styleRel = parsedPreset.style.trim();
        const srcStyle = resolve(dir, styleRel);
        const dstStyle = resolve(dirname(resolvedDest), styleRel);
        if (existsSync(srcStyle) && !existsSync(dstStyle)) {
          mkdirSync(dirname(dstStyle), { recursive: true });
          writeFileSync(dstStyle, readFileSync(srcStyle, "utf8"), "utf8");
          process.stdout.write(`共有スタイルもコピーしました: ${dstStyle}\n`);
        }
      }
      const extTargets =
        typeof parsedPreset.extends === "string"
          ? [parsedPreset.extends.trim()]
          : Array.isArray(parsedPreset.extends)
            ? parsedPreset.extends.filter((x): x is string => typeof x === "string" && x.trim() !== "")
            : [];
      for (const extRel of extTargets) {
        const srcExt = resolve(dir, extRel);
        const dstExt = resolve(dirname(resolvedDest), extRel);
        if (existsSync(srcExt) && !existsSync(dstExt)) {
          mkdirSync(dirname(dstExt), { recursive: true });
          const extContent = readFileSync(srcExt, "utf8");
          writeFileSync(dstExt, extContent, "utf8");
          process.stdout.write(`継承元ベースグラフもコピーしました: ${dstExt}\n`);
          const extParsed = parseJson(extContent).value;
          if (isObj(extParsed) && typeof extParsed.style === "string" && extParsed.style.trim() !== "") {
            const stRel = extParsed.style.trim();
            const srcSt = resolve(dirname(srcExt), stRel);
            const dstSt = resolve(dirname(dstExt), stRel);
            if (existsSync(srcSt) && !existsSync(dstSt)) {
              mkdirSync(dirname(dstSt), { recursive: true });
              writeFileSync(dstSt, readFileSync(srcSt, "utf8"), "utf8");
            }
          }
        }
      }
    }
    process.stdout.write(`コピーしました: ${resolvedDest} (元: ${found.name})\n`);
    return 0;
  }

  process.stderr.write(
    `ERROR [E_CLI] presets: 未知のサブコマンド "${sub}" です。\n  修正方法: pxgraph presets list または pxgraph presets copy <name> <dest> を使用する。\n`,
  );
  return 1;
}
