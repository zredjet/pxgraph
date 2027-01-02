// CLI / MCP 共通の操作定義型と軽量ユーティリティ（リーフモジュール・循環防止）。

import type { ImageLoader, JsonValue } from "@pxgraph/core";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { decodePng } from "../png";

export interface CliCommandSpec {
  readonly name: string;
  readonly aliases?: readonly string[];
  /** `pxgraph --help` の使い方行（複数行可、先頭 2 スペースインデントなし）。 */
  readonly usages: readonly string[];
  /** `pxgraph --help` の 1 行説明文。 */
  readonly summary: string;
  readonly run: (args: string[]) => number | Promise<number>;
}

export type McpContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: "image/png" };

export interface McpToolResult {
  content: McpContent[];
  isError?: boolean;
}

export interface McpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export interface McpToolSpec extends McpToolDefinition {
  /** MCP tools/call は handleMcpRequest 互換のため同期実行する。 */
  readonly run: (args: Record<string, unknown>) => McpToolResult;
}

export function defineCliCommand(spec: CliCommandSpec): CliCommandSpec {
  return spec;
}

export function defineMcpTool(spec: McpToolSpec): McpToolSpec {
  return spec;
}

export function errResult(message: string): McpToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

export function makeImageLoader(graphPath: string): ImageLoader {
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

export function stripExt(filePath: string): string {
  const base = basename(filePath);
  if (base.endsWith(".px.json")) return base.slice(0, -".px.json".length);
  if (base.endsWith(".json")) return base.slice(0, -".json".length);
  return base;
}

export function parseSetValue(raw: unknown): JsonValue {
  if (typeof raw === "boolean" || typeof raw === "number") return raw;
  if (Array.isArray(raw)) return raw as JsonValue;
  if (typeof raw === "string") {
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
  return String(raw);
}

export function toOverridesMap(raw: unknown): Map<string, string> {
  const map = new Map<string, string>();
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v !== undefined && v !== null) map.set(k, String(v));
    }
  }
  return map;
}

export function readOptBool(
  args: Record<string, unknown>,
  tool: string,
  key: string,
): { ok: true; value: boolean | undefined } | { ok: false; err: McpToolResult } {
  const v = args[key];
  if (v === undefined) return { ok: true, value: undefined };
  if (typeof v !== "boolean") return { ok: false, err: errResult(`ERROR [E_CLI] ${tool}: ${key} は true / false で指定してください。`) };
  return { ok: true, value: v };
}

export function readOptInt(
  args: Record<string, unknown>,
  tool: string,
  key: string,
  min: number,
  max: number,
): { ok: true; value: number | undefined } | { ok: false; err: McpToolResult } {
  const v = args[key];
  if (v === undefined) return { ok: true, value: undefined };
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    return { ok: false, err: errResult(`ERROR [E_CLI] ${tool}: ${key} (${String(v)}) は ${min}〜${max} の整数で指定してください。`) };
  }
  return { ok: true, value: v };
}

export function readOptStr(
  args: Record<string, unknown>,
  tool: string,
  key: string,
  allowEmpty = false,
): { ok: true; value: string | undefined } | { ok: false; err: McpToolResult } {
  const v = args[key];
  if (v === undefined) return { ok: true, value: undefined };
  if (typeof v !== "string" || (!allowEmpty && !v.trim())) {
    return { ok: false, err: errResult(`ERROR [E_CLI] ${tool}: ${key} は${allowEmpty ? "" : "空でない"}文字列で指定してください。`) };
  }
  return { ok: true, value: allowEmpty ? v : v.trim() };
}

export function checkAllowedKeys(
  args: Record<string, unknown>,
  tool: string,
  allowed: ReadonlySet<string>,
): McpToolResult | null {
  for (const k of Object.keys(args)) {
    if (!allowed.has(k)) {
      return errResult(`ERROR [E_CLI] ${tool}: 未対応の引数 "${k}" が指定されました。`);
    }
  }
  return null;
}
