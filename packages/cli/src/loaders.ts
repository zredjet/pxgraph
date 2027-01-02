import { compileSceneText, type GraphLoader, type StyleLoader } from "@pxgraph/core";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** シーン定義や着せ替え定義ではなく通常の単体アセットグラフ（`*.px.json`）かを判定する。 */
export function isAssetGraphFile(fileName: string): boolean {
  return fileName.endsWith(".px.json") && !fileName.endsWith(".scene.px.json") && !fileName.endsWith(".wardrobe.px.json");
}

/** 入力ファイル／ディレクトリ群から対象となる単体アセットグラフ（`*.px.json`）を決定的な順序で展開する。 */
export function expandGraphPaths(inputs: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const addFile = (p: string) => {
    const abs = resolve(p);
    if (!seen.has(abs)) {
      seen.add(abs);
      out.push(abs);
    }
  };
  const walkDir = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "out" || entry.name.startsWith(".")) continue;
        walkDir(full);
      } else if (isAssetGraphFile(entry.name)) {
        addFile(full);
      }
    }
  };
  for (const input of inputs) {
    const abs = resolve(input);
    if (!existsSync(abs)) {
      throw new Error(`入力パス "${input}" が見つかりません。`);
    }
    if (statSync(abs).isDirectory()) {
      walkDir(abs);
    } else {
      const base = basename(abs);
      if (base.endsWith(".scene.px.json") || base.endsWith(".wardrobe.px.json")) {
        throw new Error(`"${input}" はシーン／着せ替え定義ファイルです。単体アセットグラフ（*.px.json）を指定してください。`);
      }
      addFile(abs);
    }
  }
  return out;
}

/** シーン定義（*.scene.px.json）から参照される全依存アセットパスを収集する。 */
export function collectSceneInputPaths(filePath: string): string[] {
  const abs = resolve(filePath);
  const out = new Set<string>([abs]);
  if (!abs.endsWith(".scene.px.json") || !existsSync(abs)) return [...out];
  try {
    const baseDir = dirname(abs);
    const compiled = compileSceneText(readFileSync(abs, "utf8"));
    const sc = compiled.scene;
    if (!sc) return [...out];
    const addRel = (g: string | undefined) => {
      if (g) out.add(isAbsolute(g) ? g : resolve(baseDir, g));
    };
    if (sc.style) addRel(sc.style);
    if (sc.parallax) addRel(sc.parallax.graph);
    for (const fg of sc.foreground ?? []) addRel(fg.graph);
    for (const ts of sc.tilesets.values()) addRel(ts.graph);
    for (const ent of sc.entities) addRel(ent.graph);
    for (const h of sc.hud) addRel(h.graph);
  } catch {
    // 検証エラーはビルド本体で報告する
  }
  return [...out];
}

function isRegularFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function isWorkspaceRoot(dir: string): boolean {
  const pkgPath = join(dir, "package.json");
  if (!isRegularFile(pkgPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: unknown };
    if (parsed.name === "pxgraph-workspace") return true;
  } catch {
    // ignore
  }
  return existsSync(join(dir, "packages", "cli")) && existsSync(join(dir, "skills", "pxgraph"));
}

/**
 * リポジトリ同梱アセット（skills/pxgraph/SKILL.md 等）を安全に解決する。
 * 1. 相対パス外の脱出（絶対パス / `..`）を拒否する。
 * 2. ワークスペースルート（pxgraph-workspace）を優先検出し、その直下から解決する（中間サブディレクトリのシャドー資産を誤選択しない）。
 * 3. 単体配布バンドル等では最大 4 階層上までの既知レイアウトおよび cwd（通常ファイルのみ）へフォールバックする。
 */
export function findRepoAsset(relPath: string, fromUrl: string = import.meta.url): string | null {
  if (!relPath || isAbsolute(relPath)) return null;
  const segments = relPath.replace(/\\/g, "/").split("/");
  if (segments.some((s) => s === "..")) return null;

  const startDir = dirname(fileURLToPath(fromUrl));
  // まずワークスペースルートを探索（最大 5 階層）
  let dir = startDir;
  for (let depth = 0; depth <= 5; depth++) {
    if (isWorkspaceRoot(dir)) {
      const wsCandidate = resolve(dir, relPath);
      if (isRegularFile(wsCandidate)) return wsCandidate;
      break;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  // スタンドアロン配置向けフォールバック（最大 4 階層）
  dir = startDir;
  for (let depth = 0; depth <= 4; depth++) {
    const candidate = resolve(dir, relPath);
    if (isRegularFile(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  const cwdCandidate = resolve(relPath);
  return isRegularFile(cwdCandidate) ? cwdCandidate : null;
}

/** グラフファイルの場所を基準に相対パスの `pxgraph.style.json` を読み込むローダーを返す。 */
export function makeStyleLoader(graphPath: string): StyleLoader {
  const baseDir = dirname(resolve(graphPath));
  return (relPath: string) => {
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (!existsSync(full)) {
      return { error: `ファイルが見つかりません（${full}）` };
    }
    try {
      return readFileSync(full, "utf8");
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
}

/** Phase 12: `extends` の相対パスを親ファイル基準で解決・読み込むローダーを返す。 */
export function makeGraphLoader(graphPath: string): GraphLoader {
  const rootDir = dirname(resolve(graphPath));
  return (relPath: string, fromPath?: string) => {
    const baseDir = fromPath ? dirname(resolve(fromPath)) : rootDir;
    const full = isAbsolute(relPath) ? relPath : resolve(baseDir, relPath);
    if (!existsSync(full)) {
      return { error: `ファイルが見つかりません（${full}）` };
    }
    try {
      return { text: readFileSync(full, "utf8"), resolvedPath: full };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
}
