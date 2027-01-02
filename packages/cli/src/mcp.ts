// `pxgraph mcp` — ネイティブ Stdio JSON-RPC 2.0 MCP サーバー（Phase 8）。
// 外部依存ゼロ。ツール定義・実行は `operations/mcp-registry.ts` へ集約し、
// 本ファイルは JSON-RPC 2.0 プロトコル・リソース配信・Stdio フレーミングのみを担当する。

import { ALL_NODES, formatNodesMarkdown } from "@pxgraph/core";
import { readFileSync } from "node:fs";
import { findRepoAsset } from "./loaders";
import { errResult } from "./operations/define";
import { callMcpTool, getMcpToolDefinitions } from "./operations/mcp-registry";

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const SERVER_INFO = {
  name: "pxgraph",
  version: "0.34.0",
};

const RESOURCE_DEFINITIONS = [
  {
    uri: "pxgraph://skill",
    name: "pxgraph AI Skill Guide",
    description: "pxgraph を使ったピクセルアート制作ワークフロー・設計指針・品質基準（SKILL.md）",
    mimeType: "text/markdown",
  },
  {
    uri: "pxgraph://format",
    name: "pxgraph File Format Reference",
    description: "*.px.json フォーマット完全リファレンス（canvas / palette / params / vars / rig / style / clips / variants / extends / motion）",
    mimeType: "text/markdown",
  },
  {
    uri: "pxgraph://nodes",
    name: "pxgraph Nodes Catalog",
    description: `全 ${ALL_NODES.length} ノードの入力・パラメータ・説明カタログ（自動生成）`,
    mimeType: "text/markdown",
  },
] as const;

function readResource(uri: string): { contents: Array<{ uri: string; mimeType: string; text: string }> } | null {
  if (uri === "pxgraph://nodes") {
    return { contents: [{ uri, mimeType: "text/markdown", text: formatNodesMarkdown() }] };
  }
  if (uri === "pxgraph://skill") {
    const p = findRepoAsset("skills/pxgraph/SKILL.md", import.meta.url);
    if (!p) return null;
    return { contents: [{ uri, mimeType: "text/markdown", text: readFileSync(p, "utf8") }] };
  }
  if (uri === "pxgraph://format") {
    const p = findRepoAsset("skills/pxgraph/format.md", import.meta.url);
    if (!p) return null;
    return { contents: [{ uri, mimeType: "text/markdown", text: readFileSync(p, "utf8") }] };
  }
  return null;
}

/** 単一の MCP JSON-RPC 2.0 リクエストを処理する（テストや stdio ループから共通利用）。 */
export function handleMcpRequest(req: JsonRpcRequest): JsonRpcResponse | null {
  if (!req || typeof req !== "object" || Array.isArray(req)) {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "不正な JSON-RPC リクエストです（オブジェクト形式が必要）。" },
    };
  }
  const rawId = req.id;
  const hasId = rawId !== undefined;
  const id: string | number | null =
    typeof rawId === "string" || typeof rawId === "number" || rawId === null ? rawId : null;

  if (typeof req.method !== "string" || req.method.length === 0) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32600, message: "不正な JSON-RPC リクエストです（文字列の method が必要）。" },
    };
  }

  if (!hasId || req.method.startsWith("notifications/")) {
    return null;
  }

  if (req.method === "initialize") {
    const clientVersion =
      typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : "2024-11-05";
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: clientVersion,
        capabilities: {
          tools: {},
          resources: {},
        },
        serverInfo: SERVER_INFO,
      },
    };
  }

  if (req.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (req.method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: getMcpToolDefinitions() } };
  }

  if (req.method === "tools/call") {
    const toolName = typeof req.params?.name === "string" ? req.params.name : "";
    const toolArgs =
      req.params?.arguments && typeof req.params.arguments === "object" && !Array.isArray(req.params.arguments)
        ? (req.params.arguments as Record<string, unknown>)
        : {};
    if (!toolName) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "tools/call には name が必要です。" },
      };
    }
    try {
      const result = callMcpTool(toolName, toolArgs);
      return { jsonrpc: "2.0", id, result };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: errResult(`内部エラー: ${err instanceof Error ? err.message : String(err)}`),
      };
    }
  }

  if (req.method === "resources/list") {
    return { jsonrpc: "2.0", id, result: { resources: RESOURCE_DEFINITIONS } };
  }

  if (req.method === "resources/read") {
    const uri = typeof req.params?.uri === "string" ? req.params.uri : "";
    try {
      const data = readResource(uri);
      if (!data) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `リソース "${uri}" が見つかりません。` },
        };
      }
      return { jsonrpc: "2.0", id, result: data };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: `リソース読み込みエラー: ${err instanceof Error ? err.message : String(err)}` },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `未対応のメソッド "${req.method}" です。` },
  };
}

