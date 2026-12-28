// Phase 34: `pxgraph build` インクリメンタル SHA-256 キャッシュ（`.pxgraph-cache.json`）＆原子的ファイル書き出し。
// ツールバンドルハッシュ・ターゲット設定・全推移的入力ファイル（extends / style / style.nodeDefaults / image.load / scene サブグラフ / basePng）
// および生成済み全出力ファイルの SHA-256 を検証し、完全一致時のみ安全にスキップする。

import { mergeGraphObjects, parseJson, type JsonObject, type JsonValue } from "@pxgraph/core";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CACHE_SCHEMA_VERSION = 1;
export const BUILD_CACHE_FILENAME = ".pxgraph-cache.json";

export interface BuildCacheHd2dAsset {
  readonly albedo: string;
  readonly normal?: string;
  readonly emissive?: string;
  readonly specular?: string;
  readonly hasEmissivePixels?: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly kind?: string;
  readonly target?: string;
}

export interface BuildCacheTargetEntry {
  readonly inputHash: string;
  /** 絶対パス -> 出力ファイル SHA-256（16進 64文字）。 */
  readonly outputs: Readonly<Record<string, string>>;
  /** Phase 38: HD-2D 4ch サイドカー付きアセットのキャッシュ記録（ウォームキャッシュ時の統合マニフェスト再構築用）。 */
  readonly hd2dAssets?: readonly BuildCacheHd2dAsset[];
}

export interface BuildCacheFile {
  readonly version: number;
  readonly toolHash: string;
  readonly targets: Record<string, BuildCacheTargetEntry>;
}

let cachedToolHash: string | null = null;
let atomicTempCounter = 0;

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** シンボリックリンク・macOS/Windows の大文字小文字同一性を考慮した正規化パスキーを返す。 */
export function normalizePathKey(p: string): string {
  const abs = resolve(p);
  let canonical = abs;
  try {
    canonical = realpathSync(abs);
  } catch {
    // まだ存在しないパスは最寄りの実在親ディレクトリを実体化して結合する
    let cur = dirname(abs);
    while (cur !== dirname(cur) && !existsSync(cur)) {
      cur = dirname(cur);
    }
    try {
      if (existsSync(cur)) {
        const realParent = realpathSync(cur);
        const rel = relative(cur, abs);
        canonical = rel ? join(realParent, rel) : realParent;
      }
    } catch {
      canonical = abs;
    }
  }
  return process.platform === "darwin" || process.platform === "win32" ? canonical.toLowerCase() : canonical;
}

