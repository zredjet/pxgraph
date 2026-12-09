import type { GraphLoader, StyleLoader } from "@pxgraph/core";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";

/** シーン定義や着せ替え定義ではなく通常の単体アセットグラフ（`*.px.json`）かを判定する。 */
export function isAssetGraphFile(fileName: string): boolean {
  return fileName.endsWith(".px.json") && !fileName.endsWith(".scene.px.json") && !fileName.endsWith(".wardrobe.px.json");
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
