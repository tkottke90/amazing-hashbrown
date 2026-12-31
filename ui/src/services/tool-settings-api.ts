import { request } from '@/utils/fetch.utils';

// Standalone types mirroring api/src/agents/tool-config.ts's
// ResolvedToolSettingItem shape (ui/ has no dependency on the api package —
// same rationale as mcp-servers-api.ts's McpServerConfig mirror).
//
// design: docs/superpowers/specs/2026-09-13-tool-settings-redesign-design.md §6/§7
export type ToolCategory = 'built-in' | 'wiki' | 'skill-gated' | 'skill-scoped' | 'mcp';
export type ToolStatus = 'connected' | 'unreachable' | 'disabled';

export interface ToolDefaultInclude {
  chat: boolean;
  subAgent: boolean;
  autonomous: boolean;
}

export interface ToolSettingItem {
  toolId: string;
  name: string;
  description: string;
  category: ToolCategory;
  alwaysOn: boolean;
  mcpServer: string | null;
  lastSeenAt: string | null;
  lastStatus: ToolStatus | null;
  enabled: boolean;
  defaultInclude: ToolDefaultInclude;
  instructions: string;
  // Opt-in per-tool result caching — generic (any MCP tool), not a
  // tool-specific extra, so it's grouped with the fields above rather than
  // the web_fetch/rlm_query/shell_exec ones below. See mcp-tool-cache
  // design: docs/superpowers/specs/2026-11-13-mcp-tool-result-caching-design.md.
  cacheable?: boolean;
  cacheTtlMs?: number | null;
  // web_fetch
  timeoutMs?: number;
  respectRobotsTxt?: boolean;
  // rlm_query
  provider?: string;
  model?: string;
  maxIterations?: number;
  truncateThreshold?: number;
  // shell_exec — env values as stored in config.yaml: ${VAR} lookups
  // (unresolved), literals, or a mix
  allowlist?: string[];
  denylist?: string[];
  env?: Record<string, string>;
}

export type ToolSettingPatch = Partial<
  Pick<ToolSettingItem, 'enabled' | 'description' | 'instructions' | 'cacheable' | 'cacheTtlMs'> & {
    defaultInclude: Partial<ToolDefaultInclude>;
  } & Pick<
      ToolSettingItem,
      | 'timeoutMs'
      | 'respectRobotsTxt'
      | 'provider'
      | 'model'
      | 'maxIterations'
      | 'truncateThreshold'
      | 'allowlist'
      | 'denylist'
      | 'env'
    >
>;

export interface ThreadToolItem extends ToolSettingItem {
  selected: boolean;
}

export interface ThreadToolsResponse {
  customized: boolean;
  tools: ThreadToolItem[];
}

// ---- Global (Settings > Tools) --------------------------------------------

// Names only — used to suggest names for new env rows. The tool's own `env`
// map holds values exactly as stored in config.yaml (${VAR} lookups
// unresolved, literals as typed); the API never returns a resolved value.
export async function fetchShellEnvVarNames(): Promise<string[]> {
  const res = await fetch('/api/v1/tool-settings/shell_exec/env-vars');
  if (!res.ok) throw new Error('Failed to fetch environment variable names');
  const data = (await res.json()) as { names: string[] };
  return data.names;
}

export async function fetchToolSettings(): Promise<ToolSettingItem[]> {
  return request<ToolSettingItem[]>('/api/v1/tool-settings');
}

export async function patchToolSetting(
  toolId: string,
  patch: ToolSettingPatch,
): Promise<ToolSettingItem> {
  return request<ToolSettingItem>(`/api/v1/tool-settings/${encodeURIComponent(toolId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

// Reset Defaults — clears the tool's entire config.yaml entry.
export async function resetToolSetting(toolId: string): Promise<ToolSettingItem> {
  return request<ToolSettingItem>(`/api/v1/tool-settings/${encodeURIComponent(toolId)}`, {
    method: 'DELETE',
  });
}

// Explicit user action only (a "Refresh" button) — never called just from a
// page mounting, same principle as the MCP servers panel's "Check" button.
export async function refreshToolSettings(): Promise<ToolSettingItem[]> {
  return request<ToolSettingItem[]>('/api/v1/tool-settings/refresh', { method: 'POST' });
}

// ---- Per-thread (Edit Tools drawer) ----------------------------------------

export async function fetchThreadTools(threadId: string): Promise<ThreadToolsResponse> {
  return request<ThreadToolsResponse>(`/api/v1/threads/${encodeURIComponent(threadId)}/tools`);
}

export async function putThreadTools(
  threadId: string,
  toolIds: string[],
): Promise<ThreadToolsResponse> {
  return request<ThreadToolsResponse>(`/api/v1/threads/${encodeURIComponent(threadId)}/tools`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ toolIds }),
  });
}

export async function resetThreadTools(threadId: string): Promise<ThreadToolsResponse> {
  return request<ThreadToolsResponse>(`/api/v1/threads/${encodeURIComponent(threadId)}/tools`, {
    method: 'DELETE',
  });
}
