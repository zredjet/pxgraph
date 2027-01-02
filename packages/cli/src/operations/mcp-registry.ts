// MCP ツール単一レジストリ（全 33 ツールの厳密順序・O(1) Map ディスパッチ・mcp.ts への逆参照ゼロ）。

import { errResult, type McpToolDefinition, type McpToolResult, type McpToolSpec } from "./define";
import { AI_ANALYSIS_MCP_TOOLS } from "./mcp-tools/ai-analysis-tools";
import { CORE_MCP_TOOLS } from "./mcp-tools/core-tools";
import { EXPORT_IMPORT_MCP_TOOLS } from "./mcp-tools/export-import-tools";
import { EXPRESSIVE2_MCP_TOOLS } from "./mcp-tools/expressive2-tools";
import { RPGMAKER_MCP_TOOLS } from "./mcp-tools/rpgmaker-tools";

/** MCP `tools/list` の互換順序（全 33 ツール・契約テスト固定順）。 */
export const MCP_TOOL_ORDER = [
  "px_nodes",
  "px_validate",
  "px_render",
  "px_score",
  "px_set",
  "px_diff",
  "px_check_world",
  "px_sweep",
  "px_recolor",
  "px_export",
  "px_trace",
  "px_import_fx",
  "px_compose",
  "px_optimize_tiles",
  "px_critique",
  "px_decompose",
  "px_export_rom",
  "px_ingest",
  "px_prompt_pack",
  "px_scene_inspect",
  "px_rpgmaker_tiles",
  "px_rpgmaker_chars",
  "px_rpgmaker_icons",
  "px_rpgmaker_faces",
  "px_rpgmaker_window",
  "px_rpgmaker_sv_actor",
  "px_rpgmaker_tier4",
  "px_compare",
  "px_lint",
  "px_evolve",
  "px_transitions",
  "px_redline",
  "px_harmony",
] as const;

const RAW_TOOLS: readonly McpToolSpec[] = [
  ...CORE_MCP_TOOLS,
  ...EXPORT_IMPORT_MCP_TOOLS,
  ...AI_ANALYSIS_MCP_TOOLS,
  ...RPGMAKER_MCP_TOOLS,
  ...EXPRESSIVE2_MCP_TOOLS,
];

const byName = new Map<string, McpToolSpec>();
for (const tool of RAW_TOOLS) {
  if (byName.has(tool.name)) {
    throw new Error(`MCP ツール "${tool.name}" が重複登録されています。`);
  }
  byName.set(tool.name, tool);
}

/** 契約順序どおりに整列した全 MCP ツール仕様。 */
export const MCP_TOOLS: readonly McpToolSpec[] = MCP_TOOL_ORDER.map((name) => {
  const spec = byName.get(name);
  if (!spec) throw new Error(`MCP ツール "${name}" がレジストリに未登録です。`);
  return spec;
});

if (MCP_TOOLS.length !== byName.size) {
  const extra = [...byName.keys()].filter((k) => !(MCP_TOOL_ORDER as readonly string[]).includes(k));
  throw new Error(`MCP_TOOL_ORDER に含まれていない未整列ツールがあります: ${extra.join(", ")}`);
}

export const MCP_TOOL_MAP: ReadonlyMap<string, McpToolSpec> = byName;

const TOOL_DEFINITIONS: readonly McpToolDefinition[] = MCP_TOOLS.map(({ name, description, inputSchema }) => ({
  name,
  description,
  inputSchema,
}));

export function getMcpToolDefinitions(): readonly McpToolDefinition[] {
  return TOOL_DEFINITIONS;
}

export function callMcpTool(name: string, args: Record<string, unknown>): McpToolResult {
  const spec = MCP_TOOL_MAP.get(name);
  if (!spec) return errResult(`未知のツール "${name}" です。`);
  return spec.run(args);
}
