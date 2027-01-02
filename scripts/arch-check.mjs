// pxgraph 静的アーキテクチャ検査 & 構造ラチェット（Stage 1-1）。
// TypeScript 7.0.2 はルートから createSourceFile を提供しないため、
// 既存の esbuild.transformSync（verbatimModuleSyntax: true）＋ vitest/node の parseAst で
// 型構文・コメントを安全に除去した ESTree AST を構築し、以下を検証する:
//   1. パッケージ内ランタイム循環依存 0 件（Tarjan SCC）
//   2. 層境界（core の純 TS、graph -> edit/render/features 禁止、render -> features 禁止、runtime ゼロ依存、editor/test -> src/main 禁止）
//   3. 決定性ガード（全 packages/core/src/** でシャドーイングされていない非決定グローバル API 禁止）
//   4. 新規 phase* ファイル作成禁止（baseline allowlist ラチェット）
//   5. ファイルサイズラチェット（既存大ファイルは上限超過禁止、新規 800 行超は禁止、新規 600 行超は警告、movedFrom 1 対 1・移動元削除必須）
//   6. E2E 直接 chromium.launch 数・旧 CLI/MCP 手動ディスパッチ分岐数のラチェット
//
// 使い方:
//   node scripts/arch-check.mjs [--json] [--update-ratchet] [--init-baseline [--force]]

import { transformSync } from "esbuild";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, extname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAst } from "vitest/node";

const DEFAULT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const NEW_FILE_HARD_LIMIT = 800;
const NEW_FILE_WARN_LIMIT = 600;
const TRANSFORM_TSCONFIG = JSON.stringify({
  compilerOptions: {
    verbatimModuleSyntax: true,
    target: "es2023",
    jsx: "react-jsx",
  },
});

const TS_SOURCE_EXTS = [".ts", ".tsx", ".mts", ".cts"];
const GLOBALS_ROOT_NAMES = new Set(["globalThis", "window", "self"]);
const BANNED_DETERMINISM_GLOBALS = new Set(["Date", "performance", "Intl", "crypto", "process"]);

function toPosix(p) {
  return p.replace(/\\/g, "/");
}

function isTsSourceFile(name) {
  if (name.endsWith(".d.ts") || name.endsWith(".d.mts") || name.endsWith(".d.cts")) return false;
  return TS_SOURCE_EXTS.some((ext) => name.endsWith(ext));
}

function walkTsFiles(dir, rootDir, out = [], symlinks = []) {
  if (!existsSync(dir)) return { files: out, symlinks };
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = join(dir, entry.name);
    const lst = lstatSync(full);
    if (lst.isSymbolicLink()) {
      symlinks.push(toPosix(relative(rootDir, full)));
      continue;
    }
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "out" || entry.name.startsWith(".")) continue;
      walkTsFiles(full, rootDir, out, symlinks);
    } else if (isTsSourceFile(entry.name)) {
      out.push(toPosix(relative(rootDir, full)));
    }
  }
  return { files: out, symlinks };
}

function countLines(code) {
  if (code.length === 0) return 0;
  const trimmed = code.endsWith("\n") ? code.slice(0, -1) : code;
  return trimmed.split("\n").length;
}

/** TS/TSX ソースを型・コメント除去しつつランタイム import/re-export を保ったまま ESTree AST に変換する。 */
export function parseRuntimeAst(code, relPath) {
  const isTsx = relPath.endsWith(".tsx") || relPath.endsWith(".jsx");
  const transformed = transformSync(code, {
    loader: isTsx ? "tsx" : "ts",
    jsx: "automatic",
    format: "esm",
    tsconfigRaw: TRANSFORM_TSCONFIG,
    sourcefile: relPath,
  });
  return parseAst(transformed.code);
}

function collectPatternNames(pattern, target) {
  if (!pattern || typeof pattern !== "object") return;
  switch (pattern.type) {
    case "Identifier":
      target.add(pattern.name);
      break;
    case "AssignmentPattern":
      collectPatternNames(pattern.left, target);
      break;
    case "RestElement":
      collectPatternNames(pattern.argument, target);
      break;
    case "ArrayPattern":
      for (const el of pattern.elements ?? []) collectPatternNames(el, target);
      break;
    case "ObjectPattern":
      for (const prop of pattern.properties ?? []) {
        if (prop.type === "RestElement") collectPatternNames(prop.argument, target);
        else collectPatternNames(prop.value, target);
      }
      break;
  }
}

function getStaticStringValue(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && (node.expressions?.length ?? 0) === 0 && node.quasis?.length === 1) {
    return node.quasis[0].value?.cooked ?? node.quasis[0].value?.raw ?? null;
  }
  return null;
}

function getStaticPropName(node) {
  if (!node) return null;
  if (node.type === "MemberExpression") {
    if (!node.computed && node.property?.type === "Identifier") return node.property.name;
    if (node.computed) return getStaticStringValue(node.property);
  }
  return null;
}

