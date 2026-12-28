import { request } from '@/utils/fetch.utils';

// Standalone types mirroring @tkottke90/tools-manager's McpServerConfig shape
// (ui/ has no dependency on that package — provider-modal.tsx's ProviderConfig
// is the established precedent for this).
export interface McpStdioConfig {
  transport?: 'stdio';
  enabled?: boolean;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  restart?: { enabled?: boolean; maxAttempts?: number; delayMs?: number };
}

export interface McpHttpConfig {
  transport: 'http' | 'sse';
  enabled?: boolean;
  url: string;
  headers?: Record<string, string>;
  reconnect?: { enabled?: boolean; maxAttempts?: number; delayMs?: number };
}

export type McpServerConfig = McpStdioConfig | McpHttpConfig;

export interface McpServer {
  name: string;
  config: McpServerConfig;
  // Headers whose masked value is a bearer token.
  bearerHeaders?: string[];
  // Present on the list response only. Whether a tool of this server with no
  // explicit setting of its own is enabled (see mcpToolDefaults in config.yaml).
  toolDefault?: { enabled: boolean };
}

// Standalone mirror of @tkottke90/tools-manager's McpCapabilities shape,
// same rationale as the config types above.
export interface McpCapabilities {
  tools: { name: string; description: string }[];
  resources: { uri: string; name: string; description?: string; mimeType?: string }[];
  resourceTemplates: { uriTemplate: string; name: string; description?: string }[];
  prompts: {
    name: string;
    description?: string;
    arguments: { name: string; required?: boolean }[];
  }[];
}

export type TestConnectionResult = McpCapabilities;

export async function fetchMcpServers(): Promise<McpServer[]> {
  return request<McpServer[]>('/api/v1/mcp-servers');
}

export async function createMcpServer(name: string, config: McpServerConfig): Promise<McpServer> {
  return request<McpServer>('/api/v1/mcp-servers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, config }),
  });
}

export async function patchMcpServer(
  name: string,
  patch: Partial<McpServerConfig>,
): Promise<McpServer> {
  return request<McpServer>(`/api/v1/mcp-servers/${encodeURIComponent(name)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export interface McpToolDefaultsResult {
  enabled: boolean;
  // How many individual tool settings the request cleared.
  resetCount: number;
}

// resetOverrides: true is the bulk "Enable all" / "Disable all"; omitted it is
// only the standing "New tools" default, leaving every existing choice alone.
export async function setMcpToolDefaults(
  name: string,
  body: { enabled: boolean; resetOverrides?: boolean },
): Promise<McpToolDefaultsResult> {
  return request<McpToolDefaultsResult>(
    `/api/v1/mcp-servers/${encodeURIComponent(name)}/tool-defaults`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

export async function deleteMcpServer(name: string): Promise<void> {
  await fetch(`/api/v1/mcp-servers/${encodeURIComponent(name)}`, { method: 'DELETE' });
}

// The two test-connection calls follow providers-api.ts's testEmbeddings
// pattern rather than the request() helper above: the backend always
// responds 200 on success / (400 or 502) on failure with an explicit `ok`
// flag in the body itself (not just the HTTP status), and a failed
// connection attempt is thrown here so callers can catch it the same way
// they already catch any other rejected API call.
async function runConnectionTest(
  url: string,
  config: McpServerConfig,
): Promise<TestConnectionResult> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    tools?: McpCapabilities['tools'];
    resources?: McpCapabilities['resources'];
    resourceTemplates?: McpCapabilities['resourceTemplates'];
    prompts?: McpCapabilities['prompts'];
    error?: string;
  };

  if (!res.ok || !payload.ok || payload.tools == null) {
    throw new Error(payload.error ?? `Test failed: ${res.status}`);
  }

  return {
    tools: payload.tools,
    resources: payload.resources ?? [],
    resourceTemplates: payload.resourceTemplates ?? [],
    prompts: payload.prompts ?? [],
  };
}

export async function testNewMcpServer(config: McpServerConfig): Promise<TestConnectionResult> {
  return runConnectionTest('/api/v1/mcp-servers/test', config);
}

export async function testExistingMcpServer(
  name: string,
  config: McpServerConfig,
): Promise<TestConnectionResult> {
  return runConnectionTest(`/api/v1/mcp-servers/${encodeURIComponent(name)}/test`, config);
}
