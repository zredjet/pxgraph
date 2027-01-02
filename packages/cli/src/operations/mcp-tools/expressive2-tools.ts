// Phase 42 (E1 / E4) MCP ツール定義: `px_redline` (#32), `px_harmony` (#33)。
// 既存 MCP ツールファイルのサイズ上限を守りつつ独立登録する。

import {
  analyzeRedlineGraph,
  compileGraphText,
  renderGraph,
  renderGraphHarmonyPreset,
} from "@pxgraph/core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { buildHarmonyContactSheet } from "../../harmony";
import { makeGraphLoader, makeStyleLoader } from "../../loaders";
import { encodePng } from "../../png";
import { buildRedlineContactSheet, verifyGraphRedlineSelections } from "../../redline";
import { defineMcpTool, errResult, makeImageLoader, stripExt, type McpToolSpec } from "../define";

export const EXPRESSIVE2_MCP_TOOLS: readonly McpToolSpec[] = [
  defineMcpTool({
    name: "px_redline",
    description:
      "E1: グラフ内の pixel.patch 差分を 3 層（tone / silhouette / surfaceGrammar）へ出自逆追跡し、上流優先の赤入れ提案・決定境界 6 サンプル・回帰ピン検証結果と確認シート PNG を返す。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "対象 *.px.json ファイルパス" },
        style: { type: "string", description: "任意: 共有スタイル pxgraph.style.json パス" },
        verify: { type: "boolean", description: "true のとき既存赤入れ規則の競合・回帰ピン検証のみ実行" },
        outDir: { type: "string", description: "指定時は確認シート PNG とレポート JSON を書き出す" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      if (!file || !existsSync(file)) return errResult(`ERROR [E_IO] px_redline: ファイル "${file}" が見つかりません。`);
      if (args.verify !== undefined && typeof args.verify !== "boolean") {
        return errResult("ERROR [E_CLI] px_redline: verify は boolean で指定してください。");
      }
      const absFile = resolve(file);
      const style = typeof args.style === "string" && args.style.length > 0 ? resolve(args.style) : undefined;
      const text = readFileSync(absFile, "utf8");
      const compiled = compileGraphText(text, {
        loadImage: makeImageLoader(absFile),
        loadStyle: makeStyleLoader(absFile),
        loadGraph: makeGraphLoader(absFile),
        basePath: absFile,
        assetId: stripExt(basename(absFile)),
        ...(style ? { styleOverride: style } : {}),
      });
      if (!compiled.graph) {
        return errResult(JSON.stringify({ ok: false, file: absFile, issues: compiled.issues }, null, 2));
      }
      const rendered = renderGraph(compiled.graph);
      const report = rendered.redlineReport;
      if (args.verify === true) {
        const vRes = verifyGraphRedlineSelections(text, absFile, compiled.graph, report, style);
        const vPayload = JSON.stringify(
          { ok: vRes.ok, file: absFile, verifiedSelections: vRes.verifiedSelections, redlineReport: vRes.report ?? null },
          null,
          2,
        );
        if (!vRes.ok) return errResult(vPayload);
        return { content: [{ type: "text", text: vPayload }] };
      }

      const analysis = analyzeRedlineGraph(compiled.graph);
      const hasErr = (report?.errors.length ?? 0) > 0;
      if (hasErr) {
        return errResult(
          JSON.stringify(
            {
              ok: false,
              file: absFile,
              patchNodeIds: analysis.patchNodeIds,
              totalDiffPixels: analysis.totalDiffPixels,
              layerCounts: analysis.layerCounts,
              proposals: analysis.proposals,
              redlineReport: report ?? null,
            },
            null,
            2,
          ),
        );
      }

      const sheet = buildRedlineContactSheet(analysis);
      const png = encodePng(sheet.width, sheet.height, sheet.rgba);
      const outDir = typeof args.outDir === "string" && args.outDir.length > 0 ? resolve(args.outDir) : undefined;
      let contactPath: string | undefined;
      let jsonPath: string | undefined;
      const baseName = stripExt(absFile);
      if (outDir) {
        mkdirSync(outDir, { recursive: true });
        contactPath = join(outDir, `${baseName}.redline.contact.png`);
        writeFileSync(contactPath, png);
        jsonPath = join(outDir, `${baseName}.redline.json`);
      }
      const payloadObj = {
        ok: true,
        file: absFile,
        patchNodeIds: analysis.patchNodeIds,
        totalDiffPixels: analysis.totalDiffPixels,
        layerCounts: analysis.layerCounts,
        proposals: analysis.proposals,
        redlineReport: report ?? null,
        ...(contactPath ? { contactPath } : {}),
        ...(jsonPath ? { jsonPath } : {}),
      };
      const textPayload = JSON.stringify(payloadObj, null, 2);
      if (jsonPath) writeFileSync(jsonPath, textPayload + "\n", "utf8");
      return {
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
          { type: "text", text: textPayload },
        ],
      };
    },
  }),

  defineMcpTool({
    name: "px_harmony",
    description:
      "E4: グラフの harmony.presets を評価し、合成前レイヤー多時刻再構成・特別作画・5 段階ティア決定・剥離復帰シーケンスと確認シート PNG（--stress 対応）を返す。",
    inputSchema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", description: "対象 *.px.json ファイルパス" },
        preset: { type: "string", description: "任意: harmony.presets のプリセット名（省略時は先頭）" },
        clip: { type: "string", description: "任意: 評価対象クリップ名" },
        stress: { type: "boolean", description: "true で 5 段階フォールバックストレス監査シートを含める" },
        outDir: { type: "string", description: "指定時は確認シート PNG を書き出す" },
      },
    },
    run(args) {
      const file = typeof args.file === "string" ? args.file : "";
      if (!file || !existsSync(file)) return errResult(`ERROR [E_IO] px_harmony: ファイル "${file}" が見つかりません。`);
      if (args.stress !== undefined && typeof args.stress !== "boolean") {
        return errResult("ERROR [E_CLI] px_harmony: stress は boolean で指定してください。");
      }
      const absFile = resolve(file);
      const clip = typeof args.clip === "string" && args.clip.length > 0 ? args.clip : undefined;
      const preset = typeof args.preset === "string" && args.preset.length > 0 ? args.preset : undefined;
      const compiled = compileGraphText(readFileSync(absFile, "utf8"), {
        loadImage: makeImageLoader(absFile),
        loadStyle: makeStyleLoader(absFile),
        loadGraph: makeGraphLoader(absFile),
        basePath: absFile,
        ...(clip ? { clip } : {}),
      });
      if (!compiled.graph) {
        return errResult(JSON.stringify({ ok: false, file: absFile, issues: compiled.issues }, null, 2));
      }
      if (!compiled.graph.harmony || compiled.graph.harmony.presets.size === 0) {
        return errResult(`ERROR [E_HARMONY] px_harmony: "${file}" に harmony.presets がありません。`);
      }
      if (preset !== undefined && !compiled.graph.harmony.presets.has(preset)) {
        const avail = [...compiled.graph.harmony.presets.keys()].join(", ");
        return errResult(`ERROR [E_HARMONY] px_harmony: プリセット "${preset}" が見つかりません（利用可能: ${avail}）。`);
      }
      const res = renderGraphHarmonyPreset(compiled.graph, preset, { includeStressAudit: Boolean(args.stress) });
      const sheet = buildHarmonyContactSheet(res);
      const png = encodePng(sheet.width, sheet.height, sheet.rgba);
      const outDir = typeof args.outDir === "string" && args.outDir.length > 0 ? resolve(args.outDir) : undefined;
      let contactPath: string | undefined;
      if (outDir) {
        mkdirSync(outDir, { recursive: true });
        contactPath = join(outDir, `${stripExt(absFile)}.${res.presetId}.harmony.contact.png`);
        writeFileSync(contactPath, png);
      }
      return {
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") },
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                file: absFile,
                presetId: res.presetId,
                anchorFrame: res.anchorFrame,
                tier: res.tier,
                strokeAngleDeg: res.strokeAngleDeg,
                chosenOffsets: res.chosenOffsets,
                metrics: res.metrics,
                frames: res.frames.length,
                ...(res.stressCases ? { stressTiers: Object.fromEntries(res.stressCases.map((s) => [s.name, s.tier])) } : {}),
                ...(contactPath ? { contactPath } : {}),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  }),
];