function getObjectPropKeyName(prop) {
  if (!prop || prop.type !== "Property") return null;
  if (!prop.computed && prop.key?.type === "Identifier") return prop.key.name;
  return getStaticStringValue(prop.key);
}

function unwrapGlobalObject(node, isShadowed) {
  if (!node) return null;
  if (node.type === "ChainExpression") return unwrapGlobalObject(node.expression, isShadowed);
  if (node.type === "Identifier") {
    return isShadowed(node.name) ? null : node.name;
  }
  if (node.type === "MemberExpression") {
    const objName = unwrapGlobalObject(node.object, isShadowed);
    if (objName && GLOBALS_ROOT_NAMES.has(objName)) {
      return getStaticPropName(node);
    }
  }
  return null;
}

/** `var` 宣言を最も近い関数/モジュールスコープへ巻き上げるために再帰収集する。 */
function hoistVarDeclarations(node, fnScope) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) hoistVarDeclarations(item, fnScope);
    return;
  }
  if (typeof node.type !== "string") return;
  // 入れ子の関数境界は越えない
  if (
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression"
  ) {
    return;
  }
  if (node.type === "VariableDeclaration" && node.kind === "var") {
    for (const d of node.declarations ?? []) collectPatternNames(d.id, fnScope);
  }
  for (const key of Object.keys(node)) {
    if (key === "type" || key === "start" || key === "end" || key === "loc" || key === "range") continue;
    hoistVarDeclarations(node[key], fnScope);
  }
}

function countLegacyDispatchExpr(expr, checkLegacyCli, checkLegacyMcp) {
  let cli = 0;
  let mcp = 0;
  const walk = (n) => {
    if (!n || typeof n !== "object") return;
    if (n.type === "LogicalExpression") {
      walk(n.left);
      walk(n.right);
      return;
    }
    if (n.type === "BinaryExpression" && n.operator === "===") {
      const checkSide = (left, right) => {
        const rightStr = getStaticStringValue(right);
        if (left?.type === "Identifier" && rightStr !== null) {
          if (checkLegacyCli && left.name === "cmd" && !rightStr.startsWith("-")) cli++;
          if (checkLegacyMcp && left.name === "name" && rightStr.startsWith("px_")) mcp++;
        }
      };
      checkSide(n.left, n.right);
      checkSide(n.right, n.left);
    }
  };
  walk(expr);
  return { cli, mcp };
}

/**
 * 単一ファイルのランタイム import/re-export・非決定性 API・直接 chromium.launch・旧手動分岐を AST 抽出する。
 */
