import { MultiServerMCPClient } from '@langchain/mcp-adapters';
import type { Connection } from '@langchain/mcp-adapters';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { z } from 'zod';
import type { McpConfigFile, McpServerConfig, RegisteredTool } from '../types.js';
import { slugifyServerName, mcpBoundName } from './mcp-naming.js';

// Minimal interface matching what @langchain/mcp-adapters StructuredToolInterface provides.
// schema is typed as unknown to avoid zod version mismatches between packages.
interface LangChainTool {
  name: string;
  description: string;
  schema: unknown;
  invoke(args: Record<string, unknown>, config?: RunnableConfig): Promise<unknown>;
}

// One MultiServerMCPClient per enabled server, rather than a single client
// covering all of them — this is the isolation boundary that lets one
// unreachable server fail without taking every other server's tools down
// with it (see fetchAllMcpTools below, the actual per-server fetch/catch).
export function buildMcpClient(config: McpConfigFile): Map<string, MultiServerMCPClient> {
  const clients = new Map<string, MultiServerMCPClient>();
  for (const [name, server] of Object.entries(config.mcpServers)) {
    if (server.enabled === false) continue;
    // Cast required: our McpServerConfig is a superset of Connection with slightly
    // different field optionality (e.g. transport is optional in our type, required in library)
    clients.set(
      name,
      new MultiServerMCPClient({ [name]: server } as unknown as Record<string, Connection>),
    );
  }
  return clients;
}

export interface McpCapabilities {
  tools: { name: string; description: string }[];
  resources: { uri: string; name: string; description?: string; mimeType?: string }[];
  resourceTemplates: { uriTemplate: string; name: string; description?: string }[];
}

const TEST_SERVER_NAME = '__test__';

// Probes a single server config for reachability without touching the live
// client — used both to test an unsaved draft and to re-check an existing
// server on demand. Deliberately doesn't go through buildMcpClient, since
// that filters out enabled:false servers and a disabled draft must still be
// testable before the user turns it on.
export async function testMcpConnection(config: McpServerConfig): Promise<McpCapabilities> {
  const client = new MultiServerMCPClient({
    [TEST_SERVER_NAME]: config,
  } as unknown as Record<string, Connection>);
  try {
    const tools = await fetchMcpTools(client);
    const [resourcesByServer, resourceTemplatesByServer] = await Promise.all([
      client.listResources(TEST_SERVER_NAME),
      client.listResourceTemplates(TEST_SERVER_NAME),
    ]);
    return {
      tools: tools.map((t) => ({ name: t.name, description: t.description })),
      resources: resourcesByServer[TEST_SERVER_NAME] ?? [],
      resourceTemplates: resourceTemplatesByServer[TEST_SERVER_NAME] ?? [],
    };
  } finally {
    await client.close();
  }
}

export async function fetchMcpTools(client: MultiServerMCPClient): Promise<RegisteredTool[]> {
  // initializeConnections returns Record<serverName, DynamicStructuredTool[]>
  // which lets us correctly associate each tool with its server
  const serverToTools = await client.initializeConnections();
  const result: RegisteredTool[] = [];
  for (const [serverName, tools] of Object.entries(serverToTools)) {
    for (const tool of tools as unknown as LangChainTool[]) {
      result.push(fromLangChain(tool, serverName));
    }
  }
  return result;
}

export type McpServerStatus = 'connected' | 'unreachable';

export const MCP_FETCH_TIMEOUT_MS = 15_000;

// Fetches every server's tools independently and in parallel, so one server's
// connection failure (or hang) can't prevent another, healthy server's tools
// from loading, and the total wait is bounded by a single timeout. A failing
// server contributes zero tools and is recorded as 'unreachable' in the
// returned statuses map rather than throwing.
export async function fetchAllMcpTools(
  clients: Map<string, MultiServerMCPClient>,
  timeoutMs: number = MCP_FETCH_TIMEOUT_MS,
): Promise<{ tools: RegisteredTool[]; statuses: Map<string, McpServerStatus> }> {
  const results = await Promise.all(
    [...clients].map(async ([serverName, client]) => {
      try {
        const tools = await withTimeout(fetchMcpTools(client), timeoutMs, () => {
          void Promise.resolve(client.close?.()).catch(() => {});
        });
        return { serverName, tools, status: 'connected' as McpServerStatus };
      } catch {
        return { serverName, tools: [], status: 'unreachable' as McpServerStatus };
      }
    }),
  );
  return {
    tools: results.flatMap((r) => r.tools),
    statuses: new Map(results.map((r) => [r.serverName, r.status])),
  };
}

// On timeout, `dispose` runs immediately and again if the abandoned work later
// settles, so a connection that completes late doesn't linger.
async function withTimeout<T>(work: Promise<T>, ms: number, dispose: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      dispose();
      work.then(dispose, dispose);
      reject(new Error(`MCP fetch timed out after ${ms}ms`));
    }, ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function fromLangChain(tool: LangChainTool, serverName: string): RegisteredTool {
  return {
    name: tool.name,
    boundName: mcpBoundName(slugifyServerName(serverName), tool.name),
    description: tool.description,
    // Cast required: MCP adapters produce a zod v3 schema at runtime; callers
    // treat this as z.ZodType (v4) which is compatible structurally.
    parameters: tool.schema as z.ZodType,
    source: 'mcp',
    mcpServer: serverName,
    // callbacks: [] suppresses callback propagation on this inner invoke —
    // this tool() wraps `execute` in a SECOND LangChain tool in
    // mcpToolToLangChain() (chat-agent.ts), bound under boundName. Without
    // this, the outer tool's own .invoke() and this inner one both fire
    // their own handleToolStart/handleToolEnd against the ambient trace
    // context, producing two spans for one real execution — see issue #353
    // and docs/adr/0043-mcp-tool-invoke-suppresses-nested-callbacks.md.
    execute: (args) => tool.invoke(args, { callbacks: [] }),
  };
}