/** 指定パス自身または最寄りの実在親ディレクトリを返す（`--watch` 監視用）。 */
export function nearestExistingDir(filePath: string): string | null {
  let cur = resolve(filePath);
  if (existsSync(cur)) {
    try {
      return statSync(cur).isDirectory() ? cur : dirname(cur);
    } catch {
      return dirname(cur);
    }
  }
  cur = dirname(cur);
  for (;;) {
    if (existsSync(cur)) {
      try {
        if (statSync(cur).isDirectory()) return cur;
      } catch {
        return null;
      }
    }
    const parent = dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

/** 一時ファイル＋原子的リネームで安全にファイルを書き換える（排他作成・シンボリックリンク非追従・既存パーミッション保持）。 */
export function writeFileAtomic(destPath: string, content: string | Uint8Array): void {
  const abs = resolve(destPath);
  mkdirSync(dirname(abs), { recursive: true });
  let prevMode: number | undefined;
  try {
    const lst = lstatSync(abs);
    if (!lst.isSymbolicLink() && lst.isFile()) {
      prevMode = lst.mode & 0o777;
    }
  } catch {
    prevMode = undefined;
  }
  const nonce = randomBytes(6).toString("hex");
  const tmpPath = `${abs}.pxtmp.${process.pid}.${++atomicTempCounter}.${nonce}`;
  try {
    if (typeof content === "string") {
      writeFileSync(tmpPath, content, { encoding: "utf8", flag: "wx" });
    } else {
      writeFileSync(tmpPath, content, { flag: "wx" });
    }
    if (prevMode !== undefined) {
      try {
        chmodSync(tmpPath, prevMode);
      } catch {
        // Windows 等での chmod 失敗は無視
      }
    }
    renameSync(tmpPath, abs);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

/** CLI バンドル自身のハッシュ（ツール更新時にキャッシュを自動無効化）。 */
export function computeCliToolHash(): string {
  if (cachedToolHash !== null) return cachedToolHash;
  try {
    const selfPath = fileURLToPath(import.meta.url);
    if (existsSync(selfPath) && statSync(selfPath).isFile()) {
      cachedToolHash = createHash("sha256").update(readFileSync(selfPath)).digest("hex").slice(0, 24);
      return cachedToolHash;
    }
  } catch {
    // fallback
  }
  cachedToolHash = "pxgraph-dev";
  return cachedToolHash;
}

export function sha256File(filePath: string): string | null {
  try {
    if (!existsSync(filePath) || !statSync(filePath).isFile()) return null;
    return createHash("sha256").update(readFileSync(filePath)).digest("hex");
  } catch {
    return null;
  }
}

function isObj(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function readJsonObjSafe(absPath: string): JsonObject | null {
  if (!existsSync(absPath)) return null;
  try {
    if (!statSync(absPath).isFile()) return null;
    const parsed = parseJson(readFileSync(absPath, "utf8"));
    return isObj(parsed.value) ? parsed.value : null;
  } catch {
    return null;
  }
}

function resolveRel(baseDir: string, rel: string): string {
  return isAbsolute(rel) ? resolve(rel) : resolve(baseDir, rel);
}

/**
 * 1 つのグラフ（またはシーン）ファイル集合から推移的な依存ファイルをすべて収集する。
 * `extends` は宣言ファイル基準、継承マージ後の `style` / `style.nodeDefaults` / `image.load.file` は
 * 実行時コンパイラと同じくエントリグラフ基準で解決する。
 */
export function collectTransitiveFileDeps(entryFiles: readonly string[]): string[] {
  const deps = new Set<string>();
  const graphQueue: string[] = [];
  const queuedGraphs = new Set<string>();

  const addDep = (p: string): void => {
    deps.add(resolve(p));
  };

  const enqueueGraphOrScene = (p: string): void => {
    const abs = resolve(p);
    deps.add(abs);
    if (!queuedGraphs.has(abs)) {
      queuedGraphs.add(abs);
      graphQueue.push(abs);
    }
  };

  const scanStyleDefaultsForFiles = (styleAbs: string, entryDir: string): void => {
    addDep(styleAbs);
    const styleRoot = readJsonObjSafe(styleAbs);
    if (!styleRoot) return;
    // コアの style.ts は `defaults` キーを使用する（後方互換のため `nodeDefaults` も併せて走査）
    for (const defKey of ["defaults", "nodeDefaults"] as const) {
      const defMap = styleRoot[defKey];
      if (!isObj(defMap)) continue;
      for (const defVal of Object.values(defMap)) {
        if (!isObj(defVal)) continue;
        if (typeof defVal.file === "string" && defVal.file.trim()) {
          addDep(resolveRel(entryDir, defVal.file.trim()));
        }
      }
    }
  };

  const resolveMergedGraph = (fileAbs: string, chain: Set<string>): JsonObject | null => {
    const abs = resolve(fileAbs);
    addDep(abs);
    if (chain.has(abs)) return null;
    const raw = readJsonObjSafe(abs);
    if (!raw) return null;

    const extList: string[] = [];
    if (typeof raw.extends === "string" && raw.extends.trim()) {
      extList.push(raw.extends.trim());
    } else if (Array.isArray(raw.extends)) {
      for (const item of raw.extends) {
        if (typeof item === "string" && item.trim()) extList.push(item.trim());
      }
    }
    if (extList.length === 0) return raw;

    const nextChain = new Set(chain);
    nextChain.add(abs);
    const curDir = dirname(abs);
    let merged: JsonObject | null = null;
    for (const ext of extList) {
      const parentAbs = resolveRel(curDir, ext);
      const parentMerged = resolveMergedGraph(parentAbs, nextChain);
      if (parentMerged) {
        merged = merged ? mergeGraphObjects(merged, parentMerged) : parentMerged;
      }
    }
    return merged ? mergeGraphObjects(merged, raw) : raw;
  };

  const isSceneDocument = (absPath: string, root: JsonObject): boolean => {
    if (absPath.endsWith(".scene.px.json")) return true;
    return (
      isObj(root.tilesets) ||
      Array.isArray(root.foreground) ||
      Array.isArray(root.hud) ||
      Array.isArray(root.entities) ||
      (isObj(root.parallax) && typeof root.parallax.graph === "string")
    );
  };

  for (const f of entryFiles) enqueueGraphOrScene(f);

  while (graphQueue.length > 0) {
    const cur = graphQueue.shift()!;
    if (!cur.endsWith(".json")) continue;

    const raw = readJsonObjSafe(cur);
    if (!raw) continue;
    const entryDir = dirname(cur);

    // シーン定義（*.scene.px.json）のサブグラフ・スタイルを網羅収集
    if (isSceneDocument(cur, raw)) {
      if (typeof raw.style === "string" && raw.style.trim()) {
        scanStyleDefaultsForFiles(resolveRel(entryDir, raw.style.trim()), entryDir);
      }
      if (isObj(raw.parallax) && typeof raw.parallax.graph === "string" && raw.parallax.graph.trim()) {
        enqueueGraphOrScene(resolveRel(entryDir, raw.parallax.graph.trim()));
      }
      if (isObj(raw.tilesets)) {
        for (const ts of Object.values(raw.tilesets)) {
          if (isObj(ts) && typeof ts.graph === "string" && ts.graph.trim()) {
            enqueueGraphOrScene(resolveRel(entryDir, ts.graph.trim()));
          }
        }
      }
      if (Array.isArray(raw.foreground)) {
        for (const fg of raw.foreground) {
          if (isObj(fg) && typeof fg.graph === "string" && fg.graph.trim()) {
            enqueueGraphOrScene(resolveRel(entryDir, fg.graph.trim()));
          }
        }
      }
      if (Array.isArray(raw.hud)) {
        for (const h of raw.hud) {
          if (isObj(h) && typeof h.graph === "string" && h.graph.trim()) {
            enqueueGraphOrScene(resolveRel(entryDir, h.graph.trim()));
          }
        }
      }
      if (Array.isArray(raw.entities)) {
        for (const ent of raw.entities) {
          if (!isObj(ent)) continue;
          const entGraphAbs =
            typeof ent.graph === "string" && ent.graph.trim() ? resolveRel(entryDir, ent.graph.trim()) : undefined;
          if (entGraphAbs) {
            enqueueGraphOrScene(entGraphAbs);
          }
          if (typeof ent.style === "string" && ent.style.trim()) {
            const stAbs = resolveRel(entryDir, ent.style.trim());
            scanStyleDefaultsForFiles(stAbs, entGraphAbs ? dirname(entGraphAbs) : entryDir);
          }
        }
      }
      continue;
    }

    // 通常グラフ: extends を実コンパイラ同様にマージし、style / image.load をエントリ基準で解決
    const merged = resolveMergedGraph(cur, new Set());
    if (!merged) continue;

    if (typeof merged.style === "string" && merged.style.trim()) {
      scanStyleDefaultsForFiles(resolveRel(entryDir, merged.style.trim()), entryDir);
    }

    const scanNodesForFiles = (nodesVal: JsonValue | undefined): void => {
      if (!isObj(nodesVal)) return;
      for (const rawNode of Object.values(nodesVal)) {
        if (!isObj(rawNode)) continue;
        if (rawNode.type === "image.load" && typeof rawNode.file === "string" && rawNode.file.trim()) {
          addDep(resolveRel(entryDir, rawNode.file.trim()));
        }
      }
    };
    scanNodesForFiles(merged.nodes);
    if (isObj(merged.parts)) {
      for (const p of Object.values(merged.parts)) {
        if (isObj(p)) scanNodesForFiles(p.nodes);
      }
    }
  }

  return [...deps].sort(compareCodeUnits);
}

/** ターゲット設定 + 推移的入力ファイル集合 + strict フラグから決定的入力ハッシュを算出する。 */
export function computeTargetInputHash(
  targetSignature: unknown,
  inputFiles: readonly string[],
  strict: boolean,
): string {
  const h = createHash("sha256");
  h.update(`v${CACHE_SCHEMA_VERSION}\0`);
  h.update(computeCliToolHash()).update("\0");
  h.update(`strict=${strict ? 1 : 0}\0`);
  h.update(JSON.stringify(targetSignature)).update("\0");

  const deps = collectTransitiveFileDeps(inputFiles);
  for (const dep of deps) {
    const fileHash = sha256File(dep);
    h.update(dep).update("\0").update(fileHash ?? "MISSING").update("\0");
  }
  return h.digest("hex");
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function loadBuildCache(cachePath: string): BuildCacheFile {
  const toolHash = computeCliToolHash();
  const empty: BuildCacheFile = { version: CACHE_SCHEMA_VERSION, toolHash, targets: {} };
  if (!existsSync(cachePath)) return empty;
  try {
    const raw: unknown = JSON.parse(readFileSync(cachePath, "utf8"));
    if (!isPlainRecord(raw)) return empty;
    if (raw.version !== CACHE_SCHEMA_VERSION || raw.toolHash !== toolHash || !isPlainRecord(raw.targets)) {
      return empty;
    }
    const cleanTargets: Record<string, BuildCacheTargetEntry> = {};
    for (const [tName, entry] of Object.entries(raw.targets)) {
      if (!isPlainRecord(entry) || typeof entry.inputHash !== "string" || !isPlainRecord(entry.outputs)) {
        continue;
      }
      const cleanOutputs: Record<string, string> = {};
      let valid = true;
      for (const [outP, hashVal] of Object.entries(entry.outputs)) {
        if (typeof hashVal !== "string") {
          valid = false;
          break;
        }
        cleanOutputs[outP] = hashVal;
      }
      if (valid) {
        let hd2dAssets: BuildCacheHd2dAsset[] | undefined;
        let hd2dValid = true;
        if (entry.hd2dAssets !== undefined) {
          if (!Array.isArray(entry.hd2dAssets)) {
            hd2dValid = false;
          } else {
            hd2dAssets = [];
            for (const rawAsset of entry.hd2dAssets) {
              if (!isPlainRecord(rawAsset) || typeof rawAsset.albedo !== "string" || !rawAsset.albedo.trim()) {
                hd2dValid = false;
                break;
              }
              hd2dAssets.push({
                albedo: rawAsset.albedo,
                ...(typeof rawAsset.normal === "string" ? { normal: rawAsset.normal } : {}),
                ...(typeof rawAsset.emissive === "string" ? { emissive: rawAsset.emissive } : {}),
                ...(typeof rawAsset.specular === "string" ? { specular: rawAsset.specular } : {}),
                ...(typeof rawAsset.hasEmissivePixels === "boolean" ? { hasEmissivePixels: rawAsset.hasEmissivePixels } : {}),
                ...(typeof rawAsset.width === "number" ? { width: rawAsset.width } : {}),
                ...(typeof rawAsset.height === "number" ? { height: rawAsset.height } : {}),
                ...(typeof rawAsset.kind === "string" ? { kind: rawAsset.kind } : {}),
                ...(typeof rawAsset.target === "string" ? { target: rawAsset.target } : {}),
              });
            }
          }
        }
        // hd2dAssets が破損していたキャッシュエントリは無効化し、欠落資産のままマニフェスト化しない
        if (hd2dValid) {
          cleanTargets[tName] = {
            inputHash: entry.inputHash,
            outputs: cleanOutputs,
            ...(hd2dAssets !== undefined ? { hd2dAssets } : {}),
          };
        }
      }
    }
    return {
      version: CACHE_SCHEMA_VERSION,
      toolHash,
      targets: cleanTargets,
    };
  } catch {
    return empty;
  }
}

export function saveBuildCache(cachePath: string, cache: BuildCacheFile): void {
  writeFileAtomic(cachePath, JSON.stringify(cache, null, 2) + "\n");
}

export function clearBuildCache(cachePath: string): boolean {
  if (!existsSync(cachePath)) return false;
  rmSync(cachePath, { force: true });
  return true;
}

/** キャッシュエントリが入力ハッシュ一致かつ全出力ファイルの SHA-256 が現在ディスクと一致しているか検証する。 */
export function isTargetCacheValid(
  cache: BuildCacheFile,
  targetName: string,
  expectedInputHash: string,
): boolean {
  const entry = cache.targets[targetName];
  if (!entry || typeof entry.inputHash !== "string" || entry.inputHash !== expectedInputHash) return false;
  if (!isPlainRecord(entry.outputs)) return false;
  const outputEntries = Object.entries(entry.outputs);
  if (outputEntries.length === 0) return false;
  for (const [outPath, expectedHash] of outputEntries) {
    if (typeof expectedHash !== "string") return false;
    const actualHash = sha256File(outPath);
    if (actualHash === null || actualHash !== expectedHash) return false;
  }
  return true;
}

/** 複数グラフの lintIgnore 集合の積集合（全寄与グラフが明示無視したコードのみ抑止）を返す。 */
export function intersectLintIgnore(
  lists: readonly (readonly string[] | undefined)[],
): string[] | undefined {
  if (lists.length === 0) return undefined;
  let common: Set<string> | null = null;
  for (const list of lists) {
    if (!list || list.length === 0) return undefined;
    const cur = new Set(list);
    if (common === null) {
      common = cur;
    } else {
      for (const code of [...common]) {
        if (!cur.has(code)) common.delete(code);
      }
      if (common.size === 0) return undefined;
    }
  }
  return common && common.size > 0 ? [...common] : undefined;
}

function getFileInodeKey(p: string): string | null {
  try {
    const st = statSync(p);
    if (!st.isFile()) return null;
    if (st.ino === 0 && st.dev === 0) return null;
    return `${st.dev}:${st.ino}`;
  } catch {
    return null;
  }
}

/**
 * 出力ファイル群と保護対象（入力ファイル・設定ファイル等）間の衝突・ディレクトリ/祖先衝突・
 * ハードリンク共有 inode 上書きを一括検証し、全件を一時ファイル経由の原子的置換でコミットする。
 * 途中失敗時は作成した一時ファイルおよび置換済みファイルを可能な限りロールバックする。
 */
export function stageAndCommitFilesAtomic(
  writes: readonly { readonly path: string; readonly data: string | Uint8Array }[],
  protectedPaths: readonly string[],
  contextLabel = "出力",
): void {
  const protectedKeys = new Set<string>();
  const protectedInodes = new Set<string>();
  for (const p of protectedPaths) {
    protectedKeys.add(normalizePathKey(p));
    const ino = getFileInodeKey(p);
    if (ino) protectedInodes.add(ino);
  }

  const seenKeys = new Set<string>();
  const plannedParents = new Set<string>();
  const normalizedWrites: Array<{ abs: string; key: string; data: string | Uint8Array }> = [];

  for (const w of writes) {
    const abs = resolve(w.path);
    const key = normalizePathKey(abs);
    if (protectedKeys.has(key)) {
      throw new Error(`${contextLabel}: 出力ファイル "${abs}" が入力ファイルまたは設定ファイルと同一パスになるため上書きを拒否しました。`);
    }
    const existingIno = getFileInodeKey(abs);
    if (existingIno && protectedInodes.has(existingIno)) {
      throw new Error(
        `${contextLabel}: 出力先 "${abs}" が入力ファイルとハードリンクで同一実体を共有しているため上書きを拒否しました。`,
      );
    }
    if (seenKeys.has(key)) {
      throw new Error(`${contextLabel}: 出力ファイル "${abs}" がジョブ内の別出力と衝突しています。名前または出力先を見直してください。`);
    }
    if (existsSync(abs) && statSync(abs).isDirectory()) {
      throw new Error(`${contextLabel}: 出力先 "${abs}" に同名のディレクトリが存在するため書き込めません。`);
    }
    // 親ディレクトリ経路に既存通常ファイルが存在する場合は mkdirSync 前に拒否
    let ancestor = dirname(abs);
    for (;;) {
      const aKey = normalizePathKey(ancestor);
      plannedParents.add(aKey);
      if (existsSync(ancestor)) {
        try {
          if (!statSync(ancestor).isDirectory()) {
            throw new Error(`${contextLabel}: 出力先 "${abs}" の親パス "${ancestor}" が通常ファイルのためディレクトリを作成できません。`);
          }
        } catch (err) {
          if (err instanceof Error && err.message.includes("親パス")) throw err;
        }
        break;
      }
      const next = dirname(ancestor);
      if (next === ancestor) break;
      ancestor = next;
    }
    seenKeys.add(key);
    normalizedWrites.push({ abs, key, data: w.data });
  }

  // 計画内のファイルパスが別ファイルの祖先ディレクトリになっていないか検証
  for (const nw of normalizedWrites) {
    if (plannedParents.has(nw.key)) {
      throw new Error(
        `${contextLabel}: 出力ファイル "${nw.abs}" が別出力の親ディレクトリと衝突しています（reportDir / out の指定を見直してください）。`,
      );
    }
  }

  // 全件を一時ファイルへ先に書き出してから置換コミット（途中失敗時はロールバック）
  const staged: Array<{ abs: string; tmp: string; backup?: Uint8Array; existed: boolean }> = [];
  const committed: Array<{ abs: string; backup?: Uint8Array; existed: boolean }> = [];
  try {
    for (const nw of normalizedWrites) {
      mkdirSync(dirname(nw.abs), { recursive: true });
      const existed = existsSync(nw.abs);
      let backup: Uint8Array | undefined;
      if (existed) {
        try {
          backup = new Uint8Array(readFileSync(nw.abs));
        } catch {
          backup = undefined;
        }
      }
      const tmp = `${nw.abs}.pxtmp.${process.pid}.${++atomicTempCounter}.${randomBytes(4).toString("hex")}`;
      if (typeof nw.data === "string") writeFileSync(tmp, nw.data, "utf8");
      else writeFileSync(tmp, nw.data);
      staged.push({ abs: nw.abs, tmp, backup, existed });
    }
    for (const s of staged) {
      renameSync(s.tmp, s.abs);
      committed.push({ abs: s.abs, backup: s.backup, existed: s.existed });
    }
  } catch (err) {
    for (const s of staged) {
      try {
        if (existsSync(s.tmp)) rmSync(s.tmp, { force: true });
      } catch {
        // best-effort cleanup
      }
    }
    for (let i = committed.length - 1; i >= 0; i--) {
      const c = committed[i]!;
      try {
        if (c.existed && c.backup) writeFileSync(c.abs, c.backup);
        else if (!c.existed && existsSync(c.abs)) rmSync(c.abs, { force: true });
      } catch {
        // best-effort rollback
      }
    }
    throw err;
  }
}

/** ディレクトリ配下の全通常ファイル（キャッシュ・一時ファイル除く）を収集する。 */
export function snapshotDirFiles(dir: string): Map<string, { mtimeMs: number; size: number }> {
  const map = new Map<string, { mtimeMs: number; size: number }>();
  if (!existsSync(dir)) return map;
  const walk = (cur: string): void => {
    let entries;
    try {
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = join(cur, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile() && ent.name !== BUILD_CACHE_FILENAME && !ent.name.includes(".pxtmp.")) {
        try {
          const st = statSync(full);
          map.set(resolve(full), { mtimeMs: st.mtimeMs, size: st.size });
        } catch {
          // ignore transient file
        }
      }
    }
  };
  walk(dir);
  return map;
}