export function analyzeFile(code, relPath, options = {}) {
  const ast = parseRuntimeAst(code, relPath);
  const imports = [];
  const dynamicImports = [];
  const nonDetHits = [];
  let directChromiumLaunch = 0;
  let legacyCliDispatch = 0;
  let legacyMcpDispatch = 0;

  const checkNonDet = Boolean(options.checkDeterminism);
  const checkChromium = Boolean(options.checkChromiumLaunch);
  const checkLegacyCli = Boolean(options.checkLegacyCliDispatch);
  const checkLegacyMcp = Boolean(options.checkLegacyMcpDispatch);

  const scopes = [new Set()];
  const isShadowed = (name) => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i].has(name)) return true;
    }
    return false;
  };

  function hoistLexicalDeclarations(stmts, scope) {
    if (!Array.isArray(stmts)) return;
    for (const st of stmts) {
      if (!st || typeof st !== "object") continue;
      if (st.type === "ImportDeclaration") {
        for (const sp of st.specifiers ?? []) {
          if (sp.local?.name) scope.add(sp.local.name);
        }
      } else if (st.type === "FunctionDeclaration" && st.id?.name) {
        scope.add(st.id.name);
      } else if (st.type === "ClassDeclaration" && st.id?.name) {
        scope.add(st.id.name);
      } else if (st.type === "VariableDeclaration" && st.kind !== "var") {
        for (const d of st.declarations ?? []) collectPatternNames(d.id, scope);
      } else if (st.type === "ExportNamedDeclaration" && st.declaration) {
        hoistLexicalDeclarations([st.declaration], scope);
      } else if (st.type === "ExportDefaultDeclaration" && st.declaration) {
        if ((st.declaration.type === "FunctionDeclaration" || st.declaration.type === "ClassDeclaration") && st.declaration.id?.name) {
          scope.add(st.declaration.id.name);
        }
      }
    }
  }

  hoistLexicalDeclarations(ast.body, scopes[0]);
  hoistVarDeclarations(ast.body, scopes[0]);

  function isNonValueIdentifierPosition(parent, parentKey) {
    return (
      (parent?.type === "VariableDeclarator" && parentKey === "id") ||
      ((parent?.type === "FunctionDeclaration" ||
        parent?.type === "FunctionExpression" ||
        parent?.type === "ClassDeclaration" ||
        parent?.type === "ClassExpression") &&
        parentKey === "id") ||
      (parent?.type === "Property" && parentKey === "key" && !parent.computed) ||
      (parent?.type === "MethodDefinition" && parentKey === "key" && !parent.computed) ||
      (parent?.type === "PropertyDefinition" && parentKey === "key" && !parent.computed) ||
      (parent?.type === "MemberExpression" && parentKey === "property" && !parent.computed) ||
      (parent?.type === "MemberExpression" && parentKey === "object") ||
      parent?.type === "ImportSpecifier" ||
      parent?.type === "ImportDefaultSpecifier" ||
      parent?.type === "ImportNamespaceSpecifier" ||
      parent?.type === "ExportSpecifier" ||
      (parent?.type === "LabeledStatement" && parentKey === "label") ||
      (parent?.type === "BreakStatement" && parentKey === "label") ||
      (parent?.type === "ContinueStatement" && parentKey === "label")
    );
  }

  function checkDeterminismInPatternInit(idPattern, initNode) {
    if (!checkNonDet || !initNode) return;
    const initRoot = unwrapGlobalObject(initNode, isShadowed);
    if (!initRoot) return;
    if (initRoot === "Math") {
      if (idPattern.type === "Identifier") {
        nonDetHits.push("Math(alias)");
      } else if (idPattern.type === "ObjectPattern") {
        for (const prop of idPattern.properties ?? []) {
          if (prop.type === "RestElement") {
            nonDetHits.push("Math(rest)");
          } else if (getObjectPropKeyName(prop) === "random") {
            nonDetHits.push("Math.random");
          }
        }
      }
    } else if (GLOBALS_ROOT_NAMES.has(initRoot) && idPattern.type === "ObjectPattern") {
      for (const prop of idPattern.properties ?? []) {
        if (prop.type === "RestElement") {
          nonDetHits.push(`${initRoot}(rest)`);
        } else {
          const key = getObjectPropKeyName(prop);
          if (key === "Math" || (key && BANNED_DETERMINISM_GLOBALS.has(key))) {
            nonDetHits.push(`${initRoot}.${key}`);
          }
        }
      }
    } else if (BANNED_DETERMINISM_GLOBALS.has(initRoot)) {
      nonDetHits.push(initRoot);
    }
  }

  function visit(node, parent, parentKey) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, parent, parentKey);
      return;
    }
    if (typeof node.type !== "string") return;

    // 1. ランタイム import / re-export / 動的 import / require() 収集
    if (node.type === "ImportDeclaration" && typeof node.source?.value === "string") {
      imports.push(node.source.value);
    } else if (node.type === "ExportAllDeclaration" && typeof node.source?.value === "string") {
      imports.push(node.source.value);
    } else if (node.type === "ExportNamedDeclaration" && typeof node.source?.value === "string") {
      imports.push(node.source.value);
    } else if (node.type === "ImportExpression") {
      const staticSpec = getStaticStringValue(node.source);
      if (staticSpec !== null) imports.push(staticSpec);
      else dynamicImports.push("import(<dynamic>)");
    } else if (
      node.type === "CallExpression" &&
      node.callee?.type === "Identifier" &&
      node.callee.name === "require" &&
      !isShadowed("require")
    ) {
      const staticSpec = getStaticStringValue(node.arguments?.[0]);
      if (staticSpec !== null) imports.push(staticSpec);
      else dynamicImports.push("require(<dynamic>)");
    }

    // 2. 決定性ガード（シャドーイング・型位置を除外しつつエイリアス・分割代入・テンプレート参照も検出）
    if (checkNonDet) {
      if (node.type === "VariableDeclarator" && node.init) {
        checkDeterminismInPatternInit(node.id, node.init);
      } else if (node.type === "AssignmentExpression" && node.right) {
        checkDeterminismInPatternInit(node.left, node.right);
      } else if (node.type === "MemberExpression") {
        const rootName = unwrapGlobalObject(node.object, isShadowed);
        const prop = getStaticPropName(node);
        if (rootName === "Math" && prop === "random") {
          nonDetHits.push("Math.random");
        } else if (rootName === "Math" && node.computed && prop === null) {
          nonDetHits.push("Math[<computed>]");
        } else if (rootName && BANNED_DETERMINISM_GLOBALS.has(rootName)) {
          nonDetHits.push(`${rootName}.${prop ?? "<computed>"}`);
        } else if (rootName && GLOBALS_ROOT_NAMES.has(rootName) && prop && BANNED_DETERMINISM_GLOBALS.has(prop)) {
          nonDetHits.push(`${rootName}.${prop}`);
        }
      } else if (node.type === "Identifier" && BANNED_DETERMINISM_GLOBALS.has(node.name) && !isShadowed(node.name)) {
        if (!isNonValueIdentifierPosition(parent, parentKey)) {
          nonDetHits.push(node.name);
        }
      }
    }

    // 3. 直接 chromium.launch 検出（chromium.launch() および playwright.chromium.launch()）
    if (checkChromium && node.type === "CallExpression" && node.callee?.type === "MemberExpression") {
      if (getStaticPropName(node.callee) === "launch") {
        const obj = node.callee.object;
        if (
          (obj?.type === "Identifier" && obj.name === "chromium") ||
          (obj?.type === "MemberExpression" && getStaticPropName(obj) === "chromium")
        ) {
          directChromiumLaunch++;
        }
      }
    }

    // 4. 旧 CLI / MCP 手動分岐カウント（if && / || および switch(cmd|name)）
    if (checkLegacyCli || checkLegacyMcp) {
      if (node.type === "IfStatement") {
        const { cli, mcp } = countLegacyDispatchExpr(node.test, checkLegacyCli, checkLegacyMcp);
        legacyCliDispatch += cli;
        legacyMcpDispatch += mcp;
      } else if (node.type === "SwitchStatement" && node.discriminant?.type === "Identifier") {
        const dName = node.discriminant.name;
        for (const c of node.cases ?? []) {
          const testStr = getStaticStringValue(c.test);
          if (testStr === null) continue;
          if (checkLegacyCli && dName === "cmd" && !testStr.startsWith("-")) legacyCliDispatch++;
          if (checkLegacyMcp && dName === "name" && testStr.startsWith("px_")) legacyMcpDispatch++;
        }
      }
    }

    // 5. レキシカルスコープ管理
    // 関数: 引数デフォルト値はボディ宣言の影響を受けないため、引数スコープとボディスコープを分離する
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      const paramScope = new Set();
      if (node.id?.name) paramScope.add(node.id.name);
      scopes.push(paramScope);
      const visitParamPattern = (pat) => {
        if (!pat || typeof pat !== "object") return;
        if (pat.type === "AssignmentPattern") {
          visit(pat.right, pat, "right");
          visitParamPattern(pat.left);
        } else if (pat.type === "ArrayPattern") {
          for (const el of pat.elements ?? []) visitParamPattern(el);
        } else if (pat.type === "ObjectPattern") {
          for (const prop of pat.properties ?? []) {
            if (prop.type === "RestElement") visitParamPattern(prop.argument);
            else {
              if (prop.computed) visit(prop.key, prop, "key");
              visitParamPattern(prop.value);
            }
          }
        } else if (pat.type === "RestElement") {
          visitParamPattern(pat.argument);
        } else if (pat.type === "Identifier") {
          paramScope.add(pat.name);
        }
      };
      for (const p of node.params ?? []) visitParamPattern(p);
      const bodyScope = new Set();
      if (node.body?.type === "BlockStatement") {
        hoistLexicalDeclarations(node.body.body, bodyScope);
        hoistVarDeclarations(node.body.body, bodyScope);
      }
      scopes.push(bodyScope);
      visit(node.body, node, "body");
      scopes.pop();
      scopes.pop();
      return;
    }

    let pushedScope = false;
    if (
      node.type === "BlockStatement" &&
      parent?.type !== "FunctionDeclaration" &&
      parent?.type !== "FunctionExpression" &&
      parent?.type !== "ArrowFunctionExpression"
    ) {
      const blkScope = new Set();
      hoistLexicalDeclarations(node.body, blkScope);
      scopes.push(blkScope);
      pushedScope = true;
    } else if (node.type === "SwitchStatement") {
      const switchScope = new Set();
      for (const c of node.cases ?? []) hoistLexicalDeclarations(c.consequent, switchScope);
      scopes.push(switchScope);
      pushedScope = true;
    } else if (node.type === "ForStatement" || node.type === "ForInStatement" || node.type === "ForOfStatement") {
      const loopScope = new Set();
      const decl = node.type === "ForStatement" ? node.init : node.left;
      if (decl?.type === "VariableDeclaration" && decl.kind !== "var") {
        for (const d of decl.declarations ?? []) collectPatternNames(d.id, loopScope);
      }
      scopes.push(loopScope);
      pushedScope = true;
    } else if (node.type === "CatchClause") {
      const catchScope = new Set();
      collectPatternNames(node.param, catchScope);
      if (node.body?.type === "BlockStatement") hoistLexicalDeclarations(node.body.body, catchScope);
      scopes.push(catchScope);
      pushedScope = true;
    }

    for (const key of Object.keys(node)) {
      if (key === "type" || key === "start" || key === "end" || key === "loc" || key === "range") continue;
      visit(node[key], node, key);
    }

    if (pushedScope) scopes.pop();
  }

  visit(ast, null, null);

  return {
    relPath,
    lines: countLines(code),
    imports,
    dynamicImports,
    nonDetHits,
    directChromiumLaunch,
    legacyCliDispatch,
    legacyMcpDispatch,
  };
}

