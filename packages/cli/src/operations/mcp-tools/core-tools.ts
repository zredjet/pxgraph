// MCP コア操作ツール群（px_nodes / px_validate / px_render / px_score / px_set / px_diff / px_check_world / px_sweep / px_recolor）。

import {
  ALL_NODES,
  LOOK_PRESETS,
  NODE_MAP,
  PALETTE_PRESETS,
  VALID_DIRECTIONS,
  compileGraphText,
  formatNodeDetail,
  formatNodesList,
  isDirection4,
  isLookPreset,
  patchJsonPath,
  recolorGraphText,
  renderGraph,
  scoreRender,
  suggest,
  type JsonValue,
  type LookPreset,
  type NodeDef,
  type RecolorOptions,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { buildComparisonSheet, buildContactSheet, buildDiffSheet, type ComparisonRowEntry, type SheetTheme } from "../../contact";
import { buildMcpExpressiveDiagnosticPngs } from "../../contact-expressive";
import { makeGraphLoader, makeStyleLoader } from "../../loaders";
import { encodePng } from "../../png";
import { analyzeWorld, buildWorldLineupSheet } from "../../world";
import {
  defineMcpTool,
  errResult,
  makeImageLoader,
  parseSetValue,
  stripExt,
  toOverridesMap,
  type McpContent,
  type McpToolSpec,
} from "../define";

export const CORE_MCP_TOOLS: readonly McpToolSpec[] = [
  defineMcpTool({
    name: "px_nodes",
    description:
      "利用可能な pxgraph ノード一覧、または指定ノード種類の詳細仕様・パラメータ一覧・使用例を返す。",
    inputSchema: {
      type: "object",
      properties: {
        types: {
          type: "array",
          items: { type: "string" },
          description: "詳細を見たいノード種類（例: ['draw.capsule', 'pixel.shade']）。省略時は全ノード一覧。",
        },
      },
    },
    run(args) {
      const rawTypes = args.types;
      if (!Array.isArray(rawTypes) || rawTypes.length === 0) {
        return { content: [{ type: "text", text: formatNodesList() }] };
      }
      const defs: NodeDef[] = [];
      for (const item of rawTypes) {
        const t = String(item);
        const def = NODE_MAP.get(t);
        if (!def) {
          const cand = suggest(t, ALL_NODES.map((n) => n.type));
          return errResult(
            `ERROR [E_NODE_TYPE] 未知のノード種類 "${t}" です。${cand ? `修正方法: "${cand}" の打ち間違いですか？` : ""}`,
          );
        }
        defs.push(def);
      }
      return { content: [{ type: "text", text: formatNodeDetail(defs) }] };
    },
  }),

  defineMcpTool({
    name: "px_validate",
    description:
      "*.px.json ファイルまたはインライン JSON テキストを構文・型・範囲・参照・共有スタイルまで検証し、構造化レポートを返す。",
    inputSchema: {
      type: "object",
      properties: {
        file: { type: "string", description: "検証する *.px.json ファイルパス" },
        text: { type: "string", description: "直接検証する JSON テキスト（file の代わりに指定可能）" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : undefined;
      const inlineText = typeof args.text === "string" ? args.text : undefined;
      if (!file && inlineText === undefined) {
        return errResult("ERROR [E_CLI] px_validate: file または text のどちらかを指定してください。");
      }
      let text: string;
      if (inlineText !== undefined) {
        text = inlineText;
      } else {
        if (!existsSync(file!)) {
          return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);
        }
        text = readFileSync(file!, "utf8");
      }
      const compiled = compileGraphText(text, {
        ...(file
          ? { loadImage: makeImageLoader(file), loadStyle: makeStyleLoader(file), loadGraph: makeGraphLoader(file), basePath: resolve(file) }
          : {}),
      });
      const payload = {
        ok: Boolean(compiled.graph),
        file: file ?? null,
        canvas: compiled.graph?.canvas ?? null,
        nodeCount: compiled.graph?.nodes.size ?? 0,
        issues: compiled.issues,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        ...(compiled.graph ? {} : { isError: true }),
      };
    },
  }),

  defineMcpTool({
    name: "px_render",
    description:
      "*.px.json を描画し、多面確認シート PNG（base64 インライン画像）と診断・品質スコア JSON を一括返却する。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "描画する *.px.json ファイルパス" },
        node: { type: "string", description: "途中ノードの出力だけを確認するノード ID（省略時は最終出力）" },
        set: {
          type: "object",
          additionalProperties: { type: ["string", "number", "boolean"] },
          description: "params を一時上書きするマップ（ファイルは書き換えない）",
        },
        clip: { type: "string", description: "描画する clip 名" },
        direction: {
          type: "string",
          enum: [...VALID_DIRECTIONS],
          description: "4 方向キャラクターの向き（down / right / up / left）",
        },
        variant: { type: "string", description: "描画する variant 名" },
        locale: { type: "string", description: "多言語 UI グラフのロケール名（例: 'ja' / 'en'）" },
        look: {
          type: "string",
          enum: [...LOOK_PRESETS],
          description: "時代別ルック変換（none / fc / gb / snes / hd2d / pico8 / sweetie16）",
        },
        showValue: { type: "boolean", description: "明度グレースケール（VALUE）パネルを追加するか" },
        showAnchor: { type: "boolean", description: "canvas.anchor 十字印を重ねるか" },
        showProvenance: { type: "boolean", description: "R1 表面解決の決定由来マップを追加返却するか" },
        showProxy: { type: "boolean", description: "D1 draw.proxyRig 診断シートを追加返却するか" },
        showFracture: { type: "boolean", description: "D2 vfx.fractureEngrave 破断進行シートを追加返却するか" },
        showDialogue: { type: "boolean", description: "E5 draw.dialogue 台詞確認シートを追加返却するか" },
        theme: {
          type: "string",
          enum: ["dark", "light", "both"],
          description: "返却する確認シート背景テーマ（既定: dark）",
        },
        outDir: { type: "string", description: "指定時は確認シート PNG をディスクにも書き出す" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      if (!file) return errResult("ERROR [E_CLI] px_render: file を指定してください。");
      if (!existsSync(file)) return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);

      const nodeId = typeof args.node === "string" && args.node.length > 0 ? args.node : undefined;
      const overrides = toOverridesMap(args.set);
      const clip = typeof args.clip === "string" && args.clip.length > 0 ? args.clip : undefined;
      if (args.direction !== undefined && (typeof args.direction !== "string" || !isDirection4(args.direction))) {
        return errResult(`ERROR [E_CLI] px_render: 未対応の direction "${String(args.direction)}" です（指定可能: ${VALID_DIRECTIONS.join(", ")}）。`);
      }
      const direction = typeof args.direction === "string" ? args.direction : undefined;
      const variant = typeof args.variant === "string" && args.variant.length > 0 ? args.variant : undefined;
      const locale = typeof args.locale === "string" && args.locale.length > 0 ? args.locale : undefined;
      if (args.look !== undefined && (typeof args.look !== "string" || !isLookPreset(args.look))) {
        return errResult(`ERROR [E_CLI] px_render: 未対応の look "${String(args.look)}" です（指定可能: ${LOOK_PRESETS.join(", ")}）。`);
      }
      const lookOverride: LookPreset | undefined = typeof args.look === "string" ? args.look : undefined;
      const showValue = Boolean(args.showValue), showAnchor = Boolean(args.showAnchor);
      const themeOpt = args.theme === "light" || args.theme === "both" ? args.theme : "dark";
      const outDir = typeof args.outDir === "string" && args.outDir.length > 0 ? resolve(args.outDir) : undefined;
      const baseName = stripExt(file);
      const compiled = compileGraphText(readFileSync(file, "utf8"), {
        loadImage: makeImageLoader(file), loadStyle: makeStyleLoader(file), loadGraph: makeGraphLoader(file),
        basePath: resolve(file), assetId: baseName,
        ...(overrides.size > 0 ? { overrides } : {}), ...(clip ? { clip } : {}), ...(direction ? { direction } : {}),
        ...(variant ? { variant } : {}), ...(locale ? { locale } : {}), ...(lookOverride ? { lookOverride } : {}),
      });
      if (!compiled.graph) {
        return errResult(JSON.stringify({ ok: false, file, issues: compiled.issues }, null, 2));
      }
      if (nodeId && !compiled.graph.nodes.has(nodeId) && !compiled.graph.partInstances.has(nodeId)) {
        const cand = suggest(nodeId, [...compiled.graph.nodes.keys(), ...compiled.graph.partInstances.keys()]);
        return errResult(
          `ERROR [E_NODE_REF] ノード "${nodeId}" が見つかりません。${cand ? `修正方法: "${cand}" の打ち間違いですか？` : ""}`,
        );
      }

      if (args.showDialogue !== undefined && typeof args.showDialogue !== "boolean") return errResult("ERROR [E_CLI] px_render: showDialogue は boolean で指定してください。");
      const showProvenance = Boolean(args.showProvenance), showProxy = Boolean(args.showProxy), showFracture = Boolean(args.showFracture), showDialogue = Boolean(args.showDialogue);
      const res = renderGraph(compiled.graph, nodeId, showProxy || showFracture || showDialogue ? { captureAudits: true } : undefined);
      const redlineErrs = res.redlineReport?.errors.length ? res.redlineReport.errors : (nodeId && compiled.graph.redlines?.corrections.length ? renderGraph(compiled.graph).redlineReport?.errors : undefined);
      if (redlineErrs?.length) return errResult(JSON.stringify({ ok: false, file, redlineErrors: redlineErrs }, null, 2));
      const sc = scoreRender(compiled.graph, res, compiled.issues);
      const themes: SheetTheme[] = themeOpt === "both" ? ["dark", "light"] : [themeOpt];
      const content: McpContent[] = [];

      if (outDir) mkdirSync(outDir, { recursive: true });
      for (const th of themes) {
        const sheet = buildContactSheet(res.frames, compiled.graph.canvas, {
          theme: th,
          showAnchor,
          showValue,
          allColorsHex: res.diagnostics.allColorsHex,
          title: nodeId ? `${baseName} [${nodeId}]` : `${baseName}${clip ? `:${clip}` : ""}${variant ? ` (${variant})` : ""}`,
        });
        const png = encodePng(sheet.width, sheet.height, sheet.rgba);
        if (outDir) {
          const fname = th === "dark" ? `${baseName}.contact.png` : `${baseName}.contact.light.png`;
          writeFileSync(join(outDir, fname), png);
        }
        content.push({ type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") });
      }
      for (const d of buildMcpExpressiveDiagnosticPngs(res, { showProvenance, showProxy, showFracture, showDialogue }, outDir, baseName)) {
        content.push({ type: "image", mimeType: "image/png", data: Buffer.from(d.png).toString("base64") });
      }
      content.push({
        type: "text",
        text: JSON.stringify(
          {
            ok: true,
            file,
            node: nodeId ?? null,
            clip: clip ?? null,
            direction: direction ?? compiled.graph.activeDirection ?? null,
            variant: variant ?? null,
            look: lookOverride ?? compiled.graph.look ?? "none",
            canvas: compiled.graph.canvas,
            diagnostics: res.diagnostics,
            score: sc,
            compileIssues: compiled.issues,
            ...(res.events && res.events.length > 0 ? { events: res.events } : {}),
            ...(res.dialogueAudits && res.dialogueAudits.length > 0 ? { dialogueAudits: res.dialogueAudits } : {}),
            ...(outDir ? { outDir } : {}),
          },
          null,
          2,
        ),
      });
      return { content };
    },
  }),

  defineMcpTool({
    name: "px_score",
    description:
      "*.px.json のピクセルアート品質スコア（0〜100 点・S〜D ランク）と 5 項目の内訳・改善ヒントを返す。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "採点する *.px.json ファイルパス" },
        clip: { type: "string", description: "対象 clip 名" },
        variant: { type: "string", description: "対象 variant 名" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      if (!file) return errResult("ERROR [E_CLI] px_score: file を指定してください。");
      if (!existsSync(file)) return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);
      const clip = typeof args.clip === "string" && args.clip.length > 0 ? args.clip : undefined;
      const direction = typeof args.direction === "string" && isDirection4(args.direction) ? args.direction : undefined;
      const variant = typeof args.variant === "string" && args.variant.length > 0 ? args.variant : undefined;
      const compiled = compileGraphText(readFileSync(file, "utf8"), {
        loadImage: makeImageLoader(file),
        loadStyle: makeStyleLoader(file),
        loadGraph: makeGraphLoader(file),
        basePath: resolve(file),
        ...(clip ? { clip } : {}),
        ...(direction ? { direction } : {}),
        ...(variant ? { variant } : {}),
      });
      if (!compiled.graph) {
        return errResult(JSON.stringify({ ok: false, file, issues: compiled.issues }, null, 2));
      }
      const res = renderGraph(compiled.graph);
      const sc = scoreRender(compiled.graph, res, compiled.issues);
      return {
        content: [{ type: "text", text: JSON.stringify({ file, clip: clip ?? null, variant: variant ?? null, ...sc }, null, 2) }],
      };
    },
  }),

  defineMcpTool({
    name: "px_set",
    description:
      "CST 最小差分編集で *.px.json の params または canvas.*（canvas.size / canvas.frames 等）を安全に書き換え、再検証してから保存する。",
    inputSchema: {
      type: "object",
      required: ["file", "changes"],
      properties: {
        file: { type: "string", description: "書き換える *.px.json ファイルパス" },
        changes: {
          type: "object",
          description: "キー（param 名または canvas.*）と新しい値のマップ",
        },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      const changesObj = args.changes;
      if (!file || !changesObj || typeof changesObj !== "object" || Array.isArray(changesObj)) {
        return errResult("ERROR [E_CLI] px_set: file と changes オブジェクトを指定してください。");
      }
      if (!existsSync(file)) return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);
      const entries = Object.entries(changesObj as Record<string, unknown>);
      if (entries.length === 0) return errResult("ERROR [E_CLI] px_set: changes が空です。");

      const original = readFileSync(file, "utf8");
      const initial = compileGraphText(original, {
        loadImage: makeImageLoader(file),
        loadStyle: makeStyleLoader(file),
        loadGraph: makeGraphLoader(file),
        basePath: resolve(file),
      });
      if (!initial.graph) {
        return errResult(JSON.stringify({ ok: false, file, issues: initial.issues }, null, 2));
      }

      let updated = original;
      const parsedRoot = JSON.parse(original) as Record<string, unknown>;
      const applied: Record<string, JsonValue> = {};

      for (const [key, rawVal] of entries) {
        const val = parseSetValue(rawVal);
        if (key.startsWith("canvas.")) {
          const sub = key.slice("canvas.".length);
          updated = patchJsonPath(updated, ["canvas", sub], val);
          applied[key] = val;
        } else if (initial.graph.params.has(key)) {
          const rawParams = parsedRoot.params as Record<string, unknown>;
          const isLong = typeof rawParams?.[key] === "object" && rawParams[key] !== null && !Array.isArray(rawParams[key]);
          updated = patchJsonPath(updated, isLong ? ["params", key, "value"] : ["params", key], val);
          applied[key] = val;
        } else {
          const cand = suggest(key, [
            ...initial.graph.params.keys(),
            "canvas.size",
            "canvas.frames",
            "canvas.fps",
            "canvas.loop",
            "canvas.tile",
          ]);
          return errResult(
            `ERROR [E_PARAM] パラメータ "${key}" は存在しません。${cand ? `修正方法: "${cand}" の打ち間違いですか？` : ""}`,
          );
        }
      }

      const recheck = compileGraphText(updated, {
        loadImage: makeImageLoader(file),
        loadStyle: makeStyleLoader(file),
        loadGraph: makeGraphLoader(file),
        basePath: resolve(file),
      });
      if (!recheck.graph) {
        return errResult(
          JSON.stringify({ ok: false, message: "書き換え後の検証に失敗したためファイルは未変更です。", issues: recheck.issues }, null, 2),
        );
      }

      writeFileSync(file, updated, "utf8");
      return {
        content: [{ type: "text", text: JSON.stringify({ ok: true, file, applied, issues: recheck.issues }, null, 2) }],
      };
    },
  }),

  defineMcpTool({
    name: "px_diff",
    description:
      "2 つのグラフファイル、または 1 ファイル＋set 変更前後の視覚差分シート PNG（base64）と差分画素統計を返す。",
    inputSchema: {
      type: "object",
      required: ["before"],
      properties: {
        before: { type: "string", description: "比較元の *.px.json ファイルパス" },
        after: { type: "string", description: "比較先の *.px.json ファイルパス（set 併用時は省略可）" },
        set: {
          type: "object",
          additionalProperties: { type: ["string", "number", "boolean"] },
          description: "比較先へ適用する params 一時上書き",
        },
      },
    },
    run(args) {
      const before = typeof args.before === "string" ? args.before : "";
      const after = typeof args.after === "string" && args.after.length > 0 ? args.after : before;
      const overrides = toOverridesMap(args.set);
      if (!before) return errResult("ERROR [E_CLI] px_diff: before ファイルを指定してください。");
      if (!existsSync(before)) return errResult(`ERROR [E_IO] ${before}: ファイルが見つかりません。`);
      if (!existsSync(after)) return errResult(`ERROR [E_IO] ${after}: ファイルが見つかりません。`);
      if (after === before && overrides.size === 0) {
        return errResult("ERROR [E_CLI] px_diff: after ファイルか set 上書きのいずれかを指定してください。");
      }

      const c1 = compileGraphText(readFileSync(before, "utf8"), {
        loadImage: makeImageLoader(before),
        loadStyle: makeStyleLoader(before),
        loadGraph: makeGraphLoader(before),
        basePath: resolve(before),
      });
      if (!c1.graph) return errResult(JSON.stringify({ ok: false, file: before, issues: c1.issues }, null, 2));

      const c2 = compileGraphText(readFileSync(after, "utf8"), {
        loadImage: makeImageLoader(after),
        loadStyle: makeStyleLoader(after),
        loadGraph: makeGraphLoader(after),
        basePath: resolve(after),
        ...(overrides.size > 0 ? { overrides } : {}),
      });
      if (!c2.graph) return errResult(JSON.stringify({ ok: false, file: after, issues: c2.issues }, null, 2));

      const r1 = renderGraph(c1.graph);
      const r2 = renderGraph(c2.graph);
      const diff = buildDiffSheet(r1.frames, r2.frames, `DIFF ${stripExt(before)}`);
      const png = encodePng(diff.sheet.width, diff.sheet.height, diff.sheet.rgba);

      return {
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
          {
            type: "text",
            text: JSON.stringify(
              {
                before,
                after,
                overrides: Object.fromEntries(overrides),
                changedFrames: diff.changedFrames,
                changedPixels: diff.changedPixels,
                totalPixels: diff.totalPixels,
                changedRatio: Number((diff.changedPixels / Math.max(1, diff.totalPixels)).toFixed(4)),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  }),

  defineMcpTool({
    name: "px_check_world",
    description:
      "フォルダ配下の全 *.px.json を横断検証し、光源・輪郭・共有スタイル準拠レポート JSON と 1:1 スケール並べ比較シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["dir"],
      properties: {
        dir: { type: "string", description: "検査するフォルダ（例: samples/ や examples/）" },
        style: { type: "string", description: "基準となる pxgraph.style.json パス（省略時は自動検出）" },
        theme: {
          type: "string",
          enum: ["dark", "light"],
          description: "並べ比較シート背景テーマ（既定: dark）",
        },
      },
    },
    run(args) {
      const dir = typeof args.dir === "string" ? args.dir : "";
      if (!dir) return errResult("ERROR [E_CLI] px_check_world: dir を指定してください。");
      if (!existsSync(dir)) return errResult(`ERROR [E_IO] ${dir}: 対象フォルダが見つかりません。`);
      const styleFile = typeof args.style === "string" && args.style.length > 0 ? args.style : undefined;
      const theme: SheetTheme = args.theme === "light" ? "light" : "dark";

      const { report, entries } = analyzeWorld(dir, { ...(styleFile ? { styleFile } : {}) });
      if (entries.length === 0) {
        return errResult(`ERROR [E_IO] ${dir}: 有効な *.px.json が見つかりません。`);
      }
      const lineup = buildWorldLineupSheet(entries, theme, `WORLD LINEUP (${entries.length} ASSETS)`);
      const png = encodePng(lineup.width, lineup.height, lineup.rgba);

      return {
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
          { type: "text", text: JSON.stringify(report, null, 2) },
        ],
      };
    },
  }),

  defineMcpTool({
    name: "px_sweep",
    description: "1 つのパラメータを複数値で並べて描画し、比較確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["file", "param", "values"],
      properties: {
        file: { type: "string", description: "対象の *.px.json ファイルパス" },
        param: { type: "string", description: "スウィープする params 名" },
        values: { type: "array", items: { type: ["string", "number", "boolean"] }, description: "比較する値の配列" },
        theme: { type: "string", enum: ["dark", "light"] },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      const param = typeof args.param === "string" ? args.param : "";
      const values = Array.isArray(args.values) ? args.values.map((v) => String(v)) : [];
      if (!file || !param || values.length === 0) return errResult("ERROR [E_CLI] px_sweep: file / param / values を指定してください。");
      if (!existsSync(file)) return errResult(`ERROR [E_IO] ${file}: ファイルが見つかりません。`);
      const theme: SheetTheme = args.theme === "light" ? "light" : "dark";
      const text = readFileSync(file, "utf8");
      const rows: ComparisonRowEntry[] = [];
      for (const v of values) {
        const c = compileGraphText(text, {
          loadImage: makeImageLoader(file),
          loadStyle: makeStyleLoader(file),
          loadGraph: makeGraphLoader(file),
          basePath: resolve(file),
          overrides: new Map([[param, v]]),
        });
        if (!c.graph) return errResult(JSON.stringify({ ok: false, param, value: v, issues: c.issues }, null, 2));
        const r = renderGraph(c.graph);
        rows.push({ label: `${param}=${v}`, frames: r.frames });
      }
      const sheet = buildComparisonSheet(rows, theme, `SWEEP ${stripExt(file)} (${param})`);
      const png = encodePng(sheet.width, sheet.height, sheet.rgba);
      return {
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
          { type: "text", text: JSON.stringify({ ok: true, file, param, values }, null, 2) },
        ],
      };
    },
  }),

  defineMcpTool({
    name: "px_recolor",
    description: "組み込みパレット（pico8 / sweetie16 / gameboy / endesga32 / nes / apollo）や HSL シフトでリカラーし、確認シート PNG を返す。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "対象の *.px.json ファイルパス" },
        palette: { type: "string", enum: Object.keys(PALETTE_PRESETS), description: "組み込みパレット名" },
        hue: { type: "number", description: "色相シフト（度）" },
        sat: { type: "number", description: "彩度シフト（-1..1）" },
        light: { type: "number", description: "明度シフト（-1..1）" },
        outFile: { type: "string", description: "指定時は変換後 *.px.json を保存する" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      if (!file || !existsSync(file)) return errResult(`ERROR [E_IO] px_recolor: ファイル "${file}" が見つかりません。`);
      const original = readFileSync(file, "utf8");
      const recolorOpts: RecolorOptions = {
        ...(typeof args.palette === "string" ? { palette: args.palette } : {}),
        ...(typeof args.hue === "number" && Number.isFinite(args.hue) ? { hue: args.hue } : {}),
        ...(typeof args.sat === "number" && Number.isFinite(args.sat) ? { sat: args.sat } : {}),
        ...(typeof args.light === "number" && Number.isFinite(args.light) ? { light: args.light } : {}),
      };
      const res = recolorGraphText(original, recolorOpts);
      const outFile = typeof args.outFile === "string" && args.outFile.length > 0 ? resolve(args.outFile) : undefined;
      const c = compileGraphText(res.text, {
        loadImage: makeImageLoader(file),
        loadStyle: makeStyleLoader(file),
        loadGraph: makeGraphLoader(file),
        basePath: resolve(file),
      });
      if (!c.graph) return errResult(JSON.stringify({ ok: false, issues: c.issues }, null, 2));
      if (outFile) {
        mkdirSync(dirname(outFile), { recursive: true });
        writeFileSync(outFile, res.text, "utf8");
      }
      const r = renderGraph(c.graph);
      const sheet = buildContactSheet(r.frames, c.graph.canvas, {
        theme: "dark",
        allColorsHex: r.diagnostics.allColorsHex,
        title: `RECOLOR ${stripExt(file)}`,
      });
      const png = encodePng(sheet.width, sheet.height, sheet.rgba);
      return {
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
          { type: "text", text: JSON.stringify({ ok: true, file, outFile: outFile ?? null, changedCount: res.changes.length }, null, 2) },
        ],
      };
    },
  }),
];