/**
 * `pxgraph mcp` — Stdio MCP サーバーを起動する。
 * 改行区切り JSON-RPC（MCP 標準 stdio）と Content-Length ヘッダ形式の両方を自動判別して応答する。
 */
export async function cmdMcp(): Promise<number> {
  return await new Promise<number>((resolveExit) => {
    let buffer = Buffer.alloc(0);

    const writeMessage = (resp: JsonRpcResponse, framed: boolean) => {
      const body = JSON.stringify(resp);
      if (framed) {
        const byteLen = Buffer.byteLength(body, "utf8");
        process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${body}`);
      } else {
        process.stdout.write(body + "\n");
      }
    };

    const dispatchRaw = (rawJson: string, framed: boolean) => {
      const trimmed = rawJson.trim();
      if (!trimmed) return;
      let parsed: JsonRpcRequest;
      try {
        parsed = JSON.parse(trimmed) as JsonRpcRequest;
      } catch (err) {
        writeMessage(
          {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: `JSON パースエラー: ${err instanceof Error ? err.message : String(err)}` },
          },
          framed,
        );
        return;
      }
      try {
        const resp = handleMcpRequest(parsed);
        if (resp) writeMessage(resp, framed);
      } catch (err) {
        writeMessage(
          {
            jsonrpc: "2.0",
            id:
              parsed && typeof parsed === "object" && !Array.isArray(parsed) && (typeof parsed.id === "string" || typeof parsed.id === "number")
                ? parsed.id
                : null,
            error: { code: -32603, message: `内部エラー: ${err instanceof Error ? err.message : String(err)}` },
          },
          framed,
        );
      }
    };

    const drain = () => {
      for (;;) {
        let start = 0;
        while (start < buffer.length && (buffer[start] === 0x0a || buffer[start] === 0x0d || buffer[start] === 0x20 || buffer[start] === 0x09)) {
          start++;
        }
        if (start > 0) buffer = buffer.subarray(start);
        if (buffer.length === 0) break;

        const prefix = buffer.subarray(0, Math.min(32, buffer.length)).toString("ascii");
        if (prefix.toLowerCase().startsWith("content-length:")) {
          const sepIdx = buffer.indexOf("\r\n\r\n");
          if (sepIdx === -1) break;
          const headerText = buffer.subarray(0, sepIdx).toString("ascii");
          const m = headerText.match(/content-length:\s*(\d+)/i);
          if (!m) {
            buffer = buffer.subarray(sepIdx + 4);
            continue;
          }
          const len = Number(m[1]);
          const bodyStart = sepIdx + 4;
          if (buffer.length < bodyStart + len) break;
          const bodyStr = buffer.subarray(bodyStart, bodyStart + len).toString("utf8");
          buffer = buffer.subarray(bodyStart + len);
          dispatchRaw(bodyStr, true);
          continue;
        }

        const nlIdx = buffer.indexOf(0x0a);
        if (nlIdx === -1) break;
        const line = buffer.subarray(0, nlIdx).toString("utf8");
        buffer = buffer.subarray(nlIdx + 1);
        dispatchRaw(line, false);
      }
    };

    process.stdin.on("data", (chunk: Buffer | string) => {
      const b = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      buffer = Buffer.concat([buffer, b]);
      drain();
    });

    process.stdin.on("end", () => {
      if (buffer.length > 0) {
        const rem = buffer.toString("utf8").trim();
        if (rem.startsWith("{")) dispatchRaw(rem, false);
      }
      resolveExit(0);
    });

    process.stdin.on("error", () => resolveExit(0));
  });
}