function resolveRelativeImport(fromRel, rawSpec, allFileSet) {
  const cleanSpec = rawSpec.split(/[?#]/, 1)[0];
  const isDirOnly = cleanSpec === "." || cleanSpec === ".." || cleanSpec.endsWith("/");
  const baseDir = posix.dirname(fromRel);
  let target = posix.normalize(posix.join(baseDir, cleanSpec));
  if (target.length > 1 && target.endsWith("/")) {
    target = target.slice(0, -1);
  }

  const ext = extname(target);
  const candidates = [];
  if (isDirOnly) {
    for (const tsExt of TS_SOURCE_EXTS) candidates.push(posix.join(target, `index${tsExt}`));
  } else if (TS_SOURCE_EXTS.includes(ext)) {
    candidates.push(target);
  } else if (ext === ".js") {
    const stem = target.slice(0, -3);
    candidates.push(`${stem}.ts`, `${stem}.tsx`, target);
  } else if (ext === ".jsx") {
    const stem = target.slice(0, -4);
    candidates.push(`${stem}.tsx`, `${stem}.ts`, target);
  } else if (ext === ".mjs") {
    const stem = target.slice(0, -4);
    candidates.push(`${stem}.mts`, `${stem}.ts`, target);
  } else if (ext === ".cjs") {
    const stem = target.slice(0, -4);
    candidates.push(`${stem}.cts`, `${stem}.ts`, target);
  } else {
    for (const tsExt of TS_SOURCE_EXTS) candidates.push(`${target}${tsExt}`);
    for (const tsExt of TS_SOURCE_EXTS) candidates.push(posix.join(target, `index${tsExt}`));
  }
  for (const c of candidates) {
    if (allFileSet.has(c)) return c;
  }
  return target;
}

/** Tarjan 強連結成分（SCC）でランタイム循環依存をすべて列挙する。 */
export function findCycles(adjMap) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const cycles = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    for (const w of adjMap.get(v) ?? []) {
      if (!adjMap.has(w)) continue;
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc = [];
      for (;;) {
        const w = stack.pop();
        onStack.delete(w);
        scc.push(w);
        if (w === v) break;
      }
      if (scc.length > 1) {
        cycles.push(scc.sort());
      } else if (scc.length === 1 && (adjMap.get(v) ?? []).includes(v)) {
        cycles.push([v, v]);
      }
    }
  }

  for (const node of [...adjMap.keys()].sort()) {
    if (!indices.has(node)) strongConnect(node);
  }
  return cycles;
}

function validateBaselineShape(baseline) {
  const errs = [];
  if (!baseline || typeof baseline !== "object" || Array.isArray(baseline)) {
    return ["[BASELINE] scripts/arch-baseline.json がオブジェクトではありません。"];
  }
  if (!Array.isArray(baseline.allowedPhaseFiles)) {
    errs.push("[BASELINE] allowedPhaseFiles は配列である必要があります。");
  }
  if (!baseline.largeFileCaps || typeof baseline.largeFileCaps !== "object" || Array.isArray(baseline.largeFileCaps)) {
    errs.push("[BASELINE] largeFileCaps はオブジェクトである必要があります。");
  }
  for (const key of ["maxDirectChromiumLaunch", "maxLegacyCliDispatch", "maxLegacyMcpDispatch"]) {
    if (typeof baseline[key] !== "number" || !Number.isInteger(baseline[key]) || baseline[key] < 0) {
      errs.push(`[BASELINE] ${key} は 0 以上の整数である必要があります。`);
    }
  }
  return errs;
}

export function analyzeRepo(rootDir = DEFAULT_ROOT, options = {}) {
  const baselinePath = options.baselinePath ?? join(rootDir, "scripts/arch-baseline.json");
  const baseline =
    options.baseline !== undefined
      ? options.baseline
      : existsSync(baselinePath)
        ? JSON.parse(readFileSync(baselinePath, "utf8"))
        : null;

  const walked = walkTsFiles(join(rootDir, "packages"), rootDir);
  const srcFiles = walked.files.filter((p) => p.includes("/src/"));
  const testFiles = walked.files.filter((p) => p.includes("/test/"));
  const allFiles = [...srcFiles, ...testFiles];
  const allFileSet = new Set(allFiles);

  const errors = [];
  const warnings = [];
  for (const sym of walked.symlinks) {
    if (sym.includes("/src/") || sym.includes("/test/")) {
      errors.push(`[SYMLINK] packages 配下のシンボリックリンク "${sym}" は層・決定性検査を回避するため禁止されています。`);
    }
  }
  if (baseline !== null) {
    const shapeErrs = validateBaselineShape(baseline);
    errors.push(...shapeErrs);
  }
  const validBaseline = baseline && errors.filter((e) => e.startsWith("[BASELINE]")).length === 0 ? baseline : null;

  // movedFrom 1 対 1 制約と移動元削除検証（上限クローン防止）
  const validMovedFrom = new Map();
  if (validBaseline?.movedFrom && typeof validBaseline.movedFrom === "object") {
    const seenSources = new Map();
    for (const [newFile, oldFile] of Object.entries(validBaseline.movedFrom)) {
      if (typeof oldFile !== "string") {
        errors.push(`[SIZE_RATCHET] movedFrom["${newFile}"] の移動元が文字列ではありません。`);
        continue;
      }
      if (allFileSet.has(oldFile)) {
        errors.push(`[SIZE_RATCHET] movedFrom["${newFile}"] -> "${oldFile}" は移動元ファイルがまだ存在するため上限を引き継げません。`);
        continue;
      }
      if (seenSources.has(oldFile)) {
        errors.push(
          `[SIZE_RATCHET] movedFrom の移動元 "${oldFile}" が複数ファイル（${seenSources.get(oldFile)}, ${newFile}）へ重複割り当てされています。`,
        );
        continue;
      }
      seenSources.set(oldFile, newFile);
      validMovedFrom.set(newFile, oldFile);
    }
  }

  const srcAdj = new Map();
  const observedPhaseFiles = [];
  const observedLargeFiles = {};
  let totalDirectChromiumLaunch = 0;
  let totalLegacyCliDispatch = 0;
  let totalLegacyMcpDispatch = 0;

  for (const relPath of allFiles) {
    const code = readFileSync(join(rootDir, relPath), "utf8");
    const isSrc = relPath.includes("/src/");
    const isCoreSrc = relPath.startsWith("packages/core/src/");
    const isRuntimeSrc = relPath.startsWith("packages/runtime/src/");
    const isCliTest = relPath.startsWith("packages/cli/test/");
    const isEditorTest = relPath.startsWith("packages/editor/test/");
    const isSharedBrowserHelper =
      relPath === "packages/cli/test/helpers/shared-browser.ts" ||
      relPath === "packages/cli/test/helpers/e2e-global-setup.ts";

    const isDeterministicRuntime =
      relPath === "packages/runtime/src/lutLighting.ts" ||
      relPath === "packages/runtime/src/transitions.ts" ||
      relPath === "packages/runtime/src/valueDirector.ts" ||
      relPath === "packages/runtime/src/harmony.ts" ||
      relPath === "packages/runtime/src/dialogue.ts";
    const info = analyzeFile(code, relPath, {
      checkDeterminism: isCoreSrc || isDeterministicRuntime,
      checkChromiumLaunch: isCliTest && !isSharedBrowserHelper,
      checkLegacyCliDispatch: relPath === "packages/cli/src/main.ts",
      checkLegacyMcpDispatch: relPath === "packages/cli/src/mcp.ts",
    });

    totalDirectChromiumLaunch += info.directChromiumLaunch;
    totalLegacyCliDispatch += info.legacyCliDispatch;
    totalLegacyMcpDispatch += info.legacyMcpDispatch;

    if ((isCoreSrc || isRuntimeSrc) && info.dynamicImports.length > 0) {
      for (const dyn of info.dynamicImports) {
        errors.push(`[LAYER] ${relPath} は静的解析不能な動的ロード "${dyn}" を使用できません。`);
      }
    }

    if (isSrc) {
      const edges = [];
      for (const spec of info.imports) {
        if (spec.startsWith(".")) {
          const resolved = resolveRelativeImport(relPath, spec, allFileSet);
          edges.push(resolved);
          // 層境界チェック（相対 import）
          if (isCoreSrc && !resolved.startsWith("packages/core/src/")) {
            errors.push(`[LAYER] ${relPath} が packages/core/src 外を参照しています: ${spec} -> ${resolved}`);
          }
          if (relPath.startsWith("packages/core/src/graph/")) {
            if (
              resolved.startsWith("packages/core/src/edit/") ||
              resolved.startsWith("packages/core/src/render/") ||
              resolved.startsWith("packages/core/src/scene/") ||
              resolved.startsWith("packages/core/src/features/")
            ) {
              errors.push(`[LAYER] graph 層 ${relPath} が上位層を参照しています: ${resolved}`);
            }
          }
          if (relPath.startsWith("packages/core/src/render/") && resolved.startsWith("packages/core/src/features/")) {
            errors.push(`[LAYER] render 層 ${relPath} が features 層を参照しています: ${resolved}`);
          }
          if (isRuntimeSrc && !resolved.startsWith("packages/runtime/src/")) {
            errors.push(`[LAYER] runtime 層 ${relPath} が packages/runtime/src 外を参照しています: ${resolved}`);
          }
        } else {
          // 外部・組み込みモジュールチェック
          if (isCoreSrc) {
            errors.push(`[LAYER] 純 TS 層 ${relPath} は外部／Node モジュール "${spec}" を参照できません。`);
          }
          if (isRuntimeSrc) {
            errors.push(`[LAYER] ゼロ依存ランタイム ${relPath} は外部／Node モジュール "${spec}" を参照できません。`);
          }
        }
      }
      srcAdj.set(relPath, [...new Set(edges)]);
    } else if (isEditorTest) {
      for (const spec of info.imports) {
        if (spec.startsWith(".")) {
          const resolved = resolveRelativeImport(relPath, spec, allFileSet);
          if (resolved === "packages/editor/src/main.tsx" || resolved === "packages/editor/src/main") {
            errors.push(`[LAYER] editor テスト ${relPath} は仮想 CSS プラグイン依存の src/main.tsx を import できません。`);
          }
        }
      }
    }

    // 決定性ガード
    for (const hit of info.nonDetHits) {
      errors.push(`[DETERMINISM] ${relPath} に非決定 API 参照 "${hit}" があります（全 packages/core/src/** で禁止）。`);
    }

    // phase* 時系列ファイル監視
    if (/^phase\d/i.test(basename(relPath))) {
      observedPhaseFiles.push(relPath);
      if (validBaseline && !validBaseline.allowedPhaseFiles.includes(relPath)) {
        errors.push(`[PHASE_FILE] 新規の時系列命名ファイル "${relPath}" は禁止されています。機能別のファイル名にしてください。`);
      }
    }

    // ファイルサイズラチェット（src ファイル対象）
    if (isSrc) {
      if (info.lines > NEW_FILE_HARD_LIMIT) {
        observedLargeFiles[relPath] = info.lines;
      }
      if (validBaseline) {
        const directCap = validBaseline.largeFileCaps[relPath];
        const movedFrom = validMovedFrom.get(relPath);
        const inheritedCap = movedFrom ? validBaseline.largeFileCaps[movedFrom] : undefined;
        const cap = directCap ?? inheritedCap;
        if (cap !== undefined) {
          if (info.lines > cap) {
            errors.push(`[SIZE_RATCHET] ${relPath} が記録上限 ${cap} 行を超過しました（現在 ${info.lines} 行）。`);
          }
        } else if (info.lines > NEW_FILE_HARD_LIMIT) {
          errors.push(`[SIZE_LIMIT] 新規／未登録ファイル ${relPath} が ${NEW_FILE_HARD_LIMIT} 行上限を超過しています（${info.lines} 行）。責務分割してください。`);
        } else if (info.lines > NEW_FILE_WARN_LIMIT) {
          warnings.push(`[SIZE_WARN] ${relPath} が推奨上限 ${NEW_FILE_WARN_LIMIT} 行を超えています（${info.lines} 行）。`);
        }
      }
    }
  }

  // 循環依存（src のみ）
  const cycles = findCycles(srcAdj);
  for (const scc of cycles) {
    errors.push(`[CYCLE] ランタイム循環依存を検出しました: ${scc.join(" <-> ")}`);
  }

  // 直接 chromium.launch・旧手動ディスパッチのラチェット
  if (validBaseline) {
    if (totalDirectChromiumLaunch > validBaseline.maxDirectChromiumLaunch) {
      errors.push(
        `[CHROMIUM_LAUNCH] shared-browser 外の直接 chromium.launch が上限 ${validBaseline.maxDirectChromiumLaunch} を超過しました（現在 ${totalDirectChromiumLaunch}）。`,
      );
    }
    if (totalLegacyCliDispatch > validBaseline.maxLegacyCliDispatch) {
      errors.push(
        `[LEGACY_CLI] main.ts の旧手動 if (cmd === ...) 分岐が上限 ${validBaseline.maxLegacyCliDispatch} を超過しました（現在 ${totalLegacyCliDispatch}）。`,
      );
    }
    if (totalLegacyMcpDispatch > validBaseline.maxLegacyMcpDispatch) {
      errors.push(
        `[LEGACY_MCP] mcp.ts の旧手動 if (name === "px_...") 分岐が上限 ${validBaseline.maxLegacyMcpDispatch} を超過しました（現在 ${totalLegacyMcpDispatch}）。`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    metrics: {
      srcFiles: srcFiles.length,
      testFiles: testFiles.length,
      cycles: cycles.length,
      phaseFiles: observedPhaseFiles.length,
      largeFiles: Object.keys(observedLargeFiles).length,
      directChromiumLaunch: totalDirectChromiumLaunch,
      legacyCliDispatch: totalLegacyCliDispatch,
      legacyMcpDispatch: totalLegacyMcpDispatch,
    },
    observed: {
      allowedPhaseFiles: observedPhaseFiles.sort(),
      largeFileCaps: Object.fromEntries(Object.entries(observedLargeFiles).sort(([a], [b]) => (a < b ? -1 : 1))),
      maxDirectChromiumLaunch: totalDirectChromiumLaunch,
      maxLegacyCliDispatch: totalLegacyCliDispatch,
      maxLegacyMcpDispatch: totalLegacyMcpDispatch,
    },
  };
}

export function tightenBaseline(prev, observed) {
  const nextLarge = {};
  for (const [file, prevCap] of Object.entries(prev.largeFileCaps)) {
    const cur = observed.largeFileCaps[file];
    if (cur !== undefined && cur > NEW_FILE_HARD_LIMIT) {
      nextLarge[file] = Math.min(prevCap, cur);
    }
  }
  const seenSources = new Set();
  for (const [newFile, oldFile] of Object.entries(prev.movedFrom ?? {})) {
    if (seenSources.has(oldFile) || nextLarge[oldFile] !== undefined) continue;
    seenSources.add(oldFile);
    const oldCap = prev.largeFileCaps[oldFile];
    const cur = observed.largeFileCaps[newFile];
    if (oldCap !== undefined && cur !== undefined && cur > NEW_FILE_HARD_LIMIT) {
      nextLarge[newFile] = Math.min(oldCap, cur);
    }
  }
  const sortedLarge = Object.fromEntries(Object.entries(nextLarge).sort(([a], [b]) => (a < b ? -1 : 1)));
  const observedPhaseSet = new Set(observed.allowedPhaseFiles);
  return {
    version: 1,
    newFileHardLimit: NEW_FILE_HARD_LIMIT,
    newFileWarnLimit: NEW_FILE_WARN_LIMIT,
    allowedPhaseFiles: prev.allowedPhaseFiles.filter((f) => observedPhaseSet.has(f)),
    largeFileCaps: sortedLarge,
    maxDirectChromiumLaunch: Math.min(prev.maxDirectChromiumLaunch, observed.maxDirectChromiumLaunch),
    maxLegacyCliDispatch: Math.min(prev.maxLegacyCliDispatch, observed.maxLegacyCliDispatch),
    maxLegacyMcpDispatch: Math.min(prev.maxLegacyMcpDispatch, observed.maxLegacyMcpDispatch),
  };
}

function normalizeEntryPath(p) {
  let abs = resolve(p);
  try {
    abs = realpathSync.native(abs);
  } catch {
    try {
      abs = realpathSync(abs);
    } catch {
      // ignore
    }
  }
  return process.platform === "win32" || process.platform === "darwin" ? abs.toLowerCase() : abs;
}

const isMain = Boolean(
  process.argv[1] && normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url)),
);

if (isMain) {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const initBaseline = args.includes("--init-baseline");
  const forceInit = args.includes("--force");
  const updateRatchet = args.includes("--update-ratchet");
  const baselinePath = join(DEFAULT_ROOT, "scripts/arch-baseline.json");

  if (initBaseline) {
    if (existsSync(baselinePath) && !forceInit) {
      console.error("arch-check: scripts/arch-baseline.json は既に存在します。ラチェット緩和を防ぐため上書きするには --force を明示してください。");
      process.exit(1);
    }
    const res = analyzeRepo(DEFAULT_ROOT, { baseline: null });
    if (!res.ok) {
      console.error("arch-check: ベースライン初期化前に既存違反を解消してください:");
      for (const e of res.errors) console.error(`  - ${e}`);
      process.exit(1);
    }
    const base = {
      version: 1,
      newFileHardLimit: NEW_FILE_HARD_LIMIT,
      newFileWarnLimit: NEW_FILE_WARN_LIMIT,
      ...res.observed,
    };
    writeFileSync(baselinePath, `${JSON.stringify(base, null, 2)}\n`, "utf8");
    console.log(`arch-check: scripts/arch-baseline.json を初期化しました（大ファイル ${Object.keys(base.largeFileCaps).length} 件、phase* ${base.allowedPhaseFiles.length} 件）。`);
    process.exit(0);
  }

  if (!existsSync(baselinePath)) {
    console.error("arch-check: scripts/arch-baseline.json が見つかりません。--init-baseline で作成してください。");
    process.exit(1);
  }

  const prevBaseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  const res = analyzeRepo(DEFAULT_ROOT, { baseline: prevBaseline });

  if (updateRatchet) {
    if (!res.ok) {
      console.error("arch-check: 違反があるためラチェットを更新できません:");
      for (const e of res.errors) console.error(`  - ${e}`);
      process.exit(1);
    }
    const tightened = tightenBaseline(prevBaseline, res.observed);
    writeFileSync(baselinePath, `${JSON.stringify(tightened, null, 2)}\n`, "utf8");
    console.log("arch-check: scripts/arch-baseline.json のラチェット上限を引き下げました。");
  }

  if (asJson) {
    process.stdout.write(`${JSON.stringify({ ok: res.ok, metrics: res.metrics, errors: res.errors, warnings: res.warnings }, null, 2)}\n`);
  } else {
    console.log(
      `arch-check: ${res.ok ? "OK" : "FAIL"} (src=${res.metrics.srcFiles}, test=${res.metrics.testFiles}, cycles=${res.metrics.cycles}, large=${res.metrics.largeFiles}, phase=${res.metrics.phaseFiles}, chromium.launch=${res.metrics.directChromiumLaunch}, cliIf=${res.metrics.legacyCliDispatch}, mcpIf=${res.metrics.legacyMcpDispatch})`,
    );
    for (const w of res.warnings) console.warn(`  WARN ${w}`);
    for (const e of res.errors) console.error(`  ERR  ${e}`);
  }
  process.exit(res.ok ? 0 : 1);
}
